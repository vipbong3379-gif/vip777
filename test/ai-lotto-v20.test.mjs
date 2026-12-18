// test/ai-lotto-v20.test.mjs
// 🎱 AI 로또 v20 — 「〰️ 주파수에서 3·6·9Hz 제거」
//   ① 〰️ 주파수 칩 줄에서 3Hz · 6Hz · 9Hz 버튼을 지운다 (코어 목록 · 결과표 · 소리 · 무대 스타일)
//   ② 남는 것은 🌍🌌 은하×지구(첫 항목·기본 선택) · 🪐 행성 고유주파수 10종 · 🎵 솔페지오 9음계
//   ③ 다른 6개 메뉴(다중통계 · 1:1 공명 · 이변번호 · 황금두꺼비 · AI 위원회 · 내 관심표)는 그대로
//   ④ ?v=20 · sw.js 캐시 v36 · downloads/ai-lotto.html 동기화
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

/* ───────────── 1. 〰️ 주파수 — 3·6·9Hz 가 사라지고 첫 항목이 기본 ───────────── */

test('v20 주파수 칩: 3Hz·6Hz·9Hz 버튼이 사라지고 첫 항목 🌍🌌 은하×지구가 기본(.on)이다', () => {
  assert.ok(!body.includes('data-hz="3"'), '3Hz 버튼 없음');
  assert.ok(!body.includes('data-hz="6"'), '6Hz 버튼 없음');
  assert.ok(!body.includes('data-hz="9"'), '9Hz 버튼 없음');
  assert.ok(!body.includes('>3Hz<') && !body.includes('>6Hz<') && !body.includes('>9Hz<'), '3Hz·6Hz·9Hz 글자 없음');
  assert.ok(!body.includes('3·6·9'), 'body 에 3·6·9 안내 문구가 없다');
  /* 칩 줄 첫 버튼이 🌍🌌 은하×지구 이고 기본 선택(.on) */
  assert.ok(body.includes('data-hz="cosmic" class="hz cosmic on"'), '은하×지구가 첫 항목이자 기본 선택');
  const hzRow = body.slice(body.indexOf('id="hzRow"'), body.indexOf('id="hzPlanetRow"'));
  assert.ok(hzRow.indexOf('data-hz="cosmic"') >= 0, '은하×지구 버튼이 칩 줄에 있다');
  assert.ok(!/data-hz="[0-9.]+" class="hz on"/.test(hzRow), '숫자 주파수 버튼이 기본 선택이 아니다');
  assert.ok(hzRow.includes('id="btnSound"'), '소리 토글은 그대로');
  /* 나머지 주파수 항목은 그대로 — 🪐 행성 10종 · 🎵 솔페지오 9음계 */
  const chips = [...body.matchAll(/data-hz="([0-9.]+)" class="hz planet/g)].map((m) => m[1]);
  assert.equal(chips.length, 10, '행성 고유주파수 10종 유지');
  assert.deepEqual(chips, ['126.22', '141.27', '221.23', '136.1', '210.42', '144.72', '183.58', '147.85', '207.36', '211.44']);
  assert.ok(body.includes('id="solfeggioCard"') && body.includes('id="btnSolfeggio"'), '🎵 솔페지오 9음계 유지');
  assert.ok(body.includes('🎵 솔페지오 9음계 순차 공명'));
});

test('v20 메뉴: 다른 6개 메뉴(다중통계·⚛️ 1:1 공명·이변번호·황금두꺼비·🏛️ AI 위원회·⭐ 내 관심표)는 그대로다', () => {
  assert.deepEqual(Array.from(C.TABS.map((t) => t.id)), ['multi', 'freq', 'anomaly', 'toad', 'committee', 'pair', 'total']);
  const names = Array.from(C.TABS.map((t) => t.name));
  assert.deepEqual(names, ['다중통계', '주파수', '이변번호', '황금두꺼비', 'AI 위원회', '1:1 공명', '내 관심표']);
  /* 주파수 메뉴 소개 글에도 3·6·9 가 없다 */
  const freq = C.MODES.find((m) => m.id === 'freq');
  assert.ok(!freq.tag.includes('3·6·9') && !freq.desc.includes('3/6/9') && !freq.desc.includes('3·6·9'), '주파수 탭 소개');
  assert.ok(freq.tag.includes('은하×지구') && freq.tag.includes('솔페지오'), freq.tag);
  assert.ok(freq.desc.includes('행성'), freq.desc);
});

test('v20 코어: 직접 고르는 주파수는 🌍🌌 은하×지구 · 🪐 행성 10종뿐이고 3·6·9Hz 는 은하×지구로 이어진다', () => {
  assert.equal(C.FREQUENCIES.length, 0, '3·6·9Hz 칩 목록이 비었다');
  assert.equal(C.PLANET_FREQUENCIES.length, 10, '행성 10종 유지');
  assert.equal(C.SOLFEGGIO.length, 9, '솔페지오 9음계 유지');
  /* 예전 3·6·9Hz · 369Hz · 모르는 값 → 첫 항목 🌍🌌 은하×지구 */
  for (const old of [3, 6, 9, '3', '6', '9', 369, 5]) {
    const p = C.frequencyProfile(old);
    assert.equal(p.hz, C.COSMIC_HZ, old + ' → 은하×지구');
    assert.equal(p.cosmic, true);
  }
  assert.match(C.frequencyProfile(3).label, /은하×지구/);
  /* 행성·솔페지오 프로필은 그대로 알아본다 */
  assert.equal(C.frequencyProfile(126.22).id, 'sun');
  assert.equal(C.frequencyProfile(136.1).id, 'earth');
  assert.equal(C.frequencyProfile(528).order, 5);
  assert.equal(C.frequencyProfile(963).order, 9);
  /* 결과표 줄 순서: 🌍🌌 은하×지구 + 행성 10줄 = 11줄 */
  const order = C.freqBoardOrder();
  assert.equal(order.length, 11);
  assert.equal(order[0], C.COSMIC_HZ);
  assert.ok(order.indexOf('3') < 0 && order.indexOf('6') < 0 && order.indexOf('9') < 0);
  assert.equal(C.freqBoardKey(C.COSMIC_HZ), C.COSMIC_HZ);
  assert.equal(C.isBoardFrequency(C.COSMIC_HZ), true);
  assert.equal(C.isBoardFrequency(3), false);
  assert.equal(C.isBoardFrequency(6), false);
  assert.equal(C.isBoardFrequency(9), false);
  /* 실제 발급 — 은하×지구·행성·솔페지오 모두 6개 */
  for (const hz of [C.COSMIC_HZ, 126.22, 136.1, 174, 528, 963]) {
    const r = C.runFrequency({ stats: STATS, hz, seed: 'v20-' + hz });
    assert.equal(r.ok, true);
    assert.equal(r.hz, hz);
    assert.equal(r.numbers.length, 6);
    assert.equal(new Set(r.numbers).size, 6);
  }
});

test('v20 소리: 3·6·9Hz 소리는 지워지고 없는 값은 🌍🌌 은하×지구 소리로 떨어진다', () => {
  for (const gone of ['3', '6', '9']) assert.equal(C.AUDIO_PLANS[gone], undefined, gone + 'Hz 소리 계획 없음');
  const cosmic = C.audioPlan(C.COSMIC_HZ);
  assert.equal(cosmic.key, 'cosmic');
  assert.equal(cosmic.mode, 'am');
  assert.ok(Math.abs(cosmic.lfo - 7.83) < 1e-9, '지구 슈만 7.83Hz 진폭 변조');
  for (const old of [3, 6, 9, 12345]) assert.equal(C.audioPlan(old).key, 'cosmic', old + ' → 은하×지구 소리');
  /* 행성·솔페지오 소리는 그대로 */
  assert.equal(C.audioPlan(126.22).key, '126.22');
  assert.equal(C.audioPlan(528).carrier, 528);
  assert.equal(C.solfeggioAudioPlan(963).carrier, 963);
});

/* ───────────── 2. 3D/2D 무대 ───────────── */

test('v20 무대: STYLES 에 3·6·9 가 없고 기본·폴백 모두 은하×지구다 (2D 폴백)', () => {
  assert.ok(!/^\s*3: \{/m.test(threeSrc), '3D STYLES 에 3Hz 없음');
  assert.ok(!/^\s*6: \{/m.test(threeSrc), '3D STYLES 에 6Hz 없음');
  assert.ok(!/^\s*9: \{/m.test(threeSrc), '3D STYLES 에 9Hz 없음');
  assert.ok(!threeSrc.includes('state.hz = known ? hz : 3'), '2D 폴백 기본값이 3Hz 가 아니다');
  assert.ok(threeSrc.includes('state.hz = known ? hz : "cosmic"'), '모르는 값은 은하×지구로');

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
    constructor() { this.style = {}; this.width = 780; this.height = 520; this.clientWidth = 360; this.attributes = {}; }
    addEventListener() {} removeEventListener() {} setAttribute(k, v) { this.attributes[k] = v; } getAttribute(k) { return this.attributes[k]; }
    getContext() { return fakeCtx2d(); }
    cloneNode() { return new FakeEl(); }
    querySelector() { return null; } querySelectorAll() { return []; }
    appendChild() {} removeChild() {} focus() {}
  }
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout, Float32Array,
    document: { createElement: () => new FakeEl() },
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
    performance: { now: () => Date.now() }
  });
  ctx.window = ctx;
  ctx.devicePixelRatio = 1;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(JSON.stringify(rawDraws));
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  vm.runInContext(threeSrc, ctx);
  const U = ctx.window.LottoUniverse;
  const cs = U.styleFor('cosmic');
  assert.equal(cs.cosmic, true);
  for (const old of [3, 6, 9]) {
    const st = U.styleFor(old);
    assert.equal(st.cosmic, true, old + 'Hz 스타일은 은하×지구로 떨어진다');
    assert.equal(st.css, cs.css);
  }
  const u2 = U.create(new FakeEl(), { onEvent: () => {} });
  assert.equal(u2.mode, '2d');
  assert.equal(u2.state.hz, 'cosmic', '2D 폴백 기본 주파수는 은하×지구');
  assert.equal(u2.state.cosmic, true);
  u2.setHz(3);
  assert.equal(u2.state.hz, 'cosmic', '3Hz 를 넣어도 은하×지구로');
  u2.setHz(174);
  assert.equal(u2.state.hz, 174, '솔페지오 9음계는 그대로');
  u2.setHz(126.22);
  assert.equal(u2.state.planet, 'sun', '행성 하이라이트도 그대로');
  u2.dispose();
});

/* ───────────── 3. 화면 (가짜 DOM) ───────────── */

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
  addEventListener() {} removeEventListener() {}
  querySelector() { return null; } querySelectorAll() { return []; }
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
function openApp(storage, search = '?v=20', extra = {}) {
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

test('v20 화면: ?v=20 으로 열면 주파수 탭에서 시작하고 기본 선택은 🌍🌌 은하×지구다', () => {
  assert.ok(html.includes('if (v === "20") S.mode = "freq"'), '?v=20 딥링크');
  const env = openApp(makeStorage());
  const { app, nodes } = env;
  assert.equal(app.state.mode, 'freq', '?v=20 은 주파수 탭');
  assert.equal(app.state.hz, 'cosmic', '기본 선택 주파수는 🌍🌌 은하×지구');
  assert.ok(nodes['#stageCounter'].innerHTML.includes('은하×지구'), '무대 카운터: ' + nodes['#stageCounter'].innerHTML);
  assert.ok(!nodes['#hzNote'].textContent.includes('3Hz · 6Hz'), '3Hz·6Hz 안내 없음');
  /* 다른 탭에 갔다 와도 기본은 은하×지구 그대로 */
  app.switchMode('multi');
  app.switchMode('freq');
  assert.equal(app.state.hz, 'cosmic');
  assert.ok(nodes['#stageCounter'].innerHTML.includes('은하×지구'));
  /* 주파수 안내 문구에도 3Hz·6Hz·9Hz 선택 언급이 없다 */
  assert.ok(!appSrc.includes('3Hz · 6Hz · 9Hz 중 하나를 고르면'), '기본 안내문 정리');
  assert.ok(!appSrc.includes('3·6·9 계열은 끕니다'), '은하×지구 캡션 정리');
  assert.ok(appSrc.includes('첫 항목 🌍🌌 은하×지구'), '기본 안내문이 첫 항목을 설명');
  assert.ok(!appSrc.includes('hz: 3,'), '앱 상태 기본값이 3Hz 가 아니다');
});

test('v20 화면: 예전 3·6·9Hz 결과표 줄은 걸러지고, 옛 관심표 라벨은 은하×지구로 이어진다', () => {
  const storage = makeStorage();
  storage.setItem(C.FREQ_BOARD_KEY, JSON.stringify({
    '3': { key: '3', hz: 3, label: '3Hz', numbers: [1, 2, 3, 4, 5, 6], at: 1, count: 1 },
    '6': { key: '6', hz: 6, label: '6Hz', numbers: [2, 3, 4, 5, 6, 7], at: 2, count: 1 },
    '9': { key: '9', hz: 9, label: '9Hz', numbers: [3, 4, 5, 6, 7, 8], at: 3, count: 1 },
    cosmic: { key: 'cosmic', hz: 'cosmic', label: '🌍🌌 은하×지구', numbers: [7, 8, 13, 21, 34, 43], at: 4, count: 1 }
  }));
  const env = openApp(storage);
  const rows = C.freqBoardRows(env.app.state.freqBoard);
  assert.deepEqual(Array.from(rows.map((r) => r.key)), ['cosmic'], '3·6·9Hz 줄은 표에 없다');
  const board = env.text('#freqBoardBody');
  assert.ok(board.includes('🌍🌌 은하×지구'));
  assert.ok(!board.includes('3Hz') && !board.includes('6Hz') && !board.includes('9Hz'));
  /* 옛 3Hz 값으로 담긴 관심표 항목은 라벨이 은하×지구로 바뀌어 보인다 */
  const old = C.favoriteEntry('freq', [2, 9, 16, 17, 19, 20], { hz: 3 });
  assert.ok(old.label.includes('은하×지구'), old.label);
});

/* ───────────── 4. 배포 ───────────── */

test('v20 배포: sw.js 캐시 v36 · 단일 HTML 동기화 · 3Hz·6Hz·9Hz 버튼 없음', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v36';/);
  assert.match(sw, /v36: '🍀 AI 로또 발급기' v20/);
  assert.match(sw, /v35: '🍀 AI 로또 발급기' v20/, '이전 이력도 남는다');
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('if (v === "19") S.mode = "freq"'), 'v19 딥링크 유지');
  assert.ok(html.includes('if (v === "20") S.mode = "freq"'), 'v20 딥링크');
  assert.ok(html.includes('data-hz="cosmic" class="hz cosmic on"'), '은하×지구 기본 선택');
  for (const old of [3, 6, 9]) assert.ok(!html.includes('data-hz="' + old + '"'), old + 'Hz 버튼 없음');
  for (const gone of ['369', '639', '963']) assert.ok(!html.includes('data-hz="' + gone + '"'), gone + 'Hz 버튼 없음');
  assert.ok(html.includes('btnSolfeggio'), '솔페지오 9음계 버튼 유지');
  assert.ok(!html.includes('3/6/9Hz'), 'meta 설명에 3/6/9Hz 없음');
  assert.ok(html.includes('🌍🌌 은하×지구') && html.includes('🎵 솔페지오 9음계 순차 공명'));
});
