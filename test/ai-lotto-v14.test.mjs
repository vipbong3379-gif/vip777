// test/ai-lotto-v14.test.mjs
// ⚛️ AI 로또 v14 — 「1:1 공명」 메뉴
//   ① 직전 회차 당첨번호 6개(w)가 저마다 가장 강하게 공명하는 숫자 '단 1개'씩을
//      후보 전부(자기 자신만 뺀 44개) × 360스텝 정밀 적분으로 찾아 6쌍을 만든다 — 진짜 최고점인지 검증
//      (v15.1: 직전 당첨번호도 다른 발신번호의 짝이 될 수 있다 — 이월수 허용)
//   ② 고정수/제외수 준수 · 중복 없음 · 같은 씨앗은 같은 결과 · 회차가 바뀌면 짝도 바뀐다
//   ③ 탭 7개(추첨 엔진 6 + ⭐ 내 관심표) · 누적 기록 · ⭐ 관심표 연동
//   ④ 차분한 1개씩 순차 스캔·락온 타임라인(한 짝당 scan 1.25초 → lock 0.65초)
//   ⑤ 화면 — 배지·HUD·1:1 매칭 카드(공명도 %) · 3D/2D 무대(드로우콜 96 이하)
//   · sw.js 캐시 v29 · ?v=14 · downloads/ai-lotto.html 동기화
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
const SOURCES = LAST[2].slice().sort((a, b) => a - b);

/* ───────────── 1. 정밀 스캔 사양 ───────────── */

test('v14 정밀: 한 짝을 360스텝(최소 240) × 후보 전부로 끝까지 훑는다', () => {
  assert.ok(C.PAIR_STEPS >= 240, '스텝 ' + C.PAIR_STEPS);
  assert.equal(C.PAIR_STEPS, 360);
  assert.equal(C.PAIR_MIN_STEPS, 240);
  assert.ok(C.PAIR_SPAN >= 4, '시간 구간 ' + C.PAIR_SPAN + '초');
  assert.equal(C.PAIR_SOURCES, 6);

  const r = C.runPair({ stats: STATS, seed: 'precision' });
  assert.equal(r.ok, true);
  assert.equal(r.steps, 360, '결과에 스텝 수가 남는다');
  assert.equal(r.scan.steps, 360);
  assert.equal(r.scan.candidates, C.PAIR_CANDIDATE_MAX, '자기 자신만 뺀 44 후보 전부');
  assert.equal(C.PAIR_CANDIDATE_MAX, 44);
  /* 앞선 짝이 데려간 번호는 다음 스캔의 후보에서 빠진다 — 그래도 남은 후보는 하나도 빼먹지 않는다 */
  let expect = 0;
  for (let i = 0; i < r.scan.locks; i++) expect += r.scan.candidates - i;
  assert.equal(r.scan.scanned, expect, '직접 짝을 찾을 때까지 후보를 전부 스캔');
  assert.ok(r.scan.points >= 240 * 44 * 5, '총 표본 ' + r.scan.points);
  assert.ok(r.note.includes('360스텝'), r.note);
  assert.ok(r.note.includes('정밀 스캔'), r.note);
});

test('v14 정밀: 각 당첨번호의 짝은 45개 후보 중 진짜 최고 공명점이다 (전수 재계산 대조)', () => {
  const r = C.runPair({ stats: STATS, seed: 'argmax-check' });
  assert.equal(r.pairs.length, 6);
  assert.deepEqual(plain(r.sources), SOURCES, '직전 회차 6개가 발신원');
  const taken = new Set();
  r.pairs.forEach((p, i) => {
    /* 그 발신번호의 후보 전체를 같은 위상으로 다시 계산해 1등이 맞는지 확인 */
    let best = -1, bestN = 0;
    for (let n = 1; n <= 45; n++) {
      if (n === p.from) continue;
      if (taken.has(n)) continue;                   /* 앞선 짝이 데려간 번호 */
      const s = C.pairResonance(p.from, n, r.phases, C.PAIR_STEPS, C.PAIR_SPAN, { stats: STATS, planet: r.planets.index }).score;
      if (s > best) { best = s; bestN = n; }
    }
    assert.equal(p.to, bestN, (i + 1) + '번째 짝 ' + p.from + ' → ' + p.to);
    assert.ok(Math.abs(p.score - best) < 1e-9, '점수가 최고점과 같다');
    taken.add(p.to);
  });
  assert.equal(new Set(r.pairs.map((p) => p.to)).size, 6, '짝 6개 중복 없음');
  assert.equal(r.numbers.length, 6);
  r.pairs.forEach((p) => {
    assert.ok(p.pct > 0 && p.pct <= 99.9, p.from + '→' + p.to + ' 공명도 ' + p.pct);
    assert.ok(p.runnerUp >= 1 && p.runnerUp <= 45, '2위 번호도 남는다');
    assert.ok(p.runnerPct <= p.pct, '2위가 1위보다 크지 않다');
    assert.ok(p.hz > 0, '짝의 고유 진동수');
  });
});

test('v14 정밀: 후보의 공명도는 화면·테스트가 같이 쓰는 한 함수로 계산된다 (배음·화음·적분)', () => {
  const ph = C.pairPhases('one');
  const a = C.pairResonance(6, 21, ph);
  const b = C.pairResonance(6, 21, ph);
  assert.equal(a.score, b.score);
  assert.ok(a.harmonic >= 0 && a.harmonic <= 1);
  assert.ok(a.chord >= 0 && a.chord <= 1);
  assert.ok(a.mean > 0 && a.peak >= a.mean, '평균과 순간 최고점');
  assert.equal(a.hz, C.numberCode(21).hz);
  assert.equal(a.srcHz, C.numberCode(6).hz);
  /* 배음이 배수 관계면 더 강하게 친다 */
  const kin = C.pairHarmonicAffinity({ harmonic: 2 }, { harmonic: 4 });
  const far = C.pairHarmonicAffinity({ harmonic: 2 }, { harmonic: 5 });
  assert.ok(kin > far, '배수 배음이 더 친하다');
  /* 옥타브 비는 화음 친화도가 높다 */
  assert.ok(C.pairChordAffinity(2) > C.pairChordAffinity(1.37));
});

/* ───────────── 2. 발급 규칙 ───────────── */

test('v14 발급: 같은 씨앗은 같은 6쌍, 씨앗이 다르면 살아 있는 짝이 나온다', () => {
  const a = C.runPair({ stats: STATS, seed: 'same' });
  const b = C.runPair({ stats: STATS, seed: 'same' });
  assert.deepEqual(plain(a.numbers), plain(b.numbers));
  assert.deepEqual(plain(a.pairs), plain(b.pairs));
  const sets = new Set();
  for (let i = 0; i < 8; i++) sets.add(C.runPair({ stats: STATS, seed: 'alive-' + i }).numbers.join(','));
  assert.ok(sets.size >= 4, '8번 발급에 서로 다른 조합 ' + sets.size + '가지');
});

test('v14 발급: 최신 회차가 바뀌면 발신원과 6쌍이 실제로 달라진다', () => {
  const draws2 = JSON.parse(JSON.stringify(STATS.draws));
  draws2[draws2.length - 1].nums = [1, 3, 9, 22, 35, 44];
  const stats2 = Object.assign({}, STATS, { draws: draws2 });
  const a = C.runPair({ stats: STATS, seed: 'round' });
  const b = C.runPair({ stats: stats2, seed: 'round' });
  assert.deepEqual(plain(b.sources), [1, 3, 9, 22, 35, 44]);
  assert.notDeepEqual(plain(a.pairs), plain(b.pairs), '짝이 달라진다');
  assert.equal(b.round, LAST[0]);
  /* 새 회차가 추가되면 기준 회차가 넘어간다 */
  const nxt = { no: LAST[0] + 1, date: '2026-12-12', nums: [2, 7, 11, 19, 28, 40], bonus: 3 };
  const c = C.runPair({ stats: Object.assign({}, STATS, { draws: STATS.draws.concat([nxt]) }), seed: 'round' });
  assert.equal(c.round, LAST[0] + 1);
  assert.deepEqual(plain(c.sources), [2, 7, 11, 19, 28, 40]);
});

test('v14 발급: 고정수는 반드시 들어가고 제외수·중복은 없다', () => {
  const fixed = [7, 9];
  const excluded = [10, 11, 12, 13, 14, 15];
  const r = C.runPair({ stats: STATS, seed: 'fixed', fixed, excluded });
  assert.equal(r.ok, true);
  assert.equal(r.numbers.length, 6);
  fixed.forEach((n) => assert.ok(r.numbers.indexOf(n) >= 0, '고정수 ' + n));
  excluded.forEach((n) => assert.ok(r.numbers.indexOf(n) < 0, '제외수 ' + n));
  assert.equal(new Set(r.numbers).size, 6);
  assert.equal(r.pairs.length, 4, '고정수 2개가 자리를 잡아 4쌍');
  r.pairs.forEach((p) => {
    assert.ok(fixed.indexOf(p.to) < 0, '고정수는 짝이 되지 않는다');
    assert.ok(excluded.indexOf(p.to) < 0, '제외수는 짝이 되지 않는다');
  });
  assert.ok(r.note.includes('고정수 2개'), r.note);
  /* 제외수가 많아도 6개를 채운다 */
  const many = [];
  for (let n = 1; n <= 39; n++) many.push(n);
  const r2 = C.runPair({ stats: STATS, seed: 'many', fixed: [40], excluded: many });
  assert.equal(r2.ok, true);
  assert.equal(r2.numbers.length, 6);
  assert.ok(r2.numbers.indexOf(40) >= 0);
});

/* ───────────── 3. 차분한 순차 스캔·락온 타임라인 ───────────── */

test('v14 연출: 6개를 하나씩 scan(1.25초) → lock(0.65초) 로 차분하게 넘긴다', () => {
  const T = C.PAIR_TIMING;
  assert.ok(T.scan >= 1.2, '한 짝 스캔 ' + T.scan + '초');
  assert.ok(T.lock >= 0.5, '락온 ' + T.lock + '초');
  const step = T.scan + T.lock;
  const total = T.intro + 6 * step;
  assert.ok(total >= 10, '전체 연출 ' + total + '초 — 서두르지 않는다');
  assert.equal(C.pairTimeline(-1, 6).phase, 'idle');
  assert.equal(C.pairTimeline(0.2, 6).phase, 'intro');
  /* 1번째 번호: 스캔 → 락온 → 2번째 스캔 */
  const s0 = C.pairTimeline(T.intro + 0.1, 6);
  assert.equal(s0.phase, 'scan');
  assert.equal(s0.index, 0);
  assert.ok(s0.progress > 0 && s0.progress < 0.15);
  const l0 = C.pairTimeline(T.intro + T.scan + 0.05, 6);
  assert.equal(l0.phase, 'lock');
  assert.equal(l0.index, 0);
  assert.ok(l0.lockP > 0 && l0.lockP < 0.2);
  const s1 = C.pairTimeline(T.intro + step + 0.05, 6);
  assert.equal(s1.phase, 'scan');
  assert.equal(s1.index, 1, '앞 번호의 락온이 끝나야 다음 번호로 넘어간다');
  /* 6개 모두 스캔 구간이 있다 */
  const phases = [];
  for (let i = 0; i < 6; i++) phases.push(C.pairTimeline(T.intro + i * step + T.scan * 0.5, 6));
  assert.deepEqual(phases.map((p) => p.index), [0, 1, 2, 3, 4, 5]);
  assert.ok(phases.every((p) => p.phase === 'scan'));
  assert.equal(C.pairTimeline(total + 1, 6).phase, 'done');
});

/* ───────────── 4. 메뉴·저장 연동 ───────────── */

test('v14 메뉴: ⚛️ 1:1 공명이 추첨 엔진이고 (v24: 5엔진 + ⭐ 내 관심표 — 다중통계·이변번호·1:1 공명·공명 백테스트·AI 위원회)', () => {
  assert.equal(C.MODES.length, 5);
  assert.equal(C.MODES[2].id, 'pair');
  assert.equal(C.MODES[2].emoji, '⚛️');
  assert.equal(C.MODES[2].name, '1:1 공명');
  assert.equal(C.TABS.length, 6);
  assert.equal(C.TABS[5].id, 'total', '⭐ 내 관심표는 여전히 마지막');
  assert.ok(C.MODE_LABEL.pair.includes('1:1 공명'));
  assert.equal(C.modeShort('pair'), '1:1');
  assert.ok(C.MODE_RESULT_MODES.indexOf('pair') >= 0, '마지막 결과 저장 대상');
  assert.ok(C.FAVORITE_MODES.indexOf('pair') >= 0, '⭐ 관심표 담기 대상');
  assert.ok(C.FAVORITE_MODE_LABEL.pair.includes('1:1 공명'));
  assert.equal(C.favoriteMenuLabel('pair').includes('1:1 공명'), true);
});

test('v14 연동: 마지막 결과·누적 기록·⭐ 관심표에 1:1 짝이 함께 남는다', () => {
  const r = C.runPair({ stats: STATS, seed: 'persist' });
  const game = r.games ? r.games[0] : r;
  let map = C.modeResultsPut({}, 'pair', { mode: 'pair', games: [game], fixed: [], excluded: [] });
  const back = C.modeResultsGet(map, 'pair');
  assert.ok(back, '저장·복원');
  assert.deepEqual(plain(back.games[0].numbers), plain(r.numbers));
  assert.equal(back.games[0].pairs.length, 6, '탭을 오가도 6쌍이 되살아난다');
  assert.equal(back.games[0].pairs[0].from, r.pairs[0].from);
  assert.equal(back.games[0].pairs[0].pct, r.pairs[0].pct);
  assert.equal(back.games[0].round, LAST[0]);
  assert.equal(back.games[0].steps, 360);

  let hist = C.modeHistoryPut({}, 'pair', { mode: 'pair', games: [{ numbers: r.numbers }], fixed: [], excluded: [] });
  const entries = C.modeHistoryList(hist, 'pair');
  assert.equal(entries.length, 1);
  assert.deepEqual(plain(entries[0].games[0].numbers), plain(r.numbers));
  const stats = C.modeDupStats(entries);
  assert.equal(stats.games, 1);
  assert.equal(stats.list.length, 6);

  const fav = C.favoriteEntry('pair', r.numbers, {});
  assert.ok(fav, '관심표 항목');
  assert.equal(fav.mode, 'pair');
  assert.ok(fav.label.includes('1:1 공명'));
});

/* ───────────── 5. 화면 (가짜 DOM) ───────────── */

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
function openApp(storage, search = '?v=14', extra = {}) {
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

test('v14 화면: 탭 바에 ⚛️ 1:1 공명이 생기고 v22 4+1 탭이 390px 그리드에 들어간다', () => {
  const { nodes } = openApp(makeStorage());
  const nav = nodes['#modeTabs'];
  assert.equal(nav.children.length, 6, '탭 6개 (v24 5엔진 + 내 관심표)');
  const pairTab = nav.children.filter((b) => b.getAttribute('data-mode') === 'pair')[0];
  assert.ok(pairTab, '⚛️ 탭');
  assert.ok(pairTab.innerHTML.includes('⚛️') && pairTab.innerHTML.includes('1:1 공명'));
  /* v24: 6탭(5모드 + ⭐ 내 관심표) 2열 × 3행 그리드 — 관심표도 제 칸을 쓴다 */
  assert.ok(css.includes('grid-template-columns: repeat(2, minmax(0, 1fr))'));
  assert.match(css, /\.mode-btn\.total\s*\{[^}]*grid-column:\s*span 1/);
  /* 390px 폭에서 탭 글자가 넘치지 않도록 컴팩트 유지 */
  assert.ok(css.includes('.mode-btn .m-name { font-size: 11.5px'));
});

test('v14 화면: 1:1 공명 탭에 무대·배지·스캔 HUD 가 준비되고 무대를 숨기지 않는다', () => {
  const { app, nodes } = openApp(makeStorage());
  app.switchMode('pair');
  assert.equal(nodes['#pairWrap'].hidden, false, '1:1 무대가 보인다');
  assert.equal(nodes['#stageCard'].hidden, false);
  assert.equal(nodes['#padCard'].hidden, false);
  assert.equal(nodes['#universeWrap'].hidden, true, '주파수 무대는 꺼진다');
  assert.equal(nodes['#toadWrap'].hidden, true);
  const badge = nodes['#pairBadge'].textContent;
  assert.ok(badge.includes(LAST[0] + '회'), badge);
  SOURCES.forEach((n) => assert.ok(badge.includes(String(n)), '배지에 직전 회차 번호 ' + n));
  const step = nodes['#pairStep'].textContent;
  assert.ok(step.includes('정밀 스캔') || step.includes('대기'), step);
  assert.ok(body.includes('id="pairCanvas"'));
  assert.ok(body.includes('id="pairStep"') && body.includes('id="pairBar"') && body.includes('id="pairPct"'));
  assert.ok(css.includes('.pair-hud') && css.includes('#pairCanvas'));
  assert.equal(nodes['#btnIssue'].textContent, '⚛️ 1:1 정밀 스캔');
});

test('v14 화면: 발급 결과에 「06 ➜ 21 · 91.2%」 1:1 매칭 카드가 붙는다', () => {
  const { app, text, nodes } = openApp(makeStorage());
  const r = C.runPair({ stats: STATS, seed: 'screen' });
  app.rememberModeResult({ mode: 'pair', games: [r], fixed: [], excluded: [] });
  app.switchMode('pair');
  const view = text('#resultBody');
  assert.ok(view.includes('1:1 공명 매칭'), view.slice(0, 200));
  assert.ok(view.includes('360'), '스텝 수');
  assert.ok(view.includes('44'), '후보 수');
  r.pairs.forEach((p) => {
    assert.ok(view.includes(String(p.from)) && view.includes(String(p.to)), p.from + '→' + p.to);
    assert.ok(view.includes(p.pct.toFixed(1) + '%'), '공명도 ' + p.pct);
  });
  assert.ok(view.includes('락온'));
  assert.ok(view.includes('고유'), '고유 주파수 안내');
  const meta = nodes['#resultMeta'].textContent;
  assert.ok(meta.includes('1:1 공명') && meta.includes('6쌍'), meta);
});

/* ───────────── 6. 3D·2D 무대 ───────────── */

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

test('v14 무대: 3D 1:1 공명 우주 무대가 락온 연결선·스캔 링을 그리고 예산 96 이하다', () => {
  const ctx = loadThree();
  const P = ctx.window.LottoPair;
  assert.ok(P, 'LottoPair');
  assert.ok(P.DRAW_BUDGET <= 96, '드로우콜 예산 ' + P.DRAW_BUDGET);
  assert.equal(P.MAX_SOURCES, 6);
  assert.ok(threeSrc.includes('var rayGeo = new THREE.CylinderGeometry(0.019, 0.019, 1, 8, 1, true)'), '빛나는 연결 광선');
  assert.ok(threeSrc.includes('placeRay(q, sp.base, pp.base, prog, time)'), '락온된 쌍만 빛난다');
  assert.ok(threeSrc.includes('function partnerSlot(i)'), '짝꿍 공 자리');
  assert.ok(threeSrc.includes('scanRing'), '스캔 링');
  assert.ok(threeSrc.includes('fire(opts, "lock"'), '락온 이벤트');
  assert.ok(threeSrc.includes('fire(opts, "scan"'), '스캔 이벤트');
  assert.ok(threeSrc.includes('K.nodeTexture(n, cssOf(n), gold)'), '공마다 숫자 텍스처');

  const stage = P.create(new FakeEl('canvas'), { onEvent: () => {} });
  assert.equal(stage.mode, '2d', 'Three.js 가 없으면 2D 폴백');
  const r = C.runPair({ stats: STATS, seed: 'stage' });
  const events = [];
  stage.play(r, () => events.push('done'));
  assert.equal(stage.state.pairs.length, 6);
  assert.equal(stage.state.sources.length, 6);
  assert.equal(stage.state.steps, 360);
  stage.idle();
  assert.equal(stage.state.pairs.length, 0);
  stage.dispose();
});

test('v14 무대: 2D 폴백도 6쌍의 공명도 % 와 차분한 스캔 박자를 그린다', () => {
  const src2d = threeSrc.slice(threeSrc.indexOf('⚛️ 4. 1:1 공명 정밀 스캔 우주 무대'), threeSrc.indexOf('if (typeof window !== "undefined") window.LottoPair'));
  assert.ok(src2d.includes('function build2D'), '2D 폴백');
  assert.ok(src2d.includes('pct.toFixed(1)'), '2D 에도 공명도 %');
  assert.ok(src2d.includes('drawEarth'), '중앙 지구');
  assert.ok(src2d.includes('angleOf(i, MAX_SOURCES)'), '6개 둘레 배치');
  assert.ok(src2d.includes('timeline(state.playing ? state.t : -1'), '같은 타임라인');
});

/* ───────────── 7. 배포 ───────────── */

test('v14 배포: sw.js 캐시가 v29 로 올라가고 v14 안내가 들어 있다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v41';/);
  assert.match(sw, /v29: '🍀 AI 로또 발급기' v14/);
  assert.match(sw, /v28: '🍀 AI 로또 발급기' v13/, '이전 이력도 남는다');
  assert.ok(sw.includes('1:1 공명'));
  assert.ok(sw.includes('360'));
});

test('v14 배포: ?v=14 로 열면 1:1 공명 탭에서 시작하고 downloads/ai-lotto.html 이 같다', () => {
  const env = openApp(makeStorage(), '?v=14');
  assert.ok(env.app && typeof env.app.switchMode === 'function');
  assert.equal(env.app.state.mode, 'pair', '?v=14 는 새 메뉴로 바로');
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('⚛️ 1:1 공명'));
  assert.ok(html.includes('정밀 스캔'));
  assert.ok(html.includes('pairCanvas'));
});
