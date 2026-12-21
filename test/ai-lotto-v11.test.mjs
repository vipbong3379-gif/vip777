// test/ai-lotto-v11.test.mjs
// 📌 AI 로또 v11 — 복권방용 「⭐ 내 관심번호표」 & 주파수 체크 최다 순위
//   · 각 메뉴(다중통계·이변번호·황금두꺼비·위원회)의 결과·누적 기록·주파수 결과표 줄에서
//     ⭐(관심)로 담고, 같은 메뉴+같은 번호를 다시 누르면 빠진다(토글 · lotto_favorites_v1)
//   · 여섯 번째 탭이 🏆 오늘 총통계 → ⭐ 내 관심표 로 바뀌어, 메뉴별로 담은 조합을
//     큰 공으로 모아 보여 주고 주파수 체크 줄들만 합산한 '최다 출현 순위 · 최다 6개'를 낸다
//   · 오늘 전체 자동 집계(총통계)·AI 총평은 맨 아래 접이식으로 남는다
//   · sw.js 캐시 v26 · ?v=11 · downloads/ai-lotto.html 동기화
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

function loadCore() {
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout
  });
  ctx.window = ctx;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1]);
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  return ctx.window.LottoCore;
}
const C = loadCore();
const plain = (v) => JSON.parse(JSON.stringify(v));

/* ───────────── 1. 코어: 담기 · 토글 ───────────── */

test('v11 코어: 6자리면 메뉴별로 담기고, 같은 메뉴·같은 번호는 한 번 더 누르면 빠진다', () => {
  const item = C.favoriteEntry('multi', [13, 16, 18, 24, 34, 39]);
  assert.equal(item.mode, 'multi');
  assert.deepEqual(plain(item.numbers), [13, 16, 18, 24, 34, 39]);
  assert.equal(item.key, 'multi|13,16,18,24,34,39');

  let res = C.favoriteToggle([], item);
  assert.equal(res.added, true);
  assert.equal(res.list.length, 1);

  /* 같은 메뉴 + 같은 6개(순서만 달라도) → 중복 담기 대신 빼기 */
  const again = C.favoriteEntry('multi', [39, 34, 24, 18, 16, 13]);
  assert.equal(again.key, item.key);
  res = C.favoriteToggle(res.list, again);
  assert.equal(res.added, false);
  assert.equal(res.list.length, 0);
});

test('v11 코어: 5개·7개·범위 밖 번호는 담을 수 없고, 다른 메뉴는 같은 번호라도 따로 담긴다', () => {
  assert.equal(C.favoriteEntry('multi', [1, 2, 3, 4, 5]), null);
  assert.deepEqual(plain(C.favoriteEntry('multi', [1, 2, 3, 4, 5, 6, 7]).numbers), [1, 2, 3, 4, 5, 6], '7개는 앞 6개만');
  assert.equal(C.favoriteEntry('bogus', [1, 2, 3, 4, 5, 6]), null);
  let list = C.favoriteToggle([], C.favoriteEntry('multi', [1, 2, 3, 4, 5, 6])).list;
  list = C.favoriteToggle(list, C.favoriteEntry('toad', [1, 2, 3, 4, 5, 6])).list;
  assert.equal(list.length, 2, '메뉴가 다르면 따로 담긴다');
  assert.equal(C.favoritesByMode(list, 'toad').length, 1);
});

test('v11 코어: 주파수는 줄(🌍🌌 은하×지구·🪐 행성)마다 따로 담기고 라벨이 붙는다', () => {
  let list = [];
  list = C.favoriteToggle(list, C.favoriteEntry('freq', [2, 9, 16, 17, 19, 20], { hz: C.COSMIC_HZ })).list;
  list = C.favoriteToggle(list, C.favoriteEntry('freq', [2, 9, 16, 17, 19, 20], { hz: 126.22 })).list;
  assert.equal(list.length, 2, '같은 번호라도 주파수 줄이 다르면 각각 담긴다');
  assert.equal(C.favoriteEntry('freq', [2, 9, 16, 17, 19, 20], { hz: 126.22 }).label, '☀️ 태양');
  const cosmic = C.favoriteEntry('freq', [1, 2, 3, 4, 5, 6], { hz: C.COSMIC_HZ });
  assert.ok(cosmic.label.indexOf('은하') >= 0, '은하×지구 라벨');
  /* 같은 줄을 다시 누르면 그 줄만 빠진다 */
  const after = C.favoriteToggle(list, C.favoriteEntry('freq', [2, 9, 16, 17, 19, 20], { hz: C.COSMIC_HZ }));
  assert.equal(after.added, false);
  assert.equal(after.list.length, 1);
  assert.equal(after.list[0].hz, 126.22);
});

/* 수첩 사진 1과 같은 7줄 — 주파수 결과표에 남은 일곱 줄 (v20: 은하×지구 + 행성 6개) */
const NOTE_ROWS = [
  { hz: C.COSMIC_HZ, numbers: [2, 9, 16, 17, 19, 20] },
  { hz: 126.22, numbers: [6, 15, 21, 24, 33, 42] },
  { hz: 136.1, numbers: [8, 9, 18, 29, 36, 45] },
  { hz: 141.27, numbers: [3, 12, 21, 24, 30, 39] },
  { hz: 221.23, numbers: [3, 6, 15, 24, 33, 42] },
  { hz: 210.42, numbers: [6, 9, 18, 29, 36, 45] },
  { hz: 144.72, numbers: [13, 17, 18, 23, 28, 43] }
];
function noteList() {
  let list = [];
  NOTE_ROWS.forEach((row) => {
    list = C.favoriteToggle(list, C.favoriteEntry('freq', row.numbers, { hz: row.hz })).list;
  });
  return list;
}

test('v11 코어: 체크한 주파수 줄만 합산해 최다 출현 순위·TOP6 을 낸다', () => {
  const list = noteList();
  assert.equal(list.length, 7, '일곱 줄 전부 담김');
  const st = C.favoriteStats(C.favoritesByMode(list, 'freq'));
  assert.equal(st.entries, 7);
  assert.equal(st.games, 7);
  /* 3회 나온 6·9·18·24 가 먼저, 그다음 2회가 번호 오름차순 */
  const top = st.list.slice(0, 4).map((d) => d.n);
  assert.deepEqual(plain(top), [6, 9, 18, 24]);
  assert.equal(st.maxCount, 3);
  assert.deepEqual(plain(st.top.map((d) => d.n)), [6, 9, 18, 24, 3, 15]);
  assert.equal(C.favoriteTopNumbers(C.favoritesByMode(list, 'freq'), 6).length, 6);
  /* 체크를 하나 빼면 그 줄의 번호는 집계에서 빠진다 */
  const fewer = C.favoriteRemove(list, C.favoriteEntry('freq', NOTE_ROWS[0].numbers, { hz: NOTE_ROWS[0].hz }).key);
  const st2 = C.favoriteStats(C.favoritesByMode(fewer, 'freq'));
  assert.equal(st2.entries, 6);
  assert.equal(st2.counts[2], 0, '은하×지구 줄을 빼면 2번은 0회');
});

test('v11 코어: 메뉴별 담은 조합만 세고, 다른 메뉴 번호는 주파수 최다 순위에 섞이지 않는다', () => {
  let list = noteList();
  list = C.favoriteToggle(list, C.favoriteEntry('multi', [13, 16, 18, 24, 34, 39])).list;
  list = C.favoriteToggle(list, C.favoriteEntry('toad', [5, 6, 8, 19, 23, 44])).list;
  list = C.favoriteToggle(list, C.favoriteEntry('committee', [3, 13, 18, 24, 34, 39])).list;
  const st = C.favoriteStats(C.favoritesByMode(list, 'freq'));
  assert.equal(st.entries, 7, '주파수 체크는 7줄 그대로');
  assert.equal(st.counts[5], 0, '황금두꺼비의 5번은 주파수 최다에 안 들어온다');
  assert.equal(C.favoritesByMode(list, 'multi').length, 1);
  assert.equal(C.favoritesByMode(list, 'toad').length, 1);
  assert.equal(C.favoritesByMode(list, 'committee').length, 1);
});

/* ───────────── 2. 코어: 복사 문자열 · 저장 ───────────── */

test('v11 코어: 전체 복사는 메뉴 이름 + 두 자리 6개 + 주파수 최다 6개를 한 번에 담는다', () => {
  let list = noteList();
  list = C.favoriteToggle(list, C.favoriteEntry('multi', [13, 16, 18, 24, 34, 39])).list;
  list = C.favoriteToggle(list, C.favoriteEntry('toad', [5, 6, 8, 19, 23, 44])).list;
  const text = C.favoritesCopyText(list, { date: '2026.12.08 (화)' });
  assert.ok(text.indexOf('⭐ 내 관심번호표 · 2026.12.08 (화)') === 0, '머리말');
  assert.ok(text.includes('[다중통계]'));
  assert.ok(text.includes('  13 16 18 24 34 39'), '두 자리 · 한 칸 띄어쓰기');
  assert.ok(text.includes('[황금두꺼비]'));
  assert.ok(text.includes('  05 06 08 19 23 44'));
  assert.ok(text.includes('[주파수]'));
  assert.ok(text.includes(C.COSMIC_PROFILE.label + '  02 09 16 17 19 20'), '주파수 줄 라벨이 붙는다');
  assert.ok(text.includes('🏆 주파수 최다 6개  06 09 18 24 03 15'));
  assert.ok(!text.includes('[AI 위원회]'), '담지 않은 메뉴는 빈 줄을 만들지 않는다');
  assert.equal(C.favoritesCopyText([], {}), '', '빈 목록은 빈 문자열');
});

test('v11 코어: 최다 6개 복사는 몇 줄·몇 게임을 합산했는지 함께 적는다', () => {
  const text = C.favoriteTopCopyText(C.favoritesByMode(noteList(), 'freq'), 6);
  assert.equal(text.split('\n')[0], '🏆 주파수 최다 6개 (7줄 · 7게임 합산)');
  assert.equal(text.split('\n')[1], '06 09 18 24 03 15');
});

test('v11 코어: 저장한 관심표를 다시 읽어도 순서·주파수가 그대로이고 중복은 걸러진다', () => {
  const storage = new Map();
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
      removeItem: (k) => { storage.delete(k); }
    }
  });
  ctx.window = ctx;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1]);
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  const K = ctx.window.LottoCore;

  const list = [
    K.favoriteEntry('multi', [13, 16, 18, 24, 34, 39]),
    K.favoriteEntry('freq', [2, 9, 16, 17, 19, 20], { hz: K.COSMIC_HZ }),
    K.favoriteEntry('freq', [2, 9, 16, 17, 19, 20], { hz: K.COSMIC_HZ }),
    { mode: 'multi', numbers: [1, 2, 3] }
  ];
  K.saveFavorites(list);
  assert.equal(storage.has(K.FAVORITES_KEY), true);
  const back = K.loadFavorites();
  assert.equal(back.length, 2, '중복·잘못된 항목은 버린다');
  assert.equal(back[0].key, 'multi|13,16,18,24,34,39');
  assert.equal(back[1].hz, K.COSMIC_HZ);
  assert.ok(back[1].label.includes('은하×지구'));
  K.favoritesClear();
  assert.equal(K.loadFavorites().length, 0);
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

function openApp(storage, search = '?v=11') {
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
  const ctx = vm.createContext({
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
  });
  ctx.window = ctx;
  ctx.devicePixelRatio = 1;
  ctx.addEventListener = () => {};
  ctx.removeEventListener = () => {};
  ctx.confirm = () => true;
  ctx.location = { protocol: 'http:', search, href: 'http://localhost/lotto/' + search };
  ctx.LOTTO_DRAWS_RAW = JSON.parse(html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1]);
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_APP_START@@ */'), html.indexOf('/* @@LOTTO_APP_END@@ */')), ctx);
  return { app: ctx.window.LottoApp, ctx, nodes, text: (sel) => nodes[sel].innerHTML.replace(/\s+/g, ' ') };
}

test('v11 화면: 발급 결과·누적 기록·주파수 표·위원회 줄에 ⭐ 담기 버튼이 붙는다', () => {
  const { app, text } = openApp(makeStorage());
  app.rememberModeResult({ mode: 'multi', games: [{ numbers: [13, 16, 18, 24, 34, 39] }], fixed: [], excluded: [] });
  app.switchMode('multi');
  const res = text('#resultBody');
  assert.ok(res.includes('data-fav-mode="multi"'), '결과 카드에 담기 버튼');
  assert.ok(res.includes('data-fav-nums="13,16,18,24,34,39"'));
  assert.ok(res.includes('⭐ 담기'), '담기 전 문구');

  app.rememberModeHistory({ mode: 'multi', games: [{ numbers: [1, 2, 3, 4, 5, 6] }], fixed: [], excluded: [] });
  const acc = text('#accList');
  assert.ok(acc.includes('data-fav-mode="multi"') && acc.includes('data-fav-nums="1,2,3,4,5,6"'), '누적 기록 줄에도 담기 버튼');

  app.state.freqBoard = {
    cosmic: { key: 'cosmic', hz: 'cosmic', label: '🌍🌌 은하×지구', numbers: [2, 9, 16, 17, 19, 20], count: 1, at: 1 },
    '126.22': { key: '126.22', hz: 126.22, label: '☀️ 태양', numbers: [6, 15, 21, 24, 33, 42], count: 10, at: 2, planet: 'sun', hzLabel: '126.22Hz' }
  };
  app.switchMode('freq');
  const fb = text('#freqBoardBody');
  assert.ok(fb.includes('data-fav-kind="check"'), '주파수 줄 오른쪽 ☐ 체크 버튼');
  assert.ok(fb.includes('data-fav-hz="cosmic"') && fb.includes('data-fav-hz="126.22"'), '줄마다 주파수가 실린다');
  assert.ok(fb.includes('☐'), '아직 체크 전');
  assert.ok(fb.includes('10회'), 'v10 의 누적 10회 표시는 그대로');
});

test('v11 화면: ⭐를 누르면 관심표에 담기고 탭 배지 숫자가 바로 바뀌고, 다시 누르면 빠진다', () => {
  const { app, nodes, ctx } = openApp(makeStorage());
  assert.equal(app.toggleFavorite('multi', [13, 16, 18, 24, 34, 39]), true);
  assert.equal(app.state.favorites.length, 1);
  assert.equal(nodes['#favTabBadge'].textContent, '(1)', '탭 배지 (1)');
  assert.equal(app.toggleFavorite('toad', [5, 6, 8, 19, 23, 44]), true);
  assert.equal(nodes['#favTabBadge'].textContent, '(2)');
  assert.equal(ctx.localStorage.getItem('lotto_favorites_v1') != null, true, 'localStorage 에 저장');
  assert.equal(app.toggleFavorite('multi', [13, 16, 18, 24, 34, 39]), false, '같은 번호를 다시 누르면 빼기');
  assert.equal(app.state.favorites.length, 1);
  assert.equal(nodes['#favTabBadge'].textContent, '(1)');
  app.removeFavorite('toad|5,6,8,19,23,44');
  assert.equal(app.state.favorites.length, 0);
  assert.equal(nodes['#favTabBadge'].textContent, '');
});

test('v11 화면: 주파수 체크 버튼 문구가 ☐ → ☑️ 로 바뀌고 관심표 목록에 그 줄이 들어간다', () => {
  const { app, text } = openApp(makeStorage());
  app.state.freqBoard = { cosmic: { key: 'cosmic', hz: 'cosmic', label: '🌍🌌 은하×지구', numbers: [2, 9, 16, 17, 19, 20], count: 1, at: 1 } };
  app.switchMode('freq');
  app.toggleFavorite('freq', [2, 9, 16, 17, 19, 20], { hz: 'cosmic', label: '🌍🌌 은하×지구' });
  app.switchMode('freq');
  assert.ok(text('#freqBoardBody').includes('☑️'), '체크된 줄은 ☑️');
  app.switchMode('total');
  const fav = text('#favFreq');
  assert.ok(fav.includes('〰️ 주파수 체크'));
  assert.ok(fav.includes('🌍🌌 은하×지구'), '담은 주파수 줄 라벨');
  assert.ok(fav.includes('02') && fav.includes('20'), '그 줄의 6개 번호');
  assert.ok(fav.includes('🏆 주파수 체크 중 최다 출현 순위'));
  assert.ok(fav.includes('1줄 · 1게임 합산'));
});

/* ───────────── 4. 여섯 번째 탭 ⭐ 내 관심표 ───────────── */

function fillNotebook(app) {
  /* 다중 · 황금 · 위원회 (수첩 사진 2) */
  app.toggleFavorite('multi', [13, 16, 18, 24, 34, 39]);
  app.toggleFavorite('toad', [5, 6, 8, 19, 23, 44]);
  app.toggleFavorite('committee', [3, 13, 18, 24, 34, 39]);
  /* 주파수 7줄 (수첩 사진 1) */
  NOTE_ROWS.forEach((row) => app.toggleFavorite('freq', row.numbers, { hz: row.hz }));
}

test('v11 탭: 여섯 번째 탭 이름이 ⭐ 내 관심표이고 무대·번호판을 숨긴다', () => {
  const { app, nodes } = openApp(makeStorage());
  assert.equal(C.TABS[C.TABS.length - 1].emoji, '⭐');
  assert.equal(C.TABS[C.TABS.length - 1].name, '내 관심표');
  assert.ok(C.MODE_LABEL.total.includes('내 관심표'));
  app.switchMode('total');
  assert.equal(nodes['#totalCard'].hidden, false);
  assert.equal(nodes['#stageCard'].hidden, true);
  assert.equal(nodes['#padCard'].hidden, true);
  assert.equal(nodes['#bottomBar'].hidden, true);
});

test('v11 탭: 메뉴별 담은 조합이 섹션으로 나뉘고, 안 담은 메뉴는 한 줄 안내로 남는다', () => {
  const { app, text } = openApp(makeStorage());
  fillNotebook(app);
  app.switchMode('total');

  const sum = text('#favSummary');
  assert.ok(sum.includes('>10<'), '담은 조합 10개 (3 + 7)');
  assert.ok(sum.includes('담은 메뉴') && sum.includes('주파수 체크'));
  assert.ok(sum.includes('>3<') && sum.includes('/7'), '메뉴 3/7 (v23 최근 33회차 AI 메뉴 추가)');

  const menus = text('#favMenus');
  assert.ok(menus.includes('🌌 다중통계') && menus.includes('🐸 황금두꺼비') && menus.includes('🏛️ AI 위원회'));
  assert.ok(menus.includes('13') && menus.includes('39'), '담은 6개 번호');
  assert.ok(menus.includes('ball xl'), '복권방용 큰 공');
  assert.ok(menus.includes('data-fav-del='), '개별 ✕ 삭제');
  assert.ok(menus.includes('이변번호') && menus.includes('⭐ 담기'), '안 담은 메뉴는 한 줄 안내');
  assert.ok(menus.indexOf('다중통계') < menus.indexOf('황금두꺼비'), '메뉴 순서 유지');
});

test('v11 탭: 주파수 체크 목록 아래에 최다 출현 순위·최다 6개 강조 박스가 온다', () => {
  const { app, text } = openApp(makeStorage());
  fillNotebook(app);
  app.switchMode('total');
  const freq = text('#favFreq');
  assert.ok(freq.indexOf('〰️ 주파수 체크') >= 0);
  assert.ok(freq.indexOf('〰️ 주파수 체크') < freq.indexOf('🏆 주파수 체크 중 최다 출현 순위'), '목록이 먼저');
  assert.ok(freq.includes('7줄 · 7게임 합산'));
  assert.ok(freq.includes('fav-top6'), '최다 6개 강조 박스');
  assert.ok(freq.includes('fav-pick-ball top'), '최다 번호 금장 링');
  assert.ok(freq.includes('06') && freq.includes('3회'), '3회 번호 표시');
  assert.ok(freq.includes('02') && freq.includes('1회'), '전체 순위를 빠짐없이 나열');
  const top6 = freq.slice(freq.indexOf('fav-top6-balls'), freq.indexOf('fav-rank-list'));
  assert.ok(top6.includes('06') && top6.includes('09') && top6.includes('18') && top6.includes('24'), 'TOP 4 확인');
});

test('v11 탭: 담은 게 없으면 안내만 보이고 복사·비우기 버튼이 잠긴다', () => {
  const { app, text, nodes } = openApp(makeStorage());
  app.switchMode('total');
  assert.ok(text('#favMenus').includes('아직 담은 관심 번호가 없어요'));
  /* v21 — 주파수 탭 제거로 빈 관심표에는 주파수 체크 칸을 보여 주지 않는다 */
  assert.equal(nodes['#favFreq'].hidden, true);
  assert.equal(nodes['#btnFavCopyAll'].disabled, true);
  assert.equal(nodes['#btnFavClear'].disabled, true);
  assert.equal(nodes['#btnFavCopyTop'].disabled, true);
});

test('v11 탭: 전체 복사·최다 6개 복사·전체 비우기가 담은 목록으로 동작한다', () => {
  const { app, text, nodes } = openApp(makeStorage());
  fillNotebook(app);
  app.switchMode('total');
  assert.equal(nodes['#btnFavCopyAll'].disabled, false);
  assert.equal(nodes['#btnFavCopyTop'].disabled, false);
  const text1 = C.favoritesCopyText(app.state.favorites, { date: '2026.12.08 (화)' });
  assert.ok(text1.includes('13 16 18 24 34 39'));
  assert.ok(text1.includes('🏆 주파수 최다 6개'));
  app.clearFavorites();
  assert.equal(app.state.favorites.length, 0);
  assert.ok(text('#favMenus').includes('아직 담은 관심 번호가 없어요'), '비우면 안내로 돌아간다');
  assert.equal(nodes['#btnFavClear'].disabled, true);
});

test('v11 탭: 오늘 전체 자동 집계(총통계)와 AI 총평은 아래 접이식으로 남는다', () => {
  const { app, text } = openApp(makeStorage());
  app.rememberModeHistory({ mode: 'multi', games: [{ numbers: [5, 18, 27, 40, 41, 44] }], fixed: [], excluded: [] });
  app.switchMode('total');
  assert.ok(body.indexOf('id="favTotal"') > 0, '접이식 컨테이너');
  assert.ok(body.indexOf('<details') < body.indexOf('id="totalSummary"'), '총통계는 details 안');
  assert.ok(body.indexOf('id="favMenus"') < body.indexOf('id="favTotal"'), '관심표가 위, 총통계가 아래');
  assert.ok(text('#totalSummary').includes('오늘 발급'), '기존 총통계 집계도 그대로');
  assert.ok(text('#totalRank').includes('오늘 전체 최다 중복 순위'));
  assert.ok(text('#totalAiBody') !== undefined);
});

test('v11 위원회: 위원 줄 ⭐ 와 내 6개 ⭐ 담기 버튼이 있고 6개일 때만 활성된다', () => {
  const { app, text } = openApp(makeStorage());
  const res = {
    note: '체험 3인', demo: true, size: 3,
    members: [
      { index: 1, name: '분석가', emoji: '📊', providerLabel: '체험', providerColor: '#6ee7a8', model: '내장', demo: true, ai: false, reason: 'r', numbers: [3, 13, 18, 24, 34, 39] },
      { index: 2, name: '역발상', emoji: '🔄', providerLabel: '체험', providerColor: '#7cc4ff', model: '내장', demo: true, ai: false, reason: 'r', numbers: [1, 2, 3, 4, 5, 6] },
      { index: 3, name: '균형', emoji: '⚖️', providerLabel: '체험', providerColor: '#ffd66b', model: '내장', demo: true, ai: false, reason: 'r', numbers: [13, 18, 24, 7, 8, 9] }
    ],
    common: C.committeeCommon([
      { numbers: [3, 13, 18, 24, 34, 39] }, { numbers: [1, 2, 3, 4, 5, 6] }, { numbers: [13, 18, 24, 7, 8, 9] }
    ])
  };
  app.state.committeeResult = res;
  app.switchMode('committee');
  app.restoreCommitteeCard();
  const table = text('#committeeTable');
  assert.ok(table.includes('data-fav-mode="committee"'), '위원 줄마다 ⭐');
  assert.ok(text('#committeePicked').includes('btnPickFav'), '내 6개 영역에 담기 버튼');
  assert.ok(text('#committeePicked').includes('⭐ 내 6개 담기'));
  app.state.picked = [3, 13, 18, 24, 34, 39];
  app.state.pickedMember = 1;
  app.toggleFavorite('committee', [3, 13, 18, 24, 34, 39]);
  assert.equal(app.state.favorites.length, 1);
  assert.equal(app.state.favorites[0].mode, 'committee');
});

/* ───────────── 5. 배포 ───────────── */

test('v11 배포: sw.js 캐시가 v26 으로 올라가고 v11 안내가 들어 있다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v39';/);
  assert.match(sw, /v26: '🍀 AI 로또 발급기'가 여섯 번째 탭을/);
  assert.match(sw, /v25: '🍀 AI 로또 발급기'가 주파수 메뉴의 '🌟 공통 번호'를/, '이전 버전 이력도 남는다');
});

test('v11 배포: ?v=11 로 열어도 동작하고 downloads/ai-lotto.html 이 www/lotto/index.html 과 같다', () => {
  const env = openApp(makeStorage(), '?v=11');
  assert.ok(env.app && typeof env.app.toggleFavorite === 'function');
  assert.equal(env.app.state.mode, 'multi');
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('⭐ 내 관심번호표'), '배포본에 관심번호표');
  assert.ok(html.includes('주파수 체크 중 최다 출현 순위'), '배포본에 최다 순위');
  assert.ok(css.includes('.fav-top6'), '관심표 스타일');
  assert.ok(BODY_PATH && body.indexOf('id="favMenus"') > 0);
});
