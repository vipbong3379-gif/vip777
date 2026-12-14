"""📡 감시 중 레이더 회전 (2026-12-14) — 스위치 ON 일 때만 빙글빙글, OFF 면 멈춘다. 네트워크 없음.

김규봉님 요청: `⚡ 실시간 감시 중` 카드 왼쪽 레이더가 스위치를 켜고 감시 중일 때 돌아야 한다.
그리고 실기기에서 **빔이 원 밖으로 이탈해 공전하던 버그**(2026-12-14 17:37 "갑자기 레이더가
이탈해서 움직입니다")를 고쳤다.

고친 방식
  · 회전하는 것을 SVG `<g>` 에서 **정중앙에 놓인 HTML div 상자**로 바꿨다.
    SVG 의 `transform-origin` 은 브라우저마다 기준 상자(transform-box) 해석이 달라
    폰에서 (0,0) 으로 잡히면 빔이 원 밖을 공전했다. div 의 `50% 50%` 는 언제나
    **그 상자의 정중앙**이라 0°/90°/180°/270° 어디서도 원 안쪽만 돈다.
  · JS 보조 회전도 같은 상자에 `rotate(Ndeg)` 로 준다(SVG 속성 transform 아님).

여기서는 화면(index.html)에 그 규칙이 실제로 들어 있는지만 본다 —
실기기 회전·기하 검증은 390px headless 스크린샷과 `work/radar_geom.py` 로 확인한다.
"""

import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _html():
    with open(os.path.join(ROOT, "static", "index.html"), encoding="utf-8") as f:
        return f.read()


def test_card_radar_spins_only_when_on():
    """카드 레이더 — 키프레임 회전은 있되 OFF 에서는 멈춘다(ON·busy·paused 는 돈다)."""
    h = _html()
    assert "@keyframes rdspin" in h
    assert ".tradar .rd-sweep" in h and "animation:rdspin" in h
    # OFF 만 완전 정지
    m = re.search(r"\.tradar\.off \.rd-sweep[^{]*\{animation-play-state:paused\}", h)
    assert m, "OFF 에서 레이더가 멈추는 규칙이 없어요"
    assert ".tradar.paused .rd-sweep, .tradar.off .rd-sweep" not in h, "신규 매수 정지(ON)까지 멈추면 안 돼요"
    # 탐색 중이면 더 빨리
    assert ".tradar.busy .rd-sweep{animation-duration:1.4s}" in h
    assert ".tradar.paused .rd-sweep{animation-duration:6s" in h
    print("  ✓ 카드 레이더 — ON 이면 회전, OFF 만 정지")


def test_sweep_is_centered_html_layer_not_svg_group():
    """빔 회전층은 div — SVG transform-origin 해석에 기대지 않는다(원 밖 이탈 방지)."""
    h = _html()
    # 카드 레이더: 회전하는 것은 div, 도형은 그 안의 svg
    assert '<div class="rd-sweep"' in h, "카드 레이더 빔이 div 회전층이 아니에요"
    assert '<g class="rd-sweep">' not in h, "SVG <g> 를 돌리면 폰에서 (0,0) 기준으로 공전해요"
    assert ".tradar .rd-sweep{position:absolute; inset:0; transform-origin:50% 50%" in h
    assert "transform-box:view-box" not in h, "transform-box 에 기대면 실기기에서 다시 이탈할 수 있어요"
    # 빔 도형은 viewBox 중앙(50,50)에서 바깥으로 — 반지름 46 안쪽
    assert 'd="M50 50 L50 4 A46 46 0 0 1 76.6 12.3 Z"' in h
    # 헤더 로고 레이더도 같은 방식
    assert '<div class="sweep"' in h and '<g class="sweep">' not in h
    assert ".scope .sweep{position:absolute; inset:0; transform-origin:50% 50%" in h
    print("  ✓ 회전층 = 정중앙 HTML div(카드·헤더) · SVG transform-origin 미사용")


def test_reduced_motion_keeps_slow_spin():
    """움직임 줄이기 설정에서도 '감시 중'은 알아보게 — 없애지 않고 아주 느리게만."""
    h = _html()
    m = re.search(r"@media \(prefers-reduced-motion: reduce\)\{\s*\.tradar \.rd-sweep\{animation-duration:7s", h)
    assert m, "reduce-motion 에서 회전을 통째로 끄면 폰에서 안 움직여 보여요"
    assert ".tradar .rd-sweep, .tradar .rd-dot{animation:none}" not in h
    print("  ✓ reduce-motion — 7초/바퀴로 남김")


def test_js_fallback_when_css_animation_absent():
    """CSS 가 안 도는 환경에서도 ON 이면 상자를 직접 돌린다(실제 움직임까지 확인)."""
    h = _html()
    assert "function rdSpin(" in h and "function rdSpinStop(" in h and "function rdSpinStart(" in h
    assert "getAnimations" in h                       # CSS 가 돌면 JS 는 손을 뗀다(이중 회전 방지)
    assert 'g.style.transform = "rotate(" + deg.toFixed(2) + "deg)"' in h
    assert 'setAttribute("transform"' not in h          # SVG 속성 회전 아님(중심점 해석 차이 없음)
    assert "rdSpin(!!d.enabled" in h                   # tRadar 에서 스위치 상태로 호출
    print("  ✓ JS 보조 회전 — CSS 가 없을 때만 · 같은 정중앙 상자")


def test_header_logo_follows_switch():
    """헤더 로고 레이더도 같은 스위치에 맞춰 색·속도만 살짝 따라간다(과하지 않게)."""
    h = _html()
    assert ".rd-mon .scope .sweep{animation-duration:2.4s}" in h
    assert ".rd-mon.rd-mon-live .scope .sweep line{stroke:var(--up)}" in h
    assert "function rdHeadState(" in h
    assert "rdHeadState(!!d.enabled, live)" in h        # tRender
    print("  ✓ 헤더 로고 — 감시 중 색·속도 연동")


def _ver_tuple(v):
    """'2026-12-14.10' → (2026, 12, 14, 10) — 문자열 비교로는 .10 이 .9 보다 작아진다."""
    return tuple(int(x) for x in str(v).replace("-", ".").split("."))


def test_cache_and_version_bumped():
    """화면을 고쳤으니 폰의 옛 화면이 남지 않게 캐시·버전을 올린다."""
    with open(os.path.join(ROOT, "static", "sw.js"), encoding="utf-8") as f:
        sw = f.read()
    m = re.search(r"radar-shell-v(\d+)", sw)
    assert m and int(m.group(1)) >= 20, sw[:200]
    with open(os.path.join(ROOT, "monitor.py"), encoding="utf-8") as f:
        mon = f.read()
    v = re.search(r'APP_VERSION = "([\d.\-]+)"', mon)
    assert v and _ver_tuple(v.group(1)) >= (2026, 12, 14, 12), v and v.group(1)
    print(f"  ✓ sw v{int(m.group(1))} · {v.group(1)}")


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    for fn in tests:
        print("\n▶", fn.__name__)
        fn()
    print("\n✅ %d개 통과 (레이더 회전)" % len(tests))
