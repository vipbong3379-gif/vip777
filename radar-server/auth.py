"""🔐 짝선 레이더 — 앱 입장 잠금(비밀번호 세션) + 폰 지문(WebAuthn/패스키).

주소만 아는 사람이 `/api/*` 로 잔고·종목·스캔 결과를 보지 못하게 막는다.

 1) 입장 비밀번호 — `data/auth.json` 에 **솔트 + SHA-256** 해시로만 남는다.
    · 4~12자리 숫자·영문(실전 잠금 PIN 과 같은 규칙) · 5회 연속 실패 → 60초 잠금.
    · 처음 한 번은 '설정' 화면에서 정한다. 실전 잠금 PIN 이 이미 있으면
      그 PIN 을 먼저 확인해야 설정할 수 있다(타인이 먼저 와서 채가는 것 방지).
 2) 세션 — 로그인 성공 시 32바이트 랜덤 토큰을 HttpOnly·SameSite=Lax
    (HTTPS 면 Secure) 쿠키로 준다. 서버에는 SHA-256 해시만 남는다.
    기본 30일('이 기기 기억'), 해제하면 브라우저를 닫을 때 사라진다.
 3) 지문·얼굴(WebAuthn 패스키) — 브라우저가 만든 **공개키(COSE)** 만 저장하고,
    로그인 때 서명을 검증한다. 서명 검증은 **순수 표준 파이썬**(P-256 ECDSA ES256)이라
    추가 패키지가 필요 없다. (`cryptography` 가 있으면 RS256 도 받는다)
 4) 환경변수
    · RADAR_AUTH=off      → 잠금 자체를 끈다(테스트·복구용). 기본값은 켜짐.
    · RADAR_APP_PASSWORD  → 비밀번호를 잊었을 때의 비상구. 값이 있으면 그 값이 비밀번호가 된다.
    · RADAR_RP_ID / RADAR_AUTH_ORIGIN → 리버스 프록시 뒤에서 도메인을 직접 지정.
"""

from __future__ import annotations

import base64
import datetime as dt
import hashlib
import hmac
import json
import os
import re
import secrets
import threading
import time

# --------------------------------------------------------------- 정책 상수
PW_MIN = 4
PW_MAX = 12
PW_MAX_FAILS = 5                 # 5회 연속 실패 → 잠금 (실전 PIN 과 같은 정책)
PW_LOCK_S = 60                   # 60초
PW_RE = re.compile(r"^[0-9A-Za-z]{%d,%d}$" % (PW_MIN, PW_MAX))

SESSION_COOKIE = "radar_sid"
SESSION_TTL_S = 30 * 86_400      # '이 기기 기억' → 30일
SESSION_SHORT_TTL_S = 12 * 3600  # 브라우저 세션 쿠키일 때도 서버 쪽은 12시간
CHALLENGE_TTL_S = 300            # WebAuthn 챌린지 5분

LOCK = threading.RLock()
_DIR = None
_STATE = None
_CHALLENGES = {}                 # challenge(b64u) → {"kind": "reg"|"auth", "at": ts}


class AuthError(Exception):
    """로그인/등록 실패 — HTTP 상태 코드와 사용자에게 보여 줄 문구를 함께 들고 다닌다."""

    def __init__(self, message, status=403, code="", **extra):
        super().__init__(message)
        self.message = message
        self.status = status
        self.code = code
        self.extra = extra


# ================================================================= 파일 저장
def set_data_dir(path):
    """DATA_DIR 을 정하고 캐시를 비운다(서버 시작·테스트에서 호출)."""
    global _DIR, _STATE
    with LOCK:
        _DIR = os.path.abspath(path) if path else None
        _STATE = None
        _CHALLENGES.clear()


def path():
    d = _DIR or os.environ.get("DATA_DIR") or os.path.join(os.getcwd(), "data")
    return os.path.join(d, "auth.json")


def _blank():
    return {
        "version": 1,
        "pw_salt": "", "pw_hash": "", "pw_set_at": "",
        "fails": 0, "lock_until": 0.0,
        "user_handle": "",            # WebAuthn user.id (랜덤 16바이트)
        "sessions": {},               # sha256(token) → {"at","exp","ua"}
        "creds": [],                  # [{id,name,pub,alg,sign_count,at,transports}]
    }


def _load():
    global _STATE
    with LOCK:
        if _STATE is not None:
            return _STATE
        st = _blank()
        p = path()
        try:
            with open(p, encoding="utf-8") as f:
                saved = json.load(f) or {}
            if isinstance(saved, dict):
                for k, v in saved.items():
                    if k in st and isinstance(v, type(st[k])):
                        st[k] = v
                    elif k in ("fails", "lock_until", "version"):
                        st[k] = v
                if not isinstance(st["sessions"], dict):
                    st["sessions"] = {}
                if not isinstance(st["creds"], list):
                    st["creds"] = []
        except FileNotFoundError:
            pass
        except Exception:  # noqa: BLE001 — 파일이 깨져도 잠금은 계속 살아 있어야 한다
            pass
        _STATE = st
        return st


def _save(st=None):
    st = st if st is not None else _load()
    p = path()
    d = os.path.dirname(p)
    os.makedirs(d, exist_ok=True)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(st, f, ensure_ascii=False, indent=1)
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, p)
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass


def reload():
    global _STATE
    with LOCK:
        _STATE = None
        return _load()


def _now_iso():
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


# ================================================================= 켜짐/꺼짐
def enabled():
    """잠금을 쓸지 — 기본 켜짐. `RADAR_AUTH=off` 로만 끈다(테스트·비상용)."""
    v = (os.environ.get("RADAR_AUTH") or "").strip().lower()
    return v not in ("off", "0", "false", "no", "disable", "disabled")


def _env_password():
    return (os.environ.get("RADAR_APP_PASSWORD") or "").strip()


def password_set():
    """입장 비밀번호가 정해져 있는가 — 해시·솔트 자체는 절대 밖으로 나가지 않는다."""
    if _env_password():
        return True
    st = _load()
    return bool(st.get("pw_hash") and st.get("pw_salt"))


def _hash(pw, salt):
    return hashlib.sha256((str(salt) + "|" + str(pw)).encode("utf-8")).hexdigest()


def check_format(pw):
    p = str(pw or "").strip()
    if not PW_RE.match(p):
        raise AuthError(f"비밀번호는 {PW_MIN}~{PW_MAX}자리 숫자·영문으로 정해 주세요", 400, "bad_format")
    return p


def set_password(pw, keep_sessions=True):
    """새 비밀번호 저장. 성공하면 잠금 카운터를 비운다."""
    p = check_format(pw)
    with LOCK:
        st = _load()
        st["pw_salt"] = secrets.token_hex(16)
        st["pw_hash"] = _hash(p, st["pw_salt"])
        st["pw_set_at"] = _now_iso()
        st["fails"] = 0
        st["lock_until"] = 0.0
        if not keep_sessions:
            st["sessions"] = {}
        _save(st)
    return True


# --------------------------------------------------------------- 로그인 시도
def lock_left():
    st = _load()
    left = float(st.get("lock_until") or 0.0) - time.time()
    return int(round(left)) if left > 0 else 0


def check_password(pw):
    """비밀번호 확인 — 틀리면 AuthError(403/429). 맞으면 잠금 카운터 초기화."""
    with LOCK:
        st = _load()
        if not (_env_password() or (st.get("pw_hash") and st.get("pw_salt"))):
            raise AuthError("아직 입장 비밀번호가 없습니다 — 먼저 정해 주세요", 403, "setup_required")
        left = lock_left()
        if left:
            raise AuthError(f"{PW_MAX_FAILS}회 실패로 잠겼습니다 — {left}초 뒤 다시 시도해 주세요",
                            429, "locked", retry_after=left)
        p = str(pw or "").strip()
        if not p:
            raise AuthError("비밀번호를 입력해 주세요", 403, "empty")
        env = _env_password()
        if env:
            ok = hmac.compare_digest(p.encode("utf-8"), env.encode("utf-8"))
        else:
            ok = hmac.compare_digest(_hash(p, st["pw_salt"]), str(st["pw_hash"]))
        if ok:
            if st.get("fails") or st.get("lock_until"):
                st["fails"] = 0
                st["lock_until"] = 0.0
                _save(st)
            return True
        fails = int(st.get("fails") or 0) + 1
        if fails >= PW_MAX_FAILS:
            st["fails"] = 0
            st["lock_until"] = time.time() + float(PW_LOCK_S)
            _save(st)
            raise AuthError(f"비밀번호가 맞지 않습니다 — {PW_MAX_FAILS}회 실패로 {int(PW_LOCK_S)}초 잠급니다",
                            429, "just_locked", retry_after=int(PW_LOCK_S))
        st["fails"] = fails
        _save(st)
        raise AuthError(f"비밀번호가 맞지 않습니다 (남은 시도 {PW_MAX_FAILS - fails}회)", 403, "bad_password")


# ================================================================= 세션
def _tok_hash(token):
    return hashlib.sha256(str(token).encode("utf-8")).hexdigest()


def new_session(ua="", remember=True):
    token = secrets.token_urlsafe(32)
    ttl = SESSION_TTL_S if remember else SESSION_SHORT_TTL_S
    with LOCK:
        st = _load()
        now = time.time()
        st["sessions"] = {k: v for k, v in (st.get("sessions") or {}).items()
                          if float((v or {}).get("exp") or 0) > now}
        st["sessions"][_tok_hash(token)] = {"at": now, "exp": now + ttl, "ua": str(ua or "")[:160]}
        _save(st)
    return token, ttl


def session_info(token):
    """유효한 세션이면 그 정보를, 아니면 None."""
    if not token:
        return None
    with LOCK:
        st = _load()
        key = _tok_hash(token)
        info = (st.get("sessions") or {}).get(key)
        if not info:
            return None
        if float(info.get("exp") or 0) <= time.time():
            st["sessions"].pop(key, None)
            _save(st)
            return None
        return info


def drop_session(token):
    if not token:
        return False
    with LOCK:
        st = _load()
        return bool((st.get("sessions") or {}).pop(_tok_hash(token), None)) and (_save(st) or True)


def drop_other_sessions(token):
    """비밀번호를 바꿨을 때 — 지금 쓰는 기기만 남기고 나머지 세션을 끊는다."""
    keep = _tok_hash(token) if token else ""
    with LOCK:
        st = _load()
        st["sessions"] = {k: v for k, v in (st.get("sessions") or {}).items() if k == keep}
        _save(st)


def session_count():
    with LOCK:
        st = _load()
        now = time.time()
        return sum(1 for v in (st.get("sessions") or {}).values()
                   if float((v or {}).get("exp") or 0) > now)


# ================================================================= 지문(WebAuthn) — 등록 목록
def device_label(ua=""):
    """기기 이름 — 예: `Android Chrome · 12-12 등록`."""
    u = str(ua or "")
    os_name = ("Android" if "Android" in u else
               "iPhone" if ("iPhone" in u or "iPad" in u) else
               "Windows" if "Windows" in u else
               "Mac" if ("Mac OS" in u or "Macintosh" in u) else "기기")
    br = ("삼성 인터넷" if "SamsungBrowser" in u else
          "Edge" if ("Edg/" in u or "EdgA/" in u) else
          "Chrome" if "Chrome" in u else
          "Firefox" if "Firefox" in u else
          "Safari" if "Safari" in u else "브라우저")
    return f"{os_name} {br} · {dt.datetime.now().strftime('%m-%d')} 등록"


def cred_list():
    """등록된 지문 목록 — 공개키 자체는 화면에 내보내지 않는다."""
    with LOCK:
        st = _load()
        return [{"id": c.get("id"), "name": c.get("name") or "지문",
                 "at": c.get("at") or "", "alg": c.get("alg") or -7,
                 "sign_count": int(c.get("sign_count") or 0)}
                for c in (st.get("creds") or [])]


def cred_count():
    with LOCK:
        return len(_load().get("creds") or [])


def _find_cred(cred_id_b64):
    with LOCK:
        st = _load()
        for c in st.get("creds") or []:
            if hmac.compare_digest(str(c.get("id") or ""), str(cred_id_b64 or "")):
                return c
        return None


def add_cred(cred):
    with LOCK:
        st = _load()
        creds = [c for c in (st.get("creds") or []) if c.get("id") != cred.get("id")]
        creds.append(cred)
        st["creds"] = creds
        if not st.get("user_handle"):
            st["user_handle"] = b64u(secrets.token_bytes(16))
        _save(st)
    return cred


def del_cred(cred_id_b64):
    with LOCK:
        st = _load()
        before = len(st.get("creds") or [])
        st["creds"] = [c for c in (st.get("creds") or []) if c.get("id") != cred_id_b64]
        if len(st["creds"]) == before:
            return False
        _save(st)
        return True


def touch_cred(cred_id_b64, sign_count):
    with LOCK:
        st = _load()
        for c in st.get("creds") or []:
            if c.get("id") == cred_id_b64:
                c["sign_count"] = int(sign_count or 0)
                c["used_at"] = _now_iso()
                _save(st)
                return True
    return False


def user_handle():
    with LOCK:
        st = _load()
        if not st.get("user_handle"):
            st["user_handle"] = b64u(secrets.token_bytes(16))
            _save(st)
        return st["user_handle"]


# ================================================================= 챌린지
def new_challenge(kind):
    ch = b64u(secrets.token_bytes(32))
    with LOCK:
        now = time.time()
        for k, v in list(_CHALLENGES.items()):
            if now - float((v or {}).get("at") or 0) > CHALLENGE_TTL_S:
                _CHALLENGES.pop(k, None)
        _CHALLENGES[ch] = {"kind": kind, "at": now}
    return ch


def take_challenge(ch, kind):
    """챌린지를 한 번만 쓰게 꺼낸다(없거나 만료면 None)."""
    with LOCK:
        v = _CHALLENGES.pop(str(ch or ""), None)
        if not v:
            return None
        if v.get("kind") != kind:
            return None
        if time.time() - float(v.get("at") or 0) > CHALLENGE_TTL_S:
            return None
        return ch


# ================================================================= base64url
def b64u(data):
    if isinstance(data, str):
        data = data.encode("utf-8")
    return base64.urlsafe_b64encode(bytes(data)).decode("ascii").rstrip("=")


def b64u_dec(s):
    s = str(s or "").strip()
    if not s:
        return b""
    pad = "=" * (-len(s) % 4)
    try:
        return base64.urlsafe_b64decode(s + pad)
    except Exception:  # noqa: BLE001
        raise AuthError("base64url 형식이 아닙니다", 400, "bad_b64")


# ================================================================= CBOR (아주 작은 해독기)
#  authenticatorData 안의 COSE 공개키와 attestationObject 를 읽는 데만 쓴다.
#  definite 길이만 지원(브라우저가 보내는 것은 전부 여기에 해당).
def cbor_decode(buf, pos=0):
    if pos >= len(buf):
        raise AuthError("CBOR 데이터가 짧습니다", 400, "bad_cbor")
    b = buf[pos]
    pos += 1
    major, info = b >> 5, b & 0x1F

    def _n():
        nonlocal pos
        if info < 24:
            return info
        if info == 24:
            v = buf[pos]
            pos += 1
            return v
        if info == 25:
            v = int.from_bytes(buf[pos:pos + 2], "big")
            pos += 2
            return v
        if info == 26:
            v = int.from_bytes(buf[pos:pos + 4], "big")
            pos += 4
            return v
        if info == 27:
            v = int.from_bytes(buf[pos:pos + 8], "big")
            pos += 8
            return v
        raise AuthError("CBOR 길이 형식 오류", 400, "bad_cbor")

    if major == 0:
        return _n(), pos
    if major == 1:
        return -1 - _n(), pos
    if major in (2, 3):
        n = _n()
        data = buf[pos:pos + n]
        if len(data) != n:
            raise AuthError("CBOR 데이터가 짧습니다", 400, "bad_cbor")
        pos += n
        return (data if major == 2 else data.decode("utf-8", "replace")), pos
    if major == 4:
        n = _n()
        out = []
        for _ in range(n):
            v, pos = cbor_decode(buf, pos)
            out.append(v)
        return out, pos
    if major == 5:
        n = _n()
        out = {}
        for _ in range(n):
            k, pos = cbor_decode(buf, pos)
            v, pos = cbor_decode(buf, pos)
            out[k] = v
        return out, pos
    if major == 6:
        _tag = _n()
        return cbor_decode(buf, pos)
    if major == 7:
        if info == 20:
            return False, pos
        if info == 21:
            return True, pos
        if info == 22:
            return None, pos
        raise AuthError("CBOR 단순값 미지원", 400, "bad_cbor")
    raise AuthError("CBOR 형식 오류", 400, "bad_cbor")


# ================================================================= P-256 ECDSA (ES256) — 순수 파이썬
_EC_P = 0xFFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFF
_EC_A = _EC_P - 3
_EC_B = 0x5AC635D8AA3A93E7B3EBBD55769886BC651D06B0CC53B0F63BCE3C3E27D2604B
_EC_N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
_EC_G = (0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296,
         0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5)


def _inv(x, m):
    return pow(x % m, m - 2, m)


def _pt_add(p1, p2):
    if p1 is None:
        return p2
    if p2 is None:
        return p1
    x1, y1 = p1
    x2, y2 = p2
    if x1 == x2:
        if (y1 + y2) % _EC_P == 0:
            return None
        lam = (3 * x1 * x1 + _EC_A) * _inv(2 * y1, _EC_P) % _EC_P
    else:
        lam = (y2 - y1) * _inv(x2 - x1, _EC_P) % _EC_P
    x3 = (lam * lam - x1 - x2) % _EC_P
    return x3, (lam * (x1 - x3) - y1) % _EC_P


def _pt_mul(k, pt):
    k %= _EC_N
    out = None
    addend = pt
    while k:
        if k & 1:
            out = _pt_add(out, addend)
        addend = _pt_add(addend, addend)
        k >>= 1
    return out


def ec_on_curve(x, y):
    return (y * y - (x * x * x + _EC_A * x + _EC_B)) % _EC_P == 0


def _der_parts(sig):
    """ASN.1 DER `SEQUENCE { INTEGER r, INTEGER s }` → (r, s)."""
    if len(sig) < 8 or sig[0] != 0x30:
        raise AuthError("서명 형식이 아닙니다", 400, "bad_sig")
    i = 1
    ln = sig[i]
    i += 1
    if ln & 0x80:                     # 긴 형식
        n = ln & 0x7F
        ln = int.from_bytes(sig[i:i + n], "big")
        i += n
    end = i + ln
    if end > len(sig):
        raise AuthError("서명이 짧습니다", 400, "bad_sig")
    out = []
    while i < end and len(out) < 2:
        if sig[i] != 0x02:
            raise AuthError("서명 형식이 아닙니다", 400, "bad_sig")
        i += 1
        l2 = sig[i]
        i += 1
        if l2 & 0x80:
            n = l2 & 0x7F
            l2 = int.from_bytes(sig[i:i + n], "big")
            i += n
        out.append(int.from_bytes(sig[i:i + l2], "big"))
        i += l2
    if len(out) != 2:
        raise AuthError("서명 형식이 아닙니다", 400, "bad_sig")
    return out[0], out[1]


def verify_es256(pub, message, signature):
    """COSE EC2 공개키(`pub` = {"x":bytes,"y":bytes}) + 메시지 + DER 서명."""
    try:
        x = int.from_bytes(pub["x"], "big")
        y = int.from_bytes(pub["y"], "big")
    except Exception:  # noqa: BLE001
        return False
    if not ec_on_curve(x, y):
        return False
    try:
        r, s = _der_parts(signature)
    except AuthError:
        return False
    if not (0 < r < _EC_N and 0 < s < _EC_N):
        return False
    h = int.from_bytes(hashlib.sha256(message).digest(), "big")
    w = _inv(s, _EC_N)
    pt = _pt_add(_pt_mul(h * w % _EC_N, _EC_G), _pt_mul(r * w % _EC_N, (x, y)))
    return bool(pt) and pt[0] % _EC_N == r


def verify_rs256(pub, message, signature):
    """RS256 — `cryptography` 가 있으면 검증, 없으면 False(등록 때 ES256 만 권한다)."""
    try:
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import padding, rsa
    except Exception:  # noqa: BLE001
        return False
    try:
        n = int.from_bytes(pub["n"], "big")
        e = int.from_bytes(pub["e"], "big")
        key = rsa.RSAPublicNumbers(e, n).public_key()
        key.verify(signature, message, padding.PKCS1v15(), hashes.SHA256())
        return True
    except Exception:  # noqa: BLE001
        return False


def verify_signature(alg, pub, message, signature):
    if alg == -7:
        return verify_es256(pub, message, signature)
    if alg == -257:
        return verify_rs256(pub, message, signature)
    return False


# ================================================================= WebAuthn 공통
def rp_id_for(host):
    """현재 호스트에서 RP ID — 포트를 뺀 호스트 이름(`3-36-244-138.sslip.io`, `localhost`)."""
    forced = (os.environ.get("RADAR_RP_ID") or "").strip()
    if forced:
        return forced
    h = str(host or "").strip().lower()
    if h.startswith("["):                       # IPv6
        return h.split("]")[0].strip("[")
    return h.split(":")[0]


def origin_for(scheme, host):
    forced = (os.environ.get("RADAR_AUTH_ORIGIN") or "").strip().rstrip("/")
    if forced:
        return forced
    return f"{str(scheme or 'http').lower()}://{str(host or '').lower()}"


def _parse_auth_data(auth_data, rp_id):
    if len(auth_data) < 37:
        raise AuthError("authenticatorData 가 짧습니다", 400, "bad_auth_data")
    if not hmac.compare_digest(auth_data[:32], hashlib.sha256(rp_id.encode("utf-8")).digest()):
        raise AuthError("지문을 등록한 주소와 지금 주소가 다릅니다(RP ID)", 400, "bad_rpid")
    flags = auth_data[32]
    sign_count = int.from_bytes(auth_data[33:37], "big")
    out = {"flags": flags, "up": bool(flags & 0x01), "uv": bool(flags & 0x04),
           "at": bool(flags & 0x40), "sign_count": sign_count}
    if out["at"]:
        if len(auth_data) < 55:
            raise AuthError("공개키 데이터가 짧습니다", 400, "bad_auth_data")
        aaguid = auth_data[37:53]
        cred_len = int.from_bytes(auth_data[53:55], "big")
        start = 55
        cred_id = auth_data[start:start + cred_len]
        if len(cred_id) != cred_len:
            raise AuthError("credentialId 가 짧습니다", 400, "bad_auth_data")
        cose, _pos = cbor_decode(auth_data, start + cred_len)
        out.update({"aaguid": aaguid, "cred_id": cred_id, "cose": cose})
    return out


def cose_to_pub(cose):
    """COSE_Key → {"alg", "kty", "x"/"y" 또는 "n"/"e"}."""
    if not isinstance(cose, dict):
        raise AuthError("공개키 형식이 아닙니다", 400, "bad_key")
    kty = cose.get(1)
    alg = cose.get(3)
    if kty == 2:                       # EC2
        crv = cose.get(-1)
        x, y = cose.get(-2), cose.get(-3)
        if crv != 1 or not isinstance(x, bytes) or not isinstance(y, bytes):
            raise AuthError("ES256(P-256) 키만 쓸 수 있습니다", 400, "bad_key")
        if not ec_on_curve(int.from_bytes(x, "big"), int.from_bytes(y, "big")):
            raise AuthError("공개키가 곡선 위의 점이 아닙니다", 400, "bad_key")
        return {"kty": "EC2", "alg": -7, "x": x, "y": y}
    if kty == 3:                       # RSA
        n, e = cose.get(-1), cose.get(-2)
        if not isinstance(n, bytes) or not isinstance(e, bytes):
            raise AuthError("공개키 형식이 아닙니다", 400, "bad_key")
        return {"kty": "RSA", "alg": -257, "n": n, "e": e}
    raise AuthError("지원하지 않는 공개키 종류입니다", 400, "bad_key")


def register_options(rp_id, rp_name, ua=""):
    """`navigator.credentials.create()` 에 그대로 넘길 publicKey 옵션."""
    algs = [{"type": "public-key", "alg": -7}]
    try:                                # cryptography 가 있으면 RSA(RS256) 도
        from cryptography.hazmat.primitives.asymmetric import rsa  # noqa: F401
        algs.append({"type": "public-key", "alg": -257})
    except Exception:  # noqa: BLE001
        pass
    with LOCK:
        st = _load()
        exclude = [{"type": "public-key", "id": c.get("id"),
                    "transports": c.get("transports") or ["internal"]}
                   for c in (st.get("creds") or [])]
    return {
        "rp": {"id": rp_id, "name": rp_name},
        "user": {"id": user_handle(), "name": "radar", "displayName": rp_name},
        "challenge": new_challenge("reg"),
        "pubKeyCredParams": algs,
        "timeout": 90_000,
        "attestation": "none",
        "excludeCredentials": exclude,
        "authenticatorSelection": {
            "authenticatorAttachment": "platform",
            "userVerification": "required",
            "residentKey": "preferred",
            "requireResidentKey": False,
        },
    }


def login_options(rp_id):
    """`navigator.credentials.get()` 에 넘길 publicKey 옵션."""
    with LOCK:
        st = _load()
        allow = [{"type": "public-key", "id": c.get("id"),
                  "transports": c.get("transports") or ["internal"]}
                 for c in (st.get("creds") or [])]
    return {
        "challenge": new_challenge("auth"),
        "rpId": rp_id,
        "allowCredentials": allow,
        "userVerification": "required",
        "timeout": 90_000,
    }


def finish_register(body, rp_id, origin, ua="", name=""):
    """등록 마무리 — 챌린지·출처·RP ID 를 확인하고 공개키를 저장한다.

    attestation(증명서) 자체는 `attestation: none` 으로 요청하므로 검증하지 않는다
    (표준 관행). 챌린지·출처·RP ID·플래그(사용자 확인)·공개키는 모두 확인한다.
    """
    body = body or {}
    raw = b64u_dec(body.get("clientDataJSON"))
    try:
        cd = json.loads(raw.decode("utf-8"))
    except Exception:  # noqa: BLE001
        raise AuthError("clientDataJSON 을 읽지 못했습니다", 400, "bad_client_data")
    if cd.get("type") != "webauthn.create":
        raise AuthError("등록 형식이 아닙니다(type)", 400, "bad_type")
    if not take_challenge(cd.get("challenge"), "reg"):
        raise AuthError("챌린지가 만료됐어요 — 다시 눌러 주세요", 400, "bad_challenge")
    got_or = str(cd.get("origin") or "").rstrip("/")
    if origin and got_or.lower() != origin.lower():
        raise AuthError(f"접속 주소가 달라 등록할 수 없어요({got_or}) — 같은 주소로 다시 열어 주세요",
                        400, "bad_origin")
    att_raw = b64u_dec(body.get("attestationObject"))
    att, _p = cbor_decode(att_raw)
    if not isinstance(att, dict) or not isinstance(att.get("authData"), bytes):
        raise AuthError("attestationObject 를 읽지 못했습니다", 400, "bad_attestation")
    ad = _parse_auth_data(att["authData"], rp_id)
    if not ad["up"] or not ad["uv"]:
        raise AuthError("기기 잠금(지문·얼굴·PIN)을 확인해야 등록됩니다", 400, "no_uv")
    if not ad.get("cred_id"):
        raise AuthError("credentialId 가 없습니다", 400, "bad_auth_data")
    pub = cose_to_pub(ad.get("cose"))
    cred = {
        "id": b64u(ad["cred_id"]),
        "name": (str(name or "").strip()[:40] or device_label(ua)),
        "pub": {"alg": pub["alg"], **{k: b64u(v) for k, v in pub.items() if isinstance(v, bytes)}},
        "alg": pub["alg"],
        "sign_count": int(ad["sign_count"] or 0),
        "at": _now_iso(),
        "transports": [str(t)[:20] for t in (body.get("transports") or ["internal"])][:5],
        "ua": str(ua or "")[:160],
    }
    add_cred(cred)
    return cred


def finish_login(body, rp_id, origin):
    """지문 로그인 검증 — 성공하면 세션을 만들고 (token, ttl, cred) 를 준다."""
    body = body or {}
    cred = _find_cred(body.get("id"))
    if not cred:
        raise AuthError("이 기기에 등록된 지문이 없습니다 — 비밀번호로 들어와 등록해 주세요",
                        404, "unknown_cred")
    raw = b64u_dec(body.get("clientDataJSON"))
    try:
        cd = json.loads(raw.decode("utf-8"))
    except Exception:  # noqa: BLE001
        raise AuthError("clientDataJSON 을 읽지 못했습니다", 400, "bad_client_data")
    if cd.get("type") != "webauthn.get":
        raise AuthError("로그인 형식이 아닙니다(type)", 400, "bad_type")
    if not take_challenge(cd.get("challenge"), "auth"):
        raise AuthError("챌린지가 만료됐어요 — 다시 눌러 주세요", 400, "bad_challenge")
    got_or = str(cd.get("origin") or "").rstrip("/")
    if origin and got_or.lower() != origin.lower():
        raise AuthError(f"접속 주소가 달라 지문을 확인했어요({got_or}) — 같은 주소로 다시 열어 주세요",
                        400, "bad_origin")
    auth_data = b64u_dec(body.get("authenticatorData"))
    ad = _parse_auth_data(auth_data, rp_id)
    if not ad["up"] or not ad["uv"]:
        raise AuthError("지문·얼굴·PIN 확인이 필요합니다", 400, "no_uv")
    sig = b64u_dec(body.get("signature"))
    msg = auth_data + hashlib.sha256(raw).digest()
    pub = {k: b64u_dec(v) for k, v in (cred.get("pub") or {}).items()
           if k in ("x", "y", "n", "e") and isinstance(v, str)}
    if not verify_signature(int(cred.get("alg") or -7), pub, msg, sig):
        raise AuthError("지문 서명이 맞지 않습니다", 401, "bad_signature")
    # 서명 카운터는 0(플랫폼 인증기)·증가만 허용. 감소하면 복제 의심.
    prev = int(cred.get("sign_count") or 0)
    now_count = int(ad.get("sign_count") or 0)
    if now_count and prev and now_count < prev:
        raise AuthError("지문 카운터가 줄었습니다 — 다시 등록해 주세요", 401, "bad_counter")
    touch_cred(cred["id"], now_count or prev)
    return cred
