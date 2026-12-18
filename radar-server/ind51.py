"""🛡️ 51종 보조지표 점수 — `work/po_sim/eq_lib.py` 의 **정확한 파이썬 판**.

김규봉님 결정(2026-12-16): 4개월(240종목·83거래일) 검증에서 **51종 점수 ≤ 22점**만 남기면
C12+ 계좌가 `+12.60% → +15.46%`, MDD `-366,702 → -209,749원`(43% 감소)이었다.
그래서 실전 진입 게이트에 이 점수를 얹는다.

설계 원칙
  · **5분봉 마지막 마감봉** 기준. 지표 하나가 '지금 매수 우위'면 1점, 51개를 그냥 더한다(0~51).
  · 수식·NaN 방어는 연구 모듈(`eq_lib.py`, numpy)과 **한 줄도 다르지 않게** 옮겼다.
    (검증: 240종목 4개월 5분봉 전수에서 eq_lib 와 점수 불일치 0건 — tests/test_ind51.py)
  · 서버(512MB Lightsail)에는 **numpy 를 넣지 않는다** — 표준 라이브러리만 쓰는 순수 파이썬이다.
    (engine.py·push.py·auth.py 와 같은 방침. 메모리는 점수 하나에 수십 KB, 계산은 5분당 1회·캐시)
  · 값이 모자란 앞 구간(NaN)은 그 지표를 **0점(False)** 으로 둔다.

사용
    import ind51
    bits = ind51.compute(o, h, l, c, v, t)     # {키: [bool, ...]} — 봉 수만큼
    sc   = ind51.score(o, h, l, c, v, t)       # 마지막 봉 총점(0~51)
    sc, bits, ts = ind51.from_bars(bars5)      # bars=[{t,o,h,l,c,v}] 오름차순
    sc   = ind51.score_for(code, bars5)        # 종목·마감봉 단위 캐시
"""
from __future__ import annotations

import math

NAN = float("nan")

# 봉을 몇 개까지 볼까 — ws_feed 5분봉 보관 수(600)와 같다.
#   EMA/RMA·PSAR·누적선은 오래 볼수록 수렴하므로 600봉이면 eq_lib(4개월 전량)와 사실상 같다.
MAX_BARS = 600
# 종목별 캐시 크기 — 감시 200종목 + 여유
CACHE_MAX = 600


# ---------------------------------------------------------------- 기본 도구
def _nan(x):
    try:
        return x is None or (isinstance(x, float) and math.isnan(x))
    except (TypeError, ValueError):
        return True


def _first_finite(x):
    for i, v in enumerate(x):
        if not _nan(v):
            return i
    return len(x)


def sma(x, n):
    """단순이동평균 — 창 안에 결측이 있으면 NaN.

    eq_lib 와 **같은 누적합(cumsum) 방식**을 쓴다 — 더하기 순서가 다르면 1e-15 수준에서
    값이 달라져 `%K > %D` 같은 경계 비교가 뒤집힌다(4개월 240종목 검증에서 확인).
    """
    n = int(n)
    out = [NAN] * len(x)
    if n <= 0 or len(x) < n:
        return out
    cs = [0.0]
    cnt = [0.0]
    for v in x:
        if _nan(v):
            cs.append(cs[-1])
            cnt.append(cnt[-1])
        else:
            cs.append(cs[-1] + v)
            cnt.append(cnt[-1] + 1.0)
    for i in range(n - 1, len(x)):
        c_ = cnt[i + 1] - cnt[i + 1 - n]
        if c_ < n - 1e-9:
            continue
        out[i] = (cs[i + 1] - cs[i + 1 - n]) / (c_ if c_ > 0 else 1.0)
    return out


def _wmean(vals):
    """mean — nan 이 섞이면 nan(넘파이와 같다)."""
    vals = list(vals)
    s = 0.0
    for v in vals:
        s += v                       # nan 이 있으면 s 가 nan 이 된다
    return s / float(len(vals)) if len(vals) else NAN


def ema(x, n):
    """지수이동평균 — 첫 n개 유효값의 평균을 씨앗으로, 결측은 직전 값을 이어 간다."""
    n = int(n)
    out = [NAN] * len(x)
    i0 = _first_finite(x)
    seg = x[i0:]
    if n <= 0 or len(seg) < n:
        return out
    k = 2.0 / (n + 1.0)
    prev = _wmean(seg[:n])
    out[i0 + n - 1] = prev
    for j in range(n, len(seg)):
        v = seg[j]
        if _nan(v):
            out[i0 + j] = prev
            continue
        prev = v * k + prev * (1.0 - k)
        out[i0 + j] = prev
    return out


def rma(x, n):
    """Wilder 평활(RSI·ATR·ADX 표준)."""
    n = int(n)
    out = [NAN] * len(x)
    i0 = _first_finite(x)
    seg = x[i0:]
    if n <= 0 or len(seg) < n:
        return out
    prev = _wmean(seg[:n])
    out[i0 + n - 1] = prev
    for j in range(n, len(seg)):
        v = seg[j]
        if _nan(v):
            out[i0 + j] = prev
            continue
        prev = (prev * (n - 1) + v) / float(n)
        out[i0 + j] = prev
    return out


def _roll(x, n, fn):
    """i 시점 **직전 n봉 + 현재봉** 창 함수값(앞 n-1개는 NaN). 창에 결측이 있으면 NaN."""
    n = int(n)
    out = [NAN] * len(x)
    if n <= 0 or len(x) < n:
        return out
    for i in range(n - 1, len(x)):
        w = x[i - n + 1:i + 1]
        if any(_nan(v) for v in w):
            out[i] = NAN
        else:
            out[i] = fn(w)
    return out


def roll_max(x, n):
    return _roll(x, n, max)


def roll_min(x, n):
    return _roll(x, n, min)


def prev_max(x, n):
    """현재봉 **제외** 직전 n봉 최고."""
    v = roll_max(x, n)
    return [NAN] + v[:-1]


def prev_min(x, n):
    v = roll_min(x, n)
    return [NAN] + v[:-1]


def shift(x, k):
    k = int(k)
    if k <= 0:
        return list(x)
    return [NAN] * k + list(x[:-k])


def _gt(a, b):
    return [(_ok1(ai) and _ok1(bi) and ai > bi) for ai, bi in zip(a, b)]


def _lt(a, b):
    return [(_ok1(ai) and _ok1(bi) and ai < bi) for ai, bi in zip(a, b)]


def _ok1(v):
    return not _nan(v)


def _wavg4(x):
    """RVI 표준 가중(1,2,2,1)/6 이동평균."""
    out = [NAN] * len(x)
    if len(x) < 4:
        return out
    for i in range(3, len(x)):
        out[i] = (x[i] + 2 * x[i - 1] + 2 * x[i - 2] + x[i - 3]) / 6.0
    return out


def _div(a, b):
    """a / b — b 가 0·음수·NaN 이면 NaN(넘파이 where(den>0, den, NAN) 과 같은 셈)."""
    out = [NAN] * len(a)
    for i, (x, y) in enumerate(zip(a, b)):
        if _nan(x) or _nan(y) or y <= 0:
            continue
        out[i] = x / y
    return out


# ---------------------------------------------------------------- 지표 본체
def series_rsi(c, n=14):
    d = [0.0] + [c[i] - c[i - 1] for i in range(1, len(c))]
    up = rma([v if v > 0 else 0.0 for v in d], n)
    dn = rma([-v if v < 0 else 0.0 for v in d], n)
    out = [NAN] * len(c)
    for i in range(len(c)):
        u, w = up[i], dn[i]
        if _nan(u) or _nan(w):
            continue
        den = u + w
        out[i] = (100.0 * u / den) if den > 0 else 50.0
    return out


def series_mfi(h, l, c, v, n=14):
    tp = [(h[i] + l[i] + c[i]) / 3.0 for i in range(len(c))]
    mf = [tp[i] * v[i] for i in range(len(c))]
    d = [0.0] + [tp[i] - tp[i - 1] for i in range(1, len(c))]
    pos = [mf[i] if d[i] > 0 else 0.0 for i in range(len(c))]
    neg = [mf[i] if d[i] < 0 else 0.0 for i in range(len(c))]
    sp, sn = sma(pos, n), sma(neg, n)
    out = [NAN] * len(c)
    for i in range(len(c)):
        a, b = sp[i], sn[i]
        if _nan(a) or _nan(b):
            continue
        if b > 0:
            out[i] = 100.0 - 100.0 / (1.0 + a / b)
        else:
            out[i] = 100.0 if a > 0 else 50.0
    return out


def series_tr(h, l, c):
    pc = shift(c, 1)
    out = []
    for i in range(len(c)):
        if i == 0 or _nan(pc[i]):
            out.append(h[i] - l[i])
            continue
        out.append(max(h[i] - l[i], abs(h[i] - pc[i]), abs(l[i] - pc[i])))
    return out


def series_atr(h, l, c, n=14):
    return rma(series_tr(h, l, c), n)


def series_adx(h, l, c, n=14):
    pc = shift(c, 1)
    up = [h[i] - pc[i] if not _nan(pc[i]) else NAN for i in range(len(c))]
    dn = [pc[i] - l[i] if not _nan(pc[i]) else NAN for i in range(len(c))]
    pdm, ndm = [], []
    for i in range(len(c)):
        u, w = up[i], dn[i]
        pdm.append(u if (not _nan(u) and not _nan(w) and u > w and u > 0) else 0.0)
        ndm.append(w if (not _nan(u) and not _nan(w) and w > u and w > 0) else 0.0)
    pdm[0] = ndm[0] = 0.0
    atr = rma(series_tr(h, l, c), n)
    pdi = [x * 100.0 for x in _div(rma(pdm, n), atr)]
    ndi = [x * 100.0 for x in _div(rma(ndm, n), atr)]
    s = [pdi[i] + ndi[i] for i in range(len(c))]
    dx = [NAN] * len(c)
    for i in range(len(c)):
        if _nan(pdi[i]) or _nan(ndi[i]) or _nan(s[i]) or s[i] <= 0:
            continue
        dx[i] = 100.0 * abs(pdi[i] - ndi[i]) / s[i]
    return rma(dx, n), pdi, ndi


def series_cci(h, l, c, n=14):
    tp = [(h[i] + l[i] + c[i]) / 3.0 for i in range(len(c))]
    out = [NAN] * len(c)
    n = int(n)
    if len(c) >= n:
        for i in range(n - 1, len(c)):
            w = tp[i - n + 1:i + 1]
            mm = sum(w) / float(n)
            md = sum(abs(x - mm) for x in w) / float(n)
            den = 0.015 * md
            out[i] = (w[-1] - mm) / den if den > 0 else NAN
    return out


def series_aroon(h, l, n=25):
    m = int(n) + 1
    up = [NAN] * len(h)
    dn = [NAN] * len(h)
    if len(h) >= m:
        for i in range(n, len(h)):
            wh = h[i - m + 1:i + 1]
            wl = l[i - m + 1:i + 1]
            up[i] = 100.0 * wh.index(max(wh)) / float(n)
            dn[i] = 100.0 * wl.index(min(wl)) / float(n)
    return up, dn


def series_psar(h, l, step=0.02, mx=0.2):
    n = len(h)
    out = [NAN] * n
    if n < 3:
        return out
    up = True
    af = step
    ep = h[0]
    sar = l[0]
    for i in range(1, n):
        sar = sar + af * (ep - sar)
        if up:
            if l[i] < sar:
                up = False
                sar = ep
                ep = l[i]
                af = step
            else:
                if h[i] > ep:
                    ep = h[i]
                    af = min(af + step, mx)
                sar = min(sar, l[i - 1], l[i])
        else:
            if h[i] > sar:
                up = True
                sar = ep
                ep = h[i]
                af = step
            else:
                if l[i] < ep:
                    ep = l[i]
                    af = min(af + step, mx)
                sar = max(sar, h[i - 1], h[i])
        out[i] = sar
    return out


def series_adl(h, l, c, v):
    out = []
    acc = 0.0
    for i in range(len(c)):
        rng = h[i] - l[i]
        if rng > 0:
            acc += ((c[i] - l[i]) - (h[i] - c[i])) / rng * v[i]
        out.append(acc)
    return out


def series_nvi_pvi(c, v):
    n = len(c)
    nvi = [1000.0] * n
    pvi = [1000.0] * n
    for i in range(1, n):
        r = (c[i] / c[i - 1] - 1.0) if c[i - 1] > 0 else 0.0
        nvi[i] = nvi[i - 1] * (1 + r) if v[i] < v[i - 1] else nvi[i - 1]
        pvi[i] = pvi[i - 1] * (1 + r) if v[i] > v[i - 1] else pvi[i - 1]
    return nvi, pvi


def series_macd(c, f=12, s=26, sig=9):
    ef, es = ema(c, f), ema(c, s)
    line = [ef[i] - es[i] for i in range(len(c))]
    return line, ema(line, sig)


def series_trix(c, n=12, sig=9):
    e = ema(ema(ema(c, n), n), n)
    t = [NAN] * len(c)
    for i in range(1, len(c)):
        if not _nan(e[i]) and not _nan(e[i - 1]) and e[i - 1] > 0:
            t[i] = (e[i] / e[i - 1] - 1.0) * 100.0
    return t, sma(t, sig)


def series_stoch(h, l, c, n=14, d=3):
    hh = roll_max(h, n)
    ll = roll_min(l, n)
    k = [NAN] * len(c)
    for i in range(len(c)):
        if _nan(hh[i]) or _nan(ll[i]):
            continue
        rng = hh[i] - ll[i]
        k[i] = 100.0 * (c[i] - ll[i]) / rng if rng > 0 else NAN
    return k, sma(k, d)


def series_stoch_rsi(c, n=14, k=14, d=3):
    r = series_rsi(c, n)
    mn = roll_min(r, k)
    mx = roll_max(r, k)
    st = [NAN] * len(c)
    for i in range(len(c)):
        if _nan(r[i]) or _nan(mn[i]) or _nan(mx[i]):
            continue
        rng = mx[i] - mn[i]
        st[i] = 100.0 * (r[i] - mn[i]) / rng if rng > 0 else NAN
    return sma(st, d)


def series_smi(h, l, c, n=13, s=25, d=3):
    rmax, rmin = roll_max(h, s), roll_min(l, s)
    mid = [NAN] * len(c)
    rng = [NAN] * len(c)
    for i in range(len(c)):
        if _nan(rmax[i]) or _nan(rmin[i]):
            continue
        mid[i] = (rmax[i] + rmin[i]) / 2.0
        rng[i] = rmax[i] - rmin[i]
    m = [c[i] - mid[i] for i in range(len(c))]
    num = ema(ema(m, d), d)
    den = [x / 2.0 for x in ema(ema(rng, d), d)]
    return [x * 100.0 for x in _div(num, den)]


def series_rvi(o, h, l, c, n=10):
    num = _wavg4([c[i] - o[i] for i in range(len(c))])
    den = _wavg4([h[i] - l[i] for i in range(len(c))])
    rvi = _div(num, den)
    return rvi, _wavg4(rvi)


def series_rmi(c, n=14, m=6):
    sh = shift(c, m)
    d = [(c[i] - sh[i]) if not _nan(sh[i]) else 0.0 for i in range(len(c))]
    up = rma([v if v > 0 else 0.0 for v in d], n)
    dn = rma([-v if v < 0 else 0.0 for v in d], n)
    out = [NAN] * len(c)
    for i in range(len(c)):
        u, w = up[i], dn[i]
        if _nan(u) or _nan(w):
            continue
        den = u + w
        out[i] = (100.0 * u / den) if den > 0 else 50.0
    return out


def series_vr(v, c, n=26):
    d = [0.0] + [c[i] - c[i - 1] for i in range(1, len(c))]
    up = [v[i] if d[i] > 0 else 0.0 for i in range(len(c))]
    dn = [v[i] if d[i] < 0 else 0.0 for i in range(len(c))]
    fl = [v[i] if d[i] == 0 else 0.0 for i in range(len(c))]
    su, sd, sf = sma(up, n), sma(dn, n), sma(fl, n)
    num = [su[i] + sf[i] / 2.0 for i in range(len(c))]
    den = [sd[i] + sf[i] / 2.0 for i in range(len(c))]
    return [x * 100.0 for x in _div(num, den)]


def series_cmf(h, l, c, v, n=20):
    mfv = []
    for i in range(len(c)):
        rng = h[i] - l[i]
        mfv.append((((c[i] - l[i]) - (h[i] - c[i])) / rng * v[i]) if rng > 0 else 0.0)
    return _div(sma(mfv, n), sma(v, n))


def series_cmo(c, n=14):
    d = [0.0] + [c[i] - c[i - 1] for i in range(1, len(c))]
    up = sma([v if v > 0 else 0.0 for v in d], n)
    dn = sma([-v if v < 0 else 0.0 for v in d], n)
    out = [NAN] * len(c)
    for i in range(len(c)):
        s = up[i] + dn[i]
        if _nan(s) or s <= 0:
            continue
        out[i] = 100.0 * (up[i] - dn[i]) / s
    return out


def series_mass(h, l, n=25):
    """Mass Index = 최근 n봉 (EMA9(고저폭) / EMA9(EMA9(고저폭))) 합."""
    r = [h[i] - l[i] for i in range(len(h))]
    e1 = ema(r, 9)
    e2 = ema(e1, 9)
    ratio = _div(e1, e2)
    return [x * float(n) for x in sma(ratio, n)]


def series_psych(c, n=12):
    d = [0.0] + [c[i] - c[i - 1] for i in range(1, len(c))]
    return sma([100.0 if v > 0 else 0.0 for v in d], n)


def day_index(t, off=9 * 3600):
    return [int((int(x) + off) // 86400) for x in t]


def pivot_prev_day(h, l, c, t, off=9 * 3600):
    """직전 거래일 (H+L+C)/3 — 5분봉 기준 일별 집계."""
    day = day_index(t, off)
    out = [NAN] * len(c)
    hlc = {}
    for d in sorted(set(day)):
        idx = [i for i in range(len(c)) if day[i] == d]
        if not idx:
            continue
        hlc[d] = (max(h[i] for i in idx), min(l[i] for i in idx), c[idx[-1]])
    prev = None
    for d in sorted(set(day)):
        if prev is not None:
            H, L, C = hlc[prev]
            piv = (H + L + C) / 3.0
            for i in range(len(c)):
                if day[i] == d:
                    out[i] = piv
        prev = d
    return out


# ---------------------------------------------------------------- 51종 지표 사전
# (키, 한글 이름, 정의) — eq_lib.DEFS 와 같다(보고서에 그대로 쓰는 문구).
DEFS = [
    ("ma_grid", "그물망(이평 팬)", "SMA5>SMA20>SMA60 이고 종가>SMA5"),
    ("bb", "볼린저밴드(20,2)", "종가 > 중심선(SMA20)"),
    ("ichimoku", "일목균형표", "종가 > 구름대 상단(max(선행A,선행B), 26봉 전 값)"),
    ("pivot", "피봇(Pivot)", "종가 > 직전 거래일 피봇 (H+L+C)/3"),
    ("envelope", "Envelopes(20,2%)", "종가 > SMA20 × 1.02 (상단 엔벨로프 돌파)"),
    ("psar", "Parabolic SAR", "SAR < 종가(상승 국면)"),
    ("price_ch", "Price Channels(20)", "종가 > 직전 20봉 채널 중간값"),
    ("ha", "하이킨아시", "HA종가 > HA시가(양운)"),
    ("ab_ratio", "AB Ratio", "(종가−저가)/(고가−저가) > 0.5 (매수 우위)"),
    ("ad_line", "AD Line", "AD 누적선 > 20봉 전 AD"),
    ("adx", "ADX(14)", "ADX > 20 이고 +DI > −DI"),
    ("aroon", "Aroon(25)", "Aroon Up > Aroon Down"),
    ("aroon_osc", "Aroon Oscillator", "Aroon Up − Aroon Down > 0"),
    ("atr", "ATR(14)", "ATR > ATR SMA20 (변동성 확대)"),
    ("bwi", "BWI(볼린저 폭)", "밴드폭 > 밴드폭 SMA20 (확장 국면)"),
    ("cci", "CCI(14)", "CCI > +100"),
    ("cmf", "Chaikin Money Flow(20)", "CMF > 0"),
    ("chaikin_osc", "Chaikin Oscillator(3,10)", "EMA3(ADL) − EMA10(ADL) > 0"),
    ("cmo", "CMO(14)", "CMO > 0"),
    ("dmi", "DMI(+DI/−DI)", "+DI > −DI"),
    ("elder_ray", "Elder Ray Index(13)", "Bull Power = 고가 − EMA13 > 0"),
    ("macd", "MACD(12,26,9)", "MACD > Signal"),
    ("mass_index", "Mass Index(25)", "Mass Index ≥ 27 (수축 뒤 반전 구간)"),
    ("mfi", "MFI(14)", "MFI > 50"),
    ("momentum", "Momentum(10)", "종가 − 10봉 전 종가 > 0"),
    ("nco", "NCO(20)", "(상승봉 거래량 − 하락봉 거래량)/총거래량 > 0"),
    ("nvi", "NVI", "NVI > 20봉 전 NVI"),
    ("obv", "OBV", "OBV > OBV SMA20"),
    ("pvi", "PVI", "PVI > 20봉 전 PVI"),
    ("rmi", "RMI(14,6)", "RMI > 50"),
    ("rsi", "RSI(14)", "RSI > 50"),
    ("rvi", "RVI(10)", "RVI > RVI 신호선"),
    ("sonar", "Sonar(대체 정의)", "(종가−5봉 전 종가)/ATR14 > 0.5 — 원전 수식 미확인, 모멘텀 프록시"),
    ("stoch_fast", "Stochastic Fast(14,3)", "%K > %D"),
    ("stoch_slow", "Stochastic Slow(14,3,3)", "Slow %K > Slow %D"),
    ("smi", "Stochastic Momentum(13,25,3)", "SMI > 0"),
    ("stoch_rsi", "Stochastic RSI(14,14,3)", "StochRSI > 50"),
    ("trix", "TRIX(12,9)", "TRIX > TRIX 신호선"),
    ("vol_osc", "Volume Oscillator(5,20)", "SMA5(거래량) > SMA20(거래량)"),
    ("vr", "VR(26)", "VR > 100"),
    ("williams_r", "Williams %R(14)", "%R > −50"),
    ("williams_ad", "Williams Acc/Dist", "Williams 누적분산 > SMA20"),
    ("volume", "거래량", "거래량 > SMA20(거래량)"),
    ("value", "거래대금", "종가×거래량 > SMA20(종가×거래량)"),
    ("disp20", "이격도(20)", "0 < (종가/SMA20−1)×100 ≤ 10"),
    ("shimri", "신심리도(12)", "최근 12봉 상승봉 비율 > 50%"),
    ("psych", "투자심리도(10)", "최근 10봉 상승봉 비율 ≥ 50%"),
    ("cross_macd", "MACD 크로스", "최근 3봉 안 MACD가 Signal 상향 돌파"),
    ("cross_ma", "이평 크로스", "최근 3봉 안 SMA5가 SMA20 상향 돌파"),
    ("os_recovery", "과매도 탈출", "최근 3봉 안 RSI(14)가 30 상향 돌파"),
    ("not_overbought", "과매수 회피", "RSI(14) < 70 (과열 아님)"),
]
KEYS = [k for k, _, _ in DEFS]
NAME = {k: n for k, n, _ in DEFS}
N_KEYS = len(KEYS)


def _any3(x):
    """최근 3봉 안 한 번이라도 참."""
    out = list(x)
    for k in (1, 2):
        for i in range(k, len(x)):
            out[i] = out[i] or x[i - k]
    return out


def _fmax(a, b):
    """np.fmax — 둘 중 결측이 아닌 큰 값(둘 다 결측이면 NaN)."""
    if _nan(a):
        return b
    if _nan(b):
        return a
    return a if a >= b else b


def _const(x, n):
    """상수 배열 — 비교 함수(`_gt`/`_lt`)에 바로 넣는다."""
    return [float(x)] * n


def compute(o, h, l, c, v, t):
    """OHLCV(+시각) → {키: [bool]} · 5분봉 기준(eq_lib.compute 와 같은 값)."""
    o, h, l, c, v = ([float(x) for x in a] for a in (o, h, l, c, v))
    t = [int(x) for x in t]
    n = len(c)
    if n == 0:
        return {k: [] for k in KEYS}
    s5, s20, s60 = sma(c, 5), sma(c, 20), sma(c, 60)
    rsi = series_rsi(c, 14)
    mfi = series_mfi(h, l, c, v, 14)
    atr = series_atr(h, l, c, 14)
    adx, pdi, ndi = series_adx(h, l, c, 14)
    macd, msig = series_macd(c)
    stoch_k, stoch_d = series_stoch(h, l, c, 14, 3)
    slow_k = sma(stoch_k, 3)
    slow_d = sma(slow_k, 3)
    rvi, rvi_sig = series_rvi(o, h, l, c)
    adl = series_adl(h, l, c, v)
    nvi, pvi = series_nvi_pvi(c, v)
    cci = series_cci(h, l, c, 14)
    vr = series_vr(v, c, 26)
    cmf = series_cmf(h, l, c, v, 20)
    cmo = series_cmo(c, 14)
    mass = series_mass(h, l, n=25)
    trix, trix_sig = series_trix(c)
    rmax14, rmin14 = roll_max(h, 14), roll_min(l, 14)
    wr = [NAN] * n
    for i in range(n):
        if _nan(rmax14[i]) or _nan(rmin14[i]):
            continue
        rng = rmax14[i] - rmin14[i]
        if rng > 0:
            wr[i] = -100.0 * (rmax14[i] - c[i]) / rng
    ha_c = [(o[i] + h[i] + l[i] + c[i]) / 4.0 for i in range(n)]
    ha_o = [NAN] * n
    if n:
        ha_o[0] = (o[0] + c[0]) / 2.0
        for i in range(1, n):
            ha_o[i] = (ha_o[i - 1] + ha_c[i - 1]) / 2.0
    ab = []
    for i in range(n):
        rng = h[i] - l[i]
        ab.append((c[i] - l[i]) / rng if rng > 0 else 0.5)
    d1 = [0.0] + [c[i] - c[i - 1] for i in range(1, n)]
    up_vol = [v[i] if d1[i] > 0 else 0.0 for i in range(n)]
    dn_vol = [v[i] if d1[i] < 0 else 0.0 for i in range(n)]
    tot = sma(v, 20)
    suv, sdv = sma(up_vol, 20), sma(dn_vol, 20)
    nco = [NAN] * n
    for i in range(n):
        if _nan(suv[i]) or _nan(sdv[i]) or _nan(tot[i]) or tot[i] <= 0:
            continue
        nco[i] = (suv[i] - sdv[i]) / tot[i]
    tv = [c[i] * v[i] for i in range(n)]
    sma_tv = sma(tv, 20)
    ema13 = ema(c, 13)
    rmax9, rmin9 = roll_max(h, 9), roll_min(l, 9)
    tenkan = [(rmax9[i] + rmin9[i]) / 2.0 for i in range(n)]
    rmax26, rmin26 = roll_max(h, 26), roll_min(l, 26)
    kijun = [(rmax26[i] + rmin26[i]) / 2.0 for i in range(n)]
    span_a = shift([(tenkan[i] + kijun[i]) / 2.0 for i in range(n)], 26)
    rmax52, rmin52 = roll_max(h, 52), roll_min(l, 52)
    span_b = shift([(rmax52[i] + rmin52[i]) / 2.0 for i in range(n)], 26)
    cloud_top = [_fmax(span_a[i], span_b[i]) for i in range(n)]
    std20 = sma([(c[i] - s20[i]) ** 2 if not _nan(s20[i]) else NAN for i in range(n)], 20)
    bb_up = [s20[i] + 2 * math.sqrt(std20[i]) if not _nan(std20[i]) else NAN for i in range(n)]
    bb_lo = [s20[i] - 2 * math.sqrt(std20[i]) if not _nan(std20[i]) else NAN for i in range(n)]
    bbw = [NAN] * n
    for i in range(n):
        if _nan(bb_up[i]) or _nan(bb_lo[i]) or _nan(s20[i]) or s20[i] <= 0:
            continue
        bbw[i] = (bb_up[i] - bb_lo[i]) / s20[i]
    pcmax, pcmin = prev_max(h, 20), prev_min(l, 20)
    pc_mid = [(pcmax[i] + pcmin[i]) / 2.0 for i in range(n)]
    aroon_up, aroon_dn = series_aroon(h, l, 25)
    psar = series_psar(h, l)
    smi = series_smi(h, l, c)
    stoch_rsi = series_stoch_rsi(c)
    obv = []
    acc = 0.0
    for i in range(n):
        acc += (1.0 if d1[i] > 0 else (-1.0 if d1[i] < 0 else 0.0)) * v[i]
        obv.append(acc)
    prevc10 = shift(c, 10)
    prevc5 = shift(c, 5)
    # 크로스(최근 3봉) — 각 비교를 한 번만 계산해 둔다
    m_gt, m_lt = _gt(macd, msig), _lt(shift(macd, 1), shift(msig, 1))
    macd_up = _any3([m_gt[i] and m_lt[i] for i in range(n)])
    a_gt, a_lt = _gt(s5, s20), _lt(shift(s5, 1), shift(s20, 1))
    cross_ma = _any3([a_gt[i] and a_lt[i] for i in range(n)])
    o_gt, o_lt = _gt(rsi, _const(30.0, n)), _lt(shift(rsi, 1), _const(30.0, n))
    os_rec = _any3([o_gt[i] and o_lt[i] for i in range(n)])
    disp = [NAN] * n
    for i in range(n):
        if _nan(c[i]) or _nan(s20[i]) or s20[i] <= 0:
            continue
        disp[i] = (c[i] / s20[i] - 1.0) * 100.0

    out = {}
    g_s5_s20, g_s20_s60, g_c_s5 = _gt(s5, s20), _gt(s20, s60), _gt(c, s5)
    out["ma_grid"] = [g_s5_s20[i] and g_s20_s60[i] and g_c_s5[i] for i in range(n)]
    out["bb"] = _gt(c, s20)
    out["ichimoku"] = _gt(c, cloud_top)
    out["pivot"] = _gt(c, pivot_prev_day(h, l, c, t))
    out["envelope"] = _gt(c, [x * 1.02 if not _nan(x) else NAN for x in s20])
    out["psar"] = _lt(psar, c)
    out["price_ch"] = _gt(c, pc_mid)
    out["ha"] = _gt(ha_c, ha_o)
    out["ab_ratio"] = _gt(ab, _const(0.5, n))
    out["ad_line"] = _gt(adl, shift(adl, 20))
    g_adx, g_di = _gt(adx, _const(20.0, n)), _gt(pdi, ndi)
    out["adx"] = [g_adx[i] and g_di[i] for i in range(n)]
    out["aroon"] = _gt(aroon_up, aroon_dn)
    out["aroon_osc"] = _gt([aroon_up[i] - aroon_dn[i] for i in range(n)], _const(0.0, n))
    out["atr"] = _gt(atr, sma(atr, 20))
    out["bwi"] = _gt(bbw, sma(bbw, 20))
    out["cci"] = _gt(cci, _const(100.0, n))
    out["cmf"] = _gt(cmf, _const(0.0, n))
    e3, e10 = ema(adl, 3), ema(adl, 10)
    out["chaikin_osc"] = _gt([e3[i] - e10[i] for i in range(n)], _const(0.0, n))
    out["cmo"] = _gt(cmo, _const(0.0, n))
    out["dmi"] = g_di
    out["elder_ray"] = _gt([h[i] - ema13[i] for i in range(n)], _const(0.0, n))
    out["macd"] = _gt(macd, msig)
    out["mass_index"] = _gt(mass, _const(27.0, n))          # mass >= 27 과 같은 조건
    out["mfi"] = _gt(mfi, _const(50.0, n))
    out["momentum"] = _gt([c[i] - prevc10[i] for i in range(n)], _const(0.0, n))
    out["nco"] = _gt(nco, _const(0.0, n))
    out["nvi"] = _gt(nvi, shift(nvi, 20))
    out["obv"] = _gt(obv, sma(obv, 20))
    out["pvi"] = _gt(pvi, shift(pvi, 20))
    out["rmi"] = _gt(series_rmi(c, 14, 6), _const(50.0, n))
    out["rsi"] = _gt(rsi, _const(50.0, n))
    out["rvi"] = _gt(rvi, rvi_sig)
    sonar = [NAN] * n
    for i in range(n):
        if _nan(prevc5[i]) or _nan(atr[i]) or atr[i] <= 0:
            continue
        sonar[i] = (c[i] - prevc5[i]) / atr[i]
    out["sonar"] = _gt(sonar, _const(0.5, n))
    out["stoch_fast"] = _gt(stoch_k, stoch_d)
    out["stoch_slow"] = _gt(slow_k, slow_d)
    out["smi"] = _gt(smi, _const(0.0, n))
    out["stoch_rsi"] = _gt(stoch_rsi, _const(50.0, n))
    out["trix"] = _gt(trix, trix_sig)
    out["vol_osc"] = _gt(sma(v, 5), sma(v, 20))
    out["vr"] = _gt(vr, _const(100.0, n))
    out["williams_r"] = _gt(wr, _const(-50.0, n))
    out["williams_ad"] = _gt(adl, sma(adl, 20))
    out["volume"] = _gt(v, sma(v, 20))
    out["value"] = _gt(tv, sma_tv)
    g_disp = _gt(disp, _const(0.0, n))
    out["disp20"] = [(g_disp[i] and disp[i] <= 10.0) for i in range(n)]
    out["shimri"] = _gt(series_psych(c, 12), _const(50.0, n))
    out["psych"] = _gt(series_psych(c, 10), _const(50.0, n))
    out["cross_macd"] = macd_up
    out["cross_ma"] = cross_ma
    out["os_recovery"] = os_rec
    out["not_overbought"] = _lt(rsi, _const(70.0, n))
    for k in KEYS:
        out[k] = [bool(x) for x in out[k]]
    return out


# ---------------------------------------------------------------- 편의 함수
def _cols(bars):
    o = [float(b["o"]) for b in bars]
    h = [float(b["h"]) for b in bars]
    l = [float(b["l"]) for b in bars]
    c = [float(b["c"]) for b in bars]
    v = [float(b.get("v") or 0.0) for b in bars]
    t = [int(b["t"]) for b in bars]
    return o, h, l, c, v, t


def score(o, h, l, c, v, t):
    """마지막 봉의 총점(0~51). 봉이 모자라면 None."""
    if not c:
        return None
    bits = compute(o, h, l, c, v, t)
    return sum(1 for k in KEYS if bits[k][-1])


def from_bars(bars, max_bars=MAX_BARS):
    """5분봉 리스트(오름차순) → (점수, 비트, 마지막 봉 시작시각). 모자라면 (None, {}, 0).

    **마감된 봉만** 넘겨야 한다(`engine.completed_bars(bars5, 5)`).
    """
    rows = list(bars or [])
    if max_bars and len(rows) > int(max_bars):
        rows = rows[-int(max_bars):]
    if len(rows) < 60:
        return None, {}, 0
    o, h, l, c, v, t = _cols(rows)
    bits = compute(o, h, l, c, v, t)
    last = {k: bool(bits[k][-1]) for k in KEYS}
    return sum(1 for k in KEYS if last[k]), last, int(t[-1])


# 종목·마감봉 단위 캐시 — 같은 5분봉 안에서 몇 번을 물어도 계산은 한 번
#  키: (종목, 마지막 봉 시각, 봉 수, 마지막 종가) — 같은 시각이라도 봉이 달라지면(반쪽 봉·다른 소스)
#  다시 계산하도록 봉 수·종가까지 본다.
_cache = {}                      # code -> ((ts, n, close), score, bits)


def score_for(code, bars, now_ts=None):
    """종목 코드 + 5분봉(마감봉) → 점수. 같은 마감봉이면 캐시 값을 그대로 준다.

    반환: {"score": int|None, "bar_ts": int, "cached": bool, "bits": {키: bool}|{}}
    """
    code = str(code or "")
    rows = list(bars or [])
    if not rows:
        return {"score": None, "bar_ts": 0, "cached": False, "bits": {}}
    if MAX_BARS and len(rows) > MAX_BARS:
        rows = rows[-MAX_BARS:]
    last_ts = int(rows[-1].get("t") or 0)
    try:
        key = (last_ts, len(rows), round(float(rows[-1].get("c") or 0.0), 4))
    except (TypeError, ValueError):
        key = (last_ts, len(rows), 0.0)
    got = _cache.get(code)
    if got and got[0] == key:
        return {"score": got[1], "bar_ts": last_ts, "cached": True, "bits": got[2]}
    sc, bits, ts = from_bars(rows, max_bars=MAX_BARS)
    if len(_cache) > CACHE_MAX:
        _cache.clear()           # 단순·안전 — 종목이 600개를 넘는 일은 없다
    _cache[code] = (key, sc, bits)
    return {"score": sc, "bar_ts": ts or last_ts, "cached": False, "bits": bits}


def clear_cache():
    _cache.clear()


ALPHA3_KEYS = ("chaikin_osc", "williams_ad", "smi", "not_overbought")


def alpha3_priority_score(score, bits):
    """우선순위 정렬용 알파 3점 보정 점수.

    상한 게이트(≤ 22·≤ 35)와 로그에 남는 `score`(0~51)는 그대로 두고,
    동시 후보 우선순위 정렬 시 핵심 4개(Chaikin Osc · Williams A/D · SMI · 과매수 회피)가
    켜져 있으면 1점 대신 3점(+2점 가산)으로 반영한다.
    """
    if score is None:
        return None
    extra = 2 * sum(1 for k in ALPHA3_KEYS if (bits or {}).get(k))
    return int(score) + extra


def labels(bits):
    """켜진 지표 이름들 — 화면·로그 설명용."""
    return [NAME.get(k, k) for k in KEYS if bits.get(k)]
