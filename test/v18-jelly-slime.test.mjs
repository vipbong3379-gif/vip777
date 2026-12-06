// test/v18-jelly-slime.test.mjs
// 🫧 v18 · 사진 속 5종 젤리 슬라임 아바타 + 몰랑몰랑 젤리 팔
// 1) jellySvg(1~5) 가 서로 다른 젤리 몸통(하트·별·물방울·푸딩·스플래시)을 그린다
// 2) 몸통(.jl-body)과 좌우 젤리 팔(.jl-arm l/r, 어깨 축 transform-origin)이 들어 있다
// 3) 작은 아바타(CSS)는 --jel-1~5 데이터 URI, 그림 함수와 같은 그림이다
// 4) 무대·놀이터는 .st-jelly/.pc-jelly + 살아 있는 얼굴(.st-body/.pc-head)을 비율로 얹는다
// 5) 몰랑몰랑 움직임: 숨쉬기·걷기·말하기·톡(scaleY .68/scaleX 1.32)·파티 + 젤리 팔 흔들기
// 6) 서비스 워커 캐시 v18
// 실행: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

import { readAppHtml } from '../tools/extract-api.mjs';

const ART_START = '/* @@JELLY_ART_START@@ */';
const ART_END = '/* @@JELLY_ART_END@@ */';
const CSS_START = '/* @@JELLY_CSS_START@@ */';
const CSS_END = '/* @@JELLY_CSS_END@@ */';

function sliceSrc(html, startMarker, endMarker) {
  const a = html.indexOf(startMarker);
  const b = html.indexOf(endMarker, a + startMarker.length);
  if (a < 0 || b < 0) throw new Error('구간을 찾지 못했습니다: ' + startMarker + ' ~ ' + endMarker);
  return html.slice(a + startMarker.length, b);
}

function loadJellySvg(html = readAppHtml()) {
  const ctx = vm.createContext({});
  vm.runInContext(sliceSrc(html, ART_START, ART_END) + '\nthis.jellySvg = jellySvg;', ctx);
  return (slot, withFace) => vm.runInContext(`jellySvg(${slot}, ${withFace ? 'true' : 'false'})`, ctx);
}

function cssJellyVars(html = readAppHtml()) {
  const block = sliceSrc(html, CSS_START, CSS_END);
  const vars = {};
  const re = /--jel-([1-5]):url\("data:image\/svg\+xml;charset=utf-8,([^"]+)"\);/g;
  let m;
  while ((m = re.exec(block)) !== null) vars[m[1]] = decodeURIComponent(m[2]);
  return vars;
}

const SLOT_NAMES = { 1: '핑크 하트', 2: '보라 별', 3: '초록 물방울', 4: '노랑 푸딩', 5: '파랑 스플래시' };

/* ───────────── 1. 젤리 그림 ───────────── */

test('v18 젤리 그림: 슬롯 1~5가 저마다 다른 몸통을 그린다', () => {
  const jelly = loadJellySvg();
  const shapes = {};
  for (let slot = 1; slot <= 5; slot++) {
    const svg = jelly(slot, false);
    assert.match(svg, /^<svg class="jl-svg" xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 100 100"/, SLOT_NAMES[slot] + ' SVG');
    const m = svg.match(/class="jl-shape" d="([^"]+)"/);
    assert.ok(m, SLOT_NAMES[slot] + ' 몸통 path');
    shapes[slot] = m[1];
    assert.ok(m[1].length > 40, SLOT_NAMES[slot] + ' 몸통 곡선');
  }
  const uniq = new Set(Object.values(shapes));
  assert.equal(uniq.size, 5, '다섯 몸통이 모두 다르다');
  /* 별은 꼭짓점 10개(바깥 5 · 안 5) */
  assert.equal((shapes[2].match(/L/g) || []).length, 9, '보라 별은 오각별');
  /* 하트는 위가 두 갈래 — 시작점 아래로 내려오는 곡선 두 줄 */
  assert.match(shapes[1], /^M50 95C/, '핑크 하트는 꼭대기 양쪽 봉우리에서 시작');
});

test('v18 젤리 그림: 몸통 그라데이션·광택·반짝임·꼭대기 물방울이 슬롯별로 들어 있다', () => {
  const jelly = loadJellySvg();
  const expect = {
    1: ['#ff5f9e', '#c90f6a', 'jl-blush'],
    2: ['#b76bff', '#5d12bf', 'jl-blush'],
    3: ['#7fe23f', '#159125', 'jl-tip'],
    4: ['#ffc62b', '#d97500', 'jl-tip'],
    5: ['#37b6f2', '#0755bb', 'jl-tip']
  };
  for (let slot = 1; slot <= 5; slot++) {
    const svg = jelly(slot, false);
    const [mid, deep, extra] = expect[slot];
    assert.ok(svg.indexOf(mid) > 0, SLOT_NAMES[slot] + ' 중간색 ' + mid);
    assert.ok(svg.indexOf(deep) > 0, SLOT_NAMES[slot] + ' 진한색 ' + deep);
    assert.ok(svg.indexOf('id="jl' + slot + 'a"') > 0, SLOT_NAMES[slot] + ' 전용 그라데이션 id');
    assert.match(svg, /feGaussianBlur/, '광택 블러');
    assert.match(svg, /clip-path="url\(#jl\dclip\)"/, '몸통 안쪽만 칠하는 클립');
    assert.ok(svg.indexOf(extra) > 0, SLOT_NAMES[slot] + ' ' + extra);
  }
});

test('v18 젤리 그림: 얼굴을 박은 작은 아바타 판과 얼굴을 비운 무대 판이 있다', () => {
  const jelly = loadJellySvg();
  const small = jelly(1, true);
  const stage = jelly(1, false);
  assert.match(small, /class="jl-face"/, '작은 아바타는 눈·입을 그림 안에 박는다');
  assert.match(small, /stroke="#8a2340"/, '웃는 입');
  assert.doesNotMatch(stage, /class="jl-face"/, '무대 판은 얼굴을 비운다');
  assert.match(stage, /class="jl-blush"/, '무대 판도 볼터치는 남긴다');
});

/* ───────────── 2. 젤리 팔 ───────────── */

test('v18 젤리 팔: 몸통과 같은 젤리 재질 팔이 좌우에 달려 있다', () => {
  const jelly = loadJellySvg();
  for (let slot = 1; slot <= 5; slot++) {
    const svg = jelly(slot, false);
    const left = svg.match(/<g class="jl-arm l" style="transform-origin:([\d.]+)px ([\d.]+)px">/);
    const right = svg.match(/<g class="jl-arm r" style="transform-origin:([\d.]+)px ([\d.]+)px">/);
    assert.ok(left, SLOT_NAMES[slot] + ' 왼팔 + 어깨 축');
    assert.ok(right, SLOT_NAMES[slot] + ' 오른팔 + 어깨 축');
    assert.ok(Number(left[1]) < 50 && Number(right[1]) > 50, SLOT_NAMES[slot] + ' 팔이 몸통 좌우에 있다');
    /* 팔도 같은 슬롯 그라데이션을 쓴다 (반투명 젤리) */
    assert.ok(svg.indexOf('url(#jl' + slot + 'arm)') > 0, SLOT_NAMES[slot] + ' 팔 그라데이션');
    assert.match(svg, /class="jl-hand"/, SLOT_NAMES[slot] + ' 동글손');
    /* 팔은 몸통 뒤가 아니라 앞에 그려져 몸 밖으로 뻗는다 */
    assert.ok(svg.indexOf('class="jl-arm l"') > svg.indexOf('class="jl-body"'), '팔은 몸통 다음에 그린다');
  }
});

/* ───────────── 3. 작은 아바타 CSS ───────────── */

test('v18 CSS: --jel-1~5 데이터 URI 가 그림 함수와 같은 젤리를 담고 있다', () => {
  const html = readAppHtml();
  const vars = cssJellyVars(html);
  const jelly = loadJellySvg(html);
  for (let slot = 1; slot <= 5; slot++) {
    const svg = vars[String(slot)];
    assert.ok(svg, `--jel-${slot}`);
    assert.match(svg, /^<svg class="jl-svg" xmlns=/, `--jel-${slot} SVG`);
    assert.ok(svg.indexOf('class="jl-face"') > 0, `--jel-${slot} 눈·입 박힘`);
    const want = jelly(slot, true).replace(/\n\s*/g, '');
    assert.equal(svg, want, `--jel-${slot} 는 jellySvg(${slot}, true) 와 같다`);
  }
});

test('v18 CSS: 대화창·참여자·슬롯 카드·환영 화면이 슬롯별 젤리 그림을 쓴다', () => {
  const html = readAppHtml();
  const css = sliceSrc(html, '/* ── ① 대화창', '/* ── ② 단톡방 무대');
  assert.match(css, /\.avatar,\.m-av,\.sc-av,\.w-avatars span\{[^}]*font-size:0!important/, '숫자·이모지 텍스트 숨김');
  for (let slot = 1; slot <= 5; slot++) {
    assert.match(
      css,
      new RegExp(`\\.avatar\\.s${slot},\\.m-av\\.s${slot},\\.sc-av\\.s${slot},\\.w-avatars \\.w${slot}\\{background-image:var\\(--jel-${slot}\\)`),
      SLOT_NAMES[slot] + ' 아바타'
    );
  }
});

/* ───────────── 4. 무대 · 놀이터 ───────────── */

test('v18 마크업: 무대·놀이터가 젤리 SVG 를 넣고 얼굴을 비율로 얹는다', () => {
  const html = readAppHtml();
  assert.match(html, /'<span class="st-jelly" aria-hidden="true">' \+ jellySvg\(v\.slot \+ 1\) \+/, '단톡방 무대 젤리');
  assert.match(html, /'<span class="st-body"><span class="st-face">' \+ esc\(v\.face\)/, '무대 얼굴 자리');
  assert.match(html, /'<span class="pc-jelly" aria-hidden="true">' \+ jellySvg\(v\.slot \+ 1\) \+/, '놀이터 젤리');
  assert.match(html, /'<span class="pc-head"><span class="pc-face">' \+ esc\(v\.face\)/, '놀이터 얼굴 자리');
  /* v15 관절 팔다리 마크업은 남겨 두고 CSS 로 숨긴다(옛 테스트·모션 클래스 호환) */
  assert.match(html, /<span class="pc-arm l"><span class="pc-fore"><span class="pc-hand"><\/span><\/span><\/span>/);
});

test('v18 CSS: 얼굴 자리는 몸통 그림의 얼굴 중심(%)을 따라가고, 옛 몸통은 숨긴다', () => {
  const html = readAppHtml();
  const css = sliceSrc(html, '/* ── ② 단톡방 무대', '/* ── ④ 몰랑몰랑 움직임');
  for (const slot of [1, 2, 3, 4, 5]) {
    assert.match(css, new RegExp(`\.play-crit\.s${slot},\.stage-crit\.s${slot}\{--fcy:`), `s${slot} 얼굴 중심`);
  }
  assert.match(css, /\.pc-head,[^{]*\{[^}]*top:calc\(var\(--fcy\) - [\d.]+%\)/, '놀이터 얼굴 자리 = 얼굴 중심 - 절반');
  assert.match(css, /\.st-body,[^{]*\{[^}]*top:calc\(var\(--fcy\) - [\d.]+%\)/, '무대 얼굴 자리');
  assert.match(css, /\.play-crit \.pc-arm,\.play-crit \.pc-leg,[^{]*\{display:none;\}/, '옛 팔다리 숨김');
  assert.match(css, /\.stage-crit \.st-arm\{display:none;\}/, '무대 옛 팔 숨김');
  assert.match(css, /\.play-crit \.pc-head::before,\.play-crit \.pc-head::after,\s*\.st-body::before,\.st-body::after\{display:none;\}/, '옛 머리 광택·안테나 제거');
  assert.match(css, /body\.play-focus \.pc-jelly\{width:88px/, '크게 보기에서도 젤리가 커진다');
});

/* ───────────── 5. 몰랑몰랑 움직임 ───────────── */

test('v18 움직임: 젤리 몸통이 숨쉬고, 상태마다 출렁임이 바뀐다', () => {
  const html = readAppHtml();
  const block = sliceSrc(html, '/* ── ④ 몰랑몰랑 움직임', '/* 파티·자동 버튼');
  assert.match(block, /\.jl-body\{[^}]*transform-origin:50px 96px[^}]*animation:jlBreath/, '바닥을 축으로 숨쉬기');
  assert.match(block, /@keyframes jlBreath\{[\s\S]*?scale\(1\.035,\.962\)/, '납작해졌다 통통해지는 출렁임');
  assert.match(block, /\.play-crit\.walking \.pc-bodywrap\{animation:jlWalkHop/, '걷기 = 통통 튀기');
  assert.match(block, /@keyframes jlWalkHop\{[\s\S]*?scale\(\.9,1\.12\)[\s\S]*?scale\(1\.16,\.85\)/, '걷기 = 쭉 늘어났다 철퍽');
  assert.match(block, /\.play-crit\.landing \.pc-bodywrap\{animation:jlLand/, '착지 스쿼시');
  assert.match(block, /\.play-crit\.talking \.pc-bodywrap\{animation:jlTalk/, '말할 때 탱글탱글');
  assert.match(block, /@keyframes jlTalk\{[\s\S]*?scale\(1\.05,\.95\)/, '말할 때 부풀었다 줄었다');
  assert.match(block, /\.play-crit\.g-party \.pc-bodywrap,[^{]*\{animation:jlDance/, '파티 = 다 같이 춤');
  assert.match(block, /@keyframes jlDance\{[\s\S]*?rotate\(-7deg\)[\s\S]*?rotate\(7deg\)/, '파티 = 좌우로 출렁출렁');
});

test('v18 움직임: 톡 치면 scaleY .68 / scaleX 1.32 로 깊게 납작해졌다 잔진동하며 돌아온다', () => {
  const html = readAppHtml();
  const block = sliceSrc(html, '/* ── ④ 몰랑몰랑 움직임', '/* 파티·자동 버튼');
  assert.match(block, /\.play-crit\.touched \.pc-bodywrap\{animation:jlPoke/, '톡 반응');
  assert.match(block, /@keyframes jlPoke\{[\s\S]*?scale\(1\.32,\.68\)/, 'scaleX 1.32 / scaleY .68');
  assert.match(block, /@keyframes jlPoke\{[\s\S]*?scale\(\.84,1\.18\)[\s\S]*?scale\(1\.16,\.86\)[\s\S]*?scale\(\.93,1\.08\)/, '푸딩처럼 여러 번 잔진동');
});

test('v18 움직임: 젤리 팔이 상태마다 살랑살랑·흔들흔들·들썩들썩 휘젓는다', () => {
  const html = readAppHtml();
  const block = sliceSrc(html, '/* ── ④ 몰랑몰랑 움직임', '/* 파티·자동 버튼');
  assert.match(block, /\.jl-arm\{[^}]*transform-box:view-box/, 'SVG 어깨 축');
  assert.match(block, /\.jl-arm\.l\{animation:jlArmIdleL/, '가만히 = 왼팔 살랑');
  assert.match(block, /\.jl-arm\.r\{animation:jlArmIdleR/, '가만히 = 오른팔 살랑');
  assert.match(block, /\.play-crit\.walking \.jl-arm\.l\{animation:jlArmWalkL/, '걷기 = 팔 흔들');
  assert.match(block, /\.play-crit\.talking \.jl-arm\.r\{animation:jlArmTalkR/, '말하기 = 팔 들썩');
  assert.match(block, /\.play-crit\.touched \.jl-arm\.l\{animation:jlArmPokeL/, '톡 = 팔 활짝');
  assert.match(block, /@keyframes jlArmPokeL\{[\s\S]*?rotate\(-116deg\)/, '톡 = 팔을 크게 휘젓는다');
  assert.match(block, /\.play-crit\.i-wave \.jl-arm\.r,[^{]*\{animation:jlArmHelloR/, '손 흔들기');
});

/* ───────────── 6. 서비스 워커 ───────────── */

test('v18 서비스 워커: 캐시 이름이 v18 이고 v18 변경 요약이 있다', () => {
  const sw = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v18';/);
  assert.ok(sw.indexOf('ai-meeting-room-shell-v17') < 0, 'v17 캐시 이름은 남아 있지 않다');
  assert.match(sw, /v18: '🎪 AI 놀이터'와 단톡방 무대의 AI 캐릭터가 사진 속 다섯 마리 반짝이는 젤리/);
});
