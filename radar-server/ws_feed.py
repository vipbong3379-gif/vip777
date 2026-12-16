"""⚡ 키움 WebSocket 실시간 시세(`0B` 주식체결) 수신 + 실시간 1분봉 빌더.

`🤖 자동매매`가 3분마다 REST 차트를 다시 받는 대신, 장중에 흘러오는 **체결 틱**로
1분봉을 직접 만들고 그 자리에서 짝선 돌파를 판정할 수 있게 해 주는 모듈이다.

연결 규격 (키움 REST API 실시간시세)
  · URL    `wss://api.kiwoom.com:10000/api/dostk/websocket` (모의: mockapi 호스트)
  · 로그인 `{"trnm": "LOGIN", "token": access_token}` → `trnm=LOGIN`, `return_code=0`
  · PING   받은 JSON 을 **그대로 echo** (websockets.connect(ping_interval=None))
  · 등록   `{"trnm": "REG", "grp_no": "1", "refresh": "1",
             "data": [{"item": [...], "type": ["0B"]}]}` — **그룹 1개에 100종목까지**
           세션 전체 한도는 200종목 → `grp_no` "1"(앞 100) · "2"(다음 100)로 나눠 등록한다.
           해제는 같은 `grp_no` 로 `REMOVE` — 그룹마다 따로 보낸다(`split_groups()`/`group_id()`).
  · 수신   `trnm=REAL`, `data[].values` 의 FID:
             `20` 체결시간 HHmmss · `10` 현재가 · `12` 등락률 · `15` 단건 거래량
             `13` 누적거래량 · `14` 누적거래대금(백만원)
  · 주의   등록·해지 응답에만 `return_code` 가 있고 REAL 에는 없다 → `trnm` 으로 먼저 가른다.
  · 끊기면  2→4→8→16→30초 지수 백오프로 다시 붙고, 로그인·등록을 처음부터 다시 한다.

이 모듈은 네트워크·스레드만 맡고, 판정(짝선 돌파·⚡ 초단타 안전픽)은 `trader.py` 가
`judge()` 결과를 `engine.ultra_safe_ok` 계열 규칙에 그대로 넣어 한다.
`judge(completed_only=True)`(**기본**)는 **직전까지 마감된 봉만** 넘긴다 — `refresh()` 가 만드는
오늘 봉에는 지금 진행 중인 1분봉(그 반쪽으로 집계된 3·5·10분봉)이 들어 있어, 그대로 쓰면
봉이 마감되기 전에 돌파를 인정해 백테스트(완성봉)보다 먼저 사게 된다(2026-12-13 패치).
**판정은 상위(큰) 분봉이 마감되는 순간** 한다 — 5분봉이 끝나면 그 창의 3분봉이 아직 진행
중이어도 기다리지 않는다(김규봉님 원칙, 2026-12-15). 진행 중인 3분봉은 `completed_bars` 가
이미 빼므로 반쪽 봉으로 사는 일은 없다.
`websockets` 가 없으면 `available()` 이 False 이고, 자동매매는 예전 REST 폴링으로 돈다.

테스트(tests/test_ws_feed.py)는 네트워크 없이 틱 파싱·1분봉·집계·판정만 직접 부른다.
"""

from __future__ import annotations

import asyncio
import bisect
import datetime as dt
import json
import os
import threading
import time
from array import array

import engine
import kiwoom

try:                                    # 서버에 websockets 가 없어도 앱은 떠야 한다
    import websockets                   # type: ignore
except Exception:                       # noqa: BLE001
    websockets = None

KST = engine.KST

WS_PORT = 10000
WS_PATH = "/api/dostk/websocket"
WS_PATHS = ("/api/dostk/websocket", "/api/websocket")   # 문서·구현마다 경로 표기가 달라 둘 다 시도
DEFAULT_HOST = "wss://api.kiwoom.com"

# ── 실시간 등록 한도 — 키움은 **그룹(grp_no) 1개 = 100종목**, **세션 전체 200종목**이다.
#    그래서 100개를 넘으면 그룹을 하나 더 열어("1"·"2") 나눠 등록·해제한다(2026-12-14 C1).
#    그룹 순서는 `trader` 가 정한다 — 코스피 100(그룹1) + 코스닥 100(그룹2) 로 넣으면 그대로 따라간다.
GROUP_SIZE = 100                    # REG/REMOVE 1회 = 그룹 1개 = 100종목
GROUP_IDS = ("1", "2")              # grp_no — 세션 전체 200 = 100 × 2
MAX_CODES = GROUP_SIZE * len(GROUP_IDS)     # 200 (전체 실시간 한도)
BACKOFF_MIN = 2.0
BACKOFF_MAX = 30.0
# 체결시간이 벽시계와 이만큼(초) 넘게 어긋나면 그 시간을 버린다 — 2026-12-15 한진칼 사고
MAX_TICK_SKEW_S = 120.0
# 틱은 오는데 1분봉이 이만큼(분) 안 늘면 시계가 멈춘 것으로 보고 판정을 보류한다
STALE_BAR_MIN = 5
# refresh() 가 오늘 봉을 갈아 끼우기 전에 보는 '구멍' — REST 오늘 봉이 이만큼(분) 비면 보존한다
#  (5분봉 2칸 = 10분 · 장 시작 직후 정상 1봉은 그보다 짧아 걸리지 않는다)
REFRESH_HOLE_MIN = 10
# 1분봉과 REST 봉을 '같은 시각'으로 볼지 — 봉 하나가 덮는 분(min)
REFRESH_SLOT_MIN = 5

# 분봉별로 들고 있을 최대 봉 수 — 메모리(512MB 서버)와 8가중 이평선 깊이의 균형
#  3·5분은 🧱 장기 5선(111~555)을 계산해야 해서 **555봉 이상**이 필요하다(상한 600봉).
MAX_BARS = {1: 900, 3: 600, 5: 600, 10: 400, 15: 400, 30: 1200, 60: 400}
#  30분봉 1200 — 🚀 감사 `A99S15` 가 30분 장기 4선(111·333·666·**999**)을 요구한다.
#  (2026-12-17) 400봉으로는 999선이 없어 신호를 판정할 수 없다. 200종목 기준 약 8MB.
#  장기 5선(111~555) 판정에 필요한 봉 수 — 프리로드는 이보다 많은 봉을 받아 와야 한다
LONG5_MIN_BARS = engine.LONG5_MIN_BARS
TF_OF_TIC = {"1": 1, "3": 3, "5": 5, "10": 10, "15": 15, "30": 30, "60": 60}
AGGREGATE_TFS = (3, 5, 10, 15, 30, 60)   # 1분봉에서 다시 집는 상위 분봉


# =============================================================== 작은 순수 함수
def ws_url(base=None, path=None):
    """`https://api.kiwoom.com` → `wss://api.kiwoom.com:10000/api/dostk/websocket`.

    `KIWOOM_WS_URL` 환경변수가 있으면 그 주소를 그대로 쓴다(로컬 가짜 서버 시험용).
    """
    override = str(os.environ.get("KIWOOM_WS_URL") or "").strip()
    if override:
        return override, "ws" if override.startswith("ws://") else "wss", ""
    b = str(base or DEFAULT_HOST).strip().rstrip("/")
    if not b:
        b = DEFAULT_HOST
    if b.startswith("ws://") or b.startswith("wss://"):
        host = b.split("://", 1)[1].split("/", 1)[0].split(":")[0]
    else:
        host = b.split("://", 1)[-1].split("/", 1)[0].split(":")[0]
    if not host:
        host = "api.kiwoom.com"
    # 실시간은 운영·모의 모두 wss + 10000 포트 (모의는 mockapi.kiwoom.com)
    return f"wss://{host}:{WS_PORT}{path or WS_PATH}", "wss", host


def candidate_urls(base=None):
    """문서 표기가 갈리는 실시간 경로를 순서대로 — 404 면 다음 것으로 넘어간다."""
    if os.environ.get("KIWOOM_WS_URL"):
        return [ws_url(base)[0]]
    urls = []
    for p in WS_PATHS:
        u, _s, _h = ws_url(base, p)
        if u not in urls:
            urls.append(u)
    return urls


def backoff(attempt):
    """재접속 대기 — 2, 4, 8, 16, 30, 30…초."""
    n = max(0, int(attempt))
    return min(BACKOFF_MAX, BACKOFF_MIN * (2 ** min(n, 5)))


def group_id(index):
    """0부터 세는 순번 → `grp_no`. 0~99 → "1", 100~199 → "2"(넘치면 마지막 그룹)."""
    i = max(0, int(index))
    return GROUP_IDS[min(i // GROUP_SIZE, len(GROUP_IDS) - 1)]


def split_groups(codes):
    """코드 목록 → `{"1": [앞 100], "2": [다음 100]}` — 등록·해제할 그룹 묶음.

    목록 **순서**가 곧 그룹이다(최대 200개). 그래서 부르는 쪽(`trader._ws_desired`)이
    순서를 정하면 그룹도 따라간다 — 코스피 상위 100을 앞에, 코스닥 상위 100을 뒤에 두면
    그룹 1 = 코스피, 그룹 2 = 코스닥이 된다.
    """
    out = {g: [] for g in GROUP_IDS}
    for i, c in enumerate(list(codes or [])[:MAX_CODES]):
        out[group_id(i)].append(c)
    return out


def tick_epoch(hhmmss, now=None, max_skew=None):
    """`20` 체결시간 `HHmmss` → 오늘(KST) 그 시각의 epoch 초. 이상하면 현재 시각.

    🕰️ **벽시계와 `max_skew` 초 넘게 어긋난 체결시간은 버리고 지금 시각을 쓴다.**
    2026-12-15 한진칼 사고: 체결시간(`20`)이 08:30 대에 멈춘 채 가격·거래량만 37분
    갱신돼, 1분봉이 08:30 한 개로 붙고 5·3분봉도 08:30 한 개가 됐다. 그 봉의 종가가
    실시간 가격(178,400)을 따라가 `day_break_check` 가 차트에 없는 '08:30 첫 돌파'를
    인정해 09:07:58 오매수가 났다. 틱은 도착 즉시 처리되므로 1~2분을 넘는 과거 시각은
    신뢰할 수 없다 — 그때는 **벽시계**로 봉을 만드는 편이 안전하다.
    """
    now = now or dt.datetime.now(KST)
    wall = int(now.timestamp())
    lim = MAX_TICK_SKEW_S if max_skew is None else max_skew
    s = str(hhmmss or "").strip()
    if len(s) == 6 and s.isdigit():
        h, m, sec = int(s[0:2]), int(s[2:4]), int(s[4:6])
        if 0 <= h < 24 and 0 <= m < 60 and 0 <= sec < 60:
            t = int(now.replace(hour=h, minute=m, second=sec, microsecond=0).timestamp())
            if not lim or lim <= 0 or abs(t - wall) <= float(lim):
                return t
    return wall


def day_start(ts):
    """그 시각이 속한 KST 날짜의 00:00 epoch 초."""
    d = dt.datetime.fromtimestamp(int(ts), KST)
    return int(d.replace(hour=0, minute=0, second=0, microsecond=0).timestamp())


def parse_tick(row, now=None):
    """REAL `data[]` 한 줄(0B) → 틱 dict. 다른 type 이거나 값이 없으면 None.

    반환: {code, price, chg, vol, acc_vol, tv_eok, time, ts}
      vol    — 이번 체결 수량(부호 없는 절대값)
      tv_eok — 누적거래대금 **억원** (`14` 는 백만원 단위라 100 으로 나눈다)
    """
    if not isinstance(row, dict):
        return None
    if str(row.get("type") or "").strip() != "0B":
        return None
    code = kiwoom.clean_code(row.get("item"))
    vals = row.get("values")
    if not code or not isinstance(vals, dict):
        return None
    price = kiwoom.num(vals.get("10"))
    if price is None or price <= 0:
        return None
    vol = kiwoom.num(vals.get("15"))
    acc = kiwoom.num(vals.get("13"))
    tv = kiwoom.num(vals.get("14"))
    return {
        "code": code,
        "price": float(price),
        "chg": kiwoom.num(vals.get("12")),
        "vol": abs(float(vol)) if vol is not None else 0.0,
        "acc_vol": float(acc) if acc is not None else None,
        "tv_eok": (float(tv) / 100.0) if tv is not None else None,   # 백만원 → 억원
        "time": str(vals.get("20") or "").strip(),
        "ts": tick_epoch(vals.get("20"), now),
    }


def resample(rows1, span_min):
    """1분봉 → n분봉. KST(UTC+9=540분)가 3·5·10·15·30·60 의 배수라 epoch 격자와 일치한다."""
    span = max(60, int(span_min) * 60)
    out = []
    key = None
    for b in rows1 or []:
        k = int(b["t"]) - (int(b["t"]) % span)
        if k != key:
            out.append({"t": k, "o": b["o"], "h": b["h"], "l": b["l"], "c": b["c"], "v": b["v"]})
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


# ==================================================================== 봉 저장소
class Series:
    """한 종목·한 분봉의 OHLCV — 512MB 서버를 위해 `array('d')` 로 촘촘히 담는다.

    `rows()` 는 매번 dict 사본을 만들어 준다(engine 이 dict 를 기대한다).
    돌려준 dict 를 고치지 말 것 — 저장소와 무관한 사본이다.
    """

    __slots__ = ("tf", "max_bars", "t", "o", "h", "l", "c", "v")

    def __init__(self, tf, max_bars=None):
        self.tf = int(tf)
        self.max_bars = int(max_bars or MAX_BARS.get(self.tf, 400))
        self.t = array("d")
        self.o = array("d")
        self.h = array("d")
        self.l = array("d")
        self.c = array("d")
        self.v = array("d")

    def __len__(self):
        return len(self.t)

    def clear(self):
        for a in (self.t, self.o, self.h, self.l, self.c, self.v):
            del a[:]

    def last_t(self):
        return int(self.t[-1]) if self.t else 0

    def last_close(self):
        return float(self.c[-1]) if self.c else 0.0

    def _push(self, b):
        self.t.append(float(int(b["t"])))
        self.o.append(float(b["o"]))
        self.h.append(float(b["h"]))
        self.l.append(float(b["l"]))
        self.c.append(float(b["c"]))
        self.v.append(float(b["v"] or 0.0))

    def extend(self, bars):
        for b in bars or []:
            try:
                self._push(b)
            except (KeyError, TypeError, ValueError):
                continue
        self.trim()

    def trim(self):
        over = len(self.t) - self.max_bars
        if over > 0:
            for a in (self.t, self.o, self.h, self.l, self.c, self.v):
                del a[:over]

    def append_bar(self, t, o, h, l, c, v=0.0):
        self._push({"t": t, "o": o, "h": h, "l": l, "c": c, "v": v})
        if len(self.t) > self.max_bars:
            self.trim()

    def update_last(self, price, vol):
        """마지막 봉에 체결 하나를 반영 — 고가·저가·종가·거래량."""
        i = len(self.c) - 1
        if i < 0:
            return
        if price > self.h[i]:
            self.h[i] = price
        if price < self.l[i]:
            self.l[i] = price
        self.c[i] = price
        self.v[i] += float(vol or 0.0)

    def drop_from(self, ts):
        """`ts` 이후(포함) 봉을 버린다 — 오늘 봉을 실시간 봉으로 갈아 끼울 때."""
        i = bisect.bisect_left(self.t, float(ts))
        if i < len(self.t):
            for a in (self.t, self.o, self.h, self.l, self.c, self.v):
                del a[i:]

    def rows(self):
        return [{"t": int(self.t[i]), "o": self.o[i], "h": self.h[i],
                 "l": self.l[i], "c": self.c[i], "v": self.v[i]}
                for i in range(len(self.t))]

    def recent_closes(self, n):
        return [self.c[i] for i in range(max(0, len(self.c) - n), len(self.c))]


class Book:
    """한 종목의 실시간 봉 묶음 + 마지막 틱 정보 + 일봉 배열."""

    def __init__(self, code):
        self.code = str(code)
        self.series = {tf: Series(tf) for tf in (1, 3, 5, 10, 15, 30, 60)}
        self.daily = []                 # [{"t","o","h","l","c","v"}] 최근 120일
        self.daily_align = None         # rev / fwd / mix / None
        self.daily_gap_pct = None       # 🛡️ 최근 10봉 저가 / 앞 50봉 전저점 - 1 (%)
        self.daily_support = None       # 🛡️ 바닥지지(-1.5%) True/False/None(판정 불가)
        self.price = None
        self.chg = None
        self.tv_eok = None
        self.tick_at = 0.0
        self.tick_hms = ""
        self.acc_vol = None
        # 🛡️ refresh() 가 오늘 봉을 집계해 둔 날(day_start) — 그 전에는 series[tf] 의 오늘 봉이
        #    REST 프리로드 그대로다(진실). REST 를 다시 심으면(seed) None 으로 되돌린다.
        self._agg_day = 0
        self.refresh_guard = ""        # 마지막 refresh() 가 오늘 봉 덮어쓰기를 막은 사유
        self.refresh_skips = 0         # 그렇게 REST 봉을 보존한 횟수

    # -------------------------------------------------------------- 봉 채우기
    def add_tick(self, tick, now=None):
        """틱 하나 반영 → (방금 마감된 1분봉 또는 None, 급등 신호 여부)."""
        p = float(tick["price"])
        ts = int(tick.get("ts") or time.time())
        ms = ts - (ts % 60)
        prev_high = self._recent_high()
        s1 = self.series[1]
        closed = None
        vol = self._inc_volume(tick)
        if len(s1) == 0 or ms > s1.last_t():
            if len(s1):
                closed = {"t": s1.last_t(), "o": s1.o[-1], "h": s1.h[-1],
                          "l": s1.l[-1], "c": s1.c[-1], "v": s1.v[-1]}
            s1.append_bar(ms, p, p, p, p, vol)
        elif ms == s1.last_t():
            s1.update_last(p, vol)
        # 과거 분(늦게 온 틱)은 봉을 건드리지 않고 현재가만 갱신한다
        self.price = p
        self.chg = tick.get("chg") if tick.get("chg") is not None else self.chg
        if tick.get("tv_eok") is not None:
            self.tv_eok = float(tick["tv_eok"])
        self.tick_at = time.time()
        self.tick_hms = str(tick.get("time") or "")
        hot = bool(prev_high and p > prev_high)
        return closed, hot

    def _recent_high(self):
        """직전 5개 '완성된' 1분봉의 고가 최고 — 지금 체결이 이를 넘으면 급등 신호."""
        s1 = self.series[1]
        n = len(s1)
        if n < 7:
            return None
        return max(s1.h[i] for i in range(n - 6, n - 1))

    def _inc_volume(self, tick):
        """이번 체결 수량 — 누적거래량 차이를 우선 쓰고(놓친 틱 보정), 없으면 단건 값."""
        acc = tick.get("acc_vol")
        prev = self.acc_vol
        vol = float(tick.get("vol") or 0.0)
        if acc is None:
            return vol
        acc = float(acc)
        if prev is None or acc < prev:      # 새 장 시작·리셋
            self.acc_vol = acc
            return vol
        inc = acc - prev
        self.acc_vol = acc
        return inc if inc >= 0 else vol

    # ---------------------------------------------------------------- 상위 봉
    def refresh(self, today_start_ts, now=None):
        """오늘 구간의 3·5·10·15·30·60분봉을 실시간 1분봉으로 다시 만든다.

        과거 날짜 봉은 프리로드(REST) 그대로 두고, 오늘 봉만 갈아 끼운다.
        돌려주는 값은 이번에 막은 사유(정상이면 "").

        🛡️ **1분봉이 불완전하면 REST 오늘 봉을 지우지 않는다**(2026-12-15 vip 피클 감수 ·
        한진칼 사고 2차 방어): 틱 시계가 멈추면 오늘 1분봉이 한두 개로 붕괴하는데, 그걸로
        오늘 5·3분봉을 덮어쓰면 차트에 없는 종가가 생긴다. 그래서 아래 둘 중 하나면
        **기존 REST 오늘 봉을 그대로 보존**하고 `refresh_guard` 에 사유를 남긴다
        (`Feed.judge` 가 그 사유를 보고 판정을 보류 + REST 재적재를 요청한다).
          · frozen — 틱은 살아 있는데 마지막 1분봉이 STALE_BAR_MIN 분 넘게 낡았다
          · hole   — REST 오늘 봉 중 1분봉이 전혀 덮지 못한 구간이 REFRESH_HOLE_MIN 분 이상
        한진칼 시절처럼 **틱이 아예 없는** 프리로드 직후·장 마감 뒤에는 그냥 집계한다.
        """
        now_ts = int(now if now is not None else time.time())
        today_start_ts = int(today_start_ts)
        s1 = self.series[1]
        self.refresh_guard = ""
        if len(s1) < 2:
            return ""
        i = bisect.bisect_left(s1.t, float(today_start_ts))
        rows1 = [{"t": int(s1.t[k]), "o": s1.o[k], "h": s1.h[k],
                  "l": s1.l[k], "c": s1.c[k], "v": s1.v[k]}
                 for k in range(i, len(s1))]
        if not rows1:
            return ""
        rest5 = None
        if self._agg_day != today_start_ts:        # 아직 갈아 끼우지 않았다 — 지금 오늘 봉은 REST 것
            s5 = self.series[5]
            j = bisect.bisect_left(s5.t, float(today_start_ts))
            rest5 = [int(s5.t[k]) for k in range(j, len(s5))]
        why = self._refresh_guard_reason(rows1, rest5, now_ts)
        if why:
            self.refresh_skips += 1
            self.refresh_guard = why
            return why
        for tf in AGGREGATE_TFS:
            self.series[tf].drop_from(today_start_ts)
            self.series[tf].extend(resample(rows1, tf))
        self._agg_day = today_start_ts
        return ""

    def _refresh_guard_reason(self, rows1, rest5, now_ts):
        """오늘 봉을 1분봉으로 갈아 끼우면 차트가 더 얇아지는가 — 사유(문자열) 또는 "".

        `rows1` 은 오늘 1분봉, `rest5` 는 아직 갈아 끼우지 않은 REST 오늘 5분봉의 시각 목록.
        틱이 살아 있지 않으면(프리로드 직후·장 마감·구독 직후) 알 수 없으므로 막지 않는다.
        """
        if not self.tick_at or (now_ts - float(self.tick_at)) > 90.0:
            return ""
        last = int(rows1[-1]["t"])
        if (now_ts - last) >= STALE_BAR_MIN * 60:
            return "frozen"             # 틱은 오는데 1분봉이 안 늘어난다 — 한진칼 08:30
        if not rest5:
            return ""
        cover = {int(b["t"]) - int(b["t"]) % (REFRESH_SLOT_MIN * 60) for b in rows1}
        run, hole = 0, 0
        for t in rest5:
            k = int(t) - int(t) % (REFRESH_SLOT_MIN * 60)
            if k + REFRESH_SLOT_MIN * 60 > now_ts:
                continue                # 아직 진행 중인 REST 봉은 반쪽이라 봐준다
            if k in cover:
                run = 0
                continue
            run += REFRESH_SLOT_MIN
            hole = max(hole, run)
        if hole >= REFRESH_HOLE_MIN:
            return "hole"               # REST 오늘 봉이 1분봉보다 촘촘하다 — 덮어쓰면 사라진다
        return ""

    def prev_close(self):
        """전일 종가 — 틱 등락률(12)에서 역산, 없으면 일봉 마지막 종가."""
        if self.price and self.chg is not None:
            try:
                d = 1.0 + float(self.chg) / 100.0
                if d > 0:
                    return round(float(self.price) / d, 2)
            except (TypeError, ValueError):
                pass
        if self.daily:
            return float(self.daily[-1].get("c") or 0.0) or None
        return None


# ====================================================================== 피드
class Feed:
    """WebSocket 수신 스레드 + 종목별 봉 저장소. 프로세스에 하나만 둔다."""

    def __init__(self):
        self._lock = threading.RLock()
        self._books = {}
        self._desired = []
        self._subscribed = []                        # 등록된 코드(그룹1 + 그룹2 순서)
        self._groups = {g: [] for g in GROUP_IDS}    # grp_no -> 등록된 코드(그룹별 추적)
        self._code_group = {}                        # code -> grp_no (틱 그룹 집계용)
        self._group_ticks = {g: 0 for g in GROUP_IDS}
        self._ticks = 0
        self._day = ""
        self._last_tick_at = ""
        self._last_tick_ts = 0.0
        self._state = "off"
        self._error = ""
        self._connects = 0
        self._drops = 0
        self._token_fn = None
        self._base = None
        self._thread = None
        self._loop = None
        self._ws = None
        self._sub_evt = None
        self._stop = threading.Event()
        self.on_tick = None             # (code, tick, hot) — 수 초 안에 끝나야 한다
        self.on_minute = None           # (code, closed_bar)
        self.on_stale = None            # (code) — 봉이 멈춘 종목의 REST 재적재 요청
        self._stale_skips = 0           # 봉 정지로 판정을 보류한 횟수(진단용)
        self._stale_reason = ""         # 마지막 보류 사유(frozen·hole)

    # ------------------------------------------------------------- 준비 상태
    @staticmethod
    def available():
        return websockets is not None

    def configure(self, token_fn, base=None):
        """토큰 발급 함수 `(force=False) -> str` 와 REST base(호스트 추출용)."""
        self._token_fn = token_fn
        self._base = base

    def start(self):
        if not self.available():
            with self._lock:
                self._state = "off"
                self._error = "websockets 패키지가 없습니다"
            return False
        with self._lock:
            if self._thread and self._thread.is_alive():
                return True
            self._stop.clear()
            self._state = "connecting"
            self._error = ""
            self._thread = threading.Thread(target=self._thread_main, daemon=True,
                                            name="ws-feed")
            self._thread.start()
        return True

    def stop(self, wait=3.0):
        self._stop.set()
        loop, ws = self._loop, self._ws
        try:
            if loop and ws is not None:
                asyncio.run_coroutine_threadsafe(ws.close(), loop)
        except Exception:               # noqa: BLE001
            pass
        t = self._thread
        if t and t.is_alive() and wait:
            t.join(timeout=wait)
        self._set_subs({})              # 그룹 1·2 등록 상태도 함께 비운다
        with self._lock:
            self._state = "off"

    # ------------------------------------------------------------- 구독 목록
    def set_codes(self, codes):
        """구독할 6자리 코드 목록(최대 200 = 그룹 2개 × 100). 바뀐 만큼만 REG/REMOVE 로 반영한다."""
        want, seen = [], set()
        for c in codes or []:
            c = kiwoom.clean_code(c)
            if c and c not in seen:
                seen.add(c)
                want.append(c)
        want = want[:MAX_CODES]
        with self._lock:
            if want == self._desired:
                return
            self._desired = want
            evt, loop = self._sub_evt, self._loop
        if evt is not None and loop is not None:
            try:
                loop.call_soon_threadsafe(evt.set)
            except Exception:           # noqa: BLE001
                pass

    def codes(self):
        with self._lock:
            return list(self._desired)

    def subscribed(self):
        with self._lock:
            return list(self._subscribed)

    def groups(self):
        """그룹별 등록 현황 `{"1": [코드…], "2": [코드…]}` (사본)."""
        with self._lock:
            return {g: list(v) for g, v in self._groups.items()}

    def _set_subs(self, groups):
        """그룹별 등록 상태를 한 번에 갈아 끼운다(flat 목록·코드→그룹 표도 함께)."""
        with self._lock:
            self._groups = {g: list(groups.get(g) or []) for g in GROUP_IDS}
            flat = [c for g in GROUP_IDS for c in self._groups[g]]
            self._subscribed = flat
            self._code_group = {c: g for g in GROUP_IDS for c in self._groups[g]}
            return flat

    # --------------------------------------------------------------- 봉 심기
    def _book(self, code):
        code = kiwoom.clean_code(code)
        b = self._books.get(code)
        if b is None:
            b = self._books[code] = Book(code)
        return b

    def seed(self, code, tic, bars):
        """프리로드한 과거 봉을 심는다. `tic` 은 `1`·`5`·`15`·`60` 같은 문자열."""
        tf = TF_OF_TIC.get(str(tic))
        if tf is None:
            return
        code = kiwoom.clean_code(code)
        if not code:
            return
        with self._lock:
            bk = self._book(code)
            bk.series[tf].clear()
            bk.series[tf].extend(bars or [])
            if tf in AGGREGATE_TFS:
                bk._agg_day = 0      # REST 봉을 다시 심었다 — 오늘 봉의 진실이 REST 로 돌아간다

    def derive(self, code):
        """1분봉→3분, 5분→10분, 15분→30분봉을 engine 과 같은 규칙으로 집계한다."""
        code = kiwoom.clean_code(code)
        with self._lock:
            b = self._books.get(code)
            if b is None:
                return
            if len(b.series[1]) >= 30 and len(b.series[3]) < 30:
                b.series[3].extend(engine.aggregate3(b.series[1].rows()))
            if len(b.series[5]) >= 30 and len(b.series[10]) < 30:
                b.series[10].extend(engine.aggregate10(b.series[5].rows()))
            if len(b.series[15]) >= 30 and len(b.series[30]) < 30:
                b.series[30].extend(engine.aggregate2(b.series[15].rows()))

    def set_daily(self, code, bars):
        """일봉(최근 60~120개) — 일봉 배열(5·20·60일선)·바닥지지 판정에 쓴다."""
        code = kiwoom.clean_code(code)
        if not code:
            return
        rows = [b for b in (bars or []) if isinstance(b, dict) and b.get("c")]
        sup = engine.daily_support(rows)        # 오늘 봉은 완성봉이 아니라 뺀다
        with self._lock:
            b = self._book(code)
            b.daily = rows[-120:]
            b.daily_align = engine.daily_align(b.daily)["daily_align"]
            b.daily_gap_pct = sup["daily_gap_pct"]
            b.daily_support = sup["daily_support"]

    def loaded(self, code=None):
        """과거 봉이 심어진 종목 수(또는 그 종목이 준비됐는지)."""
        with self._lock:
            if code is not None:
                b = self._books.get(kiwoom.clean_code(code))
                return bool(b and len(b.series[60]) >= 30 and len(b.series[1]) >= 30)
            return sum(1 for b in self._books.values()
                       if len(b.series[60]) >= 30 and len(b.series[1]) >= 30)

    def keep_only(self, codes):
        """구독하지 않는 종목의 봉을 버린다 — 하루 종일 돌려도 메모리가 늘지 않게."""
        keep = {kiwoom.clean_code(c) for c in (codes or [])}
        keep.discard("")
        with self._lock:
            for code in [c for c in self._books if c not in keep]:
                del self._books[code]
        return len(keep)

    # ------------------------------------------------------------------- 시세
    def price(self, code):
        """마지막 체결가 → (epoch, price) 또는 None."""
        with self._lock:
            b = self._books.get(kiwoom.clean_code(code))
            if not b or not b.price:
                return None
            return b.tick_at, float(b.price)

    def last(self, code):
        with self._lock:
            b = self._books.get(kiwoom.clean_code(code))
            if not b or not b.price:
                return None
            return {"price": b.price, "chg": b.chg, "tv_eok": b.tv_eok,
                    "time": b.tick_hms, "at": b.tick_at}

    def series(self, code, tf):
        with self._lock:
            b = self._books.get(kiwoom.clean_code(code))
            return b.series[int(tf)].rows() if b else []

    def barset(self, code, tfs=(1, 3, 5, 10, 15, 30, 60), completed_only=True, now_ts=None):
        """여러 분봉을 한 번에 — 🚀 3번 전략 신호(S1·감사 3종)가 쓴다.

        `judge()` 와 같은 규칙으로 **마감된 봉만** 남긴다(반쪽 봉으로 사지 않는다).
        """
        code = kiwoom.clean_code(code)
        now_ts = int(now_ts if now_ts is not None else time.time())
        out = {}
        with self._lock:
            b = self._books.get(code)
            if b is None:
                return {int(tf): [] for tf in tfs}
            for tf in tfs:
                out[int(tf)] = b.series[int(tf)].rows()
        if completed_only:
            for tf in list(out):
                out[tf] = engine.completed_bars(out[tf], tf, now_ts)
        return out

    def daily(self, code):
        """일봉(최근 120~400봉) — D-1 배열·과열 판정용."""
        with self._lock:
            b = self._books.get(kiwoom.clean_code(code))
            return list(b.daily) if b else []

    def prev_close(self, code):
        """전일 종가(오늘 시작 기준) — 익일 09:00 갭 계산에 쓴다."""
        with self._lock:
            b = self._books.get(kiwoom.clean_code(code))
            if b is None:
                return None
            try:
                return b.prev_close()
            except Exception:           # noqa: BLE001
                return None

    # ------------------------------------------------------------------ 판정
    def judge(self, code, quick=True, completed_only=True):
        """실시간 봉으로 engine 판정 결과(scan_stock 모양)를 만든다.

        REST 재조회 없이 메모리만 쓴다. 봉이 모자라거나, `quick` 이면
        10↔5·5↔3 돌파가 **가능하지 않은 모양**(상위봉 종가가 모든 짝선 아래)일 때 None.
        100종목을 1분마다 다시 판정해도 서버가 버티도록, 값싼 사전 검사로
        가능성이 없는 종목은 6쌍 전체 계산을 건너뛴다.

        `completed_only`(기본 True) — **자동매매 판정은 마감된 봉만** 본다.
        `refresh()` 가 만든 오늘 봉에는 지금 진행 중인 1분봉(그리고 그 반쪽 봉으로
        집계된 3·5·10…분봉)이 들어 있어, 그대로 쓰면 봉이 마감되기 전에 돌파를
        인정하게 된다(실전만 먼저 사는 휩소). `bar_start + tf*60 <= now` 인 봉만 남긴다.
        🕰️ 판정은 **상위(큰) 봉이 마감되는 순간** 한다 — 5분봉이 끝나면 그 창의 3분봉이
        아직 진행 중이어도 기다리지 않는다(김규봉님 원칙, 2026-12-15). 진행 중인 하위 봉은
        `completed_bars` 가 이미 빼므로 반쪽 봉으로 사지 않는다. 창 정렬 대기(`window_ready`)는
        4d4f3d4 에서 넣었다가 이 원칙에 따라 **제거**했다.
        """
        code = kiwoom.clean_code(code)
        if not code:
            return None
        now_ts = int(time.time())
        with self._lock:
            b = self._books.get(code)
            if b is None or len(b.series[1]) < 30:
                return None
            where = day_start(now_ts)
            b.refresh(where, now_ts)
            guarded = b.refresh_guard
            data = {tf: b.series[tf].rows() for tf in (1, 3, 5, 10)}
            price = b.price
            chg = b.chg
            tv_eok = b.tv_eok
            prev = b.prev_close()
            daily_align = b.daily_align
            daily_gap = b.daily_gap_pct if b.daily_gap_pct is not None \
                else engine.daily_support(b.daily)["daily_gap_pct"]
            tick_at = b.tick_at
            s1_last = int(b.series[1].last_t()) if len(b.series[1]) else 0
        if not price:
            return None
        # 🛡️ refresh() 가 오늘 봉 덮어쓰기를 막았다 — 1분봉이 불완전하다는 뜻이다. 기존 REST 봉을
        #    보존한 채로는 판정하지 않고, REST 로 오늘 봉을 다시 받아 오게 한다(한진칼 08:30 방어).
        if guarded:
            return self._stale_skip(code, guarded)
        # 🕰️ 봉 정지 감지 — 틱은 들어오는데 1분봉이 STALE_BAR_MIN 분 넘게 안 늘면
        #    '시계가 멈춘' 상태다(2026-12-15 한진칼 08:30 붕괴). 그 봉들로는 판정하지 않는다.
        if tick_at and s1_last and (now_ts - float(tick_at)) <= 90.0 \
                and (now_ts - s1_last) >= STALE_BAR_MIN * 60:
            return self._stale_skip(code)
        if completed_only:
            for tf in list(data):
                data[tf] = engine.completed_bars(data[tf], tf, now_ts)
        wm = {}
        for tf in (10, 5, 3):
            if len(data[tf]) > 20:
                wm[tf] = engine.WeightedMA(data[tf])
        if quick and not self._could_break(wm, data):
            return None
        with self._lock:
            b = self._books.get(code)
            if b is None:
                return None
            for tf in (15, 30, 60):
                data[tf] = b.series[tf].rows()
        if completed_only:
            for tf in (15, 30, 60):
                data[tf] = engine.completed_bars(data[tf], tf, now_ts)
        res = {"code": code, "source": "ws", "price": float(price),
               "prev_close": prev, "daily_align": daily_align,
               "daily_gap_pct": daily_gap,
               "daily_support": (None if daily_gap is None
                                 else engine.daily_gap_ok(daily_gap)),
               "today_tv_eok": tv_eok, "chg": chg, "errors": [],
               "last_time": time.strftime("%H:%M:%S", time.localtime(tick_at or now_ts)),
               "bars": {str(tf): len(v) for tf, v in data.items()}}
        # 🚀 C12+(2+3+4) 3·4번 — 이미 만들어 둔 10·5·3분 8가중 이평으로 팀 3선 역배열을 본다
        res["team_rev"] = engine.team_rev_from_wm(
            {"%dm" % tf: wm[tf] for tf in (10, 5, 3) if tf in wm})
        plan = (("tf_60_30", 60, 30), ("tf_30_15", 30, 15), ("tf_15_10", 15, 10),
                ("tf_10_5", 10, 5), ("tf_5_3", 5, 3), ("tf_3_1", 3, 1))
        for key, hi, lo in plan:
            bh, bl = data[hi], data[lo]
            if len(bh) <= 20 or len(bl) <= 20:
                res[key] = {"hits": [], "htf_align": None, "htf_align_low": None,
                            "ema_align_low": None, "long5_align_low": None,
                            "ma555_low": None, "dist555": None}
                continue
            for tf, rows in ((hi, bh), (lo, bl)):
                if tf not in wm and len(rows) > 20:
                    wm[tf] = engine.WeightedMA(rows)
            pairs = engine.pairs_for_tf("", hi, lo)   # 15↔10=1.5배 · 5↔3=5/3배 · 3↔1=3배
            try:
                r = engine.analyze(bh, bl, pairs=pairs, max_pair_bars=len(bl),
                                   chart_points=0, hi_min=hi, lo_min=lo,
                                   wm_high=wm.get(hi), wm_low=wm.get(lo))
            except Exception as e:      # noqa: BLE001
                res["errors"].append(f"{key}:{str(e)[:40]}")
                res[key] = {"hits": [], "htf_align": None, "htf_align_low": None,
                            "ema_align_low": None, "long5_align_low": None,
                            "ma555_low": None, "dist555": None}
                continue
            res[key] = {"hits": r["hits"], "htf_align": r["htf_align"],
                        "htf_align_low": r.get("htf_align_low"),
                        "ema_align_low": r.get("ema_align_low"),
                        "long5_align_low": r.get("long5_align_low"),
                        # ⚖️ 직하위 555선 거리(%) — 매수 차등 사이징 기준
                        "ma555_low": r.get("ma555_low"), "dist555": r.get("dist555"),
                        "best": r["best"], "bars_h": r["bars_h"], "bars_l": r["bars_l"],
                        "last_high": r["last_high"], "last_low": r["last_low"]}
        return res

    def bars5(self, code, completed_only=True, now_ts=None):
        """🛡️ 51종 점수용 **5분봉**(기본 마감봉만) — 메모리만 쓰고 네트워크를 부르지 않는다.

        `judge()` 가 돌려준 결과에는 봉이 들어 있지 않으므로, 진입 직전 점수 계산은
        이 함수로 book 에 쌓인 5분봉(최대 600봉)을 받아 쓴다.
        """
        code = kiwoom.clean_code(code)
        now_ts = int(now_ts if now_ts is not None else time.time())
        with self._lock:
            b = self._books.get(code)
            if b is None or len(b.series[5]) < 60:
                return []
            rows = b.series[5].rows()
        if completed_only:
            rows = engine.completed_bars(rows, 5, now_ts)
        return rows

    def _stale_skip(self, code, why="frozen"):
        """봉이 불완전한 종목의 판정을 보류하고 REST 재적재를 요청한다 → 항상 None.

        `why` 는 진단용 사유 — `frozen`(1분봉 정지) · `hole`(오늘 봉이 REST 보다 얇다).
        후크 `on_stale` 은 수 초 안에 끝나야 한다(받는 쪽에서 큐에 넣고 바로 돌아온다).
        """
        with self._lock:
            self._stale_skips += 1
            self._stale_reason = str(why or "frozen")
        cb = self.on_stale
        if cb is not None:
            try:
                cb(code)
            except Exception:           # noqa: BLE001 — 재적재 실패가 판정 전체를 막지 않는다
                pass
        return None

    @staticmethod
    def _could_break(wm, data):
        """10↔5·5↔3(안전픽 트리거) 돌파가 나올 수 있는 모양인지 싼 값으로 먼저 본다.

        상위봉 종가가 짝선(11~555) 어느 하나라도 위에 있어야 `over` 가 되고,
        그게 아니면 14쌍 전부 계산해도 포착은 0이다.
        """
        highs = [n for n, _n2 in engine.PAIRS]   # 상위 11~555 는 모든 짝이 같다
        for tf in (10, 5, 3):
            w = wm.get(tf)
            rows = data.get(tf) or []
            if w is None or not rows:
                continue
            last = rows[-1]["c"]
            for n in highs:
                v = w.ma(n)
                if v is not None and last >= v:
                    return True
        return False

    # ------------------------------------------------------------------ 상태
    def status(self):
        with self._lock:
            return {
                "available": self.available(),
                "state": self._state if self.available() else "off",
                "connected": bool(self._state == "live"),
                "subscribed": len(self._subscribed),
                "want": len(self._desired),
                "groups": {g: len(self._groups.get(g) or []) for g in GROUP_IDS},
                "group_ticks": {g: int(self._group_ticks.get(g) or 0) for g in GROUP_IDS},
                "group_size": GROUP_SIZE,
                "max_codes": MAX_CODES,
                "ticks": int(self._ticks),
                "last_tick_at": self._last_tick_at,
                "last_tick_ts": float(self._last_tick_ts),   # 감시 API 의 틱 경과(초)용
                "error": self._error,
                "connects": self._connects,
                "drops": self._drops,
                "books": len(self._books),
                "stale_skips": int(self._stale_skips),
                "stale_reason": self._stale_reason,
            }

    # =========================================================== asyncio 쪽
    def _thread_main(self):
        try:
            asyncio.run(self._main())
        except Exception as e:          # noqa: BLE001
            with self._lock:
                self._error = f"{type(e).__name__}: {str(e)[:120]}"
        finally:
            self._set_subs({})
            with self._lock:
                self._state = "off"

    async def _main(self):
        self._loop = asyncio.get_running_loop()
        self._sub_evt = asyncio.Event()
        attempt = 0
        urls = candidate_urls(self._base)
        idx = 0
        while not self._stop.is_set():
            try:
                with self._lock:
                    self._state = "connecting"
                await self._session(urls[idx % len(urls)])
                attempt = 0
            except asyncio.CancelledError:
                raise
            except Exception as e:      # noqa: BLE001
                msg = f"{type(e).__name__}: {str(e)[:140]}"
                with self._lock:
                    self._error = msg
                    self._drops += 1
                if "404" in str(e) or "InvalidStatus" in type(e).__name__:
                    idx += 1            # 경로 표기가 다른 서버 — 다음 후보로
                    attempt = 0
            finally:
                self._ws = None
                self._set_subs({})          # 끊기면 그룹 1·2 를 처음부터 다시 등록한다
                with self._lock:
                    if self._state != "off":
                        self._state = "connecting"
            if self._stop.is_set():
                break
            await self._sleep(backoff(attempt))
            attempt = min(attempt + 1, 5)

    async def _sleep(self, seconds):
        end = time.time() + float(seconds)
        while time.time() < end and not self._stop.is_set():
            await asyncio.sleep(min(0.25, max(0.01, end - time.time())))

    async def _session(self, url):
        if websockets is None:
            raise RuntimeError("websockets 없음")
        if self._token_fn is None:
            raise RuntimeError("토큰 발급 함수가 없습니다")
        token = await asyncio.to_thread(self._token_fn, False)
        token = str(token or "").strip()
        if not token:
            raise RuntimeError("키움 토큰이 비었습니다")
        async with websockets.connect(url, ping_interval=None, open_timeout=12,
                                      close_timeout=3, max_size=8 * 1024 * 1024) as ws:
            self._ws = ws
            await ws.send(json.dumps({"trnm": "LOGIN", "token": token}, ensure_ascii=False))
            await self._wait_login(ws)
            self._set_subs({})              # 새 세션 — 두 그룹 모두 처음부터 등록
            with self._lock:
                self._state = "live"
                self._error = ""
                self._connects += 1
            self._sub_evt.clear()
            sub_task = asyncio.create_task(self._sub_loop(ws))
            try:
                if self._desired:
                    await self._sync_subs(ws)
                while not self._stop.is_set():
                    raw = await ws.recv()
                    self._handle_raw(raw, ws)
            finally:
                sub_task.cancel()

    async def _wait_login(self, ws):
        while True:
            raw = await asyncio.wait_for(ws.recv(), timeout=12)
            msg = _loads(raw)
            if str(msg.get("trnm") or "").upper() != "LOGIN":
                continue
            rc = _int(msg.get("return_code"), 0)
            if rc:
                raise RuntimeError(f"LOGIN 거부 {rc}: {str(msg.get('return_msg') or '')[:80]}")
            return

    async def _sub_loop(self, ws):
        while True:
            await self._sub_evt.wait()
            self._sub_evt.clear()
            try:
                await self._sync_subs(ws)
            except Exception as e:      # noqa: BLE001
                with self._lock:
                    self._error = f"등록 실패: {str(e)[:100]}"
                raise

    async def _sync_subs(self, ws):
        """원하는 목록과 등록된 목록의 차이만 **그룹별로** REG / REMOVE 로 보낸다.

        그룹 1개 = 100종목 · 세션 전체 200종목이 키움 한도라, 앞 100개는 `grp_no="1"`,
        다음 100개는 `grp_no="2"` 로 나눠 보낸다. 한 그룹에 변화가 없으면 그 그룹은
        아무것도 보내지 않는다(불필요한 해제·재등록으로 틱이 끊기지 않게).
        """
        with self._lock:
            want = list(self._desired)
            have = {g: list(v) for g, v in self._groups.items()}
        want_g = split_groups(want)
        for g in GROUP_IDS:
            have_set, want_set = set(have.get(g) or []), set(want_g[g])
            rem = [c for c in (have.get(g) or []) if c not in want_set]
            add = [c for c in want_g[g] if c not in have_set]
            for i in range(0, len(rem), GROUP_SIZE):       # 그룹 1회 100종목 한도
                await ws.send(json.dumps({"trnm": "REMOVE", "grp_no": g,
                                          "data": [{"item": rem[i:i + GROUP_SIZE],
                                                    "type": ["0B"]}]},
                                         ensure_ascii=False))
            for i in range(0, len(add), GROUP_SIZE):
                await ws.send(json.dumps({"trnm": "REG", "grp_no": g, "refresh": "1",
                                          "data": [{"item": add[i:i + GROUP_SIZE],
                                                    "type": ["0B"]}]},
                                         ensure_ascii=False))
        self._set_subs(want_g)

    # --------------------------------------------------------------- 수신 루프
    def _handle_raw(self, raw, ws):
        msg = _loads(raw)
        if not isinstance(msg, dict):
            return
        trnm = str(msg.get("trnm") or "").upper()
        if trnm == "PING":
            try:
                ws.send_nowait(raw if isinstance(raw, str) else raw.decode("utf-8", "ignore"))
            except Exception:           # noqa: BLE001
                # send_nowait 가 막히면(백프레셔) 이벤트 루프에 예약해 그대로 돌려보낸다
                loop = self._loop
                if loop is not None:
                    loop.create_task(ws.send(_text(raw)))
            return
        if trnm in ("LOGIN", "REG", "REMOVE"):
            rc = _int(msg.get("return_code"), 0)
            if rc:
                g = str(msg.get("grp_no") or "").strip()
                with self._lock:
                    self._error = (f"{trnm}{' 그룹 ' + g if g in GROUP_IDS else ''} 오류 {rc}: "
                                   f"{str(msg.get('return_msg') or '')[:80]}")
            return
        if trnm != "REAL":
            return
        self._handle_real(msg)

    def _handle_real(self, msg):
        events, closed_events = [], []
        now = dt.datetime.now(KST)
        day = now.strftime("%Y-%m-%d")
        with self._lock:
            if self._day != day:
                self._day = day
                self._ticks = 0
                self._group_ticks = {g: 0 for g in GROUP_IDS}
            for row in msg.get("data") or []:
                t = parse_tick(row, now)
                if not t:
                    continue
                b = self._book(t["code"])
                closed, hot = b.add_tick(t, now)
                self._ticks += 1
                g = self._code_group.get(t["code"])
                if g:
                    self._group_ticks[g] = self._group_ticks.get(g, 0) + 1
                self._last_tick_at = now.strftime("%H:%M:%S")
                self._last_tick_ts = time.time()
                events.append((t["code"], t, hot))
                if closed is not None:
                    closed_events.append((t["code"], closed))
        cb_t, cb_m = self.on_tick, self.on_minute
        if cb_t:
            for code, t, hot in events:
                try:
                    cb_t(code, t, hot)
                except Exception:       # noqa: BLE001
                    pass
        if cb_m:
            for code, bar in closed_events:
                try:
                    cb_m(code, bar)
                except Exception:       # noqa: BLE001
                    pass


def _loads(raw):
    try:
        if isinstance(raw, (bytes, bytearray)):
            raw = raw.decode("utf-8", "ignore")
        return json.loads(raw)
    except Exception:                   # noqa: BLE001
        return {}


def _text(raw):
    return raw if isinstance(raw, str) else raw.decode("utf-8", "ignore")


def _int(v, default=0):
    try:
        return int(v)
    except (TypeError, ValueError):
        return default
