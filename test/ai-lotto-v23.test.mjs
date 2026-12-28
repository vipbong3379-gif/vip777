// test/ai-lotto-v23.test.mjs
// 🎱 AI 로또 v23 — 「🌌 최근 33회차 · AI 3인 1조합 (다중우주 480우주 수렴 × 최근 33회차 확률 상위 결합)」
//   ① 1:1 공명이 아닌 최근 33회차 실제 당첨번호 조합 33세트를 입력으로 사용 (recentDrawsSummary)
//   ② 다중우주 480우주 수렴 + 최근 33회차 확률 상위를 저마다 다른 비율로 결합한 AI 3인
//      (🌌 다중우주 결합파 70:30 · ⚖️ 균형 결합파 50:50 · 📊 확률 결합파 30:70)이 각각 딱 1조합(6개)씩 + 이유 한 줄
//   ③ 2명 이상 겹친 공통 번호 · 고정수/제외수 · ⭐ 관심표(recent33) · AI 프롬프트에 최근 33회차 당첨 조합(1:1 공명 아님)
//   ④ (v24) 화면: 🏛️ AI 위원회(committee) 단독 탭 — 최근 33회차 카드·실행 버튼·3인 카드만 깔끔하게.
//      ⚛️ 1:1 공명(pair)은 v22 그대로(3룰 칩 + 3D 무대 + 9회차 결과 + 화면 안 룰 심의)로 분리·복원
//   ⑤ sw.js 캐시 v40 · 단일 HTML 동기화 · ?v=23/?v=24 → 🏛️ AI 위원회 탭 딥링크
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
const LAST = rawDraws[rawDraws.length - 1];
const WIN = rawDraws.slice(rawDraws.length - 33);
const S = C.recentDrawsSummary(STATS, 33);

/* ───────────── 1. 최근 33회차 실제 당첨번호 조합 정리 ───────────── */

test('v23 최근 33회차: 실제 당첨번호 33세트(1224~1256회)를 회차·6개·보너스와 함께 정리한다', () => {
  assert.equal(C.RECENT33_WINDOW, 33);
  assert.equal(C.RECENT33_UNIVERSES, 480);
  assert.equal(S.ok, true);
  assert.equal(S.count, 33);
  assert.equal(S.window, 33);
  assert.equal(S.earliest, WIN[0][0]);
  assert.equal(S.latest, LAST[0]);
  assert.equal(S.span, '1224~1256');
  assert.equal(S.draws.length, 33, '최신 회차부터 33세트');
  assert.equal(S.draws[0].round, LAST[0], 'draws[0] 이 최신 회차');
  assert.deepEqual(plain(S.draws[0].numbers), LAST[2].slice().sort((a, b) => a - b));
  assert.equal(S.draws[32].round, WIN[0][0], 'draws[32] 가 가장 오래된 회차');
  S.draws.forEach((d) => {
    assert.equal(d.numbers.length, 6);
    assert.equal(new Set(d.numbers).size, 6);
    assert.ok(d.numbers.every((n) => n >= 1 && n <= 45));
    assert.ok(d.numbers.every((n, i) => i === 0 || d.numbers[i - 1] < n), '오름차순');
  });
  assert.equal(S.totalAppear, 33 * 6);
  assert.equal(S.avgCount, 4.4);
  /* 1254회 번호는 최신 회차 당첨(이월 후보)으로 표시된다 */
  assert.deepEqual(plain(S.latestNumbers), LAST[2].slice().sort((a, b) => a - b));
});

test('v23 최근 33회차: 번호별 출현 빈도·확률·미출현 간격·연속 흐름·이월을 직접 재계산과 맞춘다', () => {
  /* 직접 재계산 */
  const cnt = {}, lastSeen = {}, streak = {}, carry = {};
  for (let n = 1; n <= 45; n++) { cnt[n] = 0; lastSeen[n] = -1; streak[n] = 0; carry[n] = 0; }
  WIN.forEach((r, i) => {
    r[2].forEach((n) => {
      cnt[n]++; lastSeen[n] = i;
      if (i > 0 && WIN[i - 1][2].includes(n)) carry[n]++;
    });
  });
  for (let n = 1; n <= 45; n++) {
    let k = 0;
    for (let i = 32; i >= 0; i--) { if (WIN[i][2].includes(n)) k++; else break; }
    streak[n] = k;
  }
  assert.equal(S.ranking.length, 45);
  const byN = {};
  S.ranking.forEach((d) => { byN[d.n] = d; });
  for (let n = 1; n <= 45; n++) {
    const d = byN[n];
    assert.equal(d.count, cnt[n], n + '번 출현 횟수');
    assert.equal(d.gap, lastSeen[n] < 0 ? 33 : 32 - lastSeen[n], n + '번 미출현 간격');
    assert.equal(d.streak, streak[n], n + '번 연속 출현');
    assert.equal(d.carry, carry[n], n + '번 이월(연속 회차 출현) 횟수');
    assert.equal(d.probPct, Math.round((cnt[n] / 33) * 1000) / 10, n + '번 출현 확률(%)');
    assert.equal(d.carriedLatest, LAST[2].includes(n), n + '번 최신 회차 당첨(이월 후보)');
  }
  /* 순위: 출현 횟수 내림차순 → 연속 → 간격 → 번호 */
  for (let i = 1; i < S.ranking.length; i++) {
    const a = S.ranking[i - 1], b = S.ranking[i];
    assert.ok((a.count > b.count) || (a.count === b.count && (a.streak > b.streak ||
      (a.streak === b.streak && (a.gap < b.gap || (a.gap === b.gap && a.n < b.n))))), '정렬 기준');
    assert.equal(a.rank, i);
  }
  /* 실제 값 (v25 · 1224~1256회 기준) — 18번 9회(27.3%) 1위, 16번 8회(24.2%)·1회 쉼, 23번 7회·최신 2연속 */
  assert.equal(S.ranking[0].n, 18);
  assert.equal(S.ranking[0].count, 9);
  assert.equal(S.ranking[0].probPct, 27.3);
  assert.equal(byN[16].count, 8);
  assert.equal(byN[16].gap, 1);
  assert.equal(byN[23].streak, 2);
  assert.equal(byN[23].gap, 0);
  assert.deepEqual(plain(S.top), [18, 16, 13, 23, 42, 9]);
  assert.ok(S.carryNumbers.length > 0 && S.carryNumbers[0].count >= 2, '이월 횟수 상위');
  assert.ok(Array.isArray(S.missedNumbers));
  /* 33회라 모든 번호가 최소 한 번은 나왔다 → 미출현 없음 */
  assert.equal(S.missedNumbers.length, 0);
});

test('v23 최근 33회차: 다른 회차 수(예: 10회)·빈 데이터에서도 안전하다', () => {
  const s10 = C.recentDrawsSummary(STATS, 10);
  assert.equal(s10.count, 10);
  assert.equal(s10.span, '1247~1256');
  assert.equal(s10.draws.length, 10);
  const empty = C.recentDrawsSummary({ draws: [] }, 33);
  assert.equal(empty.ok, false);
  assert.equal(empty.count, 0);
  assert.deepEqual(plain(empty.top), []);
});

/* ───────────── 2. AI 3인 결합 관점 · 내장 엔진 3조합 ───────────── */

test('v23 관점: AI 3인은 다중우주 480우주 수렴 + 최근 33회차 확률 상위를 다른 비율로 결합한다', () => {
  assert.equal(C.RECENT33_PERSPECTIVES.length, 3, '딱 3명');
  assert.deepEqual(Array.from(C.RECENT33_PERSPECTIVES.map((p) => p.id)), ['mv70', 'mix50', 'prob70']);
  assert.deepEqual(Array.from(C.RECENT33_PERSPECTIVES.map((p) => p.emoji)), ['🌌', '⚖️', '📊']);
  for (const p of C.RECENT33_PERSPECTIVES) {
    assert.ok(Math.abs(p.mv + p.prob - 1) < 1e-9, p.id + ' 결합 비중 합 1');
    assert.ok(p.mv > 0 && p.prob > 0, p.id + ' 두 관점을 모두 결합');
    assert.ok(p.name.includes('결합'), p.name);
    assert.ok(p.tag.includes('480우주 수렴') && p.tag.includes('33회 확률'));
  }
  assert.equal(C.RECENT33_PERSPECTIVES[0].mv, 0.7);
  assert.equal(C.RECENT33_PERSPECTIVES[1].mv, 0.5);
  assert.equal(C.RECENT33_PERSPECTIVES[2].mv, 0.3);
  assert.equal(C.recent33PerspectiveInfo('없는id').id, 'mv70');
});

test('v23 코어: runRecent33Local — AI 3인이 각각 딱 1조합(6개)씩, 공통 번호까지 계산한다', () => {
  const r = C.runRecent33Local({ stats: STATS, seed: 'v23-core' });
  assert.equal(r.ok, true);
  assert.equal(r.mode, 'recent33');
  assert.equal(r.window, 33);
  assert.equal(r.count, 33);
  assert.equal(r.span, '1224~1256');
  assert.equal(r.members.length, 3, '딱 3명');
  r.members.forEach((m, i) => {
    assert.equal(m.index, i + 1);
    assert.equal(m.perspective, C.RECENT33_PERSPECTIVES[i].id);
    assert.equal(m.emoji, C.RECENT33_PERSPECTIVES[i].emoji);
    assert.equal(m.name, C.RECENT33_PERSPECTIVES[i].name);
    assert.equal(m.demo, true);
    assert.equal(m.ai, false);
    assert.equal(m.numbers.length, 6, '한 명당 딱 1조합');
    assert.equal(new Set(m.numbers).size, 6);
    assert.ok(m.numbers.every((n) => n >= 1 && n <= 45));
    assert.deepEqual(plain(m.numbers), plain(m.numbers).slice().sort((a, b) => a - b));
    assert.ok(m.reason && m.reason.length > 3 && m.reason.length <= 60, '이유 한 줄');
    assert.ok(/480우주|33회차 확률/.test(m.reason), m.reason);
  });
  /* 공통 번호 = 2명 이상 겹친 번호 (3명 겹침은 count 3) */
  const counts = {};
  r.members.forEach((m) => m.numbers.forEach((n) => { counts[n] = (counts[n] || 0) + 1; }));
  const expectCommon = Object.keys(counts).map(Number).filter((n) => counts[n] >= 2).sort((a, b) => a - b);
  assert.deepEqual(plain(r.commonNumbers), expectCommon);
  assert.deepEqual(plain(r.commonNumbers).slice().sort((a, b) => a - b), plain(r.commonNumbers), '공통 번호 오름차순');
  assert.equal(r.common.members, 3);
  r.common.dupes.forEach((d) => {
    assert.equal(d.count, counts[d.n]);
    assert.ok(d.count >= 2);
    assert.equal(d.who.length, d.count);
  });
  assert.equal(r.commonCommon === undefined, true);
  /* summary 는 저장·화면용 요약 */
  assert.equal(r.summary.count, 33);
  assert.equal(r.summary.draws.length, 33);
  assert.equal(r.summary.ranking.length, 24);
  assert.deepEqual(plain(r.summary.top), plain(S.top));
  /* 같은 시드 → 같은 조합 (결정론) */
  const again = C.runRecent33Local({ stats: STATS, seed: 'v23-core' });
  assert.deepEqual(plain(again.members.map((m) => m.numbers)), plain(r.members.map((m) => m.numbers)));
});

test('v23 코어: 고정수는 반드시 넣고 제외수는 빼며, 그래도 3명 각 1조합(6개)이다', () => {
  const fixed = [7, 9, 11];
  const excluded = [1, 2, 3, 4, 5, 6, 8, 10, 12, 13, 14, 15, 16, 17, 18];
  const r = C.runRecent33Local({ stats: STATS, seed: 'v23-sel', fixed, excluded });
  assert.equal(r.ok, true);
  assert.equal(r.members.length, 3);
  r.members.forEach((m) => {
    assert.equal(m.numbers.length, 6);
    fixed.forEach((n) => assert.ok(m.numbers.includes(n), '고정수 ' + n + ' 포함'));
    excluded.forEach((n) => assert.ok(!m.numbers.includes(n), '제외수 ' + n + ' 제외'));
  });
  assert.deepEqual(plain(r.fixed), [7, 9, 11]);
  assert.equal(r.excluded.length, excluded.length);
  const bad = C.runRecent33Local({ stats: STATS, fixed: [1, 2, 3, 4, 5, 6], excluded: [] });
  assert.equal(bad.ok, false, '고정수 6개는 안 된다');
});

/* ───────────── 3. 실제 AI 호출 경로 · 프롬프트(최근 33회차 조합) ───────────── */

test('v23 프롬프트: 최근 33회차 실제 당첨번호 33세트가 입력이고 「1:1 공명」이 아니다', async () => {
  const comm = C.defaultCommittee();
  comm.slots[0].key = 'AIzaFAKEKEY1234567890';
  comm.slots[1].key = 'gsk_FAKEKEY1234567890';
  comm.slots[2].key = 'sk-ant-FAKEKEY1234567890';
  const prompts = [];
  const out = await C.runRecent33AI({
    stats: STATS, seed: 'v23-ai', committee: comm,
    diversityGuard: false, /* v26: 이 테스트는 AI 응답이 그대로 남는지(분산 후처리 전)를 본다 */
    callAI: (member, prompt) => {
      prompts.push(prompt);
      return Promise.resolve({ text: JSON.stringify({ numbers: [5, 12, 19, 27, 33, 41], reason: '결합 테스트' }), model: 'test-model' });
    }
  });
  assert.equal(prompts.length, 3, '키 3개 = AI 3명');
  assert.equal(out.members.length, 3);
  out.members.forEach((m, i) => {
    assert.equal(m.demo, false);
    assert.equal(m.ai, true);
    assert.equal(m.model, 'test-model');
    assert.deepEqual(plain(m.numbers), [5, 12, 19, 27, 33, 41]);
    assert.equal(m.reason, '결합 테스트');
    const p = prompts[i];
    assert.ok(!p.includes('1:1 공명'), '프롬프트에 1:1 공명 없음');
    assert.ok(p.includes('최근 33회차'), '최근 33회차 제목');
    assert.ok(p.includes('1224~1256회'), '최근 33회차 범위');
    assert.equal((p.match(/회 당첨번호 /g) || []).length, 33, '실제 당첨번호 33세트가 모두 들어간다');
    assert.ok(p.includes('1256회 당첨번호 09·10·15·21·23·40'), '최신 회차 당첨번호 조합');
    assert.ok(p.includes('1224회 당첨번호 '), '가장 오래된 회차 당첨번호 조합');
    assert.ok(p.includes('480우주 수렴 상위'), '다중우주 480우주 수렴 자료');
    assert.ok(p.includes('최근 33회차 확률 상위'), '확률 상위 자료');
    assert.ok(p.includes('출현 빈도·확률·미출현 간격'), '빈도·확률·간격');
    assert.ok(p.includes('이월 후보'), '이월 후보');
    assert.ok(p.includes('딱 1조합'), '1조합만');
    assert.ok(p.includes('JSON'), 'JSON 출력 지시');
    /* v26: 슬롯 성향(defaultCommittee 1·2·3번 슬롯 = stat·contrarian·flow)이 그대로 반영된다 */
    const view = C.recent33ViewOf(comm.slots[i].perspective);
    assert.ok(p.includes(view.name), '슬롯 성향 이름');
    assert.ok(p.includes(Math.round(view.mv * 100) + '%'), '다중우주 비중');
  });
  assert.ok(prompts[0].includes('30% + 최근 33회차 확률 상위 70%'));
  assert.ok(prompts[1].includes('30% + 최근 33회차 확률 상위 70%'));
  assert.ok(prompts[2].includes('30% + 최근 33회차 확률 상위 70%'));
  /* 공통 번호: 세 명이 같은 6개 → 6개 모두 3명 공통 */
  assert.equal(out.commonNumbers.length, 6);
  assert.equal(out.common.dupes[0].count, 3);
});

test('v23 AI: 키가 없으면 내장 엔진 3명이 같은 관점으로 계산하고 AI를 부르지 않는다', async () => {
  let called = 0;
  const out = await C.runRecent33AI({
    stats: STATS, seed: 'v23-demo', committee: C.defaultCommittee(),
    callAI: () => { called++; return Promise.resolve('{}'); }
  });
  assert.equal(called, 0);
  assert.equal(out.demo, true);
  assert.equal(out.members.length, 3);
  out.members.forEach((m) => { assert.equal(m.demo, true); assert.equal(m.ai, false); assert.equal(m.numbers.length, 6); });
});

test('v23 AI: 키가 1개뿐이어도 결과는 항상 3명(1명 AI + 2명 내장) 3조합, 실패해도 내장으로 대신한다', async () => {
  const comm = C.defaultCommittee();
  comm.slots[0].key = 'AIzaFAKEKEY1234567890';
  let called = 0;
  const okOut = await C.runRecent33AI({
    stats: STATS, seed: 'v23-one', committee: comm,
    callAI: () => { called++; return Promise.resolve({ text: JSON.stringify({ numbers: [1, 2, 3, 4, 5, 7], reason: 'ok' }) }); }
  });
  assert.equal(called, 1);
  assert.equal(okOut.members.length, 3);
  assert.equal(okOut.members[0].ai, true);
  assert.equal(okOut.members[1].demo, true);
  assert.equal(okOut.members[2].demo, true);
  okOut.members.forEach((m) => assert.equal(m.numbers.length, 6));

  const failOut = await C.runRecent33AI({
    stats: STATS, seed: 'v23-fail', committee: comm,
    callAI: () => Promise.reject(new Error('boom'))
  });
  assert.equal(failOut.members.length, 3);
  assert.equal(failOut.members[0].ai, false);
  assert.equal(failOut.members[0].demo, false, '키 슬롯 위원은 AI 실패 → 내장 대체');
  assert.ok(failOut.members[0].note.includes('boom'), failOut.members[0].note);
  failOut.members.forEach((m) => assert.equal(m.numbers.length, 6));
});

/* ───────────── 4. 저장 스냅숏 ───────────── */

test('v23 스냅숏: 최근 33회차 결과를 저장 모양으로 줄이고 되살려도 3명·공통·요약이 그대로다', () => {
  const r = C.runRecent33Local({ stats: STATS, seed: 'v23-snap' });
  const snap = C.recent33Snapshot(r);
  assert.equal(snap.v, 23);
  assert.equal(snap.mode, 'recent33');
  assert.equal(snap.count, 33);
  assert.equal(snap.span, '1224~1256');
  assert.equal(snap.members.length, 3);
  assert.equal(snap.summary.draws.length, 33);
  assert.equal(snap.summary.ranking.length, 24);
  assert.deepEqual(plain(snap.commonNumbers), plain(r.commonNumbers));
  const back = C.normalizeRecent33(JSON.parse(JSON.stringify(snap)));
  assert.deepEqual(plain(back.members.map((m) => m.numbers)), plain(r.members.map((m) => m.numbers)));
  assert.deepEqual(plain(back.members.map((m) => m.reason)), plain(r.members.map((m) => m.reason)));
  assert.deepEqual(plain(back.commonNumbers), plain(r.commonNumbers));
  assert.equal(back.summary.count, 33);
  assert.equal(C.normalizeRecent33(null), null);
  assert.equal(C.normalizeRecent33({ members: [] }), null);
  /* save → load */
  C.saveRecent33(r);
  const loaded = C.loadRecent33();
  assert.ok(loaded && loaded.members.length === 3);
  assert.deepEqual(plain(loaded.members[0].numbers), plain(r.members[0].numbers));
});

/* ───────────── 5. 화면 — 기본 소스 recent33, 3명 1조합만 깔끔하게 ───────────── */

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

test('v23 화면 HTML: 최근 33회차 카드 · 실행 버튼 · 3인 카드 CSS 가 body/style 에 있고, 소스 칩·r33-min 은 사라졌다', () => {
  assert.ok(body.includes('id="recent33Card"'));
  assert.ok(body.includes('id="recent33Result"') && body.includes('id="recent33Meta"'));
  assert.ok(body.includes('id="btnRecent33"'));
  assert.ok(body.includes('🎲 AI 3인 번호 뽑기 (최근 33회차)'), 'v26: 뽑기 버튼 글씨');
  assert.ok(body.includes('🏛️ AI 위원회 · 🌌 최근 33회차 · AI 3인 1조합'), 'v24: AI 위원회 탭 전용 카드 제목');
  /* v24 — pair 에 있던 소스 전환 칩·1:1 공명 안내·되돌아가기 버튼은 완전히 제거 */
  assert.ok(!body.includes('data-ai-source'), '소스 전환 칩 없음');
  assert.ok(!body.includes('id="recent33PairNote"'), '1:1 공명 소스 안내 없음');
  assert.ok(!body.includes('id="btnRecent33Back"'));
  for (const cls of ['.r33-card', '.r33-run', '.r33-member', '.r33-ball', '.r33-common-chips', '.r33-window', '.r33-keynote', '.r33-keybtn']) {
    assert.ok(css.includes(cls), cls);
  }
  assert.ok(!css.includes('.stage-card.r33-min'), 'r33-min 무대 숨김 없음');
  assert.ok(!css.includes('.r33-src'), '소스 칩 CSS 없음');
  assert.ok(!css.includes('.r33-pair-note'), '1:1 공명 소스 안내 CSS 없음');
  assert.ok(appSrc.includes('runRecent33Now') && appSrc.includes('recent33MemberCardHtml') && appSrc.includes('recent33KeyHintHtml'));
  assert.ok(!appSrc.includes('setAiSource') && !appSrc.includes('applyAiSourceUI'), 'v24: 소스 전환 함수 제거');
  /* 즐겨찾기 메뉴에 recent33 추가 */
  assert.ok(C.FAVORITE_MODES.includes('recent33'));
  assert.ok(C.FAVORITE_MODE_LABEL.recent33.includes('최근 33회차'));
  const fav = C.favoriteEntry('recent33', [1, 2, 3, 4, 5, 6], { label: '🌌 최근 33회차 · 1번 🌌 다중우주 결합파' });
  assert.ok(fav && fav.mode === 'recent33' && fav.numbers.length === 6);
});

test('v23 화면: ?v=23 · ?v=24 이면 🏛️ AI 위원회 탭이 최근 33회차 카드로 열리고, 1:1 공명 영역(3룰·무대·심의)은 숨겨져 있다', () => {
  for (const q of ['?v=23', '?v=24']) {
    const { app, nodes } = openApp(makeStorage(), q);
    assert.equal(app.state.mode, 'committee', q + ' → AI 위원회 탭');
    assert.equal(nodes['#recent33Card'].hidden, false, q + ': 최근 33회차 카드가 보인다');
    assert.notEqual((nodes['#recent33RunRow'] || {}).hidden, true, q + ': 실행 버튼 보임');
    assert.equal(nodes['#stageCard'].hidden, true, q + ': 1:1 공명 무대 숨김');
    assert.equal(nodes['#pairRules'].hidden, true, q + ': 1:1 공명 룰 칩 숨김');
    assert.equal(nodes['#pairCommitteeCard'].hidden, true, q + ': 화면 안 룰 심의 패널 숨김');
    assert.equal(nodes['#resultCard'].hidden, true, q + ': 발급 결과 카드 숨김');
    assert.equal(nodes['#aiCard'].hidden, true);
    assert.equal(nodes['#bottomBar'].hidden, true, q + ': 하단 발급 바 숨김');
    assert.equal(nodes['#committeeCard'].hidden, true, '구 내부 위원회 결과표도 숨김');
    assert.equal(nodes['#accumCard'].hidden, true);
    assert.equal(nodes['#padCard'].hidden, false, q + ': 고정수/제외수 번호판은 그대로');
    assert.equal(nodes['#stageTitle'].textContent, '🏛️ AI 위원회');
    const empty = nodes['#recent33Result'].innerHTML;
    assert.ok(empty.includes('아직 뽑지 않았어요'), '실행 전 안내');
    assert.ok(empty.includes('1224~1256회'), '안내에 최근 33회차 범위');
    assert.ok(empty.includes('btnRecent33Keys') && empty.includes('⚙️ AI 키 설정'), 'v24: 키가 없으면 AI 키 설정 안내');
  }
});

test('v23 화면: 실행하면 AI 3인 카드(각 1조합 · 6개)와 공통 번호·33회차 요약·⭐ 담기·키 설정 안내가 그려진다', async () => {
  const storage = makeStorage();
  const { app, nodes } = openApp(storage, '?v=24');
  app.runRecent33Now();
  const ok = await waitFor(() => app.state.recent33 && !app.state.recent33Busy);
  assert.ok(ok, '최근 33회차 결과');
  const res = app.state.recent33;
  assert.equal(res.members.length, 3);
  const view = nodes['#recent33Result'].innerHTML;
  assert.equal((view.match(/class="r33-member"/g) || []).length, 3, '딱 3명 카드');
  assert.equal((view.match(/class="r33-ball/g) || []).length, 18, '3명 × 6개 = 18공 (공통 표시 포함)');
  assert.equal((view.match(/class="r33-m-no"/g) || []).length, 3);
  assert.ok(view.includes('🌌 다중우주 결합파') && view.includes('⚖️ 균형 결합파') && view.includes('📊 확률 결합파'));
  assert.ok(view.includes('480우주 수렴 70% + 33회 확률 30%'));
  assert.ok(view.includes('최근 33회차 실제 당첨번호 조합'));
  assert.ok(view.includes('1224~1256회'));
  assert.ok(view.includes('공통 번호 (2명 이상 겹침)'));
  assert.ok(view.includes('r33-keynote') && view.includes('btnRecent33Keys'), '키가 없으면 AI 키 설정 안내');
  res.members.forEach((m) => {
    m.numbers.forEach((n) => assert.ok(view.includes(C.pad2(n))));
    assert.ok(view.includes(m.reason), '이유 한 줄 ' + m.reason);
  });
  /* ⭐ 담기 버튼(관심표) — recent33 모드 */
  assert.equal((view.match(/data-fav-mode="recent33"/g) || []).length, 3, '3명 각각 ⭐ 버튼');
  assert.ok(nodes['#recent33Meta'].textContent.includes('1224~1256회'));
  assert.ok(nodes['#recent33Meta'].textContent.includes('AI 3명'));
  /* localStorage 에 저장 → 다시 열어도 복원 */
  assert.ok(storage.getItem('lotto_recent33_v1'), '결과 저장');
  const { app: app2 } = openApp(storage, '?v=24');
  assert.ok(app2.state.recent33 && app2.state.recent33.members.length === 3, '저장된 결과 복원');
  /* AI 프롬프트 미리보기에는 최근 33회차 조합이 들어가고 1:1 공명은 없다 */
  const pStart = view.indexOf('r33-prompt');
  const details = view.slice(pStart, view.indexOf('</details>', pStart));
  assert.ok(details.includes('1256회 당첨번호 09·10·15·21·23·40'));
  assert.ok(!details.includes('1:1 공명'), '프롬프트에 1:1 공명 없음');
});

test('v23 화면: ⭐ 관심표 담기·고정수/제외수가 최근 33회차 3조합에도 똑같이 동작한다', async () => {
  const storage = makeStorage();
  const { app, nodes } = openApp(storage, '?v=24');
  app.setSelection([7, 9], [1, 2, 3, 4, 5, 6, 8, 10]);
  app.runRecent33Now();
  const ok = await waitFor(() => app.state.recent33 && !app.state.recent33Busy);
  assert.ok(ok);
  app.state.recent33.members.forEach((m) => {
    assert.ok(m.numbers.includes(7) && m.numbers.includes(9), '고정수 포함');
    [1, 2, 3, 4, 5, 6, 8, 10].forEach((n) => assert.ok(!m.numbers.includes(n), '제외수 제외'));
  });
  const view = nodes['#recent33Result'].innerHTML;
  assert.ok(view.includes('🔒 고정수 07·09 반영'));
  assert.ok(view.includes('🚫 제외수 8개 반영'));
  /* ⭐ 토글 */
  const nums = app.state.recent33.members[0].numbers;
  const added = app.toggleFavorite('recent33', nums, { label: '🌌 최근 33회차 · 1번 🌌 다중우주 결합파' });
  assert.equal(added, true);
  assert.equal(app.state.favorites.length, 1);
  assert.equal(app.state.favorites[0].mode, 'recent33');
  assert.ok(app.state.favorites[0].label.includes('최근 33회차'));
  /* 관심표 탭에 최근 33회차 섹션이 나온다 */
  app.switchMode('total');
  assert.ok(nodes['#favMenus'].innerHTML.includes('🌌 최근 33회차 AI 3인'));
});

test('v24 화면: 🏛️ AI 위원회와 ⚛️ 1:1 공명은 완전히 분리된 독립 메뉴 — pair 는 v22 그대로다', async () => {
  const { app, nodes } = openApp(makeStorage(), '?v=22');
  /* ① pair 탭은 v22 원형: 3룰 칩 + 3D 공명 무대 + 9회차 결과 자리 + 화면 안 룰 심의 */
  assert.equal(app.state.mode, 'pair');
  assert.equal(nodes['#recent33Card'].hidden, true, 'pair 탭에는 최근 33회차 카드가 없다');
  assert.equal(nodes['#pairRules'].hidden, false, '1:1 공명 룰 칩 보임');
  assert.equal(nodes['#stageCard'].hidden, false, '1:1 공명 무대 보임');
  assert.ok(!nodes['#stageCard'].classList.contains('r33-min'), 'v23 의 r33-min 무대 숨김 없음');
  assert.equal(nodes['#resultCard'].hidden, false, '1:1 공명 결과 카드 보임');
  assert.equal(nodes['#bottomBar'].hidden, false, '1:1 정밀 스캔 하단 바 보임');
  assert.equal(nodes['#padCard'].hidden, false);
  assert.equal(nodes['#btnIssue'].textContent, '⚛️ 1:1 정밀 스캔');
  assert.equal(nodes['#stageTitle'].textContent, '⚛️ 1:1 공명');

  /* ② 🏛️ AI 위원회 탭으로 가면 최근 33회차 카드만 */
  app.switchMode('committee');
  assert.equal(app.state.mode, 'committee');
  assert.equal(nodes['#recent33Card'].hidden, false);
  assert.equal(nodes['#stageCard'].hidden, true);
  assert.equal(nodes['#pairRules'].hidden, true);
  assert.equal(nodes['#resultCard'].hidden, true);
  assert.equal(nodes['#bottomBar'].hidden, true);
  assert.equal(nodes['#padCard'].hidden, false);
  assert.equal(nodes['#stageTitle'].textContent, '🏛️ AI 위원회');

  /* ③ 다시 ⚛️ 1:1 공명으로 돌아와도 v22 그대로 */
  app.switchMode('pair');
  assert.equal(nodes['#recent33Card'].hidden, true);
  assert.equal(nodes['#pairRules'].hidden, false);
  assert.equal(nodes['#stageCard'].hidden, false);
  assert.equal(nodes['#btnIssue'].textContent, '⚛️ 1:1 정밀 스캔');
});

test('v23 화면: 기본 열기(파라미터 없음)는 🌌 다중통계이고, ⚛️ 1:1 공명 탭은 v22 그대로, 🏛️ AI 위원회 탭은 최근 33회차 화면이다', () => {
  const a = openApp(makeStorage());
  assert.equal(a.app.state.mode, 'multi');
  a.app.switchMode('pair');
  assert.equal(a.app.state.mode, 'pair');
  assert.equal(a.nodes['#recent33Card'].hidden, true, 'pair 탭에 최근 33회차 카드 없음');
  assert.equal(a.nodes['#pairRules'].hidden, false, '1:1 공명 룰 칩 보임');
  assert.equal(a.nodes['#stageCard'].hidden, false);
  a.app.switchMode('committee');
  assert.equal(a.app.state.mode, 'committee');
  assert.equal(a.nodes['#recent33Card'].hidden, false);
  assert.equal(a.nodes['#pairRules'].hidden, true);
  /* ?v=22 — v22 그대로 (룰 칩·무대 보임, 최근 33회차 카드 없음) */
  const b = openApp(makeStorage(), '?v=22');
  assert.equal(b.app.state.mode, 'pair');
  assert.equal(b.nodes['#pairRules'].hidden, false);
  assert.equal(b.nodes['#recent33Card'].hidden, true);
  assert.equal(b.nodes['#stageCard'].hidden, false);
  /* 구 내부 위원회 원탁 ?v=3 은 council 로 열린다 */
  const c = openApp(makeStorage(), '?v=3');
  assert.equal(c.app.state.mode, 'council');
  assert.equal(c.nodes['#committeeCard'].hidden, false);
});

/* ───────────── 6. 배포 ───────────── */

test('v23 배포: sw.js 캐시 v40 · v40/v39 이력 · 단일 HTML 동기화 · ?v=23/?v=24 딥링크', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v42';/);
  assert.match(sw, /v40: '🍀 AI 로또 발급기' v24/);
  assert.match(sw, /v39: '🍀 AI 로또 발급기' v23/);
  assert.match(sw, /v38: '🍀 AI 로또 발급기' v22/, '이전 이력도 남는다');
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('if (v === "23" || v === "24") S.mode = "committee"'), '?v=23/?v=24 딥링크');
  assert.ok(html.includes('if (v === "22") S.mode = "pair"'), '?v=22 딥링크 유지');
  assert.ok(html.includes('if (v === "3") S.mode = "council"'), '?v=3 구 내부 원탁 딥링크');
  assert.ok(html.includes('id="recent33Card"') && html.includes('id="btnRecent33"'));
  assert.ok(!html.includes('data-ai-source'), 'v24: 소스 전환 칩 제거');
  assert.ok(!html.includes('r33-min'), 'v24: r33-min 무대 숨김 제거');
  assert.ok(!html.includes('setAiSource'), 'v24: setAiSource 제거');
  assert.ok(html.includes('🌌 최근 33회차 · AI 3인 1조합'));
  assert.ok(html.includes('RECENT33_WINDOW = 33'));
  assert.ok(!html.includes('3/6/9Hz'), '메타 설명에 3/6/9Hz 없음');
});
