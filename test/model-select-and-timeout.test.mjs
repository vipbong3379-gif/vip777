// test/model-select-and-timeout.test.mjs
// 1) 모델을 직접 치지 않고 드롭다운에서 고를 수 있는지 (목록에 없는 모델은 "✍️ 직접 입력")
// 2) 느린 모델 하나가 회의 전체를 잡아먹지 않도록 "시도 한 번"마다 제한 시간이 따로 걸리는지
// 3) 우회로 답한 모델을 슬롯에 기억하는지
// 실행: npm test  (또는 node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import {
  loadApi,
  readAppHtml,
  fakeResponse,
  geminiOk,
  geminiError,
  openAiOk,
  modelOf,
  abortError
} from '../tools/extract-api.mjs';

/* 응답이 영영 오지 않는 회선 흉내. signal이 끊기면 그때 AbortError로 끝난다. */
function hang(signal) {
  return new Promise((resolve, reject) => {
    if (!signal) return;                       // 신호가 없으면 정말로 매달린다
    if (signal.aborted) return reject(abortError());
    if (signal.addEventListener) signal.addEventListener('abort', () => reject(abortError()), { once: true });
  });
}

/* ───────────── 1. 모델 드롭다운 ───────────── */

test('드롭다운: 제공사가 아는 모델을 한국어 설명과 함께 고를 수 있다', () => {
  const { api } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(500, {})) });

  const choice = api.resolveModelChoice('gemini', 'gemini-3.6-flash');
  assert.equal(choice.value, 'gemini-3.6-flash');
  assert.equal(choice.custom, false);
  assert.deepEqual(
    Array.from(choice.options),
    ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen']
  );
  assert.equal(api.modelOptionLabel('gemini-3.6-flash'), 'gemini-3.6-flash (추천 · 빠름)');
  assert.equal(api.modelOptionLabel('gpt-4o-mini'), 'gpt-4o-mini (추천 · 안정)');

  /* 다섯 제공사 모두 드롭다운 후보가 있고, 예약어와 겹치는 모델명은 없다 */
  for (const id of ['gemini', 'chatgpt', 'claude', 'groq', 'openrouter']) {
    const models = Array.from(api.PROVIDERS[id].models);
    assert.ok(models.length > 0, `${id} 모델 목록이 비어 있다`);
    assert.ok(models.indexOf(api.MODEL_CUSTOM) < 0, `${id} 목록에 예약어가 들어 있다`);
    assert.ok(
      Array.from(api.modelOptions(id, '')).indexOf(api.PROVIDERS[id].model) >= 0,
      `${id} 기본 모델이 목록에 없다`
    );
  }
});

test('드롭다운: 목록에 없는 모델은 "✍️ 직접 입력"으로 열리고, 저장값도 목록에서 사라지지 않는다', () => {
  const { api } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(500, {})) });

  const choice = api.resolveModelChoice('gemini', 'gemini-9-custom-preview');
  assert.equal(choice.value, api.MODEL_CUSTOM);
  assert.equal(choice.custom, true);
  assert.equal(choice.customValue, 'gemini-9-custom-preview');
  assert.ok(Array.from(choice.options).indexOf('gemini-9-custom-preview') >= 0);
});

test('드롭다운: 저장된 모델이 비어 있으면 그 제공사의 기본 모델을 고른 상태로 보여 준다', () => {
  const { api } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(500, {})) });

  const choice = api.resolveModelChoice('chatgpt', '');
  assert.equal(choice.value, api.PROVIDERS.chatgpt.model);
  assert.equal(choice.custom, false);
});

test('저장본 이전: 예전 기본값 gemini-3.8-flash만 새 기본값으로 옮기고, 직접 고른 값은 유지한다', () => {
  const { api } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(500, {})) });

  /* v1·v2 저장본: 손대지 않은 옛 기본값 → 혼잡이 잦은 3.8-flash에서 3.6-flash로 */
  assert.equal(api.migrateSavedModel('gemini', 'gemini-3.8-flash', 2), 'gemini-3.6-flash');
  assert.equal(api.migrateSavedModel('gemini', 'gemini-3.8-flash', 1), 'gemini-3.6-flash');
  /* 이미 새 형식(v3)에서 고른 값은 건드리지 않는다 */
  assert.equal(api.migrateSavedModel('gemini', 'gemini-3.8-flash', 3), 'gemini-3.8-flash');
  /* 다른 모델·다른 제공사는 그대로 */
  assert.equal(api.migrateSavedModel('gemini', 'gemini-4-hydrogen', 2), 'gemini-4-hydrogen');
  assert.equal(api.migrateSavedModel('chatgpt', 'gpt-4o-mini', 2), 'gpt-4o-mini');
});

test('화면: 모델 칸이 <select> 드롭다운 + "직접 입력" 칸으로 바뀌어 있다', () => {
  const html = readAppHtml();
  assert.match(html, /<select class="sc-select" id="slotModelSel/);
  assert.match(html, /id="slotModelCustomRow/);
  assert.match(html, /✍️ 직접 입력/);
});

/* 실제 paintModelField를 가짜 DOM에서 그대로 돌려 본다 */
function extractFunction(html, name) {
  const start = html.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('index.html에서 ' + name + '을 찾지 못했습니다');
  let depth = 0;
  let i = html.indexOf('{', start);
  for (; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (depth === 0) break; }
  }
  return html.slice(start, i + 1);
}

function renderModelField(providerId, model, forceCustom) {
  const els = {};
  const el = (id) => {
    if (!els[id]) {
      els[id] = { id, innerHTML: '', value: '', hidden: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
    }
    return els[id];
  };
  const { api } = loadApi({});
  const ctx = vm.createContext({
    esc: (s) => String(s),
    state: { slots: [{ provider: providerId, model: model }] },
    $: el,
    PROVIDERS: api.PROVIDERS,
    MODEL_CUSTOM: api.MODEL_CUSTOM,
    resolveModelChoice: api.resolveModelChoice,
    modelOptionLabel: api.modelOptionLabel
  });
  vm.runInContext(extractFunction(readAppHtml(), 'paintModelField'), ctx);
  vm.runInContext('paintModelField(0,' + (forceCustom ? 'true' : 'false') + ')', ctx);
  return {
    select: els.slotModelSel1, row: els.slotModelCustomRow1, input: els.slotModel1
  };
}

test('화면: 저장된 모델이 목록에 있으면 그 모델이 골라지고 직접 입력 칸은 숨겨진다', () => {
  const { select, row, input } = renderModelField('gemini', 'gemini-3.8-flash');

  assert.equal(select.value, 'gemini-3.8-flash');
  assert.equal(row.hidden, true);
  assert.equal(input.value, '');
  assert.match(select.innerHTML, /<option value="gemini-3.8-flash">gemini-3.8-flash \(고성능 · 혼잡 잦음\)<\/option>/);
  assert.match(select.innerHTML, /<option value="__custom__">✍️ 직접 입력<\/option>/);
});

test('화면: 목록에 없는 모델이 저장돼 있으면 "직접 입력"이 골라지고 그 값이 채워진다', () => {
  const { select, row, input } = renderModelField('gemini', 'gemini-9-preview');

  assert.equal(select.value, '__custom__');
  assert.equal(row.hidden, false);
  assert.equal(input.value, 'gemini-9-preview');
  assert.match(input.attrs.placeholder, /gemini-3\.6-flash/);
});

test('화면: 사용자가 "✍️ 직접 입력"을 고르면 빈 입력 칸이 열린다', () => {
  const { select, row, input } = renderModelField('gemini', '', true);

  assert.equal(select.value, '__custom__');
  assert.equal(row.hidden, false);
  assert.equal(input.value, '');
});

/* ───────────── 2. 시도별 제한 시간 ───────────── */

test('느린 모델 하나가 전체를 막지 않는다: 첫 모델이 응답하지 않으면 다음 모델로 넘어가 답한다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url, opts) => {
      const model = modelOf(url);
      if (model === 'gemini-3.8-flash') return hang(opts.signal);   // LTE에서 매달리는 모델
      return Promise.resolve(fakeResponse(200, geminiOk(`ok:${model}`)));
    }
  });
  api.ATTEMPT_BUDGET.normal = 30;
  api.ATTEMPT_BUDGET.final = 80;

  const slot = { provider: 'gemini', model: 'gemini-3.8-flash', key: 'k' };
  const text = await api.callSlot(slot, 'sys', 'user', undefined);

  assert.equal(text, 'ok:gemini-3.6-flash');
  assert.deepEqual(calls.map((c) => modelOf(c.url)), ['gemini-3.8-flash', 'gemini-3.6-flash']);
  assert.equal(slot.model, 'gemini-3.6-flash', '답한 모델을 슬롯에 기억해야 한다');
});

test('답한 모델은 저장된다 (다음 턴에서 느린 모델을 다시 기다리지 않도록)', async () => {
  const saved = [];
  const toasts = [];
  const { api } = loadApi({
    globals: { saveState: () => saved.push(1), toast: (m) => toasts.push(m) },
    fetchImpl: (url, opts) => {
      const model = modelOf(url);
      if (model === 'gemini-3.8-flash') return hang(opts.signal);
      return Promise.resolve(fakeResponse(200, geminiOk(`ok:${model}`)));
    }
  });
  api.ATTEMPT_BUDGET.normal = 20;
  api.ATTEMPT_BUDGET.final = 60;

  const slot = { provider: 'gemini', model: 'gemini-3.8-flash', key: 'k' };
  await api.callSlot(slot, 'sys', 'user', undefined);

  assert.equal(slot.model, 'gemini-3.6-flash');
  assert.equal(saved.length, 1, '바뀐 모델을 localStorage에 저장해야 한다');
  assert.match(String(toasts[0]), /gemini-3\.6-flash/);
});

test('처음부터 그 모델이 답하면 저장을 건드리지 않는다', async () => {
  const saved = [];
  const { api } = loadApi({
    globals: { saveState: () => saved.push(1) },
    fetchImpl: (url) => Promise.resolve(fakeResponse(200, geminiOk(`ok:${modelOf(url)}`)))
  });

  const slot = { provider: 'gemini', model: 'gemini-3.6-flash', key: 'k' };
  await api.callSlot(slot, 'sys', 'user', undefined);

  assert.equal(slot.model, 'gemini-3.6-flash');
  assert.equal(saved.length, 0);
});

test('마지막 시도는 더 넉넉한 제한 시간을 쓴다: 모두 응답이 없으면 마지막 예산으로 끊고 안내한다', async () => {
  const { api, calls } = loadApi({ fetchImpl: (url, opts) => hang(opts.signal) });
  api.ATTEMPT_BUDGET.normal = 10;
  api.ATTEMPT_BUDGET.final = 1000;

  const slot = { provider: 'gemini', model: 'gemini-3.8-flash', key: 'k' };
  await assert.rejects(
    () => api.callSlot(slot, 'sys', 'user', undefined),
    (err) => {
      assert.equal(err.timeout, true);
      assert.equal(err.timeoutMs, 1000, '마지막 시도는 final 예산이어야 한다');
      assert.deepEqual(Array.from(err.tried), [
        'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'
      ]);
      const msg = api.humanError(err);
      assert.match(msg, /1초/);
      assert.match(msg, /여러 모델/);
      return true;
    }
  );
  assert.equal(calls.length, 4);
  assert.equal(slot.model, 'gemini-3.8-flash', '아무 모델도 답하지 못했으면 기억할 것도 없다');
});

test('■ 중지(abort)는 제한 시간과 상관없이 즉시 끊고, 다음 모델은 시도하지 않는다', async () => {
  const ctrl = new AbortController();
  const { api, calls } = loadApi({ fetchImpl: (url, opts) => hang(opts.signal) });
  api.ATTEMPT_BUDGET.normal = 5000;      // 중지가 없으면 5초를 기다릴 예산
  api.ATTEMPT_BUDGET.final = 5000;

  const slot = { provider: 'gemini', model: 'gemini-3.8-flash', key: 'k' };
  const pending = api.callSlot(slot, 'sys', 'user', ctrl.signal);
  setTimeout(() => ctrl.abort(), 10);

  const started = Date.now();
  await assert.rejects(pending, (err) => err.name === 'AbortError');
  assert.ok(Date.now() - started < 1000, '중지는 예산을 기다리지 않는다');
  assert.equal(calls.length, 1);
  assert.equal(modelOf(calls[0].url), 'gemini-3.8-flash');
});

test('OpenAI: 모델이 응답하지 않아도 gpt-4o-mini로 넘어가 답한다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.model === 'gpt-6-luna') return hang(opts.signal);
      return Promise.resolve(fakeResponse(200, openAiOk(`ok:${body.model}`)));
    }
  });
  api.ATTEMPT_BUDGET.normal = 25;
  api.ATTEMPT_BUDGET.final = 60;

  const slot = { provider: 'chatgpt', model: 'gpt-6-luna', key: 'sk-test' };
  const text = await api.callSlot(slot, 'sys', 'user', undefined);

  assert.equal(text, 'ok:gpt-4o-mini');
  assert.equal(slot.model, 'gpt-4o-mini');
  assert.equal(calls.length, 2);
});

test('한 번만 부르는 제공사도 제한 시간이 걸린다 (Claude가 매달려도 앱이 멈추지 않는다)', async () => {
  const { api } = loadApi({ fetchImpl: (url, opts) => hang(opts.signal) });
  api.ATTEMPT_BUDGET.final = 30;

  await assert.rejects(
    () => api.callSlot({ provider: 'claude', model: 'claude-haiku-4-5', key: 'k' }, 'sys', 'user', undefined),
    (err) => err.timeout === true && err.timeoutMs === 30
  );
});
