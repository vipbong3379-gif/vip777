"""🔐 읽기 전용 공유 키(rk_…) · 👁️ 읽기 전용 뷰어 모드 단위 테스트.

검증 항목
 1) 발급 → 원문(rk_…)은 응답에서 1회만 · 저장소(data/ro_keys.json, 0600)에는 솔트+해시만
 2) 화이트리스트 GET 만 200 — 화면 정적 리소스 + 읽기 전용 API(감시·로그·그림자·상태·설정 조회)
    — X-Read-Key / Authorization: Bearer / X-Monitor-Key 모두 인식
 3) 그 밖의 POST·PUT·DELETE·주문·스위치·설정 저장·PIN·비밀번호·키 관리·계좌 조회·기타 경로는 전부 401
 4) 접속 기록(data/ro_access_log.jsonl) — 성공·거부 모두, KST ISO, 원문 키 없음
 5) 단독 폐기 후 즉시 401(다른 키는 계속 200) 후 폐기 시각 기록
 6) 관리 API(/api/ro_keys·revoke·ro_access_log)는 radar_sid 세션 필수 · 읽기 전용 키로는 401
 7) 기존 monitor_token.txt / X-Monitor-Key 감시 토큰은 100% 그대로
 8) 👁️ POST /api/ro_login → HttpOnly·SameSite=Lax 뷰어 쿠키(radar_ro_sid) 발급 → 화면·상태·로그 GET 200
 9) 👁️ 뷰어 쿠키로 모든 POST(주문·스위치·설정 저장·PIN·비밀번호·키 관리) 401 차단
10) 👁️ 키 단독 폐기 직후 그 키로 연 뷰어 세션도 즉시 401(다른 키 세션은 200 유지) · 만료 세션 401
11) 👁️ 민감 필드(app_key·secret_key·token·pin·password)는 읽기 전용 응답에서 *** 마스킹 · 일반 세션은 그대로
12) 👁️ UI 배선 — 잠금 화면(auth.html) 읽기 전용 키 입력 · index.html 배너·조작 비활성 · sw v47

실행:  python3 tests/test_ro_keys.py      (또는 pytest tests/test_ro_keys.py -q)
"""

from __future__ import annotations

import datetime as dt
import json
import os
import stat
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("RADAR_AUTH", "off")
os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-ro-test-"))

import auth  # noqa: E402
import live_log  # noqa: E402
import monitor  # noqa: E402
import server  # noqa: E402
import trader  # noqa: E402

ALLOWED = tuple(monitor.RO_ALLOWED_GET)
LEGACY = ("/api/monitor", "/api/live_log.csv", "/api/closing_shadow_log.csv")
KST = dt.timezone(dt.timedelta(hours=9))

# 실제로 호출해도 네트워크·계좌를 건드리지 않는 허용 GET 들 (RADAR_AUTH=off 기준)
READ_PATHS_OK = (
    "/api/monitor",
    "/api/live_log.csv",
    "/api/closing_shadow_log.csv",
    "/api/closing_shadow.csv",
    "/api/shadow_lv2_log.csv",
    "/api/shadow_lv2_d_log.csv",
    "/api/shadow_lv2/status",
    "/api/auth/status",
    "/api/trader/status",
    "/api/trader/config",
    "/api/strategy/status",
    "/api/load?mode=top200",
    "/api/scan_status",
    "/api/days?n=1",
    "/api/backtest_status",
    "/api/backtest_list",
    "/api/ultra_bt_status",
    "/api/journal/calendar",
    "/api/journal/scoreboard",
    "/api/leaders/calendar",
    "/api/push/status",
    "/api/auth/webauthn/creds",
)


# ============================================================ 도우미
def _fresh_data():
    """새 데이터 폴더 — 감시 토큰 env 도 지운다."""
    d = tempfile.mkdtemp(prefix="radar-ro-")
    os.environ["DATA_DIR"] = d
    os.environ.pop(monitor.TOKEN_ENV, None)
    monitor.ro_set_data_dir(None)
    auth.set_data_dir(d)
    auth.reload()
    try:
        trader.reload()
    except Exception:  # noqa: BLE001
        pass
    return d


def _admin_client():
    """앱 로그인 세션(radar_sid)이 붙은 테스트 클라이언트 — 관리 API 용."""
    c = server.app.test_client()
    tok, _ttl = auth.new_session("pytest-ro", remember=True)
    c.set_cookie(auth.SESSION_COOKIE, tok)
    return c


def _issue(label="꼼꼼이"):
    c = _admin_client()
    r = c.post("/api/ro_keys", json={"label": label})
    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    return r.get_json()


def _hdr_key(raw, style="xread"):
    if style == "xread":
        return {"X-Read-Key": raw}
    if style == "bearer":
        return {"Authorization": f"Bearer {raw}"}
    return {"X-Monitor-Key": raw}


def _ro_login(raw):
    """읽기 전용 키로 뷰어 로그인 — 응답과 쿠키가 붙은 테스트 클라이언트."""
    c = server.app.test_client()
    r = c.post("/api/ro_login", json={"key": raw})
    return c, r


class _AuthOn:
    """RADAR_AUTH=on + 입장 비밀번호 설정 상태(진짜 서비스 환경)."""

    def __enter__(self):
        self.old = os.environ.get("RADAR_AUTH")
        os.environ["RADAR_AUTH"] = "on"
        auth.set_password("abcd1234")
        return self

    def __exit__(self, *a):
        if self.old is None:
            os.environ.pop("RADAR_AUTH", None)
        else:
            os.environ["RADAR_AUTH"] = self.old


# ============================================================ 테스트
def test_issue_key_once_store_is_hashed_0600():
    d = _fresh_data()
    out = _issue("꼼꼼이")
    raw = out["key"]
    assert out["ok"] is True and raw.startswith("rk_") and len(raw) > 24, out
    assert out["label"] == "꼼꼼이" and out["id"].startswith("k_")
    assert out["header"] == "X-Read-Key" and out["bearer"] is True
    assert tuple(out["endpoints"]) == ALLOWED
    for p in LEGACY:
        assert p in out["endpoints"], p
    assert "한 번만" in out["note"]

    # 저장소 — 0600 파일, 솔트+해시만, 원문 없음
    p = os.path.join(d, monitor.RO_KEYS_FILE)
    assert os.path.isfile(p)
    assert stat.S_IMODE(os.stat(p).st_mode) == 0o600
    txt = open(p, encoding="utf-8").read()
    assert raw not in txt, "원문 키가 저장소에 남았다"
    doc = json.loads(txt)
    k = doc["keys"][0]
    assert k["id"] == out["id"] and k["label"] == "꼼꼼이"
    for f in ("salt", "hash", "created_at", "revoked_at", "last_used_at"):
        assert f in k, f
    assert len(k["hash"]) == 64 and len(k["salt"]) == 32
    assert k["revoked_at"] is None and k["last_used_at"] is None
    assert "key" not in k

    # 목록 응답 — 해시·솔트·원문 없음
    c = _admin_client()
    r = c.get("/api/ro_keys")
    assert r.status_code == 200
    body = r.get_json()
    assert body["ok"] is True and len(body["keys"]) == 1
    item = body["keys"][0]
    for bad in ("hash", "salt", "key"):
        assert bad not in item, bad
    assert item["id"] == out["id"] and item["label"] == "꼼꼼이"
    assert item["revoked"] is False and item["revoked_at"] is None
    assert raw not in json.dumps(body, ensure_ascii=False)
    print("  ✓ 발급 1회 반환 · 저장소 0600 솔트+해시만 · 목록에 해시/원문 없음")


def test_whitelist_table():
    """화이트리스트 경로 표 — 허용 GET / 차단 경로를 한 곳에서 확인."""
    for p in ("/", "/index.html", "/auth.html", "/sw.js", "/manifest.json",
              "/icon-192.png", "/icon-512.png", "/static/app.js"):
        assert monitor.ro_path_allowed(p), p
    for p in ALLOWED:
        assert monitor.ro_path_allowed(p), p
    assert monitor.ro_path_allowed("/api/shadow_lv2_log.csv")
    assert monitor.ro_path_allowed("/api/v3/anything")
    for p in ("/api/ro_keys", "/api/ro_keys/revoke", "/api/ro_access_log",
              "/api/trader/monitor_token", "/api/trader/settings", "/api/trader/pin_status",
              "/api/trader/positions", "/api/auth/login", "/api/auth/setup", "/api/auth/password",
              "/api/unknown", "/chart", "/health", "/api/static/../index.html", "/static/../x"):
        assert not monitor.ro_path_allowed(p), p
    # 뷰어 세션 쿠키 이름은 앱 로그인 쿠키(radar_sid)와 별개
    assert monitor.RO_SESSION_COOKIE == "radar_ro_sid" and monitor.RO_SESSION_COOKIE != auth.SESSION_COOKIE
    print("  ✓ 화이트리스트 — 정적·읽기 API 허용 · 키 관리/감시 토큰/미지 경로 차단")


def test_three_get_paths_only_with_all_header_styles():
    _fresh_data()
    out = _issue("꼼꼼이")
    raw = out["key"]
    c = server.app.test_client()
    for path in LEGACY:
        for style in ("xread", "bearer", "xmon"):
            r = c.get(path, headers=_hdr_key(raw, style))
            assert r.status_code == 200, (path, style, r.status_code, r.get_data(as_text=True)[:200])
    # 응답 내용도 진짜 조회 결과
    m = c.get("/api/monitor", headers={"X-Read-Key": raw})
    assert m.status_code == 200 and m.get_json()["ok"] is True
    lv = c.get("/api/live_log.csv", headers={"X-Read-Key": raw})
    assert lv.status_code == 200 and "text/csv" in lv.headers.get("Content-Type", "")
    sh = c.get("/api/closing_shadow_log.csv", headers={"X-Read-Key": raw})
    assert sh.status_code == 200 and "text/csv" in sh.headers.get("Content-Type", "")
    assert sh.get_data(as_text=True) == live_log.csv_text(live_log.SHADOW_NAME)
    assert lv.get_data(as_text=True) == live_log.csv_text(live_log.LIVE_NAME)
    # last_used_at 이 찍혔다
    k = monitor.list_ro_keys()[0]
    assert k["last_used_at"], k
    print("  ✓ GET 3종 × X-Read-Key/Bearer/X-Monitor-Key 모두 200 · last_used_at 기록")


def test_allowed_get_paths_with_raw_key():
    """읽기 전용 키 헤더로 화면 정적 리소스 + 읽기 전용 GET API 가 열린다."""
    _fresh_data()
    raw = _issue("꼼꼼이")["key"]
    c = server.app.test_client()
    for path in READ_PATHS_OK:
        r = c.get(path, headers={"X-Read-Key": raw})
        assert r.status_code == 200, (path, r.status_code, r.get_data(as_text=True)[:160])
        assert r.headers.get("X-Radar-RO-Mode") == "1", path
    for path in ("/", "/index.html", "/sw.js", "/manifest.json", "/icon-192.png"):
        r = c.get(path, headers={"X-Read-Key": raw})
        assert r.status_code == 200, (path, r.status_code)
    # /static/* 은 허용 경로지만 그런 파일이 없다 → 401 이 아니라 404
    assert c.get("/static/nope.js", headers={"X-Read-Key": raw}).status_code == 404
    # 인자 없는 /api/chart 는 400(코드 없음) — 게이트가 401 로 막지 않는다
    assert c.get("/api/chart", headers={"X-Read-Key": raw}).status_code == 400
    # /api/auth/status 는 읽기 전용 모드임을 알려 준다
    st = c.get("/api/auth/status", headers={"X-Read-Key": raw}).get_json()
    assert st["ok"] is True and st["ro_mode"] is True and st["ro_label"] == "꼼꼼이"
    print(f"  ✓ 키 헤더로 허용 GET {len(READ_PATHS_OK)}종 + 정적 5종 200 · X-Radar-RO-Mode")


def test_everything_else_is_401():
    _fresh_data()
    raw = _issue("꼼꼼이")["key"]
    c = server.app.test_client()
    blocked = [
        ("POST", "/api/monitor"),
        ("PUT", "/api/monitor"),
        ("DELETE", "/api/monitor"),
        ("POST", "/api/live_log.csv"),
        ("POST", "/api/closing_shadow_log.csv"),
        ("POST", "/api/ro_login"),
        ("POST", "/api/trader/settings"),
        ("POST", "/api/trader/config"),
        ("POST", "/api/trader/on"),
        ("POST", "/api/trader/off"),
        ("POST", "/api/trader/toggle"),
        ("POST", "/api/trader/order"),
        ("POST", "/api/trader/buy"),
        ("POST", "/api/trader/sell"),
        ("POST", "/api/trader/test_account"),
        ("POST", "/api/trader/flatten"),
        ("POST", "/api/trader/flatten_pin"),
        ("POST", "/api/trader/pin"),
        ("POST", "/api/trader/set_pin"),
        ("POST", "/api/trader/verify_pin"),
        ("POST", "/api/trader/reset_paper"),
        ("POST", "/api/strategy/unlock"),
        ("POST", "/api/journal/delete"),
        ("POST", "/api/watch_add"),
        ("POST", "/api/watch_remove"),
        ("POST", "/api/scan_bg"),
        ("POST", "/api/scan_start"),
        ("POST", "/api/scan_stop"),
        ("POST", "/api/scan_reset"),
        ("POST", "/api/backtest_bg"),
        ("POST", "/api/ultra_bt_bg"),
        ("POST", "/api/chart"),
        ("POST", "/api/leaders/snapshot"),
        ("POST", "/api/leaders/material"),
        ("POST", "/api/push/subscribe"),
        ("POST", "/api/push/test"),
        ("GET", "/api/trader/settings"),
        ("GET", "/api/trader/monitor_token"),
        ("GET", "/api/trader/positions"),
        ("GET", "/api/trader/pin_status"),
        ("POST", "/api/auth/login"),
        ("POST", "/api/auth/setup"),
        ("POST", "/api/auth/logout"),
        ("POST", "/api/auth/password"),
        ("POST", "/api/auth/webauthn/register/begin"),
        ("POST", "/api/auth/webauthn/delete"),
        ("GET", "/api/ro_keys"),
        ("POST", "/api/ro_keys"),
        ("POST", "/api/ro_keys/revoke"),
        ("GET", "/api/ro_access_log"),
        ("GET", "/api/unknown"),
        ("GET", "/chart"),
        ("GET", "/health"),
    ]
    for method, path in blocked:
        r = c.open(path, method=method, headers={"X-Read-Key": raw}, json={"x": 1})
        assert r.status_code == 401, (method, path, r.status_code)
        body = r.get_json() or {}
        assert body.get("ok") is False and body.get("code") == "ro_key_limited", (path, body)
    # 다른 헤더 모양으로도 똑같이 차단
    for hdr in ({"Authorization": f"Bearer {raw}"}, {"X-Monitor-Key": raw}):
        r = c.post("/api/trader/toggle", headers=hdr, json={"x": 1})
        assert r.status_code == 401
        r = c.get("/api/trader/monitor_token", headers=hdr)
        assert r.status_code == 401
    # 관리 API 는 세션 쿠키가 붙어 있어도 읽기 전용 키가 실리면 401
    adm = _admin_client()
    assert adm.get("/api/ro_keys").status_code == 200
    assert adm.get("/api/ro_keys", headers={"X-Read-Key": raw}).status_code == 401
    print(f"  ✓ 그 밖의 {len(blocked)}개 경로/메서드 + 세션 동반 시도까지 전부 401")


def test_wrong_empty_and_revoked_keys_are_401():
    _fresh_data()
    raw = _issue("꼼꼼이")["key"]
    c = server.app.test_client()
    # 잘못된 키(형식은 rk_) · 임의 문자열 · 빈 값
    for bad in ("rk_wrong_key_value_1234567890", "wrong", "rk_", "x" * 40):
        for style in ("xread", "bearer", "xmon"):
            r = c.get("/api/monitor", headers=_hdr_key(bad, style))
            assert r.status_code == 401, (bad, style, r.status_code)
    # 빈 X-Read-Key 는 키로 보지 않는다 → 기존처럼 401(감시 토큰 없음)
    assert c.get("/api/monitor", headers={"X-Read-Key": ""}).status_code == 401
    # 폐기된 키
    kid = monitor.list_ro_keys()[0]["id"]
    assert monitor.revoke_ro_key(kid)["revoked"] is True
    for style in ("xread", "bearer", "xmon"):
        r = c.get("/api/monitor", headers=_hdr_key(raw, style))
        assert r.status_code == 401, (style, r.status_code)
    print("  ✓ 잘못된 키·빈 값·폐기된 키 모두 401")


def test_access_log_records_and_never_stores_raw_key():
    d = _fresh_data()
    out = _issue("꼼꼼이")
    raw = out["key"]
    c = server.app.test_client()
    assert c.get("/api/monitor", headers={"X-Read-Key": raw}).status_code == 200
    assert c.post("/api/trader/settings", headers={"X-Read-Key": raw}, json={}).status_code == 401
    assert c.get("/api/monitor", headers={"X-Read-Key": "rk_nope_1234567890"}).status_code == 401
    assert c.get("/api/live_log.csv", headers={"Authorization": f"Bearer {raw}"}).status_code == 200

    lp = os.path.join(d, monitor.RO_ACCESS_LOG_FILE)
    assert os.path.isfile(lp)
    lines = [json.loads(x) for x in open(lp, encoding="utf-8").read().splitlines() if x.strip()]
    assert len(lines) == 4, lines
    for rec in lines:
        for f in ("ts", "key_id", "label", "path", "status", "ip"):
            assert f in rec, (f, rec)
        ts = dt.datetime.fromisoformat(rec["ts"])
        assert ts.utcoffset() == dt.timedelta(hours=9), rec["ts"]        # KST ISO
    ok1, deny, bad, ok2 = lines
    assert ok1["key_id"] == out["id"] and ok1["label"] == "꼼꼼이"
    assert ok1["path"] == "/api/monitor" and ok1["status"] == 200 and ok1["method"] == "GET"
    assert deny["key_id"] == out["id"] and deny["path"] == "/api/trader/settings"
    assert deny["status"] == 401 and deny["method"] == "POST"
    assert bad["key_id"] == "" and bad["label"] == "" and bad["status"] == 401
    assert ok2["key_id"] == out["id"] and ok2["path"] == "/api/live_log.csv"
    assert ok2["status"] == 200 and ok2["method"] == "GET"
    assert ok1["ip"], "ip 가 비면 안 된다"
    # 원문 키는 로그에 절대 없다(정상 키·잘못된 키 모두)
    raw_log = open(lp, encoding="utf-8").read()
    assert raw not in raw_log
    assert "rk_nope_1234567890" not in raw_log

    # 관리 API 로 읽기 — 최신순, 최대 100건, 원문 없음
    adm = _admin_client()
    r = adm.get("/api/ro_access_log")
    assert r.status_code == 200
    j = r.get_json()
    assert j["ok"] is True and j["count"] == 4 and len(j["entries"]) == 4
    assert j["entries"][0]["path"] == "/api/live_log.csv"          # 최신이 앞
    assert j["entries"][-1]["path"] == "/api/monitor"              # 가장 오래된 것
    assert raw not in json.dumps(j, ensure_ascii=False)
    r2 = adm.get("/api/ro_access_log?limit=2")
    assert r2.get_json()["count"] == 2
    print("  ✓ 접속 기록 — 성공·거부 모두 KST ISO 한 줄 JSON · 원문 키 없음 · 최신순 조회")


def test_revoke_single_key_immediately_blocks_only_that_key():
    _fresh_data()
    a = _issue("꼼꼼이")
    b = _issue("다른이")
    c = server.app.test_client()
    assert c.get("/api/monitor", headers={"X-Read-Key": a["key"]}).status_code == 200
    assert c.get("/api/monitor", headers={"X-Read-Key": b["key"]}).status_code == 200

    adm = _admin_client()
    # 잘못된 요청
    assert adm.post("/api/ro_keys/revoke", json={}).status_code == 400
    assert adm.post("/api/ro_keys/revoke", json={"id": "k_nope"}).status_code == 404
    # 단독 폐기
    r = adm.post("/api/ro_keys/revoke", json={"id": a["id"]})
    assert r.status_code == 200
    rv = r.get_json()["key"]
    assert rv["id"] == a["id"] and rv["revoked"] is True and rv["revoked_at"]
    # 폐기 즉시 a 는 401, b 는 그대로 200
    for style in ("xread", "bearer", "xmon"):
        assert c.get("/api/monitor", headers=_hdr_key(a["key"], style)).status_code == 401
        assert c.get("/api/live_log.csv", headers=_hdr_key(a["key"], style)).status_code == 401
        assert c.get("/api/monitor", headers=_hdr_key(b["key"], style)).status_code == 200
    keys = {k["id"]: k for k in monitor.list_ro_keys()}
    assert keys[a["id"]]["revoked"] is True and keys[a["id"]]["revoked_at"]
    assert keys[b["id"]]["revoked"] is False and keys[b["id"]]["revoked_at"] is None
    # 폐기 시각은 유지(두 번 불러도 같은 값)
    first = keys[a["id"]]["revoked_at"]
    assert monitor.revoke_ro_key(a["id"])["revoked_at"] == first
    print("  ✓ 단독 폐기 → 그 키만 즉시 401 · 다른 키는 200 유지 · 폐기 시각 기록")


def test_admin_api_requires_session_and_is_closed_without_cookie():
    _fresh_data()
    out = _issue("꼼꼼이")          # 세션으로 발급해 둠
    c = server.app.test_client()
    # 쿠키 없이
    for method, path in (("GET", "/api/ro_keys"), ("POST", "/api/ro_keys"),
                         ("POST", "/api/ro_keys/revoke"), ("GET", "/api/ro_access_log")):
        r = c.open(path, method=method, json={"label": "x", "id": out["id"]})
        assert r.status_code == 401, (method, path, r.status_code)
        assert (r.get_json() or {}).get("needs_login") is True
    # 가짜 쿠키
    fake = server.app.test_client()
    fake.set_cookie(auth.SESSION_COOKIE, "not-a-real-session")
    assert fake.get("/api/ro_keys").status_code == 401
    # 진짜 세션 쿠키면 200
    adm = _admin_client()
    assert adm.get("/api/ro_keys").status_code == 200
    assert adm.get("/api/ro_access_log").status_code == 200
    r = adm.post("/api/ro_keys", json={"label": "새키"})
    assert r.status_code == 200 and r.get_json()["key"].startswith("rk_")
    # 잠금 켜진 상태(RADAR_AUTH=on)에서도 읽기 전용 키로는 관리 API 401 · 허용 GET 은 200
    old = os.environ.get("RADAR_AUTH")
    os.environ["RADAR_AUTH"] = "on"
    try:
        assert adm.get("/api/ro_keys", headers={"X-Read-Key": out["key"]}).status_code == 401
        assert adm.get("/api/ro_keys").status_code == 200
        for path in LEGACY + ("/api/shadow_lv2_log.csv", "/api/auth/status", "/"):
            r = server.app.test_client().get(path, headers={"X-Read-Key": out["key"]})
            assert r.status_code == 200, (path, r.status_code)
    finally:
        if old is None:
            os.environ.pop("RADAR_AUTH", None)
        else:
            os.environ["RADAR_AUTH"] = old
    print("  ✓ 관리 API — radar_sid 세션 필수 · 쿠키 없으면 401 · 읽기 전용 키로는 401")


def test_existing_monitor_token_untouched():
    d = _fresh_data()
    tok = monitor.token()
    assert tok and not tok.startswith("rk_")
    tp = os.path.join(d, monitor.TOKEN_FILE)
    assert stat.S_IMODE(os.stat(tp).st_mode) == 0o600

    out = monitor.issue_ro_key("꼼꼼이")
    raw = out["key"]
    c = server.app.test_client()

    # 감시 토큰은 그대로 동작(두 헤더 모두)
    assert c.get("/api/monitor", headers={"X-Monitor-Key": tok}).status_code == 200
    assert c.get("/api/monitor", headers={"Authorization": f"Bearer {tok}"}).status_code == 200
    # 감시 토큰 파일은 그대로
    assert open(tp, encoding="utf-8").read().strip() == tok == monitor.token()
    # 읽기 전용 키 발급·폐기가 감시 토큰을 건드리지 않는다
    for k in monitor.list_ro_keys():
        monitor.revoke_ro_key(k["id"])
        monitor.touch_ro_key(k["id"])
    assert monitor.token() == tok
    assert "rk_" not in open(tp, encoding="utf-8").read()
    assert tok not in open(os.path.join(d, monitor.RO_KEYS_FILE), encoding="utf-8").read()
    assert raw not in open(tp, encoding="utf-8").read()

    # 잠금 켜진 상태에서도 감시 토큰은 /api/monitor 200 (기존과 동일)
    old = os.environ.get("RADAR_AUTH")
    os.environ["RADAR_AUTH"] = "on"
    try:
        assert c.get("/api/monitor", headers={"X-Monitor-Key": tok}).status_code == 200
        # 기존과 동일: 감시 토큰은 /api/monitor 외 경로를 열지 않는다
        assert c.get("/api/live_log.csv", headers={"X-Monitor-Key": tok}).status_code == 401
        assert c.get("/api/trader/status", headers={"X-Monitor-Key": tok}).status_code == 401
        assert c.get("/api/load?mode=top200", headers={"X-Monitor-Key": tok}).status_code == 401
        # 세션 안 앱 화면의 감시 토큰 보기도 그대로
        adm = _admin_client()
        r = adm.get("/api/trader/monitor_token")
        assert r.status_code == 200 and r.get_json()["token"] == tok
        # 폐기된 읽기 전용 키는 여전히 401
        assert c.get("/api/live_log.csv", headers={"X-Read-Key": raw}).status_code == 401
    finally:
        if old is None:
            os.environ.pop("RADAR_AUTH", None)
        else:
            os.environ["RADAR_AUTH"] = old
    print("  ✓ 기존 monitor_token.txt(X-Monitor-Key) 감시 토큰 100% 그대로")


def test_existing_closing_shadow_route_still_works():
    """기존 `/api/closing_shadow.csv` 는 세션 사용자용으로 그대로 남는다."""
    _fresh_data()
    c = server.app.test_client()
    r = c.get("/api/closing_shadow.csv")
    assert r.status_code == 200 and "text/csv" in r.headers.get("Content-Type", "")
    assert r.get_data(as_text=True) == live_log.csv_text(live_log.SHADOW_NAME)
    print("  ✓ 기존 /api/closing_shadow.csv 유지 · 새 /api/closing_shadow_log.csv 추가")


# ============================================================ 👁️ 읽기 전용 뷰어 모드
def test_ro_login_viewer_session_allows_reads():
    """POST /api/ro_login → HttpOnly·SameSite=Lax 뷰어 쿠키 → 화면·상태·로그 GET 200."""
    d = _fresh_data()
    out = _issue("꼼꼼이")
    raw = out["key"]
    c, r = _ro_login(raw)
    assert r.status_code == 200, r.get_data(as_text=True)[:200]
    j = r.get_json()
    assert j["ok"] is True and j["ro_mode"] is True and j["label"] == "꼼꼼이"
    sc = r.headers.get("Set-Cookie") or ""
    assert monitor.RO_SESSION_COOKIE in sc and "HttpOnly" in sc and "SameSite=Lax" in sc, sc
    assert auth.SESSION_COOKIE not in sc, sc           # 앱 로그인 쿠키(radar_sid)와 별개

    # 쿠키로 화면·상태·로그·그림자·스위치·설정 조회 GET 200
    page = c.get("/")
    assert page.status_code == 200 and 'id="cards"' in page.get_data(as_text=True)
    assert c.get("/index.html").status_code == 200
    assert c.get("/sw.js").status_code == 200
    assert c.get("/manifest.json").status_code == 200
    assert c.get("/icon-192.png").status_code == 200
    for path in ("/api/monitor", "/api/live_log.csv", "/api/closing_shadow_log.csv",
                 "/api/closing_shadow.csv", "/api/shadow_lv2_log.csv", "/api/shadow_lv2/status",
                 "/api/trader/status", "/api/trader/config", "/api/strategy/status",
                 "/api/load?mode=top200", "/api/scan_status", "/api/journal/scoreboard",
                 "/api/leaders/calendar", "/api/auth/webauthn/creds"):
        rr = c.get(path)
        assert rr.status_code == 200, (path, rr.status_code, rr.get_data(as_text=True)[:120])
        assert rr.headers.get("X-Radar-RO-Mode") == "1", path
    st = c.get("/api/auth/status").get_json()
    assert st["ok"] is True and st["ro_mode"] is True and st["ro_label"] == "꼼꼼이"
    m = c.get("/api/monitor").get_json()
    assert m["ok"] is True
    assert monitor.token() not in json.dumps(m, ensure_ascii=False)   # 감시 토큰은 안 나온다

    # 세션 저장소 — 0600 · 토큰은 해시로만 · 원문 키 없음
    sp = os.path.join(d, monitor.RO_SESSIONS_FILE)
    assert os.path.isfile(sp) and stat.S_IMODE(os.stat(sp).st_mode) == 0o600
    stored = open(sp, encoding="utf-8").read()
    cookie_val = c.get_cookie(monitor.RO_SESSION_COOKIE).value
    assert cookie_val not in stored and cookie_val.startswith(monitor.RO_SESSION_PREFIX)
    assert raw not in stored and "rk_" not in stored
    rec = list(json.loads(stored)["sessions"].values())[0]
    assert rec["key_id"] == out["id"] and rec["label"] == "꼼꼼이"

    # 접속 기록 — 로그인 성공 한 줄, 원문 키 없음
    lp = os.path.join(d, monitor.RO_ACCESS_LOG_FILE)
    lines = [json.loads(x) for x in open(lp, encoding="utf-8").read().splitlines() if x.strip()]
    login_rec = [x for x in lines if x["path"] == "/api/ro_login"]
    assert len(login_rec) == 1 and login_rec[0]["status"] == 200
    assert login_rec[0]["key_id"] == out["id"] and login_rec[0]["method"] == "POST"
    assert raw not in open(lp, encoding="utf-8").read()
    print("  ✓ POST /api/ro_login → HttpOnly·SameSite=Lax 쿠키 → 화면·상태·로그 GET 200")


def test_ro_login_rejects_bad_and_revoked_keys():
    _fresh_data()
    out = _issue("꼼꼼이")
    c = server.app.test_client()
    for bad in ("", "rk_wrong_key_value_1234567890", "wrong"):
        r = c.post("/api/ro_login", json={"key": bad})
        assert r.status_code == 401, (bad, r.status_code)
        assert r.get_json()["ok"] is False and "radar_ro_sid" not in (r.headers.get("Set-Cookie") or "")
    # 폐기된 키는 로그인 불가
    monitor.revoke_ro_key(out["id"])
    r = c.post("/api/ro_login", json={"key": out["key"]})
    assert r.status_code == 401 and r.get_json()["code"] == "ro_key_invalid"
    assert monitor.ro_session_count() == 0
    print("  ✓ 잘못된/빈/폐기된 키로는 /api/ro_login 401 · 쿠키 미발급")


def test_viewer_session_blocks_all_mutations():
    """뷰어 쿠키로는 모든 POST/PUT/DELETE 와 키 관리·감시 토큰·미지 경로가 401."""
    _fresh_data()
    raw = _issue("꼼꼼이")["key"]
    c, r = _ro_login(raw)
    assert r.status_code == 200
    blocked = [
        ("POST", "/api/trader/config", {"settings": {"budget_per_stock": 100000}}),
        ("POST", "/api/trader/toggle", {"enabled": True}),
        ("POST", "/api/trader/set_pin", {"new_pin": "1234"}),
        ("POST", "/api/trader/test_account", {}),
        ("POST", "/api/trader/flatten", {}),
        ("POST", "/api/trader/reset_paper", {}),
        ("POST", "/api/strategy/unlock", {"password": "x"}),
        ("POST", "/api/journal/delete", {"month": "2026-12", "trade_ids": ["x"]}),
        ("POST", "/api/leaders/snapshot", {}),
        ("POST", "/api/leaders/material", {"theme": "x", "action": "keep"}),
        ("POST", "/api/ro_keys", {"label": "x"}),
        ("POST", "/api/ro_keys/revoke", {"id": "k_x"}),
        ("POST", "/api/auth/login", {"password": "abcd1234"}),
        ("POST", "/api/auth/setup", {"password": "abcd1234"}),
        ("POST", "/api/auth/logout", {}),
        ("POST", "/api/auth/password", {"old": "x", "new": "y"}),
        ("POST", "/api/auth/webauthn/register/begin", {}),
        ("POST", "/api/auth/webauthn/delete", {"id": "x"}),
        ("POST", "/api/auth/webauthn/login/begin", {}),
        ("POST", "/api/push/subscribe", {"x": 1}),
        ("POST", "/api/push/test", {}),
        ("POST", "/api/scan_bg", {"mode": "top200"}),
        ("POST", "/api/scan_start", {}),
        ("POST", "/api/scan_stop", {}),
        ("POST", "/api/scan_reset", {}),
        ("POST", "/api/scan_batch", {}),
        ("POST", "/api/scan_finish", {}),
        ("POST", "/api/scan_one", {"q": "005930"}),
        ("POST", "/api/watch_add", {"code": "005930"}),
        ("POST", "/api/watch_remove", {"code": "005930"}),
        ("POST", "/api/watch_refresh", {}),
        ("POST", "/api/backtest_bg", {}),
        ("POST", "/api/backtest_stop", {}),
        ("POST", "/api/ultra_bt_bg", {}),
        ("POST", "/api/ultra_bt_stop", {}),
        ("POST", "/api/chart", {"code": "005930"}),
        ("PUT", "/api/monitor", {}),
        ("DELETE", "/api/monitor", {}),
        ("GET", "/api/ro_keys", None),
        ("GET", "/api/ro_access_log", None),
        ("GET", "/api/trader/monitor_token", None),
        ("GET", "/api/unknown", None),
        ("GET", "/chart", None),
    ]
    for method, path, body in blocked:
        r = c.open(path, method=method, json=body if body is not None else None)
        assert r.status_code == 401, (method, path, r.status_code, r.get_data(as_text=True)[:120])
        j = r.get_json() or {}
        assert j.get("ok") is False and j.get("code") == "ro_viewer_limited", (path, j)
    # 실제로 상태가 바뀌지 않았는지 — 감시 꺼짐·PIN 미설정 그대로
    assert trader.snapshot().get("enabled") is False
    assert monitor.list_ro_keys()[0]["revoked"] is False
    print(f"  ✓ 뷰어 쿠키로 {len(blocked)}개 조작/관리 경로 전부 401 · 상태 변화 없음")


def test_revoke_key_invalidates_viewer_session_immediately():
    """키 단독 폐기 직후 — 그 키로 연 뷰어 쿠키도 즉시 401(다른 키 세션은 200 유지)."""
    _fresh_data()
    a = _issue("꼼꼼이")
    b = _issue("다른이")
    with _AuthOn():
        ca, ra = _ro_login(a["key"])
        assert ra.status_code == 200
        cb, rb = _ro_login(b["key"])
        assert rb.status_code == 200
        # 잠금 켜진 상태에서도 뷰어 세션은 화면·조회 GET 200
        page = ca.get("/")
        assert page.status_code == 200 and 'id="cards"' in page.get_data(as_text=True)
        assert page.headers.get("X-Radar-Gate") is None
        assert ca.get("/api/trader/status").status_code == 200
        assert cb.get("/api/trader/status").status_code == 200

        adm = _admin_client()
        r = adm.post("/api/ro_keys/revoke", json={"id": a["id"]})
        assert r.status_code == 200 and r.get_json()["key"]["revoked"] is True

        # 폐기 즉시 a 뷰어 세션은 401 · 화면은 잠금 화면(auth.html)
        assert ca.get("/api/monitor").status_code == 401
        assert ca.get("/api/trader/status").status_code == 401
        assert ca.get("/api/live_log.csv").status_code == 401
        assert ca.get("/api/ro_keys").status_code == 401
        gate = ca.get("/")
        assert gate.status_code == 200 and gate.headers.get("X-Radar-Gate") == "1"
        assert 'id="cards"' not in gate.get_data(as_text=True)
        # auth/status 는 잠금 화면용이라 열려 있지만 더 이상 ro_mode 가 아니다
        st = ca.get("/api/auth/status").get_json()
        assert st.get("ro_mode") is False
        # b 세션은 그대로 200
        assert cb.get("/api/trader/status").status_code == 200
        assert cb.get("/api/monitor").status_code == 200
        # 폐기된 키로 다시 로그인도 401
        assert ca.post("/api/ro_login", json={"key": a["key"]}).status_code == 401
        # 세션 저장소에 a 세션이 남지 않았다
        assert monitor.ro_session_count() == 1
    print("  ✓ 키 폐기 → 그 키 뷰어 세션 즉시 401·잠금 화면 · 다른 키 세션은 200 유지")


def test_viewer_session_logout_and_expiry():
    _fresh_data()
    raw = _issue("꼼꼼이")["key"]
    with _AuthOn():
        c, r = _ro_login(raw)
        assert r.status_code == 200
        assert c.get("/api/trader/status").status_code == 200
        # 나가기 — 세션 삭제 + 쿠키 제거
        out = c.post("/api/ro_logout")
        assert out.status_code == 200 and out.get_json()["ok"] is True
        assert monitor.ro_session_count() == 0
        assert c.get("/api/trader/status").status_code == 401

        # 만료된 세션 — expires_ts 를 과거로 → 401
        c2, r2 = _ro_login(raw)
        assert r2.status_code == 200
        sp = monitor.ro_sessions_path()
        doc = json.load(open(sp, encoding="utf-8"))
        for s in doc["sessions"].values():
            s["expires_ts"] = 0
        json.dump(doc, open(sp, "w", encoding="utf-8"))
        assert c2.get("/api/trader/status").status_code == 401
        assert c2.get("/").headers.get("X-Radar-Gate") == "1"
    print("  ✓ 뷰어 나가기 → 세션 삭제·쿠키 제거 · 만료 세션 401")


def test_ro_login_works_on_locked_server_without_session():
    """잠금 켜진 서버에서도 잠금 화면 → POST /api/ro_login 은 세션 없이 통한다."""
    _fresh_data()
    raw = _issue("꼼꼼이")["key"]
    with _AuthOn():
        c = server.app.test_client()
        # 세션 없이 / 는 잠금 화면
        page = c.get("/")
        assert page.status_code == 200 and page.headers.get("X-Radar-Gate") == "1"
        assert "읽기 전용 키로 보기" in page.get_data(as_text=True)
        assert c.get("/api/trader/status").status_code == 401
        # 잠금 화면에서 읽기 전용 키로 입장
        r = c.post("/api/ro_login", json={"key": raw})
        assert r.status_code == 200 and r.get_json()["ro_mode"] is True
        assert c.get("/").headers.get("X-Radar-Gate") is None
        assert c.get("/api/trader/status").status_code == 200
        assert c.post("/api/trader/toggle", json={"enabled": True}).status_code == 401
        # 읽기 전용 키로 /api/auth/login 우회 불가
        assert c.post("/api/auth/login", json={"password": "abcd1234"}).status_code == 401
        assert c.get("/api/ro_keys").status_code == 401
    print("  ✓ 잠금 켜진 서버 — 잠금 화면에서 읽기 전용 키 입장 200 · 우회 로그인 401")


def test_sensitive_fields_masked_for_ro():
    """읽기 전용 응답의 app_key·secret_key·token·pin·password 는 *** · 일반 세션은 그대로."""
    # 단위 — scrub
    src = {"ok": True, "app_key": "APPKEY-SECRET", "secret_key": "SECRET-SECRET",
           "monitor_token": "TOK-SECRET", "relay_token": "RELAY-SECRET",
           "pin": "1234", "pin_hash": "HASH-SECRET", "pin_salt": "SALT-SECRET",
           "password": "PW-SECRET", "pin_configured": True, "trader_pin": True,
           "settings": {"budget_per_stock": 100000, "app_key": "NESTED-KEY",
                        "secret": "NESTED-SECRET"},
           "list": [{"token": "LIST-TOKEN", "name": "삼성전자"}]}
    cleaned, changed = monitor.ro_scrub(src)
    assert changed is True
    blob = json.dumps(cleaned, ensure_ascii=False)
    for secret in ("APPKEY-SECRET", "SECRET-SECRET", "TOK-SECRET", "RELAY-SECRET", "1234",
                   "HASH-SECRET", "SALT-SECRET", "PW-SECRET", "NESTED-KEY", "NESTED-SECRET",
                   "LIST-TOKEN"):
        assert secret not in blob, secret
    assert cleaned["app_key"] == monitor.RO_MASK and cleaned["pin"] == monitor.RO_MASK
    assert cleaned["pin_configured"] is True and cleaned["trader_pin"] is True
    assert cleaned["settings"]["budget_per_stock"] == 100000
    assert cleaned["list"][0]["name"] == "삼성전자"
    for k in ("app_key", "secret_key", "token", "pin", "pin_hash", "pin_salt", "password"):
        assert monitor.ro_is_sensitive_key(k), k
    for k in ("pin_configured", "trader_pin", "price", "name", "positions", "budget_per_stock"):
        assert not monitor.ro_is_sensitive_key(k), k

    # 실제 응답 — 설정에 비밀값이 섞여 있어도 읽기 전용 응답에서만 가린다
    _fresh_data()
    raw = _issue("꼼꼼이")["key"]
    trader._ensure()["settings"]["app_key"] = "APPKEY-SECRET-123"
    trader._ensure()["settings"]["secret_key"] = "SECRETKEY-SECRET-456"
    try:
        with _AuthOn():
            viewer, r = _ro_login(raw)
            assert r.status_code == 200
            rc = viewer.get("/api/trader/config")
            assert rc.status_code == 200
            txt = rc.get_data(as_text=True)
            assert "APPKEY-SECRET-123" not in txt and "SECRETKEY-SECRET-456" not in txt
            j = rc.get_json()
            assert j["settings"]["app_key"] == monitor.RO_MASK
            assert j["settings"]["secret_key"] == monitor.RO_MASK
            assert j["settings"]["budget_per_stock"] == trader.settings()["budget_per_stock"]
            rs = viewer.get("/api/trader/status")
            assert rs.status_code == 200
            stxt = rs.get_data(as_text=True)
            assert "APPKEY-SECRET-123" not in stxt and "SECRETKEY-SECRET-456" not in stxt
            rm = viewer.get("/api/monitor")
            assert rm.status_code == 200 and monitor.token() not in rm.get_data(as_text=True)

            # 일반 앱 세션(radar_sid)은 그대로 — 마스킹은 읽기 전용에만
            adm = _admin_client()
            ra = adm.get("/api/trader/config")
            assert ra.status_code == 200
            assert ra.get_json()["settings"]["app_key"] == "APPKEY-SECRET-123"
            assert "X-Radar-RO-Mode" not in ra.headers
    finally:
        s = trader._ensure()["settings"]
        s.pop("app_key", None)
        s.pop("secret_key", None)
    print("  ✓ 읽기 전용 응답만 민감 필드 *** 마스킹 · pin_configured 는 유지 · 일반 세션은 원본")


def test_viewer_account_balance_not_exposed():
    """뷰어가 ?account=1 을 붙여도 계좌 잔고 조회(test_account)를 건너뛴다."""
    _fresh_data()
    raw = _issue("꼼꼼이")["key"]
    viewer, r = _ro_login(raw)
    assert r.status_code == 200
    called = {"n": 0}
    orig = trader.test_account

    def boom(*a, **kw):
        called["n"] += 1
        raise AssertionError("읽기 전용 요청에서 계좌 조회가 불렸다")

    trader.test_account = boom
    try:
        rs = viewer.get("/api/trader/status?account=1")
        assert rs.status_code == 200
        j = rs.get_json()
        assert "account" not in j and called["n"] == 0
        # 일반 세션은 기존 그대로(account=1 이면 test_account 를 부른다)
        adm = _admin_client()
        adm.get("/api/trader/status?account=1")
        assert called["n"] == 1
    finally:
        trader.test_account = orig
    print("  ✓ 뷰어 ?account=1 → 잔고 조회 생략 · 일반 세션은 기존 그대로")


def test_ui_wiring_for_ro_viewer():
    """잠금 화면(auth.html) 읽기 전용 키 입력 · index.html 배너·조작 비활성 · sw v47."""
    auth_html = open(os.path.join(ROOT, "static", "auth.html"), encoding="utf-8").read()
    for need in ('id="roEntry"', 'id="roToggle"', 'id="roBox"', 'id="rokey"', 'id="roBtn"',
                 "🔐 읽기 전용 키로 보기", "api/ro_login"):
        assert need in auth_html, need

    html = open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8").read()
    for need in ('id="roBanner"', "👁️ 읽기 전용 모드 (조회 전용 · 조작 불가)",
                 'id="roExitBtn"', 'id="roKeyInput"', "api/ro_login", "api/ro_logout",
                 "function applyRoMode(", "function roDetect(", "ro_mode",
                 'document.body.classList.add("ro-mode")',
                 "var RO = {mode: false", "RO.mode && String(method", "ro-lock",
                 "body.ro-mode .jdel"):
        assert need in html, need
    # 조작 버튼/입력 비활성 목록에 주문·스위치·설정 저장·PIN·비밀번호·키 관리가 들어 있다
    seg = html.split("var RO_LOCK_IDS = [", 1)[1].split("];", 1)[0]
    for bid in ("tswitch", "tsave", "tpinsetbtn", "secpwbtn", "roIssue", "roLogBtn",
                "scanultra", "btrun", "tpanic", "treset", "stratunlock", "secreg",
                "tnewpin", "secold", "secnew", "roLabel"):
        assert f'"{bid}"' in seg, bid

    sw = open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8").read()
    assert "radar-shell-v47" in sw and "읽기 전용 뷰어" in sw
    print("  ✓ UI 배선 — 잠금 화면 읽기 전용 키 입력 · 배너·조작 비활성 · sw v47")


def test_ui_panel_wiring():
    """앱 설정/보안 영역의 읽기 전용 키 관리 UI — 발급·복사·폐기·접속 기록 버튼 배선."""
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        html = f.read()
    for need in ('id="roLabel"', 'id="roIssue"', 'id="roNewRow"', 'id="roNewKey"',
                 'id="roNewCopy"', 'id="roKeyList"', 'id="roLogBtn"', 'id="roLogBox"',
                 'function roIssue()', 'function roLoad()', 'function roRevoke(',
                 'function roLogLoad()', 'function roCopy()',
                 'addEventListener("click", roIssue)',
                 'addEventListener("click", roCopy)',
                 'addEventListener("click", roLogLoad)',
                 'api("GET", "ro_keys")', 'api("POST", "ro_keys", {label: label})',
                 'api("POST", "ro_keys/revoke"', 'api("GET", "ro_access_log?limit=30")'):
        assert need in html, need
    # 원문 키 1회 안내 · 기존 감시 토큰 칸은 그대로
    assert "발급할 때 딱 한 번" in html
    seg = html.split('id="secmonrow"', 1)[1][:400]
    assert 'id="secmontok"' in seg and 'id="secmoncopy"' in seg
    print("  ✓ 설정/보안 영역 — 읽기 전용 키 발급·복사·폐기·접속 기록 UI 배선")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in tests:
        print(f"\n▶ {fn.__name__}")
        fn()
    print(f"\n✅ {len(tests)}개 통과")
