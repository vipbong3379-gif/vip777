"""🧾 재무·공시(DART) 위험 필터 — 파싱·캐시·폴백·대장주 배지·3번 자동매매 차단 테스트.

네트워크 없음 — `dart_risk.set_fetcher()` 로 네이버 응답 대역을 꽂는다.
  1) 2년(3년) 연속 영업적자 탐지 — 확정 결산(isConsensus=N)만
  2) 흑자 전환 시 미차단
  3) 60일 내 유상증자(철회 제외)·CB/BW·감사의견·사업목적 공시 탐지
  4) 60일 지난 공시 제외
  5) 네트워크·파싱 실패 시 안전 폴백(미확인 → 통과)
  6) trader.py 매수 차단(dart_filter) + leaders.py 배지 부착
"""
from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
sys.path.insert(0, HERE)

os.environ.setdefault("RADAR_AUTH", "off")

import dart_risk  # noqa: E402

KST = dart_risk.KST
NOW = dt.datetime(2026, 12, 18, 10, 40, tzinfo=KST)


def _fresh_dir():
    d = tempfile.mkdtemp(prefix="radar-dart-")
    dart_risk.set_data_dir(d)
    dart_risk.clear_cache()
    return d


def _fin(years, consensus=None):
    """네이버 연간 재무 응답 대역 — years: [(연도, 영업이익)] 오래된 순."""
    titles, cols = [], {}
    for yr, val in years:
        titles.append({"isConsensus": "N", "title": f"{yr}.12.", "key": f"{yr}12"})
        cols[f"{yr}12"] = {"value": str(val), "cx": None}
    if consensus:
        titles.append({"isConsensus": "Y", "title": f"{consensus[0]}.12.",
                       "key": f"{consensus[0]}12"})
        cols[f"{consensus[0]}12"] = {"value": str(consensus[1]), "cx": None}
    return {"itemCode": "000000", "financePeriodType": "annual",
            "financeInfo": {"trTitleList": titles,
                            "rowList": [{"title": "매출액", "columns": dict(cols)},
                                        {"title": "영업이익", "columns": cols}]}}


def _disc(items):
    return [{"itemCode": "000000", "title": t, "datetime": d, "author": "KOSCOM"}
            for t, d in items]


def _iso(days_ago):
    return (NOW - dt.timedelta(days=days_ago)).strftime("%Y-%m-%dT%H:%M:%S")


# ------------------------------------------------------------------ 1) 연속 적자
def test_consecutive_operating_loss_two_and_three_years():
    _fresh_dir()
    two = dart_risk.parse_finance(_fin([(2023, "120"), (2024, "-500"), (2025, "-300")]))
    assert two["consec_loss"] is True and two["count"] == 2
    assert two["reasons"] == ["2024·2025 2년 연속 영업적자"], two["reasons"]

    three = dart_risk.parse_finance(_fin([(2023, "-10"), (2024, "-500"), (2025, "-300")]))
    assert three["consec_loss"] is True and three["count"] == 3
    assert "3년 연속 영업적자" in three["reasons"][0]

    # 확정 결산만 — 컨센서스(2026E 흑자)는 연속을 끊지 않는다
    with_c = dart_risk.parse_finance(_fin([(2024, "-500"), (2025, "-300")],
                                          consensus=(2026, "999")))
    assert with_c["consec_loss"] is True
    print("  ✓ 연속 영업적자 — 2년·3년 탐지 · 확정 결산만")


def test_profit_turnaround_not_blocked():
    _fresh_dir()
    # 2024 적자 → 2025 흑자 전환
    turn = dart_risk.parse_finance(_fin([(2023, "-100"), (2024, "-500"), (2025, "250")]))
    assert turn["consec_loss"] is False
    # 한 해만 적자
    one = dart_risk.parse_finance(_fin([(2024, "100"), (2025, "-30")]))
    assert one["consec_loss"] is False
    # 응답으로도 미차단
    dart_risk.set_fetcher(lambda code: (_fin([(2024, "-1"), (2025, "50")]), []))
    res = dart_risk.check_risk("111111", now=NOW, fresh=True)
    assert res["ok"] is True and res["risky"] is False and res["badges"] == []
    _fresh_dir()
    print("  ✓ 흑자 전환·단년 적자 — 미차단")


# ------------------------------------------------------------------ 3) 위험 공시
def test_recent_disclosures_detected():
    _fresh_dir()
    rows = _disc([
        ("A사 유상증자 결정(운영자금)", _iso(3)),
        ("A사 전환사채(해외전환사채포함)발행후만기전사채취득", _iso(5)),
        ("A사 신주인수권부사채 발행 결정", _iso(7)),
        ("A사 감사의견 거절", _iso(9)),
        ("A사 주주총회소집결의(정관 변경 및 사업목적 추가)", _iso(11)),
        ("A사 유상증자 철회", _iso(2)),
    ])
    d = dart_risk.parse_disclosure(rows, now=NOW)
    assert d["paid_cap"] and d["cb_bw"] and d["audit_warn"] and d["biz_purpose"]
    paid = [h for h in d["hits"]["paid_cap"]]
    assert len(paid) == 1 and "철회" not in paid[0]["reason"]   # 철회는 유상증자로 세지 않는다
    assert "운영자금" in paid[0]["tags"]

    # check_risk 전체 배지·사유
    dart_risk.set_fetcher(lambda code: (_fin([(2024, "-1"), (2025, "-1")]), rows))
    res = dart_risk.check_risk("222222", now=NOW, fresh=True)
    assert res["risky"] is True and res["ok"] is True
    assert res["badges"] == ["연속적자", "유상증자", "CB/BW", "감사·관리", "사업목적"], res["badges"]
    assert any("2년 연속 영업적자" in r for r in res["reasons"])
    assert any("유상증자" in r for r in res["reasons"])
    _fresh_dir()
    print("  ✓ 60일 내 유상증자(철회 제외)·CB/BW·감사의견·사업목적 탐지")


def test_disclosure_older_than_60_days_ignored():
    _fresh_dir()
    old = _disc([
        ("A사 유상증자 결정", _iso(70)),
        ("A사 전환사채 발행 결정", _iso(61)),
        ("A사 관리종목 지정 우려", _iso(65)),
        ("A사 사업목적 추가", _iso(90)),
    ])
    d = dart_risk.parse_disclosure(old, now=NOW)
    assert not d["paid_cap"] and not d["cb_bw"] and not d["audit_warn"] and not d["biz_purpose"]
    assert d["reasons"] == []
    # 60일 안(경계)은 잡는다
    edge = dart_risk.parse_disclosure(_disc([("A사 유상증자 결정", _iso(59))]), now=NOW)
    assert edge["paid_cap"] is True
    _fresh_dir()
    print("  ✓ 60일 지난 공시 제외 · 59일은 포함")


def test_subsidiary_disclosures_excluded_parent_still_blocked():
    _fresh_dir()
    # 종속회사(자회사) 주요경영사항 — 유상증자·CB/BW 모두 제외
    subs = _disc([
        ("유상증자결정(종속회사의 주요경영사항)", _iso(1)),
        ("전환사채발행결정(종속회사의 주요경영사항)", _iso(2)),
        ("신주인수권부사채발행결정(종속회사의 주요경영사항)", _iso(3)),
    ])
    d = dart_risk.parse_disclosure(subs, now=NOW)
    assert not d["paid_cap"] and not d["cb_bw"] and d["reasons"] == []
    dart_risk.set_fetcher(lambda code: (_fin([(2025, "100")]), subs))
    res = dart_risk.check_risk("777777", now=NOW, fresh=True)
    assert res["ok"] is True and res["risky"] is False and res["badges"] == []
    assert dart_risk.is_blocked("777777") is False

    # 본사 자신의 유상증자결정은 그대로 차단
    dart_risk.set_fetcher(lambda code: (_fin([(2025, "100")]),
                                        _disc([("유상증자결정", _iso(1))])))
    res2 = dart_risk.check_risk("888888", now=NOW, fresh=True)
    assert res2["risky"] is True and res2["badges"] == ["유상증자"]
    assert dart_risk.is_blocked("888888") is True

    # 본사 자신의 감사의견·관리종목은 종속회사 제외와 무관하게 유지
    dart_risk.set_fetcher(lambda code: (_fin([(2025, "100")]),
                                        _disc([("감사의견 거절", _iso(1)),
                                               ("관리종목 지정", _iso(2))])))
    res3 = dart_risk.check_risk("999999", now=NOW, fresh=True)
    assert res3["risky"] is True and res3["badges"] == ["감사·관리"]

    dart_risk.set_fetcher(lambda code: ({}, []))
    _fresh_dir()
    print("  ✓ 종속회사 공시(유상증자·CB/BW) 제외 · 본사 유상증자·감사의견은 차단")


# ------------------------------------------------------------------ 5) 안전 폴백
def test_network_failure_safe_fallback():
    _fresh_dir()

    def boom(code):
        raise ConnectionError("network down")

    dart_risk.set_fetcher(boom)
    res = dart_risk.check_risk("333333", now=NOW, fresh=True)
    assert res["ok"] is True and res["risky"] is False and res["badges"] == []
    assert res.get("fallback") is True
    assert dart_risk.is_blocked("333333") is False        # 매매를 막지 않는다

    # 한쪽(재무)만 성공하고 공시가 실패해도 성공한 쪽으로 판정 + partial
    def half(code):
        return _fin([(2024, "-1"), (2025, "-2")]), None

    dart_risk.set_fetcher(half)
    res2 = dart_risk.check_risk("444444", now=NOW, fresh=True)
    assert res2["risky"] is True and "연속적자" in res2["badges"] and res2.get("partial") is True

    # 깨진 응답(파싱 불가)도 앱을 죽이지 않는다
    dart_risk.set_fetcher(lambda code: ({"garbage": 1}, {"garbage": 1}))
    res3 = dart_risk.check_risk("555555", now=NOW, fresh=True)
    assert res3["ok"] is True and res3["risky"] is False

    dart_risk.set_fetcher(lambda code: ({}, []))
    _fresh_dir()
    print("  ✓ 네트워크·파싱 실패 — 안전 폴백(risky False) · 한쪽 성공 시 부분 판정")


# ------------------------------------------------------------------ 캐시
def test_cache_hit_and_file_persist():
    d = _fresh_dir()
    calls = []

    def fake(code):
        calls.append(code)
        return _fin([(2024, "-1"), (2025, "-2")]), _disc([("유상증자 결정", _iso(1))])

    dart_risk.set_fetcher(fake)
    r1 = dart_risk.check_risk("666666", now=NOW, fresh=True)
    r2 = dart_risk.check_risk("666666", now=NOW)
    assert len(calls) == 1 and r2["risky"] == r1["risky"] is True
    assert dart_risk.is_blocked("666666") is True
    assert os.path.exists(os.path.join(d, "dart_risk_cache.json"))
    # 디스크에서 다시 읽어도 유지
    dart_risk.clear_cache()
    calls.clear()
    r3 = dart_risk.check_risk("666666", now=NOW)
    assert len(calls) == 0 and r3["risky"] is True
    _fresh_dir()
    print("  ✓ 12시간 캐시 — 메모리·파일 히트 · is_blocked True")


# ------------------------------------------------------------------ 6) trader 차단
def test_trader_v3_buy_blocked_by_dart_risk():
    import test_trader as T
    import trader

    T.fresh()
    trader.apply_preset("v3")
    trader.update_settings({"fill_wait_s": 0})
    assert trader.settings()["dart_filter"] is True      # 기본 ON

    _fresh_dir()
    dart_risk.set_fetcher(lambda code: (_fin([(2024, "-10"), (2025, "-20")]),
                                        _disc([("A사 유상증자 결정(제3자배정)", _iso(2))])))
    res = dart_risk.check_risk("000001", now=NOW, fresh=True)
    assert res["risky"] is True

    trader._ws_meta["000001"] = {"name": "위험종목", "market": "KOSPI"}
    trader.set_enabled(True)
    usable = [{"sleeve": "S1", "pair": "5_3", "n": 11, "why": "5↔3"}]
    j = {"ultra": True, "tfs": ["5_3"]}
    act = trader._v3_try_buy("000001", T.at(9, 30), {"price": 10000.0}, j, usable, 10)
    assert act is None
    assert not trader._state()["positions"]
    feed = trader._scan_feed[:]
    assert any("재무·공시 위험 제외" in (e.get("reason") or "") and
               "유상증자" in (e.get("reason") or "") for e in feed), feed[:3]
    assert any(e.get("side") == "skip" and "재무·공시 위험 제외" in str(e.get("why"))
               for e in trader._state()["log"])
    g = {x["why"]: x["n"] for x in trader.scan_diag_view()["gates"]}
    assert g.get(trader.GATE_DART, 0) >= 1

    # 스위치 OFF → 같은 위험 종목도 매수된다
    trader.update_settings({"dart_filter": False})
    act2 = trader._v3_try_buy("000001", T.at(9, 31), {"price": 10000.0}, j, usable, 10)
    assert act2 and act2["qty"] > 0

    # 설정 범위 — 기본(dart_filter True)과 꺼짐이 정규화된다
    assert trader.normalize_settings({})["dart_filter"] is True
    assert trader.normalize_settings({"dart_filter": False})["dart_filter"] is False

    dart_risk.set_fetcher(lambda code: ({}, []))
    _fresh_dir()
    print("  ✓ trader — 3번 매수 직전 DART 게이트 차단·사유 기록 · 스위치 OFF 시 매수")


# ------------------------------------------------------------------ 6) leaders 배지
def test_leaders_attach_risk_badges():
    import test_leaders as L

    L.fresh()
    _fresh_dir()
    dart_risk.set_fetcher(lambda code: (
        _fin([(2024, "-10"), (2025, "-20")]) if code == "062040" else _fin([(2025, "100")]),
        _disc([("산일전기 유상증자 결정", _iso(3))]) if code == "062040" else []))
    dart_risk.check_risk("062040", now=NOW, fresh=True)     # 캐시에 위험 1종목

    fc = L.use()
    d = L._compute(fc)
    rows = {r["code"]: r for t in d["themes"] for r in (t.get("leaders") or [])}
    assert "062040" in rows
    r = rows["062040"]
    assert r["risky"] is True
    assert "연속적자" in r["risk_badges"] and "유상증자" in r["risk_badges"]
    assert any("연속 영업적자" in x for x in r["risk_reasons"])
    assert any("유상증자" in x for x in r["risk_reasons"])
    # 다른 종목은 위험 아님
    other = next(v for k, v in rows.items() if k != "062040")
    assert other["risky"] is False and other["risk_badges"] == []

    # index.html 에 빨간 경고 배지 렌더가 들어 있다
    html = open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8").read()
    for k in ("risk_badges", "risk_reasons", "🩸 연속적자", "💸 유상증자", "💣 CB/BW"):
        assert k in html, k

    dart_risk.set_fetcher(lambda code: ({}, []))
    _fresh_dir()
    print("  ✓ leaders — 대장주 행에 risky·risk_badges·risk_reasons 부착 · index.html 배지")


if __name__ == "__main__":
    for fn_name in [k for k, v in sorted(globals().items()) if k.startswith("test_")]:
        globals()[fn_name]()
    print("\n✅ 재무·공시(DART) 위험 필터 테스트 전부 통과")
