"""🧱 직하위 장기 5선(111·222·333·444·555) 역배열 — 스위치 · 배지 · 봉 수 단위 테스트.

사용자 요구(2026-12-12): 시뮬레이션(`work/po_sim/report_short_long_53_105.md`)에서
**직하위(5분·3분) 장기 5선 역배열**이 143건 +2.40%(승률 76.2%) vs 혼조 66건 +0.91%
(p=0.006)로 유일하게 유의미했으므로 ⚡ 초단타 안전픽·🤖 자동매매에 **기본 ON** 조건으로 넣는다.

규칙(시뮬레이션과 100% 동일):
  장기 5선 = 8가중 이평 111·222·333·444·555
  역배열 = `111 < 222 < 333 < 444 < 555` (짧은 선이 아래) — 동률·엇갈림은 혼조
  · 트리거 짝의 **직하위 프레임**만 본다 — 10↔5 → 5분 · 5↔3 → 3분
  · 555봉 미만(신규상장 등)은 판정 불가 → 스위치 ON 이면 차단(안전한 쪽)

검증 항목
 a) engine.long5_align / long5_reverse / long5_reason — 역/정/혼조 · 555봉 경계 · 과거 시점(idx)
 b) ultra_safe_ok · ultra_flags — lower_long5_filter ON/OFF · 혼조·정배열·봉부족 차단
 c) analyze / htf_map — 직하위 장기 5선이 결과·map(`l3`·`l5`)에 실린다
 d) server._row_from_result · /api/load · 상세 — long5 상태와 필터 결과
 e) trader — 설정 기본값 ON · 저장/복원 · judge 게이트 · 제외 사유 문구 · 스위치 OFF면 통과
 f) ws_feed — 3분봉을 555봉 이상 들고 판정한다(프리로드 tic·보관 상한)
 g) ultra_bt.Series.long5 — 과거 시점 장기 5선 판정과 봉 부족 처리

실행:  python3 tests/test_long5.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-l5-"))
os.environ["KIWOOM_API_GAP"] = "0.05"
os.environ.setdefault("RADAR_AUTH", "off")

import engine  # noqa: E402
import server  # noqa: E402
import trader  # noqa: E402
import ultra_bt  # noqa: E402
import ws_feed  # noqa: E402

import test_ultra as tu  # noqa: E402
import test_trader as ttr  # noqa: E402
import test_ws_feed as twf  # noqa: E402

KST = engine.KST
START = dt.date(2026, 9, 1)
BASE = int(dt.datetime.combine(START, dt.time(9, 0), tzinfo=KST).timestamp())


def bars(n=700, step_min=3, start=10000.0, drift=-1.0, vol=1000.0):
    """n봉 — drift<0 이면 하락(역배열), >0 이면 상승(정배열)."""
    out = []
    for i in range(n):
        p = start + i * drift
        out.append({"t": BASE + i * step_min * 60, "o": p, "h": p + 0.5,
                    "l": p - 0.5, "c": p, "v": vol})
    return out


# ------------------------------------------------------------------- a)
def test_long5_align_states():
    down = bars(700, drift=-1.0)
    up = bars(700, drift=+1.0)
    flat = bars(700, drift=0.0)
    assert engine.LONG5_MA == (111, 222, 333, 444, 555)
    assert engine.LONG5_MIN_BARS == 555
    assert engine.long5_align(engine.WeightedMA(down)) == engine.ALIGN_REV
    assert engine.long5_reverse(down) is True
    assert engine.long5_align(up) == engine.ALIGN_FWD
    assert engine.long5_reverse(up) is False
    assert engine.long5_align(flat) == engine.ALIGN_MIX
    assert engine.long5_reverse(flat) is False
    # 봉 리스트·WeightedMA 둘 다 받는다
    assert engine.long5_align(engine.WeightedMA(down)) == engine.long5_align(down)
    print("  ✓ (a-1) 111<222<333<444<555 = 역배열 · 반대는 정배열 · 평평하면 혼조")


def test_long5_needs_555_bars():
    """555봉 미만은 판정 불가 → False + 사유(봉 부족)."""
    short = bars(554, drift=-1.0)
    assert engine.long5_align(short) is None
    assert engine.long5_reverse(short) is False
    why = engine.long5_reason(short)
    assert why == f"봉 부족 (554봉 < {engine.LONG5_MIN_BARS}봉)", why
    assert engine.long5_reverse(bars(555, drift=-1.0)) is True     # 정확히 555봉이면 판정
    assert engine.long5_align([]) is None and engine.long5_reverse(None) is False
    info = engine.long5_info(short)
    assert info["long5_align"] is None and info["long5_reverse"] is False
    assert info["long5_bars"] == 554 and "부족" in info["long5_why"]
    print("  ✓ (a-2) 555봉 경계 — 554봉은 판정 불가·False·사유 / 555봉은 판정")


def test_long5_past_index():
    """과거 봉 시점(idx)으로도 판정한다 — 백테스트용."""
    down = bars(700, drift=-1.0)
    wm = engine.WeightedMA(down)
    assert engine.long5_align(wm, 600) == engine.ALIGN_REV
    assert engine.long5_align(wm, 500) is None          # 그 시점 501봉 < 555
    assert engine.long5_align(wm, -5) is None and engine.long5_align(wm, 9999) is None
    print("  ✓ (a-3) 과거 시점 판정 — 501봉 시점은 판정 불가, 범위 밖은 None")


# ------------------------------------------------------------------- b)
def test_ultra_switch_lower_long5():
    ok = engine.ultra_safe_ok
    full = tu._htf(*engine.ULTRA_HTF_TFS)
    assert engine.ULTRA_SUB_LONG5 == {"10_5": "l5", "5_3": "l3"}
    # 역배열 → 통과
    assert ok(["5_3"], full, 1.0, "rev", 5.0, daily_gap=0.5) is True
    assert ok(["10_5"], full, 1.0, "rev", 5.0, daily_gap=0.5) is True
    # 혼조·정배열·판정 불가(None) → 차단
    for v in (engine.ALIGN_MIX, engine.ALIGN_FWD, None):
        assert ok(["5_3"], tu._htf(*engine.ULTRA_HTF_TFS, l5={"l3": v}),
                  1.0, "rev", 5.0, daily_gap=0.5) is False, v
        assert engine.ultra_trigger_ok(["5_3"], tu._htf(*engine.ULTRA_HTF_TFS,
                                                       l5={"l3": v})) == [], v
    # 다른 프레임의 장기선은 그 짝의 기준이 아니다 (5↔3 은 l3)
    assert ok(["5_3"], tu._htf(*engine.ULTRA_HTF_TFS, l5={"l5": engine.ALIGN_MIX}),
              1.0, "rev", 5.0, daily_gap=0.5) is True
    assert ok(["10_5"], tu._htf(*engine.ULTRA_HTF_TFS, l5={"l5": engine.ALIGN_MIX}),
              1.0, "rev", 5.0, daily_gap=0.5) is False
    # 스위치 OFF — 혼조여도 통과하고, 다른 조건은 그대로 본다
    assert ok(["5_3"], tu._htf(*engine.ULTRA_HTF_TFS, l5={"l3": engine.ALIGN_MIX}),
              1.0, "rev", 5.0, daily_gap=0.5, lower_long5_filter=False) is True
    assert ok(["5_3"], full, 3.5, "rev", 5.0, daily_gap=0.5,
              lower_long5_filter=False) is False      # 등락 +3% 조건 유지
    # ultra_flags — 스위치는 두 모드에 똑같이 적용된다
    mix = tu._htf(*engine.ULTRA_HTF_TFS, l5={"l3": engine.ALIGN_MIX})
    assert engine.ultra_flags(["5_3"], mix, 1.0, "rev", 5.0, daily_gap=0.2) == (False, False)
    assert engine.ultra_flags(["5_3"], mix, 1.0, "rev", 5.0, daily_gap=0.2,
                              lower_long5_filter=False) == (True, True)
    assert engine.ultra_flags(["5_3"], full, 1.0, "rev", 5.0, daily_gap=-3.0) == (False, True)
    print("  ✓ (b) 직하위 장기5 역배열만 통과 · 혼조/정/판정불가 차단 · 스위치 OFF면 통과")


def test_long5_state_for_badge():
    full = tu._htf(*engine.ULTRA_HTF_TFS)
    assert engine.ultra_long5_state(["5_3"], full) == engine.ALIGN_REV
    assert engine.ultra_long5_state(["5_3"], tu._htf(*engine.ULTRA_HTF_TFS,
                                                     l5={"l3": engine.ALIGN_MIX})) == engine.ALIGN_MIX
    assert engine.ultra_long5_state(["15_10"], full) is None      # 트리거 아님
    assert engine.ultra_long5_state([], {}) is None
    print("  ✓ (b-2) 배지용 한 값 — 통과 짝 우선 · 트리거 없으면 None")


# ------------------------------------------------------------------- c)
def test_analyze_and_htf_map_carry_long5():
    down3 = bars(700, step_min=3, drift=-1.0)
    down5 = bars(700, step_min=5, drift=-1.0)
    r = engine.analyze(down5, down3, pairs=engine.PAIRS_5_3, chart_points=0,
                       hi_min=5, lo_min=3)
    assert r["long5_align_low"] == engine.ALIGN_REV, r.get("long5_align_low")
    res = {"tf_5_3": {"htf_align": engine.ALIGN_REV,
                      "htf_align_low": engine.ALIGN_REV,
                      "ema_align_low": engine.EMA_BEAR,
                      "long5_align_low": engine.ALIGN_REV},
           "tf_10_5": {"htf_align": engine.ALIGN_REV,
                       "htf_align_low": engine.ALIGN_REV,
                       "ema_align_low": engine.EMA_BEAR,
                       "long5_align_low": engine.ALIGN_MIX}}
    m = engine.htf_map(res)
    assert m["l3"] == engine.ALIGN_REV and m["l5"] == engine.ALIGN_MIX, m
    assert m["l1"] is None
    assert engine.htf_map({"tf_5_3": {"htf_align": "mix"}})["l3"] is None
    # 짧은 봉에서는 판정 불가(None)
    short = engine.analyze(bars(200, step_min=5, drift=-1.0), bars(200, step_min=3, drift=-1.0),
                           pairs=engine.PAIRS_5_3, chart_points=0, hi_min=5, lo_min=3)
    assert short["long5_align_low"] is None
    print("  ✓ (c) analyze·htf_map — 직하위 장기5 배열이 l3·l5 로 실린다(부족하면 None)")


# ------------------------------------------------------------------- d)
def test_row_and_api_carry_long5():
    ttr.fresh()
    res = tu._ultra_res()          # 스캔 결과 모양(hits 에 gap·room 까지)
    row = server._row_from_result(res, "장기5", "KOSPI", "000201")
    assert row["long5"] == engine.ALIGN_REV and row["ultra"] == 1, row

    mix = tu._ultra_res()
    mix["tf_5_3"]["long5_align_low"] = engine.ALIGN_MIX
    row2 = server._row_from_result(mix, "장기5혼조", "KOSPI", "000202")
    assert row2["long5"] == engine.ALIGN_MIX and row2["ultra"] == 0, row2

    few = tu._ultra_res()
    few["tf_5_3"]["long5_align_low"] = None
    row3 = server._row_from_result(few, "장기5부족", "KOSPI", "000203")
    assert row3["long5"] is None and row3["ultra"] == 0, row3

    c = server.app.test_client()
    run = "20261212190000-l5"
    with server._db_lock, server._conn() as conn:
        conn.execute("INSERT OR REPLACE INTO runs(run,started_at,total,scanned,finished,mode) "
                     "VALUES(?,?,?,?,1,'top200')", (run, server._now_iso(), 3, 3))
        for r in (row, row2, row3):
            server._store_row(conn, run, r)
    body = c.get("/api/load?mode=top200").get_json()
    got = {h[0]: h for h in body["scan"]["hits"]}
    assert got["000201"][18] == engine.ALIGN_REV, got["000201"]
    assert got["000202"][18] == engine.ALIGN_MIX, got["000202"]
    assert got["000203"][18] is None, got["000203"]
    assert body["scan"]["long5_rev_count"] == 1, body["scan"]
    # 상세 payload 의 TF 블록에도 실린다
    p = server._detail_payload(res, "000201", "장기5", "KOSPI")
    assert p["long5"] == engine.ALIGN_REV
    assert p["tf_5_3"]["long5_align_low"] == engine.ALIGN_REV
    print("  ✓ (d) 스캔 행·/api/load[18]·상세 — long5 상태·개수·필터 결과")


# ------------------------------------------------------------------- e)
def test_trader_setting_and_gate():
    ttr.fresh()
    assert trader.DEFAULTS["lower_long5_filter"] is True
    assert trader.settings()["lower_long5_filter"] is True
    assert trader.normalize_settings({})["lower_long5_filter"] is True
    assert trader.normalize_settings({"lower_long5_filter": "off"})["lower_long5_filter"] is False
    assert "lower_long5_filter" in trader.BOOL_KEYS
    # 옛 설정 파일(키 없음)은 기본 ON 으로 채운다
    assert trader.normalize_settings({"require_daily_support": True})["lower_long5_filter"] is True

    res = ttr.ultra_res()
    j = trader.judge(res)
    assert j["ultra"] is True and j["long5"] == engine.ALIGN_REV and j["long5_ok"] is True, j

    mix = ttr.ultra_res()
    mix["tf_5_3"]["long5_align_low"] = engine.ALIGN_MIX
    j2 = trader.judge(mix)
    assert j2["ultra"] is False and j2["ultra_raw"] is False, j2
    assert j2["long5"] == engine.ALIGN_MIX and j2["long5_ok"] is False, j2
    why = trader._skip_reason(mix, j2)
    assert "3분 장기5 혼조" in why and "직하위 장기5 미역배열" in why, why

    few = ttr.ultra_res()
    few["tf_5_3"]["long5_align_low"] = None
    j3 = trader.judge(few)
    assert j3["ultra"] is False and "555봉" in trader._skip_reason(few, j3), why

    # 스위치 OFF — 혼조여도 안전픽(다른 조건은 그대로)
    trader.update_settings({"lower_long5_filter": False})
    j4 = trader.judge(mix)
    assert j4["ultra"] is True, j4
    assert trader.judge(ttr.ultra_res())["ultra"] is True
    # 다시 켜면 차단 — 설정은 저장·복원된다
    trader.update_settings({"lower_long5_filter": True})
    assert trader.judge(mix)["ultra"] is False
    trader.reload()
    assert trader.settings()["lower_long5_filter"] is True
    print("  ✓ (e) 설정 기본 ON·저장/복원 · judge 게이트 · 사유 문구 · OFF면 통과")


# ------------------------------------------------------------------- f)
def test_ws_feed_keeps_555_bars_for_3m():
    from test_ws_feed import seeded_feed
    assert ws_feed.LONG5_MIN_BARS == engine.LONG5_MIN_BARS
    assert ws_feed.MAX_BARS[3] >= engine.LONG5_MIN_BARS      # 3분봉 보관 상한 ≥ 555
    assert ws_feed.MAX_BARS[5] >= engine.LONG5_MIN_BARS
    assert "3" in dict(trader.WS_PRELOAD_TICS)               # 3분봉을 직접 받아 온다
    assert dict(trader.WS_PRELOAD_TICS)["3"] >= 1
    f = seeded_feed("005930", fake_5_3=True)
    res = f.judge("005930")
    assert res["bars"]["3"] >= engine.LONG5_MIN_BARS, res["bars"]
    assert res["tf_5_3"]["long5_align_low"] == engine.ALIGN_REV, \
        res["tf_5_3"].get("long5_align_low")
    assert res["tf_10_5"]["long5_align_low"] == engine.ALIGN_REV
    assert trader.judge(res)["ultra"] is True
    # 1분봉만으로 만든 3분봉(약 300봉)은 장기 5선을 못 채운다 — 그래서 직접 받는다
    short = ws_feed.Feed()
    short.seed("005930", "3", ws_feed.resample(twf.build_1m()[-900:], 3))
    assert len(short.series("005930", 3)) < engine.LONG5_MIN_BARS
    print("  ✓ (f) 3분봉 555봉 이상 확보(직접 프리로드·보관 상한) · 실시간 판정에 실린다")


# ------------------------------------------------------------------- g)
def test_ultra_bt_series_long5():
    ser = ultra_bt.Series(bars(700, step_min=3, drift=-1.0), 3)
    k = ser.n - 1
    t_last = ser.ts[k] + 3 * 60
    assert ser.long5(t_last) == engine.ALIGN_REV
    assert ultra_bt.Series(bars(700, step_min=3, drift=+1.0), 3).long5(t_last) == engine.ALIGN_FWD
    short = ultra_bt.Series(bars(500, step_min=3, drift=-1.0), 3)
    assert short.long5(short.ts[short.n - 1] + 180) is None
    print("  ✓ (g) ultra_bt 과거 시점 장기5 — 700봉 역/정 · 500봉 판정 불가")


# ------------------------------------------------------------------- 실행
def main():
    fns = [test_long5_align_states, test_long5_needs_555_bars, test_long5_past_index,
           test_ultra_switch_lower_long5, test_long5_state_for_badge,
           test_analyze_and_htf_map_carry_long5, test_row_and_api_carry_long5,
           test_trader_setting_and_gate, test_ws_feed_keeps_555_bars_for_3m,
           test_ultra_bt_series_long5]
    for fn in fns:
        fn()
    print(f"\n🧱 직하위 장기 5선(111~555) 역배열 — {len(fns)}개 검증 통과")


if __name__ == "__main__":
    main()
