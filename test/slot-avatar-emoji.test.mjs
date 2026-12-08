// test/slot-avatar-emoji.test.mjs
// 성격 프리셋 이모지 아바타 (sw v9) — 10종 모두 얼굴 이모지
// 1) PRESETS 10종에 label 이모지와 같은 emoji 필드가 있는지
// 2) slotAvatar(i) — 프리셋 1~10번은 그 성격의 이모지, 직접 입력은 슬롯 번호
// 3) 대화창 말풍선 · 입력중 표시 · 참여자 스트립 · 슬롯 카드에 실제로 그려지는지
// 4) 아바타 CSS(이모지 크기)와 서비스 워커 캐시 이름(v9)이 맞는지
// 실행: npm test  (또는 node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { readAppHtml, REPO_ROOT } from '../tools/extract-api.mjs';

/* index.html의 한 구간을 떼어 vm에서 돌린다 (앱 본문을 복사하지 않는다) */
function sliceSrc(html, startMarker, endMarker) {
  const a = html.indexOf(startMarker);
  if (a < 0) throw new Error('구간 시작을 찾지 못했습니다: ' + startMarker);
  const b = html.indexOf(endMarker, a + startMarker.length);
  if (b < 0) throw new Error('구간 끝을 찾지 못했습니다: ' + endMarker);
  return html.slice(a, b);
}

const EXPECTED = [
  { id: 'factbomb', emoji: '🤬', name: '은근한 팩트폭력기' },
  { id: 'contrarian', emoji: '😤', name: '무조건 반대 싸움닭' },
  { id: 'prophet', emoji: '😵‍💫', name: '뜬구름 사이비 예언자' },
  { id: 'timid', emoji: '🥺', name: '매사에 상처받는 소심이' },
  { id: 'flirt', emoji: '😏', name: '능글맞은 바람둥이' },
  { id: 'brainiac', emoji: '🤓', name: '지적 허영심 폭발 똑똑이' },
  { id: 'double', emoji: '😈', name: '이중인격자' },
  { id: 'rage', emoji: '😡', name: '분노조절장애 다혈질' },
  { id: 'romance', emoji: '🥰', name: '감성 로맨티스트' },
  { id: 'chill', emoji: '😎', name: '느긋한 동네 형/누나' }
];

/* ───────────── 가짜 DOM ───────────── */

function fakeEl(tag) {
  const el = {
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
  return el;
}

/* ───────────── 앱 구간 로더 ───────────── */

function loadAvatarApp(slots, opts = {}) {
  const html = readAppHtml();
  const presetsSrc = sliceSrc(html, 'var PRESETS = [', 'var LS_SLOTS');
  const accessorsSrc = sliceSrc(html, 'function presetOf(i) {', 'function presetTag(i) {');
  const msgSrc = sliceSrc(html, 'var typingEl = null;', 'function streamMessage(');
  const membersSrc = sliceSrc(html, 'function renderMembers() {', 'function highlightMember(');
  const paintSrc = sliceSrc(html, 'function paintPreset(i) {', 'function applyPreset(i, id) {');

  const chatEl = fakeEl('div');
  const membersEl = fakeEl('div');
  const els = {};
  const timers = [];
  const ctx = vm.createContext({
    /* 이 파일은 '🍿 AI 단톡방'의 성격 이모지를 검사한다.
       (같은 슬롯도 '💼 회의실'에서는 진중한 전문가 역할 아이콘으로 보인다 — meeting-roles.test.mjs) */
    state: { mode: opts.mode || 'chatroom', slots: slots },
    document: { createElement: fakeEl },
    esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    $: (id) => (els[id] = els[id] || fakeEl('div')),
    presetTag: () => '',
    presetShort: () => '',
    slotName: (i) => '나의 AI ' + (i + 1) + '번',
    PROVIDERS: { gemini: { id: 'gemini', badge: 'Gemini', cls: 'badge-gemini' } },
    chatEl: chatEl,
    membersEl: membersEl,
    scrollDown: () => {},
    highlightMember: () => {},
    /* v12 🎭 무대 — 이 테스트는 아바타만 본다 */
    isChatMode: () => (ctx.state.mode === 'chatroom'),
    isPlayMode: () => false,
    stageThinking: () => {},
    modeInfo: () => ({ real: false, actives: [0, 1, 2, 3, 4], keyed: [] }),
    hasKey: () => true,
    setInterval: (fn) => { timers.push(fn); return timers.length; },
    clearInterval: () => {},
    Date: Date,
    console: console
  });
  vm.runInContext(presetsSrc + '\n' + accessorsSrc + '\n' + msgSrc + '\n' + membersSrc + '\n' + paintSrc, ctx);

  return {
    chatEl,
    membersEl,
    els,
    timers,
    run: (expr) => vm.runInContext(expr, ctx),
    presets: vm.runInContext('PRESETS', ctx),
    presetById: vm.runInContext('presetById', ctx),
    slotAvatar: vm.runInContext('slotAvatar', ctx),
    slotAvatarClass: vm.runInContext('slotAvatarClass', ctx),
    agentRow: vm.runInContext('agentRow', ctx),
    setTyping: vm.runInContext('setTyping', ctx),
    renderMembers: vm.runInContext('renderMembers', ctx),
    paintPreset: vm.runInContext('paintPreset', ctx),
    slotCardHtml: typeof opts.slotCardHtml === 'function' ? opts.slotCardHtml : null
  };
}

function slotsOf(presetIds) {
  return presetIds.map((id) => ({ preset: id, trait: '', provider: 'gemini', on: true, name: '' }));
}

const FIVE = ['factbomb', 'contrarian', 'prophet', 'timid', 'flirt'];

/* ───────────── 1. PRESETS 의 emoji 필드 ───────────── */

test('성격 프리셋 10종: label 의 이모지와 같은 emoji 필드를 갖는다', () => {
  const app = loadAvatarApp(slotsOf(FIVE));
  const numbered = app.presets.filter((p) => p.id !== 'custom');
  assert.equal(numbered.length, 10, '1~10번 성격 10종');

  EXPECTED.forEach((want, k) => {
    const p = numbered[k];
    assert.equal(p.id, want.id, `${k + 1}번 프리셋 id`);
    assert.equal(p.emoji, want.emoji, `${k + 1}번(${want.name}) emoji`);
    /* label 첫 글자가 곧 아바타 이모지 — 둘이 어긋나면 화면에서 성격과 아바타가 따로 논다 */
    assert.ok(p.label.startsWith(want.emoji), `${k + 1}번 label 이 ${want.emoji} 로 시작해야 한다: ${p.label}`);
    assert.ok(p.label.indexOf(want.name) >= 0, `${k + 1}번 이름: ${p.label}`);
  });

  const custom = app.presetById('custom');
  assert.equal(custom.emoji, '', '직접 입력은 성격 이모지가 없다(슬롯 번호를 쓴다)');
});

/* ───────────── 2. slotAvatar(i) ───────────── */

test('slotAvatar: 프리셋 1~10번은 그 성격의 이모지, 직접 입력은 슬롯 번호', () => {
  /* 5칸 모두에 10종을 차례로 넣어 본다 (슬롯 위치와 무관하게 프리셋을 따라간다) */
  for (const want of EXPECTED) {
    for (let slot = 0; slot < 5; slot++) {
      const ids = FIVE.slice();
      ids[slot] = want.id;
      const app = loadAvatarApp(slotsOf(ids));
      assert.equal(app.slotAvatar(slot), want.emoji, `${want.id} → 슬롯 ${slot + 1}번 아바타`);
      assert.equal(app.slotAvatarClass(slot), ' emo', `${want.id} 는 이모지용 클래스를 붙인다`);
      /* 다른 칸은 각자의 프리셋을 그대로 따른다 */
      for (let other = 0; other < 5; other++) {
        if (other === slot) continue;
        const exp = EXPECTED.find((e) => e.id === ids[other]);
        assert.equal(app.slotAvatar(other), exp.emoji, `${ids[other]} → 슬롯 ${other + 1}번`);
      }
    }
  }

  /* 직접 입력 슬롯은 서로 구분되도록 1~5 숫자를 그대로 */
  const customApp = loadAvatarApp(slotsOf(['custom', 'custom', 'custom', 'custom', 'custom']));
  for (let i = 0; i < 5; i++) {
    assert.equal(customApp.slotAvatar(i), String(i + 1), `직접 입력 슬롯 ${i + 1}번은 숫자`);
    assert.equal(customApp.slotAvatarClass(i), '', '숫자는 이모지 클래스를 붙이지 않는다');
  }

  /* 섞인 구성: 이모지와 숫자가 한 화면에 같이 있어도 서로 구분된다 */
  const mixed = loadAvatarApp(slotsOf(['custom', 'chill', 'custom', 'double', 'rage']));
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((i) => mixed.slotAvatar(i)),
    ['1', '😎', '3', '😈', '😡']
  );
});

/* ───────────── 3. 실제 렌더링 ───────────── */

test('대화창 말풍선 아바타: 숫자 대신 성격 이모지가 그려진다', () => {
  const app = loadAvatarApp(slotsOf(FIVE));
  const row = app.agentRow(0);
  assert.match(
    row.wrap.innerHTML,
    /<div class="avatar s1 emo" aria-hidden="true">🤬<\/div>/,
    '1번(팩트폭력기) 말풍선 아바타가 🤬'
  );

  const row3 = app.agentRow(2);
  assert.match(row3.wrap.innerHTML, /<div class="avatar s3 emo" aria-hidden="true">😵‍💫<\/div>/);
  assert.ok(row3.wrap.innerHTML.indexOf('>3<') < 0, '아바타 안에 숫자 3 이 남으면 안 된다');
});

test('입력중 표시(typing) 아바타도 성격 이모지', () => {
  const app = loadAvatarApp(slotsOf(['factbomb', 'contrarian', 'prophet', 'timid', 'flirt']));
  app.setTyping(2, true);
  const row = app.chatEl.children[app.chatEl.children.length - 1];
  assert.equal(row.className, 'typing-row');
  assert.match(row.innerHTML, /<div class="avatar s3 emo" aria-hidden="true">😵‍💫<\/div>/);
  assert.match(row.innerHTML, /typing-bubble/);
  app.setTyping(2, false);
  assert.equal(app.chatEl.children.length, 0, '입력중 표시는 응답이 오면 사라진다');
});

test('참여자 스트립 pill 아바타도 성격 이모지', () => {
  const app = loadAvatarApp(slotsOf(FIVE));
  app.renderMembers();
  const got = app.membersEl.children.map((c) => c.innerHTML);
  assert.equal(got.length, 5, '켜진 슬롯 5칸');
  assert.match(got[0], /<span class="m-av s1 emo">🤬<\/span>/);
  assert.match(got[1], /<span class="m-av s2 emo">😤<\/span>/);
  assert.match(got[4], /<span class="m-av s5 emo">😏<\/span>/);
});

test('직접 입력 슬롯은 아바타에 슬롯 번호를 그대로 (이모지 클래스 없이)', () => {
  const app = loadAvatarApp(slotsOf(['custom', 'custom', 'custom', 'custom', 'custom']));
  const row = app.agentRow(2);
  assert.match(row.wrap.innerHTML, /<div class="avatar s3" aria-hidden="true">3<\/div>/);
  assert.ok(row.wrap.innerHTML.indexOf(' emo') < 0);

  app.renderMembers();
  assert.match(app.membersEl.children[3].innerHTML, /<span class="m-av s4">4<\/span>/);
});

test('슬롯 카드 머리 아바타: 메뉴에서 성격을 바꾸면 그 자리에서 이모지로 바뀐다', () => {
  const app = loadAvatarApp(slotsOf(FIVE));
  /* 카드 머리 span 은 slotAvatar{n} 으로 찾아 바로 고친다.
     (메뉴 카드는 모드와 상관없이 이 칸에서 고른 성격을 그대로 보여 준다) */
  const html = readAppHtml();
  assert.match(html, /<span class="sc-av s' \+ \(i \+ 1\) \+ presetAvatarClassOf\(i\) \+ '" id="slotAvatar' \+ \(i \+ 1\) \+ '">' \+ presetAvatarOf\(i\)/,
    '슬롯 카드 아바타에 id 가 있어야 성격을 바꿀 때 갱신할 수 있다');

  app.paintPreset(0);
  assert.equal(app.els.slotAvatar1.textContent, '🤬');
  assert.equal(app.els.slotAvatar1.className, 'sc-av s1 emo');

  /* 사용자가 직접 입력으로 바꾸면 그 카드만 숫자로 돌아간다 */
  app.run('state.slots[0].preset = "custom"');
  app.paintPreset(0);
  assert.equal(app.els.slotAvatar1.textContent, '1');
  assert.equal(app.els.slotAvatar1.className, 'sc-av s1');
});

test('성격을 고르면 환영 화면 목록의 아바타도 새 성격으로 다시 그린다', () => {
  const html = readAppHtml();
  /* applyPreset 은 저장·토스트·다시 그리기까지 묶은 함수라, 그 주변만 가짜로 세우고 호출 여부를 본다 */
  const calls = [];
  const ctx = vm.createContext({
    state: { slots: [{ preset: 'factbomb', trait: '', provider: 'gemini', on: true }] },
    chatEl: { querySelector: (sel) => (sel === '.welcome' ? { className: 'welcome' } : null) },
    $: () => null,
    esc: (s) => String(s),
    paintSlot: () => calls.push('paintSlot'),
    paintPreset: () => calls.push('paintPreset'),
    updateMode: () => calls.push('updateMode'),
    saveState: () => calls.push('saveState'),
    toast: () => calls.push('toast'),
    renderModeView: () => calls.push('renderModeView')
  });
  vm.runInContext(
    sliceSrc(html, 'var PRESETS = [', 'var LS_SLOTS') + '\n' +
    sliceSrc(html, 'function applyPreset(i, id) {', 'function paintSlot(i) {'),
    ctx
  );
  vm.runInContext('applyPreset(0, "chill")', ctx);
  assert.equal(vm.runInContext('state.slots[0].preset', ctx), 'chill');
  assert.ok(calls.indexOf('renderModeView') >= 0, '환영 화면이 떠 있으면 목록을 다시 그려야 한다');

  /* 대화가 시작된 뒤(환영 화면이 없을 때)에는 지난 대화를 다시 그리지 않는다 */
  const calls2 = [];
  const ctx2 = vm.createContext({
    state: { slots: [{ preset: 'factbomb', trait: '', provider: 'gemini', on: true }] },
    chatEl: { querySelector: () => null },
    $: () => null,
    esc: (s) => String(s),
    paintSlot: () => {}, paintPreset: () => {}, updateMode: () => {}, saveState: () => {}, toast: () => {},
    renderModeView: () => calls2.push('renderModeView')
  });
  vm.runInContext(
    sliceSrc(html, 'var PRESETS = [', 'var LS_SLOTS') + '\n' +
    sliceSrc(html, 'function applyPreset(i, id) {', 'function paintSlot(i) {'),
    ctx2
  );
  vm.runInContext('applyPreset(0, "rage")', ctx2);
  assert.equal(calls2.length, 0, '이미 대화 중이면 화면을 다시 그리지 않는다');
});

/* ───────────── 4. CSS · 서비스 워커 ───────────── */

test('아바타 이모지 CSS: 잘리지 않게 숫자보다 살짝 작게, 칸마다 크기를 맞춘다', () => {
  const html = readAppHtml();
  /* 34px 아바타 → 17px, 단톡방 30px → 15px */
  assert.match(html, /\.avatar\.emo\{font-size:17px/);
  assert.match(html, /\.chat\.chatroom \.avatar\.emo\{font-size:15px/);
  assert.match(html, /\.m-av\.emo\{font-size:12px/);
  assert.match(html, /\.sc-av\.emo\{font-size:14px/);
  /* 세로 가운데 정렬은 기존 flex 가 하고, 이모지는 줄높이를 눌러 위아래로 삐져나오지 않게 한다 */
  const emoRule = html.match(/\.avatar\.emo\{([^}]*)\}/)[1];
  assert.match(emoRule, /line-height:1/);
  assert.match(emoRule, /font-weight:400/);
  assert.equal(html.match(/\.avatar\.emo\{font-size:17px;font-weight:400;line-height:1;letter-spacing:0;\}/g).length, 1);
});

test('서비스 워커: 캐시 이름 v12 + skipWaiting/clients.claim 으로 바로 갱신', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v34';/);
  assert.match(sw, /\.then\(\(\) => self\.skipWaiting\(\)\)/);
  assert.match(sw, /\.then\(\(\) => self\.clients\.claim\(\)\)/);
  assert.match(sw, /\/\* AI 다중 회의실/);
});
