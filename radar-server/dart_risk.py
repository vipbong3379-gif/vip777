"""🧾 재무·공시(DART) 위험 필터 — 네이버 증권 모바일 공식 JSON 기반.

김규봉님 요청(2026-12-18 — 어제 영상 기준)
  "재무·공시가 위험한 종목은 👑 대장주 카드에 경고 배지를 달고, 🚀 3번 자동매매는 아예 사지 않게"

무엇을 읽나 (외부 API 키 불필요 · 네이버 증권 모바일 공식 JSON 2종)
  1) 연간 재무 — `m.stock.naver.com/api/stock/{code}/finance/annual`
     · `financeInfo.trTitleList` 중 `isConsensus == "N"`(확정 결산)만 본다.
     · `영업이익` 행이 **최근 2개년 이상 연속 마이너스(<0)** → `연속적자`
  2) 최근 공시 20건 — `m.stock.naver.com/api/stock/{code}/disclosure?pageSize=20&page=1`
     · 최근 **60일 이내** `title` 만 검사 (`종속회사`가 제목에 있으면 자회사 공시로 보고 건너뜀)
       - `유상증자`(철회 제외) → `유상증자` (운영자금·채무상환·제3자배정 표시)
       - `전환사채`·`신주인수권부사채`·`교환사채`·`전환가액조정` → `CB/BW`
       - `감사의견`·`의견거절`·`감사범위제한`·`관리종목`·`상장폐지`·`상장적격성`·`불성실공시` → `감사·관리`
       - `사업목적` 또는 (`정관`+`변경`+`목적`) → `사업목적`

서버(512MB RAM) 원칙
  · 종목당 **12시간 캐시** — 메모리 + 파일(`data/dart_risk_cache.json`, 최대 500종목).
  · HTTP 예산은 **종목당 합계 3초** — 재무 호출 뒤 남은 시간만 공시 호출에 쓴다.
  · 네트워크·파싱 실패는 **조용히 안전 통과(미확인)** — 매매를 막거나 앱이 죽지 않는다.
  · 매수 순간 게이트(`is_blocked`)는 **캐시만 본다(0ms)** — 감시 풀 200종목은
    `warmup()` 이 백그라운드 스레드에서 동시 4개씩 천천히 미리 채워 둔다.

이 모듈은 화면(server.py)과 분리돼 있다 — 테스트는 `set_fetcher()` 로 네트워크 없이 돈다.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import threading
import time

try:                                   # 서버에는 requests 가 있고, 테스트는 없어도 돈다
    import requests
except Exception:                      # noqa: BLE001
    requests = None

KST = dt.timezone(dt.timedelta(hours=9))

FIN_URL = "https://m.stock.naver.com/api/stock/{code}/finance/annual"
DISC_URL = "https://m.stock.naver.com/api/stock/{code}/disclosure?pageSize=20&page=1"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile",
    "Referer": "https://m.stock.naver.com/",
    "Accept": "application/json",
}

CACHE_TTL_S = 12 * 3600                # 성공 캐시 12시간
PARTIAL_TTL_S = 30 * 60                # 한쪽만 성공 — 30분 뒤 다시 시도
FAIL_TTL_S = 5 * 60                    # 실패(미확인)는 5분만 기억(메모리만)
CACHE_MAX = 500                        # 파일·메모리 최대 종목 수
DISC_DAYS = 60                         # 최근 공시 검사 창(일)
HTTP_BUDGET_S = 3.0                    # 종목당(재무 + 공시) 합계 상한
REQ_TIMEOUT_S = 2.0                    # 요청 하나 상한(남은 예산 안에서 더 줄인다)
MIN_REQ_TIMEOUT_S = 0.25
WARM_WORKERS = 4                       # 사전 워밍업 동시 조회 수
WARM_GAP_S = 0.3                       # 배치 사이 대기 — 천천히
SAVE_GAP_S = 1.0                       # 파일 저장 최소 간격

BADGE_ORDER = ("연속적자", "유상증자", "CB/BW", "감사·관리", "사업목적")

PAID_WORDS = ("유상증자",)
PAID_TAGS = ("운영자금", "채무상환", "제3자배정")
CB_WORDS = ("전환사채", "신주인수권부사채", "교환사채", "전환가액조정")
AUDIT_WORDS = ("감사의견", "의견거절", "감사범위제한", "관리종목", "상장폐지",
               "상장적격성", "불성실공시")

_DATA_DIR = ""
_loaded_path = ""
_lock = threading.RLock()
_cache = {}                            # code -> {"ts": epoch, "ttl": s, "data": result, "persist": bool}
_dirty = {"on": False, "ts": 0.0}
_fetcher = None                        # 테스트·대역: fn(code) -> (finance_json, disclosure_json)

# 사전 워밍업 상태
_warm_lock = threading.Lock()
_warm_queue = []                       # 대기 코드(선입선출)
_warm_pending = set()
_warm_thread = None
_warm_stats = {"done": 0, "fail": 0}


# ================================================================ 경로·캐시
def set_data_dir(path):
    """서버가 자기 DATA_DIR 을 넘긴다(환경변수·기본 경로보다 우선)."""
    global _DATA_DIR
    _DATA_DIR = str(path or "")


def _data_dir():
    if _DATA_DIR:
        return _DATA_DIR
    return os.environ.get("DATA_DIR") or os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "data")


def cache_path():
    return os.path.join(_data_dir(), "dart_risk_cache.json")


def set_fetcher(fn):
    """조회를 바꿔 끼운다 — `fn(code) -> (finance_json, disclosure_json)`. 테스트 전용."""
    global _fetcher
    _fetcher = fn


def clear_cache():
    """메모리 캐시를 비운다(테스트·초기화). 디스크 파일은 다음 저장 때 덮어쓴다."""
    global _loaded_path
    with _lock:
        _cache.clear()
        _dirty.update(on=False, ts=0.0)
        _loaded_path = ""
    with _warm_lock:
        _warm_queue.clear()
        _warm_pending.clear()


def _load_disk_locked():
    """현재 DATA_DIR 의 캐시 파일을 메모리로 — 경로가 바뀌면 새로 읽는다."""
    global _loaded_path
    path = cache_path()
    if _loaded_path == path:
        return
    _loaded_path = path
    _cache.clear()
    try:
        with open(path, encoding="utf-8") as f:
            doc = json.load(f) or {}
        items = doc.get("items") if isinstance(doc, dict) else None
        if isinstance(items, dict):
            for code, e in items.items():
                if not isinstance(e, dict):
                    continue
                data = e.get("data")
                if not isinstance(data, dict):
                    continue
                _cache[str(code)] = {"ts": float(e.get("ts") or 0.0),
                                     "ttl": float(e.get("ttl") or CACHE_TTL_S),
                                     "data": data, "persist": True}
    except Exception:                  # noqa: BLE001 — 파일이 없거나 깨졌으면 빈 캐시로
        _cache.clear()


def _prune_locked():
    """최대 500종목 — 오래된 것부터 버린다."""
    if len(_cache) <= CACHE_MAX:
        return
    keep = sorted(_cache.items(), key=lambda kv: float(kv[1].get("ts") or 0.0), reverse=True)
    for code, _e in keep[CACHE_MAX:]:
        _cache.pop(code, None)


def _save_disk_locked(force=False):
    if not _dirty["on"]:
        return
    now = time.time()
    if not force and (now - float(_dirty["ts"] or 0.0)) < SAVE_GAP_S:
        return
    items = {c: {"ts": e["ts"], "ttl": e["ttl"], "data": e["data"]}
             for c, e in _cache.items() if e.get("persist", True)}
    path = cache_path()
    tmp = path + ".tmp"
    try:
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"version": 1, "saved_at": now, "items": items},
                      f, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp, path)
        _dirty.update(on=False, ts=now)
    except Exception:                  # noqa: BLE001 — 캐시 저장 실패는 매매를 막지 않는다
        try:
            os.remove(tmp)
        except Exception:              # noqa: BLE001
            pass


def _remember(code, result, ttl, persist=True):
    now = time.time()
    with _lock:
        _load_disk_locked()
        _cache[str(code)] = {"ts": now, "ttl": float(ttl), "data": result,
                             "persist": bool(persist)}
        if persist:
            _prune_locked()
            _dirty.update(on=True)
        _save_disk_locked(force=False)


def _cache_get(code, now_ts=None):
    now_ts = time.time() if now_ts is None else now_ts
    with _lock:
        _load_disk_locked()
        e = _cache.get(str(code))
        if not e:
            return None
        if now_ts - float(e.get("ts") or 0.0) > float(e.get("ttl") or CACHE_TTL_S):
            return None
        return dict(e.get("data") or {})


# ================================================================ 파싱
def _to_num(v):
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    t = str(v).replace(",", "").replace(" ", "").strip()
    if t in ("", "-", "N/A", "NA"):
        return None
    try:
        return float(t)
    except ValueError:
        return None


def parse_finance(payload):
    """연간 재무 JSON → `{consec_loss, years, count, reasons}`.

    확정 결산(`isConsensus == "N"`)만 최신순으로 훑어 **최근 2개년 이상 연속 영업적자**면
    `consec_loss=True`. 흑자로 돌아선 해가 하나라도 위에 있으면 연속은 끊긴다.
    """
    out = {"consec_loss": False, "years": [], "count": 0, "reasons": []}
    info = payload.get("financeInfo") if isinstance(payload, dict) else None
    if not isinstance(info, dict):
        info = payload if isinstance(payload, dict) else {}
    titles = info.get("trTitleList") or []
    confirmed = [t for t in titles if isinstance(t, dict)
                 and str(t.get("isConsensus") or "").upper() == "N"]

    def _key(t):
        return str(t.get("key") or t.get("title") or "")
    confirmed.sort(key=_key)

    row = None
    for r in info.get("rowList") or []:
        if not isinstance(r, dict):
            continue
        name = str(r.get("title") or "").replace(" ", "").strip()
        if name == "영업이익":
            row = r
            break
    if row is None:                    # "영업이익(손실)" 같은 표기 — 이익률만 빼고
        for r in info.get("rowList") or []:
            if not isinstance(r, dict):
                continue
            name = str(r.get("title") or "").replace(" ", "").strip()
            if name.startswith("영업이익") and "률" not in name:
                row = r
                break
    if row is None:
        return out

    cols = row.get("columns") or {}
    series = []
    for t in confirmed:
        col = cols.get(t.get("key")) or {}
        val = _to_num(col.get("value") if isinstance(col, dict) else col)
        if val is None:
            continue
        yr = str(t.get("title") or "").strip().rstrip(".")[:4]
        if not yr.isdigit():
            yr = str(t.get("key") or "")[:4]
        series.append((yr, val))
    series.sort(key=lambda x: x[0], reverse=True)      # 최신 연도 먼저

    run = []
    for yr, val in series:
        if val < 0:
            run.append(yr)
        else:
            break
    if len(run) >= 2:
        ys = list(reversed(run))                       # 오래된 연도 → 최신
        n = len(ys)
        label = "·".join(ys) if n <= 3 else f"{ys[0]}~{ys[-1]}"
        out.update({"consec_loss": True, "years": ys, "count": n,
                    "reasons": [f"{label} {n}년 연속 영업적자"]})
    return out


def _parse_dt(v):
    s = str(v or "").strip()
    if not s:
        return None
    try:
        d = dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=KST)
    return d.astimezone(KST)


def parse_disclosure(items, now=None, days=DISC_DAYS):
    """최근 공시 목록 → `{paid_cap, cb_bw, audit_warn, biz_purpose, hits, reasons}`.

    `now` 기준 `days`(60)일 이내 공시 제목만 본다. 오래된 공시는 세지 않는다.
    """
    now = now or dt.datetime.now(KST)
    if now.tzinfo is None:
        now = now.replace(tzinfo=KST)
    now = now.astimezone(KST)
    if isinstance(items, dict):
        items = (items.get("items") or items.get("disclosures")
                 or items.get("list") or items.get("data") or [])
    cutoff = now - dt.timedelta(days=int(days))

    flags = {"paid_cap": False, "cb_bw": False, "audit_warn": False, "biz_purpose": False}
    hits = {"paid_cap": [], "cb_bw": [], "audit_warn": [], "biz_purpose": []}
    seen = set()
    for it in items or []:
        if not isinstance(it, dict):
            continue
        title = str(it.get("title") or "").strip()
        when = _parse_dt(it.get("datetime") or it.get("date") or it.get("dt"))
        if not title or when is None:
            continue
        if when < cutoff:
            continue
        # 종속회사(자회사) 주요경영사항 공시는 본사 위험으로 보지 않는다
        #   예: `유상증자결정(종속회사의 주요경영사항)` → 자회사 유상증자
        #   본사 자신의 감사의견·관리종목·상장폐지·유상증자 등은 제목에 `종속회사`가 없어 그대로 탐지된다.
        if "종속회사" in title:
            continue
        key = (title, str(it.get("datetime") or when.isoformat()))
        if key in seen:
            continue
        seen.add(key)
        stamp = when.strftime("%m-%d")
        reason = f"{stamp} {title[:70]}"

        if any(w in title for w in PAID_WORDS) and "철회" not in title:
            flags["paid_cap"] = True
            tags = [w for w in PAID_TAGS if w in title]
            hits["paid_cap"].append({"reason": reason,
                                     "tags": tags, "date": when.strftime("%Y-%m-%d")})
        if any(w in title for w in CB_WORDS):
            flags["cb_bw"] = True
            hits["cb_bw"].append({"reason": reason, "date": when.strftime("%Y-%m-%d")})
        if any(w in title for w in AUDIT_WORDS):
            flags["audit_warn"] = True
            hits["audit_warn"].append({"reason": reason, "date": when.strftime("%Y-%m-%d")})
        if "사업목적" in title or ("정관" in title and "변경" in title and "목적" in title):
            flags["biz_purpose"] = True
            hits["biz_purpose"].append({"reason": reason, "date": when.strftime("%Y-%m-%d")})

    reasons = []
    for k in ("paid_cap", "cb_bw", "audit_warn", "biz_purpose"):
        fresh = sorted(hits[k], key=lambda x: x.get("date") or "", reverse=True)
        hits[k] = fresh[:3]
        for x in hits[k]:
            if x["reason"] not in reasons:
                reasons.append(x["reason"])
    out = dict(flags)
    out.update({"hits": hits, "reasons": reasons})
    return out


# ================================================================ 조회
def _http_json(url, timeout):
    if requests is None:
        raise RuntimeError("requests 없음")
    r = requests.get(url, timeout=max(MIN_REQ_TIMEOUT_S, float(timeout)), headers=HEADERS)
    if getattr(r, "status_code", 200) != 200:
        raise RuntimeError(f"HTTP {r.status_code}")
    return r.json()


def _fetch_raw(code):
    """`(finance_json, disclosure_json, errs)` — 실패한 쪽은 None. 예외를 올리지 않는다."""
    errs = []
    if _fetcher is not None:
        try:
            got = _fetcher(code)
            if isinstance(got, tuple) and len(got) == 2:
                fin, disc = got[0], got[1]
            elif isinstance(got, dict):
                fin, disc = got.get("finance"), got.get("disclosure")
            else:
                fin, disc = None, None
            if fin is None:
                errs.append("finance 없음")
            if disc is None:
                errs.append("disclosure 없음")
            return fin, disc, errs
        except Exception as e:         # noqa: BLE001 — 대역도 실패는 실패로
            errs.append(f"{type(e).__name__}: {str(e)[:80]}")
        return None, None, errs

    t0 = time.time()
    fin, disc = None, None
    try:
        fin = _http_json(FIN_URL.format(code=code), min(REQ_TIMEOUT_S, HTTP_BUDGET_S))
    except Exception as e:             # noqa: BLE001
        errs.append(f"finance {type(e).__name__}: {str(e)[:80]}")
    left = HTTP_BUDGET_S - (time.time() - t0)
    if left >= MIN_REQ_TIMEOUT_S:
        try:
            disc = _http_json(DISC_URL.format(code=code), min(REQ_TIMEOUT_S, left))
        except Exception as e:         # noqa: BLE001
            errs.append(f"disclosure {type(e).__name__}: {str(e)[:80]}")
    else:
        errs.append("disclosure 시간 예산 초과")
    return fin, disc, errs


def _result(badges, reasons, now_dt, **extra):
    badges = [b for b in BADGE_ORDER if b in badges]
    out = {"ok": True, "risky": bool(badges), "badges": badges,
           "reasons": list(reasons), "checked_at": now_dt.isoformat(timespec="seconds")}
    out.update(extra)
    return out


def _fallback(now_dt, why=""):
    """미확인 — 안전하게 위험 아님으로 통과(매매를 막지 않는다)."""
    res = _result([], [], now_dt, fallback=True)
    if why:
        res["error"] = why[:160]
    return res


def check_risk(code, now=None, fresh=False):
    """종목 하나의 재무·공시 위험 — `{ok, risky, badges, reasons, checked_at, ...}`.

    · 캐시(12시간)가 있으면 그대로 돌려준다(`fresh=True` 면 무시).
    · 네트워크·파싱 실패는 **안전 폴백**: `ok=True, risky=False, fallback=True`.
    · 한쪽만 성공하면 성공한 쪽만으로 판정하고 30분 뒤 다시 본다.
    """
    code = str(code or "").strip()
    now_dt = now or dt.datetime.now(KST)
    if now_dt.tzinfo is None:
        now_dt = now_dt.replace(tzinfo=KST)
    if not code:
        return _fallback(now_dt, "종목코드 없음")
    if not fresh:
        hit = _cache_get(code)
        if hit is not None:
            return hit

    fin, disc, errs = _fetch_raw(code)
    if fin is None and disc is None:
        res = _fallback(now_dt, "; ".join(errs))
        _remember(code, res, FAIL_TTL_S, persist=False)
        return res

    badges, reasons, flags = [], [], {}
    try:
        if fin is not None:
            f = parse_finance(fin)
            flags.update({"consec_loss": bool(f.get("consec_loss"))})
            if f.get("consec_loss"):
                badges.append("연속적자")
                reasons.extend(f.get("reasons") or [])
    except Exception as e:             # noqa: BLE001 — 파싱 실패는 그 항목만 버린다
        errs.append(f"finance parse {type(e).__name__}: {str(e)[:80]}")
        flags["consec_loss"] = False
    try:
        if disc is not None:
            d = parse_disclosure(disc, now=now_dt)
            flags.update({"paid_cap": bool(d.get("paid_cap")),
                          "cb_bw": bool(d.get("cb_bw")),
                          "audit_warn": bool(d.get("audit_warn")),
                          "biz_purpose": bool(d.get("biz_purpose"))})
            for badge, key in (("유상증자", "paid_cap"), ("CB/BW", "cb_bw"),
                               ("감사·관리", "audit_warn"), ("사업목적", "biz_purpose")):
                if d.get(key):
                    badges.append(badge)
                    for h in (d.get("hits") or {}).get(key) or []:
                        r = h.get("reason") if isinstance(h, dict) else str(h)
                        if r and r not in reasons:
                            reasons.append(r)
    except Exception as e:             # noqa: BLE001
        errs.append(f"disclosure parse {type(e).__name__}: {str(e)[:80]}")

    extra = {"flags": flags}
    if errs:
        extra["partial"] = True
        extra["error"] = "; ".join(errs)[:160]
    res = _result(badges, reasons[:8], now_dt, **extra)
    ttl = PARTIAL_TTL_S if errs else CACHE_TTL_S
    _remember(code, res, ttl, persist=True)
    return res


# ================================================================ 매수 게이트·화면 요약
def risk_summary(code):
    """화면·요약용 — 캐시만 본다. 없으면 백그라운드 조회를 걸고 빈 요약."""
    code = str(code or "").strip()
    hit = _cache_get(code) if code else None
    if hit is None:
        if code:
            warmup([code])
        return {"risky": False, "badges": [], "reasons": []}
    return {"risky": bool(hit.get("risky")), "badges": list(hit.get("badges") or []),
            "reasons": list(hit.get("reasons") or [])}


def is_blocked(code):
    """매수 직전 게이트 — **캐시만 본다(0ms)**. 미확인은 안전 통과(False)."""
    code = str(code or "").strip()
    if not code:
        return False
    hit = _cache_get(code)
    if hit is None:
        warmup([code])
        return False
    return bool(hit.get("risky"))


def attach(rows, code_key="code"):
    """종목 행들에 `risky`·`risk_badges`·`risk_reasons` 를 붙인다(캐시만 · 없으면 워밍업 예약)."""
    rows = [r for r in (rows or []) if isinstance(r, dict)]
    if not rows:
        return rows
    miss = []
    now_ts = time.time()
    for r in rows:
        code = str(r.get(code_key) or "").strip()
        hit = _cache_get(code, now_ts) if code else None
        if hit is None:
            r["risky"] = False
            r["risk_badges"] = []
            r["risk_reasons"] = []
            if code and code not in miss:
                miss.append(code)
        else:
            r["risky"] = bool(hit.get("risky"))
            r["risk_badges"] = list(hit.get("badges") or [])
            r["risk_reasons"] = list(hit.get("reasons") or [])
    if miss:
        warmup(miss)
    return rows


# ================================================================ 사전 워밍업
def warmup(codes):
    """감시 풀을 백그라운드 스레드에서 동시 4개씩 천천히 미리 캐시에 채운다."""
    global _warm_thread
    now_ts = time.time()
    added = 0
    with _warm_lock:
        for c in codes or []:
            c = str(c or "").strip()
            if not c or c in _warm_pending:
                continue
            if _cache_get(c, now_ts) is not None:
                continue
            _warm_pending.add(c)
            _warm_queue.append(c)
            added += 1
        if not added:
            return 0
        if _warm_thread is None or not _warm_thread.is_alive():
            th = threading.Thread(target=_warm_run, name="dart-risk-warm", daemon=True)
            _warm_thread = th
            th.start()
    return added


def _warm_one(code):
    try:
        res = check_risk(code, fresh=True)
        if res.get("fallback"):
            _warm_stats["fail"] += 1
        else:
            _warm_stats["done"] += 1
    except Exception:                  # noqa: BLE001
        _warm_stats["fail"] += 1
    finally:
        with _warm_lock:
            _warm_pending.discard(code)


def _warm_run():
    global _warm_thread
    try:
        while True:
            with _warm_lock:
                if not _warm_queue:
                    break
                batch = [_warm_queue.pop(0) for _ in range(min(WARM_WORKERS, len(_warm_queue)))]
            ths = [threading.Thread(target=_warm_one, args=(c,), daemon=True) for c in batch]
            for t in ths:
                t.start()
            for t in ths:
                t.join()
            if WARM_GAP_S > 0:
                time.sleep(WARM_GAP_S)
    finally:
        with _warm_lock:
            _warm_thread = None
        with _lock:
            if _dirty["on"]:
                _save_disk_locked(force=True)


def warm_stats():
    """진단용 — 워밍업 완료·실패 수와 대기열 길이."""
    with _warm_lock:
        q = len(_warm_queue) + len(_warm_pending)
    return {"done": int(_warm_stats["done"]), "fail": int(_warm_stats["fail"]),
            "pending": q, "alive": bool(_warm_thread and _warm_thread.is_alive())}
