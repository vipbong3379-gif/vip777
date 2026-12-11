"""짝선 레이더 — 일봉 배열(5·20·60일선) · 🎯 오늘의 추천 필터 단위 테스트.

사용자 요구(2026-12-10): "일봉 역배열(5일선 < 20일선 < 60일선) 바닥권에서 →
오늘 15↔10 또는 2쌍+ 당일 첫 돌파 + 당일 등락 +5~15% 종목"을 한 번에 걸러내는
원터치 추천 필터.

검증 항목
 a) daily_align: 5<20<60 = rev · 5>20>60 = fwd · 그 밖 = mix · 60봉 미만 = None
 b) 60봉 미만이어도 ma5·ma20 은 계산되고 판정만 비운다 (옛 결과와 같은 빈 값)
 c) recommend_ok: 역배열 + (15↔10 또는 2쌍+) + +5~15% + 당일 첫 돌파
    — 정배열·혼조·배열 없음, 1쌍(15↔10 아님), +5% 미만/+15% 초과, 첫 돌파 아님은 전부 제외
 d) 실시간 스캔 행(_row_from_result): chg·daily_align·rec 를 함께 만들고 /api/load 가
    종목 배열 [.., hits, daily_align, rec, chg] 로 내보낸다
 e) 옛 저장 결과(daily_align 없음)도 깨지지 않는다 — 빈 값으로 나오고 rec=0
 f) 백테스트 결과(stocks[])에도 daily_align·rec 이 실린다 (옛 JSON 은 없어도 그대로)

실행:  python3 tests/test_recommend.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
sys.path.insert(0, HERE)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-rec-"))

import engine  # noqa: E402
import backtest  # noqa: E402
os.environ.setdefault("RADAR_AUTH", "off")   # 🔐 입장 잠금은 테스트에서 끔(test_auth.py 만 켬)

import server  # noqa: E402

KST = engine.KST


def days(closes):
    """closes(오래된 봉 → 최근 봉 순)로 일봉 목록을 만든다."""
    out = []
    base = dt.date(2026, 12, 10)
    n = len(closes)
    for i, c in enumerate(closes):
        t = int(dt.datetime.combine(base - dt.timedelta(days=n - 1 - i), dt.time(9),
                                    tzinfo=KST).timestamp())
        out.append({"t": t, "o": c, "h": c, "l": c, "c": float(c), "v": 1000.0})
    return out


def test_daily_align_states():
    # 역배열: 최근(5일)이 가장 낮고 60일선이 가장 높다
    rev = engine.daily_align(days([120] * 70 + [100] * 5 + [90] * 5))
    assert rev["daily_align"] == "rev", rev
    assert rev["ma5"] == 90.0 and rev["ma60"] is not None
    assert rev["ma5"] < rev["ma20"] < rev["ma60"], rev
    # 정배열: 최근이 가장 높다
    fwd = engine.daily_align(days([90] * 70 + [100] * 5 + [120] * 5))
    assert fwd["daily_align"] == "fwd", fwd
    assert fwd["ma5"] > fwd["ma20"] > fwd["ma60"], fwd
    # 혼조: 5일선은 20일선 위지만 20일선이 60일선 아래
    mix = engine.daily_align(days([120] * 55 + [80] * 20 + [110] * 5))
    assert mix["daily_align"] == "mix", mix
    print("  ✓ (a) 5<20<60 역배열 · 5>20>60 정배열 · 그 밖 혼조")


def test_daily_align_short_history():
    short = engine.daily_align(days([100] * 20 + [90] * 10))
    assert short["daily_align"] is None, short           # 60봉 미만 → 판정 없음
    assert short["ma5"] is not None and short["ma20"] is not None
    assert short["ma60"] is None and short["align_bars"] == 30
    assert engine.daily_align([])["daily_align"] is None
    assert engine.daily_align(None)["daily_align"] is None
    print("  ✓ (b) 60봉 미만·빈 일봉은 판정 비움(null) — 옛 결과와 같은 빈 값")


def test_recommend_matrix():
    ok = engine.recommend_ok
    # 역배열 + 15↔10 1쌍 + +7% + 당일 첫 돌파 → 추천
    assert ok("rev", ["15_10"], 1, 7.0, True) is True
    # 15↔10 이 없어도 2쌍 이상이면 추천
    assert ok("rev", ["120_60", "10_5"], 2, 7.0, True) is True
    # 1쌍이고 15↔10 도 아니면 제외
    assert ok("rev", ["120_60"], 1, 7.0, True) is False
    # 정배열·혼조·배열 없음 → 제외
    assert ok("fwd", ["15_10"], 1, 7.0, True) is False
    assert ok("mix", ["15_10"], 1, 7.0, True) is False
    assert ok(None, ["15_10"], 1, 7.0, True) is False
    # 등락 구간 경계: +5.0 · +15.0 은 포함, 4.99 · 15.01 은 제외
    assert ok("rev", ["15_10"], 1, 5.0, True) is True
    assert ok("rev", ["15_10"], 1, 15.0, True) is True
    assert ok("rev", ["15_10"], 1, 4.99, True) is False
    assert ok("rev", ["15_10"], 1, 15.01, True) is False
    assert ok("rev", ["15_10"], 1, None, True) is False
    # 당일 첫 돌파가 아니면(포착 아님) 제외
    assert ok("rev", ["15_10"], 1, 7.0, False) is False
    print("  ✓ (c) 역배열 · 15↔10/2쌍+ · +5~15% · 당일 첫 돌파 조합")


def _fake_res(price=11000, prev=10000, align="rev", tfs=("15_10",), hits=1):
    """scan 결과를 흉내 낸 dict — _row_from_result 가 쓰는 키만."""
    res = {"price": price, "prev_close": prev, "source": "kiwoom",
           "daily_align": align, "ma5": 9000, "ma20": 9500, "ma60": 9900,
           "errors": []}
    for lab in tfs:
        key = [k for k, l, *_ in engine.TF_SPECS if l == lab][0]
        res[key] = {"tf": lab, "hits": [{"tf": lab, "n": 15, "n2": 10, "gap": 1.5,
                                         "room": 0.8, "new_break": True,
                                         "today_break": True}][:hits]}
    return res


def test_row_from_result_and_api_payload():
    row = server._row_from_result(_fake_res(), "테스트", "KOSPI", "000001")
    assert row["daily_align"] == "rev" and row["rec"] == 1, row
    assert row["chg"] == 10.0, row                       # 11,000 / 10,000 → +10%
    # 정배열이면 같은 값이라도 추천 아님
    row2 = server._row_from_result(_fake_res(align="fwd"), "테스트2", "KOSPI", "000002")
    assert row2["rec"] == 0
    # +4%면 추천 아님
    row3 = server._row_from_result(_fake_res(price=10400), "테스트3", "KOSPI", "000003")
    assert row3["rec"] == 0 and round(row3["chg"], 2) == 4.0

    c = server.app.test_client()
    run = "20261210120000-999"
    with server._db_lock, server._conn() as conn:
        conn.execute("INSERT OR REPLACE INTO runs(run,started_at,total,scanned,finished,mode) "
                     "VALUES(?,?,?,?,1,'up3')", (run, server._now_iso(), 2, 2))
        server._store_row(conn, run, row)
        # 옛 스캔 행: daily_align·rec·chg 가 NULL (새 스캔 전에 저장된 기록)
        old = dict(row, code="000009", daily_align=None, rec=None, chg=None)
        server._store_row(conn, run, old)
    body = c.get("/api/load?mode=up3").get_json()
    got = {h[0]: h for h in body["scan"]["hits"]}
    assert len(got) == 2, got
    new = got["000001"]
    assert new[9] == "rev" and new[10] == 1 and new[11] == 10.0, new
    old_row = got["000009"]
    assert old_row[9] is None and old_row[10] is None and old_row[11] is None, old_row
    print("  ✓ (d)(e) 스캔 행에 daily_align·rec·chg · 옛 기록은 빈 값으로 안전")


def test_backtest_payload_fields():
    """_payload 가 stocks[] 에 daily_align·rec 을 싣는다 (judge_stock 결과 그대로)."""
    rows = [{
        "code": "000001", "name": "역배열", "market": "KOSPI", "entry": 10000.0,
        "chg": 9.0, "daily_align": "rev", "ma5": 9000, "ma20": 9500, "ma60": 9900,
        "rec": 1, "return_pct": 3.0, "max_return_pct": 5.0, "max_drawdown_pct": -1.0,
        "current_price": 10300.0,
        "tfs_map": {"15_10": {"ok": True, "hit": True, "pairs": ["15:10"],
                              "today": True, "bars": [50, 50], "pairs_ok": 14,
                              "pairs_all": 14}},
    }]
    p = backtest._payload("2026-12-10", "up3", {"mode": "up3", "selected": 1}, rows, 0)
    st = p["stocks"][0]
    assert st["daily_align"] == "rev" and st["rec"] == 1, st
    assert st["tfs"] == ["15_10"] and st["pairs"] == {"15_10": ["15:10"]}
    # 옛 JSON(필드 없음)을 그대로 실어도 KeyError 없이 None 으로 나간다
    old = dict(rows[0])
    for k in ("daily_align", "rec", "ma5", "ma20", "ma60"):
        old.pop(k, None)
    p2 = backtest._payload("2026-12-09", "up3", {"mode": "up3", "selected": 1}, [old], 0)
    assert p2["stocks"][0]["daily_align"] is None and p2["stocks"][0]["rec"] is None
    # JSON 직렬화도 그대로
    json.dumps(p, ensure_ascii=False)
    print("  ✓ (f) 백테스트 stocks[] 에 daily_align·rec · 옛 필드 없음도 안전")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"일봉 배열·오늘의 추천 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
