"""8가중 이평선 짝선 종가배팅 계산 엔진.

- 야후 파이낸스에서 일봉(15년) + 60/30/15/5분봉(+1분봉 7일)을 받아
  (10분봉은 5분봉에서, 3분봉은 1분봉에서, 주봉은 일봉에서 자체 집계)
- 8가중 이평선(거래량 x 모멘텀/추세/방향 가중)을 계산하고
- 9개 타임프레임(주↔일 5배수, 일↔120 6배수, 120↔60·60↔30·30↔15·10↔5 2배수,
  15↔10 1.5배수, 5↔3 5/3배수, 3↔1 3배수)의 짝선(상위TF N ↔ 하위TF kN)
  포착 여부를 판정한다.
- 15↔10·5↔3 처럼 배수가 소수점이면 하위봉 이평 길이가 16.5·18.33 처럼 소수가 되고,
  그 값은 floor(N)봉·ceil(N)봉 8가중 이평을 frac 비율로 선형 보간해 계산한다.

외부 의존성: requests 만 사용.
"""

from __future__ import annotations

import bisect
import re
import datetime as _dt
import json
import math
import os
import threading
import time
from array import array as _array
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests

KST = _dt.timezone(_dt.timedelta(hours=9))

# 상위봉 이평 길이 14단 — 모든 짝이 같은 상위 11~555 를 쓴다
BASE_NS = (11, 22, 33, 44, 55, 66, 77, 88, 99, 111, 222, 333, 444, 555)


def _ratio_pairs(k):
    """상위 n ↔ 하위 n*k. k 가 소수 배수면 하위 길이를 소수 2자리까지(정수면 정수)로."""
    out = []
    for n in BASE_NS:
        v = round(n * k, 10)          # 55.00000000000001 같은 부동소수 잔재 제거
        out.append((n, int(v) if abs(v - round(v)) < 1e-9 else round(v, 2)))
    return out


# 120↔60 · 60↔30 · 30↔15 · 10↔5 (2배수)
PAIRS = _ratio_pairs(2)
PAIRS_12 = PAIRS[:12]          # 333↔666 까지 (30분봉 60일 한계)
# 15분봉↔10분봉 (1.5배수) — 15/10 = 1.5 → 11↔16.5, 22↔33, 33↔49.5 …
PAIRS_15_10 = _ratio_pairs(1.5)
# 5분봉↔3분봉 (5/3배수 ≈ 1.6667) — 11↔18.33, 22↔36.67, 33↔55 … 555↔925
PAIRS_5_3 = _ratio_pairs(5 / 3)
# 3분봉↔1분봉 (3배수) — 초단타용
PAIRS_3_1 = _ratio_pairs(3)

# 타임프레임별 짝 목록 — 배수가 2배가 아닌 곳만 따로 쓴다
PAIRS_BY_TF = {"15_10": PAIRS_15_10, "5_3": PAIRS_5_3, "3_1": PAIRS_3_1}


def pairs_for_tf(label, hi_min=None, lo_min=None):
    """타임프레임 라벨('15_10' 등) 또는 (상위분, 하위분) → 그 짝에 맞는 14쌍."""
    p = PAIRS_BY_TF.get(label)
    if p is not None:
        return p
    if hi_min is not None and lo_min:
        for _key, lab, h, lo in TF_SPECS:
            if (h, lo) == (hi_min, lo_min):
                return PAIRS_BY_TF.get(lab, PAIRS)
    return PAIRS

# 주봉↔일봉 (5배수)
PAIRS_W = _ratio_pairs(5)
# 일봉↔120분 (6배수) — 120분봉(~750봉) 한계로 111↔666 10쌍까지
PAIRS_D = _ratio_pairs(6)
PAIRS_D_10 = PAIRS_D[:10]

SHORT_MAX = 99  # 단기 그룹: 11~99

RANGE_MISMATCH_NOTE = "야후 60일(약 720봉) 제한 — 키움 API 연동 시 지원"
NOTE_30M_60D = "30분봉 60일 한계 — 키움 API 연동 시 지원"
NOTE_120M = "120분봉 60일 한계 — 키움 API 연동 시 지원"
NOTE_120M_KC = "120분봉 한계 (키움 60분봉 3페이지 = 1,340봉)"
NOTE_YH_1M = "야후 1분봉 7일 제한 — 키움 API 연동 시 지원"

# 타임프레임 쌍 정의: 키, 라벨, 상위봉 길이(분), 하위봉 길이(분)
TF_SPECS = (
    ("tf_w_d", "w_d", 7 * 24 * 60, 24 * 60),
    ("tf_d_120", "d_120", 24 * 60, 120),
    ("tf_120_60", "120_60", 120, 60),
    ("tf_60_30", "60_30", 60, 30),
    ("tf_30_15", "30_15", 30, 15),
    ("tf_15_10", "15_10", 15, 10),
    ("tf_10_5", "10_5", 10, 5),
    ("tf_5_3", "5_3", 5, 3),
    ("tf_3_1", "3_1", 3, 1),
)
TF_LABELS = {k: lab for k, lab, _h, _l in TF_SPECS}

SESSION_OPEN_MIN = 9 * 60      # 09:00
SESSION_LAST_10M = 380         # 15:20 — 정규장 마지막 10분봉(15:20~15:30 단일가). 이후는 15:30·15:40 …
DAY_MIN = 24 * 60              # 일봉 길이(분) — 이 이상은 '분봉'이 아니다(주봉 포함)

UA = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/122.0 Safari/537.36",
    "Accept": "application/json,text/plain,*/*",
}

_session = None


def _sess():
    global _session
    if _session is None:
        s = requests.Session()
        s.headers.update(UA)
        _session = s
    return _session


# ---------------------------------------------------------------- data fetch
def yahoo_symbol(code: str, market: str) -> str:
    suffix = "KQ" if market == "KOSDAQ" else "KS"
    return f"{code}.{suffix}"


def fetch_bars(symbol: str, interval: str, rng: str, timeout: float = 4.5,
               max_attempts: int = 3, deadline: float | None = None):
    """야후 60m/30m 차트 -> ascending list of dict(o,h,l,c,v,t)."""
    host = "query1"
    attempt = 0
    last_err = None
    while attempt < max_attempts:
        if deadline is not None:
            left = deadline - time.time()
            if left < 0.6 and attempt > 0:
                break
            timeout = max(0.8, min(timeout, left))
        host = "query1" if attempt % 2 == 0 else "query2"
        url = (f"https://{host}.finance.yahoo.com/v8/finance/chart/{symbol}"
               f"?interval={interval}&range={rng}&includePrePost=false")
        try:
            r = _sess().get(url, timeout=timeout)
            if r.status_code != 200:
                last_err = f"HTTP {r.status_code}"
                attempt += 1
                continue
            res = r.json()["chart"]["result"][0]
            ts = res.get("timestamp") or []
            q = res["indicators"]["quote"][0]
            out = []
            for i, t in enumerate(ts):
                c = q["close"][i]
                h = q["high"][i]
                lo = q["low"][i]
                if c is None or h is None or lo is None:
                    continue
                o = q["open"][i] if q["open"][i] is not None else c
                v = q["volume"][i] or 0
                out.append({"t": int(t), "o": float(o), "h": float(h),
                            "l": float(lo), "c": float(c), "v": float(v)})
            if not out:
                last_err = "empty"
                attempt += 1
                continue
            return out
        except Exception as e:  # noqa: BLE001
            last_err = f"{type(e).__name__}"
            attempt += 1
    raise RuntimeError(f"yahoo fetch failed: {symbol} {interval} ({last_err})")


def bar_completed(t, tf_min, now_ts=None):
    """봉 시작 시각 `t` 의 봉이 **완전히 마감됐는가** — `t + tf*60 <= now`.

    자동매매의 매수 판정은 이 함수로 **직전까지 완전히 마감된 봉**만 본다.
    (진행 중인 반쪽 봉의 종가=현재가로 돌파를 인정하면 시뮬레이션(완성봉)과 달라져
      장중 가짜 돌파·휩소를 실전만 사게 된다 — 2026-12-13 사용자 승인 패치)
    """
    now_ts = int(now_ts if now_ts is not None else time.time())
    try:
        return int(t) + int(tf_min) * 60 <= now_ts
    except (TypeError, ValueError):
        return False


# 🕰️ 창 정렬 대기(`window_ready`)는 4d4f3d4 에서 넣었다가 **제거**했다(2026-12-15 김규봉님 원칙).
#   "5분봉이 끝나고 3분봉이 진행 중이라도 3분봉이 끝나는 걸 기다리면 안 됩니다.
#    기준이 큰 분봉인데 5분봉 캔들이 끝나는 순간만 판정되면 됩니다."
#   진행 중인 반쪽 봉은 `completed_bars()` 가 이미 빼므로, 상위 봉이 마감된 순간
#   그 시점까지 마감된 하위 봉으로 바로 판정한다(2분을 더 기다리지 않는다).


def completed_bars(bars, tf_min, now_ts=None):
    """진행 중인 마지막 봉을 뺀 목록 — 분봉(tf<1일)만 자른다.

    일봉·주봉은 그대로 둔다(오늘 일봉을 빼는 것은 전략 규칙이 아니라 별도 문제이고,
    `daily_align`·`daily_support` 는 지금까지처럼 오늘 봉을 포함해 판정한다).
    """
    rows = list(bars or [])
    try:
        tf = int(tf_min)
    except (TypeError, ValueError):
        return rows
    if tf <= 0 or tf >= DAY_MIN:
        return rows
    return [b for b in rows if bar_completed((b or {}).get("t"), tf, now_ts)]


# ------------------------------------------- 51종 점수용 5분봉 보관
#  스캔(키움·야후)이 이미 받아 둔 5분봉을 종목별로 짧게 남겨 둔다 — 진입 게이트가
#  **네트워크를 다시 부르지 않고** 점수를 계산하도록. 봉은 array('d') 로 압축해 둔다
#  (200종목 · 600봉 ≈ 6MB). 값을 새로 받으면 이전 것을 덮어쓴다.
BARS5_MAX = 600                       # ws_feed 5분봉 보관 수와 맞춘다
_BARS5 = {}                           # key -> (last_t, ([t],[o],[h],[l],[c],[v]))
_BARS5_LOCK = threading.Lock()


def _pack_bars(bars):
    rows = list(bars or [])[-BARS5_MAX:]
    arrs = tuple(_array("d") for _ in range(6))
    for b in rows:
        vals = (int(b.get("t") or 0), float(b.get("o") or 0.0), float(b.get("h") or 0.0),
                float(b.get("l") or 0.0), float(b.get("c") or 0.0), float(b.get("v") or 0.0))
        for i, val in enumerate(vals):
            arrs[i].append(float(val))
    return (int(rows[-1].get("t") or 0), arrs) if rows else (0, arrs)


def _stash_bars5(key, bars, completed_only=False, now_ts=None):
    """방금 받은 5분봉을 종목별로 남긴다(자동매매 판정이면 마감봉만)."""
    try:
        if not key or not bars:
            return
        rows = completed_bars(bars, 5, now_ts) if completed_only else bars
        if not rows:
            return
        packed = _pack_bars(rows)
        keys = [str(key)]
        s = str(key)
        if len(s) > 6 and s[:6].isdigit():      # "005930.KS" → "005930" 도 같이
            keys.append(s[:6])
        with _BARS5_LOCK:
            if len(_BARS5) > 800:
                _BARS5.clear()                  # 메모리 상한 — 비우고 다시 쌓는다
            for k in keys:
                _BARS5[k] = packed
    except Exception:                            # noqa: BLE001 — 보관 실패가 스캔을 막지 않는다
        pass


def bars5_cached(code):
    """보관해 둔 5분봉 → [{t,o,h,l,c,v}] (없으면 []). 네트워크 호출 없음."""
    with _BARS5_LOCK:
        got = _BARS5.get(str(code or ""))
    if not got or not got[1][0]:
        return []
    t, o, h, l, c, v = got[1]
    return [{"t": int(t[i]), "o": o[i], "h": h[i], "l": l[i], "c": c[i], "v": v[i]}
            for i in range(len(t))]


def bars5_from_cache(code):
    """REST 재조회 없이 디스크 캐시(키움 통합차트 5분봉)만 읽는다 — 없으면 []."""
    try:
        got = _kc_cache_get(str(code or ""), "5", ttl=None, min_pages=1)
    except Exception:                            # noqa: BLE001
        return []
    b = (got or [None])[0] if isinstance(got, tuple) else None
    return list(b or [])


def _day(ts: int) -> _dt.date:
    return _dt.datetime.fromtimestamp(ts, KST).date()


# ------------------------------------------------------- 키움 REST 중계 서버
# 통합차트(ka10080, _AL = KRX+NXT)를 서울 중계 서버에서 받아 쓴다.
# 토큰은 프론트엔드에 절대 넣지 않고, 백엔드 환경변수 또는 데이터 폴더의
# relay.json(서버 내부 설정)에서만 읽는다.
# 3분봉은 555↔1110(1,110봉)+당일 240봉 → 2페이지(1,800봉)면 충분.
# 1분봉은 555↔1665(1,665봉)+당일 720봉 → 3페이지(2,700봉)가 필요하다.
KC_TICS = (("60", 3), ("30", 2), ("15", 2), ("10", 2), ("5", 2),
           ("3", 2), ("1", 3))
KC_MIN_PAGES = {"60": 2, "30": 2, "15": 2, "10": 2, "5": 2, "3": 1, "1": 2}
KC_ROWS_PER_PAGE = 900        # ka10080 한 페이지 봉 수

_relay_lock = threading.Lock()
_relay_cfg = {}
_local_chart = None        # 서버가 자기 자신이면 /chart HTTP 왕복 없이 바로 처리


def set_local_chart(fn):
    """radar-server 가 등록: body -> rows. 자기 자신에게 HTTP 하지 않고 바로 계산."""
    global _local_chart
    _local_chart = fn


def _is_local_url(url):
    try:
        m = re.match(r"https?://([^/:]+)", url or "")
        return bool(m) and m.group(1).lower() in ("127.0.0.1", "localhost", "0.0.0.0", "::1")
    except Exception:  # noqa: BLE001
        return False
_kc_lock = threading.Lock()
_kc_next = 0.0
_kc_sweep_at = 0.0
_kc_tl = threading.local()


def relay_config():
    """(url, token) — 중계(같은 서버의 /chart) 주소.

    환경변수 → 데이터 폴더 relay.json/config.json → 코드 옆 relay.json 순.
    단독 앱(radar-server)에서는 자기 자신이 중계이므로 http://127.0.0.1:PORT 로 붙는다.
    """
    with _relay_lock:
        if "v" in _relay_cfg:
            return _relay_cfg["v"]
    url = (os.environ.get("KIWOOM_RELAY_URL") or "").strip().rstrip("/")
    token = (os.environ.get("KIWOOM_RELAY_TOKEN") or "").strip()
    if not (url and token):
        here = os.path.dirname(os.path.abspath(__file__))
        cands = []
        dd = os.environ.get("DATA_DIR")
        if dd:
            cands.append(os.path.join(dd, "relay.json"))
            cands.append(os.path.join(dd, "config.json"))
        cands.append(os.path.join(here, "relay.json"))
        cands.append("/workspace/work/kiwoom_relay_config.json")
        for p in cands:
            try:
                with open(p, encoding="utf-8") as f:
                    cfg = json.load(f)
            except Exception:  # noqa: BLE001
                continue
            url = url or str(cfg.get("host") or "").strip().rstrip("/")
            token = token or str(cfg.get("token") or cfg.get("relay_token") or "").strip()
            if url and token:
                break
    if not url:
        url = "http://127.0.0.1:%s" % (os.environ.get("PORT") or "80")
    with _relay_lock:
        _relay_cfg["v"] = (url, token)
    return url, token


def relay_ready():
    return bool(relay_config()[1])


def _kc_gap():
    try:
        return max(0.05, float(os.environ.get("KIWOOM_RELAY_GAP") or 0.24))
    except Exception:  # noqa: BLE001
        return 0.24


def _kc_reserve(span, deadline=None):
    """중계 서버(=키움 초당 호출제한) 앞에서 호출 시작 간격을 벌린다."""
    global _kc_next
    with _kc_lock:
        now = time.time()
        start = _kc_next if _kc_next > now else now
        if deadline is not None and start > deadline - 0.2:
            raise TimeoutError("relay budget")
        _kc_next = start + span
    d = start - time.time()
    if d > 0:
        time.sleep(d)


def _kc_sess():
    s = getattr(_kc_tl, "s", None)
    if s is None:
        s = requests.Session()
        s.headers.update({"Content-Type": "application/json"})
        _kc_tl.s = s
    return s


def _kc_fatal(msg):
    """재시도해도 소용없는 오류(토큰 거부·경로 없음)."""
    m = (msg or "").lower()
    return any(x in m for x in ("http 401", "http 403", "http 404", "unauthorized"))


def _kc_chart(code, tic, pages, timeout=6.0, attempts=3, deadline=None):
    """중계 서버 /chart 1회(페이지 묶음). rows(최신순) 를 그대로 돌려준다."""
    url, token = relay_config()
    if not token:
        raise RuntimeError("relay 미설정")
    body = {"path": "/api/dostk/chart", "api_id": "ka10080",
            "list_key": "stk_min_pole_chart_qry", "pages": int(pages),
            "payload": {"stk_cd": code, "tic_scope": str(tic), "upd_stkpc_tp": "1"}}
    if _local_chart is not None and _is_local_url(url):
        try:
            return _local_chart(body)          # 속도 제한은 kiwoom 클라이언트가 직접 한다
        except Exception as e:  # noqa: BLE001
            raise RuntimeError(str(e)[:120] or type(e).__name__)
    headers = {"X-Relay-Token": token}
    last = ""
    for i in range(max(1, attempts)):
        span = _kc_gap() * (1.0 + 0.6 * (int(pages) - 1))
        _kc_reserve(span, deadline)
        try:
            r = _kc_sess().post(url + "/chart", json=body, headers=headers, timeout=timeout)
            if r.status_code == 200:
                j = r.json()
                if j.get("ok"):
                    return j.get("rows") or []
                last = str(j.get("error") or "not ok")[:80]
            else:
                body_txt = (r.text or "")[:120]
                last = "429" if "429" in body_txt else f"HTTP {r.status_code}"
        except TimeoutError:
            raise
        except Exception as e:  # noqa: BLE001
            last = type(e).__name__
        if i < max(1, attempts) - 1:
            if _kc_fatal(last):
                break
            if "429" in last:
                time.sleep(0.8 + 0.8 * i)
            else:
                time.sleep(0.15)
    raise RuntimeError(f"{last} {tic}x{pages}")


def _kc_num(v):
    try:
        return abs(float(str(v).replace(",", "").strip()))
    except Exception:  # noqa: BLE001
        return None


def _kc_cache_dir(ns=""):
    base = os.environ.get("DATA_DIR") or os.getcwd()
    p = os.path.join(base, "kcache")
    if ns:
        p = os.path.join(p, ns)
    try:
        os.makedirs(p, exist_ok=True)
    except Exception:  # noqa: BLE001
        return None
    return p


def _kc_cache_ttl():
    try:
        return max(0.0, float(os.environ.get("KIWOOM_CACHE_TTL") or 300))
    except Exception:  # noqa: BLE001
        return 300.0


def _kc_cache_get(code, tic, ttl=None, ns="", min_pages=0, min_bars=0):
    """분봉 파일 캐시(짧은 TTL). 요청이 10초에서 끊겨도 받은 봉은 남겨 재사용한다.

    백테스트는 ns="bt" · 12시간 TTL 로 같은 종목 봉을 여러 날짜에 재사용한다.
    다만 캐시 파일은 (종목, 분봉)만으로 구분되므로 **페이지 수도 함께 저장**하고,
    요청한 페이지(min_pages)보다 짧게 받아 둔 파일은 과거 날짜에 재사용하지 않는다.
    (짧은 최근 캐시를 먼 날짜에 쓰면 봉이 모자라 0봉으로 판정되는 결함 방지)
    """
    if ttl is None:
        ttl = _kc_cache_ttl()
    if ttl <= 0:
        return None
    d = _kc_cache_dir(ns)
    if not d:
        return None
    p = os.path.join(d, f"{code}_{tic}.json")
    try:
        if time.time() - os.path.getmtime(p) > ttl:
            return None
        with open(p, encoding="utf-8") as f:
            raw = json.load(f)
        if min_pages:
            try:
                if int(raw.get("pages") or 0) < int(min_pages):
                    return None
            except Exception:  # noqa: BLE001
                return None
        bars = [{"t": int(a[0]), "o": a[1], "h": a[2], "l": a[3], "c": a[4], "v": a[5]}
                for a in raw.get("bars") or []]
        if not bars:
            return None
        if min_bars and len(bars) < int(min_bars):
            return None
        return bars, str(raw.get("code") or "")
    except Exception:  # noqa: BLE001
        return None


def _kc_cache_put(code, tic, code_used, bars, ns="", pages=0):
    d = _kc_cache_dir(ns)
    if not d or not bars:
        return
    p = os.path.join(d, f"{code}_{tic}.json")
    tmp = p + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"code": code_used, "pages": int(pages or 0), "n": len(bars),
                       "bars": [[b["t"], b["o"], b["h"], b["l"], b["c"], b["v"]] for b in bars]}, f)
        os.replace(tmp, p)
    except Exception:  # noqa: BLE001
        pass
    _kc_cache_sweep(d, ttl_hours=(48 if ns else 1))


def _kc_cache_sweep(d, ttl_hours=1):
    """TTL 넘은 분봉 캐시 파일을 가끔 지운다 (디스크 무한 증가 방지)."""
    global _kc_sweep_at
    now = time.time()
    with _kc_lock:
        if now - _kc_sweep_at < 1800:
            return
        _kc_sweep_at = now
    try:
        for fn in os.listdir(d):
            if not fn.endswith(".json"):
                continue
            fp = os.path.join(d, fn)
            try:
                if now - os.path.getmtime(fp) > 3600 * ttl_hours:
                    os.remove(fp)
            except Exception:  # noqa: BLE001
                pass
    except Exception:  # noqa: BLE001
        pass


def kc_rows_to_bars(rows):
    """키움 분봉 rows(최신순) -> 오름차순 bars. 부호·쉼표 제거, 중복 제거."""
    by_t = {}
    for x in rows or []:
        tm = str(x.get("cntr_tm") or "")
        if len(tm) < 12 or not tm.isdigit():
            continue
        try:
            d = _dt.datetime(int(tm[0:4]), int(tm[4:6]), int(tm[6:8]),
                             int(tm[8:10]), int(tm[10:12]), tzinfo=KST)
        except Exception:  # noqa: BLE001
            continue
        o = _kc_num(x.get("open_pric"))
        h = _kc_num(x.get("high_pric"))
        lo = _kc_num(x.get("low_pric"))
        c = _kc_num(x.get("cur_prc"))
        if o is None or h is None or lo is None or c is None or c <= 0:
            continue
        v = _kc_num(x.get("trde_qty")) or 0.0
        ts = int(d.timestamp())
        prev = by_t.get(ts)
        if prev is None or v >= prev["v"]:
            by_t[ts] = {"t": ts, "o": o, "h": h, "l": lo, "c": c, "v": v}
    return [by_t[k] for k in sorted(by_t)]


def fetch_kiwoom_bars(code, timeout=5.0, deadline=None, tics=None,
                      cache_ttl=None, cache_ns=""):
    """통합차트(_AL) 5개 분봉. NXT 데이터가 없으면 일반 KRX 코드로 1회 재시도.

    반환: (bars dict, source, errors)
      source: "kiwoom_al" (전부 통합) / "kiwoom_krx" (일부 KRX fallback)
    """
    todo = [(t, p) for t, p in (tics or KC_TICS)]

    def grab(cd, tic, pages, attempts=3):
        per_timeout = timeout
        if deadline is not None:
            left = deadline - time.time()
            if left < 0.8:
                raise TimeoutError("deadline")
            per_timeout = max(0.9, min(timeout, left))
        b = kc_rows_to_bars(_kc_chart(cd, tic, pages, timeout=per_timeout,
                                      attempts=attempts, deadline=deadline))
        if len(b) < 30:
            raise ValueError(f"empty{len(b)}")
        # 실제로 받은 봉으로 덮은 페이지 수를 적는다 (중간에 cont-yn 이 끊긴 부분 캐시가
        # '전부 받은 캐시'로 둔갑하지 않게).
        implied = max(1, -(-len(b) // KC_ROWS_PER_PAGE))
        _kc_cache_put(code, tic, cd, b, ns=cache_ns, pages=min(int(pages), implied))
        return b

    def wave(cd, items, attempts=3):
        got, err = {}, {}
        cached = {}
        for tic, pages in items:
            # 받아 둔 페이지가 요청보다 짧으면 백테스트처럼 과거 날짜로 쓰면 안 된다
            c = _kc_cache_get(code, tic, ttl=cache_ttl, ns=cache_ns, min_pages=pages)
            if c:
                cached[tic] = c
        got.update({t: v[0] for t, v in cached.items()})
        live = [(t, p) for t, p in items if t not in cached]
        if not live:
            return got, err
        with ThreadPoolExecutor(max_workers=len(live)) as ex:
            futs = {tic: ex.submit(grab, cd, tic, pages, attempts) for tic, pages in live}
            for tic, fu in futs.items():
                try:
                    got[tic] = fu.result()
                except Exception as e:  # noqa: BLE001
                    err[tic] = e
        return got, err

    def _budget_hit(errs):
        for e in errs.values():
            if isinstance(e, TimeoutError) or "relay budget" in str(e):
                return True
        return False

    bars, errors = {}, []
    got, err = wave(f"{code}_AL", todo, attempts=3)
    bars.update(got)
    for tic, e in err.items():
        errors.append(f"{tic}:{str(e)[:50] or type(e).__name__}")
    if any(_kc_fatal(str(e)) for e in err.values()):
        raise RuntimeError("relay 거부: " + errors[0])
    if _budget_hit(err):
        raise TimeoutError("relay budget")
    retry = [(t, p) for t, p in todo if t in err and not str(err[t]).startswith("empty")]
    if retry:
        got2, err2 = wave(f"{code}_AL", retry, attempts=2)
        bars.update(got2)
        err = {**err, **err2}
        if _budget_hit(err2):
            raise TimeoutError("relay budget")
    krx = [(t, p) for t, p in todo if t not in bars]
    krx_used = False
    if krx:
        got3, err3 = wave(code, krx, attempts=2)
        if _budget_hit(err3):
            raise TimeoutError("relay budget")
        if got3:
            krx_used = True
            bars.update(got3)
    if "60" not in bars:
        raise RuntimeError("; ".join(errors)[:160] or "kiwoom empty")
    if not krx_used:
        for tic in bars:
            c = _kc_cache_get(code, tic, ttl=cache_ttl, ns=cache_ns)
            if c and c[1] and c[1] != f"{code}_AL":
                krx_used = True
                break
    return bars, ("kiwoom_krx" if krx_used else "kiwoom_al"), errors


# ------------------------------------------------------------ 거래대금(일봉)
E8 = 100_000_000.0  # 1억원


def daily_trade_value(bars):
    """일봉 리스트 -> 오늘 거래대금·60일 평균·비율 (억원 단위).

    today_tv_eok  : 최신 거래일 종가 x 거래량
    avg60_tv_eok  : 직전 60거래일(오늘 제외) 종가 x 거래량 평균 (부족하면 가용 일수)
    tv_ratio_60   : today / avg60 x 100
    """
    if not bars:
        return {}
    bars = [b for b in bars if (b.get("v") or 0) > 0 and (b.get("c") or 0) > 0]
    if not bars:
        return {}
    today = bars[-1]
    today_tv = today["c"] * today["v"]
    prev = bars[max(0, len(bars) - 61):-1]
    vals = [b["c"] * b["v"] for b in prev]
    avg = (sum(vals) / len(vals)) if vals else 0.0
    return {
        "today_tv_eok": round(today_tv / E8, 1),
        "avg60_tv_eok": round(avg / E8, 1),
        "tv_ratio_60": (round(today_tv / avg * 100.0, 1) if avg > 0 else None),
        "tv_days": len(vals),
        "tv_day": _day(today["t"]).isoformat(),
    }


def _bucket10(ts):
    """10분봉 격자 시작 시각 — **시계 기준 10분**(09:00·09:10 … 15:20 · 15:30 · 15:40 … 19:50).

    2026-12-12 수정: 예전에는 15:25 이후를 전부 15:20 한 봉으로 몰아서
    통합차트(08:00~20:00)의 애프터장 10분봉(에코프로 12/07 15:45 등)이 사라졌다.
    키움 ka10080 10분봉과 같게 정규장 마지막 봉만 15:20(15:20~15:30 단일가)이고,
    15:30부터는 15:30·15:40 … 19:50 으로 정각 10분씩 나뉜다(프리마켓 08:00~ 도 같은 규칙).
    """
    d = _dt.datetime.fromtimestamp(ts, KST)
    return int(d.replace(minute=(d.minute // 10) * 10, second=0, microsecond=0).timestamp())


def aggregate_week(bars_day):
    """일봉 -> 주봉 (월요일 00:00 시작, 같은 ISO 주끼리 합산).

    야후 주봉은 진행 중인 주의 봉을 마지막 체결 시각으로 찍어 주므로,
    일봉에서 직접 묶어 월~일 구간을 정확히 알 수 있게 한다.
    """
    out = []
    cur = None
    for b in bars_day:
        d = _dt.datetime.fromtimestamp(b["t"], KST).date()
        iso = d.isocalendar()
        key = (iso[0], iso[1])
        if key != cur:
            monday = d - _dt.timedelta(days=d.weekday())
            t0 = int(_dt.datetime.combine(monday, _dt.time(0, 0), tzinfo=KST).timestamp())
            out.append({"t": t0, "o": b["o"], "h": b["h"], "l": b["l"],
                        "c": b["c"], "v": b["v"]})
            cur = key
            continue
        m = out[-1]
        if b["h"] > m["h"]:
            m["h"] = b["h"]
        if b["l"] < m["l"]:
            m["l"] = b["l"]
        m["c"] = b["c"]
        m["v"] += b["v"]
    return out


def aggregate10(bars5):
    """5분봉 -> 10분봉 (09:00, 09:10, … 15:20 · 애프터장 15:30, 15:40 … 19:50 격자)."""
    out = []
    cur = None
    for b in bars5:
        k = _bucket10(b["t"])
        if k != cur:
            out.append({"t": k, "o": b["o"], "h": b["h"], "l": b["l"],
                        "c": b["c"], "v": b["v"]})
            cur = k
            continue
        m = out[-1]
        if b["h"] > m["h"]:
            m["h"] = b["h"]
        if b["l"] < m["l"]:
            m["l"] = b["l"]
        m["c"] = b["c"]
        m["v"] += b["v"]
    return out


def aggregate_grid(bars, span_min=120):
    """같은 날 봉을 그날 첫 봉 시각 기준 격자로 묶는다 (120분: 08+09, 10+11 …).

    봉이 하나 빠져도 격자가 밀리지 않게 시각 기준으로 묶고, 남는 봉은 그대로 둔다.
    """
    if not bars:
        return []
    step = max(1, int(span_min) // 60)
    out = []
    day = None
    first_h = 0
    key = None
    for b in bars:
        d = _day(b["t"])
        h = _dt.datetime.fromtimestamp(b["t"], KST).hour
        if d != day:
            day, first_h, key = d, h, None
        idx = max(0, (h - first_h) // step)
        k = (d, first_h + idx * step)
        if k != key:
            out.append({"t": b["t"], "o": b["o"], "h": b["h"], "l": b["l"],
                        "c": b["c"], "v": b["v"]})
            key = k
            continue
        m = out[-1]
        if b["h"] > m["h"]:
            m["h"] = b["h"]
        if b["l"] < m["l"]:
            m["l"] = b["l"]
        m["c"] = b["c"]
        m["v"] += b["v"]
    return out


def aggregate2(bars):
    """같은 날 봉을 2개씩 묶어 상위 타임프레임 봉 생성 (남는 봉은 마지막 봉에 합산)."""
    if not bars:
        return []
    out = []
    day_buf = []
    cur_day = None
    for b in bars:
        d = _day(b["t"])
        if cur_day is not None and d != cur_day:
            out.extend(_pair_day(day_buf))
            day_buf = []
        cur_day = d
        day_buf.append(b)
    out.extend(_pair_day(day_buf))
    return out


def _pair_day(day_bars):
    res = []
    i = 0
    n = len(day_bars)
    while i + 1 < n:
        a, b = day_bars[i], day_bars[i + 1]
        res.append(_merge(a, b))
        i += 2
    if i < n:  # 홀수로 남은 봉은 직전 봉에 합쳐 종가가 최신 종가가 되게 한다
        last = day_bars[i]
        if res:
            res[-1] = _merge(res[-1], last)
        else:
            res.append(dict(last))
    return res


def _merge(a, b):
    return {
        "t": a["t"],
        "o": a["o"],
        "h": max(a["h"], b["h"]),
        "l": min(a["l"], b["l"]),
        "c": b["c"],
        "v": a["v"] + b["v"],
    }


def aggregate3(bars1):
    """1분봉 -> 3분봉 (정각 3분 격자: 09:00, 09:03, …).

    야후는 3분봉을 주지 않으므로 1분봉에서 직접 집는다. KST 는 UTC+9(540분 = 3의 배수)라
    epoch 를 180초로 나눠도 한국시각 분 격자와 일치한다.
    """
    if not bars1:
        return []
    out = []
    key = None
    for b in bars1:
        k = b["t"] - (b["t"] % 180)
        if k != key:
            out.append({"t": k, "o": b["o"], "h": b["h"], "l": b["l"],
                        "c": b["c"], "v": b["v"]})
            key = k
            continue
        m = out[-1]
        if b["h"] > m["h"]:
            m["h"] = b["h"]
        if b["l"] < m["l"]:
            m["l"] = b["l"]
        m["c"] = b["c"]
        m["v"] += b["v"]
    return out


# ---------------------------------------------------------------- indicators
def _sma_vol(vols, n=19):
    """SMA(V,20) 근사 시리즈 (현재 봉 포함 20봉 평균)."""
    out = [None] * len(vols)
    s = 0.0
    for i, v in enumerate(vols):
        s += v
        if i >= 20:
            s -= vols[i - 20]
        if i >= 19:
            out[i] = s / 20.0
    return out


def _rsi(closes, n=14):
    out = [None] * len(closes)
    if len(closes) <= n:
        return out
    gains = 0.0
    losses = 0.0
    for i in range(1, n + 1):
        ch = closes[i] - closes[i - 1]
        if ch >= 0:
            gains += ch
        else:
            losses -= ch
    ag = gains / n
    al = losses / n
    out[n] = 100.0 if al == 0 else 100.0 - 100.0 / (1.0 + ag / al)
    for i in range(n + 1, len(closes)):
        ch = closes[i] - closes[i - 1]
        g = ch if ch > 0 else 0.0
        ls = -ch if ch < 0 else 0.0
        ag = (ag * (n - 1) + g) / n
        al = (al * (n - 1) + ls) / n
        out[i] = 100.0 if al == 0 else 100.0 - 100.0 / (1.0 + ag / al)
    return out


def _mfi(h, l, c, v, n=14):
    out = [None] * len(c)
    tp = [(h[i] + l[i] + c[i]) / 3.0 for i in range(len(c))]
    pos = [0.0] * len(c)
    neg = [0.0] * len(c)
    for i in range(1, len(c)):
        mf = tp[i] * v[i]
        if tp[i] > tp[i - 1]:
            pos[i] = mf
        elif tp[i] < tp[i - 1]:
            neg[i] = mf
    if len(c) <= n:
        return out
    sp = sum(pos[1:n + 1])
    sn = sum(neg[1:n + 1])
    for i in range(n, len(c)):
        if i > n:
            sp += pos[i] - pos[i - n]
            sn += neg[i] - neg[i - n]
        if sp + sn == 0:
            out[i] = 50.0
        elif sn == 0:
            out[i] = 100.0
        else:
            out[i] = 100.0 - 100.0 / (1.0 + sp / sn)
    return out


def _ema(vals, n):
    out = [None] * len(vals)
    k = 2.0 / (n + 1.0)
    prev = None
    for i, v in enumerate(vals):
        if prev is None:
            prev = v
        else:
            prev = v * k + prev * (1 - k)
        out[i] = prev
    return out


def _atr_adx(h, l, c, n=14):
    ln = len(c)
    atr = [None] * ln
    adx = [None] * ln
    if ln < n + 2:
        return atr, adx
    tr = [0.0] * ln
    pdm = [0.0] * ln
    ndm = [0.0] * ln
    for i in range(1, ln):
        tr[i] = max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1]))
        up = h[i] - h[i - 1]
        dn = l[i - 1] - l[i]
        pdm[i] = up if (up > dn and up > 0) else 0.0
        ndm[i] = dn if (dn > up and dn > 0) else 0.0
    atr_s = sum(tr[1:n + 1]) / n
    p_s = sum(pdm[1:n + 1]) / n
    n_s = sum(ndm[1:n + 1]) / n
    atr[n] = atr_s
    dxs = []
    di_p = 100.0 * p_s / atr_s if atr_s else 0.0
    di_n = 100.0 * n_s / atr_s if atr_s else 0.0
    dxs.append(_dx(di_p, di_n))
    for i in range(n + 1, ln):
        atr_s = (atr_s * (n - 1) + tr[i]) / n
        p_s = (p_s * (n - 1) + pdm[i]) / n
        n_s = (n_s * (n - 1) + ndm[i]) / n
        atr[i] = atr_s
        di_p = 100.0 * p_s / atr_s if atr_s else 0.0
        di_n = 100.0 * n_s / atr_s if atr_s else 0.0
        dxs.append(_dx(di_p, di_n))
    # ADX = Wilder smoothing of DX over n periods
    if len(dxs) >= n:
        first = sum(dxs[:n]) / n
        idx = n - 1  # dxs index -> bar index n + idx
        adx[n + idx] = first
        prev = first
        for j in range(n, len(dxs)):
            prev = (prev * (n - 1) + dxs[j]) / n
            adx[n + j] = prev
    return atr, adx


def _dx(di_p, di_n):
    s = di_p + di_n
    return 0.0 if s == 0 else 100.0 * abs(di_p - di_n) / s


def _cci(h, l, c, n=14):
    ln = len(c)
    out = [None] * ln
    tp = [(h[i] + l[i] + c[i]) / 3.0 for i in range(ln)]
    if ln < n:
        return out
    run = sum(tp[:n])
    for i in range(n - 1, ln):
        if i >= n:
            run += tp[i] - tp[i - n]
        ma = run / n
        dev = sum(abs(tp[j] - ma) for j in range(i - n + 1, i + 1)) / n
        out[i] = 0.0 if dev == 0 else (tp[i] - ma) / (0.015 * dev)
    return out


# ---------------------------------------------------------------- 2번 PC 상한선
# 🚀 C12+(2+3+4) 2번 — **PC 상한선 돌파 +1점**을 8가중 가중치에 더한다.
#   PC상한선 = 직전 20봉 최고가(당일 봉 제외): c > max(h[i-20:i]) 이면 그 봉 점수 +1
#   (검증 `work/po_sim/combo_ind.py` 의 `pc1` 과 같은 정의·같은 '봉 마감 시점' 규칙, 미래 값 안 씀)
#   스위치는 **전역**이다 — 시뮬레이션이 `engine.WeightedMA` 자체를 바꿔 끼운 것과 같게,
#   스캔·차트·백테스트·실시간이 모두 같은 이평선을 보게 한다(자동매매 설정 `use_pc1`).
PC1_ENABLED = False
PC1_BARS = 20


def set_pc1(on=None):
    """2번 PC 상한선 1점 스위치 — `None` 이면 현재 값만 돌려준다."""
    global PC1_ENABLED
    if on is not None:
        PC1_ENABLED = bool(on)
    return PC1_ENABLED


def pc1_enabled():
    return bool(PC1_ENABLED)


def _roll_max_prev(arr, w):
    """arr[i-w:i] 의 최대 (현재 봉 제외 · 앞은 None) — `pcm_ind._roll_max_prev` 와 동일."""
    n = len(arr)
    out = [None] * n
    dq = deque()
    for i in range(n):
        lo = i - w
        while dq and dq[0] < lo:
            dq.popleft()
        if i >= w:
            out[i] = arr[dq[0]]
        while dq and arr[dq[-1]] <= arr[i]:
            dq.pop()
        dq.append(i)
    return out


# ---------------------------------------------------- 🤑 거래대금 스파이크 컷(상대 3배)
# 🚀 8가중 가중치의 스파이크(거래량 2배) 판정에 쓰는 거래대금 컷을 **50억 고정**에서
#   **직전 20봉 평균 거래대금 × 3**(현재 봉 제외)으로 바꾼다. 수식은 vip 검수·사용자 승인을
#   받은 `work/po_sim/vipw_ind.py` 의 `tv3` 와 100% 동일하다:
#     스파이크 = v > SMA(V,20)×2  **그리고**  c·v > mean(c·v, 직전 20봉)×3   (i ≥ 20)
#   스위치는 두지 않는다 — 스캔·차트·백테스트·실시간이 모두 같은 이평선을 본다.
TV_SPIKE_MULT = 3.0                 # 직전 20봉 평균 거래대금의 몇 배를 스파이크로 볼지
TV_SPIKE_BARS = 20                  # 평균 구간(현재 봉 제외)


# ---------------------------------------------------------------- 8가중 이평선
class WeightedMA:
    """봉 시리즈 하나에 대한 M/W 누적합 + 구간 MA 조회."""

    def __init__(self, bars, pc1=None):
        """pc1 : 2번 PC 상한선 1점을 켤지 — `None` 이면 전역 스위치(`PC1_ENABLED`)를 따른다."""
        self.bars = bars
        h = [b["h"] for b in bars]
        l = [b["l"] for b in bars]
        c = [b["c"] for b in bars]
        v = [b["v"] for b in bars]
        ln = len(bars)
        self.n = ln
        self.closes = c
        m = [(h[i] + l[i] + c[i]) / 3.0 for i in range(ln)]
        self.m = m

        rsi = _rsi(c, 14)
        mfi = _mfi(h, l, c, v, 14)
        ema12 = _ema(c, 12)
        ema26 = _ema(c, 26)
        atr, adx = _atr_adx(h, l, c, 14)
        cci = _cci(h, l, c, 14)
        sma_v = _sma_vol(v, 20)

        # 직전 20봉 평균 거래대금(현재 봉 제외) — 20봉이 차기 전에는 None(스파이크 없음)
        sma_tv = [None] * ln
        acc_tv = 0.0
        for i in range(ln):
            if i >= TV_SPIKE_BARS:
                sma_tv[i] = acc_tv / float(TV_SPIKE_BARS)
            acc_tv += c[i] * v[i]
            if i >= TV_SPIKE_BARS:
                acc_tv -= c[i - TV_SPIKE_BARS] * v[i - TV_SPIKE_BARS]

        use_pc = bool(PC1_ENABLED if pc1 is None else pc1)
        pc_bit = [0] * ln
        if use_pc:
            up = _roll_max_prev(h, PC1_BARS)
            for i in range(ln):
                if up[i] is not None and c[i] > up[i]:
                    pc_bit[i] = 1
        self.pc1 = use_pc

        w = [0.0] * ln
        scores = []
        for i in range(ln):
            vv = float(v[i])
            base_w = vv
            sv = sma_v[i]
            stv = sma_tv[i]
            if (sv is not None and vv > sv * 2 and stv is not None
                    and c[i] * vv > stv * TV_SPIKE_MULT):
                base_w = vv * 2
            s_m = (1 if (rsi[i] is not None and rsi[i] > 50) else 0) + \
                  (1 if (mfi[i] is not None and mfi[i] > 50) else 0)
            s_t = (1 if (ema12[i] is not None and ema26[i] is not None and ema12[i] > ema26[i]) else 0) + \
                  (1 if (adx[i] is not None and adx[i] > 20) else 0)
            s_v = 1 if (cci[i] is not None and cci[i] > 100) else 0
            s_b = 0
            if i > 0 and atr[i] is not None and atr[i] > 0 and abs(c[i] - c[i - 1]) > atr[i]:
                s_b = 2
            w[i] = base_w * (1 + s_m + s_t + s_v + s_b + pc_bit[i])
            scores.append((s_m, s_t, s_v, s_b))

        self.w = w
        cum_mp = [0.0]
        cum_w = [0.0]
        acc = 0.0
        accw = 0.0
        for i in range(ln):
            acc += m[i] * w[i]
            accw += w[i]
            cum_mp.append(acc)
            cum_w.append(accw)
        self.cum_mp = cum_mp
        self.cum_w = cum_w
        self.info_last = {
            "rsi": rsi[-1], "mfi": mfi[-1], "adx": adx[-1], "cci": cci[-1],
            "score": scores[-1] if scores else None,
        }

    def ma(self, n, idx=None):
        """idx번째 봉(기본: 최신) 기준 N봉 8가중 이평선.

        N 이 정수면 기존과 100% 같은 구간 누적합 결과.
        N 이 소수(15↔10 의 16.5, 5↔3 의 18.33 …)면
        floor(N)봉과 floor(N)+1봉 값을 frac(=N-floor(N)) 비율로 선형 보간한다.
        """
        if idx is None:
            idx = self.n - 1
        p = float(n)
        ip = int(p)
        frac = p - ip
        if frac < 1e-9:                       # 정수 기간 — 기존 경로 그대로
            end = idx + 1
            start = end - ip
            if start < 0:
                return None
            num = self.cum_mp[end] - self.cum_mp[start]
            den = self.cum_w[end] - self.cum_w[start]
            if den <= 0:
                return None
            return num / den
        lo_v = self.ma(ip, idx)
        if lo_v is None:
            return None
        hi_v = self.ma(ip + 1, idx)
        if hi_v is None:
            return None
        return lo_v + (hi_v - lo_v) * frac

    def ma_series(self, n, count):
        out = []
        ln = self.n
        for k in range(max(0, ln - count), ln):
            val = self.ma(n, k)
            out.append(None if val is None else round(val, 2))
        return out


# ---------------------------------------------------------------- 판정
def _low_ranges(low_ts, t_hi, hi_min, lo_min):
    """상위 봉 [t_hi, t_hi+hi_min분) 과 시간 구간이 겹치는 하위 봉 인덱스 목록.

    30↔15·10↔5 처럼 하위가 정확히 절반이면 2개,
    15↔10 처럼 격자가 어긋나면 09:00봉 → 09:00·09:10, 09:15봉 → 09:10·09:20.
    (앞에서 시작해 t_hi를 넘어가는 하위 봉도 포함한다)
    """
    end = t_hi + hi_min * 60
    i = bisect.bisect_left(low_ts, t_hi - (lo_min - 1) * 60)
    out = []
    while i < len(low_ts) and low_ts[i] < end:
        if low_ts[i] + lo_min * 60 > t_hi:
            out.append(i)
        i += 1
    return out


# 당일 돌파 상태 — 포착은 '당일 처음 아래→위 돌파'(BREAK_FIRST)만 인정한다.
BREAK_FIRST = "first"       # 당일 시작 전 이평선 아래 → 당일 처음 위로 돌파
BREAK_REBOUND = "rebound"   # 당일 위에 있다가 아래로 빠진 뒤 다시 올라탐 (제외)
BREAK_HELD = "held"         # 전일(직전 봉)부터 이미 이평선 위 (제외)
BREAK_NONE = "none"         # 당일 아직 돌파 없음 / 현재 이평선 아래


def day_break_check(wm_h, wm_l, n, n2, first_today, over, low_by_t=None,
                    hi_min=60, lo_min=30, low_ts=None, fmt=None, out=None):
    """오늘(최신 거래일) 상위 봉에서 **당일 처음** 기준선을 아래→위로 넘었고,
    그 봉과 같은 시간대(구간이 겹치는) 하위 봉들이 모두 짝선 MA(n2) 아래인지.

    '위에 있다가 밑으로 빠졌다 다시 큰 봉만 올라타는' 경우는 돌파로 보지 않는다.
      · 전일(직전 상위 봉) 종가가 그 시점 이평선 위 → 이미 위(held) → 제외
      · 당일 첫 돌파 이전 봉의 종가 또는 시가가 이평선 위 → 위→아래(rebound) → 제외
    그래서 통과하는 것은 '당일 시작부터 이평선 아래에 있다가 오늘 처음 위로 뚫은' 경우뿐이다.

    반환: (today_break, break_time, mark_times, state)
    mark_times: 확인한 하위 봉 시각 문자열 목록(차트 주황 띠용)
    out: 넘기면 `out["break_ts"]` 에 **돌파 봉의 시작 epoch** 를 적는다(로그·사후 대조용).
    """
    if out is not None:
        out["break_ts"] = None
    if first_today <= 0 or first_today >= wm_h.n:
        return False, None, [], BREAK_NONE
    ch = wm_h.closes
    op = [b["o"] for b in wm_h.bars]
    # 전일(직전 봉) 종가가 그때의 이평선 아래에서 출발해야 '당일 처음 돌파'다
    pma = wm_h.ma(n, first_today - 1)
    if pma is None:
        return False, None, [], BREAK_NONE
    if ch[first_today - 1] > pma:
        return False, None, [], BREAK_HELD
    # 당일 장 시작(첫 봉 시가)부터 이평선 위에서 출발한 경우 → 위→아래 재돌파 계열
    ma_first = wm_h.ma(n, first_today)
    if ma_first is None:
        return False, None, [], BREAK_NONE
    if op[first_today] > ma_first:
        return False, None, [], BREAK_REBOUND
    break_idx = None
    for i in range(first_today, wm_h.n):
        mi = wm_h.ma(n, i)
        if mi is None:
            continue
        if ch[i] > mi:
            break_idx = i
            break
        if op[i] > mi:
            # 당일 봉이 이평선 위에서 출발/머물다 아래로 내려온 뒤의 재돌파 → 제외
            return False, None, [], BREAK_REBOUND
    if break_idx is None or not over:
        return False, None, [], BREAK_NONE
    bt = wm_h.bars[break_idx]["t"]
    break_time = hhmm(bt)
    if out is not None:
        out["break_ts"] = int(bt)
    if low_ts is None:
        if low_by_t:
            low_ts = sorted(low_by_t)
        else:
            low_ts = [b["t"] for b in wm_l.bars]
    bd = _day(bt)
    same_day = (lo_min < 24 * 60)     # 분봉이면 같은 날짜만, 일봉/주봉은 구간으로 판단
    _fmt = fmt or hhmm
    idxs = [k for k in _low_ranges(low_ts, bt, hi_min, lo_min)
            if 0 <= k < wm_l.n and (not same_day or _day(wm_l.bars[k]["t"]) == bd)]
    if not idxs:
        return False, break_time, [], BREAK_NONE
    marks = [_fmt(wm_l.bars[k]["t"]) for k in idxs]
    for k in idxs:
        mk = wm_l.ma(n2, k)
        if mk is None or wm_l.closes[k] >= mk:
            return False, break_time, marks, BREAK_NONE
    return True, break_time, marks, BREAK_FIRST


def analyze(bars_high, bars_low, pairs=PAIRS, max_pair_bars=None, chart_points=40,
            hi_min=60, lo_min=30, note=None, chart_if_hits=False,
            kind_high="intraday", kind_low="intraday", limit_note_at=None,
            wm_high=None, wm_low=None):
    """상위TF 봉 + 하위TF 봉으로 14쌍 판정.

    bars_high: 상위 타임프레임 봉 (예: 120분)
    bars_low:  하위 타임프레임 봉 (예: 60분)
    wm_high/wm_low: 이미 만들어 둔 WeightedMA (실시간 판정처럼 같은 봉을 여러 쌍에
                    다시 쓰는 경우 — 없으면 여기서 만든다)
    """
    wm_h = wm_high if wm_high is not None else WeightedMA(bars_high)
    wm_l = wm_low if wm_low is not None else WeightedMA(bars_low)
    ch = wm_h.closes
    cl = wm_l.closes
    last_h = ch[-1]
    last_l = cl[-1]
    prev_h = ch[-2] if len(ch) > 1 else None

    # 최신 거래일(마지막 봉의 날짜)이 시작하는 봉 인덱스
    days = [_day(b["t"]) for b in bars_high]
    first_today = len(days)
    if days:
        last_day = days[-1]
        for i in range(len(days) - 1, -1, -1):
            if days[i] == last_day:
                first_today = i
            else:
                break
    # 상위 봉 시작시각 -> 하위 봉 시작시각 목록 (같은 시간대 하위 봉을 찾기 위해)
    low_by_t = {b["t"]: i for i, b in enumerate(bars_low)}
    low_ts = [b["t"] for b in bars_low]

    rows = []
    hits = []
    for pi, (n, n2) in enumerate(pairs):
        row = {"n": n, "n2": n2}
        if limit_note_at is not None and pi >= limit_note_at:
            row.update({"supported": False, "why": note or "봉 부족 (상장·거래일 부족)"})
            rows.append(row)
            continue
        ma_h = wm_h.ma(n)
        ma_l = wm_l.ma(n2)
        prev_ma_h = wm_h.ma(n, wm_h.n - 2) if wm_h.n > 1 else None
        if ma_h is None or ma_l is None:
            row.update({
                "supported": False,
                "why": (note if (note and (max_pair_bars or wm_l.n) >= 500)
                        else "봉 부족 (상장·거래일 부족)"),
            })
            rows.append(row)
            continue
        over = last_h >= ma_h
        under = last_l < ma_l
        gap = (last_h / ma_h - 1.0) * 100.0 if ma_h else 0.0
        room = (ma_l / last_l - 1.0) * 100.0 if last_l else 0.0
        new_break = bool(prev_h is not None and prev_ma_h is not None
                         and prev_h < prev_ma_h and over)
        # 당일 시작 전 아래 → 당일 처음 아래→위 돌파 + 같은 시간대 하위 봉 미돌파
        brk = {}
        today_break, break_time, mark_low, break_state = day_break_check(
            wm_h, wm_l, n, n2, first_today, over, low_by_t,
            hi_min=hi_min, lo_min=lo_min, low_ts=low_ts,
            fmt=(hhmm if kind_low == "intraday" else daystr), out=brk)
        if break_state == BREAK_FIRST and not under:
            break_state = BREAK_NONE            # 상위는 당일 첫 돌파지만 하위가 이미 돌파
        row.update({
            "supported": True,
            "ma_h": round(ma_h, 2),
            "ma_l": round(ma_l, 2),
            "over": over,
            "under": under,
            # 포착 = 당일 처음 아래→위 돌파 + 하위 짝선 미돌파 (위→아래 재돌파는 제외)
            "matched": bool(over and under and today_break),
            "gap": round(gap, 2),
            "room": round(room, 2),
            "new_break": new_break,
            "today_break": bool(today_break and under),
            "break_state": break_state,
            "break_time": break_time,
            "break_ts": brk.get("break_ts"),     # 돌파 봉 시작 epoch — 매수 로그 bar_start
            "mark_low": mark_low,
            "prev_over": bool(prev_h is not None and prev_ma_h is not None and prev_h >= prev_ma_h),
        })
        rows.append(row)
        if row["matched"]:
            hits.append(row)

    best = None
    if hits:
        # 오늘 돌파를 먼저, 그다음 짝선까지 여력이 작은(임박한) 순
        hits_sorted = sorted(hits, key=lambda r: (0 if r.get("today_break") else 1, r["room"]))
        best = hits_sorted[0]

    # 기본 짝선: 포착이 있으면 가장 임박한 것, 없으면 가장 가까운(여력 최소) 지원쌍
    default_pair = None
    if best is not None:
        default_pair = {"n": best["n"], "n2": best["n2"]}
    else:
        sup = [r for r in rows if r.get("supported")]
        if sup:
            pick = min(sup, key=lambda r: r["room"])
            default_pair = {"n": pick["n"], "n2": pick["n2"]}

    # 상위 분봉 8가중 배열(11·22·55) — 종목 JSON 에 함께 남겨 ⚡ 초단타 안전픽·🔗 연쇄에 쓴다
    # (하위 프레임 배열은 직하위 3선 역배열 검사용 — 10↔5의 5분·5↔3의 3분처럼 짝의 상위봉이 아닌 프레임)
    tf_align = htf_align(wm_h)
    tf_align_low = htf_align(wm_l)
    # 직하위 프레임 종가의 일반 EMA(5·20·60) 배열 — 8가중 3선과 **함께** 역배열이어야 통과
    ema_low = ema_align(wm_l.closes)
    # 🧱 직하위 프레임 장기 5선(111~555) 배열 — 555봉 미만이면 None(판정 불가)
    long5_low = long5_align(wm_l)
    # ⚖️ 직하위 프레임 **555선 거리(%)** — 2026-12-15 차등 사이징 기준.
    #    마지막 (완성)봉 종가가 8가중 555선에서 몇 % 떨어져 있는지: (close - ma555) / ma555 × 100
    #    깊을수록(음수 클수록) 더 눌린 자리 — 매수 금액 배율을 정하는 데 쓴다.
    ma555_low = wm_l.ma(LONG5_MA[-1]) if wm_l.n >= LONG5_MIN_BARS else None
    dist555_low = (round((last_l / ma555_low - 1.0) * 100.0, 2) if ma555_low else None)

    chart = None
    if chart_points and chart_points > 0 and (hits or not chart_if_hits):
        ns_h = sorted({r["n"] for r in rows})
        ns_l = sorted({r["n2"] for r in rows})
        chart = {
            "bars": chart_points,
            "pair": default_pair,
            "high": _ohlc_block(wm_h, ns_h, chart_points, kind_high),
            "low": _ohlc_block(wm_l, ns_l, chart_points, kind_low),
        }

    return {
        "default_pair": default_pair,
        "rows": rows,
        "hits": hits,
        "htf_align": tf_align,
        "htf_align_low": tf_align_low,
        "ema_align_low": ema_low,
        "long5_align_low": long5_low,
        "ma555_low": round(ma555_low, 2) if ma555_low else None,
        "dist555": dist555_low,
        "hits_today": len([h for h in hits if h.get("today_break")]),
        "has_today": any(h.get("today_break") for h in hits),
        "today_day": _day(bars_high[-1]["t"]).isoformat() if bars_high else None,
        "best": best,
        "chart": chart,
        "last_high": round(last_h, 2),
        "last_low": round(last_l, 2),
        "bars_h": wm_h.n,
        "bars_l": wm_l.n,
        "prev_close": round(prev_h, 2) if prev_h else None,
        "indicators": {
            "high": {k: (round(x, 2) if isinstance(x, float) else x) for k, x in wm_h.info_last.items() if k != "score"},
            "low": {k: (round(x, 2) if isinstance(x, float) else x) for k, x in wm_l.info_last.items() if k != "score"},
        },
    }


def _ohlc_block(wm, ns, count, kind="intraday"):
    """차트용 마지막 count봉의 OHLC + 짝선별 MA 시계열. kind: intraday|day|week"""
    ln = wm.n
    k = min(count, ln)
    tail = wm.bars[ln - k:]
    ma = {}
    for n in ns:
        ma[str(n)] = [None if v is None else _px(v) for v in wm.ma_series(n, k)]
    fmt = hhmm if kind == "intraday" else daystr
    return {
        "t": [fmt(b["t"]) for b in tail],
        "kind": kind,
        "o": [_px(b["o"]) for b in tail],
        "h": [_px(b["h"]) for b in tail],
        "l": [_px(b["l"]) for b in tail],
        "c": [_px(b["c"]) for b in tail],
        "ma": ma,
    }


def _px(v):
    """차트용 숫자 — 정수면 정수, 아니면 소수 1자리 (응답 크기 절약)."""
    r = round(float(v), 1)
    return int(r) if r == int(r) else r


def hhmm(ts):
    return _dt.datetime.fromtimestamp(ts, KST).strftime("%m/%d %H:%M")


def daystr(ts):
    return _dt.datetime.fromtimestamp(ts, KST).strftime("%y/%m/%d")


def _prev_day_close(bars):
    if not bars:
        return None
    last_day = _day(bars[-1]["t"])
    prev = None
    for b in reversed(bars):
        if _day(b["t"]) < last_day:
            prev = b["c"]
            break
    return prev


def _merge_today_daily(bars_day, intraday):
    """야후 일봉이 오늘 봉을 아직 안 줬을 때, 통합차트 분봉으로 오늘 일봉을 만들어 붙인다.

    일↔120 판정과 일봉 차트가 시간외(19:00) 종가까지 포함한 당일 봉을 쓰게 해
    분봉과 일봉이 자연스럽게 맞물리게 한다.
    """
    if not bars_day or not intraday:
        return bars_day
    last = _day(intraday[-1]["t"])
    try:
        if _day(bars_day[-1]["t"]) >= last:
            return bars_day
    except Exception:  # noqa: BLE001
        return bars_day
    today = [b for b in intraday if _day(b["t"]) == last]
    if not today:
        return bars_day
    bar = {"t": today[0]["t"], "o": today[0]["o"],
           "h": max(b["h"] for b in today), "l": min(b["l"] for b in today),
           "c": today[-1]["c"], "v": sum(b["v"] for b in today)}
    return list(bars_day) + [bar]


# ------------------------------------------------------- 일봉 배열(5·20·60일선)
ALIGN_REV = "rev"       # 역배열  MA5 < MA20 < MA60
ALIGN_FWD = "fwd"       # 정배열  MA5 > MA20 > MA60
ALIGN_MIX = "mix"       # 혼조

# 🎯 오늘의 추천 — 일봉 역배열 바닥권 + 당일 등락 +5~15%
REC_MIN_CHG = 5.0
REC_MAX_CHG = 15.0
REC_PAIR_TF = "15_10"   # 15↔10 포착이면 1쌍이어도 추천

# ------------------------------------------- 상위 분봉 8가중 배열(11·22·55)
HTF_MA = (11, 22, 55)                       # 8가중 이평선 배열 기준
# 🧱 직하위 장기 5선(111·222·333·444·555) — 2026-12-12 시뮬(`report_short_long_53_105.md`)
#   직하위(5·3분) 장기 5선이 **완전 역배열**(111<222<333<444<555)이면 143건 +2.40%(승률 76.2%),
#   혼조 66건 +0.91% (p=0.006). 계좌 20일 총액은 −19,416원이지만 MDD −63%·승률 +5%p.
#   사용자 확정(2026-12-12)으로 **기본 ON** 조건으로 넣는다 — 555봉(3분 약 4.3일·5분 약 7.2일) 필요.
LONG5_MA = (111, 222, 333, 444, 555)        # 8가중 이평선 장기 5선 기간
LONG5_MIN_BARS = 555                        # 555봉이 모자라면 판정 불가(None) → 차단
# 🔗 도미노 연쇄 — 아래에서 위로 이어지는 상위 분봉 4단 (10↔5 → 60↔30)
DOMINO_TFS = ("10_5", "15_10", "30_15", "60_30")
DOMINO_MAX = len(DOMINO_TFS)                # 4

# ⚡ 초단타 안전픽 — 2026-12-10 1분봉 시뮬 + 2026-12-11 키움 10일 검증으로 확정한 최종 필터
# 2026-12-12 사용자 확정 — **3↔1 제거**. 7개 짝 단독·조합 10거래일 시뮬에서 3↔1 은 어디에 넣어도
#   총액을 깎았고(단독 +18원·손절 9건, 10칸 자리만 선점), 5↔3+10↔5 2짝이 +143,284원으로 가장 좋았다.
#   3↔1 은 **포착 레이더의 짝**으로는 그대로 남지만(차트·표시용) 안전픽 트리거는 아니다.
ULTRA_TRIGGER_TFS = ("10_5", "5_3")            # 10↔5·5↔3 중 하나라도 당일 첫 돌파
# 트리거별 **직하위 프레임** — 그 프레임의 8가중 3선(11·22·55) 역배열 **그리고**
# 일반 EMA(5·20·60) 역배열을 함께 요구한다
#   10↔5 첫 돌파 → 5분 · 5↔3 → 3분   (키는 htf_map 이 넣는 'm5'·'m3')
ULTRA_SUB_TF = {"10_5": "m5", "5_3": "m3"}
# 같은 직하위 프레임의 EMA(5·20·60) 배열 키 ('e5'·'e3')
ULTRA_SUB_EMA = {"10_5": "e5", "5_3": "e3"}
# 같은 직하위 프레임의 🧱 장기 5선(111~555) 배열 키 ('l5'·'l3') — 2026-12-12 추가, 기본 ON
ULTRA_SUB_LONG5 = {"10_5": "l5", "5_3": "l3"}
ULTRA_TRIGGER_TXT = {"10_5": "10↔5", "5_3": "5↔3"}
# 예전 3짝(3↔1 포함) 이름 — 옛 기록·문서를 읽을 때만 쓴다
ULTRA_TRIGGER_TFS_OLD = ("10_5", "5_3", "3_1")
ULTRA_HTF_TFS = ("15_10", "30_15", "60_30")   # 15·30·60분 상위봉 8가중 역배열
ULTRA_MAX_CHG = 3.0                         # 당일 등락률 < +3.0%
ULTRA_MIN_TV_EOK = 3.6                      # 당일 거래대금 >= 3.6억

# ------------------------------------------- 직하위 일반 EMA(5·20·60) 배열
# 2026-12-11 확정 — 직하위 프레임의 8가중 3선(11·22·55)이 역배열이더라도,
# 일반 EMA(5·20·60)가 정배열·혼조면 통과시키지 않는다(둘 다 역배열이어야 한다).
EMA_PERIODS = (5, 20, 60)
EMA_MIN_BARS = 60                           # 60봉이 모자라면 판정 불가(None)
EMA_BEAR = "bear"                           # EMA5 < EMA20 < EMA60 (역배열)
EMA_BULL = "bull"                           # EMA5 > EMA20 > EMA60 (정배열)
EMA_MIX = "mix"                             # 혼조


def ema_series(closes, period):
    """표준 지수이동평균(EMA) 시계열 — 종가 목록과 같은 길이.

    첫 `period` 봉의 단순평균을 씨앗으로 두고(차트 프로그램과 같은 방식),
    그 뒤는 `EMA = 종가 × k + 직전EMA × (1−k)` (k = 2/(period+1)).
    `period` 봉이 모자란 앞자리는 None 이다.
    """
    vals = [float(c) for c in (closes or [])]
    out = [None] * len(vals)
    n = int(period or 0)
    if n <= 0 or len(vals) < n:
        return out
    k = 2.0 / (n + 1.0)
    prev = sum(vals[:n]) / float(n)
    out[n - 1] = prev
    for i in range(n, len(vals)):
        prev = vals[i] * k + prev * (1.0 - k)
        out[i] = prev
    return out


def ema_last(closes, period):
    """종가 목록의 마지막 EMA 값 — 봉이 모자라면 None."""
    k = int(period or 0)
    vals = closes or []
    if k <= 0 or len(vals) < k:
        return None
    return ema_series(vals, k)[-1]


def ema_align(closes, periods=EMA_PERIODS):
    """분봉 종가의 일반 EMA(5·20·60) 배열.

    bear = EMA5 < EMA20 < EMA60 (역배열) · bull = EMA5 > EMA20 > EMA60 (정배열)
    mix = 그 밖(혼조) · 60봉이 모자라면 None (판정 불가).
    """
    ps = tuple(periods or EMA_PERIODS)
    vals = [float(c) for c in (closes or [])]
    need = max(int(p) for p in ps) if ps else EMA_MIN_BARS
    if len(vals) < need:
        return None
    m = [ema_last(vals, p) for p in ps]
    if any(v is None for v in m):
        return None
    if len(m) < 3:
        return None
    if m[0] < m[1] < m[2]:
        return EMA_BEAR
    if m[0] > m[1] > m[2]:
        return EMA_BULL
    return EMA_MIX


def htf_align(wm_h):
    """상위 분봉 하나의 8가중 이평선(11·22·55) 배열.

    rev = MA11 < MA22 < MA55 (역배열) · fwd = MA11 > MA22 > MA55 (정배열)
    mix = 그 밖(혼조) · 55봉이 모자라면 None (판정 불가).
    """
    vals = []
    for n in HTF_MA:
        v = wm_h.ma(n)
        if v is None:
            return None
        vals.append(v)
    if vals[0] < vals[1] < vals[2]:
        return ALIGN_REV
    if vals[0] > vals[1] > vals[2]:
        return ALIGN_FWD
    return ALIGN_MIX


def domino_count(tfs):
    """🔗 도미노 연쇄 — 포착된 상위 분봉 4단(10↔5·15↔10·30↔15·60↔30) 개수와 목록."""
    have = set(tfs or [])
    lst = [t for t in DOMINO_TFS if t in have]
    return len(lst), lst


# ------------------------------------------- 🧱 직하위 장기 5선(111~555) 8가중 배열
def _as_wm(x):
    """WeightedMA 또는 봉 리스트 → WeightedMA (이미 만든 것은 그대로)."""
    if x is None:
        return None
    if hasattr(x, "ma") and hasattr(x, "n"):
        return x
    try:
        return WeightedMA(list(x))
    except Exception:               # noqa: BLE001
        return None


def long5_align(bars_or_wm, idx=None):
    """🧱 직하위 장기 5선(111·222·333·444·555) 8가중 배열.

    rev = 111 < 222 < 333 < 444 < 555 (역배열 · 짧은 선이 아래)
    fwd = 111 > 222 > 333 > 444 > 555 (정배열)
    mix = 그 밖(동률·엇갈림) · None = 판정 불가(봉 부족 `LONG5_MIN_BARS` 미만)
    idx : 기준 봉 인덱스(기본 마지막 봉) — 백테스트가 과거 시점을 볼 때 쓴다.
    """
    wm = _as_wm(bars_or_wm)
    if wm is None or not wm.n:
        return None
    k = wm.n - 1 if idx is None else int(idx)
    if k < 0 or k > wm.n - 1:
        return None
    if k + 1 < LONG5_MIN_BARS:
        return None
    vals = []
    for p in LONG5_MA:
        v = wm.ma(p, k)
        if v is None:
            return None
        vals.append(v)
    if all(vals[i] < vals[i + 1] for i in range(len(vals) - 1)):
        return ALIGN_REV
    if all(vals[i] > vals[i + 1] for i in range(len(vals) - 1)):
        return ALIGN_FWD
    return ALIGN_MIX


def long5_reverse(bars_or_wm, idx=None):
    """🧱 직하위 장기 5선 **완전 역배열** 여부 — 봉이 모자라면 False (안전한 쪽).

    판정 사유는 `long5_reason()` / `long5_info()` 로 받는다.
    """
    return long5_align(bars_or_wm, idx) == ALIGN_REV


def long5_reason(bars_or_wm, idx=None):
    """🧱 장기 5선 판정 사유 한 줄 — 로그·화면용 (예: '봉 부족 (480봉 < 555봉)')."""
    wm = _as_wm(bars_or_wm)
    n = int(getattr(wm, "n", 0) or 0)
    k = n - 1 if idx is None else int(idx)
    used = 0 if k < 0 else min(n, k + 1)
    if not n or used < LONG5_MIN_BARS:
        return f"봉 부족 ({used}봉 < {LONG5_MIN_BARS}봉)"
    al = long5_align(wm, idx)
    if al is None:
        return "판정 불가 (이평 값 없음)"
    return {ALIGN_REV: "역배열", ALIGN_FWD: "정배열"}.get(al, "혼조")


def long5_info(bars_or_wm, idx=None):
    """🧱 장기 5선 판정 묶음 — {배열, 역배열 여부, 봉 수, 사유}."""
    wm = _as_wm(bars_or_wm)
    al = long5_align(wm, idx)
    return {"long5_align": al, "long5_reverse": al == ALIGN_REV,
            "long5_bars": int(getattr(wm, "n", 0) or 0),
            "long5_why": long5_reason(wm, idx)}


def htf_map(res, hi_key="htf_align", lo_key="htf_align_low",
            lo_ema_key="ema_align_low", lo_long5_key="long5_align_low"):
    """스캔 결과 dict(TF 키 → analyze 결과) → 안전픽용 배열 map.

    `{짝 라벨: 그 상위봉 배열}` 에 더해 **직하위 프레임 배열**을 `m1`·`m3`·`m5`… 로,
    그 프레임의 **EMA(5·20·60) 배열**을 `e1`·`e3`·`e5`… 로,
    그 프레임의 **🧱 장기 5선(111~555) 배열**을 `l1`·`l3`·`l5`… 로 넣는다.
    (다른 짝의 상위봉으로는 못 얻는 프레임까지 한 번에 넘기기 위해서 — 안전픽 트리거는
     10↔5(m5)·5↔3(m3) 둘만 쓰고, m1·e1·l1 은 3↔1 짝의 표시·옛 기록 호환용으로 남긴다)
    """
    out = {}
    for key, lab, _hm, lm in TF_SPECS:
        d = res.get(key) or {}
        out[lab] = d.get(hi_key)
        out["m%d" % lm] = d.get(lo_key)
        out["e%d" % lm] = d.get(lo_ema_key)
        out["l%d" % lm] = d.get(lo_long5_key)
    return out


# ------------------------------------- 🚀 C12+(2+3+4) 3·4번 — 팀 3선 역배열
#  팀선(기간 p) = 그 팀 프레임들의 8가중 이평(p×배수) **평균**,
#  역배열 = 팀선11 < 팀선22 < 팀선55  (`team2_extract.team_rev` · `team3_extract.team_rev` 중간값 정의와 동일)
#    1번팀(10·5)   : 10분 p×1.0 · 5분 p×2.0          → 3번 왼쪽
#    0번팀(5·3)    :  5분 p×1.0 · 3분 p×5/3          → 3번 오른쪽 (3번 = 둘 다 역배열)
#    하팀(10·5·3)  : 10분 p×1.0 · 5분 p×2.0 · 3분 p×10/3 → 4번
TEAM_FRAME_MIN = {"10m": 10, "5m": 5, "3m": 3}
TEAM_DEFS = (
    ("T1", "1번팀", "10·5", (("10m", 1.0), ("5m", 2.0))),
    ("T0", "0번팀", "5·3", (("5m", 1.0), ("3m", 5.0 / 3.0))),
    ("H", "하팀", "10·5·3", (("10m", 1.0), ("5m", 2.0), ("3m", 10.0 / 3.0))),
)
TEAM_KEYS = tuple(t[0] for t in TEAM_DEFS)
TEAM_TXT = {t[0]: f"{t[1]}({t[2]})" for t in TEAM_DEFS}


def pn(n, mult):
    """팀선 기간 — 상위 n → 하위 기간(`_ratio_pairs` 와 같은 소수 2자리 규칙)."""
    v = round(n * mult, 10)
    return int(v) if abs(v - round(v)) < 1e-9 else round(v, 2)


def team_rev_from_wm(wm_by_tf, idx_by_tf=None):
    """{프레임키: WeightedMA} → {팀키: 3선 역배열 여부}.

    기본은 각 프레임의 **마지막 마감 봉** 기준으로 팀선(11·22·55)을 만들고 `11<22<55` 인지 본다.
    `idx_by_tf` 를 주면 그 프레임의 지정 인덱스(백테스트·시뮬의 과거 시점)로 판정한다.
    프레임·봉이 모자라 판정할 수 없으면 False(차단) — 안전한 쪽.
    """
    out = {k: False for k in TEAM_KEYS}
    idxs = idx_by_tf or {}
    for key, _name, _txt, frames in TEAM_DEFS:
        vals = []
        ok = True
        for p in HTF_MA:
            got = []
            for fk, mult in frames:
                wm = wm_by_tf.get(fk)
                if wm is None or not getattr(wm, "n", 0):
                    ok = False
                    break
                k = idxs.get(fk)
                v = wm.ma(pn(p, mult), k) if k is not None else wm.ma(pn(p, mult))
                if v is None:
                    ok = False
                    break
                got.append(v)
            if not ok:
                break
            vals.append(sum(got) / float(len(got)))
        out[key] = bool(ok and vals[0] < vals[1] < vals[2])
    return out


def team_frame_bars(bars, mode="kiwoom"):
    """팀선에 필요한 10·5·3분봉을 스캔 모드별로 고른다(engine._run_plan 과 같은 집계 규칙)."""
    if mode == "kiwoom":
        return {"10m": bars.get("10m"), "5m": bars.get("5m"), "3m": bars.get("3m")}
    b5 = bars.get("5m")
    b3 = bars.get("3m") or (aggregate3(bars.get("1m")) if bars.get("1m") else None)
    return {"10m": aggregate10(b5) if b5 else None, "5m": b5, "3m": b3}


def team_rev_flags(frames, completed_only=False, now_ts=None):
    """프레임 봉 목록 → 팀 역배열 {T1·T0·H} (자동매매 판정은 `completed_only=True`)."""
    wm = {}
    for fk, rows in (frames or {}).items():
        if not rows:
            continue
        r = completed_bars(rows, TEAM_FRAME_MIN.get(fk, 0), now_ts) if completed_only else list(rows)
        if r:
            wm[fk] = WeightedMA(r)
    return team_rev_from_wm(wm)


def ultra_trigger_parts(tfs, htf):
    """당일 첫 돌파한 트리거 짝마다 직하위 프레임의 세 배열을 모은다.

    반환: `[{"tf": "10_5", "min": 5, "line": 'rev'|…, "ema": 'bear'|…, "long5": 'rev'|…}, …]`
    — `line` 은 8가중 3선(11·22·55) 배열, `ema` 는 일반 EMA(5·20·60) 배열,
    `long5` 는 🧱 장기 5선(111~555) 배열(`l5`·`l3`).
    자동매매 제외 사유(`trader._skip_reason`)가 어느 쪽에서 막혔는지 읽기 위해 쓴다.
    """
    have = set(tfs or [])
    h = htf or {}
    out = []
    for t in ULTRA_TRIGGER_TFS:
        if t not in have:
            continue
        out.append({"tf": t, "min": int(ULTRA_SUB_TF[t][1:]),
                    "line": h.get(ULTRA_SUB_TF[t]),
                    "ema": h.get(ULTRA_SUB_EMA[t]),
                    "long5": h.get(ULTRA_SUB_LONG5[t])})
    return out


def _trigger_pass(p, require_long5=True):
    """트리거 한 짝이 직하위 세 배열을 모두 만족하는가."""
    if p.get("line") != ALIGN_REV or p.get("ema") != EMA_BEAR:
        return False
    return (not require_long5) or p.get("long5") == ALIGN_REV


def ultra_trigger_ok(tfs, htf, require_long5=True):
    """트리거(당일 첫 돌파) + 직하위 배열을 **함께** 만족한 짝 목록.

    10↔5 는 5분, 5↔3 은 3분의 8가중 3선(11·22·55)이 역배열이고,
    같은 프레임의 일반 EMA(5·20·60)도 역배열(EMA5 < EMA20 < EMA60)이어야 한다.
    `require_long5`(기본 True)이면 같은 프레임의 🧱 장기 5선(111~555)도
    **완전 역배열**(111<222<333<444<555)이어야 한다 — 봉 부족(판정 불가)은 차단.
    (3↔1 은 2026-12-12 부로 트리거에서 빠졌다 — `ULTRA_TRIGGER_TFS` 참고)
    """
    return [p["tf"] for p in ultra_trigger_parts(tfs, htf)
            if _trigger_pass(p, require_long5)]


def ultra_long5_state(tfs, htf):
    """🧱 트리거 짝의 직하위 장기 5선 상태 — 배지·모달 표시용 한 값.

    8가중 3선·EMA 까지 통과한 짝의 장기 5선을 우선하고, 그중 하나라도 역배열이면 'rev'.
    통과한 짝이 없으면 길게 보지 않고 첫 트리거 짝의 값을 그대로 준다.
    (rev · fwd · mix · None(판정 불가·트리거 없음))
    """
    parts = ultra_trigger_parts(tfs, htf)
    if not parts:
        return None
    picked = [p for p in parts
              if p.get("line") == ALIGN_REV and p.get("ema") == EMA_BEAR] or parts
    vals = [p.get("long5") for p in picked]
    if ALIGN_REV in vals:
        return ALIGN_REV
    if ALIGN_FWD in vals:
        return ALIGN_FWD
    if ALIGN_MIX in vals:
        return ALIGN_MIX
    return None


def ultra_safe_ok(tfs, htf, chg, daily, today_tv_eok=None, today_break=True,
                  daily_gap=None, require_daily_support=True, lower_long5_filter=True,
                  use_team_rev=False, use_team_h_rev=False, team_rev=None):
    """⚡ 초단타 안전픽 판정 (실시간 스캔·백테스트 공통).

    tfs          : 포착된 타임프레임 라벨 목록 (당일 첫 돌파만 hits 에 들어온다)
    htf          : {짝 라벨: 'rev'|'fwd'|'mix', 'm1'·'m3'·'m5': 직하위 프레임 배열,
                    'e1'·'e3'·'e5': 그 프레임 EMA 배열, 'l1'·'l3'·'l5': 그 프레임 장기 5선 배열}
                   — 보통 `htf_map()` 결과를 그대로 넘긴다
    chg          : 당일 등락률(%)
    daily        : 일봉 배열('rev'|'fwd'|'mix'|None)
    today_tv_eok : 당일 거래대금(억원)
    daily_gap    : `daily_support()` 의 `daily_gap_pct` — 최근 10봉 저가 / 앞 50봉 전저점 - 1 (%)
    require_daily_support : 🛡️ 일봉 60봉 바닥지지(-1.5%) 스위치 (**기본 ON**)
                   ON  이면 `daily_gap >= -1.5` 여야 통과(부족·판정 불가는 차단)
                   OFF 이면 이 조건 없이 통과(68건 모드) — 배지로만 구분한다
    lower_long5_filter : 🧱 직하위 장기 5선(111~555) 역배열 스위치 (**기본 ON**)
                   ON  이면 직하위 5분·3분의 `111<222<333<444<555` 여야 통과
                       (혼조·정배열·봉 부족 555봉 미만은 차단)
    use_team_rev   : 🚀 C12+(2+3+4) 3번 — **1번팀(10·5)·0번팀(5·3) 둘 다 3선 역배열**이어야 통과
    use_team_h_rev : 🚀 C12+(2+3+4) 4번 — **하팀(10·5·3) 3선 역배열**이어야 통과
    team_rev       : `team_rev_flags()` 결과 `{T1·T0·H: bool}` — 스위치 ON 인데 없으면 차단(안전한 쪽)

    조건: ① 10↔5·5↔3 중 하나라도 당일 첫 돌파 + **그 직하위 8가중 3선 역배열
            + 그 직하위 일반 EMA(5·20·60) 역배열 + 그 직하위 장기 5선 역배열(스위치 ON)**
          ② 15·30·60분 모두 8가중 역배열 ③ 당일 등락 < +3.0%
          ④ 일봉 정배열 제외(역배열·혼조) ⑤ 당일 거래대금 3.6억↑
          ⑥ 🛡️ 일봉 60봉 바닥지지 -1.5% (스위치 ON 일 때)
          ⑦ 🚀 C12 업그레이드(2+3+4) — `use_team_rev` 면 1·0번팀, `use_team_h_rev` 면 하팀 3선 역배열
    """
    if not today_break:
        return False
    if not ultra_trigger_ok(tfs, htf, require_long5=bool(lower_long5_filter)):
        return False
    tr = team_rev or {}
    if use_team_rev and not (tr.get("T1") and tr.get("T0")):
        return False                    # 3번 — 1·0번팀 둘 다 역배열이어야 한다
    if use_team_h_rev and not tr.get("H"):
        return False                    # 4번 — 하팀(10·5·3) 역배열
    for t in ULTRA_HTF_TFS:
        if (htf or {}).get(t) != ALIGN_REV:
            return False
    if daily not in (ALIGN_REV, ALIGN_MIX):      # 정배열·판정 불가는 제외
        return False
    # 🛡️ 일봉 60봉 바닥지지 — 스위치 ON 이면 최근 10봉 저가가 전저점 대비 -1.5% 안쪽이어야 한다
    if require_daily_support and not daily_gap_ok(daily_gap):
        return False
    try:
        c = float(chg)
    except (TypeError, ValueError):
        return False
    if c >= ULTRA_MAX_CHG:
        return False
    try:
        tv = float(today_tv_eok)
    except (TypeError, ValueError):
        return False
    return tv >= ULTRA_MIN_TV_EOK


def _sma(vals, n):
    if len(vals) < n or n <= 0:
        return None
    return sum(vals[-n:]) / float(n)


def daily_align(bars_day):
    """일봉 종가 단순이평(5·20·60일선)으로 배열을 판정한다.

    rev  = 5일선 < 20일선 < 60일선 (역배열)
    fwd  = 5일선 > 20일선 > 60일선 (정배열)
    mix  = 그 밖(혼조)
    60봉이 모자라면 daily_align 은 None (판정 불가) — 옛 저장 결과와 같은 빈 값이다.
    """
    closes = [float(b["c"]) for b in (bars_day or []) if b.get("c")]
    ma5 = _sma(closes, 5)
    ma20 = _sma(closes, 20)
    ma60 = _sma(closes, 60)
    align = None
    if ma5 is not None and ma20 is not None and ma60 is not None:
        if ma5 < ma20 < ma60:
            align = ALIGN_REV
        elif ma5 > ma20 > ma60:
            align = ALIGN_FWD
        else:
            align = ALIGN_MIX
    return {
        "daily_align": align,
        "ma5": round(ma5, 2) if ma5 is not None else None,
        "ma20": round(ma20, 2) if ma20 is not None else None,
        "ma60": round(ma60, 2) if ma60 is not None else None,
        "align_bars": len(closes),
    }


# ------------------------------------------- 🛡️ 일봉 60봉 바닥지지(전저점)
#  시뮬레이션 `report_r4_relax.md` ②-a 와 같은 정의:
#    전저점 = 앞 50봉(최근 10봉 눌림 제외) 최저 **저가**
#    최근저 = 최근 10봉 최저 저가
#    갭(%)  = 최근저 / 전저점 - 1   →  `갭 >= -1.5` 면 "바닥지지"
#  기준은 **저가(low)** 이고, 진입일 봉(오늘 봉)은 완성봉이 아니므로 빼고 센다.
SUPPORT_BARS = 60          # 창 길이 — 앞 50봉 + 최근 10봉
SUPPORT_NEAR = 10          # 최근 눌림 구간
SUPPORT_GAP_MIN = -1.5     # 허용 오차(%) — 이보다 더 깨졌으면 전저점이탈


def _daily_low(b):
    """일봉 한 개의 기준 저가 — 저가가 없거나 0이면 종가로 대신한다(야후·통합차트 모두 l 을 준다)."""
    try:
        low = float(b.get("l") or 0.0)
    except (TypeError, ValueError):
        low = 0.0
    if low > 0:
        return low
    try:
        return float(b.get("c") or 0.0)
    except (TypeError, ValueError):
        return 0.0


def daily_support(bars_day, today=None):
    """🛡️ 일봉 60봉 바닥지지 판정 — `report_r4_relax.md` 규칙4(②-a -1.5%) 그대로.

    bars_day : 일봉 [{t,o,h,l,c,v}] (오름차순)
    today    : 진입일(`datetime.date`). 이 날 봉은 완성봉이 아니라서 뺀다.
               None 이면 **KST 오늘**. 60봉 미만이면 판정 불가(`daily_support=None`).

    반환: {daily_gap_pct, daily_prev_low, daily_recent_low,
           daily_support(bool|None), daily_support_bars(실제로 센 완성봉 수)}
    판정 불가면 `daily_support=None` — 화면에는 `—`, 안전픽은 스위치 ON 일 때 차단된다.
    """
    rows = [b for b in (bars_day or []) if b.get("t") is not None]
    cut = today or _day(int(time.time()))
    try:
        if isinstance(cut, str):
            cut = _dt.date.fromisoformat(cut[:10])
        rows = [b for b in rows if _day(int(b["t"])) < cut]
    except Exception:  # noqa: BLE001
        pass
    out = {"daily_gap_pct": None, "daily_prev_low": None, "daily_recent_low": None,
           "daily_support": None, "daily_support_bars": len(rows)}
    if len(rows) < SUPPORT_BARS:
        return out
    lows = [v for v in (_daily_low(b) for b in rows) if v > 0]
    if len(lows) < SUPPORT_BARS:          # 저가·종가가 모두 비어 있는 봉이 섞인 경우
        out["daily_support_bars"] = len(lows)
        return out
    prev_low = min(lows[-SUPPORT_BARS:-SUPPORT_NEAR])
    recent_low = min(lows[-SUPPORT_NEAR:])
    if prev_low <= 0:
        return out
    gap = (recent_low / prev_low - 1.0) * 100.0
    out.update({
        "daily_gap_pct": round(gap, 2),
        "daily_prev_low": round(prev_low, 2),
        "daily_recent_low": round(recent_low, 2),
        "daily_support": bool(gap >= SUPPORT_GAP_MIN - 1e-9),
    })
    return out


def daily_gap_ok(gap):
    """🛡️ 바닥지지 통과 여부 — `gap >= -1.5`. 판정 불가(None)·숫자 아님은 False.

    데이터가 모자란 신규상장주는 기존 일봉 배열(`daily_align=None`)과 같은 방식으로
    **차단**한다(안전한 쪽). 스위치를 끄면 이 조건 없이 통과한다.
    (부동소수 오차로 정확히 -1.5 가 -1.5000000000000013 이 되는 것을 막는 여유 1e-9)
    """
    try:
        return float(gap) >= SUPPORT_GAP_MIN - 1e-9
    except (TypeError, ValueError):
        return False


def ultra_flags(tfs, htf, chg, daily, today_tv_eok=None, today_break=True, daily_gap=None,
                lower_long5_filter=True, use_team_rev=False, use_team_h_rev=False,
                team_rev=None):
    """안전픽 두 모드 — (스위치 ON 결과, 스위치 OFF 결과)를 한 번에.

    화면은 ON 결과로 거르고, OFF 로 돌리면 배지(🛡️/⚠️)로 구분해 보여 준다.
    🧱 `lower_long5_filter`(직하위 장기 5선 역배열, 기본 ON)는 **두 모드에 똑같이** 적용된다
    — 배지의 'OFF'는 일봉 바닥지지 한 가지 기준만 바꾸는 예전 의미를 그대로 둔다.
    🚀 `use_team_rev`·`use_team_h_rev`(2+3+4 의 3·4번)도 두 모드에 똑같이 적용한다.
    """
    base = ultra_safe_ok(tfs, htf, chg, daily, today_tv_eok, today_break,
                         daily_gap=daily_gap, require_daily_support=False,
                         lower_long5_filter=lower_long5_filter,
                         use_team_rev=use_team_rev, use_team_h_rev=use_team_h_rev,
                         team_rev=team_rev)
    strict = bool(base) and daily_gap_ok(daily_gap)
    return bool(strict), bool(base)


def chg_pct(price, prev_close):
    """등락률(%) — 현재가 / 전일 종가."""
    try:
        p, pc = float(price), float(prev_close)
    except (TypeError, ValueError):
        return None
    if not p or not pc:
        return None
    return (p / pc - 1.0) * 100.0


def recommend_ok(align, tfs, pairs, chg, today_break=True):
    """🎯 오늘의 추천 조건 (실시간 스캔·백테스트 공통).

    일봉 역배열(5<20<60)  +  (15↔10 포착 포함 또는 2쌍 이상)
    +  기준일 등락 +5~15%  +  당일 첫 돌파(포착)
    """
    if align != ALIGN_REV:
        return False
    if not today_break:
        return False
    try:
        c = float(chg)
    except (TypeError, ValueError):
        return False
    if not (REC_MIN_CHG <= c <= REC_MAX_CHG):
        return False
    tfs = list(tfs or [])
    if REC_PAIR_TF in tfs:
        return True
    try:
        n = int(pairs or 0)
    except (TypeError, ValueError):
        n = 0
    return n >= 2


def _prices(out, bars):
    """최신가·직전 종가를 분봉(가장 잘게) 기준으로 채운다.

    직전 종가는 일봉의 직전 거래일 종가(KRX 정규장 종가)를 우선한다.
    통합차트(_AL)는 장후 19:00봉까지 있어 분봉만 보면 시간외 종가가 잡히기 때문.
    """
    base = (bars.get("5m") or bars.get("15m") or bars.get("30m")
            or bars.get("60m") or bars.get("1d"))
    if not base:
        return
    out["price"] = round(base[-1]["c"], 2)
    out["last_time"] = hhmm(base[-1]["t"])
    pc = None
    last_day = _day(base[-1]["t"])
    daily = bars.get("1d") or []
    for b in reversed(daily):
        if _day(b["t"]) < last_day:
            pc = b["c"]
            break
    if pc is None:
        pc = _prev_day_close(base)
        for alt in (bars.get("15m"), bars.get("30m"), bars.get("60m"), daily):
            if pc is None and alt:
                pc = _prev_day_close(alt)
    out["prev_close"] = round(pc, 2) if pc else None


def trade_value(bars_day, intraday=None):
    """오늘 거래대금(분봉 합산 우선) + 직전 60거래일 평균 (억원)."""
    if not bars_day:
        return {}
    daily = [(b, _day(b["t"])) for b in bars_day
             if (b.get("v") or 0) > 0 and (b.get("c") or 0) > 0]
    if not daily:
        return {}
    today_day = _day(intraday[-1]["t"]) if intraday else daily[-1][1]
    if intraday:
        vol = sum(b["v"] for b in intraday if _day(b["t"]) == today_day)
        last_c = intraday[-1]["c"]
        today_tv = last_c * vol if vol > 0 else daily[-1][0]["c"] * daily[-1][0]["v"]
    else:
        last_c = daily[-1][0]["c"]
        today_tv = last_c * daily[-1][0]["v"]
    prev = [b for b, d in daily if d < today_day][-60:]
    vals = [b["c"] * b["v"] for b in prev]
    avg = (sum(vals) / len(vals)) if vals else 0.0
    return {
        "today_tv_eok": round(today_tv / E8, 1),
        "avg60_tv_eok": round(avg / E8, 1),
        "tv_ratio_60": (round(today_tv / avg * 100.0, 1) if avg > 0 else None),
        "tv_days": len(vals),
        "tv_day": today_day.isoformat(),
    }


def _run_plan(out, bars, chart_points, chart_if_hits, mode="yahoo",
              completed_only=False, now_ts=None):
    """9개 타임프레임 판정. mode=kiwoom 이면 10분봉을 직접 쓰고 쌍 제한이 없다.

    `completed_only=True` 면 **분봉(1·3·5·10·15·30·60·120분)은 마감된 봉만** 쓴다.
    자동매매(trader)의 매수 판정 경로만 켠다 — 화면의 수동 검사는 실시간 그대로.
    """
    bars5 = bars.get("5m")
    bars15 = bars.get("15m")
    bars30 = bars.get("30m")
    bars60 = bars.get("60m")
    bars1 = bars.get("1m")
    bars_day = bars.get("1d")
    if mode == "kiwoom":
        bars10 = bars.get("10m")
        bars3 = bars.get("3m")
        bars120 = aggregate_grid(bars60, 120) if bars60 else None
        note_d120, lim_d120 = NOTE_120M_KC, 11
        note_60_30, lim_60_30 = None, None
        note_30_15, lim_30_15 = None, None
        note_5_3, note_3_1 = None, None
        hi60 = aggregate_grid(bars30, 60) if bars30 else None
    else:
        bars10 = aggregate10(bars5) if bars5 else None
        bars3 = bars.get("3m") or (aggregate3(bars1) if bars1 else None)
        bars120 = aggregate2(bars60) if bars60 else None
        note_d120, lim_d120 = NOTE_120M, 10
        note_60_30, lim_60_30 = RANGE_MISMATCH_NOTE, 12
        note_30_15, lim_30_15 = NOTE_30M_60D, 12
        note_5_3, note_3_1 = NOTE_YH_1M, None    # 야후 1분봉은 7일(약 910 3분봉)까지만
        hi60 = aggregate2(bars30) if bars30 else None
    bars_wk = aggregate_week(bars_day) if bars_day else None
    # (tf키, 상위봉, 하위봉, 상위분, 하위분, 쌍, note, limit, 상위 kind, 하위 kind)
    plan = (
        ("tf_w_d", bars_wk, bars_day, 7 * 24 * 60, 24 * 60, PAIRS_W, None, None, "week", "day"),
        ("tf_d_120", bars_day, bars120, 24 * 60, 120, PAIRS_D, note_d120, lim_d120, "day", "intraday"),
        ("tf_120_60", bars120, bars60, 120, 60, PAIRS, None, None, "intraday", "intraday"),
        ("tf_60_30", hi60, bars30, 60, 30, PAIRS, note_60_30, lim_60_30,
         "intraday", "intraday"),
        ("tf_30_15", bars30, bars15, 30, 15, PAIRS, note_30_15, lim_30_15,
         "intraday", "intraday"),
        ("tf_15_10", bars15, bars10, 15, 10, PAIRS_15_10, None, None, "intraday", "intraday"),
        ("tf_10_5", bars10, bars5, 10, 5, PAIRS, None, None, "intraday", "intraday"),
        ("tf_5_3", bars5, bars3, 5, 3, PAIRS_5_3, note_5_3, None, "intraday", "intraday"),
        ("tf_3_1", bars3, bars1, 3, 1, PAIRS_3_1, note_3_1, None, "intraday", "intraday"),
    )
    for key, hi, lo, hi_min, lo_min, pairs, note, limit, k_hi, k_lo in plan:
        if completed_only:
            # 🕯️ 완성봉 확정 — 진행 중인 반쪽 봉(예: 10:03 의 10:00~10:09 봉)은 뺀다.
            #   🕰️ 상위 봉이 마감된 순간 바로 판정한다 — 하위 봉의 창 마감을 기다리지 않는다
            #   (김규봉님 원칙, 2026-12-15 · `window_ready` 제거).
            hi = completed_bars(hi, hi_min, now_ts)
            lo = completed_bars(lo, lo_min, now_ts)
        if not hi or not lo or len(hi) <= 20 or len(lo) <= 20:
            continue
        res = analyze(hi, lo, pairs=pairs, max_pair_bars=len(lo),
                      chart_points=chart_points, hi_min=hi_min, lo_min=lo_min,
                      note=note, chart_if_hits=chart_if_hits,
                      kind_high=k_hi, kind_low=k_lo, limit_note_at=limit)
        res["tf"] = TF_LABELS[key]
        res["hi_min"] = hi_min
        res["lo_min"] = lo_min
        res["last_time"] = hhmm(hi[-1]["t"])
        out[key] = res
    # 🚀 C12+(2+3+4) 3·4번 — 1번팀(10·5)·0번팀(5·3)·하팀(10·5·3) 3선 역배열 (스위치 OFF 면 쓰지 않는다)
    try:
        out["team_rev"] = team_rev_flags(team_frame_bars(bars, mode), completed_only, now_ts)
    except Exception:            # noqa: BLE001 — 팀 판정 실패가 스캔 전체를 막지 않는다(차단으로 본다)
        out["team_rev"] = {k: False for k in TEAM_KEYS}
    return out


def scan_symbol(symbol, market, timeout=4.5, chart_points=0, deadline=None,
                chart_if_hits=False, code=None, completed_only=False, now_ts=None):
    """야후 분봉으로 한 종목의 9개 타임프레임 + 일봉 거래대금."""
    out = {"symbol": symbol, "market": market, "errors": []}
    t0 = time.time()
    attempts = 3 if deadline is None else 2
    with ThreadPoolExecutor(max_workers=6) as ex:
        jobs = {
            "60m": ex.submit(fetch_bars, symbol, "60m", "250d", timeout, attempts, deadline),
            "30m": ex.submit(fetch_bars, symbol, "30m", "60d", timeout, attempts, deadline),
            "15m": ex.submit(fetch_bars, symbol, "15m", "60d", timeout, attempts, deadline),
            "5m": ex.submit(fetch_bars, symbol, "5m", "60d", timeout, attempts, deadline),
            # 1분봉은 야후도 7일까지만 준다 (3분봉은 이걸로 직접 집계)
            "1m": ex.submit(fetch_bars, symbol, "1m", "7d", timeout, attempts, deadline),
            "1d": ex.submit(fetch_bars, symbol, "1d", "15y", timeout, attempts, deadline),
        }
        got = {}
        for key, fu in jobs.items():
            try:
                got[key] = fu.result()
            except Exception as e:  # noqa: BLE001
                got[key] = None
                if key not in ("1d", "1m"):      # 거래대금·초단타 실패는 화면에서 '—'로만
                    out["errors"].append(f"{key}:{e}")
    bars = {"60m": got.get("60m"), "30m": got.get("30m"), "15m": got.get("15m"),
            "5m": got.get("5m"), "1m": got.get("1m"), "1d": got.get("1d")}
    out["fetch_s"] = round(time.time() - t0, 2)
    out["source"] = "yahoo"
    tv = daily_trade_value(bars["1d"]) if bars["1d"] else {}
    if tv:
        out.update(tv)
    out.update(daily_align(bars["1d"]))
    out.update(daily_support(bars["1d"]))      # 🛡️ 일봉 60봉 바닥지지(-1.5%)
    _prices(out, bars)
    _stash_bars5(code or symbol, bars.get("5m"), completed_only, now_ts)
    return _run_plan(out, bars, chart_points, chart_if_hits, mode="yahoo",
                     completed_only=completed_only, now_ts=now_ts)


def scan_kiwoom(code, market, timeout=4.5, chart_points=0, deadline=None,
                chart_if_hits=False, completed_only=False, now_ts=None):
    """키움 통합차트(_AL) 분봉으로 스캔. 일봉(15년)·주봉은 야후 유지."""
    out = {"symbol": f"{code}", "market": market, "errors": []}
    t0 = time.time()
    with ThreadPoolExecutor(max_workers=1) as ex:
        daily_fu = ex.submit(fetch_bars, yahoo_symbol(code, market), "1d", "15y",
                             timeout, 2 if deadline else 3, deadline)
        try:
            kbars, source, ferr = fetch_kiwoom_bars(code, timeout=timeout, deadline=deadline)
        except Exception:
            ex.shutdown(wait=False)
            raise
        out["source"] = source
        out["errors"].extend(ferr)
        bars = {"60m": kbars.get("60"), "30m": kbars.get("30"), "15m": kbars.get("15"),
                "10m": kbars.get("10"), "5m": kbars.get("5"),
                "3m": kbars.get("3"), "1m": kbars.get("1"), "1d": None}
        try:
            bars["1d"] = daily_fu.result()
        except Exception as e:  # noqa: BLE001
            out["errors"].append(f"1d:{str(e)[:40]}")
        bars["1d"] = _merge_today_daily(bars["1d"], bars["5m"] or bars["10m"])
    out["fetch_s"] = round(time.time() - t0, 2)
    tv = trade_value(bars["1d"], bars["5m"]) if bars["1d"] else {}
    if tv:
        out.update(tv)
    out.update(daily_align(bars["1d"]))
    out.update(daily_support(bars["1d"]))      # 🛡️ 일봉 60봉 바닥지지(-1.5%)
    _prices(out, bars)
    _stash_bars5(code, bars.get("5m"), completed_only, now_ts)
    return _run_plan(out, bars, chart_points, chart_if_hits, mode="kiwoom",
                     completed_only=completed_only, now_ts=now_ts)


# ------------------------------------------------- 거래일·관심종목·등락률 목록
INDEX_SYMBOL = "^KS11"        # 코스피 지수 — 야후 거래일 목록 보조 소스
NAVER_RANK_URL = "https://stock.naver.com/api/domestic/market/stock/ranking"
NAVER_RANK_REFERER = "https://stock.naver.com/market/stock/kr/stocklist/upper"
NAVER_MARKET_STATUS = "https://stock.naver.com/api/stockSecurity/exchanges/market-status?exchanges=krx"


def market_calendar(timeout=5.0):
    """네이버 시장 상태 -> {today, is_trading_day, latest_trade_date, label}.

    latest.tradeBaseAt = 마지막으로 마감된 장의 거래일(휴장일·주말 반영).
    실패하면 None.
    """
    try:
        r = _sess().get(NAVER_MARKET_STATUS,
                        headers={"Referer": "https://stock.naver.com/"}, timeout=timeout)
        if r.status_code != 200:
            return None
        d = r.json() or {}
        sts = ((d.get("exchanges") or [{}])[0] or {}).get("statuses") or []
        if not sts:
            return None
        s0 = sts[0] or {}
        today = s0.get("today") or {}
        latest = (s0.get("latest") or {}).get("tradeBaseAt") or ""
        return {
            "today": str(today.get("date") or "")[:10],
            "is_trading_day": bool(today.get("isTradingDay")),
            "holiday": today.get("holidayDescription") or "",
            "latest_trade_date": str(latest)[:10],
            "server_time": str(d.get("serverTime") or ""),
        }
    except Exception:  # noqa: BLE001
        return None


def recent_trading_days(count=40, timeout=4.5):
    """코스피 일봉 날짜로 최근 거래일 목록(오름차순 'YYYY-MM-DD'). 실패하면 []."""
    try:
        bars = fetch_bars(INDEX_SYMBOL, "1d", "3mo", timeout=timeout, max_attempts=1)
    except Exception:  # noqa: BLE001
        return []
    days = sorted({_day(b["t"]).isoformat() for b in bars})
    return days[-count:]


def effective_trade_date(now, trading_days=None, calendar=None, open_min=SESSION_OPEN_MIN):
    """관심종목 기준 거래일('YYYY-MM-DD').

    - 08:59 이전(새벽·장 시작 전)이면 **직전 장 마감 거래일**
    - 주말·휴장일이면 **최근 거래일**
    - 09:00 이후 거래일이면 **오늘**

    calendar(네이버 시장 상태) 우선, 없으면 trading_days(야후 거래일 목록),
    둘 다 없으면 평일 기준으로 계산한다.
    """
    today = now.date()
    mins = now.hour * 60 + now.minute
    iso_today = today.isoformat()
    before_open = mins < open_min
    if calendar:
        latest = str(calendar.get("latest_trade_date") or "")[:10]
        if before_open and latest:
            return latest
        if not before_open and calendar.get("is_trading_day") \
                and str(calendar.get("today") or "")[:10] == iso_today:
            return iso_today
        if latest:
            return latest
    days = sorted({str(d)[:10] for d in (trading_days or []) if d})
    cand = [d for d in days if (d < iso_today if before_open else d <= iso_today)]
    if cand:
        # 거래일 목록이 오늘 봉을 아직 못 받았을 때(야후 지연): 장중 평일이면 오늘로 본다
        if not before_open and today.weekday() < 5 and cand[-1] < iso_today:
            return iso_today
        return cand[-1]
    d = today
    if before_open:
        d -= _dt.timedelta(days=1)
    while d.weekday() >= 5:      # 토·일
        d -= _dt.timedelta(days=1)
    return d.isoformat()


def watch_stats(daily, intraday, added_date, high_from=None, base_price=None,
                current_price=None):
    """관심종목 수익률 계산 (순수 함수).

    daily     : 일봉 [{t,o,h,l,c,v}] (오름차순)
    intraday  : 분봉 [{t,o,h,l,c,v}] (있으면 최신가·당일 고가에 사용)
    added_date: 기준일 'YYYY-MM-DD' — 이날 종가가 등록 기준가
    high_from : 최고가 집계 시작일 (기본 added_date)
    base_price: 등록 시점 기준가 (장중 등록이면 그때 가격)

    반환: added_price, base_day, current_price, max_high_since,
          return_pct, max_return_pct, last_time
    """
    out = {"added_price": None, "base_day": None, "current_price": None,
           "max_high_since": None, "return_pct": None, "max_return_pct": None,
           "last_time": None}
    closes, highs = {}, {}
    for b in daily or []:
        d = _day(b["t"]).isoformat()
        closes[d] = b["c"]
        highs[d] = b["h"]
    for b in intraday or []:
        d = _day(b["t"]).isoformat()
        if b["h"] > highs.get(d, 0):
            highs[d] = b["h"]
    base = base_price
    if base is None:
        le = [d for d in closes if d <= added_date]
        if not le:
            return out
        out["base_day"] = max(le)
        base = closes[out["base_day"]]
    else:
        out["base_day"] = added_date
    if not base or base <= 0:
        return out
    out["added_price"] = round(float(base), 2)

    cur = current_price
    if cur is None and intraday:
        cur = intraday[-1]["c"]
        out["last_time"] = hhmm(intraday[-1]["t"])
    if cur is None and daily:
        cur = daily[-1]["c"]
        out["last_time"] = daystr(daily[-1]["t"])
    if cur is None:
        cur = base
    out["current_price"] = round(float(cur), 2)

    hf = (high_from or added_date)[:10]
    cands = [h for d, h in highs.items() if d >= hf]
    cands += [b["h"] for b in intraday or [] if _day(b["t"]).isoformat() >= hf]
    mh = max(cands) if cands else max(out["current_price"], float(base))
    out["max_high_since"] = round(float(mh), 2)
    out["return_pct"] = round((out["current_price"] / float(base) - 1.0) * 100.0, 2)
    out["max_return_pct"] = round((float(mh) / float(base) - 1.0) * 100.0, 2)
    return out


def daily_from_intraday(bars, close_hm=(15, 30)):
    """분봉 -> 일별 봉(그날 정규장 마감 종가 기준). 고가·저가·거래량은 그날 전부."""
    groups = {}
    for b in bars or []:
        d = _day(b["t"])
        g = groups.get(d)
        if g is None:
            groups[d] = {"t": int(_dt.datetime.combine(d, _dt.time(9, 0), tzinfo=KST).timestamp()),
                         "o": b["o"], "h": b["h"], "l": b["l"], "c": b["c"],
                         "v": b["v"], "c_reg": None}
            g = groups[d]
        if b["h"] > g["h"]:
            g["h"] = b["h"]
        if b["l"] < g["l"]:
            g["l"] = b["l"]
        g["c"] = b["c"]
        g["v"] += b["v"]
        hh = _dt.datetime.fromtimestamp(b["t"], KST)
        if (hh.hour, hh.minute) <= close_hm:
            g["c_reg"] = b["c"]
    out = []
    for d in sorted(groups):
        g = groups[d]
        if g["c_reg"] is not None:
            g["c"] = g["c_reg"]
        g.pop("c_reg", None)
        out.append(g)
    return out


def watch_quote(code, market, timeout=4.5, deadline=None, prefer_kiwoom=True):
    """관심종목 갱신용 시세. 키움 통합차트 60분봉(1회) 우선, 실패하면 야후.

    반환 {"daily": 일별봉(정규장 종가), "intraday": 분봉, "source", "errors"}
    """
    errors = []
    if prefer_kiwoom and relay_ready():
        try:
            bars, src, err = fetch_kiwoom_bars(code, timeout=timeout, deadline=deadline,
                                              tics=(("60", 2),))
            b60 = bars.get("60") or []
            if len(b60) >= 30:
                return {"daily": daily_from_intraday(b60), "intraday": b60,
                        "source": src, "errors": list(err or [])}
            errors.append(f"kiwoom:empty{len(b60)}")
        except Exception as e:  # noqa: BLE001
            errors.append(f"kiwoom:{type(e).__name__}")
    sym = yahoo_symbol(code, market)
    out = {"daily": [], "intraday": [], "source": "yahoo", "errors": errors}
    with ThreadPoolExecutor(max_workers=2) as ex:
        f1 = ex.submit(fetch_bars, sym, "1d", "1mo", timeout, 2, deadline)
        f2 = ex.submit(fetch_bars, sym, "60m", "1mo", timeout, 2, deadline)
        try:
            out["daily"] = f1.result()
        except Exception as e:  # noqa: BLE001
            out["errors"].append(f"1d:{type(e).__name__}")
        try:
            out["intraday"] = f2.result()
        except Exception as e:  # noqa: BLE001
            out["errors"].append(f"60m:{type(e).__name__}")
    if not out["daily"] and not out["intraday"]:
        raise RuntimeError("quote empty: " + ("; ".join(out["errors"]) or code))
    if not out["daily"]:
        out["daily"] = daily_from_intraday(out["intraday"])
    return out


def parse_up3(items, min_rate=3.0):
    """네이버 실시간 랭킹 items -> 당일 등락률 min_rate 이상 종목만.

    itemCode/itemName/marketType/krx{tradableStatus, changeRate} 구조.
    """
    out, seen = [], set()
    for x in items or []:
        if not isinstance(x, dict):
            continue
        if str(x.get("stockEndType") or "stock") != "stock":
            continue
        mk = str(x.get("marketType") or "").upper()
        if mk not in ("KOSPI", "KOSDAQ"):
            continue
        code = str(x.get("itemCode") or "")
        if len(code) != 6 or not code.isdigit() or code in seen:
            continue
        kr = x.get("krx") or {}
        if not isinstance(kr, dict):
            continue
        st = str(kr.get("tradableStatus") or "")
        if st and st != "tradable":      # 거래정지·정리매매 등은 뺀다
            continue
        try:
            rate = float(str(kr.get("changeRate")).replace(",", ""))
        except (TypeError, ValueError):
            continue
        if rate < float(min_rate):
            continue
        name = str(x.get("itemName") or "").strip()
        if not name:
            continue
        seen.add(code)
        out.append({"code": code, "name": name, "market": mk,
                    "chg": round(rate, 2), "price": _kc_num(kr.get("currentPrice")),
                    "tv": _kc_num(kr.get("tradingValue")) or 0})
    out.sort(key=lambda s: -s["chg"])
    return out


def top_by_value(stocks, n=100):
    """+3% 목록에서 당일 거래대금(tradingValue) 내림차순 상위 n종목."""
    ranked = sorted(stocks or [], key=lambda s: -float(s.get("tv") or 0))
    return ranked[:int(n)]


def fetch_up3_stocks(min_rate=3.0, max_pages=20, timeout=6.0):
    """네이버 증권 실시간 랭킹(등락률 내림차순)에서 min_rate 이상 전 종목.

    index=페이지 번호(0부터). 정렬이 등락률 내림차순이라 기준 미만이 나오면 멈춘다.
    """
    items = []
    base = _sess()
    for page in range(max_pages):
        r = base.get(NAVER_RANK_URL,
                     params={"exchangeType": "krx", "index": page, "size": 100,
                             "listingType": "changeRateDescUpAll"},
                     headers={"Referer": NAVER_RANK_REFERER, "Accept": "application/json"},
                     timeout=timeout)
        if r.status_code != 200:
            raise RuntimeError(f"naver rank HTTP {r.status_code}")
        d = r.json() or {}
        its = d.get("items") or []
        if not its:
            break
        items.extend(its)
        last = None
        for x in reversed(its):
            try:
                last = float(str((x.get("krx") or {}).get("changeRate")))
                break
            except (TypeError, ValueError):
                continue
        if last is not None and last < float(min_rate):
            break
        if not d.get("hasNext"):
            break
    return parse_up3(items, min_rate)


# ======================================================= 📈 분봉 차트 (/api/chart)
#  종목 하나의 한 분봉(1·3·5·10·15·30·60·120분)을 캔들 + **8가중 이평 14선(11~99 · 111~555)**
#  + 일반 EMA(5·20·60) 시계열로 내려 준다. 계산은 위의 WeightedMA/ema_series 를 그대로 쓰므로
#  스캔·자동매매 판정과 같은 값이 나온다(555선까지 보려면 600봉 이상 필요).
#  120분봉은 키움 tic_scope 에 없어서 **60분봉을 2시간 격자로 묶어**(aggregate_grid) 만든다 —
#  스캔의 120↔60 짝 판정과 같은 봉이 된다.
CHART_TFS = (1, 3, 5, 10, 15, 30, 60, 120)    # 지원 분봉
CHART_BASE_TF = {120: 60}                      # 120분봉 = 60분봉 tic 을 받아 집계
CHART_DEFAULT_TF = 5
CHART_LIMIT_DEFAULT = 180                      # 한 번에 내려 주는 봉 수(화면 기본)
CHART_LIMIT_MIN, CHART_LIMIT_MAX = 30, 900     # 너무 적으면 못 읽고, 많으면 응답·그리기 부담
CHART_PAIR_LIMIT_MAX = 2400                    # 짝 2단 아래 패널 — 같은 기간을 보려면 배수만큼 더 필요
CHART_NEED_BARS = 600                          # 8가중 555선 + 화면 여유
CHART_WARM_BARS = 554                          # 워밍업 — 보여 줄 첫 봉 앞에 554봉이 더 있어야 555선이 채워진다
CHART_MA_PERIODS = BASE_NS                     # 11·22·33·44·55·66·77·88·99 / 111·222·333·444·555
# 🆕 초단기 5선 — C2W1(1분봉 11~99 정배열 + 단기 역→정 전환)의 `SHORT = (1, 3, 5, 7, 9)`.
#    strat3 와 **같은 WeightedMA.ma()** 를 그대로 쓴다(차트 응답 ma 에 키 '1'·'3'·'5'·'7'·'9' 로 추가).
CHART_ULTRA_PERIODS = (1, 3, 5, 7, 9)
CHART_EMA_PERIODS = EMA_PERIODS                # 5·20·60
# ka10080 한 페이지 ≈ 900봉 — 아래 값은 **최소 깊이**다(1·3분봉은 짧아서 조금 더 깊게 받는다).
# 요청한 limit 이 크면 chart_pages_for() 가 워밍업(CHART_WARM_BARS)까지 계산해 페이지를 늘린다
# (limit=900 → 최소 1,454봉 필요 → 5~60분봉 2페이지 · 120분봉 4페이지).
CHART_PAGES = {1: 2, 3: 2, 5: 1, 10: 1, 15: 1, 30: 1, 60: 1, 120: 2}
CHART_CACHE_MAX = 64           # (종목, 분봉) 조합 상한
CHART_CACHE_BARS = 45000       # 캐시에 남기는 봉 수 합 상한 — 봉 1개 ≈ 0.43KB → 약 19MB(512MB 서버)
# 야후 fallback(키움 중계가 막혔을 때) — (interval, range, 집계 함수)
CHART_YAHOO = {1: ("1m", "7d", None), 3: ("1m", "7d", "agg3"),
               5: ("5m", "60d", None), 10: ("5m", "60d", "agg10"),
               15: ("15m", "60d", None), 30: ("30m", "60d", None),
               60: ("60m", "250d", None), 120: ("60m", "250d", "agg120")}

_chart_cache = {}          # (code, tf) -> (시각, bars, source, errors, 받은 깊이) — 같은 화면을 두 번 열 때 재사용
_chart_lock = threading.Lock()
CHART_CACHE_TTL = 20.0     # 초 — 마지막 봉이 20초까지만 묵는다


def _chart_cache_bars():
    return sum(len(v[1]) for v in _chart_cache.values())


def _chart_cache_trim():
    """메모리 보호 — 오래된 순으로 지워 조합 수·봉 수 상한을 지킨다(락은 부르는 쪽이 잡는다).

    limit=900 봉을 보려면 1,800봉까지 받아 두므로, 조합 수만 세면 봉이 큰 캐시가 쌓여
    메모리를 크게 먹는다. 봉 수 합(CHART_CACHE_BARS)도 함께 본다.
    """
    while _chart_cache and (len(_chart_cache) > CHART_CACHE_MAX
                            or _chart_cache_bars() > CHART_CACHE_BARS):
        for k in sorted(_chart_cache, key=lambda x: _chart_cache[x][0])[:8]:
            _chart_cache.pop(k, None)


def chart_tf(raw):
    """'5'·5·'5분' → 5 (허용 1·3·5·10·15·30·60·120 밖이면 기본 5)."""
    try:
        v = int(str(raw).strip().replace("분", ""))
    except (TypeError, ValueError):
        return CHART_DEFAULT_TF
    return v if v in CHART_TFS else CHART_DEFAULT_TF


def chart_limit(raw):
    try:
        v = int(float(raw))
    except (TypeError, ValueError):
        return CHART_LIMIT_DEFAULT
    return max(CHART_LIMIT_MIN, min(CHART_LIMIT_MAX, v))


def chart_ratio(raw):
    """짝 배수(하위 기간 = 상위 기간 × k) — 1이 아닌 0.5~12 사이 값만 받는다."""
    try:
        v = float(str(raw).strip())
    except (TypeError, ValueError):
        return None
    if not (0.5 <= v <= 12.0) or abs(v - 1.0) < 1e-9:
        return None
    return v


def chart_pair_list(label=None, ratio=None):
    """짝 2단 **아래 패널**의 이평 목록 — (배수 k, [(상위 n, 하위 기간 p), …]) 또는 (None, None).

    `label` 은 엔진의 짝 이름("5_3" 등)이다 — 그 짝이 판정에 쓰는 `PAIRS_BY_TF` 목록을
    **그대로** 돌려주므로 차트에 그리는 기간이 스캔·자동매매 기간과 한 자리도 어긋나지 않는다.
    예) `5_3` → 11→18.33, 22→36.67, 55→91.67, 111→185, 555→925 (5/3배)
    """
    lab = str(label or "").strip()
    if lab:
        for _key, l, h, lo in TF_SPECS:
            if l == lab and h > lo and h in CHART_TFS and lo in CHART_TFS:
                return pairs_for_tf(lab), h / float(lo)
        return None, None
    k = chart_ratio(ratio)
    if k is None:
        return None, None
    for lab2 in ("15_10", "5_3", "3_1"):       # 소수 배수 짝은 엔진 목록을 그대로
        for _key, l, h, lo in TF_SPECS:
            if l == lab2 and abs(k - h / float(lo)) < 1e-9:
                return PAIRS_BY_TF[lab2], k
    return _ratio_pairs(k), k                   # 2배수(120↔60 … 10↔5) 등


def chart_ma_key(p):
    """이평 기간 → 응답 키('185'·'36.67') — 화면 시리즈 이름과 같게 만든다."""
    p = float(p)
    if abs(p - round(p)) < 1e-9:
        return str(int(round(p)))
    return ("%.2f" % p).rstrip("0").rstrip(".")


def chart_pages_for(tf, need_bars=0):
    """ka10080 을 몇 페이지 받아야 `need_bars` 봉을 채울 수 있나(≈900봉/페이지).

    `need_bars` 는 **보여 줄 봉 + 555선 워밍업**이다(tf=120 은 60분봉 2개를 묶으므로 2배).
    0 이면 화면 기본(180봉 + 워밍업)만큼 — 예전 CHART_PAGES 와 같은 깊이다.
    """
    tf = chart_tf(tf)
    base = CHART_BASE_TF.get(tf)
    rows = int(need_bars) if need_bars else (CHART_LIMIT_DEFAULT + CHART_WARM_BARS)
    if base:
        rows *= max(1, tf // base)          # 120분봉 = 60분봉 2개를 묶는다
    want = max(1, -(-rows // KC_ROWS_PER_PAGE))      # ceil
    return max(CHART_PAGES.get(tf, 1), want)         # 최소 깊이는 지킨다


def _yahoo_chart_bars(code, market, tf, timeout=4.5, deadline=None):
    """야후 분봉 fallback — 3·10·120분봉은 받은 봉에서 집계한다."""
    interval, rng, agg = CHART_YAHOO[tf]
    bars = fetch_bars(yahoo_symbol(code, market), interval, rng, timeout=timeout,
                      max_attempts=2 if deadline else 3, deadline=deadline)
    if agg == "agg3":
        bars = aggregate3(bars)
    elif agg == "agg10":
        bars = aggregate10(bars)
    elif agg == "agg120":
        bars = aggregate_grid(bars, 120)
    return bars


def fetch_chart_bars(code, market, tf, timeout=6.0, deadline=None, need_bars=0):
    """한 종목·한 분봉의 봉(오름차순). 키움 통합차트(_AL) → 실패하면 야후.

    반환: (bars, source, errors). 둘 다 실패하면 RuntimeError.
    (20초 재사용 캐시는 chart_payload 가 맡는다 — 화면을 두 번 열 때 키움 호출을 아낀다)
    `need_bars` — 워밍업까지 쳐서 필요한 봉 수. 그만큼 페이지를 받는다(chart_pages_for).
    """
    tf = chart_tf(tf)
    base = CHART_BASE_TF.get(tf)          # 120분봉 → 60분봉 받아서 2시간 격자로 집계
    tic = str(base or tf)
    errors = []
    pages = chart_pages_for(tf, need_bars)
    bars, source = None, ""
    for cd, src in ((f"{code}_AL", "kiwoom_al"), (str(code), "kiwoom_krx")):
        try:
            rows = _kc_chart(cd, tic, pages, timeout=timeout,
                             attempts=2, deadline=deadline)
            got = kc_rows_to_bars(rows)
            if base and got:
                got = aggregate_grid(got, tf)
            if len(got) >= 30:
                bars, source = got, src
                break
            errors.append(f"{src}:{len(got)}봉")
        except Exception as e:  # noqa: BLE001
            errors.append(f"{src}:{str(e)[:50]}")
    if bars is None:
        try:
            got = _yahoo_chart_bars(code, market, tf, timeout=timeout, deadline=deadline)
            if len(got) >= 30:
                bars, source = got, "yahoo"
            else:
                errors.append(f"yahoo:{len(got)}봉")
        except Exception as e:  # noqa: BLE001
            errors.append(f"yahoo:{str(e)[:50]}")
    if not bars:
        raise RuntimeError("; ".join(errors)[:160] or "분봉 없음")
    return bars, source, errors


def chart_payload(code, market, tf=CHART_DEFAULT_TF, limit=CHART_LIMIT_DEFAULT,
                  timeout=6.0, deadline=None, fresh=False, pair=None, ratio=None):
    """📈 분봉 차트 한 장 — 캔들 + 8가중 이평 14선 + 초단기 5선(1·3·5·7·9) + EMA(5·20·60) 시계열.

    반환 키
      tf=120 이면 60분봉을 2시간 격자로 집계한 봉을 쓴다.
      `pair`("5_3" 등)·`ratio`(1.6667 등)를 주면 **짝 2단 아래 패널용** — 기본 11~555 대신
      상위 봉 기간에 짝이 되는 하위 봉 기간(18.33 … 925)의 이평을 계산해 준다.
      (워밍업도 가장 긴 짝 기간까지 받으므로 555↔925 같은 긴 선도 값이 찬다)

      t·o·h·l·c·v : 최근 limit봉(오름차순). t 는 'MM/DD HH:MM' (포착 시각과 같은 형식)
      ma          : {'11': [...], … '555': [...], '1'·'3'·'5'·'7'·'9': [...]} — 봉과 같은 길이,
                    계산 불가한 앞자리는 None. '1'·'3'·'5'·'7'·'9' 는 **초단기 5선**(C2W1 단기 전환)으로
                    짝 모드(pair/ratio)에서는 빠지고 키가 하위 기간: {'18.33': [...], … '925': [...]} 가 된다.
      ma_pairs    : 짝 모드에서만 — [{'n': 11, 'p': 18.33, 'key': '18.33'}, …] (색·굵기는 n 으로 맞춘다)
      pair_ratio  : 짝 모드에서만 — 배수(1.6667)
      ema         : {'5': [...], '20': [...], '60': [...]}
      prev_close  : 직전 거래일 종가(등락률 계산용)
      total       : 계산에 쓴 전체 봉 수(555선 판정 여부를 화면이 알 수 있게)
    """
    tf = chart_tf(tf)
    limit = chart_limit(limit)
    plist, kratio = chart_pair_list(pair, ratio)
    warm = CHART_WARM_BARS              # 보여 줄 limit봉 + 555선 워밍업
    if plist:
        # 아래 패널은 배수가 클수록 같은 기간에 봉이 더 많다 — 위(5분) 900봉이 덮는 기간을
        # 아래(3분)에서도 덮으려면 900×5/3 = 1,500봉이 필요하다(아니면 왼쪽이 빈다).
        limit = max(limit, min(int(math.ceil(limit * kratio)), CHART_PAIR_LIMIT_MAX))
        warm = max(warm, int(math.ceil(max(p for _n, p in plist))) + 1)
    need = limit + warm
    key = (str(code), tf, round(kratio, 6) if plist else 0)
    hit = None
    if not fresh:
        with _chart_lock:
            hit = _chart_cache.get(key)
        if hit and (time.time() - hit[0]) >= CHART_CACHE_TTL:
            hit = None
        elif hit and hit[4] < need and len(hit[1]) >= hit[4]:
            hit = None                  # 더 얕게 받아 둔 봉 — 과거를 더 볼 수 있게 다시 받는다
    if hit:
        bars, source, errors = hit[1], "cache:" + hit[2], list(hit[3])
    else:
        bars, source, errors = fetch_chart_bars(code, market, tf, timeout=timeout,
                                               deadline=deadline, need_bars=need)
        with _chart_lock:
            _chart_cache[key] = (time.time(), bars, source, errors, need)
            _chart_cache_trim()
    wm = WeightedMA(bars)
    n = wm.n
    k = min(limit, n)
    ma, ema = {}, {}
    if plist:
        # 아래 패널 — 위 봉 n 의 시간 폭을 하위 봉 p개로 옮긴 이평(스캔 판정과 같은 값)
        for _n, p in plist:
            ma[chart_ma_key(p)] = [None if v is None else round(v, 2) for v in wm.ma_series(p, k)]
    else:
        for p in CHART_MA_PERIODS:
            ma[str(p)] = [None if v is None else round(v, 2) for v in wm.ma_series(p, k)]
        # 🆕 초단기 5선(1·3·5·7·9) — C2W1 의 SHORT 그대로. 8가중 이평 한 봉 값(기간 1 = 대표가격 HLC/3)
        for p in CHART_ULTRA_PERIODS:
            ma[str(p)] = [None if v is None else round(v, 2) for v in wm.ma_series(p, k)]
    for p in CHART_EMA_PERIODS:
        ser = ema_series(wm.closes, p)[n - k:]
        ema[str(p)] = [None if v is None else round(v, 2) for v in ser]
    tail = bars[n - k:]
    out = {
        "code": str(code), "market": market, "tf": tf, "tf_label": f"{tf}분봉",
        "source": source, "errors": errors,
        "total": n, "bars": k, "need_bars": CHART_NEED_BARS,
        "t": [hhmm(b["t"]) for b in tail],
        "o": [_px(b["o"]) for b in tail],
        "h": [_px(b["h"]) for b in tail],
        "l": [_px(b["l"]) for b in tail],
        "c": [_px(b["c"]) for b in tail],
        "v": [int(b["v"] or 0) for b in tail],
        "ma": ma, "ema": ema,
        "prev_close": _px(_prev_day_close(bars)) if _prev_day_close(bars) else None,
        "last_time": hhmm(tail[-1]["t"]),
        "last_day": _day(tail[-1]["t"]).isoformat(),
    }
    if plist:
        out["pair_ratio"] = round(kratio, 6)
        out["ma_pairs"] = [{"n": _n, "p": p, "key": chart_ma_key(p)} for _n, p in plist]
    return out


def scan_stock(code, market, timeout=4.5, chart_points=0, deadline=None,
               chart_if_hits=False, prefer_kiwoom=True, completed_only=False,
               now_ts=None):
    """키움 통합차트 우선, 안 되면 야후 분봉으로 자동 fallback.

    `completed_only=True` — **자동매매 매수 판정용**. 진행 중인 반쪽 분봉을 빼고
    직전까지 마감된 봉만으로 판정한다(`trader._default_scan`).
    화면의 수동 검사·스캔은 기본(False) 그대로 실시간 봉을 본다.
    """
    if prefer_kiwoom and relay_ready():
        try:
            return scan_kiwoom(code, market, timeout=timeout, chart_points=chart_points,
                               deadline=deadline, chart_if_hits=chart_if_hits,
                               completed_only=completed_only, now_ts=now_ts)
        except TimeoutError:
            raise
        except Exception as e:  # noqa: BLE001
            # 중계 서버가 막혔을 때는 야후에 새 시간을 줘야 화면이 빈손이 안 된다
            fb_deadline = None if deadline is None else time.time() + 2.5
            res = scan_symbol(yahoo_symbol(code, market), market, timeout=timeout,
                              chart_points=chart_points, deadline=fb_deadline,
                              chart_if_hits=chart_if_hits, completed_only=completed_only,
                              now_ts=now_ts)
            res["source"] = "yahoo"
            res["errors"].append(f"kiwoom:{str(e)[:60]}")
            return res
    return scan_symbol(yahoo_symbol(code, market), market, timeout=timeout,
                       chart_points=chart_points, deadline=deadline,
                       chart_if_hits=chart_if_hits, completed_only=completed_only,
                       now_ts=now_ts)


if __name__ == "__main__":
    r = scan_symbol("452190.KQ", "KOSDAQ", chart_points=40)
    print(json.dumps({k: v for k, v in r.items() if not k.startswith("tf_")}, ensure_ascii=False))
    for key, lab, *_ in TF_SPECS:
        d = r.get(key)
        if not d:
            print(key, "(없음)")
            continue
        print(key, "bars", d["bars_h"], d["bars_l"], "hits", len(d["hits"]))
        for row in d["rows"]:
            print("  ", row["n"], row["n2"], row.get("ma_h"), row.get("ma_l"),
                  row.get("over"), row.get("under"), row.get("matched"), row.get("why", ""))
