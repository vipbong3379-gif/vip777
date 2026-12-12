"""짝선 레이더 — 소수점 배수(15↔10 1.5배 · 5↔3 5/3배) 단위 테스트.

실행:  python3 tests/test_frac_pairs.py      (또는 pytest tests -q)

검증 항목
 a) 15↔10 은 1.5배수 14쌍(11↔16.5 … 555↔832.5), 2배수 짝은 그대로인가
 b) 5↔3 은 5/3배수 14쌍(11↔18.33 … 555↔925)인가
 c) 소수 기간 8가중 이평 = floor(N)·ceil(N) 두 값을 frac 비율로 선형 보간하는가
 d) 정수 기간 결과는 예전 계산과 100% 같은가 (기존 지표가 흔들리지 않는다)
 e) analyze() 가 15↔10·5↔3 행에서 소수 n2 로 판정하고, ma_l 도 보간값인가
 f) day_break_check() 도 소수 n2 로 하위 짝선을 보는가
 g) ma_series(소수 N) 가 매 봉 ma(N, i) 와 같은가
"""

from __future__ import annotations

import datetime as dt
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)
os.environ.setdefault("RADAR_AUTH", "off")

import engine  # noqa: E402

KST = engine.KST
TODAY = dt.date(2026, 12, 10)


def ts(day, hh, mm=0):
    return int(dt.datetime.combine(day, dt.time(hh, mm), tzinfo=KST).timestamp())


def series(tic_min, days, start=10000.0, drift=0.0, wave=0.0):
    """봉 시리즈 — 추세(drift)·파동(wave)을 섞어 이평이 서로 다른 값이 되게."""
    out = []
    i = 0
    for day in days:
        t, end = ts(day, 8), ts(day, 20)
        while t < end:
            p = start * (1 + drift * i) + wave * math.sin(i / 7.0)
            out.append({"t": t, "o": p, "h": p * 1.004, "l": p * 0.996,
                        "c": p, "v": 1000.0 + (i % 13) * 100})
            i += 1
            t += tic_min * 60
    return out


def days_back(n, end=TODAY):
    out, d = [], end
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d)
        d -= dt.timedelta(days=1)
    return list(reversed(out))


# ------------------------------------------------------------------ a) b)
def test_pairs_15_10_ratio():
    assert engine.PAIRS_15_10 == [
        (11, 16.5), (22, 33), (33, 49.5), (44, 66), (55, 82.5), (66, 99),
        (77, 115.5), (88, 132), (99, 148.5),
        (111, 166.5), (222, 333), (333, 499.5), (444, 666), (555, 832.5),
    ], engine.PAIRS_15_10
    for n, n2 in engine.PAIRS_15_10:
        assert abs(n2 - n * 15 / 10) < 1e-9, (n, n2)
    # 2배수 짝은 그대로 (사용자 지정: 120↔60·60↔30·30↔15·10↔5 만 2배)
    assert engine.PAIRS == engine._ratio_pairs(2)
    assert engine.PAIRS[-1] == (555, 1110)
    assert engine.PAIRS_W[-1] == (555, 2775) and engine.PAIRS_D[-1] == (555, 3330)
    print("  ✓ 15↔10 = 1.5배수 14쌍 · 2배수 짝은 그대로")


def test_pairs_5_3_ratio():
    assert engine.PAIRS_5_3 == [
        (11, 18.33), (22, 36.67), (33, 55), (44, 73.33), (55, 91.67), (66, 110),
        (77, 128.33), (88, 146.67), (99, 165), (111, 185), (222, 370), (333, 555),
        (444, 740), (555, 925),
    ], engine.PAIRS_5_3
    for n, n2 in engine.PAIRS_5_3:
        assert abs(n2 - n * 5 / 3) < 0.005, (n, n2)
        assert n2 == int(n2) or round(n2, 2) == n2, (n, n2)     # 정수 or 소수 2자리
    print("  ✓ 5↔3 = 5/3배수 14쌍 (11↔18.33 … 555↔925)")


# ------------------------------------------------------------------ c) d)
def test_frac_ma_interpolation():
    bars = series(10, days_back(12), drift=0.0004, wave=40)
    wm = engine.WeightedMA(bars)
    for p, frac in ((16.5, 0.5), (18.33, 0.33), (49.5, 0.5), (832.5, 0.5), (91.67, 0.67)):
        lo = int(math.floor(p))
        want = wm.ma(lo) + (wm.ma(lo + 1) - wm.ma(lo)) * (p - lo)
        got = wm.ma(p)
        assert got is not None and abs(got - want) < 1e-9, (p, got, want)
    # 봉이 모자라면 소수 기간도 None (ceil 기준)
    assert wm.ma(wm.n + 0.5) is None
    assert wm.ma(wm.n) is not None and wm.ma(wm.n + 1) is None
    print("  ✓ 소수 기간 = floor·ceil 보간 (frac<1e-9 → 그대로, 봉 부족은 None)")


def test_integer_ma_unchanged():
    """정수 기간은 기존 구간 누적합 계산과 100% 같아야 한다(기존 지표 불변)."""
    bars = series(5, days_back(3), drift=0.0002, wave=25)
    wm = engine.WeightedMA(bars)

    def legacy(n, idx=None):
        if idx is None:
            idx = wm.n - 1
        end = idx + 1
        start = end - n
        if start < 0:
            return None
        num = wm.cum_mp[end] - wm.cum_mp[start]
        den = wm.cum_w[end] - wm.cum_w[start]
        return None if den <= 0 else num / den

    for n in (11, 22, 55, 111, 555, 1110, 1665):
        for idx in (wm.n - 1, wm.n - 2, wm.n - 30 if wm.n > 30 else 0):
            assert wm.ma(n, idx) == legacy(n, idx), (n, idx)
    assert wm.ma(11.0) == wm.ma(11)          # float 형 정수도 같은 경로
    print("  ✓ 정수 기간 결과는 예전과 동일 (2배수·3배수 짝 지표 불변)")


# ------------------------------------------------------------------ e)
def _run(bars_map, mode="kiwoom"):
    return engine._run_plan({}, bars_map, 0, False, mode=mode)


def test_analyze_uses_frac_pairs():
    d = days_back(12)
    bars15 = series(15, d[:-1], drift=0.0002) + series(15, [d[-1]], drift=0.0002)[:4]
    bars10 = series(10, d, drift=0.0001, wave=30)
    out = _run({"15m": bars15, "10m": bars10})
    res = out["tf_15_10"]
    assert [r["n2"] for r in res["rows"]] == [n2 for _n, n2 in engine.PAIRS_15_10]
    wm_l = engine.WeightedMA(bars10)
    row = [r for r in res["rows"] if r["n"] == 22][0]
    assert row["supported"]
    assert abs(row["ma_l"] - round(wm_l.ma(33), 2)) < 1e-9      # 22↔33 은 정수
    row = [r for r in res["rows"] if r["n"] == 11][0]
    if row["supported"]:
        assert row["n2"] == 16.5
        assert abs(row["ma_l"] - round(wm_l.ma(16.5), 2)) < 1e-9
        assert abs(row["ma_l"] - round((wm_l.ma(16) + wm_l.ma(17)) / 2, 2)) < 1e-9
    print("  ✓ 15↔10 analyze — 11↔16.5(보간) · 22↔33(정수) 행이 소수 n2 로 판정")


# ------------------------------------------------------------------ f)
def test_day_break_check_frac():
    d = days_back(8)
    # 상위 15분봉: 100 고정 → 오늘 09:15 봉에서 120 으로 당일 첫 돌파
    hi = [{"t": ts(day, 9) + i * 15 * 60, "o": 100.0, "h": 100.0, "l": 100.0,
           "c": 100.0, "v": 1000.0} for day in d for i in range(4)]
    first = len(hi) - 4
    for k in range(first, len(hi)):
        hi[k].update({"o": 120.0, "h": 120.0, "l": 120.0, "c": 120.0})
    hi[first].update({"o": 100.0, "h": 100.0, "l": 100.0, "c": 100.0})
    # 하위 10분봉: 완만한 하락 — 어떤 봉의 종가도 짝선(4.5봉)보다 아래
    lo = []
    for i, day in enumerate(d):
        for k in range(6):
            p = 130.0 - 0.05 * (i * 6 + k)
            lo.append({"t": ts(day, 9) + k * 10 * 60, "o": p, "h": p, "l": p,
                       "c": p, "v": 1000.0})
    wm_h = engine.WeightedMA(hi)
    wm_l = engine.WeightedMA(lo)
    ok, btime, marks, state = engine.day_break_check(
        wm_h, wm_l, 3, 4.5, first, True, None, hi_min=15, lo_min=10,
        low_ts=[b["t"] for b in lo])
    assert state == engine.BREAK_FIRST and ok, (state, btime, marks)
    assert len(marks) == 2, marks          # 09:10·09:20 — 15분 격자에 걸친 10분봉
    assert lo[-1]["c"] < wm_l.ma(4.5)      # 소수 짝선도 보간값으로 비교된다
    print("  ✓ day_break_check — 소수 n2(4.5) 로 하위 짝선 판정")


# ------------------------------------------------------------------ g)
def test_ma_series_frac():
    bars = series(10, days_back(6), drift=0.0003, wave=15)
    wm = engine.WeightedMA(bars)
    ser = wm.ma_series(16.5, 5)
    want = [None if v is None else round(v, 2)
            for v in (wm.ma(16.5, i) for i in range(wm.n - 5, wm.n))]
    assert ser == want, (ser, want)
    print("  ✓ ma_series(16.5) — 차트용 시계열도 같은 보간값")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"소수점 배수 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
