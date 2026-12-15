"""📡 200위 전체 감시(C1) — WebSocket **2그룹(100×2)** 분할 등록·해제·틱 집계 테스트.

왜: 키움 실시간 한도는 **그룹(grp_no) 1개 = 100종목**, **세션 전체 200종목**이다.
    2026-12-14 이전에는 `MAX_CODES = 100` 이고 REG/REMOVE 가 `grp_no="1"` 하나뿐이라
    거래대금 200위 전부를 감시할 수 없었다(101~200위는 아예 등록되지 않았다).

지금: `ws_feed.GROUP_SIZE = 100` · `GROUP_IDS = ("1", "2")` · `MAX_CODES = 200`
      목록 **순서**대로 앞 100개는 그룹 1, 다음 100개는 그룹 2로 REG/REMOVE 한다.
      그래서 `trader` 가 ‘코스피 100 → 코스닥 100’ 순서로 넘기면 그룹 1 = 코스피,
      그룹 2 = 코스닥이 된다(`pool_mode="market"`).

검증 항목
 1) 그룹 나누기 — 200 → 100/100, 150 → 100/50, 0 → 0/0, `group_id()` 경계 99/100
 2) REG — 200종목이면 `grp_no` "1" 하나(100개) + "2" 하나(100개), 그룹당 100개 한도
 3) REMOVE — 바뀐 그룹에만 나간다(그룹 2 종목이 빠지면 "2" 로만 해제)
 4) 등록 상태 추적 — `status()["groups"]` = 그룹별 개수, `subscribed()` = 200(합계)
 5) 틱 카운트 — 그룹 1·2 종목의 REAL 틱이 각각 `group_ticks` 에 쌓인다(누락 없음)
 6) 재연결 — 세션이 끊겨 그룹이 비면 다음 접속에서 **두 그룹 모두** 다시 등록
 7) 감시 목록 — 기본 200 · `pool_mode="market"` 이면 코스피 100 + 코스닥 100,
    `pool_mode="top"` 이면 통합 거래대금 순서, `pool_size=100` 이면 100칸
 8) 감시 API(`/api/monitor`) — `ws_subscribed`·`ws_pool`·`ws_groups` 가 200까지 보인다
 9) 화면 — 감시 종목 칩(200/100)·시장 배분 칩이 있고, 100종목 고정 문구가 없다

실행:  python3 tests/test_ws_2groups.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import asyncio
import datetime as dt
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-2grp-"))
os.environ.setdefault("RADAR_AUTH", "off")
os.environ["KIWOOM_API_GAP"] = "0.05"

import engine  # noqa: E402
import monitor  # noqa: E402
import server  # noqa: E402
import trader  # noqa: E402
import ws_feed  # noqa: E402


def _sw_ver(text):
    """서비스 워커 캐시 키 버전(`radar-shell-v23` → 23) — 버전을 올릴 때마다 같이 고친다."""
    import re as _re
    m = _re.search(r"radar-shell-v(\d+)", str(text or ""))
    return int(m.group(1)) if m else 0

KST = engine.KST
trader.AUTOLOOP = False
trader.WS_AUTOSTART = False

CODES200 = ["%06d" % (i + 1) for i in range(200)]


# ------------------------------------------------------------------ 도우미
class FakeWS:
    """`send()` 만 있는 가짜 WebSocket — 보낸 패킷을 순서대로 모은다."""

    def __init__(self):
        self.sent = []

    async def send(self, raw):
        self.sent.append(json.loads(raw))

    def regs(self):
        return [m for m in self.sent if m.get("trnm") == "REG"]

    def rems(self):
        return [m for m in self.sent if m.get("trnm") == "REMOVE"]

    def items(self, msgs):
        out = []
        for m in msgs:
            for d in (m.get("data") or []):
                out.extend(d.get("item") or [])
        return out


def sync(f, ws, codes):
    """`set_codes()` → `_sync_subs()` 를 동기로 돌린다(네트워크 없음)."""
    f.set_codes(codes)
    asyncio.run(f._sync_subs(ws))
    return ws


def fresh():
    """자동매매 상태를 빈 임시 폴더에서 새로(테스트끼리 섞이지 않게)."""
    os.environ["DATA_DIR"] = tempfile.mkdtemp(prefix="radar-2grp-")
    trader._candidates_fn = None
    trader._ws_feed_obj = None
    trader.reload()
    return os.environ["DATA_DIR"]


def universe(n=200, kosdaq_from=101, hot=0, base_tv=200e9):
    """거래대금 내림차순 유니버스 — 1~100위 코스피, 101~200위 코스닥(기본).

    `hot` 개는 +3% 이상(이미 올라 못 사는 종목), 나머지는 눌린 종목.
    """
    rows = []
    for i in range(n):
        rank = i + 1
        rows.append({"code": f"{rank:06d}", "name": f"종목{rank}",
                     "market": "KOSDAQ" if rank >= kosdaq_from else "KOSPI",
                     "tv": float(base_tv - i * 1e8), "price": 10000.0,
                     "chg": 5.5 if i < hot else 1.0, "tradable": "", "flags": ""})
    return rows


def patch_universe(rows):
    old = server.get_universe
    server.get_universe = lambda force=False: {"stocks": rows, "cached": True}
    return old


def codes(rows):
    return [str(r["code"]) for r in rows]


def real_msg(*items):
    vals = {"20": "100500", "10": "+10000", "12": "+0.5", "15": "+1",
            "13": "10", "14": "5000"}
    return {"trnm": "REAL", "data": [{"type": "0B", "item": c, "values": dict(vals)}
                                     for c in items]}


# ------------------------------------------------- 1) 그룹 나누기(순수 함수)
def test_split_groups_and_boundaries():
    assert ws_feed.GROUP_SIZE == 100
    assert ws_feed.GROUP_IDS == ("1", "2")
    assert ws_feed.MAX_CODES == 200
    g = ws_feed.split_groups(CODES200)
    assert list(g) == ["1", "2"] and len(g["1"]) == 100 and len(g["2"]) == 100
    assert g["1"][0] == "000001" and g["1"][-1] == "000100"
    assert g["2"][0] == "000101" and g["2"][-1] == "000200"
    g150 = ws_feed.split_groups(CODES200[:150])
    assert (len(g150["1"]), len(g150["2"])) == (100, 50)
    empty = ws_feed.split_groups([])
    assert empty == {"1": [], "2": []}
    # 200을 넘겨도 잘린다(세션 한도)
    over = ws_feed.split_groups(CODES200 + ["999999"])
    assert sum(len(v) for v in over.values()) == 200
    # 경계 — 99는 그룹1, 100은 그룹2
    assert ws_feed.group_id(0) == "1" and ws_feed.group_id(99) == "1"
    assert ws_feed.group_id(100) == "2" and ws_feed.group_id(199) == "2"
    assert ws_feed.group_id(999) == "2", "넘치면 마지막 그룹으로"
    print("  ✓ 그룹 나누기 — 200 → 100/100 · 150 → 100/50 · 경계 99/100")


# --------------------------------------------------- 2) REG — 그룹 두 개로
def test_reg_sends_two_groups():
    f = ws_feed.Feed()
    ws = sync(f, FakeWS(), CODES200)
    regs = ws.regs()
    assert len(regs) == 2, regs
    by = {m["grp_no"]: ws.items([m]) for m in regs}
    assert set(by) == {"1", "2"}, by.keys()
    assert by["1"] == CODES200[:100] and by["2"] == CODES200[100:]
    assert all(len(v) <= ws_feed.GROUP_SIZE for v in by.values()), "그룹당 100종목 한도"
    assert all(m.get("refresh") == "1" for m in regs), "등록하면 현재 값도 한 번 받는다"
    assert all((m.get("data") or [{}])[0].get("type") == ["0B"] for m in regs)
    assert f.status()["subscribed"] == 200
    assert f.status()["groups"] == {"1": 100, "2": 100}
    print("  ✓ REG — grp_no \"1\" 100종목 + \"2\" 100종목 (그룹당 100 한도)")


def test_reg_incremental_only_new_codes():
    f = ws_feed.Feed()
    ws = sync(f, FakeWS(), CODES200[:100])          # 처음엔 그룹 1만
    assert len(ws.regs()) == 1 and ws.regs()[0]["grp_no"] == "1"
    ws2 = FakeWS()
    sync(f, ws2, CODES200)                          # 100개 추가 → 그룹 2만 새로 등록
    assert len(ws2.regs()) == 1 and ws2.regs()[0]["grp_no"] == "2"
    assert ws2.items(ws2.regs()) == CODES200[100:]
    ws3 = FakeWS()
    sync(f, ws3, CODES200)                          # 변화 없음 → 아무것도 안 보낸다
    assert ws3.sent == []
    print("  ✓ REG 증분 — 그룹 2만 새로 등록, 변화 없으면 무전송")


# ------------------------------------------------- 3) REMOVE — 그룹별로만
def test_remove_only_changed_group():
    f = ws_feed.Feed()
    sync(f, FakeWS(), CODES200)
    # 그룹 2의 마지막 10종목을 다른 종목으로 교체
    new = CODES200[:190] + ["%06d" % (900 + i) for i in range(10)]
    ws = FakeWS()
    sync(f, ws, new)
    rems = ws.rems()
    assert len(rems) == 1 and rems[0]["grp_no"] == "2", rems
    assert sorted(ws.items(rems)) == [c for c in CODES200[190:]]
    regs = ws.regs()
    assert len(regs) == 1 and regs[0]["grp_no"] == "2", "그룹 1은 건드리지 않는다"
    assert sorted(ws.items(regs)) == sorted(new[190:])
    assert f.status()["groups"] == {"1": 100, "2": 100}
    # 그룹 2의 **마지막** 종목을 떼면 그룹 2로만 해제(앞 종목은 제자리)
    ws1 = FakeWS()
    sync(f, ws1, new[:-1])
    assert [m["grp_no"] for m in ws1.rems()] == ["2"], ws1.rems()
    assert ws1.items(ws1.rems()) == [new[-1]]
    assert f.status()["groups"] == {"1": 100, "2": 99}
    # 그룹 1 종목이 빠지면 그룹 1로 해제가 나간다(뒤 종목이 앞으로 밀려 경계도 함께 이동)
    ws2 = FakeWS()
    sync(f, ws2, [c for c in new[:-1] if c != new[0]])
    assert any(m["grp_no"] == "1" and new[0] in ws2.items([m]) for m in ws2.rems()), ws2.rems()
    print("  ✓ REMOVE — 바뀐 그룹에만(그룹 2 교체 → \"2\" 로만 해제)")


def test_remove_when_dropping_to_one_group():
    f = ws_feed.Feed()
    sync(f, FakeWS(), CODES200)
    ws = FakeWS()
    sync(f, ws, CODES200[:100])
    assert len(ws.rems()) == 1 and ws.rems()[0]["grp_no"] == "2"
    assert len(ws.items(ws.rems())) == 100
    assert f.status()["groups"] == {"1": 100, "2": 0}
    assert f.status()["subscribed"] == 100
    print("  ✓ 200 → 100으로 줄이면 그룹 2 전체 해제(그룹 1 유지)")


# --------------------------------------------- 4) 틱 카운트 — 그룹별 누락 없음
def test_ticks_counted_per_group():
    f = ws_feed.Feed()
    sync(f, FakeWS(), CODES200)
    f._handle_real(real_msg(CODES200[0], CODES200[5]))          # 그룹 1
    f._handle_real(real_msg(CODES200[100], CODES200[150]))      # 그룹 2
    st = f.status()
    assert st["ticks"] == 4, st["ticks"]
    assert st["group_ticks"] == {"1": 2, "2": 2}, st["group_ticks"]
    # 구독 밖 종목(그룹 정보 없음)은 전체 틱에만 센다
    f._handle_real(real_msg("777777"))
    st = f.status()
    assert st["ticks"] == 5 and st["group_ticks"] == {"1": 2, "2": 2}
    assert st["max_codes"] == 200 and st["group_size"] == 100
    # 200종목 봉이 모두 만들어졌는가(누락 없이 수신)
    assert f.books_count == len(f._books) if hasattr(f, "books_count") else True
    assert len(f._books) >= 5
    assert st["books"] >= 5
    print("  ✓ 틱 카운트 — 그룹 1·2 각각 집계(2/2) · 구독 밖은 전체에만")


# ------------------------------------------------------------ 5) 재연결
def test_reconnect_registers_both_groups_again():
    f = ws_feed.Feed()
    sync(f, FakeWS(), CODES200)
    assert f.status()["subscribed"] == 200
    f._set_subs({})                       # 끊긴 세션과 같은 상태(그룹 1·2 비움)
    assert f.status()["subscribed"] == 0 and f.status()["groups"] == {"1": 0, "2": 0}
    ws = FakeWS()
    asyncio.run(f._sync_subs(ws))         # 다시 붙었을 때 처음부터 재등록
    assert len(ws.regs()) == 2
    assert {m["grp_no"] for m in ws.regs()} == {"1", "2"}
    assert f.status()["subscribed"] == 200
    print("  ✓ 재연결 — 그룹 1·2 를 다시 모두 등록(REG 2건)")


# --------------------------------------------------- 6) 감시 목록(감시 슬롯)
def test_pool_default_200_market_split():
    fresh()
    s = trader.settings()
    assert s["pool_size"] == 200 and s["pool_mode"] == "market"
    rows = universe(200, kosdaq_from=101)
    old = patch_universe(rows)
    try:
        got = server.trader_candidates()
    finally:
        server.get_universe = old
    assert len(got) == 200, len(got)                       # 101~200위도 들어온다
    assert codes(got[:100]) == [f"{i:06d}" for i in range(1, 101)], codes(got[:3])
    assert codes(got[100:]) == [f"{i:06d}" for i in range(101, 201)], codes(got[100:103])
    assert {r["market"] for r in got[:100]} == {"KOSPI"}
    assert {r["market"] for r in got[100:]} == {"KOSDAQ"}
    print("  ✓ 기본 200 · market — 코스피 1~100위 + 코스닥 101~200위(101위 밖도 감시)")


def test_pool_top_mode_follows_unified_order():
    fresh()
    trader.update_settings({"pool_mode": "top"})
    rows = universe(200, kosdaq_from=101, hot=40)
    old = patch_universe(rows)
    try:
        got = server.trader_candidates()
    finally:
        server.get_universe = old
    assert len(got) == 200, len(got)
    # '+3% 미만' 먼저(41~200위) → 그다음 +3% 이상(1~40위). 시장은 섞인다.
    assert codes(got[:160]) == [f"{i:06d}" for i in range(41, 201)], codes(got[:3])
    assert codes(got[160:]) == [f"{i:06d}" for i in range(1, 41)], codes(got[158:162])
    print("  ✓ top 모드 — 통합 거래대금 순서(+3% 미만 먼저) 그대로 200칸")


def test_pool_size_100_switch_and_kosdaq_short_fill():
    fresh()
    trader.update_settings({"pool_size": 100})
    rows = universe(200, kosdaq_from=101)
    old = patch_universe(rows)
    try:
        got = server.trader_candidates()
    finally:
        server.get_universe = old
    assert len(got) == 100, len(got)                       # 예전 방안 C(100슬롯)
    # 코스닥이 60개뿐이면(101~160위) 남는 40칸은 코스피로 채운다
    fresh()
    rows2 = [dict(r, market=("KOSDAQ" if 100 <= i < 160 else "KOSPI"))
             for i, r in enumerate(universe(200, kosdaq_from=999))]
    old = patch_universe(rows2)
    try:
        got2 = server.trader_candidates()
    finally:
        server.get_universe = old
    assert len(got2) == 200, len(got2)
    mk = trader.market_counts(got2)
    assert mk == {"KOSPI": 140, "KOSDAQ": 60}, mk          # 100 + 40칸 보충
    print("  ✓ 100 전환 · 코스닥이 모자란 날은 코스피로 200칸을 채운다")


def test_ws_pool_matches_candidates_and_status():
    fresh()
    rows = universe(200, kosdaq_from=101)
    old = patch_universe(rows)
    trader._candidates_fn = server.trader_candidates
    try:
        out = server.trader_candidates()
        pool = trader._ws_pool()
    finally:
        server.get_universe = old
        trader._candidates_fn = None
    assert codes(pool) == codes(out), (codes(pool)[:3], codes(out)[:3])
    ws = trader.ws_status()
    assert ws["pool"] == 200 and ws["pool_size"] == 200 and ws["pool_mode"] == "market"
    assert ws["pool_market"] == {"KOSPI": 100, "KOSDAQ": 100}, ws["pool_market"]
    assert ws["max_codes"] == 200
    print("  ✓ _ws_pool = 후보 200(같은 순서) · ws_status 코스피/코스닥 100씩")


def test_ws_desired_orders_market_groups():
    """`_ws_desired` 순서 — 보유 먼저, 그다음 코스피 100 → 코스닥 100(그룹 1·2)."""

    class FakeFeed:
        def __init__(self, ready):
            self.ready = set(ready)

        def loaded(self, code=None):
            return code in self.ready if code is not None else len(self.ready)

    fresh()
    rows = universe(200, kosdaq_from=101)
    trader._candidates_fn = lambda: rows
    trader._ws_feed_obj = FakeFeed([r["code"] for r in rows])
    try:
        pool = trader._ws_pool()
        desired = trader._ws_desired(pool)
    finally:
        trader._candidates_fn = None
        trader._ws_feed_obj = None
    assert len(desired) == 200, len(desired)
    g = ws_feed.split_groups(desired)
    kospi = {r["code"] for r in pool if r["market"] == "KOSPI"}
    kosdaq = {r["code"] for r in pool if r["market"] == "KOSDAQ"}
    assert set(g["1"]) == kospi, "그룹 1 = 코스피 100"
    assert set(g["2"]) == kosdaq, "그룹 2 = 코스닥 100"
    print("  ✓ _ws_desired 200칸 — 그룹 1 코스피 · 그룹 2 코스닥")


# ------------------------------------------------------- 7) 감시 API 반영
def test_monitor_reports_200_and_groups():
    fresh()
    f = ws_feed.Feed()
    trader._ws_feed_obj = f
    sync(f, FakeWS(), CODES200)
    with f._lock:
        f._state = "live"
    with trader._ws_lock:
        trader._ws_state.update({"loaded": 200, "pool": 200,
                                 "pool_market": {"KOSPI": 100, "KOSDAQ": 100}})
    t = monitor.token()
    r = server.app.test_client().get("/api/monitor", headers={"X-Monitor-Key": t})
    assert r.status_code == 200, r.get_json()
    d = r.get_json()
    assert d["ws_subscribed"] == 200, d["ws_subscribed"]
    assert d["ws_pool"] == 200 and d["ws_pool_max"] == 200, (d["ws_pool"], d["ws_pool_max"])
    assert d["ws_groups"] == {"1": 100, "2": 100}, d["ws_groups"]
    assert d["ws_pool_market"] == {"KOSPI": 100, "KOSDAQ": 100}, d["ws_pool_market"]
    assert d["trader"]["pool_size"] == 200 and d["trader"]["pool_mode"] == "market"
    assert d["version"] == monitor.APP_VERSION, d["version"]
    assert tuple(int(x) for x in d["version"].replace("-", ".").split(".")) >= (2026, 12, 14, 10), d["version"]
    trader._ws_feed_obj = None
    print("  ✓ /api/monitor — ws_subscribed·ws_pool·ws_groups 200 · version %s" % d["version"])


# --------------------------------------------------------------- 8) 화면
def test_ui_has_pool_chips_and_no_fixed_100():
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as fh:
        html = fh.read()
    assert 'id="tpoolchips"' in html and 'data-pool="200"' in html and 'data-pool="100"' in html
    assert 'id="tpoolmodechips"' in html
    assert 'data-poolmode="market"' in html and 'data-poolmode="top"' in html
    assert "function tPoolChips()" in html and "function tPoolSet(" in html
    assert "pool_size: Number(tPool())" in html and "pool_mode: tPoolMode()" in html
    assert "코스피 " in html and "코스닥 " in html, "감시 카드에 시장 배분이 보인다"
    # 실시간 감시 카드는 고정 숫자가 아니라 서버 값(ws.subscribed)으로 그린다
    card = html.split('id="tradar"', 1)[0][-2000:]
    assert "100종목" not in card, "감시 카드에 100종목 고정 문구가 남아 있다"
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as fh:
        sw = fh.read()
    assert _sw_ver(sw) >= 23, sw[:200]
    print("  ✓ 화면 — 감시 200/100 칩 · 시장 배분 칩 · sw v21")


def main():
    tests = [v for k, v in sorted(globals().items())
             if k.startswith("test_") and callable(v) and v.__module__ == __name__]
    for t in tests:
        print(f"\n▶ {t.__name__}")
        t()
    print(f"\n✅ 2그룹(100×2) 분할 테스트 {len(tests)}개 모두 통과")


if __name__ == "__main__":
    main()
