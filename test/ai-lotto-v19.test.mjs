// test/ai-lotto-v19.test.mjs
// 🎵 AI 로또 v19 — 「솔페지오 9음계 순차 공명 · 주파수 정리」
//   ① 〰️ 주파수 탭에서 369 · 639 · 963Hz 를 뺀다 (칩 · FREQUENCIES · 소리 · 결과표 · 예전 기록 정리)
//   ② 정통 솔페지오 9음계(174 → 963Hz)를 한 음씩 순서대로 흘려보내고,
//      음마다 반응 상위 9개를 남겨 9음계 누적 최다 6개를 뽑는다 (동률은 반응 % 합계 순)
//   ③ 3D/2D 무대의 파동 색·배지가 음마다 바뀌고, 소리 켜짐이면 그 음(174~963Hz)이 실제로 울린다
//   ④ 실행은 AI 위원회 — 9단계 반응 표가 AI 최종 조율·🏛️ 위원회 프롬프트에 실린다
//   ⑤ ?v=19 · sw.js 캐시 v34 · downloads/ai-lotto.html 동기화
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
const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'app.js'), 'utf8');
const threeSrc = (() => {
  const a = html.indexOf('/* @@LOTTO_3D_START@@ */');
  const b = html.indexOf('/* @@LOTTO_3D_END@@ */');
  return html.slice(a, b);
})();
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
const SOL = [174, 285, 396, 417, 528, 639, 741, 852, 963];

/* ───────────── 1. 주파수 정리 — 369 · 639 · 963Hz 는 빠진다 ───────────── */

test('v19 주파수: 369·639·963Hz 는 빠졌고 v20 에서 3·6·9Hz 도 빠져 칩 목록이 비었다', () => {
  assert.deepEqual(Array.from(C.FREQUENCIES.map((f) => f.hz)), [], 'v20: 3·6·9Hz 칩도 없다');
  for (const gone of [369, 639, 963]) {
    assert.equal(C.AUDIO_PLANS[String(gone)] && C.AUDIO_PLANS[String(gone)].solfeggio ? 'sol' : 'freq',
      gone === 369 ? 'freq' : 'sol', gone + 'Hz 소리 출처');
  }
  assert.equal(C.frequencyProfile(369).hz, C.COSMIC_HZ, '369Hz 는 더 이상 제 주파수가 아니다(첫 항목 은하×지구로 폴백)');
  assert.equal(C.frequencyProfile(3).hz, C.COSMIC_HZ, 'v20: 3Hz 도 마찬가지');
  assert.equal(C.solfeggioProfile(639).order, 6, '639Hz 는 솔페지오 6음(관계)으로 옮겨 갔다');
  assert.equal(C.solfeggioProfile(963).order, 9, '963Hz 는 솔페지오 9음(왕관)');
  assert.equal(C.AUDIO_PLANS['369'], undefined, '369Hz 는 소리 목록에 없다');
  assert.equal(C.AUDIO_PLANS['3'], undefined, 'v20: 3Hz 소리도 없다');
  assert.equal(C.AUDIO_PLANS['639'].solfeggio, 6, '639Hz 소리는 솔페지오 음으로 남는다');
  /* 예전 값으로 들어와도 첫 항목으로 조용히 떨어질 뿐, 369 라는 주파수는 없다 */
  const r = C.runFrequency({ stats: STATS, hz: 369, seed: 'gone' });
  assert.equal(r.hz, C.COSMIC_HZ);
  assert.match(r.hzLabel, /은하×지구/);
  /* 결과표 줄 순서 — v20: 🌍🌌 은하×지구 + 행성 10 */
  const order = C.freqBoardOrder();
  assert.deepEqual(Array.from(order.slice(0, 2)), [C.COSMIC_HZ, '126.22']);
  assert.ok(order.indexOf('3') < 0 && order.indexOf('6') < 0 && order.indexOf('9') < 0, 'v20: 3·6·9Hz 줄 없음');
  assert.ok(order.indexOf('369') < 0 && order.indexOf('639') < 0 && order.indexOf('963') < 0);
  assert.equal(order.length, 11);
  assert.ok(!html.includes('data-hz="369"') && !html.includes('data-hz="639"') && !html.includes('data-hz="963"'), '칩도 빠졌다');
  assert.ok(!html.includes('data-hz="3"') && !html.includes('data-hz="6"') && !html.includes('data-hz="9"'), 'v20: 3·6·9Hz 칩도 빠졌다');
  assert.ok(html.includes('data-hz="cosmic"'), 'v20: 첫 항목 🌍🌌 은하×지구');
});

test('v19 주파수: 예전 localStorage 의 369·639·963Hz·3·6·9Hz 줄은 불러올 때 걸러져 표에 박히지 않는다', () => {
  /* 예전 저장 모양 그대로 (369 · 639 · 963 · 3 · 6 · 9Hz 줄이 섞여 있음) */
  C.storeSet(C.FREQ_BOARD_KEY, {
    '3': { key: '3', hz: 3, label: '3Hz', numbers: [1, 2, 3, 4, 5, 6], at: 1, count: 1 },
    '6': { key: '6', hz: 6, label: '6Hz', numbers: [2, 3, 4, 5, 6, 7], at: 1, count: 1 },
    '369': { key: '369', hz: 369, label: '369Hz', numbers: [3, 6, 9, 12, 15, 18], at: 2, count: 3 },
    '639': { key: '639', hz: 639, label: '639Hz', numbers: [6, 9, 18, 24, 33, 42], at: 3, count: 1 },
    '963': { key: '963', hz: 963, label: '963Hz', numbers: [9, 18, 27, 36, 45, 6], at: 4, count: 1 },
    cosmic: { key: 'cosmic', hz: 'cosmic', label: '🌍🌌 은하×지구', numbers: [7, 8, 13, 21, 34, 43], at: 5, count: 1 }
  });
  const back = C.loadFreqBoard();
  assert.deepEqual(Object.keys(back).sort(), ['cosmic']);
  assert.deepEqual(Array.from(C.freqBoardRows(back).map((r) => r.key)), [C.COSMIC_HZ]);
  /* 새로 넣어도 369·3Hz 줄은 서지 않는다 */
  const board = C.freqBoardPut(back, { hz: 369, numbers: [3, 6, 9, 12, 15, 18] });
  assert.deepEqual(Array.from(C.freqBoardRows(board).map((r) => r.key)), [C.COSMIC_HZ]);
  assert.equal(C.isBoardFrequency(369), false);
  assert.equal(C.isBoardFrequency(3), false, 'v20: 3Hz 줄도 없다');
  assert.equal(C.isBoardFrequency(528), false, '솔페지오는 표 줄이 아니라 전용 란에서 다룬다');
  assert.equal(C.isBoardFrequency(126.22), true);
  C.clearFreqBoard();
});

/* ───────────── 2. 솔페지오 9음계 데이터 ───────────── */

test('v19 솔페지오: 174 → 963Hz 정통 9음계가 순서대로 정의되어 있다', () => {
  assert.deepEqual(Array.from(C.SOLFEGGIO.map((s) => s.hz)), SOL);
  assert.deepEqual(Array.from(C.SOLFEGGIO.map((s) => s.order)), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const names = Array.from(C.SOLFEGGIO.map((s) => s.name));
  assert.deepEqual(names, ['근본', '재생', '해방', '변화', '사랑', '관계', '표현', '직관', '왕관']);
  const colors = new Set(), beats = new Set(), labels = new Set();
  for (const s of C.SOLFEGGIO) {
    assert.equal(s.solfeggio, true);
    assert.equal(s.label, s.hz + 'Hz');
    assert.match(s.color, /^#[0-9a-f]{6}$/i);
    assert.ok(s.desc.length > 5 && s.meaning.length > 1);
    assert.equal(s.digits.length, 3);
    assert.equal(C.solfeggioProfile(s.hz).name, s.name, 'hz ' + s.hz);
    assert.equal(C.solfeggioProfile(String(s.hz)).hz, s.hz, '문자열도 알아본다');
    colors.add(s.color); beats.add(s.beat); labels.add(s.label);
  }
  assert.equal(colors.size, 9, '음마다 무대 색이 다르다');
  assert.equal(beats.size, 9, '음마다 박자가 다르다');
  assert.equal(labels.size, 9);
  assert.equal(C.isSolfeggioHz(528), true);
  assert.equal(C.isSolfeggioHz(3), false);
  assert.equal(C.solfeggioProfile(999), null);
  /* 하모닉은 그 음의 자리수 색을 따른다 — 528(사랑)은 끝수 5가 가장 세다 */
  assert.equal(C.harmonicFor(5, 528), 1);
  assert.ok(C.harmonicFor(5, 528) > C.harmonicFor(7, 528));
});

test('v19 솔페지오 소리: 9음 모두 실제 가청 주파수(tone)로 울린다', () => {
  for (const hz of SOL) {
    const plan = C.solfeggioAudioPlan(hz);
    assert.equal(plan.mode, 'tone');
    assert.equal(plan.carrier, hz);
    assert.equal(plan.lfo, 0);
    assert.ok(plan.level <= 0.08, '볼륨은 은은하게');
    assert.ok(plan.partials.length >= 1);
    assert.ok(plan.partials.every((p) => p.gain <= 0.15));
  }
  assert.equal(C.solfeggioAudioPlan(174).carrier, 174);
  assert.equal(C.solfeggioAudioPlan('963').carrier, 963);
});

/* ───────────── 3. 한 음씩 흘려보내기 · 9음계 집계 ───────────── */

test('v19 단계: 한 음마다 반응 상위 9개를 남기고, 그 음의 최고 반응을 함께 돌려준다', () => {
  const step = C.solfeggioStep(4, { stats: STATS, seed: 'v19-step' });
  assert.equal(step.ok, true);
  assert.equal(step.index, 4);
  assert.equal(step.order, 5);
  assert.equal(step.hz, 528);
  assert.equal(step.label, '528Hz');
  assert.equal(step.name, '사랑');
  assert.equal(step.reactions.length, C.SOLFEGGIO_TOP);
  assert.equal(C.SOLFEGGIO_TOP, 9);
  assert.equal(step.topNumber, step.reactions[0].n);
  assert.equal(step.reactions[0].pct, 100, '그 음의 1위는 100%');
  for (let i = 1; i < step.reactions.length; i++) {
    assert.ok(step.reactions[i].pct <= step.reactions[i - 1].pct, '반응 % 내림차순');
    assert.notEqual(step.reactions[i].n, step.reactions[i - 1].n, '같은 번호가 두 번 나오지 않는다');
  }
  assert.equal(step.numbers.length, 6, '그 음의 6개도 함께');
  /* 528(사랑)은 5·2·8 계열이 확실히 앞선다 */
  const top3 = step.reactions.slice(0, 3).map((r) => r.n);
  assert.ok(top3.includes(5), '528Hz 상위 3개에 5가 있다: ' + top3.join(','));
  /* 같은 씨앗이면 그대로, 씨앗이 다르면 달라진다 */
  const again = C.solfeggioStep(4, { stats: STATS, seed: 'v19-step' });
  assert.deepEqual(plain(again.reactions), plain(step.reactions));
  /* 고정수·제외수도 지킨다 */
  const pinned = C.solfeggioStep(0, { stats: STATS, seed: 'v19-pin', fixed: [1], excluded: [9] });
  assert.ok(pinned.reactions.every((r) => r.n !== 9), '제외수는 반응에서도 빠진다');
});

test('v19 집계: 9음계를 누적해 가장 많은 음에서 반응한 6개를 뽑는다 (동률은 반응 % 합계 순)', () => {
  const steps = C.SOLFEGGIO.map((s, i) => C.solfeggioStep(i, { stats: STATS, seed: 'v19-agg' }));
  const summary = C.solfeggioAggregate(steps);
  assert.equal(summary.ok, true);
  assert.equal(summary.mode, 'solfeggio');
  assert.equal(summary.stepCount, 9);
  assert.equal(summary.steps.length, 9);
  assert.equal(summary.numbers.length, 6);
  assert.equal(new Set(summary.numbers).size, 6, '서로 다른 6개');
  /* 순위는 (반응한 음 수, 반응 % 합, 번호) 순 */
  const r = summary.ranking;
  for (let i = 1; i < r.length; i++) {
    const a = r[i - 1], b = r[i];
    assert.ok(a.count > b.count || (a.count === b.count && a.sum > b.sum) ||
      (a.count === b.count && a.sum === b.sum && a.n < b.n), '정렬 규칙 ' + JSON.stringify([a, b]));
    assert.ok(a.count >= 1 && a.count <= 9);
  }
  /* 최다 6개는 순위표 앞 6개의 번호를 오름차순으로 */
  const wantTop = Array.from(r.slice(0, 6).map((d) => d.n)).sort((x, y) => x - y);
  assert.deepEqual(Array.from(summary.numbers), wantTop);
  assert.equal(summary.reactionTop, r[0].count, '가장 여러 음에서 반응한 횟수');
  assert.ok(summary.bestStep && summary.bestStep.hz, '가장 세게 울린 음');
  /* 9음 × 상위 9개 = 81 반응을 넘지 않는다 */
  const counted = r.reduce((a, d) => a + d.count, 0);
  assert.ok(counted <= 81, '반응 합 ' + counted);
  assert.equal(counted, summary.steps.reduce((a, s) => a + s.reactions.length, 0));
});

test('v19 집계: 손으로 만든 9단계로 정렬·동률 규칙을 그대로 확인한다', () => {
  const steps = [];
  for (let i = 0; i < 9; i++) {
    steps.push({
      ok: true, index: i, order: i + 1, hz: SOL[i], label: SOL[i] + 'Hz', name: 'x', emoji: '🎵',
      color: '#ffffff', meaning: '', topNumber: 10, topPct: 100, numbers: [10, 20, 30, 40, 11, 21],
      reactions: [
        { n: 10, pct: 100 }, { n: 20, pct: 90 }, { n: 30, pct: 80 }, { n: 40, pct: 70 }
      ]
    });
  }
  /* 10은 9음 전부, 20은 5음, 30은 5음(합계 더 큼), 40은 5음(합계 더 작음) */
  steps.forEach((s, i) => {
    s.reactions = [{ n: 10, pct: 100 }];
    if (i < 5) s.reactions.push({ n: 20, pct: 50 });
    if (i < 5) s.reactions.push({ n: 30, pct: 60 });
    if (i < 5) s.reactions.push({ n: 40, pct: 40 });
    if (i < 3) s.reactions.push({ n: 41, pct: 30 });
    s.reactions.push({ n: 42 + i, pct: 20 });   /* 한 음에서만 반응하는 번호들 */
  });
  const summary = C.solfeggioAggregate(steps);
  assert.deepEqual(plain(summary.ranking.slice(0, 5).map((d) => [d.n, d.count, d.sum])), [
    [10, 9, 900], [30, 5, 300], [20, 5, 250], [40, 5, 200], [41, 3, 90]
  ]);
  assert.deepEqual(Array.from(summary.numbers), [10, 20, 30, 40, 41, 42], '앞 6개(번호 오름차순)');
  /* 위원회·프롬프트용 줄에도 9단계와 누적 순위가 그대로 담긴다 */
  const lines = C.solfeggioLines(summary);
  assert.ok(lines.join('\n').includes('174Hz'), '음계별 줄');
  assert.ok(lines.join('\n').includes('9음계 누적 순위'));
  assert.ok(lines.join('\n').includes('최다 반응 6개: 10 · 20 · 30 · 40 · 41 · 42'), lines.join('\n'));
});

/* ───────────── 4. AI 위원회·AI 최종 조율 연동 ───────────── */

function solBrief(seed = 'v19-ai') {
  const steps = C.SOLFEGGIO.map((s, i) => C.solfeggioStep(i, { stats: STATS, seed }));
  const summary = C.solfeggioAggregate(steps);
  return { summary, brief: C.solfeggioBrief(summary, { stats: STATS }) };
}

test('v19 AI: 9단계 반응 표가 조율 프롬프트에 그대로 실리고, 폴백은 누적 6개를 지킨다', () => {
  const { summary, brief } = solBrief('v19-brief');
  assert.equal(brief.mode, 'solfeggio');
  assert.equal(brief.solfeggio.steps.length, 9);
  assert.equal(brief.solfeggio.ranking.length >= 6, true);
  assert.deepEqual(Array.from(brief.top), Array.from(summary.numbers));
  const prompt = C.tunePrompt(brief);
  for (const hz of SOL) assert.ok(prompt.includes(hz + 'Hz'), hz + 'Hz 줄');
  assert.ok(prompt.includes('9음계 누적 순위'), '누적 순위');
  assert.ok(prompt.includes(summary.numbers.map(C.pad2).join('·')), '최다 6개');
  assert.ok(prompt.includes('여러 음계에서 함께 반응한 번호'), '솔페지오 규칙');
  assert.ok(!prompt.includes('층별 평균 세기'), '솔페지오는 층별 세기 대신 반응 표');
  /* 키가 없거나 실패하면 내장 엔진이 누적 6개 그대로 마무리한다 */
  const local = C.builtinTune(brief);
  assert.equal(local.source, 'builtin');
  assert.deepEqual(Array.from(local.numbers), Array.from(summary.numbers));
  assert.ok(local.report.includes('솔페지오'), local.report);
});

test('v19 AI: 솔페지오 조율도 키 순차 페일오버를 그대로 타고, 응답 숫자를 최종 6개로 받는다', async () => {
  const { brief } = solBrief('v19-failover');
  const order = [];
  const tuned = await C.orchestrateTuneMulti(brief, [
    { keyInfo: { id: 'gemini', label: 'Gemini', source: '⚙️ 설정', index: 1 }, call: async () => { order.push(1); throw { status: 429, message: 'quota' }; } },
    {
      keyInfo: { id: 'groq', label: 'Groq', source: '⚙️ 설정', index: 2 },
      call: async () => { order.push(2); return { text: JSON.stringify({ numbers: [7, 16, 23, 28, 34, 41], report: '9음계에서 함께 울린 번호' }), model: 'gpt-oss-20b' }; }
    }
  ], { timeout: 500 });
  assert.deepEqual(order, [1, 2]);
  assert.equal(tuned.source, 'ai');
  assert.deepEqual(Array.from(tuned.numbers), [7, 16, 23, 28, 34, 41]);
  assert.ok(tuned.report.includes('9음계'));
  assert.equal(tuned.failures[0].reason, '할당량 초과');
});

test('v19 위원회: 9음계 반응 표가 위원 프롬프트에 실려 심의된다', async () => {
  const { summary } = solBrief('v19-committee');
  const lines = C.solfeggioLines(summary);
  const comm = C.loadCommittee();
  comm.slots[0] = { no: 1, provider: 'gemini', model: '', key: 'AIzaFAKE', perspective: 'stat' };
  comm.slots[1] = { no: 2, provider: 'groq', model: '', key: 'gsk_FAKE', perspective: 'contrarian' };
  comm.slots[2].key = ''; comm.slots[3].key = ''; comm.slots[4].key = '';
  const prompts = [];
  const r = await C.runCommittee({
    stats: STATS, committee: comm, demo: false, seed: 'v19-comm', extra: lines,
    callAI: (member, prompt) => {
      prompts.push(prompt);
      return Promise.resolve({ text: JSON.stringify({ numbers: [5, 8, 19, 20, 27, 33], reason: '9음계 반응' }) });
    }
  });
  assert.equal(r.ok, true);
  assert.equal(r.forSolfeggio, true, '솔페지오 자료를 안고 소집됨');
  assert.equal(prompts.length, 2);
  for (const p of prompts) {
    assert.ok(p.includes('솔페지오 9음계 순차 공명'), '9단계 표');
    assert.ok(p.includes('174Hz') && p.includes('963Hz'));
    assert.ok(p.includes('9음계 누적 순위'));
    assert.ok(p.includes('최다 반응 6개'));
  }
  assert.equal(r.members[0].numbers.length, 6);
  /* 자료 없이 소집하면 예전 그대로 */
  const plainRun = await C.runCommittee({
    stats: STATS, committee: comm, demo: false, seed: 'v19-comm2',
    callAI: (m, prompt) => { assert.ok(!prompt.includes('솔페지오')); return Promise.resolve({ text: JSON.stringify({ numbers: [1, 2, 3, 4, 5, 6] }) }); }
  });
  assert.equal(plainRun.forSolfeggio, false);
});

/* ───────────── 5. 화면 — 솔페지오 란 · ⭐ 담기 · 위원회로 ───────────── */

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
    this.style = { webkitTextSecurity: '', setProperty() {} };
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
function openApp(storage, search = '?v=19', extra = {}) {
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

test('v19 화면: 〰️ 주파수 탭 안에 🎵 솔페지오 9음계 란이 있고 다른 탭에서는 숨는다', () => {
  assert.ok(body.includes('id="solfeggioCard"'), '솔페지오 카드');
  assert.ok(body.includes('🎵 솔페지오 9음계 순차 공명'));
  assert.ok(body.includes('id="btnSolfeggio"') && body.includes('🎵 솔페지오 9음계 공명 시작'));
  assert.ok(body.includes('id="btnSolfeggioStop"') && body.includes('⏹ 멈춤'));
  assert.ok(body.includes('id="btnSolfeggioAI"') && body.includes('🧠 AI 최종 조율'));
  assert.ok(body.includes('id="btnSolfeggioCommittee"') && body.includes('🏛️ AI 위원회로 최종 심의'));
  assert.ok(body.includes('id="solfeggioSteps"') && body.includes('id="solfeggioResult"'));
  assert.ok(body.includes('id="solBadge"'), '무대 위 지금 흐르는 음 배지');
  assert.ok(body.includes('id="committeeSolfeggio"'), '위원회 심의 안내');
  for (const cls of ['.sol-card', '.sol-step', '.sol-final', '.sol-trow', '.sol-rank-chip', '.sol-badge', '.committee-sol']) {
    assert.ok(css.includes(cls), cls + ' 스타일');
  }
  assert.ok(appSrc.includes('$("#solfeggioCard").hidden = id !== "freq"'), '주파수 탭에서만');
  assert.ok(appSrc.includes('if ($("#solfeggioCard")) $("#solfeggioCard").hidden = true;'), '관심표 탭에서는 숨김');

  const env = openApp(makeStorage());
  const { app, nodes } = env;
  assert.equal(app.state.mode, 'freq', '?v=19 는 주파수 탭');
  assert.equal(nodes['#solfeggioCard'].hidden, false, '주파수 탭에서 보인다');
  assert.ok(env.text('#solfeggioResult').includes('버튼을 누르면 174Hz'), '시작 안내');
  app.switchMode('multi');
  assert.equal(nodes['#solfeggioCard'].hidden, true, '다른 탭에서는 숨는다');
});

test('v19 화면: 9음계를 돌리면 단계 칩·진행 바가 차례로 차고, 최다 6개·요약 표·⭐ 담기가 나온다', () => {
  const env = openApp(makeStorage());
  const { app, nodes, text } = env;
  const started = app.solfeggioRunSync({ seed: 'v19-sync' });
  assert.equal(started.ok, true);
  const summary = started.summary;
  assert.equal(summary.stepCount, 9);
  assert.equal(summary.numbers.length, 6);

  const chips = text('#solfeggioSteps');
  assert.equal((chips.match(/class="sol-step done/g) || []).length, 9, '9단계 모두 완료 표시');
  assert.ok(chips.includes('--sc:#ff7a6b'), '음마다 제 색');
  const box = text('#solfeggioResult');
  assert.ok(box.includes('🏆 9음계 최다 반응 6개'), box.slice(0, 200));
  assert.ok(box.includes('data-fav-mode="solfeggio"'), '⭐ 담기 버튼');
  assert.equal((box.match(/class="sol-trow/g) || []).length, 9, '9음계별 반응 표');
  assert.ok(box.includes('sol-rank-chip top'), '누적 순위 칩');
  assert.ok(box.includes('실제 당첨은 매 회차 독립 추첨'), '재미용 안내');
  assert.ok(nodes['#solfeggioMeta'].textContent.includes('9음계 완료'));
  assert.ok(nodes['#stageCounter'].innerHTML.includes('9'), '무대 카운터도 완료');
  assert.equal(nodes['#btnSolfeggioAI'].hidden, false, 'AI 최종 조율 버튼');
  assert.equal(nodes['#btnSolfeggioCommittee'].hidden, false, '위원회 버튼');
  assert.equal(nodes['#btnSolfeggio'].hidden, false, '다시 돌리기 버튼');

  /* ⭐ 내 관심표에 그대로 담긴다 */
  const nums = summary.numbers;
  app.toggleFavorite('solfeggio', nums, { label: '🎵 솔페지오 최다' });
  assert.equal(app.state.favorites.length, 1);
  assert.equal(app.state.favorites[0].mode, 'solfeggio');
  assert.equal(app.state.favorites[0].label, '🎵 솔페지오 최다');

  /* 지난 스캔은 저장되어 새로 열어도 되살아난다 */
  const store = nodes['#solfeggioResult'] && env.ctx.localStorage;
  assert.ok(store._map.has(C.SOLFEGGIO_KEY), 'lotto_solfeggio_v1 저장');
  const second = openApp(store);
  assert.ok(second.text('#solfeggioResult').includes('🏆 9음계 최다 반응 6개'), '새로 열어도 결과 유지');
  assert.equal(second.app.state.solf.summary.numbers.join(','), nums.join(','));
});

test('v19 화면: 스캔 중에는 멈춤 버튼이 뜨고, 탭을 옮기면 스캔이 정리된다', () => {
  const env = openApp(makeStorage());
  const { app, nodes } = env;
  app.solfeggioStart();
  assert.equal(app.state.solf.running, true, '스캔 시작');
  assert.equal(app.state.solf.steps.length, 1, '첫 음은 바로 계산');
  assert.equal(nodes['#btnSolfeggioStop'].hidden, false);
  assert.equal(nodes['#solfeggioProgress'].hidden, false);
  assert.equal(nodes['#solBadge'].hidden, false, '무대 배지에 지금 흐르는 음');
  assert.ok(nodes['#solBadge'].textContent.includes('174Hz'));
  const chips = env.text('#solfeggioSteps');
  assert.equal((chips.match(/class="sol-step on/g) || []).length, 1, '듣는 중인 음 표시');
  /* 탭을 옮기면 8초를 기다리지 않고 정리된다 */
  app.switchMode('multi');
  assert.equal(app.state.solf.running, false);
  assert.equal(app.state.busy, false, '발급 버튼도 풀린다');
  assert.equal(nodes['#solBadge'].hidden, true);
});

test('v19 화면: 🏛️ AI 위원회로 최종 심의 — 9음계 표를 안고 위원회가 바로 소집된다', async () => {
  const env = openApp(makeStorage());
  const { app, nodes } = env;
  app.solfeggioRunSync({ seed: 'v19-to-committee' });
  const nums = app.state.solf.summary.numbers.slice();
  app.solfeggioToCommittee();
  assert.equal(app.state.mode, 'council', '구 내부 위원회(원탁) 화면으로');
  assert.ok(Array.isArray(app.state.committeeExtra) && app.state.committeeExtra.join('\n').includes('174Hz'), '9단계 자료가 실린다');
  assert.equal(nodes['#committeeSolfeggio'].hidden, false, '심의 안내');
  assert.ok(nodes['#committeeSolfeggio'].innerHTML.includes(nums.map(C.pad2).join(' · ')));
  for (let i = 0; i < 60 && !String(nodes['#committeeTable'].innerHTML).includes('cm-status'); i++) {
    await new Promise((r) => setImmediate(r));
  }
  const table = String(nodes['#committeeTable'].innerHTML);
  assert.ok(table.includes('cm-row'), '위원 표가 그려진다');
  assert.equal(nodes['#committeeSolfeggio'].hidden, false, '결과 뒤에도 안내 유지');
  /* 다른 탭으로 나가면 심의 자료는 내려간다 */
  app.state.busy = false;
  app.switchMode('multi');
  assert.equal(app.state.committeeExtra, null);
  assert.equal(nodes['#committeeSolfeggio'].hidden, true);
});

test('v19 화면: 9음계 스캔 중 소리·무대가 음마다 바뀐다 (소리 켜짐일 때만)', () => {
  assert.ok(appSrc.includes('if (AUD.on) playPlan(C.solfeggioAudioPlan(step.hz), 0.9);'), '그 음의 실음');
  assert.ok(appSrc.includes('u.setHz(step.hz);'), '무대 주파수 전환');
  assert.ok(appSrc.includes('u.burst(step.color, 1.05)'), '음마다 파동 한 겹');
  assert.ok(appSrc.includes('solStepBadge(step)'), '무대 배지');
  assert.ok(appSrc.includes('C.SOLFEGGIO_STEP_MS'), '0.9초씩');
  assert.equal(C.SOLFEGGIO_STEP_MS, 900);
  /* 소리가 꺼져 있으면 조용히 지나간다 */
  const env = openApp(makeStorage());
  assert.equal(env.app.state.sound, false);
  const fn = appSrc.slice(appSrc.indexOf('function applySolfeggioStage'), appSrc.indexOf('function solfeggioCompute'));
  assert.ok(fn.includes('if (AUD.on)'), 'AUD.on 가드');
});

/* ───────────── 6. 3D/2D 무대 ───────────── */

test('v19 무대: 솔페지오 음마다 파동 색·박자가 바뀌고, 369·639·963Hz 는 무대 스타일에서도 빠졌다', () => {
  assert.ok(!/^\s*369: \{/m.test(threeSrc), '3D STYLES 에 369 없음');
  assert.ok(!/^\s*639: \{/m.test(threeSrc), '3D STYLES 에 639 없음');
  assert.ok(!/^\s*963: \{/m.test(threeSrc), '3D STYLES 에 963 없음');
  assert.ok(threeSrc.includes('CORE.solfeggioProfile'), '3D 가 솔페지오 프로필을 읽는다');
  assert.ok(threeSrc.includes('CORE.isSolfeggioHz'), 'setHz 가 솔페지오를 알아본다');
  assert.ok(threeSrc.includes('function burst(color)'), '2D 폴백에도 파동 한 겹');
  assert.ok(threeSrc.includes('setHz: setHz, burst: burst'), '2D 무대가 burst 를 내보낸다');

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
  const U = ctx.window.LottoUniverse;
  const low = U.styleFor(174);
  const high = U.styleFor(963);
  assert.equal(low.css, '#ff7a6b', '174 근본은 붉은 쪽');
  assert.equal(high.css, '#9be8ff', '963 왕관은 푸른 쪽');
  assert.ok(high.speed > low.speed, '높은 음이 더 빠르게 맥동');
  assert.ok(high.ring > low.ring, '높은 음의 고리가 더 크다');
  const u2 = U.create(new FakeEl('canvas'), { onEvent: () => {} });
  assert.equal(u2.mode, '2d');
  u2.setHz(528);
  assert.equal(u2.state.hz, 528, '2D 무대가 솔페지오 음을 받는다');
  assert.equal(u2.state.planet, null, '행성 하이라이트는 없다');
  assert.equal(typeof u2.burst, 'function');
  u2.burst('#7cf0a8', 1);
  u2.dispose();
});

/* ───────────── 7. 배포 ───────────── */

test('v19 배포: ?v=19 · sw.js 캐시 v34 · 이전 이력 유지', () => {
  assert.ok(html.includes('if (v === "19") S.mode = "freq"'), '?v=19 딥링크');
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v41';/);
  assert.match(sw, /v34: '🍀 AI 로또 발급기' v19/);
  assert.ok(sw.includes('솔페지오 9음계'), 'v34 안내');
  assert.ok(sw.includes('174'), '9음계 안내');
  assert.match(sw, /v33: '🍀 AI 로또 발급기' v18/, 'v18 이력도 남는다');
  assert.match(sw, /v32: '🍀 AI 로또 발급기' v17/);
});

test('v19 배포: 사이드카 파일이 www/lotto/index.html·downloads/ai-lotto.html 과 같다', () => {
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  for (const part of ['SOLFEGGIO', 'solfeggioStep', 'solfeggioAggregate', 'solfeggioBrief',
    'solfeggioAudioPlan', 'SOLFEGGIO_KEY', 'btnSolfeggio', 'solfeggioCard', 'solfeggioToCommittee',
    'committeeSolfeggio', 'solBadge']) {
    assert.ok(html.includes(part), part);
  }
  assert.ok(html.includes('174Hz') && html.includes('963Hz'));
});
