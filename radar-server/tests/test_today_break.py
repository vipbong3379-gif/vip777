"""짝선 레이더 — '당일 첫 돌파(밑→위)' 판정 단위 테스트.

사용자 요구: 당일 이미 상위 이평선 위에 있다가 밑으로 빠졌다가 다시 큰 분봉만
올라타는 경우는 포착하지 않고, **당일 시작부터 이평선 아래에 있다가 오늘 처음
아래→위로 뚫은 경우만** 포착한다.

실행:  python3 tests/test_today_break.py      (또는 pytest tests -q)

검증 항목
 a) 전일 ≤ 이평 · 오늘 1~2봉 ≤ 이평 → 3봉 첫 돌파 + 하위 2봉 미돌파 → 포착 O
 b) 오늘 1봉이 이평 위에서 출발(갭) → 2봉 아래로 → 3봉 재돌파 → 제외 X
 c) 오늘 1봉에서 첫 돌파 → 2봉 눌림 → 3봉 재돌파 → (첫 돌파가 1봉) 포착 O, 돌파 시각 1봉
 d) 전일 종가가 이미 이평 위(held) → 제외 X
 e) 하위 짝선이 같은 시간대에 이미 돌파 → 제외 X
 f) analyze() 결과의 포착(matched)은 항상 today_break(첫 돌파)와 일치한다
"""

from __future__ import annotations

import datetime as dt
import os
import sys
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

import engine  # noqa: E402

KST = engine.KST
PREV = dt.date(2026, 12, 9)      # 전일
TODAY = dt.date(2026, 12, 10)    # 당일


def ts(day, hh, mm=0):
    return int(dt.datetime.combine(day, dt.time(hh, mm), tzinfo=KST).timestamp())


class StubWM:
    """day_break_check 전용 가짜 WeightedMA — 봉과 이평선 값을 직접 지정한다."""

    def __init__(self, bars, ma=None):
        self.bars = bars
        self.n = len(bars)
        self.closes = [b["c"] for b in bars]
        self._ma = ma or {}

    def ma(self, n, idx=None):
        if idx is None:
            idx = self.n - 1
        return self._ma.get(idx)


def hbars(prev_close, today):
    """전일 15:00 봉 1개 + 당일 (09,10,11,12시) 봉. today=[(o,c), …]"""
    out = [{"t": ts(PREV, 15), "o": prev_close, "h": prev_close, "l": prev_close,
            "c": prev_close, "v": 1000.0}]
    for i, (o, c) in enumerate(today):
        out.append({"t": ts(TODAY, 9 + i), "o": o, "h": max(o, c) * 1.002,
                    "l": min(o, c) * 0.998, "c": c, "v": 1000.0})
    return out


def lbars(closes, ma_val=200.0, break_hour=11):
    """당일 09:00~12:30 30분봉. closes: {시각: 종가} · ma_val: 이평선 값(전부 동일)"""
    times = [(9, 0), (9, 30), (10, 0), (10, 30), (11, 0), (11, 30), (12, 0), (12, 30)]
    out = []
    for hh, mm in times:
        c = closes.get((hh, mm), 150.0)
        out.append({"t": ts(TODAY, hh, mm), "o": c, "h": c, "l": c, "c": c, "v": 1000.0})
    return out, {i: ma_val for i in range(len(out))}


def check(hbars_list, hma, lbars_list, lma, first_today=1, over=True):
    wm_h = StubWM(hbars_list, hma)
    wm_l = StubWM(lbars_list, lma)
    return engine.day_break_check(
        wm_h, wm_l, 11, 22, first_today, over, None,
        hi_min=60, lo_min=30, low_ts=[b["t"] for b in lbars_list])


def test_first_break_from_below_is_caught():
    """a) 전일·오늘 1~2봉 이평 아래 → 3봉(11:00) 첫 돌파 → 하위 봉 미돌파 → 포착."""
    hi = hbars(100.0, [(99.0, 99.2), (99.3, 99.5), (99.6, 102.0), (102.0, 103.0)])
    ma = {0: 101.0, 1: 101.0, 2: 101.0, 3: 101.0, 4: 101.0}
    lo, lma = lbars({})
    ok, bt, marks, state = check(hi, ma, lo, lma)
    assert ok is True and state == engine.BREAK_FIRST, (ok, state)
    assert bt == engine.hhmm(ts(TODAY, 11)), bt
    assert marks == [engine.hhmm(ts(TODAY, 11)), engine.hhmm(ts(TODAY, 11, 30))], marks
    print("  ✓ (a) 당일 3봉째 처음 아래→위 돌파 + 하위 미돌파 → 포착")


def test_open_above_then_fall_then_rebreak_is_rejected():
    """b) 당일 시작부터 이평 위(갭) → 눌림 → 재돌파 → 제외."""
    hi = hbars(100.0, [(102.0, 102.5), (101.0, 99.0), (99.5, 103.0), (103.0, 103.5)])
    ma = {0: 101.0, 1: 101.0, 2: 101.0, 3: 101.0, 4: 101.0}
    lo, lma = lbars({})
    ok, bt, _marks, state = check(hi, ma, lo, lma)
    assert ok is False and state == engine.BREAK_REBOUND, (ok, state)
    print("  ✓ (b) 당일 이평 위에서 출발 → 빠짐 → 재돌파 → 제외")


def test_intraday_poke_above_then_break_is_rejected():
    """b-2) 1봉 시가는 아래지만 장중 이평 위로 갔다가 종가 아래 → 재돌파 → 제외.

    (봉 시가가 이평선 위 = '위에 있다가 내려온 봉'이므로 첫 돌파로 보지 않는다)
    """
    hi = hbars(100.0, [(100.0, 100.5), (102.0, 99.0), (99.5, 103.0), (103.0, 103.5)])
    ma = {0: 101.0, 1: 101.0, 2: 101.0, 3: 101.0, 4: 101.0}
    lo, lma = lbars({})
    ok, _bt, _m, state = check(hi, ma, lo, lma)
    # 1봉 종가 100.5 ≤ 101 → 아래, 2봉은 시가 102 > 101 → 위에서 내려온 봉 → 제외
    assert ok is False and state == engine.BREAK_REBOUND, (ok, state)
    print("  ✓ (b-2) 장중 이평 위에서 내려온 봉 뒤 재돌파 → 제외")


def test_first_break_then_dip_then_rebreak_stays_caught():
    """c) 1봉에서 첫 돌파 → 2봉 눌림 → 3봉 재돌파 → 첫 돌파(1봉)로 포착."""
    hi = hbars(100.0, [(99.5, 102.0), (102.0, 99.5), (99.5, 103.0), (103.0, 104.0)])
    ma = {0: 101.0, 1: 101.0, 2: 101.0, 3: 101.0, 4: 101.0}
    lo, lma = lbars({})
    ok, bt, _marks, state = check(hi, ma, lo, lma)
    assert ok is True and state == engine.BREAK_FIRST, (ok, state)
    assert bt == engine.hhmm(ts(TODAY, 9)), bt      # 첫 돌파 시각은 09:00 봉
    print("  ✓ (c) 1봉 첫 돌파 뒤 눌렸다 재돌파 → 첫 돌파로 포착 (시각 09:00)")


def test_prev_close_above_ma_is_held():
    """d) 전일 종가가 이미 이평 위 → 당일 첫 돌파가 아니다 → 제외."""
    hi = hbars(102.0, [(102.0, 101.0), (101.0, 100.0), (100.0, 103.0), (103.0, 103.5)])
    ma = {0: 101.0, 1: 101.0, 2: 101.0, 3: 101.0, 4: 101.0}
    lo, lma = lbars({})
    ok, _bt, _m, state = check(hi, ma, lo, lma)
    assert ok is False and state == engine.BREAK_HELD, (ok, state)
    print("  ✓ (d) 전일부터 이평 위(held) → 제외")


def test_lower_pair_already_broken_is_rejected():
    """e) 같은 시간대 하위 봉이 이미 짝선 위 → 제외."""
    hi = hbars(100.0, [(99.0, 99.5), (99.5, 99.8), (99.9, 102.0), (102.0, 103.0)])
    ma = {0: 101.0, 1: 101.0, 2: 101.0, 3: 101.0, 4: 101.0}
    lo, lma = lbars({(11, 30): 250.0})          # 11:30 하위 봉이 짝선(200) 위
    ok, bt, marks, state = check(hi, ma, lo, lma)
    assert ok is False and state == engine.BREAK_NONE, (ok, state)
    assert bt == engine.hhmm(ts(TODAY, 11)) and len(marks) == 2
    print("  ✓ (e) 하위 짝선이 같은 시간대에 이미 돌파 → 제외")


def test_equal_open_at_ma_is_allowed():
    """경계: 당일 첫 봉 시가가 이평선과 같으면(위 아님) 첫 돌파로 인정."""
    hi = hbars(100.0, [(101.0, 102.0), (102.0, 102.5), (102.5, 103.0), (103.0, 103.5)])
    ma = {0: 101.0, 1: 101.0, 2: 101.0, 3: 101.0, 4: 101.0}
    lo, lma = lbars({})
    ok, bt, _m, state = check(hi, ma, lo, lma)
    assert ok is True and state == engine.BREAK_FIRST and bt == engine.hhmm(ts(TODAY, 9))
    print("  ✓ 경계: 시가 = 이평선은 위가 아니다 → 포착")


def test_no_previous_bar_or_below_current():
    """전일 봉이 없거나 현재가 이평 아래면 포착하지 않는다."""
    hi = hbars(100.0, [(99.0, 99.5), (99.5, 99.8), (99.8, 102.0), (102.0, 103.0)])
    ma = {0: 101.0, 1: 101.0, 2: 101.0, 3: 101.0, 4: 101.0}
    lo, lma = lbars({})
    ok, _bt, _m, state = check(hi, ma, lo, lma, first_today=0)
    assert ok is False and state == engine.BREAK_NONE
    ok2, _bt2, _m2, _s2 = check(hi, ma, lo, lma, over=False)
    assert ok2 is False
    print("  ✓ 전일 봉 없음 · 현재 이평 아래 → 포착 없음")


def test_daily_120_and_weekly_use_same_rule():
    """일↔120 · 주↔일도 같은 원칙(전일/전주 아래 → 당일/이번주 첫 돌파)으로 판정."""
    # 일↔120: 상위=일봉(전일 1봉 + 오늘 1봉), 하위=120분봉
    day_hi = [
        {"t": ts(PREV, 9), "o": 100.0, "h": 101.0, "l": 99.0, "c": 100.0, "v": 1000.0},
        {"t": ts(TODAY, 9), "o": 100.5, "h": 104.0, "l": 100.0, "c": 103.0, "v": 3000.0},
    ]
    day_ma = {0: 101.5, 1: 101.5}
    lows, lma = [], {}
    for day, hours in ((PREV, (8, 10, 12, 14)), (TODAY, (8, 10, 12, 14))):
        for hh in hours:
            lows.append({"t": ts(day, hh), "o": 150.0, "h": 150.0, "l": 150.0,
                         "c": 150.0, "v": 1000.0})
    lma = {i: 200.0 for i in range(len(lows))}
    ok, bt, _m, state = engine.day_break_check(
        StubWM(day_hi, day_ma), StubWM(lows, lma), 11, 66, 1, True, None,
        hi_min=24 * 60, lo_min=120, low_ts=[b["t"] for b in lows])
    assert ok is True and state == engine.BREAK_FIRST and bt == engine.hhmm(ts(TODAY, 9)), \
        (ok, state, bt)
    # 오늘 일봉이 이평 위에서 출발(갭)하면 제외
    gap = [dict(day_hi[0]), dict(day_hi[1], o=102.0)]
    ok2, _bt2, _m2, st2 = engine.day_break_check(
        StubWM(gap, day_ma), StubWM(lows, lma), 11, 66, 1, True, None,
        hi_min=24 * 60, lo_min=120, low_ts=[b["t"] for b in lows])
    assert ok2 is False and st2 == engine.BREAK_REBOUND, (ok2, st2)

    # 주↔일: 상위=주봉(전주 1봉 + 이번주), 하위=일봉
    wk = [
        {"t": ts(PREV - dt.timedelta(days=7), 9), "o": 100.0, "h": 101.0, "l": 99.0,
         "c": 100.0, "v": 5000.0},
        {"t": ts(PREV, 9), "o": 100.0, "h": 104.0, "l": 99.0, "c": 103.0, "v": 6000.0},
    ]
    wk_ma = {0: 101.5, 1: 101.5}
    days_low, dma = [], {}
    for d in (PREV - dt.timedelta(days=8), PREV - dt.timedelta(days=7),
              PREV - dt.timedelta(days=3), PREV, TODAY):
        days_low.append({"t": ts(d, 9), "o": 150.0, "h": 150.0, "l": 150.0,
                         "c": 150.0, "v": 1000.0})
    dma = {i: 200.0 for i in range(len(days_low))}
    ok3, bt3, _m3, st3 = engine.day_break_check(
        StubWM(wk, wk_ma), StubWM(days_low, dma), 11, 55, 1, True, None,
        hi_min=7 * 24 * 60, lo_min=24 * 60, low_ts=[b["t"] for b in days_low])
    assert ok3 is True and st3 == engine.BREAK_FIRST, (ok3, st3)
    print("  ✓ 일↔120 · 주↔일 같은 원칙 (전일/전주 아래 → 첫 돌파)")


def _v_set(drift=-0.2, up_rate=0.002, up_from=12):
    """오늘 아침까지 약세(이평 아래) → 정오부터 완만한 상승으로 당일 첫 돌파가 나는 합성 봉.

    상승률은 완만해야 한다. 15↔10(1.5배)·5↔3(5/3배) 짝선은 하위 이평이 2배수 때보다
    짧아서, 급등하면 상위봉이 돌파하는 그 구간에 하위봉도 같이 이평을 넘어버려
    '상위 첫 돌파 + 하위 미돌파'라는 포착 조건 자체가 만들어지지 않는다.
    """
    import test_backtest as tbt

    def tsx(hh, mm=0):
        return int(dt.datetime.combine(tbt.TARGET, dt.time(hh, mm), tzinfo=KST).timestamp())

    out = {}
    for tic, seed in (("5", 1), ("10", 2), ("15", 3), ("30", 4), ("60", 5)):
        base = tbt.make_bars(int(tic), tbt.MIN_DAYS[:-1], start_price=20000.0,
                             drift=drift, seed=seed)
        bars = list(base)
        p = base[-1]["c"]
        t = tsx(8)
        while t < tsx(20):
            d = dt.datetime.fromtimestamp(t, KST)
            rate = -0.003 if d.hour < up_from else (
                up_rate if (d.hour < 15 or (d.hour == 15 and d.minute <= 30)) else 0.0)
            o = p
            c = o * (1 + rate)
            bars.append({"t": t, "o": round(o, 1), "h": round(max(o, c) * 1.002, 1),
                         "l": round(min(o, c) * 0.998, 1), "c": round(c, 1), "v": 5000.0})
            p = c
            t += int(tic) * 60
        out[tic] = bars
    return out


def test_analyze_matched_always_first_break():
    """f) analyze() 경로에서도 포착(matched)은 항상 당일 첫 돌파와 일치한다.

    아침까지 이평 아래 → 오늘 상승으로 처음 돌파하는 합성 봉에서
      · 포착은 모두 break_state='first'
      · 위→아래(rebound)·전일부터 위(held) 행은 포착되지 않는다
    """
    import test_backtest as tbt

    ct = int(dt.datetime.combine(tbt.TARGET, dt.time(15, 30), tzinfo=KST).timestamp())
    synth = _v_set()
    daily = [b for b in tbt.daily_set() if engine._day(b["t"]) < tbt.TARGET]
    sliced = {
        "60m": [b for b in synth["60"] if b["t"] <= ct],
        "30m": [b for b in synth["30"] if b["t"] <= ct],
        "15m": [b for b in synth["15"] if b["t"] <= ct],
        "10m": [b for b in synth["10"] if b["t"] <= ct],
        "5m": [b for b in synth["5"] if b["t"] <= ct],
        "1d": daily,
    }
    res = engine._run_plan({}, sliced, 0, False, mode="kiwoom")
    states = Counter()
    n_hits = 0
    for key, _lab, _hm, _lm in engine.TF_SPECS:
        d = res.get(key) or {}
        for r in d.get("rows") or []:
            if not r.get("supported"):
                continue
            states[r.get("break_state")] += 1
            if r.get("matched"):
                n_hits += 1
                assert r.get("today_break") is True, (key, r)
                assert r.get("break_state") == engine.BREAK_FIRST, (key, r)
        hits = d.get("hits") or []
        assert all(h.get("today_break") for h in hits), key
        assert hits == [r for r in d.get("rows") or [] if r.get("matched")], key
    assert states[engine.BREAK_FIRST] >= 1, states      # 당일 첫 돌파 경로를 탄다
    assert states[engine.BREAK_REBOUND] >= 1, states    # 위→아래 재돌파도 걸러진다
    assert n_hits >= 1
    print(f"  ✓ analyze(): 포착 {n_hits}쌍 모두 당일 첫 돌파 · 상태 분포 {dict(states)}")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"당일 첫 돌파 판정 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
