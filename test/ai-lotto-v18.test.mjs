// test/ai-lotto-v18.test.mjs
// 🔌 AI 로또 v18 — 「등록된 키 순차 자동 페일오버 · 실패 사유 표시」
//   ① 첫 키가 할당량(429)·키 오류·시간 초과로 막혀도 다음 키로 자동 전환해 조율이 성공한다
//   ② 어느 키에서 성공했는지(제공사·모델·키 출처)가 tuned·HUD·결과 카드에 그대로 남는다
//   ③ 모든 키가 막혔을 때만 내장 프랙탈로 폴백하고, 키별 사유를 요약해 tuned.error 에 남긴다
//   ④ 추론 모델이 JSON 앞뒤에 말을 붙여도 parseTuneText 가 건져 낸다
//   ⑤ 한 키 28초 · 토큰 1400 · 전체 60초, sw.js 캐시 v33 · ?v=18
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const HTML_PATH = path.join(REPO_ROOT, 'www', 'lotto', 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');
const body = fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'body.html'), 'utf8');
const css = fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'style.css'), 'utf8');
const rawDraws = JSON.parse(html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1]);
const plain = (v) => JSON.parse(JSON.stringify(v));

function loadCore() {
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout
  });
  ctx.window = ctx;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(JSON.stringify(rawDraws));
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  return ctx.window.LottoCore;
}
const C = loadCore();
const STATS = C.defaultStats();

function freqBrief(seed = 'v18') {
  const r = C.runFrequency({ stats: STATS, hz: 369, seed });
  return C.buildTuneBrief('freq', r, { stats: STATS });
}
function quotaErr() {
  return { status: 429, message: '요청 한도를 넘었습니다.', detail: 'You exceeded your current quota (RESOURCE_EXHAUSTED)' };
}
function authErr() {
  return { status: 401, message: 'Invalid API key', detail: 'API key not valid' };
}
function okText(nums = [4, 11, 19, 26, 33, 41], model = 'mock-model', provider = 'groq') {
  return {
    text: JSON.stringify({ numbers: nums, report: '프랙탈 3층 파동이 겹친 자리에서 잡았습니다 🌌', tune: { layer: '중주기' } }),
    model, provider
  };
}

/* ───────────── 1. 순차 자동 페일오버 (core) ───────────── */

test('v18 페일오버: 1번 키 할당량 초과 → 2번 키로 자동 전환해 AI 조율이 성공한다', async () => {
  const brief = freqBrief('v18-failover');
  const order = [];
  const tuned = await C.orchestrateTuneMulti(brief, [
    {
      keyInfo: { id: 'gemini', model: 'gemini-3.5-flash-lite', source: '⚙️ 설정', label: 'Gemini', index: 1 },
      call: async () => { order.push('gemini'); throw quotaErr(); }
    },
    {
      keyInfo: { id: 'groq', model: 'openai/gpt-oss-20b', source: '⚙️ 설정', label: 'Groq', index: 2 },
      call: async () => { order.push('groq'); return okText(); }
    }
  ], { timeout: 500 });

  assert.deepEqual(order, ['gemini', 'groq'], '앞 키가 실패해야 다음 키를 부른다');
  assert.equal(tuned.source, 'ai');
  assert.equal(tuned.numbers.length, 6);
  assert.equal(tuned.provider, 'groq');
  assert.equal(tuned.model, 'mock-model');
  assert.equal(tuned.keySource, '⚙️ 설정');
  assert.equal(tuned.keyInfo.id, 'groq', '성공한 키의 id');
  assert.equal(tuned.keyInfo.model, 'mock-model');
  assert.equal(tuned.keyInfo.source, '⚙️ 설정');
  assert.equal(tuned.keyIndex, 2, '2번째 키에서 성공');
  assert.equal(tuned.keyTotal, 2);
  assert.equal(tuned.keysTried, 2);
  assert.equal(tuned.failures.length, 1, '앞서 막힌 키 하나');
  assert.equal(tuned.failures[0].label, 'Gemini');
  assert.equal(tuned.failures[0].reason, '할당량 초과');
  assert.ok(tuned.route.includes('🔌 Groq'), tuned.route);
  assert.ok(tuned.route.includes('mock-model'), tuned.route);
  assert.ok(tuned.route.includes('다음 키에서 성공'), tuned.route);
  assert.ok(C.tuneLabel(tuned).includes('AI 실시간 조율'));
  assert.equal(tuned.error, undefined, '성공이면 실패 사유 없음');
});

test('v18 페일오버: 키 오류 · 응답 해석 실패도 다음 키로 넘어가고 성공하면 사유가 남지 않는다', async () => {
  const brief = freqBrief('v18-failover-2');
  const calls = [];
  const tuned = await C.orchestrateTuneMulti(brief, [
    { keyInfo: { id: 'gemini', label: 'Gemini', source: '⚙️ 설정', index: 1 }, call: async () => { calls.push(1); throw authErr(); } },
    { keyInfo: { id: 'claude', label: 'Claude', source: '🏛️ 위원회 1번 슬롯', model: 'claude-haiku-4-5', index: 2 }, call: async () => { calls.push(2); return { text: '죄송합니다. 도와드릴 수 없습니다.' }; } },
    { keyInfo: { id: 'groq', label: 'Groq', source: '🏛️ 위원회 2번 슬롯', model: 'openai/gpt-oss-20b', index: 3 }, call: async () => { calls.push(3); return okText([3, 9, 14, 22, 30, 45], 'openai/gpt-oss-20b', 'groq'); } }
  ], { timeout: 500 });

  assert.deepEqual(calls, [1, 2, 3], '세 키를 순서대로');
  assert.equal(tuned.source, 'ai');
  assert.equal(tuned.keyIndex, 3);
  assert.equal(tuned.keysTried, 3);
  assert.deepEqual(plain(tuned.failures.map((f) => f.reason)), ['API 키 오류', '응답 해석 실패']);
  assert.ok(tuned.keySource.includes('위원회 2번'), tuned.keySource);
});

test('v18 페일오버: 시간 초과난 키를 건너뛰고 다음 키에서 성공한다', async () => {
  const brief = freqBrief('v18-timeout');
  const tuned = await C.orchestrateTuneMulti(brief, [
    { keyInfo: { id: 'gemini', label: 'Gemini', index: 1 }, call: () => new Promise(() => {}) },
    { keyInfo: { id: 'groq', label: 'Groq', index: 2 }, call: async () => okText() }
  ], { timeout: 30 });

  assert.equal(tuned.source, 'ai');
  assert.equal(tuned.failures[0].reason, '시간 초과');
  assert.equal(tuned.keyIndex, 2);
});

test('v18 페일오버: 모든 키가 실패해야 내장 프랙탈로 — tuned.error 에 키별 사유가 요약된다', async () => {
  const brief = freqBrief('v18-allfail');
  const tuned = await C.orchestrateTuneMulti(brief, [
    { keyInfo: { id: 'gemini', label: 'Gemini', model: 'gemini-3.5-flash-lite', source: '⚙️ 설정', index: 1 }, call: async () => { throw quotaErr(); } },
    { keyInfo: { id: 'groq', label: 'Groq', model: 'openai/gpt-oss-20b', source: '⚙️ 설정', index: 2 }, call: async () => { throw authErr(); } },
    { keyInfo: { id: 'openrouter', label: 'OpenRouter', source: '🏛️ 위원회 1번 슬롯', index: 3 }, call: async () => ({ text: '번호를 못 골랐어요' }) }
  ], { timeout: 500 });

  assert.equal(tuned.source, 'builtin');
  assert.equal(tuned.numbers.length, 6, '폴백도 6개는 채운다');
  assert.equal(tuned.attempted, true);
  assert.equal(tuned.failures.length, 3);
  assert.match(tuned.error, /Gemini: 할당량 초과/);
  assert.match(tuned.error, /Groq: API 키 오류/);
  assert.match(tuned.error, /OpenRouter: 응답 해석 실패/);
  assert.ok(C.tuneLabel(tuned).includes('내장 프랙탈 엔진'));
  assert.ok(C.tuneLabel(tuned).includes('폴백'));
  const detail = C.tuneRouteDetail(tuned);
  assert.ok(detail.includes('AI 키 3개를 차례로 시도'), detail);
  assert.ok(detail.includes('내장 프랙탈 폴백'), detail);
});

test('v18 키 없음: AI 실패가 아니라 조용히 내장 엔진 (사유를 붙이지 않는다)', async () => {
  const brief = freqBrief('v18-nokey');
  const tuned = await C.orchestrateTuneMulti(brief, [], {});
  assert.equal(tuned.source, 'builtin');
  assert.equal(tuned.numbers.length, 6);
  assert.ok(!tuned.error, '키가 없을 뿐이지 실패가 아니다');
  assert.ok(!tuned.attempted);
  assert.ok(C.tuneRouteDetail(tuned).includes('내장 프랙탈 엔진'), C.tuneRouteDetail(tuned));
});

test('v18 페일오버: 진행 상황(onAttempt)과 전체 상한(budget)이 다음 키 시도를 통제한다', async () => {
  const brief = freqBrief('v18-budget');
  const seen = [];
  const tuned = await C.orchestrateTuneMulti(brief, [
    { keyInfo: { id: 'gemini', label: 'Gemini', index: 1 }, call: async () => { throw quotaErr(); } },
    { keyInfo: { id: 'groq', label: 'Groq', index: 2 }, call: async () => okText() }
  ], {
    timeout: 500,
    onAttempt: (info, failures) => seen.push({ index: info.index, total: info.total, label: info.label, failed: failures.length })
  });
  assert.deepEqual(seen, [
    { index: 1, total: 2, label: 'Gemini', failed: 0 },
    { index: 2, total: 2, label: 'Groq', failed: 1 }
  ]);
  assert.equal(tuned.source, 'ai');

  /* 남은 시간이 최소치보다 적으면 더 부르지 않고 폴백 (전체 상한) */
  let called = 0;
  const late = await C.orchestrateTuneMulti(brief, [
    { keyInfo: { id: 'gemini', label: 'Gemini', index: 1 }, call: () => { called++; return new Promise(() => {}); } },
    { keyInfo: { id: 'groq', label: 'Groq', index: 2 }, call: async () => { called++; return okText(); } }
  ], { timeout: 400, budget: 200 });
  assert.equal(late.source, 'builtin');
  assert.equal(called, 1, '상한을 넘기면 다음 키는 부르지 않는다');
  assert.match(late.error, /Gemini: 시간 초과/);
});

/* ───────────── 2. 추론 모델 응답 파싱 ───────────── */

test('v18 파싱: 추론 모델이 JSON 앞뒤에 말을 붙여도 중괄호 덩어리를 찾아낸다', () => {
  const brief = freqBrief('v18-parse');
  const reasoning = '먼저 대주기 성분이 강한 것을 확인했습니다. 후보를 정리하면\n' +
    '{"numbers":[4,11,19,26,33,41],"report":"추론 끝에 잡았습니다","tune":{"layer":"대주기","phase":0.42}}\n' +
    '이 번호가 가장 자연스럽습니다.';
  const r = C.parseTuneText(reasoning, brief);
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(plain(r.numbers), [4, 11, 19, 26, 33, 41]);
  assert.ok(r.report.includes('추론'));
  assert.equal(r.tune.layer, '대주기');

  /* 문자열 안의 중괄호·따옴표가 섞여도 짝이 맞는 덩어리만 고른다 */
  const mixed = '설명: "{중괄호}" 와 \'작은따옴표\' 뒤에 본문 → ' +
    "{'numbers':[2,8,15,23,31,44],'report':'따옴표 복구'}";
  const m = C.parseTuneText(mixed, brief);
  assert.equal(m.ok, true, m.reason);
  assert.deepEqual(plain(m.numbers), [2, 8, 15, 23, 31, 44]);

  /* 1:1 공명은 JSON 이 깨져도 "6 → 21" 짝 표기를 건진다 */
  const pairBrief = C.buildTuneBrief('pair', C.runPair({ stats: STATS, seed: 'v18-parse-pair' }), { stats: STATS });
  const pr = C.parseTuneText('짝은 이렇게 잡았습니다: ' + pairBrief.sources[0] + ' → ' + pairBrief.sourcesBrief[0].candidates[1].to, pairBrief);
  assert.equal(pr.ok, true, pr.reason);
  assert.equal(pr.pairs.length, 1);
  assert.equal(pr.pairs[0].from, pairBrief.sources[0]);
});

/* ───────────── 3. 시간·토큰 여유 ───────────── */

test('v18 여유: 한 키 28초 · 토큰 1400 · 전체 60초 · 연결 테스트 18초', () => {
  assert.equal(C.TUNE_TIMEOUT_MS, 28000);
  assert.equal(C.TUNE_MAX_TOKENS, 1400);
  assert.equal(C.TUNE_TOTAL_BUDGET_MS, 60000);
  assert.equal(C.TUNE_MIN_ATTEMPT_MS, 2500);
  assert.equal(C.AI_TEST_TIMEOUT_MS, 18000);
});

/* ───────────── 3-B. AQ. 새 형식 Gemini 키 (AI Studio · Vertex express 양쪽) ───────────── */

function loadCoreWithCtx() {
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout, AbortController
  });
  ctx.window = ctx;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(JSON.stringify(rawDraws));
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  return { C: ctx.window.LottoCore, ctx };
}
const studioRejectTokenType = () => ({
  ok: false, status: 401,
  text: () => Promise.resolve(JSON.stringify({
    error: {
      code: 401, message: 'API key not valid. Please pass a valid API key.', status: 'UNAUTHENTICATED',
      details: [{ reason: 'ACCESS_TOKEN_TYPE_UNSUPPORTED' }]
    }
  }))
});
const geminiBodyOk = (text = 'OK') => ({
  ok: true, status: 200,
  text: () => Promise.resolve(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }))
});

test('v18 AQ. 키: AI Studio 주소를 먼저, 인증이 막힐 때만 aiplatform(Vertex express) 주소로 role:"user" 와 함께 넘어간다', () => {
  const vars = C.aiRequestVariants('gemini', 'gemini-2.5-flash-lite', 'AQ.Ab8TESTKEY', '안녕', 24);
  assert.equal(vars.length, 2, 'AQ. 키는 두 주소를 준비');
  assert.ok(vars[0].url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key='), vars[0].url);
  assert.equal(vars[0].host, 'studio');
  assert.ok(vars[1].url.startsWith('https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash-lite:generateContent?key='), vars[1].url);
  assert.equal(vars[1].host, 'vertex');
  /* 두 주소 모두 contents[0].role = "user" 를 반드시 넣는다 (Vertex 요구) */
  const studioBody = JSON.parse(vars[0].init.body);
  const vertexBody = JSON.parse(vars[1].init.body);
  assert.equal(studioBody.contents[0].role, 'user');
  assert.equal(vertexBody.contents[0].role, 'user');
  assert.equal(vertexBody.contents[0].parts[0].text, '안녕');
  assert.ok(vertexBody.generationConfig.maxOutputTokens >= 24);

  /* AIza(예전) 키는 Studio 한 곳만 — 쓸데없는 aiplatform 호출을 만들지 않는다 */
  const aiza = C.aiRequestVariants('gemini', 'gemini-2.5-flash-lite', 'AIzaSyTEST', '안녕', 24);
  assert.equal(aiza.length, 1);
  assert.equal(C.isGoogleAuthKey('AQ.x'), true);
  assert.equal(C.isGoogleAuthKey('AIzaSyTEST'), false);
  const vertexOnly = C.vertexExpressRequest('gemini-2.5-flash', 'AQ.KEY', '질문', 40);
  assert.ok(vertexOnly.url.startsWith(C.VERTEX_EXPRESS_ENDPOINT));
  assert.ok(vertexOnly.url.includes('?key=AQ.KEY'));
});

test('v18 AQ. 키: Studio 가 ACCESS_TOKEN_TYPE_UNSUPPORTED 로 막히면 aiplatform 으로 자동 성공한다', async () => {
  const env = loadCoreWithCtx();
  const calls = [];
  env.ctx.fetch = (url) => {
    calls.push(String(url));
    if (String(url).includes('generativelanguage')) return Promise.resolve(studioRejectTokenType());
    return Promise.resolve(geminiBodyOk('OK'));
  };
  const out = await env.C.callAI('gemini', 'AQ.Ab8TESTKEY', 'gemini-2.5-flash-lite', '안녕', { maxTokens: 24 });
  assert.equal(out.text, 'OK');
  assert.equal(out.host, 'vertex');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes('generativelanguage.googleapis.com'));
  assert.ok(calls[1].includes('aiplatform.googleapis.com/v1/publishers/google/models/'));
});

test('v18 AQ. 키: Studio 에서 바로 되면 aiplatform 은 부르지 않는다', async () => {
  const env = loadCoreWithCtx();
  const calls = [];
  env.ctx.fetch = (url) => { calls.push(String(url)); return Promise.resolve(geminiBodyOk('OK')); };
  const out = await env.C.callAI('gemini', 'AQ.Ab8TESTKEY', 'gemini-2.5-flash-lite', '안녕', { maxTokens: 24 });
  assert.equal(out.text, 'OK');
  assert.equal(out.host, 'studio');
  assert.equal(calls.length, 1, 'Studio 성공이면 vertex 주소는 쓰지 않는다');
});

test('v18 AQ. 키 오류: "이 API 에 연결되지 않음"은 새 키를 만들라는 안내로 바뀐다', async () => {
  const env = loadCoreWithCtx();
  env.ctx.fetch = () => Promise.resolve(studioRejectTokenType());
  const r = await env.C.testAIKey('gemini', 'AQ.Ab8TESTKEY', 'gemini-2.5-flash-lite', { timeout: 500 });
  assert.equal(r.ok, false);
  assert.match(r.message, /AI Studio\(aistudio\.google\.com\/apikey\)에서 새 키/);
  assert.doesNotMatch(r.message, /네트워크 오류/);
});

test('v18 우회: 응답 시간 초과(status 0)도 예비 모델로 넘어간다 — 전에는 12초에 그대로 실패했다', async () => {
  const env = loadCoreWithCtx();
  const calls = [];
  env.ctx.fetch = (url) => {
    const m = String(url).match(/\/models\/([^:]+):generateContent/);
    const model = m ? m[1] : '';
    calls.push(model);
    if (model === 'gemini-2.5-flash-lite') {
      return Promise.reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
    }
    return Promise.resolve(geminiBodyOk('OK'));
  };
  const out = await env.C.callAI('gemini', 'AIzaSyTEST-KEY', 'gemini-2.5-flash-lite', '안녕', { maxTokens: 24 });
  assert.equal(out.text, 'OK');
  assert.equal(out.model, 'gemini-2.5-flash');
  assert.equal(out.fallback, true);
  assert.deepEqual(calls, ['gemini-2.5-flash-lite', 'gemini-2.5-flash']);
  assert.equal(C.aiTimeoutError({ status: 0, message: 'AI 응답이 늦어 시간 초과했습니다. 다시 시도해 주세요.' }), true);
  assert.equal(C.aiTimeoutError({ status: 0, message: '연결 실패 — Failed to fetch' }), false);
});

/* ───────────── 4. 화면 (실브라우저 대신 DOM 목) ───────────── */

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
  cloneNode() { const c = new FakeEl(this.tagName.toLowerCase()); c.clientWidth = this.clientWidth; c.width = this.width; c.height = this.height; return c; }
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
/* 실제 API 대신 — gemini 는 429, groq 는 200 등 정해진 응답을 돌려준다 */
function fakeResponse(status, bodyObj) {
  const text = typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj);
  return { ok: status >= 200 && status < 300, status, text: async () => text };
}
function fakeFetch(routes, log) {
  return function (url) {
    const u = String(url);
    log.push(u);
    for (const r of routes) if (u.indexOf(r.match) >= 0) return Promise.resolve(fakeResponse(r.status, r.body));
    return Promise.resolve(fakeResponse(404, { error: { message: 'no route' } }));
  };
}
function openApp(storage, search = '?v=18', extra = {}) {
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
  const ctx = vm.createContext(Object.assign({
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
  }, extra));
  ctx.window = ctx;
  ctx.devicePixelRatio = 1;
  ctx.addEventListener = () => {};
  ctx.removeEventListener = () => {};
  ctx.confirm = () => true;
  ctx.location = { protocol: 'http:', search, href: 'http://localhost/lotto/' + search };
  ctx.LOTTO_DRAWS_RAW = JSON.parse(JSON.stringify(rawDraws));
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_APP_START@@ */'), html.indexOf('/* @@LOTTO_APP_END@@ */')), ctx);
  return { app: ctx.window.LottoApp, ctx, nodes, text: (sel) => nodes[sel].innerHTML.replace(/\s+/g, ' ') };
}
/* 설정 키 2개 — Gemini(1번) · Groq(2번) */
function withTwoKeys(env) {
  env.app.state.keys = {
    selected: 'gemini',
    providers: {
      gemini: { key: 'AIzaFAKEKEY', model: 'gemini-3.5-flash-lite' },
      groq: { key: 'gsk_fakekey', model: 'openai/gpt-oss-20b' },
      chatgpt: { key: '', model: '' }, claude: { key: '', model: '' }, openrouter: { key: '', model: '' }
    }
  };
  env.app.state.committee = { slots: [] };
  return env;
}

test('v18 화면: 1번 키가 할당량 초과여도 2번 키로 조율하고, HUD·결과 카드에 어느 키였는지 남는다', async () => {
  const log = [];
  const env = openApp(makeStorage(), '?v=18', {
    fetch: fakeFetch([
      { match: 'generativelanguage.googleapis.com', status: 429, body: { error: { code: 429, message: 'You exceeded your current quota', status: 'RESOURCE_EXHAUSTED' } } },
      { match: 'api.groq.com', status: 200, body: { choices: [{ message: { content: JSON.stringify({ numbers: [4, 11, 19, 26, 33, 41], report: 'Groq 가 프랙탈 파동을 잡았습니다', tune: { layer: '중주기' } }) } }] } }
    ], log)
  });
  withTwoKeys(env);
  const { app, nodes } = env;
  assert.equal(app.state.mode, 'freq', '?v=18 은 프랙탈 조율 탭');
  const base = await app.issueTuned({ fixed: [], excluded: [], games: 1, stats: C.defaultStats(), hz: 369 });
  assert.ok(base && base.ok, '발급 성공');

  /* 두 제공사를 실제로 순서대로 불렀다 */
  assert.ok(log.length >= 2, 'fetch 호출 ' + log.length);
  assert.ok(log[0].includes('generativelanguage.googleapis.com'), '1번 키 Gemini 먼저');
  assert.ok(log[log.length - 1].includes('api.groq.com'), '마지막은 2번 키 Groq');

  const tuning = base.games[0] && base.tuning;
  assert.equal(tuning.source, 'ai');
  assert.equal(tuning.keyInfo.id, 'groq');
  assert.ok(tuning.route.includes('🔌 Groq'), tuning.route);

  const hudText = nodes['#tuneHudText'].textContent;
  assert.ok(hudText.includes('AI 실시간 조율'), hudText);
  const hudRoute = nodes['#tuneHudRoute'];
  assert.equal(hudRoute.hidden, false, 'HUD 아래 조율 경로 줄');
  assert.ok(hudRoute.textContent.includes('🔌 Groq'), hudRoute.textContent);
  assert.ok(hudRoute.textContent.includes('openai/gpt-oss-20b'), hudRoute.textContent);
  assert.ok(hudRoute.textContent.includes('다음 키에서 성공'), hudRoute.textContent);

  const card = env.text('#resultBody');
  assert.ok(card.includes('AI 실시간 조율'), card.slice(0, 200));
  assert.ok(card.includes('Groq'), '카드에 성공한 제공사');
  assert.ok(card.includes('openai/gpt-oss-20b'), '카드에 실제 모델');
  assert.ok(card.includes('Gemini: 할당량 초과'), '앞선 키의 실패 사유도 카드에');
  assert.ok(nodes['#resultMeta'].textContent.includes('AI 조율 (openai/gpt-oss-20b)'), nodes['#resultMeta'].textContent);

  /* 저장된 결과도 같은 경로를 되살린다 */
  const saved = env.ctx.window.LottoCore.modeResultsGet(app.state.modeResults, 'freq');
  assert.equal(saved.tuning.source, 'ai');
  assert.equal(saved.tuning.keyInfo.id, 'groq');
  assert.equal(saved.tuning.failures[0].reason, '할당량 초과');
  assert.ok(saved.tuning.route.includes('🔌 Groq'));

  /* 조율이 이미 AI 해설을 대신했으니 같은 키로 한 번 더 부르지 않는다 */
  const groqCalls = log.filter((u) => u.includes('api.groq.com')).length;
  assert.equal(groqCalls, 1, 'Groq 호출은 조율 1번뿐 (해설 중복 호출 없음)' + groqCalls);
});

test('v18 화면: 모든 키가 막히면 구체적 사유가 HUD·결과 카드에 뜨고 폴백은 조용히 6개를 채운다', async () => {
  const env = openApp(makeStorage(), '?v=18', {
    fetch: fakeFetch([
      { match: 'generativelanguage.googleapis.com', status: 429, body: { error: { code: 429, message: 'quota exceeded', status: 'RESOURCE_EXHAUSTED' } } },
      { match: 'api.groq.com', status: 500, body: { error: { message: 'internal server error' } } }
    ], [])
  });
  withTwoKeys(env);
  const { app, nodes } = env;
  const base = await app.issueTuned({ fixed: [], excluded: [], games: 1, stats: C.defaultStats(), hz: 369 });
  assert.ok(base && base.ok);
  const tuning = base.tuning;
  assert.equal(tuning.source, 'builtin');
  assert.equal(tuning.attempted, true);
  assert.match(tuning.error, /Gemini: 할당량 초과/);
  assert.match(tuning.error, /Groq: 서버 혼잡/);
  assert.equal(base.games[0].numbers.length, 6);

  assert.ok(nodes['#tuneHudText'].textContent.includes('내장 프랙탈 엔진 (AI 조율 폴백)'), nodes['#tuneHudText'].textContent);
  assert.equal(nodes['#tuneHudRoute'].hidden, false);
  assert.ok(nodes['#tuneHudRoute'].textContent.includes('AI 키 2개를 차례로 시도'), nodes['#tuneHudRoute'].textContent);
  assert.ok(nodes['#tuneHudRoute'].textContent.includes('Gemini: 할당량 초과'), nodes['#tuneHudRoute'].textContent);

  const card = env.text('#resultBody');
  assert.ok(card.includes('Gemini: 할당량 초과'), card.slice(0, 400));
  assert.ok(card.includes('Groq: 서버 혼잡'), card.slice(0, 400));
  assert.ok(card.includes('내장 프랙탈 엔진으로 매끄럽게 폴백'), '폴백 안내');
  assert.ok(nodes['#resultMeta'].textContent.includes('AI 실패'), nodes['#resultMeta'].textContent);
});

test('v18 화면: HUD 아래 🔌 조율 경로 줄과 실패 표시 스타일이 마크업·CSS 에 있다', () => {
  assert.ok(body.includes('id="tuneHudRoute"'), 'HUD 경로 줄 마크업');
  assert.ok(css.includes('.tune-hud .tune-route'), '경로 줄 CSS');
  assert.ok(css.includes('.tune-hud.fail'), '실패 HUD CSS');
  assert.ok(css.includes('.tc-route'), '결과 카드 경로 CSS');
  const env = openApp(makeStorage(), '?v=18');
  assert.equal(env.app.state.mode, 'freq');
});

test('v18 설정: 키를 비우거나 제공사·모델을 바꾸면 지난 연결 테스트 배지도 같이 지워진다', () => {
  const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'app.js'), 'utf8');
  assert.ok(appSrc.includes('function clearTestBadge'), '배지 지우기 함수');
  assert.ok(appSrc.includes('clearTestBadge(document.querySelector(\'[data-ctestbadge="\' + i + \'"]\'));'), '위원 슬롯');
  assert.ok(appSrc.includes('clearTestBadge(document.querySelector(\'[data-testbadge="\' + id + \'"]\'));'), '제공사 키 칸');
  /* 키 change 핸들러 안에서 지운다 — 빈 슬롯에 옛 ❌ 네트워크 오류 가 남지 않게 */
  const ckeyBlock = appSrc.slice(appSrc.indexOf('"[data-ckey]"'), appSrc.indexOf('"#demoCountBtns [data-demo]"'));
  assert.ok(ckeyBlock.includes('clearTestBadge'), '위원 키 change');
  const keyBlock = appSrc.slice(appSrc.indexOf('"[data-key]"'), appSrc.indexOf('"[data-model]"'));
  assert.ok(keyBlock.includes('clearTestBadge'), '제공사 키 change');
  assert.equal(C.PROVIDERS.gemini.model, 'gemini-2.5-flash-lite', '설정 기본 모델도 빠른 쪽');
});

/* ───────────── 3-C. ⚛️ 1:1 공명 사운드 ───────────── */

test('v18 1:1 소리: 발신 번호의 고유 코드가 가청 파동으로 옮겨지고, 락온은 배음이 겹친 한 방', () => {
  const scan = C.pairAudioPlan(12, null);
  const code = C.numberCode(12);
  assert.equal(scan.mode, 'am');
  assert.equal(scan.lfo, code.hz, '3~27Hz 고유 코드가 맥동으로');
  assert.ok(scan.carrier >= 110 && scan.carrier <= 290, '가청 대역 carrier ' + scan.carrier);
  assert.ok(scan.partials.length >= 2, '배음 2개 이상');

  const lock = C.pairAudioPlan(12, { to: 31 });
  assert.equal(lock.code, 12);
  assert.equal(lock.pair, 31);
  assert.ok(lock.level > scan.level, '락온이 더 밝다');
  assert.ok(lock.partials.length > scan.partials.length, '짝의 배음이 하나 더 겹친다');
});

test('v18 1:1 소리: 무대의 스캔·락온 이벤트에 소리가 붙고, 탭을 떠나면 깔끔히 정리된다', () => {
  const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'app.js'), 'utf8');
  assert.ok(body.includes('id="btnSoundPair"'), '1:1 무대의 소리 스위치 마크업');
  assert.ok(css.includes('.pair-sound'), '1:1 소리 스위치 CSS');
  assert.ok(appSrc.includes('function playPairScanSound'), '스캔 소리');
  assert.ok(appSrc.includes('function playPairLockSound'), '락온 소리');
  assert.ok(appSrc.includes('playPairScanSound(ev.from)'), 'scan 이벤트에 연결');
  assert.ok(appSrc.includes('playPairLockSound(ev.from, ev.to)'), 'lock 이벤트에 연결');
  assert.ok(appSrc.includes('stopPairSound()'), '정리');
  assert.ok(appSrc.includes('bsp.addEventListener("click", toggleFreqSound)'), '주파수 탭과 같은 토글 공유');
  assert.ok(appSrc.includes('if (S.pair && id !== "pair") { S.pair.pause(); stopPairSound(); }'), '탭을 떠날 때 정지');
  /* 소리 켜짐일 때만 난다 — AUD.on 가드 */
  const fn = appSrc.slice(appSrc.indexOf('function playPairScanSound'), appSrc.indexOf('function playPairLockSound'));
  assert.ok(fn.includes('if (!AUD.on) return;'));
});

/* ───────────── 3-D. 🏛️ 위원별 작동 상태 ───────────── */

test('v18 위원 상태: 실패한 위원은 사유와 함께 ⚠️ 내장 대체, 성공은 ✅ 정상, 상단에 인원 요약', async () => {
  const quota = { status: 429, message: '요청 한도를 넘었습니다.', detail: 'RESOURCE_EXHAUSTED quota' };
  const comm = C.loadCommittee();
  comm.slots[0] = { no: 1, provider: 'gemini', model: 'gemini-2.5-flash-lite', key: 'AIzaSyGEMINI', perspective: 'stat' };
  comm.slots[1] = { no: 2, provider: 'groq', model: 'openai/gpt-oss-20b', key: 'gsk_GROQKEY', perspective: 'contrarian' };
  comm.slots[2] = { no: 3, provider: 'openrouter', model: 'openrouter/auto', key: 'sk-or-v1-KEY', perspective: 'flow' };
  comm.slots[3].key = ''; comm.slots[4].key = '';
  const r = await C.runCommittee({
    stats: C.defaultStats(), committee: comm, demo: false, seed: 'v18-status',
    callAI: (member) => {
      if (member.provider === 'gemini') return Promise.reject(quota);
      if (member.provider === 'openrouter') return Promise.reject({ status: 0, message: 'AI 응답이 늦어 시간 초과했습니다. 다시 시도해 주세요.' });
      return Promise.resolve({ text: JSON.stringify({ numbers: [1, 9, 17, 26, 33, 41], reason: '최근 기세' }), model: 'openai/gpt-oss-20b' });
    }
  });
  assert.equal(r.ok, true);
  const st = r.members.map((m) => C.committeeMemberStatus(m));
  assert.equal(st[0].state, 'fail');
  assert.match(st[0].badge, /⚠️ 작동 안 함 · 할당량 초과 → 내장 대체/);
  assert.equal(st[1].state, 'ok');
  assert.match(st[1].badge, /✅ Groq 정상/);
  assert.equal(st[2].state, 'fail');
  assert.match(st[2].badge, /시간 초과/);
  const sum = C.committeeStatusSummary(r.members);
  assert.match(sum, /^3명 중 /);
  assert.match(sum, /AI 성공 1명/);
  assert.match(sum, /실패 2명/);
  assert.match(sum, /Gemini 할당량 초과/);
  /* 실패 사유는 저장되는 결과에도 남는다 */
  const snap = C.modeResultSnapshot('committee', r);
  assert.equal(snap.members[0].failReason, '할당량 초과');
});

test('v18 위원 상태: 화면 결과표에 위원별 배지와 상단 요약이 뜨고, 소집 중에는 ⏳ 호출 중', async () => {
  const env = openApp(makeStorage(), '?v=18', {
    fetch: fakeFetch([
      { match: 'generativelanguage.googleapis.com', status: 429, body: { error: { code: 429, message: 'quota exceeded', status: 'RESOURCE_EXHAUSTED' } } },
      { match: 'api.groq.com', status: 200, body: { choices: [{ message: { content: JSON.stringify({ numbers: [1, 9, 17, 26, 33, 41], reason: '최근 기세가 좋다' }) } }] } }
    ], [])
  });
  const { app, nodes } = env;
  app.state.committee = {
    demoCount: 3,
    slots: [
      { no: 1, provider: 'gemini', model: 'gemini-2.5-flash-lite', key: 'AIzaFAKE', perspective: 'stat' },
      { no: 2, provider: 'groq', model: 'openai/gpt-oss-20b', key: 'gsk_fake', perspective: 'contrarian' },
      { no: 3, provider: 'claude', model: 'claude-haiku-4-5', key: '', perspective: 'flow' },
      { no: 4, provider: 'gemini', model: 'gemini-2.5-flash-lite', key: '', perspective: 'balance' },
      { no: 5, provider: 'gemini', model: '', key: '', perspective: 'multiverse' }
    ]
  };
  app.switchMode('committee');
  app.issueCommittee();
  /* 소집 중 표시 */
  assert.match(nodes['#committeeTable'].innerHTML, /⏳/, '호출 중 배지');
  assert.match(nodes['#committeeStatus'].textContent, /호출 중/, nodes['#committeeStatus'].textContent);

  for (let i = 0; i < 80 && !String(nodes['#committeeTable'].innerHTML).includes('cm-status ok'); i++) {
    await new Promise((r) => setImmediate(r));
  }
  const table = String(nodes['#committeeTable'].innerHTML);
  assert.ok(table.includes('✅ Groq 정상'), table.slice(0, 400));
  assert.ok(table.includes('⚠️ 작동 안 함 · 할당량 초과 → 내장 대체'), table.slice(0, 600));
  const sumText = nodes['#committeeStatus'].textContent;
  assert.match(sumText, /2명 중 AI 성공 1명 · 실패 1명/, sumText);
  assert.ok(nodes['#resultMeta'].textContent.includes('실패 1명'), nodes['#resultMeta'].textContent);
});

/* ───────────── 5. 배포 ───────────── */

test('v18 배포: sw.js 캐시 v33 · v18 안내 · 이전 이력 유지', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v34';/);
  assert.match(sw, /v33: '🍀 AI 로또 발급기' v18/);
  assert.match(sw, /v32: '🍀 AI 로또 발급기' v17/, 'v17 이력도 남는다');
  assert.ok(sw.includes('순서대로'), '순차 자동 전환 안내');
  assert.ok(sw.includes('28초'));
});

test('v18 배포: 사이드카 파일이 www/lotto/index.html·downloads/ai-lotto.html 과 같다', () => {
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('orchestrateTuneMulti'));
  assert.ok(html.includes('tuneHudRoute'));
  assert.ok(html.includes('tuneRouteDetail'));
  assert.ok(html.includes('var TUNE_TIMEOUT_MS = 28000;'));
  assert.ok(html.includes('var TUNE_MAX_TOKENS = 1400;'));
  assert.ok(html.includes('var AI_TEST_TIMEOUT_MS = 18000;'));
  assert.ok(html.includes('aiplatform.googleapis.com/v1/publishers/google/models/'));
  assert.ok(html.includes('VERTEX_EXPRESS_ENDPOINT'));
  assert.ok(html.includes('clearTestBadge'));
});
