// test/ai-lotto-v22.test.mjs
// 🎱 AI 로또 v22 — 「⚛️ 1:1 공명 상위 3룰 · 화면 안 AI 위원회 3인 룰 심의 · 📊 공명 백테스트 탭」
//   ① 화면 탭: 🌌 다중통계 · 🌪️ 이변번호 · ⚛️ 1:1 공명 · 📊 공명 백테스트 (2×2) + ⭐ 내 관심표
//      — 🏛️ AI 위원회 · 🐸 황금두꺼비 탭은 제거(내부 함수 유지), 위원회 3인 심의는 1:1 공명 화면 안에 내장
//   ② 1:1 공명 상위 3룰(decay9 기본 · max3 · top1) — 룰마다 추천 조합·공명 순위·AI 위원회 전달 자료
//   ③ 📊 공명 백테스트 — 실제 역대 데이터 · 미래참조 0 · 3룰 vs 무작위(0.80개·5등+ 2.38%) · 분포·가상구매
//   ④ sw.js 캐시 v39 · 단일 HTML 동기화
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const HTML_PATH = path.join(REPO_ROOT, 'www', 'lotto', 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');
const body = fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'body.html'), 'utf8');
const appSrc = fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'app.js'), 'utf8');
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
const LAST = rawDraws[rawDraws.length - 1];
const SAMPLE_PAIR = C.runPairRounds({ stats: STATS, seed: 'v22-sample' });

/* ───────────── 1. 탭 구성 (4 + ⭐) ───────────── */

test('v24 탭: 5개 엔진(다중통계·이변번호·1:1 공명·공명 백테스트·AI 위원회) + ⭐ 내 관심표, 두꺼비·주파수 탭 없음', () => {
  assert.deepEqual(Array.from(C.MODES.map((m) => m.id)), ['multi', 'anomaly', 'pair', 'backtest', 'committee']);
  assert.deepEqual(Array.from(C.TABS.map((t) => t.id)), ['multi', 'anomaly', 'pair', 'backtest', 'committee', 'total']);
  assert.ok(C.MODES.find((m) => m.id === 'committee'), 'v24 🏛️ AI 위원회 단독 탭');
  assert.equal(C.MODES.find((m) => m.id === 'committee').emoji, '🏛️');
  assert.equal(C.MODES.find((m) => m.id === 'committee').name, 'AI 위원회');
  assert.equal(C.MODES.find((m) => m.id === 'toad'), undefined, '황금두꺼비 탭 제거');
  assert.equal(C.MODES.find((m) => m.id === 'freq'), undefined, '주파수 탭 없음');
  assert.ok(C.MODES.find((m) => m.id === 'backtest').emoji === '📊');
  assert.ok(C.MODES.find((m) => m.id === 'backtest').name.includes('공명 백테스트'));
  assert.ok(C.MODE_LABEL.backtest.includes('공명 백테스트'));
  assert.equal(C.modeShort('backtest'), '백테');
  /* v24 2열 × 3행 그리드 — 5모드 + ⭐ 내 관심표가 6칸을 채운다 */
  assert.ok(css.includes('grid-template-columns: repeat(2, minmax(0, 1fr))'));
  assert.ok(!css.includes('.mode-btn:nth-child(3n+1):nth-last-child(3)'));
  assert.ok(!css.includes('.mode-btn:nth-child(3n+2):nth-last-child(2)'));
  assert.match(css, /\.mode-btn\.total\s*\{[^}]*grid-column:\s*span 1/);
  /* 내부 위원회·두꺼비 함수는 그대로 남는다 */
  assert.equal(typeof C.runCommittee, 'function');
  assert.equal(typeof C.runToad, 'function');
  assert.equal(typeof C.committeePrompt, 'function');
});

/* ───────────── 2. 상위 3룰 (decay9 · max3 · top1) ───────────── */

test('v22 룰 카탈로그: decay9(기본·K=9·λ=0.7) · max3(K=3) · top1(K=1) 3개 룰', () => {
  assert.deepEqual(Array.from(C.PAIR_RULES.map((r) => r.id)), ['decay9', 'max3', 'top1']);
  assert.equal(C.PAIR_RULE_DEFAULT, 'decay9');
  const d = C.pairRuleInfo('decay9');
  assert.equal(d.k, 9); assert.equal(d.lambda, 0.7);
  assert.ok(d.name.includes('가중감쇠'));
  assert.equal(C.pairRuleInfo('max3').k, 3);
  assert.equal(C.pairRuleInfo('top1').k, 1);
  assert.ok(C.pairRuleDisplay('max3').includes('최고 공명'));
  assert.equal(C.pairRuleInfo('없는룰').id, 'decay9', '알 수 없는 룰은 기본값');
});

test('v22 코어: runPairRounds 가 3룰을 모두 계산하고 각 룰의 추천·공명 순위가 공식과 일치한다', () => {
  const r = SAMPLE_PAIR;
  assert.equal(r.rule, 'decay9');
  assert.ok(r.ruleLabel.includes('최근 가중감쇠'));
  assert.deepEqual(Object.keys(r.rules).sort(), ['decay9', 'max3', 'top1']);

  /* decay9 = Σ_{a=0..8} 0.7^a · r_{t-1-a}(n) 상위 6개 */
  const dec = {};
  for (let n = 1; n <= 45; n++) {
    let s = 0;
    for (let a = 0; a < 9; a++) s += Math.pow(0.7, a) * (r.rounds[a].resonance[n] || 0);
    dec[n] = s;
  }
  const topDec = Object.keys(dec).map(Number).sort((a, b) => dec[b] - dec[a] || a - b).slice(0, 6).sort((a, b) => a - b);
  assert.deepEqual(plain(r.rules.decay9.numbers), topDec, 'decay9 추천 = 가중감쇠 상위 6');
  assert.deepEqual(plain(r.numbers), topDec, '기본 룰 추천 = numbers');

  /* max3 = max_{a=0..2} r_{t-1-a}(n) 상위 6개 */
  const mx = {};
  for (let n = 1; n <= 45; n++) {
    let s = 0;
    for (let a = 0; a < 3; a++) s = Math.max(s, r.rounds[a].resonance[n] || 0);
    mx[n] = s;
  }
  const topMx = Object.keys(mx).map(Number).sort((a, b) => mx[b] - mx[a] || a - b).slice(0, 6).sort((a, b) => a - b);
  assert.deepEqual(plain(r.rules.max3.numbers), topMx, 'max3 추천 = 최근 3회차 최대 공명 상위 6');

  /* top1 = 최신 회차 그리디 1:1 짝 6개 (기존 방식) */
  assert.deepEqual(plain(r.rules.top1.numbers), plain(r.rounds[0].numbers), 'top1 추천 = 직전 회차 6짝');
  assert.ok(r.rules.top1.numbers.every((n) => r.rounds[0].pairs.some((p) => p.to === n)));

  /* 이월수 허용 — 회차 당첨번호도 다른 발신의 짝 후보(topRes)에 들어간다 (v25: 9회차 전체에서 확인) */
  const anyCarry = r.rounds.some((rd) => {
    const src = new Set(rd.sources);
    return rd.topRes.some((x) => src.has(x.n));
  });
  assert.ok(anyCarry, '당첨번호가 회차 공명 상위(topRes)에 들어갈 수 있다(이월수 포함)');
  /* 룰 순위는 점수 내림차순 */
  for (const id of ['decay9', 'max3']) {
    const rk = r.rules[id].ranking;
    for (let i = 1; i < rk.length; i++) assert.ok(rk[i - 1].score >= rk[i].score, id + ' 순위 정렬');
    assert.ok(rk[0].pct === 100, id + ' 1위 = 100%');
  }
  /* 회차별 공명 상위 r(n) 칩 */
  assert.equal(r.rounds[0].topRes.length, 6);
  assert.ok(r.rounds[0].topRes[0].pct > 0);
});

test('v22 코어: applyPairRule 로 룰을 바꾸면 추천 조합·순위가 즉시 바뀌고 스냅숏 복원 후에도 유지된다', () => {
  const r = C.runPairRounds({ stats: STATS, seed: 'v22-apply' });
  const res = { ok: true, mode: 'pair', games: [r], fixed: [], excluded: [] };
  for (const id of ['max3', 'top1', 'decay9']) {
    C.applyPairRule(res, id);
    assert.equal(r.rule, id);
    assert.deepEqual(plain(r.numbers), plain(r.rules[id].numbers), id + ' 추천 반영');
    assert.deepEqual(plain(r.aggregate.ranking.map((d) => d.n)), plain(r.rules[id].ranking.map((d) => d.n)));
    assert.equal(r.aggregate.rule, id);
  }
  const snap = C.modeResultSnapshot('pair', res);
  const roundTrip = C.modeResultSnapshot('pair', JSON.parse(JSON.stringify(snap)));
  const g = roundTrip.games[0];
  assert.equal(g.rule, 'decay9');
  assert.deepEqual(Object.keys(g.rules).sort(), ['decay9', 'max3', 'top1']);
  assert.equal(g.rounds[0].topRes.length, 6, '회차 공명 상위 복원');
  C.applyPairRule(roundTrip, 'max3');
  assert.deepEqual(plain(roundTrip.games[0].numbers), plain(r.rules.max3.numbers));
  assert.deepEqual(plain(roundTrip.games[0].rule), 'max3');
});

test('v22 코어: 3룰 모두 고정수는 반드시 넣고 제외수는 뺀다', () => {
  const fixed = [7, 9];
  const excluded = [1, 2, 3, 4, 5, 6, 8];
  for (const rule of ['decay9', 'max3', 'top1']) {
    const r = C.runPairRounds({ stats: STATS, seed: 'v22-sel-' + rule, fixed, excluded, rule });
    assert.equal(r.ok, true);
    assert.equal(r.rule, rule);
    fixed.forEach((n) => assert.ok(r.numbers.includes(n), rule + ' 고정수 ' + n));
    excluded.forEach((n) => assert.ok(!r.numbers.includes(n), rule + ' 제외수 ' + n));
    assert.equal(new Set(r.numbers).size, 6);
    assert.deepEqual(plain(r.numbers), plain(r.rules[rule].numbers));
  }
});

/* ───────────── 3. AI 위원회 전달 자료 (ruleName · recommended) ───────────── */

test('v22 위원회: pairNineSummary 와 runCommittee.pairInfo 에 선택한 룰(ruleName)·추천 조합이 실린다', async () => {
  for (const id of ['decay9', 'max3', 'top1']) {
    const p9 = C.pairNineSummary(SAMPLE_PAIR, id);
    assert.equal(p9.rule, id);
    assert.equal(p9.ruleName, C.pairRuleInfo(id).name);
    assert.ok(p9.ruleLabel.includes(C.pairRuleInfo(id).tag));
    assert.deepEqual(plain(p9.recommended), plain(SAMPLE_PAIR.rules[id].numbers));
    assert.equal(p9.ranking[0].pct, 100);
  }
  const comm = C.defaultCommittee();
  comm.demoCount = 3;
  const p9 = C.pairNineSummary(SAMPLE_PAIR, 'max3');
  const prompts = [];
  const out = await C.runCommittee({
    stats: STATS, committee: comm, demo: true, demoCount: 3, seed: 'v22-comm', pairNine: p9,
    callAI: (m, p) => { prompts.push(p); return Promise.resolve('{}'); }
  });
  assert.equal(out.ok, true);
  assert.equal(out.forPair, true);
  assert.equal(out.pairInfo.rule, 'max3');
  assert.equal(out.pairInfo.ruleName, '최고 공명');
  assert.ok(out.pairInfo.ruleLabel.includes('K=3'));
  assert.deepEqual(plain(out.pairInfo.recommended), plain(SAMPLE_PAIR.rules.max3.numbers));
  assert.equal(out.members.length, 3, '위원 3인 (키 없으면 내장 위원)');
  out.members.forEach((m) => {
    assert.equal(m.numbers.length, 6);
    assert.ok(/1:1 공명/.test(m.reason), m.reason);
    assert.ok(m.prompt.includes(p9.ruleLabel), '프롬프트에 선택한 룰');
    assert.ok(m.prompt.includes('회차 공명 상위'), '프롬프트에 회차 공명 상위');
    assert.equal((m.prompt.match(/회 당첨/g) || []).length, 9, '9회차 공명 조합 줄');
  });
  /* 스냅숏에도 pairInfo.ruleName·recommended 가 남는다 */
  const snap = C.modeResultSnapshot('committee', out);
  assert.equal(snap.pairInfo.rule, 'max3');
  assert.equal(snap.pairInfo.ruleName, '최고 공명');
  assert.deepEqual(plain(snap.pairInfo.recommended), plain(SAMPLE_PAIR.rules.max3.numbers));
});

/* ───────────── 4. 📊 공명 백테스트 코어 ───────────── */

test('v22 백테스트: 실제 역대 데이터(21~1256회)로 3룰을 돌려 무작위 기준선과 비교한다 — 미래참조 0', () => {
  const bt = C.runPairBacktest({ stats: STATS });
  assert.equal(bt.ok, true);
  assert.equal(bt.dataInfo.from, 21);
  assert.equal(bt.dataInfo.to, 1256);
  assert.equal(bt.dataInfo.n, 1236);
  assert.deepEqual(Object.keys(bt.windows).sort(), ['100', '300', '50', 'all']);
  assert.equal(bt.windows['50'].n, 50);
  assert.equal(bt.windows['100'].n, 100);
  assert.equal(bt.windows['300'].n, 300);
  assert.equal(bt.windows.all.n, 1236);
  assert.equal(bt.windows['50'].from, 1207);
  assert.equal(bt.windows['50'].to, 1256);
  /* 무작위 기준선 */
  assert.equal(bt.baseline.meanHits, 0.8);
  assert.ok(Math.abs(bt.baseline.ge3 - 0.0238341) < 1e-6);
  assert.ok(bt.honesty.includes('무작위'));
  assert.ok(bt.honesty.includes('0.80개'));
  /* 구간별 3룰 지표 — 1,256회 데이터 기준(v25 재계산, jitter=0) */
  const all = bt.windows.all.rules;
  const byId = (list, id) => list.find((x) => x.id === id);
  const dAll = byId(all, 'decay9'), mAll = byId(all, 'max3'), tAll = byId(all, 'top1');
  assert.equal(dAll.meanHits, 0.8042); assert.equal(dAll.ge3, 36); assert.equal(dAll.exactly4, 6); assert.equal(dAll.ge5, 0); assert.equal(dAll.maxHits, 4);
  assert.equal(mAll.meanHits, 0.8123); assert.equal(mAll.ge3, 28); assert.equal(mAll.exactly4, 0); assert.equal(mAll.maxHits, 3);
  assert.equal(tAll.meanHits, 0.8066); assert.equal(tAll.ge3, 34); assert.equal(tAll.exactly4, 2); assert.equal(tAll.maxHits, 4);
  for (const rm of all) assert.equal(rm.n, 1236);
  for (const rm of all) assert.equal(rm.dist.reduce((a, b) => a + b, 0), 1236);

  const w50 = bt.windows['50'].rules;
  assert.equal(byId(w50, 'decay9').meanHits, 0.64); assert.equal(byId(w50, 'decay9').ge3, 2);
  assert.equal(byId(w50, 'max3').meanHits, 0.86);
  assert.equal(byId(w50, 'top1').meanHits, 1.04); assert.equal(byId(w50, 'top1').ge3, 0);

  const w100 = bt.windows['100'].rules;
  assert.equal(byId(w100, 'decay9').meanHits, 0.71); assert.equal(byId(w100, 'decay9').ge3, 4);
  assert.equal(byId(w100, 'max3').meanHits, 0.77);
  assert.equal(byId(w100, 'top1').meanHits, 0.84); assert.equal(byId(w100, 'top1').ge3, 1);

  const w300 = bt.windows['300'].rules;
  assert.equal(byId(w300, 'decay9').meanHits, 0.7367); assert.equal(byId(w300, 'decay9').ge3, 5);
  assert.equal(byId(w300, 'max3').meanHits, 0.7367); assert.equal(byId(w300, 'max3').ge3, 6);
  assert.equal(byId(w300, 'top1').meanHits, 0.77); assert.equal(byId(w300, 'top1').ge3, 8);

  /* 가상 구매 시뮬레이션 — 회차당 1게임 1,000원 · 5등 5,000 · 4등 50,000 */
  assert.equal(dAll.spend, 1236000);
  assert.equal(dAll.prize, 30 * 5000 + 6 * 50000);
  assert.equal(dAll.profit, dAll.prize - dAll.spend);
  assert.equal(mAll.prize, 28 * 5000);
  assert.equal(tAll.prize, 32 * 5000 + 2 * 50000);
  assert.equal(byId(w50, 'decay9').spend, 50000);
  assert.equal(byId(w50, 'decay9').prize, 2 * 5000);
  /* 두 번째 호출은 캐시 */
  const again = C.runPairBacktest({ stats: STATS });
  assert.equal(again, bt);
});

test('v22 백테스트: 창 집계 함수는 적중 분포·등수 횟수·손익을 정확히 센다', () => {
  const m = C.pairBacktestWindowMetrics([3, 4, 5, 0, 1, 2, 6], 0);
  assert.equal(m.n, 7);
  assert.deepEqual(plain(m.dist), [1, 1, 1, 1, 1, 1, 1]);
  assert.equal(m.exactly3, 1);
  assert.equal(m.exactly4, 1);
  assert.equal(m.ge5, 2);
  assert.equal(m.ge3, 4);
  assert.equal(m.maxHits, 6);
  assert.equal(m.meanHits, Math.round((21 / 7) * 10000) / 10000);
  assert.equal(m.spend, 7000);
  assert.equal(m.prize, 1 * 5000 + 1 * 50000 + 2 * 1500000);
  /* 최근 2회만 집계 */
  const m2 = C.pairBacktestWindowMetrics([0, 1, 2, 3, 4], 3);
  assert.equal(m2.n, 2);
  assert.equal(m2.meanHits, 3.5);
  assert.equal(m2.ge3, 2);
});

/* ───────────── 5. 화면 — 1:1 공명 3룰 · 화면 안 위원회 · 백테스트 ───────────── */

function fakeClassList() {
  const set = new Set();
  return {
    add(...c) { c.forEach((x) => set.add(x)); }, remove(...c) { c.forEach((x) => set.delete(x)); },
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
    this.children = []; this.attributes = {};
    this.style = { webkitTextSecurity: '', setProperty() {} };
    this._html = ''; this.textContent = ''; this.className = '';
    this.hidden = false; this.disabled = false; this.classList = fakeClassList();
    this.clientWidth = 360; this.offsetWidth = 360; this.width = 780; this.height = 520;
  }
  get innerHTML() { return this._html + this.children.map((c) => (c && c._render ? c._render() : '')).join(''); }
  set innerHTML(v) { this._html = String(v == null ? '' : v); this.children = []; }
  _render() { return this.innerHTML; }
  appendChild(c) { this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; }
  addEventListener() {} removeEventListener() {}
  querySelector() { return null; } querySelectorAll() { return []; }
  getContext() { return fakeCtx2d(); }
  cloneNode() { const c = new FakeEl(this.tagName.toLowerCase()); c.clientWidth = this.clientWidth; c.width = this.width; c.height = this.height; return c; }
  focus() {}
}
function makeStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); }, _map: map };
}
function openApp(storage, search = '?v=22', extra = {}) {
  const nodes = {};
  const documentObj = {
    readyState: 'complete', body: new FakeEl('body'), createElement: (t) => new FakeEl(t),
    querySelector: (sel) => nodes[sel] || (nodes[sel] = new FakeEl('div')),
    querySelectorAll: () => [], addEventListener: () => {}, execCommand: () => true
  };
  const ctx = vm.createContext(Object.assign({
    console, Date, Math, JSON, isFinite, Promise, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Set, Map, Error, TypeError, URLSearchParams,
    document: documentObj, navigator: {}, performance: { now: () => Date.now() },
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
    setTimeout: () => 0, clearTimeout: () => {}, localStorage: storage
  }, extra));
  ctx.window = ctx;
  ctx.devicePixelRatio = 1;
  ctx.addEventListener = () => {}; ctx.removeEventListener = () => {}; ctx.confirm = () => true;
  ctx.location = { protocol: 'http:', search, href: 'http://localhost/lotto/' + search };
  ctx.LOTTO_DRAWS_RAW = JSON.parse(JSON.stringify(rawDraws));
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_APP_START@@ */'), html.indexOf('/* @@LOTTO_APP_END@@ */')), ctx);
  return { app: ctx.window.LottoApp, ctx, nodes, text: (sel) => nodes[sel].innerHTML.replace(/\s+/g, ' ') };
}
async function waitFor(cond, tries = 400) {
  for (let i = 0; i < tries && !cond(); i++) await new Promise((res) => setImmediate(res));
  return cond();
}

test('v22 화면 HTML: 룰 칩 · 화면 안 위원회 패널 · 백테스트 카드가 body/style 에 있다', () => {
  assert.ok(body.includes('id="pairRules"'));
  assert.ok(body.includes('data-pair-rule="decay9"') && body.includes('data-pair-rule="max3"') && body.includes('data-pair-rule="top1"'));
  assert.ok(body.includes('id="pairCommitteeCard"') && body.includes('id="pairCommitteeBody"'));
  assert.ok(body.includes('id="btnPairCommittee"') && body.includes('id="btnPairCommitteeAll"'));
  assert.ok(body.includes('id="backtestCard"') && body.includes('id="backtestResult"'));
  assert.ok(body.includes('data-bt-window="50"') && body.includes('data-bt-window="100"') && body.includes('data-bt-window="300"') && body.includes('data-bt-window="all"'));
  assert.ok(body.includes('로또는 독립 추첨이라 통계적으로는 무작위'), '솔직한 안내 한 줄');
  for (const cls of ['.pair-rules', '.pr-chip', '.pair-committee-card', '.pcc-member', '.pcc-common-chips', '.bt-card', '.bt-win', '.bt-table', '.bt-dist-bar', '.bt-sim-row', '.bt-use']) {
    assert.ok(css.includes(cls), cls);
  }
  assert.ok(appSrc.includes('pairCommitteeRunAll') && appSrc.includes('runPairBacktestNow'));
});

test('v22 화면: 5+1 탭이 그려지고 ?v=22 로 1:1 공명 탭이 열린다', () => {
  const { app, nodes } = openApp(makeStorage(), '?v=22');
  assert.equal(app.state.mode, 'pair');
  const nav = nodes['#modeTabs'];
  assert.equal(nav.children.length, 6);
  assert.deepEqual(nav.children.map((b) => b.getAttribute('data-mode')), ['multi', 'anomaly', 'pair', 'backtest', 'committee', 'total']);
  assert.equal(app.state.pairRule, 'decay9', '기본 룰 = 최근 가중감쇠');
  assert.equal(nodes['#pairRules'].hidden, false, '1:1 공명 화면 상단 룰 칩');
  assert.equal(nodes['#backtestCard'].hidden, true);
});

test('v22 화면: 1:1 공명 결과 → 룰 전환 즉시 추천 6개·순위·화면 안 AI 위원회 3인 심의가 바뀐다', async () => {
  const { app, nodes, text } = openApp(makeStorage(), '?v=22');
  const r = C.runPairRounds({ stats: STATS, seed: 'v22-screen' });
  app.rememberModeResult({ ok: true, mode: 'pair', games: [r], fixed: [], excluded: [] });
  app.switchMode('pair');
  let view = text('#resultBody');
  assert.ok(view.includes('pn-rule'), '룰 표시');
  assert.ok(view.includes('최근 가중감쇠'), '기본 룰 이름');
  assert.ok(view.includes('가중감쇠 공명 순위'), '룰 공명 순위 칩');
  assert.ok(view.includes('🏆 추천 조합'));
  assert.ok(view.includes('회차 공명 상위 r(n)'), '회차별 공명 상위 칩');
  assert.equal((view.match(/class="pn-round(?: latest)?"/g) || []).length, 9, '9회차 카드');
  assert.equal(nodes['#btnPairCommittee'].hidden, false);
  assert.equal(nodes['#btnPairCommitteeAll'].hidden, false);
  assert.ok(nodes['#resultMeta'].textContent.includes('최근 가중감쇠'));
  /* 화면 안 위원회 패널이 뜬다 (아직 심의 전 안내) */
  assert.equal(nodes['#pairCommitteeCard'].hidden, false, '탭 이동 없이 같은 화면');
  assert.ok(nodes['#pairCommitteeBody'].innerHTML.includes('아래 「🏛️ AI 위원회로 룰 심의」'));

  /* 룰 전환 — max3 */
  app.setPairRule('max3');
  assert.equal(app.state.pairRule, 'max3');
  view = text('#resultBody');
  assert.ok(view.includes('최고 공명'), 'max3 룰 표시');
  assert.ok(view.includes('최고 공명 순위'));
  const max3Nums = plain(r.rules.max3.numbers).sort((a, b) => a - b);
  const cur1 = app.currentModeResult('pair').games[0];
  assert.deepEqual(plain(cur1.numbers), max3Nums, '즉시 추천 6개 반영');
  assert.equal(cur1.rule, 'max3');
  assert.ok(nodes['#resultMeta'].textContent.includes('최고 공명'));

  /* 룰 전환으로 AI 위원회 3인 심의가 그 룰 기준으로 자동 실행된다 */
  const ok10 = await waitFor(() => app.state.pairCommittee && app.state.pairCommittee.byRule && app.state.pairCommittee.byRule.max3);
  assert.ok(ok10, 'max3 룰 AI 위원회 결과');
  const res3 = app.state.pairCommittee.byRule.max3;
  assert.equal(res3.members.length, 3, '위원 3인');
  assert.equal(res3.pairInfo.rule, 'max3');
  assert.equal(res3.pairInfo.ruleName, '최고 공명');
  assert.deepEqual(plain(res3.pairInfo.recommended), max3Nums);
  res3.members.forEach((m) => assert.equal(m.numbers.length, 6));
  const html3 = nodes['#pairCommitteeBody'].innerHTML;
  assert.equal((html3.match(/class="pcc-member"/g) || []).length, 3, '위원 3명 결과표');
  assert.ok(html3.includes('공통 번호 (2명 이상 겹침)'));
  assert.ok(html3.includes('common') || html3.includes('pcc-cnone'), '공통 번호 표시');
  assert.ok(nodes['#pairCommitteeMeta'].textContent.includes('1개 룰 결과'));

  /* top1 전환 */
  app.setPairRule('top1');
  const cur2 = app.currentModeResult('pair').games[0];
  assert.deepEqual(plain(cur2.numbers), plain(r.rules.top1.numbers));
  assert.equal(cur2.rule, 'top1');
  const okT = await waitFor(() => app.state.pairCommittee.byRule && app.state.pairCommittee.byRule.top1);
  assert.ok(okT, 'top1 룰 AI 위원회 결과');
  assert.equal(app.state.pairCommittee.byRule.top1.pairInfo.rule, 'top1');
});

test('v22 화면: 「3개 룰 전체 AI 심의」 — 룰마다 3인 결과표와 공통 번호가 한 화면에 쌓인다', async () => {
  const { app, nodes } = openApp(makeStorage(), '?v=22');
  const r = C.runPairRounds({ stats: STATS, seed: 'v22-all' });
  app.rememberModeResult({ ok: true, mode: 'pair', games: [r], fixed: [], excluded: [] });
  app.switchMode('pair');
  app.pairCommitteeRunAll();
  const ok = await waitFor(() => app.state.pairCommittee && !app.state.pairCommittee.busyAll && Object.keys(app.state.pairCommittee.byRule).length === 3);
  assert.ok(ok, '3룰 전체 심의 완료');
  const html3 = nodes['#pairCommitteeBody'].innerHTML;
  assert.equal((html3.match(/data-pcc-rule="/g) || []).length, 3, '룰 3개 블록');
  assert.equal((html3.match(/class="pcc-member"/g) || []).length, 9, '룰마다 3인 = 9행');
  assert.ok(html3.includes('data-pcc-rule="decay9"') && html3.includes('data-pcc-rule="max3"') && html3.includes('data-pcc-rule="top1"'));
  for (const id of ['decay9', 'max3', 'top1']) {
    const res = app.state.pairCommittee.byRule[id];
    assert.equal(res.pairInfo.rule, id);
    assert.deepEqual(plain(res.pairInfo.recommended), plain(r.rules[id].numbers));
  }
  assert.equal((html3.match(/공통 번호 \(2명 이상 겹침\)/g) || []).length, 3);
});

test('v22 화면: 스캔 직후 자동으로 선택한 룰의 AI 위원회 3인 심의가 시작된다 (탭 이동 없음)', async () => {
  const { app, nodes } = openApp(makeStorage(), '?v=22');
  app.setPairRule('decay9');
  const r = C.runPairRounds({ stats: STATS, seed: 'v22-auto', rule: 'decay9' });
  app.rememberModeResult({ ok: true, mode: 'pair', games: [r], fixed: [], excluded: [] });
  app.switchMode('pair');
  app.pairAfterScanAuto();
  const ok = await waitFor(() => app.state.pairCommittee && app.state.pairCommittee.byRule && app.state.pairCommittee.byRule.decay9);
  assert.ok(ok, '자동 심의 결과');
  assert.equal(app.state.mode, 'pair', '탭 이동 없음');
  assert.equal(nodes['#pairCommitteeCard'].hidden, false);
  assert.equal(app.state.pairCommittee.byRule.decay9.members.length, 3);
  assert.equal(app.state.pairCommittee.byRule.decay9.pairInfo.ruleName, '최근 가중감쇠');
  assert.ok(nodes['#pairCommitteeBody'].innerHTML.includes('공통 번호 (2명 이상 겹침)'));
});

test('v22 화면: 📊 공명 백테스트 탭 — 실행·구간 전환·성적표·분포·가상구매·룰 적용 버튼', () => {
  const { app, nodes } = openApp(makeStorage(), '?v=22');
  app.switchMode('backtest');
  assert.equal(app.state.mode, 'backtest');
  assert.equal(nodes['#backtestCard'].hidden, false);
  assert.equal(nodes['#stageCard'].hidden, true, '백테스트 탭은 무대 없이 보고서만');
  assert.equal(nodes['#padCard'].hidden, true);
  assert.equal(nodes['#bottomBar'].hidden, true);
  assert.ok(nodes['#backtestResult'].innerHTML.includes('백테스트 실행을 누르면'), '실행 전 안내');

  const data = app.runPairBacktestNow();
  assert.equal(data.ok, true);
  assert.equal(app.state.pairBacktest, data);
  /* 기본 구간 100회 → 전체로 바꿔 1,234회 지표 확인 */
  app.state.pairBacktestWindow = 'all';
  app.renderPairBacktest();
  let view = nodes['#backtestResult'].innerHTML;
  assert.ok(view.includes('무작위 기준선'), '무작위 기준선 표시');
  assert.ok(view.includes('0.800개'), '기준선 평균 0.800개');
  assert.ok(view.includes('2.38%'), '기준선 5등+ 2.38%');
  for (const nm of ['최근 가중감쇠', '최고 공명', '직전 정밀짝']) assert.ok(view.includes(nm), nm);
  assert.ok(view.includes('적중 분포'));
  assert.ok(view.includes('bt-dist-bar'));
  assert.ok(view.includes('가상 구매 시뮬레이션'));
  assert.ok(view.includes('손익'));
  assert.ok(view.includes('이 룰로 1:1 공명 쓰기') || view.includes('로 1:1 공명 쓰기'));
  assert.ok(view.includes('data-bt-use="decay9"'));
  assert.ok(view.includes('로또는 독립 추첨이라 통계적으로는 무작위'));
  assert.ok(view.includes('0.804개'), 'decay9 평균 0.8042개 표시');
  assert.ok(view.includes('0.812개'), 'max3 평균 0.8123개 표시');
  assert.ok(view.includes('0.807개'), 'top1 평균 0.8066개 표시');
  assert.ok(view.includes('1,236회'));
  assert.ok(nodes['#backtestMeta'].textContent.includes('1256회'));

  /* 구간 전환 — 캐시에서 즉시 최근 50회 */
  app.state.pairBacktestWindow = '50';
  app.renderPairBacktest();
  view = nodes['#backtestResult'].innerHTML;
  assert.ok(view.includes('1207~1256회'), '최근 50회 구간');
  assert.ok(view.includes('0.640개'), 'decay9 50회 평균 0.640개');
  assert.ok(view.includes('1.040개'), 'top1 50회 평균 1.040개');

  /* 「이 룰로 1:1 공명 쓰기」 → 1:1 공명 탭으로 이동 + 룰 적용 */
  app.useBacktestRule('top1');
  assert.equal(app.state.mode, 'pair');
  assert.equal(app.state.pairRule, 'top1');
});

/* ───────────── 6. 배포 ───────────── */

test('v22 배포: sw.js 캐시 v40 · v38 이력 · 단일 HTML 동기화 · ?v=22 딥링크', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v41';/);
  assert.match(sw, /v39: '🍀 AI 로또 발급기' v23/);
  assert.match(sw, /v38: '🍀 AI 로또 발급기' v22/);
  assert.match(sw, /v37: '🍀 AI 로또 발급기' v21/, '이전 이력도 남는다');
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('if (v === "22") S.mode = "pair"'), '?v=22 딥링크');
  assert.ok(html.includes('id="pairRules"'));
  assert.ok(html.includes('id="backtestCard"'));
  assert.ok(html.includes('id="pairCommitteeCard"'));
  assert.ok(html.includes('data-pair-rule="decay9"'));
  assert.ok(html.includes('공명 백테스트'));
  assert.ok(!html.includes('3/6/9Hz'), '메타 설명에 3/6/9Hz 없음');
});
