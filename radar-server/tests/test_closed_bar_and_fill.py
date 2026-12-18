"""🕯️🧾 완성봉 확정 매수 · 주문 후 실제 체결 확인 — 회귀 테스트.

2026-12-13 사용자 승인 패치
  ① 자동매매(가상·실전) 매수 판정은 **직전까지 완전히 마감된 봉**만 본다
     (`bar_start + tf*60 <= now`). 진행 중인 반쪽 봉의 종가=현재가로 돌파를 인정하면
     시뮬레이션(완성봉)과 달라져 실전만 가짜 돌파(휩소)를 사게 된다.
  ② 실전은 주문 뒤 `kt00007` 로 **실제 체결**을 확인해 체결가·체결수량으로 장부에 넣는다.
     부분 체결 → 체결분만 등록 + 잔량 취소 · 전량 미체결 → 취소 + 장부 미등록
     · 조회 실패 → 기존 안전 폴백(판정가 등록 + 주문번호 보존 + 경고)
  ③ 매수 로그에 pair·n·ma_h·bar_start·signal_at·order_px·fill_px·slip_pct 가 남는다.

네트워크를 타지 않는다 — 판정 훅·체결 훅·가짜 시계를 꽂아 돌린다.

실행:  python3 tests/test_closed_bar_and_fill.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-cbf-"))
os.environ.setdefault("RADAR_AUTH", "off")
os.environ["KIWOOM_API_GAP"] = "0.05"

import engine  # noqa: E402
import kiwoom  # noqa: E402
import trader  # noqa: E402

KST = engine.KST
trader.AUTOLOOP = False
trader.WS_AUTOSTART = False

TODAY = trader._now().date()
PREV = TODAY - dt.timedelta(days=3)


def ts(day, hh, mm=0, ss=0):
    return int(dt.datetime(day.year, day.month, day.day, hh, mm, ss, tzinfo=KST).timestamp())


def at(hh, mm, day=None):
    d = day or TODAY
    return dt.datetime(d.year, d.month, d.day, hh, mm, tzinfo=KST)


def fresh(**settings):
    d = tempfile.mkdtemp(prefix="radar-cbf-")
    os.environ["DATA_DIR"] = d
    trader.reload()
    trader._candidates_fn = None
    trader._price_fn = None
    trader._scan_fn = None
    trader._busy_fn = None
    trader._client_factory = None
    trader._fill_fn = None
    trader._cancel_fn = None
    trader._sleep_fn = lambda _s: None
    trader._clock_fn = __import__("time").time
    trader._pending.clear()
    if settings:
        trader.update_settings(settings)
    return d


def ultra_res(price=10000, prev_close=9900):
    """engine.scan_stock 결과 모양 — ⚡ 초단타 안전픽 조건을 모두 만족."""
    res = {"price": price, "prev_close": prev_close, "daily_align": "rev",
           "daily_gap_pct": 2.0, "today_tv_eok": 12.0, "last_time": "09:30", "source": "test"}
    for key, _lab, _h, _l in engine.TF_SPECS:
        res[key] = {"hits": [], "htf_align": None, "htf_align_low": None,
                    "ema_align_low": None, "long5_align_low": None}
    res["tf_5_3"]["hits"] = [{"n": 11, "n2": 22, "ma_h": 9950.0, "ma_l": 9970.0,
                              "today_break": True, "break_ts": ts(TODAY, 9, 30)}]
    res["tf_5_3"]["htf_align_low"] = "rev"
    res["tf_5_3"]["ema_align_low"] = "bear"
    res["tf_5_3"]["long5_align_low"] = "rev"
    for key in ("tf_15_10", "tf_30_15", "tf_60_30"):
        res[key]["htf_align"] = "rev"
    res["tf_10_5"]["hits"] = [{"n": 11, "n2": 22, "ma_h": 9950.0, "ma_l": 9970.0,
                               "today_break": False, "break_ts": None}]
    return res


def cand(code="000001", name="가짜종목", chg=1.2):
    return {"code": code, "name": name, "market": "KOSPI", "chg": chg,
            "tv": 1e11, "price": 10000}


def hooks(cands=None, res=None):
    trader._candidates_fn = lambda: (cands if cands is not None else [cand()])
    trader._scan_fn = lambda code, market: res or ultra_res()
    trader._price_fn = lambda code, market=None: 10000


PIN = "1234"


def live_on():
    trader.set_pin(PIN)
    trader.set_mode("live", pin=PIN)
    return PIN


class FakeLive:
    """주문만 받는 가짜 키움 — 체결 확인은 `trader._fill_fn` 훅이 맡는다."""

    def __init__(self):
        self.buy = []
        self.sell = []

    def buy_order(self, code, qty, dmst_stex_tp="KRX", price=None, after=False):
        self.buy.append((code, int(qty), dmst_stex_tp, bool(after)))
        return "0000007"

    def sell_order(self, code, qty, dmst_stex_tp="KRX", price=None, after=False):
        self.sell.append((code, int(qty), dmst_stex_tp, bool(after)))
        return "0000008"


def clock(start=1000.0):
    """결정적인 가짜 시계 — `_sleep_fn` 이 시간을 앞으로 돌린다."""
    t = {"now": float(start)}
    trader._clock_fn = lambda: t["now"]
    trader._sleep_fn = lambda s: t.__setitem__("now", t["now"] + float(s))
    return t


class StubWM:
    def __init__(self, bars, ma=None):
        self.bars = bars
        self.n = len(bars)
        self.closes = [b["c"] for b in bars]
        self._ma = ma or {}

    def ma(self, n, idx=None):
        return self._ma.get(self.n - 1 if idx is None else idx)


# ================================================================ ① 완성봉
def test_bar_completed_boundary():
    """경계 시각: `bar_start + tf*60 == now` 는 완성, 1초 전은 진행 중."""
    t = ts(TODAY, 10, 0)
    assert engine.bar_completed(t, 10, t + 600) is True
    assert engine.bar_completed(t, 10, t + 599) is False
    # 1분봉도 지금 진행 중인 분봉은 뺀다
    assert engine.bar_completed(t, 1, t + 60) is True
    assert engine.bar_completed(t, 1, t + 59) is False
    print("  ✓ 완성봉 경계 — bar_start + tf*60 <= now")


def test_completed_bars_drops_forming_only_for_intraday():
    bars = [{"t": ts(TODAY, 10, m), "o": 1, "h": 1, "l": 1, "c": 1, "v": 1}
            for m in (0, 10, 20)]
    now = ts(TODAY, 10, 25)          # 10:20 봉(10:20~10:30)은 진행 중
    out = engine.completed_bars(bars, 10, now)
    assert [b["t"] for b in out] == [ts(TODAY, 10, 0), ts(TODAY, 10, 10)]
    # 09:30 봉은 09:40 에 완성 — 09:35 에는 빠진다
    bars2 = [{"t": ts(TODAY, 9, 30), "o": 1, "h": 1, "l": 1, "c": 1, "v": 1}]
    assert engine.completed_bars(bars2, 10, ts(TODAY, 9, 35)) == []
    assert len(engine.completed_bars(bars2, 10, ts(TODAY, 9, 40))) == 1
    # 일봉은 그대로 (오늘 봉 포함은 전략 규칙 — 여기서 자르지 않는다)
    daily = [{"t": ts(TODAY, 0), "o": 1, "h": 1, "l": 1, "c": 1, "v": 1}]
    assert engine.completed_bars(daily, 24 * 60, ts(TODAY, 10, 0)) == daily
    print("  ✓ 완성봉만 남김 — 분봉만 자르고 일봉·주봉은 그대로")


def test_day_break_check_matches_simulation_with_completed_bars():
    """전일 아래 & 오늘 첫 완성봉 시가 아래 → **당일 첫 완성봉 돌파**만 인정.

    같은 날 09:30 10분봉이 09:35 에는 아직 진행 중(반쪽)이고, 09:41 에는 마감돼 있다.
    """
    prev = {"t": ts(PREV, 15, 20), "o": 100.0, "h": 100.0, "l": 100.0, "c": 100.0, "v": 1}
    today = [
        {"t": ts(TODAY, 9, 0), "o": 99.0, "h": 99.5, "l": 98.8, "c": 99.2, "v": 1},
        {"t": ts(TODAY, 9, 10), "o": 99.2, "h": 99.6, "l": 99.0, "c": 99.4, "v": 1},
        {"t": ts(TODAY, 9, 20), "o": 99.4, "h": 99.8, "l": 99.2, "c": 99.6, "v": 1},
        {"t": ts(TODAY, 9, 30), "o": 99.6, "h": 101.5, "l": 99.5, "c": 101.2, "v": 1},
    ]
    allbars = [prev] + today
    ma = {i: 100.5 for i in range(len(allbars))}

    def run(now):
        bars = engine.completed_bars(allbars, 10, now)
        wm_h = StubWM(bars, ma)
        low = [{"t": ts(TODAY, 9, 30), "o": 100.0, "h": 100.0, "l": 100.0, "c": 100.0, "v": 1},
               {"t": ts(TODAY, 9, 35), "o": 100.0, "h": 100.0, "l": 100.0, "c": 100.0, "v": 1}]
        wm_l = StubWM(low, {0: 101.0, 1: 101.0})
        # 오늘 첫 봉 = index 1 (전일 봉이 0)
        return engine.day_break_check(wm_h, wm_l, 11, 22, 1,
                                      bars[-1]["c"] >= 100.5, None,
                                      hi_min=10, lo_min=10,
                                      low_ts=[b["t"] for b in low], fmt=engine.hhmm)

    ok, bt, _marks, state = run(ts(TODAY, 9, 35))
    assert ok is False and state == engine.BREAK_NONE, (ok, state, bt)
    ok2, bt2, _m2, st2 = run(ts(TODAY, 9, 41))
    assert ok2 is True and st2 == engine.BREAK_FIRST, (ok2, st2)
    assert bt2 == engine.hhmm(ts(TODAY, 9, 30)), bt2
    assert [b["t"] for b in engine.completed_bars(allbars, 10, ts(TODAY, 9, 41))][-1] \
        == ts(TODAY, 9, 30)
    print("  ✓ 09:35(반쪽 봉)에는 미포착 → 09:41(마감)에 포착 · 돌파 시각 09:30")


def test_run_plan_only_sees_completed_bars():
    """`_run_plan(completed_only=True)` 가 analyze 에 넘기는 봉은 전부 마감된 봉."""
    now = ts(TODAY, 10, 25)
    seen = []
    orig = engine.analyze

    def fake(hi, lo, **kw):
        seen.append((kw.get("hi_min"), kw.get("lo_min"), hi[-1]["t"], lo[-1]["t"]))
        return {"hits": [], "default_pair": None, "rows": [], "htf_align": None,
                "htf_align_low": None, "ema_align_low": None, "long5_align_low": None,
                "hits_today": 0, "has_today": False, "today_day": None, "best": None,
                "chart": None, "last_high": 1.0, "last_low": 1.0,
                "bars_h": len(hi), "bars_l": len(lo), "prev_close": None,
                "indicators": {"high": {}, "low": {}}}

    def series(tf, n=60):
        return [{"t": ts(TODAY, 9, 0) + i * tf * 60, "o": 1, "h": 1, "l": 1, "c": 1, "v": 1}
                for i in range(n)]

    bars = {f"{tf}m": series(tf) for tf in (1, 3, 5, 10, 15, 30, 60)}
    bars["1d"] = [{"t": ts(PREV, 0), "o": 1, "h": 1, "l": 1, "c": 1, "v": 1}]
    engine.analyze = fake
    try:
        engine._run_plan({}, bars, 0, False, mode="kiwoom", completed_only=True, now_ts=now)
        done_seen = list(seen)
        seen.clear()
        engine._run_plan({}, bars, 0, False, mode="kiwoom", completed_only=False, now_ts=now)
        half_seen = list(seen)
    finally:
        engine.analyze = orig
    assert done_seen and half_seen, (done_seen, half_seen)
    for hi_min, _lo_min, hi_t, _lo_t in done_seen:
        if hi_min and hi_min < engine.DAY_MIN:
            assert hi_t + hi_min * 60 <= now, (hi_min, hi_t, now)
    for _hi_min, lo_min, _hi_t, lo_t in done_seen:
        if lo_min and lo_min < engine.DAY_MIN:
            assert lo_t + lo_min * 60 <= now, (lo_min, lo_t, now)
    # 끄면 진행 중인 마지막 봉이 그대로 들어온다(수동 검사 화면 — 실시간 유지)
    assert any(hi_t + (hi_min or 0) * 60 > now
               for hi_min, _lo, hi_t, _lot in half_seen)
    print("  ✓ _run_plan(completed_only) — analyze 에 마감 봉만 · 끄면 예전 그대로")


def test_ws_judge_only_sees_completed_bars():
    """실시간 피드 판정도 진행 중인 1분봉·그 반쪽으로 집계된 상위봉을 뺀다."""
    import time
    import ws_feed
    from test_ws_feed import seeded_feed

    CODE = "005930"
    f = seeded_feed(CODE)
    now = int(time.time())
    cur = now - (now % 60)                     # 지금 진행 중인 1분봉
    with f._lock:
        f._books[CODE].series[1].append_bar(cur, 10000.0, 10500.0, 10000.0, 10500.0, 10.0)
    seen = []
    orig = engine.analyze

    def fake(hi, lo, **kw):
        seen.append((kw.get("hi_min"), kw.get("lo_min"), hi[-1]["t"], lo[-1]["t"]))
        return {"hits": [], "default_pair": None, "rows": [], "htf_align": None,
                "htf_align_low": None, "ema_align_low": None, "long5_align_low": None,
                "hits_today": 0, "has_today": False, "today_day": None, "best": None,
                "chart": None, "last_high": 1.0, "last_low": 1.0,
                "bars_h": len(hi), "bars_l": len(lo), "prev_close": None,
                "indicators": {"high": {}, "low": {}}}

    engine.analyze = fake
    try:
        res = f.judge(CODE, quick=False)
        done_seen = list(seen)
        seen.clear()
        f.judge(CODE, quick=False, completed_only=False)
        half_seen = list(seen)
    finally:
        engine.analyze = orig
    assert res and done_seen, (res, done_seen)
    for hi_min, _lo, hi_t, _lot in done_seen:
        if hi_min and hi_min < engine.DAY_MIN:
            assert hi_t + hi_min * 60 <= now + 1, (hi_min, hi_t, now)
    # 끄면 반쪽 봉이 마지막으로 들어온다
    assert any(cur in (hi_t, lo_t) for _h, _l, hi_t, lo_t in half_seen), half_seen
    print("  ✓ ws judge — 완성봉만(기본) · 진행 중 1분봉·반쪽 상위봉 제외")


def test_default_scan_asks_completed_only():
    fresh()
    seen = {}
    orig = engine.scan_stock

    def fake_scan(code, market, **kw):
        seen.update(kw)
        return {}

    engine.scan_stock = fake_scan
    try:
        trader._default_scan("000001", "KOSPI")
    finally:
        engine.scan_stock = orig
    assert seen.get("completed_only") is True, seen
    print("  ✓ trader 자동매매 스캔은 completed_only=True")


# ========================================================== ② 체결 확인 (매수)
def fill_hook(seq):
    """호출 순서대로 돌려주는 가짜 체결 — 마지막 값을 계속 돌려준다."""
    state = {"i": 0}

    def hook(code, ord_no, side):
        v = seq[min(state["i"], len(seq) - 1)]
        state["i"] += 1
        return v
    return hook


def test_live_buy_full_fill_uses_fill_price():
    """전량 체결 → 실제 체결가·수량으로 장부·로그(order_px·fill_px·slip_pct)."""
    fresh(budget_per_stock=50000, max_positions=1)
    fake = FakeLive()
    trader._client_factory = lambda: fake
    clock()
    trader._fill_fn = fill_hook([{"found": True, "ord_qty": 5, "filled": 5, "remain": 0,
                                  "fill_px": 10050.0, "state": "filled"}])
    trader._cancel_fn = lambda *a: True
    pin = live_on()
    hooks(res=ultra_res(price=10000))
    trader.set_enabled(True, pin=pin)
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1 and fake.buy == [("000001", 5, "KRX", False)], (acts, fake.buy)
    pos = trader.snapshot()["positions"][0]
    assert pos["qty"] == 5 and pos["entry_price"] == 10050.0, pos
    log = [e for e in trader.snapshot()["log"] if e["side"] == "buy"][0]
    assert log["order_px"] == 10000.0 and log["fill_px"] == 10050.0
    assert abs(log["slip_pct"] - 0.5) < 1e-6, log
    assert log["fill_state"] == "filled" and log["ord_no"] == "0000007"
    assert log["pair"] == "5_3" and log["n"] == 11 and log["ma_h"] == 9950.0
    assert log["bar_start"] == ts(TODAY, 9, 30) and log["signal_at"], log
    print("  ✓ 실전 전량 체결 — 체결가 10,050 · 슬리피지 +0.5% · 근거 로그")


def test_live_buy_partial_fill_registers_only_filled_and_cancels_rest():
    fresh(budget_per_stock=50000, max_positions=1)
    fake = FakeLive()
    cans = []
    trader._client_factory = lambda: fake
    clock()
    trader._fill_fn = fill_hook([{"found": True, "ord_qty": 5, "filled": 2, "remain": 3,
                                  "fill_px": 10020.0, "state": "partial"}])
    trader._cancel_fn = lambda code, no, qty, ex: (cans.append((code, no, qty, ex)), True)[1]
    pin = live_on()
    hooks(res=ultra_res(price=10000))
    trader.set_enabled(True, pin=pin)
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1 and acts[0]["qty"] == 2, acts
    pos = trader.snapshot()["positions"][0]
    assert pos["qty"] == 2 and pos["entry_price"] == 10020.0 and pos["qty_ord"] == 5
    assert pos["fill_state"] == "partial", pos
    assert cans == [("000001", "0000007", 3, "KRX")], cans
    print("  ✓ 부분 체결 — 2주만 장부 · 잔량 3주 취소 요청")


def test_live_buy_unfilled_cancels_and_keeps_no_position():
    fresh(budget_per_stock=50000, max_positions=1)
    fake = FakeLive()
    cans = []
    trader._client_factory = lambda: fake
    clock()
    trader._fill_fn = fill_hook([{"found": True, "ord_qty": 5, "filled": 0, "remain": 5,
                                  "fill_px": None, "state": "unfilled"}])
    trader._cancel_fn = lambda code, no, qty, ex: (cans.append((no, qty)), True)[1]
    pin = live_on()
    hooks(res=ultra_res(price=10000))
    trader.set_enabled(True, pin=pin)
    acts = trader._buy_pass(at(9, 30))
    assert acts == [] and trader.snapshot()["count"] == 0
    assert cans == [("0000007", 5)], cans
    logs = trader.snapshot()["log"]
    assert [e["side"] for e in logs].count("buy") == 0
    assert any(e["side"] == "unfilled" for e in logs), logs
    assert "000001" not in trader._state()["entered"], "미체결은 오늘 재진입 금지를 남기지 않는다"
    # 신호가 다시 오면 다시 살 수 있다
    trader._fill_fn = fill_hook([{"found": True, "ord_qty": 5, "filled": 5, "remain": 0,
                                  "fill_px": 10000.0, "state": "filled"}])
    acts2 = trader._buy_pass(at(9, 40))
    assert len(acts2) == 1, acts2
    print("  ✓ 전량 미체결 — 잔량 취소 · 장부 없음 · 다음 기회에 재시도 가능")


def test_live_buy_fill_query_error_falls_back_safely():
    """조회가 계속 실패해도 먹통 금지 — 판정가로 등록 + 주문번호·경고 보존."""
    fresh(budget_per_stock=50000, max_positions=1)
    trader._client_factory = lambda: FakeLive()
    clock()

    def boom(*_a):
        raise RuntimeError("kt00007 HTTP 502")
    trader._fill_fn = boom
    pin = live_on()
    hooks(res=ultra_res(price=10000))
    trader.set_enabled(True, pin=pin)
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1, acts
    pos = trader.snapshot()["positions"][0]
    assert pos["qty"] == 5 and pos["entry_price"] == 10000.0 and pos["ord_no"] == "0000007"
    logs = trader.snapshot()["log"]
    assert any(e["side"] == "warn" and "체결 조회 실패" in e.get("why", "") for e in logs), logs
    print("  ✓ 체결 조회 실패 — 판정가 폴백 + 주문번호 보존 + 경고 로그")


def test_live_fill_finishing_after_off_warns():
    """체결 확인 중 OFF 가 들어오면 — 보유에는 등록하되 경고 로그(감시 멈춤)를 남긴다."""
    fresh(budget_per_stock=50000, max_positions=1)
    trader._client_factory = lambda: FakeLive()
    clock()

    def hook(code, ord_no, side):
        trader.set_enabled(False)          # 체결을 기다리는 사이 사용자가 OFF
        return {"found": True, "ord_qty": 5, "filled": 5, "remain": 0,
                "fill_px": 10000.0, "state": "filled"}
    trader._fill_fn = hook
    trader._cancel_fn = lambda *a: True
    pin = live_on()
    hooks(res=ultra_res(price=10000))
    trader.set_enabled(True, pin=pin)
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1 and trader.snapshot()["count"] == 1, acts
    assert trader._state()["enabled"] is False
    assert any(e["side"] == "warn" and "OFF" in e.get("why", "")
               for e in trader.snapshot()["log"]), trader.snapshot()["log"]
    print("  ✓ 체결 확인 중 OFF — 보유 등록 + 경고(감시 멈춤 확인)")


def test_paper_buy_never_calls_fill_api():
    fresh(budget_per_stock=50000, max_positions=1)

    def boom(*_a):
        raise AssertionError("가상 매매는 체결 조회를 부르면 안 된다")
    trader._fill_fn = boom
    hooks(res=ultra_res(price=10000))
    trader.set_enabled(True)
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1
    pos = trader.snapshot()["positions"][0]
    assert pos["mode"] == "paper" and pos["fill_state"] == "paper"
    assert pos["entry_price"] == 10000.0 and pos["slip_pct"] == 0.0
    print("  ✓ 가상 매매 — 즉시 체결 그대로(키움 호출 없음)")


# ========================================================== ② 체결 확인 (매도)
def test_live_sell_full_fill_uses_fill_price():
    fresh(budget_per_stock=50000, max_positions=1)
    fake = FakeLive()
    trader._client_factory = lambda: fake
    clock()
    trader._cancel_fn = lambda *a: True

    def hook(code, ord_no, side):
        if side == "buy":
            return {"found": True, "ord_qty": 5, "filled": 5, "remain": 0,
                    "fill_px": 10000.0, "state": "filled"}
        return {"found": True, "ord_qty": 5, "filled": 5, "remain": 0,
                "fill_px": 9300.0, "state": "filled"}
    trader._fill_fn = hook
    pin = live_on()
    hooks(res=ultra_res(price=10000))
    trader.set_enabled(True, pin=pin)
    trader._buy_pass(at(9, 30))
    trader._price_fn = lambda code, market=None: 9300
    acts = trader._sell_pass(at(10, 0))
    assert len(acts) == 1 and acts[0]["pnl"] == -3593, acts   # 🧾 세후 — -3,500 − 제세금 93(수수료 0)
    assert acts[0]["fill_px"] == 9300.0 and fake.sell[0][0] == "000001"
    assert trader.snapshot()["count"] == 0
    sell_log = [e for e in trader.snapshot()["log"] if e["side"] == "sell"][0]
    assert sell_log["fill_px"] == 9300.0 and sell_log["fill_state"] == "filled"
    print("  ✓ 실전 매도 전량 체결 — 체결가로 손익 확정 · 장부 제거")


def test_live_sell_unfilled_keeps_position_and_retries():
    fresh(budget_per_stock=50000, max_positions=1)
    fake = FakeLive()
    cans = []
    trader._client_factory = lambda: fake
    clock()
    trader._cancel_fn = lambda code, no, qty, ex: (cans.append((no, qty)), True)[1]
    state = {"sell_filled": False}

    def hook(code, ord_no, side):
        if side == "buy":
            return {"found": True, "ord_qty": 5, "filled": 5, "remain": 0,
                    "fill_px": 10000.0, "state": "filled"}
        if state["sell_filled"]:
            return {"found": True, "ord_qty": 5, "filled": 5, "remain": 0,
                    "fill_px": 9300.0, "state": "filled"}
        return {"found": True, "ord_qty": 5, "filled": 0, "remain": 5,
                "fill_px": None, "state": "unfilled"}
    trader._fill_fn = hook
    pin = live_on()
    hooks(res=ultra_res(price=10000))
    trader.set_enabled(True, pin=pin)
    trader._buy_pass(at(9, 30))
    trader._price_fn = lambda code, market=None: 9300
    acts = trader._sell_pass(at(10, 0))
    assert acts == [] and trader.snapshot()["count"] == 1, "미체결이면 보유를 지우지 않는다"
    pos = trader._state()["positions"][0]
    assert not pos.get("_selling"), "다음 폴링에서 다시 팔 수 있어야 한다"
    assert cans and cans[0][1] == 5, cans
    assert any(e["side"] == "unfilled" for e in trader.snapshot()["log"])
    # 다음 폴링 — 이번엔 체결된다
    state["sell_filled"] = True
    acts2 = trader._sell_pass(at(10, 1))
    assert len(acts2) == 1 and trader.snapshot()["count"] == 0, acts2
    print("  ✓ 매도 미체결 — 보유 유지 · 잔량 취소 · 다음 폴링에서 재시도")


def test_live_sell_fill_error_falls_back():
    fresh(budget_per_stock=50000, max_positions=1)
    trader._client_factory = lambda: FakeLive()
    clock()
    trader._cancel_fn = lambda *a: True
    err = {"on": False}

    def hook(code, ord_no, side):
        if side == "buy":
            return {"found": True, "ord_qty": 5, "filled": 5, "remain": 0,
                    "fill_px": 10000.0, "state": "filled"}
        if err["on"]:
            raise RuntimeError("kt00007 timeout")
        return {"found": True, "ord_qty": 5, "filled": 5, "remain": 0,
                "fill_px": 9300.0, "state": "filled"}
    trader._fill_fn = hook
    pin = live_on()
    hooks(res=ultra_res(price=10000))
    trader.set_enabled(True, pin=pin)
    trader._buy_pass(at(9, 30))
    err["on"] = True
    trader._price_fn = lambda code, market=None: 9300
    acts = trader._sell_pass(at(10, 0))
    assert len(acts) == 1 and trader.snapshot()["count"] == 0, acts
    assert any(e["side"] == "warn" and "매도 체결 조회 실패" in e.get("why", "")
               for e in trader.snapshot()["log"])
    print("  ✓ 매도 조회 실패 — 판정가로 정리 + 경고(먹통 없음)")


# ======================================================= ③ 키움 파서·취소 가드
def test_parse_order_detail_shapes():
    rows = [
        {"ord_no": "0000123", "stk_cd": "A005930", "io_tp_nm": "현금매수",
         "ord_qty": "000000005", "ord_uv": "0000010000", "cntr_qty": "000000002",
         "cntr_uv": "0000010020", "ord_remnq": "000000003", "mdfy_cncl": ""},
    ]
    one = kiwoom.parse_order_detail(rows, ord_no="123", code="005930")
    assert one["found"] is True and one["filled"] == 2 and one["remain"] == 3
    assert one["fill_px"] == 10020.0 and one["state"] == "partial", one
    # 같은 주문이 여러 줄로 와도(누적 스냅샷) 가장 많이 체결된 줄을 쓴다 — 두 번 세지 않는다
    rows2 = rows + [{"ord_no": "0000123", "stk_cd": "A005930", "ord_qty": "000000005",
                     "cntr_qty": "000000005", "cntr_uv": "0000010050",
                     "ord_remnq": "000000000", "mdfy_cncl": ""}]
    two = kiwoom.parse_order_detail(rows2, ord_no="0000123", code="005930")
    assert two["filled"] == 5 and two["remain"] == 0 and two["state"] == "filled", two
    assert two["fill_px"] == 10050.0, two
    # 다른 주문·다른 종목은 걸러진다
    assert kiwoom.parse_order_detail(rows, ord_no="999", code="005930")["state"] == "not_found"
    assert kiwoom.parse_order_detail(rows, ord_no="123", code="000660")["state"] == "not_found"
    # 취소된 주문
    c = kiwoom.parse_order_detail([{"ord_no": "0000124", "stk_cd": "A005930",
                                    "ord_qty": "000000003", "cntr_qty": "0",
                                    "ord_remnq": "000000003", "mdfy_cncl": "취소"}],
                                  ord_no="124", code="005930")
    assert c["state"] == "cancelled" and c["filled"] == 0, c
    print("  ✓ kt00007 파싱 — 0 패딩·A 접두어·부분/전량/취소·중복 줄 안전")


def test_cancel_order_refuses_zero_qty():
    c = kiwoom.Client("a", "b")
    try:
        c.cancel_order("0000123", "005930", 0)
    except kiwoom.KiwoomError as e:
        assert "취소수량" in str(e), e
    else:
        raise AssertionError("0주 취소는 거부해야 한다(키움은 0=전량 취소)")
    print("  ✓ 취소수량 0 가드 — '잔량 전부 취소' 사고 방지")


def test_fill_settings_are_clamped():
    fresh()
    s = trader.update_settings({"fill_wait_s": 99, "fill_poll_s": 0.1})
    assert s["fill_wait_s"] == 30 and s["fill_poll_s"] == 0.5, s
    s2 = trader.update_settings({"fill_wait_s": -5, "fill_poll_s": 9})
    assert s2["fill_wait_s"] == 0 and s2["fill_poll_s"] == 5.0, s2
    assert trader.DEFAULTS["fill_wait_s"] == 8 and trader.DEFAULTS["fill_poll_s"] == 1.2
    print("  ✓ 체결 확인 설정 — 기본 8초·1.2초, 0~30초·0.5~5초로 접힘")


# --------------------------------------------------------------------- 실행
if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in tests:
        print(f"\n▶ {fn.__name__}")
        fn()
    print(f"\n✅ {len(tests)}개 통과")
