"""💾 매일 1분봉 자동 누적(`minute_archive.py`) · 서버 여유량(`monitor.system`) 단위 테스트.

검증 항목
 1) 당일 필터링 — `ka10080 {code}_AL` 에 섞인 어제 봉은 버리고 그 날짜(KST) 봉만 저장
 2) gzip 파일 읽기 — `{DATA_DIR}/min1_archive/{YYYY}/{YYYY-MM-DD}.jsonl.gz` 한 줄 = 코드 + 봉 배열
 3) 실패 종목은 건너뛰고 계속 · API 호출 사이 0.25초 간격 · 요약(종목·봉·KB)
 4) 1일 1회 중복 방지 — `.done` 마커가 있으면 다시 돌지 않는다(API 호출 0)
 5) 디스크 여유 500MB 미만이면 즉시 중단 — 파일·마커 없음 · API 호출 0
 6) 유니버스가 비면 ka10032(코스피 100 + 코스닥 100) 폴백 · 당일 보유/거래 코드 합치기
 7) trader 20:05~20:30 창(평일만) · 이미 완료된 날은 스케줄러가 건너뜀
 8) monitor `/api/monitor` 응답의 `system` 필드(메모리·스왑·디스크·아카이브 일수·MB)

실행:  python3 tests/test_minute_archive.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import collections
import datetime as dt
import gzip
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("RADAR_AUTH", "off")
os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-march-test-"))

import minute_archive  # noqa: E402
import monitor  # noqa: E402
import server  # noqa: E402
import trader  # noqa: E402

KST = dt.timezone(dt.timedelta(hours=9))
DAY = "2026-12-18"                       # 금요일
NOW = dt.datetime(2026, 12, 18, 20, 5, tzinfo=KST)
CLIENT = server.app.test_client()


def _fresh_data():
    d = tempfile.mkdtemp(prefix="radar-march-")
    os.environ["DATA_DIR"] = d
    os.environ.pop(monitor.TOKEN_ENV, None)
    trader.reload()             # 이전 테스트의 보유·로그·유니버스가 새지 않게
    return d


def _free_du(free_bytes):
    return collections.namedtuple("usage", "total used free")(free_bytes * 4, 0, free_bytes)


def _ts(day=DAY, hh=9, mm=0, ss=0):
    y, m, dd = (int(x) for x in day.split("-"))
    return int(dt.datetime(y, m, dd, hh, mm, ss, tzinfo=KST).timestamp())


def _row(ts, o=100, h=110, l=90, c=105, v=1000):
    """ka10080 응답 한 행(최신순으로 넣는다)."""
    tm = dt.datetime.fromtimestamp(ts, KST).strftime("%Y%m%d%H%M%S")
    return {"cntr_tm": tm, "open_pric": str(o), "high_pric": str(h),
            "low_pric": str(l), "cur_prc": str(c), "trde_qty": str(v)}


class FakeClient:
    """네트워크 없는 클라이언트 대역 — `chart_pages`(ka10080) · `top_trading_value`(ka10032)."""

    def __init__(self, rows_by_code=None, fail=()):
        self.rows = dict(rows_by_code or {})
        self.fail = set(fail)
        self.chart_calls = []
        self.top_calls = []
        self.app_key = "fake"
        self.secret_key = "fake"

    def chart_pages(self, payload, pages):
        code = str(payload.get("stk_cd") or "").split("_")[0]
        self.chart_calls.append(str(payload.get("stk_cd")))
        if code in self.fail:
            raise RuntimeError("fake-api-error")
        # ka10080 은 최신순 — 대역도 최신순으로 돌려준다
        return sorted(self.rows.get(code) or [], key=lambda r: r["cntr_tm"], reverse=True)

    def top_trading_value(self, limit=200, mrkt_tp="000"):
        self.top_calls.append((int(limit), str(mrkt_tp)))
        if mrkt_tp == "001":
            return [{"code": f"{i:06d}", "name": f"코스피{i}"} for i in range(1, 101)]
        if mrkt_tp == "101":
            return [{"code": f"{i:06d}", "name": f"코스닥{i}"} for i in range(101, 201)]
        return []


def _patch_universe(codes, day=DAY):
    """trader.ws_universe_codes 를 잠시 바꿔 끼운다 — 원래 것을 돌려준다(복원용)."""
    old = trader.ws_universe_codes
    trader.ws_universe_codes = lambda d=None, _c=list(codes), _day=day: \
        list(_c) if (d is None or str(d)[:10] == _day) else []
    return old


def _restore_universe(old):
    trader.ws_universe_codes = old


def _no_sleep(store):
    def fn(sec):
        store.append(sec)
    return fn


# ------------------------------------------------------------------ 1) 당일 필터 · gzip
def test_same_day_filter_and_gzip_file():
    _fresh_data()
    old = _patch_universe(["005930", "000660", "035720"])
    try:
        rows = {
            "005930": [
                _row(_ts(DAY, 8, 1), c=100),            # 프리마켓 — 당일이라 포함
                _row(_ts(DAY, 9, 0), c=101),
                _row(_ts(DAY, 15, 19), c=102),
                _row(_ts(DAY, 20, 0), c=103),           # 애프터마켓 끝 — 당일이라 포함
                _row(_ts("2026-12-17", 15, 0), c=99),   # 어제 — 버려야 한다
                _row(_ts("2026-12-17", 9, 0), c=98),
            ],
            # 000660 은 API 오류 — 건너뛰고 계속
            "035720": [
                _row(_ts(DAY, 9, 1), c=200, v=10),
                _row(_ts(DAY, 9, 1), c=201, v=50),      # 같은 분 중복 — 큰 거래량(최종)만
                _row(_ts("2026-12-17", 14, 30), c=190),
            ],
        }
        fc = FakeClient(rows, fail={"000660"})
        sleeps = []
        res = minute_archive.run_daily_archive(now=NOW, client=fc, day=DAY,
                                               sleep_fn=_no_sleep(sleeps),
                                               disk_fn=lambda p: _free_du(2 * 1024 ** 3))
        assert res["ok"] is True and res["skipped"] == "", res
        assert res["saved"] == 2 and res["failed"] == 1, res
        assert res["codes"] == 3 and res["bars"] == 5, res
        assert res["source"] == "ws_feed", res
        assert res["file_bytes"] > 0 and res["file_kb"] >= 0, res
        # 종목 3개 → 호출 사이 대기 2번, 모두 0.25초
        assert len(sleeps) == 2 and all(abs(s - minute_archive.RATE_GAP_S) < 1e-9 for s in sleeps), sleeps

        path = minute_archive.archive_path(DAY)
        assert path == os.path.join(os.environ["DATA_DIR"], "min1_archive", "2026", "2026-12-18.jsonl.gz"), path
        assert os.path.isfile(path) and os.path.isfile(minute_archive.done_path(DAY))
        assert minute_archive.is_done(DAY) is True

        # gzip 파일 직접 읽기 검증
        with gzip.open(path, "rt", encoding="utf-8") as f:
            recs = [json.loads(line) for line in f if line.strip()]
        by = {r["code"]: r for r in recs}
        assert set(by) == {"005930", "035720"}, by.keys()
        b1 = by["005930"]["bars"]
        assert len(b1) == 4, b1
        assert [row[0] for row in b1] == sorted(row[0] for row in b1), "오름차순이어야 한다"
        for row in b1:
            assert len(row) == 6 and isinstance(row[0], int), row
            assert dt.datetime.fromtimestamp(row[0], KST).strftime("%Y-%m-%d") == DAY, row
        assert b1[0][1:] == [100, 110, 90, 100, 1000], b1[0]
        # 035720 — 같은 분 중복은 하나만(거래량 큰 쪽), 어제 봉 제외
        b2 = by["035720"]["bars"]
        assert len(b2) == 1 and b2[0][4] == 201 and b2[0][5] == 50, b2
        # 파일·한 줄 기록은 minute_archive.read_records 로도 읽힌다
        assert [r["code"] for r in minute_archive.read_records(DAY)] == ["005930", "035720"]

        # 2) 1일 1회 중복 방지 — 두 번째 실행은 API 호출 0
        fc2 = FakeClient(rows)
        res2 = minute_archive.run_daily_archive(now=NOW, client=fc2, day=DAY,
                                                sleep_fn=_no_sleep([]),
                                                disk_fn=lambda p: _free_du(2 * 1024 ** 3))
        assert res2["ok"] is True and res2["skipped"] == "already_done", res2
        assert fc2.chart_calls == [], fc2.chart_calls
        # 파일은 그대로(덮어쓰지 않는다)
        assert os.path.getsize(path) == res["file_bytes"]
    finally:
        _restore_universe(old)
    print("  ✓ 당일 필터링 · gzip 읽기 · 실패 종목 건너뛰기 · 0.25초 간격 · 1일 1회 중복 방지")


# ------------------------------------------------------------------ 3) 디스크 500MB 미만 중단
def test_low_disk_stops_immediately():
    _fresh_data()
    old = _patch_universe(["005930"])
    try:
        fc = FakeClient({"005930": [_row(_ts(DAY, 9, 0))]})
        # 여유 499MB < 500MB
        res = minute_archive.run_daily_archive(now=NOW, client=fc, day=DAY,
                                               sleep_fn=_no_sleep([]),
                                               disk_fn=lambda p: _free_du(499 * 1024 ** 2))
        assert res["ok"] is False and res["skipped"] == "low_disk", res
        assert res["disk_free_mb"] == 499, res
        assert fc.chart_calls == [], "디스크 부족이면 API 를 부르지 않는다"
        assert not os.path.exists(minute_archive.archive_path(DAY))
        assert not os.path.exists(minute_archive.done_path(DAY))
        # 정확히 500MB 는 통과, 499.99MB 는 중단
        small = minute_archive.run_daily_archive(now=NOW, client=fc, day=DAY,
                                                 sleep_fn=_no_sleep([]),
                                                 disk_fn=lambda p: _free_du(minute_archive.MIN_FREE_BYTES - 1))
        assert small["skipped"] == "low_disk", small
        assert fc.chart_calls == [], fc.chart_calls
    finally:
        _restore_universe(old)
    print("  ✓ 디스크 여유 500MB 미만이면 즉시 중단 — API 호출 0 · 파일 없음")


# ------------------------------------------------------------------ 4) 유니버스 폴백 + 보유/거래 코드
def test_fallback_ka10032_and_trader_extra_codes():
    _fresh_data()
    old = _patch_universe([])                  # 서버 재시작 등으로 유니버스 비어 있음
    old_state = trader._state
    day_log = [{"day": DAY, "side": "buy", "code": "068270", "name": "셀트리온"},
               {"day": "2026-12-17", "side": "buy", "code": "999999", "name": "어제종목"}]
    try:
        trader._state = lambda: {"positions": [{"code": "005380", "name": "현대차"}],
                                 "log": day_log, "cb_pending": []}
        rows = {
            "000001": [_row(_ts(DAY, 9, 0))],
            "005380": [_row(_ts(DAY, 9, 5)), _row(_ts(DAY, 9, 6))],
            "068270": [_row(_ts(DAY, 10, 0))],
            "999999": [_row(_ts("2026-12-17", 10, 0))],   # 어제 로그 종목 — 오늘 봉 없음
        }
        fc = FakeClient(rows)
        res = minute_archive.run_daily_archive(now=NOW, client=fc, day=DAY,
                                               sleep_fn=_no_sleep([]),
                                               disk_fn=lambda p: _free_du(2 * 1024 ** 3))
        assert res["ok"] is True and res["source"] == "ka10032", res
        assert fc.top_calls == [(100, "001"), (100, "101")], fc.top_calls
        # 코스피 100 + 코스닥 100 = 200 + 보유(005380) + 당일 거래(068270) = 202
        assert res["codes"] == 202, res
        assert "000101" in [c.split("_")[0] for c in fc.chart_calls], "코스닥 100 포함"
        recs = {r["code"]: r for r in minute_archive.read_records(DAY)}
        assert set(recs) == {"000001", "005380", "068270"}, recs.keys()
        assert recs["068270"]["name"] == "셀트리온" and recs["005380"]["name"] == "현대차"
        assert "999999" not in recs
    finally:
        trader._state = old_state
        _restore_universe(old)
    print("  ✓ 유니버스 폴백 ka10032(코스피100+코스닥100) · 당일 보유/거래 코드 합치기")


# ------------------------------------------------------------------ 5) trader 20:05 창 스케줄러
def test_trader_archive_window_and_skip_done():
    _fresh_data()
    # 평일 20:05~20:30 만
    assert trader.archive_window_due(NOW) is True
    assert trader.archive_window_due(dt.datetime(2026, 12, 18, 20, 30, 59, tzinfo=KST)) is True
    assert trader.archive_window_due(dt.datetime(2026, 12, 18, 20, 4, 59, tzinfo=KST)) is False
    assert trader.archive_window_due(dt.datetime(2026, 12, 18, 20, 31, tzinfo=KST)) is False
    assert trader.archive_window_due(dt.datetime(2026, 12, 18, 9, 0, tzinfo=KST)) is False
    assert trader.archive_window_due(dt.datetime(2026, 12, 19, 20, 10, tzinfo=KST)) is False  # 토요일
    assert trader.archive_window_due(dt.datetime(2026, 12, 20, 20, 10, tzinfo=KST)) is False  # 일요일

    # 이미 완료된 날(.done)이면 스케줄러가 건너뛴다(스레드 실행 없음)
    os.makedirs(os.path.dirname(minute_archive.done_path(DAY)), exist_ok=True)
    with open(minute_archive.done_path(DAY), "w", encoding="utf-8") as f:
        json.dump({"ok": True, "day": DAY, "saved": 1}, f)
    saved = dict(trader._archive_sched)
    try:
        trader._archive_sched.update({"last_day": "", "attempt_at": 0.0, "running": False})
        ran = trader.archive_scheduler_tick(NOW)
        assert ran is False, "완료된 날은 새 스레드를 띄우지 않는다"
        assert trader._archive_sched["last_day"] == DAY
        assert trader._archive_sched["running"] is False
        # 창 밖(20:04)도 False
        trader._archive_sched.update({"last_day": "", "attempt_at": 0.0})
        assert trader.archive_scheduler_tick(dt.datetime(2026, 12, 18, 20, 4, tzinfo=KST)) is False
    finally:
        trader._archive_sched.clear()
        trader._archive_sched.update(saved)
    # 주말 날짜는 run_daily_archive 자체도 건너뛴다
    wk = minute_archive.run_daily_archive(now=dt.datetime(2026, 12, 19, 20, 5, tzinfo=KST),
                                          client=FakeClient(), day="2026-12-19")
    assert wk["ok"] is True and wk["skipped"] == "weekend", wk
    print("  ✓ trader 20:05~20:30(평일만) 창 · 완료된 날·주말은 건너뜀")


# ------------------------------------------------------------------ 5b) 스케줄러가 별도 스레드로 실행
import threading  # noqa: E402
import time as _time  # noqa: E402


def test_trader_archive_scheduler_runs_in_thread():
    _fresh_data()
    saved = dict(trader._archive_sched)
    old_factory = trader._client_factory
    old_run = minute_archive.run_daily_archive
    calls, evt = [], threading.Event()

    def fake_run(now=None, **kw):
        calls.append(now)
        evt.set()
        return {"ok": True, "day": DAY, "skipped": ""}

    try:
        trader._client_factory = lambda: FakeClient()      # 키움 키가 설정된 상태(대역)
        minute_archive.run_daily_archive = fake_run
        trader._archive_sched.update({"last_day": "", "attempt_at": 0.0, "running": False})
        assert trader.archive_scheduler_tick(NOW) is True
        assert evt.wait(2.0), "별도 스레드에서 돌아야 한다"
        for _ in range(100):
            if not trader._archive_sched.get("running") and trader._archive_sched.get("last_day") == DAY:
                break
            _time.sleep(0.01)
        assert trader._archive_sched["last_day"] == DAY, trader._archive_sched
        assert calls and calls[0].strftime("%Y-%m-%d %H:%M") == "2026-12-18 20:05", calls
        # 같은 날 다시는 안 돈다(1일 1회)
        trader._archive_sched["attempt_at"] = 0.0
        assert trader.archive_scheduler_tick(NOW) is False
        # 키가 없으면(빈 app_key) 돌지 않는다
        trader._archive_sched.update({"last_day": "", "attempt_at": 0.0, "running": False})
        fc_nokey = FakeClient()
        fc_nokey.app_key = ""
        trader._client_factory = lambda: fc_nokey
        assert trader.archive_scheduler_tick(NOW) is False
    finally:
        minute_archive.run_daily_archive = old_run
        trader._client_factory = old_factory
        trader._archive_sched.clear()
        trader._archive_sched.update(saved)
    print("  ✓ 스케줄러가 별도 데몬 스레드로 1회 실행 · 같은 날 재실행 없음 · 키 없으면 안 돎")


# ------------------------------------------------------------------ 7) 배포 목록(install.sh)
def test_install_sh_includes_minute_archive():
    """install.sh 가 `minute_archive.py` 를 받아야 실서버에서 아카이브가 돈다."""
    with open(os.path.join(ROOT, "install.sh"), encoding="utf-8") as f:
        line = [ln for ln in f.read().splitlines() if ln.startswith("FILES=")][0]
    assert "minute_archive.py" in line.split(), line
    print("  ✓ install.sh FILES 에 minute_archive.py 포함")


# ------------------------------------------------------------------ 6) monitor.py system 필드
def test_monitor_system_field():
    d = _fresh_data()
    # 아카이브 파일 2개(12-18 · 12-17)를 실제로 만들어 archive_days=2, archive_mb>0
    import random
    rnd = random.Random(7)
    total_bytes = 0
    for day in ("2026-12-18", "2026-12-17"):
        p = minute_archive.archive_path(day)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        bars = [[_ts(day, 9, 0) + i * 60, rnd.randint(1, 10 ** 6), rnd.randint(1, 10 ** 6),
                 rnd.randint(1, 10 ** 6), rnd.randint(1, 10 ** 6), rnd.randint(1, 10 ** 6)]
                for i in range(4000)]
        with gzip.open(p, "wt", encoding="utf-8") as f:
            f.write(json.dumps({"code": "005930", "name": "삼성전자", "bars": bars}) + "\n")
        total_bytes += os.path.getsize(p)
    old_mi = monitor._meminfo
    try:
        monitor._meminfo = lambda: {"MemTotal": 524288.0, "MemAvailable": 262144.0,
                                    "MemFree": 100000.0, "SwapFree": 1048576.0}
        sy = monitor.system_stats()
        assert sy["mem_total_mb"] == 512 and sy["mem_avail_mb"] == 256, sy
        assert sy["swap_free_mb"] == 1024, sy
        assert isinstance(sy["disk_free_mb"], int) and sy["disk_free_mb"] > 0, sy
        assert sy["archive_days"] == 2, sy
        assert sy["archive_mb"] > 0, sy
        assert sy["archive_mb"] == round(total_bytes / (1024 * 1024), 2), (sy, total_bytes)
        assert set(sy) == {"mem_total_mb", "mem_avail_mb", "swap_free_mb",
                           "disk_free_mb", "archive_days", "archive_mb"}, sy
        # MemAvailable 이 없으면 MemFree 로 대체
        monitor._meminfo = lambda: {"MemTotal": 524288.0, "MemFree": 131072.0}
        sy2 = monitor.system_stats()
        assert sy2["mem_avail_mb"] == 128 and sy2["swap_free_mb"] == 0, sy2
    finally:
        monitor._meminfo = old_mi

    # 실제 /proc/meminfo 가 있으면(리눅스) 파싱값이 양수여야 한다
    real = monitor._meminfo()
    if os.path.exists("/proc/meminfo"):
        assert real.get("MemTotal", 0) > 0 and real.get("MemAvailable") is not None, real

    # /api/monitor 응답에 system 이 들어 있고 기존 필드도 그대로다
    trader.reload()
    tok = monitor.token()
    r = CLIENT.get("/api/monitor", headers={"X-Monitor-Key": tok})
    assert r.status_code == 200, r.get_json()
    body = r.get_json()
    assert "system" in body and isinstance(body["system"], dict), body.keys()
    for k in ("mem_total_mb", "mem_avail_mb", "swap_free_mb",
              "disk_free_mb", "archive_days", "archive_mb"):
        assert k in body["system"] and isinstance(body["system"][k], (int, float)), (k, body["system"])
    # 기존 응답 모양 유지
    for k in ("ok", "version", "commit", "uptime_s", "ws_connected", "trader",
              "recent_errors", "recent_trades"):
        assert k in body, k
    assert body["system"]["archive_days"] == 2, body["system"]
    # 비밀값은 여전히 없다
    txt = json.dumps(body, ensure_ascii=False).lower()
    for bad in ("appkey", "app_key", "secretkey", "secret_key", "pin_hash", "password"):
        assert bad not in txt, bad
    print("  ✓ monitor `system` 필드(메모리·스왑·디스크·아카이브 일수·MB) · 기존 응답 호환")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in tests:
        print(f"\n▶ {fn.__name__}")
        fn()
    print(f"\n✅ {len(tests)}개 통과")
