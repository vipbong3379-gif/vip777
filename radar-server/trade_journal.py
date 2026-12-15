"""📅 매매 복기 캘린더 + 🏆 조건 체크 점수판 — 매수·청산 조건 스냅샷 기록.

매수 체결 **직후** 그때의 조건을 `open` 으로 먼저 남기고(보유 중 서버가 재시작돼도
매수 당시 스냅샷이 유실되지 않는다), 청산 체결 때 `closed` 로 갱신한다.
저장은 **월별 JSON 한 파일**씩(`data/trade_journal/YYYY-MM.json`) — 512MB 서버에서
메모리 부담이 0에 가깝고, 파일도 그 달 것만 읽는다.

  · `mode` 는 `live`(실전) / `sim`(가상 · trader 의 `paper`) — 기본 화면은 실전만 집계.
  · 🧾 매수(entry) 스냅샷: 종목·섹터·테마 / 짝·555 거리·배율·금액·수량 / 시간대·순위·등락 /
    필터 통과(PC 상한선·일봉 바닥지지·장기5·1·0번팀·하팀) / 도미노 개수.
  · 🧾 청산(exit) 스냅샷: 시각·가격·사유·손익·보유시간·MFE·MAE (+ 부분 체결 이벤트 전부).
  · 🏆 점수판: `조건명 | 익절(W) | 손절(L) | 순점수(W-L) | 승률 | 평균수익률 | 표본(N)`.

trader 는 이 모듈을 직접 부르지 않고 `_journal_entry`·`_journal_exit` 로 감싸 부른다
(기록 실패가 매매를 절대 막지 않게). `trader`·`leaders` 는 **함수 안에서만** import 한다
(순환 import 방지).
"""

from __future__ import annotations

import datetime as dt
import glob
import json
import os
import re
import threading
import time

KST = dt.timezone(dt.timedelta(hours=9), "KST")

# ============================================================ 저장소 (월별 JSON)
_DATA_DIR = ""
_lock = threading.RLock()
_meta_fn = None                    # code -> {name, market, sector}
_last_sync = 0.0
SYNC_GAP_S = 60.0                  # trader 장부 → 복기 장부 보정은 1분에 한 번만


def set_data_dir(path):
    """서버가 자기 DATA_DIR 을 넘긴다(환경변수·기본 경로보다 우선)."""
    global _DATA_DIR
    _DATA_DIR = str(path or "")


def set_meta_fn(fn):
    """종목 코드 → {name, market, sector} 조회 훅(서버 종목정보 캐시). 없으면 이름만 쓴다."""
    global _meta_fn
    _meta_fn = fn


def _data_dir():
    if _DATA_DIR:
        return _DATA_DIR
    return os.environ.get("DATA_DIR") or os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "data")


def journal_dir():
    p = os.path.join(_data_dir(), "trade_journal")
    os.makedirs(p, exist_ok=True)
    return p


def _month_path(month):
    return os.path.join(journal_dir(), f"{month}.json")


def _now():
    return dt.datetime.now(KST)


def _parse_ts(txt):
    """`2026-12-15T09:12:33` · `2026-12-15 09:12:33` · epoch → KST datetime (실패하면 None)."""
    if isinstance(txt, (int, float)) and txt > 0:
        try:
            return dt.datetime.fromtimestamp(float(txt), KST)
        except (OverflowError, OSError, ValueError):
            return None
    s = str(txt or "").strip().replace(" ", "T")
    if not s:
        return None
    try:
        d = dt.datetime.fromisoformat(s)
    except ValueError:
        return None
    return d.replace(tzinfo=KST) if d.tzinfo is None else d.astimezone(KST)


def _num(v):
    try:
        if v is None or v == "":
            return None
        return float(v)
    except (TypeError, ValueError):
        return None


def _r(v, nd=2):
    return None if v is None else round(float(v), nd)


# ================================================================ 분류 도우미
DIST_LABELS = {"deep": "555 ≤-7% · 1.5x", "mid": "-7~-4.7% · 1.0x",
               "shallow": ">-4.7% · 0.7x", "": "555 미상"}
SESS_LABELS = {"pre": "프리장 08~09", "open": "장초반 09~10", "mid": "오전 10~12:30",
               "pm": "오후 12:30~15:30", "after": "애프터 15:40~20", "": "시간 미상"}
RANK_LABELS = {"top50": "거래대금 1~50위", "51-100": "51~100위",
               "101-200": "101~200위", "": "순위 미상"}
CHG_LABELS = {"<0%": "당일 마이너스", "0~3%": "당일 0~3%", "3%+": "당일 3%+", "": "등락 미상"}
HOLD_LABELS = {"<30m": "30분 안", "30m~2h": "30분~2시간", "2h+": "2시간+",
               "D+1": "D+1 청산", "": "미상"}
REASON_LABELS = {"tp": "🎯 익절", "sl": "🛑 손절", "eod": "🌙 장마감 정리",
                 "rolling": "📈 롤링 익절", "manual": "🚨 긴급 청산", "etc": "기타 청산"}
FILTER_LABELS = {"pc_upper": "PC 상한선 +1", "day_support": "일봉 바닥지지",
                 "long5_rev": "직하위 장기5 역배열", "team_rev": "1·0번팀 역배열",
                 "sub_team_rev": "하팀 역배열", "score51": "51종 과열 차단"}
PAIR_LABELS = {"3_1": "3↔1", "5_3": "5↔3", "10_5": "10↔5", "15_10": "15↔10",
               "30_15": "30↔15", "60_30": "60↔30", "120_60": "120↔60"}

# 🚫 포착(⚡ 안전픽 통과) 후 **미매수** 사유 — 화면 배지·문구의 공통 기준
MISS_LABELS = {
    "price_missing": "📡 현재가 미수신",
    "unit_over_cap": "💰 1주 가격 초과",
    "max_positions": "🔒 최대 보유 종목",
    "over_cap": "🚧 1종목 상한 초과",
    "nxt_unlisted": "🌙 NXT 미상장",
    "paper_no_cash": "💸 예수금 부족(가상)",
    "live_no_cash": "💸 예수금 부족",
    "order_error": "⚠️ 주문 오류",
    "unfilled": "⏳ 미체결",
    "lunch_blocked": "🕚 점심 차단",
    "daily_loss_limit": "🛑 일일 손실한도",
    "score51_hot": "🛡️ 51종 과열",
}
MISS_TEXT = {
    "price_missing": "현재가를 못 받아 수량을 계산하지 못했어요",
    "unit_over_cap": "1주 가격이 1종목 금액보다 커서 한 주도 못 샀어요",
    "max_positions": "이미 최대 보유 종목 수에 닿아 자리가 없었어요",
    "over_cap": "주문 금액이 1종목 상한을 넘어 주문하지 않았어요",
    "nxt_unlisted": "NXT 미상장 — 프리·애프터 초반(NXT 단독) 시간대라 살 수 없었어요",
    "paper_no_cash": "가상 예수금이 모자랐어요",
    "live_no_cash": "예수금이 모자랐어요",
    "order_error": "실전 매수 주문 API 가 오류를 냈어요",
    "unfilled": "실전 주문이 체결되지 않아 취소했어요",
    "lunch_blocked": "점심 차단(12:30~15:41) 구간이라 신규 진입을 보류했어요",
    "daily_loss_limit": "일일 손실한도에 닿아 자동매매가 멈춘 상태였어요",
    "score51_hot": "5분봉 51종 지표 점수가 상한을 넘은 과열 자리라 사지 않았어요",
}
# 이미 보유·당일 매매한 종목은 정상 중복 방지이므로 **미매수로 남기지 않는다**
MISS_SKIP = frozenset({"already_holding", "already_entered", "pending", "engine_off"})
# 같은 종목·사유의 반복은 이 간격(초) 안에서 파일에 다시 쓰지 않는다(틱마다 쓰기 폭주 방지)
MISS_GAP_S = float(os.environ.get("JOURNAL_MISS_GAP_S") or 25.0)
_miss_mem = {}                     # (day, mode, code, reason) -> {n, written, ...}

# 점수판 그룹 — (dim, 그룹명)
ENTRY_DIMS = (("pair", "짝선"), ("dist", "555 깊이"), ("sess", "시간대"),
              ("rank", "순위"), ("chg", "당일 등락"), ("dom", "도미노"),
              ("theme", "테마"))
EXIT_DIMS = (("reason", "청산 사유"), ("hold", "보유 시간"))


def dist_bucket(d):
    """직하위 555선 거리(%) → 깊이 구간 — ≤-7 deep · -7~-4.7 mid · >-4.7 shallow."""
    v = _num(d)
    if v is None:
        return ""
    if v <= -7.0:
        return "deep"
    if v > -4.7:
        return "shallow"
    return "mid"


def session_bucket(ts=None, sess=""):
    """매수 시각 → 시간대 — pre 08~09 / open 09~10 / mid 10~12:30 / pm 12:30~15:30 / after 15:40~20."""
    d = _parse_ts(ts)
    if d is not None:
        m = d.hour * 60 + d.minute
        if m < 9 * 60:
            return "pre"
        if m < 10 * 60:
            return "open"
        if m < 12 * 60 + 30:
            return "mid"
        if m < 15 * 60 + 40:
            return "pm"
        return "after"
    return {"pre": "pre", "reg": "pm", "after": "after"}.get(str(sess or ""), "")


def rank_bucket(rank):
    n = _num(rank)
    if n is None or n <= 0:
        return ""
    if n <= 50:
        return "top50"
    if n <= 100:
        return "51-100"
    if n <= 200:
        return "101-200"
    return "101-200"


def chg_bucket(chg):
    v = _num(chg)
    if v is None:
        return ""
    if v < 0:
        return "<0%"
    if v < 3:
        return "0~3%"
    return "3%+"


def reason_key(why):
    """청산 사유 문자열 → 코드 — tp · sl · eod · rolling · manual · etc."""
    w = str(why or "")
    if "긴급" in w:
        return "manual"
    if "롤링" in w:
        return "rolling"
    if "익절" in w:
        return "tp"
    if "손절" in w:
        return "sl"
    if "장마감" in w or "정리" in w:
        return "eod"
    return "etc"


def hold_bucket(minutes, day_in="", day_out=""):
    if day_in and day_out and str(day_out) > str(day_in):
        return "D+1"
    m = _num(minutes)
    if m is None:
        return ""
    if m < 30:
        return "<30m"
    if m < 120:
        return "30m~2h"
    return "2h+"


def pair_label(pair):
    p = str(pair or "")
    return PAIR_LABELS.get(p) or p.replace("_", "↔")


def miss_label(reason):
    """미매수 사유 코드 → 배지 문구(예: `order_error` → `⚠️ 주문 오류`)."""
    r = str(reason or "")
    return MISS_LABELS.get(r) or (r or "사유 미상")


def miss_text(reason):
    """미매수 사유 코드 → 한 줄 설명(달력 상세용)."""
    r = str(reason or "")
    return MISS_TEXT.get(r) or ""


# ============================================================== 월별 읽기/쓰기
def _read_month(month):
    p = _month_path(month)
    try:
        with open(p, encoding="utf-8") as f:
            doc = json.load(f) or {}
        if isinstance(doc, dict):
            doc.setdefault("month", month)
            doc.setdefault("trades", [])
            doc.setdefault("missed", [])
            doc.setdefault("version", 1)
            if not isinstance(doc.get("missed"), list):
                doc["missed"] = []
            if not isinstance(doc.get("deleted"), list):
                doc["deleted"] = []               # 🗑️ 지운 항목 키(재백필 방지)
            if isinstance(doc.get("trades"), list):
                return doc
    except Exception:                          # noqa: BLE001
        pass
    return {"month": month, "trades": [], "missed": [], "deleted": [], "version": 1}


def _write_month(month, doc):
    """임시 파일에 쓰고 `os.replace` — 쓰는 중에 죽어도 반쪽 JSON 이 남지 않는다."""
    p = _month_path(month)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, p)
    return p


# ====================================================== 🗑️ 삭제 · 재백필 방지 표식
#  지운 항목의 키를 그 달 JSON(`deleted`)에 남긴다 — `sync_from_trader()` 가 trader 로그·보유
#  장부에서 같은 매매를 **다시 만들어 내지 못하게** 하는 표식이다(실수로 지운 오류 매수 1건이
#  몇 초 뒤 백필로 살아나면 삭제가 의미가 없다). 키는 `trade:<id>` / `missed:<id>` 로 종류를 붙인다.
DELETED_KEEP = 4000                # 한 달 파일에 남기는 삭제 키 상한(넘으면 오래된 것부터 버린다)


def _del_key(kind, rid):
    return f"{kind}:{rid}"


def _deleted_set(doc):
    rows = doc.get("deleted")
    if not isinstance(rows, list):
        rows = doc["deleted"] = []
    return set(str(x) for x in rows)


def _is_deleted(doc, kind, rid):
    """이 항목이 🗑️ 지워진 것인가 — 백필·재기록을 막는 판정."""
    if not rid:
        return False
    rows = doc.get("deleted")
    if not isinstance(rows, list) or not rows:
        return False
    return _del_key(kind, rid) in rows


def _mark_deleted(doc, kind, rid):
    """삭제 키를 남긴다(중복 없이 · 상한 초과 시 오래된 것부터 버린다)."""
    key = _del_key(kind, rid)
    rows = doc.get("deleted")
    if not isinstance(rows, list):
        rows = doc["deleted"] = []
    if key in rows:
        return
    rows.append(key)
    if len(rows) > DELETED_KEEP:
        del rows[:len(rows) - DELETED_KEEP]


def delete_items(month=None, trade_ids=(), missed_ids=()):
    """🗑️ 복기 기록 지우기 — 그 달 JSON 에서 빼고 삭제 키를 남긴다(재백필 방지).

    `month`(화면이 보고 있는 달)에 없으면 **다른 달 파일에서도** 찾는다 — 매수한 달과 청산한 달이
    다를 수 있고, 지운 뒤 `sync_from_trader()` 백필·`record_missed()` 반복이 같은 기록을 되살리면 안 된다.
    지운 달 파일만 다시 쓰고(원자 저장), 달력·점수판은 다음 조회에서 바로 반영된다.
    """
    tids = [str(x) for x in (trade_ids or []) if str(x or "").strip()]
    mids = [str(x) for x in (missed_ids or []) if str(x or "").strip()]
    if not tids and not mids:
        return {"ok": False, "error": "지울 항목 id 가 없어요"}
    m0 = str(month or "")[:7]
    if m0 and not re.fullmatch(r"\d{4}-\d{2}", m0):
        return {"ok": False, "error": "month 는 YYYY-MM 형식이에요"}
    order = ([m0] if re.fullmatch(r"\d{4}-\d{2}", m0 or "") else [])
    for m in _months():
        if m not in order:
            order.append(m)
    pending = {(k, i) for k, i in ([('trade', x) for x in tids] + [('missed', x) for x in mids])}
    done = []
    n_t = n_m = 0
    with _lock:
        for m in order:
            if not pending:
                break
            doc = _read_month(m)
            hit = hm = False
            keep = []
            for r in doc.get("trades") or []:
                rid = str((r or {}).get("id") or "")
                if rid and ("trade", rid) in pending:
                    pending.discard(("trade", rid))
                    _mark_deleted(doc, "trade", rid)
                    done.append({"kind": "trade", "id": rid, "month": m})
                    n_t += 1
                    hit = True
                    continue
                keep.append(r)
            if hit:
                doc["trades"] = keep
            keepm = []
            for r in doc.get("missed") or []:
                rid = str((r or {}).get("id") or "")
                if rid and ("missed", rid) in pending:
                    pending.discard(("missed", rid))
                    _mark_deleted(doc, "missed", rid)
                    done.append({"kind": "missed", "id": rid, "month": m})
                    n_m += 1
                    hm = True
                    continue
                keepm.append(r)
            if hm:
                doc["missed"] = keepm
            if hit or hm:
                _write_month(m, doc)
    not_found = [f"{k}:{i}" for k, i in sorted(pending)]
    return {"ok": True, "month": m0 or (order[0] if order else ""),
            "deleted": n_t + n_m, "trade": n_t, "missed": n_m,
            "ids": done, "not_found": not_found,
            "note": "지운 기록은 다시 백필되지 않아요"}


def _months():
    out = []
    for p in glob.glob(os.path.join(journal_dir(), "????-??.json")):
        m = os.path.basename(p)[:7]
        if re.fullmatch(r"\d{4}-\d{2}", m):
            out.append(m)
    return sorted(out)


def _all_records(mode=None, month=None):
    out = []
    for m in ([month] if month else _months()):
        doc = _read_month(m)
        gone = _deleted_set(doc)
        for rec in doc.get("trades") or []:
            if not isinstance(rec, dict):
                continue
            if gone and _del_key("trade", str(rec.get("id") or "")) in gone:
                continue                          # 🗑️ 지운 기록은 읽지 않는다
            if mode and rec.get("mode") != mode:
                continue
            out.append(rec)
    out.sort(key=lambda r: str((r.get("entry") or {}).get("at") or ""))
    return out


def _all_missed(mode=None, month=None):
    """그 달(또는 전월)의 🚫 미매수 기록 — 최초 포착 시각 순."""
    out = []
    for m in ([month] if month else _months()):
        doc = _read_month(m)
        gone = _deleted_set(doc)
        for rec in doc.get("missed") or []:
            if not isinstance(rec, dict):
                continue
            if gone and _del_key("missed", str(rec.get("id") or "")) in gone:
                continue                          # 🗑️ 지운 미매수 기록은 읽지 않는다
            if mode and rec.get("mode") != mode:
                continue
            out.append(rec)
    out.sort(key=lambda r: (str(r.get("at") or ""), str(r.get("code") or "")))
    return out


# ==================================================== 청산 완료 판정 (화면·점수판 공통)
#  🐞 2026-12-15 실서버: 14:49:29 한진칼 **긴급 전량 청산** 뒤 `📅 매매 복기` 달력 상단은
#  `진입 · 청산 1 · 보유 0` 으로 바뀌었는데, 아래 `🏆 조건별 체크 점수판` 은 `진입 1 · 보유 1 ·
#  청산 0` 으로 남았다. 화면이 점수판을 다시 받지 않은 것(캐시)이 1차 원인이었고, 여기에 더해
#  `status` 가 `open` 으로 어긋나 저장된 기록(옛 백필은 매수 로그에 수량이 없어 `qty_in=0` 이라
#  영원히 `open`)이 있으면 **어떤 화면도 청산을 못 본다.** 그래서 읽는 쪽에서도 청산 이벤트
#  수량으로 다시 판정한다 — 전량 팔렸으면 곧 청산이다.
def _sold_qty(exits=None):
    """청산 이벤트 수량 합계 — 부분 체결이면 다 팔릴 때까지 `open` 이다."""
    return sum(int(e.get("qty") or 0) for e in (exits or []) if isinstance(e, dict))


def _exit_closed(entry, exits):
    """이벤트 수량 합계로 본 '전량 청산' 여부(수량이 비어 있던 옛 기록은 한 번이라도 팔렸으면 끝)."""
    sold = _sold_qty(exits)
    if sold <= 0:
        return False
    qty_in = int((entry or {}).get("qty") or 0)
    return True if qty_in <= 0 else sold >= qty_in


def _is_closed(rec):
    """기록 하나가 **청산 완료**인가 — 저장된 `status` 보다 청산 이벤트를 우선한다.

    ① 청산 이벤트(`exits`) 수량 합계가 매수 수량 이상 → 청산
    ② 이벤트 목록이 없는 옛 기록은 집계 `exit.qty`(누적 매도 수량)로 판단
    ③ 둘 다 없으면 저장된 `status` 를 따른다
    """
    if not isinstance(rec, dict):
        return False
    if not (rec.get("exit") or rec.get("exits")):
        return False
    if _exit_closed(rec.get("entry"), rec.get("exits")):
        return True
    if not (rec.get("exits") or []):
        qty_in = int((rec.get("entry") or {}).get("qty") or 0)
        sold = int((rec.get("exit") or {}).get("qty") or 0)
        if sold > 0 and (qty_in <= 0 or sold >= qty_in):
            return True
    return str(rec.get("status") or "") == "closed"


# =============================================================== 종목 메타 정보
def _meta_of(code):
    code = str(code or "")
    info = {}
    if _meta_fn is not None:
        try:
            info = _meta_fn(code) or {}
        except Exception:                      # noqa: BLE001 — 기록이 매매를 막지 않는다
            info = {}
    return {"name": str(info.get("name") or ""),
            "market": str(info.get("market") or ""),
            "sector": str(info.get("sector") or "")}


def _theme_of(name, sector=""):
    """테마 — `leaders.theme_of`(THEME_STOCKS 사전 + 이름 힌트 + 업종) 재사용, 없으면 `기타/단독`."""
    try:
        import leaders                          # noqa: PLC0415 — 순환 import 를 피한다
        t = leaders.theme_of(name, sector)
        return "기타/단독" if (not t or t == "기타") else t
    except Exception:                          # noqa: BLE001
        return "기타/단독"


def _filters_of(j, s):
    """필터 통과 스냅샷 — `{키: {on: 적용 여부, pass: 통과 여부}}`."""
    j = j or {}
    s = s or {}
    team = j.get("team") or {}
    out = {}
    try:
        import engine                            # noqa: PLC0415
        pc_on = bool(engine.pc1_enabled())
    except Exception:                            # noqa: BLE001
        pc_on = bool(s.get("use_pc1"))
    out["pc_upper"] = {"on": pc_on, "pass": pc_on}
    out["day_support"] = {"on": bool(s.get("require_daily_support", True)),
                          "pass": j.get("daily_ok")}
    out["long5_rev"] = {"on": bool(s.get("lower_long5_filter", True)),
                        "pass": j.get("long5_ok")}
    out["team_rev"] = {"on": bool(s.get("use_team_rev", False)),
                       "pass": (bool(team.get("T1")) and bool(team.get("T0"))
                                if team else None)}
    out["sub_team_rev"] = {"on": bool(s.get("use_team_h_rev", False)),
                           "pass": (bool(team.get("H")) if team else None)}
    # 🛡️ 51종 과열 차단 — 진입 때 5분봉 점수(모를 수 있다) · 상한 · 통과 여부
    sc51 = j.get("score51")
    out["score51"] = {"on": bool(s.get("score51_on", True)),
                      "pass": (None if sc51 is None else bool(j.get("score51_ok", True))),
                      "score": sc51, "max": j.get("score51_max")}
    for v in out.values():
        if v.get("pass") is not None:
            v["pass"] = bool(v["pass"])
    return out


# ================================================================== 기록(쓰기)
def record_entry(pos, cand=None, j=None, s=None, size=None, now=None):
    """매수 체결 직후 `status:"open"` 으로 조건 스냅샷을 남긴다(중복은 무시).

    `pos` 는 trader 보유 장부 한 건(`_new_pos` 결과), `j` 는 판정 요약(`trader.judge`),
    `s` 는 자동매매 설정, `size` 는 ⚖️ 차등 사이징 정보(`size555_info`) — pos 에 이미
    dist555·size_mult 가 있으므로 없으면 그 값을 쓴다.
    """
    if not isinstance(pos, dict) or not pos.get("code"):
        return None
    now = now or _now()
    ts = str(pos.get("entry_at") or now.isoformat(timespec="seconds"))
    day = ts[:10] or now.strftime("%Y-%m-%d")
    code = str(pos.get("code"))
    rid = f"{ts}|{code}"
    size = size or {}
    meta = _meta_of(code)
    name = str(pos.get("name") or meta["name"] or code)
    sector = meta["sector"]
    theme = _theme_of(name, sector)
    entry_px = _num(pos.get("entry_price"))
    budget = _num(pos.get("budget"))
    dist = _num(pos.get("dist555"))
    if dist is None:
        dist = _num(size.get("dist555"))
    mult = _num(pos.get("size_mult"))
    if mult is None:
        mult = _num(size.get("mult"))
    # 🛡️ 51종 과열 차단 — 진입 당시 점수는 pos·j 어느 쪽에 있어도 받는다
    sc51 = _num(pos.get("score51"))
    if sc51 is None:
        sc51 = _num((j or {}).get("score51"))
    sc51_max = _num((j or {}).get("score51_max"))
    if sc51_max is None:
        sc51_max = _num(pos.get("score51_max"))
    rec = {
        "id": rid,
        "mode": "live" if str(pos.get("mode") or "") == "live" else "sim",
        "status": "open",
        "source": "trader",
        "code": code,
        "name": name,
        "market": str(pos.get("market") or meta["market"] or "KOSPI"),
        "sector": sector,
        "theme": theme,
        "entry": {
            "at": ts, "day": day,
            "code": code, "name": name,
            "market": str(pos.get("market") or meta["market"] or "KOSPI"),
            "sector": sector, "theme": theme,
            "pair": str(pos.get("pair") or ""),
            "dist555": _r(dist), "dist555_bucket": dist_bucket(dist),
            "size_mult": _r(mult, 3) if mult is not None else None,
            "budget_krw": int(round(budget)) if budget else None,
            "buy_price": _r(entry_px),
            "qty": int(pos.get("qty") or 0),
            "session": session_bucket(ts, pos.get("sess")),
            "rank": _num((cand or {}).get("rank")),
            "rank_bucket": rank_bucket((cand or {}).get("rank")),
            "day_chg_pct": _r(_num((cand or {}).get("chg"))),
            "day_chg_bucket": chg_bucket((cand or {}).get("chg")),
            "filters": _filters_of(j, s),
            "score51": (int(sc51) if sc51 is not None else None),
            "score51_max": (int(sc51_max) if sc51_max is not None else None),
            "domino_cnt": int(pos.get("domino") or 0),
            "exchange": str(pos.get("exchange") or ""),
            "tfs": str(pos.get("tfs") or ""),
        },
        "exit": None,
        "exits": [],
    }
    with _lock:
        doc = _read_month(day[:7])
        if _is_deleted(doc, "trade", rid):
            return None                       # 🗑️ 지운 매매 — 재기록으로 되살리지 않는다
        for r in doc["trades"]:
            if r.get("id") == rid:
                return None
        doc["trades"].append(rec)
        # 같은 종목을 결국 샀다면 그날 그 종목의 '🚫 미매수'는 지운다(달력이 사실과 어긋나지 않게)
        try:
            rows = doc.get("missed") or []
            left = [x for x in rows
                    if not (str(x.get("code")) == code and str(x.get("mode")) == rec["mode"])]
            if len(left) != len(rows):
                doc["missed"] = left
        except Exception:                      # noqa: BLE001 — 기록이 매매를 막지 않는다
            pass
        _write_month(day[:7], doc)
    return rec


def record_exit(pos, qty, price, why, pnl=None, now=None):
    """청산 체결 → 그 매매 기록에 청산 이벤트를 더하고 집계(`exit`)를 다시 계산한다.

    부분 체결이면 이벤트만 쌓이고 `status` 는 `open` 그대로(다음 청산 때 또 쌓인다).
    매수 기록이 없으면(예: 예전 매매) 조용히 넘어간다 — 청산이 매매를 막지 않는다.
    """
    if not isinstance(pos, dict) or not pos.get("code"):
        return None
    now = now or _now()
    ts = str(pos.get("entry_at") or "")
    day = str(pos.get("entry_day") or (ts[:10] if ts else "")) or now.strftime("%Y-%m-%d")
    rid = f"{ts}|{str(pos.get('code'))}"
    ex_ts = now.isoformat(timespec="seconds")
    with _lock:
        doc = _read_month(day[:7])
        rec = None
        for r in doc["trades"]:
            if r.get("id") == rid:
                rec = r
                break
        if rec is None:
            return None
        entry = rec.get("entry") or {}
        epx = _num(entry.get("buy_price"))
        q = int(qty or 0)
        px = _num(price)
        pnl_pct = (round((px / epx - 1.0) * 100.0, 2)
                   if (px and epx) else None)
        if pnl_pct is None:
            pnl_pct = _num(pos.get("ret_pct"))
        hold = None
        d_in, d_out = _parse_ts(entry.get("at")), _parse_ts(ex_ts)
        if d_in and d_out:
            hold = max(0, int(round((d_out - d_in).total_seconds() / 60.0)))
        ev = {
            "at": ex_ts, "day": ex_ts[:10], "qty": q, "price": _r(px),
            "reason": str(why or "")[:120], "reason_key": reason_key(why),
            "pnl_pct": _r(pnl_pct), "pnl_krw": (int(pnl) if pnl is not None
                                                else (int(round((px - epx) * q)) if (px and epx) else None)),
            "hold_min": hold,
            "hold_bucket": hold_bucket(hold, entry.get("day"), ex_ts[:10]),
            "mfe_pct": _r(_num(pos.get("peak_pct"))),
            "mae_pct": _r(_num(pos.get("trough_pct"))),
        }
        exits = rec.get("exits") or []
        if any(e.get("at") == ex_ts for e in exits):        # 같은 청산 이벤트 중복 방지
            return rec
        exits.append(ev)
        rec["exits"] = exits
        sold = sum(int(e.get("qty") or 0) for e in exits)
        qty_in = int(entry.get("qty") or 0)
        pcts = [(e.get("pnl_pct"), int(e.get("qty") or 0)) for e in exits
                if e.get("pnl_pct") is not None and int(e.get("qty") or 0) > 0]
        wsum = sum(int(q2) for _p, q2 in pcts)
        avg_pct = (round(sum(float(p) * q2 for p, q2 in pcts) / wsum, 2) if wsum else None)
        rec["exit"] = {
            "at": ex_ts, "day": ex_ts[:10],
            "price": _r(px), "qty": sold,
            "reason": ev["reason"], "reason_key": ev["reason_key"],
            "pnl_pct": avg_pct, "pnl_krw": sum(int(e.get("pnl_krw") or 0) for e in exits),
            "hold_min": hold, "hold_bucket": ev["hold_bucket"],
            "mfe_pct": max([e["mfe_pct"] for e in exits if e.get("mfe_pct") is not None] or [None]),
            "mae_pct": min([e["mae_pct"] for e in exits if e.get("mae_pct") is not None] or [None]),
            "partial": bool(qty_in and sold < qty_in),
            "exit_dist555": None,            # 청산 시점 555 거리 — 봉이 없으면 비운다(복기 참고용)
            "exit_team_rev": None,
        }
        rec["status"] = "closed" if _exit_closed(entry, exits) else "open"
        _write_month(day[:7], doc)
        return rec


# ============================================== 🚫 포착 후 미매수 (missed)
#  `ultra`(⚡ 안전픽) 판정을 통과했는데 실제 매수로 이어지지 못한 종목을 사유와 함께 남긴다.
#  가격·짝·555 깊이까지 같이 적어 두어 "왜 못 샀고 그 뒤 어떻게 움직였는지"를 복기할 수 있게 한다.
#  실시간 틱은 같은 종목을 수 초마다 다시 판정하므로 `(날짜·모드·종목·사유)` 로 접고
#  `count`·`last_at` 만 갱신한다(파일·달력 상세가 도배되지 않게).
def record_missed(mode, code, reason, cand=None, j=None, price=None, size=None,
                  sig=None, detail="", at=None, src="", bump=True):
    """⚡ 안전픽 통과 후 **미매수** 1건 — 하루·종목·사유당 1건(반복은 count 로).

    `bump=False` 는 백필용 — 이미 있으면 세지 않고 빈 칸만 채운다.
    무슨 일이 있어도 예외를 밖으로 던지지 않는다(기록이 매매를 절대 막지 않게).
    """
    try:
        import time                                   # noqa: PLC0415
        code = str(code or "")
        reason = str(reason or "")
        if not code or not reason or reason in MISS_SKIP:
            return None
        wall = time.time()
        stamp = at if isinstance(at, dt.datetime) else (_parse_ts(at) if at else _now())
        stamp = stamp or _now()
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=KST)
        ts = stamp.isoformat(timespec="seconds")
        day = ts[:10]
        m = "live" if str(mode or "").lower() in ("live", "실전") else "sim"
        cand = cand or {}
        size = size or {}
        sig = sig or {}
        j = j or {}
        meta = _meta_of(code)
        name = str(cand.get("name") or meta["name"] or code)
        market = str(cand.get("market") or meta["market"] or "")
        px = _num(price if price is not None else cand.get("price"))
        dist = _num(size.get("dist555"))
        mult = _num(size.get("mult"))
        pair = str(sig.get("pair") or _first_pair(j))
        tfs = str(j.get("tfs_str") or "")
        det = str(detail or "")[:160]
        rid = f"{day}|{m}|{code}|{reason}"
        key = (day, m, code, reason)
        gap = float(MISS_GAP_S or 0)
        with _lock:
            mem = _miss_mem.get(key)
            if mem and gap > 0 and abs(wall - float(mem.get("written") or 0.0)) < gap:
                # 아직 쓸 때가 아니다 — 메모리에만 쌓아 두고 다음에 반영한다
                mem["n"] = int(mem.get("n") or 0) + (1 if bump else 0)
                mem["last_at"] = ts
                if det:
                    mem["detail"] = det
                if px is not None:
                    mem["price_last"] = _r(px)
                _miss_mem[key] = mem
                return None
            doc = _read_month(day[:7])
            if _is_deleted(doc, "missed", rid):
                return None               # 🗑️ 지운 미매수 기록 — 반복 기록·백필로 되살리지 않는다
            rows = doc.get("missed")
            if not isinstance(rows, list):
                rows = doc["missed"] = []
            hit = None
            for r in rows:
                if str(r.get("id")) == rid:
                    hit = r
                    break
            count = (int((mem or {}).get("n") or 0) + 1) if bump else 1
            if hit is None:
                hit = {"id": rid, "day": day, "mode": m,
                       "code": code, "name": name, "market": market,
                       "reason": reason, "label": miss_label(reason),
                       "text": miss_text(reason), "detail": det,
                       "pair": pair, "tfs": tfs,
                       "dist555": _r(dist), "size_mult": (_r(mult, 3) if mult is not None else None),
                       "price": _r(px), "price_last": _r(px),
                       "at": ts, "last_at": ts, "count": count, "src": str(src or "")}
                rows.append(hit)
            else:
                changed = False
                if bump:
                    hit["count"] = int(hit.get("count") or 1) + count
                    hit["last_at"] = ts
                    hit["price_last"] = _r(px)
                    changed = True
                for k2, v2 in (("name", name), ("market", market),
                               ("pair", pair), ("tfs", tfs)):
                    if v2 and not hit.get(k2):
                        hit[k2] = v2
                        changed = True
                if dist is not None and hit.get("dist555") is None:
                    hit["dist555"] = _r(dist)
                    changed = True
                if det and not hit.get("detail"):
                    hit["detail"] = det
                    changed = True
                if not changed:
                    _miss_mem[key] = {"n": 0, "written": wall}
                    return hit
            rows.sort(key=lambda r: (str(r.get("at") or ""), str(r.get("code") or "")))
            _write_month(day[:7], doc)
            _miss_mem[key] = {"n": 0, "written": wall, "last_at": ts}
            if len(_miss_mem) > 4000:              # 메모리 상한 — 오래된 키는 버린다
                cut = wall - 3600.0
                for k2, v2 in list(_miss_mem.items()):
                    if str(k2[0]) != day and float(v2.get("written") or 0.0) < cut:
                        _miss_mem.pop(k2, None)
            return hit
    except Exception as e:                         # noqa: BLE001
        print(f"[journal] 미매수 기록 실패: {str(e)[:120]}", flush=True)
        return None


def _first_pair(j):
    """판정 요약(`judge`)에서 신호 짝 하나 — `tfs` 목록의 첫 항목."""
    try:
        tfs = (j or {}).get("tfs") or []
        return str(tfs[0]) if tfs else ""
    except Exception:                              # noqa: BLE001
        return ""


def missed_of_day(day, mode="live"):
    """그날의 🚫 미매수 목록 — 달력 상세·점검용."""
    day = str(day or "")[:10]
    mode = "sim" if str(mode or "").lower() in ("sim", "paper", "가상") else "live"
    return [r for r in _all_missed(mode=mode, month=day[:7]) if str(r.get("day")) == day]


# ================================================== trader 장부 → 복기 보정(백필)
def _best_record_index(doc, code, ts):
    """같은 매수를 찾는다 — ① 초 단위(분까지) ② 같은 날 · 같은 코드.

    매수 로그의 시각(`t`)은 기록 시점 벽시계, 장부의 `entry_at` 은 체결 시각이라
    몇 초 어긋날 수 있다. 한 종목은 하루에 한 번만 사므로 ②까지 보면 겹치지 않는다.
    """
    code = str(code or "")
    key = str(ts or "")
    trades = doc.get("trades") or []
    for i, r in enumerate(trades):
        e = r.get("entry") or {}
        if (str(e.get("at") or "")[:16], str(r.get("code"))) == (key[:16], code):
            return i
    day = key[:10]
    if day:
        for i, r in enumerate(trades):
            e = r.get("entry") or {}
            if str(r.get("code")) == code and str(e.get("day") or e.get("at") or "")[:10] == day:
                return i
    return -1


def _from_log(buy, sell, meta, theme):
    """trader 매수·청산 로그 → 복기 기록(초기 백필용 — 필터 스냅샷은 비어 있다)."""
    day = str(buy.get("day") or "")
    ts = f"{day}T{buy.get('t') or '00:00:00'}"
    code = str(buy.get("code") or "")
    name = str(buy.get("name") or meta.get("name") or code)
    chg = _num(buy.get("chg"))
    dist = _num(buy.get("dist555"))
    mult = _num(buy.get("size_mult"))
    rec = {
        "id": f"{ts}|{code}", "mode": "live" if str(buy.get("mode")) == "live" else "sim",
        "status": "open", "source": "backfill", "code": code, "name": name,
        "market": meta.get("market") or "KOSPI", "sector": meta.get("sector") or "",
        "theme": theme,
        "entry": {
            "at": ts, "day": day, "code": code, "name": name,
            "market": meta.get("market") or "KOSPI", "sector": meta.get("sector") or "",
            "theme": theme,
            "pair": str(buy.get("pair") or ""),
            "dist555": _r(dist), "dist555_bucket": dist_bucket(dist),
            "size_mult": _r(mult, 3) if mult is not None else None,
            "budget_krw": int(_num(buy.get("budget")) or 0) or None,
            "buy_price": _r(_num(buy.get("price"))), "qty": int(buy.get("qty") or 0),
            "session": session_bucket(ts), "rank": None, "rank_bucket": "",
            "day_chg_pct": _r(chg), "day_chg_bucket": chg_bucket(chg),
            "filters": {}, "domino_cnt": 0,
            "exchange": str(buy.get("exchange") or ""), "tfs": str(buy.get("tfs") or ""),
        },
        "exit": None, "exits": [],
    }
    return rec


def sync_from_trader(force=False):
    """오늘 trader 장부(보유·로그)와 복기 장부를 맞춘다 — 중복 없이, 실패해도 조용히.

    ① 로그의 매수 중 복기에 없는 것 → `source:"backfill"` 로 추가(오늘 하루)
    ② 로그의 청산 중 아직 안 들어간 것 → 그 매매에 청산 이벤트로 추가
    ③ 지금 보유 중인데 매수 로그가 지워진 것 → `open` 으로 추가
    """
    global _last_sync
    import time                                     # noqa: PLC0415
    if not force and (time.time() - _last_sync) < SYNC_GAP_S:
        return {"ok": True, "skipped": True}
    _last_sync = time.time()
    try:
        import trader                                 # noqa: PLC0415 — 순환 import 방지
        st = trader._state()
    except Exception:                                 # noqa: BLE001
        return {"ok": False, "error": "trader 상태를 못 읽었어요"}
    logs = [e for e in (st.get("log") or []) if isinstance(e, dict)]
    today = _now().strftime("%Y-%m-%d")
    added = updated = 0
    with _lock:
        # 월별 파일은 이 번 한 번만 읽고, 바뀔 때만 표시해 두었다가 끝에 한 번 저장한다
        docs = {}

        def _doc(month):
            if month not in docs:
                docs[month] = _read_month(month)
            return docs[month]

        def _touch(month, doc):
            docs[month] = doc
            docs[month]["_dirty"] = True

        buys = {}                                     # code -> [매수 로그 …] (청산 대기)
        misses = []                                   # (로그, 사유) — 오늘 포착 후 미매수 백필
        for e in logs:
            side = str(e.get("side") or "")
            code = str(e.get("code") or "")
            if side in ("skip", "error", "unfilled"):
                why_r = _miss_reason_from_log(e)
                if why_r and code and str(e.get("day") or "") == today:
                    misses.append((e, why_r))
                continue
            if not code or side not in ("buy", "sell"):
                continue
            day = str(e.get("day") or "")
            if not day or day > today:
                continue
            month = day[:7]
            doc = _doc(month)
            if side == "buy":
                ts = f"{day}T{e.get('t') or '00:00:00'}"
                meta = _meta_of(code)
                name = str(e.get("name") or meta.get("name") or code)
                if _best_record_index(doc, code, ts) < 0:
                    if _is_deleted(doc, "trade", f"{ts}|{code}"):
                        buys.setdefault(code, []).append(e)   # 🗑️ 지운 매매 — 백필하지 않는다
                        continue
                    rec = _from_log(e, None, meta, _theme_of(name, meta.get("sector") or ""))
                    doc["trades"].append(rec)
                    _touch(month, doc)
                    added += 1
                buys.setdefault(code, []).append(e)
                continue
            # sell — 같은 종목의 가장 오래된 미청산 매수와 짝짓는다
            q = buys.get(code) or []
            buy = q.pop(0) if q else None
            if buy is None:
                continue
            ts = f"{str(buy.get('day'))[:10]}T{buy.get('t') or '00:00:00'}"
            ex_ts = f"{day}T{e.get('t') or '00:00:00'}"
            bmonth = str(buy.get("day"))[:7]
            doc = _doc(bmonth)
            idx = _best_record_index(doc, code, ts)
            if idx < 0:
                continue
            rec = doc["trades"][idx]
            if rec.get("status") == "closed":
                continue                      # 이미 끝난 매매 — 같은 매도를 두 번 세지 않는다
            if _same_exit(rec.get("exits") or [], ex_ts, e.get("qty"), e.get("price")):
                continue
            _apply_log_exit(doc["trades"][idx], e, buy, ex_ts)
            _touch(bmonth, doc)
            updated += 1
        # ③ 지금 보유 — 매수 로그가 지워졌어도 기록은 남긴다
        for p in st.get("positions") or []:
            code = str(p.get("code") or "")
            if not code:
                continue
            ts = str(p.get("entry_at") or "")
            if not ts:
                continue
            day = ts[:10]
            doc = _doc(day[:7])
            if _best_record_index(doc, code, ts) >= 0:
                continue
            if _is_deleted(doc, "trade", f"{ts}|{code}"):
                continue                      # 🗑️ 지운 매매 — 보유 장부 백필도 막는다
            meta = _meta_of(code)
            fake_buy = {"day": day, "t": ts[11:19], "code": code,
                        "name": p.get("name"), "qty": p.get("qty"),
                        "price": p.get("entry_price"), "mode": p.get("mode"),
                        "pair": p.get("pair"), "dist555": p.get("dist555"),
                        "size_mult": p.get("size_mult"), "budget": p.get("budget"),
                        "chg": None, "exchange": p.get("exchange"), "tfs": p.get("tfs")}
            name = str(p.get("name") or meta.get("name") or code)
            doc["trades"].append(_from_log(fake_buy, None, meta,
                                           _theme_of(name, meta.get("sector") or "")))
            doc["trades"][-1]["entry"]["session"] = session_bucket(ts, p.get("sess"))
            doc["trades"][-1]["entry"]["domino_cnt"] = int(p.get("domino") or 0)
            _touch(day[:7], doc)
            added += 1
        for m, doc in docs.items():
            if doc.pop("_dirty", False):
                _write_month(m, doc)
        # ④ 오늘 로그의 skip·error·unfilled 중 **포착 후 미매수**도 채운다(이미 있으면 세지 않는다)
        for e, reason in misses:
            record_missed(e.get("mode") or "paper", e.get("code"), reason,
                          cand={"name": e.get("name"), "market": e.get("market")},
                          price=e.get("price"), detail=str(e.get("why") or ""),
                          at=f"{e.get('day')}T{e.get('t') or '00:00:00'}",
                          src="backfill", bump=False)
    return {"ok": True, "added": added, "updated": updated, "missed": len(misses)}


def _miss_reason_from_log(e):
    """trader 로그 한 건(skip·error·unfilled) → 미매수 사유 코드(모르면 "").

    trader 가 이미 남기는 로그 문구를 그대로 읽어 **오늘 것을 백필**한다 —
    새 기록이 없던 시점의 로그도 달력에 살리기 위해서다.
    """
    why = str((e or {}).get("why") or "")
    side = str((e or {}).get("side") or "")
    if not why:
        return ""
    if side == "unfilled" or "미체결" in why:
        return "unfilled"
    if "1주 값" in why or "1주 가격" in why:
        return "unit_over_cap"
    if "NXT 미상장" in why:
        return "nxt_unlisted"
    if "예수금" in why and "부족" in why:
        return "live_no_cash" if str((e or {}).get("mode")) == "live" else "paper_no_cash"
    if "매수 주문" in why and ("실패" in why or "오류" in why):
        return "order_error"
    if "현재가" in why:
        return "price_missing"
    return ""


def _same_exit(exits, ex_ts, qty, price):
    """같은 청산을 이미 기록했나 — 시각(초)·같은 날 같은 수량·가격 둘 다 본다.

    기록 시각과 체결 시각이 1초 어긋나는 경우가 있어(로그 `t` 는 벽시계) 둘을 같이 본다.
    """
    q = int(qty or 0)
    px = _r(_num(price))
    for e in exits:
        if e.get("at") == ex_ts:
            return True
        if (str(e.get("day") or "") == str(ex_ts or "")[:10]
                and int(e.get("qty") or 0) == q and _r(e.get("price")) == px):
            return True
    return False


def _apply_log_exit(rec, sell, buy, ex_ts):
    """로그 한 건(청산)으로 기록을 갱신한다 — 화면·점수판과 같은 집계 규칙."""
    entry = rec.get("entry") or {}
    epx = _num(entry.get("buy_price"))
    px = _num(sell.get("price"))
    q = int(sell.get("qty") or 0)
    pnl = _num(sell.get("pnl"))
    pnl_pct = _num(sell.get("ret"))
    if pnl_pct is None and px and epx:
        pnl_pct = round((px / epx - 1.0) * 100.0, 2)
    d_in, d_out = _parse_ts(entry.get("at")), _parse_ts(ex_ts)
    hold = (max(0, int(round((d_out - d_in).total_seconds() / 60.0)))
            if (d_in and d_out) else None)
    prev = rec.get("exits") or []
    if _same_exit(prev, ex_ts, q, px):
        return rec
    prev.append({
        "at": ex_ts, "day": ex_ts[:10], "qty": q, "price": _r(px),
        "reason": str(sell.get("why") or "")[:120],
        "reason_key": reason_key(sell.get("why")),
        "pnl_pct": _r(pnl_pct),
        "pnl_krw": int(pnl) if pnl is not None else None,
        "hold_min": hold,
        "hold_bucket": hold_bucket(hold, entry.get("day"), ex_ts[:10]),
        "mfe_pct": None, "mae_pct": None,
    })
    rec["exits"] = prev
    sold = sum(int(e.get("qty") or 0) for e in prev)
    qty_in = int(entry.get("qty") or 0)
    pcts = [(e.get("pnl_pct"), int(e.get("qty") or 0)) for e in prev
            if e.get("pnl_pct") is not None and int(e.get("qty") or 0) > 0]
    wsum = sum(q2 for _p, q2 in pcts)
    last = prev[-1]
    rec["exit"] = {
        "at": last["at"], "day": last["day"], "price": last["price"], "qty": sold,
        "reason": last["reason"], "reason_key": last["reason_key"],
        "pnl_pct": (round(sum(float(p) * q2 for p, q2 in pcts) / wsum, 2) if wsum else None),
        "pnl_krw": sum(int(e.get("pnl_krw") or 0) for e in prev),
        "hold_min": last["hold_min"], "hold_bucket": last["hold_bucket"],
        "mfe_pct": None, "mae_pct": None,
        "partial": bool(qty_in and sold < qty_in),
        "exit_dist555": None, "exit_team_rev": None,
    }
    rec["status"] = "closed" if _exit_closed(entry, prev) else "open"


# ==================================== 📈 청산 후 D+0~D+3 추적 + 🚀 3일 내 +20% 급등
#  `leaders.py` 의 D+1~D+3 후속 추적과 같은 방식이다 — **이미 장이 끝난 날만** 일봉으로
#  한 번 채우고, D+3 까지 다 차면 `done: true` 로 잠가 그 뒤로는 조회하지 않는다
#  (512MB 서버·야후 유량 보호). 장중 실시간 조회는 하지 않는다.
#
#  기준 가격은 **두 가지를 함께** 남긴다(이게 핵심):
#    · 청산가 대비 — `close_pct` · `high_pct`  … +7% 익절 뒤 얼마나 더 갔나
#    · 매수가 대비 — `vs_buy_close_pct` · `vs_buy_high_pct` … "3일 안에 매수가 +20% 를 넘었나"
#  `max_3d_pct` 는 청산 전 MFE(보유 중 최고)와 청산 후 D+0~D+3 고가를 통틀어 **매수 후
#  3거래일 안에 달성한 최고 수익률**이고, `surge20` 은 그게 +20% 이상인지다.
FU_OFFSETS = (0, 1, 2, 3)             # D+0(청산일) ~ D+3
FU_SURGE_PCT = 20.0                   # 🚀 3일 내 +20% 급등 기준
FU_CLOSE_HHMM = 15 * 60 + 40          # 이 시각이 지나야 그날 장이 끝난 것으로 본다
FU_MAX_TRIES = 5                      # 하루에 '진전 없는' 재시도 상한
FU_STALE_MIN = 20                     # 같은 매매를 다시 채우기까지 쉬는 시간(분)
FU_GIVEUP_DAYS = 10                   # 이만큼 지나도 안 채워지면 포기(거래정지·상폐)
FU_KICK_MIN = 10                      # 조회 API 로 뒤에서 채우는 주기(분)
FU_BUDGET_S = 6.0                     # 한 번에 일봉 조회에 쓰는 시간(초)
FU_MONTHS = 2                         # 훑는 달 수(이번 달 + 지난 달)
FU_RNG = "3mo"                        # 일봉 조회 범위(고가·종가 몇 개만 쓴다)

_fu_lock = threading.Lock()           # 후속 등락률 채우는 작업(동시 중복 방지)
_fu_kick = {"ts": 0.0}
_daily_fetcher = None                 # 테스트가 가짜 일봉을 넣는다


def set_daily_fetcher(fn):
    """일봉 조회를 바꿔 끼운다(테스트용) — `fn(code, market) -> {YYYY-MM-DD: {h,c}|종가}`."""
    global _daily_fetcher
    _daily_fetcher = fn


def _bar_of(v):
    """일봉 한 칸 → `{h: 고가, c: 종가}` — 숫자(종가)만 주는 fetcher 도 받는다."""
    if isinstance(v, dict):
        c = _num(v.get("c"))
        if c is None:
            c = _num(v.get("close"))
        h = _num(v.get("h"))
        if h is None:
            h = _num(v.get("high"))
        return {"h": (h if h is not None else c), "c": c}
    c = _num(v)
    return {"h": c, "c": c} if c is not None else {}


def _daily_bars(code, market):
    """종목 하나의 `{YYYY-MM-DD: {h, c}}` — 실패하면 빈 dict(예외를 올리지 않는다).

    시장 구분이 비어 있으면 코스피 → 코스닥 순서로 접미사를 바꿔 한 번 더 본다.
    """
    fn = _daily_fetcher
    if fn is not None:
        try:
            return fn(code, market) or {}
        except Exception:                      # noqa: BLE001 — 조회 실패는 그날만 비운다
            return {}
    import engine                              # noqa: PLC0415 — 기동 시간·순환 import 회피
    mkt = str(market or "").upper()
    order = (["KOSDAQ"] if mkt == "KOSDAQ" else
             (["KOSPI"] if mkt == "KOSPI" else ["KOSPI", "KOSDAQ"]))
    for mk in order:
        try:
            bars = engine.fetch_bars(engine.yahoo_symbol(code, mk), "1d", FU_RNG,
                                     timeout=3.2, max_attempts=1)
        except Exception:                      # noqa: BLE001
            continue
        out = {}
        for b in bars or []:
            try:
                day = dt.datetime.fromtimestamp(int(b["t"]), KST).strftime("%Y-%m-%d")
            except Exception:                  # noqa: BLE001
                continue
            bb = _bar_of(b)
            if bb.get("c"):
                out[day] = bb
        if out:
            return out
    return {}


def _fu_blank():
    return {"days": [], "max_3d_pct": None, "max_3d_at": "", "surge20": False, "done": False}


def followup_of(rec):
    """기록 하나의 청산 후 추적을 **항상 같은 모양**으로 돌려준다(화면·API 공통)."""
    rec = rec or {}
    fu = rec.get("followup")
    if not isinstance(fu, dict):
        fu = {}
    days = [d for d in (fu.get("days") or []) if isinstance(d, dict)]
    days.sort(key=lambda d: int(_num(d.get("offset")) or 0))
    return {"days": days,
            "max_3d_pct": _num(fu.get("max_3d_pct")),
            "max_3d_at": str(fu.get("max_3d_at") or ""),
            "surge20": bool(fu.get("surge20")),
            "done": bool(fu.get("done")),
            "base_day": str(((rec.get("exit") or {}).get("day")) or "")[:10]}


def _fu_surge(rec):
    """이 매매가 🚀 3일 내 +20% 급등이었나(`surge20`)."""
    fu = (rec or {}).get("followup")
    return bool(fu.get("surge20")) if isinstance(fu, dict) else False


def _fu_ready(day, now=None):
    """그날 일봉이 확정됐나 — 과거 날짜이거나, 오늘이면 장 마감(15:40) 뒤."""
    day = str(day or "")[:10]
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
        return False
    now = now or _now()
    today = now.strftime("%Y-%m-%d")
    if day < today:
        return True
    if day > today:
        return False
    return (now.hour * 60 + now.minute) >= FU_CLOSE_HHMM


def _fu_needs(rec, today=None, now=None, force=False):
    """이 매매는 아직 채울 게 있나 — `done` 이면 영원히 건너뛴다(서버 부하 0)."""
    if not isinstance(rec, dict) or rec.get("status") != "closed":
        return False
    x = rec.get("exit") or {}
    if not x:
        return False
    fu = rec.get("followup") if isinstance(rec.get("followup"), dict) else {}
    if fu.get("done"):
        return False
    base = str(x.get("day") or "")[:10]
    if not _fu_ready(base, now):
        return False
    now = now or _now()
    today = today or now.strftime("%Y-%m-%d")
    if base > today:
        return False
    if not force:
        if rec.get("fu_try") == today and int(rec.get("fu_n") or 0) >= FU_MAX_TRIES:
            return False
        if not _fu_stale(rec):
            return False
    return True


def _fu_stale(rec, force=False):
    """같은 매매를 너무 자주 다시 채우지 않는다(기본 20분)."""
    if force:
        return True
    at = str((rec or {}).get("fu_at") or "")
    if not at:
        return True
    try:
        t = dt.datetime.strptime(at, "%Y-%m-%d %H:%M").replace(tzinfo=KST)
    except ValueError:
        return True
    return (time.time() - t.timestamp()) >= FU_STALE_MIN * 60


def _fu_apply(rec, bars, today=None, now=None):
    """메모리의 기록 하나에 일봉을 반영한다(네트워크 없음) — 새로 채운 칸 수를 돌려준다."""
    today = today or (now or _now()).strftime("%Y-%m-%d")
    e = rec.get("entry") or {}
    x = rec.get("exit") or {}
    base = str(x.get("day") or "")[:10]
    buy = _num(e.get("buy_price"))
    exit_px = _num(x.get("price"))
    if exit_px is None:
        exit_px = buy
    fu = rec.get("followup")
    if not isinstance(fu, dict):
        fu = dict(_fu_blank())
    old = {int(_num(d.get("offset")) or 0): d for d in (fu.get("days") or [])
           if isinstance(d, dict)}
    gained = 0
    series = sorted(k for k, v in (bars or {}).items() if _bar_of(v).get("c"))
    if base and exit_px and base in series:
        idx = series.index(base)
        for off in FU_OFFSETS:
            j = idx + off
            if j >= len(series):
                break
            bb = _bar_of(bars.get(series[j]))
            hi, cl = bb.get("h"), bb.get("c")
            if cl is None:
                continue
            row = {"offset": off, "day": series[j],
                   "high_pct": _r((hi / exit_px - 1.0) * 100.0) if hi else None,
                   "close_pct": _r((cl / exit_px - 1.0) * 100.0),
                   "vs_buy_high_pct": _r((hi / buy - 1.0) * 100.0) if (hi and buy) else None,
                   "vs_buy_close_pct": _r((cl / buy - 1.0) * 100.0) if buy else None}
            if old.get(off) != row:
                gained += 1
            old[off] = row
    fu["days"] = [old[o] for o in sorted(old)]
    # ── 매수 후 3거래일 내 최고 수익률: 청산 전 MFE + 청산 후 D+0~D+3 고가
    best = None
    best_at = ""
    mfe = _num(x.get("mfe_pct"))
    if mfe is None:
        mfe = max([_num(ev.get("mfe_pct")) for ev in (rec.get("exits") or [])
                   if _num(ev.get("mfe_pct")) is not None] or [None])
    if mfe is not None:
        best, best_at = float(mfe), "보유중"
    for d in fu["days"]:
        v = _num(d.get("vs_buy_high_pct"))
        if v is not None and (best is None or v > best):
            best, best_at = float(v), f"D+{int(d.get('offset') or 0)}"
    fu["max_3d_pct"] = _r(best)
    fu["max_3d_at"] = best_at
    fu["surge20"] = bool(best is not None and best >= FU_SURGE_PCT)
    filled_all = all(any(int(_num(d.get("offset")) or 0) == o for d in fu["days"])
                     for o in FU_OFFSETS)
    age = FU_GIVEUP_DAYS + 1
    try:
        age = (dt.date.fromisoformat(today) - dt.date.fromisoformat(base)).days
    except (TypeError, ValueError):
        pass
    fu["done"] = bool(filled_all or age >= FU_GIVEUP_DAYS)
    rec["followup"] = fu
    return gained


def fill_followups(budget_s=FU_BUDGET_S, force=False, today=None, now=None, months=None):
    """청산이 끝난 매매의 D+0~D+3 을 일봉으로 채워 월 파일에 **원자 저장**한다.

    네트워크는 락 밖에서(고가·종가를 먼저 모으고) 하고, 파일 쓰기만 락 안에서 짧게 한다.
    실패해도 예외를 올리지 않고 그때까지 채운 것만 저장한다(화면은 기존 데이터 그대로).
    """
    today = today or _now().strftime("%Y-%m-%d")
    now = now or _now()
    if not _fu_lock.acquire(timeout=1.0):
        return {"ok": False, "busy": True, "rows": 0, "codes": 0}
    try:
        ms = months
        if not ms:
            y, m = int(today[:4]), int(today[5:7])
            ms = ["%04d-%02d" % (y, m)]
            for _i in range(1, max(1, int(FU_MONTHS))):
                y, m = (y - 1, 12) if m == 1 else (y, m - 1)
                ms.append("%04d-%02d" % (y, m))
        targets = []                       # (month, id, code, market)
        for month in ms:
            if not re.fullmatch(r"\d{4}-\d{2}", str(month or "")):
                continue
            for rec in _read_month(month).get("trades") or []:
                if not _fu_needs(rec, today=today, now=now, force=force):
                    continue
                e = rec.get("entry") or {}
                targets.append((month, str(rec.get("id") or ""),
                                str(e.get("code") or rec.get("code") or ""),
                                str(rec.get("market") or e.get("market") or "")))
        if not targets:
            return {"ok": True, "rows": 0, "codes": 0}
        keys = []
        seen = set()
        for _m, _i, code, mkt in targets:
            k = (code, mkt)
            if code and k not in seen:
                seen.add(k)
                keys.append(k)
        deadline = time.time() + max(2.0, float(budget_s))
        bars = {}
        for code, mkt in keys:             # 한 종목씩 — 실패는 그 종목만 비운다
            if time.time() > deadline:
                break
            try:
                bars[(code, mkt)] = _daily_bars(code, mkt)
            except Exception:              # noqa: BLE001
                bars[(code, mkt)] = {}
        filled = 0
        docs = {}
        dirty = set()
        with _lock:
            for month, rid, code, mkt in targets:
                if month not in docs:
                    docs[month] = _read_month(month)
                doc = docs[month]
                rec = None
                for r in doc.get("trades") or []:
                    if str(r.get("id")) == rid:
                        rec = r
                        break
                if rec is None or not _fu_needs(rec, today=today, now=now, force=force):
                    continue
                got = _fu_apply(rec, bars.get((code, mkt)) or {}, today=today, now=now)
                filled += got
                rec["fu_at"] = now.strftime("%Y-%m-%d %H:%M")
                if rec.get("fu_try") != today:
                    rec["fu_try"] = today
                    rec["fu_n"] = 0
                rec["fu_n"] = 0 if got else int(rec.get("fu_n") or 0) + 1
                dirty.add(month)
            for month in dirty:
                _write_month(month, docs[month])
        return {"ok": True, "rows": filled, "codes": len(keys)}
    except Exception as e:                         # noqa: BLE001 — 화면은 기존 데이터로 뜬다
        print(f"[journal] 청산 후 추적 실패: {str(e)[:120]}", flush=True)
        return {"ok": False, "error": f"{type(e).__name__}: {str(e)[:120]}", "rows": 0, "codes": 0}
    finally:
        _fu_lock.release()


def kick_followups(budget_s=FU_BUDGET_S):
    """매매 복기 화면을 열 때 — 미완성 건을 뒤에서 조용히 한 번 채운다(10분에 한 번).

    응답을 기다리게 하지 않으려고 스레드로 띄운다(실패는 로그만).
    """
    now = time.time()
    if _fu_kick["ts"] and now - float(_fu_kick["ts"]) < FU_KICK_MIN * 60:
        return False
    _fu_kick["ts"] = now

    def run():
        try:
            fill_followups(budget_s=budget_s)
            _fu_kick["ts"] = time.time()
        except Exception as e:                     # noqa: BLE001
            print(f"[journal] 청산 후 추적(조회) 실패: {str(e)[:120]}", flush=True)

    threading.Thread(target=run, daemon=True, name="journal-followup").start()
    return True


def fu_pending(months=None, today=None, now=None):
    """아직 채울 게 남은 청산 매매 수 — 화면이 '뒤에서 채우는 중'을 알 수 있게."""
    today = today or _now().strftime("%Y-%m-%d")
    now = now or _now()
    if not months:
        y, m = int(today[:4]), int(today[5:7])
        months = ["%04d-%02d" % (y, m)]
        for _i in range(1, max(1, int(FU_MONTHS))):
            y, m = (y - 1, 12) if m == 1 else (y, m - 1)
            months.append("%04d-%02d" % (y, m))
    n = 0
    for month in months:
        for rec in _read_month(month).get("trades") or []:
            if _fu_needs(rec, today=today, now=now):
                n += 1
    return n


# ================================================================= 읽기(달력)
def _cell_of(rec, mode):
    """달력 칸 계산용 — 그 기록이 매수한 날·청산한 날의 칸에 들어간다."""
    e = rec.get("entry") or {}
    x = rec.get("exit") or {}
    return e.get("day") or "", x.get("day") or ""


def calendar(month=None, mode="live", day=None):
    """월간 달력 — 칸마다 그날 매수 건수 · 익절/손절 · 실현 손익.

    `day` 를 주면 그날 상세(매수·청산 카드)까지 함께 돌려준다.
    """
    mode = "sim" if str(mode or "").lower() in ("sim", "paper", "가상") else "live"
    month = str(month or _now().strftime("%Y-%m"))[:7]
    if not re.fullmatch(r"\d{4}-\d{2}", month):
        return {"ok": False, "error": "month 는 YYYY-MM 형식이에요"}
    try:
        sync_from_trader()
    except Exception:                              # noqa: BLE001 — 화면은 기록만으로도 뜬다
        pass
    recs = _all_records(mode=mode, month=month)
    missed = _all_missed(mode=mode, month=month)
    days = {}
    for rec in recs:
        e = rec.get("entry") or {}
        x = rec.get("exit") or {}
        buy_day = str(e.get("day") or "")
        if buy_day.startswith(month):
            c = days.setdefault(str(buy_day), _blank_cell(buy_day))
            c["buys"] += 1
            if not _is_closed(rec):
                c["open"] += 1
            c.setdefault("names", []).append(str(rec.get("name") or ""))
        if x and str(x.get("day") or "").startswith(month):
            d2 = str(x.get("day"))
            c = days.setdefault(d2, _blank_cell(d2))
            c["sells"] += 1
            pnl = _num(x.get("pnl_pct"))
            if pnl is not None and pnl > 0:
                c["w"] += 1
            elif pnl is not None and pnl < 0:
                c["l"] += 1
            c["pnl_krw"] = int(c["pnl_krw"]) + int(_num(x.get("pnl_krw")) or 0)
            c["pnl_sum"] = round(float(c["pnl_sum"]) + (pnl or 0.0), 2)
            c["pnl_n"] = int(c["pnl_n"]) + (1 if pnl is not None else 0)
    for mrec in missed:                            # 🚫 포착 후 미매수 — 칸에 "미N" 배지
        d3 = str(mrec.get("day") or "")
        if not d3.startswith(month):
            continue
        c = days.setdefault(d3, _blank_cell(d3))
        c["missed_count"] = int(c.get("missed_count") or 0) + 1
    for c in days.values():
        c["names"] = c["names"][:6]
        c["pnl_avg"] = (round(c["pnl_sum"] / c["pnl_n"], 2) if c["pnl_n"] else None)
        c.pop("pnl_sum", None)
        c.pop("pnl_n", None)
    y, m = int(month[:4]), int(month[5:7])
    prev_m = "%04d-%02d" % ((y, m - 1) if m > 1 else (y - 1, 12))
    next_m = "%04d-%02d" % ((y, m + 1) if m < 12 else (y + 1, 1))
    out = {"ok": True, "month": month, "mode": mode, "days": days,
           "prev": prev_m, "next": next_m,
           "today": _now().strftime("%Y-%m-%d"),
           "summary": _summary(recs), "total_open": sum(1 for r in recs if not _is_closed(r)),
           "missed_total": len(missed), "fu_pending": fu_pending()}
    other = "sim" if mode == "live" else "live"
    n_other = len(_all_records(mode=other, month=month))
    out["counts"] = {mode: len(recs), other: n_other}      # 화면 안내용(다른 모드에 기록이 있나)
    if day:
        out["day_detail"] = day_detail(day, mode=mode)
    return out


def _blank_cell(day):
    return {"day": day, "buys": 0, "sells": 0, "w": 0, "l": 0, "open": 0,
            "missed_count": 0, "pnl_krw": 0, "pnl_avg": None, "pnl_sum": 0.0,
            "pnl_n": 0, "names": []}


def day_detail(day, mode="live"):
    """그날 매수했거나 청산한 매매 카드들 — 매수·청산 조건 스냅샷 포함."""
    day = str(day or "")[:10]
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
        return {"ok": False, "error": "day 는 YYYY-MM-DD 형식이에요"}
    mode = "sim" if str(mode or "").lower() in ("sim", "paper", "가상") else "live"
    try:
        sync_from_trader()
    except Exception:                              # noqa: BLE001
        pass
    recs = [r for r in _all_records(mode=mode, month=day[:7])
            if str((r.get("entry") or {}).get("day")) == day
            or str((r.get("exit") or {}).get("day")) == day]
    missed = missed_of_day(day, mode=mode)
    if not recs and not missed:
        return {"ok": False, "day": day, "error": "그날 기록이 없어요"}
    for r in recs:
        # 저장된 `status` 가 `open` 으로 어긋나 있어도(전량 청산 이벤트가 있으면) 화면에는 청산으로 준다
        r["status"] = "closed" if _is_closed(r) else "open"
        # 카드 안 조건 칩 — 점수판과 **같은 키·라벨**을 쓰도록 여기서 만들어 준다
        r["chips"] = [{"key": f"{d}:{v}", "label": _label(d, v)}
                      for d, v in _entry_keys(r)]
        r["exit_chips"] = [{"key": f"{d}:{v}", "label": _label(d, v)}
                           for d, v in _exit_keys(r) if _is_closed(r)]
        # 📈 청산 후 D+0~D+3 추적 — 화면이 바로 칩을 그릴 수 있게 모양을 맞춰 준다
        r["fu"] = followup_of(r)
        r["surge20"] = bool(r["fu"].get("surge20"))
    return {"ok": True, "day": day, "mode": mode, "trades": recs,
            "missed": missed, "missed_count": len(missed),
            "fu_pending": fu_pending(),
            "summary": _summary(recs)}


# =========================================================== 점수판(집계)
def _is_open(rec):
    """아직 청산이 끝나지 않은 매매(보유 중) — 부분 청산만 한 건도 여기 들어간다."""
    return not _is_closed(rec)


def _summary(recs):
    closed = [r for r in recs if _is_closed(r)]
    pcts = [_num((r.get("exit") or {}).get("pnl_pct")) for r in closed]
    pcts = [p for p in pcts if p is not None]
    w = sum(1 for p in pcts if p > 0)
    l = sum(1 for p in pcts if p < 0)
    surge = sum(1 for r in closed if _fu_surge(r))          # 🚀 3일 내 +20% 급등
    watched = sum(1 for r in closed if followup_of(r).get("done") or _fu_surge(r))
    return {
        "trades": len(recs), "closed": len(closed),
        "open": sum(1 for r in recs if _is_open(r)),
        "w": w, "l": l, "net": w - l,
        "win_rate": round(w * 100.0 / (w + l), 1) if (w + l) else None,
        "avg_pct": round(sum(pcts) / len(pcts), 2) if pcts else None,
        "pnl_krw": sum(int(_num((r.get("exit") or {}).get("pnl_krw")) or 0) for r in closed),
        "surge20": surge,                               # 🚀 3일 내 +20% 급등 건수
        "surge_watched": watched,                       # 그중 추적이 끝났거나 급등으로 확인된 건수
    }


def _entry_keys(rec):
    """기록 하나 → 진입 조건 (dim, value) 목록 — 점수판·카드 칩의 공통 기준."""
    e = rec.get("entry") or {}
    out = [("pair", str(e.get("pair") or ""))]
    out.append(("dist", str(e.get("dist555_bucket") or "")))
    out.append(("sess", str(e.get("session") or "")))
    out.append(("rank", str(e.get("rank_bucket") or "")))
    out.append(("chg", str(e.get("day_chg_bucket") or "")))
    dom = int(e.get("domino_cnt") or 0)
    for n in (1, 2, 3, 4):
        if dom >= n:
            out.append(("dom", f"{n}+"))
    out.append(("theme", str(rec.get("theme") or "기타/단독")))
    for k, f in (e.get("filters") or {}).items():
        if isinstance(f, dict) and f.get("on") and f.get("pass") is True:
            out.append(("filter", k))
    return out


def _exit_keys(rec):
    x = rec.get("exit") or {}
    return [("reason", str(x.get("reason_key") or "etc")),
            ("hold", str(x.get("hold_bucket") or ""))]


def _label(dim, val):
    if dim == "pair":
        return pair_label(val) if val else "짝 미상"
    if dim == "dist":
        return DIST_LABELS.get(val, val or "555 미상")
    if dim == "sess":
        return SESS_LABELS.get(val, val or "시간 미상")
    if dim == "rank":
        return RANK_LABELS.get(val, val or "순위 미상")
    if dim == "chg":
        return CHG_LABELS.get(val, val or "등락 미상")
    if dim == "dom":
        return f"도미노 {val}"
    if dim == "filter":
        return FILTER_LABELS.get(val, val)
    if dim == "reason":
        return REASON_LABELS.get(val, val or "기타")
    if dim == "hold":
        return HOLD_LABELS.get(val, val or "미상")
    return val


def _group(dim):
    for d, label in ENTRY_DIMS:
        if d == dim:
            return label
    if dim == "filter":
        return "적용 필터"
    for d, label in EXIT_DIMS:
        if d == dim:
            return label
    return dim


def _add(agg, dim, val, pnl, held=False, surge=None, known=None):
    """조건 한 칸 집계 — `held=True` 면 **보유 중(open)** 건수만 올린다(W/L·승률은 청산 기준).

    `surge=True` 는 🚀 3일 내 +20% 급등, `known=True` 는 추적이 끝났거나 급등으로 확인된 건.
    """
    key = f"{dim}:{val}"
    row = agg.get(key)
    if row is None:
        row = agg[key] = {"key": key, "dim": dim, "value": val,
                          "label": _label(dim, val), "group": _group(dim),
                          "w": 0, "l": 0, "n": 0, "open": 0,
                          "sum_pct": 0.0, "pnl_krw": 0,
                          "surge_cnt": 0, "surge_known": 0}
    if held:
        row["open"] += 1
        return row
    row["n"] += 1
    if surge:
        row["surge_cnt"] += 1
    if known:
        row["surge_known"] += 1
    if pnl is None:
        return row
    row["sum_pct"] += float(pnl)
    if pnl > 0:
        row["w"] += 1
    elif pnl < 0:
        row["l"] += 1
    return row


def _finish(rows):
    out = []
    for row in rows:
        n = row["n"]
        out.append({
            "key": row["key"], "dim": row["dim"], "value": row["value"],
            "label": row["label"], "group": row["group"],
            "w": row["w"], "l": row["l"], "n": n,
            "closed_cnt": n, "open_cnt": row["open"],
            "total_entries": n + row["open"],
            "net": row["w"] - row["l"],
            "win_rate": (round(row["w"] * 100.0 / (row["w"] + row["l"]), 1)
                         if (row["w"] + row["l"]) else None),
            "avg_pct": round(row["sum_pct"] / (row["w"] + row["l"]), 2)
                       if (row["w"] + row["l"]) else None,
            "pnl_krw": row["pnl_krw"],
            "surge_cnt": row["surge_cnt"],
            "surge_known": row["surge_known"],
            "surge_pending": max(0, n - row["surge_known"]),
            "surge_rate": (round(row["surge_cnt"] * 100.0 / n, 1) if n else None),
        })
    order = {d: i for i, (d, _l) in enumerate(ENTRY_DIMS + (("filter", ""),) + EXIT_DIMS)}
    out.sort(key=lambda r: (order.get(r["dim"], 99), -r["net"], -r["total_entries"],
                            -r["n"], r["label"]))
    return out


def scoreboard(mode="live", min_n=1, month=None):
    """조건 체크 점수판 — **진입 조건은 매수 즉시**, 승률·평균은 청산이 끝난 매매만.

    `조건명 | 익절(W) | 손절(L) | 순점수(W-L) | 승률(%) | 평균수익률(%) | 진입(N)`

    · `📥 진입 조건` — 청산 전 **보유 중(`open`)** 매매의 진입 조건도 바로 올린다.
      행마다 `closed_cnt`(= `n`) · `open_cnt` · `total_entries = n + open_cnt` 를 함께 준다.
      아직 청산 0건이어도 보유 1건이면 그 조건들이 `진입 1 · 보유 1` 로 보인다.
    · `W`·`L`·순점수·승률·평균수익률·강점/주의 TOP 은 **청산 완료 표본만** 센다(통계 왜곡 없음).
    · `min_n` 은 `total_entries` 기준으로 거른다 — 기본 `전체(min_n=1)` 이면 보유만 있어도 바로 보인다.
    """
    mode = "sim" if str(mode or "").lower() in ("sim", "paper", "가상") else "live"
    try:
        min_n = max(1, int(min_n or 1))
    except (TypeError, ValueError):
        min_n = 1
    try:
        sync_from_trader()
    except Exception:                              # noqa: BLE001
        pass
    recs = _all_records(mode=mode, month=month)
    closed = [r for r in recs if _is_closed(r)]
    opened = [r for r in recs if not _is_closed(r)]
    ent, ex = {}, {}
    for rec in closed:
        x = rec.get("exit") or {}
        pnl = _num(x.get("pnl_pct"))
        krw = int(_num(x.get("pnl_krw")) or 0)
        fu = followup_of(rec)
        surge = bool(fu.get("surge20"))
        known = bool(fu.get("done") or surge)
        for dim, val in _entry_keys(rec):
            _add(ent, dim, val, pnl, surge=surge, known=known)
            if krw:
                row = ent[f"{dim}:{val}"]
                row["pnl_krw"] += krw
        for dim, val in _exit_keys(rec):
            _add(ex, dim, val, pnl, surge=surge, known=known)
            if krw:
                row = ex[f"{dim}:{val}"]
                row["pnl_krw"] += krw
    # 🆕 보유 중(open) 진입 조건 — 매수 직후부터 점수판에 올라온다(청산 0건이어도 보인다)
    for rec in opened:
        for dim, val in _entry_keys(rec):
            _add(ent, dim, val, None, held=True)
    entry_rows = [r for r in _finish(ent.values()) if r["total_entries"] >= min_n]
    exit_rows = [r for r in _finish(ex.values()) if r["n"] >= min_n]
    ranked = [r for r in entry_rows if r["dim"] != "filter" and r["n"] >= 3 and r["net"] != 0]
    top = sorted([r for r in ranked if r["net"] > 0],
                 key=lambda r: (-r["net"], -r["n"]))[:3]
    warn = sorted([r for r in ranked if r["net"] < 0],
                  key=lambda r: (r["net"], -r["n"]))[:3]
    # 🚀 +20% 급등주 TOP 조건 — 어떤 진입 조건이 3일 내 +20% 로 이어졌나
    surge_top = sorted([r for r in entry_rows if r["dim"] != "filter" and r["surge_cnt"] > 0],
                       key=lambda r: (-r["surge_cnt"], -(r["surge_rate"] or 0),
                                      -r["n"], r["label"]))[:3]
    return {"ok": True, "mode": mode, "min_n": min_n, "month": month,
            "summary": _summary(recs), "entry": entry_rows, "exit": exit_rows,
            "top": top, "warn": warn, "surge_top": surge_top,
            "fu_pending": fu_pending(),
            "surge_note": "🚀 3일 내 +20% = 매수 후 3거래일(보유 중 + 청산 후 D+0~D+3) 안에 매수가 대비 +20% 이상 도달",
            "note": "소표본 주의 — 관찰·복기 참고용입니다(손익은 수수료·세금 전)."}


# ================================================================ 편의(테스트)
def month_files():
    """저장된 월별 파일 목록 — 테스트·점검용."""
    return _months()
