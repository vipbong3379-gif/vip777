// test/ai-lotto-v4.test.mjs
// 🌌 AI 로또 v4 — 은하 수소선(1,420.4MHz) + 지구 슈만 공명(7.83Hz) 3D 공명 우주
//  · 은하·지구 배경 파동 위의 3중 간섭(선택 주파수 + 은하 + 지구)
//  · 🌍🌌 은하×지구 순수 공명 전용 모드 — 두 파동의 보강 간섭만으로 6개
//  · 정중앙 3D 지구본(바다·대륙·구름·전리층 오라) + 두 바탕 파동 링 · 2D 폴백
//  · 드로우콜 예산 유지 · v3 기능 100% 보존
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const HTML_PATH = path.join(REPO_ROOT, 'www', 'lotto', 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');
const coreSrc = (() => {
  const a = html.indexOf('/* @@LOTTO_CORE_START@@ */');
  const b = html.indexOf('/* @@LOTTO_CORE_END@@ */');
  return html.slice(a, b);
})();

function loadCore() {
  const drawsJson = html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1];
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout
  });
  ctx.window = ctx;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(drawsJson);
  vm.runInContext(coreSrc, ctx);
  return ctx.window.LottoCore;
}

const C = loadCore();
const STATS = C.defaultStats();

function assertValidSet(set, sel = {}) {
  assert.equal(set.length, 6);
  assert.deepEqual(set.slice().sort((a, b) => a - b), set);
  assert.equal(new Set(set).size, 6);
  for (const n of set) assert.ok(n >= 1 && n <= 45);
  for (const f of sel.fixed || []) assert.ok(set.includes(f), '고정수 ' + f);
  for (const x of sel.excluded || []) assert.ok(!set.includes(x), '제외수 ' + x);
}

/* ───────────── v4. 은하 · 지구 바탕 파동 ───────────── */

test('v4 바탕 파동: 은하 수소선 1,420.4MHz · 지구 슈만 공명 7.83Hz 가 정의되어 있다', () => {
  assert.equal(C.GALAXY_MHZ, 1420.4);
  assert.equal(C.EARTH_SCHUMANN_HZ, 7.83);
  assert.equal(C.COSMIC_HZ, 'cosmic');
  assert.ok(C.GALAXY_BEAT > 0 && C.GALAXY_BEAT < 3, '정규화된 은하 위상');
  assert.ok(C.EARTH_BEAT > 0 && C.EARTH_BEAT < 3, '정규화된 지구 위상');
  /* 두 파동은 실제로 다른 파형으로 맥동한다 */
  const t1 = C.backgroundWave(0.2);
  const t2 = C.backgroundWave(1.4);
  assert.notEqual(t1.galaxy, t2.galaxy);
  assert.notEqual(t1.earth, t2.earth);
  assert.ok(t1.galaxy >= -1 && t1.galaxy <= 1);
  assert.ok(t1.earth >= -1 && t1.earth <= 1);
});

test('v4 은하×지구 전용 모드: v20 — 주파수 목록은 비고, 은하×지구는 첫 항목이자 기본 주파수다', () => {
  /* v20: 3·6·9Hz 칩까지 빠져 FREQUENCIES 는 비었고, 남은 직접 선택 항목은
     🌍🌌 은하×지구 + 🪐 행성 10종, 그리고 🎵 솔페지오 9음계다 */
  assert.equal(C.FREQUENCIES.length, 0, 'v20: 3·6·9Hz 칩 없다');
  const p = C.frequencyProfile('cosmic');
  assert.equal(p.cosmic, true);
  assert.equal(p.hz, 'cosmic');
  assert.match(p.label, /은하×지구/);
  assert.equal(p.family, '순수 공명');
  assert.equal(C.frequencyProfile(1420.4).cosmic, true, '1,420.4 도 순수 공명으로');
  assert.equal(C.frequencyProfile(5).hz, C.COSMIC_HZ, '없는 주파수는 🌍🌌 은하×지구');
  assert.equal(C.freqBoardOrder()[0], C.COSMIC_HZ, '결과표 첫 줄도 은하×지구');
});

test('v4 3중 간섭: 선택 주파수(44%) + 은하(32%) + 지구(24%) 가 한 우주에서 겹친다', () => {
  const w = C.interferenceWeights(528);
  assert.equal(w.freq, 0.44);
  assert.equal(w.galaxy, 0.32);
  assert.equal(w.earth, 0.24);
  assert.ok(Math.abs(w.freq + w.galaxy + w.earth - 1) < 1e-9);
  const cw = C.interferenceWeights('cosmic');
  assert.equal(cw.freq, 0, '순수 공명은 선택 주파수를 섞지 않는다');
  assert.equal(cw.galaxy, 0.5);
  assert.equal(cw.earth, 0.5);

  const r = C.runFrequency({ stats: STATS, hz: 528, seed: 'triple' });
  assert.equal(r.triple.galaxyMhz, 1420.4);
  assert.equal(r.triple.earthHz, 7.83);
  assert.equal(r.background.galaxy, 1420.4);
  assert.equal(r.background.earth, 7.83);
  /* 배경 파동을 끄면 45개 번호의 에너지가 전부 달라진다 = 실제로 간섭하고 있다 */
  const noBg = C.runFrequency({ stats: STATS, hz: 528, seed: 'triple', background: false });
  let changed = 0;
  for (let n = 1; n <= 45; n++) if (Math.abs(r.energy[n] - noBg.energy[n]) > 1e-6) changed++;
  assert.ok(changed >= 40, '간섭으로 달라진 번호 ' + changed);
});

test('v4 은하×지구 순수 공명: 6개를 뽑고, 은하·지구 두 파동만 쓴다', () => {
  const r = C.runFrequency({ stats: STATS, hz: 'cosmic', seed: 'cosmic-1' });
  assert.equal(r.ok, true);
  assert.equal(r.mode, 'freq');
  assert.equal(r.hz, 'cosmic');
  assert.equal(r.cosmic, true);
  assert.match(r.hzLabel, /은하×지구/);
  assert.match(r.note, /1,420\.4MHz/);
  assert.match(r.note, /7\.83Hz/);
  assertValidSet(r.numbers);
  for (let n = 1; n <= 45; n++) assert.ok(r.energy[n] >= 0 && r.energy[n] <= 1.0001);
  assert.ok(r.energy[r.numbers[0]] > 0);
  /* 두 바탕 파동이 가장 크게 포개진 6개 — 상위 6개와 결과가 일치한다 */
  assert.deepEqual(r.numbers, r.top);
});

test('v4 순수 공명 결정성: 같은 씨앗은 같은 6개, 씨앗이 다르면 흐름이 달라진다', () => {
  const a = C.runFrequency({ stats: STATS, hz: 'cosmic', seed: 'same' });
  const b = C.runFrequency({ stats: STATS, hz: 'cosmic', seed: 'same' });
  assert.deepEqual(a.numbers, b.numbers);
  assert.deepEqual(Array.from(a.energy), Array.from(b.energy));
  const c = C.runFrequency({ stats: STATS, hz: 'cosmic', seed: 'other' });
  const diff = [];
  for (let n = 1; n <= 45; n++) if (Math.abs(a.energy[n] - c.energy[n]) > 1e-6) diff.push(n);
  assert.ok(diff.length >= 40, '씨앗이 바뀌면 에너지도 바뀐다: ' + diff.length);
});

test('v4 순수 공명도 고정수·제외수를 지킨다 (고정수 5 · 제외수 39)', () => {
  const fixed = [7, 13, 23, 27, 41];
  const excluded = [];
  for (let n = 1; n <= 45; n++) if (!fixed.includes(n) && excluded.length < 39) excluded.push(n);
  const r = C.runFrequency({ stats: STATS, hz: 'cosmic', seed: 'fx', fixed, excluded });
  assert.equal(r.ok, true);
  assertValidSet(r.numbers, { fixed, excluded });
  for (const f of fixed) assert.ok(r.numbers.includes(f));
});

test('v4 순수 공명 하모닉: 7.83 의 끝수(7·8·3)와 1,420.4 의 자리수(1·4·2·0)에 얹힌 번호가 세다', () => {
  assert.equal(C.harmonicFor(13, 'cosmic'), C.cosmicHarmonic(13));
  assert.ok(C.cosmicHarmonic(13) > C.cosmicHarmonic(45));
  assert.ok(C.cosmicHarmonic(8) >= 0.6);
  for (let n = 1; n <= 45; n++) {
    const v = C.cosmicHarmonic(n);
    assert.ok(v >= 0 && v <= 1, n + '번 ' + v);
  }
});

test('v4 통합 발급: 은하×지구 3게임이 서로 다른 6개이고, 내역에 cosmic 이 남는다', () => {
  const res = C.issueGames('freq', { stats: STATS, hz: 'cosmic', games: 3, seed: 'games' });
  assert.equal(res.ok, true);
  assert.equal(res.games.length, 3);
  const seen = new Set();
  for (const g of res.games) {
    assert.equal(g.cosmic, true);
    assertValidSet(g.numbers);
    seen.add(g.numbers.join(','));
  }
  assert.equal(seen.size, 3, '3게임이 서로 다르다');
});

/* ───────────── v4. 3D 지구본 · 두 바탕 파동 ───────────── */

test('v4 3D 지구본: 바다·대륙·구름·전리층 오라를 그리는 코드가 있다', () => {
  for (const part of [
    'earthTexture', 'cloudTexture', 'SphereGeometry(EARTH_R', 'earthMesh', 'cloudMesh', 'airMesh',
    'ionoGlow', 'DirectionalLight', 'emissive'
  ]) assert.ok(html.includes(part), part);
  assert.ok(/EARTH_R\s*=\s*1\.42/.test(html), '지구 반지름');
  assert.ok(html.includes('23.4'), '지구 자전축 23.4도');
  assert.ok(html.includes('earthMesh.rotation.y +='), '지구 자전');
});

test('v4 두 바탕 파동 링: 지구 7.83Hz 는 바깥으로, 은하 1,420.4MHz 는 중심으로', () => {
  for (const part of [
    'earthRings', 'galaxyRings', 'fireEarth', 'fireGalaxy', 'EARTH_RING_HEX', 'GALAXY_RING_HEX',
    'nextEarth', 'nextGalaxy'
  ]) assert.ok(html.includes(part), part);
  /* 지구 링은 커지고, 은하 링은 작아진다 */
  assert.ok(html.includes('1.7 + life * 15'), '지구 링 팽창');
  assert.ok(html.includes('15 - glife * 11'), '은하 링 수축');
});

test('v4 드로우콜 예산: 우주 무대는 55~70 사이를 유지한다', () => {
  assert.equal(C.UNIVERSE_TIMING.wave > 0.8, true);
  /* v15: 프랙탈 필드 4장(은하·소용돌이·선·45파문)이 더해져 예산이 96 으로 올라간다 */
  assert.ok(html.includes('DRAW_BUDGET = 96'));
  /* 파동 링 10장(지구 6 + 은하 4) · 성운 4장으로 예산을 지킨다 */
  assert.ok(/for \(var eri = 0; eri < 6; eri\+\+\)/.test(html), '지구 링 6장');
  assert.ok(/for \(var gri = 0; gri < 4; gri\+\+\)/.test(html), '은하 링 4장');
  const groundCount = (html.match(/\{ c: "#[0-9a-f]{6}", s: \d+, x: -?\d+, y: -?\d+, z: -?\d+ \}/g) || []).length;
  assert.equal(groundCount, 4, '성운 4장');
});

test('v4 2D 폴백: 가운데 푸른 지구본과 은하·지구 이중 파동 링이 똑같이 보인다', () => {
  for (const part of [
    'drawEarth', 'LANDS', '2D 지구본', '슈만 공명', '은하 수소선',
    'rgba(92,240,192', 'rgba(196,167,255'
  ]) assert.ok(html.includes(part), part);
});

/* ───────────── v4. 화면 · 기존 기능 보존 ───────────── */

test('v4 화면: 바탕 주파수 배지와 🌍🌌 전용 버튼이 있다', () => {
  assert.ok(html.includes('🌌 은하 1,420.4MHz · 🌍 지구 7.83Hz'), '바탕 파동 배지');
  assert.ok(html.includes('id="bgWaveBadge"'));
  assert.ok(/data-hz="cosmic"/.test(html), '은하×지구 버튼');
  assert.ok(html.includes('🌍🌌 은하×지구'));
  assert.ok(html.includes('(7.83 × 1420.4)'));
  for (const hz of [3, 6, 9]) assert.ok(!html.includes('data-hz="' + hz + '"'), 'v20: ' + hz + 'Hz 버튼은 없다');
  for (const hz of [369, 639, 963]) assert.ok(!html.includes('data-hz="' + hz + '"'), 'v19: ' + hz + 'Hz 버튼은 없다');
  assert.ok(html.includes('btnSolfeggio'), 'v19: 🎵 솔페지오 9음계 버튼');
});

test('v4 딥링크: ?v=4 는 3D 우주 공명 화면으로 열린다 (v=3 위원회는 그대로)', () => {
  assert.ok(html.includes('v === "4"'), 'v4 딥링크');
  assert.ok(html.includes('S.mode = "freq"'));
  assert.ok(html.includes('v === "3"'), 'v3 위원회 딥링크 유지');
});

test('v4 기능 보존: v3 의 다중통계·이변번호·3D 황금두꺼비·AI 위원회·공통표가 그대로다', () => {
  for (const part of [
    'runMultiUniverse', 'runAnomaly', 'runToad', 'runCommittee', 'committeeCommon',
    'LottoToad', 'InstancedMesh', '공통 번호 체크사항', '다중통계', '이변번호', '황금두꺼비', 'AI 위원회'
  ]) assert.ok(html.includes(part), part);
});
