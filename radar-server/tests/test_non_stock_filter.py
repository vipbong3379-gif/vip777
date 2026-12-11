"""🚫 비주식 상품(ETF·ETN·선물·인버스·레버리지·스팩) 걸러내기 — 네트워크 없음.

2026-12-11 실서버 `/api/universe?mode=top200` 200종목 중 **40종목**이
`KODEX 200선물인버스2X`·`KODEX 레버리지`·`TIGER 미국S&P500` 같은 ETF 로 채워져 있었고,
그 목록을 그대로 쓰는 🤖 자동매매 100종목 풀에도 같이 들어갔다.

검증 항목
 1) 이름 판정 — 실서버에 실제로 섞여 있던 ETF·ETN·스팩은 걸러지고 일반 기업명은 통과
 2) 📡 거래대금 200 — ETF 를 빼고도 **일반주 200개를 꽉 채운다**(160개로 줄지 않는다)
 3) 첫 400개에서 200개를 못 채우면 더 넓게(800) 다시 받아 채운다
 4) 옛 캐시에 ETF 가 섞여 있으면 그 캐시를 쓰지 않고 다시 받는다
 5) 🔥 +3% 목록에서도 ETF·ETN 이 빠진다
 6) 🤖 자동매매 후보·실시간 구독 풀에 비주식이 절대 들어오지 않는다
 7) 📉 백테스트 일봉 타깃(market_universe)에서도 ETF 가 빠진다

실행:  python3 tests/test_non_stock_filter.py
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-pure-"))

import backtest  # noqa: E402
import kiwoom  # noqa: E402
os.environ.setdefault("RADAR_AUTH", "off")   # 🔐 입장 잠금은 테스트에서 끔(test_auth.py 만 켬)

import server  # noqa: E402
import trader  # noqa: E402

ETF_NAMES = [
    "KODEX 200선물인버스2X", "KODEX 레버리지", "KODEX 인버스", "KODEX 200",
    "TIGER 미국S&P500", "TIGER 200", "TIGER 배당커버드콜액티브",
    "KODEX CD금리액티브(합성)", "KODEX 코스닥150선물인버스",
    "RISE 200", "KBSTAR 200", "HANARO 200", "ACE 200", "SOL AI반도체소부장",
    "PLUS 200", "KOSEF 200", "ARIRANG 200", "TIMEFOLIO 코리아액티브", "1Q 200",
    "삼성스팩10호", "삼성 인버스 2X 코스닥150 선물 ETN",
    "미래에셋 인버스 2X 코스피200 선물 ETN B", "KODEX 미국S&P500",
]

STOCK_NAMES = [
    "삼성전자", "SK하이닉스", "에코프로비엠", "에이스테크", "에스에프에이",
    "삼성전자우", "KB금융", "우리금융지주", "한화에어로스페이스", "대신증권",
    "솔브레인", "키움증권", "리노공업", "삼성SDI", "현대모비스", "알테오젠",
    "동남합성", "신한글로벌액티브리츠", "HK이노엔", "IBK기업은행",
]


# ------------------------------------------------------------------ 1) 이름 판정
def test_is_non_stock_name():
    for name in ETF_NAMES:
        assert kiwoom.is_non_stock_name(name), name
    for name in STOCK_NAMES:
        assert not kiwoom.is_non_stock_name(name), name
    # ACE 단독 부분 일치로 `에이스테크` 가 걸리면 안 된다(브랜드는 첫머리+공백/숫자만)
    assert not kiwoom.is_non_stock_name("에이스테크")
    assert not kiwoom.is_non_stock_name("ACE테크")
    assert kiwoom.is_non_stock_name("ACE 200")
    assert kiwoom.is_non_stock_name("ace 200")        # 대소문자 무시
    # `합성`은 ETF 이름에서만 괄호와 함께 쓴다 — 동남합성(기업)은 통과해야 한다
    assert not kiwoom.is_non_stock_name("동남합성")
    assert kiwoom.is_non_stock_name("KODEX CD금리액티브(합성)")
    # 리츠(REITs)는 상장 주식 — 이름에 `액티브`가 붙어도 통과(ETF 는 브랜드로 걸린다)
    assert not kiwoom.is_non_stock_name("신한글로벌액티브리츠")
    assert not kiwoom.is_non_stock_name("")
    assert not kiwoom.is_non_stock_name(None)
    print(f"  ✓ 이름 판정 — ETF·ETN·스팩 {len(ETF_NAMES)}개 걸러짐 · 일반주 {len(STOCK_NAMES)}개 통과")


# ------------------------------------------------------- 2·3) 거래대금 200 채우기
class Raw:
    """ka10032 거래대금상위 흉내 — [ETF, 일반주, 일반주, 일반주, 일반주, ETF …] 섞인 목록."""

    def __init__(self, n=400, etf_every=5, first_n=None):
        pool = STOCK_NAMES[:16]              # 무난한 일반주 이름으로 만든다
        rows, etf_i, stk_i = [], 0, 0
        for i in range(n):
            if i % etf_every == 0 and etf_i < max(1, n // etf_every):
                code = f"9{etf_i:05d}"                      # ETF·ETN (코드도 따로)
                name = ETF_NAMES[etf_i % len(ETF_NAMES)]
                etf_i += 1
            else:
                code = f"{100000 + stk_i:06d}"
                name = pool[stk_i % len(pool)] + str(stk_i)
                stk_i += 1
            rows.append({"code": code, "name": name, "chg": 1.0, "price": 5000.0,
                         "tv": float((n - i) * 1_000_000)})
        self.rows, self.first_n, self.etf_count = rows, first_n, etf_i

    def __call__(self, force=False, limit=400):
        n = self.first_n or limit
        return self.rows[:n]


def patch_universe(raw_fn, smap_all=True, rows=None):
    """서버의 유니버스 재료(종목정보·거래대금)를 가짜로 바꾼다."""
    rows = rows if rows is not None else raw_fn.rows
    smap = {r["code"]: {"name": r["name"], "market": "KOSPI"} for r in rows}
    old = (server.kiwoom_value_map, server.stock_map, server.stock_map_full)
    server.kiwoom_value_map = raw_fn
    server.stock_map = lambda force=False: smap
    server.stock_map_full = lambda: smap_all
    return old


def restore(old):
    server.kiwoom_value_map, server.stock_map, server.stock_map_full = old


def test_top200_fills_200_pure_stocks():
    try:
        os.remove(server.UNIV_PATH)
    except OSError:
        pass
    raw = Raw(n=400, etf_every=5)                  # 80 ETF + 320 일반주
    old = patch_universe(raw)
    try:
        u = server.get_universe(force=True)
    finally:
        restore(old)
    stocks = u["stocks"]
    assert len(stocks) == server.UNIVERSE_N == 200, len(stocks)
    bad = [s for s in stocks if kiwoom.is_non_stock_name(s["name"])]
    assert not bad, bad
    assert u["dropped"] == raw.etf_count, u["dropped"]   # 400 중 ETF 80개가 빠졌다
    tvs = [s["tv"] for s in stocks]
    assert tvs == sorted(tvs, reverse=True)         # 거래대금 순서 유지
    print("  ✓ 거래대금 200 — ETF 80개를 빼고도 일반주 200개를 꽉 채운다")


def test_top200_widens_fetch_when_short():
    try:
        os.remove(server.UNIV_PATH)
    except OSError:
        pass
    calls = []
    base = Raw(n=800, etf_every=5)

    def raw_fn(force=False, limit=400):
        calls.append((bool(force), int(limit)))
        return base.rows[:200] if len(calls) == 1 else base.rows[:int(limit)]

    old = patch_universe(raw_fn, rows=base.rows)
    old_limit = server.VALUE_LIMIT
    server.VALUE_LIMIT = 200                       # 첫 요청 200개에는 ETF 가 40개 섞임
    try:
        u = server.get_universe(force=True)
    finally:
        restore(old)
        server.VALUE_LIMIT = old_limit
    assert len(calls) == 2, calls                  # 200개로 모자라 한 번 더 받았다
    assert calls[1][0] is True and calls[1][1] == 400, calls
    assert len(u["stocks"]) == 200
    assert not [s for s in u["stocks"] if kiwoom.is_non_stock_name(s["name"])]
    print("  ✓ 첫 목록이 모자라면 두 배(400)로 넓게 다시 받아 200개를 채운다")


def test_etf_laden_cache_is_refetched():
    raw = Raw(n=400, etf_every=5)
    old = patch_universe(raw)
    try:
        payload = {"ts": time.time(), "stocks": [
            {"code": "114800", "name": "KODEX 인버스", "market": "KOSPI", "tv": 1.0},
            {"code": "005930", "name": "삼성전자", "market": "KOSPI", "tv": 2.0},
        ]}
        with open(server.UNIV_PATH, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False)
        u = server.get_universe()                 # 캐시가 신선해도 비주식이 섞였으면 다시 받는다
    finally:
        restore(old)
    assert not u.get("cached"), u
    assert len(u["stocks"]) == 200
    assert not [s for s in u["stocks"] if kiwoom.is_non_stock_name(s["name"])]
    print("  ✓ 옛 캐시에 ETF 가 섞여 있으면 그 캐시를 버리고 새로 받는다")


# --------------------------------------------------------------- 5) +3% 목록
def test_up3_drops_non_stock():
    raw = Raw(n=20, etf_every=2)
    old = patch_universe(raw)
    rows = [{"code": r["code"], "name": r["name"], "chg": 5.0, "price": r["price"],
             "tv_est": int(r["tv"])} for r in raw.rows]
    try:
        out = server._kiwoom_up3_stocks(rows)
    finally:
        restore(old)
    assert out and not [s for s in out if kiwoom.is_non_stock_name(s["name"])], out
    assert len(out) == len([r for r in rows if not kiwoom.is_non_stock_name(r["name"])])
    print("  ✓ +3% 목록에서도 ETF·ETN 이 빠진다")


# ------------------------------------------------------------- 6) 자동매매 풀
def test_trader_pool_blocks_non_stock():
    old = trader._candidates_fn
    try:
        trader._candidates_fn = lambda: [
            {"code": "069500", "name": "KODEX 200", "market": "KOSPI",
             "chg": 1.0, "tv": 1e12, "price": 30000},
            {"code": "005930", "name": "삼성전자", "market": "KOSPI",
             "chg": 1.5, "tv": 9e11, "price": 70000},
            {"code": "252670", "name": "KODEX 200선물인버스2X", "market": "KOSPI",
             "chg": -1.0, "tv": 5e11, "price": 2000},
            {"code": "247540", "name": "에코프로비엠", "market": "KOSDAQ",
             "chg": 2.0, "tv": 4e11, "price": 200000},
        ]
        codes = [c["code"] for c in trader._candidates()]
        assert codes == ["005930", "247540"], codes       # ETF 는 후보에서 빠진다
        pushed = trader._ws_pool()                        # 실시간 구독 풀도 같은 후보를 쓴다
        assert [c["code"] for c in pushed] == ["005930", "247540"], pushed
    finally:
        trader._candidates_fn = old
    print("  ✓ 🤖 자동매매 후보·실시간 구독 풀에 ETF 가 들어오지 않는다")


# ------------------------------------------------------------- 7) 백테스트 타깃
class FakeResp:
    def __init__(self, stocks):
        self.status_code = 200
        self._stocks = stocks

    def json(self):
        return {"stocks": self._stocks}


class FakeSession:
    """네이버 시가총액 목록 흉내 — 코스피·코스닥 두 번 부른다."""

    def __init__(self):
        self.pages = 0

    def get(self, url, params=None, timeout=None):
        self.pages += 1
        if params.get("page") != 1:
            return FakeResp([])
        if "KOSDAQ" in url:
            return FakeResp([{"itemCode": "247540", "stockName": "에코프로비엠",
                              "stockEndType": "stock", "accumulatedTradingValue": 100},
                             {"itemCode": "900110", "stockName": "TIGER 200",
                              "stockEndType": "etf", "accumulatedTradingValue": 90}])
        return FakeResp([{"itemCode": "005930", "stockName": "삼성전자",
                          "stockEndType": "stock", "accumulatedTradingValue": 200},
                         {"itemCode": "069500", "stockName": "KODEX 200",
                          "stockEndType": "etf", "accumulatedTradingValue": 190},
                         {"itemCode": "252670", "stockName": "KODEX 200선물인버스2X",
                          "stockEndType": "etf", "accumulatedTradingValue": 180},
                         {"itemCode": "0126Z0", "stockName": "삼성 인버스 2X 코스피200 선물 ETN B",
                          "stockEndType": "stock", "accumulatedTradingValue": 170}])


def test_backtest_universe_drops_non_stock():
    p = os.path.join(backtest.data_dir(), "universe_full.json")
    try:
        os.remove(p)
    except OSError:
        pass
    old = backtest._session
    backtest._session = lambda: FakeSession()
    try:
        stocks = backtest.market_universe(force=True)
    finally:
        backtest._session = old
        try:
            os.remove(p)
        except OSError:
            pass
    names = [s["name"] for s in stocks]
    assert names == ["삼성전자", "에코프로비엠"], names      # ETF·ETN 은 이름으로 걸러진다
    print("  ✓ 백테스트 일봉 타깃에서도 ETF·ETN 이 빠진다")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"비주식 상품 필터 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
