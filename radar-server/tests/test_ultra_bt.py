"""⚡ 초단타 안전픽 — 키움 08:00~20:00 하루 통합 시뮬 단위 테스트.

사용자 확정(2026-12-11):
  · 장을 쪼개지 않고 **하루 전체(08:00~20:00)** 를 하나로 본다 — `summary` 가 맨 앞, 세션은 보조.
  · 종목당 **하루 1회 진입** = 그날 첫 `10↔5`/`5↔3` 돌파 중 안전픽 조건을 처음 만족한 순간.
    (2026-12-12 사용자 확정 — `3↔1` 은 트리거에서 제외)
  · 청산 = 20:00 통합 종가 · 15:30 정규장 종가 · `-3%` 손절 · `+5%` 후 `-2%p` 롤링 · `D+1` 종가.

검증 항목
 a) session_of — 08:00/08:59=프리, 09:00/15:30=정규, 15:31/20:00=애프터, 그 밖=장 밖
 b) simulate_exits — 20:00·15:30 종가, -3% 손절(갭 포함), +5%→-2%p 롤링, D+1, MFE/MAE
 c) first_break — 전일부터 위(held)·시가부터 위(rebound) 제외, 당일 첫 아래→위만 인정
 d) day_triggers — 같은 시간대 하위 봉이 모두 짝선 아래일 때만 포착
 d-2) 10분봉 집계(5분봉에서) · 직하위 3선 역배열 판정(sub_align_ok)
 e) build_result/summarize — 하루 통합 요약 · 세션 분포 · 일자별 분포
 f) run() — 저장 JSON 형태(맨 앞 summary, sessions pre/reg/after, events)
 g) server — /api/ultra_bt_bg → /api/ultra_bt_status(진행률) → /api/ultra_bt_result

실행:  python3 tests/test_ultra_bt.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import json
import os
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-ubt-"))

import engine  # noqa: E402
import ultra_bt  # noqa: E402
os.environ.setdefault("RADAR_AUTH", "off")   # 🔐 입장 잠금은 테스트에서 끔(test_auth.py 만 켬)

import server  # noqa: E402

KST = engine.KST
DAY = "2026-12-10"


def ts(day, hh, mm=0):
    d = dt.date.fromisoformat(day)
    return int(dt.datetime(d.year, d.month, d.day, hh, mm, tzinfo=KST).timestamp())


def bar(day, hh, mm, o, h, l, c, v=1000):
    return {"t": ts(day, hh, mm), "o": o, "h": h, "l": l, "c": c, "v": v}


def path_from(rows, day=DAY, start_hm=(8, 0)):
    """(o,h,l,c) 목록 → 1분봉 경로(08:00 부터 1분 간격)."""
    out, hh, mm = [], start_hm[0], start_hm[1]
    for r in rows:
        o, h, l, c = (r + (r[-1],))[:4] if len(r) < 4 else r
        out.append(bar(day, hh, mm, o, h, l, c))
        mm += 1
        if mm == 60:
            hh, mm = hh + 1, 0
    return out


# ------------------------------------------------------------------ a) 세션
def test_session_of():
    assert ultra_bt.session_of(ts(DAY, 8, 0)) == "pre"
    assert ultra_bt.session_of(ts(DAY, 8, 59)) == "pre"
    assert ultra_bt.session_of(ts(DAY, 9, 0)) == "reg"
    assert ultra_bt.session_of(ts(DAY, 15, 30)) == "reg"
    assert ultra_bt.session_of(ts(DAY, 15, 31)) == "after"
    assert ultra_bt.session_of(ts(DAY, 19, 59)) == "after"
    assert ultra_bt.session_of(ts(DAY, 20, 0)) == "after"
    assert ultra_bt.session_of(ts(DAY, 7, 59)) == ""
    assert ultra_bt.session_of(ts(DAY, 20, 1)) == ""


# ------------------------------------------------------------------ b) 청산 계산
def test_exits_2000_and_1530():
    # 08:00 진입 10,000 → 15:30 10,100 → 20:00 10,200
    rows = [(10000, 10050, 9950, 10000)] + [(10000, 10020, 9980, 10000)] * 7
    day = path_from(rows)
    day += [bar(DAY, 9, 0, 10000, 10020, 9990, 10000)]
    day += [bar(DAY, 15, 30, 10050, 10120, 10040, 10100)]
    day += [bar(DAY, 19, 59, 10150, 10210, 10140, 10200)]
    ex = ultra_bt.simulate_exits(day, 10000, next_close=10400)
    assert ex["r_2000"] == 2.0, ex
    assert ex["r_1530"] == 1.0, ex
    assert ex["r_2000_s3"] == 2.0, ex              # 안 닿음 → 종가 그대로
    assert ex["r_1530_s3"] == 1.0, ex
    assert ex["r_d1"] == 4.0, ex
    assert ex["stop3_2000"] is False
    assert ex["exit_t"] == "19:59"


def test_exits_stop3():
    rows = [(10000, 10040, 9990, 10000),
            (9990, 9995, 9700, 9750)]               # -3.0% 터치
    day = path_from(rows) + [bar(DAY, 19, 59, 10100, 10200, 10090, 10200)]
    ex = ultra_bt.simulate_exits(day, 10000)
    assert ex["r_2000_s3"] == -3.0, ex
    assert ex["stop3_2000"] is True
    assert ex["stop_t"] == "08:01"
    assert ex["r_2000"] == 2.0                     # 손절 없는 보유는 +2.0


def test_exits_stop3_gap():
    rows = [(10000, 10040, 9990, 10000),
            (9600, 9620, 9500, 9550),               # 시가가 손절선 아래로 갭 → 시가 체결
            (9600, 9800, 9590, 9700)]
    day = path_from(rows)
    ex = ultra_bt.simulate_exits(day, 10000)
    assert ex["r_2000_s3"] == -4.0, ex
    assert ex["stop_t"] == "08:01"


def test_exits_trail():
    # +5% 도달(10,520) → 고점 대비 -2%p(10,309.6) 이탈
    rows = [(10000, 10010, 9990, 10000),
            (10000, 10100, 9995, 10090),
            (10090, 10520, 10080, 10400),
            (10400, 10450, 10300, 10320),
            (10320, 10400, 10250, 10260)]
    day = path_from(rows)
    ex = ultra_bt.simulate_exits(day, 10000)
    assert ex["trail_hit"] is True
    assert abs(ex["r_2000_trail"] - 3.1) < 0.05, ex
    assert ex["trail_t"] == "08:03"
    assert ex["trail_peak"] == 5.2


def test_exits_after_entry_no_1530():
    # 15:40 진입 → 15:30 종가는 이미 지났다
    day = [bar(DAY, 15, 40, 10000, 10050, 9990, 10020),
           bar(DAY, 19, 59, 10020, 10210, 10010, 10200)]
    ex = ultra_bt.simulate_exits(day, 10000)
    assert ex["r_1530"] is None
    assert ex["r_1530_s3"] is None
    assert ex["r_2000"] == 2.0


def test_exits_mfe_mae():
    day = path_from([(10000, 10010, 9990, 10000),
                     (10000, 10300, 9800, 10100)])
    ex = ultra_bt.simulate_exits(day, 10000)
    assert ex["mfe"] == 3.0
    assert ex["mae"] == -2.0


# ------------------------------------------------------------------ c) 첫 돌파
class Stub:
    """Series 대역 — ma() 값만 미리 정해 둔다."""

    def __init__(self, bars, ma_map):
        self.bars = bars
        self.ts = [b["t"] for b in bars]
        self.n = len(bars)
        self.days = ultra_bt._day_index(bars)
        self._ma = dict(ma_map)

    def ma(self, n, idx):
        return self._ma.get((n, idx))

    def close(self, i):
        return self.bars[i]["c"]

    def open(self, i):
        return self.bars[i]["o"]


def _hi_bars():
    # 0: 전일 15:00, 1~3: 당일 08:00·08:05·08:10
    return [bar("2026-12-09", 15, 0, 100, 100, 100, 100),
            bar(DAY, 8, 0, 99, 100, 98, 99),
            bar(DAY, 8, 5, 99, 101, 99, 100),
            bar(DAY, 8, 10, 100, 102, 100, 101)]


def test_first_break_held_and_rebound():
    bars = _hi_bars()
    # 전일 종가가 이평선 위 → held
    s = Stub(bars, {(5, 0): 95.0})
    assert ultra_bt.first_break(s, 5, 1, 3) is None
    # 당일 첫 봉 시가가 이평선 위 → rebound
    s = Stub(bars, {(5, 0): 100.0, (5, 1): 100.0})
    assert ultra_bt.first_break(s, 5, 1, 3) is None
    # 아래에서 출발 → 08:10 봉에서 돌파
    s = Stub(bars, {(5, 0): 100.0, (5, 1): 100.0, (5, 2): 100.0, (5, 3): 100.0})
    assert ultra_bt.first_break(s, 5, 1, 3) == 3


def test_first_break_then_break():
    bars = _hi_bars()
    bars[1] = bar(DAY, 8, 0, 99, 99, 98, 99)
    s = Stub(bars, {(5, 0): 100.0, (5, 1): 100.0, (5, 2): 99.0, (5, 3): 99.0})
    assert ultra_bt.first_break(s, 5, 1, 3) == 2      # 08:05 종가 100 > MA 99


# ------------------------------------------------------------------ d) 트리거
def test_day_triggers_low_under():
    hi = _hi_bars()
    hi_s = Stub(hi, {(5, 0): 100.0, (5, 1): 100.0, (5, 2): 100.0, (5, 3): 100.0})
    lo = [bar(DAY, 8, 10, 99, 100, 99, 99), bar(DAY, 8, 11, 99, 100, 99, 99)]
    lo_s = Stub(lo, {(3, 0): 100.0, (3, 1): 100.0})
    evs = ultra_bt.day_triggers(hi_s, lo_s, [(5, 3)], 5, DAY)
    assert len(evs) == 1
    assert evs[0]["pair"] == [5, 3]
    assert ultra_bt.hhmm(evs[0]["brk"]) == "08:10"
    assert evs[0]["end"] == ts(DAY, 8, 15)
    # 하위 봉이 짝선 위로 올라오면 포착 아님
    lo2 = [bar(DAY, 8, 10, 99, 100, 99, 99), bar(DAY, 8, 11, 100, 101, 99, 100)]
    lo2_s = Stub(lo2, {(3, 0): 100.0, (3, 1): 100.0})
    assert ultra_bt.day_triggers(hi_s, lo2_s, [(5, 3)], 5, DAY) == []


# ------------------------------------------------- d-2) 10↔5 · 직하위 3선
def test_10m_series_and_sub_frame_align():
    """10↔5 트리거용 10분봉이 5분봉에서 집계되고, 직하위 3선 역배열 판정이 동작한다."""
    assert [t[0] for t in ultra_bt.TRIGGERS] == ["10_5", "5_3"]      # 3↔1 제외(2026-12-12)
    base = ts(DAY, 8, 0)

    def flat(step_min, n, start, drift=0.0):
        return [{"t": base + i * step_min * 60, "o": start + i * drift,
                 "h": start + i * drift, "l": start + i * drift,
                 "c": start + i * drift, "v": 1000}
                for i in range(n)]

    down1 = flat(1, 300, 300.0, -0.5)          # 1분봉 300개 하락 → 3분봉 100개
    down5 = flat(5, 80, 200.0, -1.0)           # 5분봉 80개 하락 → 10분봉 40개
    series = ultra_bt.build_series({"1": down1, "5": down5})
    assert "10m" in series and series["10m"].n == 40, series["10m"].n

    late = base + 285 * 60          # 3분봉 55봉 이상이 끝난 시점
    late5 = base + 405 * 60         # 5분봉 80봉이 다 끝난 시점(EMA 60봉 확보)
    # 🧱 장기 5선(111~555)은 555봉이 필요 — 3분 100봉·5분 80봉으로는 판정 불가 → 차단
    al3, ea3, ok3 = ultra_bt.sub_align_ok(series, "3m", late)
    assert (al3, ea3, ok3) == (engine.ALIGN_REV, engine.EMA_BEAR, False), (al3, ea3, ok3)
    assert series["3m"].long5(late) is None and series["5m"].long5(late5) is None
    # 그 조건을 끄면 예전처럼 3선·EMA 만 본다
    al3b, ea3b, ok3b = ultra_bt.sub_align_ok(series, "3m", late, lower_long5_filter=False)
    assert (al3b, ea3b, ok3b) == (engine.ALIGN_REV, engine.EMA_BEAR, True), (al3b, ea3b, ok3b)
    al5b, ea5b, ok5b = ultra_bt.sub_align_ok(series, "5m", late5, lower_long5_filter=False)
    assert (al5b, ea5b, ok5b) == (engine.ALIGN_REV, engine.EMA_BEAR, True), (al5b, ea5b, ok5b)
    # 10분봉은 55봉이 없어 판정 불가 → 차단 (10↔5 는 5분을 보므로 그대로 통과)
    assert ultra_bt.sub_align_ok(series, "10m", late, lower_long5_filter=False) == (None, None, False)

    flat1 = flat(1, 300, 100.0)
    flat5 = flat(5, 60, 100.0)
    s2 = ultra_bt.build_series({"1": flat1, "5": flat5})
    assert ultra_bt.sub_align_ok(s2, "3m", late, lower_long5_filter=False) == (engine.ALIGN_MIX, engine.EMA_MIX, False)
    assert ultra_bt.sub_align_ok({}, "3m", late) == (None, None, False)
    # 3선은 역배열인데 EMA(5·20·60)는 혼조 → 차단 (둘 다 역배열이어야 한다)
    class _Stub:
        n = 100

        def __init__(self, al, ea):
            self._al, self._ea = al, ea

        def align(self, _ts):
            return self._al

        def ema_align(self, _ts):
            return self._ea

        def long5(self, _ts):
            return engine.ALIGN_REV

    assert ultra_bt.sub_align_ok({"3m": _Stub(engine.ALIGN_REV, engine.EMA_MIX)},
                                 "3m", late) == (engine.ALIGN_REV, engine.EMA_MIX, False)
    assert ultra_bt.sub_align_ok({"3m": _Stub(engine.ALIGN_REV, engine.EMA_BEAR)},
                                 "3m", late) == (engine.ALIGN_REV, engine.EMA_BEAR, True)
    assert ultra_bt.sub_align_ok({"3m": _Stub(engine.ALIGN_FWD, engine.EMA_BEAR)},
                                 "3m", late) == (engine.ALIGN_FWD, engine.EMA_BEAR, False)
    print("  ✓ 10분봉 집계 · 직하위 3선+EMA 둘 다 역배열이어야 통과 · 혼조/봉부족 판정")


# ------------------------------------------------------------------ e) 집계
def test_horizon_next_days():
    d0 = path_from([(10000, 10010, 9990, 10000)], day=DAY)
    d0 += [bar(DAY, 15, 30, 10100, 10150, 10090, 10100),
           bar(DAY, 19, 59, 10180, 10210, 10170, 10200)]
    d1 = [bar("2026-12-11", 8, 0, 10200, 10250, 10180, 10200),
          bar("2026-12-11", 15, 30, 10450, 10520, 10440, 10500),
          bar("2026-12-11", 19, 59, 10500, 10580, 10490, 10550)]
    d2 = [bar("2026-12-14", 8, 0, 10550, 10560, 10000, 10050),
          bar("2026-12-14", 19, 59, 9750, 9800, 9600, 9650)]
    hor = ultra_bt.simulate_horizon([
        {"date": DAY, "bars": d0, "full": True},
        {"date": "2026-12-11", "bars": d1, "full": True},
        {"date": "2026-12-14", "bars": d2, "full": True}], 10000)
    assert hor["d1_1530"] == 5.0, hor          # 10,500
    assert hor["d1_2000"] == 5.5, hor          # 10,550
    assert hor["d2_2000"] == -3.5, hor         # 9,650 그대로 들고
    assert hor["d2_2000_s3"] == -3.0, hor      # -3% 손절
    assert hor["stop3_d2"] is True
    assert hor["trail_hit_d2"] is True         # D+1에 +5.8% 닿음
    assert hor["d1_full"] is True and hor["d2_full"] is True


def test_horizon_partial_and_trail():
    d0 = path_from([(10000, 10010, 9990, 10000)])
    d1 = [bar("2026-12-11", 8, 0, 10000, 10400, 9990, 10300),
          bar("2026-12-11", 10, 0, 10300, 10600, 10290, 10500),
          bar("2026-12-11", 10, 30, 10500, 10510, 10380, 10400)]
    hor = ultra_bt.simulate_horizon([{"date": DAY, "bars": d0, "full": True},
                                     {"date": "2026-12-11", "bars": d1, "full": False}], 10000)
    # 10:30 까지만 있는 D+1 → 20:00 지표는 만들지 않지만, 15:30 봉도 없으니 15:30 도 없다
    assert hor["d1_full"] is False and hor["d2_full"] is False
    assert hor["d2_2000"] is None and hor["d1_2000"] is None
    assert hor["d1_1530"] is None and hor["d1_trail"] is None
    assert hor["trail_hit_d1"] is False and hor["trail_hit_d2"] is True


def _ev(kind="ultra", session="pre", entry_min=490, r2000=1.0, **kw):
    e = {"date": DAY, "code": "000001", "name": "테스트", "market": "KOSPI",
         "kind": kind, "session": session, "session_label": ultra_bt.session_label(session),
         "tf": "5_3", "pair": [5, 3], "brk": "08:10", "entry": "08:15",
         "entry_min": entry_min, "entry_px": 10000.0,
         "chg_entry": 1.2, "chg_day": 2.0, "tv_entry_eok": 1.0, "tv_day_eok": 4.0,
         "daily_align": "rev", "htf": {"15m": "rev", "30m": "rev", "60m": "rev"},
         "r_2000": r2000, "r_1530": r2000, "r_2000_s3": r2000, "r_1530_s3": r2000,
         "r_2000_trail": r2000, "r_d1": 0.5, "mfe": 2.0, "mae": -1.0,
         "trail_hit": False, "stop3_2000": False}
    e.update(kw)
    return e


def test_summarize_and_build_result():
    evs = [_ev(session="pre", r2000=1.5),
           _ev(session="reg", r2000=-2.0, code="000002"),
           _ev(session="after", r2000=0.0, code="000003"),
           _ev(kind="loose", session="pre", r2000=3.0, code="000004")]
    res = ultra_bt.build_result([DAY], evs, {"pages": 20})
    assert res["summary"]["n"] == 3                       # ultra 만 메인
    assert res["loose"]["summary"]["n"] == 1
    assert res["summary"]["sessions"] == {"pre": 1, "reg": 1, "after": 1}
    assert set(res["sessions"]) == {"pre", "reg", "after"}
    assert res["summary"]["r_2000"]["avg"] == round((1.5 - 2.0 + 0.0) / 3, 2)
    assert res["summary"]["r_2000"]["win_rate"] == 33.3
    assert res["summary"]["by_date"][0]["n"] == 3
    assert res["ultra_events"] == 3 and res["loose_events"] == 1
    # 맨 앞 키가 summary 여야 한다(하루 통합이 메인)
    keys = [k for k in res if k in ("dates", "summary", "sessions", "loose")]
    assert keys[0] == "dates" and keys[1] == "summary"


# ------------------------------------------------------------------ f) run()
def test_run_shape(monkeypatch=None):
    fake_pool = {DAY: [{"code": "000001", "name": "가짜", "market": "KOSPI", "tv": 1e10}]}

    def fake_process(code, name, market, dates, **kw):
        return {"code": code, "name": name, "market": market, "events": [_ev()],
                "range": [DAY, DAY], "error": "", "checked": 1, "miss": {}}

    old_pool, old_proc = ultra_bt.select_pool, ultra_bt.process_code
    ultra_bt.select_pool = lambda *a, **k: fake_pool
    ultra_bt.process_code = fake_process
    try:
        res = ultra_bt.run(dates=[DAY], limit=100, pages=20, save=True)
    finally:
        ultra_bt.select_pool, ultra_bt.process_code = old_pool, old_proc
    assert res["ok"] is True, res
    assert res["summary"]["n"] == 1
    assert res["date_range_1m"] == {"min": DAY, "max": DAY}
    assert res["codes"] == 1 and res["pool"][DAY] == 1
    assert ultra_bt.load_latest()["summary"]["n"] == 1


# ------------------------------------------------------------------ g) 서버 API
def test_server_endpoints(monkeypatch=None):
    canned = ultra_bt.build_result([DAY], [_ev()], {"pages": 20})
    canned["saved"] = ultra_bt.save_result(canned)

    def fake_run(**kw):
        if kw.get("report"):
            kw["report"](phase="codes", done=1, total=1, caught=1,
                         dates=[DAY], date_range={"min": DAY, "max": DAY})
        return canned

    old = ultra_bt.run
    ultra_bt.run = fake_run
    try:
        c = server.app.test_client()
        r = c.post("/api/ultra_bt_bg", json={"dates": [DAY], "limit": 100})
        assert r.status_code == 200 and r.get_json()["ok"] is True
        for _ in range(50):
            st = c.get("/api/ultra_bt_status").get_json()["ubt"]
            if not st["running"]:
                break
            time.sleep(0.02)
        assert st["running"] is False
        assert st["error"] == ""
        assert st["caught"] == 1
        assert st["date_range"]["min"] == DAY
        out = c.get("/api/ultra_bt_result").get_json()
        assert out["ok"] is True
        assert out["result"]["summary"]["n"] == 1
        assert set(out["result"]["sessions"]) == {"pre", "reg", "after"}
    finally:
        ultra_bt.run = old


def main():
    fns = [(k, v) for k, v in sorted(globals().items()) if k.startswith("test_")]
    bad = 0
    for name, fn in fns:
        try:
            fn()
            print(f"  ✅ {name}")
        except AssertionError as e:
            bad += 1
            print(f"  ❌ {name} — {e}")
        except Exception as e:  # noqa: BLE001
            bad += 1
            print(f"  💥 {name} — {type(e).__name__}: {e}")
    print(f"\n{len(fns) - bad}/{len(fns)} 통과")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
