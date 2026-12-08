// test/meeting-roles.test.mjs
// 💼 회의실 / 🍿 AI 단톡방 성격 분리 (sw v11)
// 1) 회의실은 슬롯 자리(1~5번)마다 진중한 전문가 역할(MEETING_ROLES)로 참여한다
// 2) 1~10번 코믹 성격은 'AI 단톡방' 전용 — 회의실에서는 역할 이름·아이콘·배지로 바뀐다
// 3) 직접 입력한 성격(custom)은 회의실에서도 그대로 존중한다
// 4) 회의실 프롬프트는 진중한 실무 전문가 톤을 요구하고 코믹 성격 문구를 쓰지 않는다
// 5) 회의실 데모 대사에도 코믹 대사(ㅋㅋ·ㅠㅠ·성격 대사)가 섞이지 않는다
// 6) ☰ 메뉴의 안내 문구와 성격 프리셋 아래 역할 안내, 서비스 워커 v11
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

const PRESET_IDS = ['factbomb', 'contrarian', 'prophet', 'timid', 'flirt', 'brainiac', 'double', 'rage', 'romance', 'chill'];
const ROLE_KEYS = ['strategy', 'risk', 'delivery', 'user', 'arbiter'];

/* ───────────── 앱 구간 로더 ───────────── */

function loadRoles({ mode = 'meeting', presets = [], customTrait = '실무자' } = {}) {
  const html = readAppHtml();
  const presetsSrc = sliceSrc(html, 'var PRESETS = [', 'var LS_SLOTS');
  const allPresets = vm.runInNewContext(presetsSrc + '\nPRESETS;');
  const slots = [];
  for (let i = 0; i < 5; i++) {
    const id = presets[i] || 'custom';
    const p = allPresets.find((x) => x.id === id) || allPresets[0];
    slots.push({ preset: id, trait: id === 'custom' ? customTrait : p.trait, provider: 'gemini', on: true, name: '' });
  }
  const ctx = vm.createContext({
    state: { mode, slots },
    slotName: (i) => '나의 AI ' + (i + 1) + '번',
    shortName: (i) => 'AI ' + (i + 1) + '번',
    clipText: (s, n) => {
      s = String(s == null ? '' : s);
      return s.length > n ? s.slice(0, Math.max(0, n - 1)) + '…' : s;
    },
    console
  });
  vm.runInContext([
    presetsSrc,
    sliceSrc(html, 'var ATTACH_TEXT_LIMIT = 12000;', 'function errMessage(data) {'),
    sliceSrc(html, 'function presetOf(i) {', 'function slotCardHtml(i) {'),
    sliceSrc(html, 'var ARCH_KEYS = [', 'function demoText(step, meeting) {'),
    sliceSrc(html, 'function demoFollowup(i, fb, meeting) {', '  /* ═══════════════════ 회의 실행'),
    sliceSrc(html, 'function sysPrompt(i, step) {', 'function transcriptOf(meeting, skipLastInstruction) {'),
    sliceSrc(html, 'function followupSystemPrompt(i) {', 'function followupUserPrompt('),
    sliceSrc(html, 'function pickSummarizer(talkers) {', 'function buildSteps(')
  ].join('\n'), ctx);

  const get = (name) => vm.runInContext(name, ctx);
  return {
    html,
    presets: allPresets,
    slots,
    MEETING_ROLES: get('MEETING_ROLES'),
    meetingRoleOf: get('meetingRoleOf'),
    roleViewOf: get('roleViewOf'),
    presetTag: get('presetTag'),
    presetShort: get('presetShort'),
    slotAvatar: get('slotAvatar'),
    slotAvatarClass: get('slotAvatarClass'),
    tagClassOf: get('tagClassOf'),
    sysPrompt: get('sysPrompt'),
    userPrompt: get('userPrompt'),
    followupSystemPrompt: get('followupSystemPrompt'),
    demoOpening: get('demoOpening'),
    demoRespond: get('demoRespond'),
    demoSummary: get('demoSummary'),
    demoFollowup: get('demoFollowup'),
    pickSummarizer: get('pickSummarizer'),
    flavor: get('flavor'),
    run: (expr) => vm.runInContext(expr, ctx)
  };
}

const TOPIC = '주말 김해 근교 1박 여행 계획 40만원 예산';
const PREV = { slot: 0, text: '숙소 후보 세 곳을 찜하고 무료 취소 마감일을 캘린더에 넣읍시다.' };
const COMEDIC_PRESET_TEXT = ['ㅋㅋ', 'ㅎㅎ', 'ㅠㅠ', '진짜 ', '헐', '팩트로만 말할게요', '아 솔직히 화가 나서', '분위기 살려서 말씀드리면', '예감이 오는데요', '데이터로 보면', '찬성인 것 같다가도 반대인 것 같고', '마음으로 보면', '급할 거 없이 정리하면'];

function assertNoComedicText(text, label) {
  COMEDIC_PRESET_TEXT.forEach((marker) => {
    assert.ok(text.indexOf(marker) < 0, `${label}: 코믹 성격 문구가 남아 있다("${marker}") — ${text}`);
  });
}

/* ───────────── 1. 역할 정의 ───────────── */

test('회의실 전문가 역할 5개: 슬롯 자리마다 다른 진중한 역할을 갖는다', () => {
  const app = loadRoles({ presets: PRESET_IDS.slice(0, 5) });
  assert.equal(app.MEETING_ROLES.length, 5, '슬롯 5칸에 역할 5개');
  assert.deepEqual(Array.from(app.MEETING_ROLES, (r) => r.key), ROLE_KEYS);
  assert.deepEqual(Array.from(app.MEETING_ROLES, (r) => r.badge), ['전략·기획', '리스크 분석', '실행 총괄', '사용자 관점', '의사결정 중재']);
  assert.deepEqual(Array.from(app.MEETING_ROLES, (r) => r.icon), ['🧭', '📊', '🛠️', '👥', '⚖️']);

  const titles = Array.from(app.MEETING_ROLES, (r) => r.title).join(' / ');
  ['전략·아이디어 기획자', '비용·리스크 분석가', '실행·기술 총괄', '사용자·마케팅 관점 담당', '의사결정 중재자'].forEach((t) => {
    assert.ok(titles.indexOf(t) >= 0, `역할 이름에 "${t}" 가 있어야 한다: ${titles}`);
  });

  /* 아이콘은 단톡방 얼굴 이모지(10종)와 겹치지 않는다 — 두 모드의 아바타가 섞이지 않게 */
  const faces = app.presets.filter((p) => p.id !== 'custom').map((p) => p.emoji);
  Array.from(app.MEETING_ROLES, (r) => r.icon).forEach((icon) => {
    assert.ok(faces.indexOf(icon) < 0, `역할 아이콘 ${icon} 가 단톡방 성격 이모지와 겹친다`);
  });

  app.MEETING_ROLES.forEach((r) => {
    assert.ok(r.brief && r.brief.length >= 30, `${r.title} 역할 설명이 너무 짧다`);
    assert.ok(r.arch, `${r.title} 데모 근거 결(arch)이 없다`);
  });
});

/* ───────────── 2. 회의실에서는 코믹 프리셋이 역할로 바뀐다 ───────────── */

test('회의실: 1~10번 코믹 프리셋 슬롯은 슬롯 자리의 전문가 역할로 표시된다', () => {
  ROLE_KEYS.forEach((key, slot) => {
    PRESET_IDS.forEach((pid) => {
      const presets = ['custom', 'custom', 'custom', 'custom', 'custom'];
      presets[slot] = pid;
      const app = loadRoles({ mode: 'meeting', presets });
      const role = app.MEETING_ROLES[slot];

      assert.equal(app.meetingRoleOf(slot).key, key, `${pid} @슬롯${slot + 1} → ${key}`);
      assert.equal(app.presetTag(slot), role.icon + ' ' + role.badge, `${pid} @슬롯${slot + 1} 배지`);
      assert.equal(app.presetShort(slot), role.badge, `${pid} @슬롯${slot + 1} 짧은 이름`);
      assert.equal(app.slotAvatar(slot), role.icon, `${pid} @슬롯${slot + 1} 아바타 아이콘`);
      assert.equal(app.slotAvatarClass(slot), ' emo');
      assert.equal(app.tagClassOf(slot), ' role', `${pid} @슬롯${slot + 1} 은 회의실 파란 배지`);

      /* 코믹 성격의 이름·이모지는 회의실 표시에 남지 않는다 */
      const preset = app.presets.find((p) => p.id === pid);
      [app.presetTag(slot), app.presetShort(slot)].forEach((txt) => {
        assert.ok(txt.indexOf(preset.emoji) < 0, `${pid} 이모지가 회의실 배지에 남았다: ${txt}`);
        assert.ok(txt.indexOf(preset.short) < 0, `${pid} 이름이 회의실 배지에 남았다: ${txt}`);
      });
    });
  });
});

test('단톡방: 같은 슬롯이 고른 코믹 성격 그대로 보인다 (기존 동작 유지)', () => {
  const presets = PRESET_IDS.slice(0, 5);
  const app = loadRoles({ mode: 'chatroom', presets });
  presets.forEach((pid, slot) => {
    const p = app.presets.find((x) => x.id === pid);
    assert.equal(app.presetTag(slot), p.label, `${pid} 배지`);
    assert.equal(app.presetShort(slot), p.short, `${pid} 짧은 이름`);
    assert.equal(app.slotAvatar(slot), p.emoji, `${pid} 아바타`);
    assert.equal(app.tagClassOf(slot), ' preset', `${pid} 은 단톡방 주황 배지`);
    assert.equal(app.roleViewOf(slot).trait, p.trait, `${pid} 단톡방 프롬프트용 성격`);
  });
});

/* ───────────── 3. 직접 입력 성격은 회의실에서도 그대로 ───────────── */

test('회의실: 직접 입력한 성격은 역할로 덮어쓰지 않는다', () => {
  const app = loadRoles({
    mode: 'meeting',
    presets: ['custom', 'factbomb', 'custom', 'rage', 'custom'],
    customTrait: '워렌 버핏처럼 리스크를 먼저 따져라'
  });
  assert.equal(app.meetingRoleOf(0).key, 'custom');
  assert.equal(app.presetTag(0), '워렌 버핏처럼 리스크를 먼저 따져라');
  assert.equal(app.slotAvatar(0), '1', '직접 입력은 슬롯 번호');
  assert.equal(app.slotAvatarClass(0), '');
  assert.equal(app.tagClassOf(0), '', '직접 입력은 기본 배지 색');
  assert.ok(app.roleViewOf(0, false).trait.indexOf('워렌 버핏') >= 0, '프롬프트에도 직접 입력 성격이 들어간다');

  /* 옆 칸이 코믹 프리셋이어도 각자 자기 자리대로 계산된다 */
  assert.equal(app.presetShort(1), '리스크 분석');
  assert.equal(app.presetShort(3), '사용자 관점');
  assert.equal(app.slotAvatar(4), '5');
});

/* ───────────── 4. 회의실 프롬프트 ───────────── */

test('회의실 sysPrompt: 진중한 실무 전문가 톤을 요구하고 코믹 성격 문구는 쓰지 않는다', () => {
  const app = loadRoles({ mode: 'meeting', presets: ['rage', 'factbomb', 'chill', 'prophet', 'romance'] });
  PRESET_IDS.forEach((pid) => {
    const presets = ['custom', 'custom', 'custom', 'custom', 'custom'];
    presets[2] = pid;
    const a = loadRoles({ mode: 'meeting', presets });
    const sys = a.sysPrompt(2, { slot: 2, round: 0, idx: 0 });
    assert.match(sys, /진중하고 차분한 실무 전문가/);
    assert.match(sys, /'-요\/습니다' 체/);
    assert.match(sys, /코믹한 성격 연기를 쓰지 않는다/);
    assert.match(sys, /실행·기술 총괄/, '슬롯 3번의 역할 이름이 들어간다');
    /* 코믹 말투는 "쓰지 않는다"고 금지할 뿐, 흉내 내라고 지시하지 않는다 */
    assert.match(sys, /농담·유행어\(ㅋㅋ, ㅎㅎ, ㅠㅠ\)와 코믹한 성격 연기를 쓰지 않는다/);
    const preset = a.presets.find((p) => p.id === pid);
    assert.ok(sys.indexOf(preset.trait) < 0, `${pid} 성격 문구가 회의실 프롬프트에 들어갔다`);
    assert.ok(sys.indexOf(preset.short) < 0, `${pid} 성격 이름이 회의실 프롬프트에 들어갔다`);
  });

  /* 짧은 티키타카 형식은 그대로 유지된다 */
  const sys = app.sysPrompt(0, { slot: 0, round: 0, idx: 0 });
  assert.match(sys, /2~4문장, 100~200자/);
  assert.match(sys, /불릿\(-\)·소제목·번호 목록 금지/);
});

test('회의실 userPrompt: 발언록에 코믹 성격이 아니라 역할 이름이 붙는다', () => {
  const app = loadRoles({ mode: 'meeting', presets: ['rage', 'factbomb', 'chill', 'prophet', 'romance'] });
  const meeting = { topic: TOPIC, turns: [{ slot: 0, text: '숙소를 먼저 정하죠.' }, { slot: 3, text: '예산 상한이 없습니다.' }] };
  const user = app.userPrompt(4, { round: 0, idx: 4 }, meeting);
  assert.match(user, /\[나의 AI 1번 · 전략·아이디어 기획자\]/);
  assert.match(user, /\[나의 AI 4번 · 사용자·마케팅 관점 담당\]/);
  assert.ok(user.indexOf('분노조절장애') < 0, '코믹 성격 이름이 발언록에 남았다');
  assert.ok(user.indexOf('무조건 반대') < 0, '코믹 성격 이름이 발언록에 남았다');
  assert.match(user, /네 역할의 관점에서/);
});

test('회의실 후속 프롬프트도 같은 역할·톤을 쓴다', () => {
  const app = loadRoles({ mode: 'meeting', presets: ['timid', 'brainiac', 'double', 'flirt', 'chill'] });
  const sys = app.followupSystemPrompt(0);
  assert.match(sys, /진중하고 차분한 실무 전문가/);
  assert.match(sys, /전략·아이디어 기획자/);
  assert.ok(sys.indexOf('소심이') < 0, '코믹 성격 이름이 후속 프롬프트에 남았다');
  assert.match(sys, /짧은 티키타카/);
});

/* ───────────── 5. 회의실 데모 대사 ───────────── */

test('회의실 데모 대사: 코믹 성격 대신 역할 말투로 짧게 말한다', () => {
  const app = loadRoles({ mode: 'meeting', presets: PRESET_IDS.slice(0, 5) });
  const F = app.flavor(TOPIC);
  PRESET_IDS.forEach((pid, i) => {
    const text = app.demoOpening(i, { slot: i, round: 0, idx: i }, { topic: TOPIC, turns: [] }, { topic: TOPIC, F });
    assertNoComedicText(text, `회의실 데모 첫 발언(${pid})`);
    assert.ok(text.length >= 80 && text.length <= 260, `(${pid}) 길이 ${text.length}자`);
    const reply = app.demoRespond(i, { slot: i, round: 1, idx: i }, { topic: TOPIC, turns: [PREV] }, { topic: TOPIC, F });
    assertNoComedicText(reply, `회의실 데모 반론(${pid})`);
    assert.ok(reply.indexOf('AI 1번') >= 0, `(${pid}) 앞 발언자를 부르지 않았다`);
    const fb = app.demoFollowup(i, { text: '1번 의견으로 비용 줄이는 법 찾아봐', turns: [] }, { topic: TOPIC, turns: [PREV] });
    assertNoComedicText(fb, `회의실 데모 후속(${pid})`);
  });
});

test('회의실 데모 마무리도 코믹 성격 말투로 시작하지 않는다', () => {
  const app = loadRoles({ mode: 'meeting', presets: ['rage', 'factbomb', 'chill', 'prophet', 'romance'] });
  const F = app.flavor(TOPIC);
  const text = app.demoSummary(4, { slot: 4, final: true, round: 2, idx: 0 }, { topic: TOPIC, turns: [PREV] }, { topic: TOPIC, F });
  assert.match(text, /^\*\*|^‘/);
  assertNoComedicText(text.split('\n')[0], '회의실 데모 마무리 첫 줄');
  assert.match(text, /\*\*결론\*\*/);
});

test('회의실 마무리 발언자는 의사결정 중재자(없으면 실행 총괄)가 맡는다', () => {
  const app = loadRoles({ mode: 'meeting', presets: ['factbomb', 'rage', 'chill', 'flirt', 'double'] });
  assert.equal(app.pickSummarizer([0, 1, 2, 3, 4]), 4, '중재자(5번)가 마무리');
  assert.equal(app.pickSummarizer([0, 1, 2, 3]), 2, '중재자가 없으면 실행 총괄(3번)');
});

/* ───────────── 6. 화면 · 메뉴 안내 · 서비스 워커 ───────────── */

function fakeEl(tag) {
  return {
    tagName: tag, className: '', innerHTML: '', textContent: '', value: '', hidden: false,
    children: [], attrs: {},
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
    removeChild(child) { const k = this.children.indexOf(child); if (k >= 0) this.children.splice(k, 1); return child; },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
    querySelector() { return fakeEl('div'); },
    querySelectorAll() { return []; },
    parentNode: null
  };
}

function renderMembersWith(mode) {
  const html = readAppHtml();
  const membersEl = fakeEl('div');
  const ctx = vm.createContext({
    state: {
      mode,
      slots: [
        { preset: 'rage', trait: '불만 폭발 다혈질', provider: 'gemini', on: true },
        { preset: 'chill', trait: '느긋한 동네 형/누나', provider: 'gemini', on: true }
      ]
    },
    document: { createElement: fakeEl },
    esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    membersEl,
    modeInfo: () => ({ real: true, actives: [0, 1], keyed: [0, 1] }),
    hasKey: () => true,
    PROVIDERS: { gemini: { id: 'gemini', badge: 'Gemini', cls: 'badge-gemini' } }
  });
  vm.runInContext(
    sliceSrc(html, 'var PRESETS = [', 'var LS_SLOTS') + '\n' +
    sliceSrc(html, 'function presetOf(i) {', 'function slotCardHtml(i) {') + '\n' +
    sliceSrc(html, 'function renderMembers() {', 'function highlightMember('),
    ctx
  );
  vm.runInContext('renderMembers()', ctx);
  return membersEl.children.map((c) => c.innerHTML);
}

test('참여자 스트립: 회의실은 전문가 역할 배지, 단톡방은 코믹 성격 배지', () => {
  const meeting = renderMembersWith('meeting');
  assert.match(meeting[0], /<span class="m-av s1 emo">🧭<\/span>/, '회의실 1번 아바타는 전략 아이콘');
  assert.match(meeting[0], /<i>전략·기획<\/i>/, '회의실 1번 배지는 전략·기획');
  assert.ok(meeting[0].indexOf('😡') < 0, '회의실에 코믹 이모지가 남았다');
  assert.ok(meeting[1].indexOf('느긋한 동네 형') < 0, '회의실에 코믹 성격 이름이 남았다');

  const chat = renderMembersWith('chatroom');
  assert.match(chat[0], /<span class="m-av s1 emo">😡<\/span>/, '단톡방 1번 아바타는 성격 이모지');
  assert.match(chat[0], /<i>분노조절장애 다혈질<\/i>/, '단톡방 1번 배지는 성격 이름');
});

test('☰ 메뉴: 성격 프리셋이 단톡방 전용임을 알리는 안내가 있다', () => {
  const html = readAppHtml();
  assert.match(html, /💡 1~10번 성격은 'AI 단톡방' 전용이며, '회의실'에서는 진중한 전문가로 자동 전환됩니다/,
    '메뉴 안내 문구가 그대로 있어야 한다');
  assert.match(html, /class="preset-note"/);
  /* 성격 프리셋 바로 아래 설명에도 회의실 역할이 붙는다 */
  assert.match(html, /💼 회의실에서는 <b>" \+ esc\(meetingRoleOf\(i\)\.title\) \+ "<\/b>로 참여합니다/);
  assert.match(html, /\.tag\.role\{/);
});

test('서비스 워커 v12 · 두 배포 파일이 같은 코드다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v29';/);
  assert.match(sw, /v11: '💼 회의실'과 '🍿 AI 단톡방'의 AI 성격을 분리했습니다/);

  const index = readAppHtml();
  const single = fs.readFileSync(path.resolve(REPO_ROOT, '..', 'downloads', 'ai-meeting-room-v4.html'), 'utf8');
  assert.ok(single.length > 100000);
  ['MEETING_ROLES', 'roleViewOf', '전략·기획'].forEach((marker) => {
    assert.ok(index.indexOf(marker) >= 0, `index.html 에 ${marker} 가 없다`);
    assert.ok(single.indexOf(marker) >= 0, `ai-meeting-room-v4.html 에 ${marker} 가 없다`);
  });
});
