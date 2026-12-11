"""짝선 레이더 서버 — 스캔 모드(up3 / up3_top100 / top200) 단위 테스트.

네트워크 없이 get_up3 를 가짜로 바꿔 끼워 검증한다.

검증 항목
 1) up3_top100 = 등락률 +3% 목록 중 당일 거래대금 내림차순 **상위 100개**
 2) 100개 상한 · 정렬 · 거래대금 없는 옛 캐시는 강제 갱신
 3) 스캔 대상(scan_targets)과 /api/universe 가 같은 목록을 같은 순서로 준다
 4) 수익률 테스트 모드 검증에 up3_top100 이 들어 있고, 저장 파일 이름이 up3 와 겹치지 않는다

실행:  python3 tests/test_server_modes.py
"""

from __future__ import annotations

import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ["DATA_DIR"] = tempfile.mkdtemp(prefix="radar-test-")

os.environ.setdefault("RADAR_AUTH", "off")   # 🔐 입장 잠금은 테스트에서 끔(test_auth.py 만 켬)

import server  # noqa: E402


def fake_up3(n=130, with_tv=True):
    """+3% 이상 종목 n개. i가 클수록 거래대금이 작다 (code: 100000+i)."""
    stocks = []
    for i in range(n):
        s = {"code": f"{100000 + i:06d}", "name": f"종목{i}", "market": "KOSPI",
             "chg": round(10.0 - i * 0.05, 2), "price": 1000}
        if with_tv:
            s["tv"] = float((n - i) * 1_000_000_000)
        stocks.append(s)
    return {"ts": server.time.time(), "stocks": stocks, "date": "2026-12-10", "cached": False}


class PatchUp3:
    """server.get_up3 를 가짜로 바꾸고, 어떤 force 로 불렸는지 기록."""

    def __init__(self, payload, payload_forced=None):
        self.payload = payload
        self.payload_forced = payload_forced
        self.calls = []

    def __call__(self, force=False):
        self.calls.append(bool(force))
        return self.payload_forced if (force and self.payload_forced) else self.payload

    def __enter__(self):
        self.old = server.get_up3
        server.get_up3 = self
        return self

    def __exit__(self, *a):
        server.get_up3 = self.old


def reset_cache():
    for p in (server.UP3_TOP100_PATH, server.UP3_PATH):
        try:
            os.remove(p)
        except OSError:
            pass


def test_top100_selection():
    reset_cache()
    with PatchUp3(fake_up3(130)) as fe:
        u = server.get_up3_top100(force=True)
    codes = [s["code"] for s in u["stocks"]]
    assert len(codes) == 100, len(codes)                       # 100개 상한
    assert u["source"] == 130 and u["top_n"] == 100
    assert codes[0] == "100000" and codes[-1] == "100099"       # 거래대금 내림차순
    tvs = [s["tv"] for s in u["stocks"]]
    assert tvs == sorted(tvs, reverse=True)
    assert "100100" not in codes                                # 101번째부터는 빠짐
    assert len(fe.calls) == 1 and fe.calls[0] is True
    print("  ✓ up3_top100 = +3% 중 당일 거래대금 상위 100 (정렬·상한)")


def test_cache_and_stale_without_tv():
    reset_cache()
    with PatchUp3(fake_up3(120)):
        server.get_up3_top100(force=True)
    # 두 번째는 캐시에서 바로 (get_up3 를 부르지 않는다)
    with PatchUp3(fake_up3(120)) as fe2:
        u2 = server.get_up3_top100()
    assert fe2.calls == [] and u2.get("cached") is True
    assert len(u2["stocks"]) == 100

    # 거래대금(tv) 없는 옛 캐시 → 새로 받는다
    reset_cache()
    with PatchUp3(fake_up3(120, with_tv=False), fake_up3(120)) as fe3:
        u3 = server.get_up3_top100()
    assert fe3.calls == [False, True], fe3.calls
    assert u3["stocks"][0]["tv"] > 0 and len(u3["stocks"]) == 100
    print("  ✓ 10분 캐시 재사용 · 거래대금 없는 옛 캐시는 다시 받기")


def test_scan_targets_and_universe_api():
    reset_cache()
    with PatchUp3(fake_up3(130)):
        targets = server.scan_targets("up3_top100")
        c = server.app.test_client()
        r = c.get("/api/universe?mode=up3_top100")
    assert r.status_code == 200
    body = r.get_json()
    assert body["ok"] and body["mode"] == "up3_top100"
    assert body["count"] == 100 and body["top_n"] == 100 and body["source"] == 130
    assert [s["code"] for s in body["stocks"]] == [s["code"] for s in targets]
    assert [s["code"] for s in targets][:2] == ["100000", "100001"]
    assert set(targets[0]) == {"code", "name", "market"}
    print("  ✓ 스캔 대상과 /api/universe?mode=up3_top100 이 같은 목록·같은 순서")


def test_backtest_modes():
    assert "up3_top100" in server.BT_MODES and "up3_top100" in server.MODES
    p1 = server._bt_path("2026-12-09", "up3")
    p2 = server._bt_path("2026-12-09", "up3_top100")
    assert p1 != p2 and p2.endswith("up3_top100_2026-12-09.json")
    # 모드 검증: 모르는 값은 up3 으로, up3_top100 은 그대로
    ok, code = server.start_backtest("2026-13-99", "up3_top100")
    assert code == 400                    # 날짜가 틀리면 모드보다 먼저 400
    print("  ✓ 수익률 테스트 모드 · 저장 파일 이름(up3 / up3_top100) 분리")


def test_backtest_save_list_load():
    """저장 → 목록 → 재로딩 경로가 up3_top100 파일로도 도는지 (파일 이름 규칙)."""
    reset_cache()
    payload = {"ok": True, "date": "2026-12-09", "mode": "up3_top100",
               "caught_total": 3, "best": "15_10", "overall": {"avg_ret": 1.5},
               "universe": {"selected": 100}, "summary": []}
    p = server._bt_path("2026-12-09", "up3_top100")
    with open(p, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)
    c = server.app.test_client()
    lst = c.get("/api/backtest_list").get_json()
    assert any(x["file"] == "up3_top100_2026-12-09.json" and x["mode"] == "up3_top100"
               for x in lst["results"]), lst
    res = c.get("/api/backtest_result?date=2026-12-09&mode=up3_top100").get_json()
    assert res["ok"] and res["result"]["mode"] == "up3_top100"
    os.remove(p)
    print("  ✓ /api/backtest_list · /api/backtest_result 가 up3_top100 을 그대로 읽는다")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"서버 모드 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
