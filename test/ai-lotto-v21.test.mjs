// test/ai-lotto-v21.test.mjs
// 🎱 AI 로또 v21 — 「〰️ 주파수 탭 제거 · ⚛️ 1:1 공명 최근 9회차 일괄 스캔 · 🏛️ AI 위원회 1:1 공명 조합 심의」
//   ① 모드 탭에서 〰️ 주파수 탭을 빼고 5개 엔진 + ⭐ 내 관심표(6탭)로 정리
//   ② ⚛️ 1:1 공명 — 최근 9회차 각각 6발신 → 6공명 짝, 9회차 누적 빈도·공명도 순위, 추천 조합
//   ③ 3D 무대는 최신 회차 스캔을 그대로 (최신 회차 6쌍 = runPair 와 같은 값)
//   ④ 🏛️ AI 위원회 — 최근 9회차 1:1 공명 조합 9세트를 핵심 자료(extra)로 받아 위원이 조합·선별
//   ⑤ 🎯 1:1 공명 배지가 둥근 모서리에 잘리지 않게 위치 보정 · sw v37 · 단일 HTML 동기화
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

/* ───────────── 1. 〰️ 주파수 탭 제거 ───────────── */

test('v21 탭: 〰️ 주파수 탭이 사라지고 (v24) 5개 엔진 + ⭐ 내 관심표(6탭)가 남는다', () => {
  assert.deepEqual(Array.from(C.MODES.map((m) => m.id)), ['multi', 'anomaly', 'pair', 'backtest', 'committee']);
  assert.deepEqual(Array.from(C.TABS.map((t) => t.id)), ['multi', 'anomaly', 'pair', 'backtest', 'committee', 'total']);
  assert.equal(C.MODES.find((m) => m.id === 'freq'), undefined, '주파수 탭 없음');
  assert.equal(C.MODES.find((m) => m.id === 'toad'), undefined, 'v22 두꺼비 탭 없음');
  assert.equal(C.MODES.find((m) => m.id === 'committee').name, 'AI 위원회', 'v24 🏛️ AI 위원회 단독 탭');
  assert.ok(C.MODES.find((m) => m.id === 'pair').tag.includes('9회차'), '1:1 공명 소개에 최근 9회차');
  /* 1:1 공명이 함께 쓰는 행성 공명 함수는 그대로 남아 있다 */
  assert.equal(typeof C.planetField, 'function');
  assert.equal(typeof C.pairPlanetField, 'function');
  assert.equal(C.PLANET_FREQUENCIES.length, 10);
  /* 탭 그리드(v24): 2열 × 3행 — 5모드 + ⭐ 내 관심표가 6칸을 채운다 */
  assert.ok(css.includes('grid-template-columns: repeat(2, minmax(0, 1fr))'));
  assert.ok(!css.includes('.mode-btn:nth-child(3n+1):nth-last-child(3)'));
  assert.match(css, /\.mode-btn\.total\s*\{[^}]*grid-column:\s*span 1/);
});

test('v21 화면: 탭 바에 주파수 버튼이 없고 ⚛️ 1:1 공명은 그대로다', () => {
  const { app, nodes } = openApp(makeStorage(), '?v=21');
  assert.equal(app.state.mode, 'pair', '?v=21 은 1:1 공명 탭');
  const nav = nodes['#modeTabs'];
  assert.equal(nav.children.length, 6, '탭 6개 (v24)');
  const ids = nav.children.map((b) => b.getAttribute('data-mode'));
  assert.deepEqual(ids, ['multi', 'anomaly', 'pair', 'backtest', 'committee', 'total']);
  assert.ok(!ids.includes('freq'));
  assert.ok(nav.children.some((b) => b.innerHTML.includes('⚛️') && b.innerHTML.includes('1:1 공명')));
});

/* ───────────── 2. ⚛️ 1:1 공명 최근 9회차 일괄 스캔 ───────────── */

test('v21 코어: 최근 9회차를 최신 순으로 고르고 회차마다 발신 6 → 공명 짝 6을 락온한다', () => {
  assert.equal(C.PAIR_ROUNDS, 9);
  const list = C.pairRecentDraws(STATS.draws, 9);
  assert.equal(list.length, 9);
  assert.equal(list[0].no, LAST[0], '최신 회차가 맨 앞');
  assert.equal(list[8].no, LAST[0] - 8);

  const r = C.runPairRounds({ stats: STATS, seed: 'v21-nine' });
  assert.equal(r.ok, true);
  assert.equal(r.mode, 'pair');
  assert.equal(r.rounds.length, 9);
  assert.equal(r.aggregate.rounds, 9);
  assert.equal(r.aggregate.latest, LAST[0]);
  assert.equal(r.aggregate.earliest, LAST[0] - 8);
  assert.equal(r.rounds[0].round, LAST[0]);
  assert.equal(r.round, LAST[0], '대표 회차는 최신 회차');
  assert.deepEqual(plain(r.sources), plain(C.cleanResultNumbers(LAST[2])));
  assert.equal(r.pairs.length, 6, '최신 회차 6쌍은 3D 무대·매칭 카드용으로 그대로');
  r.rounds.forEach((rd, i) => {
    assert.equal(rd.round, LAST[0] - i);
    assert.equal(rd.sources.length, 6);
    assert.equal(rd.pairs.length, 6, rd.round + '회 6쌍');
    assert.equal(rd.numbers.length, 6, rd.round + '회 공명 조합 6개');
    assert.equal(new Set(rd.pairs.map((p) => p.to)).size, 6, '한 회차 안 짝 중복 없음');
    rd.pairs.forEach((p) => {
      assert.notEqual(p.to, p.from, '자기 자신은 짝이 될 수 없다');
      assert.ok(p.to >= 1 && p.to <= 45);
      assert.ok(p.pct > 0 && p.pct <= 99.9, '공명도 ' + p.pct);
    });
  });
  assert.equal(r.aggregate.totalPairs, 54, '9회차 × 6쌍');
  assert.ok(r.aggregate.avgPct > 0);
  assert.ok(r.note.includes('9회차') || r.note.includes('최근 9회차'), r.note);
});

test('v21 코어: 최신 회차 6쌍은 같은 씨앗의 runPair 결과와 같다 (3D 무대 연출이 그대로)', () => {
  const a = C.runPair({ stats: STATS, seed: 'v21-same' });
  const b = C.runPairRounds({ stats: STATS, seed: 'v21-same' });
  assert.deepEqual(plain(b.rounds[0].pairs.map((p) => [p.from, p.to, p.pct])), plain(a.pairs.map((p) => [p.from, p.to, p.pct])));
  assert.deepEqual(plain(b.sources), plain(a.sources));
  /* 9회차 빠른 적분기(pairWaveCache)는 직접 적분(pairIntegrate)과 같은 값 */
  const ph = C.pairPhases('v21-wave');
  const wave = C.pairWaveCache(ph, C.PAIR_STEPS, C.PAIR_SPAN);
  for (const [w, n] of [[6, 21], [4, 14], [45, 1], [33, 7]]) {
    const d = C.pairIntegrate(w, n, ph, C.PAIR_STEPS, C.PAIR_SPAN);
    const f = wave.integrate(w, n);
    assert.equal(f.energy, d.energy, w + '→' + n + ' 에너지가 같다');
    assert.equal(f.mean, d.mean);
    assert.equal(f.peak, d.peak);
  }
});

test('v21 코어: 9회차 누적 공명 빈도·공명도 순위와 (v22) 선택한 룰 추천 조합 6개를 집계한다', () => {
  const r = C.runPairRounds({ stats: STATS, seed: 'v21-rank' });
  /* 9회차 그리디 짝 누적 빈도·공명도 순위 (v21 집계 → v22 aggregate.freqRanking) */
  const rk = r.aggregate.freqRanking;
  assert.ok(rk.length >= 6);
  for (let i = 1; i < rk.length; i++) {
    const a = rk[i - 1], b = rk[i];
    assert.ok(a.count > b.count || (a.count === b.count && a.sumPct >= b.sumPct), '정렬');
  }
  const tally = {};
  r.rounds.forEach((rd) => rd.pairs.forEach((p) => {
    tally[p.to] = tally[p.to] || { count: 0, sumPct: 0 };
    tally[p.to].count++; tally[p.to].sumPct += p.pct;
  }));
  rk.forEach((d) => {
    assert.equal(d.count, tally[d.n].count, d.n + '번 빈도');
    assert.ok(Math.abs(d.sumPct - tally[d.n].sumPct) < 0.06, d.n + '번 누적 공명도');
    assert.equal(d.rounds.length, d.count);
  });
  /* v22 — 추천 조합 = 선택한 룰(기본 decay9) 순위 상위 6개(오름차순) */
  assert.equal(r.rule, 'decay9', '기본 룰은 최근 가중감쇠');
  const rkRule = r.aggregate.ranking;
  for (let i = 1; i < rkRule.length; i++) {
    assert.ok(rkRule[i - 1].score >= rkRule[i].score, '룰 공명 순위 정렬');
  }
  const top6 = Array.from(rkRule.slice(0, 6).map((d) => d.n)).sort((a, b) => a - b);
  assert.deepEqual(plain(r.numbers), top6);
  assert.deepEqual(plain(r.recommended), top6);
  assert.deepEqual(plain(r.aggregate.recommended), top6);
});

test('v21 코어: 고정수는 반드시 넣고 제외수는 빼며, 씨앗이 같으면 같은 결과다', () => {
  const fixed = [7, 9];
  const excluded = [10, 11, 12, 13, 14, 15];
  const r = C.runPairRounds({ stats: STATS, seed: 'v21-sel', fixed, excluded });
  assert.equal(r.ok, true);
  fixed.forEach((n) => assert.ok(r.numbers.includes(n), '고정수 ' + n));
  excluded.forEach((n) => assert.ok(!r.numbers.includes(n), '제외수 ' + n));
  assert.equal(new Set(r.numbers).size, 6);
  r.rounds.forEach((rd) => rd.pairs.forEach((p) => {
    assert.ok(!excluded.includes(p.to), '제외수는 짝이 되지 않는다');
    assert.ok(!fixed.includes(p.to), '고정수는 짝이 되지 않는다');
  }));
  const a = C.runPairRounds({ stats: STATS, seed: 'v21-same-seed' });
  const b = C.runPairRounds({ stats: STATS, seed: 'v21-same-seed' });
  assert.deepEqual(plain(a.numbers), plain(b.numbers));
  assert.deepEqual(plain(a.rounds.map((x) => x.pairs.map((p) => p.to))), plain(b.rounds.map((x) => x.pairs.map((p) => p.to))));
});

test('v21 저장: 9회차 회차별 결과와 누적 순위가 스냅숏에 남아 탭을 오가도 되살아난다', () => {
  const r = C.runPairRounds({ stats: STATS, seed: 'v21-snap' });
  const snap = C.modeResultSnapshot('pair', { ok: true, mode: 'pair', games: [r], fixed: [], excluded: [] });
  const g = snap.games[0];
  assert.equal(g.rounds.length, 9);
  assert.equal(g.rounds[0].round, LAST[0]);
  assert.equal(g.rounds[0].pairs.length, 6);
  assert.equal(g.rounds[0].numbers.length, 6);
  assert.equal(g.aggregate.ranking.length, Math.min(24, r.aggregate.ranking.length));
  assert.deepEqual(plain(g.aggregate.recommended), plain(r.numbers));
});

/* ───────────── 3. 🏛️ AI 위원회 — 1:1 공명 조합 심의 ───────────── */

function pairNineData(seed = 'v21-comm') {
  return C.pairNineSummary(C.runPairRounds({ stats: STATS, seed }));
}

test('v21 위원회: 최근 9회차 1:1 공명 조합(9세트·최다 공명·평균)이 위원 프롬프트의 핵심 자료로 들어간다', async () => {
  const data = pairNineData();
  const comm = C.loadCommittee();
  comm.slots[0] = { no: 1, provider: 'gemini', model: '', key: 'AIzaFAKE', perspective: 'stat' };
  comm.slots[1] = { no: 2, provider: 'groq', model: '', key: 'gsk_FAKE', perspective: 'contrarian' };
  comm.slots[2].key = ''; comm.slots[3].key = ''; comm.slots[4].key = '';
  const prompts = [];
  const r = await C.runCommittee({
    stats: STATS, committee: comm, demo: false, seed: 'v21-comm', pairNine: data,
    callAI: (member, prompt) => { prompts.push(prompt); return Promise.resolve({ text: JSON.stringify({ numbers: [5, 8, 19, 20, 27, 33], reason: '1:1 공명 조합' }) }); }
  });
  assert.equal(r.ok, true);
  assert.equal(r.forPair, true, '1:1 공명 조합 안고 소집');
  assert.equal(r.pairInfo.count, 9);
  assert.deepEqual(plain(r.pairInfo.topNumbers), plain(data.topNumbers));
  assert.equal(prompts.length, 2);
  for (const p of prompts) {
    assert.ok(p.includes('최근 9회차 1:1 공명 조합'), '핵심 자료 제목');
    data.rounds.forEach((rd) => {
      assert.ok(p.includes(rd.round + '회 당첨'), rd.round + '회 줄');
      assert.ok(p.includes(rd.numbers.map(C.pad2).join('·')), rd.round + '회 공명 조합');
    });
    assert.ok(p.includes('9회차 누적 최다 공명 번호'));
    assert.ok(p.includes('평균 공명도 ' + data.avgPct + '%'));
    assert.ok(p.includes('엔진 추천 조합: ' + data.recommended.map(C.pad2).join('·')));
    assert.ok(p.includes('원시 당첨번호가 아니라 이 1:1 공명 조합들'), '조합 심의 지시');
  }
  assert.equal(r.members[0].numbers.length, 6);
});

test('v21 위원회: 내장 폴백 위원도 9회차 1:1 공명 조합 위에서 고르고 이유를 1:1 공명으로 말한다', async () => {
  const data = pairNineData('v21-demo');
  const comm = C.defaultCommittee();
  comm.demoCount = 5;
  const r = await C.runCommittee({ stats: STATS, committee: comm, demo: true, demoCount: 5, seed: 'v21-demo', pairNine: data });
  assert.equal(r.ok, true);
  assert.equal(r.forPair, true);
  assert.equal(r.members.length, 5);
  const topSet = new Set(data.ranking.map((d) => d.n));
  r.members.forEach((m) => {
    assert.equal(m.numbers.length, 6);
    const fromReso = m.numbers.filter((n) => topSet.has(n)).length;
    assert.ok(fromReso >= 4, m.name + ' — 공명 순위 번호에서 대부분 선택 (' + fromReso + '/6)');
    assert.ok(/1:1 공명/.test(m.reason), m.reason);
  });
  /* pairNine 없이 소집하면 예전 그대로 (forPair false) */
  const plainRun = await C.runCommittee({ stats: STATS, committee: comm, demo: true, demoCount: 5, seed: 'v21-demo2' });
  assert.equal(plainRun.forPair, false);
});

test('v21 위원회: 1:1 공명 조합 1세트(1회차)의 6개 공명 짝을 요약·프롬프트 줄로 만들 수 있다', () => {
  const data = pairNineData('v21-lines');
  const lines = C.pairNineCommitteeLines(data);
  assert.ok(lines.length >= 11);
  assert.ok(lines[0].includes('최근 9회차 1:1 공명 조합'));
  assert.ok(lines.join('\n').includes('→ 공명 조합'));
  assert.ok(lines.join('\n').includes('평균 공명도'));
});

test('v21 조율: 9회차 결과면 AI 조율 프롬프트도 9세트 1:1 공명 조합에서 6개를 고르게 한다', () => {
  const r = C.runPairRounds({ stats: STATS, seed: 'v21-tune' });
  const brief = C.buildTuneBrief('pair', r, { stats: STATS, fixed: [], excluded: [] });
  assert.equal(brief.pairNine, true);
  assert.equal(brief.pairRounds.length, 9);
  assert.ok(brief.candidates.length >= 6);
  const prompt = C.tunePrompt(brief);
  assert.ok(prompt.includes('최근 9회차'), '9회차 안내');
  assert.ok(prompt.includes(r.rounds[0].round + '회 당첨'), '회차별 공명 줄');
  assert.ok(prompt.includes('"numbers"'), '번호 6개 JSON 요청');
  assert.ok(!prompt.includes('{"pairs"'), '예전 짝 JSON 이 아니다');
  const parsed = C.parseTuneText(JSON.stringify({ numbers: [7, 16, 23, 28, 34, 41], report: '9회차 공명 조합에서 골랐다' }), brief);
  assert.equal(parsed.ok, true);
  const applied = C.applyTune(brief, parsed);
  assert.deepEqual(Array.from(applied.numbers), [7, 16, 23, 28, 34, 41]);
  assert.equal(applied.pairs.length, 0, '최신 회차 6쌍은 그대로 둔다');
  const bi = C.builtinTune(brief);
  assert.equal(bi.ok, true);
  assert.deepEqual(Array.from(bi.numbers), Array.from(r.recommended), '내장 폴백은 추천 조합');
  /* 예전 직전 1회차 runPair 결과는 기존 짝 형식 그대로 */
  const b1 = C.buildTuneBrief('pair', C.runPair({ stats: STATS, seed: 'v21-old' }), { stats: STATS });
  assert.ok(!b1.pairNine);
  assert.ok(C.tunePrompt(b1).includes('"pairs"'));
});

/* ───────────── 4. 화면 — 집계 카드 · 배지 · 위원회로 ───────────── */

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
function openApp(storage, search = '?v=21', extra = {}) {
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

test('v21 화면: 1:1 공명 결과에 최근 9회차 집계 카드·회차별 6쌍·추천 조합이 나오고 심의 버튼이 보인다', () => {
  assert.ok(body.includes('id="btnPairCommittee"'), '심의 버튼');
  assert.ok(body.includes('🏛️ AI 위원회로 룰 심의'));
  assert.ok(body.includes('id="committeePair"'), '위원회 심의 안내');
  assert.ok(css.includes('.pair-nine') && css.includes('.pn-round') && css.includes('.committee-pair'));
  assert.ok(appSrc.includes('회차 1:1 공명 집계'));

  const env = openApp(makeStorage());
  const { app, text, nodes } = env;
  const r = C.runPairRounds({ stats: STATS, seed: 'v21-screen' });
  app.rememberModeResult({ ok: true, mode: 'pair', games: [r], fixed: [], excluded: [] });
  app.switchMode('pair');
  const view = text('#resultBody');
  assert.ok(view.includes('최근 9회차 1:1 공명 집계'));
  assert.ok(view.includes('누적 공명'));
  assert.ok(view.includes('🏆 추천 조합'));
  assert.equal((view.match(/class="pn-round(?: latest)?"/g) || []).length, 9, '9회차 카드');
  r.rounds.forEach((rd) => {
    assert.ok(view.includes(rd.round + '회'), rd.round + '회');
    rd.pairs.forEach((p) => assert.ok(view.includes(p.pct.toFixed(1) + '%'), '공명도 ' + p.pct));
  });
  assert.equal(nodes['#btnPairCommittee'].hidden, false, '심의 버튼 표시');
  assert.ok(nodes['#resultMeta'].textContent.includes('최근 9회차'), nodes['#resultMeta'].textContent);
});

test('v21 화면: 🏛️ AI 위원회로 1:1 공명 조합 심의 — 9회차 공명 조합을 안고 위원회가 소집된다', async () => {
  const env = openApp(makeStorage());
  const { app, nodes } = env;
  const r = C.runPairRounds({ stats: STATS, seed: 'v21-to-comm' });
  app.rememberModeResult({ ok: true, mode: 'pair', games: [r], fixed: [], excluded: [] });
  app.switchMode('pair');
  app.pairToCommittee();
  assert.equal(app.state.mode, 'council', '구 내부 위원회(원탁) 화면으로');
  assert.ok(app.state.committeePair && app.state.committeePair.count === 9, '9회차 공명 조합이 실린다');
  assert.equal(nodes['#committeePair'].hidden, false, '심의 안내');
  assert.ok(nodes['#committeePair'].innerHTML.includes('1:1 공명 조합'));
  for (let i = 0; i < 200 && !(app.state.committeeResult && app.state.committeeResult.forPair); i++) {
    await new Promise((res) => setImmediate(res));
  }
  const res = app.state.committeeResult;
  assert.ok(res && res.forPair === true, '결과에 forPair');
  assert.equal(res.pairInfo.count, 9);
  assert.equal(res.members[0].numbers.length, 6);
  assert.ok(res.members[0].prompt.includes('최근 9회차 1:1 공명 조합'), '프롬프트에 공명 조합');
  assert.equal(nodes['#committeePair'].hidden, false, '결과 뒤에도 안내 유지');
  /* 다른 탭으로 나가면 심의 자료가 내려간다 */
  app.state.busy = false;
  app.switchMode('multi');
  assert.equal(app.state.committeePair, null);
  assert.equal(nodes['#committeePair'].hidden, true);
});

test('v21 화면: AI 위원회 탭에서 바로 소집해도 최근 9회차 1:1 공명 조합이 기본 재료로 들어간다', async () => {
  const env = openApp(makeStorage(), '?v=3');
  const { app, nodes } = env;
  assert.equal(app.state.mode, 'council');
  app.issueCommittee();
  for (let i = 0; i < 300 && !(app.state.committeeResult && app.state.committeeResult.forPair); i++) {
    await new Promise((res) => setImmediate(res));
  }
  const res = app.state.committeeResult;
  assert.ok(res && res.forPair === true, '자동 계산된 9회차 1:1 공명 조합');
  assert.equal(res.pairInfo.count, 9);
  assert.ok(res.members[0].prompt.includes('최근 9회차 1:1 공명 조합'));
  assert.equal(nodes['#committeePair'].hidden, false);
});

/* ───────────── 5. 🎯 배지 잘림 수정 · 배포 ───────────── */

test('v21 배지: 🎯 1:1 공명 배지가 무대 모서리·윗테두리에 잘리지 않게 안쪽으로 들어왔다', () => {
  const rule = css.slice(css.indexOf('.pair-badge {'), css.indexOf('}', css.indexOf('.pair-badge {')));
  assert.ok(/left:\s*12px/.test(rule) && /top:\s*12px/.test(rule), rule);
  assert.ok(!/left:\s*7px;\s*top:\s*7px/.test(rule), '예전 7px 위치가 아니다');
  assert.match(css, /\.pair-wrap \.view-badge \{\s*top:\s*12px;\s*right:\s*12px;\s*\}/);
  assert.ok(body.includes('id="pairBadge"'));
});

test('v21 배포: sw.js 캐시 v37 · 단일 HTML 동기화 · 메타 설명 정리', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v41';/);
  assert.match(sw, /v37: '🍀 AI 로또 발급기' v21/);
  assert.match(sw, /v36: '🍀 AI 로또 발급기' v20/, '이전 이력도 남는다');
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('if (v === "21") S.mode = "pair"'), '?v=21 딥링크');
  assert.ok(html.includes('id="btnPairCommittee"'));
  assert.ok(!html.includes('3/6/9Hz'), '메타 설명에 3/6/9Hz 없음');
  assert.ok(!html.includes('다중통계·🌍🌌'), '메타 설명에서 주파수 메뉴 제거');
});
