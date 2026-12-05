// test/v17-figure-avatars.test.mjs
// 🐾 v17 · 사진 속 5마리(고양이·펭귄·강아지·토끼·판다) 피규어 아바타
// 1) CSS 에 전신(--fig-N)·얼굴(--face-N) WebP 5쌍이 실제 이미지로 들어 있다
// 2) 대화창·참여자·슬롯 카드·환영 화면은 얼굴 그림, 무대는 전신 그림
// 3) 단톡방 무대·놀이터 마크업에 st-fig / pc-fig / pc-voice 가 붙는다
// 4) PLAY_BG 6번째 = 🌌 우주 은하수 (레이어·바닥·별·나선 은하)
// 5) playLean — 보는 쪽으로 몸을 기울인다
// 6) 서비스 워커 캐시 v17
// 실행: npm test  (또는 node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import { readAppHtml } from '../tools/extract-api.mjs';

function sliceSrc(html, startMarker, endMarker) {
  const a = html.indexOf(startMarker);
  const b = html.indexOf(endMarker, a + startMarker.length);
  if (a < 0 || b < 0) throw new Error('구간을 찾지 못했습니다: ' + startMarker + ' ~ ' + endMarker);
  return html.slice(a, b);
}

/* index.html 의 :root 안 데이터 URI 만 뽑는다 */
function figureVars(html) {
  const root = sliceSrc(html, ':root{\n    --fig-1:', '\n  }\n\n  /* ── ① 대화창');
  const vars = {};
  const re = /--(fig|face)-([1-5]):url\("data:image\/webp;base64,([A-Za-z0-9+/=]+)"\);/g;
  let m;
  while ((m = re.exec(root)) !== null) {
    vars[m[1] + m[2]] = m[3];
  }
  return vars;
}

const SLOT_NAMES = { 1: '고양이', 2: '펭귄', 3: '강아지', 4: '토끼', 5: '판다' };

/* ───────────── 1. 그림 자산 ───────────── */

test('v17 그림: 슬롯 1~5의 전신·얼굴 WebP 가 CSS 변수로 들어 있다', () => {
  const vars = figureVars(readAppHtml());
  for (let slot = 1; slot <= 5; slot++) {
    for (const kind of ['fig', 'face']) {
      const b64 = vars[kind + slot];
      assert.ok(b64, `${kind}-${slot} (${SLOT_NAMES[slot]})`);
      assert.ok(b64.length > 4000, `${kind}-${slot} 는 실제 그림 크기`);
      const buf = Buffer.from(b64, 'base64');
      assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', `${kind}-${slot} RIFF`);
      assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP', `${kind}-${slot} WEBP`);
    }
  }
});

test('v17 CSS: 아바타 텍스트를 숨기고 슬롯마다 얼굴 그림을 배경으로 쓴다', () => {
  const html = readAppHtml();
  const css = sliceSrc(html, '/* ═════════ v17 · 🐾 5종 동물 피규어 아바타', '/* 낮은 화면 · 좁은 화면 보정 */');
  assert.match(css, /\.avatar,\.m-av,\.sc-av,\.w-avatars span\{[^}]*font-size:0!important/, '이모지·숫자 텍스트 숨김');
  for (let slot = 1; slot <= 5; slot++) {
    assert.match(
      css,
      new RegExp(`\\.avatar\\.s${slot},\\.m-av\\.s${slot},\\.sc-av\\.s${slot},\\.w-avatars \\.w${slot}\\{background-image:var\\(--face-${slot}\\)`),
      `${SLOT_NAMES[slot]} 얼굴 아바타`
    );
  }
  assert.match(css, /\.avatar::after\{display:none;\}/, '그림 위 볼터치 제거');
  assert.match(css, /\.avatar::before\{display:none;\}/, '동물 귀가 있으니 안테나 제거');
});

test('v17 CSS: 무대는 전신 그림 — 기존 CSS 몸통은 숨기고 그림이 그 자리를 대신한다', () => {
  const html = readAppHtml();
  const css = sliceSrc(html, '/* ═════════ v17 · 🐾 5종 동물 피규어 아바타', '/* 낮은 화면 · 좁은 화면 보정 */');
  assert.match(css, /\.st-fig\{[^}]*background:var\(--fig\) 50% 100%\/contain no-repeat/, '단톡방 무대 전신');
  assert.match(css, /\.pc-fig\{[^}]*background:var\(--fig\) 50% 100%\/contain no-repeat/, '놀이터 전신');
  assert.match(css, /\.play-crit \.pc-head,\.play-crit \.pc-arm,\.play-crit \.pc-leg,/, '기존 머리·팔다리 숨김');
  assert.match(css, /\.st-body\{display:none;\}/, '단톡방 무대 기존 몸통 숨김');
  assert.match(css, /\.play-crit\.lean-l \.pc-fig\{--lean:-5deg;\}/, '왼쪽을 볼 땐 왼쪽으로 기울임');
  assert.match(css, /\.play-crit\.lean-r \.pc-fig\{--lean:5deg;\}/, '오른쪽을 볼 땐 오른쪽으로 기울임');
  assert.match(css, /\.pc-voice i\{[^}]*animation:pcVoice/, '말할 때 음성 파동');
});

/* ───────────── 2. 마크업 · 렌더 ───────────── */

test('v17 마크업: 단톡방 무대·놀이터 캐릭터에 전신 피규어 자리가 생긴다', () => {
  const html = readAppHtml();
  assert.match(html, /'<span class="st-fig" aria-hidden="true"><\/span>' \+\n\s+'<span class="st-body">/, '단톡방 무대 st-fig');
  assert.match(html, /'<span class="pc-fig" aria-hidden="true"><\/span>' \+/, '놀이터 pc-fig');
  assert.match(html, /'<span class="pc-voice" aria-hidden="true"><i><\/i><i><\/i><i><\/i><\/span>'/, '음성 파동');
});

/* ───────────── 3. 🌌 우주 은하수 배경 ───────────── */

test('v17 은하수: 무대 안에 6번째 배경 레이어가 있다', () => {
  const html = readAppHtml();
  const box = sliceSrc(html, '<div class="pbg pbg-galaxy">', '<div class="play-lights"');
  for (const cls of ['pb-neb n1', 'pb-neb n2', 'pb-spiral', 'pb-core', 'pb-stars', 'pb-mist', 'pb-shoot']) {
    assert.ok(box.indexOf('class="' + cls + '"') >= 0, cls);
  }
  const css = sliceSrc(html, '/* ── ④ 6번째 랜덤 배경 · 🌌 우주 은하수 ── */', '/* 낮은 화면 · 좁은 화면 보정 */');
  assert.match(css, /\.play-bg\.bg-galaxy \.pbg-galaxy\{opacity:1;\}/, '은하수만 보임');
  assert.match(css, /\.pbg-galaxy \.pb-spiral\{[^}]*conic|\.pbg-galaxy \.pb-spiral\{/, '나선 은하');
  assert.match(css, /\.pbg-galaxy \.pb-stars\{[^}]*radial-gradient/, '별');
  assert.match(css, /\.play-stage\.bg-galaxy \.play-floor\{/, '은하수 바닥');
  assert.match(css, /\.play-stage\.bg-galaxy \.play-crit\{filter:drop-shadow/, '어두운 배경 대비');
});

test('v17 은하수: PLAY_BG 여섯 번째로 뽑히고, 지금 배경은 피한다', () => {
  const html = readAppHtml();
  const src = sliceSrc(html, 'var PLAY_BG = [', 'function isPlayMode()');
  const ctx = vm.createContext({});
  vm.runInContext(src, ctx);
  const bg = vm.runInContext('PLAY_BG', ctx);
  assert.equal(bg.length, 6);
  const last = bg[5];
  assert.equal(last.id, 'galaxy');
  assert.equal(last.icon, '🌌');
  assert.equal(last.name, '우주 은하수');
  assert.equal(last.short, '은하수');
});

/* ───────────── 4. playLean ───────────── */

test('v17 playLean: 보는 방향으로 lean-l / lean-r 클래스를 붙였다 뗀다', () => {
  const html = readAppHtml();
  const src = sliceSrc(html, 'function playLean(c, x) {', '/* 시선 계산');
  const ctx = vm.createContext({
    stageAddClass(el, cls) { el.className += ' ' + cls; },
    stageRemoveClass(el, cls) { el.className = el.className.replace(' ' + cls, ''); }
  });
  vm.runInContext(src, ctx);
  const el = { className: 'play-crit' };
  const c = { el };
  assert.equal(vm.runInContext('playLean', ctx)(c, -3), 'lean-l');
  assert.match(el.className, /lean-l/);
  assert.equal(vm.runInContext('playLean', ctx)(c, 3), 'lean-r');
  assert.doesNotMatch(el.className, /lean-l/);
  assert.match(el.className, /lean-r/);
  assert.equal(vm.runInContext('playLean', ctx)(c, 0), '');
  assert.doesNotMatch(el.className, /lean-r/);
});

/* ───────────── 5. 서비스 워커 ───────────── */

test('v17 서비스 워커: 캐시 이름이 v17 이고 v17 변경 요약이 있다', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const sw = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v17';/);
  assert.ok(sw.indexOf('ai-meeting-room-shell-v16') < 0, 'v16 캐시 이름은 남아 있지 않다');
  assert.match(sw, /v17: '🎪 AI 놀이터'와 단톡방 무대의 AI 캐릭터가 사진 속 다섯 마리/);
});
