"""⏰ 매일 08:01·09:01 정시 200종목 풀 자동 새로고침 — 대기 시간 계산·중복 방지 테스트.

왜: `_ws_boot_loop()` 가 `wait(600)` 고정이라, 밤새 켜 두고 07:59 에 프리로드하면
    **08:09 에야** 새날 순위를 받기 시작했다(장 시작 09:00 직전 51분을 옛 순위로 감시).
    이제 다음 깨어날 시각은 **10분 간격과 다음 정시 슬롯(평일 08:01:00·09:01:00) 중
    더 빠른 쪽**이고, 슬롯은 날짜별로 한 번만 돈다. 주말(토·일)엔 슬롯이 없다.

검증 항목
 1) 다음 슬롯까지 남은 초 — 07:59 → 120초 · 08:00:30 → 30초 · 09:30 → 다음 평일 08:01
 2) 주말 — 토·일 08:00 은 슬롯 없음, 다음 슬롯은 월요일 08:01
 3) 대기 초 = min(10분, 다음 슬롯까지) — 07:59 는 120초(600 아님), 12:00 은 600초
    못 채웠으면(loaded=False) 1분 재시도가 기준
 4) 슬롯 판정 — 08:01:00 은 "08:01", 오늘 이미 돌았으면 None, 유예(5분) 넘으면 None
 5) 루프 전체 — 07:59 부팅 시 **08:01:00 에 풀 갱신**(08:09 아님) · 09:01:00 도 한 번
    각 슬롯은 하루 한 번(스레드가 다시 떠도 중복 실행 없음)

실행:  python3 tests/test_boot_schedule.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-sched-"))
os.environ.setdefault("RADAR_AUTH", "off")
os.environ["KIWOOM_API_GAP"] = "0.05"

import engine  # noqa: E402
import trader  # noqa: E402

KST = engine.KST
trader.AUTOLOOP = False
trader.WS_AUTOSTART = False


def h(*args):
    """2026-12-14(월) 기준 시각 — 테스트 가독용."""
    return dt.datetime(2026, 12, *args, tzinfo=KST)


def day(year, month, date, hour, minute, second=0):
    return dt.datetime(year, month, date, hour, minute, second, tzinfo=KST)


# ------------------------------------------------------------------ 1) 슬롯까지 남은 초
def test_seconds_to_next_slot_weekday():
    assert trader.WS_SLOTS == ("08:01", "09:01")
    assert trader.ws_seconds_to_next_slot(h(14, 7, 59)) == 120.0        # 08:01 까지 2분
    assert trader.ws_seconds_to_next_slot(h(14, 8, 0, 30)) == 30.0
    assert trader.ws_seconds_to_next_slot(h(14, 8, 1)) == 3600.0        # 08:01 정각 → 09:01
    assert trader.ws_seconds_to_next_slot(h(14, 9, 30)) == 24 * 3600 - 89 * 60   # 다음날 08:01
    print("  ✓ 다음 슬롯까지 남은 초 — 07:59 → 120초 · 08:01 → 09:01 · 09:30 → 다음날")


def test_weekend_has_no_slot():
    sat = day(2026, 12, 12, 8, 0)              # 토
    sun = day(2026, 12, 13, 9, 1)              # 일
    mon = day(2026, 12, 14, 8, 1)              # 월
    assert sat.weekday() == 5 and sun.weekday() == 6
    assert trader.ws_due_slot(sat) is None
    assert trader.ws_due_slot(sat + dt.timedelta(minutes=1, seconds=1)) is None
    assert trader.ws_due_slot(sun + dt.timedelta(seconds=30)) is None
    assert trader.ws_seconds_to_next_slot(sat) == (mon - sat).total_seconds()   # 48h + 1분
    assert trader.ws_seconds_to_next_slot(sat + dt.timedelta(minutes=1)) == (mon - sat - dt.timedelta(minutes=1)).total_seconds()
    fri_night = day(2026, 12, 18, 9, 30)       # 금 09:30 → 월 08:01
    assert trader.ws_seconds_to_next_slot(fri_night) == (day(2026, 12, 21, 8, 1) - fri_night).total_seconds()
    print("  ✓ 주말 — 슬롯 없음 · 토 08:00 → 월 08:01 · 금 09:30 → 월 08:01")


# ------------------------------------------------------------------ 2) 대기 = min(간격, 슬롯)
def test_wait_is_min_of_interval_and_slot():
    assert trader.WS_POOL_INTERVAL_S == 600.0
    assert trader.ws_next_wait(h(14, 7, 59)) == 120.0            # 10분이 아니라 08:01 에 깬다
    assert trader.ws_next_wait(h(14, 7, 59), loaded=False) == 60.0   # 못 채웠으면 1분 재시도
    assert trader.ws_next_wait(h(14, 8, 0, 30), loaded=False) == 30.0  # 슬롯이 더 가까우면 슬롯
    assert trader.ws_next_wait(h(14, 12, 0)) == 600.0            # 장중엔 기존 10분 그대로
    assert trader.ws_next_wait(h(14, 8, 55)) == 360.0            # 09:01 까지 6분 < 10분
    assert trader.ws_next_wait(day(2026, 12, 12, 8, 0)) == 600.0  # 주말은 슬롯 없이 10분
    assert trader.ws_next_wait(h(14, 8, 1)) >= 0.05               # 0초 대기(바쁜 루프) 없음
    print("  ✓ 대기 = min(10분, 다음 슬롯) — 07:59 → 120초 · 08:55 → 360초 · 12:00 → 600초")


# ------------------------------------------------------------------ 3) 슬롯 판정·중복
def test_due_slot_and_dedup():
    assert trader.ws_due_slot(h(14, 8, 1)) == "08:01"
    assert trader.ws_due_slot(h(14, 8, 1, 1)) == "08:01"          # 1초 늦게 깨어나도
    assert trader.ws_due_slot(h(14, 8, 6)) == "08:01"             # 유예(5분) 안

    key = trader.ws_slot_key(h(14, 8, 1), "08:01")
    assert key == "2026-12-14 08:01"
    assert trader.ws_due_slot(h(14, 8, 1), {key}) is None          # 오늘 이미 돌았다
    assert trader.ws_due_slot(h(14, 9, 1), {key}) == "09:01"       # 다른 슬롯은 따로
    assert trader.ws_due_slot(h(14, 7, 59)) is None               # 아직 안 온 슬롯
    assert trader.ws_due_slot(h(14, 8, 30)) is None               # 유예 넘게 지난 슬롯은 건너뛴다
    print("  ✓ 슬롯 판정 — 08:01·09:01 각각 한 번 · 유예 5분 · 지난 슬롯 따라잡기 없음")


def test_mark_passed_covers_only_finished_slots():
    """10분 간격이 슬롯 시각을 지나 끝나면 그 슬롯은 채운 것으로 보고 다시 돌지 않는다."""
    done = set()
    trader.ws_mark_passed(done, h(14, 7, 59))
    assert done == set()                                        # 08:01 전 — 아직 아무것도 아님
    trader.ws_mark_passed(done, h(14, 8, 1))
    assert done == {"2026-12-14 08:01"}                         # 08:01 정각에 끝난 갱신 = 슬롯 충족
    assert trader.ws_due_slot(h(14, 8, 1), done) is None
    trader.ws_mark_passed(done, h(14, 9, 2))
    assert done == {"2026-12-14 08:01", "2026-12-14 09:01"}
    trader.ws_mark_passed(done, day(2026, 12, 12, 10, 0))        # 토요일 — 아무것도 안 찍는다
    assert len(done) == 2
    print("  ✓ 갱신이 슬롯을 지나 끝나면 그 슬롯은 채운 것 — 주말엔 안 찍는다")


def test_slot_preload_keeps_watching_and_loads_only_new():
    """슬롯 풀 갱신은 감시를 끊지 않는다 — 이미 받은 종목은 건너뛰고 새로 든 종목만 받는다."""
    import ws_feed                              # 스레드·네트워크 없이 메모리 저장소만

    def bars():
        return [{"t": i, "o": 100, "h": 101, "l": 99, "c": 100, "v": 10} for i in range(30)]

    feed = ws_feed.Feed()
    old = ["%06d" % i for i in range(1, 4)]        # 예전부터 감시하던 종목
    new = ["%06d" % i for i in range(4, 6)]        # 아침에 새로 순위에 든 종목
    for c in old:
        feed.seed(c, "1", bars())
        feed.seed(c, "60", bars())
    assert all(feed.loaded(c) for c in old)

    rows = [{"code": c, "name": c, "market": "KOSPI", "chg": 1.0} for c in old + new]
    added = []

    def fake_load(code, market="KOSPI"):
        added.append(code)
        feed.seed(code, "1", bars())
        feed.seed(code, "60", bars())
        return True

    real = (trader._ws_feed_obj, trader._candidates_fn, trader._ws_load_code,
            trader._state)
    trader._ws_feed_obj = feed
    trader._candidates_fn = lambda: rows
    trader._ws_load_code = fake_load
    trader._state = lambda: {"enabled": True, "positions": []}
    try:
        n = trader._ws_preload(initial=False)
    finally:
        (trader._ws_feed_obj, trader._candidates_fn, trader._ws_load_code,
         trader._state) = real

    assert added == new, added                        # 옛 종목은 ka10080 다시 안 받는다
    assert sorted(feed.codes()) == sorted(old + new)  # 구독은 ‘옛 + 새’로 넓힌다(중단 없음)
    assert all(feed.loaded(c) for c in old + new)
    assert n == 5, n
    print("  ✓ 슬롯 갱신 — 옛 종목 감시 유지 · 새 종목만 과거 봉 받기")


def test_slots_reset_next_day():
    """어제 돌린 슬롯 키는 지워져 오늘 08:01 은 다시 열린다."""
    done = {trader.ws_slot_key(h(14, 8, 1), "08:01"),
            trader.ws_slot_key(h(14, 9, 1), "09:01")}
    trader.ws_prune_slots(done, h(14, 23, 0))
    assert len(done) == 2                                        # 같은 날은 그대로
    trader.ws_prune_slots(done, day(2026, 12, 15, 7, 50))         # 다음날 아침
    assert done == set()
    assert trader.ws_due_slot(day(2026, 12, 15, 8, 1), done) == "08:01"
    print("  ✓ 날짜가 바뀌면 슬롯 다시 열림")


# ------------------------------------------------------------------ 4) 루프 전체
class FakeClock:
    def __init__(self, start):
        self.now = start

    def __call__(self):
        return self.now


class FakeEvt:
    """`_stop_evt` 대역 — 대기한 만큼 가짜 시계를 앞으로 돌린다."""

    def __init__(self, clock, max_waits):
        self.clock = clock
        self.max_waits = max_waits
        self.waits = []

    def is_set(self):
        return len(self.waits) >= self.max_waits

    def set(self):
        pass

    def wait(self, secs):
        secs = float(secs)
        assert secs > 0, secs
        self.waits.append(round(secs, 3))
        self.clock.now += dt.timedelta(seconds=secs)
        return len(self.waits) >= self.max_waits


def _run_boot(start, max_waits=9, done=None):
    """가짜 시계로 `_ws_boot_loop()` 을 돌리고 (프리로드 시각들, 대기 초들) 을 돌려준다."""
    clock = FakeClock(start)
    evt = FakeEvt(clock, max_waits)
    calls = []

    def fake_preload(initial=False):
        calls.append(clock.now)
        return True

    real = (trader._now, trader._stop_evt, trader._ws_preload, trader._state,
            trader._ws_slots_done)
    trader._now = clock
    trader._stop_evt = evt
    trader._ws_preload = fake_preload
    trader._state = lambda: {"enabled": True}
    trader._ws_slots_done = set() if done is None else set(done)
    try:
        trader._ws_boot_loop()
    finally:
        (trader._now, trader._stop_evt, trader._ws_preload, trader._state,
         trader._ws_slots_done) = real
    return calls, evt.waits


def test_loop_refreshes_at_0801_and_0901():
    calls, waits = _run_boot(h(14, 7, 59), max_waits=9)
    stamps = [c.strftime("%H:%M:%S") for c in calls]
    assert stamps[0] == "07:59:00"                     # 부팅 프리로드
    assert waits[0] == 120.0                           # 10분(600)이 아니라 08:01 까지 2분
    assert stamps.count("08:01:00") == 1, stamps        # 08:01 정시 풀 갱신 — 같은 시각 재실행 없음
    assert "08:09:00" not in stamps, stamps             # 예전엔 08:09 에야 받았다
    assert stamps.count("09:01:00") == 1, stamps        # 09:01 정시도 한 번
    # 08:01 이후는 다시 10분 간격으로 돌아간다(08:11·08:21 …)
    assert "08:11:00" in stamps and "08:21:00" in stamps, stamps
    print("  ✓ 07:59 부팅 → 08:01·09:01 정시 갱신 (08:09 아님)")


def test_loop_no_double_slot_after_restart():
    """장중 재시작으로 그날 슬롯 시각을 정확히 다시 만나도 슬롯이 두 번 돌지 않는다."""
    done = {trader.ws_slot_key(h(14, 8, 1), "08:01")}
    calls, waits = _run_boot(h(14, 8, 0, 59), max_waits=3, done=done)
    stamps = [c.strftime("%H:%M:%S") for c in calls]
    assert waits[0] == 1.0                             # 슬롯 시각까지 1초
    assert stamps == ["08:00:59", "08:01:00", "08:11:00"], stamps
    print("  ✓ 재시작해도 그날 슬롯은 한 번 — 08:01 중복 없음")


def test_loop_slot_survives_long_preload_once():
    """프리로드가 슬롯 시각을 걸쳐 늦게 끝나도 슬롯은 딱 한 번만 더 돈다."""
    clock = FakeClock(h(14, 7, 58))
    evt = FakeEvt(clock, 4)
    calls, load_s = [], [240.0]                        # 첫 프리로드만 4분(200종목)

    def fake_preload(initial=False):
        calls.append(clock.now)
        if load_s:
            clock.now += dt.timedelta(seconds=load_s.pop())
        return True

    real = (trader._now, trader._stop_evt, trader._ws_preload, trader._state,
            trader._ws_slots_done)
    trader._now = clock
    trader._stop_evt = evt
    trader._ws_preload = fake_preload
    trader._state = lambda: {"enabled": True}
    trader._ws_slots_done = set()
    try:
        trader._ws_boot_loop()
    finally:
        (trader._now, trader._stop_evt, trader._ws_preload, trader._state,
         trader._ws_slots_done) = real
    stamps = [c.strftime("%H:%M:%S") for c in calls]
    assert stamps[:2] == ["07:58:00", "08:02:00"], stamps   # 07:58 → 4분 뒤 08:02: 슬롯 1회
    assert stamps.count("08:02:00") == 1, stamps           # 같은 슬롯 재실행 없음
    print("  ✓ 긴 프리로드가 08:01 을 걸쳐도 슬롯은 한 번만")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in tests:
        print("\n▶", fn.__name__)
        fn()
    print("\n✅ %d개 통과 (정시 슬롯 스케줄)" % len(tests))
