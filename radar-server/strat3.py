"""🚀 3번 전략 — 2번 전략 + `당일 +2.0% 종가 익절` (2026-12-17 실서버 반영).

검증 원본: `work/po_sim/report_1y_strategy2_muse_final5.md`
  1년(2025-12-15 ~ 2026-12-15 · 245거래일 · 240종목) · 단리 250만 · **2슬롯(50:50)**
  **320건 · +539.1만(+215.64%) · 일평균 +0.482% · 고점대비 MDD -6.65% · 13/13달 흑자**
  8M +123.8% / 4M +91.6% / 왕복 0.40% 스트레스 +187.1% · 승률 61.9%

## 진입 4축 (동시에 후보가 뜨면 **51점 낮은 순**)

| 축 | 신호 | 51종 상한 |
|---|---|---|
| **C12B** | `10↔5`·`5↔3` 당일 첫 돌파 + 기존 C12+ 게이트(15·30·60 역배열 · 직하위 3선·EMA·장기5 · 2+3+4 · 일봉 정배열 제외 · 거래대금 3.6억 · 등락 +3% 미만) — **일봉 60봉 바닥지지(window_low_ok)는 해제** | **≤22** (막히면 당일 포기) |
| **S1** | 5개 짝(`5↔3`·`10↔5`·`15↔10`·`30↔15`·`60↔30`) 중 하나의 상위 봉 종가가 8가중 이평(11~555)을 **위로 교차** + 당일 등락 **> +3%** + 5분 `555`선 이격 **-10~-5%** + 장중 동일가중 지수 **≥ 0%** + 과열 아님(D-1 기준 20일 +35%·120일선 +25% 미만) + 감시 풀 안 | 없음 |
| **A11W60** | 60분봉 `11선` 상향 교차(직전 60분봉 11~99 역배열) + **D-1 일봉 11~99 역배열** | ≤35 |
| **C2W1** | 1분봉 11~99 정배열(현재·직전) + 단기(1·3·5·7·9) 역→정 전환 + **60분 11~99 역배열** | ≤35 |
| **A99S15** | 15분 **SMA 99** 상향 교차(직전 15분 11~99 역배열) + **30분 장기 4선(111·333·666·999) 역배열** | ≤35 |

## 청산

- **손절 `-6%`** (당일·익일·프리장 모두). 진입 즉시 감시.
- **익절 `+7%`** — 단, **당일 Top 3 테마** 종목은 익절을 풀고 아침까지 홀딩(손절만 유지).
- **당일 `+2.0%` 종가 익절** — 익일 09:00로 넘길 **일반(Top3 제외)** 종목이 **15:25 기준 +2.0% 이상**이면
  밤새 넘기지 않고 **15:30 종가(동시호가)** 에 전량 매도. 프리장 +7% 익절 구간은 건드리지 않는다.
- **익일 09:00 시가 청산** — 갭(=09:00 시가 ÷ 진입일 종가 − 1) **≥ +1%** 이고 **09:00~09:05 상승**이면
  **09:15까지 연장**(그 구간에도 +7%/-6% 작동), 아니면 09:00에 매도.
- 장마감(19:50) 정리 없음 — 3번 전략은 **정규장(09:00~15:30) 진입 + 익일 09:00 청산**이다.

## 실서버에서 시뮬과 다른 점 (정직하게 남긴다)

1. **Top3 테마 판정** — 시뮬은 그 분까지의 테마 평균 등락 순위(240종목)를 썼고,
   실서버는 감시 풀 200종목의 테마 평균 등락 순위로 매기고 진입 시점에 고정한다(`theme_top3`).
   순위는 게이트(평균 > 0 · +4% 이상 2개)를 통과한 테마만 대상이다(2026-12-17).
2. **장중 지수(mkt_rt)** — 시뮬은 240종목 동일가중 지수, 실서버는 **감시 풀 200종목 동일가중**.
3. **C12B 이벤트** — 시뮬의 `C12B` 재구성과 1:1 같지 않다. 실서버 정본 판정
   (`engine.ultra_flags` + C12 프리셋)을 그대로 쓰고 window_low_ok 만 해제한다.
4. **체결가** — 15:30 종가·09:00 시가는 동시호가·시장가 체결이라 판정가와 몇 bp 차이가 난다.

이 파일은 **판단만** 한다(네트워크·파일·상태 없음). 매매는 `trader.py` 가 한다.
"""

from __future__ import annotations

import datetime as dt

import engine

# =============================================================== 상수
SLEEVE_C12 = "C12B"
SLEEVE_S1 = "S1"
AUDIT_SLEEVES = ("A11W60", "C2W1", "A99S15")
ALL_SLEEVES = (SLEEVE_C12, SLEEVE_S1) + AUDIT_SLEEVES

MID = (11, 22, 33, 44, 55, 66, 77, 88, 99)      # 중기 9선 (감사 신호·일봉 배열)
SHORT = (1, 3, 5, 7, 9)                          # 단기 5선 (C2 전환)
LONG = (111, 333, 666, 999)                      # 장기 4선 (A99 의 30분 배열)

# S1 — 상위 봉이 교차를 볼 5개 짝 (상위 분, 하위 분)
S1_PAIRS = (("5_3", 5, 3), ("10_5", 10, 5), ("15_10", 15, 10),
            ("30_15", 30, 15), ("60_30", 60, 30))
S1_CHG_MIN = 3.0                                 # 당일 등락 > +3% (C12 와 반대)
S1_D555_LO, S1_D555_HI = -10.0, -5.0             # 5분 555선 이격 % (초과 ~ 이하)
S1_MKT_MIN = 0.0                                 # 장중 동일가중 지수 ≥ 0%
# 과열 제외 — D-1 종가 기준 (시뮬 nx_lib.day_feats 와 같은 값)
HOT_RET20 = 35.0
HOT_DMA120 = 25.0

# 51종 상한 (5분봉 600봉 점수 0~51)
SCORE51_C12 = 22
SCORE51_AUD = 35
SCORE51_S1 = None                                # S1 은 상한 없음

# Top3 테마 게이트 — 시뮬 `sec_tag.py` 의 `s_gate` 와 같은 정의(2026-12-17)
TOP3_AVG_MIN = 0.0                               # 테마 평균 등락률 > 0.0
TOP3_UP4_PCT = 4.0                               # 당일 등락률 +4.0% 이상
TOP3_UP4_COUNT = 2                               # 그 종목이 2개 이상

# 청산
TP_PCT = 7.0
SL_PCT = -6.0
EOD_TP_PCT = 2.0                                 # 3번 전략 신규 — 15:25 판정 → 15:30 종가
EOD_JUDGE_HM = 15 * 60 + 25                      # 15:25
EOD_CLOSE_HM = 15 * 60 + 30                      # 15:30
OPEN_HM = 9 * 60                                 # 익일 09:00
MORN_EXT_HM = 9 * 60 + 15                        # 아침 탄력 09:15
MORN_CHK_HM = 9 * 60 + 5                         # 09:00~09:05 상승 확인
GAP_EXT_MIN = 1.0                                # 갭 ≥ +1% 일 때만 연장 후보

# 슬롯
SLOTS = 2
SLOT_FRAC = 0.5

# 매매 시간 — 정규장만 (프리·애프터 없음)
REG_OPEN = dt.time(9, 0)
REG_ENTRY_END = dt.time(15, 18)                  # 정규장 시장가 접수 마감과 같은 시각
REG_CLOSE = dt.time(15, 30)

RANK_LABEL = {SLEEVE_C12: "짝선 C12+", SLEEVE_S1: "S1 5짝",
              "A11W60": "감사 60분 A11", "C2W1": "감사 1분 C2", "A99S15": "감사 15분 A99"}
SCORE_LIMIT = {SLEEVE_C12: SCORE51_C12, SLEEVE_S1: SCORE51_S1,
               "A11W60": SCORE51_AUD, "C2W1": SCORE51_AUD, "A99S15": SCORE51_AUD}


# =============================================================== 봉·이평 도우미
# 512MB 서버 — 같은 종목·같은 봉을 12초마다 다시 계산하지 않도록 마지막 봉 시각으로 캐시한다.
_WM_CACHE = {}
_WM_CACHE_MAX = 48
_WM_HITS = 0


def _cached(key, rows, builder):
    """(종목·분봉·마지막 봉 시각·봉 수) 가 같으면 앞서 만든 이평을 그대로 쓴다."""
    global _WM_HITS
    last = int(rows[-1]["t"]) if rows else 0
    lastc = round(float(rows[-1]["c"]), 4) if rows else 0.0
    ck = (key, len(rows), last, lastc)   # 마지막 봉 시각·종가까지 — 내용이 바뀌면 다시 만든다
    got = _WM_CACHE.get(ck)
    if got is not None:
        _WM_HITS += 1
        return got
    obj = builder(rows)
    _WM_CACHE[ck] = obj
    while len(_WM_CACHE) > _WM_CACHE_MAX:
        _WM_CACHE.pop(next(iter(_WM_CACHE)))
    return obj


def clear_cache():
    _WM_CACHE.clear()


def _wm(rows, pc1=False):
    """8가중 이평 — PC 상한선(2번)은 끄고 만든다(감사 신호 정의와 같다)."""
    return engine.WeightedMA(rows, pc1=bool(pc1))


def wm(code, tf, rows):
    """캐시되는 8가중 이평(PC 없음)."""
    return _cached((str(code), str(tf)), rows, _wm)


def sma(code, tf, rows):
    """캐시되는 단순 이평(A99 신호용)."""
    return _cached((str(code), str(tf), "sma"), rows, _sma_wm)


def _rev(w, ws, idx):
    """ws 순서대로 짧은 선 < 긴 선(역배열). 값이 모자라면 False."""
    for a, b in zip(ws[:-1], ws[1:]):
        va, vb = w.ma(a, idx), w.ma(b, idx)
        if va is None or vb is None or not (va < vb):
            return False
    return True


def _fwd(w, ws, idx):
    """ws 순서대로 짧은 선 > 긴 선(정배열)."""
    for a, b in zip(ws[:-1], ws[1:]):
        va, vb = w.ma(a, idx), w.ma(b, idx)
        if va is None or vb is None or not (va > vb):
            return False
    return True


def _cross_up(w, n, idx):
    """idx 봉에서 종가가 n선을 아래→위로 뚫었나 (직전 봉 종가 ≤ 직전 n선)."""
    if idx < 1:
        return False
    now_ma, prev_ma = w.ma(n, idx), w.ma(n, idx - 1)
    if now_ma is None or prev_ma is None:
        return False
    return w.closes[idx] > now_ma and w.closes[idx - 1] <= prev_ma


class _SMA:
    """단순이평(typical price) — `engine.WeightedMA` 와 같은 조회 인터페이스(ma·closes·n)."""

    __slots__ = ("bars", "closes", "n", "_cum")

    def __init__(self, rows):
        self.bars = rows
        self.closes = [b["c"] for b in rows]
        self.n = len(rows)
        cum = [0.0]
        acc = 0.0
        for b in rows:
            acc += (b["h"] + b["l"] + b["c"]) / 3.0
            cum.append(acc)
        self._cum = cum

    def ma(self, n, idx=None):
        if idx is None:
            idx = self.n - 1
        n = int(n)
        if n <= 0 or idx + 1 < n or idx >= self.n:
            return None
        return (self._cum[idx + 1] - self._cum[idx + 1 - n]) / float(n)


def _today(t):
    return dt.datetime.fromtimestamp(int(t), engine.KST).date()


def _as_date(v):
    if v is None or isinstance(v, dt.date):
        return v
    return dt.date.fromisoformat(str(v)[:10])


def daily_prev(rows, today=None):
    """D-1 까지의 일봉 — 오늘(미완성) 봉은 뺀다."""
    out = [b for b in (rows or []) if isinstance(b, dict) and b.get("c")]
    if not out:
        return []
    today = _as_date(today)
    if today is not None and _today(out[-1]["t"]) >= today:
        out = out[:-1]
    return out


def daily_rev_mid(rows, today=None):
    """D-1 일봉 11~99 8가중 역배열 — A11W60 의 두 번째 조건.

    일봉은 길게(수백 봉) 받아 통째로 쓴다 — 지표 워밍업이 잘리면 배열 판정이 달라진다.
    """
    rows = daily_prev(rows, today)
    if len(rows) < 110:
        return False
    w = _wm(rows)
    return _rev(w, MID, w.n - 1)


def slash_flags(rows, today=None):
    """S1 과열 제외 — D-1 까지 20일 +35% 이상이거나 120일선 +25% 이상이면 True."""
    rows = daily_prev(rows, today)
    c = [b["c"] for b in rows]
    if len(c) < 21:
        return False
    ret20 = (c[-1] / c[-21] - 1.0) * 100.0
    dma120 = None
    if len(c) >= 120:
        dma120 = (c[-1] / (sum(c[-120:]) / 120.0) - 1.0) * 100.0
    return bool(ret20 >= HOT_RET20 or (dma120 is not None and dma120 >= HOT_DMA120))


def d555(bars5):
    """5분봉 555선 이격 % — (종가 − 555선) / 555선 × 100."""
    if not bars5 or len(bars5) < 560:
        return None
    w = _wm(bars5[-700:])
    ma = w.ma(555)
    if not ma:
        return None
    return (w.closes[-1] / ma - 1.0) * 100.0


def mkt_rt(chgs):
    """장중 동일가중 지수 — 감시 풀 종목 등락률 평균(직전 완료분 기준)."""
    vals = [float(x) for x in (chgs or []) if x is not None]
    if not vals:
        return None
    return sum(vals) / len(vals)


def theme_top3(pool, theme_of):
    """당일 Top 3 테마 — (종목코드, 종목명, 등락) 목록 → (상위3 테마 집합, 테마별 평균).

    `기타`는 순위에서 빼고, **게이트**를 통과한 테마만 Top 3 후보에 든다(시뮬
    `sec_tag.py` 의 `s_gate` 와 같은 정의 — 2026-12-17 감사팀장 최종 재검증):
      · 테마 평균 등락률 `> 0.0`
      · 당일 등락률 `+4.0%` 이상 종목이 `2`개 이상
    """
    acc = {}
    for code, name, chg in (pool or []):
        if chg is None:
            continue
        try:
            c = float(chg)
        except (TypeError, ValueError):
            continue
        th = theme_of(name) or "기타"
        if th == "기타":
            continue
        a = acc.setdefault(th, [0.0, 0, 0])
        a[0] += c
        a[1] += 1
        if c >= TOP3_UP4_PCT:
            a[2] += 1
    avg = {th: v[0] / v[1] for th, v in acc.items() if v[1]}
    eligible = [th for th, v in acc.items()
                if v[1] and theme_gate_pass(avg[th], v[2])]
    order = sorted(((th, avg[th]) for th in eligible), key=lambda x: -x[1])
    return {th for th, _ in order[:3]}, avg


def theme_gate_pass(avg, up4_count):
    """그날의 Top3 후보 자격 — 테마 평균 > 0.0 AND +4.0% 이상 종목 수 >= 2."""
    return (avg is not None and float(avg) > TOP3_AVG_MIN
            and int(up4_count or 0) >= TOP3_UP4_COUNT)


# =============================================================== 감사 3종 신호
def sig_a11w60(bars60, rev_daily, code=""):
    """A11W60 — 60분봉 11선 상향 교차(직전 봉 11~99 역배열) + D-1 일봉 11~99 역배열."""
    if not bars60 or len(bars60) < 120 or not rev_daily:
        return None
    w = wm(code, 60, bars60)
    i = w.n - 1
    if not _rev(w, MID, i - 1):
        return None
    if not _cross_up(w, 11, i):
        return None
    return {"sleeve": "A11W60", "pair": "60_30", "n": 11,
            "bar_start": int(bars60[-1]["t"]), "bar_time": _hm_str(bars60[-1]["t"] + 3600),
            "why": "60분 11선 상향 교차 + 일봉 역배열"}


def sig_c2w1(bars1, bars60, code=""):
    """C2W1 — 1분봉 11~99 정배열(현재·직전) + 단기 역→정 전환 + 60분 11~99 역배열."""
    if not bars1 or len(bars1) < 140 or not bars60 or len(bars60) < 120:
        return None
    w = wm(code, 1, bars1)
    i = w.n - 1
    if not (_fwd(w, MID, i) and _fwd(w, MID, i - 1)):
        return None
    if not (_rev(w, SHORT, i - 1) and _fwd(w, SHORT, i)):
        return None
    w60 = wm(code, 60, bars60)
    if not _rev(w60, MID, w60.n - 1):
        return None
    return {"sleeve": "C2W1", "pair": "1_60", "n": None,
            "bar_start": int(bars1[-1]["t"]), "bar_time": _hm_str(bars1[-1]["t"] + 60),
            "why": "1분 C2 전환 + 60분 역배열"}


def sig_a99s15(bars15, bars30, code=""):
    """A99S15 — 15분 SMA 99 상향 교차(직전 15분 11~99 역배열) + 30분 장기 4선 역배열."""
    if not bars15 or len(bars15) < 120 or not bars30 or len(bars30) < LONG[-1]:
        return None
    w15 = sma(code, 15, bars15)
    i = w15.n - 1
    if not _rev(w15, MID, i - 1):
        return None
    if not _cross_up(w15, 99, i):
        return None
    w30 = sma(code, 30, bars30)
    if not _rev(w30, LONG, w30.n - 1):
        return None
    return {"sleeve": "A99S15", "pair": "15_30", "n": 99,
            "bar_start": int(bars15[-1]["t"]), "bar_time": _hm_str(bars15[-1]["t"] + 900),
            "why": "15분 SMA99 상향 교차 + 30분 장기 4선 역배열"}


def _sma_wm(rows):
    """미가중(단순) 이평 — A99 신호는 SMA 로 본다(감사 정의 그대로).

    `WeightedMA` 에 거래량 1을 넣으면 지표 점수 때문에 가중치가 1이 되지 않아 SMA 가 아니다.
    여기서는 누적합으로 정확한 단순평균을 만든다(감사 `audit_lib.ma_lines(typ, ones, …)` 와 같은 식).
    """
    return _SMA(rows)


# =============================================================== S1 신호
def sig_s1(bars_by_tf, code=""):
    """S1 — 5개 짝 상위 봉 종가가 8가중 이평(11~555)을 위로 교차했나.

    돌려주는 것은 마지막 '완성' 상위 봉에서의 교차 하나뿐이다(실시간이 잡을 수 있는 자리).
    """
    out = []
    for label, hi, lo in S1_PAIRS:
        rows = (bars_by_tf or {}).get(hi) or []
        if len(rows) < 130:
            continue
        w = wm(code, hi, rows)
        i = w.n - 1
        for n in (11, 22, 33, 44, 55, 66, 77, 88, 99, 111, 222, 333, 444, 555):
            if _cross_up(w, n, i):
                out.append({"sleeve": SLEEVE_S1, "pair": label, "n": n,
                            "bar_start": int(rows[-1]["t"]),
                            "bar_time": _hm_str(rows[-1]["t"] + hi * 60),
                            "why": f"{label} {n}선 상향 교차"})
    return out


def _hm_str(t):
    return dt.datetime.fromtimestamp(int(t), engine.KST).strftime("%H:%M")


# =============================================================== 묶음 판정
def hits(bars, ctx, on, code=""):
    """한 종목의 4축 신호를 모두 본다.

    bars: {1: [...], 3: [...], 5: [...], 10: [...], 15: [...], 30: [...], 60: [...]}
    ctx : {"chg":…, "d555":…, "mkt_rt":…, "hot":…, "rev_daily":…, "in_pool":…}
          `rev_daily`·`d555`·`hot` 은 무거운 계산이라 부르는 쪽에서 한 번만 만들어 넘긴다.
    on  : {"s1":bool, "audit":bool, "c2w1":bool, "a99s15":bool, "a11w60":bool}
    """
    on = on or {}
    out = []
    if on.get("s1", True):
        chg = ctx.get("chg")
        d5 = ctx.get("d555")
        mrt = ctx.get("mkt_rt")
        if (ctx.get("in_pool") and chg is not None and float(chg) > S1_CHG_MIN
                and d5 is not None and S1_D555_LO < float(d5) <= S1_D555_HI
                and mrt is not None and float(mrt) >= S1_MKT_MIN
                and not ctx.get("hot")):
            out.extend(sig_s1(bars, code))
    if on.get("audit", True):
        if on.get("a11w60", True):
            h = sig_a11w60((bars or {}).get(60), ctx.get("rev_daily"), code)
            if h and ctx.get("in_pool"):
                out.append(h)
        if on.get("c2w1", True):
            h = sig_c2w1((bars or {}).get(1), (bars or {}).get(60), code)
            if h and ctx.get("in_pool"):
                out.append(h)
        if on.get("a99s15", True):
            h = sig_a99s15((bars or {}).get(15), (bars or {}).get(30), code)
            if h and ctx.get("in_pool"):
                out.append(h)
    return out


def pick(res_hits, score51):
    """동시에 여러 축이 뜨면 **51점 낮은 순** → 그다음 등락 낮은 순 → 코드 순.

    `score51` 은 그 종목의 5분봉 점수(모르면 None → 맨 뒤).
    """
    def key(h):
        sc = score51 if isinstance(score51, (int, float)) else 999
        return (sc, h.get("chg", 0.0) if h.get("chg") is not None else 0.0, h.get("code") or "")
    return sorted(res_hits, key=key)


SMALL_GOLDEN_PENALTY = 5
SMALL_PAIR_MAP = {
    "5_3":   (3,  18, 55),
    "10_5":  (5,  22, 66),
    "15_10": (10, 16, 49),
    "30_15": (15, 22, 66),
    "60_30": (30, 22, 66),
}
SMALL_PAIR_DEFAULT = (5, 22, 66)


def small_golden_11_33(bars, pair, code=""):
    """작은 분봉 직전 완성봉 기준 8가중 11선 > 33선(정배열=True) 판정.

    `bars` 는 `ws_feed.barset(..., completed_only=True)` 에서 온 완성봉 목록이다.
    """
    tf, p11, p33 = SMALL_PAIR_MAP.get(str(pair or ""), SMALL_PAIR_DEFAULT)
    rows = (bars or {}).get(tf) or []
    if len(rows) < p33:
        return False
    w = wm(code or f"sg_{tf}", tf, rows)
    i = w.n - 1
    v11, v33 = w.ma(p11, i), w.ma(p33, i)
    if v11 is None or v33 is None:
        return False
    return bool(v11 > v33)


def cand_sort_key(score51, small_golden=False, chg=0.0, code=""):
    """동시 후보 우선순위 키.

    보정 점수(역배열 0 / 정배열 +5) → 동점 시 역배열(0) 우선 → 등락 낮은 순 → 코드 순.
    """
    sc = int(score51) if isinstance(score51, (int, float)) else 999
    pen = SMALL_GOLDEN_PENALTY if small_golden else 0
    return (sc + pen, 1 if small_golden else 0, float(chg or 0.0), str(code or ""))


def score_ok(sleeve, score51):
    """축별 51점 상한 — S1 은 상한 없음."""
    lim = SCORE_LIMIT.get(sleeve)
    if lim is None:
        return True
    if score51 is None:
        return True                      # 점수를 모르면 막지 않는다(C12 는 trader 가 따로 막는다)
    return int(score51) <= int(lim)


# =============================================================== 청산 판단
def morning_plan(gap, up5, beyond):
    """익일 09:00 청산 계획 — "open"(09:00 시가) / "wait"(09:05 판단) / "ext15"(09:15).

    gap   : 09:00 시가 ÷ 진입일 종가 − 1 (%)
    up5   : 09:00~09:04 종가 ≥ 09:00 시가
    beyond: 09:00 시가가 이미 +7%·-6% 밖(계획 없이 즉시 익절·손절)
    """
    if beyond:
        return "open"
    if gap is None or float(gap) < GAP_EXT_MIN:
        return "open"
    if up5 is None:
        return "wait"
    return "ext15" if up5 else "open"


def eod_close_hit(ret_pct, thr=EOD_TP_PCT):
    """당일 종가 익절 대상인가 — 15:25 기준 수익률이 문턱 이상."""
    if ret_pct is None:
        return False
    return float(ret_pct) >= float(thr)


def in_reg_entry(t):
    """정규장 매수 창(09:00~15:18) — 3번 전략은 프리·애프터에 사지 않는다."""
    return REG_OPEN <= t <= REG_ENTRY_END


def in_eod_window(t):
    """당일 종가 익절 판정·주문 창(15:25~15:30 동시호가)."""
    return dt.time(15, 25) <= t <= dt.time(15, 29, 59)


def morning_open_window(t):
    """익일 09:00 시가 청산 창(09:00~09:00:59)."""
    return dt.time(9, 0) <= t <= dt.time(9, 0, 59)


def morning_check_window(t):
    """09:05 아침 탄력 판단 창."""
    return dt.time(9, 5) <= t <= dt.time(9, 5, 59)


def morning_ext_window(t):
    """09:15 연장 청산 창."""
    return dt.time(9, 15) <= t <= dt.time(9, 15, 59)
