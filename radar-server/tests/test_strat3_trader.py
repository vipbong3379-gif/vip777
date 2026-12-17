"""🚀 3번 전략 — 실서버(trader) 이어 붙이기 테스트.

  · 설정·프리셋(2슬롯 50:50 · window_low_ok 해제 · paper 250만)
  · 슬롯 계산 · 진입 창(09:00~15:18) · 축별 51점 상한 분기
  · 청산: -6% 손절 · +7% 익절 · Top3 해제 · 15:25 +2% 종가 · 익일 09:00/09:05/09:15 · 15:25 KRX 주문 창

네트워크 없음 — `tests/test_trader.py` 의 도우미(fresh·at)를 그대로 쓴다.
"""
from __future__ import annotations

import datetime as dt
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
sys.path.insert(0, HERE)

import test_trader as T          # noqa: E402  (fresh·at·hooks·ultra_res 재사용)
import trader                    # noqa: E402


def _pin_off():
    trader.set_enabled(False)


def _pos(**kw):
    p = {"code": "000001", "name": "가짜종목", "market": "KOSPI", "qty": 10,
         "entry_price": 10000.0, "price": 10000.0, "entry_day": T.TODAY.isoformat(),
         "entry_at": T.at(9, 30).isoformat(), "mode": "paper", "sess": "reg",
         "v3": True, "sleeve": "C12B", "top3": False, "v3_phase": "held",
         "peak_pct": 0.0, "trough_pct": 0.0, "budget": 1250000}
    p.update(kw)
    return p


# ------------------------------------------------------------------ 설정
def test_v3_preset_applies_2slots_and_window_low_ok_off():
    T.fresh()
    trader.apply_preset("v3")
    s = trader.settings()
    assert s["strategy"] == "v3"
    assert int(s["v3_slots"]) == 2 and int(s["v3_capital"]) == 2500000
    assert int(s["max_positions"]) == 2
    assert s["require_daily_support"] is False          # window_low_ok 해제
    assert s["size_555"] is False                        # 555 차등 사이징은 3번 전략에 없다
    assert s["score51_on"] is True and int(s["score51_max"]) == 22
    assert s["use_pc1"] and s["use_team_rev"] and s["use_team_h_rev"]
    assert float(s["v3_tp_pct"]) == 7.0 and float(s["v3_sl_pct"]) == -6.0
    assert float(s["v3_eod_tp_pct"]) == 2.0
    assert int(s["paper_cash"]) == 2500000
    assert trader.preset_name(s) == "v3"


def test_v3_settings_clamped():
    T.fresh()
    trader.update_settings({"strategy": "V3", "v3_slots": 9, "v3_capital": 100,
                            "v3_tp_pct": 999, "v3_sl_pct": -99, "v3_eod_tp_pct": -5})
    s = trader.settings()
    assert s["strategy"] == "v3"
    assert int(s["v3_slots"]) == 4                       # 1~4 로 접힌다
    assert int(s["v3_capital"]) == trader.V3_MIN_CAPITAL
    assert float(s["v3_tp_pct"]) == 30.0
    assert float(s["v3_sl_pct"]) == trader.STOP_MIN
    assert float(s["v3_eod_tp_pct"]) == 0.0


def test_v3_slot_amount_is_half_of_capital():
    T.fresh()
    trader.apply_preset("v3")
    assert trader.v3_slot_krw() == 1250000


def test_v3_only_opens_two_slots():
    T.fresh()
    trader.apply_preset("v3")
    assert trader._v3_open_slots() == 2
    trader._state()["positions"] = [_pos(code="000001"), _pos(code="000002")]
    assert trader._v3_open_slots() == 0
    trader._state()["positions"].append(_pos(code="000003", v3=False))
    assert trader._v3_open_slots() == 0                  # 3번 전략이 아닌 보유는 슬롯을 안 먹는다
    trader._state()["positions"] = [_pos(code="000001"), _pos(code="000003", v3=False)]
    assert trader._v3_open_slots() == 1


def test_v3_entry_window_is_regular_session_only():
    T.fresh()
    trader.apply_preset("v3")
    assert trader.v3_entry_window(T.at(9, 0)) is True
    assert trader.v3_entry_window(T.at(15, 18)) is True
    assert trader.v3_entry_window(T.at(8, 20)) is False     # 프리장 없음
    assert trader.v3_entry_window(T.at(15, 21)) is False
    assert trader.v3_entry_window(T.at(16, 0)) is False     # 애프터 없음


def test_judge_ignores_daily_support_in_v3():
    """3번 전략은 window_low_ok(일봉 60봉 바닥지지)를 **해제**한다."""
    T.fresh()
    trader.update_settings({"require_daily_support": True})
    res = T.ultra_res(price=10000)
    res["daily_gap_pct"] = -10.0                 # 바닥지지 실패
    res["team_rev"] = {"T1": True, "T0": True, "H": True}   # C12+ 2+3+4 게이트 통과
    j = trader.judge(res)
    assert j["ultra"] is False                   # 현행은 막는다
    trader.apply_preset("v3")
    j = trader.judge(res)
    assert j["ultra"] is True                    # 3번 전략은 통과


# ------------------------------------------------------------------ 진입 (51점 축별 상한)
def test_v3_enter_s1_unlimited_score51():
    T.fresh()
    trader.apply_preset("v3")
    trader.update_settings({"fill_wait_s": 0})
    T.hooks(res=T.ultra_res(price=10000))
    trader.set_enabled(True)
    acts = trader._buy_pass(T.at(9, 30))         # 현행 경로는 3번 전략이 아니므로 쓰지 않는다
    assert acts == []
    trader._state()["positions"] = []
    cand = {"code": "000001", "name": "가짜종목", "market": "KOSPI"}
    j = {"ultra": True, "v3": True, "sleeve": "S1", "top3": False,
         "v3_score51_max": None, "score51": 51, "tfs_str": "5_3", "domino": 0}
    act = trader._enter(T.at(9, 30), cand, 10000.0, 125, j,
                        budget=trader.v3_slot_krw(), sig={"pair": "5_3", "n": 11})
    assert act and act["qty"] == 125             # S1 은 51점 51점이어도 산다


def test_v3_enter_audit_blocks_over_35():
    T.fresh()
    trader.apply_preset("v3")
    trader.update_settings({"fill_wait_s": 0})
    trader.set_enabled(True)
    cand = {"code": "000001", "name": "가짜종목", "market": "KOSPI"}
    j = {"ultra": True, "v3": True, "sleeve": "A11W60", "v3_score51_max": 35,
         "score51": 40, "tfs_str": "60_30", "domino": 0}
    assert trader._enter(T.at(9, 30), cand, 10000.0, 125, j,
                         budget=trader.v3_slot_krw()) is None
    assert not trader._state()["positions"]
    j2 = dict(j, score51=30)
    assert trader._enter(T.at(9, 31), cand, 10000.0, 125, j2,
                         budget=trader.v3_slot_krw())


def test_v3_enter_writes_sleeve_and_top3():
    T.fresh()
    trader.apply_preset("v3")
    trader.update_settings({"fill_wait_s": 0})
    trader.set_enabled(True)
    cand = {"code": "000009", "name": "가짜종목", "market": "KOSPI"}
    j = {"ultra": True, "v3": True, "sleeve": "A99S15", "top3": True,
         "v3_score51_max": 35, "score51": 12, "tfs_str": "15_30", "domino": 0}
    assert trader._enter(T.at(9, 40), cand, 20000.0, 50, j,
                         budget=trader.v3_slot_krw(), sig={"pair": "15_30", "n": 99})
    pos = trader._state()["positions"][0]
    assert pos["v3"] is True and pos["sleeve"] == "A99S15" and pos["top3"] is True
    assert pos["v3_phase"] == "held"


# ------------------------------------------------------------------ 청산
def test_v3_stop_loss_minus_6():
    T.fresh()
    trader.apply_preset("v3")
    pos = _pos()
    trader._state()["positions"] = [pos]
    act = trader._v3_exit_check(pos, 9300.0, T.at(10, 0), trader.settings())
    assert act and "손절" in act["why"] and act["pnl"] < 0


def test_v3_take_profit_7_and_top3_hold():
    T.fresh()
    trader.apply_preset("v3")
    pos = _pos()
    trader._state()["positions"] = [pos]
    act = trader._v3_exit_check(pos, 10800.0, T.at(11, 0), trader.settings())
    assert act and "익절" in act["why"]
    pos2 = _pos(code="000002", top3=True)
    trader._state()["positions"] = [pos2]
    assert trader._v3_exit_check(pos2, 10800.0, T.at(11, 0), trader.settings()) is None
    # 👑 Top3 도 -6% 손절은 그대로 산다
    assert trader._v3_exit_check(pos2, 9300.0, T.at(11, 5), trader.settings())


def test_v3_eod_2pct_close_exit():
    T.fresh()
    trader.apply_preset("v3")
    pos = _pos()
    trader._state()["positions"] = [pos]
    # 15:20 은 아직 판정 시간이 아니다
    assert trader._v3_exit_check(pos, 10250.0, T.at(15, 20), trader.settings()) is None
    act = trader._v3_exit_check(pos, 10250.0, T.at(15, 26), trader.settings())
    assert act and "종가 익절" in act["why"]
    # 한 번 팔면 다시 팔지 않는다
    assert pos.get("v3_eod_ret") == 2.5


def test_v3_eod_2pct_skips_under_threshold_and_top3():
    T.fresh()
    trader.apply_preset("v3")
    pos = _pos()
    trader._state()["positions"] = [pos]
    assert trader._v3_exit_check(pos, 10150.0, T.at(15, 26), trader.settings()) is None
    top = _pos(code="000002", top3=True)
    trader._state()["positions"] = [top]
    assert trader._v3_exit_check(top, 10500.0, T.at(15, 26), trader.settings()) is None


def test_v3_eod_close_waits_next_day_open_instead_of_1950():
    """3번 전략은 19:50 장마감 정리가 없다 — 플러스든 마이너스든 익일 09:00 로 넘긴다."""
    T.fresh()
    trader.apply_preset("v3")
    pos = _pos()
    trader._state()["positions"] = [pos]
    assert trader._v3_exit_check(pos, 10100.0, T.at(19, 50), trader.settings()) is None
    assert trader._v3_exit_check(pos, 9900.0, T.at(19, 50), trader.settings()) is None


def test_v3_next_day_0900_sell_when_gap_small(monkeypatch):
    T.fresh()
    trader.apply_preset("v3")
    yday = T.TODAY - dt.timedelta(days=1)
    pos = _pos(entry_day=yday.isoformat())
    trader._state()["positions"] = [pos]
    monkeypatch.setattr(trader, "ws_feed_client", lambda: None)
    pos["v3_prev_close"] = 10000.0
    act = trader._v3_exit_check(pos, 10050.0, T.at(9, 0, day=T.TODAY), trader.settings())
    assert act and ("09:00" in act["why"])


def test_v3_next_day_gap_up_waits_then_extends(monkeypatch):
    T.fresh()
    trader.apply_preset("v3")
    yday = T.TODAY - dt.timedelta(days=1)
    pos = _pos(entry_day=yday.isoformat())
    trader._state()["positions"] = [pos]
    monkeypatch.setattr(trader, "ws_feed_client", lambda: None)
    pos["v3_prev_close"] = 10000.0
    # 갭 +2% — 09:00 에는 팔지 않고 09:05 판단 대기
    assert trader._v3_exit_check(pos, 10200.0, T.at(9, 0, day=T.TODAY), trader.settings()) is None
    assert pos["v3_phase"] == "wait05"
    # 09:05 에 시가(10200) 위 → 09:15 연장
    assert trader._v3_exit_check(pos, 10300.0, T.at(9, 5, day=T.TODAY), trader.settings()) is None
    assert pos["v3_phase"] == "ext15"
    # 09:15 에 판다
    act = trader._v3_exit_check(pos, 10350.0, T.at(9, 15, day=T.TODAY), trader.settings())
    assert act and "09:15" in act["why"]


def test_v3_nextday_0905_sells_when_not_rising(monkeypatch):
    T.fresh()
    trader.apply_preset("v3")
    yday = T.TODAY - dt.timedelta(days=1)
    pos = _pos(entry_day=yday.isoformat())
    trader._state()["positions"] = [pos]
    monkeypatch.setattr(trader, "ws_feed_client", lambda: None)
    pos["v3_prev_close"] = 10000.0
    assert trader._v3_exit_check(pos, 10200.0, T.at(9, 0, day=T.TODAY), trader.settings()) is None
    act = trader._v3_exit_check(pos, 10100.0, T.at(9, 5, day=T.TODAY), trader.settings())
    assert act and "09:05" in act["why"]


def test_v3_nextday_late_start_sells_instead_of_holding():
    T.fresh()
    trader.apply_preset("v3")
    yday = T.TODAY - dt.timedelta(days=1)
    pos = _pos(entry_day=yday.isoformat(), v3_prev_close=10000.0)
    trader._state()["positions"] = [pos]
    act = trader._v3_exit_check(pos, 10100.0, T.at(9, 30, day=T.TODAY), trader.settings())
    assert act and "지연" in act["why"]


def test_v3_exit_route_allows_closing_auction_and_blocks_gap():
    T.fresh()
    trader.apply_preset("v3")
    assert trader._v3_exit_route(T.at(15, 26)) == ("KRX", False)     # 15:20~15:30 동시호가
    assert trader._v3_exit_route(T.at(9, 0)) == ("KRX", False)       # 09:00 시가
    assert trader._v3_exit_route(T.at(8, 20))[0] == "NXT"            # 프리장은 기존 규칙
    assert trader._v3_exit_route(T.at(15, 35)) == ("", False)        # 15:30~15:40 주문 불가


def test_v3_status_reports_slots_and_top3():
    T.fresh()
    trader.apply_preset("v3")
    st = trader.v3_status()
    assert st["on"] is True and st["slots"] == 2 and st["slot_krw"] == 1250000
    assert st["free_slots"] == 2 and st["eod_tp"] == 2.0


def test_v3_capital_small_test_range_and_half_slot():
    """✏️ 총 운용 자본금 직접 입력 — 소액 테스트를 위해 10만원부터 허용 · 슬롯은 ÷ 2."""
    T.fresh()
    trader.apply_preset("v3")
    trader.update_settings({"v3_capital": 100000})
    s = trader.settings()
    assert int(s["v3_capital"]) == 100000
    assert trader.v3_slot_krw(s) == 50000
    # 범위 밖은 서버가 접는다 — 10만원 아래 → 10만원 · 1억 초과 → 1억
    trader.update_settings({"v3_capital": 12345})
    assert int(trader.settings()["v3_capital"]) == 100000
    trader.update_settings({"v3_capital": 200000000})
    assert int(trader.settings()["v3_capital"]) == 100000000


def test_v3_capital_custom_sticks_until_preset_resets():
    """직접 바꾼 자본금은 유지·적용되고, 🚀 3번 전략 세팅을 다시 누르면 250만원으로 초기화."""
    T.fresh()
    trader.apply_preset("v3")
    trader.update_settings({"v3_capital": 1000000, "v3_slots": 2})
    s = trader.settings()
    assert s["strategy"] == "v3"
    assert int(s["v3_capital"]) == 1000000 and int(s["v3_slots"]) == 2
    assert trader.v3_slot_krw(s) == 500000
    assert trader.v3_status(s)["slot_krw"] == 500000
    assert trader.preset_name(s) == ""          # 프리셋 값(250만)과 달라 '값 직접 조정' 상태
    # 다시 🚀 3번 전략 세팅 → 기본 250만원 · 슬롯 125만원으로 초기화
    trader.apply_preset("v3")
    assert int(trader.settings()["v3_capital"]) == 2500000
    assert trader.v3_slot_krw() == 1250000


def test_api_trader_config_saves_capital_and_slot_500k():
    """Flask 실호출 — POST /api/trader/config 로 v3_capital 1,000,000 저장 → 슬롯 500,000 반영."""
    import os
    os.environ.setdefault("RADAR_AUTH", "off")
    T.fresh()
    trader.apply_preset("v3")
    import server
    c = server.app.test_client()
    r = c.post("/api/trader/config", json={"settings": {"v3_capital": 1000000, "v3_slots": 2}})
    assert r.status_code == 200
    body = r.get_json()
    assert body["ok"] is True
    assert int(body["settings"]["v3_capital"]) == 1000000
    assert int(body["settings"]["v3_slots"]) == 2
    assert body["settings"]["strategy"] == "v3"
    assert trader.v3_slot_krw() == 500000
    assert trader.v3_status()["slot_krw"] == 500000
    # GET 으로도 저장된 자본금이 그대로 내려온다
    g = c.get("/api/trader/config").get_json()
    assert g["ok"] and int(g["settings"]["v3_capital"]) == 1000000
