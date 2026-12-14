"""📲 안드로이드 상단 알림창 웹 푸시 — 표준 라이브러리만(RFC 8291 aes128gcm · RFC 8292 VAPID).

김규봉님 요청(2026-12-14): "판정되어 매수가 된다면 위에 알림창에 떠있나요?
저창은 제가 확인하지 않으면 없어지지 않아요" — 매수·익절·손절·장마감 청산이
**실제로 체결되는 순간** 폰 상단 알림창에 뜨고, 직접 확인/지우기 전까지 남는다.

원칙
  · **추가 패키지 0** — 512MB 서버라 `pywebpush`·`cryptography`(수십 MB)를 넣지 않는다.
    AES-128-GCM·HKDF·P-256 ECDH·ES256 서명을 표준 라이브러리(auth.py 곡선 연산 재사용)로 만든다.
    (RFC 8291 부록 A 시험값과 바이트 단위로 일치하는 것을 tests/test_web_push.py 가 확인한다)
  · VAPID 키는 `DATA_DIR/vapid.json`, 구독은 `DATA_DIR/push_subs.json`(0600)에 영구 저장.
  · 전송은 **전용 워커 스레드 1개 + 큐** — 매매 루프(가격 틱·주문)를 절대 기다리게 하지 않는다.
    실패는 전부 삼키고 마지막 결과만 남긴다(알림 때문에 매매가 멈추면 안 된다).
  · 푸시 서비스 주소는 알려진 곳(FCM·Mozilla·Apple·WNS)만 받는다 — 이 API 가 SSRF 통로가 되지 않게.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import queue
import secrets
import struct
import threading
import time

import auth  # P-256 상수·점 연산(_pt_mul·_inv·_EC_G·_EC_N) 재사용 — 순수 파이썬

log = logging.getLogger("radar.push")

VAPID_FILE = "vapid.json"
SUBS_FILE = "push_subs.json"
MAX_SUBS = 20
RECORD_SIZE = 4096
TTL = 12 * 3600                  # 알림이 푸시 서비스에 머무는 시간(초)
REQ_TIMEOUT = 10
VAPID_SUB = "https://3-36-244-138.sslip.io/"   # 푸시 서비스에 보이는 연락처 — 개인 메일 대신 앱 주소

# 알려진 푸시 서비스만 — 여기 없는 주소는 저장도 전송도 하지 않는다
PUSH_HOSTS = (
    "fcm.googleapis.com", "android.googleapis.com",       # Chrome · Edge (FCM)
    "updates.push.services.mozilla.com",                   # Firefox
    "web.push.apple.com", "push.apple.com",                # Safari (iOS/macOS)
    "notify.windows.com", "notify.wns.windows.com",        # Windows
)

_lock = threading.RLock()
_data_dir = ""
_q: "queue.Queue[dict]" = queue.Queue(maxsize=200)
_worker = None
_last = {"at": "", "sent": 0, "failed": 0, "error": ""}
_ready = None                    # None=아직, True=표준 라이브러리로 준비됨


# --------------------------------------------------------------------- 기본
def set_data_dir(path):
    """서버가 시작할 때 한 번 — 설정·구독 파일이 사는 폴더."""
    global _data_dir
    with _lock:
        _data_dir = str(path or "")
    os.makedirs(data_dir(), exist_ok=True)


def data_dir():
    return _data_dir or os.environ.get("DATA_DIR") or os.getcwd()


def _path(name):
    return os.path.join(data_dir(), name)


def _b64u(raw):
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64u_dec(txt):
    s = str(txt or "").strip().replace("-", "+").replace("_", "/")
    if len(s) % 4:
        s += "=" * (4 - len(s) % 4)
    return base64.b64decode(s)


def _read_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return default


def _write_json(path, payload, mode=0o600):
    tmp = path + ".tmp"
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
    os.chmod(tmp, mode)
    os.replace(tmp, path)


# ------------------------------------------------------------------ AES-128
_SBOX = (
    0x63, 0x7C, 0x77, 0x7B, 0xF2, 0x6B, 0x6F, 0xC5, 0x30, 0x01, 0x67, 0x2B, 0xFE, 0xD7, 0xAB, 0x76,
    0xCA, 0x82, 0xC9, 0x7D, 0xFA, 0x59, 0x47, 0xF0, 0xAD, 0xD4, 0xA2, 0xAF, 0x9C, 0xA4, 0x72, 0xC0,
    0xB7, 0xFD, 0x93, 0x26, 0x36, 0x3F, 0xF7, 0xCC, 0x34, 0xA5, 0xE5, 0xF1, 0x71, 0xD8, 0x31, 0x15,
    0x04, 0xC7, 0x23, 0xC3, 0x18, 0x96, 0x05, 0x9A, 0x07, 0x12, 0x80, 0xE2, 0xEB, 0x27, 0xB2, 0x75,
    0x09, 0x83, 0x2C, 0x1A, 0x1B, 0x6E, 0x5A, 0xA0, 0x52, 0x3B, 0xD6, 0xB3, 0x29, 0xE3, 0x2F, 0x84,
    0x53, 0xD1, 0x00, 0xED, 0x20, 0xFC, 0xB1, 0x5B, 0x6A, 0xCB, 0xBE, 0x39, 0x4A, 0x4C, 0x58, 0xCF,
    0xD0, 0xEF, 0xAA, 0xFB, 0x43, 0x4D, 0x33, 0x85, 0x45, 0xF9, 0x02, 0x7F, 0x50, 0x3C, 0x9F, 0xA8,
    0x51, 0xA3, 0x40, 0x8F, 0x92, 0x9D, 0x38, 0xF5, 0xBC, 0xB6, 0xDA, 0x21, 0x10, 0xFF, 0xF3, 0xD2,
    0xCD, 0x0C, 0x13, 0xEC, 0x5F, 0x97, 0x44, 0x17, 0xC4, 0xA7, 0x7E, 0x3D, 0x64, 0x5D, 0x19, 0x73,
    0x60, 0x81, 0x4F, 0xDC, 0x22, 0x2A, 0x90, 0x88, 0x46, 0xEE, 0xB8, 0x14, 0xDE, 0x5E, 0x0B, 0xDB,
    0xE0, 0x32, 0x3A, 0x0A, 0x49, 0x06, 0x24, 0x5C, 0xC2, 0xD3, 0xAC, 0x62, 0x91, 0x95, 0xE4, 0x79,
    0xE7, 0xC8, 0x37, 0x6D, 0x8D, 0xD5, 0x4E, 0xA9, 0x6C, 0x56, 0xF4, 0xEA, 0x65, 0x7A, 0xAE, 0x08,
    0xBA, 0x78, 0x25, 0x2E, 0x1C, 0xA6, 0xB4, 0xC6, 0xE8, 0xDD, 0x74, 0x1F, 0x4B, 0xBD, 0x8B, 0x8A,
    0x70, 0x3E, 0xB5, 0x66, 0x48, 0x03, 0xF6, 0x0E, 0x61, 0x35, 0x57, 0xB9, 0x86, 0xC1, 0x1D, 0x9E,
    0xE1, 0xF8, 0x98, 0x11, 0x69, 0xD9, 0x8E, 0x94, 0x9B, 0x1E, 0x87, 0xE9, 0xCE, 0x55, 0x28, 0xDF,
    0x8C, 0xA1, 0x89, 0x0D, 0xBF, 0xE6, 0x42, 0x68, 0x41, 0x99, 0x2D, 0x0F, 0xB0, 0x54, 0xBB, 0x16,
)
_RCON = (0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1B, 0x36)


def _xtime(a):
    a <<= 1
    return (a ^ 0x1B) & 0xFF if a & 0x100 else a


def _expand_key(key):
    """AES-128 키 확장 → 11개 라운드 키(각 16바이트)."""
    if len(key) != 16:
        raise ValueError("AES-128 key must be 16 bytes")
    w = [list(key[i:i + 4]) for i in range(0, 16, 4)]
    for i in range(4, 44):
        t = list(w[i - 1])
        if i % 4 == 0:
            t = t[1:] + t[:1]
            t = [_SBOX[b] for b in t]
            t[0] ^= _RCON[i // 4 - 1]
        w.append([w[i - 4][j] ^ t[j] for j in range(4)])
    return [sum(w[4 * r:4 * r + 4], []) for r in range(11)]


def _encrypt_block(rk, block):
    s = list(block)
    s = [b ^ k for b, k in zip(s, rk[0])]
    for rnd in range(1, 11):
        s = [_SBOX[b] for b in s]
        # ShiftRows (열 우선 state: s[c*4+r])
        s = [s[((c + r) % 4) * 4 + r] for c in range(4) for r in range(4)]
        if rnd != 10:
            out = []
            for c in range(4):
                a0, a1, a2, a3 = s[c * 4:c * 4 + 4]
                out += [
                    _xtime(a0) ^ (_xtime(a1) ^ a1) ^ a2 ^ a3,
                    a0 ^ _xtime(a1) ^ (_xtime(a2) ^ a2) ^ a3,
                    a0 ^ a1 ^ _xtime(a2) ^ (_xtime(a3) ^ a3),
                    (_xtime(a0) ^ a0) ^ a1 ^ a2 ^ _xtime(a3),
                ]
            s = out
        s = [b ^ k for b, k in zip(s, rk[rnd])]
    return bytes(s)


# ------------------------------------------------------------------- GCM
def _gf_mul(x, y):
    """GF(2^128) 곱 — GCM 의 GHASH."""
    z, v = 0, y
    for i in range(128):
        if (x >> (127 - i)) & 1:
            z ^= v
        v = (v >> 1) ^ 0xE1000000000000000000000000000000 if v & 1 else v >> 1
    return z


def _ghash(h, aad, ct):
    def blocks(data):
        data = bytes(data) + b"\x00" * ((16 - len(data) % 16) % 16)
        return [int.from_bytes(data[i:i + 16], "big") for i in range(0, len(data), 16)]

    y = 0
    for b in blocks(aad) + blocks(ct):
        y = _gf_mul(y ^ b, h)
    lens = struct.pack(">QQ", len(aad) * 8, len(ct) * 8)
    return _gf_mul(y ^ int.from_bytes(lens, "big"), h)


def _gcm_ctr(rk, nonce, data):
    """GCM 카운터 모드(AES-CTR) — nonce 는 12바이트."""
    j0 = nonce + b"\x00\x00\x00\x01"
    out = bytearray()
    counter = int.from_bytes(j0, "big")
    for i in range(0, len(data), 16):
        counter = (counter & ~0xFFFFFFFF) | ((counter + 1) & 0xFFFFFFFF)
        ks = _encrypt_block(rk, counter.to_bytes(16, "big"))
        chunk = data[i:i + 16]
        out += bytes(a ^ b for a, b in zip(chunk, ks))
    return bytes(out)


def gcm_encrypt(key, nonce, plaintext, aad=b""):
    """AES-128-GCM 암호화 → ciphertext||tag(16)."""
    rk = _expand_key(key)
    h = int.from_bytes(_encrypt_block(rk, b"\x00" * 16), "big")
    ct = _gcm_ctr(rk, nonce, plaintext)
    tag = _ghash(h, aad, ct) ^ int.from_bytes(_encrypt_block(rk, nonce + b"\x00\x00\x00\x01"), "big")
    return ct + tag.to_bytes(16, "big")


def gcm_decrypt(key, nonce, data, aad=b""):
    """AES-128-GCM 복호화(시험·검증용) — 태그가 틀리면 ValueError."""
    if len(data) < 16:
        raise ValueError("short")
    rk = _expand_key(key)
    h = int.from_bytes(_encrypt_block(rk, b"\x00" * 16), "big")
    ct, tag = data[:-16], data[-16:]
    want = _ghash(h, aad, ct) ^ int.from_bytes(_encrypt_block(rk, nonce + b"\x00\x00\x00\x01"), "big")
    if not hmac.compare_digest(tag, want.to_bytes(16, "big")):
        raise ValueError("bad tag")
    return _gcm_ctr(rk, nonce, ct)


def hkdf(salt, ikm, info, length):
    """RFC 5869 HKDF-SHA256 (extract + expand)."""
    prk = hmac.new(bytes(salt), bytes(ikm), hashlib.sha256).digest()
    out, t, i = b"", b"", 1
    while len(out) < length:
        t = hmac.new(prk, t + bytes(info) + bytes([i]), hashlib.sha256).digest()
        out += t
        i += 1
    return out[:length]


# ---------------------------------------------------------------- P-256 / VAPID
def _point_bytes(pt):
    return b"\x04" + pt[0].to_bytes(32, "big") + pt[1].to_bytes(32, "big")


def _parse_point(raw):
    raw = bytes(raw)
    if len(raw) != 65 or raw[0] != 0x04:
        raise ValueError("공개키는 65바이트 비압축점이어야 해요")
    x = int.from_bytes(raw[1:33], "big")
    y = int.from_bytes(raw[33:], "big")
    if not (0 < x < auth._EC_P and 0 < y < auth._EC_P) or not auth.ec_on_curve(x, y):
        raise ValueError("P-256 곡선 위의 점이 아니에요")
    return x, y


def _new_private():
    return secrets.randbelow(auth._EC_N - 1) + 1


def vapid(create=True):
    """VAPID 키 — `DATA_DIR/vapid.json` 에 영구 저장. 없으면 새로 만든다."""
    p = _path(VAPID_FILE)
    with _lock:
        j = _read_json(p, None)
        if isinstance(j, dict) and j.get("d") and j.get("pub"):
            return j
        if not create:
            return {}
        d = _new_private()
        pub = _b64u(_point_bytes(auth._pt_mul(d, auth._EC_G)))
        j = {"d": format(d, "064x"), "pub": pub, "created": time.strftime("%Y-%m-%dT%H:%M:%S"),
             "sub": VAPID_SUB}
        _write_json(p, j)
        log.info("VAPID 키 생성 — %s", p)
        return j


def _ecdsa_sign(d, digest):
    """ES256 서명 — 32바이트 r||s (cryptography 불필요)."""
    z = int.from_bytes(digest, "big")
    for _ in range(16):
        k = _new_private()
        r = auth._pt_mul(k, auth._EC_G)[0] % auth._EC_N
        if not r:
            continue
        s = auth._inv(k, auth._EC_N) * (z + r * d) % auth._EC_N
        if not s:
            continue
        if s > auth._EC_N // 2:          # low-S (검증기 호환)
            s = auth._EC_N - s
        return r.to_bytes(32, "big") + s.to_bytes(32, "big")
    raise RuntimeError("ES256 서명 실패")


def vapid_header(endpoint, key=None, now=None):
    """`Authorization: vapid t=<jwt>, k=<공개키>` — aud 는 푸시 서비스 오리진."""
    key = key or vapid()
    aud = _origin(endpoint)
    header = {"typ": "JWT", "alg": "ES256"}
    claims = {"aud": aud, "exp": int(now or time.time()) + TTL,
              "sub": key.get("sub") or VAPID_SUB}
    head = _b64u(json.dumps(header, separators=(",", ":")).encode())
    body = _b64u(json.dumps(claims, separators=(",", ":")).encode())
    signing = (head + "." + body).encode()
    sig = _ecdsa_sign(int(key["d"], 16), hashlib.sha256(signing).digest())
    token = head + "." + body + "." + _b64u(sig)
    return "vapid t=%s, k=%s" % (token, key.get("pub") or "")


def _origin(url):
    u = str(url or "")
    if "://" not in u:
        raise ValueError("endpoint 주소가 올바르지 않아요")
    scheme, rest = u.split("://", 1)
    host = rest.split("/", 1)[0]
    return scheme + "://" + host


def endpoint_allowed(url):
    """알려진 푸시 서비스(https)만 — 이 API 가 다른 서버를 찌르는 통로가 되지 않게."""
    u = str(url or "").strip()
    if not u.startswith("https://") or len(u) > 1024:
        return False
    host = u[8:].split("/", 1)[0].split(":", 1)[0].lower()
    return any(host == h or host.endswith("." + h) for h in PUSH_HOSTS)


# --------------------------------------------------------------------- 구독
def subscriptions():
    j = _read_json(_path(SUBS_FILE), None)
    subs = j.get("subs") if isinstance(j, dict) else None
    return [s for s in (subs or []) if isinstance(s, dict) and s.get("endpoint")]


def _save_subs(subs):
    _write_json(_path(SUBS_FILE), {"subs": subs[:MAX_SUBS]})


def normalize_sub(raw):
    """브라우저 `PushSubscription.toJSON()` 또는 그 일부 → 저장 모양."""
    if not isinstance(raw, dict):
        raise ValueError("구독 정보가 없어요")
    endpoint = str(raw.get("endpoint") or "").strip()
    keys = raw.get("keys") or {}
    p256dh = str(keys.get("p256dh") or "").strip()
    auths = str(keys.get("auth") or "").strip()
    if not endpoint_allowed(endpoint):
        raise ValueError("허용되지 않은 푸시 서비스 주소예요")
    _parse_point(_b64u_dec(p256dh))
    if len(_b64u_dec(auths)) != 16:
        raise ValueError("인증 비밀(auth)이 16바이트가 아니에요")
    return {"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auths},
            "ua": str(raw.get("ua") or "")[:180],
            "added": time.strftime("%Y-%m-%dT%H:%M:%S")}


def subscribe(raw):
    """같은 endpoint 는 새 값으로 바꾼다(재설치·토큰 갱신)."""
    sub = normalize_sub(raw)
    with _lock:
        subs = subscriptions()
        found = False
        for i, old in enumerate(subs):
            if old.get("endpoint") == sub["endpoint"]:
                sub["added"] = old.get("added") or sub["added"]
                subs[i] = sub
                found = True
                break
        if not found:
            subs.append(sub)
        _save_subs(subs)
        return {"count": len(subs[:MAX_SUBS]), "new": not found}


def unsubscribe(endpoint):
    ep = str(endpoint or "").strip()
    with _lock:
        subs = subscriptions()
        left = [s for s in subs if s.get("endpoint") != ep]
        if len(left) != len(subs):
            _save_subs(left)
        return {"count": len(left), "removed": len(subs) - len(left)}


def count():
    return len(subscriptions())


def _drop(endpoint):
    try:
        unsubscribe(endpoint)
    except Exception:  # noqa: BLE001
        pass


# --------------------------------------------------------------------- 암호화
def encrypt(sub, payload, salt=None):
    """RFC 8291 aes128gcm — 구독 하나에 보낼 본문(salt·rs·keyid·암호문)."""
    ua_pub_raw = _b64u_dec(sub["keys"]["p256dh"])
    ua_point = _parse_point(ua_pub_raw)
    auth_secret = _b64u_dec(sub["keys"]["auth"])
    d = _new_private()
    as_pub_raw = _point_bytes(auth._pt_mul(d, auth._EC_G))
    ecdh = auth._pt_mul(d, ua_point)[0].to_bytes(32, "big")
    ikm = hkdf(auth_secret, ecdh, b"WebPush: info\x00" + ua_pub_raw + as_pub_raw, 32)
    salt = salt or secrets.token_bytes(16)
    cek = hkdf(salt, ikm, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = hkdf(salt, ikm, b"Content-Encoding: nonce\x00", 12)
    data = bytes(payload) + b"\x02"          # 패딩 구분자 0x02
    body = gcm_encrypt(cek, nonce, data)
    header = salt + struct.pack(">I", RECORD_SIZE) + bytes([len(as_pub_raw)]) + as_pub_raw
    return header + body


# --------------------------------------------------------------------- 전송
def _post(endpoint, body, key):
    import requests
    headers = {
        "Authorization": vapid_header(endpoint, key),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": str(TTL),
        "Urgency": "high",
    }
    r = requests.post(endpoint, data=body, headers=headers, timeout=REQ_TIMEOUT)
    return r.status_code


def _deliver(msg, only=None):
    subs = subscriptions()
    if only:
        subs = subs[:int(only)]
    key = vapid()
    payload = json.dumps({k: v for k, v in msg.items() if v is not None},
                         ensure_ascii=False).encode()
    sent = failed = 0
    err = ""
    for sub in subs:
        try:
            code = _post(sub["endpoint"], encrypt(sub, payload), key)
        except Exception as e:  # noqa: BLE001
            failed += 1
            err = "%s: %s" % (type(e).__name__, str(e)[:120])
            continue
        if 200 <= code < 300:
            sent += 1
        elif code in (404, 410):
            failed += 1
            err = "HTTP %s — 만료된 구독 정리" % code
            _drop(sub["endpoint"])
        else:
            failed += 1
            err = "HTTP %s" % code
    _last.update({"at": time.strftime("%Y-%m-%dT%H:%M:%S"), "sent": sent,
                  "failed": failed, "error": err})
    if err:
        log.warning("웹 푸시 — 보냄 %d · 실패 %d (%s)", sent, failed, err)
    return sent, failed


def _ensure_worker():
    global _worker
    with _lock:
        if _worker and _worker.is_alive():
            return
        _worker = threading.Thread(target=_loop, daemon=True, name="push-send")
        _worker.start()


def _loop():
    while True:
        msg = _q.get()
        try:
            _deliver(msg)
        except Exception as e:  # noqa: BLE001
            log.warning("웹 푸시 전송 오류: %s", str(e)[:160])
        finally:
            _q.task_done()


def send_bg(title, body, tag="radar-trade", url="/", force=False):
    """알림 한 건을 큐에 넣고 즉시 돌아온다 — 구독이 없으면 아무 일도 하지 않는다."""
    try:
        if not force and not count():
            return False
        if _q.full():
            return False
        _q.put_nowait({"title": str(title)[:120], "body": str(body)[:400],
                       "tag": str(tag)[:64], "url": str(url or "/")[:200],
                       "ts": int(time.time())})
        _ensure_worker()
        return True
    except Exception as e:  # noqa: BLE001
        log.info("웹 푸시 건너뜀: %s", str(e)[:120])
        return False


def send_now(title, body, tag="radar-trade", url="/", limit=3):
    """시험용 — 결과(보냄·실패)를 바로 돌려준다. 구독이 없으면 (0, 0).

    화면이 기다리는 호출이라 앞의 몇 대만 보낸다(기기 수만큼 10초씩 기다리지 않게).
    """
    subs = subscriptions()
    if not subs:
        return 0, 0
    return _deliver({"title": title, "body": body, "tag": tag, "url": url,
                     "ts": int(time.time())}, only=limit)


def status():
    subs = subscriptions()
    key = vapid(create=False)
    return {"ok": True, "count": len(subs), "max": MAX_SUBS,
            "key": (key or {}).get("pub", ""), "configured": bool(key),
            "last": dict(_last)}


def reset_for_tests():
    """테스트 전용 — 큐·마지막 결과를 비운다(파일은 DATA_DIR 로 격리)."""
    global _last
    with _lock:
        while not _q.empty():
            try:
                _q.get_nowait()
                _q.task_done()
            except Exception:  # noqa: BLE001
                break
        _last = {"at": "", "sent": 0, "failed": 0, "error": ""}
