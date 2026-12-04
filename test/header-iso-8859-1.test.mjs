// test/header-iso-8859-1.test.mjs
// 실제 브라우저의 fetch는 요청 헤더에 ISO-8859-1(0x00~0xFF) 밖의 글자가 있으면 요청을 보내지도 않고
//   TypeError: Failed to execute 'fetch' on 'Window': Failed to read the 'headers' property from 'RequestInit':
//   String contains non ISO-8859-1 code point.
// 로 막는다. 그래서 모든 제공사 요청 헤더(이름·값)에는 그 범위 밖의 글자가 하나도 없어야 한다.
// (실제로 OpenRouter의 "X-Title": "AI 다중 회의실" 때문에 이 오류가 났다 — #1391)
// 실행: npm test  (또는 node --test)
import test from 'node:test';
import assert from 'node:assert/strict';

import { loadApi, fakeResponse, geminiOk, openAiOk } from '../tools/extract-api.mjs';

const CLAUDE_OK = { content: [{ type: 'text', text: 'ok:claude' }] };

/* 제공사별 정상 응답 (요청 1회로 끝나게 해서 헤더를 모은다) */
function okFor(provider) {
  if (provider === 'gemini') return fakeResponse(200, geminiOk('ok:gemini'));
  if (provider === 'claude') return fakeResponse(200, CLAUDE_OK);
  return fakeResponse(200, openAiOk('ok:' + provider));
}

/** 헤더 이름과 값이 모두 ISO-8859-1 안에 있는지 — 브라우저 fetch가 던지는 조건과 같은 검사 */
function assertIso88591Headers(calls, label) {
  assert.ok(calls.length > 0, `${label}: 요청이 한 번도 가지 않았다`);
  for (const call of calls) {
    const headers = call.opts.headers || {};
    assert.equal(typeof headers, 'object', `${label}: 헤더가 객체가 아니다`);
    for (const [name, value] of Object.entries(headers)) {
      for (const part of [name, String(value)]) {
        const bad = Array.from(part).filter((ch) => ch.codePointAt(0) > 0xff);
        assert.deepEqual(
          bad,
          [],
          `${label} ${call.url} 헤더 "${name}": ISO-8859-1 밖의 글자 ${JSON.stringify(bad.join(''))} — ` +
            '실제 브라우저에서는 fetch가 TypeError로 요청을 막는다'
        );
      }
    }
  }
}

test('모든 제공사(Gemini·ChatGPT·Claude·Groq·OpenRouter) 요청 헤더는 ISO-8859-1 글자만 쓴다', async () => {
  for (const provider of ['gemini', 'chatgpt', 'claude', 'groq', 'openrouter']) {
    const { api, calls } = loadApi({ fetchImpl: () => Promise.resolve(okFor(provider)) });
    const slot = { provider, model: api.PROVIDERS[provider].model, key: 'sk-test-1234' };

    const text = await api.callSlot(slot, 'sys', 'user', undefined);

    assert.equal(text, 'ok:' + provider, `${provider}: 정상 응답이 그대로 올라오지 않았다`);
    assertIso88591Headers(calls, provider);
  }
});

test('OpenRouter의 X-Title은 순수 ASCII "AI Meeting Room"이다 (한글 제목이 fetch를 막던 원인)', async () => {
  const { api, calls } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(200, openAiOk('ok'))) });
  await api.callOpenRouter({ provider: 'openrouter', key: 'sk-test' }, 'sys', 'user', undefined);

  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/openrouter\.ai\/api\/v1\/chat\/completions$/);
  assert.equal(calls[0].opts.headers['X-Title'], 'AI Meeting Room');
  assert.equal(calls[0].opts.headers['HTTP-Referer'], 'https://pickle.local/ai-meeting-room');
  assert.ok(!/[^\x20-\x7e]/.test(calls[0].opts.headers['X-Title']), 'X-Title에 ASCII 밖의 글자가 있다');
});

test('API 키에 한글이 섞여 있으면 fetch TypeError 대신 무엇이 문제인지 알려 준다 (요청은 보내지 않는다)', async () => {
  const { api, calls } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(200, openAiOk('ok'))) });

  await assert.rejects(
    () => api.callSlot({ provider: 'openrouter', key: 'sk-한글키1234' }, 'sys', 'user', undefined),
    (err) => {
      assert.match(String(err.message), /API 키/);
      assert.match(String(err.message), /쓸 수 없는 글자/);
      assert.doesNotMatch(String(err.message), /non ISO-8859-1/);
      return true;
    }
  );
  assert.equal(calls.length, 0, '잘못된 키로 요청을 보내면 안 된다');
});

test('붙여넣은 키의 앞뒤 공백·줄바꿈·"Bearer " 는 정리하고, 전각 영문은 ASCII로 바꾼다', async () => {
  const { api, calls } = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(200, openAiOk('ok'))) });

  await api.callOpenRouter(
    { provider: 'openrouter', key: '  Bearer sk-test-1234\n' },
    'sys',
    'user',
    undefined
  );
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer sk-test-1234');

  const second = loadApi({ fetchImpl: () => Promise.resolve(fakeResponse(200, openAiOk('ok'))) });
  await second.api.callGroq(
    { provider: 'groq', model: 'openai/gpt-oss-20b', key: 'ｓｋ－ｔｅｓｔ' },
    'sys',
    'user',
    undefined
  );
  assert.equal(second.calls[0].opts.headers.Authorization, 'Bearer sk-test');
  assertIso88591Headers(second.calls, 'groq(전각 키)');
});
