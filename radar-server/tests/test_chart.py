"""📈 분봉 차트 API(/api/chart) — 8가중 이평 14선 + EMA(5·20·60) 시계열 단위 테스트.

네트워크 없이 `engine.fetch_chart_bars` 를 가짜 봉으로 바꿔 끼워 검증한다.
차트 계산은 스캔·자동매매와 **같은** engine.WeightedMA 를 쓰므로, 그 값과
한 봉도 어긋나지 않는지(계열 길이·정렬·555선 유무)를 본다.

검증 항목
 1) ma/ema 시계열이 WeightedMA·ema_series 와 같은 값(표본 위치 대조)
 2) 가격이 일정하면 모든 이평이 그 가격 (공식이 맞다는 불변식)
 3) 봉이 555개 미만이면 555선은 None, 600봉 이상이면 값이 채워진다
 4) /api/chart — tf·limit 검증(1·3·5·10·15·30·60·120, 30~900봉), 시각 문자열 형식
 5) 종목명(q) 검색, 조회 실패 시 ok=false, 20초 캐시와 fresh=1
 6) 🔐 잠금이 켜져 있으면 세션 없이는 401
 7) 🆕 tf=120 — 키움 60분봉(tic 60)을 받아 2시간 격자로 집계(aggregate_grid), 555선까지 계산
     (실제 fetch_chart_bars 경로 — engine._kc_chart 만 가짜 rows 로 바꿔 끼운다)
 8) 🆕 과거 900봉 — limit=900 클램프 · 900봉 요청 시 이평 워밍업까지 받는 페이지 수
     (5~60분봉 2페이지 · 120분봉 4페이지) · 얕게 받아 둔 20초 캐시는 더 깊은 요청에 다시 받기

실행:  python3 tests/test_chart.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import functools
import os
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("RADAR_AUTH", "off")
os.environ["DATA_DIR"] = tempfile.mkdtemp(prefix="radar-chart-test-")

import auth      # noqa: E402
import engine    # noqa: E402
import server    # noqa: E402

KST = engine.KST
CODE = "247540"


# ============================================================ 가짜 봉
def make_bars(n=700, tf=5, price=10000, step=25, jitter=12, flat=False, seed=3):
    """n봉 (오름차순). flat=True 면 가격이 일정. 마지막 봉은 2026-12-11 15:30."""
    rnd = __import__("random").Random(seed)
    end = dt.datetime(2026, 12, 11, 15, 30, tzinfo=KST)
    out = []
    for i in range(n):
        t = end - dt.timedelta(minutes=tf * (n - 1 - i))
        px = price if flat else price + (i - n // 2) * (step / 10.0) + rnd.randint(-jitter, jitter)
        o = px if flat else px - rnd.randint(0, 5)
        c = px
        h = max(o, c) + (0 if flat else rnd.randint(0, 6))
        l = min(o, c) - (0 if flat else rnd.randint(0, 6))
        out.append({"t": int(t.timestamp()), "o": o, "h": h, "l": l, "c": c,
                    "v": 1000 + (i % 7) * 100})
    return out


class FakeFetch:
    """engine.fetch_chart_bars 를 바꿔 끼우고 호출 기록을 남긴다."""

    def __init__(self, bars=None, error=None, bars_by_tf=None):
        self.bars = bars if bars is not None else make_bars()
        self.bars_by_tf = bars_by_tf or {}
        self.error = error
        self.calls = []
        self.needs = []                     # 요청받은 깊이(봉 수) — 워밍업 포함

    def __call__(self, code, market, tf, timeout=6.0, deadline=None, fresh=False, need_bars=0):
        self.calls.append((str(code), int(tf), bool(fresh)))
        self.needs.append(int(need_bars or 0))
        if self.error:
            raise RuntimeError(self.error)
        bars = self.bars_by_tf.get(int(tf)) or self.bars
        return bars, "stub", []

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


# ============================================================ 1~3 계산
def test_ma_series_matches_weighted_ma():
    bars = make_bars(700)
    with FakeFetch(bars):
        out = engine.chart_payload(CODE, "KOSDAQ", tf=5, limit=180)
    wm = engine.WeightedMA(bars)
    n, k = wm.n, out["bars"]
    assert k == 180 and n == 700
    for p in engine.CHART_MA_PERIODS:
        ser = out["ma"][str(p)]
        assert len(ser) == k, (p, len(ser))
        for off in (0, 1, 37, k - 1):                 # 앞·중간·끝 표본
            want = wm.ma(p, n - k + off)
            got = ser[off]
            if want is None:
                assert got is None, (p, off)
            else:
                assert abs(got - round(want, 2)) < 1e-6, (p, off, got, want)
    # EMA(5·20·60)도 같은 방식
    for p in engine.CHART_EMA_PERIODS:
        want = engine.ema_series(wm.closes, p)[n - k:]
        got = out["ema"][str(p)]
        assert len(got) == k
        for off in (0, k - 2, k - 1):
            if want[off] is None:
                assert got[off] is None
            else:
                assert abs(got[off] - round(want[off], 2)) < 1e-6
    # 캔들·시각은 마지막 k봉 그대로
    assert out["t"][-1] == engine.hhmm(bars[-1]["t"])
    assert out["c"][-1] == engine._px(bars[-1]["c"])
    assert len(out["v"]) == k


def test_flat_price_ma_equals_price():
    """가격이 일정하면 8가중 평균도 그 가격 — 공식이 어긋나면 여기서 깨진다."""
    bars = make_bars(650, flat=True, price=8000)
    with FakeFetch(bars):
        out = engine.chart_payload(CODE, "KOSDAQ", tf=5, limit=120)
    for p in engine.CHART_MA_PERIODS:
        vals = [v for v in out["ma"][str(p)] if v is not None]
        assert vals, p
        assert all(abs(v - 8000) < 1e-6 for v in vals), (p, vals[:3])
    for p in engine.CHART_EMA_PERIODS:
        vals = [v for v in out["ema"][str(p)] if v is not None]
        assert all(abs(v - 8000) < 1e-6 for v in vals)


def test_555_needs_600_bars():
    short = make_bars(300)
    with FakeFetch(short):
        out = engine.chart_payload(CODE, "KOSDAQ", tf=5, limit=180)
    assert out["total"] == 300
    assert all(v is None for v in out["ma"]["555"]), "555봉이 모자라면 값이 없어야 한다"
    assert any(v is not None for v in out["ma"]["222"])       # 222봉은 계산된다
    long_bars = make_bars(620)
    with FakeFetch(long_bars):
        out2 = engine.chart_payload(CODE, "KOSDAQ", tf=5, limit=60)
    assert out2["ma"]["555"][-1] is not None
    assert out2["ma"]["555"][0] is not None


def test_yahoo_fallback_buckets():
    """키움 중계가 막혔을 때의 야후 fallback — 10분봉은 5분봉에서 집계한다."""
    five = make_bars(400, tf=5)
    one = make_bars(600, tf=1)
    old = engine.fetch_bars

    def fake(symbol, interval, rng, timeout=4.5, max_attempts=3, deadline=None):
        return one if interval == "1m" else five

    engine.fetch_bars = fake
    try:
        bars10 = engine._yahoo_chart_bars(CODE, "KOSDAQ", 10)
        bars3 = engine._yahoo_chart_bars(CODE, "KOSDAQ", 3)
    finally:
        engine.fetch_bars = old
    assert bars10 and len(bars10) < len(five)
    gaps = {bars10[i + 1]["t"] - bars10[i]["t"] for i in range(len(bars10) - 1)}
    assert gaps <= {600}, "10분봉 간격은 600초"
    assert bars3 and len(bars3) < len(one), "3분봉은 1분봉 3개를 묶는다"


def test_payload_limits_and_tf():
    with FakeFetch(make_bars(700)):
        assert engine.chart_payload(CODE, "KOSDAQ", tf=7, limit=5)["tf"] == 5
        assert engine.chart_payload(CODE, "KOSDAQ", tf="60", limit=9999)["tf"] == 60
        out = engine.chart_payload(CODE, "KOSDAQ", tf=3, limit=10)
        assert out["bars"] == 30                       # 최소 30봉
        assert out["tf_label"] == "3분봉"
        assert engine.chart_payload(CODE, "KOSDAQ", tf="120", limit=60)["tf"] == 120
        assert engine.chart_payload(CODE, "KOSDAQ", tf="120분")["tf_label"] == "120분봉"
    assert engine.chart_tf("10분") == 10
    assert engine.chart_tf("120") == 120
    assert engine.chart_tf(None) == 5


# ============================================================ 🆕 과거 900봉
def test_limit_max_is_900():
    """차트 조회 한도 300 → 900 — 그 위는 900봉으로 잘리고 아래는 30봉으로 올라간다."""
    assert engine.CHART_LIMIT_MAX == 900 and engine.CHART_LIMIT_MIN == 30
    assert engine.chart_limit(900) == 900
    assert engine.chart_limit(5000) == 900
    assert engine.chart_limit("900") == 900
    assert engine.chart_limit(1) == 30
    assert engine.chart_limit(None) == engine.CHART_LIMIT_DEFAULT


def test_limit_900_has_full_ma_warmup():
    """900봉을 보여 줄 때 555선까지 값이 차 있어야 한다(워밍업 1,454봉)."""
    f = FakeFetch(make_bars(1800))
    with f:
        out = engine.chart_payload(CODE, "KOSDAQ", tf=5, limit=900)
    assert out["total"] == 1800 and out["bars"] == 900
    assert len(out["t"]) == 900 and len(out["c"]) == 900
    for p in engine.CHART_MA_PERIODS:
        assert len(out["ma"][str(p)]) == 900
    assert out["ma"]["555"][0] is not None, "900봉 전체에 555선이 그려져야 한다"
    assert out["ema"]["60"][0] is not None
    # 워밍업까지 요청했는지 — 900 + 554
    assert f.needs == [900 + engine.CHART_WARM_BARS], f.needs


def test_pages_cover_900_with_warmup():
    """페이지 수 — 기본(180봉)은 그대로, 900봉은 워밍업까지 받도록 깊어진다."""
    warm = engine.CHART_WARM_BARS
    assert engine.chart_pages_for(5, 180 + warm) == 1        # 예전과 같은 깊이(1페이지)
    assert engine.chart_pages_for(5, 900 + warm) == 2        # 5분봉은 2페이지(1,800봉)
    assert engine.chart_pages_for(60, 900 + warm) == 2
    assert engine.chart_pages_for(120, 900 + warm) == 4      # 60분봉 2개를 묶으므로 2배
    assert engine.chart_pages_for(1, 900 + warm) == 2        # 1·3분봉은 원래 2페이지
    assert engine.chart_pages_for(120, 0) == engine.CHART_PAGES[120]
    # 실제 fetch 경로가 그 페이지 수로 _kc_chart 를 부르는지
    seen = []
    rows = _kc_rows_60m(60)
    old = engine._kc_chart
    engine._kc_chart = lambda cd, tic, pages, timeout=6.0, attempts=3, deadline=None: (
        seen.append((str(tic), int(pages))) or rows)
    try:
        engine.fetch_chart_bars(CODE, "KOSDAQ", 120, need_bars=900 + warm)
        engine.fetch_chart_bars(CODE, "KOSDAQ", 5, need_bars=900 + warm)
    finally:
        engine._kc_chart = old
    assert seen[0] == ("60", 4), seen
    assert seen[1] == ("5", 2), seen


def test_deeper_request_refetches_shallow_cache():
    """180봉으로 받아 둔 20초 캐시 — 900봉 요청이 오면 더 깊게 다시 받는다."""
    f = FakeFetch(make_bars(1800))
    warm = engine.CHART_WARM_BARS
    with f:
        engine.chart_payload(CODE, "KOSDAQ", tf=5, limit=180)
        assert len(f.calls) == 1
        deep = engine.chart_payload(CODE, "KOSDAQ", tf=5, limit=900)
        assert len(f.calls) == 2, "얕은 캐시로는 900봉을 못 채운다 — 다시 받아야 한다"
        assert deep["bars"] == 900
        engine.chart_payload(CODE, "KOSDAQ", tf=5, limit=900)
        assert len(f.calls) == 2, "깊게 받아 둔 캐시는 그대로 쓴다"
        shallow = engine.chart_payload(CODE, "KOSDAQ", tf=5, limit=180)
        assert len(f.calls) == 2, "깊은 캐시는 얕은 요청도 덮는다"
        assert shallow["bars"] == 180
        assert f.needs[0] == 180 + warm and f.needs[1] == 900 + warm


def test_chart_cache_memory_cap():
    """1,800봉짜리 캐시가 조합 수만큼 쌓여도 메모리 상한(봉 수 합)을 넘지 않는다."""
    big = make_bars(1800)
    with engine._chart_lock:
        engine._chart_cache.clear()
        for i in range(engine.CHART_CACHE_MAX + 10):
            engine._chart_cache[("code%d" % i, 5)] = (time.time() + i, big, "stub", [], 1454)
        engine._chart_cache_trim()
        left = len(engine._chart_cache)
        total = engine._chart_cache_bars()
        engine._chart_cache.clear()
    assert left < engine.CHART_CACHE_MAX + 10, left
    assert total <= engine.CHART_CACHE_BARS, total
    assert left >= 1, "모두 지우면 다음 화면이 느려진다"


def test_ui_chart_limit_900_and_all_button():
    """화면 배선 — 차트 요청 한도 900 · '전체'는 받아 둔 과거를 끝까지(예전엔 60봉으로 돌아갔다)."""
    html = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                             "static", "index.html"), encoding="utf-8").read()
    assert "var MF_LIMIT = 900" in html, "차트 요청 한도가 900봉이어야 한다"
    assert '"&limit=" + MF_LIMIT' in html
    reset = html.split("function mfReset()", 1)[1][:300]
    assert "count: Math.max(MF_ZMIN, d.c.length)" in reset, reset
    assert "count: mfDefaultCount(d.c.length)" not in reset, "'전체'가 60봉으로 돌아가면 900봉을 못 본다"


# ============================================================ 🆕 120분봉
def _grid_days(n=150, end=dt.date(2026, 12, 11)):
    """평일 n일(오름차순) — 60분봉 09:00~15:00 격자의 기준."""
    out, d = [], end
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d)
        d -= dt.timedelta(days=1)
    return sorted(out)


def _bars_60m(days=150, price=10000.0):
    """60분봉 bars(오름차순) — 하루 7봉(09:00…15:00)."""
    out, px = [], price
    for day in _grid_days(days):
        for h in range(9, 16):
            t = dt.datetime(day.year, day.month, day.day, h, 0, tzinfo=KST)
            px += 5.0
            out.append({"t": int(t.timestamp()), "o": px - 3, "h": px + 6, "l": px - 6,
                        "c": px, "v": 1000})
    return out


def _kc_rows_60m(days=150, price=10000.0):
    """ka10080 응답 모양(최신순) — cntr_tm 12자리 + 부호·쉼표 없는 가격."""
    rows = []
    for b in _bars_60m(days, price):
        ts = dt.datetime.fromtimestamp(b["t"], KST).strftime("%Y%m%d%H%M%S")
        rows.append({"cntr_tm": ts, "open_pric": str(int(b["o"])), "high_pric": str(int(b["h"])),
                     "low_pric": str(int(b["l"])), "cur_prc": str(int(b["c"])),
                     "trde_qty": str(int(b["v"]))})
    return rows[::-1]


def test_tf120_builds_2hour_bars_from_60min():
    """tf=120 은 키움 tic 60 을 받아 2시간 격자(09–11·11–13·13–15·15)로 묶는다."""
    rows = _kc_rows_60m(40)
    days = _grid_days(40)
    seen = []
    old = engine._kc_chart

    def fake_kc(cd, tic, pages, timeout=6.0, attempts=3, deadline=None):
        seen.append((str(cd), str(tic), int(pages)))
        return rows

    engine._kc_chart = fake_kc
    try:
        bars, source, errors = engine.fetch_chart_bars(CODE, "KOSDAQ", 120)
    finally:
        engine._kc_chart = old
    assert seen and seen[0][1] == "60", "120분봉은 60분봉(tic 60)으로 받아야 한다"
    assert seen[0][2] == engine.CHART_PAGES[120], "555선까지 볼 만큼 60분봉을 깊게 받는다"
    assert len(bars) == 40 * 4, "하루 4봉(09–11·11–13·13–15·15)"
    assert engine.hhmm(bars[0]["t"]) == days[0].strftime("%m/%d") + " 09:00"
    assert bars[1]["t"] - bars[0]["t"] == 7200, "같은 날 2시간 간격"
    assert bars[4]["t"] - bars[3]["t"] > 7200, "날이 바뀌면 다음날 09:00 부터"
    # 집계: 09시+10시 두 봉 → 시가=09시 시가, 종가=10시 종가, 고가/저가 극값, 거래량 합
    first_day = [b for b in _bars_60m(40) if engine._day(b["t"]) == days[0]]
    assert bars[0]["o"] == engine._px(first_day[0]["o"])
    assert bars[0]["c"] == engine._px(first_day[1]["c"])
    assert bars[0]["h"] == engine._px(first_day[1]["h"])
    assert bars[0]["l"] == engine._px(first_day[0]["l"])
    assert bars[0]["v"] == first_day[0]["v"] + first_day[1]["v"]


def test_tf120_payload_has_555_and_api():
    """120분봉도 같은 이평 계산 — 150일(600봉)이면 555선이 채워지고 API 로도 120 이 나간다."""
    rows = _kc_rows_60m(150)
    old = engine._kc_chart
    engine._kc_chart = lambda cd, tic, pages, timeout=6.0, attempts=3, deadline=None: rows
    try:
        engine._chart_cache.clear()
        out = engine.chart_payload(CODE, "KOSDAQ", tf=120, limit=120)
        j = client().get(f"/api/chart?code={CODE}&tf=120&limit=120").get_json()
        j2 = client().get(f"/api/chart?code={CODE}&tf=999").get_json()
    finally:
        engine._kc_chart = old
        engine._chart_cache.clear()
    assert out["tf"] == 120 and out["tf_label"] == "120분봉"
    assert out["total"] == 600 and out["bars"] == 120
    assert out["ma"]["555"][-1] is not None, "120분봉 600개면 555선이 계산된다"
    assert out["t"][-1].endswith(":00")
    assert j["ok"] is True and j["tf"] == 120 and len(j["c"]) == 120
    assert set(j["ma"]) == ({str(p) for p in engine.CHART_MA_PERIODS}
                            | {str(p) for p in engine.CHART_ULTRA_PERIODS})
    assert j2["tf"] == engine.CHART_DEFAULT_TF       # 허용 밖 tf 는 기본 5


def test_tf120_yahoo_fallback_aggregates():
    """키움 중계가 막혔을 때도 야후 60분봉을 2시간 격자로 묶는다."""
    bars60 = _bars_60m(20)
    calls = []
    old = engine.fetch_bars

    def fake(symbol, interval, rng, timeout=4.5, max_attempts=3, deadline=None):
        calls.append((interval, rng))
        return bars60

    engine.fetch_bars = fake
    try:
        got = engine._yahoo_chart_bars(CODE, "KOSDAQ", 120)
    finally:
        engine.fetch_bars = old
    assert calls and calls[0][0] == "60m"
    assert len(got) == 20 * 4
    assert got[1]["t"] - got[0]["t"] == 7200


# ============================================================ 4~5 API
def test_api_chart_payload():
    with FakeFetch(make_bars(700)):
        r = client().get(f"/api/chart?code={CODE}&tf=5&limit=120")
    assert r.status_code == 200
    j = r.get_json()
    assert j["ok"] is True and j["code"] == CODE
    assert j["tf"] == 5 and j["bars"] == 120
    assert len(j["t"]) == 120 and len(j["c"]) == 120
    assert j["t"][0].count(":") == 1 and "/" in j["t"][0]   # 'MM/DD HH:MM'
    assert set(j["ma"]) == ({str(p) for p in engine.CHART_MA_PERIODS}
                            | {str(p) for p in engine.CHART_ULTRA_PERIODS})
    assert set(j["ema"]) == {"5", "20", "60"}


def test_api_chart_validates_tf_and_limit():
    with FakeFetch(make_bars(1800)):
        j = client().post("/api/chart", json={"code": CODE, "tf": "7", "limit": "5"}).get_json()
        assert j["ok"] and j["tf"] == 5 and j["bars"] == 30
        j2 = client().get(f"/api/chart?code={CODE}&tf=60&limit=9999").get_json()
        assert j2["tf"] == 60 and j2["bars"] == 900, "limit 상한은 900봉"
        j3 = client().get(f"/api/chart?code={CODE}&tf=5&limit=900").get_json()
        assert j3["ok"] is True and j3["bars"] == 900 and len(j3["t"]) == 900


def test_api_chart_by_name():
    with FakeFetch(make_bars(700)):
        old = server.resolve_stock
        server.resolve_stock = lambda q: ({"code": CODE, "name": "에코프로비엠", "market": "KOSDAQ"}
                                          if q == "에코프로" else None)
        try:
            j = client().get("/api/chart?q=" + "에코프로").get_json()
            bad = client().get("/api/chart?q=없는종목").get_json()
        finally:
            server.resolve_stock = old
    assert j["ok"] and j["name"] == "에코프로비엠" and j["code"] == CODE
    assert bad["ok"] is False and "찾지 못했" in bad["error"]
    assert client().get("/api/chart").status_code == 400


def test_api_chart_error_is_reported():
    with FakeFetch(error="kiwoom_al:HTTP 502"):
        j = client().get(f"/api/chart?code={CODE}&tf=5").get_json()
    assert j["ok"] is False
    assert "분봉을 받지 못했" in j["error"]


def test_api_chart_cache_and_fresh():
    f = FakeFetch(make_bars(700))
    with f:
        client().get(f"/api/chart?code={CODE}&tf=5&limit=60")
        client().get(f"/api/chart?code={CODE}&tf=5&limit=60")
        assert len(f.calls) == 1, "20초 캐시 안에서는 다시 받지 않는다"
        client().get(f"/api/chart?code={CODE}&tf=5&limit=60&fresh=1")
        assert len(f.calls) == 2, "fresh=1 은 캐시를 건너뛴다"
        client().get(f"/api/chart?code={CODE}&tf=15&limit=60")
        assert len(f.calls) == 3, "분봉이 바뀌면 따로 받는다"


# ============================================================ 6 잠금
def _auth_on(tmp=None):
    os.environ["RADAR_AUTH"] = "on"
    d = tmp or tempfile.mkdtemp(prefix="radar-chart-auth-")
    auth.set_data_dir(d)
    auth.reload()
    return d


def _auth_off():
    os.environ["RADAR_AUTH"] = "off"
    auth.set_data_dir(tempfile.mkdtemp(prefix="radar-chart-off-"))
    auth.reload()


def test_api_chart_needs_session():
    """잠금이 켜져 있으면 /api/chart 도 다른 /api/* 처럼 401 이다."""
    _auth_on()
    try:
        with FakeFetch(make_bars(700)):
            c = client()
            r = c.get(f"/api/chart?code={CODE}&tf=5")
            assert r.status_code == 401
            assert r.get_json().get("code") == "unauthorized"
            assert "c" not in (r.get_json() or {}), "잠긴 응답에 시세가 담기면 안 된다"
            # 입장 비밀번호를 정하면 그 세션으로는 열린다
            assert c.post("/api/auth/setup", json={"password": "abcd1234"}).status_code == 200
            j = c.get(f"/api/chart?code={CODE}&tf=5&limit=60").get_json()
            assert j["ok"] is True and j["bars"] == 60
    finally:
        _auth_off()


if __name__ == "__main__":
    funcs = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in funcs:
        fn()
        print("ok", fn.__name__)
    print(f"\n{len(funcs)} passed")
