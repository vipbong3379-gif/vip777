// test/extract.mjs
// index.html(단일 파일 앱)에서 API 호출 부분만 떼어내 가짜 fetch로 실행할 수 있게 해 주는 도구.
// 앱 본문을 복사하지 않고 실제 파일에서 잘라 쓰기 때문에, 앱을 고치면 테스트도 같이 따라간다.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

export const REPO_ROOT = path.resolve(import.meta.dirname, '..');
export const APP_HTML = path.join(REPO_ROOT, 'www', 'index.html');

export function readAppHtml(file = APP_HTML) {
  return fs.readFileSync(file, 'utf8');
}

function sliceBetween(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  const b = src.indexOf(endMarker, a + startMarker.length);
  if (a < 0 || b < 0) {
    throw new Error(`index.html에서 구간을 찾지 못했습니다: ${startMarker} ~ ${endMarker}`);
  }
  return src.slice(a, b);
}

/** PROVIDERS 정의 + 모델 선택 도우미 + API 호출 함수들 + humanError 를 하나의 스크립트 문자열로 뽑는다. */
export function extractApiSource(html) {
  const providers = sliceBetween(html, 'var PROVIDERS = {', 'var ORDER = [');
  const api = sliceBetween(html, 'function apiError(', 'function humanError(err) {');
  const human = sliceBetween(html, 'function humanError(err) {', 'function askRetry(');
  return providers + '\n' + api + '\n' + human;
}

/**
 * 가짜 fetch로 앱의 API 코드를 실행한다.
 * fetchImpl(url, opts) 은 { ok, status, text() } 모양의 응답을 Promise로 돌려주면 된다.
 * globals 로 saveState·toast 같은 전역을 심으면 호출 기록을 검사할 수 있다.
 */
export function loadApi({ html = readAppHtml(), fetchImpl, globals = {} }) {
  const calls = [];
  const ctx = vm.createContext({
    console,
    AbortController,
    setTimeout,
    clearTimeout,
    ...globals,
    __fetch: function (url, opts) {
      calls.push({ url: String(url), opts: opts || {} });
      return fetchImpl(String(url), opts || {});
    }
  });
  vm.runInContext(
    'var fetch = function (url, opts) { return __fetch(url, opts); };\n' + extractApiSource(html),
    ctx
  );
  const api = vm.runInContext(
    '({ callGemini: callGemini, callOpenAI: callOpenAI, callGroq: callGroq, callOpenRouter: callOpenRouter,' +
    ' callSlot: callSlot, humanError: humanError,' +
    ' PROVIDERS: PROVIDERS, ATTEMPT_BUDGET: ATTEMPT_BUDGET,' +
    ' GEMINI_FALLBACK_MODELS: GEMINI_FALLBACK_MODELS, GEMINI_FALLBACK_STATUS: GEMINI_FALLBACK_STATUS,' +
    ' OPENAI_FALLBACK_MODEL: OPENAI_FALLBACK_MODEL, OPENAI_FALLBACK_STATUS: OPENAI_FALLBACK_STATUS,' +
    ' GROQ_FALLBACK_MODELS: GROQ_FALLBACK_MODELS, GROQ_FALLBACK_STATUS: GROQ_FALLBACK_STATUS,' +
    ' OPENROUTER_FALLBACK_MODELS: OPENROUTER_FALLBACK_MODELS, OPENROUTER_FALLBACK_STATUS: OPENROUTER_FALLBACK_STATUS,' +
    ' MODEL_CUSTOM: MODEL_CUSTOM, MODEL_NOTES: MODEL_NOTES, modelOptions: modelOptions,' +
    ' modelOptionLabel: modelOptionLabel, resolveModelChoice: resolveModelChoice,' +
    ' migrateSavedModel: migrateSavedModel,' +
    ' callClaude: callClaude,' +
    ' ATTACH_TEXT_LIMIT: ATTACH_TEXT_LIMIT, ATTACH_IMAGE_MAX_EDGE: ATTACH_IMAGE_MAX_EDGE,' +
    ' ATTACH_IMAGE_QUALITY: ATTACH_IMAGE_QUALITY, ATTACH_MAX_BYTES: ATTACH_MAX_BYTES,' +
    ' formatBytes: formatBytes, fileExtOf: fileExtOf, isImageFile: isImageFile, isTextAttachment: isTextAttachment,' +
    ' fitDimensions: fitDimensions, truncateAttachmentText: truncateAttachmentText,' +
    ' attachmentMime: attachmentMime, attachmentImageBase64: attachmentImageBase64,' +
    ' attachmentPromptBlock: attachmentPromptBlock,' +
    ' attachmentPromptHint: attachmentPromptHint, attachmentTextOnlyNote: attachmentTextOnlyNote,' +
    ' isImageRejection: isImageRejection, needsTextOnlyRetry: needsTextOnlyRetry,' +
    ' textOnlyFallbackUser: textOnlyFallbackUser,' +
    ' geminiPartsFor: geminiPartsFor, openAIUserContent: openAIUserContent,' +
    ' responsesInputFor: responsesInputFor, claudeContentFor: claudeContentFor,' +
    ' attachmentExportLabel: attachmentExportLabel,' +
    ' attachmentDefaultTopic: attachmentDefaultTopic, attachmentDefaultText: attachmentDefaultText,' +
    ' demoAttachmentAck: demoAttachmentAck })',
    ctx
  );
  return { api, calls };
}

/** Gemini generateContent 응답 1건 */
export function geminiOk(text) {
  return { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] };
}

export function geminiError(message) {
  return { error: { code: 503, message, status: 'UNAVAILABLE' } };
}

export function openAiOk(text) {
  return { choices: [{ message: { content: text } }] };
}

export function openAiError(message) {
  return { error: { message } };
}

export function fakeResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body || {}))
  };
}

/** 요청 URL에서 모델 이름만 뽑는다 (Gemini /generateContent, OpenAI chat.completions, responses 공통) */
export function modelOf(url) {
  const gemini = url.match(/models\/([^/:]+):generateContent/);
  if (gemini) return gemini[1];
  return null;
}

/** OpenAI 호환 요청(Groq·OpenRouter)의 본문에서 모델 이름을 뽑는다 */
export function bodyModelOf(call) {
  try { return JSON.parse(call.opts.body).model; } catch (e) { return null; }
}

export function abortError() {
  const e = new Error('The operation was aborted.');
  e.name = 'AbortError';
  return e;
}
