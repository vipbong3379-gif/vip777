// test/ai-lotto-v10.test.mjs
// 📌 AI 로또 v10 — 주파수 🌟 공통 번호의 전체 누적 합산 + 📊 누적 카드를 번호판 위로
//   · 기존 freqBoardCommonStats(표의 7줄 기준)는 그대로 두고, freqHistoryCommonStats 가
//     lotto_mode_history_v1.freq 의 모든 회차·게임을 세어 10회를 돌렸으면 10회 전부를 합산한다
//   · 🌟 공통 번호 머리말은 「전체 누적 기준 · 많이 겹친 순서」 + 몇 회·몇 게임 합산인지 표시
//   · 주파수 표의 「초기화」는 표와 freq 누적 기록을 함께 비운다
//   · 「📊 이 메뉴 누적 중복 순위」는 발급 결과·주파수 결과표 바로 다음, 번호판 위에 온다
//   · sw.js 캐시 v25 · ?v=10 · downloads/ai-lotto.html 동기화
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

/* ───────────── 1. 코어: 전체 누적 합산 ───────────── */

/* 10회를 돌린 상황 — 회차마다 한 게임, 6번은 10회 모두, 18번은 3회만 나왔다 */
function tenRounds() {
  let map = C.emptyModeHistory();
  const rounds = [
    [6, 1, 2, 3, 4, 5],
    [6, 7, 8, 9, 10, 11],
    [6, 12, 13, 14, 15, 16],
    [6, 18, 19, 20, 21, 22],
    [6, 23, 24, 25, 26, 27],
    [6, 18, 28, 29, 30, 31],
    [6, 32, 33, 34, 35, 36],
    [6, 37, 38, 39, 40, 41],
    [6, 18, 42, 43, 44, 45],
    [6, 1, 7, 12, 23, 32]
  ];
  rounds.forEach((numbers, i) => {
    map = C.modeHistoryPut(map, 'freq', {
      mode: 'freq', games: [{ numbers, hz: [C.COSMIC_HZ, 126.22, 136.1, 141.27, 221.23, 210.42, 144.72][i % 7] }]
    }, 1765000000000 + i * 60000);
  });
  return map;
}

test('v10 코어: 10회를 돌리면 마지막 표(7줄)가 아니라 10회 전부를 합산한다', () => {
  const entries = C.modeHistoryList(tenRounds(), 'freq');
  assert.equal(entries.length, 10);
  const hist = plain(C.freqHistoryCommonStats(entries));
  assert.equal(hist.entries, 10, '10회 전부');
  assert.equal(hist.games, 10, '10게임 전부');
  assert.deepEqual(hist.list[0], { n: 6, count: 10 }, '10회 모두 나온 6번은 10회');
  assert.deepEqual(hist.list[1], { n: 18, count: 3 }, '3회 나온 18번은 3회');
  const top = hist.list.map((d) => d.count);
  assert.deepEqual(top, top.slice().sort((a, b) => b - a), '많이 겹친 순서(내림차순)');
});

test('v10 코어: 보관 한도가 200회라 주파수 10회×7줄(70회)도 잘리지 않고 전부 쌓인다', () => {
  assert.ok(C.MODE_HISTORY_MAX >= 200, '10회를 돌려도 70회가 모두 남을 만큼 넉넉하다');
  let map = C.emptyModeHistory();
  for (let i = 0; i < 70; i++) {
    map = C.modeHistoryPut(map, 'freq', {
      mode: 'freq', games: [{ numbers: [1, 2, 3, 4, 5, 6], hz: 3 }]
    }, 1765000000000 + i * 60000);
  }
  assert.equal(C.modeHistoryList(map, 'freq').length, 70, '70회 전부 보관');
});

test('v10 코어: 기존 표 기준(freqBoardCommonStats)은 그대로 7줄만 세어 호환된다', () => {
  let board = {};
  board = C.freqBoardPut(board, { hz: C.COSMIC_HZ, numbers: [6, 1, 2, 3, 4, 5] });
  board = C.freqBoardPut(board, { hz: 126.22, numbers: [6, 7, 8, 9, 10, 11] });
  const rowStats = plain(C.freqBoardCommonStats(board));
  assert.deepEqual(rowStats[0], { n: 6, count: 2 }, '표 줄 기준 2회');
  const hist = plain(C.freqHistoryCommonStats(C.modeHistoryList(tenRounds(), 'freq')));
  assert.equal(hist.list[0].count, 10, '누적 기준은 10회 — 서로 다른 함수로 공존한다');
  assert.deepEqual(plain(C.freqBoardCommon(board)), [6], '기존 freqBoardCommon 도 그대로');
});

test('v10 코어: 2게임 이상 겹친 번호만 공통으로 보고, 같으면 번호 오름차순이다', () => {
  let map = C.emptyModeHistory();
  map = C.modeHistoryPut(map, 'freq', { mode: 'freq', games: [{ numbers: [9, 14, 21, 27, 30, 33], hz: 3 }] }, 1765000000000);
  const one = plain(C.freqHistoryCommonStats(C.modeHistoryList(map, 'freq')));
  assert.deepEqual(one.list, [], '한 게임뿐이면 아직 공통이 없다');
  map = C.modeHistoryPut(map, 'freq', { mode: 'freq', games: [{ numbers: [9, 14, 2, 4, 6, 8], hz: 6 }] }, 1765000060000);
  const two = plain(C.freqHistoryCommonStats(C.modeHistoryList(map, 'freq')));
  assert.deepEqual(two.list, [{ n: 9, count: 2 }, { n: 14, count: 2 }], '2회 동률은 번호 오름차순');
});

test('v10 코어: 위원회처럼 게임이 여러 개인 회차도 게임마다 세며, 다른 메뉴 기록은 섞지 않는다', () => {
  let map = C.emptyModeHistory();
  map = C.modeHistoryPut(map, 'freq', {
    mode: 'freq', games: [{ numbers: [6, 1, 2, 3, 4, 5], hz: 3 }, { numbers: [6, 7, 8, 9, 10, 11], hz: 6 }]
  }, 1765000000000);
  map = C.modeHistoryPut(map, 'multi', { mode: 'multi', games: [{ numbers: [6, 12, 13, 14, 15, 16] }] }, 1765000060000);
  const hist = plain(C.freqHistoryCommonStats(C.modeHistoryList(map, 'freq')));
  assert.equal(hist.games, 2, 'freq 2게임만');
  assert.deepEqual(hist.list[0], { n: 6, count: 2 }, '한 회차의 두 게임 모두에 나온 6번은 2회');
});

/* ───────────── 2. 화면 (가짜 DOM) ───────────── */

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

function openApp(storage, search = '?v=10') {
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

test('v10 화면: 🌟 공통 번호가 최근 7줄이 아니라 전체 누적(10회 전부)으로 올라간다', () => {
  const { app, text } = openApp(makeStorage());
  app.state.modeHistory = tenRounds();
  /* 표에는 마지막 한 바퀴(은하×지구·태양 두 줄)만 남아 있어도 공통은 10회 전체를 센다 */
  app.state.freqBoard = {
    cosmic: { key: 'cosmic', hz: 'cosmic', label: '🌍🌌 은하×지구', numbers: [6, 1, 2, 3, 4, 5], count: 1, at: 1 },
    '126.22': { key: '126.22', hz: 126.22, label: '☀️ 태양', numbers: [6, 7, 8, 9, 10, 11], count: 1, at: 2, planet: 'sun', hzLabel: '126.22Hz' }
  };
  app.switchMode('freq');
  const box = text('#freqBoardCommon');
  assert.ok(box.includes('전체 누적 기준'), '머리말이 전체 누적 기준이라고 알린다');
  assert.ok(box.includes('많이 겹친 순서'), '정렬 기준 안내');
  assert.ok(box.includes('10회') && box.includes('10게임'), '몇 회·몇 게임을 합산했는지 보인다');
  assert.ok(box.includes('<b>06</b><i>10회</i>'), '6번이 누적 10회로 1위');
  assert.ok(box.indexOf('06') < box.indexOf('18'), '10회 06 이 3회 18 보다 먼저');
  assert.ok(box.includes('fb-common-chip top'), '최다 번호 금장 강조');
});

test('v10 화면: 공통 칩을 탭하면 고정수에 담기고, 칩은 누적 횟수를 그대로 보여 준다', () => {
  const { app, text } = openApp(makeStorage());
  app.state.modeHistory = tenRounds();
  app.switchMode('freq');
  assert.equal(app.fixCommonNumber(18), true);
  assert.deepEqual(plain(app.state.fixed), [18]);
  const box = text('#freqBoardCommon');
  assert.ok(box.includes('data-fix-common="18"') && box.includes(' fixed'), '담긴 칩 표시');
});

test('v10 화면: 주파수 표 초기화는 표와 freq 누적 기록을 함께 비운다', () => {
  const { app, text, nodes } = openApp(makeStorage());
  app.state.modeHistory = tenRounds();
  app.state.freqBoard = { cosmic: { key: 'cosmic', hz: 'cosmic', label: '🌍🌌 은하×지구', numbers: [6, 1, 2, 3, 4, 5], count: 10, at: 1 } };
  app.switchMode('freq');
  assert.equal(nodes['#accumCard'].hidden, false, '누적 카드가 열려 있다');
  app.resetFreqBoard();
  assert.deepEqual(plain(app.state.freqBoard), {}, '결과표를 비웠다');
  assert.deepEqual(plain(C.modeHistoryList(app.state.modeHistory, 'freq')), [], 'freq 누적 기록도 함께 비웠다');
  assert.ok(!text('#freqBoardCommon').includes('10회'), '공통 번호도 처음부터 다시');
  assert.equal(nodes['#accumCard'].hidden, true, '누적 카드도 닫힌다');
  assert.ok(text('#freqBoardBody').includes('아직 뽑은 주파수가 없습니다'), '빈 표 안내');
});

test('v10 화면: 누적 카드의 초기화로 주파수 기록을 비우면 🌟 공통 번호도 같은 기준으로 다시 그려진다', () => {
  const { app, text } = openApp(makeStorage());
  app.state.modeHistory = tenRounds();
  app.state.freqBoard = {
    cosmic: { key: 'cosmic', hz: 'cosmic', label: '🌍🌌 은하×지구', numbers: [6, 1, 2, 3, 4, 5], count: 1, at: 1 },
    '126.22': { key: '126.22', hz: 126.22, label: '☀️ 태양', numbers: [6, 7, 8, 9, 10, 11], count: 1, at: 2, planet: 'sun', hzLabel: '126.22Hz' }
  };
  app.switchMode('freq');
  assert.ok(text('#freqBoardCommon').includes('10회'), '누적 기준으로는 10회');
  app.resetModeAccum();
  const box = text('#freqBoardCommon');
  assert.ok(!box.includes('주파수 <b>10회</b>'), '누적 기록을 비우면 누적 합산은 사라진다');
  assert.ok(box.includes('표의 주파수 줄 기준'), '남은 표 줄 기준으로 물러난다');
  assert.ok(box.includes('<b>06</b><i>2회</i>'), '표의 두 줄에 나온 6번은 2회');
});

/* ───────────── 3. 배치 (번호판 위) ───────────── */

test('v10 배치: 누적 카드가 발급 결과·주파수 결과표 바로 다음, 번호판 위에 온다', () => {
  const at = (id) => body.indexOf('id="' + id + '"');
  for (const id of ['stageCard', 'freqBoard', 'resultCard', 'committeeCard', 'accumCard', 'padCard', 'aiCard']) {
    assert.ok(at(id) > 0, id + ' 섹션이 있다');
  }
  assert.ok(at('resultCard') < at('accumCard'), '발급 결과 바로 다음이 누적 카드');
  assert.ok(at('freqBoard') < at('accumCard'), '주파수 결과표 다음이 누적 카드');
  assert.ok(at('committeeCard') < at('accumCard'), '위원회 결과표 다음이 누적 카드');
  assert.ok(at('accumCard') < at('padCard'), '누적 카드가 번호판 위');
  assert.ok(at('padCard') < at('aiCard'), '번호판 다음이 AI 해설');
});

test('v10 배치: 표는 최근 한 줄·공통은 전체 누적이라는 안내와 초기화 툴팁이 있다', () => {
  assert.ok(body.includes('최근 한 줄'), '표 해석 안내');
  assert.ok(body.includes('전체 누적'), '공통 번호 해석 안내');
  assert.match(body, /id="btnFreqReset"[^>]*title="[^"]*누적[^"]*"/, '초기화 버튼 툴팁');
  const css = fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'style.css'), 'utf8');
  assert.ok(css.includes('.fb-common-meta'), '합산 메타 스타일');
  assert.ok(css.includes('.fb-hint'), '안내 스타일');
});

/* ───────────── 4. 배포 ───────────── */

test('v10 배포: sw.js 캐시가 v25 로 올라가고 v10 안내가 들어 있다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v39';/);
  assert.match(sw, /v25: '🍀 AI 로또 발급기'가 주파수 메뉴의 '🌟 공통 번호'를 마지막 한 바퀴/);
  assert.match(sw, /v24: '🍀 AI 로또 발급기'가 Gemini 무료 한도\(quota\) 초과를 만나도 멈추지 않습니다/, '이전 버전 이력도 남는다');
});

test('v10 배포: ?v=10 으로 열어도 동작하고 downloads/ai-lotto.html 이 www/lotto/index.html 과 같다', () => {
  const env = openApp(makeStorage(), '?v=10');
  assert.ok(env.app && typeof env.app.switchMode === 'function');
  assert.equal(env.app.state.mode, 'multi');
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('전체 누적 기준 · 많이 겹친 순서'), '배포본에도 누적 안내');
  assert.ok(html.includes('freqHistoryCommonStats'), '배포본에도 누적 합산 함수');
});
