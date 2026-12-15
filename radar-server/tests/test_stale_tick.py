"""🕰️ 체결시간(20)이 멈춘 틱 — 2026-12-15 한진칼 09:07:58 오매수 회귀 테스트.

사고 경위(실서버 `bar_start=1797291000` = 08:30 · `ma_h=178,361.98` 로 확정):
  · 체결시간(`20`)이 `0830xx` 에 멈춘 채 가격·거래량만 37분 갱신되면 `Book.add_tick` 은
    `ms == s1.last_t()` 로만 들어와 **1분봉을 새로 열지 않고 08:30 봉의 종가만** 바꾼다.
  · `refresh()` 가 오늘 5·3분봉을 그 1분봉 하나로 다시 만들면 5분봉도 3분봉도 **08:30 한 개**가
    되고, 그 종가(178,400)는 차트에 없는 값이다. `completed_bars` 는 `08:30+300 ≤ now` 라
    통과시키고, `day_break_check` 는 '차트에 없는 08:30 첫 돌파'를 인정한다.
  · 여기에 5↔3 두 프레임이 같은 08:30 봉이라 창이 어긋나지도 않아 창 대기로도 못 막는다.

패치(이 파일이 검증하는 것):
  1) `tick_epoch(max_skew=MAX_TICK_SKEW_S)` — 벽시계와 120초 넘게 어긋난 체결시간은 버리고
     지금 시각으로 봉을 만든다(틱은 도착 즉시 처리되므로 1~2분 넘는 과거 시각은 신뢰 불가).
  2) `Feed.judge()` — 틱은 살아 있는데 1분봉이 STALE_BAR_MIN(5)분 넘게 안 늘면 **판정 보류**하고
     `on_stale(code)` 로 REST 재적재를 요청한다.
  3) `Book.refresh()` 보호 가드 — 오늘 1분봉이 불완전하면(정지 `frozen`·구멍 `hole`) REST
     오늘 봉을 지우지 않고 보존한다. 08:30 붕괴 봉이 차트를 덮어쓰지 못하게 하는 2차 방어다.
  4) `trader._ws_on_stale` — 부른 즉시 대기열에만 넣고(판정 스레드를 막지 않는다), 같은
     종목은 60초에 한 번만 REST 로 다시 받는다.

(참고: 4d4f3d4 의 `window_ready` 창 대기는 김규봉님 원칙에 따라 제거됐다 — 상위 분봉이
 마감되면 그 순간 판정한다. 그래서 이 사고는 '판정 시점'이 아니라 **봉 자체**를 고쳐 막는다.)
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-stale-"))

import engine   # noqa: E402
import ws_feed  # noqa: E402

KST = engine.KST
DAY = "2026-12-15"


def ts(hhmm, sec=0, day=DAY):
    h, m = (int(x) for x in hhmm.split(":"))
    y, mo, d = (int(x) for x in day.split("-"))
    return int(dt.datetime(y, mo, d, h, m, sec, tzinfo=KST).timestamp())


def fake_1m(end_ts, n=400, price0=176_000.0):
    """`end_ts` 분까지 1분봉 n개 — 완만히 오르는 가격(08:30 대 종가 ≈ 176,000)."""
    out = []
    for i in range(n):
        t = end_ts - (n - 1 - i) * 60
        p = price0 + (i % 7) * 20.0
        out.append({"t": t, "o": p, "h": p + 30.0, "l": p - 30.0, "c": p, "v": 100.0 + i})
    return out


def seed_all(f, bars1):
    """1분봉 하나로 3·5·15·60분봉을 만들어 심는다(프리로드와 같은 순서)."""
    f.seed("180640", "1", bars1)
    for tic, span in (("3", 3), ("5", 5), ("15", 15), ("60", 60)):
        f.seed("180640", tic, ws_feed.resample(bars1, span))
    f.set_daily("180640", [])


class Clock:
    """`ws_feed.time` 대역 — `now` 를 고정한다(judge·add_tick 의 벽시계)."""

    def __init__(self, real, now):
        self._r = real
        self.now = now

    def time(self):
        return float(self.now)

    def __getattr__(self, k):
        return getattr(self._r, k)


def test_tick_epoch_drops_skewed_time():
    """체결시간이 벽시계와 2분 넘게 어긋나면 버리고 '지금'을 쓴다."""
    now = dt.datetime(2026, 12, 15, 9, 7, 58, tzinfo=KST)
    assert ws_feed.tick_epoch("090755", now) == ts("09:07", 55)      # 정상 — 그대로
    assert ws_feed.tick_epoch("083000", now) == int(now.timestamp())  # 37분 어긋남 — 버린다
    assert ws_feed.tick_epoch("", now) == int(now.timestamp())
    # 옛 동작(비교용): max_skew=None 이면 멈춘 시간도 그대로 믿는다
    assert ws_feed.tick_epoch("083000", now, max_skew=float("inf")) == ts("08:30")


def test_frozen_tick_time_collapses_bars_old_behavior():
    """패치 전 동작 재현 — 체결시간이 08:30 에 멈추면 오늘 봉이 08:30 하나로 붙는다."""
    import time as _t
    shim = Clock(_t, ts("08:30", 30))
    orig, ws_feed.time = ws_feed.time, shim
    try:
        f = ws_feed.Feed()
        seed_all(f, fake_1m(ts("08:30")))
        bk = f._book("180640")
        # 08:30~09:07 가격이 오르는데 체결시간은 "083030" 고정
        for i in range(37):
            px = 176_000.0 + i * 65.0
            shim.now = ts("08:31") + i * 60
            tick = {"code": "180640", "price": px, "chg": 0.5, "vol": 10.0,
                    "acc_vol": None, "tv_eok": None, "time": "083030",
                    "ts": ws_feed.tick_epoch("083030", dt.datetime(2026, 12, 15, 8, 30, 30,
                                                                  tzinfo=KST),
                                             max_skew=float("inf"))}
            bk.add_tick(tick, dt.datetime.fromtimestamp(shim.now, KST))
        today = lambda b: dt.datetime.fromtimestamp(b["t"], KST).strftime("%Y-%m-%d") == DAY
        rows = bk.series[1].rows()
        after = [b for b in rows if b["t"] > ts("08:30")]
        assert not after, f"08:30 뒤로 새 1분봉이 열리면 안 된다 — {len(after)}개"
        last = rows[-1]
        assert dt.datetime.fromtimestamp(last["t"], KST).strftime("%H:%M") == "08:30"
        assert last["c"] > 178_000.0, "종가가 실시간 가격을 따라가야 사고가 난다"
        # 5분봉도 3분봉도 08:30 하나로 붙는다(두 프레임이 같은 봉이라 창 대기로도 못 막는다)
        for tf in (3, 5):
            tdy = [b for b in bk.series[tf].rows()
                   if dt.datetime.fromtimestamp(b["t"], KST).strftime("%Y-%m-%d") == DAY
                   and b["t"] > ts("08:30")]
            assert not tdy, f"{tf}분봉도 08:30 뒤로 새 봉이 없어야 붕괴 상태다"
    finally:
        ws_feed.time = orig


def test_skewed_ticks_do_not_collapse_after_patch():
    """패치 후 — 같은 틱이라도 1분봉이 정상으로 열려 08:30 붕괴가 안 생긴다."""
    import time as _t
    shim = Clock(_t, ts("08:30", 30))
    orig, ws_feed.time = ws_feed.time, shim
    try:
        f = ws_feed.Feed()
        seed_all(f, fake_1m(ts("08:30")))
        bk = f._book("180640")
        for i in range(37):
            shim.now = ts("08:31") + i * 60
            now_dt = dt.datetime.fromtimestamp(shim.now, KST)
            tick = {"code": "180640", "price": 176_000.0 + i * 65.0, "chg": 0.5,
                    "vol": 10.0, "acc_vol": None, "tv_eok": None, "time": "083030",
                    "ts": ws_feed.tick_epoch("083030", now_dt)}       # ← 패치 경로
            bk.add_tick(tick, now_dt)
        today = lambda b: dt.datetime.fromtimestamp(b["t"], KST).strftime("%Y-%m-%d") == DAY
        rows = bk.series[1].rows()
        after = [b for b in rows if b["t"] > ts("08:30")]
        assert len(after) >= 30, f"1분봉이 정상으로 열려야 한다 — {len(after)}개"
        assert rows[-1]["t"] >= ts("09:00"), "마지막 1분봉이 08:30 에 멈추면 안 된다"
    finally:
        ws_feed.time = orig


def test_judge_refuses_frozen_series():
    """틱은 살아 있는데 1분봉이 5분 넘게 안 늘면 판정을 보류하고 재적재를 요청한다."""
    import time as _t
    now_ts = ts("09:07", 58)
    shim = Clock(_t, now_ts)
    orig, ws_feed.time = ws_feed.time, shim
    try:
        f = ws_feed.Feed()
        seed_all(f, fake_1m(ts("08:30")))
        bk = f._book("180640")
        bk.price = 178_400.0
        bk.chg = 1.2
        bk.tick_at = float(now_ts)          # 방금 틱이 왔다
        calls = []
        f.on_stale = lambda code: calls.append(code)
        assert f.judge("180640", quick=False, completed_only=True) is None, \
            "멈춘 봉으로는 판정하지 않는다"
        assert calls == ["180640"], "REST 재적재 요청이 나가야 한다"
        assert f.status()["stale_skips"] >= 1
    finally:
        ws_feed.time = orig


def test_judge_still_works_when_bars_are_fresh():
    """봉이 정상으로 차 있으면 판정은 그대로 돈다(패치가 정상 경로를 막지 않는다)."""
    import time as _t
    now_ts = ts("09:07", 58)
    shim = Clock(_t, now_ts)
    orig, ws_feed.time = ws_feed.time, shim
    try:
        f = ws_feed.Feed()
        seed_all(f, fake_1m(ts("09:06")))
        bk = f._book("180640")
        bk.price = 178_400.0
        bk.chg = 1.2
        bk.tick_at = float(now_ts)
        res = f.judge("180640", quick=True, completed_only=True)
        assert res is not None, "봉이 살아 있으면 판정 결과가 나와야 한다"
        assert res.get("bars")
        assert f._book("180640").refresh_guard == "", "정상 봉은 가드에 걸리지 않는다"
    finally:
        ws_feed.time = orig


# ------------------------------------------- 3) refresh() 보호 가드 (REST 봉 보존)
def _today(rows):
    return [b for b in rows
            if dt.datetime.fromtimestamp(b["t"], KST).strftime("%Y-%m-%d") == DAY]


def test_refresh_guard_keeps_rest_bars_when_frozen():
    """1분봉이 08:30 에 멈췄으면 오늘 REST 5분봉을 지우지 않는다(차트에 없는 종가 방지)."""
    import time as _t
    now_ts = ts("09:07", 58)
    shim = Clock(_t, now_ts)
    orig, ws_feed.time = ws_feed.time, shim
    try:
        f = ws_feed.Feed()
        bars1 = fake_1m(ts("08:30"))          # 장 전 프리로드 — 오늘 봉은 08:30 하나
        f.seed("180640", "1", bars1)
        for tic, span in (("3", 3), ("5", 5), ("15", 15), ("60", 60)):
            f.seed("180640", tic, ws_feed.resample(bars1, span))
        bk = f._book("180640")
        rest_close = _today(bk.series[5].rows())[-1]["c"]
        # 체결시간이 멈춘 틱이 08:30 봉 종가만 끌어올린 상태
        bk.add_tick({"code": "180640", "price": 178_400.0, "chg": 1.2, "vol": 10.0,
                     "acc_vol": None, "tv_eok": None, "time": "083030", "ts": ts("08:30")},
                    dt.datetime.fromtimestamp(now_ts, KST))
        bk.tick_at = float(now_ts)             # 틱은 방금 도착
        bk.price = 178_400.0
        why = bk.refresh(ws_feed.day_start(now_ts), now_ts)
        assert why == "frozen", f"정지한 1분봉은 가드에 걸려야 한다 — {why!r}"
        assert bk.refresh_skips == 1
        rows5 = _today(bk.series[5].rows())
        assert rows5 and rows5[-1]["c"] == rest_close, \
            "REST 오늘 봉이 178,400 붕괴 봉으로 덮어써지면 안 된다"
        # 판정도 보류되고 재적재가 요청된다
        calls = []
        f.on_stale = lambda code: calls.append(code)
        assert f.judge("180640", quick=False) is None
        assert calls == ["180640"]
        assert f.status()["stale_reason"] in ("frozen", "hole")
    finally:
        ws_feed.time = orig


def test_refresh_guard_blocks_big_hole():
    """1분봉이 중간을 통째로 비우면(REST 는 촘촘) REST 오늘 봉을 그대로 둔다."""
    import time as _t
    now_ts = ts("09:32", 10)
    shim = Clock(_t, now_ts)
    orig, ws_feed.time = ws_feed.time, shim
    try:
        f = ws_feed.Feed()
        f.seed("180640", "1", fake_1m(ts("09:00")))          # 오늘 1분봉은 09:00 하나
        rest1 = fake_1m(ts("09:30"))
        f.seed("180640", "5", ws_feed.resample(rest1, 5))       # REST 5분봉은 09:00~09:30
        bk = f._book("180640")
        before = _today(bk.series[5].rows())
        assert len(before) >= 6
        bk.add_tick({"code": "180640", "price": 176_500.0, "chg": 0.3, "vol": 10.0,
                     "acc_vol": None, "tv_eok": None, "time": "093205",
                     "ts": ts("09:31", 20)},
                    dt.datetime.fromtimestamp(now_ts, KST))
        bk.tick_at = float(now_ts)          # 틱은 살아 있다(정지는 아니다)
        bk.price = 176_500.0
        why = bk.refresh(ws_feed.day_start(now_ts), now_ts)
        assert why == "hole", f"10분 넘는 구멍은 가드에 걸려야 한다 — {why!r}"
        assert _today(bk.series[5].rows()) == before, "REST 오늘 봉이 사라지면 안 된다"
    finally:
        ws_feed.time = orig


def test_refresh_aggregates_normally_without_ticks():
    """틱이 없으면(프리로드 직후·장 마감) 가드 없이 그대로 집계한다."""
    import time as _t
    now_ts = ts("09:07", 58)
    shim = Clock(_t, now_ts)
    orig, ws_feed.time = ws_feed.time, shim
    try:
        f = ws_feed.Feed()
        f.seed("180640", "1", fake_1m(ts("09:06")))
        bk = f._book("180640")
        assert bk.refresh(ws_feed.day_start(now_ts), now_ts) == ""
        assert bk.refresh_guard == "" and bk.refresh_skips == 0
        assert _today(bk.series[5].rows()), "오늘 5분봉이 집계돼야 한다"
    finally:
        ws_feed.time = orig


# ------------------------------------------- 4) trader 연결 — on_stale → REST 재적재
def test_trader_on_stale_queues_and_reloads_once_a_minute(monkeypatch):
    import time as _t
    import trader
    calls = []
    monkeypatch.setattr(trader, "_ws_load_code",
                        lambda code, market="KOSPI": (calls.append(code), True)[1])
    monkeypatch.setattr(trader, "_state", lambda: {"enabled": True})
    monkeypatch.setattr(trader, "_ws_meta", {})
    trader._ws_stale_at.clear()
    trader._ws_stale_pending.clear()

    def wait_for(n, secs=6.0):
        end = _t.time() + secs
        while _t.time() < end and len(calls) < n:
            _t.sleep(0.02)
        return len(calls) >= n

    trader._ws_on_stale("180640")
    assert wait_for(1), "on_stale 은 큐에 넣고 바로 재적재 스레드가 받아야 한다"
    trader._ws_on_stale("180640")          # 60초 안 — 다시 받지 않는다
    _t.sleep(0.2)
    assert calls == ["180640"], f"같은 종목을 60초 안에 또 받으면 안 된다 — {calls}"
    trader._ws_stale_at["180640"] = 0.0   # 60초 지난 것으로
    trader._ws_on_stale("180640")
    assert wait_for(2), "60초가 지나면 다시 받는다"
    assert calls == ["180640", "180640"]
