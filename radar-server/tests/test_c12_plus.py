"""🚀 C12 업그레이드(2+3+4) — 앱 반영 단위 테스트.

검증된 정의(`work/po_sim/combo_ind.py` · `combo_extract.py` · `report_top4_combo.md`)를
앱에 옮긴 세 가지를 고정한다.

  2번 `use_pc1`       : 8가중 가중치에 **PC 상한선**(직전 20봉 최고가 돌파) **+1점**
                        → w[i] 가 그 봉에서 정확히 `base_w` 만큼 커진다(모든 프레임 이평)
  3번 `use_team_rev`  : **1번팀(10·5) + 0번팀(5·3)** 둘 다 8가중 3선(11<22<55) 역배열
  4번 `use_team_h_rev`: **하팀(10·5·3)** 3선 역배열
  🚀 C12 프리셋 = 기존 C12 값 + 위 셋 ON · 🛡️ 현행 기본 = 15만×10 + 셋 OFF

실행:  python3 tests/test_c12_plus.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ["DATA_DIR"] = tempfile.mkdtemp(prefix="radar-c12p-")
os.environ.setdefault("RADAR_AUTH", "off")

import engine  # noqa: E402
import trader  # noqa: E402

KST = engine.KST
trader.AUTOLOOP = False
trader.WS_AUTOSTART = False
TODAY = trader._now().date()


# --------------------------------------------------------------------- 도우미
def fresh(**settings):
    d = tempfile.mkdtemp(prefix="radar-c12p-")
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


def at(hh, mm, day=None):
    d = day or TODAY
    return dt.datetime(d.year, d.month, d.day, hh, mm, tzinfo=KST)


def bars_from(closes, tic=300, v=10000.0, spike_idx=None):
    out = []
    t = 1765000000
    for i, c in enumerate(closes):
        vv = v * (4 if (spike_idx is not None and i in spike_idx) else 1)
        out.append({"t": t + i * tic, "o": float(c), "h": float(c), "l": float(c),
                    "c": float(c), "v": vv})
    return out


def spike_now(b, i):
    """그 봉이 스파이크(base_w = v×2)인가 — 상대 거래대금 `engine.TV_SPIKE_MULT`배(직전 20봉, 현재 봉 제외)."""
    n = engine.TV_SPIKE_BARS
    if i < n:
        return False
    sv = sum(x["v"] for x in b[i - n + 1:i + 1]) / float(n)        # 현재 봉 포함 SMA(V,20)
    stv = sum(x["c"] * x["v"] for x in b[i - n:i]) / float(n)      # 현재 봉 제외 평균 거래대금
    return bool(b[i]["v"] > sv * 2 and b[i]["c"] * b[i]["v"] > stv * engine.TV_SPIKE_MULT)


def res_for(lab="5_3", price=10000, team=(True, True, True)):
    """engine.scan_stock 모양 — 팀 역배열(`team_rev`)까지 실제처럼 싣는다."""
    res = {"price": price, "prev_close": int(price * 0.99), "daily_align": "rev",
           "daily_gap_pct": 2.0, "today_tv_eok": 12.0, "last_time": "09:30",
           "source": "test",
           "team_rev": {"T1": bool(team[0]), "T0": bool(team[1]), "H": bool(team[2])}}
    for key, _lab, _h, _l in engine.TF_SPECS:
        res[key] = {"hits": [], "htf_align": None, "htf_align_low": None,
                    "ema_align_low": None, "long5_align_low": None}
    res["tf_" + lab]["hits"] = [{"n": 11, "n2": 22}]
    res["tf_" + lab]["htf_align_low"] = "rev"
    res["tf_" + lab]["ema_align_low"] = "bear"
    res["tf_" + lab]["long5_align_low"] = "rev"
    for key in ("tf_15_10", "tf_30_15", "tf_60_30"):
        res[key]["htf_align"] = "rev"
    return res


def hooks(res, code="000001", price=10000, chg=1.2):
    trader._candidates_fn = lambda: [{"code": code, "name": "가짜종목", "market": "KOSPI",
                                      "chg": chg, "tv": 1e11, "price": price}]
    trader._scan_fn = lambda c, m: res
    trader._price_fn = lambda c, m=None: price


def htf_ok():
    return {"15_10": "rev", "30_15": "rev", "60_30": "rev",
            "m3": "rev", "e3": "bear", "l3": "rev",
            "m5": "rev", "e5": "bear", "l5": "rev"}


# --------------------------------------------------------- 1) 2번 PC 상한선 1점
def test_pc1_adds_exactly_one_point():
    """PC 상한선(직전 20봉 최고가)을 넘은 봉만 w 가 **정확히 base_w** 만큼 커진다."""
    closes = [1000 + (i % 7) * 3 for i in range(80)]
    closes[25] = 1200          # 직전 20봉 최고(≈1018)를 크게 넘는 봉
    closes[60] = max(closes[40:60]) + 50
    closes[75] = max(closes[55:75]) + 40      # 마지막 11봉 안에도 하나
    spike = {10, 45}           # 거래량 4배 → 상대 거래대금 3배 기준을 넘으면 base_w = v*2
    b = bars_from(closes, spike_idx=spike)

    engine.set_pc1(False)
    base = engine.WeightedMA(b)
    assert base.pc1 is False

    engine.set_pc1(True)
    wm = engine.WeightedMA(b, pc1=True)      # 명시 인자도 전역과 같은 결과
    assert wm.pc1 is True

    h = [x["h"] for x in b]
    changed = []
    for i in range(len(b)):
        d = wm.w[i] - base.w[i]
        if abs(d) > 1e-9:
            changed.append(i)
            base_w = b[i]["v"] * (2 if spike_now(b, i) else 1)
            assert abs(d - base_w) < 1e-9, (i, d, base_w)
    expect = [i for i in range(20, len(b)) if b[i]["c"] > max(h[i - 20:i])]
    assert changed == expect, (changed, expect)
    assert changed, "테스트 봉열에 PC 돌파 봉이 있어야 한다"

    # 이평선도 실제로 달라진다(2번의 목적 = 진입 시각이 밀리는 것)
    assert abs(wm.ma(11) - base.ma(11)) > 1e-9
    # 전역 스위치를 끄면 원형 그대로
    engine.set_pc1(False)
    assert abs(engine.WeightedMA(b).w[25] - base.w[25]) < 1e-12
    print("  ✓ 2번 PC 1점 — 돌파 봉만 w += base_w · 이평선 변화 · 스위치 OFF면 원형")


def test_pc1_roll_max_matches_spec():
    """직전 20봉 최고가(현재 봉 제외) — _roll_max_prev 가 단순 계산과 같다."""
    h = [10, 12, 9, 15, 8, 11, 7, 14, 13, 6] * 3
    got = engine._roll_max_prev(h, 20)
    for i in range(len(h)):
        want = max(h[max(0, i - 20):i]) if i >= 20 else None
        assert got[i] == want, (i, got[i], want)
    print("  ✓ _roll_max_prev — 현재 봉 제외 직전 20봉 최고가")


# ------------------------------------------------------- 2) 3·4번 팀 역배열
def frames_down_and_up():
    down = list(range(2000, 1400, -2))
    up = list(range(1000, 1600, 2))
    f_down = {k: bars_from(down, tic=m * 60) for k, m in
              (("10m", 10), ("5m", 5), ("3m", 3))}
    f_up = {k: bars_from(up, tic=m * 60) for k, m in
            (("10m", 10), ("5m", 5), ("3m", 3))}
    return f_down, f_up


def test_team_rev_direction_and_frames():
    f_down, f_up = frames_down_and_up()
    assert engine.team_rev_flags(f_down) == {"T1": True, "T0": True, "H": True}
    assert engine.team_rev_flags(f_up) == {"T1": False, "T0": False, "H": False}
    # 프레임이 빠지면 차단(False) — 안전한 쪽
    assert engine.team_rev_flags({"10m": f_down["10m"]})["H"] is False
    # 팀 정의가 검증 코드와 같은 프레임·배수인지
    assert dict((k, frames) for k, _n, _t, frames in engine.TEAM_DEFS) == {
        "T1": (("10m", 1.0), ("5m", 2.0)),
        "T0": (("5m", 1.0), ("3m", 5.0 / 3.0)),
        "H": (("10m", 1.0), ("5m", 2.0), ("3m", 10.0 / 3.0)),
    }
    print("  ✓ 3·4번 팀 정의·역배열 — 하락 True · 상승 False · 프레임 부족 차단")


def test_team_rev_uses_ma_mean_not_single_frame():
    """팀선 = 프레임 이평의 **평균** — 10분이 상승, 5분이 하락이면 T1 은 역배열이 아니다."""
    up = list(range(1000, 1600, 2))
    down = list(range(2000, 1400, -2))
    f = {"10m": bars_from(up, tic=600), "5m": bars_from(down, tic=300),
         "3m": bars_from(down, tic=180)}
    got = engine.team_rev_flags(f)
    assert got["T1"] is False or got["T1"] is True          # 계산은 되고
    # 1번팀 평균선을 직접 계산해 같은 결론인지 확인
    wm10 = engine.WeightedMA(f["10m"])
    wm5 = engine.WeightedMA(f["5m"])
    vals = [(wm10.ma(n) + wm5.ma(n * 2)) / 2.0 for n in (11, 22, 55)]
    assert got["T1"] == (vals[0] < vals[1] < vals[2])
    print("  ✓ 팀선 = 두 프레임 8가중 이평의 평균(중간값 정의)")


# ----------------------------------------------------- 3) 안전픽 게이트
def test_ultra_gate_team_switches():
    kw = dict(chg=1.0, daily="rev", today_tv_eok=12.0, daily_gap=2.0)
    htf = htf_ok()
    on = {"T1": True, "T0": True, "H": True}
    # 스위치 OFF — 현행 그대로 통과
    assert engine.ultra_safe_ok(["5_3"], htf, **kw) is True
    # 3번 ON 인데 0번팀이 아니면 차단
    assert engine.ultra_safe_ok(["5_3"], htf, use_team_rev=True,
                                team_rev={"T1": True, "T0": False, "H": True}, **kw) is False
    # 4번 ON 인데 하팀이 아니면 차단
    assert engine.ultra_safe_ok(["5_3"], htf, use_team_h_rev=True,
                                team_rev={"T1": True, "T0": True, "H": False}, **kw) is False
    # 둘 다 ON + 모두 역배열 — 통과
    assert engine.ultra_safe_ok(["5_3"], htf, use_team_rev=True, use_team_h_rev=True,
                                team_rev=on, **kw) is True
    # 판정값이 없으면(옛 결과·실시간 미계산) 차단 — 안전한 쪽
    assert engine.ultra_safe_ok(["5_3"], htf, use_team_rev=True, team_rev=None, **kw) is False
    # ultra_flags 도 두 모드 모두에 같은 스위치를 건다
    strict, raw = engine.ultra_flags(["5_3"], htf, 1.0, "rev", 12.0, daily_gap=2.0,
                                     use_team_rev=True, use_team_h_rev=True,
                                     team_rev={"T1": True, "T0": False, "H": True})
    assert strict is False and raw is False
    print("  ✓ 안전픽 게이트 — 3·4번 스위치 ON 이면 팀 역배열 필수 · 없으면 차단")


# --------------------------------------------------- 4) 프리셋 / 설정 저장
def test_c12_preset_turns_on_2_3_4():
    fresh()
    s = trader.apply_preset("c12")
    assert s["use_pc1"] is True and s["use_team_rev"] is True and s["use_team_h_rev"] is True
    assert engine.pc1_enabled() is True, "2번은 이평선 계산 자체 — 엔진 스위치까지 켜져야 한다"
    # 기존 C12 값은 그대로
    assert s["budget_per_stock"] == 400000 and s["order_krw_5_3"] == 400000
    assert s["order_krw_10_5"] == 250000 and s["skip_midday"] is True
    assert s["daily_loss_limit"] == -60000, "C12 = 현재 운용 금액(5↔3 40만·10↔5 25만·일일 -6만)"
    assert s["rolling_trigger_pct"] == 6.0 and s["session_mode"] == "all"
    assert trader.preset_name(s) == "c12"

    d = trader.apply_preset("default")
    assert d["use_pc1"] is False and d["use_team_rev"] is False and d["use_team_h_rev"] is False
    assert engine.pc1_enabled() is False, "🛡️ 현행 복원이면 8가중 원형으로 돌아간다"
    assert d["budget_per_stock"] == 150000 and d["order_krw_5_3"] == 0
    assert trader.preset_name(d) == "default"
    print("  ✓ 🚀 C12 프리셋 = 기존 값 + 2+3+4 ON · 🛡️ 현행 복원 = 15만×10 + 2+3+4 OFF")


def test_old_settings_file_defaults_off():
    d = fresh()
    import json
    with open(os.path.join(d, "trader.json"), "w", encoding="utf-8") as f:
        json.dump({"settings": {"budget_per_stock": 150000, "max_positions": 10,
                                "stop_pct": -6.0, "session_mode": "all",
                                "settings_version": 2},
                   "state": {"enabled": False, "mode": "paper"}}, f)
    trader.reload()
    s = trader.settings()
    assert s["use_pc1"] is False and s["use_team_rev"] is False and s["use_team_h_rev"] is False
    assert engine.pc1_enabled() is False
    print("  ✓ 옛 trader.json — 2+3+4 키가 없으면 OFF(현행)로 읽힌다")


def test_config_api_roundtrip_includes_switches():
    fresh()
    import server
    cli = server.app.test_client()
    j = cli.post("/api/trader/config", json={"preset": "c12"}).get_json()
    assert j["ok"] and j["settings"]["use_pc1"] is True and j["preset"] == "c12"
    j2 = cli.post("/api/trader/config", json={"preset": "default"}).get_json()
    assert j2["settings"]["use_team_rev"] is False and j2["preset"] == "default"
    j3 = cli.post("/api/trader/config", json={"settings": {"use_pc1": True,
                                                           "use_team_rev": True}}).get_json()
    assert j3["settings"]["use_pc1"] is True and j3["settings"]["use_team_rev"] is True
    assert engine.pc1_enabled() is True
    print("  ✓ /api/trader/config — 2+3+4 스위치 저장·조회 포함")


# ------------------------------------------------- 5) 자동매매가 실제로 막는다
def test_buy_blocked_without_team_rev_under_c12():
    fresh()
    trader.apply_preset("c12")
    hooks(res_for(team=(False, True, True)))       # 1번팀이 역배열 아님
    trader.set_enabled(True)
    assert trader._buy_pass(at(9, 30)) == [], "3번 ON — 1번팀이 역배열 아니면 안 산다"
    feed = trader.snapshot()["scan_feed"]
    why = " ".join(e.get("reason") or "" for e in feed)
    assert "1번팀" in why, feed
    print("  ✓ C12(3번 ON) — 1번팀 역배열 아니면 매수 안 함 · 탐색 로그에 사유")


def test_buy_blocked_without_team_h_rev_under_c12():
    fresh()
    trader.apply_preset("c12")
    hooks(res_for(team=(True, True, False)))       # 하팀만 아님
    trader.set_enabled(True)
    assert trader._buy_pass(at(9, 30)) == []
    why = " ".join(e.get("reason") or "" for e in trader.snapshot()["scan_feed"])
    assert "하팀" in why, why
    print("  ✓ C12(4번 ON) — 하팀 역배열 아니면 매수 안 함")


def test_buy_passes_with_team_rev_under_c12():
    fresh()
    trader.apply_preset("c12")
    hooks(res_for(price=9900, team=(True, True, True)))
    trader.set_enabled(True)
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1 and acts[0]["qty"] == 40, acts      # 5↔3 40만
    print("  ✓ C12 + 팀 역배열 모두 충족 — 정상 매수(5↔3 40만)")


def test_default_preset_ignores_team_flags():
    fresh()
    trader.apply_preset("default")                 # 2+3+4 OFF
    hooks(res_for(price=10000, team=(False, False, False)))
    trader.set_enabled(True)
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1, "현행 기본은 팀 역배열을 보지 않는다(8가중 원형)"
    print("  ✓ 🛡️ 현행 기본 — 팀 역배열 OFF 면 예전처럼 매수")


# --------------------------------------------------------- 6) 화면·캐시
def test_ui_has_2_3_4_toggles():
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        html = f.read()
    for i in ("tPc1", "tTeamRev", "tTeamHRev"):
        assert 'id="%s"' % i in html, i
    for k in ("use_pc1", "use_team_rev", "use_team_h_rev"):
        assert k in html, k
    assert "2+3+4 게이트" in html and "2+3+4" in html      # 2026-12-17: 이름을 "🧩 2+3+4 게이트"로 (구 C12 명칭 제거)
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    import re
    m = re.search(r"radar-shell-v(\d+)", sw)
    assert m and int(m.group(1)) >= 9, sw[:200]
    print("  ✓ 화면 토글 3개·저장 키·서비스워커 캐시 v9")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in tests:
        print("\n▶", fn.__name__)
        fn()
    print("\n✅ %d개 통과 (C12 2+3+4)" % len(tests))
