"""짝선 레이더 — 단독 PWA + 백그라운드 스캔 서버 (포트 80).

한 프로세스가 세 가지를 함께 맡는다.
  1) 예전 키움 중계(`/health`, `/chart`) — 피클 미니앱도 그대로 계속 쓴다.
  2) 단독 앱 화면(PWA) — `/`, `/manifest.json`, `/sw.js`, 아이콘.
  3) 스캔·관심종목·백테스트 API — `/api/...`

스캔과 백테스트는 **서버 안 스레드**에서 돌기 때문에 사용자가 폰을 꺼도 끝까지 진행되고,
결과는 sqlite(스캔)·JSON(백테스트)으로 남는다. 새 스캔이 100% 끝나기 전에는
직전 완료 목록을 절대 지우지 않는다.

실행:  PORT=80 DATA_DIR=/opt/radar/data python3 server.py
설정:  $DATA_DIR/config.json  {"app_key": …, "secret_key": …, "token": …}
       (없으면 환경변수 KIWOOM_APP_KEY / KIWOOM_SECRET_KEY / RELAY_TOKEN)
"""

from __future__ import annotations

import datetime as dt
import gzip
import json
import os
import shutil
import sqlite3
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests
from flask import Flask, Response, g, jsonify, request, send_from_directory

import auth
import backtest
import dart_risk
import engine
import kiwoom
import leaders
import live_log
import monitor
import push
import shadow_lv2
import strategy
import trade_journal as journal
import trader
import ultra_bt

HERE = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(HERE, "static")
# 🔎 읽기 전용 감시 API — 세션 쿠키 대신 **전용 토큰**으로만 열린다(항상 토큰 필요)
MONITOR_PATH = "/api/monitor"
# 🔐 읽기 전용 공유 키 관리 API — 앱 로그인 세션(radar_sid) 안에서만(읽기 전용 키로는 못 들어온다)
RO_ADMIN_PATHS = ("/api/ro_keys", "/api/ro_keys/revoke", "/api/ro_access_log")
# 👁️ 읽기 전용 뷰어 세션(radar_ro_sid) — 키 폐기·만료 시 그 요청부터 즉시 401/잠금 화면
RO_LOGIN_PATH = "/api/ro_login"
RO_LOGOUT_PATH = "/api/ro_logout"

app = Flask(__name__, static_folder=None)

KST = engine.KST
TF_KEYS = [k for k, _lab, _h, _l in engine.TF_SPECS]
TF_LABELS = engine.TF_LABELS
TF_IDX = {lab: i for i, (_k, lab, _h, _l) in enumerate(engine.TF_SPECS)}

DATA_DIR = os.environ.get("DATA_DIR") or os.path.join(HERE, "data")
os.makedirs(DATA_DIR, exist_ok=True)
auth.set_data_dir(DATA_DIR)          # 🔐 입장 잠금 상태 파일(data/auth.json) 위치
leaders.set_data_dir(DATA_DIR)       # 👑 대장주 월별 기록(data/leaders/YYYY-MM.json)
dart_risk.set_data_dir(DATA_DIR)      # 🧾 재무·공시 위험 캐시(data/dart_risk_cache.json)
push.set_data_dir(DATA_DIR)          # 📲 웹 푸시 VAPID 키(data/vapid.json)·구독(data/push_subs.json)
journal.set_data_dir(DATA_DIR)       # 📅 매매 복기 장부(data/trade_journal/YYYY-MM.json)
shadow_lv2.set_data_dir(DATA_DIR)    # 🧪 엔진 C (가상투자) — data/shadow_lv2_state.json · shadow_lv2_log.csv
leaders.set_client_factory(lambda: kiwoom_client())   # 호출 시점에 키움 클라이언트를 받는다
DB_PATH = os.path.join(DATA_DIR, "scanner.db")
UNIV_PATH = os.path.join(DATA_DIR, "universe.json")
UP3_PATH = os.path.join(DATA_DIR, "up3.json")
UP3_TOP100_PATH = os.path.join(DATA_DIR, "up3_top100.json")
NAME_PATH = os.path.join(DATA_DIR, "names.json")
CAL_PATH = os.path.join(DATA_DIR, "calendar.json")
STOCKMAP_PATH = os.path.join(DATA_DIR, "stockmap.json")
VALUEMAP_PATH = os.path.join(DATA_DIR, "valuemap.json")
DETAIL_DIR = os.path.join(DATA_DIR, "detail")
BT_DIR = os.path.join(DATA_DIR, "backtest")
os.makedirs(BT_DIR, exist_ok=True)

MODES = ("up3", "up3_top100", "top200")        # 실시간 스캔 모드
BT_MODES = backtest.MODES   # 수익률 테스트 모드 (backtest._select 와 같은 목록)
UP3_TOP_N = 100                                  # +3% 중 거래대금 상위 몇 종목
BATCH_DEADLINE_S = 7.0
MIN_LEFT_S = 1.4
CHART_BARS = 45
UP3_MIN_RATE = 3.0                               # 🔥 등락률 +3% 기준
UP3_MAX_PAGES = 10                               # ka10027 이어받기 상한(+3% 종목이 많을 때)
UNIVERSE_TTL_S = 600
UNIVERSE_N = 200                                 # 거래대금 상위 몇 종목 (top200 모드)
VALUE_LIMIT = 400                                # ka10032 에서 거래대금을 받아 둘 종목 수
STOCKMAP_TTL_S = 12 * 3600                       # 종목정보(시장 구분) 캐시
STOCKMAP_VER = 2                                 # ② 감리구분(auditInfo) 추가 — 옛 캐시는 다시 받는다
UNIV_VER = 2                                     # ② 관리·환기·정지 제외 — 옛 캐시는 다시 받는다
SCAN_WORKERS = 3
SCAN_CHUNK = 6


# ================================================================= 설정
_cfg_lock = threading.Lock()
_cfg = {}


def load_config():
    """app_key/secret_key/token — config.json → 환경변수 순."""
    with _cfg_lock:
        if _cfg:
            return _cfg
    cfg = {}
    p = os.path.join(DATA_DIR, "config.json")
    try:
        with open(p, encoding="utf-8") as f:
            cfg = json.load(f) or {}
    except Exception:  # noqa: BLE001
        cfg = {}
    out = {
        "app_key": str(os.environ.get("KIWOOM_APP_KEY") or cfg.get("app_key") or "").strip(),
        "secret_key": str(os.environ.get("KIWOOM_SECRET_KEY") or cfg.get("secret_key") or "").strip(),
        "token": str(os.environ.get("RELAY_TOKEN") or cfg.get("token")
                     or cfg.get("relay_token") or "").strip(),
    }
    with _cfg_lock:
        _cfg.update(out)
        return _cfg


_kc_client = None
_kc_client_lock = threading.Lock()


def kiwoom_client():
    global _kc_client
    with _kc_client_lock:
        if _kc_client is None:
            c = load_config()
            _kc_client = kiwoom.Client(c["app_key"], c["secret_key"])
            # 자기 자신에게 /chart HTTP 를 다시 하지 않고 바로 처리 (지연·스레드 낭비 없음)
            engine.set_local_chart(_local_chart_rows)
        return _kc_client


def _local_chart_rows(body):
    try:
        pages = int(body.get("pages") or 1)
    except (TypeError, ValueError):
        pages = 1
    return kiwoom_client().chart_pages(body.get("payload") or {}, pages,
                                       body.get("list_key") or kiwoom.CHART_LIST_KEY)


# ================================================================= 키움 중계 호환
def _relay_upstream():
    return (os.environ.get("RELAY_UPSTREAM") or "").strip().rstrip("/")


def _relay_chart(body):
    """예전 /opt/kiwoom_relay.py 와 같은 응답 {"ok":true,"rows":[…]}."""
    path = str(body.get("path") or kiwoom.CHART_PATH)
    api_id = str(body.get("api_id") or kiwoom.CHART_API_ID)
    list_key = str(body.get("list_key") or kiwoom.CHART_LIST_KEY)
    try:
        pages = int(body.get("pages") or 1)
    except (TypeError, ValueError):
        pages = 1
    payload = body.get("payload") or {}
    if not isinstance(payload, dict):
        return {"ok": False, "error": "payload 형식 오류"}, 400
    up = _relay_upstream()
    if up:
        r = requests.post(up + "/chart", json=body,
                          headers={"X-Relay-Token": load_config()["token"]}, timeout=40)
        try:
            return r.json(), r.status_code
        except Exception:  # noqa: BLE001
            return {"ok": False, "error": f"upstream HTTP {r.status_code}"}, 502
    if api_id == kiwoom.CHART_API_ID and path == kiwoom.CHART_PATH:
        rows = kiwoom_client().chart_pages(payload, pages, list_key)
        return {"ok": True, "rows": rows}, 200
    j, _hdr = kiwoom_client().call(path, api_id, payload, retry_gateway=True)
    return {"ok": True, "rows": j.get(list_key) or []}, 200


@app.get("/health")
def health():
    return jsonify(ok=True)


# ================================================================= 🔎 읽기 전용 감시 API
#  GET /api/monitor 하나뿐 — 설정 변경·주문·계좌 조회 통로가 없다.
#  토큰은 `_auth_gate` 가 먼저 본다(항상 필요 · 틀리면 401).
#  토큰 확인: sudo cat /opt/radar/data/monitor_token.txt
@app.get(MONITOR_PATH)
def api_monitor():
    try:
        out = monitor.payload()
    except Exception as e:  # noqa: BLE001
        app.logger.warning("monitor 실패: %s", e)
        return jsonify(ok=False, error=f"감시 정보를 만들지 못했어요: {str(e)[:120]}"), 500
    resp = jsonify(out)
    resp.headers["Cache-Control"] = "no-store"
    return resp


# ================================================================= 📲 웹 푸시 알림
#  매수 체결·익절·손절·장마감 청산이 실제로 일어나면 폰 상단 알림창에 바로 뜬다
#  (`trader.py` 가 push.send_bg 로 큐에 넣고, 전용 워커 스레드가 전송한다).
#  구독·키는 DATA_DIR(vapid.json · push_subs.json)에 남고, 기기 주소는 이 앱에서만 쓴다.
@app.get("/api/push/vapid_key")
def api_push_vapid_key():
    """브라우저가 `pushManager.subscribe` 에 넣을 VAPID 공개키(없으면 새로 만든다)."""
    try:
        key = push.vapid()
    except Exception as e:  # noqa: BLE001
        app.logger.warning("VAPID 키 실패: %s", e)
        return jsonify(ok=False, error=f"푸시 키를 만들지 못했어요: {str(e)[:120]}"), 500
    return jsonify(ok=True, key=key.get("pub") or "", count=push.count())


@app.get("/api/push/status")
def api_push_status():
    """켜져 있는 기기 수·마지막 전송 결과 — 화면이 📲 버튼 상태를 그릴 때 쓴다."""
    try:
        return jsonify(push.status())
    except Exception as e:  # noqa: BLE001
        return jsonify(ok=False, error=f"푸시 상태를 읽지 못했어요: {str(e)[:120]}"), 200


@app.post("/api/push/subscribe")
def api_push_subscribe():
    """브라우저 구독(PushSubscription.toJSON())을 저장한다 — 같은 주소는 새 값으로 교체."""
    body = request.get_json(silent=True) or {}
    raw = body.get("subscription") if isinstance(body.get("subscription"), dict) else body
    if isinstance(raw, dict) and raw.get("ua") is None:
        raw = dict(raw)
        raw["ua"] = (request.headers.get("User-Agent") or "")[:180]
    try:
        out = push.subscribe(raw)
    except ValueError as e:
        return jsonify(ok=False, code="bad_subscription", error=str(e)[:160]), 400
    except Exception as e:  # noqa: BLE001
        app.logger.warning("푸시 구독 실패: %s", e)
        return jsonify(ok=False, error=f"구독을 저장하지 못했어요: {str(e)[:120]}"), 500
    return jsonify(ok=True, count=out.get("count", 0), new=bool(out.get("new")))


@app.post("/api/push/unsubscribe")
def api_push_unsubscribe():
    """구독 해제 — `{endpoint}` 또는 구독 객체를 받는다."""
    body = request.get_json(silent=True) or {}
    ep = str(body.get("endpoint") or (body.get("subscription") or {}).get("endpoint") or "")
    if not ep:
        return jsonify(ok=False, code="bad_request", error="endpoint 가 필요해요"), 400
    try:
        out = push.unsubscribe(ep)
    except Exception as e:  # noqa: BLE001
        return jsonify(ok=False, error=f"구독을 지우지 못했어요: {str(e)[:120]}"), 500
    return jsonify(ok=True, count=out.get("count", 0), removed=out.get("removed", 0))


@app.post("/api/push/test")
def api_push_test():
    """테스트 알림 한 건 — 실제 전송 결과(보냄/실패)를 그대로 알려 준다."""
    n = push.count()
    if not n:
        return jsonify(ok=False, count=0, sent=0, failed=0,
                       error="켜 둔 기기가 없어요 — 먼저 📲 상단 푸시를 켜 주세요"), 200
    try:
        sent, failed = push.send_now("📲 짝선 레이더 테스트 알림",
                                     "이 알림이 상단에 떴다면 준비 완료예요. 직접 지울 때까지 남습니다.",
                                     tag="radar-test", url="/")
    except Exception as e:  # noqa: BLE001
        app.logger.warning("푸시 테스트 실패: %s", e)
        return jsonify(ok=False, count=n, sent=0, failed=n,
                       error=f"전송 실패: {str(e)[:140]}"), 200
    return jsonify(ok=(sent > 0), count=n, sent=sent, failed=failed,
                   error="" if sent else "푸시 서비스가 받지 않았어요 — 잠시 뒤 다시 시도해 주세요")


@app.post("/chart")
def chart():
    tok = (request.headers.get("X-Relay-Token") or "").strip()
    want = load_config()["token"]
    if not want or tok != want:
        return jsonify(error="unauthorized"), 401
    body = request.get_json(silent=True) or {}
    try:
        out, code = _relay_chart(body)
    except Exception as e:  # noqa: BLE001
        app.logger.warning("chart 실패: %s", e)
        out, code = {"ok": False, "error": str(e)[:200]}, 502
    return jsonify(out), code


# ================================================================= 저장소
_db_lock = threading.Lock()
_schema_ready = False
_wal_ready = False

TV_COLS = (("today_tv_eok", "REAL"), ("avg60_tv_eok", "REAL"),
           ("tv_ratio_60", "REAL"), ("tv_day", "TEXT"),
           ("tfs", "TEXT"), ("detail", "TEXT"), ("source", "TEXT"),
           ("daily_align", "TEXT"), ("align_ma5", "REAL"), ("align_ma20", "REAL"),
           ("align_ma60", "REAL"), ("chg", "REAL"), ("rec", "INTEGER"),
           # 🔗 도미노 연쇄·⚡ 초단타 안전픽 (옛 DB 는 아래 ALTER 로 채운다)
           ("domino", "INTEGER"), ("domino_tfs", "TEXT"), ("ultra", "INTEGER"),
           # 🛡️ 일봉 60봉 바닥지지(-1.5%) — 스위치 OFF 모드(ultra_raw)와 배지용 값
           ("ultra_raw", "INTEGER"), ("daily_support", "INTEGER"),
           ("daily_gap_pct", "REAL"),
           # 🧱 직하위 장기 5선(111~555) 상태 — 'rev'·'fwd'·'mix'·빈 값(판정 불가)
           ("long5", "TEXT"))
RUN_COLS = (("mode", "TEXT"),)

WATCH_DDL = """CREATE TABLE IF NOT EXISTS watchlist(
    code TEXT PRIMARY KEY, name TEXT, market TEXT,
    added_date TEXT, added_at TEXT, added_price REAL, high_from TEXT, note TEXT,
    current_price REAL, max_high_since REAL, return_pct REAL, max_return_pct REAL,
    source TEXT, updated_at TEXT)"""


def _conn():
    global _schema_ready, _wal_ready
    c = sqlite3.connect(DB_PATH, timeout=8)
    c.row_factory = sqlite3.Row
    try:
        if not _wal_ready:
            c.execute("PRAGMA journal_mode=WAL")
            _wal_ready = True
        c.execute("PRAGMA synchronous=NORMAL")
        c.execute("PRAGMA busy_timeout=8000")
    except Exception:  # noqa: BLE001
        pass
    c.execute("""CREATE TABLE IF NOT EXISTS runs(
        run TEXT PRIMARY KEY, started_at TEXT, finished_at TEXT,
        total INTEGER, scanned INTEGER, finished INTEGER DEFAULT 0)""")
    c.execute("""CREATE TABLE IF NOT EXISTS rows(
        run TEXT, code TEXT, name TEXT, market TEXT, price REAL,
        prev_close REAL, last_time TEXT, hits TEXT, tf120 INTEGER,
        tf60 INTEGER, err TEXT, ms REAL, tfs TEXT, detail TEXT,
        PRIMARY KEY(run, code))""")
    c.execute(WATCH_DDL)
    if not _schema_ready:
        have = {r[1] for r in c.execute("PRAGMA table_info(rows)")}
        for name, typ in TV_COLS:
            if name in have:
                continue
            try:
                c.execute(f"ALTER TABLE rows ADD COLUMN {name} {typ}")
            except Exception:  # noqa: BLE001
                pass
        rcols = {r[1] for r in c.execute("PRAGMA table_info(runs)")}
        for name, typ in RUN_COLS:
            if name in rcols:
                continue
            try:
                c.execute(f"ALTER TABLE runs ADD COLUMN {name} {typ}")
            except Exception:  # noqa: BLE001
                pass
        try:
            if c.execute("SELECT 1 FROM runs WHERE mode IS NULL LIMIT 1").fetchone():
                c.execute("UPDATE runs SET mode='top200' WHERE mode IS NULL")
        except Exception:  # noqa: BLE001
            pass
        _schema_ready = True
    return c


def _now_iso():
    return dt.datetime.now(KST).isoformat(timespec="seconds")


def _label(iso):
    try:
        return dt.datetime.fromisoformat(iso).strftime("%m/%d %H:%M")
    except Exception:  # noqa: BLE001
        return ""


def _num_out(v):
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return int(f) if f.is_integer() else round(f, 2)


def _compact_hit(h):
    return [TF_IDX.get(h["tf"], 0), h["n"], h["n2"], h["gap"], h["room"],
            1 if h.get("today_break") else 0, 1 if h.get("new_break") else 0]


# ------------------------------------------------------- 상세 캐시(파일)
def _detail_dir(run):
    return os.path.join(DETAIL_DIR, str(run))


def _detail_path(run, code):
    return os.path.join(_detail_dir(run), f"{code}.json.gz")


def put_detail(run, code, payload):
    try:
        d = _detail_dir(run)
        os.makedirs(d, exist_ok=True)
        raw = json.dumps(payload, ensure_ascii=False).encode()
        tmp = _detail_path(run, code) + ".tmp"
        with open(tmp, "wb") as f:
            f.write(gzip.compress(raw, 5))
        os.replace(tmp, _detail_path(run, code))
        return True
    except Exception:  # noqa: BLE001
        return False


def get_detail(run, code):
    p = _detail_path(run, code)
    try:
        if os.path.exists(p):
            with open(p, "rb") as f:
                return json.loads(gzip.decompress(f.read()).decode())
    except Exception:  # noqa: BLE001
        return None
    return None


def cleanup_details(keep=()):
    keep = {str(x) for x in (keep or []) if x}
    try:
        if not os.path.isdir(DETAIL_DIR):
            return 0
        n = 0
        for name in os.listdir(DETAIL_DIR):
            if str(name) in keep:
                continue
            p = os.path.join(DETAIL_DIR, name)
            if os.path.isdir(p):
                shutil.rmtree(p, ignore_errors=True)
                n += 1
        return n
    except Exception:  # noqa: BLE001
        return 0


# ================================================================= 종목 목록
def _read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except Exception:  # noqa: BLE001
        return {}


def _write_json(path, payload):
    try:
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False)
        os.replace(tmp, path)
        return True
    except Exception:  # noqa: BLE001
        return False


def _fallback_stock_map():
    """키움 종목정보를 못 받았을 때 — 지금까지 저장된 이름·목록에서 code→{name,market}."""
    out = {}
    nm = _read_json(NAME_PATH)
    for name, v in nm.items():
        if not isinstance(v, dict):
            continue
        code = str(v.get("code") or "")
        if len(code) != 6 or not code.isdigit():
            continue
        mk = str(v.get("market") or "")
        out[code] = {"name": name, "market": mk if mk in ("KOSPI", "KOSDAQ") else "KOSPI"}
    for path in (UNIV_PATH, UP3_PATH):
        for s in (_read_json(path).get("stocks") or []):
            code = str(s.get("code") or "")
            if len(code) == 6 and code.isdigit() and code not in out:
                out[code] = {"name": s.get("name") or code,
                             "market": s.get("market") or "KOSPI"}
    return out


def _remember_names(stocks):
    """{code: {name, market}} 를 이름 검색용 names.json 에 합쳐 둔다."""
    try:
        nm = _read_json(NAME_PATH)
        for code, info in (stocks or {}).items():
            name = str((info or {}).get("name") or "").strip()
            if name:
                nm[name] = {"code": code, "market": info.get("market") or "KOSPI"}
        _write_json(NAME_PATH, nm)
    except Exception:  # noqa: BLE001
        pass


# 종목정보(ka10099) 를 제대로 받았는지 — 부분 목록(폴백)일 때는 종목을 걸러 내지 않는다
_stockmap_state = {"full": False}


def stock_map_full():
    """지금 stock_map() 이 키움 종목정보 전체 목록인지(폴백이면 False)."""
    return bool(_stockmap_state.get("full"))


def stock_map(force=False):
    """키움 종목정보(ka10099) KOSPI+KOSDAQ — {code: {name, market, state, audit, order_warning}}. 12시간 캐시.

    순위 API(ka10027·ka10032)에는 시장이 없어서 이 목록으로 코스피/코스닥을 붙인다.
    전체 목록을 받았을 때는 여기에 없는 종목(ETF·ETN·코넥스 등)을 스캔 대상에서 뺀다 —
    예전 네이버 랭킹이 시장 구분으로 ETF 를 걸러 내던 것과 같은 기준이다.
    🛡️ 감리구분(auditInfo)도 함께 담아 관리·환기·거래정지를 판별한다 — 그래서 이 목록은
    `STOCKMAP_VER` 로 버전을 매기고, 버전이 낮은(감리구분 없는) 캐시는 버리고 새로 받는다.
    """
    now = time.time()
    if not force:
        d = _read_json(STOCKMAP_PATH)
        if (d.get("stocks") and now - float(d.get("ts") or 0) < STOCKMAP_TTL_S
                and int(d.get("v") or 0) >= STOCKMAP_VER):
            _stockmap_state["full"] = bool(d.get("complete", True))
            return d["stocks"]
    meta = {}
    try:
        stocks = kiwoom_client().stock_list(meta=meta)
    except Exception as e:  # noqa: BLE001
        stocks = {}
        meta = {}
        app.logger.warning("키움 종목정보 실패: %s", str(e)[:160])
    if stocks:
        full = bool(meta.get("complete"))
        _write_json(STOCKMAP_PATH, {"ts": now, "stocks": stocks, "complete": full,
                                    "v": STOCKMAP_VER})
        _remember_names(stocks)
        _stockmap_state["full"] = full
        return stocks
    d = _read_json(STOCKMAP_PATH)
    if d.get("stocks"):
        _stockmap_state["full"] = bool(d.get("complete", True))
        return d["stocks"]
    _stockmap_state["full"] = False
    return _fallback_stock_map()


def kiwoom_value_map(force=False, limit=VALUE_LIMIT):
    """키움 거래대금상위(ka10032) — [{code,name,chg,price,tv}] 거래대금 내림차순, 10분 캐시.

    `+3%` 목록(ka10027)에는 거래대금이 없어서, 여기서 받은 값으로 채운다. 실패하면
    비어 있는 목록을 돌려주고 부르는 쪽이 현재가×거래량 어림값을 쓴다.
    """
    now = time.time()
    if not force:
        d = _read_json(VALUEMAP_PATH)
        if d.get("stocks") and now - float(d.get("ts") or 0) < UNIVERSE_TTL_S:
            return d["stocks"]
    try:
        stocks = kiwoom_client().top_trading_value(limit=limit)
    except Exception as e:  # noqa: BLE001
        stocks = []
        app.logger.warning("키움 거래대금상위 실패: %s", str(e)[:160])
    if stocks:
        _write_json(VALUEMAP_PATH, {"ts": now, "stocks": stocks})
        return stocks
    return _read_json(VALUEMAP_PATH).get("stocks") or []


def non_stock_rows(rows):
    """[{code,name,...}] 중 ETF·ETN·선물·스팩 같은 **비주식 상품**만 골라 돌려준다.

    옛 캐시(고치기 전에 받아 둔 목록)에 비주식이 섞여 있으면 그 캐시를 쓰지 않는다.
    """
    return [s for s in (rows or []) if kiwoom.is_non_stock_name(s.get("name"))]


def get_universe(force=False):
    """📡 거래대금 200 — 키움 거래대금상위(ka10032, KRX+NXT) 상위 **순수 일반주 200개**.

    ETF·ETN·선물·인버스·레버리지·스팩은 걸러 내고, 🛡️ 관리종목·투자주의환기·거래정지·정리매매는
    아예 받지 않는다(ka10032 `mang_stk_incls=0` 은 관리종목만 빼 주고 환기·정지·정리매매는 그대로 온다).
    200개 중 40개가 ETF 였을 때 160개로 줄지 않도록, 넉넉히(VALUE_LIMIT) 받아 걸러 낸 뒤 200개를 꾹 채운다.
    """
    now = time.time()
    if not force and os.path.exists(UNIV_PATH):
        try:
            with open(UNIV_PATH, encoding="utf-8") as f:
                cached = json.load(f)
            if (now - cached.get("ts", 0) < UNIVERSE_TTL_S and cached.get("stocks")
                    and int(cached.get("v") or 0) >= UNIV_VER       # 옛 캐시(관리·환기 섞임)는 다시 받는다
                    and not non_stock_rows(cached.get("stocks"))):
                cached["cached"] = True
                return cached
        except Exception:  # noqa: BLE001
            pass
    stocks, dropped = [], 0
    try:
        smap = stock_map()
        full = stock_map_full()

        def make(v, info):
            st = kiwoom.stock_status(info) if info else {}
            return {
                "code": str(v.get("code") or ""),
                "name": (info or {}).get("name") or v.get("name") or str(v.get("code") or ""),
                "market": (info or {}).get("market") or "KOSPI",
                "tv": float(v.get("tv") or 0),
                "mv": 0.0,
                "price": float(v.get("price") or 0),
                "chg": v.get("chg"),
                "tradable": "",          # ka10032 는 관리종목을 빼고 준다
                "flags": st.get("label") or "",     # 🛡️ 관리·환기·정지·정리매매 표시(있으면 제외 대상)
                # NXT(넥스트레이드) 상장 여부 — 프리·애프터장 주문 가능 종목인지 미리 안다
                "nxt": (info or {}).get("nxt"),
            }

        def keep(v):
            """순수 일반주인지 — ① 비주식 이름 × ② ka10099 에 없으면 × ③ 관리·환기·정지·정리매매 ×."""
            code = str(v.get("code") or "")
            info = smap.get(code) or {}
            name = info.get("name") or v.get("name")
            if kiwoom.is_non_stock_name(name):
                return False
            if info and kiwoom.is_blocked_stock(info):
                return False
            return bool(info) if full else True

        kept, vals, limit = [], [], VALUE_LIMIT
        for attempt in range(2):        # 걸러 낸 만큼 더 받아 200개를 채운다(400 → 800)
            vals = kiwoom_value_map(force=bool(force or attempt), limit=limit)
            kept = [make(v, smap.get(str(v.get("code") or ""))) for v in vals if keep(v)]
            dropped = len(vals) - len(kept)
            if len(kept) >= UNIVERSE_N or len(vals) < limit:
                break
            limit = min(limit * 2, VALUE_LIMIT * 4)
        if vals and not kept:
            # 종목정보(ka10099)가 어긋나 전부 걸러졌다면 이름·상태만 보고 거른다
            #   → 비주식 상품·관리·환기·정지·정리매매는 이래도 절대 넣지 않는다(옛 코드는 전부 그대로 썼다)
            def fallback_ok(v):
                info = dict(smap.get(str(v.get("code") or "")) or {})
                info["name"] = info.get("name") or v.get("name") or ""
                return not kiwoom.is_excluded_stock(info)
            kept = [make(v, smap.get(str(v.get("code") or ""))) for v in vals if fallback_ok(v)]
            dropped = len(vals) - len(kept)
        stocks = kept[:UNIVERSE_N]
    except Exception as e:  # noqa: BLE001
        app.logger.warning("거래대금 목록 실패: %s", str(e)[:160])
    if not stocks:
        if os.path.exists(UNIV_PATH):
            cached = _read_json(UNIV_PATH)
            cached["cached"] = True
            cached["stale"] = True
            return cached
        raise RuntimeError("키움 거래대금 목록 응답이 없어요")
    payload = {"ts": now, "stocks": stocks, "cached": False, "source": "kiwoom",
               "dropped": int(dropped), "v": UNIV_VER}
    _write_json(UNIV_PATH, payload)
    try:
        nm = _read_json(NAME_PATH)
        for s in stocks:
            nm[s["name"]] = {"code": s["code"], "market": s["market"]}
        _write_json(NAME_PATH, nm)
    except Exception:  # noqa: BLE001
        pass
    return payload


def _remember_name(name, code, market):
    try:
        nm = {}
        if os.path.exists(NAME_PATH):
            with open(NAME_PATH, encoding="utf-8") as f:
                nm = json.load(f)
        nm[name] = {"code": code, "market": market}
        with open(NAME_PATH, "w", encoding="utf-8") as f:
            json.dump(nm, f, ensure_ascii=False)
    except Exception:  # noqa: BLE001
        pass


def _naver_lookup(q):
    r = requests.get("https://ac.stock.naver.com/ac",
                     params={"q": q, "target": "stock"},
                     headers=engine.UA, timeout=5)
    if r.status_code != 200:
        return None
    items = (r.json() or {}).get("items") or []
    for it in items:
        if str(it.get("category")) != "stock":
            continue
        code = str(it.get("code") or "")
        if len(code) != 6:
            continue
        tc = str(it.get("typeCode") or "").upper()
        market = "KOSDAQ" if "KOSDAQ" in tc else ("KOSPI" if "KOSPI" in tc else "")
        return {"code": code, "name": it.get("name"), "market": market}
    return None


def _probe_market(code):
    best = ("", 0)
    for market, suf in (("KOSPI", "KS"), ("KOSDAQ", "KQ")):
        try:
            bars = engine.fetch_bars(f"{code}.{suf}", "60m", "1mo",
                                     timeout=3.0, max_attempts=1)
        except Exception:  # noqa: BLE001
            continue
        if len(bars) < 20:
            continue
        age_days = (time.time() - bars[-1]["t"]) / 86400.0
        if age_days > 10:
            continue
        if len(bars) > best[1]:
            best = (market, len(bars))
    return best[0]


def _stock_map_lookup(q):
    """키움 종목정보 캐시(코드·이름)에서 먼저 찾는다 — 네이버 없이 로컬에서."""
    try:
        m = stock_map()
    except Exception:  # noqa: BLE001
        return None
    if not m:
        return None
    if len(q) == 6 and q.isdigit():
        info = m.get(q)
        if not info:
            return None
        return {"code": q, "name": info.get("name") or q,
                "market": info.get("market") or "KOSPI"}
    for code, info in m.items():
        if str(info.get("name") or "") == q:
            return {"code": code, "name": q, "market": info.get("market") or "KOSPI"}
    for code, info in m.items():
        if q in str(info.get("name") or ""):
            return {"code": code, "name": info.get("name"),
                    "market": info.get("market") or "KOSPI"}
    return None


def resolve_stock(q):
    q = (q or "").strip()
    if not q:
        return None
    # 1) 키움 종목정보(ka10099) — 스캔이 쓰는 바로 그 목록
    local = _stock_map_lookup(q)
    if local:
        return local
    # 2) 예전 경로(네이버) — 목록에 없는 코드·이름일 때만
    if len(q) == 6 and q.isdigit():
        info = None
        try:
            info = _naver_lookup(q)
        except Exception:  # noqa: BLE001
            info = None
        if info and info.get("code") == q and info.get("market") in ("KOSPI", "KOSDAQ"):
            return info
        market = _probe_market(q)
        if not market:
            return None
        name = (info.get("name") if info and info.get("code") == q else q) or q
        return {"code": q, "name": name, "market": market}
    info = _naver_lookup(q)
    if info and info.get("market") in ("KOSPI", "KOSDAQ"):
        return info
    if info and not info.get("market"):
        info["market"] = _probe_market(info["code"]) or "KOSPI"
        return info
    try:
        if os.path.exists(NAME_PATH):
            with open(NAME_PATH, encoding="utf-8") as f:
                nm = json.load(f)
            for name, v in nm.items():
                if q in name:
                    return {"code": v["code"], "name": name, "market": v["market"]}
    except Exception:  # noqa: BLE001
        pass
    return None


# -------------------------------------------------- 등락률 +3% (전 시장, 키움)
def _kiwoom_up3_stocks(rows):
    """키움 등락률상위(ka10027) → 앱 목록 [{code,name,market,chg,price,tv}].

    시장·이름은 종목정보(ka10099), 거래대금은 거래대금상위(ka10032)에서 붙인다.
    거래대금을 못 받은 종목은 현재가×누적거래량 어림값을 쓴다.
    """
    smap = stock_map()
    full = stock_map_full()
    vmap = {str(s.get("code")): s.get("tv") or 0 for s in kiwoom_value_map()}

    def make(r, info):
        st = kiwoom.stock_status(info) if info else {}
        return {
            "code": r["code"],
            "name": (info or {}).get("name") or r["name"],
            "market": (info or {}).get("market") or "KOSPI",
            "chg": r["chg"],
            "price": r.get("price") or 0,
            "tv": int(vmap.get(r["code"]) or r.get("tv_est") or 0),
            "flags": st.get("label") or "",      # 🛡️ 관리·환기·정지·정리매매 표시
        }

    def keep(r):
        """순수 일반주만 — ① ETF·ETN·선물·스팩 이름 × ② ka10099 에 없는(코넥스 등) × ③ 관리·환기·정지·정리매매 ×."""
        info = smap.get(r["code"]) or {}
        if kiwoom.is_non_stock_name(info.get("name") or r.get("name")):
            return False
        if info and kiwoom.is_blocked_stock(info):
            return False
        return bool(info) if full else True

    out = [make(r, smap.get(r["code"])) for r in rows if keep(r)]
    if rows and not out:
        # 전부 걸러졌다면 종목정보(ka10099)가 어긋난 것 — 이름·상태로만 거른다
        def fallback_ok(r):
            info = dict(smap.get(r["code"]) or {})
            info["name"] = info.get("name") or r.get("name") or ""
            return not kiwoom.is_excluded_stock(info)
        out = [make(r, smap.get(r["code"])) for r in rows if fallback_ok(r)]
    out.sort(key=lambda s: -s["chg"])
    return out


def get_up3(force=False):
    """오늘 등락률 +3% 이상 전 종목 — 키움 ka10027 (KRX+NXT 통합).

    네이버 금융 랭킹을 쓰지 않는다. `stex_tp=3` 이라 오전 8시 넥스트(NXT)장에서도
    상승 종목이 바로 잡힌다.
    """
    now = time.time()
    if not force and os.path.exists(UP3_PATH):
        try:
            with open(UP3_PATH, encoding="utf-8") as f:
                cached = json.load(f)
            if (now - cached.get("ts", 0) < UNIVERSE_TTL_S and cached.get("stocks")
                    and not non_stock_rows(cached.get("stocks"))):
                cached["cached"] = True
                return cached
        except Exception:  # noqa: BLE001
            pass
    try:
        rows = kiwoom_client().top_change_rate(min_rate=UP3_MIN_RATE, max_pages=UP3_MAX_PAGES)
        stocks = _kiwoom_up3_stocks(rows)
    except Exception as e:  # noqa: BLE001
        app.logger.warning("키움 등락률 목록 실패: %s", str(e)[:160])
        if os.path.exists(UP3_PATH):
            cached = _read_json(UP3_PATH)
            cached["cached"] = True
            cached["stale"] = True
            return cached
        raise
    payload = {"ts": now, "stocks": stocks, "date": _trade_date_iso(),
               "cached": False, "source": "kiwoom"}
    _write_json(UP3_PATH, payload)
    try:
        nm = _read_json(NAME_PATH)
        for s in stocks:
            nm[s["name"]] = {"code": s["code"], "market": s["market"]}
        _write_json(NAME_PATH, nm)
    except Exception:  # noqa: BLE001
        pass
    return payload


# ------------------------------------- 등락률 +3% 중 거래대금 상위 100 (up3_top100)
def get_up3_top100(force=False):
    """오늘 등락률 +3% 이상 종목 중 당일 거래대금 내림차순 상위 100종목.

    목록 자체는 get_up3(키움 ka10027)를 그대로 쓰고(10분 캐시), 거래대금은 ka10032 로
    붙인다. 자른 결과만 따로 보관한다.
    """
    now = time.time()
    if not force and os.path.exists(UP3_TOP100_PATH):
        try:
            with open(UP3_TOP100_PATH, encoding="utf-8") as f:
                cached = json.load(f)
            if now - cached.get("ts", 0) < UNIVERSE_TTL_S and cached.get("stocks"):
                cached["cached"] = True
                return cached
        except Exception:  # noqa: BLE001
            pass
    try:
        u = get_up3(force=force)
        src = u.get("stocks") or []
        if src and not any(s.get("tv") for s in src):
            u = get_up3(force=True)      # 거래대금 없는 옛 캐시 → 다시 받는다
            src = u.get("stocks") or []
    except Exception:  # noqa: BLE001
        if os.path.exists(UP3_TOP100_PATH):
            with open(UP3_TOP100_PATH, encoding="utf-8") as f:
                cached = json.load(f)
            cached["cached"] = True
            cached["stale"] = True
            return cached
        raise
    stocks = engine.top_by_value(src, UP3_TOP_N)
    payload = {"ts": now, "stocks": stocks, "source": len(src), "top_n": UP3_TOP_N,
               "date": u.get("date") or _trade_date_iso(), "cached": False}
    try:
        with open(UP3_TOP100_PATH, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False)
    except Exception:  # noqa: BLE001
        pass
    return payload


def _calendar(force=False):
    now = time.time()
    if not force and os.path.exists(CAL_PATH):
        try:
            with open(CAL_PATH, encoding="utf-8") as f:
                d = json.load(f)
            if now - d.get("ts", 0) < 600 and d.get("latest_trade_date"):
                return d
        except Exception:  # noqa: BLE001
            pass
    cal = engine.market_calendar()
    if not cal:
        return None
    cal = dict(cal, ts=now)
    try:
        with open(CAL_PATH, "w", encoding="utf-8") as f:
            json.dump(cal, f, ensure_ascii=False)
    except Exception:  # noqa: BLE001
        pass
    return cal


def _trade_date_iso():
    return engine.effective_trade_date(dt.datetime.now(KST), calendar=_calendar())


# ================================================================= 관심종목
def _now_price(q):
    if q.get("intraday"):
        return q["intraday"][-1]["c"]
    if q.get("daily"):
        return q["daily"][-1]["c"]
    return None


def _watch_rows(c=None):
    own = c is None
    if own:
        c = _conn()
    try:
        rows = c.execute(
            "SELECT * FROM watchlist ORDER BY added_date DESC, added_at DESC").fetchall()
        return [dict(r) for r in rows]
    finally:
        if own:
            c.close()


def _watch_out(r):
    return {
        "code": r.get("code"), "name": r.get("name"), "market": r.get("market"),
        "added_date": r.get("added_date"), "added_at": r.get("added_at"),
        "added_price": _num_out(r.get("added_price")),
        "current_price": _num_out(r.get("current_price")),
        "max_high_since": _num_out(r.get("max_high_since")),
        "return_pct": _num_out(r.get("return_pct")),
        "max_return_pct": _num_out(r.get("max_return_pct")),
        "note": r.get("note") or "", "source": r.get("source"),
        "updated_at": r.get("updated_at"),
    }


# ================================================================= 계산/저장
def _compact_hits(res):
    hits, tfs = [], []
    for tf_key in TF_KEYS:
        label = TF_LABELS[tf_key]
        d = res.get(tf_key)
        if not d:
            continue
        if d["hits"]:
            tfs.append(label)
        for h in d["hits"]:
            hits.append({
                "tf": label, "n": h["n"], "n2": h["n2"],
                "gap": h["gap"], "room": h["room"],
                "new_break": h["new_break"],
                "today_break": bool(h.get("today_break")),
                "break_time": h.get("break_time"),
            })
    return hits, ",".join(tfs)


def _slim_tf(d):
    if not d:
        return None
    return {
        "tf": d["tf"], "rows": d["rows"], "chart": d["chart"],
        "default_pair": d.get("default_pair"),
        "last_high": d["last_high"], "last_low": d["last_low"],
        "bars_h": d["bars_h"], "bars_l": d["bars_l"],
        "last_time": d.get("last_time"),
        "today_day": d.get("today_day"),
        "hi_min": d.get("hi_min"), "lo_min": d.get("lo_min"),
        "hits": len(d["hits"]),
        "hits_today": d.get("hits_today", 0),
        # 상위봉 8가중 배열(11·22·55) — 'rev'(역배열)·'fwd'·'mix'·None
        "htf_align": d.get("htf_align"),
        # 짝의 하위봉 배열 — 3↔1 이면 1분·5↔3 이면 3분 (직하위 3선 역배열 검사용)
        "htf_align_low": d.get("htf_align_low"),
        # 그 하위봉 종가의 EMA(5·20·60) 배열 — 'bear'(역배열)·'bull'·'mix'·None
        "ema_align_low": d.get("ema_align_low"),
        # 🧱 그 하위봉의 장기 5선(111~555) 8가중 배열 — 'rev'·'fwd'·'mix'·None(555봉 미만)
        "long5_align_low": d.get("long5_align_low"),
    }


def _long5_switch():
    """🧱 직하위 장기 5선 역배열 스위치 — 자동매매 설정과 같은 값을 레이더·상세 배지에도 쓴다."""
    try:
        return bool(trader.settings().get("lower_long5_filter", True))
    except Exception:              # noqa: BLE001
        return True


def _c12_plus_switches():
    """🚀 C12 업그레이드(2+3+4) 3·4번 스위치 — 자동매매 설정과 같은 값을 레이더·상세 배지에도 쓴다.

    (`2번 PC 1점` 은 이평선 계산 자체라 `engine.set_pc1` 이 전역으로 처리하므로 배지에는 안 쓴다)
    """
    try:
        s = trader.settings()
        return bool(s.get("use_team_rev", False)), bool(s.get("use_team_h_rev", False))
    except Exception:              # noqa: BLE001
        return False, False


def htf_map(res):
    """{TF 라벨: 상위봉 8가중 배열, 'm1'·'m3'·'m5'…: 직하위 프레임 배열,
        'e1'·'e3'·'e5'…: 그 프레임 EMA(5·20·60) 배열,
        'l1'·'l3'·'l5'…: 그 프레임 장기 5선(111~555) 배열} — 스캔 결과에서.

    ⚡ 초단타 안전픽은 짝의 상위봉(15·30·60)뿐 아니라 **트리거 짝의 직하위 프레임**(1·3·5분)까지
    보므로, 엔진의 공통 변환기(engine.htf_map)를 그대로 쓴다.
    """
    return engine.htf_map(res)


def chain_flags(res, tfs_list, chg, daily, lower_long5_filter=True,
                use_team_rev=None, use_team_h_rev=None):
    """🔗 도미노 연쇄·⚡ 초단타 안전픽 — 실시간 스캔·상세 공통 계산.

    ⚡ 안전픽은 두 값을 함께 준다:
      `ultra`     = 🛡️ 일봉 60봉 바닥지지(-1.5%)까지 만족 (스위치 ON, 기본)
      `ultra_raw` = 바닥지지 조건 없이 (스위치 OFF — 68건 모드, 배지로 구분)
    🧱 `lower_long5_filter`(직하위 장기 5선 역배열, 기본 ON)는 두 모드 모두에 적용되고,
    `long5` 로 종목별 상태(rev/fwd/mix/None)를 함께 내려준다.
    🚀 `use_team_rev`·`use_team_h_rev`(C12 2+3+4 의 3·4번)도 같이다 — `None` 이면 설정값을 따른다.
    """
    if use_team_rev is None or use_team_h_rev is None:
        a, b = _c12_plus_switches()
        use_team_rev = a if use_team_rev is None else use_team_rev
        use_team_h_rev = b if use_team_h_rev is None else use_team_h_rev
    htf = htf_map(res)
    dom, dom_tfs = engine.domino_count(tfs_list)
    gap = res.get("daily_gap_pct")
    ultra, ultra_raw = engine.ultra_flags(tfs_list, htf, chg, daily,
                                         res.get("today_tv_eok"), daily_gap=gap,
                                         lower_long5_filter=lower_long5_filter,
                                         use_team_rev=bool(use_team_rev),
                                         use_team_h_rev=bool(use_team_h_rev),
                                         team_rev=res.get("team_rev"))
    l5 = engine.ultra_long5_state(tfs_list, htf)
    return {"htf": htf, "domino": dom, "domino_tfs": dom_tfs,
            "ultra": 1 if ultra else 0, "ultra_raw": 1 if ultra_raw else 0,
            "daily_gap_pct": gap, "long5": l5, "team_rev": res.get("team_rev"),
            "daily_support": (None if gap is None
                              else (1 if engine.daily_gap_ok(gap) else 0))}


def _detail_payload(res, code, name, market):
    out = {
        "code": code, "name": name, "market": market,
        "price": res.get("price"), "prev_close": res.get("prev_close"),
        "last_time": res.get("last_time"),
        "source": res.get("source"),
        "daily_align": res.get("daily_align"),
        "ma5": res.get("ma5"), "ma20": res.get("ma20"), "ma60": res.get("ma60"),
        "today_tv_eok": res.get("today_tv_eok"),
        "avg60_tv_eok": res.get("avg60_tv_eok"),
        "tv_ratio_60": res.get("tv_ratio_60"),
        "tv_day": res.get("tv_day"),
        "has_today": any((res.get(k) or {}).get("has_today") for k in TF_KEYS),
        "errors": res.get("errors") or [],
    }
    tfs_list = [lab for key, lab, _hm, _lm in engine.TF_SPECS
                if (res.get(key) or {}).get("hits")]
    chg = engine.chg_pct(res.get("price"), res.get("prev_close"))
    flags = chain_flags(res, tfs_list, chg, res.get("daily_align"),
                        lower_long5_filter=_long5_switch())
    out.update(flags)
    for k in TF_KEYS:
        out[k] = _slim_tf(res.get(k))
    return out


def _row_from_result(r, name, market, code):
    hits, tfs = _compact_hits(r)
    chg = engine.chg_pct(r.get("price"), r.get("prev_close"))
    align = r.get("daily_align")
    out = {
        "code": code, "name": name, "market": market,
        "source": r.get("source"),
        "price": r.get("price"),
        "prev_close": r.get("prev_close"),
        "chg": round(chg, 2) if chg is not None else None,
        "daily_align": align,
        "align_ma5": r.get("ma5"), "align_ma20": r.get("ma20"),
        "align_ma60": r.get("ma60"),
        "rec": 1 if engine.recommend_ok(align, [h["tf"] for h in hits], len(hits), chg,
                                        any(h.get("today_break") for h in hits)) else 0,
        "last_time": r.get("last_time"),
        "today_tv_eok": r.get("today_tv_eok"),
        "avg60_tv_eok": r.get("avg60_tv_eok"),
        "tv_ratio_60": r.get("tv_ratio_60"),
        "tv_day": r.get("tv_day"),
        "hits": hits, "tfs": tfs,
        "tf120": 1 if "120_60" in tfs.split(",") else 0,
        "tf60": 1 if "60_30" in tfs.split(",") else 0,
        "err": "; ".join(r.get("errors") or [])[:160],
    }
    # 🔗 도미노 연쇄(0~4)·⚡ 초단타 안전픽(0/1) — 카드 배지·필터용
    flags = chain_flags(r, [h["tf"] for h in hits], out["chg"], align,
                        lower_long5_filter=_long5_switch())
    out["domino"] = flags["domino"]
    out["domino_tfs"] = ",".join(flags["domino_tfs"])
    out["ultra"] = flags["ultra"]
    out["ultra_raw"] = flags["ultra_raw"]
    out["daily_support"] = flags["daily_support"]
    out["daily_gap_pct"] = flags["daily_gap_pct"]
    out["long5"] = flags["long5"]      # 🧱 직하위 장기 5선(111~555) 상태 — 'rev'·'fwd'·'mix'·None
    best = None
    for key in TF_KEYS:
        d = r.get(key)
        if d and d.get("best"):
            if best is None or d["best"]["room"] < best["room"]:
                best = dict(d["best"], tf=d["tf"])
    if best:
        out["best"] = {"tf": best["tf"], "n": best["n"], "n2": best["n2"],
                       "gap": best["gap"], "room": best["room"],
                       "new_break": best["new_break"],
                       "today_break": bool(best.get("today_break"))}
    return out


def _store_row(c, run, row, detail=None):
    if detail:
        put_detail(run, row["code"], detail)
    vals = (run, row["code"], row.get("name"), row.get("market"), row.get("price"),
            row.get("prev_close"), row.get("last_time"),
            json.dumps(row.get("hits") or [], ensure_ascii=False),
            row.get("tfs") or "", row.get("tf120", 0), row.get("tf60", 0),
            row.get("err") or "", row.get("ms", 0),
            row.get("today_tv_eok"), row.get("avg60_tv_eok"), row.get("tv_ratio_60"),
            row.get("tv_day"), None, row.get("source"),
            row.get("daily_align"), row.get("align_ma5"), row.get("align_ma20"),
            row.get("align_ma60"), row.get("chg"), row.get("rec"))
    try:
        c.execute(
            """INSERT OR REPLACE INTO rows
               (run,code,name,market,price,prev_close,last_time,hits,tfs,tf120,tf60,err,ms,
                today_tv_eok,avg60_tv_eok,tv_ratio_60,tv_day,detail,source,
                daily_align,align_ma5,align_ma20,align_ma60,chg,rec,domino,domino_tfs,ultra,
                ultra_raw,daily_support,daily_gap_pct,long5)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            vals + (row.get("domino"), row.get("domino_tfs"), row.get("ultra"),
                    row.get("ultra_raw"), row.get("daily_support"),
                    row.get("daily_gap_pct"), row.get("long5")))
    except sqlite3.OperationalError:
        # 옛 DB 에 새 열(domino·domino_tfs·ultra)이 없을 때 — 예전 열만으로 저장한다
        c.execute(
            """INSERT OR REPLACE INTO rows
               (run,code,name,market,price,prev_close,last_time,hits,tfs,tf120,tf60,err,ms,
                today_tv_eok,avg60_tv_eok,tv_ratio_60,tv_day,detail,source,
                daily_align,align_ma5,align_ma20,align_ma60,chg,rec)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""", vals)


# ================================================================= 백그라운드 스캔
_job_lock = threading.Lock()          # 스캔·백테스트는 한 번에 하나
_scan = {
    "running": False, "run": None, "mode": None, "done": 0, "total": 0,
    "hits": 0, "started": 0, "finished": 0, "error": "", "stage": "",
    "stop": False, "pid": 0,
}
_scan_lock = threading.Lock()


def _scan_state():
    with _scan_lock:
        st = dict(_scan)
    st.pop("stop", None)
    if st["running"] and st["started"]:
        st["elapsed_s"] = int(time.time() - st["started"])
        done = max(1, st["done"])
        st["eta_s"] = int((time.time() - st["started"]) / done * max(0, st["total"] - done))
    return st


def _scan_worker(run, mode, stocks):
    global _scan
    try:
        for i in range(0, len(stocks), SCAN_CHUNK):
            with _scan_lock:
                if _scan["stop"]:
                    _scan["stage"] = "중지됨"
                    break
            batch = stocks[i:i + SCAN_CHUNK]
            results = []
            with ThreadPoolExecutor(max_workers=min(SCAN_WORKERS, len(batch))) as ex:
                futs = {ex.submit(_scan_one, s): s for s in batch}
                for fu in as_completed(futs):
                    s = futs[fu]
                    try:
                        results.append(fu.result())
                    except Exception as e:  # noqa: BLE001
                        results.append({"code": s["code"], "name": s.get("name"),
                                        "market": s.get("market"), "hits": [], "tfs": "",
                                        "err": type(e).__name__})
            try:
                with _db_lock, _conn() as c:
                    for r in results:
                        detail = r.pop("_detail", None)
                        _store_row(c, run, r, detail)
                    done = c.execute("SELECT COUNT(*) n FROM rows WHERE run=?",
                                     (run,)).fetchone()["n"]
                    c.execute("UPDATE runs SET scanned=? WHERE run=?", (done, run))
            except Exception:  # noqa: BLE001
                done = i + len(results)
            hitn = 0
            try:
                with _db_lock, _conn() as c:
                    hitn = c.execute(
                        "SELECT COUNT(*) n FROM rows WHERE run=? AND tfs IS NOT NULL AND tfs<>''",
                        (run,)).fetchone()["n"]
            except Exception:  # noqa: BLE001
                pass
            with _scan_lock:
                _scan["done"] = min(len(stocks), i + len(batch))
                _scan["hits"] = hitn
    except Exception as e:  # noqa: BLE001
        with _scan_lock:
            _scan["error"] = f"{type(e).__name__}: {e}"[:200]
        app.logger.warning("scan 실패: %s", traceback.format_exc()[:800])
    finally:
        stopped = False
        with _scan_lock:
            stopped = bool(_scan["stop"])
        try:
            with _db_lock, _conn() as c:
                if stopped:
                    c.execute("UPDATE runs SET finished=0 WHERE run=?", (run,))
                    keep = None
                else:
                    c.execute("UPDATE runs SET finished=1, finished_at=? WHERE run=?",
                              (_now_iso(), run))
                    keep = _prune_runs(c)
            if keep is not None:
                cleanup_details(keep)
        except Exception:  # noqa: BLE001
            pass
        with _scan_lock:
            _scan["running"] = False
            _scan["finished"] = time.time()
            _scan["stage"] = "중지됨" if stopped else ("오류" if _scan["error"] else "완료")
        _job_lock.release()


def _scan_one(s):
    """한 종목 스캔 (서버 내부용 — HTTP 10초 제한 없음)."""
    code = str(s["code"])
    name = str(s.get("name") or code)
    market = str(s.get("market") or "KOSPI")
    t0 = time.time()
    deadline = time.time() + 40.0
    try:
        res = engine.scan_stock(code, market, timeout=18.0, deadline=deadline,
                                chart_points=CHART_BARS, chart_if_hits=False)
    except Exception as e:  # noqa: BLE001
        return {"code": code, "name": name, "market": market, "hits": [], "tfs": "",
                "err": f"{type(e).__name__}"}
    row = _row_from_result(res, name, market, code)
    row["ms"] = int((time.time() - t0) * 1000)
    if row["hits"]:
        row["_detail"] = _detail_payload(res, code, name, market)
    return row


def scan_targets(mode):
    """모드별 스캔 대상 [{code,name,market}] — 모드 순서(등락률·거래대금) 유지."""
    if mode == "up3":
        u = get_up3()
    elif mode == "up3_top100":
        u = get_up3_top100()          # 등락률 +3% 중 거래대금 상위 100 (이미 그 순서)
    else:
        u = get_universe()
    return [{"code": s["code"], "name": s["name"], "market": s["market"]}
            for s in u["stocks"]]


def start_scan(mode):
    mode = mode if mode in MODES else "up3"
    if not _job_lock.acquire(blocking=False):
        return {"ok": False, "error": "이미 스캔이나 백테스트가 실행 중입니다"}
    try:
        stocks = scan_targets(mode)
    except Exception as e:  # noqa: BLE001
        _job_lock.release()
        return {"ok": False, "error": f"종목 목록을 못 가져왔어요: {e}"[:160]}
    if not stocks:
        _job_lock.release()
        return {"ok": False, "error": "스캔할 종목이 없습니다"}
    run = dt.datetime.now(KST).strftime("%Y%m%d%H%M%S") + f"-{int(time.time()*1000) % 1000:03d}"
    with _db_lock, _conn() as c:
        c.execute("INSERT INTO runs(run,started_at,total,scanned,finished,mode) "
                  "VALUES(?,?,?,0,0,?)", (run, _now_iso(), len(stocks), mode))
    with _scan_lock:
        _scan.update({"running": True, "run": run, "mode": mode, "done": 0,
                      "total": len(stocks), "hits": 0, "started": time.time(),
                      "finished": 0, "error": "", "stage": "스캔 중", "stop": False})
    th = threading.Thread(target=_scan_worker, args=(run, mode, stocks), daemon=True,
                          name=f"scan-{run}")
    th.start()
    return {"ok": True, "run": run, "mode": mode, "total": len(stocks)}


# ================================================================= 백테스트
_bt = {
    "running": False, "id": None, "date": None, "mode": None, "phase": "",
    "done": 0, "total": 0, "caught": 0, "eta_s": 0, "started": 0, "finished": 0,
    "error": "", "stop": False, "elapsed_s": 0,
}
_bt_lock = threading.Lock()


def _bt_state():
    with _bt_lock:
        st = dict(_bt)
    st.pop("stop", None)
    return st


def _bt_path(date_iso, mode):
    return os.path.join(BT_DIR, f"{mode}_{str(date_iso)[:10]}.json")


def _bt_report(**kw):
    with _bt_lock:
        if "phase" in kw:
            _bt["phase"] = kw["phase"]
        if "done" in kw:
            _bt["done"] = kw["done"]
        if "total" in kw and kw["total"]:
            _bt["total"] = kw["total"]
        if "caught" in kw:
            _bt["caught"] = kw["caught"]
        if "eta_s" in kw:
            _bt["eta_s"] = kw["eta_s"]


def _bt_worker(date_iso, mode, limit):
    tr_on, th_on = _c12_plus_switches()
    try:
        res = backtest.run(date_iso, mode=mode, limit=limit,
                           report=_bt_report,
                           should_stop=lambda: _bt.get("stop", False),
                           lower_long5_filter=_long5_switch(),
                           use_team_rev=tr_on, use_team_h_rev=th_on)
        with _bt_lock:
            _bt["elapsed_s"] = int(time.time() - _bt["started"])
        if not res.get("ok"):
            with _bt_lock:
                _bt["error"] = res.get("error") or "백테스트 실패"
                if res.get("partial"):
                    _bt["partial"] = res["partial"]
        else:
            p = _bt_path(date_iso, mode)
            tmp = p + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(res, f, ensure_ascii=False)
            os.replace(tmp, p)
            with _bt_lock:
                _bt["result"] = p
    except Exception as e:  # noqa: BLE001
        with _bt_lock:
            _bt["error"] = f"{type(e).__name__}: {e}"[:200]
        app.logger.warning("backtest 실패: %s", traceback.format_exc()[:800])
    finally:
        with _bt_lock:
            _bt["running"] = False
            _bt["finished"] = time.time()
        _job_lock.release()


def start_backtest(date_iso, mode, limit=0):
    try:
        dt.date.fromisoformat(str(date_iso)[:10])
    except Exception:  # noqa: BLE001
        return {"ok": False, "error": "날짜 형식이 올바르지 않습니다"}, 400
    mode = mode if mode in BT_MODES else "up3"
    if not _job_lock.acquire(blocking=False):
        return {"ok": False, "error": "이미 스캔이나 백테스트가 실행 중입니다"}, 409
    with _bt_lock:
        _bt.update({"running": True, "id": f"{mode}_{str(date_iso)[:10]}",
                    "date": str(date_iso)[:10], "mode": mode, "phase": "준비",
                    "done": 0, "total": 0, "caught": 0, "eta_s": 0,
                    "started": time.time(), "finished": 0, "error": "", "stop": False,
                    "elapsed_s": 0, "result": None, "partial": None})
    th = threading.Thread(target=_bt_worker, args=(str(date_iso)[:10], mode, limit),
                          daemon=True, name=f"bt-{date_iso}")
    th.start()
    return {"ok": True, "id": f"{mode}_{str(date_iso)[:10]}"}, 200


# ================================================================= run 선택
PRUNE_KEEP_PER_MODE = 2
ABANDONED_HOURS = 6


def _prune_runs(c):
    keep = set()
    for m in MODES:
        for r in c.execute(
                "SELECT run FROM runs WHERE finished=1 AND COALESCE(mode,'top200')=? "
                "ORDER BY rowid DESC LIMIT ?", (m, PRUNE_KEEP_PER_MODE)):
            keep.add(r["run"])
    cut = (dt.datetime.now(KST) - dt.timedelta(hours=ABANDONED_HOURS)).isoformat(timespec="seconds")
    for r in c.execute("SELECT run FROM runs WHERE COALESCE(finished,0)=0 "
                       "AND COALESCE(started_at,'') >= ?", (cut,)):
        keep.add(r["run"])
    drop = [r["run"] for r in c.execute("SELECT run FROM runs") if r["run"] not in keep]
    if drop:
        c.executemany("DELETE FROM rows WHERE run=?", [(x,) for x in drop])
        c.executemany("DELETE FROM runs WHERE run=?", [(x,) for x in drop])
    return sorted(keep)


def _pick_run(c, mode=""):
    where = "" if not mode else " AND COALESCE(u.mode,'top200')=?"
    args = () if not mode else (mode,)
    fin = c.execute(
        "SELECT u.*, (SELECT COUNT(*) FROM rows r WHERE r.run=u.run) AS nrows FROM runs u "
        "WHERE u.finished=1" + where + " ORDER BY u.rowid DESC LIMIT 5", args).fetchall()
    for r in fin:
        if (r["nrows"] or 0) > 0:
            return r, False
    if fin:
        return fin[0], False
    fb = c.execute(
        "SELECT u.*, (SELECT COUNT(*) FROM rows r WHERE r.run=u.run) AS nrows FROM runs u "
        "WHERE 1=1" + where + " ORDER BY nrows DESC, u.rowid DESC LIMIT 1", args).fetchone()
    if fb is not None and (fb["nrows"] or 0) > 0:
        return fb, True
    return None, False


def _mode_summary(c, mode):
    run, partial = _pick_run(c, mode)
    if not run:
        return None
    return {"run": run["run"],
            "label": _label(run["finished_at"] or run["started_at"]),
            "total": run["total"] or 0,
            "scanned": run["scanned"] or 0,
            "partial": bool(partial or not run["finished"])}


# ================================================================= API
@app.get("/api/load")
def api_load():
    code = (request.args.get("code") or "").strip()
    if code:
        return _load_detail(code)
    mode = (request.args.get("mode") or "").strip()
    if mode and mode not in MODES:
        mode = ""
    try:
        with _db_lock, _conn() as c:
            run, partial = _pick_run(c, mode)
            watch = [_watch_out(r) for r in _watch_rows(c)]
            have = {}
            for m in MODES:
                s = _mode_summary(c, m)
                if s:
                    have[m] = s
            if not run:
                return jsonify(scan=None, has=False, watch=watch, modes=have,
                               scan_state=_scan_state())
            rows = None
            try:
                rows = c.execute(
                    """SELECT code,name,market,price,prev_close,last_time,hits,tfs,tf120,tf60,err,
                              today_tv_eok,avg60_tv_eok,tv_ratio_60,tv_day,
                              daily_align,chg,rec,domino,domino_tfs,ultra,
                              ultra_raw,daily_support,daily_gap_pct,long5 FROM rows
                       WHERE run=? AND tfs IS NOT NULL AND tfs<>''""", (run["run"],)).fetchall()
            except sqlite3.OperationalError:
                # 옛 DB 에 새 열이 없을 때(ALTER 실패) — 예전 열만으로 읽고 새 값은 빈 값으로
                rows = [dict(r, domino=None, domino_tfs=None, ultra=None,
                             ultra_raw=None, daily_support=None, daily_gap_pct=None,
                             long5=None)
                        for r in c.execute(
                    """SELECT code,name,market,price,prev_close,last_time,hits,tfs,tf120,tf60,err,
                              today_tv_eok,avg60_tv_eok,tv_ratio_60,tv_day,
                              daily_align,chg,rec FROM rows
                       WHERE run=? AND tfs IS NOT NULL AND tfs<>''""", (run["run"],)).fetchall()]
            total_rows = c.execute("SELECT COUNT(*) n FROM rows WHERE run=?",
                                   (run["run"],)).fetchone()["n"]
        hits = []
        for r in rows:
            hl = json.loads(r["hits"] or "[]")
            hits.append((
                [_compact_hit(x) for x in hl],
                [r["code"], r["name"], r["market"],
                 _num_out(r["price"]), _num_out(r["prev_close"]),
                 _num_out(r["today_tv_eok"]), _num_out(r["avg60_tv_eok"]),
                 _num_out(r["tv_ratio_60"])],
                r["daily_align"],
                None if r["rec"] is None else int(r["rec"]),
                _num_out(r["chg"]),
                None if r["domino"] is None else int(r["domino"]),
                r["domino_tfs"] or None,
                None if r["ultra"] is None else int(r["ultra"]),
                None if r["ultra_raw"] is None else int(r["ultra_raw"]),
                None if r["daily_support"] is None else int(r["daily_support"]),
                _num_out(r["daily_gap_pct"]),
                (r["long5"] if "long5" in r.keys() else None) or None,
            ))
        hits.sort(key=lambda x: (0 if any(h[5] for h in x[0]) else 1,
                                 0 if any(h[6] for h in x[0]) else 1,
                                 min([h[4] for h in x[0]] or [999])))
        return jsonify(scan={
            "run": run["run"],
            "mode": run["mode"] or "top200",
            "when": run["finished_at"],
            "label": _label(run["finished_at"] or run["started_at"]),
            "total": total_rows,
            "scanned": run["scanned"] or 0,
            "universe": run["total"] or 0,
            "partial": bool(partial or not run["finished"]),
            "today_count": sum(1 for h in hits if any(x[5] for x in h[0])),
            "ultra_count": sum(1 for h in hits if h[7] == 1),
            "ultra_raw_count": sum(1 for h in hits if h[8] == 1),
            "long5_rev_count": sum(1 for h in hits if h[11] == engine.ALIGN_REV),
            "hits": [h[1] + [h[0], h[2], h[3], h[4], h[5], h[6]] +
                     [h[7], h[8], h[9], h[10], h[11]] for h in hits],
        }, has=True, watch=watch, modes=have, scan_state=_scan_state())
    except Exception as e:  # noqa: BLE001
        return jsonify(scan=None, has=False, error=str(e)[:120], watch=[])


def _load_detail(code):
    try:
        with _db_lock, _conn() as c:
            row = c.execute(
                """SELECT r.run, r.detail, u.finished_at, u.started_at FROM rows r
                   JOIN runs u ON u.run = r.run
                   WHERE r.code=? AND u.finished=1
                   ORDER BY COALESCE(u.finished_at, u.started_at) DESC LIMIT 1""",
                (code,)).fetchone()
            if not row:
                row = c.execute(
                    """SELECT r.run, r.detail, u.finished_at, u.started_at FROM rows r
                       JOIN runs u ON u.run = r.run
                       WHERE r.code=? ORDER BY u.rowid DESC LIMIT 1""", (code,)).fetchone()
            if not row:
                return jsonify(ok=False, error="저장된 상세가 없어요")
        stamp = row["finished_at"] or row["started_at"]
        stock = get_detail(row["run"], code)
        if not stock and row["detail"]:
            raw = row["detail"]
            try:
                stock = json.loads(raw.decode() if isinstance(raw, bytes) else raw)
            except Exception:  # noqa: BLE001
                stock = None
        if not stock:
            return jsonify(ok=False, error="저장된 상세가 없어요")
        stock["cached"] = True
        stock["scan_label"] = _label(stamp)
        td = max([str((stock.get(k) or {}).get("today_day") or "") for k in TF_KEYS] or [""])
        stock["fresh"] = _is_fresh(stamp, td)
        return jsonify(ok=True, stock=stock)
    except Exception as e:  # noqa: BLE001
        return jsonify(ok=False, error=str(e)[:120])


def _is_fresh(finished_at, today_day):
    try:
        fin = dt.datetime.fromisoformat(str(finished_at))
        td = dt.date.fromisoformat(str(today_day)[:10])
        close = dt.datetime.combine(td, dt.time(15, 30), tzinfo=KST)
        return fin >= close
    except Exception:  # noqa: BLE001
        return False


@app.get("/api/universe")
def api_universe():
    mode = (request.args.get("mode") or "top200").strip()
    if mode not in MODES:
        mode = "top200"
    if mode in ("up3", "up3_top100"):
        try:
            if mode == "up3_top100":
                u = get_up3_top100(force=request.args.get("force") == "1")
            else:
                u = get_up3(force=request.args.get("force") == "1")
        except Exception as e:  # noqa: BLE001
            return jsonify(ok=False, mode=mode,
                           error=f"등락률 목록을 못 가져왔어요: {e}"[:160]), 200
        stocks = [{"code": s["code"], "name": s["name"], "market": s["market"],
                    "chg": s.get("chg"), "tv": s.get("tv")} for s in u["stocks"]]
        return jsonify(ok=True, mode=mode, stocks=stocks, count=len(stocks),
                        cached=bool(u.get("cached")), stale=bool(u.get("stale")),
                        source=u.get("source"), top_n=u.get("top_n"),
                        date=u.get("date") or _trade_date_iso(),
                        fetched_at=_label(dt.datetime.fromtimestamp(u["ts"], KST).isoformat()))
    try:
        u = get_universe(force=request.args.get("force") == "1")
    except Exception as e:  # noqa: BLE001
        return jsonify(ok=False, mode=mode, error=f"종목 목록을 못 가져왔어요: {e}"[:160]), 200
    stocks = [{"code": s["code"], "name": s["name"], "market": s["market"]}
              for s in u["stocks"]]
    return jsonify(ok=True, mode=mode, stocks=stocks, count=len(stocks),
                   cached=bool(u.get("cached")), dropped=u.get("dropped"),
                   fetched_at=_label(dt.datetime.fromtimestamp(u["ts"], KST).isoformat()))


# ------------------------------------------------------------ 백그라운드 스캔 API
@app.post("/api/scan_bg")
def api_scan_bg():
    body = request.get_json(silent=True) or {}
    mode = str(body.get("mode") or "up3").strip()
    out = start_scan(mode)
    return jsonify(out), (200 if out.get("ok") else 409)


@app.get("/api/scan_status")
def api_scan_status():
    return jsonify(ok=True, scan=_scan_state())


@app.post("/api/scan_stop")
def api_scan_stop():
    with _scan_lock:
        if not _scan["running"]:
            return jsonify(ok=True, scan=_scan_state(), note="실행 중인 스캔 없음")
        _scan["stop"] = True
    return jsonify(ok=True, scan=_scan_state())


# 예전 방식(앱이 직접 배치를 돌리는) 호환 라우트 — 미니앱·구버전 화면용
@app.post("/api/scan_start")
def api_scan_start():
    body = request.get_json(silent=True) or {}
    total = int(body.get("total") or 0)
    mode = str(body.get("mode") or "top200").strip()
    if mode not in MODES:
        mode = "top200"
    run = dt.datetime.now(KST).strftime("%Y%m%d%H%M%S") + f"-{int(time.time()*1000) % 1000:03d}"
    with _db_lock, _conn() as c:
        c.execute("INSERT INTO runs(run,started_at,total,scanned,finished,mode) "
                  "VALUES(?,?,?,0,0,?)", (run, _now_iso(), total, mode))
    return jsonify(ok=True, run=run, mode=mode)


@app.post("/api/scan_batch")
def api_scan_batch():
    body = request.get_json(silent=True) or {}
    run = str(body.get("run") or "")
    items = body.get("stocks") or []
    if not run or not isinstance(items, list) or not items:
        return jsonify(ok=False, error="bad request"), 400
    if len(items) > 14:
        items = items[:14]
    deadline = time.time() + BATCH_DEADLINE_S
    results = []
    workers = max(1, min(len(items), int(body.get("workers") or 3), 3))
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(_run_one, str(it.get("code")), str(it.get("name") or it.get("code")),
                          str(it.get("market") or "KOSPI"), deadline): it for it in items}
        for fu in as_completed(futs):
            try:
                results.append(fu.result())
            except Exception as e:  # noqa: BLE001
                it = futs[fu]
                results.append({"code": it.get("code"), "name": it.get("name"),
                                "market": it.get("market"), "hits": [],
                                "tf120": 0, "tf60": 0, "err": type(e).__name__})
    try:
        with _db_lock, _conn() as c:
            for r in results:
                if r.get("pending"):
                    continue
                detail = r.pop("_detail", None)
                _store_row(c, run, r, detail)
                r.pop("ms", None)
            done = c.execute("SELECT COUNT(*) n FROM rows WHERE run=?",
                             (run,)).fetchone()["n"]
            c.execute("UPDATE runs SET scanned=? WHERE run=?", (done, run))
    except Exception:  # noqa: BLE001
        for r in results:
            r.pop("_detail", None)
    return jsonify(ok=True, results=results)


def _run_one(code, name, market, deadline, with_detail=True):
    t0 = time.time()
    left = deadline - time.time()
    if left < MIN_LEFT_S:
        return {"code": code, "name": name, "market": market, "pending": True}
    timeout = max(1.2, min(5.0, left * 0.6))
    try:
        res = engine.scan_stock(code, market, timeout=timeout, deadline=deadline,
                                chart_points=CHART_BARS if with_detail else 0,
                                chart_if_hits=False)
    except TimeoutError:
        return {"code": code, "name": name, "market": market, "pending": True}
    out = _row_from_result(res, name, market, code)
    out["ms"] = int((time.time() - t0) * 1000)
    if with_detail and out["hits"]:
        out["_detail"] = _detail_payload(res, code, name, market)
    return out


@app.post("/api/scan_finish")
def api_scan_finish():
    body = request.get_json(silent=True) or {}
    run = str(body.get("run") or "")
    with _db_lock, _conn() as c:
        c.execute("UPDATE runs SET finished=1, finished_at=? WHERE run=?",
                  (_now_iso(), run))
        row = c.execute("SELECT COUNT(*) n FROM rows WHERE run=? AND tfs IS NOT NULL AND tfs<>''",
                        (run,)).fetchone()
        keep = _prune_runs(c)
    cleanup_details(keep)
    return jsonify(ok=True, hits=row["n"] if row else 0)


# ------------------------------------------------------------ 결과 목록 리셋
RESET_TF_KEYS = [lab for _k, lab, _h, _l in engine.TF_SPECS]
DETAIL_TF_KEY = {lab: k for k, lab, _h, _l in engine.TF_SPECS}   # '15_10' → 'tf_15_10'


def _prune_detail_tfs(run, code, tfs):
    """종목 상세(차트)에서도 리셋한 탭 블록을 뺀다 — 목록과 상세가 어긋나지 않게."""
    try:
        detail = get_detail(run, code)
        if not detail:
            return
        for lab in tfs:
            detail.pop(DETAIL_TF_KEY.get(lab, ""), None)
        put_detail(run, code, detail)
    except Exception:  # noqa: BLE001
        pass


def _reset_tfs(body):
    """요청에서 분봉 탭 키 목록을 꺼낸다 — `"15_10"`·`["15_10","60_30"]`·`"15↔10"` 모두."""
    raw = body.get("tf")
    if raw is None:
        raw = body.get("tfs")
    if isinstance(raw, str):
        raw = [x for x in raw.replace(" ", "").split(",") if x]
    if not isinstance(raw, (list, tuple)):
        return []
    want = {str(x).strip() for x in raw if str(x).strip()}
    want |= {x.replace("↔", "_") for x in list(want)}
    return [k for k in RESET_TF_KEYS if k in want]


@app.post("/api/scan_reset")
def api_scan_reset():
    """📡 포착 레이더 목록 비우기.

    {"scope":"all"}                  → 모든 스캔 기록(rows·runs·상세 캐시)을 비운다
    {"scope":"tab","tf":["15_10"]} → 그 스캔의 각 종목에서 그 탭 쌍만 빼고,
                                        남은 쌍이 없는 종목은 목록에서도 빠진다
    화면을 새로고침해도 비운 상태가 유지된다.
    """
    body = request.get_json(silent=True) or {}
    scope = str(body.get("scope") or "all").strip().lower()
    if _scan.get("running"):
        return jsonify(ok=False, error="스캔이 돌고 있는 중에는 목록을 비울 수 없어요. 끝난 뒤 다시 눌러 주세요."), 409
    if scope == "all":
        try:
            with _db_lock, _conn() as c:
                removed = c.execute("SELECT COUNT(*) n FROM rows").fetchone()["n"]
                runs = c.execute("SELECT COUNT(*) n FROM runs").fetchone()["n"]
                c.execute("DELETE FROM rows")
                c.execute("DELETE FROM runs")
        except Exception as e:  # noqa: BLE001
            return jsonify(ok=False, error=f"목록을 비우지 못했어요: {e}"[:160]), 500
        cleanup_details([])               # 종목별 상세 캐시도 전부 지운다
        return jsonify(ok=True, scope="all", removed=removed, runs=runs, remaining=0)
    if scope != "tab":
        return jsonify(ok=False, error="scope 는 all 또는 tab 이어야 합니다"), 400
    tfs = _reset_tfs(body)
    if not tfs:
        return jsonify(ok=False, error="리셋할 분봉 탭을 먼저 골라 주세요"), 400
    mode = str(body.get("mode") or "").strip()
    mode = mode if mode in MODES else ""
    try:
        with _db_lock, _conn() as c:
            run = str(body.get("run") or "").strip()
            if run:
                if not c.execute("SELECT 1 FROM runs WHERE run=?", (run,)).fetchone():
                    return jsonify(ok=False, error="그 스캔 기록이 없어요"), 404
            else:
                picked, _partial = _pick_run(c, mode)
                if not picked:
                    return jsonify(ok=False, error="비울 스캔 기록이 없어요"), 404
                run = picked["run"]
            rows = c.execute("SELECT code,hits FROM rows WHERE run=?", (run,)).fetchall()
            dropped = changed = 0
            for r in rows:
                try:
                    hl = json.loads(r["hits"] or "[]")
                except Exception:  # noqa: BLE001
                    continue
                if not isinstance(hl, list):
                    continue
                keep = [h for h in hl if str((h or {}).get("tf") or "") not in tfs]
                if len(keep) == len(hl):
                    continue
                changed += 1
                if not keep:
                    # 남은 쌍이 없으면 목록에서 뺀다 — tfs 를 비워 두면 /api/load 가 안 보여 준다
                    c.execute("UPDATE rows SET hits='[]', tfs='', tf120=0, tf60=0, detail=NULL "
                              "WHERE run=? AND code=?", (run, r["code"]))
                    try:
                        os.remove(_detail_path(run, r["code"]))
                    except OSError:
                        pass
                    dropped += 1
                    continue
                labels = {str((h or {}).get("tf") or "") for h in keep}
                left = [k for k in RESET_TF_KEYS if k in labels]
                c.execute("UPDATE rows SET hits=?, tfs=?, tf120=?, tf60=? WHERE run=? AND code=?",
                          (json.dumps(keep, ensure_ascii=False), ",".join(left),
                           1 if "120_60" in left else 0, 1 if "60_30" in left else 0,
                           run, r["code"]))
                _prune_detail_tfs(run, r["code"], tfs)
            n = c.execute("SELECT COUNT(*) n FROM rows WHERE run=? AND tfs IS NOT NULL AND tfs<>''",
                          (run,)).fetchone()["n"]
    except Exception as e:  # noqa: BLE001
        return jsonify(ok=False, error=f"목록을 비우지 못했어요: {e}"[:160]), 500
    return jsonify(ok=True, scope="tab", run=run, tfs=tfs,
                   changed=changed, dropped=dropped, remaining=n)


@app.post("/api/scan_one")
def api_scan_one():
    body = request.get_json(silent=True) or {}
    q = str(body.get("q") or request.args.get("q") or "").strip()
    if not q:
        return jsonify(ok=False, error="종목명이나 코드를 입력해 주세요."), 400
    try:
        stock = resolve_stock(q)
    except Exception as e:  # noqa: BLE001
        return jsonify(ok=False, error=f"종목 조회 실패: {e}"[:160]), 200
    if not stock:
        return jsonify(ok=False,
                       error=f"'{q}' 종목을 찾지 못했어요. 종목명이나 6자리 코드로 다시 시도해 주세요."), 200
    try:
        res = engine.scan_stock(stock["code"], stock["market"], timeout=4.5,
                                chart_points=CHART_BARS, deadline=time.time() + 8.5)
    except Exception as e:  # noqa: BLE001
        return jsonify(ok=False, error=f"시세 조회 실패: {e}"[:160]), 200
    if not any(res.get(k) for k in TF_KEYS):
        return jsonify(ok=False, error="분봉 데이터를 받지 못했어요. 잠시 뒤 다시 시도해 주세요."), 200
    _remember_name(stock["name"], stock["code"], stock["market"])
    live = _detail_payload(res, stock["code"], stock["name"], stock["market"])
    live["live"] = True
    # 🛡️ 관리·환기·정지·정리매매 — 수동 검사는 막지 않고 화면에 경고로만 보여 준다
    #    (스캔·자동매매 진입에서는 get_universe / trader 가 이미 원천 제외한다)
    try:
        st = kiwoom.stock_status((stock_map() or {}).get(stock["code"]))
    except Exception:  # noqa: BLE001
        st = {}
    if st.get("blocked"):
        live["flags"] = st.get("label")
        live["blocked"] = True
    return jsonify(ok=True, stock=live)


# ------------------------------------------------------- 📈 분봉 차트 API
@app.get("/api/chart")
@app.post("/api/chart")
def api_chart():
    """📈 종목 하나의 분봉 차트 — 캔들 + 8가중 이평 14선 + EMA(5·20·60).

    입력  code(6자리) 또는 q(종목명) · tf(1·3·5·10·15·30·60·120, 기본 5)
          · limit(30~900봉, 기본 180) · fresh=1 이면 20초 캐시를 건너뛴다
          · pair("5_3" 등)·ratio(1.6667 등) — **짝 2단 아래 패널용**. 기본 11~555 대신
            위 봉 기간에 짝이 되는 하위 봉 기간(18.33 … 925)의 이평을 계산해 준다.
    tf=120 은 60분봉을 2시간 격자로 묶어 만든다(엔진 aggregate_grid — 스캔의 120↔60 짝과 같은 봉).
    화면: 포착 카드·보유 종목을 누르거나 검색으로 상세를 열면 이 차트가 함께 뜬다.
    """
    body = request.get_json(silent=True) or {}

    def arg(name):
        v = body.get(name)
        if v is None or v == "":
            v = request.args.get(name)
        return "" if v is None else str(v).strip()

    q = arg("code") or arg("q")
    if not q:
        return jsonify(ok=False, error="종목 코드나 이름을 먼저 넣어 주세요."), 400
    tf = engine.chart_tf(arg("tf") or engine.CHART_DEFAULT_TF)
    limit = engine.chart_limit(arg("limit") or engine.CHART_LIMIT_DEFAULT)
    fresh = arg("fresh") in ("1", "true", "yes", "on")
    pair = arg("pair")           # "5_3" — 아래 패널 이평을 위 봉의 짝배수 기간으로
    ratio = arg("ratio")         # "1.6667" — 짝 이름 없이 배수만 올 때
    market = arg("market").upper()
    code, name = "", ""
    if len(q) == 6 and q.isdigit():
        code, name = q, ""
        try:
            info = (stock_map() or {}).get(code) or {}
            name = str(info.get("name") or "")
            market = market or str(info.get("market") or "").upper()
        except Exception:  # noqa: BLE001
            info = {}
        if not name and os.path.exists(NAME_PATH):
            try:
                with open(NAME_PATH, encoding="utf-8") as f:
                    for nm, v in (json.load(f) or {}).items():
                        if (v or {}).get("code") == code:
                            name = nm
                            market = market or str(v.get("market") or "").upper()
                            break
            except Exception:  # noqa: BLE001
                pass
    else:
        try:
            st = resolve_stock(q)
        except Exception as e:  # noqa: BLE001
            return jsonify(ok=False, error=f"종목 조회 실패: {e}"[:160]), 200
        if not st or not st.get("code"):
            return jsonify(ok=False, error=f"'{q}' 종목을 찾지 못했어요."), 200
        code, name = st["code"], st.get("name") or st["code"]
        market = market or str(st.get("market") or "").upper()
    market = market if market in ("KOSPI", "KOSDAQ") else "KOSPI"
    try:
        out = engine.chart_payload(code, market, tf=tf, limit=limit, fresh=fresh,
                                   deadline=time.time() + 16.0, pair=pair, ratio=ratio)
    except Exception as e:  # noqa: BLE001
        app.logger.warning("chart %s(%s분) 실패: %s", code, tf, e)
        return jsonify(ok=False, code=code, name=name,
                       error=f"{tf}분봉을 받지 못했어요: {e}"[:180]), 200
    out.update(ok=True, name=name or code)
    # 🆕 ▲ 매수 · ▼ 청산 마커 — 자동매매 보유/체결 기록이 있으면 함께 보낸다
    try:
        out["trades"] = trader.trades_for(code)
    except Exception as e:  # noqa: BLE001
        app.logger.warning("chart trades %s 실패: %s", code, e)
        out["trades"] = []
    return jsonify(out)


# ------------------------------------------------------------ 관심종목 API
def _resolve_watch_target(code, name, market):
    code = (code or "").strip()
    name = (name or "").strip()
    market = (market or "").strip().upper()
    if len(code) == 6 and code.isdigit():
        if market not in ("KOSPI", "KOSDAQ"):
            info = None
            try:
                info = _naver_lookup(code)
            except Exception:  # noqa: BLE001
                info = None
            market = ((info or {}).get("market") if (info or {}).get("code") == code else "") \
                or _probe_market(code) or "KOSPI"
        return {"code": code, "name": name or code, "market": market}
    return resolve_stock(name or code)


@app.post("/api/watch_add")
def api_watch_add():
    body = request.get_json(silent=True) or {}
    try:
        st = _resolve_watch_target(str(body.get("code") or ""),
                                   str(body.get("name") or ""),
                                   str(body.get("market") or ""))
    except Exception as e:  # noqa: BLE001
        return jsonify(ok=False, error=f"종목 확인 실패: {e}"[:160]), 200
    if not st or not st.get("code"):
        return jsonify(ok=False, error="종목을 찾지 못했어요."), 200
    code, market = st["code"], st["market"]
    name = str(body.get("name") or st.get("name") or code).strip()
    note = str(body.get("note") or "")[:160]
    now = dt.datetime.now(KST)
    today = now.date().isoformat()
    added_date = engine.effective_trade_date(now, calendar=_calendar(),
                                             trading_days=engine.recent_trading_days())
    try:
        q = engine.watch_quote(code, market, timeout=4.5, deadline=time.time() + 8.0)
    except Exception as e:  # noqa: BLE001
        return jsonify(ok=False, error=f"시세를 받지 못했어요: {e}"[:160]), 200
    high_from = max(added_date, today)
    stats = engine.watch_stats(q["daily"], q["intraday"], added_date,
                               high_from=high_from, base_price=_now_price(q))
    if not stats.get("added_price"):
        return jsonify(ok=False, error="기준가(종가)를 찾지 못했어요. 잠시 뒤 다시 시도해 주세요."), 200
    ts = _now_iso()
    with _db_lock, _conn() as c:
        c.execute(
            """INSERT OR REPLACE INTO watchlist
               (code,name,market,added_date,added_at,added_price,high_from,note,
                current_price,max_high_since,return_pct,max_return_pct,source,updated_at)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (code, name, market, added_date, ts, stats["added_price"], high_from, note,
             stats["current_price"], stats["max_high_since"], stats["return_pct"],
             stats["max_return_pct"], q.get("source"), ts))
        rows = _watch_rows(c)
    _remember_name(name, code, market)
    return jsonify(ok=True, added=code, added_date=added_date,
                   item=_watch_out(next((r for r in rows if r["code"] == code), {})),
                   watch=[_watch_out(r) for r in rows])


@app.post("/api/watch_remove")
def api_watch_remove():
    body = request.get_json(silent=True) or {}
    code = str(body.get("code") or "").strip()
    if not code:
        return jsonify(ok=False, error="code 필요"), 400
    with _db_lock, _conn() as c:
        c.execute("DELETE FROM watchlist WHERE code=?", (code,))
        rows = _watch_rows(c)
    return jsonify(ok=True, removed=code, watch=[_watch_out(r) for r in rows])


def _refresh_one(row, deadline):
    code, market = row["code"], row["market"]
    try:
        q = engine.watch_quote(code, market, timeout=4.0, deadline=deadline)
        stats = engine.watch_stats(q["daily"], q["intraday"], row["added_date"],
                                   high_from=row.get("high_from") or row["added_date"],
                                   base_price=row.get("added_price"))
    except Exception as e:  # noqa: BLE001
        return {"code": code, "error": str(e)[:80]}
    if not stats.get("current_price"):
        return {"code": code, "error": "no quote"}
    mh = stats["max_high_since"]
    old = row.get("max_high_since")
    if old and mh and old > mh:
        mh = old
    base = row.get("added_price") or stats["added_price"]
    out = {
        "code": code,
        "current_price": stats["current_price"],
        "max_high_since": mh,
        "return_pct": round((stats["current_price"] / base - 1) * 100, 2) if base else None,
        "max_return_pct": round((mh / base - 1) * 100, 2) if (base and mh) else None,
        "source": q.get("source"),
        "updated_at": _now_iso(),
    }
    with _db_lock, _conn() as c:
        c.execute("""UPDATE watchlist SET current_price=?, max_high_since=?, return_pct=?,
                     max_return_pct=?, source=?, updated_at=? WHERE code=?""",
                  (out["current_price"], out["max_high_since"], out["return_pct"],
                   out["max_return_pct"], out["source"], out["updated_at"], code))
    return out


@app.post("/api/watch_refresh")
def api_watch_refresh():
    rows = _watch_rows()
    if not rows:
        return jsonify(ok=True, watch=[], updated=0)
    deadline = time.time() + 8.0
    out = []
    with ThreadPoolExecutor(max_workers=min(4, max(1, len(rows)))) as ex:
        futs = {ex.submit(_refresh_one, r, deadline): r for r in rows}
        for fu in as_completed(futs):
            try:
                out.append(fu.result())
            except Exception as e:  # noqa: BLE001
                out.append({"code": futs[fu]["code"], "error": type(e).__name__})
    rows = _watch_rows()
    errs = [x for x in out if x.get("error")]
    return jsonify(ok=True, watch=[_watch_out(r) for r in rows],
                   updated=len(out) - len(errs),
                   errors=[{"code": x["code"], "error": x["error"]} for x in errs][:8])


# ------------------------------------------------------------ 백테스트 API
@app.get("/api/days")
def api_days():
    n = request.args.get("n") or 14
    try:
        n = max(3, min(40, int(n)))
    except (TypeError, ValueError):
        n = 14
    try:
        days = backtest.recent_days(n, force=request.args.get("force") == "1")
    except Exception as e:  # noqa: BLE001
        return jsonify(ok=False, error=str(e)[:120], days=[])
    out = []
    for d in days:
        try:
            wd = "월화수목금토일"[dt.date.fromisoformat(d).weekday()]
        except Exception:  # noqa: BLE001
            wd = ""
        out.append({"date": d, "wd": wd, "label": f"{d[5:7]}/{d[8:10]}"})
    return jsonify(ok=True, days=out)


@app.post("/api/backtest_bg")
def api_backtest_bg():
    body = request.get_json(silent=True) or {}
    date_iso = str(body.get("date") or "").strip()
    mode = str(body.get("mode") or "up3").strip()
    try:
        limit = int(body.get("limit") or 0)
    except (TypeError, ValueError):
        limit = 0
    out, code = start_backtest(date_iso, mode, limit)
    return jsonify(out), code


@app.get("/api/backtest_status")
def api_backtest_status():
    return jsonify(ok=True, bt=_bt_state())


@app.post("/api/backtest_stop")
def api_backtest_stop():
    with _bt_lock:
        if not _bt["running"]:
            return jsonify(ok=True, bt=_bt_state(), note="실행 중인 백테스트 없음")
        _bt["stop"] = True
    return jsonify(ok=True, bt=_bt_state())


@app.get("/api/backtest_result")
def api_backtest_result():
    mode = (request.args.get("mode") or "").strip()
    date_iso = (request.args.get("date") or "").strip()[:10]
    path = _bt_path(date_iso, mode) if (mode and date_iso) else ""
    if not path or not os.path.exists(path):
        files = []
        try:
            files = [os.path.join(BT_DIR, f) for f in os.listdir(BT_DIR) if f.endswith(".json")]
        except Exception:  # noqa: BLE001
            files = []
        if not files:
            return jsonify(ok=False, error="저장된 백테스트 결과가 없습니다")
        path = max(files, key=lambda p: os.path.getmtime(p))
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        data["saved_at"] = dt.datetime.fromtimestamp(
            os.path.getmtime(path), KST).isoformat(timespec="seconds")
        return jsonify(ok=True, result=data)
    except Exception as e:  # noqa: BLE001
        return jsonify(ok=False, error=str(e)[:120])


@app.get("/api/backtest_list")
def api_backtest_list():
    out = []
    try:
        for f in sorted(os.listdir(BT_DIR)):
            if not f.endswith(".json"):
                continue
            p = os.path.join(BT_DIR, f)
            try:
                with open(p, encoding="utf-8") as fh:
                    d = json.load(fh)
            except Exception:  # noqa: BLE001
                continue
            out.append({"file": f, "date": d.get("date"), "mode": d.get("mode"),
                        "caught": d.get("caught_total"),
                        "avg_ret": (d.get("overall") or {}).get("avg_ret"),
                        "best": d.get("best"),
                        "saved_at": dt.datetime.fromtimestamp(
                            os.path.getmtime(p), KST).isoformat(timespec="seconds")})
    except Exception:  # noqa: BLE001
        pass
    out.sort(key=lambda x: x.get("saved_at") or "", reverse=True)
    return jsonify(ok=True, results=out[:20])


# ================================================================= ⚡ 초단타 세션별 시뮬
# 키움 통합차트(08:00~20:00)만으로 프리장·정규장·애프터장을 **하루 하나로** 돌린다.
# 결과 JSON 은 `summary`(하루 통합) 가 맨 앞, `sessions`(pre/reg/after) 는 보조.
_ubt = {
    "running": False, "phase": "", "done": 0, "total": 0, "caught": 0, "loose": 0,
    "dates": [], "date_range": {"min": None, "max": None},
    "started": 0, "finished": 0, "elapsed_s": 0, "eta_s": 0,
    "error": "", "stop": False, "result": None, "summary": None,
}
_ubt_lock = threading.Lock()


def _ubt_state():
    with _ubt_lock:
        st = dict(_ubt)
    st.pop("stop", None)
    return st


def _ubt_report(**kw):
    with _ubt_lock:
        for k in ("phase", "done", "total", "caught", "loose", "eta_s"):
            if k in kw and kw[k] is not None:
                _ubt[k] = kw[k]
        if kw.get("dates"):
            _ubt["dates"] = list(kw["dates"])
        if kw.get("date_range"):
            _ubt["date_range"] = dict(kw["date_range"])


def _ubt_worker(dates, days, limit, pages):
    tr_on, th_on = _c12_plus_switches()
    try:
        res = ultra_bt.run(dates=dates or None, days=days, limit=limit, pages=pages,
                           report=_ubt_report,
                           should_stop=lambda: _ubt.get("stop", False),
                           lower_long5_filter=_long5_switch(),
                           use_team_rev=tr_on, use_team_h_rev=th_on)
        with _ubt_lock:
            _ubt["elapsed_s"] = int(time.time() - _ubt["started"])
            if res.get("date_range_1m"):
                _ubt["date_range"] = dict(res["date_range_1m"])
        if not res.get("ok"):
            with _ubt_lock:
                _ubt["error"] = res.get("error") or "초단타 시뮬 실패"
        else:
            with _ubt_lock:
                _ubt["result"] = res.get("saved") or ultra_bt.latest_path()
                sm = res.get("summary") or {}
                _ubt["summary"] = {"n": sm.get("n"), "r_2000": sm.get("r_2000"),
                                   "r_2000_s3": sm.get("r_2000_s3"),
                                   "loose_n": (res.get("loose") or {}).get("summary", {}).get("n")}
    except Exception as e:  # noqa: BLE001
        with _ubt_lock:
            _ubt["error"] = f"{type(e).__name__}: {e}"[:200]
        app.logger.warning("ultra_bt 실패: %s", traceback.format_exc()[:800])
    finally:
        with _ubt_lock:
            _ubt["running"] = False
            _ubt["finished"] = time.time()


@app.post("/api/ultra_bt_bg")
def api_ultra_bt_bg():
    body = request.get_json(silent=True) or {}
    dates = body.get("dates") or []
    if isinstance(dates, str):
        dates = [x.strip() for x in dates.split(",") if x.strip()]
    try:
        dates = [dt.date.fromisoformat(str(d)[:10]).isoformat() for d in dates]
        days = int(body.get("days") or 5)
        limit = int(body.get("limit") or 100)
        pages = int(body.get("pages") or 0)
    except (TypeError, ValueError):
        return jsonify(ok=False, error="dates/days/limit 형식이 올바르지 않습니다"), 400
    with _ubt_lock:
        if _ubt["running"]:
            return jsonify(ok=False, error="이미 초단타 시뮬이 실행 중입니다",
                           ubt=_ubt_state()), 409
        _ubt.update({"running": True, "phase": "준비", "done": 0, "total": 0,
                    "caught": 0, "loose": 0, "dates": dates, "eta_s": 0,
                    "date_range": {"min": None, "max": None}, "started": time.time(),
                    "finished": 0, "elapsed_s": 0, "error": "", "stop": False,
                    "result": None, "summary": None})
    th = threading.Thread(target=_ubt_worker, args=(dates, days, limit, pages),
                          daemon=True, name="ultra-bt")
    th.start()
    return jsonify(ok=True, dates=dates or None, days=None if dates else days,
                   limit=limit, pages=pages or None)


@app.get("/api/ultra_bt_status")
def api_ultra_bt_status():
    return jsonify(ok=True, ubt=_ubt_state())


@app.post("/api/ultra_bt_stop")
def api_ultra_bt_stop():
    with _ubt_lock:
        if not _ubt["running"]:
            return jsonify(ok=True, ubt=_ubt_state(), note="실행 중인 초단타 시뮬 없음")
        _ubt["stop"] = True
    return jsonify(ok=True, ubt=_ubt_state())


@app.get("/api/ultra_bt_result")
def api_ultra_bt_result():
    data = ultra_bt.load_latest()
    if not data:
        return jsonify(ok=False, error="저장된 초단타 시뮬 결과가 없습니다")
    p = ultra_bt.latest_path()
    if p and os.path.exists(p):
        data["saved_at"] = dt.datetime.fromtimestamp(
            os.path.getmtime(p), KST).isoformat(timespec="seconds")
    return jsonify(ok=True, result=data)


# ================================================================= 🤖 자동매매
def trader_candidates():
    """🤖 자동매매 매수 후보 — 실시간 감시 슬롯(`pool_size` 200)을 채우는 목록.

    2026-12-14 **C1(200위 전체 감시)**: 거래대금 상위 순수 일반주 200개를 모두 실시간
    감시에 올린다(키움 WebSocket 그룹 100 × 2). 기본 `pool_mode="market"` 이면
    **코스피 상위 100 + 코스닥 상위 100** 을 골라, 코스피 대형주에 밀려 100위 밖으로
    나가 있던 코스닥 종목도 감시망에 남는다. `pool_mode="top"` 이면 두 시장을 합진
    거래대금 순서대로 자른다. 슬롯을 100으로 줄이면(`pool_size=100`) 예전 방안 C와 같다.

    두 방식 모두 `trader.cool_first()` 로 당일 등락 `+3% 미만`(`engine.ULTRA_MAX_CHG`)을
    거래대금 순으로 앞에 세운다 — 이미 오른 종목보다 누린 종목을 먼저 본다.
    """
    u = get_universe()
    rows = [dict(s) for s in (u.get("stocks") or [])
            if str(s.get("tradable") or "tradable") in ("", "tradable")]
    # 📅 매매 복기 — 거래대금 순위(1~200)를 후보에 붙여 둔다(조건 점수판의 "순위" 축)
    def _tv(s):
        try:
            return float(s.get("tv") or 0)
        except (TypeError, ValueError):
            return 0.0
    for i, r in enumerate(sorted(rows, key=lambda s: -_tv(s))[:UNIVERSE_N]):
        r["rank"] = i + 1
    return trader.pick_pool(rows)


def _trader_busy():
    """스캔·백테스트가 돌고 있으면 자동매매는 양보한다(키움 호출 한도 나눠쓰기 방지)."""
    return bool(_scan.get("running") or _bt.get("running"))


trader.setup(client_factory=kiwoom_client, candidates_fn=trader_candidates,
             busy_fn=_trader_busy)


# ================================================================ 📅 매매 복기
#  매수·청산 조건 스냅샷은 `trade_journal` 이 월별 JSON(`data/trade_journal/YYYY-MM.json`)으로
#  남긴다. 여기서는 종목 메타(섹터=업종명)를 붙이는 훅과 조회 API 만 맡는다.
_JOURNAL_META = {"ts": 0.0, "map": {}}


def _journal_meta(code):
    """종목 코드 → {name, market, sector} — 종목정보 파일을 10분에 한 번만 읽는다.

    매수 체결 경로에서 불리므로 키움을 새로 부르지 않는다(디스크 캐시만).
    """
    now = time.time()
    if (now - float(_JOURNAL_META.get("ts") or 0) > 600) or not _JOURNAL_META.get("map"):
        try:
            _JOURNAL_META["map"] = _read_json(STOCKMAP_PATH).get("stocks") or {}
            _JOURNAL_META["ts"] = now
        except Exception:                        # noqa: BLE001 — 메타가 없어도 기록은 된다
            pass
    info = (_JOURNAL_META.get("map") or {}).get(str(code)) or {}
    return {"name": info.get("name") or "", "market": info.get("market") or "",
            "sector": info.get("up") or ""}


journal.set_meta_fn(_journal_meta)


# ------------------------------------------------------- 📒 실전 로그 CSV 다운로드
def _csv_response(text, filename):
    return Response(text, mimetype="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"',
                             "Cache-Control": "no-store"})


@app.get("/api/live_log.csv")
def api_live_log_csv():
    """[3번 전략]·[종가베팅] 체결 원장(고정 컬럼) — 엑셀에서 바로 열린다."""
    try:
        return _csv_response(live_log.csv_text(live_log.LIVE_NAME), "live_trade_log.csv")
    except Exception as e:  # noqa: BLE001
        app.logger.warning("live_log csv 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200]), 500


@app.get("/api/closing_shadow.csv")
def api_closing_shadow_csv():
    """🌙 종가베팅 탈락 후보 그림자(주문 0) — 15:30 종가·익일 09:00 시가가 뒤에서 채워진다."""
    try:
        return _csv_response(live_log.csv_text(live_log.SHADOW_NAME),
                             "closing_shadow_log.csv")
    except Exception as e:  # noqa: BLE001
        app.logger.warning("shadow csv 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200]), 500


@app.get("/api/closing_shadow_log.csv")
def api_closing_shadow_log_csv():
    """🌙 종가베팅 그림자 로그 CSV — 읽기 전용 공유 키 허용 경로(파일 이름과 주소를 맞춘다)."""
    try:
        return _csv_response(live_log.csv_text(live_log.SHADOW_NAME),
                             "closing_shadow_log.csv")
    except Exception as e:  # noqa: BLE001
        app.logger.warning("closing_shadow_log csv 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200]), 500


# ------------------------------------------------------- 🧪 엔진 C · D (가상투자) — Lv.2 그림자
@app.get("/api/shadow_lv2_log.csv")
def api_shadow_lv2_log_csv():
    """🧪 엔진 C (가상) 가상 체결 원장 — `?engine=d` 면 엔진 D 원장. 실주문 0 · utf-8-sig."""
    try:
        eng = "d" if str(request.args.get("engine") or "c").strip().lower() == "d" else "c"
        fn = "shadow_lv2_d_log.csv" if eng == "d" else "shadow_lv2_log.csv"
        return _csv_response(shadow_lv2.csv_text(eng), fn)
    except Exception as e:  # noqa: BLE001
        app.logger.warning("shadow_lv2 csv 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200]), 500


@app.get("/api/shadow_lv2_d_log.csv")
def api_shadow_lv2_d_log_csv():
    """🧪 엔진 D (가상) 가상 체결 원장 — 79종목 제외 + RVI·MACD 필터 버전. 실주문 0 · utf-8-sig."""
    try:
        return _csv_response(shadow_lv2.csv_text("d"), "shadow_lv2_d_log.csv")
    except Exception as e:  # noqa: BLE001
        app.logger.warning("shadow_lv2 d csv 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200]), 500


@app.get("/api/shadow_lv2/status")
def api_shadow_lv2_status():
    """🧪 엔진 C·D (가상) 상태 — 최상위는 엔진 C 호환 + `engines: {c, d}` 두 엔진 동시 반환."""
    try:
        return jsonify(shadow_lv2.status())
    except Exception as e:  # noqa: BLE001
        app.logger.warning("shadow_lv2 status 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200]), 500


@app.get("/api/trader/status")
def api_trader_status():
    # 👁️ 읽기 전용 뷰어는 계좌 잔고(account=1)를 볼 수 없다 — 실제 잔고 조회(키움 kt00004)를 건너뛴다
    acct = (str(request.args.get("account") or "").lower() in ("1", "true", "yes")
            and not _is_ro_mode())
    try:
        return jsonify(trader.snapshot(include_account=acct))
    except Exception as e:  # noqa: BLE001
        app.logger.warning("trader status 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200]), 500


@app.get("/api/trader/config")
def api_trader_config_get():
    """⚙️ 자동매매 설정 읽기 — `settings`(짝별 금액·trail_*·skip_midday 포함) + `preset`."""
    try:
        s = trader.settings()
        return jsonify(ok=True, settings=s, preset=trader.preset_name(s),
                       presets=sorted(trader.PRESETS.keys()),
                       limits={"max_budget": trader.HARD_MAX_BUDGET,
                               "max_positions": trader.HARD_MAX_POSITIONS,
                               "max_order": trader.HARD_MAX_ORDER,   # ⚖️ 1.5배 포함
                               "min_budget": trader.MIN_BUDGET})
    except Exception as e:  # noqa: BLE001
        app.logger.warning("trader config 읽기 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200]), 500


@app.post("/api/trader/config")
def api_trader_config():
    """⚡ 구성 프리셋·설정 저장 — `{preset:"c12"|"default"}` 또는 `{settings:{...}}`.

    `{enabled:true}` 를 같이 주면 **저장한 그 설정으로 바로 매매를 켠다**(가상은 PIN 없이,
    실전은 기존 ON 과 같은 🔐 PIN 원칙). `trader/toggle` 과 같은 저장 경로를 쓴다.
    """
    body = request.get_json(silent=True) or {}
    pin = body.get("pin")
    try:
        preset = str(body.get("preset") or "").strip().lower()
        if preset:
            trader.apply_preset(preset, patch=(body.get("settings") if isinstance(body.get("settings"), dict) else None), pin=pin)
        elif isinstance(body.get("settings"), dict):
            trader.update_settings(body["settings"], pin=pin)
        if "enabled" in body:
            out = trader.set_enabled(bool(body["enabled"]),
                                     reason=str(body.get("reason") or "구성 프리셋 적용")[:80], pin=pin)
        else:
            out = trader.snapshot()
    except ValueError as e:
        return jsonify(ok=False, error=str(e)[:120]), 400
    except trader.PinError as e:
        return jsonify(ok=False, error=e.message,
                       pin_configured=trader.pin_configured()), e.status
    except Exception as e:  # noqa: BLE001
        app.logger.warning("trader config 저장 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200]), 500
    out = dict(out)
    out["preset"] = trader.preset_name()
    return jsonify(out)


@app.post("/api/trader/toggle")
def api_trader_toggle():
    """ON/OFF 스위치 · 가상/실전 모드 전환 · 안전 설정 저장 — 실전에 닿는 것은 `pin` 필요."""
    body = request.get_json(silent=True) or {}
    pin = body.get("pin")
    try:
        if isinstance(body.get("settings"), dict):
            trader.update_settings(body["settings"], pin=pin)
        if str(body.get("mode") or "") in ("paper", "live"):
            trader.set_mode(str(body["mode"]), pin=pin)
        if "pause_new_buys" in body:
            out = trader.set_pause(bool(body["pause_new_buys"]),
                                   reason=str(body.get("reason") or "")[:80], pin=pin)
        if "enabled" in body:
            out = trader.set_enabled(bool(body["enabled"]),
                                     reason=str(body.get("reason") or "")[:80], pin=pin)
        else:
            out = trader.snapshot()
    except trader.PinError as e:
        return jsonify(ok=False, error=e.message,
                       pin_configured=trader.pin_configured()), e.status
    return jsonify(out)


@app.post("/api/trader/set_pin")
def api_trader_set_pin():
    """🔐 실전 잠금 PIN 최초 설정 / 변경 — 솔트 + SHA-256 해시로만 저장.

    미설정: `{new_pin}` 만. 설정됨: `{old_pin, new_pin}`.
    """
    body = request.get_json(silent=True) or {}
    try:
        out = trader.set_pin(body.get("new_pin"), body.get("old_pin"))
    except trader.PinError as e:
        return jsonify(ok=False, error=e.message,
                       pin_configured=trader.pin_configured()), e.status
    snap = trader.snapshot()
    snap.update({"changed": bool(out.get("changed"))})
    return jsonify(snap)


@app.post("/api/trader/test_account")
def api_trader_test_account():
    """📡 키움 계좌 연결 테스트 — kt00004 조회만(주문 없음)."""
    try:
        return jsonify(trader.test_account())
    except Exception as e:  # noqa: BLE001
        app.logger.warning("계좌 테스트 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200])


@app.get("/api/trader/monitor_token")
def api_trader_monitor_token():
    """🔎 감시 API 토큰 보기 — **잠금(세션) 안에서만** 보인다. 주문·설정 변경 없음.

    앱 설정 화면의 「🔎 감시 API 토큰」 버튼이 이 값을 보여 준다.
    토큰은 읽기 전용 열쇠라 이것으로는 매매·계좌·설정을 건드릴 수 없다.
    """
    tok = monitor.token()
    if not tok:
        return jsonify(ok=False,
                       error="감시 토큰을 만들지 못했어요 — 데이터 폴더 쓰기 권한을 확인해 주세요"), 500
    return jsonify(ok=True, token=tok, header="X-Monitor-Key",
                   path=monitor.token_path(), endpoint="/api/monitor",
                   example='curl -s -H "X-Monitor-Key: <토큰>" http://<서버IP>/api/monitor')


# ================================================================= 🔐 읽기 전용 공유 키 관리
#  · 앱 로그인 세션(radar_sid) 안에서만 — 읽기 전용 키(rk_…)로는 게이트가 401.
#  · 원문 키는 발급 응답에서만 1회. 저장소(data/ro_keys.json, 0600)에는 솔트+해시만.
@app.get("/api/ro_keys")
def api_ro_keys_list():
    """등록된 읽기 전용 키 목록 — 해시·솔트·원문 제외."""
    try:
        return jsonify(ok=True, keys=monitor.list_ro_keys(),
                       allowed=list(monitor.RO_ALLOWED_GET), header=monitor.RO_HEADER)
    except Exception as e:  # noqa: BLE001
        app.logger.warning("ro_keys 목록 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200]), 500


@app.post("/api/ro_keys")
def api_ro_keys_issue():
    """새 읽기 전용 키 발급 `{"label": "꼼꼼이"}` → 원문(rk_…)은 이 응답에서 1회만."""
    body = request.get_json(silent=True) or {}
    label = body.get("label") if isinstance(body, dict) else ""
    try:
        out = monitor.issue_ro_key(label)
    except Exception as e:  # noqa: BLE001
        app.logger.warning("ro key 발급 실패: %s", e)
        return jsonify(ok=False, error=f"읽기 전용 키를 발급하지 못했어요: {str(e)[:120]}"), 500
    resp = jsonify(out)
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.post("/api/ro_keys/revoke")
def api_ro_keys_revoke():
    """키 하나만 폐기 `{"id": "k_…"}` → 다음 요청부터 즉시 401."""
    body = request.get_json(silent=True) or {}
    kid = str((body or {}).get("id") or "").strip() if isinstance(body, dict) else ""
    if not kid:
        return jsonify(ok=False, code="bad_request", error="폐기할 키 id를 넣어 주세요"), 400
    k = monitor.revoke_ro_key(kid)
    if k is None:
        return jsonify(ok=False, code="not_found", error="그런 읽기 전용 키가 없어요"), 404
    return jsonify(ok=True, key=k)


@app.get("/api/ro_access_log")
def api_ro_access_log():
    """최근 읽기 전용 키 접속 기록 — 최신순, 최대 100건(원문 키 없음)."""
    try:
        entries = monitor.read_ro_access_log(request.args.get("limit", monitor.RO_ACCESS_DEFAULT))
    except Exception as e:  # noqa: BLE001
        app.logger.warning("ro_access_log 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200]), 500
    return jsonify(ok=True, entries=entries, count=len(entries))


# ================================================================= 👁️ 읽기 전용 뷰어 로그인
#  잠금 화면에서 읽기 전용 키(rk_…)로 입장 → HttpOnly·SameSite=Lax 쿠키(radar_ro_sid).
#  · 쿠키 세션은 오직 읽기 전용 GET(화이트리스트)만 — 모든 POST/PUT/DELETE 와 관리 API 는 401.
#  · 키가 /api/ro_keys/revoke 로 폐기되면 그 키로 연 세션도 즉시 401(get_ro_session 이 매번 확인).
@app.post(RO_LOGIN_PATH)
def api_ro_login():
    body = request.get_json(silent=True) or {}
    raw = str((body or {}).get("key") or "").strip() if isinstance(body, dict) else ""
    rec = monitor.verify_ro_key(raw) if raw else None
    if not rec:
        monitor.log_ro_access(key_id="", label="", path=RO_LOGIN_PATH, method="POST",
                              status=401, ip=_client_ip())
        return jsonify(ok=False, code="ro_key_invalid",
                       error="읽기 전용 키가 맞지 않거나 폐기됐어요"), 401
    kid = str(rec.get("id") or "")
    label = str(rec.get("label") or "")
    remember = not (isinstance(body, dict) and body.get("remember") is False)
    ttl = monitor.RO_SESSION_TTL_S if remember else 12 * 3600
    sess = monitor.create_ro_session(kid, label, ua=_ua(), ttl_s=ttl)
    if not sess:
        monitor.log_ro_access(key_id=kid, label=label, path=RO_LOGIN_PATH, method="POST",
                              status=401, ip=_client_ip())
        return jsonify(ok=False, code="ro_key_invalid",
                       error="읽기 전용 키가 폐기됐어요"), 401
    monitor.touch_ro_key(kid)
    monitor.log_ro_access(key_id=kid, label=label, path=RO_LOGIN_PATH, method="POST",
                          status=200, ip=_client_ip())
    r = jsonify(ok=True, ro_mode=True, label=label, key_id=kid, expires_at=sess["expires_at"])
    r.headers["Cache-Control"] = "no-store"
    r.set_cookie(monitor.RO_SESSION_COOKIE, sess["token"],
                 max_age=(sess["ttl_s"] if remember else None),
                 httponly=True, samesite="Lax", secure=_is_https(), path="/")
    return r


@app.post(RO_LOGOUT_PATH)
def api_ro_logout():
    """👁️ 뷰어 세션 나가기 — 세션 기록 삭제 + 쿠키 제거."""
    raw = request.cookies.get(monitor.RO_SESSION_COOKIE) or ""
    sess = monitor.get_ro_session(raw) if raw else None
    monitor.drop_ro_session(raw)
    if sess:
        monitor.log_ro_access(key_id=sess["key_id"], label=sess.get("label") or "",
                              path=RO_LOGOUT_PATH, method="POST", status=200, ip=_client_ip())
    r = jsonify(ok=True)
    r.delete_cookie(monitor.RO_SESSION_COOKIE, path="/")
    return r


@app.post("/api/trader/flatten")
def api_trader_flatten():
    """🚨 긴급 전체 청산 + 즉시 OFF.

    `{keep_domino2: true}` 면 🔗 도미노 2개 이상 종목은 남기고 나머지만 청산한다(둘 다 PIN 불필요).
    `{keep_monitor: true}` 를 함께 주면 남은 종목의 손절·롤링 익절 감시를 계속 돌린다
    (enabled=True + 신규 매수만 정지).
    """
    body = request.get_json(silent=True) or {}
    keep = str(body.get("keep_domino2") or "").strip().lower() in ("1", "true", "yes", "on")
    monitor = str(body.get("keep_monitor") or "").strip().lower() in ("1", "true", "yes", "on")
    try:
        out = trader.flatten(reason=("🚨 긴급 청산 (도미노 2+ 제외)" if keep
                                     else "🚨 긴급 전체 청산"),
                             keep_domino2=keep, keep_monitor=(keep and monitor))
    except Exception as e:  # noqa: BLE001
        app.logger.warning("긴급 청산 실패: %s", e)
        return jsonify(ok=False, error=str(e)[:200])
    snap = trader.snapshot()
    snap.update({"sold": out.get("sold") or [], "left": out.get("left", 0),
                 "kept": out.get("kept") or [], "failed": out.get("failed") or [],
                 "keep_domino2": bool(keep), "keep_monitor": bool(keep and monitor),
                 "note": out.get("note") or snap.get("note")})
    return jsonify(snap)


@app.post("/api/trader/reset_paper")
def api_trader_reset_paper():
    """🧪 가상 계좌 초기화."""
    out = trader.reset_paper()
    if not out.get("ok"):
        return jsonify(out)
    snap = trader.snapshot()
    snap.update({"cleared": out.get("cleared", 0)})
    return jsonify(snap)


# ============================================================ 🔒 내 전략 규칙
#  상세 수식·규칙은 화면(index.html)에 두지 않고 서버(strategy.py)에만 둔다.
#  앱 입장 비밀번호(또는 실전 PIN)를 다시 확인한 뒤에만 본문을 내려 준다.
#  `RADAR_AUTH=off` 이고 PIN 도 없으면(테스트·복구) 바로 열린다.
@app.get("/api/strategy/status")
def api_strategy_status():
    """🔒 잠금 상태 — 화면이 어떤 열쇠를 물어볼지 정한다."""
    method = "password" if auth.enabled() else ("pin" if trader.pin_configured() else "open")
    return jsonify(ok=True, method=method, auth_enabled=auth.enabled(),
                   pin_configured=trader.pin_configured(),
                   updated=strategy.UPDATED, sections=len(strategy.SECTIONS))


@app.post("/api/strategy/unlock")
def api_strategy_unlock():
    """🔒 내 전략 규칙 — 입장 비밀번호(또는 실전 PIN) 확인 뒤 본문을 준다.

    body: `{password}` (잠금 켜짐) 또는 `{pin}` (잠금 꺼짐 + 실전 PIN 있음).
    잠금·PIN 이 모두 없으면 빈 body 로도 열린다(테스트·복구 환경).
    """
    body = request.get_json(silent=True) or {}
    password = str(body.get("password") or "")
    pin = str(body.get("pin") or "")
    try:
        if auth.enabled():
            if not password:
                return jsonify(ok=False, code="password_required",
                               error="입장 비밀번호를 넣어 주세요"), 403
            auth.check_password(password)
        elif trader.pin_configured():
            if not pin:
                return jsonify(ok=False, code="pin_required", pin_configured=True,
                               error="실전 잠금 PIN을 넣어 주세요"), 403
            trader.verify_pin(pin)
    except auth.AuthError as e:
        return _auth_json(e)
    except trader.PinError as e:
        return jsonify(ok=False, code="bad_pin", error=e.message,
                       pin_configured=trader.pin_configured()), e.status
    return jsonify(ok=True, unlocked=True, rules=strategy.payload())


# ================================================================= 👑 대장주
#  거래대금 상위에서 테마 대장·2·3등주를 가리고(관찰용), 매일 15:35 요약만 월별 JSON 에
#  남긴다(data/leaders/YYYY-MM.json). 매수 규칙(trader·engine)은 건드리지 않는다.
@app.get("/api/leaders/today")
def api_leaders_today():
    """오늘 대장주·테마·전체 섹터 현황.

    계산은 뒤 스레드에서 하고 응답은 바로 (pending) — 화면이 몇 초 기다리지 않게.
    market=all|KOSPI|KOSDAQ · fresh=1 이면 60초 캐시를 건너뛴다(수동 새로고침).
    """
    market = (request.args.get("market") or "all").strip().upper()
    fresh = (request.args.get("fresh") or "").strip().lower() in ("1", "true", "yes", "on")
    try:
        return jsonify(leaders.today(market=market, fresh=fresh))
    except Exception as e:                 # noqa: BLE001
        app.logger.warning("leaders today 실패: %s", e)
        return jsonify(ok=False, error=f"대장주 계산 실패: {str(e)[:160]}"), 200


@app.get("/api/leaders/calendar")
def api_leaders_calendar():
    """월간 자금흐름 캘린더 — `month=YYYY-MM` (없으면 이번 달), `day=YYYY-MM-DD` 면 상세 포함.

    날짜 칸에는 그날 대장 1~3등주의 익일 평균 `d1_avg`(있을 때만 · `d1_n`·`d1_top` 동반),
    하루 상세에는 종목별 `followup {d1,d2,d3}`(선정일 종가 대비)과 테마 평균 `fu` 가 실린다.
    미완성 과거 날짜는 응답을 기다리게 하지 않고 뒤 스레드에서 한 번 채운다(`fu_pending`).
    """
    try:
        out = leaders.calendar(request.args.get("month"), request.args.get("day"))
    except Exception as e:                 # noqa: BLE001
        app.logger.warning("leaders calendar 실패: %s", e)
        return jsonify(ok=False, error=f"달력을 읽지 못했어요: {str(e)[:160]}"), 200
    return jsonify(out), (200 if out.get("ok") else 400)


@app.post("/api/leaders/snapshot")
def api_leaders_snapshot():
    """💾 오늘 스냅샷을 지금 저장(자동은 평일 15:35).

    저장만 하는 기록 작업이라 실전 PIN 은 묻지 않는다 — 앱 잠금(세션)은 기존 정책 그대로.
    """
    _need_session()
    try:
        out = leaders.save_snapshot(by="manual")
    except Exception as e:                 # noqa: BLE001
        app.logger.warning("leaders snapshot 실패: %s", e)
        return jsonify(ok=False, error=f"저장하지 못했어요: {str(e)[:160]}"), 200
    return jsonify(out)


@app.post("/api/leaders/material")
def api_leaders_material():
    """테마 재료 유지/제외 토글 — {theme, action: keep|skip|clear}."""
    _need_session()
    body = request.get_json(silent=True) or {}
    out = leaders.set_material(body.get("theme"), body.get("action"), body.get("day"))
    return jsonify(out), (200 if out.get("ok") else 400)


@app.get("/api/leaders/morning-check")
def api_leaders_morning():
    """🌡️ 08:40 예상체결 온도 — 전일 저장한 상위 테마 1~4등주만 본다."""
    fresh = (request.args.get("fresh") or "").strip().lower() in ("1", "true", "yes", "on")
    try:
        out = leaders.morning_check(fresh=fresh)
    except Exception as e:                 # noqa: BLE001
        app.logger.warning("leaders morning 실패: %s", e)
        return jsonify(ok=False, error=f"온도를 읽지 못했어요: {str(e)[:160]}"), 200
    return jsonify(out), 200


@app.get("/api/leaders/regime")
def api_leaders_regime():
    """📊 오늘 장전 레짐 체크 — 코스닥 MA5(전일 확정 종가) · 간밤 미 증시 · 체크 포인트.

    30분 메모리 캐시 · 네트워크 실패는 null 폴백(앱이 죽지 않는다). fresh=1 이면 캐시를 건너뛴다.
    """
    fresh = (request.args.get("fresh") or "").strip().lower() in ("1", "true", "yes", "on")
    try:
        out = leaders.regime_check(fresh=fresh)
    except Exception as e:                 # noqa: BLE001
        app.logger.warning("leaders regime 실패: %s", e)
        return jsonify(ok=False, error=f"레짐을 읽지 못했어요: {str(e)[:160]}"), 200
    return jsonify(out), 200


# =============================================================== 📅 매매 복기
#  매수·청산 **조건 스냅샷**을 달력·점수판으로 보여 준다(기록은 자동매매 체결 경로에서 남는다).
@app.get("/api/journal/calendar")
def api_journal_calendar():
    """📅 매매 복기 달력 — `month=YYYY-MM` · `mode=live|sim` · `day=YYYY-MM-DD`(그날 상세 포함).

    달력 칸: 그날 **매수 건수** · 익절/손절 · 일 실현손익. 하루 상세: 매수·청산 조건 카드 ·
    📈 청산 후 D+0~D+3 추적 · 🚀 3일 +20% 급등 배지.
    trader 보유·로그에만 있던 오늘 매매는 이때 한 번 맞춰 넣는다(중복 없이).
    청산 후 추적은 **뒤에서** 일봉으로 한 번 채운다 — 응답을 기다리게 하지 않고,
    남은 건이 있으면 `fu_pending` 으로 알려 화면이 몇 초 뒤 한 번 더 받는다.
    """
    try:
        journal.kick_followups()               # 미완성 D+0~D+3 을 뒤에서 조용히(10분에 한 번)
        out = journal.calendar(request.args.get("month"),
                               request.args.get("mode") or "live",
                               request.args.get("day"))
    except Exception as e:                 # noqa: BLE001
        app.logger.warning("journal calendar 실패: %s", e)
        return jsonify(ok=False, error=f"복기 달력을 읽지 못했어요: {str(e)[:160]}"), 200
    return jsonify(out), (200 if out.get("ok") else 400)


@app.get("/api/journal/scoreboard")
def api_journal_scoreboard():
    """🏆 조건별 체크 점수판 — `mode=live|sim` · `min_n`(전체 1 / 5건 이상 5) · `month`(선택).

    `조건명 | 익절(W) | 손절(L) | 순점수(W-L) | 승률(%) | 평균수익률(%) | 표본(N)` +
    🚀 `surge_cnt`·`surge_rate`(3일 내 +20% 급등) · 급등 TOP(`surge_top`).
    **소표본은 참고만** 하도록 N 을 항상 함께 준다.
    """
    try:
        journal.kick_followups()               # 청산 후 추적도 같이 채운다
        out = journal.scoreboard(request.args.get("mode") or "live",
                                 request.args.get("min_n") or 1,
                                 request.args.get("month"))
    except Exception as e:                 # noqa: BLE001
        app.logger.warning("journal scoreboard 실패: %s", e)
        return jsonify(ok=False, error=f"점수판을 못 만들었어요: {str(e)[:160]}"), 200
    return jsonify(out), 200


@app.post("/api/journal/delete")
def api_journal_delete():
    """🗑️ 복기 기록 지우기 — `{month:"YYYY-MM", trade_ids:[...], missed_ids:[...]}`.

    앱 잠금(비밀번호·지문) 세션이 필요하다 — `/api/*` 는 `_auth_gate` 가 이미 막는다.
    지운 항목의 키를 그 달 JSON(`deleted`)에 남기므로 `sync_from_trader()` 백필·`record_missed()`
    반복이 같은 매매를 **다시 살려 내지 않는다**(삭제가 몇 초 만에 되돌아가지 않게).
    `month` 에 없으면 다른 달 파일에서도 찾는다(매수한 달과 청산한 달이 다를 수 있다).
    """
    body = request.get_json(silent=True) or {}
    try:
        out = journal.delete_items(body.get("month"),
                                   body.get("trade_ids") or [],
                                   body.get("missed_ids") or [])
    except Exception as e:                 # noqa: BLE001
        app.logger.warning("journal delete 실패: %s", e)
        return jsonify(ok=False, error=f"기록을 지우지 못했어요: {str(e)[:160]}"), 200
    if out.get("ok"):
        app.logger.info("journal delete %s — trade %s · missed %s",
                        out.get("month"), out.get("trade"), out.get("missed"))
    return jsonify(out), (200 if out.get("ok") else 400)


# ================================================================= 🔐 입장 잠금 (비밀번호 + 지문)
#  잠금이 켜져 있으면(기본값) 세션 쿠키가 없는 /api/* 는 모두 401 이다.
#  잠금 화면에서는 앱 HTML·계좌 잔고·종목 목록이 응답에 전혀 담기지 않는다.
#  `RADAR_AUTH=off` 로만 잠금 자체를 끌 수 있다(테스트·복구용).

AUTH_OPEN_PATHS = frozenset({
    "/health",             # 설치 스크립트·Caddy 확인용 — 내용 없는 {"ok":true}
    "/chart",              # 피클 미니앱용 키움 중계 — 자체 RELAY_TOKEN 으로 막혀 있다
    "/manifest.json", "/sw.js", "/auth.html",
    "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png", "/favicon.ico",
    RO_LOGIN_PATH, RO_LOGOUT_PATH,   # 👁️ 읽기 전용 키 입장·나가기 — 라우트가 키/쿠키를 직접 확인
})


def _is_https():
    """Caddy 리버스 프록시 뒤에서도 HTTPS 인지 — 쿠키 Secure 플래그에 쓴다."""
    proto = (request.headers.get("X-Forwarded-Proto") or "").split(",")[0].strip().lower()
    return proto == "https" or request.is_secure


def _req_host():
    return ((request.headers.get("X-Forwarded-Host") or "").split(",")[0].strip()
            or request.host or "")


def _req_origin():
    return auth.origin_for("https" if _is_https() else "http", _req_host())


def _req_rp_id():
    return auth.rp_id_for(_req_host())


def _ua():
    return request.headers.get("User-Agent") or ""


def _client_ip():
    """접속 기록용 IP — 로컬 프록시 뒤면 X-Forwarded-For 첫 값."""
    ip = (request.remote_addr or "").strip()
    if ip in ("127.0.0.1", "::1", "localhost", ""):
        xff = (request.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
        if xff:
            ip = xff
    return ip[:64]


def _sess():
    return auth.session_info(request.cookies.get(auth.SESSION_COOKIE))


def _is_ro_mode():
    """👁️ 이 요청이 읽기 전용 뷰어인가(헤더 키 또는 뷰어 세션) — 게이트가 표시해 둔다."""
    try:
        return bool(g.get("ro_mode", False))
    except Exception:  # noqa: BLE001
        return False


def _ro_mark(key_id="", label="", via=""):
    g.ro_mode = True
    g.ro_key_id = str(key_id or "")
    g.ro_label = str(label or "")
    g.ro_via = str(via or "")


def _ro_deny(p, method, key_id="", label="", code="ro_viewer_limited"):
    """읽기 전용 뷰어가 허용 밖 경로·메서드를 부른 경우 — 무조건 401."""
    monitor.log_ro_access(key_id=key_id, label=label, path=p, method=method,
                          status=401, ip=_client_ip())
    return jsonify(ok=False, code=code,
                   error="읽기 전용 모드에서는 허용된 조회(GET)만 할 수 있어요"), 401


def _set_sid(resp, token, ttl, remember):
    resp.set_cookie(auth.SESSION_COOKIE, token, max_age=(int(ttl) if remember else None),
                    httponly=True, samesite="Lax", secure=_is_https(), path="/")
    return resp


def _clear_sid(resp):
    resp.delete_cookie(auth.SESSION_COOKIE, path="/")
    return resp


def _auth_json(e):
    out = {"ok": False, "error": e.message, "code": e.code}
    out.update(getattr(e, "extra", None) or {})
    return jsonify(out), e.status


def _need_session():
    """세션이 필요한 API — 없으면 AuthError(401)."""
    if not auth.enabled():
        return None
    s = _sess()
    if not s:
        raise auth.AuthError("잠겨 있어요 — 다시 열어 주세요", 401, "unauthorized")
    return s


@app.before_request
def _auth_gate():
    p = request.path or "/"
    g.ro_mode = False
    g.ro_key_id = ""
    g.ro_label = ""
    g.ro_via = ""
    # 👁️ 1) 읽기 전용 키(rk_…)가 헤더에 실린 요청 — 화이트리스트 GET 만 열고, 나머지는 **무조건 401**.
    #    (잠금 설정과 무관하게 항상 적용 · 세션 쿠키가 함께 있어도 이 키가 실리면 제한된다)
    ro_raw = monitor.ro_given(request.headers)
    if ro_raw:
        rec = monitor.verify_ro_key(ro_raw)
        ok = bool(rec and request.method == "GET" and monitor.ro_path_allowed(p))
        key_id = str(rec.get("id") or "") if rec else ""
        label = str(rec.get("label") or "") if rec else ""
        if ok:
            _ro_mark(key_id, label, via="key")
            try:
                monitor.touch_ro_key(key_id)
            except Exception:  # noqa: BLE001
                pass
            monitor.log_ro_access(key_id=key_id, label=label, path=p,
                                  method=request.method, status=200, ip=_client_ip())
            return None
        return _ro_deny(p, request.method, key_id, label, code="ro_key_limited")
    # 👁️ 2) 읽기 전용 뷰어 세션 쿠키(radar_ro_sid) — 실제 앱 세션(radar_sid)이 없을 때만 적용.
    #    매 요청마다 연결 키가 살아 있는지 확인 → 폐기된 키의 세션은 즉시 401.
    ro_sid = request.cookies.get(monitor.RO_SESSION_COOKIE) or ""
    if ro_sid and not _sess():
        ro_sess = monitor.get_ro_session(ro_sid)
        if ro_sess:
            kid = str(ro_sess.get("key_id") or "")
            lab = str(ro_sess.get("label") or "")
            if p in (RO_LOGIN_PATH, RO_LOGOUT_PATH):
                _ro_mark(kid, lab, via="session")
                return None
            if request.method == "GET" and monitor.ro_path_allowed(p):
                _ro_mark(kid, lab, via="session")
                try:
                    monitor.touch_ro_session(ro_sid)
                except Exception:  # noqa: BLE001
                    pass
                return None
            return _ro_deny(p, request.method, kid, lab)
        # 쿠키가 남아 있지만 폐기·만료됐다 → 일반 게이트로(잠금이면 401/잠금 화면)
    # 🔎 감시 API 는 잠금 설정과 무관하게 **감시 토큰 하나로만** 통한다.
    #    (세션 쿠키로는 못 들어온다 — 토큰이 비었거나 틀리면 무조건 401)
    if p == MONITOR_PATH or p.startswith(MONITOR_PATH + "/"):
        if monitor.authorized(request.headers):
            return None
        return jsonify(ok=False, code="unauthorized",
                       error="감시 토큰이 필요해요 (X-Monitor-Key)"), 401
    # 🔐 읽기 전용 키 관리 API — 앱 로그인 세션(radar_sid)이 있어야만(잠금 설정과 무관하게 필수)
    if p in RO_ADMIN_PATHS or p.startswith("/api/ro_keys/"):
        if not _sess():
            return jsonify(ok=False, code="unauthorized", needs_login=True,
                           setup=not auth.password_set(),
                           error="잠겨 있어요 — 비밀번호나 지문으로 열어 주세요"), 401
        return None
    if not auth.enabled():
        return None
    if p.startswith("/api/auth/") or p in AUTH_OPEN_PATHS:
        return None
    if _sess():
        return None
    if p.startswith("/api/"):
        return jsonify(ok=False, code="unauthorized", needs_login=True,
                       setup=not auth.password_set(),
                       error="잠겨 있어요 — 비밀번호나 지문으로 열어 주세요"), 401
    if p in ("/", "/index.html"):
        if not os.path.isfile(os.path.join(STATIC_DIR, "auth.html")):
            # 배포가 덜 된 경우(잠금 화면 파일만 없음) — 앱 화면을 내보내지 않고 안내만 한다
            return ("<!doctype html><meta charset=utf-8><title>잠김</title>"
                    "<body style='font-family:system-ui;padding:26px;line-height:1.6'>"
                    "🔒 <b>잠겨 있습니다.</b><br>서버에 <code>static/auth.html</code> 이 없어 잠금 화면을 "
                    "띄우지 못했습니다 — <code>install.sh</code> 를 다시 실행해 주세요.</body>"), 503
        r = send_from_directory(STATIC_DIR, "auth.html")
        r.headers["Cache-Control"] = "no-store"
        r.headers["X-Radar-Gate"] = "1"        # 서비스 워커가 이 화면을 캐시하지 않게
        return r
    return jsonify(ok=False, code="unauthorized", error="잠겨 있어요"), 404


# ---------------------------------------------------------------- 잠금 화면 상태
@app.get("/api/auth/status")
def api_auth_status():
    try:
        pin_on = trader.pin_configured()
    except Exception:  # noqa: BLE001
        pin_on = False
    return jsonify(
        ok=True,
        enabled=auth.enabled(),
        setup=not auth.password_set(),           # 아직 입장 비밀번호가 없음
        logged_in=bool(_sess()),
        ro_mode=_is_ro_mode(),                    # 👁️ 읽기 전용 뷰어(헤더 키/뷰어 세션)로 보고 있음
        ro_label=(str(g.get("ro_label") or "") if _is_ro_mode() else ""),
        locked_for=auth.lock_left(),              # 지금 잠긴 초
        fails_left=max(0, auth.PW_MAX_FAILS - int(auth._load().get("fails") or 0)),
        cred_count=auth.cred_count(),             # 등록된 지문 수
        https=_is_https(),
        rp_id=_req_rp_id(),
        trader_pin=bool(pin_on),                  # 최초 설정 때 실전 PIN 확인이 필요한가
        session_count=auth.session_count(),
        min_len=auth.PW_MIN, max_len=auth.PW_MAX,
    )


@app.post("/api/auth/setup")
def api_auth_setup():
    """최초 1회 — 입장 비밀번호 정하기. 실전 PIN 이 이미 있으면 그 PIN 을 먼저 확인한다."""
    if not auth.enabled():
        return jsonify(ok=False, error="잠금이 꺼져 있습니다"), 400
    if auth.password_set():
        return jsonify(ok=False, code="already", error="이미 비밀번호가 있어요 — 로그인해 주세요"), 409
    body = request.get_json(silent=True) or {}
    try:
        if trader.pin_configured():
            pin = str(body.get("trader_pin") or "").strip()
            if not pin:
                return jsonify(ok=False, code="trader_pin_required",
                               error="실전 잠금 PIN 을 먼저 넣어 주세요 — 이 서버의 주인인지 확인합니다"), 403
            trader.verify_pin(pin)
        auth.set_password(body.get("password"))
    except trader.PinError as e:
        return jsonify(ok=False, code="bad_trader_pin", error=e.message), e.status
    except auth.AuthError as e:
        return _auth_json(e)
    token, ttl = auth.new_session(_ua(), remember=True)
    r = jsonify(ok=True, logged_in=True)
    return _set_sid(r, token, ttl, True)


@app.post("/api/auth/login")
def api_auth_login():
    body = request.get_json(silent=True) or {}
    if not auth.enabled():
        return jsonify(ok=False, error="잠금이 꺼져 있습니다"), 400
    try:
        auth.check_password(body.get("password"))
    except auth.AuthError as e:
        return _auth_json(e)
    remember = body.get("remember", True) is not False
    token, ttl = auth.new_session(_ua(), remember=remember)
    r = jsonify(ok=True, logged_in=True)
    return _set_sid(r, token, ttl, remember)


@app.post("/api/auth/logout")
def api_auth_logout():
    tok = request.cookies.get(auth.SESSION_COOKIE) or ""
    auth.drop_session(tok)
    return _clear_sid(jsonify(ok=True))


@app.post("/api/auth/password")
def api_auth_password():
    """비밀번호 변경 — 지금 비밀번호를 확인하고, 다른 기기 세션은 끊는다."""
    if not auth.enabled():
        return jsonify(ok=False, error="잠금이 꺼져 있습니다"), 400
    tok = request.cookies.get(auth.SESSION_COOKIE) or ""
    if not _sess():
        return jsonify(ok=False, code="unauthorized", error="다시 열어 주세요"), 401
    body = request.get_json(silent=True) or {}
    try:
        auth.check_password(body.get("old"))
        auth.set_password(body.get("new"))
    except auth.AuthError as e:
        return _auth_json(e)
    auth.drop_other_sessions(tok)
    return jsonify(ok=True, changed=True)


# ---------------------------------------------------------------- 지문(WebAuthn)
@app.post("/api/auth/webauthn/register/begin")
def api_wa_register_begin():
    if not _sess():
        return jsonify(ok=False, code="unauthorized", error="다시 열어 주세요"), 401
    try:
        opt = auth.register_options(_req_rp_id(), "짝선 레이더", _ua())
    except auth.AuthError as e:
        return _auth_json(e)
    return jsonify(ok=True, publicKey=opt, https=_is_https())


@app.post("/api/auth/webauthn/register/finish")
def api_wa_register_finish():
    if not _sess():
        return jsonify(ok=False, code="unauthorized", error="다시 열어 주세요"), 401
    body = request.get_json(silent=True) or {}
    try:
        cred = auth.finish_register(body, _req_rp_id(), _req_origin(), _ua(), body.get("name"))
    except auth.AuthError as e:
        return _auth_json(e)
    return jsonify(ok=True, cred={k: cred[k] for k in ("id", "name", "at", "alg")},
                   creds=auth.cred_list())


@app.get("/api/auth/webauthn/creds")
def api_wa_creds():
    """등록된 지문 목록 — 잠금이 켜져 있으면 세션 필수, **꺼져 있으면 읽기만 허용**.

    잠금 OFF(로컬 점검·비상용)에서도 🤖 자동매매 탭이 401 을 받고 잠금 화면으로
    되돌아가 reload 를 반복하지 않도록 한다(목록은 비밀번호·공개키가 아니다).
    """
    if auth.enabled() and not _sess() and not _is_ro_mode():
        return jsonify(ok=False, code="unauthorized", error="다시 열어 주세요"), 401
    return jsonify(ok=True, creds=auth.cred_list(), https=_is_https(), rp_id=_req_rp_id())


@app.post("/api/auth/webauthn/delete")
def api_wa_delete():
    if not _sess():
        return jsonify(ok=False, code="unauthorized", error="다시 열어 주세요"), 401
    body = request.get_json(silent=True) or {}
    ok = auth.del_cred(str(body.get("id") or ""))
    if not ok:
        return jsonify(ok=False, error="그 지문을 찾지 못했어요"), 404
    return jsonify(ok=True, creds=auth.cred_list())


@app.post("/api/auth/webauthn/login/begin")
def api_wa_login_begin():
    if not auth.enabled():
        return jsonify(ok=False, error="잠금이 꺼져 있습니다"), 400
    if not auth.cred_count():
        return jsonify(ok=False, code="no_cred",
                       error="이 기기에 등록된 지문이 없어요 — 비밀번호로 열고 설정에서 등록해 주세요"), 404
    try:
        opt = auth.login_options(_req_rp_id())
    except auth.AuthError as e:
        return _auth_json(e)
    return jsonify(ok=True, publicKey=opt)


@app.post("/api/auth/webauthn/login/finish")
def api_wa_login_finish():
    if not auth.enabled():
        return jsonify(ok=False, error="잠금이 꺼져 있습니다"), 400
    body = request.get_json(silent=True) or {}
    try:
        auth.finish_login(body, _req_rp_id(), _req_origin())
    except auth.AuthError as e:
        return _auth_json(e)
    token, ttl = auth.new_session(_ua(), remember=True)
    r = jsonify(ok=True, logged_in=True)
    return _set_sid(r, token, ttl, True)


# ================================================================= 정적 파일(PWA)
@app.get("/")
def index():
    return send_from_directory(STATIC_DIR, "index.html")


@app.get("/manifest.json")
def manifest():
    return send_from_directory(STATIC_DIR, "manifest.json",
                               mimetype="application/manifest+json")


@app.get("/sw.js")
def sw():
    r = send_from_directory(STATIC_DIR, "sw.js", mimetype="application/javascript")
    r.headers["Cache-Control"] = "no-cache"
    r.headers["Service-Worker-Allowed"] = "/"
    return r


@app.get("/<path:name>")
def static_file(name):
    p = os.path.join(STATIC_DIR, name)
    if os.path.isfile(p):
        return send_from_directory(STATIC_DIR, name)
    return jsonify(ok=False, error="not found"), 404


@app.after_request
def _ro_response_filter(resp):
    """👁️ 읽기 전용 뷰어 응답 — JSON 안의 비밀 필드(app_key·secret_key·token·pin…)를 가린다."""
    if not _is_ro_mode():
        return resp
    resp.headers["X-Radar-RO-Mode"] = "1"
    ct = (resp.headers.get("Content-Type") or "").lower()
    if "application/json" not in ct:
        return resp
    try:
        data = json.loads(resp.get_data(as_text=True))
    except Exception:  # noqa: BLE001
        return resp
    cleaned, changed = monitor.ro_scrub(data)
    if changed:
        resp.set_data(json.dumps(cleaned, ensure_ascii=False))
        resp.headers["Content-Type"] = "application/json; charset=utf-8"
    return resp


@app.after_request
def _cors(resp):
    path = request.path or ""
    if path.startswith("/api/"):
        # 앱 데이터는 브라우저·서비스 워커 캐시에 남기지 않는다
        resp.headers["Cache-Control"] = "no-store"
        # 잠금이 켜져 있으면 /api/* 는 같은 출처(앱 화면)만 쓴다 — 와일드카드 CORS 를 걷어낸다
        if auth.enabled():
            resp.headers.pop("Access-Control-Allow-Origin", None)
            return resp
    resp.headers.setdefault("Access-Control-Allow-Origin", "*")
    resp.headers.setdefault("Access-Control-Allow-Headers", "Content-Type, X-Relay-Token")
    resp.headers.setdefault("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    return resp


@app.errorhandler(404)
def _404(_e):
    return jsonify(ok=False, error="not found"), 404


def _warm_cache():
    """서버가 뜨면 키움 종목정보·거래대금·등락률 목록을 미리 받아 둔다.

    첫 스캔 버튼에서 종목정보(ka10099) 전체 목록을 기다리지 않게 하는 것뿐이라
    실패해도 그냥 넘어간다(스캔할 때 다시 시도한다).
    """
    for fn in (stock_map, kiwoom_value_map, get_up3):
        try:
            fn()
        except Exception as e:  # noqa: BLE001
            app.logger.info("미리 받기 실패(%s): %s", getattr(fn, "__name__", ""), str(e)[:120])


if __name__ == "__main__":
    port = int(os.environ.get("PORT") or 80)
    app.logger.info("짝선 레이더 서버 :%s (DATA_DIR=%s)", port, DATA_DIR)
    threading.Thread(target=_warm_cache, daemon=True, name="warm-cache").start()
    leaders.start_scheduler()          # 👑 평일 15:35 자동 스냅샷
    trader.start_archive_scheduler()   # 💾 평일 20:05 매일 1분봉 자동 누적(초저메모리·매매 무관)
    app.run(host="0.0.0.0", port=port, threaded=True, debug=False, use_reloader=False)
