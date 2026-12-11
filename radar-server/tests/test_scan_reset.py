"""짝선 레이더 — 키움 목록 전환 + 포착 목록 리셋 단위 테스트 (네트워크 없음).

검증 항목
 1) get_up3 — 키움 ka10027 결과에 시장(ka10099)·거래대금(ka10032)을 붙이고,
    목록에 없는 ETF·ETN 은 빼고, +3% 미만은 들어오지 않는다
 2) get_universe — ka10032 거래대금 순서·개수(200)·시장·거래대금(원)
 3) get_up3_top100 — +3% 중 거래대금 내림차순 상위 100
 4) /api/scan_reset tab — 그 탭 쌍만 지우고, 남은 쌍이 없는 종목은 목록에서 뺀다
    (새로고침해도 유지 = /api/load 가 같은 결과)
 5) /api/scan_reset all — /api/load 가 빈 목록이 된다
 6) 스캔 중이면 409 · 탭을 안 주면 400

실행:  python3 tests/test_scan_reset.py
"""

from __future__ import annotations

import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-test-"))

os.environ.setdefault("RADAR_AUTH", "off")   # 🔐 입장 잠금은 테스트에서 끔(test_auth.py 만 켬)

import server  # noqa: E402


# ------------------------------------------------------------------ 가짜 키움
class FakeKiwoom:
    def __init__(self, up3=None, values=None, smap=None):
        self.up3 = up3 or []
        self.values = values or []
        self.smap = smap if smap is not None else {}
        self.calls = {"up3": 0, "values": 0, "smap": 0}

    def stock_list(self, markets=None, max_pages=40, meta=None):
        self.calls["smap"] += 1
        if meta is not None:
            meta["complete"] = True
        return dict(self.smap)

    def top_change_rate(self, min_rate=3.0, **kw):
        self.calls["up3"] += 1
        return [s for s in self.up3 if float(s.get("chg") or 0) >= float(min_rate)]

    def top_trading_value(self, limit=200, **kw):
        self.calls["values"] += 1
        return list(self.values)[:int(limit)]


class PatchKiwoom:
    def __init__(self, fake):
        self.fake = fake

    def __enter__(self):
        self.old = server.kiwoom_client
        server.kiwoom_client = lambda: self.fake
        return self.fake

    def __exit__(self, *a):
        server.kiwoom_client = self.old


def clear_caches():
    for p in (server.UP3_PATH, server.UP3_TOP100_PATH, server.UNIV_PATH,
              server.STOCKMAP_PATH, server.VALUEMAP_PATH):
        try:
            os.remove(p)
        except OSError:
            pass


def up3_rows():
    return [
        {"code": "005930", "name": "삼성전자", "chg": 5.21, "price": 71000, "tv_est": 700_000_000_000},
        {"code": "247540", "name": "에코프로비엠", "chg": 9.90, "price": 210500, "tv_est": 300_000_000_000},
        {"code": "900110", "name": "이스트아시아홀딩스", "chg": 12.0, "price": 1000, "tv_est": 1_000_000},
    ]


def values_rows():
    return [
        {"code": "005930", "name": "삼성전자", "chg": 1.2, "price": 71000, "tv": 512_345_000_000},
        {"code": "247540", "name": "에코프로비엠", "chg": 9.9, "price": 210500, "tv": 301_000_000_000},
        {"code": "900110", "name": "이스트아시아홀딩스", "chg": 12.0, "price": 1000, "tv": 9_000_000},
    ]


SMAP = {
    "005930": {"name": "삼성전자", "market": "KOSPI"},
    "247540": {"name": "에코프로비엠", "market": "KOSDAQ"},
}


def test_up3_from_kiwoom():
    clear_caches()
    fake = FakeKiwoom(up3=up3_rows(), values=values_rows(), smap=SMAP)
    with PatchKiwoom(fake):
        u = server.get_up3(force=True)
    codes = [s["code"] for s in u["stocks"]]
    assert codes == ["247540", "005930"], codes           # 등락률 내림차순, ETF(900110) 제외
    by = {s["code"]: s for s in u["stocks"]}
    assert by["005930"]["market"] == "KOSPI" and by["005930"]["name"] == "삼성전자"
    assert by["247540"]["market"] == "KOSDAQ"
    assert by["005930"]["tv"] == 512_345_000_000          # ka10032 진짜 거래대금
    assert u["source"] == "kiwoom" and u["cached"] is False
    # 10분 캐시 — 다시 부르면 키움을 안 부른다
    before = fake.calls["up3"]
    with PatchKiwoom(fake):
        u2 = server.get_up3()
    assert u2.get("cached") is True and fake.calls["up3"] == before
    print("  ✓ +3% 목록이 키움(ka10027)에서 오고 시장·거래대금이 붙는다 · ETF 제외")


def test_universe_from_kiwoom():
    clear_caches()
    fake = FakeKiwoom(up3=up3_rows(), values=values_rows(), smap=SMAP)
    with PatchKiwoom(fake):
        u = server.get_universe(force=True)
    assert [s["code"] for s in u["stocks"]] == ["005930", "247540"]
    assert u["stocks"][0]["tv"] == 512_345_000_000 and u["stocks"][1]["market"] == "KOSDAQ"
    assert u["source"] == "kiwoom"
    assert server.UNIVERSE_N == 200
    print("  ✓ 거래대금 200 목록도 키움(ka10032) — 순서·시장·거래대금(원)")


def test_top100_by_value():
    clear_caches()
    stocks = [{"code": f"{300000 + i:06d}", "name": f"종목{i}", "market": "KOSPI",
               "chg": round(10 - i * 0.03, 2), "price": 1000, "tv": float((200 - i) * 1_000_000_000)}
              for i in range(130)]
    fake = FakeKiwoom(up3=stocks, values=values_rows(), smap={})
    old = server.stock_map
    old_full = server.stock_map_full
    server.stock_map = lambda force=False: {}     # 종목정보 없음 → 걸러내지 않는다
    server.stock_map_full = lambda: False
    try:
        with PatchKiwoom(fake):
            u = server.get_up3_top100(force=True)
    finally:
        server.stock_map = old
        server.stock_map_full = old_full
    assert len(u["stocks"]) == 100
    tvs = [s["tv"] for s in u["stocks"]]
    assert tvs == sorted(tvs, reverse=True)
    assert u["stocks"][0]["code"] == "300000"
    print("  ✓ +3%·거래대금100 — 거래대금 내림차순 상위 100")


# ------------------------------------------------------------------ 리셋 테스트
HITS_A = [
    {"tf": "15_10", "n": 11, "n2": 22, "gap": 0.4, "room": 1.1, "new_break": 0, "today_break": True},
    {"tf": "120_60", "n": 11, "n2": 22, "gap": 0.2, "room": 2.0, "new_break": 0, "today_break": False},
]
HITS_B = [
    {"tf": "15_10", "n": 33, "n2": 66, "gap": 0.3, "room": 0.8, "new_break": 1, "today_break": True},
]


def seed(run="R1", rows=None, mode="up3"):
    rows = rows or [("005930", "삼성전자", HITS_A, "15_10,120_60"),
                    ("247540", "에코프로비엠", HITS_B, "15_10")]
    with server._db_lock, server._conn() as c:
        c.execute("DELETE FROM rows")
        c.execute("DELETE FROM runs")
        c.execute("INSERT INTO runs(run,started_at,finished_at,total,scanned,finished,mode) "
                  "VALUES(?,?,?,?,?,?,?)",
                  (run, "2026-12-11T09:05:00", "2026-12-11T09:06:00", len(rows), len(rows), 1, mode))
        for code, name, hits, tfs in rows:
            c.execute("INSERT OR REPLACE INTO rows"
                      "(run,code,name,market,price,prev_close,last_time,hits,tfs,tf120,tf60,err,ms) "
                      "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                      (run, code, name, "KOSPI", 10000, 9500, "12/11 09:05",
                       json.dumps(hits, ensure_ascii=False), tfs,
                       1 if "120_60" in tfs.split(",") else 0,
                       1 if "60_30" in tfs.split(",") else 0, "", 100))
    return run


def load(c, mode="up3"):
    return c.get(f"/api/load?mode={mode}").get_json()


def test_reset_tab():
    run = seed()
    server.put_detail(run, "005930", {"code": "005930", "tf_15_10": {"tf": "15_10"},
                                       "tf_120_60": {"tf": "120_60"}})
    c = server.app.test_client()
    before = load(c)
    assert before["has"] and len(before["scan"]["hits"]) == 2

    r = c.post("/api/scan_reset", json={"scope": "tab", "tf": ["15_10"], "run": run, "mode": "up3"})
    body = r.get_json()
    assert r.status_code == 200 and body["ok"], body
    assert body["changed"] == 2 and body["dropped"] == 1 and body["remaining"] == 1, body

    after = load(c)
    assert len(after["scan"]["hits"]) == 1
    st = after["scan"]["hits"][0]
    assert st[0] == "005930"
    assert [h[0] for h in st[8]] == [server.TF_IDX["120_60"]]   # 압축된 쌍도 120↔60 하나만
    # 15↔10 만 남은 종목은 목록에서 빠지고, 120↔60 이 남은 종목은 다른 쌍이 살아 있다
    with server._db_lock, server._conn() as cc:
        rows = {r["code"]: r for r in cc.execute(
            "SELECT code,hits,tfs,tf120,tf60 FROM rows WHERE run=?", (run,))}
    assert rows["005930"]["tfs"] == "120_60"
    assert [h["tf"] for h in json.loads(rows["005930"]["hits"])] == ["120_60"]
    assert rows["005930"]["tf120"] == 1
    assert rows["247540"]["tfs"] == "" and json.loads(rows["247540"]["hits"]) == []
    # 종목 상세(차트)에서도 지운 탭은 빠지고 남은 탭은 그대로
    d = server.get_detail(run, "005930")
    assert "tf_15_10" not in d and d.get("tf_120_60", {}).get("tf") == "120_60", d
    print("  ✓ 현재 탭 리셋 — 그 탭 쌍만 지우고, 남은 쌍이 없는 종목은 목록에서 뺀다")


def test_reset_tab_label_form():
    """`15↔10` 처럼 화면 라벨로 와도 같은 탭으로 처리한다."""
    run = seed()
    c = server.app.test_client()
    r = c.post("/api/scan_reset", json={"scope": "tab", "tf": "15↔10", "run": run})
    assert r.get_json()["ok"], r.get_json()
    with server._db_lock, server._conn() as cc:
        n = cc.execute("SELECT COUNT(*) n FROM rows WHERE run=? AND tfs<>''", (run,)).fetchone()["n"]
    assert n == 1
    print("  ✓ `15↔10` 라벨도 탭 키 `15_10` 으로 받는다")


def test_reset_tab_persists_when_empty():
    run = seed(rows=[("247540", "에코프로비엠", HITS_B, "15_10")])
    c = server.app.test_client()
    r = c.post("/api/scan_reset", json={"scope": "tab", "tf": ["15_10"], "run": run, "mode": "up3"})
    assert r.get_json()["remaining"] == 0
    d = load(c)
    # 기록(런)은 그대로 있고 목록만 비었다 — 새로고침해도 빈 목록
    assert d["has"] and d["scan"] is not None and d["scan"]["hits"] == [], d
    print("  ✓ 탭 리셋으로 전부 비워도 새로고침 후 빈 목록 유지")


def test_reset_all():
    seed()
    c = server.app.test_client()
    assert load(c)["has"]
    r = c.post("/api/scan_reset", json={"scope": "all"})
    body = r.get_json()
    assert r.status_code == 200 and body["ok"] == True and body["removed"] == 2, body
    d = load(c)
    assert d["has"] is False and d["scan"] is None, d
    with server._db_lock, server._conn() as cc:
        assert cc.execute("SELECT COUNT(*) n FROM runs").fetchone()["n"] == 0
        assert cc.execute("SELECT COUNT(*) n FROM rows").fetchone()["n"] == 0
    print("  ✓ 전체 리셋 — /api/load 가 빈 목록, DB 도 비었다")


def test_up3_keeps_all_when_map_mismatch():
    """종목정보 목록과 순위 응답이 어긋나 전부 걸러지면, 걸러 내지 않고 그대로 쓴다."""
    clear_caches()
    fake = FakeKiwoom(up3=up3_rows(), values=values_rows(), smap={"999999": {"name": "?", "market": "KOSPI"}})
    with PatchKiwoom(fake):
        u = server.get_up3(force=True)
    assert [s["code"] for s in u["stocks"]] == ["900110", "247540", "005930"], u
    print("  ✓ 종목정보가 어긋나 전부 걸러지면 목록을 비우지 않고 그대로 쓴다")


def test_universe_cap():
    clear_caches()
    vals = [{"code": f"{400000 + i:06d}", "name": f"종목{i}", "chg": 1.0,
             "price": 1000, "tv": float(1_000_000_000 - i)} for i in range(250)]
    fake = FakeKiwoom(values=vals, smap={})
    old, old_full = server.stock_map, server.stock_map_full
    server.stock_map = lambda force=False: {}
    server.stock_map_full = lambda: False
    try:
        with PatchKiwoom(fake):
            u = server.get_universe(force=True)
    finally:
        server.stock_map, server.stock_map_full = old, old_full
    assert len(u["stocks"]) == server.UNIVERSE_N == 200
    print("  ✓ 거래대금 200 — 상위 200종목까지만")


def test_resolve_stock_local():
    """한 종목 검색 — 키움 종목정보 목록에서 먼저 찾는다(네트워크 없이)."""
    m = {"005930": {"name": "삼성전자", "market": "KOSPI"},
         "247540": {"name": "에코프로비엠", "market": "KOSDAQ"}}
    old, old_full = server.stock_map, server.stock_map_full
    server.stock_map = lambda force=False: dict(m)
    server.stock_map_full = lambda: True
    try:
        assert server.resolve_stock("005930") == {"code": "005930", "name": "삼성전자",
                                                 "market": "KOSPI"}
        assert server.resolve_stock("삼성전자")["code"] == "005930"
        assert server.resolve_stock("에코프로")["code"] == "247540"     # 부분 이름
    finally:
        server.stock_map, server.stock_map_full = old, old_full
    print("  ✓ 종목 검색이 키움 종목정보(코드·이름)로 먼저 해결된다")


def test_reset_guards():
    seed()
    c = server.app.test_client()
    # 탭을 안 주면 400
    r = c.post("/api/scan_reset", json={"scope": "tab"})
    assert r.status_code == 400
    assert "탭" in r.get_json()["error"]
    # 스캔 중이면 409
    server._scan["running"] = True
    try:
        r = c.post("/api/scan_reset", json={"scope": "all"})
        assert r.status_code == 409 and not r.get_json()["ok"]
    finally:
        server._scan["running"] = False
    # 없는 스캔 번호면 404
    r = c.post("/api/scan_reset", json={"scope": "tab", "tf": ["15_10"], "run": "NOPE"})
    assert r.status_code == 404
    print("  ✓ 탭 없음 400 · 스캔 중 409 · 없는 스캔 404")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"키움 목록·목록 리셋 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
