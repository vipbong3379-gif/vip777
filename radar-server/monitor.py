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

import hmac
import json
import os
import secrets
import threading
import time

APP_VERSION = "2026-12-18.3"          # 🌙 종가베팅(B안) — 15:20 빈 칸·통합 1.16배·익일 08:30/09:00 청산 · 📒 실전 로그 CSV · sw v42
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
    }
