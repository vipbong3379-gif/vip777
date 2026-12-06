// test/chatroom-random-and-resilience.test.mjs
// 1) 성격 프리셋 10종이 드롭다운에서 1~10번으로 바로 보이는지 (직접 입력은 그때만 열림)
// 2) 단톡방 발언 순서가 고정 1→2→3이 아니라 무작위(방금 말한 AI 제외)인지
// 3) 한 AI가 네트워크/CORS로 막혀도 자동 수다가 멈추지 않고 나머지로 이어지는지
// 실행: npm test  (또는 node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { loadApi, readAppHtml, REPO_ROOT } from '../tools/extract-api.mjs';

/* index.html의 한 구간을 떼어 vm에서 돌린다 (앱 본문을 복사하지 않는다) */
function sliceSrc(html, startMarker, endMarker) {
  const a = html.indexOf(startMarker);
  if (a < 0) throw new Error('구간 시작을 찾지 못했습니다: ' + startMarker);
  const b = html.indexOf(endMarker, a + startMarker.length);
  if (b < 0) throw new Error('구간 끝을 찾지 못했습니다: ' + endMarker);
  return html.slice(a, b);
}

/* ───────────── 1. 성격 프리셋 1~10번 ───────────── */

function loadPresetModule() {
  const html = readAppHtml();
  const src = sliceSrc(html, 'var PRESETS = [', 'var LS_SLOTS');
  const ctx = vm.createContext({});
  vm.runInContext(src + '\n;({ PRESETS: PRESETS, presetById: presetById, options: presetOptionsHtml() })', ctx);
  return vm.runInContext('({ PRESETS: PRESETS, presetById: presetById, options: presetOptionsHtml() })', ctx);
}

test('성격 프리셋: 드롭다운 옵션이 1~10번으로 번호가 붙어 있다', () => {
  const { PRESETS: presets, options } = loadPresetModule();
  const opts = Array.from(options.matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)).map((m) => ({
    id: m[1], text: m[2]
  }));

  const numbered = opts.filter((o) => o.id !== 'custom');
  assert.equal(numbered.length, 10, '1~10번 성격 10종이 모두 목록에 있어야 한다');

  const names = ['은근한 팩트폭력기', '무조건 반대 싸움닭', '뜬구름 사이비 예언자', '매사에 상처받는 소심이',
    '능글맞은 바람둥이', '지적 허영심 폭발 똑똑이', '이중인격자', '분노조절장애 다혈질', '감성 로맨티스트', '느긋한 동네 형/누나'];
  names.forEach((name, k) => {
    assert.ok(numbered[k].text.startsWith((k + 1) + '. '), `${k + 1}번에 번호가 붙어야 한다: ${numbered[k].text}`);
    assert.ok(numbered[k].text.indexOf(name) >= 0, `${k + 1}번은 ${name} 이어야 한다: ${numbered[k].text}`);
  });
  /* 사용자가 스크린샷에서 본 그대로: 1번 팩트폭력기 · 10번 느긋한 동네 형/누나 */
  assert.equal(numbered[0].text, '1. 🤬 은근한 팩트폭력기');
  assert.equal(numbered[9].text, '10. 😎 느긋한 동네 형/누나');

  /* 목록의 순서는 PRESETS 순서(직접 입력이 맨 앞)를 지킨다 */
  assert.equal(opts[0].id, 'custom');
  assert.equal(presets.filter((p) => p.id !== 'custom').length, 10);
});

test('성격 프리셋: 기본(직접 입력) 옵션만 봐도 "1~10번 목록"이 있다는 걸 알 수 있다', () => {
  const { options, presetById } = loadPresetModule();
  const custom = Array.from(options.matchAll(/<option value="custom">([^<]+)<\/option>/g))[0][1];
  assert.match(custom, /1~10번/);
  assert.match(custom, /직접 입력/);
  /* 저장·말풍선에 쓰는 label 자체에는 번호를 붙이지 않는다 (예: "10. 😎 ..." → "😎 ...") */
  assert.equal(presetById('chill').label, '😎 느긋한 동네 형/누나');
  assert.equal(presetById('factbomb').label, '🤬 은근한 팩트폭력기');
});

/* 실제 paintPreset을 가짜 DOM에서 돌려 본다 */
function renderPreset(presetId, trait) {
  const html = readAppHtml();
  const els = {};
  const el = (id) => {
    if (!els[id]) els[id] = { id, innerHTML: '', value: '', hidden: false };
    return els[id];
  };
  const ctx = vm.createContext({
    esc: (s) => String(s),
    state: { slots: [{ preset: presetId, trait: trait }] },
    $: el
  });
  /* paintPreset 은 presetOf·slotAvatar 로 아바타도 고치므로 실제 정의를 같이 올린다 */
  vm.runInContext(sliceSrc(html, 'var PRESETS = [', 'var LS_SLOTS') + '\n' +
    sliceSrc(html, 'function presetOf(i) {', 'function presetTag(i) {'), ctx);
  vm.runInContext(sliceSrc(html, 'function paintPreset(', 'function applyPreset('), ctx);
  vm.runInContext('paintPreset(0)', ctx);
  return { select: els.slotPreset1, row: els.slotTraitRow1, hint: els.slotPresetHint1 };
}

test('성격 프리셋: 1~10번을 고르면 자유 입력 칸이 숨고 성격 설명이 보인다', () => {
  const { select, row, hint } = renderPreset('factbomb', '은근한 팩트폭력기 — ...');

  assert.equal(select.value, 'factbomb');
  assert.equal(row.hidden, true, '프리셋을 고르면 직접 입력 칸은 숨는다');
  assert.match(hint.innerHTML, /은근한 팩트폭력기/);
  assert.match(hint.innerHTML, /팩트로만/);
});

test('성격 프리셋: "✍️ 직접 입력"을 고르면 자유 입력 칸이 열린다', () => {
  const { select, row, hint } = renderPreset('custom', '워렌 버핏처럼 리스크를 먼저 따져라');

  assert.equal(select.value, 'custom');
  assert.equal(row.hidden, false, '직접 입력일 때만 칸이 열린다');
  assert.match(hint.innerHTML, /1~10번/);
});

test('화면: 성격 칸이 프리셋 드롭다운 + 숨겨지는 자유 입력 행으로 되어 있다', () => {
  const html = readAppHtml();
  assert.match(html, /id="slotPreset' \+ \(i \+ 1\)/);
  assert.match(html, /<div class="sc-field" id="slotTraitRow' \+ \(i \+ 1\)/);
  assert.match(html, /성격 프리셋 <span class="opt">1~10번 · 직접<\/span>/);
});

/* ───────────── 2. 단톡방 무작위 발언 순서 ───────────── */

function loadChatOrder() {
  const html = readAppHtml();
  const src = sliceSrc(html, '/* ── 단톡방 발언 순서 (v5)', 'function applyModeChrome(');
  const ctx = vm.createContext({ Math });
  vm.runInContext(src + '\n;({ pick: pickChatSpeaker, order: chatRoundOrder })', ctx);
  return vm.runInContext('({ pick: pickChatSpeaker, order: chatRoundOrder })', ctx);
}

test('단톡방 순서: 방금 말한 AI는 다음 차례로 뽑히지 않는다 (3명)', () => {
  const { pick } = loadChatOrder();
  for (let n = 0; n < 400; n++) {
    const rnd = () => n / 400;
    for (const prev of [0, 1, 2]) {
      const who = pick([0, 1, 2], prev, null, rnd);
      assert.notEqual(who, prev, '연달아 같은 AI가 말하면 안 된다');
      assert.ok([0, 1, 2].indexOf(who) >= 0);
    }
  }
});

test('단톡방 순서: 순서가 매번 달라진다 (고정 1→2→3이 아니다)', () => {
  const { order } = loadChatOrder();
  const firsts = new Set();
  for (let n = 0; n < 60; n++) {
    const seq = order([0, 1, 2], -1, () => (n % 60) / 60);
    firsts.add(seq[0]);
  }
  assert.ok(firsts.size > 1, '첫 발언자가 항상 같으면 고정 순서나 마찬가지다');
});

test('단톡방 순서: 한 바퀴에 모두 한 번씩 말하고, 같은 AI가 연달아 나오지 않는다', () => {
  const { order } = loadChatOrder();
  for (let n = 0; n < 300; n++) {
    const seq = Array.from(order([0, 1, 2, 3], 2, Math.random));
    assert.deepEqual(seq.slice().sort(), [0, 1, 2, 3], '한 바퀴면 모두 한 번씩');
    assert.notEqual(seq[0], 2, '직전에 말한 AI(2)가 바로 또 나오면 안 된다');
    for (let k = 1; k < seq.length; k++) assert.notEqual(seq[k], seq[k - 1]);
  }
});

test('단톡방 순서: 2명이면 번갈아 말하고, 1명이면 그 AI가 계속 말한다', () => {
  const { pick, order } = loadChatOrder();
  for (let n = 0; n < 100; n++) {
    assert.equal(pick([0, 1], 0, null, () => n / 100), 1);
    assert.equal(pick([0, 1], 1, null, () => n / 100), 0);
  }
  assert.deepEqual(Array.from(order([0, 1], 0, () => 0)), [1, 0]);
  assert.deepEqual(Array.from(order([3], 3, () => 0)), [3]);
});

test('단톡방 순서: 실패한 AI는 다른 AI가 남아 있는 동안은 건너뛴다', () => {
  const { pick } = loadChatOrder();
  const avoid = { 0: true };
  for (let n = 0; n < 100; n++) {
    assert.notEqual(pick([0, 1, 2], 2, avoid, () => n / 100), 0);
  }
});

test('단톡방 순서: 회의실은 그대로 1→2→3 순서다 (단톡방만 무작위)', () => {
  const html = readAppHtml();
  /* 회의실 발언 순서는 buildSteps가 정한다 — 단톡방 함수가 거기 끼어들지 않는다 */
  const steps = sliceSrc(html, 'function buildSteps(', 'function startMeeting(');
  assert.ok(steps.indexOf('pickChatSpeaker') < 0);
  assert.ok(steps.indexOf('chatRoundOrder') < 0);
  /* 채팅방 한 바퀴와 자동 수다는 두 함수를 쓴다 */
  assert.match(sliceSrc(html, 'async function chatRound(', 'async function sendChat('), /chatRoundOrder\(talkers/);
  assert.match(sliceSrc(html, 'async function relayStep(', '/* 실패한 턴은'), /pickChatSpeaker\(talkers/);
});

/* ───────────── 3. 자동 수다: 한 AI가 막혀도 계속 ───────────── */

function makeRelayHarness({ talkers, failing }) {
  const html = readAppHtml();
  const src = sliceSrc(html, '/* ═══════════════════ 자동 수다 릴레이 (v5)', '/* ═══════════════════ 요약 / 저장');
  const orderSrc = sliceSrc(html, '/* ── 단톡방 발언 순서 (v5)', 'function applyModeChrome(');
  const logs = [];
  const spoken = [];
  let lastSlot = -1;
  const { api } = loadApi({});

  const state = {
    relay: false, relayHold: false, relayBusy: false, relayTimer: null, relayToken: 0,
    relayTurn: 0, relayError: null, relayFailed: {}, relayFailStreak: 0, relayOkStreak: 0,
    running: false, chatBusy: false, stopped: false, mode: 'chatroom',
    chat: { turns: [], startedAt: '', topic: '' },
    slots: talkers.map((i) => ({ provider: 'gemini', on: true, key: 'k' }))
  };

  const ctx = vm.createContext({
    console,
    Math: Object.assign(Object.create(Math), { random: () => 0 }),
    setTimeout: () => 0,
    clearTimeout: () => {},
    state,
    relayBar: {}, relayCost: { textContent: '', className: '' },
    relayStartBtn: { setAttribute: () => {}, disabled: false },
    relayPauseBtn: { setAttribute: () => {}, disabled: false },
    PROVIDERS: { gemini: { label: 'Gemini' } },
    slotName: (i) => '나의 AI ' + (i + 1) + '번',
    humanError: api.humanError,
    isChatMode: () => true,
    isTalkMode: () => true,
    modeInfo: () => ({ real: true, keyed: talkers, actives: talkers }),
    activeIdx: () => talkers,
    chatTalkers: () => talkers.slice(),
    chatPrevTurn: () => (lastSlot >= 0 ? { slot: lastSlot } : null),
    chatAbort: () => {},
    removeWelcome: () => {},
    nowStamp: () => '2026-12-04 20:00',
    toast: () => {},
    appendSys: (text, cls) => logs.push({ text: String(text), cls: cls || '' }),
    chatGenerate: async (i) => {
      if (failing.indexOf(i) >= 0) {
        state.relayError = Object.assign(new Error('Failed to fetch'), {
          network: true, provider: 'Gemini', who: '나의 AI ' + (i + 1) + '번 (Gemini)'
        });
        return false;
      }
      spoken.push(i);
      lastSlot = i;
      return true;
    }
  });

  vm.runInContext(orderSrc + '\n' + src + '\n;({ startRelay: startRelay, relayStep: relayStep, stopRelay: stopRelay, clearRelayTimer: clearRelayTimer })', ctx);
  const mod = vm.runInContext('({ startRelay: startRelay, relayStep: relayStep, stopRelay: stopRelay, clearRelayTimer: clearRelayTimer })', ctx);
  return { state, logs, spoken, mod };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

test('자동 수다: AI 1번이 네트워크 오류로 막혀도 나머지 AI로 계속 간다', async () => {
  const h = makeRelayHarness({ talkers: [0, 1, 2], failing: [0] });
  h.mod.startRelay();
  assert.equal(h.state.relay, true);

  /* 첫 차례는 무작위 0 → 슬롯 0번. 실패해도 멈추지 않고 표시만 남긴다. */
  await h.mod.relayStep();
  h.mod.clearRelayTimer();
  assert.equal(h.state.relay, true, '한 AI가 실패해도 자동 수다는 계속돼야 한다');
  assert.equal(h.state.relayFailed[0], true);

  for (let k = 0; k < 7; k++) {
    await h.mod.relayStep();
    h.mod.clearRelayTimer();
  }

  assert.equal(h.state.relay, true, '한 AI가 실패해도 자동 수다는 계속돼야 한다');
  assert.ok(h.spoken.indexOf(1) >= 0 && h.spoken.indexOf(2) >= 0, '나머지 AI가 말해야 한다');
  assert.equal(h.spoken.indexOf(0), -1);

  const note = h.logs.filter((l) => l.text.indexOf('응답 실패로 건너뜁니다') >= 0)[0];
  assert.ok(note, '실패한 턴은 채팅방에 한 줄로 남는다');
  assert.match(note.text, /⚠️ 나의 AI 1번 \(Gemini\) 응답 실패로 건너뜁니다/);
  assert.match(note.text, /네트워크 또는 브라우저 보안\(CORS\)/);
  assert.match(note.text, /Failed to fetch/, '원래 오류 메시지도 함께 보여 준다');
  assert.equal(note.cls, 'relayerr');
});

test('자동 수다: 모두 연속으로 실패했을 때만 멈춘다', async () => {
  const h = makeRelayHarness({ talkers: [0, 1, 2], failing: [0, 1, 2] });
  h.mod.startRelay();

  for (let k = 0; k < 6 && h.state.relay; k++) {
    await h.mod.relayStep();
    h.mod.clearRelayTimer();
  }

  assert.equal(h.state.relay, false, '전원 실패면 멈춘다');
  assert.ok(h.state.relayFailStreak >= 3);
  const last = h.logs[h.logs.length - 1];
  assert.match(last.text, /모든 AI가 응답하지 못해 자동 수다를 멈췄어요/);
  /* 실패 안내는 AI마다 한 줄씩 남는다 */
  const notes = h.logs.filter((l) => l.text.indexOf('응답 실패로 건너뜁니다') >= 0);
  assert.ok(notes.length >= 3, '실패한 AI마다 어느 슬롯인지 남긴다');
});

test('자동 수다: 켜진 AI가 한 명뿐이면 그 AI가 실패할 때 멈춘다', async () => {
  const h = makeRelayHarness({ talkers: [1], failing: [1] });
  h.mod.startRelay();

  await h.mod.relayStep();
  h.mod.clearRelayTimer();

  assert.equal(h.state.relay, false);
  const notes = h.logs.filter((l) => l.text.indexOf('응답 실패로 건너뜁니다') >= 0);
  assert.match(notes[0].text, /⚠️ 나의 AI 2번 \(Gemini\) 응답 실패로 건너뜁니다/);
  assert.match(h.logs[h.logs.length - 1].text, /모든 AI가 응답하지 못해/);
});

test('자동 수다: 한동안 잘 굴러가면 잠시 건너뛰었던 AI도 다시 후보로 돌아온다', async () => {
  const h = makeRelayHarness({ talkers: [1, 2], failing: [] });
  h.state.relay = true;
  h.state.relayFailed = { 0: true };

  for (let k = 0; k < 3; k++) {
    await h.mod.relayStep();
    h.mod.clearRelayTimer();
  }

  assert.deepEqual(Object.keys(h.state.relayFailed), [], '연속 성공 뒤에는 실패 목록을 비운다');
  assert.equal(h.state.relayFailStreak, 0);
});

/* ───────────── 4. 오류 문구에 슬롯·제공사·원인 ───────────── */

test('네트워크/CORS 오류 문구에 제공사와 원래 오류 메시지가 들어간다', () => {
  const { api } = loadApi({});
  const msg = api.humanError({ network: true, provider: 'Gemini', message: 'Failed to fetch' });

  assert.match(msg, /네트워크 또는 브라우저 보안\(CORS\)/);
  assert.match(msg, /Gemini/);
  assert.match(msg, /Failed to fetch/);
  /* 예전처럼 정보가 없어도 안내 자체는 나온다 */
  assert.match(api.humanError({ network: true }), /광고 차단/);
});

test('배포 사본(downloads/ai-meeting-room-v4.html)도 같은 코드다', (t) => {
  const v4 = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-meeting-room-v4.html');
  if (!fs.existsSync(v4)) return t.skip('사본 파일이 없는 환경');
  const a = fs.readFileSync(v4, 'utf8');
  const b = readAppHtml();
  const pick = (html) => {
    const start = html.indexOf('/* ── 단톡방 발언 순서 (v5)');
    return html.slice(start, start + 3000);
  };
  assert.ok(pick(a).length > 1000);
  assert.equal(pick(a), pick(b));
  assert.match(a, /1~10번 성격은 목록 ▾/);
});
