"""🧾 키움 수수료·세금 일치 + ✅ 오늘 매도 완료 창 — 단위 테스트.

2026-12-18 김규봉님 캡처(키움 영웅문 평가손익)와 1원까지 맞추는 세후 계산을 검증한다.
  · 매수 수수료 0.015% (10원 미만 절사) · 매도 수수료 0.015% (10원 미만 절사)
  · 매도 제세금 0.20% (매도금액 − 매도수수료, 원 미만 절사)
  · 실측 ① LIG디펜스앤에어로스페이스 400,000→399,500 (1주)  = −1,408원 / −0.35%
  · 실측 ② 이뮨온시아 499,020(2,772.33×180)→505,800(2,810) = +5,629원 / +1.13%
그리고 **매매 판단 `_ret()` 은 세전 그대로** 인지(백테스트·타점 불변), 보유 현황(`_pos_view`)·
매도 기록(`_exit`)·`snapshot()` 실현손익·화면 카드(`✅ 오늘 매도 완료`)까지 확인한다.

실행:  python3 tests/test_kiwoom_fees.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-fees-"))
os.environ["KIWOOM_API_GAP"] = "0.05"

import engine  # noqa: E402
import monitor  # noqa: E402
import trader  # noqa: E402

KST = engine.KST
trader.AUTOLOOP = False


# --------------------------------------------------------------------- 도우미
def fresh(**settings):
    d = tempfile.mkdtemp(prefix="radar-fees-")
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


def at(hh, mm):
    now = trader._now()
    return now.replace(hour=hh, minute=mm, second=0, microsecond=0)


def ultra_res(price=10000):
    res = {"price": price, "prev_close": 9900, "daily_align": "rev",
           "daily_gap_pct": 2.0, "today_tv_eok": 12.0, "last_time": "09:30",
           "source": "test"}
    for key, _lab, _h, _l in engine.TF_SPECS:
        res[key] = {"hits": [], "htf_align": None, "htf_align_low": None,
                    "ema_align_low": None, "long5_align_low": None}
    res["tf_5_3"]["hits"] = [{"n": 11, "n2": 22}]
    res["tf_5_3"]["htf_align_low"] = "rev"
    res["tf_5_3"]["ema_align_low"] = "bear"
    res["tf_5_3"]["long5_align_low"] = "rev"
    for key in ("tf_15_10", "tf_30_15", "tf_60_30"):
        res[key]["htf_align"] = "rev"
    res["tf_10_5"]["hits"] = [{"n": 11, "n2": 22}]
    return res


def cand(code="000001", name="가짜종목"):
    return {"code": code, "name": name, "market": "KOSPI", "chg": 1.2,
            "tv": 1e11, "price": 10000}


def hooks(price=10000, res=None):
    cs = [cand()]
    r = res if isinstance(res, dict) else ultra_res(price=price)
    trader._candidates_fn = lambda: cs
    trader._scan_fn = lambda code, market: r
    trader._price_fn = lambda code, market=None: price


def buy_one(price=10000):
    hooks(price=price, res=ultra_res(price=price))
    trader.set_enabled(True)
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1, acts
    return trader.snapshot()["positions"][0]


# --------------------------------------------------------------------- 1) 계산식
def test_kiwoom_net_pnl_matches_capture():
    """키움 영웅문 캡처 실측 2건과 1원·0.01%p 까지 일치한다."""
    # ① LIG디펜스앤에어로스페이스 — 400,000원 1주 → 399,500원
    pnl, ret = trader._kiwoom_net_pnl(400000, 399500, 1)
    assert pnl == -1408, pnl
    assert round(ret, 2) == -0.35, ret
    #   매수 수수료 60(400,000×0.015%) · 매도 수수료 50(399,500×0.015%, 10원 절사)
    #   제세금 798((399,500−50)×0.20%, 원 절사) → 합 908 → −500 − 908 = −1,408
    assert trader._kiwoom_fee(400000, trader.BUY_FEE_RATE) == 60
    assert trader._kiwoom_fee(399500, trader.SELL_FEE_RATE) == 50

    # ② 이뮨온시아 — 매입금액 499,020(평단 2,772.33 × 180주) → 505,800(2,810 × 180주)
    entry = 499020 / 180
    pnl2, ret2 = trader._kiwoom_net_pnl(entry, 2810, 180)
    assert pnl2 == 5629, pnl2
    assert round(ret2, 2) == 1.13, ret2
    print("  ✓ LIG 400,000→399,500 = -1,408원/-0.35% · 이뮨온시아 = +5,629원/+1.13%")


def test_kiwoom_fee_rounding_rules():
    """수수료 10원 미만 절사 · 제세금 원 미만 절사 · 0/무효 입력은 0."""
    # 부동소수 함정: 400,000 × 0.00015 = 59.999999… 여도 Decimal 로 60 → 절사 60
    assert trader._kiwoom_fee(400000, 0.00015) == 60
    assert trader._kiwoom_fee(399999, 0.00015) == 50      # 59.99985 → 50
    assert trader._kiwoom_fee(60000, 0.00015) == 0        # 9원 → 10원 미만 절사 0
    assert trader._kiwoom_net_pnl(0, 10000, 10) == (0, 0.0)
    assert trader._kiwoom_net_pnl(10000, 0, 10) == (0, 0.0)
    assert trader._kiwoom_net_pnl(10000, 10000, 0) == (0, 0.0)
    # 본전(가격 동일)이어도 수수료·세금만큼은 마이너스 — 키움 평가손익과 같다
    pnl, ret = trader._kiwoom_net_pnl(10000, 10000, 10)
    assert pnl == -(10 + 10 + 199) and round(ret, 2) == -0.22, (pnl, ret)
    print("  ✓ 수수료 10원 절사 · 제세금 원 절사 · 본전도 비용만큼 -0.22%")


def test_strategy_ret_stays_pre_fee():
    """⚠️ 매매 판단에 쓰는 `_ret()` 은 세전 주가 등락률 그대로 — 수수료·세금을 건드리지 않는다."""
    pos = {"entry_price": 10000, "qty": 10}
    assert round(trader._ret(pos, 9400), 2) == -6.0
    assert round(trader._ret(pos, 10700), 2) == 7.0
    assert round(trader._ret({"entry_price": 400000}, 399500), 3) == -0.125
    _pnl, ret = trader._kiwoom_net_pnl(10000, 10000, 10)
    assert ret < 0, "세후 수익률은 본전에서도 비용만큼 마이너스"
    print("  ✓ _ret() = 세전 -6.00% / +7.00% 그대로 · 표시용 세후와 분리")


# --------------------------------------------------------------------- 2) 보유 현황
def test_pos_view_shows_net_eval_pnl():
    """`📦 보유 현황` 의 평가손익·수익률은 세후 — 10주 10,000 → 10,700 이면 +6,767원 / +6.77%."""
    fresh(budget_per_stock=100000)
    pos = buy_one(price=10000)
    assert pos["qty"] == 10 and pos["entry_price"] == 10000
    trader._price_fn = lambda code, market=None: 10700
    p = trader._pos_view(trader._state()["positions"][0], fresh=True)
    assert p["pnl"] == 6767, p          # 7,000 − (10 + 10 + 213)
    assert p["ret_pct"] == 6.77, p       # 6,767 ÷ 100,000 × 100
    assert round(trader._ret({"entry_price": 10000}, 10700), 2) == 7.0, "판단 기준은 세전 +7.00%"
    # 현재가가 평단 그대로여도 수수료·세금만큼 마이너스로 보인다(키움과 같음)
    trader._price_fn = lambda code, market=None: 10000
    p0 = trader._pos_view(trader._state()["positions"][0], fresh=True)
    assert p0["pnl"] == -219 and p0["ret_pct"] == -0.22, p0
    print("  ✓ 보유 현황 = 세후 +6,767원/+6.77% (매매 판단은 세전 +7.00%)")


# --------------------------------------------------------------------- 3) 매도 기록·실현손익
def test_sell_log_realized_and_monitor_are_net():
    """-6% 손절은 세전 -6.00%에서 발동하고, 기록·실현손익·감시 API 는 세후(-6,207원/-6.21%)."""
    fresh(budget_per_stock=100000)
    buy_one(price=10000)
    # 세후로는 이미 -6% 를 넘는 자리(9,420원: 세전 -5.80% · 세후 -6.01%)에서도
    # 손절이 나지 않는다 — 매매 판단은 세전 등락률 그대로(백테스트·타점 불변)
    trader._price_fn = lambda code, market=None: 9420
    assert trader._sell_pass(at(10, 0)) == [], "세전 -5.80% — 익절·손절 판단은 세전 기준"
    trader._price_fn = lambda code, market=None: 9400
    acts = trader._sell_pass(at(10, 1))
    assert len(acts) == 1 and "손절" in acts[0]["why"] and "-6.0%" in acts[0]["why"], acts   # 세전 -6.00% 타점
    assert acts[0]["pnl"] == -6207, acts[0]
    snap = trader.snapshot()
    assert snap["count"] == 0
    assert snap["today"]["realized"] == -6207, snap["today"]
    sell = [e for e in snap["log"] if e["side"] == "sell"][0]
    assert sell["pnl"] == -6207 and sell["ret"] == -6.21, sell
    assert sell["entry"] == 10000 and sell["price"] == 9400 and sell["qty"] == 10, sell
    mon = monitor.payload()
    assert mon["trader"]["today_pnl_krw"] == -6207, mon["trader"]
    rt = [t for t in mon["recent_trades"] if t["side"] == "sell"][0]
    assert rt["pnl_pct"] == -6.21, rt
    print("  ✓ 손절 타점 세전 -6.00% → 기록·실현손익·감시 API 세후 -6,207원/-6.21%")


def test_profit_sell_is_net_positive():
    """+7% 익절 — 세후 +6,767원 / +6.77% 로 기록·실현손익에 남는다."""
    fresh(budget_per_stock=100000)
    buy_one(price=10000)
    trader._price_fn = lambda code, market=None: 10700
    acts = trader._sell_pass(at(10, 2))
    assert len(acts) == 1 and acts[0]["pnl"] == 6767, acts
    snap = trader.snapshot()
    assert snap["today"]["realized"] == 6767, snap["today"]
    sell = [e for e in snap["log"] if e["side"] == "sell"][0]
    assert sell["ret"] == 6.77 and sell["pnl"] == 6767, sell
    print("  ✓ +7% 익절 → 세후 +6,767원/+6.77%")


# --------------------------------------------------------------------- 4) 화면
def test_ui_sell_card_present():
    """`✅ 오늘 매도 완료` 카드가 📦 보유 현황 바로 아래·탐색 로그 위에 있고, 익절/손절/본전을 가른다."""
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        html = f.read()
    i_pos = html.index('id="tposcard"')
    i_sell = html.index('id="tsellcard"')
    i_log = html.index("📡 최근 실시간 탐색 로그")
    assert i_pos < i_sell < i_log, (i_pos, i_sell, i_log)
    card = html[html.index('<div class="tcard" id="tsellcard">'):i_log]
    assert "✅ 오늘 매도 완료 <em id=\"tselln\">0</em>" in card, card[:200]
    assert 'id="tsell"' in card

    fn = html[html.index("function tRenderSells()"):html.index("function tRenderLog()")]
    assert 'e.side === "sell"' in fn
    assert 'pnl > 0 ? "tp"' in fn and 'pnl < 0 ? "sl"' in fn and '"ev"' in fn
    for word in ('"익절"', '"손절"', '"본전"'):
        assert word in fn, word
    assert "오늘 아직 매도 완료된 종목이 없어요." in fn
    assert "data-code=" in fn and "e.why" in fn and "e.ret" in fn and "e.qty" in fn
    assert "e.entry" in fn and "e.price" in fn and "e.t" in fn
    # 렌더 순서 · 차트 클릭 연결
    assert "tRenderPos(); tRenderSells(); tRenderLog();" in html
    click = html[html.index('if ($("tsell")) $("tsell").addEventListener("click"'):]
    assert 'closest(".sellrow[data-code]")' in click[:400], click[:400]
    assert "openDetail(" in click[:500]
    # 서비스 워커 캐시 한 칸 올림
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    assert "radar-shell-v45" in sw
    print("  ✓ ✅ 오늘 매도 완료 카드 배치·익절/손절/본전 배지·빈 목록 문구·차트 연결 · sw v45")


if __name__ == "__main__":
    for fn in (test_kiwoom_net_pnl_matches_capture,
               test_kiwoom_fee_rounding_rules,
               test_strategy_ret_stays_pre_fee,
               test_pos_view_shows_net_eval_pnl,
               test_sell_log_realized_and_monitor_are_net,
               test_profit_sell_is_net_positive,
               test_ui_sell_card_present):
        fn()
    print("\n✅ 키움 수수료·세금 · 오늘 매도 완료 테스트 전부 통과")
