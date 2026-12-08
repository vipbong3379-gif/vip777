// test/ai-lotto-v17.test.mjs
// 🛰️ AI 로또 v17 — 「1:1 공명 × 작은 태양계」
//   ① ⚛️ 1:1 공명 무대에 10개 천체·타원 궤도·고유주파수 파문·이름 배지가 함께 선다
//   ② pair 엔진에도 10행성 공전 위상(planetField)이 은은하게 더해진다 (44후보 균형 유지)
//   ③ 결과 카드·AI 조율 브리프에 「🛰️ 10행성 공전 배경파」가 실린다
//   ④ 3D·2D 폴백 모두 같은 태양계를 그린다 (?gl=0)
//   ⑤ 화면 — 1:1 무대 확대(400px), ?v=17
//   ⑥ ?v=17 · sw.js 캐시 v32 · downloads/ai-lotto.html 동기화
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
/* LottoPair 구간만 따로 — 1:1 무대에만 태양계가 들어갔는지 본다 */
const pairSrc = threeSrc.slice(threeSrc.indexOf('var LottoPair = (function () {'));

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
const SOURCES = C.cleanResultNumbers(C.pairLatest().nums);

/* ───────────── 1. 1:1 공명 × 태양계 엔진 ───────────── */

test('v17 1:1: 결과에 작은 태양계 10천체와 공전 위상이 담긴다', () => {
  const r = C.runPair({ stats: STATS, seed: 'v17-pair' });
  assert.equal(r.ok, true);
  assert.ok(r.planets, '행성 배경파 블록');
  assert.equal(r.planets.active, true);
  assert.equal(r.planets.gain, C.PAIR_PLANET_GAIN);
  assert.ok(r.planets.gain > 0 && r.planets.gain <= 0.1, '은은한 비중 ' + r.planets.gain);
  assert.equal(r.planets.list.length, 10, '태양 ~ 해왕성 10개');
  assert.equal(r.planets.epoch, C.pairLatest().no, '직전 회차 시점 위상');
  assert.equal(r.planets.angles.length, 10);
  r.planets.angles.forEach((a) => assert.ok(a >= 0 && a < Math.PI * 2 + 1e-6, '정규화 위상 ' + a));
  assert.ok(r.planets.energy > 0 && r.planets.energy < 1, '평균 행성 공명 ' + r.planets.energy);
  for (let n = 1; n <= 45; n++) {
    const v = r.planets.index[n];
    assert.ok(v >= 0 && v <= 1, n + '번 행성장 ' + v);
  }
  /* 같은 씨앗은 같고, 행성장을 끄면 지형이 달라진다 — 실제로 계산에 들어간다 */
  const again = C.runPair({ stats: STATS, seed: 'v17-pair' });
  assert.deepEqual(plain(again.pairs), plain(r.pairs));
  const off = C.runPair({ stats: STATS, seed: 'v17-pair', planets: false });
  assert.equal(off.planets.active, false);
  assert.equal(off.planets.index, null);
  assert.notDeepEqual(plain(off.pairs), plain(r.pairs));
  assert.ok(r.note.includes('🛰️ 10행성 공전 배경파'), r.note);
  assert.ok(r.note.includes(Math.round(C.PAIR_PLANET_GAIN * 100) + '%'), r.note);
});

test('v17 1:1: 행성 배경파는 은은하다 — 짝 6쌍의 성격과 44후보 규칙을 거의 그대로 지킨다', () => {
  let same = 0, total = 0, changed = 0;
  for (let i = 0; i < 20; i++) {
    const on = C.runPair({ stats: STATS, seed: 'balance-' + i });
    const off = C.runPair({ stats: STATS, seed: 'balance-' + i, planets: false });
    for (let k = 0; k < 6; k++) {
      total++;
      if (on.pairs[k].to === off.pairs[k].to) same++;
    }
    if (on.pairs.map((p) => p.to).join(',') !== off.pairs.map((p) => p.to).join(',')) changed++;
  }
  assert.ok(same / total >= 0.72, '행성 배경파를 켜도 ' + Math.round((same / total) * 100) + '% 짝이 그대로');
  assert.ok(changed >= 1, '그래도 순서를 가르는 자리는 있다');
  /* 44후보(이월수 허용)·자기 자신 금지·중복 금지는 v15.1 그대로 */
  const r = C.runPair({ stats: STATS, seed: 'rule-v17' });
  assert.equal(r.scan.candidates, 44);
  assert.equal(r.scan.scanned, 44 + 43 + 42 + 41 + 40 + 39);
  assert.equal(r.numbers.length, 6);
  assert.equal(new Set(r.pairs.map((p) => p.to)).size, 6);
  r.pairs.forEach((p) => {
    assert.notEqual(p.to, p.from, '자기 자신 금지');
    assert.ok(p.pct > 0 && p.pct <= 99.9, p.pct);
    assert.ok(p.runnerPct <= p.pct, '2위가 1위보다 크지 않다');
    assert.ok(p.planet >= 0 && p.planet <= 1, '짝마다 행성 공명 ' + p.planet);
  });
  assert.equal(r.candidatesBySource.length, 6);
  r.candidatesBySource.forEach((sb) => {
    assert.equal(sb.candidates.length, 4);
    sb.candidates.forEach((c) => assert.ok(c.planet >= 0 && c.planet <= 1, '후보 행성 공명'));
  });
});

test('v17 1:1 AI 조율: 브리프·프롬프트에 10개 천체와 공전 위상이 실린다', () => {
  const r = C.runPair({ stats: STATS, seed: 'brief-v17' });
  const brief = C.buildTuneBrief('pair', r, { stats: STATS });
  assert.ok(brief.planets, '행성 브리프');
  assert.equal(brief.planets.active, true);
  assert.equal(brief.planets.list.length, 10);
  assert.equal(brief.planets.epoch, STATS.latestNo);
  assert.equal(brief.planets.angles.length, 10);
  assert.equal(brief.planetGain, C.PAIR_PLANET_GAIN);
  const prompt = C.tunePrompt(brief);
  assert.ok(prompt.includes('🛰️ 10행성 공전 배경파'), '배경파 줄');
  assert.ok(prompt.includes('태양') && prompt.includes('해왕성'), '10개 천체 이름');
  assert.ok(prompt.includes('126.22Hz') && prompt.includes('211.44Hz'), '고유 Hz');
  assert.ok(prompt.includes('위상'), '공전 위상');
  assert.ok(prompt.includes(Math.round(C.PAIR_PLANET_GAIN * 100) + '%'), '은은한 비중');
  assert.ok(prompt.length > 300 && prompt.length < 5000, '프롬프트 길이 ' + prompt.length);
  /* 내장 엔진 조율도 행성 배경파 브리프에서 6개를 지킨다 */
  const tuned = C.builtinTune(brief);
  assert.equal(tuned.numbers.length, 6);
  assert.equal(tuned.pairs.length, 6);
});

test('v17 저장: 결과 스냅숏에도 태양계가 남아 탭을 오가도 카드가 되살아난다', () => {
  const r = C.runPair({ stats: STATS, seed: 'snap-v17' });
  const map = C.modeResultsPut({}, 'pair', { ok: true, mode: 'pair', games: [r], fixed: [], excluded: [] });
  const saved = C.modeResultsGet(map, 'pair');
  assert.ok(saved.games[0].planets, '저장된 행성 블록');
  assert.equal(saved.games[0].planets.list.length, 10);
  assert.equal(saved.games[0].planets.gain, C.PAIR_PLANET_GAIN);
  assert.deepEqual(plain(map), plain(C.modeResultsPut({}, 'pair', saved)), '다시 저장해도 같다');
});

/* ───────────── 2. 3D · 2D 무대 ───────────── */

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
    this.clientWidth = 390;
    this.clientHeight = 398;
    this.offsetWidth = 390;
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
function openApp(storage, search = '?v=17', extra = {}) {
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

function loadThree(search = '') {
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
  ctx.location = { protocol: 'http:', search, href: 'http://localhost/lotto/' + search };
  ctx.LOTTO_DRAWS_RAW = JSON.parse(JSON.stringify(rawDraws));
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  vm.runInContext(threeSrc, ctx);
  return ctx;
}

test('v17 무대: 1:1 3D 무대에 태양계 17장이 예산 96 안에서 들어간다', () => {
  assert.ok(pairSrc.includes('solarSystem'), '1:1 무대의 태양계 그룹');
  assert.ok(pairSrc.includes('CORE.planetSpec'), '천체 사양을 읽는다');
  assert.ok(pairSrc.includes('CORE.planetOrbitPos'), '공전 계산을 쓴다');
  assert.ok(pairSrc.includes('new THREE.InstancedMesh(planetGeo'), '10개 천체 인스턴스');
  assert.ok(pairSrc.includes('new THREE.InstancedMesh(planetWaveGeo'), '고유주파수 파문 인스턴스');
  assert.ok(pairSrc.includes('new THREE.LineSegments(pairOrbitGeo'), '타원 궤도선 한 장');
  assert.ok(pairSrc.includes('pairOrbitPoint'), '타원 궤도식');
  assert.ok(pairSrc.includes('LottoUniverse.jupiterTexture'), '목성 줄무늬·대적점 판');
  assert.ok(pairSrc.includes('saturnRing'), '토성 고리');
  assert.ok(pairSrc.includes('moonOrbit'), '달 궤도');
  assert.ok(pairSrc.includes('K.labelTexture("pairplabel-'), '이름 배지');
  assert.ok(pairSrc.includes('calls: 17'), '태양계 드로우콜 17');
  assert.ok(pairSrc.includes('var DRAW_BUDGET = 96;'), '예산 그대로');
  /* 카메라도 태양계가 들어오게 뒤로 물러났다 */
  assert.ok(pairSrc.includes('new THREE.PerspectiveCamera(46'), 'FOV 46');
  assert.ok(pairSrc.includes('dist: 14.6'), '카메라 거리 14.6');
  /* 기존 1:1 핵심은 그대로 — 발신 공 6 · 락온 빔 · 스캔 부채 */
  assert.ok(pairSrc.includes('placeRay'), '락온 빔');
  assert.ok(pairSrc.includes('MAX_SOURCES = 6'));
  assert.ok(pairSrc.includes('scanRing') && pairSrc.includes('sweepMesh'), '정밀 스캔 링·부채');
});

test('v17 무대: WebGL 이 막히면 2D 폴백도 태양계 10천체와 궤도를 그린다', () => {
  const ctx = loadThree();
  const P = ctx.window.LottoPair;
  const p2 = P.create(new FakeEl('canvas'), { onEvent: () => {} });
  assert.equal(p2.mode, '2d');
  assert.equal(p2.solar.bodies, 10, '2D 폴백도 천체 10개');
  assert.equal(p2.solar.spec.length, 10);
  assert.equal(p2.solar.mode, '2d');
  assert.ok(Math.abs(p2.solar.scale - 0.8) < 1e-9, '3D 와 같은 궤도 배율');
  const ids = p2.solar.spec.map((s) => s.id);
  ['sun', 'mercury', 'venus', 'earth', 'moon', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']
    .forEach((id) => assert.ok(ids.indexOf(id) >= 0, id + ' 천체'));
  assert.ok(threeSrc.includes('function drawSolar2D'), '2D 태양계 그리기');
  assert.ok(pairSrc.includes('drawSolar2D(ctx, cx, cy'), '1:1 2D 무대에 그린다');
  assert.ok(pairSrc.includes('BADGE_IDS'), '2D 이름 배지');
  assert.ok(pairSrc.includes('drawEarth(p2.x, p2.y'), '2D 지구본이 지구 궤도로');
  /* ?gl=0 이면 WebGL 브라우저에서도 2D 폴백으로 확인할 수 있다 */
  const ctx2 = loadThree('?gl=0');
  const p3 = ctx2.window.LottoPair.create(new FakeEl('canvas'), { onEvent: () => {} });
  assert.equal(p3.mode, '2d');
  assert.equal(p3.solar.bodies, 10);
  p2.dispose(); p3.dispose();
});

/* ───────────── 3. 화면 ───────────── */

test('v17 화면: 1:1 공명 무대가 넓어지고 ?v=17 은 1:1 공명 탭으로 연다', () => {
  assert.ok(css.includes('.stage.solar.pair { min-height: 400px; }'), '모바일 1:1 무대 400px');
  assert.ok(css.includes('@media (min-width: 720px) { .stage.solar.pair { min-height: 500px; } }'), '넓은 화면 500px');
  assert.ok(css.includes('.stage.solar { min-height: 368px; }'), '주파수 무대 규칙은 그대로');
  assert.ok(css.includes('.pair-solar'), '결과 카드 태양계 줄 CSS');
  const env = openApp(makeStorage(), '?v=17');
  assert.equal(env.app.state.mode, 'pair');
  env.app.switchMode('pair');
  assert.ok(env.nodes['#stage'].classList.contains('solar'), '1:1 무대도 solar 클래스');
  assert.ok(env.nodes['#stage'].classList.contains('pair'), '1:1 전용 높이');
  env.app.switchMode('freq');
  assert.ok(env.nodes['#stage'].classList.contains('solar'));
  assert.ok(!env.nodes['#stage'].classList.contains('pair'), '주파수 탭은 기존 높이');
  assert.ok(body.includes('id="pairCanvas"'), '1:1 캔버스는 그대로');
});

test('v17 화면: 결과 카드에 🛰️ 10행성 공전 배경파가 남는다', async () => {
  const env = openApp(makeStorage());
  const { app, text } = env;
  app.switchMode('pair');
  const base = await app.issueTuned({ fixed: [], excluded: [], games: 1, stats: C.defaultStats() });
  assert.ok(base && base.ok, '발급 성공');
  const view = text('#resultBody');
  assert.ok(view.includes('🛰️ 10행성 공전 배경파'), view.slice(0, 600));
  assert.ok(view.includes(Math.round(C.PAIR_PLANET_GAIN * 100) + '%'), '배경파 비중');
  assert.ok(view.includes('☀️') && view.includes('♆'), '천체 10개');
  const meta = env.nodes['#resultMeta'].textContent;
  assert.ok(meta.includes('1:1 공명'), meta);
  const saved = env.ctx.window.LottoCore.modeResultsGet(app.state.modeResults, 'pair');
  assert.ok(saved.games[0].planets, '저장된 태양계');
  assert.equal(saved.games[0].planets.list.length, 10);
});

/* ───────────── 4. 배포 ───────────── */

test('v17 배포: sw.js 캐시 v32 · v17 안내 · 이전 이력 유지', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v34';/);
  assert.match(sw, /v32: '🍀 AI 로또 발급기' v17/);
  assert.match(sw, /v31: '🍀 AI 로또 발급기' v16/, 'v16 이력도 남는다');
  assert.ok(sw.includes('1:1 공명'), sw.slice(0, 400));
  assert.ok(sw.includes('작은 태양계'));
});

test('v17 배포: downloads/ai-lotto.html 이 www/lotto/index.html 과 같다', () => {
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('solarSystem'));
  assert.ok(html.includes('PAIR_PLANET_GAIN'));
  assert.ok(html.includes('10행성 공전 배경파'));
});
