// test/meeting-tikitaka.test.mjs
// 회의실 모드 티키타카 (sw v9)
// 1) 일반 턴 프롬프트는 짧은 티키타카(2~4문장, 100~200자, 불릿 금지)를 지시하고 요약 형식을 빼둔다
// 2) 마무리 턴 프롬프트에만 **결론**·**결정 근거**·**바로 할 일** 체크리스트가 들어간다
// 3) 후속(이어 말하기) 프롬프트도 짧은 대화체다
// 4) 데모 대사도 불릿 없이 짧게 받아치고, 앞 발언자의 이름을 부른다
// 5) 데모 마무리 턴만 정리 형식을 쓴다
// 6) 성격 프리셋 10종의 이모지가 모두 서로 다른 얼굴 이모지다
// 실행: npm test  (또는 node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import { readAppHtml } from '../tools/extract-api.mjs';

function sliceSrc(html, startMarker, endMarker) {
  const a = html.indexOf(startMarker);
  if (a < 0) throw new Error('구간 시작을 찾지 못했습니다: ' + startMarker);
  const b = html.indexOf(endMarker, a + startMarker.length);
  if (b < 0) throw new Error('구간 끝을 찾지 못했습니다: ' + endMarker);
  return html.slice(a, b);
}

const PRESET_IDS = ['factbomb', 'contrarian', 'prophet', 'timid', 'flirt', 'brainiac', 'double', 'rage', 'romance', 'chill'];

function loadMeetingApp() {
  const html = readAppHtml();
  const presetsSrc = sliceSrc(html, 'var PRESETS = [', 'var LS_SLOTS');
  const presets = vm.runInNewContext(presetsSrc + '\nPRESETS;');
  const slots = PRESET_IDS.map((id) => {
    const p = presets.find((x) => x.id === id);
    return { preset: id, trait: p.trait, provider: 'gemini', on: true, name: '' };
  });
  const ctx = vm.createContext({
    state: { slots },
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
    sliceSrc(html, 'function presetOf(i) {', 'function presetTag(i) {'),
    sliceSrc(html, 'var ARCH_KEYS = [', 'function demoText(step, meeting) {'),
    sliceSrc(html, 'function demoFollowup(i, fb, meeting) {', '  /* ═══════════════════ 회의 실행'),
    sliceSrc(html, 'function sysPrompt(i, step) {', 'function transcriptOf(meeting, skipLastInstruction) {'),
    sliceSrc(html, 'function followupSystemPrompt(i) {', 'function followupUserPrompt(')
  ].join('\n'), ctx);

  const get = (name) => vm.runInContext(name, ctx);
  return {
    presets,
    sysPrompt: get('sysPrompt'),
    userPrompt: get('userPrompt'),
    followupSystemPrompt: get('followupSystemPrompt'),
    demoOpening: get('demoOpening'),
    demoRespond: get('demoRespond'),
    demoSummary: get('demoSummary'),
    demoFollowup: get('demoFollowup'),
    flavor: get('flavor'),
    run: (expr) => vm.runInContext(expr, ctx)
  };
}

const TOPIC = '노트북 새로 살까 중고 살까 고민 중이야 150만원 예산';
const PREV = { slot: 0, text: '노트북은 3년 뒤 잔존가치가 30~40%입니다. 초기 비용만 보면 실제 비용을 놓쳐요.' };

function assertPlainTalk(text, label) {
  assert.ok(!text.includes('**'), `${label}: 굵은 소제목(**) 금지 — ${text}`);
  assert.ok(!/(^|\n)\s*[-*]\s/.test(text), `${label}: 불릿 금지 — ${text}`);
  assert.ok(!/(^|\n)\s*\d+\.\s/.test(text), `${label}: 번호 목록 금지 — ${text}`);
  assert.ok(text.length >= 80, `${label}: 너무 짧다(${text.length}자) — ${text}`);
  assert.ok(text.length <= 260, `${label}: 너무 길다(${text.length}자) — ${text}`);
}

/* ───────────── 1 · 2. 회의 프롬프트 ───────────── */

test('회의실 일반 턴: 짧은 티키타카를 지시하고 요약 형식은 넣지 않는다', () => {
  const app = loadMeetingApp();
  const sys = app.sysPrompt(0, { slot: 0, round: 0, idx: 0, label: '1라운드 · 첫 발언' });
  assert.match(sys, /티키타카/);
  assert.match(sys, /2~4문장, 100~200자/);
  assert.match(sys, /불릿\(-\)·소제목·번호 목록 금지/);
  assert.match(sys, /이름을 부르고 바로 받아친/);
  assert.ok(!/\*\*결론\*\*/.test(sys), '일반 턴에 **결론** 형식이 남아 있다');
  assert.ok(!/불릿 2~4개/.test(sys), '예전 불릿 요약 지시가 남아 있다');
  assert.ok(!/220~420자/.test(sys), '예전 길이 지시가 남아 있다');

  const user = app.userPrompt(0, { round: 0, idx: 0 }, { topic: TOPIC, turns: [] });
  assert.match(user, /불릿 없이 2~4문장, 100~200자/);
  assert.ok(!/대안 2~3개/.test(user), '일반 턴이 대안 목록 요약을 시키고 있다');
});

test('회의실 마무리 턴: **결론**·결정 근거·바로 할 일 체크리스트를 그대로 요구한다', () => {
  const app = loadMeetingApp();
  const sys = app.sysPrompt(4, { slot: 4, round: 2, idx: 0, final: true, label: '마무리 · 실행 계획' });
  assert.match(sys, /\*\*결론\*\*/);
  assert.match(sys, /\*\*결정 근거\*\*/);
  assert.match(sys, /\*\*바로 할 일\*\*/);
  assert.match(sys, /체크리스트/);
  assert.match(sys, /\*\*예산·기한\*\*/);

  const user = app.userPrompt(4, { final: true, round: 2, idx: 0 }, { topic: TOPIC, turns: [] });
  assert.match(user, /정리 형식/);
});

test('후속(이어 말하기) 프롬프트도 짧은 대화체 — 불릿 요약이 아니다', () => {
  const app = loadMeetingApp();
  const sys = app.followupSystemPrompt(0);
  assert.match(sys, /짧은 티키타카/);
  assert.match(sys, /2~4문장, 100~200자/);
  assert.ok(!/200~400자/.test(sys), '예전 후속 길이 지시가 남아 있다');
  assert.ok(!/불릿 2~4개/.test(sys), '예전 후속 불릿 지시가 남아 있다');
});

/* ───────────── 3. 데모 대사 ───────────── */

test('데모 첫 발언: 10가지 성격 모두 불릿 없이 짧게 말한다', () => {
  const app = loadMeetingApp();
  const F = app.flavor(TOPIC);
  PRESET_IDS.forEach((id, i) => {
    const text = app.demoOpening(i, { slot: i, round: 0, idx: i }, { topic: TOPIC, turns: [] }, { topic: TOPIC, F });
    assertPlainTalk(text, `데모 첫 발언(${id})`);
  });
});

test('데모 두 번째 발언: 앞 발언자 이름을 부르며 받아치고, 불릿이 없다', () => {
  const app = loadMeetingApp();
  const F = app.flavor(TOPIC);
  PRESET_IDS.forEach((id, i) => {
    const meeting = { topic: TOPIC, turns: [PREV] };
    const text = app.demoRespond(i, { slot: i, round: 1, idx: i }, meeting, { topic: TOPIC, F });
    assertPlainTalk(text, `데모 반론(${id})`);
    const prevName = 'AI 1번';
    assert.ok(text.indexOf(prevName) >= 0, `데모 반론(${id})이 앞 발언자(${prevName})를 부르지 않았다 — ${text}`);
  });
});

test('데모 후속 답변도 짧은 대화체다', () => {
  const app = loadMeetingApp();
  PRESET_IDS.forEach((id, i) => {
    const text = app.demoFollowup(i, { text: '1번 의견으로 비용 줄이는 법 찾아봐', turns: [] }, { topic: TOPIC, turns: [PREV] });
    assert.ok(!text.includes('**'), `데모 후속(${id}): 굵은 소제목 금지 — ${text}`);
    assert.ok(!/(^|\n)\s*[-*]\s/.test(text), `데모 후속(${id}): 불릿 금지 — ${text}`);
    assert.ok(text.length <= 260, `데모 후속(${id}): 너무 길다(${text.length}자) — ${text}`);
  });
});

test('데모 마무리 턴만 **결론**·체크리스트 형식을 쓴다', () => {
  const app = loadMeetingApp();
  const F = app.flavor(TOPIC);
  const text = app.demoSummary(4, { slot: 4, final: true, round: 2, idx: 0 }, { topic: TOPIC, turns: [PREV] }, { topic: TOPIC, F });
  assert.match(text, /\*\*결론\*\*/);
  assert.match(text, /\*\*결정 근거\*\*/);
  assert.match(text, /\*\*바로 할 일\*\*/);
  assert.match(text, /- \[ \]/);
  assert.match(text, /\*\*예산·기한\*\*/);
});

/* ───────────── 4. 얼굴 이모지 ───────────── */

test('성격 프리셋 10종 이모지가 모두 서로 다른 얼굴 이모지다', () => {
  const app = loadMeetingApp();
  const list = Array.from(app.presets.filter((p) => p.id !== 'custom'));
  const emojis = list.map((p) => p.emoji);
  assert.equal(new Set(emojis).size, 10, '이모지가 겹친다: ' + emojis.join(' '));
  const NOT_FACE = ['🥊', '🔮', '💔', '🧠', '🎭', '🔥', '💕'];
  emojis.forEach((e, k) => {
    assert.ok(NOT_FACE.indexOf(e) < 0, `${k + 1}번(${list[k].id})에 사물·하트 이모지가 남아 있다: ${e}`);
    assert.ok(list[k].label.startsWith(e), `${k + 1}번 label 이 emoji 로 시작하지 않는다: ${list[k].label}`);
  });
  assert.deepEqual(emojis, ['🤬', '😤', '😵‍💫', '🥺', '😏', '🤓', '😈', '😡', '🥰', '😎']);
});
