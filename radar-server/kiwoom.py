"""키움 REST API 직접 호출 클라이언트.

기존 `/opt/kiwoom_relay.py` 가 하던 일(토큰 발급 + ka10080 페이지 이어받기)을
radar-server 안에서 그대로 수행한다. `/chart` 라우트가 이 모듈을 써서
예전과 똑같은 `{"ok": true, "rows": [...]}` 응답을 돌려준다.

- 토큰: POST {base}/oauth2/token  {"grant_type":"client_credentials",
        "appkey":…, "secretkey":…}  →  {"token": …, "expires_dt": …}
- 차트: POST {base}/api/dostk/chart
        헤더 authorization: Bearer <token>, api-id: ka10080, cont-yn/next-key
        본문 {"stk_cd": "005930", "tic_scope": "5", "upd_stkpc_tp": "1"}
        응답 키: stk_min_pole_chart_qry

키움은 초당 호출 수를 제한하므로 모든 호출을 전역 간격(gap)으로 벌린다.
게이트웨이가 간헐적으로 502/503/504 를 돌려주므로 **조회성 호출만** 0.5초 → 1.0초
쉬고 최대 2회 다시 보낸다(실전 주문은 이중 주문 방지를 위해 재시도하지 않는다).
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import threading
import time

import requests

DEFAULT_BASE = "https://api.kiwoom.com"
CHART_PATH = "/api/dostk/chart"
CHART_API_ID = "ka10080"
CHART_LIST_KEY = "stk_min_pole_chart_qry"

# 📡 종목 목록 — 네이버 금융 대신 키움 순위정보로 받는다 (KRX+NXT 통합 `stex_tp=3`)
RANK_PATH = "/api/dostk/rkinfo"
CHANGE_RATE_API_ID = "ka10027"              # 전일대비등락률상위요청
CHANGE_RATE_LIST_KEY = "pred_pre_flu_rt_upper"
TRADING_VALUE_API_ID = "ka10032"            # 거래대금상위요청
TRADING_VALUE_LIST_KEY = "trde_prica_upper"
STOCK_INFO_PATH = "/api/dostk/stkinfo"
STOCK_INFO_API_ID = "ka10099"               # 종목정보 리스트 (KOSPI·KOSDAQ 구분)
STOCK_INFO_LIST_KEY = "list"

# 🤖 자동매매 — 계좌(kt00004) · 주문(kt10000 매수 / kt10001 매도)
ACNT_PATH = "/api/dostk/acnt"
ACNT_API_ID = "kt00004"
ORDR_PATH = "/api/dostk/ordr"
BUY_API_ID = "kt10000"
SELL_API_ID = "kt10001"
# 🧾 주문 후 실제 체결 확인 — 계좌별주문체결내역상세(kt00007) · 주식취소주문(kt10003)
ORDER_DETAIL_API_ID = "kt00007"
ORDER_DETAIL_LIST_KEY = "acnt_ord_cntr_prps_dtl"
CANCEL_API_ID = "kt10003"


# 🔁 게이트웨이 일시 오류 — 조회성 호출만 0.5초 → 1.0초 쉬고 최대 2회 다시 보낸다.
#    (2026-12-11 오전 키움 게이트웨이에서 간헐적 HTTP 502 가 나와 보강)
GATEWAY_RETRY_STATUS = (502, 503, 504)
GATEWAY_RETRY_DELAYS = (0.5, 1.0)


class KiwoomError(RuntimeError):
    def __init__(self, msg, code=None, status=None):
        super().__init__(msg)
        self.code = code
        self.status = status


# ------------------------------------------------------- 파싱 도우미(순수 함수)
def clean_code(raw):
    """`005930` · `005930_AL` · `005930_NX` → `005930`. 6자리 숫자가 아니면 빈 값."""
    s = str(raw or "").strip()
    if not s:
        return ""
    s = s.split("_")[0].strip()
    return s if len(s) == 6 and s.isdigit() else ""


def num(raw, default=None):
    """키움 숫자 문자열 → float. `+12,300` · `-3.21` · `00012300` 모두 받는다."""
    s = str(raw if raw is not None else "").replace(",", "").strip()
    if not s or s in ("+", "-"):
        return default
    try:
        return float(s)
    except (TypeError, ValueError):
        return default


def _code6(raw):
    """키움 응답의 종목번호 → 6자리 코드. `A005930`(접두어)·`005930_AL` 도 받는다."""
    s = str(raw or "").strip().split("_")[0].strip()
    if len(s) >= 6 and s[-6:].isdigit():
        return s[-6:]
    return clean_code(s)


def _ord_key(raw):
    """주문번호 비교용 — 앞의 0 을 떼고 문자열로(0000123 = 123)."""
    s = str(raw or "").strip()
    s = s.lstrip("0")
    return s or "0"


def parse_order_detail(rows, ord_no=None, code=None):
    """kt00007 `acnt_ord_cntr_prps_dtl` → **한 주문의 체결 요약**(순수 함수).

    반환: {found, ord_no, code, ord_qty, filled, remain, fill_px, cancelled, state}
      · filled  : 체결수량 합계(단위 1주)
      · fill_px : 체결단가 **수량가중 평균**(체결이 없으면 None)
      · remain  : 주문잔량(없으면 주문수량-체결수량)
      · state   : "filled"(전량) · "partial"(일부) · "unfilled"(0) · "cancelled" · "not_found"
    수량·단가는 `0000000010` 처럼 0 패딩된 문자열로 오고, 매도는 음수 부호가 붙기도 해서
    수량은 절댓값으로 읽는다.
    """
    want = _ord_key(ord_no) if ord_no else ""
    want_code = _code6(code) if code else ""
    found = []
    for x in rows or []:
        if not isinstance(x, dict):
            continue
        if want and _ord_key(x.get("ord_no")) != want:
            continue
        if want_code and _code6(x.get("stk_cd")) != want_code:
            continue
        found.append(x)
    if not found:
        return {"found": False, "ord_no": str(ord_no or ""), "code": want_code,
                "ord_qty": 0, "filled": 0, "remain": 0, "fill_px": None,
                "cancelled": False, "state": "not_found"}
    ord_qty = 0.0
    filled = 0.0
    remain = 0.0
    amt = 0.0                     # 체결수량 x 체결단가 (가중평균용)
    cancelled = False
    # kt00007 은 주문 하나당 한 줄(누적 스냅샷)이 정상이다. 같은 주문번호가 여러 줄로 오면
    #  누적값을 더하면 두 번 세게 되므로 **가장 많이 체결된 줄**을 그 주문의 현재 상태로 본다.
    best = max(found, key=lambda x: (abs(num(x.get("cntr_qty"), 0.0) or 0.0),
                                     -abs(num(x.get("ord_remnq"), 0.0) or 0.0)))
    q = abs(num(best.get("ord_qty"), 0.0) or 0.0)
    filled = abs(num(best.get("cntr_qty"), 0.0) or 0.0)
    remain = abs(num(best.get("ord_remnq"), 0.0) or 0.0)
    p = num(best.get("cntr_uv"), 0.0) or 0.0
    ord_qty = q
    if filled > 0 and p > 0:
        amt = filled * p
    for x in found:
        txt = f"{x.get('mdfy_cncl') or ''} {x.get('acpt_tp') or ''}"
        if "취소" in txt:
            cancelled = True
    filled = int(round(filled))
    ord_qty = int(round(ord_qty))
    remain = int(round(remain)) if remain else max(0, ord_qty - filled)
    fill_px = round(amt / filled, 2) if filled > 0 and amt > 0 else None
    if cancelled and filled <= 0:
        state = "cancelled"
    elif filled <= 0:
        state = "unfilled"
    elif remain <= 0:
        state = "filled"
    else:
        state = "partial"
    return {"found": True, "ord_no": str(found[0].get("ord_no") or ord_no or ""),
            "code": _code6(found[0].get("stk_cd")) or want_code,
            "ord_qty": ord_qty, "filled": filled, "remain": remain,
            "fill_px": fill_px, "cancelled": cancelled, "state": state}


def parse_change_rate(rows, min_rate=None):
    """ka10027 `pred_pre_flu_rt_upper` → [{code,name,chg,price,qty,tv_est}].

    `tv_est` 는 현재가×누적거래량으로 만든 **어림 거래대금**(원)이다 — ka10027 응답에는
    거래대금이 없어서, 진짜 값(ka10032)이 있으면 부르는 쪽에서 덮어쓴다.
    상승률 내림차순으로 돌려준다(min_rate 를 주면 그 미만은 버린다).
    """
    out, seen = [], set()
    for x in rows or []:
        if not isinstance(x, dict):
            continue
        code = clean_code(x.get("stk_cd"))
        if not code or code in seen:
            continue
        rate = num(x.get("flu_rt"))
        if rate is None:
            continue
        if min_rate is not None and rate < float(min_rate):
            continue
        price = num(x.get("cur_prc"), 0.0) or 0.0
        qty = num(x.get("now_trde_qty"), 0.0) or 0.0
        seen.add(code)
        out.append({
            "code": code,
            "name": (str(x.get("stk_nm") or "").strip() or code),
            "chg": round(rate, 2),
            "price": price,
            "qty": qty,
            "tv_est": int(round(price * qty)) if price > 0 and qty > 0 else 0,
        })
    out.sort(key=lambda s: -s["chg"])
    return out


def parse_trading_value(rows, limit=None):
    """ka10032 `trde_prica_upper` → [{code,name,chg,price,qty,tv,rank}].

    응답의 `trde_prica` 단위는 **백만원**이라 원으로 환산한다. ka10032 는 이미
    거래대금 순위 순서로 오므로 응답 순서를 그대로 둔다.
    """
    out, seen = [], set()
    for x in rows or []:
        if not isinstance(x, dict):
            continue
        code = clean_code(x.get("stk_cd"))
        if not code or code in seen:
            continue
        seen.add(code)
        out.append({
            "code": code,
            "name": (str(x.get("stk_nm") or "").strip() or code),
            "chg": num(x.get("flu_rt")),
            "price": num(x.get("cur_prc"), 0.0) or 0.0,
            "qty": num(x.get("now_trde_qty"), 0.0) or 0.0,
            "tv": int(round((num(x.get("trde_prica"), 0.0) or 0.0) * 1_000_000)),
            "rank": num(x.get("now_rank")),
        })
    if limit:
        out = out[:int(limit)]
    return out


def parse_stock_list(rows):
    """ka10099 `list` → {code: {name,state,audit,order_warning,nxt}}.

    `audit`(감리구분)는 관리종목·투자주의환기·거래정지를 판별하는 **주 칸**이라 반드시 남긴다.
    """
    out = {}
    for x in rows or []:
        if not isinstance(x, dict):
            continue
        code = clean_code(x.get("code"))
        if not code:
            continue
        out[code] = {
            "name": (str(x.get("name") or "").strip() or code),
            "state": str(x.get("state") or "").strip(),
            "audit": str(x.get("auditInfo") or "").strip(),
            "order_warning": str(x.get("orderWarning") or "").strip(),
            "nxt": str(x.get("nxtEnable") or "").strip().upper() == "Y",
            # 👑 대장주 — 업종명(사전에 없는 종목의 테마 fallback)
            "up": str(x.get("upName") or "").strip(),
        }
    return out


# --------------------------------------------- 비주식 상품(ETF·ETN·선물·스팩) 걸러내기
# 키움 순위(ka10027·ka10032)에는 ETF·ETN 이 그대로 섞여 오고, ka10099 코스피 목록에도
# ETF 가 들어 있다(실서버 `거래대금 200` 중 40종목이 KODEX·TIGER ETF 였다).
# 그래서 이름으로 한 번 더 확실하게 걸러 낸다 — 순위 목록·자동매매 풀이 함께 쓴다.
NON_STOCK_WORDS = (
    "ETF", "ETN", "인버스", "레버리지", "선물", "스팩", "SPAC", "(합성",
    "액티브", "커버드콜", "머니마켓", "TRS",
)

# 운용사 브랜드 — **이름이 브랜드로 시작하고 뒤가 공백·숫자·괄호·끝**일 때만 ETF/ETN 이다.
# (`에이스테크`·`에스에프에이` 같은 일반 기업명이 `ACE`·`SOL` 부분 일치로 걸리지 않게)
NON_STOCK_BRANDS = (
    "KODEX", "TIGER", "KBSTAR", "RISE", "SOL", "ACE", "PLUS", "HANARO",
    "KOSEF", "ARIRANG", "TIMEFOLIO", "KOACT", "TREX", "FOCUS", "KINDEX",
    "KTOP", "BNK", "WON", "KIWOOM", "1Q", "TIME", "MIDAS", "DS", "HK",
    "IBK", "KCGI", "UNICORN", "DAISHIN", "히어로즈", "마이다스", "마이티",
    "에셋플러스", "파워", "아이엠에셋",
)

_NON_STOCK_WORD_RE = re.compile("|".join(re.escape(w) for w in NON_STOCK_WORDS))
_NON_STOCK_BRAND_RE = re.compile(
    r"^(?:%s)(?=$|[\s\d(])" % "|".join(re.escape(b) for b in NON_STOCK_BRANDS))


def is_non_stock_name(name):
    """종목 이름이 **주식이 아닌 상품**(ETF·ETN·선물·인버스·레버리지·스팩 등)인지.

    실서버에서 `거래대금 200` 200종목 중 40종목이 `KODEX 200선물인버스2X`,
    `TIGER 미국S&P500` 같은 ETF 로 채워졌다. 키움 종목정보(ka10099)에도 ETF 가
    들어 있어서 코드 목록만으로는 걸러지지 않는다 — 이름으로 한 번 더 본다.

    · 어디에든 들어 있으면 비주식: 인버스·레버리지·선물·스팩·ETN·ETF·합성·액티브 …
    · 이름 **첫머리**가 운용사 브랜드(KODEX·TIGER·SOL …)면 비주식
    · `에이스테크`·`삼성전자`처럼 일반 기업명은 통과(브랜드는 첫머리+공백/숫자만)
    """
    s = str(name or "").strip().upper()
    if not s:
        return False                 # 이름을 모르면 이름으로는 판단하지 않는다
    if _NON_STOCK_BRAND_RE.match(s):
        return True
    # 리츠(REITs)는 이름에 `액티브`가 붙어도 **상장 주식**이다(예: 신한글로벌액티브리츠)
    probe = s.replace("액티브", "") if s.endswith("리츠") else s
    return bool(_NON_STOCK_WORD_RE.search(probe))


# --------------------------------- 🛡️ 관리종목·투자주의환기·거래정지·정리매매 걸러내기
# ka10099(종목정보 리스트)는 종목 상태를 **세 칸**에 나눠 담는다.
#   auditInfo(감리구분) — 정상·투자주의·투자경고·투자위험·단기과열·관리종목·투자주의환기종목·거래정지 …
#   state(종목상태)     — `증거금40%|담보대출|신용가능` 처럼 매매 조건이 대부분이고,
#                        관리종목이면 `관리종목` 이 여기에도 남는다. 감리구분은 **한 칸만** 담아서
#                        거래정지이면서 관리종목인 종목은 관리종목 표시가 여기에만 있다(둘을 합쳐 읽는다).
#                        정상 종목은 `관리종목아님` 처럼 `아님`이 붙어 오기도 한다.
#   orderWarning(투자유의종목여부) — 0 없음 · 1 ETF투자주의 · 2 정리매매 · 3 단기과열 · 4 투자위험 · 5 투자주의환기
# 2026-12-12 실데이터(76종목) auditInfo: 정상 41 · 관리종목 8 · 투자경고 6 · 투자주의 5 ·
#   투자주의환기종목 5 · 단기과열 2 · 거래정지 1 / state: 증거금… 67 · 관리종목 9
AUDIT_BLOCK_WORDS = ("관리종목", "투자주의환기", "거래정지", "정리매매", "상장폐지")
AUDIT_CAUTION_WORDS = ("투자경고", "투자위험", "투자주의", "단기과열")
ORDER_WARNING_BLOCK = {"2": "정리매매", "5": "투자주의환기"}      # 감리구분이 비어도 여기서 잡힌다
ORDER_WARNING_CAUTION = {"1": "ETF투자주의", "3": "단기과열", "4": "투자위험"}


def _designation_hit(text, words):
    """문자열에서 지정 표기를 찾는다 — `관리종목아님`·`관리종목해제` 같은 **부정 표기는 통과**."""
    s = str(text or "").strip()
    if not s:
        return ""
    for w in words:
        start = 0
        while True:
            i = s.find(w, start)
            if i < 0:
                break
            tail = s[i + len(w):]
            if not (tail.startswith("아님") or tail.startswith("해제")):
                return w
            start = i + len(w)
    return ""


def _order_warning_code(raw):
    """`orderWarning` 문자열 → 정규화한 코드(`02`·`2` → `2`). 모르는 값은 그대로."""
    s = str(raw if raw is not None else "").strip()
    if s.isdigit():
        return str(int(s))
    return s


def stock_status(info):
    """ka10099 종목정보(한 종목) → 매매 제외/주의 상태 요약.

    돌려주는 값: `{"blocked": bool, "reasons": [...], "label": "관리종목 · 거래정지",
                  "caution": [...], "audit":…, "state":…, "order_warning":…}`

    · **blocked** — 관리종목·투자주의환기·거래정지·정리매매(상장폐지 포함): 스캔·자동매매에서 원천 제외
    · **caution** — 투자경고·투자위험·투자주의·단기과열: 거래는 되므로 빼지 않고 표시만
    · 정보가 없으면(사전 폴백·옛 캐시) 아무것도 막지 않는다 — 모르는 것을 이유로 종목을 지우지 않는다
    """
    info = info if isinstance(info, dict) else {}
    audit = str(info.get("audit") or info.get("auditInfo") or "").strip()
    state = str(info.get("state") or "").strip()
    warn_raw = info.get("order_warning")
    if warn_raw in (None, ""):
        warn_raw = info.get("orderWarning")
    warn = _order_warning_code(warn_raw)
    reasons = []
    for hit in (_designation_hit(audit, AUDIT_BLOCK_WORDS),
                _designation_hit(state, AUDIT_BLOCK_WORDS),
                ORDER_WARNING_BLOCK.get(warn, "")):
        if hit and hit not in reasons:
            reasons.append(hit)
    caution = []
    for hit in (_designation_hit(audit, AUDIT_CAUTION_WORDS),
                _designation_hit(state, AUDIT_CAUTION_WORDS),
                ORDER_WARNING_CAUTION.get(warn, "")):
        if hit and hit not in caution:
            caution.append(hit)
    return {"blocked": bool(reasons), "reasons": reasons, "label": " · ".join(reasons),
            "caution": caution, "audit": audit, "state": state, "order_warning": warn}


def is_blocked_stock(info):
    """관리종목·투자주의환기·거래정지·정리매매 종목인지 — 유니버스·자동매매 진입 차단용."""
    return bool(stock_status(info).get("blocked"))


def is_excluded_stock(target):
    """매수·구독 풀에서 **원천 제외**해야 하는 종목인지.

    `target` 은 종목 이름(문자열) 또는 종목정보 dict(`name`·`audit`·`state`·`order_warning`).
    · 비주식 상품(ETF·ETN·선물·인버스·레버리지·스팩) → 제외
    · 관리종목·투자주의환기·거래정지·정리매매 → 제외
    """
    if isinstance(target, str):
        return is_non_stock_name(target)
    info = target if isinstance(target, dict) else {}
    if is_non_stock_name(info.get("name")):
        return True
    return is_blocked_stock(info)


def _gap():
    try:
        return max(0.05, float(os.environ.get("KIWOOM_API_GAP") or 0.26))
    except Exception:  # noqa: BLE001
        return 0.26


class Client:
    def __init__(self, app_key, secret_key, base=None):
        self.base = (base or os.environ.get("KIWOOM_API_BASE") or DEFAULT_BASE).rstrip("/")
        self.app_key = (app_key or "").strip()
        self.secret_key = (secret_key or "").strip()
        self._lock = threading.Lock()
        self._token = ""
        self._exp = 0.0
        self._next = 0.0
        self._tl = threading.local()
        self.last_error = ""

    # ---------------------------------------------------------------- pacing
    def _wait_turn(self):
        with self._lock:
            now = time.time()
            start = self._next if self._next > now else now
            self._next = start + _gap()
        d = start - time.time()
        if d > 0:
            time.sleep(d)

    def _sess(self):
        s = getattr(self._tl, "s", None)
        if s is None:
            s = requests.Session()
            s.headers.update({"Content-Type": "application/json;charset=UTF-8",
                              "Accept": "application/json"})
            self._tl.s = s
        return s

    # ----------------------------------------------------------------- token
    def token(self, force=False):
        with self._lock:
            if not force and self._token and time.time() < self._exp:
                return self._token
        if not (self.app_key and self.secret_key):
            raise KiwoomError("키움 앱키/시크릿키가 설정되지 않았습니다")
        self._wait_turn()
        body = {"grant_type": "client_credentials",
                "appkey": self.app_key, "secretkey": self.secret_key}
        try:
            r = self._sess().post(self.base + "/oauth2/token", json=body, timeout=12)
        except Exception as e:  # noqa: BLE001
            raise KiwoomError(f"토큰 요청 실패: {type(e).__name__}")
        try:
            j = r.json() or {}
        except Exception:  # noqa: BLE001
            raise KiwoomError(f"토큰 응답 이상 (HTTP {r.status_code})", status=r.status_code)
        rc = j.get("return_code")
        if rc not in (None, 0, "0"):
            raise KiwoomError(str(j.get("return_msg") or "토큰 거부")[:200],
                              code=rc, status=r.status_code)
        tok = str(j.get("token") or "").strip()
        if not tok:
            raise KiwoomError(f"토큰 응답에 token 없음 (HTTP {r.status_code})")
        exp = 0.0
        ed = str(j.get("expires_dt") or "")
        if len(ed) >= 14 and ed[:14].isdigit():
            try:
                exp = dt.datetime.strptime(ed[:14], "%Y%m%d%H%M%S").replace(
                    tzinfo=dt.timezone(dt.timedelta(hours=9))).timestamp()
            except Exception:  # noqa: BLE001
                exp = 0.0
        now = time.time()
        with self._lock:
            self._token = tok
            self._exp = min(exp - 120, now + 12 * 3600) if exp else now + 3 * 3600
        return tok

    # ------------------------------------------------------------------ call
    def call(self, path, api_id, payload, cont_yn="N", next_key="", retry_auth=True,
             retry_gateway=False):
        """키움 REST 한 번 호출 → (응답 JSON, 헤더).

        `retry_gateway=True` 면 **조회성** 호출에 한해 HTTP 502·503·504 와 일시적 연결
        오류를 0.5초 → 1.0초 쉬고 **최대 2회** 다시 보낸다.
        실전 주문(`kt10000` 매수 · `kt10001` 매도)은 응답을 못 받았을 때 다시 보내면
        이중 주문이 될 수 있어 **재시도하지 않는다** — `_order` 가 False 로 못 박는다.
        """
        tok = self.token()
        headers = {"authorization": "Bearer " + tok, "api-id": api_id,
                   "cont-yn": cont_yn or "N"}
        if next_key:
            headers["next-key"] = next_key
        delays = list(GATEWAY_RETRY_DELAYS) if retry_gateway else []
        attempt = 0
        while True:
            self._wait_turn()
            try:
                r = self._sess().post(self.base + path, json=payload, headers=headers, timeout=15)
            except (requests.exceptions.ConnectionError, requests.exceptions.Timeout,
                    requests.exceptions.ChunkedEncodingError) as e:
                if attempt < len(delays):        # 일시적 연결 오류도 조회성은 다시
                    self.last_error = (f"{api_id} 연결 오류({type(e).__name__}) — "
                                       f"재시도 {attempt + 1}/{len(delays)}")
                    time.sleep(delays[attempt])
                    attempt += 1
                    continue
                raise KiwoomError(f"요청 실패: {type(e).__name__}")
            except Exception as e:  # noqa: BLE001
                raise KiwoomError(f"요청 실패: {type(e).__name__}")
            if r.status_code in (401, 403) and retry_auth:
                self.token(force=True)
                return self.call(path, api_id, payload, cont_yn, next_key,
                                 retry_auth=False, retry_gateway=retry_gateway)
            if r.status_code in GATEWAY_RETRY_STATUS and attempt < len(delays):
                self.last_error = (f"{api_id} HTTP {r.status_code} — "
                                   f"재시도 {attempt + 1}/{len(delays)}")
                time.sleep(delays[attempt])
                attempt += 1
                continue
            break
        try:
            j = r.json() or {}
        except Exception:  # noqa: BLE001
            txt = (r.text or "")[:160]
            raise KiwoomError(f"HTTP {r.status_code} {txt}", status=r.status_code)
        rc = j.get("return_code")
        if rc not in (None, 0, "0"):
            msg = str(j.get("return_msg") or "오류")[:200]
            if retry_auth and ("인증" in msg or "토큰" in msg or str(rc) == "3"):
                self.token(force=True)
                return self.call(path, api_id, payload, cont_yn, next_key,
                                 retry_auth=False, retry_gateway=retry_gateway)
            raise KiwoomError(msg, code=rc, status=r.status_code)
        return j, r.headers

    # ------------------------------------------------------------- 계좌·주문
    def account_eval(self, qry_tp="0", dmst_stex_tp="KRX"):
        """kt00004 계좌평가현황 — 예수금(entr)·추정예탁자산·보유종목. 주문 없음."""
        body = {"qry_tp": str(qry_tp), "dmst_stex_tp": str(dmst_stex_tp)}
        j, _hdr = self.call(ACNT_PATH, ACNT_API_ID, body, retry_gateway=True)
        return j

    # --------------------------------------------------------- 주문 규격(KRX/NXT)
    #  키움 공식 「국내주식 거래제도 안내」(2026-09-14 개정) 기준
    #    · KRX 정규장(09:00~15:30)      : 보통(지정가 0) · 시장가(3) · 최유리(6) · 최우선(7) …
    #    · NXT 프리마켓(08:00~08:50)    : 보통(0) · 최유리(6) · 최우선(7) · GTP(40/46/47)
    #    · NXT 애프터마켓(15:40~20:00)  : 보통(0) · 최유리(6) · 최우선(7) · 중간가 — **시장가 없음**
    #    · KRX 애프터마켓(16:00~20:00)  : NXT 와 동시 개장 · **시장가 없음** → 최유리(6)
    #  NXT 에 시장가(`trde_tp=3`)를 넣으면 `407022` 로 거부된다. KRX 애프터마켓도 시장가가 없어
    #  두 시장 모두 애프터마켓에서는 **최유리지정가(`trde_tp=6`, 상대 최우선호가로 즉시 체결 지향,
    #  ord_uv 불필요)** 를 쓴다. → `after=True` 로 KRX 를 최유리지정가로 보낸다.
    #  (가격을 직접 넣어야 하면 `price=` 로 지정가(`trde_tp=0`)를 보낼 수 있다)
    EXCHANGES = ("KRX", "NXT", "SOR")
    NXT_TRDE_TP = "6"          # 최유리지정가 — NXT 전 시간대 허용
    KRX_TRDE_TP = "3"          # 시장가 — KRX 정규장
    KRX_AFTER_TRDE_TP = "6"    # 최유리지정가 — KRX 애프터마켓(16:00~20:00, 시장가 없음)

    def order_type(self, dmst_stex_tp="KRX", price=None, after=False):
        """거래소 → (trde_tp, ord_uv).

        NXT 는 전 시간대 최유리지정가(6) — 시장가가 없다.
        KRX 는 정규장이면 시장가(3), 애프터마켓(`after=True`, 16:00~20:00)이면 최유리지정가(6).
        """
        ex = str(dmst_stex_tp or "KRX").strip().upper()
        if price not in (None, ""):
            try:
                p = float(price)
            except (TypeError, ValueError):
                p = 0.0
            if p > 0:
                return "0", str(int(p))          # 지정가(원 단위)
        if ex == "NXT":
            return self.NXT_TRDE_TP, ""          # 최유리지정가
        if after:
            return self.KRX_AFTER_TRDE_TP, ""    # KRX 애프터마켓 — 최유리지정가(시장가 없음)
        return self.KRX_TRDE_TP, ""              # KRX·SOR 정규장 시장가

    def _order(self, api_id, code, qty, dmst_stex_tp="KRX", price=None, after=False):
        """주문 공통(kt10000/kt10001) — 주문번호(ord_no)를 돌려준다."""
        q = int(qty)
        if q < 1:
            raise KiwoomError("주문 수량이 0입니다")
        code = str(code or "").strip()
        if len(code) != 6 or not code.isdigit():
            raise KiwoomError(f"종목코드가 이상합니다: {code[:12]}")
        ex = str(dmst_stex_tp or "KRX").strip().upper()
        if ex not in self.EXCHANGES:
            raise KiwoomError(f"거래소 구분이 이상합니다: {ex[:8]}")
        trde_tp, uv = self.order_type(ex, price, after=after)
        body = {"dmst_stex_tp": ex, "stk_cd": code, "ord_qty": str(q),
                "ord_uv": uv, "trde_tp": trde_tp, "cond_uv": ""}
        # ⚠️ 주문은 502 재시도 금지 — 응답을 못 받았다고 다시 보내면 이중 주문이 된다
        j, _hdr = self.call(ORDR_PATH, api_id, body, retry_gateway=False)
        rc = j.get("return_code")
        if rc not in (None, 0, "0"):
            raise KiwoomError(str(j.get("return_msg") or "주문 거부")[:200], code=rc)
        ord_no = str(j.get("ord_no") or "").strip()
        if not ord_no:
            raise KiwoomError(f"주문 응답에 주문번호가 없습니다: {str(j.get('return_msg') or '')[:120]}")
        return ord_no

    def buy_order(self, code, qty, dmst_stex_tp="KRX", price=None, after=False):
        """kt10000 주식 매수.

        KRX 정규장 시장가 · 애프터마켓(`after=True`) 최유리지정가 · NXT 최유리지정가(NXT 는 시장가 미지원).
        """
        return self._order(BUY_API_ID, code, qty, dmst_stex_tp, price, after=after)

    def sell_order(self, code, qty, dmst_stex_tp="KRX", price=None, after=False):
        """kt10001 주식 매도 — KRX 정규장 시장가 · 애프터마켓/NXT 최유리지정가."""
        return self._order(SELL_API_ID, code, qty, dmst_stex_tp, price, after=after)

    # 옛 이름(시장가 전용) 그대로 쓰는 곳이 있어 남겨 둔다 — KRX 로 나간다
    def buy_market(self, code, qty, dmst_stex_tp="KRX"):
        return self.buy_order(code, qty, dmst_stex_tp)

    def sell_market(self, code, qty, dmst_stex_tp="KRX"):
        return self.sell_order(code, qty, dmst_stex_tp)

    # --------------------------------------------------- 주문 후 실제 체결 확인
    def order_detail(self, code="", qry_tp="2", sell_tp="0", dmst_stex_tp="%",
                     ord_dt="", pages=2):
        """kt00007 계좌별주문체결내역상세 — 당일 주문의 체결/미체결 rows.

        qry_tp: 1 주문순 · **2 역순(기본 — 방금 낸 주문이 1페이지에)** · 3 미체결 · 4 체결내역만
        sell_tp: 0 전체 · 1 매도 · 2 매수
        `stk_cd` 를 주면 그 종목만, `ord_dt` 를 비우면 당일을 본다.
        """
        body = {"ord_dt": str(ord_dt or ""), "qry_tp": str(qry_tp),
                "stk_bond_tp": "0", "sell_tp": str(sell_tp),
                "stk_cd": str(code or ""), "fr_ord_no": "",
                "dmst_stex_tp": str(dmst_stex_tp or "%")}
        return self.list_pages(ACNT_PATH, ORDER_DETAIL_API_ID, body,
                               ORDER_DETAIL_LIST_KEY, pages)

    def check_fill(self, ord_no, code, sell_tp="0"):
        """주문 하나의 **실제 체결** 상태 → `parse_order_detail()` 요약.

        조회 오류는 `KiwoomError` 로 올라간다 — 부르는 쪽(trader)이 기존 안전 폴백으로 받는다.
        """
        rows = self.order_detail(code=code, qry_tp="2", sell_tp=sell_tp)
        return parse_order_detail(rows, ord_no=ord_no, code=code)

    def cancel_order(self, orig_ord_no, code, qty, dmst_stex_tp="KRX"):
        """kt10003 주식취소주문 — `qty` 는 1주 이상만 받는다.

        ⚠️ 키움에서 `cncl_qty='0'` 은 **잔량 전부 취소**다. 계산식 오류로 0 이 흘러들어
        통째로 취소되는 사고를 막으려고 여기서 0 을 거부한다(전부 취소는 `cancel_remaining`).
        취소도 주문이라 게이트웨이 재시도는 하지 않는다(이중 취소 방지).
        """
        q = int(qty or 0)
        if q <= 0:
            raise KiwoomError("취소수량이 0입니다 — 잔량 전부 취소는 cancel_remaining() 으로만")
        return self._cancel(orig_ord_no, code, str(q), dmst_stex_tp)

    def cancel_remaining(self, orig_ord_no, code, dmst_stex_tp="KRX"):
        """kt10003 — **잔량 전부** 취소(`cncl_qty='0'`). '0' 의 뜻을 아는 곳은 여기 하나뿐."""
        return self._cancel(orig_ord_no, code, "0", dmst_stex_tp)

    def _cancel(self, orig_ord_no, code, qty_s, dmst_stex_tp="KRX"):
        no = str(orig_ord_no or "").strip()
        if not no or not no.isdigit():
            raise KiwoomError(f"원주문번호가 이상합니다: {no[:12]}")
        cd = str(code or "").strip()
        if len(cd) != 6 or not cd.isdigit():
            raise KiwoomError(f"종목코드가 이상합니다: {cd[:12]}")
        ex = str(dmst_stex_tp or "KRX").strip().upper()
        if ex not in self.EXCHANGES:
            raise KiwoomError(f"거래소 구분이 이상합니다: {ex[:8]}")
        body = {"dmst_stex_tp": ex, "orig_ord_no": no, "stk_cd": cd, "cncl_qty": str(qty_s)}
        j, _hdr = self.call(ORDR_PATH, CANCEL_API_ID, body, retry_gateway=False)
        rc = j.get("return_code")
        if rc not in (None, 0, "0"):
            raise KiwoomError(str(j.get("return_msg") or "취소 거부")[:200], code=rc)
        return {"ord_no": str(j.get("ord_no") or "").strip(),
                "base_orig_ord_no": str(j.get("base_orig_ord_no") or "").strip(),
                "cncl_qty": str(j.get("cncl_qty") or "").strip()}

    # ------------------------------------------------------------- 목록·순위
    def list_pages(self, path, api_id, payload, list_key, pages=1, stop=None, meta=None):
        """한 URL 의 목록 TR 을 pages 번 이어 받아 rows 를 모아 돌려준다.

        stop(rows) 가 True 를 돌려주면 더 받지 않는다(정렬돼 있어 기준 미만에 닿았을 때).
        meta 를 주면 `complete`(끝까지 받았는지) 를 그 안에 적어 준다.
        """
        rows = []
        cont_yn, next_key = "N", ""
        complete = False
        for _ in range(max(1, int(pages))):
            j, hdr = self.call(path, api_id, payload, cont_yn, next_key, retry_gateway=True)
            part = j.get(list_key)
            if isinstance(part, list):
                rows.extend([x for x in part if isinstance(x, dict)])
            cont = str(_hdr(hdr, "cont-yn") or "").upper()
            nk = str(_hdr(hdr, "next-key") or "")
            cont_yn, next_key = ("Y" if cont == "Y" else "N"), nk
            if cont_yn != "Y" or not next_key:
                complete = True          # 더 받을 페이지가 없다 = 끝까지 받았다
                break
            if stop is not None and stop(rows):
                break
        if meta is not None:
            meta["complete"] = complete
        return rows

    # ----------------------------------------------------------------- chart
    def chart_pages(self, payload, pages, list_key=None):
        """ka10080 을 pages 번 이어 받아 rows(최신순)를 모아 돌려준다."""
        return self.list_pages(CHART_PATH, CHART_API_ID, payload,
                               list_key or CHART_LIST_KEY, pages)

    # ------------------------------------------------------- 등락률·거래대금
    def top_change_rate(self, min_rate=3.0, mrkt_tp="000", stk_cnd="4", max_pages=10):
        """ka10027 전일대비등락률상위 — 상승률 순, KRX+NXT 통합(stex_tp=3).

        `stk_cnd="4"` 는 우선주+관리종목 제외(기존 `+3%` 목록과 같은 잡주 기준).
        ETF·ETN 은 응답에 섞여 오므로 server 가 종목정보(ka10099) 목록으로 걸러 낸다.
        """
        payload = {"mrkt_tp": str(mrkt_tp), "sort_tp": "1", "trde_qty_cnd": "0000",
                   "stk_cnd": str(stk_cnd), "crd_cnd": "0", "updown_incls": "1",
                   "pric_cnd": "0", "trde_prica_cnd": "0", "stex_tp": "3"}

        def stop(rows):
            for r in reversed(rows):
                rate = num(r.get("flu_rt"))
                if rate is not None:
                    return rate < float(min_rate)
            return False

        rows = self.list_pages(RANK_PATH, CHANGE_RATE_API_ID, payload,
                               CHANGE_RATE_LIST_KEY, max_pages, stop)
        return parse_change_rate(rows, min_rate)

    def top_trading_value(self, limit=200, mrkt_tp="000", mang_stk_incls="0", max_pages=8):
        """ka10032 거래대금상위 — 거래대금 순, KRX+NXT 통합(stex_tp=3)."""
        payload = {"mrkt_tp": str(mrkt_tp), "mang_stk_incls": str(mang_stk_incls),
                   "stex_tp": "3"}
        rows = self.list_pages(RANK_PATH, TRADING_VALUE_API_ID, payload,
                               TRADING_VALUE_LIST_KEY, max_pages,
                               stop=lambda rs: len(rs) >= int(limit))
        return parse_trading_value(rows, limit=limit)

    # ---------------------------------------------------------------- 종목정보
    def stock_list(self, markets=(("0", "KOSPI"), ("10", "KOSDAQ")), max_pages=40, meta=None):
        """ka10099 종목정보 리스트 — {code: {name, market, state, audit, order_warning, nxt}}.

        순위 응답에는 시장(코스피/코스닥)이 없어서, 이 목록으로 시장을 붙이고
        ETF·ETN·코넥스처럼 여기 없는 종목은 스캔 대상에서 뺀다.
        `meta["complete"]` 는 두 시장 모두 끝 페이지까지 받았는지 — 페이지 상한에
        걸렸으면 목록이 불완전할 수 있어서, 부르는 쪽이 종목을 함부로 빼지 않게 한다.
        """
        out = {}
        complete = True
        for mrkt_tp, market in markets:
            m = {}
            rows = self.list_pages(STOCK_INFO_PATH, STOCK_INFO_API_ID,
                                   {"mrkt_tp": str(mrkt_tp)}, STOCK_INFO_LIST_KEY,
                                   max_pages, meta=m)
            complete = complete and bool(m.get("complete"))
            for code, info in parse_stock_list(rows).items():
                info = dict(info, market=market)
                out[code] = info
        if meta is not None:
            meta["complete"] = complete and bool(out)
        return out


def _hdr(headers, name):
    try:
        for k, v in headers.items():
            if str(k).lower() == name:
                return v
    except Exception:  # noqa: BLE001
        pass
    return headers.get(name) if hasattr(headers, "get") else None
