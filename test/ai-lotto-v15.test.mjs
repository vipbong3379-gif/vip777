// test/ai-lotto-v15.test.mjs
// 🌀 AI 로또 v15 — 「프랙탈 우주 + 🤖 실시간 조율」
//   ① φ(1.618) 자기닮음 — 황금각 137.5°, 미시:중주기:대주기 = φ²:φ:1
//   ② fractalResonance — 순간 파동·최근 3주 잔향·역대 통계 흐름을 합산, 회차가 바뀌면 다시 그려진다
//   ③ 〰️ 주파수·⚛️ 1:1 공명 결과에 프랙탈 3층·상위 후보·위상이 담긴다
//   ④ AI 실시간 조율 — 브리프/프롬프트/JSON 파싱/적용, 실패·시간 초과·해석 실패 시 내장 폴백
//   ⑤ 키 자동 탐색 (설정 기본 → 다른 제공사 → 위원회 슬롯)
//   ⑥ 화면 — 조율 HUD·결과 카드·?v=15 / 3D·2D 프랙탈 무대와 드로우콜 96 예산
//   ⑦ sw.js 캐시 v30 · downloads/ai-lotto.html 동기화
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
const threeSrc = (() => {
  const a = html.indexOf('/* @@LOTTO_3D_START@@ */');
  const b = html.indexOf('/* @@LOTTO_3D_END@@ */');
  return html.slice(a, b);
})();

const rawDraws = JSON.parse(html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1]);
const LAST = rawDraws[rawDraws.length - 1];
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

/* ───────────── 1. φ 자기닮음 사양 ───────────── */

test('v15 프랙탈: φ 1.618 · 황금각 137.5° · 미시:중주기:대주기 = φ²:φ:1', () => {
  assert.ok(Math.abs(C.PHI - 1.618033988749895) < 1e-12);
  assert.ok(Math.abs(C.GOLDEN_ANGLE_DEG - 137.50776405003785) < 1e-9);
  assert.deepEqual(plain(C.FRACTAL_SCALES), [1, C.PHI, C.PHI * C.PHI]);

  const w = C.fractalWeights();
  assert.ok(Math.abs(w.micro + w.mid + w.macro - 1) < 1e-9, '세 층의 몫 합 1');
  assert.ok(Math.abs(w.micro / w.mid - C.PHI) < 1e-9, '미시/중주기 = φ');
  assert.ok(Math.abs(w.mid / w.macro - C.PHI) < 1e-9, '중주기/대주기 = φ');

  const spec = C.fractalSpec();
  assert.equal(spec.layers.length, 3);
  assert.deepEqual(plain(spec.layers.map((l) => l.id)), ['macro', 'mid', 'micro']);
  assert.ok(spec.layers[1].geometry.includes('137.5'), '지구 궤도는 황금각 137.5°');
  assert.ok(Math.abs(spec.layers[0].scale / spec.layers[1].scale - C.PHI) < 1e-9);
  assert.ok(Math.abs(spec.layers[1].scale / spec.layers[2].scale - C.PHI) < 1e-9);
});

test('v15 프랙탈: 황금각 소용돌이는 점마다 정확히 137.5°씩 돌고 φ 배로 커져도 같은 모양이다', () => {
  const a = C.goldenSpiralPoint(0, { count: 45, radius: 1 });
  const b = C.goldenSpiralPoint(1, { count: 45, radius: 1 });
  const diff = ((b.angleDeg - a.angleDeg) % 360 + 360) % 360;
  assert.ok(Math.abs(diff - C.GOLDEN_ANGLE_DEG) < 1e-6, '연속한 두 점의 각도 차 ' + diff);

  /* 반지름을 φ 로 키운 소용돌이는 각도 배열이 똑같다 — 자기닮음 */
  const s1 = [], s2 = [];
  for (let i = 0; i < 12; i++) {
    s1.push(C.goldenSpiralPoint(i, { count: 45, radius: 2 }));
    s2.push(C.goldenSpiralPoint(i, { count: 45, radius: 2 * C.PHI }));
  }
  for (let i = 0; i < 12; i++) {
    assert.ok(Math.abs(s1[i].angle - s2[i].angle) < 1e-12, '각도는 그대로');
    assert.ok(Math.abs(s2[i].radius / s1[i].radius - C.PHI) < 1e-12, '반지름만 φ 배');
  }
  /* 층마다 φ 배로 커지는 파문 고리 */
  const rings = C.fractalRingRadii(2, 3);
  assert.deepEqual(plain(rings.map((r) => Math.round(r * 1e9) / 1e9)), plain([2, Math.round(2 * C.PHI * 1e9) / 1e9, Math.round(2 * C.PHI * C.PHI * 1e9) / 1e9]));
});

/* ───────────── 2. 프랙탈 공명 계산 ───────────── */

test('v15 프랙탈 공명: 세 층을 φ²:φ:1 몫으로 합산하고 값은 0~1 로 정규화된다', () => {
  const pool = [];
  for (let n = 1; n <= 45; n++) pool.push(n);
  const fr = C.fractalResonance({ stats: STATS, pool });
  const w = C.fractalWeights();
  assert.equal(fr.layers.micro.length, 46);
  for (let n = 1; n <= 45; n++) {
    assert.ok(fr.layers.micro[n] >= 0 && fr.layers.micro[n] <= 1);
    assert.ok(fr.index[n] >= 0 && fr.index[n] <= 1);
    const raw = w.micro * fr.layers.micro[n] + w.mid * fr.layers.mid[n] + w.macro * fr.layers.macro[n];
    assert.ok(Math.abs(fr.raw[n] - raw) < 1e-12, '프랙탈 지수는 세 층의 가중 합');
  }
  ['micro', 'mid', 'macro'].forEach((k) => assert.ok(fr.energies[k] >= 0 && fr.energies[k] <= 1, k + ' ' + fr.energies[k]));
  const again = C.fractalResonance({ stats: STATS, pool });
  assert.deepEqual(plain(again.index), plain(fr.index), '같은 데이터는 같은 지형');
});

test('v15 프랙탈 공명: 새 회차가 들어오면 대주기(통계 흐름)와 중주기(잔향)가 다시 그려진다', () => {
  const pool = [];
  for (let n = 1; n <= 45; n++) pool.push(n);
  const base = C.fractalResonance({ stats: STATS, pool });
  const draws2 = JSON.parse(JSON.stringify(STATS.draws));
  draws2[draws2.length - 1].nums = [1, 3, 9, 22, 35, 44];
  const stats2 = C.computeStats(draws2);
  const next = C.fractalResonance({ stats: stats2, pool });
  let midDiff = 0, macroDiff = 0;
  for (let n = 1; n <= 45; n++) {
    if (Math.abs(base.layers.mid[n] - next.layers.mid[n]) > 1e-9) midDiff++;
    if (Math.abs(base.layers.macro[n] - next.layers.macro[n]) > 1e-9) macroDiff++;
  }
  assert.ok(midDiff >= 10, '중주기(최근 3주 잔향)가 바뀐 번호 ' + midDiff + '개');
  assert.ok(macroDiff >= 1, '대주기(역대 통계)도 바뀐 번호 ' + macroDiff + '개');
});

/* ───────────── 3. 두 메뉴 결과에 반영 ───────────── */

test('v15 주파수: 결과에 프랙탈 3층·상위 후보 14개·위상이 담긴다', () => {
  const r = C.runFrequency({ stats: STATS, hz: 528, seed: 'v15-freq' });
  assert.equal(r.ok, true);
  assert.ok(r.fractal && r.fractal.layers && r.fractal.weights, '프랙탈 지형');
  assert.equal(r.candidates.length, 14, 'AI 에 넘길 상위 후보 14개');
  /* v16 부터 행성 배경파가 같은 눈금 안에서 순서를 가르므로 0.1% 눈금 안의 차이를 허용한다 */
  for (let i = 1; i < r.candidates.length; i++) assert.ok(r.candidates[i - 1].score + 0.001 >= r.candidates[i].score, '점수 내림차순');
  r.candidates.forEach((c) => {
    assert.ok(c.n >= 1 && c.n <= 45);
    assert.ok(c.layers.micro >= 0 && c.layers.micro <= 1);
    assert.ok(['미시', '중주기', '대주기'].indexOf(c.dominant) >= 0);
    assert.ok(c.hz > 0 && c.harmonic >= 1);
  });
  assert.ok(r.phases && r.phases.galaxy >= 0 && r.phases.earth >= 0 && r.phases.freq >= 0, '은하·지구·주파수 위상');
  assert.ok(r.note.includes('프랙탈'), r.note);
  /* v13 4중 공명의 몫은 그대로 남는다 */
  assert.equal(r.fourFold.interference, 0.6);
  assert.equal(r.fourFold.harmonic, 0.15);
  assert.equal(r.fourFold.echo, 0.25);
  const again = C.runFrequency({ stats: STATS, hz: 528, seed: 'v15-freq' });
  assert.deepEqual(plain(again.numbers), plain(r.numbers));
  assert.deepEqual(plain(again.candidates), plain(r.candidates));
});

test('v15 1:1: 발신번호마다 상위 후보 4개와 프랙탈 층이 담긴다', () => {
  const r = C.runPair({ stats: STATS, seed: 'v15-pair' });
  assert.equal(r.ok, true);
  assert.equal(r.candidatesBySource.length, 6);
  assert.ok(r.fractal && r.fractal.weights, '프랙탈 지형');
  assert.ok(r.fractalPhase && r.fractalPhase.galaxy >= 0, '프랙탈 위상');
  r.candidatesBySource.forEach((sb, i) => {
    assert.equal(sb.from, r.pairs[i].from);
    assert.equal(sb.candidates.length, 4, '각 발신번호의 후보 4개');
    assert.equal(sb.candidates[0].to, r.pairs[i].to, '1위가 락온된 짝');
    for (let j = 1; j < sb.candidates.length; j++) assert.ok(sb.candidates[j - 1].pct >= sb.candidates[j].pct);
    sb.candidates.forEach((c) => {
      assert.ok(c.pct > 0 && c.pct <= 99.9);
      assert.ok(c.layers && c.layers.micro >= 0 && c.layers.macro >= 0);
    });
  });
  assert.equal(new Set(r.pairs.map((p) => p.to)).size, 6);
  assert.ok(r.note.includes('프랙탈'), r.note);
});

/* v15.1 ── 1:1 공명 후보 범위: 자기 자신만 빼고 44후보 (이월수 허용) ── */

test('v15.1 1:1: 자기 자신만 빼고 44후보 — 직전 당첨번호도 다른 번호의 짝이 될 수 있다', () => {
  assert.equal(C.PAIR_CANDIDATE_MAX, 44);
  const r = C.runPair({ stats: STATS, seed: 'carry-44' });
  assert.equal(r.scan.candidates, 44, '첫 스캔 44후보');
  assert.equal(r.scan.scanned, (44 + 43 + 42 + 41 + 40 + 39), '6번 모두 후보를 하나도 빼먹지 않는다');
  assert.ok(r.note.includes('44개') && r.note.includes('이월수'), r.note);

  const sources = new Set(r.sources);
  let carry = 0, self = 0;
  r.candidatesBySource.forEach((sb) => sb.candidates.forEach((c) => {
    if (sources.has(c.to)) carry++;
    if (c.to === sb.from) self++;
  }));
  assert.equal(self, 0, '자기 자신은 후보가 아니다');
  if (!carry) {
    /* 이번 씨앗의 상위 4개에 이월수가 없으면 다른 씨앗으로 확인한다 */
    for (let i = 0; i < 12 && !carry; i++) {
      const rr = C.runPair({ stats: STATS, seed: 'carry-44-' + i });
      const ss = new Set(rr.sources);
      rr.candidatesBySource.forEach((sb) => sb.candidates.forEach((c) => { if (ss.has(c.to)) carry++; }));
    }
  }
  assert.ok(carry >= 1, '다른 발신번호가 후보로 들어온 횟수 ' + carry);
  r.pairs.forEach((p) => assert.notEqual(p.to, p.from, '자기 자신 금지'));
  assert.equal(new Set(r.pairs.map((p) => p.to)).size, 6, '짝 6개 중복 없음');
});

test('v15.1 1:1 AI 조율: 다른 발신번호를 짝으로 고른 응답도 받아들인다', () => {
  const p = C.runPair({ stats: STATS, seed: 'carry-ai' });
  const brief = C.buildTuneBrief('pair', p, { stats: STATS });
  const from = brief.sources[0];
  const to = brief.sources[1];
  const parsed = C.parseTuneText(JSON.stringify({ pairs: [{ from, to, why: '이월수 공명' }], report: '이월수도 짝이 된다' }), brief);
  assert.equal(parsed.ok, true);
  const applied = C.applyTune(brief, parsed);
  assert.ok(applied.pairs.some((x) => x.from === from && x.to === to), '발신번호 → 다른 발신번호 짝 유지');
  applied.pairs.forEach((x) => assert.notEqual(x.to, x.from));
  assert.equal(applied.pairs.length, 6);
});

/* ───────────── 4. AI 브리프·프롬프트 ───────────── */

test('v15 AI 브리프: 위상·층별 에너지·후보를 그대로 싣고 JSON 만 요구한다', () => {
  const r = C.runFrequency({ stats: STATS, hz: 369, seed: 'brief' });
  const brief = C.buildTuneBrief('freq', r, { stats: STATS, fixed: [7], excluded: [8] });
  assert.equal(brief.mode, 'freq');
  assert.equal(brief.candidates.length, 14);
  assert.equal(brief.fixed[0], 7);
  assert.equal(brief.excluded[0], 8);
  assert.ok(brief.weights.micro > brief.weights.mid && brief.weights.mid > brief.weights.macro);
  assert.ok(brief.phases.galaxy >= 0);
  const prompt = C.tunePrompt(brief);
  assert.ok(prompt.includes('1,420.4'), '은하 주파수');
  assert.ok(prompt.includes('7.83'), '지구 슈만');
  assert.ok(prompt.includes('137.5'), '황금각');
  assert.ok(prompt.includes('φ') || prompt.includes('1:φ'), '황금비');
  assert.ok(prompt.includes('"numbers"'), 'JSON 스키마');
  assert.ok(prompt.includes('반드시 포함할 고정수: 7'), '고정수');
  assert.ok(prompt.includes('절대 넣지 말 제외수: 8'), '제외수');
  brief.candidates.forEach((c) => assert.ok(prompt.includes(C.pad2(c.n)), '후보 ' + c.n));
  assert.ok(prompt.length > 300 && prompt.length < 4000, '프롬프트 길이 ' + prompt.length);

  const p = C.runPair({ stats: STATS, seed: 'brief-pair' });
  const pb = C.buildTuneBrief('pair', p, { stats: STATS });
  assert.equal(pb.sourcesBrief.length, 6);
  pb.sourcesBrief.forEach((s) => assert.equal(s.candidates.length, 4));
  const pp = C.tunePrompt(pb);
  assert.ok(pp.includes('"pairs"') && pp.includes('"from"') && pp.includes('"to"'));
  assert.ok(pp.includes(C.pad2(pb.sources[0])), '발신번호');
});

/* ───────────── 5. AI 응답 파싱·적용 ───────────── */

test('v15 AI 파싱: JSON·코드펜스·깨진 JSON·텍스트에서도 6개를 건진다', () => {
  const r = C.runFrequency({ stats: STATS, hz: 3, seed: 'parse' });
  const brief = C.buildTuneBrief('freq', r, { stats: STATS });
  const good = C.parseTuneText('{"numbers":[3,12,19,27,35,44],"report":"은하 파동에서 잡았다","tune":{"layer":"중주기"}}', brief);
  assert.equal(good.ok, true);
  assert.deepEqual(plain(good.numbers), [3, 12, 19, 27, 35, 44]);
  assert.ok(good.report.includes('은하'));
  const fenced = C.parseTuneText('```json\n{"numbers":[1,2,3,4,5,6],"report":"ok"}\n```', brief);
  assert.equal(fenced.ok, true);
  const trailing = C.parseTuneText('{"numbers":[2,4,6,8,10,12,]}', brief);
  assert.equal(trailing.ok, true);
  const text = C.parseTuneText('오늘의 번호는 5, 11, 17, 23, 29, 41 입니다!', brief);
  assert.equal(text.ok, true);
  assert.deepEqual(plain(text.numbers), [5, 11, 17, 23, 29, 41]);
  const empty = C.parseTuneText('', brief);
  assert.equal(empty.ok, false);

  const pairBrief = C.buildTuneBrief('pair', C.runPair({ stats: STATS, seed: 'parse-pair' }), { stats: STATS });
  const pp = C.parseTuneText('{"pairs":[{"from":6,"to":21,"why":"배음"},{"from":9,"to":4}],"report":"짝"}', pairBrief);
  assert.equal(pp.ok, true);
  assert.equal(pp.pairs.length, 2);
});

test('v15 AI 조율: 목 응답의 번호·리포트를 받고 고정수·제외수를 지킨다', async () => {
  const r = C.runFrequency({ stats: STATS, hz: 639, seed: 'tune-ai' });
  const brief = C.buildTuneBrief('freq', r, { stats: STATS, fixed: [7], excluded: [8] });
  const tuned = await C.orchestrateTune(brief, {
    call: async () => ({
      text: '{"numbers":[5,7,8,12,22,31,40],"report":"은하·지구 프랙탈 2차 파동에서 포착했습니다 🌌","tune":{"layer":"중주기","phase":0.31,"picks":[{"n":22,"layer":"중주기","why":"잔향이 세다"}]}}',
      model: 'mock-flash', provider: 'gemini'
    }),
    keyInfo: { id: 'gemini', model: 'mock-flash', source: '⚙️ 설정' }
  });
  assert.equal(tuned.source, 'ai');
  assert.equal(tuned.numbers.length, 6);
  assert.ok(tuned.numbers.indexOf(7) >= 0, '고정수 포함');
  assert.ok(tuned.numbers.indexOf(8) < 0, '제외수 제외');
  assert.equal(new Set(tuned.numbers).size, 6);
  assert.equal(tuned.model, 'mock-flash');
  assert.equal(tuned.provider, 'gemini');
  assert.ok(tuned.report.includes('프랙탈'));
  assert.equal(tuned.picks.length, 6);
  assert.ok(tuned.picks.every((p) => p.n >= 1 && p.n <= 45 && p.layer));
  assert.ok(C.tuneLabel(tuned).includes('AI 실시간 조율'));
  assert.ok(C.tuneLabel(tuned).includes('mock-flash'));
  assert.ok(tuned.ms >= 0);
});

test('v15 AI 조율: 거부·해석 실패·시간 초과에는 내장 프랙탈 엔진이 매끄럽게 폴백한다', async () => {
  const r = C.runFrequency({ stats: STATS, hz: 9, seed: 'tune-fail' });
  const brief = C.buildTuneBrief('freq', r, { stats: STATS });
  const rejected = await C.orchestrateTune(brief, {
    call: async () => { throw new Error('네트워크 차단'); },
    timeout: 500
  });
  assert.equal(rejected.source, 'builtin');
  assert.ok(rejected.error.includes('네트워크'));
  assert.equal(rejected.numbers.length, 6);
  assert.ok(C.tuneLabel(rejected).includes('내장 프랙탈 엔진'));
  assert.ok(C.tuneLabel(rejected).includes('폴백'));

  const garbage = await C.orchestrateTune(brief, { call: async () => ({ text: '죄송합니다. 도와드릴 수 없습니다.' }) });
  assert.equal(garbage.source, 'builtin');
  assert.ok(garbage.error.includes('해석') || garbage.error.includes('번호'), garbage.error);

  const timeout = await C.orchestrateTune(brief, {
    call: () => new Promise(() => {}),
    timeout: 25
  });
  assert.equal(timeout.source, 'builtin');
  assert.ok(timeout.error.includes('시간 초과'), timeout.error);
});

test('v15 AI 조율: 1:1 공명은 발신번호마다 짝을 직접 고르고 아닌 짝은 내장 후보로 채운다', async () => {
  const p = C.runPair({ stats: STATS, seed: 'tune-pair' });
  const brief = C.buildTuneBrief('pair', p, { stats: STATS });
  const src = brief.sources;
  const alt = brief.sourcesBrief[0].candidates[1].to;
  const tuned = await C.orchestrateTune(brief, {
    call: async () => ({
      text: JSON.stringify({
        pairs: [{ from: src[0], to: alt, why: '중주기 잔향이 세다' }, { from: 99, to: 1 }, { from: src[1], to: src[2] }],
        report: '프랙탈 3층이 겹친 자리에서 짝을 잡았습니다'
      }),
      model: 'mock-pair', provider: 'groq'
    }),
    keyInfo: { id: 'groq', model: 'mock-pair', source: '⚙️ 설정' }
  });
  assert.equal(tuned.source, 'ai');
  assert.equal(tuned.pairs.length, 6);
  assert.equal(tuned.pairs[0].from, src[0]);
  assert.equal(tuned.pairs[0].to, alt, 'AI가 고른 짝');
  assert.ok(tuned.pairs[0].pct > 0);
  const tos = tuned.pairs.map((x) => x.to);
  assert.equal(new Set(tos).size, 6, '짝 중복 없음');
  tuned.pairs.forEach((x) => assert.notEqual(x.to, x.from, '자기 자신은 짝이 될 수 없다'));
  assert.equal(tuned.numbers.length, 6);
  tos.forEach((n) => assert.ok(tuned.numbers.indexOf(n) >= 0, '짝이 번호에 들어간다'));
  /* 잘못된 from(99)·발신번호로 가는 짝(src[1]→src[2])은 무시되고 내장 후보로 채워진다 */
  assert.ok(tuned.pairs[1].to > 0);

  const fallback = await C.orchestrateTune(brief, { call: async () => ({ text: 'no json' }) });
  assert.equal(fallback.source, 'builtin');
  assert.equal(fallback.pairs.length, 6);
});

test('v15 키 자동 탐색: 설정 기본 키 → 다른 제공사 → 위원회 슬롯 순서', () => {
  const keys = {
    selected: 'groq',
    providers: {
      gemini: { key: 'AIzaTESTKEY', model: 'gemini-3.5-flash-lite' },
      groq: { key: 'gsk_test_groq', model: 'llama-3.1-8b-instant' },
      chatgpt: { key: '', model: '' }, claude: { key: '', model: '' }, openrouter: { key: '', model: '' }
    }
  };
  const committee = { slots: [
    { provider: 'claude', key: 'sk-ant-test', model: 'claude-haiku-4-5' },
    { provider: 'gemini', key: 'AIzaTESTKEY', model: '' }
  ] };
  const list = C.tuneKeyProviders(keys, committee);
  assert.equal(list[0].id, 'groq', '설정의 기본 제공사가 먼저');
  assert.equal(list[1].id, 'gemini', '다른 제공사 키');
  assert.equal(list[2].id, 'claude', '위원회 슬롯 키');
  assert.ok(list[2].source.includes('위원회'));
  /* 같은 키는 두 번 쓰지 않는다 */
  assert.equal(list.filter((x) => x.key === 'AIzaTESTKEY').length, 1);
  assert.equal(C.tuneKeyProviders({ selected: 'gemini', providers: {} }, { slots: [] }).length, 0);
});

/* ───────────── 6. 화면 ───────────── */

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
function openApp(storage, search = '?v=15', extra = {}) {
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

test('v15 화면: 두 탭에 프랙탈 조율 HUD 가 있고 ?v=15 는 주파수 탭으로 연다', () => {
  assert.ok(body.includes('id="tuneHud"'), 'HUD 마크업');
  assert.ok(body.includes('AI가 프랙탈 우주 파동을 실시간 조율 중'), 'HUD 문구');
  assert.ok(css.includes('.tune-hud') && css.includes('.tune-card'), 'HUD·카드 CSS');
  assert.ok(css.includes('tuneSpin'), '회전 표시');
  const { app } = openApp(makeStorage(), '?v=15');
  assert.equal(app.state.mode, 'freq', '?v=15 는 프랙탈 주파수 무대로 바로');
});

test('v15 화면: 발급을 누르면 조율을 거쳐 결과 카드에 프랙탈 리포트가 붙는다', async () => {
  const env = openApp(makeStorage());
  const { app, text, nodes } = env;
  app.switchMode('freq');
  const base = await app.issueTuned({ fixed: [], excluded: [], games: 1, stats: C.defaultStats(), hz: 369 });
  assert.ok(base && base.ok, '발급 성공');
  const view = text('#resultBody');
  assert.ok(view.includes('내장 프랙탈 엔진'), view.slice(0, 300));
  assert.ok(view.includes('미시') && view.includes('중주기') && view.includes('대주기'));
  assert.ok(view.includes('1 : φ : φ²'));
  assert.ok(view.includes('이번 장 파동 세기'));
  const meta = nodes['#resultMeta'].textContent;
  assert.ok(meta.includes('내장 프랙탈'), meta);

  app.switchMode('pair');
  const pb = await app.issueTuned({ fixed: [], excluded: [], games: 1, stats: C.defaultStats() });
  assert.ok(pb && pb.ok);
  const pv = text('#resultBody');
  assert.ok(pv.includes('1:1 공명 매칭'), pv.slice(0, 200));
  assert.ok(pv.includes('내장 프랙탈 엔진'));
  assert.ok(pv.includes('락온'));
});

test('v15 화면: 조율 요약은 저장돼 탭을 오가도 결과 카드가 그대로 되살아난다', async () => {
  const env = openApp(makeStorage());
  const { app } = env;
  app.switchMode('freq');
  const base = await app.issueTuned({ fixed: [], excluded: [], games: 1, stats: C.defaultStats(), hz: 3 });
  const saved = env.ctx.window.LottoCore.modeResultsGet(app.state.modeResults, 'freq');
  assert.ok(saved && saved.tuning, '저장된 조율 요약');
  assert.equal(saved.tuning.source, 'builtin');
  assert.equal(saved.tuning.picks.length, 6);
  assert.ok(saved.tuning.weights.micro > saved.tuning.weights.macro);
  assert.deepEqual(plain(saved.games[0].numbers), plain(base.games[0].numbers));
});

/* ───────────── 7. 3D·2D 프랙탈 무대 ───────────── */

function loadThree() {
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout, Float32Array,
    document: { createElement: () => new FakeEl('canvas') },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    performance: { now: () => Date.now() }
  });
  ctx.window = ctx;
  ctx.devicePixelRatio = 1;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(JSON.stringify(rawDraws));
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  vm.runInContext(threeSrc, ctx);
  return ctx;
}

test('v15 무대: 〰️·⚛️ 두 3D 무대가 같은 프랙탈 필드를 쓰고 드로우콜 예산 96 이하다', () => {
  const ctx = loadThree();
  const U = ctx.window.LottoUniverse, P = ctx.window.LottoPair;
  assert.ok(U && P);
  assert.ok(U.DRAW_BUDGET <= 96, '주파수 예산 ' + U.DRAW_BUDGET);
  assert.ok(P.DRAW_BUDGET <= 96, '1:1 예산 ' + P.DRAW_BUDGET);
  /* 공통 필드 — macro Points · mid Points · LineSegments · 45 InstancedMesh = 4장 */
  assert.ok(threeSrc.includes('function fractalField(scene, opts)'));
  assert.ok(threeSrc.includes('new THREE.InstancedMesh(ringGeo, ringMat, ringCount)'), '45개 파문 인스턴스');
  assert.ok(threeSrc.includes('Math.pow(phi, tier)'), '층마다 φ 배 고리');
  assert.ok(threeSrc.includes('CORE.goldenSpiralPoint'), '황금각 소용돌이');
  assert.ok(threeSrc.includes('new THREE.LineSegments(lineGeo, lineMat)'), '연속 소용돌이 선');
  assert.ok(threeSrc.includes('K.fractalField(scene'), '두 무대가 같은 필드');
  assert.ok(threeSrc.includes('fractal.update(dt, time'), '매 프레임 파문 갱신');
  assert.ok(threeSrc.includes('function drawFractal2D'), '2D 폴백 프랙탈');
  assert.ok(threeSrc.includes('K.drawFractal2D(ctx, cx, cy'), '2D 두 무대에 그린다');
  assert.ok(threeSrc.includes('var DRAW_BUDGET = 96;'));

  /* Three.js 가 없으면 2D 폴백도 45개 파문·황금각 사양을 그대로 들고 있다 */
  const u2 = U.create(new FakeEl('canvas'), { onEvent: () => {} });
  assert.equal(u2.mode, '2d');
  assert.equal(u2.fractal.rings, 45);
  assert.ok(Math.abs(u2.fractal.spec.goldenAngleDeg - C.GOLDEN_ANGLE_DEG) < 1e-9);
  u2.play(C.runFrequency({ stats: STATS, hz: 6, seed: 'stage' }), () => {});
  u2.dispose();

  const p2 = P.create(new FakeEl('canvas'), { onEvent: () => {} });
  assert.equal(p2.mode, '2d');
  assert.equal(p2.fractal.rings, 45);
  assert.ok(p2.stats().budget <= 96);
  p2.play(C.runPair({ stats: STATS, seed: 'stage-pair' }), () => {});
  assert.equal(p2.state.pairs.length, 6);
  p2.dispose();
});

test('v15 무대: 두 2D 폴백 모두 황금각 소용돌이를 그린다', () => {
  const u2d = threeSrc.slice(threeSrc.indexOf('function build2D(canvas, opts)'), threeSrc.indexOf('function create(canvas, opts)', threeSrc.indexOf('function build2D(canvas, opts)')));
  assert.ok(u2d.includes('K.drawFractal2D'));
  const pair2d = threeSrc.slice(threeSrc.indexOf('⚛️ 4. 1:1 공명 정밀 스캔 우주 무대'));
  assert.ok(pair2d.includes('K.drawFractal2D'), '1:1 2D 폴백');
});

/* ───────────── 8. 배포 ───────────── */

test('v15 배포: sw.js 캐시 v30 · v15 안내 · 이전 이력 유지', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v36';/);
  assert.match(sw, /v30: '🍀 AI 로또 발급기' v15/);
  assert.match(sw, /v29: '🍀 AI 로또 발급기' v14/, '이전 이력도 남는다');
  assert.ok(sw.includes('프랙탈'));
  assert.ok(sw.includes('1,420.4'));
  assert.ok(sw.includes('137.5'));
});

test('v15 배포: downloads/ai-lotto.html 이 www/lotto/index.html 과 같다', () => {
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('프랙탈 우주'));
  assert.ok(html.includes('AI 실시간 조율'));
  assert.ok(html.includes('tuneHud'));
  assert.ok(html.includes('fractalField'));
});
