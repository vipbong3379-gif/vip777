// test/ai-lotto-v16.test.mjs
// 🪐 AI 로또 v16 — 「작은 태양계 · 행성 고유주파수」
//   ① 10개 천체(☀️ 태양 ~ ♆ 해왕성)의 고유주파수 데이터와 공전 기하
//   ② 행성 고유주파수를 주파수 메뉴 칩·결과표·소리·AI 조율 브리프에 연결
//   ③ 10개 행성의 공전 배경파가 계산에 은은하게 합산 (3·6·9 균형 유지)
//   ④ 3D·2D 무대의 작은 태양계(궤도·공전·목성 줄무늬·토성 고리·고유주파수 파문)
//   ⑤ 화면 — 368px 무대, 행성 칩 10개, 행성 행·하이라이트
//   ⑥ ?v=16 · sw.js 캐시 v31 · downloads/ai-lotto.html 동기화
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
const is369 = (n) => { const m = n % 9; return m === 0 || m % 3 === 0; };

/* ───────────── 1. 10개 천체 데이터 ───────────── */

test('v16 행성: 10개 천체의 이름·이모지·고유주파수가 정확하다', () => {
  assert.equal(C.PLANET_FREQUENCIES.length, 10, '태양 + 8행성 + 달 = 10');
  /* v20: 3·6·9Hz 칩이 빠져 FREQUENCIES 는 비었고, 남은 직접 선택 항목은 🌍🌌 은하×지구 + 🪐 행성 10종 */
  assert.equal(C.FREQUENCIES.length, 0, 'v20 주파수 칩 — 3·6·9Hz 없음');
  assert.equal(C.SOLFEGGIO.length, 9, '솔페지오 9음계');
  const want = [
    ['sun', '태양', '☀️', 126.22], ['mercury', '수성', '☿️', 141.27], ['venus', '금성', '♀️', 221.23],
    ['earth', '지구', '🌍', 136.10], ['moon', '달', '🌙', 210.42], ['mars', '화성', '♂️', 144.72],
    ['jupiter', '목성', '♃', 183.58], ['saturn', '토성', '♄', 147.85],
    ['uranus', '천왕성', '⛢', 207.36], ['neptune', '해왕성', '♆', 211.44]
  ];
  want.forEach(([id, name, emoji, hz], i) => {
    const p = C.PLANET_FREQUENCIES[i];
    assert.equal(p.id, id);
    assert.equal(p.name, name);
    assert.equal(p.emoji, emoji);
    assert.ok(Math.abs(p.hz - hz) < 2e-2, id + ' ' + p.hz + 'Hz');
    assert.match(p.color, /^#[0-9a-f]{6}$/i, id + ' 색');
    assert.ok(p.desc.length > 5, id + ' 설명');
    assert.ok(p.beat > 0, id + ' 박자');
  });
  const earth = C.PLANET_BY_ID.earth;
  assert.equal(earth.alt, 7.83, '지구는 슈만 공명 7.83Hz 를 함께');
  assert.equal(C.PLANET_BY_ID.moon.moonOf, 'earth', '달은 지구 주위를 돈다');
  assert.equal(C.PLANET_BY_ID.sun.kind, '항성');
  assert.ok(C.PLANET_BY_ID.saturn.ring, '토성 고리');
  assert.ok(C.PLANET_BY_ID.jupiter.period > 11 && C.PLANET_BY_ID.jupiter.period < 12.5, '목성 11.86년');
  assert.ok(C.PLANET_BY_ID.neptune.period > 160, '해왕성 165년');
});

test('v16 행성: 주파수 프로필·결과표 키·칩 hz 가 행성을 알아본다', () => {
  const p = C.frequencyProfile(126.22);
  assert.equal(p.planet, true);
  assert.equal(p.id, 'sun');
  assert.equal(p.label, '☀️ 태양');
  assert.ok(p.family.includes('126.22Hz'), p.family);
  assert.equal(C.frequencyProfile(136.1).id, 'earth', '136.1 로도 지구');
  assert.equal(C.planetProfile(21144 / 100).id, 'neptune');
  assert.equal(C.planetProfile(3), null, '기존 주파수는 행성이 아니다');
  assert.equal(C.frequencyProfile(5).hz, C.COSMIC_HZ, '없는 주파수 폴백은 첫 항목 🌍🌌 은하×지구');
  assert.equal(C.isPlanetHz('136.1'), true);

  const order = C.freqBoardOrder();
  assert.equal(order.length, 11, 'v20 결과표: 🌍🌌 은하×지구 + 행성 10줄');
  assert.deepEqual(Array.from(order.slice(0, 2)), [C.COSMIC_HZ, '126.22']);
  assert.ok(order.indexOf('3') < 0 && order.indexOf('6') < 0 && order.indexOf('9') < 0, 'v20: 3·6·9Hz 줄 없음');
  assert.ok(order.indexOf('369') < 0 && order.indexOf('639') < 0 && order.indexOf('963') < 0, 'v19: 369·639·963Hz 줄 없음');
  C.PLANET_FREQUENCIES.forEach((pl) => {
    assert.ok(order.indexOf(String(pl.hz)) >= 0, pl.id + ' 결과표 키');
    assert.equal(C.freqBoardKey(pl.hz), String(pl.hz));
  });
  /* 행성 주파수는 서로 다른 지형을 가진다 — 하모닉 자리수 */
  const seen = {};
  C.PLANET_FREQUENCIES.forEach((pl) => { seen[pl.digits.join('')] = (seen[pl.digits.join('')] || 0) + 1; });
  assert.ok(Object.keys(seen).length >= 5, '행성마다 다른 자리수 색');
  assert.equal(C.harmonicFor(1, 126.22), 1, '태양 126.22Hz 는 자리수 1 이 가장 세다');
  let min = 1, max = 0;
  for (let n = 1; n <= 45; n++) { const v = C.harmonicFor(n, 126.22); min = Math.min(min, v); max = Math.max(max, v); }
  assert.equal(max, 1);
  assert.ok(min >= 0.55 && max / min < 2, '행성도 3·6·9 편차 0.55~1.0');
});

/* ───────────── 2. 공전 기하 ───────────── */

test('v16 공전: 실제 AU·주기를 압축한 궤도 반지름과 각속도', () => {
  const spec = C.planetSpec();
  assert.equal(spec.length, 10);
  const byId = {};
  spec.forEach((s) => { byId[s.id] = s; });
  assert.equal(byId.sun.radius, 0, '태양은 중심');
  assert.equal(byId.sun.speed, 0);
  const order = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
  for (let i = 1; i < order.length; i++) {
    assert.ok(byId[order[i]].radius > byId[order[i - 1]].radius, order[i] + ' 궤도가 더 바깥');
  }
  assert.ok(byId.mercury.radius > 1.5 && byId.neptune.radius < 5.4, '수성 1.7 ~ 해왕성 5.15');
  assert.ok(byId.earth.radius < 3.1, '행성 궤도는 번호 공 안쪽(3.1~7.4)에 들어간다');
  assert.equal(byId.moon.moonOf, 'earth');
  assert.ok(byId.moon.radius < byId.earth.radius, '달 궤도는 지구 둘레의 작은 원');

  /* 실제 공전 주기 순서 = 각속도 역순 (수성이 가장 빠르고 해왕성이 가장 느리다) */
  for (let i = 1; i < order.length; i++) {
    assert.ok(byId[order[i]].speed < byId[order[i - 1]].speed, order[i] + ' 이 더 느리다');
  }
  assert.ok(byId.mercury.speed / byId.neptune.speed > 20, '수성/해왕성 속도비 ' + (byId.mercury.speed / byId.neptune.speed).toFixed(1));
  assert.ok(byId.moon.speed > byId.earth.speed * 3, '달은 지구보다 훨씬 빨리 돈다');
  /* 11.9초(수성) ~ 11분(해왕성) 사이로 압축 */
  const mercuryTurn = 2 * Math.PI / byId.mercury.speed;
  const neptuneTurn = 2 * Math.PI / byId.neptune.speed;
  assert.ok(mercuryTurn > 8 && mercuryTurn < 16, '수성 한 바퀴 ' + mercuryTurn.toFixed(1) + '초');
  assert.ok(neptuneTurn > 400, '해왕성 한 바퀴 ' + Math.round(neptuneTurn) + '초');

  /* 궤도는 타원이고 한 주기 뒤 같은 자리로 돌아온다 */
  const p0 = C.planetOrbitPos('earth', 0);
  const r0 = Math.hypot(p0.x, p0.z);
  const rq = Math.hypot(C.planetOrbitPos('earth', Math.PI / (2 * byId.earth.speed) - byId.earth.phase0 / byId.earth.speed).x,
    C.planetOrbitPos('earth', Math.PI / (2 * byId.earth.speed) - byId.earth.phase0 / byId.earth.speed).z);
  assert.ok(Math.abs(r0 - rq) > 1e-4, '이심률만큼 반지름이 달라진다');
  const t1 = 2 * Math.PI / byId.earth.speed;
  const p1 = C.planetOrbitPos('earth', t1);
  assert.ok(Math.abs(p0.x - p1.x) < 1e-6 && Math.abs(p0.z - p1.z) < 1e-6, '한 주기 뒤 같은 자리');
  /* 달은 지구에서 0.24 만큼 떨어져 돈다 */
  for (const t of [0, 3.3, 9.1]) {
    const e = C.planetOrbitPos('earth', t), m = C.planetOrbitPos('moon', t);
    const d = Math.hypot(m.x - e.x, m.y - e.y, m.z - e.z);
    const gap = C.PLANET_MOON_GAP;
    assert.ok(d >= gap * 0.9 && d <= gap * 1.1, '달-지구 거리 ' + d.toFixed(3));
  }
});

test('v16 행성장: 45개 번호에 은은한 배경파가 결정적으로 깔린다', () => {
  const f1 = C.planetField({});
  const f2 = C.planetField({});
  assert.deepEqual(plain(f1.index), plain(f2.index), '같은 조건은 같은 지형');
  let min = 1, max = 0, sum = 0;
  for (let n = 1; n <= 45; n++) {
    const v = f1.index[n];
    assert.ok(v >= 0 && v <= 1, n + '번 ' + v);
    min = Math.min(min, v); max = Math.max(max, v); sum += v;
  }
  assert.equal(min, 0); assert.equal(max, 1);
  assert.ok(sum / 45 > 0.3 && sum / 45 < 0.7, '평균 ' + (sum / 45).toFixed(2));
  /* 선택한 행성은 지형을 확실히 흔든다 */
  const focused = C.planetField({ planetId: 'saturn' });
  let diff = 0;
  for (let n = 1; n <= 45; n++) if (Math.abs(focused.index[n] - f1.index[n]) > 1e-6) diff++;
  assert.ok(diff >= 30, '토성을 고르면 45개 중 ' + diff + '개가 달라진다');
  assert.equal(focused.focus, 'saturn');
  assert.ok(focused.angles.length === 10, '천체마다 공전 위상');
});

/* ───────────── 3. 주파수 엔진 통합 ───────────── */

test('v16 주파수: 행성을 고르면 그 천체·고유 Hz 가 결과에 담긴다', () => {
  const r = C.runFrequency({ stats: STATS, hz: 126.22, seed: 'sun-v16' });
  assert.equal(r.ok, true);
  assert.equal(r.numbers.length, 6);
  assert.equal(r.planet.id, 'sun');
  assert.equal(r.planet.name, '태양');
  assert.ok(Math.abs(r.planet.hz - 126.22) < 1e-9);
  assert.equal(r.planets.list.length, 10);
  assert.equal(r.planets.focus, 'sun');
  assert.equal(r.planets.gain, C.PLANET_GAIN);
  assert.ok(r.note.includes('태양') && r.note.includes('126.22Hz'), r.note);
  assert.ok(r.note.includes('10행성 공전 배경파'), r.note);
  assert.equal(r.candidates.length, 14);
  r.candidates.forEach((c) => assert.ok(c.planet >= 0 && c.planet <= 1, '후보마다 행성 공명'));
  /* 같은 씨앗은 같은 결과, 행성이 다르면 다른 지형 */
  const again = C.runFrequency({ stats: STATS, hz: 126.22, seed: 'sun-v16' });
  assert.deepEqual(plain(again.numbers), plain(r.numbers));
  const venus = C.runFrequency({ stats: STATS, hz: 221.23, seed: 'sun-v16' });
  assert.equal(venus.planet.id, 'venus');
  assert.notDeepEqual(plain(venus.energy), plain(r.energy), '행성마다 다른 파동');
  /* 기존 주파수는 행성 정보가 null 이지만 행성대 배경은 늘 계산된다 */
  const base = C.runFrequency({ stats: STATS, hz: 9, seed: 'base-v16' });
  assert.equal(base.planet, null);
  assert.equal(base.planets.active, true);
  assert.equal(base.planets.list.length, 10);
  assert.ok(base.planets.index && base.planets.index[1] != null);
  assert.ok(base.note.includes('은은하게'), base.note);
  /* 행성대를 끄면 지형이 달라진다 — 상시 합산이 실제로 계산에 들어간다 */
  const off = C.runFrequency({ stats: STATS, hz: 9, seed: 'base-v16', planets: false });
  assert.equal(off.planets.active, false);
  assert.notDeepEqual(plain(off.planets.index), plain(base.planets.index));
});

test('v16 주파수: 10개 행성이 서로 다른 6개를 내고 3·6·9 균형도 지킨다', () => {
  const sets = new Set();
  C.PLANET_FREQUENCIES.forEach((pl, i) => {
    const r = C.runFrequency({ stats: STATS, hz: pl.hz, seed: 'planet-' + i });
    assert.equal(r.ok, true, pl.id);
    assert.equal(r.numbers.length, 6);
    assert.equal(r.planet.id, pl.id);
    sets.add(r.numbers.join(','));
    r.numbers.forEach((n) => assert.ok(n >= 1 && n <= 45));
  });
  assert.ok(sets.size >= 8, '행성마다 다른 번호 ' + sets.size + '/10');

  /* v13 의 3·6·9 균형 지형은 그대로 — 행성 배경파는 은은하게만 깔린다.
     v20: 남은 주파수(🌍🌌 은하×지구·🪐 행성·솔페지오 528·639·963Hz)로 확인한다. */
  const report = {};
  for (const hz of [C.COSMIC_HZ, 126.22, 136.1, 528, 639, 963]) {
    let pick369 = 0, total = 0;
    const uniq = new Set(), non369 = new Set();
    for (let i = 0; i < 20; i++) {
      const r = C.runFrequency({ stats: STATS, hz, seed: hz + '-v20-' + i });
      r.numbers.forEach((n) => { total++; uniq.add(n); if (is369(n)) pick369++; else non369.add(n); });
    }
    report[hz] = { share: pick369 / total, uniq: uniq.size, non369: non369.size };
  }
  for (const hz of [C.COSMIC_HZ, 126.22, 136.1, 528, 639, 963]) {
    assert.ok(report[hz].share <= 0.78, hz + 'Hz 3·6·9 비중 ' + Math.round(report[hz].share * 100) + '%');
    assert.ok(report[hz].non369 >= 8, hz + 'Hz 3·6·9 밖 ' + report[hz].non369 + '종');
    assert.ok(report[hz].uniq >= 17, hz + 'Hz 서로 다른 번호 ' + report[hz].uniq + '종');
  }
  assert.ok(report[963].share >= 0.45, '963Hz 개성 유지');
  assert.ok(report[639].share >= 0.45, '639Hz 개성 유지');
});

test('v16 소리: 행성은 실제 고유주파수 사인파, 지구는 슈만 7.83Hz 변조', () => {
  const sun = C.audioPlan(126.22);
  assert.equal(sun.mode, 'tone');
  assert.ok(Math.abs(sun.carrier - 126.22) < 1e-9);
  assert.equal(sun.planet, 'sun');
  assert.ok(sun.partials.length >= 1, '배음');
  const earth = C.audioPlan(136.1);
  assert.equal(earth.mode, 'am');
  assert.ok(Math.abs(earth.carrier - 136.10) < 1e-9);
  assert.equal(earth.lfo, 7.83);
  const venus = C.audioPlan(221.23);
  assert.ok(Math.abs(venus.hz - 221.23) < 1e-9);
  /* 솔페지오 소리는 실제 음의 사인파 */
  assert.equal(C.audioPlan(528).mode, 'tone');
  assert.equal(C.audioPlan(963).mode, 'tone');
  assert.equal(C.solfeggioAudioPlan(174).mode, 'tone');
  assert.equal(C.solfeggioAudioPlan(285).carrier, 285);
  assert.equal(C.audioPlan(3).mode, 'am');
});

test('v16 AI 조율: 브리프·프롬프트에 선택 행성의 이름과 고유 Hz 가 실린다', () => {
  const r = C.runFrequency({ stats: STATS, hz: 136.1, seed: 'brief-v16' });
  const brief = C.buildTuneBrief('freq', r, { stats: STATS });
  assert.ok(brief.planet, '행성 브리프');
  assert.equal(brief.planet.id, 'earth');
  assert.equal(brief.planet.name, '지구');
  assert.ok(Math.abs(brief.planet.hz - 136.1) < 1e-9);
  assert.equal(brief.planet.alt, 7.83);
  assert.equal(brief.planetGain, C.PLANET_GAIN);
  const prompt = C.tunePrompt(brief);
  assert.ok(prompt.includes('지구'), '행성 이름');
  assert.ok(prompt.includes('136.10Hz'), '고유 Hz');
  assert.ok(prompt.includes('7.83'), '지구 슈만');
  assert.ok(prompt.includes('행성대 배경'), '행성대 배경 설명');
  assert.ok(prompt.length > 300 && prompt.length < 4000, '프롬프트 길이 ' + prompt.length);
  /* 기존 주파수 브리프에는 행성이 null 로 남는다 */
  const basic = C.buildTuneBrief('freq', C.runFrequency({ stats: STATS, hz: 3, seed: 'b2' }), { stats: STATS });
  assert.equal(basic.planet, null);
  assert.ok(C.tunePrompt(basic).includes('행성대 배경'));
  /* 내장 엔진 조율도 행성 결과에서 6개를 지킨다 */
  const tuned = C.builtinTune(brief);
  assert.equal(tuned.numbers.length, 6);
  assert.equal(tuned.source, 'builtin');
});

/* ───────────── 4. 3D · 2D 작은 태양계 ───────────── */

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
function openApp(storage, search = '?v=16', extra = {}) {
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

test('v16 무대: 3D 궤도선은 한 장의 LineSegments, 드로우콜 예산 96 이하', () => {
  assert.ok(threeSrc.includes('var DRAW_BUDGET = 96;'));
  assert.ok(threeSrc.includes('CORE.planetSpec'), '3D 가 행성 사양을 읽는다');
  assert.ok(threeSrc.includes('CORE.planetOrbitPos'), '3D 가 공전 계산을 쓴다');
  assert.ok(threeSrc.includes('solarSystem'), '작은 태양계 그룹');
  assert.ok(threeSrc.includes('new THREE.InstancedMesh(planetGeo'), '10개 천체 인스턴스');
  assert.ok(threeSrc.includes('new THREE.InstancedMesh(planetWaveGeo'), '고유주파수 파문 인스턴스');
  assert.ok(threeSrc.includes('orbitPointOf'), '타원 궤도식');
  assert.ok(threeSrc.includes('jupiterTexture'), '목성 줄무늬·대적점');
  assert.ok(threeSrc.includes('new THREE.RingGeometry(1.25, 2.05, 48)'), '토성 고리');
  assert.ok(threeSrc.includes('moonOrbit'), '달 궤도');
  assert.ok(threeSrc.includes('labelTexture'), '행성 이름 라벨');
  const u2r = (() => { const ctx = loadThree(); const U = ctx.window.LottoUniverse; const u = U.create(new FakeEl('canvas'), {}); const s = u.solar; u.dispose(); return { calls: s.calls, bodies: s.bodies, budget: U.DRAW_BUDGET }; })();
  assert.ok(u2r.calls <= 18, '태양계 드로우콜 ' + u2r.calls);
  assert.ok(u2r.budget - u2r.calls >= 0, '예산 안');
  assert.ok(threeSrc.includes('function drawSolar2D'), '2D 폴백 태양계');
  assert.ok(threeSrc.includes('drawSolar2D(ctx, cx, cy'), '2D 무대에 그린다');
  assert.ok(threeSrc.includes('planet.pulse') || threeSrc.includes('sp2.pulse'), '고유주파수 박자 맥동');
  /* 3D 궤도선은 천체 10개를 한 장으로 묶는다 */
  const orbitBlock = threeSrc.slice(threeSrc.indexOf('var orbVerts = []'), threeSrc.indexOf('var orbitLines ='));
  assert.equal((orbitBlock.match(/new THREE\.LineSegments/g) || []).length, 0, '궤도선은 루프 안에서 만들지 않는다');
  assert.ok(orbitBlock.includes('orbVerts.push'));
});

test('v16 무대: WebGL 이 막히면 2D 폴백도 같은 태양계를 들고 있다', () => {
  const ctx = loadThree();
  const U = ctx.window.LottoUniverse;
  const u2 = U.create(new FakeEl('canvas'), { onEvent: () => {} });
  assert.equal(u2.mode, '2d');
  assert.equal(u2.solar.bodies, 10, '2D 폴백도 천체 10개');
  assert.equal(u2.solar.spec.length, 10);
  assert.equal(u2.state.planet, null);
  u2.setHz(126.22);
  assert.equal(u2.state.planet, 'sun', '태양 선택');
  assert.equal(u2.state.hz, 126.22);
  u2.setHz(136.1);
  assert.equal(u2.state.planet, 'earth');
  u2.play(C.runFrequency({ stats: STATS, hz: 210.42, seed: 'stage-moon' }), () => {});
  assert.equal(u2.state.planet, 'moon', '발급 결과의 행성이 무대에 걸린다');
  assert.equal(u2.state.selected.length, 6);
  u2.setHz(963);
  assert.equal(u2.state.planet, null, '솔페지오 음은 행성 하이라이트 없음');
  assert.equal(u2.state.hz, 963, 'v19: 솔페지오 9음계의 제 음을 무대가 받아들인다');
  assert.equal(u2.state.hz, 963);
  u2.setHz(369);
  assert.equal(u2.state.hz, 'cosmic', 'v20: 없는 주파수·예전 369Hz 는 첫 항목 🌍🌌 은하×지구로 돌아간다');
  u2.setHz(3);
  assert.equal(u2.state.hz, 'cosmic', 'v20: 예전 3Hz 도 🌍🌌 은하×지구로');
  u2.dispose();
  assert.ok(U.DRAW_BUDGET <= 96);
});

/* ───────────── 5. 화면 ───────────── */

test('v16 화면: 행성 칩 10개가 기본 7종 줄 아래에 따로 놓이고 무대는 368px', () => {
  assert.ok(body.includes('id="hzPlanetRow"'), '행성 줄');
  assert.ok(body.includes('🪐 행성 고유주파수'), '행성 줄 제목');
  const chips = [...body.matchAll(/data-hz="([0-9.]+)" class="hz planet/g)].map((m) => m[1]);
  assert.equal(chips.length, 10, '행성 칩 10개');
  const want = ['126.22', '141.27', '221.23', '136.1', '210.42', '144.72', '183.58', '147.85', '207.36', '211.44'];
  assert.deepEqual(chips, want);
  assert.ok(body.includes('☀️ 태양') && body.includes('♆ 해왕성'));
  assert.ok(css.includes('.stage.solar { min-height: 368px; }'), '모바일 무대 368px');
  assert.ok(css.includes('@media (min-width: 720px) { .stage.solar { min-height: 470px; } }'), '넓은 화면 470px');
  assert.ok(css.includes('.hz.planet.on'), '선택된 행성 칩 강조');
  assert.ok(css.includes('.fb-label.planet'), '결과표 행성 줄');
  assert.ok(html.includes('if (v === "16") S.mode = "freq";'), '?v=16 은 주파수 탭');
  const { app } = openApp(makeStorage(), '?v=16');
  assert.equal(app.state.mode, 'freq');
});

test('v16 화면: 행성을 고르면 결과 카드·결과표에 그 천체가 남는다', async () => {
  const env = openApp(makeStorage());
  const { app, text } = env;
  app.switchMode('freq');
  app.state.hz = 136.1;
  const base = await app.issueTuned({ fixed: [], excluded: [], games: 1, stats: C.defaultStats(), hz: 136.1 });
  assert.ok(base && base.ok, '발급 성공');
  assert.equal(base.games[0].planet.id, 'earth');
  const view = text('#resultBody');
  assert.ok(view.includes('지구'), view.slice(0, 400));
  assert.ok(view.includes('136.10'), '고유 Hz');
  assert.ok(view.includes('7.83'), '슈만 공명');
  assert.ok(view.includes('10행성 공전 배경파'), '행성대 배경');
  const meta = env.nodes['#resultMeta'].textContent;
  assert.ok(meta.includes('🌍 지구'), meta);
  const board = text('#freqBoardBody');
  assert.ok(board.includes('🌍 지구'), board.slice(0, 300));
  assert.ok(board.includes('136.10Hz'), '결과표 행에 고유 Hz');
  const fav = board.includes('data-fav-hz="136.1"');
  assert.ok(fav, '행성 줄도 ⭐/☑️ 연동 키를 들고 있다');
});

test('v16 화면: 행성 결과는 저장돼 탭을 오가도 되살아난다', async () => {
  const env = openApp(makeStorage());
  const { app } = env;
  app.switchMode('freq');
  app.state.hz = 183.58;
  await app.issueTuned({ fixed: [], excluded: [], games: 1, stats: C.defaultStats(), hz: 183.58 });
  const saved = env.ctx.window.LottoCore.modeResultsGet(app.state.modeResults, 'freq');
  assert.ok(saved && saved.games.length, '저장된 결과');
  assert.equal(saved.games[0].hz, 183.58, '목성 주파수도 저장');
  const rows = env.ctx.window.LottoCore.freqBoardRows(app.state.freqBoard);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].planet, 'jupiter');
  assert.equal(rows[0].label, '♃ 목성');
});

/* ───────────── 6. 배포 ───────────── */

test('v16 배포: sw.js 캐시 v31 · v16 안내 · 이전 이력 유지', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v41';/);
  assert.match(sw, /v31: '🍀 AI 로또 발급기' v16/);
  assert.match(sw, /v30: '🍀 AI 로또 발급기' v15/, '이전 이력도 남는다');
  assert.ok(sw.includes('작은 태양계'));
  assert.ok(sw.includes('126.22'));
  assert.ok(sw.includes('221.23'));
});

test('v16 배포: downloads/ai-lotto.html 이 www/lotto/index.html 과 같다', () => {
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('작은 태양계'));
  assert.ok(html.includes('행성 고유주파수'));
  assert.ok(html.includes('solarSystem'));
  assert.ok(html.includes('planetOrbitPos'));
});
