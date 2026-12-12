"""🛡️ 관리종목·투자주의환기·거래정지·정리매매 자동 제외 — 네트워크 없음.

2026-12-12 실서버 점검: `ka10032`(거래대금상위)는 `mang_stk_incls=0` 으로 **관리종목만** 빼 주고,
투자주의환기·거래정지·정리매매는 그대로 올라온다. 그 종목이 `📡 거래대금 200` 유니버스에 들어가
스캔·🤖 자동매매·실시간 구독 풀까지 따라 들어갔다(거래정지 종목은 체결이 없어 손절도 못 한다).

ka10099(종목정보 리스트)의 상태는 **세 칸**에 나뉘어 온다.
  auditInfo(감리구분) — 정상·투자주의·투자경고·투자주의환기종목·관리종목·거래정지 …
  state(종목상태)     — `증거금40%|담보대출|신용가능` 이 대부분, 관리종목이면 `관리종목`,
                        정상 종목은 `관리종목아님` 으로 오기도 한다(부분 일치로 다 걸리면 안 된다)
  orderWarning(투자유의종목여부) — 0 없음 · 2 정리매매 · 3 단기과열 · 4 투자위험 · 5 투자주의환기

검증 항목
 1) 상태 판정 — 실데이터 값 조합이 정확히 갈리고 `관리종목아님` 은 통과
 2) ka10099 파싱이 감리구분(auditInfo)을 남긴다
 3) 📡 거래대금 200 — 관리·환기·정지·정리매매를 빼고도 일반주 200개를 꽉 채운다
 4) 🔥 +3% 목록에서도 빠진다
 5) 🤖 자동매매 후보·실시간 구독 풀에 절대 들어오지 않는다
 6) 옛 유니버스 캐시(관리·환기 섞임)는 버리고 다시 받는다
 7) 옛 종목정보 캐시(감리구분 없음)는 버리고 다시 받는다

실행:  python3 tests/test_audit_filter.py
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

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-audit-"))
os.environ.setdefault("RADAR_AUTH", "off")   # 🔐 입장 잠금은 테스트에서 끔(test_auth.py 만 켬)

import kiwoom  # noqa: E402
import server  # noqa: E402
import trader  # noqa: E402


# ---------------------------------------------------------------- 1) 상태 판정
# (audit, state, orderWarning, 막히는지, 사유)
CASES = [
    ("정상", "증거금40%|담보대출|신용가능", "0", False, []),
    ("정상", "관리종목아님", "0", False, []),          # ← 부분 일치로 다 걸리면 안 되는 표기
    ("관리종목", "관리종목", "0", True, ["관리종목"]),   # 이스트에이드(239340) 실데이터
    ("투자주의환기종목", "증거금100%", "0", True, ["투자주의환기"]),   # 자이언트스텝 등 5종목
    ("거래정지", "관리종목", "0", True, ["거래정지", "관리종목"]),      # 감리구분과 상태가 갈린 경우
    ("정상", "증거금100%", "2", True, ["정리매매"]),      # 상장폐지 절차 구간
    ("정상", "증거금100%", "02", True, ["정리매매"]),     # 0-padding 코드도 같은 뜻
    ("정상", "증거금100%", "5", True, ["투자주의환기"]),  # 감리구분이 비어도 orderWarning 으로 잡힌다
    ("투자경고", "증거금100%", "0", False, []),          # 거래는 된다 — 표시만(주의)
    ("투자주의", "증거금100%", "0", False, []),
    ("단기과열", "증거금30%|담보대출|신용가능", "3", False, []),
    ("정상", "", "", False, []),
]


def test_stock_status():
    for audit, state, warn, blocked, reasons in CASES:
        info = {"name": "테스트", "audit": audit, "state": state, "order_warning": warn}
        st = kiwoom.stock_status(info)
        assert st["blocked"] is blocked, (audit, state, warn, st)
        assert st["reasons"] == reasons, (audit, state, warn, st)
        assert kiwoom.is_blocked_stock(info) is blocked
        assert kiwoom.is_excluded_stock(info) is blocked
    # 정보가 없으면 막지 않는다 — 모르는 것을 이유로 종목을 지우지 않는다
    assert kiwoom.stock_status(None)["blocked"] is False
    assert kiwoom.stock_status({})["blocked"] is False
    # 카멜케이스 원문 키도 그대로 받는다(ka10099 응답 → 파싱 전 dict)
    assert kiwoom.stock_status({"auditInfo": "관리종목"})["blocked"] is True
    assert kiwoom.stock_status({"orderWarning": "2"})["blocked"] is True
    # 주의 단계는 사유에만 남는다
    assert kiwoom.stock_status({"audit": "투자경고"})["caution"] == ["투자경고"]
    # 이름 문자열은 비주식 상품 판정만 한다
    assert kiwoom.is_excluded_stock("KODEX 200") is True
    assert kiwoom.is_excluded_stock("삼성전자") is False
    print(f"  ✓ 상태 판정 — 실데이터 조합 {len(CASES)}개 · `관리종목아님` 통과 · 주의 단계는 표시만")


# --------------------------------------------------------------- 2) 파싱
def test_parse_stock_list_keeps_audit():
    rows = [{"code": "239340", "name": "이스트에이드", "auditInfo": "관리종목",
             "state": "관리종목", "orderWarning": "0", "nxtEnable": "N"},
            {"code": "005930", "name": "삼성전자", "auditInfo": "정상",
             "state": "증거금40%|담보대출", "orderWarning": "0", "nxtEnable": "Y"}]
    out = kiwoom.parse_stock_list(rows)
    assert out["239340"]["audit"] == "관리종목" and out["239340"]["state"] == "관리종목"
    assert out["005930"]["audit"] == "정상" and out["005930"]["nxt"] is True
    assert kiwoom.is_blocked_stock(out["239340"]) is True
    assert kiwoom.is_blocked_stock(out["005930"]) is False
    print("  ✓ ka10099 파싱 — 감리구분(auditInfo)을 남겨 관리·정지를 판별할 수 있다")


# ---------------------------------------------------- 3·4) 유니버스·+3% 목록
NORMAL_NAMES = ["삼성전자", "SK하이닉스", "에코프로비엠", "알테오젠", "리노공업",
                "한화에어로스페이스", "KB금융", "삼성SDI", "현대모비스", "솔브레인"]


def special_rows():
    """실서버에서 유니버스에 섞여 들어왔던 형태 — 관리·환기·정지·정리매매 + ETF."""
    return [
        {"code": "239340", "name": "이스트에이드", "audit": "관리종목", "state": "관리종목",
         "order_warning": "0", "market": "KOSDAQ"},
        {"code": "289220", "name": "자이언트스텝", "audit": "투자주의환기종목", "state": "증거금100%",
         "order_warning": "0", "market": "KOSDAQ"},
        {"code": "348370", "name": "엔켐", "audit": "거래정지", "state": "관리종목",
         "order_warning": "0", "market": "KOSDAQ"},
        {"code": "032580", "name": "피델릭스", "audit": "정상", "state": "증거금100%",
         "order_warning": "2", "market": "KOSDAQ"},
        {"code": "069500", "name": "KODEX 200", "audit": "정상", "state": "",
         "order_warning": "1", "market": "KOSPI"},
    ]


class Raw:
    """ka10032 거래대금상위 흉내 — 특수 종목 + 일반주를 섞어 돌려준다."""

    def __init__(self, n=400, special_every=25):
        self.specials = special_rows()
        rows = []
        stk = 0
        for i in range(n):
            if i % special_every == 0:
                sp = self.specials[(i // special_every) % len(self.specials)]
                rows.append({"code": sp["code"], "name": sp["name"], "chg": 1.0,
                             "price": 5000.0, "tv": float((n - i) * 1_000_000)})
            else:
                rows.append({"code": f"{100000 + stk:06d}", "name": NORMAL_NAMES[stk % len(NORMAL_NAMES)] + str(stk),
                             "chg": 1.0, "price": 5000.0, "tv": float((n - i) * 1_000_000)})
                stk += 1
        self.rows = rows
        self.smap = {r["code"]: {"name": r["name"], "market": "KOSPI"} for r in rows}
        for sp in self.specials:
            self.s_map_add(sp)

    def s_map_add(self, sp):
        self.smap[sp["code"]] = {"name": sp["name"], "market": sp["market"],
                                 "audit": sp["audit"], "state": sp["state"],
                                 "order_warning": sp["order_warning"]}

    def __call__(self, force=False, limit=400):
        return self.rows[:int(limit)]


def patch_universe(raw, full=True):
    old = (server.kiwoom_value_map, server.stock_map, server.stock_map_full)
    server.kiwoom_value_map = raw
    server.stock_map = lambda force=False: raw.smap
    server.stock_map_full = lambda: full
    return old


def restore(old):
    server.kiwoom_value_map, server.stock_map, server.stock_map_full = old


def drop(path):
    try:
        os.remove(path)
    except OSError:
        pass


def test_universe_drops_special():
    drop(server.UNIV_PATH)
    raw = Raw(n=400, special_every=25)          # 특수 16개 + ETF 1종류 섞임
    old = patch_universe(raw)
    try:
        u = server.get_universe(force=True)
    finally:
        restore(old)
    stocks = u["stocks"]
    assert len(stocks) == server.UNIVERSE_N == 200, len(stocks)
    codes = {s["code"] for s in stocks}
    for sp in raw.specials:
        assert sp["code"] not in codes, sp["name"]          # 관리·환기·정지·정리매매·ETF 전부 제외
    assert not [s for s in stocks if s.get("flags")], stocks
    expect_dropped = sum(1 for r in raw.rows
                         if kiwoom.is_excluded_stock(dict(raw.smap.get(r["code"]) or {},
                                                          name=r["name"])))
    assert u["dropped"] == expect_dropped, (u["dropped"], expect_dropped)
    tvs = [s["tv"] for s in stocks]
    assert tvs == sorted(tvs, reverse=True)
    print("  ✓ 거래대금 200 — 관리·환기·정지·정리매매·ETF를 빼고도 일반주 200개를 꽉 채운다")


def test_up3_drops_special():
    raw = Raw(n=30, special_every=6)
    old = patch_universe(raw)
    rows = [{"code": r["code"], "name": r["name"], "chg": 5.0, "price": r["price"],
             "tv_est": int(r["tv"])} for r in raw.rows]
    try:
        out = server._kiwoom_up3_stocks(rows)
    finally:
        restore(old)
    codes = {s["code"] for s in out}
    for sp in raw.specials:
        assert sp["code"] not in codes, sp["name"]
    bad = [r for r in rows if not kiwoom.is_excluded_stock(
        dict(raw.smap.get(r["code"]) or {}, name=r["name"]))]
    assert len(out) == len(bad), (len(out), len(bad))
    print("  ✓ +3% 목록에서도 관리·환기·정지·정리매매가 빠진다")


# ------------------------------------------------------------ 5) 자동매매 풀
def test_trader_pool_blocks_special():
    old = trader._candidates_fn
    try:
        trader._candidates_fn = lambda: [
            {"code": "239340", "name": "이스트에이드", "market": "KOSDAQ",
             "chg": 1.0, "tv": 9e11, "price": 1655, "flags": "관리종목"},
            {"code": "348370", "name": "엔켐", "market": "KOSDAQ",
             "chg": 0.5, "tv": 8e11, "price": 6710, "audit": "거래정지"},
            {"code": "005930", "name": "삼성전자", "market": "KOSPI",
             "chg": 1.5, "tv": 9e11, "price": 70000, "flags": ""},
            {"code": "032580", "name": "피델릭스", "market": "KOSDAQ",
             "chg": -1.0, "tv": 5e11, "price": 1200, "order_warning": "2"},
            {"code": "247540", "name": "에코프로비엠", "market": "KOSDAQ",
             "chg": 2.0, "tv": 4e11, "price": 200000},
        ]
        codes = [c["code"] for c in trader._candidates()]
        assert codes == ["005930", "247540"], codes
        pushed = trader._ws_pool()
        assert [c["code"] for c in pushed] == ["005930", "247540"], pushed
    finally:
        trader._candidates_fn = old
    print("  ✓ 🤖 자동매매 후보·실시간 구독 풀에 관리·환기·정지·정리매매가 들어오지 않는다")


# ----------------------------------------------------------- 6·7) 옛 캐시
def test_old_universe_cache_refetched():
    raw = Raw(n=400, special_every=25)
    old = patch_universe(raw)
    try:
        payload = {"ts": time.time(), "stocks": [
            {"code": "239340", "name": "이스트에이드", "market": "KOSDAQ", "tv": 9.0},
            {"code": "005930", "name": "삼성전자", "market": "KOSPI", "tv": 8.0},
        ]}
        with open(server.UNIV_PATH, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False)
        u = server.get_universe()               # 신선해도 옛 형식(v 없음)이면 다시 받는다
    finally:
        restore(old)
    assert not u.get("cached"), u
    assert len(u["stocks"]) == 200
    assert "239340" not in {s["code"] for s in u["stocks"]}
    assert u.get("v") == server.UNIV_VER
    print("  ✓ 옛 유니버스 캐시(관리·환기 섞임)는 버리고 새로 받는다")


class FakeMapClient:
    def __init__(self, smap):
        self.smap = smap
        self.calls = 0

    def stock_list(self, markets=None, max_pages=40, meta=None):
        self.calls += 1
        if meta is not None:
            meta["complete"] = True
        return dict(self.smap)


def test_old_stockmap_cache_refetched():
    drop(server.STOCKMAP_PATH)
    fake = FakeMapClient({"239340": {"name": "이스트에이드", "market": "KOSDAQ",
                                     "audit": "관리종목", "state": "관리종목",
                                     "order_warning": "0", "nxt": False}})
    # 감리구분이 빠진 옛 캐시 — 신선해도 쓰면 안 된다
    with open(server.STOCKMAP_PATH, "w", encoding="utf-8") as f:
        json.dump({"ts": time.time(), "complete": True,
                   "stocks": {"239340": {"name": "이스트에이드", "market": "KOSDAQ"}}},
                  f, ensure_ascii=False)
    old = server.kiwoom_client
    server.kiwoom_client = lambda: fake
    try:
        m = server.stock_map()
    finally:
        server.kiwoom_client = old
    assert fake.calls == 1, fake.calls                 # 옛 캐시를 버리고 다시 받았다
    assert m["239340"]["audit"] == "관리종목"
    with open(server.STOCKMAP_PATH, encoding="utf-8") as f:
        saved = json.load(f)
    assert saved.get("v") == server.STOCKMAP_VER
    assert server.stock_map_full() is True
    print("  ✓ 옛 종목정보 캐시(감리구분 없음)는 버리고 다시 받는다 — 버전(v) 로 구분")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"관리·환기·거래정지 제외 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
