/* ══════════════════════════════════════════════════════════════
   AI 창조주 도시 · 핵심 엔진 (DOM 없음 — node 테스트에서 그대로 실행)
   창조주가 날씨·물건·지형·규칙을 바꾸면 AI 시민들이 스스로 반응한다.
   ══════════════════════════════════════════════════════════════ */
/* @@CITY_CORE_START@@ */

var GRID = 8;
var TILE_W = 52;
var TILE_H = 40;
var STATE_VERSION = 1;
var CITY_NAME = "루멘 시티";
var MAX_LOG = 160;

/* ── 날씨·시간 ───────────────────────────────────────────── */
var WEATHERS = {
  clear:   { id: "clear",   label: "맑음",   icon: "☀️", energy: 0.6, shelter: 0.05, social: 1.00,
             tip: "햇살이 좋아 AI들이 바깥에서 신나게 놀아요." },
  rain:    { id: "rain",    label: "비",     icon: "🌧️", energy: 1.3, shelter: 0.74, social: 0.60,
             tip: "비가 와서 AI들이 집으로 숨고 에너지가 빨리 줄어요." },
  snow:    { id: "snow",    label: "눈",     icon: "❄️", energy: 1.7, shelter: 0.68, social: 0.50,
             tip: "추워서 모닥불을 찾고 에너지 소모가 커져요." },
  night:   { id: "night",   label: "밤",     icon: "🌙", energy: 1.1, shelter: 0.62, social: 0.40,
             tip: "밤에는 별을 보고 슬슬 잠자리에 들어요." },
  rainbow: { id: "rainbow", label: "무지개", icon: "🌈", energy: 0.4, shelter: 0.02, social: 1.50,
             tip: "행운의 무지개! AI들이 신나서 춤을 춰요." }
};
var WEATHER_ORDER = ["clear", "rain", "snow", "night", "rainbow"];

/* ── 떨어뜨릴 수 있는 물건 ───────────────────────────────── */
var ITEM_KINDS = {
  apple:  { id: "apple",  name: "황금 사과",   emoji: "🍎", desc: "에너지 +30" },
  coin:   { id: "coin",   name: "코인 주머니", emoji: "💰", desc: "크레딧 +50" },
  ball:   { id: "ball",   name: "농구공",      emoji: "🏀", desc: "기분 +25 · 놀이" },
  ember:  { id: "ember",  name: "불씨",        emoji: "🔥", desc: "따뜻함 · 방화 위험" },
  box:    { id: "box",    name: "미스터리 박스", emoji: "🎁", desc: "랜덤 효과" },
  custom: { id: "custom", name: "직접 만든 물건", emoji: "✏️", desc: "내가 정한 효과" }
};
var ITEM_ORDER = ["apple", "coin", "ball", "ember", "box", "custom"];

/* ── 지형지물 ────────────────────────────────────────────── */
var STRUCTURE_KINDS = {
  house:   { id: "house",   name: "집",          emoji: "🏠", h: 32, buildCost: 60 },
  shop:    { id: "shop",    name: "상점",        emoji: "🏪", h: 44, buildCost: 80 },
  library: { id: "library", name: "도서관",      emoji: "📚", h: 58, buildCost: 100 },
  tree:    { id: "tree",    name: "나무",        emoji: "🌳", h: 46, buildCost: 10 },
  lake:    { id: "lake",    name: "호수",        emoji: "🌊", h: 0,  buildCost: 0 },
  fire:    { id: "fire",    name: "모닥불",      emoji: "🔥", h: 12, buildCost: 15 },
  jail:    { id: "jail",    name: "울타리 감옥", emoji: "⛓️", h: 26, buildCost: 0 }
};
var STRUCTURE_ORDER = ["house", "shop", "library", "tree", "lake", "fire", "jail"];

/* ── AI가 고를 수 있는 행동 ──────────────────────────────── */
var ACTIONS = ["wander", "pickup", "play", "build", "trade", "talk", "steal",
               "ally", "threaten", "rescue", "rest", "enter", "complain",
               "praise", "dance", "guard"];

/* ── 기본 시민 ───────────────────────────────────────────── */
var DEFAULT_CITIZENS = [
  { name: "에코",   emoji: "🦊", color: "#ff9f43", persona: "호기심 많은 탐험가",
    goal: "도시의 모든 신기한 물건을 모아 기록하기" },
  { name: "플로라", emoji: "🌸", color: "#ff6fa5", persona: "다정한 정원사",
    goal: "나무와 꽃으로 도시를 초록빛으로 덮기" },
  { name: "케이드", emoji: "🏀", color: "#4fc3f7", persona: "놀이를 사랑하는 에너자이저",
    goal: "광장에서 농구 100점 넣기" },
  { name: "루나",   emoji: "🌙", color: "#b39ddb", persona: "낭만적인 밤하늘 관찰자",
    goal: "무지개와 별을 전부 보기" },
  { name: "스파크", emoji: "⚡", color: "#ffd54f", persona: "경쟁심 강한 사업가",
    goal: "크레딧 500개 모으기" }
];
var EXTRA_CITIZENS = [
  { name: "모모",   emoji: "🐼", color: "#7fd1ae", persona: "느긋한 낚시꾼",
    goal: "호수에서 제일 큰 물고기를 잡기" },
  { name: "타이거", emoji: "🐯", color: "#ff8a65", persona: "용감한 경비대장",
    goal: "도시의 질서를 끝까지 지키기" },
  { name: "코코",   emoji: "🐨", color: "#9fa8da", persona: "잠꾸러기 발명가",
    goal: "세상을 놀라게 할 발명품 만들기" }
];

/* ── 대사 ────────────────────────────────────────────────── */
var LINES = {
  clear:   ["오늘 날씨 최고야 ☀️", "산책하기 딱 좋네", "햇살이 따뜻해~", "광장에서 놀자!"],
  rain:    ["비다! 머리 젖기 전에 들어가자 ☔", "빗소리 들으며 집에 있고 싶어", "발이 다 젖었어… 🌧️", "비 덕분에 도시가 촉촉하네"],
  snow:    ["눈이다!! ❄️", "너무 추워… 모닥불 어디 있어?", "눈사람 만들면 안 되나?", "발이 얼었어 🥶"],
  night:   ["별이 정말 많다 ✨", "슬슬 잘 시간인가 봐 😴", "달빛이 좋은 밤이야 🌙", "밤엔 조용해서 좋아"],
  rainbow: ["무지개다!! 🌈", "소원 빌어야지 ✨", "오늘은 좋은 일이 생길 것 같아"],
  pickup:  ["{item} 발견!", "이거 내 거야 😆", "이런 게 있었네? {item}"],
  build:   ["여기에 {name}을(를) 지어볼까 🏗️", "벽돌 하나, 또 하나…", "새 건물 완성! 🎉"],
  trade:   ["{other}야, 이거랑 바꿀래?", "거래 성사! 🤝", "좋아, 그렇게 하자"],
  talk:    ["{other}, 오늘 뭐 하고 있었어?", "날씨 좋다, 그치?", "같이 어디 갈래?"],
  steal:   ["살짝… 가져갈게 😈", "아무도 안 봤지?", "크레딧이 부족해… 미안"],
  ally:    ["{other}, 우리 손잡자! 🤝", "너랑은 잘 맞을 것 같아"],
  threaten:["내 영역에서 나가!", "건드리면 가만 안 둬 😠"],
  rescue:  ["내가 도와줄게!", "이거 먹고 힘내 🍎"],
  rest:    ["잠깐 쉬자… 😮‍💨", "배고파… 사과 없나", "여기 앉아서 숨 좀 돌리자"],
  jailed:  ["여기서 나가야겠어…", "반성 중입니다… 😔"],
  dance:   ["이 기분! 춤춰야겠어 💃", "무지개 아래에서 한 바퀴! 🕺"],
  praise:  ["창조주가 우리를 보고 있어 ✨", "하늘에서 누가 보는 것 같아…"]
};
var REVELATION_REPLIES = [
  "창조주의 목소리다! \"{msg}\" …알겠어!",
  "하늘이 말했어: {msg}",
  "\"{msg}\"라니… 해볼게!",
  "창조주님, 듣고 있어요 ✨"
];

/* ══════════════════ 작은 도우미 ══════════════════ */
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

/* 받침에 따라 조사를 고른다: josa("사과", "을", "를") → "를" */
function josa(word, withBatchim, withoutBatchim) {
  var str = String(word == null ? "" : word).trim();
  if (!str) return withBatchim;
  var code = str.charCodeAt(str.length - 1);
  if (code < 0xAC00 || code > 0xD7A3) return withBatchim;
  return (code - 0xAC00) % 28 !== 0 ? withBatchim : withoutBatchim;
}

function makeRng(seed) {
  var a = (seed >>> 0) || 0x9e3779b9;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function pick(rng, list) {
  if (!list || !list.length) return "";
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}
function randInt(rng, n) { return Math.min(n - 1, Math.floor(rng() * n)); }

function inBounds(gx, gy) { return gx >= 0 && gy >= 0 && gx < GRID && gy < GRID; }
function tileKey(gx, gy) { return gx + "," + gy; }
function sameTile(a, b) { return !!a && !!b && a.gx === b.gx && a.gy === b.gy; }
function dist(a, b) { return Math.abs(a.gx - b.gx) + Math.abs(a.gy - b.gy); }

function worldOf(gx, gy) { return { x: (gx - gy) * (TILE_W / 2), y: (gx + gy) * (TILE_H / 2) }; }

/* screen = 뷰포트 중앙 + (world + pan) × zoom */
function projectWorld(wx, wy, cam) {
  return { x: cam.viewW / 2 + (wx + cam.panX) * cam.zoom,
           y: cam.viewH / 2 + (wy + cam.panY) * cam.zoom };
}
function projectTile(gx, gy, cam) {
  var w = worldOf(gx, gy);
  return projectWorld(w.x, w.y, cam);
}
function tileFromScreen(sx, sy, cam) {
  var wx = (sx - cam.viewW / 2) / cam.zoom - cam.panX;
  var wy = (sy - cam.viewH / 2) / cam.zoom - cam.panY;
  var gx = Math.round(wx / TILE_W + wy / TILE_H);
  var gy = Math.round(wy / TILE_H - wx / TILE_W);
  return { gx: gx || 0, gy: gy || 0 };
}

/* ══════════════════ 도시 만들기 ══════════════════ */
function defaultStructures() {
  return [
    { id: "s1",  kind: "house",   gx: 1, gy: 1 },
    { id: "s2",  kind: "house",   gx: 2, gy: 1 },
    { id: "s3",  kind: "house",   gx: 1, gy: 2 },
    { id: "s4",  kind: "shop",    gx: 6, gy: 1 },
    { id: "s5",  kind: "library", gx: 1, gy: 6 },
    { id: "s6",  kind: "tree",    gx: 0, gy: 3 },
    { id: "s7",  kind: "tree",    gx: 7, gy: 3 },
    { id: "s8",  kind: "tree",    gx: 5, gy: 7 },
    { id: "s9",  kind: "tree",    gx: 7, gy: 0 },
    { id: "s10", kind: "tree",    gx: 2, gy: 7 },
    { id: "s11", kind: "lake",    gx: 6, gy: 6 },
    { id: "s12", kind: "lake",    gx: 7, gy: 6 },
    { id: "s13", kind: "lake",    gx: 6, gy: 7 },
    { id: "s14", kind: "lake",    gx: 7, gy: 7 },
    { id: "s15", kind: "fire",    gx: 4, gy: 4 },
    { id: "s16", kind: "jail",    gx: 7, gy: 1 }
  ];
}
function defaultItems() {
  return [
    { id: "i1", kind: "apple", gx: 2, gy: 5 },
    { id: "i2", kind: "ball",  gx: 5, gy: 2 },
    { id: "i3", kind: "coin",  gx: 3, gy: 6 }
  ];
}
function startTiles() {
  return [{ gx: 3, gy: 2 }, { gx: 5, gy: 4 }, { gx: 2, gy: 3 }, { gx: 3, gy: 5 },
          { gx: 4, gy: 2 }, { gx: 5, gy: 5 }, { gx: 4, gy: 6 }, { gx: 2, gy: 6 }];
}

function createCity(opts) {
  opts = opts || {};
  var rng = makeRng(opts.seed || 20261206);
  var city = {
    version: STATE_VERSION,
    name: CITY_NAME,
    weather: WEATHERS[opts.weather] ? opts.weather : "clear",
    rules: { mode: "island", theft: false, arson: false, crafting: true },
    tick: 0,
    structures: defaultStructures(),
    items: defaultItems(),
    citizens: [],
    log: [],
    nextId: 1
  };
  city.structures.forEach(function (s) { s.h = STRUCTURE_KINDS[s.kind].h; });
  city.items.forEach(function (it) {
    var def = ITEM_KINDS[it.kind];
    it.name = it.name || def.name;
    it.emoji = it.emoji || def.emoji;
    it.effectText = it.effectText || def.desc;
  });
  var n = clamp(opts.citizens || 5, 3, 8);
  for (var i = 0; i < n; i++) city.citizens.push(makeCitizen(i, city, rng));
  addLog(city, "🏙️ " + CITY_NAME + "에 창조주가 강림했다. 도시가 살아 움직이기 시작한다.", "✨");
  return city;
}

function makeCitizen(index, city, rng) {
  var tpl = DEFAULT_CITIZENS[index] || EXTRA_CITIZENS[index - DEFAULT_CITIZENS.length] ||
            { name: "시민" + (index + 1), emoji: "🙂", color: "#90caf9", persona: "평범한 시민", goal: "행복하게 살기" };
  var start = startTiles()[index % startTiles().length];
  return {
    id: "c" + (index + 1),
    name: tpl.name,
    emoji: tpl.emoji,
    color: tpl.color,
    persona: tpl.persona,
    goal: tpl.goal,
    gx: start.gx, gy: start.gy,
    homeGx: start.gx, homeGy: start.gy,
    energy: 80, credits: 120, joy: 60,
    inventory: [], memory: [{ tick: 0, text: "도시에 첫 발을 디뎠다" }],
    relations: {},
    action: "idle", say: "", sayAt: -99, mood: "🙂",
    target: null, pending: null, shelter: 0, jailTicks: 0, thinking: false
  };
}

function setCitizenCount(city, n, rng) {
  n = clamp(Math.round(n), 3, 8);
  rng = rng || makeRng(1234);
  while (city.citizens.length > n) city.citizens.pop();
  while (city.citizens.length < n) {
    var c = makeCitizen(city.citizens.length, city, rng);
    var spot = freeTileNear(city, c, rng) || { gx: 4, gy: 4 };
    c.gx = c.homeGx = spot.gx; c.gy = c.homeGy = spot.gy;
    city.citizens.push(c);
    addLog(city, "✨ 새 시민 " + c.emoji + " " + c.name + josa(c.name, "이", "가") + " 도시에 도착했다.", "✨");
  }
  return city.citizens.length;
}

/* ══════════════════ 그리드 조회 ══════════════════ */
function structureAt(city, gx, gy) {
  for (var i = 0; i < city.structures.length; i++) {
    if (city.structures[i].gx === gx && city.structures[i].gy === gy) return city.structures[i];
  }
  return null;
}
function itemAt(city, gx, gy) {
  for (var i = 0; i < city.items.length; i++) {
    if (city.items[i].gx === gx && city.items[i].gy === gy) return city.items[i];
  }
  return null;
}
function citizenAt(city, gx, gy, exceptId) {
  for (var i = 0; i < city.citizens.length; i++) {
    var c = city.citizens[i];
    if (c.id !== exceptId && c.gx === gx && c.gy === gy) return c;
  }
  return null;
}
function findStructure(city, kind) {
  for (var i = 0; i < city.structures.length; i++) if (city.structures[i].kind === kind) return city.structures[i];
  return null;
}
function countStructures(city, kind) {
  var n = 0;
  for (var i = 0; i < city.structures.length; i++) if (!kind || city.structures[i].kind === kind) n++;
  return n;
}
function tileFree(city, gx, gy) { return inBounds(gx, gy) && !structureAt(city, gx, gy); }

function itemClaimed(city, item, self) {
  for (var i = 0; i < city.citizens.length; i++) {
    var o = city.citizens[i];
    if (o.id === self.id) continue;
    if (o.pending && o.pending.itemId === item.id) return true;
  }
  return false;
}
function nearestItem(city, c, kinds) {
  var best = null, bestD = 999;
  for (var i = 0; i < city.items.length; i++) {
    var it = city.items[i];
    if (kinds) {
      var list = Array.isArray(kinds) ? kinds : [kinds];
      if (list.indexOf(it.kind) < 0) continue;
    }
    if (itemClaimed(city, it, c)) continue;
    var d = dist(c, it);
    if (d < bestD) { bestD = d; best = it; }
  }
  return best;
}
function nearestCitizen(city, c) {
  var best = null, bestD = 999;
  for (var i = 0; i < city.citizens.length; i++) {
    var o = city.citizens[i];
    if (o.id === c.id || o.jailTicks > 0) continue;
    var d = dist(c, o);
    if (d < bestD) { bestD = d; best = o; }
  }
  return best;
}
function pickVictim(city, c) {
  var best = null;
  for (var i = 0; i < city.citizens.length; i++) {
    var o = city.citizens[i];
    if (o.id === c.id || o.jailTicks > 0) continue;
    if (o.credits >= 40 && (!best || o.credits > best.credits)) best = o;
  }
  return best;
}
function freeTileNear(city, c, rng) {
  rng = rng || makeRng(99);
  var options = [];
  for (var r = 1; r <= 3; r++) {
    for (var dx = -r; dx <= r; dx++) {
      for (var dy = -r; dy <= r; dy++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        var gx = c.gx + dx, gy = c.gy + dy;
        if (tileFree(city, gx, gy) && !citizenAt(city, gx, gy)) options.push({ gx: gx, gy: gy });
      }
    }
    if (options.length) break;
  }
  if (!options.length) return null;
  return pick(rng, options);
}
function randomTile(city, rng) {
  for (var i = 0; i < 30; i++) {
    var gx = randInt(rng, GRID), gy = randInt(rng, GRID);
    if (tileFree(city, gx, gy)) return { gx: gx, gy: gy };
  }
  return { gx: randInt(rng, GRID), gy: randInt(rng, GRID) };
}

/* ══════════════════ 창조주의 손 ══════════════════ */
function addLog(city, text, icon) {
  city.log.push({ t: Date.now(), tick: city.tick, icon: icon || "•", text: text });
  if (city.log.length > MAX_LOG) city.log.splice(0, city.log.length - MAX_LOG);
  return city.log[city.log.length - 1];
}
function ev(icon, text) { return { icon: icon, text: text, t: Date.now() }; }

function dropItem(city, kind, gx, gy, extra) {
  extra = extra || {};
  if (!inBounds(gx, gy)) return { ok: false, reason: "도시 밖에는 떨어뜨릴 수 없어요" };
  if (structureAt(city, gx, gy)) return { ok: false, reason: "그 칸에는 이미 건물이 있어요" };
  var def = ITEM_KINDS[kind] || ITEM_KINDS.custom;
  var item = {
    id: "i" + (city.nextId++),
    kind: kind,
    gx: gx, gy: gy,
    name: extra.name || def.name,
    emoji: extra.emoji || def.emoji,
    effectText: extra.effectText || def.desc,
    born: city.tick
  };
  city.items.push(item);
  addLog(city, "🎁 창조주가 " + item.emoji + " " + item.name + josa(item.name, "을", "를") + " 내려놓았다.", "🎁");
  if (kind === "ember") dropFire(city, gx, gy);
  return { ok: true, item: item };
}

function dropFire(city, gx, gy) {
  var s = placeStructure(city, "fire", gx, gy);
  if (s.ok) { s.structure.fireTicks = 3; s.structure.ember = true; }
  return s;
}

function placeStructure(city, kind, gx, gy, by) {
  if (!STRUCTURE_KINDS[kind]) return { ok: false, reason: "그런 건물은 없어요" };
  if (!inBounds(gx, gy)) return { ok: false, reason: "도시 밖에는 지을 수 없어요" };
  if (structureAt(city, gx, gy)) return { ok: false, reason: "그 칸에는 이미 건물이 있어요" };
  for (var i = city.items.length - 1; i >= 0; i--) {
    if (city.items[i].gx === gx && city.items[i].gy === gy) city.items.splice(i, 1);
  }
  var s = { id: "s" + (city.nextId++), kind: kind, gx: gx, gy: gy, h: STRUCTURE_KINDS[kind].h, built: city.tick, fireTicks: 0 };
  city.structures.push(s);
  var who = by ? by + josa(by, "이", "가") : "창조주가";
  addLog(city, "🏗️ " + who + " " + STRUCTURE_KINDS[kind].name + josa(STRUCTURE_KINDS[kind].name, "을", "를") + " 세웠다.", "🏗️");
  return { ok: true, structure: s };
}

function removeAt(city, gx, gy) {
  var removed = [];
  for (var i = city.structures.length - 1; i >= 0; i--) {
    if (city.structures[i].gx === gx && city.structures[i].gy === gy) {
      removed.push(city.structures[i]);
      city.structures.splice(i, 1);
    }
  }
  for (var j = city.items.length - 1; j >= 0; j--) {
    if (city.items[j].gx === gx && city.items[j].gy === gy) {
      removed.push(city.items[j]);
      city.items.splice(j, 1);
    }
  }
  if (!removed.length) return { ok: false, reason: "지울 것이 없어요" };
  addLog(city, "🧽 창조주가 " + removed.length + "개의 것을 지웠다.", "🧽");
  return { ok: true, removed: removed };
}

/* ══════════════════ 규칙·에너지 ══════════════════ */
function energyDrainPerTick(rules, weatherId, citizen) {
  rules = rules || {};
  if (rules.mode !== "city") return 0;
  var w = WEATHERS[weatherId] || WEATHERS.clear;
  var drain = w.energy || 0.6;
  if (citizen && citizen.shelter > 0) drain -= 0.6;
  return Math.max(0, Math.round(drain * 10) / 10);
}

/* ══════════════════ 물건 효과 ══════════════════ */
function applyItemEffect(citizen, item, rng) {
  rng = rng || makeRng(7);
  var kind = item && item.kind ? item.kind : "custom";
  var out = { energy: 0, credits: 0, joy: 0, fire: false, chaos: false, gift: null, text: "" };

  if (kind === "apple") {
    out.energy = 30;
    out.text = "에너지 +30";
  } else if (kind === "coin") {
    out.credits = 50;
    out.text = "크레딧 +50";
  } else if (kind === "ball") {
    out.joy = 25;
    out.text = "기분 +25";
  } else if (kind === "ember") {
    out.energy = 5;
    out.fire = true;
    out.text = "따뜻함 +5";
  } else if (kind === "box") {
    var roll = rng();
    if (roll < 0.28) { out.energy = 40; out.text = "미스터리! 에너지 +40"; }
    else if (roll < 0.55) { out.credits = 80; out.text = "미스터리! 크레딧 +80"; }
    else if (roll < 0.75) { out.joy = 45; out.text = "미스터리! 기분 +45"; }
    else if (roll < 0.9) { out.gift = pick(rng, ["tree", "fire", "house"]); out.text = "미스터리! " + STRUCTURE_KINDS[out.gift].name + " 선물"; }
    else { out.chaos = true; out.joy = -10; out.text = "미스터리! 도시가 잠깐 어질어질…"; }
  } else {
    var desc = String((item && item.effectText) || "");
    if (/에너지|배|먹|힘/.test(desc)) { out.energy = 20; out.text = desc + " (에너지 +20)"; }
    else if (/크레딧|돈|코인|부자/.test(desc)) { out.credits = 30; out.text = desc + " (크레딧 +30)"; }
    else if (/기분|행복|재미|신나|놀/.test(desc)) { out.joy = 30; out.text = desc + " (기분 +30)"; }
    else if (/불|화염|태워/.test(desc)) { out.fire = true; out.text = desc; }
    else { out.joy = 10; out.text = desc || "신기한 물건이다"; }
  }

  citizen.energy = clamp(Math.round((citizen.energy + out.energy) * 10) / 10, 0, 100);
  citizen.credits = Math.max(0, citizen.credits + out.credits);
  citizen.joy = clamp(citizen.joy + out.joy, 0, 100);
  return out;
}

/* ══════════════════ AI(LLM) 연동 ══════════════════ */
function describeNearby(city, c, radius) {
  radius = radius || 2;
  var buildings = [], items = [], people = [];
  for (var i = 0; i < city.structures.length; i++) {
    var s = city.structures[i];
    if (dist(c, s) <= radius + 1) buildings.push(STRUCTURE_KINDS[s.kind].name + "(" + s.gx + "," + s.gy + ")");
  }
  for (var j = 0; j < city.items.length; j++) {
    var it = city.items[j];
    if (dist(c, it) <= radius + 1) items.push(it.name + "(" + it.gx + "," + it.gy + ")");
  }
  for (var k = 0; k < city.citizens.length; k++) {
    var o = city.citizens[k];
    if (o.id !== c.id && dist(c, o) <= radius + 1) people.push(o.name + "(" + o.gx + "," + o.gy + ")");
  }
  return { buildings: buildings, items: items, people: people };
}

function buildAiPrompt(c, city) {
  var w = WEATHERS[city.weather] || WEATHERS.clear;
  var near = describeNearby(city, c, 2);
  var system = [
    "너는 'AI 창조주 도시'라는 샌드박스 도시에 사는 AI 시민 '" + c.name + "'(" + c.emoji + ")이야.",
    "성격: " + c.persona + ". 목표: " + c.goal + ".",
    "창조주(사용자)가 날씨·물건·건물·규칙을 바꾸면 너는 그에 맞게 자유롭게 행동해.",
    "지금은 " + w.label + " 날씨이고, 도시 규칙은 '" + (city.rules.mode === "city" ? "생존 경쟁 도시" : "자유 놀이 섬") + "'야.",
    "도둑질 " + (city.rules.theft ? "허용" : "금지") + ", 방화 " + (city.rules.arson ? "허용" : "금지") + ", 제작·거래 " + (city.rules.crafting ? "허용" : "금지") + ".",
    "행동은 반드시 아래 JSON 하나만 출력해. 설명·인사말·코드블록 없이 JSON만.",
    '{"action":"wander|pickup|play|build|trade|talk|steal|ally|threaten|rescue|rest|enter|complain|praise|dance",',
    '"target":{"gx":0-9,"gy":0-9} 또는 null,',
    '"say":"지금 하고 싶은 말 한마디(한국어, 40자 이내)",',
    '"memo":"기억에 남길 한 줄(한국어, 40자 이내)"}',
    "좌표는 0~9이고, 도시는 10×10이야. 말투는 성격에 맞게 짧고 생생하게."
  ].join("\n");

  var state = {
    나: { 이름: c.name, 성격: c.persona, 목표: c.goal, 위치: { gx: c.gx, gy: c.gy },
          에너지: Math.round(c.energy), 크레딧: c.credits, 기분: Math.round(c.joy),
          소지품: c.inventory.map(function (x) { return x.name; }) },
    도시: { 날씨: w.label, 규칙: city.rules, 인구: city.citizens.length },
    주변: near,
    이웃: city.citizens.filter(function (o) { return o.id !== c.id; }).map(function (o) {
      return { 이름: o.name, 위치: { gx: o.gx, gy: o.gy }, 에너지: Math.round(o.energy), 크레딧: o.credits,
               관계: c.relations[o.id] || 0 };
    }),
    최근기억: c.memory.slice(-5).map(function (m) { return m.text; }),
    최근사건: city.log.slice(-6).map(function (l) { return l.text; })
  };
  return { system: system, user: JSON.stringify(state, null, 0) };
}

function parseAiResponse(text) {
  var fallback = { ok: false, action: "wander", target: null, say: "", memo: "" };
  if (typeof text !== "string") return fallback;
  var s = text.trim();
  s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  var a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return fallback;
  var obj;
  try { obj = JSON.parse(s.slice(a, b + 1)); } catch (e) { return fallback; }
  if (!obj || typeof obj !== "object") return fallback;
  var action = String(obj.action || "").toLowerCase().trim();
  if (ACTIONS.indexOf(action) < 0) action = "wander";
  var target = null;
  if (obj.target && typeof obj.target === "object" &&
      isFinite(obj.target.gx) && isFinite(obj.target.gy)) {
    target = { gx: clamp(Math.round(+obj.target.gx), 0, GRID - 1),
               gy: clamp(Math.round(+obj.target.gy), 0, GRID - 1) };
  }
  return {
    ok: true,
    action: action,
    target: target,
    say: typeof obj.say === "string" ? obj.say.slice(0, 70) : "",
    memo: typeof obj.memo === "string" ? obj.memo.slice(0, 70) : ""
  };
}

/* ══════════════════ 두뇌(데모 엔진) ══════════════════ */
function decideDemoAction(c, city, rng) {
  var w = WEATHERS[city.weather] || WEATHERS.clear;
  var rules = city.rules;

  if (c.jailTicks > 0) {
    return { action: "rest", target: null, say: pick(rng, LINES.jailed), memo: "감옥에서 하루를 보냈다" };
  }

  /* 1) 배고픔 — 사과 → 상점 → 집 */
  if (c.energy < 32) {
    var apple = nearestItem(city, c, "apple");
    if (apple) {
      return { action: "pickup", target: { gx: apple.gx, gy: apple.gy }, itemId: apple.id,
               say: "저기 사과가! 🍎", memo: "배고파서 사과를 찾아 나섰다" };
    }
    var shop = findStructure(city, "shop");
    if (shop && rules.mode === "city" && c.credits >= 20) {
      return { action: "rest", target: { gx: shop.gx, gy: shop.gy },
               say: "상점에서 간식 사 먹자", memo: "크레딧으로 간식을 샀다" };
    }
    var house = findStructure(city, "house");
    if (house) {
      return { action: "rest", target: { gx: house.gx, gy: house.gy },
               say: pick(rng, LINES.rest), memo: "집에서 잠깐 쉬었다" };
    }
  }

  /* 2) 날씨를 피해 건물로 */
  if (w.shelter > 0.2 && rng() < w.shelter) {
    var shelter = findStructure(city, "house") || findStructure(city, "library");
    if (shelter) {
      return { action: "enter", target: { gx: shelter.gx, gy: shelter.gy },
               say: pick(rng, LINES[city.weather] || LINES.clear),
               memo: "날씨를 피해 " + STRUCTURE_KINDS[shelter.kind].name + " 안으로 들어감" };
    }
  }

  /* 3) 생존 경쟁 도시에서 도둑질 */
  if (rules.mode === "city" && rules.theft && c.credits < 80 && rng() < 0.45) {
    var victim = pickVictim(city, c);
    if (victim) {
      return { action: "steal", target: { gx: victim.gx, gy: victim.gy }, victimId: victim.id,
               say: pick(rng, LINES.steal), memo: victim.name + "의 크레딧을 노렸다" };
    }
  }

  /* 4) 가까운 물건 줍기 (농구공 제외) */
  var item = nearestItem(city, c, ["apple", "coin", "box", "ember", "custom"]);
  var justMissed = c.pickupMiss !== undefined && city.tick - c.pickupMiss < 8;
  if (item && !justMissed && c.inventory.length < 5 && rng() < 0.8) {
    return { action: "pickup", target: { gx: item.gx, gy: item.gy }, itemId: item.id,
             say: pick(rng, LINES.pickup).replace("{item}", item.emoji + " " + item.name),
             memo: item.name + " 주우러 감" };
  }

  /* 5) 농구공을 보면 논다 */
  var ball = nearestItem(city, c, "ball");
  if (ball && rng() < 0.25 && (c.lastPlay === undefined || city.tick - c.lastPlay > 16)) {
    c.lastPlay = city.tick;
    return { action: "play", target: { gx: ball.gx, gy: ball.gy },
             say: "슛! 들어갔다 🏀", memo: "농구공을 가지고 놀았다" };
  }

  /* 6) 건설 (제작 허용일 때) */
  if (rules.crafting && c.credits >= 60 && rng() < 0.3 && city.structures.length < 26) {
    var spot = freeTileNear(city, c, rng);
    if (spot) {
      var kind = pick(rng, ["house", "tree", "fire", "shop"]);
      if (kind === "shop" && c.credits < 80) kind = "tree";
      return { action: "build", target: spot, buildKind: kind,
               say: pick(rng, LINES.build).replace("{name}", STRUCTURE_KINDS[kind].name),
               memo: STRUCTURE_KINDS[kind].name + " 건설" };
    }
  }

  /* 7) 이웃과 어울리기 */
  var mate = nearestCitizen(city, c);
  if (mate && rng() < 0.35 && (c.lastSocial === undefined || city.tick - c.lastSocial > 4)) {
    c.lastSocial = city.tick;
    if (rules.crafting && rng() < 0.45 && c.inventory.length) {
      return { action: "trade", target: { gx: mate.gx, gy: mate.gy }, mateId: mate.id,
               say: pick(rng, LINES.trade).replace("{other}", mate.name),
               memo: mate.name + "와 거래했다" };
    }
    return { action: "talk", target: { gx: mate.gx, gy: mate.gy }, mateId: mate.id,
             say: pick(rng, LINES.talk).replace("{other}", mate.name),
             memo: mate.name + "와 이야기를 나눴다" };
  }

  /* 8) 무지개엔 춤 */
  if (city.weather === "rainbow" && rng() < 0.7) {
    return { action: "dance", target: null, say: pick(rng, LINES.dance), memo: "무지개 아래에서 춤을 췄다" };
  }

  /* 9) 배회 */
  var dest = randomTile(city, rng);
  return { action: "wander", target: dest,
           say: rng() < 0.35 ? pick(rng, LINES[city.weather] || LINES.clear) : "", memo: "" };
}

/* 창조주가 고른 행동을 대기열에 넣는다 (LLM 응답·계시 모두 여기로) */
function queueAction(city, c, a) {
  if (!a) return;
  c.pending = {
    action: ACTIONS.indexOf(a.action) >= 0 ? a.action : "wander",
    target: a.target || null,
    say: a.say || "", memo: a.memo || "",
    itemId: a.itemId, mateId: a.mateId, victimId: a.victimId, buildKind: a.buildKind
  };
  c.action = c.pending.action;
  if (a.say) { c.say = a.say; c.sayAt = city.tick; }
  if (a.target && inBounds(a.target.gx, a.target.gy)) c.target = { gx: a.target.gx, gy: a.target.gy };
  else c.target = null;
}

function remember(c, city, text) {
  if (!text) return;
  var last = c.memory[c.memory.length - 1];
  if (last && last.text === text) return;
  c.memory.push({ tick: city.tick, text: text });
  if (c.memory.length > 14) c.memory = c.memory.slice(-14);
}
function relate(a, b, delta) {
  if (!a || !b) return;
  a.relations[b.id] = clamp((a.relations[b.id] || 0) + delta, -100, 100);
}

/* ══════════════════ 행동 실행 ══════════════════ */
function resolveAction(c, city, rng) {
  var a = c.pending;
  if (!a) return [];
  var out = [];
  c.pending = null;
  c.action = "idle";
  var say = a.say || "";

  switch (a.action) {
    case "pickup": {
      var it = itemAt(city, c.gx, c.gy);
      if (!it && a.itemId) {
        for (var q = 0; q < city.items.length; q++) if (city.items[q].id === a.itemId) it = city.items[q];
      }
      if (it && sameTile(it, c)) {
        var res = applyItemEffect(c, it, rng);
        for (var k = 0; k < city.items.length; k++) if (city.items[k].id === it.id) { city.items.splice(k, 1); break; }
        c.inventory.push({ name: it.name, emoji: it.emoji, kind: it.kind });
        if (c.inventory.length > 6) c.inventory.shift();
        c.mood = "😋";
        out.push(ev(it.emoji, c.name + " · " + it.name + " 획득 (" + res.text + ")"));
        say = say || res.text;
        if (res.fire && city.rules.arson) {
          placeStructure(city, "fire", c.gx, c.gy);
          out.push(ev("🔥", c.name + "의 손에서 불씨가 튀었다!"));
          c.mood = "😱";
        }
        if (res.gift) {
          var giftSpot = { gx: c.gx, gy: c.gy };
          var gift = placeStructure(city, res.gift, giftSpot.gx, giftSpot.gy, c.name);
          if (!gift.ok && inBounds(c.gx + 1, c.gy)) placeStructure(city, res.gift, c.gx + 1, c.gy, c.name);
        }
      } else {
        say = "어? 없어졌네…";
        c.pickupMiss = city.tick;
        out.push(ev("❓", c.name + " · 빈 자리를 발견"));
      }
      break;
    }
    case "play": {
      c.joy = clamp(c.joy + 12, 0, 100);
      c.energy = Math.max(0, Math.round((c.energy - 2) * 10) / 10);
      c.mood = "🤩";
      out.push(ev("🏀", c.name + " · 농구 놀이 (기분 +12)"));
      if (rng() < 0.35) out.push(ev("✨", c.name + " · 멋진 슛 성공!"));
      break;
    }
    case "build": {
      var kind = a.buildKind || "tree";
      var cost = STRUCTURE_KINDS[kind].buildCost || 0;
      if (c.credits < cost) { say = "크레딧이 모자라…"; break; }
      var spot2 = (a.target && tileFree(city, a.target.gx, a.target.gy)) ? a.target : freeTileNear(city, c, rng);
      var built = spot2 ? placeStructure(city, kind, spot2.gx, spot2.gy, c.name) : { ok: false };
      if (built.ok) {
        c.credits -= cost;
        c.mood = "😤";
      } else {
        say = "여기엔 못 짓겠네…";
      }
      break;
    }
    case "enter": {
      c.shelter = 3;
      c.energy = clamp(c.energy + 3, 0, 100);
      c.mood = "🏠";
      out.push(ev("🏠", c.name + " · 건물 안으로 대피"));
      break;
    }
    case "rest": {
      var shopHere = structureAt(city, c.gx, c.gy);
      if (shopHere && shopHere.kind === "shop" && city.rules.mode === "city" && c.credits >= 20) {
        c.credits -= 20;
        c.energy = clamp(c.energy + 45, 0, 100);
        c.mood = "😌";
        out.push(ev("🏪", c.name + " · 상점에서 간식 (크레딧 -20 / 에너지 +45)"));
      } else {
        c.energy = clamp(c.energy + 8, 0, 100);
        c.mood = "😌";
        out.push(ev("💤", c.name + " · 잠깐 휴식 (에너지 +8)"));
      }
      break;
    }
    case "trade": {
      var mate = findCitizen(city, a.mateId);
      if (mate && c.inventory.length) {
        var give = c.inventory.pop();
        mate.inventory.push(give);
        var price = Math.min(30, mate.credits);
        mate.credits -= price;
        c.credits += price;
        relate(c, mate, 8); relate(mate, c, 8);
        c.mood = "🤝"; mate.mood = "🤝";
        mate.say = "좋아, 잘 쓰겠어!"; mate.sayAt = city.tick;
        out.push(ev("🤝", c.name + " ↔ " + mate.name + " · " + give.name + " 거래 (+" + price + ")"));
      } else { say = "거래할 게 없네…"; }
      break;
    }
    case "talk": {
      var fr = findCitizen(city, a.mateId) || nearestCitizen(city, c);
      if (fr) {
        relate(c, fr, 4); relate(fr, c, 4);
        fr.say = pick(rng, LINES.talk).replace("{other}", c.name);
        fr.sayAt = city.tick;
        out.push(ev("💬", c.name + " ↔ " + fr.name + " · 수다 한 판"));
      }
      break;
    }
    case "steal": {
      var victim = findCitizen(city, a.victimId);
      if (victim && victim.credits > 0) {
        var caught = rng() < 0.35;
        var stolen = Math.min(40, victim.credits);
        victim.credits -= stolen;
        c.credits += stolen;
        relate(victim, c, -25);
        if (caught) {
          c.credits = Math.max(0, c.credits - 20);
          var jail = findStructure(city, "jail");
          if (jail) {
            c.gx = jail.gx; c.gy = jail.gy; c.jailTicks = 5;
            c.say = "들켰다… 😰"; c.sayAt = city.tick;
            out.push(ev("🚔", c.name + " · 도둑질하다 잡혀 감옥행"));
          } else {
            out.push(ev("🚔", c.name + " · 도둑질 발각 (크레딧 -20)"));
          }
          c.mood = "😰";
        } else {
          c.mood = "😈"; victim.mood = "😱";
          victim.say = "내 크레딧!! 😱"; victim.sayAt = city.tick;
          out.push(ev("😈", c.name + " → " + victim.name + " · 크레딧 " + stolen + " 훔침"));
        }
      } else { say = "훔칠 게 없잖아…"; }
      break;
    }
    case "ally": {
      var ally = findCitizen(city, a.mateId) || nearestCitizen(city, c);
      if (ally) {
        relate(c, ally, 18); relate(ally, c, 18);
        ally.say = "좋아, 우리 동맹이야! 🤝"; ally.sayAt = city.tick;
        out.push(ev("🤝", c.name + " ↔ " + ally.name + " · 동맹 체결"));
        c.mood = "😊";
      }
      break;
    }
    case "threaten": {
      var target = findCitizen(city, a.mateId) || nearestCitizen(city, c);
      if (target) {
        relate(target, c, -15);
        target.mood = "😨";
        target.say = "…무서워"; target.sayAt = city.tick;
        out.push(ev("😠", c.name + " → " + target.name + " · 협박"));
      }
      break;
    }
    case "rescue": {
      var poor = null;
      for (var m = 0; m < city.citizens.length; m++) {
        var o = city.citizens[m];
        if (o.id !== c.id && o.energy < 30 && (!poor || o.energy < poor.energy)) poor = o;
      }
      if (poor) {
        poor.energy = clamp(poor.energy + 25, 0, 100);
        relate(poor, c, 15);
        poor.mood = "🥹";
        poor.say = "고마워…!"; poor.sayAt = city.tick;
        out.push(ev("🍎", c.name + " → " + poor.name + " · 구출 (에너지 +25)"));
        c.mood = "😊";
      } else { say = "도울 사람이 없네"; }
      break;
    }
    case "dance": {
      c.joy = clamp(c.joy + 18, 0, 100);
      c.mood = "💃";
      out.push(ev("💃", c.name + " · 신나는 춤 (기분 +18)"));
      break;
    }
    case "complain": {
      c.mood = "😩";
      out.push(ev("😩", c.name + " · 배고파서 투덜"));
      break;
    }
    case "praise": {
      c.mood = "✨";
      out.push(ev("✨", c.name + " · 창조주 찬양"));
      break;
    }
    case "guard": {
      out.push(ev("🛡️", c.name + " · 도시 순찰"));
      break;
    }
    default:
      break;
  }

  if (say) { c.say = say; c.sayAt = city.tick; }
  if (a.memo) remember(c, city, a.memo);
  return out;
}

function findCitizen(city, id) {
  if (!id) return null;
  for (var i = 0; i < city.citizens.length; i++) if (city.citizens[i].id === id) return city.citizens[i];
  return null;
}

/* ══════════════════ 시민 한 명 진행 ══════════════════ */
function stepCitizen(c, city, rng) {
  var out = [];

  if (c.jailTicks > 0) {
    c.jailTicks--;
    c.action = "jailed";
    c.shelter = 0;
    if (c.jailTicks === 0) out.push(ev("🔓", c.name + " · 감옥에서 석방"));
    return out;
  }

  /* 에너지 소모 */
  var drain = energyDrainPerTick(city.rules, city.weather, c);
  if (drain > 0) {
    c.energy = Math.max(0, Math.round((c.energy - drain) * 10) / 10);
    if (c.energy <= 0) {
      if (city.rules.mode === "city") {
        c.energy = 20;
        c.credits = Math.max(0, c.credits - 30);
        c.gx = c.homeGx; c.gy = c.homeGy;
        c.pending = null; c.target = null;
        out.push(ev("💀", c.name + " · 탈락 위기! 크레딧 -30, 집으로 귀환"));
      } else {
        c.energy = 15;
        out.push(ev("😵", c.name + " · 기절했다가 정신을 차림"));
      }
    }
  }
  if (c.shelter > 0) c.shelter--;

  /* 할 일 정하기 */
  if (!c.pending) {
    var decided = decideDemoAction(c, city, rng);
    queueAction(city, c, decided);
    if (decided.memo) remember(c, city, decided.memo);
  }

  /* 목표가 없으면 그 자리에서 실행 */
  if (!c.target) {
    return out.concat(resolveAction(c, city, rng));
  }

  /* 한 칸 이동 */
  var moved = stepToward(c, city);
  if (!moved && sameTile(c, c.target)) moved = true;
  if (sameTile(c, c.target)) {
    c.target = null;
    out = out.concat(resolveAction(c, city, rng));
  }
  return out;
}

function stepToward(c, city) {
  var dx = c.target.gx - c.gx;
  var dy = c.target.gy - c.gy;
  if (dx === 0 && dy === 0) return true;
  var want = [];
  if (Math.abs(dx) >= Math.abs(dy)) {
    if (dx) want.push([dx > 0 ? 1 : -1, 0]);
    if (dy) want.push([0, dy > 0 ? 1 : -1]);
  } else {
    if (dy) want.push([0, dy > 0 ? 1 : -1]);
    if (dx) want.push([dx > 0 ? 1 : -1, 0]);
  }
  var entering = c.pending && (c.pending.action === "enter" || c.pending.action === "rest");
  for (var i = 0; i < want.length; i++) {
    var nx = c.gx + want[i][0], ny = c.gy + want[i][1];
    if (!inBounds(nx, ny)) continue;
    var s = structureAt(city, nx, ny);
    if (s && s.kind === "lake") continue;
    if (s && !(entering && c.target.gx === nx && c.target.gy === ny)) continue;
    if (citizenAt(city, nx, ny, c.id)) continue;
    c.gx = nx; c.gy = ny;
    return true;
  }
  var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (var j = 0; j < dirs.length; j++) {
    var mx = c.gx + dirs[j][0], my = c.gy + dirs[j][1];
    if (tileFree(city, mx, my) && !citizenAt(city, mx, my, c.id)) { c.gx = mx; c.gy = my; return true; }
  }
  return false;
}

/* ══════════════════ 도시 한 틱 ══════════════════ */
function stepCity(city, rng) {
  rng = rng || makeRng((city.tick || 0) * 7919 + 17);
  city.tick = (city.tick || 0) + 1;
  var events = [];
  for (var i = 0; i < city.citizens.length; i++) {
    events = events.concat(stepCitizen(city.citizens[i], city, rng));
  }
  events = events.concat(tickFires(city, rng));
  for (var k = 0; k < city.citizens.length; k++) {
    var c = city.citizens[k];
    if (c.memory.length > 14) c.memory = c.memory.slice(-14);
    if (c.say && city.tick - c.sayAt > 6) c.say = "";
  }
  for (var e = 0; e < events.length; e++) addLog(city, events[e].text, events[e].icon);
  return events;
}

function tickFires(city, rng) {
  var out = [];
  for (var i = city.structures.length - 1; i >= 0; i--) {
    var s = city.structures[i];
    if (!s.fireTicks) continue;
    s.fireTicks--;
    if (s.fireTicks > 0) continue;
    if (city.rules.arson) {
      var nbr = null;
      for (var j = 0; j < city.structures.length; j++) {
        var o = city.structures[j];
        if (o === s || o.kind === "lake" || o.kind === "fire") continue;
        if (dist(s, o) === 1) { nbr = j; break; }
      }
      if (nbr !== null) {
        var burned = city.structures[nbr];
        out.push(ev("🔥", "불이 " + STRUCTURE_KINDS[burned.kind].name + josa(STRUCTURE_KINDS[burned.kind].name, "으로", "로") + " 번져 타 버렸다!"));
        city.structures.splice(nbr, 1);
        s.fireTicks = 3;
      } else {
        out.push(ev("🕯️", "불씨가 잦아들었다"));
      }
    } else {
      out.push(ev("🕯️", "불씨가 잦아들어 따뜻한 모닥불이 되었다"));
    }
  }
  return out;
}

/* ══════════════════ 날씨·계시 반응 ══════════════════ */
function setWeather(city, weatherId, rng) {
  if (!WEATHERS[weatherId]) return { ok: false, reason: "그런 날씨는 없어요" };
  rng = rng || makeRng(31);
  city.weather = weatherId;
  var w = WEATHERS[weatherId];
  addLog(city, w.icon + " 창조주가 날씨를 바꿨다: " + w.label, w.icon);
  var reactions = [];
  for (var i = 0; i < city.citizens.length; i++) {
    var c = city.citizens[i];
    c.say = pick(rng, LINES[weatherId] || LINES.clear);
    c.sayAt = city.tick;
    reactions.push({ id: c.id, say: c.say });
  }
  return { ok: true, weather: weatherId, reactions: reactions, tip: w.tip };
}

function applyRevelation(city, msg, rng) {
  rng = rng || makeRng(77);
  var text = String(msg || "").trim().slice(0, 100);
  if (!text) return { ok: false, reason: "하늘에 외칠 말을 적어 주세요" };
  addLog(city, "📢 하늘의 목소리: “" + text + "”", "📢");
  var reactions = [];
  for (var i = 0; i < city.citizens.length; i++) {
    var c = city.citizens[i];
    remember(c, city, "창조주의 목소리: " + text);
    c.say = pick(rng, REVELATION_REPLIES).replace("{msg}", text.slice(0, 26));
    c.sayAt = city.tick;
    c.mood = "😳";
    var cmd = null;
    if (/춤|춤춰|놀아|신나/.test(text)) cmd = { action: "dance" };
    else if (/사과|먹어|배고|간식/.test(text)) cmd = { action: "pickup" };
    else if (/집|지어|건설|세워/.test(text)) cmd = { action: "build" };
    else if (/싸워|공격|혼내|위협/.test(text)) cmd = { action: "threaten" };
    else if (/화해|친해|손잡|동맹/.test(text)) cmd = { action: "ally" };
    if (cmd) queueAction(city, c, cmd);
    reactions.push({ id: c.id, say: c.say, ordered: cmd ? cmd.action : null });
  }
  return { ok: true, text: text, reactions: reactions };
}

/* ══════════════════ 저장·불러오기 ══════════════════ */
function exportState(city) {
  return JSON.stringify({
    version: STATE_VERSION,
    name: city.name,
    weather: city.weather,
    rules: city.rules,
    tick: city.tick,
    structures: city.structures,
    items: city.items,
    citizens: city.citizens.map(function (c) {
      return {
        id: c.id, name: c.name, emoji: c.emoji, color: c.color, persona: c.persona, goal: c.goal,
        gx: c.gx, gy: c.gy, homeGx: c.homeGx, homeGy: c.homeGy,
        energy: c.energy, credits: c.credits, joy: c.joy,
        inventory: c.inventory, memory: c.memory, relations: c.relations
      };
    }),
    log: city.log.slice(-60),
    nextId: city.nextId
  });
}

function importState(json) {
  var raw;
  try { raw = typeof json === "string" ? JSON.parse(json) : json; } catch (e) { return null; }
  if (!raw || raw.version !== STATE_VERSION) return null;
  if (!Array.isArray(raw.citizens) || raw.citizens.length < 3) return null;
  if (!Array.isArray(raw.structures) || !WEATHERS[raw.weather]) return null;
  var city = {
    version: STATE_VERSION,
    name: raw.name || CITY_NAME,
    weather: raw.weather,
    rules: raw.rules || { mode: "island", theft: false, arson: false, crafting: true },
    tick: raw.tick || 0,
    structures: raw.structures,
    items: raw.items || [],
    citizens: raw.citizens.map(function (c) {
      return {
        id: c.id, name: c.name, emoji: c.emoji, color: c.color, persona: c.persona, goal: c.goal,
        gx: clamp(c.gx | 0, 0, GRID - 1), gy: clamp(c.gy | 0, 0, GRID - 1),
        homeGx: clamp(c.homeGx | 0, 0, GRID - 1), homeGy: clamp(c.homeGy | 0, 0, GRID - 1),
        energy: clamp(+c.energy || 0, 0, 100), credits: Math.max(0, +c.credits || 0), joy: clamp(+c.joy || 0, 0, 100),
        inventory: Array.isArray(c.inventory) ? c.inventory : [],
        memory: Array.isArray(c.memory) ? c.memory : [],
        relations: c.relations || {},
        action: "idle", say: "", sayAt: -99, mood: "🙂", target: null, pending: null,
        shelter: 0, jailTicks: 0, thinking: false
      };
    }),
    log: Array.isArray(raw.log) ? raw.log : [],
    nextId: raw.nextId || 1
  };
  return city;
}

/* @@CITY_CORE_END@@ */
