"""📈 분봉 차트의 매수·청산 마커 데이터 — `trader.trades_for` + `/api/chart` trades.

화면(▲ 매수 · ▼ 청산)이 봉 위에 정확히 얹히려면 서버가 **매수 시각·가격, 청산 시각·가격·수익률**을
짝으로 내려 줘야 한다. 여기서는 보유 종목(entry_at)과 체결 로그(buy→sell) 짝짓기를 검증한다.

검증 항목
 1) 매수→매도 로그 짝짓기 — 시각·가격·수익률·tfs(짝 분봉) 그대로
 2) 지금 보유 중이면 entry_at 이 매수 시각 (로그와 중복되지 않음)
 3) 다른 종목·오래된(7일 초과) 기록은 섞이지 않는다
 4) /api/chart 응답에 trades 가 함께 실린다 (없으면 빈 배열)

실행:  python3 tests/test_chart_trades.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("RADAR_AUTH", "off")
os.environ["DATA_DIR"] = tempfile.mkdtemp(prefix="radar-chart-trades-")

import engine   # noqa: E402
import trader   # noqa: E402
import server   # noqa: E402

CODE = "247540"
NAME = "에코프로비엠"
# 📅 오늘 기준 2일 전 — `trades_for` 는 최근 7일(TRADE_DAYS)만 본다. 날짜를 박아 두면 날이 지나며 깨진다.
DAY = (trader._now() - dt.timedelta(days=2)).strftime("%Y-%m-%d")


def fresh():
    d = tempfile.mkdtemp(prefix="radar-chart-trades-")
    os.environ["DATA_DIR"] = d
    trader.reload()
    return d


def log_buy(code=CODE, day=DAY, t="09:12:33", price=12340, qty=10, tfs="10_5,5_3"):
    return {"t": t, "day": day, "side": "buy", "mode": "paper", "code": code, "name": NAME,
            "qty": qty, "price": price, "tfs": tfs, "why": "⚡ 초단타 안전픽"}


def log_sell(code=CODE, day=DAY, t="13:05:10", price=11800, entry=12340,
             ret=-4.38, qty=10):
    return {"t": t, "day": day, "side": "sell", "mode": "paper", "code": code, "name": NAME,
            "qty": qty, "price": price, "entry": entry, "ret": ret, "pnl": -5400,
            "why": "손절"}


def test_buy_sell_pair():
    fresh()
    st = trader._state()
    st["log"] = [log_buy(), log_sell()]
    tr = trader.trades_for(CODE)
    assert len(tr) == 1, tr
    t = tr[0]
    assert t["buy_ts"] == DAY + "T09:12:33"
    assert t["buy_price"] == 12340
    assert t["sell_ts"] == DAY + "T13:05:10"
    assert t["sell_price"] == 11800
    assert t["ret"] == -4.38
    assert t["tfs"] == "10_5,5_3", "매수 당시 짝 분봉(2단 기본값)이 그대로 와야 한다"
    assert t["qty"] == 10
    print("  ✓ 매수(09:12 12,340) → 청산(13:05 11,800 -4.38%) 짝짓기")


def test_multi_trades_are_paired_in_order():
    fresh()
    st = trader._state()
    st["log"] = [
        log_buy(t="09:12:33", price=12340),
        log_sell(t="09:40:02", price=12600, entry=12340, ret=2.11),
        log_buy(t="10:05:11", price=12550),
        log_sell(t="10:33:40", price=12100, entry=12550, ret=-3.59),
    ]
    tr = trader.trades_for(CODE)
    assert len(tr) == 2, tr
    assert (tr[0]["buy_ts"][-8:], tr[0]["sell_ts"][-8:]) == ("09:12:33", "09:40:02")
    assert (tr[1]["buy_ts"][-8:], tr[1]["sell_ts"][-8:]) == ("10:05:11", "10:33:40")
    assert tr[1]["ret"] == -3.59
    print("  ✓ 두 번 왕복해도 순서대로 짝이 맞는다")


def test_open_position_uses_entry_at():
    fresh()
    st = trader._state()
    st["log"] = []
    st["positions"] = [{"code": CODE, "name": NAME, "market": "KOSDAQ", "qty": 10,
                        "entry_price": 12000, "entry_at": DAY + "T10:03:05",
                        "entry_day": DAY, "mode": "paper", "tfs": "10_5",
                        "price": 12100}]
    tr = trader.trades_for(CODE)
    assert len(tr) == 1, tr
    assert tr[0]["buy_ts"] == DAY + "T10:03:05"
    assert tr[0]["buy_price"] == 12000
    assert tr[0]["sell_ts"] is None, "아직 청산 전이면 ▼ 청산은 없다"
    assert tr[0]["tfs"] == "10_5"
    # 같은 매수가 로그에도 있어도 한 번만
    st["log"] = [log_buy(t="10:03:05", price=12000, tfs="10_5")]
    tr2 = trader.trades_for(CODE)
    assert len(tr2) == 1, tr2
    print("  ✓ 보유 중 = entry_at 매수 · 로그와 중복 없음")


def test_other_code_and_old_records_ignored():
    fresh()
    st = trader._state()
    old = (trader._now() - dt.timedelta(days=40)).strftime("%Y-%m-%d")
    st["log"] = [
        log_buy(code="005930", t="09:01:00"),
        log_sell(code="005930", t="09:31:00"),
        log_buy(day=old, t="09:02:00"),
        log_sell(day=old, t="09:32:00"),
        log_buy(),
        log_sell(),
    ]
    tr = trader.trades_for(CODE)
    assert len(tr) == 1, tr
    assert tr[0]["buy_ts"].startswith(DAY)
    assert trader.trades_for("005930") and trader.trades_for("005930")[0]["buy_ts"][-8:] == "09:01:00"
    assert trader.trades_for("") == []
    print("  ✓ 다른 종목·40일 전 기록은 차트에 안 섞인다")


def test_api_chart_carries_trades():
    fresh()
    st = trader._state()
    st["log"] = [log_buy(), log_sell()]

    end = dt.datetime.fromisoformat(DAY).replace(hour=15, minute=30, tzinfo=engine.KST)
    bars = []
    for i in range(240):
        t = end - dt.timedelta(minutes=5 * (239 - i))
        px = 12000 + (i - 120) * 3
        bars.append({"t": int(t.timestamp()), "o": px - 5, "h": px + 8, "l": px - 9,
                     "c": px, "v": 5000})

    old = engine.fetch_chart_bars
    engine.fetch_chart_bars = lambda code, market, tf, timeout=6.0, deadline=None, fresh=False, need_bars=0: (
        bars, "stub", [])
    engine._chart_cache.clear()
    try:
        r = server.app.test_client().get(f"/api/chart?code={CODE}&tf=5&limit=120")
        j = r.get_json()
        assert j["ok"] is True
        assert isinstance(j.get("trades"), list) and len(j["trades"]) == 1, j.get("trades")
        t = j["trades"][0]
        assert t["buy_ts"] == DAY + "T09:12:33" and t["sell_price"] == 11800
        # 기록이 없는 종목은 빈 배열
        r2 = server.app.test_client().get("/api/chart?code=005930&tf=5&limit=60")
        assert r2.get_json().get("trades") == []
    finally:
        engine.fetch_chart_bars = old
        engine._chart_cache.clear()
    print("  ✓ /api/chart 응답에 trades 동봉 (없으면 [])")


if __name__ == "__main__":
    for fn in (test_buy_sell_pair, test_multi_trades_are_paired_in_order,
               test_open_position_uses_entry_at, test_other_code_and_old_records_ignored,
               test_api_chart_carries_trades):
        fn()
    print("✅ 매수·청산 마커 데이터 테스트 전부 통과")
