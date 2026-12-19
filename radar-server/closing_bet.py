"""🌙 종가베팅 — 15:20 판정 → 15:30 장 마감 동시호가 매수 → 익일 09:00 시가 청산.

김규봉님 확정(2026-12-19) **Z-종가** — 거래대금 배수 `1.0배` 단독 · 등락 `+4~+12%`.
검증 원본

  · `work/po_sim2s/audit_kk_cb_bal1_report.md` — 본체(3번 전략) 고정 · 종가베팅만 교체
    (거래대금 1.0배 · 거래량 배수 없음 · 공휴일 전일 차단 OFF) → 1년 `+280.69%` (종가 비중 1.0)
  · 이전 `B`(2026-12-18) — 통합 거래량 1.16배 · 등락 `+3~+9%` (`report_1y_cb_vol_unify.md`)

## 규칙

| 단계 | 시각(KST) | 내용 |
|---|---|---|
| 레짐 | 장전/캐시 | **D-1 코스닥 종가 ≥ 5일선** 일 때만 (당일 장중 값 안 씀) |
| 판정 | **15:19** | 등락 `+4.0~+12.0%` · 종가 ≥ 당일(09:00~15:19) 고가 × `0.98` · 과열 제외 |
| 거래대금 | 15:19 | `09:00~15:19` 통합(`_AL`) 분봉 누적 거래대금 `Σ abs(종가)×거래량` ÷ `D-1` 까지 20거래일 통합 일봉 평균 `abs(종가)×거래량` ≥ **`1.0`** |
| 매수 | 15:20~15:29 | 빈 슬롯 수만큼, **당일 상승률 낮은 순** · 금액 = 슬롯 × `cb_slot_pct`(0.5/1.0) |
| 확정 | 15:31 | 미체결·거부는 `kt10003` 취소 + 슬롯 원복 |
| 매도 | 익일 08:30~08:55 | KRX **장전 동시호가**(`trde_tp="3"` 시장가)로 09:00 시가 전액 청산 |
| 확인 | 익일 09:00:10~09:01 | `kt00007` 로 체결 확인 · 미체결 잔량은 취소 후 **즉시 시장가 폴백** |

**거래량 배수 조건은 없다**(기존 1.16배 거래량 배수 필터 제거 — 거래대금 배수 1.0배 단독).
**프리장(08:00~08:59)과 15:20~15:30 종가 동시호가 봉은 판정에서 뺀다.**
`ws_feed` 의 FID 13(누적거래량)은 프리마켓 틱에서도 쌓이므로(같은 감시 종목이 08:05 부터
프리장 체결을 받는다) 그대로 쓰면 백테스트와 어긋난다 → 거래대금 분자도 **`ka10080 {code}_AL`
분봉의 09:00~15:19 합**으로 맞춘다. 분모도 같은 기준(`ka10081 {code}_AL` 일봉)이다.
(분모 산식 `abs(종가 cur_prc) × 거래량 trde_qty` 는 `audit_kk_cb_bal1.py` 의 일거래대금과 같다.)

이 파일은 **판단만** 한다(네트워크·파일·상태 없음). 주문·장부는 `trader.py` 가 한다.
"""

from __future__ import annotations

import datetime as dt

# =============================================================== 시각 (KST)
JUDGE_HM = 15 * 60 + 19                  # 15:19 — 연속매매 마지막 1분봉
REG_FROM = dt.time(9, 0)                 # 정규장 시작(프리장 제외)
REG_TO = dt.time(15, 20)                 # 15:20:00 부터는 종가 동시호가 — 판정에서 뺀다
BUY_FROM = dt.time(15, 20)               # 장 마감 동시호가 매수 접수
BUY_TO = dt.time(15, 29, 59)
CONFIRM_FROM = dt.time(15, 31)           # 미체결·거부 확인·취소
CONFIRM_TO = dt.time(15, 59, 59)
PRE_FROM = dt.time(8, 30)                # KRX 장전 동시호가 접수
PRE_TO = dt.time(8, 55)
OPEN_FROM = dt.time(9, 0, 10)            # 익일 09:00 시가 체결 확인
OPEN_TO = dt.time(9, 1, 30)

# =============================================================== 조건
CHG_MIN = 4.0                            # 당일 등락 하한 %
CHG_MAX = 12.0                           # 당일 등락 상한 %
HIGH_RATIO = 0.98                        # 15:19 종가 ≥ 당일 고가 × 0.98
TURNOVER_MULT = 1.0                      # 거래대금 배수 — 당일 누적 ÷ 20일 평균 ≥ 1.0 (단독)
TURNOVER_DAYS = 20                       # 분모: D-1 까지 20거래일 평균 일거래대금
HOT5_PCT = 20.0                          # 과열 — 최근 5일 +20%↑ 제외
HOT20_PCT = 35.0                         # 과열 — 최근 20일 +35%↑ 제외

SLOT_PCTS = (0.5, 1.0)                   # 빈 칸 50%(워밍업) · 100%
SLOT_PCT_DEFAULT = 0.5

# 화면·로그 표기
LABEL = "🌙 종가베팅"
RANK_LABEL = "종가베팅"
WHY_BUY = "🌙 종가베팅 — 15:19 판정 → 15:30 종가 동시호가"
WHY_SELL = "🌙 종가베팅 — 익일 09:00 시가 청산"


# =============================================================== 시각 판정
def _t(txt):
    """`datetime.time` 또는 `"HH:MM"` → time."""
    if isinstance(txt, dt.datetime):
        return txt.time()
    if isinstance(txt, dt.time):
        return txt
    try:
        h, m = str(txt or "").split(":")
        return dt.time(int(h), int(m))
    except (TypeError, ValueError):
        return dt.time(0, 0)


def in_buy_window(t):
    """15:20~15:29 — 장 마감 동시호가 매수 접수 창."""
    return BUY_FROM <= _t(t) <= BUY_TO


def in_confirm_window(t):
    """15:31~15:59 — 미체결·거부 확인(취소·슬롯 원복) 창."""
    return CONFIRM_FROM <= _t(t) <= CONFIRM_TO


def in_premarket_sell_window(t):
    """익일 08:30~08:55 — KRX 장전 동시호가 매도 접수 창."""
    return PRE_FROM <= _t(t) <= PRE_TO


def in_open_check(t):
    """익일 09:00:10~09:01:30 — 시가 체결 확인 창."""
    return OPEN_FROM <= _t(t) <= OPEN_TO


# =============================================================== 봉·가격
def _day_of(ts):
    """epoch → KST 날짜(datetime.date)."""
    try:
        return dt.datetime.fromtimestamp(int(ts), dt.timezone(dt.timedelta(hours=9))).date()
    except (TypeError, ValueError, OSError):
        return None


def _as_date(day):
    if day is None or isinstance(day, dt.date):
        return day
    try:
        return dt.date.fromisoformat(str(day)[:10])
    except ValueError:
        return None


def regular_rows(bars, day=None):
    """분봉 → **오늘 09:00~15:19 정규장** 봉만(프리장·종가 동시호가 제외).

    `bars` 는 `trader` 의 1분봉 시리즈(`[{"t","o","h","l","c","v"}]`) 또는
    `ka10080 {code}_AL` rows 를 `engine.kc_rows_to_bars` 로 바꾼 목록이다.
    """
    d = _as_date(day) or dt.date.today()
    out = []
    for b in bars or []:
        if not isinstance(b, dict):
            continue
        bd = _day_of(b.get("t"))
        if bd != d:
            continue
        tm = dt.datetime.fromtimestamp(int(b["t"]), dt.timezone(dt.timedelta(hours=9))).time()
        if REG_FROM <= tm < REG_TO:
            out.append(b)
    return out


def judge_price(rows):
    """15:19 판정가 — 정규장 마지막 봉의 종가."""
    rows = [r for r in (rows or []) if r.get("c")]
    return float(rows[-1]["c"]) if rows else None


def day_high(rows):
    """당일(09:00~15:19) 고가 — 프리장·동시호가 제외."""
    hs = [float(r["h"]) for r in (rows or []) if r.get("h")]
    return max(hs) if hs else None


def chg_pct(price, prev_close):
    """등락률 % — 값이 없으면 None."""
    try:
        p, pc = float(price), float(prev_close)
    except (TypeError, ValueError):
        return None
    if p <= 0 or pc <= 0:
        return None
    return (p / pc - 1.0) * 100.0


def chg_ok(chg):
    """당일 등락 `+4.0~+12.0%`."""
    return chg is not None and CHG_MIN <= float(chg) <= CHG_MAX


def high_ok(price, high, ratio=HIGH_RATIO):
    """고가권 마감 — 15:19 종가가 당일 고가의 `98%` 이상."""
    try:
        p, h = float(price), float(high)
    except (TypeError, ValueError):
        return False
    if p <= 0 or h <= 0:
        return False
    return p >= h * float(ratio)


# =============================================================== 과열 제외
def daily_closes(daily, day=None):
    """일봉 → **D-1 까지** 종가 목록(오늘 봉 제외)."""
    d = _as_date(day)
    out = []
    for b in daily or []:
        if not isinstance(b, dict) or not b.get("c"):
            continue
        bd = _day_of(b.get("t"))
        if bd is None:
            continue
        if d is not None and bd >= d:
            continue
        out.append(float(b["c"]))
    return out


def hot_excluded(closes, hot5=HOT5_PCT, hot20=HOT20_PCT):
    """과열 제외 — D-1 종가 기준 `5일 +20%↑` 또는 `20일 +35%↑`.

    검증(`nx_lib.day_feats`)과 같은 식: 5일 = 전일 ÷ (t−6), 20일 = 전일 ÷ (t−21).
    """
    c = [float(x) for x in (closes or []) if x]
    if len(c) < 21:
        return False                        # 봉이 모자라면 막지 않는다(3번 전략과 같은 태도)
    cur = c[-1]
    r5 = (cur / c[-6] - 1.0) * 100.0 if c[-6] else 0.0
    r20 = (cur / c[-21] - 1.0) * 100.0 if c[-21] else 0.0
    return bool(r5 >= float(hot5) or r20 >= float(hot20))


# =============================================================== 거래대금 1.0배
def _qty(v):
    """키움 숫자 문자열(부호·쉼표) → abs(float). 없으면 None."""
    try:
        return abs(float(str(v).replace(",", "").strip()))
    except (TypeError, ValueError):
        return None


def turnover_numerator(rows):
    """분자 — `09:00~15:19` 정규장 누적 **거래대금**(원) = `Σ abs(종가) × 거래량`.

    `rows` 는 `ka10080 {code}_AL` 분봉(1분) 중 `regular_rows` 로 프리장·15:20 동시호가를
    뺀 것. 통합(KRX+NXT) 분봉이라 분모와 기준이 같다.
    """
    total = 0.0
    for r in rows or []:
        if not isinstance(r, dict):
            continue
        c = _qty(r.get("c"))
        v = _qty(r.get("v"))
        if c is None or v is None:
            continue
        total += c * v
    return float(total)


def daily_turnovers(rows, day=None):
    """일봉 rows(`ka10081`) → `[(날짜, 일거래대금)]` — **당일 행은 뺀다**.

    일거래대금(원) = `abs(종가 cur_prc) × 거래량 trde_qty`.
    키움 일봉은 장중에 조회하면 첫 행이 오늘(부분) 봉이다. 그 행을 넣으면 분모가
    오늘 거래대금에 끌려가 배수가 왜곡된다 → `dt < 오늘` 로 자른다.
    """
    d = _as_date(day)
    out = []
    for r in rows or []:
        if not isinstance(r, dict):
            continue
        ds = str(r.get("dt") or "").strip()
        if len(ds) != 8 or not ds.isdigit():
            continue
        try:
            rd = dt.date(int(ds[0:4]), int(ds[4:6]), int(ds[6:8]))
        except ValueError:
            continue
        c = _qty(r.get("cur_prc"))
        q = _qty(r.get("trde_qty"))
        if c is None or q is None:
            continue
        if d is not None and rd >= d:
            continue
        out.append((rd, c * q))
    out.sort(key=lambda x: x[0])
    return out


def turnover_denominator(daily, days=TURNOVER_DAYS):
    """분모 — `D-1` 까지 `days` 거래일 일봉 거래대금 평균(원)."""
    vals = [t for _d, t in (daily or [])][-int(days):]
    if len(vals) < int(days):
        return None                        # 20거래일이 안 모이면 판정하지 않는다
    return float(sum(vals)) / float(len(vals))


def turnover_ratio(num, den):
    """분자 ÷ 분모 — 값이 없으면 None."""
    try:
        n, d = float(num), float(den)
    except (TypeError, ValueError):
        return None
    if d <= 0:
        return None
    return n / d


def turnover_ok(num, den, mult=TURNOVER_MULT):
    """거래대금 조건 — `분자 ÷ 분모 ≥ mult`(기본 1.0배) **단독**(거래량 배수 없음)."""
    r = turnover_ratio(num, den)
    return bool(r is not None and r >= float(mult))


def turnover_text(num, den, mult=TURNOVER_MULT):
    """로그용 문구 — `거래대금 1배(통합/통합) · 1.83배` 처럼 실제 배수까지 남긴다."""
    r = turnover_ratio(num, den)
    if r is None:
        return f"거래대금 {mult:g}배(통합/통합) · 계산 불가"
    return f"거래대금 {mult:g}배(통합/통합) · {r:.2f}배"


# =============================================================== 선택·금액
def slot_budget(slot_krw, pct=SLOT_PCT_DEFAULT):
    """빈 칸에 넣을 금액 — 슬롯 금액 × 비중(0.5/1.0)."""
    try:
        base = float(slot_krw)
        p = float(pct)
    except (TypeError, ValueError):
        return 0.0
    if base <= 0:
        return 0.0
    p = max(0.1, min(1.0, p))
    return base * p


def rank_key(cand):
    """동시 후보 우선순위 — **당일 상승률 낮은 순**, 같으면 코드 순."""
    chg = cand.get("chg")
    return (float(chg) if chg is not None else float("inf"), str(cand.get("code") or ""))


def pick(cands, n):
    """통과 후보 중 **상승률 낮은 순**으로 `n`개."""
    n = max(0, int(n or 0))
    if n <= 0:
        return []
    return sorted(list(cands or []), key=rank_key)[:n]


def qty_for(budget, price):
    """금액 ÷ 가격 → 정수 주."""
    try:
        b, p = float(budget), float(price)
    except (TypeError, ValueError):
        return 0
    if b <= 0 or p <= 0:
        return 0
    return int(b // p)


def slot_pct(v, dflt=SLOT_PCT_DEFAULT):
    """비중 설정 정리 — 0.1~1.0(소수 2자리)."""
    try:
        p = float(v)
    except (TypeError, ValueError):
        return float(dflt)
    if p != p:                              # NaN
        return float(dflt)
    return round(max(0.1, min(1.0, p)), 2)
