"""🔎 읽기 전용 감시 API — `GET /api/monitor` 한 개.

김규봉님 요청(2026-12-13): "앱에 api를 붙여서 실시간 오류라던지 문제점을 바로바로
잡을 수 있는 구조". 서버에 잠금(비밀번호·지문)이 걸려 있어 밖에서는 아무것도 못 보니,
**읽기만 되는 전용 열쇠**를 하나 둔다.

원칙
  · GET 하나뿐 — 설정 변경·주문·계좌 조회(`kt00004`) 같은 통로가 없다.
  · `RADAR_MONITOR_TOKEN` 환경변수, 없으면 데이터 폴더 `monitor_token.txt`(0600, 자동 생성).
  · 토큰이 비었거나 다르면 **무조건 401** (세션 쿠키로도 대신할 수 없다).
  · 응답에는 AppKey·SecretKey·계좌번호·PIN·세션 토큰이 절대 들어가지 않는다.

토큰 확인(서버에서):
    sudo cat /opt/radar/data/monitor_token.txt
호출:
    curl -s -H "X-Monitor-Key: <토큰>" http://127.0.0.1/api/monitor
    curl -s -H "Authorization: Bearer <토큰>" http://127.0.0.1/api/monitor
"""

from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import json
import os
import secrets
import shutil
import threading
import time

APP_VERSION = "2026-12-18.6"          # 🧪 가상투자 추적 (엔진 C · D) — 엔진 D(79종목 제외 + RVI·MACD) · 선택 탭 · sw v45
TOKEN_ENV = "RADAR_MONITOR_TOKEN"
TOKEN_FILE = "monitor_token.txt"
BUILD_FILE = "build.json"
RECENT_MAX = 20

_START = time.time()
_lock = threading.Lock()


# --------------------------------------------------------------------- 토큰
def _data_dir():
    return os.environ.get("DATA_DIR") or os.getcwd()


def token_path():
    return os.path.join(_data_dir(), TOKEN_FILE)


def token(create=True):
    """감시 토큰 — 환경변수 → 파일 → (없으면) 새로 만들어 파일에 저장(0600).

    저장에 실패하면 빈 값을 돌려준다 = **아무도 통과하지 못한다**(안전한 쪽).
    """
    env = (os.environ.get(TOKEN_ENV) or "").strip()
    if env:
        return env
    p = token_path()
    try:
        with open(p, encoding="utf-8") as f:
            cur = f.read().strip()
        if cur:
            return cur
    except FileNotFoundError:
        cur = ""
    except Exception:  # noqa: BLE001
        return ""
    if not create:
        return ""
    with _lock:
        # 두 스레드가 동시에 처음 부를 수 있어 한 번 더 확인한다
        try:
            with open(p, encoding="utf-8") as f:
                cur = f.read().strip()
            if cur:
                return cur
        except Exception:  # noqa: BLE001
            pass
        new = secrets.token_urlsafe(24)
        try:
            os.makedirs(os.path.dirname(p) or ".", exist_ok=True)
            fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(new + "\n")
        except FileExistsError:
            try:
                with open(p, encoding="utf-8") as f:
                    return f.read().strip()
            except Exception:  # noqa: BLE001
                return ""
        except Exception:  # noqa: BLE001
            return ""
    return new


def given_token(headers):
    """요청 헤더에서 감시 토큰 — `X-Monitor-Key` 또는 `Authorization: Bearer`. 없으면 \"\"."""
    try:
        key = str(headers.get("X-Monitor-Key") or "").strip()
    except Exception:  # noqa: BLE001
        key = ""
    if key:
        return key
    auth = str(headers.get("Authorization") or "").strip()
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return ""


def authorized(headers):
    """토큰 검증 — 비었거나 다르면 False(401). 상수시간 비교."""
    want = token()
    got = given_token(headers)
    if not want or not got:
        return False
    try:
        return hmac.compare_digest(got, want)
    except Exception:  # noqa: BLE001
        return False


# ---------------------------------------------------------------- 응답 만들기
def _build_info():
    try:
        with open(os.path.join(_data_dir(), BUILD_FILE), encoding="utf-8") as f:
            return json.load(f) or {}
    except Exception:  # noqa: BLE001
        return {}


def _num(v, default=None):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _trade_view(e):
    """매수/매도 로그 한 건 → 감시용 요약(민감정보 없음)."""
    side = str(e.get("side") or "")
    status = str(e.get("fill_state") or "")
    if side == "buy":
        pnl_pct = None
        if not status:
            status = "paper" if str(e.get("mode")) == "paper" else "filled"
        price = e.get("fill_px") if e.get("fill_px") is not None else e.get("price")
    else:
        pnl_pct = _num(e.get("ret"))
        price = e.get("fill_px") if e.get("fill_px") is not None else e.get("price")
        if not status:
            status = "paper" if str(e.get("mode")) == "paper" else "filled"
    return {
        "at": f"{e.get('day') or ''} {e.get('t') or ''}".strip(),
        "side": side,
        "code": str(e.get("code") or ""),
        "name": str(e.get("name") or ""),
        "pair": str(e.get("pair") or e.get("tfs") or ""),
        "n": e.get("n"),
        "order_px": _num(e.get("order_px") if e.get("order_px") is not None else e.get("price")),
        "fill_px": _num(price),
        "slip_pct": _num(e.get("slip_pct")),
        "pnl_pct": (round(pnl_pct, 2) if pnl_pct is not None else None),
        "status": status or "unknown",
        "mode": str(e.get("mode") or ""),
    }


def _error_view(e):
    return {
        "at": f"{e.get('day') or ''} {e.get('t') or ''}".strip(),
        "side": str(e.get("side") or ""),
        "code": str(e.get("code") or ""),
        "name": str(e.get("name") or ""),
        "why": str(e.get("why") or e.get("note") or "")[:200],
    }


def _meminfo():
    """`/proc/meminfo` → `{항목: kB}` — 외부 패키지 없이 리눅스 메모리 현황을 읽는다."""
    out = {}
    try:
        with open("/proc/meminfo", encoding="utf-8") as f:
            for line in f:
                parts = line.split()
                if len(parts) < 2 or not parts[0].endswith(":"):
                    continue
                try:
                    out[parts[0][:-1]] = float(parts[1].replace(",", ""))
                except ValueError:
                    continue
    except Exception:  # noqa: BLE001 — 맥/윈도우 등 /proc 없음
        return {}
    return out


def _archive_stats(base_dir=None):
    """`min1_archive` 누적 현황 → `(일수, 전체 바이트)` (`*.jsonl.gz` 개수·용량 합)."""
    root = os.path.join(base_dir or _data_dir(), "min1_archive")
    days, total = 0, 0
    try:
        for dirpath, _dirs, files in os.walk(root):
            for fn in files:
                if not fn.endswith(".jsonl.gz"):
                    continue
                try:
                    total += os.path.getsize(os.path.join(dirpath, fn))
                    days += 1
                except OSError:
                    continue
    except Exception:  # noqa: BLE001
        pass
    return days, total


def system_stats():
    """🖥️ 서버 여유량 — 메모리·스왑(`/proc/meminfo`) · 디스크(`shutil.disk_usage`) · 1분봉 아카이브."""
    mi = _meminfo()
    total_kb = mi.get("MemTotal") or 0.0
    avail_kb = mi.get("MemAvailable")
    if avail_kb is None:
        avail_kb = mi.get("MemFree") or 0.0
    swap_free_kb = mi.get("SwapFree") or 0.0
    disk_free_mb = 0
    try:
        disk_free_mb = int(shutil.disk_usage(_data_dir()).free // (1024 * 1024))
    except Exception:  # noqa: BLE001
        disk_free_mb = 0
    days, nbytes = _archive_stats()
    return {
        "mem_total_mb": int(total_kb // 1024),
        "mem_avail_mb": int(avail_kb // 1024),
        "swap_free_mb": int(swap_free_kb // 1024),
        "disk_free_mb": disk_free_mb,
        "archive_days": int(days),
        "archive_mb": round(nbytes / (1024 * 1024), 2),
    }


def payload():
    """감시 응답 — 읽기만. 없는 모듈/상태도 예외 없이 안전한 빈 값으로."""
    import trader  # 순환 import 방지(server → monitor → trader)

    st = trader._state()
    s = trader.settings()
    ws = trader.ws_status()
    log = [e for e in (st.get("log") or []) if isinstance(e, dict)]
    day = str(st.get("day") or "")
    today = [e for e in log if str(e.get("day") or "") == day]
    trades = [e for e in today if e.get("side") in ("buy", "sell")]
    sells = [e for e in today if e.get("side") == "sell"]
    pnl = int(round(sum(_num(e.get("pnl"), 0) or 0 for e in sells)))
    basis = sum(abs(_num(e.get("entry"), 0) or 0) * int(_num(e.get("qty"), 0) or 0)
                for e in sells)
    pnl_pct = round(pnl / basis * 100.0, 2) if basis > 0 else 0.0

    tick_ts = _num(ws.get("last_tick_ts"), 0) or 0
    age = round(time.time() - tick_ts, 1) if tick_ts > 0 else None

    errs = [e for e in log if e.get("side") in ("error", "warn", "unfilled", "off")]
    recent_errors = [_error_view(e) for e in reversed(errs[-RECENT_MAX:])]
    if ws.get("error"):
        recent_errors.insert(0, {"at": trader._now().isoformat(timespec="seconds"),
                                 "side": "ws", "code": "", "name": "",
                                 "why": str(ws.get("error"))[:200]})

    build = _build_info()
    commit = ((os.environ.get("RADAR_COMMIT") or "").strip()
              or str(build.get("commit") or "")).strip()
    try:
        scan_diag = trader.scan_diag_view()          # 게이트별 탈락·근접 탈락·커버리지(읽기 전용)
    except Exception:  # noqa: BLE001
        scan_diag = {}
    try:
        window = f"{s.get('entry_start')}~{s.get('entry_end')}"
        preset = trader.preset_name(s)
    except Exception:  # noqa: BLE001
        window, preset = "", ""
    return {
        "ok": True,
        "version": APP_VERSION,
        "commit": commit,
        "uptime_s": int(time.time() - _START),
        "now": trader._now().isoformat(timespec="seconds"),
        "ws_connected": bool(ws.get("connected")),
        "ws_state": str(ws.get("state") or ""),
        "ws_subscribed": int(ws.get("subscribed") or 0),
        "ws_pool": int(ws.get("pool") or 0),
        "ws_pool_max": int(ws.get("max_codes") or 0),
        "ws_pool_mode": str(ws.get("pool_mode") or ""),
        "ws_pool_market": ws.get("pool_market") or {},
        "ws_groups": ws.get("groups") or {},
        "ws_group_ticks": ws.get("group_ticks") or {},
        "ws_ticks": int(ws.get("ticks") or 0),
        "ws_last_tick_age_s": age,
        "trader": {
            "enabled": bool(st.get("enabled")),
            "live": str(st.get("mode") or "paper") == "live",
            "preset": preset,
            "window": window,
            "holding_count": len([p for p in (st.get("positions") or [])
                                  if isinstance(p, dict)]),
            "today_trades_count": len(trades),
            "today_pnl_pct": pnl_pct,
            "today_pnl_krw": pnl,
            "paused": bool(s.get("pause_new_buys")),
            "pool_size": int(s.get("pool_size") or 0),
            "pool_mode": str(s.get("pool_mode") or ""),
            "off_reason": str(st.get("off_reason") or "")[:160],
            "strategy": str(s.get("strategy") or "c12"),
            "v3": (trader.v3_status(s) if trader.v3_on(s) else {"on": False}),
        },
        "recent_errors": recent_errors[:RECENT_MAX],
        "recent_trades": [_trade_view(e) for e in reversed(trades[-RECENT_MAX:])],
        "scan_diag": scan_diag,
        "system": system_stats(),
    }


# =====================================================================
# 🔐 읽기 전용 공유 키 (외부 공유용 — 예: 꼼꼼이)
#
#   · 키 원문은 발급 응답에서 **단 1회**만 — 저장소에는 솔트 + SHA-256 해시만.
#   · 저장소 `data/ro_keys.json` (0600) · 접속 기록 `data/ro_access_log.jsonl`
#   · 허용: `GET /api/monitor` · `GET /api/live_log.csv` · `GET /api/closing_shadow_log.csv` 뿐.
#     그 밖의 모든 경로·메서드는 게이트(server._auth_gate)가 무조건 401.
#   · 수행팀장 감시 토큰(monitor_token.txt)·입장 비밀번호(auth.json)·실전 PIN과 완전히 별개.
# =====================================================================
RO_KEYS_FILE = "ro_keys.json"
RO_ACCESS_LOG_FILE = "ro_access_log.jsonl"
RO_SESSIONS_FILE = "ro_sessions.json"        # 👁️ 뷰어 세션(쿠키 radar_ro_sid) — 토큰은 해시로만 저장
RO_KEY_PREFIX = "rk_"
RO_HEADER = "X-Read-Key"
# 👁️ 읽기 전용 뷰어 모드 — 화면을 그리는 데 필요한 **읽기 전용 GET** 만 허용한다.
#   · 상태·보유·로그·그림자·스위치·설정 **조회** API
#   · 주문·스위치 ON/OFF·설정 저장·PIN·비밀번호·키 관리·계좌 조회 계열은 여기 없다(무조건 401)
RO_ALLOWED_GET = (
    # 상태·감시·로그·그림자(기존 3종 포함)
    "/api/monitor",
    "/api/live_log.csv",
    "/api/closing_shadow_log.csv",
    "/api/closing_shadow.csv",
    "/api/shadow_lv2_log.csv",
    "/api/shadow_lv2_d_log.csv",
    "/api/shadow_lv2/status",
    # 화면 초기 상태·스캔 결과·유니버스·차트
    "/api/auth/status",
    "/api/auth/webauthn/creds",
    "/api/load",
    "/api/universe",
    "/api/scan_status",
    "/api/chart",
    "/api/days",
    "/api/backtest_status",
    "/api/backtest_result",
    "/api/backtest_list",
    "/api/ultra_bt_status",
    "/api/ultra_bt_result",
    # 자동매매 조회(설정·상태) · 전략 잠금 상태
    "/api/trader/status",
    "/api/trader/config",
    "/api/strategy/status",
    # 대장주·매매 복기·푸시 상태
    "/api/leaders/today",
    "/api/leaders/calendar",
    "/api/leaders/morning-check",
    "/api/leaders/regime",
    "/api/journal/calendar",
    "/api/journal/scoreboard",
    "/api/push/status",
    "/api/push/vapid_key",
)
RO_ALLOWED_PREFIXES = ("/api/shadow", "/api/v3/")     # GET 만(게이트가 메서드도 검사)
RO_STATIC_EXACT = frozenset({
    "/", "/index.html", "/auth.html", "/sw.js", "/manifest.json",
    "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png", "/favicon.ico",
})
RO_STATIC_PREFIXES = ("/static/",)
RO_SESSION_COOKIE = "radar_ro_sid"          # 앱 로그인 쿠키(radar_sid)와 완전히 별개
RO_SESSION_PREFIX = "rs_"
RO_SESSION_TTL_S = 7 * 24 * 3600            # 7일
RO_SESSION_MAX = 100                        # 저장소에 남기는 최대 세션 수
RO_SESSION_TOUCH_S = 60                     # last_seen 갱신 최소 간격(초)
RO_MASK = "***"                             # 민감 필드 마스킹 값
RO_ACCESS_DEFAULT = 100
RO_ACCESS_MAX = 100
RO_LABEL_MAX = 40
KST = dt.timezone(dt.timedelta(hours=9))

_ro_lock = threading.RLock()
_ro_dir_override = None


def ro_set_data_dir(path):
    """테스트·복구용 — 읽기 전용 키 저장소 폴더를 바꾼다(없으면 DATA_DIR)."""
    global _ro_dir_override
    with _ro_lock:
        _ro_dir_override = os.path.abspath(str(path)) if path else None


def ro_data_dir():
    return _ro_dir_override or _data_dir()


def ro_keys_path():
    return os.path.join(ro_data_dir(), RO_KEYS_FILE)


def ro_access_log_path():
    return os.path.join(ro_data_dir(), RO_ACCESS_LOG_FILE)


def _ro_now():
    """KST ISO 시각 — 예: 2026-12-19T12:34:56+09:00."""
    return dt.datetime.now(KST).isoformat(timespec="seconds")


def _ro_blank():
    return {"version": 1, "keys": []}


def _ro_load():
    """저장소 읽기 — 없거나 깨졌으면 빈 목록(모든 키가 막히는 안전한 쪽)."""
    doc = _ro_blank()
    try:
        with open(ro_keys_path(), encoding="utf-8") as f:
            saved = json.load(f) or {}
        keys = saved.get("keys") if isinstance(saved, dict) else None
        if isinstance(keys, list):
            doc["keys"] = [k for k in keys if isinstance(k, dict)]
    except FileNotFoundError:
        pass
    except Exception:  # noqa: BLE001
        pass
    return doc


def _ro_save(doc):
    p = ro_keys_path()
    os.makedirs(os.path.dirname(p) or ".", exist_ok=True)
    tmp = p + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, p)
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass
    return p


def _ro_hash(raw, salt):
    return hashlib.sha256((str(salt) + "|" + str(raw)).encode("utf-8")).hexdigest()


def _ro_public(k):
    """목록 응답용 — 해시·솔트·원문은 절대 넣지 않는다."""
    return {
        "id": str(k.get("id") or ""),
        "label": str(k.get("label") or ""),
        "created_at": str(k.get("created_at") or ""),
        "revoked_at": k.get("revoked_at") or None,
        "last_used_at": k.get("last_used_at") or None,
        "revoked": bool(k.get("revoked_at")),
    }


def issue_ro_key(label=""):
    """새 읽기 전용 키 발급 — 원문(`rk_…`)은 이 응답에서 단 1회만 돌려준다."""
    lab = " ".join(str(label or "").split())[:RO_LABEL_MAX] or "읽기전용"
    raw = RO_KEY_PREFIX + secrets.token_urlsafe(24)
    salt = secrets.token_hex(16)
    created = _ro_now()
    with _ro_lock:
        doc = _ro_load()
        kid = "k_" + secrets.token_hex(4)
        while any(str(k.get("id") or "") == kid for k in doc["keys"]):
            kid = "k_" + secrets.token_hex(4)
        doc["keys"].append({
            "id": kid,
            "label": lab,
            "salt": salt,
            "hash": _ro_hash(raw, salt),
            "created_at": created,
            "revoked_at": None,
            "last_used_at": None,
        })
        _ro_save(doc)
    return {
        "ok": True,
        "id": kid,
        "label": lab,
        "key": raw,
        "created_at": created,
        "header": RO_HEADER,
        "bearer": True,
        "endpoints": list(RO_ALLOWED_GET),
        "note": "키 원문은 지금 한 번만 보여요 — 안전한 곳에 보관하세요.",
    }


def list_ro_keys():
    """등록된 읽기 전용 키 목록 — 해시·솔트·원문 제외."""
    with _ro_lock:
        return [_ro_public(k) for k in _ro_load()["keys"]]


def revoke_ro_key(key_id):
    """키 하나만 폐기 — 다음 요청부터 즉시 401. 없으면 None.

    이 키로 열어 둔 뷰어 세션(radar_ro_sid)도 함께 지운다. 게다가 세션 조회 때마다
    `is_ro_key_active(key_id)` 를 다시 확인하므로, 세션 기록이 남아 있어도 즉시 401 이다.
    """
    kid = str(key_id or "").strip()
    if not kid:
        return None
    with _ro_lock:
        doc = _ro_load()
        for k in doc["keys"]:
            if str(k.get("id") or "") == kid:
                if not k.get("revoked_at"):
                    k["revoked_at"] = _ro_now()
                    _ro_save(doc)
                try:
                    drop_ro_sessions_for_key(kid)
                except Exception:  # noqa: BLE001
                    pass
                return _ro_public(k)
    return None


def is_ro_key_active(key_id):
    """그 id 의 읽기 전용 키가 아직 살아 있는지(폐기 안 됨) — 뷰어 세션의 매 요청 검사용."""
    kid = str(key_id or "").strip()
    if not kid:
        return False
    with _ro_lock:
        for k in _ro_load()["keys"]:
            if str(k.get("id") or "") == kid:
                return not bool(k.get("revoked_at"))
    return False


def _ro_match(raw):
    """원문에 맞는 키 기록(폐기된 키 포함) 또는 None — 상수시간 비교."""
    if not raw:
        return None
    with _ro_lock:
        doc = _ro_load()
        for k in doc["keys"]:
            salt = str(k.get("salt") or "")
            want = str(k.get("hash") or "")
            if not salt or not want:
                continue
            try:
                if hmac.compare_digest(_ro_hash(raw, salt), want):
                    return dict(k)
            except Exception:  # noqa: BLE001
                continue
    return None


def verify_ro_key(raw):
    """유효한(폐기 안 된) 읽기 전용 키면 그 기록, 아니면 None."""
    k = _ro_match(raw)
    if not k or k.get("revoked_at"):
        return None
    return k


def ro_given(headers):
    """요청 헤더에 실린 읽기 전용 키 원문 — 없으면 빈 문자열.

    `X-Read-Key` → `Authorization: Bearer rk_…` → `X-Monitor-Key: rk_…` 순.
    감시 토큰(`monitor_token.txt`)은 `rk_` 로 시작하지 않고 저장소에도 없으므로 여기 걸리지 않는다.
    """
    try:
        xr = str(headers.get(RO_HEADER) or "").strip()
    except Exception:  # noqa: BLE001
        xr = ""
    if xr:
        return xr
    try:
        authz = str(headers.get("Authorization") or "").strip()
    except Exception:  # noqa: BLE001
        authz = ""
    if authz.lower().startswith("bearer "):
        v = authz[7:].strip()
        if v.startswith(RO_KEY_PREFIX) or (v and _ro_match(v) is not None):
            return v
    try:
        xm = str(headers.get("X-Monitor-Key") or "").strip()
    except Exception:  # noqa: BLE001
        xm = ""
    if xm and (xm.startswith(RO_KEY_PREFIX) or _ro_match(xm) is not None):
        return xm
    return ""


def touch_ro_key(key_id):
    """마지막 사용 시각 기록."""
    with _ro_lock:
        doc = _ro_load()
        for k in doc["keys"]:
            if str(k.get("id") or "") == str(key_id or ""):
                k["last_used_at"] = _ro_now()
                _ro_save(doc)
                return True
    return False


def log_ro_access(key_id="", label="", path="", method="", status=0, ip=""):
    """읽기 전용 키 접속 기록 한 줄 — 원문 키는 절대 남기지 않는다(인자로도 받지 않는다)."""
    rec = {
        "ts": _ro_now(),
        "key_id": str(key_id or ""),
        "label": str(label or ""),
        "method": str(method or ""),
        "path": str(path or ""),
        "status": int(status or 0),
        "ip": str(ip or ""),
    }
    try:
        p = ro_access_log_path()
        os.makedirs(os.path.dirname(p) or ".", exist_ok=True)
        fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        with os.fdopen(fd, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    except Exception:  # noqa: BLE001
        pass
    return rec


def ro_path_allowed(path):
    """읽기 전용 뷰어가 **GET 으로** 열 수 있는 경로인가 — 화이트리스트 방식(기본 거부)."""
    p = str(path or "/")
    if ".." in p:
        return False
    if p in RO_STATIC_EXACT or p.startswith(RO_STATIC_PREFIXES):
        return True
    if p in RO_ALLOWED_GET:
        return True
    return any(p.startswith(pf) for pf in RO_ALLOWED_PREFIXES)


# =====================================================================
# 👁️ 읽기 전용 뷰어 세션 (쿠키 radar_ro_sid)
#
#   · `POST /api/ro_login {"key": "rk_…"}` 가 유효·비폐기 키를 확인하고 발급한다.
#   · 저장소 `data/ro_sessions.json`(0600)에는 **토큰 해시**와 key_id 만 — 원문 토큰은 쿠키에만.
#   · 세션 조회 때마다 `is_ro_key_active(key_id)` 를 다시 본다 → 키 폐기 = 즉시 401.
# =====================================================================
def ro_sessions_path():
    return os.path.join(ro_data_dir(), RO_SESSIONS_FILE)


def _ro_tok_hash(raw):
    return hashlib.sha256(str(raw or "").encode("utf-8")).hexdigest()


def _ro_sess_load():
    doc = {"version": 1, "sessions": {}}
    try:
        with open(ro_sessions_path(), encoding="utf-8") as f:
            saved = json.load(f) or {}
        sess = saved.get("sessions") if isinstance(saved, dict) else None
        if isinstance(sess, dict):
            doc["sessions"] = {k: v for k, v in sess.items() if isinstance(v, dict)}
    except FileNotFoundError:
        pass
    except Exception:  # noqa: BLE001
        pass
    return doc


def _ro_sess_save(doc):
    p = ro_sessions_path()
    os.makedirs(os.path.dirname(p) or ".", exist_ok=True)
    tmp = p + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, indent=1)
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, p)
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass
    return p


def _ro_kst_iso(ts):
    return dt.datetime.fromtimestamp(float(ts), KST).isoformat(timespec="seconds")


def create_ro_session(key_id, label="", ua="", ttl_s=RO_SESSION_TTL_S):
    """유효한 키에 연결된 뷰어 세션 발급 — `{token, ...}` 또는 None."""
    kid = str(key_id or "").strip()
    if not is_ro_key_active(kid):
        return None
    try:
        ttl = max(60, int(ttl_s))
    except (TypeError, ValueError):
        ttl = RO_SESSION_TTL_S
    now = time.time()
    raw = RO_SESSION_PREFIX + secrets.token_urlsafe(32)
    rec = {
        "key_id": kid,
        "label": str(label or ""),
        "ua": str(ua or "")[:180],
        "created_at": _ro_kst_iso(now),
        "created_ts": now,
        "expires_ts": now + ttl,
        "last_seen_ts": now,
        "last_seen_at": _ro_kst_iso(now),
    }
    with _ro_lock:
        doc = _ro_sess_load()
        live = {}
        for h, s in doc["sessions"].items():
            try:
                if float(s.get("expires_ts") or 0) <= now:
                    continue
            except (TypeError, ValueError):
                continue
            live[h] = s
        live[_ro_tok_hash(raw)] = rec
        if len(live) > RO_SESSION_MAX:
            ordered = sorted(live.items(), key=lambda kv: float(kv[1].get("expires_ts") or 0))
            for h, _s in ordered[:len(live) - RO_SESSION_MAX]:
                live.pop(h, None)
        doc["sessions"] = live
        _ro_sess_save(doc)
    return {
        "token": raw,
        "key_id": kid,
        "label": rec["label"],
        "created_at": rec["created_at"],
        "expires_at": _ro_kst_iso(rec["expires_ts"]),
        "ttl_s": ttl,
    }


def get_ro_session(raw):
    """쿠키 토큰 → 살아 있는 뷰어 세션(만료 아님 + 연결 키 비폐기) 또는 None."""
    if not raw:
        return None
    h = _ro_tok_hash(raw)
    with _ro_lock:
        s = _ro_sess_load()["sessions"].get(h)
        if not isinstance(s, dict):
            return None
        try:
            if float(s.get("expires_ts") or 0) <= time.time():
                return None
        except (TypeError, ValueError):
            return None
        kid = str(s.get("key_id") or "")
        out = {
            "key_id": kid,
            "label": str(s.get("label") or ""),
            "created_at": str(s.get("created_at") or ""),
            "expires_at": _ro_kst_iso(s.get("expires_ts") or 0),
        }
    # 매 요청마다 키가 아직 살아 있는지 확인 — 폐기 즉시 세션 무효
    if not is_ro_key_active(kid):
        return None
    return out


def touch_ro_session(raw, min_gap_s=RO_SESSION_TOUCH_S):
    """마지막 사용 시각 — 디스크 쓰기를 줄이려 min_gap_s 마다 한 번만 남긴다."""
    if not raw:
        return False
    h = _ro_tok_hash(raw)
    now = time.time()
    with _ro_lock:
        doc = _ro_sess_load()
        s = doc["sessions"].get(h)
        if not isinstance(s, dict):
            return False
        try:
            if now - float(s.get("last_seen_ts") or 0) < float(min_gap_s):
                return False
        except (TypeError, ValueError):
            pass
        s["last_seen_ts"] = now
        s["last_seen_at"] = _ro_kst_iso(now)
        _ro_sess_save(doc)
        return True


def drop_ro_session(raw):
    """쿠키 토큰 하나 로그아웃 — 지워졌으면 True."""
    if not raw:
        return False
    h = _ro_tok_hash(raw)
    with _ro_lock:
        doc = _ro_sess_load()
        if h in doc["sessions"]:
            doc["sessions"].pop(h, None)
            _ro_sess_save(doc)
            return True
    return False


def drop_ro_sessions_for_key(key_id):
    """그 키에 연결된 뷰어 세션 전부 제거(폐기 시) — 지운 개수."""
    kid = str(key_id or "")
    if not kid:
        return 0
    with _ro_lock:
        doc = _ro_sess_load()
        sess = doc["sessions"]
        rm = [h for h, s in sess.items() if isinstance(s, dict)
              and str(s.get("key_id") or "") == kid]
        for h in rm:
            sess.pop(h, None)
        if rm:
            _ro_sess_save(doc)
        return len(rm)


def ro_session_count():
    """저장된 뷰어 세션 수(만료 제외) — 점검용."""
    now = time.time()
    n = 0
    with _ro_lock:
        for s in _ro_sess_load()["sessions"].values():
            try:
                if float(s.get("expires_ts") or 0) > now:
                    n += 1
            except (TypeError, ValueError):
                continue
    return n


# ---------------------------------------------------------------- 민감 필드 마스킹
#  읽기 전용 응답에서 app_key·secret_key·token·pin·password 같은 비밀 필드를 가린다.
#  (pin_configured 같은 bool 상태값은 가리지 않는다 — 화면이 쓴다)
_RO_SAFE_KEYS = frozenset({"pin_configured", "trader_pin", "pin_required", "has_pin"})
_RO_SENSITIVE_SUBSTR = ("token", "secret", "passw", "app_key", "appkey", "api_key",
                        "apikey", "access_key", "private_key")
_RO_SENSITIVE_EXACT = frozenset({"pin", "pin_hash", "pin_salt", "old_pin", "new_pin",
                                 "pin_code", "passcode", "read_key", "key_hash", "key_salt"})


def ro_is_sensitive_key(name):
    k = str(name or "").strip().lower()
    if not k or k in _RO_SAFE_KEYS:
        return False
    if any(t in k for t in _RO_SENSITIVE_SUBSTR):
        return True
    if k in _RO_SENSITIVE_EXACT:
        return True
    if k.startswith("pin_") or k.endswith("_pin"):
        return True
    return False


def ro_scrub(obj):
    """응답 JSON 을 재귀 순회하며 민감 필드를 `***` 로 가린다 — `(정제본, 바뀌었는지)`."""
    changed = False

    def walk(v):
        nonlocal changed
        if isinstance(v, dict):
            out = {}
            for k, val in v.items():
                if ro_is_sensitive_key(k):
                    if isinstance(val, (dict, list)):
                        # 구조 자체는 남기되 내용은 비운다
                        out[k] = RO_MASK
                        changed = True
                    elif val not in (None, "", False, 0):
                        out[k] = RO_MASK
                        changed = True
                    else:
                        out[k] = val
                else:
                    out[k] = walk(val)
            return out
        if isinstance(v, list):
            return [walk(x) for x in v]
        return v

    cleaned = walk(obj)
    return cleaned, changed


def read_ro_access_log(limit=RO_ACCESS_DEFAULT):
    """최근 접속 기록 — 최신이 앞(최대 RO_ACCESS_MAX 건)."""
    try:
        n = int(limit)
    except (TypeError, ValueError):
        n = RO_ACCESS_DEFAULT
    n = max(1, min(n, RO_ACCESS_MAX))
    out = []
    try:
        with open(ro_access_log_path(), encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except Exception:  # noqa: BLE001
                    continue
                if isinstance(rec, dict):
                    out.append(rec)
    except FileNotFoundError:
        return []
    except Exception:  # noqa: BLE001
        return []
    return list(reversed(out[-n:]))
