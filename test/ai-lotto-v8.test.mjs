// test/ai-lotto-v8.test.mjs
// 📌 AI 로또 v8 — 메뉴별 누적 중복 순위 + 여섯 번째 🏆 오늘 총통계 탭
//   · 메뉴마다 번호를 1회·2회·3회… 발급해도 앞 회차 번호가 사라지지 않고 누적 기록
//     (lotto_mode_history_v1, 날짜·시각 포함)에 최신 회차가 맨 위로 계속 쌓인다
//   · 발급 결과 아래 「📊 이 메뉴 누적 중복 순위」: 중복 횟수 내림차순 → 번호 오름차순,
//     1회 번호도 남기고 칩을 탭하면 🔒 고정수에 담긴다
//   · 여섯 번째 탭 「🏆 오늘 총통계」: 오늘(로컬 YYYY-MM-DD) 다섯 메뉴 전체 번호를 합산해
//     전체 순위·메뉴별 요약·TOP 6 복사·TOP 5 고정수·오늘 기록 초기화를 제공
//   · 기존 기능(메뉴별 마지막 결과·주파수 결과표·PWA) 보존
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const HTML_PATH = path.join(REPO_ROOT, 'www', 'lotto', 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');

function loadCore() {
  const a = html.indexOf('/* @@LOTTO_CORE_START@@ */');
  const b = html.indexOf('/* @@LOTTO_CORE_END@@ */');
  const coreSrc = html.slice(a, b);
  const drawsJson = html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1];
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout
  });
  ctx.window = ctx;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(drawsJson);
  vm.runInContext(coreSrc, ctx);
  return ctx.window.LottoCore;
}
const C = loadCore();

function loadCoreWithCtx() {
  const a = html.indexOf('/* @@LOTTO_CORE_START@@ */');
  const b = html.indexOf('/* @@LOTTO_CORE_END@@ */');
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout, AbortController
  });
  ctx.window = ctx;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1]);
  vm.runInContext(html.slice(a, b), ctx);
  return { C: ctx.window.LottoCore, ctx };
}
const plain = (v) => JSON.parse(JSON.stringify(v));
const game = (numbers, extra) => Object.assign({ numbers }, extra || {});
const res = (mode, games, extra) => Object.assign({ mode, games: games.map((g) => ({ numbers: g })), fixed: [], excluded: [] }, extra || {});

const DAY = 86400000;
const now = Date.now();
const today = C.localDateKey(now);
const yesterdayTs = now - DAY;
const yesterday = C.localDateKey(yesterdayTs);

/* ───────────── 1. 메뉴별 누적 기록 (코어) ───────────── */

test('v8 누적: 1회·2회·3회 발급해도 앞 회차가 사라지지 않고 최신 회차가 맨 위에 쌓인다', () => {
  let map = C.loadModeHistory();
  assert.deepEqual(Object.keys(map).sort(), ['anomaly', 'committee', 'freq', 'multi', 'pair', 'toad']);
  assert.deepEqual(plain(map.multi), []);

  map = C.modeHistoryPut(map, 'multi', res('multi', [[3, 5, 18, 27, 40, 41]]));
  map = C.modeHistoryPut(map, 'multi', res('multi', [[5, 18, 27, 42, 43, 44]]));
  map = C.modeHistoryPut(map, 'multi', res('multi', [[1, 2, 3, 4, 5, 18]]));

  const list = plain(C.modeHistoryList(map, 'multi'));
  assert.equal(list.length, 3, '세 회차가 모두 남는다');
  assert.deepEqual(list.map((e) => e.no), [3, 2, 1], '최신 회차(3회)가 맨 위, 라벨은 1·2·3회');
  assert.deepEqual(list.map((e) => e.games[0].numbers), [
    [1, 2, 3, 4, 5, 18],
    [5, 18, 27, 42, 43, 44],
    [3, 5, 18, 27, 40, 41]
  ], '1회에 뽑은 3·40·41 도 그대로 남아 있다');
  assert.equal(list[0].date, today, '오늘 날짜가 함께 저장된다');
  assert.ok(list[0].at > 0, '시각(ms)도 함께 남는다');
});

test('v8 누적: 메뉴마다 따로 쌓이고 다른 메뉴 기록과 섞이지 않는다', () => {
  let map = C.loadModeHistory();
  map = C.modeHistoryPut(map, 'multi', res('multi', [[3, 5, 18, 27, 40, 41]]));
  map = C.modeHistoryPut(map, 'anomaly', res('anomaly', [[1, 2, 4, 8, 16, 32]]));
  map = C.modeHistoryPut(map, 'freq', res('freq', [[2, 4, 8, 16, 22, 41]], { games: [{ numbers: [2, 4, 8, 16, 22, 41], hz: 963 }] }));
  assert.equal(C.modeHistoryList(map, 'multi').length, 1);
  assert.equal(C.modeHistoryList(map, 'anomaly').length, 1);
  assert.equal(C.modeHistoryList(map, 'freq').length, 1);
  assert.equal(C.modeHistoryList(C.loadModeHistory(), 'multi').length, 0, '저장 전에는 새로 읽은 map 이 비어 있다');
  const freq = plain(C.modeHistoryList(map, 'freq')[0]);
  assert.equal(freq.games[0].hz, 963, '주파수 값도 회차에 남는다');
});

test('v8 누적: 저장(lotto_mode_history_v1) 후 새로 읽어도 회차·라벨·날짜가 그대로다', () => {
  let map = C.loadModeHistory();
  map = C.modeHistoryPut(map, 'toad', res('toad', [[5, 12, 18, 27, 33, 41]], { fixed: [5], excluded: [1] }), yesterdayTs);
  map = C.modeHistoryPut(map, 'toad', res('toad', [[6, 13, 19, 28, 34, 42]]), now);
  C.saveModeHistory(map);
  const again = C.loadModeHistory();
  const list = plain(C.modeHistoryList(again, 'toad'));
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((e) => e.no), [2, 1]);
  assert.equal(list[1].date, yesterday, '지난 날짜 기록도 남는다');
  assert.equal(list[0].date, today);
  assert.deepEqual(list[1].fixed, [5]);
  assert.deepEqual(list[1].excluded, [1]);
  assert.equal(C.modeHistoryList(again, 'multi').length, 0);
  C.storeRemove(C.MODE_HISTORY_KEY);
});

test('v8 누적: 60회를 넘으면 가장 오래된 회차부터 버리고 최근 60회를 남긴다', () => {
  let map = C.loadModeHistory();
  const nums = [[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12], [13, 14, 15, 16, 17, 18]];
  for (let i = 0; i < C.MODE_HISTORY_MAX + 5; i++) {
    map = C.modeHistoryPut(map, 'multi', res('multi', [nums[i % 3]]));
  }
  const list = C.modeHistoryList(map, 'multi');
  assert.equal(list.length, C.MODE_HISTORY_MAX);
  assert.equal(list[0].no, C.MODE_HISTORY_MAX + 5, '라벨은 계속 올라간다');
  assert.equal(list[list.length - 1].no, 6, '가장 오래된 1~5회는 잘려 나간다');
});

test('v8 누적: 깨진 기록(범위 밖·중복·6개 아님·문자열)은 버리고 1~45 여섯 개만 남긴다', () => {
  C.storeSet(C.MODE_HISTORY_KEY, {
    multi: [
      { at: now, no: 2, games: [{ numbers: [0, 46, 7, 7, 11, 19, 28, 44, 45] }] },
      { at: now, no: 1, games: [{ numbers: [1, 2, 3] }] },
      'broken',
      { at: now, no: 3, games: [] }
    ],
    anomaly: { not: 'array' },
    toad: null
  });
  const map = C.loadModeHistory();
  const list = plain(C.modeHistoryList(map, 'multi'));
  assert.equal(list.length, 1, '정상 회차 한 개만 살아남는다');
  assert.deepEqual(list[0].games[0].numbers, [7, 11, 19, 28, 44, 45], '중복·범위 밖은 걸러진다');
  assert.deepEqual(plain(C.modeHistoryList(map, 'anomaly')), []);
  assert.deepEqual(plain(C.modeHistoryList(map, 'toad')), []);
  C.storeRemove(C.MODE_HISTORY_KEY);
});

/* ───────────── 2. 실시간 중복 순위 ───────────── */

function threeRounds() {
  let map = C.loadModeHistory();
  map = C.modeHistoryPut(map, 'multi', res('multi', [[3, 5, 18, 27, 40, 41]]));
  map = C.modeHistoryPut(map, 'multi', res('multi', [[5, 18, 27, 42, 43, 44]]));
  map = C.modeHistoryPut(map, 'multi', res('multi', [[1, 2, 3, 4, 5, 18]]));
  return map;
}

test('v8 순위: 중복 횟수 내림차순 → 같으면 번호 오름차순, 1회 번호도 뒤에 남는다', () => {
  const map = threeRounds();
  const stats = plain(C.modeDupStats(C.modeHistoryList(map, 'multi')));
  assert.equal(stats.games, 3);
  assert.equal(stats.entries, 3);
  assert.deepEqual(stats.list.slice(0, 4), [
    { n: 5, count: 3 },
    { n: 18, count: 3 },
    { n: 3, count: 2 },
    { n: 27, count: 2 }
  ], '3회 5·18 (번호 오름차순) → 2회 3·27');
  assert.equal(stats.list.length, 12, '한 번이라도 나온 번호 12개가 모두 순위에 들어간다');
  const once = stats.list.filter((d) => d.count === 1).map((d) => d.n);
  assert.deepEqual(once, [1, 2, 4, 40, 41, 42, 43, 44], '1회 번호는 뒤에서 번호 오름차순');
  assert.deepEqual(stats.dupes.map((d) => d.n), [5, 18, 3, 27], '2회 이상만 dupes 로 강조한다');
  for (let i = 1; i < stats.list.length; i++) {
    const a = stats.list[i - 1], b = stats.list[i];
    assert.ok(a.count > b.count || (a.count === b.count && a.n < b.n), '정렬 규칙 위반 ' + JSON.stringify([a, b]));
  }
});

test('v8 위원회: 위원 한 명이 한 게임으로 누적되고 공통 번호가 순위에 오른다', () => {
  let map = C.loadModeHistory();
  map = C.modeHistoryPut(map, 'committee', {
    mode: 'committee', note: '2인 위원회', demo: true,
    members: [
      { index: 1, name: '통계가', numbers: [1, 5, 9, 14, 22, 31] },
      { index: 2, name: '역발상가', numbers: [5, 9, 17, 25, 31, 40] }
    ]
  });
  const entries = C.modeHistoryList(map, 'committee');
  const stats = plain(C.modeDupStats(entries));
  assert.equal(stats.games, 2, '위원 2명 = 2게임');
  assert.deepEqual(stats.list[0], { n: 5, count: 2 });
  assert.deepEqual(stats.dupes.map((d) => d.n), [5, 9, 31], '위원 두 명이 겹친 번호');
  assert.deepEqual(plain(entries[0].games.map((g) => g.by)), ['통계가', '역발상가'], '누가 뽑았는지도 남는다');
});

/* ───────────── 3. 오늘 총통계 (로컬 날짜 필터) ───────────── */

function mixedDay() {
  let map = C.loadModeHistory();
  map = C.modeHistoryPut(map, 'multi', res('multi', [[3, 5, 18, 27, 40, 41]]), now);
  map = C.modeHistoryPut(map, 'multi', res('multi', [[5, 18, 27, 42, 43, 44]]), now);
  map = C.modeHistoryPut(map, 'freq', res('freq', [[5, 18, 27, 31, 32, 33]]), now);
  map = C.modeHistoryPut(map, 'toad', res('toad', [[5, 18, 44, 45, 1, 2]]), now);
  map = C.modeHistoryPut(map, 'anomaly', res('anomaly', [[9, 10, 11, 12, 13, 14]]), yesterdayTs);
  return map;
}

test('v8 총통계: 오늘 다섯 메뉴 전체를 합산하고 어제 기록은 빼고 순위를 매긴다', () => {
  const map = mixedDay();
  const st = plain(C.todayTotalStats(map, today));
  assert.equal(st.date, today);
  assert.equal(st.games, 4, '오늘 게임 4개 (어제 이변번호 1게임 제외)');
  assert.equal(st.entries, 4);
  assert.equal(st.activeMenus, 3, '오늘 뽑은 메뉴는 다중·주파·두꺼비 3개');
  assert.deepEqual(st.list[0], { n: 5, count: 4 }, '5가 4회로 1위');
  assert.deepEqual(st.list[1], { n: 18, count: 4 }, '18도 4회 — 번호 오름차순으로 5 다음');
  assert.deepEqual(st.list[2], { n: 27, count: 3 });
  assert.ok(!st.counts[9] && !st.counts[10], '어제 이변번호 번호는 오늘 통계에 없다');
  assert.deepEqual(st.byNumber[5], ['multi', 'freq', 'toad'], '5가 나온 메뉴들');
  assert.equal(st.modes.multi.games, 2);
  assert.equal(st.modes.multi.entries, 2);
  assert.equal(st.modes.freq.games, 1);
  assert.equal(st.modes.anomaly, undefined, '오늘 기록 없는 메뉴는 요약에 넣지 않는다');
  assert.deepEqual(plain(C.topRankedNumbers(st, 6)), [5, 18, 27, 44, 1, 2]);
  assert.equal(C.formatTopNumbers(st, 6), '05, 18, 27, 44, 01, 02');
});

test('v8 총통계: 날짜를 넘기면(내일) 오늘 기록은 0이 되고 어제 기록은 남는다', () => {
  const map = mixedDay();
  const tomorrow = C.localDateKey(now + DAY);
  const next = plain(C.todayTotalStats(map, tomorrow));
  assert.equal(next.games, 0);
  assert.deepEqual(next.list, []);
  assert.equal(C.modeHistoryList(map, 'anomaly').length, 1, '메뉴 누적 기록은 그대로');
  const yst = plain(C.todayTotalStats(map, yesterday));
  assert.equal(yst.games, 1, '어제는 이변번호 1게임만');
  assert.deepEqual(yst.list[0], { n: 9, count: 1 });
});

test('v8 초기화: 오늘 기록만 지우고 지난 날짜 기록은 남긴다', () => {
  const map = mixedDay();
  const after = C.modeHistoryClearDate(map, today);
  assert.equal(C.modeHistoryList(after, 'multi').length, 0);
  assert.equal(C.modeHistoryList(after, 'anomaly').length, 1, '어제 이변번호 기록 유지');
  assert.equal(C.todayTotalStats(after, today).games, 0);
  assert.equal(C.todayTotalStats(after, yesterday).games, 1);
});

test('v8 초기화: 메뉴별 초기화는 그 메뉴만 비운다', () => {
  const map = mixedDay();
  const after = C.modeHistoryClearMode(map, 'freq');
  assert.equal(C.modeHistoryList(after, 'freq').length, 0);
  assert.equal(C.modeHistoryList(after, 'multi').length, 2);
  assert.equal(C.modeHistoryList(after, 'toad').length, 1);
});

test('v8 메뉴: 마지막 탭 ⭐ 내 관심표는 추첨 엔진과 분리되어 준비돼 있다 (v11 이름 변경 · v24 5엔진)', () => {
  assert.equal(C.MODES.length, 5, '메뉴는 5개 (v24 다중통계·이변번호·1:1 공명·공명 백테스트·AI 위원회)');
  assert.equal(C.TABS.length, 6, '화면 탭은 6개');
  assert.equal(C.TABS[5].id, 'total');
  assert.equal(C.TABS[5].emoji, '⭐');
  assert.equal(C.TABS[5].name, '내 관심표');
  assert.equal(C.MODE_RESULT_MODES.indexOf('total'), -1, 'total 은 발급 결과 저장 대상이 아니다');
  assert.equal(C.modeShort('multi'), '다중');
  assert.equal(C.modeShort('freq'), '주파');
  assert.equal(C.modeShort('toad'), '두꺼비');
});

/* ───────────── 4. 화면 동작 (가짜 DOM 으로 실제 app.js 실행) ───────────── */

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
    this.style = { webkitTextSecurity: "" };   /* 크롬처럼 -webkit-text-security 지원 */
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

function openApp(storage, search = '?v=8') {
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

test('v8 화면: 발급 결과 아래에 이 메뉴 누적 중복 순위와 1·2·3회 기록이 보인다', () => {
  const { app, text, nodes } = openApp(makeStorage());
  [[3, 5, 18, 27, 40, 41], [5, 18, 27, 42, 43, 44], [1, 2, 3, 4, 5, 18]].forEach((nums) => {
    app.rememberModeHistory({ mode: 'multi', games: [{ numbers: nums }], fixed: [], excluded: [] });
  });
  app.switchMode('multi');
  assert.equal(nodes['#accumCard'].hidden, false, '누적 기록이 있으면 카드가 열린다');
  const chips = text('#accChips');
  assert.ok(chips.includes('📊') || chips.includes('05'), '칩 영역');
  assert.ok(chips.includes('>05<') && chips.includes('3회'), '05 (3회) 칩');
  assert.ok(chips.indexOf('05') < chips.indexOf('18'), '3회 05 가 먼저, 그다음 18');
  assert.ok(chips.indexOf('18') < chips.indexOf('27'), '1회짜리 27 은 뒤');
  assert.ok(chips.includes('acc-chip dup'), '2회 이상 강조 클래스');
  assert.ok(chips.includes('acc-chip once'), '1회 구분 클래스');
  const list = text('#accList');
  assert.ok(list.indexOf('3회') < list.indexOf('2회'), '최신 3회가 맨 위');
  assert.ok(list.indexOf('2회') < list.indexOf('1회'));
  assert.ok(list.includes('>40<') && list.includes('>41<'), '1회 때 뽑은 번호도 사라지지 않는다');
  assert.ok(list.includes('누적 기록'), '누적 기록 리스트 머리말');
});

test('v8 화면: 순위 칩·오늘 순위를 탭하면 🔒 고정수에 담긴다 (기존 UX와 동일)', () => {
  const { app, text } = openApp(makeStorage());
  app.rememberModeHistory({ mode: 'multi', games: [{ numbers: [3, 5, 18, 27, 40, 41] }], fixed: [], excluded: [] });
  app.switchMode('multi');
  assert.equal(app.pinNumber(18), true);
  assert.deepEqual(plain(app.state.fixed), [18]);
  assert.ok(text('#accChips').includes(' fixed'), '담긴 칩 표시');
  assert.equal(app.pinNumber(18), false, '이미 담긴 번호는 다시 담지 않는다');
  assert.ok(text('#fixedChip').includes('18'), '번호판 고정수 칩에도 반영');
});

test('v8 화면: 다른 메뉴로 가면 그 메뉴의 누적 기록만 보인다', () => {
  const { app, text, nodes } = openApp(makeStorage());
  app.rememberModeHistory({ mode: 'multi', games: [{ numbers: [3, 5, 18, 27, 40, 41] }], fixed: [], excluded: [] });
  app.switchMode('anomaly');
  assert.equal(nodes['#accumCard'].hidden, true, '한 번도 안 뽑은 메뉴는 누적 카드가 없다');
  app.rememberModeHistory({ mode: 'anomaly', games: [{ numbers: [1, 2, 4, 8, 16, 32] }], fixed: [], excluded: [] });
  app.switchMode('anomaly');
  assert.equal(nodes['#accumCard'].hidden, false);
  assert.ok(text('#accList').includes('>32<'));
  assert.ok(!text('#accList').includes('>3<'), '다중통계 기록이 섞이지 않는다');
});

test('v8 화면: 여섯 번째 🏆 오늘 총통계 탭이 무대·번호판을 숨기고 전체 순위를 보여 준다', () => {
  const { app, text, nodes } = openApp(makeStorage());
  app.rememberModeHistory({ mode: 'multi', games: [{ numbers: [3, 5, 18, 27, 40, 41] }], fixed: [], excluded: [] });
  app.rememberModeHistory({ mode: 'multi', games: [{ numbers: [5, 18, 27, 42, 43, 44] }], fixed: [], excluded: [] });
  app.rememberModeHistory({ mode: 'freq', games: [{ numbers: [5, 18, 27, 31, 32, 33], hz: 369 }], fixed: [], excluded: [] });
  app.rememberModeHistory({ mode: 'toad', games: [{ numbers: [5, 18, 44, 45, 1, 2] }], fixed: [], excluded: [] });
  app.switchMode('total');
  assert.equal(app.state.mode, 'total');
  assert.equal(nodes['#totalCard'].hidden, false, '총통계 카드가 열린다');
  assert.equal(nodes['#stageCard'].hidden, true, '무대 숨김');
  assert.equal(nodes['#padCard'].hidden, true, '번호판 숨김');
  assert.equal(nodes['#bottomBar'].hidden, true, '번호 발급 바 숨김');
  assert.equal(nodes['#resultCard'].hidden, true);
  assert.equal(nodes['#accumCard'].hidden, true);

  const sum = text('#totalSummary');
  assert.ok(sum.includes('>4<'), '오늘 발급 4회');
  assert.ok(sum.includes('오늘 발급') && sum.includes('총 게임') && sum.includes('참여 메뉴'));

  const rank = text('#totalRank');
  assert.ok(rank.includes('오늘 전체 최다 중복 순위'));
  assert.ok(rank.indexOf('>1<') < rank.indexOf('>2<'), '1위부터 순서대로');
  assert.ok(rank.includes('4회'), '5·18 이 4회');
  assert.ok(rank.includes('다중·주파·두꺼비'), '어떤 메뉴들에서 뽑혔는지 표시');
  assert.ok(rank.includes('rank-row top'), '1위 금장 강조');
  assert.ok(rank.includes('>45<'), '한 번만 나온 번호도 전체 순위에 남는다');

  const modes = text('#totalModes');
  assert.ok(modes.includes('메뉴별 오늘 요약'));
  assert.ok(modes.includes('2회 · 2게임'), '다중통계 오늘 2회·2게임');
  assert.ok(modes.includes('오늘 기록 없음'), '이변번호·위원회는 기록 없음');

  assert.ok(text('#totalTopBalls').includes('최다 출현 TOP 6'));
  assert.equal(nodes['#btnTotalCopyTop'].disabled, false);
  assert.equal(nodes['#btnTotalReset'].disabled, false);
});

test('v8 화면: 오늘 기록이 없으면 총통계는 안내만, 버튼은 잠긴다', () => {
  const { app, text, nodes } = openApp(makeStorage());
  app.switchMode('total');
  assert.ok(text('#totalRank').includes('오늘은 아직 뽑은 번호가 없어요'));
  assert.equal(nodes['#btnTotalCopyTop'].disabled, true);
  assert.equal(nodes['#btnTotalFixTop'].disabled, true);
  assert.equal(nodes['#btnTotalReset'].disabled, true);
});

test('v8 화면: 🔒 TOP 5 고정수 넣기와 🗑️ 오늘 기록 초기화가 동작한다', () => {
  const { app, text, nodes } = openApp(makeStorage());
  app.rememberModeHistory({ mode: 'multi', games: [{ numbers: [5, 18, 27, 40, 41, 44] }], fixed: [], excluded: [] });
  app.rememberModeHistory({ mode: 'toad', games: [{ numbers: [5, 18, 44, 45, 1, 2] }], fixed: [], excluded: [] });
  app.switchMode('total');
  app.fixTotalTop();
  assert.deepEqual(plain(app.state.fixed), [1, 2, 5, 18, 44], '오늘 순위 TOP 5가 고정수로');
  assert.ok(text('#totalRank').includes(' fixed'), '순위 행에 고정 표시');

  app.resetToday();
  assert.deepEqual(plain(app.state.modeHistory.multi), [], '오늘 기록 초기화');
  assert.deepEqual(plain(app.state.modeHistory.toad), []);
  assert.ok(text('#totalRank').includes('오늘은 아직 뽑은 번호가 없어요'));
  assert.equal(nodes['#btnTotalReset'].disabled, true);
  app.switchMode('multi');
  assert.equal(nodes['#accumCard'].hidden, true, '초기화 뒤 메뉴 누적 카드도 비었다');
});

test('v8 화면: 앱을 새로 열어도 누적 기록이 남아 순위·총통계가 그대로다', () => {
  const store = makeStorage();
  const first = openApp(store);
  first.app.rememberModeHistory({ mode: 'multi', games: [{ numbers: [3, 5, 18, 27, 40, 41] }], fixed: [], excluded: [] });
  first.app.rememberModeHistory({ mode: 'multi', games: [{ numbers: [5, 18, 27, 42, 43, 44] }], fixed: [], excluded: [] });
  assert.ok(store._map.has(C.MODE_HISTORY_KEY));

  const second = openApp(store);
  assert.equal(second.app.state.modeHistory.multi.length, 2);
  second.app.switchMode('multi');
  assert.ok(second.text('#accChips').includes('>18<'));
  assert.ok(second.text('#accList').includes('>41<'));
  second.app.switchMode('total');
  assert.ok(second.text('#totalRank').includes('4회') === false, '2회·3회만 나온 번호에는 4회가 없다');
  assert.ok(second.text('#totalSummary').includes('>2<'), '새로 열어도 오늘 발급 2회');
});

test('v8 화면: 두꺼비는 응가로 번호가 공개된 뒤에 누적 기록에 쌓인다 (스포일러 방지)', () => {
  assert.ok(/var revealToad = function \(\) \{[\s\S]{0,160}?rememberModeHistory\(res\)/.test(html),
    'revealToad 안에서만 누적 기록에 넣는다');
  assert.ok(html.includes('if (res.mode !== "toad") rememberModeHistory(res);'), '두꺼비가 아닌 모드는 바로 쌓는다');
});

/* ───────────── 4. Groq·OpenRouter 빈 답변(추론 모델) 보강 ───────────── */

function stubFetch(ctx, responses) {
  const calls = [];
  ctx.fetch = (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, model: body.model, max_tokens: body.max_tokens });
    const next = responses.shift() || { content: '기본 답변', reasoning: '' };
    const data = {
      choices: [{ message: { content: next.content, reasoning_content: next.reasoning }, finish_reason: 'stop' }]
    };
    return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(data)) });
  };
  return calls;
}

test('v8 AI 보강: content가 비면 reasoning_content를 해설로 쓴다', () => {
  assert.equal(C.extractAIText('groq', { choices: [{ message: { content: '', reasoning_content: '추론으로 만든 답' } }] }), '추론으로 만든 답');
  assert.equal(C.extractAIText('openrouter', { choices: [{ message: { content: '', reasoning: '리즈닝 답' } }] }), '리즈닝 답');
  assert.equal(C.extractAIText('groq', { choices: [{ message: { content: '정상 답' } }] }), '정상 답', 'content가 있으면 그대로');
  assert.equal(C.extractAIText('groq', { choices: [{ message: { content: '' } }] }), '');
});

test('v8 AI 보강: Groq·OpenRouter 요청은 max_tokens 를 1000 이상으로 넉넉히 준다', () => {
  assert.ok(C.providerRequest('groq', 'openai/gpt-oss-20b', 'k', 'p', 520).init.body.includes('"max_tokens":1200'));
  assert.ok(C.providerRequest('openrouter', 'openrouter/auto', 'k', 'p', 620).init.body.includes('"max_tokens":1200'));
  assert.ok(C.providerRequest('groq', 'openai/gpt-oss-20b', 'k', 'p', 2000).init.body.includes('"max_tokens":2000'), '이미 큰 값은 그대로');
  assert.ok(C.providerRequest('gemini', 'gemini-3.6-flash', 'k', 'p', 520).init.body.includes('520'));
});

test('v8 AI 보강: 빈 답변이면 비추론 빠른 모델로 자동 재시도해 답을 살린다', async () => {
  const env = loadCoreWithCtx();
  const calls = stubFetch(env.ctx, [
    { content: '', reasoning: '' },
    { content: '두 번째 모델이 준 해설입니다' }
  ]);
  const out = await env.C.callAI('groq', 'gsk_test_key', 'openai/gpt-oss-20b', '질문', { maxTokens: 520 });
  assert.equal(out.text, '두 번째 모델이 준 해설입니다');
  assert.equal(out.model, 'llama-3.1-8b-instant', '비추론 모델로 자동 우회');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].model, 'openai/gpt-oss-20b');
  assert.equal(calls[1].model, 'llama-3.1-8b-instant');
  assert.ok(calls.every((c) => c.max_tokens >= 1000), '두 호출 모두 max_tokens 넉넉');
});

test('v8 AI 보강: 추론(reasoning)만 온 응답은 그대로 쓰고 재시도하지 않는다', async () => {
  const env = loadCoreWithCtx();
  const calls = stubFetch(env.ctx, [{ content: '', reasoning: '추론으로 만든 해설' }]);
  const out = await env.C.callAI('openrouter', 'sk-or-test', 'openrouter/auto', '질문', {});
  assert.equal(out.text, '추론으로 만든 해설');
  assert.equal(calls.length, 1, '빈 답변이 아니면 우회하지 않는다');
});

test('v8 AI 보강: 끝까지 빈 답변이면 “연결 실패”로 뭉개지 않고 빈 답변 오류를 그대로 알린다', async () => {
  const env = loadCoreWithCtx();
  stubFetch(env.ctx, [
    { content: '', reasoning: '' }, { content: '', reasoning: '' },
    { content: '', reasoning: '' }, { content: '', reasoning: '' }
  ]);
  let err = null;
  try { await env.C.callAI('openrouter', 'sk-or-test', 'openrouter/auto', '질문', {}); } catch (e) { err = e; }
  assert.ok(err, '실패해야 한다');
  assert.ok(err.message.includes('AI가 빈 답변을 보냈습니다'), '실제 원인: ' + err.message);
  assert.ok(!err.message.includes('연결 실패'), '연결 실패로 오해되지 않는다');
  assert.equal(err.empty, true);
});

test('v8 AI 보강: 키 앞뒤 공백·줄바꿈·Bearer 는 저장·호출 때 자동 제거된다', async () => {
  assert.equal(C.cleanKeyText('  gsk_abc123\n'), 'gsk_abc123');
  assert.equal(C.cleanKeyText('Bearer gsk_abc123 '), 'gsk_abc123');
  assert.equal(C.cleanApiKey('\n sk-or-v1-xyz \t'), 'sk-or-v1-xyz');
  C.saveKeys({ selected: 'groq', providers: { groq: { key: '  gsk_trim_me\n', model: 'openai/gpt-oss-20b' } } });
  const loaded = C.loadKeys();
  assert.equal(loaded.providers.groq.key, 'gsk_trim_me', '저장할 때 공백·줄바꿈 제거');
  const env = loadCoreWithCtx();
  const calls = stubFetch(env.ctx, [{ content: 'ok' }]);
  await env.C.callAI('groq', '  gsk_call_me  ', 'llama-3.1-8b-instant', '질문', {});
  assert.equal(calls.length, 1);
  C.storeRemove(C.KEYS_KEY);
});

/* ───────────── 5. 위원회 슬롯 키 전달 — 'API key not valid' 수정 ───────────── */

test('v8 위원회 키: 슬롯 키가 앞뒤 공백·줄바꿈·Bearer 없이 위원에게 전달된다', () => {
  C.storeRemove(C.COMMITTEE_KEY);
  const comm = C.loadCommittee();
  comm.slots[0].key = '  Bearer AIzaSyTESTKEY123\n';
  C.saveCommittee(comm);
  const loaded = C.loadCommittee();
  assert.equal(loaded.slots[0].key, 'AIzaSyTESTKEY123', '저장할 때 다듬는다');
  const members = C.committeeMembers(loaded, {});
  assert.equal(members.length, 1);
  assert.equal(members[0].key, 'AIzaSyTESTKEY123', '위원에게도 다듬은 키');
  assert.equal(members[0].provider, 'gemini');
  assert.equal(members[0].model, 'gemini-2.5-flash-lite', '해설과 같은 기본 모델');
  C.storeRemove(C.COMMITTEE_KEY);
});

test('v8 위원회 키: 다른 제공사 키를 잘못된 슬롯에 넣으면 콕 집어 알려 준다', () => {
  assert.ok(C.keyShapeIssue('gemini', 'gsk_abcdef123456').includes('Groq 키'), 'Gemini 슬롯에 Groq 키');
  assert.ok(C.keyShapeIssue('gemini', 'sk-or-v1-abcdef').includes('OpenRouter 키'));
  assert.ok(C.keyShapeIssue('openrouter', 'AIzaSyABCDEF').includes('Gemini 키'));
  assert.ok(C.keyShapeIssue('chatgpt', 'sk-or-v1-abc').includes('OpenRouter 키'), 'sk- 겹침에서도 구체적인 쪽');
  assert.equal(C.keyShapeIssue('gemini', 'AIzaSyABCDEF123456'), '');
  assert.equal(C.keyShapeIssue('groq', 'gsk_abcdef'), '');
  assert.equal(C.keyShapeIssue('openrouter', 'sk-or-v1-abcdef'), '');
  assert.ok(C.keyShapeIssue('gemini', '••••••••').includes('가려진'));
  assert.ok(C.keyShapeIssue('groq', 'gsk_abc def').includes('공백'));
});

test('v8 위원회 키: 엉뚱한 키면 API를 부르지 않고 이유를 남긴다', async () => {
  const env = loadCoreWithCtx();
  let calls = 0;
  env.ctx.fetch = () => { calls++; return Promise.reject(new Error('should not be called')); };
  C.storeRemove(C.COMMITTEE_KEY);
  const comm = C.loadCommittee();
  comm.slots[0].key = 'gsk_wrongprovider';
  comm.slots[1].key = '';
  const r = await env.C.runCommittee({ stats: env.C.defaultStats(), committee: comm, demo: false, seed: 'k1' });
  assert.equal(calls, 0, '잘못된 키로 API를 부르지 않는다');
  assert.equal(r.members.length, 1);
  assert.equal(r.members[0].ai, false);
  assert.ok(r.members[0].note.includes('Groq 키'), '이유: ' + r.members[0].note);
  assert.ok(r.members[0].note.includes('Gemini 슬롯'));
  C.storeRemove(C.COMMITTEE_KEY);
});

test('v8 위원회 키: 올바른 Gemini 키는 해설과 같은 URL·모델로 호출된다', async () => {
  const env = loadCoreWithCtx();
  const calls = [];
  env.ctx.fetch = (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return Promise.resolve({
      ok: true, status: 200,
      text: () => Promise.resolve(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"numbers":[3,7,11,19,28,44],"reason":"통계 상위"}' }] } }] }))
    });
  };
  C.storeRemove(C.COMMITTEE_KEY);
  const comm = C.loadCommittee();
  comm.slots[0].key = '  AIzaSyREALKEY  ';
  const r = await env.C.runCommittee({ stats: env.C.defaultStats(), committee: comm, demo: false, seed: 'k2' });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=AIzaSyREALKEY'), calls[0].url);
  assert.ok(!calls[0].url.includes('%20') && !calls[0].url.includes(' '), '공백이 URL 에 섞이지 않는다');
  assert.equal(r.members[0].ai, true);
  assert.deepEqual(plain(r.members[0].numbers), [3, 7, 11, 19, 28, 44]);
  C.storeRemove(C.COMMITTEE_KEY);
});

test('v8 위원회 키: Groq 위원은 max_tokens 1000 이상으로 부르고, 빈 답변이면 대체 모델로 재시도한다', async () => {
  const env = loadCoreWithCtx();
  const calls = [];
  env.ctx.fetch = (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const empty = calls.length === 1;
    return Promise.resolve({
      ok: true, status: 200,
      text: () => Promise.resolve(JSON.stringify({ choices: [{ message: { content: empty ? '' : '{"numbers":[1,2,3,4,5,6],"reason":"ok"}' } }] }))
    });
  };
  C.storeRemove(C.COMMITTEE_KEY);
  const comm = C.loadCommittee();
  comm.slots[3].key = 'gsk_realgroqkey';
  await env.C.runCommittee({ stats: env.C.defaultStats(), committee: comm, demo: false, seed: 'k3' });
  assert.ok(calls.length >= 2, '빈 답변 뒤 대체 모델 재시도');
  assert.ok(calls.every((b) => b.max_tokens >= 1000), 'Groq 는 max_tokens 1000 이상');
  assert.equal(calls[0].model, 'openai/gpt-oss-20b');
  assert.notEqual(calls[1].model, calls[0].model, '다른(비추론) 모델로 재시도');
  C.storeRemove(C.COMMITTEE_KEY);
});

test('v8 위원회 키: “API key not valid”는 슬롯 번호까지 붙여 친절하게 알려 준다', () => {
  const msg = C.friendlyAIError({ providerLabel: 'Gemini', slot: 1 }, 'API key not valid. Please pass a valid API key.');
  assert.ok(msg.includes('1번 슬롯'), msg);
  assert.ok(msg.includes('다시 복사해 붙여넣어'), msg);
  assert.equal(C.friendlyAIError({ providerLabel: 'Gemini', slot: 1 }, 'quota'), 'quota');
});

/* ───────────── 6. 메뉴별 AI 해설 (lotto_mode_ai_v1) ───────────── */

function stubAI(ctx) {
  const calls = [];
  ctx.window.LottoCore.callAI = (providerId, key, model, prompt) => {
    calls.push({ providerId, key, model, prompt });
    return Promise.resolve({ text: '모의 AI 해설 ' + calls.length, model: 'mock-1' });
  };
  return calls;
}
const flush = () => new Promise((r) => setTimeout(r, 25));

function withKey(app) {
  app.state.keys.selected = 'gemini';
  app.state.keys.providers.gemini.key = 'test-key-123';
}

test('v8 AI: 해설은 메뉴별로 따로 저장되고 서로 섞이지 않는다 (코어)', () => {
  let map = C.loadModeAI();
  assert.deepEqual(Object.keys(map).sort(), ['anomaly', 'committee', 'freq', 'multi', 'pair', 'toad', 'total']);
  map = C.modeAIPut(map, 'freq', '주파수 해설', 'Gemini · g');
  map = C.modeAIPut(map, 'toad', '두꺼비 해설', 'Claude · c');
  assert.equal(C.modeAIGet(map, 'freq').text, '주파수 해설');
  assert.equal(C.modeAIGet(map, 'toad').text, '두꺼비 해설');
  assert.equal(C.modeAIGet(map, 'multi'), null);
  assert.equal(C.modeAIGet(map, 'total'), null);
  C.saveModeAI(map);
  const again = C.loadModeAI();
  assert.equal(C.modeAIGet(again, 'toad').meta, 'Claude · c');
  assert.equal(C.modeAIGet(again, 'freq').text, '주파수 해설');
  const cleared = C.modeAIClear(again, 'toad');
  assert.equal(C.modeAIGet(cleared, 'toad'), null);
  assert.equal(C.modeAIGet(cleared, 'freq').text, '주파수 해설', '다른 메뉴 해설은 남는다');
  C.storeRemove(C.MODE_AI_KEY);
});

test('v8 AI: 해설 프롬프트에 그 메뉴의 번호·Hz·누적 순위만 들어간다 (코어)', () => {
  const map = threeRounds();
  const dup = C.modeDupStats(C.modeHistoryList(map, 'multi'));
  const prompt = C.aiPrompt({
    mode: 'multi', numbers: [3, 5, 18, 27, 40, 41], fixed: [3], excluded: [],
    dup: dup.list.slice(0, 8), dupGames: dup.games, dupEntries: dup.entries,
    statsLine: '테스트 데이터'
  });
  assert.ok(prompt.includes('- 모드: 🌌 다중통계'));
  assert.ok(prompt.includes('- 이번 번호: 3, 5, 18, 27, 40, 41'));
  assert.ok(prompt.includes('05(3회)') && prompt.includes('18(3회)'), '누적 중복 순위가 프롬프트에 들어간다');
  assert.ok(prompt.includes('바로 이 메뉴에서 방금 뽑은 번호만 해설한다'), '다른 메뉴 언급 금지 지시');

  const freq = C.aiPrompt({ mode: 'freq', numbers: [2, 4, 8, 16, 22, 41], hz: 963 });
  assert.ok(freq.includes('- 모드: 〰️ 주파수'));
  assert.ok(freq.includes('- 공명 주파수: 963Hz'));
  assert.ok(!freq.includes('3, 5, 18, 27, 40, 41'), '다중통계 번호가 섞이지 않는다');
});

test('v8 AI 총평: 오늘 전체 순위·메뉴별 요약 프롬프트를 만든다 (코어)', () => {
  const st = C.todayTotalStats(mixedDay(), today);
  const rank = st.list.slice(0, 10).map((d) => ({ n: d.n, count: d.count, modes: st.byNumber[d.n].map((m) => C.modeShort(m)) }));
  const menus = C.MODE_RESULT_MODES.filter((id) => st.modes[id]).map((id) => ({ label: C.MODE_SHORT[id], entries: st.modes[id].entries, games: st.modes[id].games, top: st.modes[id].list[0] }));
  const prompt = C.aiPrompt({ mode: 'total', date: st.date, entries: st.entries, games: st.games, rank, menus });
  assert.ok(prompt.includes('🏆 오늘 총통계'));
  assert.ok(prompt.includes('오늘 발급 4회 · 총 4게임'));
  assert.ok(prompt.includes('05(4회 · 다중·주파·두꺼비)'), '번호별 메뉴 출처까지 전달');
  assert.ok(prompt.includes('다중 2회·2게임'));
});

test('v8 AI 화면: 두꺼비 해설 → 주파수 탭에서 해설을 누르면 주파수 번호로 요청이 간다', async () => {
  const env = openApp(makeStorage());
  const app = env.app;
  withKey(app);
  const calls = stubAI(env.ctx);
  app.rememberModeResult({ mode: 'toad', games: [{ numbers: [5, 12, 18, 27, 33, 41] }], fixed: [], excluded: [] });
  app.rememberModeResult({ mode: 'freq', games: [{ numbers: [2, 4, 8, 16, 22, 41], hz: 963 }], fixed: [], excluded: [] });

  app.switchMode('toad');
  app.askAI(false);
  await flush();
  assert.equal(calls.length, 1);
  assert.ok(calls[0].prompt.includes('- 모드: 🐸 황금두꺼비'), '두꺼비 요청');
  assert.ok(calls[0].prompt.includes('5, 12, 18, 27, 33, 41'));

  app.switchMode('freq');
  assert.ok(env.text('#aiBody').includes('AI 해설 받기'), '주파수 탭에는 두꺼비 해설이 안 보인다');
  assert.ok(!env.text('#aiBody').includes('모의 AI 해설 1'));
  app.askAI(false);
  await flush();
  assert.equal(calls.length, 2);
  assert.ok(calls[1].prompt.includes('- 모드: 〰️ 주파수'), '주파수 탭은 주파수로 요청');
  assert.ok(calls[1].prompt.includes('2, 4, 8, 16, 22, 41'));
  assert.ok(calls[1].prompt.includes('963Hz'));
  assert.ok(!calls[1].prompt.includes('5, 12, 18, 27, 33, 41'), '두꺼비 번호로 해설하지 않는다');
  assert.equal(app.state.modeAI.toad.text, '모의 AI 해설 1');
  assert.equal(app.state.modeAI.freq.text, '모의 AI 해설 2');

  app.switchMode('toad');
  assert.ok(env.text('#aiBody').includes('모의 AI 해설 1'), '두꺼비 탭으로 돌아오면 두꺼비 해설');
  assert.ok(!env.text('#aiBody').includes('모의 AI 해설 2'));
  app.switchMode('freq');
  assert.ok(env.text('#aiBody').includes('모의 AI 해설 2'));
  assert.ok(!env.text('#aiBody').includes('모의 AI 해설 1'));
});

test('v8 AI 화면: 번호를 뽑지 않은 메뉴에서는 다른 메뉴 번호로 해설하지 않고 안내만 한다', async () => {
  const env = openApp(makeStorage());
  const app = env.app;
  withKey(app);
  const calls = stubAI(env.ctx);
  app.rememberModeResult({ mode: 'multi', games: [{ numbers: [3, 5, 18, 27, 40, 41] }], fixed: [], excluded: [] });
  app.switchMode('anomaly');
  app.askAI(false);
  await flush();
  assert.equal(calls.length, 0, 'AI 호출 없음');
  assert.ok(env.text('#aiBody').includes('이 메뉴에서 번호를 발급하면'), '안내 문구');
  assert.equal(env.nodes['#aiActions'].hidden, true, '해설 버튼도 숨김');
});

test('v8 AI 화면: 새 번호를 발급하면 그 메뉴의 옛 해설은 지워진다', () => {
  const env = openApp(makeStorage());
  const app = env.app;
  app.rememberModeResult({ mode: 'multi', games: [{ numbers: [3, 5, 18, 27, 40, 41] }], fixed: [], excluded: [] });
  app.state.modeAI = C.modeAIPut(app.state.modeAI, 'multi', '옛 번호 해설', 'Gemini · g');
  C.saveModeAI(app.state.modeAI);
  app.switchMode('multi');
  assert.ok(env.text('#aiBody').includes('옛 번호 해설'));
  app.rememberModeHistory({ mode: 'multi', games: [{ numbers: [1, 2, 3, 4, 5, 6] }], fixed: [], excluded: [] });
  app.clearModeAI('multi');
  app.switchMode('multi');
  assert.ok(!env.text('#aiBody').includes('옛 번호 해설'), '새 발급 뒤에는 옛 해설을 보여 주지 않는다');
});

test('v8 AI 화면: 🏆 오늘 총통계 탭의 AI 총평이 오늘 전체 기록으로 요청된다', async () => {
  const env = openApp(makeStorage());
  const app = env.app;
  withKey(app);
  const calls = stubAI(env.ctx);
  app.rememberModeHistory({ mode: 'multi', games: [{ numbers: [3, 5, 18, 27, 40, 41] }], fixed: [], excluded: [] });
  app.rememberModeHistory({ mode: 'toad', games: [{ numbers: [5, 18, 27, 42, 43, 44] }], fixed: [], excluded: [] });
  app.switchMode('total');
  assert.equal(env.nodes['#btnTotalAI'].disabled, false);
  app.askTotalAI(false);
  await flush();
  assert.equal(calls.length, 1);
  assert.ok(calls[0].prompt.includes('🏆 오늘 총통계'));
  assert.ok(calls[0].prompt.includes('05(2회') || calls[0].prompt.includes('(2회'), '오늘 순위가 프롬프트에');
  assert.ok(calls[0].prompt.includes('다중 1회·1게임'));
  assert.equal(app.state.modeAI.total.text, '모의 AI 해설 1');
  assert.ok(env.text('#totalAiBody').includes('모의 AI 해설 1'), '총평이 화면에 보인다');
  app.resetToday();
  assert.equal(env.text('#totalAiBody').includes('모의 AI 해설 1'), false, '오늘 기록을 지우면 총평도 지운다');
  assert.equal(env.nodes['#btnTotalAI'].disabled, true);
});

/* ───────────── 7. 키 입력칸 보호 (비밀번호 관리자 오인·마스킹 덮어쓰기) ───────────── */

test('v8 키 칸: API 키 입력은 비밀번호 입력이 아니라 전용 칸으로 그린다', () => {
  const env = openApp(makeStorage());
  env.app.openSettings();
  const sheet = env.text('#sheetBody');
  assert.ok(sheet.includes('class="secret-input"'), '전용 칸 클래스');
  assert.ok(sheet.includes('data-lpignore="true"'), 'LastPass 등 무시');
  assert.ok(sheet.includes('data-1p-ignore="true"') || sheet.includes('data-form-type="other"'), '비밀번호 관리자 오인 방지');
  assert.ok(/type="text"[^>]*class="secret-input"/.test(sheet), '키 칸은 텍스트 타입 + 글자 가리기');
  assert.ok(sheet.includes('autocomplete="off"'), '자동완성 끔');
  const css = fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'style.css'), 'utf8');
  assert.ok(css.includes('-webkit-text-security: disc'), '글자는 가려 보인다');
});

test('v8 키 칸: 가려진(•••) 값은 저장하지 않고, 앞뒤 공백·줄바꿈은 다듬어 저장한다', () => {
  const env = openApp(makeStorage());
  assert.equal(env.app.isMaskedValue('••••••'), true);
  assert.equal(env.app.readSecretInput({ value: '••••••••' }), null, '마스킹 값은 무시');
  assert.equal(env.app.readSecretInput({ value: '  AIzaSyABC123\n' }), 'AIzaSyABC123');
  assert.equal(env.app.readSecretInput({ value: 'Bearer AIzaSyABC123' }), 'AIzaSyABC123');
  assert.ok(html.includes('var v = readSecretInput(inp);'), '저장 핸들러가 마스킹을 거른다');
  assert.ok(html.includes('if (v === null) return;'), '가려진 값이면 기존 키를 지키다');
});

/* ───────────── 8. 보존 · 배포 ───────────── */

test('v8 보존: 메뉴별 마지막 결과·주파수 결과표·내역·위원회·PWA 가 그대로다', () => {
  for (const part of ['renderFreqBoard', 'freqBoardCommonStats', 'rememberModeResult', 'historyAdd',
    'runToad', 'runCommittee', 'LottoToad', 'LottoUniverse', 'manifest.json', 'sw.js']) {
    assert.ok(html.includes(part), part);
  }
  assert.ok(fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8').includes('ai-meeting-room-shell-v40'));
});

test('v8 배포: ?v=8 파라미터로 열어도 동작하고 downloads/ai-lotto.html 이 www/lotto/index.html 과 같다', () => {
  const store = makeStorage();
  const app = openApp(store, '?v=8').app;
  assert.equal(app.state.mode, 'multi');
  assert.equal(fs.readFileSync(HTML_PATH, 'utf8'), fs.readFileSync(path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html'), 'utf8'));
});
