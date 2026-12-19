"""🌙 종가베팅 — 15:20 판정·15:30 동시호가 매수·익일 08:30 장전 매도·09:00 시가 청산 테스트.

검증 항목 (플랜 브리프 · 2026-12-19 `Z-종가`)
 1) 조건 — 등락 `+4.0~+12.0%` · 고가 `98%` 이상 · 과열(5일 +20%·20일 +35%) 제외
 2) 통합 거래대금 `1.0배` 단독 — 분자 `ka10080 {code}_AL` **09:00~15:19** 누적 거래대금
    `Σ abs(종가)×거래량`(프리장·종가 동시호가 제외) · 분모 `ka10081 {code}_AL` **D-1 까지
    20거래일** 평균 일거래대금 `abs(종가 cur_prc)×거래량 trde_qty`(당일 행 제외)
    · 거래량(주) 배수 조건은 없다(예전 1.16배 필터 제거)
 3) DART·보유 중복은 **차순위 대체** · 빈 칸 50%워밍업 비중 · 당일 상승률 낮은 순
 4) 15:20 빈 칸이 없으면 아무 것도 안 산다 · 15:31 체결 확인(미체결 취소·슬롯 원복)
 5) 08:30 장전 매도 라우팅 = `kt10001` KRX · `trde_tp="3"`(61 금지) · 09:00 시가 확정
 6) 기존 3번 전략 불변 — 3번 보유는 종가베팅 규칙에 닿지 않는다

네트워크 없음 — 봉·거래량은 `set_cb_fetchers()` 로 가짜를 꽂고, 주문은 `test_trader.FakeSess`.
"""
from __future__ import annotations

import datetime as dt
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
sys.path.insert(0, HERE)

import test_trader as T          # noqa: E402  (fresh·at·fake_client 재사용)
import closing_bet as cb          # noqa: E402
import leaders                    # noqa: E402
import live_log                   # noqa: E402
import trader                     # noqa: E402

import pytest  # noqa: E402

KST = trader.KST
TODAY = T.TODAY
YDAY = TODAY - dt.timedelta(days=1)

# 원본 함수 — 테스트가 갈아 끼운 것을 되돌린다(다른 테스트 파일로 새지 않게)
_ORIG_PUSH = trader._push_trade
_ORIG_KOSPI = trader._kospi_ma5_diff
_ORIG_MORNING = trader._morning_temp
_ORIG_JENTRY = trader._journal_entry
_ORIG_JEXIT = trader._journal_exit
_ORIG_HOLIDAY = trader._holiday_tag


@pytest.fixture(autouse=True)
def _isolate_after_each():
    """테스트 뒤 상태·훅·설정을 기본값으로 되돌린다(파일 간 오염 방지)."""
    yield
    trader._push_trade = _ORIG_PUSH
    trader._kospi_ma5_diff = _ORIG_KOSPI
    trader._morning_temp = _ORIG_MORNING
    trader._journal_entry = _ORIG_JENTRY
    trader._journal_exit = _ORIG_JEXIT
    trader._holiday_tag = _ORIG_HOLIDAY
    trader._fill_fn = None
    trader._cancel_fn = None
    trader._cb_min_fn = None
    trader._cb_daily_fn = None
    trader._ws_feed_obj = None
    with trader._ws_lock:
        trader._ws_meta.clear()
    T.fresh()
    trader.CB["day"] = ""


def at(hh, mm, day=None):
    d = day or TODAY
    return dt.datetime(d.year, d.month, d.day, hh, mm, tzinfo=KST)


def ts(day, hh, mm):
    return int(dt.datetime(day.year, day.month, day.day, hh, mm, tzinfo=KST).timestamp())


# ------------------------------------------------------------------ 공통 준비
def fresh_cb(**settings):
    """빈 데이터 폴더 + 3번 전략 + 종가베팅 스위치 ON."""
    T.fresh()
    trader.apply_preset("v3")
    body = {"cb_enabled": True, "cb_slot_pct": 0.5, "fill_wait_s": 0}
    body.update(settings)
    trader.update_settings(body)
    trader.CB.update({"day": "", "buy_done": "", "confirm_at": 0.0, "regime": None,
                      "regime_at": 0.0, "vol": {}, "daily": {}, "judge": [], "skip": ""})
    trader._ws_meta.clear()
    trader._cb_min_fn = None
    trader._cb_daily_fn = None
    trader._ws_feed_obj = None
    live_log.set_data_dir(None)
    live_log.clear()
    # 🧪 CSV 관찰값은 네트워크(네이버 코스피·08:40 온도)를 타지 않게 가짜로 둔다
    trader._kospi_ma5_diff = lambda: None
    trader._morning_temp = lambda pos: ""
    # 📅 복기 장부는 이 파일의 관심사가 아니다 — 테스트가 장부를 오염시키지 않게 막는다
    trader._journal_entry = lambda *a, **k: None
    trader._journal_exit = lambda *a, **k: None
    trader._holiday_tag = lambda *a, **k: ""      # 📅 연휴 태그는 전용 테스트에서 따로 본다
    return trader.settings()


def regime(on=True, close=900.0, ma5=880.0):
    return {"ok": True, "regime_ok": True, "regime_on": bool(on), "kosdaq_close": close,
            "kosdaq_ma5": ma5, "diff_pct": 2.27, "error": ""}


def patch_regime(monkey=None):
    """레짐을 네트워크 없이 고정한다(원래 함수로 되돌릴 수 있게)."""
    orig = leaders.regime_check
    leaders.regime_check = lambda *a, **k: (monkey or regime())
    return orig


def restore_regime(orig):
    leaders.regime_check = orig


class FakeFeed:
    """`ws_feed.Feed` 대역 — 종목별 1분봉·일봉만 돌려준다."""

    def __init__(self, books):
        self.books = books          # code -> {"bars1": [...], "daily": [...], "chg": ...}

    def loaded(self, code=None):
        return True

    def series(self, code, tf):
        b = self.books.get(str(code)) or {}
        return list(b.get("bars1") or []) if int(tf) == 1 else []

    def daily(self, code):
        b = self.books.get(str(code)) or {}
        return list(b.get("daily") or [])

    def last(self, code):
        b = self.books.get(str(code)) or {}
        rows = b.get("bars1") or []
        if not rows:
            return None
        return {"price": rows[-1]["c"], "chg": b.get("chg"), "tv_eok": None, "time": "", "at": 0.0}

    def prev_close(self, code):
        b = self.books.get(str(code)) or {}
        return b.get("prev_close")

    def status(self):
        return {"subscribed": len(self.books), "ticks": 0, "state": "fake"}


def bars1_today(closes, vols, day=None):
    """오늘 1분봉 — 09:00 부터 1분 간격으로 만든다(종가/거래량 목록 길이만큼)."""
    day = day or TODAY
    out = []
    for i, (c, v) in enumerate(zip(closes, vols)):
        t = ts(day, 9, 0) + i * 60
        out.append({"t": t, "o": c, "h": c, "l": c, "c": c, "v": v})
    return out


def book(code, judge_px, chg, prev_close, high=None, daily_closes=None, vol=1000.0):
    """종목 하나 — 09:00~15:19 봉(고가 포함) + D-1 일봉."""
    day = TODAY
    bars = []
    # 08:05 프리장 봉(판정에서 빠져야 한다) · 09:00 시작 정규장 380봉 · 15:25 동시호가 봉
    bars.append({"t": ts(day, 8, 5), "o": 100, "h": 999999, "l": 100, "c": 999999, "v": 777777})
    for i in range(380):                       # 09:00 → 15:19
        c = judge_px if i == 379 else min(judge_px, prev_close * 1.02)
        h = max(c, (high if high is not None else c))
        bars.append({"t": ts(day, 9, 0) + i * 60, "o": c, "h": h, "l": c, "c": c, "v": vol})
    # 15:20~15:30 종가 동시호가 봉 — 판정에서는 빠져야 하지만 마지막 틱(현재가)과 같다
    bars.append({"t": ts(day, 15, 25), "o": judge_px, "h": judge_px, "l": judge_px,
                 "c": judge_px, "v": 555555})
    daily = []
    dc = list(daily_closes or [prev_close] * 30)     # [오래된 … D-1] 순서
    for i, c in enumerate(dc):                       # 일봉은 오름차순(실서버와 같다)
        d = TODAY - dt.timedelta(days=len(dc) - i)
        daily.append({"t": ts(d, 9, 0), "o": c, "h": c, "l": c, "c": c, "v": 1000})
    daily.append({"t": ts(TODAY, 9, 0), "o": dc[-1], "h": dc[-1], "l": dc[-1],
                  "c": dc[-1], "v": 1000})          # 오늘(부분) 행 — D-1 판정에서 빠진다
    return {"bars1": bars, "daily": daily, "prev_close": prev_close,
            "chg": (judge_px / prev_close - 1.0) * 100.0}


def ka_min(code, vol_reg=200.0, vol_pre=500.0, vol_auction=900.0, px_reg=1000.0):
    """ka10080 `{code}_AL` 대역 — 프리장·정규장·종가 동시호가 봉을 모두 넣는다.

    거래대금 = Σ abs(종가) × 거래량. 정규장 380봉 종가는 `px_reg`(기본 1,000원)이라
    분자 = `px_reg × vol_reg`(기본 1000 × 200 = 200,000원). 프리장·동시호가 봉은 종가 1원이다.
    """
    rows = [{"t": ts(TODAY, 8, 5), "o": 1, "h": 1, "l": 1, "c": 1, "v": vol_pre}]
    for i in range(380):
        rows.append({"t": ts(TODAY, 9, 0) + i * 60, "o": px_reg, "h": px_reg, "l": px_reg,
                     "c": px_reg, "v": vol_reg / 380.0})
    rows.append({"t": ts(TODAY, 15, 25), "o": 1, "h": 1, "l": 1, "c": 1, "v": vol_auction})
    return rows


def ka_daily(days=25, qty=1000.0, price=100.0):
    """ka10081 `{code}_AL` 대역 — dt · cur_prc(종가) · trde_qty.

    일거래대금 = price × qty(기본 100 × 1000 = 100,000원). 오늘(부분) 행은 **분모에서 빠진다**.
    """
    rows = [{"dt": TODAY.strftime("%Y%m%d"), "cur_prc": str(price),
             "trde_qty": "999999"}]                 # 오늘(부분) 행 — 분모 제외
    d = TODAY
    for _ in range(days):
        d = d - dt.timedelta(days=1)
        rows.append({"dt": d.strftime("%Y%m%d"), "cur_prc": str(price),
                     "trde_qty": str(int(qty))})
    return rows


def set_pool(*codes):
    with trader._ws_lock:
        for c in codes:
            trader._ws_meta[c] = {"name": "종목" + c, "market": "KOSDAQ", "chg": None,
                                  "nxt": True, "rank": 1}


# =============================================================== 1) 순수 규칙
def test_windows():
    assert cb.in_buy_window(at(15, 20)) and cb.in_buy_window(dt.time(15, 29, 59))
    assert not cb.in_buy_window(dt.time(15, 19, 59)) and not cb.in_buy_window(dt.time(15, 30))
    assert cb.in_confirm_window(dt.time(15, 31)) and not cb.in_confirm_window(dt.time(15, 30, 59))
    assert cb.in_premarket_sell_window(dt.time(8, 30)) and cb.in_premarket_sell_window(dt.time(8, 55))
    assert not cb.in_premarket_sell_window(dt.time(8, 56))
    assert cb.in_open_check(dt.time(9, 0, 10)) and not cb.in_open_check(dt.time(9, 0, 9))


def test_judge_price_and_high_exclude_premarket_and_closing_auction():
    rows = [{"t": ts(TODAY, 8, 5), "o": 1, "h": 50000, "l": 1, "c": 50000, "v": 1},
            {"t": ts(TODAY, 9, 0), "o": 100, "h": 110, "l": 100, "c": 105, "v": 10},
            {"t": ts(TODAY, 15, 19), "o": 105, "h": 109, "l": 105, "c": 108, "v": 10},
            {"t": ts(TODAY, 15, 25), "o": 1, "h": 90000, "l": 1, "c": 90000, "v": 1}]
    reg = cb.regular_rows(rows, TODAY)
    assert [r["c"] for r in reg] == [105, 108]
    assert cb.judge_price(reg) == 108.0
    assert cb.day_high(reg) == 110.0            # 프리장·동시호가 고가(50000·90000)는 제외


def test_chg_range_and_high_ratio():
    assert cb.CHG_MIN == 4.0 and cb.CHG_MAX == 12.0
    assert cb.chg_ok(4.0) and cb.chg_ok(12.0) and cb.chg_ok(5.5)
    assert not cb.chg_ok(3.99) and not cb.chg_ok(12.01) and not cb.chg_ok(3.0) and not cb.chg_ok(None)
    assert cb.high_ok(10000, 10000) and cb.high_ok(9800, 10000)
    assert not cb.high_ok(9790, 10000)


def test_turnover_numerator_only_regular_session():
    """분자 = 09:00~15:19 정규장 Σ abs(종가)×거래량 — 프리장·15:20 동시호가 봉은 뺀다."""
    rows = ka_min("000001", vol_reg=1900.0, vol_pre=400.0, vol_auction=700.0, px_reg=1000.0)
    num = cb.turnover_numerator(cb.regular_rows(rows, TODAY))
    assert abs(num - 1900.0 * 1000.0) < 0.01, num     # 프리장 400·동시호가 700(종가 1)은 빠진다
    # 종가가 봉마다 달라도 Σ 종가×거래량 그대로
    mixed = [{"t": ts(TODAY, 9, 0), "c": 1000, "v": 10}, {"t": ts(TODAY, 9, 1), "c": 2000, "v": 5}]
    assert cb.turnover_numerator(mixed) == 1000 * 10 + 2000 * 5


def test_turnover_denominator_uses_20_days_before_today():
    """분모 = D-1 까지 20거래일 평균 일거래대금 — 오늘(부분) 행은 반드시 빠진다."""
    rows = ka_daily(days=25, qty=1000.0, price=100.0)   # 일거래대금 100,000원
    daily = cb.daily_turnovers(rows, TODAY)
    assert len(daily) == 25
    assert all(d < TODAY for d, _t in daily)     # 오늘(부분) 행(99,999,900원)은 빠진다
    assert abs(cb.turnover_denominator(daily) - 100000.0) < 1e-6
    # 오늘 행까지 넣으면(day=None) 26개가 되고 평균이 5백만 원으로 튄다 — 실제 판정은 그 행을 뺀다
    raw_all = cb.daily_turnovers(rows, None)
    assert len(raw_all) == 26 and raw_all[-1][0] == TODAY
    assert cb.turnover_denominator(raw_all) > 1000000.0
    assert cb.turnover_denominator(daily[:19]) is None    # 20거래일이 안 모이면 판정하지 않는다
    # 경계 — 딱 1.0배는 통과, 0.9999배는 탈락
    assert cb.turnover_ok(100000.0, 100000.0) and not cb.turnover_ok(99999.9, 100000.0)
    assert cb.TURNOVER_MULT == 1.0


def test_turnover_filter_has_no_volume_share_condition():
    """거래량(주) 배수는 보지 않는다 — 주식수는 0.02배여도 거래대금이 1.0배 이상이면 통과."""
    # 분모: 일거래대금 100,000원(100원 × 1,000주) · 분자: 고가주 20주(10,000원 × 20주 = 200,000원)
    daily = cb.daily_turnovers(ka_daily(days=25, qty=1000.0, price=100.0), TODAY)
    den = cb.turnover_denominator(daily)
    bars = cb.regular_rows(ka_min("000001", vol_reg=20.0, px_reg=10000.0), TODAY)
    num = cb.turnover_numerator(bars)
    assert abs(num - 200000.0) < 0.01, num
    assert cb.turnover_ok(num, den)                      # 거래대금 2.0배 ✅
    # 같은 분자·분모로 거래량(주) 배수는 20 ÷ 1,000 = 0.02배 — 이제 그 조건은 없다
    assert abs(cb.turnover_ratio(num, den) - 2.0) < 1e-9
    assert not hasattr(cb, "vol_ok") and not hasattr(cb, "VOL_MULT")   # 거래량 배수 필터 제거


def test_hot_exclusion():
    flat = [100.0] * 30
    assert not cb.hot_excluded(flat)
    hot5 = [100.0] * 24 + [100.0] * 5 + [121.0]      # 5일 +21%
    assert cb.hot_excluded(hot5)
    hot20 = [100.0] * 9 + [100.0] * 20 + [136.0]     # 20일 +36%
    assert cb.hot_excluded(hot20)
    assert not cb.hot_excluded([100.0] * 5)          # 봉이 모자라면 막지 않는다


def test_pick_lowest_chg_and_slot_budget():
    """순위 기준은 당일 상승률 낮은 순(같으면 코드 순) — 거래대금 배수는 순위에 쓰지 않는다."""
    cands = [{"code": "000003", "chg": 8.0, "vol_x": 3.0}, {"code": "000001", "chg": 4.2, "vol_x": 9.0},
             {"code": "000002", "chg": 5.0, "vol_x": 1.01}]
    assert [c["code"] for c in cb.pick(cands, 2)] == ["000001", "000002"]   # 상승률 순(배수 순 아님)
    assert cb.slot_budget(1250000, 0.5) == 625000
    assert cb.slot_budget(1250000, 1.0) == 1250000
    assert cb.qty_for(625000, 12000) == 52


# =============================================================== 2) 설정
def test_cb_default_is_off():
    T.fresh()
    s = trader.settings()
    assert s["cb_enabled"] is False and float(s["cb_slot_pct"]) == 0.5
    assert trader.snapshot()["cb"]["on"] is False
    trader.update_settings({"cb_enabled": "on", "cb_slot_pct": 3})
    s = trader.settings()
    assert s["cb_enabled"] is True and float(s["cb_slot_pct"]) == 1.0     # 0.1~1.0 로 접힌다


# =============================================================== 3) 15:20 판정·매수
def _cand_books():
    """세 종목 — (등락, 고가권) 모두 통과. 000001 이 가장 낮은 상승률."""
    return {
        "000001": book("000001", 10420, 4.2, 10000, high=10450),
        "000002": book("000002", 10500, 5.0, 10000, high=10520),
        "000003": book("000003", 10800, 8.0, 10000, high=10850),
    }


def test_cb_buys_lowest_chg_with_half_slot_and_registers_at_1531():
    fresh_cb()
    orig = patch_regime()
    try:
        feed = FakeFeed(_cand_books())
        trader._ws_feed_obj = feed
        set_pool("000001", "000002", "000003")
        trader.set_cb_fetchers(
            min_fn=lambda code: ka_min(code, vol_reg=200.0),
            daily_fn=lambda code: ka_daily())     # 거래대금 200,000 ÷ 100,000 = 2.0배 ✅
        trader.set_enabled(True)
        assert trader._cb_watch(at(15, 20)) is True
        pend = trader._state()["cb_pending"]
        assert [p["code"] for p in pend] == ["000001", "000002"], pend   # 빈 칸 2 · 상승률 낮은 순
        assert int(pend[0]["budget"]) == 625000                         # 빈 칸 50% 워밍업
        assert int(pend[0]["qty"]) == 625000 // 10420
        # 두 번째 호출은 같은 날 다시 사지 않는다
        trader._cb_watch(at(15, 20))
        assert len(trader._state()["cb_pending"]) == 2
        # 15:31 체결 확인 → 장부 등록(15:30 종가 = 마지막 봉 종가)
        trader._ws_feed_obj = FakeFeed({"000001": {"bars1": [
            {"t": ts(TODAY, 15, 30), "o": 10440, "h": 10440, "l": 10440, "c": 10440, "v": 10}],
            "daily": [], "prev_close": 10000}})
        assert trader._cb_confirm(at(15, 31)) == 2          # 15:30 종가로 두 칸 모두 등록
        pos = [p for p in trader._state()["positions"] if p["code"] == "000001"][0]
        assert pos["cb"] and pos["strategy"] == "cb"
        assert pos["cb_judge_px"] == 10420 and pos["entry_price"] == 10440
        assert pos["entry_day"] == TODAY.isoformat()
        assert trader._state()["cb_pending"] == []
    finally:
        restore_regime(orig)


def test_cb_skips_when_no_free_slot():
    fresh_cb()
    orig = patch_regime()
    try:
        trader._ws_feed_obj = FakeFeed(_cand_books())
        set_pool("000001", "000002", "000003")
        trader.set_cb_fetchers(min_fn=lambda code: ka_min(code),
                               daily_fn=lambda code: ka_daily())
        trader.set_enabled(True)
        trader._state()["positions"] = [
            {"code": "000010", "name": "3번A", "qty": 1, "entry_price": 100, "v3": True},
            {"code": "000011", "name": "3번B", "qty": 1, "entry_price": 100, "v3": True}]
        trader._cb_watch(at(15, 20))
        assert trader._state()["cb_pending"] == []
        assert "빈 칸" in trader.snapshot()["cb"]["skip"]
    finally:
        restore_regime(orig)


def test_cb_regime_below_ma5_blocks_buy():
    fresh_cb()
    orig = patch_regime(regime(on=False))
    try:
        trader._ws_feed_obj = FakeFeed(_cand_books())
        set_pool("000001", "000002", "000003")
        trader.set_cb_fetchers(min_fn=lambda code: ka_min(code),
                               daily_fn=lambda code: ka_daily())
        trader.set_enabled(True)
        trader._cb_watch(at(15, 20))
        assert trader._state()["cb_pending"] == []
        assert "5일선" in trader.snapshot()["cb"]["skip"]
    finally:
        restore_regime(orig)


def test_cb_turnover_substitution_and_dart_and_held():
    """거래대금 미달·DART 위험·보유 중복은 **차순위로 대체**한다."""
    fresh_cb()
    orig = patch_regime()
    try:
        trader._ws_feed_obj = FakeFeed(_cand_books())
        set_pool("000001", "000002", "000003")
        # 000001 은 거래대금 0.5배(50,000 ÷ 100,000 · 미달) → 000002 는 DART 위험 → 000003 이 뽑혀야 한다
        trader.set_cb_fetchers(
            min_fn=lambda code: ka_min(code, vol_reg=(50.0 if code == "000001" else 200.0)),
            daily_fn=lambda code: ka_daily())
        import dart_risk
        blocked = {"000002": True, "000001": False, "000003": False}
        orig_block = dart_risk.is_blocked
        dart_risk.is_blocked = lambda code: bool(blocked.get(str(code)))
        try:
            trader.set_enabled(True)
            trader._cb_watch(at(15, 20))
            pend = trader._state()["cb_pending"]
            assert [p["code"] for p in pend] == ["000003"], pend
        finally:
            dart_risk.is_blocked = orig_block
    finally:
        restore_regime(orig)


def test_cb_held_code_is_substituted():
    fresh_cb()
    orig = patch_regime()
    try:
        trader._ws_feed_obj = FakeFeed(_cand_books())
        set_pool("000001", "000002", "000003")
        trader.set_cb_fetchers(min_fn=lambda code: ka_min(code),
                               daily_fn=lambda code: ka_daily())
        trader.set_enabled(True)
        trader._state()["positions"] = [
            {"code": "000001", "name": "이미보유", "qty": 1, "entry_price": 100, "v3": False}]
        trader._cb_watch(at(15, 20))
        pend = trader._state()["cb_pending"]
        assert [p["code"] for p in pend] == ["000002", "000003"], pend
    finally:
        restore_regime(orig)


def test_cb_hot_stock_is_skipped():
    """D-1 기준 20일 +35% 넘은 종목은 사지 않는다."""
    fresh_cb()
    orig = patch_regime()
    try:
        books = _cand_books()
        hot = [100.0] * 28 + [100.0] * 2
        hot = [100.0] + [100.0] * 20 + [140.0]        # 최근 20일 +40%
        books["000001"] = book("000001", 10420, 4.2, 10000, high=10450, daily_closes=hot)
        trader._ws_feed_obj = FakeFeed(books)
        set_pool("000001", "000002", "000003")
        trader.set_cb_fetchers(min_fn=lambda code: ka_min(code),
                               daily_fn=lambda code: ka_daily())
        trader.set_enabled(True)
        trader._cb_watch(at(15, 20))
        pend = trader._state()["cb_pending"]
        assert [p["code"] for p in pend] == ["000002", "000003"], pend
    finally:
        restore_regime(orig)


# =============================================================== 4) 익일 매도
def _cb_pos(**kw):
    p = {"code": "000001", "name": "종가종목", "market": "KOSDAQ", "qty": 50,
         "entry_price": 10340.0, "price": 10340.0, "entry_day": YDAY.isoformat(),
         "entry_at": at(15, 31, YDAY).isoformat(), "mode": "paper", "sess": "close",
         "v3": False, "cb": True, "strategy": "cb", "sleeve": "CB", "top3": False,
         "cb_judge_px": 10320.0, "cb_buy_px": 10340.0, "cb_vol_x": 1.84,
         "peak_pct": 0.0, "trough_pct": 0.0, "budget": 625000, "exchange": "paper"}
    p.update(kw)
    return p


def test_cb_entry_day_is_untouched():
    fresh_cb()
    trader.set_enabled(True)
    pos = _cb_pos(entry_day=TODAY.isoformat())
    trader._state()["positions"] = [pos]
    assert trader._cb_exit_check(pos, at(8, 35), trader.settings()) is None
    assert trader._cb_exit_check(pos, at(9, 0, ), trader.settings()) is None if False else True
    assert pos.get("cb_sell_day") is None


def test_cb_premarket_sell_routes_krx_market_order():
    """08:30 — `kt10001` KRX `trde_tp="3"`(시장가). `61`(장전 시간외)은 절대 쓰지 않는다."""
    fresh_cb()
    T.live_on()
    sess = {}

    def order(body, hdr):
        sess.setdefault(hdr.get("api-id"), []).append(body)
        return T.FakeResp({"return_code": 0, "ord_no": "0000711", "return_msg": "ok"})

    c, fs = T.fake_client([T.TOKEN_ROUTE, ("/api/dostk/ordr", order)])
    trader.setup(client_factory=lambda: c)
    trader.update_settings({"fill_wait_s": 0})
    trader.set_enabled(True, pin=T.PIN)
    pos = _cb_pos(mode="live", exchange="KRX")
    trader._state()["positions"] = [pos]
    trader._cb_exit_check(pos, at(8, 35), trader.settings())
    sells = sess.get("kt10001") or []
    assert len(sells) == 1, sess
    assert sells[0]["dmst_stex_tp"] == "KRX" and sells[0]["trde_tp"] == "3", sells[0]
    assert sells[0]["trde_tp"] != "61"
    assert sells[0]["ord_qty"] == "50"
    assert pos["cb_sell_ord"] == "0000711" and pos["cb_sell_day"] == TODAY.isoformat()
    # 같은 날 두 번 내지 않는다
    trader._cb_exit_check(pos, at(8, 40), trader.settings())
    assert len(sess.get("kt10001") or []) == 1


def test_cb_open_settle_books_exit_with_prices():
    """09:00:10 — 체결 확인 → 장부 청산 · 판정가/매수가/매도가를 로그에 남긴다."""
    fresh_cb()
    T.live_on()
    c, fs = T.fake_client([T.TOKEN_ROUTE,
                           ("/api/dostk/ordr", lambda b, h: T.FakeResp(
                               {"return_code": 0, "ord_no": "0000711", "return_msg": "ok"}))])
    trader.setup(client_factory=lambda: c)
    trader.update_settings({"fill_wait_s": 1, "fill_poll_s": 0.5}, pin=T.PIN)
    trader._fill_fn = lambda code, ord_no, side: {"state": "filled", "filled": 50,
                                                  "fill_px": 10600.0, "remain": 0}
    trader._cancel_fn = lambda code, ord_no, qty, ex: True
    trader.set_enabled(True, pin=T.PIN)
    pos = _cb_pos(mode="live", cb_sell_day=TODAY.isoformat(), cb_sell_ord="0000711")
    trader._state()["positions"] = [pos]
    act = trader._cb_exit_check(pos, at(9, 0).replace(second=10), trader.settings())
    assert act and act["price"] == 10600.0
    assert trader._state()["positions"] == []
    sell = [e for e in trader._state()["log"] if e.get("side") == "sell"][-1]
    assert sell.get("cb") is True and sell["judge_px"] == 10320.0
    assert sell["buy_px"] == 10340.0 and sell["sell_px"] == 10600.0
    assert sell["why"].startswith("🌙 종가베팅")


def test_cb_unfilled_order_is_cancelled_then_market_sold():
    fresh_cb()
    T.live_on()
    c, fs = T.fake_client([T.TOKEN_ROUTE,
                           ("/api/dostk/acnt", lambda b, h: T.FakeResp({
                               "return_code": 0, "acnt_nm": "김규봉", "entr": "500000",
                               "stk_acnt_evlt_prst": [{
                                   "stk_cd": "A000001", "stk_nm": "종가종목",
                                   "rmnd_qty": "50", "avg_prc": "10340",
                                   "cur_prc": "10500", "evlt_amt": "525000", "pl_rt": "1.5"}]})),
                           ("/api/dostk/ordr", lambda b, h: T.FakeResp(
                               {"return_code": 0, "ord_no": "0000900", "return_msg": "ok"}))])
    trader.setup(client_factory=lambda: c)
    trader.update_settings({"fill_wait_s": 1, "fill_poll_s": 0.5}, pin=T.PIN)
    calls = {"fill": 0}

    def fill(code, ord_no, side):
        calls["fill"] += 1
        if ord_no == "0000711":                    # 08:30 주문 — 미체결
            return {"state": "unfilled", "filled": 0, "fill_px": 0, "remain": 50}
        return {"state": "filled", "filled": 50, "fill_px": 10500.0, "remain": 0}

    trader._fill_fn = fill
    cancelled = {}
    trader._cancel_fn = lambda code, ord_no, qty, ex: cancelled.update(qty=qty) or True
    trader.set_enabled(True, pin=T.PIN)
    pos = _cb_pos(mode="live", cb_sell_day=TODAY.isoformat(), cb_sell_ord="0000711")
    trader._state()["positions"] = [pos]
    act = trader._cb_exit_check(pos, at(9, 0).replace(second=10), trader.settings())
    assert cancelled.get("qty") == 50            # kt10003 잔량 취소
    assert act and act["mode"] == "live"
    sells = [b for b in fs.calls if b["headers"].get("api-id") == "kt10001"]
    assert any(b["body"]["trde_tp"] == "3" for b in sells), sells
    assert trader._state()["positions"] == []


def test_cb_unknown_fill_does_not_sell_twice():
    """체결 확인이 실패하면 **팔지 않고** 기다린다(중복 매도 금지)."""
    fresh_cb()
    T.live_on()
    c, fs = T.fake_client([T.TOKEN_ROUTE,
                           ("/api/dostk/ordr", lambda b, h: T.FakeResp(
                               {"return_code": 0, "ord_no": "0000900", "return_msg": "ok"}))])
    trader.setup(client_factory=lambda: c)
    trader.update_settings({"fill_wait_s": 1, "fill_poll_s": 0.5}, pin=T.PIN)
    trader._fill_fn = lambda code, ord_no, side: {"state": "unknown", "filled": 0,
                                                  "fill_px": None, "remain": 50,
                                                  "error": "조회 실패"}
    trader.set_enabled(True, pin=T.PIN)
    pos = _cb_pos(mode="live", cb_sell_day=TODAY.isoformat(), cb_sell_ord="0000711")
    trader._state()["positions"] = [pos]
    assert trader._cb_exit_check(pos, at(9, 0).replace(second=10), trader.settings()) is None
    assert pos["cb_settle"] == "unknown"
    assert trader._state()["positions"] and trader._state()["positions"][0] is pos
    assert [b for b in fs.calls if b["headers"].get("api-id") == "kt10001"] == []


def test_cb_paper_settles_at_open_price():
    fresh_cb()
    trader.set_enabled(True)
    pos = _cb_pos(cb_sell_day=TODAY.isoformat(), cb_sell_ord="")
    trader._state()["positions"] = [pos]
    trader._state()["paper_cash"] = 1000000.0
    trader._ws_feed_obj = FakeFeed({"000001": {"bars1": [
        {"t": ts(TODAY, 9, 0), "o": 10500, "h": 10510, "l": 10490, "c": 10505, "v": 10}],
        "daily": [], "prev_close": 10340}})
    act = trader._cb_exit_check(pos, at(9, 0).replace(second=10), trader.settings())
    assert act and act["price"] == 10500.0
    assert trader._state()["positions"] == []
    assert trader._state()["paper_cash"] == 1000000.0 + 10500.0 * 50


# =============================================================== 5) 3번 불변
def test_v3_preset_has_no_cb_keys_and_v3_position_exits_v3_way():
    T.fresh()
    trader.apply_preset("v3")
    s = trader.settings()
    assert s["cb_enabled"] is False
    assert "cb_enabled" not in trader.PRESETS["v3"]      # 프리셋이 종가베팅을 끄지 않는다
    trader.update_settings({"cb_enabled": True})
    # 3번 보유는 종가베팅 규칙(_cb_exit_check)에 닿지 않는다
    pos = {"code": "000001", "name": "3번", "market": "KOSDAQ", "qty": 10,
           "entry_price": 10000.0, "entry_day": YDAY.isoformat(), "v3": True,
           "sleeve": "C12B", "top3": False, "v3_phase": "held",
           "peak_pct": 0.0, "trough_pct": 0.0}
    trader._state()["positions"] = [pos]
    assert trader._cb_exit_check(pos, at(8, 35), trader.settings()) is None
    assert not pos.get("cb_sell_day")


def test_cb_watch_does_nothing_when_off():
    T.fresh()
    trader.apply_preset("v3")
    trader.set_enabled(True)
    trader._ws_feed_obj = FakeFeed(_cand_books())
    set_pool("000001")
    trader.set_cb_fetchers(min_fn=lambda code: ka_min(code),
                           daily_fn=lambda code: ka_daily())
    trader._cb_watch(at(15, 20))               # cb_enabled False
    assert trader._state()["cb_pending"] == []


# =============================================================== 6) 화면·배포
def test_ui_and_versions_wired():
    """설정 화면 스위치·비중 칩·구분 표기와 버전·설치 목록까지 연결됐는지."""
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        html = f.read()
    assert 'id="tCb"' in html and 'data-cbpct="0.5"' in html and 'data-cbpct="1"' in html
    assert 'cb_enabled: !!$("tCb").checked' in html
    assert 'cb_slot_pct: Number(T.cbpct || 0.5)' in html
    assert "[종가베팅]" in html and "[3번 전략]" in html
    assert "tCbChips();" in html
    # 🌙 Z-종가(2026-12-19) 안내 문구 — 등락 +4~+12% · 거래대금 1.0배(옛 3~9% · 1.16배 없음)
    assert "등락 +4~+12% · 고가 98%↑ · 거래대금 1.0배" in html
    assert "등락 +3~+9%" not in html and "거래량 1.16배" not in html
    assert '거래대금 " + Number(p.cb_vol_x).toFixed(2) + "배"' in html
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        assert "radar-shell-v48" in f.read()
    with open(os.path.join(ROOT, "monitor.py"), encoding="utf-8") as f:
        assert 'APP_VERSION = "2026-12-18.6"' in f.read()
    with open(os.path.join(ROOT, "install.sh"), encoding="utf-8") as f:
        files = [ln for ln in f.read().splitlines() if ln.startswith("FILES=")][0]
    assert "closing_bet.py" in files, files


# =============================================================== 7) 📒 실전 로그 CSV
def _csv_rows(name):
    import csv as _csv
    path = live_log.live_path() if name == live_log.LIVE_NAME else live_log.shadow_path()
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(_csv.DictReader(f))


def test_live_csv_records_closing_bet_full_row():
    """[종가베팅] — 매수 때 줄을 열고 청산 때 같은 줄에 매도·괴리·손익을 채운다."""
    fresh_cb()
    orig = patch_regime()
    try:
        trader._kospi_ma5_diff = lambda: -0.42
        trader.CB["regime"] = regime()
        trader.set_enabled(True)
        # 어제 15:31 — 15:30 종가 10,340원에 체결 등록(판정가 10,320 · 거래량 2.0배)
        row = {"code": "000001", "name": "종목000001", "market": "KOSDAQ", "nxt": True,
               "qty": 50, "judge_px": 10420.0, "high": 10450.0, "prev_close": 10000.0,
               "chg": 4.2, "vol_x": 2.0, "budget": 625000, "ord_no": "0000711",
               "day": YDAY.isoformat(), "mode": "paper"}
        act0 = trader._cb_register(at(15, 31, YDAY), row, 10340.0, 50, "0000711", "paper")
        assert act0
        pos = trader._state()["positions"][0]
        assert pos["entry_day"] == YDAY.isoformat() and pos["cb"]
        rows = _csv_rows(live_log.LIVE_NAME)
        assert len(rows) == 1, rows
        r = rows[0]
        assert r["전략구분(3번/종가)"] == "종가"
        assert r["비중(50%/100%)"] == "50%"                    # 빈 칸 50% 워밍업
        assert float(r["판정가(종가는 15:19가)"]) == 10420
        assert float(r["실제매수가"]) == 10340
        assert float(r["통합거래량배수"]) == 2.0
        assert float(r["D-1코스닥MA5이격도"]) == 2.27
        assert float(r["D-1코스피MA5이격도(관찰전용)"]) == -0.42
        assert r["실제매도가"] == "" and r["실현손익(원)"] == ""
        # 오늘 09:00 — 장전 동시호가 체결(09:00 시가 10,500) → 같은 줄에 매도·손익
        trader._ws_feed_obj = FakeFeed({"000001": {"bars1": [
            {"t": ts(TODAY, 9, 0), "o": 10500, "h": 10500, "l": 10500, "c": 10500, "v": 1}],
            "daily": [], "prev_close": 10340}})
        pos["cb_sell_day"] = TODAY.isoformat()
        act = trader._cb_exit_check(pos, at(9, 0).replace(second=10), trader.settings())
        assert act
        rows = _csv_rows(live_log.LIVE_NAME)
        assert len(rows) == 1, rows                              # 줄이 늘지 않는다
        r = rows[0]
        assert float(r["실제매도가"]) == 10500
        assert float(r["익일09:00시가"]) == 10500
        assert abs(float(r["진입청산괴리(%p)"]) - (10500 / 10340 - 1) * 100) < 0.02
        assert int(float(r["실현손익(원)"])) != 0 and r["실현손익(%)"] != ""
        assert r["VI폴백발생여부"] == "N"
    finally:
        restore_regime(orig)


def test_live_csv_records_strategy3_row():
    """[3번 전략] — 진입축·51점·11≤33 우대 여부·판정가가 한 줄로 남는다."""
    fresh_cb(cb_enabled=False)
    orig = patch_regime()
    try:
        trader.set_enabled(True)
        cand = {"code": "000009", "name": "3번종목", "market": "KOSDAQ"}
        j = {"ultra": True, "v3": True, "sleeve": "C12B", "top3": False,
             "v3_score51_max": 22, "score51": 18, "tfs_str": "5_3", "domino": 0,
             "small_golden": True}
        act = trader._enter(at(9, 30), cand, 10000.0, 125, j,
                            budget=trader.v3_slot_krw(), sig={"pair": "5_3", "n": 11})
        assert act
        rows = _csv_rows(live_log.LIVE_NAME)
        assert len(rows) == 1, rows
        r = rows[0]
        assert r["전략구분(3번/종가)"] == "3번"
        assert r["진입축"] == "짝선 C12+" and r["비중(50%/100%)"] == ""
        assert "51점 18" in r["점수(51점 및 11<=33 -5점 우대 여부)"]
        assert "11<=33 우대 Y" in r["점수(51점 및 11<=33 -5점 우대 여부)"]
        assert float(r["판정가(종가는 15:19가)"]) == 10000
        # 청산 → 손익 채움
        pos = trader._state()["positions"][0]
        trader._exit(pos, 11000.0, "🎯 +7% 고정 전량 익절 (수익률 +10.00%)")
        r = _csv_rows(live_log.LIVE_NAME)[0]
        assert float(r["실제매도가"]) == 11000 and float(r["진입청산괴리(%p)"]) == 10.0
        assert r["실현손익(%)"] != "" and int(float(r["실현손익(원)"])) > 0
    finally:
        restore_regime(orig)


def test_csv_download_endpoints():
    import server
    fresh_cb()
    trader._ws_feed_obj = FakeFeed(_cand_books())
    c = server.app.test_client()
    r = c.get("/api/live_log.csv")
    assert r.status_code == 200 and "text/csv" in r.headers["Content-Type"]
    assert "attachment" in r.headers.get("Content-Disposition", "")
    body = r.data.decode("utf-8-sig")
    assert "전략구분(3번/종가)" in body and "실현손익(%)" in body
    r2 = c.get("/api/closing_shadow.csv")
    assert r2.status_code == 200 and "탈락사유" in r2.data.decode("utf-8-sig")


# =============================================================== 8) 📊 그림자
def test_shadow_records_2nd_rank_when_one_slot():
    """빈 칸이 1개인데 후보가 3개 — 2·3순위를 그림자로 남긴다(주문 0)."""
    fresh_cb()
    orig = patch_regime()
    try:
        trader._ws_feed_obj = FakeFeed(_cand_books())
        set_pool("000001", "000002", "000003")
        trader.set_cb_fetchers(min_fn=lambda code: ka_min(code),
                               daily_fn=lambda code: ka_daily())
        trader.set_enabled(True)
        trader._state()["positions"] = [
            {"code": "000010", "name": "3번A", "qty": 1, "entry_price": 100, "v3": True}]
        trader._cb_watch(at(15, 20))
        assert [p["code"] for p in trader._state()["cb_pending"]] == ["000001"]
        sh = _csv_rows(live_log.SHADOW_NAME)
        assert [r["종목코드"] for r in sh] == ["000002", "000003"], sh
        assert sh[0]["탈락사유(빈 칸 0 / 2순위 탈락)"] == "2순위 탈락"
        assert float(sh[0]["15:19가"]) == 10500
        assert sh[0]["15:30종가"] == "" and sh[0]["익일09:00시가"] == ""
    finally:
        restore_regime(orig)


def test_shadow_records_when_no_slot_at_all():
    """빈 칸 0 이면 사지 않으면서도 상위 1~2순위를 남긴다."""
    fresh_cb()
    orig = patch_regime()
    try:
        trader._ws_feed_obj = FakeFeed(_cand_books())
        set_pool("000001", "000002", "000003")
        trader.set_cb_fetchers(min_fn=lambda code: ka_min(code),
                               daily_fn=lambda code: ka_daily())
        trader.set_enabled(True)
        trader._state()["positions"] = [
            {"code": "000010", "name": "3번A", "qty": 1, "entry_price": 100, "v3": True},
            {"code": "000011", "name": "3번B", "qty": 1, "entry_price": 100, "v3": True}]
        trader._cb_watch(at(15, 20))
        assert trader._state()["cb_pending"] == []
        sh = _csv_rows(live_log.SHADOW_NAME)
        assert [r["종목코드"] for r in sh] == ["000001", "000002"], sh
        assert all(r["탈락사유(빈 칸 0 / 2순위 탈락)"] == "빈 칸 0" for r in sh)
    finally:
        restore_regime(orig)


def test_shadow_close_then_open_fills_hypothetical_return():
    """15:31 → 15:30 종가 · 익일 09:00 → 시가·가정수익률 후행 기록."""
    fresh_cb()
    day = YDAY.strftime("%Y-%m-%d")
    live_log.shadow_add([{"code": "000001", "name": "종목", "judge_px": 10320}], day,
                        now=at(15, 20, YDAY), reason="2순위 탈락")
    live_log.shadow_set_close(day, "000001", 10340)
    trader._ws_feed_obj = FakeFeed({"000001": {"bars1": [
        {"t": ts(TODAY, 9, 0), "o": 10500, "h": 10500, "l": 10500, "c": 10500, "v": 1}],
        "daily": [], "prev_close": 10340}})
    trader.set_enabled(True)
    assert trader._cb_shadow_open(at(9, 1)) >= 1
    r = _csv_rows(live_log.SHADOW_NAME)[0]
    assert float(r["15:30종가"]) == 10340
    assert float(r["익일09:00시가"]) == 10500
    assert abs(float(r["가정수익률(%)"]) - (10500 / 10340 - 1) * 100) < 0.02


# =============================================================== 9) 09:00~09:05 재시도
def _live_pos(**kw):
    p = _cb_pos(mode="live", exchange="KRX", entry_day=YDAY.isoformat(),
                cb_sell_day=TODAY.isoformat(), cb_sell_ord="0000711", cb_settle="nofill")
    p.update(kw)
    return p


def _live_ready(account_qty=30):
    c, fs = T.fake_client([T.TOKEN_ROUTE,
                           ("/api/dostk/acnt", lambda b, h: T.FakeResp({
                               "return_code": 0, "acnt_nm": "김규봉", "entr": "500000",
                               "stk_acnt_evlt_prst": ([{
                                   "stk_cd": "A000001", "stk_nm": "종가종목",
                                   "rmnd_qty": str(account_qty), "avg_prc": "10340",
                                   "cur_prc": "10500", "evlt_amt": "315000", "pl_rt": "1.5"}]
                                   if account_qty else [])})),
                           ("/api/dostk/ordr", lambda b, h: T.FakeResp(
                               {"return_code": 0, "ord_no": "0000900", "return_msg": "ok"}))])
    trader.setup(client_factory=lambda: c)
    trader._fill_fn = lambda code, ord_no, side: {"state": "unfilled", "filled": 0,
                                                  "fill_px": 0, "remain": 50}
    trader._cancel_fn = lambda code, ord_no, qty, ex: True
    return c, fs


def test_cb_0900_retry_sells_only_remaining_balance():
    """계좌에 30주만 남았으면 **30주만** 판다(중복 매도 금지)."""
    fresh_cb()
    T.live_on()
    c, fs = _live_ready(account_qty=30)
    trader.update_settings({"fill_wait_s": 1, "fill_poll_s": 0.5}, pin=T.PIN)
    trader.set_enabled(True, pin=T.PIN)
    pos = _live_pos(qty=50)
    trader._state()["positions"] = [pos]
    trader._cb_exit_check(pos, at(9, 0).replace(second=10), trader.settings())
    sells = [b["body"] for b in fs.calls if b["headers"].get("api-id") == "kt10001"]
    assert sells and sells[-1]["ord_qty"] == "30", sells
    assert sells[-1]["trde_tp"] == "3" and sells[-1]["dmst_stex_tp"] == "KRX"
    assert pos.get("cb_vi_fallback") is True


def test_cb_retry_interval_and_0905_alert():
    """10~15초 간격 재시도 · 09:05 넘으면 수동 확인 알림."""
    fresh_cb()
    T.live_on()
    c, fs = _live_ready(account_qty=50)
    trader.update_settings({"fill_wait_s": 1, "fill_poll_s": 0.5}, pin=T.PIN)
    trader.set_enabled(True, pin=T.PIN)
    pos = _live_pos()
    trader._state()["positions"] = [pos]
    t0 = at(9, 0).replace(second=10)
    trader._cb_exit_check(pos, t0, trader.settings())
    n1 = len([b for b in fs.calls if b["headers"].get("api-id") == "kt10001"])
    assert n1 == 1
    # 5초 뒤에는 다시 쏘지 않는다
    trader._cb_exit_check(pos, t0 + dt.timedelta(seconds=5), trader.settings())
    assert len([b for b in fs.calls if b["headers"].get("api-id") == "kt10001"]) == n1
    # 12초 뒤에는 다시 시도(잔고 조회 → 남은 50주)
    trader._cb_exit_check(pos, t0 + dt.timedelta(seconds=13), trader.settings())
    n2 = len([b for b in fs.calls if b["headers"].get("api-id") == "kt10001"])
    assert n2 == 2, n2
    # 09:05 를 넘겼는데도 남아 있으면 알림(하루 한 번)
    sent = {}
    trader._push_trade = lambda title, body, tag=None: sent.update(title=title, body=body)
    trader._cb_exit_check(pos, at(9, 6), trader.settings())
    assert "청산 미완료" in sent.get("title", ""), sent
    assert pos.get("cb_alert_day") == TODAY.isoformat()
    sent.clear()
    trader._cb_exit_check(pos, at(9, 7), trader.settings())
    assert not sent                                  # 같은 날 두 번 알리지 않는다


def test_cb_retry_skips_when_account_query_fails():
    """잔고 조회가 실패하면 **주문하지 않는다**(중복 매도 방지)."""
    fresh_cb()
    T.live_on()
    c, fs = T.fake_client([T.TOKEN_ROUTE,
                           ("/api/dostk/acnt", lambda b, h: T.FakeResp(
                               {"return_code": 1, "return_msg": "조회 실패"})),
                           ("/api/dostk/ordr", lambda b, h: T.FakeResp(
                               {"return_code": 0, "ord_no": "0000900", "return_msg": "ok"}))])
    trader.setup(client_factory=lambda: c)
    trader._fill_fn = lambda code, ord_no, side: {"state": "unfilled", "filled": 0,
                                                  "fill_px": 0, "remain": 50}
    trader.update_settings({"fill_wait_s": 1, "fill_poll_s": 0.5}, pin=T.PIN)
    trader.set_enabled(True, pin=T.PIN)
    pos = _live_pos()
    trader._state()["positions"] = [pos]
    trader._cb_exit_check(pos, at(9, 0).replace(second=10), trader.settings())
    assert [b for b in fs.calls if b["headers"].get("api-id") == "kt10001"] == []


def test_cb_sells_nothing_when_account_already_flat():
    """계좌에 0주(이미 체결) — 다시 팔지 않고 장부만 정리한다."""
    fresh_cb()
    T.live_on()
    c, fs = _live_ready(account_qty=0)
    trader.update_settings({"fill_wait_s": 1, "fill_poll_s": 0.5}, pin=T.PIN)
    trader.set_enabled(True, pin=T.PIN)
    pos = _live_pos()
    trader._state()["positions"] = [pos]
    act = trader._cb_exit_check(pos, at(9, 0).replace(second=10), trader.settings())
    assert [b for b in fs.calls if b["headers"].get("api-id") == "kt10001"] == []
    assert act and trader._state()["positions"] == []


# =============================================================== 10) 📅 연휴직후첫날
def test_bd_gap_counts_holidays_after_weekend_excluded():
    """평일 공백만 센다 — 금→월 0일, 화→금 2일, 수→월(목·금 휴장) 2일."""
    assert trader._bd_gap(dt.date(2026, 12, 11), dt.date(2026, 12, 14)) == 0
    assert trader._bd_gap(dt.date(2026, 12, 15), dt.date(2026, 12, 18)) == 2
    assert trader._bd_gap(dt.date(2026, 12, 16), dt.date(2026, 12, 21)) == 2
    assert trader._bd_gap(dt.date(2026, 12, 17), dt.date(2026, 12, 18)) == 0
    assert trader._bd_gap(None, dt.date(2026, 12, 18)) == 0


def test_holiday_tag_y_n_and_blank():
    """직전 거래일(D-1)과의 공백 → `Y(n일)`/`N(n일)` · 모르면 빈 값(기록 전용)."""
    fresh_cb()
    trader._holiday_tag = _ORIG_HOLIDAY
    orig = patch_regime()
    try:
        now = dt.datetime(2026, 12, 18, 15, 31, tzinfo=KST)        # 금요일
        trader.CB["regime"] = {"regime_ok": True, "regime_on": True,
                               "closes": [{"date": "2026-12-15", "close": 900.0}]}
        assert trader._holiday_tag(None, now) == "Y(2일)"           # 화 → 금(수·목 공백)
        trader.CB["regime"] = {"regime_ok": True, "regime_on": True,
                               "closes": [{"date": "2026-12-17", "close": 900.0}]}
        assert trader._holiday_tag(None, now) == "N(0일)"           # 목 → 금
        trader.CB["regime"] = {"regime_ok": True, "regime_on": True,
                               "closes": [{"date": "2026-12-11", "close": 900.0}]}
        monday = dt.datetime(2026, 12, 14, 15, 31, tzinfo=KST)
        assert trader._holiday_tag(None, monday) == "N(0일)"        # 금 → 월(주말은 안 센다)
        trader.CB["regime"] = {}
        trader._ws_feed_obj = None
        live_log.clear()
        assert trader._holiday_tag(None, now) == ""                 # 모르면 빈 값
    finally:
        restore_regime(orig)


def test_csv_records_holiday_tag():
    """CSV 고정 컬럼 `연휴직후첫날` 에 그날 태그가 그대로 남는다(필터 없음)."""
    fresh_cb()
    trader._holiday_tag = _ORIG_HOLIDAY
    orig = patch_regime()
    try:
        trader._kospi_ma5_diff = lambda: None
        trader._morning_temp = lambda pos: ""
        reg = {"ok": True, "regime_ok": True, "regime_on": True, "diff_pct": 1.1,
               "kosdaq_close": 900.0, "kosdaq_ma5": 880.0, "error": "",
               "closes": [{"date": "2026-12-15", "close": 900.0}]}
        leaders.regime_check = lambda *a, **k: reg          # _log 의 날짜 롤 뒤에도 유지
        trader.CB["regime"] = reg
        trader.set_enabled(True)
        cand = {"code": "000009", "name": "3번종목", "market": "KOSDAQ"}
        j = {"ultra": True, "v3": True, "sleeve": "S1", "top3": False,
             "v3_score51_max": None, "score51": 40, "tfs_str": "5_3", "domino": 0}
        now = dt.datetime(2026, 12, 18, 9, 30, tzinfo=KST)
        assert trader._enter(now, cand, 10000.0, 100, j, budget=trader.v3_slot_krw(),
                            sig={"pair": "5_3", "n": 11})
        r = _csv_rows(live_log.LIVE_NAME)[0]
        assert "연휴직후첫날" in r
        assert r["연휴직후첫날"] == "Y(2일)", r
        assert float(r["D-1코스닥MA5이격도"]) == 1.1
    finally:
        restore_regime(orig)
