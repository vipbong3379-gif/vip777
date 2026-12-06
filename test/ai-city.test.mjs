// test/ai-city.test.mjs
// 🏙️ AI 창조주 도시 v2 — 16×16 대도시 · 낮/노을/밤 시간 순환 · 시민 생활 루틴
// 엔진(core.js)을 실제 배포 HTML에서 떼어 node에서 그대로 실행해 검증한다.
// 실행: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const CITY_HTML = path.join(REPO_ROOT, 'www', 'city', 'index.html');
const CITY_SINGLE = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-city.html');

function readCityHtml() {
  return fs.readFileSync(CITY_HTML, 'utf8');
}

function extractCore(html) {
  const start = '/* @@CITY_CORE_START@@ */';
  const end = '/* @@CITY_CORE_END@@ */';
  const a = html.indexOf(start);
  const b = html.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error('도시 엔진 구간을 찾지 못했습니다');
  return html.slice(a + start.length, b);
}

function loadCity(globals = {}) {
  const ctx = vm.createContext({ console, Date, Math, JSON, isFinite, ...globals });
  vm.runInContext(extractCore(readCityHtml()), ctx);
  const api = vm.runInContext(`({
    GRID, TILE_W, TILE_H, MAP, TERRAINS, WEATHERS, WEATHER_ORDER, TIME_PHASES, TIME_ORDER,
    ITEM_KINDS, ITEM_ORDER, STRUCTURE_KINDS, STRUCTURE_ORDER, ACTIONS, ACTION_STATUS,
    DEFAULT_CITIZENS, LINES, MINUTES_PER_TICK, MIN_CITIZENS, MAX_CITIZENS, LAMP_SPOTS,
    createCity, makeRng, pick, clamp, worldOf, projectWorld, projectTile, tileFromScreen,
    addLog, dropItem, placeStructure, removeAt, structureAt, itemAt, tileFree, tileStandable,
    terrainAt, terrainInfo, districtAt, isWater, isRoad, findPath, canWalk,
    energyDrainPerTick, applyItemEffect, setWeather, setTimeOfDay, setAutoTime, applyRevelation,
    decideDemoAction, queueAction, resolveAction, stepCitizen, stepCity,
    buildAiPrompt, parseAiResponse, setCitizenCount, exportState, importState,
    findStructure, findCitizen, nearestItem, nearestCitizen, nearestStructure, inBounds, dist,
    normalizeClock, timeLabel, phaseOf, sunAt, isNightTime, isWorkHours, isLunchTime,
    relate, spreadRumor, structureById, homeStructures, workStructures
  })`, ctx);
  return api;
}

const CITY = loadCity();

/* ───────────── 1. 16×16 대도시 ───────────── */
test('도시는 16×16(256칸) 격자에 시민 8명·건물·물건을 갖고 시작한다', () => {
  const c = CITY.createCity({ seed: 1 });
  assert.equal(CITY.GRID, 16);
  assert.equal(c.citizens.length, 8);
  assert.equal(c.weather, 'clear');
  assert.equal(c.rules.mode, 'island');
  assert.ok(c.structures.length >= 60, '기본 건물·가로등이 충분히 있어야 한다: ' + c.structures.length);
  assert.ok(c.items.length >= 3, '기본 물건이 있어야 한다');
  assert.ok(c.log.length >= 1, '개국 로그가 있어야 한다');
  assert.ok(c.clock >= 0 && c.clock < 1440);
  c.citizens.forEach((p) => {
    assert.ok(CITY.inBounds(p.gx, p.gy), p.name + ' 위치가 도시 안');
    assert.equal(p.energy, 82);
    assert.equal(p.credits, 140);
    assert.ok(p.memory.length >= 1);
    assert.ok(p.job, '직업이 있어야 한다');
  });
});

test('지형도는 16행×16열이며 숲·호수·다리·섬·도로·광장·모래사장을 담는다', () => {
  assert.equal(CITY.MAP.length, 16);
  CITY.MAP.forEach((row, i) => assert.equal(row.length, 16, i + '행 길이'));
  const flat = CITY.MAP.join('');
  for (const ch of ['.', 'r', 'p', '~', '=', 'i', 's', 'f', 'c']) {
    assert.ok(flat.includes(ch), '지형 문자 ' + ch);
  }
  assert.ok(flat.split('~').length - 1 >= 12, '큰 호수가 있어야 한다');
});

test('기본 건물은 모두 물이 아닌 칸 위에 서 있고 서로 겹치지 않는다', () => {
  const c = CITY.createCity({ seed: 2 });
  const seen = new Set();
  c.structures.forEach((s) => {
    assert.ok(CITY.inBounds(s.gx, s.gy));
    assert.ok(!CITY.isWater(s.gx, s.gy), s.kind + ' 이(가) 물 위에 있음');
    const k = s.gx + ',' + s.gy;
    assert.equal(seen.has(k), false, k + ' 칸에 건물이 겹침');
    seen.add(k);
  });
  assert.ok(CITY.findStructure(c, 'cityhall'), '시청');
  assert.ok(CITY.findStructure(c, 'fountain'), '분수대');
  assert.ok(CITY.findStructure(c, 'library'), '도서관');
  assert.ok(CITY.findStructure(c, 'lab'), '연구소');
  assert.ok(CITY.findStructure(c, 'court'), '농구장');
  assert.ok(CITY.findStructure(c, 'gazebo'), '호수섬 정자');
  assert.ok(CITY.findStructure(c, 'lamp'), '가로등');
});

test('구역 이름: 중앙 광장·호수·동쪽 학술지구·서쪽 주거지구', () => {
  assert.equal(CITY.districtAt(10, 7), '중앙 광장');
  assert.equal(CITY.districtAt(12, 1), '호수');
  assert.equal(CITY.districtAt(13, 6), '동쪽 학술지구');
  assert.equal(CITY.districtAt(1, 6), '서쪽 주거지구');
  assert.equal(CITY.districtAt(6, 14), '남쪽 주거지구');
});

test('아이소메트릭 좌표 변환이 16×16 전체에서 왕복 일치한다', () => {
  const cam = { zoom: 0.9, panX: -300, panY: -260, viewW: 390, viewH: 560 };
  for (const [gx, gy] of [[0, 0], [15, 15], [0, 15], [15, 0], [8, 8], [12, 2]]) {
    const p = CITY.projectTile(gx, gy, cam);
    const back = CITY.tileFromScreen(p.x, p.y, cam);
    assert.deepEqual(JSON.parse(JSON.stringify(back)), { gx, gy });
  }
});

test('난수 생성기는 같은 씨앗이면 같은 순서를 낸다', () => {
  const a = CITY.makeRng(42), b = CITY.makeRng(42);
  for (let i = 0; i < 20; i++) assert.equal(a(), b());
  assert.notEqual(CITY.makeRng(1)(), CITY.makeRng(2)());
});

/* ───────────── 2. 시간 순환 ───────────── */
test('시간대 4종과 시계 — 아침/낮/노을/밤 경계가 맞다', () => {
  assert.deepEqual([...CITY.TIME_ORDER].sort(), ['dawn', 'day', 'night', 'sunset'].sort());
  assert.equal(CITY.phaseOf(360).id, 'dawn');
  assert.equal(CITY.phaseOf(10 * 60).id, 'day');
  assert.equal(CITY.phaseOf(18 * 60).id, 'sunset');
  assert.equal(CITY.phaseOf(23 * 60).id, 'night');
  assert.equal(CITY.phaseOf(3 * 60).id, 'night');
  assert.equal(CITY.timeLabel(8 * 60 + 5), '08:05');
});

test('태양 고도·그림자 방향·길이가 하루 동안 실제로 변한다', () => {
  const dawn = CITY.sunAt(6 * 60 + 30);
  const noon = CITY.sunAt(12 * 60);
  const dusk = CITY.sunAt(18 * 60 + 20);
  assert.ok(noon.elevation > dawn.elevation, '낮이 아침보다 높다');
  assert.ok(noon.elevation > dusk.elevation);
  assert.ok(dawn.shadowLen > noon.shadowLen, '아침 그림자가 낮보다 길다');
  assert.ok(dusk.shadowLen > noon.shadowLen, '노을 그림자가 낮보다 길다');
  assert.ok(dawn.shadowDir < 0 && dusk.shadowDir > 0, '그림자 방향이 반대로 바뀐다');
  assert.ok(CITY.sunAt(23 * 60).lampGlow > 0.9, '밤에는 가로등이 켜진다');
  assert.equal(CITY.sunAt(12 * 60).lampGlow, 0, '한낮에는 가로등이 꺼진다');
});

test('시간은 틱마다 8분씩 흐르고 자정을 넘으면 날짜가 바뀐다', () => {
  const c = CITY.createCity({ seed: 4, clock: 23 * 60 + 40 });
  const rng = CITY.makeRng(1);
  CITY.stepCity(c, rng);
  CITY.stepCity(c, rng);
  CITY.stepCity(c, rng);
  assert.equal(c.day, 2, '자정을 넘겨 2일차');
  assert.ok(c.clock < 60);
  const before = c.clock;
  CITY.stepCity(c, rng);
  assert.equal(CITY.normalizeClock(c.clock - before), CITY.MINUTES_PER_TICK);
});

test('창조주가 직접 시간대를 고르고, 자동 순환을 끄고 켤 수 있다', () => {
  const c = CITY.createCity({ seed: 5 });
  const r = CITY.setTimeOfDay(c, 'sunset', CITY.makeRng(2));
  assert.equal(r.ok, true);
  assert.equal(c.clock, CITY.TIME_PHASES.sunset.clock);
  assert.equal(CITY.phaseOf(c.clock).id, 'sunset');
  assert.equal(r.reactions.length, c.citizens.length);
  assert.equal(CITY.setTimeOfDay(c, 'lava', CITY.makeRng(1)).ok, false);
  CITY.setAutoTime(c, false);
  assert.equal(c.autoTime, false);
  const clock = c.clock;
  CITY.stepCity(c, CITY.makeRng(3));
  assert.equal(c.clock, clock, '자동 순환이 꺼져 있으면 시간이 멈춘다');
  CITY.setAutoTime(c, true);
  CITY.stepCity(c, CITY.makeRng(3));
  assert.equal(c.clock, CITY.normalizeClock(clock + CITY.MINUTES_PER_TICK));
});

/* ───────────── 3. 날씨 ───────────── */
test('날씨 5종이 모두 있고, 바꾸면 모든 시민이 반응한다', () => {
  assert.deepEqual([...CITY.WEATHER_ORDER].sort(), ['clear', 'fog', 'rain', 'rainbow', 'snow'].sort());
  const c = CITY.createCity({ seed: 3 });
  const rng = CITY.makeRng(9);
  const r = CITY.setWeather(c, 'rain', rng);
  assert.equal(r.ok, true);
  assert.equal(c.weather, 'rain');
  assert.equal(r.reactions.length, c.citizens.length);
  assert.ok(r.tip.includes('비'));
  assert.equal(c.log[c.log.length - 1].icon, '🌧️');
  assert.equal(CITY.setWeather(c, 'lava', rng).ok, false);
});

test('생존 경쟁 도시에서만 에너지가 크게 줄고, 나쁜 날씨일수록 더 준다', () => {
  const island = { mode: 'island' };
  const city = { mode: 'city' };
  const a = CITY.energyDrainPerTick(island, 'clear', {});
  const b = CITY.energyDrainPerTick(city, 'clear', {});
  assert.ok(a > 0, '섬에서도 천천히 줄어든다');
  assert.ok(b > a, '생존 도시가 더 빨리 준다');
  assert.ok(CITY.energyDrainPerTick(city, 'snow', {}) > CITY.energyDrainPerTick(city, 'clear', {}));
  assert.ok(CITY.energyDrainPerTick(city, 'snow', { shelter: 3 }) < CITY.energyDrainPerTick(city, 'snow', {}));
});

/* ───────────── 4. 물건 ───────────── */
test('물건 효과: 사과 +30 에너지, 코인 +50 크레딧, 농구공 +기분', () => {
  const c = { energy: 50, credits: 10, joy: 20, hunger: 50, inventory: [] };
  const apple = CITY.applyItemEffect(c, { kind: 'apple' }, CITY.makeRng(1));
  assert.equal(apple.energy, 30);
  assert.equal(c.energy, 80);
  CITY.applyItemEffect(c, { kind: 'coin' }, CITY.makeRng(1));
  assert.equal(c.credits, 60);
  const ball = CITY.applyItemEffect(c, { kind: 'ball' }, CITY.makeRng(1));
  assert.equal(ball.joy, 25);
  assert.equal(c.joy, 45);
  const full = { energy: 95, credits: 0, joy: 0, hunger: 0, inventory: [] };
  CITY.applyItemEffect(full, { kind: 'apple' }, CITY.makeRng(1));
  assert.equal(full.energy, 100, '에너지는 100을 넘지 않는다');
});

test('직접 만든 물건은 적은 효과 설명을 읽어 다르게 적용된다', () => {
  const mk = () => ({ energy: 40, credits: 0, joy: 0, hunger: 0, inventory: [] });
  const e = mk();
  CITY.applyItemEffect(e, { kind: 'custom', effectText: '에너지가 가득 찬다' }, CITY.makeRng(1));
  assert.equal(e.energy, 60);
  const m = mk();
  CITY.applyItemEffect(m, { kind: 'custom', effectText: '돈이 생긴다' }, CITY.makeRng(1));
  assert.equal(m.credits, 30);
  const j = mk();
  CITY.applyItemEffect(j, { kind: 'custom', effectText: '신나서 행복해진다' }, CITY.makeRng(1));
  assert.equal(j.joy, 30);
});

test('미스터리 박스는 매번 정해진 효과 중 하나를 낸다', () => {
  const outcomes = new Set();
  for (let s = 0; s < 40; s++) {
    const c = { energy: 10, credits: 0, joy: 0, hunger: 0, inventory: [] };
    const r = CITY.applyItemEffect(c, { kind: 'box' }, CITY.makeRng(s));
    outcomes.add(r.text.slice(0, 12));
    assert.ok(r.text.length > 0);
  }
  assert.ok(outcomes.size >= 3, '박스는 여러 결과를 낸다');
});

/* ───────────── 5. 지형·건설 ───────────── */
test('빈 땅에만 물건을 떨어뜨릴 수 있고, 호수 위에는 못 놓는다', () => {
  const c = CITY.createCity({ seed: 5 });
  assert.equal(CITY.dropItem(c, 'apple', 0, 7).ok, true);
  assert.equal(CITY.dropItem(c, 'apple', 10, 5).ok, false, '건물 위에는 못 놓는다');
  assert.equal(CITY.dropItem(c, 'apple', 99, 0).ok, false, '도시 밖');
  assert.equal(CITY.dropItem(c, 'apple', 11, 1).ok, false, '호수 위');
  const before = c.structures.length;
  const ember = CITY.dropItem(c, 'ember', 6, 8);
  assert.equal(ember.ok, true);
  assert.ok(c.structures.length > before, '불씨가 모닥불을 만든다');
  assert.ok(CITY.structureAt(c, 6, 8).fireTicks > 0);
});

test('건물 설치·철거·지우개가 16×16 격자에 정확히 반영된다', () => {
  const c = CITY.createCity({ seed: 6 });
  assert.equal(CITY.placeStructure(c, 'library', 9, 12).ok, true);
  assert.equal(CITY.structureAt(c, 9, 12).kind, 'library');
  assert.equal(CITY.placeStructure(c, 'house', 9, 12).ok, false, '같은 칸에 두 번 못 지음');
  assert.equal(CITY.placeStructure(c, 'spaceship', 9, 13).ok, false, '없는 건물');
  assert.equal(CITY.placeStructure(c, 'house', 11, 1).ok, false, '물 위에는 못 지음');
  const rm = CITY.removeAt(c, 9, 12);
  assert.equal(rm.ok, true);
  assert.equal(CITY.structureAt(c, 9, 12), null);
  assert.equal(CITY.removeAt(c, 9, 12).ok, false, '빈 칸은 지울 것이 없음');
});

test('호수는 걸을 수 없고 다리·섬은 걸을 수 있다', () => {
  assert.equal(CITY.terrainInfo(11, 1).walk, false);
  assert.equal(CITY.terrainInfo(12, 2).walk, true, '다리');
  assert.equal(CITY.terrainInfo(13, 1).walk, true, '섬');
  assert.equal(CITY.canWalk(CITY.createCity({ seed: 7 }), 11, 1), false);
});

test('길찾기는 호수를 돌아 다리로 섬까지 이어진다', () => {
  const c = CITY.createCity({ seed: 7 });
  const p = CITY.findPath(c, { gx: 8, gy: 9 }, { gx: 12, gy: 1 });
  assert.ok(p && p.length > 5, '섬까지 경로가 있어야 한다');
  p.forEach((t) => assert.ok(CITY.isWater(t.gx, t.gy) === false, '경로가 물을 지나지 않는다'));
  const blocked = CITY.findPath(c, { gx: 8, gy: 9 }, { gx: 11, gy: 1 });
  assert.equal(blocked, null, '물 한가운데로는 갈 수 없다');
});

test('도시 규칙 스위치(생존·도둑질·제작)가 AI 판단을 바꾼다', () => {
  const c = CITY.createCity({ seed: 7 });
  const thief = c.citizens[0];
  thief.credits = 10;
  thief.hunger = 10;
  thief.energy = 80;
  let steals = 0;
  for (let s = 0; s < 80; s++) {
    const a = CITY.decideDemoAction(thief, c, CITY.makeRng(s));
    if (a.action === 'steal') steals++;
  }
  assert.equal(steals, 0, '자유 놀이 섬에서는 훔치지 않는다');
  c.rules.mode = 'city';
  c.rules.theft = true;
  c.clock = 19 * 60 + 30;
  c.autoTime = false;
  for (let s = 0; s < 80; s++) {
    const a = CITY.decideDemoAction(thief, c, CITY.makeRng(s));
    if (a.action === 'steal') steals++;
  }
  assert.ok(steals > 0, '도둑질 허용 시 훔치는 판단이 나온다');

  const rich = c.citizens[1];
  rich.credits = 500;
  rich.inventory.push({ name: '사과', emoji: '🍎', kind: 'apple' });
  c.rules.crafting = false;
  let builds = 0, trades = 0;
  for (let s = 0; s < 200; s++) {
    const a = CITY.decideDemoAction(rich, c, CITY.makeRng(s));
    if (a.action === 'build') builds++;
    if (a.action === 'trade') trades++;
  }
  assert.equal(builds, 0);
  assert.equal(trades, 0);
});

/* ───────────── 6. 생활 루틴 ───────────── */
test('직업과 일터가 맞물린다 — 점원은 상점, 사서는 도서관', () => {
  const c = CITY.createCity({ seed: 10 });
  c.citizens.forEach((p) => {
    const w = CITY.structureById(c, p.workId);
    assert.ok(w, p.name + '의 일터');
    const job = ['상점 점원', '카페 바리스타', '편의점 직원', '사서', '연구원', '공무원'].indexOf(p.job);
    const expectKind = ['shop', 'cafe', 'mart', 'library', 'lab', 'cityhall'][job];
    assert.equal(w.kind, expectKind, p.name + '의 직업과 일터');
    const h = CITY.structureById(c, p.homeId);
    assert.ok(h, p.name + '의 집');
  });
});

test('밤에는 집으로 돌아가 잠잔다', () => {
  const c = CITY.createCity({ seed: 8, clock: 22 * 60 + 30 });
  c.autoTime = false;
  const p = c.citizens[2];
  p.energy = 55;
  p.hunger = 10;
  p.sleeping = false;
  p.pending = null;
  const a = CITY.decideDemoAction(p, c, CITY.makeRng(3));
  assert.equal(a.action, 'sleep');
  const home = CITY.structureById(c, p.homeId);
  assert.deepEqual(JSON.parse(JSON.stringify(a.target)), { gx: home.gx, gy: home.gy });
});

test('근무 시간에는 일터로 가고, 일하면 크레딧과 근무 실적이 쌓인다', () => {
  const c = CITY.createCity({ seed: 9, clock: 10 * 60 });
  c.autoTime = false;
  const p = c.citizens[0];
  p.energy = 80; p.hunger = 10; p.workDone = 0; p.pending = null;
  const a = CITY.decideDemoAction(p, c, CITY.makeRng(2));
  assert.equal(a.action, 'work');
  const w = CITY.structureById(c, p.workId);
  assert.deepEqual(JSON.parse(JSON.stringify(a.target)), { gx: w.gx, gy: w.gy });
  p.gx = w.gx; p.gy = w.gy; p.pending = { action: 'work' };
  const credits = p.credits;
  CITY.resolveAction(p, c, CITY.makeRng(5));
  assert.ok(p.credits > credits, '일하면 크레딧이 늘어난다');
  assert.equal(p.workDone, 1);
});

test('배고프면 카페·편의점으로 가서 크레딧을 내고 먹는다', () => {
  const c = CITY.createCity({ seed: 11, clock: 15 * 60 });
  c.autoTime = false;
  const p = c.citizens[1];
  p.hunger = 92; p.credits = 200; p.energy = 50; p.pending = null; p.workDone = 6;
  const a = CITY.decideDemoAction(p, c, CITY.makeRng(4));
  assert.equal(a.action, 'eat');
  const spot = CITY.structureAt(c, a.target.gx, a.target.gy);
  assert.ok(['cafe', 'mart', 'house', 'apartment'].includes(spot.kind));
  p.gx = a.target.gx; p.gy = a.target.gy;
  p.pending = { action: 'eat' };
  const credits = p.credits;
  CITY.resolveAction(p, c, CITY.makeRng(6));
  assert.ok(p.hunger <= 12, '배고픔이 풀린다');
  if (spot.kind === 'cafe' || spot.kind === 'mart') assert.equal(p.credits, credits - 25, '식사비 25');
});

test('점심시간에는 일하던 시민도 식사를 챙긴다', () => {
  const c = CITY.createCity({ seed: 12, clock: 12 * 60 + 30 });
  c.autoTime = false;
  const p = c.citizens[3];
  p.hunger = 50; p.credits = 120; p.workDone = 0; p.pending = null;
  const a = CITY.decideDemoAction(p, c, CITY.makeRng(1));
  assert.equal(a.action, 'eat');
});

test('잠자는 동안 에너지가 회복되고 아침에 깨어난다', () => {
  const c = CITY.createCity({ seed: 13, clock: 23 * 60 });
  c.autoTime = false;
  const p = c.citizens[0];
  p.sleeping = true;
  p.energy = 40;
  for (let i = 0; i < 4; i++) CITY.stepCitizen(p, c, CITY.makeRng(i));
  assert.ok(p.energy > 40, '자는 동안 에너지가 오른다');
  c.clock = 6 * 60 + 30;
  CITY.stepCitizen(p, c, CITY.makeRng(3));
  assert.equal(p.sleeping, false, '아침이면 깨어난다');
});

/* ───────────── 7. 사회 시뮬레이션 ───────────── */
test('대화로 호감도가 오르고, 동맹을 맺으면 서로 돕는다', () => {
  const c = CITY.createCity({ seed: 14 });
  const a = c.citizens[0], b = c.citizens[1];
  a.pending = { action: 'talk', mateId: b.id };
  CITY.resolveAction(a, c, CITY.makeRng(2));
  assert.ok((a.relations[b.id] || 0) > 0, '대화 후 호감도 상승');
  a.pending = { action: 'ally', mateId: b.id };
  CITY.resolveAction(a, c, CITY.makeRng(3));
  assert.equal(!!a.allies[b.id], true);
  assert.equal(!!b.allies[a.id], true);
  /* 동맹이 크레딧을 빌려준다 */
  b.credits = 200;
  let borrowed = false;
  for (let i = 0; i < 40 && !borrowed; i++) {
    a.credits = 0;
    a.pending = null; a.target = null; a.path = null;
    const evs = CITY.stepCitizen(a, c, CITY.makeRng(i));
    if (evs.some((e) => e.text.includes('빌려'))) borrowed = true;
  }
  assert.ok(borrowed, '동맹이 위기 때 크레딧을 빌려준다');
});

test('소문은 듣는 사람의 호감도를 바꾸고 도시에 기록된다', () => {
  const c = CITY.createCity({ seed: 15 });
  const a = c.citizens[0], b = c.citizens[1], about = c.citizens[2];
  a.relations[about.id] = -40;
  const rumor = CITY.spreadRumor(c, a, b, CITY.makeRng(4));
  assert.ok(rumor);
  assert.equal(rumor.positive, false);
  assert.ok((b.relations[rumor.about] || 0) < 0, '나쁜 소문은 호감을 떨어뜨린다');
  assert.ok(c.rumors.length >= 1);
});

test('생존 경쟁 도시에서 크레딧이 실제로 오가고 감옥도 쓰인다', () => {
  const c = CITY.createCity({ seed: 16, clock: 10 * 60 });
  c.rules.mode = 'city';
  c.rules.theft = true;
  c.autoTime = false;
  c.citizens.forEach((p) => { p.credits = 30; p.energy = 90; p.hunger = 10; });
  const rng = CITY.makeRng(33);
  for (let i = 0; i < 150; i++) CITY.stepCity(c, rng);
  const stolen = c.log.filter((l) => l.icon === '😈' || l.icon === '🚔').length;
  assert.ok(stolen > 0, '도둑질 사건이 일어난다');
});

test('방화 허용 시 불씨가 옆 건물로 번진다', () => {
  const c = CITY.createCity({ seed: 17 });
  c.rules.crafting = false;
  c.rules.arson = true;
  CITY.removeAt(c, 6, 14);
  const before = c.structures.length;
  assert.equal(CITY.placeStructure(c, 'house', 6, 14).ok, true);
  CITY.dropItem(c, 'ember', 6, 13);
  const rng = CITY.makeRng(2);
  for (let i = 0; i < 8; i++) CITY.stepCity(c, rng);
  assert.equal(c.structures.some((s) => s.gx === 6 && s.gy === 14 && s.kind === 'house'), false, '옆 집이 타 버렸다');
  assert.ok(c.log.some((l) => l.text.includes('번져')), '불이 번진 기록');
  assert.ok(c.structures.length <= before + 2);
});

test('불씨는 방화 금지 도시에서는 따뜻한 모닥불로 남는다', () => {
  const c = CITY.createCity({ seed: 18 });
  c.rules.crafting = false;
  c.rules.arson = false;
  CITY.dropItem(c, 'ember', 6, 8);
  const rng = CITY.makeRng(2);
  for (let i = 0; i < 8; i++) CITY.stepCity(c, rng);
  const fire = c.structures.find((s) => s.gx === 6 && s.gy === 8 && s.kind === 'fire');
  assert.ok(fire, '모닥불이 남아 있다');
  assert.equal(fire.fireTicks, 0);
});

/* ───────────── 8. 인구 ───────────── */
test('시민 수를 3~12명 사이로 조절할 수 있다', () => {
  const c = CITY.createCity({ seed: 19 });
  assert.equal(CITY.setCitizenCount(c, 12, CITY.makeRng(1)), 12);
  assert.equal(c.citizens.length, 12);
  assert.equal(CITY.setCitizenCount(c, 2, CITY.makeRng(1)), 3, '최소 3명');
  assert.equal(CITY.setCitizenCount(c, 99, CITY.makeRng(1)), 12, '최대 12명');
  assert.equal(CITY.createCity({ seed: 3, citizens: 99 }).citizens.length, 12);
});

/* ───────────── 9. AI 두뇌 ───────────── */
test('LLM 응답 파서: 코드블록 JSON·잘못된 값도 안전하게 처리하고 16×16으로 자른다', () => {
  const good = CITY.parseAiResponse('```json\n{"action":"build","target":{"gx":3,"gy":19},"say":"집 짓자","memo":"벽돌"}\n```');
  assert.equal(good.ok, true);
  assert.equal(good.action, 'build');
  assert.deepEqual(JSON.parse(JSON.stringify(good.target)), { gx: 3, gy: 15 }, '16×16 밖 좌표는 안쪽으로 당긴다');
  assert.equal(good.say, '집 짓자');

  const chatty = CITY.parseAiResponse('좋아! {"action":"steal","target":null,"say":"슬쩍"} 이렇게 할게');
  assert.equal(chatty.ok, true);
  assert.equal(chatty.action, 'steal');
  assert.equal(chatty.target, null);

  const weird = CITY.parseAiResponse('{"action":"fly_to_moon","target":{"gx":1,"gy":2},"say":""}');
  assert.equal(weird.ok, true);
  assert.equal(weird.action, 'wander', '허용되지 않은 행동은 배회로');

  assert.equal(CITY.parseAiResponse('그냥 잡담').ok, false);
  assert.equal(CITY.parseAiResponse('{broken json').ok, false);
  assert.equal(CITY.parseAiResponse(null).ok, false);
});

test('AI 프롬프트에 이름·직업·시간대·구역·날씨·이웃·소문이 들어간다', () => {
  const c = CITY.createCity({ seed: 21, clock: 18 * 60 + 20 });
  c.autoTime = false;
  CITY.setWeather(c, 'rain', CITY.makeRng(1));
  CITY.spreadRumor(c, c.citizens[0], c.citizens[1], CITY.makeRng(2));
  const p = CITY.buildAiPrompt(c.citizens[0], c);
  assert.ok(p.system.includes(c.citizens[0].name));
  assert.ok(p.system.includes('노을'));
  assert.ok(p.system.includes('16×16'));
  assert.ok(p.system.includes('JSON'));
  const state = JSON.parse(p.user);
  assert.equal(state.나.이름, c.citizens[0].name);
  assert.ok(state.나.직업);
  assert.equal(state.도시.날씨, '비');
  assert.equal(state.도시.시간대, '노을');
  assert.ok(state.이웃.length === c.citizens.length - 1);
  assert.ok(Array.isArray(state.소문));
});

/* ───────────── 10. 시뮬레이션 ───────────── */
test('하늘의 목소리는 모든 시민의 기억에 남고, 명령은 행동으로 이어진다', () => {
  const c = CITY.createCity({ seed: 22 });
  const r = CITY.applyRevelation(c, '다 같이 춤춰!', CITY.makeRng(5));
  assert.equal(r.ok, true);
  assert.equal(r.reactions.length, c.citizens.length);
  c.citizens.forEach((p) => {
    assert.ok(p.memory.some((m) => m.text.includes('창조주의 목소리')));
  });
  assert.ok(c.citizens.some((p) => p.pending && p.pending.action === 'dance'));
  assert.equal(CITY.applyRevelation(c, '   ', CITY.makeRng(1)).ok, false);
});

test('시뮬레이션 300턴: 시민이 도시를 벗어나지 않고 능력치가 정상 범위다', () => {
  const c = CITY.createCity({ seed: 23 });
  const rng = CITY.makeRng(21);
  for (let i = 0; i < 300; i++) {
    const evs = CITY.stepCity(c, rng);
    assert.ok(Array.isArray(evs));
  }
  assert.equal(c.tick, 300);
  c.citizens.forEach((p) => {
    assert.ok(CITY.inBounds(p.gx, p.gy), p.name + ' 위치 ' + p.gx + ',' + p.gy);
    assert.ok(p.energy >= 0 && p.energy <= 100, p.name + ' 에너지 ' + p.energy);
    assert.ok(p.credits >= 0);
    assert.ok(p.hunger >= 0 && p.hunger <= 100);
    assert.ok(p.memory.length <= 16);
  });
  assert.ok(c.log.length > 10);
});

test('하루를 돌리면 일·식사·수면·여가가 모두 일어난다', () => {
  const c = CITY.createCity({ seed: 24, clock: 7 * 60 });
  c.autoTime = true;
  const rng = CITY.makeRng(77);
  const icons = new Set();
  for (let i = 0; i < 220; i++) {
    CITY.stepCity(c, rng);
    c.log.forEach((l) => icons.add(l.icon));
  }
  for (const ic of ['💼', '🍔', '😴']) {
    assert.ok(icons.has(ic), ic + ' 사건이 하루 안에 일어난다');
  }
  assert.ok(c.citizens.some((p) => p.workDone > 0), '일한 기록');
});

/* ───────────── 11. 저장과 화면 ───────────── */
test('저장·불러오기가 시간·생활 상태까지 그대로 복원한다', () => {
  const c = CITY.createCity({ seed: 25, clock: 18 * 60 });
  CITY.setWeather(c, 'rainbow', CITY.makeRng(1));
  c.rules.mode = 'city';
  c.citizens[0].credits = 777;
  c.citizens[0].hunger = 44;
  CITY.dropItem(c, 'coin', 7, 9);
  const json = CITY.exportState(c);
  const back = CITY.importState(json);
  assert.ok(back);
  assert.equal(back.weather, 'rainbow');
  assert.equal(back.rules.mode, 'city');
  assert.equal(back.citizens.length, 8);
  assert.equal(back.citizens[0].credits, 777);
  assert.equal(Math.round(back.citizens[0].hunger), 44);
  assert.equal(Math.round(back.clock), 18 * 60);
  assert.ok(back.items.some((i) => i.kind === 'coin'));
  assert.equal(CITY.importState('{"version":1}'), null, 'v1 저장은 거부');
  assert.equal(CITY.importState('{"version":999}'), null);
  assert.equal(CITY.importState('not json'), null);
});

test('도시 엔진에는 DOM 의존이 없다 (node에서 그대로 실행)', () => {
  const core = extractCore(readCityHtml());
  assert.equal(/\bdocument\./.test(core), false);
  assert.equal(/\bwindow\./.test(core), false);
  assert.equal(/\bcanvas\b|getContext/.test(core), false);
});

test('배포 HTML: 16×16 캔버스·미니맵·5개 탭·시간 칩·인구 12명·5개 AI 제공사를 담는다', () => {
  const html = readCityHtml();
  assert.ok(html.length > 180000, '충분한 크기: ' + html.length);
  assert.ok(html.includes('<canvas id="cityCanvas">'));
  assert.ok(html.includes('<canvas id="miniCanvas"'), '미니맵 캔버스');
  assert.ok(html.includes('AI 창조주 도시'));
  assert.equal((html.match(/class="tab[^"]*" data-tab="/g) || []).length, 5, '탭 5개');
  for (const t of ['weather', 'item', 'build', 'rule', 'voice']) {
    assert.ok(html.includes('data-panel="' + t + '"'), t + ' 패널');
  }
  assert.ok(html.includes('id="timeChips"') && html.includes('data-phase="'), '시간대 선택');
  assert.ok(html.includes('id="autoTime"'), '자동 시간 순환');
  assert.ok(html.includes('max="12"'), '시민 최대 12명');
  assert.ok(!/webgl/i.test(html), 'WebGL을 쓰지 않는다');
  for (const p of ['gemini', 'chatgpt', 'claude', 'groq', 'openrouter']) {
    assert.ok(html.includes('data-provider="' + p + '"') || html.includes(p + ': { id:'), p + ' 제공사');
  }
  assert.ok(html.includes('id="sheetCitizen"'), '시민 카드');
  assert.ok(html.includes('id="sheetSettings"'), '설정');
  assert.ok(html.includes('id="sheetCustom"'), '물건 직접 만들기');
  assert.ok(html.includes('drawCitizen') && html.includes('drawMinimap'), '미니어처 시민·미니맵 렌더러');
  assert.ok(html.includes('컬링'), '뷰포트 타일 컬링');
  assert.ok(html.includes('자동 화질'), '프레임 보호 화질 조절');
});

test('단일 실행 파일 downloads/ai-city.html 이 배포본과 동일하다', () => {
  const a = readCityHtml();
  const b = fs.readFileSync(CITY_SINGLE, 'utf8');
  assert.equal(b, a);
});
