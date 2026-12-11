"""키움 순위정보(ka10027·ka10032·ka10099) 단위 테스트 — 네트워크 없음.

검증 항목
 1) 종목코드 정리(`005930_AL`·`_NX` → `005930`) · 숫자 문자열(+, 콤마) 파싱
 2) ka10027 응답 파싱 — 등락률 +3% 미만 제외, 중복 제거, 거래대금 어림값
 3) ka10032 응답 파싱 — `trde_prica`(백만원) → 원 환산, 순위 순서 유지
 4) ka10099 응답 파싱 — 이름·NXT 가능 여부
 5) 클라이언트 요청/이어받기 — api-id·stex_tp=3·stk_cnd=4 확인, 기준 미만이면 페이지 중단
 6) 종목정보 — 코스피·코스닥 두 번 호출해 시장을 붙인다

실행:  python3 tests/test_kiwoom_rank.py
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import kiwoom


def test_clean_code_and_num():
    assert kiwoom.clean_code("005930") == "005930"
    assert kiwoom.clean_code("005930_AL") == "005930"
    assert kiwoom.clean_code("005930_NX") == "005930"
    assert kiwoom.clean_code(" 000660 ") == "000660"
    assert kiwoom.clean_code("12345") == ""
    assert kiwoom.clean_code("ABC123") == ""          # 숫자 6자리만 종목코드로 본다
    assert kiwoom.clean_code(None) == ""
    assert kiwoom.num("+12,300") == 12300.0
    assert kiwoom.num("-3.21") == -3.21
    assert kiwoom.num("+00000012500") == 12500.0
    assert kiwoom.num("") is None and kiwoom.num(None, 0.0) == 0.0
    print("  ✓ 종목코드 접미사(_AL·_NX) 제거 · 부호/콤마 숫자 파싱")


def test_parse_change_rate():
    rows = [
        {"stk_cd": "000660_AL", "stk_nm": "SK하이닉스", "cur_prc": "+196000",
         "flu_rt": "+12.34", "now_trde_qty": "1234567"},
        {"stk_cd": "247540_AL", "stk_nm": "에코프로비엠", "cur_prc": "+210500",
         "flu_rt": "+8.10", "now_trde_qty": "2300000"},
        {"stk_cd": "005930_AL", "stk_nm": "삼성전자", "cur_prc": "-71000",
         "flu_rt": "-2.31", "now_trde_qty": "9999999"},         # +3% 미만 → 제외
        {"stk_cd": "000660_AL", "stk_nm": "SK하이닉스", "cur_prc": "+196000",
         "flu_rt": "+12.34", "now_trde_qty": "1234567"},        # 중복 → 한 번만
        {"stk_cd": "BAD", "stk_nm": "이상", "flu_rt": "+5.0"},
        {"stk_cd": "123456_AL", "stk_nm": "숫자없음", "flu_rt": ""},   # 등락률 없음 → 제외
    ]
    out = kiwoom.parse_change_rate(rows, 3.0)
    assert [s["code"] for s in out] == ["000660", "247540"], out
    assert out[0]["chg"] == 12.34 and out[0]["name"] == "SK하이닉스"
    assert out[0]["price"] == 196000.0
    # 거래대금이 없는 응답이라 현재가×거래량 어림값을 채운다
    assert out[0]["tv_est"] == int(round(196000 * 1234567))
    assert out[1]["chg"] == 8.1
    print("  ✓ ka10027 파싱 — +3% 미만·중복·이상 코드 제외, 거래대금 어림값")


def test_parse_trading_value():
    rows = [
        {"stk_cd": "005930_AL", "now_rank": "1", "stk_nm": "삼성전자",
         "cur_prc": "+71000", "flu_rt": "+1.23", "now_trde_qty": "10000000",
         "trde_prica": "512345"},                      # 백만원 → 5,123억원
        {"stk_cd": "000660_NX", "now_rank": "2", "stk_nm": "SK하이닉스",
         "cur_prc": "+196000", "flu_rt": "+2.34", "now_trde_qty": "2000000",
         "trde_prica": "301000"},
    ]
    out = kiwoom.parse_trading_value(rows)
    assert [s["code"] for s in out] == ["005930", "000660"]
    assert out[0]["tv"] == 512345 * 1_000_000
    assert out[0]["rank"] == 1 and out[1]["rank"] == 2
    assert out[1]["chg"] == 2.34
    assert len(kiwoom.parse_trading_value(rows, limit=1)) == 1
    print("  ✓ ka10032 파싱 — trde_prica(백만원) → 원 환산·순위 유지")


def test_parse_stock_list():
    rows = [{"code": "005930", "name": "삼성전자", "state": "정상",
             "orderWarning": "0", "nxtEnable": "Y"},
            {"code": "247540", "name": "에코프로비엠", "nxtEnable": "N"},
            {"code": "ABC", "name": "이상"}]
    out = kiwoom.parse_stock_list(rows)
    assert set(out) == {"005930", "247540"}
    assert out["005930"]["nxt"] is True and out["005930"]["name"] == "삼성전자"
    assert out["247540"]["nxt"] is False
    print("  ✓ ka10099 파싱 — 이름·상태·NXT 가능 여부")


class FakeClient(kiwoom.Client):
    """call() 만 가짜로 바꿔 페이지 이어받기를 검사한다."""

    def __init__(self, pages):
        super().__init__("k", "s")
        self.pages = pages            # [(rows, cont_yn, next_key), ...]
        self.calls = []

    def token(self, force=False):
        return "fake-token"

    def call(self, path, api_id, payload, cont_yn="N", next_key="", retry_auth=True,
             retry_gateway=False):
        self.calls.append({"path": path, "api_id": api_id, "body": dict(payload),
                           "cont_yn": cont_yn, "next_key": next_key})
        idx = len(self.calls) - 1
        rows, cont, nk = self.pages[min(idx, len(self.pages) - 1)]
        hdr = {"cont-yn": cont, "next-key": nk}
        return {self._key(api_id): rows}, hdr

    @staticmethod
    def _key(api_id):
        return {kiwoom.CHANGE_RATE_API_ID: kiwoom.CHANGE_RATE_LIST_KEY,
                kiwoom.TRADING_VALUE_API_ID: kiwoom.TRADING_VALUE_LIST_KEY,
                kiwoom.STOCK_INFO_API_ID: kiwoom.STOCK_INFO_LIST_KEY}[api_id]


def test_top_change_rate_paging():
    page1 = [{"stk_cd": "000660_AL", "stk_nm": "SK하이닉스", "cur_prc": "+196000",
              "flu_rt": "+12.34", "now_trde_qty": "100"}]
    page2 = [{"stk_cd": "005930_AL", "stk_nm": "삼성전자", "cur_prc": "+71000",
              "flu_rt": "+2.90", "now_trde_qty": "100"}]      # 기준 미만 → 여기서 멈춤
    c = FakeClient([(page1, "Y", "KEY1"), (page2, "N", "")])
    out = c.top_change_rate(min_rate=3.0)
    assert [s["code"] for s in out] == ["000660"], out
    assert len(c.calls) == 2 and c.calls[1]["cont_yn"] == "Y" and c.calls[1]["next_key"] == "KEY1"
    body = c.calls[0]["body"]
    assert c.calls[0]["path"] == kiwoom.RANK_PATH
    assert c.calls[0]["api_id"] == "ka10027"
    assert body["stex_tp"] == "3"            # KRX+NXT 통합
    assert body["sort_tp"] == "1" and body["stk_cnd"] == "4" and body["mrkt_tp"] == "000"
    assert body["updown_incls"] == "1" and body["trde_prica_cnd"] == "0"
    print("  ✓ ka10027 — 통합(KRX+NXT) 요청·이어받기·기준 미만에서 중단")


def test_top_trading_value_limit():
    page1 = [{"stk_cd": f"{100000 + i:06d}", "stk_nm": f"종목{i}", "cur_prc": "+1000",
              "flu_rt": "+1.0", "trde_prica": str(1000 - i)} for i in range(3)]
    c = FakeClient([(page1, "N", "")])
    out = c.top_trading_value(limit=2)
    assert [s["code"] for s in out] == ["100000", "100001"]
    body = c.calls[0]["body"]
    assert c.calls[0]["api_id"] == "ka10032" and c.calls[0]["path"] == kiwoom.RANK_PATH
    assert body == {"mrkt_tp": "000", "mang_stk_incls": "0", "stex_tp": "3"}
    print("  ✓ ka10032 — 통합 요청·개수 상한")


def test_stock_list_markets():
    kospi = [{"code": "005930", "name": "삼성전자"}]
    kosdaq = [{"code": "247540", "name": "에코프로비엠", "nxtEnable": "Y"}]
    c = FakeClient([(kospi, "N", ""), (kosdaq, "N", "")])
    meta = {}
    out = c.stock_list(meta=meta)
    assert out["005930"]["market"] == "KOSPI"
    assert out["247540"]["market"] == "KOSDAQ"
    assert [x["body"]["mrkt_tp"] for x in c.calls] == ["0", "10"]
    assert all(x["path"] == kiwoom.STOCK_INFO_PATH for x in c.calls)
    assert meta["complete"] is True          # 끝 페이지까지 받았다
    # 페이지 상한에 걸리면 complete=False — 서버는 이때 종목을 함부로 빼지 않는다
    c2 = FakeClient([(kospi, "Y", "K1")])
    meta2 = {}
    c2.stock_list(max_pages=1, meta=meta2)
    assert meta2["complete"] is False
    print("  ✓ ka10099 — 코스피(0)·코스닥(10) 목록에 시장을 붙이고, 불완전하면 그렇게 알린다")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    print(f"키움 순위정보 테스트 {len(tests)}개")
    for t in tests:
        t()
    print("전부 통과")
