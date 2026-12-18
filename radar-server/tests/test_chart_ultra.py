"""📈 분봉 차트 초단기 5선(1·3·5·7·9) — C2W1 진입 자리를 차트에서 바로 보기.

검증 항목
 1) 기간 상수 — `engine.CHART_ULTRA_PERIODS == (1, 3, 5, 7, 9) == strat3.SHORT`
    · 기존 11~99 / 111~555 · EMA(5·20·60) 와 키가 겹치지 않는다
 2) 계산 — chart_payload 의 ma['1'..'9'] 값이 `engine.WeightedMA.ma()` 와 한 봉도 안 틀림
    (period 1 = 대표가격 (H+L+C)/3 · 가격이 일정하면 초단기 5선도 그 가격)
 3) C2W1 정합 — strat3.wm(1분봉, pc1=False) 로 만든 SHORT 5선과도 같은 값
 4) 짝 모드(pair/ratio) 아래 패널에는 초단기 키가 빠진다 — 하위 기간 키만
 5) /api/chart 배선 — 1분봉 응답에 '1'·'3'·'5'·'7'·'9' 가 실려 온다
 6) 화면 — `초단기 5선` 토글(data-mfg="ultra" · 기본 ON) · 범례 · 위 패널 가는 점선 ·
    390px 컴팩트 CSS · sw.js v43 · APP_VERSION 2026-12-18.4

실행:  pytest tests/test_chart_ultra.py -q   (또는 python3 tests/test_chart_ultra.py)
"""

from __future__ import annotations

import datetime as dt
import os
import re
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("RADAR_AUTH", "off")
os.environ["DATA_DIR"] = tempfile.mkdtemp(prefix="radar-chart-ultra-")

import auth      # noqa: E402,F401
import engine    # noqa: E402
import server    # noqa: E402
import strat3    # noqa: E402

KST = engine.KST
CODE = "247540"


# ============================================================ 가짜 봉
def make_bars(n=700, tf=1, price=10000, step=25, jitter=12, flat=False, seed=5):
    """n봉(오름차순). 마지막 봉은 2026-12-11 15:30."""
    rnd = __import__("random").Random(seed)
    end = dt.datetime(2026, 12, 11, 15, 30, tzinfo=KST)
    out = []
    for i in range(n):
        t = end - dt.timedelta(minutes=tf * (n - 1 - i))
        px = price if flat else price + (i - n // 2) * (step / 10.0) + rnd.randint(-jitter, jitter)
        o = px if flat else px - rnd.randint(0, 5)
        c = px
        h = max(o, c) + (0 if flat else rnd.randint(0, 6))
        l = min(o, c) - (0 if flat else rnd.randint(0, 6))
        out.append({"t": int(t.timestamp()), "o": o, "h": h, "l": l, "c": c,
                    "v": 1000 + (i % 7) * 100})
    return out


class FakeFetch:
    """engine.fetch_chart_bars 를 가짜 봉으로 바꿔 끼운다."""

    def __init__(self, bars=None, bars_by_tf=None):
        self.bars = bars if bars is not None else make_bars()
        self.bars_by_tf = bars_by_tf or {}

    def __call__(self, code, market, tf, timeout=6.0, deadline=None, fresh=False, need_bars=0):
        bars = self.bars_by_tf.get(int(tf)) or self.bars
        return bars, "stub", []

    def __enter__(self):
        engine._chart_cache.clear()
        self.old = engine.fetch_chart_bars
        engine.fetch_chart_bars = self
        return self

    def __exit__(self, *a):
        engine.fetch_chart_bars = self.old
        engine._chart_cache.clear()


class _Pc1Isolation:
    """PC1(2번 PC 상한선) 전역을 끄고 테스트 끝에 원래대로 되돌린다."""

    def __enter__(self):
        self.old = engine.pc1_enabled()
        engine.set_pc1(False)
        return self

    def __exit__(self, *a):
        engine.set_pc1(self.old)


# ============================================================ 1) 상수
def test_ultra_periods_equal_c2w1_short():
    assert engine.CHART_ULTRA_PERIODS == (1, 3, 5, 7, 9)
    assert tuple(strat3.SHORT) == engine.CHART_ULTRA_PERIODS, "C2W1 단기 5선과 같은 기간이어야 한다"
    assert not (set(engine.CHART_ULTRA_PERIODS) & set(engine.CHART_MA_PERIODS)), "11~555 와 겹치면 안 된다"
    # 키('1'·'3'·'5'·'7'·'9')는 14선 키와 하나도 겹치지 않는다
    assert not ({str(p) for p in engine.CHART_ULTRA_PERIODS}
                & {str(p) for p in engine.CHART_MA_PERIODS})
    print("  ✓ 기간 상수 — (1,3,5,7,9) == strat3.SHORT · 14선 키와 불겹침")


# ============================================================ 2) 계산
def test_ultra_values_match_weighted_ma():
    bars = make_bars(700, tf=1)
    with _Pc1Isolation(), FakeFetch(bars):
        out = engine.chart_payload(CODE, "KOSDAQ", tf=1, limit=180)
    wm = engine.WeightedMA(bars)
    n, k = wm.n, out["bars"]
    assert k == 180 and n == 700
    for p in engine.CHART_ULTRA_PERIODS:
        ser = out["ma"][str(p)]
        assert len(ser) == k, (p, len(ser))
        for off in (0, 1, 2, 11, 60, k - 1):
            want = wm.ma(p, n - k + off)
            got = ser[off]
            if want is None:
                assert got is None, (p, off)
            else:
                assert abs(got - round(want, 2)) < 1e-6, (p, off, got, want)
    # period 1 = 대표가격 (H+L+C)/3 — 8가중이평 N=1 의 정의 그대로
    tail = bars[n - k:]
    for off in (0, 77, k - 1):
        want = round((tail[off]["h"] + tail[off]["l"] + tail[off]["c"]) / 3.0, 2)
        assert abs(out["ma"]["1"][off] - want) < 1e-6, (off, out["ma"]["1"][off], want)
    print("  ✓ 계산 — 1·3·5·7·9 값이 WeightedMA.ma(p) 와 한 봉도 안 틀림 · 1선 = 대표가격")


def test_flat_price_ultra_equals_price():
    bars = make_bars(120, tf=1, flat=True, price=8000)
    with _Pc1Isolation(), FakeFetch(bars):
        out = engine.chart_payload(CODE, "KOSDAQ", tf=1, limit=60)
    for p in engine.CHART_ULTRA_PERIODS:
        vals = [v for v in out["ma"][str(p)] if v is not None]
        assert vals, p
        assert all(abs(v - 8000) < 1e-6 for v in vals), (p, vals[:4])
    print("  ✓ 가격이 일정하면 초단기 5선도 그 가격 (공식 불변식)")


def test_short_bars_prefix_none_without_error():
    """봉이 짧으면(30봉) 긴 초단기 선 앞자리만 None — 에러 없이 그릴 수 있는 데까지."""
    bars = make_bars(30, tf=1)
    with _Pc1Isolation(), FakeFetch(bars):
        out = engine.chart_payload(CODE, "KOSDAQ", tf=1, limit=30)
    assert len(out["ma"]["9"]) == 30
    assert out["ma"]["9"][:8] == [None] * 8, "9봉이 차기 전 8칸은 None"
    assert out["ma"]["9"][-1] is not None
    assert out["ma"]["1"][0] is not None, "1선은 첫 봉부터 값이 있다"
    print("  ✓ 짧은 봉 — 9선 앞자리 None, 그 뒤는 값 · 1선은 첫 봉부터")


# ============================================================ 3) C2W1 정합
def test_ultra_matches_strat3_c2w1_lines():
    """strat3 의 C2W1 은 pc1=False 8가중 이평의 SHORT 5선 — 차트도 같은 값이어야 한다."""
    bars = make_bars(500, tf=1)
    strat3.clear_cache()
    try:
        with _Pc1Isolation(), FakeFetch(bars):
            out = engine.chart_payload(CODE, "KOSDAQ", tf=1, limit=120)
            w1 = strat3.wm(CODE, 1, bars)
            n, k = w1.n, out["bars"]
            for p in strat3.SHORT:
                ser = out["ma"][str(p)]
                for off in (0, 33, k - 1):
                    idx = n - k + off
                    want = w1.ma(p, idx)
                    assert abs(ser[off] - round(want, 2)) < 1e-6, (p, off, ser[off], want)
    finally:
        strat3.clear_cache()
    print("  ✓ C2W1 정합 — strat3.wm(1분봉, pc1=False) SHORT 5선과 같은 값")


# ============================================================ 4) 짝 모드 제외
def test_pair_mode_has_no_ultra_keys():
    bars = make_bars(1900, tf=3)
    with _Pc1Isolation(), FakeFetch(bars):
        out = engine.chart_payload(CODE, "KOSDAQ", tf=3, limit=180, pair="5_3")
    for p in engine.CHART_ULTRA_PERIODS:
        assert str(p) not in out["ma"], "짝 모드 ma 는 하위 기간 키만"
    assert "18.33" in out["ma"] and "11" not in out["ma"]
    print("  ✓ 짝 모드 — 아래 패널 ma 에 초단기 키 없음(하위 기간만)")


# ============================================================ 5) API
def test_api_chart_includes_ultra_series():
    bars = make_bars(700, tf=1)
    with _Pc1Isolation(), FakeFetch(bars):
        j = server.app.test_client().get(
            f"/api/chart?code={CODE}&tf=1&limit=60&fresh=1").get_json()
    assert j["ok"] is True and j["tf"] == 1
    for p in engine.CHART_ULTRA_PERIODS:
        assert str(p) in j["ma"], p
        assert len(j["ma"][str(p)]) == len(j["c"])
        assert j["ma"][str(p)][-1] is not None
    # 기존 14선 · EMA 도 그대로
    for p in engine.CHART_MA_PERIODS:
        assert str(p) in j["ma"]
    assert set(j["ema"]) == {"5", "20", "60"}
    print("  ✓ /api/chart — 1분봉 응답에 ma['1'·'3'·'5'·'7'·'9'] · 14선·EMA 유지")


# ============================================================ 6) 화면
def _html():
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        return f.read()


def test_ui_ultra_toggle_legend_and_series():
    h = _html()
    assert "var MF_ULTRA = [1, 3, 5, 7, 9];" in h
    assert "var MF_ULTRA_COLOR = {" in h and all(
        f"{n}:" in h.split("var MF_ULTRA_COLOR = {", 1)[1].split("};", 1)[0] for n in (1, 3, 5, 7, 9))
    # 토글 버튼 — data-mfg="ultra" · 기본 ON (MF.show.ultra / aria-pressed="true")
    mb = h.split('id="mftogs"', 1)[1][:900]
    assert 'data-mfg="ultra"' in mb and "초단기 5선" in mb
    assert mb.index('data-mfg="ultra"') < mb.index('data-mfg="short"')
    assert 'data-mfg="ultra" aria-pressed="true"' in h
    assert "show: {ultra: true, short: true, long: true, ema: true}" in h
    # 범례 — data-g="ultra" 5개 + 점선 스와치
    lg = h.split("function mfLegendHTML()", 1)[1][:600]
    assert 'data-g="ultra"' in lg and "MF_ULTRA.forEach" in lg and 'class="u"' in lg
    assert ".mflegend i.u{" in h and ".mftog i.u{" in h
    # 시리즈 — 위 패널에만, 가는 점선(dash [2,2]) · grp "ultra" (십자선 라벨도 series 순회로 표시)
    seg = h.split("function mfSeriesList(p)", 1)[1][:1200]
    assert "MF.show.ultra && p && p.top" in seg
    assert 'grp: "ultra"' in seg and "dash: [2, 2]" in seg
    assert "MF.show[grp] = !MF.show[grp]" in h, "토글 클릭은 MF.show.ultra 를 뒤집는다"
    print("  ✓ 화면 — 초단기 5선 토글(기본 ON) · 범례 · 위 패널 가는 점선 · series 순회 십자선")


def test_ui_mobile_390_compact_bar():
    """390px 폰에서 토글 4개 + 줌 버튼이 한 줄에 넘침 없이 — 좁은 화면 전용 컴팩트 규칙."""
    h = _html()
    key = "@media (max-width:430px){\n    .mfbar{gap:3px}"
    assert key in h, "좁은 화면 .mfbar 컴팩트 규칙이 있어야 한다"
    block = h[h.index(key):h.index(key) + 600]
    for rule in (".mftog{font-size:9px; padding:4px 5px", ".mfz button{min-width:24px",
                 ".mfz .num{min-width:38px"):
        assert rule in block, (rule, block)
    print("  ✓ 390px 컴팩트 — 토글 4개·줌 버튼 한 줄 규칙")


def test_versions_sw43_app_2026_12_18_4():
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    m = re.search(r"radar-shell-v(\d+)", sw)
    assert m and int(m.group(1)) >= 43, sw[:160]
    with open(os.path.join(ROOT, "monitor.py"), encoding="utf-8") as f:
        mon = f.read()
    assert 'APP_VERSION = "2026-12-18.5"' in mon
    print("  ✓ sw.js radar-shell-v44 · APP_VERSION 2026-12-18.5")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in tests:
        print("\n▶", fn.__name__)
        fn()
    print("\n모든 테스트 통과 ✅")
