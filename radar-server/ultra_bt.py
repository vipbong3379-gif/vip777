"""⚡ 초단타 안전픽 — 키움 통합차트(08:00~20:00) 하루 통합 시뮬레이션.

왜 이 모듈이 필요한가
  지금까지의 수익률 테스트(`backtest.py`)는 **야후 1분봉(09:00~15:30 정규장)** 만 봤다.
  실전 매매는 키움 통합차트(KRX+NXT, 08:00~20:00)로 하므로 프리장(`08:00~08:50`)과
  애프터장(`15:40~20:00`)이 통째로 빠져 있었다. 이 모듈은 **키움 분봉만으로** 하루 전체를
  한 흐름으로 따라가며 ⚡ 초단타 안전픽(`10↔5` · `5↔3`)의 성과를 계산한다.

사용자 확정 기준 (2026-12-11)
  · 장을 쪼개지 않고 **하루 전체(08:00~20:00)를 하나로** 본다 — 결과 JSON 의 맨 앞이 `summary`(하루 통합).
  · 세션(`pre`/`reg`/`after`) 분류는 **보조 내역**으로 함께 담는다.
  · 종목당 하루 **1회 진입**: 그날 첫 돌파(`10↔5`·`5↔3`) 중 안전픽 조건을 처음 만족한 순간.
  · 청산: 20:00 통합 종가 / 15:30 정규장 종가(비교용) / `-3%` 손절 / `+5%` 도달 후 `-2%p` 롤링 / `D+1` 종가.

흐름
 1. **대상 풀**: 날짜마다 일봉 거래대금(종가×거래량) 상위 `limit`(기본 100, 최대 200) 일반주.
    ETF·ETN·스팩 등은 `kiwoom.is_non_stock_name` 으로 뺀다. 일봉은 기존 `backtest` 의
    일봉 캐시(`DATA_DIR/daily`)를 그대로 쓰고, **분봉·일봉 종가·배열은 전부 키움**에서 받는다.
 2. **종목마다 한 번만**: 키움 통합차트 `1·5·15·60분봉` + 일봉(`ka10081`)을 받아
    `3분봉`(1분봉 집계) · `30분봉`(15분봉 집계)을 만들고, 창 안의 **모든 날짜를 이 한 벌로** 처리한다.
    1분봉은 `pages`(기본 20, 최대 30)페이지까지 이어 받아 **실제 닿은 날짜 범위**를 결과에 적는다.
 3. **돌파 판정**은 `engine.day_break_check` 규칙 그대로 —
    전일부터 이평선 위(held)·위→아래 재돌파(rebound)는 제외하고 **당일 처음 아래→위 돌파**만,
    같은 시간대 하위 봉이 모두 짝선 아래일 때만 인정한다.
 4. **안전픽 조건**: 15·30·60분 8가중 **모두 역배열** + **트리거 짝의 직하위 3선 역배열**
    **+ 같은 프레임 EMA(5·20·60) 역배열**
    (10↔5 → 5분 · 5↔3 → 3분) + 진입 시점 등락 `< +3%` +
    일봉 정배열 제외 + 진입 시점 누적 거래대금 `>= 3.6억`.
    (거래대금은 진입 시점까지의 1분봉 누적 — 실시간 스캔과 같은 값. 프리장 이른 시각엔
     이 조건이 사실상 걸리므로, **거래대금만 뺀 완화 세트(`loose`)** 도 함께 계산해 둔다.)
 5. **경로 계산**: 진입 뒤 1분봉 실경로로 손절·롤링·종가 수익률을 낸다(같은 봉에서 손절과
    익절이 겹치면 **손절 우선** = 보수적).

메모리(512MB 서버)
  종목 하나를 처리하고 나면 분봉·가중이평 배열을 **즉시 버린다**(`del`). 워커 기본 1개.
  실전 자동매매(`trader.py`)가 돌아도 OOM 이 나지 않게 하기 위한 선택이다.
"""

from __future__ import annotations

import argparse
import bisect
import datetime as dt
import json
import math
import os
import threading
import time

import backtest
import engine
import kiwoom

KST = engine.KST

# ---------------------------------------------------------------- 세션 구간
# 사용자 지정: 프리 08:00~08:59 · 정규 09:00~15:30 · 애프터 15:31~20:00
SESSION_ORDER = ("pre", "reg", "after")
SESSION_LABEL = {"pre": "프리장(08:00~08:59)", "reg": "정규장(09:00~15:30)",
                 "after": "애프터장(15:31~20:00)"}
SESSION_BOUNDS = {"pre": (8 * 60, 9 * 60),          # 08:00 ≤ hm < 09:00
                  "reg": (9 * 60, 15 * 60 + 31),     # 09:00 ≤ hm ≤ 15:30
                  "after": (15 * 60 + 31, 20 * 60 + 1)}  # 15:31 ≤ hm ≤ 20:00

OPEN_HM = 8 * 60                     # 통합장 시작
CLOSE_HM = 20 * 60                   # 통합장 종료
REG_CLOSE_HM = 15 * 60 + 30          # 정규장 종료(15:30)
LAST_ENTRY_HM = 19 * 60 + 55         # 이보다 늦은 진입은 버린다(경로 부족)

# 돌파 트리거 — (키, 상위 시리즈, 하위 시리즈, 상위 분, 하위 분, 짝 목록)
# 2026-12-12 — `3↔1` 제거(사용자 확정). 3↔1 은 어디에 넣어도 10일 총액을 깎았다.
TRIGGERS = (
    ("10_5", "10m", "5m", 10, 5, engine.PAIRS),
    ("5_3", "5m", "3m", 5, 3, engine.PAIRS_5_3),      # 5/3배수 ≈1.6667
)

# 페이지 계산용 — 분봉별 하루 봉 수와 필요한 최대 이평 길이
BARS_PER_DAY = {"1": 720, "5": 144, "15": 48, "60": 12}
MAX_MA = {"1": 5000, "5": 555, "15": 55, "60": 55}   # 1분봉: 3분봉 MA1,665(≈5,000봉)
PAGE_ROWS = 900
TIC_CAP = {"1": 30, "5": 8, "15": 4, "60": 3}

CACHE_TTL = 3600 * 12                # 과거 봉은 안 바뀐다
DAILY_API = {"path": "/api/dostk/chart", "api_id": "ka10081",
             "list_key": "stk_dt_pole_chart_qry"}
FEE_PCT = 0.0                        # 수익률은 비용 차감 없이(gross). 화면에서 따로 설명.

METRICS = (
    ("r_2000", "20:00 통합 종가"),
    ("r_1530", "15:30 정규장 종가"),
    ("r_2000_s3", "-3% 손절 → 20:00"),
    ("r_1530_s3", "-3% 손절 → 15:30"),
    ("r_2000_trail", "+5% 후 -2%p 롤링 → 20:00"),
    ("r_d1", "D+1 종가(일봉)"),
    ("d1_1530", "D+1 정규장 종가"),
    ("d1_2000", "D+1 통합장 종가"),
    ("d1_2000_s3", "D+1 -3% 손절"),
    ("d1_trail", "D+1 +5%→-2%p 롤링"),
    ("d2_2000", "D+2 통합장 종가"),
    ("d2_2000_s3", "D+2 -3% 손절"),
    ("d2_trail", "D+2 +5%→-2%p 롤링"),
)


def now_kst():
    return dt.datetime.now(KST)


# ------------------------------------------------------------------ 시간 도우미
def _iso(ts):
    return dt.datetime.fromtimestamp(ts, KST).date().isoformat()


def _hm(ts):
    d = dt.datetime.fromtimestamp(ts, KST)
    return d.hour * 60 + d.minute


def hhmm(ts):
    return dt.datetime.fromtimestamp(ts, KST).strftime("%H:%M")


def session_of(ts):
    """봉 시작 시각 → 'pre' | 'reg' | 'after' | ''(장 밖)."""
    hm = _hm(ts)
    for key in SESSION_ORDER:
        lo, hi = SESSION_BOUNDS[key]
        if lo <= hm < hi:
            return key
    return ""


def session_label(key):
    return SESSION_LABEL.get(key or "", "장 밖")


# ------------------------------------------------------------------ 시리즈 묶음
def _day_index(bars):
    """봉 리스트 → {날짜: (첫 인덱스, 마지막 인덱스)}."""
    out = {}
    for i, b in enumerate(bars):
        d = _iso(b["t"])
        r = out.get(d)
        if r is None:
            out[d] = [i, i]
        else:
            r[1] = i
    return out


class Series:
    """봉 하나(타임프레임 하나) — 시작시각 목록 + 지연 생성 8가중 이평."""

    def __init__(self, bars, mul):
        self.bars = bars or []
        self.mul = int(mul)
        self.ts = [b["t"] for b in self.bars]
        self.n = len(self.bars)
        self.days = _day_index(self.bars)
        self._wm = None

    @property
    def wm(self):
        if self._wm is None and self.bars:
            self._wm = engine.WeightedMA(self.bars)
        return self._wm

    def ma(self, n, idx):
        wm = self.wm
        return None if wm is None else wm.ma(n, idx)

    def close(self, idx):
        return self.bars[idx]["c"]

    def open(self, idx):
        return self.bars[idx]["o"]

    def idx_done(self, ts):
        """`ts` 시점까지 **끝난** 봉의 인덱스(그 봉의 시작 + 길이 ≤ ts)."""
        k = bisect.bisect_right(self.ts, ts - self.mul * 60) - 1
        return k if k >= 0 else None

    def align(self, ts, mas=(11, 22, 55)):
        """`ts` 시점 8가중 이평 배열 — 'rev'(역배열) / 'fwd'(정배열) / 'mix' / None."""
        k = self.idx_done(ts)
        if k is None:
            return None
        vals = []
        for n in mas:
            v = self.ma(n, k)
            if v is None:
                return None
            vals.append(v)
        if vals[0] < vals[1] < vals[2]:
            return engine.ALIGN_REV
        if vals[0] > vals[1] > vals[2]:
            return engine.ALIGN_FWD
        return engine.ALIGN_MIX

    def long5(self, ts):
        """`ts` 시점 🧱 장기 5선(111·222·333·444·555) 8가중 배열 — engine.long5_align 과 같은 규칙.

        'rev'(역배열) / 'fwd'(정배열) / 'mix' / None(555봉 미만 = 판정 불가).
        """
        k = self.idx_done(ts)
        if k is None or (k + 1) < engine.LONG5_MIN_BARS:
            return None
        return engine.long5_align(self.wm, k)

    def ema_align(self, ts, periods=engine.EMA_PERIODS):
        """`ts` 시점 일반 EMA(5·20·60) 배열 — engine.ema_align 과 같은 규칙.

        'bear'(역배열) / 'bull'(정배열) / 'mix' / None(60봉 미만).
        """
        k = self.idx_done(ts)
        if k is None:
            return None
        return engine.ema_align([b["c"] for b in self.bars[:k + 1]], periods)

    def free(self):
        self._wm = None
        self.bars = []
        self.ts = []
        self.days = {}


def build_series(bars_by_tic):
    """{tic: bars} → {키: Series}. 3분봉은 1분봉에서, 30분봉은 15분봉에서 집계한다."""
    b1 = bars_by_tic.get("1") or []
    b5 = bars_by_tic.get("5") or []
    b15 = bars_by_tic.get("15") or []
    b60 = bars_by_tic.get("60") or []
    b3 = engine.aggregate3(b1) if b1 else []
    b10 = engine.aggregate10(b5) if b5 else []
    b30 = engine.aggregate2(b15) if b15 else []
    return {"1m": Series(b1, 1), "3m": Series(b3, 3), "5m": Series(b5, 5),
            "10m": Series(b10, 10), "15m": Series(b15, 15), "30m": Series(b30, 30),
            "60m": Series(b60, 60)}


# ------------------------------------------------------------------ 돌파 판정
def first_break(ser, n, ds, de):
    """그날 **처음** 이평선(n) 아래→위 돌파 봉 인덱스 (engine.day_break_check 축소판).

    · 전일(직전 봉) 종가가 그때 이평선 위 → 이미 위(held) → None
    · 당일 첫 봉 시가가 이미 이평선 위 → 위→아래 계열(rebound) → None
    · 돌파 전 봉의 시가가 이평선 위 → 재돌파(rebound) → None
    """
    if ds <= 0 or de < ds or ser.n <= ds:
        return None
    pma = ser.ma(n, ds - 1)
    if pma is None or ser.close(ds - 1) > pma:
        return None
    maf = ser.ma(n, ds)
    if maf is None or ser.open(ds) > maf:
        return None
    for i in range(ds, de + 1):
        mi = ser.ma(n, i)
        if mi is None:
            continue
        if ser.close(i) > mi:
            return i
        if ser.open(i) > mi:
            return None
    return None


def day_triggers(hi, lo, pairs, hi_min, day_iso):
    """그날 첫 돌파 이벤트 목록 — 상위 봉은 이평선 위, 같은 시간대 하위 봉은 모두 아래."""
    rng = hi.days.get(day_iso)
    if not rng:
        return []
    ds, de = rng
    out = []
    for n, n2 in pairs:
        brk = first_break(hi, n, ds, de)
        if brk is None:
            continue
        t_hi = hi.bars[brk]["t"]
        end = t_hi + hi_min * 60
        k0 = bisect.bisect_left(lo.ts, t_hi)
        k1 = bisect.bisect_left(lo.ts, end)
        if k0 >= k1:
            continue
        ok = True
        for k in range(k0, k1):
            mk = lo.ma(n2, k)
            if mk is None or lo.close(k) >= mk:
                ok = False
                break
        if ok:
            out.append({"pair": [n, n2], "brk": t_hi, "end": end, "brk_i": brk})
    out.sort(key=lambda e: (e["end"], e["pair"][0]))
    return out


# ------------------------------------------------------------------ 경로 계산
def _pct(px, entry):
    return (float(px) / float(entry) - 1.0) * 100.0


def _walk_stop(path, entry, stop_pct, last_idx=None):
    """-x% 손절 경로. 반환 (수익률, 손절여부, 시각). 손절 안 걸리면 (None, False, None)."""
    sp = entry * (1.0 + stop_pct / 100.0)
    n = len(path) if last_idx is None else min(len(path), last_idx + 1)
    for j in range(n):
        b = path[j]
        if j == 0:
            if b["l"] <= sp:                 # 진입 봉 안에서 이미 닿음
                return stop_pct, True, b["t"]
            continue
        if b["o"] <= sp:                     # 갭 하락 시가 체결
            return _pct(b["o"], entry), True, b["t"]
        if b["l"] <= sp:
            return stop_pct, True, b["t"]
    return None, False, None


def _walk_trail(path, entry, trigger_pct=5.0, back_pct=2.0):
    """+5% 도달 뒤 고점 대비 -2%p 롤링. 반환 (수익률, 발동여부, 시각, 고점수익률)."""
    peak, act = entry, False
    for b in path:
        if act:
            lvl = peak * (1.0 - back_pct / 100.0)
            if b["o"] <= lvl:
                return _pct(b["o"], entry), True, b["t"], _pct(peak, entry)
            if b["l"] <= lvl:
                return _pct(lvl, entry), True, b["t"], _pct(peak, entry)
        if b["h"] >= entry * (1.0 + trigger_pct / 100.0):
            act = True
        if b["h"] > peak:
            peak = b["h"]
    return _pct(path[-1]["c"], entry), act, path[-1]["t"], _pct(peak, entry)


def simulate_horizon(day_paths, entry, trigger_pct=5.0, back_pct=2.0, stop_pct=-3.0,
                     fee_pct=0.0):
    """진입일~D+2 까지 이어 붙인 1분봉으로 구간별 청산 수익률을 낸다.

    day_paths : [{"date": d, "bars": […], "full": bool}]
                첫날은 진입 봉부터 그날 끝까지, 그 뒤는 D+1·D+2 하루 전체
    full      : 그날 장이 끝까지(≈19:55 이후) 들어 있는지 — D+1·D+2 지표 판정 가능 여부

    반환 키: d1_1530 · d1_2000 · d1_2000_s3 · d1_trail · d2_2000 · d2_2000_s3 · d2_trail
             + d1_full/d2_full · trail_hit_d1/trail_hit_d2 · stop3_d2 · peak_horizon
    손절·롤링은 같은 봉에서 겹치면 손절 우선(보수적).
    """
    if not day_paths or not entry or entry <= 0:
        return {}
    flat, marks = [], {}
    ok1530, ok2000 = {}, {}
    for k, dp in enumerate(day_paths):
        bars = dp.get("bars") or []
        last_hm = _hm(bars[-1]["t"]) if bars else -1
        # 그날 데이터가 어디까지 있는지: 15:30 봉은 15:30까지, 20:00 봉은 장 끝(19:55)까지
        ok1530[k] = bool(k == 0 or last_hm >= REG_CLOSE_HM)
        ok2000[k] = bool(k == 0 or dp.get("full") or last_hm >= CLOSE_HM - 5)
        i1530 = None
        for b in bars:
            flat.append(b)
            if _hm(b["t"]) <= REG_CLOSE_HM:
                i1530 = len(flat) - 1
        if ok1530[k] and i1530 is not None:
            marks[f"d{k}_1530"] = i1530
        if ok2000[k] and bars:
            marks[f"d{k}_2000"] = len(flat) - 1
    if not flat:
        return {}
    sp = entry * (1.0 + stop_pct / 100.0)
    stop_i, stop_r = None, None
    for j, b in enumerate(flat):
        if j == 0:
            if b["l"] <= sp:
                stop_i, stop_r = j, stop_pct
                break
            continue
        if b["o"] <= sp:
            stop_i, stop_r = j, _pct(b["o"], entry)
            break
        if b["l"] <= sp:
            stop_i, stop_r = j, stop_pct
            break
    peak, act, trail_i, trail_r, act_i = entry, False, None, None, None
    for j, b in enumerate(flat):
        if act:
            lvl = peak * (1.0 - back_pct / 100.0)
            if b["o"] <= lvl:
                trail_i, trail_r = j, _pct(b["o"], entry)
                break
            if b["l"] <= lvl:
                trail_i, trail_r = j, _pct(lvl, entry)
                break
        if b["h"] >= entry * (1.0 + trigger_pct / 100.0):
            if not act:
                act_i = j
            act = True
        if b["h"] > peak:
            peak = b["h"]
    out = {"d1_full": bool(ok2000.get(1)), "d2_full": bool(ok2000.get(2)),
           "d1_1530_ok": bool(ok1530.get(1)), "d2_1530_ok": bool(ok1530.get(2)),
           "trail_hit_d2": bool(act_i is not None),
           "trail_hit_d1": bool(act_i is not None and "d1_2000" in marks and act_i <= marks["d1_2000"]),
           "peak_horizon": round(_pct(peak, entry), 2)}

    def at(label, use_stop=False):
        k = marks.get(label)
        if k is None:
            return None
        if use_stop and stop_i is not None and stop_i <= k:
            return stop_r
        return _pct(flat[k]["c"], entry)

    def trail_by(label):
        k = marks.get(label)
        if k is None:
            return None
        if trail_i is not None and trail_i <= k:
            return trail_r
        return _pct(flat[k]["c"], entry)      # 롤링 미발동 → 그 시각 종가

    fee = float(fee_pct or 0.0)
    for lab in ("d1_1530", "d1_2000", "d2_1530", "d2_2000"):
        v = at(lab)
        out[lab] = None if v is None else round(v - fee, 2)
    for lab in ("d1_2000", "d2_2000"):
        v = at(lab, use_stop=True)
        out[lab + "_s3"] = None if v is None else round(v - fee, 2)
    for lab in ("d1", "d2"):
        v = trail_by(lab + "_2000")
        out[lab + "_trail"] = None if v is None else round(v - fee, 2)
    out["stop3_d2"] = bool(stop_i is not None)
    return out


def simulate_exits(path, entry, next_close=None, fee_pct=FEE_PCT):
    """진입 뒤 1분봉 경로 → 청산 규칙별 수익률.

    path      : 진입 봉부터 그날 마지막 봉(≈20:00)까지
    entry     : 진입가(진입 봉 시가)
    next_close: D+1 종가(없으면 None)
    """
    if not path or not entry or entry <= 0:
        return {}
    i1530 = None
    for j, b in enumerate(path):
        if _hm(b["t"]) <= REG_CLOSE_HM:
            i1530 = j
        else:
            break
    close2000 = path[-1]["c"]
    r_2000 = _pct(close2000, entry)
    r_1530 = _pct(path[i1530]["c"], entry) if i1530 is not None else None

    s3_2000, hit2000, t_stop = _walk_stop(path, entry, -3.0)
    s3_1530, hit1530, _t2 = _walk_stop(path, entry, -3.0, last_idx=i1530) if i1530 is not None else (None, False, None)
    trail_r, trail_hit, t_trail, peak_r = _walk_trail(path, entry, 5.0, 2.0)

    mfe = max(_pct(b["h"], entry) for b in path)
    mae = min(_pct(b["l"], entry) for b in path)
    fee = float(fee_pct or 0.0)

    def cut(v):
        return None if v is None else round(v - fee, 2)

    return {
        "r_2000": cut(r_2000),
        "r_1530": cut(r_1530),
        "r_2000_s3": cut(s3_2000 if hit2000 else r_2000),
        "r_1530_s3": cut(s3_1530 if hit1530 else r_1530) if i1530 is not None else None,
        "r_2000_trail": cut(trail_r),
        "r_d1": cut(_pct(next_close, entry)) if next_close else None,
        "mfe": round(mfe, 2),
        "mae": round(mae, 2),
        "trail_hit": bool(trail_hit),
        "trail_peak": round(peak_r, 2) if trail_hit else None,
        "stop3_2000": bool(hit2000),
        "stop3_1530": bool(hit1530),
        "exit_2000": round(float(close2000), 2),
        "exit_t": hhmm(path[-1]["t"]),
        "stop_t": hhmm(t_stop) if hit2000 else None,
        "trail_t": hhmm(t_trail) if trail_hit else None,
        "bars": len(path),
    }


# ------------------------------------------------------------------ 데이터 받기
def _relay_rows(body, timeout=30.0):
    """키움 중계 /chart 호출 — 토큰이 있으면 HTTP, 자기 자신이면 로컬 함수."""
    url, token = engine.relay_config()
    if token:
        r = engine._kc_sess().post(url + "/chart", json=body,
                                   headers={"X-Relay-Token": token}, timeout=timeout)
        try:
            j = r.json()
        except Exception:  # noqa: BLE001
            raise RuntimeError(f"중계 응답 이상 (HTTP {r.status_code})")
        if not j.get("ok"):
            raise RuntimeError(str(j.get("error") or "중계 오류")[:120])
        return j.get("rows") or []
    fn = getattr(engine, "_local_chart", None)
    if fn is None:
        raise RuntimeError("키움 중계가 설정되지 않았습니다")
    return fn(body)


def _num(v):
    try:
        return abs(float(str(v).replace(",", "").strip()))
    except Exception:  # noqa: BLE001
        return None


def _daily_cache_path(code):
    d = engine._kc_cache_dir("ubt")
    return os.path.join(d, f"{code}_1d.json") if d else None


def fetch_daily(code, min_date=None, ttl=CACHE_TTL):
    """키움 일봉(ka10081, 최대 600봉) — 오름차순 [{t,o,h,l,c,v}]. t 는 그날 09:00."""
    p = _daily_cache_path(code)
    if p and os.path.exists(p):
        try:
            with open(p, encoding="utf-8") as f:
                c = json.load(f)
            bars = c.get("bars") or []
            fresh = time.time() - float(c.get("ts") or 0) < ttl
            covered = bool(bars) and (not min_date or _iso(bars[-1]["t"]) >= min_date)
            if bars and (fresh or covered):
                return bars
        except Exception:  # noqa: BLE001
            pass
    body = dict(DAILY_API)
    body["pages"] = 1
    body["payload"] = {"stk_cd": f"{code}_AL",
                       "base_dt": now_kst().strftime("%Y%m%d"),
                       "upd_stkpc_tp": "1"}
    rows = _relay_rows(body)
    by_t = {}
    for x in rows or []:
        d = str(x.get("dt") or "").strip()
        if len(d) != 8 or not d.isdigit():
            continue
        try:
            day = dt.date(int(d[:4]), int(d[4:6]), int(d[6:8]))
        except Exception:  # noqa: BLE001
            continue
        o, h, lo, c = (_num(x.get("open_pric")), _num(x.get("high_pric")),
                       _num(x.get("low_pric")), _num(x.get("cur_prc")))
        if not c or c <= 0:
            continue
        ts = int(dt.datetime.combine(day, dt.time(9, 0), tzinfo=KST).timestamp())
        by_t[ts] = {"t": ts, "o": o or c, "h": h or c, "l": lo or c, "c": c,
                    "v": _num(x.get("trde_qty")) or 0.0}
    bars = [by_t[k] for k in sorted(by_t)]
    if p and bars:
        try:
            tmp = f"{p}.{os.getpid()}.tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump({"ts": time.time(), "bars": bars}, f)
            os.replace(tmp, p)
        except Exception:  # noqa: BLE001
            pass
    return bars


def fetch_series(code, pages=20, gap_days=0, timeout=90.0):
    """키움 통합차트 분봉 — {tic: bars(오름차순)}. 1분봉은 pages, 나머지는 창 길이에 맞춰 자동."""
    tics = (("1", int(pages)), ("5", _pages("5", gap_days)),
            ("15", _pages("15", gap_days)), ("60", _pages("60", gap_days)))
    bars, source, errs = engine.fetch_kiwoom_bars(
        code, timeout=timeout, tics=tics, cache_ttl=CACHE_TTL, cache_ns="ubt")
    return bars, source, errs


def _pages(tic, gap_days=0, cap=None):
    """필요 봉 수 → 페이지 수 (상한 안에서). gap_days 는 오늘까지 거래일 수."""
    need = MAX_MA.get(str(tic), 400) + BARS_PER_DAY.get(str(tic), 48) * (1 + max(0, int(gap_days)))
    p = int(math.ceil((need + 60) / float(PAGE_ROWS)))
    return max(1, min(cap or TIC_CAP.get(str(tic), 4), p))


def auto_pages(dates, cap=30):
    """창의 가장 이른 날짜까지 닿도록 1분봉 페이지 수를 계산한다."""
    return _pages("1", gap_days_for(dates), cap)


def gap_days_for(dates):
    """창의 가장 이른 날짜 → 오늘까지 거래일 수(대략)."""
    try:
        first = dt.date.fromisoformat(min(dates))
    except Exception:  # noqa: BLE001
        return 0
    return backtest._trading_days_between(first, now_kst().date())


# ------------------------------------------------------------------ 대상 풀
def _daily_tv(bars, date_iso):
    """그날 일봉 거래대금(종가×거래량)."""
    for b in reversed(bars or []):
        d = _iso(b["t"])
        if d == date_iso:
            return float(b["c"]) * float(b["v"] or 0)
        if d < date_iso:
            return 0.0
    return 0.0


def _has_date(bars, date_iso):
    return any(_iso(b["t"]) == date_iso for b in (bars or []))


def _pool_daily(code, market, need_date):
    """대상 풀용 일봉 — `DATA_DIR/daily/{code}.json` 캐시를 먼저 쓰고,
    필요한 날짜가 모자랄 때만 야후에서 다시 받는다(2,600종목 재수집 방지)."""
    p = os.path.join(backtest.data_dir(), "daily", f"{code}.json")
    bars = None
    if os.path.exists(p):
        try:
            with open(p, encoding="utf-8") as f:
                c = json.load(f)
            bars = [{"t": int(a[0]), "o": a[1], "h": a[2], "l": a[3],
                     "c": a[4], "v": a[5]} for a in (c.get("bars") or [])]
            if need_date and (not bars or _iso(bars[-1]["t"]) < need_date):
                bars = None                 # 최근 날짜가 빠진 옛 캐시 → 다시 받는다
        except Exception:  # noqa: BLE001
            bars = None
    if bars is None:
        bars = backtest.daily_bars(code, market, force=True)
    return bars


def select_pool(dates, limit=100, report=None, should_stop=None):
    """날짜별 거래대금 상위 `limit` 일반주 — {date: [{code,name,market,tv}]}."""
    stocks = backtest.market_universe(report=report)
    dates = sorted(dates)
    per = {d: [] for d in dates}
    total = len(stocks)
    for i, s in enumerate(stocks):
        if should_stop and should_stop():
            break
        name = s.get("name") or s["code"]
        if kiwoom.is_non_stock_name(name):
            continue
        try:
            bars = _pool_daily(s["code"], s.get("market"), max(dates))
        except Exception:  # noqa: BLE001
            bars = None
        if bars:
            for d in dates:
                tv = _daily_tv(bars, d)
                if tv > 0:
                    per[d].append((tv, s["code"], name, s.get("market") or ""))
        del bars
        if report and (i % 100 == 0 or i == total - 1):
            report(phase="pool", done=i + 1, total=total)
    pool = {}
    for d in dates:
        rows = sorted(per[d], key=lambda x: -x[0])[:int(limit)]
        pool[d] = [{"code": c, "name": n, "market": m, "tv": tv} for tv, c, n, m in rows]
    return pool


def union_codes(pool):
    """{date: [...]} → [(code, name, market, [date…])] — 여러 날 반복 종목을 앞에."""
    seen = {}
    for d, rows in (pool or {}).items():
        for r in rows:
            item = seen.get(r["code"])
            if item is None:
                seen[r["code"]] = {"code": r["code"], "name": r["name"],
                                   "market": r.get("market") or "", "dates": [d]}
            else:
                item["dates"].append(d)
    out = list(seen.values())
    for x in out:
        x["dates"].sort()
    out.sort(key=lambda x: (-len(x["dates"]), x["code"]))
    return [(x["code"], x["name"], x["market"], x["dates"]) for x in out]


# ------------------------------------------------------------------ 종목 처리
def _daily_maps(bars):
    """일봉 → (날짜→봉, 정렬된 날짜 목록)."""
    by = {}
    for b in bars or []:
        by[_iso(b["t"])] = b
    return by, sorted(by)


def daily_align_before(by, days, date_iso):
    """D 이전 일봉 5·20·60 단순이평 배열 — 'rev'/'fwd'/'mix'/None(60봉 미만)."""
    closes = [float(by[d]["c"]) for d in days if d < date_iso and by[d].get("c")]
    if len(closes) < 60:
        return None
    ma5 = sum(closes[-5:]) / 5.0
    ma20 = sum(closes[-20:]) / 20.0
    ma60 = sum(closes[-60:]) / 60.0
    if ma5 < ma20 < ma60:
        return engine.ALIGN_REV
    if ma5 > ma20 > ma60:
        return engine.ALIGN_FWD
    return engine.ALIGN_MIX


def daily_support_before(by, days, date_iso):
    """🛡️ D 이전 완성 일봉으로 본 60봉 바닥지지(-1.5%) — `engine.daily_support` 와 같은 규칙.

    반환: {daily_gap_pct, daily_prev_low, daily_recent_low, daily_support, daily_support_bars}
    """
    rows = [by[d] for d in days if d < date_iso]
    return engine.daily_support(rows, today=date_iso)


def _prev_next_close(by, days, date_iso):
    """(전일 종가, D+1 종가, D+1 날짜)."""
    prev = nxt = nxt_d = None
    for d in days:
        if d < date_iso:
            prev = by[d]["c"]
        elif d > date_iso:
            nxt, nxt_d = by[d]["c"], d
            break
    return prev, nxt, nxt_d


def _tv_until(bars, ds, i_end):
    """그날 장 시작(ds)부터 i_end 직전까지 1분봉 누적 거래대금(원)."""
    tot = 0.0
    for i in range(ds, min(i_end, len(bars))):
        b = bars[i]
        tot += float(b["c"]) * float(b.get("v") or 0)
    return tot


def sub_align_ok(series, lo_k, ts_, lower_long5_filter=True):
    """트리거 짝의 **직하위 프레임** 세 배열 → (8가중 3선 배열, EMA 배열, 통과 여부).

    `ts_` 시점에 이미 끝난 봉으로 본다. 8가중 3선(11·22·55)과 일반 EMA(5·20·60)가
    **둘 다 역배열**이어야 통과하고, `lower_long5_filter`(기본 ON)이면 🧱 장기 5선
    (111~555)도 완전 역배열이어야 한다(555봉 미만은 판정 불가 → 차단).
    봉이 모자라거나 그 프레임이 없으면 (None, None, False).
    """
    ser = (series or {}).get(lo_k)
    if not ser or not ser.n:
        return None, None, False
    al = ser.align(ts_)
    ea = ser.ema_align(ts_)
    l5 = ser.long5(ts_)
    ok = bool(al == engine.ALIGN_REV and ea == engine.EMA_BEAR
              and ((not lower_long5_filter) or l5 == engine.ALIGN_REV))
    return al, ea, ok


def team_rev_at(series, ts_):
    """🚀 C12+(2+3+4) 3·4번 — `ts_` 시점에 끝난 10·5·3분 봉으로 팀 3선 역배열을 본다.

    반환: {T1, T0, H: bool} — 프레임이 없으면 False(차단).
    """
    wm, idx = {}, {}
    for fk in ("10m", "5m", "3m"):
        ser = (series or {}).get(fk)
        if ser is None or not ser.n:
            continue
        k = ser.idx_done(ts_)
        if k is None or ser.wm is None:
            continue
        wm[fk] = ser.wm
        idx[fk] = k
    return engine.team_rev_from_wm(wm, idx)


def process_code(code, name, market, dates, pages=20, gap_days=0, series=None, daily=None,
                 fee_pct=FEE_PCT, extra_dates=None, debug=False,
                 require_daily_support=True, lower_long5_filter=True,
                 use_team_rev=False, use_team_h_rev=False):
    """한 종목 → 이벤트 목록 + 진단.

    dates     : 이 종목이 대상 풀에 든 날짜(진입 후보일)
    extra_dates: 풀에는 없지만 같은 봉으로 같이 볼 날짜(없음)
    require_daily_support : 🛡️ 일봉 60봉 바닥지지(-1.5%)를 안전픽 필수 조건으로 둘지 (기본 ON)
    lower_long5_filter    : 🧱 직하위 장기 5선(111~555) 역배열을 필수 조건으로 둘지 (기본 ON)
    use_team_rev·use_team_h_rev : 🚀 C12 업그레이드(2+3+4) 의 3·4번 — 1·0번팀·하팀 역배열
    반환: {"code","name","market","events":[…],"range":[min,max],"checked":n,"error"}
    """
    out = {"code": code, "name": name, "market": market, "events": [],
           "range": None, "checked": 0, "error": "", "miss": {}, "days": {}}
    if debug:
        out["triggers"] = []          # 세션·사유별 진단(분석용, 결과 JSON 에는 안 들어간다)
    try:
        if series is None:
            bars, _src, errs = fetch_series(code, pages=pages, gap_days=gap_days)
            series = build_series(bars)
            del bars
            if errs:
                out["errors"] = [str(e)[:60] for e in errs][:3]
        if daily is None:
            daily = fetch_daily(code, min_date=min(dates) if dates else None)
        by, days = _daily_maps(daily)
    except Exception as e:  # noqa: BLE001
        out["error"] = f"{type(e).__name__}: {str(e)[:80]}"
        return out

    s1 = series.get("1m")
    if not s1 or not s1.n:
        out["error"] = "1분봉 없음"
        return out
    out["range"] = [min(s1.days), max(s1.days)] if s1.days else None

    all_dates = sorted({d for d in (list(dates) + list(extra_dates or [])) if d})
    for d in all_dates:
        rng = s1.days.get(d)
        if not rng:
            continue
        ds, de = rng
        out["days"][d] = de - ds + 1
        triggers = []
        for _key, hi_k, lo_k, hi_min, _lo_min, pairs in TRIGGERS:
            hi, lo = series.get(hi_k), series.get(lo_k)
            if not hi or not lo or hi.n < 30 or lo.n < 30:
                continue
            for ev in day_triggers(hi, lo, pairs, hi_min, d):
                ev["tf"] = _key
                triggers.append(ev)
        if not triggers:
            continue
        triggers.sort(key=lambda e: (e["end"], e["pair"][0]))
        prev_close, next_close, next_d = _prev_next_close(by, days, d)
        day_align = daily_align_before(by, days, d)
        day_sup = daily_support_before(by, days, d)      # 🛡️ 일봉 60봉 바닥지지(-1.5%)
        day_gap = day_sup["daily_gap_pct"]
        dbar = by.get(d)
        day_chg = None
        if dbar and prev_close:
            day_chg = round(_pct(dbar["c"], prev_close), 2)
        tv_day = (float(dbar["c"]) * float(dbar.get("v") or 0) / engine.E8) if dbar else None
        picked = {"ultra": False, "loose": False}
        miss = {"sub": 0, "sub_ema": 0, "long5": 0, "team": 0, "team_h": 0, "htf": 0,
                "chg": 0, "daily": 0, "support": 0, "tv": 0}
        for ev in triggers:
            if picked["ultra"] and picked["loose"]:
                break
            i0 = bisect.bisect_left(s1.ts, ev["end"])
            while i0 < s1.n and _iso(s1.ts[i0]) < d:
                i0 += 1
            if i0 >= s1.n or _iso(s1.ts[i0]) != d:
                continue
            if _hm(s1.ts[i0]) > LAST_ENTRY_HM:
                continue
            entry = s1.bars[i0]["o"]
            if not entry or entry <= 0:
                continue
            path = []
            for b in s1.bars[i0:]:
                if _iso(b["t"]) != d:
                    break
                path.append(b)
            if len(path) < 2:
                continue
            ses = session_of(s1.ts[i0])
            if not ses:
                continue
            chg_entry = round(_pct(entry, prev_close), 2) if prev_close else None
            tv_entry_eok = _tv_until(s1.bars, ds, i0) / engine.E8
            htf = {}
            for k in ("15m", "30m", "60m"):
                ser = series.get(k)
                htf[k] = ser.align(s1.ts[i0]) if ser and ser.n else None
            # 직하위 프레임 3선(11·22·55) **그리고** EMA(5·20·60) 역배열 (+ 🧱 장기 5선 역배열)
            #   10↔5 → 5분 · 5↔3 → 3분
            sub_align, sub_ema, f_sub = sub_align_ok(series, lo_k, s1.ts[i0],
                                                     lower_long5_filter=lower_long5_filter)
            sub_long5 = series[lo_k].long5(s1.ts[i0]) if series.get(lo_k) else None
            team = team_rev_at(series, s1.ts[i0])
            f_team = (not use_team_rev) or (team.get("T1") and team.get("T0"))
            f_team_h = (not use_team_h_rev) or team.get("H")
            f_htf = all(htf.get(k) == engine.ALIGN_REV for k in ("15m", "30m", "60m"))
            f_chg = chg_entry is not None and chg_entry < engine.ULTRA_MAX_CHG
            f_daily = day_align in (engine.ALIGN_REV, engine.ALIGN_MIX)
            # 🛡️ 일봉 60봉 바닥지지 — 스위치 ON(기본) 이면 -1.5% 안쪽이어야 안전픽
            f_sup = (not require_daily_support) or engine.daily_gap_ok(day_gap)
            f_tv = tv_entry_eok >= engine.ULTRA_MIN_TV_EOK
            if sub_align != engine.ALIGN_REV:
                miss["sub"] += 1
            elif sub_ema != engine.EMA_BEAR:
                miss["sub_ema"] += 1
            elif lower_long5_filter and sub_long5 != engine.ALIGN_REV:
                miss["long5"] += 1
            elif not f_team:
                miss["team"] += 1
            elif not f_team_h:
                miss["team_h"] += 1
            elif not f_htf:
                miss["htf"] += 1
            elif not f_chg:
                miss["chg"] += 1
            elif not f_daily:
                miss["daily"] += 1
            elif not f_sup:
                miss["support"] += 1
            elif not f_tv:
                miss["tv"] += 1
            kind = "ultra" if (f_sub and f_team and f_team_h and f_htf and f_chg and f_daily and f_sup and f_tv) else \
                   ("loose" if (f_sub and f_team and f_team_h and f_htf and f_chg and f_daily and f_sup) else "")
            if debug:
                out["triggers"].append({"date": d, "session": ses, "entry": hhmm(s1.ts[i0]),
                                        "tf": ev.get("tf"), "pair": ev["pair"],
                                        "sub": f_sub, "sub_align": sub_align,
                                        "sub_ema": sub_ema, "sub_long5": sub_long5,
                                        "htf": f_htf, "chg": f_chg, "daily": f_daily,
                                        "support": f_sup, "daily_gap": day_gap,
                                        "tv": f_tv, "kind": kind})
            if not kind or picked.get(kind):
                continue
            picked[kind] = True
            ex = simulate_exits(path, entry, next_close=next_close, fee_pct=fee_pct)
            # D+1 · D+2 까지 이어 붙인 1분봉 실경로(다음날 보유·하루 더 끌기 분석용)
            nxt_days = []
            try:
                dlist = sorted(s1.days)
                di = dlist.index(d)
                for k in (1, 2):
                    if di + k >= len(dlist):
                        break
                    nd = dlist[di + k]
                    a, b = s1.days[nd]
                    seg = s1.bars[a:b + 1]
                    nxt_days.append({"date": nd, "bars": seg,
                                     "full": bool(seg and _hm(seg[-1]["t"]) >= CLOSE_HM - 5)})
            except Exception:  # noqa: BLE001
                nxt_days = []
            hor = simulate_horizon(
                [{"date": d, "bars": path,
                  "full": bool(path and _hm(path[-1]["t"]) >= CLOSE_HM - 5)}] + nxt_days,
                entry, fee_pct=fee_pct)
            ex.update(hor)
            rec = {
                "date": d, "code": code, "name": name, "market": market,
                "kind": kind, "session": ses, "session_label": session_label(ses),
                "tf": ev.get("tf"), "pair": ev["pair"],
                "brk": hhmm(ev["brk"]), "entry": hhmm(s1.ts[i0]),
                "entry_min": _hm(s1.ts[i0]), "entry_px": round(float(entry), 2),
                "chg_entry": chg_entry, "chg_day": day_chg,
                "tv_entry_eok": round(tv_entry_eok, 2),
                "tv_day_eok": round(tv_day, 2) if tv_day is not None else None,
                "daily_align": day_align, "htf": htf,
                "daily_gap_pct": day_gap,       # 🛡️ 최근 10봉 저가 / 앞 50봉 전저점 - 1 (%)
                "daily_support": (None if day_gap is None
                                  else engine.daily_gap_ok(day_gap)),
                "sub_align": sub_align,      # 트리거 짝의 직하위 프레임(1·3·5분) 8가중 3선 배열
                "sub_ema": sub_ema,          # 같은 프레임의 일반 EMA(5·20·60) 배열
                "sub_long5": sub_long5,      # 🧱 같은 프레임의 장기 5선(111~555) 배열
                "d1_date": next_d,
                "d1_partial": bool(next_d == now_kst().date().isoformat()
                                   and (now_kst().hour * 60 + now_kst().minute) < CLOSE_HM),
            }
            rec.update(ex)
            out["events"].append(rec)
            if kind == "ultra":
                break            # 하루 1회 진입 — 안전픽이 가장 우선
        out["checked"] += 1
        for k, v in miss.items():
            out["miss"][k] = out["miss"].get(k, 0) + v
    return out


# ------------------------------------------------------------------ 집계
def _block(vals):
    v = [float(x) for x in vals if x is not None]
    if not v:
        return {"n": 0, "win_rate": None, "avg": None, "med": None,
                "worst": None, "best": None}
    wins = len([x for x in v if x > 0])
    s = sorted(v)
    return {
        "n": len(v),
        "win_rate": round(wins / len(v) * 100.0, 1),
        "avg": round(sum(v) / len(v), 2),
        "med": round(s[len(s) // 2], 2),
        "worst": round(s[0], 2),
        "best": round(s[-1], 2),
    }


def summarize(events):
    """이벤트 목록 → 규칙별 통계 + 세션·일자 분포."""
    ev = list(events or [])
    out = {"n": len(ev),
           "dates": len({e["date"] for e in ev}),
           "codes": len({e["code"] for e in ev}),
           "sessions": {k: 0 for k in SESSION_ORDER}}
    for e in ev:
        out["sessions"][e.get("session") or ""] = out["sessions"].get(e.get("session") or "", 0) + 1
    for key, _lab in METRICS:
        out[key] = _block([e.get(key) for e in ev])
    out["mfe"] = _block([e.get("mfe") for e in ev])
    out["mae"] = _block([e.get("mae") for e in ev])
    out["trail_hit"] = len([e for e in ev if e.get("trail_hit")])
    out["stop3"] = len([e for e in ev if e.get("stop3_2000")])
    by_date = []
    for d in sorted({e["date"] for e in ev}):
        sub = [e for e in ev if e["date"] == d]
        row = {"date": d, "n": len(sub),
               "sessions": {k: len([x for x in sub if x["session"] == k]) for k in SESSION_ORDER}}
        for key, _lab in METRICS:
            row[key] = _block([x.get(key) for x in sub])
        by_date.append(row)
    out["by_date"] = by_date
    return out


def build_result(dates, events, meta=None):
    """이벤트 → 결과 JSON. `summary`(하루 통합) 가 맨 앞, 세션은 보조."""
    ultra = [e for e in events if e.get("kind") == "ultra"]
    loose = [e for e in events if e.get("kind") == "loose"]
    summary = summarize(ultra)
    sessions = {}
    for k in SESSION_ORDER:
        sessions[k] = summarize([e for e in ultra if e["session"] == k])
        sessions[k]["label"] = SESSION_LABEL[k]
    loose_out = {"summary": summarize(loose), "sessions": {}}
    for k in SESSION_ORDER:
        loose_out["sessions"][k] = summarize([e for e in loose if e["session"] == k])
        loose_out["sessions"][k]["label"] = SESSION_LABEL[k]
    meta = dict(meta or {})
    res = {
        "ok": True,
        "kind": "ultra_bt",
        "created_at": now_kst().isoformat(timespec="seconds"),
        "dates": list(dates),
        "entry_rule": ("종목당 하루 1회 — 08:00~20:00 하루 흐름에서 10↔5·5↔3 당일 첫 돌파 중 "
                       "안전픽 조건(직하위 8가중 3선+EMA(5·20·60) 역배열 포함)을 처음 만족한 순간 진입"),
        "exit_rule": ("20:00 통합 종가 · 15:30 정규장 종가 · -3% 손절 · "
                      "+5% 도달 후 -2%p 롤링 · D+1 종가"),
        "fee_pct": FEE_PCT,
        "summary": summary,
        "sessions": sessions,
        "loose": loose_out,
        "events": sorted(ultra + loose, key=lambda e: (e["date"], e["entry_min"], e["code"])),
        "ultra_events": len(ultra),
        "loose_events": len(loose),
    }
    res.update(meta)
    return res


# ------------------------------------------------------------------ 실행
class Acc:
    """종목 결과 누적기 — run() 과 청크 실행기(work/ubt_run.py)가 같은 모양으로 모은다."""

    def __init__(self, dates):
        self.dates = list(dates)
        self.events = []
        self.errors = []
        self.range = [None, None]
        self.coverage = {d: 0 for d in self.dates}

    def add(self, r):
        self.events.extend(r.get("events") or [])
        if r.get("error"):
            self.errors.append({"code": r.get("code"), "name": r.get("name"),
                                "error": r["error"]})
        rg = r.get("range")
        if rg and rg[0]:
            self.range[0] = rg[0] if self.range[0] is None else min(self.range[0], rg[0])
            self.range[1] = rg[1] if self.range[1] is None else max(self.range[1], rg[1])
        for d, n in (r.get("days") or {}).items():
            if n and d in self.coverage:
                self.coverage[d] = self.coverage.get(d, 0) + 1

    def ultra_n(self):
        return len([e for e in self.events if e.get("kind") == "ultra"])

    def loose_n(self):
        return len([e for e in self.events if e.get("kind") == "loose"])


def result_dir():
    d = os.path.join(backtest.data_dir(), "ultra_bt")
    try:
        os.makedirs(os.path.join(d, "runs"), exist_ok=True)
    except Exception:  # noqa: BLE001
        return None
    return d


def latest_path():
    d = result_dir()
    return os.path.join(d, "latest.json") if d else None


def save_result(res):
    """latest.json + runs/ubt_{시각}.json 으로 남긴다."""
    d = result_dir()
    if not d:
        return None
    ts = now_kst().strftime("%Y%m%d_%H%M%S")
    p = os.path.join(d, "runs", f"ubt_{ts}.json")
    for path in (p, os.path.join(d, "latest.json")):
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(res, f, ensure_ascii=False)
        os.replace(tmp, path)
    return p


def load_latest():
    p = latest_path()
    if not p or not os.path.exists(p):
        return None
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return None


def resolve_dates(dates=None, days=5):
    """날짜 목록 정리 — 오늘(20:00 전)은 뺀다. 없으면 최근 거래일 days 개."""
    if dates:
        out = []
        for d in dates:
            d = str(d)[:10]
            dt.date.fromisoformat(d)
            out.append(d)
    else:
        out = list(backtest.recent_days(max(1, int(days))))
    today = now_kst().date().isoformat()
    mins = now_kst().hour * 60 + now_kst().minute
    if mins < CLOSE_HM + 5 and today in out:
        out = [d for d in out if d != today]
    return sorted(set(out))


def run(dates=None, days=5, limit=100, pages=None, report=None, should_stop=None,
        codes_only=None, save=True, fee_pct=FEE_PCT, require_daily_support=True,
        lower_long5_filter=True, use_team_rev=False, use_team_h_rev=False):
    """세션별 초단타 시뮬 1회. report(phase=…, done=…, total=…, …) 로 진행률을 알린다."""
    t0 = time.time()

    def rep(**kw):
        if report:
            report(**kw)

    ds = resolve_dates(dates, days)
    if not ds:
        return {"ok": False, "error": "날짜가 없습니다"}
    limit = max(10, min(200, int(limit or 100)))
    pages = int(pages or auto_pages(ds))

    rep(phase="pool", done=0, total=0, dates=ds)
    if codes_only:
        jobs = [(c, c, "", ds) for c in codes_only]
        pool = {d: [] for d in ds}
    else:
        pool = select_pool(ds, limit=limit, report=rep, should_stop=should_stop)
        jobs = union_codes(pool)
    if should_stop and should_stop():
        return {"ok": False, "error": "중지되었습니다"}
    if not jobs:
        return {"ok": False, "error": "대상 종목이 없습니다"}

    total = len(jobs)
    gap_days = backtest._trading_days_between(dt.date.fromisoformat(min(ds)), now_kst().date())
    acc = Acc(ds)
    rep(phase="codes", done=0, total=total, caught=0)
    for i, (code, name, market, cdates) in enumerate(jobs, 1):
        if should_stop and should_stop():
            return {"ok": False, "error": "중지되었습니다",
                    "partial": build_result(ds, acc.events, {"stopped": True})}
        try:
            r = process_code(code, name, market, cdates, pages=pages,
                             gap_days=gap_days, fee_pct=fee_pct,
                             require_daily_support=require_daily_support,
                             lower_long5_filter=lower_long5_filter,
                             use_team_rev=use_team_rev, use_team_h_rev=use_team_h_rev)
        except Exception as e:  # noqa: BLE001
            r = {"code": code, "name": name, "error": f"{type(e).__name__}: {str(e)[:60]}",
                 "events": [], "range": None}
        acc.add(r)
        rep(phase="codes", done=i, total=total, caught=acc.ultra_n(), loose=acc.loose_n(),
            date_range={"min": acc.range[0], "max": acc.range[1]},
            eta_s=int((time.time() - t0) / max(1, i) * (total - i)))
    meta = {
        "elapsed_s": int(time.time() - t0),
        "limit": limit, "pages": pages,
        "pool": {d: len(pool.get(d) or []) for d in ds},
        "codes": total,
        "date_range_1m": {"min": acc.range[0], "max": acc.range[1]},
        "coverage": acc.coverage,
        "warnings": _warnings(pages, acc.range, ds),
        "errors": acc.errors[:12],
        "error_count": len(acc.errors),
        "require_daily_support": bool(require_daily_support),
        "lower_long5_filter": bool(lower_long5_filter),   # 🧱 직하위 장기 5선 역배열 조건
        "use_team_rev": bool(use_team_rev),              # 🚀 C12 3번 — 1·0번팀 역배열
        "use_team_h_rev": bool(use_team_h_rev),          # 🚀 C12 4번 — 하팀(10·5·3) 역배열
    }
    res = build_result(ds, acc.events, meta)
    if save:
        try:
            res["saved"] = save_result(res)
        except Exception as e:  # noqa: BLE001
            res["warnings"] = (res.get("warnings") or []) + [f"저장 실패: {type(e).__name__}"]
    return res


def _warnings(pages, rng, dates):
    out = []
    if rng and rng[0] and dates and min(dates) < rng[0]:
        out.append(f"1분봉이 {rng[0]} 부터라 {min(dates)} 이전 날짜는 판정하지 못했습니다 "
                   f"(1분봉 {pages}페이지)")
    if pages >= TIC_CAP["1"]:
        out.append(f"1분봉 페이지 상한({TIC_CAP['1']})에 걸렸습니다 — 더 과거는 안 닿습니다")
    out.append("1분봉보다 긴 창은 5분봉·3분봉 MA555↔1110 이 모자라 큰 짝이 빠질 수 있습니다")
    out.append("진입 시점 누적 거래대금 3.6억 조건은 프리장 이른 시각에 사실상 걸립니다 — "
               "거래대금만 뺀 `loose` 결과를 함께 보세요")
    return out


# ------------------------------------------------------------------ CLI
def _main():  # pragma: no cover - 수동 실행용
    ap = argparse.ArgumentParser(description="⚡ 초단타 안전픽 하루 통합 시뮬 (키움 08:00~20:00)")
    ap.add_argument("--dates", default="", help="2026-12-04,2026-12-07")
    ap.add_argument("--days", type=int, default=5)
    ap.add_argument("--limit", type=int, default=100)
    ap.add_argument("--pages", type=int, default=0, help="1분봉 페이지 수(0=자동)")
    ap.add_argument("--codes", default="", help="쉼표로 종목코드만 지정")
    ap.add_argument("--out", default="", help="결과 JSON 경로(생략하면 DATA_DIR/ultra_bt)")
    ap.add_argument("--no-daily-support", action="store_true",
                    help="🛡️ 일봉 60봉 바닥지지(-1.5%) 조건을 끈다(68건 모드)")
    ap.add_argument("--no-long5", action="store_true",
                    help="🧱 직하위 장기 5선(111~555) 역배열 조건을 끈다(2026-12-12 이전 동작)")
    args = ap.parse_args()
    dates = [d.strip() for d in args.dates.split(",") if d.strip()]
    codes = [c.strip() for c in args.codes.split(",") if c.strip()]

    def rep(**kw):
        print(json.dumps({"t": round(time.time(), 1), **kw}, ensure_ascii=False), flush=True)

    res = run(dates=dates or None, days=args.days, limit=args.limit,
              pages=args.pages or None, report=rep, codes_only=codes or None,
              require_daily_support=not args.no_daily_support,
              lower_long5_filter=not args.no_long5)
    if args.out and res.get("ok"):
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(res, f, ensure_ascii=False)
    brief = {k: res.get(k) for k in ("ok", "error", "ultra_events", "loose_events",
                                     "date_range_1m", "summary", "sessions")}
    print(json.dumps(brief, ensure_ascii=False, indent=1)[:4000])


if __name__ == "__main__":  # pragma: no cover
    _main()
