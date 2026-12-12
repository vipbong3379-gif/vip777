"""짝선 레이더 — 초단타 타임프레임(5↔3 · 3↔1) 단위 테스트.

실행:  python3 tests/test_short_tf.py      (또는 pytest tests -q)

검증 항목
 a) TF_SPECS 에 9개 타임프레임이 순서대로 있고 5↔3(5·3분)·3↔1(3·1분)이 붙었는가
 b) 5↔3 은 5/3배수 PAIRS_5_3(14쌍), 3↔1 은 3배수 PAIRS_3_1(14쌍)인가
 c) 1분봉 -> 3분봉 집계(aggregate3)가 3분 격자·OHLC 를 맞게 만드는가
 d) 5↔3 판정 — 상위 5분봉이 당일 처음 아래→위 돌파 + 하위 3분봉 짝선 미돌파면 포착
 e) 3↔1 판정 — 3분봉 ↔ 1분봉도 같은 규칙으로 포착
 f) 1분봉이 없으면(야후 폴백·과거 날짜) 크래시 없이 그 타임프레임만 빠지는가
 g) 분봉 캐시가 '짧게 받은 파일'을 더 긴 요청(먼 날짜)에 재사용하지 않는가
"""

from __future__ import annotations

import datetime as dt
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

import engine  # noqa: E402

KST = engine.KST
TODAY = dt.date(2026, 12, 10)


def ts(day, hh, mm=0):
    return int(dt.datetime.combine(day, dt.time(hh, mm), tzinfo=KST).timestamp())


def days_back(n, end=TODAY):
    out = []
    d = end
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d)
        d -= dt.timedelta(days=1)
    return list(reversed(out))


def flat_series(tic_min, days, price, rally_bars=0, rally_to=None):
    """08:00~20:00 봉을 만들고, 마지막 rally_bars 개는 rally_to 로 올린다."""
    out = []
    for di, day in enumerate(days):
        t, end = ts(day, 8), ts(day, 20)
        buf = []
        p = price
        while t < end:
            buf.append({"t": t, "o": p, "h": p, "l": p, "c": p, "v": 1000.0})
            t += tic_min * 60
        if rally_bars and di == len(days) - 1 and rally_to:
            step = (rally_to - price) / max(1, rally_bars)
            for k, b in enumerate(buf[-rally_bars:]):
                c = price + step * (k + 1)
                b.update({"o": b["c"], "c": c, "h": max(b["o"], c), "l": min(b["o"], c)})
        out.extend(buf)
    return out


def declining_series(tic_min, days, start, end_price):
    """위에서 아래로 완만히 내려가는 봉 — 하위 짝선(MA) 보다 종가가 아래로 유지된다."""
    out = []
    n_total = 0
    for day in days:
        t, end = ts(day, 8), ts(day, 20)
        while t < end:
            n_total += 1
            t += tic_min * 60
    step = (start - end_price) / max(1, n_total - 1)
    i = 0
    for day in days:
        t, end = ts(day, 8), ts(day, 20)
        while t < end:
            p = start - step * i
            out.append({"t": t, "o": p, "h": p, "l": p, "c": p, "v": 1000.0})
            i += 1
            t += tic_min * 60
    return out


# ------------------------------------------------------------------ a) b)
def test_tf_specs_include_short_tf():
    keys = [k for k, _l, _h, _lo in engine.TF_SPECS]
    labs = [l for _k, l, _h, _lo in engine.TF_SPECS]
    assert len(engine.TF_SPECS) == 9, keys
    assert labs == ["w_d", "d_120", "120_60", "60_30", "30_15", "15_10", "10_5",
                    "5_3", "3_1"], labs
    assert engine.TF_SPECS[-2][2:] == (5, 3)
    assert engine.TF_SPECS[-1][2:] == (3, 1)
    assert engine.TF_LABELS["tf_5_3"] == "5_3" and engine.TF_LABELS["tf_3_1"] == "3_1"
    print("  ✓ TF_SPECS 9개 (5↔3 · 3↔1 이 맨 끝)")


def test_pairs_5_3_and_pairs_3_1():
    # 2배수 짝(120↔60 · 60↔30 · 30↔15 · 10↔5)은 그대로
    assert engine.PAIRS == [(11, 22), (22, 44), (33, 66), (44, 88), (55, 110),
                            (66, 132), (77, 154), (88, 176), (99, 198), (111, 222),
                            (222, 444), (333, 666), (444, 888), (555, 1110)]
    # 5↔3 은 5/3배수 14쌍 — 55·110·165 처럼 떨어지는 자리는 정수, 나머지는 소수 2자리
    assert len(engine.PAIRS_5_3) == 14, engine.PAIRS_5_3
    assert engine.PAIRS_5_3 == [
        (11, 18.33), (22, 36.67), (33, 55), (44, 73.33), (55, 91.67), (66, 110),
        (77, 128.33), (88, 146.67), (99, 165), (111, 185), (222, 370), (333, 555),
        (444, 740), (555, 925)], engine.PAIRS_5_3
    assert [n for n, _ in engine.PAIRS_5_3] == [n for n, _ in engine.PAIRS]
    # 3↔1 은 정수 3배수 14쌍
    assert len(engine.PAIRS_3_1) == 14, engine.PAIRS_3_1
    for n, n2 in engine.PAIRS_3_1:
        assert n2 == 3 * n, (n, n2)
    assert engine.PAIRS_3_1[0] == (11, 33)
    assert engine.PAIRS_3_1[-1] == (555, 1665)
    assert [n for n, _ in engine.PAIRS_3_1] == [n for n, _ in engine.PAIRS]
    # 1분봉 짝선 1,665봉 + 당일 720봉을 받으려면 1분봉 3페이지(2,700봉)가 필요
    tics = dict(engine.KC_TICS)
    assert tics.get("3") == 2 and tics.get("1") == 3, tics
    # 타임프레임 라벨/분봉 길이로도 같은 14쌍을 찾는다
    assert engine.pairs_for_tf("5_3") is engine.PAIRS_5_3
    assert engine.pairs_for_tf("15_10") is engine.PAIRS_15_10
    assert engine.pairs_for_tf("", 5, 3) is engine.PAIRS_5_3
    assert engine.pairs_for_tf("", 60, 30) is engine.PAIRS
    print("  ✓ 5↔3 = 5/3배수 PAIRS_5_3 · 3↔1 = 3배수 PAIRS_3_1 (14쌍)")


# ------------------------------------------------------------------ c)
def test_aggregate3_grid():
    bars1 = flat_series(1, days_back(1), 10000.0)
    bars3 = engine.aggregate3(bars1)
    assert len(bars3) == len(bars1) // 3, (len(bars1), len(bars3))
    for b in bars3:
        m = dt.datetime.fromtimestamp(b["t"], KST)
        assert m.minute % 3 == 0 and m.second == 0, m
    first = dt.datetime.fromtimestamp(bars3[0]["t"], KST)
    assert (first.hour, first.minute) == (8, 0), first

    # OHLC 합치기 — 09:00·09:01·09:02 세 봉을 하나로
    t0 = ts(TODAY, 9)
    one = [{"t": t0, "o": 100, "h": 105, "l": 99, "c": 103, "v": 10.0},
           {"t": t0 + 60, "o": 103, "h": 110, "l": 102, "c": 108, "v": 20.0},
           {"t": t0 + 120, "o": 108, "h": 109, "l": 95, "c": 97, "v": 30.0},
           {"t": t0 + 180, "o": 97, "h": 101, "l": 96, "c": 100, "v": 40.0}]
    three = engine.aggregate3(one)
    assert len(three) == 2
    assert three[0] == {"t": t0, "o": 100, "h": 110, "l": 95, "c": 97, "v": 60.0}, three[0]
    assert three[1] == {"t": t0 + 180, "o": 97, "h": 101, "l": 96, "c": 100, "v": 40.0}
    print("  ✓ 1분봉 -> 3분봉 집계 (3분 격자·OHLC·거래량)")


# ------------------------------------------------------------------ d) e)
def _plan(bars):
    return engine._run_plan({}, bars, 0, False, mode="kiwoom")


def test_judge_5_3():
    d = days_back(6)
    bars5 = flat_series(5, d[:-1], 10000.0) + flat_series(5, [d[-1]], 10000.0,
                                                         rally_bars=4, rally_to=11200.0)
    bars3 = declining_series(3, d, 10000.0, 9000.0)
    out = _plan({"5m": bars5, "3m": bars3})
    assert "tf_5_3" in out and out["tf_5_3"]["tf"] == "5_3"
    res = out["tf_5_3"]
    assert (res["hi_min"], res["lo_min"]) == (5, 3)
    assert len(res["rows"]) == 14 and res["rows"][-1]["n2"] == 925
    hit = [r for r in res["rows"] if r.get("matched")]
    assert hit, [(r["n"], r["over"], r["under"], r["break_state"]) for r in res["rows"][:3]]
    assert all(r["today_break"] and abs(r["n2"] - round(r["n"] * 5 / 3, 2)) < 1e-9 for r in hit)
    print("  ✓ 5↔3 — 상위 5분봉 당일 첫 돌파 + 하위 3분봉 짝선 미돌파면 포착")


def test_judge_3_1():
    d = days_back(6)
    bars3 = flat_series(3, d[:-1], 10000.0) + flat_series(3, [d[-1]], 10000.0,
                                                         rally_bars=3, rally_to=11200.0)
    bars1 = declining_series(1, d, 10000.0, 9000.0)
    out = _plan({"3m": bars3, "1m": bars1})
    assert "tf_3_1" in out and out["tf_3_1"]["tf"] == "3_1"
    res = out["tf_3_1"]
    assert (res["hi_min"], res["lo_min"]) == (3, 1)
    assert len(res["rows"]) == 14 and res["rows"][-1]["n2"] == 1665
    assert all(r["n2"] == 3 * r["n"] for r in res["rows"])
    hit = [r for r in res["rows"] if r.get("matched")]
    assert hit, [(r["n"], r["over"], r["under"], r["break_state"]) for r in res["rows"][:3]]
    print("  ✓ 3↔1 — 3분봉 ↔ 1분봉도 같은 첫 돌파 규칙으로 포착")


# ------------------------------------------------------------------ f)
def test_no_1m_no_crash():
    d = days_back(6)
    bars5 = flat_series(5, d, 10000.0)
    bars3 = flat_series(3, d, 10000.0)
    out = _plan({"5m": bars5, "3m": bars3})       # 1분봉 없음
    assert "tf_5_3" in out                         # 5↔3 은 3분봉만 있으면 된다
    assert "tf_3_1" not in out                     # 3↔1 은 1분봉이 없어 빠진다 (크래시 없음)
    # 야후 경로(1분봉 7일 제한)에서도 1분봉이 없으면 조용히 빠진다
    out2 = engine._run_plan({}, {"5m": bars5, "3m": bars3}, 0, False, mode="yahoo")
    assert "tf_5_3" in out2 and "tf_3_1" not in out2
    print("  ✓ 1분봉이 없으면 3↔1 만 빠지고 나머지는 정상 (크래시 없음)")


# ------------------------------------------------------------------ g)
def test_cache_pages_guard(tmpdir=None):
    import json
    import tempfile
    d = tempfile.mkdtemp()
    old = os.environ.get("DATA_DIR")
    try:
        os.environ["DATA_DIR"] = d
        bars = [{"t": ts(TODAY, 9) + i * 60, "o": 100, "h": 101, "l": 99,
                 "c": 100, "v": 10.0} for i in range(900)]
        engine._kc_cache_put("005930", "1", "005930_AL", bars, pages=1)
        # 1페이지짜리 캐시는 3페이지를 요구하는 요청(먼 날짜 백테스트)에 쓰이면 안 된다
        assert engine._kc_cache_get("005930", "1", ttl=600, min_pages=3) is None
        got = engine._kc_cache_get("005930", "1", ttl=600, min_pages=1)
        assert got and len(got[0]) == 900
        # 5페이지를 받아 둔 캐시는 3페이지 요청에 재사용된다
        engine._kc_cache_put("005930", "1", "005930_AL", bars, pages=5)
        assert engine._kc_cache_get("005930", "1", ttl=600, min_pages=3) is not None
        # 예전 형식(pages 없음)은 새 요청에 쓰지 않는다
        p = os.path.join(d, "kcache", "005930_1.json")
        with open(p, "w", encoding="utf-8") as f:
            json.dump({"code": "005930_AL", "bars": [[b["t"], b["o"], b["h"], b["l"],
                                                      b["c"], b["v"]] for b in bars]}, f)
        assert engine._kc_cache_get("005930", "1", ttl=600, min_pages=1) is None
    finally:
        if old is None:
            os.environ.pop("DATA_DIR", None)
        else:
            os.environ["DATA_DIR"] = old
    print("  ✓ 분봉 캐시 — 받은 페이지 수보다 긴 요청에는 재사용하지 않는다")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"초단타 타임프레임 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
