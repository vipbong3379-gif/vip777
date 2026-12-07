// test/chat-stage.test.mjs
// 🎭 AI 단톡방 라이브 무대 (sw v12 → v13)
// 1) #chatStage 마크업과 CSS(모바일 높이 · 접기/펼치기 · 회의실에서는 숨김)
// 2) stageViews() — 켜진 AI만 반원으로 배치, 얼굴 이모지는 슬롯의 성격 프리셋을 따른다
// 3) renderStage() — 단톡방에서만 캐릭터를 그리고, 회의실에서는 숨긴다
// 4) 생각 중(setTyping) → is-thinking / '...' , 발언(chatAddTurn) → is-speaking + 말풍선
// 5) 최근 두 명의 말풍선만 남고, 긴 말은 무대에서 줄여 보여 준다
// 6) 서비스 워커 캐시 이름 v12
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
    children: [],
    attrs: {},
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
    removeChild(child) {
      const k = this.children.indexOf(child);
      if (k >= 0) this.children.splice(k, 1);
      return child;
    },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
    querySelector() { return fakeEl('div'); },
    querySelectorAll() { return []; },
    parentNode: null
  };
}

const EXPECTED = [
  { id: 'factbomb', emoji: '🤬' },
  { id: 'contrarian', emoji: '😤' },
  { id: 'prophet', emoji: '😵‍💫' },
  { id: 'timid', emoji: '🥺' },
  { id: 'flirt', emoji: '😏' },
  { id: 'brainiac', emoji: '🤓' },
  { id: 'double', emoji: '😈' },
  { id: 'rage', emoji: '😡' },
  { id: 'romance', emoji: '🥰' },
  { id: 'chill', emoji: '😎' }
];

function slotsOf(presetIds, on) {
  return presetIds.map((id, k) => ({
    preset: id, trait: '', provider: 'gemini', on: on ? !!on[k] : true, name: ''
  }));
}

/* ───────────── 무대 앱 로더 ───────────── */

function loadStageApp(presetIds, opts = {}) {
  const html = readAppHtml();
  const presetsSrc = sliceSrc(html, 'var PRESETS = [', 'var LS_SLOTS');
  const accessorsSrc = sliceSrc(html, 'function presetOf(i) {', 'function presetTag(i) {');
  const textSrc = sliceSrc(html, 'function plainText(s) {', 'function chatPrevTurn() {');
  const stageSrc = sliceSrc(
    html,
    '/* ═══════════════════ 🎭 단톡방 라이브 무대 (v12)',
    '/* ═══════════════════ 모드 전환 (v4)'
  );

  const slots = slotsOf(presetIds, opts.on);
  const els = {};
  const timers = [];
  const spoken = [];

  const ctx = vm.createContext({
    state: {
      mode: opts.mode || 'chatroom',
      slots: slots,
      stageCollapsed: false,
      chat: { turns: opts.turns || [], startedAt: '', topic: '' }
    },
    document: { createElement: fakeEl },
    esc: (s) => String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    $: (id) => (els[id] = els[id] || fakeEl('div')),
    presetShort: () => '성격',
    slotName: (i) => '나의 AI ' + (i + 1) + '번',
    modeInfo: () => ({
      actives: (opts.actives || [0, 1, 2, 3, 4]).filter((i) => slots[i] && slots[i].on),
      keyed: [],
      real: false
    }),
    isChatMode: () => (ctx.state.mode === 'chatroom'),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    toast: () => {},
    console: console
  });
  vm.runInContext(presetsSrc + '\n' + accessorsSrc + '\n' + textSrc + '\n' + stageSrc, ctx);

  return {
    ctx,
    els,
    timers,
    spoken,
    run: (expr) => vm.runInContext(expr, ctx),
    slots,
    stageViews: vm.runInContext('stageViews', ctx),
    renderStage: vm.runInContext('renderStage', ctx),
    stageSpeech: vm.runInContext('stageSpeech', ctx),
    stageThinking: vm.runInContext('stageThinking', ctx),
    stageSpeechLine: vm.runInContext('stageSpeechLine', ctx),
    stageRefs: () => vm.runInContext('stageRefs', ctx),
    stageRecent: () => vm.runInContext('stageRecent', ctx),
    stageLines: () => vm.runInContext('stageLines', ctx),
    stageThinkSlot: () => vm.runInContext('stageThinkSlot', ctx)
  };
}

const FIVE = ['factbomb', 'contrarian', 'prophet', 'timid', 'flirt'];

/* ───────────── 1. 마크업 · CSS ───────────── */

test('마크업: #chatStage 무대가 대화창 바로 위에 있고 기본은 숨김', () => {
  const html = readAppHtml();
  assert.match(html, /<section class="chat-stage" id="chatStage"[^>]*hidden>/, '#chatStage 섹션');
  assert.match(html, /id="stageCritters"/, '캐릭터 자리');
  assert.match(html, /id="stageToggle"[^>]*aria-expanded="true"/, '접기/펼치기 버튼');
  assert.match(html, /id="stageFloor"|class="stage-floor"/, '무대 바닥');
  const stageAt = html.indexOf('id="chatStage"');
  const chatAt = html.indexOf('<main class="chat" id="chat"');
  assert.ok(stageAt > 0 && chatAt > stageAt, '무대가 대화창(main.chat) 바로 위에 온다');
});

test('CSS: 모바일에서 무대는 165~190px, 접으면 inner가 사라지고 회의실에서는 hidden', () => {
  const html = readAppHtml();
  const css = sliceSrc(html, '.chat-stage{', '.stage-toggle{');
  assert.match(css, /\.chat-stage\[hidden\]\{display:none;\}/, 'hidden 이면 display:none');

  const head = sliceSrc(html, '.stage-head{', '.stage-tag{');
  const inner = sliceSrc(html, '.stage-inner{', '.stage-crit{');
  const headH = Number((head.match(/height:\s*(\d+)px/) || [])[1]);
  const innerH = Number((inner.match(/height:\s*(\d+)px/) || [])[1]);
  assert.ok(headH > 0 && innerH > 0, '머리·무대 높이가 px로 정해져 있다');
  const total = headH + innerH + 2; /* 위아래 테두리 */
  assert.ok(total >= 165 && total <= 190, `모바일에서 무대 전체 높이 ${total}px (165~190px)`);

  assert.match(html, /\.chat-stage\.collapsed \.stage-inner\{display:none;\}/, '접으면 inner 숨김');
  assert.match(html, /@keyframes stBob/, '살랑살랑 흔들림');
  assert.match(html, /@keyframes stPop/, '말할 때 콩콩 뛰기');
  assert.match(html, /\.stage-crit\.is-thinking \.st-think\{/, '생각 중 ... 말풍선');
  assert.match(html, /\.stage-crit\.is-speaking \.st-pop\{/, '말하는 중 점프');
});

/* ───────────── 2. stageViews ───────────── */

test('stageViews: 켜진 AI만 반원으로 — 얼굴 이모지·이름·가운데가 가장 높다', () => {
  const app = loadStageApp(FIVE);
  const views = app.stageViews();

  assert.equal(views.length, 5, '켜진 5명이 모두 무대에 오른다');
  assert.deepEqual(Array.from(views, (v) => v.name), ['AI 1', 'AI 2', 'AI 3', 'AI 4', 'AI 5']);
  assert.deepEqual(Array.from(views, (v) => v.face), ['🤬', '😤', '😵‍💫', '🥺', '😏'], '슬롯의 성격 얼굴 이모지');

  /* 왼쪽 → 오른쪽으로 퍼지고, 가운데가 가장 높다(반원) */
  for (let k = 1; k < views.length; k++) {
    assert.ok(views[k].left > views[k - 1].left, `${k + 1}번째가 더 오른쪽`);
  }
  assert.equal(Math.max(...views.map((v) => v.lift)), views[2].lift, '가운데(3번째)가 가장 높다');
  assert.ok(views[0].lift < views[2].lift && views[4].lift < views[2].lift);

  /* 가장자리 말풍선은 안쪽으로 정렬해 화면 밖으로 나가지 않게 한다 */
  assert.deepEqual(Array.from(views, (v) => v.align), ['l', 'c', 'c', 'c', 'r']);
  for (const v of views) {
    assert.ok(v.left >= 5 && v.left <= 95, `자리 ${v.left}% 가 무대 안`);
    assert.ok(v.bottom >= 10, '이름표가 무대 아래로 잘리지 않는다');
  }
});

test('stageViews: 켜진 AI만 오르고, 직접 입력 슬롯은 숫자 얼굴', () => {
  const app = loadStageApp(['custom', 'chill', 'custom', 'double', 'rage'], { on: [1, 0, 1, 0, 1], actives: [0, 1, 2, 3, 4] });
  const views = app.stageViews();
  assert.deepEqual(Array.from(views, (v) => v.name), ['AI 1', 'AI 3', 'AI 5'], '켜진 슬롯만');
  assert.deepEqual(Array.from(views, (v) => v.face), ['1', '3', '😡']);

  const one = loadStageApp(['chill', 'custom', 'custom', 'custom', 'custom'], { on: [1, 0, 0, 0, 0], actives: [0, 1, 2, 3, 4] });
  const solo = one.stageViews();
  assert.equal(solo.length, 1);
  assert.equal(solo[0].left, 50, '한 명이면 무대 가운데');
  assert.equal(solo[0].align, 'c');
});

/* ───────────── 3. renderStage ───────────── */

test('renderStage: 단톡방에서는 켜진 AI 캐릭터를 얼굴 이모지와 함께 그린다', () => {
  const app = loadStageApp(FIVE);
  app.renderStage();

  const stage = app.els.chatStage;
  const host = app.els.stageCritters;
  assert.equal(stage.hidden, false, '단톡방에서는 무대가 보인다');
  assert.equal(host.children.length, 5, '캐릭터 5명');

  host.children.forEach((el, k) => {
    assert.match(el.className, new RegExp(`\\bstage-crit\\b`), '캐릭터 클래스');
    assert.match(el.className, new RegExp(`\\bs${k + 1}\\b`), `슬롯 색 s${k + 1}`);
    assert.match(el.className, new RegExp(`\\bbub-${['l', 'c', 'c', 'c', 'r'][k]}\\b`), '말풍선 정렬');
    assert.equal(el.attrs['data-name'], `AI ${k + 1}`, '이름표 AI n');

    /* <div.st-pop> 안: [0] 말풍선 [1] 생각풍선 [2] 몸통 [3] 그림자 [4] 이름표 */
    const pop = el.children[0];
    const bob = pop.children[2];
    assert.match(bob.innerHTML, new RegExp(EXPECTED[k].emoji), `슬롯 ${k + 1} 얼굴 ${EXPECTED[k].emoji}`);
    assert.match(bob.innerHTML, /class="st-body"/, '동그란 몸통');
    assert.match(bob.innerHTML, /class="st-arm l"/, '왼팔');
    assert.match(bob.innerHTML, /class="st-arm r"/, '오른팔');
    assert.equal(pop.children[0].className, 'st-bubble', '말풍선(처음엔 비어 있음)');
    assert.equal(pop.children[1].className, 'st-think', '생각 풍선');
    assert.equal(pop.children[4].textContent, `AI ${k + 1}`, '이름표 글자');
    assert.match(el.attrs.style, /left:[\d.]+%;bottom:\d+px/, '무대 위 자리');
  });
});

test('renderStage: 💼 회의실에서는 무대를 숨기고 캐릭터도 그리지 않는다', () => {
  const app = loadStageApp(FIVE, { mode: 'meeting' });
  app.renderStage();
  assert.equal(app.els.chatStage.hidden, true, '회의실에서는 숨김');
  assert.equal(app.els.stageCritters.children.length, 0, '캐릭터 없음');

  /* 다시 단톡방으로 돌아오면 그려진다 */
  app.ctx.state.mode = 'chatroom';
  app.renderStage();
  assert.equal(app.els.chatStage.hidden, false);
  assert.equal(app.els.stageCritters.children.length, 5);
});

test('renderStage: 접기 상태면 무대 inner를 숨기고 버튼 문구가 바뀐다', () => {
  const app = loadStageApp(FIVE);
  app.ctx.state.stageCollapsed = true;
  app.renderStage();
  assert.match(app.els.chatStage.className, /collapsed/);
  assert.equal(app.els.stageInner.hidden, true);
  assert.equal(app.els.stageToggle.textContent, '무대 펼치기');
  assert.equal(app.els.stageToggle.attrs['aria-expanded'], 'false');
});

/* ───────────── 4. 생각 중 / 말하는 중 ───────────── */

test('stageThinking: 응답 기다리는 AI에 is-thinking(...)을 붙이고 나머지는 뗀다', () => {
  const app = loadStageApp(FIVE);
  app.renderStage();

  app.stageThinking(2);
  const refs = app.stageRefs();
  assert.match(refs[2].el.className, /\bis-thinking\b/, '3번 AI가 생각 중');
  assert.equal(app.stageThinkSlot(), 2);
  assert.ok(refs[0].el.className.indexOf('is-thinking') < 0, '다른 AI는 아님');

  app.stageThinking(-1);
  assert.ok(app.stageRefs()[2].el.className.indexOf('is-thinking') < 0, '대기 표시가 꺼지면 지운다');
  assert.equal(app.stageThinkSlot(), -1);
});

test('setTyping(단톡방)이 무대의 생각 표시를 움직인다 (연결 확인)', () => {
  const html = readAppHtml();
  const msgSrc = sliceSrc(html, 'var typingEl = null;', 'function streamMessage(');
  const calls = [];
  const chatEl = fakeEl('div');
  const els = {};
  const ctx = vm.createContext({
    state: { mode: 'chatroom', slots: slotsOf(FIVE) },
    document: { createElement: fakeEl },
    esc: (s) => String(s),
    $: (id) => (els[id] = els[id] || fakeEl('div')),
    presetTag: () => '',
    presetShort: () => '',
    slotName: (i) => '나의 AI ' + (i + 1) + '번',
    slotAvatar: () => '🤬',
    slotAvatarClass: () => ' emo',
    PROVIDERS: { gemini: { id: 'gemini', badge: 'Gemini', cls: 'badge-gemini' } },
    chatEl: chatEl,
    scrollDown: () => {},
    highlightMember: () => {},
    stageThinking: (slot) => calls.push(slot),
    isChatMode: () => ctx.state.mode === 'chatroom',
    isPlayMode: () => false,
    playThinking: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    Date: Date,
    console: console
  });
  vm.runInContext(msgSrc, ctx);
  const setTyping = vm.runInContext('setTyping', ctx);

  setTyping(1, true);
  setTyping(0, false);
  assert.deepEqual(Array.from(calls), [1, -1], '대기 시작 → 1, 끝 → -1');

  ctx.state.mode = 'meeting';
  calls.length = 0;
  setTyping(1, true);
  assert.deepEqual(Array.from(calls), [], '회의실에서는 무대를 건드리지 않는다');
});

test('stageSpeech: 콩콩 뛰며(is-speaking) 최신 말풍선을 띄우고, 그 이 1.7초 뒤 사라진다', () => {
  const app = loadStageApp(FIVE);
  app.renderStage();

  app.stageSpeech(1, '야 그건 좀 아니지 않냐 ㅋㅋㅋ');
  let refs = app.stageRefs();
  assert.match(refs[1].el.className, /\bis-speaking\b/, '말한 AI는 콩콩 뛴다');
  assert.match(refs[1].bubble.className, /\bon\b/, '말풍선이 보인다');
  assert.match(refs[1].bubble.className, /\blatest\b/, '최신 말풍선');
  assert.equal(refs[1].tx.textContent, '야 그건 좀 아니지 않냐 ㅋㅋㅋ');
  assert.equal(app.stageRecent().length, 1);

  /* 점프 애니메이션은 1.7초 뒤 클래스를 떼서 다시 말할 때 처음부터 돌게 한다 */
  assert.ok(app.timers.some((t) => t.ms === 1700), '1.7초 타이머');
  app.timers[app.timers.length - 1].fn();
  assert.ok(app.stageRefs()[1].el.className.indexOf('is-speaking') < 0, '점프 클래스 정리');
});

test('말풍선은 최근 두 명만 — 이전 발언은 prev(흐리게), 셋째부터는 사라진다', () => {
  const app = loadStageApp(FIVE);
  app.renderStage();

  app.stageSpeech(0, '어쩌구 저쩌구');
  app.stageSpeech(2, '뭐라는 거야');
  let refs = app.stageRefs();
  assert.match(refs[2].bubble.className, /\blatest\b/);
  assert.match(refs[0].bubble.className, /\bprev\b/, '바로 앞 발언은 흐리게 남는다');
  assert.ok(refs[4].bubble.className.indexOf('on') < 0, '말 안 한 AI는 말풍선이 없다');

  app.stageSpeech(4, '시끄러');
  refs = app.stageRefs();
  assert.match(refs[4].bubble.className, /\blatest\b/);
  assert.match(refs[2].bubble.className, /\bprev\b/);
  assert.ok(refs[0].bubble.className.indexOf('on') < 0, '세 번째부터는 무대에서 내려간다');
  assert.deepEqual(Array.from(app.stageRecent()), [2, 4], '최근 두 명만 기억');
});

test('무대 말풍선은 60자까지만 — 긴 말은 줄이고 전문은 대화창에 남긴다', () => {
  const app = loadStageApp(FIVE);
  app.renderStage();
  const long = '이건 정말 길고 긴 이야기인데 말이지 우리가 어제 이야기했던 그 계획 말고 다른 계획을 세워야 할 것 같아서 계속 생각 중이었어 정말로';
  app.stageSpeech(3, long);

  const line = app.stageRefs()[3].tx.textContent;
  assert.ok(line.length <= 61, `말풍선 ${line.length}자 (…포함 61자 이내)`);
  assert.ok(line.endsWith('…'), '잘린 말은 …로 끝난다');
  assert.equal(app.stageSpeechLine(long), line);

  /* 대화창(채팅 기록)은 원문을 그대로 쓴다 */
  const html = readAppHtml();
  assert.match(html, /stageSpeech\(i, text\);/, 'chatAddTurn 이 원문 말풍선을 띄운다');
});

test('chatAddTurn(단톡방)이 무대 말풍선을 띄운다 (연결 확인)', () => {
  const html = readAppHtml();
  const src = sliceSrc(html, 'function chatAddTurn(i, text) {', 'async function chatGenerate(i, opts) {');
  const spoken = [];
  const ctx = vm.createContext({
    state: { chat: { turns: [], topic: '' }, mode: 'chatroom' },
    nowStamp: () => '2026-12-04 22:10',
    updateActions: () => {},
    stageSpeech: (i, text) => spoken.push([i, text]),
    isPlayMode: () => false,
    playSpeech: () => {},
    console: console
  });
  vm.runInContext(src, ctx);
  ctx.chatAddTurn(2, '뭐야 뭐야');
  assert.deepEqual(Array.from(spoken, (x) => Array.from(x)), [[2, '뭐야 뭐야']], '무대에 3번 AI 발언을 넘긴다');
  assert.equal(ctx.state.chat.turns.length, 1, '대화 기록에도 남는다');
});

test('renderStage 는 저장된 최근 두 발언을 무대에 되살린다 (모드 전환·새로고침)', () => {
  const turns = [
    { slot: -1, text: '야 뭐해' },
    { slot: 0, text: '어쩌구 저쩌구' },
    { slot: 3, text: '뭐라는 거야' }
  ];
  const app = loadStageApp(FIVE, { turns });
  app.renderStage();
  const refs = app.stageRefs();
  assert.match(refs[3].bubble.className, /\blatest\b/, '마지막 발언이 최신');
  assert.match(refs[0].bubble.className, /\bprev\b/, '그 앞 발언이 prev');
  assert.equal(refs[3].tx.textContent, '뭐라는 거야');
});

/* ───────────── 5. 서비스 워커 ───────────── */

test('서비스 워커 캐시 이름이 v18 으로 올라간다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /CACHE_NAME\s*=\s*['"]ai-meeting-room-shell-v25['"]/, 'ai-meeting-room-shell-v25');
  assert.ok(sw.indexOf('ai-meeting-room-shell-v14') < 0, 'v14 캐시 이름은 남아 있지 않다');
});
