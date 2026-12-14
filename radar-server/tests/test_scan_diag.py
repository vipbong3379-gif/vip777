"""🛠️ 탐색 로그 중복 제거 · 게이트별 탈락·근접 탈락·커버리지 진단 — 단위 테스트.

김규봉님 요청(2026-12-14): 화면 로그가 같은 종목·같은 사유로 5~12초마다 도배되고,
"왜 안 샀는지"가 게이트별로 얼마나 걸렸는지·100종목을 실제로 얼마나 보고 있는지
밖에서(또는 화면 한 줄로) 알 수 없었다.

검증 항목
 1) 같은 (종목·결과·사유)가 120초 안에 또 오면 로그에 안 쌓이고, today_scanned 는 그대로 센다
 2) 사유·종목이 다르면 따로 쌓인다 · pass(매수 성공)는 접지 않는다 · 120초가 지나면 다시 쌓인다
 3) 중복 제거가 매수·판정 주기(WS_HOT_GAP_S·WS_JUDGE_GAP_S·_ws_judged)를 건드리지 않는다
 4) _ws_try_buy 진단 — res None(판정 불가)·짝선 돌파 없음까지 게이트로 세고, 돌파 뒤 후속 조건 탈락은
    근접 탈락(최대 5종목)에 code·name·tfs·why·at 로 남긴다
 5) 커버리지 — ws_feed.loaded 수·최근 5/10분 고유 판정 종목 수·hot/cool 큐 마지막 판정 시각
 6) monitor.payload() · snapshot() 에 읽기 전용 scan_diag 가 실린다(민감정보 없음)

실행:  python3 tests/test_scan_diag.py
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

os.environ.setdefault("RADAR_AUTH", "off")
os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-scandiag-"))

import engine  # noqa: E402
import monitor  # noqa: E402
import trader  # noqa: E402

KST = engine.KST
trader.AUTOLOOP = False
trader.WS_AUTOSTART = False

CODE = "005930"
OTHER = "000660"


def fresh(**settings):
    d = tempfile.mkdtemp(prefix="radar-scandiag-")
    os.environ["DATA_DIR"] = d
    trader._ws_feed_obj = None
    trader.reload()
    trader._candidates_fn = None
    trader._scan_fn = None
    trader._price_fn = None
    trader._client_factory = None
    with trader._ws_lock:
        for m in (trader._ws_meta, trader._ws_judged, trader._ws_hot, trader._ws_cool,
                  trader._ws_prices, trader._ws_held, trader._ws_exit):
            m.clear()
        trader._ws_state.update({"loaded": 0, "pool": 0, "error": "", "loading": False})
    if settings:
        trader.update_settings(settings)
    return d


def at(hh, mm, day=11):
    return dt.datetime(2026, 12, day, hh, mm, tzinfo=KST)


def ultra_res(price=10000, prev_close=9900):
    """engine.scan_stock 결과 모양 — ⚡ 초단타 안전픽 조건을 모두 만족(테스트 사본)."""
    res = {"price": price, "prev_close": prev_close, "daily_align": "rev",
           "daily_gap_pct": 2.0, "today_tv_eok": 12.0, "last_time": "09:30", "source": "test"}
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
    res["tf_10_5"]["htf_align"] = "rev"
    res["tf_10_5"]["htf_align_low"] = "rev"
    res["tf_10_5"]["ema_align_low"] = "bear"
    res["tf_10_5"]["long5_align_low"] = "rev"
    return res


class FakeFeed:
    """`ws_feed.Feed` 대신 — loaded/judge 만 흉내 낸다(네트워크·봉 없이 진단만 본다)."""

    def __init__(self, res=None):
        self.res = res
        self.calls = 0

    def loaded(self, code=None):
        return True

    def judge(self, code, **kw):
        self.calls += 1
        return self.res

    def status(self):
        return {"subscribed": 0, "ticks": 0}


def hook_feed(res=None, code=CODE, name="테스트종목"):
    ff = FakeFeed(res)
    trader._ws_feed_obj = ff
    with trader._ws_lock:
        trader._ws_meta[code] = {"name": name, "market": "KOSPI", "chg": 0.5}
    return ff


def gate_count(diag, label):
    for g in diag["gates"]:
        if g["why"] == label:
            return g["n"]
    raise AssertionError(f"게이트 없음: {label}")


# ------------------------------------------------ 1) 중복 제거 · today_scanned 분리
def test_feed_dedup_keeps_today_scanned():
    fresh()
    added = [trader._scan_feed_add(CODE, "삼성전자", "skip", "짝선 돌파 없음") for _ in range(3)]
    feed = trader._scan_feed_view()
    assert added == [True, False, False], added
    assert len(feed) == 1 and feed[0]["reason"] == "짝선 돌파 없음", feed
    assert trader.snapshot()["scan_progress"]["today_scanned"] == 3, "중복이어도 오늘 훑은 건수는 센다"
    d = trader.scan_diag_view()
    assert d["today_scanned"] == 3 and d["suppressed"] == 2, d
    print("  ✓ 같은 종목·사유 3번 → 로그 1줄 · 오늘 탐색 3건 · 접힌 2건")


def test_feed_dedup_key_is_code_result_reason():
    fresh()
    trader._scan_feed_add(CODE, "삼성전자", "skip", "짝선 돌파 없음")
    trader._scan_feed_add(CODE, "삼성전자", "skip", "10↔5·5↔3 미돌파")   # 사유 다름
    trader._scan_feed_add(OTHER, "SK하이닉스", "skip", "짝선 돌파 없음")  # 종목 다름
    feed = trader._scan_feed_view()
    assert len(feed) == 3, feed
    assert [e["code"] for e in feed] == [OTHER, CODE, CODE], feed
    assert trader.snapshot()["scan_progress"]["today_scanned"] == 3
    print("  ✓ 종목·사유가 다르면 따로 쌓인다(최신이 앞) · today_scanned 3")


def test_pass_never_deduped_and_window_expires():
    fresh()
    for _ in range(2):
        assert trader._scan_feed_add(CODE, "삼성전자", "pass", "⚡ 실시간 안전픽 · 10주 매수") is True
    assert len(trader._scan_feed_view()) == 2, "pass 는 접지 않는다"
    # 120초가 지난 것으로 치면 다시 한 줄 쌓인다
    key = (CODE, "skip", "짝선 돌파 없음")
    trader._scan_feed_add(CODE, "삼성전자", "skip", "짝선 돌파 없음")
    assert len(trader._scan_feed_view()) == 3
    with trader._lock:
        trader._scan_feed_seen[key] = time.time() - trader.SCAN_DEDUP_S - 1
    assert trader._scan_feed_add(CODE, "삼성전자", "skip", "짝선 돌파 없음") is True
    assert len(trader._scan_feed_view()) == 4
    print("  ✓ pass 는 늘 기록 · 120초 지나면 같은 사유도 다시 쌓인다")


def test_buy_and_judge_periods_untouched():
    fresh(max_positions=5)
    assert trader.WS_HOT_GAP_S == 5.0 and trader.WS_JUDGE_GAP_S == 12.0
    with trader._ws_lock:
        trader._ws_judged[CODE] = 123.0
        trader._ws_judged[OTHER] = 456.0
    trader._scan_feed_add(CODE, "삼성전자", "skip", "짝선 돌파 없음")
    with trader._ws_lock:
        assert trader._ws_judged[CODE] == 123.0 and trader._ws_judged[OTHER] == 456.0, \
            "로그 중복 제거가 판정 시각을 건드리면 안 된다"
    print("  ✓ 중복 제거는 _ws_judged·판정 간격에 손대지 않는다")


def test_ws_buy_scan_still_respects_gaps():
    fresh(max_positions=5)
    ff = hook_feed(ultra_res())
    trader.set_enabled(True)
    now = at(9, 30)
    wall = time.time()
    with trader._ws_lock:
        trader._ws_hot[CODE] = wall
        trader._ws_judged[CODE] = wall                 # 방금 판정 — 아직 5초 안 지남
    assert trader._ws_buy_scan(now) == [] and ff.calls == 0, "간격 안에 다시 판정하면 안 된다"
    with trader._ws_lock:
        trader._ws_hot[CODE] = wall
        trader._ws_judged[CODE] = wall - trader.WS_HOT_GAP_S - 1
    trader._ws_buy_scan(now)
    assert ff.calls == 1, "5초가 지나면 hot 큐에서 다시 판정한다"
    trader.set_enabled(False)
    print("  ✓ 실시간 판정 간격(WS_HOT_GAP_S·WS_JUDGE_GAP_S)은 그대로")


# ------------------------------------------------ 2) 게이트별 탈락 · 근접 탈락
def test_none_result_counted():
    fresh()
    hook_feed(None)
    assert trader._ws_try_buy(CODE) is None
    d = trader.scan_diag_view()
    assert gate_count(d, "판정 불가") == 1, d["gates"]
    assert d["judged_n"] == 1
    cov = d["coverage"]
    assert cov["judged_5m"] == 1 and cov["judged_10m"] == 1 and cov["judged_total"] == 1, cov
    assert trader._scan_feed_view() == [], "판정 불가(res None)는 로그 도배를 막으려 남기지 않는다"
    print("  ✓ res None(판정 불가)도 게이트로 세고 커버리지에 포함 · 로그는 안 남김")


def test_no_pair_break_counted_without_feed():
    fresh()
    res = ultra_res()
    for key, _lab, _h, _l in engine.TF_SPECS:
        res[key]["hits"] = []
    hook_feed(res)
    assert trader._ws_try_buy(CODE) is None
    d = trader.scan_diag_view()
    assert gate_count(d, "짝선 돌파 없음") == 1, d["gates"]
    assert trader.snapshot()["scan_progress"]["today_scanned"] == 0, "로그를 안 남겼으니 today_scanned 도 0"
    assert trader._scan_feed_view() == [], "짝선 돌파 없음은 화면 로그에 안 쌓는다(도배 방지)"
    print("  ✓ '짝선 돌파 없음'(not j['tfs'])도 실시간 판정 통계에 들어간다")


def test_near_miss_top5_after_break():
    fresh()
    res = ultra_res()
    res["tf_10_5"]["hits"] = []                     # 트리거는 5↔3 하나만
    res["tf_5_3"]["ema_align_low"] = "bull"          # 돌파는 나왔는데 직하위 EMA 정배열
    hook_feed(res)
    assert trader._ws_try_buy(CODE) is None
    d = trader.scan_diag_view()
    assert gate_count(d, "직하위 역배열(3선·EMA·장기5)") == 1, d["gates"]
    assert len(d["near"]) == 1, d["near"]
    near = d["near"][0]
    assert set(near) == {"code", "name", "tfs", "why", "at"}, near
    assert near["code"] == CODE and near["name"] == "테스트종목", near
    assert "5_3" in near["tfs"] and "EMA" in near["why"], near
    assert len(near["at"]) == 8 and near["at"].count(":") == 2, near
    assert trader._scan_feed_view()[0]["code"] == CODE, "돌파까지 나온 종목은 로그에 사유가 보인다"
    print("  ✓ 돌파 뒤 후속 역배열에서 탈락 → '아까운 종목' + 사유 로그")


def test_near_miss_dedup_and_cap5():
    fresh()
    res = ultra_res()
    res["tf_10_5"]["hits"] = []                     # 트리거는 5↔3 하나만
    res["tf_5_3"]["ema_align_low"] = "bull"
    for i in range(7):
        hook_feed(res, code="%06d" % (100 + i), name="종목%d" % i)
        trader._ws_try_buy("%06d" % (100 + i))
    d = trader.scan_diag_view()
    assert len(d["near"]) == trader.NEAR_MAX == 5, d["near"]
    assert [e["code"] for e in d["near"]] == ["000106", "000105", "000104", "000103", "000102"], d["near"]
    assert gate_count(d, "직하위 역배열(3선·EMA·장기5)") == 7
    print("  ✓ 근접 탈락은 최신순 최대 5종목 · 게이트 건수는 전부 센다")


def test_pass_counted_and_feed_recorded():
    fresh()
    hook_feed(ultra_res())
    real = trader._enter
    trader._enter = lambda *a, **k: {"code": CODE, "qty": 10}
    try:
        act = trader._ws_try_buy(CODE)
    finally:
        trader._enter = real
    assert act and act["qty"] == 10
    d = trader.scan_diag_view()
    assert d["passed"] == 1 and d["judged_n"] == 1, d
    feed = trader._scan_feed_view()
    assert feed and feed[0]["result"] == "pass" and "실시간 안전픽" in feed[0]["reason"], feed
    print("  ✓ 안전픽 통과는 passed 로 세고 로그에 남긴다")


# ------------------------------------------------ 3) 커버리지·진단 노출
def test_coverage_counts_unique_codes_and_ages():
    fresh()
    ff = hook_feed(ultra_res())
    trader.set_enabled(True)
    now = at(9, 30)
    wall = time.time()
    with trader._ws_lock:
        trader._ws_hot[CODE] = wall
        trader._ws_judged[CODE] = wall - 20
        trader._ws_cool[OTHER] = wall
        trader._ws_meta[OTHER] = {"name": "SK하이닉스", "market": "KOSPI", "chg": 0.4}
    trader._ws_buy_scan(now)
    d = trader.scan_diag_view()
    cov = d["coverage"]
    assert ff.calls == 2, ff.calls
    assert cov["judged_5m"] == 2 and cov["judged_total"] == 2, cov
    assert cov["cool_queue"] == 0 and cov["hot_queue"] == 0, cov
    assert cov["last_judged_age_s"] is not None and cov["last_judged_age_s"] < 5, cov
    assert cov["last_hot_age_s"] is not None and cov["last_cool_age_s"] is not None, cov
    assert set(cov) >= {"loaded", "pool", "subscribed", "judged_5m", "judged_10m",
                        "judged_total", "last_judged_age_s"}, cov
    # 10분이 지난 판정은 5분 커버리지에서 빠진다
    with trader._lock:
        trader._diag["judged"][CODE] = time.time() - 301
    cov = trader.scan_diag_view()["coverage"]
    assert cov["judged_5m"] == 1 and cov["judged_10m"] == 2, cov
    trader.set_enabled(False)
    print("  ✓ 최근 5/10분 고유 종목 수 · hot/cool 마지막 판정 시각 · 큐 크기")


def test_payload_and_snapshot_carry_scan_diag():
    fresh()
    trader._scan_feed_add(CODE, "삼성전자", "skip", "짝선 돌파 없음")
    hook_feed(None)
    trader._ws_try_buy(CODE)
    d = monitor.payload()["scan_diag"]
    for k in ("day", "dedup_s", "today_scanned", "suppressed", "judged_n", "passed",
              "gates", "near", "coverage"):
        assert k in d, k
    assert d["dedup_s"] == trader.SCAN_DEDUP_S and d["today_scanned"] == 1, d
    assert gate_count(d, "판정 불가") == 1, d["gates"]
    snap = trader.snapshot()
    assert "scan_diag" in snap and snap["scan_diag"]["coverage"]["judged_5m"] == 1, snap.get("scan_diag")
    blob = repr(monitor.payload()).lower()
    for bad in ("token", "pin_hash", "pin_salt", "appkey", "secret"):
        assert bad not in blob, bad
    print("  ✓ monitor.payload()·snapshot() 에 scan_diag(읽기 전용·민감정보 없음)")


def test_day_roll_resets_diag():
    fresh()
    hook_feed(None)
    trader._ws_try_buy(CODE)
    trader._scan_feed_add(CODE, "삼성전자", "skip", "짝선 돌파 없음")
    with trader._lock:
        trader._scan["day"] = "2026-12-10"
        trader._diag["day"] = "2026-12-10"
    trader._roll_day(at(9, 30, day=11))
    d = trader.scan_diag_view()
    assert d["day"] == "2026-12-11" and d["judged_n"] == 0 and d["near"] == [], d
    assert all(g["n"] == 0 for g in d["gates"]), d["gates"]
    assert d["suppressed"] == 0 and d["today_scanned"] == 0, d
    print("  ✓ 날이 바뀌면 게이트·근접 탈락·커버리지를 새로 센다")


def main():
    tests = [v for k, v in sorted(globals().items())
             if k.startswith("test_") and callable(v) and v.__module__ == __name__]
    for t in tests:
        print(f"\n▶ {t.__name__}")
        t()
    print(f"\n✅ 탐색 로그·진단 테스트 {len(tests)}개 모두 통과")


if __name__ == "__main__":
    main()
