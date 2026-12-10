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
"""

from __future__ import annotations

import datetime as dt
import json
import os
import threading
import time

import requests

DEFAULT_BASE = "https://api.kiwoom.com"
CHART_PATH = "/api/dostk/chart"
CHART_API_ID = "ka10080"
CHART_LIST_KEY = "stk_min_pole_chart_qry"

# 🤖 자동매매 — 계좌(kt00004) · 주문(kt10000 매수 / kt10001 매도)
ACNT_PATH = "/api/dostk/acnt"
ACNT_API_ID = "kt00004"
ORDR_PATH = "/api/dostk/ordr"
BUY_API_ID = "kt10000"
SELL_API_ID = "kt10001"


class KiwoomError(RuntimeError):
    def __init__(self, msg, code=None, status=None):
        super().__init__(msg)
        self.code = code
        self.status = status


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
    def call(self, path, api_id, payload, cont_yn="N", next_key="", retry_auth=True):
        tok = self.token()
        headers = {"authorization": "Bearer " + tok, "api-id": api_id,
                   "cont-yn": cont_yn or "N"}
        if next_key:
            headers["next-key"] = next_key
        self._wait_turn()
        try:
            r = self._sess().post(self.base + path, json=payload, headers=headers, timeout=15)
        except Exception as e:  # noqa: BLE001
            raise KiwoomError(f"요청 실패: {type(e).__name__}")
        if r.status_code in (401, 403) and retry_auth:
            self.token(force=True)
            return self.call(path, api_id, payload, cont_yn, next_key, retry_auth=False)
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
                return self.call(path, api_id, payload, cont_yn, next_key, retry_auth=False)
            raise KiwoomError(msg, code=rc, status=r.status_code)
        return j, r.headers

    # ------------------------------------------------------------- 계좌·주문
    def account_eval(self, qry_tp="0", dmst_stex_tp="KRX"):
        """kt00004 계좌평가현황 — 예수금(entr)·추정예탁자산·보유종목. 주문 없음."""
        body = {"qry_tp": str(qry_tp), "dmst_stex_tp": str(dmst_stex_tp)}
        j, _hdr = self.call(ACNT_PATH, ACNT_API_ID, body)
        return j

    def _order_market(self, api_id, code, qty, dmst_stex_tp="KRX"):
        """시장가 주문 공통(kt10000/kt10001). 주문번호(ord_no)를 돌려준다."""
        q = int(qty)
        if q < 1:
            raise KiwoomError("주문 수량이 0입니다")
        code = str(code or "").strip()
        if len(code) != 6 or not code.isdigit():
            raise KiwoomError(f"종목코드가 이상합니다: {code[:12]}")
        body = {"dmst_stex_tp": str(dmst_stex_tp), "stk_cd": code,
                "ord_qty": str(q), "ord_uv": "", "trde_tp": "3", "cond_uv": ""}
        j, _hdr = self.call(ORDR_PATH, api_id, body)
        rc = j.get("return_code")
        if rc not in (None, 0, "0"):
            raise KiwoomError(str(j.get("return_msg") or "주문 거부")[:200], code=rc)
        ord_no = str(j.get("ord_no") or "").strip()
        if not ord_no:
            raise KiwoomError(f"주문 응답에 주문번호가 없습니다: {str(j.get('return_msg') or '')[:120]}")
        return ord_no

    def buy_market(self, code, qty, dmst_stex_tp="KRX"):
        """kt10000 주식 매수주문 — 시장가(trde_tp=3)."""
        return self._order_market(BUY_API_ID, code, qty, dmst_stex_tp)

    def sell_market(self, code, qty, dmst_stex_tp="KRX"):
        """kt10001 주식 매도주문 — 시장가(trde_tp=3)."""
        return self._order_market(SELL_API_ID, code, qty, dmst_stex_tp)

    # ----------------------------------------------------------------- chart
    def chart_pages(self, payload, pages, list_key=None):
        """ka10080 을 pages 번 이어 받아 rows(최신순)를 모아 돌려준다."""
        list_key = list_key or CHART_LIST_KEY
        rows = []
        cont_yn, next_key = "N", ""
        for _ in range(max(1, int(pages))):
            j, hdr = self.call(CHART_PATH, CHART_API_ID, payload, cont_yn, next_key)
            part = j.get(list_key)
            if isinstance(part, list):
                rows.extend([x for x in part if isinstance(x, dict)])
            cont = str(_hdr(hdr, "cont-yn") or "").upper()
            nk = str(_hdr(hdr, "next-key") or "")
            cont_yn, next_key = ("Y" if cont == "Y" else "N"), nk
            if cont_yn != "Y" or not next_key:
                break
        return rows


def _hdr(headers, name):
    try:
        for k, v in headers.items():
            if str(k).lower() == name:
                return v
    except Exception:  # noqa: BLE001
        pass
    return headers.get(name) if hasattr(headers, "get") else None
