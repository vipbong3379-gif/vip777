"""10분봉 묶음(engine._bucket10 · aggregate10) — 통합차트 애프터장 격자 회귀 테스트.

2026-12-12 에코프로 12/07 차트(15:45 봉)와 엔진이 어긋난 것을 계기로,
`15:25 이후를 전부 15:20 한 봉으로 몰던` 옛 규칙을 시계 기준 10분 격자로 고쳤다.

검증 항목
 1) 정규장은 09:00·09:10 … 15:20 격자 (15:20~15:30 단일가까지 한 봉)
 2) 애프터장 15:30부터는 15:40·15:50 … 19:50 으로 정각 10분씩 나뉜다 (15:40~15:59 분리)
 3) 프리마켓 08:00~ 도 시계 기준 10분
 4) 5분봉 → 10분봉 집계가 같은 격자로 OHLC·거래량을 합치는가

실행:  python3 tests/test_bucket10.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import engine  # noqa: E402

KST = engine.KST
DAY = dt.date(2026, 12, 7)


def ts(hh, mm=0, ss=0):
    return int(dt.datetime(DAY.year, DAY.month, DAY.day, hh, mm, ss, tzinfo=KST).timestamp())


def hm(epoch):
    return dt.datetime.fromtimestamp(epoch, KST).strftime("%H:%M")


def test_regular_session_grid():
    assert hm(engine._bucket10(ts(9, 0))) == "09:00"
    assert hm(engine._bucket10(ts(9, 5))) == "09:00"
    assert hm(engine._bucket10(ts(9, 58))) == "09:50"
    assert hm(engine._bucket10(ts(13, 27))) == "13:20"
    assert hm(engine._bucket10(ts(15, 20))) == "15:20"
    # 15:20~15:30 단일가 체결은 정규장 마지막 10분봉에 붙는다
    assert hm(engine._bucket10(ts(15, 25))) == "15:20"
    assert hm(engine._bucket10(ts(15, 29, 59))) == "15:20"


def test_after_hours_10min_bars():
    """15:30 이후가 15:20 한 봉으로 몰리지 않고 10분마다 따로 서는가 (에코프로 15:45 회귀)."""
    assert hm(engine._bucket10(ts(15, 30))) == "15:30"
    assert hm(engine._bucket10(ts(15, 34))) == "15:30"
    assert hm(engine._bucket10(ts(15, 35))) == "15:30"
    assert hm(engine._bucket10(ts(15, 40))) == "15:40"
    assert hm(engine._bucket10(ts(15, 45))) == "15:40"      # 실제 차트의 15:45 봉이 속한 자리
    assert hm(engine._bucket10(ts(15, 59))) == "15:50"
    assert hm(engine._bucket10(ts(18, 3))) == "18:00"
    assert hm(engine._bucket10(ts(19, 55))) == "19:50"
    assert hm(engine._bucket10(ts(19, 59, 50))) == "19:50"


def test_premarket_grid():
    assert hm(engine._bucket10(ts(8, 0))) == "08:00"
    assert hm(engine._bucket10(ts(8, 7))) == "08:00"
    assert hm(engine._bucket10(ts(8, 59))) == "08:50"


def test_aggregate10_after_hours():
    """5분봉 15:15~15:55 → 10분봉 15:10 · 15:20 · 15:30 · 15:40 · 15:50 (5개)."""
    bars = []
    for i, mm in enumerate(range(15, 60, 5)):
        bars.append({"t": ts(15, mm), "o": 100 + i, "h": 110 + i, "l": 90 + i,
                     "c": 105 + i, "v": 10 + i})
    out = engine.aggregate10(bars)
    assert [hm(b["t"]) for b in out] == ["15:10", "15:20", "15:30", "15:40", "15:50"]
    # 15:40 봉 = 15:40 + 15:45 두 5분봉
    last2 = out[-2]
    assert last2["o"] == 100 + 5 and last2["c"] == 105 + 6
    assert last2["h"] == 110 + 6 and last2["l"] == 90 + 5
    assert last2["v"] == (10 + 5) + (10 + 6)
    # 15:20 봉은 15:20 + 15:25 (단일가 포함) — 15:30 봉과 분리
    assert {hm(b["t"]) for b in out} >= {"15:20", "15:30"}


if __name__ == "__main__":
    funcs = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in funcs:
        fn()
        print("ok", fn.__name__)
    print(f"\n{len(funcs)} passed")
