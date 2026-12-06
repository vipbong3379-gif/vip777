/* ══════════════════════════════════════════════════════════════
   AI 창조주 도시 v2 · 핵심 엔진 (DOM 없음 — node 테스트에서 그대로 실행)
   16×16 대도시 · 구역별 도시 계획 · 낮/노을/밤 시간 순환
   · AI 시민의 하루 생활(일·식사·휴식·여가·인간관계)
   ══════════════════════════════════════════════════════════════ */
/* @@CITY_CORE_START@@ */

var GRID = 16;
var TILE_W = 52;
var TILE_H = 40;
var STATE_VERSION = 2;
var CITY_NAME = "루멘 시티";
var MAX_LOG = 200;
var MIN_CITIZENS = 3;
var MAX_CITIZENS = 12;
var MINUTES_PER_TICK = 8;

/* ── 16×16 지형도 ───────────────────────────────────────────
   . 잔디  , 공원잔디  f 숲  c 캠핑장 흙  s 호숫가 모래
   ~ 물    = 다리      i 섬  r 아스팔트  p 광장 바닥        */
var MAP = [
  "..ffff...~~~~~~~",   /* gy 0  — 북쪽 숲과 큰 호수 */
  ".ffffc...~~~ii~~",    /* gy 1  — 캠핑장 · 호수섬 */
  ".ffccf...~~~=~~~",    /* gy 2  — 다리 */
  "..ff..,,,sssssss",    /* gy 3  — 호숫가 모래사장 */
  "rrrrrrrrrrrrrrrr",    /* gy 4  — 북쪽 순환로 */
  "....r...r...r...",
  "....r...rpppr...",    /* gy 6  — 중앙 광장(북) */
  "....r...rpppr...",
  "rrrrrrrrrrrrrrrr",    /* gy 8  — 중앙 대로 */
  "....r...rpppr...",    /* gy 9  — 중앙 광장(남) */
  "....r...rpppr...",
  "....r...r...r...",
  "rrrrrrrrrrrrrrrr",    /* gy 12 — 남쪽 순환로 */
  "....r...r...r...",
  "....r...r...r...",
  "....r...r...r..."
];

var TERRAINS = {
  ".": { id: "grass",  name: "잔디",     walk: true },
  ",": { id: "park",   name: "공원 잔디", walk: true },
  "f": { id: "forest", name: "숲",       walk: true },
  "c": { id: "camp",   name: "캠핑장",   walk: true },
  "s": { id: "sand",   name: "모래사장", walk: true },
  "~": { id: "water",  name: "호수",     walk: false },
  "=": { id: "bridge", name: "다리",     walk: true },
  "i": { id: "island", name: "호수섬",   walk: true },
  "r": { id: "road",   name: "도로",     walk: true },
  "p": { id: "plaza",  name: "광장",     walk: true }
};

/* ── 시간대 ───────────────────────────────────────────────── */
var TIME_PHASES = {
  dawn:   { id: "dawn",   label: "아침", icon: "🌅", clock: 6 * 60 + 20,
            tip: "상쾌한 아침 빛이 도시를 깨웁니다." },
  day:    { id: "day",    label: "낮",   icon: "☀️", clock: 12 * 60 + 30,
            tip: "햇살이 선명하고 그림자가 짧습니다." },
  sunset: { id: "sunset", label: "노을", icon: "🌇", clock: 18 * 60 + 10,
            tip: "주황빛 석양과 긴 그림자가 도시를 물들입니다." },
  night:  { id: "night",  label: "밤",   icon: "🌙", clock: 22 * 60,
            tip: "가로등·창문·모닥불이 켜지고 호수에 달빛이 반짝입니다." }
};
var TIME_ORDER = ["dawn", "day", "sunset", "night"];

/* ── 날씨 ─────────────────────────────────────────────────── */
var WEATHERS = {
  clear:   { id: "clear",   label: "맑음",   icon: "☀️", energy: 0.7, shelter: 0.02, social: 1.00,
             tip: "햇살이 좋아 AI들이 바깥에서 신나게 놀아요." },
  rain:    { id: "rain",    label: "비",     icon: "🌧️", energy: 1.3, shelter: 0.74, social: 0.60,
             tip: "비가 와서 AI들이 처마 밑으로 숨고 에너지가 빨리 줄어요." },
  snow:    { id: "snow",    label: "눈",     icon: "❄️", energy: 1.7, shelter: 0.68, social: 0.50,
             tip: "추워서 실내를 찾고 에너지 소모가 커져요." },
  fog:     { id: "fog",     label: "안개",   icon: "🌫️", energy: 1.0, shelter: 0.22, social: 0.72,
             tip: "자욱한 안개가 도시를 덮어 시야가 흐려요." },
  rainbow: { id: "rainbow", label: "무지개", icon: "🌈", energy: 0.4, shelter: 0.02, social: 1.50,
             tip: "행운의 무지개! AI들이 신나서 춤을 춰요." }
};
var WEATHER_ORDER = ["clear", "rain", "snow", "fog", "rainbow"];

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
  cityhall:  { id: "cityhall",  name: "시청",     emoji: "🏛️", h: 66, buildCost: 220, indoor: true, work: 14 },
  shop:      { id: "shop",      name: "상점",     emoji: "🏪", h: 46, buildCost: 90,  indoor: true, work: 12 },
  cafe:      { id: "cafe",      name: "카페",     emoji: "☕", h: 42, buildCost: 80,  indoor: true, work: 11, food: true },
  mart:      { id: "mart",      name: "편의점",   emoji: "🏬", h: 38, buildCost: 70,  indoor: true, work: 10, food: true },
  library:   { id: "library",   name: "도서관",   emoji: "📚", h: 58, buildCost: 120, indoor: true, work: 9 },
  lab:       { id: "lab",       name: "연구소",   emoji: "🔬", h: 54, buildCost: 150, indoor: true, work: 13 },
  apartment: { id: "apartment", name: "아파트",   emoji: "🏢", h: 72, buildCost: 160, indoor: true, home: true },
  house:     { id: "house",     name: "집",       emoji: "🏠", h: 34, buildCost: 70,  indoor: true, home: true },
  court:     { id: "court",     name: "농구장",   emoji: "🏀", h: 7,  buildCost: 60,  leisure: true },
  bench:     { id: "bench",     name: "벤치",     emoji: "🪑", h: 9,  buildCost: 15,  leisure: true },
  fountain:  { id: "fountain",  name: "분수대",   emoji: "⛲", h: 20, buildCost: 80,  leisure: true },
  gazebo:    { id: "gazebo",    name: "정자",     emoji: "⛩️", h: 32, buildCost: 50,  leisure: true },
  tent:      { id: "tent",      name: "텐트",     emoji: "⛺", h: 26, buildCost: 40,  indoor: true, leisure: true },
  tree:      { id: "tree",      name: "나무",     emoji: "🌳", h: 48, buildCost: 10 },
  lamp:      { id: "lamp",      name: "가로등",   emoji: "💡", h: 36, buildCost: 20 },
  signal:    { id: "signal",    name: "신호등",   emoji: "🚦", h: 28, buildCost: 25 },
  fire:      { id: "fire",      name: "모닥불",   emoji: "🔥", h: 12, buildCost: 15 },
  jail:      { id: "jail",      name: "감옥",     emoji: "⛓️", h: 28, buildCost: 0 }
};
var STRUCTURE_ORDER = ["house", "apartment", "shop", "cafe", "mart", "library", "lab",
                       "court", "bench", "fountain", "gazebo", "tree", "lamp", "fire", "jail"];

/* ── AI가 고를 수 있는 행동 ──────────────────────────────── */
var ACTIONS = ["wander", "pickup", "play", "build", "trade", "talk", "steal",
               "ally", "threaten", "rescue", "rest", "enter", "complain",
               "praise", "dance", "guard", "work", "eat", "sleep", "gossip"];

var ACTION_STATUS = {
  wander: "🚶", pickup: "🎁", play: "🏀", build: "🏗️", trade: "🤝", talk: "💬",
  steal: "😈", ally: "🤝", threaten: "😠", rescue: "🍎", rest: "☕", enter: "🏠",
  complain: "😩", praise: "✨", dance: "💃", guard: "🛡️", work: "💼", eat: "🍔",
  sleep: "😴", gossip: "🗣️", idle: "·", jailed: "⛓️"
};

/* ── 기본 시민 12명 ──────────────────────────────────────── */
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
    goal: "크레딧 500개 모으기" },
  { name: "모모",   emoji: "🐼", color: "#7fd1ae", persona: "느긋한 낚시꾼",
    goal: "호수에서 제일 큰 물고기를 잡기" },
  { name: "타이거", emoji: "🐯", color: "#ff8a65", persona: "용감한 경비대장",
    goal: "도시의 질서를 끝까지 지키기" },
  { name: "코코",   emoji: "🐨", color: "#9fa8da", persona: "잠꾸러기 발명가",
    goal: "세상을 놀라게 할 발명품 만들기" },
  { name: "노을",   emoji: "🐰", color: "#f48fb1", persona: "사진 찍는 여행자",
    goal: "노을 명당을 찾아 사진 남기기" },
  { name: "하루",   emoji: "🐹", color: "#a5d6a7", persona: "부지런한 배달원",
    goal: "하루에 도시 한 바퀴 돌기" },
  { name: "루비",   emoji: "🦉", color: "#ce93d8", persona: "밤샘 독서가",
    goal: "도서관 책을 전부 읽기" },
  { name: "단비",   emoji: "🐤", color: "#90caf9", persona: "새소리 따라 부르는 가수",
    goal: "광장에서 미니 콘서트 열기" }
];

/* ── 직업 ─────────────────────────────────────────────────── */
var JOBS = [
  { id: "clerk",   label: "상점 점원",   workplace: "shop" },
  { id: "barista", label: "카페 바리스타", workplace: "cafe" },
  { id: "staff",   label: "편의점 직원",  workplace: "mart" },
  { id: "librarian", label: "사서",      workplace: "library" },
  { id: "scientist", label: "연구원",     workplace: "lab" },
  { id: "officer", label: "공무원",       workplace: "cityhall" }
];

/* ── 대사 ────────────────────────────────────────────────── */
var LINES = {
  clear:   ["오늘 날씨 최고야 ☀️", "산책하기 딱 좋네", "햇살이 따뜻해~", "광장에서 놀자!"],
  rain:    ["비다! 처마 밑으로 들어가자 ☔", "빗소리 좋다…", "발이 다 젖었어 🌧️", "비 덕분에 도시가 촉촉하네"],
  snow:    ["눈이다!! ❄️", "너무 추워… 카페 가자", "눈사람 만들면 안 되나?", "발이 얼었어 🥶"],
  fog:     ["안개가 자욱해…", "앞이 잘 안 보여 🌫️", "가로등 불빛이 예쁘다", "조심조심 걸어야겠어"],
  rainbow: ["무지개다!! 🌈", "소원 빌어야지 ✨", "오늘은 좋은 일이 생길 것 같아"],
  dawn:    ["아침 공기가 상쾌해", "오늘은 뭐 하고 놀지?", "해가 막 떴다 🌅", "커피 한 잔 하고 시작하자"],
  day:     ["좋은 오후야", "일하러 가볼까", "광장에 사람 많네", "점심 뭐 먹지?"],
  sunset:  ["노을 진짜 예뻐 🌇", "하늘 좀 봐, 주황빛이야", "하루가 저무네", "집에 가기 전에 한 바퀴"],
  night:   ["별이 정말 많다 ✨", "슬슬 잘 시간인가 봐 😴", "달빛이 좋은 밤이야 🌙", "가로등 불빛 좋다"],
  pickup:  ["{item} 발견!", "이거 내 거야 😆", "이런 게 있었네? {item}"],
  build:   ["여기에 {name}을(를) 지어볼까 🏗️", "벽돌 하나, 또 하나…", "새 건물 완성! 🎉"],
  trade:   ["{other}야, 이거랑 바꿀래?", "거래 성사! 🤝", "좋아, 그렇게 하자"],
  talk:    ["{other}, 오늘 뭐 하고 있었어?", "날씨 좋다, 그치?", "같이 어디 갈래?"],
  gossip:  ["{other} 소문 들었어?", "쉿… {about} 얘기 알지?", "다들 그 얘기 하더라"],
  steal:   ["살짝… 가져갈게 😈", "아무도 안 봤지?", "크레딧이 부족해… 미안"],
  ally:    ["{other}, 우리 손잡자! 🤝", "너랑은 잘 맞을 것 같아"],
  threaten:["내 영역에서 나가!", "건드리면 가만 안 둬 😠"],
  rescue:  ["내가 도와줄게!", "이거 먹고 힘내 🍎"],
  rest:    ["잠깐 쉬자… 😮‍💨", "배고파… 사과 없나", "여기 앉아서 숨 좀 돌리자"],
  sleep:   ["이불이 최고야 😴", "잘 자…", "내일도 좋은 하루였으면"],
  eat:     ["냠냠 맛있다 🍔", "따뜻한 라떼 한 잔 ☕", "밥 먹고 힘났다!"],
  work:    ["열심히 일하자 💼", "오늘 손님 많네", "칼퇴까지 화이팅"],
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

/* ══════════════════ 지형 ══════════════════ */
function terrainAt(gx, gy) {
  if (!inBounds(gx, gy)) return "void";
  return MAP[gy].charAt(gx);
}
function terrainInfo(gx, gy) {
  return TERRAINS[terrainAt(gx, gy)] || TERRAINS["."];
}
function isWater(gx, gy) { return terrainAt(gx, gy) === "~"; }
function isRoad(gx, gy) { return terrainAt(gx, gy) === "r" || terrainAt(gx, gy) === "="; }
function districtAt(gx, gy) {
  var t = terrainAt(gx, gy);
  if (t === "~" || t === "i" || t === "=") return "호수";
  if (t === "s") return "호숫가";
  if (gy <= 3) return "북쪽 숲·캠핑장";
  if (gx <= 3) return "서쪽 주거지구";
  if (gx >= 13) return "동쪽 학술지구";
  if (gy >= 13) return "남쪽 주거지구";
  if (t === "p") return "중앙 광장";
  if (gy <= 7) return "북쪽 상업지구";
  return "남쪽 상업지구";
}

/* ── 시간 ─────────────────────────────────────────────────── */
function normalizeClock(c) { return ((c % 1440) + 1440) % 1440; }
function timeLabel(clock) {
  var m = Math.floor(normalizeClock(clock));
  return ("0" + Math.floor(m / 60)).slice(-2) + ":" + ("0" + (m % 60)).slice(-2);
}
function phaseOf(clock) {
  var c = normalizeClock(clock);
  if (c >= 5 * 60 + 30 && c < 8 * 60) return TIME_PHASES.dawn;
  if (c >= 8 * 60 && c < 16 * 60 + 30) return TIME_PHASES.day;
  if (c >= 16 * 60 + 30 && c < 20 * 60) return TIME_PHASES.sunset;
  return TIME_PHASES.night;
}
function isNightTime(clock) {
  var c = normalizeClock(clock);
  return c >= 22 * 60 || c < 5 * 60 + 30;
}
function isWorkHours(clock) {
  var h = normalizeClock(clock) / 60;
  return (h >= 8.5 && h < 12) || (h >= 13.2 && h < 18);
}
function isLunchTime(clock) {
  var h = normalizeClock(clock) / 60;
  return h >= 12 && h < 13.2;
}

/* 태양 위치·그림자 — 렌더러와 테스트가 함께 쓴다 */
function sunAt(clock) {
  var c = normalizeClock(clock);
  var rise = 5 * 60 + 30, set = 19 * 60 + 20;
  var daylight = 0;
  if (c > rise && c < set) daylight = Math.sin(Math.PI * (c - rise) / (set - rise));
  var elevation = Math.max(0, daylight);
  var azimuth = 0;
  if (c > rise && c < set) azimuth = Math.cos(Math.PI * (c - rise) / (set - rise));
  var shadowLen = 0.5 + 1.7 / (0.62 + elevation * 2.1);
  var lampGlow = clamp((0.14 - elevation) / 0.14, 0, 1);
  return {
    clock: c, daylight: daylight, elevation: elevation, azimuth: azimuth,
    shadowLen: shadowLen, shadowDir: -azimuth, lampGlow: lampGlow,
    phase: phaseOf(c).id
  };
}

/* ══════════════════ 도시 만들기 ══════════════════ */
var DEFAULT_BUILDINGS = [
  /* 중앙 — 시청·광장·분수대 */
  ["cityhall", 10, 5], ["fountain", 10, 7],
  ["bench", 9, 7], ["bench", 11, 7], ["bench", 9, 10], ["bench", 11, 10],
  ["signal", 9, 5], ["signal", 7, 9], ["signal", 5, 9], ["signal", 7, 13], ["signal", 9, 13],
  /* 북동 상업지구 */
  ["shop", 6, 9], ["cafe", 5, 10], ["mart", 7, 10], ["shop", 11, 9],
  /* 동쪽 학술지구 */
  ["library", 13, 6], ["lab", 14, 9], ["jail", 14, 6], ["signal", 13, 9],
  /* 동쪽 주거 */
  ["apartment", 14, 14], ["house", 13, 14],
  /* 서쪽·남쪽 주거지구 */
  ["house", 1, 6], ["house", 2, 6], ["house", 1, 7], ["apartment", 2, 10],
  ["house", 1, 11], ["house", 2, 14], ["apartment", 3, 13], ["house", 1, 15],
  ["house", 6, 14], ["house", 7, 14], ["apartment", 10, 14], ["house", 11, 14],
  ["house", 6, 15], ["signal", 3, 9],
  /* 공원·농구장 */
  ["court", 6, 6], ["tree", 5, 5], ["tree", 7, 5], ["tree", 5, 7], ["tree", 7, 7],
  ["gazebo", 13, 1], ["tent", 4, 2], ["fire", 5, 1],
  /* 크고 작은 나무 */
  ["tree", 8, 2], ["tree", 9, 3], ["tree", 13, 5], ["tree", 14, 5],
  ["tree", 13, 10], ["tree", 15, 10], ["tree", 0, 5], ["tree", 3, 5],
  ["tree", 0, 12], ["tree", 4, 9], ["tree", 15, 13], ["tree", 12, 15],
  /* 숲 */
  ["tree", 2, 0], ["tree", 3, 1], ["tree", 4, 0], ["tree", 1, 2], ["tree", 2, 2],
  ["tree", 3, 3], ["tree", 0, 1], ["tree", 5, 0], ["tree", 1, 0], ["tree", 2, 3],
  ["tree", 6, 1], ["tree", 7, 0]
];

/* 가로등 — 큰길을 따라 일정한 간격으로 세운다 */
var LAMP_SPOTS = [
  [2, 7], [6, 7], [14, 7], [10, 9], [6, 5], [9, 11], [13, 11], [1, 5], [15, 5],
  [3, 6], [3, 10], [5, 14], [7, 6], [9, 14], [11, 6], [6, 11], [10, 13], [2, 9]
];
function lampSpots() { return LAMP_SPOTS.slice(); }

function defaultStructures() {
  var list = [];
  DEFAULT_BUILDINGS.forEach(function (b) {
    list.push({ kind: b[0], gx: b[1], gy: b[2] });
  });
  lampSpots().forEach(function (p) { list.push({ kind: "lamp", gx: p[0], gy: p[1] }); });
  return list;
}
function defaultItems() {
  return [
    { id: "i1", kind: "apple", gx: 3, gy: 7 },
    { id: "i2", kind: "ball",  gx: 6, gy: 6 },
    { id: "i3", kind: "coin",  gx: 9, gy: 9 }
  ];
}
function startTiles() {
  return [{ gx: 3, gy: 7 }, { gx: 9, gy: 6 }, { gx: 5, gy: 9 }, { gx: 11, gy: 10 },
          { gx: 2, gy: 8 }, { gx: 10, gy: 11 }, { gx: 4, gy: 13 }, { gx: 13, gy: 8 },
          { gx: 6, gy: 3 }, { gx: 12, gy: 8 }, { gx: 7, gy: 13 }, { gx: 14, gy: 12 }];
}

function createCity(opts) {
  opts = opts || {};
  var rng = makeRng(opts.seed || 20261207);
  var city = {
    version: STATE_VERSION,
    name: CITY_NAME,
    weather: WEATHERS[opts.weather] ? opts.weather : "clear",
    clock: opts.clock != null ? normalizeClock(opts.clock) : 8 * 60 + 40,
    day: 1,
    autoTime: true,
    rules: { mode: "island", theft: false, arson: false, crafting: true },
    tick: 0,
    structures: [],
    items: [],
    citizens: [],
    rumors: [],
    log: [],
    nextId: 1
  };
  defaultStructures().forEach(function (b) {
    city.structures.push({
      id: "s" + (city.nextId++), kind: b.kind, gx: b.gx, gy: b.gy,
      h: STRUCTURE_KINDS[b.kind].h, built: 0, fireTicks: 0
    });
  });
  defaultItems().forEach(function (it) {
    var def = ITEM_KINDS[it.kind];
    city.items.push({ id: it.id, kind: it.kind, gx: it.gx, gy: it.gy,
      name: def.name, emoji: def.emoji, effectText: def.desc, born: 0 });
  });
  city.nextId = Math.max(city.nextId, 40);

  var n = clamp(opts.citizens || 8, MIN_CITIZENS, MAX_CITIZENS);
  for (var i = 0; i < n; i++) city.citizens.push(makeCitizen(i, city, rng));
  addLog(city, "🏙️ " + CITY_NAME + "에 창조주가 강림했다. 256칸의 도시가 살아 움직이기 시작한다.", "✨");
  return city;
}

function homeStructures(city) {
  return city.structures.filter(function (s) {
    return STRUCTURE_KINDS[s.kind] && STRUCTURE_KINDS[s.kind].home;
  });
}
function workStructures(city) {
  return city.structures.filter(function (s) {
    return STRUCTURE_KINDS[s.kind] && STRUCTURE_KINDS[s.kind].work;
  });
}

function makeCitizen(index, city, rng) {
  var tpl = DEFAULT_CITIZENS[index % DEFAULT_CITIZENS.length];
  var starts = startTiles();
  var start = starts[index % starts.length];
  var job = JOBS[index % JOBS.length];
  var homes = homeStructures(city);
  var works = workStructures(city);
  var home = homes.length ? homes[index % homes.length] : null;
  var work = null;
  for (var wi = 0; wi < works.length; wi++) {
    if (works[wi].kind === job.workplace) { work = works[wi]; break; }
  }
  if (!work && works.length) work = works[index % works.length];
  return {
    id: "c" + (index + 1),
    name: tpl.name,
    emoji: tpl.emoji,
    color: tpl.color,
    persona: tpl.persona,
    goal: tpl.goal,
    job: job.label,
    jobKind: job.workplace,
    homeId: home ? home.id : null,
    workId: work ? work.id : null,
    gx: start.gx, gy: start.gy,
    homeGx: home ? home.gx : start.gx, homeGy: home ? home.gy : start.gy,
    energy: 82, credits: 140, joy: 62, hunger: 18,
    inventory: [], memory: [{ tick: 0, text: "도시에 첫 발을 디뎠다" }],
    relations: {}, allies: {},
    action: "idle", say: "", sayAt: -99, mood: "🙂",
    target: null, pending: null, path: null, shelter: 0, jailTicks: 0, thinking: false,
    workDone: 0, sleeping: false, facing: 1, lastSocial: -99, lastPlay: -99,
    stepPhase: 0, restUntil: -1
  };
}

function setCitizenCount(city, n, rng) {
  n = clamp(Math.round(n), MIN_CITIZENS, MAX_CITIZENS);
  rng = rng || makeRng(1234);
  while (city.citizens.length > n) city.citizens.pop();
  while (city.citizens.length < n) {
    var c = makeCitizen(city.citizens.length, city, rng);
    var spot = freeTileNear(city, c, rng) || { gx: 8, gy: 9 };
    c.gx = spot.gx; c.gy = spot.gy;
    if (!c.homeGx) { c.homeGx = spot.gx; c.homeGy = spot.gy; }
    city.citizens.push(c);
    addLog(city, "✨ 새 시민 " + c.emoji + " " + c.name + josa(c.name, "이", "가") +
      " 도시에 도착했다. (" + c.job + ")", "✨");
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
function structureById(city, id) {
  if (!id) return null;
  for (var i = 0; i < city.structures.length; i++) if (city.structures[i].id === id) return city.structures[i];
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
function tileFree(city, gx, gy) {
  if (!inBounds(gx, gy)) return false;
  if (isWater(gx, gy)) return false;
  return !structureAt(city, gx, gy);
}
function tileStandable(city, gx, gy) {
  if (!inBounds(gx, gy)) return false;
  if (!terrainInfo(gx, gy).walk) return false;
  return true;
}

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
function nearestStructure(city, c, kinds) {
  var list = Array.isArray(kinds) ? kinds : [kinds];
  var best = null, bestD = 999;
  for (var i = 0; i < city.structures.length; i++) {
    var s = city.structures[i];
    if (list.indexOf(s.kind) < 0) continue;
    if (isWater(s.gx, s.gy)) continue;
    var d = dist(c, s);
    if (d < bestD) { bestD = d; best = s; }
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
  for (var r = 1; r <= 4; r++) {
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
  for (var i = 0; i < 40; i++) {
    var gx = randInt(rng, GRID), gy = randInt(rng, GRID);
    if (tileFree(city, gx, gy) && terrainInfo(gx, gy).walk) return { gx: gx, gy: gy };
  }
  return { gx: 8, gy: 9 };
}

/* ══════════════════ 길찾기 (BFS) ══════════════════ */
function canWalk(city, gx, gy, target) {
  if (!tileStandable(city, gx, gy)) return false;
  var s = structureAt(city, gx, gy);
  if (!s) return true;
  if (target && target.gx === gx && target.gy === gy) {
    var k = STRUCTURE_KINDS[s.kind];
    return !!(k && (k.indoor || k.leisure || k.home || k.work));
  }
  return false;
}

function findPath(city, from, to) {
  if (!from || !to) return null;
  if (from.gx === to.gx && from.gy === to.gy) return [];
  if (!inBounds(to.gx, to.gy)) return null;
  var W = GRID, N = W * W;
  var prev = new Array(N);
  var seen = new Array(N);
  for (var i = 0; i < N; i++) { prev[i] = -1; seen[i] = false; }
  var start = from.gy * W + from.gx;
  var goal = to.gy * W + to.gx;
  var queue = [start];
  seen[start] = true;
  var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  var head = 0;
  while (head < queue.length) {
    var cur = queue[head++];
    if (cur === goal) break;
    var cx = cur % W, cy = (cur - cx) / W;
    for (var d = 0; d < 4; d++) {
      var nx = cx + dirs[d][0], ny = cy + dirs[d][1];
      if (!inBounds(nx, ny)) continue;
      var ni = ny * W + nx;
      if (seen[ni]) continue;
      if (!canWalk(city, nx, ny, to)) continue;
      seen[ni] = true;
      prev[ni] = cur;
      queue.push(ni);
    }
  }
  if (!seen[goal] && goal !== start) return null;
  var path = [];
  var node = goal;
  while (node !== start && node >= 0) {
    var x = node % W, y = (node - x) / W;
    path.push({ gx: x, gy: y });
    node = prev[node];
  }
  path.reverse();
  return path;
}

function ensurePath(c, city) {
  if (!c.target) { c.path = null; return; }
  if (c.path && c.path.length && sameTile(c.path[c.path.length - 1], c.target)) return;
  c.path = findPath(city, c, c.target);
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
  if (isWater(gx, gy)) return { ok: false, reason: "호수 위에는 떨어뜨릴 수 없어요" };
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
  if (isWater(gx, gy)) return { ok: false, reason: "호수 위에는 지을 수 없어요" };
  if (structureAt(city, gx, gy)) return { ok: false, reason: "그 칸에는 이미 건물이 있어요" };
  for (var i = city.items.length - 1; i >= 0; i--) {
    if (city.items[i].gx === gx && city.items[i].gy === gy) city.items.splice(i, 1);
  }
  var s = { id: "s" + (city.nextId++), kind: kind, gx: gx, gy: gy,
            h: STRUCTURE_KINDS[kind].h, built: city.tick, fireTicks: 0 };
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
  var w = WEATHERS[weatherId] || WEATHERS.clear;
  var base = w.energy || 0.7;
  var drain = rules.mode === "city" ? base * 1.25 : base * 0.42;
  if (citizen && citizen.shelter > 0) drain -= 0.7;
  if (citizen && citizen.sleeping) drain -= 0.9;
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
  if (out.energy >= 20) citizen.hunger = clamp(citizen.hunger - 12, 0, 100);
  return out;
}

/* ══════════════════ AI(LLM) 연동 ══════════════════ */
function describeNearby(city, c, radius) {
  radius = radius || 3;
  var buildings = [], items = [], people = [];
  for (var i = 0; i < city.structures.length; i++) {
    var s = city.structures[i];
    if (dist(c, s) <= radius) {
      buildings.push(STRUCTURE_KINDS[s.kind].name + "(" + s.gx + "," + s.gy + ")");
    }
  }
  for (var j = 0; j < city.items.length; j++) {
    var it = city.items[j];
    if (dist(c, it) <= radius) items.push(it.name + "(" + it.gx + "," + it.gy + ")");
  }
  for (var k = 0; k < city.citizens.length; k++) {
    var o = city.citizens[k];
    if (o.id !== c.id && dist(c, o) <= radius) people.push(o.name + "(" + o.gx + "," + o.gy + ")");
  }
  return { buildings: buildings, items: items, people: people };
}

function buildAiPrompt(c, city) {
  var w = WEATHERS[city.weather] || WEATHERS.clear;
  var ph = phaseOf(city.clock);
  var near = describeNearby(city, c, 3);
  var system = [
    "너는 'AI 창조주 도시'라는 16×16 샌드박스 도시에 사는 AI 시민 '" + c.name + "'(" + c.emoji + ")이야.",
    "성격: " + c.persona + ". 목표: " + c.goal + ". 직업: " + c.job + ".",
    "창조주(사용자)가 날씨·시간·물건·건물·규칙을 바꾸면 너는 그에 맞게 자유롭게 행동해.",
    "지금은 " + ph.label + "(" + timeLabel(city.clock) + ")이고 날씨는 " + w.label + "야.",
    "현재 구역: " + districtAt(c.gx, c.gy) + ". 도시 규칙은 '" +
      (city.rules.mode === "city" ? "생존 경쟁 도시" : "자유 놀이 섬") + "'야.",
    "도둑질 " + (city.rules.theft ? "허용" : "금지") + ", 방화 " + (city.rules.arson ? "허용" : "금지") +
      ", 제작·거래 " + (city.rules.crafting ? "허용" : "금지") + ".",
    "행동은 반드시 아래 JSON 하나만 출력해. 설명·인사말·코드블록 없이 JSON만.",
    '{"action":"wander|pickup|play|build|trade|talk|steal|ally|threaten|rescue|rest|enter|complain|praise|dance|guard|work|eat|sleep|gossip",',
    '"target":{"gx":0-15,"gy":0-15} 또는 null,',
    '"say":"지금 하고 싶은 말 한마디(한국어, 40자 이내)",',
    '"memo":"기억에 남길 한 줄(한국어, 40자 이내)"}',
    "좌표는 0~15이고, 도시는 16×16이야. 말투는 성격에 맞게 짧고 생생하게."
  ].join("\n");

  var state = {
    나: { 이름: c.name, 성격: c.persona, 목표: c.goal, 직업: c.job,
          위치: { gx: c.gx, gy: c.gy }, 구역: districtAt(c.gx, c.gy),
          에너지: Math.round(c.energy), 배고픔: Math.round(c.hunger), 크레딧: c.credits,
          기분: Math.round(c.joy), 소지품: c.inventory.map(function (x) { return x.name; }) },
    도시: { 날씨: w.label, 시간: timeLabel(city.clock), 시간대: ph.label, 날짜: city.day + "일차",
            규칙: city.rules, 인구: city.citizens.length },
    주변: near,
    이웃: city.citizens.filter(function (o) { return o.id !== c.id; }).map(function (o) {
      return { 이름: o.name, 직업: o.job, 위치: { gx: o.gx, gy: o.gy },
               에너지: Math.round(o.energy), 크레딧: o.credits,
               관계: c.relations[o.id] || 0, 동맹: !!c.allies[o.id] };
    }),
    소문: city.rumors.slice(-3).map(function (r) {
      var about = findCitizen(city, r.about);
      return (about ? about.name : "누군가") + "에 대한 " + (r.positive ? "좋은" : "안 좋은") + " 소문";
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

  var home = structureById(city, c.homeId) || nearestStructure(city, c, ["house", "apartment", "tent"]);
  var work = structureById(city, c.workId) || nearestStructure(city, c, ["shop", "cafe", "mart", "library", "lab", "cityhall"]);

  /* 0) 밤 → 집에서 잠 */
  if (isNightTime(city.clock) || c.energy < 26) {
    if (home) {
      return { action: "sleep", target: { gx: home.gx, gy: home.gy },
               say: rng() < 0.35 ? pick(rng, LINES.sleep) : "",
               memo: "집으로 돌아가 잠자리에 들었다" };
    }
  }

  /* 1) 배고픔 → 카페·편의점(크레딧) 또는 집밥 */
  if (c.hunger >= 58) {
    var eatery = nearestStructure(city, c, ["cafe", "mart"]);
    if (eatery && c.credits >= 25) {
      return { action: "eat", target: { gx: eatery.gx, gy: eatery.gy },
               say: pick(rng, LINES.eat), memo: STRUCTURE_KINDS[eatery.kind].name + "에서 식사했다" };
    }
    if (home) {
      return { action: "eat", target: { gx: home.gx, gy: home.gy },
               say: "집밥이 최고야 🍚", memo: "집에서 간단히 먹었다" };
    }
  }

  /* 2) 비·눈·안개를 피해 실내로 */
  if (w.shelter > 0.25 && rng() < w.shelter * 0.75) {
    var shelter = nearestStructure(city, c, ["cafe", "library", "mart", "cityhall", "house", "apartment"]);
    if (shelter) {
      return { action: "enter", target: { gx: shelter.gx, gy: shelter.gy },
               say: pick(rng, LINES[city.weather] || LINES.clear),
               memo: "날씨를 피해 " + STRUCTURE_KINDS[shelter.kind].name + " 안으로 들어갔다" };
    }
  }

  /* 3) 일과 — 오전·오후 근무 */
  if (isWorkHours(city.clock) && work && c.workDone < 6 && c.energy > 22) {
    return { action: "work", target: { gx: work.gx, gy: work.gy },
             say: rng() < 0.3 ? pick(rng, LINES.work) : "",
             memo: STRUCTURE_KINDS[work.kind].name + "에서 일했다 (" + c.job + ")" };
  }

  /* 4) 점심시간 → 식사 */
  if (isLunchTime(city.clock) && c.hunger > 24) {
    var lunch = nearestStructure(city, c, ["cafe", "mart"]);
    if (lunch && c.credits >= 25) {
      return { action: "eat", target: { gx: lunch.gx, gy: lunch.gy },
               say: pick(rng, LINES.eat), memo: "점심시간에 " + STRUCTURE_KINDS[lunch.kind].name + "에서 먹었다" };
    }
  }

  /* 5) 생존 경쟁 도시에서 도둑질 */
  if (rules.mode === "city" && rules.theft && c.credits < 90 && rng() < 0.4) {
    var victim = pickVictim(city, c);
    if (victim) {
      return { action: "steal", target: { gx: victim.gx, gy: victim.gy }, victimId: victim.id,
               say: pick(rng, LINES.steal), memo: victim.name + "의 크레딧을 노렸다" };
    }
  }

  /* 6) 저녁·여가 → 공원·농구장·광장·정자 */
  var leisureTime = !isWorkHours(city.clock) && !isNightTime(city.clock);
  if (leisureTime && c.joy < 82 && rng() < 0.55) {
    var spot = nearestStructure(city, c, ["court", "bench", "fountain", "gazebo"]);
    if (spot) {
      return { action: "play", target: { gx: spot.gx, gy: spot.gy },
               say: rng() < 0.4 ? "여기서 한판!" : "",
               memo: STRUCTURE_KINDS[spot.kind].name + "에서 여가를 즐겼다" };
    }
  }

  /* 7) 가까운 물건 줍기 */
  var item = nearestItem(city, c, ["apple", "coin", "box", "ember", "custom"]);
  var justMissed = c.pickupMiss !== undefined && city.tick - c.pickupMiss < 8;
  if (item && !justMissed && c.inventory.length < 5 && rng() < 0.55) {
    return { action: "pickup", target: { gx: item.gx, gy: item.gy }, itemId: item.id,
             say: pick(rng, LINES.pickup).replace("{item}", item.emoji + " " + item.name),
             memo: item.name + " 주우러 갔다" };
  }

  /* 8) 이웃과 어울리기 · 소문 */
  var mate = nearestCitizen(city, c);
  if (mate && rng() < 0.5 && (c.lastSocial === undefined || city.tick - c.lastSocial > 3)) {
    c.lastSocial = city.tick;
    var rel = c.relations[mate.id] || 0;
    if (rel >= 55 && !c.allies[mate.id] && rng() < 0.35) {
      return { action: "ally", target: { gx: mate.gx, gy: mate.gy }, mateId: mate.id,
               say: pick(rng, LINES.ally).replace("{other}", mate.name),
               memo: mate.name + "와 동맹을 맺었다" };
    }
    if (rel < -40 && rng() < 0.5) {
      return { action: "threaten", target: { gx: mate.gx, gy: mate.gy }, mateId: mate.id,
               say: pick(rng, LINES.threaten), memo: mate.name + "와 크게 다퉜다" };
    }
    if (rng() < 0.3) {
      return { action: "gossip", target: { gx: mate.gx, gy: mate.gy }, mateId: mate.id,
               say: pick(rng, LINES.gossip).replace("{other}", mate.name).replace("{about}", "누군가"),
               memo: mate.name + "와 소문을 주고받았다" };
    }
    if (rules.crafting && rng() < 0.25 && c.inventory.length) {
      return { action: "trade", target: { gx: mate.gx, gy: mate.gy }, mateId: mate.id,
               say: pick(rng, LINES.trade).replace("{other}", mate.name),
               memo: mate.name + "와 거래했다" };
    }
    return { action: "talk", target: { gx: mate.gx, gy: mate.gy }, mateId: mate.id,
             say: pick(rng, LINES.talk).replace("{other}", mate.name),
             memo: mate.name + "와 이야기를 나눴다" };
  }

  /* 9) 건설 (제작 허용일 때) */
  if (rules.crafting && c.credits >= 90 && rng() < 0.18 && city.structures.length < 110) {
    var spot2 = freeTileNear(city, c, rng);
    if (spot2) {
      var kind = pick(rng, ["house", "tree", "bench", "lamp", "shop"]);
      if (kind === "shop" && c.credits < 90) kind = "tree";
      return { action: "build", target: spot2, buildKind: kind,
               say: pick(rng, LINES.build).replace("{name}", STRUCTURE_KINDS[kind].name),
               memo: STRUCTURE_KINDS[kind].name + " 건설" };
    }
  }

  /* 10) 무지개엔 춤 */
  if (city.weather === "rainbow" && rng() < 0.7) {
    return { action: "dance", target: null, say: pick(rng, LINES.dance), memo: "무지개 아래에서 춤을 췄다" };
  }

  /* 11) 배회 — 광장·공원 쪽으로 */
  var wanderTo = rng() < 0.45
    ? (nearestStructure(city, c, ["fountain", "bench", "gazebo"]) || randomTile(city, rng))
    : randomTile(city, rng);
  var dest = { gx: wanderTo.gx, gy: wanderTo.gy };
  if (structureAt(city, dest.gx, dest.gy)) {
    var nearFree = freeTileNear(city, { gx: dest.gx, gy: dest.gy }, rng);
    if (nearFree) dest = nearFree;
  }
  return { action: "wander", target: dest,
           say: rng() < 0.28 ? pick(rng, LINES[phaseOf(city.clock).id] || LINES.clear) : "", memo: "" };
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
  c.path = null;
  if (a.say) { c.say = a.say; c.sayAt = city.tick; }
  if (a.target && inBounds(a.target.gx, a.target.gy)) c.target = { gx: a.target.gx, gy: a.target.gy };
  else c.target = null;
}

function remember(c, city, text) {
  if (!text) return;
  var last = c.memory[c.memory.length - 1];
  if (last && last.text === text) return;
  c.memory.push({ tick: city.tick, text: text });
  if (c.memory.length > 16) c.memory = c.memory.slice(-16);
}
function relate(a, b, delta) {
  if (!a || !b) return;
  a.relations[b.id] = clamp((a.relations[b.id] || 0) + delta, -100, 100);
}

/* 소문 — 한 사람이 다른 사람에 대해 말하고, 듣는 사람의 호감도가 흔들린다 */
function spreadRumor(city, speaker, listener, rng) {
  var others = city.citizens.filter(function (o) {
    return o.id !== speaker.id && o.id !== listener.id;
  });
  if (!others.length) return null;
  var about = pick(rng, others);
  var positive = (speaker.relations[about.id] || 0) >= 15;
  var rumor = { about: about.id, by: speaker.id, positive: positive, t: city.tick };
  city.rumors.push(rumor);
  if (city.rumors.length > 30) city.rumors.shift();
  relate(listener, about, positive ? 4 : -5);
  relate(speaker, about, positive ? 2 : -2);
  return rumor;
}

/* ══════════════════ 행동 실행 ══════════════════ */
function resolveAction(c, city, rng) {
  var a = c.pending;
  if (!a) return [];
  var out = [];
  c.pending = null;
  c.action = "idle";
  c.path = null;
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
          var gift = placeStructure(city, res.gift, c.gx, c.gy, c.name);
          if (!gift.ok && inBounds(c.gx + 1, c.gy)) placeStructure(city, res.gift, c.gx + 1, c.gy, c.name);
        }
      } else {
        say = "어? 없어졌네…";
        c.pickupMiss = city.tick;
      }
      break;
    }
    case "play": {
      c.joy = clamp(c.joy + 14, 0, 100);
      c.energy = Math.max(0, Math.round((c.energy - 2.5) * 10) / 10);
      c.hunger = clamp(c.hunger + 4, 0, 100);
      c.mood = "🤩";
      out.push(ev("🏀", c.name + " · " + districtAt(c.gx, c.gy) + "에서 여가 (기분 +14)"));
      if (rng() < 0.3) out.push(ev("✨", c.name + " · 멋진 슛 성공!"));
      break;
    }
    case "work": {
      var here = structureAt(city, c.gx, c.gy);
      if (here && STRUCTURE_KINDS[here.kind].work) {
        var pay = STRUCTURE_KINDS[here.kind].work + Math.floor(rng() * 5);
        if (city.rules.mode === "island") pay = Math.round(pay * 0.6);
        c.credits += pay;
        c.workDone++;
        c.energy = Math.max(0, Math.round((c.energy - 4) * 10) / 10);
        c.hunger = clamp(c.hunger + 6, 0, 100);
        c.joy = clamp(c.joy + 2, 0, 100);
        c.mood = "💼";
        if (c.workDone === 1 || c.workDone === 6) {
          out.push(ev("💼", c.name + " · " + STRUCTURE_KINDS[here.kind].name + "에서 일 시작 (+" + pay + " 크레딧)"));
        }
        say = say || "오늘도 열심히!";
      } else {
        say = "일할 곳이 없네…";
      }
      break;
    }
    case "eat": {
      var place = structureAt(city, c.gx, c.gy);
      var isEatery = place && STRUCTURE_KINDS[place.kind].food;
      if (isEatery && c.credits >= 25) {
        c.credits -= 25;
        c.hunger = 0;
        c.energy = clamp(c.energy + 34, 0, 100);
        c.joy = clamp(c.joy + 6, 0, 100);
        c.mood = "😋";
        out.push(ev("🍔", c.name + " · " + STRUCTURE_KINDS[place.kind].name + "에서 식사 (크레딧 -25 / 에너지 +34)"));
      } else {
        c.hunger = 12;
        c.energy = clamp(c.energy + 20, 0, 100);
        c.mood = "😌";
        out.push(ev("🍚", c.name + " · 집에서 식사 (에너지 +20)"));
      }
      break;
    }
    case "sleep": {
      c.sleeping = true;
      c.mood = "😴";
      c.energy = clamp(c.energy + 6, 0, 100);
      out.push(ev("😴", c.name + " · " + districtAt(c.gx, c.gy) + "의 집에서 잠들었다"));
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
      c.shelter = 4;
      c.energy = clamp(c.energy + 3, 0, 100);
      c.mood = "🏠";
      out.push(ev("🏠", c.name + " · 건물 안으로 대피"));
      break;
    }
    case "rest": {
      c.energy = clamp(c.energy + 8, 0, 100);
      c.mood = "😌";
      out.push(ev("💤", c.name + " · 잠깐 휴식 (에너지 +8)"));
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
        relate(c, fr, 5); relate(fr, c, 5);
        fr.say = pick(rng, LINES.talk).replace("{other}", c.name);
        fr.sayAt = city.tick;
        out.push(ev("💬", c.name + " ↔ " + fr.name + " · 수다 한 판 (호감 +5)"));
      }
      break;
    }
    case "gossip": {
      var listen = findCitizen(city, a.mateId) || nearestCitizen(city, c);
      if (listen) {
        var rumor = spreadRumor(city, c, listen, rng);
        relate(c, listen, 3); relate(listen, c, 3);
        listen.say = "그래? 몰랐어 😮"; listen.sayAt = city.tick;
        if (rumor) {
          var about = findCitizen(city, rumor.about);
          out.push(ev("🗣️", c.name + " → " + listen.name + " · " +
            (about ? about.name : "누군가") + "에 대한 " + (rumor.positive ? "좋은" : "안 좋은") + " 소문"));
        }
      }
      break;
    }
    case "steal": {
      var victim = findCitizen(city, a.victimId);
      if (victim && victim.credits > 0) {
        var nearJail = nearestStructure(city, c, ["jail"]);
        var caught = rng() < (nearJail && dist(c, nearJail) <= 2 ? 0.6 : 0.32);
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
        relate(c, ally, 15); relate(ally, c, 15);
        c.allies[ally.id] = true; ally.allies[c.id] = true;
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
        out.push(ev("😠", c.name + " → " + target.name + " · 언쟁 (호감 -15)"));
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
    c.sleeping = false;
    if (c.jailTicks === 0) out.push(ev("🔓", c.name + " · 감옥에서 석방"));
    return out;
  }

  /* 잠자는 중 */
  if (c.sleeping) {
    c.action = "sleep";
    c.energy = clamp(c.energy + 2.2, 0, 100);
    c.hunger = clamp(c.hunger + 0.5, 0, 100);
    c.mood = "😴";
    if (!isNightTime(city.clock) && c.energy > 45) {
      c.sleeping = false;
      c.workDone = 0;
      out.push(ev("🌅", c.name + " · 잠에서 깨어났다"));
    }
    return out;
  }

  /* 에너지·배고픔 소모 */
  var drain = energyDrainPerTick(city.rules, city.weather, c);
  if (drain > 0) {
    c.energy = Math.max(0, Math.round((c.energy - drain) * 10) / 10);
    if (c.energy <= 0) {
      if (city.rules.mode === "city") {
        c.energy = 20;
        c.credits = Math.max(0, c.credits - 30);
        c.gx = c.homeGx; c.gy = c.homeGy;
        c.pending = null; c.target = null; c.path = null;
        out.push(ev("💀", c.name + " · 탈락 위기! 크레딧 -30, 집으로 귀환"));
      } else {
        c.energy = 15;
        out.push(ev("😵", c.name + " · 기절했다가 정신을 차림"));
      }
    }
  }
  c.hunger = clamp(c.hunger + 0.9, 0, 100);
  if (c.shelter > 0) c.shelter--;

  /* 동맹의 도움 — 위기 때 크레딧을 빌린다 */
  if (c.credits < 12 && rng() < 0.3) {
    for (var ai = 0; ai < city.citizens.length; ai++) {
      var ally = city.citizens[ai];
      if (ally.id !== c.id && c.allies[ally.id] && ally.credits > 60) {
        ally.credits -= 30;
        c.credits += 30;
        c.say = "동맹 덕분에 살았어 🙏"; c.sayAt = city.tick;
        out.push(ev("🤝", ally.name + " → " + c.name + " · 동맹이 크레딧 30을 빌려줬다"));
        break;
      }
    }
  }

  /* 할 일 정하기 */
  if (!c.pending) {
    var decided = decideDemoAction(c, city, rng);
    queueAction(city, c, decided);
  }

  /* 목표가 없으면 그 자리에서 실행 */
  if (!c.target) {
    return out.concat(resolveAction(c, city, rng));
  }

  /* 길을 따라 한 칸 이동 */
  ensurePath(c, city);
  if (c.path && c.path.length) {
    var next = c.path.shift();
    if (tileStandable(city, next.gx, next.gy)) {
      c.facing = next.gx !== c.gx ? (next.gx > c.gx ? 1 : -1) : c.facing;
      c.gx = next.gx; c.gy = next.gy;
      c.stepPhase += 1;
    } else {
      c.path = null;
    }
  } else if (!sameTile(c, c.target)) {
    /* 길이 없으면 목표를 버리고 주변을 배회한다 */
    var alt = freeTileNear(city, c, rng);
    if (alt) { c.target = alt; c.path = null; }
    else { c.target = null; }
  }

  if (sameTile(c, c.target)) {
    c.target = null;
    c.path = null;
    out = out.concat(resolveAction(c, city, rng));
  }
  return out;
}

/* ══════════════════ 도시 한 틱 ══════════════════ */
function stepCity(city, rng) {
  rng = rng || makeRng((city.tick || 0) * 7919 + 17);
  city.tick = (city.tick || 0) + 1;

  var events = [];

  /* 시간 진행 */
  if (city.autoTime !== false) {
    var beforePhase = phaseOf(city.clock).id;
    city.clock = normalizeClock(city.clock + MINUTES_PER_TICK);
    var afterPhase = phaseOf(city.clock).id;
    if (city.clock < MINUTES_PER_TICK) {
      city.day++;
      city.citizens.forEach(function (p) { p.workDone = 0; });
      addLog(city, city.day + "일차 아침이 밝았다.", "🌅");
    }
    if (beforePhase !== afterPhase) {
      var ph = phaseOf(city.clock);
      addLog(city, ph.icon + " 시간이 흘러 " + ph.label + "이 되었다. " + ph.tip, ph.icon);
      if (afterPhase === "night") {
        city.citizens.forEach(function (p) {
          if (rng() < 0.6) { p.say = pick(rng, LINES.night); p.sayAt = city.tick; }
        });
      }
    }
  }

  for (var i = 0; i < city.citizens.length; i++) {
    events = events.concat(stepCitizen(city.citizens[i], city, rng));
  }
  events = events.concat(tickFires(city, rng));
  for (var k = 0; k < city.citizens.length; k++) {
    var c = city.citizens[k];
    if (c.memory.length > 16) c.memory = c.memory.slice(-16);
    if (c.say && city.tick - c.sayAt > 6) c.say = "";
  }
  if (city.rumors.length > 30) city.rumors = city.rumors.slice(-30);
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
        if (o === s || o.kind === "fire") continue;
        if (dist(s, o) === 1 && o.kind !== "bench" && o.kind !== "lamp" && o.kind !== "signal") { nbr = j; break; }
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

/* ══════════════════ 날씨·시간·계시 반응 ══════════════════ */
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

function setTimeOfDay(city, phaseId, rng) {
  if (!TIME_PHASES[phaseId]) return { ok: false, reason: "그런 시간대는 없어요" };
  rng = rng || makeRng(41);
  var ph = TIME_PHASES[phaseId];
  city.clock = ph.clock;
  addLog(city, ph.icon + " 창조주가 시간을 바꿨다: " + ph.label + " (" + timeLabel(ph.clock) + ")", ph.icon);
  var reactions = [];
  for (var i = 0; i < city.citizens.length; i++) {
    var c = city.citizens[i];
    c.say = pick(rng, LINES[phaseId] || LINES.clear);
    c.sayAt = city.tick;
    if (phaseId === "night" && !c.sleeping) c.target = null;
    if (phaseId !== "night" && c.sleeping) c.sleeping = false;
    reactions.push({ id: c.id, say: c.say });
  }
  return { ok: true, phase: phaseId, clock: city.clock, reactions: reactions, tip: ph.tip };
}

function setAutoTime(city, on) {
  city.autoTime = !!on;
  addLog(city, city.autoTime ? "🕒 시간이 다시 흐르기 시작했다." : "⏸️ 시간이 멈췄다. 창조주가 시간대를 고른다.", "🕒");
  return city.autoTime;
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
    else if (/사과|먹어|배고|간식|식사/.test(text)) cmd = { action: "eat" };
    else if (/집|지어|건설|세워/.test(text)) cmd = { action: "build" };
    else if (/자|잠|쉬어/.test(text)) cmd = { action: "sleep" };
    else if (/싸워|공격|혼내|위협/.test(text)) cmd = { action: "threaten" };
    else if (/화해|친해|손잡|동맹/.test(text)) cmd = { action: "ally" };
    else if (/일해|일하|출근/.test(text)) cmd = { action: "work" };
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
    clock: Math.round(city.clock),
    day: city.day,
    autoTime: city.autoTime !== false,
    rules: city.rules,
    tick: city.tick,
    structures: city.structures,
    items: city.items,
    citizens: city.citizens.map(function (c) {
      return {
        id: c.id, name: c.name, emoji: c.emoji, color: c.color, persona: c.persona, goal: c.goal,
        job: c.job, jobKind: c.jobKind, homeId: c.homeId, workId: c.workId,
        gx: c.gx, gy: c.gy, homeGx: c.homeGx, homeGy: c.homeGy,
        energy: c.energy, credits: c.credits, joy: c.joy, hunger: c.hunger,
        inventory: c.inventory, memory: c.memory, relations: c.relations, allies: c.allies,
        workDone: c.workDone
      };
    }),
    rumors: city.rumors,
    log: city.log.slice(-60),
    nextId: city.nextId
  });
}

function importState(json) {
  var raw;
  try { raw = typeof json === "string" ? JSON.parse(json) : json; } catch (e) { return null; }
  if (!raw || raw.version !== STATE_VERSION) return null;
  if (!Array.isArray(raw.citizens) || raw.citizens.length < MIN_CITIZENS) return null;
  if (!Array.isArray(raw.structures) || !WEATHERS[raw.weather]) return null;
  var city = {
    version: STATE_VERSION,
    name: raw.name || CITY_NAME,
    weather: raw.weather,
    clock: normalizeClock(raw.clock != null ? raw.clock : 8 * 60),
    day: raw.day || 1,
    autoTime: raw.autoTime !== false,
    rules: raw.rules || { mode: "island", theft: false, arson: false, crafting: true },
    tick: raw.tick || 0,
    structures: raw.structures,
    items: raw.items || [],
    citizens: raw.citizens.map(function (c) {
      return {
        id: c.id, name: c.name, emoji: c.emoji, color: c.color, persona: c.persona, goal: c.goal,
        job: c.job || "시민", jobKind: c.jobKind || "shop", homeId: c.homeId || null, workId: c.workId || null,
        gx: clamp(c.gx | 0, 0, GRID - 1), gy: clamp(c.gy | 0, 0, GRID - 1),
        homeGx: clamp(c.homeGx | 0, 0, GRID - 1), homeGy: clamp(c.homeGy | 0, 0, GRID - 1),
        energy: clamp(+c.energy || 0, 0, 100), credits: Math.max(0, +c.credits || 0),
        joy: clamp(+c.joy || 0, 0, 100), hunger: clamp(+c.hunger || 0, 0, 100),
        inventory: Array.isArray(c.inventory) ? c.inventory : [],
        memory: Array.isArray(c.memory) ? c.memory : [],
        relations: c.relations || {}, allies: c.allies || {},
        workDone: +c.workDone || 0,
        action: "idle", say: "", sayAt: -99, mood: "🙂", target: null, pending: null, path: null,
        shelter: 0, jailTicks: 0, thinking: false, sleeping: false, facing: 1,
        lastSocial: -99, lastPlay: -99, stepPhase: 0, restUntil: -1
      };
    }),
    rumors: Array.isArray(raw.rumors) ? raw.rumors : [],
    log: Array.isArray(raw.log) ? raw.log : [],
    nextId: raw.nextId || 1
  };
  return city;
}

/* @@CITY_CORE_END@@ */
