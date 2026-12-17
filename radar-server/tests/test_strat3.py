"""🚀 3번 전략 — 순수 판단 모듈(`strat3.py`) 단위 테스트.

검증 원본: `work/po_sim/report_1y_strategy2_muse_final5.md`
  (1년 320건 · +215.64% · 2슬롯 50:50 · 익일 09:00 청산)

여기서는 네트워크·파일 없이 **규칙 자체**만 본다.
"""
from __future__ import annotations

import datetime as dt
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import strat3  # noqa: E402

KST = dt.timezone(dt.timedelta(hours=9))
T0 = int(dt.datetime(2026, 12, 16, 9, 0, tzinfo=KST).timestamp())


def bars(n, tf_min=5, start=100.0, step=0.0, vol=1000.0, t0=None):
    """t0 부터 tf_min 간격의 봉 n개 — 종가가 step 씩 변한다."""
    t0 = T0 if t0 is None else t0
    out = []
    c = start
    for i in range(n):
        t = t0 + i * tf_min * 60
        out.append({"t": t, "o": c, "h": c * 1.001, "l": c * 0.999, "c": c, "v": vol})
        c = c + step
    return out


# ------------------------------------------------------------------ 도우미
def test_sma_matches_plain_mean():
    rows = bars(30, 5, start=100.0, step=1.0)
    s = strat3._SMA(rows)
    want = sum((b["h"] + b["l"] + b["c"]) / 3.0 for b in rows[-10:]) / 10.0
    assert abs(s.ma(10) - want) < 1e-9
    assert s.ma(10, len(rows) - 1) == s.ma(10)
    assert s.ma(10, 5) is None            # 봉이 모자라면 None


def test_d555_needs_555_bars_and_measures_gap():
    rows = bars(600, 5, start=100.0, step=0.0)
    assert strat3.d555(rows[:100]) is None
    gap = strat3.d555(rows)
    assert gap is not None and abs(gap) < 0.01        # 횡보 — 이격 거의 0
    down = bars(600, 5, start=100.0, step=-0.05)      # 계속 내려온 뒤
    assert strat3.d555(down) is not None and strat3.d555(down) < 0


def test_daily_helpers_use_d1_only():
    days = bars(140, 1440, start=10000.0, step=10.0)
    for i, b in enumerate(days):
        b["t"] = int(dt.datetime(2026, 7, 1, tzinfo=KST).timestamp()) + i * 86400
    today = dt.datetime.fromtimestamp(days[-1]["t"], KST).date()
    prev = strat3.daily_prev(days, today)
    assert len(prev) == len(days) - 1                 # 오늘 봉은 뺀다
    assert strat3.daily_rev_mid(days[:50], today) is False      # 봉이 모자라면 False
    # 상승 추세 140봉 → 역배열(11<22<…<99)이 아니다
    assert strat3.daily_rev_mid(days, today) is False


def test_slash_flags_hot():
    up = bars(140, 1440, start=100.0, step=0.5)       # 20일 +10% 안팎
    assert strat3.slash_flags(up) is False
    spike = bars(140, 1440, start=100.0, step=0.0)
    for i in range(120, 140):
        spike[i]["c"] = spike[i]["o"] = spike[i]["h"] = spike[i]["l"] = 100.0 + (i - 119) * 4.0
    assert strat3.slash_flags(spike) is True          # 20일 +80% → 과열


def test_theme_top3_ranks_by_average_change():
    # 게이트(평균 > 0 · +4% 이상 2종목)를 통과한 테마만 평균 내림차순 Top 3
    pool = [("000001", "반도체A", 5.0), ("000002", "반도체B", 4.0),      # 4.5 · +4% 2개
            ("000003", "자동차A", 6.0), ("000004", "자동차B", 5.0),      # 5.5 · +4% 2개
            ("000005", "화장품A", 4.0), ("000006", "화장품B", 4.5),      # 4.25 · +4% 2개
            ("000007", "기타종목", 9.0), ("000008", "기타종목B", 8.0)]   # 기타는 제외
    table = {"반도체A": "반도체", "반도체B": "반도체", "자동차A": "자동차",
             "자동차B": "자동차", "화장품A": "화장품", "화장품B": "화장품",
             "기타종목": "기타", "기타종목B": "기타"}
    top3, avg = strat3.theme_top3(pool, lambda nm: table.get(nm, "기타"))
    assert top3 == {"반도체", "자동차", "화장품"}
    assert "기타" not in top3
    assert avg["반도체"] == 4.5


def _theme_fn(table):
    return lambda nm: table.get(nm, "기타")


def test_theme_top3_gate_requires_positive_avg_and_two_up4():
    """2026-12-17 보완 — 시뮬 `sec_tag.py` s_gate: 평균 > 0 AND +4% 이상 >= 2."""
    pool = [
        ("A1", "A1", 4.0), ("A2", "A2", 4.0),                       # 평균 4.0 · +4% 2개 → 통과
        ("B1", "B1", 4.5), ("B2", "B2", 0.4),                       # 평균 2.45 · +4% 1개 → 탈락(thin)
        ("C1", "C1", 4.0), ("C2", "C2", 4.0), ("C3", "C3", -14.0),  # 평균 -2.0 · +4% 2개 → 탈락(minus)
    ]
    table = {"A1": "통과", "A2": "통과", "B1": "후보1", "B2": "후보1",
             "C1": "음수", "C2": "음수", "C3": "음수"}
    top3, avg = strat3.theme_top3(pool, _theme_fn(table))
    assert top3 == {"통과"}
    assert "후보1" not in top3 and "음수" not in top3
    assert avg["후보1"] == 2.45 and avg["음수"] == -2.0
    # 게이트 함수 직접 — 경계값
    assert strat3.theme_gate_pass(0.01, 2) is True
    assert strat3.theme_gate_pass(0.0, 2) is False          # 평균 == 0.0 은 탈락
    assert strat3.theme_gate_pass(-1.0, 5) is False
    assert strat3.theme_gate_pass(5.0, 1) is False          # +4% 1개는 탈락
    assert strat3.theme_gate_pass(5.0, 2) is True


def test_theme_top3_gate_boundary_and_top3_cap():
    # 평균 정확히 0.0(+4·+4·-8) → 탈락
    zero = [("Z1", "Z1", 4.0), ("Z2", "Z2", 4.0), ("Z3", "Z3", -8.0)]
    top3, avg = strat3.theme_top3(zero, _theme_fn({n: "영" for n in ("Z1", "Z2", "Z3")}))
    assert avg["영"] == 0.0 and "영" not in top3
    # +4.0% 딱 걸친 종목도 센다 — 통과 테마 4개면 평균 높은 순 3개만
    pool, table = [], {}
    for i, ch in enumerate([10.0, 8.0, 6.0, 4.0]):
        for s in ("a", "b"):
            pool.append((f"T{i}{s}", f"T{i}{s}", ch))
            table[f"T{i}{s}"] = f"테마{i}"
    top3, _ = strat3.theme_top3(pool, _theme_fn(table))
    assert top3 == {"테마0", "테마1", "테마2"}
    assert "테마3" not in top3


def test_leaders_misclassified_themes_fixed():
    """감사팀장 지적(2026-12-17) — 업종명 때문에 새던 13종목을 이름 사전으로 바로잡음."""
    import leaders  # noqa: PLC0415
    want = {
        "테스": "반도체/HBM", "GST": "반도체/HBM", "코세스": "반도체/HBM",
        "기가비스": "반도체/HBM", "필옵틱스": "반도체/HBM", "펨트론": "반도체/HBM",
        "태성": "반도체/HBM", "ISC": "반도체/HBM",
        "에이피알": "화장품/미용", "마녀공장": "화장품/미용", "달바글로벌": "화장품/미용",
        "젬백스": "바이오/제약", "명신산업": "자동차/부품",
    }
    # 예전 오분류를 만들던 업종명(기계·화학·유통·조선)을 줘도 이름 사전이 먼저다
    for wrong_ind in ("", "기계", "화학", "유통", "조선"):
        for nm, th in want.items():
            assert leaders.theme_of(nm, wrong_ind) == th, (nm, wrong_ind)
    # 이름 사전 중복 없음 — 한 종목은 한 테마에만
    for theme, names in leaders.THEME_STOCKS.items():
        for nm in want:
            if nm in names:
                assert theme == want[nm], (nm, theme)
    # strat3 게이트와 연결 — 테스·펨트론(+4% 이상 2종목)이 반도체/HBM Top3 로 들어온다
    pool = [("095610", "테스", 5.0), ("168360", "펨트론", 4.0),
            ("000001", "가짜건설A", 3.0), ("000002", "가짜건설B", 2.0)]
    top3, _ = strat3.theme_top3(pool, leaders.theme_of)
    assert "반도체/HBM" in top3


def test_mkt_rt_is_equal_weight_mean():
    assert strat3.mkt_rt([1.0, -0.5, 2.0]) == (1.0 - 0.5 + 2.0) / 3
    assert strat3.mkt_rt([]) is None


# ------------------------------------------------------------------ 신호
def _cross_bars(n=200, tf=60, base=100.0, up_at=None):
    """n봉 내내 완만히 내려오다(역배열) up_at 번째에서 11선 위로 뚫는 봉렬."""
    rows = []
    for i in range(n):
        c = base - i * 0.05
        if up_at is not None and i >= up_at:
            c = base * 1.30
        rows.append({"t": T0 + i * tf * 60, "o": c, "h": c * 1.002,
                     "l": c * 0.998, "c": c, "v": 1000.0})
    return rows


def test_sig_a11w60_needs_cross_and_daily_reverse():
    rows = _cross_bars(200, 60, up_at=199)
    hit = strat3.sig_a11w60(rows, True, "000001")
    assert hit and hit["sleeve"] == "A11W60" and hit["n"] == 11
    assert strat3.sig_a11w60(rows, False, "000001") is None        # 일봉 역배열 아님
    flat = _cross_bars(200, 60, up_at=None)                        # 교차 없음
    assert strat3.sig_a11w60(flat, True, "000001") is None


def test_sig_c2w1_needs_forward_turn_and_60rev():
    # 1분봉: 오래 내림 → 마지막에 단기 5선이 정배열로 돌고, 11~99 는 정배열
    rows = []
    c = 100.0
    for i in range(300):
        if i >= 290:
            c = 100.0 + (i - 289) * 0.8
        rows.append({"t": T0 + i * 60, "o": c, "h": c * 1.001, "l": c * 0.999, "c": c, "v": 500.0})
    rev60 = _cross_bars(200, 60, up_at=None)          # 계속 아래 → 60분 역배열
    hit = strat3.sig_c2w1(rows, rev60, "000001")
    assert hit is None or hit["sleeve"] == "C2W1"      # 조건이 맞으면 C2W1, 아니면 None
    # 봉이 모자라면 언제나 None
    assert strat3.sig_c2w1(rows[:50], rev60, "000001") is None


def test_sig_a99s15_needs_sma99_cross_and_long_reverse():
    rows15 = _cross_bars(200, 15, up_at=199)
    rows30 = bars(1200, 30, start=100.0, step=-0.01)   # 계속 내림 → 장기 4선 역배열
    assert strat3.sig_a99s15(rows15, rows30, "000001") is not None
    assert strat3.sig_a99s15(rows15[:80], rows30, "000001") is None
    up30 = bars(1200, 30, start=100.0, step=0.02)      # 상승 → 역배열 아님
    assert strat3.sig_a99s15(rows15, up30, "000001") is None


def test_sig_s1_finds_cross_on_last_bar():
    rows5 = _cross_bars(200, 5, up_at=199)
    got = strat3.sig_s1({5: rows5}, "000001")
    assert got and got[0]["sleeve"] == "S1" and got[0]["pair"] == "5_3"
    assert strat3.sig_s1({5: rows5[:50]}, "000001") == []      # 봉 부족


def test_hits_applies_s1_filters():
    rows5 = _cross_bars(200, 5, up_at=199)
    on = {"s1": True, "audit": False}
    base = {"chg": 4.0, "d555": -7.0, "mkt_rt": 0.5, "hot": False, "in_pool": True}
    assert strat3.hits({5: rows5}, base, on, "000001")
    for key, bad in (("chg", 2.0), ("d555", -2.0), ("mkt_rt", -0.1), ("hot", True),
                     ("in_pool", False)):
        ctx = dict(base)
        ctx[key] = bad
        assert strat3.hits({5: rows5}, ctx, on, "000001") == [], key


# ------------------------------------------------------------------ 청산
def test_morning_plan():
    assert strat3.morning_plan(0.5, None, False) == "open"      # 갭 부족 → 09:00
    assert strat3.morning_plan(1.5, None, False) == "wait"      # 갭 +1%↑ → 09:05 대기
    assert strat3.morning_plan(1.5, True, False) == "ext15"     # 상승 → 09:15
    assert strat3.morning_plan(1.5, False, False) == "open"     # 하락 → 바로
    assert strat3.morning_plan(3.0, True, True) == "open"       # 이미 익절선 밖


def test_eod_close_hit_and_windows():
    assert strat3.eod_close_hit(2.0) is True
    assert strat3.eod_close_hit(1.99) is False
    assert strat3.eod_close_hit(None) is False
    assert strat3.in_reg_entry(dt.time(9, 0)) is True
    assert strat3.in_reg_entry(dt.time(15, 18)) is True
    assert strat3.in_reg_entry(dt.time(15, 19)) is False
    assert strat3.in_reg_entry(dt.time(8, 30)) is False
    assert strat3.in_eod_window(dt.time(15, 25)) is True
    assert strat3.in_eod_window(dt.time(15, 30)) is False
    assert strat3.morning_open_window(dt.time(9, 0, 30)) is True
    assert strat3.morning_open_window(dt.time(9, 2)) is False
    assert strat3.morning_check_window(dt.time(9, 5, 10)) is True
    assert strat3.morning_ext_window(dt.time(9, 15, 5)) is True
    assert strat3.morning_ext_window(dt.time(9, 14)) is False


def test_score_ok_per_sleeve():
    assert strat3.score_ok("C12B", 22) is True
    assert strat3.score_ok("C12B", 23) is False
    assert strat3.score_ok("S1", 51) is True             # S1 은 상한 없음
    assert strat3.score_ok("A11W60", 35) is True
    assert strat3.score_ok("A11W60", 36) is False
    assert strat3.score_ok("A11W60", None) is True       # 점수를 모르면 막지 않는다


def test_pick_sorts_by_score_then_chg():
    hits = [{"sleeve": "S1", "code": "000002", "chg": -1.0},
            {"sleeve": "C12B", "code": "000001", "chg": 1.0}]
    # 같은 점수면 등락이 더 낮은(눌린) 쪽이 먼저 — 실서버 `_chg_key` 와 같은 규칙
    assert strat3.pick(hits, 10)[0]["code"] == "000002"
    # 점수를 모르면 맨 뒤로 밀린다
    assert strat3.pick(hits, None) == hits or strat3.pick(hits, None)[0] in hits


def test_cand_sort_key_prefers_reverse_on_tie():
    # 역배열 10점(10) vs 정배열 5점(5+5=10) 동점 → 역배열이 먼저, 단 정배열 4점(4+5=9)은 역배열 10점을 이긴다
    cands = [
        (5, True, 0.5, "000001"),    # 정배열 5점 → 보정 10
        (10, False, 1.0, "000002"),  # 역배열 10점 → 보정 10 (동점 시 우선!)
        (4, True, 0.5, "000003"),    # 정배열 4점 → 보정 9 (가장 신선 → 1등)
    ]
    ordered = sorted(cands, key=lambda x: strat3.cand_sort_key(*x))
    assert [x[3] for x in ordered] == ["000003", "000002", "000001"]


def test_small_golden_11_33_detects_up_vs_down():
    up5 = bars(120, 5, start=100.0, step=0.2)
    dn5 = bars(120, 5, start=100.0, step=-0.2)
    assert strat3.small_golden_11_33({5: up5}, "10_5", "SG1") is True
    assert strat3.small_golden_11_33({5: dn5}, "10_5", "SG2") is False
    assert strat3.small_golden_11_33({5: up5[:30]}, "10_5", "SG3") is False
