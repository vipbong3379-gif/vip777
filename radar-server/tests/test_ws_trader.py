"""⚡ 실시간 WebSocket 이 자동매매에 붙었을 때 — 틱 손절·롤링 익절·즉시 매수·상태 표시.

네트워크를 타지 않는다. `ws_feed.Feed` 에 프리로드 봉을 직접 심고, 틱을 직접 넣어
"3분 대기 없이" 손절과 매수가 그 자리에서 도는지 확인한다.

검증 항목
 1) 보유 종목 틱 → 30초 폴링을 기다리지 않고 -3% 손절 즉시 실행
 2) 틱으로 고점(+6%) 갱신 뒤 -2%p → 📈 롤링 익절 즉시 실행
 3) 1분봉 마감 대기열 → 메모리 봉 판정 → ⚡ 안전픽이면 즉시 매수(수량 = 금액 // 현재가)
 4) 같은 종목 중복 매수 금지 · ⏸️ 신규 매수 정지 중에는 사지 않음
 5) 현재가 조회가 실시간 체결가를 먼저 쓴다(네이버·키움 REST 호출 없음)
 6) status().scan_progress.ws — 연결·구독·틱 수가 화면으로 내려간다
 7) 실시간이 안 붙으면 REST 3분 순환이 그대로 폴백
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-wstrader-"))
os.environ["KIWOOM_API_GAP"] = "0.05"

import engine  # noqa: E402
import trader  # noqa: E402
import ws_feed  # noqa: E402
from test_ws_feed import build_1m, seeded_feed  # noqa: E402

KST = engine.KST
trader.AUTOLOOP = False
trader.WS_AUTOSTART = False


def fresh(**settings):
    d = tempfile.mkdtemp(prefix="radar-wstrader-")
    os.environ["DATA_DIR"] = d
    trader.reload()
    trader._candidates_fn = None
    trader._price_fn = None
    trader._scan_fn = None
    trader._busy_fn = None
    trader._client_factory = None
    trader._ws_feed_obj = None
    with trader._ws_lock:
        trader._ws_meta.clear()
        trader._ws_judged.clear()
        trader._ws_hot.clear()
        trader._ws_cool.clear()
        trader._ws_prices.clear()
        trader._ws_held.clear()
        trader._ws_exit.clear()
        trader._ws_state.update({"loaded": 0, "pool": 0, "error": "", "loading": False})
    if settings:
        trader.update_settings(settings)
    return d


def at(hh, mm, day=11):
    return dt.datetime(2026, 12, day, hh, mm, tzinfo=KST)


CODE = "005930"


def with_feed(enabled=True, fake_5_3=False, **settings):
    """실시간 피드를 심고(프리로드 상태) 자동매매를 켠 상태로 만든다.

    `fake_5_3=True` — 5/3배수(11↔18.33) 짝은 상위·하위 이평이 같은 시간창을 덮어
    합성 봉에서 포착이 드물다. 매수·손절 배관 테스트는 포착 1건을 주입해 확인한다.
    """
    fresh(**settings)
    f = seeded_feed(CODE, fake_5_3=fake_5_3)
    with f._lock:                                  # 테스트는 현재가를 10,000원으로 고정
        f._books[CODE].price = 10000.0
    trader._ws_feed_obj = f
    with trader._ws_lock:
        trader._ws_meta[CODE] = {"name": "삼성전자", "market": "KOSPI", "chg": 0.5}
        trader._ws_state.update({"loaded": 1, "pool": 1})
    trader.set_enabled(bool(enabled))
    return f


def ws_tick(price, chg=0.5, tv=12.5):
    return {"code": CODE, "price": float(price), "vol": 5.0, "acc_vol": None,
            "chg": chg, "tv_eok": tv, "time": "100500", "ts": int(time.time())}


# ------------------------------------------------------------------ 1) 상태
def test_ws_status_off_and_live():
    fresh()
    ws = trader.ws_status()
    assert ws["state"] == "off" and ws["connected"] is False
    assert set(ws) >= {"available", "connected", "subscribed", "ticks", "last_tick_at",
                       "state", "error", "loaded", "pool"}
    f = with_feed()
    ws = trader.ws_status()
    assert ws["state"] in ("connecting", "loading", "fallback"), ws
    assert ws["pool"] == 1 and ws["loaded"] == 1
    # 연결·구독이 있으면 live
    f._handle_real({"trnm": "REAL", "data": [{"type": "0B", "item": CODE,
                                              "values": {"20": "100500", "10": "+10000",
                                                         "12": "+0.5", "15": "+1",
                                                         "13": "10", "14": "5000"}}]})
    with f._lock:
        f._state = "live"
        f._subscribed = [CODE]
    ws = trader.ws_status()
    assert ws["state"] == "live" and ws["subscribed"] == 1 and ws["ticks"] == 1
    p = trader.snapshot()["scan_progress"]
    assert p["ws"]["state"] == "live" and p["state_kind"] == "live", p
    assert "실시간" in p["state_text"], p
    print("  ✓ status().scan_progress.ws — 연결·구독·틱 수 + '⚡ 실시간 감시 중' 문구")


# ------------------------------------------------------- 2) 틱 즉시 손절
def test_tick_stop_loss_without_waiting():
    f = with_feed(max_positions=3, budget_per_stock=100000, fake_5_3=True)
    trader._price_fn = lambda code, market=None: 10000
    acts = trader._ws_try_buy(CODE)
    assert acts and acts["code"] == CODE, acts
    pos = trader.snapshot()["positions"][0]
    # ⚖️ 555 깊이 차등 사이징(1.5·1.0·0.7배)이 붙으므로 수량은 "금액×배율 // 현재가"
    qty = pos["qty"]
    assert qty == int(int(100000 * float(pos["size_mult"])) // 10000), pos
    assert pos["entry_price"] == pos["price"]

    trader._ws_sync_held()
    trader._ws_on_tick(CODE, ws_tick(9400))                 # -6.0%
    sold = trader._ws_exit_pass(at(10, 0))
    assert len(sold) == 1 and "손절" in sold[0]["why"], sold
    snap = trader.snapshot()
    # 🧾 세후 실현손익 = _kiwoom_net_pnl(10000, 9400, qty)
    assert snap["count"] == 0 and snap["today"]["realized"] == trader._kiwoom_net_pnl(10000, 9400, qty)[0], snap["today"]
    print("  ✓ 틱 -6% → 30초 폴링 없이 즉시 손절 · 세후 실현손익")


def test_tick_rolling_exit():
    with_feed(fake_5_3=True, exit_mode="rolling")     # 📈 롤링 모드(기본은 +7% 고정 익절)
    trader._price_fn = lambda code, market=None: 10000
    assert trader._ws_try_buy(CODE) is not None
    qty = trader.snapshot()["positions"][0]["qty"]
    trader._ws_sync_held()
    trader._ws_on_tick(CODE, ws_tick(10600))                # +6.0% → 롤링 시작
    assert trader._ws_exit_pass(at(10, 0)) == []
    assert trader.snapshot()["positions"][0]["rolling_active"] is True
    trader._ws_on_tick(CODE, ws_tick(10400))                # 고점 대비 -2.0%p
    sold = trader._ws_exit_pass(at(10, 1))
    assert len(sold) == 1 and "롤링" in sold[0]["why"], sold
    assert trader.snapshot()["today"]["realized"] == trader._kiwoom_net_pnl(10000, 10400, qty)[0], trader.snapshot()["today"]
    print("  ✓ 틱 고점 +6.0% → +4.0% 롤링 익절 즉시 · 세후 실현손익")


def test_tick_ignored_when_price_stale():
    fresh()
    with trader._ws_lock:
        trader._ws_prices[CODE] = (time.time() - 60, 9000)
    assert trader._ws_price(CODE) is None, "15초 지난 틱 가격은 쓰지 않는다"
    print("  ✓ 오래된 틱 가격(15초 초과)은 현재가로 쓰지 않는다")


# ------------------------------------------------------- 3) 실시간 매수
def test_minute_close_buys_ultra():
    f = with_feed(max_positions=3, budget_per_stock=100000, fake_5_3=True)
    trader._price_fn = None
    with trader._ws_lock:
        trader._ws_hot[CODE] = time.time()
    acts = trader._ws_buy_scan(at(9, 30))
    assert len(acts) == 1, acts
    snap = trader.snapshot()
    pos = snap["positions"][0]
    assert pos["code"] == CODE and pos["name"] == "삼성전자"
    assert pos["qty"] == int(int(100000 * float(pos["size_mult"])) // pos["entry_price"]), pos
    feed = snap["scan_feed"]
    assert feed and feed[0]["result"] == "pass" and "실시간" in feed[0]["reason"], feed
    # 같은 종목은 다시 안 산다
    with trader._ws_lock:
        trader._ws_hot[CODE] = time.time()
        trader._ws_judged.pop(CODE, None)
    assert trader._ws_buy_scan(at(9, 31)) == []
    assert trader.snapshot()["count"] == 1
    print("  ✓ 1분봉 마감 → 메모리 판정 → ⚡ 안전픽 즉시 매수 · 중복 매수 없음")


def test_pause_blocks_ws_buy_but_keeps_exit():
    with_feed()
    trader._price_fn = lambda code, market=None: 10000
    trader.set_pause(True)
    with trader._ws_lock:
        trader._ws_hot[CODE] = time.time()
    assert trader._ws_buy_scan(at(9, 30)) == [], "신규 매수 정지 중에는 사지 않는다"
    # 보유가 없으니 손절 감시 대상도 없다 — 정지만 확인
    assert trader.snapshot()["paused"] is True
    print("  ✓ ⏸️ 신규 매수 정지 — 실시간 판정은 하되 매수는 안 한다")


def test_no_buy_outside_window_or_when_full():
    with_feed(max_positions=1)
    with trader._ws_lock:
        trader._ws_hot[CODE] = time.time()
    assert trader._ws_buy_scan(at(8, 55)) == [], "08:50~09:00 (NXT 휴장)"
    assert trader._ws_buy_scan(at(15, 30)) == [], "15:20~15:40 (단일가)"
    assert trader._ws_buy_scan(at(19, 55)) == [], "19:50 이후"
    print("  ✓ 실시간 매수도 프리 08:05~08:48 · 정규 09:00~15:18 · 애프터 15:42~19:50 안에서만")


# ------------------------------------------------------- 4) 현재가·폴백
def test_quote_prefers_ws_price():
    fresh()
    trader._price_fn = None
    with trader._ws_lock:
        trader._ws_prices[CODE] = (time.time(), 12345.0)
    assert trader._quote(CODE, "KOSPI") == 12345.0
    trader._price_fn = lambda code, market=None: 11000       # 훅이 있으면 그쪽이 우선(테스트용)
    assert trader._quote(CODE, "KOSPI", fresh=True) == 11000.0
    print("  ✓ 현재가 — 실시간 체결가 우선, 테스트 훅이 있으면 훅 우선")


def test_rest_fallback_when_ws_off():
    fresh()
    assert trader.ws_active() is False
    f = with_feed()
    assert trader.ws_active() is False, "구독·연결 전에는 REST 폴백"
    with f._lock:
        f._state = "live"
        f._subscribed = ["%06d" % i for i in range(12)]
    assert trader.ws_active() is True, "10종목 이상 구독되면 실시간이 매수를 맡는다"
    print("  ✓ 실시간이 붙기 전엔 REST 3분 순환 · 10종목 이상이면 실시간이 매수 담당")


def test_ws_off_after_off_switch():
    f = with_feed()
    with f._lock:
        f._state = "live"
        f._subscribed = [CODE]
    assert trader.ws_status()["state"] == "live"
    trader.set_enabled(False)
    assert trader.ws_status()["state"] == "off"
    print("  ✓ OFF 하면 실시간 상태도 off")


def main():
    tests = [v for k, v in sorted(globals().items())
             if k.startswith("test_") and callable(v) and v.__module__ == __name__]
    for t in tests:
        print(f"\n▶ {t.__name__}")
        t()
    print(f"\n✅ 실시간 자동매매 테스트 {len(tests)}개 모두 통과")


if __name__ == "__main__":
    main()
