// test/attachment-multimodal.test.mjs
// 📎 사진·파일 첨부 (sw v10)
// 1) 첨부 상태·미리보기 칩 (사진 썸네일 / 파일 배지 / ✕ 빼기)
// 2) 텍스트 파일 본문이 프롬프트 문맥에 들어가고, 긴 파일은 앞부분만 + 안내
// 3) Gemini · ChatGPT(Completions·Responses) · Claude 멀티모달 본문 모양
// 4) Groq · OpenRouter: 사진은 image_url, 이미지를 거부하면 텍스트-only로 한 번 더
// 5) 데모 응답이 첨부 이름을 자연스럽게 언급
// 6) 요약 복사 · .md 저장에 [첨부: 파일명]
// 7) 입력창의 📎 버튼 · 숨은 file input · 말풍선 썸네일 · 서비스 워커 v10
// 실행: npm test  (또는 node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import {
  REPO_ROOT,
  loadApi,
  readAppHtml,
  geminiOk,
  openAiOk,
  openAiError,
  fakeResponse
} from '../tools/extract-api.mjs';

const IMG = {
  kind: 'image',
  name: 'photo.png',
  mime: 'image/jpeg',
  size: 20480,
  dataUrl: 'data:image/jpeg;base64,QUJDREVG',
  w: 1024,
  h: 768,
  compressed: true
};

const TXT = {
  kind: 'file',
  name: 'notes.md',
  mime: 'text/markdown',
  size: 42,
  text: '# 회의 메모\n예산은 150만원, 기한은 2주.',
  truncated: false,
  chars: 30
};

function sliceSrc(html, startMarker, endMarker) {
  const a = html.indexOf(startMarker);
  if (a < 0) throw new Error('구간 시작을 찾지 못했습니다: ' + startMarker);
  const b = html.indexOf(endMarker, a + startMarker.length);
  if (b < 0) throw new Error('구간 끝을 찾지 못했습니다: ' + endMarker);
  return html.slice(a, b);
}

function fakeEl(tag) {
  const el = {
    tagName: tag,
    className: '',
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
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

const ATTACH_SRC_START = 'var ATTACH_TEXT_LIMIT = 12000;';
const ATTACH_SRC_END = 'function errMessage(data) {';

/* ───────────── 프롬프트 로더 (회의 · 후속 · 단톡방) ───────────── */

function loadPromptApp() {
  const html = readAppHtml();
  const ctx = vm.createContext({
    state: {
      slots: [{ preset: 'chill', trait: '느긋한 동네 형/누나', provider: 'gemini', on: true, name: '' }],
      chat: { topic: '사진 얘기', turns: [] }
    },
    slotName: (i) => '나의 AI ' + (i + 1) + '번',
    shortName: (i) => 'AI ' + (i + 1) + '번',
    presetOf: () => ({ id: 'custom', short: '', tone: '' }),
    console
  });
  vm.runInContext([
    sliceSrc(html, ATTACH_SRC_START, ATTACH_SRC_END),
    sliceSrc(html, 'function sysPrompt(i, step) {', 'function transcriptOf(meeting, skipLastInstruction) {'),
    sliceSrc(html, 'function transcriptOf(meeting, skipLastInstruction) {', 'function followupSystemPrompt(i) {'),
    sliceSrc(html, 'function followupUserPrompt(i, fb, meeting) {', '  /* ═══════════════════ 데모 시나리오 엔진'),
    sliceSrc(html, 'function chatUserPrompt(i, opts) {', 'function chatAbort() {')
  ].join('\n'), ctx);

  return {
    userPrompt: vm.runInContext('userPrompt', ctx),
    followupUserPrompt: vm.runInContext('followupUserPrompt', ctx),
    chatUserPrompt: vm.runInContext('chatUserPrompt', ctx)
  };
}

/* ───────────── 데모 대사 로더 ───────────── */

function loadDemoApp() {
  const html = readAppHtml();
  const ctx = vm.createContext({
    state: {
      slots: [{ preset: 'chill', trait: '느긋한 동네 형/누나', provider: 'gemini', on: true, name: '' }],
      chat: { turns: [], topic: '' },
      chatSeq: {},
      chatTurn: 0,
      chatRecent: {},
      chatGlobal: []
    },
    slotName: (i) => '나의 AI ' + (i + 1) + '번',
    shortName: (i) => 'AI ' + (i + 1) + '번',
    clipText: (s, n) => {
      s = String(s == null ? '' : s);
      return s.length > n ? s.slice(0, Math.max(0, n - 1)) + '…' : s;
    },
    console
  });
  vm.runInContext([
    sliceSrc(html, 'var PRESETS = [', 'var LS_SLOTS'),
    sliceSrc(html, ATTACH_SRC_START, ATTACH_SRC_END),
    sliceSrc(html, 'function presetOf(i) {', 'function presetTag(i) {'),
    sliceSrc(html, 'var ARCH_KEYS = [', 'function demoText(step, meeting) {'),
    sliceSrc(html, 'function demoText(step, meeting) {', 'function demoFollowup(i, fb, meeting) {'),
    sliceSrc(html, 'function demoFollowup(i, fb, meeting) {', '  /* ═══════════════════ 회의 실행'),
    sliceSrc(html, 'function chatPrevTurn() {', 'function chatSysPrompt(i) {')
  ].join('\n'), ctx);

  return {
    demoText: vm.runInContext('demoText', ctx),
    demoFollowup: vm.runInContext('demoFollowup', ctx),
    chatDemoText: vm.runInContext('chatDemoText', ctx),
    state: vm.runInContext('state', ctx)
  };
}

/* ───────────── 1. 첨부 상태 · 미리보기 칩 ───────────── */

test('첨부 미리보기 칩: 사진은 썸네일, 파일은 아이콘 + 이름·크기 + ✕', () => {
  const html = readAppHtml();
  const attachPreviewEl = fakeEl('div');
  const attachBtnEl = fakeEl('button');
  const ctx = vm.createContext({
    attachPreviewEl,
    attachBtnEl,
    fileInputEl: null,
    esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    console
  });
  vm.runInContext(
    sliceSrc(html, ATTACH_SRC_START, ATTACH_SRC_END) + '\n' +
    sliceSrc(html, 'var pendingAtt = null;', 'function takePendingAttachment() {'),
    ctx
  );

  const set = vm.runInContext('setPendingAttachment', ctx);
  const clear = vm.runInContext('clearPendingAttachment', ctx);

  set(IMG);
  assert.equal(attachPreviewEl.hidden, false);
  assert.match(attachPreviewEl.innerHTML, /class="ap-thumb"/);
  assert.match(attachPreviewEl.innerHTML, /data:image\/jpeg;base64,QUJDREVG/);
  assert.match(attachPreviewEl.innerHTML, /photo\.png/);
  assert.match(attachPreviewEl.innerHTML, /압축됨/);
  assert.match(attachPreviewEl.innerHTML, /class="ap-x"/, '✕ 빼기 버튼');
  assert.match(attachBtnEl.className, /on/, '📎 버튼이 첨부됨 상태를 보여 준다');

  set(TXT);
  assert.match(attachPreviewEl.innerHTML, /class="ap-ico"/, '텍스트 파일은 파일 아이콘');
  assert.match(attachPreviewEl.innerHTML, /notes\.md/);

  clear();
  assert.equal(attachPreviewEl.hidden, true);
  assert.equal(attachPreviewEl.innerHTML, '');
  assert.equal(vm.runInContext('pendingAtt', ctx), null);
});

test('사진은 긴 변 1024px로 줄이고, 텍스트 파일은 앞 12,000자까지만 넣는다', () => {
  const { api } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(500, {})) });

  assert.equal(api.ATTACH_IMAGE_MAX_EDGE, 1024);
  assert.equal(api.ATTACH_IMAGE_QUALITY, 0.82);
  assert.equal(api.ATTACH_TEXT_LIMIT, 12000);

  assert.deepEqual({ ...api.fitDimensions(4000, 3000, 1024) }, { w: 1024, h: 768 });
  assert.deepEqual({ ...api.fitDimensions(3000, 4000, 1024) }, { w: 768, h: 1024 });
  assert.deepEqual({ ...api.fitDimensions(320, 200, 1024) }, { w: 320, h: 200 }, '작은 사진은 그대로');

  const long = '가'.repeat(13000);
  const cut = api.truncateAttachmentText(long);
  assert.equal(cut.text.length, 12000);
  assert.equal(cut.truncated, true);
  assert.equal(cut.chars, 13000);

  const small = api.truncateAttachmentText('짧은 메모');
  assert.equal(small.truncated, false);
});

test('첨부 종류 판별: 이미지·텍스트 파일만 받는다', () => {
  const { api } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(500, {})) });
  assert.equal(api.isImageFile({ type: 'image/png', name: 'a.png' }), true);
  assert.equal(api.isTextAttachment({ type: '', name: 'notes.md' }), true);
  assert.equal(api.isTextAttachment({ type: 'text/csv', name: 'data' }), true);
  assert.equal(api.isTextAttachment({ type: 'application/json', name: 'x' }), true);
  assert.equal(api.isTextAttachment({ type: 'application/pdf', name: 'a.pdf' }), false);
  assert.equal(api.formatBytes(20480), '20KB');
});

/* ───────────── 2. 텍스트 파일 본문이 프롬프트 문맥에 ───────────── */

test('텍스트 파일: 회의·후속·단톡방 프롬프트에 파일 본문이 들어간다', () => {
  const app = loadPromptApp();
  const meeting = { topic: '노트북 예산 정하기', turns: [], att: TXT };

  const user = app.userPrompt(0, { round: 0, idx: 0 }, meeting);
  assert.match(user, /\[첨부 파일: notes\.md/);
  assert.match(user, /예산은 150만원, 기한은 2주\./, '파일 본문이 프롬프트에 실린다');

  const fb = app.followupUserPrompt(0, { text: '이 메모대로 정리해 줘', att: TXT }, { ...meeting, followups: [] });
  assert.match(fb, /\[첨부 파일: notes\.md/);
  assert.match(fb, /예산은 150만원/);

  const chat = app.chatUserPrompt(0, { att: TXT });
  assert.match(chat, /\[첨부 파일: notes\.md/);
  assert.match(chat, /예산은 150만원/);
});

test('긴 텍스트 파일은 앞부분만 넣고, 잘렸다는 안내를 붙인다', () => {
  const { api } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(500, {})) });
  const cut = api.truncateAttachmentText('나'.repeat(13000));
  const block = api.attachmentPromptBlock({
    kind: 'file', name: 'big.log', size: 13000, text: cut.text, truncated: true, chars: cut.chars
  });
  assert.match(block, /\[첨부 파일: big\.log/);
  assert.match(block, /앞부분 12000자만 넣었습니다/);
  assert.ok(!block.includes('나'.repeat(12001)), '12,000자를 넘기지 않는다');
});

test('사진 첨부는 프롬프트에 이름과 "직접 보고 언급하라" 지시가 붙는다', () => {
  const app = loadPromptApp();
  const user = app.userPrompt(0, { round: 0, idx: 0 }, { topic: '이 사진 어때?', turns: [], att: IMG });
  assert.match(user, /\[첨부 이미지: photo\.png/);
  assert.match(user, /첨부된 사진을 직접 보고/);
});

/* ───────────── 3. 제공사별 멀티모달 본문 ───────────── */

test('Gemini: inlineData(mimeType·data) 파트로 사진이 들어간다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: () => Promise.resolve(fakeResponse(200, geminiOk('보였어요')))
  });

  const text = await api.callSlot(
    { provider: 'gemini', model: 'gemini-3.6-flash', key: 'k' }, 'sys', '이 사진 봐줘', undefined, { att: IMG }
  );

  assert.equal(text, '보였어요');
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.contents[0].parts[0].text, '이 사진 봐줘');
  assert.deepEqual(body.contents[0].parts[1], {
    inlineData: { mimeType: 'image/jpeg', data: 'QUJDREVG' }
  });
});

test('ChatGPT(Chat Completions): content 배열에 text + image_url(dataUrl)', async () => {
  const { api, calls } = loadApi({
    fetchImpl: () => Promise.resolve(fakeResponse(200, openAiOk('봤어요')))
  });

  await api.callSlot(
    { provider: 'chatgpt', model: 'gpt-4o-mini', key: 'sk-test' }, 'sys', '이 사진 봐줘', undefined, { att: IMG }
  );

  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.messages[0].content, 'sys');
  assert.deepEqual(body.messages[1].content, [
    { type: 'text', text: '이 사진 봐줘' },
    { type: 'image_url', image_url: { url: IMG.dataUrl } }
  ]);
});

test('ChatGPT(Responses API): input_image로 사진이 들어간다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url) => {
      if (url.endsWith('/v1/responses')) {
        return Promise.resolve(fakeResponse(200, { output: [{ content: [{ text: 'responses ok' }] }] }));
      }
      return Promise.resolve(fakeResponse(404, openAiError('The model `gpt-6-luna` does not exist')));
    }
  });

  const text = await api.callOpenAI(
    { provider: 'chatgpt', model: 'gpt-6-luna', key: 'sk-test' }, 'sys', '이 사진 봐줘', undefined, { att: IMG }
  );

  assert.equal(text, 'responses ok');
  const body = JSON.parse(calls[1].opts.body);
  assert.deepEqual(body.input, [{
    role: 'user',
    content: [
      { type: 'input_text', text: '이 사진 봐줘' },
      { type: 'input_image', image_url: IMG.dataUrl }
    ]
  }]);
});

test('Claude: image(base64) + text 순서로 들어간다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: () => Promise.resolve(fakeResponse(200, { content: [{ type: 'text', text: '봤어요' }] }))
  });

  await api.callSlot(
    { provider: 'claude', model: 'claude-haiku-4-5', key: 'k' }, 'sys', '이 사진 봐줘', undefined, { att: IMG }
  );

  const body = JSON.parse(calls[0].opts.body);
  assert.deepEqual(body.messages[0].content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJDREVG' } },
    { type: 'text', text: '이 사진 봐줘' }
  ]);
});

/* ───────────── 4. Groq · OpenRouter — image_url + 텍스트-only 우회 ───────────── */

test('Groq: 사진은 image_url로 보낸다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: () => Promise.resolve(fakeResponse(200, openAiOk('봤어요')))
  });

  await api.callGroq({ provider: 'groq', model: 'openai/gpt-oss-20b', key: 'g' }, 'sys', '이 사진 봐줘', undefined, { att: IMG });

  const body = JSON.parse(calls[0].opts.body);
  assert.equal(Array.isArray(body.messages[1].content), true);
  assert.equal(body.messages[1].content[1].type, 'image_url');
  assert.equal(body.messages[1].content[1].image_url.url, IMG.dataUrl);
});

test('Groq: 이미지를 거부(400)하면 같은 모델에 텍스트-only로 다시 보내 회의가 멈추지 않는다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url, opts) => {
      const body = JSON.parse(opts.body);
      const content = body.messages[1].content;
      if (Array.isArray(content)) {
        return Promise.resolve(fakeResponse(400, openAiError('messages[1].content must be a string — this model does not support image input')));
      }
      return Promise.resolve(fakeResponse(200, openAiOk('텍스트로 참여')));
    }
  });

  const text = await api.callGroq({ provider: 'groq', model: 'openai/gpt-oss-20b', key: 'g' }, 'sys', '이 사진 봐줘', undefined, { att: IMG });

  assert.equal(text, '텍스트로 참여');
  assert.equal(calls.length, 2, '사진 시도 1번 + 텍스트-only 1번');
  const second = JSON.parse(calls[1].opts.body);
  assert.equal(typeof second.messages[1].content, 'string');
  assert.match(second.messages[1].content, /\[첨부 이미지: photo\.png/);
  assert.match(second.messages[1].content, /텍스트 문맥으로 참여합니다/);
  assert.equal(JSON.parse(calls[1].opts.body).model, 'openai/gpt-oss-20b', '같은 모델로 재시도');
});

test('OpenRouter: 이미지를 거부(404)해도 텍스트-only로 한 번 더 시도한다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url, opts) => {
      const body = JSON.parse(opts.body);
      if (Array.isArray(body.messages[1].content)) {
        return Promise.resolve(fakeResponse(404, openAiError('No endpoints found that support image input')));
      }
      return Promise.resolve(fakeResponse(200, openAiOk('텍스트로 참여')));
    }
  });

  const text = await api.callOpenRouter(
    { provider: 'openrouter', model: 'meta-llama/llama-3.3-70b-instruct:free', key: 'o' }, 'sys', '이 사진 봐줘', undefined, { att: IMG }
  );

  assert.equal(text, '텍스트로 참여');
  assert.equal(calls.length, 2);
  assert.match(JSON.parse(calls[1].opts.body).messages[1].content, /\[첨부 이미지: photo\.png/);
});

test('텍스트 파일만 첨부하면 모든 제공사가 평소처럼 문자열 본문을 보낸다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: () => Promise.resolve(fakeResponse(200, openAiOk('ok')))
  });

  await api.callGroq({ provider: 'groq', model: 'openai/gpt-oss-20b', key: 'g' }, 'sys', '메모 읽어줘', undefined, { att: TXT });

  const body = JSON.parse(calls[0].opts.body);
  assert.equal(typeof body.messages[1].content, 'string');
  assert.equal(body.messages[1].content, '메모 읽어줘', '파일 본문은 프롬프트 쪽에 실린다');
});

/* ───────────── 5. 데모 모드 ───────────── */

test('데모 응답이 첨부한 사진·파일 이름을 자연스럽게 언급한다', () => {
  const app = loadDemoApp();

  const meeting = { topic: '이 사진으로 회의', turns: [], att: IMG };
  const opening = app.demoText({ slot: 0, round: 0, idx: 0, label: '1라운드' }, meeting);
  assert.match(opening, /photo\.png/, '첫 발언이 사진 이름을 언급');

  const fb = app.demoFollowup(0, { text: '파일 내용 어때?', att: TXT }, { ...meeting, att: null });
  assert.match(fb, /notes\.md/, '후속 답변이 파일 이름을 언급');

  app.state.chat.turns.push({ slot: -1, text: '이 사진 봐', att: IMG });
  const chatLine = app.chatDemoText(0, { att: IMG });
  assert.match(chatLine, /photo\.png/, '단톡방 첫 대답이 사진 이름을 언급');
});

/* ───────────── 6. 요약 복사 · .md 저장 ───────────── */

test('요약·.md 저장에 [첨부: 파일명]이 남는다', () => {
  const html = readAppHtml();
  const ctx = vm.createContext({
    state: {
      slots: [{ preset: 'custom', trait: '실무자', provider: 'gemini', on: true, name: '' }],
      meetings: [{
        topic: '사진으로 회의',
        mode: 'demo',
        rounds: 2,
        att: IMG,
        startedAt: '2026-12-04 21:00',
        turns: [{ slot: 0, text: '좋아요', label: '1라운드' }],
        followups: [{ label: '후속 1', text: '파일도 봐줘', att: TXT, turns: [] }]
      }],
      chat: { turns: [{ slot: -1, text: '사진 봐', att: IMG }], startedAt: '2026-12-04 21:00', topic: '사진' }
    },
    slotName: (i) => 'AI ' + (i + 1),
    PROVIDERS: { gemini: { label: 'Gemini' } },
    nowStamp: () => '2026-12-04 21:10',
    modeInfo: () => ({ real: false }),
    console
  });
  vm.runInContext(
    /* buildMarkdown 은 회의 기록(역할 배지)과 단톡방 기록(성격 배지)을 각자의 모드로
       표시하므로, 역할 계산에 쓰는 PRESETS·접근자도 실제 정의를 같이 올린다 */
    sliceSrc(html, 'var PRESETS = [', 'var LS_SLOTS') + '\n' +
    sliceSrc(html, 'function presetOf(i) {', 'function presetTag(i) {') + '\n' +
    sliceSrc(html, ATTACH_SRC_START, ATTACH_SRC_END) + '\n' +
    sliceSrc(html, 'function buildMarkdown() {', 'function copyText(text) {'),
    ctx
  );

  const markdown = vm.runInContext('buildMarkdown()', ctx);
  assert.match(markdown, /\[첨부: photo\.png\]/, '회의 주제 첨부');
  assert.match(markdown, /\[첨부: notes\.md\]/, '후속 지시 첨부');
});

/* ───────────── 7. 화면 · 배포 파일 ───────────── */

test('입력창 옆 📎 버튼과 숨은 file input(accept)이 있다', () => {
  const html = readAppHtml();
  assert.match(html, /id="attachBtn"[^>]*>📎</);
  const input = html.match(/<input[^>]*id="fileInput"[^>]*>/);
  assert.ok(input, 'file input 이 있어야 한다');
  assert.match(input[0], /type="file"/);
  assert.match(input[0], /accept="image\/\*,[^"]*\.txt[^"]*"/);
  assert.match(input[0], /\bhidden\b/);
  assert.match(html, /id="attachPreview"/);
  assert.match(html, /\.attach-preview\{/);
  assert.match(html, /\.msg\.user \.bubble \.att-img\{/);
});

test('사용자 말풍선: 사진은 썸네일, 파일은 이름·크기 배지로 그려진다', () => {
  const html = readAppHtml();
  const chatEl = fakeEl('div');
  const ctx = vm.createContext({
    chatEl,
    document: { createElement: fakeEl },
    esc: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    scrollDown: () => {},
    console
  });
  vm.runInContext(
    sliceSrc(html, ATTACH_SRC_START, ATTACH_SRC_END) + '\n' +
    sliceSrc(html, 'function attachmentBubbleHtml(att) {', '  /* ═══════════════════ API 호출') + '\n' +
    sliceSrc(html, 'function appendUser(text, isFollow, att) {', 'function appendRound('),
    ctx
  );

  const appendUser = vm.runInContext('appendUser', ctx);
  appendUser('이 사진으로 회의하자', false, IMG);
  const image = chatEl.children[chatEl.children.length - 1];
  assert.match(image.innerHTML, /<img class="att-img" src="data:image\/jpeg;base64,QUJDREVG"/);
  assert.match(image.innerHTML, /이 사진으로 회의하자/);

  appendUser('메모 읽어줘', false, TXT);
  const file = chatEl.children[chatEl.children.length - 1];
  assert.match(file.innerHTML, /class="att-file"/);
  assert.match(file.innerHTML, /notes\.md/);
  assert.match(file.innerHTML, /42B/);

  appendUser('첨부 없는 말', false, null);
  const plain = chatEl.children[chatEl.children.length - 1];
  assert.ok(!plain.innerHTML.includes('att-img'));
  assert.match(plain.innerHTML, /첨부 없는 말/);
});

test('서비스 워커 캐시가 v12이다 (설치된 앱에도 무대 연출이 반영되도록)', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v34';/);
});

test('다른 사본(downloads/ai-meeting-room-v4.html)에도 첨부 코드가 같다', (t) => {
  const v4 = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-meeting-room-v4.html');
  if (!fs.existsSync(v4)) return t.skip('사본 파일이 없는 환경');
  const html = fs.readFileSync(v4, 'utf8');
  const pick = (src) => {
    const a = src.indexOf(ATTACH_SRC_START);
    return src.slice(a, a + 6000);
  };
  assert.ok(pick(html).length > 500, '사본에 첨부 코드가 있어야 한다');
  assert.equal(pick(html), pick(readAppHtml()));
  assert.match(html, /id="attachBtn"[^>]*>📎</);
});
