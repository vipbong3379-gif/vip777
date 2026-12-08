// test/gemini-fallback.test.mjs
// 구글 Gemini가 혼잡(503)할 때 앱이 다른 모델로 자동 우회하는지 검사한다.
// 실행: npm test  (또는 node --test test/)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  REPO_ROOT,
  loadApi,
  readAppHtml,
  modelOf,
  geminiOk,
  geminiError,
  openAiOk,
  openAiError,
  fakeResponse,
  abortError
} from '../tools/extract-api.mjs';

const GEMINI_SLOT = { provider: 'gemini', model: 'gemini-3.8-flash', key: 'test-key' };

/* ───────────── Gemini ───────────── */

test('기본 모델 목록: gemini-3.6-flash가 기본, 폴백 순서도 지정대로', () => {
  const { api } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(500, {})) });
  assert.equal(api.PROVIDERS.gemini.model, 'gemini-3.6-flash');
  assert.deepEqual(
    Array.from(api.PROVIDERS.gemini.models),
    ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen']
  );
  assert.deepEqual(
    Array.from(api.GEMINI_FALLBACK_MODELS),
    ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-3.8-flash']
  );
  assert.deepEqual(Array.from(api.GEMINI_FALLBACK_STATUS), [503, 429, 404]);
});

test('혼잡(503)이면 저장된 모델(gemini-3.8-flash) 다음에 gemini-3.6-flash로 자동 우회해서 성공', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url) => {
      const model = modelOf(url);
      if (model === 'gemini-3.8-flash') return Promise.resolve(fakeResponse(503, geminiError('This model is currently experiencing high demand.')));
      return Promise.resolve(fakeResponse(200, geminiOk(`Gemini(${model}) 답변`)));
    }
  });

  const text = await api.callGemini(GEMINI_SLOT, 'sys', 'user', undefined);

  assert.equal(text, 'Gemini(gemini-3.6-flash) 답변');
  assert.deepEqual(calls.map((c) => modelOf(c.url)), ['gemini-3.8-flash', 'gemini-3.6-flash']);
  assert.match(calls[0].url, /key=test-key/);
});

test('gemini-3.6-flash도 혼잡이면 gemini-3.5-flash-lite까지 내려가서 성공', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url) => {
      const model = modelOf(url);
      if (model === 'gemini-3.8-flash' || model === 'gemini-3.6-flash') {
        return Promise.resolve(fakeResponse(503, geminiError('high demand')));
      }
      return Promise.resolve(fakeResponse(200, geminiOk(`ok:${model}`)));
    }
  });

  const text = await api.callGemini(GEMINI_SLOT, 'sys', 'user', undefined);

  assert.equal(text, 'ok:gemini-3.5-flash-lite');
  assert.deepEqual(
    calls.map((c) => modelOf(c.url)),
    ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite']
  );
});

test('한도 초과(429)·모델 없음(404)도 자동 우회한다', async () => {
  for (const status of [429, 404]) {
    const { api, calls } = loadApi({
      fetchImpl: (url) => {
        const model = modelOf(url);
        if (model === 'gemini-3.8-flash') return Promise.resolve(fakeResponse(status, geminiError(`status ${status}`)));
        return Promise.resolve(fakeResponse(200, geminiOk(`ok:${model}`)));
      }
    });

    const text = await api.callGemini(GEMINI_SLOT, 'sys', 'user', undefined);

    assert.equal(text, 'ok:gemini-3.6-flash', `status ${status}에서도 우회해야 한다`);
    assert.equal(calls.length, 2);
  }
});

test('키 오류(401)는 모델을 바꿔도 소용없으니 우회하지 않고 바로 실패', async () => {
  const { api, calls } = loadApi({
    fetchImpl: () => Promise.resolve(fakeResponse(401, geminiError('API key not valid')))
  });

  await assert.rejects(
    () => api.callGemini(GEMINI_SLOT, 'sys', 'user', undefined),
    (err) => err.status === 401
  );
  assert.equal(calls.length, 1);
});

test('저장된 모델이 없으면 새 기본값 gemini-3.6-flash를 먼저 쓴다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url) => Promise.resolve(fakeResponse(200, geminiOk(`ok:${modelOf(url)}`)))
  });

  const text = await api.callGemini({ provider: 'gemini', model: '', key: 'k' }, 'sys', 'user', undefined);

  assert.equal(text, 'ok:gemini-3.6-flash');
  assert.equal(calls.length, 1);
});

test('기본값(gemini-3.6-flash)이 혼잡하면 자기 자신은 건너뛰고 3.5-flash-lite로 간다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url) => {
      const model = modelOf(url);
      if (model === 'gemini-3.6-flash') return Promise.resolve(fakeResponse(503, geminiError('high demand')));
      return Promise.resolve(fakeResponse(200, geminiOk(`ok:${model}`)));
    }
  });

  const text = await api.callGemini({ provider: 'gemini', model: 'gemini-3.6-flash', key: 'k' }, 'sys', 'user', undefined);

  assert.equal(text, 'ok:gemini-3.5-flash-lite');
  assert.deepEqual(calls.map((c) => modelOf(c.url)), ['gemini-3.6-flash', 'gemini-3.5-flash-lite']);
});

test('모든 모델이 혼잡하면 마지막 오류에 시도한 모델 목록이 남고, 안내 문구가 혼잡을 설명한다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: () => Promise.resolve(fakeResponse(503, geminiError('high demand')))
  });

  await assert.rejects(
    () => api.callGemini(GEMINI_SLOT, 'sys', 'user', undefined),
    (err) => {
      assert.equal(err.status, 503);
      assert.deepEqual(Array.from(err.tried), [
        'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite'
      ]);
      const msg = api.humanError(err);
      assert.match(msg, /혼잡/);
      assert.match(msg, /시도한 모델/);
      return true;
    }
  );
  assert.equal(calls.length, 4);
});

test('■ 중지(abort)하면 폴백을 시도하지 않고 즉시 끝난다', async () => {
  const ctrl = new AbortController();
  const { api, calls } = loadApi({
    // 응답이 오지 않는 혼잡 상황 → 사용자가 ■ 중지를 누른다
    fetchImpl: (url, opts) => new Promise((resolve, reject) => {
      const signal = opts.signal;
      if (signal && signal.aborted) return reject(abortError());
      if (signal && signal.addEventListener) signal.addEventListener('abort', () => reject(abortError()), { once: true });
    })
  });

  const pending = api.callGemini(GEMINI_SLOT, 'sys', 'user', ctrl.signal);
  setTimeout(() => ctrl.abort(), 10);

  await assert.rejects(pending, (err) => err.name === 'AbortError');
  assert.equal(calls.length, 1, '중지 후에는 다른 모델 요청이 나가면 안 된다');
  assert.equal(modelOf(calls[0].url), 'gemini-3.8-flash');
});

test('503을 받은 직후 중지되어도 다음 모델로 넘어가지 않는다', async () => {
  const ctrl = new AbortController();
  let n = 0;
  const { api, calls } = loadApi({
    fetchImpl: async () => {
      n += 1;
      if (n === 1) {
        ctrl.abort();                       // 첫 모델이 503을 주는 순간 사용자가 중지
        return fakeResponse(503, geminiError('high demand'));
      }
      return fakeResponse(200, geminiOk('이 답변은 오면 안 된다'));
    }
  });

  await assert.rejects(
    () => api.callGemini(GEMINI_SLOT, 'sys', 'user', ctrl.signal),
    (err) => err.name === 'AbortError'
  );
  assert.equal(calls.length, 1);
});

/* ───────────── OpenAI ───────────── */

test('OpenAI: 모델이 없거나 접근 불가(403)면 gpt-4o-mini로 우회해서 성공', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url, opts) => {
      const body = JSON.parse(opts.body);
      if (body.model === 'gpt-6-luna') {
        return Promise.resolve(fakeResponse(403, openAiError('The model `gpt-6-luna` does not exist or your tier cannot access it.')));
      }
      return Promise.resolve(fakeResponse(200, openAiOk(`ok:${body.model}`)));
    }
  });

  const text = await api.callOpenAI(
    { provider: 'chatgpt', model: 'gpt-6-luna', key: 'sk-test' },
    'sys', 'user', undefined
  );

  assert.equal(text, 'ok:gpt-4o-mini');
  assert.deepEqual(calls.map((c) => JSON.parse(c.opts.body).model), ['gpt-6-luna', 'gpt-4o-mini']);
  assert.match(String(calls[0].opts.headers.Authorization), /^Bearer sk-test$/);
});

test('OpenAI: 404면 Responses API를 먼저 시도하고, 그것도 안 되면 gpt-4o-mini', async () => {
  const { api, calls } = loadApi({
    fetchImpl: (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith('/v1/responses')) {
        return Promise.resolve(fakeResponse(404, openAiError('Not found')));
      }
      if (body.model === 'gpt-6-luna') {
        return Promise.resolve(fakeResponse(404, openAiError('The model `gpt-6-luna` does not exist')));
      }
      return Promise.resolve(fakeResponse(200, openAiOk(`ok:${body.model}`)));
    }
  });

  const text = await api.callOpenAI(
    { provider: 'chatgpt', model: 'gpt-6-luna', key: 'sk-test' },
    'sys', 'user', undefined
  );

  assert.equal(text, 'ok:gpt-4o-mini');
  assert.equal(calls.length, 3);
  assert.match(calls[1].url, /\/v1\/responses$/);
  assert.equal(JSON.parse(calls[2].opts.body).model, 'gpt-4o-mini');
});

test('OpenAI: 키 오류(401)는 gpt-4o-mini로 우회하지 않는다', async () => {
  const { api, calls } = loadApi({
    fetchImpl: () => Promise.resolve(fakeResponse(401, openAiError('Incorrect API key provided')))
  });

  await assert.rejects(
    () => api.callOpenAI({ provider: 'chatgpt', model: 'gpt-6-luna', key: 'sk-bad' }, 'sys', 'user', undefined),
    (err) => err.status === 401
  );
  assert.equal(calls.length, 1);
});

test('OpenAI: 중지하면 우회하지 않는다', async () => {
  const ctrl = new AbortController();
  const { api, calls } = loadApi({
    fetchImpl: (url, opts) => new Promise((resolve, reject) => {
      if (opts.signal && opts.signal.addEventListener) opts.signal.addEventListener('abort', () => reject(abortError()), { once: true });
    })
  });

  const pending = api.callOpenAI({ provider: 'chatgpt', model: 'gpt-6-luna', key: 'sk-test' }, 'sys', 'user', ctrl.signal);
  setTimeout(() => ctrl.abort(), 10);

  await assert.rejects(pending, (err) => err.name === 'AbortError');
  assert.equal(calls.length, 1);
});

/* ───────────── 배포 파일 ───────────── */

test('Service Worker 캐시가 v12로 올라가 있다 (설치된 앱에도 수정이 반영되도록)', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v29';/);
  assert.match(readAppHtml(), new RegExp("register\\('\\./sw\\.js'\\)|register\\('\\.\\/sw\\.js'\\)"));
});

test('다른 사본(downloads/ai-meeting-room-v4.html)도 같은 코드를 갖고 있다', (t) => {
  const v4 = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-meeting-room-v4.html');
  if (!fs.existsSync(v4)) return t.skip('사본 파일이 없는 환경');
  const pick = (html) => {
    const a = html.indexOf('var GEMINI_FALLBACK_MODELS');
    return html.slice(a, a + 4000);
  };
  assert.equal(pick(fs.readFileSync(v4, 'utf8')), pick(readAppHtml()));
});
