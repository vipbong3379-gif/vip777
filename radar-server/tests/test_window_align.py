"""🕰️ 5↔3·10↔5 판정의 **시간창 정렬** — 2026-12-15 한진칼 09:07 매수 사고 회귀 테스트.

무엇이 문제였나
  실전은 두 프레임을 각각 '완성봉'으로 자른 뒤 **각자의 마지막 봉**을 비교했다.
  그런데 5분봉과 3분봉은 마감 시각이 다르다(5분봉 09:05·09:10…, 3분봉 09:03·09:06·09:09…).
  그래서 5분봉 09:05(09:05~09:10)를 볼 때 3분봉은 09:06(09:06~09:09)·09:09(09:09~09:12)가
  그 창에 들어가는데, 09:10 시점에 마지막 완성 3분봉은 09:06 하나뿐이고 09:09 는 아직
  진행 중이다. 한진칼은 그 상태에서 **5분봉 09:05(종가 178,000원 · 111선 177,687원 위)** 와
  **창이 다른 3분봉 09:03(종가 176,500원 · 185선 아래)** 을 비교해 `5↔3 · n=111` 포착이 떴다.
  실제 같은 창의 3분봉 09:06 은 178,200원으로 이미 185선(177,601원) 위였다.

  백테스트(`ultra_bt.day_triggers`)는 상위 봉의 창 안에 있는 **모든** 하위 봉을 보고 판정한다.
  그래서 같은 자리에서 매수하지 않는다 — 실전만 먼저 사는 이 차이를 `engine.window_ready`
  로 없앴다(창 안의 하위 봉이 하나라도 마감 전이면 그 짝은 보류).

검증 항목
 1) `window_ready` — 5↔3·10↔5 창 마감 판정(마감 전 False, 다 닫히면 True, 빈 봉 허용)
 2) 사고 재현 — 창이 다른 두 봉을 그대로 `analyze` 하면 n=111 포착이 **생긴다**(=버그)
 3) 수정 후 — 같은 자료에서 `Feed.judge` 는 5↔3 포착 0 (매수 안 함)
 4) 창이 다 닫힌 09:12 에는 정상 모양(09:09 한 봉만 튄 경우)이 **포착된다**(신호를 잃지 않는다)
 5) 10↔5 도 5분봉 한 쌍이 다 마감된 뒤에만 판정한다
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-window-"))

import engine  # noqa: E402
import ws_feed  # noqa: E402

KST = engine.KST
TODAY = dt.datetime.now(KST).replace(hour=0, minute=0, second=0, microsecond=0)


def _ts(day, hh, mm=0, ss=0):
    return int(day.replace(hour=hh, minute=mm, second=ss).timestamp())


# --------------------------------------------------------------------- 자료 만들기
def build_1m(days=10, top=10500.0, bottom=10000.0, spike_minutes=(9,)):
    """완만한 하락 10일(09:00~15:30) + 오늘 09:xx 에만 튀는 1분봉.

    `spike_minutes` 는 오늘 09시의 어느 분을 10,150 으로 올릴지다.
      (9,)        → 09:09 한 봉만 튐 — 5분봉 09:05 종가만 위, 3분봉 09:06·09:09 종가는 아래
      (7, 8, 9)   → 09:07~09:09 튐(한진칼 모양) — 3분봉 09:06 종가도 위
    """
    out = []
    total = days * 390
    step = (top - bottom) / max(1, total - 1)
    p = top
    for d in range(days):
        day = TODAY - dt.timedelta(days=days - 1 - d)
        for i in range(390):
            t = _ts(day, 9 + (i // 60), i % 60)
            if d != days - 1:
                p -= step
                out.append({"t": t, "o": p + step / 2, "h": p + step,
                            "l": p - step / 2, "c": p, "v": 1000})
                continue
            px = 10150.0 if i in tuple(spike_minutes) else 10000.0
            out.append({"t": t, "o": 10000.0, "h": px, "l": 10000.0, "c": px, "v": 1000})
    return out


def build_feed(code="180640", spike_minutes=(9,)):
    """프리로드와 같은 상태 — 1·3·5·15·60분봉을 심고 10·30분봉을 집계한다."""
    bars = build_1m(spike_minutes=spike_minutes)
    f = ws_feed.Feed()
    f.seed(code, "1", bars)
    today0 = ws_feed.day_start(bars[-1]["t"])
    prev = [b for b in bars if b["t"] < today0]
    for tf in (3, 5, 15, 60):
        f.seed(code, str(tf), ws_feed.resample(prev, tf))
    f.derive(code)
    with f._lock:
        b = f._books[code]
        b.price = 10150.0
        b.chg = 0.5
        b.tv_eok = 12.5
        b.daily = [{"t": int((TODAY - dt.timedelta(days=i)).timestamp()), "o": 0, "h": 0,
                    "l": 0, "c": 10500 - 5 * i, "v": 1} for i in range(79, 0, -1)]
        b.daily_align = engine.daily_align(b.daily)["daily_align"]
    return f


class _Clock:
    """`ws_feed.time`·`engine.time` 을 고정 시각으로 — judge 의 now_ts 를 정확히 맞춘다."""

    def __init__(self, now):
        self.now = int(now)

    def __enter__(self):
        import time as _t
        real = _t
        state = self

        class Shim:
            def time(self):
                return float(state.now)

            def __getattr__(self, k):
                return getattr(real, k)

        self._old = (ws_feed.time, engine.time)
        ws_feed.time = engine.time = Shim()
        return self

    def __exit__(self, *a):
        ws_feed.time, engine.time = self._old


def _bars(f, code, tf):
    with f._lock:
        return f._books[code].series[tf].rows()


def _refresh(f, code, now):
    with f._lock:                                  # judge 가 하는 것과 같은 '오늘 봉 갈아끼우기'
        f._books[code].refresh(ws_feed.day_start(now))


# ------------------------------------------------------------------ 1) 창 판정
def test_window_ready_5_3():
    five = [{"t": _ts(TODAY, 9, 0) + i * 300, "o": 1, "h": 1, "l": 1, "c": 1, "v": 1}
            for i in range(3)]
    three = [{"t": _ts(TODAY, 9, 0) + i * 180, "o": 1, "h": 1, "l": 1, "c": 1, "v": 1}
             for i in range(5)]                                   # 09:00 ~ 09:12
    five_last = five[-1]["t"]                                     # 09:10 봉
    # 5분봉 09:10(09:10~09:15) 창의 3분봉 = 09:12(09:12~09:15) → 09:15 에 닫힌다
    assert engine.window_ready(five, three, 5, 3, five_last + 299) is False
    assert engine.window_ready(five, three, 5, 3, five_last + 300) is True
    # 5분봉 09:05(09:05~09:10) 창 = 3분봉 09:06·09:09 → 09:12 에 다 닫힌다
    five2 = five[:2]                                              # 마지막 09:05
    assert engine.window_ready(five2, three, 5, 3, _ts(TODAY, 9, 10, 5)) is False
    assert engine.window_ready(five2, three, 5, 3, _ts(TODAY, 9, 12, 5)) is True
    # 거래가 없어 봉이 없는 경우 — 마감 시각을 지났으면 통과(빈 봉은 선을 못 넘는다)
    three_gap = [b for b in three if b["t"] != _ts(TODAY, 9, 6)]
    assert engine.window_ready(five2, three_gap, 5, 3, _ts(TODAY, 9, 10, 5)) is False
    assert engine.window_ready(five2, three_gap, 5, 3, _ts(TODAY, 9, 12, 5)) is True
    # 일봉·주봉은 창 개념이 없다 — 항상 True
    assert engine.window_ready(five, three, 24 * 60, 120, 0) is True


def test_window_ready_10_5():
    ten = [{"t": _ts(TODAY, 9, 0) + i * 600, "o": 1, "h": 1, "l": 1, "c": 1, "v": 1}
           for i in range(2)]
    five = [{"t": _ts(TODAY, 9, 0) + i * 300, "o": 1, "h": 1, "l": 1, "c": 1, "v": 1}
            for i in range(4)]                                    # 09:00 ~ 09:15
    # 10분봉 09:00 창 = 5분봉 09:00·09:05 → 09:10 에 다 닫힌다
    assert engine.window_ready(ten[:1], five, 10, 5, _ts(TODAY, 9, 9, 59)) is False
    assert engine.window_ready(ten[:1], five, 10, 5, _ts(TODAY, 9, 10, 0)) is True


# ------------------------------------------------- 2) 사고 재현(창이 다른 두 봉)
def test_mismatched_windows_produce_false_hit():
    """5분봉 09:05(111선 위) + 3분봉 09:03(185선 아래) — 창이 다르면 n=111 포착이 생긴다."""
    f = build_feed(spike_minutes=(7, 8, 9))        # 한진칼 모양 — 09:07~09:09 튐
    code, now = "180640", _ts(TODAY, 9, 10, 5)
    _refresh(f, code, now)
    five = engine.completed_bars(_bars(f, code, 5), 5, now)
    three_all = _bars(f, code, 3)
    three_lag = engine.completed_bars([b for b in three_all if b["t"] < _ts(TODAY, 9, 6)],
                                      3, now)      # 3분봉이 한 봉 뒤처진 상태(사고 당시 모양)
    assert engine.window_ready(five, three_all, 5, 3, now) is False, "창이 덜 닫혔다"
    wm5, wm3 = engine.WeightedMA(five), engine.WeightedMA(three_lag)
    r = engine.analyze(five, three_lag, pairs=engine.pairs_for_tf("", 5, 3),
                       max_pair_bars=len(three_lag), chart_points=0, hi_min=5, lo_min=3,
                       wm_high=wm5, wm_low=wm3)
    assert (111, 185) in [(h["n"], h["n2"]) for h in r["hits"]], \
        "창을 무시하면 5분봉 111선 돌파 + 3분봉 185선 미돌파로 잘못 포착된다"
    # 같은 창의 3분봉 09:06 은 이미 185선 위 — 백테스트는 이 자리에서 사지 않는다
    three_same = engine.completed_bars(three_all, 3, _ts(TODAY, 9, 12, 5))
    wm3b = engine.WeightedMA(three_same)
    r2 = engine.analyze(five, three_same, pairs=engine.pairs_for_tf("", 5, 3),
                        max_pair_bars=len(three_same), chart_points=0, hi_min=5, lo_min=3,
                        wm_high=wm5, wm_low=wm3b)
    assert (111, 185) not in [(h["n"], h["n2"]) for h in r2["hits"]], \
        "같은 창의 3분봉 09:06 이 185선 위면 포착이 아니다"


# -------------------------------------------------- 3) 수정 후 judge 는 사지 않는다
def test_judge_holds_until_window_closes():
    f = build_feed(spike_minutes=(7, 8, 9))
    code, now = "180640", _ts(TODAY, 9, 10, 5)
    with _Clock(now):
        res = f.judge(code, quick=False)
        assert res is not None
        assert res["tf_5_3"]["hits"] == [], "창이 덜 닫혔으면 5↔3 포착 0"
        # 10↔5 — 10분봉 09:00 창의 5분봉 09:05 가 09:10 에 마감 → 이 짝은 판정된다
        ten = engine.completed_bars(_bars(f, code, 10), 10, now)
        five_done = engine.completed_bars(_bars(f, code, 5), 5, now)
        assert engine.window_ready(ten, five_done, 10, 5, now) is True


# ------------------------------------------------------- 4) 창이 다 닫히면 정상 포착
def test_judge_fires_when_window_closed():
    f = build_feed(spike_minutes=(9,))             # 09:09 한 봉만 튐 — 3분봉 종가는 선 아래
    code, now = "180640", _ts(TODAY, 9, 12, 5)
    with _Clock(now):
        res = f.judge(code, quick=False)
        assert res is not None
        hits = res["tf_5_3"]["hits"]
        pairs = [(h["n"], h["n2"]) for h in hits]
        assert (111, 185) in pairs, \
            "09:12 에는 3분봉 09:06·09:09 종가가 185선 아래라 정상 포착돼야 한다"
        row = [h for h in hits if h["n"] == 111][0]
        assert str(row["break_time"]).endswith("09:05"), "돌파 봉은 5분봉 09:05"
        assert row["today_break"] is True
