"""📈 분봉 차트 API(/api/chart) — 8가중 이평 14선 + EMA(5·20·60) 시계열 단위 테스트.

네트워크 없이 `engine.fetch_chart_bars` 를 가짜 봉으로 바꿔 끼워 검증한다.
차트 계산은 스캔·자동매매와 **같은** engine.WeightedMA 를 쓰므로, 그 값과
한 봉도 어긋나지 않는지(계열 길이·정렬·555선 유무)를 본다.

검증 항목
 1) ma/ema 시계열이 WeightedMA·ema_series 와 같은 값(표본 위치 대조)
 2) 가격이 일정하면 모든 이평이 그 가격 (공식이 맞다는 불변식)
 3) 봉이 555개 미만이면 555선은 None, 600봉 이상이면 값이 채워진다
 4) /api/chart — tf·limit 검증(1·3·5·10·15·30·60, 30~300봉), 시각 문자열 형식
 5) 종목명(q) 검색, 조회 실패 시 ok=false, 20초 캐시와 fresh=1
 6) 🔐 잠금이 켜져 있으면 세션 없이는 401

실행:  python3 tests/test_chart.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import functools
import os
import sys
import tempfile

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

    def __call__(self, code, market, tf, timeout=6.0, deadline=None, fresh=False):
        self.calls.append((str(code), int(tf), bool(fresh)))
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
    assert engine.chart_tf("10분") == 10
    assert engine.chart_tf(None) == 5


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
    assert set(j["ma"]) == {str(p) for p in engine.CHART_MA_PERIODS}
    assert set(j["ema"]) == {"5", "20", "60"}


def test_api_chart_validates_tf_and_limit():
    with FakeFetch(make_bars(700)):
        j = client().post("/api/chart", json={"code": CODE, "tf": "7", "limit": "5"}).get_json()
        assert j["ok"] and j["tf"] == 5 and j["bars"] == 30
        j2 = client().get(f"/api/chart?code={CODE}&tf=60&limit=9999").get_json()
        assert j2["tf"] == 60 and j2["bars"] == 300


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
