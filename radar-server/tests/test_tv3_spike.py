"""🤑 상대 거래대금 3배 — 8가중 스파이크 컷 교체 단위 테스트.

`engine.WeightedMA` 의 스파이크(거래량 2배) 판정 거래대금 컷을 **50억 고정**에서
**직전 20봉 평균 거래대금 × 3**(현재 봉 제외)으로 바꾼 것을 고정한다.

    스파이크 = v > SMA(V,20)×2  **그리고**  c·v > mean(c·v, 직전 20봉)×3   (i ≥ 20)

수식은 vip 검수·사용자 승인을 받은 `work/po_sim/vipw_ind.py` 의 `tv3` 와 100% 같아야 한다.
그래서 여기서는 ①그 파일의 tv3 계산을 그대로 옮긴 기준 구현과 **소수점까지** 대조하고,
②파일이 이 작업 공간에 있으면 **진짜 파일**과도 대조하며(없으면 skip),
③규칙 자체(상대 3배·현재 봉 제외·20봉 미만 없음·경계는 초과일 때만)를 확인한다.

실행:  python3 tests/test_tv3_spike.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import importlib.util
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("RADAR_AUTH", "off")

import engine  # noqa: E402

SPIKE_MULT = 3.0        # vipw_ind.VARIANTS["tv3"][3]
SPIKE_BARS = 20         # 직전 20봉 평균 (현재 봉 제외)


# ------------------------------------------------------------------ 봉 만들기
def bars_of(segments, spikes=None):
    """[(개수, 가격, 거래량), ...] → 봉 리스트. `spikes={인덱스: 거래량}` 로 그 봉만 거래량 교체.

    가격은 봉마다 ±0.05% 만 흔들어(지표가 살아 있게) 스파이크 판정은 거래량이 좌우하게 한다.
    """
    spikes = spikes or {}
    out = []
    t = 1765000000
    i = 0
    for cnt, price, vol in segments:
        for _ in range(cnt):
            c = price * (1 + (0.0005 if i % 2 else -0.0005))
            v = float(spikes.get(i, vol))
            hi = c * 1.0012
            lo = c * 0.9988
            out.append({"t": t + i * 60, "o": c, "h": hi, "l": lo, "c": c, "v": v})
            i += 1
    return out


def spec_spikes(bars, mult=SPIKE_MULT, n=SPIKE_BARS):
    """규칙을 그대로 옮긴 스파이크 판정 — 평범한 파이썬 합으로 독립 계산."""
    out = []
    for i, b in enumerate(bars):
        if i < n:
            out.append(False)
            continue
        sv = sum(x["v"] for x in bars[i - n + 1:i + 1]) / float(n)     # 현재 봉 포함 SMA(V,20)
        stv = sum(x["c"] * x["v"] for x in bars[i - n:i]) / float(n)   # 현재 봉 제외 평균 거래대금
        out.append(bool(b["v"] > sv * 2 and b["c"] * b["v"] > stv * mult))
    return out


def engine_spikes(bars):
    """engine 이 실제로 스파이크로 본 봉 — 컷을 무한대로 올린 것과 w 비율(1 또는 2)로 읽는다."""
    engine.set_pc1(False)
    try:
        wm = engine.WeightedMA(bars)
        old = engine.TV_SPIKE_MULT
        engine.TV_SPIKE_MULT = 1e30          # 어떤 봉도 3배를 못 넘게 → 스파이크 0
        try:
            base = engine.WeightedMA(bars)
        finally:
            engine.TV_SPIKE_MULT = old
    finally:
        engine.set_pc1(False)
    flags = []
    for i in range(len(bars)):
        if not base.w[i]:
            flags.append(False)
            continue
        r = wm.w[i] / base.w[i]
        assert abs(r - 1.0) < 1e-12 or abs(r - 2.0) < 1e-12, (i, r)
        flags.append(r > 1.5)
    return flags


# ------------------------------------------- vipw_ind.py 의 tv3 를 그대로 옮긴 기준 구현
def ref_wm(bars, mult=SPIKE_MULT):
    """`work/po_sim/vipw_ind.py` 의 `WMScore`(`var="tv3"`) 계산을 한 글자도 바꾸지 않고 옮긴 것.

    지표 함수는 원본과 마찬가지로 engine 것을 그대로 쓴다(스파이크 컷만이 이 작업의 변경분).
    PC 상한선 1점은 원본 WMScore 처럼 **항상 켠다**.
    """
    h = [b["h"] for b in bars]
    l = [b["l"] for b in bars]
    c = [b["c"] for b in bars]
    v = [b["v"] for b in bars]
    ln = len(bars)
    m = [(h[i] + l[i] + c[i]) / 3.0 for i in range(ln)]

    rsi = engine._rsi(c, 14)
    mfi = engine._mfi(h, l, c, v, 14)
    ema12 = engine._ema(c, 12)
    ema26 = engine._ema(c, 26)
    atr, adx = engine._atr_adx(h, l, c, 14)
    cci = engine._cci(h, l, c, 14)
    sma_v = engine._sma_vol(v, 20)

    sma_tv = [None] * ln
    acc = 0.0
    for i in range(ln):
        if i >= 20:
            sma_tv[i] = acc / 20.0
        acc += c[i] * v[i]
        if i >= 20:
            acc -= c[i - 20] * v[i - 20]

    pc_up = engine._roll_max_prev(h, 20)
    pc_bit = [0] * ln
    for i in range(ln):
        if pc_up[i] is not None and c[i] > pc_up[i]:
            pc_bit[i] = 1

    w = [0.0] * ln
    spikes = []
    for i in range(ln):
        vv = float(v[i])
        sv = sma_v[i]
        tv = c[i] * vv
        st = sma_tv[i]
        spike = bool(sv is not None and vv > sv * 2 and st is not None and tv > st * mult)
        spikes.append(spike)
        base_w = vv * 2.0 if spike else vv
        s_m = (1 if (rsi[i] is not None and rsi[i] > 50) else 0) + \
              (1 if (mfi[i] is not None and mfi[i] > 50) else 0)
        s_t = (1 if (ema12[i] is not None and ema26[i] is not None and ema12[i] > ema26[i]) else 0) + \
              (1 if (adx[i] is not None and adx[i] > 20) else 0)
        s_v = 1 if (cci[i] is not None and cci[i] > 100) else 0
        s_b = 0
        if i > 0 and atr[i] is not None and atr[i] > 0 and abs(c[i] - c[i - 1]) > atr[i]:
            s_b = 2
        w[i] = base_w * (1 + s_m + s_t + s_v + s_b + pc_bit[i])

    cum_mp = [0.0]
    cum_w = [0.0]
    a = 0.0
    aw = 0.0
    for i in range(ln):
        a += m[i] * w[i]
        aw += w[i]
        cum_mp.append(a)
        cum_w.append(aw)
    return {"w": w, "cum_mp": cum_mp, "cum_w": cum_w, "spikes": spikes, "n": ln}


def ref_ma(ref, n, idx=None):
    """`WeightedMA.ma` 와 같은 규칙(정수 기간 = 구간 누적합 · 소수 = 선형 보간)."""
    ln = ref["n"]
    if idx is None:
        idx = ln - 1
    p = float(n)
    ip = int(p)
    frac = p - ip

    def whole(nn):
        end = idx + 1
        start = end - nn
        if start < 0:
            return None
        num = ref["cum_mp"][end] - ref["cum_mp"][start]
        den = ref["cum_w"][end] - ref["cum_w"][start]
        if den <= 0:
            return None
        return num / den

    if frac < 1e-9:
        return whole(ip)
    lo_v = whole(ip)
    if lo_v is None:
        return None
    hi_v = whole(ip + 1)
    if hi_v is None:
        return None
    return lo_v + (hi_v - lo_v) * frac


# ------------------------------------------------------------------ 1) 기준 구현 대조
def test_engine_matches_vipw_tv3_reference():
    """engine.WeightedMA(PC1 ON) == vipw_ind tv3 계산 — w·누적합·이평선 모두 소수점까지."""
    bars = bars_of([(30, 100_000.0, 20_000.0), (30, 10_000.0, 100_000.0),
                    (30, 10_000.0, 300_000.0), (30, 10_000.0, 100_000.0)],
                   spikes={25: 70_000, 55: 350_000, 85: 700_000, 115: 299_000})
    ref = ref_wm(bars)
    engine.set_pc1(True)
    try:
        wm = engine.WeightedMA(bars)
    finally:
        engine.set_pc1(False)
    assert wm.pc1 is True
    assert len(wm.w) == len(ref["w"])
    for i in range(len(bars)):
        assert wm.w[i] == ref["w"][i], (i, wm.w[i], ref["w"][i])
    assert wm.cum_mp == ref["cum_mp"], "M·W 누적합 불일치"
    assert wm.cum_w == ref["cum_w"], "W 누적합 불일치"
    for n in (3, 5, 11, 18.333333333333332, 22, 55, 111):
        for idx in (None, len(bars) - 1, len(bars) - 30, 60):
            a, b = wm.ma(n, idx), ref_ma(ref, n, idx)
            if b is None:
                assert a is None, (n, idx, a, b)
            else:
                assert a == b, (n, idx, a, b)
    assert any(ref["spikes"]), "테스트 봉열에 스파이크가 있어야 한다"
    print("  ✓ engine ↔ vipw_ind tv3 — w·누적합·이평선(소수 기간 포함) 완전 일치")


def _load_vipw_ind():
    """이 작업 공간의 `work/po_sim/vipw_ind.py` (없으면 None)."""
    p = os.path.join(os.path.dirname(os.path.dirname(ROOT)), "work", "po_sim", "vipw_ind.py")
    if not os.path.exists(p):
        return None
    spec = importlib.util.spec_from_file_location("vipw_ind_tv3", p)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_engine_matches_real_vipw_ind_file():
    """진짜 `vipw_ind.py` 의 `tv3` 와도 대조한다(파일이 없으면 skip)."""
    mod = _load_vipw_ind()
    if mod is None:
        print("  … vipw_ind.py 없음 — 기준 구현 대조로 대신함(skip)")
        return
    bars = bars_of([(30, 100_000.0, 20_000.0), (30, 10_000.0, 100_000.0),
                    (30, 10_000.0, 300_000.0), (30, 10_000.0, 100_000.0)],
                   spikes={25: 70_000, 55: 350_000, 85: 700_000, 115: 299_000})
    orig = engine.WeightedMA
    try:
        mod.install("tv3")
        ref = engine.WeightedMA(bars)          # WMScore — PC 1점 항상 ON
    finally:
        engine.WeightedMA = orig
    engine.set_pc1(True)
    try:
        wm = engine.WeightedMA(bars)
    finally:
        engine.set_pc1(False)
    assert wm.w == ref.w, "w 불일치"
    assert wm.cum_mp == ref.cum_mp and wm.cum_w == ref.cum_w
    for n in (5, 11, 22, 55):
        assert wm.ma(n) == ref.ma(n), (n, wm.ma(n), ref.ma(n))
    print("  ✓ engine ↔ 실제 vipw_ind.py(tv3) — w·누적합·이평선 완전 일치")


# ------------------------------------------------------------------ 2) 규칙 자체
def test_relative_3x_replaces_fixed_50eok():
    """50억 고정 컷이 사라졌다 — 상대 3배만 본다(양쪽 다 만족/새 규칙만/옛 규칙만)."""
    bars = bars_of([(30, 100_000.0, 20_000.0),      # 0..29  거래대금 20억
                    (30, 10_000.0, 100_000.0),      # 30..59 거래대금 10억
                    (30, 10_000.0, 300_000.0),      # 60..89 거래대금 30억
                    (30, 10_000.0, 100_000.0)],     # 90..119 거래대금 10억
                   spikes={25: 70_000,     # 70억 · 3배(60억) 넘음 · 50억 넘음 → 둘 다 O
                           55: 350_000,   # 35억 · 3배(30억) 넘음 · 50억 미만   → 새 규칙만 O
                           85: 700_000,   # 70억 · 3배(90억) 미만 · 50억 넘음 → 옛 규칙만 O
                           115: 299_000}) # 29.9억 · 3배(30억) 미만          → 둘 다 X
    got = engine_spikes(bars)
    want = spec_spikes(bars)
    assert got == want, [(i, g, w) for i, (g, w) in enumerate(zip(got, want)) if g != w]

    def old_rule(i):
        b = bars[i]
        sv = sum(x["v"] for x in bars[i - 19:i + 1]) / 20.0
        return bool(b["v"] > sv * 2 and b["c"] * b["v"] > 5_000_000_000)

    assert got[25] is True and old_rule(25) is True, "둘 다 만족하는 봉은 스파이크"
    assert got[55] is True and old_rule(55) is False, "50억 미만이어도 3배 넘으면 스파이크(새 규칙)"
    assert got[85] is False and old_rule(85) is True, "50억 넘어도 3배 미만이면 스파이크 아님"
    assert got[115] is False, "3배에 못 미치면 스파이크 아님"

    # 스파이크 봉은 w 가 정확히 2배(그 봉 점수는 그대로)
    engine.set_pc1(False)
    try:
        wm = engine.WeightedMA(bars)
        old = engine.TV_SPIKE_MULT
        engine.TV_SPIKE_MULT = 1e30
        try:
            base = engine.WeightedMA(bars)
        finally:
            engine.TV_SPIKE_MULT = old
    finally:
        engine.set_pc1(False)
    for i, flag in enumerate(got):
        if not base.w[i]:
            continue
        assert wm.w[i] == base.w[i] * (2 if flag else 1), i
    print("  ✓ 50억 고정 → 상대 3배 교체 (70억·2.3배는 빠지고 35억·3.5배는 들어옴)")


def test_average_is_previous_20_bars_excluding_current():
    """평균은 **현재 봉 제외** 직전 20봉 — 현재 봉을 넣어 평균 내면 안 잡힐 봉이 잡힌다."""
    bars = bars_of([(41, 10_000.0, 100_000.0)], spikes={40: 310_000})   # 0..39 = 10억, 40봉 = 31억
    tv = bars[40]["c"] * bars[40]["v"]
    prev = sum(x["c"] * x["v"] for x in bars[20:40]) / 20.0            # 직전 20봉(현재 봉 제외)
    incl = sum(x["c"] * x["v"] for x in bars[21:41]) / 20.0            # 현재 봉 포함 20봉
    assert tv > prev * 3, (tv, prev * 3)
    assert tv <= incl * 3, (tv, incl * 3)                              # 포함 기준이면 스파이크 아님
    assert engine_spikes(bars)[40] is True, "현재 봉을 빼고 평균 내야 스파이크(현재 봉 포함이면 아님)"
    print("  ✓ 스파이크 평균 = 직전 20봉(현재 봉 제외)")


def test_no_spike_before_20_bars():
    """20봉이 차기 전에는 스파이크가 없다(초기 봉 처리) — 거래량이 아무리 커도."""
    bars = bars_of([(15, 10_000.0, 100_000.0)], spikes={10: 1_000_000, 12: 900_000})
    assert engine_spikes(bars) == [False] * 15
    assert spec_spikes(bars) == [False] * 15
    engine.set_pc1(False)
    try:
        wm = engine.WeightedMA(bars)
        old = engine.TV_SPIKE_MULT
        engine.TV_SPIKE_MULT = 1e30          # 컷을 올려도 같은 값 = 초기 봉에 스파이크 없음
        try:
            base = engine.WeightedMA(bars)
        finally:
            engine.TV_SPIKE_MULT = old
    finally:
        engine.set_pc1(False)
    assert wm.w == base.w
    assert wm.ma(16) is None and wm.ma(11) is not None
    print("  ✓ 20봉 미만 — 스파이크 없음")


def test_boundary_is_strictly_greater():
    """경계는 **초과**일 때만 스파이크 — 직전 20봉 평균의 정확히 3배는 스파이크가 아니다."""
    bars = bars_of([(21, 10_000.0, 100_000.0)])       # 21봉 · 거래대금 10억 고정(가격 흔들림 없음)
    for b in bars:
        b["c"] = b["o"] = 10_000.0
        b["h"] = 10_010.0
        b["l"] = 9_990.0
        b["v"] = 100_000.0
    exact = dict(bars[20])
    exact["v"] = 300_000.0                            # 30억 vs 3배 30억 → 경계
    bars[20] = exact
    tv = bars[20]["c"] * bars[20]["v"]
    prev = sum(x["c"] * x["v"] for x in bars[0:20]) / 20.0
    assert tv == prev * 3.0, (tv, prev * 3.0)
    assert engine_spikes(bars)[20] is False, "정확히 3배는 스파이크 아님(> 일 때만)"
    exact2 = dict(bars[20])
    exact2["v"] = 301_000.0                           # 30.1억 → 초과
    bars[20] = exact2
    assert engine_spikes(bars)[20] is True, "3배를 넘으면 스파이크"
    print("  ✓ 경계 = 직전 20봉 평균의 3배 초과일 때만")


def test_ma_reflects_relative_spike():
    """스파이크가 이평선에 실제로 반영된다 — 컷을 무한대로 올리면 이평선이 달라진다."""
    bars = bars_of([(30, 10_000.0, 100_000.0), (30, 10_000.0, 100_000.0)],
                   spikes={25: 350_000, 55: 350_000})
    engine.set_pc1(False)
    try:
        wm = engine.WeightedMA(bars)
        old = engine.TV_SPIKE_MULT
        engine.TV_SPIKE_MULT = 1e30
        try:
            base = engine.WeightedMA(bars)
        finally:
            engine.TV_SPIKE_MULT = old
    finally:
        engine.set_pc1(False)
    assert abs(wm.ma(11) - base.ma(11)) > 1e-9
    print("  ✓ 상대 3배 스파이크가 8가중 이평선에 반영")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in tests:
        print("\n▶", fn.__name__)
        fn()
    print("\n✅ %d개 통과 (상대 거래대금 3배)" % len(tests))
