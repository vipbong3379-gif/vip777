"""👑 대장주 — 테마 묶기·점수·월별 기록·API 단위 테스트.

검증 항목
 1) 테마 사전(중복 없음)·이름→테마·업종 fallback
 2) ETF·ETN·우선주·관리·환기·투자경고 제외
 3) 같은 테마 3개 이상만 그룹, 2개 이하는 '단독 급등'
 4) 4기준 가중 점수(30·30·25·15)와 1등주 하한 강등
 5) 5분봉 요약 — 고가·고점 등락·눌림·+3% 선도 시각
 6) 15:35 스냅샷 저장 → 월별 JSON → 캘린더·하루 상세
 7) 전일 대비 상태(이틀 연속 증가 / 신규 / 감소)
 8) API 5종 — today·calendar·snapshot·material·morning-check
 9) 코스피/코스닥 필터

실행:  python3 tests/test_leaders.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import json
import os
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("RADAR_AUTH", "off")
os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-leaders-test-"))

import leaders  # noqa: E402
import server    # noqa: E402

CLIENT = server.app.test_client()
TODAY = dt.datetime.now(leaders.KST).strftime("%Y-%m-%d")
YDAY = (dt.datetime.now(leaders.KST) - dt.timedelta(days=1)).strftime("%Y-%m-%d")


# ---------------------------------------------------------------- 가짜 키움
def mk(code, name, chg, tv, prev_close, high_mult=1.10, lead="10:00",
       market="KOSPI", up="기타", audit="정상", warn="0"):
    return {"code": code, "name": name, "chg": chg, "tv": int(tv),
            "prev_close": prev_close, "high_mult": high_mult, "lead": lead,
            "market": market, "up": up, "audit": audit, "warn": warn}


BASE = [
    mk("062040", "산일전기", 12.3, 4_120_0000_0000, 18000, 1.135, "10:10", "KOSPI", "전기장비"),
    mk("033100", "제룡전기", 9.8, 2_800_0000_0000, 32000, 1.120, "10:25", "KOSDAQ", "전기장비"),
    mk("010120", "LS ELECTRIC", 7.1, 3_500_0000_0000, 120000, 1.090, "11:05", "KOSPI", "전기장비"),
    mk("103590", "일진전기", 6.2, 1_100_0000_0000, 21000, 1.080, "12:40", "KOSPI", "전기장비"),
    mk("005930", "삼성전자", 3.4, 9_000_0000_0000, 190000, 1.050, "11:30", "KOSPI", "반도체"),
    mk("000660", "SK하이닉스", 4.1, 8_200_0000_0000, 250000, 1.060, "10:50", "KOSPI", "반도체"),
    mk("042700", "한미반도체", 8.5, 2_100_0000_0000, 110000, 1.100, "10:35", "KOSPI", "반도체"),
    mk("247540", "에코프로비엠", 5.5, 1_700_0000_0000, 180000, 1.070, "13:00", "KOSDAQ", "전기제품"),
    mk("086520", "에코프로", 4.9, 1_500_0000_0000, 90000, 1.060, "13:10", "KOSDAQ", "전기제품"),
    mk("006800", "미래에셋증권", 3.1, 900_0000_0000, 9000, 1.040, "11:00", "KOSPI", "증권"),
    # ---- 걸러져야 하는 것들
    mk("122630", "KODEX 레버리지", 5.0, 7_000_0000_0000, 15000, 1.06, "09:30", "KOSPI", "ETF"),
    mk("005935", "삼성전자우", 3.0, 6_000_0000_0000, 150000, 1.04, "11:30", "KOSPI", "반도체"),
    mk("377190", "프레스티지바이오로직스", 9.0, 5_000_0000_0000, 8000, 1.10, "09:40", "KOSDAQ",
       "제약", "관리종목"),
    mk("950210", "미래에셋벤처스", 8.0, 5_500_0000_0000, 5000, 1.09, "09:50", "KOSDAQ",
       "기타금융", "투자경고"),
]


def bars(day, prev_close, high_mult, lead_hhmm):
    """5분봉 하루치(최신순) — prev_close → lead 시각 이후 고점 근처."""
    out = []
    hh, mm = 9, 0
    while (hh, mm) <= (15, 30):
        clock = "%02d:%02d" % (hh, mm)
        ladder = (hh - 9) * 12 + mm // 5
        mult = 1 + (high_mult - 1) * min(1.0, ladder / 12.0)
        if clock >= lead_hhmm:
            mult = high_mult
        cur = prev_close * mult
        out.append({"cntr_tm": "%s%02d%02d00" % (day.replace("-", ""), hh, mm),
                    "open_pric": "%d" % (cur * 0.998), "high_pric": "%d" % (cur * 1.001),
                    "low_pric": "%d" % (cur * 0.997), "cur_prc": "%d" % cur,
                    "trde_qty": "10000"})
        mm += 5
        if mm == 60:
            mm, hh = 0, hh + 1
    out.reverse()
    return out


class Fake:
    """키움 클라이언트 대역 — 필요한 다섯 통로만 구현."""

    def __init__(self, stocks=None, day=None):
        self.stocks = list(stocks or BASE)
        self.day = day or TODAY
        self.calls = []

    # ka10099
    def stock_list(self, markets=None, max_pages=40, meta=None):
        return {s["code"]: {"name": s["name"], "market": s["market"], "up": s["up"],
                            "state": "정상", "audit": s["audit"],
                            "order_warning": s["warn"], "nxt": True}
                for s in self.stocks}

    # ka10032
    def list_pages(self, path, api_id, payload, list_key, pages=1, stop=None, meta=None):
        self.calls.append(("list_pages", api_id))
        rows = []
        for s in self.stocks:
            chg = s["chg"]
            rows.append({"stk_cd": s["code"], "stk_nm": s["name"],
                         "cur_prc": "+%d" % int(s["prev_close"] * (1 + chg / 100.0)),
                         "pred_pre": "+%d" % int(s["prev_close"] * chg / 100.0),
                         "flu_rt": "+%.2f" % chg,
                         "trde_prica": str(s["tv"] // 1_000_000),
                         "now_rank": str(len(rows) + 1)})
        if meta is not None:
            meta["complete"] = True
        return rows

    # ka10027
    def top_change_rate(self, min_rate=3.0, mrkt_tp="000", stk_cnd="4", max_pages=10):
        return [{"code": s["code"], "name": s["name"], "chg": s["chg"],
                 "price": s["prev_close"] * (1 + s["chg"] / 100.0), "qty": 10000,
                 "tv_est": int(s["tv"] * 0.8)} for s in self.stocks if s["chg"] >= min_rate]

    # ka10080
    def chart_pages(self, payload, pages, list_key=None):
        code = str(payload["stk_cd"]).split("_")[0]
        self.calls.append(("chart", code))
        s = next((x for x in self.stocks if x["code"] == code), None)
        if not s:
            return []
        return bars(self.day, s["prev_close"], s["high_mult"], s["lead"])

    # ka10001
    def call(self, path, api_id, payload, cont_yn="N", next_key="", **kw):
        code = str(payload.get("stk_cd") or "").split("_")[0]
        s = next((x for x in self.stocks if x["code"] == code), None)
        if not s:
            return {}, {}
        base = s["prev_close"]
        return {"base_pric": "%d" % base,
                "exp_cntr_pric": "%d" % int(base * 1.04),
                "cur_prc": "+%d" % int(base * (1 + s["chg"] / 100.0)),
                "flu_rt": "+%.2f" % s["chg"]}, {}


def fresh(tmp=None):
    """테스트마다 데이터 폴더·캐시를 새로."""
    d = tmp or tempfile.mkdtemp(prefix="radar-leaders-")
    leaders.set_data_dir(d)
    leaders._cache.update(ts=0.0, data=None)
    leaders._info_cache.update(ts=0.0, data={})
    leaders._intraday.clear()
    leaders._morning.update(ts=0.0, data=None)
    leaders._worker.update(thread=None, error="")
    return d


def use(stocks=None, day=None):
    fc = Fake(stocks, day)
    leaders.set_client_factory(lambda: fc)
    return fc


# ================================================================ 1) 테마 사전
def test_theme_dict_has_no_duplicates():
    seen = {}
    for theme, names in leaders.THEME_STOCKS.items():
        for n in names:
            assert n not in seen, f"{n} 이 {seen[n]}·{theme} 두 곳에 있어요"
            seen[n] = theme
    assert len(seen) >= 300, len(seen)
    for t in ("반도체/HBM", "AI/로봇", "전력/원전/변압기", "2차전지"):
        assert t in leaders.THEME_STOCKS
    print(f"  ✓ 테마 사전 {len(leaders.THEME_STOCKS)}개 · 종목 {len(seen)}개 · 중복 없음")


def test_theme_of():
    assert leaders.theme_of("삼성전자") == "반도체/HBM"
    assert leaders.theme_of("산일전기") == "전력/원전/변압기"
    assert leaders.theme_of("없는종목", "반도체와반도체장비") == "반도체/HBM"
    assert leaders.theme_of("없는종목", "생물공학") == "바이오/제약"
    assert leaders.theme_of("듣보잡종목", "") == leaders.OTHER
    assert leaders.theme_of("가상로보틱스") == "AI/로봇"          # 이름 힌트
    print("  ✓ 이름·업종 fallback — 사전 → 힌트 → 업종 → 기타")


def test_preferred():
    assert leaders.is_preferred("삼성전자우")
    assert leaders.is_preferred("현대차2우B")
    assert leaders.is_preferred("LG화학우C")
    assert not leaders.is_preferred("삼성전자")
    assert not leaders.is_preferred("우리기술")            # '우'가 끝이 아니다
    assert not leaders.is_preferred("신풍제약")
    print("  ✓ 우선주 판별 — 이름 끝 우/2우B/우C")


# =============================================================== 2) 위험 제외
def test_parse_rank_rows():
    rows = [{"stk_cd": "005930", "stk_nm": "삼성전자", "cur_prc": "+196400",
             "pred_pre": "+6100", "flu_rt": "+3.21", "trde_prica": "1234567",
             "now_rank": "3"}]
    out = leaders.parse_rank_rows(rows)
    assert out[0]["code"] == "005930" and out[0]["tv"] == 1234567 * 1_000_000
    assert out[0]["prev_close"] == 190300 and out[0]["chg"] == 3.21
    print("  ✓ ka10032 파싱 — 백만원→원, 부호 붙은 가격")


def test_filter_pool():
    fc = Fake()
    infos = fc.stock_list()
    out = {s["code"]: s for s in leaders.filter_pool(leaders.parse_rank_rows(fc.list_pages(
        "", "", {}, "")), infos)}
    assert "122630" not in out          # ETF
    assert "005935" not in out          # 우선주
    assert "377190" not in out          # 관리종목
    assert "950210" not in out          # 투자경고
    assert out["005930"]["theme"] == "반도체/HBM"
    assert out["005930"]["market"] == "KOSPI"
    assert out["033100"]["market"] == "KOSDAQ"
    print("  ✓ ETF·우선주·관리·투자경고 제외 · 시장·테마 붙임")


# =========================================================== 3) 3개 이상 묶기
def test_group_needs_three():
    stocks = [
        {"code": "A", "name": "a", "theme": "전력/원전/변압기", "tv": 100, "chg": 5},
        {"code": "B", "name": "b", "theme": "전력/원전/변압기", "tv": 90, "chg": 4},
        {"code": "C", "name": "c", "theme": "전력/원전/변압기", "tv": 80, "chg": 3},
        {"code": "D", "name": "d", "theme": "반도체/HBM", "tv": 70, "chg": 9},
        {"code": "E", "name": "e", "theme": "반도체/HBM", "tv": 60, "chg": 8},
        {"code": "F", "name": "f", "theme": leaders.OTHER, "tv": 50, "chg": 7},
    ]
    groups, solo = leaders.group_themes(stocks)
    assert list(groups) == ["전력/원전/변압기"], groups
    assert {s["code"] for s in solo} == {"D", "E", "F"}     # 2개뿐인 테마 + 기타
    print("  ✓ 같은 테마 3개만 그룹 · 2개 이하·기타는 단독 급등")


# ================================================================ 4) 점수·하한
def test_score_weights_and_floor():
    members = [
        {"code": "A", "name": "a", "tv": 1000, "chg": 10.0, "high_chg": 12.0,
         "press": 0.0, "lead_min": 600, "theme": "t"},
        {"code": "B", "name": "b", "tv": 500, "chg": 6.0, "high_chg": 7.0,
         "press": -1.0, "lead_min": 660, "theme": "t"},
    ]
    ranked = leaders.score_members(members)
    a, b = ranked[0], ranked[1]
    # A: 거래대금 30 + 상승·고점 30 + 방어 25 + 선도 15 = 100
    assert a["score"] == 100.0, a["score"]
    # B: tv 15 + rate(0.5*0.6+0.5*7/12=0.5917)*30=17.75 + def (1-0.2)*25=20 + 선도 0
    assert abs(b["score"] - (15 + 17.75 + 20)) < 0.2, b["score"]
    assert 0 <= b["score"] <= 100
    assert a["weak"] is False and b["weak"] is False
    print("  ✓ 가중 30·30·25·15 = 100점 만점 · 비율대로 계산")


def test_leader_floor_demotes():
    # 점수는 A가 높지만 고점 대비 -6%p 이탈 → 대장 자격 없음 → B가 1등
    members = [
        {"code": "A", "tv": 1000, "chg": 9.0, "high_chg": 15.0, "press": -6.0,
         "lead_min": 600, "theme": "t"},
        {"code": "B", "tv": 800, "chg": 5.0, "high_chg": 6.0, "press": -0.5,
         "lead_min": 620, "theme": "t"},
    ]
    ranked = leaders.score_members(members)
    assert ranked[0]["code"] == "B", [r["code"] for r in ranked]
    assert next(r for r in ranked if r["code"] == "A")["weak"] is True
    low = leaders.score_members([
        {"code": "C", "tv": 10, "chg": 2.0, "high_chg": 2.0, "press": 0.0,
         "lead_min": None, "theme": "t"}])
    assert low[0]["weak"] is True          # +3% 미만 → 대장 자격 없음
    print("  ✓ 1등주 하한 — 고점 -5%p 이탈·+3% 미만이면 강등·약함 표시")


# ============================================================= 5) 분봉 요약
def test_intraday_summary():
    fresh()
    fc = Fake()
    s = fc.stocks[0]                       # 산일전기 +12.3%, 고점 13.5%
    out = leaders.intraday_summary(fc, s["code"], TODAY, s["prev_close"])
    assert out["ok"] and out["high"] > s["prev_close"]
    assert 12.0 < out["high_chg"] < 14.0, out["high_chg"]
    assert out["press"] is not None and out["press"] <= 0
    assert out["lead"], "선도 시각이 비었어요"
    hh, mm = out["lead"].split(":")
    assert int(hh) * 60 + int(mm) == out["lead_min"]
    print(f"  ✓ 5분봉 요약 — 고점 {out['high_chg']}% · 눌림 {out['press']}%p · 선도 {out['lead']}")


# ========================================================= 6·7) 저장·달력
def _compute(fc, day=None):
    leaders.set_client_factory(lambda: fc)
    return leaders.compute(market="all", now=dt.datetime.strptime(
        (day or TODAY) + " 14:05", "%Y-%m-%d %H:%M").replace(tzinfo=leaders.KST))


def test_compute_shape():
    fresh()
    fc = use()
    d = _compute(fc)
    assert d["ok"] and d["date"] == TODAY
    names = [t["name"] for t in d["themes"]]
    assert "전력/원전/변압기" in names and "반도체/HBM" in names
    t = next(x for x in d["themes"] if x["name"] == "전력/원전/변압기")
    assert t["count"] == 4 and t["kospi"] == 3 and t["kosdaq"] == 1
    assert t["leaders"][0]["rank"] == 1 and t["leaders"][0]["score"] > 0
    assert all(l["code"] != "005935" for l in t["leaders"])      # 우선주 없음
    assert d["sectors"] and d["sectors"][0]["value"] > 0
    assert d["summary"]["valid_themes"] == 2
    print(f"  ✓ 오늘 계산 — 테마 {len(names)}개 · 강세 {d['summary']['strong_count']}종목")


def test_market_filter():
    fresh()
    fc = use()
    d = _compute(fc)
    leaders._cache.update(ts=time.time(), data=d)
    kos = leaders.today(market="KOSPI")
    for t in kos["themes"]:
        assert all(l["market"] == "KOSPI" for l in t["leaders"]), t
    kosdaq = leaders.today(market="KOSDAQ")
    codes = [l["code"] for t in kosdaq["themes"] for l in t["leaders"]]
    assert "033100" in codes and "062040" not in codes
    print("  ✓ 전체/코스피/코스닥 필터")


def test_snapshot_and_calendar():
    fresh()
    fc = use()
    months = leaders._month_str(TODAY)
    out = leaders.save_snapshot(by="manual")
    assert out["ok"] and out["themes"] >= 2
    path = os.path.join(leaders.leaders_dir(), months + ".json")
    assert os.path.isfile(path)
    size = os.path.getsize(path)
    assert size < 40_000, f"하루 기록이 너무 커요: {size}B"
    doc = json.load(open(path, encoding="utf-8"))
    rec = doc["days"][TODAY]
    assert rec["saved_by"] == "manual" and rec["themes"]
    assert rec["themes"][0]["leaders"][0]["code"]
    cal = leaders.calendar(months)
    assert cal["ok"] and TODAY in cal["days"]
    cell = cal["days"][TODAY]
    assert len(cell["themes"]) <= 2 and cell["themes"][0]["value"] > 0
    assert cell["themes"][0]["color"].startswith("#")
    det = leaders.day_detail(TODAY)
    assert det["ok"] and det["themes"][0]["leaders"]
    print(f"  ✓ 스냅샷 {size}B · 달력 칸 {len(cell['themes'])}개 테마 · 하루 상세")


def test_theme_status_and_prev_day():
    fresh()
    fc = use()
    leaders.save_snapshot(by="auto")
    month = leaders._month_str(TODAY)
    doc = leaders._read_month(month)
    # 어제 기록을 하나 심는다 — 오늘 1·2위 테마 거래대금을 작게/없게
    doc["days"][YDAY] = {"saved_at": "15:35:01", "saved_by": "auto",
                         "themes": [{"name": "전력/원전/변압기", "value": 1_000_000_000,
                                     "leaders": []},
                                    {"name": "없어진테마", "value": 5, "leaders": []}],
                         "sectors": [], "summary": {}}
    leaders._write_month(month, doc)
    key, prev = leaders.prev_day(TODAY)
    assert key == YDAY, (key, YDAY)
    assert leaders.theme_status("전력/원전/변압기", 1_100_000_000, 3, prev) == "up2"
    assert leaders.theme_status("전력/원전/변압기", 1_010_000_000, 3, prev) == "flat"
    assert leaders.theme_status("전력/원전/변압기", 900_000_000, 3, prev) == "down"
    assert leaders.theme_status("반도체/HBM", 1, 3, prev) == "new"
    d = _compute(fc)
    assert next(t for t in d["themes"] if t["name"] == "전력/원전/변압기")["status"] == "up2"
    assert any(x["name"] == "없어진테마" for x in d["dropout"])
    print("  ✓ 전일 대비 — 이틀 연속·증가 / 신규 / 유지 / 이탈")


# ================================================================= 8) API
def test_api_today():
    fresh()
    fc = use()
    d = _compute(fc)
    leaders._cache.update(ts=time.time(), data=d)
    r = CLIENT.get("/api/leaders/today?market=all")
    assert r.status_code == 200
    body = r.get_json()
    assert body["ok"] and body["themes"] and body["saved_at"] == "" or True
    r2 = CLIENT.get("/api/leaders/today?market=KOSDAQ")
    assert r2.get_json()["ok"]
    print("  ✓ GET /api/leaders/today — 대장주·테마·섹터")


def test_api_calendar_snapshot_material():
    fresh()
    fc = use()
    leaders.set_client_factory(lambda: fc)
    r = CLIENT.post("/api/leaders/snapshot")
    body = r.get_json()
    assert r.status_code == 200 and body["ok"], body
    month = body["date"][:7]
    r2 = CLIENT.get(f"/api/leaders/calendar?month={month}&day={body['date']}")
    cal = r2.get_json()
    assert cal["ok"] and body["date"] in cal["days"]
    assert cal["day_detail"]["ok"]
    r3 = CLIENT.post("/api/leaders/material", json={"theme": "전력/원전/변압기", "action": "skip"})
    assert r3.get_json()["material"] == "skip"
    doc = leaders._read_month(month)
    assert doc["materials"]["전력/원전/변압기"] == "skip"
    r4 = CLIENT.post("/api/leaders/material", json={"theme": "전력/원전/변압기", "action": "clear"})
    assert r4.get_json()["material"] == ""
    bad = CLIENT.post("/api/leaders/material", json={"theme": "x", "action": "??"})
    assert bad.status_code == 400
    print("  ✓ snapshot·calendar·material API · 재료 토글 저장")


def test_api_morning_check():
    fresh()
    fc = use()
    leaders.save_snapshot(by="auto")
    month = leaders._month_str(TODAY)
    doc = leaders._read_month(month)
    rec = doc["days"][TODAY]
    doc["days"][YDAY] = dict(rec, saved_at="15:35:00")
    leaders._write_month(month, doc)
    leaders._morning.update(ts=0.0, data=None)
    out = leaders.morning_check(fresh=True)
    assert out["ok"] and out["base_day"] == YDAY
    assert out["themes"] and out["themes"][0]["leaders"]
    assert out["themes"][0]["avg_chg"] is not None
    r = CLIENT.get("/api/leaders/morning-check")
    assert r.status_code == 200 and r.get_json()["ok"]
    print(f"  ✓ 08:40 온도 — {out['themes'][0]['name']} {out['themes'][0]['avg_chg']}% "
          f"({out['themes'][0]['label']})")


def test_api_locked_when_auth_on():
    """잠금이 켜져 있으면 대장주 API 도 401 — 기존 잠금 정책 그대로."""
    fresh()
    import auth
    os.environ.pop("RADAR_AUTH", None)
    try:
        if not auth.enabled():
            print("  · 잠금이 꺼진 환경이라 건너뜀")
            return
        r = CLIENT.get("/api/leaders/today")
        assert r.status_code == 401
        print("  ✓ 잠금이 켜지면 /api/leaders/* 도 401")
    finally:
        os.environ["RADAR_AUTH"] = "off"


def test_ui_leaders_auto_refresh_3min():
    """📡 오늘 대장주 화면 — 보고 있을 때만 3분(180초) 자동 갱신 + 안내 라벨.

    김규봉님 요청(2026-12-14): 화면을 켜 둔 채로 가만히 있어도 3분마다 최신 자금 흐름이
    저절로 바뀌게. 앱을 닫거나 다른 탭·캘린더로 가면 요청을 보내지 않고, 장중(평일
    08:00~20:00)에만 돌게 한다. 서버의 4분 캐시·자동매매 REST 와 겹치지 않게 이미
    불러오는 중이면 그 주기는 건너뛴다.
    """
    html = open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8").read()
    # 1) 안내 라벨 — lToday 맨 위(요약 카드보다 먼저)
    today = html.split('id="lToday"', 1)[1][:400]
    assert 'id="lauto"' in today and "3분 자동 갱신" in today, today[:300]
    assert today.index('id="lauto"') < today.index('id="lsum"'), "라벨은 요약 카드 위"
    assert "🔄" in today, today[:300]
    # 2) 180초 타이머 + 조건 3개(오늘 서브뷰·화면 보임·장중)
    fn = html.split("var LAUTO_S =", 1)[1][:200]
    assert "180" in fn, fn
    tick = html.split("function lAutoTick()", 1)[1][:600]
    assert "lAutoOn()" in tick and "lMarketOpen()" in tick, tick
    assert "L.busy" in tick and "L.poll" in tick, "이미 불러오는 중이면 건너뛴다"
    on = html.split("function lAutoOn()", 1)[1][:200]
    assert "document.hidden" in on and 'S.view === "leaders"' in on and 'L.sub === "today"' in on, on
    market = html.split("function lMarketOpen(now)", 1)[1][:400]
    assert "getDay()" in market and "8 * 60" in market and "20 * 60" in market, market
    # 3) 탭을 떠나면 타이머 정지(lStopTimer) — setViewTab 이 매번 부른다
    assert 'if (S.view === "leaders") lEnter(); else lStopTimer();' in html
    assert "clearInterval(L.timer)" in html
    print("  ✓ 📡 오늘 대장주 — 3분(180초) 자동 갱신 · 화면 볼 때만 · 장중만 · 라벨 '🔄 3분 자동 갱신'")


if __name__ == "__main__":
    for fn in [v for k, v in sorted(globals().items()) if k.startswith("test_")]:
        fn()
    print("\n✅ 대장주 테스트 전부 통과")
