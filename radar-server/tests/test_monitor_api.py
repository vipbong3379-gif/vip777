"""🔎 읽기 전용 감시 API — `GET /api/monitor` 단위 테스트.

김규봉님 요청(2026-12-13): 서버 잠금 밖에서 **오류·체결 상태만 읽는** 전용 열쇠.

검증 항목
 1) 토큰 없이 → 401 · 틀린 토큰 → 401 (세션·잠금 설정과 무관하게 항상 필요)
 2) `X-Monitor-Key` / `Authorization: Bearer` 둘 다 200
 3) 토큰 파일(`monitor_token.txt`, 0600) 자동 생성 · 환경변수가 있으면 그것이 우선
 4) 응답에 AppKey·Secret·계좌번호·PIN·세션 토큰이 없다
 5) 응답 모양 — version/commit/uptime_s/ws_*/trader/recent_errors/recent_trades
 6) POST 같은 쓰기 요청은 열리지 않는다

실행:  python3 tests/test_monitor_api.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import json
import os
import stat
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("RADAR_AUTH", "off")
os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-monitor-test-"))

import monitor  # noqa: E402
import server  # noqa: E402
import trader  # noqa: E402

CLIENT = server.app.test_client()


def _fresh_data():
    """감시 토큰이 사는 데이터 폴더를 새로 — env 토큰은 지운다."""
    d = tempfile.mkdtemp(prefix="radar-monitor-")
    os.environ["DATA_DIR"] = d
    os.environ.pop(monitor.TOKEN_ENV, None)
    return d


def test_no_token_is_401():
    _fresh_data()
    r = CLIENT.get("/api/monitor")
    assert r.status_code == 401, r.status_code
    body = r.get_json()
    assert body["ok"] is False and body["code"] == "unauthorized", body
    print("  ✓ 토큰 없이 → 401")


def test_wrong_token_is_401():
    _fresh_data()
    monitor.token()          # 파일에 토큰이 있어도
    for hdr in ({"X-Monitor-Key": "wrong"},
                {"Authorization": "Bearer wrong"},
                {"Authorization": "wrong"},
                {"X-Monitor-Key": ""}):
        r = CLIENT.get("/api/monitor", headers=hdr)
        assert r.status_code == 401, (hdr, r.status_code)
    print("  ✓ 틀린/빈 토큰 → 401")


def test_file_token_is_created_0600_and_works():
    d = _fresh_data()
    tok = monitor.token()
    assert tok and len(tok) >= 20, tok
    p = os.path.join(d, monitor.TOKEN_FILE)
    assert os.path.isfile(p)
    mode = stat.S_IMODE(os.stat(p).st_mode)
    assert mode == 0o600, oct(mode)
    assert open(p, encoding="utf-8").read().strip() == tok
    assert monitor.token() == tok, "같은 토큰이 유지돼야 한다"
    r = CLIENT.get("/api/monitor", headers={"X-Monitor-Key": tok})
    assert r.status_code == 200, r.get_json()
    r2 = CLIENT.get("/api/monitor", headers={"Authorization": f"Bearer {tok}"})
    assert r2.status_code == 200
    print("  ✓ 파일 토큰 자동 생성(0600) · X-Monitor-Key/Bearer 둘 다 200")


def test_env_token_wins():
    _fresh_data()
    os.environ[monitor.TOKEN_ENV] = "env-token-1234567890"
    try:
        assert monitor.token() == "env-token-1234567890"
        r = CLIENT.get("/api/monitor", headers={"X-Monitor-Key": "env-token-1234567890"})
        assert r.status_code == 200
        r2 = CLIENT.get("/api/monitor", headers={"X-Monitor-Key": monitor.token_path()})
        assert r2.status_code == 401
    finally:
        os.environ.pop(monitor.TOKEN_ENV, None)
    print("  ✓ RADAR_MONITOR_TOKEN 환경변수가 파일보다 우선")


def test_payload_shape_and_no_secrets():
    d = _fresh_data()
    os.environ["DATA_DIR"] = d
    trader.reload()
    # 매수·경고 로그를 하나씩 남겨 recent_trades / recent_errors 가 채워지게
    trader._log("buy", code="005930", name="삼성전자", qty=3, price=70000,
                mode="live", ord_no="0000123", tfs="5_3", pair="5_3", n=11,
                ma_h=69900.0, bar_start=1797148800, signal_at="2026-12-13T09:31:00",
                order_px=70000, fill_px=70050, slip_pct=0.07, qty_ord=3,
                fill_state="filled", exchange="KRX", why="⚡ 초단타 안전픽")
    trader._log("unfilled", code="000660", name="SK하이닉스", ord_no="0000124", qty=2,
                price=200000, mode="live", why="미체결 취소 — unfilled (잔량 2주)")
    tok = monitor.token()
    r = CLIENT.get("/api/monitor", headers={"X-Monitor-Key": tok})
    assert r.status_code == 200
    d = r.get_json()
    for k in ("ok", "version", "commit", "uptime_s", "ws_connected",
              "ws_last_tick_age_s", "trader", "recent_errors", "recent_trades"):
        assert k in d, k
    assert d["ok"] is True and isinstance(d["uptime_s"], int)
    tr = d["trader"]
    for k in ("enabled", "live", "preset", "window", "holding_count",
              "today_trades_count", "today_pnl_pct"):
        assert k in tr, k
    buy = [t for t in d["recent_trades"] if t["side"] == "buy"][0]
    for k in ("code", "name", "side", "pair", "n", "order_px", "fill_px",
              "slip_pct", "pnl_pct", "status", "at"):
        assert k in buy, k
    assert buy["pair"] == "5_3" and buy["fill_px"] == 70050 and buy["status"] == "filled"
    assert any(e["side"] == "unfilled" for e in d["recent_errors"]), d["recent_errors"]
    txt = json.dumps(d, ensure_ascii=False).lower()
    for bad in ("appkey", "app_key", "secretkey", "secret_key", "pin_hash", "pin_salt",
                "password", "acnt_no", "계좌번호", "token"):
        assert bad not in txt, (bad, txt[:400])
    print("  ✓ 응답 모양 정상 · AppKey/Secret/계좌/PIN/토큰 없음")


def test_write_methods_are_not_open():
    _fresh_data()
    tok = monitor.token()
    r = CLIENT.post("/api/monitor", headers={"X-Monitor-Key": tok}, json={"x": 1})
    assert r.status_code != 200 and r.status_code in (401, 405), r.status_code
    r2 = CLIENT.post("/api/monitor")
    assert r2.status_code == 401, "토큰 없이 POST → 401"
    print("  ✓ GET 하나만 — POST 는 열리지 않는다")


def test_app_can_show_the_token():
    """앱(세션 안)에서 토큰을 볼 수 있다 — `/api/trader/monitor_token`."""
    _fresh_data()
    tok = monitor.token()
    r = CLIENT.get("/api/trader/monitor_token")
    assert r.status_code == 200, r.status_code
    d = r.get_json()
    assert d["ok"] is True and d["token"] == tok, d
    assert d["header"] == "X-Monitor-Key" and d["endpoint"] == "/api/monitor"
    print("  ✓ 앱 화면용 토큰 보기 — 같은 토큰·헤더 이름 안내")


def test_app_has_one_touch_copy_button():
    """앱 화면에 📋 원터치 복사 버튼 — clipboard API + select/execCommand 폴백, 성공 피드백.

    김규봉님 요청(2026-12-13): 폰에서 토큰 칸 전체 선택이 안 돼서 앞부분만 복사됐다.
    """
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        html = f.read()
    # 1) 토큰 칸(secmontok) 바로 옆의 버튼
    seg = html.split('id="secmonrow"', 1)[1][:400]
    assert 'id="secmontok"' in seg and 'id="secmoncopy"' in seg, seg[:300]
    assert "📋 복사" in seg, seg[:300]
    assert 'type="button"' in seg, "폼 전송 방지용 type=button"
    # 2) 클릭 핸들러 연결
    assert 'addEventListener("click", secMonCopy)' in html
    # 3) 최신 브라우저 방식 + 구형·비HTTPS 폴백 둘 다
    fn = html.split("function secMonCopy()", 1)[1][:1200]
    assert "navigator.clipboard.writeText" in fn, fn[:600]
    assert "isSecureContext" in fn, fn[:600]
    legacy = html.split("function secMonCopyLegacy", 1)[1][:800]
    assert "document.execCommand(\"copy\")" in legacy, legacy[:600]
    assert "setSelectionRange" in legacy, legacy[:600]
    assert "inp.select()" in legacy, legacy[:600]
    # 4) 성공 피드백(복사됨!) + 1.8초 뒤 원래 글자로
    assert "✅ 복사됨!" in html and "setTimeout(secMonCopyIdle, 1800)" in html
    # 5) 빈 토큰은 복사하지 않고 안내만
    assert "감시 토큰이 비어 있어요" in fn, fn[:600]
    print("  ✓ 📋 복사 버튼 — clipboard + execCommand 폴백 · '복사됨!' 피드백")


def test_service_worker_cache_is_bumped():
    """화면을 고쳤으면 sw.js 캐시도 올라가야 폰의 옛 화면이 안 남는다."""
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    import re
    m = re.search(r"radar-shell-v(\d+)", sw)
    assert m, sw[:300]
    assert int(m.group(1)) >= 8, sw[:300]
    print("  ✓ 서비스워커 캐시 v8")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in tests:
        print(f"\n▶ {fn.__name__}")
        fn()
    print(f"\n✅ {len(tests)}개 통과")
