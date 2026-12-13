"""📊 짝선 레이더 — 과거 날짜 수익률 테스트(백테스트) 엔진.

흐름
 1. 전 시장 종목 목록(네이버) → 종목별 일봉(야후, 3개월) 을 받아 캐시에 둔다.
 2. 기준 날짜(D)의 등락률(+3% 이상) · 그 중 거래대금 상위 100 · 거래대금 상위 100/200
    으로 대상 종목을 고른다.
 3. 대상 종목마다 키움 통합차트 분봉(1·3·5·10·15·30·60분)을 받아 **D일 15:30 봉까지만 잘라**
    그 시점의 짝선 포착 여부를 판정한다(engine._run_plan 재사용).
    1분봉은 최대 5페이지(약 4,500봉 = 최근 약 6일)까지만 닿아서, 더 오래된 날짜에서는
    1분봉이 필요한 3↔1 판정을 건너뛰고 결과에 한계로 표시한다.
 4. D일 종가(진입가) 대비 현재가 수익률·최고 수익률·최대 낙폭을 계산하고
    타임프레임별로 포착 수·승률·평균 수익률을 집계한다.

모든 함수는 서버 내부에서만 돌고, 진행 상황은 report(dict) 콜백으로 알린다.
"""

from __future__ import annotations

import datetime as dt
import json
import math
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests

import engine
import kiwoom

KST = engine.KST
TF_ORDER = [lab for _k, lab, _h, _l in engine.TF_SPECS]

CUT_HM = (15, 30)                 # 판정 기준: 그날 정규장 마감(15:30)까지의 봉
DAILY_TTL = 3600 * 6              # 일봉 캐시 6시간
DAILY_RANGE = "2y"                # 주↔일(5배수)까지 보려면 2년 일봉이 필요하다
UNIV_TTL = 3600 * 6               # 전 시장 목록 6시간
BT_CACHE_TTL = 3600 * 12          # 백테스트 분봉 캐시 12시간(과거 봉은 안 바뀐다)

# 분봉별 '하루 봉 수' (통합차트 08~20시) — 필요한 페이지 수 계산용
BARS_PER_DAY = {"5": 144, "3": 240, "1": 720, "10": 72, "15": 48, "30": 24, "60": 12}
MAX_PAIR_LOW = {"5": 1110, "3": 1110, "1": 1665, "10": 1110, "15": 1110,
                "30": 1110, "60": 198}

UA = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/122.0 Safari/537.36",
    "Accept": "application/json,text/plain,*/*",
}

_sess = None
_lock = threading.Lock()


def _session():
    global _sess
    if _sess is None:
        s = requests.Session()
        s.headers.update(UA)
        _sess = s
    return _sess


def data_dir():
    return os.environ.get("DATA_DIR") or os.getcwd()


def _dir(name):
    p = os.path.join(data_dir(), name)
    try:
        os.makedirs(p, exist_ok=True)
    except Exception:  # noqa: BLE001
        return None
    return p


# ------------------------------------------------------------------ 달력/거래일
def _day(ts):
    return dt.datetime.fromtimestamp(ts, KST).date()


def cut_ts(date_iso, hm=CUT_HM):
    d = dt.date.fromisoformat(str(date_iso)[:10])
    return int(dt.datetime.combine(d, dt.time(hm[0], hm[1]), tzinfo=KST).timestamp())


def _kiwoom_trading_days(count=60):
    """통합차트 60분봉(005930)의 날짜 목록 — 야후 지수에 빠진 날(2026-12-09 등)이 없어 정확하다."""
    try:
        kbars, _src, _err = engine.fetch_kiwoom_bars(
            "005930", timeout=10.0, tics=(("60", 2),), cache_ttl=1800, cache_ns="days")
        days = sorted({_day(b["t"]).isoformat() for b in (kbars.get("60") or [])})
        return days[-count:]
    except Exception:  # noqa: BLE001
        return []


def recent_days(count=14, force=False):
    """최근 거래일 목록(내림차순). 장 마감(15:30) 전이면 오늘은 뺀다.

    기준: 키움 통합차트 날짜 → (실패 시) 야후 코스피 일봉.
    """
    p = os.path.join(data_dir(), "days.json")
    now = time.time()
    if not force and os.path.exists(p):
        try:
            with open(p, encoding="utf-8") as f:
                c = json.load(f)
            if now - c.get("ts", 0) < 1800 and len(c.get("days") or []) >= count:
                return c["days"][:count]
        except Exception:  # noqa: BLE001
            pass
    days = _kiwoom_trading_days(60) or engine.recent_trading_days(40)
    today = dt.datetime.now(KST)
    iso_today = today.date().isoformat()
    mins = today.hour * 60 + today.minute
    closed = mins >= CUT_HM[0] * 60 + CUT_HM[1]
    days = sorted({d for d in days if d})
    if iso_today in days and not closed:
        days = [d for d in days if d != iso_today]
    out = list(reversed(days))[:count]
    payload = {"ts": now, "days": out}
    try:
        with open(p, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False)
    except Exception:  # noqa: BLE001
        pass
    return out


# ------------------------------------------------------------- 전 시장 종목 목록
def _num(txt):
    try:
        return float(str(txt).replace(",", ""))
    except Exception:  # noqa: BLE001
        return 0.0


def market_universe(force=False, report=None):
    """코스피+코스닥 전 종목 {code,name,market,tv} (네이버, 6시간 캐시)."""
    p = os.path.join(data_dir(), "universe_full.json")
    now = time.time()
    if not force and os.path.exists(p):
        try:
            with open(p, encoding="utf-8") as f:
                c = json.load(f)
            if now - c.get("ts", 0) < UNIV_TTL and c.get("stocks"):
                return c["stocks"]
        except Exception:  # noqa: BLE001
            pass
    out, seen = [], set()
    for mkt in ("KOSPI", "KOSDAQ"):
        for page in range(1, 30):
            try:
                r = _session().get(
                    f"https://m.stock.naver.com/api/stocks/marketValue/{mkt}",
                    params={"page": page, "pageSize": 100}, timeout=8)
                if r.status_code != 200:
                    break
                stocks = (r.json() or {}).get("stocks") or []
            except Exception:  # noqa: BLE001
                break
            if not stocks:
                break
            for s in stocks:
                code = str(s.get("itemCode") or "")
                if len(code) != 6 or not code.isdigit() or code in seen:
                    continue
                end_type = str(s.get("stockEndType") or "")
                if end_type and end_type != "stock":
                    continue
                name = str(s.get("stockName") or "").strip()
                if not name or kiwoom.is_non_stock_name(name):
                    continue
                seen.add(code)
                out.append({"code": code, "name": name,
                            "market": "KOSDAQ" if mkt == "KOSDAQ" else "KOSPI",
                            "tv": _num(s.get("accumulatedTradingValue"))})
            if report:
                report(phase="list", done=len(out), total=0)
    if not out:
        if os.path.exists(p):        # 네이버가 막히면 캐시라도
            with open(p, encoding="utf-8") as f:
                return (json.load(f) or {}).get("stocks") or []
        raise RuntimeError("전 시장 종목 목록을 받지 못했습니다")
    try:
        with open(p, "w", encoding="utf-8") as f:
            json.dump({"ts": now, "stocks": out}, f, ensure_ascii=False)
    except Exception:  # noqa: BLE001
        pass
    return out


# ------------------------------------------------------------------ 일봉 캐시
def _daily_path(code):
    d = _dir("daily")
    return os.path.join(d, f"{code}.json") if d else None


def daily_bars(code, market, force=False):
    """종목 일봉 3개월 (야후). {t,o,h,l,c,v} 오름차순."""
    p = _daily_path(code)
    now = time.time()
    if p and not force:
        try:
            with open(p, encoding="utf-8") as f:
                c = json.load(f)
            if now - c.get("ts", 0) < DAILY_TTL and c.get("bars") \
                    and c.get("range") == DAILY_RANGE:
                return [{"t": int(a[0]), "o": a[1], "h": a[2], "l": a[3],
                         "c": a[4], "v": a[5]} for a in c["bars"]]
        except Exception:  # noqa: BLE001
            pass
    sym = engine.yahoo_symbol(code, market)
    try:
        bars = engine.fetch_bars(sym, "1d", DAILY_RANGE, timeout=8, max_attempts=2)
    except Exception:  # noqa: BLE001
        return None
    if p:
        try:
            with open(p + ".tmp", "w", encoding="utf-8") as f:
                json.dump({"ts": now, "range": DAILY_RANGE,
                           "bars": [[b["t"], b["o"], b["h"], b["l"], b["c"], b["v"]]
                                    for b in bars]}, f)
            os.replace(p + ".tmp", p)
        except Exception:  # noqa: BLE001
            pass
    return bars


def _trading_days_between(d1, d2):
    """평일 기준 대략치 (분봉 페이지 수 계산용)."""
    if d2 <= d1:
        return 0
    return max(0, (d2 - d1).days * 5 // 7)


def pages_for(tic, gap_days):
    # 기준일 당일 봉(BARS_PER_DAY)도 필요한 양에 넣는다 — 1분봉 555↔1665 는
    # MA(1,665) 를 당일 첫 봉에서도 봐야 해서 1,665 + 당일 720봉이 필요하다.
    need = (MAX_PAIR_LOW.get(str(tic), 400)
            + BARS_PER_DAY.get(str(tic), 48) * (1 + max(0, gap_days)))
    return max(1, min(5, int(math.ceil((need + 60) / 900.0))))


# --------------------------------------------------------------- 대상 종목 고르기
MODES = ("up3", "up3_top100", "top100", "top200")
TOP_N = 100              # up3_top100 / top100 = 거래대금 상위 100


def _select(picked, mode="up3", limit=0):
    """기준일 요약 목록 -> 모드별 대상 종목 (모드 순서 유지).

    up3        : 등락률 +3% 이상 전 종목 (등락률 내림차순)
    up3_top100 : 등락률 +3% 이상 **중** 당일 거래대금(종가×거래량) 상위 100 (거래대금 내림차순)
    top100/200 : 시장 전체 거래대금 상위 100/200
    """
    mode = str(mode or "up3")
    if mode == "up3":
        sel = [x for x in picked if x["chg"] >= 3.0]
        sel.sort(key=lambda x: -x["chg"])
    elif mode == "up3_top100":
        sel = [x for x in picked if x["chg"] >= 3.0]
        sel.sort(key=lambda x: -x["tv"])
        sel = sel[:TOP_N]
    else:
        top_n = TOP_N if "100" in mode else 200
        sel = sorted(picked, key=lambda x: -x["tv"])[:top_n]
    if limit and len(sel) > limit:
        sel = sel[:limit]
    return sel


def _pick_row(s, bars, wanted):
    """한 종목의 일봉에서 기준일 D 요약 dict를 뽑고 일봉 메모리는 즉시 버릴 수 있게 한다."""
    if not bars:
        return None
    by_day = {_day(b["t"]).isoformat(): b for b in bars}
    if wanted not in by_day:
        return None
    prev = None
    for d in sorted(by_day):
        if d < wanted:
            prev = by_day[d]
    if prev is None:
        return None
    today_bar = by_day[wanted]
    chg = (today_bar["c"] / prev["c"] - 1.0) * 100.0 if prev["c"] else 0.0
    return {
        "code": s["code"], "name": s["name"], "market": s["market"],
        "chg": round(chg, 2),
        "tv": round(today_bar["c"] * (today_bar["v"] or 0), 0),
        "close": today_bar["c"], "prev_close": prev["c"],
    }


def pick_targets(date_iso, mode="up3", limit=0, report=None, should_stop=None):
    """기준일 D의 스캔 대상 -> ([stock dict], meta, daily_sel).

    전 시장(2,600+종목) 일봉을 동시에 메모리에 쌓으면 512MB 서버에서 OOM이 나므로
    종목별로 기준일 요약만 뽑아 바로 버리고, 선정된 종목만 캐시에서 다시 읽는다.
    """
    stocks = market_universe(report=report)
    total = len(stocks)
    wanted = str(date_iso)[:10]
    picked, skipped = [], 0
    done = 0
    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = {ex.submit(daily_bars, s["code"], s["market"]): s for s in stocks}
        for fu in as_completed(futs):
            s = futs[fu]
            try:
                bars = fu.result()
            except Exception:  # noqa: BLE001
                bars = None
            row = _pick_row(s, bars, wanted)
            if row:
                picked.append(row)
            else:
                skipped += 1
            del bars
            done += 1
            if report and (done % 25 == 0 or done == total):
                report(phase="daily", done=done, total=total)
            if should_stop and should_stop():
                return [], {"stopped": True}, {}
    mode_s = str(mode or "up3")
    sel = _select(picked, mode_s)
    meta = {"mode": mode_s, "priced": len(picked), "skipped": skipped,
            "selected": len(sel), "date": wanted, "universe": total,
            "up3_count": len([x for x in picked if x["chg"] >= 3.0])}
    if mode_s == "up3_top100":
        meta["top_n"] = TOP_N
    if limit and len(sel) > limit:
        sel = sel[:limit]
        meta["limited"] = limit
    daily = {}
    for x in sel:
        bars = daily_bars(x["code"], x["market"])
        if bars:
            daily[x["code"]] = bars
    return sel, meta, daily


def select_from_daily(stocks, daily, wanted, mode="up3", limit=0):
    """일봉만으로 기준일 D의 스캔 대상을 고른다 (순수 함수 — 테스트용).

    mode=up3        : D일 종가 / 직전 거래일 종가 등락률 >= +3%
    mode=up3_top100 : 그 +3% 종목 중 D일 거래대금(종가×거래량) 상위 100
    mode=top*       : D일 거래대금 상위 100/200
    """
    picked, skipped = [], 0
    for s in stocks:
        row = _pick_row(s, daily.get(s["code"]), wanted)
        if row:
            picked.append(row)
        else:
            skipped += 1
    mode = str(mode or "up3")
    sel = _select(picked, mode)
    meta = {"mode": mode, "priced": len(picked), "skipped": skipped,
            "selected": len(sel), "date": wanted,
            "up3_count": len([x for x in picked if x["chg"] >= 3.0])}
    if mode == "up3_top100":
        meta["top_n"] = TOP_N
    if limit and len(sel) > limit:
        sel = sel[:limit]          # 모드 순서(등락률·거래대금)를 지킨 채 앞에서 자른다
        meta["limited"] = limit
    return sel, meta


# ------------------------------------------------------------------ 판정 + 수익률
def _ret_stats(entry, daily_after, intra_after, cur_price=None):
    """진입가 대비 현재/최고/최대낙폭."""
    highs = [b["h"] for b in daily_after] + [b["h"] for b in intra_after]
    lows = [b["l"] for b in daily_after] + [b["l"] for b in intra_after]
    cur = cur_price
    if cur is None:
        if intra_after:
            cur = intra_after[-1]["c"]
        elif daily_after:
            cur = daily_after[-1]["c"]
        else:
            cur = entry
    if not entry or entry <= 0:
        return {}
    out = {
        "current_price": round(float(cur), 2),
        "return_pct": round((float(cur) / entry - 1.0) * 100.0, 2),
    }
    if highs:
        out["max_high"] = round(max(highs), 2)
        out["max_return_pct"] = round((max(highs) / entry - 1.0) * 100.0, 2)
    if lows:
        out["min_low"] = round(min(lows), 2)
        out["max_drawdown_pct"] = round((min(lows) / entry - 1.0) * 100.0, 2)
    return out


def _limit_why(key, sliced):
    """그날 1분/3분봉이 없어 판정을 건너뛴 이유 — 화면에 한계로 적어 준다."""
    if key in ("tf_5_3", "tf_3_1"):
        one = len(sliced.get("1m") or [])
        three = len(sliced.get("3m") or [])
        if one <= 20 or (key == "tf_5_3" and three <= 20):
            return ("1분봉 도달 한계 — 키움 1분봉 최대 5페이지(약 4,500봉 = 최근 약 6일)까지만")
    return "봉 부족 (상장·거래일 부족)"


def judge_stock(st, date_iso, day_gap, daily, lower_long5_filter=True,
                use_team_rev=False, use_team_h_rev=False):
    """한 종목: D일 15:30 까지로 잘라 9개 TF 판정 + 그 뒤 수익률."""
    code, market = st["code"], st["market"]
    tics = tuple((t, pages_for(t, day_gap)) for t in ("60", "30", "15", "10", "5", "3", "1"))
    try:
        kbars, source, errs = engine.fetch_kiwoom_bars(
            code, timeout=12.0, tics=tics, cache_ttl=BT_CACHE_TTL, cache_ns="bt")
    except Exception as e:  # noqa: BLE001
        return {"code": code, "name": st["name"], "market": market,
                "error": str(e)[:80], "tfs_map": {}, "entry": st.get("close")}
    ct = cut_ts(date_iso)
    cut_date = dt.date.fromisoformat(str(date_iso)[:10])
    sliced = {
        "60m": [b for b in (kbars.get("60") or []) if b["t"] <= ct],
        "30m": [b for b in (kbars.get("30") or []) if b["t"] <= ct],
        "15m": [b for b in (kbars.get("15") or []) if b["t"] <= ct],
        "10m": [b for b in (kbars.get("10") or []) if b["t"] <= ct],
        "5m": [b for b in (kbars.get("5") or []) if b["t"] <= ct],
        "3m": [b for b in (kbars.get("3") or []) if b["t"] <= ct],
        "1m": [b for b in (kbars.get("1") or []) if b["t"] <= ct],
        "1d": [b for b in (daily or []) if _day(b["t"]) <= cut_date],
    }
    if not sliced["5m"] or not sliced["60m"]:
        return {"code": code, "name": st["name"], "market": market,
                "error": "D일 이전 봉 없음", "tfs_map": {}, "entry": st.get("close")}
    try:
        res = engine._run_plan({}, sliced, 0, False, mode="kiwoom")
    except Exception as e:  # noqa: BLE001
        return {"code": code, "name": st["name"], "market": market,
                "error": f"판정 실패 {type(e).__name__}", "tfs_map": {},
                "entry": st.get("close")}
    tfs_map = {}
    for key, lab, _hm, _lm in engine.TF_SPECS:
        d = res.get(key)
        rows = (d or {}).get("rows") or []
        supported = [r for r in rows if r.get("supported")]
        hits = (d or {}).get("hits") or []
        tfs_map[lab] = {
            "ok": bool(supported),
            "hit": bool(hits),
            "pairs": [f"{h['n']}:{h['n2']}" for h in hits],
            "today": any(h.get("today_break") for h in hits),
            "bars": [(d or {}).get("bars_h"), (d or {}).get("bars_l")],
            "pairs_ok": len(supported),
            "pairs_all": len(rows),
            "align": (d or {}).get("htf_align"),      # 상위 분봉 8가중 배열(11·22·55)
            "align_low": (d or {}).get("htf_align_low"),   # 짝의 하위 분봉 배열(3↔1→1분 등)
            "ema_align_low": (d or {}).get("ema_align_low"),  # 그 하위봉 EMA(5·20·60) 배열
            # 🧱 그 하위봉 장기 5선(111~555) 배열 — 555봉 미만이면 None(판정 불가)
            "long5_align_low": (d or {}).get("long5_align_low"),
            "why": "" if supported else _limit_why(key, sliced),
        }
    entry = st.get("close")
    daily_after = [b for b in (daily or []) if _day(b["t"]) > cut_date]
    intra_after = [b for b in (kbars.get("5") or []) if b["t"] > ct]
    stat = _ret_stats(entry, daily_after, intra_after)
    # 일봉 배열은 **기준일 D 시점**의 일봉으로 판정한다 (역배열 바닥권에서 돌파했는지)
    al = engine.daily_align(sliced["1d"])
    hit_tfs = [lab for lab in TF_ORDER if (tfs_map.get(lab) or {}).get("hit")]
    pair_n = sum(len((tfs_map.get(lab) or {}).get("pairs") or []) for lab in TF_ORDER)
    rec = engine.recommend_ok(al["daily_align"], hit_tfs, pair_n, st.get("chg"),
                              any((tfs_map.get(lab) or {}).get("today") for lab in TF_ORDER))
    # 🔗 도미노 연쇄·⚡ 초단타 안전픽 — 기준일(D) 시점 값으로 판정
    #    htf_all 은 짝 라벨 배열 + 직하위 프레임(m1·m3·m5) 배열까지 담는다(안전픽 판정용)
    htf_all = engine.htf_map({key: tfs_map.get(lab) for key, lab, _h, _l in engine.TF_SPECS},
                             "align", "align_low")
    htf = {lab: htf_all.get(lab) for lab in TF_ORDER}       # 화면·저장용은 짝 라벨만
    dom, dom_tfs = engine.domino_count(hit_tfs)
    tv_eok = round(float(st.get("tv") or 0) / engine.E8, 2)
    # 🛡️ 일봉 60봉 바닥지지 — 진입일(D) 봉은 완성봉이 아니므로 빼고 센다
    sup = engine.daily_support(sliced["1d"], today=cut_date)
    ultra, ultra_raw = engine.ultra_flags(hit_tfs, htf_all, st.get("chg"), al["daily_align"],
                                          tv_eok, daily_gap=sup["daily_gap_pct"],
                                          lower_long5_filter=lower_long5_filter,
                                          use_team_rev=use_team_rev, use_team_h_rev=use_team_h_rev,
                                          team_rev=res.get("team_rev"))
    return {"code": code, "name": st["name"], "market": market,
            "entry": round(float(entry), 2) if entry else None,
            "chg": st.get("chg"), "tv": st.get("tv"), "tv_eok": tv_eok,
            "daily_align": al["daily_align"], "ma5": al["ma5"],
            "ma20": al["ma20"], "ma60": al["ma60"],
            "daily_gap_pct": sup["daily_gap_pct"],
            "daily_support": (None if sup["daily_gap_pct"] is None
                              else (1 if sup["daily_support"] else 0)),
            "rec": 1 if rec else 0, "domino": dom, "domino_tfs": dom_tfs,
            "ultra": 1 if ultra else 0, "ultra_raw": 1 if ultra_raw else 0, "htf": htf,
            "source": source, "tfs_map": tfs_map, "errors": list(errs or [])[:2], **stat}


def aggregate(rows):
    """TF별 포착 수·승률·평균 수익률 집계."""
    out = []
    for lab in TF_ORDER:
        cands = [r for r in rows if (r.get("tfs_map") or {}).get(lab, {}).get("ok")]
        caught = [r for r in cands if r["tfs_map"][lab]["hit"]]
        rets = [r["return_pct"] for r in caught if r.get("return_pct") is not None]
        maxs = [r["max_return_pct"] for r in caught if r.get("max_return_pct") is not None]
        dds = [r["max_drawdown_pct"] for r in caught if r.get("max_drawdown_pct") is not None]
        wins = len([x for x in rets if x > 0])
        out.append({
            "tf": lab,
            "scanned": len(cands),
            "caught": len(caught),
            "wins": wins,
            "win_rate": round(wins / len(rets) * 100.0, 1) if rets else None,
            "avg_ret": round(sum(rets) / len(rets), 2) if rets else None,
            "avg_max": round(sum(maxs) / len(maxs), 2) if maxs else None,
            "avg_dd": round(sum(dds) / len(dds), 2) if dds else None,
            "today_break": len([r for r in caught if r["tfs_map"][lab].get("today")]),
            "status": "ok" if cands else "부족",
            "why": "" if cands else next(
                (str(((r.get("tfs_map") or {}).get(lab) or {}).get("why") or "")
                 for r in rows
                 if ((r.get("tfs_map") or {}).get(lab) or {}).get("why")), ""),
        })
    return out


def summarize(rows):
    """전체 평균(모든 포착 건) — 상단 요약 카드용."""
    allret = [r["return_pct"] for r in rows if r.get("return_pct") is not None
              and any(v.get("hit") for v in (r.get("tfs_map") or {}).values())]
    allmax = [r["max_return_pct"] for r in rows if r.get("max_return_pct") is not None
              and any(v.get("hit") for v in (r.get("tfs_map") or {}).values())]
    return {
        "caught": len(allret),
        "win_rate": round(len([x for x in allret if x > 0]) / len(allret) * 100.0, 1) if allret else None,
        "avg_ret": round(sum(allret) / len(allret), 2) if allret else None,
        "avg_max": round(sum(allmax) / len(allmax), 2) if allmax else None,
    }


def run(date_iso, mode="up3", limit=0, report=None, should_stop=None,
        lower_long5_filter=True, use_team_rev=False, use_team_h_rev=False):
    """백테스트 1회. report(phase=…, done=…, total=…, …) 로 진행률을 알린다.

    `lower_long5_filter` : 🧱 직하위 장기 5선(111~555) 역배열 스위치(안전픽·기본 ON).
    `use_team_rev`·`use_team_h_rev` : 🚀 C12 업그레이드 3·4번(1·0번팀·하팀 역배열) 스위치.
    """
    t0 = time.time()
    date_iso = str(date_iso)[:10]
    dt.date.fromisoformat(date_iso)          # 형식 검증

    def rep(**kw):
        if report:
            report(**kw)

    rep(phase="list", done=0, total=0)
    sel, meta, daily = pick_targets(date_iso, mode=mode, limit=limit,
                                    report=rep, should_stop=should_stop)
    if meta.get("stopped"):
        return {"ok": False, "stopped": True, "error": "중지되었습니다"}
    if not sel:
        return {"ok": False, "error": "그 날짜에 조건을 만족하는 종목이 없습니다", "meta": meta}

    today = dt.datetime.now(KST).date()
    day_gap = _trading_days_between(dt.date.fromisoformat(date_iso), today)

    rows, done, total = [], 0, len(sel)
    rep(phase="judge", done=0, total=total)
    with ThreadPoolExecutor(max_workers=4) as ex:
        futs = {ex.submit(judge_stock, s, date_iso, day_gap, daily.get(s["code"]),
                          lower_long5_filter, use_team_rev, use_team_h_rev): s
                for s in sel}
        for fu in as_completed(futs):
            try:
                r = fu.result()
            except Exception as e:  # noqa: BLE001
                s = futs[fu]
                r = {"code": s["code"], "name": s["name"], "market": s["market"],
                     "error": type(e).__name__, "tfs_map": {}, "entry": s.get("close")}
            rows.append(r)
            done += 1
            caught = len([x for x in rows if any(v.get("hit") for v in (x.get("tfs_map") or {}).values())])
            rep(phase="judge", done=done, total=total, caught=caught,
                eta_s=int((time.time() - t0) / max(1, done) * (total - done)))
            if should_stop and should_stop():
                return {"ok": False, "stopped": True, "error": "중지되었습니다",
                        "partial": _payload(date_iso, mode, meta, rows, t0)}

    payload = _payload(date_iso, mode, meta, rows, t0)
    return payload


def _payload(date_iso, mode, meta, rows, t0):
    ok_rows = [r for r in rows if r.get("tfs_map")]
    caught = [r for r in ok_rows if any(v.get("hit") for v in r["tfs_map"].values())]
    caught.sort(key=lambda r: (-(r.get("max_return_pct") or -999)))
    summary = aggregate(ok_rows)
    best = None
    ranked = [s for s in summary if s["status"] == "ok" and s["avg_ret"] is not None]
    if ranked:
        best = max(ranked, key=lambda s: (s["avg_ret"], s["win_rate"] or 0))["tf"]
    for s in summary:
        s["best"] = (s["tf"] == best)
    return {
        "ok": True,
        "date": date_iso,
        "mode": meta.get("mode") or mode,
        "cut": "15:30",
        "created_at": dt.datetime.now(KST).isoformat(timespec="seconds"),
        "elapsed_s": int(time.time() - t0),
        "universe": meta,
        "scanned": len(ok_rows),
        "failed": len([r for r in rows if not r.get("tfs_map")]),
        "caught_total": len(caught),
        "overall": summarize(ok_rows),
        "summary": summary,
        "best": best,
        "stocks": [{
            "code": r["code"], "name": r["name"], "market": r["market"],
            "entry": r.get("entry"), "current_price": r.get("current_price"),
            "return_pct": r.get("return_pct"), "max_return_pct": r.get("max_return_pct"),
            "max_drawdown_pct": r.get("max_drawdown_pct"),
            "chg": r.get("chg"),
            "daily_align": r.get("daily_align"),
            "ma5": r.get("ma5"), "ma20": r.get("ma20"), "ma60": r.get("ma60"),
            "rec": None if r.get("rec") is None else int(r["rec"]),
            "domino": r.get("domino"),
            "domino_tfs": r.get("domino_tfs") or [],
            "ultra": (None if r.get("ultra") is None else int(r["ultra"])),
            "ultra_raw": (None if r.get("ultra_raw") is None else int(r["ultra_raw"])),
            "daily_support": r.get("daily_support"),
            "daily_gap_pct": r.get("daily_gap_pct"),
            "htf": r.get("htf") or {},
            "tv_eok": r.get("tv_eok"),
            "tfs": [lab for lab in TF_ORDER if (r["tfs_map"].get(lab) or {}).get("hit")],
            "pairs": {lab: (r["tfs_map"].get(lab) or {}).get("pairs") or []
                      for lab in TF_ORDER
                      if (r["tfs_map"].get(lab) or {}).get("hit")},
            "supported": [lab for lab in TF_ORDER if (r["tfs_map"].get(lab) or {}).get("ok")],
        } for r in caught],
        "errors": [{"code": r["code"], "name": r.get("name"), "error": r.get("error")}
                   for r in rows if r.get("error")][:10],
    }
