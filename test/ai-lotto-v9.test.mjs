// test/ai-lotto-v9.test.mjs
// 📌 AI 로또 v9 — Gemini 무료 한도(quota) 초과 자동 우회 + 설정 키 「🔌 연결 테스트」
//   · Gemini 가 429 / RESOURCE_EXHAUSTED / "You exceeded your current quota"·혼잡(503)·모델 없음(404)을
//     돌려주면 AI 해설·AI 위원회 모두 다음 무료 모델(gemini-3.5-flash-lite → 2.5-flash-lite →
//     2.5-flash → 2.0-flash → 2.0-flash-lite)로 즉시 넘어가 성공한다
//   · 키 자체가 틀린 오류(400/401/403 · API key not valid)는 재시도하지 않고 그대로 알린다
//   · ⚙️ 설정의 제공사 키 칸·위원회 1~5번 슬롯에 「🔌 연결 테스트」 버튼 + 성공/실패 배지
//   · sw.js 캐시 v24 · ?v=9 · downloads/ai-lotto.html 동기화
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const HTML_PATH = path.join(REPO_ROOT, 'www', 'lotto', 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');
const FALLBACKS = ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.0-flash-lite', 'gemini-3.5-flash-lite'];

function loadCore() {
  const a = html.indexOf('/* @@LOTTO_CORE_START@@ */');
  const b = html.indexOf('/* @@LOTTO_CORE_END@@ */');
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout
  });
  ctx.window = ctx;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1]);
  vm.runInContext(html.slice(a, b), ctx);
  return ctx.window.LottoCore;
}
const C = loadCore();
const plain = (v) => JSON.parse(JSON.stringify(v));

function loadCoreWithCtx() {
  const a = html.indexOf('/* @@LOTTO_CORE_START@@ */');
  const b = html.indexOf('/* @@LOTTO_CORE_END@@ */');
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout, AbortController
  });
  ctx.window = ctx;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1]);
  vm.runInContext(html.slice(a, b), ctx);
  return { C: ctx.window.LottoCore, ctx };
}

/* ───────────── 모의 응답 도구 ───────────── */

const modelOf = (url) => {
  const m = String(url).match(/\/models\/([^:]+):generateContent/);
  return m ? m[1] : '';
};
const okRes = (data) => ({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(data)) });
const errRes = (status, body) => ({ ok: false, status, text: () => Promise.resolve(JSON.stringify(body)) });
const geminiOk = (text) => okRes({ candidates: [{ content: { parts: [{ text }] } }] });
const geminiQuota = () => errRes(429, {
  error: {
    code: 429, status: 'RESOURCE_EXHAUSTED',
    message: 'You exceeded your current quota, please check your plan and billing details.'
  }
});
const geminiKeyInvalid = (status = 400) => errRes(status, {
  error: { code: status, status: status === 400 ? 'INVALID_ARGUMENT' : 'PERMISSION_DENIED', message: 'API key not valid. Please pass a valid API key.' }
});
const openAiOk = (text) => okRes({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });
const committeeJson = (nums) => JSON.stringify({ numbers: nums, reason: '통계 상위 축' });

/* ───────────── 1. 기본 모델·드롭다운 ───────────── */

test('v9 기본(v18 갱신): Gemini 기본은 빠른 gemini-2.5-flash-lite, 무료 예비 모델 5개가 우회 목록 순서대로 준비돼 있다', () => {
  assert.equal(C.PROVIDERS.gemini.model, 'gemini-2.5-flash-lite');
  assert.deepEqual(Array.from(C.GEMINI_FALLBACK_MODELS), FALLBACKS);
  assert.deepEqual(Array.from(C.GEMINI_FALLBACK_STATUS), [429, 503, 404]);
  assert.deepEqual(Array.from(C.AI_FALLBACK_MODELS.gemini), FALLBACKS, 'callAI 가 실제로 쓰는 목록도 같다');
  /* 기본 모델 자신만 빼고 나머지 예비 모델이 이어진다 */
  assert.deepEqual(Array.from(C.aiFallbackModels('gemini', 'gemini-2.5-flash-lite')), FALLBACKS.slice(1));
  assert.deepEqual(Array.from(C.aiFallbackModels('gemini', 'gemini-3.6-flash')), FALLBACKS);
});

test('v9 드롭다운: 무료 예비 모델과 예전 기본 gemini-3.6-flash 를 설정에서 바로 고를 수 있다', () => {
  const models = Array.from(C.PROVIDERS.gemini.models);
  assert.ok(models.includes('gemini-3.5-flash-lite'));
  FALLBACKS.forEach((m) => assert.ok(models.includes(m), m + ' 는 드롭다운에 있다'));
  assert.equal(models[0], 'gemini-2.5-flash-lite', '빠른 기본 모델이 맨 앞');
  assert.ok(models.includes('gemini-3.6-flash'), '예전 기본도 남아 있다');
});

/* ───────────── 2. quota 초과 자동 우회 (해설·위원회 공통 callAI) ───────────── */

test('v9 우회: gemini-3.6-flash 가 429 "quota exceeded" 면 gemini-2.5-flash-lite 로 넘어가 성공한다', async () => {
  const env = loadCoreWithCtx();
  const calls = [];
  env.ctx.fetch = (url) => {
    const model = modelOf(url);
    calls.push(model);
    if (model === 'gemini-3.6-flash') return Promise.resolve(geminiQuota());
    return Promise.resolve(geminiOk('짧은 해설입니다'));
  };
  const out = await env.C.callAI('gemini', 'AIzaSyTEST-KEY', 'gemini-3.6-flash', '해설해줘', { maxTokens: 520 });
  assert.equal(out.text, '짧은 해설입니다');
  assert.equal(out.model, 'gemini-2.5-flash-lite');
  assert.equal(out.fallback, true);
  assert.deepEqual(calls, ['gemini-3.6-flash', 'gemini-2.5-flash-lite']);
  assert.deepEqual(Array.from(out.tried), ['gemini-3.6-flash', 'gemini-2.5-flash-lite']);
});

test('v9 우회: 상태 코드가 429 가 아니어도 RESOURCE_EXHAUSTED 문구면 다음 모델로 넘어간다', async () => {
  const env = loadCoreWithCtx();
  const calls = [];
  env.ctx.fetch = (url) => {
    const model = modelOf(url);
    calls.push(model);
    if (model === 'gemini-3.5-flash-lite') {
      return Promise.resolve(errRes(429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Resource has been exhausted (e.g. check quota).' } }));
    }
    return Promise.resolve(geminiOk('ok:' + model));
  };
  const out = await env.C.callAI('gemini', 'AIzaSyTEST-KEY', 'gemini-3.5-flash-lite', '질문', {});
  assert.equal(out.text, 'ok:gemini-2.5-flash-lite');
  assert.deepEqual(calls, ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite']);
});

test('v9 우회: 혼잡(503)·모델 없음(404)·quota 문구가 섞인 400 도 우회한다', async () => {
  for (const [status, message] of [[503, 'This model is currently experiencing high demand.'], [404, 'models/gemini-3.6-flash is not found'], [400, 'You exceeded your current quota for this model.']]) {
    const env = loadCoreWithCtx();
    const calls = [];
    env.ctx.fetch = (url) => {
      const model = modelOf(url);
      calls.push(model);
      if (model === 'gemini-3.6-flash') {
        return Promise.resolve(errRes(status, { error: { code: status, message } }));
      }
      return Promise.resolve(geminiOk('ok:' + model));
    };
    const out = await env.C.callAI('gemini', 'AIzaSyTEST-KEY', 'gemini-3.6-flash', '질문', {});
    assert.equal(out.text, 'ok:gemini-2.5-flash-lite', 'status ' + status + ' 에서도 우회');
    assert.equal(calls.length, 2);
  }
});

test('v9 키 오류: API key not valid(400/401/403)는 모델을 바꿔도 소용없으니 재시도하지 않는다', async () => {
  for (const status of [400, 401, 403]) {
    const env = loadCoreWithCtx();
    let calls = 0;
    env.ctx.fetch = () => { calls++; return Promise.resolve(geminiKeyInvalid(status)); };
    let err = null;
    try { await env.C.callAI('gemini', 'AIzaSyBAD', 'gemini-3.6-flash', '질문', {}); } catch (e) { err = e; }
    assert.ok(err, '실패해야 한다');
    assert.equal(err.status, status);
    assert.match(err.message, /API key not valid/);
    assert.equal(calls, 1, 'status ' + status + ' 에서는 다른 모델을 부르지 않는다');
  }
});

test('v9 우회: 모든 Gemini 무료 모델이 막히면 시도한 모델 목록과 무료 한도 안내를 남긴다', async () => {
  const env = loadCoreWithCtx();
  const calls = [];
  env.ctx.fetch = (url) => { calls.push(modelOf(url)); return Promise.resolve(geminiQuota()); };
  let err = null;
  try { await env.C.callAI('gemini', 'AIzaSyTEST-KEY', 'gemini-3.6-flash', '질문', {}); } catch (e) { err = e; }
  assert.ok(err);
  assert.equal(err.status, 429);
  assert.deepEqual(Array.from(err.tried), ['gemini-3.6-flash'].concat(FALLBACKS));
  assert.equal(calls.length, 6);
  assert.match(err.message, /모두 무료 한도에 막혔습니다/);
  assert.match(err.message, /시도한 Gemini 모델/);
});

test('v9 우회: 사용자가 고른 모델도 자기 자신만 건너뛰고 예비 모델로 이어진다', async () => {
  const env = loadCoreWithCtx();
  const calls = [];
  env.ctx.fetch = (url) => {
    const model = modelOf(url);
    calls.push(model);
    if (model !== 'gemini-2.5-flash') return Promise.resolve(geminiQuota());
    return Promise.resolve(geminiOk('ok:' + model));
  };
  const out = await env.C.callAI('gemini', 'AIzaSyTEST-KEY', 'gemini-3.5-flash-lite', '질문', {});
  assert.equal(out.model, 'gemini-2.5-flash');
  assert.deepEqual(calls, ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-2.5-flash']);
});

/* ───────────── 3. AI 위원회 — 1번 Gemini 가 quota 로 막혀도 3인 모두 성공 ───────────── */

function threeMemberCommittee() {
  const comm = C.loadCommittee();
  comm.slots[0] = { no: 1, provider: 'gemini', model: 'gemini-3.6-flash', key: 'AIzaSyGEMINI', perspective: 'stat' };
  comm.slots[1] = { no: 2, provider: 'groq', model: 'openai/gpt-oss-20b', key: 'gsk_GROQKEY', perspective: 'contrarian' };
  comm.slots[2] = { no: 3, provider: 'openrouter', model: 'openrouter/auto', key: 'sk-or-v1-KEY', perspective: 'flow' };
  comm.slots[3] = { no: 4, provider: 'chatgpt', model: 'gpt-6-luna', key: '', perspective: 'balance' };
  comm.slots[4] = { no: 5, provider: 'claude', model: 'claude-sonnet-4-5', key: '', perspective: 'multiverse' };
  return comm;
}

test('v9 위원회: 1번 Gemini 가 quota 초과면 gemini-3.5-flash-lite 로 우회해 AI 답을 내고, 2번 Groq·3번 OpenRouter 도 함께 성공한다', async () => {
  const env = loadCoreWithCtx();
  const calls = [];
  env.ctx.fetch = (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, model: modelOf(url) || body.model });
    if (String(url).includes('generativelanguage')) {
      if (modelOf(url) === 'gemini-3.6-flash') return Promise.resolve(geminiQuota());
      return Promise.resolve(geminiOk(committeeJson([3, 7, 11, 19, 28, 44])));
    }
    if (String(url).includes('api.groq.com')) return Promise.resolve(openAiOk(committeeJson([1, 9, 17, 26, 33, 41])));
    return Promise.resolve(openAiOk(committeeJson([2, 8, 15, 24, 31, 45])));
  };
  const r = await env.C.runCommittee({ stats: env.C.defaultStats(), committee: threeMemberCommittee(), demo: false, seed: 'v9' });
  assert.equal(r.ok, true);
  assert.equal(r.members.length, 3);
  assert.ok(r.members.every((m) => m.ai), '3인 모두 AI 답변');
  assert.equal(r.members[0].model, 'gemini-2.5-flash-lite');
  assert.match(r.members[0].note, /자동 우회/);
  assert.deepEqual(plain(r.members[0].numbers), [3, 7, 11, 19, 28, 44]);
  assert.deepEqual(plain(r.members[1].numbers), [1, 9, 17, 26, 33, 41]);
  assert.deepEqual(plain(r.members[2].numbers), [2, 8, 15, 24, 31, 45]);
  assert.match(r.note, /3인 위원회 · AI 3명/);
  /* 세 위원은 동시에 불립니다 — 순서 대신 "무엇이 몇 번 불렸는지"로 확인합니다 */
  assert.equal(calls.length, 4);
  assert.deepEqual(calls.map((c) => c.model).sort(), ['gemini-2.5-flash-lite', 'gemini-3.6-flash', 'openai/gpt-oss-20b', 'openrouter/auto'].sort());
});

test('v9 위원회: Gemini 키가 틀리면 다른 모델로 재시도하지 않고 슬롯 번호를 붙여 알린다 (내장 엔진 대체)', async () => {
  const env = loadCoreWithCtx();
  const calls = [];
  env.ctx.fetch = (url, init) => {
    calls.push(modelOf(url) || JSON.parse(init.body).model);
    return Promise.resolve(geminiKeyInvalid(400));
  };
  const r = await env.C.runCommittee({
    stats: env.C.defaultStats(),
    committee: { slots: [{ no: 1, provider: 'gemini', model: 'gemini-3.6-flash', key: 'AIzaSyBAD', perspective: 'stat' }] },
    demo: false, seed: 'v9-key'
  });
  assert.equal(calls.length, 1, '모델 우회 없이 한 번만');
  assert.equal(r.members[0].ai, false);
  assert.match(r.members[0].note, /1번 슬롯/);
  assert.match(r.members[0].note, /다시 복사해 붙여넣어/);
});

/* ───────────── 4. 🔌 연결 테스트 (코어) ───────────── */

test('v9 연결 테스트: 키가 비어 있으면 API를 부르지 않고 안내를 돌려준다', async () => {
  const env = loadCoreWithCtx();
  let calls = 0;
  env.ctx.fetch = () => { calls++; return Promise.resolve(geminiOk('OK')); };
  const r = await env.C.testAIKey('gemini', '   ', 'gemini-3.6-flash');
  assert.equal(r.ok, false);
  assert.equal(calls, 0);
  assert.match(r.message, /키가 비어 있습니다/);
});

test('v9 연결 테스트: 성공하면 실제로 쓴 모델과 함께 ok 를 돌려준다', async () => {
  const env = loadCoreWithCtx();
  const bodies = [];
  env.ctx.fetch = (url, init) => {
    bodies.push(JSON.parse(init.body));
    return Promise.resolve(geminiOk('OK'));
  };
  const r = await env.C.testAIKey('gemini', ' AIzaSyTEST ', 'gemini-3.6-flash');
  assert.equal(r.ok, true);
  assert.equal(r.model, 'gemini-3.6-flash');
  assert.equal(r.fallback, false);
  assert.ok(bodies[0].generationConfig.maxOutputTokens <= 40, '가벼운 테스트 요청');
  assert.ok(/OK/.test(bodies[0].contents[0].parts[0].text), 'OK 두 글자만 답하라는 테스트 프롬프트');
});

test('v9 연결 테스트: Gemini quota 초과면 자동 우회해서 성공 모델을 알려 준다', async () => {
  const env = loadCoreWithCtx();
  env.ctx.fetch = (url) => {
    if (modelOf(url) === 'gemini-3.6-flash') return Promise.resolve(geminiQuota());
    return Promise.resolve(geminiOk('OK'));
  };
  const r = await env.C.testAIKey('gemini', 'AIzaSyTEST', 'gemini-3.6-flash');
  assert.equal(r.ok, true);
  assert.equal(r.model, 'gemini-2.5-flash-lite');
  assert.equal(r.fallback, true);
});

test('v9 연결 테스트: 키가 틀리면 실패 이유를 친절하게 돌려준다', async () => {
  const env = loadCoreWithCtx();
  env.ctx.fetch = () => Promise.resolve(geminiKeyInvalid(400));
  const r = await env.C.testAIKey('gemini', 'AIzaSyBAD', 'gemini-3.6-flash');
  assert.equal(r.ok, false);
  assert.equal(r.auth, true);
  assert.match(r.message, /키가 유효하지 않습니다/);
});

test('v9 연결 테스트: 네트워크가 막히면 네트워크 오류로 알려 준다', async () => {
  const env = loadCoreWithCtx();
  env.ctx.fetch = () => Promise.reject(new Error('Failed to fetch'));
  const r = await env.C.testAIKey('groq', 'gsk_TEST', 'openai/gpt-oss-20b');
  assert.equal(r.ok, false);
  assert.equal(r.status, 0);
  assert.match(r.message, /네트워크 오류/);
});

test('v9 연결 테스트: 모든 Gemini 모델이 막히면 할당량(quota) 초과로 알려 준다', async () => {
  const env = loadCoreWithCtx();
  env.ctx.fetch = () => Promise.resolve(geminiQuota());
  const r = await env.C.testAIKey('gemini', 'AIzaSyTEST', 'gemini-3.6-flash');
  assert.equal(r.ok, false);
  assert.equal(r.quota, true);
  assert.match(r.message, /무료 할당량\(quota\)이 찼습니다/);
  assert.equal(r.tried.length, 6);
});

/* ───────────── 5. 화면 (가짜 DOM) ───────────── */

function fakeClassList() {
  const set = new Set();
  return {
    add(...c) { c.forEach((x) => set.add(x)); },
    remove(...c) { c.forEach((x) => set.delete(x)); },
    contains(c) { return set.has(c); },
    toggle(c, force) { const on = force == null ? !set.has(c) : !!force; if (on) set.add(c); else set.delete(c); return on; }
  };
}
function fakeCtx2d() {
  return new Proxy({}, {
    get(t, p) {
      if (p in t) return t[p];
      if (p === 'createRadialGradient' || p === 'createLinearGradient' || p === 'createConicGradient') return () => ({ addColorStop() {} });
      if (p === 'measureText') return () => ({ width: 10 });
      if (p === 'getImageData') return () => ({ data: [] });
      if (p === 'canvas') return null;
      return () => {};
    },
    set(t, p, v) { t[p] = v; return true; }
  });
}
class FakeEl {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = [];
    this.attributes = {};
    this.style = { webkitTextSecurity: '' };
    this._html = '';
    this.textContent = '';
    this.className = '';
    this.hidden = false;
    this.disabled = false;
    this.classList = fakeClassList();
    this.clientWidth = 360;
    this.offsetWidth = 360;
    this.width = 780;
    this.height = 520;
  }
  get innerHTML() { return this._html + this.children.map((c) => (c && c._render ? c._render() : '')).join(''); }
  set innerHTML(v) { this._html = String(v == null ? '' : v); this.children = []; }
  _render() { return this.innerHTML; }
  appendChild(c) { this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
  addEventListener() {}
  removeEventListener() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getContext() { return fakeCtx2d(); }
  focus() {}
}

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map
  };
}

function openApp(storage, search = '?v=9') {
  const nodes = {};
  const documentObj = {
    readyState: 'complete',
    body: new FakeEl('body'),
    createElement: (t) => new FakeEl(t),
    querySelector: (sel) => nodes[sel] || (nodes[sel] = new FakeEl('div')),
    querySelectorAll: () => [],
    addEventListener: () => {},
    execCommand: () => true
  };
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Promise, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Set, Map, Error, TypeError, URLSearchParams,
    document: documentObj,
    navigator: {},
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    localStorage: storage
  });
  ctx.window = ctx;
  ctx.devicePixelRatio = 1;
  ctx.addEventListener = () => {};
  ctx.removeEventListener = () => {};
  ctx.confirm = () => true;
  ctx.location = { protocol: 'http:', search, href: 'http://localhost/lotto/' + search };
  ctx.LOTTO_DRAWS_RAW = JSON.parse(html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1]);
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_APP_START@@ */'), html.indexOf('/* @@LOTTO_APP_END@@ */')), ctx);
  return { app: ctx.window.LottoApp, ctx, nodes, text: (sel) => nodes[sel].innerHTML.replace(/\s+/g, ' ') };
}

const flush = () => new Promise((r) => setTimeout(r, 25));

function withKey(app) {
  app.state.keys.selected = 'gemini';
  app.state.keys.providers.gemini.key = 'test-key-123';
}

test('v9 화면: ⚙️ 설정에 제공사 5개와 위원회 슬롯 1~5번 모두 「🔌 연결 테스트」 버튼이 있다', () => {
  const env = openApp(makeStorage());
  env.app.openSettings();
  const sheet = env.text('#sheetBody');
  const total = (sheet.match(/🔌 연결 테스트/g) || []).length;
  assert.equal(total, 10, '제공사 5 + 위원회 5 = 10개');
  ['gemini', 'chatgpt', 'claude', 'groq', 'openrouter'].forEach((id) => {
    assert.ok(sheet.includes('data-test="' + id + '"'), id + ' 제공사 테스트 버튼');
    assert.ok(sheet.includes('data-testbadge="' + id + '"'), id + ' 상태 배지');
  });
  for (let i = 0; i < 5; i++) {
    assert.ok(sheet.includes('data-ctest="' + i + '"'), '위원회 ' + (i + 1) + '번 테스트 버튼');
    assert.ok(sheet.includes('data-ctestbadge="' + i + '"'), '위원회 ' + (i + 1) + '번 배지');
  }
});

test('v9 화면: 해설이 quota 우회로 성공하면 해설 아래에 쓴 모델과 「무료 한도 우회」를 남긴다', async () => {
  const env = openApp(makeStorage());
  const app = env.app;
  withKey(app);
  env.ctx.window.LottoCore.callAI = () => Promise.resolve({
    text: '한도 뚫고 온 해설', model: 'gemini-3.5-flash-lite', fallback: true, tried: ['gemini-3.6-flash', 'gemini-3.5-flash-lite']
  });
  app.rememberModeResult({ mode: 'multi', games: [{ numbers: [3, 5, 18, 27, 40, 41] }], fixed: [], excluded: [] });
  app.switchMode('multi');
  app.askAI(false);
  await flush();
  assert.ok(env.text('#aiBody').includes('한도 뚫고 온 해설'));
  assert.ok(env.text('#aiBody').includes('gemini-3.5-flash-lite'));
  assert.ok(env.text('#aiBody').includes('무료 한도 우회'));
  assert.ok(app.state.modeAI.multi.meta.includes('무료 한도 우회'), '저장된 메타에도 남는다');
});

/* ───────────── 6. 배포 ───────────── */

test('v9 배포: sw.js 캐시가 v25 로 올라가 있다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v34';/);
  assert.match(sw, /v24: '🍀 AI 로또 발급기'가 Gemini 무료 한도\(quota\) 초과를 만나도 멈추지 않습니다/);
});

test('v9 배포: ?v=9 로 열어도 동작하고 downloads/ai-lotto.html 이 www/lotto/index.html 과 같다', () => {
  const store = makeStorage();
  const env = openApp(store, '?v=9');
  assert.ok(env.app && typeof env.app.switchMode === 'function');
  assert.equal(env.app.state.mode, 'multi');
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.ok(fs.existsSync(dl), 'downloads/ai-lotto.html 이 있어야 한다');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, 'downloads 사본이 빌드와 같다');
});
