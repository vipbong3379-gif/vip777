"""🛡️ 51종 과열 차단(5분봉 점수 ≤ 상한, 기본 22점) — 2026-12-16 단위 테스트.

김규봉님 결정(2026-12-16 새벽): 오늘 밤 가장 수확이 큰 필터부터 실전 앱에 얹는다.
4개월(240종목 · 83거래일 · 250만원) 검증에서 **51종 점수 ≤ 22점**만 남기면
계좌 `+12.60% → +15.46%`, MDD `-366,702 → -209,749원`(43% 감소)이었다.

검증 항목
 a) `ind51` — 51종 정의·불리언·길이·점수 범위·봉 부족(None) · 상승/하락 구분 · NaN(0거래량) 방어
 b) `ind51.score_for` — 같은 마감봉이면 캐시(계산 1회), 봉 시각이 바뀌면 다시 계산
 c) 설정 — 기본 `score51_on=True` · `score51_max=22` · 상한 0~51 클램프 · 저장/복원
 d) `trader.score51_gate` — 점수 > 상한 → 막음 · ≤ 상한 → 통과 · OFF → 통과 · 봉 없음 → 통과(fail-open)
 e) 매수 흐름(가상) — 상한 초과면 **사지 않고** `score51_hot` 미매수 기록 · 통과하면 점수가 장부·로그에 남는다
    · 한 번 막힌 종목은 **당일 포기**(`entered` 등록) — 점수가 식은 다음 분봉에도 다시 사지 않는다(2026-12-16.2)
 f) 복기 장부 — `entry.score51`·`filters.score51`·달력 미매수 배지(🛡️ 51종 과열) · 상세 카드 문구
 g) 화면 — 🛡️ 안전 설정 스위치·상한 입력·칩·저장 배선·보유/기록 배지 · sw v32+ · APP_VERSION 2026-12-16.2
 h) install.sh `FILES` 에 `ind51.py` 포함(서버 설치 때 빠지면 자동매매가 import 오류로 멈춘다)

실행:  python3 tests/test_ind51.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import os
import re
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
sys.path.insert(0, HERE)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-s51-"))
os.environ["KIWOOM_API_GAP"] = "0.05"
os.environ.setdefault("RADAR_AUTH", "off")

import engine  # noqa: E402
import ind51  # noqa: E402
import trade_journal as journal  # noqa: E402
import trader  # noqa: E402

import test_trader as ttr  # noqa: E402

KST = engine.KST
BASE = int(dt.datetime(2026, 12, 1, 9, 0, tzinfo=KST).timestamp())


def _sw_ver(text):
    m = re.search(r"radar-shell-v(\d+)", str(text or ""))
    return int(m.group(1)) if m else 0


def _app_ver(text):
    m = re.search(r'APP_VERSION\s*=\s*"(\d{4}-\d{2}-\d{2})\.(\d+)"', str(text or ""))
    return (m.group(1), int(m.group(2))) if m else ("", 0)


def bars5(n=220, drift=10.0, start=10000.0, vol=1000.0, volramp=1.0):
    """5분봉 n개 — drift>0 상승(점수 높음) · drift<0 하락(점수 낮음)."""
    out = []
    for i in range(n):
        p = start + i * drift
        out.append({"t": BASE + i * 300, "o": p, "h": p + abs(drift) * 0.6,
                    "l": p - abs(drift) * 0.6, "c": p, "v": vol * (1 + volramp * i)})
    return out


def score_of(bars):
    return ind51.from_bars(bars)[0]


# ------------------------------------------------------------------- a)
def test_module_shape_and_scores():
    """51종 정의·불리언·길이·점수 범위 · 봉 부족 None · 상승/하락 구분 · NaN 방어."""
    assert len(ind51.KEYS) == 51 and len(ind51.DEFS) == 51, len(ind51.KEYS)
    assert len(set(ind51.KEYS)) == 51, "키 중복 없음"
    for k, name, why in ind51.DEFS:
        assert k and name and why, (k, name, why)
    b = bars5(120, drift=5.0)
    bits = ind51.compute([x["o"] for x in b], [x["h"] for x in b], [x["l"] for x in b],
                         [x["c"] for x in b], [x["v"] for x in b], [x["t"] for x in b])
    assert set(bits) == set(ind51.KEYS)
    for k in ind51.KEYS:
        col = bits[k]
        assert len(col) == len(b), (k, len(col))
        assert all(isinstance(v, bool) for v in col), k
    sc = score_of(b)
    assert isinstance(sc, int) and 0 <= sc <= 51, sc
    # 봉이 모자라면 판정하지 않는다(게이트가 '모름'으로 통과시킨다)
    assert score_of(bars5(50)) is None
    assert ind51.from_bars([])[0] is None
    # 상승 봉은 점수가 높고 하락 봉은 낮다 — 51종은 '매수 우위'를 세는 지표다
    up, down = score_of(bars5(220, drift=10.0)), score_of(bars5(220, drift=-10.0))
    assert up > down + 10, (up, down)
    # 거래량 0(정지·결측) 이 섞여도 예외 없이 점수가 나온다
    flat = [dict(x, v=0.0) for x in bars5(120, drift=0.0)]
    assert 0 <= score_of(flat) <= 51
    print(f"  ✓ (a) ind51 — 51키·bool·길이·상승 {up}점 > 하락 {down}점 · 봉 부족 None · 0거래량 방어")


# ------------------------------------------------------------------- b)
def test_score_for_cache():
    """같은 마감봉이면 캐시(계산 1회) · 봉 시각이 바뀌면 다시 계산."""
    ind51.clear_cache()
    b = bars5(150, drift=3.0)
    a1 = ind51.score_for("000777", b)
    a2 = ind51.score_for("000777", b)
    assert a1["cached"] is False and a2["cached"] is True, (a1, a2)
    assert a1["score"] == a2["score"] and a1["bar_ts"] == a2["bar_ts"]
    nb = b + [{"t": b[-1]["t"] + 300, "o": 1, "h": 1, "l": 1, "c": 1, "v": 1}]
    a3 = ind51.score_for("000777", nb)
    assert a3["cached"] is False and a3["bar_ts"] == nb[-1]["t"], a3
    ind51.clear_cache()
    print("  ✓ (b) score_for — 같은 봉은 캐시 · 새 봉이면 재계산")


# ------------------------------------------------------------------- c)
def test_settings_defaults_and_clamp():
    """기본 ON·22점 · 0~51 클램프 · 저장·복원 · BOOL_KEYS 포함."""
    ttr.fresh()
    s = trader.settings()
    assert s["score51_on"] is True, s
    assert s["score51_max"] == 22, s
    assert trader.DEFAULTS["score51_on"] is True and trader.DEFAULTS["score51_max"] == 22
    assert "score51_on" in trader.BOOL_KEYS
    # 문자열·범위 밖 값
    s = trader.update_settings({"score51_on": "off", "score51_max": "15"})
    assert s["score51_on"] is False and s["score51_max"] == 15, s
    assert trader.update_settings({"score51_max": 99})["score51_max"] == 51
    assert trader.update_settings({"score51_max": -7})["score51_max"] == 0
    assert trader.update_settings({"score51_max": ""})["score51_max"] == 22, "빈값 → 기본 22"
    trader.reload()
    assert trader.settings()["score51_max"] == 22, "저장·복원"
    trader.update_settings({"score51_on": True, "score51_max": 22})
    assert trader.score51_on() is True and trader.score51_max() == 22
    print("  ✓ (c) 설정 — 기본 ON·22점 · 0~51 클램프 · 저장/복원")


# ------------------------------------------------------------------- d)
def test_gate_boundaries():
    """점수 > 상한 → 막음 · ≤ 상한 → 통과 · OFF → 통과 · 봉 없음 → 통과(fail-open)."""
    ttr.fresh()
    b = bars5(220, drift=10.0)
    sc = score_of(b)
    assert sc is not None and sc > 5, sc
    # 상한 = 점수 → 통과(경계 포함)
    trader.update_settings({"score51_on": True, "score51_max": sc})
    g = trader.score51_gate("000111", bars=b)
    assert g["score"] == sc and g["pass"] is True and g["src"] == "bars", g
    # 상한 = 점수-1 → 막음
    trader.update_settings({"score51_max": sc - 1})
    g = trader.score51_gate("000111", bars=b)
    assert g["score"] == sc and g["pass"] is False, g
    assert "000111" and g["max"] == sc - 1
    # 스위치 OFF — 점수도 보지 않는다
    trader.update_settings({"score51_on": False})
    g = trader.score51_gate("000111", bars=b)
    assert g["pass"] is True and g["score"] is None and g["src"] == "off", g
    # 봉이 없으면 막지 않는다(데이터 공백으로 매매가 멈추면 안 된다)
    trader.update_settings({"score51_on": True, "score51_max": 22})
    g = trader.score51_gate("000111", bars=[])
    assert g["pass"] is True and g["score"] is None and g["src"] in ("no_bars", "none"), g
    assert trader.bars5_for_score("000111") == [], "네트워크 없이 캐시만 본다"
    print("  ✓ (d) 게이트 — 경계 포함 통과 · 초과 차단 · OFF·봉없음 통과")


# ------------------------------------------------------------------- e)
def test_buy_blocked_and_recorded():
    """상한 초과면 사지 않고 🛡️ 51종 과열 미매수로 남는다 · 통과하면 점수가 장부에 남는다."""
    hot = bars5(220, drift=10.0)
    hot_score = score_of(hot)
    orig = trader.bars5_for_score
    ttr.fresh(order_krw_5_3=400000, max_positions=5, paper_cash=2500000,
              score51_on=True, score51_max=hot_score - 1)
    trader._state()["paper_cash"] = 2500000.0
    trader._save()
    ttr.hooks(res=ttr.ultra_res(price=10000), price=10000)
    ttr.on()
    trader.bars5_for_score = lambda code, s=None: hot          # 5분봉은 훅으로(네트워크 0)
    try:
        acts = trader._buy_pass(ttr.at(9, 30))
    finally:
        trader.bars5_for_score = orig
    assert acts == [], acts
    snap = trader.snapshot()
    assert snap["positions"] == [], snap["positions"]
    log = [e for e in snap["log"] if e.get("side") == "skip"]
    assert log and "51종" in str(log[0].get("why")), log[:2]
    md = journal.missed_of_day(ttr.TODAY.strftime("%Y-%m-%d"), mode="sim")
    assert md and md[0]["reason"] == "score51_hot", md
    assert "🛡️" in str(md[0]["label"]) and md[0]["detail"], md[0]
    feed = snap.get("scan_feed") or []
    assert any("51종" in str(f.get("reason") or "") for f in feed), feed[:3]

    # 통과 — 점수가 장부·매수 로그에 남는다
    cool = bars5(220, drift=-10.0)
    cool_score = score_of(cool)
    ttr.fresh(order_krw_5_3=400000, max_positions=5, paper_cash=2500000,
              score51_on=True, score51_max=22)
    trader._state()["paper_cash"] = 2500000.0
    trader._save()
    ttr.hooks(res=ttr.ultra_res(price=10000), price=10000)
    ttr.on()
    trader.bars5_for_score = lambda code, s=None: cool
    try:
        acts = trader._buy_pass(ttr.at(9, 30))
    finally:
        trader.bars5_for_score = orig
    assert len(acts) == 1, acts
    p = trader.snapshot()["positions"][0]
    assert p["score51"] == cool_score and p["score51_max"] == 22, p
    bl = [e for e in trader.snapshot()["log"] if e.get("side") == "buy"][0]
    assert bl["score51"] == cool_score, bl
    print(f"  ✓ (e) 상한 초과({hot_score}점) 미매수 기록 · 통과({cool_score}점) 장부·로그에 점수")


def test_blocked_stock_skipped_for_day():
    """한 번 `score51_hot` 으로 막힌 종목은 **같은 날** 다시 사지 않는다(당일 포기 = `entered`).

    `work/po_sim/m4_s51.py --mode skip` 과 같은 동작 — 첫 후보 분이 막히면 그날 그 종목은 끝.
    4개월 검증에서 점수가 식으면 다시 사는 쪽(retry) +22.33% · MDD -387,569원,
    당일 포기(skip) +26.42% · MDD -231,997원이었다.
    """
    hot = bars5(220, drift=10.0)
    hot_score = score_of(hot)
    cool = bars5(220, drift=-10.0)
    assert score_of(cool) <= 22 < hot_score, (score_of(cool), hot_score)
    orig = trader.bars5_for_score
    ttr.fresh(order_krw_5_3=400000, max_positions=5, paper_cash=2500000,
              score51_on=True, score51_max=22)
    trader._state()["paper_cash"] = 2500000.0
    trader._save()
    calls = []
    ttr.hooks(cands=[ttr.cand("000888", "과열종목")], res=ttr.ultra_res(price=10000),
              price=10000, scan_calls=calls)
    ttr.on()
    trader.bars5_for_score = lambda code, s=None: hot
    try:
        assert trader._buy_pass(ttr.at(9, 30)) == [], "과열이면 사지 않는다"
    finally:
        trader.bars5_for_score = orig
    assert calls == ["000888"], calls
    st = trader._state()
    assert "000888" in (st.get("entered") or []), "막힌 종목이 당일 진입목록(entered)에 남는다"
    day = ttr.TODAY.strftime("%Y-%m-%d")
    md = journal.missed_of_day(day, mode="sim")
    assert any(m["reason"] == "score51_hot" for m in md), md

    # 5분 뒤 점수가 식어도 같은 날은 다시 안 산다 — 후보 단계에서 아예 빠진다
    calls.clear()
    trader.bars5_for_score = lambda code, s=None: cool
    try:
        assert trader._buy_pass(ttr.at(9, 35)) == [], "당일 포기 종목은 재매수 없음"
    finally:
        trader.bars5_for_score = orig
    assert calls == [], "당일 포기 종목은 판정조차 하지 않는다"
    assert trader.snapshot()["positions"] == []
    # 다른 경로(실시간 WS 판정 등)가 직접 _enter 를 불러도 already_entered 로 막힌다
    miss = {}
    assert trader._enter(ttr.at(9, 40), ttr.cand("000888"), 10000, 1, {}, miss=miss) is None
    assert miss.get("reason") == "already_entered", miss
    # 날이 바뀌면 풀린다 — 차단은 당일 하루만
    trader._roll_day(ttr.at(9, 0, day=ttr.TODAY + dt.timedelta(days=1)))
    assert "000888" not in (trader._state().get("entered") or []), "다음 날엔 다시 살 수 있다"
    print(f"  ✓ (e-1) 과열 {hot_score}점 차단 = 당일 포기 — 5분 뒤 점수가 식어도 재매수 없음 · 다음 날 해제")


def test_switch_off_buys():
    """스위치 OFF 면 점수와 상관없이 산다(기존 동작 유지)."""
    hot = bars5(220, drift=10.0)
    orig = trader.bars5_for_score
    ttr.fresh(order_krw_5_3=400000, max_positions=5, paper_cash=2500000,
              score51_on=False, score51_max=5)
    trader._state()["paper_cash"] = 2500000.0
    trader._save()
    ttr.hooks(res=ttr.ultra_res(price=10000), price=10000)
    ttr.on()
    trader.bars5_for_score = lambda code, s=None: hot
    try:
        acts = trader._buy_pass(ttr.at(9, 30))
    finally:
        trader.bars5_for_score = orig
    assert len(acts) == 1, acts
    p = trader.snapshot()["positions"][0]
    assert p["score51"] is None, "OFF 면 점수를 계산·기록하지 않는다"
    print("  ✓ (e-2) 스위치 OFF — 점수와 무관하게 매수 · 점수 미기록")


# ------------------------------------------------------------------- f)
def test_journal_records_score():
    """복기 장부 — entry.score51·filters.score51 · 상세 카드 문구."""
    ttr.fresh(order_krw_5_3=400000, max_positions=5, paper_cash=2500000,
              score51_on=True, score51_max=22)
    # 앞 테스트가 server import 로 고정해 둔 복기 경로를 이 테스트의 DATA_DIR 로 되돌린다(테스트 간 오염 방지)
    journal.set_data_dir(os.environ["DATA_DIR"])
    trader._state()["paper_cash"] = 2500000.0
    trader._save()
    cool = bars5(220, drift=-10.0)
    cool_score = score_of(cool)
    orig = trader.bars5_for_score
    ttr.hooks(res=ttr.ultra_res(price=10000), price=10000)
    ttr.on()
    trader.bars5_for_score = lambda code, s=None: cool
    try:
        assert trader._buy_pass(ttr.at(9, 30))
    finally:
        trader.bars5_for_score = orig
    day = ttr.TODAY.strftime("%Y-%m-%d")
    dd = journal.day_detail(day, mode="sim")
    assert dd.get("ok"), dd
    e = dd["trades"][0]["entry"]
    assert e["score51"] == cool_score and e["score51_max"] == 22, e
    f = e["filters"]["score51"]
    assert f["on"] is True and f["pass"] is True and f["score"] == cool_score, f
    # 미매수 사유 라벨·문구
    assert "51종" in journal.miss_label("score51_hot")
    assert "과열" in journal.miss_text("score51_hot")
    print(f"  ✓ (f) 복기 — entry.score51 {cool_score}점 · filters.score51 · 미매수 사유 문구")


# ------------------------------------------------------------------- g)
def test_ui_and_versions():
    """화면 스위치·상한·칩·배선·배지 · sw v31+ · APP_VERSION 2026-12-16.1 · 설치 파일 목록."""
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        html = f.read()
    safe = html[html.index('id="tsafebody"'):html.index('id="stratcard"')]
    assert 'id="tS51"' in safe, "🛡️ 안전 설정 안쪽에 스위치"
    seg = safe[safe.index('id="tS51"'):safe.index('id="tS51"') + 500]
    assert "checked" in seg, "기본 ON"
    assert "51종 과열 차단" in safe and "22" in safe
    assert 'id="tS51max"' in safe and 'data-s51="15"' in safe and 'data-s51="22"' in safe
    assert '$("tS51").checked = s.score51_on !== false;' in html
    assert "score51_on: !!$(\"tS51\").checked" in html
    assert 'score51_max: Number($("tS51max").value || 0)' in html
    assert "function tS51Chips()" in html
    assert "function s51Badge(p)" in html and "s555Badge(p) + s51Badge(p)" in html
    assert "function logS51(e)" in html and "logS555(e) + logS51(e)" in html
    assert "· 🛡️ 51종 OFF" in html, "요약에 OFF 표시"
    assert "e.score51 !== null" in html, "복기 상세 카드에 51종 점수 줄"
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    assert _sw_ver(sw) >= 32, sw[:160]
    with open(os.path.join(ROOT, "monitor.py"), encoding="utf-8") as f:
        mon = f.read()
    assert _app_ver(mon) >= ("2026-12-16", 2), _app_ver(mon)
    # 🔒 내 전략 규칙(비번 잠금)에도 새 게이트가 들어간다
    import strategy
    txt = " ".join(i for sec in strategy.payload()["sections"] for i in sec["items"])
    assert "51종 과열 차단" in txt and "22점 이하" in txt
    assert "당일 포기" in txt, "전략 규칙에 당일 포기(skip)까지 적힌다"
    # 서버 설치 목록에 ind51.py 가 반드시 있어야 한다(빠지면 자동매매가 import 오류)
    with open(os.path.join(ROOT, "install.sh"), encoding="utf-8") as f:
        inst = f.read()
    files = re.search(r'FILES="([^"]+)"', inst).group(1).split()
    assert "ind51.py" in files, files
    for need in ("trader.py", "engine.py", "trade_journal.py", "static/index.html"):
        assert need in files, need
    print("  ✓ (g) 화면 스위치·상한·칩·배지 · sw v32 · 2026-12-16.2 · install.sh FILES · 전략 규칙")


# ------------------------------------------------------------------- h)
def test_engine_cache_helpers():
    """engine 5분봉 보관 — 종목별 저장·조회 · 마감봉 필터 · 없는 종목 빈 목록."""
    b = bars5(80, drift=1.0)
    now_ts = int(b[-1]["t"]) + 100       # 마지막 봉은 아직 진행 중(반쪽)
    engine._stash_bars5("000222", b, completed_only=True, now_ts=now_ts)
    got = engine.bars5_cached("000222")
    assert got and len(got) == 79, len(got)
    assert int(got[-1]["t"]) == int(b[-2]["t"]), "마감된 봉까지만 보관"
    assert engine.bars5_cached("999999") == []
    # 야후 심볼("000222.KS")로 넣어도 코드로 찾힌다
    engine._stash_bars5("000333.KS", bars5(70, drift=1.0))   # 야후 심볼 그대로 넣기
    assert len(engine.bars5_cached("000333")) == 70
    print("  ✓ (h) engine 보관 — 마감봉만 · 코드로 조회 · 심볼 별칭")


def test_ws_feed_bars5_path():
    """실시간 감시 경로 — WebSocket book 의 5분봉으로 점수를 낸다(네트워크 0)."""
    import ws_feed
    ttr.fresh(score51_on=True, score51_max=22)
    import datetime as _dt
    base = int(_dt.datetime(2026, 12, 1, 9, 0, tzinfo=KST).timestamp())
    rows = []
    for i in range(120):
        p = 10000 - 10 * i
        rows.append({"t": base + i * 300, "o": p, "h": p + 6, "l": p - 6, "c": p,
                     "v": 1000 * (1 + i)})
    f = ws_feed.Feed()
    f.seed("000444", "5", rows)
    got = f.bars5("000444")
    assert len(got) == 120, len(got)
    assert f.bars5("000999") == [], "없는 종목은 빈 목록"
    orig = trader._ws_feed_obj
    trader._ws_feed_obj = f
    ind51.clear_cache()
    try:
        bars = trader.bars5_for_score("000444")
        assert len(bars) == 120, len(bars)
        g = trader.score51_gate("000444")
    finally:
        trader._ws_feed_obj = orig
        ind51.clear_cache()
    assert g["score"] is not None and g["src"] == "bars", g
    assert g["score"] == ind51.from_bars(rows)[0], (g, ind51.from_bars(rows)[0])
    print(f"  ✓ (i) WS book 5분봉 → 점수 {g['score']}점 · 네트워크 0")


def test_alpha3_priority_score():
    """알파 3점 우선순위: 상한 게이트 원점수(score)는 불변, 우선순위(priority_score)만 핵심 4개 +2 가산."""
    assert ind51.alpha3_priority_score(None, {}) is None
    assert ind51.alpha3_priority_score(18, {}) == 18
    assert ind51.alpha3_priority_score(18, {"chaikin_osc": True, "smi": True, "rsi": True}) == 22
    assert ind51.alpha3_priority_score(20, {k: True for k in ind51.ALPHA3_KEYS}) == 28
    print("  ✓ (j) 알파 3점 우선순위 보정 검증 통과")


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
    print("🎉 51종 과열 차단 테스트 통과")
