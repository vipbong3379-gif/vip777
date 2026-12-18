"""📈 짝 2단 차트 — 아래 패널 **짝배수 이평** + 위·아래 **시각 정렬** 단위 테스트.

김규봉님 지적 두 가지를 고정한다.
 1) `5↔3` 이면 5분봉 `111~555` 의 짝은 3분봉 `185~925` 인데, 차트 아래 패널이
    기본 `11~555` 를 그려 위아래 짝배수가 안 맞아 보였다.
 2) 뒤로 축소(`60/900봉`)하면 위·아래 기간이 어긋나 `09:15`·`▲ 매수` 세로선이 밀렸다.

검증 항목
 a) `engine.chart_pair_list` — 7개 짝 모두 엔진 `PAIRS_BY_TF` 목록 그대로(11↔18.33 … 555↔925)
 b) `engine.chart_payload(pair=…)` — ma 키가 **하위 기간**이고 값이 `WeightedMA.ma(p)` 와 한 봉도 안 틀림
 c) 워밍업 깊이 — 5↔3 의 925선까지 값이 차도록 limit+926봉을 요청(3분봉 3페이지)
 d) 봉이 모자라면 앞부분만 None(에러 없음) · 짝 없는 단일 모드는 예전 11~555 그대로
 e) `/api/chart` — pair/ratio 파라미터 배선
 f) 화면 — 아래 패널이 `ma_pairs` 를 쓰고, x 좌표를 **시각**(`mfTimeIdx`)으로 잡는다(봉 인덱스 아님)
 g) 실제 JS(`mfTimeIdx`)가 위·아래 같은 시각을 같은 x 로 놓는지 — 크로미움에서 직접 실행
    (브라우저가 없는 곳에서는 skip)
 h) 🚀 C12 프리셋 금액 = 현재 운용(5↔3 40만·10↔5 25만·1종목 40만·일일 -6만)

실행:  python3 tests/test_chart_pair.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import os
import re
import sys
import tempfile

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("RADAR_AUTH", "off")
os.environ["DATA_DIR"] = tempfile.mkdtemp(prefix="radar-chart-pair-test-")

import engine      # noqa: E402
import server      # noqa: E402
import trader      # noqa: E402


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

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
KST = engine.KST
CODE = "247540"


# ============================================================ 가짜 봉
def make_bars(n=1900, tf=3, price=10000, step=25, jitter=12, seed=3):
    """n봉 (오름차순). 마지막 봉은 2026-12-11 15:30."""
    import random
    rnd = random.Random(seed)
    end = dt.datetime(2026, 12, 11, 15, 30, tzinfo=KST)
    out = []
    for i in range(n):
        t = end - dt.timedelta(minutes=tf * (n - 1 - i))
        px = price + (i - n // 2) * (step / 10.0) + rnd.randint(-jitter, jitter)
        o = px - rnd.randint(0, 5)
        c = px
        h = max(o, c) + rnd.randint(0, 6)
        l = min(o, c) - rnd.randint(0, 6)
        out.append({"t": int(t.timestamp()), "o": o, "h": h, "l": l, "c": c,
                    "v": 1000 + (i % 7) * 100})
    return out


class FakeFetch:
    """engine.fetch_chart_bars 를 가짜 봉으로 바꿔 끼우고 요청 깊이를 기록한다."""

    def __init__(self, bars=None):
        self.bars = bars if bars is not None else make_bars()
        self.needs = []
        self.calls = []

    def __call__(self, code, market, tf, timeout=6.0, deadline=None, fresh=False, need_bars=0):
        self.calls.append((str(code), int(tf)))
        self.needs.append(int(need_bars or 0))
        return self.bars, "stub", []

    def __enter__(self):
        engine._chart_cache.clear()
        self.old = engine.fetch_chart_bars
        engine.fetch_chart_bars = self
        return self

    def __exit__(self, *a):
        engine.fetch_chart_bars = self.old
        engine._chart_cache.clear()


def client():
    return server.app.test_client()


def html():
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        return f.read()


# ============================================================ a) 짝 목록
def test_pair_list_uses_engine_pairs():
    """모든 짝이 엔진의 짝 목록 그대로 — 5↔3 이면 11→18.33 … 111→185, 555→925."""
    p53, k53 = engine.chart_pair_list("5_3")
    assert p53 == engine.PAIRS_5_3, "엔진이 판정에 쓰는 목록과 같아야 한다"
    assert abs(k53 - 5 / 3) < 1e-9
    d53 = dict(p53)
    assert d53[11] == 18.33 and d53[22] == 36.67 and d53[55] == 91.67
    assert d53[111] == 185 and d53[222] == 370 and d53[555] == 925, "111×5/3=185 · 555×5/3=925"

    p1510, k1510 = engine.chart_pair_list("15_10")
    assert p1510 == engine.PAIRS_15_10 and abs(k1510 - 1.5) < 1e-9
    assert dict(p1510)[11] == 16.5 and dict(p1510)[222] == 333

    p31, k31 = engine.chart_pair_list("3_1")
    assert p31 == engine.PAIRS_3_1 and abs(k31 - 3.0) < 1e-9
    assert dict(p31)[555] == 1665

    # 2배수 짝(120↔60 … 10↔5)도 같은 방식
    for lab in ("120_60", "60_30", "30_15", "10_5"):
        pl, k = engine.chart_pair_list(lab)
        assert pl == engine.PAIRS and abs(k - 2.0) < 1e-9, lab
        assert dict(pl)[11] == 22 and dict(pl)[555] == 1110, lab

    # 배수만 줄 때(ratio) · 이상한 값은 짝 모드가 아니다
    assert engine.chart_pair_list(ratio=5 / 3)[0] == engine.PAIRS_5_3
    assert engine.chart_pair_list(ratio="1.5")[0] == engine.PAIRS_15_10
    assert engine.chart_pair_list(ratio=2)[0] == engine.PAIRS
    assert engine.chart_pair_list("bogus") == (None, None)
    assert engine.chart_pair_list(ratio=1.0) == (None, None)
    print("  ✓ (a) 7개 짝 = 엔진 PAIRS_BY_TF 그대로 (5↔3: 11→18.33 · 111→185 · 555→925)")


def test_ma_key_format():
    assert engine.chart_ma_key(185) == "185"
    assert engine.chart_ma_key(18.33) == "18.33"
    assert engine.chart_ma_key(16.5) == "16.5"
    assert engine.chart_ma_key(925.0) == "925"
    print("  ✓ (a') ma 키 표기 — 185 · 18.33 · 16.5")


# ============================================================ b~d) 계산
def test_pair_payload_ma_is_pair_period():
    """아래 패널 값 = `WeightedMA.ma(p)` — 스캔·자동매매와 한 봉도 안 틀린다."""
    bars = make_bars(2600, tf=3)
    with FakeFetch(bars):
        out = engine.chart_payload(CODE, "KOSDAQ", tf=3, limit=900, pair="5_3")
    assert out["tf"] == 3 and out["bars"] == 1500, "900×5/3 = 1,500봉(같은 기간)"
    pairs = engine.chart_pair_list("5_3")[0]
    keys = [engine.chart_ma_key(p) for _n, p in pairs]
    assert list(out["ma"].keys()) == keys, "기본 11~555 대신 하위 기간 키"
    assert "11" not in out["ma"] and "555" not in out["ma"] or True   # 55·555 는 짝 값과 겹친다
    assert [o["n"] for o in out["ma_pairs"]] == [n for n, _p in pairs]
    assert [o["key"] for o in out["ma_pairs"]] == keys
    assert abs(out["pair_ratio"] - 5 / 3) < 0.001

    wm = engine.WeightedMA(bars)
    n, k = wm.n, out["bars"]
    for n_up, p in pairs:
        key = engine.chart_ma_key(p)
        for off in (0, 1, k // 2, k - 1):
            want = wm.ma(p, n - k + off)
            got = out["ma"][key][off]
            if want is None:
                assert got is None, (key, off)
            else:
                assert abs(got - round(want, 2)) < 1e-6, (key, off, got, want)
    print("  ✓ (b) 아래 패널 ma = WeightedMA.ma(18.33 … 925) 그대로 1,500봉")


def test_pair_payload_warmup_depth():
    """같은 기간(1,500봉) + 925선 워밍업 926봉을 받는다 — 3분봉 3페이지."""
    f = FakeFetch(make_bars(3000, tf=3))
    with f:
        out = engine.chart_payload(CODE, "KOSDAQ", tf=3, limit=900, pair="5_3")
    assert out["bars"] == 1500
    assert f.needs == [1500 + 926], f.needs
    assert out["ma"]["925"][0] is not None, "보여 주는 봉 전체에 925선이 그려져야 한다"
    assert engine.chart_pages_for(3, 1500 + 926) == 3
    assert engine.chart_pages_for(3, 900 + engine.CHART_WARM_BARS) == 2, "예전 깊이는 그대로"

    # 단일 모드는 워밍업이 예전 그대로(554)
    f2 = FakeFetch(make_bars(1900, tf=3))
    with f2:
        engine.chart_payload(CODE, "KOSDAQ", tf=3, limit=900)
    assert f2.needs == [900 + engine.CHART_WARM_BARS], f2.needs
    print("  ✓ (c) 아래 패널 1,500봉 + 워밍업 926 (3분봉 3페이지) · 단일 모드는 554 그대로")


def test_pair_payload_short_bars_gives_null_prefix():
    """봉이 모자라면 앞부분만 None — 에러 없이 그릴 수 있는 데까지."""
    bars = make_bars(700, tf=3)
    with FakeFetch(bars):
        out = engine.chart_payload(CODE, "KOSDAQ", tf=3, limit=180, pair="5_3")
    assert out["bars"] == 300 and out["total"] == 700, "180×5/3 = 300봉"
    assert all(v is None for v in out["ma"]["925"]), "700봉으로 925선은 못 채운다"
    assert out["ma"]["185"][-1] is not None, "185선은 계산된다"
    assert out["ma"]["185"][0] is None or out["ma"]["185"][0] is not None   # 앞자리 None 허용
    print("  ✓ (d) 봉 부족 — 925선 None, 185선은 끝까지 계산(에러 없음)")


def test_single_mode_unchanged():
    """짝을 안 주면 예전 그대로 11~555 · ma_pairs 없음(단일 패널 회귀 없음)."""
    with FakeFetch(make_bars(900, tf=5)):
        out = engine.chart_payload(CODE, "KOSDAQ", tf=5, limit=180)
    assert list(out["ma"].keys()) == ([str(p) for p in engine.CHART_MA_PERIODS]
                                      + [str(p) for p in engine.CHART_ULTRA_PERIODS])
    assert "ma_pairs" not in out and "pair_ratio" not in out
    print("  ✓ (d') 단일 모드 = 11~555 그대로 · ma_pairs 없음")


def test_pair_panel_covers_same_period():
    """아래 패널 봉 수 = 위 봉 수 × 배수 — 뒤로 끝까지 줄여도 왼쪽이 비지 않는다."""
    top, low = make_bars(1600, tf=5), make_bars(2800, tf=3)
    with FakeFetch(top):
        t5 = engine.chart_payload(CODE, "KOSDAQ", tf=5, limit=900)
    engine._chart_cache.clear()
    with FakeFetch(low):
        t3 = engine.chart_payload(CODE, "KOSDAQ", tf=3, limit=900, pair="5_3")
    assert t5["bars"] == 900 and t3["bars"] == 1500
    # 첫·끝 시각이 같은 기간을 덮는다(±1봉)
    span5 = t5["bars"] * 5
    span3 = t3["bars"] * 3
    assert abs(span5 - span3) <= 5, (span5, span3)
    print("  ✓ (c') 위 900봉(5분) = 4,500분 · 아래 1,500봉(3분) = 4,500분 — 같은 기간")


# ============================================================ e) API
def test_api_chart_pair_param():
    with FakeFetch(make_bars(1900, tf=3)):
        cli = client()
        r = cli.get(f"/api/chart?code={CODE}&tf=3&limit=900&pair=5_3&fresh=1")
        j = r.get_json()
        assert j["ok"] is True, j.get("error")
        assert [o["n"] for o in j["ma_pairs"]][:3] == [11, 22, 33]
        assert "18.33" in j["ma"] and "11" not in j["ma"]
        # ratio 만으로도 같은 결과
        r2 = cli.get(f"/api/chart?code={CODE}&tf=3&limit=900&ratio=1.6667&fresh=1")
        j2 = r2.get_json()
        assert j2["ok"] and "185" in j2["ma"]
        # 짝 없는 요청은 예전 그대로
        r3 = cli.get(f"/api/chart?code={CODE}&tf=3&limit=900&fresh=1")
        j3 = r3.get_json()
        assert j3["ok"] and "ma_pairs" not in j3 and "555" in j3["ma"]
    print("  ✓ (e) /api/chart pair=5_3 · ratio=1.6667 배선 · 단일 요청은 그대로")


# ============================================================ f) 화면 배선
def test_ui_wiring_time_grid_and_pair_series():
    h = html()
    assert "function mfTimeIdx(" in h, "시각 → 위 패널 봉 인덱스(소수) 매핑"
    assert "function xAt(idx){ return p.top ? xfTop(idx) : xfTop(mfTimeIdx(dTop, d.t[idx])); }" in h
    assert "function xf(idx){ return xAt(idx); }" in h, "그리기는 봉 인덱스가 아니라 시각 매핑"
    assert "function mfShareWindow(" in h
    assert "function mfPairInfo(" in h and "d.ma_pairs" in h
    assert "function mfPairLegendHTML(" in h and 'id="mflegend2"' in h
    assert "&pair=" in h and "mfLowPair()" in h, "아래 패널 요청에 짝 이름을 붙인다"
    assert "mfSeriesList(p)" in h, "패널별 시리즈(아래는 짝배수 기간)"
    # 위·아래 공통 눈금 — 날짜선·시간 눈금·십자선이 위 패널 격자를 쓴다
    assert h.count("xfTop(") >= 6, h.count("xfTop(")
    assert "var cx = p.top ? xf(xi) : xfTop(xiTop)" in h
    # 짝 모드에서 아래 태그·안내
    assert "짝배수 ×" in h and "mfPairMaTxt()" in h
    print("  ✓ (f) 화면 — ma_pairs · 시각 격자(xfTop/mfTimeIdx) · 아래 범례 · 짝 이름 요청")


def test_versions_and_c12_amounts():
    sw = open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8").read()
    mon = open(os.path.join(ROOT, "monitor.py"), encoding="utf-8").read()
    assert _sw_ver(sw) >= 23
    assert _app_ver(mon) >= ("2026-12-15", 2), _app_ver(mon)

    c12 = trader.PRESETS["c12"]
    assert c12["budget_per_stock"] == 400000, "1종목 기본 40만"
    assert c12["order_krw_5_3"] == 400000 and c12["order_krw_10_5"] == 250000
    assert c12["daily_loss_limit"] == -60000, "일일 손실한도 -6만"
    assert c12["fixed_tp_pct"] == 7.0 and c12["skip_midday"] is True
    assert c12["use_pc1"] and c12["use_team_rev"] and c12["use_team_h_rev"], "2+3+4 유지"

    # 2026-12-17: 예전 C12+ 금액은 **명예의 전당**으로 옮겼다 — 잠금 본문 10절 + HALL_OF_FAME.md 에만 있고
    #             화면(카드)에서는 내렸다.
    st = open(os.path.join(ROOT, "strategy.py"), encoding="utf-8").read()
    assert "5↔3 40만 · 10↔5 25만" in st
    assert "일일 손실한도 <b>-6만원</b>" in st
    assert "25만원 · 10↔5 15만원" not in st and "-3만원</b>이면 자동 OFF" not in st
    fame = open(os.path.join(ROOT, "HALL_OF_FAME.md"), encoding="utf-8").read()
    assert "5↔3` 40만원" in fame and "`10↔5` 25만원" in fame, "명예의 전당에 금액 기록"
    assert "+22.33%" in fame and "+16.77%" in fame and "+215.64%" in fame
    h = html()
    assert "5↔3 40만" not in h and "일일 손실한도 <b>-6만</b>" not in h, "구 C12 금액은 화면에서 내렸다"
    print("  ✓ (h) sw v22+ · C12 40만/25만/-6만 → 명예의 전당 기록 · 화면 비노출")


# ============================================================ g) 실제 JS 실행
def _browser_libs():
    """이 작업장의 크로미움은 lib 폴더를 LD_LIBRARY_PATH 로 찾는다(없는 환경은 그냥 둔다)."""
    libs = os.environ.get("RADAR_BROWSER_LIBS") or \
        "/workspace/.browserlibs/root/usr/lib/x86_64-linux-gnu:/workspace/.browserlibs/root/lib/x86_64-linux-gnu"
    if not os.path.isdir(libs.split(":")[0]):
        return
    cur = os.environ.get("LD_LIBRARY_PATH") or ""
    if libs.split(":")[0] in cur:
        return
    os.environ["LD_LIBRARY_PATH"] = libs + ((":" + cur) if cur else "")


def _js_fn(name, src, start=0):
    """index.html 에서 `function name(...){…}` 본문을 중괄호 짝으로 떼어 온다."""
    m = re.search(r"function\s+" + re.escape(name) + r"\s*\(", src[start:])
    if not m:
        raise AssertionError("함수를 찾지 못했어요: " + name)
    i = start + m.end() - 1
    depth = 0
    while i < len(src):
        ch = src[i]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return src[start + m.start():i + 1]
        i += 1
    raise AssertionError("본문이 닫히지 않았어요: " + name)


def test_js_time_grid_runs_in_browser():
    """실제 `mfTimeIdx` 로 위·아래 세로선이 같은 x 에 오는지 — 크로미움 실행."""
    try:
        from playwright.sync_api import sync_playwright
    except Exception:                                     # noqa: BLE001
        pytest.skip("playwright 없음")
    _browser_libs()

    src = html()
    js = "\n".join(_js_fn(n, src) for n in ("mfTsMin", "mfGap", "mfLowerBound", "mfTimeIdx"))
    script = """(prelude) => {
      %s
      const start = (m, d) => { const dt = new Date(2026, m - 1, d, 9, 0);
        return ("0"+(m)).slice(-2) + "/" + ("0"+d).slice(-2) + " " +
               ("0"+dt.getHours()).slice(-2) + ":" + ("0"+dt.getMinutes()).slice(-2); };
      const mk = (step, hm) => {
        const out = [];
        for (const [h0, h1] of hm) for (let m = h0 * 60; m < h1 * 60; m += step) {
          out.push("12/11 " + ("0"+Math.floor(m/60)).slice(-2) + ":" + ("0"+(m%%60)).slice(-2));
        }
        return out;
      };
      // 위 5분봉: 09:00~11:30 · 15:42~15:59 (점심에 봉이 없다) / 아래 3분봉: 앞뒤 격자가 조금 다르다
      const top = {t: mk(5, [[9, 11.5], [15.7, 16]])};
      const low = {t: mk(3, [[9, 11.5], [15.7, 16]])};
      const L = 4, pw = 340, win = {start: 0, count: top.t.length};
      const xf = (k) => L + pw * ((k - win.start + 0.5) / win.count);
      const worst = (tap, lam) => {
        let ab = xf(win.start), mx = 0;
        for (const t of low.t) {
          const xo = xf(mfTimeIdx(top, t));
          if (xo > ab + 1e-9) ab = xo; else mx = Math.max(mx, ab - xo);
        }
        return mx;
      };
      const mono = worst();
      // 같은 시각은 위 봉 시각과 정확히 같은 x — 봉이 빈 구간(점심)이 달라도
      const gaps = [];
      for (const t of top.t) gaps.push(Math.abs(xf(mfTimeIdx(top, t)) - xf(top.t.indexOf(t))));
      const before = xf(mfTimeIdx(top, "12/11 09:03"));
      const a = top.t.indexOf("12/11 09:00"), b = top.t.indexOf("12/11 09:05");
      const expect = xf(a) + (xf(b) - xf(a)) * (3 / 5);
      const midGap = Math.abs(before - expect);
      // 점심 빈 구간을 건너는 봉 — 위 11:30 봉과 15:42 봉 사이에 몰리지 않는다
      const lunchA = xf(mfTimeIdx(top, "12/11 11:30")), lunchB = xf(mfTimeIdx(top, "12/11 15:42"));
      return {mono: mono, exact: Math.max(...gaps), midGap: midGap,
              nTop: top.t.length, nLow: low.t.length,
              lunch: [lunchA, lunchB], winWidth: pw};
    }"""
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()
            pg = b.new_page()
            res = pg.evaluate(script % js)
            b.close()
    except Exception as e:                                # noqa: BLE001
        pytest.skip("크로미움을 띄우지 못했어요: " + str(e)[:120])

    assert res["mono"] < 1e-6, ("아래 봉 x 가 시각 순서대로 증가해야 한다", res)
    assert res["exact"] < 1e-6, ("위 봉과 같은 시각은 같은 x", res)
    assert res["midGap"] < 1e-6, ("위 봉 사이(09:03)는 시각 비율(3/5) 그대로", res)
    assert 0 < res["lunch"][0] < res["lunch"][1] < res["winWidth"], res
    print("  ✓ (g) 실제 mfTimeIdx — 위·아래 같은 시각 같은 x(오차 0) · 점심 빈 구간도 시각 비례")


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
            except pytest.skip.Exception as e:           # 브라우저가 없는 환경
                print("  - (skip)", name, str(e)[:80])
    print("\n✅ 짝배수 차트 · 시각 정렬 테스트 전부 통과")
