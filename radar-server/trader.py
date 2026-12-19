"""🤖 자동매매 — ⚡ 초단타 안전픽 자동 진입 · 손절 · 통합장/D+1 정리 엔진.

짝선 레이더가 이미 계산하는 `engine.ultra_safe_ok`(⚡ 초단타 안전픽)가 성립한 종목만
소액으로 사고, 정해진 손절선·일일 손실한도·장마감 시각에 자동으로 정리한다.

🎯 2026-12-11 사용자 확정 최종 전략
  · 진입 필터 `⚡ 초단타 안전픽` 유지 (10↔5·5↔3 중 하나라도 첫 돌파 + 그 **직하위 8가중 3선 역배열**
    + 같은 프레임 **EMA(5·20·60) 역배열** + 15·30·60 역배열 + 등락 <+3% + 일봉 정배열 제외 + 거래대금 ≥ 3.6억).
  · **손절 기본 `-6%`** — `-3%` 는 다음날 아침 흔들림에 먼저 잘려 백테스트 승률이 떨어졌다.
  · **매매 시간대 2종** — 둘 다 19:50 장마감 정리 · 시간대별 거래소 라우팅 동일.
      `all`(기본) **08:00~20:00** — 프리마켓 08:05~08:48 · 정규장 09:00~15:18 · 애프터마켓 15:42~19:50.
      `reg_after` **09:00~20:00** — 프리장은 빼고 정규장 09:00~15:18 · 애프터마켓 15:42~19:50.
    라우팅(2026-09-14 개정 제도): 프리 NXT 만 · 정규 KRX 시장가 ·
      15:42~15:59 NXT 만(미상장 제외) · **16:00~19:50 KRX+NXT 동시** — NXT 상장은 NXT,
      미상장(삼성전자우 등)은 **KRX 최유리지정가**로 사고 판다.
    옛 값 `reg`(프리 없이 정규장만)는 `reg_after` 로 읽는다.
  · **오버나잇 규칙 기본 ON** — 장마감(`eod_exit`, 통합장 19:50)에 당일 **마이너스** 종목은 정리하고,
    **애프터장 포착 · 당일 플러스 · 🔗 도미노 2+** 종목만 다음 날(`D+1 19:50`)까지 끌고 간다.
    **D+1 장마감에는 남은 포지션을 전량 정리**해 `D+2`(백테스트 평균 -6.69%)로 넘어가지 않는다.
  · **동시 포착 우선순위** — 한 바퀴에 여러 종목이 잡히면 **진입 시점 등락률이 낮은(더 눌린) 종목부터**
    판정·매수한다(10일치 266건 시뮬: 등락률 최저 우선 D+1 +1.41% vs 거래대금 1위 +0.04%).

안전 최우선 기본값
  · 서버가 켜지면 항상 **OFF(정지)** + **🧪 가상(모의)** 모드로 시작한다.
  · 1종목 매수 금액 상한 **50만원** · 최대 보유 **10종목** — 설정에서도 이 위로 못 올린다.
  · 이미 보유 중이거나 **오늘 이미 진입한 종목**은 다시 사지 않는다(중복 매수 금지).
  · 손절 기본 **-6%** · 일일 실현손익 한도 기본 **-3만원** → 닿으면 **자동 OFF**.
  · 🎯 **익절 기본 = `+7%` 고정 전량 익절** (`exit_mode="fixed"` · 2026-12-14 확정) —
    보유 수익률이 **+7.0% 에 닿는 즉시 전량 시장가 청산**, 손절 `-6%` 는 그대로.
    `vip_exitlib.py` 의 `T70_전량` 규칙과 같다.
  · 📈 롤링(트레일링) 익절은 **코드에 그대로 살아 있다**(`exit_mode="rolling"`) — 상승장이 오면
    화면 토글로 되돌린다. **+5%** 닿으면 감시 시작 → **보유 중 최고 수익률(peak) 대비 -2%p**
    내려오면 시장가 익절(예: 고점 +8.5% → +6.5% 이하에서 청산). 시작값 0 이면 끔.
  · ⏸️ 신규 매수만 정지(`pause_new_buys`) = 매수 탐색만 멈추고 **보유 손절·익절·장마감 청산은 계속**.
  · 💰 실전(실계좌) 주문이 한 번이라도 실패하면 **즉시 자동 OFF** + 로그.
  · 🕯️ 매수 판정은 **완성봉 확정 후에만** — 진행 중인 반쪽 분봉(`bar_start + tf*60 > now`)은 뺀다.
    (2026-12-13 사용자 승인 · 백테스트(완성봉)와 실전이 같은 시점에 사도록)
  · 🧾 실전은 주문 뒤 `kt00007` 로 **실제 체결을 확인**해 체결가·체결수량으로 장부에 넣는다.
    부분 체결 → 잔량 취소 · 전량 미체결 → 취소 + 장부 미등록 · 조회 실패 → 기존 폴백(경고).
    매도도 같다 — 미체결이면 장부를 지우지 않고 다음 감시에서 다시 판다.
  · 🚨 긴급 전체 청산 = 보유 전량 시장가 매도 후 **즉시 OFF**(도미노 2+ 남기기·감시 유지 옵션).
  · 🌙 **종가베팅**(2026-12-18 · 기본 OFF · 2026-12-19 `Z-종가` 조건 교체) — 🚀 3번 전략 2슬롯 중 **빈 칸**에만 얹는 두 번째 다리.
    15:19 판정(등락 +4~+12% · 고가 98% 이상 · 통합 거래대금 1.0배 단독 · 과열 제외 · D-1 코스닥 5일선 위)
    → **15:20~15:29 장 마감 동시호가 매수**(`kt10000` KRX 시장가) → 15:31 미체결 취소·슬롯 원복
    → **익일 08:30~08:55 장전 동시호가 매도**(`kt10001` KRX · `trde_tp="3"`, `61` 금지)
    → 09:00:10 `kt00007` 체결 확인 · 잔량은 취소 후 시장가 폴백. 금액 = 슬롯 × `cb_slot_pct`(0.5/1.0).
    보유·로그에는 `[종가베팅]` 으로 표기하고 `15:19 판정가 / 15:30 실제 매수가 / 익일 09:00 실제 매도가`를 남긴다.
  · ⚖️ **매수 금액 = 짝별 금액 × 555 깊이 배율**(2026-12-15 · 기본 ON) — 직하위 분봉 555선 거리로
    `≤-7% 1.5배` · `-7~-4.7% 1.0배` · `>-4.7% 0.7배`. 555선이 없거나 스위치 OFF면 **1.0배**,
    1종목 주문 상한은 **75만원**(기본 50만×1.5). 보유·로그·체결·푸시에 `dist555`·배율을 남긴다.

🔐 실전 잠금 PIN
  · PIN 을 정하기 전에는 💰 실전 전환도, 실전 가동(ON)도 서버가 403 으로 막는다.
  · PIN 은 **솔트 + SHA-256 해시**로만 `trader.json` 에 남는다(평문·해시 모두 화면·API 에 안 보냄).
  · PIN 이 필요한 순간: ① 실전 전환 ② 실전 상태에서 ON ③ 실전 상태에서 안전 설정 변경.
  · PIN 없이 즉시 되어야 하는 것: OFF(끄기) · 🚨 긴급 전체 청산 · 🧪 가상 전환/가동.
  · 5회 연속 틀리면 60초 잠금.

이 모듈은 화면(server.py)과 분리돼 있고, 바깥 세계와 닿는 부분은 전부 훅으로 주입받는다.
    setup(client_factory=, candidates_fn=, price_fn=, scan_fn=, busy_fn=,
          fill_fn=, cancel_fn=, sleep_fn=, clock_fn=)
테스트는 훅만 가짜로 바꿔 네트워크 없이 그대로 돌린다(tests/test_trader.py · test_closed_bar_and_fill.py).
"""

from __future__ import annotations

import datetime as dt
from decimal import Decimal, ROUND_FLOOR, ROUND_HALF_UP
import hashlib
import hmac
import json
import os
import re
import secrets
import sys
import threading
import time
import traceback

import closing_bet                    # 🌙 종가베팅 — 15:20 판정·15:30 동시호가 매수·익일 09:00 시가 청산
import dart_risk                       # 🧾 재무·공시(DART) 위험 필터 — 네이버 증권 공식 JSON
import engine
import ind51                          # 🛡️ 51종 과열 차단 — 5분봉 마감봉 점수(표준 라이브러리만)
import live_log                       # 📒 실전 로그 CSV — [3번 전략]·[종가베팅] 체결 · 탈락 후보 그림자
import kiwoom
import shadow_lv2                     # 🧪 엔진 C (가상투자) — Lv.2 과최적 그림자 추적(실주문 0 · 완전 독립)
import strat3                         # 🚀 3번 전략 — 진입 4축·청산 판단(순수 함수)
import trade_journal as journal      # 📅 매매 복기 — 매수·청산 조건 스냅샷(기록 실패는 매매를 막지 않는다)
import ws_feed

KST = engine.KST

# ================================================================= 설정 기본값
DEFAULTS = {
    "budget_per_stock": 100000,     # 1종목당 매수 금액(원)
    "max_positions": 3,             # 최대 동시 보유 종목 수
    "stop_pct": -6.0,               # 손절 % (2026-12-11 확정 — -3% 는 아침 흔들림에 먼저 걸렸다)
    "session_mode": "all",          # 매매 시간대: "all" 08:00~20:00(프리 포함) | "reg_after" 09:00~20:00(프리 제외)
    "overnight_rule": True,         # 당일 마이너스는 장마감 정리 · 플러스/애프터/도미노2+ 는 D+1 까지
    "entry_start": "08:05",         # (session_mode 로 자동 결정) 매수 탐색 시작
    "entry_end": "19:50",           # (session_mode 로 자동 결정) 매수 탐색 종료
    "eod_exit": "19:50",            # (session_mode 로 자동 결정) 장마감 정리 시각
    "hold_domino_overnight": False,  # 🔗 도미노 2개 이상이면 다음 날까지 보유 (오버나잇 규칙 끔일 때만 쓰임)
    # 🎯 익절 방식 — "fixed" = 보유 수익률 +7% 도달 시 **즉시 전량** 익절(기본 · 2026-12-14 확정)
    #                "rolling" = 고점 추적 롤링(상승장용 · 나중에 화면 토글로 되돌린다)
    "exit_mode": "fixed",
    "fixed_tp_pct": 7.0,            # 🎯 고정 익절선 % — 이 값 이상이면 전량 매도(손절 -6% 는 그대로)
    "rolling_trigger_pct": 5.0,     # 📈 +5% 닿으면 롤링(트레일링) 익절 감시 시작 — 0 이면 끔
    "rolling_drop_pct": 2.0,        # 📈 고점(peak) 대비 -2.0%p 내려오면 시장가 익절
    # ⚡ C12 프리셋이 쓰는 이름 — `trail_*` 는 `rolling_*` 의 별칭(둘은 항상 같은 값으로 저장된다)
    "trail_start_pct": 5.0,         # 📈 롤링 시작 % (rolling_trigger_pct 와 같은 값)
    "trail_drop_pct": 2.0,          # 📈 고점 대비 하락 %p (rolling_drop_pct 와 같은 값)
    # ⚡ 짝별 1종목 금액 — 0 이면 `budget_per_stock` 을 쓴다(둘 다 잡히면 더 큰 금액)
    "order_krw_5_3": 0,             # 5↔3 트리거 매수 금액(원)
    "order_krw_10_5": 0,            # 10↔5 트리거 매수 금액(원)
    "skip_midday": False,           # 🕚 12:30~15:41 신규 매수 진입 차단 — 청산·손절·익절 감시는 계속
    "pause_new_buys": False,        # ⏸️ 신규 매수만 정지 — 보유 감시(손절·롤링·청산)는 유지
    "require_daily_support": True,  # 🛡️ 일봉 60봉 바닥지지(-1.5%) — 안전픽 필수 조건(기본 ON)
    "lower_long5_filter": True,     # 🧱 직하위 장기 5선(111~555) 역배열 — 안전픽 필수 조건(기본 ON)
    # ⚖️ 555 깊이 차등 사이징 — 직하위 555선 거리로 1.5배/1.0배/0.7배 (기본 ON · 2026-12-15)
    "size_555": True,
    # 🛡️ 51종 과열 차단 — 5분봉 마지막 마감봉의 51종 점수 ≤ 상한일 때만 매수 (2026-12-16)
    "score51_on": True,
    "score51_max": 22,
    # 🧾 재무·공시(DART) 위험 필터 — 연속 영업적자·유상증자·CB/BW·감사위험·사업목적 공시면 안 산다(기본 ON)
    "dart_filter": True,
    # 🌙 종가베팅 (2026-12-18 확정 `B`) — **기본 OFF**(금 12/18 에는 돌지 않는다 · 월요일부터 토글)
    "cb_enabled": False,
    "cb_slot_pct": 0.5,             # 빈 칸 비중 — 0.5 = 50%(워밍업) · 1.0 = 100%
    # 🚀 C12 업그레이드(2+3+4) — 기본 OFF(현행 8가중 원형 그대로). 🚀 C12 프리셋이 셋 다 켠다.
    "use_pc1": False,               # 2번 — PC 상한선(직전 20봉 최고가) 돌파 봉에 가중치 +1점
    "use_team_rev": False,          # 3번 — 1번팀(10·5)·0번팀(5·3) **둘 다** 8가중 3선 역배열
    "use_team_h_rev": False,        # 4번 — 하팀(10·5·3) 8가중 3선 역배열
    "daily_loss_limit": -30000,     # 일일 실현손익 한도(원) — 0 이면 끔
    "paper_cash": 500000,           # 🧪 가상 계좌 시작 예수금
    "sell_every_s": 30,             # 매도(손절) 감시 주기
    "buy_every_s": 180,             # 매수 탐색 주기
    # 🧾 주문 후 실제 체결 확인 — 짧게 폴링해 체결가·수량을 장부에 쓴다(0 = 끔 → 옛 방식)
    "fill_wait_s": 8,               # 최대 몇 초까지 체결을 기다릴까 (0~30)
    "fill_poll_s": 1.2,             # 폴링 간격(초) — 0.5~5
    "scan_per_cycle": 12,           # 매수 탐색 1회에 판정할 후보 수
    "cycle_budget_s": 150,          # 매수 탐색 1회 시간 예산
    # 📡 실시간 감시 슬롯(C1) — 키움 WebSocket 한도(그룹 100 × 2 = 200종목) 안에서 고른다
    "pool_size": 200,               # 감시 종목 수: 200(기본 · 순수 일반주 200 전부) | 100(예전 방안 C)
    "pool_mode": "market",          # 200을 채우는 방식: "market" 코스피 100 + 코스닥 100 | "top" 통합 거래대금 순
    # 🚀 3번 전략 (2026-12-17) — "v3"(주력: 2슬롯 50:50 · 익일 09:00) | "c12"(예전 짝선 초단타 · 명예의 전당)
    #   기본값을 v3 로 바꾸지 않는 이유: `strategy` 키가 없는 옛 설정 파일을 가진 서버가 재시작만으로
    #   엔진을 갈아타면 안 된다(돈이 걸린 동작 변경). 화면·프리셋은 3번 전략만 노출하고, 실제 전환은
    #   사용자가 🚀 3번 전략 세팅을 눌러 저장할 때 일어난다. — HALL_OF_FAME.md 참고
    "strategy": "c12",
    "v3_capital": 2500000,          # 🚀 3번 전략 계좌 금액(원) — 2슬롯이면 슬롯당 절반
    "v3_slots": 2,                  # 🚀 3번 전략 슬롯 수(2 = 50:50)
    "v3_tp_pct": 7.0,               # 당일 +7% 익절 (Top3 테마는 해제)
    "v3_sl_pct": -6.0,              # -6% 손절 (당일·익일 모두)
    "v3_eod_tp_pct": 2.0,           # 3번 전략 신규 — 15:25 판정 +2.0% 이상이면 15:30 종가 익절
    "v3_top3_tp_off": True,         # 당일 Top 3 테마는 +7% 익절 해제(아침까지 홀딩)
    "v3_morning_ext": True,         # 익일 갭 +1%↑ & 09:00~09:05 상승이면 09:15까지 연장
    "v3_s1": True,                  # S1 축 (5짝 교차 · 51점 무제한)
    "v3_audit": True,               # 감사 3종 축 (51점 ≤35)
    "v3_a11w60": True, "v3_c2w1": True, "v3_a99s15": True,
    "settings_version": 2,          # 설정 마이그레이션 표식 — 2 = -6%·통합장·오버나잇 규칙
}

# 🎯 익절 방식 — `fixed`(고정 +7% 전량) · `rolling`(고점 대비 트레일링)
EXIT_MODES = ("fixed", "rolling")
# 옛·다른 표기를 흡수한다 — `fixed_7`·`tp`·`target` 은 고정, `trail`·`trailing` 은 롤링
EXIT_ALIASES = {"fixed_7": "fixed", "fixed7": "fixed", "tp": "fixed", "target": "fixed",
                "trail": "rolling", "trailing": "rolling", "roll": "rolling"}

# 매매 시간대 — 모드별로 매수 창/장마감 시각이 함께 바뀐다
SESSION_MODES = ("all", "reg_after")
# 옛 이름·별칭 — `reg`(예전 정규장만)·`no_pre` 는 09:00~20:00(정규+애프터)로 안전하게 읽는다
SESSION_ALIASES = {"reg": "reg_after", "no_pre": "reg_after"}
MODE_WINDOWS = {
    # "all" = 08:00~20:00 통합장(프리 08:05~08:48 · 정규 09:00~15:18 · 애프터 15:42~19:50)
    "all": {"entry_start": "08:05", "entry_end": "19:50", "eod_exit": "19:50"},
    # "reg_after" = 09:00~20:00 정규+애프터(프리장 제외 · 정규 09:00~15:18 · 애프터 15:42~19:50)
    "reg_after": {"entry_start": "09:00", "entry_end": "19:50", "eod_exit": "19:50"},
}
# 모드별로 실제 매수하는 세션 — 거래소는 세션·종목(NXT 상장 여부)으로 `_route()` 가 정한다
MODE_SESSIONS = {
    "all": ("pre", "reg", "after"),
    "reg_after": ("reg", "after"),
}

# 애프터마켓 16:00 부터는 **KRX 도 함께 개장**(2026-09-14 개정) — NXT 미상장 종목도 살 수 있다
AFTER_BOTH_FROM = dt.time(16, 0)

# 매수 허용 창 — (이름, 시작, 끝, 기본 거래소, 화면 표기)
#   거래소는 종목별로 갈린다(NXT 상장 여부·시각) → `_route()`
ENTRY_SESSIONS = (
    ("pre", dt.time(8, 5), dt.time(8, 48), "NXT", "프리마켓 08:00~08:50"),
    ("reg", dt.time(9, 0), dt.time(15, 18), "KRX", "정규장 09:00~15:30"),
    ("after", dt.time(15, 42), dt.time(19, 50), "NXT", "애프터마켓 15:40~20:00"),
)
# 주문(청산) 가능 시간 — 매수 창보다 조금 넓게 (NXT 08:00~08:50 / KRX 09:00~15:20 / NXT·KRX 15:40~20:00)
ORDER_SESSIONS = (
    ("pre", dt.time(8, 0), dt.time(8, 50), "NXT"),
    ("reg", dt.time(9, 0), dt.time(15, 20), "KRX"),
    ("after", dt.time(15, 40), dt.time(19, 58), "NXT"),
)

# 서버가 강제하는 안전 상한 — 사용자가 설정으로도 넘을 수 없다
HARD_MAX_BUDGET = 500000
HARD_MAX_POSITIONS = 10             # 최대 동시 보유 상한(2026-12-11 5 → 10)
MIN_BUDGET = 10000
MIN_LOSS_LIMIT = -1000000
CANDIDATES_N = 200                  # 후보 풀 기본값 — 거래대금 상위 순수 일반주 200 전부를 감시한다(C1)
# 📡 감시 슬롯 — 키움 실시간 한도가 ‘그룹 1개 100 × 2그룹 = 200’이라 이 둘만 허용한다
POOL_SIZES = (100, 200)             # 200 = 기본(전체 일반주) · 100 = 예전 방안 C(100슬롯)
# 감시 목록을 채우는 방식
#   "market" — 코스피 상위 100(그룹1) + 코스닥 상위 100(그룹2) : 두 시장을 골고루
#   "top"    — 통합 거래대금 순서대로 앞 100(그룹1) + 다음 100(그룹2)
POOL_MODES = ("market", "top")
POOL_MODE_DEFAULT = "market"
CHG_MAX = engine.ULTRA_MAX_CHG      # 당일 등락 +3% 이상은 이미 오른 종목이라 건너뛴다(초단타 상한과 같은 값)
QUOTE_TTL_S = 20                    # 시세 캐시(초)
LOG_KEEP = 300                      # 메모리에 남기는 로그 최대 건수

TIME_KEYS = ("entry_start", "entry_end", "eod_exit")
BOOL_KEYS = ("hold_domino_overnight", "pause_new_buys", "overnight_rule",
             "require_daily_support", "lower_long5_filter", "size_555", "skip_midday",
             "score51_on", "dart_filter", "cb_enabled",
             "v3_top3_tp_off", "v3_morning_ext", "v3_s1", "v3_audit",
             "v3_a11w60", "v3_c2w1", "v3_a99s15",
             "use_pc1", "use_team_rev", "use_team_h_rev")
# 🚀 3번 전략 — 전략 이름·슬롯·금액
STRATEGIES = ("c12", "v3")
V3_MIN_CAPITAL, V3_MAX_CAPITAL = 100000, 100000000   # 소액 테스트 허용 — 10만원~1억원(2026-12-17)
# 🚀 C12 업그레이드(2+3+4) 스위치 — 값이 바뀌면 엔진의 PC 가중치도 같이 바뀌어야 한다
C12_PLUS_KEYS = ("use_pc1", "use_team_rev", "use_team_h_rev")
# `trail_*` ↔ `rolling_*` 별칭 — 저장·조회 어느 이름으로 와도 같은 값을 본다
TRAIL_ALIASES = (("rolling_trigger_pct", "trail_start_pct"),
                 ("rolling_drop_pct", "trail_drop_pct"))
# ⚡ 짝별 매수 금액 설정 키 — 트리거 짝 키(engine.ULTRA_TRIGGER_TFS: "5_3"·"10_5")와 짝지어 둔다
PAIR_ORDER_KEYS = {"5_3": "order_krw_5_3", "10_5": "order_krw_10_5"}
# ⚖️ 555 깊이 차등 사이징 — 직하위 분봉 555선에서 얼마나 깊이 떨어졌는지로 1종목 금액을 조절한다
#   2026-12-15 김규봉님 확정(250만 계좌 10일 시뮬: 건수·0건 일수 그대로, 수익 +27.3%)
#     · dist555 ≤ -7.0%          → 1.5배 (깊은 자리 — 40만 → 60만)
#     · -7.0% < dist555 ≤ -4.7%  → 1.0배 (기준)
#     · dist555 > -4.7%         → 0.7배 (얕은 자리 — 버리지 않고 살살)
#   555선이 없거나(봉 부족) 스위치가 OFF면 안전하게 1.0배.
SIZE555_DEEP = -7.0                 # 이 값 이하 = 깊은 자리(1.5배)
SIZE555_MID = -4.7                  # 이 값 이하 = 기준(1.0배), 그 위 = 얕은 자리(0.7배)
SIZE555_DEEP_MULT = 1.5
SIZE555_MID_MULT = 1.0
SIZE555_SHALLOW_MULT = 0.7
SIZE555_MAX = 1.5                   # 가장 큰 배수 — 1종목 주문 상한도 이만큼 넓힌다
# 🛡️ 51종 과열 차단 — 5분봉 마지막 마감봉의 51종 점수 상한(0~51)
#   2026-12-16 김규봉님 결정 — 4개월 240종목 검증: 점수 ≤ 22 만 남기면
#   계좌 +12.60% → +15.46%, MDD -366,702 → -209,749원(43% 감소)
SCORE51_MIN, SCORE51_MAX = 0, 51
# 1종목 주문 상한: 기본 50만원(설정 상한) × 최대 1.5배 = 75만원. 배수는 이 안에서만 커진다.
HARD_MAX_ORDER = int(HARD_MAX_BUDGET * SIZE555_MAX)
# 🕚 점심 게이트 — 이 시간대에는 **신규 매수만** 막는다(청산·손절·익절은 계속)
#   2026-12-14 김규봉님 요청 — 11:30~15:41 → **12:30~15:41** 로 늦춘다(오전장 마지막 한 시간을 더 쓴다)
MIDDAY_FROM = dt.time(12, 30)
MIDDAY_TO = dt.time(15, 41)
MIDDAY_NEXT = dt.time(15, 42)        # 게이트가 풀려 다시 사는 시각(애프터마켓 시작)

# ⚡ 원터치 구성 프리셋 — 화면의 버튼 한 번으로 저장되는 조합(서버가 단일 출처)
#   화면에 보이는 버튼은 🚀 `v3` 하나다. `c12`·`default` 는 **되돌리기·복구용**(화면 비노출)으로만 남긴다.
PRESETS = {
    # 🏛️ 예전 C12+ 단독 시스템(2026-12-13 ~ 12-16 · 명예의 전당) — 화면에서 내렸고 API·테스트 호환용으로만 남긴다.
    # 2026-12-13 20거래일 시뮬(C12) — 🆕 2026-12-15 현재 운용 금액으로 정렬(5↔3 40만·10↔5 25만·일일 -6만)
    #   시뮬이 프리장(08:05)까지 포함한 08:00~20:00 통합장 기준이라 session_mode 도 함께 맞춘다.
    #   🎯 2026-12-14 사용자 확정 — 익절은 **+7% 고정 전량**(롤링 값 +6%→-2%p 는 되돌리기용으로 보존).
    "c12": {"budget_per_stock": 400000, "order_krw_5_3": 400000, "order_krw_10_5": 250000,
            "daily_loss_limit": -60000,
            "exit_mode": "fixed", "fixed_tp_pct": 7.0,
            "rolling_trigger_pct": 6.0, "rolling_drop_pct": 2.0, "skip_midday": True,
            "session_mode": "all",
            # 🚀 C12 업그레이드(2+3+4) — 8가중 원형 + PC 1점 + 1·0번팀·하팀 역배열을 기본 ON
            "use_pc1": True, "use_team_rev": True, "use_team_h_rev": True},
    # 현행 기본 — 15만원 균등 · 짝별 금액 없음 · 🎯 +7% 고정 전량 익절 · 하루 종일 진입 · 2+3+4 OFF(8가중 원형)
    "default": {"budget_per_stock": 150000, "order_krw_5_3": 0, "order_krw_10_5": 0,
                "exit_mode": "fixed", "fixed_tp_pct": 7.0,
                "rolling_trigger_pct": 5.0, "rolling_drop_pct": 2.0, "skip_midday": False,
                "use_pc1": False, "use_team_rev": False, "use_team_h_rev": False},
    # 🚀 3번 전략 (2026-12-17 확정 · 1년 +215.64%) — 2번 전략 + `당일 +2.0% 종가 익절`
    #   2슬롯 50:50 · 정규장만 · 51점 낮은 순 · +7%/-6% · Top3 익절 해제 · 익일 09:00(+09:15 연장)
    #   일봉 60봉 바닥지지(window_low_ok)는 3번 전략에서 **해제**하고, 감사 3종 51점은 ≤35 로 넓힌다.
    "v3": {"strategy": "v3", "v3_capital": 2500000, "v3_slots": 2,
           "v3_tp_pct": 7.0, "v3_sl_pct": -6.0, "v3_eod_tp_pct": 2.0,
           "v3_top3_tp_off": True, "v3_morning_ext": True,
           "v3_s1": True, "v3_audit": True,
           "v3_a11w60": True, "v3_c2w1": True, "v3_a99s15": True,
           "budget_per_stock": 400000, "order_krw_5_3": 0, "order_krw_10_5": 0,
           "max_positions": 2, "daily_loss_limit": -60000,
           "exit_mode": "fixed", "fixed_tp_pct": 7.0, "stop_pct": -6.0,
           "skip_midday": False, "session_mode": "all",
           "require_daily_support": False, "lower_long5_filter": True,
           "size_555": False, "score51_on": True, "score51_max": 22,
           "use_pc1": True, "use_team_rev": True, "use_team_h_rev": True,
           "paper_cash": 2500000},
}
STOP_MIN, STOP_MAX = -15.0, -1.0     # 손절선 범위 — 화면(-15% ~ -1%)과 같다
SETTINGS_VERSION = 2                # 2 = 최종 전략(-6% 손절 · 통합장 · 오버나잇 규칙)

# ================================================================= 🔐 실전 잠금 PIN
PIN_MIN = 4                 # 최소 4자리
PIN_MAX = 12                # 최대 12자리
PIN_MAX_FAILS = 5           # 5회 연속 실패 → 잠금
PIN_LOCK_S = 60             # 잠금 60초
_PIN_RE = re.compile(r"^[0-9A-Za-z]{%d,%d}$" % (PIN_MIN, PIN_MAX))


class PinError(Exception):
    """PIN 문제 — HTTP 상태 코드와 사용자에게 보여 줄 메시지를 함께 들고 다닌다."""

    def __init__(self, message, status=403):
        super().__init__(message)
        self.message = str(message)
        self.status = int(status)

# ================================================================= 외부 훅
_client_factory = None      # () -> kiwoom.Client
_candidates_fn = None       # () -> [{code,name,market,chg,tv}]
_price_fn = None            # (code, market) -> 현재가
_scan_fn = None             # (code, market) -> engine.scan_stock 결과
_busy_fn = None             # () -> True 이면 스캔·백테스트가 도는 중 (양보)
# 🧾 체결 확인·미체결 취소 훅 — 테스트는 가짜를 꽂고, 기본은 키움 REST(kt00007·kt10003)
_fill_fn = None             # (code, ord_no, side) -> parse_order_detail 모양
_cancel_fn = None           # (code, ord_no, qty, exchange) -> True/False
_sleep_fn = time.sleep      # 폴링 대기 — 테스트는 가짜 시계를 앞으로 돌린다
_clock_fn = time.time       # 폴링 시간 계산 — 테스트는 결정적인 가짜 시계를 꽂는다

AUTOLOOP = True             # 테스트는 False 로 두고 _sell_pass/_buy_pass 를 직접 부른다

# ============================================== ⚡ 실시간 WebSocket(0B) 설정
WS_AUTOSTART = True         # 테스트는 False — 네트워크·스레드 없이 직접 부른다
WS_PRICE_TTL_S = 15.0       # 이보다 오래된 틱 가격은 손절 판정에 쓰지 않는다
WS_JUDGE_GAP_S = 12.0       # 같은 종목을 틱으로 다시 판정하는 최소 간격(초)
WS_HOT_GAP_S = 5.0          # 1분봉 마감·급등 신호는 이 간격으로 더 자주
WS_HOT_PER_PASS = 8         # 한 바퀴에 처리할 마감·급등 판정 수
WS_COOL_PER_PASS = 4        # 한 바퀴에 처리할 일반 틱 판정 수
WS_ACTIVE_MIN = 10          # 이만큼 구독되면 REST 3분 순환 대신 실시간이 매수를 맡는다
WS_PRELOAD_GAP_S = 0.35     # 종목 사이 대기 — ka10080(분봉) 5개×페이지를 종목마다 부르므로
#                             키움 초당 3회 유량을 넘기지 않게 한 종목씩 천천히(백그라운드 스레드).
WS_PRELOAD_TICS = (("1", 1), ("3", 1), ("5", 1), ("15", 1), ("60", 1), ("30", 2))
#  10분봉은 5분봉에서 집계. **30분봉은 직접 2페이지** 받는다 — 🚀 3번 전략의 감사 `A99S15` 가
#  30분 장기 4선(111·333·666·999)을 보므로 999봉이 필요하다(2026-12-17).
WS_STALE_GAP_S = 60.0       # 🕰️ 봉이 멈춘 종목의 REST 재적재는 같은 종목 60초에 한 번만
#  3분봉을 **직접** 한 페이지(최대 900봉) 받는 이유: 🧱 직하위 장기 5선(111~555)이 555봉을 요구하는데,
#  1분봉(900봉 ≈ 2.4일)에서 집계하면 3분봉이 300봉뿐이라 장기 5선을 못 만든다(ws_feed 는 600봉까지만 보관).


def setup(client_factory=None, candidates_fn=None, price_fn=None, scan_fn=None, busy_fn=None,
          fill_fn=None, cancel_fn=None, sleep_fn=None, clock_fn=None):
    """바깥 세계와의 연결점을 꽂는다(server.py 가 시작할 때 한 번)."""
    global _client_factory, _candidates_fn, _price_fn, _scan_fn, _busy_fn
    global _fill_fn, _cancel_fn, _sleep_fn, _clock_fn
    if client_factory is not None:
        _client_factory = client_factory
    if candidates_fn is not None:
        _candidates_fn = candidates_fn
    if price_fn is not None:
        _price_fn = price_fn
    if scan_fn is not None:
        _scan_fn = scan_fn
    if busy_fn is not None:
        _busy_fn = busy_fn
    if fill_fn is not None:
        _fill_fn = fill_fn
    if cancel_fn is not None:
        _cancel_fn = cancel_fn
    if sleep_fn is not None:
        _sleep_fn = sleep_fn
    if clock_fn is not None:
        _clock_fn = clock_fn


# ================================================================= 작은 도우미
def _now():
    return dt.datetime.now(KST)


def _num(v):
    """키움처럼 '000000017598258' · '-00000000196888' 로 오는 값을 부호 살려 숫자로."""
    if v is None:
        return None
    s = str(v).replace(",", "").strip()
    if not s or s in ("-", "+"):
        return None
    neg = s.startswith("-")
    try:
        f = float(s.lstrip("+-") or 0)
    except (TypeError, ValueError):
        return None
    return -f if neg else f


def _int(v):
    f = _num(v)
    return int(f) if f is not None else None


def _hm(txt, default):
    s = str(txt or "").strip()
    try:
        h, m = s.split(":")
        h, m = int(h), int(m)
        if 0 <= h <= 23 and 0 <= m <= 59:
            return f"{h:02d}:{m:02d}"
    except (ValueError, TypeError):
        pass
    return default


def _t(txt, default):
    """"09:15" → datetime.time."""
    s = _hm(txt, default)
    h, m = s.split(":")
    return dt.time(int(h), int(m))


def _clampf(v, lo, hi, dflt):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return dflt
    if f != f:  # NaN
        return dflt
    return max(lo, min(hi, f))


def _clampi(v, lo, hi, dflt):
    f = _clampf(v, lo, hi, dflt)
    return int(round(f))


def _bool(v):
    if isinstance(v, str):
        return v.strip().lower() in ("1", "true", "yes", "on", "y")
    return bool(v)


def _alias_src(raw, canon, alias):
    """별칭(`trail_*`)과 본이름(`rolling_*`) 중 실제로 들어온 값을 고른다.

    둘 다 있으면 본이름을 믿고, 본이름만 없으면 별칭을 읽는다(옛·새 설정 파일 모두 호환).
    """
    if canon in raw and raw.get(canon) is not None:
        return raw.get(canon)
    if alias in raw and raw.get(alias) is not None:
        return raw.get(alias)
    return DEFAULTS[canon]


def _krw(v, dflt=0, lo=0):
    """금액 설정 — None·빈값은 기본, 0 은 '기본 금액 쓰기'(0 유지), 그 밖은 1만~50만원 안으로."""
    n = _num(v)
    if n is None:
        return int(dflt)
    n = int(round(n))
    if n <= 0:
        return 0
    return max(MIN_BUDGET, min(HARD_MAX_BUDGET, n))


def _pool_size(v):
    """감시 슬롯 수 — 100 · 200 만 쓴다(키움 그룹 한도). 그 사이 값은 가까운 쪽으로 맞춘다."""
    n = _num(v)
    if n is None:
        return int(DEFAULTS["pool_size"])
    n = int(round(n))
    if n in POOL_SIZES:
        return n
    if n <= 0:
        return int(DEFAULTS["pool_size"])
    return min(POOL_SIZES, key=lambda x: (abs(x - n), x))


def _pool_mode(v):
    """감시 목록 채우는 방식 — `market`(코스피·코스닥 각 100) | `top`(통합 순서)."""
    s = str(v or "").strip().lower()
    alias = {"kospi_kosdaq": "market", "kos": "market", "split": "market", "시장": "market",
             "통합": "top", "all": "top", "rank": "top", "top200": "top"}
    s = alias.get(s, s)
    return s if s in POOL_MODES else POOL_MODE_DEFAULT


def pool_size(s=None):
    """지금 설정의 감시 슬롯 수(100/200)."""
    try:
        v = (s or settings()).get("pool_size")
    except Exception:              # noqa: BLE001
        v = None
    return _pool_size(v)


def candidates_n(s=None):
    """감시·후보 종목 수(100/200) — 옛 `CANDIDATES_N` 의 함수판(설정을 읽는다)."""
    return pool_size(s)


def normalize_settings(raw):
    """들어온 설정을 기본값 + 안전 상한 안으로 접어 넣는다."""
    raw = raw if isinstance(raw, dict) else {}
    out = dict(DEFAULTS)
    out["budget_per_stock"] = _clampi(raw.get("budget_per_stock", DEFAULTS["budget_per_stock"]),
                                      MIN_BUDGET, HARD_MAX_BUDGET, DEFAULTS["budget_per_stock"])
    out["max_positions"] = _clampi(raw.get("max_positions", DEFAULTS["max_positions"]),
                                   1, HARD_MAX_POSITIONS, DEFAULTS["max_positions"])
    out["stop_pct"] = round(_clampf(raw.get("stop_pct", DEFAULTS["stop_pct"]),
                                    STOP_MIN, STOP_MAX, DEFAULTS["stop_pct"]), 2)
    lim = _num(raw.get("daily_loss_limit", DEFAULTS["daily_loss_limit"]))
    if lim is None:
        lim = DEFAULTS["daily_loss_limit"]
    lim = 0 if lim == 0 else int(max(MIN_LOSS_LIMIT, min(-1000, lim)))
    out["daily_loss_limit"] = lim
    out["paper_cash"] = _clampi(raw.get("paper_cash", DEFAULTS["paper_cash"]),
                                0, 100000000, DEFAULTS["paper_cash"])
    out["hold_domino_overnight"] = _bool(raw.get("hold_domino_overnight",
                                                 DEFAULTS["hold_domino_overnight"]))
    out["pause_new_buys"] = _bool(raw.get("pause_new_buys", DEFAULTS["pause_new_buys"]))
    out["overnight_rule"] = _bool(raw.get("overnight_rule", DEFAULTS["overnight_rule"]))
    # 🛡️ 일봉 60봉 바닥지지(-1.5%) 스위치 — 기본 ON (옛 설정 파일에는 없으므로 True 로 채운다)
    out["require_daily_support"] = _bool(raw.get("require_daily_support",
                                               DEFAULTS["require_daily_support"]))
    # 🧱 직하위 장기 5선(111~555) 역배열 스위치 — 기본 ON (옛 설정 파일에는 없으므로 True 로 채운다)
    out["lower_long5_filter"] = _bool(raw.get("lower_long5_filter",
                                              DEFAULTS["lower_long5_filter"]))
    # ⚖️ 555 깊이 차등 사이징 스위치 — 기본 ON (옛 설정 파일에는 없으므로 True 로 채운다)
    out["size_555"] = _bool(raw.get("size_555", DEFAULTS["size_555"]))
    # 🛡️ 51종 과열 차단 — 기본 ON · 상한 22점 (4개월 240종목: MDD -14.67% → -8.39%)
    out["score51_on"] = _bool(raw.get("score51_on", DEFAULTS["score51_on"]))
    out["score51_max"] = _clampi(raw.get("score51_max", DEFAULTS["score51_max"]),
                                  SCORE51_MIN, SCORE51_MAX, DEFAULTS["score51_max"])
    # 🧾 재무·공시(DART) 위험 필터 — 기본 ON (옛 설정 파일에는 없으므로 True 로 채운다)
    out["dart_filter"] = _bool(raw.get("dart_filter", DEFAULTS["dart_filter"]))
    # 🌙 종가베팅 — 기본 OFF(옛 설정 파일에도 없다) · 비중은 0.1~1.0 으로 접는다
    out["cb_enabled"] = _bool(raw.get("cb_enabled", DEFAULTS["cb_enabled"]))
    out["cb_slot_pct"] = closing_bet.slot_pct(raw.get("cb_slot_pct", DEFAULTS["cb_slot_pct"]))
    # 🚀 C12 업그레이드(2+3+4) — 2번 PC 1점 · 3번 1·0번팀 역배열 · 4번 하팀 역배열 (기본 OFF)
    for k in C12_PLUS_KEYS:
        out[k] = _bool(raw.get(k, DEFAULTS[k]))
    # 매매 시간대 — 세션 모드가 매수 창·장마감 시각을 정한다(파일의 옛 값은 모드에 맞춰 다시 계산)
    sm = str(raw.get("session_mode") or DEFAULTS["session_mode"]).strip().lower()
    sm = SESSION_ALIASES.get(sm, sm)          # 옛 "reg" → "reg_after"(09:00~20:00)
    out["session_mode"] = sm if sm in SESSION_MODES else DEFAULTS["session_mode"]
    win = MODE_WINDOWS[out["session_mode"]]
    for k in TIME_KEYS:
        out[k] = win[k]
    # 🎯 익절 방식 — "fixed"(고정 +7% 전량) 가 기본, "rolling" 은 상승장용으로 살려 둔다
    em = str(raw.get("exit_mode") or DEFAULTS["exit_mode"]).strip().lower()
    em = EXIT_ALIASES.get(em, em)             # fixed_7·tp → fixed, trail → rolling
    out["exit_mode"] = em if em in EXIT_MODES else DEFAULTS["exit_mode"]
    # 🎯 고정 익절선 — 1.0~30.0% · 0·빈값은 기본 +7%(끔으로 두지 않는다)
    tp_raw = _num(raw.get("fixed_tp_pct", DEFAULTS["fixed_tp_pct"]))
    if tp_raw is None or tp_raw <= 0:
        tp_raw = DEFAULTS["fixed_tp_pct"]
    out["fixed_tp_pct"] = round(max(1.0, min(30.0, float(tp_raw))), 2)
    out["rolling_trigger_pct"] = round(_clampf(
        _alias_src(raw, "rolling_trigger_pct", "trail_start_pct"),
        0.0, 30.0, DEFAULTS["rolling_trigger_pct"]), 2)
    out["rolling_drop_pct"] = round(_clampf(
        _alias_src(raw, "rolling_drop_pct", "trail_drop_pct"),
        0.5, 15.0, DEFAULTS["rolling_drop_pct"]), 2)
    # ⚡ 짝별 1종목 금액 — 0 = 기본 금액, 그 밖은 1만~50만원 상한 안으로
    out["order_krw_5_3"] = _krw(raw.get("order_krw_5_3", DEFAULTS["order_krw_5_3"]), 0)
    out["order_krw_10_5"] = _krw(raw.get("order_krw_10_5", DEFAULTS["order_krw_10_5"]), 0)
    # 🕚 점심 게이트 — 옛 설정 파일에는 없으므로 False(현행)로 채운다
    out["skip_midday"] = _bool(raw.get("skip_midday", DEFAULTS["skip_midday"]))
    # 🇦 `trail_start_pct`·`trail_drop_pct` 는 `rolling_*` 의 별칭 — 어느 이름이 와도 같은 값으로 맞춘다
    for canon, alias in TRAIL_ALIASES:
        out[alias] = out[canon]
    out["sell_every_s"] = _clampi(raw.get("sell_every_s", DEFAULTS["sell_every_s"]),
                                  10, 600, DEFAULTS["sell_every_s"])
    out["buy_every_s"] = _clampi(raw.get("buy_every_s", DEFAULTS["buy_every_s"]),
                                 30, 1800, DEFAULTS["buy_every_s"])
    out["pool_size"] = _pool_size(raw.get("pool_size", DEFAULTS["pool_size"]))
    out["pool_mode"] = _pool_mode(raw.get("pool_mode", DEFAULTS["pool_mode"]))
    # 🚀 3번 전략 스위치 — 잘못된 값은 현행(c12)으로 되돌린다
    st = str(raw.get("strategy") or DEFAULTS["strategy"]).strip().lower()
    st = {"3": "v3", "v3": "v3", "c12": "c12", "c12+": "c12", "현행": "c12"}.get(st, st)
    out["strategy"] = st if st in STRATEGIES else DEFAULTS["strategy"]
    out["v3_capital"] = _clampi(raw.get("v3_capital", DEFAULTS["v3_capital"]),
                                 V3_MIN_CAPITAL, V3_MAX_CAPITAL, DEFAULTS["v3_capital"])
    out["v3_slots"] = _clampi(raw.get("v3_slots", DEFAULTS["v3_slots"]), 1, 4,
                              DEFAULTS["v3_slots"])
    out["v3_tp_pct"] = round(_clampf(_num(raw.get("v3_tp_pct", DEFAULTS["v3_tp_pct"])),
                                     1.0, 30.0, DEFAULTS["v3_tp_pct"]), 2)
    out["v3_sl_pct"] = round(_clampf(_num(raw.get("v3_sl_pct", DEFAULTS["v3_sl_pct"])),
                                     STOP_MIN, STOP_MAX, DEFAULTS["v3_sl_pct"]), 2)
    out["v3_eod_tp_pct"] = round(_clampf(_num(raw.get("v3_eod_tp_pct", DEFAULTS["v3_eod_tp_pct"])),
                                         0.0, 10.0, DEFAULTS["v3_eod_tp_pct"]), 2)
    for k in ("v3_top3_tp_off", "v3_morning_ext", "v3_s1", "v3_audit",
              "v3_a11w60", "v3_c2w1", "v3_a99s15"):
        out[k] = _bool(raw.get(k, DEFAULTS[k]))
    out["scan_per_cycle"] = _clampi(raw.get("scan_per_cycle", DEFAULTS["scan_per_cycle"]),
                                    1, 40, DEFAULTS["scan_per_cycle"])
    out["cycle_budget_s"] = _clampi(raw.get("cycle_budget_s", DEFAULTS["cycle_budget_s"]),
                                    20, 600, DEFAULTS["cycle_budget_s"])
    # 🧾 체결 확인 — 0 이면 끔(옛 방식: 주문 후 바로 장부), 최대 30초·폴링 0.5~5초
    out["fill_wait_s"] = _clampi(raw.get("fill_wait_s", DEFAULTS["fill_wait_s"]),
                                 0, 30, DEFAULTS["fill_wait_s"])
    out["fill_poll_s"] = round(_clampf(raw.get("fill_poll_s", DEFAULTS["fill_poll_s"]),
                                       0.5, 5.0, DEFAULTS["fill_poll_s"]), 2)
    out["settings_version"] = SETTINGS_VERSION
    return out


# ================================================================= 저장(JSON)
_lock = threading.RLock()
_exec_lock = threading.RLock()      # 청산·진입 상태 변경(중복 주문 방지)
_store = None
_quote_cache = {}
_last_sell_at = 0.0
_last_buy_at = 0.0
_buy_busy = threading.Event()
_pending = {}               # code -> {at, qty, px} — 주문은 나갔고 체결 확인 중(중복 매수 방지)
_thread = None
_stop_evt = threading.Event()

# 📡 실시간 탐색 현황 — 매수/매도가 없어도 "지금 돌고 있다"가 보이도록
SCAN_FEED_MAX = 20          # 화면에 내려 줄 최근 스캔 로그 최대 건수
SCAN_DEDUP_S = 120.0        # 같은 (종목·결과·사유)가 이 안에 또 들어오면 로그에 겹쳐 쓰지 않는다
_scan = {
    "cycle_no": 0,          # 오늘 몇 번째 탐색 회차인지
    "running": False,       # 지금 종목을 훑는 중인지
    "current_name": "", "current_code": "",
    "done": 0, "total": 0,  # 이번 회차 진행 (예: 4 / 12)
    "cursor": 0,            # 다음에 볼 풀 위치
    "pool_size": 0,
    "last_started_at": "", "last_finished_at": "",
    "last_summary": "",     # 예: 12종목 확인 · 안전픽 0 · 매수 0
    "today_scanned": 0, "day": "",
}
_scan_feed = []             # 최신이 앞 — [{"t","code","name","result","reason"}]
_scan_feed_seen = {}        # (code, result, reason) -> 화면에 마지막으로 올린 epoch — 중복 접기용

# ================================================ 📊 실시간 판정 진단(읽기 전용)
#  왜 안 샀는지를 게이트별로 세고, "돌파까지 나왔는데 후속 조건에서 걸린" 종목을 따로 모은다.
#  매수·판정 주기(WS_HOT_GAP_S·WS_JUDGE_GAP_S·_ws_judged)에는 관여하지 않는다 — 세기만 한다.
GATE_NO_PAIR = "짝선 돌파 없음"
GATE_NO_TRIG = "10↔5·5↔3 미돌파"
GATE_LOW = "직하위 역배열(3선·EMA·장기5)"
GATE_TEAM = "1·0번팀·하팀 역배열"
GATE_HTF = "15·30·60분 역배열"
GATE_DAILY_ALIGN = "일봉 정배열"
GATE_DAILY_SUP = "일봉 바닥지지"
GATE_SCORE51 = "51종 과열 차단"      # 🛡️ 5분봉 51종 점수 > 상한(기본 22점)
GATE_CHG = "등락 +3% 이상"
GATE_TV = "거래대금 3.6억 미만"
GATE_DART = "재무·공시 위험 제외"    # 🧾 DART 위험 필터 — 연속적자·유상증자·CB/BW·감사위험·사업목적
GATE_NONE = "판정 불가"
GATE_ETC = "기타"
GATE_ORDER = (GATE_NO_PAIR, GATE_NO_TRIG, GATE_LOW, GATE_TEAM, GATE_HTF,
              GATE_DAILY_ALIGN, GATE_DAILY_SUP, GATE_SCORE51, GATE_CHG, GATE_TV,
              GATE_DART, GATE_NONE, GATE_ETC)
NEAR_GATES = frozenset({GATE_LOW, GATE_TEAM, GATE_HTF, GATE_DAILY_ALIGN, GATE_DAILY_SUP})
NEAR_MAX = 5                # 근접 탈락(아까운 종목) 최대 5종목

_diag = {
    "day": "",             # 이 통계가 속한 날짜(날이 바뀌면 비운다)
    "gates": {},            # 사유 -> 건수
    "near": [],             # 근접 탈락 — 최신이 앞, 최대 NEAR_MAX
    "judged": {},           # code -> 마지막 판정 epoch (최근 5·10분 커버리지)
    "judged_n": 0,          # 오늘 판정 횟수(같은 종목 여러 번 포함)
    "passed": 0,            # 안전픽 통과(매수 시도) 건수
    "suppressed": 0,        # 중복이라 로그에서 접은 건수
    "last_judged_ts": 0.0, "last_hot_ts": 0.0, "last_cool_ts": 0.0,
}


def _data_dir():
    return os.environ.get("DATA_DIR") or os.getcwd()


def store_path():
    return os.path.join(_data_dir(), "trader.json")


def _blank_security():
    """PIN 은 여기에만 남는다 — `state`·`settings` 로는 절대 나가지 않는다."""
    return {"pin_salt": "", "pin_hash": "", "pin_set_at": "",
            "pin_fails": 0, "pin_lock_until": 0.0}


def _blank_state():
    return {
        "enabled": False, "mode": "paper",
        "positions": [], "log": [],
        "day": "", "realized": 0.0, "entered": [],
        "paper_cash": None, "cursor": 0,
        "off_reason": "", "note": "",
        "last_trade_at": "",
        # 🌙 종가베팅 — 15:20 에 낸 동시호가 매수 주문(15:31 체결 확인 전까지 주문만 떠 있는 상태)
        "cb_pending": [],
    }


def _ensure():
    """디스크에서 한 번 읽어 온다. (서버 재시작이면 자동매매는 반드시 OFF)"""
    global _store
    with _lock:
        if _store is not None:
            return _store
        raw = {}
        try:
            with open(store_path(), encoding="utf-8") as f:
                raw = json.load(f) or {}
        except Exception:  # noqa: BLE001
            raw = {}
        settings = normalize_settings(raw.get("settings") or {})
        # 🔧 설정 마이그레이션 — 예전 기본값(-3%)이 **그대로 저장돼 있으면** 확정 전략(-6%)으로 올린다
        #   (사용자가 직접 고른 다른 값은 그대로 존중한다)
        migrated = int((raw.get("settings") or {}).get("settings_version") or 1) < SETTINGS_VERSION
        # 옛 `reg`(정규장만) → `reg_after`(09:00~20:00)로 옴긴 경우 화면에 한 번 알려 준다
        legacy_sess = str((raw.get("settings") or {}).get("session_mode") or "").strip().lower() in SESSION_ALIASES
        if migrated and abs(float(settings["stop_pct"]) + 3.0) < 1e-9:
            settings["stop_pct"] = DEFAULTS["stop_pct"]
        st = _blank_state()
        saved = raw.get("state") or {}
        for k in st:
            if k in saved and saved[k] is not None:
                st[k] = saved[k]
        st["positions"] = [p for p in (st.get("positions") or []) if isinstance(p, dict)]
        st["log"] = [e for e in (st.get("log") or []) if isinstance(e, dict)]
        st["entered"] = [str(c) for c in (st.get("entered") or [])]
        was_live = str(st.get("mode")) == "live"
        was_on = bool(st.get("enabled"))
        st["enabled"] = False
        # 🧪 서버가 켜지면 항상 가상(모의)부터 — 실전 모드는 기억하지 않고 PIN 으로 다시 켜야 한다
        st["mode"] = "paper"
        if was_on:
            st["off_reason"] = "서버가 다시 시작돼 안전하게 OFF 로 돌려 뒀어요"
        # OFF 로 시작하니 ⏸️ 매수만 정지도 함께 풀어 둔다(다음 ON 은 정상 매수)
        settings["pause_new_buys"] = False
        notes = []
        if was_live:
            notes.append("🧪 서버가 다시 시작돼 가상(모의) 모드로 돌려 뒀어요 — 실전은 🔐 PIN 으로 다시 켜 주세요")
        if migrated:
            notes.append("🔧 확정 전략으로 맞췄어요 — 손절 -6% · 통합장(08:00~20:00) · "
                         "오버나잇 규칙(19:50 당일 마이너스 정리 · D+1 마감)")
        if legacy_sess:
            notes.append("🔀 매매 시간대를 09:00~20:00(정규+애프터 · 프리장 제외)로 옮겼어요")
        if notes:
            st["note"] = " · ".join(notes)
        if st.get("paper_cash") is None:
            st["paper_cash"] = float(settings["paper_cash"])
        sec = _blank_security()
        saved_sec = raw.get("security") or {}
        if isinstance(saved_sec, dict):
            sec["pin_salt"] = str(saved_sec.get("pin_salt") or "")
            sec["pin_hash"] = str(saved_sec.get("pin_hash") or "")
            sec["pin_set_at"] = str(saved_sec.get("pin_set_at") or "")
            try:
                sec["pin_fails"] = int(saved_sec.get("pin_fails") or 0)
            except (TypeError, ValueError):
                sec["pin_fails"] = 0
            try:
                sec["pin_lock_until"] = float(saved_sec.get("pin_lock_until") or 0.0)
            except (TypeError, ValueError):
                sec["pin_lock_until"] = 0.0
        _store = {"settings": settings, "state": st, "security": sec}
        _sync_engine(settings)          # 🚀 use_pc1 → 엔진 PC 가중치(전역) — 켜 둔 설정이면 바로 반영
        return _store


def _sync_engine(s=None):
    """설정의 2번(PC 1점) 스위치를 엔진에 전달 — 이평선 계산 자체가 바뀌는 유일한 설정이다."""
    try:
        engine.set_pc1(bool((s or {}).get("use_pc1", DEFAULTS["use_pc1"])))
    except Exception:              # noqa: BLE001
        pass
    return engine.pc1_enabled()


def reload():
    """테스트·초기화용 — 다음 접근 때 디스크에서 다시 읽는다."""
    global _store, _last_sell_at, _last_buy_at
    _ws_halt()
    with _lock:
        _store = None
        _quote_cache.clear()
        _pending.clear()
        _last_sell_at = 0.0
        _last_buy_at = 0.0
        # 📡 실시간 탐색 현황도 새로 (메모리에만 산다)
        _scan.update({"cycle_no": 0, "running": False, "current_name": "", "current_code": "",
                      "done": 0, "total": 0, "cursor": 0, "pool_size": 0,
                      "last_started_at": "", "last_finished_at": "", "last_summary": "",
                      "today_scanned": 0, "day": ""})
        del _scan_feed[:]
        _scan_feed_seen.clear()
        _diag_reset_locked("")
    with _ws_lock:
        _ws_judged.clear()
        _ws_meta.clear()
        _ws_universe.update({"day": "", "codes": []})
        _ws_state.update({"loaded": 0, "pool": 0, "pool_cool": 0, "last_pool_at": "", "error": "",
                          "loading": False, "pool_market": {"KOSPI": 0, "KOSDAQ": 0}})
    return _ensure()


def _save():
    with _lock:
        if _store is None:
            return
        p = store_path()
        tmp = p + ".tmp"
        try:
            os.makedirs(os.path.dirname(p) or ".", exist_ok=True)
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(_store, f, ensure_ascii=False, indent=1)
            os.replace(tmp, p)
        except Exception:  # noqa: BLE001
            try:
                os.remove(tmp)
            except Exception:  # noqa: BLE001
                pass


def _state():
    return _ensure()["state"]


def settings():
    return dict(_ensure()["settings"])


# --------------------------------------------------------------- PIN 저장·검증
def _sec():
    return _ensure()["security"]


def pin_configured():
    """PIN 이 정해져 있는가 — 화면·API 에는 이 bool 만 나간다."""
    with _lock:
        s = _sec()
        return bool(s.get("pin_hash") and s.get("pin_salt"))


def _pin_hash(pin, salt):
    """솔트 + PIN → SHA-256 16진 문자열."""
    return hashlib.sha256((str(salt) + "|" + str(pin)).encode("utf-8")).hexdigest()


def _check_pin_format(pin):
    p = str(pin or "").strip()
    if not _PIN_RE.match(p):
        raise PinError(f"PIN은 {PIN_MIN}~{PIN_MAX}자리 숫자·영문으로 정해 주세요", 400)
    return p


def _pin_lock_left():
    """잠금이 남은 초(0 이면 잠금 아님)."""
    left = float(_sec().get("pin_lock_until") or 0.0) - time.time()
    return int(left) + 1 if left > 0 else 0


def verify_pin(pin):
    """실전 잠금 PIN 확인. 틀리면 PinError(403), 5회 연속 실패면 60초 잠금(429)."""
    with _lock:
        sec = _sec()
        if not (sec.get("pin_hash") and sec.get("pin_salt")):
            raise PinError("실전 잠금 PIN을 먼저 설정하세요", 403)
        left = _pin_lock_left()
        if left > 0:
            raise PinError(f"PIN {PIN_MAX_FAILS}회 실패로 잠겼습니다 — {left}초 뒤 다시 시도하세요", 429)
        p = str(pin or "").strip()
        if not p:
            raise PinError("실전 잠금 PIN을 입력해 주세요", 403)
        if hmac.compare_digest(_pin_hash(p, sec["pin_salt"]), str(sec["pin_hash"])):
            if int(sec.get("pin_fails") or 0):
                sec["pin_fails"] = 0
            sec["pin_lock_until"] = 0.0
            _save()
            return True
        fails = int(sec.get("pin_fails") or 0) + 1
        if fails >= PIN_MAX_FAILS:
            sec["pin_fails"] = 0
            sec["pin_lock_until"] = time.time() + float(PIN_LOCK_S)
            _save()
            raise PinError(f"PIN이 맞지 않습니다 — {PIN_MAX_FAILS}회 실패로 {int(PIN_LOCK_S)}초 잠급니다", 429)
        sec["pin_fails"] = fails
        _save()
        raise PinError(f"PIN이 맞지 않습니다 (남은 시도 {PIN_MAX_FAILS - fails}회)", 403)


def _require_live_pin(pin):
    """실전에 닿는 동작 앞에 세우는 문 — PIN 미설정이면 먼저 정하라고 알린다."""
    if not pin_configured():
        raise PinError("실전 잠금 PIN을 먼저 설정하세요", 403)
    return verify_pin(pin)


def set_pin(new_pin, old_pin=None):
    """PIN 최초 설정 / 변경 — 솔트 + SHA-256 해시로만 저장한다."""
    new = _check_pin_format(new_pin)
    with _lock:
        sec = _sec()
        changed = bool(sec.get("pin_hash") and sec.get("pin_salt"))
        if changed:
            if not str(old_pin or "").strip():
                raise PinError("지금 쓰는 PIN을 입력해 주세요", 400)
            verify_pin(old_pin)                 # 틀린 old_pin 도 5회 규칙에 포함
        salt = secrets.token_hex(16)
        sec["pin_salt"] = salt
        sec["pin_hash"] = _pin_hash(new, salt)
        sec["pin_set_at"] = _now().isoformat(timespec="seconds")
        sec["pin_fails"] = 0
        sec["pin_lock_until"] = 0.0
        _save()
        _log("pin", why="실전 잠금 PIN 변경" if changed else "실전 잠금 PIN 설정됨")
        _state()["note"] = "🔐 실전 잠금 PIN을 " + ("바꿨어요" if changed else "설정했어요")
        _save()
    return {"ok": True, "pin_configured": True, "changed": changed}


def _log(side, **kw):
    st = _state()
    _roll_day(_now())
    e = {"t": _now().strftime("%H:%M:%S"), "day": _now().strftime("%Y-%m-%d"),
         "side": side, "mode": st.get("mode") or "paper"}
    e.update(kw)
    st["log"].append(e)
    if len(st["log"]) > LOG_KEEP:
        st["log"] = st["log"][-LOG_KEEP:]
    _save()
    return e


def _note(msg):
    _state()["note"] = str(msg or "")[:200]


def _push_trade(title, body, tag="radar-trade"):
    """📲 폰 상단 알림창 웹 푸시 — 체결 순간에만, 매매 로직을 절대 막지 않는다.

    `push.send_bg` 는 큐에 넣고 바로 돌아온다(전송은 전용 스레드).
    모듈·파일 문제로 무엇이 터져도 매매는 그대로 진행돼야 하므로 전부 삼킨다.
    """
    try:
        import push
        push.send_bg(title, body, tag=tag, url="/")
    except Exception:  # noqa: BLE001
        pass


# ============================================================ 📅 매매 복기 기록
#  매수 체결 직후 조건 스냅샷(`open`) → 청산 체결에서 갱신(`closed`).
#  기록이 터져도 매매는 그대로 진행되어야 하므로 둘 다 통째로 삼킨다.
def _journal_entry(pos, cand=None, j=None):
    """📅 복기 장부에 매수 스냅샷을 남긴다(실패해도 조용히 넘어간다)."""
    try:
        journal.record_entry(pos, cand=cand, j=j, s=settings())
    except Exception as e:  # noqa: BLE001
        print(f"[journal] 매수 기록 실패: {str(e)[:120]}", flush=True)


def _journal_exit(pos, qty, price, why, pnl):
    """📅 복기 장부에 청산 이벤트를 더한다(부분 체결도 쌓인다 · 실패는 삼킨다)."""
    try:
        journal.record_exit(pos, qty, price, why, pnl)
    except Exception as e:  # noqa: BLE001
        print(f"[journal] 청산 기록 실패: {str(e)[:120]}", flush=True)


def _missed_note(code, name, miss, cand=None, j=None, price=None, size=None,
                 sig=None, src=""):
    """🚫 **포착(⚡ 안전픽) 후 미매수** 1건을 복기 장부에 남긴다 — 실패해도 매매를 막지 않는다.

    `miss` 는 `_enter` 가 채운 사유 딕셔너리(`{"reason", "detail"}`).
    이미 보유·당일 매매한 종목(`already_*`)은 정상 중복 방지이므로 남기지 않는다.
    """
    try:
        reason = str((miss or {}).get("reason") or "")
        if not reason or reason in journal.MISS_SKIP:
            return None
        c = dict(cand or {})
        if name and not c.get("name"):
            c["name"] = str(name)
        return journal.record_missed(_state().get("mode") or "paper", code, reason,
                                     cand=c, j=j, price=price, size=size, sig=sig,
                                     detail=(miss or {}).get("detail") or "", src=src)
    except Exception as e:  # noqa: BLE001
        print(f"[journal] 미매수 기록 실패: {str(e)[:120]}", flush=True)
        return None


def _miss_feed_text(miss):
    """레이더 로그 문구 — 예전 `안전픽 · 매수 안 됨 (예수금·중복·미체결)` 대신 **구체적 사유**."""
    r = str((miss or {}).get("reason") or "")
    if r in ("already_holding", "already_entered"):
        return "안전픽 · 이미 보유·당일 매매한 종목"
    if not r:
        return "안전픽 · 매수 안 됨"
    return "안전픽 · 매수 안 됨 — " + journal.miss_label(r)


def _roll_day(now):
    """날짜가 바뀌면 일일 실현손익·오늘 진입 목록을 새로 시작한다."""
    st = _state()
    day = now.strftime("%Y-%m-%d")
    if st.get("day") != day:
        st["day"] = day
        st["realized"] = 0.0
        st["entered"] = []
        _save()
    # 📡 탐색 현황도 날마다 새로 센다
    with _lock:
        if _scan.get("day") != day:
            _scan["day"] = day
            _scan["today_scanned"] = 0
            _scan["cycle_no"] = 0
        _diag_roll_locked()
    try:
        _v3_roll(now)          # 🚀 3번 전략 하루짜리 캐시(당일 포기·Top3·15:25 표시)도 날마다 새로
    except Exception:          # noqa: BLE001
        pass
    try:
        _cb_roll(now)          # 🌙 종가베팅 하루짜리 캐시(레짐·거래대금·판정)도 날마다 새로
    except Exception:          # noqa: BLE001
        pass


# ================================================================= 📡 실시간 탐색 현황
def _diag_reset_locked(day=""):
    """진단 통계를 비운다 — 호출자가 `_lock` 을 쥔 상태에서 부른다."""
    _diag["day"] = str(day or "")
    _diag["gates"].clear()
    _diag["near"].clear()
    _diag["judged"].clear()
    _diag["judged_n"] = 0
    _diag["passed"] = 0
    _diag["suppressed"] = 0


def _diag_roll_locked():
    """날이 바뀌었으면 어제의 게이트 분포·커버리지를 버린다(호출자가 `_lock` 을 쥔다)."""
    day = str(_scan.get("day") or "")
    if _diag.get("day") != day:
        _diag_reset_locked(day)


def _scan_feed_add(code, name, result, reason):
    """종목 하나를 훑은 결과를 최근 로그에 남긴다(최신이 앞, 최대 SCAN_FEED_MAX건).

    오늘 몇 번 훑었는지(`today_scanned`)와 화면 로그 삽입을 **분리**한다:
      · 같은 (종목·결과·사유)가 SCAN_DEDUP_S 안에 또 들어오면 **화면 로그에만** 안 쌓는다
        (5~12초마다 같은 종목을 다시 보면서 생기는 도배를 막는다).
      · `today_scanned`·게이트 통계·커버리지는 부른 쪽에서 그대로 센다.
      · `result == "pass"`(매수 성공)는 접지 않고 항상 남긴다.
    화면 로그에 실제로 들어갔으면 True, 중복으로 접었으면 False.
    """
    res = "pass" if result == "pass" else "skip"
    txt = str(reason or "")[:80]
    key = (str(code), res, txt)
    now_ts = time.time()
    with _lock:
        _diag_roll_locked()
        _scan["today_scanned"] = int(_scan.get("today_scanned") or 0) + 1
        if res != "pass":
            last = _scan_feed_seen.get(key)
            if last is not None and (now_ts - float(last)) < SCAN_DEDUP_S:
                _scan_feed_seen[key] = now_ts
                _diag["suppressed"] = int(_diag.get("suppressed") or 0) + 1
                return False
        _scan_feed_seen[key] = now_ts
        if len(_scan_feed_seen) > 400:          # 오래된 키는 버린다(메모리 상한)
            cut = now_ts - SCAN_DEDUP_S * 10
            for k, ts in list(_scan_feed_seen.items()):
                if float(ts) < cut:
                    _scan_feed_seen.pop(k, None)
        _scan_feed.insert(0, {"t": _now().strftime("%H:%M:%S"),
                              "code": str(code), "name": str(name or code),
                              "result": res,
                              "reason": txt})
        del _scan_feed[SCAN_FEED_MAX:]
        return True


def _ws_diag_judged(code, src=None):
    """실시간 판정 커버리지 — 종목별 마지막 판정 시각. 판정 주기에는 관여하지 않는다."""
    ts = time.time()
    with _lock:
        _diag_roll_locked()
        _diag["judged"][str(code)] = ts
        _diag["judged_n"] = int(_diag.get("judged_n") or 0) + 1
        _diag["last_judged_ts"] = ts
        if src == "hot":
            _diag["last_hot_ts"] = ts
        elif src == "cool":
            _diag["last_cool_ts"] = ts


def _ws_diag_skip(code, name, gate, why, j=None):
    """게이트 하나에서 탈락한 1건을 세고, 돌파 뒤 후속 조건에서 걸렸으면 근접 탈락에 남긴다."""
    g = str(gate or GATE_ETC)
    txt = str(why or "")[:120]
    with _lock:
        _diag_roll_locked()
        _diag["gates"][g] = int(_diag["gates"].get(g) or 0) + 1
        if g in NEAR_GATES and j is not None:
            tfs = [str(t) for t in (j.get("tfs") or [])]
            if any(t in engine.ULTRA_TRIGGER_TFS for t in tfs):
                near = [e for e in _diag["near"] if str(e.get("code")) != str(code)]
                near.insert(0, {"code": str(code), "name": str(name or code),
                                "tfs": tfs, "why": txt,
                                "at": _now().strftime("%H:%M:%S")})
                del near[NEAR_MAX:]
                _diag["near"][:] = near


def _ws_diag_pass():
    with _lock:
        _diag_roll_locked()
        _diag["passed"] = int(_diag.get("passed") or 0) + 1


# =============================================== 🧾 재무·공시(DART) 위험 필터
def dart_filter_on(s=None):
    """🧾 재무·공시 위험 필터 스위치(기본 ON)."""
    return bool((s or settings()).get("dart_filter", True))


def _dart_gate_block(code, name):
    """매수 직전 DART 게이트 — 캐시 히트 0ms. risky 면 로그·진단·스캔피드에 남기고 True(막는다)."""
    try:
        blocked = dart_risk.is_blocked(code)
    except Exception:              # noqa: BLE001 — 필터 오류는 매매를 막지 않는다
        return False
    if not blocked:
        return False
    try:
        info = dart_risk.risk_summary(code) or {}
        badges = [str(b) for b in (info.get("badges") or []) if b]
    except Exception:              # noqa: BLE001
        badges = []
    why = "재무·공시 위험 제외 (" + ("·".join(badges) if badges else "재무·공시 위험") + ")"
    _ws_diag_skip(code, name, GATE_DART, why)
    _log("skip", code=code, name=name, why=why)
    _scan_feed_add(code, name, "skip", why)
    return True


def scan_diag_view():
    """📊 진단 요약(읽기 전용 · 민감정보 없음) — 게이트별 탈락·근접 탈락·커버리지."""
    now_ts = time.time()
    with _lock:
        _diag_roll_locked()
        gates = {str(k): int(v or 0) for k, v in _diag["gates"].items()}
        near = [dict(e) for e in _diag["near"]]
        judged = {str(k): float(v) for k, v in _diag["judged"].items()}
        judged_n = int(_diag.get("judged_n") or 0)
        passed = int(_diag.get("passed") or 0)
        suppressed = int(_diag.get("suppressed") or 0)
        today_scanned = int(_scan.get("today_scanned") or 0)
        last_judged = float(_diag.get("last_judged_ts") or 0.0)
        last_hot = float(_diag.get("last_hot_ts") or 0.0)
        last_cool = float(_diag.get("last_cool_ts") or 0.0)
        day = str(_diag.get("day") or "")
    try:
        ws = ws_status()
    except Exception:  # noqa: BLE001
        ws = {}
    with _ws_lock:
        hot_q, cool_q = len(_ws_hot), len(_ws_cool)

    def _age(ts):
        return round(now_ts - ts, 1) if ts > 0 else None

    return {
        "day": day,
        "dedup_s": SCAN_DEDUP_S,
        "today_scanned": today_scanned,
        "suppressed": suppressed,
        "judged_n": judged_n,
        "passed": passed,
        "gates": [{"why": g, "n": gates.get(g, 0)} for g in GATE_ORDER],
        "near": near,
        "coverage": {
            "loaded": int((ws or {}).get("loaded") or 0),
            "pool": int((ws or {}).get("pool") or 0),
            "subscribed": int((ws or {}).get("subscribed") or 0),
            "judged_5m": len([c for c, ts in judged.items() if now_ts - ts <= 300]),
            "judged_10m": len([c for c, ts in judged.items() if now_ts - ts <= 600]),
            "judged_total": len(judged),
            "last_judged_age_s": _age(last_judged),
            "last_hot_age_s": _age(last_hot),
            "last_cool_age_s": _age(last_cool),
            "hot_queue": hot_q,
            "cool_queue": cool_q,
        },
    }


def _daily_suffix(j):
    """🛡️ 일봉 바닥지지 상태를 짧게 — 로그·탐색 현황에 붙인다."""
    gap = (j or {}).get("daily_gap")
    if gap is None:
        return " · 🛡️ 일봉60봉 부족"
    try:
        g = float(gap)
    except (TypeError, ValueError):
        return " · 🛡️ 일봉60봉 부족"
    if engine.daily_gap_ok(g):
        return f" · 🛡️ 바닥지지 {g:+.1f}%"
    return f" · ⚠️ 전저점이탈 {g:+.1f}%"


def _size_suffix(size):
    """⚖️ 555 깊이 배율을 짧게 — 탐색 현황·로그·푸시에 붙인다(`⚖️1.5x · 555 -8.4%`)."""
    size = size or {}
    lab = str(size.get("label") or "")
    if not lab:
        return ""
    dist = _num(size.get("dist555"))
    if dist is None:
        return f" · ⚖️{lab} (555선 봉부족)"
    return f" · ⚖️{lab} · 555 {dist:+.1f}%"


def _skip_verdict(res, j):
    """⚡ 안전픽이 아닌 이유를 (게이트, 화면 문구)로 돌려준다.

    게이트는 `monitor`·`status` 진단의 분포 키다 — 문구는 사람이 읽는 설명.
    """
    tfs = set(j.get("tfs") or [])
    if not tfs:
        return GATE_NO_PAIR, "짝선 돌파 없음"
    trig = [t for t in engine.ULTRA_TRIGGER_TFS if t in tfs]
    if not trig:
        return GATE_NO_TRIG, "10↔5·5↔3 미돌파"
    htf = j.get("htf") or engine.htf_map(res)
    long5_on = bool(settings().get("lower_long5_filter", True))
    if not engine.ultra_trigger_ok(tfs, htf, require_long5=long5_on):
        # 돌파는 했지만 그 직하위 프레임의 8가중 3선(11·22·55)·EMA(5·20·60)·장기 5선(111~555)이
        # 모두 역배열이 아니다
        line_bad, ema_bad, l5_bad = [], [], []
        for p in engine.ultra_trigger_parts(tfs, htf):
            m = p["min"]
            if p["line"] != engine.ALIGN_REV:
                txt = {engine.ALIGN_FWD: "정배열", engine.ALIGN_MIX: "혼조"}.get(p["line"], "판정 불가")
                line_bad.append(f"{m}분 {txt}")
            elif p["ema"] != engine.EMA_BEAR:
                txt = {engine.EMA_BULL: "정배열", engine.EMA_MIX: "혼조"}.get(p["ema"], "판정 불가")
                ema_bad.append(f"{m}분 EMA(5·20·60) {txt}")
            elif long5_on and p.get("long5") != engine.ALIGN_REV:
                txt = {engine.ALIGN_FWD: "정배열", engine.ALIGN_MIX: "혼조"}.get(p.get("long5"), "판정 불가(555봉↓)")
                l5_bad.append(f"{m}분 장기5 {txt}")
        why = []
        if line_bad:
            why.append("/".join(line_bad) + " (직하위 3선 역배열 아님)")
        if ema_bad:
            why.append("/".join(ema_bad))
        if l5_bad:
            why.append("/".join(l5_bad) + " (직하위 장기5 미역배열)")
        return GATE_LOW, (" · ".join(why) or "직하위 배열 판정 불가")
    # 🚀 C12+(2+3+4) 3·4번 — 팀 3선(11·22·55) 역배열
    tr = j.get("team") or {}
    if bool(settings().get("use_team_rev", False)) and not (tr.get("T1") and tr.get("T0")):
        bad = [engine.TEAM_TXT[k] for k in ("T1", "T0") if not tr.get(k)]
        return GATE_TEAM, " · ".join(bad) + " 3선 역배열 아님 (C12 3번)"
    if bool(settings().get("use_team_h_rev", False)) and not tr.get("H"):
        return GATE_TEAM, engine.TEAM_TXT["H"] + " 3선 역배열 아님 (C12 4번)"
    miss = []
    for key, lab, _h, _l in engine.TF_SPECS:
        if lab in engine.ULTRA_HTF_TFS and (res.get(key) or {}).get("htf_align") != engine.ALIGN_REV:
            miss.append({"15_10": "15", "30_15": "30", "60_30": "60"}.get(lab, lab))
    if miss:
        return GATE_HTF, "·".join(miss) + "분 역배열 아님"
    daily = res.get("daily_align")
    if daily not in (engine.ALIGN_REV, engine.ALIGN_MIX):
        return GATE_DAILY_ALIGN, ("일봉 정배열" if daily == engine.ALIGN_FWD
                                  else "일봉 배열 판정 불가")
    if bool(settings().get("require_daily_support", True)):
        gap = j.get("daily_gap") if j else res.get("daily_gap_pct")
        if gap is None:
            return GATE_DAILY_SUP, "🛡️ 일봉 60봉 부족(바닥지지 판정 불가)"
        if not engine.daily_gap_ok(gap):
            return GATE_DAILY_SUP, f"⚡ 안전픽 제외 · ⚠️ 전저점이탈 {float(gap):+.1f}% (한도 -1.5%)"
    try:
        c = float(j.get("chg"))
    except (TypeError, ValueError):
        return GATE_ETC, "등락률 판정 불가"
    if c >= engine.ULTRA_MAX_CHG:
        return GATE_CHG, f"등락 {c:+.1f}% (+3% 이상)"
    tv = _num(res.get("today_tv_eok"))
    if tv is None:
        return GATE_TV, "거래대금 부족"
    if tv < engine.ULTRA_MIN_TV_EOK:
        return GATE_TV, f"거래대금 {tv:.1f}억 (3.6억 미만)"
    return GATE_ETC, "안전픽 조건 미충족"


def _skip_reason(res, j):
    """⚡ 안전픽이 아닌 이유 — 화면 문구만(기존 호출·테스트 호환)."""
    return _skip_verdict(res, j)[1]


def _scan_feed_view():
    with _lock:
        return [dict(e) for e in _scan_feed]


def _next_window_text(now, s=None):
    """다음 매수 시간대를 짧게 — 예: `다음 15:42 애프터마켓`. 오늘 창이 다 지났으면 `오늘 매수 끝`."""
    s = s or settings()
    t = now.time()
    if _midday_blocked(now, s):
        return f"다음 {MIDDAY_NEXT.strftime('%H:%M')} 부터 애프터마켓"
    if v3_on(s):
        # 🚀 3번 전략은 **정규장(09:00~15:18)에만** 산다 — 프리·애프터 창은 안내하지 않는다
        #   (`session_mode` 는 다른 전략과 같이 쓰는 값이라 화면 문구만 3번 전략 기준으로 적는다)
        return "익일 09:00 정규장" if t > strat3.REG_ENTRY_END else "09:00 정규장"
    allow = MODE_SESSIONS.get(s.get("session_mode") or "all", MODE_SESSIONS["all"])
    specs = [(a, b, lab) for name, a, b, _ex, lab in ENTRY_SESSIONS if name in allow]
    for a, b, lab in specs:
        if t < a:
            return f"다음 {a.strftime('%H:%M')} {lab.split(' ')[0]}"
    return "오늘 매수 끝"


def _scan_view(s=None, st=None):
    """화면에 내려 줄 탐색 현황 + 지금 상태 한 줄."""
    s = s or settings()
    st = st or _state()
    now = _now()
    with _lock:
        p = dict(_scan)
    enabled = bool(st.get("enabled"))
    paused = bool(s.get("pause_new_buys")) and enabled
    live = (st.get("mode") or "paper") == "live"
    ws = ws_status()
    next_s = None
    if not enabled:
        kind, text = "off", "OFF"
    elif paused:
        kind, text = "paused", "신규 매수 정지 · 보유 감시 중"
    elif p.get("running"):
        kind = "scanning"
        text = (f"{int(p.get('cycle_no') or 1)}회차 탐색 중 · "
                f"{int(p.get('done') or 0)}/{int(p.get('total') or 0)}종목")
        if p.get("current_name"):
            text += f" ({p['current_name']})"
    elif _midday_blocked(now, s):
        # 🕚 C12 게이트 — 12:30~15:41 은 **신규 매수만** 막고 보유 감시는 계속 돈다
        kind, text = "midday", f"🕚 12:30~15:41 신규 진입 차단 ({_next_window_text(now, s)}) · 보유 감시 중"
    elif ws.get("state") == "live":
        kind = "live"
        text = (f"⚡ 실시간 감시 중 · {int(ws.get('subscribed') or 0)}종목 · "
                f"틱 {int(ws.get('ticks') or 0):,}건")
    elif ws.get("state") == "loading":
        kind = "loading"
        text = (f"⏳ 실시간 시세 준비 중 · {int(ws.get('loaded') or 0)}/"
                f"{int(ws.get('pool') or 0)}종목")
    elif not (v3_entry_window(now) if v3_on(s) else _in_entry_window(now)):
        kind, text = "outside", f"매수 시간 외 ({_next_window_text(now, s)}) · 보유 감시 중"
    elif live and not _order_exchange(now):
        kind, text = "outside", "주문 가능 시간 대기 중 · 보유 감시 중"
    else:
        kind = "waiting"
        last = float(_last_buy_at or 0.0)
        every = float(s.get("buy_every_s") or 180)
        next_s = 0 if last <= 0 else max(0, int(round(every - (time.time() - last))))
        text = "대기 중 · 곧 탐색 시작" if not next_s else f"대기 중 · 다음 탐색까지 {next_s}초"
    return {
        "cycle_no": int(p.get("cycle_no") or 0),
        "running": bool(p.get("running")),
        "current_name": p.get("current_name") or "",
        "current_code": p.get("current_code") or "",
        "done": int(p.get("done") or 0),
        "total": int(p.get("total") or 0),
        "cursor": int(p.get("cursor") or 0),
        "pool_size": int(p.get("pool_size") or 0),
        "last_started_at": p.get("last_started_at") or "",
        "last_finished_at": p.get("last_finished_at") or "",
        "last_summary": p.get("last_summary") or "",
        "today_scanned": int(p.get("today_scanned") or 0),
        "state_kind": kind,
        "state_text": text,
        "next_buy_in_s": next_s,
        "buy_every_s": int(s.get("buy_every_s") or 0),
        "skip_midday": bool(s.get("skip_midday")),
        "midday_blocked": bool(_midday_blocked(now, s)),
        "ws": ws,
    }


# ================================================================= 시세
NAVER_POLL = "https://polling.finance.naver.com/api/realtime/domestic/stock/%s"


def naver_price(code, market=None):
    """네이버 현재가 한 방 조회(키움 호출 한도 안 씀). 실패하면 None."""
    import requests
    try:
        r = requests.get(NAVER_POLL % str(code), headers=engine.UA, timeout=4)
        if r.status_code != 200:
            return None
        d = (r.json() or {}).get("datas") or []
        if not d:
            return None
        return _num(d[0].get("closePrice"))
    except Exception:  # noqa: BLE001
        return None


def default_price(code, market=None):
    """현재가 — 네이버 우선, 실패하면 키움 분봉(engine.watch_quote)."""
    p = naver_price(code, market)
    if p:
        return p
    try:
        q = engine.watch_quote(code, market or "KOSPI")
        if q.get("intraday"):
            return float(q["intraday"][-1]["c"])
        if q.get("daily"):
            return float(q["daily"][-1]["c"])
    except Exception:  # noqa: BLE001
        return None
    return None


def _quote(code, market, fresh=False):
    now = time.time()
    # ⚡ 실시간 체결가가 있으면 그것부터 (네이버·키움 REST 호출 없이 수 초 내 현재가)
    if _price_fn is None:
        wp = _ws_price(code)
        if wp:
            _quote_cache[code] = (now, wp)
            return wp
    if not fresh:
        hit = _quote_cache.get(code)
        if hit and now - hit[0] < QUOTE_TTL_S:
            return hit[1]
    fn = _price_fn or default_price
    p = None
    try:
        p = fn(code, market)
    except Exception:  # noqa: BLE001
        p = None
    if p is None:
        try:
            p = default_price(code, market)
        except Exception:  # noqa: BLE001
            p = None
    if p:
        p = float(p)
        _quote_cache[code] = (now, p)
        return p
    return None


# ================================================================= 계좌(키움)
def client():
    if _client_factory is None:
        raise kiwoom.KiwoomError("키움 키가 설정되지 않았습니다")
    c = _client_factory()
    if c is None:
        raise kiwoom.KiwoomError("키움 키가 설정되지 않았습니다")
    return c


def test_account():
    """kt00004 계좌평가현황 — 주문은 내지 않는다."""
    c = client()
    j = c.account_eval()
    holdings = []
    for h in (j.get("stk_acnt_evlt_prst") or []):
        if not isinstance(h, dict):
            continue
        code = str(h.get("stk_cd") or "")[-6:]
        qty = _int(h.get("rmnd_qty")) or 0
        if not code or qty <= 0:
            continue
        holdings.append({
            "code": code, "name": str(h.get("stk_nm") or code),
            "qty": qty, "avg_price": _int(h.get("avg_prc")) or 0,
            "price": _int(h.get("cur_prc")) or 0,
            "pl_rt": _num(h.get("pl_rt")),
            "evlt_amt": _int(h.get("evlt_amt")) or 0,
        })
    return {
        "ok": True,
        "acnt_nm": str(j.get("acnt_nm") or ""),
        "entr": _int(j.get("entr")),
        "prsm_dpst_aset_amt": _int(j.get("prsm_dpst_aset_amt")),
        "tot_est_amt": _int(j.get("tot_est_amt")),
        "holdings": holdings,
        "checked_at": _now().isoformat(timespec="seconds"),
    }


# ============================================ 🧾 키움 영웅문 기준 세후 손익 (수수료·제세금)
# 2026-12-18 사용자 캡처(키움 영웅문 평가손익)와 1원까지 맞춘 계산식 — **표시·기록·실현손익 전용**.
#   · 매수 수수료 0.015% (10원 미만 절사)   · 매도 수수료 0.015% (10원 미만 절사)
#   · 매도 제세금 0.20%  (매도금액 − 매도수수료 기준, 원 미만 절사)
#   실측 대조: LIG디펜스 400,000→399,500(1주) = −1,408원 / −0.35%
#              이뮨온시아 499,020(2,772.33×180)→505,800 = +5,629원 / +1.13%
#   · 복기 장부(trade_journal)는 기존처럼 세전 가격 등락률 기준으로 남긴다(다른 통계 축).
# ⚠️ 매매 판단에 쓰는 `_ret()` 은 **세전 주가 등락률 그대로** 둔다(백테스트·타점과 어긋나지 않게).
BUY_FEE_RATE = 0.00015
SELL_FEE_RATE = 0.00015
SELL_TAX_RATE = 0.0020


def _dec(v):
    return Decimal(str(v))


def _kiwoom_fee(amount, rate):
    """수수료 = 금액 × 요율 → 10원 미만 절사. Decimal 로 400,000×0.00015=59.999… 오차를 막는다."""
    raw = _dec(amount) * _dec(rate)
    return int(raw.to_integral_value(rounding=ROUND_FLOOR)) // 10 * 10


def _kiwoom_net_pnl(entry, exit_px, qty):
    """키움 영웅문 기준 **세후 순손익(원)** · **세후 수익률(%)** → `(pnl, ret_pct)`.

    순손익 = round((exit − entry) × qty) − (매수수수료 + 매도수수료 + 매도제세금)
    수익률 = 순손익 ÷ (entry × qty) × 100  (키움 `평가손익 ÷ 매입금액`)
    값이 없으면 `(0, 0.0)`.
    """
    try:
        entry = float(entry or 0)
        exit_px = float(exit_px or 0)
        qty = int(qty or 0)
    except (TypeError, ValueError):
        return 0, 0.0
    if entry <= 0 or exit_px <= 0 or qty <= 0:
        return 0, 0.0
    buy_amt = _dec(entry) * qty
    sell_amt = _dec(exit_px) * qty
    buy_fee = _kiwoom_fee(buy_amt, BUY_FEE_RATE)
    sell_fee = _kiwoom_fee(sell_amt, SELL_FEE_RATE)
    tax = int(((sell_amt - sell_fee) * _dec(SELL_TAX_RATE)).to_integral_value(rounding=ROUND_FLOOR))
    gross = int((sell_amt - buy_amt).to_integral_value(rounding=ROUND_HALF_UP))
    pnl = gross - (buy_fee + sell_fee + tax)
    ret = float(Decimal(pnl) / buy_amt * 100) if buy_amt > 0 else 0.0
    return int(pnl), ret


# ================================================================= 상태
def _ret(pos, price):
    try:
        entry = float(pos.get("entry_price") or 0)
        if entry <= 0 or not price:
            return 0.0
        return (float(price) / entry - 1.0) * 100.0
    except (TypeError, ValueError):
        return 0.0


def _pos_view(p, fresh=False):
    s = settings()
    price = _quote(p["code"], p.get("market"), fresh=fresh)
    qty = int(p.get("qty") or 0)
    entry = float(p.get("entry_price") or 0)
    use = float(price) if price else float(p.get("price") or entry)
    # 🧾 보유 현황 표시는 키움 영웅문과 같은 **세후** 평가손익·수익률(수수료·제세금 차감).
    #    매매 판단(`_exit_check` 의 `_ret`)은 세전 그대로라 타점에는 영향 없다.
    pnl, net_ret = _kiwoom_net_pnl(entry, use, qty)
    try:
        peak = round(float(p.get("peak_pct")), 2) if p.get("peak_pct") is not None else 0.0
    except (TypeError, ValueError):
        peak = 0.0
    trig = float(s.get("rolling_trigger_pct") or 0)
    drop = float(s.get("rolling_drop_pct") or 0)
    # 🎯 익절 방식 — `fixed` 면 롤링 표시는 끄고 고정 익절선을 내려 준다
    exit_mode = str(s.get("exit_mode") or DEFAULTS["exit_mode"])
    fixed = exit_mode != "rolling"
    tp = float(s.get("fixed_tp_pct") or 0)
    rolling = bool(p.get("rolling_active")) and trig > 0 and not fixed
    return {
        "code": p.get("code"), "name": p.get("name"), "market": p.get("market"),
        "qty": qty, "entry_price": round(entry, 2),
        "price": round(use, 2) if use else None,
        "price_stale": price is None,
        "ret_pct": round(net_ret, 2),
        "pnl": pnl,
        "value": int(round(use * qty)) if use else 0,
        "domino": int(p.get("domino") or 0),
        "daily_gap": p.get("daily_gap"), "daily_ok": p.get("daily_ok"),
        "tfs": p.get("tfs") or "",
        "sess": p.get("sess") or "",
        "exchange": p.get("exchange") or "",
        "after": bool(p.get("after")),
        "nxt": p.get("nxt"),
        "mode": p.get("mode") or "paper",
        "entry_at": p.get("entry_at"), "entry_day": p.get("entry_day"),
        "ord_no": p.get("ord_no") or "",
        # 🧾 체결·신호 근거 — 앱·감시 API·월요일 사후 대조용
        "order_px": p.get("order_px"), "fill_px": p.get("fill_px"),
        "slip_pct": p.get("slip_pct"), "fill_state": p.get("fill_state") or "",
        "qty_ord": p.get("qty_ord"), "pair": p.get("pair") or "",
        "n": p.get("n"), "ma_h": p.get("ma_h"), "bar_start": p.get("bar_start"),
        "signal_at": p.get("signal_at") or "",
        # ⚖️ 555 깊이 차등 사이징 — 보유 화면 배지(`1.5x · -8.4%`)
        "dist555": p.get("dist555"),
        "size_mult": p.get("size_mult"),
        "size_label": p.get("size_label") or "",
        # 🛡️ 51종 과열 차단 — 진입 당시 5분봉 점수(보유 화면 배지 `🛡️ 18점`)
        "score51": p.get("score51"),
        "score51_max": p.get("score51_max"),
        "peak_pct": peak,
        "rolling_active": rolling,
        "rolling_trigger_pct": trig,
        "rolling_drop_pct": drop,
        "rolling_line": round(peak - drop, 2) if rolling else None,
        # 🎯 고정 익절 — 보유 수익률이 `fixed_tp_pct` 에 닿으면 전량 청산
        "exit_mode": exit_mode,
        "fixed_tp_pct": tp,
        "tp_line": round(tp, 2) if (fixed and tp > 0) else None,
        "budget": int(p.get("budget") or 0),      # ⚡ 그 매수에 적용된 1종목 금액(짝별)
        # 🚀 3번 전략 — 어느 축으로 샀는지 · 👑 당일 Top3 여부 · 익일 청산 단계
        "v3": bool(p.get("v3")),
        # 🌙 종가베팅 — 보유 화면·로그에서 `[종가베팅]` 으로 구분하고 판정가·매수가·배수를 남긴다
        "cb": bool(p.get("cb")),
        "strategy": p.get("strategy") or ("cb" if p.get("cb") else ("v3" if p.get("v3") else "")),
        "cb_judge_px": p.get("cb_judge_px"),
        "cb_buy_px": p.get("cb_buy_px"),
        "cb_vol_x": p.get("cb_vol_x"),
        "cb_sell_day": p.get("cb_sell_day") or "",
        "cb_sell_ord": p.get("cb_sell_ord") or "",
        "sleeve": p.get("sleeve") or ("C12B" if p.get("pair") else ""),
        "sleeve_label": ("종가베팅" if p.get("cb") else
                         strat3.RANK_LABEL.get(p.get("sleeve") or "", "")),
        "top3": bool(p.get("top3")),
        "v3_phase": p.get("v3_phase") or "",
        "v3_gap": p.get("v3_gap"),
        "v3_eod_ret": p.get("v3_eod_ret"),
    }


# ================================================= 📈 차트 마커용 매수·청산 기록
TRADE_DAYS = 7                      # 차트에 표시할 거래 기록 되짚는 기간(일)


def trades_for(code, days=TRADE_DAYS):
    """한 종목의 매수·청산 짝 — 지금 보유(positions) + 체결 로그(log)에서 만든다.

    분봉 차트의 ▲ 매수 · ▼ 청산 마커가 쓸 최소 정보만 돌려준다.
      [{"buy_ts": "2026-12-11T09:12:33", "buy_price": 12340.0,
        "sell_ts": "2026-12-11T13:05:10" | None, "sell_price": .. | None,
        "ret": -4.42 | None, "qty": 10, "mode": "paper"|"live",
        "tfs": "10_5,5_3", "open": True|False}]
    """
    code = str(code or "").strip()
    if not code:
        return []
    st = _state()
    try:
        cutoff = (_now() - dt.timedelta(days=max(1, int(days)))).strftime("%Y-%m-%d")
    except (TypeError, ValueError):
        cutoff = ""
    out, pending = [], []
    for e in st.get("log") or []:
        if not isinstance(e, dict) or str(e.get("code") or "") != code:
            continue
        day = str(e.get("day") or "")
        if day and cutoff and day < cutoff:
            continue
        side = str(e.get("side") or "")
        ts = (day + "T" + str(e.get("t") or "")) if day else ""
        if side == "buy":
            pending.append({"buy_ts": ts, "buy_price": _num(e.get("price")),
                            "sell_ts": None, "sell_price": None, "ret": None,
                            "qty": _int(e.get("qty")) or 0, "mode": e.get("mode") or "paper",
                            "tfs": str(e.get("tfs") or ""),
                            # ⚖️ 차등 사이징 근거(배지·사후 추적)
                            "dist555": _num(e.get("dist555")),
                            "size_label": str(e.get("size_label") or ""),
                            # 🛡️ 51종 과열 차단 — 진입 당시 점수(차트·복기 대조)
                            "score51": _int(e.get("score51")) if e.get("score51") is not None else None})
        elif side == "sell":
            if pending:
                tr = pending.pop(0)
            else:                      # 매수 기록이 지워졌어도 청산은 남긴다
                tr = {"buy_ts": "", "buy_price": _num(e.get("entry")), "qty": 0,
                      "mode": e.get("mode") or "paper", "tfs": ""}
            tr["sell_ts"] = ts
            tr["sell_price"] = _num(e.get("price"))
            tr["ret"] = None if e.get("ret") is None else round(float(e.get("ret")), 2)
            if not tr.get("qty"):
                tr["qty"] = _int(e.get("qty")) or 0
            out.append(tr)
    out.extend(pending)
    # 지금 보유 중이면 entry_at 을 매수 시각으로 (로그에 같은 매수가 있으면 중복하지 않는다)
    for p in st.get("positions") or []:
        if str(p.get("code") or "") != code:
            continue
        ts = str(p.get("entry_at") or "")
        dup = any((str(t.get("buy_ts") or "")[:16] == ts[:16]) for t in out if t.get("buy_ts"))
        if dup:
            continue
        out.append({"buy_ts": ts, "buy_price": _num(p.get("entry_price")),
                    "sell_ts": None, "sell_price": None, "ret": None,
                    "qty": _int(p.get("qty")) or 0, "mode": p.get("mode") or "paper",
                    "tfs": str(p.get("tfs") or ""),
                    "dist555": _num(p.get("dist555")),
                    "size_label": str(p.get("size_label") or ""),
                    "score51": (_int(p.get("score51")) if p.get("score51") is not None else None),
                    "open": True})
    out.sort(key=lambda t: str(t.get("buy_ts") or ""))
    return out[-8:]


def _regime_for_log():
    """D-1 코스닥 5일선 이격도(%) — 매매 로그용(없으면 빈 값). 네트워크는 30분 캐시다."""
    got = CB.get("regime")
    if isinstance(got, dict) and got:
        return got
    try:
        import leaders                  # noqa: PLC0415 — 순환 import 회피
        reg = leaders.regime_check() or {}
    except Exception:                   # noqa: BLE001
        return {}
    if reg.get("regime_ok"):
        CB["regime"] = reg
    return reg


def _kospi_ma5_diff():
    """D-1 코스피 MA5 이격도(%) — **관찰 전용**. 하루 한 번만 조회하고 실패는 None."""
    if CB.get("kospi_set"):
        return CB.get("kospi")
    CB["kospi_set"] = True
    try:
        import leaders                  # noqa: PLC0415
        rows = leaders.parse_kosdaq_daily(leaders._regime_json(
            leaders.REGIME_KOSDAQ_URL.replace("KOSDAQ", "KOSPI"),
            params={"pageSize": 20, "page": 1}))
        reg = leaders.kosdaq_ma5_regime(rows, today=_now().date())
        CB["kospi"] = reg.get("diff_pct") if reg.get("ok") else None
    except Exception:                   # noqa: BLE001 — 관찰 항목이라 실패는 빈 값
        CB["kospi"] = None
    return CB.get("kospi")


def _morning_temp(pos):
    """👑 대장주 앱 08:40 온도 — 그 종목 테마가 있으면 `테마 +1.20% (뜨거움)`."""
    if CB.get("morning_set"):
        return CB.get("morning") or ""
    CB["morning_set"] = True
    try:
        import leaders                  # noqa: PLC0415
        m = leaders.morning_check() or {}
        want = leaders.theme_of(str(pos.get("name") or ""))
        for t in (m.get("themes") or []):
            if str(t.get("name")) == str(want) and t.get("avg_chg") is not None:
                CB["morning"] = "%s %+.2f%% (%s)" % (want, float(t["avg_chg"]),
                                                     t.get("label") or "")
                break
    except Exception:                   # noqa: BLE001
        CB["morning"] = ""
    return CB.get("morning") or ""


def _bd_gap(prev, today):
    """직전 거래일 → 오늘 사이에 **건너뛴 평일 수**(주말 제외 = 공휴일·연휴 일수).

    순수 계산이다 — 금→월은 0(주말), 화→금은 2(수·목), 수→월(목·금 휴장)은 2.
    """
    if prev is None or today is None or prev >= today:
        return 0
    n = 0
    d = prev + dt.timedelta(days=1)
    while d < today:
        if d.weekday() < 5:
            n += 1
        d += dt.timedelta(days=1)
    return n


def _holiday_tag(pos=None, now=None):
    """📅 연휴직후첫날 — 직전 거래일과의 **평일 공백이 2일 이상**이면 `Y(n일)`, 아니면 `N(n일)`.

    **기록 전용**이다(매매 필터로 쓰지 않는다). 직전 거래일은
    ① 코스닥 일봉(D-1 확정 · `leaders.regime_check`) ② 그 종목 일봉 ③ 실전 로그의 마지막
    거래일 순으로 찾고, 셋 다 모르면 빈 값으로 둔다(모르는 것을 `N` 으로 적지 않는다).
    """
    now = now or _now()
    today = now.date() if isinstance(now, dt.datetime) else now
    prev = None
    reg = _regime_for_log()
    try:
        closes = reg.get("closes") or []
        if closes:
            prev = dt.date.fromisoformat(str(closes[-1].get("date"))[:10])
    except Exception:                   # noqa: BLE001
        prev = None
    if prev is None and pos is not None:
        try:
            f = ws_feed_client()
            ds = [closing_bet._day_of(b.get("t")) for b in (f.daily(pos.get("code")) or [])]
            ds = [d for d in ds if d and d < today]
            prev = max(ds) if ds else None
        except Exception:               # noqa: BLE001
            prev = None
    if prev is None:
        try:
            ds = [dt.date.fromisoformat(str(r.get("거래일"))[:10]) for r in live_log.rows()
                  if str(r.get("거래일") or "")[:10] < today.isoformat()]
            prev = max(ds) if ds else None
        except Exception:               # noqa: BLE001
            prev = None
    if prev is None or prev >= today:
        return ""
    gap = _bd_gap(prev, today)
    return ("Y(%d일)" % gap) if gap >= 2 else ("N(%d일)" % gap)


def _live_meta(pos, s=None, now=None):
    """📒 CSV 한 줄에 함께 남길 그날의 관찰값(연휴 태그·레짐 이격·온도·비중)."""
    s = s or settings()
    try:
        reg = _regime_for_log()
        return {"weight": (_cb_slot_pct(s) if pos.get("cb") else None),
                "sleeve_label": strat3.RANK_LABEL.get(pos.get("sleeve") or "",
                                                      pos.get("sleeve") or ""),
                "holiday": _holiday_tag(pos, now),
                "kosdaq_ma5_diff": reg.get("diff_pct"),
                "kospi_ma5_diff": _kospi_ma5_diff(),
                "morning_temp": _morning_temp(pos)}
    except Exception:                   # noqa: BLE001 — 기록 실패가 매매를 막지 않는다
        return {}


def _cb_view(s=None, st=None):
    """화면·모니터용 🌙 종가베팅 상태 — 스위치·비중·빈 칸·대기 주문·15:19 판정 요약."""
    s = s or settings()
    st = st or _state()
    try:
        on = _cb_on(s)
        pct = _cb_slot_pct(s)
        reg = CB.get("regime") or {}
        return {"on": bool(on), "slot_pct": pct,
                "slot_krw": int(closing_bet.slot_budget(v3_slot_krw(s), pct)),
                "free_slots": _cb_free_slots(s),
                "buy_done": CB.get("buy_done") or "",
                "skip": CB.get("skip") or "",
                "regime_on": reg.get("regime_on"),
                "kosdaq_close": reg.get("kosdaq_close"),
                "kosdaq_ma5": reg.get("kosdaq_ma5"),
                "diff_pct": reg.get("diff_pct"),
                "pending": [{"code": r.get("code"), "name": r.get("name"),
                              "qty": r.get("qty"), "judge_px": r.get("judge_px"),
                              "ord_no": r.get("ord_no") or "", "at": r.get("at")}
                             for r in (st.get("cb_pending") or []) if isinstance(r, dict)],
                "judge": list(CB.get("judge") or []),
                "window": "15:19 판정 · 15:20 동시호가 매수 · 익일 08:30 장전 매도 · 09:00 시가 청산"}
    except Exception as e:              # noqa: BLE001 — 화면이 상태 계산 때문에 죽지 않는다
        return {"on": False, "error": str(e)[:80]}


def snapshot(include_account=False, fresh_quotes=False):
    """화면·API 공통 상태. 보유 종목은 현재가·수익률까지 붙여 준다."""
    s = settings()
    st = _state()
    positions = [_pos_view(p, fresh=fresh_quotes) for p in st["positions"]]
    day = st.get("day") or ""
    today_log = [e for e in st["log"] if e.get("day") == day] if day else []
    out = {
        "ok": True,
        "enabled": bool(st["enabled"]),
        "paused": bool(s.get("pause_new_buys")),
        "mode": st.get("mode") or "paper",
        "pin_configured": pin_configured(),     # 이 bool 만 — 해시·평문은 절대 안 보낸다
        "settings": s,
        "preset": preset_name(s),               # ⚡ 지금 설정이 어느 구성 프리셋과 같은지(v3·c12(예전)·default·"")
        "limits": {"max_budget": HARD_MAX_BUDGET, "max_positions": HARD_MAX_POSITIONS,
                   "max_order": HARD_MAX_ORDER,      # ⚖️ 1.5배 포함 1종목 주문 상한(50만×1.5)
                   "size555_max": SIZE555_MAX,
                   "min_budget": MIN_BUDGET},
        "positions": positions,
        "count": len(positions),
        "invested": sum(p["value"] for p in positions),
        "today": {
            "day": day,
            "realized": int(round(float(st.get("realized") or 0))),
            "count": len([e for e in today_log if e.get("side") in ("buy", "sell")]),
            "entered": list(st.get("entered") or []),
            "loss_limit": s["daily_loss_limit"],
        },
        "log": list(reversed(today_log[-60:])),
        "paper": {"cash": int(round(float(st.get("paper_cash") or 0))),
                  "start": s["paper_cash"]},
        "off_reason": st.get("off_reason") or "",
        "note": st.get("note") or "",
        "cb": _cb_view(s, st),
        "scan_progress": _scan_view(s, st),
        "scan_feed": _scan_feed_view(),
        "scan_diag": scan_diag_view(),
        "engine": {
            "running": bool(st["enabled"]) and bool(_thread and _thread.is_alive()),
            "buy_busy": _buy_busy.is_set(),
            "paused": bool(s.get("pause_new_buys")),
            "entry_start": s["entry_start"], "entry_end": s["entry_end"],
            "eod_exit": s["eod_exit"],
            "session_mode": s["session_mode"],
            "overnight_rule": bool(s["overnight_rule"]),
            "skip_midday": bool(s["skip_midday"]),
            "midday_blocked": bool(_midday_blocked(_now(), s)),
            "exchange": _order_exchange(_now()),
        },
        "now": _now().isoformat(timespec="seconds"),
    }
    if include_account:
        try:
            out["account"] = test_account()
        except Exception as e:  # noqa: BLE001
            out["account"] = {"ok": False, "error": str(e)[:160]}
    return out


# ================================================================= 켜기/끄기
def set_enabled(on, mode=None, reason="", pin=None):
    """ON/OFF 스위치. 켜면 백그라운드 감시 스레드가 돌기 시작한다.

    실전(mode="live" 또는 이미 live)에서 켜는 것은 🔐 PIN 이 있어야 한다.
    끄는 것(OFF)은 PIN 없이 언제든 된다.
    """
    global _last_sell_at, _last_buy_at
    with _lock:
        st = _state()
        on = bool(on)
        if mode in ("paper", "live") and mode != st.get("mode"):
            if mode == "live":
                _require_live_pin(pin)          # 실전 전환부터 PIN
            st["mode"] = mode
        if on and not st["enabled"] and st.get("mode") == "live":
            _require_live_pin(pin)              # 실전 상태에서 켜기 = PIN
        if on and st["enabled"] and _ensure()["settings"].get("pause_new_buys"):
            # 가동 중인데 ⏸️ 매수만 정지 상태에서 ON → 완전 가동(매수 재개)
            _ensure()["settings"]["pause_new_buys"] = False
            st["note"] = "▶️ 신규 매수 재개"
            _log("resume", why=reason or "완전 가동(매수 재개)")
        if on and not st["enabled"]:
            st["enabled"] = True
            st["off_reason"] = ""
            _ensure()["settings"]["pause_new_buys"] = False   # 완전 가동이면 매수도 재개
            _last_sell_at = 0.0
            _last_buy_at = 0.0
            st["note"] = ("🟢 가동 시작 — " + ("🧪 가상" if st["mode"] == "paper"
                                            else "💰 실전"))
            _log("on", why=reason or "수동 ON")
        elif (not on) and st["enabled"]:
            st["enabled"] = False
            _ensure()["settings"]["pause_new_buys"] = False   # 다음 ON 은 정상 매수로
            st["note"] = ("⏸️ 정지됨 (OFF)" if not st["positions"] else
                          f"⏸️ 정지됨 (OFF) — 보유 {len(st['positions'])}종목은 자동 감시 없이 남아 있어요")
            _log("off", why=reason or "수동 OFF", holding=len(st["positions"]))
        _save()
    _stop_evt.clear() if _state()["enabled"] else _stop_evt.set()
    if _state()["enabled"] and AUTOLOOP:
        _ensure_loop()
    if _state()["enabled"]:
        _ws_begin()
    else:
        _ws_halt()
    return snapshot()


def set_pause(pause, pin=None, reason=""):
    """⏸️ 신규 매수만 정지 / 재개 — 끌 때까지 보유 감시(손절·익절·장마감 청산)는 계속 돈다.

    정지(True)는 위험을 줄이는 쪽이라 PIN 없이 바로 된다(필요하면 감시 엔진도 켜 준다).
    💰 실전에서 **매수 재개(False)** 는 새 주문이 나갈 수 있는 쪽이라 🔐 PIN 이 필요하다.
    """
    global _last_sell_at, _last_buy_at
    pause = bool(pause)
    with _lock:
        st = _state()
        s = _ensure()["settings"]
        if pause:
            if not st["enabled"] and (st.get("mode") or "paper") == "live":
                _require_live_pin(pin)
            if not st["enabled"]:
                st["enabled"] = True
                st["off_reason"] = ""
                _last_sell_at = 0.0
                _last_buy_at = 0.0
            s["pause_new_buys"] = True
            st["note"] = ("⏸️ 신규 매수만 정지 — 보유 " + str(len(st["positions"])) +
                          "종목 손절·익절은 계속 감시해요")
            _log("pause", why=reason or "신규 매수만 정지 (보유 감시 중)",
                 holding=len(st["positions"]))
        else:
            if not s["pause_new_buys"]:
                return snapshot()
            if st["enabled"] and (st.get("mode") or "paper") == "live":
                _require_live_pin(pin)
            s["pause_new_buys"] = False
            st["note"] = "▶️ 신규 매수 재개"
            _log("resume", why=reason or "신규 매수 재개", holding=len(st["positions"]))
        _save()
    if _state()["enabled"]:
        _stop_evt.clear()
        if AUTOLOOP:
            _ensure_loop()
        _ws_begin()
    return snapshot()


def _ensure_loop():
    global _thread
    with _lock:
        if _thread and _thread.is_alive():
            return
        _stop_evt.clear()
        _thread = threading.Thread(target=_loop, daemon=True, name="trader-loop")
        _thread.start()


def _loop():
    """1초마다 깨어나 매도 감시(30초)·매수 탐색(3분)을 각자 주기대로 돌린다."""
    global _last_sell_at, _last_buy_at
    while not _stop_evt.is_set():
        st = _state()
        if not st["enabled"]:
            break
        now = _now()
        try:
            _roll_day(now)
            _cb_watch(now)             # 🌙 종가베팅 — 15:20 매수 · 15:31 확인 · 08:30/09:00 청산
            # 🧪 엔진 C (가상투자) — 독립 가상 추적. 오류가 본체 매매를 0.1초도 멈추지 않게 격리한다
            try:
                shadow_lv2.loop_tick(now, trader=sys.modules[__name__])
            except Exception:          # noqa: BLE001 — 그림자 오류는 본체 매매와 무관
                pass
            s = settings()
            if time.time() - _last_sell_at >= float(s["sell_every_s"]):
                _last_sell_at = time.time()
                _sell_pass(now)
            if (time.time() - _last_buy_at >= float(s["buy_every_s"])
                    and not _buy_busy.is_set()):
                _last_buy_at = time.time()
                # ⏸️ 신규 매수만 정지 → 감시만 돌린다 / ⚡ 실시간이 붙었으면 REST 3분 순환은 쉰다
                if not s["pause_new_buys"] and not ws_active():
                    _buy_busy.set()
                    threading.Thread(target=_buy_worker, args=(now,), daemon=True,
                                     name="trader-buy").start()
        except Exception:  # noqa: BLE001
            _note("엔진 오류: " + traceback.format_exc(limit=1).splitlines()[-1][:120])
        _stop_evt.wait(1.0)


def _buy_worker(now):
    try:
        _buy_pass(now)
    except Exception:  # noqa: BLE001
        _note("매수 탐색 오류: " + traceback.format_exc(limit=1).splitlines()[-1][:120])
    finally:
        _buy_busy.clear()


def _off(reason):
    """자동 OFF — 손실한도·주문오류 등 스스로 멈춰야 할 때."""
    st = _state()
    if st["enabled"]:
        st["enabled"] = False
        _ensure()["settings"]["pause_new_buys"] = False
        st["off_reason"] = str(reason)[:160]
        st["note"] = "⏸️ 자동 OFF — " + str(reason)[:80]
        _log("off", why=str(reason)[:120], auto=True)
    else:
        st["off_reason"] = str(reason)[:160]
    _save()
    _stop_evt.set()
    _ws_halt()


# ================================================================= 매도
def _eod_reason(now, pos, s, ret=None):
    """장마감 시각(`eod_exit`)에 이 포지션을 정리해야 하는지 — 이유 문자열(아니면 "").

    🎯 최종 전략(오버나잇 규칙 ON, 기본):
      · 어제 진입(=D+1) 포지션 → **장마감에 전량 정리** — D+2(백테스트 평균 -6.69%)로 넘기지 않는다.
      · 오늘 진입 포지션 중 **애프터장(15:42~20:00) 포착 · 당일 플러스 · 🔗 도미노 2+** → 다음 날까지 보유
      · 그 밖의 **당일 마이너스**(도미노 2+ 아님) → 당일 정리 (다음날 넘겨도 회복률이 났다)
    규칙 OFF 면 예전처럼 장마감 전량 청산(도미노 2+ & `hold_domino_overnight` 만 예외).
    """
    if now.time() < _t(s.get("eod_exit") or DEFAULTS["eod_exit"], DEFAULTS["eod_exit"]):
        return ""
    domino = int(pos.get("domino") or 0)
    if not s.get("overnight_rule"):
        if s.get("hold_domino_overnight") and domino >= 2:
            return ""
        return "장마감 청산"
    entry_day = str(pos.get("entry_day") or "")
    today = now.strftime("%Y-%m-%d")
    if entry_day and entry_day < today:
        return f"D+1 장마감 정리 (D+2 진입 차단 · {s['eod_exit']})"
    if domino >= 2:
        return ""
    if str(pos.get("sess") or "") == "after":
        return ""
    if ret is None:
        ret = _ret(pos, pos.get("price") or pos.get("entry_price"))
    if float(ret) < 0:
        return f"당일 마이너스 정리 ({float(ret):+.2f}% · {s['eod_exit']} 장마감)"
    return ""


def _should_eod_exit(now, pos, s, ret=None):
    """장마감 정리 여부(불리언) — `_eod_reason` 의 결과만 본다."""
    return bool(_eod_reason(now, pos, s, ret))


def _sell_pass(now=None, force=False):
    """보유 종목 손절·🎯 익절(고정 +7% 전량 / 롤링)·장마감 청산. (테스트는 now 를 직접 준다)"""
    now = now or _now()
    s = settings()
    st = _state()
    acts = []
    if not force and not st["enabled"]:
        return acts
    _roll_day(now)
    for pos in list(st["positions"]):
        # 🌙 종가베팅은 시세·판정 없이 시각만으로 움직인다(08:30 장전 매도 · 09:00 시가 확인)
        if pos.get("cb"):
            act = _cb_exit_check(pos, now, s)
            if act:
                acts.append(act)
            if not _state()["enabled"]:
                break
            continue
        price = _quote(pos["code"], pos.get("market"), fresh=True)
        if not price:
            _note(f"{pos.get('name')} 시세를 못 받아 손절 감시를 건너뜀")
            continue
        act = _exit_check(pos, price, now, s)
        if act:
            acts.append(act)
        if not _state()["enabled"]:
            break
    _save()
    return acts


def _exit_check(pos, price, now, s):
    """보유 종목 하나의 손절·🎯 익절·장마감 청산 판정 — 30초 폴링과 실시간 틱이 함께 쓴다.

    현재가·고점(peak)·롤링 청산선을 갱신하고, 조건을 넘으면 `_exit` 로 청산한다.
    🚀 3번 전략으로 산 종목(`pos["v3"]`)은 3번 규칙(`_v3_exit_check`)으로 판정한다.
    """
    if pos.get("cb"):
        return _cb_exit_check(pos, now, s if s else settings())
    if pos.get("v3"):
        return _v3_exit_check(pos, price, now, s)
    ret = _ret(pos, price)
    ret_r = round(ret, 2)
    pos["price"] = round(float(price), 2)
    pos["ret_pct"] = ret_r
    trig = float(s["rolling_trigger_pct"])
    drop = float(s["rolling_drop_pct"])
    # 🎯 익절 방식 — 기본은 **고정 +7% 전량 익절**, `rolling` 이면 고점 추적 트레일링
    fixed = str(s.get("exit_mode") or DEFAULTS["exit_mode"]) != "rolling"
    tp = float(s.get("fixed_tp_pct") or 0)
    # 📈 보유 중 최고 수익률(peak) 추적 — 롤링 익절의 기준선(+ 고정 모드에서도 화면 표시용)
    try:
        peak = float(pos.get("peak_pct") or 0.0)
    except (TypeError, ValueError):
        peak = 0.0
    peak = round(max(peak, ret_r, 0.0), 2)
    pos["peak_pct"] = peak
    # 📉 보유 중 최저 수익률(MAE)도 추적 — 📅 매매 복기에서 "얼마나 돌아왔나"를 본다
    try:
        trough = float(pos.get("trough_pct") or 0.0)
    except (TypeError, ValueError):
        trough = 0.0
    trough = round(min(trough, ret_r, 0.0), 2)
    pos["trough_pct"] = trough
    line = round(peak - drop, 2)
    if (not fixed) and trig > 0 and peak >= trig and not pos.get("rolling_active"):
        pos["rolling_active"] = True
        _log("rolling", code=pos.get("code"), name=pos.get("name"), mode=pos.get("mode"),
             peak=peak, line=line,
             why=f"📈 롤링 시작 — 고점 {peak:+.2f}% · 청산선 {line:+.2f}%")
    why = ""
    if ret_r <= float(s["stop_pct"]):
        why = f"손절 {s['stop_pct']:+.1f}%"
        if ret_r < float(s["stop_pct"]):
            why = f"손절 (수익률 {ret_r:+.2f}%)"
    elif fixed and tp > 0 and ret_r >= tp:
        # 🎯 +7% 도달 → **즉시 전량** 청산(부분 익절 없음 · 아래 `_exit` 가 보유 전량을 판다)
        why = f"🎯 +{tp:.1f}% 고정 전량 익절 (수익률 {ret_r:+.2f}%)"
    elif (not fixed) and pos.get("rolling_active") and trig > 0 and ret_r <= line:
        why = f"📈 롤링 익절 (고점 {peak:+.2f}% → {ret_r:+.2f}%)"
    else:
        why = _eod_reason(now, pos, s, ret_r)
    if not why:
        return None
    live = (pos.get("mode") or "paper") == "live"
    return _exit(pos, price, why, exchange=(_order_route(now, pos) if live else None))


def _v3_exit_route(now, pos=None):
    """3번 전략 청산 주문이 나갈 (거래소, after).

    정규장 **09:00~15:30** 을 연다 — 15:20~15:30 은 장마감 동시호가(종가)라 KRX 주문이 받아진다.
    09:00 시가·09:15 연장 청산도 이 창 안이다. 그 밖은 기존 규칙(`_order_route`)을 따른다.
    """
    t = now.time()
    if dt.time(9, 0) <= t <= dt.time(15, 30):
        return ("KRX", False)
    return _order_route(now, pos)


def _v3_exit_check(pos, price, now, s):
    """🚀 3번 전략 청산 판정 — 손절 -6% · 익절 +7%(Top3 해제) · 15:25 +2% 종가 · 익일 09:00/09:15.

    `_exit_check` 와 같은 모양(청산하면 액션, 아니면 None)으로 돌려준다.
    """
    ret = _ret(pos, price)
    ret_r = round(ret, 2)
    pos["price"] = round(float(price), 2)
    pos["ret_pct"] = ret_r
    try:
        peak = float(pos.get("peak_pct") or 0.0)
    except (TypeError, ValueError):
        peak = 0.0
    pos["peak_pct"] = round(max(peak, ret_r, 0.0), 2)
    try:
        trough = float(pos.get("trough_pct") or 0.0)
    except (TypeError, ValueError):
        trough = 0.0
    pos["trough_pct"] = round(min(trough, ret_r, 0.0), 2)

    t = now.time()
    today = now.strftime("%Y-%m-%d")
    entry_day = str(pos.get("entry_day") or "")
    if entry_day == today and t >= dt.time(15, 20) and not pos.get("v3_prev_close"):
        _f = ws_feed_client()
        try:
            pos["v3_prev_close"] = _f.prev_close(pos.get("code")) if _f is not None else None
        except Exception:      # noqa: BLE001
            pos["v3_prev_close"] = None
    sl = float(s.get("v3_sl_pct") if s.get("v3_sl_pct") is not None else -6.0)
    tp = float(s.get("v3_tp_pct") if s.get("v3_tp_pct") is not None else 7.0)
    eod_tp = float(s.get("v3_eod_tp_pct") if s.get("v3_eod_tp_pct") is not None else 2.0)
    top3_off = bool(pos.get("top3")) and bool(s.get("v3_top3_tp_off", True))
    why = ""

    # ① 손절 — 당일·익일·프리장 모두
    if ret_r <= sl:
        why = f"손절 {sl:+.1f}% (수익률 {ret_r:+.2f}%)"
    # ② 익절 +7% — 👑 당일 Top3 테마는 해제(아침까지 홀딩)
    elif (not top3_off) and ret_r >= tp:
        why = f"🎯 +{tp:.1f}% 고정 전량 익절 (수익률 {ret_r:+.2f}%)"
    # ③ 🆕 3번 전략 — 당일 15:25 에 +2.0% 넘었으면 15:30 종가 익절(밤새 넘기지 않는다)
    elif (entry_day == today and strat3.in_eod_window(t) and not top3_off
          and strat3.eod_close_hit(ret_r, eod_tp)
          and not V3["eod_done"].get(str(pos.get("code")))):
        pos["v3_eod_ret"] = ret_r
        V3["eod_done"][str(pos.get("code"))] = 1
        why = f"🌅 당일 +{eod_tp:.1f}% 종가 익절 (15:25 {ret_r:+.2f}% → 15:30 종가)"
    # ④ 익일 09:00 시가 청산 (+ 아침 탄력 09:15)
    elif entry_day and entry_day < today:
        phase = str(pos.get("v3_phase") or "")
        pc = None
        f = ws_feed_client()
        if f is not None:
            try:
                pc = f.prev_close(pos.get("code"))
            except Exception:      # noqa: BLE001
                pc = None
        pc = pc or pos.get("v3_prev_close")
        if t < dt.time(9, 0):
            pass                                  # 프리장 — 손절·익절만
        elif phase in ("", "held") and t <= dt.time(9, 4, 59):
            gap = ((float(price) / float(pc) - 1.0) * 100.0) if pc else None
            pos["v3_open09"] = round(float(price), 2)
            pos["v3_gap"] = (round(gap, 2) if gap is not None else None)
            if strat3.morning_plan(gap, None, False) == "open":
                why = (f"🌅 익일 09:00 시가 청산 (갭 {gap:+.2f}%)" if gap is not None
                       else "🌅 익일 09:00 시가 청산")
            else:
                pos["v3_phase"] = "wait05"          # 갭 +1%↑ — 09:05 까지 본다
        elif phase == "wait05" and t >= dt.time(9, 5):
            o = float(pos.get("v3_open09") or price)
            up5 = float(price) >= o
            pos["v3_up5"] = bool(up5)
            if up5 and bool(s.get("v3_morning_ext", True)):
                pos["v3_phase"] = "ext15"
                pos["v3_ext"] = True
            else:
                why = f"🌅 익일 09:05 청산 (아침 상승 실패 · 수익률 {ret_r:+.2f}%)"
        if not why and str(pos.get("v3_phase")) == "ext15" and t >= dt.time(9, 15):
            why = (f"🌅 익일 09:15 연장 청산 (갭 {pos.get('v3_gap')}% · 수익률 {ret_r:+.2f}%)"
                   if pos.get("v3_gap") is not None else
                   f"🌅 익일 09:15 연장 청산 (수익률 {ret_r:+.2f}%)")
        # 09:00 판정을 놓친 채 시간이 지났다(서버가 늦게 켜짐) — 미루지 않고 판다
        if not why and str(pos.get("v3_phase")) in ("", "held", "wait05") and t >= dt.time(9, 16):
            why = f"🌅 익일 시가 청산(지연) (수익률 {ret_r:+.2f}%)"
    if not why:
        return None
    live = (pos.get("mode") or "paper") == "live"
    act = _exit(pos, price, why, exchange=(_v3_exit_route(now, pos) if live else None))
    if act is None:
        # 주문이 안 나갔거나(시간 밖) 미체결 — 표시를 되돌려 다음 감시에서 다시 시도한다
        V3["eod_done"].pop(str(pos.get("code")), None)
        if str(pos.get("v3_phase")) == "ext15":
            pos["v3_phase"] = "ext15"          # 연장 청산은 유지(다음 틱에 다시)
    return act


def _push_title_for(why):
    """청산 사유 → 상단 알림 제목(익절·손절·장마감 청산을 한눈에)."""
    w = str(why or "")
    if "종가베팅" in w:
        return "🌙 종가베팅 청산"
    if "익절" in w:
        return "🎯 익절 체결"
    if "손절" in w:
        return "🛑 손절 체결"
    if "긴급" in w:
        return "🚨 긴급 청산"
    if "장마감" in w or "정리" in w:
        return "🌙 장마감 청산"
    return "✅ 청산 체결"


def _exit(pos, price, why, exchange=None, qty=None):
    """포지션 하나를 청산한다(가상=장부 기록, 실전=주문 + 실제 체결 확인).

    실전은 지금 주문이 나갈 수 있는 거래소로 보낸다 — 정규장은 KRX 시장가,
    프리·애프터장은 최유리지정가(NXT 는 시장가가 없다). **애프터마켓 16:00~19:50 에는
    NXT 미상장 보유분도 KRX 최유리지정가로 청산**한다. 주문 가능 시간이 아니면
    (예: 08:50~09:00 · 15:20~15:40) 포지션을 남겨 두고 다음 감시 때 다시 본다.

    🧾 매도도 주문 뒤 `kt00007` 로 체결을 확인한다.
      · 전량 체결 → 실제 체결가로 손익 확정 · 장부에서 제거
      · **미체결 → 잔량 취소 후 장부 유지**(없는 체결로 지우지 않는다) → 다음 폴링에 재시도
      · 부분 체결 → 체결된 수량만 덜어 내고 나머지는 들고 다음에 다시 판다
      · 조회 실패 → 기존 방식(판정가로 정리) + 경고 로그
    """
    qty = int(qty or pos.get("qty") or 0)      # 남은 잔량만 팔 때는 호출자가 수량을 준다
    entry = float(pos.get("entry_price") or 0)
    mode = pos.get("mode") or "paper"
    code = pos.get("code")
    ord_no = ""
    with _exec_lock:
        st = _state()
        # 이미 다른 경로(긴급 청산·장마감)에서 빠졌거나 청산 중이면 다시 주문하지 않는다
        if not any(p is pos for p in st["positions"]) or pos.get("_selling"):
            return None
        pos["_selling"] = True
    if qty <= 0:
        with _exec_lock:
            st["positions"] = [p for p in st["positions"] if p is not pos]
            _save()
        return None
    fill_state, filled, fill_px = "paper", qty, float(price)
    if mode == "live":
        ex, after = exchange if exchange else _order_route(_now(), pos)
        if not ex:
            pos.pop("_selling", None)
            _note(f"{pos.get('name')} 청산 대기 — 지금은 주문 가능 시간이 아니에요 (다음 창에 다시)")
            return None
        try:
            ord_no = client().sell_order(code, qty, dmst_stex_tp=ex,
                                         **({"after": True} if after else {}))
        except Exception as e:  # noqa: BLE001
            pos.pop("_selling", None)
            _log("error", code=code, name=pos.get("name"), qty=qty,
                 price=round(price, 2), why=f"매도 주문 실패({ex}): {str(e)[:80]}", mode=mode)
            _off(f"실전 매도 주문 오류 — {str(e)[:60]}")
            return None
        # -------------------------------------------- 실제 체결 확인 (kt00007)
        fill = _confirm_fill(code, ord_no, qty, "sell")
        fill_state = str(fill.get("state") or "unknown")
        filled = int(fill.get("filled") or 0)
        fill_px = float(fill.get("fill_px") or 0) or float(price)
        remain = int(fill.get("remain") if fill.get("remain") is not None else max(0, qty - filled))
        if fill_state in ("partial", "unfilled", "cancelled") and remain > 0:
            if not _cancel_rest(code, ord_no, remain, ex):
                _log("warn", code=code, name=pos.get("name"), ord_no=ord_no, qty=remain,
                     why="매도 미체결 잔량 취소 실패 — 계좌 확인(kt00004) 필요", mode=mode)
        if filled <= 0 and fill_state != "unknown":
            # 전량 미체결 — 팔린 것이 없으니 장부를 지우지 않는다(다음 감시에 다시 시도)
            pos.pop("_selling", None)
            _log("unfilled", code=code, name=pos.get("name"), ord_no=ord_no, qty=qty,
                 price=round(float(price), 2), mode=mode,
                 why=f"매도 미체결 취소 — {fill_state} (잔량 {remain}주) · 보유 유지",
                 waited_s=fill.get("waited_s"))
            return None
        if fill_state == "unknown" or filled <= 0:
            # 조회 실패 — 기존 안전 폴백(판정가로 정리). fill_wait_s=0 이면 경고 없이 옛 방식
            filled, fill_px = qty, float(price)
            if not fill.get("disabled"):
                _log("warn", code=code, name=pos.get("name"), ord_no=ord_no, qty=qty,
                     price=round(float(price), 2), why="매도 체결 조회 실패 — 판정가로 정리(주문번호 보존)",
                     mode=mode, fill_error=str(fill.get("error") or "")[:80])
        filled = min(int(filled), qty)
    return _book_exit(pos, int(filled), fill_px, price=price, why=why, mode=mode,
                      ord_no=ord_no, fill_state=fill_state)


def _book_exit(pos, sold, fill_px, price=None, why="", mode=None, ord_no="",
               fill_state="paper"):
    """청산 장부 — 판 돈만큼 현금·실현손익·로그·복기·푸시를 한 번에 처리한다.

    `_exit`(시장가·최유리)와 `_cb_settle`(익일 09:00 시가 확정)이 같이 쓴다.
    **부분 체결**이면 남은 수량은 보유로 두고 다음 감시에서 다시 판다.
    """
    code = pos.get("code")
    qty = int(pos.get("qty") or 0)
    entry = float(pos.get("entry_price") or 0)
    mode = mode or pos.get("mode") or "paper"
    price = float(price if price is not None else (fill_px or 0))
    sold = int(sold or 0)
    fill_px = float(fill_px or 0)
    if sold <= 0:
        return None
    gross_pnl = int(round((fill_px - entry) * sold))      # 세전 — 복기 장부(가격 등락률 기준)용
    # 🧾 실현손익·수익률은 키움 영웅문처럼 **세후**(수수료 0.015%×2 + 제세금 0.20% 차감)
    pnl, net_ret = _kiwoom_net_pnl(entry, fill_px, sold)
    net_ret = round(net_ret, 2)
    slip = round((fill_px / price - 1.0) * 100.0, 3) if price > 0 else 0.0
    with _exec_lock:
        st = _state()
        if mode == "paper":
            st["paper_cash"] = float(st.get("paper_cash") or 0) + float(fill_px) * sold
        st["realized"] = float(st.get("realized") or 0) + pnl
        if sold >= qty:
            st["positions"] = [p for p in st["positions"] if p is not pos]
        else:
            # 부분 체결 — 남은 수량은 보유로 두고 다음 감시에서 다시 판다
            pos["qty"] = qty - sold
            pos.pop("_selling", None)
        st["last_trade_at"] = _now().isoformat(timespec="seconds")
        extra = {"v3": bool(pos.get("v3"))}
        if pos.get("cb"):            # 🌙 종가베팅 — 판정가·매수가·매도가를 한 줄에 남긴다(워밍업 괴리 검증)
            extra = {"cb": True, "v3": False, "judge_px": pos.get("cb_judge_px"),
                     "buy_px": pos.get("cb_buy_px"), "sell_px": round(fill_px, 2),
                     "vol_x": pos.get("cb_vol_x")}
        _log("sell", code=code, name=pos.get("name"), qty=sold,
             price=round(fill_px, 2), entry=round(entry, 2), pnl=pnl,
             ret=net_ret, why=why, mode=mode, ord_no=ord_no,
             order_px=round(price, 2), fill_px=round(fill_px, 2),
             slip_pct=slip, qty_ord=int(qty), fill_state=fill_state, **extra)
        _save()
    _journal_exit(pos, sold, fill_px, why, gross_pnl)
    # 📒 실전 로그 CSV — 같은 줄에 매도주문번호·매도가·괴리·손익·VI폴백 여부를 채운다
    try:
        live_log.record_close(pos, sold, fill_px, pnl=pnl, net_ret=net_ret,
                              ord_no=ord_no, extra={"open0900": pos.get("cb_open_px")},
                              now=_now())
    except Exception as e:          # noqa: BLE001
        print(f"[live_log] 청산 기록 실패: {str(e)[:120]}", flush=True)
    _push_trade(_push_title_for(why),
                "%s %d주 · %s원 · 손익 %s원 (%+.2f%%) · %s" % (
                    pos.get("name") or code, sold,
                    format(int(round(fill_px)), ","),
                    format(pnl, "+,"), net_ret,
                    "💰 실전" if mode == "live" else "🧪 가상"),
                tag="radar-sell-" + str(code))
    _check_daily_limit()
    return {"code": code, "name": pos.get("name"), "qty": sold,
            "price": round(fill_px, 2), "pnl": pnl, "why": why, "mode": mode,
            "ord_no": ord_no, "fill_px": round(fill_px, 2),
            "fill_state": fill_state}


def _check_daily_limit():
    s = settings()
    lim = float(s["daily_loss_limit"])
    if lim >= 0:
        return False
    st = _state()
    if float(st.get("realized") or 0) <= lim:
        _off(f"일일 손실한도 도달 ({int(st['realized']):,}원 ≤ {int(lim):,}원) — 자동 OFF")
        return True
    return False


# ================================================================= 매수
def _entry_session(now, s=None):
    """지금이 어느 매수 시간대인가 → (세션 이름, 기본 거래소). 창 밖이면 ("", "").

    `all` = 프리·정규·애프터 / `reg_after` = 정규·애프터(프리장 제외).
    세션 이름만 정하고, **실제 거래소는 종목별로 `_route()` 가 정한다.**
    """
    s = s or settings()
    allow = MODE_SESSIONS.get(s.get("session_mode") or "all", MODE_SESSIONS["all"])
    t = now.time()
    for name, a, b, ex, _lab in ENTRY_SESSIONS:
        if name in allow and a <= t <= b:
            return name, ex
    return "", ""


def _route(sess, nxt, now):
    """세션 + NXT 상장 여부 → (dmst_stex_tp, after). 살 수 없는 조합이면 (None, False).

    2026-09-14 개정 제도의 실제 시간표:
      · 프리(08:05~08:48)          NXT 만 → NXT 최유리지정가 · NXT 미상장은 제외
      · 정규(09:00~15:18)          KRX    → 시장가 · 전 종목
      · 애프터 15:42~15:59         NXT 만 → NXT 최유리지정가 · NXT 미상장은 제외
      · 애프터 16:00~19:50         **KRX + NXT 동시** → NXT 상장은 NXT, 미상장은 KRX(`after=True` 최유리지정가)
    `nxt=None`(모름)은 상장으로 본다 — 예전과 같은 해석(명시적 False 만 제외).
    """
    if not sess:
        return None, False
    if sess == "reg":
        return "KRX", False
    listed = nxt is not False
    if sess == "pre":
        return ("NXT", False) if listed else (None, False)
    # after — 16:00 부터는 KRX 애프터마켓도 열려 NXT 미상장도 정상 매매
    if now is not None and now.time() >= AFTER_BOTH_FROM:
        return ("NXT", False) if listed else ("KRX", True)
    return ("NXT", False) if listed else (None, False)


def _order_route(now=None, pos=None):
    """지금 청산 주문이 나갈 (거래소, after). 주문 가능 시간이 아니면 ("", False).

    청산은 매수 창보다 조금 넓게 본다(프리 08:00~08:50 · 정규 09:00~15:20 · 애프터 15:40~19:58).
    그 사이(08:50~09:00, 15:20~15:40)는 NXT 휴장·KRX 단일가라 주문을 내지 않는다.
    애프터마켓 16:00 부터는 KRX 도 열려 **NXT 미상장 보유분은 KRX 최유리지정가로 청산**한다.
    19:50 장마감 정리도 이 창 안이라 같은 규칙으로 나간다.
    NXT 단독 시간대(프리 08:00~08:50 · 애프터 15:40~15:59)에는 NXT 미상장 보유분을 팔 수 없다 —
    주문을 내지 않고 포지션을 들고 다음 창(정규장 또는 16:00~)까지 기다린다.
    """
    now = now or _now()
    t = now.time()
    unlisted = pos is not None and pos.get("nxt") is False
    for name, a, b, ex in ORDER_SESSIONS:
        if a <= t <= b:
            if name == "after" and t >= AFTER_BOTH_FROM:
                # KRX 애프터마켓도 열린 시간 — NXT 미상장은 KRX 최유리지정가로
                return ("KRX", True) if unlisted else ("NXT", False)
            if name in ("pre", "after") and unlisted:
                return "", False          # NXT 단독 시간 — 미상장은 다음 창에
            return ex, False
    return "", False


def _order_exchange(now=None):
    """지금 주문이 나갈 수 있는 대표 거래소 이름(KRX/NXT). 주문 가능 시간이 아니면 ""."""
    return _order_route(now)[0]


def _in_entry_window(now):
    return bool(_entry_session(now)[0]) and not _midday_blocked(now)


def _midday_blocked(now, s=None):
    """🕚 점심 게이트 — `skip_midday` 가 켜져 있고 12:30~15:41 이면 True(신규 매수만 막힌다)."""
    s = s or settings()
    if not s.get("skip_midday"):
        return False
    return MIDDAY_FROM <= (now or _now()).time() <= MIDDAY_TO


def max_order_budget(s=None):
    """이 설정에서 한 종목에 쓸 수 있는 가장 큰 금액 — 후보의 1주 가격을 미리 걸러낼 때."""
    s = s or settings()
    vals = [int(s.get("budget_per_stock") or 0)]
    for key in PAIR_ORDER_KEYS.values():
        v = int(s.get(key) or 0)
        if v > 0:
            vals.append(v)
    return max(vals)


def pair_budget(s=None, j=None):
    """트리거 짝에 맞는 1종목 매수 금액.

    · `order_krw_5_3`·`order_krw_10_5` 가 0 이면 `budget_per_stock` 을 그대로 쓴다(현행 호환)
    · 두 짝이 동시에 잡히면 **더 큰 금액**으로 산다(브리프 지정)
    """
    s = s or settings()
    base = int(s.get("budget_per_stock") or 0)
    # judge() 의 tfs 는 짝 키("5_3"·"10_5")지만, 화면·로그처럼 "5↔3" 로 오는 호출도 받아 준다
    tfs = {str(t).replace("↔", "_").strip() for t in ((j or {}).get("tfs") or [])}
    vals = []
    for lab, key in PAIR_ORDER_KEYS.items():
        if lab not in tfs:
            continue
        v = int(s.get(key) or 0)
        vals.append(v if v > 0 else base)
    return max(vals) if vals else base


# ------------------------------------------- ⚖️ 555 깊이 차등 사이징
def size555_on(s=None):
    """⚖️ 555 깊이 차등 사이징 스위치(기본 ON)."""
    try:
        return bool((s or settings()).get("size_555", True))
    except Exception:              # noqa: BLE001
        return True


def size555_mult(dist555, s=None):
    """직하위 555선 거리(%) → 매수 금액 배율 (1.5 / 1.0 / 0.7).

    `dist555` 는 `(마지막 완성봉 종가 - 8가중 555선) / 555선 × 100`.
    · ≤ -7.0%   → 1.5배 (깊은 자리 — 더 눌린 종목에 크게)
    · -7.0 < d ≤ -4.7% → 1.0배 (기준)
    · d > -4.7% → 0.7배 (얕은 자리 — 버리지 않고 살짝)
    555선이 없거나(None · 봉 부족) 스위치가 OFF면 **안전하게 1.0배**.
    """
    if not size555_on(s):
        return SIZE555_MID_MULT
    v = _num(dist555)
    if v is None:
        return SIZE555_MID_MULT
    if v <= SIZE555_DEEP:
        return SIZE555_DEEP_MULT
    if v <= SIZE555_MID:
        return SIZE555_MID_MULT
    return SIZE555_SHALLOW_MULT


def size555_label(mult):
    """배율 표기 — 화면·로그·푸시 공통(`1.5x`·`1.0x`·`0.7x`)."""
    m = _num(mult)
    if m is None:
        return "1.0x"
    return "%.1fx" % float(m)


def sized_budget(base, mult):
    """1종목 금액 × 배율 — 안전 상한(`HARD_MAX_ORDER` = 50만×1.5) 안으로 접는다."""
    b = _num(base) or 0
    m = _num(mult)
    if m is None or m <= 0:
        m = 1.0
    amt = int(round(float(b) * float(m)))
    if amt <= 0:
        return 0
    return int(max(MIN_BUDGET, min(HARD_MAX_ORDER, amt)))


def dist555_of(res, j=None, pair=""):
    """매수 시점 **직하위 분봉**의 555선 거리(%) — 신호 짝의 하위 프레임 기준.

    `5↔3` → 3분봉 · `10↔5` → 5분봉. `engine.analyze` 가 짝 블록마다 넣어 준 `dist555` 를 읽는다.
    신호 짝(`pair`) → 나머지 트리거 짝 순서로 보고, 어느 것도 없으면 None(→ 1.0배).
    """
    pairs = []
    for t in [str(pair or "")] + list((j or {}).get("tfs") or []) + list(engine.ULTRA_TRIGGER_TFS):
        t = str(t or "").replace("↔", "_").strip()
        if t and t not in pairs:
            pairs.append(t)
    for t in pairs:
        blk = (res or {}).get("tf_" + t) or {}
        v = _num(blk.get("dist555"))
        if v is not None:
            return round(float(v), 2)
    return None


def size555_info(res, j=None, sig=None, s=None):
    """이번 매수의 ⚖️ 차등 사이징 정보 — {'dist555', 'mult', 'label', 'on'}."""
    s = s or settings()
    dist = dist555_of(res, j, (sig or {}).get("pair"))
    mult = size555_mult(dist, s)
    return {"dist555": dist, "mult": mult, "label": size555_label(mult),
            "on": size555_on(s)}


# =============================================== 🛡️ 51종 과열 차단(점수 게이트)
def score51_on(s=None):
    """🛡️ 51종 과열 차단 스위치(기본 ON)."""
    return bool((s or settings()).get("score51_on", True))


def score51_max(s=None):
    """지금 설정의 51종 점수 상한(기본 22)."""
    s = s or settings()
    try:
        return int(round(float(s.get("score51_max", 22))))
    except (TypeError, ValueError):
        return 22


def bars5_for_score(code, s=None):
    """51종 점수를 계산할 5분봉(마감봉) — 메모리·디스크 캐시만 보고 **네트워크는 부르지 않는다**.

    순서: ① WebSocket book(200종목 감시 중이면 대부분 여기서 끝난다) →
           ② 방금 스캔이 받아 둔 5분봉(engine 보관) → ③ 키움 5분봉 디스크 캐시(5분 이내).
    어느 것도 없으면 [] — 이때는 점수를 모르므로 **매수를 막지 않는다**(기존 동작 유지).
    """
    code = str(code or "")
    if not code:
        return []
    try:
        f = _ws_feed_obj
        if f is not None:
            rows = f.bars5(code)
            if len(rows) >= 60:
                return rows
    except Exception:                       # noqa: BLE001 — 점수 계산이 매매를 막지 않는다
        pass
    try:
        rows = engine.bars5_cached(code)
        if len(rows) >= 60:
            return engine.completed_bars(rows, 5)
    except Exception:                       # noqa: BLE001
        pass
    try:
        rows = engine.completed_bars(engine.bars5_from_cache(code), 5)
        if len(rows) >= 60:
            return rows
    except Exception:                       # noqa: BLE001
        pass
    return []


def score51_gate(code, s=None, bars=None):
    """🛡️ **51종 과열 차단** 판정 한 건.

    5분봉 **마지막 마감봉**의 51종 보조지표 점수(ind51.py, 0~51)가 상한(`score51_max`, 기본 22)을
    넘으면 매수를 막는다. 4개월 240종목 검증(2026-12-16)에서 ≤ 22 만 남기면
    계좌 +12.60% → +15.46%, MDD 43% 감소였다.

    반환: {on, max, score(모르면 None), pass(bool), bar_ts, src, cached}
      · 스위치 OFF → pass True, score None
      · 봉이 모자라 점수를 모를 때 → **pass True(막지 않는다)** · `src`에 이유
    """
    s = s or settings()
    mx = score51_max(s)
    out = {"on": score51_on(s), "max": mx, "score": None, "pass": True,
           "bar_ts": 0, "src": "off" if not score51_on(s) else "none", "cached": False}
    if not out["on"]:
        return out
    rows = list(bars or []) if bars else bars5_for_score(code, s)
    if not rows or len(rows) < 60:
        out["src"] = "no_bars"
        return out
    try:
        got = ind51.score_for(code, rows)
    except Exception as e:                  # noqa: BLE001 — 계산 실패도 매매를 막지 않는다
        out["src"] = "error:" + str(e)[:40]
        return out
    sc = got.get("score")
    prio_sc = ind51.alpha3_priority_score(sc, got.get("bits"))
    out.update({"score": sc, "priority_score": prio_sc, "bar_ts": got.get("bar_ts") or 0,
                "cached": bool(got.get("cached")), "src": "bars"})
    if sc is None:
        out["src"] = "score_none"
        return out
    out["pass"] = int(sc) <= int(mx)
    return out


# =============================================================== 🚀 3번 전략 (v3)
#  2026-12-17 김규봉님 확정 — 1년 245거래일 · 단리 250만 · 2슬롯(50:50)
#    320건 · +539.1만(+215.64%) · 일평균 +0.482% · 고점대비 MDD -6.65% · 13/13달 흑자
#  판단은 `strat3.py`(순수 함수)가 하고, 여기서는 **실서버 봉·상태와 이어 붙이는 일**만 한다.
V3 = {
    "day": "",            # 이 캐시가 속한 날짜
    "blocked": [],         # 🛑 C12 축이 51점에 막힌 종목(그날 재진입 금지)
    "theme_at": 0.0,       # 테마 순위를 마지막으로 계산한 epoch
    "top3": [],            # 당일 Top 3 테마 이름
    "theme_avg": {},       # 테마별 평균 등락
    "eod_done": {},        # code -> 1 (15:25 종가 익절 판정을 마쳤다)
    "open09": {},          # code -> 09:00 시가 (아침 탄력 판정용)
    "top3_of": {},         # code -> True/False (진입 시점 Top3 여부 고정)
}


def v3_on(s=None):
    """지금 전략이 3번(2슬롯 · 익일 09:00)인가."""
    s = s or settings()
    return str(s.get("strategy") or "c12") == "v3"


def v3_slots(s=None):
    return max(1, int((s or settings()).get("v3_slots") or 2))


def v3_slot_krw(s=None):
    """슬롯 하나의 금액 — 계좌 ÷ 슬롯 수(250만·2슬롯 = 125만)."""
    s = s or settings()
    cap = float(s.get("v3_capital") or DEFAULTS["v3_capital"])
    return max(float(MIN_BUDGET), cap / float(v3_slots(s)))


def _v3_roll(now=None):
    """날이 바뀌면 3번 전략의 하루짜리 캐시를 비운다."""
    now = now or _now()
    day = now.strftime("%Y-%m-%d")
    if V3["day"] != day:
        V3.update({"day": day, "blocked": [], "theme_at": 0.0, "top3": [],
                   "theme_avg": {}, "eod_done": {}, "open09": {}, "top3_of": {}})
        strat3.clear_cache()


def _v3_theme_of(name):
    """종목명 → 테마(👑 대장주 탭과 같은 사전). 실패하면 기타."""
    try:
        import leaders
        return leaders.theme_of(name)
    except Exception:      # noqa: BLE001
        return "기타"


def v3_top3(now=None, force=False):
    """당일 Top 3 테마 — 감시 풀의 테마 평균 등락 순위(5분마다 갱신)."""
    now = now or _now()
    _v3_roll(now)
    if not force and V3["top3"] and (time.time() - float(V3["theme_at"] or 0)) < 300:
        return list(V3["top3"])
    with _ws_lock:
        items = list(_ws_meta.items())
    pool = [(code, str((m or {}).get("name") or code), _num((m or {}).get("chg")))
            for code, m in items]
    top3, avg = strat3.theme_top3(pool, _v3_theme_of)
    V3["top3"] = sorted(top3)
    V3["theme_avg"] = {k: round(v, 2) for k, v in avg.items()}
    V3["theme_at"] = time.time()
    return list(V3["top3"])


def v3_is_top3(code, name=None):
    """그 종목이 당일 Top 3 테마인가 — 진입 시점에 한 번 정해 고정한다."""
    code = str(code or "")
    got = V3["top3_of"].get(code)
    if got is not None:
        return bool(got)
    if name is None:
        name = str((_ws_meta.get(code) or {}).get("name") or code)
    theme = _v3_theme_of(name)
    val = bool(theme != "기타" and theme in (V3["top3"] or []))
    V3["top3_of"][code] = val
    return val


def v3_mkt_rt():
    """장중 동일가중 지수 — 감시 풀 종목 등락률 평균(직전 완료분 기준)."""
    with _ws_lock:
        vals = [_num((m or {}).get("chg")) for m in _ws_meta.values()]
    return strat3.mkt_rt([v for v in vals if v is not None])


def _v3_book(code):
    f = ws_feed_client()
    if f is None or not f.loaded(code):
        return None
    return f


def v3_evaluate(code, now=None, want_c12=True):
    """한 종목의 4축을 모두 본다 → (hits, res, j, ctx).

    C12 축은 실서버 정본 판정(`judge`)을 그대로 쓰고, window_low_ok 만 해제한다(3번 전략).
    """
    now = now or _now()
    f = _v3_book(code)
    if f is None:
        return [], None, None, {}
    s = settings()
    res = f.judge(code, quick=False)
    j = judge(res) if res else None
    bars = f.barset(code, now_ts=int(now.timestamp()))
    daily = f.daily(code)
    ctx = {"chg": (j or {}).get("chg"),
           "d555": strat3.d555(bars.get(5) or []),
           "mkt_rt": v3_mkt_rt(),
           "hot": strat3.slash_flags(daily),
           "rev_daily": strat3.daily_rev_mid(daily),
           "bars": bars,
           "in_pool": True}
    on = {"s1": bool(s.get("v3_s1", True)),
          "audit": bool(s.get("v3_audit", True)),
          "a11w60": bool(s.get("v3_a11w60", True)),
          "c2w1": bool(s.get("v3_c2w1", True)),
          "a99s15": bool(s.get("v3_a99s15", True))}
    hs = strat3.hits(bars, ctx, on, code=code)
    if want_c12 and j and j.get("ultra"):
        sig = _signal_info(res, j)
        hs.append({"sleeve": strat3.SLEEVE_C12, "pair": sig.get("pair") or "",
                   "n": sig.get("n"), "bar_start": sig.get("bar_start"),
                   "bar_time": sig.get("bar_time") or "",
                   "why": "짝선 C12+ 안전픽"})
    chg = ctx.get("chg")
    for h in hs:
        h["code"] = code
        h["chg"] = chg
    return hs, res, j, ctx


def _v3_score51_pair(code, s=None):
    """5분봉 51종 (게이트용 원점수, 우선순위용 알파3점 점수) 튜플."""
    g = score51_gate(code, s)
    sc = g.get("score")
    psc = g.get("priority_score")
    sc_i = int(sc) if isinstance(sc, (int, float)) else None
    psc_i = int(psc) if isinstance(psc, (int, float)) else sc_i
    return sc_i, psc_i


def _v3_score51(code, s=None):
    """5분봉 51종 점수(한 번 계산해 축별 상한에 같이 쓴다)."""
    sc, _ = _v3_score51_pair(code, s)
    return sc


def v3_entry_window(now):
    """3번 전략은 **정규장(09:00~15:18)** 에만 산다."""
    return strat3.in_reg_entry(now.time()) if hasattr(now, "time") else False


def _v3_open_slots(s=None):
    st = _state()
    held_v3 = [p for p in st["positions"] if p.get("v3")]
    return max(0, v3_slots(s) - len(held_v3))


def v3_status(s=None):
    """화면·모니터에 내려 줄 3번 전략 상태."""
    s = s or settings()
    if not v3_on(s):
        return {"on": False}
    st = _state()
    return {"on": True, "capital": int(s.get("v3_capital") or 0),
            "slots": v3_slots(s), "slot_krw": int(v3_slot_krw(s)),
            "free_slots": _v3_open_slots(s),
            "held": [{"code": p.get("code"), "name": p.get("name"),
                      "sleeve": p.get("sleeve"), "top3": bool(p.get("top3"))}
                     for p in st["positions"] if p.get("v3")],
            "top3": list(V3["top3"]), "theme_avg": dict(V3["theme_avg"]),
            "blocked": list(V3["blocked"]),
            "tp": float(s.get("v3_tp_pct") or 7.0),
            "sl": float(s.get("v3_sl_pct") or -6.0),
            "eod_tp": float(s.get("v3_eod_tp_pct") or 2.0),
            "window": "09:00~15:18 매수 · 15:25 종가 익절 · 익일 09:00/09:15 청산"}


# =============================================================== 🌙 종가베팅 (cb)
#  2026-12-18 김규봉님 확정 `B` = 신규 3번 전략 + 종가베팅
#    3번 320건을 1건도 바꾸지 않고 15:20 빈 슬롯에만 얹는다 — 1년 `+257.96%`(빈 칸 100%)
#    · `+236.26%`(빈 칸 50%) · MDD `-6.72%` · 13/13 · 거래량 통일 후 `+264.49%`
#  2026-12-19 김규봉님 확정 `Z-종가` — 조건만 교체(본체 3번·알파 3점은 그대로)
#    거래대금 배수 1.0배 **단독**(거래량 1.16배 필터 제거) · 등락 +4~+12% · 공휴일 전일 차단 없음
#    검증 `work/po_sim2s/audit_kk_cb_bal1_report.md` → 1년 `+280.69%`(종가 비중 1.0 · MDD 307,576원 · 13/13)
#  판단은 `closing_bet.py`(순수 함수)가 하고, 여기서는 **봉·주문·장부와 이어 붙이는 일**만 한다.
CB = {
    "day": "",              # 이 캐시가 속한 날짜 — 날이 바뀌면 비운다
    "buy_done": "",          # 15:20 판정을 끝낸 날짜(하루 한 번)
    "confirm_at": 0.0,       # 15:31 미체결 확인을 마지막으로 돈 epoch
    "regime": None,          # 코스닥 5일선 레짐(장전/캐시 확정 — 당일 장중 값 안 씀)
    "regime_at": 0.0,
    "vol": {},               # code -> (분자, 분모, 배수) — 하루 1회 계산 (Z-종가: 거래대금 배수)
    "daily": {},             # code -> [(날짜, 일거래대금)] — ka10081 통합 일봉
    "judge": [],             # 15:19 판정 결과(화면·로그용)
    "skip": "",              # 오늘 종가베팅을 안 한 이유
}
CB_LOCK = threading.RLock()
CB_MAX_VOL_CHECKS = 24       # 15:20 에 거래대금(2 TR × 종목)을 확인할 최대 종목 수(초당 3회 유량)
CB_SHADOW_CHECKS = 3         # 빈 칸이 없어도 그림자로 남길 후보를 확인할 최대 종목 수(주문 0)
CB_RETRY_S = 12.0            # 09:00~09:05 시장가 폴백 재시도 간격(10~15초)
CB_RETRY_TO = dt.time(9, 5)  # 이 시각까지 안 팔리면 수동 확인 알림
CB_LATE_RETRY_S = 60.0       # 알림 뒤에도 남아 있으면 1분 간격으로 계속(잔고 확인 후 남은 수량만)
CB_JUDGE_KEEP = 12           # 화면에 남기는 판정 후보 수
# 거래대금 조회 훅 — 테스트는 네트워크 없이 가짜를 꽂는다
_cb_min_fn = None            # (code) -> [{t,o,h,l,c,v}] ka10080 {code}_AL 1분봉(오름차순)
_cb_daily_fn = None          # (code) -> [{dt,trde_qty}] ka10081 {code}_AL 일봉(최신순)
CB_DAILY_LIST_KEY = "stk_dt_pole_chart_qry"


def set_cb_fetchers(min_fn=None, daily_fn=None):
    """🌙 종가베팅 거래대금 원천을 바꿔 끼운다(테스트용 · 왕복 없이 돌린다)."""
    global _cb_min_fn, _cb_daily_fn
    if min_fn is not None:
        _cb_min_fn = min_fn
    if daily_fn is not None:
        _cb_daily_fn = daily_fn


def _cb_minute_bars(code):
    """`ka10080 {code}_AL` 1분봉(통합) — 분자(09:00~15:19 누적 거래대금)의 원천."""
    if _cb_min_fn is not None:
        return _cb_min_fn(code) or []
    rows = client().chart_pages({"stk_cd": f"{code}_AL", "tic_scope": "1",
                                 "upd_stkpc_tp": "1"}, 1)
    return engine.kc_rows_to_bars(rows)


def _cb_daily_bars(code, now=None):
    """`ka10081 {code}_AL` 일봉(통합) — 분모(D-1 까지 20거래일 평균 일거래대금)의 원천."""
    # rows 필드: dt(YYYYMMDD) · cur_prc(종가) · trde_qty(거래량)
    if _cb_daily_fn is not None:
        return _cb_daily_fn(code) or []
    now = now or _now()
    return client().list_pages(kiwoom.CHART_PATH, "ka10081",
                               {"stk_cd": f"{code}_AL",
                                "base_dt": now.strftime("%Y%m%d"),
                                "upd_stkpc_tp": "1"},
                               CB_DAILY_LIST_KEY, 1)


def _cb_on(s=None):
    """🌙 종가베팅 스위치(기본 OFF)."""
    try:
        return bool((s or settings()).get("cb_enabled", False))
    except Exception:              # noqa: BLE001
        return False


def _cb_slot_pct(s=None):
    """빈 칸 비중 — 0.5(50% 워밍업) / 1.0(100%)."""
    try:
        return closing_bet.slot_pct((s or settings()).get("cb_slot_pct"))
    except Exception:              # noqa: BLE001
        return closing_bet.SLOT_PCT_DEFAULT


def _cb_roll(now=None):
    """날이 바뀌면 종가베팅의 하루짜기 캐시를 비운다."""
    now = now or _now()
    day = now.strftime("%Y-%m-%d")
    if CB["day"] != day:
        CB.update({"day": day, "buy_done": "", "confirm_at": 0.0,
                   "regime": None, "regime_at": 0.0,
                   "vol": {}, "daily": {}, "judge": [], "skip": "",
                   "kospi_set": False, "kospi": None,
                   "morning_set": False, "morning": "",
                   "shadow_day": ""})


def _cb_free_slots(s=None):
    """지금 빈 칸 — 3번 슬롯 중 보유도 15:20 대기 주문도 없는 자리.

    15:25 종가 익절은 **반영하지 않는다**(15:20 판정 시점의 빈 칸 그대로 — 브리프 확정).
    """
    s = s or settings()
    st = _state()
    held = [p for p in st["positions"] if p.get("v3")]
    pend = len([p for p in (st.get("cb_pending") or []) if p.get("day") == _now().strftime("%Y-%m-%d")])
    return max(0, v3_slots(s) - len(held) - pend)


def _cb_regime():
    """코스닥 5일선 레짐 — **D-1 확정 종가** 기준(장전/캐시). 실패면 None."""
    now = _now()
    got = CB.get("regime")
    if got is not None:
        return got
    try:
        import leaders                    # noqa: PLC0415 — 순환 import 회피
        reg = leaders.regime_check() or {}
    except Exception as e:                # noqa: BLE001 — 레짐을 몰라도 엔진은 돈다
        CB["regime_at"] = time.time()
        _log("cb", why=f"🌙 종가베팅 — 코스닥 5일선 확인 실패({str(e)[:60]}) · 오늘은 안 사요",
             cb=True, skip=True)
        return None
    CB["regime"] = reg
    CB["regime_at"] = time.time()
    return reg


def _cb_prev_close(f, code, today):
    """전일 종가 — 틱 등락률에서 역산하고, 없으면 D-1 일봉 종가."""
    try:
        last = f.last(code) or {}
        px, chg = last.get("price"), last.get("chg")
        if px and chg is not None:
            d = 1.0 + float(chg) / 100.0
            if d > 0:
                return round(float(px) / d, 2)
    except Exception:                     # noqa: BLE001
        pass
    closes = closing_bet.daily_closes(f.daily(code), today)
    return closes[-1] if closes else None


def _cb_vol(code, now):
    """🌙 종가베팅 **거래대금** 분자·분모·배수 — **하루 1회만 조회**하고 캐시한다.

    분자 = `ka10080 {code}_AL` 분봉 09:00~15:19 누적 거래대금 `Σ abs(종가)×거래량`
    분모 = `ka10081 {code}_AL` 일봉 **D-1 까지** 20거래일 평균 일거래대금 `abs(종가)×거래량`
    (이름은 기존 `_cb_vol` 그대로 — 이제 거래량(주)이 아니라 거래대금(원) 배수다)
    """
    hit = CB["vol"].get(str(code))
    if hit is not None:
        return hit
    today = now.strftime("%Y-%m-%d")
    try:
        bars1 = closing_bet.regular_rows(_cb_minute_bars(str(code)), today)
        num = closing_bet.turnover_numerator(bars1)
    except Exception as e:                # noqa: BLE001 — 조회 실패는 그 종목만 건너뛴다
        CB["vol"][str(code)] = (None, None, None)
        _note(f"🌙 종가베팅 거래대금 조회 실패 {code}: {str(e)[:60]}")
        return CB["vol"][str(code)]
    daily = CB["daily"].get(str(code))
    if daily is None:
        try:
            daily = closing_bet.daily_turnovers(_cb_daily_bars(str(code), now), today)
        except Exception as e:            # noqa: BLE001
            daily = []
            _note(f"🌙 종가베팅 일봉 조회 실패 {code}: {str(e)[:60]}")
        CB["daily"][str(code)] = daily
    den = closing_bet.turnover_denominator(daily)
    out = (num, den, closing_bet.turnover_ratio(num, den))
    CB["vol"][str(code)] = out
    return out


def _cb_candidates(now, s, limit=None):
    """15:19 판정 — 조건을 모두 통과한 후보(상승률 낮은 순).

    ① 등락 `+4~+12%` ② 종가 ≥ 당일(09:00~15:19) 고가 × 0.98 ③ 과열 제외
    ④ 거래대금 통합/통합 `1.0배` 단독(거래량 배수 없음) ⑤ DART 위험 제외 · 보유·당일 진입 중복 제외
    `limit` 은 거래대금(2 TR × 종목)을 확인할 최대 종목 수 — 빈 칸이 없는 날의 그림자는 3으로 줄인다.
    """
    f = ws_feed_client()
    if f is None:
        return []
    today = now.strftime("%Y-%m-%d")
    st = _state()
    held = {str(p.get("code")) for p in st["positions"]}
    entered = {str(c) for c in (st.get("entered") or [])}
    pend = {str(p.get("code")) for p in (st.get("cb_pending") or [])
            if p.get("day") == today}
    with _ws_lock:
        codes = [str(c) for c in _ws_meta.keys()]
    price_pass = []
    for code in codes:
        if code in held or code in entered or code in pend:
            continue
        try:
            if not f.loaded(code):
                continue
            rows = closing_bet.regular_rows(f.series(code, 1), today)
            px = closing_bet.judge_price(rows)
            hi = closing_bet.day_high(rows)
            prev = _cb_prev_close(f, code, today)
            chg = closing_bet.chg_pct(px, prev)
        except Exception:                  # noqa: BLE001 — 한 종목 오류가 판정을 막지 않는다
            continue
        if not closing_bet.chg_ok(chg):
            continue
        if not closing_bet.high_ok(px, hi):
            continue
        if closing_bet.hot_excluded(closing_bet.daily_closes(f.daily(code), today)):
            continue
        meta = _ws_meta.get(code) or {}
        price_pass.append({"code": code, "name": str(meta.get("name") or code),
                           "market": str(meta.get("market") or "KOSPI"),
                           "nxt": meta.get("nxt"), "judge_px": float(px),
                           "high": float(hi), "prev_close": (float(prev) if prev else None),
                           "chg": float(chg)})
    price_pass.sort(key=closing_bet.rank_key)
    cap = int(limit or CB_MAX_VOL_CHECKS)
    out, judged = [], []
    for c in price_pass[:cap]:
        if not _state()["enabled"]:
            break
        num, den, ratio = _cb_vol(c["code"], now)
        ok = closing_bet.turnover_ok(num, den)
        row = dict(c, vol_x=(round(ratio, 2) if ratio is not None else None),
                   vol_ok=bool(ok), dart=False, vol_num=num, vol_den=den)
        if not ok:
            judged.append(row)
            continue
        if dart_filter_on(s) and _dart_gate_block(c["code"], c["name"]):
            row["dart"] = True
            judged.append(row)
            continue
        judged.append(row)
        out.append(row)
    CB["judge"] = judged[:CB_JUDGE_KEEP]
    return out

def _cb_auction_px(code, now):
    """15:30 종가 동시호가 체결가 — WS 1분봉 15:20 이후 봉의 종가(없으면 시세)."""
    try:
        f = ws_feed_client()
        today = now.strftime("%Y-%m-%d")
        rows = [r for r in (f.series(code, 1) or [])
                if closing_bet._day_of(r.get("t")) == now.date()
                and dt.datetime.fromtimestamp(int(r["t"]), KST).time() >= dt.time(15, 20)]
        if rows and rows[-1].get("c"):
            return float(rows[-1]["c"])
    except Exception:                     # noqa: BLE001
        pass
    try:
        return float(_quote(code, (_ws_meta.get(str(code)) or {}).get("market"), fresh=True) or 0) or None
    except Exception:                     # noqa: BLE001
        return None


def _cb_buy_one(cand, now, s, budget):
    """한 종목 15:20 동시호가 매수 주문 — 장부 등록은 15:31 체결 확인 뒤."""
    code = str(cand["code"])
    price = float(cand.get("judge_px") or 0)
    qty = closing_bet.qty_for(budget, price)
    if qty < 1:
        _log("skip", code=code, name=cand.get("name"), price=round(price, 2),
             why=f"🌙 종가베팅 — 1주 {int(price):,}원 > 빈 칸 금액 {int(budget):,}원", cb=True)
        return None
    st = _state()
    mode = st.get("mode") or "paper"
    ord_no, failed = "", False
    if mode == "live":
        try:
            ord_no = client().buy_order(code, qty, dmst_stex_tp="KRX")
        except Exception as e:            # noqa: BLE001 — 15:31 안전망이 미체결·유령 주문을 정리한다
            failed = True
            _log("error", code=code, name=cand.get("name"), qty=qty, price=round(price, 2),
                 why=f"🌙 종가베팅 매수 주문 실패(KRX 동시호가): {str(e)[:80]}", mode=mode, cb=True)
    row = {"code": code, "name": cand.get("name"), "market": cand.get("market"),
           "nxt": cand.get("nxt"), "qty": int(qty), "judge_px": round(price, 2),
           "high": cand.get("high"), "prev_close": cand.get("prev_close"),
           "chg": cand.get("chg"), "vol_x": cand.get("vol_x"),
           "budget": int(budget), "ord_no": ord_no, "failed": bool(failed),
           "day": now.strftime("%Y-%m-%d"),
           "at": now.isoformat(timespec="seconds"), "mode": mode}
    with _exec_lock:
        st = _state()
        pend = [p for p in (st.get("cb_pending") or []) if isinstance(p, dict)]
        pend.append(row)
        st["cb_pending"] = pend[-8:]
        _save()
    vx = cand.get("vol_x")
    _log("cb", code=code, name=cand.get("name"), qty=qty, price=round(price, 2),
         why=(f"🌙 종가베팅 — 15:20 동시호가 매수 주문 ({int(budget):,}원 · 빈 칸 "
              f"{int(round(_cb_slot_pct(s) * 100))}% · 거래대금 "
              f"{(f'{float(vx):.2f}배' if vx is not None else '-')} · "
              f"등락 {float(cand.get('chg') or 0):+.2f}%)"),
         mode=mode, cb=True, ord_no=ord_no, vol_x=vx,
         judge_px=round(price, 2), chg=cand.get("chg"))
    return row


def _cb_buy_round(now, s):
    """15:20 한 번 — 레짐 → 빈 칸 → 후보 → 상승률 낮은 순으로 빈 칸만큼.

    빈 칸이 없거나 자리가 모자라 못 산 후보는 **그림자 로그**(`data/closing_shadow_log.csv`)에
    상위 1~2순위만 남긴다(주문 0 · 다음 날 09:00 시가로 가정수익률 후행 기록).
    """
    CB["skip"] = ""
    today = now.strftime("%Y-%m-%d")
    if not v3_on(s):
        CB["skip"] = "3번 전략이 아니라 종가베팅을 쓰지 않아요"
        _log("cb", why="🌙 종가베팅 — " + CB["skip"], cb=True, skip=True)
        return []
    if s.get("pause_new_buys"):
        CB["skip"] = "신규 매수 정지(⏸️)·종가베팅도 쉼"
        _log("cb", why="🌙 종가베팅 — " + CB["skip"], cb=True, skip=True)
        return []
    reg = _cb_regime()
    if not reg or reg.get("regime_ok") is not True:
        CB["skip"] = f"코스닥 5일선 확인 실패({(reg or {}).get('error') or '자료 없음'})"
        _log("cb", why="🌙 종가베팅 — " + CB["skip"], cb=True, skip=True)
        return []
    if reg.get("regime_on") is not True:
        CB["skip"] = (f"코스닥 {reg.get('kosdaq_close')}(5일선 {reg.get('kosdaq_ma5')}) "
                       "— 5일선 아래라 종가베팅 안 해요")
        _log("cb", why="🌙 종가베팅 — " + CB["skip"], cb=True, skip=True)
        return []
    slots = _cb_free_slots(s)
    cands = _cb_candidates(now, s, limit=(CB_MAX_VOL_CHECKS if slots > 0 else CB_SHADOW_CHECKS))
    picks = closing_bet.pick(cands, slots)
    _log("cb", why=(f"🌙 종가베팅 15:19 판정 — 조건 통과 {len(cands)}종목 · 빈 칸 {slots} · "
                     f"코스닥 5일선 위({reg.get('diff_pct')}%p)"), cb=True, n=len(cands),
         slots=slots, ok=True)
    # 📊 그림자 — 못 산 후보 1~2순위(빈 칸 0 이거나 2순위로 밀린 자리)
    rest = [c for c in cands if not any(p["code"] == c["code"] for p in picks)]
    if rest:
        why_shadow = "빈 칸 0" if slots <= 0 else "2순위 탈락"
        try:
            rows = []
            for i, c in enumerate(rest[:2]):
                if slots <= 0:
                    reason = "빈 칸 0"
                else:
                    rank = len(picks) + 1 + i          # 실제 순위(빈 칸 2개면 3순위부터)
                    reason = "2순위 탈락" if rank == 2 else f"{rank}순위 탈락"
                rows.extend(live_log.shadow_add([c], today, now=now, reason=reason))
            if rows:
                _log("cb", why=(f"📊 종가베팅 그림자 — 못 산 후보 {len(rows)}종목 기록"
                                 f"({why_shadow} · 주문 0)"), cb=True, shadow=True)
        except Exception as e:             # noqa: BLE001 — 그림자 기록이 매매를 막지 않는다
            _note(f"종가베팅 그림자 기록 실패: {str(e)[:80]}")
    if slots <= 0:
        CB["skip"] = "2슬롯이 다 찾어 빈 칸이 없어요"
        return []
    if not picks:
        CB["skip"] = "조건을 모두 넘은 종목이 없어요"
        return []
    budget = closing_bet.slot_budget(v3_slot_krw(s), _cb_slot_pct(s))
    rows = []
    for c in picks:
        if _cb_free_slots(s) <= 0:
            break
        row = _cb_buy_one(c, now, s, budget)
        if row:
            rows.append(row)
    return rows

def _cb_cancel_open(code, qty=None):
    """안전망 — 그 종목의 오늘 미체결 매수를 찾아 취소한다(주문번호를 못 받은 경우)."""
    try:
        rows = client().order_detail(code=code, qry_tp="2", sell_tp="2") or []
    except Exception as e:                # noqa: BLE001
        _note(f"🌙 종가베팅 미체결 조회 실패 {code}: {str(e)[:60]}")
        return False
    done = False
    for r in rows:
        try:
            if str(r.get("ord_no") or ""):
                unfilled = kiwoom.num(r.get("unfilled_qty") if r.get("unfilled_qty") is not None
                                      else r.get("rmnd_qty")) or 0
                if unfilled > 0:
                    client().cancel_order(str(r["ord_no"]), code, int(unfilled),
                                          dmst_stex_tp="KRX")
                    done = True
        except Exception:                 # noqa: BLE001
            continue
    return done


def _cb_register(now, row, fill_px, qty, ord_no, fill_state="filled"):
    """15:31 체결된 종가베팅을 장부에 올린다(빈 칸 확인 · 중복 확인)."""
    s = settings()
    st = _state()
    code = str(row["code"])
    with _exec_lock:
        st = _state()
        if any(str(p.get("code")) == code for p in st["positions"]):
            return None
        if _cb_free_slots(s) <= 0:
            _log("warn", code=code, name=row.get("name"),
                 why="🌙 종가베팅 — 체결됐지만 빈 칸이 없어 장부에 못 넣음(계좌 확인 필요)",
                 cb=True, ord_no=ord_no)
            return None
        qty = int(qty or 0)
        px = float(fill_px or row.get("judge_px") or 0)
        if qty <= 0 or px <= 0:
            return None
        mode = str(row.get("mode") or st.get("mode") or "paper")
        cost = px * qty
        if mode == "paper":
            cash = float(st.get("paper_cash") or 0)
            if cash < cost:
                _log("skip", code=code, name=row.get("name"),
                     why=f"🌙 종가베팅 — 가상 예수금 부족({int(cash):,} < {int(cost):,})", cb=True)
                return None
            st["paper_cash"] = cash - cost
            _save()
    cand = {"code": code, "name": row.get("name"), "market": row.get("market"),
            "nxt": row.get("nxt")}
    j = {"cb": True, "v3": False, "domino": 0, "daily_gap": None, "daily_ok": None,
         "tfs_str": "", "sleeve": "CB", "top3": False}
    pos = _new_pos(now, cand, code, qty, row.get("judge_px") or px, px, "close", "KRX",
                   False, mode, j, row.get("budget") or cost, ord_no, fill_state,
                   {"pair": "cb"}, size=None)
    pos["cb"] = True
    pos["strategy"] = "cb"
    pos["cb_judge_px"] = row.get("judge_px")
    pos["cb_buy_px"] = round(float(px), 2)
    pos["cb_vol_x"] = row.get("vol_x")
    pos["cb_chg"] = row.get("chg")
    pos["cb_prev_close"] = row.get("prev_close")
    pos["cb_high"] = row.get("high")
    return _register_buy(now, cand, pos, j, row.get("budget") or cost,
                         {"pair": "cb"}, ord_no)


def _cb_confirm(now, s=None):
    """15:31 — 오늘 낸 종가베팅 매수 주문의 체결을 확인한다.

    전량 체결 → 장부 등록 · 미체결/부분 → `kt10003` 잔량 취소 · 거부 → 취소하고 **슬롯 원복**.
    """
    s = s or settings()
    st = _state()
    pend = [p for p in (st.get("cb_pending") or []) if isinstance(p, dict)]
    if not pend:
        return 0
    today = now.strftime("%Y-%m-%d")
    # ⚠️ 처리 중인 대기 주문은 **빈 칸으로 돌려놓고** 확인한다 — 대기 2건이 서로의 칸을 먹으면
    #    체결된 주문을 장부에 못 넣는다(종가베팅은 15:20 에 빈 칸을 이미 확정했다).
    with _exec_lock:
        _state()["cb_pending"] = []
        _save()
    keep, done = [], 0
    for row in pend:
        if str(row.get("day") or "") != today:
            continue                          # 어제 주문 — 버린다
        code = str(row.get("code") or "")
        qty = int(row.get("qty") or 0)
        mode = str(row.get("mode") or "paper")
        ord_no = str(row.get("ord_no") or "")
        if mode == "paper":
            px = _cb_auction_px(code, now) or float(row.get("judge_px") or 0)
            if _cb_register(now, row, px, qty, "", "paper"):
                done += 1
            continue
        if not ord_no:
            _cb_cancel_open(code)
            _log("warn", code=code, name=row.get("name"), qty=qty,
                 why="🌙 종가베팅 — 주문번호 없음 · 미체결 주문 취소·슬롯 원복", cb=True)
            continue
        fill = _confirm_fill(code, ord_no, qty, "buy")
        state = str(fill.get("state") or "unknown")
        filled = int(fill.get("filled") or 0)
        fill_px = float(fill.get("fill_px") or 0) or float(row.get("judge_px") or 0)
        remain = max(0, qty - filled)
        if state == "unknown":
            keep.append(row)                  # 조회 실패 — 다음 바퀴에 다시 본다(취소하지 않는다)
            continue
        if remain > 0:
            if not _cancel_rest(code, ord_no, remain, "KRX"):
                _log("warn", code=code, name=row.get("name"), ord_no=ord_no, qty=remain,
                     why="🌙 종가베팅 미체결 잔량 취소 실패 — 계좌 확인(kt00004) 필요", cb=True)
        if filled <= 0:
            _log("unfilled", code=code, name=row.get("name"), ord_no=ord_no, qty=qty,
                 price=round(float(row.get("judge_px") or 0), 2),
                 why=f"🌙 종가베팅 미체결 — 취소·슬롯 원복({state})", cb=True)
            continue
        if _cb_register(now, row, fill_px, filled, ord_no, state):
            done += 1
    with _exec_lock:
        _state()["cb_pending"] = keep[-8:]
        _save()
    CB["confirm_at"] = time.time()
    return done


def _cb_price(pos):
    """종가베팅 청산용 현재가 — 실시간 → REST 순."""
    code = str(pos.get("code"))
    px = _ws_price(code)
    if px:
        return float(px)
    try:
        return float(_quote(code, pos.get("market"), fresh=True) or 0) or None
    except Exception:                     # noqa: BLE001
        return None


def _cb_place_sell(pos, now):
    """익일 08:30~08:55 — KRX **장전 동시호가 매도**를 미리 넣어 09:00 시가로 전액 청산.

    `kt10001` KRX + `trde_tp="3"`(시장가) — `61`(장전 시간외)은 쓰지 않는다(전일 종가 체결).
    """
    today = now.strftime("%Y-%m-%d")
    code = str(pos.get("code"))
    qty = int(pos.get("qty") or 0)
    mode = pos.get("mode") or "paper"
    if qty <= 0:
        return None
    if mode == "paper":
        pos["cb_sell_day"] = today
        pos["cb_sell_ord"] = ""
        pos["cb_sell_at"] = now.isoformat(timespec="seconds")
        _save()
        _log("cb", code=code, name=pos.get("name"), qty=qty,
             why="🌙 종가베팅 — 익일 08:30 장전 동시호가 매도 접수(가상 · 09:00 시가)",
             cb=True, mode=mode)
        return None
    try:
        # ⚠️ KRX · trde_tp="3"(시장가) — `61`(장전 시간외 종가)은 전일 종가에 팔린다. 절대 금지.
        ord_no = client().sell_order(code, qty, dmst_stex_tp="KRX", price=None)
    except Exception as e:                # noqa: BLE001 — 주문 실패는 09:00 시장가 폴백이 이어받는다
        _log("error", code=code, name=pos.get("name"), qty=qty,
             why=f"🌙 종가베팅 매도 주문 실패(KRX 08:30 장전 동시호가): {str(e)[:80]}",
             cb=True, mode=mode)
        return None                       # 엔진은 끄지 않는다 — 3번 15:25 익절을 지키기 위해
    pos["cb_sell_day"] = today
    pos["cb_sell_ord"] = ord_no
    pos["cb_sell_at"] = now.isoformat(timespec="seconds")
    _save()
    _log("cb", code=code, name=pos.get("name"), qty=qty, ord_no=ord_no,
         why="🌙 종가베팅 — 익일 08:30 장전 동시호가 매도 접수(KRX 시장가 → 09:00 시가)",
         cb=True, mode=mode)
    return None


def _cb_settle(pos, now, s=None):
    """익일 09:00 — 장전 동시호가 매도가 체결됐는지 확인하고 장부를 정리한다.

    `pos["cb_settle"]` 에 결과를 남긴다: `filled`(전량) · `partial`(일부) ·
    `nofill`(전량 미체결·취소) · `unknown`(조회 실패 — **팔지 않고 기다린다**).
    """
    s = s or settings()
    code = str(pos.get("code"))
    qty = int(pos.get("qty") or 0)
    mode = pos.get("mode") or "paper"
    ord_no = str(pos.get("cb_sell_ord") or "")
    if qty <= 0:
        pos["cb_settle"] = "filled"
        return None
    if mode == "paper":
        px = _cb_open_price(pos, now)
        if not px:
            pos["cb_settle"] = "unknown"
            return None
        pos["cb_settle"] = "filled"
        pos["cb_open_px"] = round(float(px), 2)
        return _book_exit(pos, qty, px, price=px, why=closing_bet.WHY_SELL,
                          mode=mode, ord_no="", fill_state="paper")
    if not ord_no:
        # 08:30 주문이 없었다(서버가 늦게 켜짐·거부) — 바로 시장가 폴백
        pos["cb_settle"] = "nofill"
        return None
    fill = _confirm_fill(code, ord_no, qty, "sell")
    state = str(fill.get("state") or "unknown")
    filled = int(fill.get("filled") or 0)
    fill_px = float(fill.get("fill_px") or 0)
    remain = max(0, qty - filled)
    if state == "unknown" or (filled <= 0 and state not in ("unfilled", "cancelled")):
        pos["cb_settle"] = "unknown"
        _log("warn", code=code, name=pos.get("name"), ord_no=ord_no, qty=qty,
             why="🌙 종가베팅 — 09:00 체결 확인 실패 · 팔지 않고 다시 확인(중복 매도 금지)",
             cb=True, mode=mode)
        return None
    if filled <= 0:
        if remain > 0:
            _cancel_rest(code, ord_no, remain, "KRX")
        pos["cb_settle"] = "nofill"
        _log("warn", code=code, name=pos.get("name"), ord_no=ord_no, qty=qty,
             why=f"🌙 종가베팅 — 장전 주문 미체결({state}) · 잔량 취소 후 시장가 폴백",
             cb=True, mode=mode)
        return None
    if remain > 0:
        if not _cancel_rest(code, ord_no, remain, "KRX"):
            _log("warn", code=code, name=pos.get("name"), ord_no=ord_no, qty=remain,
                 why="🌙 종가베팅 잔량 취소 실패 — 계좌 확인(kt00004) 필요", cb=True, mode=mode)
    pos["cb_settle"] = ("filled" if remain <= 0 else "partial")
    pos["cb_open_px"] = round(float(fill_px), 2)      # 장전 동시호가 체결가 = 09:00 시가
    pos["cb_last_fill_px"] = round(float(fill_px), 2)
    return _book_exit(pos, filled, fill_px, price=fill_px, why=closing_bet.WHY_SELL,
                      mode=mode, ord_no=ord_no, fill_state=state)


def _cb_open_px(code, now):
    """익일 **09:00 시가** — WS 09:00 1분봉의 시가, 없으면 현재가."""
    code = str(code)
    try:
        f = ws_feed_client()
        start = int(dt.datetime(now.year, now.month, now.day, 9, 0, tzinfo=KST).timestamp())
        rows = [r for r in (f.series(code, 1) or []) if int(r.get("t") or 0) == start]
        if rows and rows[0].get("o"):
            return float(rows[0]["o"])
    except Exception:                     # noqa: BLE001
        pass
    try:
        px = _ws_price(code) or _quote(code, (_ws_meta.get(code) or {}).get("market"), fresh=True)
        return float(px) if px else None
    except Exception:                     # noqa: BLE001
        return None


def _cb_open_price(pos, now):
    """포지션 기준 09:00 시가."""
    return _cb_open_px(pos.get("code"), now)


def _account_qty(code):
    """실제 계좌 보유 수량(미체결 확인 포함 잔고) — 조회 실패는 None.

    재시도 직전에 이 값으로 **남은 수량만** 판다(이미 체결된 물량 중복 매도 금지).
    """
    code = str(code or "")
    if not code:
        return None
    try:
        acct = test_account()
    except Exception as e:                # noqa: BLE001
        _note(f"🌙 종가베팅 잔고 조회 실패: {str(e)[:60]}")
        return None
    if not acct.get("ok"):
        return None
    for h in acct.get("holdings") or []:
        if str(h.get("code")) == code:
            return int(h.get("qty") or 0)
    return 0                              # 보유 목록에 없으면 0주(이미 다 팔림)


def _cb_shadow_close(now):
    """15:31 — 오늘 기록한 그림자 후보에 15:30 종가(동시호가 체결가)를 채운다."""
    today = now.strftime("%Y-%m-%d")
    n = 0
    for r in live_log.shadow_rows():
        if str(r.get("거래일")) != today or r.get("15:30종가"):
            continue
        px = _cb_auction_px(str(r.get("종목코드")), now)
        if px:
            n += live_log.shadow_set_close(today, str(r.get("종목코드")), px)
    return n


def _cb_shadow_open(now):
    """익일 09:00 — 어제까지 그림자 후보에 09:00 시가·가정수익률을 후행 기록한다."""
    today = now.strftime("%Y-%m-%d")
    n = 0
    for r in live_log.shadow_waiting(today):
        code = str(r.get("종목코드"))
        px = _cb_open_px(code, now)
        if px:
            n += live_log.shadow_set_open(str(r.get("거래일")), code, px)
    return n


def _cb_alert_stuck(pos, now):
    """09:05 까지 청산이 안 끝났다 — 수동 확인 알림(하루 한 번)."""
    today = now.strftime("%Y-%m-%d")
    if pos.get("cb_alert_day") == today:
        return False
    pos["cb_alert_day"] = today
    code = str(pos.get("code"))
    qty = int(pos.get("qty") or 0)
    _log("error", code=code, name=pos.get("name"), qty=qty,
         why=f"🚨 종가베팅 청산 미완료 — 09:05 까지 미체결(잔량 {qty}주) · 수동 확인 필요",
         cb=True, mode=pos.get("mode") or "paper")
    _note(f"🚨 {code} 종가베팅 청산 미완료 — 수동 확인이 필요해요")
    _push_trade("🚨 종가베팅 청산 미완료",
                "%s %d주 · 09:05 까지 미체결 — 키움 앱에서 직접 확인해 주세요" % (
                    pos.get("name") or code, qty), tag="radar-cb-alert-" + code)
    _save()
    return True


def _cb_market_sell(pos, now, why, qty=None):
    """시장가 폴백 청산 — KRX 정규장(09:00~15:20) 시장가.

    `qty` 를 주면 **그 수량만** 판다(계좌 잔고로 확인한 남은 잔량 · 중복 매도 금지).
    """
    price = _cb_price(pos) or float(pos.get("price") or 0)
    if not price or price <= 0:
        return None
    return _exit(pos, price, why, exchange=("KRX", False), qty=qty)


def _cb_exit_check(pos, now, s=None):
    """🌙 종가베팅 청산 — 익일 08:30 장전 동시호가 접수 → 09:00 확인 → 09:00~09:05 재시도.

    · 산 날(entry_day)에는 아무 것도 하지 않는다 — 3번 전략의 손절·익절·장마감 규칙을 타지 않는다.
    · **09:00~09:05 는 10~15초 간격으로 재시도**하고, 매번 **계좌 잔고(kt00004)** 로 남은 수량을
      확인해 **그 잔량에 대해서만** 시장가 주문을 낸다(이미 체결된 물량 중복 매도 금지).
    · 09:05 에도 남아 있으면 **수동 확인 알림**을 보낸다.
    """
    s = s or settings()
    if not pos.get("cb"):
        return None
    today = now.strftime("%Y-%m-%d")
    entry_day = str(pos.get("entry_day") or "")
    if entry_day >= today:
        return None
    if now.weekday() >= 5:
        return None
    t = now.time()
    if closing_bet.in_premarket_sell_window(t) and pos.get("cb_sell_day") != today:
        _cb_place_sell(pos, now)
        return None
    if t < dt.time(9, 0, 10):
        return None
    # ① 장전 동시호가 주문의 체결 확인 — 09:00 시가 매칭 직후 한 번
    if pos.get("cb_open_checked") != today:
        pos["cb_open_checked"] = today
        act = _cb_settle(pos, now, s)
        if act:
            return act
        if str(pos.get("cb_settle") or "") == "unknown":
            return None                   # 확인 전에는 절대 다시 매도하지 않는다(중복 매도 방지)
        if not any(p is pos for p in _state()["positions"]):
            return None
    # ② 09:00~09:05 — VI·미체결 잔량은 10~15초 간격으로 시장가 재시도
    gap = CB_RETRY_S
    if t > CB_RETRY_TO:
        _cb_alert_stuck(pos, now)          # 09:05 — 수동 확인 알림(하루 한 번)
        gap = CB_LATE_RETRY_S              # 그 뒤로도 1분 간격으로 남은 잔량만 계속 청산 시도
    last = float(pos.get("cb_try_at") or 0.0)
    if last and (now.timestamp() - last) < gap:
        return None
    pos["cb_try_at"] = now.timestamp()
    qty = int(pos.get("qty") or 0)
    mode = pos.get("mode") or "paper"
    if mode != "paper":
        live_qty = _account_qty(pos.get("code"))
        if live_qty is None:
            _log("warn", code=pos.get("code"), name=pos.get("name"),
                 why="🌙 종가베팅 — 계좌 잔고 조회 실패 · 중복 매도 방지로 이번 재시도는 건너뜀",
                 cb=True, mode=mode)
            return None
        if live_qty <= 0:
            # 이미 다 팔렸다 — 장부만 정리(판 값은 마지막 체결가/현재가)
            px = float(pos.get("cb_last_fill_px") or 0) or _cb_price(pos) or \
                float(pos.get("entry_price") or 0)
            pos["cb_settle"] = "filled"
            return _book_exit(pos, qty, px, price=px, why=closing_bet.WHY_SELL, mode=mode,
                              ord_no=str(pos.get("cb_sell_ord") or ""), fill_state="filled")
        qty = min(qty, int(live_qty)) if qty > 0 else int(live_qty)
    pos["cb_vi_fallback"] = True
    why = ("🌙 종가베팅 — 익일 09:00 시장가 폴백 청산" if str(pos.get("cb_settle")) == "partial"
           else "🌙 종가베팅 — 장전 매도 미체결 · 09:00 시장가 청산")
    return _cb_market_sell(pos, now, why, qty=qty)


def _cb_watch(now=None):
    """🌙 종가베팅 스케줄러 — `_loop` 이 1초마다 부른다.

    15:20 매수 판정 · 15:31 체결 확인 · 08:30 장전 매도 접수 · 09:00 체결 확인.
    """
    now = now or _now()
    if not _state().get("enabled"):
        return False
    if now.weekday() >= 5:
        return False
    with CB_LOCK:
        try:
            s = settings()
            _cb_roll(now)
            t = now.time()
            today = now.strftime("%Y-%m-%d")
            if (_cb_on(s) and v3_on(s) and closing_bet.in_buy_window(t)
                    and CB.get("buy_done") != today):
                CB["buy_done"] = today
                _cb_buy_round(now, s)
                return True
            if (closing_bet.in_confirm_window(t)
                    and time.time() - float(CB.get("confirm_at") or 0.0) >= 20.0):
                if _state().get("cb_pending") or []:
                    _cb_confirm(now, s)
                _cb_shadow_close(now)          # 📊 그림자 후보의 15:30 종가(주문 0)
                CB["confirm_at"] = time.time()
                return True
            if closing_bet.in_premarket_sell_window(t) or t >= dt.time(9, 0, 10):
                if t >= dt.time(9, 0, 10) and CB.get("shadow_day") != today:
                    CB["shadow_day"] = today
                    _cb_shadow_open(now)       # 📊 어제 그림자 후보의 09:00 시가 후행 기록
                for pos in [p for p in list(_state()["positions"]) if p.get("cb")]:
                    if _cb_exit_check(pos, now, s):
                        return True
        except Exception as e:            # noqa: BLE001 — 종가베팅 오류가 엔진을 멈추지 않는다
            _note("🌙 종가베팅 오류: " + str(e)[:100])
    return False


def judge(res):
    """engine 판정 결과 → (ultra 여부, 도미노 개수, 참고값).

    ⚡ 안전픽은 설정 두 스위치를 따른다 — 둘 다 **기본 ON**:
      `require_daily_support` 🛡️ 일봉 60봉 바닥지지(-1.5%) · `lower_long5_filter` 🧱 직하위 장기 5선 역배열.
    바닥지지를 끄면 `ultra_raw`(68건 모드)로 판정하고, `daily_ok` 로 배지 상태를 알린다.
    """
    tfs = [lab for key, lab, _h, _l in engine.TF_SPECS
           if (res.get(key) or {}).get("hits")]
    # 짝 라벨 배열 + 직하위 프레임(m1·m3·m5) 배열·EMA(e1·e3·e5)·장기 5선(l1·l3·l5)을 한 번에
    htf = engine.htf_map(res)
    chg = engine.chg_pct(res.get("price"), res.get("prev_close"))
    dom, dom_tfs = engine.domino_count(tfs)
    gap = res.get("daily_gap_pct")
    s = settings()
    long5_on = bool(s.get("lower_long5_filter", True))
    team = res.get("team_rev") or {}
    use_team = bool(s.get("use_team_rev", False))
    use_team_h = bool(s.get("use_team_h_rev", False))
    strict, raw = engine.ultra_flags(tfs, htf, chg, res.get("daily_align"),
                                    res.get("today_tv_eok"), daily_gap=gap,
                                    lower_long5_filter=long5_on,
                                    use_team_rev=use_team, use_team_h_rev=use_team_h,
                                    team_rev=team)
    # 🚀 3번 전략은 window_low_ok(일봉 60봉 바닥지지)를 **해제**한 C12B 축을 쓴다(검증안 그대로)
    need = bool(s.get("require_daily_support", True)) and not v3_on(s)
    l5 = engine.ultra_long5_state(tfs, htf)
    return {"ultra": bool(strict if need else raw), "ultra_raw": bool(raw),
            "daily_ok": (None if gap is None else engine.daily_gap_ok(gap)),
            "daily_gap": gap, "tfs": tfs, "tfs_str": ",".join(tfs),
            "long5": l5, "long5_ok": (l5 == engine.ALIGN_REV) if l5 else None,
            "team": team, "team_ok": bool(team.get("T1") and team.get("T0") and team.get("H")),
            "domino": dom, "domino_tfs": dom_tfs, "chg": chg, "htf": htf}


def _candidates():
    if _candidates_fn is None:
        return []
    try:
        rows = _candidates_fn() or []
    except Exception as e:  # noqa: BLE001
        _note(f"후보 목록을 못 받았어요: {str(e)[:80]}")
        return []
    out, seen = [], set()
    for c in rows:
        code = str(c.get("code") or "")
        if len(code) != 6 or code in seen:
            continue
        # 🚫 ETF·ETN·선물·인버스·레버리지·스팩은 매수·구독 풀에 절대 넣지 않는다
        #    (유니버스에서 이미 걸러지지만, 다른 후보 출처가 붙어도 여기서 다시 막는다)
        if kiwoom.is_non_stock_name(c.get("name")):
            continue
        # 🛡️ 관리종목·투자주의환기·거래정지·정리매매도 같은 이유로 다시 막는다
        #    (유니버스가 flags 를 붙여 주고, 상태 칸이 있는 후보는 그것으로도 본다)
        if str(c.get("flags") or "") or kiwoom.is_blocked_stock(c):
            continue
        seen.add(code)
        out.append(c)
    return out


def _chg_key(c):
    """동시 포착 우선순위 키 — 진입 시점 등락률이 **낮은**(더 눌린) 종목 먼저.

    10일치 키움 시뮬레이션(266건)에서 같은 시간대에 2종목 이상 잡혔을 때
    등락률 최저 우선이 당일 +2.14%·D+1 +1.41% (+5% 도달 29%)로 거래대금 1위 우선
    (당일 +0.93%·D+1 +0.04%·17%)보다 크게 앞섰다. 등락률을 모르는 종목은 맨 뒤로.
    """
    v = _num(c.get("chg"))
    return float("inf") if v is None else float(v)


def _buy_pass(now=None):
    """거래대금 200 → '+3% 미만' 먼저 100슬롯 → 등락 +3% 미만 → engine 초단타 안전픽 → 매수."""
    now = now or _now()
    s = settings()
    st = _state()
    acts = []
    if not st["enabled"]:
        return acts
    _roll_day(now)
    if v3_on(s):
        # 🚀 3번 전략은 실시간(WS) 봉으로만 판정한다 — REST 3분 순환(C12 규칙)으로 사면 안 된다
        _note("🚀 3번 전략 — 실시간(WS) 감시가 붙으면 매수를 시작해요")
        return acts
    if s["pause_new_buys"]:
        return acts          # ⏸️ 신규 매수만 정지 — 보유 감시(_sell_pass)는 계속 돈다
    if not _in_entry_window(now):
        return acts
    if (st.get("mode") or "paper") == "live" and not _order_exchange(now):
        # 💰 실전은 주문 가능 시간(프리 08:00~ / 정규 09:00~ / 애프터 ~19:58)에만 주문한다
        _note("주문 가능 시간 대기 — 실전 주문은 프리·정규·애프터장에만 나가요")
        day = now.strftime("%Y-%m-%d")
        if not any(e.get("side") == "wait" for e in st["log"] if e.get("day") == day):
            _log("wait", why="주문 가능 시간 대기 (실전 주문 보류)")
        return acts
    if _busy_fn is not None:
        try:
            if _busy_fn():
                _note("스캔·백테스트가 도는 중이라 매수 탐색을 잠시 양보했어요")
                return acts
        except Exception:  # noqa: BLE001
            pass
    if len(st["positions"]) >= int(s["max_positions"]):
        return acts

    held = {p.get("code") for p in st["positions"]}
    entered = set(st.get("entered") or [])
    # ⚖️ 차등 사이징이 켜져 있으면 1.5배까지 커질 수 있다 — 1주 값이 그 상한보다 큰 종목만 거른다
    budget = float(max_order_budget(s)) * (SIZE555_MAX if size555_on(s) else 1.0)
    pool = []
    for c in _candidates():
        code = c["code"]
        if code in held or code in entered:
            continue
        chg = _num(c.get("chg"))
        if chg is not None and chg >= CHG_MAX:
            continue          # 이미 +3% 넘게 오른 종목은 초단타 대상이 아니다
        px = _num(c.get("price"))
        if px and px > budget:
            continue          # 1주도 못 사는 종목은 판정(4초) 전에 걸러낸다
        pool.append(c)
    if not pool:
        with _lock:
            _scan["last_summary"] = "후보 0종목 — 살 만한 후보가 없었어요"
            _scan["last_finished_at"] = _now().strftime("%H:%M:%S")
            _scan["pool_size"] = 0
            _scan["running"] = False
            _scan["current_name"] = ""
            _scan["current_code"] = ""
        return acts

    # 회차마다 이어서 본다(앞에서부터 계속 같은 종목만 보지 않도록 커서 회전)
    if not _buy_busy.is_set():
        _buy_busy.set()      # _loop 밖에서 직접 부른 경우(테스트·수동)도 잠금
        own_lock = True
    else:
        own_lock = False
    done = 0
    passes = 0
    try:
        start = int(st.get("cursor") or 0) % len(pool)
        order = pool[start:] + pool[:start]
        # 🎯 한 바퀴 안에서 여러 종목이 잡히면 **등락률 낮은 순**으로 먼저 판정·매수
        batch = sorted(order[:int(s["scan_per_cycle"])], key=_chg_key)
        with _lock:
            # 📡 이번 회차 현황 — 화면이 몇 초마다 이 값을 받아 간다
            _scan["cycle_no"] = int(_scan.get("cycle_no") or 0) + 1
            _scan["running"] = True
            _scan["done"] = 0
            _scan["total"] = len(batch)
            _scan["cursor"] = start
            _scan["pool_size"] = len(pool)
            _scan["last_started_at"] = now.strftime("%H:%M:%S")
            _scan["current_name"] = ""
            _scan["current_code"] = ""
        t0 = time.time()
        for c in batch:
            st = _state()
            if not st["enabled"]:
                break
            if len(st["positions"]) >= int(s["max_positions"]):
                break
            if time.time() - t0 > float(s["cycle_budget_s"]):
                break
            code = c["code"]
            name = str(c.get("name") or code)
            market = str(c.get("market") or "KOSPI")
            done += 1
            with _lock:
                _scan["current_name"] = name
                _scan["current_code"] = code
                _scan["done"] = done
            try:
                res = (_scan_fn or _default_scan)(code, market)
            except Exception as e:  # noqa: BLE001
                _note(f"{name} 판정 실패: {str(e)[:60]}")
                _scan_feed_add(code, name, "skip", f"판정 실패: {str(e)[:40]}")
                continue
            j = judge(res)
            if not j["ultra"]:
                _scan_feed_add(code, name, "skip", _skip_reason(res, j))
                continue
            passes += 1
            price = float(res.get("price") or 0)
            if price <= 0:
                price = _quote(code, market) or 0
            if price <= 0:
                _scan_feed_add(code, name, "skip", "안전픽 · 📡 현재가 미수신")
                _missed_note(code, name, {"reason": "price_missing"}, cand=c, j=j, src="scan")
                continue
            # ⚖️ 555 깊이 차등 사이징 — 신호 짝의 직하위 555선 거리로 금액 배율을 정한다
            sig_info = _signal_info(res, j)
            size = size555_info(res, j, sig_info, s)
            cap = sized_budget(pair_budget(s, j), size["mult"])
            qty = int(int(cap) // price)
            if qty < 1:
                _scan_feed_add(code, name, "skip", "안전픽 · 💰 1주 가격 초과")
                _log("skip", code=code, name=name, price=round(price, 2),
                     why=f"1주 값({int(price):,}원)이 1종목 금액({int(cap):,}원)보다 커요")
                _missed_note(code, name,
                             {"reason": "unit_over_cap",
                              "detail": f"1주 {int(price):,}원 > 1종목 {int(cap):,}원"},
                             cand=c, j=j, price=price, size=size, sig=sig_info, src="scan")
                continue
            miss = {}
            act = _enter(now, c, price, qty, j, budget=cap, sig=sig_info, size=size,
                         miss=miss)
            if act:
                _scan_feed_add(code, name, "pass",
                               f"⚡ 안전픽{_daily_suffix(j)}{_size_suffix(size)} · {int(act['qty'])}주 매수")
                acts.append(act)
            else:
                _missed_note(code, name, miss, cand=c, j=j, price=price, size=size,
                             sig=sig_info, src="scan")
                _scan_feed_add(code, name, "skip", _miss_feed_text(miss))
            if not _state()["enabled"]:
                break
        # 커서를 이번에 살펴본 만큼 앞으로
        with _lock:
            _state()["cursor"] = (start + done) % max(1, len(pool))
            _save()
    finally:
        with _lock:
            _scan["running"] = False
            _scan["done"] = done
            _scan["current_name"] = ""
            _scan["current_code"] = ""
            _scan["last_finished_at"] = _now().strftime("%H:%M:%S")
            _scan["last_summary"] = f"{done}종목 확인 · 안전픽 {passes} · 매수 {len(acts)}"
        if own_lock:
            _buy_busy.clear()
    return acts


def _default_scan(code, market):
    # 🕯️ 자동매매 진입 판정은 **완성봉 확정 후**에만 — 진행 중인 반쪽 분봉은 뺀다
    return engine.scan_stock(code, market, timeout=18.0, chart_points=0,
                             chart_if_hits=False, completed_only=True)


# ------------------------------------------------- 🧾 주문 후 실제 체결 확인
def _fill_snapshot(code, ord_no, side="buy"):
    """주문 하나의 체결 상태 — 훅(테스트) 또는 키움 kt00007.

    반환은 `kiwoom.parse_order_detail()` 모양:
      {found, ord_qty, filled, remain, fill_px, cancelled, state}
    """
    fn = _fill_fn
    if fn is not None:
        return fn(code, ord_no, side) or {}
    sell_tp = "2" if side == "buy" else "1"     # 2=매수, 1=매도
    return client().check_fill(ord_no, code, sell_tp=sell_tp)


def _confirm_fill(code, ord_no, qty, side="buy"):
    """체결 확인의 **안전 껍데기** — 무슨 일이 있어도 예외를 밖으로 던지지 않는다.

    (조회가 터져도 매매 루프가 멈추면 안 된다 → unknown 으로 기존 폴백)
    """
    try:
        return _confirm_fill_inner(code, ord_no, qty, side)
    except Exception as e:  # noqa: BLE001
        return {"state": "unknown", "filled": 0, "fill_px": None,
                "remain": int(qty or 0), "error": f"{type(e).__name__}: {str(e)[:60]}",
                "polls": 0, "waited_s": 0.0, "ord_qty": int(qty or 0)}


def _confirm_fill_inner(code, ord_no, qty, side="buy"):
    """주문 후 **짧게 폴링**해서 실제 체결을 확인한다.

    반환: {state, filled, fill_px, remain, error, polls, waited_s, ord_qty}
      state  "filled" 전량 · "partial" 일부 · "unfilled" 0 · "unknown" 조회 실패/못 찾음

    · 시장가(KRX 정규장)는 첫 조회에 바로 전량이 잡힌다.
    · 최유리지정가(프리·애프터)는 안 체결되거나 일부만 체결될 수 있어 끝까지 본다.
    · `fill_wait_s` 가 0 이면 예전처럼 바로 돌려준다(state="unknown" → 판정가로 장부).
    · 조회가 계속 실패해도 **먹통이 되지 않는다** — unknown 으로 돌려주고 부르는 쪽이
      기존 안전 폴백(주문번호 보존 + 경고 로그)으로 처리한다.
    """
    s = settings()
    wait_s = float(s.get("fill_wait_s") or 0)
    poll_s = max(0.3, float(s.get("fill_poll_s") or 1.2))
    out = {"state": "unknown", "filled": 0, "fill_px": None, "remain": int(qty),
           "error": "", "polls": 0, "waited_s": 0.0, "ord_qty": int(qty),
           "disabled": False}
    if not ord_no or wait_s <= 0:
        out["disabled"] = wait_s <= 0      # 설정으로 끈 것 — 경고가 아니라 옛 방식
        return out
    t0 = _clock_fn()
    snap = {}
    while True:
        out["polls"] += 1
        try:
            snap = _fill_snapshot(code, ord_no, side) or {}
            out["error"] = ""
        except Exception as e:  # noqa: BLE001
            snap = {}
            out["error"] = f"{type(e).__name__}: {str(e)[:60]}"
        st = str(snap.get("state") or "")
        if st and st != "not_found":
            out["state"] = st
            out["filled"] = int(snap.get("filled") or 0)
            out["fill_px"] = snap.get("fill_px")
            out["remain"] = int(snap.get("remain") if snap.get("remain") is not None
                               else max(0, int(qty) - out["filled"]))
            out["ord_qty"] = int(snap.get("ord_qty") or int(qty))
            if st == "filled":
                out["state"] = "filled"
                out["filled"] = max(int(out["filled"]), int(qty))
                out["remain"] = 0
                break
            if out["filled"] >= int(qty):
                out["state"] = "filled"
                out["remain"] = 0
                break
        out["waited_s"] = round(_clock_fn() - t0, 2)
        if _clock_fn() + poll_s > t0 + wait_s:
            break
        _fill_wait_yield()
        _sleep_fn(poll_s)
    out["waited_s"] = round(_clock_fn() - t0, 2)
    if out["state"] in ("unfilled", "cancelled"):
        out["filled"] = int(out.get("filled") or 0)
    if out["state"] != "unknown" and 0 < out["filled"] < int(qty):
        out["state"] = "partial"
    return out


def _fill_wait_yield():
    """체결 확인 대기 중 한 번 양보 — 실시간 워커 스레드라면 그 사이 **손절·익절 판정**을 돌린다.

    매수 폴링(최대 8초)이 보유 손절을 늦추지 않게. 틱 가격만 쓰므로 가볍다.
    """
    if threading.current_thread().name != "trader-ws":
        return
    try:
        _ws_exit_pass()
    except Exception:  # noqa: BLE001
        pass


def _cancel_rest(code, ord_no, qty, exchange, note=""):
    """미체결 잔량 취소 — 성공하면 True. 실패해도 예외를 밖으로 던지지 않는다.

    ⚠️ `qty` 는 반드시 1주 이상(0 은 '전량 취소'라 사고 방지로 막혀 있다).
    """
    q = int(qty or 0)
    if q <= 0 or not ord_no:
        return False
    try:
        if _cancel_fn is not None:
            return bool(_cancel_fn(code, ord_no, q, exchange))
        client().cancel_order(ord_no, code, q, dmst_stex_tp=exchange)
        return True
    except Exception as e:  # noqa: BLE001
        _note(f"미체결 취소 실패 {code}: {str(e)[:60]}{(' · ' + note) if note else ''}")
        return False


def _signal_info(res, j):
    """매수 로그용 신호 근거 — 실제 트리거된 짝의 `pair`·`n`·`ma_h`·`bar_start`.

    포착이 10↔5·5↔3 둘 다면 **당일 첫 돌파(today_break) 봉**이 있는 짝을 고른다.
    (월요일 사후 대조: 그 봉이 마감될 때 신호가 유지됐는지 = 휩소 비율)
    """
    tfs = [t for t in engine.ULTRA_TRIGGER_TFS if t in (j.get("tfs") or [])]
    picks = []
    for rank, t in enumerate(tfs):
        d = (res or {}).get("tf_" + t) or {}
        for h in (d.get("hits") or []):
            if isinstance(h, dict):
                picks.append((0 if h.get("today_break") else 1, rank, t, h))
    if picks:
        picks.sort(key=lambda x: (x[0], x[1]))    # 당일 첫 돌파 봉 우선, 그다음 트리거 순서
        _tb, _rk, t, pick = picks[0]
        bar_start = pick.get("break_ts")
        return {"pair": t, "n": pick.get("n"), "n2": pick.get("n2"),
                "ma_h": pick.get("ma_h"), "ma_l": pick.get("ma_l"),
                "bar_start": int(bar_start) if bar_start else None,
                "bar_time": (dt.datetime.fromtimestamp(int(bar_start), KST).strftime("%H:%M:%S")
                             if bar_start else ""),
                "signal_at": _now().isoformat(timespec="seconds")}
    return {"pair": (tfs[0] if tfs else ""), "n": None, "n2": None, "ma_h": None,
            "ma_l": None, "bar_start": None, "bar_time": "",
            "signal_at": _now().isoformat(timespec="seconds")}


def _new_pos(now, cand, code, qty, order_px, fill_px, sess, exch, after, mode, j, cap,
             ord_no, fill_state, sig, qty_ord=None, size=None):
    """보유 장부 한 건 — 체결가(`fill_px`)를 진입가로 쓴다(가상은 판정가).

    `size` 는 ⚖️ 555 깊이 차등 사이징 정보(`size555_info`) — dist555·배율을 같이 남긴다.
    """
    order_px = round(float(order_px), 2)
    fill_px = round(float(fill_px), 2)
    slip = round((fill_px / order_px - 1.0) * 100.0, 3) if order_px > 0 else 0.0
    size = size or {}
    return {
        "code": code, "name": str(cand.get("name") or code),
        "market": str(cand.get("market") or "KOSPI"),
        "qty": int(qty), "entry_price": fill_px,
        "entry_at": now.isoformat(timespec="seconds"),
        "entry_day": now.strftime("%Y-%m-%d"),
        # 🚀 3번 전략 — 축·Top3 여부·익일 09:00/09:15 청산 상태
        "v3": bool(j.get("v3")), "sleeve": str(j.get("sleeve") or ""),
        "top3": bool(j.get("top3")), "v3_phase": "held" if j.get("v3") else "",
        "v3_open09": None, "v3_ext": False, "v3_eod_ret": None,
        "sess": sess, "exchange": (exch or "KRX") if mode == "live" else "paper",
        "after": bool(after), "nxt": cand.get("nxt"),
        "mode": mode, "domino": int(j.get("domino") or 0),
        "daily_gap": j.get("daily_gap"), "daily_ok": j.get("daily_ok"),
        "tfs": j.get("tfs_str") or "", "ord_no": ord_no,
        "price": fill_px, "ret_pct": 0.0,
        "peak_pct": 0.0, "trough_pct": 0.0, "rolling_active": False, "budget": int(cap),
        # 🧾 월요일 사후 대조용 — 판정가·체결가·슬리피지·체결상태
        "order_px": order_px, "fill_px": fill_px, "slip_pct": slip,
        "qty_ord": int(qty_ord if qty_ord is not None else qty),
        "fill_state": fill_state,
        "pair": sig.get("pair") or "", "n": sig.get("n"), "ma_h": sig.get("ma_h"),
        "bar_start": sig.get("bar_start"), "signal_at": sig.get("signal_at") or "",
        # ⚖️ 555 깊이 차등 사이징 — 매수 시점 직하위 555선 거리(%)와 적용 배율(사후 추적용)
        "dist555": _num(size.get("dist555")),
        "size_mult": (float(size.get("mult")) if _num(size.get("mult")) is not None else 1.0),
        "size_label": str(size.get("label") or size555_label(size.get("mult"))),
        # 🛡️ 51종 과열 차단 — 진입 당시 5분봉 점수(몰랐으면 None) · 상한
        "score51": (int(j["score51"]) if isinstance(j.get("score51"), (int, float)) else None),
        "score51_max": (int(j["score51_max"]) if isinstance(j.get("score51_max"), (int, float)) else None),
        # 📒 로그용 — 작은 분봉 11≤33 정배열이면 -5점 우대를 받은 자리(판정에는 이미 반영됨)
        "small_golden": bool(j.get("small_golden")),
    }


def _register_buy(now, cand, pos, j, cap, sig, ord_no):
    """장부에 넣고 매수 로그를 남긴다(잠금 안). 이미 같은 종목이 있으면 None."""
    with _exec_lock:
        st = _state()
        code = pos["code"]
        if any(p.get("code") == code for p in st["positions"]):
            return None
        st["positions"].append(pos)
        entered = list(st.get("entered") or [])
        if code not in entered:
            entered.append(code)
        st["entered"] = entered[-100:]
        st["last_trade_at"] = now.isoformat(timespec="seconds")
        _log("buy", code=code, name=pos["name"], qty=int(pos["qty"]),
             price=pos["entry_price"], mode=pos["mode"], ord_no=ord_no,
             market=pos.get("market"), sess=pos.get("sess") or "",
             entry_day=pos.get("entry_day") or "",
             tfs=pos["tfs"], pair=pos.get("pair") or "", n=pos.get("n"),
             ma_h=pos.get("ma_h"), bar_start=pos.get("bar_start"),
             bar_time=sig.get("bar_time") or "", signal_at=pos.get("signal_at") or "",
             order_px=pos.get("order_px"), fill_px=pos.get("fill_px"),
             slip_pct=pos.get("slip_pct"), qty_ord=pos.get("qty_ord"),
             fill_state=pos.get("fill_state"), exchange=pos.get("exchange") or "",
             after=bool(pos.get("after")), chg=_num(cand.get("chg")),
             # ⚖️ 555 깊이 차등 사이징 — 사후 대조용(거리%·배율·적용 금액)
             dist555=pos.get("dist555"), size_mult=pos.get("size_mult"),
             size_label=pos.get("size_label") or "", budget=int(pos.get("budget") or 0),
             # 🛡️ 51종 과열 차단 — 진입 당시 5분봉 점수(사후 대조용)
             score51=pos.get("score51"), score51_max=pos.get("score51_max"),
             v3=bool(pos.get("v3")),
             **({"cb": True, "judge_px": pos.get("cb_judge_px"),
                 "buy_px": pos.get("cb_buy_px"), "vol_x": pos.get("cb_vol_x")}
                if pos.get("cb") else {}),
             why=(closing_bet.WHY_BUY
                  + (f" · 거래대금 {pos['cb_vol_x']}배" if pos.get("cb_vol_x") is not None else "")
                  + (f" · 등락 {float(pos['cb_chg']):+.2f}%" if pos.get("cb_chg") is not None else "")
                  if pos.get("cb") else
                  f"🚀 3번 전략 · {strat3.RANK_LABEL.get(pos.get('sleeve'), pos.get('sleeve') or '')}"
                  + (" · 👑Top3 익절해제" if pos.get("top3") else "")
                  + (f" · 🛡️51종 {pos['score51']}점" if pos.get("score51") is not None else "")
                  + " · 익일 09:00 청산" if pos.get("v3") else
                  f"⚡ 초단타 안전픽 (도미노 {pos['domino']}/4{_daily_suffix(j)})")
                 + (f" · ⚖️{pos['size_label']}" if pos.get("size_label") else "")
                 + ((f" · 🛡️51종 {pos['score51']}점") if (pos.get("score51") is not None and not pos.get("v3")) else ""))
        _save()
        if not st.get("enabled"):
            # 체결 확인(최대 몇 초) 중에 OFF·긴급 청산이 들어온 경우 — 보유에는 실되 감시는 멈춤
            _log("warn", code=code, name=pos["name"], ord_no=ord_no, qty=int(pos["qty"]),
                 price=pos["entry_price"], mode=pos["mode"],
                 why="체결 확인 중 자동매매가 OFF 됨 — 보유에 등록했지만 손절 감시는 멈춘 상태(확인 필요)")
    _push_trade(("💰 매수 체결" if pos.get("mode") == "live" else "🧪 매수 체결(가상)"),
                "%s %d주 · %s원 · %s %s%s%s" % (
                    pos["name"], int(pos["qty"]), format(int(round(float(pos["entry_price"]))), ","),
                    "🌙 종가베팅" if pos.get("cb") else "⚡",
                    pos.get("tfs") or ("15:30 종가" if pos.get("cb") else "안전픽"),
                    (" · 도미노 %d/4" % int(pos["domino"])) if int(pos.get("domino") or 0) >= 2 else "",
                    _size_suffix({"label": pos.get("size_label"),
                                  "dist555": pos.get("dist555")})),
                tag="radar-buy-" + code)
    _journal_entry(pos, cand, j)
    # 📒 실전 로그 CSV — [3번 전략]·[종가베팅] 체결을 고정 컬럼으로 한 줄 연다
    try:
        live_log.record_open(pos, meta=_live_meta(pos, settings(), now=now), now=now)
    except Exception as e:          # noqa: BLE001 — 기록 실패가 매매를 막지 않는다
        print(f"[live_log] 매수 기록 실패: {str(e)[:120]}", flush=True)
    return {"code": code, "name": pos["name"], "qty": int(pos["qty"]),
            "price": pos["entry_price"],
            "why": (closing_bet.WHY_BUY if pos.get("cb") else
                    (f"🚀 3번 전략 · {strat3.RANK_LABEL.get(pos.get('sleeve'), '')}"
                     if pos.get("v3") else "⚡ 초단타 안전픽")),
            "mode": pos["mode"], "ord_no": ord_no,
            "fill_px": pos.get("fill_px"), "order_px": pos.get("order_px"),
            "slip_pct": pos.get("slip_pct"), "fill_state": pos.get("fill_state")}


def _enter(now, cand, price, qty, j, budget=None, sig=None, size=None, miss=None):
    """한 종목 매수(가상=장부, 실전=현재 시간대·종목에 맞는 거래소로 주문).

    중복 매수는 잠금 안에서 다시 확인하고, **실전은 주문 뒤 실제 체결을 확인**한다.
      · 전량 체결 → 실제 체결가(`fill_px`)·체결수량으로 장부 등록 + 슬리피지 기록
      · 부분 체결 → 체결된 수량만 등록 + 미체결 잔량 취소 요청
      · 전량 미체결 → 잔량 취소 요청 + **장부에 넣지 않음**(가짜 보유·없는 손절 방지)
      · 체결 조회가 실패하면 기존 안전 폴백 — 판정가로 등록하고 주문번호·경고를 남긴다
    🧪 가상은 예전처럼 즉시 체결로 장부에 넣는다(키움 API 호출 없음).

    `budget` 은 이 매수에 적용할 1종목 금액 — 짝별 금액(`order_krw_5_3`·`order_krw_10_5`)에
    ⚖️ 555 깊이 배율(1.5·1.0·0.7)을 곱한 값이다. 안 주면 `budget_per_stock`(현행).
    `sig` 는 신호 근거(`_signal_info`) — 로그의 pair·n·ma_h·bar_start·signal_at.
    `size` 는 ⚖️ 차등 사이징 근거(`size555_info`) — 장부·로그·푸시에 dist555·배율로 남는다.
    `miss` 는 호출자가 넘기는 빈 딕셔너리 — **못 산 사유 코드/상세**를 채워 준다(`_missed_note`).

    · 정규장(09:00~15:18)          → KRX 시장가
    · 프리(08:05~08:48)·애프터 초반(15:42~15:59) → NXT 최유리지정가 · NXT 미상장 종목은 제외
    · 애프터마켓(16:00~19:50)      → KRX+NXT 동시 개장 — NXT 상장은 NXT, **미상장은 KRX 최유리지정가**
    """
    s = settings()
    code = str(cand["code"])
    cap = float(budget if budget else s["budget_per_stock"])
    sess, _default_ex = _entry_session(now, s)
    exch, after = _route(sess, cand.get("nxt"), now)
    sig = dict(sig or {})
    order_px = round(float(price), 2)
    mid_block = _midday_blocked(now, s)
    out = miss if isinstance(miss, dict) else {}

    def _no(reason, detail=""):
        """매수하지 않은 사유를 남기고 None — 매매 흐름은 예전과 똑같이 끝난다."""
        out["reason"] = str(reason or "")
        out["detail"] = str(detail or "")[:140]
        return None

    with _exec_lock:
        st = _state()
        if any(p.get("code") == code for p in st["positions"]):
            return _no("already_holding")
        # 체결 확인 중인 종목도 다시 사지 않는다(장부 등록 전 중복 주문 방지)
        if code in set(st.get("entered") or []) or code in _pending:
            return _no("already_entered")
        if v3_on(s):
            # 🚀 3번 전략 — 최대 보유는 **슬롯 수**(2)이고, 그 밖의 종목(현행 전략 보유)은 슬롯을 먹지 않는다
            if _v3_open_slots(s) <= 0:
                return _no("max_positions",
                           f"3번 전략 슬롯이 다 찾어요 ({v3_slots(s)}슬롯)")
        elif len(st["positions"]) >= int(s["max_positions"]):
            return _no("max_positions",
                       f"보유 {len(st['positions'])}종목 / 최대 {int(s['max_positions'])}종목")
        cost = float(price) * qty
        if cost > cap + 1e-6:
            return _no("over_cap", f"{int(cost):,}원 > 1종목 {int(cap):,}원")
        if not st.get("enabled") and "손실한도" in str(st.get("off_reason") or ""):
            return _no("daily_loss_limit", str(st.get("off_reason") or "")[:100])
        if mid_block:
            return _no("lunch_blocked", "12:30~15:41 신규 진입 차단(skip_midday)")
        # 🛡️ 51종 과열 차단 — 5분봉 마지막 마감봉 점수가 상한을 넘으면 사지 않는다
        #    (2026-12-16 · 기본 ON · 상한 22점 · 스위치 OFF면 아예 건너뛴다)
        #    🚀 3번 전략은 **축별 상한**이다 — C12 ≤22 · 감사 3종 ≤35 · S1 무제한(`j["v3_score51_max"]`).
        if j.get("v3"):
            lim = j.get("v3_score51_max")
            j["score51"] = j.get("score51")
            j["score51_max"] = lim
            if score51_on(s) and lim is not None:
                sc = j.get("score51")
                if sc is None:
                    g51 = score51_gate(code, s)
                    sc = g51.get("score")
                    j["score51"] = sc
                if sc is not None and int(sc) > int(lim):
                    _log("skip", code=code, name=cand.get("name"), price=order_px,
                         why=f"🚀 3번 · {j.get('sleeve')} 51종 {int(sc)}점 > 상한 {int(lim)}점")
                    return _no("score51_hot",
                               f"{j.get('sleeve')} 51종 {int(sc)}점 > 상한 {int(lim)}점")
        elif score51_on(s):
            g51 = score51_gate(code, s)
            j["score51"] = g51.get("score")
            j["score51_max"] = g51.get("max")
            j["score51_ok"] = bool(g51.get("pass"))
            if g51.get("score") is not None and not g51.get("pass"):
                _log("skip", code=code, name=cand.get("name"), price=order_px,
                     why=f"🛡️ 51종 {g51['score']}점 > 상한 {g51['max']}점 — 과열 차단·당일 포기")
                # 🛑 당일 포기(skip) — 한 번 과열로 막힌 종목은 그날 다시 사지 않는다.
                #    점수가 식은 다음 분봉에 다시 사던 동작(retry)은 4개월 +22.33%였고,
                #    당일 포기(skip)는 +26.42% · MDD -387,569 → -231,997원(work/po_sim/m4_s51.py).
                #    `_roll_day`가 날짜가 바뀌면 이 목록을 비우므로 차단은 당일 하루만 간다.
                ent = list(st.get("entered") or [])
                if code not in ent:
                    ent.append(code)
                st["entered"] = ent[-100:]
                _save()
                return _no("score51_hot",
                           f"51종 {g51['score']}점 > 상한 {g51['max']}점 · 당일 포기")
        mode = st.get("mode") or "paper"
        if sess and exch is None:
            # NXT 단독 시간대(프리·애프터 초반)에는 NXT 미상장 종목을 사지 않는다 — 🧪 가상도 같은 규칙
            when = "프리마켓" if sess == "pre" else "애프터마켓 초반(NXT 단독)"
            _log("skip", code=code, name=cand.get("name"), price=order_px,
                 why=f"NXT 미상장 종목 — {when} 매수 제외", mode=mode)
            return _no("nxt_unlisted", f"{when} · NXT 미상장")
        if mode == "live" and qty > 1 and (exch == "NXT" or after):
            # 최유리호가로 체결돼 판정가보다 조금 높을 수 있어 2% 여유(NXT · KRX 애프터마켓)
            qty = max(1, int(cap // (float(price) * 1.02)))
            cost = float(price) * qty
        if mode == "paper":
            cash = float(st.get("paper_cash") or 0)
            if cash < cost:
                _log("skip", code=code, name=cand.get("name"), price=order_px,
                     why=f"가상 예수금 부족 ({int(cash):,}원 < {int(cost):,}원)")
                return _no("paper_no_cash", f"{int(cash):,}원 < {int(cost):,}원")
            st["paper_cash"] = cash - cost
            pos = _new_pos(now, cand, code, qty, order_px, order_px, sess, exch, after,
                           mode, j, cap, "", "paper", sig, size=size)
            return _register_buy(now, cand, pos, j, cap, sig, "")
        _pending[code] = {"at": now.isoformat(timespec="seconds"),
                          "qty": int(qty), "px": order_px, "sess": sess}
        ex = exch or "KRX"          # 세션 밖 직접 호출(테스트 등)은 예전처럼 KRX

    # ------------------------------------------------ 실전: 주문 (잠금 밖 — 청산 스레드를 막지 않는다)
    try:
        ord_no = client().buy_order(code, qty, dmst_stex_tp=ex,
                                    **({"after": True} if after else {}))
    except Exception as e:  # noqa: BLE001
        _pending.pop(code, None)
        _log("error", code=code, name=cand.get("name"), qty=int(qty), price=order_px,
             why=f"매수 주문 실패({ex}): {str(e)[:80]}", mode=mode)
        _off(f"실전 매수 주문 오류 — {str(e)[:60]}")
        return _no("order_error", f"{ex} 주문 실패: {str(e)[:100]}")

    # ------------------------------------------------ 실전: 실제 체결 확인 (kt00007 짧은 폴링)
    fill = _confirm_fill(code, ord_no, int(qty), "buy")
    state = str(fill.get("state") or "unknown")
    filled = int(fill.get("filled") or 0)
    fill_px = fill.get("fill_px")
    remain = int(fill.get("remain") if fill.get("remain") is not None else max(0, int(qty) - filled))
    if not fill_px:
        fill_px = order_px
    if state in ("partial", "unfilled", "cancelled") and remain > 0:
        # 미체결 잔량은 바로 취소 — 나중에 체결돼 장부 밖 보유가 생기는 것을 막는다
        if not _cancel_rest(code, ord_no, remain, ex):
            _log("warn", code=code, name=cand.get("name"), ord_no=ord_no, qty=remain,
                 why="미체결 잔량 취소 실패 — 계좌 확인(kt00004) 필요", mode=mode)
    if filled <= 0:
        _pending.pop(code, None)
        if state == "unknown":
            # 조회 실패 → 예전 안전 폴백: 판정가·전량으로 등록하되 주문번호를 보존한다
            #  (fill_wait_s=0 으로 끈 경우에는 경고 없이 옛 방식 그대로)
            if not fill.get("disabled"):
                _log("warn", code=code, name=cand.get("name"), ord_no=ord_no, qty=int(qty),
                     price=order_px, why="체결 조회 실패 — 판정가로 장부 등록(주문번호 보존)",
                     mode=mode, fill_error=str(fill.get("error") or "")[:80])
            filled = int(qty)
            fill_px = order_px
        else:
            # 전량 미체결 — 장부에 넣지 않는다(오늘 재진입 금지도 하지 않는다)
            _log("unfilled", code=code, name=cand.get("name"), ord_no=ord_no,
                 qty=int(qty), price=order_px, mode=mode,
                 why=f"미체결 취소 — {state} (체결 {filled}주 · 잔량 {remain}주)",
                 waited_s=fill.get("waited_s"))
            return _no("unfilled", f"{state} · 체결 {filled}주 · 잔량 {remain}주")

    pos = _new_pos(now, cand, code, filled, order_px, fill_px, sess, exch, after,
                   mode, j, cap, ord_no, (state if state != "unknown" else "unknown"),
                   sig, qty_ord=int(qty), size=size)
    act = _register_buy(now, cand, pos, j, cap, sig, ord_no)
    _pending.pop(code, None)
    if act is None:
        # 같은 종목이 그 사이 장부에 들어옴 — 주문은 나갔으니 계좌 확인이 필요하다
        _log("warn", code=code, name=cand.get("name"), ord_no=ord_no, qty=filled,
             price=round(float(fill_px), 2), mode=mode,
             why="매수 체결됐지만 장부 중복 — 계좌 확인(kt00004) 필요")
    return act


# ===================================================== ⚡ 실시간 WebSocket(0B)
#  키움 WebSocket 체결 틱으로 1분봉을 만들고, 보유 손절은 틱마다,
#  매수 포착은 1분봉 마감·급등 순간마다 바로 판정한다.
_ws_feed_obj = None
_ws_lock = threading.RLock()
_ws_state = {"loaded": 0, "pool": 0, "pool_cool": 0, "last_pool_at": "", "error": "",
             "loading": False, "pool_market": {"KOSPI": 0, "KOSDAQ": 0},
             "pool_mode": POOL_MODE_DEFAULT, "pool_size": DEFAULTS["pool_size"]}
_ws_meta = {}               # code -> {name, market, chg}
# 💾 오늘 `_ws_pool()` 이 고른 유니버스(최대 200) — 20:05 1분봉 아카이브 대상
_ws_universe = {"day": "", "codes": []}
_ws_prices = {}             # code -> (epoch, price)
_ws_held = set()            # 지금 보유 중인 코드 (틱마다 손절 감시)
_ws_exit = set()            # 가격이 움직인 보유 종목 — 바로 손절·익절 체크
_ws_hot = {}                # code -> epoch (1분봉 마감·5분 고가 돌파)
_ws_cool = {}               # code -> epoch (그 밖의 틱 — 천천히 돌아가며 판정)
_ws_judged = {}             # code -> epoch (마지막 판정 시각)
_ws_evt = threading.Event()
_ws_worker = None
_ws_boot = None
# 🕰️ 봉이 멈춘 종목(feed.on_stale) — REST 로 오늘 봉을 다시 받아 오는 대기열(별도 스레드)
_ws_stale_pending = set()
_ws_stale_at = {}           # code -> epoch (마지막 재적재 시각)
_ws_stale_reloads = 0
_ws_stale_evt = threading.Event()
_ws_stale_thread = None


def ws_feed_client():
    """프로세스에 하나뿐인 실시간 피드."""
    global _ws_feed_obj
    with _ws_lock:
        if _ws_feed_obj is None:
            _ws_feed_obj = ws_feed.Feed()
        return _ws_feed_obj


def _ws_base():
    try:
        return client().base
    except Exception:  # noqa: BLE001
        return None


def _ws_token(force=False):
    return client().token(force=bool(force))


def _ws_price(code):
    """실시간 마지막 체결가 — WS_PRICE_TTL_S 안의 값만 인정한다."""
    with _ws_lock:
        hit = _ws_prices.get(str(code))
    if not hit:
        return None
    if time.time() - hit[0] > WS_PRICE_TTL_S:
        return None
    return hit[1]


def ws_active():
    """실시간이 실제로 매수 감시를 맡을 만큼 붙었는가(아니면 REST 3분 순환이 계속)."""
    f = _ws_feed_obj
    if f is None:
        return False
    s = f.status()
    return bool(s.get("connected")) and int(s.get("subscribed") or 0) >= WS_ACTIVE_MIN


def ws_status():
    """화면·API 에 내려 줄 실시간 상태.

    state: off(꺼짐) · connecting(접속 중) · loading(과거 봉 프리로드 중) ·
           live(실시간 감시) · fallback(REST 보조 감시)
    """
    st = _state()
    out = {"available": ws_feed.Feed.available(), "state": "off", "connected": False,
           "subscribed": 0, "ticks": 0, "last_tick_at": "", "last_tick_ts": 0.0,
           "error": "", "loaded": 0, "pool": 0, "pool_cool": 0,
           "groups": {g: 0 for g in ws_feed.GROUP_IDS}, "group_ticks": {g: 0 for g in ws_feed.GROUP_IDS},
           "group_size": ws_feed.GROUP_SIZE, "max_codes": ws_feed.MAX_CODES,
           "stale_skips": 0, "stale_reason": "", "stale_reloads": 0, "last_stale_at": "",
           "pool_market": {"KOSPI": 0, "KOSDAQ": 0}, "pool_mode": POOL_MODE_DEFAULT,
           "pool_size": DEFAULTS["pool_size"]}
    f = _ws_feed_obj
    fs = f.status() if f is not None else {}
    if fs:
        for k in ("available", "connected", "subscribed", "ticks", "last_tick_at",
                  "last_tick_ts", "error", "want", "books", "groups", "group_ticks",
                  "group_size", "max_codes", "stale_skips", "stale_reason"):
            if k in fs:
                out[k] = fs[k]
    with _ws_lock:
        out["stale_reloads"] = int(_ws_stale_reloads)          # 🕰️ REST 재적재 성공 횟수
        out["last_stale_at"] = str(_ws_state.get("last_stale_at") or "")
        out["loaded"] = int(_ws_state.get("loaded") or 0)
        out["pool"] = int(_ws_state.get("pool") or out.get("subscribed") or 0)
        out["pool_cool"] = int(_ws_state.get("pool_cool") or 0)     # 그중 '+3% 미만'이 몇이었나
        out["pool_market"] = dict(_ws_state.get("pool_market") or {})   # 코스피/코스닥 몇 개씩
        out["pool_mode"] = str(_ws_state.get("pool_mode") or POOL_MODE_DEFAULT)
        out["pool_size"] = int(_ws_state.get("pool_size") or DEFAULTS["pool_size"])
        loading = bool(_ws_state.get("loading"))
        if _ws_state.get("error") and not out.get("error"):
            out["error"] = _ws_state["error"]
    if not st.get("enabled"):
        out["state"] = "off"
    elif loading:
        out["state"] = "loading"
    elif out["connected"] and int(out["subscribed"] or 0) > 0:
        out["state"] = "live"
    elif fs.get("state") == "connecting" or not out["available"]:
        out["state"] = "connecting" if out["available"] else "fallback"
    else:
        out["state"] = "fallback"
    return out


def _ws_begin():
    """ON 되면 WebSocket 을 붙이고, 후보 풀의 과거 분봉을 백그라운드로 프리로드한다."""
    global _ws_worker, _ws_boot
    if not (WS_AUTOSTART and AUTOLOOP) or _client_factory is None:
        return
    f = ws_feed_client()
    if not f.available():
        with _ws_lock:
            _ws_state["error"] = "websockets 패키지가 없어 REST 보조 감시로 돕니다"
        return
    try:
        f.configure(token_fn=_ws_token, base=_ws_base())
        f.on_tick = _ws_on_tick
        f.on_minute = _ws_on_minute
        f.on_stale = _ws_on_stale         # 🕰️ 봉이 멈춘 종목 — REST 재적재(판정 스레드 안 막음)
        f.start()
    except Exception as e:  # noqa: BLE001
        with _ws_lock:
            _ws_state["error"] = str(e)[:120]
        return
    with _ws_lock:
        _ws_state["loading"] = True        # 배지에 "준비 중"이 바로 뜨게
        if _ws_worker is None or not _ws_worker.is_alive():
            _ws_worker = threading.Thread(target=_ws_worker_loop, daemon=True,
                                          name="trader-ws")
            _ws_worker.start()
        if _ws_boot is None or not _ws_boot.is_alive():
            _ws_boot = threading.Thread(target=_ws_boot_loop, daemon=True,
                                        name="trader-ws-boot")
            _ws_boot.start()


def _ws_halt():
    """OFF — 실시간 수신을 닫고 대기열을 비운다(다시 ON 이면 처음부터).

    `Feed.stop()` 이 최대 2초 기다리지만 실제로는 즉시 끝난다(수신 루프가 0.25초마다 종료 확인).
    여기서 끝내 두어야 바로 다시 ON 했을 때 옛 스레드와 새 스레드가 겹치지 않는다.
    """
    f = _ws_feed_obj
    if f is not None:
        try:
            f.stop(wait=2.0)
        except Exception:  # noqa: BLE001
            pass
    with _ws_lock:
        _ws_exit.clear()
        _ws_hot.clear()
        _ws_cool.clear()
        _ws_prices.clear()
        _ws_held.clear()
        _ws_stale_pending.clear()          # 🕰️ 재적재 대기열도 비운다
        _ws_state["loading"] = False


# ------------------------------------------------------------- 후보 풀·프리로드
def is_cool(chg):
    """초단타 대상인가 — 당일 등락 **+3% 미만**(`engine.ULTRA_MAX_CHG`).

    등락률을 모르면(`None`) 대상으로 둔다 — 모르는 것을 이유로 종목을 빼지 않는다.
    """
    return chg is None or chg < CHG_MAX


def cool_first(rows):
    """'+3% 미만'을 거래대금 순으로 앞에, 나머지(+3% 이상)를 뒤에 — 감시 목록 배정 순서.

    `server.trader_candidates()` 와 `_ws_pool()` 이 **같은 규칙**을 쓰도록 여기 한 곳에 둔다.
    슬롯이 '+3% 미만'으로 다 차지 않으면(+3% 미만이 슬롯보다 적은 날) 남는 자리는
    뒤에 붙은 +3% 이상 거래대금 상위 종목이 그대로 채운다.
    """
    def key(s):
        chg = _num(s.get("chg"))
        return (0 if is_cool(chg) else 1, -(_num(s.get("tv")) or 0.0))
    return sorted(rows, key=key)


def pick_pool(rows, s=None):
    """감시 목록 뽑기 — 설정의 `pool_size`(100/200)·`pool_mode`(market/top) 대로.

    · `pool_mode="market"` — **코스피 상위 100 + 코스닥 상위 100**. 키움 실시간 그룹
      두 개(`grp_no` "1"·"2")에 그대로 대응해, 100위 밖으로 밀렸던 코스닥 종목이
      코스피 대형주에 자리를 빼앗기지 않는다. 슬롯이 남으면 반대 시장으로 채운다.
    · `pool_mode="top"` — 두 시장을 합친 거래대금 순서대로 앞에서 자른다(예전 방식).
    두 방식 모두 `cool_first()` 로 '+3% 미만(살 수 있는 자리)'을 앞에 세운다.
    """
    s = s or settings()                     # 설정을 안 주면 지금 저장된 설정을 본다
    n = _pool_size(s.get("pool_size", DEFAULTS["pool_size"]))
    rows = [r for r in (rows or []) if r]
    if _pool_mode(s.get("pool_mode", DEFAULTS["pool_mode"])) == "top":
        return cool_first(rows)[:n]
    per = max(1, n // 2)                     # 200 → 시장별 100
    kospi = [r for r in rows if str(r.get("market") or "KOSPI").upper() != "KOSDAQ"]
    kosdaq = [r for r in rows if str(r.get("market") or "").upper() == "KOSDAQ"]
    out = cool_first(kospi)[:per] + cool_first(kosdaq)[:per]
    if len(out) < n:                         # 한쪽 시장이 모자라면 반대쪽 거래대금 상위로 채운다
        got = {r["code"] for r in out}
        rest = cool_first([r for r in rows if r["code"] not in got])
        out += rest[:n - len(out)]
    return out[:n]


def market_counts(rows):
    """목록의 시장 구성 `{"KOSPI": n, "KOSDAQ": n}` — 화면·로그 설명용."""
    out = {"KOSPI": 0, "KOSDAQ": 0}
    for r in rows or []:
        m = "KOSDAQ" if str(r.get("market") or "").upper() == "KOSDAQ" else "KOSPI"
        out[m] = out.get(m, 0) + 1
    return out


def _ws_pool():
    """실시간 감시 대상 — 슬롯 수(100/200)·시장 배분(`pick_pool`) 대로 고른다."""
    rows = []
    for c in _candidates():
        code = str(c.get("code") or "")
        if len(code) != 6:
            continue
        chg = _num(c.get("chg"))
        rows.append({"code": code, "name": str(c.get("name") or code),
                     "market": str(c.get("market") or "KOSPI"), "chg": chg,
                     "nxt": c.get("nxt"), "rank": c.get("rank"),
                     "price": _num(c.get("price"))})
    out = pick_pool(rows)
    s = settings()
    mode = _pool_mode(s.get("pool_mode"))
    size = _pool_size(s.get("pool_size"))
    with _ws_lock:
        _ws_state["pool"] = len(out)
        _ws_state["pool_cool"] = sum(1 for r in out if is_cool(r["chg"]))
        _ws_state["pool_market"] = market_counts(out)
        _ws_state["pool_mode"] = mode
        _ws_state["pool_size"] = size
        _ws_state["last_pool_at"] = _now().strftime("%H:%M:%S")
        for r in out:
            m = _ws_meta.setdefault(r["code"], {})
            m.update({"name": r["name"], "market": r["market"], "chg": r["chg"],
                      "nxt": r.get("nxt"), "rank": r.get("rank")})
        # 💾 20:05 1분봉 아카이브가 오늘 감시 유니버스를 그대로 쓰도록 날짜별로 남긴다
        _ws_universe["day"] = _now().strftime("%Y-%m-%d")
        _ws_universe["codes"] = [r["code"] for r in out if r.get("code")]
    # 🧾 감시 풀(최대 200종목) 재무·공시 위험을 백그라운드에서 미리 채워 둔다 — 매수 순간 0ms 히트
    try:
        dart_risk.warmup([r["code"] for r in out])
    except Exception:              # noqa: BLE001 — 워밍업 실패는 매매와 무관
        pass
    return out


def ws_universe_codes(day=None):
    """오늘 `_ws_pool()` 이 고른 감시 유니버스(최대 200) — 다른 날짜를 물으면 빈 목록."""
    with _ws_lock:
        want = str(day)[:10] if day else _now().strftime("%Y-%m-%d")
        if _ws_universe.get("day") != want:
            return []
        return list(_ws_universe.get("codes") or [])


def _ws_desired(pool=None):
    """구독할 코드 — 보유 종목 먼저, 그다음 프리로드가 끝난 후보(최대 200 = 그룹 2×100).

    **순서가 곧 그룹**이다(앞 100 = `grp_no` "1", 다음 100 = "2"). `pool_mode="market"`
    이면 풀이 이미 코스피 100 → 코스닥 100 순서라, 그룹 1 = 코스피 · 그룹 2 = 코스닥이 된다.
    """
    pool = pool if pool is not None else _ws_pool()
    held = [str(p.get("code")) for p in _state()["positions"] if p.get("code")]
    f = ws_feed_client()
    out, seen = [], set()
    for code in held + [r["code"] for r in pool]:
        if code in seen:
            continue
        seen.add(code)
        if not f.loaded(code):
            continue
        out.append(code)
        if len(out) >= ws_feed.MAX_CODES:
            break
    return out


def _ws_load_code(code, market="KOSPI"):
    """한 종목의 과거 1·3·5·15·60분봉과 일봉을 1회 받아 메모리에 올린다.

    10·30분봉은 받은 5·15분봉에서 engine 과 같은 규칙으로 집계한다.
    3분봉은 **직접** 받는다 — 🧱 장기 5선(111~555)이 555봉을 요구하는데 1분봉에서 집계하면 모자란다.
    """
    f = ws_feed_client()
    try:
        bars, _source, _errs = engine.fetch_kiwoom_bars(code, timeout=5.0,
                                                        tics=WS_PRELOAD_TICS)
    except Exception as e:  # noqa: BLE001
        with _ws_lock:
            _ws_state["error"] = f"{code} 과거 봉 실패: {str(e)[:70]}"
        return False
    for tic, arr in (bars or {}).items():
        f.seed(code, tic, arr)
    f.derive(code)
    daily = None
    try:
        daily = engine.fetch_bars(engine.yahoo_symbol(code, market or "KOSPI"),
                                  "1d", "15y", timeout=5.0, max_attempts=1)
    except Exception:  # noqa: BLE001
        daily = None
    if daily:
        f.set_daily(code, daily[-120:])     # 5·20·60일선에 필요한 만큼만
    return True


def _ws_preload(initial=False):
    """풀 전체(최대 200종목) 과거 봉을 채우고, 준비된 종목부터 구독을 넓힌다.

    200종목은 종목당 ka10080 5회(1·3·5·15·60분) + 일봉 1회라 한 번에 밀어 넣으면
    키움 초당 유량(3회)과 512MB 서버 메모리에 무리가 간다. 그래서 **백그라운드 스레드에서
    한 종목씩** 받고(종목 사이 `WS_PRELOAD_GAP_S`(0.35초) 대기), 4종목마다 구독 목록을
    넓혀 **이미 준비된 종목부터 바로 실시간 감시**에 들어간다. OFF/중지면 즉시 멈춘다.
    """
    pool = _ws_pool()
    f = ws_feed_client()
    todo = [r for r in pool if not f.loaded(r["code"])]
    have = {r["code"] for r in todo}
    for p in _state()["positions"]:
        code = str(p.get("code") or "")
        if code and code not in have and not f.loaded(code):
            meta = _ws_meta.get(code) or {}
            todo.insert(0, {"code": code, "market": meta.get("market") or "KOSPI"})
            have.add(code)
    with _ws_lock:
        _ws_state["loading"] = bool(todo)
    for i, r in enumerate(todo):
        if not _state()["enabled"]:
            break
        if i and WS_PRELOAD_GAP_S > 0 and _stop_evt.wait(WS_PRELOAD_GAP_S):
            break                       # OFF/중지 — 종목 사이 대기도 바로 끝낸다
        _ws_load_code(r["code"], r.get("market") or "KOSPI")
        with _ws_lock:
            _ws_state["loaded"] = f.loaded()
        if (i + 1) % 4 == 0 or i + 1 == len(todo):
            f.set_codes(_ws_desired(pool))
    with _ws_lock:
        _ws_state["loaded"] = f.loaded()
        _ws_state["loading"] = False
    desired = _ws_desired(pool)
    f.set_codes(desired)
    f.keep_only(desired)          # 구독에서 빠진 종목의 봉은 버린다(메모리 상한)
    with _ws_lock:
        _ws_state["loaded"] = f.loaded()
    return f.loaded()


# ----------------------------- 정시 풀 새로고침 슬롯 (평일 08:01 · 09:01)
WS_SLOTS = ("08:01", "09:01")      # 장 시작 전후 — 밤새 켜 두어도 새날 순위를 제때 받는다
WS_POOL_INTERVAL_S = 600.0         # 기존 10분 간격
WS_POOL_RETRY_S = 60.0             # 프리로드를 하나도 못 채웠을 때 재시도
WS_SLOT_GRACE_S = 300.0            # 조금 늦게 깨어났어도 이 안이면 그 슬롯을 돌린다
_ws_slots_done = set()             # 오늘 이미 돌린 슬롯("YYYY-MM-DD HH:MM") — 하루 한 번


def ws_slot_time(now, hhmm):
    """`now` 가 속한 날의 슬롯 시각 — 시간대(tz)는 `now` 그대로 쓴다."""
    h, m = (int(x) for x in str(hhmm).split(":"))
    return now.replace(hour=h, minute=m, second=0, microsecond=0)


def ws_slot_key(now, hhmm):
    """중복 실행 방지 키 — 날짜까지 붙여 하루가 지나면 그 슬롯은 다시 열린다."""
    return "%s %s" % (now.strftime("%Y-%m-%d"), hhmm)


def ws_prune_slots(last_slots, now=None):
    """지난 날짜 키를 버린다 — 슬롯‘하루 한 번’을 날짜 단위로 본다."""
    now = now or _now()
    today = now.strftime("%Y-%m-%d")
    for k in [k for k in last_slots if not str(k).startswith(today)]:
        last_slots.discard(k)
    return last_slots


def ws_mark_passed(last_slots, now=None):
    """방금 돈 풀 갱신이 슬롯 시각을 지나 끝났으면 그 슬롯은 채운 것으로 본다.

    예) 07:59 부팅 → 10분 간격이 **정확히 08:01:00** 에 깨는 날에도 새로고침은 한 번만.
    (부팅 직후 프리로드는 여기서 세지 않는다 — 그게 08:01 을 거쳐 끝나면 슬롯을 따로 챙긴다)
    """
    now = now or _now()
    if now.weekday() >= 5:
        return last_slots
    for hhmm in WS_SLOTS:
        if ws_slot_time(now, hhmm) <= now:
            last_slots.add(ws_slot_key(now, hhmm))
    return last_slots


def ws_due_slot(now=None, last_slots=()):
    """지금 돌려야 할 슬롯 이름 — 평일 · 슬롯 시각을 지남(유예 안) · 오늘 아직 안 돌았음.

    주말(토·일)은 슬롯을 적용하지 않는다. 유예(`WS_SLOT_GRACE_S`)를 두는 이유는
    200종목 프리로드가 슬롯 시각을 걸쳐 돌 때 조금 늦게 깨어나도 그 슬롯을 챙기기 위해서다.
    """
    now = now or _now()
    if now.weekday() >= 5:                        # 토·일은 슬롯 없음
        return None
    done = set(last_slots or ())
    for hhmm in WS_SLOTS:
        t = ws_slot_time(now, hhmm)
        if now < t:                               # 아직 오지 않은 슬롯
            continue
        if (now - t).total_seconds() > WS_SLOT_GRACE_S:
            continue                              # 많이 지난 슬롯은 건너뛴다(따라잡기 없음)
        if ws_slot_key(now, hhmm) in done:
            continue                              # 오늘 이미 돌았다
        return hhmm
    return None


def ws_seconds_to_next_slot(now=None):
    """다음 슬롯까지 남은 초 — 오늘 남은 슬롯, 없으면 다음 평일(금요일 밤 → 월요일 08:01)."""
    now = now or _now()
    for i in range(8):                            # 오늘부터 일주일 안에 반드시 하나 있다
        day = now + dt.timedelta(days=i)
        if day.weekday() >= 5:                    # 토·일 skip
            continue
        for hhmm in WS_SLOTS:
            t = ws_slot_time(day, hhmm)
            if t > now:
                return (t - now).total_seconds()
    return None


def ws_next_wait(now=None, loaded=True):
    """다음 깨어날 때까지 — 10분 간격(못 채웠으면 1분)과 다음 정시 슬롯 중 **더 빠른** 쪽."""
    now = now or _now()
    base = WS_POOL_INTERVAL_S if loaded else WS_POOL_RETRY_S
    left = ws_seconds_to_next_slot(now)
    wait = base if left is None else min(base, left)
    return max(0.05, float(wait))                 # 0 이면 쉬지 않고 도는 셈이라 바닥을 둔다


def _ws_boot_loop():
    """프리로드 → 10분마다, 그리고 평일 08:01·09:01 정시에 풀(거래대금 상위)만 갱신.

    예전에는 무조건 10분을 기다려, 07:59 에 프리로드하면 08:09 에야 새날 순위를 받았다.
    지금은 **다음 정시 슬롯까지 남은 시간이 10분보다 짧으면 그때 깨어나** 바로 반영하고,
    각 슬롯은 날짜별로 한 번만 돈다(`_ws_slots_done`). 이미 받아 둔 종목은 `_ws_preload()` 가
    건너뛰므로 감시가 끊기지 않고 새로 순위에 든 종목만 과거 봉을 받는다.
    """
    try:
        loaded = _ws_preload(initial=True)
        while True:
            now = _now()
            ws_prune_slots(_ws_slots_done, now)
            slot = ws_due_slot(now, _ws_slots_done)
            if slot:
                _ws_slots_done.add(ws_slot_key(now, slot))   # 다시 돌지 않게 먼저 찍는다
                if _stop_evt.is_set() or not _state()["enabled"]:
                    break
                loaded = _ws_preload(initial=False)          # 새 순위만 받아 즉시 반영
                continue
            # 하나도 못 채웠으면 1분 뒤 다시 (키움 일시 오류·장 시작 직후 대비)
            if _stop_evt.wait(ws_next_wait(now, loaded)):
                break
            if not _state()["enabled"]:
                break
            loaded = _ws_preload(initial=False)
            ws_mark_passed(_ws_slots_done, _now())   # 방금 갱신이 슬롯 시각을 지났으면 그 슬롯은 채운 것
    except Exception as e:  # noqa: BLE001
        with _ws_lock:
            _ws_state["error"] = "프리로드 오류: " + str(e)[:110]


# --------------------------------------------------------------- 틱 → 대기열
def _ws_on_tick(code, tick, hot=False):
    """WebSocket 수신 스레드에서 부른다 — 여기서는 큐에 넣기만 한다."""
    price = _num(tick.get("price")) if isinstance(tick, dict) else None
    if not price or price <= 0:
        return
    with _ws_lock:
        _ws_prices[code] = (time.time(), float(price))
        if code in _ws_held:
            _ws_exit.add(code)
        if hot:
            _ws_hot[code] = time.time()
        elif code not in _ws_held:
            _ws_cool[code] = time.time()
    _ws_evt.set()


def _ws_on_minute(code, bar):
    """1분봉이 마감되면 그 종목을 바로 판정 대기열 맨 앞으로."""
    with _ws_lock:
        _ws_hot[code] = time.time()
    try:
        shadow_lv2.notify_minute(code)   # 🧪 엔진 C (가상) 판정 대기열 — 메모리 append 만(주문 0)
    except Exception:                # noqa: BLE001 — 그림자 알림이 본체를 막지 않는다
        pass
    _ws_evt.set()


# ------------------------------------------------- 🕰️ 봉 멈춤 → REST 재적재
def _ws_on_stale(code):
    """`ws_feed.Feed.on_stale` — 봉이 멈춘 종목을 재적재 대기열에 넣고 **바로 돌아온다**.

    부르는 쪽은 판정 스레드(WebSocket 수신·매수 판정)라 여기서 REST 를 부르면 안 된다.
    같은 종목은 `WS_STALE_GAP_S`(60초)에 한 번만 — 키움 초당 유량(3회)을 지킨다.
    """
    code = str(code or "").strip()
    if not code:
        return
    now = time.time()
    with _ws_lock:
        if now - float(_ws_stale_at.get(code) or 0.0) < WS_STALE_GAP_S:
            return
        _ws_stale_at[code] = now
        _ws_stale_pending.add(code)
    _ws_stale_evt.set()
    _ws_stale_ensure()


def _ws_stale_ensure():
    """재적재 스레드가 없으면 하나 띄운다(대기열은 하나뿐이라 중복 실행이 없다)."""
    global _ws_stale_thread
    with _ws_lock:
        if _ws_stale_thread is not None and _ws_stale_thread.is_alive():
            return
        _ws_stale_thread = threading.Thread(target=_ws_stale_loop, daemon=True,
                                            name="trader-stale")
        _ws_stale_thread.start()


def _ws_stale_loop():
    """대기열의 종목을 한 종목씩 REST 로 다시 받는다(프리로드와 같은 `_ws_load_code`)."""
    global _ws_stale_reloads
    while True:
        _ws_stale_evt.wait(5.0)
        _ws_stale_evt.clear()
        with _ws_lock:
            codes = list(_ws_stale_pending)
            _ws_stale_pending.clear()
        for code in codes:
            if not _state().get("enabled"):
                continue
            with _ws_lock:
                loading = bool(_ws_state.get("loading"))
            if loading:                 # 프리로드가 도는 중 — 키움 유량 경쟁을 피해 다음으로 미룬다
                with _ws_lock:
                    _ws_stale_pending.add(code)
                continue
            meta = _ws_meta.get(code) or {}
            try:
                ok = _ws_load_code(code, meta.get("market") or "KOSPI")
            except Exception as e:      # noqa: BLE001 — 재적재 실패가 감시를 멈추지 않는다
                with _ws_lock:
                    _ws_state["error"] = "재적재 오류: " + str(e)[:100]
                continue
            with _ws_lock:
                if ok:
                    _ws_stale_reloads += 1
                _ws_state["last_stale_at"] = _now().strftime("%H:%M:%S")
            # 다시 받은 봉으로 바로 한 번 판정해 본다(대기열 맨 앞)
            with _ws_lock:
                _ws_hot[code] = time.time()
            _ws_evt.set()


def _ws_sync_held():
    held = {str(p.get("code")) for p in _state()["positions"] if p.get("code")}
    with _ws_lock:
        _ws_held.clear()
        _ws_held.update(held)


def _ws_worker_loop():
    """틱이 들어온 보유 종목은 즉시 손절·익절(+7% 고정/롤링), 후보는 돌아가며 매수 판정."""
    while True:
        _ws_evt.wait(1.0)
        _ws_evt.clear()
        if not _state()["enabled"]:
            break
        try:
            _ws_sync_held()
            _ws_exit_pass()
            _ws_buy_scan()
        except Exception as e:  # noqa: BLE001
            _note("실시간 엔진 오류: " + str(e)[:100])


def _ws_exit_pass(now=None):
    """보유 종목 중 가격이 움직인 것만 즉시 손절·익절 판정 (수 초 내 · 고정 +7% 도 실시간)."""
    st = _state()
    if not st["enabled"]:
        return []
    with _ws_lock:
        codes = set(_ws_exit)
        _ws_exit.clear()
    if not codes:
        return []
    now = now or _now()
    s = settings()
    acts = []
    for pos in list(st["positions"]):
        if str(pos.get("code")) not in codes:
            continue
        price = _ws_price(pos["code"])
        if not price:
            continue
        act = _exit_check(pos, price, now, s)
        if act:
            acts.append(act)
        if not _state()["enabled"]:
            break
    _save()
    return acts


def _ws_buy_scan(now=None):
    """대기열에서 이번 바퀴에 판정할 종목을 골라 매수 판정(⚡ 초단타 안전픽)."""
    s = settings()
    st = _state()
    if v3_on(s):
        return _v3_buy_scan(now)
    if not st["enabled"] or s["pause_new_buys"]:
        return []
    now = now or _now()
    if len(st["positions"]) >= int(s["max_positions"]):
        return []
    if not _in_entry_window(now):
        return []
    if (st.get("mode") or "paper") == "live" and not _order_exchange(now):
        return []
    t = time.time()
    with _ws_lock:
        hot = [c for c in _ws_hot if t - _ws_judged.get(c, 0.0) >= WS_HOT_GAP_S]
        cool = [c for c in _ws_cool if t - _ws_judged.get(c, 0.0) >= WS_JUDGE_GAP_S]
        hot.sort(key=lambda c: _ws_judged.get(c, 0.0))
        cool.sort(key=lambda c: _ws_judged.get(c, 0.0))
        batch = hot[:WS_HOT_PER_PASS] + cool[:WS_COOL_PER_PASS]
        hot_set = set(hot[:WS_HOT_PER_PASS])
        # 🎯 동시 포착 — 등락률 낮은(더 눌린) 종목부터 매수 판정
        batch.sort(key=lambda c: _chg_key(_ws_meta.get(c) or {}))
        for c in hot[:WS_HOT_PER_PASS]:
            _ws_hot.pop(c, None)
        for c in batch:
            _ws_cool.pop(c, None)
    acts = []
    for code in batch:
        if not _state()["enabled"]:
            break
        if len(_state()["positions"]) >= int(s["max_positions"]):
            break
        act = _ws_try_buy(code, now, "hot" if code in hot_set else "cool")
        if act:
            acts.append(act)
    _ws_note(batch)
    return acts


def _v3_buy_scan(now=None):
    """🚀 3번 전략 매수 한 버퀴 — 4축을 모두 보고 **51점 낮은 순**으로 2슬롯을 채운다.

    정규장(09:00~15:18)에만 산다. 이미 보유·오늘 매수한 종목은 다시 사지 않는다.
    """
    s = settings()
    st = _state()
    now = now or _now()
    if not st["enabled"] or s["pause_new_buys"]:
        return []
    if not v3_entry_window(now):
        return []
    if (st.get("mode") or "paper") == "live" and not _order_exchange(now):
        return []
    if _v3_open_slots(s) <= 0:
        return []
    _v3_roll(now)
    v3_top3(now)
    t = time.time()
    with _ws_lock:
        hot = [c for c in _ws_hot if t - _ws_judged.get(c, 0.0) >= WS_HOT_GAP_S]
        cool = [c for c in _ws_cool if t - _ws_judged.get(c, 0.0) >= WS_JUDGE_GAP_S]
        hot.sort(key=lambda c: _ws_judged.get(c, 0.0))
        cool.sort(key=lambda c: _ws_judged.get(c, 0.0))
        hot_pick = hot[:WS_HOT_PER_PASS]
        batch = hot_pick + cool[:WS_COOL_PER_PASS]
        for c in hot_pick:
            _ws_hot.pop(c, None)
        for c in batch:
            _ws_cool.pop(c, None)
    held = {p.get("code") for p in st["positions"]}
    entered = set(st.get("entered") or [])
    blocked = set(V3.get("blocked") or [])
    cands = []
    for code in batch:
        if code in held or code in entered or code in blocked:
            _ws_judged[code] = time.time()
            continue
        try:
            hs, res, j, ctx = v3_evaluate(code, now)
        except Exception as e:      # noqa: BLE001 — 한 종목 오류가 판정 전체를 막지 않는다
            _note(f"3번 전략 판정 실패({code}): {str(e)[:60]}")
            _ws_judged[code] = time.time()
            continue
        _ws_judged[code] = time.time()
        if not hs:
            continue
        sc, prio_sc = _v3_score51_pair(code, s)
        usable = [h for h in hs if strat3.score_ok(h["sleeve"], sc)]
        if not usable:
            name = str((_ws_meta.get(code) or {}).get("name") or code)
            if any(h["sleeve"] == strat3.SLEEVE_C12 for h in hs) and sc is not None \
                    and int(sc) > strat3.SCORE51_C12:
                # 🛑 C12 축이 51점에 막혔다 — 그 종목은 그날 다시 보지 않는다(당일 포기)
                V3["blocked"].append(code)
                _log("skip", code=code, name=name, why=f"🚀 3번 · C12 51종 {int(sc)}점 > {strat3.SCORE51_C12}점 — 당일 포기")
                _scan_feed_add(code, name, "skip", f"🚀 C12 51종 {int(sc)}점 · 당일 포기")
            continue
        order_pref = {strat3.SLEEVE_C12: 0, strat3.SLEEVE_S1: 1}
        usable_sorted = sorted(usable, key=lambda h: (order_pref.get(h["sleeve"], 2), h.get("n") or 0))
        sg = strat3.small_golden_11_33(ctx.get("bars"), usable_sorted[0].get("pair"), code)
        cands.append((prio_sc, sg, ctx.get("chg") or 0.0, code, res, j, usable_sorted, sc))
    # 작은 분봉 11≤33(역배열) 0 / 정배열 +5점 + 알파 3점 우선순위 → 등락률 → 코드 순
    cands.sort(key=lambda x: strat3.cand_sort_key(x[0], x[1], x[2], x[3]))
    acts = []
    for _prio_sc, _sg, _chg, code, res, j, usable, sc in cands:
        if _v3_open_slots(s) <= 0:
            break
        act = _v3_try_buy(code, now, res, j, usable, sc, small_golden=_sg)
        if act:
            acts.append(act)
        if not _state()["enabled"]:
            break
    _ws_note(batch)
    return acts


def _v3_try_buy(code, now, res, j, usable, score51, small_golden=False):
    """고른 축으로 한 종목 매수 — 슬롯 금액(계좌÷슬롯)만큼."""
    s = settings()
    st = _state()
    name = str((_ws_meta.get(code) or {}).get("name") or code)
    # 🧾 재무·공시 위험 필터 — 실제 매수 직전 마지막 게이트(캐시 히트 0ms)
    if dart_filter_on(s) and _dart_gate_block(code, name):
        return None
    market = str((_ws_meta.get(code) or {}).get("market") or "KOSPI")
    order_pref = {strat3.SLEEVE_C12: 0, strat3.SLEEVE_S1: 1}
    usable = sorted(usable, key=lambda h: (order_pref.get(h["sleeve"], 2), h.get("n") or 0))
    hit = usable[0]
    price = float((res or {}).get("price") or 0) or float(_ws_price(code) or 0)
    if price <= 0:
        _scan_feed_add(code, name, "skip", "🚀 3번 · 현재가 미수신")
        return None
    slot = v3_slot_krw(s)
    if (st.get("mode") or "paper") == "paper":
        slot = min(slot, float(st.get("paper_cash") or 0))
    qty = int(slot // price)
    if qty < 1:
        _scan_feed_add(code, name, "skip", "🚀 3번 · 1주 값이 슬롯 금액보다 커요")
        _log("skip", code=code, name=name, price=round(price, 2),
             why=f"🚀 3번 전략 — 1주 {int(price):,}원 > 슬롯 {int(slot):,}원")
        return None
    top3 = v3_is_top3(code, name)
    jj = dict(j or {})
    jj.update({"v3": True, "sleeve": hit["sleeve"], "top3": bool(top3),
               "v3_score51_max": strat3.SCORE_LIMIT.get(hit["sleeve"]),
               "score51": score51, "small_golden": bool(small_golden)})
    sig = {"pair": hit.get("pair") or "", "n": hit.get("n"), "n2": None,
           "ma_h": None, "ma_l": None, "bar_start": hit.get("bar_start"),
           "bar_time": hit.get("bar_time") or "",
           "signal_at": now.isoformat(timespec="seconds"),
           "sleeve": hit["sleeve"], "why": hit.get("why") or ""}
    cand = {"code": code, "name": name, "market": market,
            "nxt": (_ws_meta.get(code) or {}).get("nxt"),
            "rank": (_ws_meta.get(code) or {}).get("rank")}
    miss = {}
    act = _enter(now, cand, price, qty, jj, budget=slot, sig=sig, size=None, miss=miss)
    if act:
        _scan_feed_add(code, name, "pass",
                       f"🚀 3번 · {strat3.RANK_LABEL.get(hit['sleeve'], hit['sleeve'])}"
                       f"{' · 👑Top3' if top3 else ''} · {int(act['qty'])}주 매수")
    else:
        _scan_feed_add(code, name, "skip", _miss_feed_text(miss))
    return act


def _ws_try_buy(code, now=None, src=None):
    """한 종목을 메모리 봉만으로 판정해, ⚡ 안전픽이면 바로 산다.

    `src` — "hot"(1분봉 마감·급등) / "cool"(그 밖의 틱). 진단의 마지막 판정 시각만 남긴다.
    """
    s = settings()
    st = _state()
    if code in {p.get("code") for p in st["positions"]}:
        return None
    if code in set(st.get("entered") or []):
        return None
    f = ws_feed_client()
    if not f.loaded(code):
        return None
    meta = _ws_meta.get(code) or {}
    name = str(meta.get("name") or code)
    res = f.judge(code)
    _ws_judged[code] = time.time()
    _ws_diag_judged(code, src)          # 커버리지 — 매수·판정 주기에는 관여하지 않는다
    if not res:
        # 봉·시세가 모자라거나 10↔5·5↔3 돌파가 불가능한 모양 — 그래도 "봤다"는 세어 둔다
        _ws_diag_skip(code, name, GATE_NONE, "판정 불가 · 봉·시세가 모자람")
        return None
    j = judge(res)
    if not j["ultra"]:
        gate, why = _skip_verdict(res, j)
        _ws_diag_skip(code, name, gate, why, j)
        if j["tfs"]:
            _scan_feed_add(code, name, "skip", why)
        return None
    price = float(res.get("price") or 0)
    if price <= 0:
        _ws_diag_skip(code, name, GATE_ETC, "현재가를 못 받음")
        _scan_feed_add(code, name, "skip", "안전픽 · 📡 현재가 미수신")
        _missed_note(code, name, {"reason": "price_missing"},
                     cand={"name": name, "market": meta.get("market")}, j=j, src="ws")
        return None
    cand = {"code": code, "name": name, "market": meta.get("market") or "KOSPI",
            "nxt": meta.get("nxt"), "rank": meta.get("rank")}
    # ⚖️ 555 깊이 차등 사이징 — 신호 짝의 직하위 555선 거리로 금액 배율을 정한다
    sig_info = _signal_info(res, j)
    size = size555_info(res, j, sig_info, s)
    cap = sized_budget(pair_budget(s, j), size["mult"])
    qty = int(int(cap) // price)
    if qty < 1:
        _ws_diag_skip(code, name, GATE_ETC, "안전픽 · 1주 값이 1종목 금액보다 커요")
        _scan_feed_add(code, name, "skip", "안전픽 · 💰 1주 가격 초과")
        _log("skip", code=code, name=name, price=round(price, 2),
             why=f"1주 값({int(price):,}원)이 1종목 금액({int(cap):,}원)보다 커요")
        _missed_note(code, name,
                     {"reason": "unit_over_cap",
                      "detail": f"1주 {int(price):,}원 > 1종목 {int(cap):,}원"},
                     cand=cand, j=j, price=price, size=size, sig=sig_info, src="ws")
        return None
    # 🧾 재무·공시 위험 필터 — 실제 매수 직전 마지막 게이트(캐시 히트 0ms)
    if dart_filter_on(s) and _dart_gate_block(code, name):
        return None
    miss = {}
    act = _enter(now or _now(), cand, price, qty, j, budget=cap, sig=sig_info, size=size,
                 miss=miss)
    if act:
        _ws_diag_pass()
        _scan_feed_add(code, name, "pass",
                       f"⚡ 실시간 안전픽{_size_suffix(size)} · {int(act['qty'])}주 매수")
    else:
        _missed_note(code, name, miss, cand=cand, j=j, price=price, size=size,
                     sig=sig_info, src="ws")
        _ws_diag_skip(code, name,
                      GATE_SCORE51 if str(miss.get("reason")) == "score51_hot" else GATE_ETC,
                      _miss_feed_text(miss))
        _scan_feed_add(code, name, "skip", _miss_feed_text(miss))
    return act


def _ws_note(batch=None):
    """레이더에 "지금 몇 종목을 실시간으로 보고 있는지"를 남긴다."""
    f = _ws_feed_obj
    if f is None:
        return
    st = f.status()
    if not int(st.get("subscribed") or 0):
        return
    with _lock:
        _scan["pool_size"] = int(st["subscribed"])
        _scan["last_summary"] = (f"실시간 {int(st.get('subscribed') or 0)}종목 감시 · "
                                 f"틱 {int(st.get('ticks') or 0):,}건")
        _scan["last_finished_at"] = _now().strftime("%H:%M:%S")


# ================================================================= 수동 제어
def set_mode(mode, pin=None):
    """🧪 가상 ↔ 💰 실전 전환. 보유 종목은 각자 진입했을 때의 모드로 청산된다.

    💰 실전으로 넘어갈 때는 🔐 PIN 필수, 🧪 가상으로 돌아오는 것은 PIN 없이 즉시.
    """
    if str(mode) not in ("paper", "live"):
        return snapshot()
    with _lock:
        st = _state()
        if st.get("mode") != mode:
            if mode == "live":
                _require_live_pin(pin)
            st["mode"] = mode
            st["note"] = ("💰 실전(실계좌) 모드로 바꿨어요 — 주문이 진짜 나갑니다"
                          if mode == "live" else "🧪 가상(모의) 모드로 바꿨어요")
            _log("mode", why=st["note"], mode=mode)
            _save()
    return snapshot()


def update_settings(patch, pin=None):
    """안전 상한 안으로 접어서 저장하고, 접힌 결과를 돌려준다.

    💰 실전 상태에서 값이 실제로 바뀌면(금액·종목수·손절선 등) 🔐 PIN 이 필요하다.
    🧪 가상에서는 PIN 없이 그대로 저장된다.
    `trail_start_pct`·`trail_drop_pct` 별칭도 받는다(`rolling_*` 와 같은 값으로 맞춘다).
    """
    with _lock:
        cur = settings()
        merged = dict(cur)
        merged.update(_expand_patch(patch))
        new = normalize_settings(merged)
        if new != cur and (_state().get("mode") or "paper") == "live":
            _require_live_pin(pin)
        _ensure()["settings"] = new
        if _state().get("paper_cash") is None:
            _state()["paper_cash"] = float(new["paper_cash"])
        _save()
    _sync_engine(new)              # 🚀 2번 PC 1점 스위치 → 엔진 이평선 가중치
    return new


def _expand_patch(patch):
    """들어온 설정 조각을 실제 저장 키로 편다 — 모르는 키는 버리고 `trail_*` 별칭은 양쪽에 채운다."""
    out = {k: v for k, v in (patch or {}).items() if k in DEFAULTS}
    for canon, alias in TRAIL_ALIASES:
        if alias in out:
            out[canon] = out[alias]
        elif canon in out:
            out[alias] = out[canon]
    return out


def preset_name(s=None):
    """지금 설정이 어느 프리셋과 똑같은지 — `v3` · `c12`(예전 · 화면 비노출) · `default` · ""(어중간)."""
    s = s or settings()

    def _same(a, b):
        if isinstance(b, str) or isinstance(a, str):
            return str(a or "") == str(b or "")
        try:
            return abs(float(a) - float(b)) < 1e-9
        except (TypeError, ValueError):
            return False

    for name, spec in PRESETS.items():
        if all(_same(s.get(k), v) for k, v in spec.items()):
            return name
    return ""


def apply_preset(name, patch=None, pin=None):
    """⚡ 원터치 구성 프리셋 저장 — `v3`(주력) · `c12`(예전) · `default` (+ 같은 요청에 실린 다른 설정).

    저장만 한다(켜고 끄는 것은 호출하는 쪽이 `set_enabled` 로 따로) — 실전 PIN 원칙은 그대로.
    """
    key = str(name or "").strip().lower()
    if key not in PRESETS:
        raise ValueError("모르는 프리셋이에요: " + str(name)[:20])
    body = dict(PRESETS[key])
    body.update(patch or {})
    out = update_settings(body, pin=pin)
    # 🚀 3번 전략 프리셋은 **가상 계좌도 그 계좌 크기로** 맞춘다 — 보유가 없고 아직 아무것도 안 팔았을 때만
    #    (돈이 걸린 실전 모드·보유 중에는 절대 건드리지 않는다)
    try:
        st = _state()
        s2 = settings()
        paper_open = [p for p in st["positions"] if (p.get("mode") or "paper") == "paper"]
        if (key == "v3" and str(st.get("mode") or "paper") == "paper"
                and not paper_open and abs(float(st.get("realized") or 0.0)) < 1e-9):
            want = float(s2.get("paper_cash") or 0)
            if want > 0 and abs(float(st.get("paper_cash") or 0) - want) > 1:
                st["paper_cash"] = want
                _save()
    except Exception:      # noqa: BLE001 — 프리셋 저장 자체를 막지 않는다
        pass
    return out


def flatten(reason="🚨 긴급 전체 청산", keep_domino2=False, keep_monitor=False):
    """보유 전량 시장가 매도 + 즉시 OFF. (가상은 장부 청산)

    `keep_domino2=True` 면 🔗 도미노 2개 이상 종목은 **남기고** 나머지만 청산한다
    (급히 정리하되 연쇄가 강한 종목은 들고 가고 싶을 때).
    `keep_monitor=True` 면 남긴 종목의 감시를 끄지 않는다 — `enabled=True` +
    `pause_new_buys=True` 로 두어 **손절·익절·장마감 청산만 계속** 돌고 신규 매수는 안 한다.
    옵션을 주지 않으면 예전처럼 즉시 완전 OFF.
    """
    st = _state()
    s = settings()
    acts = []
    for pos in list(st["positions"]):
        if keep_domino2 and int(pos.get("domino") or 0) >= 2:
            continue
        price = _quote(pos["code"], pos.get("market"), fresh=True)
        if not price:
            price = float(pos.get("price") or pos.get("entry_price") or 0)
        if price <= 0:
            _log("error", code=pos.get("code"), name=pos.get("name"),
                 why="긴급 청산: 시세를 못 받았어요")
            continue
        act = _exit(pos, price, reason)
        if act:
            acts.append(act)
    st = _state()
    kept = [p for p in st["positions"] if keep_domino2 and int(p.get("domino") or 0) >= 2]
    kept_ids = {id(p) for p in kept}
    failed = [p for p in st["positions"] if id(p) not in kept_ids]
    parts = []
    if acts:
        parts.append(f"{len(acts)}종목 청산")
    if kept:
        parts.append(f"도미노 2+ {len(kept)}종목은 남김")
    if failed:
        parts.append(f"{len(failed)}종목 청산 실패")
    # 이미 일일 손실한도로 자동 OFF 된 경우에는 감시 유지로 되살리지 않는다
    limit_hit = "손실한도" in (st.get("off_reason") or "")
    monitor = bool(kept) and bool(keep_monitor) and not limit_hit
    if monitor:
        st["enabled"] = True
        _ensure()["settings"]["pause_new_buys"] = True
        st["off_reason"] = ""
        st["note"] = ("⏸️ 신규 매수만 정지 — " + (" · ".join(parts) if parts else "보유 없음") +
                      " · 남은 종목 손절·익절은 계속 감시해요")
        _log("pause", why="긴급 청산 뒤 감시 유지 (신규 매수만 정지)", kept=len(kept))
    else:
        st["enabled"] = False
        _ensure()["settings"]["pause_new_buys"] = False
        st["off_reason"] = reason
        st["note"] = "⏸️ 정지됨 (OFF) — " + (" · ".join(parts) if parts else "보유 없음")
        _log("off", why=reason, cleared=len(acts), kept=len(kept))
    _save()
    if st["enabled"]:
        _stop_evt.clear()
        if AUTOLOOP:
            _ensure_loop()
        _ws_begin()
    else:
        _stop_evt.set()
        _ws_halt()
    return {"ok": True, "sold": acts, "left": len(st["positions"]),
            "enabled": bool(st["enabled"]), "paused": bool(st["enabled"]),
            "kept": [{"code": p.get("code"), "name": p.get("name"),
                      "qty": int(p.get("qty") or 0),
                      "domino": int(p.get("domino") or 0)} for p in kept],
            "failed": [{"code": p.get("code"), "name": p.get("name")} for p in failed],
            "keep_domino2": bool(keep_domino2), "keep_monitor": bool(keep_monitor),
            "settings": s, "note": st["note"]}


def reset_paper():
    """🧪 가상 계좌 초기화 — 가상 보유·예수금·오늘 실현손익을 처음으로."""
    st = _state()
    if st["enabled"]:
        return {"ok": False, "error": "먼저 OFF 로 멈춘 뒤 초기화해 주세요"}
    s = settings()
    paper_pos = [p for p in st["positions"] if (p.get("mode") or "paper") == "paper"]
    st["positions"] = [p for p in st["positions"] if (p.get("mode") or "paper") != "paper"]
    st["paper_cash"] = float(s["paper_cash"])
    if (st.get("mode") or "paper") == "paper":
        st["realized"] = 0.0
        st["entered"] = []
    _log("reset", why=f"가상 계좌 초기화 ({len(paper_pos)}종목)", mode="paper")
    _save()
    return {"ok": True, "cleared": len(paper_pos),
            "paper_cash": int(st["paper_cash"])}


# ====================================================== 💾 매일 1분봉 자동 누적 (평일 20:05)
#  실서버(512MB RAM) 메모리 보호를 위해 장중에는 아무것도 쌓지 않고, 평일 20:05~20:30
#  (KRX+NXT 통합 `_AL` 하루 전체 마감 후) 사이 하루 1회 **별도 데몬 스레드**에서
#  `minute_archive.run_daily_archive()` 를 돌린다.
#   · 자동매매 ON/OFF와 무관 — 키움 키가 설정돼 있으면 실행한다.
#   · 매매 루프(trader-loop·ws)와 다른 스레드라 매매에 지장을 주지 않는다.
ARCHIVE_WINDOW = ("20:05", "20:30")
ARCHIVE_RETRY_S = 60.0          # 일시 오류 뒤 다시 시도 간격(창 안에서만)
_archive_sched = {"thread": None, "last_day": "", "attempt_at": 0.0, "running": False}
_archive_lock = threading.Lock()


def _hm_min(hhmm):
    h, m = (int(x) for x in str(hhmm).split(":"))
    return h * 60 + m


def archive_window_due(now=None):
    """평일 20:05~20:30 안인가 — 1분봉 자동 누적을 돌릴 시간 창."""
    now = now or _now()
    if now.weekday() >= 5:
        return False
    hm = now.hour * 60 + now.minute
    return _hm_min(ARCHIVE_WINDOW[0]) <= hm <= _hm_min(ARCHIVE_WINDOW[1])


def _kiwoom_keys_ready():
    """키움 키가 설정돼 있는가 — 클라이언트가 만들어지고 app_key·secret_key 가 비어 있지 않은가."""
    if _client_factory is None:
        return False
    try:
        c = _client_factory()
    except Exception:  # noqa: BLE001
        return False
    if c is None:
        return False
    for attr in ("app_key", "secret_key"):
        if hasattr(c, attr) and not str(getattr(c, attr) or "").strip():
            return False
    return True


def start_archive_scheduler():
    """💾 평일 20:05 1분봉 아카이브 감시 스레드 — 한 번만 뜨는 가벼운 루프."""
    with _archive_lock:
        th = _archive_sched.get("thread")
        if th is not None and th.is_alive():
            return False
        th = threading.Thread(target=_archive_sched_loop, daemon=True, name="trader-archive")
        _archive_sched["thread"] = th
        th.start()
        return True


def _archive_sched_loop():
    while True:
        try:
            archive_scheduler_tick()
        except Exception as e:  # noqa: BLE001
            print(f"[trader] 1분봉 아카이브 스케줄 오류: {str(e)[:120]}", flush=True)
        time.sleep(20.0)


def archive_scheduler_tick(now=None):
    """스케줄 한 번 — 지금 돌려야 하면 별도 데몬 스레드로 실행하고 True.

    하루 1회: 성공·이미 완료·디스크 부족이면 그 날은 접는다. 일시 오류는
    `ARCHIVE_RETRY_S`(60초) 뒤에 다시 시도한다(20:05~20:30 창 안에서만).
    """
    now = now or _now()
    day = now.strftime("%Y-%m-%d")
    if not archive_window_due(now):
        return False
    with _archive_lock:
        if _archive_sched.get("running") or _archive_sched.get("last_day") == day:
            return False
        if time.time() - float(_archive_sched.get("attempt_at") or 0.0) < ARCHIVE_RETRY_S:
            return False
    try:
        import minute_archive  # noqa: PLC0415
    except Exception:  # noqa: BLE001
        return False
    if minute_archive.is_done(day):
        with _archive_lock:
            _archive_sched["last_day"] = day
        return False
    if not _kiwoom_keys_ready():
        return False
    with _archive_lock:
        if _archive_sched.get("running") or _archive_sched.get("last_day") == day:
            return False
        _archive_sched["running"] = True
        _archive_sched["attempt_at"] = time.time()
    try:
        threading.Thread(target=_archive_worker, args=(now,), daemon=True,
                         name="trader-archive-run").start()
    except Exception:  # noqa: BLE001
        with _archive_lock:
            _archive_sched["running"] = False
        return False
    return True


def _archive_worker(now):
    day = now.strftime("%Y-%m-%d")
    try:
        import minute_archive  # noqa: PLC0415
        res = minute_archive.run_daily_archive(now=now)
        skipped = str(res.get("skipped") or "")
        if res.get("ok") or skipped in ("already_done", "weekend", "low_disk",
                                        "no_client", "no_codes", "no_bars"):
            with _archive_lock:
                _archive_sched["last_day"] = day
    except Exception as e:  # noqa: BLE001
        print(f"[trader] 1분봉 아카이브 오류: {str(e)[:120]}", flush=True)
    finally:
        with _archive_lock:
            _archive_sched["running"] = False
