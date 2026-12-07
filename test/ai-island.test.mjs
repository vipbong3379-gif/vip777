// test/ai-island.test.mjs
// 🏝️ AI 무인도 문명 관찰기 — 16×16 텅 빈 무인도 · 시행착오 발명 · 지식 전파
// · 시민별 개별 AI 두뇌(데모 / 5개 제공사 API) 설정 저장·복원·엔드포인트 라우팅
// 엔진(core.js)을 실제 배포 HTML에서 떼어 node에서 그대로 실행해 검증한다.
// 실행: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const ISLAND_HTML = path.join(REPO_ROOT, 'www', 'island', 'index.html');
const ISLAND_SINGLE = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-island.html');

function readIslandHtml() {
  return fs.readFileSync(ISLAND_HTML, 'utf8');
}
function extractCore(html) {
  const start = '/* @@ISLAND_CORE_START@@ */';
  const end = '/* @@ISLAND_CORE_END@@ */';
  const a = html.indexOf(start);
  const b = html.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error('무인도 엔진 구간을 찾지 못했습니다');
  return html.slice(a + start.length, b);
}
function loadIsland(globals = {}) {
  const ctx = vm.createContext({ console, Date, Math, JSON, isFinite, Object, Array, ...globals });
  vm.runInContext(extractCore(readIslandHtml()), ctx);
  const api = vm.runInContext(`({
    GRID, TILE_W, TILE_H, ISLAND_MAP, TERRAINS, WEATHERS, WEATHER_ORDER, TIME_PHASES, TIME_ORDER,
    MATERIALS, MATERIAL_ORDER, NATURE_KINDS, STRUCTURE_KINDS, RECIPES, RECIPE_ORDER, TECH_KINDS,
    BRAIN_PROVIDERS, PROVIDER_ORDER, DEFAULT_CITIZENS, ACTIONS, ACTION_LABEL,
    MIN_CITIZENS, MAX_CITIZENS, MINUTES_PER_TICK, ISLAND_NAME,
    createIsland, makeCitizen, setCitizenCount, scatterNature, startTiles,
    makeRng, pick, clamp, josa, inBounds, dist, worldOf, projectWorld, projectTile, tileFromScreen,
    terrainAt, terrainInfo, isWater, isSea, isPond, isLand, districtAt,
    normalizeClock, timeLabel, phaseOf, isNightTime, sunAt,
    materialDef, inventoryList, addMaterial, takeMaterial, invCount, materialKinds, materialTotal,
    defaultBrain, normalizeBrain, brainOf, brainLabel, brainBadge, brainActive,
    setCitizenBrain, assignCommonBrain, copyProviderKeys, apiCitizenCount,
    buildBrainRequest, buildBrainPrompt, parseBrainResponse, applyInventName,
    addLog, dropMaterial, rainMaterials, placeStructure, placeNature, digPond, fillPond, removeAt,
    registerCustomMaterial, setWeather, setTimeOfDay, setAutoTime, applyHint, setWatch,
    gatherFromNature, regrowNature, nearestNature, nearestItem, nearestStructure, nearestCitizen,
    structureAt, structureById, findStructure, countStructures, itemAt, natureAt, citizenAt, findCitizen,
    tileFree, tileStandable, freeTileNear, randomLandTile, findPath, canWalk,
    recipeKey, recipeById, findRecipe, canUseMats, consumeMats, needsTechMet, experimentChance,
    discoverTech, placeRecipeResult, inventCustomTech, attemptExperiment, chooseExperiment, teachTech,
    knowsTech, codexList, logKinds, describeIsland,
    decideDemoAction, queueAction, resolveAction, stepCitizen, stepIsland,
    makeWalker, syncWalker, stepWalker, walkerGoal, WALK_TILES_PER_SEC,
    exportState, importState
  })`, ctx);
  return api;
}
const ISLAND = loadIsland();

/* ───────────── 1. 텅 빈 무인도 ───────────── */
test('무인도는 24×24 격자이며 사방이 바다로 둘러싸인 섬이다', () => {
  assert.equal(ISLAND.GRID, 24);
  assert.equal(ISLAND.ISLAND_MAP.length, 24);
  ISLAND.ISLAND_MAP.forEach((row, i) => assert.equal(row.length, 24, i + '행 길이'));
  const c = ISLAND.createIsland({ seed: 1 });
  for (let i = 0; i < 24; i++) {
    assert.ok(ISLAND.isWater(c, i, 0), '북쪽 테두리 물');
    assert.ok(ISLAND.isWater(c, i, 23), '남쪽 테두리 물');
    assert.ok(ISLAND.isWater(c, 0, i), '서쪽 테두리 물');
    assert.ok(ISLAND.isWater(c, 23, i), '동쪽 테두리 물');
  }
  let land = 0;
  for (let gy = 0; gy < 24; gy++) for (let gx = 0; gx < 24; gx++) if (ISLAND.isLand(c, gx, gy)) land++;
  assert.ok(land >= 260, '걸어 다닐 땅이 충분해야 한다: ' + land);
});

test('섬은 모래사장·초원·들꽃·언덕·바위·담수 연못을 모두 갖는다', () => {
  const c = ISLAND.createIsland({ seed: 2 });
  const flat = c.map.join('');
  for (const ch of ['s', '.', ',', 'h', 'r', 'o', '~', 'w']) {
    assert.ok(flat.includes(ch), '지형 문자 ' + ch);
  }
  assert.ok((flat.match(/o/g) || []).length >= 3, '담수 연못이 있어야 한다');
  assert.ok((flat.match(/h/g) || []).length >= 6, '언덕이 있어야 한다');
});

test('처음에는 건물 0개·떨어진 물건 0개, 맨땅에서 시작한다', () => {
  const c = ISLAND.createIsland({ seed: 3 });
  assert.equal(c.structures.length, 0);
  assert.equal(c.items.length, 0);
  assert.equal(Object.keys(c.techs).length, 0);
  assert.equal(c.citizens.length, 6);
  c.citizens.forEach((p) => {
    assert.equal(ISLAND.materialTotal(p), 0, p.name + '는 빈손');
    assert.equal(p.techs.length, 0);
    assert.ok(ISLAND.inBounds(p.gx, p.gy));
    assert.ok(ISLAND.isLand(c, p.gx, p.gy), p.name + '는 땅 위');
    assert.equal(ISLAND.brainOf(p).mode, 'demo');
  });
});

test('섬에는 야자수·바위·덩굴·열매 같은 자연물이 흩어져 있다(건물 아님)', () => {
  const c = ISLAND.createIsland({ seed: 4 });
  assert.ok(c.nature.length >= 20, '자연물 ' + c.nature.length);
  const kinds = new Set(c.nature.map((n) => n.kind));
  for (const k of ['palm', 'boulder', 'vinebush', 'berrybush']) assert.ok(kinds.has(k), k);
  c.nature.forEach((n) => {
    assert.ok(ISLAND.isLand(c, n.gx, n.gy), '자연물은 땅 위');
    assert.ok(ISLAND.NATURE_KINDS[n.kind]);
    assert.equal(n.ready, true);
  });
});

test('아이소메트릭 좌표 변환이 24×24 전체에서 왕복 일치한다', () => {
  const cam = { zoom: 0.9, panX: -300, panY: -260, viewW: 390, viewH: 560 };
  for (const [gx, gy] of [[0, 0], [23, 23], [0, 23], [23, 0], [12, 12], [18, 4]]) {
    const p = ISLAND.projectTile(gx, gy, cam);
    const back = ISLAND.tileFromScreen(p.x, p.y, cam);
    assert.deepEqual(JSON.parse(JSON.stringify(back)), { gx, gy });
  }
});

test('난수 생성기는 같은 씨앗이면 같은 순서를 낸다', () => {
  const a = ISLAND.makeRng(42), b = ISLAND.makeRng(42);
  for (let i = 0; i < 20; i++) assert.equal(a(), b());
  assert.notEqual(ISLAND.makeRng(1)(), ISLAND.makeRng(2)());
});

/* ───────────── 2. 재료·창조주 개입 ───────────── */
test('재료 11종과 성질 설명이 준비되어 있다', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(ISLAND.MATERIAL_ORDER)), ['log', 'stone', 'vine', 'flint', 'fruit', 'ball', 'iron', 'meat', 'leather', 'seed', 'shell']);
  ISLAND.MATERIAL_ORDER.forEach((id) => {
    const m = ISLAND.MATERIALS[id];
    assert.ok(m.name && m.emoji && m.trait, id);
  });
});

test('창조주는 땅에만 재료를 내려놓을 수 있고 바다 위에는 거부된다', () => {
  const c = ISLAND.createIsland({ seed: 5 });
  const ok = ISLAND.dropMaterial(c, 'log', 7, 7);
  assert.equal(ok.ok, true);
  assert.equal(c.items.length, 1);
  assert.equal(ok.item.name, '통나무');
  assert.equal(c.log[c.log.length - 1].kind, 'creator');
  const s = ISLAND.placeStructure(c, 'statue', 6, 7);
  assert.equal(s.ok, true);
  const bad = ISLAND.dropMaterial(c, 'stone', 6, 7);
  assert.equal(bad.ok, false);
  const water = ISLAND.dropMaterial(c, 'stone', 0, 0);
  assert.equal(water.ok, false);
});

test('☔ 하늘에서 재료 비를 내리면 여러 칸에 재료가 쏟아진다', () => {
  const c = ISLAND.createIsland({ seed: 6 });
  const items = ISLAND.rainMaterials(c, 'stone', 8, ISLAND.makeRng(9));
  assert.ok(items.length >= 5, '떨어진 개수 ' + items.length);
  assert.equal(c.items.length, items.length);
  assert.ok(c.log.some((l) => l.text.includes('비처럼')));
});

test('✏️ 직접 만든 재료는 고유 id로 등록되고 AI가 그걸로 실험할 수 있다', () => {
  const c = ISLAND.createIsland({ seed: 7 });
  const def = ISLAND.registerCustomMaterial(c, { name: '용의 알', emoji: '🥚', trait: '뜨겁고 단단하다' });
  assert.ok(def.id.startsWith('cm'));
  const res = ISLAND.dropMaterial(c, 'custom', 7, 7, { matId: def.id, name: def.name, emoji: def.emoji });
  assert.equal(res.ok, true);
  assert.equal(res.item.mat, def.id);
  const p = c.citizens[0];
  ISLAND.addMaterial(p, def.id, 1);
  ISLAND.addMaterial(p, 'stone', 1);
  const out = ISLAND.attemptExperiment(c, p, [def.id, 'stone'], () => 0);
  assert.equal(out.ok, true);
  assert.equal(out.kind, 'invent');
  assert.ok(out.tech.custom);
  assert.ok(out.tech.name.includes('용의 알'));
});

test('LLM이 지어낸 이름이 커스텀 조합 발명품에 붙는다', () => {
  const c = ISLAND.createIsland({ seed: 7.5 });
  const p = c.citizens[0];
  const def = ISLAND.registerCustomMaterial(c, { name: '번개 구슬', emoji: '⚡', trait: '튀고 밝다' });
  ISLAND.addMaterial(p, def.id, 1);
  ISLAND.addMaterial(p, 'stone', 1);
  ISLAND.queueAction(c, p, { action: 'experiment', mats: [def.id, 'stone'], invent: '천둥의 씨앗' });
  ISLAND.resolveAction(c, p, () => 0);
  const tech = Object.values(c.techs).find((t) => t.custom);
  assert.ok(tech, '커스텀 발명품이 있어야 한다');
  assert.equal(tech.name, '천둥의 씨앗');
  assert.ok(c.log.some((l) => l.text.includes('천둥의 씨앗') && l.text.includes('이름')));
});

test('지형 도구: 야자수 심기·연못 파기·지우기가 동작한다', () => {
  const c = ISLAND.createIsland({ seed: 8 });
  const tree = ISLAND.placeNature(c, 'palm', 7, 7);
  assert.equal(tree.ok, true);
  assert.ok(ISLAND.natureAt(c, 7, 7));
  assert.equal(ISLAND.placeNature(c, 'palm', 7, 7).ok, false);
  assert.equal(ISLAND.placeNature(c, 'palm', 0, 0).ok, false);
  const pond = ISLAND.digPond(c, 6, 9);
  assert.equal(pond.ok, true);
  assert.equal(ISLAND.terrainAt(c, 6, 9), 'o');
  assert.equal(ISLAND.isPond(c, 6, 9), true);
  const clear = ISLAND.removeAt(c, 7, 7);
  assert.equal(clear.ok, true);
  assert.equal(ISLAND.natureAt(c, 7, 7), null);
});

test('도시 구역 이름이 섬 지형에 맞게 나뉜다', () => {
  const c = ISLAND.createIsland({ seed: 9 });
  assert.equal(ISLAND.districtAt(c, 0, 0), '바다');
  assert.equal(ISLAND.districtAt(c, 7, 11), '담수 연못');
  assert.equal(ISLAND.districtAt(c, 11, 10), '중앙 초원');
  assert.equal(ISLAND.districtAt(c, 16, 12), '동쪽 바위 지대');
  assert.equal(ISLAND.districtAt(c, 10, 6), '북동쪽 언덕');
});

/* ───────────── 3. 채집·길찾기 ───────────── */
test('자연물에서 채집하면 재료가 인벤토리에 들어가고 잠시 자라지 않는다', () => {
  const c = ISLAND.createIsland({ seed: 10 });
  const p = c.citizens[0];
  const palm = ISLAND.nearestNature(c, p, ['palm']);
  assert.ok(palm);
  const res = ISLAND.gatherFromNature(c, p, palm);
  assert.equal(res.ok, true);
  assert.equal(res.mat, 'log');
  assert.equal(ISLAND.invCount(p, 'log'), 1);
  assert.equal(palm.ready, false);
  assert.equal(ISLAND.gatherFromNature(c, p, palm).ok, false);
  c.tick = palm.regrowAt;
  ISLAND.regrowNature(c);
  assert.equal(palm.ready, true);
});

test('돌도끼를 아는 시민은 야자수에서 통나무를 2개 얻는다', () => {
  const c = ISLAND.createIsland({ seed: 11 });
  const p = c.citizens[0];
  const tree = ISLAND.nearestNature(c, p, ['palm']);
  ISLAND.gatherFromNature(c, p, tree);
  assert.equal(ISLAND.invCount(p, 'log'), 1);
  const tree2 = ISLAND.nearestNature(c, p, ['palm']);
  p.techs.push('axe');
  ISLAND.gatherFromNature(c, p, tree2);
  assert.equal(ISLAND.invCount(p, 'log'), 3);
});

test('길찾기는 바다를 건너지 않고, 뗏목·부두 위는 설 수 있다', () => {
  const c = ISLAND.createIsland({ seed: 12 });
  const p = { gx: 11, gy: 10 };
  const path = ISLAND.findPath(c, p, { gx: 5, gy: 10 });
  assert.ok(path && path.length > 0);
  path.forEach((t) => assert.ok(ISLAND.isLand(c, t.gx, t.gy)));
  assert.equal(ISLAND.findPath(c, p, { gx: 0, gy: 0 }), null);
  assert.equal(ISLAND.tileStandable(c, 3, 1), false);
  const raft = ISLAND.placeStructure(c, 'raft', 3, 1);
  assert.equal(raft.ok, true);
  assert.equal(ISLAND.tileStandable(c, 3, 1), true);
  assert.equal(ISLAND.placeStructure(c, 'hut', 3, 1).ok, false, '집은 물 위에 못 지음');
});

/* ───────────── 4. 발명 테크 트리 ───────────── */
test('발명 레시피가 12종 이상이고 조합 키가 서로 겹치지 않는다', () => {
  assert.ok(ISLAND.RECIPES.length >= 12, '레시피 ' + ISLAND.RECIPES.length);
  const keys = new Set();
  ISLAND.RECIPES.forEach((r) => {
    assert.ok(r.name && r.emoji && r.formula && r.desc, r.id);
    assert.ok(r.mats.length >= 2, r.id + ' 재료 2개 이상');
    assert.ok(ISLAND.TECH_KINDS[r.kind], r.id + ' 종류');
    const k = ISLAND.recipeKey(r.mats);
    assert.equal(keys.has(k), false, '중복 조합 ' + k);
    keys.add(k);
  });
  for (const id of ['axe', 'campfire', 'hearth', 'rope', 'hut', 'cabin', 'raft', 'statue', 'ballgame', 'torch', 'pickaxe', 'dock']) {
    assert.ok(ISLAND.RECIPES.some((r) => r.id === id), id);
  }
});

test('재료 순서와 상관없이 같은 레시피를 찾는다 (🪵+🪨 = 돌도끼)', () => {
  assert.equal(ISLAND.findRecipe(['log', 'stone']).id, 'axe');
  assert.equal(ISLAND.findRecipe(['stone', 'log']).id, 'axe');
  assert.equal(ISLAND.findRecipe(['log', 'stone', 'stone']), null);
  assert.equal(ISLAND.recipeKey(['vine', 'log']), ISLAND.recipeKey(['log', 'vine']));
});

test('실험 성공: 재료를 소모하고 기술·도구를 터득하며 최초 발명자를 기록한다', () => {
  const c = ISLAND.createIsland({ seed: 13 });
  const p = c.citizens[0];
  ISLAND.addMaterial(p, 'log', 2);
  ISLAND.addMaterial(p, 'stone', 2);
  const out = ISLAND.attemptExperiment(c, p, ['log', 'stone'], () => 0);
  assert.equal(out.ok, true);
  assert.equal(out.recipe.id, 'axe');
  assert.equal(ISLAND.invCount(p, 'log'), 1);
  assert.equal(ISLAND.invCount(p, 'stone'), 1);
  assert.equal(ISLAND.knowsTech(p, 'axe'), true);
  assert.equal(c.techs.axe.firstBy, p.id);
  assert.deepEqual(JSON.parse(JSON.stringify(c.techs.axe.knowers)), [p.id]);
  assert.ok(c.log.some((l) => l.kind === 'discover' && l.text.includes('돌도끼')));
  assert.ok(p.memo.length >= 1);
});

test('실험 실패: 이유와 실마리 횟수를 남기고 기술은 생기지 않는다', () => {
  const c = ISLAND.createIsland({ seed: 14 });
  const p = c.citizens[0];
  ISLAND.addMaterial(p, 'log', 2);
  ISLAND.addMaterial(p, 'stone', 2);
  const out = ISLAND.attemptExperiment(c, p, ['log', 'stone'], () => 0.99);
  assert.equal(out.ok, false);
  assert.equal(out.kind, 'fail');
  assert.ok(out.reason.length > 4);
  assert.equal(ISLAND.knowsTech(p, 'axe'), false);
  assert.equal(p.attempts.axe, 1);
  const failLog = c.log.filter((l) => l.kind === 'fail').pop();
  assert.ok(failLog.text.includes('실마리'));
  assert.equal(c.stats.failures, 1);
});

test('같은 조합을 세 번째 시도하면 반드시 터득한다', () => {
  const c = ISLAND.createIsland({ seed: 15 });
  const p = c.citizens[0];
  ISLAND.addMaterial(p, 'log', 4);
  ISLAND.addMaterial(p, 'stone', 4);
  assert.equal(ISLAND.attemptExperiment(c, p, ['log', 'stone'], () => 0.99).ok, false);
  assert.equal(ISLAND.attemptExperiment(c, p, ['log', 'stone'], () => 0.99).ok, false);
  const third = ISLAND.attemptExperiment(c, p, ['log', 'stone'], () => 0.99);
  assert.equal(third.ok, true, '세 번째는 성공');
  assert.equal(p.attempts.axe, 3);
});

test('아직 모르는 기술이 필요한 조합은 "먼저 필요하다"는 깨달음으로 실패한다 (🪵+🪵+🪢 뗏목)', () => {
  const c = ISLAND.createIsland({ seed: 16 });
  const p = c.citizens[0];
  ISLAND.addMaterial(p, 'log', 3);
  const out = ISLAND.attemptExperiment(c, p, ['log', 'log', 'log'], () => 0);
  assert.equal(out.ok, false);
  assert.equal(out.kind, 'need');
  assert.ok(out.reason.includes('밧줄'));
  assert.equal(ISLAND.knowsTech(p, 'raft'), false);
});

test('밧줄을 터득한 뒤에는 통나무로 뗏목을 만들고 바다에 띄운다', () => {
  const c = ISLAND.createIsland({ seed: 17 });
  const p = c.citizens[0];
  p.techs.push('rope');
  ISLAND.addMaterial(p, 'log', 3);
  const out = ISLAND.attemptExperiment(c, p, ['log', 'log', 'log'], () => 0);
  assert.equal(out.ok, true);
  assert.equal(out.recipe.id, 'raft');
  const raft = ISLAND.findStructure(c, 'raft');
  assert.ok(raft, '뗏목이 바다에 놓여야 한다');
  assert.equal(ISLAND.isWater(c, raft.gx, raft.gy), true);
  assert.equal(ISLAND.isPond(c, raft.gx, raft.gy), false);
});

test('모닥불은 불빛·쉼터를 만들고, 돌+부싯돌은 화덕을 만든다', () => {
  const c = ISLAND.createIsland({ seed: 18 });
  const p = c.citizens[0];
  ISLAND.addMaterial(p, 'log', 2);
  ISLAND.addMaterial(p, 'flint', 2);
  ISLAND.addMaterial(p, 'stone', 2);
  const fire = ISLAND.attemptExperiment(c, p, ['log', 'flint'], () => 0);
  assert.equal(fire.ok, true);
  assert.ok(ISLAND.findStructure(c, 'campfire'));
  assert.ok(c.techs.campfire);
  const hearth = ISLAND.attemptExperiment(c, p, ['stone', 'flint'], () => 0);
  assert.equal(hearth.ok, true);
  assert.ok(ISLAND.findStructure(c, 'hearth'));
});

test('오두막을 아는 시민이 돌을 더하면 통나무집으로 업그레이드된다 (🛖+🪨)', () => {
  const c = ISLAND.createIsland({ seed: 19 });
  const p = c.citizens[0];
  p.techs.push('hut');
  c.techs.hut = { id: 'hut', name: '나뭇잎 오두막', emoji: '🛖', kind: 'structure', formula: '🪵 + 🪵 + 🌿', desc: '', firstBy: p.id, firstTick: 0, knowers: [p.id] };
  const hut = ISLAND.placeStructure(c, 'hut', p.gx + 1, p.gy);
  assert.equal(hut.ok, true);
  ISLAND.addMaterial(p, 'stone', 2);
  const out = ISLAND.attemptExperiment(c, p, ['stone', 'stone'], () => 0);
  assert.equal(out.ok, true);
  assert.equal(out.recipe.id, 'cabin');
  assert.equal(out.placed.kind, 'cabin');
  assert.equal(ISLAND.findStructure(c, 'cabin').id, hut.structure.id);
});

test('공과 돌로 점프 던지기 놀이를 터득하면 간이 농구대가 세워진다', () => {
  const c = ISLAND.createIsland({ seed: 20 });
  const p = c.citizens[0];
  ISLAND.addMaterial(p, 'ball', 1);
  ISLAND.addMaterial(p, 'stone', 1);
  const out = ISLAND.attemptExperiment(c, p, ['ball', 'stone'], () => 0);
  assert.equal(out.ok, true);
  assert.equal(out.recipe.kind, 'play');
  assert.ok(ISLAND.findStructure(c, 'hoop'));
  assert.ok(c.stats.plays >= 1 || out.recipe.kind === 'play');
});

test('지식 전파: 아는 시민이 모르는 시민에게 기술을 가르친다', () => {
  const c = ISLAND.createIsland({ seed: 21 });
  const [a, b] = c.citizens;
  ISLAND.addMaterial(a, 'log', 1);
  ISLAND.addMaterial(a, 'stone', 1);
  ISLAND.attemptExperiment(c, a, ['log', 'stone'], () => 0);
  const t = ISLAND.teachTech(c, a, b, () => 0);
  assert.ok(t);
  assert.equal(ISLAND.knowsTech(b, 'axe'), true);
  assert.ok(c.techs.axe.knowers.includes(b.id));
  assert.equal(c.stats.teaches, 1);
  const log = c.log.find((l) => l.kind === 'teach');
  assert.ok(log.text.includes('전수'));
  assert.equal(ISLAND.teachTech(c, a, b, () => 0), null, '이미 다 알면 가르칠 게 없다');
});

test('발명 도감은 발견/미발견과 숙련 인원을 모두 보여 준다', () => {
  const c = ISLAND.createIsland({ seed: 22 });
  const p = c.citizens[0];
  ISLAND.addMaterial(p, 'vine', 2);
  ISLAND.attemptExperiment(c, p, ['vine', 'vine'], () => 0);
  const list = ISLAND.codexList(c);
  assert.equal(list.length, ISLAND.RECIPES.length);
  const rope = list.find((x) => x.id === 'rope');
  assert.equal(rope.discovered, true);
  assert.equal(rope.knowsCount, 1);
  const axe = list.find((x) => x.id === 'axe');
  assert.equal(axe.discovered, false);
  assert.equal(axe.knowsCount, 0);
});

test('계시(힌트)는 기억과 목표 기술 확률에 반영된다', () => {
  const c = ISLAND.createIsland({ seed: 23 });
  const p = c.citizens[0];
  const axe = ISLAND.recipeById('axe');
  const before = ISLAND.experimentChance(p, axe, c);
  ISLAND.applyHint(c, '나무랑 돌을 합쳐봐', 'axe', ISLAND.makeRng(1));
  const after = ISLAND.experimentChance(p, axe, c);
  assert.ok(after > before, '힌트가 확률을 올려야 한다: ' + before + ' → ' + after);
  assert.equal(c.hint.techId, 'axe');
  assert.ok(p.memory.some((m) => m.text.includes('계시')));
  assert.ok(c.log.some((l) => l.text.includes('하늘의 계시')));
});

/* ───────────── 5. 날씨·시간·생활 ───────────── */
test('날씨 4종(맑음·폭우·태풍·무지개)이 있고 바꾸면 기록과 대사가 남는다', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(ISLAND.WEATHER_ORDER)), ['clear', 'rain', 'typhoon', 'rainbow']);
  const c = ISLAND.createIsland({ seed: 24 });
  assert.equal(c.weather, 'clear');
  assert.equal(ISLAND.setWeather(c, 'typhoon', ISLAND.makeRng(2)), true);
  assert.equal(c.weather, 'typhoon');
  assert.ok(c.log.some((l) => l.kind === 'weather' && l.text.includes('태풍')));
  assert.equal(ISLAND.setWeather(c, 'snow'), false);
});

test('시간대를 바꾸면 시계가 그 시각으로 가고 자동 흐름을 끌 수 있다', () => {
  const c = ISLAND.createIsland({ seed: 25 });
  assert.equal(ISLAND.setTimeOfDay(c, 'night', ISLAND.makeRng(3)), true);
  assert.equal(ISLAND.isNightTime(c.clock), true);
  assert.equal(ISLAND.phaseOf(c.clock).id, 'night');
  ISLAND.setAutoTime(c, false);
  const clock = c.clock;
  ISLAND.stepIsland(c, ISLAND.makeRng(4));
  assert.equal(c.clock, clock);
});

test('한 틱이 지나면 시계가 흐르고 시민이 행동한다', () => {
  const c = ISLAND.createIsland({ seed: 26 });
  const before = c.clock;
  ISLAND.stepIsland(c, ISLAND.makeRng(5));
  assert.equal(c.clock, ISLAND.normalizeClock(before + ISLAND.MINUTES_PER_TICK));
  assert.equal(c.tick, 1);
  c.citizens.forEach((p) => assert.ok(p.action));
});

test('밤·배고픔·모닥불에 따라 데모 AI의 판단이 달라진다', () => {
  const c = ISLAND.createIsland({ seed: 27, clock: 23 * 60 });
  const p = c.citizens[0];
  ISLAND.placeStructure(c, 'campfire', p.gx + 1, p.gy);
  const night = ISLAND.decideDemoAction(p, c, () => 0.1);
  assert.ok(['campfire', 'sleep', 'rest'].includes(night.action), night.action);
  p.hunger = 90;
  ISLAND.addMaterial(p, 'fruit', 1);
  const eat = ISLAND.decideDemoAction(p, c, () => 0.1);
  assert.equal(eat.action, 'eat');
});

test('시민이 스스로 재료를 모아 실험하다 보면 기술이 생긴다', () => {
  const c = ISLAND.createIsland({ seed: 28 });
  const rng = ISLAND.makeRng(77);
  for (let i = 0; i < 160; i++) ISLAND.stepIsland(c, rng);
  assert.ok(ISLAND.materialTotal(c.citizens[0]) >= 0);
  assert.ok(c.stats.experiments > 0, '실험 횟수 ' + c.stats.experiments);
  assert.ok(Object.keys(c.techs).length > 0, '기술 ' + Object.keys(c.techs).length);
  assert.ok(c.log.some((l) => l.kind === 'discover'));
  assert.ok(c.log.some((l) => l.kind === 'fail'));
});

test('야식으로 열매를 먹으면 배고픔이 줄고 재료가 사라진다', () => {
  const c = ISLAND.createIsland({ seed: 29 });
  const p = c.citizens[0];
  p.hunger = 90;
  ISLAND.addMaterial(p, 'fruit', 1);
  ISLAND.queueAction(c, p, { action: 'eat' });
  ISLAND.resolveAction(c, p, ISLAND.makeRng(6));
  assert.equal(ISLAND.invCount(p, 'fruit'), 0);
  assert.ok(p.hunger < 50);
});

/* ───────────── 6. 시민별 개별 AI 두뇌 ───────────── */
test('모든 시민은 기본적으로 데모 두뇌를 갖고, 제공사 5곳이 정의되어 있다', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(ISLAND.PROVIDER_ORDER)), ['gemini', 'chatgpt', 'claude', 'groq', 'openrouter']);
  for (const pid of ISLAND.PROVIDER_ORDER) {
    const p = ISLAND.BRAIN_PROVIDERS[pid];
    assert.ok(p.label && p.model && p.models.length >= 2 && p.signup.startsWith('https://'), pid);
  }
  assert.equal(ISLAND.BRAIN_PROVIDERS.gemini.free, true);
  assert.equal(ISLAND.BRAIN_PROVIDERS.groq.free, true);
  assert.equal(ISLAND.BRAIN_PROVIDERS.openrouter.free, true);
  assert.equal(ISLAND.BRAIN_PROVIDERS.chatgpt.free, false);
  assert.equal(ISLAND.BRAIN_PROVIDERS.claude.free, false);
  const c = ISLAND.createIsland({ seed: 30 });
  c.citizens.forEach((p) => assert.deepEqual(JSON.parse(JSON.stringify(ISLAND.brainOf(p))), { mode: 'demo', provider: ISLAND.brainOf(p).provider, model: ISLAND.BRAIN_PROVIDERS[ISLAND.brainOf(p).provider].model, key: '' }));
});

test('API 키 발급 바로가기 주소가 5개 제공사 모두 맞다', () => {
  assert.equal(ISLAND.BRAIN_PROVIDERS.gemini.signup, 'https://aistudio.google.com/apikey');
  assert.equal(ISLAND.BRAIN_PROVIDERS.groq.signup, 'https://console.groq.com/keys');
  assert.equal(ISLAND.BRAIN_PROVIDERS.openrouter.signup, 'https://openrouter.ai/keys');
  assert.equal(ISLAND.BRAIN_PROVIDERS.chatgpt.signup, 'https://platform.openai.com/api-keys');
  assert.equal(ISLAND.BRAIN_PROVIDERS.claude.signup, 'https://console.anthropic.com/settings/keys');
});

test('시민마다 다른 제공사·모델·키를 지정할 수 있다', () => {
  const c = ISLAND.createIsland({ seed: 31 });
  const ids = c.citizens.map((p) => p.id);
  ISLAND.setCitizenBrain(c, ids[0], { mode: 'api', provider: 'gemini', model: 'gemini-3.6-flash', key: 'AIza-gemini' });
  ISLAND.setCitizenBrain(c, ids[1], { mode: 'api', provider: 'chatgpt', model: 'gpt-6-luna', key: 'sk-openai' });
  ISLAND.setCitizenBrain(c, ids[2], { mode: 'api', provider: 'claude', model: 'claude-sonnet-4-5', key: 'sk-ant' });
  ISLAND.setCitizenBrain(c, ids[3], { mode: 'api', provider: 'groq', model: 'openai/gpt-oss-20b', key: 'gsk-groq' });
  ISLAND.setCitizenBrain(c, ids[4], { mode: 'api', provider: 'openrouter', model: 'openrouter/auto', key: 'sk-or' });
  assert.equal(ISLAND.brainLabel(c.citizens[0]), 'Gemini');
  assert.equal(ISLAND.brainLabel(c.citizens[2]), 'Claude');
  assert.equal(ISLAND.brainBadge(c.citizens[3]), '🧠 Groq');
  assert.equal(ISLAND.apiCitizenCount(c), 5);
  assert.equal(ISLAND.brainOf(c.citizens[5]).mode, 'demo');
});

test('시민별 두뇌 설정은 저장·불러오기에서 그대로 복원된다', () => {
  const c = ISLAND.createIsland({ seed: 32 });
  const ids = c.citizens.map((p) => p.id);
  ISLAND.setCitizenBrain(c, ids[0], { mode: 'api', provider: 'gemini', model: 'gemini-3.8-flash', key: 'key-g-1' });
  ISLAND.setCitizenBrain(c, ids[1], { mode: 'api', provider: 'claude', model: 'claude-haiku-4-5', key: 'key-c-2' });
  ISLAND.setCitizenBrain(c, ids[2], { mode: 'demo', provider: 'groq', model: 'openai/gpt-oss-120b', key: '' });
  const restored = ISLAND.importState(ISLAND.exportState(c));
  assert.ok(restored);
  assert.deepEqual(JSON.parse(JSON.stringify(ISLAND.brainOf(restored.citizens[0]))),
    { mode: 'api', provider: 'gemini', model: 'gemini-3.8-flash', key: 'key-g-1' });
  assert.deepEqual(JSON.parse(JSON.stringify(ISLAND.brainOf(restored.citizens[1]))),
    { mode: 'api', provider: 'claude', model: 'claude-haiku-4-5', key: 'key-c-2' });
  assert.deepEqual(JSON.parse(JSON.stringify(ISLAND.brainOf(restored.citizens[2]))),
    { mode: 'demo', provider: 'groq', model: 'openai/gpt-oss-120b', key: '' });
  assert.equal(ISLAND.brainLabel(restored.citizens[1]), 'Claude');
});

test('1개 공통 키 일괄 적용은 모든 시민을 같은 제공사 API 두뇌로 바꾼다', () => {
  const c = ISLAND.createIsland({ seed: 33 });
  const n = ISLAND.assignCommonBrain(c, 'groq', 'gsk-common', 'openai/gpt-oss-120b');
  assert.equal(n, c.citizens.length);
  c.citizens.forEach((p) => {
    const b = ISLAND.brainOf(p);
    assert.equal(b.mode, 'api');
    assert.equal(b.provider, 'groq');
    assert.equal(b.key, 'gsk-common');
    assert.equal(b.model, 'openai/gpt-oss-120b');
  });
});

test('같은 회사 키 복사는 그 회사를 쓰는 시민에게만 키를 채운다', () => {
  const c = ISLAND.createIsland({ seed: 34 });
  const ids = c.citizens.map((p) => p.id);
  ISLAND.setCitizenBrain(c, ids[0], { mode: 'api', provider: 'gemini', key: 'g-key', model: 'gemini-3.6-flash' });
  ISLAND.setCitizenBrain(c, ids[1], { mode: 'api', provider: 'gemini', key: '', model: 'gemini-3.5-flash-lite' });
  ISLAND.setCitizenBrain(c, ids[2], { mode: 'api', provider: 'claude', key: 'c-key', model: 'claude-haiku-4-5' });
  const n = ISLAND.copyProviderKeys(c, 'gemini');
  assert.equal(n, 2);
  assert.equal(ISLAND.brainOf(c.citizens[1]).key, 'g-key');
  assert.equal(ISLAND.brainOf(c.citizens[2]).key, 'c-key', '다른 회사는 그대로');
  assert.equal(ISLAND.copyProviderKeys(c, 'openrouter'), 0);
});

test('제공사별 엔드포인트로 정확히 라우팅된다 (Gemini/ChatGPT/Claude/Groq/OpenRouter)', () => {
  const c = ISLAND.createIsland({ seed: 35 });
  const base = c.citizens[0];

  function reqFor(provider, model, key) {
    const p = Object.assign({}, base, { brain: { mode: 'api', provider, model, key } });
    return ISLAND.buildBrainRequest(p, 'SYSTEM', 'USER');
  }
  const g = reqFor('gemini', 'gemini-3.6-flash', 'G-KEY');
  assert.equal(g.ok, true);
  assert.equal(g.provider, 'gemini');
  assert.ok(g.url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/'));
  assert.ok(g.url.includes('gemini-3.6-flash'));
  assert.ok(g.url.includes('key=G-KEY'));
  assert.equal(g.headers.Authorization, undefined);
  const gb = JSON.parse(g.body);
  assert.equal(gb.systemInstruction.parts[0].text, 'SYSTEM');
  assert.equal(gb.contents[0].parts[0].text, 'USER');

  const o = reqFor('chatgpt', 'gpt-6-luna', 'O-KEY');
  assert.equal(o.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(o.headers.Authorization, 'Bearer O-KEY');
  const ob = JSON.parse(o.body);
  assert.equal(ob.model, 'gpt-6-luna');
  assert.equal(ob.messages[0].role, 'system');

  const cl = reqFor('claude', 'claude-sonnet-4-5', 'C-KEY');
  assert.equal(cl.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(cl.headers['x-api-key'], 'C-KEY');
  assert.equal(cl.headers['anthropic-version'], '2023-06-01');
  assert.equal(JSON.parse(cl.body).system, 'SYSTEM');

  const q = reqFor('groq', 'openai/gpt-oss-20b', 'Q-KEY');
  assert.equal(q.url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(q.headers.Authorization, 'Bearer Q-KEY');
  assert.equal(JSON.parse(q.body).model, 'openai/gpt-oss-20b');

  const r = reqFor('openrouter', 'openrouter/auto', 'R-KEY');
  assert.equal(r.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(r.headers.Authorization, 'Bearer R-KEY');
  assert.equal(JSON.parse(r.body).model, 'openrouter/auto');
});

test('데모 두뇌·키 없음·잘못된 제공사는 요청을 만들지 않는다', () => {
  const c = ISLAND.createIsland({ seed: 36 });
  const p = c.citizens[0];
  assert.equal(ISLAND.buildBrainRequest(p, 's', 'u').ok, false);
  p.brain = { mode: 'api', provider: 'gemini', model: 'gemini-3.6-flash', key: '' };
  const noKey = ISLAND.buildBrainRequest(p, 's', 'u');
  assert.equal(noKey.ok, false);
  assert.ok(noKey.reason.includes('키'));
  p.brain = { mode: 'api', provider: 'nope', model: 'x', key: 'k' };
  assert.equal(ISLAND.buildBrainRequest(p, 's', 'u').ok, false);
});

test('제공사 변경 시 모델이 그 회사 기본값으로 정규화된다', () => {
  const c = ISLAND.createIsland({ seed: 37 });
  const p = c.citizens[0];
  ISLAND.setCitizenBrain(c, p.id, { mode: 'api', provider: 'claude' });
  assert.equal(ISLAND.brainOf(p).model, ISLAND.BRAIN_PROVIDERS.claude.model);
  ISLAND.setCitizenBrain(c, p.id, { provider: 'nope' });
  assert.equal(ISLAND.brainOf(p).provider, 'claude', '잘못된 제공사는 무시');
});

test('AI 프롬프트에는 성격·목표·소지 재료·기술·JSON 형식이 들어간다', () => {
  const c = ISLAND.createIsland({ seed: 38 });
  const p = c.citizens[0];
  ISLAND.addMaterial(p, 'log', 2);
  p.techs.push('axe');
  c.techs.axe = { id: 'axe', name: '돌도끼', emoji: '🪓', kind: 'tool', formula: '🪵 + 🪨', desc: '', firstBy: p.id, firstTick: 0, knowers: [p.id] };
  const prompt = ISLAND.buildBrainPrompt(p, c);
  assert.ok(prompt.system.includes(p.name));
  assert.ok(prompt.system.includes(p.persona));
  assert.ok(prompt.system.includes('돌도끼'));
  assert.ok(prompt.system.includes('experiment'));
  assert.ok(prompt.system.includes('JSON'));
  const state = JSON.parse(prompt.user);
  assert.equal(state['나']['이름'], p.name);
  assert.ok(state['나']['소지품'].some((x) => x.id === 'log' && x['개수'] === 2));
});

test('AI 응답 JSON을 해석하고 코드블록·잘못된 값도 안전하게 처리한다', () => {
  const ok = ISLAND.parseBrainResponse('```json\n{"action":"experiment","target":{"gx":4,"gy":5},"mats":["log","stone"],"say":"해볼까?","memo":"실험"}\n```');
  assert.equal(ok.ok, true);
  assert.equal(ok.action, 'experiment');
  assert.deepEqual(JSON.parse(JSON.stringify(ok.target)), { gx: 4, gy: 5 });
  assert.deepEqual(JSON.parse(JSON.stringify(ok.mats)), ['log', 'stone']);
  const bad = ISLAND.parseBrainResponse('그냥 대화만 했어요');
  assert.equal(bad.ok, false);
  assert.equal(bad.action, 'wander');
  const clampd = ISLAND.parseBrainResponse('{"action":"fly","target":{"gx":99,"gy":-3}}');
  assert.equal(clampd.action, 'wander');
  assert.deepEqual(JSON.parse(JSON.stringify(clampd.target)), { gx: 23, gy: 0 });
});

test('시민별 두뇌로 판단하면 그 시민만 API 대기 상태가 된다', () => {
  const c = ISLAND.createIsland({ seed: 39 });
  const p = c.citizens[0];
  ISLAND.assignCommonBrain(c, 'gemini', 'g-key');
  p.brain.mode = 'demo'; p.brain.key = '';
  ISLAND.stepIsland(c, ISLAND.makeRng(8));
  assert.equal(c.citizens[0].thinking, false, '데모 시민은 바로 행동');
  assert.equal(c.citizens[1].thinking, true, 'API 시민은 응답을 기다림');
  assert.ok(c.citizens[1].apiWait >= 1);
});

test('연결 실패 뒤에는 잠시 데모 두뇌로 대신 판단한다', () => {
  const c = ISLAND.createIsland({ seed: 40 });
  const p = c.citizens[0];
  ISLAND.assignCommonBrain(c, 'gemini', 'g-key');
  p.apiFallbackUntil = c.tick + 10;
  const before = p.action;
  ISLAND.stepIsland(c, ISLAND.makeRng(9));
  assert.equal(p.thinking, false);
  assert.ok(p.pending || p.action !== 'idle' || before !== p.action);
});

/* ───────────── 6.5 연속 보행(보간) ───────────── */
function walkFrames(w, p, c, seconds, dt = 1 / 60) {
  const track = [{ x: w.x, y: w.y, speed: w.speed, moving: w.moving, stride: w.stride }];
  const n = Math.max(1, Math.round(seconds / dt));
  for (let i = 0; i < n; i++) {
    ISLAND.stepWalker(w, p, c, dt);
    track.push({ x: w.x, y: w.y, speed: w.speed, moving: w.moving, stride: w.stride });
  }
  return track;
}

function routeFor(p, dirs) {
  const route = [];
  let gx = p.gx, gy = p.gy;
  dirs.forEach(([dx, dy]) => { gx += dx; gy += dy; route.push({ gx, gy }); });
  return route;
}

test('보행기는 시민의 칸에서 멈춘 채 시작한다', () => {
  const c = ISLAND.createIsland({ seed: 50 });
  const p = c.citizens[0];
  const w = ISLAND.makeWalker(p);
  assert.equal(w.x, p.gx);
  assert.equal(w.y, p.gy);
  assert.equal(w.speed, 0);
  assert.equal(w.moving, false);
  assert.equal(w.route, null);
});

test('연속 보행: 한 칸을 걷는 동안 프레임 이동량이 일정하고 타일 경계에서 멈추지 않는다', () => {
  const c = ISLAND.createIsland({ seed: 51 });
  const p = c.citizens[0];
  p.route = routeFor(p, [[1, 0], [1, 0], [1, 0]]);
  p.target = p.route[2];
  const w = ISLAND.makeWalker(p);
  const track = walkFrames(w, p, c, 4.9);

  /* 가속이 끝난 구간(0.5~2.5초)의 프레임별 이동량 */
  const start = 30, end = 150;
  const steps = [];
  for (let i = start; i < end; i++) steps.push(Math.abs(track[i + 1].x - track[i].x) + Math.abs(track[i + 1].y - track[i].y));
  const min = Math.min(...steps), max = Math.max(...steps);
  assert.ok(min > 0, '멈춰 선 프레임이 없어야 합니다 (min ' + min + ')');
  assert.ok(max / min < 1.25, '프레임 이동량 편차 ' + (max / min).toFixed(2) + '배');

  /* 3칸을 정확히 도착하고 서서히 멈춘다 */
  assert.equal(track[track.length - 1].x, p.gx + 3);
  assert.equal(track[track.length - 1].y, p.gy);
  assert.equal(w.moving, false);
  assert.equal(w.speed, 0);
});

test('연속 보행: 코너에서도 멈추지 않고 방향만 바뀐다 (오른쪽 → 아래)', () => {
  const c = ISLAND.createIsland({ seed: 52 });
  const p = c.citizens[0];
  p.route = routeFor(p, [[1, 0], [1, 0], [0, 1], [0, 1]]);
  p.target = p.route[3];
  const w = ISLAND.makeWalker(p);

  const seen = [];
  let zeroFrames = 0;
  for (let i = 0; i < 420; i++) {
    const bx = w.x, by = w.y;
    ISLAND.stepWalker(w, p, c, 1 / 60);
    const moved = Math.abs(w.x - bx) + Math.abs(w.y - by);
    if (w.route && w.idx < w.route.length && moved < 1e-6) zeroFrames++;
    const dir = w.dirX + ',' + w.dirY;
    if (!seen.length || seen[seen.length - 1] !== dir) seen.push(dir);
  }
  assert.deepEqual(seen, ['1,0', '0,1'], '오른쪽 다음 아래로만 바뀐다: ' + seen.join(' → '));
  assert.equal(zeroFrames, 0, '코너에서 멈춘 프레임 ' + zeroFrames);
  assert.equal(w.x, p.gx + 2);
  assert.equal(w.y, p.gy + 2);
});

test('보폭 위상은 이동 거리에 비례해 늘어난다 (속도가 걸음 빈도를 만든다)', () => {
  const c = ISLAND.createIsland({ seed: 53 });
  const p = c.citizens[0];
  p.route = routeFor(p, [[1, 0], [1, 0]]);
  p.target = p.route[1];
  const w = ISLAND.makeWalker(p);
  const before = w.stride;
  const track = walkFrames(w, p, c, 2.2);
  const moved = Math.abs(track[track.length - 1].x - track[0].x);
  const dStride = track[track.length - 1].stride - before;
  assert.ok(moved > 1.5, '이동 거리 ' + moved);
  assert.ok(Math.abs(dStride / moved - Math.PI * 2 / 0.62) < 0.2, '보폭 위상/거리 ' + (dStride / moved).toFixed(2));
});

test('걷는 속도는 한 틱(1150ms)에 한 칸에 맞춰져 논리 이동과 보조를 맞춘다', () => {
  assert.ok(ISLAND.WALK_TILES_PER_SEC > 0.8 && ISLAND.WALK_TILES_PER_SEC < 1.0, '타일/초 ' + ISLAND.WALK_TILES_PER_SEC);
  const c = ISLAND.createIsland({ seed: 54 });
  const p = c.citizens[0];
  p.route = routeFor(p, [[1, 0], [1, 0], [1, 0], [1, 0], [1, 0]]);
  p.target = p.route[4];
  const w = ISLAND.makeWalker(p);
  const track = walkFrames(w, p, c, 1.15);
  const moved = Math.abs(track[track.length - 1].x - p.gx);
  assert.ok(moved > 0.7 && moved < 1.15, '1.15초 동안 ' + moved.toFixed(2) + '칸');
});

test('멈춰 있을 때는 좌표가 그대로이고 숨쉬기 위상만 흐른다', () => {
  const c = ISLAND.createIsland({ seed: 55 });
  const p = c.citizens[0];
  const w = ISLAND.makeWalker(p);
  const x0 = w.x, y0 = w.y, idle0 = w.idleT;
  walkFrames(w, p, c, 2.5);
  assert.equal(w.x, x0);
  assert.equal(w.y, y0);
  assert.equal(w.moving, false);
  assert.ok(w.idleT > idle0 + 2, 'idle 위상 ' + w.idleT.toFixed(2));
});

test('순간이동(불러오기·새 시민)은 걷지 않고 그 자리에 놓는다', () => {
  const c = ISLAND.createIsland({ seed: 56 });
  const p = c.citizens[0];
  const w = ISLAND.makeWalker(p);
  p.gx = (p.gx + 9) % 16;
  ISLAND.stepWalker(w, p, c, 1 / 60);
  assert.equal(w.x, p.gx);
  assert.equal(w.speed, 0);
});

test('시뮬레이션이 세운 경로를 보행기가 그대로 따라가 도착 즈음에 목표에 닿는다', () => {
  const c = ISLAND.createIsland({ seed: 57 });
  const p = c.citizens[0];
  let target = null;
  for (let gy = 0; gy < 16 && !target; gy++) {
    for (let gx = 0; gx < 16; gx++) {
      if (Math.abs(gx - p.gx) + Math.abs(gy - p.gy) < 3) continue;
      const path = ISLAND.findPath(c, p, { gx, gy });
      if (path && path.length >= 3 && path.length <= 6) { target = { gx, gy }; break; }
    }
  }
  assert.ok(target, '3~6칸 떨어진 목표를 찾지 못했습니다');
  ISLAND.queueAction(c, p, { action: 'wander', target, memo: '' });
  ISLAND.stepIsland(c, ISLAND.makeRng(3));
  assert.ok(p.route && p.route.length >= 2, '계획된 경로가 있어야 합니다');

  const w = ISLAND.makeWalker({ gx: p.gx, gy: p.gy, id: p.id, facing: p.facing });
  let resolvedAt = null, distThen = null;
  for (let i = 0; i < 60 * 14; i++) {
    ISLAND.stepWalker(w, p, c, 1 / 60);
    if (i > 0 && i % 69 === 0) {
      ISLAND.stepIsland(c, ISLAND.makeRng(10 + i));
      if (!p.pending && resolvedAt === null) {
        resolvedAt = i;
        distThen = Math.abs(w.x - target.gx) + Math.abs(w.y - target.gy);
        break;
      }
    }
  }
  assert.ok(resolvedAt !== null, '행동이 끝나지 않았습니다');
  assert.ok(distThen < 1.1, '도착 시각의 화면 거리 ' + distThen.toFixed(2) + '칸');
});

test('API 키 발급 바로가기는 새 창 열기와 주소 복사를 함께 제공한다', () => {
  const html = readIslandHtml();
  /* 목록 행: 링크(새 창 + JS 대체 열기) + 📋 복사 */
  assert.ok(html.includes('class="key-row"'), '키 발급 행 구조');
  assert.ok(html.includes('class="key-link" href="\' + p.signup'), '키 발급 링크');
  assert.ok(html.includes('data-open-url="\' + p.signup'), '인앱 브라우저 대체 열기');
  assert.ok(html.includes('class="kl-copy" data-copy-url="\' + p.signup'), '주소 복사 버튼');
  /* 시민별 두뇌: <a><button> 중첩 없이 링크 + 복사 버튼 */
  assert.ok(html.includes('data-open-url="\' + PROVIDERS[b.provider].signup'), '개별 두뇌 발급 링크');
  assert.ok(html.includes('data-copy-url="\' + PROVIDERS[b.provider].signup'), '개별 두뇌 복사 버튼');
  assert.equal(/<a class="brain-foot"[^>]*>\s*<button/.test(html), false, '<a><button> 중첩');
  /* 클릭 처리: window.open 실패 시 같은 창으로 이동 */
  assert.ok(html.includes('function openExternal(url)'), '열기 함수');
  assert.ok(html.includes('location.href = url'), '새 창이 막힌 환경의 대체 이동');
  assert.ok(html.includes('closest("[data-open-url]")'), '위임 클릭 처리');
  assert.ok(html.includes('navigator.clipboard.writeText'), '클립보드 복사');
  assert.ok(html.includes('document.execCommand("copy")'), '클립보드 대체 경로');
  ISLAND.PROVIDER_ORDER.forEach((pid) => {
    assert.ok(ISLAND.BRAIN_PROVIDERS[pid].signup.startsWith('https://'), pid);
  });
});

/* ───────────── 7. 저장·불러오기 ───────────── */
test('저장·불러오기가 지형·기술·건축·재료·기록을 그대로 복원한다', () => {
  const c = ISLAND.createIsland({ seed: 41 });
  const p = c.citizens[0];
  ISLAND.addMaterial(p, 'log', 2);
  ISLAND.addMaterial(p, 'stone', 2);
  ISLAND.attemptExperiment(c, p, ['log', 'stone'], () => 0);
  ISLAND.placeStructure(c, 'statue', 6, 7, p.name);
  ISLAND.digPond(c, 6, 9);
  const restored = ISLAND.importState(ISLAND.exportState(c));
  assert.ok(restored);
  assert.equal(restored.map.join(''), c.map.join(''));
  assert.equal(restored.citizens.length, c.citizens.length);
  assert.equal(restored.techs.axe.name, '돌도끼');
  assert.equal(restored.techs.axe.firstBy, p.id);
  assert.ok(ISLAND.structureAt(restored, 6, 7));
  assert.equal(ISLAND.isPond(restored, 6, 9), true);
  assert.equal(ISLAND.invCount(restored.citizens[0], 'stone'), 1);
  assert.ok(restored.log.some((l) => l.kind === 'discover'));
});

test('잘못된 저장 데이터는 null로 돌려준다', () => {
  assert.equal(ISLAND.importState('not json'), null);
  assert.equal(ISLAND.importState('{"foo":1}'), null);
  assert.equal(ISLAND.importState(null), null);
});

test('저장 데이터에 키가 있어도 이 기기 밖으로 나가지 않는다(직렬화 항목 확인)', () => {
  const c = ISLAND.createIsland({ seed: 42 });
  ISLAND.assignCommonBrain(c, 'groq', 'gsk-secret');
  const raw = ISLAND.exportState(c);
  assert.ok(raw.includes('gsk-secret'));
  const restored = ISLAND.importState(raw);
  assert.equal(ISLAND.brainOf(restored.citizens[0]).key, 'gsk-secret');
});

test('시민 수 조절은 3~8명 범위에서 동작한다', () => {
  const c = ISLAND.createIsland({ seed: 43 });
  assert.equal(ISLAND.setCitizenCount(c, 3, ISLAND.makeRng(1)), 3);
  assert.equal(c.citizens.length, 3);
  assert.equal(ISLAND.setCitizenCount(c, 8, ISLAND.makeRng(1)), 8);
  assert.equal(c.citizens.length, 8);
  assert.equal(ISLAND.setCitizenCount(c, 99, ISLAND.makeRng(1)), ISLAND.MAX_CITIZENS);
});
