// test/ai-lotto.test.mjs
// 🍀 AI 로또복권 번호 발급기
//  · 역대 동행복권 로또 6/45 실제 당첨번호(1회~1253회)를 앱 안에서 직접 계산
//  · 다중통계(다중우주 반복 소거) · 3/6/9Hz 주파수 공명 · 이변번호 · 황금두꺼비 4모드
//  · 고정수(최대 5) / 제외수 규칙, 5개 AI 제공사, 발급 내역 저장
//  · 단일 HTML(downloads/ai-lotto.html)과 배포본(www/lotto/index.html)이 같은 빌드
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { buildLottoHtml } from '../tools/build-lotto.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const HTML_PATH = path.join(REPO_ROOT, 'www', 'lotto', 'index.html');
const SINGLE_PATH = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');
const single = fs.existsSync(SINGLE_PATH) ? fs.readFileSync(SINGLE_PATH, 'utf8') : '';

function extractCore(src) {
  const a = src.indexOf('/* @@LOTTO_CORE_START@@ */');
  const b = src.indexOf('/* @@LOTTO_CORE_END@@ */');
  if (a < 0 || b < 0) throw new Error('로또 엔진 구간을 찾지 못했습니다');
  return src.slice(a, b);
}

function loadLotto(globals = {}) {
  const drawsJson = html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1];
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout, ...globals
  });
  ctx.window = ctx;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(drawsJson);
  vm.runInContext(extractCore(html), ctx);
  return ctx.window.LottoCore;
}

const C = loadLotto();
const STATS = C.defaultStats();

function assertValidSet(set, sel) {
  assert.equal(set.length, 6, '6개');
  assert.deepEqual(set.slice().sort((a, b) => a - b), set, '오름차순');
  assert.equal(new Set(set).size, 6, '중복 없음');
  for (const n of set) assert.ok(n >= 1 && n <= 45, '1~45: ' + n);
  for (const f of (sel.fixed || [])) assert.ok(set.includes(f), '고정수 포함: ' + f);
  for (const x of (sel.excluded || [])) assert.ok(!set.includes(x), '제외수 배제: ' + x);
}

/* ───────────── 1. 실제 데이터 ───────────── */

test('역대 당첨번호 1,256회가 들어 있고 1회·최신회가 실제 값과 같다', () => {
  assert.equal(STATS.N, 1256);
  assert.equal(STATS.draws[0].no, 1);
  assert.deepEqual(STATS.draws[0].nums, [10, 23, 29, 33, 37, 40]);
  assert.equal(STATS.draws[0].bonus, 16);
  assert.equal(STATS.draws[0].date, '2002-12-07');
  const last = STATS.draws[STATS.N - 1];
  assert.equal(last.no, 1256);
  assert.equal(last.date, '2026-12-26');
  assert.deepEqual(last.nums, [9, 10, 15, 21, 23, 40]);
  assert.equal(last.bonus, 28);
  /* v25 — 1255회(2026-12-19)도 빠짐없이 들어 있다 */
  const prev = STATS.draws[STATS.N - 2];
  assert.equal(prev.no, 1255);
  assert.equal(prev.date, '2026-12-19');
  assert.deepEqual(prev.nums, [4, 14, 16, 23, 31, 45]);
  assert.equal(prev.bonus, 27);
});

test('모든 회차가 6개의 서로 다른 1~45 번호이고, 회차가 빠짐없이 이어진다', () => {
  for (let i = 0; i < STATS.draws.length; i++) {
    const d = STATS.draws[i];
    assert.equal(d.nums.length, 6);
    assert.equal(new Set(d.nums).size, 6, d.no + '회 중복');
    d.nums.forEach((n) => assert.ok(n >= 1 && n <= 45, d.no + '회 ' + n));
    assert.ok(d.bonus >= 1 && d.bonus <= 45);
    assert.ok(!d.nums.includes(d.bonus), d.no + '회 보너스 겹침');
    if (i > 0) assert.equal(d.no, STATS.draws[i - 1].no + 1, '회차 연속');
  }
});

test('통계는 실제 데이터에서 계산된다 — 총 출현 7,536회 · 9번 139회 · 평균 합계 138', () => {
  let total = 0;
  for (let n = 1; n <= 45; n++) total += STATS.freq[n];
  assert.equal(total, 1256 * 6);
  assert.equal(STATS.freq[9], 139);
  assert.ok(Math.abs(STATS.sumAvg - 138) < 1.5, '평균 합계 ' + STATS.sumAvg);
  assert.ok(STATS.gaps[18] > 0, '1256회에 안 나온 18번은 미출현 간격이 있다 (9번은 1256회 출현으로 0)');
  assert.equal(STATS.gaps[9], 0, '1256회 당첨번호 9번은 간격 0');
  assert.equal(STATS.oddHist[6] + STATS.oddHist[0] > 0, true);
});

test('새 회차를 직접 추가하면 통계가 즉시 갱신된다', () => {
  const r = C.addDraw(1257, '1 2 3 4 5 45', 6);
  assert.equal(r.ok, true);
  assert.equal(r.stats.N, 1257);
  assert.equal(r.stats.latestNo, 1257);
  assert.equal(C.validateDrawInput(1258, '1 2 3', 0).ok, false);
  assert.equal(C.validateDrawInput(1258, '1 2 3 4 5 5', 0).ok, false);
  C.storeRemove(C.EXTRA_KEY);
  C.invalidateStats();
  assert.equal(C.defaultStats().N, 1256);
});

/* ───────────── 2. 고정수 · 제외수 ───────────── */

test('고정수 5개까지, 제외수 39개까지 — 넘으면 이유를 알려 준다', () => {
  assert.equal(C.normalizeSelection([1, 2, 3, 4, 5], []).ok, true);
  const tooMany = C.normalizeSelection([1, 2, 3, 4, 5, 6], []);
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.message, /최대 5개/);
  const manyEx = C.normalizeSelection([], Array.from({ length: 40 }, (_, i) => i + 1));
  assert.equal(manyEx.ok, false);
  assert.match(manyEx.message, /제외수/);
});

test('고정수와 제외수가 겹치면 고정수가 이긴다', () => {
  const sel = C.normalizeSelection([7, 9], [9, 10, 11]);
  assert.equal(sel.ok, true);
  assert.deepEqual(Array.from(sel.fixed), [7, 9]);
  assert.deepEqual(Array.from(sel.excluded), [10, 11]);
});

/* ───────────── 3. 다중통계 (다중우주 반복 소거) ───────────── */

test('다중통계: 5단계로 45개가 6개까지 줄고, 고정수·제외수를 지킨다', () => {
  const sel = { fixed: [7, 23, 41], excluded: [1, 2, 3, 4] };
  const r = C.runMultiUniverse({ stats: STATS, seed: 'unit-multi', ...sel });
  assert.equal(r.ok, true);
  assertValidSet(r.numbers, sel);
  assert.equal(r.stages.length, 5);
  assert.equal(r.stages[0].from, 41);
  assert.equal(r.stages[r.stages.length - 1].to, 6);
  for (let i = 1; i < r.stages.length; i++) {
    assert.ok(r.stages[i].from <= r.stages[i - 1].to, '단계마다 줄어든다');
    r.stages[i].kept.forEach((n) => assert.ok(r.stages[i - 1].kept.includes(n), '살아남은 번호는 이전 후보'));
  }
  assert.equal(r.stages[2].kind, 'universe');
  assert.ok(r.stages[2].universe === undefined);
});

test('다중통계: 같은 씨앗이면 같은 번호, 씨앗이 다르면 다른 흐름', () => {
  const a = C.runMultiUniverse({ stats: STATS, seed: 'same' });
  const b = C.runMultiUniverse({ stats: STATS, seed: 'same' });
  assert.deepEqual(a.numbers, b.numbers);
  const c = C.runMultiUniverse({ stats: STATS, seed: 'other' });
  assert.equal(c.ok, true);
  assert.notDeepEqual(c.stages.map((s) => s.kept), a.stages.map((s) => s.kept));
});

/* ───────────── 4. 주파수 공명 ───────────── */

test('주파수: 🌍🌌 은하×지구 · 🪐 행성 · 🎵 솔페지오가 6개를 뽑고, 노드 45개의 에너지를 계산한다', () => {
  /* v20: 3·6·9Hz 칩이 빠져 직접 고르는 주파수는 은하×지구 · 행성 10종 · 솔페지오 9음계 */
  for (const hz of [C.COSMIC_HZ, 126.22, 528]) {
    const r = C.runFrequency({ stats: STATS, hz, seed: 'freq' + hz, fixed: [45], excluded: [44] });
    assert.equal(r.ok, true);
    assert.equal(r.hz, hz);
    assertValidSet(r.numbers, { fixed: [45], excluded: [44] });
    assert.equal(r.energy.length, 46);
    let maxE = 0;
    for (let n = 1; n <= 45; n++) maxE = Math.max(maxE, r.energy[n]);
    assert.ok(maxE <= 1.0001 && maxE > 0.5, '정규화된 에너지');
    assert.equal(Object.keys(r.positions).length, 45);
  }
  /* v20: 옛 3·6·9Hz 같은 모르는 값·예전 값은 첫 항목 🌍🌌 은하×지구로 */
  const bad = C.runFrequency({ stats: STATS, hz: 5, seed: 'x' });
  assert.equal(bad.hz, C.COSMIC_HZ, '없는 주파수는 🌍🌌 은하×지구로');
  assert.match(bad.hzLabel, /은하×지구/);
  for (const legacy of [3, 6, 9, 369]) {
    const r = C.runFrequency({ stats: STATS, hz: legacy, seed: 'gone' + legacy });
    assert.equal(r.hz, C.COSMIC_HZ, legacy + 'Hz 는 더 이상 제 주파수가 아니다');
  }
});

test('주파수: 자연 공명 — 9의 배수는 9Hz, 3의 배수는 6Hz에 더 잘 울린다', () => {
  assert.equal(C.naturalHarmonic(9), 9);
  assert.equal(C.naturalHarmonic(18), 9);
  assert.equal(C.naturalHarmonic(6), 6);
  assert.equal(C.naturalHarmonic(3), 6);
  assert.equal(C.naturalHarmonic(4), 3);
});

/* ───────────── 5. 이변번호 ───────────── */

test('이변번호: 가장 희귀한 특징을 모은 6개와 그 이유를 보여 준다', () => {
  const sel = { fixed: [7], excluded: [1, 2, 3] };
  const r = C.runAnomaly({ stats: STATS, seed: 'anomaly', ...sel, trials: 6000 });
  assert.equal(r.ok, true);
  assertValidSet(r.numbers, sel);
  assert.ok(r.probability > 0 && r.probability < 0.01);
  assert.ok(r.topPercent > 0 && r.topPercent <= 100, '상위 % ' + r.topPercent);
  assert.ok(r.rarityIndex >= 50 && r.rarityIndex <= 99);
  assert.ok(r.lines.length >= 5);
  assert.ok(r.lines.every((l) => l.title && l.detail));
  assert.ok(r.lines.some((l) => /합계/.test(l.title)));
  assert.ok(r.lines.some((l) => /홀|짝/.test(l.title)));
});

test('이변번호: 게임을 5개 뽑으면 하나에 몰리지 않고 서로 다른 조합이 나온다', () => {
  const r = C.issueGames('anomaly', { stats: STATS, games: 5, seed: 'variety' });
  assert.equal(r.ok, true);
  assert.equal(r.games.length, 5);
  const keys = new Set(r.games.map((g) => g.numbers.join(',')));
  assert.ok(keys.size >= 2, '서로 다른 조합 ' + keys.size);
});

/* ───────────── 6. 황금두꺼비 · 통합 발급 ───────────── */

test('두꺼비: 랜덤 6개 — 고정수 포함·제외수 배제', () => {
  const r = C.runToad({ stats: STATS, seed: 'toad', fixed: [7, 23], excluded: [1, 2, 3] });
  assert.equal(r.ok, true);
  assertValidSet(r.numbers, { fixed: [7, 23], excluded: [1, 2, 3] });
  assert.equal(r.moods.length, 6);
});

test('통합 발급: 1~5게임 모두 발급되고 게임 수가 정확하다', () => {
  for (const games of [1, 3, 5]) {
    const r = C.issueGames('multi', { stats: STATS, games, seed: 'g' + games, fixed: [9], excluded: [10] });
    assert.equal(r.ok, true);
    assert.equal(r.games.length, games);
    r.games.forEach((g) => assertValidSet(g.numbers, { fixed: [9], excluded: [10] }));
  }
  const capped = C.issueGames('toad', { stats: STATS, games: 9 });
  assert.equal(capped.games.length, 5, '최대 5게임');
});

test('제외수가 너무 많으면 발급을 막고 이유를 알려 준다', () => {
  const r = C.issueGames('multi', { stats: STATS, games: 1, excluded: Array.from({ length: 41 }, (_, i) => i + 1) });
  assert.equal(r.ok, false);
  assert.ok(r.message);
});

/* ───────────── 7. AI 제공사 ───────────── */

test('5개 제공사 설정 — 모델·발급 링크·엔드포인트', () => {
  assert.deepEqual(Array.from(C.PROVIDER_ORDER), ['gemini', 'chatgpt', 'claude', 'groq', 'openrouter']);
  for (const id of C.PROVIDER_ORDER) {
    const p = C.PROVIDERS[id];
    assert.ok(p.label && p.models.length >= 3);
    assert.match(p.signup, /^https:\/\//);
    assert.match(p.endpoint, /^https:\/\//);
    assert.ok(p.models.includes(p.model));
  }
});

test('API 키 정리 — 공백·Bearer·보이지 않는 글자는 조용히, 쓸 수 없는 글자는 분명히', () => {
  assert.equal(C.cleanApiKey('  sk-abc123  ', 'Gemini'), 'sk-abc123');
  assert.equal(C.cleanApiKey('Bearer sk-abc123'), 'sk-abc123');
  assert.equal(C.cleanApiKey('sk-a\u200b123'), 'sk-a123');
  assert.equal(C.cleanApiKey(''), '');
  assert.throws(() => C.cleanApiKey('sk-한글', 'Gemini'), /쓸 수 없는 글자/);
});

test('제공사별 요청 모양 — Gemini 쿼리키 · Claude 헤더 · OpenAI 베어러', () => {
  const g = C.providerRequest('gemini', 'gemini-3.6-flash', 'KEY123', '프롬프트');
  assert.match(g.url, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.6-flash:generateContent\?key=KEY123/);
  assert.equal(g.init.headers['Content-Type'], 'application/json');

  const cl = C.providerRequest('claude', 'claude-sonnet-4-5', 'KEY123', '프롬프트');
  assert.equal(cl.init.headers['x-api-key'], 'KEY123');
  assert.equal(cl.init.headers['anthropic-version'], '2023-06-01');
  assert.equal(cl.init.headers['anthropic-dangerous-direct-browser-access'], 'true');

  for (const id of ['chatgpt', 'groq', 'openrouter']) {
    const r = C.providerRequest(id, C.PROVIDERS[id].model, 'KEY123', '프롬프트');
    assert.equal(r.init.headers.Authorization, 'Bearer KEY123');
    const body = JSON.parse(r.init.body);
    assert.equal(body.model, C.PROVIDERS[id].model);
  }
});

test('AI 프롬프트에 모드·번호·고정수·제외수와 보장하지 않는다는 태도가 담긴다', () => {
  const prompt = C.aiPrompt({
    mode: 'multi', numbers: [7, 13, 18, 23, 27, 34],
    fixed: [7, 23], excluded: [1, 2],
    summary: { sum: 122, odd: 4, even: 2, consec: 0, avgSum: 138 }
  });
  assert.match(prompt, /다중통계/);
  assert.match(prompt, /7, 13, 18, 23, 27, 34/);
  assert.match(prompt, /고정한 번호: 7, 23/);
  assert.match(prompt, /제외한 번호: 1, 2/);
  assert.match(prompt, /보장하지 않는다/);
  assert.match(prompt, /한국어/);
});

test('제공사 응답에서 글자만 뽑아낸다', () => {
  assert.equal(C.extractAIText('gemini', { candidates: [{ content: { parts: [{ text: '안녕' }, { text: ' 하세요' }] } }] }), '안녕 하세요');
  assert.equal(C.extractAIText('chatgpt', { choices: [{ message: { content: '반가워요' } }] }), '반가워요');
  assert.equal(C.extractAIText('claude', { content: [{ type: 'text', text: '좋아요' }] }), '좋아요');
  assert.equal(C.extractAIText('groq', { choices: [{ message: { content: '굿' } }] }), '굿');
  assert.equal(C.extractAIText('openrouter', { choices: [{ text: '텍스트' }] }), '텍스트');
});

test('오류는 한국어로 — 401/429/404/500', () => {
  assert.match(C.apiErrorMessage(401, ''), /API 키/);
  assert.match(C.apiErrorMessage(429, ''), /한도/);
  assert.match(C.apiErrorMessage(404, ''), /모델/);
  assert.match(C.apiErrorMessage(500, ''), /혼잡/);
});

/* ───────────── 8. 발급 내역 ───────────── */

test('발급 내역: 저장 → 목록 → 복사용 텍스트 → 삭제', () => {
  C.historyClear();
  const entry = C.historyAdd({
    mode: 'freq', games: [{ numbers: [3, 6, 12, 15, 21, 24] }],
    fixed: [3], excluded: [1, 2], hz: 6
  });
  const list = C.historyList();
  assert.equal(list.length, 1);
  assert.equal(list[0].modeLabel, '〰️ 주파수');
  assert.equal(list[0].hz, 6);
  const text = C.formatHistoryText(list[0]);
  assert.match(text, /03 {2}06 {2}12 {2}15 {2}21 {2}24/);
  assert.match(text, /고정수: 3/);
  assert.match(text, /보장하지 않습니다/);
  C.historyRemove(entry.id);
  assert.equal(C.historyList().length, 0);
});

/* ───────────── 9. 단일 HTML · 배포본 ───────────── */

test('downloads/ai-lotto.html 은 www/lotto/index.html 과 같은 빌드다', () => {
  assert.ok(single.length > 700000, '단일 HTML 크기');
  assert.equal(single, html);
});

test('빌드는 최신 소스와 일치한다 (node tools/build-lotto.mjs)', () => {
  assert.equal(buildLottoHtml(REPO_ROOT), html);
});

test('단일 HTML: three.js 인라인 · 외부 스크립트 없음 · 2D 폴백 코드 포함', () => {
  assert.ok(!/<script[^>]+\bsrc\s*=/.test(html), '외부 스크립트 없음');
  const vendor = fs.readFileSync(path.join(REPO_ROOT, 'www', 'vendor', 'three.min.js'), 'utf8');
  assert.ok(html.includes(vendor.slice(0, 400)), 'three.min.js 인라인');
  assert.ok(html.includes('function build2D'), '2D Canvas 폴백');
  assert.ok(html.includes('detectWebGL'), 'WebGL 감지');
  assert.ok(html.includes('🖼 2D') || html.includes('2D 폴백'), '2D 배지');
});

test('5모드(v24 1:1 공명·공명 백테스트·AI 위원회)·45번호판·고정수/제외수·발급내역·면책 문구가 화면에 있다', () => {
  assert.equal(C.MODES.length, 5);
  assert.deepEqual(Array.from(C.MODES.map((m) => m.id)), ['multi', 'anomaly', 'pair', 'backtest', 'committee']);
  for (const t of ['다중통계', '이변번호', '1:1 공명', '공명 백테스트', 'AI 위원회']) {
    assert.ok(html.includes(t), '모드 ' + t);
  }
  assert.ok(html.includes('data-mode="multi"') === false);
  assert.ok(html.includes('id="pad"'));
  assert.ok(html.includes('🔒 고정'));
  assert.ok(html.includes('🚫 제외'));
  assert.ok(html.includes('lotto_history_v1'));
  assert.ok(html.includes('통계·AI·시뮬레이션은 재미와 참고용이며 실제 당첨을 보장하지 않습니다'));
  for (const url of ['aistudio.google.com/apikey', 'platform.openai.com/api-keys', 'console.anthropic.com/settings/keys', 'console.groq.com/keys', 'openrouter.ai/keys']) {
    assert.ok(html.includes(url), '키 발급 링크 ' + url);
  }
});

test('무대는 45개 번호 공과 3D 두꺼비 상태 머신을 담는다', () => {
  assert.ok(html.includes('makeBallSprite'));
  assert.ok(html.includes('CylinderGeometry(1.32'));
  for (const s of ['두리번', '혀', '꿀꺽', '힘주기', '💩']) assert.ok(html.includes(s), s);
  assert.ok(html.includes('new THREE.Scene('));
  assert.ok(html.includes('pointerdown'));
});

test('서비스워커: 하위 앱 이동이 루트 index.html 캐시를 덮어쓰지 않는다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /isShell/);
  assert.match(sw, /scopePath/);
  assert.ok(sw.includes("cache.put(request, copy.clone())"));
});

/* ───────────── 10. v2: 두꺼비 슬로우 타이머 ───────────── */

test('v2 두꺼비: 한 공에 v1(2.59초)보다 1.8~2.2배 느린 5초대 타이머로 차분하게 움직인다', () => {
  assert.equal(C.TOAD_PHASES.length, 7);
  const ids = C.TOAD_PHASES.map((p) => p.id);
  assert.deepEqual(Array.from(ids), ['idle', 'look', 'tongue', 'retract', 'swallow', 'strain', 'poop']);
  const total = C.toadPhaseTotal();
  assert.ok(Math.abs(total - 5.34) < 0.001, '합계 ' + total);
  const ratio = C.toadSlowRatio();
  assert.ok(ratio >= 1.8 && ratio <= 2.2, 'v1 대비 배속 ' + ratio);
  assert.ok(Math.abs(C.toadBallSeconds('slow') - total) < 1e-9);
  assert.ok(C.toadBallSeconds('fast') < C.toadBallSeconds('slow') * 0.65, '⚡ 빠르게는 확실히 빠르다');
  assert.equal(C.TOAD_SPEEDS.slow.label.includes('차분'), true);
  assert.equal(C.TOAD_SPEEDS.fast.label.includes('빠르게'), true);
});

test('v2 두꺼비: 슬로우·스피드 토글과 3D 디오라마 소품이 화면에 있다', () => {
  assert.ok(html.includes('id="speedToggle"'), '속도 토글');
  assert.ok(html.includes('🐢 차분'));
  assert.ok(html.includes('⚡ 빠르게'));
  for (const part of ['InstancedMesh', 'PCFSoftShadowMap', 'ACESFilmicToneMapping', 'TorusGeometry', 'coin', 'lantern', 'pondR']) {
    assert.ok(html.includes(part), '디오라마 소품 ' + part);
  }
  assert.ok(html.includes('연꽃'), '연꽃');
  assert.ok(html.includes('석등'), '석등');
  assert.ok(html.includes('황금 동전'), '황금 동전');
  assert.ok(html.includes('황금 연못') || html.includes('연못'), '연못');
});

/* ───────────── 11. v2: 주파수 (v19: 3종 + 솔페지오 9음계) ───────────── */

test('v2 주파수: v20 — 3·6·9Hz 칩은 빠지고 🌍🌌 은하×지구·🪐 행성·🎵 솔페지오 9음계를 받아들인다', () => {
  /* v20: 남은 직접 선택 항목은 🌍🌌 은하×지구 + 🪐 행성 10종, 그리고 🎵 솔페지오 9음계 */
  assert.equal(C.FREQUENCIES.length, 0, '3·6·9Hz 칩이 빠졌다');
  assert.deepEqual(Array.from(C.SOLFEGGIO.map((f) => f.hz)), [174, 285, 396, 417, 528, 639, 741, 852, 963]);
  assert.equal(C.PLANET_FREQUENCIES.length, 10);
  const colors = new Set();
  const beats = new Set();
  const list = [{ hz: C.COSMIC_HZ, label: C.frequencyProfile(C.COSMIC_HZ).label, color: C.frequencyProfile(C.COSMIC_HZ).color, beat: C.frequencyProfile(C.COSMIC_HZ).beat }]
    .concat(C.PLANET_FREQUENCIES, C.SOLFEGGIO);
  for (const f of list) {
    const r = C.runFrequency({ stats: STATS, hz: f.hz, seed: 'hz' + f.hz });
    assert.equal(r.ok, true);
    assert.equal(r.hz, f.hz, 'hz ' + f.hz);
    assert.equal(r.hzLabel, f.label);
    assert.equal(r.hzColor, f.color);
    assertValidSet(r.numbers, {});
    colors.add(r.hzColor);
    beats.add(r.hzBeat);
    for (let n = 1; n <= 45; n++) assert.ok(r.energy[n] >= 0 && r.energy[n] <= 1.0001);
  }
  assert.equal(colors.size, list.length, '주파수마다 우주 색이 다르다');
  assert.equal(beats.size, list.length, '주파수마다 파동 주기가 다르다');
  const fb = C.runFrequency({ stats: STATS, hz: 5, seed: 'x' });
  assert.equal(fb.hz, C.COSMIC_HZ, '없는 주파수는 🌍🌌 은하×지구로');
});

test('v2 주파수: 하모닉 공명식이 주파수마다 다르다 (🌍🌌 은하×지구 · 🪐 태양 126.22 · 솔페지오 528 사랑 · 963 왕관)', () => {
  /* 솔페지오 528Hz 는 5·2·8, 963Hz 는 9·6·3 순서로 울린다 */
  assert.equal(C.harmonicFor(5, 528), 1, '528Hz 는 끝수 5가 가장 잘 울린다');
  assert.ok(C.harmonicFor(6, 639) > C.harmonicFor(3, 639), '639Hz 는 6이 더 잘 울린다');
  assert.equal(C.harmonicFor(36, 963), 1, '963Hz 는 끝수 9가 가장 잘 울린다');
  assert.ok(C.harmonicFor(9, 963) > C.harmonicFor(3, 963));
  /* 행성 — ☀️ 태양 126.22Hz 는 1·2·6 순서 */
  assert.equal(C.harmonicFor(1, 126.22), 1, '126.22Hz 는 1·2·6 자리가 가장 잘 울린다');
  assert.ok(C.harmonicFor(1, 126.22) > C.harmonicFor(9, 126.22));
  /* 🌍🌌 은하×지구 — 7.83 의 끝수 7·8·3 과 1,420.4 의 자리수 1·4·2 */
  assert.ok(Math.abs(C.harmonicFor(17, C.COSMIC_HZ) - 0.925) < 1e-9);
  assert.ok(C.harmonicFor(17, C.COSMIC_HZ) > C.harmonicFor(5, C.COSMIC_HZ));
  /* 옛 3·6·9Hz 값은 더 이상 따로 울리지 않고 은하×지구 프로필로 이어진다 */
  assert.equal(C.frequencyProfile(3).hz, C.COSMIC_HZ);
  assert.equal(C.frequencyProfile(9).hz, C.COSMIC_HZ);
});

test('v2 주파수: 같은 주파수·씨앗이면 같은 결과, 주파수가 다르면 에너지 분포가 다르다', () => {
  const a = C.runFrequency({ stats: STATS, hz: 369, seed: 'same-hz' });
  const b = C.runFrequency({ stats: STATS, hz: 369, seed: 'same-hz' });
  assert.deepEqual(Array.from(a.numbers), Array.from(b.numbers));
  const c = C.runFrequency({ stats: STATS, hz: 963, seed: 'same-hz' });
  const diff = [];
  for (let n = 1; n <= 45; n++) if (Math.abs(a.energy[n] - c.energy[n]) > 1e-6) diff.push(n);
  assert.ok(diff.length >= 40, '에너지가 다른 번호 ' + diff.length);
});

/* ───────────── 12. v2: 우주 궤도 뒤섞임 ───────────── */

test('v2 궤도: 번호마다 결정적인 3D 궤도가 있고 시간이 지나면 좌표가 계속 바뀐다', () => {
  for (const n of [1, 9, 23, 44, 45]) {
    const p0 = C.orbitPos(n, 0, 3);
    const p1 = C.orbitPos(n, 1.4, 3);
    const p2 = C.orbitPos(n, 1.4, 3);
    assert.deepEqual([p1.x, p1.y, p1.z], [p2.x, p2.y, p2.z], '같은 시간이면 같은 좌표');
    const moved = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
    assert.ok(moved > 0.15, n + '번 이동 ' + moved.toFixed(2));
    assert.ok(p0.radius >= 2.4 && p0.radius <= 8.6, n + '번 궤도 반경 ' + p0.radius);
  }
  /* 45개가 동시에 움직이며 서로의 순서(가까운 번호)도 바뀐다 */
  const moved = [];
  for (let n = 1; n <= 45; n++) {
    const a = C.orbitPos(n, 0, 6);
    const b = C.orbitPos(n, 3.2, 6);
    moved.push(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z));
  }
  assert.ok(moved.filter((m) => m > 0.2).length >= 40, '거의 모든 번호가 유영');
  /* 좌우 순서가 시간에 따라 바뀐다 = 가만히 서 있지 않고 계속 뒤섞인다 */
  const orderX = (t) => {
    const arr = [];
    for (let n = 1; n <= 45; n++) arr.push({ n, x: C.orbitPos(n, t, 9).x });
    arr.sort((a, b) => a.x - b.x);
    return arr.map((a) => a.n);
  };
  const o0 = orderX(0), o4 = orderX(4);
  let swapped = 0;
  for (let i = 0; i < o0.length; i++) if (o0[i] !== o4[i]) swapped++;
  assert.ok(swapped >= 20, '좌우 순서가 바뀐 번호 ' + swapped);
});

/* ───────────── 13. v2: 발급 내역 비교표 · 공통 번호 ───────────── */

test('v2 공통번호: 여러 게임에서 2회 이상 나온 번호를 세고 많은 순으로 정렬한다', () => {
  const items = [
    { games: [{ numbers: [3, 7, 16, 22, 32, 41] }] },
    { games: [{ numbers: [7, 16, 22, 25, 32, 44] }, { numbers: [1, 16, 22, 30, 33, 45] }] }
  ];
  const r = C.commonNumbers(items);
  assert.equal(r.games, 3);
  assert.equal(r.counts[16], 3);
  assert.equal(r.counts[22], 3);
  assert.equal(r.counts[7], 2);
  assert.equal(r.counts[1], 1);
  assert.deepEqual(Array.from(r.dupes.map((d) => d.n)).slice(0, 2), [16, 22]);
  assert.equal(r.dupes.every((d) => d.count >= 2), true);
  assert.equal(r.dupes.find((d) => d.n === 7).count, 2);
  assert.equal(r.counts[99], undefined);
  assert.equal(C.commonNumbers([]).dupes.length, 0);
});

test('v2 내역: 비교표(모드·시간·6개 번호)와 공통 숫자 요약·금색 배지가 화면에 있다', () => {
  for (const part of ['cmp-table', '공통 출현 숫자', 'common-chip', 'data-c', 'rowspan', '고정수로 넣기']) {
    assert.ok(html.includes(part), part);
  }
  assert.ok(html.includes('toggleFixed'), '고정수 바로 넣기');
  assert.ok(html.includes('commonNumbers'), '집계 엔진');
});

/* ───────────── 14. v2: 3D 우주 무대 ───────────── */

test('v2 우주 무대: LottoUniverse · 별/성운/은하 · 파동 정렬 코드가 들어 있다', () => {
  for (const part of ['LottoUniverse', 'nebulaTexture', 'starField', 'galaxy', 'FREQ_STYLES' in {} ? '' : 'STYLES', 'wavePool', 'resonate', 'orbitPos']) {
    assert.ok(html.includes(part), part);
  }
  assert.ok(html.includes('id="freqCanvas"'), '우주 캔버스');
  assert.ok(html.includes('function build2D'), '2D 폴백');
  assert.ok(html.includes('WebGL') && html.includes('2D · 크롬에서 열면 3D'), '3D/2D 배지');
  assert.ok(html.includes('data-hz="cosmic"'), 'v20: 첫 항목 🌍🌌 은하×지구 버튼');
  assert.ok(!html.includes('data-hz="3"') && !html.includes('data-hz="6"') && !html.includes('data-hz="9"'), 'v20: 3·6·9Hz 버튼은 빠졌다');
  assert.ok(!html.includes('data-hz="369"'), 'v19: 369Hz 버튼은 빠졌다');
  assert.ok(!html.includes('data-hz="963"'), 'v19: 963Hz 버튼은 빠졌다(솔페지오 9음계의 제 음)');
  assert.ok(html.includes('btnSolfeggio'), 'v19: 🎵 솔페지오 9음계 버튼');
});

test('v2 우주 무대: 파동이 퍼진 뒤 6개가 카메라 앞으로 정렬하고 그 뒤에 완료 이벤트가 난다', () => {
  assert.ok(C.UNIVERSE_TIMING.wave > 0.8 && C.UNIVERSE_TIMING.wave < 2.4);
  assert.ok(C.UNIVERSE_TIMING.align > 0.8);
  assert.ok(C.UNIVERSE_TIMING.total >= C.UNIVERSE_TIMING.wave + C.UNIVERSE_TIMING.align - 0.2);
  assert.ok(html.includes('resonate'));
  assert.ok(html.includes('state.formation'));
});

/* ───────────── 15. v3: 가변 N인 AI 위원회 ───────────── */

function committeeWithKeys(keys) {
  const c = C.defaultCommittee();
  keys.forEach((k, i) => { if (k != null) c.slots[i].key = k; });
  return c;
}

test('v3 위원회: 키 1개 = 위원 1명 — 임의로 3역할로 쪼개지 않는다 (1:1 원칙)', () => {
  assert.equal(C.COMMITTEE_SLOTS, 5);
  assert.equal(C.COMMITTEE_MIN, 2);
  assert.equal(C.COMMITTEE_MAX, 5);

  const one = C.committeeMembers(committeeWithKeys(['k-gemini']));
  assert.equal(one.length, 1, '키 1개면 1인 위원');
  assert.equal(one[0].demo, false);
  assert.equal(one[0].provider, 'gemini');
  assert.equal(one[0].slot, 1);
  assert.equal(one[0].perspective, 'stat', '1번 슬롯은 정통 통계파');

  const two = C.committeeMembers(committeeWithKeys(['k1', null, 'k2']));
  assert.equal(two.length, 2, '키 2개면 2인 위원회');
  assert.deepEqual(Array.from(two.map((m) => m.slot)), [1, 3]);
  assert.equal(two[1].provider, 'claude', '3번 슬롯 제공사');

  const three = C.committeeMembers(committeeWithKeys(['a', 'b', 'c']));
  assert.equal(three.length, 3);
  const four = C.committeeMembers(committeeWithKeys(['a', 'b', 'c', 'd']));
  assert.equal(four.length, 4);
  const five = C.committeeMembers(committeeWithKeys(['a', 'b', 'c', 'd', 'e']));
  assert.equal(five.length, 5);
  assert.deepEqual(Array.from(five.map((m) => m.perspective)),
    ['stat', 'contrarian', 'flow', 'balance', 'multiverse'], '위원마다 고유 관점');

  /* 같은 키를 두 슬롯에 넣어도 위원은 슬롯 수만큼 (키를 재사용해도 2명) */
  const dup = C.committeeMembers(committeeWithKeys(['same-key', 'same-key']));
  assert.equal(dup.length, 2);
  assert.equal(dup[0].key, dup[1].key);

  /* 스위치·3역할 흔적은 어디에도 남지 않는다 */
  assert.equal(html.includes('3역할'), false);
  assert.equal(html.includes('oneKeyThreeRoles'), false);
  for (const m of C.committeeMembers(C.defaultCommittee())) assert.equal(m.demo, true, '키 0개는 데모');
});

test('v3 위원회: 키가 없으면 데모 위원회 — 인원을 골라도 명확히 데모로 표시된다', () => {
  const c = C.defaultCommittee();
  assert.equal(c.demoCount, 3);
  assert.equal(C.committeeMembers(c, { demoCount: 2 }).length, 2);
  assert.equal(C.committeeMembers(c, { demoCount: 5 }).length, 5);
  const st = C.committeeStatus(c);
  assert.equal(st.demo, true);
  assert.match(st.text, /체험 모드/);
  assert.match(st.text, /내장 엔진/);
  assert.equal(C.committeeMembers(c, { demo: false }).length, 0);
});

test('v3 위원회: 1인·3인·5인 상태 문구가 정직하다', () => {
  const one = C.committeeStatus(committeeWithKeys(['k']));
  assert.equal(one.count, 1);
  assert.equal(one.keys, 1);
  assert.match(one.text, /1인 위원 \(단독\)/);
  const three = C.committeeStatus(committeeWithKeys(['a', null, 'c', null, 'e']));
  assert.equal(three.count, 3);
  assert.match(three.text, /3인 위원회/);
  assert.match(three.text, /1·3·5번 위원/);
});

test('v3 위원회 설정: 슬롯 5개 저장·불러오기 — 제공사·모델·키·관점', () => {
  C.storeRemove(C.COMMITTEE_KEY);
  const def = C.loadCommittee();
  assert.equal(def.slots.length, 5);
  assert.deepEqual(Array.from(def.slots.map((s) => s.provider)),
    ['gemini', 'chatgpt', 'claude', 'groq', 'openrouter']);
  def.slots[1].key = ' sk-test ';
  def.slots[1].provider = 'groq';
  def.slots[1].model = 'openai/gpt-oss-120b';
  def.slots[1].perspective = 'balance';
  def.demoCount = 4;
  C.saveCommittee(def);
  const back = C.loadCommittee();
  /* v8: 키 앞뒤 공백·줄바꿈은 저장·불러오기에서 자동 제거된다 */
  assert.equal(back.slots[1].key, 'sk-test');
  assert.equal(back.slots[1].provider, 'groq');
  assert.equal(back.slots[1].model, 'openai/gpt-oss-120b');
  assert.equal(back.slots[1].perspective, 'balance');
  assert.equal(back.demoCount, 4);

  const bad = C.normalizeCommittee({ slots: [{ provider: 'nope', perspective: 'nope' }], demoCount: 99 });
  assert.equal(bad.slots[0].provider, 'gemini');
  assert.equal(bad.slots[0].perspective, 'stat');
  assert.equal(bad.demoCount, 5);
  C.storeRemove(C.COMMITTEE_KEY);
});

test('v3 위원회 프롬프트: 관점·1,256회 통계·고정수·제외수·JSON 출력을 담는다', () => {
  const c = committeeWithKeys(['a', 'b', 'c']);
  const members = C.committeeMembers(c);
  const prompt = C.committeePrompt(members[1], {
    stats: STATS, fixed: [7, 23], excluded: [1, 2, 3], statsLine: C.committeeStatsLine(STATS)
  });
  assert.match(prompt, /2번 위원/);
  assert.match(prompt, /이변·역발상파/);
  assert.match(prompt, /1,256회/);
  assert.match(prompt, /고정수: 7, 23/);
  assert.match(prompt, /제외수: 1, 2, 3/);
  assert.match(prompt, /JSON/);
  assert.match(prompt, /numbers/);
  assert.match(prompt, /reason/);
  assert.match(prompt, /보장하지 않는다/);
});

test('v3 위원회 응답 파싱: JSON·코드펜스·평문 모두 6개로, 고정수 포함·제외수 배제', () => {
  const a = C.parseCommitteeReply('{"numbers":[3,7,16,22,32,41],"reason":"출현 상위 중심"}');
  assert.equal(a.ok, true);
  assert.deepEqual(Array.from(a.numbers), [3, 7, 16, 22, 32, 41]);
  assert.equal(a.reason, '출현 상위 중심');
  assert.equal(a.source, 'json');
  assert.equal(a.repaired, false);

  const fenced = C.parseCommitteeReply('```json\n{"numbers":[1,2,3,4,5,6],"reason":"연속"}\n```');
  assert.deepEqual(Array.from(fenced.numbers), [1, 2, 3, 4, 5, 6]);

  const plain = C.parseCommitteeReply('제 선택은 번호: 5, 11, 18, 26, 33, 44 입니다. 이유는 흐름입니다.');
  assert.equal(plain.ok, true);
  assert.deepEqual(Array.from(plain.numbers), [5, 11, 18, 26, 33, 44]);
  assert.equal(plain.source, 'text');

  /* 고정수는 반드시 들어가고 제외수는 빠진다 + 항상 6개 */
  const fixed = C.parseCommitteeReply('{"numbers":[1,2,3,4,5,6],"reason":"x"}', { fixed: [9, 23], excluded: [1, 2] });
  assert.equal(fixed.ok, true);
  assert.equal(fixed.numbers.length, 6);
  assert.ok(fixed.numbers.includes(9) && fixed.numbers.includes(23));
  assert.ok(!fixed.numbers.includes(1) && !fixed.numbers.includes(2));
  assert.equal(fixed.repaired, true);

  /* 중복·범위 밖·1,253회 같은 숫자를 잘못 줍지 않는다 */
  const dup = C.parseCommitteeReply('{"numbers":[7,7,7,8,9,10],"reason":"중복"}');
  assert.equal(dup.numbers.length, 6);
  assert.equal(new Set(dup.numbers).size, 6);
  const noise = C.parseCommitteeReply('역대 1,253회 통계에서 1, 3, 7을 골랐습니다. 5, 11, 20, 33, 41도.');
  assert.equal(noise.numbers.length, 6);

  /* 쓸 수 없는 답이어도 정해진 제외수 안에서 6개를 채운다 */
  const empty = C.parseCommitteeReply('번호를 고르지 못했습니다', { excluded: [1, 2, 3, 4, 5] });
  assert.equal(empty.ok, true);
  assert.equal(empty.numbers.length, 6);
  assert.ok(![1, 2, 3, 4, 5].some((n) => empty.numbers.includes(n)));
});

test('v3 위원회 공통 번호: 2명 이상 겹친 번호를 횟수와 함께 많은 순으로 모은다', () => {
  const members = [
    { index: 1, emoji: '📊', numbers: [3, 7, 16, 22, 32, 41] },
    { index: 2, emoji: '🌪️', numbers: [7, 16, 22, 25, 33, 44] },
    { index: 3, emoji: '⚡', numbers: [7, 11, 16, 22, 30, 38] }
  ];
  const r = C.committeeCommon(members);
  assert.equal(r.members, 3);
  assert.equal(r.counts[7], 3);
  assert.equal(r.counts[16], 3);
  assert.equal(r.counts[22], 3);
  assert.equal(r.counts[3], 1);
  assert.equal(r.maxCount, 3);
  assert.deepEqual(Array.from(r.dupes.map((d) => d.n)), [7, 16, 22]);
  assert.equal(r.dupes.every((d) => d.count >= 2), true);
  assert.equal(r.shared[7], 3);
  assert.equal(r.shared[3], undefined);
  assert.equal(C.committeeCommon([{ numbers: [1, 2, 3, 4, 5, 6] }]).dupes.length, 0);
});

test('v3 위원회 내장 엔진: 관점마다 다른 6개와 한 줄 이유 — 고정수·제외수 준수', () => {
  const stats = STATS;
  const ctx = { stats, fixed: [7], excluded: [1, 2, 3], seed: 'unit-committee' };
  const seen = new Set();
  for (const p of C.PERSPECTIVES) {
    const member = { index: 1, perspective: p.id, name: p.name, emoji: p.emoji };
    const nums = C.committeeLocalPick(member, ctx);
    assert.equal(nums.length, 6);
    assert.ok(nums.includes(7), '고정수 포함');
    assert.ok(![1, 2, 3].some((n) => nums.includes(n)), '제외수 배제');
    assert.equal(new Set(nums).size, 6);
    const reason = C.committeeLocalReason(member, nums, stats);
    assert.ok(reason && reason.length >= 8, p.id + ' 이유');
    seen.add(nums.join(','));
  }
  assert.ok(seen.size >= 2, '관점마다 다른 답');
});

test('v3 위원회 소집: 3인 키 → 3명이 각자 6개·이유, 공통 번호 집계 (모의 API)', async () => {
  const c = committeeWithKeys(['k1', 'k2', 'k3']);
  const replies = [
    '{"numbers":[3,7,16,22,32,41],"reason":"출현 상위 중심"}',
    '{"numbers":[7,16,22,25,33,44],"reason":"차가운 번호 승부"}',
    '{"numbers":[7,11,16,22,30,38],"reason":"최근 흐름 추종"}'
  ];
  let calls = 0;
  const res = await C.runCommittee({
    stats: STATS, committee: c, seed: 'unit-run', fixed: [7], excluded: [1, 2],
    callAI: (member, prompt) => {
      assert.match(prompt, new RegExp(member.index + '번 위원'));
      calls++;
      return Promise.resolve({ text: replies[(member.index - 1) % replies.length], model: member.model });
    }
  });
  assert.equal(res.ok, true);
  assert.equal(res.mode, 'committee');
  assert.equal(res.size, 3);
  assert.equal(calls, 3);
  for (const m of res.members) {
    assert.equal(m.ai, true);
    assert.equal(m.numbers.length, 6);
    assert.ok(m.numbers.includes(7), '고정수 포함');
    assert.ok(!m.numbers.includes(1) && !m.numbers.includes(2));
    assert.ok(m.reason);
  }
  assert.equal(res.common.counts[7], 3);
  assert.equal(res.common.counts[16], 3);
  assert.deepEqual(Array.from(res.common.dupes.map((d) => d.n)).slice(0, 2), [7, 16]);
  assert.equal(res.demo, false);
  assert.match(res.note, /3인 위원회/);
});

test('v3 위원회 소집: AI가 실패한 위원은 같은 관점의 내장 엔진이 대신하고 전체는 계속된다', async () => {
  const c = committeeWithKeys(['ok', 'bad']);
  const res = await C.runCommittee({
    stats: STATS, committee: c, seed: 'unit-fail', fixed: [23], excluded: [1],
    callAI: (member) => member.slot === 2
      ? Promise.reject(new Error('API 키가 거부되었습니다'))
      : Promise.resolve({ text: '{"numbers":[5,9,23,28,31,40],"reason":"통계 상위"}' })
  });
  assert.equal(res.ok, true);
  assert.equal(res.size, 2);
  assert.equal(res.members[0].ai, true);
  assert.equal(res.members[1].ai, false);
  assert.match(res.members[1].note, /API 키/);
  for (const m of res.members) {
    assert.equal(m.numbers.length, 6);
    assert.ok(m.numbers.includes(23));
    assert.ok(!m.numbers.includes(1));
  }
});

test('v3 위원회 소집: 키가 없으면 데모 3인이 내장 엔진으로 돌고 AI를 부르지 않는다', async () => {
  const c = C.defaultCommittee();
  let called = 0;
  const res = await C.runCommittee({
    stats: STATS, committee: c, seed: 'unit-demo',
    callAI: () => { called++; return Promise.resolve({ text: '{}' }); }
  });
  assert.equal(res.ok, true);
  assert.equal(res.size, 3);
  assert.equal(called, 0);
  assert.equal(res.demo, true);
  assert.match(res.note, /체험 3명/);
  res.members.forEach((m) => assert.equal(m.demo, true));
});

test('v3 위원회 화면: 슬롯 설정·결과표·내 6개·공통 번호 체크사항이 들어 있다', () => {
  for (const part of [
    'id="committeeCard"', 'id="committeeTable"', 'id="committeePicked"', 'id="committeeCommon"',
    '위원회 공통 번호 체크사항', 'cm-common-chip', 'cm-ball', 'data-pickmember', 'data-common',
    'data-cslot', 'data-ckey', '키 1개 = 위원 1명', '이 조합 체크', '내 6개',
    '공통 번호 고정수에 담기', '체험 인원'
  ]) assert.ok(html.includes(part), part);
  assert.ok(html.includes('runCommittee'), '소집 엔진');
  assert.ok(html.includes('parseCommitteeReply'), '응답 파서');
  assert.ok(html.includes('v === "3"'), '?v=3 딥링크');
  assert.ok(html.includes('lotto_committee_v1'), '위원회 설정 저장');
});
