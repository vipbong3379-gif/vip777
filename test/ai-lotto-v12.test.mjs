// test/ai-lotto-v12.test.mjs
// 🎯 AI 로또 v12 — 세 가지 시각·편의 업그레이드 (+ 두꺼비 풍채·폴짝폴짝)
//   ① ⭐ 내 관심표 맨 아래 「🎯 최근 회차 당첨번호」 카드 — 회차·추첨일·당첨 6개·＋보너스,
//      담은 관심표와 겹친 개수 「직전 회차 일치 N개」 배지 + 겹친 줄 금장 테두리
//   ② 🏛️ AI 위원회 「AI 원탁 우주 회의장」 3D — 45구체 황금 코어 + 위원 오브 공전,
//      소집 중 에너지 광선·입자, 집계 완료 후 공통 번호 링 / WebGL 차단 시 2D 폴백
//   ③ 🐸 황금두꺼비 유리 통 속 45개 공 버블 나선 회전 + 기포 · 림라이트
//      + 대기 중 폴짝폴짝 1~2번 점프 · 복스러운 풍채
//   · sw.js 캐시 v27 · ?v=12 · downloads/ai-lotto.html 동기화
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

/* ───────────── 1. 코어: 최근 회차 당첨번호 ───────────── */

test('v12 코어: 최근 회차는 내장 데이터의 마지막 회차 — 회차·날짜·6개·보너스 그대로', () => {
  const d = C.latestDraw();
  assert.equal(d.no, LAST[0]);
  assert.equal(d.date, LAST[1]);
  assert.deepEqual(plain(d.nums), LAST[2].slice().sort((a, b) => a - b));
  assert.equal(d.bonus, LAST[3]);
  assert.equal(d.nums.length, 6);
  assert.equal(C.latestDraw([]), null, '빈 데이터는 null');
});

test('v12 코어: 추첨일은 2026.12.05 (토) 처럼 요일까지 붙는다', () => {
  assert.equal(C.drawDateText('2026-12-05'), '2026.12.05 (토)');
  assert.equal(C.drawDateText('2026-12-07'), '2026.12.07 (월)');
  assert.equal(C.drawDateText(''), '');
});

test('v12 코어: 담은 관심표와 최근 회차가 겹친 개수·번호를 센다', () => {
  const d = C.latestDraw();
  const list = [
    C.favoriteEntry('multi', [d.nums[0], d.nums[1], d.nums[2], 1, 2, 3]),
    C.favoriteEntry('toad', [d.nums[3], 4, 5, 7, 8, 9]),
    C.favoriteEntry('committee', [1, 2, 3, 4, 5, 7])
  ];
  const m = C.latestDrawMatch(list, d);
  assert.equal(m.entries, 2, '겹친 조합 2개');
  assert.equal(m.count, 4, '겹친 번호 4개');
  assert.deepEqual(plain(m.numbers), [d.nums[0], d.nums[1], d.nums[2], d.nums[3]].sort((a, b) => a - b));
  assert.ok(m.items[0].label.indexOf('다중통계') >= 0);
  assert.equal(m.items[0].count, 3);
  assert.equal(C.latestDrawMatch([], d).count, 0, '빈 관심표는 0개');
});

/* ───────────── 2. 코어: 두꺼비 버블 회전 ───────────── */

test('v12 코어: 유리 통 속 공은 바닥에서 수면까지 떠오르며 나선을 돈다', () => {
  const B = C.TOAD_BUBBLE;
  const a = C.toadBubbleMotion(3, 0.2);
  const b = C.toadBubbleMotion(3, 0.3);
  assert.ok(a.y >= B.floor - 0.06 && a.y <= B.floor + B.height + 0.06, '수조 높이 안');
  assert.ok(b.y > a.y, '시간이 흐르면 위로 떠오른다');
  assert.ok(b.ang > a.ang, '나선 각도가 앞으로 간다');
  assert.ok(Math.abs(a.radius) >= B.minRadius - 0.001 && a.radius <= B.radius + 0.001);
  assert.ok(Math.hypot(a.x, a.z) > 0.01, '중심에 붙어 있지 않다');
  /* 번호마다 박자가 달라 한꺼번에 몰려 움직이지 않는다 */
  assert.notEqual(C.toadBubblePhase(1), C.toadBubblePhase(2));
  const p1 = C.toadBubbleMotion(1, 1.0), p2 = C.toadBubbleMotion(2, 1.0);
  assert.ok(Math.abs(p1.y - p2.y) > 0.05 || Math.abs(p1.ang - p2.ang) > 0.2);
});

test('v12 코어: 두꺼비가 삼키면 회오리가 빨라지고 기포도 함께 빨라진다', () => {
  assert.equal(C.toadBubbleSpeed(0), 1);
  assert.ok(C.toadBubbleSpeed(1) >= 2, '삼킬 때 2배 이상');
  const slowAng = C.toadBubbleMotion(5, 1.0, { speed: 1 }).ang;
  const fastAng = C.toadBubbleMotion(5, 1.0, { speed: 2 }).ang;
  assert.ok(fastAng > slowAng, '배속이 크면 더 많이 돈다');
  const s1 = C.toadBubbleSpark(2, 0.5), s2 = C.toadBubbleSpark(2, 0.9);
  assert.ok(s2.y > s1.y, '기포는 위로 피어오른다');
});

/* ───────────── 3. 코어: 대기 중 폴짝폴짝 ───────────── */

test('v12 코어: 발급 전 대기에는 1~2번 폴짝 뛰고 착지하면 배가 출렁인다', () => {
  const H = C.TOAD_IDLE_HOP;
  let maxHop = 0, bellyMax = 0, air = false;
  const jumps = new Set();
  for (let t = 0; t < H.period; t += 0.01) {
    const h = C.toadIdleHop(t);
    maxHop = Math.max(maxHop, h.hop);
    bellyMax = Math.max(bellyMax, h.belly);
    air = air || h.airborne;
    if (h.jump) jumps.add(h.jump);
  }
  assert.ok(Math.abs(maxHop - H.height) < 0.03, '한 번은 정점까지 뛴다');
  assert.ok(air, '공중에 뜬 순간이 있다');
  assert.ok(bellyMax > 0.04, '착지 후 배가 출렁인다');
  assert.deepEqual([...jumps].sort(), [1, 2], '한 바퀴에 두 번 폴짝');
  /* 세 번째 바퀴(2번째 바퀴 인덱스)는 한 번만 폴짝 */
  let single = 0;
  for (let t = H.period * 2; t < H.period * 3; t += 0.01) single = Math.max(single, C.toadIdleHop(t).jump);
  assert.equal(single, 1, '가끔은 한 번만');
});

test('v12 코어: 대기 점프는 쉬는 구간에서 멈춘다 (발급 동작과 섞이지 않는다)', () => {
  const h = C.toadIdleHop(2.4);
  assert.equal(h.hop, 0);
  assert.equal(h.airborne, false);
  assert.ok(h.belly < 0.02);
});

/* ───────────── 4. 화면 (가짜 DOM) ───────────── */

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

function openApp(storage, search = '?v=12', extra = {}) {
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

test('v12 내 관심표: 맨 아래 고정 카드에 최근 회차 6개 + 보너스가 크게 나온다', () => {
  const { app, text } = openApp(makeStorage());
  app.switchMode('total');
  const box = text('#favLatest');
  assert.ok(box.includes('최근 회차 당첨번호'), '카드 제목');
  assert.ok(box.includes(LAST[0] + '회'), '회차');
  assert.ok(box.includes('2026.12.05 (토)') || box.includes(LAST[1].replace(/-/g, '.')), '추첨일');
  LAST[2].forEach((n) => assert.ok(box.includes('>' + n + '<'), n + '번 당첨 공'));
  assert.ok(box.includes('fav-latest-plus') && box.includes('ball bonus'), '＋ 보너스 공');
  assert.ok(box.indexOf('>' + LAST[3] + '<') >= 0, '보너스 번호');
  assert.ok(box.includes('관심표에 담으면 겹친 번호를 표시합니다'), '빈 관심표 안내');
  /* 자리: 주파수 체크 아래 · 총통계 접이식 바로 위 */
  const posLatest = body.indexOf('id="favLatest"');
  assert.ok(body.indexOf('id="favFreq"') < posLatest);
  assert.ok(posLatest < body.indexOf('id="favTotal"'), '총통계 접이식보다 위');
});

test('v12 내 관심표: 최근 회차와 겹치면 「직전 회차 일치 N개」 배지와 줄 테두리가 붙는다', () => {
  const { app, text } = openApp(makeStorage());
  app.toggleFavorite('multi', [LAST[2][0], LAST[2][1], LAST[2][2], 1, 2, 3]);
  app.toggleFavorite('toad', [LAST[2][3], 4, 5, 7, 8, 9]);
  app.switchMode('total');
  const box = text('#favLatest');
  assert.ok(box.includes('직전 회차 일치'), '일치 배지');
  assert.ok(box.includes('<b>4</b>개') || box.includes('일치 4개'), '겹친 번호 4개');
  assert.ok(box.includes('fav-latest-badge on'), '금장 배지');
  assert.ok(box.includes('겹친 번호'), '겹친 번호 목록');
  const menus = text('#favMenus');
  assert.ok(menus.includes('fav-row hit'), '겹친 줄 금장 테두리');
  assert.ok(menus.includes('ball xl hit'), '겹친 공에 금장 링 힌트');
  /* 관심표를 비우면 배지가 안내로 돌아온다 */
  app.clearFavorites();
  app.switchMode('total');
  assert.ok(text('#favLatest').includes('관심표에 담으면 겹친 번호를 표시합니다'));
});

test('v12 위원회: 무대(.stage)가 보이고 원탁장 자리(councilWrap)가 함께 있다', () => {
  const { app, nodes } = openApp(makeStorage());
  app.switchMode('committee');
  assert.equal(nodes['#stageCard'].hidden, false, '.stage-card 보임');
  assert.equal(nodes['#committeeCard'].hidden, false);
  /* 이 테스트 환경에는 Three.js 가 없으니 2D 캔버스 폴백으로 그린다 */
  assert.equal(nodes['#councilWrap'].hidden, true);
  assert.equal(nodes['#stageCanvas'].style.display, 'block');
  assert.ok(app.state.anim != null, '2D 원탁장이 프레임을 예약했다');
  /* 원탁장 캔버스와 배지는 화면에 준비되어 있다 */
  assert.ok(body.includes('id="councilCanvas"'));
  assert.ok(body.includes('id="viewBadge3"'));
  assert.ok(body.includes('id="councilCaption"'));
  assert.ok(html.includes('function drawCouncilCore2D'), '2D 폴백에도 45구체 코어');
});

/* ───────────── 5. AI 원탁 우주 회의장 (2D 폴백으로 동작 확인) ───────────── */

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

test('v12 원탁장: 어디서든 만들 수 있는 3D/2D 겸용 모듈이고 드로우콜 예산이 가볍다', () => {
  const ctx = loadThree();
  const L = ctx.window.LottoCouncil;
  assert.ok(L && typeof L.create === 'function', 'window.LottoCouncil');
  assert.ok(L.DRAW_BUDGET <= 100, '드로우콜 예산 100 이하 (' + L.DRAW_BUDGET + ')');
  assert.ok(L.MEMBER_MAX >= 5, '위원 5명까지');
  assert.equal(L.MEMBER_CSS.length, 5, '위원마다 고유 색');
  assert.equal(new Set(L.MEMBER_CSS).size, 5);
  /* 45구체는 인스턴스 1장, 광선은 LineSegments 1장으로 묶는다 */
  assert.ok(threeSrc.includes('new THREE.InstancedMesh(orbGeo, orbMat, 45)'), '45구체 인스턴싱');
  assert.ok(threeSrc.includes('new THREE.LineSegments(beamGeo, beamMat)'), '광선 1드로우콜');
});

test('v12 원탁장: 위원 수만큼 오브를 세우고 소집→집계 순서로 빛난다 (2D 폴백)', () => {
  const ctx = loadThree();
  const events = [];
  const council = ctx.window.LottoCouncil.create(new FakeEl('canvas'), { onEvent: (ev) => events.push(ev) });
  assert.equal(council.mode, '2d', 'Three.js 가 없으면 2D 폴백');

  const members = [
    { index: 1, name: '정통 통계파', emoji: '📊' },
    { index: 2, name: '이변·역발상파', emoji: '🌪️' },
    { index: 3, name: '직감·흐름파', emoji: '⚡' }
  ];
  council.setMembers(members);
  assert.equal(council.state.members.length, 3, '활성화된 위원 수만큼');
  assert.equal(council.state.members[0].css, ctx.window.LottoCouncil.MEMBER_CSS[0], '고유 색');

  council.idle();
  assert.equal(council.state.phase, 'idle');
  council.step(0.1);              /* 그려도 터지지 않는다 */

  let done = false;
  council.summon(members, { dupes: [6, 12, 16] }, () => { done = true; });
  assert.equal(council.state.phase, 'summon');
  assert.equal(events[0].type, 'summon', '소집 이벤트');
  council.step(0.5);
  assert.equal(council.state.phase, 'summon', '아직 소집 연출 중');
  council.step(1.6);              /* beat(1.9초) 지나면 집계 연출로 */
  assert.equal(council.state.phase, 'reveal', '집계 연출로 넘어간다');
  assert.ok(events.some((e) => e.type === 'reveal'), '집계 이벤트');
  for (let i = 0; i < 80 && !done; i++) council.step(0.05);
  assert.equal(done, true, '집계가 끝나면 콜백으로 알린다');
  assert.equal(council.state.phase, 'reveal');

  council.idle();
  assert.equal(council.state.phase, 'idle');
  council.resize();
});

/* ───────────── 6. 두꺼비 유리 통·풍채·폴짝폴짝 (소스 배선) ───────────── */

test('v12 두꺼비: 유리 통에 버블 Points·림라이트가 붙고 공은 나선 좌표를 따라간다', () => {
  assert.ok(threeSrc.includes('CORE.toadBubbleMotion'), '3D 공이 코어의 나선 좌표를 쓴다');
  assert.ok(threeSrc.includes('CORE.toadBubbleSpark'), '기포 파티클');
  assert.ok(threeSrc.includes('jarBubbles') && threeSrc.includes('new THREE.Points(bubbleGeo'), '기포는 Points 1드로우콜');
  assert.ok(threeSrc.includes('jarRim') && threeSrc.includes('jarLamp'), '유리 돔 림라이트 · 물빛 램프');
  assert.ok(threeSrc.includes('state.bubblePulse = 1'), '삼키면 회오리 배속');
});

test('v12 두꺼비: 대기 상태에서 폴짝폴짝 — 발급이 시작되면 점프를 멈춘다', () => {
  assert.ok(threeSrc.includes('CORE.toadIdleHop'), 'idle 에서 코어의 점프 곡선을 쓴다');
  assert.ok(threeSrc.includes('idleT += dt'));
  const idleBlock = threeSrc.slice(threeSrc.indexOf('CORE.toadIdleHop'), threeSrc.indexOf('CORE.toadIdleHop') + 420);
  assert.ok(idleBlock.includes('state.hop = ih.hop'));
  assert.ok(idleBlock.includes('state.belly'));
  assert.ok(threeSrc.includes('idleT = 0;'), '발급이 시작되면 점프 시계를 되감는다');
});

test('v12 두꺼비: 몸통·배·볼·허벅지가 더 통통해졌다 (복스러운 풍채)', () => {
  assert.ok(threeSrc.includes('torso.scale.set(1.36, 1.00, 1.16)'), '몸통 확대');
  assert.ok(threeSrc.includes('belly.scale.set(1.08, 0.82, 0.62)'), '배 확대');
  assert.ok(threeSrc.includes('haunchL.scale.set(1.06, 0.92, 1.14)'), '허벅지 확대');
  assert.ok(threeSrc.includes('복스러운 불목'), '볼(불목) 추가');
  assert.ok(threeSrc.includes('cheek.position.set(chs * 0.44'), '볼 위치');
  /* v6 원본(1.30 · 0.96 · 1.12 / 1.06 · 0.80 · 0.62)보다 넉넉하다 */
  const torso = threeSrc.match(/torso\.scale\.set\(([^)]+)\)/)[1].split(',').map(Number);
  assert.ok(torso[0] > 1.30 && torso[2] > 1.12, '몸통이 v6보다 통통');
});

/* ───────────── 7. 배포 ───────────── */

test('v12 배포: sw.js 캐시가 v28 로 올라가고 v12 안내가 들어 있다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v29';/);
  assert.match(sw, /v27: '🍀 AI 로또 발급기' v12/);
  assert.match(sw, /v26: '🍀 AI 로또 발급기'가 여섯 번째 탭을/, '이전 이력도 남는다');
});

test('v12 배포: ?v=12 로 열어도 동작하고 downloads/ai-lotto.html 이 www/lotto/index.html 과 같다', () => {
  const env = openApp(makeStorage(), '?v=12');
  assert.ok(env.app && typeof env.app.switchMode === 'function');
  assert.equal(env.app.state.mode, 'multi');
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('직전 회차 일치'), '배지 문구');
  assert.ok(html.includes('AI 원탁 우주 회의장'), '원탁장');
  assert.ok(css.includes('.fav-latest'), '최근 회차 카드 스타일');
  assert.ok(css.includes('.council-wrap'), '원탁장 스타일');
  assert.ok(BODY_PATH && body.indexOf('id="favLatest"') > 0);
});
