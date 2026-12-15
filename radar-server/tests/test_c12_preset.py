"""⚡ C12 원터치 구성 프리셋 — 짝별 금액 · trail 별칭 · 🕚 점심 게이트 단위 테스트.

C12(2026-12-13 20거래일 시뮬 권장안) = `5↔3 25만 · 10↔5 15만 + 롤링 +6%→-2%p
+ 12:30~15:41 신규 진입 차단`. 화면의 🚀·🛡️ 버튼 하나로 그 조합이 저장되고,
이미 켜져 있으면 다음 판정부터 그대로 적용된다 — 실전 PIN 원칙은 그대로 둔다.

검증 항목
 1) 기본값 호환 — 새 필드는 `order_krw_*=0`·`trail_*=5.0/2.0`·`skip_midday=False`(현행 그대로)
 2) `trail_start_pct`·`trail_drop_pct` ↔ `rolling_*` 별칭이 어느 이름으로 와도 같은 값으로 저장
 3) 짝별 매수 금액 — 5↔3·10↔5 따로, 둘 다 잡히면 더 큰 금액, 0 이면 기본 금액
 4) 실제 매수 수량이 짝별 금액으로 계산됨(가상 장부 · pos.budget)
 5) 🕚 `skip_midday` — 12:30~15:41 신규 매수만 막고, 손절·청산 감시는 계속 (2026-12-14: 11:30 → 12:30)
 6) 🚀 C12 / 🛡️ 현행 복원 프리셋 저장값 · `preset` 이름 · `/api/trader/config` GET·POST

실행:  python3 tests/test_c12_preset.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ["DATA_DIR"] = tempfile.mkdtemp(prefix="radar-c12-")
os.environ.setdefault("RADAR_AUTH", "off")        # 🔐 입장 잠금은 테스트에서 끔

import engine  # noqa: E402
import trader  # noqa: E402

KST = engine.KST
trader.AUTOLOOP = False          # 스레드 없이 _buy_pass/_sell_pass 를 직접 부른다
trader.WS_AUTOSTART = False


# --------------------------------------------------------------------- 도우미
def fresh(**settings):
    d = tempfile.mkdtemp(prefix="radar-c12-")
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


TODAY = trader._now().date()


def at(hh, mm, day=None):
    d = day or TODAY
    return dt.datetime(d.year, d.month, d.day, hh, mm, tzinfo=KST)


def res_for(lab="5_3", price=10000, prev=9900, team=(True, True, True)):
    """engine.scan_stock 결과 모양 — 고른 짝 하나만 당일 첫 돌파한 ⚡ 안전픽.

    `team` 은 🚀 C12 업그레이드(2+3+4) 의 팀 역배열 `(1번팀,0번팀,하팀)` — 실제 스캔은
    `res["team_rev"]` 를 늘 싣고 온다(없으면 C12 처럼 스위치 ON 일 때 차단된다).
    """
    res = {"price": price, "prev_close": prev, "daily_align": "rev",
           "daily_gap_pct": 2.0, "today_tv_eok": 12.0, "last_time": "09:30",
           "source": "test",
           "team_rev": {"T1": bool(team[0]), "T0": bool(team[1]), "H": bool(team[2])}}
    for key, _lab, _h, _l in engine.TF_SPECS:
        res[key] = {"hits": [], "htf_align": None, "htf_align_low": None,
                    "ema_align_low": None, "long5_align_low": None}
    for key in ("tf_" + lab,):
        res[key]["hits"] = [{"n": 11, "n2": 22}]
        res[key]["htf_align_low"] = "rev"        # 직하위 3선 역배열
        res[key]["ema_align_low"] = "bear"       # 직하위 EMA(5·20·60) 역배열
        res[key]["long5_align_low"] = "rev"      # 🧱 직하위 장기 5선 역배열
    for key in ("tf_15_10", "tf_30_15", "tf_60_30"):
        res[key]["htf_align"] = "rev"            # 위 3프레임 역배열
    return res


def both_pairs(price=10000):
    """5↔3·10↔5 두 짝이 같은 순간에 잡힌 결과."""
    res = res_for("5_3", price=price)
    r = res["tf_10_5"]
    r["hits"] = [{"n": 11, "n2": 22}]
    r["htf_align_low"] = "rev"
    r["ema_align_low"] = "bear"
    r["long5_align_low"] = "rev"
    return res


def hooks(res, code="000001", price=10000, chg=1.2):
    cands = [{"code": code, "name": "가짜종목", "market": "KOSPI", "chg": chg,
              "tv": 1e11, "price": price}]
    trader._candidates_fn = lambda: cands
    trader._scan_fn = lambda c, m: res
    trader._price_fn = lambda c, m=None: price


def on(now=None):
    trader.set_enabled(True)
    return now or at(9, 30)


# --------------------------------------------------------------------- 1) 기본값
def test_defaults_stay_compatible():
    fresh()
    s = trader.settings()
    assert s["order_krw_5_3"] == 0 and s["order_krw_10_5"] == 0, "기본은 짝별 금액 없음(0)"
    assert s["trail_start_pct"] == 5.0 and s["trail_drop_pct"] == 2.0, \
        "trail 별칭 기본값 = 현행 롤링(+5% → -2%p)"
    assert s["trail_start_pct"] == s["rolling_trigger_pct"]
    assert s["trail_drop_pct"] == s["rolling_drop_pct"]
    assert s["skip_midday"] is False, "기본은 점심 게이트 꺼짐(현행 하루 종일 진입)"
    assert trader.preset_name(s) == "", "기본값(10만)은 어느 프리셋과도 같지 않다"
    print("  ✓ 기본값 그대로 — order_krw_*=0 · trail 5.0/2.0 · skip_midday OFF")


def test_trail_aliases_read_and_write():
    fresh()
    s = trader.update_settings({"trail_start_pct": 6.0, "trail_drop_pct": 2.5})
    assert s["rolling_trigger_pct"] == 6.0, "trail_start_pct → rolling_trigger_pct"
    assert s["trail_start_pct"] == 6.0
    assert s["rolling_drop_pct"] == 2.5 and s["trail_drop_pct"] == 2.5
    s2 = trader.update_settings({"rolling_trigger_pct": 7.0})
    assert s2["trail_start_pct"] == 7.0, "본이름으로 바꿔도 별칭이 같이 따라온다"
    # 상한은 기존 롤링 규칙 그대로
    s3 = trader.update_settings({"trail_start_pct": 99, "trail_drop_pct": 0})
    assert s3["rolling_trigger_pct"] == 30.0 and s3["rolling_drop_pct"] == 0.5
    print("  ✓ trail_* ↔ rolling_* 어느 이름으로 와도 같은 값 · 기존 상한 유지")


# ------------------------------------------------------------- 2) 짝별 매수 금액
def test_pair_budget_selection():
    fresh()
    s = trader.update_settings({"budget_per_stock": 150000,
                                "order_krw_5_3": 250000, "order_krw_10_5": 150000})
    assert trader.pair_budget(s, {"tfs": ["5_3"]}) == 250000
    assert trader.pair_budget(s, {"tfs": ["10_5"]}) == 150000
    assert trader.pair_budget(s, {"tfs": ["10_5", "5_3"]}) == 250000, \
        "두 짝이 동시에 잡히면 더 큰 금액"
    assert trader.pair_budget(s, {"tfs": ["5↔3"]}) == 250000, "화면 표기(↔)로 와도 읽는다"
    z = trader.update_settings({"order_krw_5_3": 0, "order_krw_10_5": 0})
    assert trader.pair_budget(z, {"tfs": ["5_3"]}) == 150000, "0 이면 기본 금액"
    assert trader.pair_budget(z, {"tfs": ["10_5"]}) == 150000
    assert trader.max_order_budget(s) == 250000
    # 상한: 0 또는 1만~50만원
    c = trader.update_settings({"order_krw_5_3": 9999999, "order_krw_10_5": 3000})
    assert c["order_krw_5_3"] == trader.HARD_MAX_BUDGET
    assert c["order_krw_10_5"] == trader.MIN_BUDGET
    print("  ✓ 5↔3·10↔5 따로 · 둘 다면 큰 금액 · 0 이면 기본 · 상한 50만원/최소 1만원")


def test_buy_quantity_uses_pair_budget():
    fresh()
    trader.apply_preset("c12")
    # 10↔5 만 잡히면 25만원 → 9,900원짜리 25주
    hooks(res_for("10_5", price=9900))
    on()
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1 and acts[0]["qty"] == 25, acts
    pos = trader.snapshot()["positions"][0]
    assert pos["qty"] == 25 and pos["entry_price"] == 9900
    assert pos["budget"] == 250000, "그 매수에 적용된 1종목 금액이 남는다"

    # 5↔3 은 40만원 → 9,900원짜리 40주
    fresh()
    trader.apply_preset("c12")
    hooks(res_for("5_3", price=9900))
    on()
    assert trader._buy_pass(at(9, 30))[0]["qty"] == 40
    assert trader.snapshot()["positions"][0]["budget"] == 400000

    # 두 짝 동시 = 더 큰 금액 40만원
    fresh()
    trader.apply_preset("c12")
    hooks(both_pairs(price=10000))
    on()
    assert trader._buy_pass(at(9, 30))[0]["qty"] == 40
    print("  ✓ 매수 수량이 짝별 금액으로 계산(10↔5 25주 · 5↔3 40주 · 동시 40주)")


def test_buy_falls_back_to_base_budget():
    fresh(budget_per_stock=150000)          # 짝별 금액 0(현행)
    hooks(res_for("10_5", price=10000))
    on()
    assert trader._buy_pass(at(9, 30))[0]["qty"] == 15, "짝별 금액이 없으면 15만원 그대로"
    print("  ✓ 짝별 금액 0 이면 현행 1종목 금액 그대로 매수")


# --------------------------------------------------------------- 3) 🕚 점심 게이트
def test_skip_midday_blocks_new_buys_only():
    fresh()
    trader.apply_preset("c12")              # skip_midday True
    hooks(res_for("5_3", price=10000))

    # 12:29 — 아직 진입 가능(오전장 마지막 구간)
    trader.set_enabled(True)
    assert len(trader._buy_pass(at(12, 29))) == 1, "12:29 은 아직 점심 전이라 매수돼야 한다"

    # 12:30~15:41 — 신규 진입 차단(다른 종목도 안 산다)
    fresh()
    trader.apply_preset("c12")
    hooks(res_for("5_3", price=10000))
    trader.set_enabled(True)
    assert trader._buy_pass(at(12, 30)) == [], "12:30 신규 진입 차단"
    assert trader._buy_pass(at(15, 41)) == [], "15:41 까지 차단"
    old_now = trader._now
    trader._now = lambda: at(13, 0)          # 화면 상태 문구를 점심 시간대로 고정
    try:
        view = trader.snapshot()["scan_progress"]
    finally:
        trader._now = old_now
    assert view["skip_midday"] is True and view["midday_blocked"] is True
    assert view["state_kind"] == "midday" and "12:30~15:41" in view["state_text"], view

    # 15:45 애프터장 — 다시 매수
    acts = trader._buy_pass(at(15, 45))
    assert len(acts) == 1, "15:45 는 애프터장이라 다시 산다"
    assert trader._in_entry_window(at(15, 45)) is True
    print("  ✓ 12:30~15:41 신규 진입만 차단 · 12:29·15:45 는 매수 · 화면 상태 'midday'")


def test_skip_midday_keeps_stop_loss_and_exits():
    fresh()
    trader.apply_preset("c12")
    hooks(res_for("5_3", price=10000))
    trader.set_enabled(True)
    trader._buy_pass(at(9, 30))
    assert trader.snapshot()["count"] == 1

    trader._price_fn = lambda c, m=None: 9200        # -8%
    acts = trader._sell_pass(at(13, 0))              # 점심 시간대에도 감시는 계속
    assert len(acts) == 1 and "손절" in acts[0]["why"], acts
    assert trader.snapshot()["count"] == 0
    print("  ✓ 점심 게이트 중에도 -6% 손절·청산 감시는 계속 돈다")


def test_skip_midday_off_by_default():
    fresh()
    hooks(res_for("5_3", price=10000))
    trader.set_enabled(True)
    assert len(trader._buy_pass(at(11, 0))) == 1, "기본(현행)은 11:00 에도 매수"
    assert trader.snapshot()["scan_progress"]["midday_blocked"] is False
    print("  ✓ skip_midday OFF(현행) 는 12:30 에도 매수")


def test_c12_trail_six_percent_drives_exits():
    """C12 를 **롤링으로 되돌렸을 때** 저장된 +6%→-2%p 가 실제 청산 판정에 쓰이는지.

    🎯 2026-12-14 부터 C12 기본은 +7% 고정 전량 익절이라, 롤링 규칙은 `exit_mode="rolling"`
    으로 되돌린 상태에서 검증한다(값 자체는 C12 프리셋에 그대로 보존된다).
    """
    fresh()
    trader.apply_preset("c12")
    trader.update_settings({"exit_mode": "rolling"})
    hooks(res_for("5_3", price=10000))
    trader.set_enabled(True)
    trader._buy_pass(at(9, 30))
    assert trader.snapshot()["count"] == 1

    trader._price_fn = lambda c, m=None: 10550          # +5.5% — 예전(+5%)이면 켜졌을 구간
    trader._sell_pass(at(10, 0))
    pos = trader.snapshot()["positions"][0]
    assert pos["rolling_active"] is False, "C12 는 +6% 부터 롤링 — +5.5%는 아직"

    trader._price_fn = lambda c, m=None: 10610          # +6.1%
    trader._sell_pass(at(10, 10))
    pos = trader.snapshot()["positions"][0]
    assert pos["rolling_active"] is True and pos["rolling_trigger_pct"] == 6.0

    trader._price_fn = lambda c, m=None: 10390          # 고점 대비 -2.2%p
    acts = trader._sell_pass(at(10, 20))
    assert len(acts) == 1 and "롤링" in acts[0]["why"], acts
    print("  ✓ C12 롤링 +6%→-2%p 가 청산 판정에 그대로 적용")


# ------------------------------------------------------------------ 4) 프리셋 저장
def test_c12_and_default_presets():
    fresh()
    s = trader.apply_preset("c12")
    assert s["budget_per_stock"] == 400000
    assert s["order_krw_5_3"] == 400000 and s["order_krw_10_5"] == 250000
    assert s["daily_loss_limit"] == -60000
    assert s["trail_start_pct"] == 6.0 and s["rolling_trigger_pct"] == 6.0
    assert s["trail_drop_pct"] == 2.0
    assert s["skip_midday"] is True
    assert s["session_mode"] == "all", "C12 는 프리장(08:05) 포함 통합장 기준"
    assert trader.preset_name(s) == "c12"
    assert trader.snapshot()["preset"] == "c12"
    assert s["stop_pct"] == -6.0 and s["max_positions"] == 3, "건드리지 않는 값은 그대로"

    d = trader.apply_preset("default")
    assert d["budget_per_stock"] == 150000
    assert d["order_krw_5_3"] == 0 and d["order_krw_10_5"] == 0
    assert d["trail_start_pct"] == 5.0 and d["trail_drop_pct"] == 2.0
    assert d["skip_midday"] is False
    assert d["session_mode"] == "all", "현행 복원은 시간대를 건드리지 않는다(C12 가 켜 둔 08:00 그대로)"
    assert trader.preset_name(d) == "default"

    try:
        trader.apply_preset("c99")
    except ValueError:
        pass
    else:
        raise AssertionError("모르는 프리셋은 ValueError 로 거절해야 한다")
    print("  ✓ 🚀 C12 저장값 · 🛡️ 현행 복원 · preset 이름 · 모르는 이름 거절")


def test_apply_preset_keeps_running_and_uses_new_values():
    """이미 켜져 있어도 저장 즉시 새 세팅으로 매수 — 재시작·재켜기 필요 없음."""
    fresh(budget_per_stock=150000)
    hooks(res_for("10_5", price=10000))
    trader.set_enabled(True)
    assert trader._buy_pass(at(9, 30))[0]["qty"] == 15        # 15만원
    assert trader.snapshot()["enabled"] is True, "프리셋 저장이 매매를 꺼선 안 된다"
    trader.apply_preset("c12")
    assert trader.snapshot()["enabled"] is True
    # 다음 종목부터는 새 금액 — 5↔3 은 40만 = 40주
    fresh(budget_per_stock=150000)
    trader.apply_preset("c12")
    hooks(res_for("5_3", price=10000))
    trader.set_enabled(True)
    assert trader._buy_pass(at(9, 30))[0]["qty"] == 40
    print("  ✓ 켜 둔 채로 프리셋만 바꿔도 다음 판정부터 새 금액 적용")


def test_old_config_file_loads_without_breaking():
    """옛 `trader.json`(새 키 없음)도 그대로 읽혀야 한다 — 기본값으로 빈 칸만 채운다."""
    d = fresh()
    path = os.path.join(d, "trader.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"settings": {"budget_per_stock": 150000, "max_positions": 10,
                                 "stop_pct": -6.0, "session_mode": "all",
                                 "rolling_trigger_pct": 6.0, "rolling_drop_pct": 2.0,
                                 "settings_version": 2},
                   "state": {"enabled": False, "mode": "paper"}}, f)
    trader.reload()
    s = trader.settings()
    assert s["budget_per_stock"] == 150000 and s["max_positions"] == 10, "옛 값은 그대로"
    assert s["rolling_trigger_pct"] == 6.0
    assert s["trail_start_pct"] == 6.0, "trail 별칭은 rolling 값을 그대로 따라간다"
    assert s["order_krw_5_3"] == 0 and s["order_krw_10_5"] == 0
    assert s["skip_midday"] is False
    # 파일에 trail_* 만 있어도(rolling 없이) 읽힌다
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"settings": {"trail_start_pct": 4.5, "trail_drop_pct": 1.5}}, f)
    trader.reload()
    s2 = trader.settings()
    assert s2["rolling_trigger_pct"] == 4.5 and s2["rolling_drop_pct"] == 1.5
    print("  ✓ 옛 trader.json 호환 — 빈 칸만 기본값 · trail 별칭도 파일에서 읽힘")


# ------------------------------------------------------------------- 5) API
def test_config_api_get_and_post():
    fresh()
    import server
    cli = server.app.test_client()
    r = cli.get("/api/trader/config")
    assert r.status_code == 200, r.data[:200]
    j = r.get_json()
    assert j["ok"] is True and "settings" in j
    for k in ("order_krw_5_3", "order_krw_10_5", "trail_start_pct",
              "trail_drop_pct", "skip_midday"):
        assert k in j["settings"], k
    assert "c12" in j["presets"]

    r = cli.post("/api/trader/config", json={"preset": "c12"})
    assert r.status_code == 200, r.data[:300]
    j = r.get_json()
    assert j["ok"] is True and j["settings"]["order_krw_5_3"] == 400000
    assert j["preset"] == "c12"

    r = cli.post("/api/trader/config", json={"settings": {"trail_start_pct": 7.0}})
    assert r.get_json()["settings"]["rolling_trigger_pct"] == 7.0

    r = cli.post("/api/trader/config", json={"preset": "없는프리셋"})
    assert r.status_code == 400 and r.get_json()["ok"] is False

    r = cli.post("/api/trader/config", json={"preset": "default"})
    assert r.get_json()["preset"] == "default"
    print("  ✓ /api/trader/config GET·POST — 프리셋·설정·trail 별칭 저장")


def test_midday_chips_in_ui():
    """🕛 12:30 차단 ↔ ☀️ 종일 매수 칩 — 화면·저장 연결(2026-12-14 요청).

    칩을 누르면 `#tSkipMid` 체크가 바뀌고 그 값이 `skip_midday` 로 저장되어야 한다.
    (브라우저 없이 HTML·JS 배선만 검사한다 — 동작은 로컬 서버로 확인했다)
    """
    import os
    p = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                     "static", "index.html")
    html = open(p, encoding="utf-8").read()
    assert 'id="tmidchips"' in html
    assert 'data-mid="block"' in html and 'data-mid="all"' in html
    assert "🕛 점심 차단" in html and "☀️ 종일 매수" in html
    assert "function tMidSet" in html and "function tMidChips" in html
    assert 'skip_midday: !!$("tSkipMid").checked' in html
    assert 'id="tSkipMid"' in html                    # 기존 토글은 그대로
    assert "점심 진입 차단" in html                   # C12 카드 안내(2026-12-14 A안: 상세 규칙은 🔒 잠금으로)
    print("  ✓ 🕛 12:30 차단 / ☀️ 종일 매수 칩 — 토글·저장·C12 안내 연결")


if __name__ == "__main__":
    for fn in (test_defaults_stay_compatible, test_trail_aliases_read_and_write,
               test_pair_budget_selection, test_buy_quantity_uses_pair_budget,
               test_buy_falls_back_to_base_budget, test_skip_midday_blocks_new_buys_only,
               test_skip_midday_keeps_stop_loss_and_exits, test_skip_midday_off_by_default,
               test_c12_trail_six_percent_drives_exits,
               test_c12_and_default_presets, test_apply_preset_keeps_running_and_uses_new_values,
               test_old_config_file_loads_without_breaking, test_config_api_get_and_post,
               test_midday_chips_in_ui):
        print(fn.__name__)
        fn()
    print("C12 프리셋 테스트 통과")
