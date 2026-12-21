// test/ai-lotto-v24.test.mjs
// 🎱 AI 로또 v24 — 🏛️ AI 위원회 단독 메뉴 신설 + ⚛️ 1:1 공명 v22 원형 복원
//   ① 상단 메뉴 5모드 + ⭐ 내 관심표 = 6탭 (2열 × 3행)
//      🌌 다중통계 · 🌪️ 이변번호 · ⚛️ 1:1 공명 · 📊 공명 백테스트 · 🏛️ AI 위원회(committee) + ⭐ 내 관심표
//   ② ⚛️ 1:1 공명(pair) — v23 에서 pair 화면 맨 위에 얹었던 #recent33Card·소스 전환 칩(setAiSource)·
//      r33-min 무대 숨김을 완전히 덜어내 v22 그대로(3개 룰 칩 + 3D 공명 무대 + 9회차 결과 + 화면 안 룰 심의)로 복원
//   ③ 🏛️ AI 위원회(committee) — 최근 33회차 실제 당첨번호 조합 전용 독립 메뉴:
//      AI 3인 각 1조합(6개) · 공통 번호 · 고정수/제외수 번호판 · ⭐ 관심표 저장(recent33) ·
//      AI 프롬프트 미리보기 · 키가 없을 때 AI 키 설정 안내
//   ④ sw.js 캐시 v40 · 단일 HTML 동기화 · ?v=23/?v=24 → committee, ?v=22 → pair, ?v=3 → council(구 내부 원탁)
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
const coreSrc = fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'core.js'), 'utf8');
const css = fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'style.css'), 'utf8');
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

/* ───────────── 1. 상단 메뉴 — 5모드 + ⭐ 내 관심표 (6탭) ───────────── */

test('v24 탭: 모드 5개(🌌 다중통계 · 🌪️ 이변번호 · ⚛️ 1:1 공명 · 📊 공명 백테스트 · 🏛️ AI 위원회) + ⭐ 내 관심표 = 6탭', () => {
  assert.deepEqual(Array.from(C.MODES.map((m) => m.id)), ['multi', 'anomaly', 'pair', 'backtest', 'committee']);
  assert.deepEqual(Array.from(C.MODES.map((m) => m.emoji)), ['🌌', '🌪️', '⚛️', '📊', '🏛️']);
  assert.deepEqual(Array.from(C.MODES.map((m) => m.name)), ['다중통계', '이변번호', '1:1 공명', '공명 백테스트', 'AI 위원회']);
  assert.deepEqual(Array.from(C.TABS.map((t) => t.id)), ['multi', 'anomaly', 'pair', 'backtest', 'committee', 'total']);
  assert.equal(C.TABS.length, 6, '5모드 + ⭐ 내 관심표');
  const cm = C.MODES.find((m) => m.id === 'committee');
  assert.ok(cm, '🏛️ AI 위원회 탭');
  assert.equal(cm.emoji, '🏛️');
  assert.equal(cm.name, 'AI 위원회');
  assert.ok(cm.tag.includes('최근 33회차'), cm.tag);
  assert.ok(cm.tag.includes('AI 3인 1조합'), cm.tag);
  assert.ok(cm.desc.includes('최근 33회차'));
  assert.ok(cm.desc.includes('480우주 수렴'));
  assert.ok(cm.desc.includes('확률 상위'));
  assert.equal(C.TABS[C.TABS.length - 1].id, 'total', '⭐ 내 관심표는 마지막');
  assert.equal(C.MODE_LABEL.committee, '🏛️ AI 위원회');
  assert.equal(C.modeShort('committee'), '위원회');
  /* pair 설명은 v22 그대로 — 9회차 1:1 공명·상위 3룰·화면 안 심의 */
  const pm = C.MODES.find((m) => m.id === 'pair');
  assert.ok(pm.tag.includes('9회차'));
  assert.ok(pm.tag.includes('상위 3룰'));
  assert.ok(pm.tag.includes('AI 위원회 3인 심의'));
});

test('v24 레이아웃: 모바일 390px 2열 × 3행 그리드 — 6탭이 6칸을 채우고 글자 잘림·가로 넘침이 없다', () => {
  const modesRule = css.slice(css.indexOf('.modes {'), css.indexOf('}', css.indexOf('.modes {')));
  assert.ok(/grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/.test(modesRule), modesRule);
  assert.ok(!/repeat\(4,\s*1fr\)/.test(modesRule), 'v22 4열 그리드는 사라졌다');
  const btnRule = css.slice(css.indexOf('.mode-btn {'), css.indexOf('}', css.indexOf('.mode-btn {')));
  assert.ok(/grid-column:\s*span 1/.test(btnRule), '각 모드 버튼은 1칸');
  assert.ok(/min-width:\s*0/.test(btnRule), '칸 폭을 넘지 않게');
  const totalRule = css.slice(css.indexOf('.mode-btn.total {'), css.indexOf('}', css.indexOf('.mode-btn.total {')));
  assert.ok(/grid-column:\s*span 1/.test(totalRule), '⭐ 내 관심표도 6번째 칸 (2열 × 3행)');
  assert.ok(!/grid-column:\s*1\s*\/\s*-1/.test(totalRule), '전체 폭 규칙은 없다');
  const nameRule = css.slice(css.indexOf('.mode-btn .m-name {'), css.indexOf('}', css.indexOf('.mode-btn .m-name {')));
  assert.ok(/white-space:\s*nowrap/.test(nameRule));
  assert.ok(/font-size:\s*11\.5px/.test(nameRule), '390px 컴팩트 글자 크기 유지');
  /* 6탭 이름이 모두 두 칸(약 177px) 안에 들어가는 길이다 — 긴 이름도 6자 이하 */
  for (const t of C.TABS) assert.ok(t.name.length <= 7, t.name + ' 글자 수');
  /* v23 r33-min 무대 숨김·소스 칩 CSS 제거 */
  assert.ok(!css.includes('.stage-card.r33-min'));
  assert.ok(!css.includes('.r33-src'));
  assert.ok(!css.includes('.r33-pair-note'));
});

/* ───────────── 2. ⚛️ 1:1 공명(pair) — v22 원형 복원 ───────────── */

function fakeClassList() {
  const set = new Set();
  return {
    add(...c) { c.forEach((x) => set.add(x)); }, remove(...c) { c.forEach((x) => set.delete(x)); },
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
    this.children = []; this.attributes = {};
    this.style = { webkitTextSecurity: '', setProperty() {} };
    this._html = ''; this.textContent = ''; this.className = '';
    this.hidden = false; this.disabled = false; this.classList = fakeClassList();
    this.clientWidth = 360; this.offsetWidth = 360; this.width = 780; this.height = 520;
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
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); }, _map: map };
}
function openApp(storage, search = '', extra = {}) {
  const nodes = {};
  const documentObj = {
    readyState: 'complete', body: new FakeEl('body'), createElement: (t) => new FakeEl(t),
    querySelector: (sel) => nodes[sel] || (nodes[sel] = new FakeEl('div')),
    querySelectorAll: () => [], addEventListener: () => {}, execCommand: () => true
  };
  const ctx = vm.createContext(Object.assign({
    console, Date, Math, JSON, isFinite, Promise, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Set, Map, Error, TypeError, URLSearchParams,
    document: documentObj, navigator: {}, performance: { now: () => Date.now() },
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
    setTimeout: () => 0, clearTimeout: () => {}, localStorage: storage
  }, extra));
  ctx.window = ctx;
  ctx.devicePixelRatio = 1;
  ctx.addEventListener = () => {}; ctx.removeEventListener = () => {}; ctx.confirm = () => true;
  ctx.location = { protocol: 'http:', search, href: 'http://localhost/lotto/' + search };
  ctx.LOTTO_DRAWS_RAW = JSON.parse(JSON.stringify(rawDraws));
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_APP_START@@ */'), html.indexOf('/* @@LOTTO_APP_END@@ */')), ctx);
  return { app: ctx.window.LottoApp, ctx, nodes, text: (sel) => nodes[sel].innerHTML.replace(/\s+/g, ' ') };
}
async function waitFor(cond, tries = 400) {
  for (let i = 0; i < tries && !cond(); i++) await new Promise((res) => setImmediate(res));
  return cond();
}

test('v24 pair 복원: ⚛️ 1:1 공명 탭은 v22 그대로 — 3개 룰 칩 · 3D 공명 무대 · 9회차 결과 · 화면 안 룰 심의, 최근 33회차 카드·소스 칩 없음', () => {
  /* 소스에서 최근 33회차 소스 전환 장치가 완전히 빠졌다 */
  assert.ok(!appSrc.includes('setAiSource'));
  assert.ok(!appSrc.includes('applyAiSourceUI'));
  assert.ok(!appSrc.includes('data-ai-source'));
  assert.ok(!appSrc.includes('aiSource'));
  assert.ok(!body.includes('data-ai-source'));
  assert.ok(!body.includes('id="recent33PairNote"'));
  assert.ok(!body.includes('id="recent33Sources"'));
  assert.ok(!body.includes('id="btnRecent33Back"'));
  /* v22 3룰 칩 · 화면 안 심의 패널은 그대로 */
  assert.ok(body.includes('id="pairRules"'));
  assert.ok(body.includes('data-pair-rule="decay9"') && body.includes('data-pair-rule="max3"') && body.includes('data-pair-rule="top1"'));
  assert.ok(body.includes('id="pairCommitteeCard"') && body.includes('id="pairCommitteeBody"'));
  assert.ok(css.includes('.pair-rules') && css.includes('.pair-committee-card'));

  const { app, nodes } = openApp(makeStorage(), '?v=22');
  assert.equal(app.state.mode, 'pair');
  assert.equal(nodes['#recent33Card'].hidden, true, 'pair 탭에 최근 33회차 카드 없음');
  assert.equal(nodes['#pairRules'].hidden, false, '3룰 칩 보임');
  assert.equal(nodes['#stageCard'].hidden, false, '3D 공명 무대 보임');
  assert.ok(!nodes['#stageCard'].classList.contains('r33-min'), 'r33-min 무대 숨김 없음');
  assert.equal(nodes['#resultCard'].hidden, false, '발급 결과 카드 보임');
  assert.equal(nodes['#bottomBar'].hidden, false, '하단 발급 바 보임');
  assert.equal(nodes['#aiCard'].hidden, false);
  assert.equal(nodes['#accumCard'].hidden, true, '누적 기록 없음이면 숨김(정상)');
  assert.equal(nodes['#padCard'].hidden, false);
  assert.equal(nodes['#btnIssue'].textContent, '⚛️ 1:1 정밀 스캔');
  assert.equal(nodes['#stageTitle'].textContent, '⚛️ 1:1 공명');
  assert.equal(app.state.pairRule, 'decay9', '기본 룰 최근 가중감쇠');
  /* 9회차 결과(있으면) + 화면 안 AI 위원회 3인 심의가 pair 안에서 그대로 돈다 */
  const r = C.runPairRounds({ stats: STATS, seed: 'v24-pair' });
  app.rememberModeResult({ ok: true, mode: 'pair', games: [r], fixed: [], excluded: [] });
  app.switchMode('pair');
  const view = nodes['#resultBody'].innerHTML;
  assert.ok(view.includes('🏆 추천 조합'));
  assert.equal((view.match(/class="pn-round(?: latest)?"/g) || []).length, 9, '9회차 카드');
  assert.equal(nodes['#pairCommitteeCard'].hidden, false, '화면 안 룰 심의 패널 보임');
  assert.ok(nodes['#pairCommitteeBody'].innerHTML.includes('룰 심의') || nodes['#pairCommitteeBody'].innerHTML.includes('6개'));
});

/* ───────────── 3. 🏛️ AI 위원회(committee) — 최근 33회차 전용 독립 메뉴 ───────────── */

test('v24 committee 화면: 탭을 열면 #recent33Card(🌌 최근 33회차 · AI 3인 1조합)가 뜨고 무대·결과·하단 바·구 위원회 표는 숨는다', () => {
  assert.ok(body.includes('id="recent33Card"'));
  assert.ok(body.includes('🏛️ AI 위원회 · 🌌 최근 33회차 · AI 3인 1조합'));
  assert.ok(body.includes('id="btnRecent33"') && body.includes('🌌 최근 33회차 · AI 3인 1조합 뽑기'));
  assert.ok(body.includes('id="recent33Result"') && body.includes('id="recent33Meta"') && body.includes('id="recent33Sub"'));
  const { app, nodes } = openApp(makeStorage(), '?v=24');
  assert.equal(app.state.mode, 'committee');
  assert.equal(nodes['#stageTitle'].textContent, '🏛️ AI 위원회');
  assert.equal(nodes['#stageSub'].textContent, '최근 33회차 · AI 3인 1조합');
  assert.equal(nodes['#recent33Card'].hidden, false, '최근 33회차 카드 보임');
  assert.equal(nodes['#stageCard'].hidden, true, '무대 없음');
  assert.equal(nodes['#resultCard'].hidden, true, '발급 결과 카드 없음');
  assert.equal(nodes['#aiCard'].hidden, true);
  assert.equal(nodes['#bottomBar'].hidden, true, '하단 발급 바 없음');
  assert.equal(nodes['#committeeCard'].hidden, true, '구 내부 위원회 결과표 없음');
  assert.equal(nodes['#accumCard'].hidden, true);
  assert.equal(nodes['#freqBoard'].hidden, true);
  assert.equal(nodes['#pairRules'].hidden, true);
  assert.equal(nodes['#pairCommitteeCard'].hidden, true);
  assert.equal(nodes['#padCard'].hidden, false, '🔒 고정수 / 🚫 제외수 번호판은 그대로');
  const empty = nodes['#recent33Result'].innerHTML;
  assert.ok(empty.includes('아직 뽑지 않았어요'));
  assert.ok(empty.includes('1222~1254회'));
  assert.ok(empty.includes('r33-keynote') && empty.includes('btnRecent33Keys'), '키가 없으면 AI 키 설정 안내');
  assert.ok(appSrc.includes('bindRecent33Keys') && appSrc.includes('kb.addEventListener("click", openSettings)'));
});

test('v24 committee 실행: 최근 33회차 AI 3인 1조합 → 각 1조합(6개)·공통 번호·⭐ 관심표·프롬프트 미리보기·키 설정 안내', async () => {
  const storage = makeStorage();
  const { app, nodes } = openApp(storage, '?v=24');
  /* pair 탭에서 실행해도 연산은 🏛️ AI 위원회 탭으로 자동 이동해서 끝난다 */
  assert.equal(app.state.mode, 'committee');
  app.runRecent33Now();
  const ok = await waitFor(() => app.state.recent33 && !app.state.recent33Busy);
  assert.ok(ok);
  const res = app.state.recent33;
  assert.equal(res.members.length, 3, 'AI 3명');
  res.members.forEach((m) => {
    assert.equal(m.numbers.length, 6, '각각 딱 1조합');
    assert.equal(new Set(m.numbers).size, 6);
  });
  const view = nodes['#recent33Result'].innerHTML;
  assert.equal((view.match(/class="r33-member"/g) || []).length, 3);
  assert.equal((view.match(/class="r33-ball/g) || []).length, 18);
  assert.ok(view.includes('최근 33회차 실제 당첨번호 조합'));
  assert.ok(view.includes('1222~1254회'));
  assert.ok(view.includes('공통 번호 (2명 이상 겹침)'));
  assert.equal((view.match(/data-fav-mode="recent33"/g) || []).length, 3, '각 위원 ⭐ 담기');
  assert.ok(view.includes('r33-keynote') && view.includes('btnRecent33Keys'));
  const pStart = view.indexOf('r33-prompt');
  const details = view.slice(pStart, view.indexOf('</details>', pStart));
  assert.ok(details.includes('1254회 당첨번호 24·33·36·39·41·43'));
  assert.ok(!details.includes('1:1 공명'), '최근 33회차 프롬프트에 1:1 공명 없음');
  assert.ok(storage.getItem('lotto_recent33_v1'));
  /* 고정수/제외수 반영 */
  app.setSelection([7, 9], [1, 2, 3, 4, 5, 6, 8, 10]);
  app.runRecent33Now();
  const ok2 = await waitFor(() => app.state.recent33 && app.state.recent33.fixed && app.state.recent33.fixed.length === 2 && !app.state.recent33Busy);
  assert.ok(ok2);
  app.state.recent33.members.forEach((m) => {
    assert.ok(m.numbers.includes(7) && m.numbers.includes(9));
    [1, 2, 3, 4, 5, 6, 8, 10].forEach((n) => assert.ok(!m.numbers.includes(n)));
  });
  const view2 = nodes['#recent33Result'].innerHTML;
  assert.ok(view2.includes('🔒 고정수 07·09 반영'));
  assert.ok(view2.includes('🚫 제외수 8개 반영'));
  /* 키가 있으면 AI 키 설정 안내는 사라진다 */
  app.state.committee = C.defaultCommittee();
  app.state.committee.slots[0].key = 'AIzaFAKEKEY1234567890';
  app.renderRecent33();
  assert.ok(!nodes['#recent33Result'].innerHTML.includes('r33-keynote'), '키가 있으면 안내 숨김');
});

/* ───────────── 4. 두 메뉴의 독립성 · 딥링크 ───────────── */

test('v24 독립성: ⚛️ 1:1 공명 ↔ 🏛️ AI 위원회를 오가도 서로의 화면·상태를 섞지 않는다', async () => {
  const { app, nodes } = openApp(makeStorage(), '?v=24');
  assert.equal(app.state.mode, 'committee');
  /* pair 로 이동 → v22 화면 */
  app.switchMode('pair');
  assert.equal(app.state.mode, 'pair');
  assert.equal(nodes['#recent33Card'].hidden, true);
  assert.equal(nodes['#pairRules'].hidden, false);
  assert.equal(nodes['#stageCard'].hidden, false);
  assert.equal(nodes['#bottomBar'].hidden, false);
  assert.equal(nodes['#btnIssue'].textContent, '⚛️ 1:1 정밀 스캔');
  /* pair 에서 최근 33회차를 실행하면 🏛️ AI 위원회 탭으로 넘어간다 */
  app.runRecent33Now();
  assert.equal(app.state.mode, 'committee', '실행은 AI 위원회 탭에서');
  assert.equal(nodes['#recent33Card'].hidden, false);
  assert.equal(nodes['#stageCard'].hidden, true);
  const ok = await waitFor(() => app.state.recent33 && !app.state.recent33Busy);
  assert.ok(ok);
  /* 다시 pair — 최근 33회차 결과는 pair 결과 카드에 섞이지 않는다 */
  app.switchMode('pair');
  assert.equal(nodes['#recent33Card'].hidden, true);
  assert.equal(nodes['#pairRules'].hidden, false);
  assert.ok(!nodes['#resultBody'].innerHTML.includes('r33'), 'pair 결과에 최근 33회차 카드 없음');
  /* 관심표 담기(최근 33회차 모드)는 관심표 탭 recent33 섹션에 모인다 */
  const nums = app.state.recent33.members[0].numbers;
  app.toggleFavorite('recent33', nums, { label: '🌌 최근 33회차 · 1번 위원' });
  app.switchMode('total');
  assert.ok(nodes['#favMenus'].innerHTML.includes('🌌 최근 33회차 AI 3인'));
});

test('v24 딥링크: 기본은 🌌 다중통계, ?v=22 → ⚛️ 1:1 공명, ?v=23·?v=24 → 🏛️ AI 위원회, ?v=3 → 구 내부 원탁(council)', () => {
  const base = openApp(makeStorage());
  assert.equal(base.app.state.mode, 'multi');
  const v22 = openApp(makeStorage(), '?v=22');
  assert.equal(v22.app.state.mode, 'pair');
  assert.equal(v22.nodes['#recent33Card'].hidden, true);
  assert.equal(v22.nodes['#pairRules'].hidden, false);
  for (const q of ['?v=23', '?v=24']) {
    const c = openApp(makeStorage(), q);
    assert.equal(c.app.state.mode, 'committee', q);
    assert.equal(c.nodes['#recent33Card'].hidden, false, q);
  }
  const v3 = openApp(makeStorage(), '?v=3');
  assert.equal(v3.app.state.mode, 'council');
  assert.equal(v3.nodes['#committeeCard'].hidden, false, '구 내부 위원회 원탁은 council 로 유지');
});

/* ───────────── 5. 배포 ───────────── */

test('v24 배포: sw.js 캐시 v40 · v40 이력 · 단일 HTML 동기화 · 메타 설명에 🏛️ AI 위원회', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v40';/);
  assert.match(sw, /v40: '🍀 AI 로또 발급기' v24/);
  assert.match(sw, /v39: '🍀 AI 로또 발급기' v23/, '이전 이력도 남는다');
  assert.match(sw, /v38: '🍀 AI 로또 발급기' v22/);
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('🏛️ AI 위원회'), '메타 설명·본문에 🏛️ AI 위원회');
  assert.ok(html.includes('id="recent33Card"') && html.includes('id="btnRecent33"'));
  assert.ok(html.includes('if (v === "23" || v === "24") S.mode = "committee"'), '?v=24 딥링크');
  assert.ok(html.includes('if (v === "22") S.mode = "pair"'), '?v=22 딥링크 유지');
  assert.ok(!html.includes('data-ai-source'), 'v24: 소스 전환 칩 제거');
  assert.ok(!html.includes('r33-min'), 'v24: r33-min 무대 숨김 제거');
  assert.ok(!html.includes('setAiSource'), 'v24: setAiSource 제거');
  assert.ok(!html.includes('3/6/9Hz'), '메타 설명에 3/6/9Hz 없음');
  assert.ok(html.includes('RECENT33_WINDOW = 33'));
  /* core.js 에도 AI 위원회 모드가 있다 */
  assert.ok(coreSrc.includes('id: "committee", emoji: "🏛️", name: "AI 위원회"'));
});
