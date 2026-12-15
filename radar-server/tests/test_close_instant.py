"""🕰️ 판정 시점 — **상위(큰) 분봉이 마감되는 순간** 바로 판정한다.

김규봉님 원칙(2026-12-15): "5분봉이 끝나고 3분봉이 진행 중이라도 3분봉이 끝나는 걸
기다리면 안 됩니다. 기준이 큰 분봉인데 5분봉 캔들이 끝나는 순간만 판정되면 됩니다."

무엇이 있었나
  4d4f3d4 는 5분봉 09:05(종가 178,000 — 111선 위)와 **창이 다른** 3분봉 09:03(185선 아래)을
  비교해 생긴 한진칼 오매수를 막으려고 `engine.window_ready`(두 프레임의 창이 다 닫힐
  때까지 최대 2분 대기)를 넣었다. 그런데 진행 중인 반쪽 봉은 `completed_bars` 가 이미
  빼므로 그 대기는 **신호만 2분 늦출 뿐**이다 → 김규봉님 지시로 제거했다.

검증 항목
 1) 5분봉 09:05 가 마감된 **그 순간**(09:10:00)에 5↔3 포착이 나온다 — 3분봉 09:09 의
    마감(09:12)을 기다리지 않는다
 2) 5분봉이 마감되기 전(09:09:59)에는 반쪽 5분봉으로 판정하지 않는다(마지막 봉 09:00)
 3) 진행 중인 3분봉(09:09)은 `completed_bars` 가 빼고, 마감된 09:06 으로 판정한다
 4) REST 경로(`engine._run_plan`)도 같은 순간에 5↔3 을 판정한다 — 실시간과 시뮬이 같은 기준
 5) `window_ready` 대기는 코드에서 완전히 사라졌다
"""

from __future__ import annotations

import datetime as dt
import inspect
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-instant-"))

import engine  # noqa: E402
import ws_feed  # noqa: E402

KST = engine.KST
TODAY = dt.datetime.now(KST).replace(hour=0, minute=0, second=0, microsecond=0)


def _ts(day, hh, mm=0, ss=0):
    return int(day.replace(hour=hh, minute=mm, second=ss).timestamp())


# --------------------------------------------------------------------- 자료 만들기
def build_1m(days=10, top=10500.0, bottom=10000.0, spike_minutes=(9,)):
    """완만한 하락 10일(09:00~15:30) + 오늘 09:xx 에만 10,150 으로 튀는 1분봉.

    `spike_minutes=(9,)` → 09:09 한 봉만 튐.
      5분봉 09:05(09:05~09:10) 종가 = 10,150 (111선 위)
      3분봉 09:06(09:06~09:09) 종가 = 10,000 (185선 아래)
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


def _pairs(hits):
    return [(h["n"], h["n2"]) for h in hits]


# ------------------------------------------------- 1) 5분봉 마감 순간 바로 판정
def test_judge_fires_at_5m_close_instant():
    """09:10:00 — 5분봉 09:05 가 마감된 그 순간에 5↔3 포착이 나온다(2분 대기 없음)."""
    f = build_feed(spike_minutes=(9,))
    code = "180640"
    now = _ts(TODAY, 9, 10, 0)               # 5분봉 09:05 마감 = 09:10:00
    with _Clock(now):
        res = f.judge(code, quick=False)
        assert res is not None, "5분봉이 마감됐으면 판정 결과가 나와야 한다"
        hits = res["tf_5_3"]["hits"]
        assert (111, 185) in _pairs(hits), \
            "5분봉 09:05 마감 순간에 5↔3 포착이 바로 나와야 한다(3분봉 09:09 마감을 기다리지 않는다)"
        row = [h for h in hits if h["n"] == 111][0]
        assert str(row["break_time"]).endswith("09:05"), "돌파 봉은 5분봉 09:05"
        assert row["today_break"] is True
        # 같은 판정이 3분봉 09:09 마감(09:12)까지 미뤄지지 않았음을 시각으로 확인
        assert now < _ts(TODAY, 9, 12), "09:10 판정 — 3분봉 09:09 는 아직 진행 중"


# --------------------------------------------- 2) 마감 전에는 반쪽 5분봉을 안 쓴다
def test_no_half_5m_bar_before_close():
    """09:09:59 — 5분봉 09:05 는 아직 진행 중이라 마지막 봉은 09:00 이다."""
    f = build_feed(spike_minutes=(9,))
    code = "180640"
    now = _ts(TODAY, 9, 9, 59)
    with _Clock(now):
        res = f.judge(code, quick=False)
        assert res is not None
        assert res["tf_5_3"]["hits"] == [], "반쪽 5분봉으로는 포착하지 않는다"
        five = engine.completed_bars(_bars(f, code, 5), 5, now)
        assert five[-1]["t"] == _ts(TODAY, 9, 0), "마지막 완성 5분봉은 09:00"


# ------------------------------------- 3) 진행 중 3분봉은 빼고 마감된 09:06 으로
def test_in_progress_3m_bar_is_excluded():
    f = build_feed(spike_minutes=(9,))
    code = "180640"
    now = _ts(TODAY, 9, 10, 0)
    with _Clock(now):
        with f._lock:                     # judge 가 하는 것과 같은 '오늘 봉 갈아끼우기'
            f._books[code].refresh(ws_feed.day_start(now), now)
        three = engine.completed_bars(_bars(f, code, 3), 3, now)
        assert three[-1]["t"] == _ts(TODAY, 9, 6), \
            "09:10 시점의 마지막 완성 3분봉은 09:06 (09:09 는 09:12 에 마감)"
        assert three[-1]["c"] == 10000.0, "09:06 종가는 185선 아래 — 그래서 5↔3 포착"
        # 09:09 봉은 아직 진행 중이라 목록에 없다
        assert all(b["t"] != _ts(TODAY, 9, 9) for b in three)


# ---------------------------- 4) REST 경로(_run_plan)도 같은 순간에 판정한다
def _plan_bars():
    bars1 = build_1m(spike_minutes=(9,))
    return {
        "1m": bars1,
        "3m": ws_feed.resample(bars1, 3),
        "5m": ws_feed.resample(bars1, 5),
        "10m": ws_feed.resample(bars1, 10),
        "15m": ws_feed.resample(bars1, 15),
        "30m": ws_feed.resample(bars1, 30),
        "60m": ws_feed.resample(bars1, 60),
    }


def test_run_plan_judges_at_close_instant():
    bars = _plan_bars()
    before = engine._run_plan({}, bars, 0, False, mode="kiwoom",
                              completed_only=True, now_ts=_ts(TODAY, 9, 9, 59))
    assert before["tf_5_3"]["last_time"].endswith("09:00")
    assert before["tf_5_3"]["hits"] == []

    after = engine._run_plan({}, bars, 0, False, mode="kiwoom",
                             completed_only=True, now_ts=_ts(TODAY, 9, 10, 0))
    assert after["tf_5_3"]["last_time"].endswith("09:05"), "5분봉 09:05 가 마감되면 바로 쓴다"
    assert (111, 185) in _pairs(after["tf_5_3"]["hits"]), \
        "REST 스캔도 5분봉 마감 순간 5↔3 을 판정한다(창 대기 없음)"


# ------------------------------------------- 5) 창 대기(window_ready)는 사라졌다
def test_window_ready_wait_is_removed():
    assert not hasattr(engine, "window_ready"), "engine.window_ready 는 제거됐다"
    assert "window_ready(" not in inspect.getsource(ws_feed.Feed.judge), \
        "judge() 는 창 마감을 기다리지 않는다"
    assert "window_ready(" not in inspect.getsource(engine._run_plan), \
        "_run_plan() 도 창 마감을 기다리지 않는다"
