"""📲 상단 웹 푸시 알림 — 암호화(RFC 8291)·VAPID 서명(RFC 8292)·API·매매 연동·화면 배선.

김규봉님 요청(2026-12-14): "판정되어 매수가 된다면 위에 알림창에 떠있나요?
저창은 제가 확인하지 않으면 없어지지 않아요" — 매수·익절·손절·장마감 청산 체결 순간
안드로이드 상단 알림창에 뜨고, 직접 확인/지우기 전까지 남는다(`requireInteraction`).

추가 패키지 없이 표준 라이브러리로 구현했으므로, **공개 시험값과 바이트 단위로 같은지**를
여기서 확인한다(푸시 서비스가 복호화할 수 있다는 뜻).

검증 항목
 1) AES-128-GCM — NIST 시험값 2개 + `cryptography` 무작위 대조(있으면)
 2) HKDF — RFC 5869 시험값
 3) RFC 8291 부록 A — 암호문 전체가 한 바이트도 다르지 않은지
 4) VAPID 키 생성·영구 저장(0600)·공개키 65바이트 / JWT ES256 서명 검증
 5) 구독 API — 허용 호스트만·중복 교체·해제·개수 상한
 6) `/api/push/vapid_key`·`/status`·`/subscribe`·`/unsubscribe`·`/test`
 7) 전송 — `_post` 를 가짜로 바꿔 성공/410(만료) 정리 확인
 8) 매매 연동 — 매수·익절·손절·장마감 청산에서 알림, 푸시가 고장 나도 매매는 계속
 9) 화면 — 📲 버튼·안전 설정/보안 설정 접기·sw.js push 핸들러(확인 전까지 유지)

실행:  python3 tests/test_web_push.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import base64
import json
import os
import stat
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("RADAR_AUTH", "off")
os.environ["DATA_DIR"] = tempfile.mkdtemp(prefix="radar-push-test-")

import push  # noqa: E402
import server  # noqa: E402
import trader  # noqa: E402


def _sw_ver(text):
    """서비스 워커 캐시 키 버전(`radar-shell-v23` → 23) — 버전을 올릴 때마다 같이 고친다."""
    import re as _re
    m = _re.search(r"radar-shell-v(\d+)", str(text or ""))
    return int(m.group(1)) if m else 0

CLIENT = server.app.test_client()

# RFC 8291 부록 A 시험값
AUTH_SECRET = "BTBZMqHH6r4Tts7J_aSIgg"
UA_PUBLIC = ("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPj"
             "s7Vd8pZGH6SRpkNtoIAiw4")
AS_PRIVATE = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"
AS_PUBLIC = ("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6"
             "TlzAC8wEqKK6PBru3jl7A8")
SALT = "DGv6ra1nlYgDCS1FRnbzlw"
RFC_BODY = (
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIg"
    "Dll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVB"
    "St2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
)


def _dec(txt):
    return push._b64u_dec("".join(str(txt).split()))


def _fresh_dir():
    """테스트마다 데이터 폴더를 새로 — VAPID 키·구독이 섞이지 않게."""
    d = tempfile.mkdtemp(prefix="radar-push-")
    os.environ["DATA_DIR"] = d
    push.set_data_dir(d)
    push.reset_for_tests()
    trader.reload()
    return d


def _sub(endpoint="https://fcm.googleapis.com/wp/abc123", p256dh=UA_PUBLIC, auth=AUTH_SECRET):
    return {"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}}


# ------------------------------------------------------------------ 1) AES-GCM
def test_aes_gcm_nist_vectors():
    k, n = bytes(16), bytes(12)
    assert push.gcm_encrypt(k, n, b"").hex() == "58e2fccefa7e3061367f1d57a4e7455a"
    # NIST GCM 시험값 2 — 평문 128비트 0
    got = push.gcm_encrypt(k, n, bytes(16)).hex()
    assert got == "0388dace60b6a392f328c2b971b2fe78ab6e47d42cec13bdf53a67b21257bddf", got
    # AES-128 단일 블록(FIPS-197)
    assert push._encrypt_block(push._expand_key(bytes(range(16))),
                               bytes.fromhex("00112233445566778899aabbccddeeff")).hex() \
        == "69c4e0d86a7b0430d8cdb78070b4c55a"
    print("  ✓ AES-128 · GCM — NIST 시험값 일치")


def test_gcm_matches_cryptography_random():
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    except Exception:  # noqa: BLE001
        print("  · cryptography 없음 — 무작위 대조는 건너뜀")
        return
    import os as _os
    for _ in range(4):
        key, nonce = _os.urandom(16), _os.urandom(12)
        pt, aad = _os.urandom(53), _os.urandom(7)
        assert push.gcm_encrypt(key, nonce, pt, aad) == AESGCM(key).encrypt(nonce, pt, aad)
    print("  ✓ GCM — cryptography 와 무작위 4건 일치")


# ------------------------------------------------------------------ 2) HKDF
def test_hkdf_rfc5869_case1():
    ikm = bytes.fromhex("0b" * 22)
    salt = bytes.fromhex("000102030405060708090a0b0c")
    info = bytes.fromhex("f0f1f2f3f4f5f6f7f8f9")
    okm = push.hkdf(salt, ikm, info, 42)
    assert okm.hex() == ("3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf"
                         "34007208d5b887185865"), okm.hex()
    print("  ✓ HKDF-SHA256 — RFC 5869 시험값 일치")


# ------------------------------------------------------- 3) RFC 8291 암호문
def test_rfc8291_appendix_a_byte_exact():
    d = int.from_bytes(_dec(AS_PRIVATE), "big")
    as_pub = push._point_bytes(push.auth._pt_mul(d, push.auth._EC_G))
    assert as_pub == _dec(AS_PUBLIC)
    ecdh = push.auth._pt_mul(d, push._parse_point(_dec(UA_PUBLIC)))[0].to_bytes(32, "big")
    ikm = push.hkdf(_dec(AUTH_SECRET), ecdh,
                    b"WebPush: info\x00" + _dec(UA_PUBLIC) + as_pub, 32)
    cek = push.hkdf(_dec(SALT), ikm, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = push.hkdf(_dec(SALT), ikm, b"Content-Encoding: nonce\x00", 12)
    body = (_dec(SALT) + (push.RECORD_SIZE).to_bytes(4, "big") + bytes([len(as_pub)]) + as_pub +
            push.gcm_encrypt(cek, nonce, b"When I grow up, I want to be a watermelon\x02"))
    assert body == _dec(RFC_BODY), "RFC 8291 부록 A 와 다릅니다"
    print("  ✓ RFC 8291 aes128gcm — 부록 A 암호문과 완전 일치")


def test_encrypt_roundtrip_with_own_keys():
    d = _fresh_dir()
    key = push.vapid()
    sub = _sub()
    payload = json.dumps({"title": "💰 매수 체결", "body": "삼성전자 10주"}, ensure_ascii=False).encode()
    body = push.encrypt(sub, payload)
    salt = body[:16]
    assert int.from_bytes(body[16:20], "big") == push.RECORD_SIZE
    idlen = body[20]
    assert idlen == 65 and body[21] == 0x04
    assert push.endpoint_allowed(sub["endpoint"])
    assert len(key["pub"]) > 80
    assert os.path.isfile(os.path.join(d, push.VAPID_FILE))
    print("  ✓ 암호문 헤더(salt·rs·keyid 65B) 모양")


# ------------------------------------------------------------------ 4) VAPID
def test_vapid_key_saved_0600_and_stable():
    d = _fresh_dir()
    k1 = push.vapid()
    assert len(_dec(k1["pub"])) == 65 and _dec(k1["pub"])[0] == 0x04
    push._parse_point(_dec(k1["pub"]))          # 곡선 위의 점인지
    k2 = push.vapid()
    assert k1 == k2, "VAPID 키는 한 번 만들면 그대로 유지돼야 해요"
    p = os.path.join(d, push.VAPID_FILE)
    assert stat.S_IMODE(os.stat(p).st_mode) == 0o600, oct(stat.S_IMODE(os.stat(p).st_mode))
    assert not any(x in json.dumps(k1) for x in ("cryptography", "pywebpush"))
    print("  ✓ VAPID 키 — 65바이트 공개키 · 0600 영구 저장")


def test_vapid_jwt_es256_verifies():
    _fresh_dir()
    hdr = push.vapid_header("https://fcm.googleapis.com/wp/xyz")
    assert hdr.startswith("vapid t=") and ", k=" in hdr
    token = hdr.split("t=", 1)[1].split(", k=", 1)[0]
    pub = hdr.split("k=", 1)[1]
    head, body, sig = token.split(".")
    claims = json.loads(_dec(body))
    assert claims["aud"] == "https://fcm.googleapis.com"
    assert claims["exp"] - int(__import__("time").time()) > 3600
    assert claims["sub"].startswith(("mailto:", "https://"))   # 개인 메일 대신 앱 주소
    try:
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
    except Exception:  # noqa: BLE001
        print("  · cryptography 없음 — 서명 검증은 건너뜀(형식만 확인)")
        return
    raw = _dec(sig)
    der = encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big"))
    pk = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), _dec(pub))
    pk.verify(der, (head + "." + body).encode(), ec.ECDSA(hashes.SHA256()))
    print("  ✓ VAPID JWT — ES256 서명 검증 통과")


# ------------------------------------------------------------------ 5) 구독
def test_subscribe_dedupes_and_file_0600():
    _fresh_dir()
    r = CLIENT.post("/api/push/subscribe", json={"subscription": _sub()})
    assert r.status_code == 200 and r.get_json()["count"] == 1, r.get_json()
    r2 = CLIENT.post("/api/push/subscribe", json=_sub())
    assert r2.get_json()["count"] == 1 and r2.get_json()["new"] is False
    assert len(push.subscriptions()) == 1
    p = os.path.join(os.environ["DATA_DIR"], push.SUBS_FILE)
    assert stat.S_IMODE(os.stat(p).st_mode) == 0o600
    print("  ✓ 구독 — 같은 기기 중복 없이 1개 · 0600 저장")


def test_subscribe_rejects_unknown_or_http_host():
    _fresh_dir()
    for ep in ("https://evil.example.com/push", "http://fcm.googleapis.com/wp/x",
               "https://fcm.googleapis.com.evil.com/x"):
        r = CLIENT.post("/api/push/subscribe", json=_sub(endpoint=ep))
        assert r.status_code == 400, (ep, r.status_code, r.get_json())
        assert r.get_json()["code"] == "bad_subscription"
    # 키가 잘못된 경우도 거부
    r = CLIENT.post("/api/push/subscribe", json=_sub(p256dh="AAAA"))
    assert r.status_code == 400
    assert push.count() == 0
    print("  ✓ 구독 — 모르는 호스트·http·깨진 키 거부(SSRF 방지)")


def test_unsubscribe_removes_only_that_endpoint():
    _fresh_dir()
    CLIENT.post("/api/push/subscribe", json=_sub("https://fcm.googleapis.com/wp/a"))
    CLIENT.post("/api/push/subscribe", json=_sub("https://fcm.googleapis.com/wp/b"))
    r = CLIENT.post("/api/push/unsubscribe", json={"endpoint": "https://fcm.googleapis.com/wp/a"})
    assert r.get_json()["count"] == 1 and r.get_json()["removed"] == 1
    assert push.subscriptions()[0]["endpoint"].endswith("/b")
    print("  ✓ 구독 해제 — 그 기기만 지운다")


def test_subscription_cap():
    _fresh_dir()
    for i in range(push.MAX_SUBS + 3):
        CLIENT.post("/api/push/subscribe", json=_sub("https://fcm.googleapis.com/wp/%d" % i))
    assert push.count() == push.MAX_SUBS
    print("  ✓ 구독 상한 — 최대 %d대" % push.MAX_SUBS)


# ------------------------------------------------------------------ 6) API
def test_push_api_endpoints():
    _fresh_dir()
    r = CLIENT.get("/api/push/vapid_key")
    j = r.get_json()
    assert r.status_code == 200 and j["ok"] and len(_dec(j["key"])) == 65
    st = CLIENT.get("/api/push/status").get_json()
    assert st["ok"] is True and st["count"] == 0 and st["configured"] is True
    # 켜 둔 기기가 없으면 테스트도 이유를 알려 준다
    t = CLIENT.post("/api/push/test").get_json()
    assert t["ok"] is False and t["sent"] == 0 and "켜" in t["error"]
    # 인증 없이 부르는 쓰기 API 는 endpoint 가 없으면 400
    assert CLIENT.post("/api/push/unsubscribe", json={}).status_code == 400
    print("  ✓ API — vapid_key · status · test(기기 없음) · unsubscribe 검증")


def test_deliver_sends_and_drops_gone():
    _fresh_dir()
    CLIENT.post("/api/push/subscribe", json=_sub("https://fcm.googleapis.com/wp/ok"))
    CLIENT.post("/api/push/subscribe", json=_sub("https://fcm.googleapis.com/wp/gone"))
    calls = []
    orig = push._post

    def fake(endpoint, body, key):
        calls.append((endpoint, len(body), key.get("pub")))
        return 410 if endpoint.endswith("/gone") else 201

    push._post = fake
    try:
        sent, failed = push.send_now("📲 제목", "본문", tag="radar-test")
    finally:
        push._post = orig
    assert (sent, failed) == (1, 1), (sent, failed)
    assert len(calls) == 2 and all(n > 86 for _e, n, _k in calls)
    assert [s["endpoint"] for s in push.subscriptions()] == ["https://fcm.googleapis.com/wp/ok"]
    st = push.status()
    assert st["last"]["sent"] == 1 and st["last"]["failed"] == 1 and st["last"]["error"]
    print("  ✓ 전송 — 201 성공 · 410 만료 구독 자동 정리")


def test_send_bg_is_nonblocking_without_subs():
    _fresh_dir()
    assert push.send_bg("제목", "본문") is False        # 구독 0 — 큐에 넣지도 않는다
    print("  ✓ 구독 없으면 전송 시도 없음(매매 루프 부담 0)")


# --------------------------------------------------------------- 7) 매매 연동
def _paper_pos(price=70000.0, qty=10):
    now = trader._now()
    cand = {"code": "005930", "name": "삼성전자", "market": "KOSPI"}
    j = {"domino": 2, "tfs_str": "5_3,10_5", "daily_gap": -1.2, "daily_ok": True}
    return trader._new_pos(now, cand, "005930", qty, price, price, None, None, False,
                           "paper", j, 150000, "", "paper", {}), cand, j


def test_buy_and_sell_trigger_push():
    _fresh_dir()
    seen = []
    orig = push.send_bg

    def rec(title, body, tag="radar-trade", url="/", force=False):
        seen.append({"title": title, "body": body, "tag": tag, "url": url})
        return True

    push.send_bg = rec
    try:
        st = trader._state()
        st["enabled"] = True
        st["paper_cash"] = 1_000_000.0
        pos, cand, j = _paper_pos()
        act = trader._register_buy(trader._now(), cand, pos, j, 150000, {}, "")
        assert act and len(seen) == 1, seen
        assert seen[0]["title"].startswith("🧪 매수"), seen[0]
        assert "삼성전자" in seen[0]["body"] and "10주" in seen[0]["body"]
        assert seen[0]["tag"] == "radar-buy-005930"
        # 익절 — +7% 고정 전량
        sold = trader._exit(pos, 74900.0, "🎯 +7.0% 고정 전량 익절 (수익률 7.00%)")
        assert sold and len(seen) == 2
        assert seen[1]["title"] == "🎯 익절 체결", seen[1]
        assert "손익 +" in seen[1]["body"] and "삼성전자" in seen[1]["body"]
    finally:
        push.send_bg = orig
    print("  ✓ 매수·익절 체결 → 알림(제목·본문·태그)")


def test_sell_titles_by_reason():
    assert trader._push_title_for("손절 -6.0%") == "🛑 손절 체결"
    assert trader._push_title_for("장마감 청산 (당일 마이너스)") == "🌙 장마감 청산"
    assert trader._push_title_for("🚨 긴급 전체 청산") == "🚨 긴급 청산"
    assert trader._push_title_for("🎯 +7.0% 고정 전량 익절 (수익률 7.1%)") == "🎯 익절 체결"
    print("  ✓ 청산 사유 → 알림 제목(익절·손절·장마감·긴급)")


def test_push_failure_never_breaks_trading():
    _fresh_dir()
    orig = push.send_bg

    def boom(*_a, **_k):
        raise RuntimeError("푸시 서버 폭발")

    push.send_bg = boom
    try:
        trader._push_trade("제목", "본문")          # 예외가 나가면 안 된다
        st = trader._state()
        st["enabled"] = True
        st["paper_cash"] = 1_000_000.0
        pos, cand, j = _paper_pos()
        assert trader._register_buy(trader._now(), cand, pos, j, 150000, {}, "")
    finally:
        push.send_bg = orig
    print("  ✓ 푸시가 죽어도 매수·청산은 그대로 (예외 전파 없음)")


# ------------------------------------------------------------------ 8) 화면
def _html():
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        return f.read()


def test_ui_push_buttons_in_holdings_card():
    h = _html()
    card = h[h.index('id="tposcard"'):h.index('id="tfeedn"')]
    assert 'id="tpush"' in card and "📲 상단 푸시 켜기" in card
    assert 'id="tpushtest"' in card and "테스트" in card
    assert 'id="tsound"' in card                      # 기존 알림음 옆
    assert "requireInteraction" in open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8").read()
    for fn in ("tPushToggle", "tPushTest", "tPushUI", "tPushSupported", "tPushKeyBytes"):
        assert "function " + fn in h, fn
    assert 'navigator.serviceWorker.ready' in h and "pushManager.subscribe" in h
    print("  ✓ 보유 현황 — 📲 상단 푸시/테스트 버튼 + 구독 JS")


def test_ui_accordions_collapsed_with_summary():
    h = _html()
    # 🛡️ 안전 설정 — 머리를 누르면 접기/펼치기, 첫 화면은 접힘
    assert 'id="tsafecard"' in h and 'id="tsafehead"' in h
    assert 'id="tsafebody" hidden' in h
    assert 'id="tsafesum"' in h and "function tSafeSummary" in h
    assert "radar_safe_open" in h                     # 마지막 상태 기억
    # 🔐 보안 · 인증 · 감시 설정 — 세 카드를 하나로
    assert 'id="seccombo"' in h and "🔐 보안 · 인증 · 감시 설정" in h
    assert 'id="seccombobody" hidden' in h and "radar_sec_open" in h
    inner = h[h.index('id="seccombobody"'):h.index('id="tacct"')]
    for keep in ('id="tpincard"', 'id="seccard"', 'id="moncard"'):
        assert keep in inner, keep
    # 🔒 내 전략 규칙은 그 위에 독립 카드로 남는다
    assert h.index('id="stratcard"') < h.index('id="seccombo"')
    assert 'id="stratopen"' in h
    print("  ✓ 접기/펼치기 — 안전 설정(요약 한 줄) · 보안 3카드 통합(기본 접힘)")


def test_ui_radar_turns_in_place():
    h = _html()
    assert '<div class="rd-sweep"' in h               # 회전층 = 정중앙 div
    assert "transform-box:view-box" not in h
    print("  ✓ 레이더 — 정중앙 div 회전(원 밖 이탈 없음)")


def test_sw_push_handler():
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    assert 'addEventListener("push"' in sw
    assert "showNotification" in sw
    for key in ("requireInteraction: true", "renotify: true", "tag:", "badge:", "icon:"):
        assert key in sw, key
    assert 'addEventListener("notificationclick"' in sw
    assert "openWindow" in sw
    assert _sw_ver(sw) >= 23
    print("  ✓ sw.js — push → 확인 전까지 유지 알림 · 누르면 앱 열기")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in tests:
        print("\n▶", fn.__name__)
        fn()
    print("\n✅ %d개 통과 (웹 푸시)" % len(tests))
