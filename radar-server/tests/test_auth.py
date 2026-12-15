"""🔐 앱 입장 잠금 — 세션 쿠키 · 비밀번호 · 지문(WebAuthn/패스키) 단위 테스트.

네트워크·외부 패키지 없이 돈다. 지문은 **진짜 서명**을 만들어 검증한다
(P-256 ECDSA 를 테스트 안에서 직접 서명 → 서버의 순수 파이썬 검증기를 통과해야 한다).

검증 항목
 1) 로그인 전에는 /api/* 가 전부 401 이고, 응답에 스캔·관심종목·잔고가 담기지 않는다
 2) `/` 는 앱 HTML 대신 잠금 화면(auth.html) — /index.html 직접 요청도 404
 3) 최초 1회 입장 비밀번호 설정(4~12자리) · 실전 PIN 이 있으면 PIN 확인이 먼저
 4) 비밀번호 로그인 · 틀린 비번 5회 → 60초 잠금(그동안 맞는 비번도 429)
 5) 로그아웃 · 비밀번호 변경(다른 기기 세션 끊김) · 쿠키 HttpOnly/SameSite/Secure
 6) 지문 등록(begin→finish) · 지문 로그인 · 서명/출처/챌린지/사용자확인 불일치 거부 · 삭제
 7) 잠금 화면·상태 응답에 해시·솔트·공개키가 나가지 않는다
 8) /health · /chart(중계 토큰) 는 잠금과 무관하게 그대로

실행:  python3 tests/test_auth.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import functools
import hashlib
import json
import os
import secrets
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("RADAR_AUTH", "off")
os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-auth-test-"))

import auth  # noqa: E402
import server  # noqa: E402
import trader  # noqa: E402

ORIGIN = "http://localhost"
RP_ID = "localhost"
PW = "abcd1234"


# ============================================================ 테스트 환경
def _up(tmp=None):
    os.environ["RADAR_AUTH"] = "on"
    d = tmp or tempfile.mkdtemp(prefix="radar-auth-")
    auth.set_data_dir(d)
    auth.reload()
    return d


def _down():
    os.environ["RADAR_AUTH"] = "off"
    auth.set_data_dir(tempfile.mkdtemp(prefix="radar-auth-off-"))
    auth.reload()


def with_auth(fn):
    """테스트마다 새 data 폴더 + 잠금 켜기, 끝나면 끄기(다른 테스트 파일 보호)."""
    @functools.wraps(fn)
    def wrapper(*a, **kw):
        _up()
        try:
            return fn(*a, **kw)
        finally:
            _down()
    return wrapper


def client(**kw):
    return server.app.test_client(**kw)


def login(c, pw=PW, **extra):
    body = {"password": pw}
    body.update(extra)
    return c.post("/api/auth/login", json=body)


def set_pw(c, pw=PW):
    return c.post("/api/auth/setup", json={"password": pw})


# ============================================================ WebAuthn 도우미
def _cbor_head(major, n):
    if n < 24:
        return bytes([(major << 5) | n])
    if n < 256:
        return bytes([(major << 5) | 24, n])
    if n < 65536:
        return bytes([(major << 5) | 25]) + n.to_bytes(2, "big")
    return bytes([(major << 5) | 26]) + n.to_bytes(4, "big")


def cbor(v):
    """아주 작은 CBOR 인코더 — int·bytes·str·dict·bool 만(테스트용)."""
    if isinstance(v, bool):
        return b"\xf5" if v else b"\xf4"
    if isinstance(v, int):
        return _cbor_head(0, v) if v >= 0 else _cbor_head(1, -1 - v)
    if isinstance(v, bytes):
        return _cbor_head(2, len(v)) + v
    if isinstance(v, str):
        b = v.encode("utf-8")
        return _cbor_head(3, len(b)) + b
    if isinstance(v, dict):
        out = _cbor_head(5, len(v))
        for k, val in v.items():
            out += cbor(k) + cbor(val)
        return out
    raise TypeError(type(v))


def der_sig(r, s):
    def enc(n):
        b = n.to_bytes((n.bit_length() + 7) // 8 or 1, "big")
        if b[0] & 0x80:
            b = b"\x00" + b
        return b"\x02" + bytes([len(b)]) + b
    body = enc(r) + enc(s)
    return b"\x30" + bytes([len(body)]) + body


def new_key():
    d = secrets.randbelow(auth._EC_N - 1) + 1
    return d, auth._pt_mul(d, auth._EC_G)


def sign(d, msg):
    h = int.from_bytes(hashlib.sha256(msg).digest(), "big") % auth._EC_N
    k = secrets.randbelow(auth._EC_N - 1) + 1
    r = auth._pt_mul(k, auth._EC_G)[0] % auth._EC_N
    s = (pow(k, auth._EC_N - 2, auth._EC_N) * (h + r * d)) % auth._EC_N
    return r or 1, s or 1


def cose_key(x, y):
    return cbor({1: 2, 3: -7, -1: 1,
                 -2: int(x).to_bytes(32, "big"),
                 -3: int(y).to_bytes(32, "big")})


def auth_data(rp_id, flags, count, cred_id=None, cose=None):
    ad = hashlib.sha256(rp_id.encode()).digest() + bytes([flags]) + int(count).to_bytes(4, "big")
    if cred_id is not None:
        ad += b"\x00" * 16 + len(cred_id).to_bytes(2, "big") + cred_id + cose
    return ad


def client_data(kind, challenge, origin=ORIGIN):
    return json.dumps({"type": kind, "challenge": challenge, "origin": origin,
                       "crossOrigin": False}).encode("utf-8")


def register(c, d, q, origin=ORIGIN, rp_id=RP_ID, name="", uv=True, tamper_key=False):
    """지문 등록 — begin → (브라우저 대신) attestationObject 생성 → finish."""
    j = c.post("/api/auth/webauthn/register/begin", json={}).get_json()
    assert j and j["ok"], j
    pk = j["publicKey"]
    cred_id = secrets.token_bytes(16)
    flags = 0x45 if uv else 0x41                      # UP | UV | AT
    ad = auth_data(rp_id, flags, 0, cred_id, cose_key(*q))
    att = cbor({"fmt": "none", "attStmt": {}, "authData": ad})
    if tamper_key:                                     # 곡선 밖의 점
        att = cbor({"fmt": "none", "attStmt": {},
                    "authData": auth_data(rp_id, flags, 0, cred_id,
                                          cose_key(q[0], (q[1] + 1) % auth._EC_P))})
    r = c.post("/api/auth/webauthn/register/finish", json={
        "clientDataJSON": auth.b64u(client_data("webauthn.create", pk["challenge"], origin)),
        "attestationObject": auth.b64u(att),
        "transports": ["internal"],
        "name": name,
    })
    return r, cred_id


def bio_login(c, d, cred_id, origin=ORIGIN, rp_id=RP_ID, count=1, bad_sig=False,
              flags=0x05, challenge_override=None):
    """지문 로그인 — begin → 서명 생성 → finish."""
    j = c.post("/api/auth/webauthn/login/begin", json={}).get_json()
    assert j and j["ok"], j
    ch = challenge_override if challenge_override is not None else j["publicKey"]["challenge"]
    ad = auth_data(rp_id, flags, count)
    cd = client_data("webauthn.get", ch, origin)
    r_, s_ = sign(d, ad + hashlib.sha256(cd).digest())
    if bad_sig:
        s_ = (s_ + 1) % auth._EC_N
    return c.post("/api/auth/webauthn/login/finish", json={
        "id": auth.b64u(cred_id),
        "clientDataJSON": auth.b64u(cd),
        "authenticatorData": auth.b64u(ad),
        "signature": auth.b64u(der_sig(r_, s_)),
    })


# ============================================================ 1) 잠금·설정 화면
@with_auth
def test_gate_before_login():
    c = client()
    st = c.get("/api/auth/status").get_json()
    assert st["ok"] and st["setup"] is True and st["logged_in"] is False

    r = c.get("/api/load?mode=up3")
    assert r.status_code == 401, r.status_code
    body = r.get_json()
    assert body["code"] == "unauthorized" and body["setup"] is True and body["needs_login"] is True
    for k in ("scan", "watch", "modes", "trader", "hits"):
        assert k not in body, k
    assert "no-store" in (r.headers.get("Cache-Control") or "")

    # 앱 HTML 대신 잠금 화면 — 앱 화면 요소(id=cards 등)는 내려가지 않는다
    page = c.get("/")
    assert page.status_code == 200
    html = page.get_data(as_text=True)
    assert "지문으로 열기" in html and "입장 비밀번호" in html
    assert 'id="cards"' not in html and "포착 레이더" not in html
    assert page.headers.get("X-Radar-Gate") == "1"
    assert c.get("/static/index.html").status_code == 404
    gate_page = c.get("/index.html")            # 직접 열어도 잠금 화면
    assert gate_page.headers.get("X-Radar-Gate") == "1"
    assert 'id="cards"' not in gate_page.get_data(as_text=True)

    # 잠금과 무관한 것: 헬스·중계(중계는 자체 토큰), 아이콘·매니페스트
    assert c.get("/health").status_code == 200
    assert c.post("/chart", json={}).status_code == 401     # 중계 토큰 없음
    assert c.get("/manifest.json").status_code == 200
    assert c.get("/auth.html").status_code == 200
    print("  ✓ 로그인 전 /api/* 는 401 · 앱 HTML·데이터 미노출 · 헬스/중계는 그대로")


# ============================================================ 2) 설정 → 로그인 → 잠금
@with_auth
def test_setup_login_logout():
    c = client()
    bad = set_pw(c, "12")
    assert bad.status_code == 400 and bad.get_json()["code"] == "bad_format"
    bad = set_pw(c, "a" * 13)
    assert bad.status_code == 400

    r = set_pw(c)
    assert r.status_code == 200 and r.get_json()["ok"] is True
    cookie = r.headers.get("Set-Cookie") or ""
    assert auth.SESSION_COOKIE in cookie
    low = cookie.lower()
    assert "httponly" in low and "samesite=lax" in low and "secure" not in low   # http 이므로 Secure 없음
    assert auth.path().endswith("auth.json")
    saved = json.load(open(auth.path(), encoding="utf-8"))
    assert saved["pw_hash"] and saved["pw_salt"] and PW not in json.dumps(saved)

    assert c.get("/api/load?mode=up3").status_code == 200
    page = c.get("/")
    assert 'id="cards"' in page.get_data(as_text=True) and page.headers.get("X-Radar-Gate") is None

    # 다른 기기(새 클라이언트)는 여전히 잠김
    other = client()
    assert other.get("/api/load?mode=up3").status_code == 401
    assert set_pw(other).status_code == 409                  # 이미 설정됨

    # 로그아웃 → 즉시 다시 잠김
    assert c.post("/api/auth/logout").status_code == 200
    assert c.get("/api/load?mode=up3").status_code == 401

    # 틀린 비번 → 403, 맞는 비번 → 200
    r = login(c, "nope1234")
    assert r.status_code == 403 and r.get_json()["code"] == "bad_password"
    r = login(c)
    assert r.status_code == 200 and c.get("/api/load?mode=up3").status_code == 200
    print("  ✓ 최초 설정(4~12자리) · 로그인 · 로그아웃 · 다른 기기는 계속 401")


@with_auth
def test_login_lockout_5_then_60s():
    c = client()
    set_pw(c)
    c.post("/api/auth/logout")
    for i in range(4):
        r = login(c, "wrong%03d" % i)
        assert r.status_code == 403, (i, r.status_code)
        assert "남은 시도 %d회" % (4 - i) in r.get_json()["error"]
    r = login(c, "wrong999")
    assert r.status_code == 429 and r.get_json()["retry_after"] == 60
    # 잠긴 동안에는 맞는 비번도 막힌다
    r = login(c, PW)
    assert r.status_code == 429 and r.get_json()["retry_after"] > 0
    st = c.get("/api/auth/status").get_json()
    assert st["locked_for"] > 0 and st["fails_left"] == 5
    # 시간이 지나면 다시 (서버 시계를 과거로 돌려 잠금 해제)
    stt = auth._load()
    stt["lock_until"] = 0
    auth._save(stt)
    assert login(c, PW).status_code == 200
    print("  ✓ 비번 5회 실패 → 60초 잠금(그동안 맞는 비번도 429) · 지나면 풀림")


@with_auth
def test_password_change_keeps_this_drops_others():
    a, b = client(), client()
    set_pw(a)
    login(b)
    assert a.get("/api/load?mode=up3").status_code == 200
    assert b.get("/api/load?mode=up3").status_code == 200

    r = a.post("/api/auth/password", json={"old": "nope1234", "new": "newpw123"})
    assert r.status_code == 403
    r = a.post("/api/auth/password", json={"old": PW, "new": "1"})
    assert r.status_code == 400
    r = a.post("/api/auth/password", json={"old": PW, "new": "newpw123"})
    assert r.status_code == 200

    assert a.get("/api/load?mode=up3").status_code == 200        # 지금 기기는 유지
    assert b.get("/api/load?mode=up3").status_code == 401        # 다른 기기는 끊김
    assert login(client(), PW).status_code == 403                # 옛 비번
    assert login(client(), "newpw123").status_code == 200        # 새 비번
    print("  ✓ 비밀번호 변경 — 지금 기기 유지 · 다른 기기 세션 끊김")


@with_auth
def test_secure_cookie_behind_https_proxy():
    c = client()
    r = c.post("/api/auth/setup", json={"password": PW},
               base_url="https://radar.example.com",
               headers={"X-Forwarded-Proto": "https", "X-Forwarded-Host": "radar.example.com"})
    assert r.status_code == 200
    cookie = (r.headers.get("Set-Cookie") or "").lower()
    assert "secure" in cookie and "httponly" in cookie and "samesite=lax" in cookie
    # HTTPS 뒤에서도 세션이 그대로 유지
    assert c.get("/api/load?mode=up3", base_url="https://radar.example.com",
                 headers={"X-Forwarded-Proto": "https"}).status_code == 200
    print("  ✓ HTTPS(Caddy 뒤)에서는 Secure 쿠키 · X-Forwarded-Proto 인식")


# ============================================================ 3) 실전 PIN 확인
@with_auth
def test_setup_needs_trader_pin_when_configured():
    c = client()
    old_conf, old_verify = trader.pin_configured, trader.verify_pin

    def fake_configured():
        return True

    def fake_verify(pin):
        if str(pin) != "2468":
            raise trader.PinError("PIN이 맞지 않습니다 (남은 시도 4회)", 403)

    trader.pin_configured, trader.verify_pin = fake_configured, fake_verify
    try:
        st = c.get("/api/auth/status").get_json()
        assert st["trader_pin"] is True and st["setup"] is True
        r = c.post("/api/auth/setup", json={"password": PW})
        assert r.status_code == 403 and r.get_json()["code"] == "trader_pin_required"
        r = c.post("/api/auth/setup", json={"password": PW, "trader_pin": "0000"})
        assert r.status_code == 403 and r.get_json()["code"] == "bad_trader_pin"
        assert auth.password_set() is False
        r = c.post("/api/auth/setup", json={"password": PW, "trader_pin": "2468"})
        assert r.status_code == 200 and auth.password_set() is True
    finally:
        trader.pin_configured, trader.verify_pin = old_conf, old_verify
    print("  ✓ 실전 PIN 이 있으면 최초 설정 때 PIN 확인이 먼저(타인이 먼저 채가기 차단)")


# ============================================================ 4) 지문(WebAuthn)
@with_auth
def test_webauthn_register_and_login():
    c = client()
    set_pw(c)
    d, q = new_key()

    begin = c.post("/api/auth/webauthn/register/begin", json={}).get_json()
    assert begin["ok"] and begin["publicKey"]["rp"]["id"] == RP_ID
    assert begin["publicKey"]["authenticatorSelection"]["userVerification"] == "required"
    assert begin["publicKey"]["authenticatorSelection"]["authenticatorAttachment"] == "platform"
    assert {"type": "public-key", "alg": -7} in begin["publicKey"]["pubKeyCredParams"]

    r, cred_id = register(c, d, q, name="테스트 기기")
    assert r.status_code == 200, r.get_json()
    body = r.get_json()
    assert body["ok"] and body["cred"]["name"] == "테스트 기기"
    assert body["cred"]["id"] == auth.b64u(cred_id)
    assert len(body["creds"]) == 1

    st = c.get("/api/auth/status").get_json()
    assert st["cred_count"] == 1
    assert c.get("/api/auth/webauthn/creds").get_json()["creds"][0]["id"] == auth.b64u(cred_id)

    # 잠금 화면에서 지문 로그인
    c.post("/api/auth/logout")
    assert c.get("/api/load?mode=up3").status_code == 401
    r = bio_login(c, d, cred_id, count=1)
    assert r.status_code == 200, r.get_json()
    assert c.get("/api/load?mode=up3").status_code == 200

    # 한 번 더 (서명 카운터 증가)
    c.post("/api/auth/logout")
    assert bio_login(c, d, cred_id, count=2).status_code == 200
    print("  ✓ 지문 등록(begin→finish) · 지문 로그인 · 카운터 증가 · 목록/상태 반영")


@with_auth
def test_webauthn_rejects_wrong_proofs():
    c = client()
    set_pw(c)
    d, q = new_key()
    r, cred_id = register(c, d, q)
    assert r.status_code == 200
    c.post("/api/auth/logout")
    other_d, _q2 = new_key()

    assert bio_login(c, other_d, cred_id).status_code == 401            # 남의 개인키
    assert c.get("/api/load?mode=up3").status_code == 401
    assert bio_login(c, d, cred_id, bad_sig=True).status_code == 401    # 서명 변조
    assert bio_login(c, d, cred_id, origin="https://evil.example").status_code == 400   # 출처
    assert bio_login(c, d, cred_id, rp_id="evil.example").status_code == 400            # RP ID
    assert bio_login(c, d, cred_id, challenge_override="AAAA").status_code == 400       # 챌린지
    assert bio_login(c, d, cred_id, flags=0x01).status_code == 400                      # 지문 확인 없음
    assert bio_login(c, d, secrets.token_bytes(16)).status_code == 404                  # 모르는 기기
    assert c.get("/api/load?mode=up3").status_code == 401

    # 그래도 진짜 서명은 통과
    assert bio_login(c, d, cred_id).status_code == 200
    print("  ✓ 지문 — 남의 키·변조 서명·다른 출처/RP/챌린지·사용자확인 없음 모두 거부")


@with_auth
def test_webauthn_register_needs_session_and_delete():
    c = client()
    set_pw(c)
    d, q = new_key()
    r, cred_id = register(c, d, q)
    assert r.status_code == 200

    r = c.post("/api/auth/webauthn/delete", json={"id": auth.b64u(cred_id)})
    assert r.status_code == 200 and r.get_json()["creds"] == []
    assert c.get("/api/auth/status").get_json()["cred_count"] == 0
    assert c.post("/api/auth/webauthn/login/begin", json={}).status_code == 404   # 등록된 지문 없음

    c.post("/api/auth/logout")
    assert c.post("/api/auth/webauthn/register/begin", json={}).status_code == 401
    assert c.post("/api/auth/webauthn/register/finish", json={}).status_code == 401
    assert c.get("/api/auth/webauthn/creds").status_code == 401
    assert c.post("/api/auth/webauthn/delete", json={"id": "x"}).status_code == 401
    print("  ✓ 등록·삭제는 로그인한 세션에서만 · 지문 지우면 지문 로그인도 사라짐")


@with_auth
def test_status_never_leaks_secrets():
    c = client()
    set_pw(c)
    d, q = new_key()
    register(c, d, q)
    st = c.get("/api/auth/status").get_json()
    blob = json.dumps(st)
    for k in ("pw_hash", "pw_salt", "salt", "hash", "creds", "pub", "token"):
        assert k not in st, k
    assert PW not in blob
    creds = c.get("/api/auth/webauthn/creds").get_json()
    assert set(creds["creds"][0]) == {"id", "name", "at", "alg", "sign_count"}
    print("  ✓ 상태·목록 응답에 해시·솔트·세션토큰·공개키가 나가지 않는다")


# ============================================================ 5) 꺼진 상태
def test_auth_off_bypasses_everything():
    os.environ["RADAR_AUTH"] = "off"
    try:
        auth.set_data_dir(tempfile.mkdtemp(prefix="radar-off-"))
        auth.reload()
        c = client()
        assert c.get("/api/load?mode=up3").status_code == 200
        assert 'id="cards"' in c.get("/").get_data(as_text=True)
        assert c.get("/api/auth/status").get_json()["enabled"] is False
        # 잠금 OFF 에서는 🤖 자동매매 탭이 부르는 지문 목록도 401 이 아니어야 한다
        # (401 을 받으면 화면이 잠금으로 돌아가 reload 를 반복한다 — 2026-12-15 수정)
        r = c.get("/api/auth/webauthn/creds")
        assert r.status_code == 200, r.status_code
        assert r.get_json()["ok"] is True
        assert c.get("/api/journal/calendar?mode=live").status_code == 200
        assert c.get("/api/journal/scoreboard?mode=live").status_code == 200
    finally:
        os.environ["RADAR_AUTH"] = "off"
    print("  ✓ RADAR_AUTH=off 면 잠금 없이 그대로(테스트·비상용)")


# ============================================================ 직접 실행
if __name__ == "__main__":
    import inspect
    names = [n for n, f in sorted(globals().items())
             if n.startswith("test_") and callable(f)]
    tests = [globals()[n] for n in names]
    print(f"입장 잠금 테스트 {len(tests)}개")
    fails = 0
    for t in tests:
        try:
            if t is test_auth_off_bypasses_everything:
                t()          # 환경을 스스로 켜고 끈다
            elif getattr(t, "__wrapped__", None) is not None:
                t()          # with_auth 데코레이터가 _up/_down 처리
            else:
                _up()
                try:
                    t()
                finally:
                    _down()
        except AssertionError as e:
            fails += 1
            print(f"  ✗ {getattr(t, '__wrapped__', t).__name__}: {e}")
    print("전부 통과" if not fails else f"{fails}개 실패")
    sys.exit(1 if fails else 0)
