// test/playground-stage.test.mjs
// 🎪 AI 놀이터 (sw v13)
// 1) 3번째 모드 탭(🎪 AI 놀이터) 마크업 · 360px 3탭 CSS
// 2) 다리 달린 캐릭터 마크업 · 걷기/제스처/파티/크게 보기 CSS
// 3) detectGesture() — ㅋㅋ/화남/사랑/놀람/기본
// 4) playViews() — 켜진 AI만, 슬롯 얼굴 이모지, 무대 안 자리
// 5) renderPlayStage() — 놀이터에서만 그리고, 떠나면 이동 루프 정리
// 6) playSpeech() — 내용에 맞는 제스처 + 말풍선 + 떠오르는 아이콘
// 7) 파티 모드 · 크게 보기 토글
// 8) 자율 이동 tick — 목표로 걸어가고 위치를 갱신한다
// 9) 대화·대기 표시와의 연결 (chatAddTurn → playSpeech)
// 10) 서비스 워커 캐시 v13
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
    querySelector() { return fakeEl('div'); },
    querySelectorAll() { return []; },
    parentNode: null
  };
}

const FIVE = ['factbomb', 'contrarian', 'prophet', 'timid', 'flirt'];
const EMOJI = ['🤬', '😤', '😵‍💫', '🥺', '😏'];

function slotsOf(on) {
  return FIVE.map((id, k) => ({ preset: id, trait: '', provider: 'gemini', on: on ? !!on[k] : true, name: '' }));
}

/* ───────────── 놀이터 앱 로더 ───────────── */

function loadPlayApp(opts = {}) {
  const html = readAppHtml();
  const textSrc = sliceSrc(html, 'function plainText(s) {', 'function chatPrevTurn() {');
  const classSrc = sliceSrc(html, 'function stageAddClass(el, cls) {', '/* 무대에 올릴 AI 목록');
  const playSrc = sliceSrc(
    html,
    '/* ═══════════════════ 🎪 AI 놀이터 (v14)',
    '/* ═══════════════════ AI 단톡방 엔진 (v4)'
  );

  const slots = slotsOf(opts.on);
  const els = {};
  const rafQueue = [];
  const cancelled = [];
  let rafId = 0;

  const windowObj = {
    requestAnimationFrame(fn) { rafId += 1; rafQueue.push({ id: rafId, fn }); return rafId; },
    cancelAnimationFrame(id) { cancelled.push(id); }
  };

  const ctx = vm.createContext({
    state: {
      mode: opts.mode || 'playground',
      slots,
      playParty: false,
      playFocus: false,
      chat: { turns: opts.turns || [], startedAt: '', topic: '' }
    },
    document: {
      createElement: fakeEl,
      body: fakeEl('body'),
      hidden: false
    },
    window: windowObj,
    esc: (s) => String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    $: (id) => (els[id] = els[id] || fakeEl('div')),
    modeInfo: () => ({
      actives: [0, 1, 2, 3, 4].filter((i) => slots[i] && slots[i].on),
      keyed: [],
      real: false
    }),
    slotAvatar: (i, override) => (override ? override[i] : EMOJI[i]),
    slotAvatarClass: () => ' emo',
    toast: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    console
  });
  vm.runInContext(textSrc + '\n' + classSrc + '\n' + playSrc, ctx);

  return {
    ctx,
    els,
    rafQueue,
    cancelled,
    run: (expr) => vm.runInContext(expr, ctx),
    detectGesture: vm.runInContext('detectGesture', ctx),
    playViews: vm.runInContext('playViews', ctx),
    playSpotFor: vm.runInContext('playSpotFor', ctx),
    renderPlayStage: vm.runInContext('renderPlayStage', ctx),
    playSpeech: vm.runInContext('playSpeech', ctx),
    playThinking: vm.runInContext('playThinking', ctx),
    playRoamTick: vm.runInContext('playRoamTick', ctx),
    startRoam: vm.runInContext('startRoam', ctx),
    stopRoam: vm.runInContext('stopRoam', ctx),
    setParty: vm.runInContext('setParty', ctx),
    togglePlayFocus: vm.runInContext('togglePlayFocus', ctx),
    playCast: () => vm.runInContext('playCast', ctx),
    playRecent: () => vm.runInContext('playRecent', ctx),
    playLines: () => vm.runInContext('playLines', ctx),
    roamRunning: () => vm.runInContext('playRoam.raf !== null || playRoam.timer !== null', ctx)
  };
}

/* ───────────── 1. 마크업 · 3탭 ───────────── */

test('마크업: 모드 탭이 3개 — 💼 회의실 · 🍿 단톡방 · 🎪 AI 놀이터', () => {
  const html = readAppHtml();
  const tabs = html.slice(html.indexOf('id="modeSwitch"'), html.indexOf('<!-- 참여자 -->'));
  const modes = Array.from(tabs.matchAll(/data-mode="([a-z]+)"/g), (m) => m[1]);
  assert.deepEqual(modes, ['meeting', 'chatroom', 'playground'], '3개 탭 순서');
  assert.match(tabs, /id="modePlay"[^>]*data-mode="playground"/, '놀이터 탭');
  assert.match(tabs, /🎪<\/span><span class="ms-txt">AI 놀이터/, 'AI 놀이터 라벨');
  assert.ok(tabs.indexOf('🍿') < tabs.indexOf('🎪'), '단톡방 다음이 놀이터');
});

test('마크업: #playStage 무대 — 파티·크게 보기·자동 버튼과 캐릭터 자리', () => {
  const html = readAppHtml();
  const stageAt = html.indexOf('id="playStage"');
  const chatAt = html.indexOf('<main class="chat" id="chat"');
  assert.ok(stageAt > 0 && chatAt > stageAt, '무대가 대화창(main.chat) 위에 온다');
  assert.match(html, /<section class="play-stage" id="playStage"[^>]*hidden>/, '기본은 숨김');
  assert.match(html, /id="partyBtn"[^>]*aria-pressed="false"[^>]*>🎉 파티</, '파티 토글');
  assert.match(html, /id="playAutoBtn"[^>]*>▶ 자동</, '자동 수다');
  assert.match(html, /id="playExpandBtn"[^>]*aria-expanded="false"[^>]*>🔍 크게 보기</, '크게 보기');
  assert.match(html, /id="playCast"/, '캐릭터 자리');
  assert.match(html, /class="play-lights"/, '파티 조명');
  assert.match(html, /id="playConfetti"/, '색종이');
});

test('CSS: 3탭은 360px 폭에서도 한 줄 — 좁은 화면 규칙과 놀이터 탭 색', () => {
  const html = readAppHtml();
  assert.match(html, /\.ms-btn\.ms-play\[aria-selected="true"\]/, '놀이터 탭 선택 색');
  const mq = sliceSrc(html, '@media (max-width:380px){', '}\n  }');
  assert.match(mq, /\.mode-switch\{[^}]*gap:3px/, '좁은 화면 탭 간격');
  assert.match(mq, /\.ms-btn\{[^}]*font-size:10px/, '좁은 화면 글자 크기');
  const sw = sliceSrc(html, '.mode-switch{', '.relay-bar{');
  assert.match(sw, /display:flex/, '탭 가로 배치');
  assert.match(sw, /\.ms-btn\{[\s\S]*?flex:1 1 0;/, '3개가 같은 폭으로 나뉜다');
  assert.match(sw, /white-space:nowrap/, '줄바꿈 금지');
});

/* ───────────── 2. 캐릭터 CSS ───────────── */

test('CSS: 다리·팔 달린 캐릭터 — 걷기(좌우 번갈아), 제스처, 그림자', () => {
  const html = readAppHtml();
  const css = sliceSrc(html, '.play-crit{', '/* 파티 — 조명과 색종이');
  assert.match(css, /\.pc-arm\{/, '팔');
  assert.match(css, /\.pc-arm\.l\{/, '왼팔');
  assert.match(css, /\.pc-arm\.r\{/, '오른팔');
  assert.match(css, /\.pc-leg\{/, '다리');
  assert.match(css, /\.pc-leg\.l\{/, '왼다리');
  assert.match(css, /\.pc-leg\.r\{/, '오른다리');
  assert.match(css, /\.pc-shadow\{/, '바닥 그림자');
  assert.match(css, /@keyframes pcStepL/, '왼다리 걷기');
  assert.match(css, /@keyframes pcStepR/, '오른다리 걷기');
  assert.match(css, /@keyframes pcWaddle/, '걸음 흔들림');
  assert.match(css, /\.play-crit\.walking \.pc-leg\.l\{animation:pcStepL/, '걸을 때 다리 애니메이션');
  assert.match(css, /\.play-crit\.walking \.pc-leg\.r\{animation:pcStepR/, '반대쪽 다리는 반대로');
  assert.match(css, /@keyframes pcDance/, '춤');
  assert.match(css, /@keyframes pcShake/, '화남');
  assert.match(css, /@keyframes pcStompL/, '발 구르기');
  assert.match(css, /@keyframes pcSway/, '하트 흔들림');
  assert.match(css, /@keyframes pcHop/, '놀람 폴짝');
  assert.match(css, /@keyframes pcWave/, '손 흔들기');
  assert.match(css, /\.play-crit\.g-party \.pc-bodywrap/, '파티 제스처');
  assert.match(css, /\.play-crit\.g-angry \.pc-leg\.l/, '화남 발구르기');
  assert.match(css, /\.play-crit\.g-love \.pc-bodywrap/, '사랑 스웨이');
  assert.match(css, /\.play-crit\.g-shock \.pc-bodywrap/, '놀람 점프');
});

test('CSS: 파티 조명·색종이와 크게 보기(상단·탭·참여자 숨김)', () => {
  const html = readAppHtml();
  const css = sliceSrc(html, '.play-lights{', '/* 낮은 화면에서는 놀이터');
  assert.match(css, /\.play-stage\.party \.play-lights\{opacity:1/, '파티 조명');
  assert.match(css, /@keyframes pcDisco/, '디스코 조명');
  assert.match(css, /@keyframes pcFall/, '색종이 낙하');
  assert.match(css, /\.play-stage\.party \.play-crit \.pc-bodywrap\{animation:pcDance/, '파티엔 전원 댄스');
  for (const sel of ['.topbar', '.mode-switch', '.members', '.actions', '.relay-bar', '.chat']) {
    assert.ok(css.includes('body.play-focus ' + sel), `크게 보기에서 ${sel} 숨김`);
  }
  assert.match(css, /body\.play-focus \.play-stage\{flex:1 1 auto/, '무대가 화면을 채운다');
  assert.match(css, /body\.play-focus \.play-inner\{flex:1 1 auto/, '무대 안쪽도 늘어난다');
  assert.match(css, /body\.play-focus \.composer \.chips,/, '입력은 한 줄만 남긴다');
});

/* ───────────── 3. detectGesture ───────────── */

test('detectGesture: ㅋㅋ/파티 → dance, 화/짜증 → angry, 사랑/고마 → love, 헉/진짜/? → shock', () => {
  const app = loadPlayApp();
  const cases = [
    ['ㅋㅋㅋㅋ 이건 좀 웃기다', 'party'],
    ['오늘 파티 하자!', 'party'],
    ['춤 추고 싶다 신나', 'party'],
    ['축하해 대박이다', 'party'],
    ['아 진짜 짜증나', 'angry'],
    ['열받네 뭐라는 거야', 'angry'],
    ['시끄러 반대야', 'angry'],
    ['어이없어 정말', 'angry'],
    ['너무 사랑스러워', 'love'],
    ['그거 좋아 감동이야', 'love'],
    ['고마워 설레네', 'love'],
    ['헉 진짜?', 'shock'],
    ['충격 실화냐', 'shock'],
    ['세상에 말도 안 돼', 'shock'],
    ['오늘 점심 뭐 먹지', 'talk'],
    ['', 'talk']
  ];
  for (const [text, expected] of cases) {
    assert.equal(app.run('detectGesture(' + JSON.stringify(text) + ')'), expected, `${text} → ${expected}`);
  }
});

/* ───────────── 4. playViews ───────────── */

test('playViews: 켜진 AI만, 슬롯 얼굴 이모지, 무대 안에 고르게', () => {
  const app = loadPlayApp();
  const views = app.playViews();
  assert.equal(views.length, 5);
  assert.deepEqual(Array.from(views, (v) => v.name), ['AI 1', 'AI 2', 'AI 3', 'AI 4', 'AI 5']);
  assert.deepEqual(Array.from(views, (v) => v.face), EMOJI, '성격 얼굴 이모지');
  for (let k = 1; k < views.length; k++) assert.ok(views[k].left > views[k - 1].left, '왼쪽 → 오른쪽');
  for (const v of views) {
    assert.ok(v.left >= 8 && v.left <= 92, `자리 ${v.left}% 가 무대 안`);
    assert.ok(v.bottom >= 14 && v.bottom <= 48, `높이 ${v.bottom}px`);
  }

  const someOff = loadPlayApp({ on: [1, 0, 1, 0, 1] });
  const views2 = someOff.playViews();
  assert.deepEqual(Array.from(views2, (v) => v.name), ['AI 1', 'AI 3', 'AI 5'], '켜진 슬롯만');
  const solo = loadPlayApp({ on: [1, 0, 0, 0, 0] }).playViews();
  assert.equal(solo.length, 1);
  assert.equal(solo[0].left, 50, '한 명이면 가운데');
});

test('playSpotFor: 무대 밖으로 나가지 않고, 말하는 AI 옆으로 모이기도 한다', () => {
  const app = loadPlayApp();
  for (let k = 0; k < 50; k++) {
    const spot = app.playSpotFor(k, 5, 50, Math.random);
    assert.ok(spot.x >= 8 && spot.x <= 92, `x ${spot.x}`);
    assert.ok(spot.y >= 14 && spot.y <= 44, `y ${spot.y}`);
  }
  const near = app.playSpotFor(0, 5, 50, () => 0.1);
  assert.ok(Math.abs(near.x - 50) <= 15.1, `speakerX 근처 (${near.x})`);
  const far = app.playSpotFor(0, 5, null, () => 0.5);
  assert.equal(far.x, 50, 'speakerX가 없으면 무대 폭 기준');
});

/* ───────────── 5. renderPlayStage ───────────── */

test('renderPlayStage: 놀이터에서만 다리 달린 캐릭터 5명을 그린다', () => {
  const app = loadPlayApp();
  app.renderPlayStage();

  const stage = app.els.playStage;
  const host = app.els.playCast;
  assert.equal(stage.hidden, false, '놀이터에서는 보인다');
  assert.equal(host.children.length, 5);

  host.children.forEach((el, k) => {
    assert.match(el.className, /\bplay-crit\b/);
    assert.match(el.className, new RegExp(`\\bs${k + 1}\\b`), '슬롯 색');
    assert.equal(el.attrs['data-name'], `AI ${k + 1}`);
    assert.match(el.attrs.style, /left:[\d.]+%;bottom:\d+px/, '무대 위 자리');

    const pop = el.children[0];
    const wrap = pop.children[3];
    assert.match(wrap.innerHTML, /class="pc-head"/, '머리/몸통');
    assert.match(wrap.innerHTML, new RegExp(EMOJI[k]), `얼굴 ${EMOJI[k]}`);
    assert.match(wrap.innerHTML, /class="pc-arm l"/, '왼팔');
    assert.match(wrap.innerHTML, /class="pc-arm r"/, '오른팔');
    assert.match(wrap.innerHTML, /class="pc-leg l"><span class="pc-shin"><i><\/i><\/span><\/span>/, '왼다리 + 종아리 + 발');
    assert.match(wrap.innerHTML, /class="pc-leg r"><span class="pc-shin"><i><\/i><\/span><\/span>/, '오른다리 + 종아리 + 발');
    assert.match(wrap.innerHTML, /class="pc-shadow"/, '바닥 그림자');
    assert.equal(pop.children[0].className, 'pc-bubble', '말풍선');
    assert.equal(pop.children[1].className, 'pc-think', '생각 풍선');
    assert.equal(pop.children[2].className, 'pc-fx', '떠오르는 아이콘');
    assert.equal(pop.children[4].textContent, `AI ${k + 1}`, '이름표');
  });
  assert.equal(app.els.playEmpty.hidden, true, '켜진 AI가 있으니 빈 안내는 숨김');
});

test('renderPlayStage: 회의실·단톡방에서는 숨기고 이동 루프도 멈춘다', () => {
  const app = loadPlayApp();
  app.renderPlayStage();
  assert.equal(app.roamRunning(), true, '놀이터에서는 걷기 루프가 돈다');
  const id = app.ctx.playRoam ? app.run('playRoam.raf') : null;
  assert.ok(id !== null, 'rAF 예약 id');

  app.ctx.state.mode = 'meeting';
  app.renderPlayStage();
  assert.equal(app.els.playStage.hidden, true, '회의실에서는 숨김');
  assert.equal(app.els.playCast.innerHTML, '', '캐릭터 없음');
  assert.equal(app.roamRunning(), false, '이동 루프 정리');
  assert.ok(app.cancelled.includes(id), 'requestAnimationFrame 취소');

  app.ctx.state.mode = 'chatroom';
  app.renderPlayStage();
  assert.equal(app.els.playStage.hidden, true, '단톡방에서도 숨김');
});

test('renderPlayStage 는 저장된 최근 두 발언 말풍선을 되살린다', () => {
  const turns = [
    { slot: -1, text: '야 뭐해' },
    { slot: 0, text: '어쩌구 저쩌구' },
    { slot: 3, text: '뭐라는 거야' }
  ];
  const app = loadPlayApp({ turns });
  app.renderPlayStage();
  const cast = app.playCast();
  assert.match(cast[3].bubble.className, /\blatest\b/, '마지막 발언이 최신');
  assert.match(cast[0].bubble.className, /\bprev\b/, '그 앞 발언은 prev');
  assert.equal(cast[3].tx.textContent, '뭐라는 거야');
});

/* ───────────── 6. playSpeech ───────────── */

test('playSpeech: 말의 내용에 맞춰 제스처·말풍선·아이콘을 띄운다', () => {
  const app = loadPlayApp();
  app.renderPlayStage();
  let cast = app.playCast();

  app.playSpeech(1, 'ㅋㅋㅋ 이거 완전 신나');
  cast = app.playCast();
  assert.match(cast[1].el.className, /\bg-party\b/, 'ㅋㅋ → 춤');
  assert.match(cast[1].bubble.className, /\bon\b/, '말풍선');
  assert.match(cast[1].bubble.className, /\blatest\b/, '최신');
  assert.equal(cast[1].tx.textContent, 'ㅋㅋㅋ 이거 완전 신나');
  assert.match(cast[1].fx.innerHTML, /🎵/, '음표 아이콘');
  assert.match(cast[1].fx.innerHTML, /✨/, '반짝 아이콘');

  app.playSpeech(2, '아 진짜 짜증나');
  cast = app.playCast();
  assert.match(cast[2].el.className, /\bg-angry\b/, '짜증 → 발 구르기');
  assert.match(cast[2].fx.innerHTML, /💢/, '화남 아이콘');
  assert.ok(cast[1].bubble.className.indexOf('prev') < 0, '바로 옆 캐릭터의 앞 발언은 겹치지 않게 감춘다');
  assert.match(cast[2].bubble.className, /\blatest\b/);

  app.playSpeech(3, '너무 사랑스러워');
  assert.match(app.playCast()[3].el.className, /\bg-love\b/);
  assert.match(app.playCast()[3].fx.innerHTML, /💕/);

  app.playSpeech(4, '헉 진짜?');
  assert.match(app.playCast()[4].el.className, /\bg-shock\b/);
  assert.match(app.playCast()[4].fx.innerHTML, /❗/);

  app.playSpeech(0, '오늘 점심 뭐 먹지');
  assert.match(app.playCast()[0].el.className, /\bg-talk\b/, '기본은 손 흔들기');
  assert.deepEqual(Array.from(app.playRecent()), [4, 0], '최근 두 명만');
});

test('앞 발언 말풍선은 캐릭터가 멀리 떨어져 있을 때만 흐리게 보여 준다', () => {
  const app = loadPlayApp({ on: [1, 0, 0, 0, 1] });
  app.renderPlayStage();
  app.playSpeech(0, '어쩌구 저쩌구');
  app.playSpeech(4, '뭐라는 거야');
  const cast = app.playCast();
  const bySlot = (i) => cast.find((c) => c.slot === i);
  assert.match(bySlot(4).bubble.className, /\blatest\b/);
  assert.match(bySlot(0).bubble.className, /\bprev\b/, '멀리 있으면 앞 발언도 보인다');
});

test('무대 말풍선은 70자까지만, 생각 중이면 말풍선을 잠시 숨긴다', () => {
  const app = loadPlayApp();
  app.renderPlayStage();
  const long = '이건 정말 길고 긴 이야기인데 말이지 우리가 어제 이야기했던 그 계획 말고 다른 계획을 세워야 할 것 같아서 계속 생각 중이었어 정말로';
  app.playSpeech(3, long);
  const line = app.playCast()[3].tx.textContent;
  assert.ok(line.length <= 71, `${line.length}자`);
  assert.ok(line.endsWith('…'));

  app.playThinking(3);
  assert.match(app.playCast()[3].el.className, /\bis-thinking\b/, '생각 중 표시');
  assert.equal(app.run('playThinkSlot'), 3);
  app.playThinking(-1);
  assert.ok(app.playCast()[3].el.className.indexOf('is-thinking') < 0, '대기 표시 해제');
});

/* ───────────── 7. 파티 · 크게 보기 ───────────── */

test('파티 토글: 조명·색종이·전원 댄스, 끄면 원래대로', () => {
  const app = loadPlayApp();
  app.renderPlayStage();

  assert.equal(app.setParty(true), true);
  assert.equal(app.ctx.state.playParty, true);
  assert.match(app.els.playStage.className, /\bparty\b/, '무대에 파티 클래스');
  assert.equal(app.els.partyBtn.attrs['aria-pressed'], 'true');
  assert.match(app.els.partyBtn.textContent, /파티 중/);
  assert.ok(app.els.playConfetti.innerHTML.indexOf('pc-c') > 0, '색종이 생성');
  for (const r of app.playCast()) assert.match(r.el.className, /\bg-party\b/, '전원 춤');

  app.setParty(false);
  assert.equal(app.ctx.state.playParty, false);
  assert.ok(app.els.playStage.className.indexOf('party') < 0, '파티 클래스 제거');
  assert.equal(app.els.partyBtn.attrs['aria-pressed'], 'false');
  assert.equal(app.els.playConfetti.innerHTML, '', '색종이 제거');
});

test('🔍 크게 보기: body.play-focus 로 무대만 남기고, 다시 누르면 원래대로', () => {
  const app = loadPlayApp();
  app.renderPlayStage();

  assert.equal(app.togglePlayFocus(true), true);
  const btn = app.els.playExpandBtn;
  assert.equal(app.ctx.state.playFocus, true);
  assert.match(app.ctx.document.body.className, /\bplay-focus\b/);
  assert.equal(btn.textContent, '✕ 원래대로');
  assert.equal(btn.attrs['aria-expanded'], 'true');

  assert.equal(app.togglePlayFocus(false), false);
  assert.equal(app.ctx.state.playFocus, false);
  assert.ok(app.ctx.document.body.className.indexOf('play-focus') < 0);
  assert.equal(btn.textContent, '🔍 크게 보기');

  /* 놀이터가 아닐 때는 켜지지 않는다 */
  app.ctx.state.mode = 'meeting';
  assert.equal(app.togglePlayFocus(true), false);
  assert.ok(app.ctx.document.body.className.indexOf('play-focus') < 0);
});

/* ───────────── 8. 자율 이동 ───────────── */

test('자율 이동: rAF 루프가 목표 자리로 조금씩 걸어가고 위치를 갱신한다', () => {
  const app = loadPlayApp();
  app.renderPlayStage();
  assert.equal(app.rafQueue.length, 1, 'rAF 예약');
  const step = app.rafQueue[0].fn;
  step();                       /* 첫 프레임 */
  assert.equal(app.rafQueue.length, 2, '다음 프레임을 이어서 예약');

  /* 1번 캐릭터만 목표를 5% 오른쪽으로 강제하고 한 프레임 이동 */
  const c = app.playCast()[0];
  c.moving = true;
  c.txX = c.x + 5;
  c.tyY = c.y;
  const before = c.x;
  app.playRoamTick();
  const after = app.playCast()[0].x;
  assert.ok(after > before, `걸어서 이동 (${before} → ${after})`);
  assert.ok(after - before < 1, '한 프레임에 순간이동하지 않는다');
  assert.equal(app.playCast()[0].el.style.left, after + '%');
  assert.equal(app.playCast()[0].el.style.bottom, c.y + 'px');

  /* 놀이터를 떠나면 tick 이 스스로 루프를 멈춘다 */
  app.ctx.state.mode = 'meeting';
  app.playRoamTick();
  assert.equal(app.roamRunning(), false);
});

/* ───────────── 9. 대화 연결 · 탭 배선 ───────────── */

test('chatAddTurn 이 놀이터 말풍선도 띄운다 (연결 확인)', () => {
  const html = readAppHtml();
  const src = sliceSrc(html, 'function chatAddTurn(i, text) {', 'async function chatGenerate(i, opts) {');
  const spoken = [];
  const ctx = vm.createContext({
    state: { chat: { turns: [], topic: '' }, mode: 'playground' },
    nowStamp: () => '2026-12-04 23:00',
    updateActions: () => {},
    stageSpeech: () => {},
    playSpeech: (i, text) => spoken.push([i, text]),
    console
  });
  vm.runInContext(src, ctx);
  ctx.chatAddTurn(1, 'ㅋㅋㅋ 대박');
  assert.deepEqual(Array.from(spoken, (x) => Array.from(x)), [[1, 'ㅋㅋㅋ 대박']], '놀이터에 발언을 넘긴다');
});

test('탭·버튼 배선: modePlay · 파티 · 자동 · 크게 보기 · visibilitychange', () => {
  const html = readAppHtml();
  assert.match(html, /\$\("modePlay"\)\.addEventListener\("click", function \(\) \{ setMode\("playground"\); \}\)/, '놀이터 탭');
  assert.match(html, /\$\("partyBtn"\)\.addEventListener\("click", function \(\) \{ setParty\(!state\.playParty\); \}\)/, '파티 버튼');
  assert.match(html, /\$\("playExpandBtn"\)\.addEventListener\("click", function \(\) \{ togglePlayFocus\(!state\.playFocus\); \}\)/, '크게 보기 버튼');
  assert.match(html, /document\.addEventListener\("visibilitychange", function \(\) \{[\s\S]*?stopRoam\(\)/, '탭이 가려지면 이동 정지');
  assert.match(html, /if \(state\.playFocus\) \{ togglePlayFocus\(false\); return; \}/, 'Esc 로 크게 보기 종료');
  assert.match(html, /function setMode\(m\) \{[\s\S]*?m === "playground"/, 'setMode 가 놀이터를 받는다');
  assert.match(html, /function chatAlive\(isRelay\) \{[\s\S]*?isTalkMode\(\)/, '자동 수다가 놀이터에서도 돈다');
});

/* ───────────── 10. 서비스 워커 ───────────── */

test('서비스 워커 캐시 이름이 v18 으로 올라간다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /CACHE_NAME\s*=\s*['"]ai-meeting-room-shell-v27['"]/, 'ai-meeting-room-shell-v27');
  assert.ok(sw.indexOf('ai-meeting-room-shell-v15') < 0, 'v15 캐시 이름은 남아 있지 않다');
  assert.match(sw, /v14: '🎪 AI 놀이터'의 AI 캐릭터에 팔꿈치·무릎 2단 관절/, 'sw 주석에 v14 변경 요약');
});
