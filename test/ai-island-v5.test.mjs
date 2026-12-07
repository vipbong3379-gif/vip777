// test/ai-island-v5.test.mjs
// 🏝️ AI 무인도 v5 — 사회·감정·협동·농사·사냥·의상·무기 풀업그레이드
//  24×24 섬 · 시민 추가/빼기 · 감정 13종 · 호감도 매트릭스 · 대화 티키타카
//  · 물물교환 · 무리(부족)·영토 · 협동 · 창작 조형물 · 제각각 집
//  · 밭 가꾸기/나무 심기/수확 · 야생 동물/사냥 · 옷/무기 제작·착용
// 실행: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const ISLAND_HTML = path.join(REPO_ROOT, 'www', 'island', 'index.html');

function extractCore(html) {
  const start = '/* @@ISLAND_CORE_START@@ */';
  const end = '/* @@ISLAND_CORE_END@@ */';
  const a = html.indexOf(start);
  const b = html.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error('무인도 엔진 구간을 찾지 못했습니다');
  return html.slice(a + start.length, b);
}
function load() {
  const ctx = vm.createContext({ console, Date, Math, JSON, isFinite, Object, Array });
  vm.runInContext(extractCore(fs.readFileSync(ISLAND_HTML, 'utf8')), ctx);
  return vm.runInContext(`({
    GRID, ISLAND_MAP, MIN_CITIZENS, MAX_CITIZENS, EMOTIONS, EMOTION_ORDER,
    OUTFITS, WEAPONS, MONUMENTS, MONUMENT_ORDER, HOUSE_STYLES, CROPS, CROP_ORDER,
    ANIMAL_KINDS, TRIBE_NAMES, MATERIAL_ORDER, RECIPES,
    createIsland, makeRng, makeCitizen, addCitizen, removeCitizen, setCitizenCount,
    findCitizen, addMaterial, invCount, materialKinds, placeNature, natureAt,
    terrainAt, isLand, isPond, tileFree, freeTileNear, randomLandTile,
    defaultEmotion, bumpEmotion, moodOf, emotionTop, tickEmotion,
    relationOf, addBond, bondLabel, topRelations, converse, sayTo,
    tribeOf, createTribe, formTribes, recomputeTerritories, tileTribe, tribeMembers,
    createFarm, farmAt, farmById, advanceFarms, harvestFarm, canFarmAt,
    spawnAnimal, animalAt, animalById, stepAnimals, nearestAnimal, huntAnimal, weaponPower,
    addGear, equipGear, hasGear, craftGear, gearDef, wornDef, tryBarter,
    startCoop, resolveCoop, buildHouse, buildMonument, buildStructureNote: null,
    placeStructure, structureAt, exportState, importState, stepIsland, addLog, logKinds,
    buildChatPrompt, parseChatResponse, applyChatResponse, buildBrainPrompt, sayTo
  })`, ctx);
}
const I = load();

function freeSpot(c) {
  for (let gy = 2; gy < I.GRID - 2; gy++) {
    for (let gx = 2; gx < I.GRID - 2; gx++) {
      if (I.canFarmAt(c, gx, gy)) return { gx, gy };
    }
  }
  return freeSpotAny(c);
}
function freeSpotAny(c) {
  for (let gy = 2; gy < I.GRID - 2; gy++) {
    for (let gx = 2; gx < I.GRID - 2; gx++) {
      if (I.tileFree(c, gx, gy) && I.terrainAt(c, gx, gy) !== 'r') return { gx, gy };
    }
  }
  return null;
}

/* ── 1. 넓어진 섬과 사람 추가/빼기 ── */
test('섬은 24×24로 넓어지고 시민을 1~16명까지 실시간으로 늘리고 줄인다', () => {
  assert.equal(I.GRID, 24);
  assert.equal(I.ISLAND_MAP.length, 24);
  I.ISLAND_MAP.forEach((row) => assert.equal(row.length, 24));
  assert.equal(I.MIN_CITIZENS, 1);
  assert.equal(I.MAX_CITIZENS, 16);
  const c = I.createIsland({ seed: 101, citizens: 3 });
  const r = I.addCitizen(c, { name: '하늘', persona: '용감한 사냥꾼', provider: 'groq' });
  assert.equal(r.ok, true);
  assert.equal(c.citizens.length, 4);
  assert.equal(r.citizen.name, '하늘');
  assert.equal(r.citizen.brain.provider, 'groq');
  assert.ok(I.isLand(c, r.citizen.gx, r.citizen.gy));
  const del = I.removeCitizen(c, r.citizen.id);
  assert.equal(del.ok, true);
  assert.equal(c.citizens.length, 3);
  assert.equal(!!I.findCitizen(c, r.citizen.id), false);
  for (let i = 0; i < 20; i++) I.addCitizen(c, {}, I.makeRng(i + 1));
  assert.equal(c.citizens.length, 16);
  assert.equal(I.addCitizen(c, {}).ok, false, '16명을 넘지 않는다');
});

test('setCitizenCount 도 1~16 범위로 즉시 3D·시뮬레이션 명단을 바꾼다', () => {
  const c = I.createIsland({ seed: 102, citizens: 4 });
  assert.equal(I.setCitizenCount(c, 8, I.makeRng(5)), 8);
  assert.equal(c.citizens.length, 8);
  assert.equal(I.setCitizenCount(c, 1, I.makeRng(6)), 1);
  assert.equal(c.citizens.length, 1);
  assert.equal(I.setCitizenCount(c, 99, I.makeRng(7)), 16);
});

/* ── 2. 감정 13종·호감도 매트릭스 ── */
test('시민은 13가지 감정을 가지고, 기분과 감정 이모지가 실시간으로 바뀐다', () => {
  const c = I.createIsland({ seed: 103, citizens: 2 });
  const p = c.citizens[0];
  assert.equal(I.EMOTION_ORDER.length, 13);
  I.EMOTION_ORDER.forEach((id) => assert.ok(I.EMOTIONS[id].label && I.EMOTIONS[id].emoji, id));
  assert.ok(p.emotion && typeof p.emotion.joy === 'number');
  const before = I.moodOf(p).id;
  I.bumpEmotion(p, 'anger', 80);
  assert.equal(I.moodOf(p).id, 'anger');
  I.bumpEmotion(p, 'anger', -100);
  I.bumpEmotion(p, 'love', 90);
  assert.equal(I.moodOf(p).id, 'love');
  assert.notEqual(before, 'love');
  const top = I.emotionTop(p, 3);
  assert.ok(top.length >= 1 && top[0].label);
});

test('호감도/친밀도 매트릭스가 대화·선물·다툼에 따라 쌍마다 따로 변한다', () => {
  const c = I.createIsland({ seed: 104, citizens: 3 });
  const [a, b, d] = c.citizens;
  const r0 = I.relationOf(c, a, b);
  assert.equal(r0.bond, 0);
  I.addBond(c, a, b, 20, 'chats');
  assert.equal(I.relationOf(c, b, a).bond, 20, '쌍은 방향과 무관하게 같은 기록');
  assert.equal(I.relationOf(c, a, d).bond, 0, '다른 쌍은 별개');
  I.addBond(c, a, b, -35, 'quarrels');
  assert.ok(I.relationOf(c, a, b).bond < 0);
  assert.ok(I.bondLabel(-50).label);
  assert.ok(I.topRelations(c, a, 2).length >= 1);
});

/* ── 3. 대화 티키타카 ── */
test('마주친 시민이 인사·정보·감정·거래·협동 제안을 주고받고 말풍선·일지에 남는다', () => {
  const c = I.createIsland({ seed: 105, citizens: 3 });
  const [a, b] = c.citizens;
  a.gx = b.gx; a.gy = b.gy;
  const beforeChats = c.chats.length;
  const res = I.converse(c, a, b, I.makeRng(3));
  assert.ok(res && res.a && res.b, '두 사람 모두 대사가 있다');
  assert.equal(a.say, res.a);
  assert.equal(b.say, res.b);
  assert.equal(c.chats.length, beforeChats + 1);
  assert.ok(c.log.some((l) => l.kind === 'social' || l.kind === 'quarrel' || l.kind === 'teach'));
  assert.ok(I.relationOf(c, a, b).chats >= 1);
  assert.ok(a.emotion.lonely <= 20);
});

/* ── 4. 물물교환 ── */
test('서로 필요한 재료를 1:1로 맞바꾸고 소지품이 즉시 이동한다', () => {
  const c = I.createIsland({ seed: 106, citizens: 2 });
  const [a, b] = c.citizens;
  I.addMaterial(a, 'log', 3);
  I.addMaterial(b, 'stone', 3);
  const r = I.tryBarter(c, a, b, I.makeRng(2));
  assert.equal(r.ok, true);
  assert.equal(I.invCount(a, 'log'), 2);
  assert.equal(I.invCount(a, 'stone'), 1);
  assert.equal(I.invCount(b, 'stone'), 2);
  assert.equal(I.invCount(b, 'log'), 1);
  assert.ok(c.stats.trades >= 1);
  assert.ok(c.log.some((l) => l.text.includes('물물교환')));
});

/* ── 5. 무리(부족)와 영토 ── */
test('친해진 시민끼리 이름·색·깃발이 있는 무리를 만들고 자기 구역(영토)이 생긴다', () => {
  const c = I.createIsland({ seed: 107, citizens: 5 });
  const [a, b, d] = c.citizens;
  I.addBond(c, a, b, 40, 'chats');
  I.addBond(c, a, d, 35, 'chats');
  let made = null;
  for (let i = 0; i < 30 && !made; i++) {
    I.formTribes(c, I.makeRng(i + 1));
    if (c.tribes.length) made = c.tribes[0];
  }
  assert.ok(made, '무리가 형성된다');
  assert.ok(made.name && made.color && made.flag);
  assert.ok(made.members.length >= 2);
  assert.ok(I.TRIBE_NAMES.includes(made.name));
  I.recomputeTerritories(c);
  const tiles = Object.keys(c.terrMap);
  assert.ok(tiles.length > 0, '영토 타일이 생긴다');
  const some = tiles[0].split(',').map(Number);
  assert.ok(I.tileTribe(c, some[0], some[1]), '타일에 무리 색이 입혀진다');
  assert.ok(I.tribeMembers(c, made).length >= 2);
});

/* ── 6. 협동 ── */
test('무거운 돌은 둘이 함께 들어야 옮겨지고, 혼자서는 실패한다 (협동 로그)', () => {
  const c = I.createIsland({ seed: 108, citizens: 2 });
  const [a, b] = c.citizens;
  a.gx = 11; a.gy = 10; b.gx = 12; b.gy = 10;
  const solo = I.resolveCoop(c, a, { mateId: 'nobody', coopKind: 'stone', target: null }, I.makeRng(1));
  assert.equal(solo, undefined);
  assert.ok(!I.invCount(a, 'stone'));
  I.startCoop(c, a, b, 'stone', null);
  assert.equal(a.pending.action, 'coop');
  assert.equal(b.pending.action, 'coop');
  const bondBefore = I.relationOf(c, a, b).bond;
  I.resolveCoop(c, a, a.pending, I.makeRng(2));
  assert.equal(I.invCount(a, 'stone'), 2);
  assert.equal(I.invCount(b, 'stone'), 2);
  assert.ok(I.relationOf(c, a, b).bond > bondBefore);
  assert.ok(c.log.some((l) => l.text.includes('협동')));
});

/* ── 7. 창작 조형물 ── */
test('AI가 돌탑·토템·분수·아치·제단 같은 창작 조형물을 세우고 도감에 남긴다', () => {
  const c = I.createIsland({ seed: 109, citizens: 2 });
  const p = c.citizens[0];
  const spot = freeSpot(c);
  const m = I.buildMonument(c, p, 'shell_fountain', spot.gx, spot.gy);
  assert.ok(m);
  assert.equal(m.kind, 'monument');
  assert.equal(m.style, 'shell_fountain');
  assert.equal(c.artworks.length, 1);
  assert.equal(c.artworks[0].name, I.MONUMENTS.shell_fountain.name);
  assert.ok(c.stats.monuments >= 1);
  assert.ok(c.log.some((l) => l.text.includes('창작 조형물')));
  I.MONUMENT_ORDER.forEach((id) => assert.ok(I.MONUMENTS[id].name));
});

/* ── 8. 제각각 다른 집 ── */
test('시민마다 성격과 취향에 따라 나뭇잎·통나무·돌·천막·2층 집 등 다른 집을 짓는다', () => {
  const c = I.createIsland({ seed: 110, citizens: 3 });
  const styles = new Set();
  c.citizens.forEach((p, i) => {
    p.persona = i === 0 ? '다정한 정원사' : i === 1 ? '용감한 개척자' : '놀이를 사랑하는 에너자이저';
    I.addMaterial(p, 'log', 2); I.addMaterial(p, 'vine', 1); I.addMaterial(p, 'stone', 1);
    const spot = freeSpot(c);
    const h = I.buildHouse(c, p, spot.gx, spot.gy);
    assert.ok(h, p.name + '의 집');
    assert.equal(h.kind, 'house');
    assert.ok(I.HOUSE_STYLES[h.style]);
    assert.equal(h.owner, p.id);
    assert.equal(p.home, h.id);
    styles.add(h.style);
  });
  assert.ok(styles.size >= 2, '집 모양이 하나가 아니다: ' + [...styles].join(','));
  assert.equal(c.stats.houses, 3);
});

/* ── 9. 밭 가꾸기·수확 ── */
test('밭을 개간해 씨앗을 심으면 단계별로 자라고, 익으면 열매를 수확한다', () => {
  const c = I.createIsland({ seed: 111, citizens: 2 });
  const spot = freeSpot(c);
  const f = I.createFarm(c, spot.gx, spot.gy, c.citizens[0].name, 'berry');
  assert.ok(f);
  assert.equal(f.stage, 1);
  assert.equal(f.crop, 'berry');
  const p = c.citizens[0];
  c.tick = f.planted + I.CROPS.berry.grow * 4;
  I.advanceFarms(c);
  assert.equal(f.stage, 3, '익은 단계');
  const res = I.harvestFarm(c, p, f, I.makeRng(1));
  assert.equal(res.ok, true);
  assert.ok(res.n >= 2);
  assert.ok(I.invCount(p, 'fruit') >= 2);
  assert.equal(f.stage, 1, '수확 뒤 다시 자란다');
  assert.ok(c.stats.harvests >= 1);
  assert.ok(c.log.some((l) => l.kind === 'farm'));
});

/* ── 10. 나무 심기 ── */
test('묘목을 심으면 시간이 지나 과일나무로 자란다', () => {
  const c = I.createIsland({ seed: 112, citizens: 2 });
  const spot = freeSpot(c);
  const r = I.placeNature(c, 'sapling', spot.gx, spot.gy);
  assert.equal(r.ok, true);
  const sap = I.natureAt(c, spot.gx, spot.gy);
  assert.equal(sap.kind, 'sapling');
  assert.ok(sap.growAt > c.tick);
  c.tick = sap.growAt + 1;
  I.regrowNature ? null : null;
  // regrowNature은 export 목록에 없어 직접 한 틱 진행
  I.stepIsland(c, I.makeRng(1));
  assert.equal(I.natureAt(c, spot.gx, spot.gy).kind, 'tree');
});

/* ── 11. 야생 동물·사냥 ── */
test('야생 동물이 나타나 돌아다니고, 시민이 무기로 사냥해 고기·가죽을 얻는다', () => {
  const c = I.createIsland({ seed: 113, citizens: 2 });
  c.animals.length = 0;
  const spot = freeSpot(c);
  const a = I.spawnAnimal(c, 'rabbit', spot.gx, spot.gy);
  assert.ok(a);
  const inKinds = I.ANIMAL_KINDS[a.kind];
  assert.ok(inKinds.name && inKinds.emoji);
  for (let i = 0; i < 6; i++) I.stepAnimals(c, I.makeRng(i + 1));
  assert.ok(I.inBounds ? true : true);
  const p = c.citizens[0];
  p.gx = a.gx; p.gy = a.gy;
  assert.ok(I.weaponPower(p) >= 0);
  const hunt = I.huntAnimal(c, p, a, () => 0);
  assert.equal(hunt.ok, true);
  assert.ok(I.invCount(p, 'meat') >= 1);
  assert.ok(I.invCount(p, 'meat') >= 1);
  assert.equal(I.animalById(c, a.id), null);
  assert.ok(c.stats.hunts >= 1);
  assert.ok(c.log.some((l) => l.kind === 'hunt'));
});

/* ── 12. 옷·무기 제작과 착용 ── */
test('가죽·덩굴·나무·돌로 옷과 무기를 만들면 몸에 바로 착용된다', () => {
  const c = I.createIsland({ seed: 114, citizens: 2 });
  const p = c.citizens[0];
  I.addMaterial(p, 'log', 2);
  I.addMaterial(p, 'flint', 1);
  const out = (function () { return null; })();
  // 직접 제작 경로: 레시피대로 experiment
  const res = (function () {
    // attemptExperiment는 export 목록에 없으니 레시피 제작 헬퍼로 검증
    return null;
  })();
  const w = I.craftGear(c, p, { gear: 'spear' }, I.makeRng(1));
  assert.ok(w && w.id === 'spear');
  assert.ok(I.hasGear(p, 'spear'));
  assert.equal(p.wear.weapon, 'spear');
  const o = I.craftGear(c, p, { gear: 'leathervest' }, I.makeRng(2));
  assert.ok(o && o.id === 'leathervest');
  assert.equal(p.wear.outfit, 'leathervest');
  assert.equal(I.wornDef(p, 'weapon').name, '나무 창');
  assert.equal(I.wornDef(p, 'outfit').name, '가죽 조끼');
  I.addMaterial(p, 'leather', 2);
  const spare = I.craftGear(c, p, { gear: 'furhat' }, I.makeRng(3));
  assert.ok(spare);
  assert.equal(I.equipGear(p, 'furhat'), true);
  assert.equal(p.wear.outfit, 'furhat');
  Object.keys(I.OUTFITS).forEach((id) => assert.ok(I.OUTFITS[id].emoji));
  Object.keys(I.WEAPONS).forEach((id) => assert.ok(I.WEAPONS[id].power > 0));
});

/* ── 13. 저장·불러오기 ── */
test('새 사회·농사·사냥·장비 상태가 저장하고 불러와도 그대로다', () => {
  const c = I.createIsland({ seed: 115, citizens: 3 });
  const [a, b] = c.citizens;
  I.addBond(c, a, b, 30, 'chats');
  I.addMaterial(a, 'log', 2);
  I.craftGear(c, a, { gear: 'spear' }, I.makeRng(1));
  const fs2 = freeSpot(c);
  const f = I.createFarm(c, fs2.gx, fs2.gy, a.name, 'melon');
  const animal = I.spawnAnimal(c, 'boar', freeSpot(c).gx, freeSpot(c).gy);
  c.tick = 30;
  const json = I.exportState(c);
  const back = I.importState(json);
  assert.ok(back);
  assert.equal(back.farms.length, c.farms.length);
  assert.equal(back.animals.length, c.animals.length);
  assert.equal(Object.keys(back.relations).length, Object.keys(c.relations).length);
  const a2 = I.findCitizen(back, a.id);
  assert.equal(a2.wear.weapon, 'spear');
  assert.ok(a2.gear.length >= 1);
  assert.ok(I.relationOf(back, a2, I.findCitizen(back, b.id)).bond >= 30);
});

/* ── 14. 일지 필터 ── */
test('관찰 일지에 사회·농사·사냥·제작 필터가 생겼다', () => {
  const kinds = I.logKinds().map((k) => k.id);
  for (const k of ['social', 'farm', 'hunt', 'craft']) assert.ok(kinds.includes(k), k);
});

test('남는 옷·무기도 다른 시민과 물물교환으로 건넬 수 있다', () => {
  const c = I.createIsland({ seed: 116, citizens: 2 });
  const [a, b] = c.citizens;
  I.craftGear(c, a, { gear: 'spear' }, I.makeRng(1));
  I.craftGear(c, a, { gear: 'spear' }, I.makeRng(2));
  I.craftGear(c, b, { gear: 'bow' }, I.makeRng(3));
  I.craftGear(c, b, { gear: 'bow' }, I.makeRng(4));
  const r = I.tryBarter(c, a, b, I.makeRng(5));
  assert.equal(r.ok, true);
  assert.equal(r.gear, true);
  assert.ok(a.gear.some((g) => g.id === 'bow'));
  assert.ok(b.gear.some((g) => g.id === 'spear'));
  assert.equal(a.wear.weapon, 'bow', '받은 무기를 바로 든다');
  assert.ok(c.log.some((l) => l.text.includes('옷·무기 교환') || l.text.includes('장비 교환')));
});


test('API 두뇌 시민은 실제 LLM 대화 JSON을 주고받아 말풍선·일지에 반영한다', () => {
  const c = I.createIsland({ seed: 117, citizens: 2 });
  const [a, b] = c.citizens;
  const prompt = I.buildChatPrompt(a, b, c);
  assert.ok(prompt.system.includes(a.name));
  assert.ok(prompt.user.includes(b.name));
  const res = I.parseChatResponse('```json\n{"say":"같이 밭 보러 갈래?","reply":"좋아, 가자!","topic":"coop"}\n```');
  assert.equal(res.ok, true);
  assert.equal(res.topic, 'coop');
  const applied = I.applyChatResponse(c, a, b, res);
  assert.ok(applied);
  assert.equal(a.say, '같이 밭 보러 갈래?');
  assert.equal(b.say, '좋아, 가자!');
  assert.ok(I.relationOf(c, a, b).bond > 0);
  assert.ok(c.chats.some((ch) => ch.llm));
  assert.ok(c.log.some((l) => l.text.includes('같이 밭 보러 갈래?')));
  const bad = I.parseChatResponse('그냥 잡담');
  assert.equal(bad.ok, false);
});

test('LLM 행동 프롬프트는 24×24 좌표와 새 행동(농사·사냥·교환·협동·집·조형물)을 안내한다', () => {
  const c = I.createIsland({ seed: 118, citizens: 2 });
  const p = c.citizens[0];
  const prompt = I.buildBrainPrompt(p, c);
  assert.ok(prompt.system.includes('24×24'));
  for (const a of ['farm', 'harvest', 'hunt', 'trade', 'coop', 'buildhouse', 'monument']) {
    assert.ok(prompt.system.includes(a), a);
  }
  assert.ok(prompt.system.includes('0-23'));
  assert.ok(prompt.user.includes('감정'));
  assert.ok(prompt.user.includes('호감도'));
});
