"""📅 매매 복기 캘린더 + 🏆 조건 체크 점수판 — 기록·달력·점수판 단위 테스트.

네트워크를 타지 않는다. trader 훅(후보·판정·시세)만 가짜로 바꿔 실제 매수·청산 경로를
그대로 태우고, 그 결과가 `data/trade_journal/YYYY-MM.json` 에 어떻게 남는지 본다.

검증 항목
 1) 매수 체결 직후 **`open` 선기록** — 조건 스냅샷(짝·555구간·배율·금액·시간대·순위·등락·
    섹터/테마·필터·도미노)이 남고, 청산 뒤에도 남아 있다(서버 재시작 유실 없음)
 2) 청산 → `closed` · `exit` 집계(수익률·손익·보유시간 구간·MFE·MAE)
 3) 부분 청산 → `open` 유지 + 이벤트 2건 집계(수량 가중 평균)
 4) 달력 — 그날 매수 건수·익절/손절·일 실현손익, 실전(`live`)·가상(`sim`) 분리
 5) 점수판 — `조건명 | W | L | 순점수 | 승률 | 평균 | N` · `min_n` 필터 · 강점/주의 TOP
 6) 오늘 trader 로그만 있던 매매 **자동 백필**(중복 없이 · 2026-12-15 호환)
 7) 저장은 월별 파일 + 임시파일→`os.replace`(반쪽 JSON 없음)
 8) 화면 — 서브탭 `📅 매매 복기` · 달력·점수판 요소 · sw v23 · APP_VERSION 2026-12-15.3

실행:  python3 tests/test_trade_journal.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-journal-"))
os.environ["KIWOOM_API_GAP"] = "0.05"

import engine  # noqa: E402
import trade_journal as J  # noqa: E402
import trader  # noqa: E402
from test_trader import at, cand, hooks, ultra_res  # noqa: E402

KST = engine.KST
trader.AUTOLOOP = False
TODAY = trader._now().date()


def fresh(**settings):
    d = tempfile.mkdtemp(prefix="radar-journal-")
    os.environ["DATA_DIR"] = d
    J.set_data_dir("")
    J._last_sync = 0.0
    J.set_meta_fn(None)
    trader.reload()
    trader._candidates_fn = None
    trader._price_fn = None
    trader._scan_fn = None
    trader._busy_fn = None
    trader._client_factory = None
    if settings:
        trader.update_settings(settings)
    return d


def meta_fn(mapping):
    """종목정보 훅 — {code: {name, market, sector}} (서버 `_journal_meta` 자리)."""
    J.set_meta_fn(lambda code: mapping.get(str(code)) or {})


def read_month(month=None):
    month = month or TODAY.strftime("%Y-%m")
    p = os.path.join(os.environ["DATA_DIR"], "trade_journal", month + ".json")
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def buy_one(price=10000, rank=3, chg=1.2):
    """⚡ 안전픽 1건 실제 매수 경로(`_buy_pass`)로 산다(가상 모드)."""
    c = cand(code="000001", name="가짜종목", chg=chg)
    c["rank"] = rank
    hooks(cands=[c], res=ultra_res(price=price))
    trader.set_enabled(True)
    acts = trader._buy_pass(at(9, 30))
    assert len(acts) == 1, acts
    return trader.snapshot()["positions"][0]


# ------------------------------------------------------------------ 1) 매수 선기록
def test_entry_snapshot_written_open():
    fresh()
    meta_fn({"000001": {"name": "가짜종목", "market": "KOSPI", "sector": "반도체"}})
    pos = buy_one(rank=3, chg=1.2)
    doc = read_month()
    assert len(doc["trades"]) == 1, doc
    rec = doc["trades"][0]
    assert rec["status"] == "open" and rec["mode"] == "sim", rec
    e = rec["entry"]
    assert e["code"] == "000001" and e["name"] == "가짜종목"
    assert e["market"] == "KOSPI" and e["sector"] == "반도체"
    assert e["theme"] == "반도체/HBM", e["theme"]          # THEME_STOCKS 재사용 확인
    assert e["pair"] in ("5_3", "10_5"), e                  # 짝 = 돌파한 짝(15↔10 동시 포착 시 10↔5 우선)
    assert "5_3" in str(e["tfs"]), e
    assert e["session"] == "open", e["session"]             # 09:30 → 장초반
    assert e["rank_bucket"] == "top50", e["rank_bucket"]     # 3위
    assert e["day_chg_bucket"] == "0~3%", e["day_chg_bucket"]
    assert e["buy_price"] == 10000 and e["qty"] == pos["qty"]
    assert e["budget_krw"] == int(pos["budget"])
    f = e["filters"]
    assert f["day_support"]["on"] is True and f["day_support"]["pass"] is True, f
    assert f["long5_rev"]["on"] is True and f["long5_rev"]["pass"] is True, f
    assert f["team_rev"]["on"] is False, f                  # C12 3·4번은 기본 OFF
    assert e["domino_cnt"] >= 1, e
    # 매수 기록은 재시작해도 남는다(파일 → 다시 읽기)
    J._last_sync = 0.0
    assert J.day_detail(TODAY.strftime("%Y-%m-%d"), mode="sim")["trades"][0]["code"] == "000001"
    print("  ✓ 매수 즉시 `open` 스냅샷 — 짝·시간대·순위·등락·필터·테마까지 저장")


def test_dist555_bucket_and_multiplier_recorded():
    fresh()
    c = cand(code="000002", name="눌린종목")
    c["rank"] = 150
    res = ultra_res(price=10000)
    res["tf_5_3"]["dist555"] = -8.4                 # 깊은 자리 → 1.5배
    hooks(cands=[c], res=res)
    trader.set_enabled(True)
    assert len(trader._buy_pass(at(9, 30))) == 1
    e = read_month()["trades"][0]["entry"]
    assert e["dist555"] == -8.4 and e["dist555_bucket"] == "deep", e
    assert e["size_mult"] == 1.5, e
    assert e["rank_bucket"] == "101-200", e
    print("  ✓ 555 거리 -8.4% → deep · 1.5배 · 순위 150 → 101~200위")


# ------------------------------------------------------------------ 2) 청산 집계
def test_exit_closes_record_with_pnl_and_hold():
    fresh()
    meta_fn({"000001": {"name": "가짜종목", "market": "KOSPI", "sector": "반도체"}})
    pos = buy_one(price=10000)
    qty = pos["qty"]
    trader._price_fn = lambda code, market=None: 10700       # +7% → 🎯 고정 익절
    acts = trader._sell_pass(at(10, 2))
    assert len(acts) == 1, acts
    rec = read_month()["trades"][0]
    assert rec["status"] == "closed", rec
    x = rec["exit"]
    assert x["reason_key"] == "tp", x
    assert x["pnl_pct"] == 7.0, x
    assert x["pnl_krw"] == 700 * qty, x
    assert x["hold_min"] is not None and x["hold_min"] >= 0, x
    assert x["hold_bucket"] in ("<30m", "30m~2h", "2h+", "D+1"), x
    # 보유시간 구간 경계는 따로 단위로 본다(청산 시각은 실제 벽시계라 값이 유동적)
    assert J.hold_bucket(29) == "<30m" and J.hold_bucket(30) == "30m~2h"
    assert J.hold_bucket(119) == "30m~2h" and J.hold_bucket(120) == "2h+"
    assert J.hold_bucket(5, "2026-12-15", "2026-12-16") == "D+1"
    assert x["mfe_pct"] is not None and x["mfe_pct"] >= 0, x
    assert x["mae_pct"] is not None and x["mae_pct"] <= 0, x
    assert len(rec["exits"]) == 1
    print("  ✓ 청산 → closed · +7.00% · 손익·보유시간·MFE·MAE 기록")


def test_loss_exit_and_reason_keys():
    fresh()
    pos = buy_one(price=10000)
    trader._price_fn = lambda code, market=None: 9400        # -6% → 손절
    acts = trader._sell_pass(at(10, 30))
    assert len(acts) == 1
    x = read_month()["trades"][0]["exit"]
    assert x["reason_key"] == "sl" and x["pnl_pct"] == -6.0, x
    assert x["pnl_krw"] == -600 * pos["qty"], x
    assert J.reason_key("🌙 장마감 청산") == "eod"
    assert J.reason_key("🚨 긴급 전체 청산") == "manual"
    assert J.reason_key("📈 롤링 익절 (고점 +8.00% → +6.00%)") == "rolling"
    print("  ✓ -6% 손절 → sl · 사유 코드(tp/sl/eod/manual/rolling) 분류")


def test_partial_exit_stays_open_and_averages():
    fresh()
    pos = buy_one(price=10000)
    q1 = max(1, pos["qty"] // 2)
    t0 = dt.datetime.now(KST).replace(microsecond=0)
    J.record_exit(pos, q1, 10500, "🎯 부분 익절", 500 * q1, now=t0)
    rec = read_month()["trades"][0]
    assert rec["status"] == "open" and len(rec["exits"]) == 1, rec
    J.record_exit(pos, pos["qty"] - q1, 9900, "🛑 손절", -100 * (pos["qty"] - q1),
                  now=t0 + dt.timedelta(minutes=5))
    rec = read_month()["trades"][0]
    assert rec["status"] == "closed" and len(rec["exits"]) == 2, rec
    x = rec["exit"]
    assert abs(x["pnl_pct"] - round((5.0 * q1 - 1.0 * (pos["qty"] - q1)) / pos["qty"], 2)) < 0.02, x
    assert x["pnl_krw"] == 500 * q1 - 100 * (pos["qty"] - q1), x
    print("  ✓ 부분 청산 2건 → 수량 가중 평균 · 다 팔려야 closed")


# ------------------------------------------------------------------ 3) 달력
def test_calendar_cells_and_mode_split():
    fresh()
    pos = buy_one(price=10000)
    trader._price_fn = lambda code, market=None: 10700
    trader._sell_pass(at(10, 0))
    day = TODAY.strftime("%Y-%m-%d")
    cal = J.calendar(TODAY.strftime("%Y-%m"), mode="sim", day=day)
    assert cal["ok"] is True and cal["mode"] == "sim", cal
    cell = cal["days"][day]
    assert cell["buys"] == 1 and cell["sells"] == 1, cell
    assert cell["w"] == 1 and cell["l"] == 0, cell
    assert cell["pnl_krw"] == 700 * pos["qty"], cell
    assert cal["day_detail"]["ok"] is True and len(cal["day_detail"]["trades"]) == 1
    # 💰 실전 화면에는 가상 매매가 안 섞인다
    live = J.calendar(TODAY.strftime("%Y-%m"), mode="live")
    assert day not in live["days"], live["days"]
    print("  ✓ 달력 칸 — 매수 1건 · 익절 1 · 일 손익 · 실전/가상 분리")


def test_calendar_month_nav_and_empty_day():
    fresh()
    cal = J.calendar("2026-12")
    assert cal["prev"] == "2026-11" and cal["next"] == "2027-01", cal
    assert J.calendar("2026-01")["prev"] == "2025-12"
    assert J.day_detail("2026-01-02", mode="sim")["ok"] is False
    assert J.calendar("2026-1")["ok"] is False
    print("  ✓ 달력 이전/다음 달 · 빈 날짜·잘못된 형식 안전 처리")


# ------------------------------------------------------------------ 4) 점수판
def test_scoreboard_counts_wins_losses_and_filters():
    """가상 매매 3건(익절 2 · 손절 1) → W/L·순점수·승률·평균·표본 + min_n 필터."""
    fresh()
    base = dt.datetime.combine(TODAY, dt.time(9, 30), tzinfo=KST)
    # 6건 = 5↔3 익절 3 + 10↔5 손절 3 (양쪽 다 표본 3 이상 → 강점·주의 TOP 이 생긴다)
    cases = (("000001", "5_3", -8.0, 1.5, 10700),
             ("000002", "5_3", -5.5, 1.0, 10700),
             ("000003", "5_3", -5.0, 1.0, 10700),
             ("000004", "10_5", -3.0, 0.7, 9400),
             ("000005", "10_5", -2.0, 0.7, 9400),
             ("000006", "10_5", -1.0, 0.7, 9400))
    for i, (code, pair, dist, mult, px) in enumerate(cases):
        at_ = (base + dt.timedelta(minutes=i)).isoformat(timespec="seconds")
        pos = {"code": code, "name": f"종목{i}", "market": "KOSPI", "qty": 10,
               "entry_price": 10000, "entry_at": at_, "entry_day": at_[:10],
               "sess": "reg", "mode": "paper", "domino": 2, "budget": 100000,
               "pair": pair, "dist555": dist, "size_mult": mult, "tfs": pair}
        J.record_entry(pos, cand={"code": code, "chg": 1.0, "rank": 10 + i},
                       j={"daily_ok": True, "long5_ok": True,
                          "team": {"T1": True, "T0": True, "H": True}},
                       s={"use_team_rev": True, "use_team_h_rev": True,
                          "require_daily_support": True, "lower_long5_filter": True})
        px = 10700 if i < 3 else 9400
        J.record_exit(pos, 10, px, "🎯 +7% 고정 전량 익절" if i < 3 else "🛑 손절 -6%",
                      700 * 10 if i < 3 else -600 * 10,
                      now=base + dt.timedelta(minutes=i, hours=1))
    sb = J.scoreboard(mode="sim")
    s = sb["summary"]
    assert s["closed"] == 6 and s["w"] == 3 and s["l"] == 3 and s["net"] == 0, s
    assert s["win_rate"] == 50.0, s
    rows = {r["key"]: r for r in sb["entry"]}
    assert rows["pair:5_3"]["w"] == 3 and rows["pair:5_3"]["n"] == 3, rows.get("pair:5_3")
    assert rows["pair:10_5"]["l"] == 3 and rows["pair:10_5"]["net"] == -3, rows.get("pair:10_5")
    assert rows["dist:deep"]["n"] == 1 and rows["dist:deep"]["w"] == 1
    assert rows["dist:shallow"]["n"] == 3 and rows["dist:shallow"]["l"] == 3
    assert rows["dom:2+"]["n"] == 6 and rows["dom:1+"]["n"] == 6
    assert rows["rank:top50"]["n"] == 6
    assert rows["filter:team_rev"]["label"] == "1·0번팀 역배열"
    assert rows["filter:team_rev"]["n"] == 6, "필터가 ON 이었던 매매만 센다"
    ex = {r["key"]: r for r in sb["exit"]}
    assert ex["reason:tp"]["w"] == 3 and ex["reason:sl"]["l"] == 3, ex
    assert len(sb["top"]) >= 1 and sb["top"][0]["net"] > 0
    assert any(r["net"] < 0 for r in sb["warn"]), sb["warn"]
    # 표본 필터 — 7건 이상이면 아무 조건도 남지 않는다(전부 표본 6 이하)
    assert J.scoreboard(mode="sim", min_n=7)["entry"] == []
    print("  ✓ 점수판 — W/L·순점수·승률·평균·N · 강점/주의 TOP · 5건 이상 필터")


def test_empty_scoreboard_is_safe():
    fresh()
    sb = J.scoreboard(mode="live")
    assert sb["ok"] is True and sb["entry"] == [] and sb["exit"] == [], sb
    assert sb["summary"]["closed"] == 0
    assert "소표본" in sb["note"]
    print("  ✓ 기록이 없어도 점수판은 빈 값으로 안전")


# ------------------------------------------------------------------ 5) 백필
def test_backfill_from_trader_log_without_duplicates():
    """오늘 trader 로그에만 있던 매매(예: 오늘 12/15 매수)도 달력에서 빠지지 않는다."""
    fresh()
    trader._log("buy", code="000123", name="한진칼", qty=5, price=40000, mode="paper",
                pair="10_5", dist555=-5.0, size_mult=1.0, budget=200000, chg=1.5,
                exchange="paper", tfs="10_5")
    trader._log("sell", code="000123", name="한진칼", qty=5, price=42800, entry=40000,
                pnl=14000, ret=7.0, why="🎯 +7.0% 고정 전량 익절", mode="paper")
    out = J.sync_from_trader(force=True)
    assert out["ok"] and out["added"] == 1 and out["updated"] == 1, out
    rec = [r for r in read_month()["trades"] if r["code"] == "000123"][0]
    assert rec["status"] == "closed" and rec["source"] == "backfill", rec
    assert rec["entry"]["pair"] == "10_5" and rec["entry"]["buy_price"] == 40000
    assert rec["exit"]["pnl_pct"] == 7.0 and rec["exit"]["pnl_krw"] == 14000
    # 다시 돌려도 중복이 생기지 않는다
    again = J.sync_from_trader(force=True)
    assert again["added"] == 0 and again["updated"] == 0, again
    assert len([r for r in read_month()["trades"] if r["code"] == "000123"]) == 1
    cal = J.calendar(TODAY.strftime("%Y-%m"), mode="sim")
    assert cal["days"][TODAY.strftime("%Y-%m-%d")]["buys"] == 1
    print("  ✓ 로그만 있던 오늘 매매 자동 백필(중복 없음) · 달력에 표시")


def test_backfill_keeps_open_position_and_is_idempotent():
    fresh()
    pos = buy_one(price=10000)                  # 정상 경로로 이미 기록됨
    done = J.sync_from_trader(force=True)
    assert done["added"] == 0, done             # 같은 매수를 또 만들지 않는다
    assert len(read_month()["trades"]) == 1
    # 로그가 지워진 보유도 살아 있는 장부에서 채운다
    st = trader._state()
    st["log"] = []
    trader._save()
    J.set_data_dir(os.environ["DATA_DIR"])
    trades = read_month()["trades"]
    assert trades and trades[0]["code"] == pos["code"]
    print("  ✓ 정상 경로 기록과 백필이 겹치지 않음 · 보유 유지")


# ------------------------------------------------------------------ 6) 저장 방식
def test_monthly_files_and_atomic_write():
    fresh()
    base = dt.datetime.combine(TODAY, dt.time(9, 30), tzinfo=KST)
    for month_shift, code in ((0, "000001"), (-1, "000002")):
        d = (base.replace(day=1) + dt.timedelta(days=32 * month_shift)).replace(day=15)
        ts = d.isoformat(timespec="seconds")
        pos = {"code": code, "name": "x", "market": "KOSPI", "qty": 1,
               "entry_price": 1000, "entry_at": ts, "entry_day": ts[:10], "mode": "paper"}
        J.record_entry(pos, cand={"code": code, "chg": 0.5, "rank": 1}, j={}, s={})
    jd = os.path.join(os.environ["DATA_DIR"], "trade_journal")
    files = sorted(os.listdir(jd))
    assert not any(f.endswith(".tmp") for f in files), files
    assert len([f for f in files if f.endswith(".json")]) == 2, files
    for f in files:
        with open(os.path.join(jd, f), encoding="utf-8") as fh:
            json.load(fh)                        # 반쪽 JSON 이 없다
    print("  ✓ 월별 파일 분리 · 임시파일 남지 않음(os.replace)")


# ------------------------------------------------------------------ 7) 화면·버전
def test_ui_has_journal_subtab_and_version_bumped():
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        html = f.read()
    assert 'data-tsub="journal"' in html and "📅 매매 복기" in html
    assert 'id="tLivePane"' in html and 'id="tJournalPane"' in html
    assert 'id="jcalgrid"' in html and 'id="jday"' in html
    assert 'id="jsbentry"' in html and 'id="jsbexit"' in html
    assert 'id="jmode"' in html and 'id="jmin"' in html
    assert "조건별 체크 점수판" in html
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    assert "radar-shell-v23" in sw, sw.splitlines()[2][:80]
    import monitor
    assert monitor.APP_VERSION.startswith("2026-12-15.3"), monitor.APP_VERSION
    print("  ✓ 화면 서브탭·달력·점수판 요소 · sw v23 · APP_VERSION 2026-12-15.3")


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    print(f"📅 매매 복기 테스트 {len(fns)}개")
    for fn in fns:
        print(f"\n▶ {fn.__name__}")
        fn()
    print("\n✅ 전부 통과")
