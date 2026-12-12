"""🛡️ 일봉 60봉 바닥지지(-1.5%) — 스위치 · 배지 · 계산 단위 테스트.

사용자 요구(2026-12-11): `report_r4_relax.md` ②-a 규칙을 **ON/OFF 스위치(기본 ON)** 로
⚡ 초단타 안전픽·🤖 자동매매에 넣는다.

규칙(시뮬레이션과 100% 동일):
  전저점 = 앞 50봉(최근 10봉 눌림 제외) 최저 **저가**
  최근저 = 최근 10봉 최저 저가
  갭(%)  = 최근저 / 전저점 - 1   →  `갭 >= -1.5` 면 통과
  · 진입일 봉(오늘 봉)은 완성봉이 아니라서 세지 않는다
  · 일봉 60봉 미만(신규상장 등)은 판정 불가 → 스위치 ON 이면 차단(기존 일봉 배열과 같은 안전 처리)

검증 항목
 a) engine.daily_support — 갭 계산 · -1.5 경계 · 60봉 미만 · 오늘 봉 제외 · 저가 우선
 b) engine.daily_gap_ok — 판정 불가(None)는 False
 c) ultra_safe_ok — require_daily_support ON/OFF · 판정 불가 차단 · ultra_flags 두 모드
 d) server._row_from_result / /api/load — ultra(ON)·ultra_raw(OFF)·daily_support·daily_gap_pct 배지값
 e) trader — 설정 기본값 ON · judge 게이트 · 제외 사유 문구 · 스위치 OFF면 통과
 f) ws_feed.set_daily / judge — 실시간 일봉에도 갭이 실린다
 g) backtest.judge_stock — 기준일(D) 이전 일봉으로 갭을 계산해 싣는다

실행:  python3 tests/test_daily_support.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-dsup-"))
os.environ["KIWOOM_API_GAP"] = "0.05"

import engine  # noqa: E402
import backtest  # noqa: E402
os.environ.setdefault("RADAR_AUTH", "off")   # 🔐 입장 잠금은 테스트에서 끔(test_auth.py 만 켬)

import server  # noqa: E402
import trader  # noqa: E402
import ws_feed  # noqa: E402

import test_ultra as tu  # noqa: E402
import test_ws_feed as twf  # noqa: E402
import test_trader as ttr  # noqa: E402

KST = engine.KST
START = dt.date(2026, 9, 1)


def ts(day, hh=9, mm=0):
    return int(dt.datetime.combine(day, dt.time(hh, mm), tzinfo=KST).timestamp())


def day_bars(n=60, prev_low=10000.0, recent_low=10000.0, lead=START):
    """일봉 n개 — 앞 n-10봉 저가 `prev_low`, 최근 10봉 저가 `recent_low`."""
    out = []
    for i in range(n):
        low = recent_low if i >= n - 10 else prev_low
        out.append({"t": ts(lead + dt.timedelta(days=i)), "o": low, "h": low * 1.02,
                    "l": low, "c": low * 1.01, "v": 1000.0})
    return out


# ------------------------------------------------------------------- a)
def test_daily_support_gap():
    sup = engine.daily_support
    # 60봉 · 최근 10봉 저가 = 전저점 → 갭 0%
    d = sup(day_bars(60))
    assert d["daily_gap_pct"] == 0.0 and d["daily_support"] is True, d
    assert d["daily_support_bars"] == 60
    assert d["daily_prev_low"] == 10000.0 and d["daily_recent_low"] == 10000.0

    # 경계 — -1.5% 는 통과, -1.6% 는 탈락 (저가 기준)
    edge = sup(day_bars(60, recent_low=9850.0))
    assert edge["daily_gap_pct"] == -1.5 and edge["daily_support"] is True, edge
    assert engine.daily_gap_ok(edge["daily_gap_pct"]) is True
    out = sup(day_bars(60, recent_low=9840.0))
    assert out["daily_gap_pct"] == -1.6 and out["daily_support"] is False, out
    assert engine.daily_gap_ok(out["daily_gap_pct"]) is False

    # 전저점 위(최근 10봉이 더 높다) → 통과
    up = sup(day_bars(60, prev_low=8000.0, recent_low=10000.0))
    assert up["daily_gap_pct"] == 25.0 and up["daily_support"] is True, up

    # 60봉 미만 → 판정 불가(차단)
    few = sup(day_bars(59))
    assert few["daily_support"] is None and few["daily_gap_pct"] is None, few
    assert few["daily_support_bars"] == 59
    assert engine.daily_gap_ok(few["daily_gap_pct"]) is False

    # 창은 정확히 '앞 50봉'이다 — 61번째 전 봉(가장 오래된 봉)의 깊은 저가는 무시된다
    bars = day_bars(60)
    bars[0]["l"] = 1000.0          # 60봉 창 밖(맨 앞)으로 밀려 사라지는 봉
    bars.append({"t": ts(START + dt.timedelta(days=60)), "o": 10000, "h": 10100,
                 "l": 10000, "c": 10050, "v": 1000.0})
    d61 = sup(bars)
    assert d61["daily_support_bars"] == 61
    assert d61["daily_prev_low"] == 10000.0, d61     # 1000 은 창 밖 — 영향 없음
    assert d61["daily_gap_pct"] == 0.0 and d61["daily_support"] is True
    print("  ✓ (a) 갭 계산 · -1.5 경계 · 60봉 미만 판정 불가 · 창은 앞 50봉")


def test_daily_support_excludes_today_and_uses_low():
    """오늘 봉(진입일)은 완성봉이 아니라 제외 — 오늘 저가가 깊어도 과거 60봉으로 판정."""
    bars = day_bars(60)                     # 과거 60봉은 갭 0%
    today = dt.date(2026, 12, 11)
    bars.append({"t": ts(today), "o": 10000, "h": 10000, "l": 9000, "c": 9100, "v": 5.0})
    d = engine.daily_support(bars, today=today)
    assert d["daily_support_bars"] == 60, d
    assert d["daily_gap_pct"] == 0.0 and d["daily_support"] is True, d
    # today 를 안 주면 **지금(KST)** 이 기준 — 오늘 자 봉은 완성봉이 아니라 뺀다
    import time as _time
    now_day = engine._day(int(_time.time()))
    live = day_bars(60)
    live.append({"t": ts(now_day), "o": 10000, "h": 10000, "l": 9000, "c": 9100, "v": 5.0})
    dn = engine.daily_support(live)
    assert dn["daily_support_bars"] == 60 and dn["daily_support"] is True, dn

    # 기준은 종가가 아니라 **저가** 다 — 종가는 멀쩡한데 저가만 깨진 봉도 이탈로 센다
    broke = day_bars(60)
    broke[-1]["l"] = 9800.0                 # 최근 10봉 중 하나가 -2% 찍음
    db = engine.daily_support(broke)
    assert db["daily_gap_pct"] == -2.0 and db["daily_support"] is False, db

    # 저가(l)가 비어 있는 봉은 종가로 대신한다(데이터 구멍 방어)
    holed = day_bars(60)
    for b in holed:
        b["l"] = 0
        b["c"] = 10000.0
    dh = engine.daily_support(holed)
    assert dh["daily_gap_pct"] == 0.0 and dh["daily_support"] is True, dh
    assert engine.daily_support([])["daily_support"] is None
    print("  ✓ (a-2) 오늘 봉 제외 · 저가(l) 기준 · 저가 없으면 종가 · 빈 입력 안전")


# ------------------------------------------------------------------- b)
def test_daily_gap_ok_none_and_garbage():
    ok = engine.daily_gap_ok
    assert ok(None) is False and ok("") is False and ok("x") is False
    assert ok(-1.5) is True and ok(-1.51) is False
    assert ok(0) is True and ok(12.3) is True
    assert ok("-1.2") is True            # 문자열 숫자도 읽는다(JSON 왕복)
    print("  ✓ (b) 판정 불가(None·빈 값·문자)는 False · -1.5 경계")


# ------------------------------------------------------------------- c)
def test_ultra_switch_on_off():
    full = tu._htf(*engine.ULTRA_HTF_TFS)
    ok = engine.ultra_safe_ok
    # ON(기본) — 갭이 -1.5 안쪽이면 통과, 밖이면 제외
    assert ok(["5_3"], full, 1.0, "rev", 5.0, daily_gap=0.5) is True
    assert ok(["5_3"], full, 1.0, "rev", 5.0, daily_gap=-1.5) is True
    assert ok(["5_3"], full, 1.0, "rev", 5.0, daily_gap=-1.6) is False
    assert ok(["5_3"], full, 1.0, "rev", 5.0, daily_gap=None) is False
    # 스위치 OFF — 갭이 깨져도(또는 없어도) 통과하고 다른 조건은 그대로 본다
    assert ok(["5_3"], full, 1.0, "rev", 5.0, daily_gap=-8.0,
              require_daily_support=False) is True
    assert ok(["5_3"], full, 1.0, "rev", 5.0, daily_gap=None,
              require_daily_support=False) is True
    assert ok(["5_3"], full, 3.5, "rev", 5.0, daily_gap=0.0,
              require_daily_support=False) is False          # 등락 +3% 조건은 유지
    assert ok(["15_10"], full, 1.0, "rev", 5.0, daily_gap=0.0,
              require_daily_support=False) is False          # 트리거 조건도 유지

    # ultra_flags — (ON 결과, OFF 결과)를 한 번에: 두 모드 배지용
    assert engine.ultra_flags(["5_3"], full, 1.0, "rev", 5.0, daily_gap=0.2) == (True, True)
    assert engine.ultra_flags(["5_3"], full, 1.0, "rev", 5.0, daily_gap=-3.0) == (False, True)
    assert engine.ultra_flags(["5_3"], full, 1.0, "rev", 5.0, daily_gap=None) == (False, True)
    assert engine.ultra_flags(["15_10"], full, 1.0, "rev", 5.0, daily_gap=0.2) == (False, False)
    print("  ✓ (c) 스위치 ON/OFF · 판정 불가 차단 · ultra_flags 두 모드")


# ------------------------------------------------------------------- d)
def test_row_and_api_carry_daily_fields():
    res = tu._ultra_res(daily_gap=0.8)
    row = server._row_from_result(res, "바닥지지", "KOSPI", "000101")
    assert row["ultra"] == 1 and row["ultra_raw"] == 1, row
    assert row["daily_support"] == 1 and row["daily_gap_pct"] == 0.8, row

    broke = server._row_from_result(tu._ultra_res(daily_gap=-4.2), "이탈", "KOSPI", "000102")
    assert broke["ultra"] == 0 and broke["ultra_raw"] == 1, broke
    assert broke["daily_support"] == 0 and broke["daily_gap_pct"] == -4.2, broke

    none = server._row_from_result(tu._ultra_res(daily_gap=None), "부족", "KOSPI", "000103")
    assert none["ultra"] == 0 and none["ultra_raw"] == 1, none
    assert none["daily_support"] is None and none["daily_gap_pct"] is None, none

    # /api/load 배열 — [.., ultra(14), ultra_raw(15), daily_support(16), daily_gap_pct(17)]
    c = server.app.test_client()
    run = "20261211183000-dsup"
    with server._db_lock, server._conn() as conn:
        conn.execute("INSERT OR REPLACE INTO runs(run,started_at,total,scanned,finished,mode) "
                     "VALUES(?,?,?,?,1,'top200')", (run, server._now_iso(), 3, 3))
        for r in (row, broke, none):
            server._store_row(conn, run, r)
        old = dict(row, code="000109", ultra=None, ultra_raw=None,
                   daily_support=None, daily_gap_pct=None)
        server._store_row(conn, run, old)          # 옛 기록(값 없음)
    body = c.get("/api/load?mode=top200").get_json()
    got = {h[0]: h for h in body["scan"]["hits"]}
    assert got["000101"][14] == 1 and got["000101"][15] == 1, got["000101"]
    assert got["000101"][16] == 1 and got["000101"][17] == 0.8, got["000101"]
    assert got["000102"][14] == 0 and got["000102"][15] == 1, got["000102"]
    assert got["000102"][16] == 0 and got["000102"][17] == -4.2, got["000102"]
    assert got["000103"][16] is None and got["000103"][17] is None, got["000103"]
    assert got["000109"][15] is None and got["000109"][16] is None, got["000109"]
    assert body["scan"]["ultra_count"] == 1, body["scan"]["ultra_count"]
    assert body["scan"]["ultra_raw_count"] == 3, body["scan"]["ultra_raw_count"]

    # 상세 payload 도 같은 값을 준다(모달 배지)
    p = server._detail_payload(res, "000101", "바닥지지", "KOSPI")
    assert p["daily_gap_pct"] == 0.8 and p["daily_support"] == 1 and p["ultra"] == 1, p
    print("  ✓ (d) 스캔 행·/api/load·상세 — ultra·ultra_raw·daily_support·daily_gap_pct")


# ------------------------------------------------------------------- e)
def test_trader_switch_and_gate():
    ttr.fresh()
    assert trader.DEFAULTS["require_daily_support"] is True
    assert trader.settings()["require_daily_support"] is True      # 기본 ON
    assert trader.normalize_settings({})["require_daily_support"] is True
    assert trader.normalize_settings({"require_daily_support": "off"})["require_daily_support"] is False

    res = ttr.ultra_res()
    j = trader.judge(res)
    assert j["ultra"] is True and j["ultra_raw"] is True and j["daily_ok"] is True, j

    # -3% 이탈 — 스위치 ON 이면 안전픽 아님(배지·사유 남김), OFF 면 매수 후보
    broke = dict(res, daily_gap_pct=-3.0)
    j2 = trader.judge(broke)
    assert j2["ultra"] is False and j2["ultra_raw"] is True and j2["daily_ok"] is False, j2
    why = trader._skip_reason(broke, j2)
    assert "전저점이탈" in why and "-3.0%" in why, why
    assert "전저점이탈" in trader._daily_suffix(j2), trader._daily_suffix(j2)
    ok_j = trader.judge(res)
    assert "바닥지지" in trader._daily_suffix(ok_j), trader._daily_suffix(ok_j)

    trader.update_settings({"require_daily_support": False})
    assert trader.judge(broke)["ultra"] is True

    # 판정 불가(일봉 60봉 미만) — ON 이면 차단, 사유는 '부족'
    trader.update_settings({"require_daily_support": True})
    few = dict(res, daily_gap_pct=None)
    j3 = trader.judge(few)
    assert j3["ultra"] is False and j3["daily_ok"] is None, j3
    assert "부족" in trader._skip_reason(few, j3), trader._skip_reason(few, j3)
    print("  ✓ (e) 기본 ON · 이탈/부족 차단 · 사유 문구 · OFF 면 통과")


def test_trader_buy_skips_break_when_on():
    """_buy_pass 전체 흐름 — 스위치 ON 이면 전저점이탈 종목은 사지 않고, OFF 면 산다."""
    ttr.fresh(budget_per_stock=100000)
    ttr.hooks(cands=[ttr.cand("000001")], res=dict(ttr.ultra_res(price=10000), daily_gap_pct=-3.0))
    now = ttr.on()
    assert trader._buy_pass(now) == [], "ON — 바닥이탈 종목은 매수하지 않는다"
    feed = trader._scan_feed_view()
    assert feed and "전저점이탈" in feed[0]["reason"], feed[:1]
    trader.set_enabled(False)

    ttr.fresh(budget_per_stock=100000)
    trader.update_settings({"require_daily_support": False})
    ttr.hooks(cands=[ttr.cand("000001")], res=dict(ttr.ultra_res(price=10000), daily_gap_pct=-3.0))
    now = ttr.on()
    acts = trader._buy_pass(now)
    assert len(acts) == 1 and acts[0]["code"] == "000001", acts
    feed = trader._scan_feed_view()
    assert feed and "전저점이탈" in feed[0]["reason"], feed[:1]   # OFF — 사되 배지로 구분
    trader.set_enabled(False)
    trader.update_settings({"require_daily_support": True})     # 다음 테스트를 위해 기본값으로
    print("  ✓ (e-2) _buy_pass — ON 이면 이탈 종목 제외 · OFF 면 매수")


# ------------------------------------------------------------------- f)
def test_ws_feed_daily_support():
    ttr.fresh()                       # 기본 설정(require_daily_support=True)
    f = ws_feed.Feed()
    f.set_daily("005930", day_bars(60, recent_low=10000.0))
    with f._lock:
        b = f._books["005930"]
        assert b.daily_gap_pct == 0.0 and b.daily_support is True, (b.daily_gap_pct, b.daily_support)
    f.set_daily("005930", day_bars(60, recent_low=9700.0))
    with f._lock:
        b = f._books["005930"]
        assert b.daily_gap_pct == -3.0 and b.daily_support is False

    # judge() 결과에도 갭이 실려 trader 판정이 같은 규칙을 쓴다
    seed = twf.seeded_feed(fake_5_3=True)      # 5/3배수 짝 — 포착 1건 주입(배관 확인)
    seed.set_daily("005930", day_bars(60, recent_low=9000.0))
    res = seed.judge("005930")
    assert res and res["daily_gap_pct"] == -10.0, (res or {}).get("daily_gap_pct")
    assert res["daily_support"] is False
    j = trader.judge(res)
    assert j["ultra"] is False and j["ultra_raw"] is True, j

    seed.set_daily("005930", day_bars(60, recent_low=10000.0))
    res2 = seed.judge("005930")
    assert res2["daily_support"] is True and trader.judge(res2)["ultra"] is True
    print("  ✓ (f) 실시간 일봉(set_daily) · judge 결과에 daily_gap_pct·daily_support")


# ------------------------------------------------------------------- g)
def test_backtest_carries_daily_support():
    import test_backtest as tbt
    bars = {k: [b for b in v if b["t"] <= int(dt.datetime.combine(
        tbt.TARGET, dt.time(15, 30), tzinfo=KST).timestamp())]
        for k, v in tbt.synth_set().items()}
    daily = [b for b in tbt.daily_set() if engine._day(b["t"]) <= tbt.TARGET]
    row = tbt.run_judge(bars, daily, tbt.TARGET)
    assert "daily_gap_pct" in row and "daily_support" in row and "ultra_raw" in row, row.keys()
    assert row["daily_support"] in (0, 1, None)
    if row["ultra"] == 1:
        assert row["daily_support"] == 1, row          # ON 결과는 바닥지지를 만족해야 한다
    assert row["ultra_raw"] in (0, 1)
    assert (row["ultra"] == 1) <= (row["ultra_raw"] == 1)

    # 최근 10봉 저가를 깊게 만든 일봉 — 스위치 ON 결과에서만 빠진다
    broken = [dict(b) for b in daily]
    for b in broken[-11:-1]:
        if engine._day(b["t"]) < tbt.TARGET:
            b["l"] = float(b["l"]) * 0.7
    row2 = tbt.run_judge(bars, broken, tbt.TARGET)
    if row2.get("daily_gap_pct") is not None and row2["daily_gap_pct"] < -1.5:
        assert row2["ultra"] == 0, row2
        assert row2["daily_support"] == 0
    p = backtest._payload("2026-12-10", "top200", {"mode": "top200", "selected": 1},
                          [dict(row, tfs_map=row["tfs_map"])], 0)
    stk = p["stocks"][0] if p["stocks"] else None
    if stk:
        assert "daily_gap_pct" in stk and "ultra_raw" in stk and "daily_support" in stk, stk
    print("  ✓ (g) 백테스트 judge_stock — 기준일 이전 일봉으로 갭 계산 · ultra/ultra_raw")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"🛡️ 일봉 60봉 바닥지지 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
