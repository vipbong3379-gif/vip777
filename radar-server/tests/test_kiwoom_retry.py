"""키움 게이트웨이 502/503/504 재시도 테스트 — 네트워크 없음.

2026-12-11 오전 키움 게이트웨이가 간헐적으로 `HTTP 502 Bad Gateway` 를 돌려줘
`kiwoom.Client.call()` 에 재시도를 넣었다. 그 동작만 따로 검증한다.

검증 항목
 1) 조회성(계좌 kt00004) — 502 뒤 0.5초 쉬고 다시 보내 성공 · 재시도 간격 0.5 → 1.0초
 2) 503·504 도 재시도 · 일반 500 은 재시도하지 않는다
 3) 일시적 연결 오류(Timeout)도 조회성은 재시도
 4) 실전 주문(kt10000 매수 · kt10001 매도)은 502 에 **재시도 없이** 바로 실패 (이중 주문 방지)
 5) 재시도를 다 써도 502 면 KiwoomError("HTTP 502") · 요청은 3번(1 + 2회 재시도)까지

실행:  python3 tests/test_kiwoom_retry.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import requests

import kiwoom


# ------------------------------------------------------------------ 대역(가짜)
class FakeResp:
    def __init__(self, payload=None, status=200, text=None):
        self._p = payload
        self.status_code = status
        self.headers = {}
        self.text = text if text is not None else (
            "<html><body>502 Bad Gateway</body></html>" if status >= 500 else "")

    def json(self):
        if self._p is None:
            raise ValueError("not json")
        return self._p


class SeqSess:
    """정해진 순서대로 응답(또는 예외)을 돌려주는 HTTP 세션 대역."""

    def __init__(self, seq):
        self.seq = list(seq)
        self.calls = []

    def post(self, url, json=None, headers=None, timeout=None):
        self.calls.append({"url": url, "body": json or {}, "headers": headers or {}})
        item = self.seq.pop(0) if self.seq else FakeResp({"return_code": 0})
        if isinstance(item, Exception):
            raise item
        return item

    def of(self, api_id):
        return [c for c in self.calls if c["headers"].get("api-id") == api_id]


class Sleeps:
    """time.sleep 을 가로채 '몇 초를 몇 번 잤는지'만 기록한다."""

    def __init__(self):
        self.values = []

    def __call__(self, s):
        self.values.append(round(float(s), 3))

    def retries(self):
        """전역 호출 간격(0.05초)은 빼고 재시도 대기만."""
        return [v for v in self.values if v >= 0.5]


def make_client(seq):
    c = kiwoom.Client("app-key", "secret-key")
    sess = SeqSess(seq)
    c._tl.s = sess
    c._token, c._exp = "T", 9e9          # 토큰 발급은 건너뛴다
    return c, sess


def with_fast_gap(fn):
    """호출 간격을 0.05초로 줄이고 time.sleep 을 가로챈다."""
    old_gap = os.environ.get("KIWOOM_API_GAP")
    real_sleep = kiwoom.time.sleep
    sleeps = Sleeps()
    os.environ["KIWOOM_API_GAP"] = "0.05"
    kiwoom.time.sleep = sleeps
    try:
        fn(sleeps)
    finally:
        kiwoom.time.sleep = real_sleep
        if old_gap is None:
            os.environ.pop("KIWOOM_API_GAP", None)
        else:
            os.environ["KIWOOM_API_GAP"] = old_gap
    return sleeps


ACCT_OK = {"return_code": 0, "entr": "000000000500000", "prsm_dpst_aset_amt": "000000000512345",
           "stk_acnt_evlt_prst": []}


# ------------------------------------------------------------------ 1) 조회성
def test_read_retries_on_502():
    """계좌 조회(kt00004) — 502 한 번은 0.5초 뒤 다시 보내 성공한다."""
    def body(sleeps):
        c, sess = make_client([FakeResp(status=502), FakeResp(ACCT_OK)])
        j = c.account_eval()
        assert j["entr"] == "000000000500000", j
        assert len(sess.calls) == 2, sess.calls
        assert sleeps.retries() == [0.5], sleeps.values
        assert "502" in c.last_error and "재시도 1/2" in c.last_error, c.last_error
    with_fast_gap(body)
    print("  ✓ 계좌조회 — 502 뒤 0.5초 쉬고 재시도해 성공")


def test_read_retries_twice_then_gives_up():
    """502 가 계속되면 0.5초 → 1.0초 두 번까지만 다시 보내고 KiwoomError."""
    def body(sleeps):
        c, sess = make_client([FakeResp(status=502), FakeResp(status=502), FakeResp(status=502),
                               FakeResp(ACCT_OK)])
        try:
            c.account_eval()
            raise AssertionError("502 가 계속됐는데 예외가 안 났어요")
        except kiwoom.KiwoomError as e:
            assert "HTTP 502" in str(e), str(e)
        assert len(sess.calls) == 3, f"1 + 재시도 2회 = 3번이어야 하는데 {len(sess.calls)}번"
        assert sleeps.retries() == [0.5, 1.0], sleeps.values
        assert sess.seq, "네 번째 응답은 쓰이면 안 된다"
    with_fast_gap(body)
    print("  ✓ 502 지속 — 0.5→1.0초 두 번까지만 재시도하고 HTTP 502 오류")


def test_retry_covers_503_504_but_not_500():
    """503·504 는 재시도, 일반 500 은 그대로 실패(서버 장애를 재시도로 덮지 않는다)."""
    for status in (503, 504):
        def body(sleeps, st=status):
            c, sess = make_client([FakeResp(status=st), FakeResp(ACCT_OK)])
            assert c.account_eval()["entr"] == "000000000500000"
            assert len(sess.calls) == 2 and sleeps.retries() == [0.5]
        with_fast_gap(body)

    def body500(sleeps):
        c, sess = make_client([FakeResp(status=500), FakeResp(ACCT_OK)])
        try:
            c.account_eval()
            raise AssertionError("500 인데 예외가 안 났어요")
        except kiwoom.KiwoomError as e:
            assert "HTTP 500" in str(e), str(e)
        assert len(sess.calls) == 1, "500 은 재시도하면 안 된다"
        assert sleeps.retries() == [], sleeps.values
    with_fast_gap(body500)
    print("  ✓ 503·504 재시도 · 일반 500 은 재시도 없이 실패")


def test_read_retries_on_connection_error():
    """응답을 못 받은 일시적 연결 오류(Timeout)도 조회성은 다시 보낸다."""
    def body(sleeps):
        c, sess = make_client([requests.exceptions.Timeout("read timed out"), FakeResp(ACCT_OK)])
        assert c.account_eval()["entr"] == "000000000500000"
        assert len(sess.calls) == 2 and sleeps.retries() == [0.5]
    with_fast_gap(body)
    print("  ✓ 연결 오류(Timeout) — 조회성은 0.5초 뒤 재시도")


def test_chart_pages_retry():
    """차트(ka10080) 페이지 이어받기도 502 에 재시도한다 — 조회성."""
    def body(sleeps):
        rows = [{"dt": "20261211090000", "cur_prc": "71000"}]
        c, sess = make_client([
            FakeResp(status=502),
            FakeResp({"return_code": 0, kiwoom.CHART_LIST_KEY: rows}, 200),
        ])
        out = c.chart_pages({"stk_cd": "005930", "tic_scope": "1"}, 1)
        assert len(out) == 1 and out[0]["cur_prc"] == "71000", out
        assert len(sess.of("ka10080")) == 2 and sleeps.retries() == [0.5]
    with_fast_gap(body)
    print("  ✓ 차트(ka10080) — 502 재시도 후 봉을 받아 온다")


# ------------------------------------------------------------------ 2) 주문성
def test_orders_never_retry():
    """매수(kt10000)·매도(kt10001)는 502 에 재시도 없이 바로 실패 — 이중 주문 방지."""
    for fn, api_id in (("buy_market", "kt10000"), ("sell_market", "kt10001")):
        def body(sleeps, name=fn, aid=api_id):
            c, sess = make_client([FakeResp(status=502),
                                   FakeResp({"return_code": 0, "ord_no": "0000455"})])
            try:
                getattr(c, name)("005930", 3)
                raise AssertionError(f"{aid} 이 502 인데 주문이 또 나갔어요")
            except kiwoom.KiwoomError as e:
                assert "HTTP 502" in str(e), str(e)
            assert len(sess.calls) == 1, f"{aid} 은 재시도 금지인데 {len(sess.calls)}번 요청"
            assert sleeps.retries() == [], sleeps.values
            assert sess.seq, f"{aid} 재시도로 두 번째 응답이 쓰이면 안 된다"
        with_fast_gap(body)
    print("  ✓ kt10000·kt10001 — 502 에 재시도 없이 즉시 실패(이중 주문 방지)")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"키움 502 재시도 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
