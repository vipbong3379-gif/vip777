"""⚡ WebSocket 실제 연결 루프 — 로컬 가짜 서버로 LOGIN → REG → PING echo → REAL → 재구독 확인.

키움 서버에 붙지 않고, `websockets` 로 만든 **가짜 실시간 서버**에 붙여
`ws_feed.Feed` 의 asyncio 수신 루프(로그인·등록·핑 에코·틱 반영·구독 갱신·종료)를 검증한다.
`websockets` 가 없는 환경에서는 건너뛴다.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

os.environ.setdefault("DATA_DIR", tempfile.mkdtemp(prefix="radar-wslive-"))

import ws_feed  # noqa: E402

try:
    import websockets
except Exception:  # noqa: BLE001
    websockets = None


class FakeServer:
    """키움 실시간 서버 대역 — 받은 패킷을 기록하고 정해진 순서로 응답한다."""

    def __init__(self):
        self.login = None
        self.reg = []
        self.regs = []          # [(grp_no, [codes], refresh)] — 그룹 분할 확인용
        self.remove = []
        self.rems = []          # [(grp_no, [codes])]
        self.ping_echoed = 0
        self.closed = threading.Event()
        self.port = 0
        self._loop = None
        self._stop = None

    async def handler(self, conn):
        try:
            async for raw in conn:
                msg = json.loads(raw)
                trnm = str(msg.get("trnm") or "").upper()
                if trnm == "LOGIN":
                    self.login = msg
                    await conn.send(json.dumps({"trnm": "LOGIN", "return_code": 0,
                                                "return_msg": ""}))
                    # 로그인 직후 서버가 보내는 PING — 클라이언트는 그대로 되돌려야 한다
                    await conn.send(json.dumps({"trnm": "PING"}))
                elif trnm == "PING":
                    self.ping_echoed += 1
                    if self.reg:
                        await conn.send(json.dumps({
                            "trnm": "REAL",
                            "data": [{"type": "0B", "name": "주식체결",
                                      "item": self.reg[0] + "_AL",
                                      "values": {"20": "100500", "10": "+10000",
                                                 "12": "+0.50", "15": "+12",
                                                 "13": "1200", "14": "5000"}}]}))
                elif trnm == "REG":
                    items = (msg.get("data") or [{}])[0].get("item") or []
                    self.regs.append((str(msg.get("grp_no") or ""), list(items),
                                      str(msg.get("refresh") or "")))
                    for c in items:
                        if c not in self.reg:
                            self.reg.append(c)
                    await conn.send(json.dumps({"trnm": "REG", "return_code": 0}))
                elif trnm == "REMOVE":
                    items = (msg.get("data") or [{}])[0].get("item") or []
                    self.rems.append((str(msg.get("grp_no") or ""), list(items)))
                    self.remove.extend(items)
                    await conn.send(json.dumps({"trnm": "REMOVE", "return_code": 0}))
        except Exception:  # noqa: BLE001
            pass
        finally:
            self.closed.set()

    def start(self):
        ready = threading.Event()

        def run():
            async def main():
                self._stop = asyncio.Event()
                async with websockets.serve(self.handler, "127.0.0.1", 0) as srv:
                    self.port = srv.sockets[0].getsockname()[1]
                    ready.set()
                    await self._stop.wait()

            self._loop = asyncio.new_event_loop()
            asyncio.set_event_loop(self._loop)
            self._loop.run_until_complete(main())

        threading.Thread(target=run, daemon=True, name="fake-ws").start()
        ready.wait(5)
        return self.port

    def stop(self):
        if self._loop and self._stop:
            self._loop.call_soon_threadsafe(self._stop.set)


def test_live_login_reg_ping_real_and_resubscribe():
    if websockets is None:
        print("  ⏭ websockets 없음 — 건너뜀")
        return
    srv = FakeServer()
    port = srv.start()
    os.environ["KIWOOM_WS_URL"] = f"ws://127.0.0.1:{port}/api/dostk/websocket"
    try:
        f = ws_feed.Feed()
        f.configure(token_fn=lambda force=False: "TEST-TOKEN")
        f.set_codes(["005930"])
        assert f.start() is True

        deadline = time.time() + 6
        while time.time() < deadline:
            st = f.status()
            if st["connected"] and st["ticks"] >= 1:
                break
            time.sleep(0.05)
        st = f.status()
        assert srv.login == {"trnm": "LOGIN", "token": "TEST-TOKEN"}, srv.login
        assert st["connected"] is True, st
        assert st["subscribed"] == 1 and srv.reg == ["005930"], (st, srv.reg)
        assert st["ticks"] >= 1 and st["last_tick_at"], st
        assert srv.ping_echoed >= 1, "PING 은 받은 JSON 을 그대로 돌려보내야 한다"

        # REAL 의 `_AL` 코드가 6자리로 정규화되어 봉이 쌓였는가
        book = f.series("005930", 1)
        assert book and book[0]["o"] == 10000.0, book

        # 구독 변경 → REMOVE + REG
        f.set_codes(["005930", "000660"])
        deadline = time.time() + 4
        while time.time() < deadline and "000660" not in srv.reg:
            time.sleep(0.05)
        assert "000660" in srv.reg, srv.reg
        f.set_codes(["000660"])
        deadline = time.time() + 4
        while time.time() < deadline and not srv.remove:
            time.sleep(0.05)
        assert srv.remove == ["005930"], srv.remove
        assert f.status()["subscribed"] == 1
    finally:
        f.stop(wait=3)
        srv.stop()
        os.environ.pop("KIWOOM_WS_URL", None)
    assert not f.status()["connected"], "stop 뒤에는 미연결"
    print("  ✓ 가짜 실시간 서버 — LOGIN → PING echo → REG → REAL(1분봉) → REMOVE/재등록 → 종료")


def test_live_200_codes_two_groups_and_resubscribe():
    """200종목 → `grp_no` "1" 100개 + "2" 100개로 등록 · 끊기면 두 그룹 재등록(2026-12-14 C1)."""
    if websockets is None:
        print("  ⏭ websockets 없음 — 건너뜀")
        return
    srv = FakeServer()
    port = srv.start()
    os.environ["KIWOOM_WS_URL"] = f"ws://127.0.0.1:{port}/api/dostk/websocket"
    codes = ["%06d" % (i + 1) for i in range(200)]
    try:
        f = ws_feed.Feed()
        f.configure(token_fn=lambda force=False: "TEST-TOKEN")
        f.set_codes(codes)
        assert f.start() is True
        deadline = time.time() + 8
        while time.time() < deadline and len(srv.regs) < 2:
            time.sleep(0.05)
        assert len(srv.regs) == 2, srv.regs                # 그룹 1 + 그룹 2
        by = {g: items for g, items, _r in srv.regs}
        assert set(by) == {"1", "2"}, by.keys()
        assert by["1"] == codes[:100] and by["2"] == codes[100:]
        assert all(len(v) <= ws_feed.GROUP_SIZE for v in by.values())
        assert all(r == "1" for _g, _i, r in srv.regs), "등록하면 현재 값도 한 번 받는다"
        st = f.status()
        assert st["subscribed"] == 200 and st["groups"] == {"1": 100, "2": 100}, st

        # 끊김 → 지수 백오프 뒤 다시 붙고 **두 그룹 모두** 재등록
        ws = f._ws
        assert ws is not None
        asyncio.run_coroutine_threadsafe(ws.close(), f._loop)
        deadline = time.time() + 20
        while time.time() < deadline and len(srv.regs) < 4:
            time.sleep(0.1)
        assert len(srv.regs) >= 4, srv.regs
        again = {g: items for g, items, _r in srv.regs[2:]}
        assert set(again) == {"1", "2"}, again.keys()
        assert again["1"] == codes[:100] and again["2"] == codes[100:]
        st = f.status()
        assert st["connected"] is True and st["subscribed"] == 200, st
    finally:
        f.stop(wait=3)
        srv.stop()
        os.environ.pop("KIWOOM_WS_URL", None)
    print("  ✓ 실제 연결 — 200종목 그룹 1·2 등록 · 끊겨도 두 그룹 재등록")


def test_backoff_on_connection_failure():
    if websockets is None:
        print("  ⏭ websockets 없음 — 건너뜀")
        return
    os.environ["KIWOOM_WS_URL"] = "ws://127.0.0.1:9/api/dostk/websocket"   # 아무도 안 듣는 포트
    try:
        f = ws_feed.Feed()
        f.configure(token_fn=lambda force=False: "T")
        f.start()
        deadline = time.time() + 4
        while time.time() < deadline and not f.status()["error"]:
            time.sleep(0.05)
        st = f.status()
        assert st["connected"] is False
        assert st["error"], st
        assert st["drops"] >= 1, st
        assert st["state"] in ("connecting", "off"), st
    finally:
        f.stop(wait=1)
        os.environ.pop("KIWOOM_WS_URL", None)
    print("  ✓ 연결 실패 — 예외로 죽지 않고 오류 기록 + 재접속 대기")


def main():
    tests = [v for k, v in sorted(globals().items())
             if k.startswith("test_") and callable(v)]
    for t in tests:
        print(f"\n▶ {t.__name__}")
        t()
    print(f"\n✅ 실시간 연결 테스트 {len(tests)}개 모두 통과")


if __name__ == "__main__":
    main()
