"""⚡ 키움 WebSocket 실시간 시세 — `0B` 파싱 · 1분봉 빌더 · 집계 · 메모리 판정 테스트.

네트워크를 타지 않는다. REAL 메시지를 직접 넣고, 프리로드 봉을 직접 심어서
"틱 → 1분봉 → 3·5·15·30·60분봉 → 짝선 돌파 → ⚡ 초단타 안전픽"까지 확인한다.

검증 항목
 1) `0B` values 파싱 — 부호·쉼표·`_AL`/`_NX` 코드 정규화, 누적거래대금 백만원→억원
 2) 1분봉 빌더 — 같은 분 갱신(고가·저가·종가·거래량), 분이 바뀌면 마감 봉 통지
 3) 거래량은 누적거래량 차이 우선(놓친 틱 보정), 리셋이면 단건 값
 4) 1분봉 → 3·5·10·15·30·60분봉 집계 격자
 5) 봉 저장소 길이 상한(메모리) · 오늘 봉만 실시간 봉으로 갈아 끼우기
 6) REAL 수신 → 상태(틱 수·마지막 틱 시각)와 콜백
 7) 메모리 봉만으로 5↔3 당일 첫 돌파 + 15·30·60 역배열 + 일봉 역배열 + 거래대금 → ⚡ 안전픽
 8) 재접속 백오프 · 실시간 URL 호스트 추출
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-ws-"))

import engine  # noqa: E402
import trader  # noqa: E402
import ws_feed  # noqa: E402

KST = engine.KST
NOW = dt.datetime.now(KST)
TODAY = NOW.replace(hour=0, minute=0, second=0, microsecond=0)


# --------------------------------------------------------------------- 도우미
def tick(price=10000.0, vol=5.0, acc=5.0, ts=None, chg=0.5, tv=120.0, hms="100500"):
    return {"code": "005930", "price": price, "vol": vol, "acc_vol": acc,
            "chg": chg, "tv_eok": tv, "time": hms,
            "ts": ts if ts is not None else int(NOW.timestamp())}


def real_msg(*rows):
    return {"trnm": "REAL", "data": list(rows)}


def row(item="005930", price="+10000", vol="+12", acc="1200", tv="5000",
        chg="+0.50", hms="100500", typ="0B"):
    return {"type": typ, "item": item, "name": "주식체결",
            "values": {"20": hms, "10": price, "12": chg, "15": vol,
                       "13": acc, "14": tv}}


def session_minutes(day, start=(9, 0), end=(15, 30)):
    out = []
    t = day.replace(hour=start[0], minute=start[1], second=0, microsecond=0)
    e = day.replace(hour=end[0], minute=end[1], second=0, microsecond=0)
    while t < e:
        out.append(int(t.timestamp()))
        t += dt.timedelta(minutes=1)
    return out


def build_1m(slope=0.02, rebound=1.2, vol=1000, today_minutes=61, days=21):
    """21거래일 1분봉 — 완만한 하락 뒤 오늘 마지막 4분 반등 (5↔3 첫 돌파 모양)."""
    days_list = [TODAY - dt.timedelta(days=d) for d in range(days - 1, -1, -1)]
    bars = []
    p = 10000.0
    for d in days_list:
        mins = session_minutes(d)
        if d == TODAY:
            mins = mins[:today_minutes]
        for i, t in enumerate(mins):
            p -= slope * (1 + 0.01 * (i % 7))
            bars.append({"t": t, "o": p, "h": p + 0.3, "l": p - 0.3, "c": p, "v": vol})
    for k, b in enumerate(bars[-4:]):
        add = rebound * (k + 1) / 4.0
        b["o"] += add * 0.5
        b["c"] += add
        b["h"] += add + 0.3
        b["l"] += add * 0.5
    return bars


def seeded_feed(code="005930", bars=None, fake_5_3=False):
    """프리로드와 같은 상태 — 1·5·15·60분봉을 심고 3·10·30분봉을 집계한다.

    `fake_5_3=True` 면 5↔3 판정에 **포착 1건을 직접 주입**한다(아래 `_inject_5_3`).
    2026-12-12 부터 5↔3 은 5/3배수(11↔18.33) — 상위·하위 이평이 **같은 시간창**을
    덮게 되어, 완만한 합성 봉에서는 '상위 돌파 + 하위 미돌파'가 잘 나오지 않는다
    (실제 키움 분봉에서는 30종목×2일에 34건꼴). 배관(ws→trader) 테스트는
    판정 결과를 주입해 확인하고, 배수·행 구성은 `test_frac_pairs.py` 에서 본다.
    """
    bars = bars or build_1m()
    f = ws_feed.Feed()
    f.seed(code, "1", bars)
    today0 = ws_feed.day_start(bars[-1]["t"])
    prev = [b for b in bars if b["t"] < today0]
    # 프로드로드와 같은 모양 — 3·5·15·60분봉을 과거 봉 **직접**에서 만든다.
    #  (3분봉을 오늘 1분봉에서만 집계하면 555봉 장기 5선을 못 채운다)
    for tf in (3, 5, 15, 60):
        f.seed(code, str(tf), ws_feed.resample(prev, tf))
    f.derive(code)
    with f._lock:
        b = f._books[code]
        b.price = bars[-1]["c"]
        b.chg = 0.5
        b.tv_eok = 12.5
        b.daily = [{"t": int((TODAY - dt.timedelta(days=i)).timestamp()), "o": 0, "h": 0,
                    "l": 0, "c": 10000 + 5 * i, "v": 1} for i in range(79, 0, -1)]
        b.daily_align = engine.daily_align(b.daily)["daily_align"]
    if fake_5_3:
        _inject_5_3(f)
    return f


def _inject_5_3(f):
    """`f.judge()` 결과의 5↔3 에 당일 첫 돌파 포착 1건을 넣는다(테스트 전용)."""
    orig = f.judge

    def judge(code, *a, **kw):
        r = orig(code, *a, **kw)
        if r and "tf_5_3" in r:
            row = {"n": 22, "n2": 36.67, "supported": True,
                   "ma_h": r["tf_5_3"]["last_high"], "ma_l": r["tf_5_3"]["last_low"] * 1.001,
                   "over": True, "under": True, "matched": True, "gap": 0.0, "room": 0.1,
                   "new_break": True, "today_break": True, "break_state": engine.BREAK_FIRST,
                   "break_time": "10:00", "mark_low": [], "prev_over": False}
            r["tf_5_3"]["hits"] = list(r["tf_5_3"].get("hits") or []) + [row]
            r["tf_5_3"]["best"] = row
        return r

    f.judge = judge


# ------------------------------------------------------------------- 1) 파싱
def test_parse_tick_values():
    t = ws_feed.parse_tick(row())
    assert t["code"] == "005930"
    assert t["price"] == 10000.0
    assert t["chg"] == 0.5
    assert t["vol"] == 12.0, "부호 '+' 는 절대값으로"
    assert t["acc_vol"] == 1200.0
    assert abs(t["tv_eok"] - 50.0) < 1e-9, "누적거래대금 5,000백만원 = 50억"
    assert t["time"] == "100500"
    # 매도 체결(음수)도 거래량은 절대값
    assert ws_feed.parse_tick(row(vol="-7"))["vol"] == 7.0
    # 쉼표·_AL·_NX 정규화
    p = ws_feed.parse_tick(row(item="005930_AL", price="+12,300"))
    assert p["code"] == "005930" and p["price"] == 12300.0
    assert ws_feed.parse_tick(row(item="005930_NX"))["code"] == "005930"
    print("  ✓ 0B 파싱 — 부호·쉼표·_AL/_NX·거래대금 백만원→억원")


def test_parse_tick_rejects():
    assert ws_feed.parse_tick(row(typ="0A")) is None, "0B 만 체결 틱이다"
    assert ws_feed.parse_tick({"type": "0B", "item": "005930", "values": {"10": "0"}}) is None
    assert ws_feed.parse_tick({"type": "0B", "item": "BAD", "values": {"10": "100"}}) is None
    assert ws_feed.parse_tick(None) is None
    print("  ✓ 다른 type·현재가 0·이상한 코드는 버린다")


# --------------------------------------------------------------- 2) 1분봉
def test_minute_bar_builder_rolls_over():
    b = ws_feed.Book("005930")
    t0 = int(NOW.replace(hour=10, minute=5, second=0, microsecond=0).timestamp())
    b.add_tick(tick(price=10000, vol=10, acc=10, ts=t0))
    b.add_tick(tick(price=10040, vol=5, acc=15, ts=t0 + 15))
    b.add_tick(tick(price=9980, vol=5, acc=20, ts=t0 + 40))
    s1 = b.series[1]
    assert len(s1) == 1
    assert (s1.o[0], s1.h[0], s1.l[0], s1.c[0], s1.v[0]) == (10000, 10040, 9980, 9980, 20)
    assert b.price == 9980
    closed, hot = b.add_tick(tick(price=9990, vol=3, acc=23, ts=t0 + 60))
    assert closed is not None and int(closed["t"]) == t0
    assert closed["c"] == 9980 and closed["v"] == 20, "분이 바뀌면 직전 봉을 마감으로 알린다"
    assert len(s1) == 2 and s1.o[1] == 9990 and int(s1.t[1]) == t0 + 60
    print("  ✓ 1분봉 — 같은 분은 고가·저가·종가·거래량 갱신, 분이 바뀌면 마감 봉 통지")


def test_volume_delta_and_reset():
    b = ws_feed.Book("005930")
    t0 = int(NOW.replace(hour=9, minute=0, second=0, microsecond=0).timestamp())
    b.add_tick(tick(price=10000, vol=3, acc=1000, ts=t0))
    assert b.series[1].v[0] == 3, "첫 틱은 단건 거래량"
    b.add_tick(tick(price=10000, vol=99, acc=1012, ts=t0 + 1))
    assert b.series[1].v[0] == 15, "누적거래량 차이(12)를 쓴다 — 놓친 틱 보정"
    b.add_tick(tick(price=10000, vol=4, acc=4, ts=t0 + 2))     # 장 시작 리셋
    assert b.series[1].v[0] == 19
    print("  ✓ 거래량 = 누적거래량 차이(없거나 리셋이면 단건 거래량)")


def test_resample_grid():
    base = int(NOW.replace(hour=9, minute=0, second=0, microsecond=0).timestamp())
    rows = [{"t": base + i * 60, "o": 100 + i, "h": 101 + i, "l": 99 + i,
             "c": 100.5 + i, "v": 10} for i in range(10)]
    m5 = ws_feed.resample(rows, 5)
    assert len(m5) == 2
    assert m5[0]["t"] == base and m5[0]["o"] == 100 and m5[0]["c"] == 104.5 and m5[0]["v"] == 50
    assert m5[1]["t"] == base + 300 and m5[1]["o"] == 105
    m3 = ws_feed.resample(rows, 3)
    assert [b["t"] - base for b in m3] == [0, 180, 360, 540]
    print("  ✓ 1분봉 → 3·5분봉 집계 — 한국시각 정각 격자")


def test_series_trim_and_replace_today():
    s = ws_feed.Series(1, max_bars=5)
    base = int(NOW.timestamp())
    s.extend([{"t": base + i, "o": i, "h": i, "l": i, "c": i, "v": 1} for i in range(10)])
    assert len(s) == 5 and int(s.t[0]) == base + 5, "오래된 봉부터 버려 상한 유지"
    s.drop_from(base + 8)
    assert len(s) == 3 and s.last_t() == base + 7
    print("  ✓ 봉 저장소 — 상한 유지·오늘 구간만 버리고 다시 채우기")


# ------------------------------------------------------------- 3) 수신·상태
def test_handle_real_updates_status_and_callbacks():
    # 이 테스트는 고정 시각("100500")을 쓰는 합성 틱이라 벽시계 편차 검사(2026-12-15 패치)를 끈다
    _lim, ws_feed.MAX_TICK_SKEW_S = ws_feed.MAX_TICK_SKEW_S, float("inf")
    f = ws_feed.Feed()
    seen = {"tick": [], "minute": []}
    f.on_tick = lambda code, t, hot: seen["tick"].append((code, t["price"], hot))
    f.on_minute = lambda code, bar: seen["minute"].append((code, bar))
    f._handle_real(real_msg(row(hms="100500")))
    st = f.status()
    assert st["ticks"] == 1 and st["last_tick_at"]
    assert seen["tick"] and seen["tick"][0][0] == "005930"
    # 같은 분 두 번째 틱 → 마감 없음 / 다음 분이면 마감 콜백
    f._handle_real(real_msg(row(hms="100530", price="+10100")))
    assert not seen["minute"]
    f._handle_real(real_msg(row(hms="100600", price="+10150")))
    assert len(seen["minute"]) == 1
    assert f.status()["ticks"] == 3
    ws_feed.MAX_TICK_SKEW_S = _lim
    print("  ✓ REAL 수신 — 틱 수·마지막 시각·틱/1분봉 마감 콜백")


def test_status_off_before_start():
    f = ws_feed.Feed()
    st = f.status()
    assert st["connected"] is False and st["subscribed"] == 0 and st["state"] in ("off", "connecting")
    assert ws_feed.Feed.available() is (ws_feed.websockets is not None)
    print("  ✓ 시작 전 상태 — 미연결·구독 0")


# --------------------------------------------------------------- 4) 메모리 판정
def test_judge_from_memory_bars_is_ultra():
    f = seeded_feed()
    res = f.judge("005930")
    assert res and res["source"] == "ws"
    assert res["bars"]["1"] >= 60 and res["bars"]["60"] >= 30
    for key in ("tf_5_3", "tf_3_1", "tf_15_10", "tf_30_15", "tf_60_30"):
        assert key in res
    assert res["tf_15_10"]["htf_align"] == engine.ALIGN_REV
    assert res["tf_30_15"]["htf_align"] == engine.ALIGN_REV
    assert res["tf_60_30"]["htf_align"] == engine.ALIGN_REV
    # 직하위 프레임 배열(5↔3→3분)도 함께 실린다 — 안전픽 2차 조건
    assert "htf_align_low" in res["tf_5_3"] and "htf_align_low" in res["tf_10_5"]
    # 같은 프레임의 일반 EMA(5·20·60) 배열도 실려 3분이 역배열(bear)이다
    assert res["tf_5_3"]["ema_align_low"] == engine.EMA_BEAR, res["tf_5_3"].get("ema_align_low")
    assert "ema_align_low" in res["tf_10_5"]
    assert res["daily_align"] in (engine.ALIGN_REV, engine.ALIGN_MIX)
    # 5↔3 은 5/3배수 짝(11↔18.33 … 555↔925)으로 판정한다
    assert engine.pairs_for_tf("5_3") is engine.PAIRS_5_3
    assert engine.PAIRS_5_3[0] == (11, 18.33) and engine.PAIRS_5_3[-1] == (555, 925)
    # 완만한 합성 봉에서는 포착이 드물게 나오므로, 포착 1건을 주입해 배관을 확인한다
    f2 = seeded_feed(fake_5_3=True)
    res2 = f2.judge("005930")
    hits = res2["tf_5_3"]["hits"]
    assert hits and hits[0]["n2"] == 36.67, hits
    assert hits[0].get("today_break") is True
    j = trader.judge(res2)
    assert j["ultra"] is True and "5_3" in j["tfs"], j
    print("  ✓ 메모리 봉만으로 5↔3 첫 돌파 + 15·30·60 역배열 + 일봉 역배열 → ⚡ 안전픽")


def test_judge_without_enough_bars():
    f = ws_feed.Feed()
    assert f.judge("005930") is None
    f.seed("005930", "1", build_1m()[-10:])
    assert f.judge("005930") is None, "봉이 30개 미만이면 판정하지 않는다"
    print("  ✓ 봉이 모자라면 판정 보류(None)")


# --------------------------------------------------------------- 5) 연결 도우미
def test_backoff_and_url():
    assert [ws_feed.backoff(i) for i in range(6)] == [2, 4, 8, 16, 30, 30]
    assert ws_feed.backoff(99) == 30
    u, scheme, host = ws_feed.ws_url("https://api.kiwoom.com")
    assert u == "wss://api.kiwoom.com:10000/api/dostk/websocket"
    assert scheme == "wss" and host == "api.kiwoom.com"
    assert ws_feed.ws_url("https://mockapi.kiwoom.com")[0].startswith("wss://mockapi.kiwoom.com:10000")
    urls = ws_feed.candidate_urls("https://api.kiwoom.com")
    assert urls[0].endswith("/api/dostk/websocket") and urls[1].endswith("/api/websocket")
    print("  ✓ 재접속 2→30초 백오프 · REST base 에서 wss 호스트 추출")


def test_set_codes_caps_and_dedupes():
    f = ws_feed.Feed()
    f.set_codes(["005930", "005930_AL", "000660", "", "BAD"] + ["%06d" % i for i in range(200)])
    codes = f.codes()
    assert codes[0] == "005930" and codes[1] == "000660"
    assert len(codes) == ws_feed.MAX_CODES == 200, len(codes)     # 그룹 2개 × 100종목
    print("  ✓ 구독 목록 — 6자리 정규화·중복 제거·최대 200종목(그룹 2개)")


def main():
    tests = [v for k, v in sorted(globals().items())
             if k.startswith("test_") and callable(v)]
    for t in tests:
        print(f"\n▶ {t.__name__}")
        t()
    print(f"\n✅ 실시간 WebSocket 테스트 {len(tests)}개 모두 통과")


if __name__ == "__main__":
    main()
