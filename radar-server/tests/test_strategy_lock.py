"""🔒 내 전략 규칙 — 상세 전략·수식을 한곳에 모아 비밀번호로 잠그기 (2026-12-14).

김규봉님 요청: "앱에 트레이딩 규칙이나 전략이 너무 상세히 설명되어 있는데 한곳에 모아
비번으로 잠가 주세요 ~ 실시간 감시란에 '역배열 대기 중'은 있어도 괜찮습니다"

검증 항목
 1) 규칙 본문은 화면(index.html)에 없다 — 수식(111<222<…, RSI, (H+L+C)/3)이 HTML 에 없고
    `🔒 내 전략 규칙 보기` 버튼·잠금 모달만 있다
 2) 잠금·PIN 이 모두 없으면(테스트·복구) `open` — 바로 열린다(RADAR_AUTH=off)
 3) 실전 PIN 이 있으면 PIN 없이는 403 · 틀린 PIN 403 · 맞는 PIN 200 + 본문
 4) 앱 입장 잠금(RADAR_AUTH=on)이면 로그인 전 401 · 비밀번호 없이 403 ·
    틀린 비밀번호 403 · 맞는 비밀번호 200 + 본문
 5) 본문에 실제 규칙(8가중 수식 · 짝 배수 · 청산 · 검증 성적)이 들어 있다

실행:  python3 tests/test_strategy_lock.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import functools
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("RADAR_AUTH", "off")
os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-strategy-test-"))

import auth  # noqa: E402
import server  # noqa: E402
import strategy  # noqa: E402
import trader  # noqa: E402

PW = "abcd1234"


# ============================================================ 테스트 환경
def _fresh():
    """매번 새 데이터 폴더 — 저장된 PIN·세션이 다음 테스트로 새지 않게."""
    d = tempfile.mkdtemp(prefix="radar-strategy-")
    os.environ["DATA_DIR"] = d
    os.environ["RADAR_AUTH"] = "off"
    trader.reload()
    auth.set_data_dir(d)
    auth.reload()
    return d


def _with_lock(fn):
    """잠금 켜기 → 끝나면 끄기(다른 테스트 파일 보호)."""
    @functools.wraps(fn)
    def wrapper(*a, **kw):
        _fresh()
        os.environ["RADAR_AUTH"] = "on"
        auth.reload()
        try:
            return fn(*a, **kw)
        finally:
            _fresh()
    return wrapper


def client():
    return server.app.test_client()


def _html():
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        return f.read()


# ============================================================ 1) 화면
def test_rules_live_only_on_server():
    """상세 수식이 화면 소스에 남아 있으면 '잠금'이 아니다."""
    html = _html()
    for secret in ("111&lt;222&lt;333&lt;444&lt;555", "111<222<333<444<555",
                   "RSI(14)", "(고가 + 저가 + 종가)", "EMBEDDED_SHOULD_NOT_EXIST"):
        assert secret not in html, secret
    for el in ('id="stratopen"', 'id="stratsheet"', 'id="stratpw"',
               'id="stratunlock"', 'id="stratbody"', 'id="stratlock"'):
        assert el in html, el
    assert "🔒 내 전략 규칙 보기" in html
    # 잠금 확인은 서버 API 로만
    assert 'api("POST", "strategy/unlock"' in html
    assert 'api("GET", "strategy/status"' in html
    print("  ✓ 화면에는 수식이 없고 잠금 모달만 · 본문은 서버에서")


def test_realtime_status_stays(ver=None):
    """실시간 감시 카드의 '역배열 대기 중'·WebSocket 상태는 그대로 남긴다(김규봉님 허용)."""
    html = _html()
    assert "역배열 대기 중" in html
    assert "실시간 WebSocket 연결됨" in html
    assert 'id="tradar"' in html and 'id="tradarws"' in html and 'id="tradarmeta"' in html
    print("  ✓ 실시간 감시 상태 표시는 유지")


# ============================================================ 2) 잠금 없음
def test_status_open_without_lock():
    _fresh()
    j = client().get("/api/strategy/status").get_json()
    assert j["ok"] and j["method"] == "open", j
    assert j["auth_enabled"] is False and j["pin_configured"] is False
    print("  ✓ 잠금·PIN 없음 → open")


def test_unlock_open_returns_rules():
    _fresh()
    r = client().post("/api/strategy/unlock", json={})
    assert r.status_code == 200, r.status_code
    j = r.get_json()
    assert j["ok"] and j["unlocked"] is True
    rules = j["rules"]
    titles = " ".join(s["title"] for s in rules["sections"])
    for want in ("8가중", "짝선", "안전픽", "청산", "검증"):
        assert want in titles, want
    body = json.dumps(rules, ensure_ascii=False)
    assert "111&lt;222" in body and "RSI" in body and "-6%" in body
    print("  ✓ open — 본문(8가중 수식·청산·검증)이 그대로 내려온다")


# ============================================================ 3) 실전 PIN
def test_pin_locks_rules():
    _fresh()
    trader.set_pin("2468", None)
    c = client()
    j = c.get("/api/strategy/status").get_json()
    assert j["method"] == "pin" and j["pin_configured"] is True, j

    r = c.post("/api/strategy/unlock", json={})
    assert r.status_code == 403, r.status_code
    assert r.get_json()["code"] == "pin_required"

    r = c.post("/api/strategy/unlock", json={"pin": "0000"})
    assert r.status_code == 403 and not r.get_json()["ok"]

    r = c.post("/api/strategy/unlock", json={"pin": "2468"})
    assert r.status_code == 200, r.status_code
    assert r.get_json()["rules"]["sections"]
    print("  ✓ 실전 PIN — 없으면·틀리면 403, 맞으면 본문")


# ============================================================ 4) 앱 입장 잠금
@_with_lock
def test_password_locks_rules():
    c = client()
    # 로그인 전에는 세션 잠금이 먼저 막는다
    assert c.post("/api/strategy/unlock", json={"password": PW}).status_code == 401
    assert c.get("/api/strategy/status").status_code == 401

    assert c.post("/api/auth/setup", json={"password": PW}).status_code == 200
    j = c.get("/api/strategy/status").get_json()
    assert j["method"] == "password", j

    r = c.post("/api/strategy/unlock", json={})
    assert r.status_code == 403 and r.get_json()["code"] == "password_required"

    r = c.post("/api/strategy/unlock", json={"password": "wrong123"})
    assert r.status_code == 403 and not r.get_json()["ok"]

    r = c.post("/api/strategy/unlock", json={"password": PW})
    assert r.status_code == 200, r.status_code
    rules = r.get_json()["rules"]
    assert rules["updated"] == strategy.UPDATED
    body = json.dumps(rules, ensure_ascii=False)
    assert "11&lt;22&lt;55" in body
    print("  ✓ 앱 입장 비밀번호 — 로그인 전 401 · 없으면/틀리면 403 · 맞으면 본문")


if __name__ == "__main__":
    for fn in (test_rules_live_only_on_server, test_realtime_status_stays,
               test_status_open_without_lock, test_unlock_open_returns_rules,
               test_pin_locks_rules, test_password_locks_rules):
        fn()
    print("\n✅ 전략 규칙 잠금 테스트 전부 통과")
