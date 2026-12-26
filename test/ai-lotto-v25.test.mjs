// test/ai-lotto-v25.test.mjs
// 🎱 AI 로또 v25 — 1255·1256회 반영 + 동일 조합 중복 차단 + 🎯 패턴 균형 가드 + ⭐ 관심표 패턴 배지·백업/복원
//   ① draws.json·빌드본에 1255회(2026-12-19 · 4·14·16·23·31·45 + 27)와 1256회(2026-12-26 · 9·10·15·21·23·40 + 28)
//   ② 모든 발급 경로에서 같은 6개 조합 중복 금지 (정규화 키 + 재시도 안전상한)
//   ③ 패턴 균형 가드 기본 ON 토글 — 합계 100~175 · 저(1~22):고(23~45) 2:4~4:2 · 홀:짝 2:4~4:2,
//      고정수·제외수로 불가능하면 무한 루프 없이 완화 fallback + 안내
//   ④ 출처 메뉴·룰 태그 + 패턴 배지(합 · 홀짝 · 저고 · 연번) 저장 · 「📋 이번 주 요약 복사」
//   ⑤ ⭐ 관심표 보존: 기본 키(lotto_favorites_v1) 유지 · 자동 백업/스냅숏 · 깨진 원본 비파괴 보관 ·
//      💾 백업 저장(JSON) · 📥 백업 복원(붙여넣기/파일/최근 백업) · legacy 키 자동 마이그레이션
//   ⑥ sw.js 캐시 v41 · 단일 HTML 동기화 · ?v=25 딥링크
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

/* ───────────── 1. 1255 · 1256회 반영 ───────────── */

test('v25 데이터: draws.json 과 빌드본에 1255회·1256회가 정확히 들어 있다', () => {
  const src = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'lotto-src', 'draws.json'), 'utf8'));
  assert.equal(src.length, 1256);
  assert.deepEqual(src[1254], [1255, '2026-12-19', [4, 14, 16, 23, 31, 45], 27]);
  assert.deepEqual(src[1255], [1256, '2026-12-26', [9, 10, 15, 21, 23, 40], 28]);
  assert.equal(STATS.N, 1256);
  const d1255 = STATS.draws[1254], d1256 = STATS.draws[1255];
  assert.equal(d1255.no, 1255);
  assert.deepEqual(d1255.nums, [4, 14, 16, 23, 31, 45]);
  assert.equal(d1255.bonus, 27);
  assert.equal(d1256.no, 1256);
  assert.equal(d1256.date, '2026-12-26');
  assert.deepEqual(d1256.nums, [9, 10, 15, 21, 23, 40]);
  assert.equal(d1256.bonus, 28);
  const latest = C.latestDraw();
  assert.equal(latest.no, 1256);
  assert.deepEqual(plain(latest.nums), [9, 10, 15, 21, 23, 40]);
  assert.ok(html.includes('/* 동행복권 로또 6/45 실제 당첨번호 — 1회(2002-12-07) ~ 1256회(2026-12-26) */'));
  /* 최근 33회차 창도 1224~1256회로 넘어간다 */
  const sum = C.recentDrawsSummary(STATS, 33);
  assert.equal(sum.latest, 1256);
  assert.equal(sum.earliest, 1224);
  assert.equal(sum.span, '1224~1256');
});

/* ───────────── 2. 패턴 균형 가드 ───────────── */

test('v25 패턴: patternFeatures·patternGuardCheck·patternBadge 가 합계·홀짝·저고·연번을 정확히 센다', () => {
  const f = C.patternFeatures([9, 10, 15, 21, 23, 40]);
  assert.equal(f.sum, 118);
  assert.equal(f.odd, 4);
  assert.equal(f.even, 2);
  assert.equal(f.low, 4);      /* 9,10,15,21 → 1~22 */
  assert.equal(f.high, 2);
  assert.equal(f.consec, 1);   /* 9-10 */
  assert.equal(f.ok, true);
  assert.equal(C.patternBadge([9, 10, 15, 21, 23, 40]), '합 118 · 홀짝 4:2 · 저고 4:2 · 연번 1');
  assert.equal(C.patternBadge([1, 2, 6, 12, 13, 22]), '합 56 · 홀짝 2:4 · 저고 6:0 · 연번 2');
  /* 극단 조합은 탈락 — 이유를 붙여 돌려준다 */
  const bad = C.patternGuardCheck([1, 2, 6, 12, 13, 22]);
  assert.equal(bad.ok, false);
  assert.equal(bad.reasons.some((r) => r.includes('합계 56')), true, bad.reasons.join(' / '));
  assert.equal(bad.reasons.some((r) => r.includes('저:고 6:0')), true, bad.reasons.join(' / '));
  assert.equal(C.patternGuardCheck([40, 41, 42, 43, 44, 45]).ok, false);
  assert.equal(C.patternGuardCheck([2, 4, 8, 12, 24, 30]).ok, false, '홀짝 0:6 탈락');
  assert.equal(C.patternGuardCheck([3, 9, 15, 21, 27, 33]).ok, false, '홀짝 6:0 탈락');
  assert.equal(C.patternGuardCheck([2, 4, 8, 12, 24, 30]).features.oddOk, false);
  /* 경계 — 저 4 : 고 2 도 허용 범위 (2:4 ~ 4:2), 홀:짝 2:4 */
  const edge = C.patternGuardCheck([2, 8, 14, 21, 42, 45]);
  assert.equal(edge.features.sum, 132);
  assert.equal(edge.features.low, 4);
  assert.equal(edge.features.high, 2);
  assert.equal(edge.features.odd, 2);
  assert.equal(edge.features.lowHighOk, true);
  assert.equal(edge.features.oddOk, true);
  assert.equal(edge.ok, true);
  assert.equal(C.patternGuardCheck([2, 8, 14, 20, 42, 44]).features.oddOk, false, '전부 짝수는 탈락');
});

test('v25 가드: 기본 ON · 토글 저장(lotto_pattern_guard_v1) — 저장값이 없으면 켜짐', () => {
  const storage = makeStorage();
  const { C: S1 } = loadCore({ localStorage: storage });
  assert.equal(S1.PATTERN_GUARD.defaultOn, true);
  assert.equal(S1.loadPatternGuard(), true, '저장값 없음 → 기본 ON');
  assert.equal(S1.savePatternGuard(false), false);
  assert.equal(S1.loadPatternGuard(), false);
  assert.equal(storage.getItem(S1.PATTERN_GUARD_KEY), JSON.stringify({ on: false }));
  assert.equal(S1.savePatternGuard(true), true);
  assert.equal(S1.loadPatternGuard(), true);
  /* 예전 테스트용 인메모리 저장소에서도 동작 */
  const { C: S2 } = loadCore();
  assert.equal(S2.loadPatternGuard(), true);
  S2.savePatternGuard(false);
  assert.equal(S2.loadPatternGuard(), false);
});

test('v25 가드: issueSet 기본 ON 이면 모든 메뉴(다중통계·이변번호·1:1 공명·이변·두꺼비)가 균형 조합을 낸다', () => {
  for (const mode of ['multi', 'anomaly', 'pair', 'toad']) {
    const r = C.issueSet(mode, { stats: STATS, seed: 'v25-guard-' + mode });
    assert.equal(r.ok, true, mode);
    const chk = C.patternGuardCheck(r.numbers);
    assert.equal(chk.ok, true, mode + ' ' + r.numbers.join(',') + ' ' + JSON.stringify(chk.reasons));
    assert.equal(r.patternGuard.applied, true);
    assert.equal(r.patternGuard.balanced, true);
    assert.equal(r.patternGuard.relaxed, false);
    assert.equal(r.patternBadge, C.patternBadge(r.numbers));
    assert.ok(r.sourceTag.length > 0, mode + ' 출처 태그');
  }
  /* 1:1 공명 출처 태그에는 고른 룰 이름이 붙는다 */
  const pair = C.issueSet('pair', { stats: STATS, seed: 'v25-guard-pair-name', rule: 'max3' });
  assert.ok(pair.sourceTag.includes('1:1 공명'), pair.sourceTag);
  assert.ok(pair.sourceTag.includes(C.pairRuleInfo('max3').name), pair.sourceTag);
});

test('v25 가드: 토글 OFF(patternGuard:false)면 예전 그대로 — 균형과 무관하게 뽑는다', () => {
  const r = C.issueSet('multi', { stats: STATS, seed: 'v25-legacy', patternGuard: false });
  assert.equal(r.ok, true);
  assert.equal(r.patternGuard.applied, false);
  assert.equal(r.patternBadge, C.patternBadge(r.numbers), '꺼져 있어도 배지는 붙는다');
  /* 이변번호도 OFF 면 가장 희귀한(극단) 조합이 나와 균형 밖일 수 있다 */
  let anyUnbalanced = false;
  for (let i = 0; i < 6; i++) {
    const a = C.runAnomaly({ stats: STATS, seed: 'v25-legacy-anom-' + i, trials: 2200 });
    if (!C.patternGuardCheck(a.numbers).ok) { anyUnbalanced = true; break; }
  }
  assert.equal(anyUnbalanced, true, '가드 없던 이변번호의 극단 성격은 그대로 유지');
});

test('v25 가드: 고정수·제외수로 균형이 불가능하면 무한 루프 없이 가장 가까운 조합으로 완화 + 이유 안내', () => {
  const t0 = Date.now();
  /* 1~5 고정 → 6번째가 45여도 합계 최대 60 (100~175 불가능) · 저 5개 이상 (2:4~4:2 불가능) */
  const r = C.issueSet('multi', { stats: STATS, seed: 'v25-relax', fixed: [1, 2, 3, 4, 5], patternAttempts: 4 });
  assert.ok(Date.now() - t0 < 2000, '빠르게 끝난다');
  assert.equal(r.ok, true);
  assert.equal(r.numbers.length, 6);
  assert.deepEqual(plain(r.numbers.slice(0, 5)), [1, 2, 3, 4, 5], '고정수는 그대로');
  assert.equal(r.patternGuard.applied, true);
  assert.equal(r.patternGuard.balanced, false);
  assert.equal(r.patternGuard.relaxed, true);
  assert.ok(r.patternGuard.reasons.length > 0, '완화 이유');
  assert.ok(r.patternGuard.reasons.some((x) => x.includes('합계')), r.patternGuard.reasons.join(' / '));
  /* 제외수가 너무 많으면 기존처럼 발급 자체를 막는다 */
  const blocked = C.issueGames('multi', { stats: STATS, games: 1, excluded: Array.from({ length: 41 }, (_, i) => i + 1) });
  assert.equal(blocked.ok, false);
});

/* ───────────── 3. 동일 조합 중복 차단 ───────────── */

test('v25 중복 차단: issueGames 5게임은 모든 메뉴에서 서로 다른 6개 조합 — 정규화 키 중복 0', () => {
  for (const mode of ['multi', 'anomaly', 'pair', 'toad']) {
    const r = C.issueGames(mode, { stats: STATS, games: 5, seed: 'v25-dedupe-' + mode });
    assert.equal(r.ok, true, mode);
    assert.equal(r.games.length, 5);
    const keys = r.games.map((g) => g.numbers.slice().sort((a, b) => a - b).join(','));
    assert.equal(new Set(keys).size, 5, mode + ' 중복: ' + keys.join(' | '));
    assert.equal(r.dedupe.unavoidable, 0, mode + ' 중복 미회피');
    for (const g of r.games) assert.equal(g.duplicate, undefined, mode + ' duplicate 표시 없음');
    for (const g of r.games) assert.equal(C.patternGuardCheck(g.numbers).ok, true, mode + ' 균형');
  }
});

test('v25 중복 차단: 토글 OFF 여도 중복은 막는다', () => {
  const r = C.issueGames('multi', { stats: STATS, games: 5, seed: 'v25-dedupe-off', patternGuard: false });
  const keys = new Set(r.games.map((g) => g.numbers.join(',')));
  assert.equal(keys.size, 5);
});

test('v25 중복 차단: AI 위원회(최근 33회차) 내장 3인과 위원회 원탁도 겹치지 않는 3조합 + 패턴 배지', async () => {
  const r = C.runRecent33Local({ stats: STATS, seed: 'v25-r33' });
  assert.equal(r.ok, true);
  assert.equal(r.members.length, 3);
  const keys = new Set(r.members.map((m) => m.numbers.join(',')));
  assert.equal(keys.size, 3, '3인이 서로 다른 조합');
  for (const m of r.members) {
    assert.equal(C.patternGuardCheck(m.numbers).ok, true, m.numbers.join(','));
    assert.equal(m.patternBadge, C.patternBadge(m.numbers));
    assert.equal(m.patternGuard.balanced, true);
  }
  const rc = await C.runCommittee({ stats: STATS, demoCount: 3, seed: 'v25-committee', patternGuard: true });
  assert.equal(rc.ok, true);
  assert.equal(rc.members.length, 3);
  assert.equal(new Set(rc.members.map((m) => m.numbers.join(','))).size, 3, '원탁 위원 3인 서로 다른 조합');
  for (const m of rc.members) {
    assert.equal(m.patternBadge, C.patternBadge(m.numbers));
    assert.equal(typeof m.patternGuard.balanced, 'boolean');
  }
});

/* ───────────── 4. ⭐ 관심표: 출처·패턴 배지 + 백업/복원 ───────────── */

test('v25 관심표 코어: favoriteEntry 가 출처·패턴 배지를 저장하고 읽어도 그대로 남는다', () => {
  const storage = makeStorage();
  const { C: K } = loadCore({ localStorage: storage });
  const it = K.favoriteEntry('pair', [9, 10, 15, 21, 23, 40], { source: '⚛️ 1:1 공명 · 🔥 최고 공명' });
  assert.equal(it.source, '⚛️ 1:1 공명 · 🔥 최고 공명');
  assert.equal(it.pattern, '합 118 · 홀짝 4:2 · 저고 4:2 · 연번 1');
  assert.equal(it.key, 'pair|9,10,15,21,23,40', '기존 키 형식 그대로');
  assert.equal(K.FAVORITES_KEY, 'lotto_favorites_v1', '기본 키 이름은 절대 바뀌지 않는다');
  K.saveFavorites([it]);
  const back = K.loadFavorites();
  assert.equal(back.length, 1);
  assert.equal(back[0].source, '⚛️ 1:1 공명 · 🔥 최고 공명');
  assert.equal(back[0].pattern, it.pattern);
  assert.equal(storage.getItem(K.FAVORITES_KEY), JSON.stringify([it]), '기본 키에 기존과 같은 배열 모양으로 저장');
  /* 자동 백업·스냅숏이 함께 남는다 */
  assert.ok(storage.getItem(K.FAVORITES_BACKUP_KEY), '자동 백업 키');
  const h = K.favoritesHealth();
  assert.equal(h.hasPrimary, true);
  assert.equal(h.parseOk, true);
  assert.equal(h.count, 1);
  assert.equal(h.hasBackup, true);
  assert.equal(h.backupCount, 1);
  assert.ok(h.snapshotCount >= 1);
  /* 전체 복사에도 출처·패턴이 붙는다 */
  const text = K.favoritesCopyText(back, { date: '2026.12.26 (토)' });
  assert.ok(text.includes('⚛️ 1:1 공명 · 🔥 최고 공명'));
  assert.ok(text.includes('합 118 · 홀짝 4:2 · 저고 4:2 · 연번 1'));
  assert.ok(text.includes('회차마다 당첨 확률 자체는 같습니다'));
});

test('v25 관심표 코어: 깨진 기본 키는 덮어쓰지 않고 _corrupt 에 보존 + 자동 백업에서 읽는다', () => {
  const storage = makeStorage();
  const { C: K } = loadCore({ localStorage: storage });
  const good = [K.favoriteEntry('multi', [9, 10, 15, 21, 23, 40], { source: '🌌 다중통계' })];
  K.saveFavorites(good);
  /* 기본 키가 깨졌다고 가정 */
  storage.setItem(K.FAVORITES_KEY, '{not-json');
  const loaded = K.loadFavorites();
  assert.equal(loaded.length, 1, '자동 백업에서 되살아난다');
  assert.equal(loaded[0].numbers.join(','), '9,10,15,21,23,40');
  assert.equal(storage.getItem(K.FAVORITES_KEY), '{not-json', '깨진 원본은 절대 덮어쓰지 않는다');
  const corrupt = JSON.parse(storage.getItem(K.FAVORITES_CORRUPT_KEY));
  assert.equal(corrupt.raw, '{not-json');
  /* 배열이 아닌 JSON 도 깨진 것으로 본다 */
  storage.setItem(K.FAVORITES_KEY, '{"oops":1}');
  assert.equal(K.loadFavorites().length, 1);
  assert.equal(storage.getItem(K.FAVORITES_KEY), '{"oops":1}');
});

test('v25 관심표 코어: legacy 키(lotto_favorites)가 있으면 한 번만 옮겨 온다', () => {
  const storage = makeStorage();
  const { C: K } = loadCore({ localStorage: storage });
  storage.setItem('lotto_favorites', JSON.stringify([{ mode: 'multi', numbers: [3, 5, 11, 19, 30, 42], at: 1 }]));
  const list = K.loadFavorites();
  assert.equal(list.length, 1);
  assert.equal(list[0].numbers.join(','), '3,5,11,19,30,42');
  assert.ok(storage.getItem(K.FAVORITES_KEY), '기본 키로 옮겨 담는다');
  assert.ok(storage.getItem('lotto_favorites'), 'legacy 원본은 지우지 않는다');
});

test('v25 관심표 코어: 전체 비우기는 기본 키만 지우고 직전 목록은 자동 백업에 남아 복원된다', () => {
  const storage = makeStorage();
  const { C: K } = loadCore({ localStorage: storage });
  const list = [
    K.favoriteEntry('multi', [9, 10, 15, 21, 23, 40]),
    K.favoriteEntry('anomaly', [1, 2, 6, 12, 13, 22])
  ];
  K.saveFavorites(list);
  K.favoritesSnapshot(list, 'clear');
  K.favoritesClear();
  assert.equal(storage.getItem(K.FAVORITES_KEY), null);
  assert.equal(K.loadFavorites().length, 0, '비운 뒤에는 빈 목록 (백업이 자동으로 되살아나지 않는다)');
  const r = K.favoritesRestoreFromBackup();
  assert.equal(r.ok, true);
  assert.equal(r.count, 2);
  assert.equal(K.loadFavorites().length, 2);
  assert.equal(K.favoritesHealth().snapshotCount >= 1, true);
  /* 백업이 아예 없으면 실패를 정직하게 돌려준다 */
  const storage2 = makeStorage();
  const { C: K2 } = loadCore({ localStorage: storage2 });
  const r2 = K2.favoritesRestoreFromBackup();
  assert.equal(r2.ok, false);
  assert.ok(r2.error);
});

test('v25 관심표 코어: 내보내기 → 가져오기 왕복, 깨진 백업은 목록을 건드리지 않는다', () => {
  const list = [
    C.favoriteEntry('multi', [9, 10, 15, 21, 23, 40], { source: '🌌 다중통계' }),
    C.favoriteEntry('recent33', [4, 14, 16, 23, 31, 45], { source: '🏛️ AI 위원회 · 🌌 다중우주 결합파' })
  ];
  const json = C.favoritesExport(list);
  const obj = JSON.parse(json);
  assert.equal(obj.app, 'ai-lotto');
  assert.equal(obj.kind, 'favorites-backup');
  assert.equal(obj.version, 1);
  assert.equal(obj.count, 2);
  assert.equal(obj.items.length, 2);
  /* 빈 목록에 복원(replace) */
  const r = C.favoritesImport(json, []);
  assert.equal(r.ok, true);
  assert.equal(r.count, 2);
  assert.equal(r.list[0].source, '🌌 다중통계');
  assert.equal(r.list[1].pattern, C.patternBadge([4, 14, 16, 23, 31, 45]));
  /* plain 배열 JSON 도 받는다 */
  const r2 = C.favoritesImport(JSON.stringify(list), []);
  assert.equal(r2.ok, true);
  assert.equal(r2.count, 2);
  /* merge 는 기존 목록을 살린다 */
  const cur = [C.favoriteEntry('anomaly', [1, 2, 6, 12, 13, 22])];
  const r3 = C.favoritesImport(json, cur, { mode: 'merge' });
  assert.equal(r3.ok, true);
  assert.equal(r3.count, 3);
  assert.equal(r3.added, 2);
  /* 깨진 문자열·백업 아닌 JSON·빈 문자열 → ok:false, 목록 그대로 */
  for (const bad of ['{broken', '{"hello":"world"}', '   ', '[]']) {
    const rb = C.favoritesImport(bad, cur);
    assert.equal(rb.ok, false, bad);
    assert.ok(rb.error);
    assert.equal(rb.list.length, 1, '기존 목록 보존');
    assert.equal(rb.list[0].numbers.join(','), '1,2,6,12,13,22');
  }
});

test('v25 관심표 코어: 이번 주 요약은 메뉴별 적중 개수·패턴 배지·솔직한 안내를 담는다', () => {
  const draw = C.latestDraw();
  const list = [
    C.favoriteEntry('multi', [9, 10, 15, 1, 2, 3], { source: '🌌 다중통계' }),
    C.favoriteEntry('recent33', [9, 10, 11, 12, 13, 14], { source: '🏛️ AI 위원회 · 다중우주 결합파' })
  ];
  const text = C.favoritesWeekSummaryText(list, { date: '2026.12.26 (토)', draw });
  assert.ok(text.startsWith('⭐ 이번 주 관심표 요약 · 2026.12.26 (토)'));
  assert.ok(text.includes('🎯 최근 1256회 당첨 09 10 15 21 23 40 + 28'));
  assert.ok(text.includes('담은 조합 2개'));
  assert.ok(text.includes('[다중통계 1개] 평균 3개 적중 · 최고 3개'));
  assert.ok(text.includes('[최근 33회차 AI 3인 1개] 평균 2개 적중 · 최고 2개'));
  assert.ok(text.includes('· 🌌 다중통계'));
  assert.ok(text.includes('합 40 · 홀짝 4:2 · 저고 6:0 · 연번 3'));
  assert.ok(text.includes('회차마다 당첨 확률 자체는 같습니다'));
  assert.equal(C.favoritesWeekSummaryText([], { draw }), '');
  assert.ok(coreSrc.includes('favoritesWeekSummaryText'));
});

/* ───────────── 5. 화면 (가짜 DOM) ───────────── */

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

test('v25 화면: 상단 🎯 패턴 균형 토글(기본 ON)이 있고 누르면 OFF 로 저장된다', () => {
  assert.ok(body.includes('id="btnPatternGuard"'));
  assert.ok(body.includes('🎯 패턴 균형 ON'));
  assert.ok(css.includes('.mini-btn.pg'));
  const storage = makeStorage();
  const { app, nodes } = openApp(storage, '');
  assert.equal(app.state.patternGuard, true, '기본 ON');
  assert.equal(nodes['#btnPatternGuard'].textContent, '🎯 패턴 균형 ON');
  assert.equal(nodes['#btnPatternGuard'].classList.contains('on'), true);
  assert.equal(app.togglePatternGuard(), false);
  assert.equal(app.state.patternGuard, false);
  assert.equal(nodes['#btnPatternGuard'].textContent, '🎯 패턴 균형 OFF');
  assert.equal(JSON.parse(storage.getItem(C.PATTERN_GUARD_KEY)).on, false);
  /* 앱을 다시 열어도 OFF 유지 */
  const again = openApp(storage, '');
  assert.equal(again.app.state.patternGuard, false);
  assert.equal(again.nodes['#btnPatternGuard'].textContent, '🎯 패턴 균형 OFF');
  again.app.togglePatternGuard();
  assert.equal(JSON.parse(storage.getItem(C.PATTERN_GUARD_KEY)).on, true);
});

test('v25 화면: 발급 결과 카드에 출처 태그·패턴 배지·완화 안내가 붙고 ⭐ 버튼에 출처/패턴이 실린다', () => {
  const storage = makeStorage();
  const { app, nodes } = openApp(storage, '');
  const res = C.issueGames('multi', { stats: STATS, games: 2, seed: 'v25-ui' });
  app.rememberModeResult(res);
  app.switchMode('multi');
  const view = nodes['#resultBody'].innerHTML;
  assert.ok(view.includes('class="pat-badge"'), '패턴 배지');
  assert.ok(view.includes('🌌 다중통계'), '출처 태그');
  assert.ok(view.includes('합 ') && view.includes('홀짝 ') && view.includes('저고 ') && view.includes('연번 '));
  assert.ok(view.includes('data-fav-source="🌌 다중통계"'), '⭐ 버튼에 출처');
  assert.ok(view.includes('data-fav-pattern="합 '), '⭐ 버튼에 패턴');
  /* 완화 결과는 ⚠️ 문구 (고정수 1~5 로 합계·저고 균형이 불가능한 조합) */
  const relaxNums = [1, 2, 3, 4, 5, 45];
  const relax = {
    ok: true, mode: 'anomaly', numbers: relaxNums,
    pattern: C.patternFeatures(relaxNums), patternBadge: C.patternBadge(relaxNums),
    sourceTag: '🌪️ 이변번호',
    patternGuard: { applied: true, balanced: false, relaxed: true, attempts: 4, reasons: ['합계 60 (100~175 밖)', '저:고 5:1 (2:4~4:2 밖)'] }
  };
  const resRelax = { ok: true, mode: 'anomaly', games: [relax], fixed: [1, 2, 3, 4, 5], excluded: [] };
  app.rememberModeResult(resRelax);
  app.switchMode('anomaly');
  const view2 = nodes['#resultBody'].innerHTML;
  assert.ok(view2.includes('pat-badge relaxed'), '완화 배지');
  assert.ok(view2.includes('완화 적용'), '완화 사유 안내');
  /* ?v=25 딥링크는 ⭐ 내 관심표 화면 */
  const v25 = openApp(makeStorage(), '?v=25');
  assert.equal(v25.app.state.mode, 'total');
  assert.equal(v25.nodes['#totalCard'].hidden, false);
});

test('v25 화면: ⭐ 내 관심표 — 백업·복원·이번 주 요약 버튼과 패널이 있고, 담으면 출처·패턴이 저장된다', () => {
  for (const id of ['btnFavWeek', 'btnFavBackupSave', 'btnFavBackupToggle', 'btnFavRestoreApply', 'btnFavRestoreLast', 'btnFavRestoreFile', 'favBackupPanel', 'favBackupText', 'favBackupFile', 'favBackupStatus']) {
    assert.ok(body.includes('id="' + id + '"'), id);
  }
  assert.ok(css.includes('.fav-backup-panel') && css.includes('.fbp-text'));
  const storage = makeStorage();
  const { app, nodes, text } = openApp(storage, '?v=25');
  assert.equal(app.state.mode, 'total');
  app.toggleFavorite('multi', [9, 10, 15, 21, 23, 40], { source: '🌌 다중통계', pattern: '합 118 · 홀짝 4:2 · 저고 4:2 · 연번 1' });
  app.toggleFavorite('pair', [4, 14, 16, 23, 31, 45], { source: '⚛️ 1:1 공명 · 📉 최근 가중감쇠' });
  assert.equal(app.state.favorites.length, 2);
  const saved = JSON.parse(storage.getItem('lotto_favorites_v1'));
  assert.equal(saved.length, 2);
  assert.equal(saved[0].source, '🌌 다중통계');
  assert.equal(saved[0].pattern, '합 118 · 홀짝 4:2 · 저고 4:2 · 연번 1');
  assert.equal(saved[1].source, '⚛️ 1:1 공명 · 📉 최근 가중감쇠');
  assert.equal(saved[1].pattern, C.patternBadge([4, 14, 16, 23, 31, 45]));
  const menus = nodes['#favMenus'].innerHTML;
  assert.ok(menus.includes('data-fav-del="multi|9,10,15,21,23,40"'));
  assert.ok(menus.includes('class="fav-row-meta"'), '관심표 줄에도 출처·패턴 배지');
  assert.ok(menus.includes('fav-src') && menus.includes('🌌 다중통계'));
  assert.ok(menus.includes('fav-pat') && menus.includes('합 118 · 홀짝 4:2 · 저고 4:2 · 연번 1'));
  /* 이번 주 요약 복사 */
  app.copyFavWeekSummary();
  assert.ok(nodes['#toast'].textContent.includes('복사'), nodes['#toast'].textContent);
  const summary = app.favWeekSummaryText();
  assert.ok(summary.includes('⭐ 이번 주 관심표 요약'));
  assert.ok(summary.includes('1256회 당첨 09 10 15 21 23 40 + 28'));
  assert.ok(summary.includes('🌌 다중통계') && summary.includes('⚛️ 1:1 공명 · 📉 최근 가중감쇠'));
  /* 백업 저장 → JSON 반환 · 자동 백업 남음 */
  const json = app.favBackupSave();
  assert.ok(json.includes('"kind":"favorites-backup"'));
  assert.equal(JSON.parse(json).count, 2);
  assert.ok(storage.getItem('lotto_favorites_v1_backup'), '자동 백업');
  /* 패널 열기/닫기 */
  assert.equal(app.toggleFavBackupPanel(true), true);
  assert.equal(nodes['#favBackupPanel'].hidden, false);
  assert.ok(nodes['#favBackupStatus'].textContent.includes('자동 백업 2개'));
  assert.equal(app.toggleFavBackupPanel(false), false);
  assert.equal(nodes['#favBackupPanel'].hidden, true);
});

test('v25 화면: 전체 비우기 → 🕘 최근 백업에서 복원 · 붙여넣기 복원 · 깨진 백업은 기존 목록 유지', () => {
  const storage = makeStorage();
  const { app, nodes } = openApp(storage, '?v=25');
  app.toggleFavorite('multi', [9, 10, 15, 21, 23, 40], { source: '🌌 다중통계' });
  app.toggleFavorite('anomaly', [1, 2, 6, 12, 13, 22], { source: '🌪️ 이변번호' });
  app.clearFavorites();
  assert.equal(app.state.favorites.length, 0);
  assert.equal(storage.getItem('lotto_favorites_v1'), null);
  assert.ok(storage.getItem('lotto_favorites_v1_backup'), '비우기 직전 자동 백업');
  /* 최근 백업에서 복원 */
  const r = app.restoreFavLastBackup();
  assert.equal(r.ok, true);
  assert.equal(app.state.favorites.length, 2);
  assert.equal(JSON.parse(storage.getItem('lotto_favorites_v1')).length, 2);
  assert.ok(nodes['#favBackupStatus'].textContent.includes('되살렸습니다'));
  /* 붙여넣기 복원 — 깨진 문자열이면 기존 목록 그대로 */
  if (!nodes['#favBackupText']) nodes['#favBackupText'] = new FakeEl('textarea');
  nodes['#favBackupText'].value = '{broken json';
  const bad = app.restoreFavFromPanel();
  assert.equal(bad.ok, false);
  assert.equal(app.state.favorites.length, 2, '목록 보존');
  assert.ok(nodes['#favBackupStatus'].textContent.includes('그대로 두었습니다'));
  assert.equal(JSON.parse(storage.getItem('lotto_favorites_v1')).length, 2);
  /* 정상 백업 JSON 붙여넣기 → 교체 복원 */
  const backup = C.favoritesExport([C.favoriteEntry('toad', [5, 6, 8, 19, 23, 44], { source: '🐸 황금두꺼비' })]);
  nodes['#favBackupText'].value = backup;
  const good = app.restoreFavFromPanel();
  assert.equal(good.ok, true);
  assert.equal(app.state.favorites.length, 1);
  assert.equal(app.state.favorites[0].numbers.join(','), '5,6,8,19,23,44');
  assert.equal(JSON.parse(storage.getItem('lotto_favorites_v1'))[0].source, '🐸 황금두꺼비');
  /* FileReader 없는 환경은 정직하게 안내 */
  return app.restoreFavFromFile({}).then((fr) => {
    assert.equal(fr.ok, false);
    assert.ok(nodes['#favBackupStatus'].textContent.includes('FileReader') || nodes['#favBackupStatus'].textContent.includes('파일'));
  });
});

test('v25 화면: 최근 33회차(AI 위원회) 카드에도 패턴 배지가 붙고, ⭐ 버튼에 출처·패턴이 실린다', async () => {
  const storage = makeStorage();
  const { app, nodes } = openApp(storage, '?v=24');
  await app.runRecent33Now();
  const view = nodes['#recent33Result'].innerHTML;
  assert.equal((view.match(/class="r33-member"/g) || []).length, 3);
  assert.equal((view.match(/r33-m-pat/g) || []).length, 3, '위원 카드마다 패턴 배지');
  assert.ok(view.includes('class="pat-badge"'));
  assert.ok(view.includes('data-fav-source="🏛️ AI 위원회 · '));
  assert.ok(view.includes('data-fav-pattern="합 '));
  assert.ok(view.includes('합 ') && view.includes('홀짝 '));
});

/* ───────────── 6. 배포 · 문서 ───────────── */

test('v25 배포: sw.js 캐시 v41 · v41 이력 · 단일 HTML 동기화 · ?v=25 딥링크 · 안내 문구', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v41';/);
  assert.match(sw, /v41: '🍀 AI 로또 발급기' v25/);
  assert.match(sw, /v40: '🍀 AI 로또 발급기' v24/);
  assert.match(sw, /v39: '🍀 AI 로또 발급기' v23/);
  const dl = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html');
  assert.equal(fs.readFileSync(dl, 'utf8'), html, '단일 실행 파일 동기화');
  assert.ok(html.includes('if (v === "25") S.mode = "total"'), '?v=25 딥링크');
  assert.ok(html.includes('id="btnPatternGuard"'));
  assert.ok(html.includes('id="favBackupPanel"'));
  assert.ok(html.includes('PATTERN_GUARD_NOTE'));
  assert.ok(html.includes('v25 — 1255·1256회 반영'), '메타 설명에 v25');
  assert.ok(html.includes('1256회(2026-12-26)'));
  assert.ok(html.includes('lotto_favorites_v1_backup'));
  assert.ok(html.includes('lotto_pattern_guard_v1'));
  /* 회차별 당첨 확률은 같다는 솔직한 문구를 짧게 남긴다 */
  const note = C.PATTERN_GUARD_NOTE;
  assert.ok(note.includes('당첨 확률 자체는 같습니다'));
  assert.ok(note.includes('균형 필터'));
  /* 기존 5모드 + ⭐ 관심표 6탭·1:1 공명 원형·AI 위원회 단독 메뉴는 그대로 */
  assert.deepEqual(Array.from(C.MODES.map((m) => m.id)), ['multi', 'anomaly', 'pair', 'backtest', 'committee']);
  assert.equal(C.TABS.length, 6);
  assert.ok(html.includes('id="pairRules"'));
  assert.ok(html.includes('id="recent33Card"'));
  assert.ok(appSrc.includes('patternGuard: S.patternGuard'));
  assert.ok(!html.includes('3/6/9Hz'));
});
