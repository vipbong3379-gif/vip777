"""짝선 레이더 백테스트 엔진 단위 테스트 (네트워크 없이 합성 봉으로 검증).

실행:  python3 -m pytest tests -q      또는      python3 tests/test_backtest.py

검증 항목
 1) 기준일 15:30 이후 봉을 잘라내는가 — 그 뒤에 '가짜 폭등' 봉을 붙여도 판정이 달라지지 않는다
 2) 진입가 대비 현재/최고/최대낙폭 계산
 3) 기준일 등락률 +3% / 거래대금 상위 종목 고르기 (+3% 중 거래대금 상위 100, 100개 상한)
 4) 타임프레임별 포착 수·승률·평균 수익률 집계
 5) 분봉 페이지 수 계산이 1~5 범위 안에서 날짜 간격에 따라 늘어나는가
"""

from __future__ import annotations

import datetime as dt
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import backtest  # noqa: E402
import engine  # noqa: E402

KST = engine.KST


# ------------------------------------------------------------------ 합성 봉
def _day_ts(d, hh, mm=0):
    return int(dt.datetime.combine(d, dt.time(hh, mm), tzinfo=KST).timestamp())


def make_bars(tic_min, days, start_price=10000.0, drift=0.9, seed=7):
    """tic_min 분봉을 days 일치 만든다 (08:00~20:00, 통합차트와 같은 시간대)."""
    out = []
    price = start_price
    rnd = 12345 + seed
    for di, day in enumerate(days):
        t = _day_ts(day, 8, 0)
        end = _day_ts(day, 20, 0)
        while t < end:
            rnd = (1103515245 * rnd + 12345) % (2 ** 31)
            noise = ((rnd % 200) - 100) / 10000.0           # ±1%
            o = price
            c = max(1.0, o * (1 + drift / 100.0 + noise))
            h = max(o, c) * 1.003
            l = min(o, c) * 0.997
            out.append({"t": t, "o": round(o, 1), "h": round(h, 1),
                        "l": round(l, 1), "c": round(c, 1), "v": 1000.0 + di})
            price = c
            t += tic_min * 60
    return out


def day_range(n, end=None):
    """n 영업일 (오름차순 date)"""
    d = end or dt.date(2026, 12, 9)
    out = []
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d)
        d -= dt.timedelta(days=1)
    return list(reversed(out))


DAYS = day_range(300, dt.date(2026, 12, 9))     # 일봉·주봉용 (주↔일까지 보려면 길게)
MIN_DAYS = DAYS[-60:]                           # 분봉용 (최근 60거래일)
SHORT_DAYS = MIN_DAYS[-6:]                      # 초단타(3·1분)용 — 1분봉 MA(1,665)+당일 720봉
TARGET = DAYS[-1]                               # 기준일 = 마지막 날


def synth_set():
    return {
        "5": make_bars(5, MIN_DAYS, seed=1),
        "10": make_bars(10, MIN_DAYS, seed=2),
        "15": make_bars(15, MIN_DAYS, seed=3),
        "30": make_bars(30, MIN_DAYS, seed=4),
        "60": make_bars(60, MIN_DAYS, seed=5),
        "3": make_bars(3, SHORT_DAYS, seed=6),
        "1": make_bars(1, SHORT_DAYS, seed=7),
    }


def daily_set():
    """일봉 — 천천히 오르는 흐름"""
    out = []
    price = 8000.0
    for i, d in enumerate(DAYS):
        c = price * 1.004
        out.append({"t": _day_ts(d, 9), "o": price, "h": c * 1.01, "l": price * 0.99,
                    "c": c, "v": 500000.0 + i * 100})
        price = c
    return out


class FakeFetch:
    """engine.fetch_kiwoom_bars 를 바꿔 끼운다."""

    def __init__(self, bars):
        self.bars = bars
        self.calls = 0

    def __call__(self, code, timeout=5.0, deadline=None, tics=None,
                 cache_ttl=None, cache_ns=""):
        self.calls += 1
        return dict(self.bars), "kiwoom_al", []


def run_judge(bars, daily, date):
    old = engine.fetch_kiwoom_bars
    engine.fetch_kiwoom_bars = FakeFetch(bars)
    try:
        return backtest.judge_stock(
            {"code": "000000", "name": "테스트", "market": "KOSPI",
             "close": daily[-1]["c"], "chg": 5.0, "tv": 1e10},
            date.isoformat(), 0, daily)
    finally:
        engine.fetch_kiwoom_bars = old


# --------------------------------------------------------------------- 테스트
def test_slice_ignores_bars_after_cutoff():
    """기준일 15:30 뒤에 폭등 봉을 붙여도 그날 판정이 같아야 한다 (미래 정보 차단)."""
    daily = daily_set()
    base = synth_set()
    clean = run_judge(base, daily, TARGET)

    poisoned = {}
    for tic, bars in base.items():
        extra = [dict(b) for b in bars[-40:]]        # 뒤쪽 봉을 10배로 부풀린다
        for b in extra:
            b["o"] *= 10
            b["h"] *= 10
            b["l"] *= 10
            b["c"] *= 10
        poisoned[tic] = bars + extra
    dirty = run_judge(poisoned, daily, TARGET)

    for lab in backtest.TF_ORDER:
        a, b = clean["tfs_map"].get(lab) or {}, dirty["tfs_map"].get(lab) or {}
        assert a.get("hit") == b.get("hit"), f"{lab}: 미래 봉이 판정을 바꿨다"
        assert a.get("pairs") == b.get("pairs"), f"{lab}: 미래 봉이 쌍을 바꿨다"
        assert a.get("ok") == b.get("ok"), f"{lab}: 산출 가능 여부가 달라졌다"
    assert clean["entry"] == dirty["entry"]
    print("  ✓ 15:30 이후 봉은 판정에 쓰이지 않는다 (9개 TF 동일)")


def test_all_tfs_evaluated():
    daily = daily_set()
    r = run_judge(synth_set(), daily, TARGET)
    ok = [lab for lab in backtest.TF_ORDER if (r["tfs_map"].get(lab) or {}).get("ok")]
    assert len(ok) == 9, f"9개 TF가 모두 산출되어야 하는데 {ok}"
    for lab in backtest.TF_ORDER:
        m = r["tfs_map"][lab]
        assert m["pairs_all"] > 0
        assert isinstance(m["pairs"], list)
    print("  ✓ 합성 봉(일봉 300일·분봉 60일·초단타 6일)으로 9개 타임프레임 모두 판정")


def test_short_tf_skips_without_1m():
    """1분봉이 없으면 5↔3·3↔1 은 크래시 없이 건너뛰고 한계를 적는다."""
    bars = synth_set()
    bars.pop("1")
    bars.pop("3")
    r = run_judge(bars, daily_set(), TARGET)
    for lab in ("5_3", "3_1"):
        m = r["tfs_map"][lab]
        assert m["ok"] is False and m["hit"] is False
        assert "1분봉" in (m.get("why") or ""), m
    assert r.get("return_pct") is not None
    print("  ✓ 1분봉 없으면 5↔3·3↔1 건너뛰고 '한계' 표시 (크래시 없음)")


def test_return_stats():
    day = dt.date(2026, 12, 9)
    after = [
        {"t": _day_ts(day + dt.timedelta(days=1), 9), "o": 100, "h": 108, "l": 98, "c": 105, "v": 1},
        {"t": _day_ts(day + dt.timedelta(days=2), 9), "o": 105, "h": 110, "l": 92, "c": 104, "v": 1},
    ]
    st = backtest._ret_stats(100.0, after, [])
    assert st["current_price"] == 104.0
    assert st["return_pct"] == 4.0
    assert st["max_return_pct"] == 10.0            # 110/100 - 1
    assert st["max_drawdown_pct"] == -8.0          # 92/100 - 1
    # 분봉이 있으면 그 고가/저가도 함께 본다
    st2 = backtest._ret_stats(100.0, after, [
        {"t": 1, "o": 100, "h": 120, "l": 80, "c": 101, "v": 1}])
    assert st2["max_return_pct"] == 20.0
    assert st2["max_drawdown_pct"] == -20.0
    print("  ✓ 수익률·최고 수익률·최대 낙폭 계산")


def test_select_from_daily():
    d0, d1 = "2026-12-08", "2026-12-09"
    day0 = dt.date(2026, 12, 8)
    stocks, daily = [], {}
    rows = [("A", 100, 104.0, 1e9), ("B", 100, 102.9, 5e9), ("C", 100, 101.0, 9e9),
            ("D", 100, 110.0, 2e8), ("E", 100, 99.0, 3e9)]
    for code, p0, p1, tv in rows:
        stocks.append({"code": code, "name": code, "market": "KOSPI"})
        daily[code] = [
            {"t": _day_ts(day0, 9), "o": p0, "h": p0, "l": p0, "c": p0, "v": tv / p0},
            {"t": _day_ts(day0 + dt.timedelta(days=1), 9), "o": p1, "h": p1, "l": p1,
             "c": p1, "v": tv / p1},
        ]
    sel, meta = backtest.select_from_daily(stocks, daily, d1, "up3")
    assert [x["code"] for x in sel] == ["D", "A"], [x["code"] for x in sel]
    assert sel[0]["chg"] == 10.0 and round(sel[1]["chg"], 2) == 4.0
    sel2, meta2 = backtest.select_from_daily(stocks, daily, d1, "top100")
    assert [x["code"] for x in sel2] == ["C", "B", "E", "A", "D"], [x["code"] for x in sel2]
    sel3, _ = backtest.select_from_daily(stocks, daily, d1, "up3", limit=1)
    assert [x["code"] for x in sel3] == ["D"]
    assert meta["selected"] == 2 and meta2["priced"] == 5
    # 그날 봉이 없는 종목은 건너뛴다
    sel4, meta4 = backtest.select_from_daily(
        stocks + [{"code": "Z", "name": "Z", "market": "KOSPI"}], daily, d1, "up3")
    assert meta4["skipped"] == 1
    print("  ✓ +3% / 거래대금 상위 종목 고르기")


def test_select_up3_top100():
    """+3% 이상만 남긴 뒤 당일 거래대금 내림차순 100개 상한 (up3_top100)."""
    d0, d1 = dt.date(2026, 12, 8), "2026-12-09"
    stocks, daily = [], {}

    def add(code, p0, p1, tv):
        stocks.append({"code": code, "name": code, "market": "KOSPI"})
        daily[code] = [
            {"t": _day_ts(d0, 9), "o": p0, "h": p0, "l": p0, "c": p0, "v": 1.0},
            {"t": _day_ts(d0 + dt.timedelta(days=1), 9), "o": p1, "h": p1, "l": p1,
             "c": p1, "v": tv / p1},
        ]

    for i in range(130):                      # +5% 130종목, 거래대금은 i가 클수록 작다
        add(f"{i:06d}", 10000.0, 10500.0, (130 - i) * 1e9)
    add("900001", 10000.0, 13000.0, 2e15)    # +30% 인데…
    add("900002", 10000.0, 10300.00, 1e15)   # 정확히 +3.0% → 포함
    add("900003", 10000.0, 10299.00, 3e15)   # +2.99% + 거래대금 1위 → 제외

    sel, meta = backtest.select_from_daily(stocks, daily, d1, "up3_top100")
    codes = [x["code"] for x in sel]
    assert len(sel) == 100, len(sel)                        # 100개 상한
    assert meta["selected"] == 100 and meta["top_n"] == 100
    assert meta["up3_count"] == 132, meta["up3_count"]       # 130 + 900001 + 900002
    assert "900003" not in codes                            # +3% 미만은 거래대금 1위라도 빠뜀
    assert "900002" in codes                                # 경계값 +3.0% 는 포함
    assert codes[0] == "900001" and codes[1] == "900002"     # 거래대금 내림차순
    tvs = [x["tv"] for x in sel]
    assert tvs == sorted(tvs, reverse=True), "거래대금 내림차순이 아니다"
    assert codes[-1] == f"{97:06d}"                         # 상위 100 = 900001·900002 + i=0..97

    sel_l, meta_l = backtest.select_from_daily(stocks, daily, d1, "up3_top100", limit=3)
    assert len(sel_l) == 3 and meta_l["limited"] == 3
    assert [x["code"] for x in sel_l] == codes[:3]           # 자를 때도 순서 유지
    print("  ✓ +3% 중 거래대금 상위 100 (필터·정렬·100개 상한)")


def test_parse_up3_value():
    """네이버 랭킹 파싱이 당일 거래대금(tradingValue)을 같이 담는가."""
    def item(code, rate, tv):
        return {"itemCode": code, "itemName": code, "marketType": "KOSPI",
                "stockEndType": "stock",
                "krx": {"changeRate": rate, "currentPrice": "1000",
                        "tradingValue": tv, "tradableStatus": "tradable"}}
    items = [item("000001", "4.2", "123456789"), item("000002", "9.9", "987000000000"),
             item("000003", "2.99", "500000000000"),            # +3% 미만
             item("000004", "-1.0", "100")]                     # 하락
    out = engine.parse_up3(items, 3.0)
    assert [x["code"] for x in out] == ["000002", "000001"], out
    assert out[1]["tv"] == 123456789 and out[0]["tv"] == 987000000000
    assert out[0]["chg"] == 9.9
    top = engine.top_by_value(out, 1)
    assert [x["code"] for x in top] == ["000002"]
    print("  ✓ 랭킹 파싱에 당일 거래대금 포함 · 거래대금 상위 추출")


def test_aggregate():
    def row(tfs_ret, hits):
        m = {}
        for lab in backtest.TF_ORDER:
            m[lab] = {"ok": True, "hit": lab in hits, "pairs": [], "today": False}
        return {"code": "x", "name": "x", "tfs_map": m,
                "return_pct": tfs_ret, "max_return_pct": tfs_ret * 2,
                "max_drawdown_pct": -abs(tfs_ret) / 2}
    rows = [row(10.0, {"120_60"}), row(-5.0, {"120_60"}), row(3.0, {"15_10"}),
            row(1.0, {"120_60", "15_10"})]
    agg = {a["tf"]: a for a in backtest.aggregate(rows)}
    a = agg["120_60"]
    assert a["caught"] == 3 and a["scanned"] == 4
    assert a["wins"] == 2 and a["win_rate"] == 66.7
    assert a["avg_ret"] == round((10 - 5 + 1) / 3, 2)      # 2.0
    assert a["avg_max"] == round((20 - 10 + 2) / 3, 2)
    assert agg["15_10"]["caught"] == 2
    assert agg["10_5"]["status"] == "ok" and agg["10_5"]["caught"] == 0
    print("  ✓ TF별 포착 수·승률·평균 수익률 집계")


def test_pages_for():
    assert backtest.pages_for("5", 0) >= 2
    assert backtest.pages_for("5", 14) >= backtest.pages_for("5", 0)
    for tic in ("5", "3", "1", "10", "15", "30", "60"):
        for gap in (0, 5, 14, 30):
            p = backtest.pages_for(tic, gap)
            assert 1 <= p <= 5, (tic, gap, p)
    assert backtest.pages_for("60", 0) == 1
    # 1분봉은 555↔1665(1,665봉)+당일 720봉 → 3페이지(2,700봉)가 필요하다
    assert backtest.pages_for("1", 0) == 3
    assert backtest.pages_for("3", 0) == 2
    print("  ✓ 분봉 페이지 수 계산 (1~5)")


def test_local_chart_shortcut():
    """서버가 자기 자신이면 /chart HTTP 왕복 없이 kiwoom 클라이언트를 바로 쓴다."""
    row = {"cntr_tm": "20261210090000", "open_pric": "+100", "high_pric": "+101",
           "low_pric": "+99", "cur_prc": "+100", "trde_qty": "1000"}
    seen = []
    old_env = dict(os.environ)
    try:
        os.environ["KIWOOM_RELAY_URL"] = "http://127.0.0.1:8099"
        os.environ["KIWOOM_RELAY_TOKEN"] = "t"
        engine._relay_cfg.clear()
        engine.set_local_chart(lambda body: seen.append(body) or [dict(row)])
        rows = engine._kc_chart("005930_AL", "60", 1)
        assert len(seen) == 1 and rows[0]["cntr_tm"] == row["cntr_tm"]
        assert seen[0]["payload"]["stk_cd"] == "005930_AL"
        # 외부 주소면 로컬 우회를 쓰지 않는다
        engine.set_local_chart(lambda body: (_ for _ in ()).throw(AssertionError("외부 주소인데 로컬 우회")))
    finally:
        engine.set_local_chart(None)
        os.environ.clear()
        os.environ.update(old_env)
        engine._relay_cfg.clear()
    print("  ✓ 자기 자신(/chart) 호출은 HTTP 없이 바로 처리")


def test_payload_shape():
    daily = daily_set()
    r = run_judge(synth_set(), daily, TARGET)
    payload = backtest._payload(TARGET.isoformat(), "up3", {"mode": "up3", "universe": 10},
                                [r], 0.0)
    assert payload["ok"] and payload["date"] == "2026-12-09"
    assert payload["cut"] == "15:30"
    assert len(payload["summary"]) == 9
    assert payload["overall"]["caught"] >= 0
    for s in payload["summary"]:
        assert set(("tf", "caught", "scanned", "win_rate", "avg_ret", "best")) <= set(s)
    print("  ✓ 결과 payload 모양(요약·TF표·종목)")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"백테스트 엔진 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
