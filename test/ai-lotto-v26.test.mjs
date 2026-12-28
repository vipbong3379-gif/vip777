// test/ai-lotto-v26.test.mjs
// 🎱 AI 로또 v26 — 🏛️ AI 위원회 슬롯 성향 반영 · 🔀 위원 분산(겹침 ≤ 2) · 버튼 글씨 정리
//   ① AI 설정 슬롯의 실제 성향(stat·contrarian·flow·balance·multiverse)을 카드 제목·이모지·태그·
//      프롬프트 관점·내장 엔진 가중치에 그대로 반영. 키 없는 빈 슬롯(체험)만 기본 3관점 fallback.
//   ② 🔀 위원 분산 가드(기본 ON): 위원 3명 쌍별 겹침 최대 2개 — 프롬프트 다양성 가이드 + 내장 엔진 페널티 +
//      recent33Finalize 후처리(고정수 유지, 겹치는 번호를 점수·확률 순 비중복 후보로 교체).
//   ③ 고정수 3개 이상은 「고정수 + 2」로 완화하고 안내(가능한 최소 겹침).
//   ④ AI 실패로 내장 엔진이 대신해도 분산 유지 · AI가 같은 조합을 줘도 후처리에서 분산.
//   ⑤ 버튼 라벨「🎲 AI 3인 번호 뽑기 (최근 33회차)」· 토글 UI · 화면 분산 안내 · sw v42 · ?v=26 · v25 회귀.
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

function loadCore(extra = {}) {
  const ctx = vm.createContext(Object.assign({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout
  }, extra));
  ctx.window = ctx;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(JSON.stringify(rawDraws));
  vm.runInContext(html.slice(html.indexOf('/* @@LOTTO_CORE_START@@ */'), html.indexOf('/* @@LOTTO_CORE_END@@ */')), ctx);
  return { C: ctx.window.LottoCore, ctx };
}
const { C } = loadCore();
const STATS = C.defaultStats();

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _map: map
  };
}
/* 결정론적 rng — 최근 33회차 점수 재료(parts)를 테스트에서 직접 만들 때 쓴다 */
function lcgRng(seed = 12345) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}
function committeeWithSlots(specs) {
  const comm = C.defaultCommittee();
  specs.forEach((sp, i) => {
    comm.slots[i].provider = sp.provider || ['gemini', 'chatgpt', 'claude'][i];
    comm.slots[i].model = C.PROVIDERS[comm.slots[i].provider].model;
    comm.slots[i].key = sp.key == null ? 'AIzaFAKEKEY1234567890' : sp.key;
    if (sp.perspective) comm.slots[i].perspective = sp.perspective;
  });
  return comm;
}
function overlaps(members) {
  const out = [];
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      out.push(members[i].numbers.filter((n) => members[j].numbers.includes(n)).length);
    }
  }
  return out;
}

/* ───────────── 1. 관점 뷰 — 슬롯 성향 5종 · 기본 3관점 fallback ───────────── */

test('v26 관점 뷰: 슬롯 성향 5종(stat·contrarian·flow·balance·multiverse)이 기존 PERSPECTIVES 이름·이모지·태그 그대로 매핑된다', () => {
  const slotIds = ['stat', 'contrarian', 'flow', 'balance', 'multiverse'];
  const engines = ['stat', 'contrarian', 'flow', 'balance', 'multiverse'];
  slotIds.forEach((id, i) => {
    const v = C.recent33ViewOf(id);
    assert.equal(v.source, 'slot', id);
    assert.equal(v.engine, engines[i], id);
    assert.equal(v.emoji, C.PERSPECTIVES[i].emoji, id + ' 이모지');
    assert.equal(v.name, C.PERSPECTIVES[i].name, id + ' 제목');
    assert.equal(v.tag, C.PERSPECTIVES[i].tag, id + ' 태그');
    assert.equal(v.brief, C.PERSPECTIVES[i].brief, id + ' 관점 설명');
    assert.ok(v.recent33 && v.recent33.length > 6, id + ' 최근 33회차 적용 지침');
    assert.ok(Math.abs(v.mv + v.prob - 1) < 1e-9, id + ' 결합 비중 합 1');
  });
  assert.deepEqual([C.recent33ViewOf('stat').mv, C.recent33ViewOf('multiverse').mv], [0.3, 0.7]);
  assert.equal(C.recent33ViewOf('balance').mv, 0.5);
  /* 기본 3관점 fallback (빈 슬롯·체험 모드) */
  assert.deepEqual(['mv70', 'mix50', 'prob70'].map((id) => C.recent33ViewOf(id).source), ['default', 'default', 'default']);
  assert.deepEqual(['mv70', 'mix50', 'prob70'].map((id) => C.recent33ViewOf(id).emoji), ['🌌', '⚖️', '📊']);
  assert.equal(C.recent33ViewOf('없는id').id, 'mv70', '모르는 id → 기본 3관점 1번');
  assert.deepEqual(Array.from(C.RECENT33_PERSPECTIVES.map((p) => p.id)), ['mv70', 'mix50', 'prob70'], '기본 3관점 정의는 그대로');
  assert.deepEqual(Object.keys(C.RECENT33_SLOT_VIEWS).sort(), ['balance', 'contrarian', 'flow', 'multiverse', 'stat']);
});

test('v26 성향 반영(members): AI 설정 슬롯에 고른 성향이 위원 3인의 제목·이모지·태그·비중·엔진에 그대로 실린다', () => {
  const comm = committeeWithSlots([
    { perspective: 'contrarian' }, { perspective: 'balance' }, { perspective: 'multiverse' }
  ]);
  const ms = C.recent33Members(comm);
  assert.equal(ms.length, 3);
  assert.deepEqual(Array.from(ms.map((m) => m.perspective)), ['contrarian', 'balance', 'multiverse']);
  assert.deepEqual(Array.from(ms.map((m) => m.perspectiveSource)), ['slot', 'slot', 'slot']);
  assert.deepEqual(Array.from(ms.map((m) => m.emoji)), ['🌪️', '⚖️', '🌌']);
  assert.deepEqual(Array.from(ms.map((m) => m.name)), ['이변·역발상파', '균형·황금비파', '다중우주파']);
  assert.deepEqual(Array.from(ms.map((m) => m.tag)), ['차가운 번호 · 낮은 확률', '합계 138 · 홀짝 3:3', '480우주 수렴']);
  assert.deepEqual(Array.from(ms.map((m) => m.engine)), ['contrarian', 'balance', 'multiverse']);
  assert.deepEqual(Array.from(ms.map((m) => m.mv)), [0.3, 0.5, 0.7]);
  assert.deepEqual(Array.from(ms.map((m) => m.prob)), [0.7, 0.5, 0.3]);
  assert.deepEqual(Array.from(ms.map((m) => m.slotNo)), [1, 2, 3]);
  assert.deepEqual(Array.from(ms.map((m) => m.demo)), [false, false, false]);

  /* 키가 있는 슬롯이 뒤에 있어도 keyed 순서대로 성향을 가져온다 */
  const comm2 = committeeWithSlots([
    { perspective: 'stat', key: '' },
    { perspective: 'flow', key: 'gsk_FAKEKEY1234567890', provider: 'chatgpt' },
    { perspective: 'contrarian', key: 'gsk_FAKEKEY1234567890', provider: 'chatgpt' }
  ]);
  const ms2 = C.recent33Members(comm2);
  assert.equal(ms2[0].perspective, 'flow');
  assert.equal(ms2[0].slotNo, 2);
  assert.equal(ms2[1].perspective, 'contrarian');
  assert.equal(ms2[1].slotNo, 3);
  assert.equal(ms2[2].perspective, 'prob70', '빈 슬롯 자리는 기본 3관점 fallback');
  assert.equal(ms2[2].perspectiveSource, 'default');
  assert.equal(ms2[2].demo, true);

  /* 키가 없으면(체험 모드) 기본 3관점 그대로 */
  const demo = C.recent33Members(C.defaultCommittee());
  assert.deepEqual(Array.from(demo.map((m) => m.perspective)), ['mv70', 'mix50', 'prob70']);
  assert.deepEqual(Array.from(demo.map((m) => m.perspectiveSource)), ['default', 'default', 'default']);
  assert.deepEqual(Array.from(demo.map((m) => m.name)), ['다중우주 결합파', '균형 결합파', '확률 결합파']);
});

test('v26 프롬프트: 슬롯 성향(이름·태그·지침)과 다양성 가이드가 그대로 들어가고, 분산 OFF면 가이드가 빠진다', async () => {
  const comm = committeeWithSlots([
    { perspective: 'stat' }, { perspective: 'flow' }, { perspective: 'multiverse' }
  ]);
  const prompts = [];
  await C.runRecent33AI({
    stats: STATS, seed: 'v26-prompt', committee: comm,
    callAI: (member, prompt) => {
      prompts.push(prompt);
      return Promise.resolve({ text: JSON.stringify({ numbers: [5, 12, 19, 27, 33, 41], reason: '테스트' }), model: 'm' });
    }
  });
  assert.equal(prompts.length, 3);
  const views = [C.recent33ViewOf('stat'), C.recent33ViewOf('flow'), C.recent33ViewOf('multiverse')];
  prompts.forEach((p, i) => {
    assert.ok(p.includes(views[i].emoji + ' ' + views[i].name + '다.'), '첫 줄에 슬롯 성향 제목');
    assert.ok(p.includes(views[i].name) && p.includes(views[i].tag), '성향 이름·태그');
    assert.ok(p.includes('성향 지시:'), '성향 지시 줄');
    assert.ok(p.includes(views[i].recent33), '최근 33회차 적용 지침');
    assert.ok(p.includes('결합 비중은 다중우주(480우주 수렴) ' + Math.round(views[i].mv * 100) + '%'), '비중');
    assert.ok(p.includes('다양성 가이드(위원 분산 ON)'), '분산 가이드');
    assert.ok(p.includes('쌍별 겹침을 최대 2개'), '겹침 최대 2개');
    assert.ok(p.includes('고유 후보'), '관점 고유 후보');
    assert.ok(p.includes('최소 4개는 다른 위원과 다르게'), '다르게 고르기');
    assert.ok(p.includes('1224~1256회') && p.includes('1256회 당첨번호 09·10·15·21·23·40'), '최근 33회차 입력 유지');
    assert.ok(p.includes('480우주 수렴 상위') && p.includes('최근 33회차 확률 상위'), '공통 자료 유지');
    assert.ok(!p.includes('1:1 공명'), '1:1 공명 없음');
  });
  assert.ok(prompts[0].includes('30% + 최근 33회차 확률 상위 70%'), '정통 통계파 30:70');
  assert.ok(prompts[2].includes('70% + 최근 33회차 확률 상위 30%'), '다중우주파 70:30');
  assert.notEqual(prompts[0].split('고유 후보(다양성 참고): ')[1].split('\n')[0], prompts[1].split('고유 후보(다양성 참고): ')[1].split('\n')[0], '위원마다 고유 후보가 다르다');

  /* 분산 OFF → 다양성 가이드 없음 */
  const promptsOff = [];
  await C.runRecent33AI({
    stats: STATS, seed: 'v26-prompt-off', committee: comm, diversityGuard: false,
    callAI: (member, prompt) => {
      promptsOff.push(prompt);
      return Promise.resolve({ text: JSON.stringify({ numbers: [5, 12, 19, 27, 33, 41], reason: '테스트' }), model: 'm' });
    }
  });
  promptsOff.forEach((p) => {
    assert.ok(!p.includes('다양성 가이드'), '분산 OFF 프롬프트엔 가이드 없음');
    assert.ok(p.includes('성향 지시:'), '성향 지시는 그대로');
  });
});

/* ───────────── 2. 내장 엔진 가중치 — 관점마다 실제로 다르게 뽑는다 ───────────── */

test('v26 내장 엔진: 관점별 결합 가중치가 다르고(다중우주 mv↑·정통 통계 prob↑), 뽑는 번호의 성향도 실제로 갈린다', () => {
  const summary = C.recentDrawsSummary(STATS, 33);
  const sel = C.normalizeSelection([], []);
  const parts = C.recent33ScoreParts(summary, sel, lcgRng(12345));
  const lookup = {};
  summary.ranking.forEach((d) => { lookup[d.n] = d; });

  /* ① 결합 가중치 자체가 성향을 따른다 */
  const bStat = C.recent33Blend({ perspective: 'stat' }, parts, summary);
  const bMulti = C.recent33Blend({ perspective: 'multiverse' }, parts, summary);
  const bContra = C.recent33Blend({ perspective: 'contrarian' }, parts, summary);
  const bFlow = C.recent33Blend({ perspective: 'flow' }, parts, summary);
  assert.equal(bStat['7'] >= 0 && bStat['7'] <= 1, true);
  function corr(a, b) {
    const xs = parts.pool.map((n) => a[n]), ys = parts.pool.map((n) => b[n]);
    const mx = xs.reduce((s, x) => s + x, 0) / xs.length, my = ys.reduce((s, y) => s + y, 0) / ys.length;
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < xs.length; i++) { num += (xs[i] - mx) * (ys[i] - my); dx += (xs[i] - mx) ** 2; dy += (ys[i] - my) ** 2; }
    return num / Math.sqrt(dx * dy || 1);
  }
  assert.ok(corr(bMulti, parts.mv) >= corr(bStat, parts.mv), '다중우주파가 mv와 같거나 더 강하게 상관');
  assert.ok(corr(bStat, parts.prob) >= corr(bMulti, parts.prob), '정통 통계파가 prob와 같거나 더 강하게 상관');
  /* 가중치 공식이 그대로다 — 다중우주파 0.7·0.3 / 정통 통계파 0.3·0.7 (최댓값 정규화) */
  function normArr(arr) { const mx = Math.max.apply(null, arr) || 1; return arr.map((v) => v / mx); }
  const expMulti = normArr(parts.pool.map((n) => 0.7 * parts.mv[n] + 0.3 * parts.prob[n]));
  const expStat = normArr(parts.pool.map((n) => 0.3 * parts.mv[n] + 0.7 * parts.prob[n]));
  parts.pool.forEach((n, i) => {
    assert.ok(Math.abs(bMulti[n] - expMulti[i]) < 0.001, '다중우주파 가중치 ' + n);
    assert.ok(Math.abs(bStat[n] - expStat[i]) < 0.001, '정통 통계파 가중치 ' + n);
  });
  assert.ok(bContra['45'] !== undefined);
  /* 이변·역발상 가중치는 prob와 음의 상관 */
  assert.ok(corr(bContra, parts.prob) < -0.3, '이변·역발상파는 낮은 확률 번호에 가중');
  /* 흐름 가중치는 prob와 다르다(연속·이월·동반출현 반영) */
  assert.notEqual(JSON.stringify(plain(bFlow)), JSON.stringify(plain(bStat)), '흐름 가중치 ≠ 통계 가중치');

  /* ② 실제 뽑힘 (결정론적 시드 50회 평균) */
  const stats = {};
  for (const pid of ['stat', 'contrarian', 'flow', 'balance', 'multiverse']) {
    let count = 0, gap = 0, streak = 0, carry = 0, sum = 0, absSum = 0, odd = 0, low = 0, mv = 0, total = 0;
    for (let s = 0; s < 50; s++) {
      const pick = C.recent33LocalPick({ perspective: pid }, summary, sel, 'v26-bias-' + s, parts);
      assert.equal(pick.numbers.length, 6);
      for (const n of pick.numbers) {
        const d = lookup[n] || { count: 0, gap: 0, streak: 0 };
        count += d.count; gap += d.gap; streak += d.streak; if (d.carriedLatest) carry++;
        mv += parts.mv[n];
      }
      const f = C.patternFeatures(pick.numbers);
      sum += f.sum; absSum += Math.abs(f.sum - 138); odd += f.odd; low += f.low; total += 6;
    }
    stats[pid] = { count: count / total, gap: gap / total, streak: streak / total, carryPct: carry / total * 100, absSum: absSum / 50, odd: odd / 50, low: low / 50, mv: mv / total };
  }
  assert.ok(stats.contrarian.count < stats.stat.count - 1, '이변·역발상파 평균 출현회수 낮음 ' + stats.contrarian.count.toFixed(2) + ' vs ' + stats.stat.count.toFixed(2));
  assert.ok(stats.contrarian.gap > stats.stat.gap + 4, '이변·역발상파 평균 미출현 간격 김 ' + stats.contrarian.gap.toFixed(1) + ' vs ' + stats.stat.gap.toFixed(1));
  assert.ok(stats.flow.streak > stats.stat.streak + 0.12, '직감·흐름파 연속출현 높음 ' + stats.flow.streak.toFixed(2) + ' vs ' + stats.stat.streak.toFixed(2));
  assert.ok(stats.flow.carryPct > stats.stat.carryPct + 8, '직감·흐름파 이월 비율 높음 ' + stats.flow.carryPct.toFixed(1) + ' vs ' + stats.stat.carryPct.toFixed(1));
  assert.ok(stats.balance.absSum < stats.stat.absSum - 5, '균형·황금비파 합계 138 근처 ' + stats.balance.absSum.toFixed(1) + ' vs ' + stats.stat.absSum.toFixed(1));
  assert.ok(Math.abs(stats.balance.odd - 3) < 0.3, '균형 홀짝 3:3');
  assert.ok(Math.abs(stats.balance.low - 3) < 0.3, '균형 저고 3:3');
  assert.ok(stats.balance.absSum < 8, '균형 합계 오차 < 8');
});

test('v26 내장 엔진: recent33LocalReason 도 성향별 문구를 낸다 (길이 60자 이하)', () => {
  const summary = C.recentDrawsSummary(STATS, 33);
  const sel = C.normalizeSelection([], []);
  const parts = C.recent33ScoreParts(summary, sel, lcgRng(777));
  const expect = {
    stat: /33회차 확률 상위|480우주/,
    contrarian: /차가운|역발상/,
    flow: /기세|흐름/,
    balance: /황금비|합 /,
    multiverse: /480우주/
  };
  for (const pid of Object.keys(expect)) {
    const pick = C.recent33LocalPick({ perspective: pid }, summary, sel, 'reason-' + pid, parts);
    const reason = C.recent33LocalReason({ perspective: pid }, pick.numbers, summary, pick.blend);
    assert.ok(expect[pid].test(reason), pid + ': ' + reason);
    assert.ok(reason.length <= 60, pid + ' 길이 ' + reason.length + ': ' + reason);
  }
});

/* ───────────── 3. 위원 분산 — 쌍별 겹침 ≤ 2 (기본 ON) ───────────── */

test('v26 분산: 기본 ON — 내장 3인은 30개 시드 모두 쌍별 겹침 2개 이하, 6개·정렬·균형 유지', () => {
  assert.equal(C.RECENT33_DIVERSITY.defaultOn, true);
  assert.equal(C.RECENT33_DIVERSITY.maxOverlap, 2);
  for (let s = 0; s < 30; s++) {
    const r = C.runRecent33Local({ stats: STATS, seed: 'v26-div-' + s });
    assert.equal(r.ok, true);
    assert.equal(r.members.length, 3);
    assert.equal(r.diversity.applied, true, '분산 적용');
    assert.equal(r.diversity.ok, true, '겹침 제한 통과 seed ' + s + ' ' + JSON.stringify(r.diversity.pairs));
    assert.equal(r.diversity.relaxed, false);
    assert.ok(r.diversity.maxOverlap <= 2, '최대 겹침 ' + r.diversity.maxOverlap);
    overlaps(r.members).forEach((o) => assert.ok(o <= 2, '쌍별 겹침 ' + o));
    assert.equal(r.diversity.pairs.length, 3, '3쌍(a-b·a-c·b-c)');
    for (const m of r.members) {
      assert.equal(m.numbers.length, 6);
      assert.equal(new Set(m.numbers).size, 6);
      assert.deepEqual(plain(m.numbers), plain(m.numbers).slice().sort((a, b) => a - b));
      assert.equal(C.patternGuardCheck(m.numbers).ok, true, '패턴 균형 ' + m.numbers.join(','));
    }
    assert.equal(new Set(r.members.map((m) => m.numbers.join(','))).size, 3, '서로 다른 조합');
  }
});

test('v26 분산 토글 OFF: 겹침 제한을 풀면 예전처럼 겹칠 수 있다 (내장 3인 20시드 중 2개 초과 발생)', () => {
  let over = 0;
  for (let s = 0; s < 20; s++) {
    const r = C.runRecent33Local({ stats: STATS, seed: 'v26-off-' + s, diversityGuard: false });
    assert.equal(r.diversity.applied, false);
    assert.equal(r.diversity.ok, true, 'OFF 면 겹침 제한 없음');
    if (r.diversity.maxOverlap > 2) over++;
  }
  assert.ok(over >= 1, 'OFF 에서는 2개 초과 겹침이 실제로 나온다: ' + over + '/20');
});

test('v26 분산: 고정수 1~2개 — 고정수는 모든 위원에 유지하고 쌍별 겹침(고정수 포함)은 2개 이하', () => {
  for (const fixed of [[9], [7, 9]]) {
    for (let s = 0; s < 10; s++) {
      const r = C.runRecent33Local({ stats: STATS, seed: 'v26-f' + fixed.length + '-' + s, fixed });
      assert.equal(r.diversity.relaxed, false, '고정수 ' + fixed.length + '개는 완화 아님');
      assert.ok(r.diversity.maxOverlap <= 2, '고정수 ' + fixed.join(',') + ' 최대 겹침 ' + r.diversity.maxOverlap);
      r.members.forEach((m) => {
        fixed.forEach((n) => assert.ok(m.numbers.includes(n), '고정수 유지 ' + n));
        assert.equal(m.numbers.length, 6);
      });
    }
  }
});

test('v26 분산: 고정수 3개 이상은 「고정수 + 2」로 완화 — 고정수만 겹치고(최소 겹침) 완화 안내', () => {
  const fixed = [7, 9, 11];
  for (let s = 0; s < 8; s++) {
    const r = C.runRecent33Local({ stats: STATS, seed: 'v26-fix3-' + s, fixed });
    assert.equal(r.diversity.applied, true);
    assert.equal(r.diversity.relaxed, true, '고정수 3개 → 완화');
    assert.equal(r.diversity.cap, 5, '완화 허용 = 고정수 3 + 2');
    assert.equal(r.diversity.ok, true);
    assert.ok(r.diversity.maxOverlap >= 3, '고정수 3개는 최소 3개 겹침');
    assert.ok(r.diversity.maxOverlap <= 5, '고정수 + 2 이내');
    /* 가능한 최소 겹침 — 고정수 3개 외에는 서로 겹치지 않게 교체된다 */
    assert.equal(r.diversity.maxOverlap, 3, '비고정수 겹침 0 시드 ' + s);
    r.members.forEach((m) => fixed.forEach((n) => assert.ok(m.numbers.includes(n))));
    /* 비고정수는 위원끼리 겹치지 않는다 */
    r.members.forEach((m) => {
      const extra = m.numbers.filter((n) => fixed.indexOf(n) < 0);
      r.members.forEach((m2) => { if (m2 === m) return; m2.numbers.forEach((n) => assert.ok(!extra.includes(n), '비고정수 겹침 없음')); });
    });
  }
});

test('v26 고정수 완화 한계: 후보가 모자라 더 줄일 수 없으면 blocked 로 표시하고 고정수는 지킨다 (무한 루프 없음)', () => {
  const fixed = [7, 9, 11];
  const allowed = [1, 2, 3, 7, 9, 11];
  const excluded = [];
  for (let n = 1; n <= 45; n++) if (allowed.indexOf(n) < 0) excluded.push(n);
  const sel = C.normalizeSelection(fixed, excluded);
  assert.equal(sel.ok, true, sel.message);
  const summary = C.recentDrawsSummary(STATS, 33);
  const parts = C.recent33ScoreParts(summary, sel, lcgRng(999));
  const same = [1, 2, 3, 7, 9, 11];
  const members = [1, 2, 3].map((idx) => ({
    index: idx, perspective: 'stat', emoji: '📊', name: '정통 통계파', tag: '출현빈도', brief: '',
    provider: 'gemini', providerLabel: 'Gemini', providerColor: '#fff', model: 'm',
    demo: true, ai: true, numbers: same.slice(), reason: 'x', note: ''
  }));
  const out = C.recent33Finalize(members, summary, sel, 'v26-blocked', parts, true, true);
  const res = C.recent33Assemble(out, summary, sel, 'v26-blocked', { applied: true });
  assert.equal(res.diversity.relaxed, true);
  assert.equal(res.diversity.cap, 5);
  assert.ok(res.diversity.maxOverlap > 5, '후보 부족으로 완화 상한 초과: ' + res.diversity.maxOverlap);
  assert.equal(res.diversity.ok, false, '허용 초과를 숨기지 않는다');
  out.forEach((m) => {
    assert.equal(m.numbers.length, 6);
    fixed.forEach((n) => assert.ok(m.numbers.includes(n), '고정수 유지'));
    excluded.forEach((n) => assert.ok(!m.numbers.includes(n), '제외수 제외'));
  });
  assert.ok(out.some((m) => m.diversity && m.diversity.blocked), 'blocked 표시');
});

/* ───────────── 4. recent33Finalize 후처리 — AI 조합·내장 대체에도 분산 유지 ───────────── */

test('v26 후처리: AI 3명이 같은 6개를 내도 쌍별 겹침 ≤ 2 로 교체하고 기록·이유·배지를 새로 단다', async () => {
  const comm = committeeWithSlots([{ perspective: 'stat' }, { perspective: 'contrarian' }, { perspective: 'flow' }]);
  const same = [5, 12, 19, 27, 33, 41];
  const r = await C.runRecent33AI({
    stats: STATS, seed: 'v26-ai-same', committee: comm,
    callAI: () => Promise.resolve({ text: JSON.stringify({ numbers: same, reason: '같은 조합' }), model: 't' })
  });
  assert.equal(r.diversity.applied, true);
  assert.equal(r.diversity.ok, true);
  assert.ok(r.diversity.maxOverlap <= 2, '최대 겹침 ' + r.diversity.maxOverlap);
  overlaps(r.members).forEach((o) => assert.ok(o <= 2));
  const changed = r.members.filter((m) => m.diversity && m.diversity.replaced.length > 0);
  assert.ok(changed.length >= 1, '겹침 초과 위원은 분산 교체');
  changed.forEach((m) => {
    assert.ok(m.note.includes('🔀 분산 조정'), '분산 조정 안내: ' + m.note);
    assert.equal(m.diversity.applied, true);
    assert.ok(m.diversity.overlapBefore > m.diversity.overlapAfter, m.diversity.overlapBefore + '→' + m.diversity.overlapAfter);
    assert.equal(m.numbers.length, 6);
    assert.equal(new Set(m.numbers).size, 6);
    assert.deepEqual(plain(m.numbers), plain(m.numbers).slice().sort((a, b) => a - b));
    assert.equal(m.patternBadge, C.patternBadge(m.numbers), '배지 재계산');
  });
  /* 분산 OFF 면 AI 조합을 건드리지 않는다 */
  const rOff = await C.runRecent33AI({
    stats: STATS, seed: 'v26-ai-same-off', committee: comm, diversityGuard: false,
    callAI: () => Promise.resolve({ text: JSON.stringify({ numbers: same, reason: '같은 조합' }), model: 't' })
  });
  assert.equal(rOff.diversity.applied, false);
  rOff.members.forEach((m) => assert.deepEqual(plain(m.numbers), same, 'OFF 면 그대로'));
  assert.equal(rOff.commonNumbers.length, 6);
});

test('v26 후처리: AI 실패로 내장 엔진이 대신해도(병렬 내장 3인) 분산 ≤ 2 유지 + AI 위원 조합도 교체 대상', async () => {
  const comm = committeeWithSlots([{ perspective: 'balance' }, { perspective: 'contrarian' }, { perspective: 'multiverse' }]);
  const r = await C.runRecent33AI({
    stats: STATS, seed: 'v26-ai-fail', committee: comm,
    callAI: () => Promise.reject(new Error('할당량 초과'))
  });
  assert.equal(r.members.length, 3);
  r.members.forEach((m) => {
    assert.equal(m.ai, false);
    assert.equal(m.numbers.length, 6);
    assert.ok(m.note.includes('할당량 초과') || m.note.includes('내장') || m.failReason !== undefined);
  });
  assert.equal(r.diversity.applied, true);
  assert.equal(r.diversity.ok, true);
  assert.ok(r.diversity.maxOverlap <= 2, '내장 대체 시에도 쌍별 겹침 ≤ 2: ' + r.diversity.maxOverlap);
  overlaps(r.members).forEach((o) => assert.ok(o <= 2));
  /* 내장 대체 위원도 슬롯 성향 필드를 유지한다 */
  assert.deepEqual(Array.from(r.members.map((m) => m.perspective)), ['balance', 'contrarian', 'multiverse']);
  assert.deepEqual(Array.from(r.members.map((m) => m.engine)), ['balance', 'contrarian', 'multiverse']);
});

test('v26 후처리: AI 1명이 앞선 위원과 3개 겹쳐도 교체되고, 고정수는 유지된다', async () => {
  const comm = committeeWithSlots([{ perspective: 'stat' }, { perspective: 'flow' }, { perspective: 'balance' }]);
  const fixed = [7, 9];
  const r = await C.runRecent33AI({
    stats: STATS, seed: 'v26-ai-fixed', committee: comm, fixed, excluded: [],
    callAI: () => Promise.resolve({ text: JSON.stringify({ numbers: [7, 9, 14, 22, 35, 44], reason: '고정수 포함' }), model: 't' })
  });
  assert.equal(r.diversity.ok, true);
  assert.ok(r.diversity.maxOverlap <= 2);
  r.members.forEach((m) => { assert.ok(m.numbers.includes(7) && m.numbers.includes(9), '고정수 유지'); assert.equal(m.numbers.length, 6); });
});

/* ───────────── 5. 저장 스냅숏 — 성향·분산 메타 보존 ───────────── */

test('v26 스냅숏: 저장·복원해도 슬롯 성향(제목·엔진·slotNo)과 분산 통계가 그대로 남는다', () => {
  const comm = committeeWithSlots([{ perspective: 'contrarian' }, { perspective: 'balance' }, { perspective: 'multiverse' }]);
  const r = C.runRecent33Local({ stats: STATS, seed: 'v26-snap', committee: comm });
  const snap = C.recent33Snapshot(r);
  assert.equal(snap.v, 23, '저장 형식 v23 호환');
  assert.equal(snap.members.length, 3);
  assert.equal(snap.members[0].perspective, 'contrarian');
  assert.equal(snap.members[0].perspectiveSource, 'slot');
  assert.equal(snap.members[0].engine, 'contrarian');
  assert.equal(snap.members[0].name, '이변·역발상파');
  assert.equal(snap.members[0].slotNo, 1);
  assert.ok(snap.diversity && snap.diversity.applied === true);
  assert.ok(snap.diversity.maxOverlap <= 2);
  assert.equal(snap.diversity.pairs.length, 3);
  const back = C.normalizeRecent33(JSON.parse(JSON.stringify(snap)));
  assert.equal(back.members[0].perspective, 'contrarian');
  assert.equal(back.members[0].engine, 'contrarian');
  assert.equal(back.members[0].name, '이변·역발상파');
  assert.equal(back.diversity.applied, true);
  assert.equal(back.diversity.maxOverlap, snap.diversity.maxOverlap);
  assert.equal(back.diversity.relaxed, false);
  assert.deepEqual(plain(back.members.map((m) => m.numbers)), plain(r.members.map((m) => m.numbers)));
});

/* ───────────── 6. UI (가짜 DOM) — 토글 · 버튼 라벨 · 분산 안내 ───────────── */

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
    this.value = '';
  }
  select() {}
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
  focus() {} click() {}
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
async function waitFor(cond, tries = 800) {
  for (let i = 0; i < tries && !cond(); i++) await new Promise((res) => setImmediate(res));
  return cond();
}

test('v26 화면: 🔀 위원 분산 토글(기본 ON · lotto_diversity_guard_v1)이 있고 누르면 OFF 로 저장된다', () => {
  assert.ok(body.includes('id="btnDiversity"'));
  assert.ok(body.includes('🔀 위원 분산 ON'));
  assert.ok(css.includes('.mini-btn.dv') && css.includes('.r33-divnote'));
  assert.equal(C.loadDiversityGuard(), true, '저장값 없음 → 기본 ON');
  assert.equal(C.saveDiversityGuard(false), false);
  assert.equal(C.loadDiversityGuard(), false);
  const storage = makeStorage();
  const { app, nodes } = openApp(storage, '');
  assert.equal(app.state.diversityGuard, true, '기본 ON');
  assert.equal(nodes['#btnDiversity'].textContent, '🔀 위원 분산 ON');
  assert.equal(nodes['#btnDiversity'].classList.contains('on'), true);
  assert.equal(app.toggleDiversityGuard(), false);
  assert.equal(app.state.diversityGuard, false);
  assert.equal(nodes['#btnDiversity'].textContent, '🔀 위원 분산 OFF');
  assert.equal(JSON.parse(storage.getItem(C.RECENT33_DIVERSITY.key)).on, false);
  assert.equal(storage.getItem(C.RECENT33_DIVERSITY.key), storage.getItem('lotto_diversity_guard_v1'));
  const again = openApp(storage, '');
  assert.equal(again.app.state.diversityGuard, false, '다시 열어도 OFF 유지');
  assert.equal(again.nodes['#btnDiversity'].textContent, '🔀 위원 분산 OFF');
  again.app.toggleDiversityGuard();
  assert.equal(JSON.parse(storage.getItem(C.RECENT33_DIVERSITY.key)).on, true);
});

test('v26 화면: 버튼 라벨「🎲 AI 3인 번호 뽑기 (최근 33회차)」· 안내 문구 · 실행 결과에 🔀 분산 안내', async () => {
  assert.ok(body.includes('id="btnRecent33"'));
  assert.ok(body.includes('🎲 AI 3인 번호 뽑기 (최근 33회차)'));
  assert.ok(!body.includes('🌌 최근 33회차 · AI 3인 1조합 뽑기'), 'old 버튼 문구 제거');
  assert.ok(body.includes('🏛️ AI 위원회 · 🌌 최근 33회차 · AI 3인 1조합'), '카드 제목 유지');
  assert.ok(body.includes('슬롯의 성향') && body.includes('최대 2개로 분산'), '카드 안내 문구');
  const storage = makeStorage();
  const { app, nodes } = openApp(storage, '?v=26');
  assert.equal(app.state.mode, 'committee', '?v=26 → AI 위원회 탭');
  assert.equal(nodes['#recent33Card'].hidden, false);
  const empty = nodes['#recent33Result'].innerHTML;
  assert.ok(empty.includes('🎲 AI 3인 번호 뽑기 (최근 33회차)'), '빈 화면도 새 버튼 이름');
  assert.ok(empty.includes('1224~1256회'));
  app.runRecent33Now();
  const ok = await waitFor(() => app.state.recent33 && !app.state.recent33Busy);
  assert.ok(ok);
  const res = app.state.recent33;
  assert.equal(res.diversity.applied, true, '앱 기본 분산 ON');
  assert.ok(res.diversity.maxOverlap <= 2);
  const view = nodes['#recent33Result'].innerHTML;
  assert.equal((view.match(/class="r33-member"/g) || []).length, 3);
  assert.ok(view.includes('r33-divnote'), '분산 안내 줄');
  assert.ok(view.includes('🔀 위원 분산 ON'), '분산 ON 안내');
  assert.ok(view.includes('쌍별 최대 겹침 ' + res.diversity.maxOverlap + '개'));
  assert.ok(view.includes('class="r33-m-tag"'), '성향 태그');
  /* 분산 OFF 로 다시 뽑으면 안내도 꺼진다 */
  app.setDiversityGuard(false, { silent: true });
  app.runRecent33Now();
  const ok2 = await waitFor(() => !app.state.recent33Busy && app.state.recent33 && app.state.recent33.diversity && app.state.recent33.diversity.applied === false);
  assert.ok(ok2);
  assert.ok(!nodes['#recent33Result'].innerHTML.includes('🔀 위원 분산 ON —'));
});

test('v26 화면: AI 설정 슬롯 성향이 카드 제목·이모지·태그·슬롯 표시에 그대로 뜨고, 슬롯 성향별 이유가 나온다', async () => {
  const storage = makeStorage();
  const { app, nodes } = openApp(storage, '?v=26', { fetch: () => Promise.reject(new Error('no net')) });
  const comm = committeeWithSlots([{ perspective: 'contrarian' }, { perspective: 'balance' }, { perspective: 'multiverse' }]);
  app.state.committee = C.normalizeCommittee(comm);
  app.runRecent33Now();
  const ok = await waitFor(() => app.state.recent33 && !app.state.recent33Busy);
  assert.ok(ok);
  const res = app.state.recent33;
  assert.deepEqual(Array.from(res.members.map((m) => m.perspective)), ['contrarian', 'balance', 'multiverse']);
  /* 키 슬롯이지만 네트워크가 없어 내장 대체 → 그래도 슬롯 성향 그대로 */
  assert.ok(res.members.every((m) => m.ai === false));
  assert.ok(res.diversity.maxOverlap <= 2, '내장 대체에도 분산');
  const view = nodes['#recent33Result'].innerHTML;
  assert.ok(view.includes('🌪️ 이변·역발상파'), '1번 카드 제목');
  assert.ok(view.includes('⚖️ 균형·황금비파'), '2번 카드 제목');
  assert.ok(view.includes('🌌 다중우주파'), '3번 카드 제목');
  assert.ok(view.includes('차가운 번호 · 낮은 확률'), '성향 태그');
  assert.ok(view.includes('⚙️ AI 설정 1번 슬롯 성향'), '슬롯 성향 표시');
  assert.ok(view.includes('⚙️ AI 설정 3번 슬롯 성향'));
  assert.ok(view.includes('r33-divnote'));
  /* 프롬프트 미리보기에도 성향 지시가 들어간다(내장 대체면 prompt 는 비어 있을 수 있음) */
  assert.ok(res.members.some((m) => typeof m.prompt === 'string'));
});

/* ───────────── 7. 회귀 · 배포 ───────────── */

test('v26 회귀: v25 기능 그대로 — 1256회 데이터 · 패턴 균형 가드 · ⭐ 내 관심표 키 · 백업/복원 · 6탭', () => {
  assert.equal(rawDraws.length, 1256);
  assert.equal(STATS.N, 1256);
  assert.equal(C.FAVORITES_KEY, 'lotto_favorites_v1');
  assert.equal(C.PATTERN_GUARD.defaultOn, true);
  assert.equal(C.loadPatternGuard(), true);
  assert.equal(C.TABS.length, 6);
  assert.deepEqual(Array.from(C.MODES.map((m) => m.id)), ['multi', 'anomaly', 'pair', 'backtest', 'committee']);
  assert.ok(html.includes('id="btnPatternGuard"'));
  assert.ok(html.includes('id="favBackupPanel"'));
  assert.ok(html.includes('lotto_favorites_v1_backup'));
  assert.ok(html.includes('id="recent33Card"') && html.includes('id="pairRules"'));
  assert.ok(appSrc.includes('patternGuard: S.patternGuard'));
  assert.ok(appSrc.includes('diversityGuard: S.diversityGuard'), '앱이 runRecent33AI 에 분산 토글 전달');
  const r = C.runRecent33Local({ stats: STATS, seed: 'v26-reg' });
  r.members.forEach((m) => {
    assert.equal(C.patternGuardCheck(m.numbers).ok, true);
    assert.equal(m.patternBadge, C.patternBadge(m.numbers));
    assert.equal(m.patternGuard.applied, true);
    assert.equal(m.patternGuard.balanced, true);
  });
  /* 같은 시드 → 같은 결과 (결정론) */
  const again = C.runRecent33Local({ stats: STATS, seed: 'v26-reg' });
  assert.deepEqual(plain(again.members.map((m) => m.numbers)), plain(r.members.map((m) => m.numbers)));
});

test('v26 배포: sw.js 캐시 v42 · v42/v41 이력 · 단일 HTML 동기화 · ?v=26 딥링크 · 메타 설명', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v42';/);
  assert.match(sw, /v42: '🍀 AI 로또 발급기' v26/);
  assert.match(sw, /v41: '🍀 AI 로또 발급기' v25/, 'v25 이력 유지');
  assert.match(sw, /v40: '🍀 AI 로또 발급기' v24/);
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('if (v === "26") S.mode = "committee"'), '?v=26 딥링크');
  assert.ok(html.includes('v26 — ⚙️ AI 설정 슬롯 성향'), '메타 설명에 v26');
  assert.ok(html.includes('v25 — 1255·1256회 반영'), 'v25 메타 문구 유지');
  assert.ok(html.includes('id="btnDiversity"'));
  assert.ok(html.includes('lotto_diversity_guard_v1'));
  assert.ok(html.includes('RECENT33_DIVERSITY'));
  assert.ok(html.includes('🎲 AI 3인 번호 뽑기 (최근 33회차)'));
  assert.ok(coreSrc.includes('RECENT33_SLOT_VIEWS') && coreSrc.includes('recent33OverlapStats'));
  assert.ok(appSrc.includes('paintDiversityGuard') && appSrc.includes('toggleDiversityGuard'));
  assert.ok(!html.includes('3/6/9Hz'));
});
