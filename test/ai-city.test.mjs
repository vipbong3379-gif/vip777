// test/ai-city.test.mjs
// 🏙️ AI 창조주 도시 — 핵심 엔진(날씨·물건·지형·규칙·AI 판단)을 실제 파일에서 떼어 실행해 검증한다.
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
    GRID, TILE_W, TILE_H, WEATHERS, WEATHER_ORDER, ITEM_KINDS, ITEM_ORDER,
    STRUCTURE_KINDS, STRUCTURE_ORDER, ACTIONS, DEFAULT_CITIZENS, LINES,
    createCity, makeRng, pick, clamp, worldOf, projectWorld, projectTile, tileFromScreen,
    addLog, dropItem, placeStructure, removeAt, structureAt, itemAt, tileFree,
    energyDrainPerTick, applyItemEffect, setWeather, applyRevelation,
    decideDemoAction, queueAction, resolveAction, stepCitizen, stepCity,
    buildAiPrompt, parseAiResponse, setCitizenCount, exportState, importState,
    findStructure, nearestItem, nearestCitizen, inBounds, dist
  })`, ctx);
  return api;
}

const CITY = loadCity();

/* ───────────── 1. 도시 기본 상태 ───────────── */
test('도시는 8×8 격자에 시민 5명·건물·물건을 갖고 시작한다', () => {
  const c = CITY.createCity({ seed: 1 });
  assert.equal(CITY.GRID, 8);
  assert.equal(c.citizens.length, 5);
  assert.equal(c.weather, 'clear');
  assert.equal(c.rules.mode, 'island');
  assert.ok(c.structures.length >= 10, '기본 건물이 있어야 한다');
  assert.ok(c.items.length >= 3, '기본 물건이 있어야 한다');
  assert.ok(c.log.length >= 1, '개국 로그가 있어야 한다');
  c.citizens.forEach((p) => {
    assert.ok(CITY.inBounds(p.gx, p.gy), p.name + ' 위치가 도시 안');
    assert.equal(p.energy, 80);
    assert.equal(p.credits, 120);
    assert.ok(p.memory.length >= 1);
  });
  c.structures.forEach((s) => assert.ok(CITY.inBounds(s.gx, s.gy), s.id + ' 위치'));
});

test('아이소메트릭 좌표 변환이 왕복 일치한다', () => {
  const cam = { zoom: 0.9, panX: -12, panY: -160, viewW: 390, viewH: 560 };
  for (const [gx, gy] of [[0, 0], [3, 2], [7, 7], [0, 7], [7, 0]]) {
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

/* ───────────── 2. 창조주: 날씨 ───────────── */
test('날씨 5종이 모두 있고, 바꾸면 모든 시민이 반응한다', () => {
  assert.deepEqual([...CITY.WEATHER_ORDER].sort(), ['clear', 'night', 'rain', 'rainbow', 'snow'].sort());
  const c = CITY.createCity({ seed: 3 });
  const rng = CITY.makeRng(9);
  const r = CITY.setWeather(c, 'rain', rng);
  assert.equal(r.ok, true);
  assert.equal(c.weather, 'rain');
  assert.equal(r.reactions.length, 5);
  assert.ok(r.tip.includes('비'));
  assert.equal(c.log[c.log.length - 1].icon, '🌧️');
  assert.equal(CITY.setWeather(c, 'lava', rng).ok, false);
});

test('생존 경쟁 도시에서만 에너지가 줄고, 나쁜 날씨일수록 더 준다', () => {
  const island = { mode: 'island' };
  const city = { mode: 'city' };
  assert.equal(CITY.energyDrainPerTick(island, 'rain', {}), 0);
  assert.ok(CITY.energyDrainPerTick(city, 'clear', {}) > 0);
  assert.ok(CITY.energyDrainPerTick(city, 'rain', {}) > CITY.energyDrainPerTick(city, 'clear', {}));
  assert.ok(CITY.energyDrainPerTick(city, 'snow', {}) > CITY.energyDrainPerTick(city, 'rain', {}));
  const sheltered = CITY.energyDrainPerTick(city, 'snow', { shelter: 2 });
  assert.ok(sheltered < CITY.energyDrainPerTick(city, 'snow', {}));
});

/* ───────────── 3. 창조주: 물건 ───────────── */
test('물건 효과: 사과 +30 에너지, 코인 +50 크레딧, 농구공 +기분', () => {
  const c = { energy: 50, credits: 10, joy: 20, inventory: [] };
  const apple = CITY.applyItemEffect(c, { kind: 'apple' }, CITY.makeRng(1));
  assert.equal(apple.energy, 30);
  assert.equal(c.energy, 80);
  CITY.applyItemEffect(c, { kind: 'coin' }, CITY.makeRng(1));
  assert.equal(c.credits, 60);
  const ball = CITY.applyItemEffect(c, { kind: 'ball' }, CITY.makeRng(1));
  assert.equal(ball.joy, 25);
  assert.equal(c.joy, 45);
  const full = { energy: 95, credits: 0, joy: 0, inventory: [] };
  CITY.applyItemEffect(full, { kind: 'apple' }, CITY.makeRng(1));
  assert.equal(full.energy, 100, '에너지는 100을 넘지 않는다');
});

test('직접 만든 물건은 적은 효과 설명을 읽어 다르게 적용된다', () => {
  const mk = () => ({ energy: 40, credits: 0, joy: 0, inventory: [] });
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
    const c = { energy: 10, credits: 0, joy: 0, inventory: [] };
    const r = CITY.applyItemEffect(c, { kind: 'box' }, CITY.makeRng(s));
    outcomes.add(r.text.slice(0, 12));
    assert.equal(typeof r.text, 'string');
    assert.ok(r.text.length > 0);
  }
  assert.ok(outcomes.size >= 3, '박스는 여러 결과를 낸다');
});

/* ───────────── 4. 창조주: 지형·규칙 ───────────── */
test('빈 칸에만 물건을 떨어뜨릴 수 있고, 불씨는 불을 만든다', () => {
  const c = CITY.createCity({ seed: 5 });
  assert.equal(CITY.dropItem(c, 'apple', 5, 5).ok, true);
  assert.equal(CITY.dropItem(c, 'apple', 1, 1).ok, false, '건물 위에는 못 놓는다');
  assert.equal(CITY.dropItem(c, 'apple', 99, 0).ok, false);
  const before = c.structures.length;
  const ember = CITY.dropItem(c, 'ember', 5, 4);
  assert.equal(ember.ok, true);
  assert.ok(c.structures.length > before, '불씨가 모닥불을 만든다');
  assert.ok(CITY.structureAt(c, 5, 4).fireTicks > 0);
});

test('건물 설치·철거·지우개가 격자에 정확히 반영된다', () => {
  const c = CITY.createCity({ seed: 6 });
  const r = CITY.placeStructure(c, 'library', 4, 1);
  assert.equal(r.ok, true);
  assert.equal(CITY.structureAt(c, 4, 1).kind, 'library');
  assert.equal(CITY.placeStructure(c, 'house', 4, 1).ok, false, '같은 칸에 두 번 못 지음');
  assert.equal(CITY.placeStructure(c, 'spaceship', 4, 2).ok, false, '없는 건물');
  const rm = CITY.removeAt(c, 4, 1);
  assert.equal(rm.ok, true);
  assert.equal(CITY.structureAt(c, 4, 1), null);
  assert.equal(CITY.removeAt(c, 4, 1).ok, false, '빈 칸은 지울 것이 없음');
});

test('도시 규칙 스위치(생존·도둑질·제작)가 AI 판단을 바꾼다', () => {
  const c = CITY.createCity({ seed: 7 });
  const thief = c.citizens[0];
  thief.credits = 10;
  /* 자유 놀이 섬에서는 훔치지 않는다 */
  let steals = 0;
  for (let s = 0; s < 60; s++) {
    const a = CITY.decideDemoAction(thief, c, CITY.makeRng(s));
    if (a.action === 'steal') steals++;
  }
  assert.equal(steals, 0);
  /* 생존 경쟁 + 도둑질 허용이면 훔칠 수 있다 */
  c.rules.mode = 'city';
  c.rules.theft = true;
  for (let s = 0; s < 60; s++) {
    const a = CITY.decideDemoAction(thief, c, CITY.makeRng(s));
    if (a.action === 'steal') steals++;
  }
  assert.ok(steals > 0, '도둑질 허용 시 훔치는 판단이 나온다');

  /* 제작·거래를 끄면 build/trade가 사라진다 */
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

/* ───────────── 5. AI 두뇌 ───────────── */
test('배고픈 AI는 가까운 사과를 찾아간다', () => {
  const c = CITY.createCity({ seed: 8 });
  const c1 = c.citizens[2];
  c1.energy = 12;
  const a = CITY.decideDemoAction(c1, c, CITY.makeRng(3));
  assert.equal(a.action, 'pickup');
  assert.deepEqual(JSON.parse(JSON.stringify(a.target)), { gx: 2, gy: 5 });
});

test('비·눈·밤에는 AI가 건물로 피하거나 하늘을 반응한다', () => {
  const c = CITY.createCity({ seed: 9 });
  CITY.setWeather(c, 'snow', CITY.makeRng(2));
  const a = c.citizens[0];
  a.energy = 90;
  let shelters = 0;
  for (let s = 0; s < 100; s++) {
    const act = CITY.decideDemoAction(a, c, CITY.makeRng(s));
    if (act.action === 'enter' || act.action === 'rest') shelters++;
  }
  assert.ok(shelters > 30, '눈 오는 날에는 피하는 판단이 많다');
});

test('LLM 응답 파서: 코드블록 JSON·설명 섞임·잘못된 값도 안전하게 처리', () => {
  const good = CITY.parseAiResponse('```json\n{"action":"build","target":{"gx":3,"gy":9},"say":"집 짓자","memo":"벽돌"}\n```');
  assert.equal(good.ok, true);
  assert.equal(good.action, 'build');
  assert.deepEqual(JSON.parse(JSON.stringify(good.target)), { gx: 3, gy: 7 }, '8×8 밖 좌표는 안쪽으로 당긴다');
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

test('AI 프롬프트에 이름·성격·날씨·좌표·주변·기억이 들어간다', () => {
  const c = CITY.createCity({ seed: 11 });
  CITY.setWeather(c, 'night', CITY.makeRng(1));
  const p = CITY.buildAiPrompt(c.citizens[0], c);
  assert.ok(p.system.includes(c.citizens[0].name));
  assert.ok(p.system.includes('밤'));
  assert.ok(p.system.includes('JSON'));
  const state = JSON.parse(p.user);
  assert.equal(state.나.이름, c.citizens[0].name);
  assert.equal(state.도시.날씨, '밤');
  assert.ok(Array.isArray(state.이웃) && state.이웃.length === 4);
  assert.ok(state.주변 !== undefined);
});

/* ───────────── 6. 계시와 시뮬레이션 ───────────── */
test('하늘의 목소리는 모든 시민의 기억에 남고, 명령은 행동으로 이어진다', () => {
  const c = CITY.createCity({ seed: 12 });
  const r = CITY.applyRevelation(c, '다 같이 춤춰!', CITY.makeRng(5));
  assert.equal(r.ok, true);
  assert.equal(r.reactions.length, 5);
  c.citizens.forEach((p) => {
    assert.ok(p.memory.some((m) => m.text.includes('창조주의 목소리')));
    assert.ok(p.say.includes('춤') || p.say.length > 0);
  });
  assert.ok(c.citizens.some((p) => p.pending && p.pending.action === 'dance'));
  assert.equal(CITY.applyRevelation(c, '   ', CITY.makeRng(1)).ok, false);
});

test('시뮬레이션 200턴: 시민이 도시를 벗어나거나 에너지가 음수가 되지 않는다', () => {
  const c = CITY.createCity({ seed: 13 });
  const rng = CITY.makeRng(21);
  for (let i = 0; i < 200; i++) {
    const evs = CITY.stepCity(c, rng);
    assert.ok(Array.isArray(evs));
  }
  assert.equal(c.tick, 200);
  c.citizens.forEach((p) => {
    assert.ok(CITY.inBounds(p.gx, p.gy), p.name + ' 위치');
    assert.ok(p.energy >= 0 && p.energy <= 100, p.name + ' 에너지 ' + p.energy);
    assert.ok(p.credits >= 0);
    assert.ok(p.memory.length <= 14);
  });
  assert.ok(c.log.length > 5);
});

test('생존 경쟁 도시에서 크레딧이 실제로 오간다', () => {
  const c = CITY.createCity({ seed: 14 });
  c.rules.mode = 'city';
  c.rules.theft = true;
  c.citizens.forEach((p) => { p.credits = 30; p.energy = 60; });
  const rng = CITY.makeRng(33);
  for (let i = 0; i < 120; i++) CITY.stepCity(c, rng);
  const stolen = c.log.filter((l) => l.icon === '😈' || l.icon === '🚔').length;
  assert.ok(stolen > 0, '도둑질 사건이 일어난다');
});

test('방화 허용 시 불씨가 옆 건물로 번진다', () => {
  const c = CITY.createCity({ seed: 15 });
  c.rules.crafting = false;
  c.rules.arson = true;
  c.structures = c.structures.filter((s) => !(s.gx === 2 && s.gy === 1));
  const before = c.structures.length;
  CITY.placeStructure(c, 'house', 2, 1);
  CITY.dropItem(c, 'ember', 2, 2);
  const rng = CITY.makeRng(2);
  for (let i = 0; i < 6; i++) CITY.stepCity(c, rng);
  assert.ok(c.structures.length < before + 1, '불에 타서 건물이 줄어든다');
});

test('불씨는 방화 금지 도시에서는 따뜻한 모닥불로 남는다', () => {
  const c = CITY.createCity({ seed: 16 });
  c.rules.crafting = false;
  c.rules.arson = false;
  CITY.dropItem(c, 'ember', 2, 2);
  const rng = CITY.makeRng(2);
  for (let i = 0; i < 6; i++) CITY.stepCity(c, rng);
  const fire = c.structures.find((s) => s.gx === 2 && s.gy === 2 && s.kind === 'fire');
  assert.ok(fire, '모닥불이 남아 있다');
  assert.equal(fire.fireTicks, 0);
});

test('시민 수를 3~8명 사이로 조절할 수 있다', () => {
  const c = CITY.createCity({ seed: 17 });
  assert.equal(CITY.setCitizenCount(c, 8, CITY.makeRng(1)), 8);
  assert.equal(c.citizens.length, 8);
  assert.equal(CITY.setCitizenCount(c, 2, CITY.makeRng(1)), 3, '최소 3명');
  assert.equal(CITY.setCitizenCount(c, 99, CITY.makeRng(1)), 8, '최대 8명');
});

/* ───────────── 7. 저장과 UI ───────────── */
test('저장·불러오기가 도시 상태를 그대로 복원한다', () => {
  const c = CITY.createCity({ seed: 18 });
  CITY.setWeather(c, 'rainbow', CITY.makeRng(1));
  c.rules.mode = 'city';
  c.citizens[0].credits = 777;
  CITY.dropItem(c, 'coin', 5, 5);
  const json = CITY.exportState(c);
  const back = CITY.importState(json);
  assert.ok(back);
  assert.equal(back.weather, 'rainbow');
  assert.equal(back.rules.mode, 'city');
  assert.equal(back.citizens.length, 5);
  assert.equal(back.citizens[0].credits, 777);
  assert.ok(back.items.some((i) => i.kind === 'coin'));
  assert.equal(CITY.importState('{"version":999}'), null);
  assert.equal(CITY.importState('not json'), null);
});

test('도시 엔진에는 DOM 의존이 없다 (node에서 그대로 실행)', () => {
  const core = extractCore(readCityHtml());
  assert.equal(/\bdocument\./.test(core), false);
  assert.equal(/\bwindow\./.test(core), false);
  assert.equal(/\bcanvas\b|getContext/.test(core), false);
});

test('배포 HTML: WebGL 없이 5개 탭·캔버스·창조주 패널·5개 AI 제공사를 담는다', () => {
  const html = readCityHtml();
  assert.ok(html.length > 120000, '충분한 크기');
  assert.ok(html.includes('<canvas id="cityCanvas">'));
  assert.ok(html.includes('AI 창조주 도시'));
  assert.equal((html.match(/class="tab[^"]*" data-tab="/g) || []).length, 5, '탭 5개');
  for (const t of ['weather', 'item', 'build', 'rule', 'voice']) {
    assert.ok(html.includes('data-panel="' + t + '"'), t + ' 패널');
  }
  assert.ok(!/webgl/i.test(html), 'WebGL을 쓰지 않는다');
  for (const p of ['gemini', 'chatgpt', 'claude', 'groq', 'openrouter']) {
    assert.ok(html.includes('data-provider="' + p + '"') || html.includes(p + ': { id:'), p + ' 제공사');
  }
  assert.ok(html.includes('id="sheetCitizen"'), '시민 카드');
  assert.ok(html.includes('id="sheetSettings"'), '설정');
  assert.ok(html.includes('id="sheetCustom"'), '물건 직접 만들기');
});

test('단일 실행 파일 downloads/ai-city.html 이 배포본과 동일하다', () => {
  const a = readCityHtml();
  const b = fs.readFileSync(CITY_SINGLE, 'utf8');
  assert.equal(b, a);
});
