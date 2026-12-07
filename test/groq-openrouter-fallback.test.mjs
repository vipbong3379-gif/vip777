// test/groq-openrouter-fallback.test.mjs
// Groq가 "The model 'llama-3.3-70b-versatile' does not exist or you do not have access to it"로
// 막혔을 때 앱이 지금 무료로 쓸 수 있는 모델로 자동 우회하는지,
// OpenRouter도 고른 모델이 막히면 openrouter/auto로 넘어가는지 검사한다.
// 실행: npm test  (또는 node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  REPO_ROOT,
  loadApi,
  readAppHtml,
  fakeResponse,
  openAiOk,
  openAiError,
  bodyModelOf,
  abortError
} from '../tools/extract-api.mjs';

/* 응답이 영영 오지 않는 회선 흉내. signal이 끊기면 그때 AbortError로 끝난다. */
function hang(signal) {
  return new Promise((resolve, reject) => {
    if (!signal) return;
    if (signal.aborted) return reject(abortError());
    if (signal.addEventListener) signal.addEventListener('abort', () => reject(abortError()), { once: true });
  });
}

const GROQ_SLOT = { provider: 'groq', model: 'llama-3.3-70b-versatile', key: 'g-test' };

/* ───────────── 설정 ───────────── */

test('Groq 기본 모델은 openai/gpt-oss-20b이고, 드롭다운 맨 앞에 지금 쓸 수 있는 모델이 온다', () => {
  const { api } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(500, {})) });

  assert.equal(api.PROVIDERS.groq.model, 'openai/gpt-oss-20b');
  assert.deepEqual(
    Array.from(api.PROVIDERS.groq.models),
    ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant']
  );
  assert.deepEqual(
    Array.from(api.GROQ_FALLBACK_MODELS),
    ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'llama-3.1-8b-instant']
  );
  assert.deepEqual(Array.from(api.GROQ_FALLBACK_STATUS), [400, 403, 404, 429, 503]);
  assert.ok(Array.from(api.GROQ_FALLBACK_STATUS).indexOf(400) >= 0, '모델 접근 불가는 400으로도 온다');

  /* 드롭다운에 보이는 한국어 설명 */
  assert.equal(api.modelOptionLabel('openai/gpt-oss-20b'), 'openai/gpt-oss-20b (추천 · 빠름)');
  assert.equal(api.modelOptionLabel('openai/gpt-oss-120b'), 'openai/gpt-oss-120b (고성능 · 느림)');
  assert.match(String(api.modelOptionLabel('llama-3.3-70b-versatile')), /유료/);

  /* 모든 목록 항목에 설명이 붙어 있다 */
  for (const model of Array.from(api.PROVIDERS.groq.models)) {
    assert.ok(api.MODEL_NOTES[model], `${model} 설명이 없다`);
  }
});

test('OpenRouter 우회 목록: openrouter/auto → 무료 Llama 모델', () => {
  const { api } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(500, {})) });
  assert.deepEqual(
    Array.from(api.OPENROUTER_FALLBACK_MODELS),
    ['openrouter/auto', 'meta-llama/llama-3.3-70b-instruct:free']
  );
  assert.deepEqual(Array.from(api.OPENROUTER_FALLBACK_STATUS), [403, 404, 429, 503]);
});

test('저장본 이전: 옛 Groq 기본값 llama-3.3-70b-versatile은 openai/gpt-oss-20b로 옮긴다 (v4)', () => {
  const { api } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(500, {})) });

  assert.equal(api.migrateSavedModel('groq', 'llama-3.3-70b-versatile', 3), 'openai/gpt-oss-20b');
  assert.equal(api.migrateSavedModel('groq', 'llama-3.3-70b-versatile', 1), 'openai/gpt-oss-20b');
  /* v4에서 직접 고른 값은 건드리지 않는다 */
  assert.equal(api.migrateSavedModel('groq', 'llama-3.3-70b-versatile', 4), 'llama-3.3-70b-versatile');
  assert.equal(api.migrateSavedModel('groq', 'openai/gpt-oss-120b', 3), 'openai/gpt-oss-120b');
  /* Gemini 쪽 이전 규칙은 그대로 */
  assert.equal(api.migrateSavedModel('gemini', 'gemini-3.8-flash', 2), 'gemini-3.6-flash');
  assert.equal(api.migrateSavedModel('gemini', 'gemini-3.8-flash', 3), 'gemini-3.8-flash');
});

/* ───────────── Groq ───────────── */

test('Groq: 저장된 llama-3.3-70b-versatile이 404(모델 없음)면 openai/gpt-oss-20b로 우회해서 답한다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url, opts) => {
      const model = JSON.parse(opts.body).model;
      if (model === 'llama-3.3-70b-versatile') {
        return Promise.resolve(fakeResponse(404, openAiError("The model 'llama-3.3-70b-versatile' does not exist or you do not have access to it")));
      }
      return Promise.resolve(fakeResponse(200, openAiOk(`ok:${model}`)));
    }
  });

  const text = await api.callGroq(GROQ_SLOT, 'sys', 'user', undefined);

  assert.equal(text, 'ok:openai/gpt-oss-20b');
  assert.deepEqual(calls.map(bodyModelOf), ['llama-3.3-70b-versatile', 'openai/gpt-oss-20b']);
  assert.match(calls[0].url, /^https:\/\/api\.groq\.com\/openai\/v1\/chat\/completions$/);
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer g-test');
});

test('Groq: 400 "do not have access"도 우회한다 (실제로 사용자가 본 오류)', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url, opts) => {
      const model = JSON.parse(opts.body).model;
      if (model === 'openai/gpt-oss-20b') {
        return Promise.resolve(fakeResponse(400, openAiError("The model 'openai/gpt-oss-20b' does not exist or you do not have access to it")));
      }
      return Promise.resolve(fakeResponse(200, openAiOk(`ok:${model}`)));
    }
  });

  const text = await api.callGroq({ provider: 'groq', model: 'openai/gpt-oss-20b', key: 'k' }, 'sys', 'user', undefined);

  assert.equal(text, 'ok:openai/gpt-oss-120b');
  assert.deepEqual(calls.map(bodyModelOf), ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']);
});

test('Groq: 429·403·503도 다음 모델로 넘어간다', async () => {
  for (const status of [429, 403, 503]) {
    const { api, calls } = loadApi({
      fetchImpl: (url, opts) => {
        const model = JSON.parse(opts.body).model;
        if (model === 'openai/gpt-oss-20b') return Promise.resolve(fakeResponse(status, openAiError(`status ${status}`)));
        return Promise.resolve(fakeResponse(200, openAiOk(`ok:${model}`)));
      }
    });

    const text = await api.callGroq({ provider: 'groq', model: 'openai/gpt-oss-20b', key: 'k' }, 'sys', 'user', undefined);
    assert.equal(text, 'ok:openai/gpt-oss-120b', `status ${status}에서도 우회해야 한다`);
    assert.equal(calls.length, 2);
  }
});

test('Groq: 우회로 답한 모델을 슬롯에 기억하고 저장한다 (다음 턴부터 openai/gpt-oss-20b를 먼저)', async () => {
  const saved = [];
  const toasts = [];
  const { api, calls } = loadApi({
    globals: { saveState: () => saved.push(1), toast: (m) => toasts.push(m) },
    fetchImpl: (url, opts) => {
      const model = JSON.parse(opts.body).model;
      if (model === 'llama-3.3-70b-versatile') {
        return Promise.resolve(fakeResponse(404, openAiError('model not found')));
      }
      return Promise.resolve(fakeResponse(200, openAiOk(`ok:${model}`)));
    }
  });

  const slot = { provider: 'groq', model: 'llama-3.3-70b-versatile', key: 'k' };
  const text = await api.callSlot(slot, 'sys', 'user', undefined);

  assert.equal(text, 'ok:openai/gpt-oss-20b');
  assert.equal(slot.model, 'openai/gpt-oss-20b', '답한 모델을 슬롯에 기억해야 한다');
  assert.equal(saved.length, 1, '바뀐 모델을 localStorage에 저장해야 한다');
  assert.match(String(toasts[0]), /openai\/gpt-oss-20b/);
  assert.deepEqual(calls.map(bodyModelOf), ['llama-3.3-70b-versatile', 'openai/gpt-oss-20b']);
});

test('Groq: 첫 모델이 응답하지 않으면 제한 시간 뒤 다음 모델로 넘어가 답한다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url, opts) => {
      const model = JSON.parse(opts.body).model;
      if (model === 'openai/gpt-oss-20b') return hang(opts.signal);
      return Promise.resolve(fakeResponse(200, openAiOk(`ok:${model}`)));
    }
  });
  api.ATTEMPT_BUDGET.normal = 25;
  api.ATTEMPT_BUDGET.final = 80;

  const text = await api.callGroq({ provider: 'groq', model: 'openai/gpt-oss-20b', key: 'k' }, 'sys', 'user', undefined);

  assert.equal(text, 'ok:openai/gpt-oss-120b');
  assert.deepEqual(calls.map(bodyModelOf), ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']);
});

test('Groq: 키 오류(401)는 모델을 바꿔도 소용없으니 우회하지 않는다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: () => Promise.resolve(fakeResponse(401, openAiError('Invalid API Key')))
  });

  await assert.rejects(
    () => api.callGroq({ provider: 'groq', model: 'openai/gpt-oss-20b', key: 'bad' }, 'sys', 'user', undefined),
    (err) => err.status === 401
  );
  assert.equal(calls.length, 1);
});

test('Groq: 모든 모델이 막히면 시도한 모델 목록을 남기고 안내한다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: () => Promise.resolve(fakeResponse(404, openAiError('model not found')))
  });

  await assert.rejects(
    () => api.callGroq({ provider: 'groq', model: 'openai/gpt-oss-20b', key: 'k' }, 'sys', 'user', undefined),
    (err) => {
      assert.equal(err.status, 404);
      assert.deepEqual(Array.from(err.tried), [
        'openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'llama-3.1-8b-instant'
      ]);
      assert.match(api.humanError(err), /시도한 모델/);
      return true;
    }
  );
  assert.equal(calls.length, 4);
});

test('Groq: ■ 중지하면 다음 모델을 시도하지 않고 즉시 끝난다', async () => {
  const ctrl = new AbortController();
  const { api, calls } = loadApi({ fetchImpl: (url, opts) => hang(opts.signal) });
  api.ATTEMPT_BUDGET.normal = 5000;
  api.ATTEMPT_BUDGET.final = 5000;

  const slot = { provider: 'groq', model: 'openai/gpt-oss-20b', key: 'k' };
  const pending = api.callSlot(slot, 'sys', 'user', ctrl.signal);
  setTimeout(() => ctrl.abort(), 10);

  const started = Date.now();
  await assert.rejects(pending, (err) => err.name === 'AbortError');
  assert.ok(Date.now() - started < 1000, '중지는 예산을 기다리지 않는다');
  assert.equal(calls.length, 1);
});

test('Groq: 본문이 빈 응답(생각에 토큰을 다 쓴 경우)이면 다음 모델로 한 번 더 시도한다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url, opts) => {
      const model = JSON.parse(opts.body).model;
      if (model === 'openai/gpt-oss-20b') {
        return Promise.resolve(fakeResponse(200, { choices: [{ message: { content: '' }, finish_reason: 'length' }] }));
      }
      return Promise.resolve(fakeResponse(200, openAiOk(`ok:${model}`)));
    }
  });

  const text = await api.callGroq({ provider: 'groq', model: 'openai/gpt-oss-20b', key: 'k' }, 'sys', 'user', undefined);

  assert.equal(text, 'ok:openai/gpt-oss-120b');
  assert.equal(calls.length, 2);
});

test('Groq 요청은 추론 모델(gpt-oss)에 맞게 max_completion_tokens를 넉넉히 보낸다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: () => Promise.resolve(fakeResponse(200, openAiOk('답')))
  });

  await api.callGroq({ provider: 'groq', model: 'openai/gpt-oss-20b', key: 'k' }, 'sys', 'user', undefined);

  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.max_completion_tokens, 1600);
  assert.ok(!('max_tokens' in body), 'Groq는 max_tokens 대신 max_completion_tokens를 쓴다');
});

/* ───────────── OpenRouter ───────────── */

test('OpenRouter: 고른 모델이 404면 openrouter/auto로 우회해서 답한다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url, opts) => {
      const model = JSON.parse(opts.body).model;
      if (model === 'anthropic/claude-sonnet-4.5') {
        return Promise.resolve(fakeResponse(404, openAiError('No allowed providers are available for the selected model')));
      }
      return Promise.resolve(fakeResponse(200, openAiOk(`ok:${model}`)));
    }
  });

  const text = await api.callOpenRouter(
    { provider: 'openrouter', model: 'anthropic/claude-sonnet-4.5', key: 'or-key' },
    'sys', 'user', undefined
  );

  assert.equal(text, 'ok:openrouter/auto');
  assert.deepEqual(calls.map(bodyModelOf), ['anthropic/claude-sonnet-4.5', 'openrouter/auto']);
  assert.match(calls[0].url, /^https:\/\/openrouter\.ai\/api\/v1\/chat\/completions$/);
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer or-key');
});

test('OpenRouter: 429·503이면 무료 Llama 모델까지 내려가고, 답한 모델을 기억한다', async () => {
  const saved = [];
  const { api, calls } = loadApi({
    globals: { saveState: () => saved.push(1) },
    fetchImpl: (url, opts) => {
      const model = JSON.parse(opts.body).model;
      if (model !== 'meta-llama/llama-3.3-70b-instruct:free') {
        return Promise.resolve(fakeResponse(429, openAiError('rate limited')));
      }
      return Promise.resolve(fakeResponse(200, openAiOk(`ok:${model}`)));
    }
  });

  const slot = { provider: 'openrouter', model: 'openai/gpt-4o-mini', key: 'k' };
  const text = await api.callSlot(slot, 'sys', 'user', undefined);

  assert.equal(text, 'ok:meta-llama/llama-3.3-70b-instruct:free');
  assert.equal(slot.model, 'meta-llama/llama-3.3-70b-instruct:free');
  assert.equal(saved.length, 1);
  assert.deepEqual(calls.map(bodyModelOf), [
    'openai/gpt-4o-mini', 'openrouter/auto', 'meta-llama/llama-3.3-70b-instruct:free'
  ]);
});

test('OpenRouter: 자동 선택(openrouter/auto)이 답하면 저장을 건드리지 않는다', async () => {
  const saved = [];
  const { api } = loadApi({
    globals: { saveState: () => saved.push(1) },
    fetchImpl: (url, opts) => Promise.resolve(fakeResponse(200, openAiOk(`ok:${JSON.parse(opts.body).model}`)))
  });

  const slot = { provider: 'openrouter', model: 'openrouter/auto', key: 'k' };
  const text = await api.callSlot(slot, 'sys', 'user', undefined);

  assert.equal(text, 'ok:openrouter/auto');
  assert.equal(saved.length, 0);
});

/* ───────────── 배포 파일 ───────────── */

test('Service Worker 캐시가 v12이고, index.html이 sw.js를 등록한다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v21';/);
  assert.match(readAppHtml(), /register\('\.\/sw\.js'\)/);
});

test('다른 사본(downloads/ai-meeting-room-v4.html)의 Groq 코드도 같은 내용이다', (t) => {
  const v4 = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-meeting-room-v4.html');
  if (!fs.existsSync(v4)) return t.skip('사본 파일이 없는 환경');
  const html = fs.readFileSync(v4, 'utf8');
  const pick = (src) => {
    const a = src.indexOf('function groqChat(');
    const b = src.indexOf('/* ── 시도별 제한 시간');
    return src.slice(a, b);
  };
  assert.ok(pick(html).length > 500, '사본에 Groq 우회 코드가 있어야 한다');
  assert.equal(pick(html), pick(readAppHtml()));
  assert.match(html, /model: "openai\/gpt-oss-20b"/);
});
