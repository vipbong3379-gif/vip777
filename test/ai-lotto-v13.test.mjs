// test/ai-lotto-v13.test.mjs
// 🎯 AI 로또 v13 — 4중 공명(최근 3주 잔향 + 직전 회차 숫자 고유 주파수 코드) · 3·6·9 쏠림 완화
//   ① 최근 3회차 잔향(직전 50% · 2회차 전 30% · 3회차 전 20%) + 직전 회차 당첨 6개＋보너스의
//      숫자 고유 주파수 코드(진동수·배음·위상)를 네 번째 파동으로 얹은 4중 공명 장
//      — 새 회차가 들어오면 잔향 지형이 스스로 달라진다
//   ② 3·6·9 쏠림 완화 — 하모닉 편차 0.55~1.0, 4중 공명 합산 → 비(非) 3·6·9 번호도 출현
//   ③ 화면 — 배지「🎯 1251~1253회 잔향 · 1253회 코드 공명」· 결과의 코드 7개 줄
//   ④ 🐸 두꺼비 몸 전체를 타고 흐르는 직전 회차 고유 주파수(3D 띠·빛가루 / 2D 링)
//      + 두꺼비 추첨에도 그 기운을 은은하게 반영
//   · sw.js 캐시 v28 · ?v=13 · downloads/ai-lotto.html 동기화
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const HTML_PATH = path.join(REPO_ROOT, 'www', 'lotto', 'index.html');
const BODY_PATH = path.join(REPO_ROOT, 'lotto-src', 'body.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');
const body = fs.readFileSync(BODY_PATH, 'utf8');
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
const root9 = (n) => (n % 9 === 0 ? 9 : n % 9);
const is369 = (n) => [3, 6, 9].indexOf(root9(n)) >= 0;

/* ───────────── 1. 숫자 고유 주파수 코드 ───────────── */

test('v13 코드: 1~45 의 번호마다 고유한 진동수·배음·위상이 있다', () => {
  const hz = new Set();
  for (let n = 1; n <= 45; n++) {
    const c = C.numberCode(n);
    assert.equal(c.n, n);
    assert.ok(c.hz >= 3 && c.hz <= 27, n + '번 진동수 ' + c.hz);
    assert.ok(c.harmonic >= 1 && c.harmonic <= 7, n + '번 배음 ' + c.harmonic);
    assert.ok(c.phase >= 0 && c.phase < Math.PI * 2 + 1e-9, n + '번 위상');
    assert.ok(C.ECHO_PALETTE.indexOf(c.color) >= 0, '금빛·청록·에메랄드 팔레트');
    hz.add(c.hz);
  }
  assert.equal(hz.size, 45, '진동수 45개가 모두 다르다');
  /* 배음도 여러 갈래로 갈린다 (예전처럼 전부 1차에 몰리지 않는다) */
  const harms = new Set();
  for (let n = 1; n <= 45; n++) harms.add(C.numberCode(n).harmonic);
  assert.ok(harms.size >= 6, '배음 종류 ' + harms.size);
});

/* ───────────── 2. 최근 3회차 잔향 ───────────── */

test('v13 잔향: 최근 3회차를 직전 1회차부터 50·30·20% 로 읽는다', () => {
  assert.deepEqual(plain(C.ECHO_WEIGHTS), [0.5, 0.3, 0.2]);
  const recent = C.echoRecent();
  assert.equal(recent.length, 3);
  assert.equal(recent[0].no, LAST[0], '맨 앞이 직전 회차');
  assert.equal(recent[1].no, LAST[0] - 1);
  assert.equal(recent[2].no, LAST[0] - 2);

  const info = C.echoInfo();
  assert.equal(info.active, true);
  assert.deepEqual(plain(info.rounds), [LAST[0] - 2, LAST[0] - 1, LAST[0]]);
  assert.equal(info.span, (LAST[0] - 2) + '~' + LAST[0]);
  assert.equal(info.last, LAST[0]);
  assert.deepEqual(plain(info.numbers), LAST[2].concat([LAST[3]]).sort((a, b) => a - b), '당첨 6개＋보너스');
  assert.equal(info.numbers.length, 7);
  assert.deepEqual(plain(info.weights), [0.5, 0.3, 0.2]);
  assert.ok(info.badge.indexOf('🎯') === 0);
  assert.ok(info.badge.includes((LAST[0] - 2) + '~' + LAST[0] + '회 잔향'));
  assert.ok(info.badge.includes(LAST[0] + '회 코드 공명'));
  assert.ok(info.text.includes('50%') && info.text.includes('30%') && info.text.includes('20%'));
});

test('v13 잔향: 장은 0~1 로 정규화되고 당첨번호 자신은 보내는 쪽이라 스스로 울리지 않는다', () => {
  const field = C.echoField();
  let max = 0, min = 1;
  for (let n = 1; n <= 45; n++) {
    assert.ok(field[n] >= 0 && field[n] <= 1.0001, n + '번 ' + field[n]);
    max = Math.max(max, field[n]); min = Math.min(min, field[n]);
  }
  assert.ok(max > 0.99, '가장 센 번호가 1');
  assert.ok(min < 0.7, '약한 번호도 있다');
  const spread = new Set();
  for (let n = 1; n <= 45; n++) spread.add(field[n].toFixed(4));
  assert.ok(spread.size >= 40, '번호마다 잔향 세기가 다르다 (' + spread.size + '가지)');
});

test('v13 잔향: 최신 회차가 바뀌면 공명 에너지 분포와 뽑히는 6개가 실제로 달라진다', () => {
  const base = C.echoField();
  const draws2 = JSON.parse(JSON.stringify(STATS.draws));
  draws2[draws2.length - 1].nums = [1, 2, 4, 5, 8, 11];
  draws2[draws2.length - 1].bonus = 14;
  const field2 = C.echoField(draws2);
  let diff = 0;
  for (let n = 1; n <= 45; n++) if (Math.abs(base[n] - field2[n]) > 1e-9) diff++;
  assert.equal(diff, 45, '번호 45개 잔향이 모두 달라진다');

  const stats2 = Object.assign({}, STATS, { draws: draws2 });
  const a = C.runFrequency({ stats: STATS, hz: 6, seed: 'echo-same' });
  const b = C.runFrequency({ stats: stats2, hz: 6, seed: 'echo-same' });
  let eDiff = 0;
  for (let n = 1; n <= 45; n++) if (Math.abs(a.energy[n] - b.energy[n]) > 1e-9) eDiff++;
  assert.ok(eDiff >= 40, '에너지 분포가 달라진다 (' + eDiff + '개)');
  assert.notDeepEqual(plain(a.numbers), plain(b.numbers), '뽑히는 번호도 달라진다');
  assert.equal(b.echo.last, LAST[0], '최신 회차 번호는 그대로');

  /* 새 회차(1254회)가 추가되면 잔향 지형의 기준 회차가 넘어간다 */
  const nxt = { no: LAST[0] + 1, date: '2026-12-12', nums: [3, 9, 22, 28, 37, 44], bonus: 7 };
  const info3 = C.echoInfo(STATS.draws.concat([nxt]));
  assert.equal(info3.last, LAST[0] + 1);
  assert.ok(info3.badge.includes((LAST[0] + 1) + '회 코드 공명'));
  assert.ok(info3.badge.includes((LAST[0] - 1) + '~' + (LAST[0] + 1) + '회 잔향'));
});

/* ───────────── 3. 3·6·9 쏠림 완화 ───────────── */

test('v13 완화: 하모닉 편차가 0.55~1.0 으로 부드러워졌다 (3·6·9 색은 유지)', () => {
  let min = 1, max = 0;
  for (let n = 1; n <= 45; n++) {
    const v = C.harmonicFor(n, 639);
    min = Math.min(min, v); max = Math.max(max, v);
  }
  assert.ok(Math.abs(min - 0.55) < 1e-9, '하한 ' + min);
  assert.equal(max, 1);
  assert.ok(max / min < 2, '편차 ' + (max / min).toFixed(2) + '배 (예전 7.7배)');
  /* 주파수마다 3·6·9 색깔은 그대로 — 6Hz 는 6이 가장 세고, 639Hz 는 6 > 3 */
  assert.equal(C.harmonicFor(6, 6), 1);
  assert.equal(C.harmonicFor(9, 9), 1);
  assert.ok(C.harmonicFor(6, 639) > C.harmonicFor(3, 639));
  assert.ok(C.harmonicFor(9, 3) < 0.6, '3Hz 는 9를 강하게 치켜세우지 않는다');
});

test('v13 완화: 같은 주파수 20회에서 3·6·9 밖 번호도 고르게 나온다', () => {
  /* v19: 주파수 줄은 3·6·9Hz, 솔페지오는 528·639·963Hz 로 확인한다 */
  const report = {};
  for (const hz of [3, 6, 9, 528, 639, 963, 'cosmic']) {
    let pick369 = 0, total = 0;
    const uniq = new Set();
    const non369 = new Set();
    for (let i = 0; i < 20; i++) {
      const r = C.runFrequency({ stats: STATS, hz, seed: hz + '-v19-' + i });
      assert.equal(r.numbers.length, 6);
      r.numbers.forEach((n) => {
        total++;
        uniq.add(n);
        if (is369(n)) pick369++; else non369.add(n);
      });
    }
    report[hz] = { share: pick369 / total, uniq: uniq.size, non369: non369.size };
  }
  /* 3·6·9 계열 음도 예전처럼 92~100% 로 독식하지 않는다 */
  for (const hz of [6, 9, 639, 963]) {
    assert.ok(report[hz].share <= 0.78, hz + 'Hz 3·6·9 비중 ' + Math.round(report[hz].share * 100) + '%');
    assert.ok(report[hz].non369 >= 8, hz + 'Hz 에서 3·6·9 밖 번호 ' + report[hz].non369 + '종');
    assert.ok(report[hz].uniq >= 17, hz + 'Hz 서로 다른 번호 ' + report[hz].uniq + '종');
  }
  /* 그래도 개성은 남는다 — 963Hz·639Hz 는 균등(33%)보다 확실히 3·6·9 쪽으로 기운다 */
  assert.ok(report[963].share >= 0.45, '963Hz 3·6·9 비중 ' + Math.round(report[963].share * 100) + '%');
  assert.ok(report[639].share >= 0.45, '639Hz 3·6·9 비중 ' + Math.round(report[639].share * 100) + '%');
  assert.ok(report[9].share >= 0.45, '9Hz 3·6·9 비중 ' + Math.round(report[9].share * 100) + '%');
  /* 전체(7음×20회)로 보면 3·6·9 밖 번호가 절반 가까이 나온다 */
  const all = Object.values(report);
  const totalShare = all.reduce((a, r) => a + r.share, 0) / all.length;
  assert.ok(totalShare < 0.6, '전체 3·6·9 비중 ' + Math.round(totalShare * 100) + '%');
});

test('v13 4중 공명: 결과에 네 파동의 몫과 잔향 정보가 함께 담긴다', () => {
  const r = C.runFrequency({ stats: STATS, hz: 369, seed: 'four' });
  assert.equal(r.fourFold.interference, 0.6);
  assert.equal(r.fourFold.harmonic, 0.15);
  assert.equal(r.fourFold.echo, 0.25);
  assert.deepEqual(plain(r.fourFold.echoRounds), [0.5, 0.3, 0.2]);
  assert.equal(r.echo.active, true);
  assert.equal(r.echo.last, LAST[0]);
  assert.ok(r.note.includes('1251~1253회 잔향') || r.note.includes((LAST[0] - 2) + '~' + LAST[0] + '회 잔향'));
  assert.ok(r.note.includes('네 번째 파동'));
  /* 같은 주파수·씨앗이면 그대로, 씨앗이 다르면 달라진다 */
  const again = C.runFrequency({ stats: STATS, hz: 369, seed: 'four' });
  assert.deepEqual(plain(again.numbers), plain(r.numbers));
  assert.deepEqual(plain(again.energy), plain(r.energy));
});

/* ───────────── 4. 🐸 두꺼비 — 몸을 타고 흐르는 코드 ───────────── */

test('v13 두꺼비: 추첨이 잔향 공명을 은은하게 타되 자유로운 랜덤을 잃지 않는다', () => {
  const pool = [];
  for (let n = 1; n <= 45; n++) pool.push(n);
  const w = C.toadEchoWeights(pool, STATS.draws);
  assert.equal(w[1] > 0, true);
  let min = 99, max = 0;
  for (const n of pool) { min = Math.min(min, w[n]); max = Math.max(max, w[n]); }
  assert.ok(min >= 1 && min < 1.1, '바탕은 균등 1.0 (' + min.toFixed(2) + ')');
  assert.ok(max > 1.5 && max <= 1 + C.TOAD_ECHO_BIAS + 1e-9, '가장 센 코드는 최대 ' + max.toFixed(2) + '배');

  /* 600회를 돌려 가장 센 코드 8개와 가장 약한 8개의 출현을 비교한다 */
  const field = C.echoField();
  const order = pool.slice().sort((a, b) => field[b] - field[a]);
  const top = order.slice(0, 8), bottom = order.slice(-8);
  let hi = 0, lo = 0;
  const seen = new Set();
  for (let i = 0; i < 600; i++) {
    const r = C.runToad({ stats: STATS, seed: 'toad-v13-' + i });
    assert.equal(r.numbers.length, 6);
    r.numbers.forEach((n) => { seen.add(n); if (top.indexOf(n) >= 0) hi++; if (bottom.indexOf(n) >= 0) lo++; });
  }
  assert.ok(hi > lo * 1.15, '센 코드 쪽이 더 자주 나온다 (' + hi + ' vs ' + lo + ')');
  assert.equal(seen.size, 45, '45개가 모두 나올 수 있다 (고정 아님)');
});

test('v13 두꺼비: 결과·안내에 직전 회차 코드 반영 사실이 적힌다', () => {
  const r = C.runToad({ stats: STATS, seed: 'toad-echo' });
  assert.equal(r.echo.active, true);
  assert.equal(r.echo.last, LAST[0]);
  assert.equal(r.echo.numbers.length, 7);
  assert.ok(r.note.includes('두꺼비'));
  assert.ok(r.note.includes(LAST[0] + '회 코드'), '결과 문구에 회차 코드');
  assert.ok(r.note.includes('잔향'));
  const again = C.runToad({ stats: STATS, seed: 'toad-echo' });
  assert.deepEqual(plain(again.numbers), plain(r.numbers), '같은 씨앗은 같은 결과');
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

function openApp(storage, search = '?v=13', extra = {}) {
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

test('v13 화면: 주파수 탭 배지가 「🎯 1251~1253회 잔향 · 1253회 코드 공명」으로 바뀐다', () => {
  const { app, nodes } = openApp(makeStorage());
  app.switchMode('freq');
  const badge = nodes['#bgWaveBadge'];
  assert.ok(badge.textContent.indexOf('🎯') === 0, badge.textContent);
  assert.ok(badge.textContent.includes((LAST[0] - 2) + '~' + LAST[0] + '회 잔향'), badge.textContent);
  assert.ok(badge.textContent.includes(LAST[0] + '회 코드 공명'), badge.textContent);
  assert.equal(badge.classList.contains('echo'), true, '금빛 잔향 배지');
  assert.ok(badge.title.includes('50%'), '설명에 감쇠 비율');
  const note = nodes['#hzNote'].textContent;
  assert.ok(note.includes('4중 공명'), note);
  assert.ok(note.includes(LAST[0] + '회 코드'), note);
  /* 화면 요소도 준비되어 있다 */
  assert.ok(body.includes('id="bgWaveBadge"'));
  assert.ok(css.includes('.bg-wave-badge.echo'));
  assert.ok(css.includes('.echo-line'));
});

test('v13 화면: 발급 결과에 최근 회차 코드 7개와 잔향 설명이 붙는다', () => {
  const { app, text } = openApp(makeStorage());
  app.rememberModeResult({ mode: 'freq', games: [{ numbers: [6, 12, 16, 20, 32, 41], hz: 6 }], fixed: [], excluded: [] });
  app.switchMode('freq');
  const view = text('#resultBody');
  assert.ok(view.includes('🎯'), '잔향 줄');
  assert.ok(view.includes((LAST[0] - 2) + '~' + LAST[0] + '회 잔향'), view.slice(0, 200));
  assert.ok(view.includes(LAST[0] + '회 코드 7개'), '코드 7개');
  LAST[2].concat([LAST[3]]).forEach((n) => {
    assert.ok(view.includes(n + '('), n + '번 코드');
  });
  assert.ok(view.includes('Hz·') && view.includes('배음'), '진동수·배음 표기');
  assert.ok(view.includes('50%') && view.includes('30%'), '감쇠 비율 설명');
});

test('v13 화면: 두꺼비 결과에도 코드가 몸을 타고 흐른다는 안내가 붙는다', () => {
  const { app, nodes, text } = openApp(makeStorage());
  app.rememberModeResult({ mode: 'toad', games: [{ numbers: [5, 12, 18, 27, 33, 41] }], fixed: [], excluded: [] });
  app.switchMode('toad');
  const view = text('#resultBody');
  assert.ok(view.includes('🎯'), '두꺼비 결과에도 잔향 줄');
  assert.ok(view.includes('몸을 타고'), view.slice(0, 240));
  /* 무대 안내 문구도 주파수 흐름을 말한다 */
  const cap = nodes['#stageCaption'].textContent || '';
  assert.ok(cap.includes('두꺼비') || cap.includes('배출'), '무대 안내: ' + cap);
});

/* ───────────── 6. 3D·2D 무대 배선 ───────────── */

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

test('v13 우주: 직전 회차 자리에 잔향 링(인스턴스 1드로우콜)이 붙고 2D 에서도 링이 돈다', () => {
  const ctx = loadThree();
  const U = ctx.window.LottoUniverse;
  assert.ok(threeSrc.includes('new THREE.InstancedMesh(echoRingGeo, echoRingMat'), '잔향 링 인스턴싱');
  assert.ok(threeSrc.includes('echoRings.setMatrixAt(eq, echoDummy.matrix)'), '당첨번호 자리를 따라간다');
  assert.ok(threeSrc.includes('CORE.echoInfo()'), '코어의 최근 회차 정보를 쓴다');
  const u = U.create(new FakeEl('canvas'), {});
  assert.equal(u.mode, '2d', 'Three.js 가 없으면 2D 폴백');
  assert.equal(u.echo.numbers.length, 7, '2D 잔향 링도 7개');
  assert.deepEqual(plain(u.echo.numbers).sort((a, b) => a - b), LAST[2].concat([LAST[3]]).sort((a, b) => a - b));
  assert.ok(U.DRAW_BUDGET <= 96, '드로우콜 예산 96 이하');
  u.play({ hz: 6, numbers: [6, 12, 16, 20, 32, 41], energy: {} });
  u.idle();
  u.dispose();
});

test('v13 두꺼비 무대: 3D 몸 전체에 코드 띠·빛가루가 흐르고 2D 에도 링이 그려진다', () => {
  const ctx = loadThree();
  /* 3D 배선 — 몸을 감는 인스턴스 띠 1장 + 빛가루 1장 */
  assert.ok(threeSrc.includes('echoBands = new THREE.InstancedMesh(bandGeo, bandMat, echoCodes.length)'), '코드마다 띠');
  assert.ok(threeSrc.includes('toad.add(echoBands)'), '두꺼비 몸에 붙는다');
  assert.ok(threeSrc.includes('toad.add(echoMotes)'), '몸을 스치는 빛가루');
  assert.ok(threeSrc.includes('function bodyRadiusAt(y)'), '몸통 단면을 따라 크기가 변한다');
  assert.ok(threeSrc.includes('matGold.emissive.copy(matGoldEmissive).lerp(ECHO_EMISSIVE'), '황금 몸의 은은한 맥동');
  const band = threeSrc.slice(threeSrc.indexOf('function updateEchoFlow'), threeSrc.indexOf('function updateTongue'));
  assert.ok(band.includes('echoBands.setMatrixAt'), '매 프레임 띠가 흐른다');
  assert.ok(band.includes('var y = 0.48 + up * 1.05'), '배와 목덜미 사이를 오르내린다');
  /* 2D 배선 */
  const d2 = threeSrc.slice(threeSrc.indexOf('직전 회차 고유 주파수가 두꺼비 몸 전체를 타고 흐른다'), threeSrc.indexOf('function draw(time)'));
  assert.ok(d2.includes('ellipse(x, cy2'), '2D 몸 주변 파동 링');
  assert.ok(d2.includes('K.hexRgba(code.color'), '코드 색으로 그린다');

  const T = ctx.window.LottoToad;
  const stage = T.create(new FakeEl('canvas'), { onEvent: () => {} });
  assert.equal(stage.mode, '2d');
  assert.equal(stage.renderer.echo.bands, true, '2D 에서도 링이 흐른다');
  assert.equal(stage.renderer.echo.numbers.length, 7);
  stage.stop();
  stage.dispose();
});

/* ───────────── 7. 배포 ───────────── */

test('v13 배포: sw.js 캐시가 v28 로 올라가고 v13 안내가 들어 있다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v34';/);
  assert.match(sw, /v28: '🍀 AI 로또 발급기' v13/);
  assert.match(sw, /v27: '🍀 AI 로또 발급기' v12/, '이전 이력도 남는다');
  assert.ok(sw.includes('4중 공명'));
});

test('v13 배포: ?v=13 으로 열어도 동작하고 downloads/ai-lotto.html 이 www/lotto/index.html 과 같다', () => {
  const env = openApp(makeStorage(), '?v=13');
  assert.ok(env.app && typeof env.app.switchMode === 'function');
  assert.equal(env.app.state.mode, 'multi');
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('🎯 '), '배지 문구');
  assert.ok(html.includes('4중 공명'), '4중 공명 안내');
});
