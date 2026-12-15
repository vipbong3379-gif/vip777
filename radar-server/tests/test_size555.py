"""⚖️ 직하위 555 깊이 차등 사이징(1.5x / 1.0x / 0.7x) — 2026-12-15 단위 테스트.

사용자 확정(2026-12-14 밤~15 새벽): 매수 시점 **직하위 분봉**의 8가중 555선 거리
`dist_555 = (종가 − 555선) / 555선 × 100` 으로 1종목 금액 배율을 정한다.
  · `dist_555 ≤ -7.0`        → **1.5배** (깊은 자리 — 40만 → 60만)
  · `-7.0 < d ≤ -4.7`        → **1.0배** (기준)
  · `d > -4.7`               → **0.7배** (얕은 자리 — 버리지 않고 살살)
  · 555선이 없거나(None·봉 부족) 스위치 OFF → 안전하게 **1.0배**
250만 계좌 10거래일 시뮬(`work/po_sim/report_split_account_sim.md`)에서 건수·0건 일수를
그대로 두고 수익이 +27.3% 늘어 채택했다.

검증 항목
 a) engine.analyze — 짝 블록마다 `dist555`·`ma555_low`(마지막 완성봉 기준) · 555봉 미만이면 None
 b) trader.size555_mult — 3구간 경계(-7.0 · -4.7) · None 폴백 · 토글 OFF
 c) trader.sized_budget — 1.5/1.0/0.7 반영 · 1종목 주문 상한(50만×1.5=75만)
 d) trader.dist555_of — 신호 짝 우선(5↔3 → 3분 · 10↔5 → 5분) · 라벨 정규화 · 없으면 None
 e) 매수 흐름(가상) — 적용 금액·수량·장부(`positions` 555 배지)·매수 로그·푸시 문구
 f) 토글 OFF·dist555 없음 → 1.0배 · trades(체결)에 dist555·배율이 남는다
 g) 화면 — ⚖️ 스위치(기본 ON) · 저장 배선 · 보유 배지 함수 · sw v22+ · 2026-12-15.2

실행:  python3 tests/test_size555.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-s555-"))
os.environ["KIWOOM_API_GAP"] = "0.05"
os.environ.setdefault("RADAR_AUTH", "off")

import engine  # noqa: E402
import trader  # noqa: E402

import test_trader as ttr  # noqa: E402


def _sw_ver(text):
    """서비스 워커 캐시 키 버전(`radar-shell-v23` → 23) — 버전을 올릴 때마다 같이 고친다."""
    import re as _re
    m = _re.search(r"radar-shell-v(\d+)", str(text or ""))
    return int(m.group(1)) if m else 0


def _app_ver(text):
    """`APP_VERSION = "2026-12-15.3"` → (날짜, 회차) — 이 날짜·회차 이상인지만 본다."""
    import re as _re
    m = _re.search(r'APP_VERSION\s*=\s*"(\d{4}-\d{2}-\d{2})\.(\d+)"', str(text or ""))
    return (m.group(1), int(m.group(2))) if m else ("", 0)

KST = engine.KST
START = dt.date(2026, 9, 1)
BASE = int(dt.datetime.combine(START, dt.time(9, 0), tzinfo=KST).timestamp())


def bars(n=700, step_min=3, start=10000.0, drift=-1.0, vol=1000.0):
    """n봉 — drift<0 이면 하락(역배열). 마지막 종가는 `start + (n-1)*drift`."""
    out = []
    for i in range(n):
        p = start + i * drift
        out.append({"t": BASE + i * step_min * 60, "o": p, "h": p + 0.5,
                    "l": p - 0.5, "c": p, "v": vol})
    return out


def res555(dist53=None, dist105=None, price=10000):
    """⚡ 안전픽을 만족하는 scan 결과 + 짝별 dist555 — 트리거는 5↔3 하나만."""
    r = ttr.ultra_res(price=price, domino_tfs=())
    r["tf_5_3"]["dist555"] = dist53
    r["tf_5_3"]["ma555_low"] = 10800.0
    r["tf_10_5"]["dist555"] = dist105
    return r


# ------------------------------------------------------------------- a)
def test_analyze_carries_dist555():
    """engine.analyze — 직하위 분봉의 555선 거리를 짝 블록에 넣는다(555봉 미만이면 None)."""
    lo = bars(700, step_min=3, drift=-1.0)
    hi = bars(700, step_min=5, drift=-1.0)
    r = engine.analyze(hi, lo, pairs=engine.PAIRS_5_3, chart_points=0, hi_min=5, lo_min=3)
    wm = engine.WeightedMA(lo)
    ma555 = wm.ma(555)
    last = lo[-1]["c"]
    want = round((last / ma555 - 1.0) * 100.0, 2)
    assert r["ma555_low"] == round(ma555, 2), (r.get("ma555_low"), ma555)
    assert r["dist555"] == want, (r.get("dist555"), want)
    assert want < 0, "하락 봉이면 555선 아래여야 한다"
    # 555봉 미만 — 판정 불가(1.0배 폴백으로 이어진다)
    short = engine.analyze(bars(300, step_min=5, drift=-1.0), bars(300, step_min=3, drift=-1.0),
                           pairs=engine.PAIRS_5_3, chart_points=0, hi_min=5, lo_min=3)
    assert short["dist555"] is None and short["ma555_low"] is None
    print("  ✓ (a) analyze — 마지막 완성봉 종가 vs 8가중 555선 거리(%) · 555봉 미만은 None")


# ------------------------------------------------------------------- b)
def test_multiplier_tiers_and_boundaries():
    """3구간 경계 — ≤-7.0 1.5배 · (-7.0, -4.7] 1.0배 · >-4.7 0.7배 · None/OFF 1.0배."""
    ttr.fresh()
    assert trader.DEFAULTS["size_555"] is True, "기본 ON"
    f = trader.size555_mult
    assert f(-7.01) == 1.5 and f(-7.0) == 1.5 and f(-8.4) == 1.5 and f(-20.0) == 1.5
    assert f(-6.99) == 1.0 and f(-4.7) == 1.0 and f(-5.0) == 1.0
    assert f(-4.69) == 0.7 and f(-2.0) == 0.7 and f(0.0) == 0.7 and f(3.5) == 0.7
    assert f(None) == 1.0, "555선 없음(봉 부족) → 안전하게 1.0배"
    assert f("") == 1.0 and f("틀린값") == 1.0
    assert f("-8.4") == 1.5, "문자열 숫자도 읽는다"
    # 토글 OFF — 깊어도 1.0배
    s = trader.update_settings({"size_555": False})
    assert s["size_555"] is False
    assert trader.size555_mult(-9.0) == 1.0 and trader.size555_mult(0.0) == 1.0
    assert trader.size555_on() is False
    trader.reload()
    assert trader.settings()["size_555"] is False, "저장·복원"
    trader.update_settings({"size_555": True})
    assert trader.size555_on() is True
    assert trader.size555_label(1.5) == "1.5x" and trader.size555_label(1.0) == "1.0x"
    assert trader.size555_label(0.7) == "0.7x" and trader.size555_label(None) == "1.0x"
    print("  ✓ (b) 배율 — ≤-7% 1.5x · 경계 -4.7% 1.0x · >-4.7% 0.7x · None/OFF 1.0x")


# ------------------------------------------------------------------- c)
def test_sized_budget_matches_pairs():
    """짝별 금액에 배율을 곱한다 — 5↔3 40만→60만/28만 · 10↔5 25만→37.5만 · 상한 75만."""
    ttr.fresh(order_krw_5_3=400000, order_krw_10_5=250000, budget_per_stock=150000)
    s = trader.settings()
    j53 = {"tfs": ["5_3"]}
    j105 = {"tfs": ["10_5"]}
    assert trader.pair_budget(s, j53) == 400000
    assert trader.pair_budget(s, j105) == 250000
    assert trader.sized_budget(trader.pair_budget(s, j53), 1.5) == 600000      # 깊은 자리
    assert trader.sized_budget(trader.pair_budget(s, j53), 1.0) == 400000
    assert trader.sized_budget(trader.pair_budget(s, j53), 0.7) == 280000      # 얕은 자리
    assert trader.sized_budget(trader.pair_budget(s, j105), 1.5) == 375000
    # 안전 상한 — 기본 50만 × 1.5 = 75만 (설정 금액이 50만이어도 여기서 멈춘다)
    assert trader.HARD_MAX_ORDER == 750000
    assert trader.sized_budget(500000, 1.5) == 750000
    assert trader.sized_budget(900000, 1.5) == 750000, "상한 초과는 깎인다"
    assert trader.sized_budget(10000, 0.7) == trader.MIN_BUDGET, "최소 금액 아래로는 안 내려간다"
    assert trader.size555_info(res555(-8.4), {"tfs": ["5_3"]})["mult"] == 1.5
    print("  ✓ (c) 적용 금액 — 40만→60만/28만 · 25만→37.5만 · 상한 75만(50만×1.5)")


# ------------------------------------------------------------------- d)
def test_dist555_of_uses_signal_pair_frame():
    """신호 짝의 직하위 프레임을 쓴다 — 5↔3 → 3분 · 10↔5 → 5분 · 없으면 None."""
    r = res555(dist53=-8.4, dist105=-2.0)
    assert trader.dist555_of(r, {"tfs": ["5_3"]}, "5_3") == -8.4
    assert trader.dist555_of(r, {"tfs": ["10_5"]}, "10_5") == -2.0
    assert trader.dist555_of(r, {"tfs": ["10_5", "5_3"]}, "10_5") == -2.0, "신호 짝 우선"
    assert trader.dist555_of(r, {"tfs": ["10_5", "5_3"]}, "5_3") == -8.4
    assert trader.dist555_of(r, {"tfs": ["10_5", "5_3"]}, "5↔3") == -8.4, "라벨 정규화"
    # 신호 짝의 값이 없으면 나머지 트리거 짝으로 폴백, 다 없으면 None
    r2 = res555(dist53=-8.4, dist105=None)
    assert trader.dist555_of(r2, {"tfs": ["10_5", "5_3"]}, "10_5") == -8.4
    r3 = res555(dist53=None, dist105=None)
    assert trader.dist555_of(r3, {"tfs": ["5_3"]}, "5_3") is None
    assert trader.dist555_of({}, {}, "") is None
    print("  ✓ (d) 555 거리 — 신호 짝 우선(5↔3 3분 · 10↔5 5분) · 폴백 · 없으면 None")


# ------------------------------------------------------------------- e)
def _push_spy(monkeypatch_list):
    """푸시 문구를 잡아 둔다(trader._push_trade → push.send_bg)."""
    import push
    orig = push.send_bg

    def spy(title, body, tag=None, url=None, **_kw):
        monkeypatch_list.append((title, body, tag))
        return True
    push.send_bg = spy
    return orig


def _cash(amount):
    """🧪 가상 예수금을 직접 세운다 — 250만 계좌 시뮬과 같은 출발점."""
    trader._state()["paper_cash"] = float(amount)
    trader._save()
    return amount


def test_buy_applies_multiplier_end_to_end():
    """가상 매수 — 40만 × 1.5 = 60만(60주) · 장부·로그·푸시에 dist555·배율이 남는다."""
    ttr.fresh(order_krw_5_3=400000, order_krw_10_5=250000, max_positions=5,
              paper_cash=2500000)
    _cash(2500000)
    ttr.hooks(res=res555(-8.4), price=10000)
    ttr.on()
    sent = []
    orig = _push_spy(sent)
    try:
        acts = trader._buy_pass(ttr.at(9, 30))
    finally:
        import push
        push.send_bg = orig
    assert len(acts) == 1, acts
    act = acts[0]
    assert act["qty"] == 60 and float(act["price"]) == 10000.0, act      # 600,000 / 10,000
    snap = trader.snapshot()
    p = snap["positions"][0]
    assert p["dist555"] == -8.4 and p["size_mult"] == 1.5 and p["size_label"] == "1.5x", p
    assert p["budget"] == 600000, p
    assert snap["paper"]["cash"] == 2500000 - 600000, snap["paper"]
    log = [e for e in snap["log"] if e.get("side") == "buy"]
    assert log and log[0]["dist555"] == -8.4 and log[0]["size_mult"] == 1.5, log
    assert log[0]["size_label"] == "1.5x" and log[0]["budget"] == 600000, log[0]
    assert "⚖️1.5x" in str(log[0]["why"]), log[0]["why"]
    assert sent, "매수 푸시가 나가야 한다"
    body = sent[0][1]
    assert "⚖️1.5x" in body and "-8.4%" in body, body
    assert sent[0][2] and sent[0][2].startswith("radar-buy-"), sent[0]
    print("  ✓ (e) 가상 매수 — 40만×1.5 = 60만(60주) · 장부/로그/푸시에 ⚖️1.5x · -8.4%")


def test_buy_shallow_and_none_and_off():
    """얕은 자리 0.7배 · dist555 없음 1.0배 · 토글 OFF 1.0배."""
    # 얕은 자리(-2.0%) → 0.7배 (40만 → 28만 → 28주)
    ttr.fresh(order_krw_5_3=400000, max_positions=5, paper_cash=2500000)
    _cash(2500000)
    ttr.hooks(res=res555(-2.0), price=10000)
    ttr.on()
    acts = trader._buy_pass(ttr.at(9, 30))
    assert acts and acts[0]["qty"] == 28, acts
    p = trader.snapshot()["positions"][0]
    assert p["size_mult"] == 0.7 and p["size_label"] == "0.7x" and p["dist555"] == -2.0, p

    # 555선 봉 부족(dist555=None) → 1.0배 (40주)
    ttr.fresh(order_krw_5_3=400000, max_positions=5, paper_cash=2500000)
    _cash(2500000)
    ttr.hooks(res=res555(None), price=10000)
    ttr.on()
    acts = trader._buy_pass(ttr.at(9, 30))
    assert acts and acts[0]["qty"] == 40, acts
    p = trader.snapshot()["positions"][0]
    assert p["size_mult"] == 1.0 and p["dist555"] is None, p

    # 스위치 OFF — 깊은 자리여도 1.0배(40주)이고 거리는 기록만 한다
    ttr.fresh(order_krw_5_3=400000, max_positions=5, paper_cash=2500000, size_555=False)
    _cash(2500000)
    ttr.hooks(res=res555(-9.9), price=10000)
    ttr.on()
    acts = trader._buy_pass(ttr.at(9, 30))
    assert acts and acts[0]["qty"] == 40, acts
    p = trader.snapshot()["positions"][0]
    assert p["size_mult"] == 1.0 and p["size_label"] == "1.0x" and p["dist555"] == -9.9, p
    print("  ✓ (f) 얕음 0.7배 · 봉부족/OFF 1.0배 · 거리는 기록 유지")


def test_trades_carry_dist555():
    """체결(trades) — 차트·사후 대조용으로 dist555·배율이 남는다."""
    ttr.fresh(order_krw_5_3=400000, max_positions=5, paper_cash=2500000)
    _cash(2500000)
    ttr.hooks(res=res555(-8.4), price=10000)
    ttr.on()
    assert trader._buy_pass(ttr.at(9, 30))
    tr = trader.trades_for("000001")
    assert tr and tr[-1]["dist555"] == -8.4 and tr[-1]["size_label"] == "1.5x", tr
    assert tr[-1]["buy_price"] == 10000.0 and tr[-1]["qty"] == 60, tr[-1]
    print("  ✓ (f-2) trades — ▲ 매수 마커에 dist555·배율이 실린다")


# ------------------------------------------------------------------- g)
def test_ui_switch_and_badge_wiring():
    """화면 — ⚖️ 스위치(기본 ON) · 저장 배선 · 보유 배지 함수 · 버전."""
    with open(os.path.join(os.path.dirname(HERE), "static", "index.html"),
              encoding="utf-8") as f:
        html = f.read()
    safe = html[html.index('id="tsafebody"'):html.index('id="stratcard"')]
    assert 'id="tS555"' in safe, "🛡️ 안전 설정 안쪽에 스위치"
    seg = safe[safe.index('id="tS555"'):safe.index('id="tS555"') + 400]
    assert "checked" in seg, "기본 ON"
    assert "555 깊이 차등 사이징" in safe and "1.5배" in safe and "0.7배" in safe
    assert "≤-7% 1.5배" in safe and "&gt;-4.7% 0.7배" in safe
    assert '$("tS555").checked = s.size_555 !== false;' in html
    assert 'size_555: !!$("tS555").checked' in html
    assert "function s555Badge(p)" in html
    assert "s555Badge(p) + s51Badge(p) + roll" in html, "보유 행에 배지가 붙는다(🛡️ 51종 배지 뒤)"
    assert "function logS555(e)" in html and "logS555(e) + logS51(e) + am" in html, "매수 기록에도 칩"
    assert "· ⚖️ 차등 OFF" in html, "요약에 OFF 표시"
    with open(os.path.join(os.path.dirname(HERE), "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    assert _sw_ver(sw) >= 23, sw[:160]
    with open(os.path.join(os.path.dirname(HERE), "monitor.py"), encoding="utf-8") as f:
        mon = f.read()
    assert _app_ver(mon) >= ("2026-12-15", 2), _app_ver(mon)
    # 잠금 전략 규칙에도 항목이 최신화된다
    import strategy
    txt = " ".join(i for sec in strategy.payload()["sections"] for i in sec["items"])
    assert "555 깊이 차등 사이징" in txt and "75만원" in txt
    print("  ✓ (g) 화면 스위치(기본 ON) · 저장 배선 · 배지 · sw v22+ · 2026-12-15.2 · 전략 규칙")


if __name__ == "__main__":
    for fn in [v for k, v in sorted(globals().items()) if k.startswith("test_")]:
        print("\n▶", fn.__name__)
        fn()
    print("\n✅ 555 깊이 차등 사이징 테스트 전부 통과")
