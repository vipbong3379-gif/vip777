"""🧪 엔진 C (가상투자) — Lv.2 과최적 1등 조합 그림자 추적 (실주문 절대 금지).

김규봉님 지시(2026-12-18) · 검증 원본 `work/po_sim/report_1y_overfit_ceiling.md`
(= 1년 통합 과최적 상한선 Lv.2 ① 무제약 1등 = ② 13/13 1등 · `+433.18%` · `+10,829,574원`)

## 무엇을 따라가나 (Lv.2 1등 계획 그대로)

  · 가상 자본금 **2,500,000원 고정 단리** (복리 없음 · 설정과 무관)
  · 레짐 = **D-1 코스닥 종가 vs D-1까지의 MA5** — 장전 확정(당일 장중 값 안 씀)
      - **위(ON, 131일)**: 2슬롯 **80% / 20%** · 3번 끔 · 종가(20% 슬롯만) · **A2 20%→80%**
      - **아래(OFF, 114일)**: 3슬롯 **85% / 10% / 5%** · 3번(1→0→2) · 종가(2→1) · A2(1→0→2)
  · 엔진 3종 (1년 검증과 같은 규칙)
      - **3번**: 실서버 3번 전략 신호(짝선 C12+ · S1 · 감사 3종) · +7% 익절(Top3 해제) · -6% 손절 ·
        15:25 +2.0% 종가 익절 · 익일 09:00 시가 청산
      - **종가**: 15:19 판정(등락 +3~+9% · 고가 98%↑ · 통합 1.16배 · 과열 제외 · 코스닥 5일선 위)
        15:30 종가 가정 진입 → 익일 09:00 시가 청산
      - **A2**: 돌파 2호기(추격 `chase` 60분 N11/22/33) — 정시(10:00~15:00) 60분봉 교차 +
        당일 등락 +1~+20% 미만 → 익일 09:00 시가 청산
  · 비용: 기본 왕복 **0.21%**(매수·매도 수수료 각 0.015% + 매도 세금 0.18%) ·
    **0.40% 스트레스**(편도 +0.09% 슬리피지) 를 나란히 계산해 CSV 에 모두 남긴다.
  · 슬롯·같은 시각 처리 순서는 `work/po_sim2s/po1y_lv2_lib.run_plan` 과 같은 규칙:
      ① 시가·종가 청산 → ② 3번·A2 진입(51점 낮은 순 → 등락 → 코드) → ③ 종가 진입(등락 낮은 순) → ④ 장중 청산
      슬롯 하나에는 한 포지션(전량 청산까지 점유) · 예산 = `min(250만 × w[slot], 현금 × 0.9985)`

## 절대 원칙

  · **실주문 API 를 부르지 않는다** — 이 모듈에는 `order`·`kiwoom`·`_buy`·`_sell` 호출이 없다.
  · `strat3.py`·`closing_bet.py`·`trader.py` 의 실전 매매 로직은 건드리지 않는다(읽기·순수 함수만 재사용).
  · `trader._loop` 에서 `try ... except` 로 격리해 부르므로, 여기서 오류가 나도 본체 매매는 멈추지 않는다.
  · 상태는 `data/shadow_lv2_state.json`, 청산 원장은 `data/shadow_lv2_log.csv`(utf-8-sig).
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import os
import threading
import time

KST = dt.timezone(dt.timedelta(hours=9))

# =============================================================== 고정 사양 (Lv.2 1등)
NAME = "🧪 엔진 C (가상)"
LABEL_FULL = "🧪 엔진 C · 가상투자 (실주문 없음)"
CASH0 = 2_500_000
BASE_COST_PCT = 0.21                 # 기본 왕복 비용 %
STRESS_COST_PCT = 0.40               # 0.40% 스트레스 %
FEE_RATE = 0.00015                   # 매수·매도 수수료 각 0.015%
TAX_RATE = 0.0018                    # 매도 제세금 0.18%
SLIP_SIDE = 0.0009                   # 0.40% 스트레스 — 편도 +0.09%
CASH_BUFFER = 0.9985                 # 현금 여유 계수 (po1y_lv2_lib 와 동일)

TP_PCT = 7.0                         # 3번 +7% 익절
SL_PCT = -6.0                        # 3번 -6% 손절
EOD_TP_PCT = 2.0                     # 3번 15:25 +2.0% 종가 익절

ENGINE_BODY = "3번"
ENGINE_CB = "종가"
ENGINE_A2 = "A2"
ENGINES = (ENGINE_BODY, ENGINE_CB, ENGINE_A2)

STATE_NAME = "shadow_lv2_state.json"
LOG_NAME = "shadow_lv2_log.csv"

# 계획 — `po1y_lv2_lib` 1등 [w, body_pref, cb_pref, a2_pref] 그대로
PLANS = {
    True: {  # 위(ON) — 2슬롯 80/20 · 3번 끔 · 종가 20% · A2 20%→80%
        "key": "on", "label": "위", "title": "5일선 위 80/20",
        "weights": (0.80, 0.20),
        "pref": {ENGINE_BODY: (), ENGINE_CB: (1,), ENGINE_A2: (1, 0)},
        "desc": "2슬롯 80/20 · 3번 끔 · A2 중심(20%→80%) · 종가 20% 슬롯만",
    },
    False: {  # 아래(OFF) — 3슬롯 85/10/5 · 3번(1→0→2) · 종가(2→1) · A2(1→0→2)
        "key": "off", "label": "아래", "title": "5일선 아래 85/10/5",
        "weights": (0.85, 0.10, 0.05),
        "pref": {ENGINE_BODY: (1, 0, 2), ENGINE_CB: (2, 1), ENGINE_A2: (1, 0, 2)},
        "desc": "3슬롯 85/10/5 · 3번·A2(1→0→2) · 종가(2→1)",
    },
}

# CSV 컬럼 (김규봉님 지시 그대로 — 순서 고정)
COLS = [
    "날짜", "레짐(위/아래)", "엔진(A2/3번/종가)", "종목코드", "종목명", "비중(%)",
    "진입시각", "진입가정가", "청산시각", "청산가정가", "세전수익률(%)",
    "가상손익_0.21(원)", "가상손익_0.21(%)", "가상손익_0.40(원)", "가상손익_0.40(%)",
    "일별가상합계(원)", "비고(VI·상한가근접 등)",
]

# 거래 시각 규칙
BODY_ENTRY_FROM = dt.time(9, 0)
BODY_ENTRY_TO = dt.time(15, 18)
EOD_JUDGE_FROM = dt.time(15, 25)
EOD_CLOSE_FROM = dt.time(15, 30)
CB_ENTRY_FROM = dt.time(15, 20)
CB_ENTRY_TO = dt.time(15, 30)
NEXT_OPEN = dt.time(9, 0)
A2_HOURS = (10, 11, 12, 13, 14, 15)
A2_CHG_MIN, A2_CHG_MAX = 1.0, 20.0   # 돌파 2호기 A2 = 당일 등락 +20% 미만(+1% 초과)

# =============================================================== 저장 위치
_dir_override = None
_S = None
_LOCK = threading.RLock()


def set_data_dir(path):
    """테스트·복구용 — 저장 폴더를 바꾼다(`DATA_DIR` 기본)."""
    global _dir_override
    _dir_override = str(path) if path else None


def data_dir():
    return _dir_override or os.environ.get("DATA_DIR") or os.getcwd()


def state_path():
    return os.path.join(data_dir(), STATE_NAME)


def log_path():
    return os.path.join(data_dir(), LOG_NAME)


def _blank_state():
    return {
        "day": "",
        "regime": {"date": "", "on": None, "label": "", "kosdaq_close": None,
                   "kosdaq_ma5": None, "diff_pct": None},
        "cash": float(CASH0),
        "positions": [],
        "entered": [],
        "closed": [],
        "daily": {},
        "updated_at": "",
    }


def _load():
    """디스크에서 한 번 읽어 온다(없으면 빈 장부 — 첫 가상자본 250만)."""
    global _S
    if _S is not None:
        return _S
    st = _blank_state()
    try:
        with open(state_path(), encoding="utf-8") as f:
            raw = json.load(f) or {}
        if isinstance(raw, dict):
            for k in ("day", "cash", "positions", "entered", "closed", "daily", "updated_at"):
                if k in raw and raw[k] is not None:
                    st[k] = raw[k]
            if isinstance(raw.get("regime"), dict):
                st["regime"].update(raw["regime"])
    except Exception:                    # noqa: BLE001 — 파일이 없거나 깨졌으면 새로 시작
        pass
    st["positions"] = [p for p in (st.get("positions") or []) if isinstance(p, dict)]
    st["closed"] = [r for r in (st.get("closed") or []) if isinstance(r, dict)]
    st["entered"] = [str(x) for x in (st.get("entered") or [])]
    if not isinstance(st.get("daily"), dict):
        st["daily"] = {}
    try:
        st["cash"] = float(st.get("cash"))
    except (TypeError, ValueError):
        st["cash"] = float(CASH0)
    _S = st
    return _S


def _save(s=None):
    """상태 JSON 원자적 저장."""
    s = s if s is not None else _load()
    s["updated_at"] = dt.datetime.now(KST).isoformat(timespec="seconds")
    try:
        os.makedirs(data_dir(), exist_ok=True)
        p = state_path()
        tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(s, f, ensure_ascii=False, indent=1)
        os.replace(tmp, p)
        return True
    except Exception:                    # noqa: BLE001 — 기록 실패가 추적을 멈추지 않는다
        return False


def _write_log(s):
    """청산 원장 CSV(utf-8-sig) — 상태의 `closed` 를 통째로 다시 쓴다(원자적)."""
    try:
        os.makedirs(data_dir(), exist_ok=True)
        buf = io.StringIO()
        w = csv.DictWriter(buf, fieldnames=COLS, extrasaction="ignore")
        w.writeheader()
        for r in s.get("closed") or []:
            w.writerow({c: r.get(c, "") for c in COLS})
        tmp = log_path() + ".tmp"
        with open(tmp, "w", encoding="utf-8-sig", newline="") as f:
            f.write(buf.getvalue())
        os.replace(tmp, log_path())
        return True
    except Exception:                    # noqa: BLE001
        return False


def csv_text():
    """화면 다운로드용 — 저장된 CSV 그대로(없으면 헤더만)."""
    try:
        with open(log_path(), encoding="utf-8-sig") as f:
            return f.read()
    except Exception:                    # noqa: BLE001
        buf = io.StringIO()
        csv.writer(buf).writerow(COLS)
        return buf.getvalue()


def reset():
    """테스트용 — 메모리 상태·저장 파일을 비운다."""
    global _S
    with _LOCK:
        _S = None
        reset_live()
        for p in (state_path(), log_path()):
            try:
                os.remove(p)
            except OSError:
                pass


# =============================================================== 레짐·계획
def regime_label(on):
    """레짐 불리언 → `위` / `아래`."""
    if on is None:
        return ""
    return PLANS[bool(on)]["label"]


def plan_for(regime_on):
    """레짐 → 그날 계획(Lv.2 1등 그대로)."""
    return PLANS[bool(regime_on)]


def plan_info(regime_on):
    """화면·API 용 계획 요약."""
    if regime_on is None:
        return None
    p = plan_for(regime_on)
    slots = [{"slot": i, "weight": round(w * 100.0, 2)} for i, w in enumerate(p["weights"])]
    pref = {eng: list(p["pref"].get(eng) or ()) for eng in ENGINES}
    return {"key": p["key"], "label": p["label"], "title": p["title"], "desc": p["desc"],
            "slots": slots, "pref": pref, "weights": [round(w * 100.0, 2) for w in p["weights"]]}


def regime_from_closes(closes, d1_date=None):
    """일별 코스닥 종가 목록 → D-1 종가 > D-1까지의 MA5 이면 True (위).

    `closes` 는 **D-1 까지**의 종가(오름차순). 봉이 6개 미만이면 None.
    검증 `po1y_lib`·`leaders.kosdaq_ma5_regime` 과 같은 정의(경계값 `>` : 같으면 아래).
    """
    c = [float(x) for x in (closes or []) if x is not None]
    if len(c) < 6:
        return None
    last = c[-1]
    ma5 = sum(c[-5:]) / 5.0
    return bool(last > ma5)


def regime_banner(regime):
    """저장된 레짐 dict → 한 줄 표기 (`코스닥 D-1 MA5 위 · 80/20`)."""
    if not regime or regime.get("on") is None:
        return "레짐 확인 중"
    p = plan_for(bool(regime["on"]))
    parts = str(p["title"]).split(" ")
    return "코스닥 D-1 MA5 %s · %s" % (p["label"], parts[-1] if parts else p["title"])


# =============================================================== 손익 계산
def _kst(now):
    """naive datetime 은 KST 로 해석, aware 는 KST 로 변환."""
    if now is None:
        return dt.datetime.now(KST)
    if now.tzinfo is None:
        return now.replace(tzinfo=KST)
    return now.astimezone(KST)


def trade_pnl(entry_px, exit_px, qty, slip=0.0):
    """기본(0.21%)·스트레스(0.40%) 순손익과 매입금 대비 수익률(%) — `lib2s` 와 같은 식.

    slip=0.0 → 매수·매도 수수료 각 0.015% + 매도 세금 0.18% (왕복 0.21%)
    slip=SLIP_SIDE(0.0009) → 매수 +0.09% · 매도 -0.09% 슬리피지 추가 (왕복 약 0.40%)
    """
    entry_px = float(entry_px or 0)
    exit_px = float(exit_px or 0)
    qty = int(qty or 0)
    if entry_px <= 0 or exit_px <= 0 or qty <= 0:
        return 0.0, 0.0
    ep = entry_px * (1.0 + float(slip))
    xp = exit_px * (1.0 - float(slip))
    buy_amt = ep * qty
    sell_amt = xp * qty
    buy_fee = round(buy_amt * FEE_RATE)
    sell_fee = round(sell_amt * FEE_RATE)
    tax = round(sell_amt * TAX_RATE)
    net = sell_amt - sell_fee - tax - buy_amt - buy_fee
    pct = (net / buy_amt * 100.0) if buy_amt > 0 else 0.0
    return float(net), float(pct)


def _stress_qty(budget, entry_px):
    """0.40% 스트레스 계산용 수량 — 매수 가정가(entry×1.0009)로 살 수 있는 주 수."""
    try:
        ep = float(entry_px) * (1.0 + SLIP_SIDE)
        if ep <= 0:
            return 0
        return int(float(budget) // ep)
    except (TypeError, ValueError):
        return 0


# =============================================================== 청산 규칙
def exit_reason(pos, px, now):
    """보유 포지션 하나의 청산 사유(없으면 ""). `pos["eod_due"]` 에 15:25 판정을 남긴다."""
    if px is None or px <= 0:
        return ""
    now = _kst(now)
    entry = float(pos.get("entry_px") or 0)
    if entry <= 0:
        return ""
    px = float(px)
    ret = (px / entry - 1.0) * 100.0
    t = now.time()
    today = now.strftime("%Y-%m-%d")
    nxt = str(pos.get("date") or "") < today        # 익일 이후
    eng = pos.get("engine")

    if eng == ENGINE_BODY:
        if ret <= SL_PCT:
            return "손절 %+.1f%%" % SL_PCT
        if (not pos.get("top3")) and ret >= TP_PCT:
            return "🎯 +%.1f%% 익절" % TP_PCT
        if not nxt:
            # 15:25 +2.0% 판정 → 15:30 종가 청산
            if EOD_JUDGE_FROM <= t < EOD_CLOSE_FROM and not pos.get("top3") \
                    and ret >= EOD_TP_PCT and not pos.get("eod_due"):
                pos["eod_due"] = True
                pos["eod_ret"] = round(ret, 2)
            if t >= EOD_CLOSE_FROM and pos.get("eod_due"):
                return "15:25 +%.1f%% 종가 익절" % EOD_TP_PCT
            return ""
        if t >= NEXT_OPEN:
            return "익일 09:00 시가 청산"
        return ""

    # 종가·A2 — 익일 09:00 시가 청산
    if nxt and t >= NEXT_OPEN:
        return "익일 09:00 시가 청산"
    return ""


# =============================================================== 가상 장부
def _occupied(s):
    return {int(p.get("slot")) for p in s["positions"] if p.get("slot") is not None}


def _held_codes(s):
    return {str(p.get("code")) for p in s["positions"]}


def _daily_sums(closed, key="가상손익_0.21(원)"):
    """실현일(청산일) 귀속 일별 합계 — report 와 같은 기준."""
    out = {}
    for r in closed:
        ed = str(r.get("_exit_date") or r.get("날짜") or "")
        out[ed] = out.get(ed, 0.0) + float(r.get(key) or 0)
    return out


def _recompute_daily_totals(s):
    """각 청산 행의 `일별가상합계(원)` = 그 청산일(실현일)의 0.21% 기준 합계.

    `state["daily"]` 에도 실현일별 합계(0.21%·0.40%·건수)를 남긴다(재시작에도 이어짐).
    """
    sums = _daily_sums(s["closed"])
    for r in s["closed"]:
        ed = str(r.get("_exit_date") or r.get("날짜") or "")
        r["일별가상합계(원)"] = int(round(sums.get(ed, 0.0)))
    daily = {}
    for r in s["closed"]:
        ed = str(r.get("_exit_date") or r.get("날짜") or "")
        d = daily.setdefault(ed, {"pnl_021": 0, "pnl_040": 0, "count": 0})
        d["pnl_021"] += int(round(float(r.get("가상손익_0.21(원)") or 0)))
        d["pnl_040"] += int(round(float(r.get("가상손익_0.40(원)") or 0)))
        d["count"] += 1
    s["daily"] = daily
    return daily


def _make_row(pos, exit_px, now, reason):
    """청산 1건 → CSV 행(dict)."""
    now = _kst(now)
    entry = float(pos["entry_px"])
    exit_px = float(exit_px)
    qty = int(pos["qty"])
    weight = float(pos.get("weight") or 0.0)
    budget = CASH0 * weight
    net, pct = trade_pnl(entry, exit_px, qty, 0.0)
    q_s = _stress_qty(budget, entry)
    net_s, pct_s = trade_pnl(entry, exit_px, q_s, SLIP_SIDE)
    pre = (exit_px / entry - 1.0) * 100.0 if entry > 0 else 0.0
    return {
        "날짜": str(pos.get("date") or ""),
        "레짐(위/아래)": str(pos.get("regime_label") or ""),
        "엔진(A2/3번/종가)": str(pos.get("engine") or ""),
        "종목코드": str(pos.get("code") or ""),
        "종목명": str(pos.get("name") or ""),
        "비중(%)": round(weight * 100.0, 2),
        "진입시각": str(pos.get("entry_hm") or ""),
        "진입가정가": round(entry, 2),
        "청산시각": now.strftime("%H:%M"),
        "청산가정가": round(exit_px, 2),
        "세전수익률(%)": round(pre, 2),
        "가상손익_0.21(원)": int(round(net)),
        "가상손익_0.21(%)": round(pct, 2),
        "가상손익_0.40(원)": int(round(net_s)),
        "가상손익_0.40(%)": round(pct_s, 2),
        "일별가상합계(원)": 0,
        "비고(VI·상한가근접 등)": str(reason or "")[:60],
        # 내부용(CSV 에는 안 나간다)
        "_exit_date": now.strftime("%Y-%m-%d"),
        "_exit_ts": int(now.timestamp()),
        "_qty": qty,
        "_slot": pos.get("slot"),
        "_top3": bool(pos.get("top3")),
    }


def _enter(s, now, cand, plan):
    """후보 하나를 계획의 빈 슬롯에 가상 진입 → 포지션 dict (못 들어가면 None)."""
    eng = str(cand.get("engine") or "")
    pref = tuple(plan["pref"].get(eng) or ())
    if not pref:
        return None
    code = str(cand.get("code") or "")
    date = now.strftime("%Y-%m-%d")
    if not code or (date, code) in {(e.split("|")[0], e.split("|")[1]) for e in s["entered"] if "|" in e}:
        return None
    if code in _held_codes(s):
        return None
    occ = _occupied(s)
    free = [sl for sl in pref if sl not in occ and sl < len(plan["weights"])]
    if not free:
        return None
    pick = int(free[0])
    px = float(cand.get("px") or 0)
    if px <= 0:
        return None
    weight = float(plan["weights"][pick])
    budget = min(CASH0 * weight, float(s["cash"]) * CASH_BUFFER)
    qty = int(budget // px)
    if qty < 1:
        return None
    cost = px * qty
    fee = round(cost * FEE_RATE)
    if float(s["cash"]) < cost + fee:
        return None
    s["cash"] = float(s["cash"]) - (cost + fee)
    s51 = cand.get("s51")
    try:
        s51 = int(s51) if s51 is not None else 999
    except (TypeError, ValueError):
        s51 = 999
    pos = {
        "engine": eng, "code": code, "name": str(cand.get("name") or code),
        "date": date, "regime_label": plan["label"], "slot": pick,
        "weight": round(weight, 4), "entry_px": round(px, 4), "qty": qty,
        "entry_ts": int(now.timestamp()), "entry_hm": now.strftime("%H:%M"),
        "entry_at": now.isoformat(timespec="seconds"),
        "top3": bool(cand.get("top3")), "s51": s51,
        "chg": float(cand.get("chg") or 0.0), "sleeve": str(cand.get("sleeve") or ""),
        "note": str(cand.get("note") or ""), "last_px": round(px, 4),
        "eod_due": False, "eod_ret": None,
    }
    s["positions"].append(pos)
    s["entered"].append("%s|%s" % (date, code))
    return pos


def _close(s, pos, px, now, reason):
    """가상 청산 — 현금 복귀 · 원장 행 추가 · 일별 합계 갱신."""
    now = _kst(now)
    exit_px = float(px)
    row = _make_row(pos, exit_px, now, reason)
    gross = exit_px * int(pos["qty"])
    fee = round(gross * FEE_RATE)
    tax = round(gross * TAX_RATE)
    s["cash"] = float(s["cash"]) + (gross - fee - tax)
    s["positions"] = [p for p in s["positions"] if p is not pos]
    s["closed"].append(row)
    _recompute_daily_totals(s)
    return row


def _sort_key(c):
    """같은 시각 진입 순서 — 51점 낮은 순 → 등락 → 코드 (`po1y_lv2_lib` 그대로)."""
    s51 = c.get("s51")
    try:
        sc = int(s51) if s51 is not None else 999
    except (TypeError, ValueError):
        sc = 999
    chg = c.get("chg")
    try:
        ch = float(chg) if chg is not None else 0.0
    except (TypeError, ValueError):
        ch = 0.0
    return (sc, ch, str(c.get("code") or ""))


def _apply_exits(s, now, quotes):
    """보유 포지션 청산 판정 — 청산한 행 목록을 돌려준다."""
    out = []
    for pos in list(s["positions"]):
        px = quotes.get(str(pos.get("code")))
        if px:
            pos["last_px"] = round(float(px), 4)
        else:
            px = pos.get("last_px")
        why = exit_reason(pos, px, now)
        if why:
            out.append(_close(s, pos, float(px), now, why))
    return out


def step(now=None, candidates=None, quotes=None, regime="__keep__"):
    """그림자 엔진 한 바퀴 — ① 청산 → ② 진입 → ③ 장중 청산.

    now        : KST datetime (naive 면 KST 로 해석)
    candidates : [{"engine": "3번"|"종가"|"A2", "code", "name", "px", "chg", "s51", "top3"}]
    quotes     : {code: 현재가} — 보유 포지션 평가·청산용
    regime     : True/False (위/아래) 또는 {"on": bool, ...} · `"__keep__"` 이면 오늘 저장된 레짐 유지
    반환        : {"entries": [...], "exits": [행, ...]}
    """
    now = _kst(now)
    quotes = dict(quotes or {})
    candidates = list(candidates or [])
    actions = {"entries": [], "exits": []}
    changed = False
    with _LOCK:
        s = _load()
        today = now.strftime("%Y-%m-%d")

        # 날 바뀜 — 당일 진입 기록 초기화
        if s.get("day") != today:
            s["day"] = today
            s["entered"] = []
            changed = True

        # 레짐 갱신
        if regime != "__keep__" and regime is not None:
            if isinstance(regime, dict):
                on = regime.get("on")
                info = {"date": today, "on": (None if on is None else bool(on)),
                        "label": regime_label(on),
                        "kosdaq_close": regime.get("kosdaq_close"),
                        "kosdaq_ma5": regime.get("kosdaq_ma5"),
                        "diff_pct": regime.get("diff_pct")}
            else:
                info = {"date": today, "on": bool(regime), "label": regime_label(bool(regime)),
                        "kosdaq_close": None, "kosdaq_ma5": None, "diff_pct": None}
            if info != s.get("regime"):
                s["regime"] = info
                changed = True

        # ① 시가·종가 청산 + 장중 청산
        ex1 = _apply_exits(s, now, quotes)
        if ex1:
            actions["exits"].extend(ex1)
            changed = True

        # ② 진입 — 오늘 레짐을 알 때만
        reg = s.get("regime") or {}
        known = str(reg.get("date") or "") == today and reg.get("on") is not None
        if known and candidates:
            plan = plan_for(bool(reg["on"]))
            for c in sorted(candidates, key=_sort_key):
                now_t = now.time()
                eng = str(c.get("engine") or "")
                if eng == ENGINE_BODY and not (BODY_ENTRY_FROM <= now_t <= BODY_ENTRY_TO):
                    continue
                if eng == ENGINE_CB and not (CB_ENTRY_FROM <= now_t <= CB_ENTRY_TO):
                    continue
                if eng == ENGINE_A2 and not (now_t.hour in A2_HOURS and now_t.minute < 5):
                    continue
                pos = _enter(s, now, c, plan)
                if pos is not None:
                    actions["entries"].append(pos)
                    changed = True

        # ③ 진입 직후 장중 청산 규칙(손절·익절)도 같은 바퀴에 본다
        ex2 = _apply_exits(s, now, quotes)
        if ex2:
            actions["exits"].extend(ex2)
            changed = True

        if changed:
            _save(s)
            if actions["exits"]:
                _write_log(s)
    return actions


# =============================================================== 통계 · 화면 API
def _curve_stats(closed, key="가상손익_0.21(원)"):
    """실현일 귀속 단리 누적곡선 → (총손익, 건수, 원화 최대손실, 최대손실%) — report 와 같은 정의."""
    days = _daily_sums(closed, key)
    cum = 0.0
    peak = 0.0
    mdd = 0.0
    for d in sorted(days):
        cum += float(days[d])
        peak = max(peak, cum)
        mdd = max(mdd, peak - cum)
    return cum, len(closed), mdd, (mdd / CASH0 * 100.0 if CASH0 else 0.0)


def stats(closed=None):
    """누적 통계 — 0.21% 기본 · 0.40% 스트레스 · 건수 · MDD."""
    closed = list(closed if closed is not None else _load().get("closed") or [])
    tot, n, mdd, mdd_pct = _curve_stats(closed, "가상손익_0.21(원)")
    tot_s, _n, mdd_s, mdd_s_pct = _curve_stats(closed, "가상손익_0.40(원)")
    return {
        "count": n,
        "pnl_021": int(round(tot)), "ret_021": round(tot / CASH0 * 100.0, 2),
        "pnl_040": int(round(tot_s)), "ret_040": round(tot_s / CASH0 * 100.0, 2),
        "mdd_krw": int(round(mdd)), "mdd_pct": round(mdd_pct, 2),
        "mdd_040_krw": int(round(mdd_s)), "mdd_040_pct": round(mdd_s_pct, 2),
    }


def today_stats(closed, day):
    """그날 실현(청산일=day) 합계."""
    rows = [r for r in closed if str(r.get("_exit_date") or "") == str(day)]
    p021 = sum(int(round(float(r.get("가상손익_0.21(원)") or 0))) for r in rows)
    p040 = sum(int(round(float(r.get("가상손익_0.40(원)") or 0))) for r in rows)
    return {"date": str(day), "count": len(rows), "pnl_021": p021, "pnl_040": p040,
            "ret_021": round(p021 / CASH0 * 100.0, 2), "ret_040": round(p040 / CASH0 * 100.0, 2)}


def _recent_rows(closed, n=8):
    out = []
    for r in list(closed)[-int(n):][::-1]:
        out.append({
            "date": r.get("날짜"), "exit_date": r.get("_exit_date") or "",
            "engine": r.get("엔진(A2/3번/종가)"), "code": r.get("종목코드"),
            "name": r.get("종목명"), "weight": r.get("비중(%)"),
            "entry_hm": r.get("진입시각"), "exit_hm": r.get("청산시각"),
            "entry_px": r.get("진입가정가"), "exit_px": r.get("청산가정가"),
            "pre_ret": r.get("세전수익률(%)"),
            "pnl_021": r.get("가상손익_0.21(원)"), "pnl_021_pct": r.get("가상손익_0.21(%)"),
            "pnl_040": r.get("가상손익_0.40(원)"),
            "note": r.get("비고(VI·상한가근접 등)"),
        })
    return out


def status(now=None):
    """`/api/shadow_lv2/status` — 레짐·계획·가상 보유·오늘/누적 손익·최근 청산."""
    now = _kst(now)
    today = now.strftime("%Y-%m-%d")
    with _LOCK:
        s = _load()
        reg = dict(s.get("regime") or {})
        plan = plan_info(reg.get("on")) if reg.get("on") is not None else None
        positions = []
        for p in s["positions"]:
            px = float(p.get("last_px") or p.get("entry_px") or 0)
            entry = float(p.get("entry_px") or 0)
            qty = int(p.get("qty") or 0)
            ret = ((px / entry - 1.0) * 100.0) if entry > 0 else 0.0
            net, _pct = trade_pnl(entry, px, qty, 0.0)
            positions.append({
                "engine": p.get("engine"), "code": p.get("code"), "name": p.get("name"),
                "slot": p.get("slot"), "weight": round(float(p.get("weight") or 0) * 100.0, 2),
                "entry_hm": p.get("entry_hm"), "entry_date": p.get("date"),
                "entry_px": round(entry, 2), "price": round(px, 2), "qty": qty,
                "ret_pct": round(ret, 2), "pnl_021": int(round(net)),
                "top3": bool(p.get("top3")), "s51": p.get("s51"),
                "sleeve": p.get("sleeve") or "", "note": p.get("note") or "",
                "eod_due": bool(p.get("eod_due")),
            })
        closed = list(s.get("closed") or [])
        tot = stats(closed)
        td = today_stats(closed, today)
        recent = _recent_rows(closed, 8)
        cash = float(s.get("cash") or 0.0)
        last_day = s.get("day") or ""
    return {
        "ok": True,
        "name": NAME, "label": LABEL_FULL,
        "disclaimer": "실주문 0 · 250만 고정 단리",
        "capital": CASH0,
        "cash": int(round(cash)),
        "csv_url": "/api/shadow_lv2_log.csv",
        "status_url": "/api/shadow_lv2/status",
        "updated_at": s.get("updated_at") or "",
        "last_day": last_day,
        "now": now.isoformat(timespec="seconds"),
        "regime": {
            "on": reg.get("on"), "label": regime_label(reg.get("on")),
            "date": reg.get("date") or "",
            "banner": regime_banner(reg),
            "title": (plan_for(bool(reg.get("on")))["title"] if reg.get("on") is not None else ""),
            "kosdaq_close": reg.get("kosdaq_close"),
            "kosdaq_ma5": reg.get("kosdaq_ma5"),
            "diff_pct": reg.get("diff_pct"),
        },
        "plan": plan,
        "plans": {"on": plan_info(True), "off": plan_info(False)},
        "positions": positions,
        "count": len(positions),
        "today": td,
        "total": tot,
        "recent": recent,
        "costs": {"base_pct": BASE_COST_PCT, "stress_pct": STRESS_COST_PCT},
        "cost_formula": {"fee_each_side_pct": 0.015, "sell_tax_pct": 0.18,
                         "stress_slip_each_side_pct": 0.09},
    }


# =============================================================== 돌파 2호기(A2) 신호
def a2_signal(bars60, chg=None, code=""):
    """A2(돌파 2호기 · 추격 `chase` 60분 N11/22/33) 신호 — 마지막 완성 60분봉이 교차했나.

    · 8가중 이평(PC 없음) 11/22/33선 중 하나를 종가가 아래→위로 뚫음
    · 당일 등락 +1% 초과 ~ +20% 미만 (A2 = `+20% 미만` 필터 그대로)
    돌려주는 값: {"n":선, "bar_ts":봉시각, "close":종가} 또는 None
    """
    if not bars60 or len(bars60) < 35:
        return None
    try:
        ch = float(chg) if chg is not None else None
    except (TypeError, ValueError):
        ch = None
    if ch is None or not (A2_CHG_MIN < ch < A2_CHG_MAX):
        return None
    try:
        import strat3                      # noqa: PLC0415 — 순수 판단 모듈(네트워크·상태 없음)
        w = strat3.wm(code or "a2", 60, bars60)
    except Exception:                      # noqa: BLE001
        return None
    i = w.n - 1
    if i < 1:
        return None
    for n in (11, 22, 33):
        now_ma, prev_ma = w.ma(n, i), w.ma(n, i - 1)
        if now_ma is None or prev_ma is None:
            continue
        if w.closes[i] > now_ma and w.closes[i - 1] <= prev_ma:
            return {"n": n, "bar_ts": int(bars60[-1]["t"]), "close": float(w.closes[i])}
    return None


# =============================================================== 실서버 루프 연결
#  `trader._loop` 가 1초마다 `loop_tick(now, trader=...)` 를 부른다.
#  여기서는 **읽기·계산만** — 주문 함수는 절대 부르지 않는다.
_LIVE = {
    "queue": [],           # 분봉 마감 종목(1분봉 마감 알림)
    "seen": {},            # code -> 마지막 판정 epoch
    "a2_done": "",         # 마지막 A2 정시 판정 키 ("YYYY-MM-DD HH")
    "cb_day": "",          # 15:20 종가베팅 후보를 고른 날
    "cb_pending": None,    # {"date","cands"} — 15:30 종가 가정가로 진입 대기
    "cb_done": "",         # 15:30 진입을 끝낸 날
    "regime_day": "",      # 레짐을 마지막으로 확인한 날
    "regime_try": 0.0,     # 레짐 조회 마지막 시도 epoch(실패 시 5분 간격)
    "last_tick": 0.0,
    "last_note": "",
}
_LIVE_LOCK = threading.Lock()
LIVE_MIN_GAP_S = 2.0          # 루프에서 이 간격보다 자주 돌면 건너뛴다(본체 루프 부담 최소)
BODY_PER_TICK = 2             # 한 바퀴에 판정할 분봉 마감 종목 수
BODY_COOLDOWN_S = 20.0        # 같은 종목 재판정 최소 간격
A2_TOP_N = 6                  # A2 정시 후보 상한


def reset_live():
    with _LIVE_LOCK:
        _LIVE.update({"queue": [], "seen": {}, "a2_done": "", "cb_day": "",
                      "cb_pending": None, "cb_done": "", "regime_day": "",
                      "regime_try": 0.0, "last_tick": 0.0, "last_note": ""})


def notify_minute(code):
    """`trader._ws_on_minute` — 1분봉 마감 종목을 그림자 대기열에 넣는다(가벼운 메모리 연산)."""
    code = str(code or "").strip()
    if not code:
        return
    with _LIVE_LOCK:
        q = _LIVE["queue"]
        if code in q:
            q.remove(code)
        q.append(code)
        if len(q) > 64:
            del q[:-64]


def _trader_quote(trader, code):
    """보유 종목 현재가 — 실시간 틱 가격 우선, 없으면 trader._quote(읽기 전용)."""
    try:
        px = trader._ws_price(code)
        if px:
            return float(px)
    except Exception:                      # noqa: BLE001
        pass
    try:
        meta = (trader._ws_meta.get(str(code)) or {})
        px = trader._quote(code, meta.get("market"), fresh=True)
        if px:
            return float(px)
    except Exception:                      # noqa: BLE001
        pass
    return None


def _live_regime(trader, now):
    """오늘 레짐 — `D-1 코스닥 MA5`(장전 확정). 하루 한 번, 실패하면 5분 뒤 다시."""
    today = now.strftime("%Y-%m-%d")
    now_ts = time.time()
    with _LIVE_LOCK:
        if _LIVE["regime_day"] == today:
            return "__keep__"
        if now_ts - float(_LIVE["regime_try"] or 0) < 300.0:
            return "__keep__"
        _LIVE["regime_try"] = now_ts
    try:
        reg = trader._regime_for_log() or {}
    except Exception:                      # noqa: BLE001
        return "__keep__"
    if not reg or reg.get("regime_ok") is not True or reg.get("regime_on") is None:
        return "__keep__"
    with _LIVE_LOCK:
        _LIVE["regime_day"] = today
    return {"on": bool(reg.get("regime_on")), "kosdaq_close": reg.get("kosdaq_close"),
            "kosdaq_ma5": reg.get("kosdaq_ma5"), "diff_pct": reg.get("diff_pct")}


def _body_candidates(trader, now):
    """분봉 마감 대기열에서 3번 전략 신호를 판정 — 실제 B 와 같은 `v3_evaluate`(읽기 전용)."""
    with _LIVE_LOCK:
        q = _LIVE["queue"]
        batch = q[:BODY_PER_TICK]
        del q[:BODY_PER_TICK]
    out = []
    if not batch:
        return out
    try:
        import strat3                     # noqa: PLC0415
    except Exception:                      # noqa: BLE001
        return out
    now_ts = time.time()
    meta_all = getattr(trader, "_ws_meta", {}) or {}
    for code in batch:
        with _LIVE_LOCK:
            if now_ts - float(_LIVE["seen"].get(code) or 0) < BODY_COOLDOWN_S:
                continue
            _LIVE["seen"][code] = now_ts
        meta = meta_all.get(code) or {}
        try:
            hs, res, j, ctx = trader.v3_evaluate(code, now)
        except Exception:                  # noqa: BLE001 — 한 종목 오류가 그림자를 멈추지 않는다
            continue
        if not hs:
            continue
        try:
            sc = trader._v3_score51(code)
        except Exception:                  # noqa: BLE001
            sc = None
        usable = [h for h in hs if strat3.score_ok(h.get("sleeve"), sc)]
        if not usable:
            continue
        # 3번 전략과 같은 규칙 — C12 축이 51점 상한을 넘으면 그 종목은 안 산다
        if any(h.get("sleeve") == strat3.SLEEVE_C12 for h in hs) and sc is not None \
                and int(sc) > strat3.SCORE51_C12:
            continue
        px = float((res or {}).get("price") or 0) or float(_trader_quote(trader, code) or 0)
        if px <= 0:
            continue
        try:
            top3 = bool(trader.v3_is_top3(code, meta.get("name") or code))
        except Exception:                  # noqa: BLE001
            top3 = False
        out.append({"engine": ENGINE_BODY, "code": code,
                    "name": str(meta.get("name") or code), "px": px,
                    "chg": float(ctx.get("chg") or 0.0),
                    "s51": (int(sc) if sc is not None else 999),
                    "top3": top3, "sleeve": str(usable[0].get("sleeve") or ""),
                    "note": str(usable[0].get("why") or "")[:60]})
    return out


def _live_cb_candidates(trader, now):
    """15:19 종가베팅 판정 — `closing_bet` 순수 함수 + `trader` 조회 훅(읽기 전용).

    실제 B 와 달리 **그림자 보유·그림자 당일 진입**만 중복 제외한다(실전 B 상태와 분리).
    """
    try:
        import closing_bet              # noqa: PLC0415 — 순수 판정 모듈(수정·호출 없음)
        f = trader.ws_feed_client()
    except Exception:                      # noqa: BLE001
        return []
    if f is None:
        return []
    today = now.strftime("%Y-%m-%d")
    with _LOCK:
        s = _load()
        held = _held_codes(s)
        entered = set(s.get("entered") or [])
    try:
        with trader._ws_lock:
            codes = [str(c) for c in trader._ws_meta.keys()]
    except Exception:                      # noqa: BLE001
        codes = []
    pass_rows = []
    for code in codes:
        if code in held or ("%s|%s" % (today, code)) in entered:
            continue
        try:
            if not f.loaded(code):
                continue
            rows = closing_bet.regular_rows(f.series(code, 1), today)
            px = closing_bet.judge_price(rows)
            hi = closing_bet.day_high(rows)
            prev = trader._cb_prev_close(f, code, today)
            chg = closing_bet.chg_pct(px, prev)
        except Exception:                  # noqa: BLE001
            continue
        if not closing_bet.chg_ok(chg) or not closing_bet.high_ok(px, hi):
            continue
        try:
            if closing_bet.hot_excluded(closing_bet.daily_closes(f.daily(code), today)):
                continue
        except Exception:                  # noqa: BLE001
            continue
        meta = (trader._ws_meta.get(code) or {})
        pass_rows.append({"engine": ENGINE_CB, "code": code,
                          "name": str(meta.get("name") or code),
                          "px": float(px), "chg": float(chg), "s51": 999,
                          "note": "15:19 종가베팅 판정"})
    pass_rows.sort(key=lambda c: (c["chg"], c["code"]))
    out = []
    for c in pass_rows[:12]:               # 거래량(2 TR × 종목) 확인 상한
        try:
            num, den, _ratio = trader._cb_vol(c["code"], now)
        except Exception:                  # noqa: BLE001
            continue
        if closing_bet.vol_ok(num, den):
            out.append(c)
    return out


def _live_a2_candidates(trader, now):
    """정시(10:00~15:00) 돌파 2호기 A2 후보 — 감시 풀 60분봉 교차 스캔."""
    try:
        f = trader.ws_feed_client()
    except Exception:                      # noqa: BLE001
        f = None
    if f is None:
        return []
    try:
        with trader._ws_lock:
            meta = dict(trader._ws_meta)
    except Exception:                      # noqa: BLE001
        meta = {}
    now_ts = int(now.timestamp())
    out = []
    for code, m in meta.items():
        m = m or {}
        try:
            if not f.loaded(code):
                continue
            bars = f.barset(code, (60,), now_ts=now_ts)
            sig = a2_signal((bars or {}).get(60) or [], chg=m.get("chg"), code=code)
        except Exception:                  # noqa: BLE001
            continue
        if not sig:
            continue
        px = _trader_quote(trader, code)
        if not px:
            continue
        out.append({"engine": ENGINE_A2, "code": code,
                    "name": str(m.get("name") or code), "px": float(px),
                    "chg": float(m.get("chg") or 0.0), "s51": 900,
                    "note": "60분 %d선 돌파" % int(sig["n"])})
    out.sort(key=lambda c: (c["chg"], c["code"]))
    return out[:A2_TOP_N]


def loop_tick(now=None, trader=None):
    """`trader._loop` 에서 부르는 실시간 그림자 한 바퀴 — 절대 밖으로 예외를 던지지 않는다.

    실주문 API 는 부르지 않는다(`trader` 에서는 조회·판정 함수만 읽는다).
    """
    try:
        now = _kst(now)
        if trader is None:
            return None
        now_ts = time.time()
        with _LIVE_LOCK:
            if now_ts - float(_LIVE["last_tick"] or 0) < LIVE_MIN_GAP_S:
                return None
            _LIVE["last_tick"] = now_ts
        today = now.strftime("%Y-%m-%d")
        t = now.time()

        reg = _live_regime(trader, now)
        if isinstance(reg, dict) and reg.get("on") is not None:
            reg_on = bool(reg.get("on"))
        else:
            with _LOCK:
                r = _load().get("regime") or {}
                reg_on = r.get("on") if str(r.get("date") or "") == today else None

        # ── 보유 종목 현재가(청산 판정용) — 그림자 보유만 조회한다
        quotes = {}
        with _LOCK:
            codes = [p.get("code") for p in _load()["positions"]]
        for code in codes:
            px = _trader_quote(trader, code)
            if px:
                quotes[code] = px

        # ── 후보 모으기
        cands = []
        plan = plan_for(bool(reg_on)) if reg_on is not None else None
        if plan is not None:
            # 3번 — 아래 레짐에서만(위 레짐은 3번 끔) · 정규장 09:00~15:18
            if plan["pref"].get(ENGINE_BODY) and BODY_ENTRY_FROM <= t <= BODY_ENTRY_TO:
                cands.extend(_body_candidates(trader, now))
            # 종가 — 위 레짐에서만(종가 후보 자체가 위 레짐에서만 나온다) · 15:20 판정 → 15:30 진입
            if plan["pref"].get(ENGINE_CB):
                if CB_ENTRY_FROM <= t < dt.time(15, 25):
                    with _LIVE_LOCK:
                        have = _LIVE["cb_day"] == today
                    if not have:
                        got = _live_cb_candidates(trader, now)
                        with _LIVE_LOCK:
                            _LIVE["cb_day"] = today
                            _LIVE["cb_pending"] = {"date": today, "cands": got}
                        try:
                            trader._note("🧪 엔진 C — 종가베팅 후보 %d종목(가상)" % len(got))
                        except Exception:  # noqa: BLE001
                            pass
                elif t >= dt.time(15, 30):
                    pend = None
                    with _LIVE_LOCK:
                        if _LIVE["cb_done"] != today and (_LIVE["cb_pending"] or {}).get("date") == today:
                            pend = _LIVE["cb_pending"]
                            _LIVE["cb_done"] = today
                    if pend:
                        for c in (pend.get("cands") or []):
                            px = None
                            try:
                                px = trader._cb_auction_px(c["code"], now)
                            except Exception:      # noqa: BLE001
                                px = None
                            cc = dict(c)
                            cc["px"] = float(px or c.get("px") or 0)
                            cands.append(cc)
            # A2 — 정시(10:00~15:00) 한 번
            if plan["pref"].get(ENGINE_A2) and t.hour in A2_HOURS and t.minute < 3:
                key = "%s %02d" % (today, t.hour)
                with _LIVE_LOCK:
                    go = _LIVE["a2_done"] != key
                    if go:
                        _LIVE["a2_done"] = key
                if go:
                    cands.extend(_live_a2_candidates(trader, now))

        # Top3 테마 갱신 — 3번 진입의 익절 해제 판정용(실제 B 와 같은 캐시)
        if any(c.get("engine") == ENGINE_BODY for c in cands):
            try:
                trader.v3_top3(now)
                for c in cands:
                    if c.get("engine") == ENGINE_BODY and not c.get("top3"):
                        c["top3"] = bool(trader.v3_is_top3(c["code"], c.get("name")))
            except Exception:              # noqa: BLE001
                pass

        acts = step(now, candidates=cands, quotes=quotes, regime=reg)
        if acts and (acts.get("entries") or acts.get("exits")):
            try:
                for e in acts.get("entries") or []:
                    trader._note("🧪 엔진 C 가상 진입 — %s %s(%s) %.1f%% 슬롯 · %s"
                                 % (e["engine"], e["name"], e["code"],
                                    float(e["weight"]) * 100.0, e["entry_hm"]))
                for x in acts.get("exits") or []:
                    trader._note("🧪 엔진 C 가상 청산 — %s %s · %.1f%% (0.21%% %s원)"
                                 % (x.get("엔진(A2/3번/종가)"), x.get("종목명"),
                                    float(x.get("세전수익률(%)") or 0), int(x.get("가상손익_0.21(원)") or 0)))
            except Exception:              # noqa: BLE001 — 알림 실패가 추적을 막지 않는다
                pass
        return acts
    except Exception as e:                 # noqa: BLE001 — 그림자 오류는 본체 매매를 멈추지 않는다
        try:
            with _LIVE_LOCK:
                _LIVE["last_note"] = "오류: %s" % str(e)[:100]
        except Exception:                  # noqa: BLE001
            pass
        return None
