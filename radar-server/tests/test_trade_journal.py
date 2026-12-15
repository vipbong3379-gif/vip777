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
 8) 화면 — 서브탭 `📅 매매 복기` · 달력·점수판·🚫 미매수 섹션 · sw v28 · APP_VERSION 2026-12-15.8
 9) 🚫 포착 후 미매수 — 사유(1주 초과·예수금·NXT 미상장·주문 오류·미체결·자리 없음·상한 초과)·
    중복 억제(count/last_at)·이미 보유/당일 매매 제외·trader 로그 백필·달력 `미N`·결국 사면 삭제
10) 🏆 보유 중(open) 진입 조건 즉시 표시 — 청산 0건 + 보유 1건이어도 `📥 진입 조건`에
    조건행(`open_cnt=1`·`total_entries=1`)이 바로 뜨고, W/L·승률·평균은 청산 표본만 센다
11) 📈 청산 후 D+0~D+3 · 🚀 3일 내 +20% 급등 — 청산가·매수가 두 기준 저장, `done` 잠금(재조회 0),
    15:40 전 장중 대기, 보유 중 MFE +20% 도 급등으로 판정, 점수판 `surge_cnt`/`surge_rate`/`surge_top`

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
    J.MISS_GAP_S = 0.0                    # 테스트는 반복 기록을 바로바로 파일에서 본다
    J._miss_mem.clear()
    J.set_daily_fetcher(None)             # 📈 청산 후 추적 — 테스트마다 가짜 일봉을 새로 끼운다
    J._fu_kick["ts"] = 0.0
    trader.reload()
    trader._candidates_fn = None
    trader._price_fn = None
    trader._scan_fn = None
    trader._busy_fn = None
    trader._client_factory = None
    trader._fill_fn = None
    trader._cancel_fn = None
    trader._pending.clear()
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


# ---------------------------------- 9) 🚫 포착 후 미매수(사유·중복·달력)
def test_missed_unit_over_cap_recorded_and_shown_in_calendar():
    """⚡ 안전픽은 떴는데 1주 값이 1종목 금액보다 커서 못 샀다 → 사유·가격·달력에 남는다."""
    fresh(budget_per_stock=100000)
    meta_fn({"000001": {"name": "비싼종목", "market": "KOSPI", "sector": "반도체"}})
    c = cand(code="000001", name="비싼종목", chg=1.0)
    hooks(cands=[c], res=ultra_res(price=120000, prev_close=119000))
    trader.set_enabled(True)
    assert trader._buy_pass(at(9, 30)) == []
    rows = read_month()["missed"]
    assert len(rows) == 1, rows
    m = rows[0]
    assert m["code"] == "000001" and m["name"] == "비싼종목" and m["mode"] == "sim", m
    assert m["reason"] == "unit_over_cap" and "1주 가격" in m["label"], m
    assert m["price"] == 120000 and m["count"] == 1, m
    assert m["at"][:10] == TODAY.strftime("%Y-%m-%d") and m["last_at"] == m["at"], m
    assert "1주 120,000원" in m["detail"], m["detail"]
    assert m["pair"] in ("5_3", "10_5", "15_10"), m                  # 짝선까지 남는다
    feed = trader.snapshot()["scan_feed"][0]
    assert feed["result"] == "skip" and "1주 가격" in feed["reason"], feed
    day = TODAY.strftime("%Y-%m-%d")
    cal = J.calendar(TODAY.strftime("%Y-%m"), mode="sim", day=day)
    assert cal["days"][day]["missed_count"] == 1, cal["days"].get(day)
    assert cal["missed_total"] == 1, cal
    dd = cal["day_detail"]
    assert dd["ok"] is True and dd["missed_count"] == 1 and dd["trades"] == [], dd
    assert dd["missed"][0]["reason"] == "unit_over_cap"
    assert J.calendar(TODAY.strftime("%Y-%m"), mode="live")["missed_total"] == 0
    print("  ✓ 포착 후 미매수 — 1주 가격 초과 · 가격·짝·상세 기록 · 달력 '미N' · 실전/가상 분리")


def test_missed_paper_no_cash_and_nxt_unlisted():
    """예수금 부족(가상) · 프리장 NXT 미상장도 사유가 갈라져 기록된다."""
    fresh()
    trader._state()["paper_cash"] = 45000          # 가상 예수금을 직접 모자라게
    trader._save()
    hooks(cands=[cand(code="000010", name="현금부족")], res=ultra_res(price=10000))
    trader.set_enabled(True)
    assert trader._buy_pass(at(9, 30)) == []
    rows = read_month()["missed"]
    assert [r["reason"] for r in rows] == ["paper_no_cash"], rows
    assert "원 <" in rows[0]["detail"], rows[0]

    fresh()
    c = cand(code="000011", name="미상장주")
    c["nxt"] = False
    hooks(cands=[c], res=ultra_res(price=10000))
    trader.set_enabled(True)
    assert trader._buy_pass(at(8, 10)) == [], "프리장 NXT 미상장은 살 수 없다"
    rows = read_month()["missed"]
    assert [r["reason"] for r in rows] == ["nxt_unlisted"], rows
    assert "프리마켓" in rows[0]["detail"], rows[0]
    print("  ✓ 예수금 부족(가상) · 프리장 NXT 미상장 — 사유가 구분돼 기록")


def test_missed_dedupe_count_and_gap():
    """같은 종목·사유는 하루 1건 — `count`·`last_at` 만 갱신(파일·달력 도배 금지)."""
    fresh()
    base = {"code": "000002", "name": "눌린종목", "market": "KOSDAQ"}
    J.record_missed("paper", "000002", "paper_no_cash", cand=base, price=5000, at=at(9, 30))
    J.record_missed("paper", "000002", "paper_no_cash", cand=base, price=5100, at=at(9, 31))
    rows = read_month()["missed"]
    assert len(rows) == 1, rows
    m = rows[0]
    assert m["count"] == 2 and m["at"] == at(9, 30).isoformat(timespec="seconds"), m
    assert m["last_at"] == at(9, 31).isoformat(timespec="seconds") and m["price_last"] == 5100, m
    assert m["price"] == 5000, "최초 포착 가격은 그대로"

    # 간격(MISS_GAP_S) 안의 반복은 파일을 건드리지 않는다(틱마다 쓰기 방지)
    J.MISS_GAP_S = 600.0
    J._miss_mem.clear()
    J.record_missed("paper", "000002", "paper_no_cash", cand=base, price=5200, at=at(9, 41))
    J.record_missed("paper", "000002", "paper_no_cash", cand=base, price=5300, at=at(9, 42))
    m = read_month()["missed"][0]
    assert m["count"] == 3, "간격 안의 반복은 메모리에만 쌓인다"
    # 간격이 지나면 메모리에 쌓인 횟수까지 한 번에 반영
    key = (TODAY.strftime("%Y-%m-%d"), "sim", "000002", "paper_no_cash")
    J._miss_mem[key]["written"] = 0.0
    J.record_missed("paper", "000002", "paper_no_cash", cand=base, price=5400, at=at(9, 50))
    rows = read_month()["missed"]
    assert len(rows) == 1 and rows[0]["count"] == 5, rows
    print("  ✓ 중복 억제 — 하루·종목·사유 1건 · count/last_at 만 갱신 · 쓰기 간격 제한")


def test_missed_skips_already_holding_and_entered():
    """이미 보유·당일 매매한 종목은 정상 중복 방지이므로 **미매수로 남기지 않는다**."""
    fresh()
    pos = buy_one(price=10000)
    miss = {}
    act = trader._enter(at(9, 40), {"code": pos["code"], "name": pos["name"], "market": "KOSPI"},
                        10000, 1, {}, budget=100000, miss=miss)
    assert act is None and miss["reason"] == "already_holding", miss
    trader._missed_note(pos["code"], pos["name"], miss, price=10000, src="test")
    assert read_month()["missed"] == [], "보유 중은 미매수가 아니다"
    # 당일 이미 매매한 종목(진입 목록)
    trader._state()["positions"] = []
    trader._save()
    miss2 = {}
    trader._enter(at(9, 41), {"code": pos["code"], "name": pos["name"], "market": "KOSPI"},
                10000, 1, {}, budget=100000, miss=miss2)
    assert miss2["reason"] == "already_entered", miss2
    trader._missed_note(pos["code"], pos["name"], miss2, price=10000, src="test")
    assert read_month()["missed"] == []
    print("  ✓ 이미 보유·당일 매매한 종목은 미매수 목록에 넣지 않는다(노이즈 제거)")


def test_missed_live_order_error_and_unfilled():
    """실전 주문 오류·미체결 — 오류 상세까지 미매수로 남는다."""
    fresh()

    class BadClient:
        def buy_order(self, *a, **k):
            raise trader.kiwoom.KiwoomError("주문가능금액이 부족합니다")

    trader.set_pin("1234")
    trader.set_mode("live", pin="1234")
    trader._client_factory = lambda: BadClient()
    hooks(res=ultra_res(price=10000))
    trader.set_enabled(True, pin="1234")
    assert trader._buy_pass(at(9, 30)) == []
    rows = read_month()["missed"]
    assert [r["reason"] for r in rows] == ["order_error"], rows
    assert rows[0]["mode"] == "live" and "주문가능금액" in rows[0]["detail"], rows[0]

    fresh()

    class OkClient:
        def buy_order(self, code, qty, dmst_stex_tp="KRX", price=None, after=False):
            return "0000007"

    t = {"now": 1000.0}
    trader._clock_fn = lambda: t["now"]
    trader._sleep_fn = lambda s: t.__setitem__("now", t["now"] + float(s))
    trader._client_factory = lambda: OkClient()
    trader._fill_fn = lambda code, no, side: {"found": True, "ord_qty": 10, "filled": 0,
                                              "remain": 10, "fill_px": None, "state": "unfilled"}
    trader._cancel_fn = lambda code, no, qty, ex: True
    trader.set_pin("1234")
    trader.set_mode("live", pin="1234")
    hooks(res=ultra_res(price=10000))
    trader.set_enabled(True, pin="1234")
    assert trader._buy_pass(at(9, 30)) == []
    rows = read_month()["missed"]
    assert [r["reason"] for r in rows] == ["unfilled"], rows
    assert "체결 0주" in rows[0]["detail"], rows[0]
    # 가짜 시계는 되돌려 둔다(다른 테스트가 실제 시계를 쓰도록)
    trader._clock_fn = __import__("time").time
    trader._sleep_fn = __import__("time").sleep
    print("  ✓ 실전 주문 오류·미체결 — 오류 문구·체결 상세까지 기록")


def test_missed_max_positions_and_over_cap_via_enter():
    """`_enter` 가 자리 없음·1종목 상한으로 돌려준 사유도 그대로 남는다."""
    fresh(budget_per_stock=100000)
    m1 = {}
    assert trader._enter(at(9, 30), {"code": "000778", "name": "상한초과", "market": "KOSPI"},
                        10000, 20, {}, budget=100000, miss=m1) is None
    assert m1["reason"] == "over_cap" and "200,000원" in m1["detail"], m1
    trader._missed_note("000778", "상한초과", m1, price=10000, j={}, src="test")
    trader.update_settings({"max_positions": 1})
    pos = buy_one(price=10000)
    m2 = {}
    assert trader._enter(at(9, 40), {"code": "000777", "name": "자리없음", "market": "KOSPI"},
                        10000, 1, {}, budget=100000, miss=m2) is None
    assert m2["reason"] == "max_positions", m2
    trader._missed_note("000777", "자리없음", m2, price=10000, j={}, src="test")
    rows = {r["code"]: r for r in read_month()["missed"]}
    assert set(rows) == {"000778", "000777"}, rows
    assert rows["000777"]["reason"] == "max_positions"
    assert "최대 1종목" in rows["000777"]["detail"], rows["000777"]
    print("  ✓ 1종목 상한 초과 · 자리 없음(max_positions) 사유 기록")


def test_missed_backfill_from_trader_log():
    """새 기록이 없던 시점의 trader skip 로그도 오늘 것만 백필(중복 없이)."""
    fresh()
    trader._log("skip", code="000123", name="한진칼", price=40000,
                why="1주 값(40,000원)이 1종목 금액(30,000원)보다 커요", mode="paper")
    out = J.sync_from_trader(force=True)
    assert out["ok"] and out["missed"] == 1, out
    rows = read_month()["missed"]
    assert len(rows) == 1 and rows[0]["reason"] == "unit_over_cap", rows
    assert rows[0]["src"] == "backfill" and rows[0]["name"] == "한진칼", rows[0]
    J._last_sync = 0.0
    J.sync_from_trader(force=True)
    J._last_sync = 0.0
    J.sync_from_trader(force=True)
    assert read_month()["missed"][0]["count"] == 1, "백필은 횟수를 부풀리지 않는다"
    print("  ✓ trader skip 로그 → 미매수 백필(오늘 것만 · 반복해도 1건)")


def test_missed_cleared_when_bought_later():
    """같은 종목을 그날 결국 샀다면 '미매수'는 지운다 — 달력이 사실과 어긋나지 않게."""
    fresh(budget_per_stock=100000)
    c = cand(code="000001", name="비싼종목", chg=1.0)
    hooks(cands=[c], res=ultra_res(price=120000, prev_close=119000))
    trader.set_enabled(True)
    assert trader._buy_pass(at(9, 30)) == []
    assert len(read_month()["missed"]) == 1
    hooks(cands=[c], res=ultra_res(price=10000))
    assert len(trader._buy_pass(at(9, 40))) == 1
    assert read_month()["missed"] == [], "결국 산 종목은 미매수로 남기지 않는다"
    print("  ✓ 그날 결국 매수한 종목의 미매수 기록은 매수 시점에 지워진다")


def test_missed_labels_cover_reasons():
    """브리프가 정한 사유 10가지가 모두 라벨·문구를 가진다(화면 배지 대비)."""
    for code in ("price_missing", "unit_over_cap", "max_positions", "over_cap",
                 "nxt_unlisted", "paper_no_cash", "live_no_cash", "order_error",
                 "unfilled", "lunch_blocked", "daily_loss_limit"):
        assert code in J.MISS_LABELS and code in J.MISS_TEXT, code
        assert J.miss_label(code) and J.miss_text(code)
    assert "already_holding" in J.MISS_SKIP and "already_entered" in J.MISS_SKIP
    # 정상 중복 방지 사유는 기록 자체가 되지 않는다
    assert J.record_missed("paper", "000001", "already_holding") is None
    print("  ✓ 미매수 사유 11종 라벨·문구 · already_* 는 기록 제외")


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
    # 🆕 보유 중 진입 조건 즉시 표시 — 행마다 `진입 N (보유 H)` · 요약에 보유 건수
    assert "jEntrySub" in html and "total_entries" in html and "open_cnt" in html
    assert "보유 " in html and 'b class="hold"' in html
    assert "진입 " in html and "청산 전" in html
    # 🚫 포착 후 미매수 — 칸 배지 · 상세 섹션 · 카드
    assert 'class="jb miss"' in html and "미N" in html
    assert "포착됐지만 미매수" in html and "jmisshead" in html
    assert ".jtrade.jmiss" in html and "mbadge" in html
    assert "missed_total" in html and "미매수" in html
    # 📈 청산 후 D+0~D+3 추적 · 🚀 3일 +20% 급등 배지·점수판
    assert "function jFuChips(" in html and "청산 후 추적" in html
    assert 'JFU_LAB' in html and '0: "당일"' in html and "아직 장중/대기" in html
    assert "3일 +20% 급등" in html and 'class="surg"' in html
    assert "surge_cnt" in html and "surge_top" in html and "surge_rate" in html
    assert 'b class="surge"' in html and "fu_pending" in html
    assert ".jtrade .jfu .chip.up" in html and ".jtrade .jfu .chip.down" in html
    # 🗑️ 삭제 버튼 — 매매·미매수 카드 + 확인 + API 호출 + 달력·점수판 같이 새로고침
    assert 'data-jdel="trade"' in html and 'data-jdel="missed"' in html
    assert '.jtrade .jdel' in html and "🗑️ 삭제" in html
    assert "function jDelete(" in html and "journal/delete" in html
    assert "jReload" in html and "jJournalTouch" in html
    assert "J.cal = null; J.sb = null; J.dd = null" in html
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    # 서비스 워커·앱 버전은 앞으로도 올라간다 — "이 버전 이상"만 본다
    import re as _re
    _m = _re.search(r"radar-shell-v(\d+)", sw)
    assert _m and int(_m.group(1)) >= 29, sw.splitlines()[2][:80]
    import monitor
    assert tuple(int(x) for x in _re.findall(r"\d+", monitor.APP_VERSION)) >= (2026, 12, 15, 9), monitor.APP_VERSION
    print("  ✓ 화면 서브탭·달력·미매수 섹션·점수판 요소·🗑️ 삭제 · sw v29+ · APP_VERSION 2026-12-15.9+")


# ---------------------- 10) 🏆 보유 중(open) 진입 조건 즉시 표시
def test_scoreboard_shows_open_entry_conditions_without_closed():
    """청산 0건 + 보유 1건(한진칼) — 매수하자마자 `📥 진입 조건`이 바로 뜼다."""
    fresh()
    base = dt.datetime.combine(TODAY, dt.time(9, 31), tzinfo=KST)
    ts = base.isoformat(timespec="seconds")
    pos = {"code": "180640", "name": "한진칼", "market": "KOSPI", "qty": 3,
         "entry_price": 61200, "entry_at": ts, "entry_day": ts[:10],
         "sess": "reg", "mode": "paper", "domino": 2, "budget": 183600,
         "pair": "5_3", "dist555": -5.2, "size_mult": 1.0, "tfs": "5_3"}
    J.record_entry(pos, cand={"code": "180640", "chg": 1.8, "rank": 7},
                   j={"daily_ok": True, "long5_ok": True, "tfs": ["5_3"]}, s={})
    sb = J.scoreboard(mode="sim")
    s = sb["summary"]
    assert s["closed"] == 0 and s["open"] == 1 and s["trades"] == 1, s
    rows = {r["key"]: r for r in sb["entry"]}
    assert rows, "청산 0건이어도 보유 중 진입 조건이 비어 있으면 안 된다"
    pair = rows["pair:5_3"]
    assert pair["open_cnt"] == 1 and pair["closed_cnt"] == 0, pair
    assert pair["total_entries"] == 1 and pair["n"] == 0, pair
    assert pair["w"] == 0 and pair["l"] == 0 and pair["net"] == 0, pair
    assert pair["win_rate"] is None and pair["avg_pct"] is None, pair
    assert pair["label"] == "5↔3", pair
    # 브리프 예시의 조건들이 그대로 올라온다 — 555 깊이 · 시간대 · 순위 · 등락
    assert rows["dist:mid"]["open_cnt"] == 1 and rows["dist:mid"]["label"] == "-7~-4.7% · 1.0x"
    assert rows["sess:open"]["open_cnt"] == 1 and rows["sess:open"]["label"] == "장초반 09~10"
    assert rows["rank:top50"]["open_cnt"] == 1 and rows["dom:2+"]["open_cnt"] == 1
    assert rows["theme:기타/단독"]["open_cnt"] == 1 or any(
        r["dim"] == "theme" and r["open_cnt"] == 1 for r in sb["entry"])
    assert sb["exit"] == [], "청산 조건은 보유 중엔 비어 있다"
    assert sb["top"] == [] and sb["warn"] == [], "강점/주의 배지는 청산 표본 기준"
    # `5건 이상`(min_n=5) 에서는 보유 1건짜리 조건이 거칠힌다(표본 부족)
    assert J.scoreboard(mode="sim", min_n=5)["entry"] == []
    print("  ✓ 청산 0건 + 보유 1건 — 진입 조건이 `진입 1 · 보유 1` 로 바로 표시(open_cnt=1)")


def test_scoreboard_open_plus_closed_keeps_stats_on_closed():
    """청산 2건 + 보유 1건 — 진입 3 (보유 1) 이지만 W/L·승률은 청산 2건만 센다."""
    fresh()
    base = dt.datetime.combine(TODAY, dt.time(9, 31), tzinfo=KST)

    def rec(code, i, px=None, pair="5_3"):
        at_ = (base + dt.timedelta(minutes=i)).isoformat(timespec="seconds")
        p = {"code": code, "name": f"종목{i}", "market": "KOSPI", "qty": 10,
             "entry_price": 10000, "entry_at": at_, "entry_day": at_[:10],
             "sess": "reg", "mode": "paper", "domino": 1, "budget": 100000,
             "pair": pair, "dist555": -5.0, "size_mult": 1.0, "tfs": pair}
        J.record_entry(p, cand={"code": code, "chg": 1.0, "rank": 5},
                       j={"daily_ok": True, "long5_ok": True, "tfs": [pair]}, s={})
        if px is not None:
            J.record_exit(p, 10, px, "🎯 +7% 고정 전량 익절" if px > 10000 else "🛑 손절 -6%",
                          (px - 10000) * 10, now=base + dt.timedelta(minutes=i, hours=1))
        return p

    rec("000001", 0, 10700)          # 익절
    rec("000002", 1, 9400)           # 손절
    rec("000003", 2)                 # 보유 중
    sb = J.scoreboard(mode="sim")
    s = sb["summary"]
    assert s["closed"] == 2 and s["open"] == 1 and s["trades"] == 3, s
    pair = {r["key"]: r for r in sb["entry"]}["pair:5_3"]
    assert pair["closed_cnt"] == 2 and pair["open_cnt"] == 1, pair
    assert pair["total_entries"] == 3, pair
    assert pair["w"] == 1 and pair["l"] == 1 and pair["net"] == 0, pair
    assert pair["win_rate"] == 50.0 and pair["avg_pct"] == 0.5, pair
    assert pair["n"] == 2, "n(표본)은 청산 건수 그대로"
    print("  ✓ 청산 2 + 보유 1 — 진입 3(보유 1) · W/L·승률·평균은 청산 2건 기준")


def test_scoreboard_open_only_for_live_mode_and_reason_counts():
    """실전 모드 · 부분 청산(open 유지)도 보유로 세고, 청산 조건은 아직 빈 화면."""
    fresh()
    base = dt.datetime.combine(TODAY, dt.time(9, 40), tzinfo=KST)
    at_ = base.isoformat(timespec="seconds")
    pos = {"code": "000123", "name": "한진칼", "market": "KOSPI", "qty": 10,
           "entry_price": 40000, "entry_at": at_, "entry_day": at_[:10],
           "sess": "reg", "mode": "live", "domino": 0, "budget": 400000,
           "pair": "10_5", "dist555": -3.2, "size_mult": 0.7, "tfs": "10_5"}
    J.record_entry(pos, cand={"code": "000123", "chg": 4.0, "rank": 120},
                   j={"daily_ok": True, "long5_ok": True, "tfs": ["10_5"]}, s={})
    J.record_exit(pos, 5, 42000, "🎯 부분 익절", 10000, now=base + dt.timedelta(minutes=20))
    sb = J.scoreboard(mode="live")
    assert sb["summary"]["open"] == 1 and sb["summary"]["closed"] == 0, sb["summary"]
    rows = {r["key"]: r for r in sb["entry"]}
    assert rows["pair:10_5"]["open_cnt"] == 1 and rows["pair:10_5"]["label"] == "10↔5"
    assert rows["dist:shallow"]["label"] == ">-4.7% · 0.7x"
    assert rows["sess:open"]["label"] == "장초반 09~10"
    assert rows["chg:3%+"]["open_cnt"] == 1 and rows["rank:101-200"]["open_cnt"] == 1
    assert sb["exit"] == [], "부분 청산만으로는 청산 조건이 쌓이지 않는다"
    # 가상 모드에는 이 매매가 없다
    assert J.scoreboard(mode="sim")["entry"] == []
    print("  ✓ 실전·부분 청산 open — 보유로 집계 · 청산 조건은 청산 전까지 빈 화면")


# ---------------------- 11) 📈 청산 후 D+0~D+3 · 🚀 3일 내 +20% 급등
def closed_trade(code, entry_px=10000, exit_px=10700, days_ago=6, mfe=None, pair="5_3",
                 name=None):
    """매수 → 청산까지 실제 기록 경로로 한 건 남긴다(청산일 = 오늘 - days_ago)."""
    day = TODAY - dt.timedelta(days=days_ago)
    ts = dt.datetime.combine(day, dt.time(9, 30), tzinfo=KST)
    at_ = ts.isoformat(timespec="seconds")
    pos = {"code": code, "name": name or f"종목{code}", "market": "KOSPI", "qty": 10,
           "entry_price": entry_px, "entry_at": at_, "entry_day": at_[:10],
           "sess": "reg", "mode": "paper", "domino": 1, "budget": entry_px * 10,
           "pair": pair, "dist555": -5.0, "size_mult": 1.0, "tfs": pair}
    if mfe is not None:
        pos["peak_pct"] = mfe
    J.record_entry(pos, cand={"code": code, "chg": 1.0, "rank": 5},
                   j={"daily_ok": True, "long5_ok": True, "tfs": [pair]}, s={})
    J.record_exit(pos, 10, exit_px,
                  "🎯 +7% 고정 전량 익절" if exit_px > entry_px else "🛑 손절 -6%",
                  (exit_px - entry_px) * 10, now=ts + dt.timedelta(hours=1))
    return pos, day


def fu_bars(base, rows):
    """청산일부터 하루씩 — `rows` = [(고가, 종가), …] → {날짜: {h,c}}."""
    out = {}
    for i, (hi, cl) in enumerate(rows):
        out[(base + dt.timedelta(days=i)).isoformat()] = {"h": hi, "c": cl}
    return out


def test_followup_d0_d3_two_bases_and_done_lock():
    """D+0~D+3 — 청산가 대비(close/high)와 매수가 대비(vs_buy_*)를 둘 다 남기고 done 으로 잠근다."""
    fresh()
    pos, base = closed_trade("000001", 10000, 10700, days_ago=6)
    bars = fu_bars(base, [(10800, 10600), (11200, 11100), (12500, 12000),
                          (11800, 11600), (13000, 12900)])
    calls = {}

    def fn(code, mkt):
        calls[code] = calls.get(code, 0) + 1
        return bars

    J.set_daily_fetcher(fn)
    out = J.fill_followups(force=True, today=TODAY.isoformat(),
                           now=dt.datetime.combine(TODAY, dt.time(16, 0), tzinfo=KST))
    assert out["ok"] and out["rows"] > 0, out
    rec = read_month()["trades"][0]
    fu = rec["followup"]
    assert fu["done"] is True and fu["surge20"] is True, fu
    d = {int(x["offset"]): x for x in fu["days"]}
    assert sorted(d) == [0, 1, 2, 3], d                    # D+3 까지 — D+4 는 보지 않는다
    assert d[0]["day"] == base.isoformat(), d[0]
    assert d[0]["close_pct"] == -0.93 and d[0]["high_pct"] == 0.93, d[0]     # 청산가 10,700 기준
    assert d[0]["vs_buy_close_pct"] == 6.0 and d[0]["vs_buy_high_pct"] == 8.0, d[0]
    assert d[2]["vs_buy_high_pct"] == 25.0, d[2]
    assert d[3]["close_pct"] == 8.41, d[3]                 # 11,600 / 10,700
    assert fu["max_3d_pct"] == 25.0 and fu["max_3d_at"] == "D+2", fu
    # done 뒤에는 다시 조회하지 않는다(서버 부하 0) — 파일도 원자 저장 그대로
    before = dict(calls)
    J.fill_followups(force=True, today=TODAY.isoformat())
    assert calls == before, calls
    path = os.path.join(os.environ["DATA_DIR"], "trade_journal", TODAY.strftime("%Y-%m") + ".json")
    assert os.path.exists(path) and not os.path.exists(path + ".tmp"), path
    print("  ✓ D+0~D+3 매수가·청산가 두 기준 저장 · done 잠금(재조회 0) · 원자 저장")


def test_followup_waits_until_market_close():
    """오늘 청산한 건은 15:40 전까지 조회하지 않는다 — 장중 실시간 조회 금지."""
    fresh()
    pos, base = closed_trade("000002", 10000, 10300, days_ago=0)
    bars = fu_bars(base, [(10400, 10350)])
    J.set_daily_fetcher(lambda c, m: bars)
    now = dt.datetime.combine(TODAY, dt.time(11, 20), tzinfo=KST)
    out = J.fill_followups(force=True, today=TODAY.isoformat(), now=now)
    assert out["rows"] == 0, out
    assert read_month()["trades"][0].get("followup") is None
    assert J.fu_pending(today=TODAY.isoformat(), now=now) == 0
    now2 = dt.datetime.combine(TODAY, dt.time(15, 45), tzinfo=KST)
    assert J.fu_pending(today=TODAY.isoformat(), now=now2) == 1
    J.fill_followups(force=True, today=TODAY.isoformat(), now=now2)
    fu = read_month()["trades"][0]["followup"]
    assert len(fu["days"]) == 1 and fu["days"][0]["offset"] == 0, fu
    assert fu["done"] is False and fu["surge20"] is False, fu
    print("  ✓ 장중엔 대기(15:40 뒤 D+0) · fu_pending 0→1 로 화면이 다시 받는다")


def test_surge20_from_holding_mfe():
    """보유 중 최고(MFE)가 +20% 를 넘었으면 청산 후 일봉이 없어도 🚀 로 잡는다."""
    fresh()
    pos, base = closed_trade("000003", 10000, 10700, days_ago=7, mfe=23.5)
    J.set_daily_fetcher(lambda c, m: fu_bars(base, [(10800, 10600)]))
    J.fill_followups(force=True, today=TODAY.isoformat())
    fu = read_month()["trades"][0]["followup"]
    assert fu["max_3d_pct"] == 23.5 and fu["max_3d_at"] == "보유중", fu
    assert fu["surge20"] is True and fu["done"] is False, fu
    print("  ✓ 보유 중 MFE +23.5% → max_3d=23.5 · surge20=True (D+3 전이면 done=False)")


def test_scoreboard_surge_cnt_rate_and_top():
    """점수판 — 조건별 surge_cnt·surge_rate, 🚀 급등 TOP 조건, 달력 카드 fu 칩."""
    fresh()
    pa, ba = closed_trade("000101", 10000, 10600, days_ago=6, pair="5_3")
    pb, bb = closed_trade("000102", 10000, 10700, days_ago=5, pair="10_5")
    pc, bc = closed_trade("000103", 10000, 9400, days_ago=4, pair="10_5")
    bars = {
        "000101": fu_bars(ba, [(10800, 10600), (12900, 12800), (11500, 11400), (11000, 10900)]),
        "000102": fu_bars(bb, [(10800, 10700), (10900, 10800), (10900, 10800), (10900, 10800)]),
        "000103": fu_bars(bc, [(9500, 9400), (9600, 9500), (11500, 11400), (9900, 9800)]),
    }
    J.set_daily_fetcher(lambda code, mkt: bars.get(code) or {})
    J.fill_followups(force=True, today=TODAY.isoformat())
    sb = J.scoreboard(mode="sim")
    rows = {r["key"]: r for r in sb["entry"]}
    p5 = rows["pair:5_3"]
    assert p5["n"] == 1 and p5["surge_cnt"] == 1 and p5["surge_rate"] == 100.0, p5
    p10 = rows["pair:10_5"]
    assert p10["n"] == 2 and p10["surge_cnt"] == 0 and p10["surge_rate"] == 0.0, p10
    assert p10["surge_pending"] == 0, p10                 # done 이라 더 볼 게 없다
    assert sb["summary"]["surge20"] == 1, sb["summary"]
    top = sb["surge_top"]
    assert top and top[0]["label"] == "5↔3" and top[0]["surge_cnt"] == 1, top
    assert all(r["surge_cnt"] > 0 for r in top), top
    dd = J.day_detail(ba.isoformat(), mode="sim")
    card = [t for t in dd["trades"] if t["code"] == "000101"][0]
    assert card["surge20"] is True and len(card["fu"]["days"]) == 4, card.get("fu")
    assert dd["fu_pending"] == 0, dd.get("fu_pending")
    print("  ✓ 점수판 surge_cnt/rate · 🚀 급등 TOP · 달력 카드 fu 칩·surge20")


# ============================== 12) 🗑️ 복기 기록 삭제 + 재백필 방지
def test_delete_trade_removes_from_calendar_and_scoreboard():
    """한 매매를 지우면 달력·점수판에서 즉시 빠지고, 그 달 JSON 에 삭제 키가 남는다."""
    fresh()
    pa, base = closed_trade("000201", 10000, 10700, days_ago=1)
    pb, base2 = closed_trade("000202", 10000, 9400, days_ago=1)
    doc = read_month()
    assert len(doc["trades"]) == 2 and doc.get("deleted") == [], doc
    target = [r for r in doc["trades"] if r["code"] == "000202"][0]
    out = J.delete_items(TODAY.strftime("%Y-%m"), trade_ids=[target["id"]])
    assert out["ok"] and out["trade"] == 1 and out["missed"] == 0 and out["deleted"] == 1, out
    assert out["not_found"] == [], out
    doc = read_month()
    assert [r["code"] for r in doc["trades"]] == ["000201"], doc["trades"]
    assert doc["deleted"] == ["trade:" + target["id"]], doc["deleted"]
    sb = J.scoreboard(mode="sim")
    assert sb["summary"]["trades"] == 1 and sb["summary"]["closed"] == 1, sb["summary"]
    assert sb["summary"]["w"] == 1 and sb["summary"]["l"] == 0, sb["summary"]
    cal = J.calendar(month=TODAY.strftime("%Y-%m"), mode="sim")
    assert cal["summary"]["trades"] == 1, cal["summary"]
    dd = J.day_detail(base.isoformat(), mode="sim")
    assert [t["code"] for t in dd["trades"]] == ["000201"], dd["trades"]
    print("  ✓ 🗑️ 매매 삭제 — 달력·점수판에서 빠지고 `deleted` 키가 남는다")


def test_delete_prevents_backfill_from_trader_log():
    """지운 매매는 `sync_from_trader()` 백필로 **다시 살아나지 않는다**(같은 매수·매도 로그가 있어도)."""
    fresh()
    # 오늘 trader 로그에만 있는 매매 — 복기 장부엔 없으니 백필로 생긴다
    day = TODAY.isoformat()
    trader._log("buy", code="000301", name="백필종목", qty=10, price=10000, mode="paper",
                t="09:31:00", pair="5_3", tfs="5_3")
    trader._log("sell", code="000301", name="백필종목", qty=10, price=10700, entry=10000,
                pnl=7000, ret=7.0, why="🎯 +7% 고정 전량 익절", mode="paper", t="10:05:00")
    J._last_sync = 0.0
    out = J.sync_from_trader(force=True)
    assert out["added"] >= 1, out
    doc = read_month()
    rec = [r for r in doc["trades"] if r["code"] == "000301"][0]
    assert rec["status"] == "closed", rec
    rid = rec["id"]
    # 사용자가 잘못 잡힌 이 매매를 지운다
    assert J.delete_items(day[:7], trade_ids=[rid])["trade"] == 1
    # 그 뒤 달력·점수판을 열 때마다 도는 백필이 다시 만들지 않아야 한다
    for _ in range(2):
        J._last_sync = 0.0
        out2 = J.sync_from_trader(force=True)
        assert out2["added"] == 0, out2
        assert [r for r in read_month()["trades"] if r["code"] == "000301"] == []
    assert J.scoreboard(mode="sim")["summary"]["trades"] == 0
    # 보유 장부 경로(③)도 같은 키를 막는다 — 로그가 잘려도 되살아나지 않는다
    J._last_sync = 0.0
    trader._state()["log"] = []
    trader._state()["positions"] = [{"code": "000301", "name": "백필종목", "qty": 10,
                                     "entry_price": 10000, "entry_at": rid.split("|")[0],
                                     "mode": "paper", "pair": "5_3", "tfs": "5_3"}]
    J.sync_from_trader(force=True)
    assert [r for r in read_month()["trades"] if r["code"] == "000301"] == []
    print("  ✓ 지운 매매는 로그·보유 장부 백필로 되살아나지 않는다")


def test_delete_missed_prevents_rerecord():
    """지운 🚫 미매수 1건은 `record_missed` 반복·로그 백필로 다시 생기지 않는다."""
    fresh()
    J.record_missed("paper", "000401", "paper_no_cash", cand={"name": "못산종목"},
                    price=50000, at=dt.datetime.combine(TODAY, dt.time(9, 40), tzinfo=KST))
    rows = J.missed_of_day(TODAY.isoformat(), mode="sim")
    assert len(rows) == 1, rows
    mid = rows[0]["id"]
    assert J.delete_items(TODAY.strftime("%Y-%m"), missed_ids=[mid])["missed"] == 1
    assert J.missed_of_day(TODAY.isoformat(), mode="sim") == []
    assert read_month()["deleted"] == ["missed:" + mid], read_month()["deleted"]
    # 같은 종목·사유가 다시 잡혀도 되살아나지 않는다
    J.record_missed("paper", "000401", "paper_no_cash", cand={"name": "못산종목"},
                    price=50000, at=dt.datetime.combine(TODAY, dt.time(10, 10), tzinfo=KST))
    assert J.missed_of_day(TODAY.isoformat(), mode="sim") == []
    trader._log("skip", code="000401", name="못산종목", qty=0, price=50000,
                why="예수금 부족", mode="paper", t="10:20:00")
    J._last_sync = 0.0
    J.sync_from_trader(force=True)
    assert J.missed_of_day(TODAY.isoformat(), mode="sim") == []
    assert J.calendar(month=TODAY.strftime("%Y-%m"), mode="sim")["missed_total"] == 0
    # 지우지 않은 미매수는 그대로 남는다(삭제가 다른 기록을 건드리지 않는다)
    J.record_missed("paper", "000402", "unit_over_cap", cand={"name": "비싼종목"}, price=900000)
    assert [r["code"] for r in J.missed_of_day(TODAY.isoformat(), mode="sim")] == ["000402"]
    print("  ✓ 🗑️ 미매수 삭제 — 반복 기록·로그 백필 모두 막고, 다른 기록은 그대로")


def test_delete_other_month_and_not_found():
    """다른 달에 있는 기록도 id 로 지운다 — 화면 달과 진입한 달이 달라도 된다. 없는 id 는 not_found."""
    fresh()
    pos, base = closed_trade("000501", 10000, 10700, days_ago=32)      # 지난달 매수
    month = base.strftime("%Y-%m")
    assert month != TODAY.strftime("%Y-%m"), (month, TODAY)
    rid = [r for r in _month_doc(month)["trades"] if r["code"] == "000501"][0]["id"]
    out = J.delete_items(TODAY.strftime("%Y-%m"), trade_ids=[rid, "없는|id"])
    assert out["ok"] is True and out["trade"] == 1, out
    assert out["not_found"] == ["trade:없는|id"], out
    assert _month_doc(month)["trades"] == []
    assert _month_doc(month)["deleted"] == ["trade:" + rid]
    assert J.delete_items("2026-13")["ok"] is False
    assert J.delete_items(TODAY.strftime("%Y-%m"))["ok"] is False
    print("  ✓ 다른 달 파일에서도 삭제 · 없는 id 는 not_found · 형식 오류는 거절")


def _month_doc(month):
    p = os.path.join(os.environ["DATA_DIR"], "trade_journal", month + ".json")
    with open(p, encoding="utf-8") as f:
        return json.load(f)


# ==================== 13) 🐞 긴급 청산 뒤 점수판 `보유 1` 잔존 — 보유/청산 동기화
def test_emergency_flatten_closes_scoreboard():
    """🚨 긴급 전체 청산(14:49 실서버 재현) → 점수판도 `청산 1 · 보유 0`·익절·승률로 바로 바뀐다."""
    fresh(budget_per_stock=100000, max_positions=2)
    c = cand(code="000601", name="한진칼", chg=1.5)
    c["rank"] = 5
    hooks(cands=[c], res=ultra_res(price=61200, prev_close=60000), price=61200)
    trader.set_enabled(True)
    assert len(trader._buy_pass(at(9, 30))) == 1
    sb = J.scoreboard(mode="sim")
    assert sb["summary"]["open"] == 1 and sb["summary"]["closed"] == 0, sb["summary"]
    trader._price_fn = lambda code, market=None: 65484          # +7% 매도 체결
    out = trader.flatten(reason="🚨 긴급 전체 청산")
    assert out["ok"] and out["left"] == 0 and len(out["sold"]) == 1, out
    J._last_sync = 0.0
    sb = J.scoreboard(mode="sim")
    s = sb["summary"]
    assert s["open"] == 0 and s["closed"] == 1 and s["trades"] == 1, s
    assert s["w"] == 1 and s["l"] == 0 and s["win_rate"] == 100.0, s
    assert s["avg_pct"] == 7.0, s
    pair_row = [r for r in sb["entry"] if r["dim"] == "pair"][0]
    assert pair_row["open_cnt"] == 0 and pair_row["n"] == 1, pair_row
    assert pair_row["w"] == 1 and pair_row["total_entries"] == 1, pair_row
    assert pair_row["win_rate"] == 100.0 and pair_row["avg_pct"] == 7.0, pair_row
    ex = {r["key"]: r for r in sb["exit"]}
    assert ex["reason:manual"]["n"] == 1, ex                 # 🚨 긴급 청산 사유로 잡힌다
    cal = J.calendar(month=TODAY.strftime("%Y-%m"), mode="sim")
    assert cal["summary"]["open"] == 0 and cal["summary"]["closed"] == 1, cal["summary"]
    dd = J.day_detail(TODAY.isoformat(), mode="sim")
    assert dd["trades"][0]["status"] == "closed" and dd["trades"][0]["exit_chips"], dd["trades"][0]
    print("  ✓ 🚨 긴급 청산 → 점수판 `진입 1 · 보유 0 · 청산 1 · 익절 1` · 달력·카드도 청산")


def test_scoreboard_heals_stuck_open_status():
    """파일에 `status:"open"` 으로 어긋나 저장돼 있어도(전량 청산 이벤트) 화면·점수판은 청산으로 센다."""
    fresh()
    pos, base = closed_trade("000701", 10000, 10700, days_ago=0)
    p = os.path.join(os.environ["DATA_DIR"], "trade_journal", TODAY.strftime("%Y-%m") + ".json")
    doc = _month_doc(TODAY.strftime("%Y-%m"))
    assert doc["trades"][0]["status"] == "closed"
    doc["trades"][0]["status"] = "open"                      # 예전 코드가 남긴 어긋난 상태
    doc["trades"][0]["exit"]["qty"] = 10
    with open(p, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False)
    J._last_sync = 0.0
    sb = J.scoreboard(mode="sim")
    assert sb["summary"]["open"] == 0 and sb["summary"]["closed"] == 1, sb["summary"]
    assert sb["summary"]["w"] == 1, sb["summary"]
    assert J.day_detail(TODAY.isoformat(), mode="sim")["trades"][0]["status"] == "closed"
    cal = J.calendar(month=TODAY.strftime("%Y-%m"), mode="sim")
    assert cal["total_open"] == 0, cal
    assert cal["days"][TODAY.isoformat()]["open"] == 0, cal["days"]
    # 이벤트 목록 없이 집계 `exit` 만 있는 옛 기록도 매도 수량으로 판단한다
    doc["trades"][0]["exits"] = []
    with open(p, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False)
    J._last_sync = 0.0
    assert J.scoreboard(mode="sim")["summary"]["open"] == 0
    assert J.scoreboard(mode="sim")["summary"]["closed"] == 1
    print("  ✓ 어긋난 `status:open` + 전량 청산 이벤트 → 보유 0 · 청산 1 로 치유(집계 `exit` 만 있어도)")


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    print(f"📅 매매 복기 테스트 {len(fns)}개")
    for fn in fns:
        print(f"\n▶ {fn.__name__}")
        fn()
    print("\n✅ 전부 통과")
