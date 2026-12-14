"""⚡ 방안 C — 거래대금 200에서 '+3% 미만'을 먼저 채운 100슬롯 (2026-12-14) — 네트워크 없음.

왜: 후보를 200 → 100으로 **먼저 자르고** 그 안에서 '+3% 미만'을 다시 정렬했다. 그래서
100위 안에서 이미 +3% 넘게 올라 살 수 없는 종목이 10:00 평균 31.8 · 15:00 36.0개씩
슬롯을 차지해도 **101~200위의 눌린 종목은 후보에 영원히 들어오지 못했다**.

지금: `trader.cool_first()` 한 곳에서 '+3% 미만'(`engine.ULTRA_MAX_CHG`)을 거래대금 순으로
앞에 세우고, 그 뒤에 +3% 이상을 붙인다. `server.trader_candidates()` 가 200에서 그 순서로
100을 자르고, `_ws_pool()` 도 같은 함수를 쓴다(규칙이 갈리지 않는다).

검증 항목
 1) 기준은 한 곳 — `trader.CHG_MAX == engine.ULTRA_MAX_CHG` · 경계 2.99 / 3.0 / None
 2) 200위까지 본 뒤 자른다 — 101~200위 눌린 종목이 들어오고 상위권 +3% 이상은 빠진다
 3) '+3% 미만'이 100개보다 적은 날 — 남는 슬롯을 +3% 이상 거래대금 상위로 채운다
 4) `_ws_pool()` — 서버 후보와 **같은 100종목·같은 순서**
 5) `_ws_desired()` — 보유 종목은 그대로 최우선(풀 밖이어도) · 100칸 상한 유지
 6) `ka10032` 페이지 수 — 400행(4페이지)에서 200위권을 덮고, 모자라면 800행(8페이지)까지
 7) 필터가 많은 날(ETF 1/3)에도 일반주 200개를 꽉 채워 101~200위가 후보에 들어온다

실행:  python3 tests/test_c_plan_slots.py
"""

from __future__ import annotations

import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-cplan-"))
os.environ.setdefault("RADAR_AUTH", "off")     # 🔐 입장 잠금은 테스트에서 끔(test_auth.py 만 켬)

import engine  # noqa: E402
import kiwoom  # noqa: E402
import server  # noqa: E402
import trader  # noqa: E402
import ws_feed  # noqa: E402

trader.AUTOLOOP = False
trader.WS_AUTOSTART = False


# --------------------------------------------------------------- 도우미
def fresh():
    """자동매매 상태를 빈 임시 폴더에서 새로 읽는다(테스트끼리 섞이지 않게).

    2026-12-14 C1 이후 기본값은 **200슬롯 · 코스피+코스닥 100씩**이다. 이 파일은
    ‘방안 C(100슬롯 · 통합 거래대금 추순)’을 검증하므로 그 설정으로 고정해 둔다
    (200슬롯·시장 배분은 `test_ws_2groups.py` 가 본다).
    """
    os.environ["DATA_DIR"] = tempfile.mkdtemp(prefix="radar-cplan-")
    trader._candidates_fn = None
    trader._ws_feed_obj = None
    trader.reload()
    trader.update_settings({"pool_size": 100, "pool_mode": "top"})
    return os.environ["DATA_DIR"]


def universe(n=200, hot=0, base_tv=200e9):
    """거래대금 n종목 — 앞 `hot` 개는 +3% 이상(이미 올라 못 사는 종목), 나머지는 눌린 종목.

    응답은 실제 `ka10032` 처럼 **거래대금 내림차순**이고, 코드는 순위를 그대로 담는다
    (예: 1위 `000001` → 200위 `000200`).
    """
    rows = []
    for i in range(n):
        rows.append({"code": f"{i + 1:06d}", "name": f"종목{i + 1}", "market": "KOSPI",
                     "tv": float(base_tv - i * 1e8), "price": 10000.0,
                     "chg": 5.5 if i < hot else 1.0, "tradable": "", "flags": ""})
    return rows


def patch_universe(rows):
    """`server.trader_candidates()` 가 보는 유니버스를 갈아 끼운다."""
    old = server.get_universe
    server.get_universe = lambda force=False: {"stocks": rows, "cached": True}
    return old


def codes(rows):
    return [str(r["code"]) for r in rows]


# ------------------------------------------------- 1) '+3% 미만' 기준 한 곳
def test_threshold_single_source():
    assert trader.CHG_MAX == engine.ULTRA_MAX_CHG == 3.0, (trader.CHG_MAX, engine.ULTRA_MAX_CHG)
    assert trader.is_cool(2.99) is True
    assert trader.is_cool(3.0) is False                  # +3.00% 는 이미 오른 종목
    assert trader.is_cool(7.5) is False
    assert trader.is_cool(-4.2) is True
    assert trader.is_cool(None) is True                  # 등락률을 모르면 대상으로 둔다
    print("  ✓ 기준 한 곳 — trader.CHG_MAX == engine.ULTRA_MAX_CHG(3.0) · 경계 2.99/3.0/None")


# ------------------------------------- 2) 200위까지 본 뒤 '+3% 미만'을 먼저 자른다
def test_candidates_cool_first_beyond_rank_100():
    fresh()                                 # 이 파일은 100슬롯(방안 C) 기준
    rows = universe(200, hot=40)            # 1~40위 +3% 이상 · 41~200위 눌림
    old = patch_universe(rows)
    try:
        got = codes(server.trader_candidates())
    finally:
        server.get_universe = old
    assert len(got) == trader.candidates_n() == 100, len(got)
    # 41~140위(눌린 종목 거래대금 상위 100) — 101위 밖 종목이 실제로 들어온다
    assert got == [f"{i:06d}" for i in range(41, 141)], got[:5] + ["..."] + got[-3:]
    # 상위권이라도 +3% 이상이면 100슬롯이 다 차는 날엔 뺀다
    assert not (set(got) & {f"{i:06d}" for i in range(1, 41)})
    assert "000140" in got and "000141" not in got   # 100슬롯이 차면 그 아래는 대기
    print("  ✓ 200위까지 본다 — 41~140위 눌린 종목이 들어오고, +3% 이상 상위 40개는 빠진다")


# ------------------------------ 3) '+3% 미만'이 100개보다 적은 날 — 남는 슬롯은 +3% 이상
def test_candidates_fill_leftover_slots_with_hot():
    fresh()                                 # 이 파일은 100슬롯(방안 C) 기준
    rows = universe(200, hot=130)           # 1~130위 +3% 이상 · 131~200위 눌림 = 70개
    old = patch_universe(rows)
    try:
        got = codes(server.trader_candidates())
    finally:
        server.get_universe = old
    assert len(got) == 100, len(got)
    assert got[:70] == [f"{i:06d}" for i in range(131, 201)], got[:3]     # 눌린 종목 먼저(70칸)
    assert got[70:] == [f"{i:06d}" for i in range(1, 31)], got[68:72]     # 남은 30칸은 +3% 이상
    assert set(got) == {f"{i:06d}" for i in list(range(131, 201)) + list(range(1, 31))}
    print("  ✓ 눌린 종목이 70개뿐인 날 — 70칸 먼저 채우고 남은 30칸은 +3% 이상 거래대금 상위")


def test_candidates_cool_short_then_hot_sorted_by_tv():
    """+3% 미만이 아주 적어도(예: 5개) 순서는 '눌린 종목 → 거래대금' 그대로."""
    fresh()                                 # 이 파일은 100슬롯(방안 C) 기준
    rows = universe(200, hot=195)           # 1~195위 +3% 이상 · 196~200위 눌림 5개
    old = patch_universe(rows)
    try:
        got = codes(server.trader_candidates())
    finally:
        server.get_universe = old
    assert got[:5] == ["000196", "000197", "000198", "000199", "000200"], got[:6]
    assert got[5:] == [f"{i:06d}" for i in range(1, 96)], got[5:8]
    print("  ✓ 눌린 종목 5개뿐 — 그것부터, 나머지 95칸은 +3% 이상 거래대금 순")


# ---------------------------------------- 4) 실시간 풀도 서버 후보와 같은 100종목
def test_ws_pool_same_100_as_candidates():
    fresh()
    rows = universe(200, hot=40)
    old = patch_universe(rows)
    trader._candidates_fn = server.trader_candidates
    try:
        server_out = server.trader_candidates()
        pool = trader._ws_pool()
    finally:
        server.get_universe = old
        trader._candidates_fn = None
    assert codes(pool) == codes(server_out), (codes(pool)[:5], codes(server_out)[:5])
    assert trader.ws_status()["pool"] == 100
    assert trader.ws_status()["pool_cool"] == 100      # 100칸이 전부 '+3% 미만'
    print("  ✓ 실시간 구독 풀 = 서버 후보 100종목(같은 순서) · ws_status.pool_cool 100")


# --------------------------------------------- 5) 보유 종목 최우선은 그대로
class FakeFeed:
    """`loaded()` 만 있는 가짜 피드 — 프리로드가 끝난 종목을 정한다."""

    def __init__(self, ready):
        self.ready = set(ready)

    def loaded(self, code=None):
        return code in self.ready if code is not None else len(self.ready)


def test_ws_desired_keeps_positions_first():
    fresh()
    rows = universe(130, hot=30)             # 풀은 이 중 앞 100 (눌린 31~130위)
    trader._candidates_fn = lambda: rows
    held = ["000001", "000050", "000300"]    # 1위(+3% 이상) · 풀 안 · **풀 밖**
    trader._ws_feed_obj = FakeFeed([r["code"] for r in rows] + ["000300"])
    st = trader._state()
    old_pos = list(st.get("positions") or [])
    st["positions"] = [{"code": c, "name": c, "qty": 1, "entry": 10000.0,
                        "budget": 10000, "market": "KOSPI"} for c in held]
    try:
        pool = trader._ws_pool()
        desired = trader._ws_desired(pool)
    finally:
        st["positions"] = old_pos
        trader._candidates_fn = None
        trader._ws_feed_obj = None
    assert desired[:3] == held, desired[:5]                  # 보유가 먼저 — 풀 밖 종목도 들어온다
    # 2026-12-14 C1 — 세션 한도가 200(그룹 2×100)이라 상한도 200. 보유 3 + 풀 100(중복 1) = 102
    assert len(desired) == 102, len(desired)
    assert len(desired) <= ws_feed.MAX_CODES == 200
    assert desired[3:6] == ["000031", "000032", "000033"], desired[3:6]   # 그다음 풀 순서
    assert len(set(desired)) == len(desired)                 # 중복 없음
    print("  ✓ 보유 종목 3개가 먼저(풀 밖 포함) · 나머지를 풀로 채워 100칸 · 중복 없음")


# ------------------------------------- 6) ka10032 페이지 수 — 200위권을 덮는다
class Pager(kiwoom.Client):
    """`ka10032` 한 페이지 100행을 이어 주는 가짜 클라이언트."""

    def __init__(self):
        super().__init__("k", "s")
        self.calls = 0

    def token(self, force=False):
        return "fake-token"

    def call(self, path, api_id, payload, cont_yn="N", next_key="", retry_auth=True,
             retry_gateway=False):
        i = self.calls
        self.calls += 1
        rows = [{"stk_cd": f"{i * 100 + j + 1:06d}", "stk_nm": f"종목{i * 100 + j + 1}",
                 "now_rank": str(i * 100 + j + 1), "cur_prc": "10000", "flu_rt": "1.20",
                 "now_trde_qty": "1000", "trde_prica": str(900000 - (i * 100 + j))}
                for j in range(100)]
        return {kiwoom.TRADING_VALUE_LIST_KEY: rows}, {"cont-yn": "Y", "next-key": f"k{i + 1}"}


def test_ka10032_pages_cover_rank_200():
    c = Pager()
    top400 = c.top_trading_value(limit=server.VALUE_LIMIT)      # 400행 = 4페이지
    assert c.calls == 4, c.calls                                # 100행 × 4페이지
    assert len(top400) == 400 and top400[0]["rank"] == 1.0
    assert top400[-1]["rank"] == 400.0
    c2 = Pager()
    top800 = c2.top_trading_value(limit=server.VALUE_LIMIT * 2)  # 모자라면 800행 = 8페이지
    assert c2.calls == 8 and len(top800) == 800, (c2.calls, len(top800))
    # 필터를 한 번도 안 걸러도 4페이지(400행)면 200위권을 덮는다 = 거래대금 1~200위 전부 확보
    assert len({r["code"] for r in top400}) == 400
    print("  ✓ ka10032 — 기본 4페이지(400행)로 200위권을 덮고, 걸러서 모자라면 8페이지(800행)")


# ------------------------- 7) 필터가 많은 날에도 200개가 차서 101~200위가 후보가 된다
def _raw_rows(n=400, special_every=3, hot_pure=110):
    """ka10032 응답 흉내 — ETF(1/3)를 섞어 걸러 내고도 200개가 차는지 본다.

    일반주 앞 `hot_pure` 개는 +3% 이상(이미 올라 못 사는 종목), 나머지는 눌린 종목.
    """
    rows, smap = [], {}
    pure = 0
    for i in range(n):
        if i % special_every == 0:
            code, name, chg = f"{900000 + i:06d}", "KODEX 200", 5.0
        else:
            pure += 1
            code, name = f"{pure:06d}", f"일반주{pure}"
            chg = 5.0 if pure <= hot_pure else 1.0
        rows.append({"code": code, "name": name, "tv": float((n - i) * 1_000_000),
                     "price": 5000.0, "chg": chg})
        smap[code] = {"name": name, "market": "KOSPI"}
    return rows, smap


def test_universe_fills_200_and_deep_ranks_get_in():
    fresh()
    rows, smap = _raw_rows()
    old = (server.kiwoom_value_map, server.stock_map, server.stock_map_full)
    server.kiwoom_value_map = lambda force=False, limit=server.VALUE_LIMIT: rows[:int(limit)]
    server.stock_map = lambda force=False: smap
    server.stock_map_full = lambda: True
    try:
        try:
            os.remove(server.UNIV_PATH)
        except OSError:
            pass
        u = server.get_universe(force=True)
        stocks = u["stocks"]
        assert len(stocks) == server.UNIVERSE_N == 200, len(stocks)
        raw_rank = {r["code"]: i + 1 for i, r in enumerate(rows)}
        assert raw_rank[stocks[-1]["code"]] > 250, raw_rank[stocks[-1]["code"]]
        got = codes(server.trader_candidates())          # 같은 유니버스의 캐시를 그대로 본다
    finally:
        server.kiwoom_value_map, server.stock_map, server.stock_map_full = old
    assert len(got) == 100, len(got)
    # 일반주 1~110위는 +3% 이상 → 111~200위(눌린 90개)가 먼저, 남은 10칸은 +3% 이상 상위
    assert got[:90] == [s["code"] for s in stocks[110:200]], got[:3]
    assert stocks[199]["code"] in got, "200위(눌린 종목 90번째)가 후보에 없다"
    assert raw_rank[stocks[199]["code"]] > 250, raw_rank[stocks[199]["code"]]
    assert got[90:] == [s["code"] for s in stocks[:10]], got[88:93]
    print("  ✓ ETF 1/3을 걸러도 일반주 200개 · 원 순위 250위 밖 눌린 종목이 후보에 든다")


def main():
    test_threshold_single_source()
    test_candidates_cool_first_beyond_rank_100()
    test_candidates_fill_leftover_slots_with_hot()
    test_candidates_cool_short_then_hot_sorted_by_tv()
    test_ws_pool_same_100_as_candidates()
    test_ws_desired_keeps_positions_first()
    test_ka10032_pages_cover_rank_200()
    test_universe_fills_200_and_deep_ranks_get_in()
    print("\n✅ 방안 C 검증 8개 통과")


if __name__ == "__main__":
    main()
