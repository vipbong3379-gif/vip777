"""📒 실전 로그 CSV — `[3번 전략]`·`[종가베팅]` 체결과 종가베팅 탈락 후보 그림자 기록.

김규봉님 지시(2026-12-18 · 월요일 B 탑재 보강)

1) **`data/live_trade_log.csv`** — 두 전략의 체결을 **고정 컬럼**으로 한 줄씩 누적한다.
   매수 때 한 줄을 열고, 청산 때 같은 줄에 매도·손익을 채운다(행이 늘지 않는다).
   · 거래일 · 기록시각 · 매수주문번호 · 매도주문번호 · 전략구분 · 종목코드 · 종목명
   · 비중 · 진입시각 · 진입축 · 점수(51점·11≤33 -5점 우대) · 통합거래량배수 · 판정가
     (컬럼 `통합거래량배수` 는 **이름 호환을 위해 그대로 둔다** — 2026-12-19 `Z-종가`부터 값은
      `cb_vol_x` = 월일 09:00~15:19 누적 거래대금 ÷ D-1 까지 20거래일 평균 일거래대금 배수다)
   · 실제매수가 · 익일09:00시가 · 실제매도가 · 진입청산괴리 · **연휴직후첫날**
   · D-1 코스닥/코스피 MA5 이격
   · 대장주 08:40 온도 · VI폴백 여부 · 실현손익(원·%)
2) **`data/closing_shadow_log.csv`** — 코스닥 5일선 위인 날 15:20 에 **자리가 없어 못 산**
   종가베팅 후보 1~2순위를 같은 필터로 남긴다(주문 0). 다음 날 09:00 시가가 나오면
   `15:30종가`·`익일09:00시가`·`가정수익률` 을 뒤에서 채운다.

CSV 는 사람이 열어 보는 산출물이라 **`utf-8-sig`**(엑셀 한글 깨짐 방지)로 쓴다.
원본은 같은 폴더의 JSON(`*.json`)에 두고, 고칠 때마다 CSV 를 통째로 다시 쓴다
(체결 수백 건 규모라 원자적 교체가 더 안전하다 — 장부가 반쯤 쓰인 채 남지 않는다).
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import os
import threading

KST = dt.timezone(dt.timedelta(hours=9))

LIVE_NAME = "live_trade_log"
SHADOW_NAME = "closing_shadow_log"

LIVE_COLS = [
    "거래일", "기록시각", "매수주문번호", "매도주문번호", "전략구분(3번/종가)",
    "종목코드", "종목명", "비중(50%/100%)", "진입시각", "진입축",
    "점수(51점 및 11<=33 -5점 우대 여부)", "통합거래량배수", "판정가(종가는 15:19가)",
    "실제매수가", "익일09:00시가", "실제매도가", "진입청산괴리(%p)",
    "연휴직후첫날", "D-1코스닥MA5이격도", "D-1코스피MA5이격도(관찰전용)",
    "대장주앱08:40온도(연동가능시)",
    "VI폴백발생여부", "실현손익(원)", "실현손익(%)",
]
SHADOW_COLS = [
    "거래일", "기록시각", "탈락사유(빈 칸 0 / 2순위 탈락)", "종목코드", "종목명",
    "15:19가", "15:30종가", "익일09:00시가", "가정수익률(%)",
]

_lock = threading.RLock()
_dir_override = None


def set_data_dir(path):
    """테스트·복구용 — 저장 폴더를 바꾼다(`DATA_DIR` 기본)."""
    global _dir_override
    _dir_override = str(path) if path else None


def data_dir():
    return _dir_override or os.environ.get("DATA_DIR") or os.getcwd()


def _json_path(name):
    return os.path.join(data_dir(), name + ".json")


def live_path():
    return os.path.join(data_dir(), LIVE_NAME + ".csv")


def shadow_path():
    return os.path.join(data_dir(), SHADOW_NAME + ".csv")


def _read(name):
    try:
        with open(_json_path(name), encoding="utf-8") as f:
            doc = json.load(f) or {}
        rows = doc.get("rows")
        return rows if isinstance(rows, list) else []
    except Exception:                       # noqa: BLE001 — 파일이 없거나 깨졌으면 빈 장부
        return []


def _write(name, cols, rows):
    """JSON(원본) + CSV(사람이 보는 판) 를 함께, 원자적으로 다시 쓴다."""
    try:
        os.makedirs(data_dir(), exist_ok=True)
        p = _json_path(name)
        tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"cols": cols, "rows": rows}, f, ensure_ascii=False, indent=1)
        os.replace(tmp, p)
        cp = os.path.join(data_dir(), name + ".csv")
        buf = io.StringIO()
        w = csv.DictWriter(buf, fieldnames=cols, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow({c: r.get(c, "") for c in cols})
        tmpc = cp + ".tmp"
        with open(tmpc, "w", encoding="utf-8-sig", newline="") as f:
            f.write(buf.getvalue())
        os.replace(tmpc, cp)
        return True
    except Exception:                       # noqa: BLE001 — 기록 실패가 매매를 막지 않는다
        return False


def _now():
    return dt.datetime.now(KST)


def _num(v, nd=2):
    """숫자만 남긴다 — None·빈값은 ""(CSV 에 NaN 을 남기지 않는다)."""
    if v is None or v == "":
        return ""
    try:
        f = float(v)
    except (TypeError, ValueError):
        return str(v)[:40]
    if f != f:
        return ""
    return round(f, nd)


# =============================================================== 실전 체결 로그
def live_key(row):
    return "%s|%s|%s" % (row.get("거래일") or "", row.get("종목코드") or "",
                         row.get("매수주문번호") or row.get("진입시각") or "")


def rows():
    return _read(LIVE_NAME)


def record_open(pos, meta=None, now=None):
    """매수 체결 한 줄을 연다 — 청산 때 같은 줄에 매도·손익을 채운다.

    `[3번 전략]`(`pos["v3"]`)·`[종가베팅]`(`pos["cb"]`)만 기록한다(다른 전략은 옛 장부 그대로).
    """
    if not isinstance(pos, dict) or not (pos.get("v3") or pos.get("cb")):
        return None
    meta = meta or {}
    now = now or _now()
    cb = bool(pos.get("cb"))
    row = {
        "거래일": str(pos.get("entry_day") or now.strftime("%Y-%m-%d")),
        "기록시각": now.strftime("%H:%M:%S"),
        "매수주문번호": str(pos.get("ord_no") or ""),
        "매도주문번호": "",
        "전략구분(3번/종가)": "종가" if cb else "3번",
        "종목코드": str(pos.get("code") or ""),
        "종목명": str(pos.get("name") or ""),
        "비중(50%/100%)": ("%d%%" % int(round(float(meta.get("weight") or 0) * 100))
                          if cb and meta.get("weight") else ""),
        "진입시각": str((pos.get("entry_at") or "")[11:19]),
        "진입축": ("종가베팅" if cb else str(meta.get("sleeve_label") or pos.get("sleeve") or "")),
        "점수(51점 및 11<=33 -5점 우대 여부)": (
            "" if cb else "51점 %s / 11<=33 우대 %s" % (
                pos.get("score51") if pos.get("score51") is not None else "-",
                "Y" if pos.get("small_golden") else "N")),
        # 컬럼 이름은 그대로 — Z-종가(2026-12-19)부터 `cb_vol_x` 는 거래대금 배수다(옛 CSV 와 같은 열)
        "통합거래량배수": _num(pos.get("cb_vol_x") if cb else None),
        "판정가(종가는 15:19가)": _num(pos.get("cb_judge_px") if cb else pos.get("order_px")),
        "실제매수가": _num(pos.get("entry_price")),
        "익일09:00시가": "",
        "실제매도가": "",
        "진입청산괴리(%p)": "",
        # 📅 연휴직후첫날 — 직전 거래일과의 평일 공백이 2일 이상이면 `Y(n일)` (기록 전용 · 필터 없음)
        "연휴직후첫날": str(meta.get("holiday") or "")[:12],
        "D-1코스닥MA5이격도": _num(meta.get("kosdaq_ma5_diff")),
        "D-1코스피MA5이격도(관찰전용)": _num(meta.get("kospi_ma5_diff")),
        "대장주앱08:40온도(연동가능시)": str(meta.get("morning_temp") or "")[:40],
        "VI폴백발생여부": "",
        "실현손익(원)": "",
        "실현손익(%)": "",
    }
    with _lock:
        rs = _read(LIVE_NAME)
        k = live_key(row)
        rs = [r for r in rs if live_key(r) != k]
        rs.append(row)
        _write(LIVE_NAME, LIVE_COLS, rs)
    return row


def record_close(pos, sold, fill_px, pnl=None, net_ret=None, ord_no="", extra=None,
                 now=None):
    """청산 결과를 그 줄에 채운다 — 없으면(옛 장부·재시작) 새 줄로 남긴다."""
    if not isinstance(pos, dict) or not (pos.get("v3") or pos.get("cb")):
        return None
    now = now or _now()
    extra = extra or {}
    key = live_key({"거래일": pos.get("entry_day"), "종목코드": pos.get("code"),
                    "매수주문번호": pos.get("ord_no"), "진입시각": (pos.get("entry_at") or "")[11:19]})
    with _lock:
        rs = _read(LIVE_NAME)
        hit = None
        for r in rs:
            if live_key(r) == key:
                hit = r
                break
        if hit is None:
            hit = {
                "거래일": str(pos.get("entry_day") or now.strftime("%Y-%m-%d")),
                "기록시각": now.strftime("%H:%M:%S"),
                "매수주문번호": str(pos.get("ord_no") or ""),
                "전략구분(3번/종가)": "종가" if pos.get("cb") else "3번",
                "종목코드": str(pos.get("code") or ""), "종목명": str(pos.get("name") or ""),
                "진입시각": str((pos.get("entry_at") or "")[11:19]),
                "진입축": "종가베팅" if pos.get("cb") else str(pos.get("sleeve") or ""),
                "판정가(종가는 15:19가)": _num(pos.get("cb_judge_px") if pos.get("cb") else pos.get("order_px")),
                "실제매수가": _num(pos.get("entry_price")),
            }
            rs.append(hit)
        hit["기록시각"] = now.strftime("%H:%M:%S")
        hit["매도주문번호"] = str(ord_no or "")
        hit["실제매도가"] = _num(fill_px)
        entry = float(pos.get("entry_price") or 0)
        if entry > 0 and fill_px:
            hit["진입청산괴리(%p)"] = _num((float(fill_px) / entry - 1.0) * 100.0)
        open09 = extra.get("open0900")
        if open09 is None:
            open09 = pos.get("v3_open09") or pos.get("cb_open_px")
        if open09:
            hit["익일09:00시가"] = _num(open09)
        if pnl is not None:
            hit["실현손익(원)"] = int(pnl)
        if net_ret is not None:
            hit["실현손익(%)"] = _num(net_ret)
        if pos.get("cb_vi_fallback"):
            hit["VI폴백발생여부"] = "Y"
        elif pos.get("cb"):
            hit["VI폴백발생여부"] = "N"
        if extra.get("note"):
            hit["기록시각"] = now.strftime("%H:%M:%S")
        _write(LIVE_NAME, LIVE_COLS, rs)
    return hit


# =============================================================== 그림자 기록
def shadow_rows():
    return _read(SHADOW_NAME)


def shadow_key(day, code):
    return "%s|%s" % (str(day or ""), str(code or ""))


def shadow_add(cands, day, now=None, reason="", close_1530=None):
    """탈락 후보 1~2순위를 남긴다(주문 0). `cands` 는 `[{"code","name","judge_px","chg"}]`."""
    now = now or _now()
    out = []
    with _lock:
        rs = _read(SHADOW_NAME)
        have = {shadow_key(r.get("거래일"), r.get("종목코드")) for r in rs}
        for c in (cands or [])[:2]:
            k = shadow_key(day, c.get("code"))
            if k in have:
                continue
            row = {
                "거래일": str(day),
                "기록시각": now.strftime("%H:%M:%S"),
                "탈락사유(빈 칸 0 / 2순위 탈락)": str(reason or "")[:40],
                "종목코드": str(c.get("code") or ""),
                "종목명": str(c.get("name") or ""),
                "15:19가": _num(c.get("judge_px")),
                "15:30종가": _num(close_1530),
                "익일09:00시가": "",
                "가정수익률(%)": "",
            }
            rs.append(row)
            have.add(k)
            out.append(row)
        if out:
            _write(SHADOW_NAME, SHADOW_COLS, rs)
    return out


def shadow_set_close(day, code, close_1530):
    """15:31 — 15:30 종가(동시호가 체결가)를 채운다."""
    with _lock:
        rs = _read(SHADOW_NAME)
        n = 0
        for r in rs:
            if shadow_key(r.get("거래일"), r.get("종목코드")) != shadow_key(day, code):
                continue
            if close_1530:
                r["15:30종가"] = _num(close_1530)
                n += 1
        if n:
            _write(SHADOW_NAME, SHADOW_COLS, rs)
        return n


def shadow_set_open(day, code, open0900):
    """익일 09:00 — 시가와 가정수익률(15:30 종가 매수 → 09:00 시가 매도)을 채운다."""
    with _lock:
        rs = _read(SHADOW_NAME)
        n = 0
        for r in rs:
            if shadow_key(r.get("거래일"), r.get("종목코드")) != shadow_key(day, code):
                continue
            if not open0900 or r.get("익일09:00시가"):
                continue
            r["익일09:00시가"] = _num(open0900)
            try:
                c = float(r.get("15:30종가") or 0)
                if c > 0:
                    r["가정수익률(%)"] = _num((float(open0900) / c - 1.0) * 100.0)
            except (TypeError, ValueError):
                pass
            n += 1
        if n:
            _write(SHADOW_NAME, SHADOW_COLS, rs)
        return n


def shadow_waiting(day=None):
    """익일 시가가 아직 안 채워진 전일 이전 행 — 후행 갱신 대상."""
    out = []
    for r in _read(SHADOW_NAME):
        if r.get("익일09:00시가"):
            continue
        d = str(r.get("거래일") or "")
        if day and d >= str(day):
            continue
        out.append(r)
    return out


# =============================================================== 다운로드
def csv_text(name):
    """화면 다운로드용 — 저장된 CSV 그대로(없으면 헤더만)."""
    cols = LIVE_COLS if name == LIVE_NAME else SHADOW_COLS
    p = live_path() if name == LIVE_NAME else shadow_path()
    try:
        with open(p, encoding="utf-8-sig") as f:
            return f.read()
    except Exception:                       # noqa: BLE001
        buf = io.StringIO()
        csv.writer(buf).writerow(cols)
        return buf.getvalue()


def clear():
    """테스트용 — 두 장부를 비운다."""
    with _lock:
        _write(LIVE_NAME, LIVE_COLS, [])
        _write(SHADOW_NAME, SHADOW_COLS, [])
