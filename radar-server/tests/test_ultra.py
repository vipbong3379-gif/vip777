"""짝선 레이더 — ⚡ 초단타 안전픽 · 🔗 도미노 연쇄 단위 테스트.

사용자 요구(2026-12-11 키움 10일 검증으로 확정):
  진입 = `10↔5`·`5↔3` 중 하나라도 당일 첫 돌파 + **그 직하위 8가중 3선(11·22·55) 역배열**
        + **같은 프레임 일반 EMA(5·20·60) 역배열**
        (10↔5→5분 · 5↔3→3분) + `15·30·60분` 8가중 **모두 역배열**
        + 당일 등락 **+3% 미만** + **일봉 정배열 제외** + 당일 거래대금 **3.6억↑**
  2026-12-12 사용자 확정 — **`3↔1` 은 트리거에서 제외**(3↔1 만 돌파하면 안전픽 아님).
  배지 = 카드마다 `🔗 연쇄 N/4` (10↔5·15↔10·30↔15·60↔30 중 몇 개 붙었나)

검증 항목
 a) htf_align: 상승 봉열 = fwd · 하락 봉열 = rev · 널뛰기 = mix · 55봉 미만 = None
 b) domino_count: 붙은 상위 TF 개수(0~4)와 목록(10↔5 → 60↔30 순)
 c) ultra_safe_ok 조합 — 트리거·HTF 역배열·등락 +3%·일봉 배열·거래대금 경계
 c-2) 직하위 8가중 3선 역배열 — 10↔5→5분 · 5↔3→3분, 정/혼/판정 불가 차단 · OR
 c-2b) `3↔1` 만 돌파한 경우는 1분봉 배열이 완벽해도 **차단** (트리거 제외 회귀 테스트)
 c-3) 일반 EMA(5·20·60) — bear/bull/mix/None · 단순평균 씨앗
 c-4) 직하위 EMA 역배열까지 둘 다 만족해야 통과 (8가중만 역배열이면 차단)
 d) analyze()/_run_plan 결과마다 htf_align 이 실린다 (9개 TF 전부)
 e) 실시간 스캔 행(_row_from_result) → /api/load 배열 [.., hits, align, rec, chg,
    domino, domino_tfs, ultra] 로 나간다 · 옛 기록은 빈 값으로 안전
 f) 백테스트 stocks[] 에도 domino·domino_tfs·ultra·htf 가 실린다

실행:  python3 tests/test_ultra.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-ultra-"))

import engine  # noqa: E402
import backtest  # noqa: E402
os.environ.setdefault("RADAR_AUTH", "off")   # 🔐 입장 잠금은 테스트에서 끔(test_auth.py 만 켬)

import server  # noqa: E402

KST = engine.KST
TODAY = dt.date(2026, 12, 10)


def ts(day, hh, mm=0):
    return int(dt.datetime.combine(day, dt.time(hh, mm), tzinfo=KST).timestamp())


def series(closes, tic=5):
    """종가 목록 -> 봉 목록 (시가·고·저 = 종가)."""
    return [{"t": ts(TODAY, 8) + i * tic * 60, "o": c, "h": c, "l": c, "c": float(c),
             "v": 1000.0} for i, c in enumerate(closes)]


# ------------------------------------------------------------------ a)
def test_htf_align_states():
    up = series([100 + i for i in range(70)])          # 계속 상승
    down = series([200 - i for i in range(70)])        # 계속 하락
    # 35봉 횡보 → 10봉 급등 → 10봉 다시 횡보: MA11 은 낮고 MA22 는 높다(혼조)
    spike = series([100] * 35 + [200] * 10 + [100] * 10)
    assert engine.htf_align(engine.WeightedMA(up)) == engine.ALIGN_FWD, "상승 → 정배열"
    assert engine.htf_align(engine.WeightedMA(down)) == engine.ALIGN_REV, "하락 → 역배열"
    assert engine.htf_align(engine.WeightedMA(spike)) == engine.ALIGN_MIX, "급등 뒤 꺾임 → 혼조"
    assert engine.htf_align(engine.WeightedMA(series([100] * 50))) is None, "55봉 미만 → None"

    class _Stub:
        def ma(self, n, idx=None):
            return None

    assert engine.htf_align(_Stub()) is None
    print("  ✓ (a) 상승 fwd · 하락 rev · 급등 뒤 꺾임 mix · 55봉 미만 None")


# ------------------------------------------------------------------ b)
def test_domino_count():
    assert engine.DOMINO_TFS == ("10_5", "15_10", "30_15", "60_30")
    assert engine.DOMINO_MAX == 4
    assert engine.domino_count([]) == (0, [])
    assert engine.domino_count(["5_3", "3_1"]) == (0, [])          # 초단타는 연쇄 밖
    assert engine.domino_count(["120_60", "10_5"]) == (1, ["10_5"])
    assert engine.domino_count(["60_30", "15_10"]) == (2, ["15_10", "60_30"])
    assert engine.domino_count(["10_5", "15_10", "30_15", "60_30", "5_3"]) == \
        (4, ["10_5", "15_10", "30_15", "60_30"])
    print("  ✓ (b) 연쇄 0~4 · 10↔5 → 60↔30 순서")


# ------------------------------------------------------------------ c)
def _htf(*rev, **kw):
    """15·30·60 은 rev 로, 직하위 프레임(m1·m3·m5)·EMA(e1·e3·e5)·장기5선(l1·l3·l5)은 기본 통과값.

    sub={"m5": "fwd"} 로 직하위 8가중 3선 배열을, ema={"e5": "mix"} 로
    직하위 EMA(5·20·60) 배열을, l5={"l5": "mix"} 로 직하위 장기 5선(111~555) 배열을
    바꿔 차단 케이스를 만든다.
    """
    base = {t: engine.ALIGN_FWD for t in engine.ULTRA_HTF_TFS}
    for t in rev:
        base[t] = engine.ALIGN_REV
    for k in ("m1", "m3", "m5"):
        base[k] = engine.ALIGN_REV
    for k in ("e1", "e3", "e5"):
        base[k] = engine.EMA_BEAR
    for k in ("l1", "l3", "l5"):
        base[k] = engine.ALIGN_REV
    base.update(kw.get("sub") or {})
    base.update(kw.get("ema") or {})
    base.update(kw.get("l5") or {})
    return base


def _ok(tfs, htf, chg, daily, tv=None, today_break=True, daily_gap=5.0,
        require_daily_support=True):
    """ultra_safe_ok 호출 도우미 — 🛡️ 바닥지지 갭을 기본 통과값(+5%)으로 둔다.

    바닥지지 자체 경계는 test_daily_support_* 에서 따로 본다.
    """
    return engine.ultra_safe_ok(tfs, htf, chg, daily, tv, today_break,
                               daily_gap=daily_gap,
                               require_daily_support=require_daily_support)


def test_ultra_safe_matrix():
    ok = _ok
    full = _htf(*engine.ULTRA_HTF_TFS)
    # ① 5↔3 첫 돌파 + ② 15·30·60 역배열 + ③ 등락 +1% + ④ 일봉 역배열 + ⑤ 5억
    assert ok(["5_3"], full, 1.0, "rev", 5.0) is True
    # 3↔1 은 트리거가 아니다 (2026-12-12 3↔1 제거) — 1분봉 배열이 완벽해도 차단
    assert ok(["3_1"], full, -2.0, "mix", 3.6) is False
    assert engine.ULTRA_TRIGGER_TFS_OLD == ("10_5", "5_3", "3_1")
    # 10↔5 도 트리거 (2026-12-11 키움 10일 검증으로 추가)
    assert ok(["10_5"], full, 1.0, "rev", 5.0) is True
    # ① 트리거가 아닌 짝만 있으면 제외 (15↔10·30↔15·60↔30)
    assert ok(["15_10", "30_15", "60_30"], full, 1.0, "rev", 50.0) is False
    # ② 15·30·60 중 하나라도 역배열이 아니면 제외
    for t in engine.ULTRA_HTF_TFS:
        assert ok(["5_3"], _htf(*[x for x in engine.ULTRA_HTF_TFS if x != t]),
                  1.0, "rev", 50.0) is False, t
    # htf 정보 자체가 없으면 제외
    assert ok(["5_3"], {}, 1.0, "rev", 50.0) is False
    # ③ 등락 +3.0% 는 제외, +2.99% 는 통과
    assert ok(["5_3"], full, 3.0, "rev", 50.0) is False
    assert ok(["5_3"], full, 2.99, "rev", 50.0) is True
    assert ok(["5_3"], full, None, "rev", 50.0) is False
    # ④ 일봉 정배열·판정 불가는 제외
    assert ok(["5_3"], full, 1.0, "fwd", 50.0) is False
    assert ok(["5_3"], full, 1.0, None, 50.0) is False
    # ⑤ 거래대금 3.6억 경계
    assert ok(["5_3"], full, 1.0, "rev", 3.59) is False
    assert ok(["5_3"], full, 1.0, "rev", 3.6) is True
    assert ok(["5_3"], full, 1.0, "rev", None) is False
    # 당일 첫 돌파가 아니면 제외
    assert ok(["5_3"], full, 1.0, "rev", 50.0, today_break=False) is False
    print("  ✓ (c) 트리거·15·30·60 역배열·등락 +3%·일봉·3.6억 경계 전부 맞음")


# ------------------------------------------------- c-2) 직하위 3선 역배열
def test_ultra_trigger_sub_frame():
    """10↔5 → 5분 · 5↔3 → 3분 의 3선(11·22·55) 역배열이 함께 필요하다."""
    ok = _ok
    full = _htf(*engine.ULTRA_HTF_TFS)
    assert engine.ULTRA_TRIGGER_TFS == ("10_5", "5_3")
    assert engine.ULTRA_SUB_TF == {"10_5": "m5", "5_3": "m3"}

    # ① 10↔5 첫 돌파 + 5분 역배열 → 통과
    assert ok(["10_5"], full, 1.0, "rev", 5.0) is True
    assert engine.ultra_trigger_ok(["10_5"], full) == ["10_5"]

    # ② 5분이 정배열·혼조·판정 불가 → 차단
    for al in (engine.ALIGN_FWD, engine.ALIGN_MIX, None):
        assert ok(["10_5"], _htf(*engine.ULTRA_HTF_TFS, sub={"m5": al}),
                  1.0, "rev", 5.0) is False, al
        assert engine.ultra_trigger_ok(["10_5"], _htf(*engine.ULTRA_HTF_TFS,
                                                     sub={"m5": al})) == [], al

    # ③ 다른 프레임이 역배열이어도 그 짝의 직하위가 아니면 차단 (5↔3 은 3분)
    assert ok(["5_3"], _htf(*engine.ULTRA_HTF_TFS, sub={"m3": "fwd"}),
              1.0, "rev", 5.0) is False
    assert ok(["5_3"], _htf(*engine.ULTRA_HTF_TFS, sub={"m5": "rev"}),
              1.0, "rev", 5.0) is True          # 5분이 rev 라도 5↔3 의 기준은 3분
    # ③-b 3↔1 만 돌파 — 1분봉 배열(m1)이 역배열이어도 트리거가 아니라서 차단
    assert ok(["3_1"], full, 1.0, "rev", 5.0) is False
    assert ok(["3_1"], _htf(*engine.ULTRA_HTF_TFS, sub={"m1": "mix"}),
              1.0, "rev", 5.0) is False
    assert engine.ultra_trigger_ok(["3_1"], full) == []
    assert engine.ultra_trigger_parts(["3_1"], full) == []

    # ④ 두 쌍이 함께 잡혔을 때 — 하나만 직하위 역배열이어도 통과 (OR)
    h = _htf(*engine.ULTRA_HTF_TFS, sub={"m5": "fwd", "m3": "rev"})
    assert ok(["10_5", "5_3"], h, 1.0, "rev", 5.0) is True
    assert engine.ultra_trigger_ok(["10_5", "5_3"], h) == ["5_3"]

    # ⑤ 상위 15·30·60 역배열은 여전히 필수
    assert ok(["10_5"], _htf("30_15", "60_30"), 1.0, "rev", 5.0) is False

    # ⑥ htf_map 이 직하위 프레임 배열(m1·m3·m5)과 EMA 배열(e1·e3·e5)까지 넘긴다
    res = {key: {"htf_align": engine.ALIGN_REV, "htf_align_low": engine.ALIGN_REV,
                 "ema_align_low": engine.EMA_BEAR}
           for key, _lab, _h, _l in engine.TF_SPECS}
    m = engine.htf_map(res)
    assert m["10_5"] == engine.ALIGN_REV and m["m5"] == engine.ALIGN_REV
    assert m["m3"] == engine.ALIGN_REV and m["m1"] == engine.ALIGN_REV
    assert m["e5"] == engine.EMA_BEAR and m["e3"] == engine.EMA_BEAR
    assert m["e1"] == engine.EMA_BEAR
    assert engine.htf_map({"tf_10_5": {"htf_align": "mix"}})["m5"] is None
    print("  ✓ (c-2) 10↔5→5분 · 5↔3→3분 직하위 3선 역배열 · 정/혼/불가 차단 · 3↔1 차단")


# ------------------------------------------------- c-3) 직하위 EMA(5·20·60) 역배열
def test_ema_series_and_align():
    """일반 EMA(5·20·60) — 하락 봉열이면 bear · 상승 봉열이면 bull · 60봉 미만 None."""
    down = [200 - i for i in range(70)]
    up = [100 + i for i in range(70)]
    flat = [100] * 70
    assert engine.EMA_PERIODS == (5, 20, 60)
    assert engine.ema_align(down) == engine.EMA_BEAR
    assert engine.ema_align(up) == engine.EMA_BULL
    assert engine.ema_align(flat) == engine.EMA_MIX
    assert engine.ema_align(down[:59]) is None          # 60봉 미만 → 판정 불가
    assert engine.ema_align([]) is None
    # 횡보 → 급등 → 눌림: EMA5 만 높아져 혼조(EMA20 < EMA60)
    assert engine.ema_align([100] * 40 + [200] * 10 + [150] * 10) == engine.EMA_MIX
    # ema_series: 앞 period-1 봉은 None, 첫 값은 단순평균 씨앗
    s = engine.ema_series([10, 20, 30, 40, 50, 60], 5)
    assert s[:4] == [None] * 4 and s[4] == 30.0, s
    assert abs(s[5] - (60 * (2 / 6.0) + 30 * (4 / 6.0))) < 1e-9, s
    assert engine.ema_series([10, 20], 5) == [None, None]
    print("  ✓ (c-3) EMA(5·20·60) bear/bull/mix/None · 단순평균 씨앗")


def test_ultra_trigger_ema_sub_frame():
    """직하위 8가중 3선이 역배열이어도 EMA(5·20·60)가 역배열이 아니면 차단, 둘 다면 통과."""
    ok = _ok
    full = _htf(*engine.ULTRA_HTF_TFS)
    assert engine.ULTRA_SUB_EMA == {"10_5": "e5", "5_3": "e3"}

    # ① 둘 다 역배열 → 통과
    assert ok(["10_5"], full, 1.0, "rev", 5.0) is True
    # ② 8가중 3선은 역배열인데 EMA 가 정배열·혐조·판정 불가 → 차단
    for ea in (engine.EMA_BULL, engine.EMA_MIX, None):
        assert ok(["10_5"], _htf(*engine.ULTRA_HTF_TFS, ema={"e5": ea}),
                  1.0, "rev", 5.0) is False, ea
        assert engine.ultra_trigger_ok(["10_5"],
                                       _htf(*engine.ULTRA_HTF_TFS, ema={"e5": ea})) == [], ea
    # ③ EMA 는 bear 지만 8가중 3선이 정배열 → 차단
    assert ok(["10_5"], _htf(*engine.ULTRA_HTF_TFS, sub={"m5": engine.ALIGN_FWD}),
              1.0, "rev", 5.0) is False
    # ④ 다른 프레임의 EMA 는 그 짝의 기준이 아니다 (5↔3 은 e3)
    assert ok(["5_3"], _htf(*engine.ULTRA_HTF_TFS, ema={"e3": engine.EMA_BULL}),
              1.0, "rev", 5.0) is False
    assert ok(["5_3"], _htf(*engine.ULTRA_HTF_TFS, ema={"e5": engine.EMA_MIX}),
              1.0, "rev", 5.0) is True
    # ④-b 3↔1 은 트리거가 아니다 (EMA(e1) 가 역배열이어도 무관)
    assert ok(["3_1"], _htf(*engine.ULTRA_HTF_TFS, ema={"e1": engine.EMA_BEAR}),
              1.0, "rev", 5.0) is False
    # ⑤ 두 쌍 중 하나만 둘 다 만족해도 통과 (OR)
    h = _htf(*engine.ULTRA_HTF_TFS, ema={"e5": engine.EMA_BULL, "e3": engine.EMA_BEAR})
    assert ok(["10_5", "5_3"], h, 1.0, "rev", 5.0) is True
    assert engine.ultra_trigger_ok(["10_5", "5_3"], h) == ["5_3"]
    # ⑥ 제외 사유를 위한 내역 — 어느 쪽에서 막혔는지 보인다
    parts = engine.ultra_trigger_parts(["10_5"], _htf(*engine.ULTRA_HTF_TFS,
                                                      ema={"e5": engine.EMA_MIX}))
    assert parts == [{"tf": "10_5", "min": 5, "line": engine.ALIGN_REV,
                      "ema": engine.EMA_MIX, "long5": engine.ALIGN_REV}], parts
    print("  ✓ (c-4) 직하위 EMA(5·20·60) 역배열까지 둘 다 만족해야 통과 · 정/혼/불가 차단")


# ------------------------------------------------------------------ d)
def test_run_plan_carries_htf_align():
    import test_backtest as tbt
    ct = int(dt.datetime.combine(tbt.TARGET, dt.time(15, 30), tzinfo=KST).timestamp())
    synth = tbt.synth_set()
    daily = [b for b in tbt.daily_set() if engine._day(b["t"]) < tbt.TARGET]
    sliced = {k + "m": [b for b in synth[k] if b["t"] <= ct] for k in ("5", "10", "15", "30", "60")}
    sliced["1d"] = daily
    res = engine._run_plan({}, sliced, 0, False, mode="kiwoom")
    assert res, "판정 결과가 있어야 한다"
    for key, lab, _hm, _lm in engine.TF_SPECS:
        d = res.get(key)
        if not d:
            continue
        assert "htf_align" in d, (lab, d.keys())
        assert d["htf_align"] in (engine.ALIGN_REV, engine.ALIGN_FWD,
                                  engine.ALIGN_MIX, None), (lab, d["htf_align"])
        assert "htf_align_low" in d, (lab, d.keys())
        assert d["htf_align_low"] in (engine.ALIGN_REV, engine.ALIGN_FWD,
                                      engine.ALIGN_MIX, None), (lab, d["htf_align_low"])
        assert "ema_align_low" in d, (lab, d.keys())
        assert d["ema_align_low"] in (engine.EMA_BEAR, engine.EMA_BULL,
                                      engine.EMA_MIX, None), (lab, d["ema_align_low"])
    print("  ✓ (d) 9개 TF 결과마다 htf_align · htf_align_low · ema_align_low(역/정/혼/None)이 실린다")


# ------------------------------------------------------------------ e)
def _ultra_res(tfs=("5_3",), htf_rev=engine.ULTRA_HTF_TFS, daily="rev",
               price=10100, prev=10000, tv=5.0, daily_gap=5.0):
    res = {"price": price, "prev_close": prev, "source": "kiwoom",
           "daily_align": daily, "ma5": 9000, "ma20": 9500, "ma60": 9900,
           "daily_gap_pct": daily_gap,
           "today_tv_eok": tv, "avg60_tv_eok": 20.0, "tv_ratio_60": 25.0,
           "today_tv_ratio": 25.0, "errors": []}
    for key, lab, _h, _l in engine.TF_SPECS:
        align = engine.ALIGN_REV if lab in htf_rev else None
        res[key] = {"tf": lab, "htf_align": align,
                    # 트리거 짝의 직하위 프레임(10↔5→5분·5↔3→3분) 3선 역배열
                    "htf_align_low": (engine.ALIGN_REV
                                      if lab in tfs and lab in engine.ULTRA_SUB_TF else None),
                    # 같은 프레임의 일반 EMA(5·20·60) 역배열
                    "ema_align_low": (engine.EMA_BEAR
                                      if lab in tfs and lab in engine.ULTRA_SUB_EMA else None),
                    # 🧱 같은 프레임의 장기 5선(111~555) 역배열
                    "long5_align_low": (engine.ALIGN_REV
                                        if lab in tfs and lab in engine.ULTRA_SUB_LONG5 else None),
                    "rows": [], "chart": None, "default_pair": None,
                    "last_high": 10100.0, "last_low": 10000.0, "bars_h": 60, "bars_l": 60,
                    "last_time": "15:30", "today_day": "2026-12-10",
                    "hi_min": 15, "lo_min": 10, "hits_today": 1,
                    "hits": ([{"tf": lab, "n": 11, "n2": 22, "gap": 1.0, "room": 0.5,
                               "new_break": True, "today_break": True}]
                             if lab in tfs else [])}
    return res


def test_row_and_api_payload():
    row = server._row_from_result(_ultra_res(), "초단타", "KOSPI", "000001")
    assert row["domino"] == 0 and row["domino_tfs"] == "", row
    assert row["ultra"] == 1, row
    # 연쇄 2개 + 역배열 3개 → domino 2 · 여전히 ultra
    r2 = server._row_from_result(
        _ultra_res(tfs=("5_3", "15_10", "30_15")), "연쇄", "KOSPI", "000002")
    assert r2["domino"] == 2 and r2["domino_tfs"] == "15_10,30_15", r2
    assert r2["ultra"] == 1
    # 등락 +4% 면 초단타 아님 (연쇄·첫 돌파는 그대로)
    r3 = server._row_from_result(_ultra_res(price=10400), "고등락", "KOSPI", "000003")
    assert r3["ultra"] == 0 and round(r3["chg"], 2) == 4.0
    # 15분이 역배열이 아니면 초단타 아님
    r4 = server._row_from_result(
        _ultra_res(htf_rev=("30_15", "60_30")), "부분역배열", "KOSPI", "000004")
    assert r4["ultra"] == 0
    # 10↔5 첫 돌파 + 5분 직하위 역배열 → 안전픽 / 5분 정배열이면 아님
    r5 = server._row_from_result(_ultra_res(tfs=("10_5",)), "직하위", "KOSPI", "000005")
    assert r5["ultra"] == 1, r5
    bad = _ultra_res(tfs=("10_5",))
    bad["tf_10_5"]["htf_align_low"] = engine.ALIGN_FWD
    r6 = server._row_from_result(bad, "직하위정배열", "KOSPI", "000006")
    assert r6["ultra"] == 0, r6

    c = server.app.test_client()
    run = "20261210183000-777"
    with server._db_lock, server._conn() as conn:
        conn.execute("INSERT OR REPLACE INTO runs(run,started_at,total,scanned,finished,mode) "
                     "VALUES(?,?,?,?,1,'top200')", (run, server._now_iso(), 2, 2))
        server._store_row(conn, run, row)
        server._store_row(conn, run, r2)
        old = dict(row, code="000009", domino=None, domino_tfs=None, ultra=None)
        server._store_row(conn, run, old)
    body = c.get("/api/load?mode=top200").get_json()
    got = {h[0]: h for h in body["scan"]["hits"]}
    assert got["000001"][12] == 0 and got["000001"][13] is None and got["000001"][14] == 1, got["000001"]
    assert got["000002"][12] == 2 and got["000002"][13] == "15_10,30_15", got["000002"]
    assert got["000009"][12] is None and got["000009"][14] is None, got["000009"]
    assert body["scan"]["ultra_count"] == 2, body["scan"]["ultra_count"]
    print("  ✓ (e) 스캔 행 → /api/load [.., chg, domino, domino_tfs, ultra] · 옛 기록 안전")


def test_legacy_db_without_new_columns():
    """옛 DB(domino·domino_tfs·ultra 열 없음)에서도 스캔 저장·목록이 깨지지 않는다."""
    import sqlite3
    import tempfile
    d = tempfile.mkdtemp(prefix="radar-legacy-")
    old_db, old_ready = server.DB_PATH, server._schema_ready
    try:
        server.DB_PATH = os.path.join(d, "old.db")
        server._schema_ready = True          # ALTER 를 건너뛴다 = 새 열이 없는 옛 DB
        with server._db_lock, server._conn() as c:
            c.execute("DROP TABLE IF EXISTS rows")
            c.execute("""CREATE TABLE rows(
                run TEXT, code TEXT, name TEXT, market TEXT, price REAL, prev_close REAL,
                last_time TEXT, hits TEXT, tf120 INTEGER, tf60 INTEGER, err TEXT, ms REAL,
                tfs TEXT, detail TEXT, today_tv_eok REAL, avg60_tv_eok REAL,
                tv_ratio_60 REAL, tv_day TEXT, source TEXT, daily_align TEXT,
                align_ma5 REAL, align_ma20 REAL, align_ma60 REAL, chg REAL, rec INTEGER,
                PRIMARY KEY(run, code))""")
            cols = [r[1] for r in c.execute("PRAGMA table_info(rows)")]
            assert "domino" not in cols and "ultra" not in cols, cols
            c.execute("ALTER TABLE runs ADD COLUMN mode TEXT")
            run = "20261210120000-legacy"
            c.execute("INSERT OR REPLACE INTO runs(run,started_at,total,scanned,finished,mode) "
                      "VALUES(?,?,?,?,1,'top200')", (run, server._now_iso(), 1, 1))
            row = server._row_from_result(_ultra_res(), "옛DB", "KOSPI", "000777")
            server._store_row(c, run, row)                    # 새 열이 없어도 저장된다
            n = c.execute("SELECT COUNT(*) n FROM rows WHERE run=?", (run,)).fetchone()["n"]
            assert n == 1, n
        body = server.app.test_client().get("/api/load?mode=top200").get_json()
        got = {h[0]: h for h in body["scan"]["hits"]}
        assert got["000777"][9] == "rev" and got["000777"][11] is not None, got["000777"]
        assert got["000777"][12] is None and got["000777"][14] is None, got["000777"]
    finally:
        server.DB_PATH, server._schema_ready = old_db, old_ready
    print("  ✓ 옛 DB(새 열 없음) — 저장·/api/load 모두 안전(새 값은 빈 값)")


def test_detail_payload_fields():
    p = server._detail_payload(_ultra_res(tfs=("5_3", "10_5", "15_10", "30_15"),
                                         htf_rev=("10_5", "15_10", "30_15", "60_30")),
                               "000001", "상세", "KOSPI")
    assert p["domino"] == 3 and p["domino_tfs"] == ["10_5", "15_10", "30_15"], p
    assert p["ultra"] == 1
    assert p["htf"]["15_10"] == engine.ALIGN_REV and p["htf"]["10_5"] == engine.ALIGN_REV
    assert p["tf_15_10"]["htf_align"] == engine.ALIGN_REV       # 15분봉 8가중 배열(상세 화면용)
    assert p["tf_5_3"]["htf_align"] is None                       # 지정 안 한 TF 는 빈 값
    json.dumps(p, ensure_ascii=False)                          # 저장(JSON) 가능
    print("  ✓ 상세 payload — 연쇄 목록·초단타·TF별 8가중 배열")


# ------------------------------------------------------------------ f)
def test_backtest_payload_fields():
    rows = [{
        "code": "000001", "name": "초단타", "market": "KOSPI", "entry": 10000.0,
        "chg": 1.5, "tv_eok": 5.0, "daily_align": "rev",
        "ma5": 9000, "ma20": 9500, "ma60": 9900, "rec": 0,
        "domino": 2, "domino_tfs": ["15_10", "30_15"], "ultra": 1,
        "htf": {"15_10": "rev", "30_15": "rev", "60_30": "rev"},
        "return_pct": 3.0, "max_return_pct": 5.0, "max_drawdown_pct": -1.0,
        "current_price": 10300.0,
        "tfs_map": {"5_3": {"ok": True, "hit": True, "pairs": ["11:22"],
                            "today": True, "bars": [50, 50], "pairs_ok": 14,
                            "pairs_all": 14, "align": "rev"}},
    }]
    p = backtest._payload("2026-12-10", "top200", {"mode": "top200", "selected": 1}, rows, 0)
    st = p["stocks"][0]
    assert st["domino"] == 2 and st["ultra"] == 1, st
    assert st["domino_tfs"] == ["15_10", "30_15"] and st["tv_eok"] == 5.0
    assert st["htf"]["60_30"] == "rev"
    # 옛 JSON(필드 없음)도 KeyError 없이 None 으로
    old = dict(rows[0])
    for k in ("domino", "domino_tfs", "ultra", "htf", "tv_eok"):
        old.pop(k, None)
    p2 = backtest._payload("2026-12-09", "top200", {"mode": "top200", "selected": 1}, [old], 0)
    st2 = p2["stocks"][0]
    assert st2["domino"] is None and st2["ultra"] is None and st2["domino_tfs"] == []
    json.dumps(p2, ensure_ascii=False)
    print("  ✓ (f) 백테스트 stocks[] — domino·domino_tfs·ultra·htf · 옛 결과 안전")


def test_judge_stock_sets_ultra():
    """judge_stock 이 기준일(D) 값으로 domino·ultra 를 계산해 싣는다."""
    import test_backtest as tbt
    bars = {k: [b for b in v if b["t"] <= int(dt.datetime.combine(
        tbt.TARGET, dt.time(15, 30), tzinfo=KST).timestamp())]
        for k, v in tbt.synth_set().items()}
    daily = [b for b in tbt.daily_set() if engine._day(b["t"]) <= tbt.TARGET]
    row = tbt.run_judge(bars, daily, tbt.TARGET)
    assert "domino" in row and "ultra" in row and "htf" in row, row.keys()
    assert 0 <= row["domino"] <= 4, row["domino"]
    assert row["ultra"] in (0, 1)
    assert isinstance(row["domino_tfs"], list)
    assert set(row["htf"]) == set(backtest.TF_ORDER)
    print(f"  ✓ judge_stock — 연쇄 {row['domino']}/4 · 초단타 {row['ultra']}")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"초단타 안전픽·도미노 연쇄 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
