"""🔐 읽기 전용 공유 키(rk_…) — 꼼꼼이 등 외부 공유용 키 분리 단위 테스트.

검증 항목
 1) 발급 → 원문(rk_…)은 응답에서 1회만 · 저장소(data/ro_keys.json, 0600)에는 솔트+해시만
 2) GET 3종(/api/monitor · /api/live_log.csv · /api/closing_shadow_log.csv)만 200
    — X-Read-Key / Authorization: Bearer / X-Monitor-Key 모두 인식
 3) 그 밖의 POST·PUT·DELETE·설정·주문·PIN·계좌·관리 API·기타 경로는 전부 401
 4) 접속 기록(data/ro_access_log.jsonl) — 성공·거부 모두, KST ISO, 원문 키 없음
 5) 단독 폐기 후 즉시 401(다른 키는 계속 200) 후 폐기 시각 기록
 6) 관리 API(/api/ro_keys·revoke·ro_access_log)는 radar_sid 세션 필수 · 읽기 전용 키로는 401
 7) 기존 monitor_token.txt / X-Monitor-Key 감시 토큰은 100% 그대로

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

ALLOWED = ("/api/monitor", "/api/live_log.csv", "/api/closing_shadow_log.csv")
KST = dt.timezone(dt.timedelta(hours=9))


# ============================================================ 도우미
def _fresh_data():
    """새 데이터 폴더 — 감시 토큰 env 도 지운다."""
    d = tempfile.mkdtemp(prefix="radar-ro-")
    os.environ["DATA_DIR"] = d
    os.environ.pop(monitor.TOKEN_ENV, None)
    monitor.ro_set_data_dir(None)
    auth.set_data_dir(d)
    auth.reload()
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


# ============================================================ 테스트
def test_issue_key_once_store_is_hashed_0600():
    d = _fresh_data()
    out = _issue("꼼꼼이")
    raw = out["key"]
    assert out["ok"] is True and raw.startswith("rk_") and len(raw) > 24, out
    assert out["label"] == "꼼꼼이" and out["id"].startswith("k_")
    assert out["header"] == "X-Read-Key" and out["bearer"] is True
    assert tuple(out["endpoints"]) == ALLOWED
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


def test_three_get_paths_only_with_all_header_styles():
    d = _fresh_data()
    out = _issue("꼼꼼이")
    raw = out["key"]
    c = server.app.test_client()
    for path in ALLOWED:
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
        ("POST", "/api/trader/settings"),
        ("POST", "/api/trader/on"),
        ("POST", "/api/trader/off"),
        ("POST", "/api/trader/order"),
        ("POST", "/api/trader/buy"),
        ("POST", "/api/trader/sell"),
        ("POST", "/api/trader/test_account"),
        ("POST", "/api/trader/flatten"),
        ("POST", "/api/trader/flatten_pin"),
        ("POST", "/api/trader/pin"),
        ("POST", "/api/trader/set_pin"),
        ("POST", "/api/trader/verify_pin"),
        ("GET", "/api/trader/settings"),
        ("GET", "/api/trader/status"),
        ("GET", "/api/trader/monitor_token"),
        ("GET", "/api/trader/positions"),
        ("GET", "/api/trader/pin_status"),
        ("POST", "/api/auth/login"),
        ("POST", "/api/auth/setup"),
        ("GET", "/api/auth/status"),
        ("GET", "/api/ro_keys"),
        ("POST", "/api/ro_keys"),
        ("POST", "/api/ro_keys/revoke"),
        ("GET", "/api/ro_access_log"),
        ("GET", "/api/shadow_lv2_log.csv"),
        ("GET", "/api/shadow_lv2/status"),
        ("GET", "/api/unknown"),
        ("GET", "/"),
        ("GET", "/index.html"),
    ]
    for method, path in blocked:
        r = c.open(path, method=method, headers={"X-Read-Key": raw}, json={"x": 1})
        assert r.status_code == 401, (method, path, r.status_code)
        body = r.get_json() or {}
        assert body.get("ok") is False and body.get("code") == "ro_key_limited", (path, body)
    # 다른 헤더 모양으로도 똑같이 차단
    for hdr in ({"Authorization": f"Bearer {raw}"}, {"X-Monitor-Key": raw}):
        r = c.post("/api/trader/settings", headers=hdr, json={"x": 1})
        assert r.status_code == 401
        r = c.get("/api/auth/status", headers=hdr)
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
    # 잠금 켜진 상태(RADAR_AUTH=on)에서도 읽기 전용 키로는 관리 API 401
    old = os.environ.get("RADAR_AUTH")
    os.environ["RADAR_AUTH"] = "on"
    try:
        assert adm.get("/api/ro_keys", headers={"X-Read-Key": out["key"]}).status_code == 401
        assert adm.get("/api/ro_keys").status_code == 200
        # 잠금 켜진 상태에서도 읽기 전용 키는 허용된 GET 3종만 그대로 200
        for path in ALLOWED:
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
        # 세션 안 앱 화면의 감시 토큰 보기도 그대로
        adm = _admin_client()
        r = adm.get("/api/trader/monitor_token")
        assert r.status_code == 200 and r.get_json()["token"] == tok
        # 읽기 전용 키는 여전히 GET 3종만
        assert c.get("/api/live_log.csv", headers={"X-Read-Key": raw}).status_code == 401  # 폐기됨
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
