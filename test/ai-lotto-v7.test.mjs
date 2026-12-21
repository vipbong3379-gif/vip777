// test/ai-lotto-v7.test.mjs
// 📌 AI 로또 v7 — 메뉴별 마지막 발급 번호 개별 저장·복원
//   · 5개 메뉴(다중통계·주파수·이변번호·황금두꺼비·AI 위원회)가 각자의 마지막 결과를 따로 기억
//   · 다른 메뉴를 갔다 돌아와도 그 메뉴에서 뽑았던 번호가 결과 카드에 그대로 복원
//   · 한 번도 뽑지 않은 메뉴는 다른 메뉴 번호를 빌려 오지 않고 빈 상태 안내만 보여 줌
//   · AI 위원회는 결과표·공통 번호 체크사항까지, 황금두꺼비는 마스킹 없이 완료된 번호
//   · localStorage(lotto_mode_results_v1) → 앱을 새로 열어도 유지
//   · 기존 기능(주파수 결과표·발급 내역·PWA 캐시 v22) 보존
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
const plain = (v) => JSON.parse(JSON.stringify(v));

/* ───────────── 1. 메뉴별 저장 (코어) ───────────── */

test('v7 저장: 메뉴마다 마지막 결과를 따로 보관한다', () => {
  let map = C.loadModeResults();
  assert.deepEqual(Object.keys(map), [], '처음에는 비어 있다');
  map = C.modeResultsPut(map, 'multi', { mode: 'multi', games: [{ numbers: [3, 7, 11, 19, 28, 44] }], fixed: [], excluded: [] });
  map = C.modeResultsPut(map, 'anomaly', { mode: 'anomaly', games: [{ numbers: [1, 2, 4, 8, 16, 32] }], fixed: [], excluded: [] });
  assert.deepEqual(plain(C.modeResultsGet(map, 'multi').games[0].numbers), [3, 7, 11, 19, 28, 44]);
  assert.deepEqual(plain(C.modeResultsGet(map, 'anomaly').games[0].numbers), [1, 2, 4, 8, 16, 32]);
  assert.equal(C.modeResultsGet(map, 'freq'), null, '뽑지 않은 메뉴는 빈 상태');
  assert.equal(C.modeResultsGet(map, 'toad'), null);
});

test('v7 저장: 같은 메뉴는 마지막 것만 남고, 주파수는 주파수 값까지 기억한다', () => {
  let map = C.loadModeResults();
  map = C.modeResultsPut(map, 'freq', { mode: 'freq', games: [{ numbers: [1, 3, 6, 9, 12, 15], hz: 369 }], fixed: [], excluded: [] });
  map = C.modeResultsPut(map, 'freq', { mode: 'freq', games: [{ numbers: [2, 4, 8, 16, 22, 41], hz: 963 }], fixed: [], excluded: [] });
  const freq = C.modeResultsGet(map, 'freq');
  assert.deepEqual(plain(freq.games[0].numbers), [2, 4, 8, 16, 22, 41]);
  assert.equal(freq.games[0].hz, 963);
  assert.equal(freq.mode, 'freq');
});

test('v7 저장: 새로고침해도 남는다 (lotto_mode_results_v1 왕복)', () => {
  let map = C.loadModeResults();
  map = C.modeResultsPut(map, 'toad', { mode: 'toad', games: [{ numbers: [5, 12, 18, 27, 33, 41] }], fixed: [5], excluded: [1] });
  C.saveModeResults(map);
  const again = C.loadModeResults();
  const toad = C.modeResultsGet(again, 'toad');
  assert.deepEqual(plain(toad.games[0].numbers), [5, 12, 18, 27, 33, 41]);
  assert.deepEqual(plain(toad.fixed), [5]);
  assert.deepEqual(plain(toad.excluded), [1]);
  assert.equal(C.modeResultsGet(again, 'multi'), null, '뽑지 않은 메뉴는 여전히 빈 상태');
});

test('v7 저장: 깨진 값·잘못된 번호는 버리고 1~45 여섯 개만 남긴다', () => {
  C.storeSet(C.MODE_RESULTS_KEY, {
    multi: { mode: 'multi', games: [{ numbers: [0, 46, 7, 7, 11, 19, 28, 44, 45] }] },
    anomaly: { mode: 'anomaly', games: [] },
    toad: 'broken',
    freq: { mode: 'freq', games: [{ numbers: [1, 2, 3] }] }
  });
  const map = C.loadModeResults();
  assert.deepEqual(plain(C.modeResultsGet(map, 'multi').games[0].numbers), [7, 11, 19, 28, 44, 45], '중복·범위 밖은 걸러진다');
  assert.equal(C.modeResultsGet(map, 'anomaly'), null, '번호가 없는 결과는 버린다');
  assert.equal(C.modeResultsGet(map, 'toad'), null, '문자열은 버린다');
  assert.equal(C.modeResultsGet(map, 'freq'), null, '6개가 안 되는 결과는 버린다');
  C.storeRemove(C.MODE_RESULTS_KEY);
});

test('v7 위원회: 결과표 구성원과 공통 번호 체크사항을 저장·복원한다', () => {
  let map = C.loadModeResults();
  map = C.modeResultsPut(map, 'committee', {
    mode: 'committee', note: '2인 위원회 · 내장 2명', demo: true,
    members: [
      { index: 1, name: '통계가', emoji: '📊', providerLabel: '내장', providerColor: '#6ee7a8', demo: true, numbers: [1, 5, 9, 14, 22, 31], reason: 'r1' },
      { index: 2, name: '역발상가', emoji: '🔄', providerLabel: '내장', providerColor: '#ffd66b', demo: true, numbers: [5, 9, 17, 25, 31, 40], reason: 'r2' }
    ],
    common: { dupes: [] }, fixed: [], excluded: []
  });
  C.saveModeResults(map);
  const res = C.modeResultsGet(C.loadModeResults(), 'committee');
  assert.equal(res.members.length, 2);
  assert.deepEqual(plain(res.common.dupes.map((d) => d.n)), [5, 9, 31], '공통 번호를 다시 계산한다');
  assert.equal(res.common.dupes[0].count, 2);
  assert.equal(res.note, '2인 위원회 · 내장 2명');
  assert.equal(res.demo, true);
});

test('v7 빈 상태: 메뉴마다 다른 메뉴 번호를 빌려 오지 말라는 안내를 준비해 둔다', () => {
  const multi = C.modeEmptyState('multi');
  assert.equal(multi.title, '아직 이 메뉴에서 발급한 번호가 없어요');
  assert.ok(multi.hint.includes("'🎰 번호 발급'"));
  const comm = C.modeEmptyState('committee');
  assert.ok(comm.hint.includes("'🗳️ 위원회 소집'"));
  assert.notEqual(comm.emoji, multi.emoji);
});

/* ───────────── v7 추가 요청: 주파수 공통 번호 횟수 순위 ───────────── */

function commonBoard() {
  let board = {};
  board = C.freqBoardPut(board, { hz: C.COSMIC_HZ, numbers: [3, 5, 18, 27, 40, 41] });
  board = C.freqBoardPut(board, { hz: 126.22, numbers: [5, 18, 27, 42, 43, 44] });
  board = C.freqBoardPut(board, { hz: 136.1, numbers: [1, 2, 3, 4, 5, 18] });
  board = C.freqBoardPut(board, { hz: 141.27, numbers: [5, 6, 7, 8, 9, 27] });
  return board;
}

test('v7 주파수 공통번호: 중복 횟수 내림차순 → 같으면 번호 오름차순으로 정렬한다', () => {
  const stats = plain(C.freqBoardCommonStats(commonBoard()));
  assert.deepEqual(stats, [
    { n: 5, count: 4 },
    { n: 18, count: 3 },
    { n: 27, count: 3 },
    { n: 3, count: 2 }
  ]);
  assert.ok(stats[0].count >= stats[1].count, '횟수 내림차순');
  assert.deepEqual(plain(C.freqBoardCommon(commonBoard())), [3, 5, 18, 27], '기존 함수는 번호 오름차순 유지');
});

test('v7 주파수 공통번호: 화면 칩에 번호와 "N회"를 함께 표시하고 최상위를 금장으로 강조한다', () => {
  assert.ok(html.includes('freqBoardCommonStats'), '화면이 횟수 통계를 쓴다');
  assert.ok(html.includes('data-fix-common'), '칩을 탭해 고정수로 담는다');
  assert.ok(html.includes('d.count + "회</i>'), '칩에 N회 표기');
  assert.ok(html.includes('fb-common-chip'), '칩 스타일');
  const css = fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'style.css'), 'utf8');
  assert.ok(css.includes('.fb-common-chip.top'), '최상위 금장 배지');
});

/* ───────────── 2. 화면 동작 (가짜 DOM 으로 실제 app.js 실행) ───────────── */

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
    this.style = {};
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

/* 실제 www/lotto/index.html 의 코어·앱 스크립트를 그대로 실행한다.
   Three.js·WebGL·오디오·타이머는 흉내만 내고, 화면 요소는 선택자별 가짜 노드로 둔다. */
function openApp(storage, search = '?v=7') {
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
  return { app: ctx.window.LottoApp, nodes, text: (sel) => nodes[sel].innerHTML.replace(/\s+/g, ' ') };
}

function result(mode, numbers, extra) {
  return Object.assign({ mode, games: [{ numbers }], fixed: [], excluded: [] }, extra || {});
}

test('v7 화면: 처음 열면 모든 메뉴가 "아직 이 메뉴에서 발급한 번호가 없어요" 빈 상태다', () => {
  const { app, nodes, text } = openApp(makeStorage());
  for (const mode of ['multi', 'freq', 'anomaly', 'toad']) {
    app.switchMode(mode);
    assert.ok(text('#resultBody').includes('아직 이 메뉴에서 발급한 번호가 없어요'), mode + ' 빈 상태 안내');
    assert.equal(nodes['#resultActions'].hidden, true, mode + ' 복사·다시 버튼 숨김');
    assert.equal(app.state.last, null, mode + ' 이전 메뉴 결과를 물려받지 않는다');
  }
  app.switchMode('committee');
  assert.ok(text('#committeeTable').includes('아직 이 메뉴에서 발급한 번호가 없어요'));
  assert.equal(app.state.committeeResult, null);
});

test('v7 화면: 다중통계 뽑기 → 이변번호 뽑기 → 다시 다중통계 탭이 자기 번호 그대로 복원된다', () => {
  const { app, text } = openApp(makeStorage());
  app.rememberModeResult(result('multi', [3, 7, 11, 19, 28, 44], {
    games: [{ numbers: [3, 7, 11, 19, 28, 44], summary: { sum: 112, odd: 4, even: 2, consec: 0, avgSum: 138 } }]
  }));
  app.rememberModeResult(result('anomaly', [1, 2, 4, 8, 16, 32]));
  app.switchMode('anomaly');
  assert.ok(text('#resultBody').includes('>16<'), '이변번호 번호가 보인다');
  assert.ok(text('#resultBody').includes('>32<'));
  assert.ok(!text('#resultBody').includes('>44<'), '다중통계 번호가 섞이지 않는다');
  app.switchMode('multi');
  const view = text('#resultBody');
  for (const n of [3, 7, 11, 19, 28, 44]) assert.ok(view.includes('>' + n + '<'), '복원된 다중통계 ' + n);
  assert.ok(!view.includes('>16<'), '이변번호 번호가 남아 있지 않다');
  assert.ok(view.includes('합계'), '다중통계 요약도 함께 복원된다');
  assert.equal(app.state.last.mode, 'multi', '복사·다시는 지금 메뉴 결과를 쓴다');
});

test('v7 화면: 한 메뉴만 뽑았으면 다른 메뉴는 빈 상태 — 결과를 돌려주지 않는다', () => {
  const { app, text } = openApp(makeStorage());
  app.rememberModeResult(result('multi', [6, 12, 18, 24, 30, 36]));
  app.switchMode('multi');
  assert.ok(text('#resultBody').includes('>36<'));
  app.switchMode('freq');
  assert.ok(text('#resultBody').includes('아직 이 메뉴에서 발급한 번호가 없어요'));
  assert.ok(!text('#resultBody').includes('>36<'), '다중통계 번호를 빌려 오지 않는다');
});

test('v7 화면: 황금두꺼비는 완료된 결과를 가리지 않고 정상 숫자로 복원한다', () => {
  const { app, nodes, text } = openApp(makeStorage());
  app.rememberModeResult(result('toad', [5, 12, 18, 27, 33, 41]));
  app.switchMode('toad');
  const view = text('#resultBody');
  assert.ok(view.includes('>41<'));
  assert.ok(!view.includes('ball mask'), '진행 중 마스킹(? ? ?)이 남아 있지 않다');
  assert.ok(!view.includes('>?<'));
  assert.equal(nodes['#stageCounter'].innerHTML, '배출 <b>6</b> / 6');
  assert.deepEqual(nodes['#toadTray'].children.map((c) => c.innerHTML), ['5', '12', '18', '27', '33', '41']);
});

test('v7 화면: AI 위원회 결과표와 공통 번호 체크사항까지 복원된다', () => {
  const { app, text } = openApp(makeStorage());
  app.rememberModeResult({
    mode: 'committee', note: '2인 위원회 · 내장 2명', demo: true,
    members: [
      { index: 1, name: '통계가', emoji: '📊', providerLabel: '내장', providerColor: '#6ee7a8', demo: true, numbers: [1, 5, 9, 14, 22, 31] },
      { index: 2, name: '역발상가', emoji: '🔄', providerLabel: '내장', providerColor: '#ffd66b', demo: true, numbers: [5, 9, 17, 25, 31, 40] }
    ]
  });
  app.switchMode('committee');
  assert.ok(text('#committeeTable').includes('통계가'));
  assert.ok(text('#committeeTable').includes('역발상가'));
  const common = text('#committeeCommon');
  assert.ok(common.includes('위원회 공통 번호 체크사항'));
  assert.ok(common.includes('data-common="5"') && common.includes('data-common="31"'), '공통 번호 칩');
  app.switchMode('multi');
  assert.ok(text('#resultBody').includes('아직 이 메뉴에서 발급한 번호가 없어요'));
  app.state.picked = [5, 9, 31];
  app.switchMode('committee');
  assert.ok(text('#committeeTable').includes('역발상가'), '갔다 돌아와도 결과표가 남는다');
  assert.ok(text('#committeePicked').includes('3/6'), '내 6개 체크도 그대로 남는다');
});

test('v7 화면: 앱을 새로 열어도(같은 저장소) 메뉴별 결과가 그대로 남는다', () => {
  const store = makeStorage();
  const first = openApp(store);
  first.app.rememberModeResult(result('multi', [3, 7, 11, 19, 28, 44]));
  first.app.rememberModeResult(result('freq', [2, 4, 8, 16, 22, 41], { games: [{ numbers: [2, 4, 8, 16, 22, 41], hz: 963 }] }));
  assert.ok(store._map.has(C.MODE_RESULTS_KEY));

  const second = openApp(store);
  assert.deepEqual(Object.keys(second.app.state.modeResults).sort(), ['freq', 'multi']);
  second.app.switchMode('multi');
  assert.ok(second.text('#resultBody').includes('>44<'), '새로 열어도 다중통계 번호');
  second.app.switchMode('freq');
  const freq = second.text('#resultBody');
  assert.ok(freq.includes('>41<'), '새로 열어도 주파수 번호');
  assert.ok(freq.includes('963Hz'), '주파수 값도 함께 복원');
});

test('v7 화면: 주파수 결과표 공통 번호가 횟수순 칩으로 보이고 탭하면 고정수가 된다', () => {
  const { app, text } = openApp(makeStorage());
  app.state.freqBoard = {
    cosmic: { key: 'cosmic', hz: 'cosmic', label: '🌍🌌 은하×지구', numbers: [3, 5, 18, 27, 40, 41], count: 1, at: 1 },
    '126.22': { key: '126.22', hz: 126.22, label: '☀️ 태양', numbers: [5, 18, 27, 42, 43, 44], count: 1, at: 2, planet: 'sun', hzLabel: '126.22Hz' },
    '136.1': { key: '136.1', hz: 136.1, label: '🌍 지구', numbers: [1, 2, 3, 4, 5, 18], count: 1, at: 3, planet: 'earth', hzLabel: '136.10Hz' },
    '141.27': { key: '141.27', hz: 141.27, label: '☿️ 수성', numbers: [5, 6, 7, 8, 9, 27], count: 1, at: 4, planet: 'mercury', hzLabel: '141.27Hz' }
  };
  app.switchMode('freq');
  const box = text('#freqBoardCommon');
  assert.ok(box.includes('>05<') && box.includes('4회'), '번호와 횟수 배지');
  assert.ok(box.indexOf('05') < box.indexOf('18'), '많이 겹친 05가 먼저');
  assert.ok(box.indexOf('18') < box.indexOf('03'), '2회짜리 03은 뒤');
  assert.ok(box.includes('fb-common-chip top'), '최상위 번호 금장 강조');
  assert.equal(app.fixCommonNumber(5), true);
  assert.deepEqual(plain(app.state.fixed), [5], '칩을 탭하면 고정수에 담긴다');
  assert.ok(text('#freqBoardCommon').includes(' fixed'), '담긴 칩 표시');
  assert.equal(app.fixCommonNumber(5), false, '이미 고정수면 다시 담지 않는다');
});

/* ───────────── 3. 기존 기능 보존 · 배포 ───────────── */

test('v7 보존: 주파수 결과표·발급 내역·3D 두꺼비·위원회·PWA 가 그대로다', () => {
  for (const part of ['renderFreqBoard', 'freqBoard', 'historyAdd', 'historyCommon', 'runToad',
    'runCommittee', 'LottoToad', 'LottoUniverse', 'manifest.json', 'sw.js']) {
    assert.ok(html.includes(part), part);
  }
  assert.ok(fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8').includes("ai-meeting-room-shell-v39"));
});

test('v7 배포: ?v=7 파라미터로 열려도 기본 메뉴와 저장 결과 복원이 동작한다', () => {
  const store = makeStorage();
  const first = openApp(store, '?v=7');
  first.app.rememberModeResult(result('multi', [3, 7, 11, 19, 28, 44]));
  const second = openApp(store, '?v=7');
  assert.equal(second.app.state.mode, 'multi');
  second.app.switchMode('anomaly');
  assert.ok(second.text('#resultBody').includes('아직 이 메뉴에서 발급한 번호가 없어요'));
  second.app.switchMode('multi');
  assert.ok(second.text('#resultBody').includes('>44<'));
});

test('v7 배포 파일: downloads/ai-lotto.html 이 www/lotto/index.html 과 같다', () => {
  const a = fs.readFileSync(HTML_PATH, 'utf8');
  const b = fs.readFileSync(path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html'), 'utf8');
  assert.equal(a, b);
});
