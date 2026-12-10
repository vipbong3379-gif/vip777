"""🤖 자동매매 — ON/OFF 스위치 · 소액 안전장치 · 키움 주문/계좌 단위 테스트.

네트워크를 타지 않는다. 시세·후보·판정은 trader.setup() 의 훅을 가짜로 바꿔 끼우고,
키움 주문/계좌는 HTTP 세션(_sess)을 가짜로 바꿔 실제 요청 본문까지 검사한다.

검증 항목
 1) 기본 상태 = OFF + 🧪 가상 · 안전 상한(1종목 50만원·최대 5종목) 강제
 2) ON/OFF 토글 · 가상/실전 모드 전환
 3) ⚡ 초단타 안전픽만 매수 · 등락 +3% 이상 후보 제외 · 중복 매수 차단 · 최대 보유 초과 금지
 4) 1종목 금액 상한(수량 = 금액 // 현재가)
 5) -3% 손절 · 장마감 15:15 청산 · 🔗 도미노 2+ 다음날 보유
 6) 일일 손실한도 도달 → 자동 OFF
 7) 실전 주문 오류 → 즉시 자동 OFF
 8) 🚨 긴급 전체 청산(매도 후 OFF) · 🧪 가상 계좌 초기화
 9) 키움 kt00004(계좌) · kt10000(매수) · kt10001(매도) mock 검증
10) 🔐 실전 잠금 PIN — 실전 차단·해시 저장·5회 잠금·PIN 으로 전환/ON·끄기/청산은 PIN 없이
11) 🚨 긴급 청산 `keep_domino2` — 도미노 2+ 만 남기고 나머지 매도 + OFF
12) 📈 롤링(트레일링) 익절 — +5% 활성 → 고점 대비 -2%p 에서 매도 · 0 이면 끔
13) ⏸️ 신규 매수만 정지(`pause_new_buys`) — 매수만 건너뛰고 손절·롤링 감시는 계속 · 실전 재개는 PIN
14) 🚨 긴급 청산 `keep_monitor` — 남긴 도미노 종목 감시 유지(신규 매수만 정지)
15) 📡 실시간 탐색 현황(`scan_progress`) · 최근 스캔 로그(`scan_feed`) — 회차·진행·현재 종목·
    상태 문구(다음 탐색 남은 초)·제외 사유·최근 20건 상한

실행:  python3 tests/test_trader.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import json
import os
import shutil
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-trader-"))
os.environ["KIWOOM_API_GAP"] = "0.05"

import engine  # noqa: E402
import kiwoom  # noqa: E402
import trader  # noqa: E402

KST = engine.KST
trader.AUTOLOOP = False          # 테스트는 스레드 없이 _buy_pass/_sell_pass 를 직접 부른다


# --------------------------------------------------------------------- 도우미
def fresh(**settings):
    """빈 데이터 폴더 + 기본 설정으로 초기화."""
    d = tempfile.mkdtemp(prefix="radar-trader-")
    os.environ["DATA_DIR"] = d
    trader.reload()
    trader._candidates_fn = None
    trader._price_fn = None
    trader._scan_fn = None
    trader._busy_fn = None
    trader._client_factory = None
    if settings:
        trader.update_settings(settings)
    return d


def at(hh, mm, day=11):
    return dt.datetime(2026, 12, day, hh, mm, tzinfo=KST)


def ultra_res(price=10000, prev_close=9900, domino_tfs=(("10_5", "15_10"))):
    """engine.scan_stock 결과 모양 — ⚡ 초단타 안전픽 조건을 모두 만족."""
    res = {"price": price, "prev_close": prev_close, "daily_align": "rev",
           "today_tv_eok": 12.0, "last_time": "09:30", "source": "test"}
    for key, _lab, _h, _l in engine.TF_SPECS:
        res[key] = {"hits": [], "htf_align": None}
    res["tf_5_3"]["hits"] = [{"n": 11, "n2": 22}]
    for key in ("tf_15_10", "tf_30_15", "tf_60_30"):
        res[key]["htf_align"] = "rev"
    for k in domino_tfs:
        res["tf_" + k]["hits"] = [{"n": 11, "n2": 22}]
    return res


def cand(code="000001", name="가짜종목", chg=1.2, tv=1e11, market="KOSPI"):
    return {"code": code, "name": name, "market": market, "chg": chg,
            "tv": tv, "price": 10000}


def hooks(cands=None, res=None, price=10000, scan_calls=None):
    """후보·판정·시세 훅을 한 번에 꽂는다."""
    cands = cands if cands is not None else [cand()]
    trader._candidates_fn = lambda: cands
    trader._scan_fn = lambda code, market: res if isinstance(res, dict) else ultra_res()
    trader._price_fn = lambda code, market=None: price
    if scan_calls is not None:
        def _scan(code, market):
            scan_calls.append(code)
            return res if isinstance(res, dict) else ultra_res()
        trader._scan_fn = _scan


def on(now=None, pin=None):
    now = now or at(9, 30)
    trader.set_enabled(True, pin=pin)
    return now


PIN = "1234"


def live_on(pin=PIN):
    """PIN 을 정하고 💰 실전 모드까지 바꿔 둔다(실전 테스트 공통 준비)."""
    trader.set_pin(pin)
    trader.set_mode("live", pin=pin)
    return pin


# --------------------------------------------------------------------- 1) 기본값
def test_defaults_are_safe():
    fresh()
    s = trader.snapshot()
    assert s["enabled"] is False, "서버 시작 상태는 반드시 OFF"
    assert s["mode"] == "paper", "서버 시작 상태는 반드시 🧪 가상"
    st = s["settings"]
    assert st["budget_per_stock"] == 100000
    assert st["max_positions"] == 3
    assert st["stop_pct"] == -3.0
    assert st["daily_loss_limit"] == -30000
    assert st["entry_start"] == "09:15" and st["entry_end"] == "14:50"
    assert st["eod_exit"] == "15:15"
    print("  ✓ 기본 = OFF · 🧪 가상 · 10만원/3종목/-3%/-3만원")


def test_hard_limits_cannot_be_exceeded():
    fresh()
    s = trader.update_settings({"budget_per_stock": 9999999, "max_positions": 99,
                                "stop_pct": -99, "daily_loss_limit": -5,
                                "entry_start": "99:99", "rolling_trigger_pct": 99,
                                "rolling_drop_pct": 0})
    assert s["budget_per_stock"] == 500000, "1종목 금액 상한 50만원 강제"
    assert s["max_positions"] == 5, "최대 보유 상한 5종목 강제"
    assert s["stop_pct"] == -20.0
    assert s["daily_loss_limit"] == -1000
    assert s["entry_start"] == "09:15", "잘못된 시각은 기본값으로"
    assert s["rolling_trigger_pct"] == 30.0, "롤링 시작 상한 30%"
    assert s["rolling_drop_pct"] == 0.5, "롤링 하락 하한 0.5%p"
    s2 = trader.update_settings({"budget_per_stock": 1000})
    assert s2["budget_per_stock"] == trader.MIN_BUDGET
    print("  ✓ 설정 상한(50만원·5종목·롤링 30%/0.5%p) 서버가 강제 · 잘못된 값은 기본값")


# --------------------------------------------------------------------- 2) 토글
def test_on_off_and_mode():
    fresh()
    assert trader.snapshot()["enabled"] is False
    s = trader.set_enabled(True)
    assert s["enabled"] is True
    trader.set_pin(PIN)
    s = trader.set_mode("live", pin=PIN)
    assert s["mode"] == "live"
    s = trader.set_enabled(False)
    assert s["enabled"] is False
    s = trader.set_mode("paper")
    assert s["mode"] == "paper"
    modes = [e["side"] for e in trader.snapshot()["log"]]
    assert "on" in modes and "off" in modes and "mode" in modes
    print("  ✓ ON/OFF 토글 · 🧪/💰 모드 전환 로그")


# --------------------------------------------------------------------- 3) 매수
def test_buy_only_ultra_and_once():
    fresh()
    calls = []
    hooks(res=ultra_res(), scan_calls=calls)
    now = on()
    acts = trader._buy_pass(now)
    assert len(acts) == 1 and acts[0]["code"] == "000001"
    assert trader.snapshot()["count"] == 1
    # 같은 회차·다음 회차에도 같은 종목은 다시 안 산다
    again = trader._buy_pass(at(9, 35))
    assert again == [], "오늘 이미 진입한 종목은 중복 매수 금지"
    assert trader.snapshot()["count"] == 1
    print("  ✓ ⚡ 초단타 안전픽 1건 매수 · 같은 종목 중복 매수 차단")


def test_non_ultra_and_chg_filter():
    fresh()
    hooks(res=ultra_res())
    on()
    # ① 후보 등락이 +3% 이상이면 아예 판정하지 않는다
    trader._candidates_fn = lambda: [cand(code="000002", chg=4.5)]
    assert trader._buy_pass(at(9, 30)) == []
    # ② 등락은 괜찮아도 초단타 조건이 깨지면(HTF 혼조) 안 산다
    res = ultra_res()
    res["tf_30_15"]["htf_align"] = "mix"
    trader._scan_fn = lambda code, market: res
    trader._candidates_fn = lambda: [cand(code="000003", chg=1.0)]
    assert trader._buy_pass(at(9, 30)) == []
    assert trader.snapshot()["count"] == 0
    print("  ✓ 등락 +3%↑·HTF 혼조는 매수 안 함")


def test_max_positions_and_budget_cap():
    fresh(budget_per_stock=50000, max_positions=1)
    hooks(cands=[cand("000010"), cand("000011")], res=ultra_res(price=10000))
    on()
    trader.set_enabled(True)
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1, "최대 보유(1종목)를 넘지 않는다"
    pos = trader.snapshot()["positions"][0]
    assert pos["qty"] == 5, f"5만원 // 1만원 = 5주 (실제 {pos['qty']})"
    assert pos["qty"] * pos["entry_price"] <= 50000
    print("  ✓ 최대 보유 초과 금지 · 수량 = 1종목 금액 // 현재가")


def test_no_buy_outside_entry_window():
    fresh()
    hooks()
    on()
    assert trader._buy_pass(at(9, 0)) == [], "09:15 이전에는 매수 안 함"
    assert trader._buy_pass(at(15, 0)) == [], "14:50 이후에는 매수 안 함"
    print("  ✓ 매수 탐색은 09:15~14:50 안에서만")


def test_too_expensive_candidate_skipped_before_scan():
    fresh(budget_per_stock=50000)
    calls = []
    hooks(cands=[{"code": "000020", "name": "비싼종목", "market": "KOSPI",
                  "chg": 1.0, "tv": 1e11, "price": 120000}],
          res=ultra_res(price=120000), scan_calls=calls)
    on()
    assert trader._buy_pass(at(9, 30)) == []
    assert calls == [], "1주값이 1종목 금액보다 큰 종목은 판정도 하지 않는다"
    print("  ✓ 1주값 > 1종목 금액 종목은 판정 전에 제외")


def test_paper_cash_runs_out():
    fresh(budget_per_stock=300000, paper_cash=250000)
    hooks(res=ultra_res(price=50000))
    on()
    assert trader._buy_pass(at(9, 30)) == [], "가상 예수금(25만)보다 큰 주문은 안 낸다"
    print("  ✓ 가상 예수금이 모자라면 매수하지 않음")


# --------------------------------------------------------------------- 4) 매도
def _buy_one(price=10000, domino=("10_5", "15_10")):
    hooks(res=ultra_res(price=price, domino_tfs=domino))
    now = on()
    acts = trader._buy_pass(now)
    assert len(acts) == 1
    return trader.snapshot()["positions"][0]


def test_stop_loss_minus_3pct():
    fresh()
    pos = _buy_one(price=10000)
    assert pos["entry_price"] == 10000
    trader._price_fn = lambda code, market=None: 9700          # -3.00%
    acts = trader._sell_pass(at(10, 0))
    assert len(acts) == 1 and "손절" in acts[0]["why"], acts
    snap = trader.snapshot()
    assert snap["count"] == 0
    assert snap["today"]["realized"] == -3000, snap["today"]
    assert snap["paper"]["cash"] > 0
    sell = [e for e in snap["log"] if e["side"] == "sell"][0]
    assert sell["ret"] == -3.0 and sell["pnl"] == -3000
    print("  ✓ -3% 손절 → 가상 매도 · 실현손익 -3,000원")


def test_no_stop_loss_above_line():
    fresh()
    _buy_one(price=10000)
    trader._price_fn = lambda code, market=None: 9750          # -2.5%
    assert trader._sell_pass(at(10, 0)) == []
    assert trader.snapshot()["count"] == 1
    print("  ✓ -2.5% 는 아직 손절 아님")


def test_eod_exit_and_domino_overnight():
    fresh()
    _buy_one(price=10000, domino=("10_5", "15_10"))            # 도미노 2/4
    # 기본값(다음날 보유 OFF) → 15:15 이후 청산
    acts = trader._sell_pass(at(15, 16))
    assert len(acts) == 1 and acts[0]["why"] == "장마감 청산", acts
    assert trader.snapshot()["count"] == 0

    fresh(hold_domino_overnight=True)
    pos = _buy_one(price=10000, domino=("10_5", "15_10"))
    assert pos["domino"] == 2
    assert trader._sell_pass(at(15, 16)) == [], "도미노 2+ & 다음날 보유면 청산 안 함"
    assert trader.snapshot()["count"] == 1

    fresh(hold_domino_overnight=True)
    _buy_one(price=10000, domino=("15_10",))                   # 도미노 1/4
    acts = trader._sell_pass(at(15, 16))
    assert len(acts) == 1, "도미노가 1개뿐이면 다음날 보유 설정이어도 청산"
    print("  ✓ 15:15 장마감 청산 · 🔗 도미노 2+ 만 다음날 보유")


def test_daily_loss_limit_auto_off():
    fresh(budget_per_stock=100000, daily_loss_limit=-3000)
    _buy_one(price=10000, domino=())                            # 10주 = 10만원
    trader._price_fn = lambda code, market=None: 9600           # -4% → -4,000원
    acts = trader._sell_pass(at(11, 0))
    assert len(acts) == 1
    snap = trader.snapshot()
    assert snap["enabled"] is False, "일일 손실한도 도달 → 자동 OFF"
    assert "손실한도" in snap["off_reason"]
    assert any(e.get("auto") for e in snap["log"] if e["side"] == "off")
    print("  ✓ 일일 손실한도(-3,000원) 도달 → 자동 OFF · 사유 기록")


# --------------------------------------------------------------------- 5) 실전
class FakeResp:
    def __init__(self, payload, status=200, headers=None):
        self._p = payload
        self.status_code = status
        self.headers = headers or {}
        self.text = json.dumps(payload, ensure_ascii=False)

    def json(self):
        return self._p


class FakeSess:
    """키움 HTTP 세션 대역 — 실제 요청 본문·헤더를 기록한다."""

    def __init__(self, routes):
        self.routes = routes        # [(url_suffix, fn(body, headers) -> FakeResp)]
        self.calls = []

    def post(self, url, json=None, headers=None, timeout=None):
        self.calls.append({"url": url, "body": json or {}, "headers": headers or {}})
        for suffix, fn in self.routes:
            if str(url).endswith(suffix):
                return fn(json or {}, headers or {})
        return FakeResp({"return_code": 404, "return_msg": "no route"}, 404)

    def of(self, api_id):
        return [c for c in self.calls if c["headers"].get("api-id") == api_id]


def fake_client(routes):
    c = kiwoom.Client("app-key", "secret-key")
    sess = FakeSess(routes)
    c._tl.s = sess                      # 토큰 요청도 같은 가짜 세션으로
    c._token, c._exp = "T", 9e9          # 토큰 발급 생략
    return c, sess


TOKEN_ROUTE = ("/oauth2/token",
               lambda body, hdr: FakeResp({"return_code": 0, "token": "T",
                                           "expires_dt": "20991231235959"}))


def test_kiwoom_account_and_orders_mock():
    """kt00004 · kt10000 · kt10001 — 경로·api-id·본문 규격까지 확인."""
    def acnt(body, hdr):
        assert body["qry_tp"] == "0" and body["dmst_stex_tp"] == "KRX", body
        return FakeResp({
            "return_code": 0, "acnt_nm": "김규봉",
            "entr": "000000000500000",
            "prsm_dpst_aset_amt": "000000000512345",
            "tot_est_amt": "000000000012345",
            "stk_acnt_evlt_prst": [
                {"stk_cd": "A005930", "stk_nm": "삼성전자", "rmnd_qty": "000000000000010",
                 "avg_prc": "000000000071000", "cur_prc": "000000000072000",
                 "evlt_amt": "000000000720000", "pl_rt": "1.41"},
                {"stk_cd": "A000660", "stk_nm": "SK하이닉스", "rmnd_qty": "000000000000000",
                 "avg_prc": "0", "cur_prc": "0", "evlt_amt": "0", "pl_rt": "0.00"},
            ]})

    def order(expect_id):
        def _fn(body, hdr):
            assert body["dmst_stex_tp"] == "KRX"
            assert body["ord_uv"] == "" and body["trde_tp"] == "3", body
            assert body["cond_uv"] == ""
            assert isinstance(body["ord_qty"], str)
            return FakeResp({"return_code": 0, "ord_no": "0000455",
                             "return_msg": "KRX 매수주문이 완료되었습니다"})
        return _fn

    c, sess = fake_client([TOKEN_ROUTE,
                           ("/api/dostk/acnt", acnt),
                           ("/api/dostk/ordr", order("kt10000"))])

    # --- 계좌(kt00004) ---
    fresh()
    trader.setup(client_factory=lambda: c)
    acct = trader.test_account()
    calls = sess.of("kt00004")
    assert len(calls) == 1 and calls[0]["url"].endswith("/api/dostk/acnt"), calls
    assert acct["entr"] == 500000 and acct["prsm_dpst_aset_amt"] == 512345
    assert len(acct["holdings"]) == 1, "보유수량 0 종목은 빼고"
    h = acct["holdings"][0]
    assert h["code"] == "005930" and h["qty"] == 10 and h["avg_price"] == 71000
    assert h["pl_rt"] == 1.41

    # --- 매수(kt10000) / 매도(kt10001) ---
    c2, sess2 = fake_client([TOKEN_ROUTE, ("/api/dostk/ordr", order("kt10000"))])
    assert c2.buy_market("005930", 10) == "0000455"
    buy = sess2.of("kt10000")
    assert len(buy) == 1 and buy[0]["body"]["stk_cd"] == "005930"
    assert buy[0]["body"]["ord_qty"] == "10"

    c3, sess3 = fake_client([TOKEN_ROUTE, ("/api/dostk/ordr", order("kt10001"))])
    assert c3.sell_market("005930", 3) == "0000455"
    sell = sess3.of("kt10001")
    assert len(sell) == 1 and sell[0]["body"]["ord_qty"] == "3"

    # --- 거부·주문번호 없음은 KiwoomError ---
    c4, _s4 = fake_client([TOKEN_ROUTE,
                           ("/api/dostk/ordr",
                            lambda b, h: FakeResp({"return_code": 5,
                                                   "return_msg": "주문가능금액이 부족합니다"}))])
    try:
        c4.buy_market("005930", 1)
        raise AssertionError("주문 거부인데 예외가 안 났어요")
    except kiwoom.KiwoomError as e:
        assert "주문가능금액" in str(e)

    c5, _s5 = fake_client([TOKEN_ROUTE,
                           ("/api/dostk/ordr", lambda b, h: FakeResp({"return_code": 0,
                                                                      "ord_no": ""}))])
    try:
        c5.buy_market("005930", 1)
        raise AssertionError("주문번호가 없는데 예외가 안 났어요")
    except kiwoom.KiwoomError:
        pass
    print("  ✓ kt00004/kt10000/kt10001 규격 · 거부·주문번호 없음 → KiwoomError")


def test_live_order_error_turns_off():
    fresh()
    pin = live_on()

    class BadClient:
        def buy_market(self, code, qty, dmst_stex_tp="KRX"):
            raise kiwoom.KiwoomError("주문가능금액이 부족합니다")

        def sell_market(self, *a, **k):
            raise kiwoom.KiwoomError("매도 실패")

    trader._client_factory = lambda: BadClient()
    hooks(res=ultra_res())
    on(pin=pin)
    acts = trader._buy_pass(at(9, 30))
    assert acts == []
    snap = trader.snapshot()
    assert snap["enabled"] is False, "실전 주문 오류 → 즉시 자동 OFF"
    assert snap["count"] == 0
    assert "주문 오류" in snap["off_reason"]
    assert any(e["side"] == "error" for e in snap["log"])
    print("  ✓ 실전 매수 오류 → 즉시 자동 OFF · 오류 로그")


def test_live_buy_then_sell():
    """실전 모드: 주문번호가 포지션·로그에 남고, 손절도 매도 주문으로 나간다."""
    fresh()
    sold = []

    class OkClient:
        def buy_market(self, code, qty, dmst_stex_tp="KRX"):
            return "0000123"

        def sell_market(self, code, qty, dmst_stex_tp="KRX"):
            sold.append((code, qty))
            return "0000124"

    trader._client_factory = lambda: OkClient()
    pin = live_on()
    hooks(res=ultra_res(price=10000))
    on(pin=pin)
    trader._buy_pass(at(9, 30))
    pos = trader.snapshot()["positions"][0]
    assert pos["mode"] == "live" and pos["ord_no"] == "0000123"
    trader._price_fn = lambda code, market=None: 9500
    acts = trader._sell_pass(at(10, 0))
    assert len(acts) == 1 and sold == [("000001", pos["qty"])]
    assert trader.snapshot()["count"] == 0
    print("  ✓ 실전 모드 주문번호 기록 · 손절은 시장가 매도 주문")


# --------------------------------------------------------------------- 6) 긴급
def test_flatten_sells_all_and_off():
    fresh(budget_per_stock=100000, max_positions=2)
    hooks(cands=[cand("000001"), cand("000002")], res=ultra_res(price=10000))
    on()
    trader._buy_pass(at(9, 30))
    assert trader.snapshot()["count"] == 2, "2종목 보유 상태에서"
    trader._price_fn = lambda code, market=None: 10100
    out = trader.flatten()
    assert out["ok"] and len(out["sold"]) == 2 and out["left"] == 0
    snap = trader.snapshot()
    assert snap["enabled"] is False and snap["count"] == 0
    assert snap["today"]["realized"] == 2000, snap["today"]     # (10100-10000)*10*2
    print("  ✓ 🚨 긴급 전체 청산 → 2종목 매도 후 OFF")


def test_flatten_keep_domino2():
    """keep_domino2=True — 도미노 2개 이상은 남기고 0~1개만 매도 + OFF."""
    fresh(budget_per_stock=100000, max_positions=3)
    trader._candidates_fn = lambda: [cand("000001"), cand("000002"), cand("000003")]
    trader._price_fn = lambda code, market=None: 10000
    dom = {"000001": ("10_5", "15_10", "30_15"),     # 도미노 3/4
           "000002": ("10_5",),                       # 1/4
           "000003": ("10_5", "15_10")}                # 2/4
    trader._scan_fn = lambda code, market: ultra_res(price=10000, domino_tfs=dom[code])
    on()
    trader._buy_pass(at(9, 30))
    snap = trader.snapshot()
    assert snap["count"] == 3, snap["count"]
    assert {p["code"]: p["domino"] for p in snap["positions"]} == {
        "000001": 3, "000002": 1, "000003": 2}

    trader._price_fn = lambda code, market=None: 10100
    out = trader.flatten(keep_domino2=True)
    assert out["ok"] is True
    assert [a["code"] for a in out["sold"]] == ["000002"], out["sold"]
    assert sorted(k["code"] for k in out["kept"]) == ["000001", "000003"], out["kept"]
    snap = trader.snapshot()
    assert snap["enabled"] is False, "남기는 종목이 있어도 자동매매는 OFF"
    assert sorted(p["code"] for p in snap["positions"]) == ["000001", "000003"]
    assert "도미노 2+" in snap["note"], snap["note"]
    assert snap["today"]["realized"] == 1000, snap["today"]     # (10100-10000)*10

    out2 = trader.flatten()                                   # 옵션 없이는 남은 것까지 전량
    assert sorted(a["code"] for a in out2["sold"]) == ["000001", "000003"]
    assert out2["left"] == 0 and out2["kept"] == []
    print("  ✓ 긴급 청산 keep_domino2 — 도미노 2+ 2종목 유지 · 1종목만 매도 · OFF")


# --------------------------------------------------------------------- 7) 🔐 PIN
def test_pin_not_configured_blocks_live():
    """PIN 이 없으면 실전 전환·실전 가동·실전 설정 변경은 서버가 403 으로 막는다."""
    fresh()
    snap = trader.snapshot()
    assert snap["pin_configured"] is False
    try:
        trader.set_mode("live")
        raise AssertionError("PIN 없이 실전이 열렸어요")
    except trader.PinError as e:
        assert e.status == 403 and "실전 잠금 PIN을 먼저 설정하세요" in e.message, e.message
    try:
        trader.set_enabled(True, mode="live")
        raise AssertionError("PIN 없이 실전 가동이 됐어요")
    except trader.PinError as e:
        assert e.status == 403
    assert trader.snapshot()["mode"] == "paper"

    # 예전 버전에서 모드를 live 로 두고 쓰던 서버를 이 버전으로 올린 상황도 실전 동작은 막힌다
    trader._state()["mode"] = "live"
    trader._save()
    for call in (lambda: trader.set_enabled(True),
                 lambda: trader.update_settings({"budget_per_stock": 200000})):
        try:
            call()
            raise AssertionError("PIN 없이 실전이 열렸어요")
        except trader.PinError as e:
            assert e.status == 403 and "실전 잠금 PIN을 먼저 설정하세요" in e.message, e.message
    snap = trader.snapshot()
    assert snap["enabled"] is False
    assert snap["settings"]["budget_per_stock"] == 100000
    print("  ✓ PIN 미설정 → 실전 전환·실전 가동·실전 설정 변경 403 차단")


def test_pin_stored_hashed_only():
    """PIN 은 솔트 + SHA-256 해시로만 저장되고 상태 API 에는 bool 만 나간다."""
    fresh()
    out = trader.set_pin(PIN)
    assert out["ok"] is True and out["changed"] is False
    assert trader.pin_configured() is True
    snap = trader.snapshot()
    assert snap["pin_configured"] is True
    body = json.dumps(snap, ensure_ascii=False)
    assert PIN not in body and "pin_hash" not in body and "pin_salt" not in body, body[:300]
    raw = open(trader.store_path(), encoding="utf-8").read()
    assert PIN not in raw, "평문 PIN 이 파일에 남으면 안 됨"
    sec = json.load(open(trader.store_path(), encoding="utf-8"))["security"]
    assert len(sec["pin_salt"]) >= 16 and len(sec["pin_hash"]) == 64
    assert sec["pin_hash"] != sec["pin_salt"] and sec["pin_set_at"]
    print("  ✓ PIN = 솔트 + SHA-256 해시로만 저장 · 상태 API 는 pin_configured bool 만")


def test_pin_format_rejected():
    fresh()
    for bad in ("", "123", "1234567890123", "12 34", "12-34", None):
        try:
            trader.set_pin(bad)
            raise AssertionError(f"잘못된 PIN 이 통과했어요: {bad!r}")
        except trader.PinError as e:
            assert e.status == 400
    assert trader.pin_configured() is False
    trader.set_pin("a1b2")                      # 문자 섮인 4자리 OK
    assert trader.pin_configured() is True
    print("  ✓ PIN 은 4~12자리 숫자·영문만 (그 외 400)")


def test_wrong_pin_and_lockout():
    """출린 PIN 은 403, 5회 연속이면 60초 잠금(그 동안 정확한 PIN 도 거부)."""
    fresh()
    trader.set_pin(PIN)
    for i in range(4):
        try:
            trader.set_mode("live", pin="0000")
            raise AssertionError("출린 PIN 이 통과됐어요")
        except trader.PinError as e:
            assert e.status == 403 and "PIN이 맞지 않습니다" in e.message, (i, e.message)
        assert trader.snapshot()["mode"] == "paper"
    try:
        trader.set_mode("live", pin="0000")          # 5회째 → 잠금
        raise AssertionError("5회째에 잠기지 않았어요")
    except trader.PinError as e:
        assert e.status == 429 and "5회" in e.message, e.message
    try:
        trader.set_mode("live", pin=PIN)             # 잠금 중엔 정확한 PIN 도 거부
        raise AssertionError("잠금 중인데 통과됐어요")
    except trader.PinError as e:
        assert e.status == 429 and "초" in e.message, e.message
    old, trader.PIN_LOCK_S = trader.PIN_LOCK_S, 1
    try:
        trader._sec()["pin_lock_until"] = time.time() - 1        # 잠금이 풀린 상황
        trader._save()
        assert trader.set_mode("live", pin=PIN)["mode"] == "live"
    finally:
        trader.PIN_LOCK_S = old
    print("  ✓ 출린 PIN 403 · 5회 실패 60초 잠금 · 잠금 풀린 뒤 정확한 PIN 통과")


def test_live_transition_and_on_with_pin():
    """정확한 PIN 이면 실전 전환·실전 ON 이 되고, 끄기는 PIN 없이 된다."""
    fresh()
    trader.set_pin(PIN)
    assert trader.set_mode("live", pin=PIN)["mode"] == "live"
    snap = trader.set_enabled(True, pin=PIN)
    assert snap["enabled"] is True and snap["mode"] == "live"
    assert trader.set_enabled(False)["enabled"] is False         # 끄기는 PIN 불필요
    try:
        trader.set_enabled(True)                                # 다시 켜기는 PIN 필요
        raise AssertionError("PIN 없이 실전 가동이 됐어요")
    except trader.PinError as e:
        assert e.status == 403
    assert trader.snapshot()["enabled"] is False
    assert trader.set_mode("paper")["mode"] == "paper"           # 가상 복귀도 PIN 불필요
    assert trader.set_enabled(True)["enabled"] is True            # 가상 가동은 PIN 불필요
    print("  ✓ PIN 으로 실전 전환·ON · 끄기·가상 복귀·가상 가동은 PIN 없이")


def test_live_settings_change_needs_pin():
    fresh()
    trader.set_pin(PIN)
    trader.set_mode("live", pin=PIN)
    for patch in ({"budget_per_stock": 200000}, {"max_positions": 5}, {"stop_pct": -5}):
        try:
            trader.update_settings(patch)
            raise AssertionError(f"PIN 없이 실전 설정이 바뀌었어요: {patch}")
        except trader.PinError as e:
            assert e.status == 403
    assert trader.settings()["budget_per_stock"] == 100000
    s = trader.update_settings({"budget_per_stock": 200000, "stop_pct": -5}, pin=PIN)
    assert s["budget_per_stock"] == 200000 and s["stop_pct"] == -5.0
    trader.set_mode("paper")
    assert trader.update_settings({"budget_per_stock": 150000})["budget_per_stock"] == 150000
    print("  ✓ 실전 상태 설정 변경은 PIN 필수 · 가상에서는 PIN 없이 저장")


def test_flatten_and_off_without_pin_in_live():
    """비상 시 바로 멈출 수 있게 — 실전 가동 중에도 OFF·긴급 청산은 PIN 없이."""
    fresh(max_positions=2)
    hooks(cands=[cand("000001"), cand("000002")], res=ultra_res(price=10000))
    on()                                                       # 🧪 가상으로 먼저 매수해 두고
    trader._buy_pass(at(9, 30))
    pin = live_on()                                            # 💰 실전으로 넘어간 상태
    snap = trader.snapshot()
    assert snap["mode"] == "live" and snap["enabled"] is True and snap["count"] == 2
    out = trader.flatten(keep_domino2=True)                    # 도미노 2/4 → 둘 다 남김
    assert out["ok"] and out["sold"] == [] and out["left"] == 2
    assert trader.snapshot()["enabled"] is False
    out2 = trader.flatten()                                    # 옵션 없으면 전량
    assert len(out2["sold"]) == 2 and out2["left"] == 0
    assert pin  # PIN 을 한 번도 요구하지 않았다
    print("  ✓ 실전 가동 중에도 OFF·🚨 긴급 청산(옵션 무관)은 PIN 없이")


def test_pin_change():
    """PIN 변경 — old_pin 검증이 필요하고, 바꾸면 옛 PIN 은 통하지 않는다."""
    fresh()
    trader.set_pin(PIN)
    try:
        trader.set_pin("5678")
        raise AssertionError("old_pin 없이 PIN 이 바뀌었어요")
    except trader.PinError as e:
        assert e.status == 400
    try:
        trader.set_pin("5678", old_pin="9999")
        raise AssertionError("출린 old_pin 인데 바뀌었어요")
    except trader.PinError as e:
        assert e.status == 403
    out = trader.set_pin("5678", old_pin=PIN)
    assert out["changed"] is True and trader.pin_configured() is True
    try:
        trader.set_mode("live", pin=PIN)
        raise AssertionError("옛 PIN 이 통과됐어요")
    except trader.PinError as e:
        assert e.status == 403
    assert trader.set_mode("live", pin="5678")["mode"] == "live"
    assert trader.set_pin("5678", old_pin="5678")["changed"] is True
    print("  ✓ PIN 변경은 old_pin 검증 필수 · 바꾸면 옛 PIN 폐기")


def test_entry_start_0800_paper_buys_live_waits():
    """매수 시작 08:00 — 🧪 가상은 08:00부터 매수, 💰 실전은 KRX 09:00 전 대기."""
    class OkClient:
        def buy_market(self, code, qty, dmst_stex_tp="KRX"):
            return "0000999"

        def sell_market(self, code, qty, dmst_stex_tp="KRX"):
            return "0001000"

    # ① 🧪 가상: 08:10 에도 매수
    fresh(entry_start="08:00")
    assert trader.settings()["entry_start"] == "08:00"
    hooks(res=ultra_res(price=10000))
    on()
    acts = trader._buy_pass(at(8, 10))
    assert len(acts) == 1, "가상은 08:00부터 매매해야 한다"
    assert trader.snapshot()["count"] == 1

    # ② 💰 실전: 08:10 은 주문 없이 대기 + 로그, 09:00 부터 매수
    fresh(entry_start="08:00")
    trader._client_factory = lambda: OkClient()
    pin = live_on()
    hooks(res=ultra_res(price=10000))
    trader.set_enabled(True, pin=pin)
    assert trader._buy_pass(at(8, 10)) == [], "실전은 09:00 전에 주문하지 않는다"
    snap = trader.snapshot()
    assert snap["count"] == 0 and snap["mode"] == "live"
    assert "KRX 정규장 09:00~ 대기" in snap["note"], snap["note"]
    waits = [e for e in snap["log"] if e.get("side") == "wait"]
    assert len(waits) == 1 and "KRX 정규장 09:00~ 대기" in waits[0]["why"], waits
    trader._buy_pass(at(8, 20))                       # 같은 날 두 번째 회차
    assert len([e for e in trader.snapshot()["log"] if e.get("side") == "wait"]) == 1, \
        "대기 로그는 하루 한 번만"
    acts = trader._buy_pass(at(9, 1))
    assert len(acts) == 1, "09:00 이후에는 실전 매수도 나간다"
    assert trader.snapshot()["count"] == 1
    print("  ✓ entry_start=08:00 — 🧪 가상 08:00 매수 · 💰 실전 09:00 전 대기(로그) 후 매수")


def test_pin_survives_reload():
    """서버가 다시 시작해도 PIN 해시는 남고, 자동매매는 여전히 OFF."""
    fresh()
    trader.set_pin(PIN)
    trader.set_mode("live", pin=PIN)
    trader.set_enabled(True, pin=PIN)
    trader.reload()
    snap = trader.snapshot()
    assert snap["pin_configured"] is True
    assert snap["mode"] == "live" and snap["enabled"] is False
    assert trader.set_enabled(True, pin=PIN)["enabled"] is True
    print("  ✓ PIN 해시는 재시작 뒤에도 남고 자동매매는 OFF")


def test_reset_paper():
    fresh()
    _buy_one(price=10000)
    trader.set_enabled(False)
    out = trader.reset_paper()
    assert out["ok"] and out["cleared"] == 1
    snap = trader.snapshot()
    assert snap["count"] == 0 and snap["paper"]["cash"] == snap["paper"]["start"]
    trader.set_enabled(True)
    out2 = trader.reset_paper()
    assert out2["ok"] is False, "가동 중에는 초기화 금지"
    print("  ✓ 🧪 가상 계좌 초기화 · 가동 중엔 거부")


def test_settings_survive_reload_and_off_on_restart():
    fresh(budget_per_stock=200000, stop_pct=-2.0, hold_domino_overnight=True)
    trader.set_enabled(True)
    trader._candidates_fn = None
    trader.reload()                                  # 서버 재시작과 같은 상황
    snap = trader.snapshot()
    assert snap["settings"]["budget_per_stock"] == 200000
    assert snap["settings"]["stop_pct"] == -2.0
    assert snap["settings"]["hold_domino_overnight"] is True
    assert snap["enabled"] is False, "재시작 뒤에는 반드시 OFF"
    assert "다시 시작" in snap["off_reason"]
    print("  ✓ 설정은 남고 재시작 뒤 자동매매는 OFF")


# --------------------------------------------------------------------- 8) 📈 롤링

def test_rolling_breakeven_sequence():
    """+4.9% 미활성 → +6.0% 활성 → +4.5% 유지 → +4.0% 익절 매도."""
    fresh()
    _buy_one(price=10000)                                     # 10주 = 10만원

    def px(p):
        trader._price_fn = lambda code, market=None: p

    px(10490)                                                 # +4.9%
    assert trader._sell_pass(at(10, 0)) == []
    p = trader.snapshot()["positions"][0]
    assert p["rolling_active"] is False and p["peak_pct"] == 4.9, p

    px(10600)                                                 # +6.0% → 롤링 시작
    assert trader._sell_pass(at(10, 1)) == []
    p = trader.snapshot()["positions"][0]
    assert p["rolling_active"] is True and p["peak_pct"] == 6.0, p
    assert p["rolling_line"] == 4.0, p
    rolled = [e for e in trader.snapshot()["log"] if e["side"] == "rolling"]
    assert len(rolled) == 1 and "롤링 시작" in rolled[0]["why"], rolled

    px(10450)                                                 # +4.5% — 청산선 위
    assert trader._sell_pass(at(10, 2)) == [], "청산선(+4.0%) 위에서는 들고 간다"
    assert trader.snapshot()["positions"][0]["peak_pct"] == 6.0

    px(10400)                                                 # +4.0% → 익절
    acts = trader._sell_pass(at(10, 3))
    assert len(acts) == 1 and "롤링" in acts[0]["why"], acts
    snap = trader.snapshot()
    assert snap["count"] == 0
    assert snap["today"]["realized"] == 4000, snap["today"]
    print("  ✓ +4.9% 미활성 → +6.0% 활성(청산선 +4.0%) → +4.5% 유지 → +4.0% 롤링 익절")


def test_rolling_peak_keeps_rising():
    """고점이 더 올라가면 청산선도 같이 올라간다(고점 +8.5% → +6.5%)."""
    fresh()
    _buy_one(price=10000)
    trader._price_fn = lambda code, market=None: 10600
    trader._sell_pass(at(10, 0))
    trader._price_fn = lambda code, market=None: 10850
    trader._sell_pass(at(10, 1))
    p = trader.snapshot()["positions"][0]
    assert p["peak_pct"] == 8.5 and p["rolling_line"] == 6.5, p
    trader._price_fn = lambda code, market=None: 10800           # +8.0% — 아직
    assert trader._sell_pass(at(10, 2)) == []
    trader._price_fn = lambda code, market=None: 10650           # +6.5% — 청산선
    acts = trader._sell_pass(at(10, 3))
    assert len(acts) == 1 and "고점 +8.50%" in acts[0]["why"], acts
    print("  ✓ 고점 갱신 +8.5% → 청산선 +6.5% · +6.5% 에서 익절")


def test_rolling_disabled_when_trigger_zero():
    fresh(rolling_trigger_pct=0)
    _buy_one(price=10000)
    for p in (10800, 10400, 10200):
        trader._price_fn = lambda code, market=None, _p=p: _p
        assert trader._sell_pass(at(10, 0)) == [], "롤링 시작 0 = 롤링 끔"
    snap = trader.snapshot()
    assert snap["count"] == 1 and snap["positions"][0]["rolling_active"] is False
    print("  ✓ rolling_trigger_pct=0 — 롤링 익절 끔(손절·장마감만)")


# --------------------------------------------------------------------- 9) ⏸️ 매수만 정지

def test_pause_new_buys_skips_buy_but_keeps_stop_loss():
    fresh()
    hooks(cands=[cand("000001")], res=ultra_res(price=10000))
    on()
    assert len(trader._buy_pass(at(9, 30))) == 1
    snap = trader.set_pause(True)
    assert snap["enabled"] is True and snap["paused"] is True, snap["note"]
    assert snap["engine"]["paused"] is True

    trader._candidates_fn = lambda: [cand("000009")]          # 새 후보가 와도
    assert trader._buy_pass(at(9, 35)) == [], "신규 매수만 정지 → 매수 안 함"
    assert trader.snapshot()["count"] == 1
    assert any(e["side"] == "pause" for e in trader.snapshot()["log"])

    trader._price_fn = lambda code, market=None: 9700           # -3%
    acts = trader._sell_pass(at(10, 0))
    assert len(acts) == 1 and "손절" in acts[0]["why"], acts
    snap = trader.snapshot()
    assert snap["count"] == 0 and snap["paused"] is True, "감시는 매도 뒤에도 계속"

    assert trader.set_pause(False)["paused"] is False            # 🧪 가상 재개는 PIN 없이
    print("  ✓ ⏸️ 매수만 정지 — 매수 건너뜀 · 손절 감시 계속 · 가상 재개는 PIN 없이")


def test_pause_keeps_rolling_exit():
    fresh()
    _buy_one(price=10000)
    trader.set_pause(True)
    trader._price_fn = lambda code, market=None: 10600
    trader._sell_pass(at(10, 0))
    p = trader.snapshot()["positions"][0]
    assert p["rolling_active"] is True
    trader._price_fn = lambda code, market=None: 10350           # +3.5% < +4.0%
    acts = trader._sell_pass(at(10, 1))
    assert len(acts) == 1 and "롤링" in acts[0]["why"], acts
    print("  ✓ 매수 정지 중에도 📈 롤링 익절은 그대로 돌아간다")


def test_pause_reset_by_main_switch():
    fresh()
    _buy_one(price=10000)
    trader.set_pause(True)
    assert trader.snapshot()["paused"] is True
    trader.set_enabled(False)
    snap = trader.snapshot()
    assert snap["enabled"] is False and snap["paused"] is False, "OFF 면 매수 정지도 풀린다"
    trader.set_pause(True)                                       # OFF 상태에서 감시만 켜기
    snap = trader.snapshot()
    assert snap["enabled"] is True and snap["paused"] is True
    trader.set_enabled(True)                                     # 완전 가동 = 매수 재개
    snap = trader.snapshot()
    assert snap["enabled"] is True and snap["paused"] is False
    print("  ✓ OFF → 매수 정지 해제 · OFF에서 감시만 켜기 가능 · 다시 ON 은 매수 재개")


def test_pause_live_resume_needs_pin():
    fresh()
    hooks(res=ultra_res(price=10000))
    on()
    trader._buy_pass(at(9, 30))
    pin = live_on()                                              # 💰 실전으로 전환
    assert trader.snapshot()["enabled"] is True
    assert trader.set_pause(True)["paused"] is True              # 정지는 PIN 없이
    try:
        trader.set_pause(False)
        raise AssertionError("PIN 없이 실전 매수가 재개됐어요")
    except trader.PinError as e:
        assert e.status == 403
    assert trader.snapshot()["paused"] is True
    assert trader.set_pause(False, pin=pin)["paused"] is False

    trader.set_enabled(False)
    try:
        trader.set_pause(True)                                   # 실전에서 감시 엔진 새로 켜기
        raise AssertionError("PIN 없이 실전 감시가 켜졌어요")
    except trader.PinError as e:
        assert e.status == 403
    snap = trader.set_pause(True, pin=pin)
    assert snap["enabled"] is True and snap["paused"] is True
    print("  ✓ 실전: 매수 정지는 PIN 없이 · 매수 재개·감시 새로 켜기는 🔐 PIN")


# --------------------------------------------------------------------- 10) 긴급 청산 + 감시 유지

def test_flatten_keep_domino2_keep_monitor():
    fresh(max_positions=3)
    trader._candidates_fn = lambda: [cand("000001"), cand("000002"), cand("000003")]
    trader._price_fn = lambda code, market=None: 10000
    dom = {"000001": ("10_5", "15_10", "30_15"),     # 3/4
           "000002": ("10_5",),                       # 1/4
           "000003": ("10_5", "15_10")}                # 2/4
    trader._scan_fn = lambda code, market: ultra_res(price=10000, domino_tfs=dom[code])
    on()
    trader._buy_pass(at(9, 30))
    assert trader.snapshot()["count"] == 3

    trader._price_fn = lambda code, market=None: 10100
    out = trader.flatten(keep_domino2=True, keep_monitor=True)
    assert out["ok"] and [a["code"] for a in out["sold"]] == ["000002"], out["sold"]
    assert out["enabled"] is True and out["paused"] is True, out
    snap = trader.snapshot()
    assert snap["enabled"] is True and snap["paused"] is True
    assert sorted(p["code"] for p in snap["positions"]) == ["000001", "000003"]
    assert "감시" in snap["note"], snap["note"]
    assert any(e["side"] == "pause" for e in snap["log"])

    trader._candidates_fn = lambda: [cand("000010")]            # 남았어도 신규 매수는 안 함
    assert trader._buy_pass(at(10, 0)) == []

    trader._price_fn = lambda code, market=None: 9700           # -3% → 둘 다 손절
    acts = trader._sell_pass(at(10, 5))
    assert len(acts) == 2 and all("손절" in a["why"] for a in acts), acts
    snap = trader.snapshot()
    assert snap["count"] == 0 and snap["enabled"] is True and snap["paused"] is True
    print("  ✓ 긴급 청산 keep_monitor — 도미노 2+ 2종목만 남기고 계속 감시 · 매수는 정지")


def test_flatten_keep_domino_no_monitor_is_off():
    fresh(max_positions=2)
    hooks(cands=[cand("000001"), cand("000003")], res=ultra_res(price=10000))
    on()
    trader._buy_pass(at(9, 30))
    out = trader.flatten(keep_domino2=True)                      # 감시 유지 없이 = 완전 OFF
    assert out["enabled"] is False and trader.snapshot()["enabled"] is False
    assert trader.snapshot()["paused"] is False
    print("  ✓ keep_monitor 없이 남긴 종목은 예전처럼 자동 감시 꺼짐(OFF)")


def test_rolling_settings_live_need_pin():
    fresh()
    trader.set_pin(PIN)
    trader.set_mode("live", pin=PIN)
    for patch in ({"rolling_trigger_pct": 6}, {"rolling_drop_pct": 1.5}):
        try:
            trader.update_settings(patch)
            raise AssertionError(f"PIN 없이 실전 롤링 설정이 바뀌었어요: {patch}")
        except trader.PinError as e:
            assert e.status == 403
    s = trader.update_settings({"rolling_trigger_pct": 6, "rolling_drop_pct": 1.5}, pin=PIN)
    assert s["rolling_trigger_pct"] == 6.0 and s["rolling_drop_pct"] == 1.5
    print("  ✓ 실전에서 📈 롤링 설정 변경도 🔐 PIN 필수")


def test_rolling_state_survives_reload():
    fresh()
    _buy_one(price=10000)
    trader._price_fn = lambda code, market=None: 10600
    trader._sell_pass(at(10, 0))
    trader.reload()
    p = trader.snapshot()["positions"][0]
    assert p["peak_pct"] == 6.0 and p["rolling_active"] is True, p
    print("  ✓ 고점(peak)·롤링 활성 상태는 서버 재시작 뒤에도 남는다")


# ------------------------------------------------- 15) 📡 실시간 탐색 현황·최근 스캔 로그

def test_scan_progress_after_cycle():
    fresh()
    hooks(cands=[cand("000001", "가짜종목"), cand("000002", "둘째종목"), cand("000003", "셋째종목")])
    real = trader._now
    try:
        trader._now = lambda: at(9, 30)
        on()
        trader._buy_pass(at(9, 30))
        p = trader.snapshot()["scan_progress"]
    finally:
        trader._now = real
    assert p["cycle_no"] == 1, p
    assert p["running"] is False
    assert p["total"] == 3 and p["done"] == 3, p
    assert p["pool_size"] == 3 and p["cursor"] == 0, p
    assert p["last_started_at"] and p["last_finished_at"], p
    assert "3종목 확인" in p["last_summary"], p
    assert p["today_scanned"] == 3, p
    assert p["state_kind"] == "waiting" and isinstance(p["next_buy_in_s"], int)
    assert p["current_name"] == "" and p["current_code"] == ""
    print("  ✓ 탐색이 끝나면 회차·진행·요약·누적 건수가 status 에 남는다")


def test_scan_progress_visible_during_scan():
    fresh(max_positions=5)
    seen = {}

    def _scan(code, market):
        if not seen:
            seen.update(trader.snapshot()["scan_progress"])
        return ultra_res()

    trader._candidates_fn = lambda: [cand("000001", "첫종목"), cand("000002", "둘째종목")]
    trader._scan_fn = _scan
    trader._price_fn = lambda code, market=None: 10000
    on()
    trader._buy_pass(at(9, 30))
    assert seen["running"] is True, seen
    assert seen["cycle_no"] == 1 and seen["total"] == 2, seen
    assert seen["done"] == 1, seen
    assert seen["current_code"] == "000001" and seen["current_name"] == "첫종목", seen
    assert seen["state_kind"] == "scanning" and "탐색 중" in seen["state_text"], seen
    print("  ✓ 훑는 도중에도 회차·현재 종목·진행률이 실시간으로 내려온다")


def test_scan_feed_pass_and_skip():
    fresh(max_positions=5)
    good = cand("000001", "삼성전자")
    bad = cand("000002", "약한종목")

    def _scan(code, market):
        if code == "000001":
            return ultra_res(price=10000)
        r = ultra_res(price=10000)
        for key, _lab, _h, _l in engine.TF_SPECS:      # 돌파·역배열 전부 지움 → 제외
            r[key] = {"hits": [], "htf_align": None}
        return r

    trader._candidates_fn = lambda: [good, bad]
    trader._scan_fn = _scan
    trader._price_fn = lambda code, market=None: 10000
    on()
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1
    feed = trader.snapshot()["scan_feed"]
    assert len(feed) == 2, feed
    assert feed[0]["code"] == "000002" and feed[0]["result"] == "skip", feed
    assert feed[0]["reason"] == "짝선 돌파 없음", feed
    assert feed[1]["code"] == "000001" and feed[1]["result"] == "pass", feed
    assert "안전픽" in feed[1]["reason"], feed
    for e in feed:
        assert set(e) >= {"t", "code", "name", "result", "reason"}, e
        assert len(e["t"]) == 8 and e["t"].count(":") == 2, e
    print("  ✓ 스캔 로그에 시각·종목·통과/제외·사유가 최신순으로 쌓인다")


def test_scan_feed_capped_and_reasons():
    fresh(max_positions=5, scan_per_cycle=25)
    cs = [cand("%06d" % (100 + i), "종목%d" % i) for i in range(25)]

    def _scan(code, market):
        r = ultra_res(price=10000)
        r["tf_5_3"]["hits"] = [{"n": 11, "n2": 22}]
        for key, _lab, _h, _l in engine.TF_SPECS:
            if key != "tf_5_3":
                r[key] = {"hits": [], "htf_align": "fwd"}
        return r

    trader._candidates_fn = lambda: cs
    trader._scan_fn = _scan
    trader._price_fn = lambda code, market=None: 10000
    on()
    trader._buy_pass(at(9, 30))
    snap = trader.snapshot()
    assert len(snap["scan_feed"]) == trader.SCAN_FEED_MAX == 20, len(snap["scan_feed"])
    assert snap["scan_progress"]["today_scanned"] == 25
    assert "역배열 아님" in snap["scan_feed"][0]["reason"], snap["scan_feed"][0]
    print("  ✓ 스캔 로그는 최근 20건까지만 · 제외 사유가 사람 말로 나온다")


def test_scan_state_off_outside_paused():
    fresh()
    p = trader.snapshot()["scan_progress"]
    assert p["state_kind"] == "off" and p["state_text"] == "OFF", p
    assert p["next_buy_in_s"] is None

    hooks()
    real = trader._now
    try:
        trader._now = lambda: at(8, 10)                       # 09:15 이전
        trader.set_enabled(True)
        trader._last_buy_at = 0.0
        p = trader.snapshot()["scan_progress"]
        assert p["state_kind"] == "outside" and "매수 시간 외" in p["state_text"], p

        trader.set_pause(True)                                # ⏸️ 신규 매수만 정지
        p = trader.snapshot()["scan_progress"]
        assert p["state_kind"] == "paused" and "정지" in p["state_text"], p

        trader.set_pause(False)                               # ▶️ 재개 → 다음 탐색 카운트다운
        trader._now = lambda: at(10, 0)
        trader._last_buy_at = time.time() - 60                # 60초 전에 시작했으면 180-60
        p = trader.snapshot()["scan_progress"]
        assert p["state_kind"] == "waiting", p
        assert 115 <= p["next_buy_in_s"] <= 120, p
        assert "다음 탐색까지" in p["state_text"], p
    finally:
        trader._now = real
    print("  ✓ OFF · 매수 시간 외 · 신규 매수 정지 · 대기(다음 탐색 남은 초)가 구분된다")


def main():
    tests = [v for k, v in sorted(globals().items())
             if k.startswith("test_") and callable(v)]
    for t in tests:
        print(f"\n▶ {t.__name__}")
        t()
    print(f"\n✅ 자동매매 테스트 {len(tests)}개 모두 통과")


if __name__ == "__main__":
    main()
