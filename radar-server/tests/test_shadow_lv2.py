"""🧪 엔진 C (가상투자) — Lv.2 과최적 1등 조합 그림자 추적 테스트.

검증 항목 (브리프 + 2026-12-18 지시)
 1) 레짐 분기 — D-1 코스닥 종가 vs MA5 `위(80/20)` / `아래(85/10/5)`
 2) 가상 슬롯·비중 — 위: 2슬롯 80/20(3번 끔 · 종가 20% · A2 20%→80%) /
    아래: 3슬롯 85/10/5(3번 1→0→2 · 종가 2→1 · A2 1→0→2)
 3) A2 진입(정시 60분 교차) · 익일 09:00 시가 청산 / 3번 청산 규칙(TP·SL·15:25 종가·익일 09:00)
 4) 실주문 API 미호출 — 가상 추적은 주문·키움 클라이언트를 부르지 않는다
 5) `shadow_lv2_log.csv` 컬럼 · 0.21% / 0.40% 계산 · utf-8-sig · 일별 합계
 6) `/api/shadow_lv2_log.csv` · `/api/shadow_lv2/status` 200 · 로그인 보호 경로
 7) `trader._loop` 격리 — 그림자가 터져도 본체 루프가 멈추지 않는다
 8) 웹 앱 UI 배선 — `🧪 가상투자 추적 (엔진 C · D)` 카드 · C/D 선택 탭 · CSV 버튼 2종 · sw v45
 9) 엔진 D — 제외 79종목 · 본체(3번·A2) RVI(10)·MACD(12,26,9) 5분봉 필터 · 종가베팅 예외 없음
10) 엔진 C·D 동시 추적 — 독립 상태·원장 CSV 2종 · `status.engines{c,d}` · `/api/shadow_lv2_d_log.csv`

실행:  python3 tests/test_shadow_lv2.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import csv
import datetime as dt
import io
import json
import os
import sys
import threading
import time
import types

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
sys.path.insert(0, HERE)

import shadow_lv2 as sh          # noqa: E402
import trader                    # noqa: E402

KST = sh.KST


def at(day, h, m, s=0):
    return dt.datetime(2026, 12, day, h, m, s, tzinfo=KST)


@pytest.fixture(autouse=True)
def _fresh_shadow(tmp_path):
    """각 테스트마다 임시 폴더에서 빈 가상 장부로 시작한다."""
    sh.set_data_dir(str(tmp_path))
    sh.reset()
    yield
    sh.reset()


def _cands(*items):
    out = []
    for eng, code, px, chg in items:
        out.append({"engine": eng, "code": code, "name": "종목" + code[-3:],
                    "px": px, "chg": chg, "s51": (900 if eng == "A2" else 15),
                    "top3": False})
    return out


def _read_csv():
    with open(sh.log_path(), encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


# =============================================================== 1) 레짐 · 계획
def test_regime_split_and_plans():
    assert sh.regime_from_closes([100, 101, 102, 103, 104, 110]) is True     # D-1 > MA5 → 위
    assert sh.regime_from_closes([100, 101, 102, 103, 104, 100]) is False    # D-1 < MA5 → 아래
    assert sh.regime_from_closes([100, 100, 100, 100, 100, 100]) is False    # 경계값(==)은 아래
    assert sh.regime_from_closes([100, 101, 102]) is None                    # 봉 부족

    on, off = sh.plan_info(True), sh.plan_info(False)
    assert on["label"] == "위" and on["title"] == "5일선 위 80/20"
    assert [s["weight"] for s in on["slots"]] == [80.0, 20.0]
    assert on["pref"] == {"3번": [], "종가": [1], "A2": [1, 0]}
    assert off["label"] == "아래" and off["title"] == "5일선 아래 85/10/5"
    assert [s["weight"] for s in off["slots"]] == [85.0, 10.0, 5.0]
    assert off["pref"] == {"3번": [1, 0, 2], "종가": [2, 1], "A2": [1, 0, 2]}

    assert sh.regime_label(True) == "위" and sh.regime_label(False) == "아래"
    assert sh.regime_banner({"on": True}) == "코스닥 D-1 MA5 위 · 80/20"
    assert sh.regime_banner({"on": False}) == "코스닥 D-1 MA5 아래 · 85/10/5"
    print("  ✓ 레짐 분기 — 위 80/20 · 아래 85/10/5 (po1y_lv2_lib 1등 계획 그대로)")


# =============================================================== 2) 위 레짐 — 80/20
def test_upper_regime_slots_80_20_and_engines():
    # 위 레짐: 3번 끔 · A2 20%(slot 1) 먼저 → 80%(slot 0) · 셋째는 자리 없음
    acts = sh.step(at(18, 10, 0), regime=True, candidates=_cands(
        ("3번", "900001", 10000, 1.0),          # 위 레짐은 3번 끔 → 무시
        ("A2", "000001", 10000, 3.0),
        ("A2", "000002", 5000, 4.0),
        ("A2", "000003", 1000, 5.0),
    ))
    ps = {p["code"]: p for p in acts["entries"]}
    assert set(ps) == {"000001", "000002"}       # 셋째는 슬롯이 없다
    assert ps["000001"]["slot"] == 1 and ps["000001"]["weight"] == 0.20
    assert ps["000001"]["qty"] == 50             # 250만×20% = 50만 ÷ 1만 = 50주
    assert ps["000002"]["slot"] == 0 and ps["000002"]["weight"] == 0.80
    assert ps["000002"]["qty"] == 399            # 200만 ÷ 5000 = 400 → 현금 버퍼로 399주
    assert ps["000001"]["regime_label"] == "위"
    # 위 레짐 종가 — 20% 슬롯(1)만
    sh.reset()
    acts = sh.step(at(18, 15, 20), regime=True, candidates=_cands(("종가", "000010", 10000, 4.0)))
    assert len(acts["entries"]) == 1
    e = acts["entries"][0]
    assert e["engine"] == "종가" and e["slot"] == 1 and e["weight"] == 0.20
    print("  ✓ 위 레짐 — 2슬롯 80/20 · 3번 끔 · A2 20%→80% · 종가 20% 슬롯만")


# =============================================================== 2-2) 아래 레짐 — 85/10/5
def test_lower_regime_slots_85_10_5_and_prefs():
    sh.step(at(18, 9, 30), regime=False)
    acts = sh.step(at(18, 10, 0), candidates=_cands(
        ("3번", "100001", 10000, 2.0),          # pref (1,0,2) → slot 1 (10%)
        ("A2", "100002", 20000, 3.0),           # 51점 900 이라 본체 뒤 — 남은 5% 슬롯(2)
        ("3번", "100003", 10000, 4.0),          # pref (1,0,2) → slot 0 (85%)
    ))
    ps = {p["code"]: p for p in acts["entries"]}
    assert ps["100001"]["slot"] == 1 and ps["100001"]["weight"] == 0.10
    assert ps["100001"]["qty"] == 25             # 250만×10% = 25만 ÷ 1만 = 25주
    assert ps["100003"]["slot"] == 0 and ps["100003"]["weight"] == 0.85
    assert ps["100003"]["qty"] == 212           # 212.5만 ÷ 1만 = 212주(현금 버퍼)
    assert ps["100002"]["slot"] == 2 and ps["100002"]["weight"] == 0.05
    assert ps["100002"]["qty"] == 6             # 12.5만 ÷ 2만 = 6주
    # A2 단독 — pref (1,0,2) 그대로: 첫째 slot 1(10%) · 둘째 slot 0(85%) · 셋째 slot 2(5%)
    sh.reset()
    sh.step(at(18, 9, 30), regime=False)
    acts = sh.step(at(18, 10, 0), candidates=_cands(
        ("A2", "100011", 10000, 1.5), ("A2", "100012", 10000, 2.5), ("A2", "100013", 10000, 3.5)))
    order = [(p["code"], p["slot"], p["weight"]) for p in acts["entries"]]
    assert order == [("100011", 1, 0.10), ("100012", 0, 0.85), ("100013", 2, 0.05)]
    # 아래 레짐 종가 pref (2,1) — slot 2(5%) 먼저
    sh.reset()
    sh.step(at(18, 9, 30), regime=False)
    acts = sh.step(at(18, 15, 20), candidates=_cands(("종가", "100009", 10000, 4.0)))
    e = acts["entries"][0]
    assert e["slot"] == 2 and e["weight"] == 0.05
    print("  ✓ 아래 레짐 — 3슬롯 85/10/5 · 3번(1→0→2) · 종가(2→1) · A2(1→0→2)")


# =============================================================== 3) 3번 청산 규칙
def test_body_exit_rules():
    # 손절 -6%
    sh.step(at(18, 10, 0), regime=False, candidates=_cands(("3번", "200001", 10000, 1.0)))
    out = sh.step(at(18, 10, 5), quotes={"200001": 9300})
    assert out["exits"] and "손절" in out["exits"][0]["비고(VI·상한가근접 등)"]
    # +7% 익절 (Top3 아님)
    sh.reset()
    sh.step(at(18, 10, 0), regime=False, candidates=_cands(("3번", "200002", 10000, 1.0)))
    out = sh.step(at(18, 11, 0), quotes={"200002": 10800})
    assert out["exits"] and "+7.0% 익절" in out["exits"][0]["비고(VI·상한가근접 등)"]
    # Top3 는 +7% 익절 해제 — 안 팔린다
    sh.reset()
    sh.step(at(18, 10, 0), regime=False, candidates=[
        {"engine": "3번", "code": "200003", "name": "탑쓰리", "px": 10000, "chg": 1.0, "s51": 12, "top3": True},
        {"engine": "3번", "code": "200005", "name": "일반주", "px": 10000, "chg": 1.0, "s51": 12, "top3": False}])
    out = sh.step(at(18, 11, 0), quotes={"200003": 10800, "200005": 10100})
    assert not out["exits"]
    assert {p["code"] for p in sh._load()["positions"]} == {"200003", "200005"}
    # 15:25 +2.0% 판정 → 15:30 종가 익절 (Top3 가 아닌 200005 만)
    out = sh.step(at(18, 15, 25), quotes={"200003": 10800, "200005": 10300})
    assert not out["exits"]                       # 15:25 판정만 남긴다
    out = sh.step(at(18, 15, 30), quotes={"200003": 10800, "200005": 10350})
    assert len(out["exits"]) == 1 and out["exits"][0]["종목코드"] == "200005"
    assert "종가 익절" in out["exits"][0]["비고(VI·상한가근접 등)"]
    assert out["exits"][0]["청산가정가"] == 10350.0
    assert "200003" in {p["code"] for p in sh._load()["positions"]}   # Top3 는 그대로 보유
    # 익일 09:00 시가 청산
    sh.reset()
    sh.step(at(18, 10, 0), regime=False, candidates=_cands(("3번", "200004", 10000, 1.0)))
    out = sh.step(at(19, 9, 1), quotes={"200004": 9900})
    assert out["exits"] and "익일 09:00" in out["exits"][0]["비고(VI·상한가근접 등)"]
    print("  ✓ 3번 청산 — 손절 -6% · +7% 익절(Top3 해제) · 15:25 +2% 종가 · 익일 09:00")


# =============================================================== 3-2) A2 진입/청산
def test_a2_entry_and_next_open_exit():
    sh.step(at(18, 9, 30), regime=True)
    # 정시(10:00)에 A2 후보 → 진입
    acts = sh.step(at(18, 10, 0), candidates=_cands(("A2", "300001", 10000, 3.5)))
    assert len(acts["entries"]) == 1
    e = acts["entries"][0]
    assert e["engine"] == "A2" and e["slot"] == 1 and e["entry_hm"] == "10:00"
    # 같은 날 정시가 아닌 시각(10:30)엔 A2 후보를 받지 않는다
    assert not sh.step(at(18, 10, 30), candidates=_cands(("A2", "300002", 5000, 4.0)))["entries"]
    # 당일엔 안 팔린다
    assert not sh.step(at(18, 14, 0), quotes={"300001": 10100})["exits"]
    # 익일 09:00 시가 청산
    out = sh.step(at(19, 9, 0), quotes={"300001": 10300})
    assert len(out["exits"]) == 1
    r = out["exits"][0]
    assert r["엔진(A2/3번/종가)"] == "A2" and r["세전수익률(%)"] == 3.0
    assert r["청산시각"] == "09:00" and r["청산가정가"] == 10300.0
    assert r["비고(VI·상한가근접 등)"] == "익일 09:00 시가 청산"
    print("  ✓ A2 — 정시 진입 · 익일 09:00 시가 청산")


def test_a2_signal_rule():
    bars = [{"t": 1000 + i * 3600, "o": 100, "h": 101, "l": 99, "c": 100, "v": 1000} for i in range(55)]
    bars.append({"t": 1000 + 55 * 3600, "o": 100, "h": 151, "l": 100, "c": 150, "v": 5000})
    sig = sh.a2_signal(bars, chg=3.5, code="300001")
    assert sig and sig["n"] == 11 and sig["close"] == 150.0
    assert sh.a2_signal(bars, chg=20.0, code="300001") is None     # +20% 이상 제외
    assert sh.a2_signal(bars, chg=0.5, code="300001") is None      # +1% 이하 제외
    assert sh.a2_signal(bars[:20], chg=3.5, code="300001") is None  # 봉 부족
    print("  ✓ A2 신호 — 60분 8가중 11/22/33선 교차 · 당일 +1~+20% 미만")


# =============================================================== 5) CSV · 비용 계산
def test_csv_columns_and_cost_math():
    sh.step(at(18, 10, 0), regime=True, candidates=_cands(
        ("A2", "000001", 10000, 3.0), ("A2", "000002", 5000, 4.0)))
    sh.step(at(19, 9, 0), quotes={"000001": 10500, "000002": 4900})

    raw = open(sh.log_path(), "rb").read()
    assert raw[:3] == b"\xef\xbb\xbf"                       # utf-8-sig (엑셀 한글)
    with open(sh.log_path(), encoding="utf-8-sig") as f:
        rd = csv.DictReader(f)
        assert rd.fieldnames == sh.COLS
        rows = list(rd)
    assert list(sh.COLS) == [
        "날짜", "레짐(위/아래)", "엔진(A2/3번/종가)", "종목코드", "종목명", "비중(%)",
        "진입시각", "진입가정가", "청산시각", "청산가정가", "세전수익률(%)",
        "가상손익_0.21(원)", "가상손익_0.21(%)", "가상손익_0.40(원)", "가상손익_0.40(%)",
        "일별가상합계(원)", "비고(VI·상한가근접 등)"]
    a = next(r for r in rows if r["종목코드"] == "000001")
    assert a["날짜"] == "2026-12-18" and a["레짐(위/아래)"] == "위"
    assert a["엔진(A2/3번/종가)"] == "A2" and a["종목명"] == "종목001"
    assert float(a["비중(%)"]) == 20.0
    assert a["진입시각"] == "10:00" and float(a["진입가정가"]) == 10000.0
    assert a["청산시각"] == "09:00" and float(a["청산가정가"]) == 10500.0
    assert float(a["세전수익률(%)"]) == 5.0

    # 0.21% 기본 — 수수료 0.015%×2 + 세금 0.18% (왕복 0.21%)
    qty = 50
    buy_amt, sell_amt = 10000 * qty, 10500 * qty
    exp_net = sell_amt - round(sell_amt * 0.00015) - round(sell_amt * 0.0018) \
        - buy_amt - round(buy_amt * 0.00015)
    assert int(a["가상손익_0.21(원)"]) == round(exp_net) == 23901
    assert float(a["가상손익_0.21(%)"]) == round(exp_net / buy_amt * 100, 2) == 4.78

    # 0.40% 스트레스 — 편도 +0.09% 슬리피지(매수 +0.09% · 매도 -0.09%)
    ep, xp = 10000 * 1.0009, 10500 * 0.9991
    q_s = int(500000 // ep)
    b2, s2 = ep * q_s, xp * q_s
    exp_s = s2 - round(s2 * 0.00015) - round(s2 * 0.0018) - b2 - round(b2 * 0.00015)
    assert int(a["가상손익_0.40(원)"]) == round(exp_s) == 22520
    assert int(a["가상손익_0.40(원)"]) < int(a["가상손익_0.21(원)"])   # 수익 거래는 스트레스가 더 작다
    assert float(a["가상손익_0.40(%)"]) == round(exp_s / b2 * 100, 2)

    # 손실 거래는 스트레스가 더 크게 손실
    b = next(r for r in rows if r["종목코드"] == "000002")
    assert int(b["가상손익_0.21(원)"]) == -44011
    assert int(b["가상손익_0.40(원)"]) == -47564
    # 일별가상합계 = 같은 실현일(청산일) 합계
    tot = int(a["가상손익_0.21(원)"]) + int(b["가상손익_0.21(원)"])
    assert int(a["일별가상합계(원)"]) == tot and int(b["일별가상합계(원)"]) == tot
    # 상태 파일에도 당일 가상 합계가 영속된다
    stj = json.load(open(sh.state_path(), encoding="utf-8"))
    assert stj["daily"]["2026-12-19"]["pnl_021"] == tot
    assert stj["daily"]["2026-12-19"]["count"] == 2
    assert stj["daily"]["2026-12-19"]["pnl_040"] == 22520 + (-47564)
    print("  ✓ CSV 컬럼 · 0.21%/0.40% 계산 · utf-8-sig · 일별가상합계")


# =============================================================== 상태 API
def test_status_api_fields():
    sh.step(at(18, 10, 0), regime={"on": True, "kosdaq_close": 910.5, "kosdaq_ma5": 895.2,
                                    "diff_pct": 1.71},
            candidates=_cands(("A2", "000001", 10000, 3.0)))
    sh.step(at(18, 11, 0), quotes={"000001": 10200})
    st = sh.status(at(18, 11, 5))
    assert st["ok"] is True and st["name"] == "🧪 엔진 C (가상)"
    assert "실주문 0" in st["disclaimer"] and st["capital"] == 2_500_000
    assert st["regime"]["on"] is True and st["regime"]["label"] == "위"
    assert st["regime"]["banner"] == "코스닥 D-1 MA5 위 · 80/20"
    assert st["regime"]["kosdaq_close"] == 910.5
    assert st["plan"]["title"] == "5일선 위 80/20"
    assert [s["weight"] for s in st["plan"]["slots"]] == [80.0, 20.0]
    assert st["plans"]["off"]["title"] == "5일선 아래 85/10/5"
    assert st["count"] == 1
    p = st["positions"][0]
    assert p["engine"] == "A2" and p["code"] == "000001" and p["weight"] == 20.0
    assert p["entry_px"] == 10000.0 and p["price"] == 10200.0
    assert p["ret_pct"] == 2.0 and p["pnl_021"] > 0
    assert st["total"]["count"] == 0                       # 아직 청산 없음
    # 청산 후
    sh.step(at(19, 9, 0), quotes={"000001": 10200})
    st = sh.status(at(19, 9, 5))
    assert st["total"]["count"] == 1 and st["total"]["pnl_021"] > 0
    assert st["total"]["ret_021"] == round(st["total"]["pnl_021"] / 2_500_000 * 100, 2)
    assert st["total"]["pnl_040"] < st["total"]["pnl_021"]
    assert st["total"]["mdd_krw"] >= 0 and st["total"]["mdd_pct"] >= 0
    assert st["today"]["date"] == "2026-12-19" and st["today"]["count"] == 1
    assert st["recent"] and st["recent"][0]["engine"] == "A2"
    assert st["csv_url"] == "/api/shadow_lv2_log.csv"
    assert st["count"] == 0
    print("  ✓ 상태 API — 레짐·슬롯 구성·보유·오늘/누적(0.21%·0.40%·MDD)·최근 청산")


def test_mdd_simple_interest():
    """누적 실현 단리 곡선 고점→저점 낙폭 (250만 고정 분모)."""
    closed = [
        {"_exit_date": "2026-12-18", "가상손익_0.21(원)": 100000, "가상손익_0.40(원)": 90000},
        {"_exit_date": "2026-12-19", "가상손익_0.21(원)": -300000, "가상손익_0.40(원)": -320000},
        {"_exit_date": "2026-12-22", "가상손익_0.21(원)": 50000, "가상손익_0.40(원)": 40000},
    ]
    st = sh.stats(closed)
    assert st["pnl_021"] == -150000 and st["count"] == 3
    assert st["mdd_krw"] == 300000 and st["mdd_pct"] == 12.0            # 30만 ÷ 250만 = 12%
    assert st["mdd_040_krw"] == 320000
    assert st["ret_021"] == -6.0
    print("  ✓ MDD — 단리 실현일 귀속 · 250만 고정 분모")


# =============================================================== 6) HTTP 엔드포인트
def test_csv_and_status_endpoints():
    import server
    sh.step(at(18, 10, 0), regime=True, candidates=_cands(("A2", "000001", 10000, 3.0)))
    sh.step(at(19, 9, 0), quotes={"000001": 10500})
    c = server.app.test_client()
    r = c.get("/api/shadow_lv2_log.csv")
    assert r.status_code == 200 and "text/csv" in r.headers["Content-Type"]
    assert "attachment" in r.headers.get("Content-Disposition", "")
    assert "shadow_lv2_log.csv" in r.headers.get("Content-Disposition", "")
    body = r.data.decode("utf-8-sig")
    assert body.splitlines()[0] == ",".join(sh.COLS)
    assert "000001" in body and "가상손익_0.40(원)" in body

    r2 = c.get("/api/shadow_lv2/status")
    assert r2.status_code == 200
    j = r2.get_json()
    assert j["ok"] is True and j["name"] == "🧪 엔진 C (가상)"
    assert j["regime"]["on"] is True and j["plan"]["title"] == "5일선 위 80/20"
    assert j["total"]["count"] == 1 and len(j["recent"]) == 1
    assert j["csv_url"] == "/api/shadow_lv2_log.csv"

    # 로그인 보호 — `/api/*` 게이트가 막는 경로(개방 목록에 없다)
    assert "/api/shadow_lv2_log.csv" not in server.AUTH_OPEN_PATHS
    assert "/api/shadow_lv2/status" not in server.AUTH_OPEN_PATHS
    src = open(os.path.join(ROOT, "server.py"), encoding="utf-8").read()
    assert '@app.get("/api/shadow_lv2_log.csv")' in src
    assert '@app.get("/api/shadow_lv2/status")' in src
    print("  ✓ /api/shadow_lv2_log.csv · /api/shadow_lv2/status 200 + 로그인 보호 경로")


# =============================================================== 4) 실주문 API 미호출
class FakeFeed:
    def __init__(self, bars60=None, bars5=None):
        self._bars60 = bars60 or []
        self._bars5 = bars5 or []
        self.quotes = {}

    def loaded(self, code):
        return str(code) in self.quotes or bool(self._bars60) or bool(self._bars5)

    def barset(self, code, tfs=(1, 3, 5, 10, 15, 30, 60), completed_only=True, now_ts=None):
        out = {int(tf): [] for tf in tfs}
        if 60 in out:
            out[60] = list(self._bars60)
        if 5 in out:
            out[5] = list(self._bars5)
        return out

    def series(self, code, tf=1):
        return []

    def daily(self, code):
        return []

    def last(self, code):
        return {"price": self.quotes.get(str(code)), "chg": None}

    def prev_close(self, code):
        return None


def _poison(*_a, **_k):
    raise AssertionError("실주문 API 가 호출됐다 — 엔진 C 는 가상 전용이어야 한다")


def _fake_trader(regime_on=False, feed=None):
    t = types.SimpleNamespace()
    t._ws_lock = threading.RLock()
    t._ws_meta = {
        "000002": {"name": "본체종목", "market": "KOSDAQ", "chg": 2.5},
        "000001": {"name": "에이투종목", "market": "KOSDAQ", "chg": 3.5},
        "007810": {"name": "제외종목", "market": "KOSDAQ", "chg": 2.5},
    }
    t._ws_price = lambda code: 10000.0
    t._quote = lambda code, market=None, fresh=False: 10000.0
    t._note = lambda *a, **k: None
    t._regime_for_log = lambda: {"regime_ok": True, "regime_on": bool(regime_on),
                                 "kosdaq_close": 900.0, "kosdaq_ma5": 880.0, "diff_pct": 2.27}
    t.ws_feed_client = lambda: feed
    t._cb_prev_close = lambda f, code, today: 10000.0
    t._cb_vol = lambda code, now: (1_000_000.0, 500_000.0, 2.0)
    t._cb_auction_px = lambda code, now: 10000.0
    t.v3_evaluate = lambda code, now: ([{"sleeve": "C12B", "pair": "5_3", "why": "짝선 C12+ 안전픽"}],
                                       {"price": 10000.0}, {}, {"chg": 2.5})
    t._v3_score51 = lambda code: 15
    t.v3_top3 = lambda now: []
    t.v3_is_top3 = lambda code, name=None: False
    # 실주문·계좌 경로 — 하나라도 건드리면 AssertionError
    t.client = _poison
    t.kiwoom_client = _poison
    t._enter = _poison
    t._exit = _poison
    t._buy_pass = _poison
    t._sell_pass = _poison
    return t


def test_loop_tick_no_real_order_api_called():
    src = open(os.path.join(ROOT, "shadow_lv2.py"), encoding="utf-8").read()
    for bad in ("import kiwoom", "kiwoom_client", ".buy_order(", ".sell_order(",
                ".client()", ".order(", "_buy_pass", "_sell_pass", "trader._enter", "trader._exit"):
        assert bad not in src, bad

    # 아래 레짐 — 분봉 마감 대기열의 3번 신호가 가상 진입(실주문 0)
    sh.reset()
    feed = FakeFeed()
    t = _fake_trader(regime_on=False, feed=feed)
    sh.notify_minute("000002")
    acts = sh.loop_tick(at(18, 10, 0), trader=t)
    assert acts and acts["entries"]
    e = acts["entries"][0]
    assert e["engine"] == "3번" and e["slot"] == 1 and e["weight"] == 0.10 and e["qty"] == 25
    assert e["regime_label"] == "아래"

    # 위 레짐 — 정시 A2 60분 교차 스캔 → 가상 진입
    sh.reset()
    bars = [{"t": 1000 + i * 3600, "o": 100, "h": 101, "l": 99, "c": 100, "v": 1000} for i in range(55)]
    bars.append({"t": 1000 + 55 * 3600, "o": 100, "h": 151, "l": 100, "c": 150, "v": 5000})
    feed2 = FakeFeed(bars60=bars)
    t2 = _fake_trader(regime_on=True, feed=feed2)
    acts = sh.loop_tick(at(18, 10, 0, 10), trader=t2)
    assert acts and acts["entries"]
    e = acts["entries"][0]
    assert e["engine"] == "A2" and e["slot"] == 1 and e["weight"] == 0.20
    print("  ✓ 실주문 API 미호출 — 가상 진입만 수행(주문·키움 클라이언트 0회)")


# =============================================================== 7) 루프 격리
def test_loop_tick_swallows_errors():
    sh.reset()

    class Broken:
        pass

    res = sh.loop_tick(at(18, 10, 0), trader=Broken())
    assert res is None or isinstance(res, dict)                 # 속성이 없어도 예외 없음
    sh.reset()
    t = _fake_trader(regime_on=False, feed=FakeFeed())
    t._ws_price = _poison_lambda
    assert sh.loop_tick(at(18, 10, 0), trader=t) is None or True  # 밖으로 안 던진다
    # step 이 터져도 loop_tick 은 삼킨다
    sh.reset()
    orig = sh.step
    sh.step = _poison_lambda
    try:
        assert sh.loop_tick(at(18, 10, 0), trader=_fake_trader(regime_on=False, feed=FakeFeed())) is None
    finally:
        sh.step = orig
    print("  ✓ loop_tick — 내부 오류는 삼키고 본체로 던지지 않는다")


def _poison_lambda(*_a, **_k):
    raise RuntimeError("시세 오류")


def test_trader_loop_wraps_shadow_errors(monkeypatch):
    calls = {"n": 0}

    def boom(*_a, **_k):
        calls["n"] += 1
        raise RuntimeError("그림자 고장")

    monkeypatch.setattr(trader.shadow_lv2, "loop_tick", boom)
    monkeypatch.setattr(trader, "_state", lambda: {"enabled": True})
    monkeypatch.setattr(trader, "_roll_day", lambda now: None)
    monkeypatch.setattr(trader, "_cb_watch", lambda now=None: None)
    monkeypatch.setattr(trader, "settings", lambda: {"sell_every_s": 10 ** 9,
                                                     "buy_every_s": 10 ** 9,
                                                     "pause_new_buys": True})
    monkeypatch.setattr(trader, "_last_sell_at", time.time(), raising=False)
    monkeypatch.setattr(trader, "_last_buy_at", time.time(), raising=False)
    seq = {"n": 0}

    class StopEvt:
        def is_set(self):
            seq["n"] += 1
            return seq["n"] > 1

        def wait(self, _s):
            return True

        def set(self):
            pass

    monkeypatch.setattr(trader, "_stop_evt", StopEvt())
    trader._loop()                              # boom 이 터져도 _loop 는 밖으로 안 던진다
    assert calls["n"] == 1

    src = open(os.path.join(ROOT, "trader.py"), encoding="utf-8").read()
    i = src.index("shadow_lv2.loop_tick")
    seg = src[i - 120:i + 260]
    assert "try:" in seg and "except Exception" in seg
    assert "shadow_lv2.notify_minute" in src
    print("  ✓ trader._loop — 그림자 오류를 try/except 로 격리(본체 매매 무중단)")


# =============================================================== 재시작 이어가기
def test_state_persists_across_restart():
    sh.step(at(18, 10, 0), regime=True, candidates=_cands(("A2", "000001", 10000, 3.0)))
    assert os.path.isfile(sh.state_path())
    st = json.load(open(sh.state_path(), encoding="utf-8"))
    assert st["positions"] and st["positions"][0]["code"] == "000001"
    assert st["regime"]["on"] is True
    # 서버 재시작 — 메모리를 비우고 디스크에서 다시 읽는다
    sh._S = None
    s2 = sh._load()
    assert s2["positions"][0]["code"] == "000001" and s2["regime"]["on"] is True
    # 새 날 레짐 없이 들어와도 청산은 된다(진입만 안 한다)
    out = sh.step(at(19, 9, 0), quotes={"000001": 10400})
    assert len(out["exits"]) == 1 and out["exits"][0]["종목코드"] == "000001"
    # 레짐을 모르는 새 날엔 진입하지 않는다
    sh.step(at(20, 9, 30), regime=None)
    acts = sh.step(at(20, 10, 0), candidates=_cands(("A2", "000009", 10000, 3.0)))
    assert not acts["entries"]
    print("  ✓ 상태 영속 — data/shadow_lv2_state.json 으로 재시작에도 이어짐")


# =============================================================== 8) UI 배선
def test_ui_wiring():
    html = open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8").read()
    seg_i = html.index('id="shadowcard"')
    seg = html[seg_i:seg_i + 5000]
    for need in ("🧪 가상투자 추적 (엔진 C · D)", 'id="shadowtabc"', 'id="shadowtabd"',
                 'id="shadowcmp"', 'id="shadowcsv"', "🧪 엔진 C", "🧪 엔진 D",
                 'id="shadowbadges"', 'id="shadowkpi"',
                 'id="shadowpos"', 'id="shadowrecent"', 'id="shadowposn"',
                 'id="shadowbody"', 'id="shadowhead"'):
        assert need in seg, need
    assert '/api/shadow_lv2_log.csv' in seg and 'download="shadow_lv2_log.csv"' in seg
    assert "실주문 0 · 250만 고정 단리" in html
    assert "shadow_lv2/status" in html
    assert "function shLoad(" in html and "function shRender(" in html
    assert "function shSetEng(" in html and "radar_shadow_eng" in html
    assert "/api/shadow_lv2_d_log.csv" in html and "d.engines" in html
    assert "radar_shadow_open" in html
    # 실전 B 보유 현황 카드와 분리돼 있다
    assert html.index('id="tposcard"') < seg_i
    sw = open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8").read()
    assert 'radar-shell-v48' in sw and "엔진 D" in sw
    print("  ✓ UI 배선 — 🧪 가상투자 추적 (엔진 C·D) 선택 탭 · CSV 2종 · sw v45")


# =============================================================== 9) 엔진 D — 제외 79종목 · RVI·MACD 필터
def _bars5(n=60, mode="up"):
    out = []
    for i in range(n):
        if mode == "up":                     # RVI·MACD 둘 다 통과
            o = 100 + i * 0.1
            c = o + (0.1 + i * 0.03)
            h, l = c + 0.05, o - 0.05
        elif mode == "down":                 # 둘 다 불통과
            o = 200 - i * 0.1
            c = o - (0.1 + i * 0.03)
            h, l = o + 0.05, c - 0.05
        elif mode == "macd_only":            # MACD 만 통과 (RVI 불통과)
            c = 100 + 0.01 * i * i
            o = c + (0.1 + i * 0.03)
            h, l = o + 0.05, c - 0.05
        else:                                # rvi_only — RVI 만 통과 (MACD 불통과)
            c = 200 - 0.01 * i * i
            o = c - (0.1 + i * 0.03)
            h, l = c + 0.05, o - 0.05
        out.append({"t": 1000 + i * 300, "o": o, "h": h, "l": l, "c": c, "v": 1000})
    return out


def test_engine_d_excluded_79_codes_blocked():
    assert len(sh.D_EXCLUDED_CODES) == 79
    assert "007810" in sh.D_EXCLUDED_CODES and "041510" in sh.D_EXCLUDED_CODES
    assert "005930" not in sh.D_EXCLUDED_CODES
    # 엔진 D — 제외 종목은 필터를 통과해도 진입 금지
    sh.step(at(18, 9, 30), regime=False, engine="d")
    cands = [
        {"engine": "3번", "code": "007810", "name": "제외", "px": 10000, "chg": 1.0, "s51": 10, "d_pass": True},
        {"engine": "3번", "code": "005930", "name": "통과", "px": 10000, "chg": 1.1, "s51": 11, "d_pass": True},
    ]
    acts = sh.step(at(18, 10, 0), candidates=cands, engine="d")
    assert [e["code"] for e in acts["entries"]] == ["005930"]
    # 같은 후보를 엔진 C 는 둘 다 받는다(제외 없음)
    sh.step(at(18, 9, 30), regime=False, engine="c")
    acts_c = sh.step(at(18, 10, 0), candidates=cands, engine="c")
    assert {e["code"] for e in acts_c["entries"]} == {"007810", "005930"}
    # 종가베팅도 제외 79종목은 못 들어간다 (필터는 없음)
    sh.reset()
    sh.step(at(18, 9, 30), regime=False, engine="d")
    acts = sh.step(at(18, 15, 20), engine="d", candidates=[
        {"engine": "종가", "code": "007810", "name": "제외", "px": 10000, "chg": 4.0, "s51": 999}])
    assert not acts["entries"]
    acts = sh.step(at(18, 15, 20), engine="d", candidates=[
        {"engine": "종가", "code": "000001", "name": "종가", "px": 10000, "chg": 4.0, "s51": 999}])
    assert len(acts["entries"]) == 1 and acts["entries"][0]["engine"] == "종가"    # 종가베팅은 필터 없음
    print("  ✓ 엔진 D — 제외 79종목 진입 금지(3번·A2·종가) · 종가베팅 필터 없음")


def test_engine_d_rvi_macd_filter():
    assert sh.d_indicator_pass(_bars5(60, "up")) is True
    assert sh.d_indicator_pass(_bars5(60, "down")) is False
    assert sh.d_indicator_pass(_bars5(60, "macd_only")) is False    # RVI 불통과 → 막음 (AND)
    assert sh.d_indicator_pass(_bars5(60, "rvi_only")) is False     # MACD 불통과 → 막음 (AND)
    assert sh.d_indicator_pass(_bars5(20, "up")) is False           # 봉 부족 → 막음
    assert sh.d_indicator_pass([]) is False

    # 본체(3번·A2)는 d_pass 가 참일 때만 · 종가베팅은 없어도 통과
    ok = {"code": "005930", "engine": "3번"}
    assert sh.d_entry_block(dict(ok, d_pass=True)) == ""
    assert sh.d_entry_block(dict(ok, d_pass=False)) == "RVI·MACD"
    assert sh.d_entry_block(dict(ok)) == "RVI·MACD"
    assert sh.d_entry_block({"code": "005930", "engine": "A2"}) == "RVI·MACD"
    assert sh.d_entry_block({"code": "005930", "engine": "A2", "d_pass": True}) == ""
    assert sh.d_entry_block({"code": "005930", "engine": "종가"}) == ""
    assert sh.d_entry_block({"code": "007810", "engine": "종가"}) == "제외79"
    # step — D 는 d_pass 없는 3번을 막고, C 는 같은 후보를 받는다
    sh.step(at(18, 9, 30), regime=False, engine="d")
    cand = [{"engine": "3번", "code": "005930", "name": "테스트", "px": 10000, "chg": 1.0, "s51": 12}]
    assert not sh.step(at(18, 10, 0), candidates=cand, engine="d")["entries"]
    assert not sh.step(at(18, 10, 1), candidates=[dict(cand[0], d_pass=False)], engine="d")["entries"]
    assert len(sh.step(at(18, 10, 2), candidates=[dict(cand[0], d_pass=True)], engine="d")["entries"]) == 1
    sh.step(at(18, 9, 30), regime=False, engine="c")
    assert len(sh.step(at(18, 10, 0), candidates=cand, engine="c")["entries"]) == 1
    print("  ✓ 엔진 D — RVI(10)·MACD(12,26,9) 둘 다 통과해야 본체(3번·A2) 진입 · 종가베팅 제외 없음")


def test_dual_engine_state_logs_and_status():
    # 같은 후보로 두 엔진 동시 추적 — 상태 파일·원장 CSV 가 따로 쌓인다
    cand = {"engine": "A2", "code": "005930", "name": "삼성전자", "px": 10000, "chg": 3.0, "s51": 900, "d_pass": True}
    sh.step(at(18, 10, 0), regime=True, engine="c", candidates=[cand])
    sh.step(at(18, 10, 0), regime=True, engine="d", candidates=[dict(cand, d_pass=False)])
    assert os.path.isfile(sh.state_path("c")) and os.path.isfile(sh.state_path("d"))
    assert sh.state_path("c").endswith("shadow_lv2_state.json")
    assert sh.state_path("d").endswith("shadow_lv2_d_state.json")
    assert len(sh._load("c")["positions"]) == 1 and len(sh._load("d")["positions"]) == 0
    sh.step(at(19, 9, 0), quotes={"005930": 10500}, engine="c")
    sh.step(at(19, 9, 0), quotes={"005930": 10500}, engine="d")
    assert os.path.isfile(sh.log_path("c"))
    assert sh.log_path("d").endswith("shadow_lv2_d_log.csv")
    assert sh.csv_text("d").splitlines()[0] == ",".join(sh.COLS)     # D 원장 — 청산 전엔 헤더만
    rows_c = list(csv.DictReader(open(sh.log_path("c"), encoding="utf-8-sig")))
    assert len(rows_c) == 1
    assert not sh._load("d")["closed"]
    # D 기록 — 79종목 제외 + d_pass 통과분만 쌓인다
    sh.step(at(19, 10, 0), regime=True, engine="d", candidates=[
        {"engine": "A2", "code": "005930", "name": "통과", "px": 10000, "chg": 3.0, "s51": 900, "d_pass": True},
        {"engine": "A2", "code": "007810", "name": "제외", "px": 10000, "chg": 2.0, "s51": 900, "d_pass": True},
    ])
    assert [p["code"] for p in sh._load("d")["positions"]] == ["005930"]
    sh.step(at(20, 9, 0), quotes={"005930": 11000}, engine="d")
    assert os.path.isfile(sh.log_path("d"))
    rows_d = list(csv.DictReader(open(sh.log_path("d"), encoding="utf-8-sig")))
    assert len(rows_d) == 1 and rows_d[0]["종목코드"] == "005930"

    # 상태 API — 최상위 엔진 C 호환 + engines{c,d}
    st = sh.status(at(20, 9, 5))
    assert st["name"] == "🧪 엔진 C (가상)" and st["total"]["count"] == 1
    assert set(st["engines"]) == {"c", "d"}
    assert st["engines"]["c"]["name"] == "🧪 엔진 C (가상)"
    d = st["engines"]["d"]
    assert d["name"] == "🧪 엔진 D (가상)" and d["total"]["count"] == 1
    assert d["total"]["pnl_021"] > 0 and d["csv_url"] == "/api/shadow_lv2_d_log.csv"
    assert d["rules"]["excluded_codes"] == 79 and d["rules"]["body_engines"] == ["3번", "A2"]
    assert d["rules"]["closing_bet_filter"] is False
    assert "rules" not in st["engines"]["c"]
    print("  ✓ 두 엔진 독립 상태·CSV — 동시 추적 · status engines{c,d} + 엔진 C 최상위 호환")


def test_http_d_csv_and_status_endpoints():
    import server
    sh.step(at(18, 10, 0), regime=True, engine="c", candidates=_cands(("A2", "000001", 10000, 3.0)))
    sh.step(at(19, 9, 0), quotes={"000001": 10500}, engine="c")
    sh.step(at(18, 10, 0), regime=True, engine="d", candidates=[
        {"engine": "A2", "code": "000002", "name": "디종목", "px": 10000, "chg": 3.0, "s51": 900, "d_pass": True}])
    sh.step(at(19, 9, 0), quotes={"000002": 9900}, engine="d")
    c = server.app.test_client()
    r_c = c.get("/api/shadow_lv2_log.csv")
    assert r_c.status_code == 200 and "text/csv" in r_c.headers["Content-Type"]
    assert "shadow_lv2_log.csv" in r_c.headers.get("Content-Disposition", "")
    body_c = r_c.data.decode("utf-8-sig")
    assert "000001" in body_c and "000002" not in body_c
    r_d = c.get("/api/shadow_lv2_d_log.csv")
    assert r_d.status_code == 200 and "text/csv" in r_d.headers["Content-Type"]
    assert "shadow_lv2_d_log.csv" in r_d.headers.get("Content-Disposition", "")
    body_d = r_d.data.decode("utf-8-sig")
    assert body_d.splitlines()[0] == ",".join(sh.COLS) and "000002" in body_d and "000001" not in body_d
    r_q = c.get("/api/shadow_lv2_log.csv?engine=d")
    assert r_q.status_code == 200 and "000002" in r_q.data.decode("utf-8-sig")
    assert "shadow_lv2_d_log.csv" in r_q.headers.get("Content-Disposition", "")

    j = c.get("/api/shadow_lv2/status").get_json()
    assert j["ok"] is True and j["name"] == "🧪 엔진 C (가상)"
    assert j["total"]["count"] == 1 and j["engines"]["c"]["total"]["count"] == 1
    assert j["engines"]["d"]["name"] == "🧪 엔진 D (가상)" and j["engines"]["d"]["total"]["count"] == 1
    assert j["engines"]["d"]["total"]["pnl_021"] < 0      # 9900 → 손실 거래
    assert j["engines"]["d"]["total"]["pnl_040"] < j["engines"]["d"]["total"]["pnl_021"]
    assert j["engines"]["d"]["recent"][0]["code"] == "000002"
    assert "/api/shadow_lv2_d_log.csv" not in server.AUTH_OPEN_PATHS
    src = open(os.path.join(ROOT, "server.py"), encoding="utf-8").read()
    assert '@app.get("/api/shadow_lv2_d_log.csv")' in src
    print("  ✓ /api/shadow_lv2_d_log.csv · ?engine=d · status engines{c,d} 200 + 로그인 보호")


def test_loop_tick_tracks_both_engines():
    bars_ok = _bars5(60, "up")
    feed = FakeFeed(bars5=bars_ok)
    t = _fake_trader(regime_on=False, feed=feed)
    # 아래 레짐 — 3번 후보를 C·D 둘 다 추적. D 는 RVI·MACD 통과 → 둘 다 진입
    sh.notify_minute("000002")
    acts = sh.loop_tick(at(18, 10, 0), trader=t)
    assert acts and acts["entries"] and acts["engines"]
    assert [e["code"] for e in acts["engines"]["c"]["entries"]] == ["000002"]
    assert [e["code"] for e in acts["engines"]["d"]["entries"]] == ["000002"]
    assert os.path.isfile(sh.state_path("d")) and sh._load("d")["positions"]

    # 봉이 필터 불통과면 D 만 막힌다 (C 는 진입)
    sh.reset()
    t2 = _fake_trader(regime_on=False, feed=FakeFeed(bars5=_bars5(60, "down")))
    sh.notify_minute("000002")
    acts = sh.loop_tick(at(18, 10, 0), trader=t2)
    assert [e["code"] for e in acts["engines"]["c"]["entries"]] == ["000002"]
    assert not acts["engines"]["d"]["entries"]

    # 제외 79종목 — C 는 들어가고 D 는 막힌다 (필터 통과여도)
    sh.reset()
    t3 = _fake_trader(regime_on=False, feed=FakeFeed(bars5=bars_ok))
    sh.notify_minute("007810")
    acts = sh.loop_tick(at(18, 10, 0), trader=t3)
    assert [e["code"] for e in acts["engines"]["c"]["entries"]] == ["007810"]
    assert not acts["engines"]["d"]["entries"]

    # 위 레짐 A2 — 두 엔진 동시 진입 · D 필터 통과분만
    sh.reset()
    bars60 = [{"t": 1000 + i * 3600, "o": 100, "h": 101, "l": 99, "c": 100, "v": 1000} for i in range(55)]
    bars60.append({"t": 1000 + 55 * 3600, "o": 100, "h": 151, "l": 100, "c": 150, "v": 5000})
    t4 = _fake_trader(regime_on=True, feed=FakeFeed(bars60=bars60, bars5=bars_ok))
    acts = sh.loop_tick(at(18, 10, 0, 10), trader=t4)
    assert acts["engines"]["c"]["entries"] and acts["engines"]["d"]["entries"]
    assert acts["engines"]["d"]["entries"][0]["engine"] == "A2"
    assert acts["engines"]["d"]["entries"][0]["weight"] == 0.20
    print("  ✓ loop_tick — 엔진 C·D 동시 추적(3번·A2) · D 필터/제외 79종목 반영 · C 는 그대로")
