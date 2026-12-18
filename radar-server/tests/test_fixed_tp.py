"""🎯 +7% 고정 전량 익절 — 기본·C12 프리셋 적용과 청산 판정 단위 테스트.

2026-12-14 사용자 확정: 익절은 **보유 수익률이 +7.0% 에 닿는 즉시 전량 시장가 매도**,
손절 `-6%` 는 그대로. `vip_exitlib.py` 의 `T70_전량` 규칙과 같다.
기존 📈 롤링(고점 대비 -2%p)은 지우지 않고 `exit_mode="rolling"` 으로 살려 둔다.

검증 항목
 1) 기본값 = `exit_mode="fixed"` · `fixed_tp_pct=7.0` · 손절 -6% 그대로
 2) +7% 미도달(+)은 그대로 보유, **+7.0% 도달 순간 전량 청산**(부분 익절 없음)
 3) 고정 모드에서도 **-6% 손절은 그대로** 동작
 4) `exit_mode="rolling"` 으로 되돌리면 롤링이 그대로 살아 있고 +7% 만으로는 안 팔린다
 5) 🚀 C12 · 🛡️ 기본 프리셋 모두 +7% 고정 · C12 의 롤링 값(+6%→-2%p)은 보존
 6) 실시간 WebSocket 틱(`_ws_exit_pass`)에서도 +7% 즉시 청산
 7) `fixed_tp_pct` 범위 — 0·빈값은 기본 7%, 30 초과는 30%
 8) `/api/trader/config` GET·POST 로 `exit_mode`·`fixed_tp_pct` 가 오간다

실행:  python3 tests/test_fixed_tp.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-fixedtp-"))
os.environ.setdefault("RADAR_AUTH", "off")
os.environ["KIWOOM_API_GAP"] = "0.05"

import engine  # noqa: E402
import trader  # noqa: E402

KST = engine.KST
trader.AUTOLOOP = False          # 스레드 없이 _buy_pass/_sell_pass 를 직접 부른다
trader.WS_AUTOSTART = False

CODE = "005930"


# --------------------------------------------------------------------- 도우미
def fresh(**settings):
    """빈 데이터 폴더 + 기본 설정으로 초기화(인자로 준 설정만 덮어쓴다)."""
    d = tempfile.mkdtemp(prefix="radar-fixedtp-")
    os.environ["DATA_DIR"] = d
    trader.reload()
    trader._candidates_fn = None
    trader._price_fn = None
    trader._scan_fn = None
    trader._busy_fn = None
    trader._client_factory = None
    trader._ws_feed_obj = None
    with trader._ws_lock:
        trader._ws_prices.clear()
        trader._ws_exit.clear()
        trader._ws_held.clear()
        trader._ws_hot.clear()
        trader._ws_cool.clear()
        trader._ws_judged.clear()
    if settings:
        trader.update_settings(settings)
    return d


TODAY = trader._now().date()


def at(hh, mm, day=None):
    d = day or TODAY
    return dt.datetime(d.year, d.month, d.day, hh, mm, tzinfo=KST)


def ultra_res(price=10000, prev_close=9900):
    """engine.scan_stock 결과 모양 — ⚡ 초단타 안전픽 조건을 모두 만족."""
    res = {"price": price, "prev_close": prev_close, "daily_align": "rev",
           "daily_gap_pct": 2.0, "today_tv_eok": 12.0, "last_time": "09:30",
           "source": "test",
           # 🚀 C12 업그레이드(2+3+4) 가 켜져 있어도 통과하도록 팀 역배열을 모두 충족
           "team_rev": {"T1": True, "T0": True, "H": True}}
    for key, _lab, _h, _l in engine.TF_SPECS:
        res[key] = {"hits": [], "htf_align": None, "htf_align_low": None,
                    "ema_align_low": None, "long5_align_low": None}
    res["tf_5_3"]["hits"] = [{"n": 11, "n2": 22}]
    res["tf_5_3"]["htf_align_low"] = "rev"
    res["tf_5_3"]["ema_align_low"] = "bear"
    res["tf_5_3"]["long5_align_low"] = "rev"
    for key in ("tf_15_10", "tf_30_15", "tf_60_30"):
        res[key]["htf_align"] = "rev"
    for k in ("10_5", "15_10"):
        res["tf_" + k]["hits"] = [{"n": 11, "n2": 22}]
    return res


def cand(code=CODE, name="삼성전자", chg=1.2, tv=1e11, market="KOSPI"):
    return {"code": code, "name": name, "market": market, "chg": chg,
            "tv": tv, "price": 10000}


def buy_one(price=10000):
    """가상 계좌로 1종목 매수(10주 = 10만원) — 10,000원 진입."""
    trader._candidates_fn = lambda: [cand(CODE)]
    trader._scan_fn = lambda code, market: ultra_res(price=price)
    trader._price_fn = lambda code, market=None: price
    trader.set_enabled(True)
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1, acts
    return trader.snapshot()["positions"][0]


def px(p):
    trader._price_fn = lambda code, market=None: p


def ws_tick(p):
    return {"code": CODE, "price": float(p), "vol": 5.0, "acc_vol": None,
            "chg": 0.5, "tv_eok": 12.5, "time": "100500", "ts": int(time.time())}


# --------------------------------------------------- 1) 기본값
def test_default_is_fixed_7():
    fresh()
    s = trader.settings()
    assert s["exit_mode"] == "fixed", s
    assert s["fixed_tp_pct"] == 7.0, s
    assert s["stop_pct"] == -6.0, "손절은 -6% 그대로"
    # 옛 설정 파일(exit_mode 없음)도 +7% 고정으로 읽힌다
    d = fresh()
    import json
    with open(os.path.join(d, "trader.json"), "w", encoding="utf-8") as f:
        json.dump({"settings": {"budget_per_stock": 150000, "stop_pct": -6.0,
                                "rolling_trigger_pct": 6.0, "rolling_drop_pct": 2.0,
                                "settings_version": 2}}, f)
    trader.reload()
    s = trader.settings()
    assert s["exit_mode"] == "fixed" and s["fixed_tp_pct"] == 7.0, s
    print("  ✓ 기본값 = 🎯 +7% 고정 전량 익절 · 손절 -6% · 옛 설정 파일도 +7% 로 읽힘")


# --------------------------------------------------- 2) +7% 도달 → 전량
def test_fixed_tp_full_exit_at_plus_7():
    fresh()
    pos = buy_one(10000)
    assert pos["qty"] == 10 and pos["entry_price"] == 10000
    assert pos["exit_mode"] == "fixed" and pos["tp_line"] == 7.0, pos

    px(10690)                                          # +6.9% — 아직
    assert trader._sell_pass(at(10, 0)) == [], "+6.9% 는 그대로 들고 간다"
    p = trader.snapshot()["positions"][0]
    assert p["tp_line"] == 7.0 and p["rolling_active"] is False, p

    px(10700)                                          # +7.0% — 즉시 전량
    acts = trader._sell_pass(at(10, 1))
    assert len(acts) == 1, acts
    assert "고정 전량 익절" in acts[0]["why"] and "+7.0%" in acts[0]["why"], acts
    snap = trader.snapshot()
    assert snap["count"] == 0, "남은 수량 없이 전량 청산"
    assert snap["today"]["realized"] == 6767, snap["today"]      # 🧾 세후 — 7,000 − 233(수수료·제세금)
    print("  ✓ +6.9% 유지 → +7.0% 도달 즉시 전량 청산 · 실현손익 +7,000원(10주 전량)")


def test_fixed_tp_jumps_over_line_still_full_exit():
    fresh()
    buy_one(10000)
    px(11200)                                          # 갭으로 +12% — 한 번에 넘겨도 전량
    acts = trader._sell_pass(at(10, 0))
    assert len(acts) == 1 and "고정 전량 익절" in acts[0]["why"], acts
    assert trader.snapshot()["today"]["realized"] == 11757      # 🧾 세후 — 12,000 − 243
    print("  ✓ +7% 를 한 번에 넘겨도(+12%) 그 자리에서 전량 청산")


# --------------------------------------------------- 3) 손절 유지
def test_stop_loss_minus_6_still_works():
    fresh()
    buy_one(10000)
    px(9390)                                           # -6.1% → 손절
    acts = trader._sell_pass(at(10, 0))
    assert len(acts) == 1 and "손절" in acts[0]["why"], acts
    assert trader.snapshot()["today"]["realized"] == -6307      # 🧾 세후 — -6,100 − 207
    px(9400)                                           # 경계값 -6.0% 도 손절
    fresh()
    buy_one(10000)
    px(9400)
    acts = trader._sell_pass(at(10, 0))
    assert len(acts) == 1 and "손절" in acts[0]["why"], acts
    print("  ✓ 고정 익절 모드에서도 -6% 손절은 그대로(경계값 포함)")


def test_stop_wins_when_both_sides_same_tick():
    """한 틱에서 손절선과 익절선을 동시에 볼 수는 없지만, 손절 판정이 먼저인지 확인."""
    fresh()
    buy_one(10000)
    px(8000)                                           # -20% → 당연히 손절
    acts = trader._sell_pass(at(10, 0))
    assert len(acts) == 1 and "손절" in acts[0]["why"], acts
    print("  ✓ 손절이 먼저 — 익절 조건과 겹칠 여지 없이 손절선이 우선")


# --------------------------------------------------- 4) 롤링 되돌리기
def test_rolling_mode_still_available():
    fresh(exit_mode="rolling")
    buy_one(10000)
    px(10700)                                          # +7% — 고정 익절은 꺼져 있다
    assert trader._sell_pass(at(10, 0)) == [], "롤링 모드에서는 +7% 만으로 팔지 않는다"
    p = trader.snapshot()["positions"][0]
    assert p["rolling_active"] is True and p["tp_line"] is None, p
    assert p["rolling_line"] == 5.0, p                 # 고점 +7.0% - 2.0%p
    px(10490)                                          # +4.9% — 청산선(+5.0%) 아래
    acts = trader._sell_pass(at(10, 1))
    assert len(acts) == 1 and "롤링" in acts[0]["why"], acts
    assert trader.snapshot()["today"]["realized"] == 4671       # 🧾 세후 — 4,900 − 229
    print("  ✓ exit_mode=\"rolling\" 으로 되돌리면 기존 롤링(+7% 고점 → +5% 청산선)이 그대로")


def test_fixed_mode_never_activates_rolling():
    fresh()
    buy_one(10000)
    px(10680)                                          # +6.8% — 롤링은 시작값 +5% 라 켜질 구간
    assert trader._sell_pass(at(10, 0)) == []
    p = trader.snapshot()["positions"][0]
    assert p["rolling_active"] is False, "고정 모드에서는 롤링을 켜지 않는다"
    assert all(e.get("side") != "rolling" for e in trader.snapshot()["log"])
    print("  ✓ 고정 모드 — +5% 를 넘겨도 롤링을 켜지 않고 +7% 한 곳만 본다")


# --------------------------------------------------- 5) 프리셋
def test_both_presets_are_fixed_7():
    fresh()
    s = trader.apply_preset("c12")
    assert s["exit_mode"] == "fixed" and s["fixed_tp_pct"] == 7.0, s
    assert s["rolling_trigger_pct"] == 6.0 and s["rolling_drop_pct"] == 2.0, "롤링 값은 보존"
    assert s["order_krw_5_3"] == 400000 and s["skip_midday"] is True
    assert trader.preset_name(s) == "c12" and trader.snapshot()["preset"] == "c12"

    d = trader.apply_preset("default")
    assert d["exit_mode"] == "fixed" and d["fixed_tp_pct"] == 7.0, d
    assert d["rolling_trigger_pct"] == 5.0 and d["rolling_drop_pct"] == 2.0
    assert trader.preset_name(d) == "default"
    print("  ✓ 🚀 C12 · 🛡️ 기본 프리셋 모두 🎯 +7% 고정 · C12 롤링 값(+6%→-2%p)은 보존")


def test_c12_fixed_exit_uses_seven_not_six():
    """C12 매수 뒤 +6.5% 에서는 안 팔고 +7.0% 에서 판다(예전 +6% 롤링과 구분)."""
    fresh()
    trader.apply_preset("c12")
    trader.update_settings({"budget_per_stock": 100000, "order_krw_5_3": 0, "order_krw_10_5": 0})
    buy_one(10000)
    px(10650)                                          # +6.5% — 예전 C12(+6% 롤링)면 익절 구간
    assert trader._sell_pass(at(10, 0)) == [], "+6.5% 는 아직"
    px(10700)
    acts = trader._sell_pass(at(10, 1))
    assert len(acts) == 1 and "고정 전량 익절" in acts[0]["why"], acts
    print("  ✓ C12 매수도 +6.5% 유지 → +7.0% 에서 전량 익절")


# --------------------------------------------------- 6) 실시간 틱
def test_ws_tick_fixed_tp_exits_immediately():
    fresh()
    buy_one(10000)
    trader._ws_sync_held()
    trader._ws_on_tick(CODE, ws_tick(10690))           # +6.9%
    assert trader._ws_exit_pass(at(10, 0)) == []
    trader._ws_on_tick(CODE, ws_tick(10700))           # +7.0% → 30초 폴링 없이 즉시
    acts = trader._ws_exit_pass(at(10, 1))
    assert len(acts) == 1 and "고정 전량 익절" in acts[0]["why"], acts
    snap = trader.snapshot()
    assert snap["count"] == 0 and snap["today"]["realized"] == 6767, snap["today"]   # 🧾 세후
    print("  ✓ 실시간 틱 +7.0% → 30초 폴링 없이 즉시 전량 청산(세후 +6,767원)")


def test_ws_tick_stop_loss_still_minus_6():
    fresh()
    buy_one(10000)
    trader._ws_sync_held()
    trader._ws_on_tick(CODE, ws_tick(9400))            # -6.0%
    acts = trader._ws_exit_pass(at(10, 0))
    assert len(acts) == 1 and "손절" in acts[0]["why"], acts
    assert trader.snapshot()["today"]["realized"] == -6207      # 🧾 세후
    print("  ✓ 실시간 틱 -6.0% → 즉시 손절(고정 익절과 무관하게 유지)")


# --------------------------------------------------- 7) 값 범위
def test_fixed_tp_range():
    fresh(fixed_tp_pct=0)
    assert trader.settings()["fixed_tp_pct"] == 7.0, "0 = 기본 7%"
    fresh(fixed_tp_pct=99)
    assert trader.settings()["fixed_tp_pct"] == 30.0, "상한 30%"
    fresh(fixed_tp_pct=5.5)
    assert trader.settings()["fixed_tp_pct"] == 5.5
    s = trader.update_settings({"exit_mode": "fixed_7"})
    assert s["exit_mode"] == "fixed", "옛·다른 표기(fixed_7)도 fixed 로 읽는다"
    s = trader.update_settings({"exit_mode": "trailing"})
    assert s["exit_mode"] == "rolling", "trailing → rolling 별칭"
    print("  ✓ fixed_tp_pct 범위(0→7 · 99→30) · exit_mode 별칭(fixed_7·trailing)")


# --------------------------------------------------- 8) API
def test_config_api_exposes_exit_mode():
    fresh()
    import server
    cli = server.app.test_client()
    j = cli.get("/api/trader/config").get_json()
    assert j["ok"] is True
    assert j["settings"]["exit_mode"] == "fixed" and j["settings"]["fixed_tp_pct"] == 7.0, j["settings"]
    r = cli.post("/api/trader/config", json={"settings": {"exit_mode": "rolling",
                                                          "fixed_tp_pct": 8.0}})
    j = r.get_json()
    assert j["settings"]["exit_mode"] == "rolling" and j["settings"]["fixed_tp_pct"] == 8.0, j
    j = cli.post("/api/trader/config", json={"preset": "c12"}).get_json()
    assert j["settings"]["exit_mode"] == "fixed" and j["preset"] == "c12", j
    print("  ✓ /api/trader/config — exit_mode·fixed_tp_pct GET/POST · C12 적용 시 fixed")


if __name__ == "__main__":
    for fn in (test_default_is_fixed_7, test_fixed_tp_full_exit_at_plus_7,
               test_fixed_tp_jumps_over_line_still_full_exit,
               test_stop_loss_minus_6_still_works,
               test_stop_wins_when_both_sides_same_tick,
               test_rolling_mode_still_available, test_fixed_mode_never_activates_rolling,
               test_both_presets_are_fixed_7, test_c12_fixed_exit_uses_seven_not_six,
               test_ws_tick_fixed_tp_exits_immediately, test_ws_tick_stop_loss_still_minus_6,
               test_fixed_tp_range, test_config_api_exposes_exit_mode):
        print(fn.__name__)
        fn()
    print("+7% 고정 전량 익절 테스트 통과")
