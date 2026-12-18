"""🧹 화면 A안 대청소 (2026-12-14 · 2026-12-17 갱신) — 실전에 쓰는 것만 남기고 낡은 탭·필터·설명을 걷어낸다.

김규봉님 요청(A안): 레이더 탭은 `전체·15↔10·10↔5·5↔3`만, 스캔 모드는 실전 풀 중심,
필터는 `⚡ 짝선 안전픽`·시장·정렬만. 수익률 테스트는 낡은 +3% 모드 제거,
자동매매는 `🛡️ 현행 기본 복원` 제거. 상세 수식·규칙 설명은 화면에서 빼고 🔒 잠금으로.

2026-12-17 김규봉님 요청: 구 `C12+` 프리셋 버튼·배지·문구를 화면에서 내리고(명예의 전당 보관),
구성 프리셋은 `🚀 3번 전략 세팅` 하나만, 안전 설정은 3번 전략 자금(자본금·슬롯) 중심으로.

브라우저 없이 HTML 배선만 검사한다(실기기 화면은 390px 스크린샷으로 확인).

실행:  python3 tests/test_ui_clean_a.py      (또는 pytest tests -q)
"""

from __future__ import annotations

import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _html():
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        return f.read()


def _seg(html, start, end):
    """start~end 사이만 잘라 본다(다른 화면의 같은 단어와 섞이지 않게)."""
    i = html.index(start)
    j = html.index(end, i)
    return html[i:j]


def test_tfbar_only_live_pairs():
    html = _html()
    bar = _seg(html, 'id="tfbar"', "</div>")
    assert 'data-tf="all"' in bar
    for keep in ("15_10", "10_5", "5_3"):
        assert 'data-tf="%s"' % keep in bar, keep
    for gone in ("w_d", "d_120", "120_60", "60_30", "30_15", "3_1"):
        assert 'data-tf="%s"' % gone not in bar, gone
    # 백엔드·계산은 9개 그대로 — 화면 탭만 줄인다
    assert '"w_d"' in html and "TF_ORDER = [" in html
    print("  ✓ 레이더 분봉 탭 — 전체·15↔10·10↔5·5↔3")


def test_scanmode_is_live_pool_only():
    html = _html()
    box = _seg(html, 'id="scanmode"', "</div>")
    assert 'data-scanmode="top200"' in box
    assert 'data-scanmode="up3"' not in box
    assert 'data-scanmode="up3_top100"' not in box
    assert 'id="scanultra"' in box and "⚡ 짝선 안전픽 스캔" in box
    # 기본은 실전 풀(거래대금 200)
    assert '<span id="scanlabel">거래대금 상위 200 스캔</span>' in html
    assert 'function loadMode(){\n    return "top200";' in html
    print("  ✓ 스캔 모드 — 거래대금 200 + ⚡ 짝선 안전픽 스캔")


def test_filters_are_clean():
    html = _html()
    core = _seg(html, 'id="corebar"', "</div>")
    assert 'id="ultrabtn"' in core and "⚡ 짝선 안전픽" in core
    assert 'aria-pressed="true">⚡ 짝선 안전픽' in core          # 기본 ON
    assert "C12" not in core                                     # 구 C12 명칭은 화면에 없다
    for gone in ("recbtn", "revbtn", "morebtn", "dsupbtn", "l5btn", "todaybtn"):
        assert 'id="%s"' % gone not in core, gone
    for gone in ('id="morebox"', 'id="recbar"', 'id="filters"',
                 'data-cond="min2"', 'data-cond="both"'):
        assert gone not in html, gone
    # 정렬만 남긴다
    for s in ('data-sort="count"', 'data-sort="tv"', 'data-sort="chg"'):
        assert s in html, s
    # ⚡ 안전픽 기본 ON
    assert 'ultra: sessionStorage.getItem("ultra") !== "0"' in html
    print("  ✓ 필터 — ⚡ 짝선 안전픽(기본 ON) + 시장 + 정렬만")


def test_backtest_modes_clean():
    html = _html()
    box = _seg(html, 'id="btmode"', "</div>")
    assert 'data-btmode="top200"' in box and 'data-btmode="top100"' in box
    assert 'data-btmode="up3"' not in box
    assert 'data-btmode="up3_top100"' not in box
    assert 'aria-pressed="true">📡 거래대금 200' in box
    assert "data-btrec" not in html and "data-btrev" not in html
    assert ">🎯 오늘의 추천<" not in html and ">📉 역배열만<" not in html
    assert 'localStorage.getItem("btultra") !== "0"' in html      # ⚡ 짝선 안전픽 기본 ON
    # 낡은 상세 로직 푸터도 정리
    assert "15:30 정규장 마감" not in html
    print("  ✓ 수익률 테스트 — 거래대금 100/200 + ⚡ 짝선 안전픽")


def test_trader_preset_only_v3():
    """2026-12-17 — 프리셋 버튼은 🚀 3번 전략 하나. 구 C12 버튼·배지 문구는 화면에서 내렸다."""
    html = _html()
    assert 'id="tpresetV3"' in html and "🚀 3번 전략 세팅" in html
    for gone in ('id="tpresetC12"', "🚀 C12 세팅", 'id="tpresetDef"',
                 "현행 기본 복원", "C12 적용 중", "C12 세팅 적용"):
        assert gone not in html, gone
    # 상세 수식·수치 설명은 설정 카드에서 사라진다
    card = _seg(html, 'id="tpreset"', 'id="stratcard"')
    for gone in ("3.6억", "12:30~15:41", "111&lt;222", "PC 상한선 +1점",
                 "프리마켓", "최종 전략"):
        assert gone not in card, gone
    assert "🔒 내 전략 규칙" in card
    # 예전 C12+ 입력칸은 3번 전략에서 접힌다(값 보존) + 자본금·슬롯 요약이 보인다
    for keep in ('id="tv3box"', 'id="tv3cap"', 'id="tv3slot"',
                 'id="tlegacybox"', 'id="tlegacymid"'):
        assert keep in html, keep
    print("  ✓ 자동매매 — 🚀 3번 전략 프리셋 하나 · 자금 요약 · 예전 칸은 접힘")


def test_safe_panel_hides_legacy_c12_controls():
    """2026-12-17 — 안전 설정에서 구 C12 규칙(오버나잇·바닥지지·555차등·롤링·매매시간대·상한)을 화면에서 내린다.

    값(체크박스·입력칸)은 DOM에 그대로 두고 `v3hide` 클래스로만 가린다 — 저장할 때 기존 값을 보존한다.
    3번 전략이 실제로 쓰는 항목(프리셋·자본금/슬롯·손절·고정 익절선·일일 손실한도·장기5·51종·2+3+4·200종목)은 남긴다.
    """
    html = _html()
    body = _seg(html, 'id="tsafebody"', 'id="stratcard"')
    # 1) 구 C12 전용 행은 값만 보존하고 화면에서 감춘다
    for hidden_row in ('class="tgrow v3hide"><input type="checkbox" id="tOvernight"',
                       'class="tgrow v3hide" id="tHdominolabel"',
                       'class="tgrow v3hide" id="tDsuplabel"',
                       'class="tgrow v3hide" id="tS555label"',
                       'class="tfield v3hide"'):
        assert hidden_row in body, hidden_row
    assert '#tsafebody .v3hide{display:none !important}' in html
    # 체크박스·입력칸 자체는 남아 있어야 저장 시 값이 보존된다
    for keep_dom in ('id="tOvernight"', 'id="tHdomino"', 'id="tDsup"', 'id="tS555"',
                     'id="tsesschips"', 'id="tfixedtp"', 'id="tlimit"'):
        assert keep_dom in body, keep_dom
    # 2) 3번 전략 한 줄 안내로 교체
    assert "매매 시간대: <b>정규장 09:00~15:30 전용</b>" in body
    assert "3번 전략: <b>2슬롯 50:50</b>(슬롯당 <b>125만원</b>) · 일일 손실한도 <b>-6만원</b>" in body
    assert "상한: 1종목 기본" not in body            # 예전 C12+ 상한 문구는 화면에 없다
    # 3) 롤링 칩은 3번 전략에서 다시 켜지지 않는다(JS)
    assert '$("texitchips").hidden = true' in html
    assert '$("texitchips").hidden = false' not in html
    # 4) 유지 항목
    for keep in ('id="tpresetV3"', 'id="tv3cap"', 'id="tv3slot"', 'id="tstopchips"',
                 'id="tL5label"', 'id="tS51label"', 'id="tTeamHRevlabel"', 'id="tpoolchips"'):
        assert keep in body, keep
    print("  ✓ 안전 설정 — 구 C12 규칙(오버나잇·바닥지지·555·롤링·시간대·상한) 내림 · 3번 전략 항목만 유지")


def test_sw_cache_v39():
    """서비스 워커 캐시 키는 계속 올라간다 — 2026-12-18 수수료·세금 맞춤 + 매도 완료 창으로 `radar-shell-v40`."""
    import re
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    m = re.search(r"radar-shell-v(\d+)", sw)
    assert m and int(m.group(1)) >= 39, sw[:160]
    with open(os.path.join(ROOT, "monitor.py"), encoding="utf-8") as f:
        mon = f.read()
    assert 'APP_VERSION = "2026-12-18.5"' in mon
    print("  ✓ sw.js — radar-shell-v44 · APP_VERSION 2026-12-18.5")


def test_holding_summary_shows_eval_pnl():
    """2026-12-17 — `📦 보유 현황` 하단에 `평가금액` 과 함께 **총 평가손익(원·%)** 칩을 보여 준다.

    김규봉님 요청(실전 화면 스크린샷): 평가금액만 있어서 지금 얼마 벌고/잃고인지가 한눈에 안 보였다.
    보유 종목 `pnl` 합계(= 평가금 − 매입금)로 계산하고, 보유 0종목이면 칩을 숨긴다.
    """
    html = _html()
    pos = _seg(html, "function tRenderPos(){", "function logS555")
    assert "pnlSum += Number(p.pnl) || 0;" in pos
    assert "costSum += (Number(p.entry_price) || 0) * (Number(p.qty) || 0);" in pos
    assert "var prate = costSum > 0 ? (pnlSum / costSum) * 100 : null;" in pos
    assert '평가손익 <b class="' in pos and "'원</b>'" in pos
    assert 'class="pct ' in pos                                  # % 는 작게 옆에
    assert "var evp = costSum > 0" in pos                        # 보유 0종목이면 칩 없음
    assert "평가금액 <b>" in pos and "+ evp +" in pos              # 평가금액 바로 뒤
    # 390px 폰 — 칩을 2열 표로(라벨 위·숫자 아래), 긴 숫자가 잘리지 않게
    assert "@media (max-width:430px){" in html
    assert ".tsum{display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px; font-size:10px}" in html
    assert ".tsum b{display:block; font-size:12.5px;" in html
    assert ".tsum b.up{color:var(--up)} .tsum b.down{color:var(--down)}" in html
    print("  ✓ 보유 현황 — 총 평가손익(원·%) 칩 · 390px 2열 배치 · 0종목이면 숨김")


def test_holding_row_hides_daily_support_badge_in_v3():
    """2026-12-17 — 3번 전략 보유 카드에서 구 C12 `🛡️ 바닥지지`(390px 에서 `🛡️ ㅂ`) 배지를 단다."""
    html = _html()
    pos = _seg(html, "function tRenderPos(){", "function logS555")
    assert "((p.v3 || v3Mode()) ? '' :" in pos
    assert "' · 🛡️ 바닥지지'" in pos and "' · ⚠️ 전저점이탈'" in pos   # 예전 C12+ 세팅에는 그대로
    print("  ✓ 보유 카드 — 3번 전략은 바닥지지·전저점이탈 배지를 달지 않는다")


def test_v3_status_text_is_regular_session_only():
    """2026-12-17 — 3번 전략이면 상태 한 줄도 정규장(09:00~15:18) 기준 — `다음 15:42 애프터마켓` 이라 하지 않는다.

    매매·청산 로직은 그대로다(`v3_entry_window` 게이트는 예전부터 정규장만). 화면 문구만 맞춘다.
    """
    import datetime as dt
    import sys
    sys.path.insert(0, ROOT)
    import trader                                                    # noqa: E402
    # 전역 설정은 건드리지 않는다(다른 테스트 파일과 같은 프로세스에서 돈다) — 설정·상태를 인자로 넘긴다
    s3 = dict(trader.settings())
    s3["strategy"] = "v3"
    st = {"enabled": True, "mode": "paper", "positions": []}
    old_now = trader._now
    try:
        trader._now = lambda: dt.datetime(2026, 12, 17, 15, 36)
        assert trader._scan_view(s3, st)["state_text"] == \
            "매수 시간 외 (익일 09:00 정규장) · 보유 감시 중"
        trader._now = lambda: dt.datetime(2026, 12, 17, 8, 20)
        assert trader._scan_view(s3, st)["state_text"] == \
            "매수 시간 외 (09:00 정규장) · 보유 감시 중"
        assert "애프터마켓" not in trader._next_window_text(trader._now(), s3)
        # 예전 C12+ 세팅은 그대로 애프터마켓 창을 안내한다(회귀 방지)
        sc = dict(s3)
        sc["strategy"] = "c12"
        trader._now = lambda: dt.datetime(2026, 12, 17, 15, 30)
        assert trader._next_window_text(trader._now(), sc) == "다음 15:42 애프터마켓"
    finally:
        trader._now = old_now
    print("  ✓ 상태 문구 — 3번 전략은 정규장 기준(프리·애프터 안내 없음) · 예전 세팅은 그대로")


def test_v3_capital_direct_input_and_slot_autocalc():
    """2026-12-17 — 총 운용 자본금을 직접 입력(숫자칸)하면 슬롯당 금액이 ÷ 2 로 실시간 계산·저장된다."""
    html = _html()
    body = _seg(html, 'id="tsafebody"', 'id="stratcard"')
    assert '<input id="tv3cap" type="number" inputmode="numeric" min="100000" max="100000000"' in body
    assert 'id="tv3slots">2슬롯 50:50<' in body
    assert 'id="tv3slot"' in body
    # 실시간 자동 계산(2슬롯 고정 · ÷ 2) + 입력 이벤트
    assert "var V3_SLOTS_FIXED = 2;" in html
    assert "function tV3CapCalc(){" in html
    assert "var slot = Math.round(n / V3_SLOTS_FIXED);" in html
    assert '$("tv3cap").addEventListener("input"' in html
    # 저장 = v3_capital 전송 · 슬롯 2 고정 · 빈칸이면 기존 값 유지
    assert "if (capV > 0) body.settings.v3_capital = capV;" in html
    assert "body.settings.v3_slots = V3_SLOTS_FIXED;" in html
    # 🚀 3번 전략 세팅 = 250만원으로 초기화(응답 값을 입력칸에 바로 반영)
    assert 'capIn.value = Math.round(Number(r.settings.v3_capital) || 0) || "";' in html
    # 서버 소액 테스트 하한 = 10만원
    with open(os.path.join(ROOT, "trader.py"), encoding="utf-8") as f:
        tr = f.read()
    assert "V3_MIN_CAPITAL, V3_MAX_CAPITAL = 100000, 100000000" in tr
    print("  ✓ 총 운용 자본금 직접 입력 · 슬롯당 금액 ÷ 2 실시간 자동계산 · 저장·프리셋 연결")


def test_outer_screen_hides_rule_text():
    html = _html()
    head = _seg(html, "<header>", "</header>")
    assert "8가중 이평선 · 주↔일" not in head
    assert "실시간 3번 전략 자동매매" in head and "C12" not in head
    footer = _seg(html, "<footer>", "</footer>")
    assert "포착: 당일 처음" not in footer and "9개 타임프레임" not in footer
    assert "🔒 내 전략 규칙" in footer
    # 실시간 감시 카드의 상태 표시는 그대로
    tr = _seg(html, 'id="tradar"', "</div>\n      </div>")
    assert 'id="tradarmeta"' in tr
    assert "역배열 대기 중" in html
    print("  ✓ 바깥 화면 — 일반 문구만 · 실시간 상태는 유지")


def test_holding_card_v3_top3_exit_and_slot_badge():
    """2026-12-17 — 보유 카드: 3번 전략이면 555 배지 대신 슬롯 축(S1 5짝 · 짝선 C12+) · 👑 Top3 는 익절 해제.

    김규봉님 지적(실전 보유 화면 vs 영웅문): 코미코(S1 · 👑Top3)인데도 `🎯 +7% 닿으면 전량 익절` 과
    `⚖️ 1.0x · 555선 봉부족`(구 C12 유물)이 그대로 떠 있었다.
    """
    html = _html()
    pos = _seg(html, "function tRenderPos(){", "function logS555")
    # ① 555 배지 자리에 슬롯 축 — 3번 전략은 555 깊이 차등을 쓰지 않는다
    assert "function v3Mode(s)" in html and "function sV3Badge(p)" in html
    assert "if (p.v3 || v3Mode()) return sV3Badge(p);" in html
    # ② 👑 Top3 는 익절 해제(손절 -6%만 유지 · 익일 청산)
    assert "👑 Top3 테마 · 익절 해제 (" in pos and "% 손절 유지 · 익일 청산)" in pos
    # ③ 비 Top3 는 +7% 익절 · 15:25 +2%↑ 종가익절 · 익일 청산
    assert "🎯 +' + tp3 + '% 익절 · 15:25 +' + eod3 + '%↑ 종가익절 · 익일 청산'" in pos
    # 구 C12 문구는 3번 전략 분기 밖(예전 세팅)에만 남는다
    assert "% 닿으면 전량 익절" in pos
    print("  ✓ 보유 카드 — 3번 전략 슬롯 배지 · 👑 Top3 익절 해제 · 15:25 종가익절 표시")


def test_pause_hint_uses_close_and_next_day_exit():
    """2026-12-17 — 매수 일시정지 문구의 구 `19:50 청산` 을 3번 전략에서 `종가·익일 청산` 으로."""
    html = _html()
    assert "function tExitWord(s)" in html
    assert 'return String(s.strategy || "") === "v3" ? "종가·익일"' in html
    pause = _seg(html, '$("tpausehint").textContent', "if (!paused)")
    assert "tExitWord(s)" in pause and "s.eod_exit" not in pause, pause
    # 가동 상태 줄의 일시정지 문구도 같은 표현을 쓴다
    sub = _seg(html, 'sub = "⏸️ 신규 매수만 정지 — 보유 "', 'sub += (live ? " · 💰 실전"')
    assert "tExitWord(s)" in sub and "s.eod_exit" not in sub, sub
    print("  ✓ 일시정지 안내 — 19:50 청산 → 종가·익일 청산(3번 전략)")


if __name__ == "__main__":
    for fn in (test_tfbar_only_live_pairs, test_scanmode_is_live_pool_only,
               test_filters_are_clean, test_backtest_modes_clean,
               test_trader_preset_only_v3, test_safe_panel_hides_legacy_c12_controls,
               test_sw_cache_v39, test_holding_summary_shows_eval_pnl,
               test_holding_row_hides_daily_support_badge_in_v3,
               test_v3_status_text_is_regular_session_only,
               test_v3_capital_direct_input_and_slot_autocalc,
               test_holding_card_v3_top3_exit_and_slot_badge,
               test_pause_hint_uses_close_and_next_day_exit,
               test_outer_screen_hides_rule_text):
        fn()
    print("\n✅ 화면 A안 대청소 테스트 전부 통과")
