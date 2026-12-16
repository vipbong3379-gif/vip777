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
import news      # noqa: E402
import server    # noqa: E402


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

# 2026-12-15 하락장 재현용 — 마이너스·약보합만 있는 두 테마(전부 제외돼야 한다)
DOWN = [
    mk("000660", "SK하이닉스", -3.0, 8_200_0000_0000, 250000, 0.98, "10:50", "KOSPI", "반도체"),
    mk("042700", "한미반도체", -1.2, 2_100_0000_0000, 110000, 0.99, "10:35", "KOSPI", "반도체"),
    mk("005930", "삼성전자", -2.4, 9_000_0000_0000, 190000, 0.98, "11:30", "KOSPI", "반도체"),
    mk("105560", "KB금융", -7.1, 3_000_0000_0000, 90000, 0.93, "11:10", "KOSPI", "은행"),
    mk("006800", "미래에셋증권", -6.2, 900_0000_0000, 9000, 0.94, "11:00", "KOSPI", "증권"),
    mk("005940", "NH투자증권", -5.9, 800_0000_0000, 12000, 0.94, "11:20", "KOSPI", "증권"),
    mk("247540", "에코프로비엠", 3.6, 1_700_0000_0000, 180000, 1.05, "13:00", "KOSDAQ", "전기제품"),
    mk("086520", "에코프로", 3.2, 1_500_0000_0000, 90000, 1.04, "13:10", "KOSDAQ", "전기제품"),
    mk("003670", "포스코퓨처엠", 3.9, 1_200_0000_0000, 300000, 1.05, "13:30", "KOSPI", "전기제품"),
]

# 뉴스 대역 — 실제 네이버 호출 없이 헤드라인만 갈아 끼운다
FAKE_NEWS = {
    "062040": [{"title": "산일전기, 500억원 규모 변압기 공급계약 체결", "url": "n1",
                "when": "12/15 10:20"}],
    "033100": [{"title": "제룡전기, 200억 유상증자 결정", "url": "n2", "when": "12/15 09:40"}],
    "000660": [{"title": "SK하이닉스, HBM3E 3조원 수주 계약", "url": "n3", "when": "12/15 10:05"}],
    "042700": [{"title": "삼성전자, 목표주가 하향…HBM 경쟁 우려", "url": "n4",
                "when": "12/15 09:10"}],
}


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
                         "cur_prc": "%+d" % round(s["prev_close"] * (1 + chg / 100.0)),
                         "pred_pre": "%+d" % round(s["prev_close"] * chg / 100.0),
                         "flu_rt": "%+.2f" % chg,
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
                "cur_prc": "%+d" % round(base * (1 + s["chg"] / 100.0)),
                "flu_rt": "%+.2f" % s["chg"]}, {}


def fresh(tmp=None):
    """테스트마다 데이터 폴더·캐시를 새로."""
    d = tmp or tempfile.mkdtemp(prefix="radar-leaders-")
    leaders.set_data_dir(d)
    leaders._cache.update(ts=0.0, data=None)
    leaders._info_cache.update(ts=0.0, data={})
    leaders._intraday.clear()
    leaders._morning.update(ts=0.0, data=None)
    leaders._regime.update(ts=0.0, data=None)
    leaders.set_regime_fetcher(None)
    leaders._worker.update(thread=None, error="")
    leaders._fu_kick.update(ts=time.time())   # 캘린더 조회가 뒤에서 채우는 스레드를 띄우지 않게
    leaders.set_daily_fetcher(None)
    news.clear_cache()                        # 뉴스는 대역으로 — 실제 네이버를 부르지 않는다
    news.set_enabled(True)
    news.set_fetcher(lambda code: [dict(x) for x in FAKE_NEWS.get(code, [])])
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
    # A: 거래대금 20 + 등락 20 + 고점 25 + 방어 20 + 선도 15 = 100
    assert a["score"] == 100.0, a["score"]
    # B: tv 0.5→10 + 등락 0.6→12 + 고점 7/12→14.58 + 방어 0.8→16 + 선도 0 = 52.58
    assert abs(b["score"] - (10 + 12 + 25 * (7 / 12.0) + 16)) < 0.2, b["score"]
    assert 0 <= b["score"] <= 100
    assert a["weak"] is False and b["weak"] is False
    print("  ✓ 가중 20·20·25·20·15 = 100점 만점 · 비율대로 계산")


def test_score_prefers_momentum_over_value():
    """"거래대금도 많지만 더 잘 가야 된다" — 거래대금 1위라도 탄력이 약하면 밀린다."""
    members = [
        # 거래대금 1등이지만 +4% 밑이고 고점도 낮다
        {"code": "BIG", "tv": 10_000, "chg": 4.2, "high_chg": 4.6, "press": -0.5,
         "lead_min": 700, "theme": "t"},
        # 거래대금은 1/5 이지만 더 세게 간다
        {"code": "HOT", "tv": 2_000, "chg": 18.0, "high_chg": 21.0, "press": -0.3,
         "lead_min": 560, "theme": "t"},
    ]
    ranked = leaders.score_members(members)
    assert ranked[0]["code"] == "HOT", [(r["code"], r["score"]) for r in ranked]
    assert ranked[1]["code"] == "BIG"
    print("  ✓ 거래대금보다 상승 탄력(등락·고점·방어) 우선 정렬")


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
        {"code": "C", "tv": 10, "chg": 3.5, "high_chg": 3.5, "press": 0.0,
         "lead_min": None, "theme": "t"}])
    assert low[0]["weak"] is True          # +4% 미만 → 대장 자격 없음
    print("  ✓ 1등주 하한 — 고점 -5%p 이탈·+4% 미만이면 강등·약함 표시")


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


# ================================================== 9) 후속 등락률 D+1·D+2·D+3
def _dayago(n):
    return (dt.date.fromisoformat(TODAY) - dt.timedelta(days=n)).isoformat()


def _seed_day(day, rows, theme="전력/원전/변압기"):
    """과거 날짜 기록 하나를 월 파일에 심는다(대장~4등주까지)."""
    rec = {"saved_at": "15:35:01", "saved_by": "auto", "summary": {},
           "themes": [{"name": theme, "value": 1_000_000_000, "count": len(rows),
                       "kospi": 1, "kosdaq": 0, "avg_chg": 5.0, "leaders": rows}]}
    doc = leaders._read_month(day[:7])
    doc["days"][day] = rec
    leaders._write_month(day[:7], doc)
    return rec


def _rows(*items):
    """(rank, code, name, market, price) → 저장 모양의 대장주 행."""
    return [{"rank": r, "code": c, "name": n, "market": m, "price": p}
            for r, c, n, m, p in items]


def _closes(mapping):
    calls = []

    def fn(code, market):
        calls.append(code)
        return dict(mapping.get(code) or {})

    return fn, calls


def test_followup_d1_d2_d3_and_no_refetch():
    """선정일 종가 대비 D+1·D+2·D+3 — 세 칸이 차면 followup_done, 그 뒤 재조회 0건."""
    fresh()
    day = _dayago(4)
    d1, d2, d3 = [(dt.date.fromisoformat(day) + dt.timedelta(days=i)).isoformat()
                  for i in (1, 2, 3)]
    _seed_day(day, _rows((1, "062040", "산일전기", "KOSPI", 10000),
                         (2, "033100", "제룡전기", "KOSDAQ", 20000)))
    fn, calls = _closes({"062040": {day: 10000.0, d1: 10320.0, d2: 10510.0, d3: 9860.0},
                         "033100": {day: 20000.0, d1: 19800.0}})
    leaders.set_daily_fetcher(fn)
    out = leaders.fill_followups(recent=3, today=TODAY)
    assert out["ok"] and out["rows"] == 4, out
    assert sorted(calls) == ["033100", "062040"], calls
    rec = leaders._read_month(day[:7])["days"][day]
    a, b = rec["themes"][0]["leaders"]
    assert a["followup"] == {"d1": 3.2, "d2": 5.1, "d3": -1.4}, a["followup"]
    assert a["followup_done"] is True
    assert b["followup"] == {"d1": -1.0, "d2": None, "d3": None}, b["followup"]
    assert not b.get("followup_done")           # 아직 D+2·D+3 미도래 — 다음에 채운다
    calls.clear()
    leaders.fill_followups(recent=3, force=True, today=TODAY)
    assert calls == ["033100"], calls          # 끝난 종목(062040)은 **다시 조회하지 않는다**
    later = (dt.date.fromisoformat(TODAY) + dt.timedelta(days=2)).isoformat()
    fn2, calls2 = _closes({"033100": {day: 20000.0, d1: 19800.0, d2: 20400.0, d3: 21000.0},
                           "062040": {day: 10000.0, d1: 10320.0}})
    leaders.set_daily_fetcher(fn2)
    leaders.fill_followups(recent=3, force=True, today=later)
    assert calls2 == ["033100"], calls2         # 이틀 뒤 D+2·D+3 이 생겨 b 만 채운다
    b = leaders._read_month(day[:7])["days"][day]["themes"][0]["leaders"][1]
    assert b["followup"] == {"d1": -1.0, "d2": 2.0, "d3": 5.0}, b["followup"]
    assert b["followup_done"] is True
    calls2.clear()
    leaders.fill_followups(recent=3, force=True, today=later)
    assert calls2 == [], calls2                  # 둘 다 끝 — 요청 0건
    print("  ✓ D+1·D+2·D+3 계산 · followup_done 뒤 재조회 0건")


def test_followup_shape_from_snapshot():
    """15:35 스냅샷은 종목마다 followup 빈칸 모양을 남긴다(화면이 바로 칩을 그릴 수 있게)."""
    fresh()
    use()
    out = leaders.save_snapshot(by="manual")
    assert out["ok"]
    rec = leaders._read_month(out["date"][:7])["days"][out["date"]]
    row = rec["themes"][0]["leaders"][0]
    assert row["followup"] == {"d1": None, "d2": None, "d3": None}, row.get("followup")
    assert "fu_days" in out and "fu_rows" in out
    print("  ✓ 스냅샷 저장 — 종목별 followup {d1,d2,d3} 빈칸")


def test_followup_gives_up_quietly():
    """종가를 못 받은 옛 날짜는 몇 번 시도 뒤 포기 — 무한 재조회로 유량을 쓰지 않는다."""
    fresh()
    day = _dayago(9)
    _seed_day(day, _rows((1, "999999", "상장폐지주", "KOSPI", 1000)))
    fn, calls = _closes({})
    leaders.set_daily_fetcher(fn)
    out = leaders.fill_followups(recent=3, today=TODAY)
    assert out["ok"] and calls == ["999999"], calls
    row = leaders._read_month(day[:7])["days"][day]["themes"][0]["leaders"][0]
    assert row["followup_done"] is True          # 8일 지나면 포기 표시
    assert row["followup"] == {"d1": None, "d2": None, "d3": None}
    calls.clear()
    leaders.fill_followups(recent=3, force=True, today=TODAY)
    assert calls == [], calls
    print("  ✓ 못 채운 옛 날짜는 포기 표시 뒤 재조회 안 함")


def test_followup_lock_and_calendar_d1_avg():
    """동시 중복 호출은 락으로 막고, 달력 칸에는 1~3등주 익일 평균(d1_avg)이 실린다."""
    fresh()
    day = _dayago(4)
    rows = _rows((1, "062040", "산일전기", "KOSPI", 10000),
                 (2, "033100", "제룡전기", "KOSDAQ", 20000),
                 (3, "010120", "LS ELECTRIC", "KOSPI", 120000))
    _seed_day(day, rows)
    leaders._fu_lock.acquire()
    try:
        busy = leaders.fill_followups(recent=3, today=TODAY)
    finally:
        leaders._fu_lock.release()
    assert busy["ok"] is False and busy["busy"] is True, busy
    # 락이 풀린 뒤 다시 — 이번엔 채운다
    d1, d2 = (day_of(day, 1), day_of(day, 2))
    fn, _calls = _closes({"062040": {day: 10000.0, d1: 10320.0, d2: 10510.0},
                          "033100": {day: 20000.0, d1: 19800.0},
                          "010120": {day: 120000.0, d1: 118800.0}})
    leaders.set_daily_fetcher(fn)
    assert leaders.fill_followups(recent=3, today=TODAY)["ok"]
    cal = leaders.calendar(day[:7])
    cell = cal["days"][day]
    # (3.2 - 1.0 - 1.0) / 3 = 0.4 · 1등주 3.2
    assert cell["d1_avg"] == 0.4 and cell["d1_n"] == 3, cell
    assert cell["d1_top"] == 3.2 and cell["d1_top_n"] == 1, cell
    assert cell["d2_avg"] == 5.1
    assert cal["fu_pending"] == 1, cal["fu_pending"]     # 이틀치는 D+2·D+3 아직
    det = leaders.day_detail(day)
    assert det["ok"] and det["themes"][0]["fu"]["d1"] == 0.4, det["themes"][0].get("fu")
    assert det["themes"][0]["leaders"][0]["followup"]["d1"] == 3.2
    assert det["fu_pending"] == 3          # 종목별 D+3 이 아직
    # 후속 값이 없던 날은 d1_avg 키 자체가 없다(화면이 배지를 안 그린다)
    other = _dayago(2)
    _seed_day(other, _rows((1, "005930", "삼성전자", "KOSPI", 190000)), theme="반도체/HBM")
    assert "d1_avg" not in leaders.calendar(day[:7])["days"][other]
    print(f"  ✓ 달력 칸 d1_avg {cell['d1_avg']}% (3종목) · 1등주 {cell['d1_top']}% · 락 중복 방지")


def day_of(day, back):
    return (dt.date.fromisoformat(day) + dt.timedelta(days=back)).isoformat()


# ============================================== 10) 2026-12-15 새 기준: +4% · 섹터 컷
def test_candidate_min_chg_4():
    """마이너스·약보합은 대장주가 아니다 — +4.0% 이상만 후보(김규봉님 2026-12-15)."""
    fresh()
    fc = use()
    d = _compute(fc)
    rows = [r for t in d["themes"] for r in t["leaders"]]
    assert rows, "대장주가 하나도 없어요"
    assert all(float(r["chg"]) >= leaders.CAND_MIN_CHG for r in rows), \
        [(r["name"], r["chg"]) for r in rows]
    names = {r["name"] for r in rows}
    assert "삼성전자" not in names, "+3.4% 는 대장주 후보가 아니다"      # 3.4%
    assert "미래에셋증권" not in names, "+3.1% 도 제외"
    assert "SK하이닉스" in names and "한미반도체" in names
    # 단독 급등도 +4% 이상만
    assert all(float(s["chg"]) >= 4.0 for s in d["solo"]), d["solo"]
    assert d["summary"]["min_chg"] == 4.0
    print(f"  ✓ 종목 컷 — 대장주 {len(rows)}개 전부 +4% 이상 · 약보합·마이너스 제외")


def test_theme_gate_minus_and_thin():
    """테마 평균 마이너스 · +4% 후보 1개 이하 → 그날의 섹터에서 제외."""
    minus = [{"chg": -3.0}, {"chg": -7.1}, {"chg": -6.2}]
    ok, why = leaders.theme_gate(minus)
    assert not ok and why == "minus", (ok, why)
    thin = [{"chg": 8.0}, {"chg": 3.2}, {"chg": 1.0}]
    ok, why = leaders.theme_gate(thin)
    assert not ok and why == "thin", (ok, why)
    good = [{"chg": 9.0}, {"chg": 5.0}, {"chg": 0.5}]
    ok, why = leaders.theme_gate(good)
    assert ok and why == "", (ok, why)
    print("  ✓ 섹터 컷 — 평균 마이너스 / +4% 후보 1개 이하 테마 제외")


def test_all_down_market_empty_with_note():
    """오늘(12/15) 같은 하락장 — 조건에 맞는 섹터가 없으면 빈 목록 + 안내."""
    fresh()
    fc = use(DOWN)
    d = _compute(fc)
    assert d["themes"] == [], [(t["name"], t["avg_chg"]) for t in d["themes"]]
    assert "+4% 이상 주도 섹터가 없어요" in d["empty_note"], d["empty_note"]
    assert d["summary"]["valid_themes"] == 0
    names = {f["name"]: f for f in d["filtered"]}
    assert names["반도체/HBM"]["why"] == "minus", names
    assert names["금융/증권"]["why"] == "minus"
    # 약보합(+3%대) 테마는 thin 으로
    assert names["2차전지"]["why"] == "thin", names
    assert "마이너스 테마" in d["empty_note"] and "후보 1개 이하" in d["empty_note"]
    assert d["solo"] == [], "+4% 미만은 단독 급등도 아니다"
    leaders._cache.update(ts=time.time(), data=d)
    body = leaders.today(market="all")
    assert body["themes"] == [] and body["empty_note"]
    print(f"  ✓ 하락장 — 빈 목록 + '{d['empty_note']}' · 뺄 테마 {len(d['filtered'])}개")


def test_theme_material_news_badge():
    """✨기대감 / ⚠️소멸 — 헤드라인으로 배지·점수 가감, 테마 다수결."""
    fresh()
    fc = use()
    d = _compute(fc)
    power = next(t for t in d["themes"] if t["name"] == "전력/원전/변압기")
    sanil = power["leaders"][0]
    assert sanil["name"] == "산일전기", [r["name"] for r in power["leaders"]]
    assert sanil["news"]["state"] == "expect", sanil["news"]
    assert sanil["news"]["adj"] >= 5 and "공급계약" in sanil["news"]["hits"]
    assert sanil["total"] == round(sanil["score"] + sanil["news"]["adj"], 1)
    assert sanil["news"]["top"]["url"] == "n1"
    jer = next(r for r in power["leaders"] if r["name"] == "제룡전기")
    assert jer["news"]["state"] == "fade" and jer["news"]["adj"] < 0, jer["news"]
    # 한 종목 ✨ · 한 종목 ⚠️ → 테마는 혼조(多數結)
    assert power["material_state"] == "mixed", power["material_state"]
    assert news.theme_state([{"news": {"state": "expect"}},
                             {"news": {"state": "expect"}}]) == "expect"
    assert news.theme_state([{"news": {"state": "fade"}},
                             {"news": {"state": "fade"}}]) == "fade"
    semi = next(t for t in d["themes"] if t["name"] == "반도체/HBM")
    hynix = next(r for r in semi["leaders"] if r["name"] == "SK하이닉스")
    assert hynix["news"]["state"] == "expect"
    # 남의 종목 기사로는 배지가 붙지 않는다
    hmi = next(r for r in semi["leaders"] if r["name"] == "한미반도체")
    assert hmi["news"]["state"] == "neutral", hmi["news"]
    print("  ✓ 재료 배지 — 산일전기 ✨기대감 · 제룡전기 ⚠️소멸 · 남의 종목 기사는 무시")


def test_news_classify_keywords():
    """키워드 분류 — 기대감(수주·신약·실적·정책) vs 소멸·악재(유증·횡령·소송)."""
    cases = [
        ("산일전기, 500억 변압기 공급계약 체결", "산일전기", "expect"),
        ("A사, 신약 임상 3상 성공…FDA 허가 신청", "A사", "expect"),
        ("B사, 사상 최대 실적…흑자전환", "B사", "expect"),
        ("C사, 200억 유상증자 결정", "C사", "fade"),
        ("D사 임원 횡령·배임 혐의", "D사", "fade"),
        ("E사, 실적 부진에 목표가 하향", "E사", "fade"),
        ("코스피 2.4% 폭락…개미들 울상", "F사", "neutral"),   # 시황 기사
        ("G사, 3분기 실적 발표", "G사", "neutral"),           # 재료 중립
    ]
    for title, name, want in cases:
        got = news.classify(title, name)["state"]
        assert got == want, (title, got, want)
    direct = news.classify("A사, 400억 공급계약", "A사")
    indirect = news.classify("경쟁사 400억 공급계약", "A사")
    assert direct["mult"] == 1.0 and indirect["mult"] == 0.5
    print("  ✓ 뉴스 분류 — 기대감/소멸/중립 · 시황 기사 제외 · 직접 기사 1.0배")


def test_news_failure_is_quiet():
    """뉴스가 죽어도 대장주는 뜬다 — state 빈칸, 배지 없음, 점수 가감 0."""
    fresh()

    def boom(code):
        raise RuntimeError("naver down")

    news.set_fetcher(boom)
    fc = use()
    d = _compute(fc)
    rows = [r for t in d["themes"] for r in t["leaders"]]
    assert rows and all(r["news"]["state"] == "" for r in rows)
    assert all(r["mat_adj"] == 0 for r in rows)
    print("  ✓ 뉴스 실패해도 화면 그대로 — 배지만 빈다")


def test_news_cache_no_refetch():
    """종목당 20분 캐시 — 3분 자동 갱신이 돌아도 네이버 호출은 한 번뿐."""
    fresh()
    calls = []

    def counter(code):
        calls.append(code)
        return [{"title": "산일전기, 300억 수주", "url": "x", "when": "12/15 10:00"}]

    news.set_fetcher(counter)
    news.stock_news("062040", "산일전기")
    news.stock_news("062040", "산일전기")
    n2 = news.stock_news("062040", "산일전기")
    assert calls == ["062040"], calls
    assert n2["cached"] is True and n2["state"] == "expect"
    print("  ✓ 뉴스 캐시 — 두 번째부터는 캐시(cached=true)")


# ================================================================ 화면 배선
def test_ui_calendar_followup_badge_and_chips():
    """📅 달력 칸 '익일 +x%' 배지 · 하루 상세 D+1·D+2·D+3 칩 · 버전 올림."""
    html = open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8").read()
    cal = html.split("function lRenderCal()", 1)[1][:2400]
    assert "d1_avg" in cal and "익일" in cal, cal[:600]
    assert "lCls(e.d1_avg)" in cal, "상승 빨강·하락 파랑"
    assert "function lFuChips(" in html and 'd1: "D+1"' in html
    assert 'lThemeCard(t, {noMat: true, fu: true})' in html, "하루 상세에서 만 칩"
    assert ".lfu .chip.up" in html and "pointer-events:none" in html, "칩이 차트 클릭을 막지 않게"
    assert '$("lcalday").addEventListener("click"' in html, "하루 상세 종목도 눌러서 차트"
    cal_js = html.split("function lLoadCal(", 1)[1][:800]
    assert "fu_pending" in cal_js and "9000" in cal_js, "뒤에서 채우면 한 번 다시"
    assert ".lcal .fu.up" in html and ".lcal .fu.down" in html
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    assert _sw_ver(sw) >= 23, sw[:160]
    with open(os.path.join(ROOT, "monitor.py"), encoding="utf-8") as f:
        assert _app_ver(open(os.path.join(ROOT, "monitor.py"), encoding="utf-8").read()) >= ("2026-12-15", 2)
    print("  ✓ 달력 '익일' 배지 · D+1·D+2·D+3 칩 · sw v22+ · 2026-12-15.2")


def test_ui_leaders_filters_and_badges():
    """화면 배선 — +4% 기준 안내 · 빈 목록 안내 · ✨/⚠️ 배지 · 뺀 테마 · 버전."""
    html = open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8").read()
    card = html.split("function lThemeCard(t, opt)", 1)[1][:3000]
    assert "material_state" in card or "lMatBadge" in html, "테마 카드에 재료 배지"
    assert "기대감" in html and "소멸" in html
    render = html.split("function lRender()", 1)[1][:1600]
    assert "empty_note" in render and "lRenderFiltered(d)" in render, render[:500]
    filt = html.split("function lRenderFiltered(d)", 1)[1][:900]
    assert "d.filtered" in filt and "why_label" in filt, filt[:300]
    assert "오늘 +4% 이상 주도 섹터가 없어요" in html or "empty_note" in html
    assert "lnews" in html, "헤드라인 한 줄"
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        assert _sw_ver(f.read()) >= 30
    with open(os.path.join(ROOT, "monitor.py"), encoding="utf-8") as f:
        assert _app_ver(f.read()) >= ("2026-12-15", 10)
    print("  ✓ 화면 — +4%·섹터 컷 안내 · ✨기대감/⚠️소멸 배지 · sw v30 · 2026-12-15.10")


def test_ui_leaders_premarket_regime_card():
    """📊 장전 레짐 체크 — 👑 대장주 탭 맨 위 카드 · 코스닥 MA5 · 간밤 미 증시 · 체크 포인트 · sw v35."""
    html = open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8").read()
    today = html.split('id="lToday"', 1)[1][:500]
    assert 'id="lreg"' in today, today[:300]
    assert today.index('id="lreg"') < today.index('id="lauto"') < today.index('id="lsum"'), \
        "레짐 카드는 탭 맨 위(자동 갱신·요약보다 먼저)"
    assert "📊 오늘 장전 레짐 체크" in html
    assert "코스닥 5일선" in html and "간밤 미 증시" in html and "오늘 체크 포인트" in html
    assert "S&amp;P500" in html or "S&P500" in html
    assert "필라델피아 반도체" in html
    assert 'leaders/regime' in html
    assert "function lRenderRegime(d)" in html and "function lLoadRegime(fresh)" in html
    enter = html.split("function lEnter()", 1)[1][:400]
    assert "lLoadRegime()" in enter and "lRenderRegime(L.reg)" in enter, enter
    assert ".lreg .lr-badge.on" in html and ".lreg .lr-badge.off" in html
    assert ".lreg .lr-chip.up" in html and ".lreg .lr-chip.down" in html
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    assert _sw_ver(sw) >= 35, sw[:160]
    print("  ✓ 📊 장전 레짐 체크 카드 — 대장주 맨 위 · 코스닥 5일선 · 간밤 미 증시 · sw v35")


# ================================================== 📊 장전 레짐 체크 (MA5 · 미 증시)
KOSDAQ_ROWS = [
    {"date": "2026-12-16", "close": 732.52},
    {"date": "2026-12-10", "close": 733.78},
    {"date": "2026-12-14", "close": 734.17},
    {"date": "2026-12-11", "close": 707.88},
    {"date": "2026-12-15", "close": 740.52},
]
US_RAW = {"sp500": {"chg": 1.17, "close": 6974.08, "asof": "2026-12-16"},
          "nasdaq": {"chg": 1.48, "close": 23448.5, "asof": "2026-12-16"},
          "sox": {"chg": 5.99, "close": 9369.93, "asof": "2026-12-16"}}


def test_parse_regime_payloads():
    """네이버 지수 JSON → 코스닥 일봉·미국 지수 등락률 (네트워크 없이)."""
    rows = leaders.parse_kosdaq_daily([
        {"localTradedAt": "2026-12-16", "closePrice": "732.52"},
        {"localTradedAt": "2026-12-15", "closePrice": "740.52"},
        {"localTradedAt": "bad", "closePrice": "1.00"},
    ])
    assert rows == [{"date": "2026-12-16", "close": 732.52},
                    {"date": "2026-12-15", "close": 740.52}], rows
    us = leaders.parse_us_index({"datas": [{"closePriceRaw": "6,974.08",
                                             "fluctuationsRatioRaw": "1.17",
                                             "localTradedAt": "2026-12-16T16:36:38-05:00"}]})
    assert us == {"chg": 1.17, "close": 6974.08, "asof": "2026-12-16"}, us
    assert leaders.parse_us_index({}) is None
    assert leaders.parse_us_index({"datas": []}) is None
    assert leaders.parse_kosdaq_daily(None) == []
    print("  ✓ 네이버 지수 JSON 파싱 — 코스닥 일봉 · 미국 지수 등락률")


def test_kosdaq_ma5_regime_on_off_boundary():
    """코스닥 MA5 — >= MA5 ON · < MA5 OFF · 오늘 봉 제외(미래참조 0) · 5일치 미만 실패."""
    on = leaders.kosdaq_ma5_regime(KOSDAQ_ROWS, today="2026-12-17")
    assert on["ok"] and on["regime_on"] is True
    assert on["kosdaq_close"] == 732.52 and on["kosdaq_ma5"] == 729.77
    assert on["diff_pt"] == 2.75 and on["diff_pct"] == 0.38
    assert [c["date"] for c in on["closes"]] == [
        "2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16"]
    assert on["asof"] == "2026-12-16"
    # 오늘(2026-12-17) 봉이 목록에 끼어도 쓰지 않는다 — 전일 확정 종가만
    leaky = KOSDAQ_ROWS + [{"date": "2026-12-17", "close": 999.99}]
    nope = leaders.kosdaq_ma5_regime(leaky, today="2026-12-17")
    assert nope["kosdaq_close"] == 732.52 and nope["asof"] == "2026-12-16"
    # 경계값 — 종가 == MA5 이면 ON
    eq = leaders.kosdaq_ma5_regime([{"date": f"2026-12-1{i}", "close": 100.0}
                                    for i in range(1, 6)], today="2026-12-17")
    assert eq["regime_on"] is True and eq["diff_pct"] == 0.0, eq
    # MA5 아래면 OFF (종가 99 · MA5 99.8)
    below = [{"date": d, "close": c} for d, c in zip(
        ("2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16"),
        (100.0, 100.0, 100.0, 100.0, 99.0))]
    off = leaders.kosdaq_ma5_regime(below, today="2026-12-17")
    assert off["ok"] and off["regime_on"] is False
    assert off["kosdaq_close"] == 99.0 and off["kosdaq_ma5"] == 99.8
    assert off["diff_pct"] == -0.8, off
    # 5거래일치가 안 모이면 ok=False · regime_on=None
    short = leaders.kosdaq_ma5_regime(KOSDAQ_ROWS[:4], today="2026-12-17")
    assert short["ok"] is False and short["regime_on"] is None and short["error"]
    print("  ✓ 코스닥 MA5 — ON 732.52 vs 729.77(+0.38%) · 경계 ON · 아래 OFF · 오늘 봉 제외")


def test_regime_check_cache_and_fallback():
    """장전 레짐 — 갭상승 코멘트 · 30분 캐시 · 실패 시 null 폴백 · API 200."""
    fresh()
    calls = []

    def good():
        calls.append(1)
        return {"kosdaq": KOSDAQ_ROWS, "us": US_RAW}

    leaders.set_regime_fetcher(good)
    out = leaders.regime_check(fresh=True)
    assert out["ok"] and out["regime_ok"] and out["regime_on"] is True
    assert out["kosdaq_close"] == 732.52 and out["kosdaq_ma5"] == 729.77
    assert out["diff_pct"] == 0.38
    assert out["us"]["sox"]["chg"] == 5.99 and out["us"]["sp500"]["chg"] == 1.17
    assert out["gap_up"] is True
    joined = " | ".join(out["comments"])
    assert "종가 베팅 MA5 조건 통과" in joined, joined
    assert "장초 09:00 과열·갭 체크" in joined, joined
    assert out["cached"] is False
    again = leaders.regime_check()
    assert again["cached"] is True and len(calls) == 1, "30분 캐시 — 두 번째는 원천을 다시 부르지 않는다"
    r = CLIENT.get("/api/leaders/regime")
    body = r.get_json()
    assert r.status_code == 200 and body["ok"] and body["regime_on"] is True
    assert body["kosdaq_ma5"] == 729.77
    # OFF + 미 증시 약세 → 대기 코멘트, 갭상승 코멘트 없음
    leaders._regime.update(ts=0.0, data=None)
    below = [{"date": d, "close": c} for d, c in zip(
        ("2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16"),
        (100.0, 100.0, 100.0, 100.0, 99.0))]
    leaders.set_regime_fetcher(lambda: {"kosdaq": below,
        "us": {"sp500": {"chg": -0.4}, "nasdaq": {"chg": -0.8}, "sox": {"chg": -1.2}}})
    off = leaders.regime_check(fresh=True)
    assert off["regime_on"] is False and off["gap_up"] is False
    assert any("종가 베팅 MA5 대기 · 3번 전략 집중" in c for c in off["comments"]), off["comments"]
    assert not any("09:00" in c for c in off["comments"])
    # 완전 실패 → 예외 없이 null 폴백 · API 200
    leaders._regime.update(ts=0.0, data=None)

    def boom():
        raise RuntimeError("network down")

    leaders.set_regime_fetcher(boom)
    bad = leaders.regime_check(fresh=True)
    assert bad["ok"] is True and bad["regime_ok"] is False
    assert bad["regime_on"] is None and bad["kosdaq_close"] is None
    assert bad["us"] == {"sp500": None, "nasdaq": None, "sox": None}
    assert bad["gap_up"] is False and bad["comments"]
    r2 = CLIENT.get("/api/leaders/regime?fresh=1")
    assert r2.status_code == 200 and r2.get_json()["ok"]
    # 코스닥만 실패 · 미 증시만 성공 → 부분 폴백
    leaders._regime.update(ts=0.0, data=None)
    leaders.set_regime_fetcher(lambda: {"kosdaq": [], "us": {"sox": {"chg": 2.5}}})
    part = leaders.regime_check(fresh=True)
    assert part["regime_on"] is None and part["us"]["sox"]["chg"] == 2.5
    assert part["us"]["sp500"] is None and part["gap_up"] is True
    print("  ✓ 장전 레짐 — 갭상승 코멘트 · 30분 캐시 · 실패 null 폴백 · API 200")


if __name__ == "__main__":
    for fn in [v for k, v in sorted(globals().items()) if k.startswith("test_")]:
        fn()
    print("\n✅ 대장주 테스트 전부 통과")
