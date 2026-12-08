// test/playground-joints-backgrounds.test.mjs
// 🎪 AI 놀이터 v14 — 팔꿈치·무릎 2단 관절 + 🎲 랜덤 배경
// 1) 캐릭터 마크업: 어깨→팔꿈치(손), 골반→무릎(발) 2단 관절
// 2) 관절 CSS: transform-origin, 걷기·춤·발구르기·점프·손짓이 팔꿈치/무릎을 굽힌다
// 3) 배경 마크업·CSS: 산·바다·파티룸·길거리·캠핑 5종, 어두운 배경 대비
// 4) 배경 JS: PLAY_BG 목록, 같은 배경 피해서 뽑기, 적용/초기화/순환
// 5) renderPlayStage: 들어올 때 배경을 새로 뽑고, 떠나면 초기화
// 6) 점프 제스처(detectGesture → jump)와 버튼 배선
// 실행: npm test  (또는 node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { readAppHtml, REPO_ROOT } from '../tools/extract-api.mjs';

function sliceSrc(html, startMarker, endMarker) {
  const a = html.indexOf(startMarker);
  if (a < 0) throw new Error('구간 시작을 찾지 못했습니다: ' + startMarker);
  const b = html.indexOf(endMarker, a + startMarker.length);
  if (b < 0) throw new Error('구간 끝을 찾지 못했습니다: ' + endMarker);
  return html.slice(a, b);
}

/* ───────────── 가짜 DOM ───────────── */

function fakeEl(tag) {
  return {
    tagName: tag,
    className: '',
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    style: {},
    children: [],
    attrs: {},
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
    removeChild(child) {
      const k = this.children.indexOf(child);
      if (k >= 0) this.children.splice(k, 1);
      return child;
    },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    removeAttribute(name) { delete this.attrs[name]; },
    querySelector() { return fakeEl('div'); },
    querySelectorAll() { return []; },
    parentNode: null
  };
}

const FIVE = ['factbomb', 'contrarian', 'prophet', 'timid', 'flirt'];
const EMOJI = ['🤬', '😤', '😵‍💫', '🥺', '😏'];

function loadPlayApp(opts = {}) {
  const html = readAppHtml();
  const textSrc = sliceSrc(html, 'function plainText(s) {', 'function chatPrevTurn() {');
  const classSrc = sliceSrc(html, 'function stageAddClass(el, cls) {', '/* 무대에 올릴 AI 목록');
  const playSrc = sliceSrc(
    html,
    '/* ═══════════════════ 🎪 AI 놀이터 (v14)',
    '/* ═══════════════════ AI 단톡방 엔진 (v4)'
  );

  const slots = FIVE.map((preset) => ({ preset, trait: '', provider: 'gemini', on: true, name: '' }));
  const els = {};
  const rafQueue = [];
  const toasts = [];

  const windowObj = {
    requestAnimationFrame(fn) { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame() {}
  };

  const ctx = vm.createContext({
    state: {
      mode: opts.mode || 'playground',
      slots,
      playParty: false,
      playFocus: false,
      playBg: '',
      chat: { turns: opts.turns || [], startedAt: '', topic: '' }
    },
    document: {
      createElement: fakeEl,
      body: fakeEl('body'),
      hidden: false
    },
    window: windowObj,
    esc: (s) => String(s == null ? '' : s),
    $: (id) => (els[id] = els[id] || fakeEl('div')),
    modeInfo: () => ({ actives: [0, 1, 2, 3, 4], keyed: [], real: false }),
    slotAvatar: (i) => EMOJI[i],
    slotAvatarClass: () => ' emo',
    toast: (m) => toasts.push(m),
    setTimeout: () => 1,
    clearTimeout: () => {},
    console
  });
  vm.runInContext(textSrc + '\n' + classSrc + '\n' + playSrc, ctx);

  const get = (name) => vm.runInContext(name, ctx);
  return {
    ctx,
    els,
    toasts,
    run: (expr) => vm.runInContext(expr, ctx),
    PLAY_BG: get('PLAY_BG'),
    renderPlayStage: get('renderPlayStage'),
    playPickBg: get('playPickBg'),
    playApplyBg: get('playApplyBg'),
    playBgReset: get('playBgReset'),
    playStageChrome: get('playStageChrome'),
    cyclePlayBg: get('cyclePlayBg'),
    detectGesture: get('detectGesture'),
    playSpeech: get('playSpeech'),
    playCast: () => get('playCast'),
    state: () => get('state')
  };
}

/* ───────────── 1. 관절 마크업 ───────────── */

test('마크업: 팔다리가 2단 관절 — 어깨→팔꿈치→손, 골반→무릎→발', () => {
  const html = readAppHtml();
  assert.match(html, /<span class="pc-arm l"><span class="pc-fore"><span class="pc-hand"><\/span><\/span><\/span>/, '왼팔 = 상완·전완·손');
  assert.match(html, /<span class="pc-arm r"><span class="pc-fore"><span class="pc-hand"><\/span><\/span><\/span>/, '오른팔 = 상완·전완·손');
  assert.match(html, /<span class="pc-leg l"><span class="pc-shin"><i><\/i><\/span><\/span>/, '왼다리 = 허벅지·종아리·발');
  assert.match(html, /<span class="pc-leg r"><span class="pc-shin"><i><\/i><\/span><\/span>/, '오른다리 = 허벅지·종아리·발');
});

test('CSS: 관절축(transform-origin)과 마디 굵기가 팔꿈치·무릎에 걸려 있다', () => {
  const css = sliceSrc(readAppHtml(), '.pc-arm{', '.pc-shadow{');
  assert.match(css, /\.pc-fore\{[\s\S]*?transform-origin:50% 0/, '팔꿈치는 전완 위쪽 축');
  assert.match(css, /\.pc-shin\{[\s\S]*?transform-origin:50% 0/, '무릎은 종아리 위쪽 축');
  assert.match(css, /\.pc-hand\{[^}]*border-radius:50%/, '손');
  assert.match(css, /\.pc-leg i\{[^}]*height:4\.8px/, '발');
});

/* ───────────── 2. 관절 애니메이션 ───────────── */

test('CSS: 걷기 — 다리·팔 흔들림에 팔꿈치·무릎 접힘이 따라붙는다', () => {
  const css = sliceSrc(readAppHtml(), '/* 걷기 — 좌우로 번갈아 내딛는 다리', '/* 표정 제스처 */');
  assert.match(css, /@keyframes pcKneeL/, '무릎 굽힘 키프레임');
  assert.match(css, /@keyframes pcKneeR/, '반대쪽 무릎');
  assert.match(css, /@keyframes pcElbowWalkL/, '팔꿈치 굽힘 키프레임');
  assert.match(css, /@keyframes pcElbowWalkR/);
  assert.match(css, /\.play-crit\.walking \.pc-leg\.l\{animation:pcStepL/, '허벅지 흔들림 유지');
  assert.match(css, /\.play-crit\.walking \.pc-leg\.l \.pc-shin\{animation:pcKneeL/, '걸을 때 무릎이 접힌다');
  assert.match(css, /\.play-crit\.walking \.pc-arm\.l \.pc-fore\{animation:pcElbowWalkL/, '걸을 때 팔꿈치가 접힌다');
});

test('CSS: 춤·발구르기·점프·손짓·환호가 관절을 쓴다', () => {
  const css = sliceSrc(readAppHtml(), '/* 표정 제스처 */', '/* 파티 — 조명과 색종이');
  assert.match(css, /@keyframes pcElbowUpL/, '춤 — 팔 꺾기');
  assert.match(css, /@keyframes pcKneeDanceL/, '춤 — 무릎 바운스');
  assert.match(css, /\.play-crit\.g-party \.pc-leg\.l \.pc-shin\{animation:pcKneeDanceL/, '파티 댄스 무릎');
  assert.match(css, /@keyframes pcElbowFistL/, '화남 — 주먹 쥔 팔꿈치');
  assert.match(css, /@keyframes pcKneeStomp/, '발구르기 무릎');
  assert.match(css, /@keyframes pcKneeJump/, '점프 무릎 굽힘');
  assert.match(css, /\.play-crit\.g-shock \.pc-leg\.l \.pc-shin\{animation:pcKneeJump/, '놀람 점프도 무릎을 굽힌다');
  assert.match(css, /@keyframes pcElbowWaveR/, '손짓 팔꿈치');
  assert.match(css, /@keyframes pcLeap/, '도약');
  assert.match(css, /@keyframes pcArmLeapL/, '도약 — 팔 벌림');
  assert.match(css, /\.play-crit\.g-jump \.pc-bodywrap\{animation:pcLeap/, '점프 제스처');
  assert.match(css, /@keyframes pcElbowHugL/, '하트 — 팔 감싸기');
  const party = sliceSrc(readAppHtml(), '/* 파티 — 조명과 색종이', '/* 🔍 크게 보기');
  assert.match(party, /\.play-stage\.party \.play-crit \.pc-leg\.l \.pc-shin\{animation:pcKneeDanceL/, '파티 모드 전원 무릎 바운스');
  assert.match(party, /\.play-stage\.party \.play-crit \.pc-arm\.r \.pc-fore\{animation:pcElbowUpR/, '파티 모드 전원 팔 꺾기');
});

test('CSS: 크게 보기에서도 관절 마디가 비율에 맞게 커진다', () => {
  const css = sliceSrc(readAppHtml(), '/* 크게 보기에서는 캐릭터도', 'body.play-focus .pc-shadow');
  assert.match(css, /body\.play-focus \.pc-fore\{[^}]*height:18\.75px/, '전완 확대');
  assert.match(css, /body\.play-focus \.pc-shin\{[^}]*height:20\.25px/, '종아리 확대');
  assert.match(css, /body\.play-focus \.pc-hand\{/, '손 확대');
});

/* ───────────── v15: 팔다리가 한눈에 보이게 크게 움직인다 ───────────── */

function angleOf(src, name) {
  const start = src.indexOf('@keyframes ' + name + '{');
  if (start < 0) throw new Error('키프레임을 찾지 못했습니다: ' + name);
  const next = src.indexOf('@keyframes ', start + 1);
  const block = src.slice(start, next > 0 ? next : src.length);
  const out = [];
  const re = /rotate\((-?[\d.]+)deg\)/g;
  let m;
  while ((m = re.exec(block))) out.push(Number(m[1]));
  return out;
}

test('v15: 팔다리 마디가 충분히 길고 흔드는 각도가 크다', () => {
  const css = sliceSrc(readAppHtml(), '.pc-arm{', '.pc-shadow{');
  const num = (sel, prop) => {
    const m = css.match(new RegExp(sel.replace('.', '\\.') + '\\{[^}]*' + prop + ':([\\d.]+)px'));
    return m ? Number(m[1]) : NaN;
  };
  assert.ok(num('.pc-arm', 'height') >= 11, '위팔 길이');
  assert.ok(num('.pc-fore', 'height') >= 11, '전완 길이');
  assert.ok(num('.pc-leg', 'height') >= 11, '허벅지 길이');
  assert.ok(num('.pc-shin', 'height') >= 12, '종아리 길이');

  const walk = sliceSrc(readAppHtml(), '/* 걷기 — 좌우로 번갈아 내딛는 다리', '/* 표정 제스처 */');
  const stepL = angleOf(walk, 'pcStepL').sort((a, b) => a - b);
  assert.ok(stepL[stepL.length - 1] - stepL[0] >= 20, '걸을 때 허벅지 흔들림 폭 20도 이상');
  const kneeL = angleOf(walk, 'pcKneeL');
  assert.ok(Math.max(...kneeL.map(Math.abs)) >= 40, '걸을 때 무릎 굽힘 40도 이상');
  const armL = angleOf(walk, 'pcArmWalkL').sort((a, b) => a - b);
  assert.ok(armL[armL.length - 1] - armL[0] >= 30, '걸을 때 팔 흔들림 폭 30도 이상');
});

test('v15: 가만히 있을 때도 골반·무릎·발이 각자 움직인다', () => {
  const css = sliceSrc(readAppHtml(), '.pc-arm{', '.pc-shadow{');
  assert.match(css, /\.pc-leg\.l\{[^}]*animation:pcHipIdleL/, '왼골반 idle');
  assert.match(css, /\.pc-leg\.r\{[^}]*animation:pcHipIdleR/, '오른골반 idle');
  assert.match(css, /\.pc-leg i\{[^}]*animation:pcFootIdle/, '발 idle');
  assert.match(css, /\.pc-leg\.r \.pc-shin\{animation-name:pcKneeIdleR/, '오른무릎은 반대 위상');
});

test('v15: 모션 줄이기 설정에서도 놀이터 팔다리는 천천히 움직인다', () => {
  const html = readAppHtml();
  const block = sliceSrc(html, '@media (prefers-reduced-motion:reduce){', '</style>');
  assert.match(block, /\.pc-bodywrap,\.pc-arm,\.pc-fore,\.pc-leg,\.pc-shin,\.pc-leg i,\.pc-shadow\{/, '놀이터 팔다리 예외');
  assert.match(block, /animation-duration:3\.6s !important/, '느린 속도로 유지');
});

/* ───────────── 3. 배경 마크업·CSS ───────────── */

test('마크업: 무대 안에 6종 배경 레이어가 겹쳐 있다', () => {
  const html = readAppHtml();
  const box = sliceSrc(html, '<div class="play-bg" id="playBg"', '<div class="play-lights"');
  for (const id of ['mountain', 'sea', 'disco', 'street', 'camp', 'galaxy']) {
    assert.match(box, new RegExp(`class="pbg pbg-${id}"`), `${id} 레이어`);
  }
  assert.match(html, /id="playBgBtn"[^>]*type="button"/, '배경 바꾸기 버튼');
  assert.match(html, /id="playBgBtn"[^>]*>🎲 산</, '처음엔 산');
  const inner = html.indexOf('id="playInner"');
  assert.ok(html.indexOf('id="playBg"') > inner, '배경은 무대 안쪽');
  assert.ok(html.indexOf('id="playCast"') > html.indexOf('id="playBg"'), '캐릭터가 배경 위에 온다');
});

test('CSS: 배경 6종 — 하늘·바다·파티룸·길거리·밤하늘·우주 은하 도형과 전환', () => {
  const css = sliceSrc(readAppHtml(), '/* ═════════ v14 · 🎲 랜덤 배경', '/* 한 명의 다리 달린 캐릭터 */');
  assert.match(css, /\.play-bg\{position:absolute;inset:0;z-index:0/, '무대 배경 레이어');
  assert.match(css, /\.play-bg \.pbg\{[^}]*opacity:0/, '기본은 숨김');
  for (const id of ['mountain', 'sea', 'disco', 'street', 'camp']) {
    assert.ok(css.indexOf('.play-bg.bg-' + id + ' .pbg-' + id) >= 0, `${id} 활성 선택자`);
  }
  assert.match(css, /\.play-bg\.bg-camp \.pbg-camp\{opacity:1/, '활성 배경만 보인다');
  assert.match(css, /\.pbg-mountain \.pb-peak1\{[^}]*clip-path:polygon\(50% 0,100% 100%,0 100%\)/, '산 봉우리');
  assert.match(css, /\.pbg-mountain \.pb-ground\{/, '산 언덕');
  assert.match(css, /\.pbg-sea \.pb-wave/, '바다 물결');
  assert.match(css, /\.pbg-sea \.pb-sand\{/, '모래사장');
  assert.match(css, /\.pbg-disco \.pb-ball\{/, '파티룸 미러볼');
  assert.match(css, /\.pbg-disco \.pb-checker\{/, '파티룸 체크 바닥');
  assert.match(css, /\.pbg-disco \.pb-beam\{/, '파티룸 조명');
  assert.match(css, /\.pbg-street \.pb-bld\{/, '길거리 빌딩');
  assert.match(css, /\.pbg-street \.pb-road\{/, '길거리 도로');
  assert.match(css, /\.pbg-camp \.pb-stars\{/, '별');
  assert.match(css, /\.pbg-camp \.pb-tent\{/, '텐트');
  assert.match(css, /\.pbg-camp \.pb-fire\{/, '모닥불');
});

test('CSS: 배경마다 바닥색이 맞고, 어두운 배경은 글씨 대비를 올린다', () => {
  const css = sliceSrc(readAppHtml(), '/* 배경 위에서도 캐릭터·글씨가 또렷하게', '/* 배경 바꾸기 버튼 */');
  for (const id of ['mountain', 'sea', 'disco', 'street', 'camp']) {
    assert.match(css, new RegExp(`\\.play-stage\\.bg-${id} \\.play-floor\\{`), `${id} 바닥`);
  }
  /* v17 의 🌌 은하수 바닥은 뒤쪽 v17 블록에서 따로 검사한다 */
  assert.match(css, /\.play-stage\.bg-disco \.play-crit,/, '어두운 배경 그림자');
  assert.match(css, /\.play-stage\.bg-camp \.play-crit/);
  assert.match(css, /\.play-stage\.bg-disco \.pc-name/, '어두운 배경 이름표 대비');
  assert.match(css, /\.play-head\{background:linear-gradient\(180deg,rgba\(255,255,255,\.94\)/, '상단 바는 어떤 배경에서도 밝게');
});

/* ───────────── 4. 배경 JS ───────────── */

test('PLAY_BG: 산·바다·파티룸·길거리·캠핑·우주 은하수 6종에 아이콘과 이름', () => {
  const app = loadPlayApp();
  assert.equal(app.PLAY_BG.length, 6);
  assert.deepEqual(Array.from(app.PLAY_BG, (b) => b.id), ['mountain', 'sea', 'disco', 'street', 'camp', 'galaxy']);
  assert.deepEqual(Array.from(app.PLAY_BG, (b) => b.name), ['산', '바다', '파티룸', '길거리', '밤하늘 캠핑', '우주 은하수']);
  for (const b of app.PLAY_BG) assert.match(b.icon, /⛰️|🏖️|🪩|🏙️|🏕️|🌌/);
});

test('playPickBg: 무작위로 고르되 지금 배경은 피한다', () => {
  const app = loadPlayApp();
  app.playApplyBg('sea');
  const twice = [];
  const rnd = () => 0.4;                      /* 0.4*6 = 2 → 파티룸 */
  twice.push(app.playPickBg(rnd).id);
  assert.equal(twice[0], 'disco');

  app.playApplyBg('disco');                   /* 지금 배경과 같으면 한 칸 옆으로 */
  const picked = app.playPickBg(rnd);
  assert.notEqual(picked.id, 'disco');
  assert.ok(app.PLAY_BG.some((b) => b.id === picked.id), '목록 안의 배경');
});

test('playApplyBg: 무대 클래스·배경 레이어·버튼 글씨를 함께 바꾼다', () => {
  const app = loadPlayApp();
  const bg = app.playApplyBg('camp');
  assert.equal(bg.name, '밤하늘 캠핑');
  assert.equal(app.state().playBg, 'camp');
  assert.match(app.els.playStage.className, /\bbg-camp\b/, '무대에 배경 클래스');
  assert.equal(app.els.playStage.attrs['data-bg'], 'camp');
  assert.equal(app.els.playBg.className, 'play-bg bg-camp');
  assert.equal(app.els.playBgBtn.textContent, '🎲 캠핑', '긴 이름은 짧게');
  assert.match(app.els.playBgBtn.attrs['aria-label'], /지금 밤하늘 캠핑/);

  app.playApplyBg('없는배경');                 /* 모르는 id 는 첫 배경으로 */
  assert.equal(app.state().playBg, 'mountain');
});

test('playStageChrome: 파티를 켜고 꺼도 배경 클래스가 남는다', () => {
  const app = loadPlayApp();
  app.playApplyBg('street');
  app.ctx.state.playParty = true;
  app.playStageChrome();
  assert.match(app.els.playStage.className, /play-stage/);
  assert.match(app.els.playStage.className, /\bparty\b/);
  assert.match(app.els.playStage.className, /\bbg-street\b/);
  app.ctx.state.playParty = false;
  app.playStageChrome();
  assert.equal(app.els.playStage.className, 'play-stage bg-street');
});

test('cyclePlayBg: 버튼을 누르면 배경이 바뀌고 이름을 알려 준다', () => {
  const app = loadPlayApp();
  app.renderPlayStage();
  const before = app.state().playBg;
  const bg = app.cyclePlayBg();
  assert.notEqual(bg.id, before, '다른 배경으로');
  assert.equal(app.state().playBg, bg.id);
  assert.ok(app.toasts.some((m) => m.indexOf(bg.name) >= 0), '토스트에 배경 이름');
});

/* ───────────── 5. 들어올 때 랜덤 ───────────── */

test('renderPlayStage: 놀이터에 들어올 때 배경을 새로 뽑고, 떠나면 초기화', () => {
  const app = loadPlayApp();
  app.run('$("playStage").hidden = true'); /* 무대가 숨어 있다가 */
  app.renderPlayStage();                       /* 들어온다 */
  assert.equal(app.els.playStage.hidden, false);
  assert.ok(app.state().playBg, '배경이 골라졌다');
  assert.match(app.els.playStage.className, new RegExp('bg-' + app.state().playBg));
  assert.equal(app.els.playBg.className, 'play-bg bg-' + app.state().playBg);

  const first = app.state().playBg;
  app.renderPlayStage();                       /* 다시 그려도 그대로 */
  assert.equal(app.state().playBg, first, '머무는 동안은 유지');

  app.ctx.state.mode = 'meeting';               /* 떠나면 */
  app.renderPlayStage();
  assert.equal(app.state().playBg, '', '초기화');
  assert.ok(app.els.playStage.className.indexOf('bg-') < 0, '무대 클래스 정리');
  assert.equal(app.els.playBg.className, 'play-bg');

  app.ctx.state.mode = 'playground';            /* 다시 들어오면 새로 뽑는다 */
  app.run('$("playStage").hidden = true');
  app.renderPlayStage();
  assert.ok(app.state().playBg, '다시 골라졌다');
});

/* ───────────── 6. 점프 제스처 · 배선 ───────────── */

test('detectGesture: 점프/폴짝/껑충 → jump, 기존 제스처는 그대로', () => {
  const app = loadPlayApp();
  const cases = [
    ['자 점프!', 'jump'],
    ['폴짝 뛰어보자', 'jump'],
    ['껑충 도약', 'jump'],
    ['ㅋㅋㅋ 이건 웃기다', 'party'],
    ['아 짜증나', 'angry'],
    ['너무 사랑스러워', 'love'],
    ['헉 진짜?', 'shock'],
    ['오늘 점심 뭐 먹지', 'talk']
  ];
  for (const [text, expected] of cases) {
    assert.equal(app.detectGesture(text), expected, `${text} → ${expected}`);
  }
});

test('playSpeech: 점프 대사면 g-jump 클래스와 ⬆️ 아이콘', () => {
  const app = loadPlayApp();
  app.renderPlayStage();
  app.playSpeech(2, '다 같이 폴짝 뛰어보자');
  const cast = app.playCast();
  assert.match(cast[2].el.className, /\bg-jump\b/);
  assert.match(cast[2].fx.innerHTML, /⬆️/);
});

test('배선: 배경 버튼 클릭이 cyclePlayBg 로 이어진다', () => {
  const html = readAppHtml();
  assert.match(html, /\$\("playBgBtn"\)\.addEventListener\("click", function \(\) \{ cyclePlayBg\(\); \}\)/, '배경 버튼');
  assert.match(html, /playPickBg: playPickBg,/, 'debug API 노출');
});

test('서비스 워커 주석: v14 관절·랜덤 배경 요약', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /CACHE_NAME\s*=\s*['"]ai-meeting-room-shell-v34['"]/);
  assert.match(sw, /산·바다·파티룸/);
});
