/* ══════════════════════════════════════════════════════════════
   🏝️ AI 무인도 문명 관찰기 · 핵심 엔진 (DOM 없음 — node 테스트에서 그대로 실행)
   16×16 텅 빈 무인도 · 시행착오로 기술을 터득하는 AI 시민
   · 재료 채집 → 실험(실패/성공) → 발명·건축·놀이 → 지식 전파
   · 시민마다 개별 AI 두뇌(데모 / 제공사별 API)를 가질 수 있다
   ══════════════════════════════════════════════════════════════ */
/* @@ISLAND_CORE_START@@ */

var GRID = 16;
var TILE_W = 52;
var TILE_H = 40;
var STATE_VERSION = 1;
var ISLAND_NAME = "무명도";
var MAX_LOG = 320;
var MIN_CITIZENS = 3;
var MAX_CITIZENS = 8;
var MINUTES_PER_TICK = 6;

/* ── 16×16 무인도 지형도 ──────────────────────────────────────
   ~ 깊은 바다   w 얕은 바다·파도   s 하얀 모래사장
   . 초원       , 들꽃 초원        h 언덕
   r 바위 지대   o 담수 연못                                  */
var ISLAND_MAP = [
  "~~~~~~wwww~~~~~~",
  "~~~wwssssssww~~~",
  "~~wssss,,....ssw",
  "~wss..,,......s~",
  "~wss.,,,,..hh..~",
  "~ws...hhh....h.~",
  "~ws..hhhh..rr..~",
  "~ws...hh...rrr.~",
  "~ws..o.o...rr..~",
  "~wss.o..o..hh.~~",
  "~ws...o...hhh..~",
  "~wss......hh..s~",
  "~~wsss........s~",
  "~~~wwssssssssww~",
  "~~~~wwssssssww~~",
  "~~~~~~wwww~~~~~~"
];

var TERRAINS = {
  "~": { id: "sea",     name: "깊은 바다",  walk: false, water: true },
  "w": { id: "shallow", name: "얕은 바다",  walk: false, water: true },
  "s": { id: "sand",    name: "모래사장",   walk: true },
  ".": { id: "grass",   name: "초원",       walk: true },
  ",": { id: "meadow",  name: "들꽃 초원",  walk: true },
  "h": { id: "hill",    name: "언덕",       walk: true },
  "r": { id: "rock",    name: "바위 지대",  walk: true },
  "o": { id: "pond",    name: "담수 연못",  walk: false, water: true, fresh: true }
};

/* ── 시간대 ───────────────────────────────────────────────── */
var TIME_PHASES = {
  dawn:   { id: "dawn",   label: "아침", icon: "🌅", clock: 6 * 60 + 20,
            tip: "바다 안개가 걷히고 첫 햇살이 섬에 닿습니다." },
  day:    { id: "day",    label: "낮",   icon: "☀️", clock: 12 * 60 + 30,
            tip: "햇빛이 선명해 AI들이 바쁘게 움직입니다." },
  sunset: { id: "sunset", label: "노을", icon: "🌇", clock: 18 * 60 + 10,
            tip: "바다가 주황빛으로 물들고 그림자가 길어집니다." },
  night:  { id: "night",  label: "밤",   icon: "🌙", clock: 22 * 60,
            tip: "모닥불과 횃불 불빛, 달빛이 파도에 반짝입니다." }
};
var TIME_ORDER = ["dawn", "day", "sunset", "night"];

/* ── 날씨 ─────────────────────────────────────────────────── */
var WEATHERS = {
  clear:   { id: "clear",   label: "맑음",   icon: "☀️", energy: 0.55, shelter: 0.02, social: 1.00,
             tip: "탐험과 실험을 하기 좋은 맑은 날입니다." },
  rain:    { id: "rain",    label: "폭우",   icon: "🌧️", energy: 1.15, shelter: 0.72, social: 0.55,
             tip: "폭우가 쏟아집니다. AI들이 처마·오두막을 찾고 빗물을 받아 둡니다." },
  typhoon: { id: "typhoon", label: "태풍",   icon: "⛈️", energy: 1.65, shelter: 0.90, social: 0.30,
             tip: "태풍이 몰아칩니다! 번개가 치고 파도가 하얗게 부서집니다." },
  rainbow: { id: "rainbow", label: "무지개", icon: "🌈", energy: 0.35, shelter: 0.01, social: 1.45,
             tip: "비 갠 하늘에 무지개가 떴습니다. AI들이 신나서 놀기 시작합니다." }
};
var WEATHER_ORDER = ["clear", "rain", "typhoon", "rainbow"];

/* ── 창조주가 내려줄 수 있는 재료 ─────────────────────────── */
var MATERIALS = {
  log:   { id: "log",   name: "통나무",   emoji: "🪵", trait: "단단하고 길다 · 나무의 기본" },
  stone: { id: "stone", name: "돌",       emoji: "🪨", trait: "무겁고 각지다 · 부딪히면 날카롭다" },
  vine:  { id: "vine",  name: "덩굴",     emoji: "🌿", trait: "길고 질기다 · 묶을 수 있다" },
  flint: { id: "flint", name: "부싯돌",   emoji: "🔥", trait: "부딪히면 불티가 튄다" },
  fruit: { id: "fruit", name: "열매",     emoji: "🍎", trait: "달고 물기가 많다 · 먹을 수 있다" },
  ball:  { id: "ball",  name: "둥근 공",  emoji: "🏀", trait: "동그랗고 튄다 · 굴러간다" },
  iron:  { id: "iron",  name: "철광석",   emoji: "⚙️", trait: "무겁고 검푸르다 · 단단하다" }
};
var MATERIAL_ORDER = ["log", "stone", "vine", "flint", "fruit", "ball", "iron"];

/* ── 자연 지형지물 (건물 아님) ───────────────────────────── */
var NATURE_KINDS = {
  palm:     { id: "palm",     name: "야자수",   emoji: "🌴", yield: "log",
              desc: "야자 열매와 통나무를 준다." },
  boulder:  { id: "boulder",  name: "바위",     emoji: "🪨", yield: "stone",
              desc: "돌을 떼어낼 수 있다." },
  vinebush: { id: "vinebush", name: "덩굴 덤불", emoji: "🌿", yield: "vine",
              desc: "질긴 덩굴이 자란다." },
  berrybush:{ id: "berrybush",name: "열매 덤불", emoji: "🍒", yield: "fruit",
              desc: "배고플 때 따 먹을 수 있다." },
  reeds:    { id: "reeds",    name: "연못 갈대", emoji: "🌾", yield: "vine",
              desc: "연못가의 질긴 갈대." }
};

/* ── AI가 세운 건축물 ─────────────────────────────────────── */
var STRUCTURE_KINDS = {
  campfire: { id: "campfire", name: "모닥불",     emoji: "🔥", h: 14, shelter: 0.35, light: "fire" },
  hearth:   { id: "hearth",   name: "화덕",       emoji: "🧱", h: 22, shelter: 0.45, light: "fire" },
  hut:      { id: "hut",      name: "나뭇잎 오두막", emoji: "🛖", h: 34, shelter: 0.85, light: "warm" },
  cabin:    { id: "cabin",    name: "통나무집",   emoji: "🏠", h: 42, shelter: 0.95, light: "warm" },
  raft:     { id: "raft",     name: "뗏목",       emoji: "🛶", h: 12, water: true, ride: true },
  statue:   { id: "statue",   name: "돌 조각상",  emoji: "🗿", h: 38 },
  hoop:     { id: "hoop",     name: "간이 농구대", emoji: "🏀", h: 30, play: true },
  dock:     { id: "dock",     name: "나무 부두",  emoji: "🌉", h: 10, water: true, ride: true }
};

/* ── 발명 레시피 (테크 트리) ────────────────────────────────
   mats: 소모되는 재료 · needsTech: 이미 알아야 하는 기술(소모 안 함)
   place: 성공 시 세우는 건축물 · kind: tool(도구) / structure / fire / play */
var RECIPES = [
  { id: "axe", name: "돌도끼", emoji: "🪓", kind: "tool",
    mats: ["log", "stone"], formula: "🪵 + 🪨",
    desc: "통나무에 돌을 묶어 나무를 베는 도구. 나무·덩굴 채집량이 늘어난다." },
  { id: "campfire", name: "모닥불", emoji: "🔥", kind: "fire", place: "campfire",
    mats: ["log", "flint"], formula: "🪵 + 🔥",
    desc: "마른 통나무에 부싯돌 불티를 붙였다. 밤을 밝히고 모두가 모여든다." },
  { id: "hearth", name: "화덕", emoji: "🧱", kind: "structure", place: "hearth",
    mats: ["stone", "flint"], formula: "🪨 + 🔥",
    desc: "돌을 둥글게 쌓고 불을 피웠다. 비가 와도 불이 꺼지지 않는다." },
  { id: "rope", name: "밧줄", emoji: "🪢", kind: "tool",
    mats: ["vine", "vine"], formula: "🌿 + 🌿",
    desc: "덩굴을 꼬아 만든 질긴 밧줄. 무엇이든 묶을 수 있다." },
  { id: "hut", name: "나뭇잎 오두막", emoji: "🛖", kind: "structure", place: "hut",
    mats: ["log", "log", "vine"], formula: "🪵 + 🪵 + 🌿",
    desc: "통나무 기둥에 나뭇잎을 엮어 만든 피난처. 비와 밤을 피한다." },
  { id: "cabin", name: "통나무집", emoji: "🏠", kind: "structure", place: "cabin",
    mats: ["stone", "stone"], needsTech: ["hut"], formula: "🛖 + 🪨",
    desc: "오두막에 돌을 채워 훨씬 튼튼하게 지었다. 이제 진짜 집이다." },
  { id: "raft", name: "뗏목", emoji: "🛶", kind: "structure", place: "raft", water: true,
    mats: ["log", "log", "log"], needsTech: ["rope"], formula: "🪵 + 🪵 + 🪢",
    desc: "통나무를 밧줄로 묶어 만든 뗏목. 해변에서 바다로 나가 노는 놀이." },
  { id: "statue", name: "돌 조각상", emoji: "🗿", kind: "structure", place: "statue",
    mats: ["stone", "stone", "vine"], formula: "🪨 + 🪨 + 🌿",
    desc: "돌을 세우고 덩굴로 장식했다. 섬의 첫 기념비이자 의미 부여." },
  { id: "ballgame", name: "점프 던지기", emoji: "🏀", kind: "play", place: "hoop",
    mats: ["ball", "stone"], formula: "🏀 + 🪨",
    desc: "돌로 기둥을 세우고 공을 던져 넣는 놀이를 터득했다. 노는 법도 기술이다." },
  { id: "net", name: "그물", emoji: "🕸️", kind: "tool",
    mats: ["vine", "vine", "vine"], formula: "🌿 × 3",
    desc: "덩굴을 엮은 그물. 연못과 얕은 바다에서 물고기를 잡는다." },
  { id: "torch", name: "횃불", emoji: "🔦", kind: "tool",
    mats: ["vine", "flint"], formula: "🌿 + 🔥",
    desc: "덩굴 손잡이에 부싯돌 불을 붙였다. 밤에도 어두운 곳을 밝힌다." },
  { id: "pickaxe", name: "철 곡괭이", emoji: "⛏️", kind: "tool",
    mats: ["stone", "iron"], formula: "🪨 + ⚙️",
    desc: "철광석을 돌에 붙여 만든 곡괭이. 돌·철 채집량이 늘어난다." },
  { id: "basket", name: "바구니", emoji: "🧺", kind: "tool",
    mats: ["vine", "fruit"], formula: "🌿 + 🍎",
    desc: "덩굴을 엮어 열매를 담는 바구니. 한 번에 더 많이 나른다." },
  { id: "drum", name: "나무 북", emoji: "🥁", kind: "play",
    mats: ["log", "stone", "vine"], formula: "🪵 + 🪨 + 🌿",
    desc: "통나무를 파고 돌로 두드리는 북. 모두가 리듬에 맞춰 춤춘다." },
  { id: "spyglass", name: "망원경", emoji: "🔭", kind: "tool",
    mats: ["iron", "stone", "log"], formula: "⚙️ + 🪨 + 🪵",
    desc: "철과 돌을 다듬어 만든 망원경. 멀리 수평선을 살핀다." },
  { id: "dock", name: "나무 부두", emoji: "🌉", kind: "structure", place: "dock", water: true,
    mats: ["log", "log", "stone"], needsTech: ["rope"], formula: "🪵 + 🪵 + 🪢",
    desc: "통나무를 바다 위로 걸쳐 만든 부두. 뗏목을 대고 배를 만든다." },
  { id: "parasol", name: "야자잎 그늘", emoji: "⛱️", kind: "tool",
    mats: ["vine", "log", "fruit"], formula: "🌿 + 🪵 + 🍎",
    desc: "야자잎을 엮은 그늘막. 뙤약볕과 폭우를 막아 준다." }
];
var RECIPE_ORDER = RECIPES.map(function (r) { return r.id; });
var TECH_KINDS = {
  tool:      { id: "tool",      label: "도구",   icon: "🛠️" },
  fire:      { id: "fire",      label: "불",     icon: "🔥" },
  structure: { id: "structure", label: "건축",   icon: "🏠" },
  play:      { id: "play",      label: "놀이",   icon: "🎲" }
};

/* ── 5개 AI 제공사 두뇌 ───────────────────────────────────── */
var BRAIN_PROVIDERS = {
  gemini: { id: "gemini", label: "Gemini", short: "G", color: "#8ab4f8", free: true,
            model: "gemini-3.6-flash",
            models: ["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-2.5-flash-lite"],
            signup: "https://aistudio.google.com/apikey",
            endpoint: "https://generativelanguage.googleapis.com/v1beta/models/",
            help: "Google AI Studio에서 무료 발급" },
  chatgpt: { id: "chatgpt", label: "ChatGPT", short: "GPT", color: "#6ee7a8", free: false,
            model: "gpt-6-luna",
            models: ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-4o-mini"],
            signup: "https://platform.openai.com/api-keys",
            endpoint: "https://api.openai.com/v1/chat/completions",
            help: "OpenAI 플랫폼 · 유료 크레딧 필요" },
  claude: { id: "claude", label: "Claude", short: "CL", color: "#ffb37a", free: false,
            model: "claude-sonnet-4-5",
            models: ["claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"],
            signup: "https://console.anthropic.com/settings/keys",
            endpoint: "https://api.anthropic.com/v1/messages",
            help: "Anthropic 콘솔 · 유료 크레딧 필요" },
  groq: { id: "groq", label: "Groq", short: "GQ", color: "#ffd166", free: true,
            model: "openai/gpt-oss-20b",
            models: ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b", "llama-3.3-70b-versatile"],
            signup: "https://console.groq.com/keys",
            endpoint: "https://api.groq.com/openai/v1/chat/completions",
            help: "Groq 콘솔에서 무료 발급 · 빠른 응답" },
  openrouter: { id: "openrouter", label: "OpenRouter", short: "OR", color: "#c4a7ff", free: true,
            model: "openrouter/auto",
            models: ["openrouter/auto", "meta-llama/llama-3.3-70b-instruct:free", "openai/gpt-4o-mini"],
            signup: "https://openrouter.ai/keys",
            endpoint: "https://openrouter.ai/api/v1/chat/completions",
            help: "OpenRouter에서 무료 모델 키 발급" }
};
var PROVIDER_ORDER = ["gemini", "chatgpt", "claude", "groq", "openrouter"];

/* ── 기본 시민 8명 ────────────────────────────────────────── */
var DEFAULT_CITIZENS = [
  { name: "에코",   emoji: "🦊", color: "#ff9f43", persona: "호기심 많은 탐험가",
    goal: "섬의 모든 재료를 실험해 보고 기록 남기기" },
  { name: "플로라", emoji: "🌸", color: "#ff6fa5", persona: "다정한 정원사",
    goal: "덩굴과 나무로 초록빛 쉼터 만들기" },
  { name: "케이드", emoji: "🏀", color: "#4fc3f7", persona: "놀이를 사랑하는 에너자이저",
    goal: "무인도에서 새로운 놀이를 터득하기" },
  { name: "코코",   emoji: "🐨", color: "#7fd1ae", persona: "잠꾸러기 발명가",
    goal: "세상을 놀라게 할 발명품 만들기" },
  { name: "루나",   emoji: "🌙", color: "#b39ddb", persona: "낭만적인 밤하늘 관찰자",
    goal: "모닥불 곁에서 별과 파도를 보기" },
  { name: "모모",   emoji: "🐼", color: "#90caf9", persona: "느긋한 낚시꾼",
    goal: "뗏목을 띄우고 바다로 나가 보기" },
  { name: "타이거", emoji: "🐯", color: "#ff8a65", persona: "용감한 개척자",
    goal: "섬에서 가장 튼튼한 집 짓기" },
  { name: "단비",   emoji: "🐤", color: "#ffd166", persona: "노래하는 수집가",
    goal: "돌과 나무로 소리 나는 것을 만들기" }
];

var ACTIONS = ["wander", "gather", "pickup", "experiment", "build", "play", "talk", "teach",
               "eat", "sleep", "rest", "row", "campfire", "shelter", "dance", "watch", "idle"];
var ACTION_STATUS = {
  wander: "🚶", gather: "🌿", pickup: "🎁", experiment: "🧪", build: "🏗️",
  play: "🏀", talk: "💬", teach: "🧑‍🏫", eat: "🍎", sleep: "😴", rest: "☕",
  row: "🛶", campfire: "🔥", shelter: "🛖", dance: "💃", watch: "👀", idle: "·"
};
var ACTION_LABEL = {
  wander: "배회", gather: "재료 채집", pickup: "재료 줍기", experiment: "실험 중",
  build: "건물 짓기", play: "놀이", talk: "대화", teach: "기술 전수",
  eat: "열매 먹기", sleep: "잠", rest: "휴식", row: "뗏목 타기",
  campfire: "모닥불 곁", shelter: "비 피하기", dance: "춤", watch: "관찰", idle: "쉬는 중"
};

/* ── 대사 ─────────────────────────────────────────────────── */
var LINES = {
  clear:   ["바다가 반짝인다 🌊", "오늘은 뭘 만들어 볼까?", "모래가 따뜻해", "수평선 끝까지 가보고 싶다"],
  rain:    ["비다! 나뭇잎 아래로! 🌧️", "빗물이 달다", "불이 꺼지겠어…", "오두막이 있었으면"],
  typhoon: ["으아, 바람이! ⛈️", "파도가 무서워!", "나무에 붙어 있어!", "번개다!!"],
  rainbow: ["무지개! 🌈", "소원 빌자", "저 다리 건너가고 싶다", "기분 최고야!"],
  dawn:    ["아침 바다 냄새 좋다", "어제 만든 거 이어서 하자", "해가 떴다 🌅"],
  day:     ["좋은 낮이야", "재료 좀 모아야지", "뭔가 만들 수 있을 것 같아"],
  sunset:  ["노을 미쳤다 🌇", "하늘이 불타는 것 같아", "오늘도 하루가 갔다"],
  night:   ["별이 쏟아진다 ✨", "모닥불이 그립다", "밤바다 소리 좋다", "슬슬 잘까"],
  gather:  ["{item} 얻었다!", "이거면 뭐든 만들 수 있어", "좋은 재료 발견 🌿"],
  experiment: ["이거랑 이거를 합치면…?", "한번 부딪쳐 볼까", "실험 시작! 🧪"],
  success: ["유레카! ✨", "됐다!!", "이게 되는 거였어!", "이제 이건 내 거야"],
  fail:    ["어라, 안 되네", "손만 아프다…", "다시 해보자", "왜 안 되지?"],
  build:   ["여기에 짓자 🏗️", "하나 더!", "거의 다 됐어"],
  play:    ["던져 봐! 🏀", "한 번 더!", "이거 재밌다!", "뗏목 타자! 🛶"],
  teach:   ["{other}, 이렇게 하는 거야", "내가 알려줄게!", "비법은 말이야…"],
  talk:    ["{other}, 뭐 하고 있어?", "배 안 고파?", "같이 실험해 볼래?"],
  eat:     ["냠냠 🍎", "열매 달다!", "힘이 나네"],
  sleep:   ["잘 자… 😴", "내일 또 만들자"],
  campfire: ["불 좋다…", "다들 모여 봐 🔥", "이야기하자"],
  shelter: ["비 피하자 🛖", "여기는 안 젖네", "추워…"],
  dance:   ["리듬 좋다 💃", "다 같이 춤춰!"],
  watch:   ["창조주가 보고 있나?", "하늘에서 누가 보는 것 같아…"],
  hint:    ["창조주의 목소리다! “{msg}”", "하늘이 말했어: {msg}", "“{msg}”라니… 해볼게!"]
};

/* ══════════════════ 작은 도우미 ══════════════════ */
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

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
function terrainAt(city, gx, gy) {
  if (!inBounds(gx, gy)) return "void";
  var map = (city && city.map) || ISLAND_MAP;
  var row = map[gy];
  if (!row) return "~";   /* 소수 좌표·깨진 저장 등으로 행이 없으면 바다로 본다 */
  return row.charAt(gx);
}
function terrainInfo(city, gx, gy) {
  return TERRAINS[terrainAt(city, gx, gy)] || TERRAINS["."];
}
function isWater(city, gx, gy) { return !!terrainInfo(city, gx, gy).water; }
function isSea(city, gx, gy) {
  var t = terrainAt(city, gx, gy);
  return t === "~" || t === "w";
}
function isPond(city, gx, gy) { return terrainAt(city, gx, gy) === "o"; }
function isLand(city, gx, gy) {
  if (!inBounds(gx, gy)) return false;
  return !isWater(city, gx, gy);
}
function districtAt(city, gx, gy) {
  var t = terrainAt(city, gx, gy);
  if (t === "~" || t === "w") return "바다";
  if (t === "o") return "담수 연못";
  if (t === "r") return "동쪽 바위 지대";
  if (t === "h") return "북동쪽 언덕";
  if (t === "s") return (gy >= 11 ? "남쪽 야자 해변" : gy <= 3 ? "북쪽 모래사장" : "서쪽 모래사장");
  if (t === ",") return "들꽃 초원";
  return "중앙 초원";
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
  return c >= 21 * 60 + 30 || c < 5 * 60 + 30;
}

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

/* ══════════════════ 재료·인벤토리 ══════════════════ */
function materialDef(city, id) {
  if (!id) return { id: "", name: "?", emoji: "❔", trait: "" };
  if (MATERIALS[id]) return MATERIALS[id];
  if (city && city.customMats && city.customMats[id]) return city.customMats[id];
  return { id: id, name: id, emoji: "✨", trait: "정체불명" };
}
function inventoryList(city, c) {
  var out = [];
  var inv = (c && c.inventory) || {};
  Object.keys(inv).forEach(function (id) {
    if (inv[id] > 0) {
      var d = materialDef(city, id);
      out.push({ id: id, name: d.name, emoji: d.emoji, count: inv[id], def: d });
    }
  });
  return out;
}
function invCount(c, id) { return (c.inventory && c.inventory[id]) || 0; }
function addMaterial(c, id, n) {
  if (!id) return 0;
  n = n == null ? 1 : n;
  c.inventory[id] = (c.inventory[id] || 0) + n;
  return c.inventory[id];
}
function takeMaterial(c, id, n) {
  n = n == null ? 1 : n;
  if (invCount(c, id) < n) return false;
  c.inventory[id] -= n;
  if (c.inventory[id] <= 0) delete c.inventory[id];
  return true;
}
function materialKinds(c) { return Object.keys(c.inventory || {}).filter(function (k) { return c.inventory[k] > 0; }); }
function materialTotal(c) {
  var n = 0;
  var inv = c.inventory || {};
  Object.keys(inv).forEach(function (k) { n += inv[k]; });
  return n;
}

/* ══════════════════ 두뇌 설정 ══════════════════ */
function defaultBrain(provider) {
  var pid = BRAIN_PROVIDERS[provider] ? provider : "gemini";
  return { mode: "demo", provider: pid, model: BRAIN_PROVIDERS[pid].model, key: "" };
}
function normalizeBrain(b) {
  var src = b && typeof b === "object" ? b : {};
  var pid = BRAIN_PROVIDERS[src.provider] ? src.provider : "gemini";
  var mode = src.mode === "api" ? "api" : "demo";
  var model = typeof src.model === "string" && src.model.trim() ? src.model.trim() : BRAIN_PROVIDERS[pid].model;
  return { mode: mode, provider: pid, model: model, key: typeof src.key === "string" ? src.key.trim() : "" };
}
function brainOf(c) { return normalizeBrain(c && c.brain); }
function brainLabel(c) {
  var b = brainOf(c);
  if (b.mode !== "api") return "데모";
  return BRAIN_PROVIDERS[b.provider] ? BRAIN_PROVIDERS[b.provider].label : "API";
}
function brainBadge(c) {
  var b = brainOf(c);
  if (b.mode !== "api") return "🎮 데모";
  var p = BRAIN_PROVIDERS[b.provider];
  return "🧠 " + (p ? p.label : "API") + (b.key ? "" : " · 키 필요");
}
function brainActive(c) { var b = brainOf(c); return b.mode === "api" && !!b.key; }
function setCitizenBrain(city, id, patch) {
  var c = findCitizen(city, id);
  if (!c) return null;
  var old = brainOf(c);
  var next = Object.assign({}, c.brain || {}, patch || {});
  if (patch && patch.provider && !BRAIN_PROVIDERS[patch.provider]) next.provider = old.provider;
  /* 제공사를 바꾸면서 모델을 지정하지 않으면 그 회사의 기본 모델로 바꾼다 */
  if (patch && patch.provider && patch.provider !== old.provider && !patch.model) {
    next.model = BRAIN_PROVIDERS[patch.provider] ? BRAIN_PROVIDERS[patch.provider].model : old.model;
  }
  c.brain = normalizeBrain(next);
  return c.brain;
}
function assignCommonBrain(city, provider, key, model) {
  var pid = BRAIN_PROVIDERS[provider] ? provider : "gemini";
  var m = model || BRAIN_PROVIDERS[pid].model;
  city.citizens.forEach(function (c) {
    c.brain = normalizeBrain({ mode: "api", provider: pid, model: m, key: key || "" });
  });
  return city.citizens.length;
}
function copyProviderKeys(city, provider, fallbackKey) {
  var pid = BRAIN_PROVIDERS[provider] ? provider : "gemini";
  var key = String(fallbackKey || "").trim();
  if (!key) {
    for (var i = 0; i < city.citizens.length; i++) {
      var b = brainOf(city.citizens[i]);
      if (b.provider === pid && b.key) { key = b.key; break; }
    }
  }
  if (!key) return 0;
  var n = 0;
  city.citizens.forEach(function (c) {
    var b = brainOf(c);
    if (b.mode === "api" && b.provider === pid) {
      c.brain = normalizeBrain({ mode: "api", provider: pid, model: b.model, key: key });
      n++;
    }
  });
  return n;
}
function apiCitizenCount(city) {
  return city.citizens.filter(function (c) { return brainActive(c); }).length;
}

/* ── 제공사별 요청 만들기 (순수 함수 — 테스트가 그대로 검증) ── */
function buildBrainRequest(c, system, user) {
  if (c && c.brain && c.brain.provider && !BRAIN_PROVIDERS[c.brain.provider]) {
    return { ok: false, reason: "알 수 없는 제공사", provider: String(c.brain.provider), model: "" };
  }
  var b = brainOf(c);
  var p = BRAIN_PROVIDERS[b.provider];
  if (!p) return { ok: false, reason: "알 수 없는 제공사", provider: b.provider, model: b.model };
  if (b.mode !== "api") return { ok: false, reason: "데모 두뇌", provider: p.id, model: b.model };
  if (!b.key) return { ok: false, reason: "API 키가 없습니다", provider: p.id, model: b.model };
  var model = b.model || p.model;
  if (p.id === "gemini") {
    return {
      ok: true, provider: p.id, model: model, label: p.label,
      url: p.endpoint + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(b.key),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { temperature: 0.95, topP: 0.9, maxOutputTokens: 340 }
      })
    };
  }
  if (p.id === "claude") {
    return {
      ok: true, provider: p.id, model: model, label: p.label,
      url: p.endpoint,
      headers: {
        "content-type": "application/json",
        "x-api-key": b.key,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true"
      },
      body: JSON.stringify({
        model: model, max_tokens: 340, system: system,
        messages: [{ role: "user", content: user }]
      })
    };
  }
  return {
    ok: true, provider: p.id, model: model, label: p.label,
    url: p.endpoint,
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + b.key },
    body: JSON.stringify({
      model: model,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      temperature: 0.95, max_tokens: 340
    })
  };
}

/* ══════════════════ 섬 만들기 ══════════════════ */
function startTiles() {
  return [{ gx: 6, gy: 7 }, { gx: 7, gy: 7 }, { gx: 8, gy: 7 }, { gx: 9, gy: 7 },
          { gx: 6, gy: 8 }, { gx: 8, gy: 8 }, { gx: 9, gy: 8 }, { gx: 10, gy: 9 }];
}

function scatterNature(city, rng) {
  var nodes = [];
  var id = 0;
  for (var gy = 0; gy < GRID; gy++) {
    for (var gx = 0; gx < GRID; gx++) {
      var t = terrainAt(city, gx, gy);
      var h = Math.abs(Math.sin((gx * 37 + gy * 91 + 13) * 0.618) * 1000) % 1;
      var kind = null;
      if (t === "s") {
        var nearWater = false;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
          if (isSea(city, gx + d[0], gy + d[1])) nearWater = true;
        });
        if (nearWater && h < 0.36) kind = "palm";
      } else if (t === "r") {
        if (h < 0.62) kind = "boulder";
      } else if (t === ",") {
        if (h < 0.30) kind = "berrybush";
      } else if (t === ".") {
        if (h < 0.20) kind = "vinebush";
        else if (h > 0.93) kind = "berrybush";
      } else if (t === "h") {
        if (h < 0.24) kind = "boulder";
      }
      if (kind === "reeds") kind = null;
      if (kind) nodes.push({ id: "n" + (++id), kind: kind, gx: gx, gy: gy, ready: true, regrowAt: 0 });
    }
  }
  /* 연못가 갈대 */
  for (var py = 0; py < GRID; py++) {
    for (var px = 0; px < GRID; px++) {
      if (terrainAt(city, px, py) !== "o") continue;
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
        var nx = px + d[0], ny = py + d[1];
        if (!inBounds(nx, ny)) return;
        if (terrainAt(city, nx, ny) !== ".") return;
        var hh = Math.abs(Math.sin((nx * 17 + ny * 29 + 5) * 0.37) * 1000) % 1;
        if (hh < 0.55) nodes.push({ id: "n" + (++id), kind: "reeds", gx: nx, gy: ny, ready: true, regrowAt: 0 });
      });
    }
  }
  city.nature = nodes;
  return nodes;
}

function defaultItems() {
  /* 텅 빈 섬 — 창조주가 주기 전에는 아무것도 없다 */
  return [];
}

function makeCitizen(index, city, rng) {
  var tpl = DEFAULT_CITIZENS[index % DEFAULT_CITIZENS.length];
  var starts = startTiles();
  var start = starts[index % starts.length];
  var provider = PROVIDER_ORDER[index % PROVIDER_ORDER.length];
  return {
    id: "c" + (index + 1),
    name: tpl.name,
    emoji: tpl.emoji,
    color: tpl.color,
    persona: tpl.persona,
    goal: tpl.goal,
    gx: start.gx, gy: start.gy,
    energy: 80, joy: 65, hunger: 20,
    inventory: {},
    techs: [],
    memory: [{ tick: 0, text: "텅 빈 무인도에 첫 발을 디뎠다" }],
    thought: "아무것도 없다. 일단 뭐라도 주워야겠다.",
    memo: [],
    action: "idle", say: "", sayAt: -99,
    target: null, pending: null, path: null, route: null,
    sleeping: false, facing: 1, stepPhase: 0,
    lastExperiment: -99, lastSocial: -99, lastGather: -99,
    experiments: 0, failures: 0, discoveries: 0,
    attempts: {},
    brain: defaultBrain(provider)
  };
}

function createIsland(opts) {
  opts = opts || {};
  var rng = makeRng(opts.seed || 20261206);
  var city = {
    version: STATE_VERSION,
    name: ISLAND_NAME,
    map: (opts.map && opts.map.length === GRID ? opts.map.slice() : ISLAND_MAP.slice()),
    weather: WEATHERS[opts.weather] ? opts.weather : "clear",
    clock: opts.clock != null ? normalizeClock(opts.clock) : 7 * 60 + 40,
    day: 1,
    autoTime: true,
    tick: 0,
    structures: [],
    items: defaultItems(),
    nature: [],
    citizens: [],
    techs: {},
    customMats: {},
    log: [],
    nextId: 1,
    hint: null,
    watch: false,
    stats: { experiments: 0, failures: 0, discoveries: 0, teaches: 0, plays: 0, builds: 0 }
  };
  scatterNature(city, rng);
  var reserved = {};
  startTiles().forEach(function (t) { reserved[tileKey(t.gx, t.gy)] = true; });
  city.nature = city.nature.filter(function (n) { return !reserved[tileKey(n.gx, n.gy)]; });
  var n = clamp(opts.citizens || 6, MIN_CITIZENS, MAX_CITIZENS);
  for (var i = 0; i < n; i++) city.citizens.push(makeCitizen(i, city, rng));
  addLog(city, "🏝️ " + ISLAND_NAME + "에 AI " + n + "명이 내려왔다. 나무도 돌도 없는 텅 빈 섬, 이제 무엇을 터득할까?", "🏝️", "system");
  addLog(city, "👀 창조주가 하늘에서 지켜보고 있다. 재료를 내려주거나 날씨를 바꿔 개입할 수 있다.", "👀", "system");
  return city;
}

function setCitizenCount(city, n, rng) {
  n = clamp(Math.round(n), MIN_CITIZENS, MAX_CITIZENS);
  rng = rng || makeRng(1234);
  while (city.citizens.length > n) city.citizens.pop();
  while (city.citizens.length < n) {
    var c = makeCitizen(city.citizens.length, city, rng);
    var spot = freeTileNear(city, c, rng) || { gx: 8, gy: 8 };
    c.gx = spot.gx; c.gy = spot.gy;
    city.citizens.push(c);
    addLog(city, "✨ 새 시민 " + c.emoji + " " + c.name + josa(c.name, "이", "가") + " 섬에 도착했다.", "✨", "system");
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
function findStructure(city, kind) {
  for (var i = 0; i < city.structures.length; i++) if (city.structures[i].kind === kind) return city.structures[i];
  return null;
}
function countStructures(city, kind) {
  var n = 0;
  for (var i = 0; i < city.structures.length; i++) if (!kind || city.structures[i].kind === kind) n++;
  return n;
}
function itemAt(city, gx, gy) {
  for (var i = 0; i < city.items.length; i++) {
    if (city.items[i].gx === gx && city.items[i].gy === gy) return city.items[i];
  }
  return null;
}
function natureAt(city, gx, gy) {
  for (var i = 0; i < city.nature.length; i++) {
    if (city.nature[i].gx === gx && city.nature[i].gy === gy) return city.nature[i];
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
function findCitizen(city, id) {
  for (var i = 0; i < city.citizens.length; i++) if (city.citizens[i].id === id) return city.citizens[i];
  return null;
}
function tileFree(city, gx, gy) {
  if (!inBounds(gx, gy)) return false;
  if (isWater(city, gx, gy)) return false;
  if (structureAt(city, gx, gy)) return false;
  if (natureAt(city, gx, gy)) return false;
  return true;
}
function tileStandable(city, gx, gy) {
  if (!inBounds(gx, gy)) return false;
  if (terrainInfo(city, gx, gy).walk) return true;
  var s = structureAt(city, gx, gy);
  return !!(s && STRUCTURE_KINDS[s.kind] && (s.kind === "raft" || s.kind === "dock"));
}
function nearestStructure(city, c, kinds) {
  var list = Array.isArray(kinds) ? kinds : [kinds];
  var best = null, bestD = 999;
  for (var i = 0; i < city.structures.length; i++) {
    var s = city.structures[i];
    if (list.indexOf(s.kind) < 0) continue;
    var d = dist(c, s);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}
function nearestCitizen(city, c) {
  var best = null, bestD = 999;
  for (var i = 0; i < city.citizens.length; i++) {
    var o = city.citizens[i];
    if (o.id === c.id) continue;
    var d = dist(c, o);
    if (d < bestD) { bestD = d; best = o; }
  }
  return best;
}
function nearestNature(city, c, kinds) {
  var list = kinds ? (Array.isArray(kinds) ? kinds : [kinds]) : null;
  var best = null, bestD = 999;
  for (var i = 0; i < city.nature.length; i++) {
    var n = city.nature[i];
    if (!n.ready) continue;
    if (list && list.indexOf(n.kind) < 0) continue;
    var d = dist(c, n);
    if (d < bestD) { bestD = d; best = n; }
  }
  return best;
}
function nearestItem(city, c) {
  var best = null, bestD = 999;
  for (var i = 0; i < city.items.length; i++) {
    var it = city.items[i];
    var d = dist(c, it);
    if (d < bestD) { bestD = d; best = it; }
  }
  return best;
}
function freeTileNear(city, c, rng) {
  rng = rng || makeRng(99);
  for (var r = 1; r <= 5; r++) {
    var options = [];
    for (var dx = -r; dx <= r; dx++) {
      for (var dy = -r; dy <= r; dy++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        var gx = c.gx + dx, gy = c.gy + dy;
        if (tileFree(city, gx, gy)) options.push({ gx: gx, gy: gy });
      }
    }
    if (options.length) return pick(rng, options);
  }
  return null;
}
function randomLandTile(city, rng) {
  for (var i = 0; i < 80; i++) {
    var gx = randInt(rng, GRID), gy = randInt(rng, GRID);
    if (tileFree(city, gx, gy)) return { gx: gx, gy: gy };
  }
  return null;
}

/* ══════════════════ 길찾기 (BFS) ══════════════════ */
function canWalk(city, gx, gy, target) {
  if (!tileStandable(city, gx, gy)) return false;
  if (target && target.gx === gx && target.gy === gy) return true;
  return !structureAt(city, gx, gy);
}
function findPath(city, from, to) {
  if (!from || !to) return null;
  if (from.gx === to.gx && from.gy === to.gy) return [];
  if (!inBounds(to.gx, to.gy)) return null;
  var W = GRID, N = W * W;
  var prev = new Array(N), seen = new Array(N);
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
  if (!c.target) { c.path = null; c.route = null; return; }
  if (c.path && c.path.length && sameTile(c.path[c.path.length - 1], c.target)) return;
  c.path = findPath(city, c, c.target);
  /* 화면 쪽 보행기가 같은 계획을 이어 걷도록 전체 경로를 따로 남긴다 */
  c.route = c.path ? c.path.slice() : null;
}

/* ══════════════════ 연속 보행 (시각 좌표) ══════════════════
   논리 위치(c.gx, c.gy)는 한 틱에 한 칸씩 움직이지만, 화면 좌표(w.x, w.y)는
   프레임마다 일정한 속도로 남은 경로의 웨이포인트를 이어 걸어
   타일 경계에서 뚝뚝 끊기거나 멈칫거리지 않는다. */
var WALK_TILES_PER_SEC = 0.9;   // 한 틱(약 1.15초)에 한 칸 — 논리 이동과 같은 걸음
var WALK_ACCEL = 4.5;           // 타일/초² — 출발·도착에서만 부드럽게 가속/감속
var WALK_STRIDE = 0.62;         // 한 걸음 주기(양발)에 나아가는 타일 수

function makeWalker(c) {
  var seed = 0;
  var id = String((c && c.id) || "c1");
  for (var i = 0; i < id.length; i++) seed = (seed * 31 + id.charCodeAt(i)) % 997;
  return {
    x: c ? c.gx : 0, y: c ? c.gy : 0,
    speed: 0, moving: false,
    dirX: 1, dirY: 0,
    facing: c && c.facing < 0 ? -1 : 1,
    stride: 0, idleT: (seed % 100) / 100 * 6.3,
    route: null, idx: 0
  };
}

/* 논리 위치와 크게 어긋난 만큼(불러오기·새 시민)은 걷지 않고 그 자리에 놓는다 */
function syncWalker(w, c) {
  if (!w || !c) return w;
  if (Math.max(Math.abs(c.gx - w.x), Math.abs(c.gy - w.y)) > 6) {
    w.x = c.gx; w.y = c.gy;
    w.speed = 0; w.moving = false;
    w.route = null; w.idx = 0;
    return w;
  }
  if (c.route && c.route !== w.route) {
    w.route = c.route;
    w.idx = 0;
    /* 이미 발을 딛고 있는 칸은 다시 걷지 않는다 */
    while (w.idx < w.route.length - 1 &&
           Math.abs(w.route[w.idx].gx - w.x) < 0.25 &&
           Math.abs(w.route[w.idx].gy - w.y) < 0.25) w.idx++;
  }
  return w;
}

function walkerGoal(w, c) {
  if (w.route && w.idx < w.route.length) return w.route[w.idx];
  /* 걷던 경로를 다 걸었으면 그 자리에 선다 — 논리 위치가 한 걸음 뒤여도
     거꾸로 걷지 않고, 바로 앞칸(0.6타일 이내)만 살짝 맞춰 준다 */
  if (c) {
    var dx = Math.abs(c.gx - w.x), dy = Math.abs(c.gy - w.y);
    if ((dx > 0.05 || dy > 0.05) && Math.max(dx, dy) <= 0.6) return { gx: c.gx, gy: c.gy };
  }
  return null;
}

function stepWalker(w, c, city, dt) {
  if (!w || !c) return w;
  if (!(dt > 0)) return w;
  if (dt > 0.25) dt = 0.25;
  syncWalker(w, c);

  var startX = w.x, startY = w.y;
  var goal = walkerGoal(w, c);

  if (goal) {
    /* 경로의 마지막 칸에 다가갈 때만 감속 — 중간 칸에서는 속도를 줄이지 않는다 */
    var last = (w.route && w.idx < w.route.length) ? w.route[w.route.length - 1] : goal;
    var remain = Math.abs(last.gx - w.x) + Math.abs(last.gy - w.y);
    var cruise = WALK_TILES_PER_SEC;
    if (remain < 0.42) cruise = Math.max(0.12, WALK_TILES_PER_SEC * (remain / 0.42));
    /* 프레임이 오래 끊긴 기기에서만 살짝 따라잡는다 — 평소엔 일정 속도 */
    if (w.route) {
      var lag = Math.abs(c.gx - w.x) + Math.abs(c.gy - w.y);
      if (lag > 1.4) {
        for (var ri = w.idx; ri < w.route.length; ri++) {
          if (w.route[ri].gx === c.gx && w.route[ri].gy === c.gy) {
            cruise *= 1 + Math.min(0.5, (lag - 1.4) * 0.5);
            break;
          }
        }
      }
    }
    var dv = WALK_ACCEL * dt;
    w.speed = w.speed < cruise ? Math.min(cruise, w.speed + dv) : Math.max(cruise, w.speed - dv * 1.6);
  } else {
    w.speed = Math.max(0, w.speed - WALK_ACCEL * 1.4 * dt);
  }

  var budget = w.speed * dt;
  var guard = 0;
  while (budget > 1e-5 && guard++ < 16) {
    var g = walkerGoal(w, c);
    if (!g) break;
    var dx = g.gx - w.x, dy = g.gy - w.y;
    var d = Math.sqrt(dx * dx + dy * dy);
    if (d < 1e-4) {
      if (w.route && w.idx < w.route.length) w.idx++;
      continue;
    }
    var ux = dx / d, uy = dy / d;
    /* 걷는 방향(좌/우/상/하)을 기억해 팔다리 스윙을 바꾼다 */
    if (Math.abs(dx) >= Math.abs(dy)) { w.dirX = dx >= 0 ? 1 : -1; w.dirY = 0; w.facing = w.dirX; }
    else { w.dirX = 0; w.dirY = dy >= 0 ? 1 : -1; }
    if (budget >= d) {
      w.x = g.gx; w.y = g.gy;
      budget -= d;
      if (w.route && w.idx < w.route.length) w.idx++;
    } else {
      w.x += ux * budget; w.y += uy * budget;
      budget = 0;
    }
  }

  var moved = Math.abs(w.x - startX) + Math.abs(w.y - startY);
  w.moving = moved > 1e-4 && w.speed > 0.02;
  if (w.moving) {
    /* 이동 거리에 비례해 보폭 위상을 올린다 → 속도가 곧 걸음 빈도 */
    w.stride += moved * (Math.PI * 2 / WALK_STRIDE);
    if (w.stride > Math.PI * 4000) w.stride -= Math.PI * 4000;
    if (w.idleT > 0) w.idleT = 0;
  } else {
    w.idleT += dt;
    if (!goal && w.speed < 0.05) w.speed = 0;
  }
  return w;
}

/* ══════════════════ 관찰 일지 ══════════════════ */
function addLog(city, text, icon, kind) {
  city.log.push({ t: Date.now(), tick: city.tick, icon: icon || "•", text: text, kind: kind || "event" });
  if (city.log.length > MAX_LOG) city.log.splice(0, city.log.length - MAX_LOG);
  return city.log[city.log.length - 1];
}
function ev(icon, text) { return { icon: icon, text: text, t: Date.now() }; }
function logKinds() {
  return [
    { id: "all", label: "전체", icon: "📜" },
    { id: "experiment", label: "실험", icon: "🧪" },
    { id: "fail", label: "실패", icon: "💥" },
    { id: "discover", label: "발명", icon: "💡" },
    { id: "build", label: "건축", icon: "🏗️" },
    { id: "teach", label: "전수", icon: "🧑‍🏫" },
    { id: "play", label: "놀이", icon: "🎲" },
    { id: "creator", label: "창조주", icon: "✨" }
  ];
}

/* ══════════════════ 창조주의 손 ══════════════════ */
function registerCustomMaterial(city, def) {
  var id = "cm" + (city.nextId++);
  city.customMats[id] = {
    id: id,
    name: def.name || "정체불명",
    emoji: def.emoji || "✨",
    trait: def.trait || "직접 만든 재료",
    custom: true
  };
  return city.customMats[id];
}

function dropMaterial(city, kind, gx, gy, extra) {
  extra = extra || {};
  if (!inBounds(gx, gy)) return { ok: false, reason: "섬 밖에는 떨어뜨릴 수 없어요" };
  if (isWater(city, gx, gy)) return { ok: false, reason: "바다·연못 위에는 떨어뜨릴 수 없어요" };
  if (structureAt(city, gx, gy)) return { ok: false, reason: "그 칸에는 이미 건물이 있어요" };
  var matId = extra.matId || kind;
  var def = materialDef(city, matId);
  if (!MATERIALS[kind] && kind !== "custom") return { ok: false, reason: "그런 재료는 없어요" };
  var item = {
    id: "i" + (city.nextId++),
    kind: kind,
    mat: matId,
    gx: gx, gy: gy,
    name: extra.name || def.name,
    emoji: extra.emoji || def.emoji,
    born: city.tick
  };
  city.items.push(item);
  addLog(city, "✨ 창조주가 " + item.emoji + " " + item.name + josa(item.name, "을", "를") + " 내려놓았다.", "✨", "creator");
  return { ok: true, item: item };
}

function rainMaterials(city, kind, n, rng, extra) {
  rng = rng || makeRng((Date.now() ^ 0x77aa33) >>> 0);
  n = clamp(n || 6, 1, 24);
  var dropped = [];
  for (var i = 0; i < n; i++) {
    var spot = randomLandTile(city, rng);
    if (!spot) break;
    var r = dropMaterial(city, kind, spot.gx, spot.gy, extra);
    if (r.ok) dropped.push(r.item);
  }
  if (dropped.length) {
    var def = materialDef(city, kind === "custom" && extra ? extra.matId : kind);
    addLog(city, "☔ 하늘에서 " + def.emoji + " " + def.name + " " + dropped.length + "개가 비처럼 쏟아졌다!", "☔", "creator");
  }
  return dropped;
}

function placeStructure(city, kind, gx, gy, by) {
  var k = STRUCTURE_KINDS[kind];
  if (!k) return { ok: false, reason: "그런 건물은 없어요" };
  if (!inBounds(gx, gy)) return { ok: false, reason: "섬 밖에는 지을 수 없어요" };
  if (k.water) {
    if (!isWater(city, gx, gy)) return { ok: false, reason: "물 위에만 놓을 수 있어요" };
  } else {
    if (isWater(city, gx, gy)) return { ok: false, reason: "물 위에는 지을 수 없어요" };
  }
  if (structureAt(city, gx, gy)) return { ok: false, reason: "그 칸에는 이미 건물이 있어요" };
  var nat = natureAt(city, gx, gy);
  if (nat) city.nature.splice(city.nature.indexOf(nat), 1);
  var it = itemAt(city, gx, gy);
  if (it) city.items.splice(city.items.indexOf(it), 1);
  var s = { id: "s" + (city.nextId++), kind: kind, gx: gx, gy: gy,
            h: k.h, built: city.tick, by: by || null, litUntil: 0 };
  city.structures.push(s);
  var who = by ? by + josa(by, "이", "가") : "창조주가";
  addLog(city, "🏗️ " + who + " " + k.emoji + " " + k.name + josa(k.name, "을", "를") + " 세웠다.", "🏗️", "build");
  return { ok: true, structure: s };
}

function placeNature(city, kind, gx, gy) {
  if (!NATURE_KINDS[kind]) return { ok: false, reason: "그런 자연물은 없어요" };
  if (!inBounds(gx, gy)) return { ok: false, reason: "섬 밖이에요" };
  if (isWater(city, gx, gy)) return { ok: false, reason: "물 위에는 심을 수 없어요" };
  if (structureAt(city, gx, gy)) return { ok: false, reason: "건물이 있는 칸이에요" };
  if (natureAt(city, gx, gy)) return { ok: false, reason: "이미 자라고 있어요" };
  var n = { id: "n" + (city.nextId++), kind: kind, gx: gx, gy: gy, ready: true, regrowAt: 0 };
  city.nature.push(n);
  var def = NATURE_KINDS[kind];
  addLog(city, "🌱 창조주가 " + def.emoji + " " + def.name + josa(def.name, "을", "를") + " 심었다.", "🌱", "creator");
  return { ok: true, nature: n };
}

function digPond(city, gx, gy) {
  if (!inBounds(gx, gy)) return { ok: false, reason: "섬 밖이에요" };
  if (isWater(city, gx, gy)) return { ok: false, reason: "이미 물이에요" };
  if (structureAt(city, gx, gy)) return { ok: false, reason: "건물이 있는 칸이에요" };
  if (citizenAt(city, gx, gy)) return { ok: false, reason: "시민이 서 있는 칸이에요" };
  var row = city.map[gy];
  city.map[gy] = row.slice(0, gx) + "o" + row.slice(gx + 1);
  var nat = natureAt(city, gx, gy);
  if (nat) city.nature.splice(city.nature.indexOf(nat), 1);
  addLog(city, "💧 창조주가 땅을 파서 작은 연못을 만들었다.", "💧", "creator");
  return { ok: true };
}

function fillPond(city, gx, gy) {
  if (terrainAt(city, gx, gy) !== "o") return { ok: false, reason: "연못이 아니에요" };
  if (structureAt(city, gx, gy)) return { ok: false, reason: "건물이 있는 칸이에요" };
  var row = city.map[gy];
  city.map[gy] = row.slice(0, gx) + "." + row.slice(gx + 1);
  addLog(city, "🪣 창조주가 연못을 메웠다.", "🪣", "creator");
  return { ok: true };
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
  for (var k = city.nature.length - 1; k >= 0; k--) {
    if (city.nature[k].gx === gx && city.nature[k].gy === gy) {
      removed.push(city.nature[k]);
      city.nature.splice(k, 1);
    }
  }
  if (terrainAt(city, gx, gy) === "o") {
    var row = city.map[gy];
    city.map[gy] = row.slice(0, gx) + "." + row.slice(gx + 1);
    removed.push({ kind: "pond" });
  }
  if (!removed.length) return { ok: false, reason: "지울 것이 없어요" };
  addLog(city, "🧽 창조주가 " + removed.length + "개의 것을 지웠다.", "🧽", "creator");
  return { ok: true, removed: removed };
}

function setWeather(city, weatherId, rng) {
  if (!WEATHERS[weatherId]) return false;
  city.weather = weatherId;
  var w = WEATHERS[weatherId];
  addLog(city, w.icon + " 창조주가 날씨를 바꿨다: " + w.label + " · " + w.tip, w.icon, "weather");
  city.citizens.forEach(function (c) {
    c.say = pick(rng || makeRng(city.tick + 3), LINES[weatherId] || LINES.clear);
    c.sayAt = city.tick;
  });
  return true;
}

function setTimeOfDay(city, phaseId, rng) {
  var ph = TIME_PHASES[phaseId];
  if (!ph) return false;
  city.clock = ph.clock;
  addLog(city, ph.icon + " 창조주가 시간을 바꿨다: " + ph.label + " (" + timeLabel(ph.clock) + ")", ph.icon, "weather");
  city.citizens.forEach(function (c) {
    c.say = pick(rng || makeRng(city.tick + 5), LINES[phaseId] || LINES.clear);
    c.sayAt = city.tick;
  });
  return true;
}

function setAutoTime(city, on) {
  city.autoTime = !!on;
  addLog(city, city.autoTime ? "🕒 시간이 다시 흐르기 시작했다." : "⏸️ 시간이 멈췄다. 창조주가 시간대를 고른다.", "🕒", "weather");
}

function applyHint(city, text, techId, rng) {
  var msg = String(text || "").trim();
  if (!msg) return null;
  city.hint = { text: msg, techId: techId || null, at: city.tick };
  addLog(city, "📢 하늘의 계시: “" + msg + "”", "📢", "creator");
  city.citizens.forEach(function (c) {
    remember(c, city, "창조주의 계시: " + msg);
    c.say = pick(rng || makeRng(city.tick + 11), LINES.hint).replace("{msg}", msg);
    c.sayAt = city.tick;
    c.thought = "하늘의 목소리를 들었다: " + msg;
  });
  return city.hint;
}

function setWatch(city, on) {
  city.watch = !!on;
  addLog(city, city.watch ? "👀 창조주가 조용히 지켜보기로 했다. 개입 없이 관찰만 한다." : "✨ 창조주가 다시 개입할 준비를 한다.", "👀", "creator");
}

/* ══════════════════ 자연 채집 ══════════════════ */
function knowsTech(c, id) { return !!c && (c.techs || []).indexOf(id) >= 0; }

function gatherYield(c, kind) {
  if (kind === "palm") return knowsTech(c, "axe") ? 2 : 1;
  if (kind === "boulder") return knowsTech(c, "pickaxe") ? 2 : 1;
  if (kind === "berrybush") return 1;
  return 1;
}

/* 문명 발명 도감 — 발견/미발견 전체 목록 */
function codexList(city) {
  return RECIPES.map(function (r) {
    var t = city.techs[r.id];
    return {
      id: r.id, name: r.name, emoji: r.emoji, kind: r.kind, formula: r.formula,
      desc: r.desc, discovered: !!t,
      firstBy: t ? t.firstBy : null,
      firstTick: t ? t.firstTick : null,
      knowers: t ? t.knowers.slice() : [],
      knowsCount: t ? t.knowers.length : 0
    };
  });
}

function gatherFromNature(city, c, node) {
  if (!node) return { ok: false, reason: "채집할 것이 없어요" };
  if (!node.ready) return { ok: false, reason: "아직 자라지 않았어요" };
  var def = NATURE_KINDS[node.kind];
  var mat = def.yield;
  var n = gatherYield(c, node.kind);
  addMaterial(c, mat, n);
  node.ready = false;
  node.regrowAt = city.tick + 16 + (node.gx * 3 + node.gy * 5) % 7;
  var mdef = materialDef(city, mat);
  city.stats.gathers = (city.stats.gathers || 0) + 1;
  c.lastGather = city.tick;
  c.joy = clamp(c.joy + 1, 0, 100);
  c.thought = def.name + "에서 " + mdef.name + " " + n + "개를 얻었다.";
  if (node.kind === "berrybush" && c.hunger > 40) {
    c.hunger = clamp(c.hunger - 25, 0, 100);
  }
  remember(c, city, mdef.emoji + " " + mdef.name + " " + n + "개 채집");
  return { ok: true, mat: mat, n: n, emoji: mdef.emoji, name: mdef.name };
}

function regrowNature(city) {
  for (var i = 0; i < city.nature.length; i++) {
    var n = city.nature[i];
    if (!n.ready && city.tick >= n.regrowAt) n.ready = true;
  }
}

/* ══════════════════ 레시피·실험 ══════════════════ */
function recipeKey(mats) {
  return mats.slice().map(function (m) { return String(m); }).sort().join("+");
}
function recipeById(id) {
  for (var i = 0; i < RECIPES.length; i++) if (RECIPES[i].id === id) return RECIPES[i];
  return null;
}
function findRecipe(mats) {
  var key = recipeKey(mats);
  for (var i = 0; i < RECIPES.length; i++) {
    if (recipeKey(RECIPES[i].mats) === key) return RECIPES[i];
  }
  return null;
}
function canUseMats(c, mats) {
  var need = {};
  mats.forEach(function (m) { need[m] = (need[m] || 0) + 1; });
  for (var k in need) if (invCount(c, k) < need[k]) return false;
  return true;
}
function consumeMats(c, mats) {
  for (var i = 0; i < mats.length; i++) takeMaterial(c, mats[i], 1);
}
function needsTechMet(c, recipe) {
  if (!recipe.needsTech) return true;
  for (var i = 0; i < recipe.needsTech.length; i++) if (!knowsTech(c, recipe.needsTech[i])) return false;
  return true;
}
function experimentChance(c, recipe, city) {
  var base = 0.46;
  if (/발명|탐험/.test(c.persona)) base += 0.10;
  if (/놀이/.test(c.persona) && recipe.kind === "play") base += 0.14;
  if (/정원|낚시/.test(c.persona) && /vine|fruit/.test(recipe.mats.join(""))) base += 0.08;
  var tries = (c.attempts && c.attempts[recipe.id]) || 0;
  base += Math.min(0.30, tries * 0.11);
  if (city.hint && city.hint.techId === recipe.id) base += 0.22;
  if (knowsTech(c, "axe") && recipe.id === "rope") base += 0.05;
  return clamp(base, 0.2, 0.95);
}

function discoverTech(city, c, recipe) {
  var t = city.techs[recipe.id];
  var first = false;
  if (!t) {
    first = true;
    t = {
      id: recipe.id, name: recipe.name, emoji: recipe.emoji, kind: recipe.kind,
      desc: recipe.desc, formula: recipe.formula,
      firstBy: c.id, firstTick: city.tick, knowers: []
    };
    city.techs[recipe.id] = t;
    city.stats.discoveries = (city.stats.discoveries || 0) + 1;
  }
  if (t.knowers.indexOf(c.id) < 0) t.knowers.push(c.id);
  if (!knowsTech(c, recipe.id)) c.techs.push(recipe.id);
  c.techs = c.techs.filter(function (x, i, arr) { return arr.indexOf(x) === i; });
  c.discoveries = (c.discoveries || 0) + 1;
  c.joy = clamp(c.joy + 12, 0, 100);
  c.mood = "🤩";
  var bonus = first ? "최초 발명! " : "";
  addLog(city, "💡 " + bonus + c.emoji + " " + c.name + josa(c.name, "이", "가") + " " + recipe.formula +
    " 조합으로 " + recipe.emoji + " " + recipe.name + josa(recipe.name, "을", "를") + " 터득했다 — " + recipe.desc,
    "💡", "discover");
  remember(c, city, "💡 " + recipe.name + " 발명: " + recipe.desc);
  c.memo.push({ tick: city.tick, text: recipe.name + " 완성 · " + recipe.desc });
  if (c.memo.length > 8) c.memo = c.memo.slice(-8);
  return t;
}

function placeRecipeResult(city, c, recipe, rng) {
  if (!recipe.place) return null;
  var spot = null;
  if (recipe.water) {
    /* 섬 전체에서 시민과 가장 가까운, 땅에 붙은 물칸을 찾는다 */
    var bestD = 999;
    for (var wy = 0; wy < GRID; wy++) {
      for (var wx = 0; wx < GRID; wx++) {
        if (!isWater(city, wx, wy) || isPond(city, wx, wy)) continue;
        if (structureAt(city, wx, wy)) continue;
        var landNear = false;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
          if (isLand(city, wx + d[0], wy + d[1])) landNear = true;
        });
        if (!landNear) continue;
        var dd = Math.abs(c.gx - wx) + Math.abs(c.gy - wy);
        if (dd < bestD) { bestD = dd; spot = { gx: wx, gy: wy }; }
      }
    }
  } else if (recipe.id === "cabin") {
    var hut = nearestStructure(city, c, ["hut"]);
    if (hut) {
      hut.kind = "cabin";
      hut.h = STRUCTURE_KINDS.cabin.h;
      hut.upgraded = city.tick;
      addLog(city, "🏠 " + c.name + josa(c.name, "이", "가") + " 오두막에 돌을 채워 " + STRUCTURE_KINDS.cabin.emoji + " 통나무집으로 키웠다!", "🏠", "build");
      city.stats.builds = (city.stats.builds || 0) + 1;
      return hut;
    }
  }
  if (!spot) spot = freeTileNear(city, c, rng || makeRng(city.tick + 7));
  if (!spot) return null;
  var res = placeStructure(city, recipe.place, spot.gx, spot.gy, c.name);
  if (res.ok) {
    city.stats.builds = (city.stats.builds || 0) + 1;
    res.structure.tech = recipe.id;
  }
  return res.ok ? res.structure : null;
}

function inventCustomTech(city, c, mats, rng) {
  rng = rng || makeRng(city.tick + 31);
  var names = mats.map(function (m) { return materialDef(city, m).name; });
  var suffixes = ["결합체", "발명품", "장치", "의식 도구", "부적", "신기한 물건"];
  var name = names[0] + " " + pick(rng, suffixes);
  var id = "invent_" + recipeKey(mats).replace(/[^a-z0-9가-힣]/gi, "_");
  if (city.techs[id]) return null;
  var t = {
    id: id, name: name, emoji: "✨", kind: "tool",
    desc: names.join(" + ") + " 조합으로 즉석에서 만들어 낸 정체불명의 발명품. " + c.persona + "의 감각이 빛났다.",
    formula: mats.map(function (m) { return materialDef(city, m).emoji; }).join(" + "),
    firstBy: c.id, firstTick: city.tick, knowers: [c.id], custom: true
  };
  city.techs[id] = t;
  c.techs.push(id);
  consumeMats(c, mats);
  city.stats.discoveries = (city.stats.discoveries || 0) + 1;
  addLog(city, "💡 " + c.emoji + " " + c.name + josa(c.name, "이", "가") + " " + t.formula + "를 섞어 " +
    t.emoji + " " + t.name + josa(t.name, "을", "를") + " 즉석에서 발명했다! — " + t.desc, "💡", "discover");
  remember(c, city, "✨ " + t.name + " 발명");
  return t;
}

var FAIL_REASONS = [
  "{a}와(과) {b}를 부딪쳐 봤지만 아무 일도 일어나지 않았다",
  "{a}에 {b}를 묶어 봤지만 금방 풀렸다",
  "{a}와(과) {b}를 나란히 놓고 한참 쳐다봤다. 뭔가 빠졌다",
  "{a}를 {b}로 두드렸더니 손만 아팠다",
  "{a}와(과) {b} 사이에서 이상한 냄새만 났다",
  "불씨가 없어서 {a}와(과) {b}는 그냥 재료일 뿐이었다",
  "만들어 보려 했지만 {a}가 부서졌다"
];

function attemptExperiment(city, c, mats, rng) {
  rng = rng || makeRng((city.tick + 13) ^ 0x9e37);
  mats = (mats || []).slice(0, 5);
  if (mats.length < 2 || !canUseMats(c, mats)) {
    return { ok: false, reason: "재료가 부족하다", kind: "invalid" };
  }
  city.stats.experiments = (city.stats.experiments || 0) + 1;
  c.experiments = (c.experiments || 0) + 1;
  c.lastExperiment = city.tick;
  var recipe = findRecipe(mats);
  var tryName = mats.map(function (m) { return materialDef(city, m).emoji + " " + materialDef(city, m).name; }).join(" + ");

  if (!recipe) {
    /* 모르는 조합 — 가끔 즉석 발명, 대개는 실패 */
    var customish = mats.some(function (m) { return !!materialDef(city, m).custom; });
    if (rng() < (customish ? 0.5 : 0.10)) {
      var inv = inventCustomTech(city, c, mats, rng);
      if (inv) return { ok: true, kind: "invent", tech: inv, recipe: null, reason: inv.desc };
    }
    var lost = null;
    if (rng() < 0.45) { lost = pick(rng, mats); takeMaterial(c, lost, 1); }
    c.failures = (c.failures || 0) + 1;
    city.stats.failures = (city.stats.failures || 0) + 1;
    var a = materialDef(city, mats[0]), b = materialDef(city, mats[1] || mats[0]);
    var reason = pick(rng, FAIL_REASONS).replace("{a}", a.name).replace("{b}", b.name);
    addLog(city, "🧪 " + c.name + "의 실험 · " + tryName + " → " + reason +
      (lost ? " (" + materialDef(city, lost).name + " 하나가 망가졌다)" : ""), "💥", "fail");
    c.thought = reason + ". 다른 조합을 생각해 보자.";
    remember(c, city, "실패: " + tryName + " · " + reason);
    return { ok: false, kind: "fail", reason: reason, recipe: null };
  }

  if (!needsTechMet(c, recipe)) {
    var missing = recipe.needsTech.filter(function (id) { return !knowsTech(c, id); })[0];
    var needName = (recipeById(missing) || { name: missing }).name;
    var reason2 = recipe.name + "을(를) 만들려면 " + needName + "이(가) 먼저 필요하다는 걸 깨달았다";
    addLog(city, "🧪 " + c.name + "의 실험 · " + tryName + " → " + reason2, "💥", "fail");
    c.thought = reason2 + ".";
    return { ok: false, kind: "need", reason: reason2, recipe: recipe };
  }

  c.attempts = c.attempts || {};
  var tries = c.attempts[recipe.id] || 0;
  var chance = experimentChance(c, recipe, city);
  var roll = rng();
  var success = roll < chance || tries >= 2;
  c.attempts[recipe.id] = tries + 1;

  if (!success) {
    var lostMat = null;
    if (rng() < 0.3) { lostMat = pick(rng, recipe.mats); takeMaterial(c, lostMat, 1); }
    c.failures = (c.failures || 0) + 1;
    city.stats.failures = (city.stats.failures || 0) + 1;
    var why = pick(rng, [
      recipe.formula + "를 이어 붙이는 각도가 틀렸다",
      recipe.name + "의 형태가 잡히지 않아 흐트러졌다",
      "재료는 맞는데 힘 조절을 못 했다",
      "거의 됐는데 마지막에 무너졌다"
    ]);
    addLog(city, "🧪 " + c.name + "의 실험 · " + recipe.formula + " → " + why + " (실마리 " + (tries + 1) + "/3)" +
      (lostMat ? " · " + materialDef(city, lostMat).name + " 1개 소모" : ""), "💥", "fail");
    c.thought = why + ". 한 번 더 해보면 될 것 같다.";
    remember(c, city, "실패: " + recipe.name + " 시도 " + (tries + 1) + "회");
    return { ok: false, kind: "fail", reason: why, recipe: recipe };
  }

  consumeMats(c, recipe.mats);
  var tech = discoverTech(city, c, recipe);
  var placed = placeRecipeResult(city, c, recipe, rng);
  c.say = pick(rng, LINES.success);
  c.sayAt = city.tick;
  c.thought = recipe.name + "을(를) 터득했다! " + recipe.desc;
  if (recipe.kind === "play") city.stats.plays = (city.stats.plays || 0) + 1;
  return { ok: true, kind: "discover", recipe: recipe, tech: tech, placed: placed };
}

function chooseExperiment(city, c, rng) {
  var kinds = materialKinds(c);
  if (materialTotal(c) < 2) return null;
  var candidates = [];
  for (var i = 0; i < RECIPES.length; i++) {
    var r = RECIPES[i];
    if (knowsTech(c, r.id)) continue;
    if (!canUseMats(c, r.mats)) continue;
    if (!needsTechMet(c, r)) continue;
    candidates.push(r);
  }
  if (city.hint && city.hint.techId) {
    var hinted = recipeById(city.hint.techId);
    if (hinted && candidates.indexOf(hinted) >= 0 && rng() < 0.75) {
      return { mats: hinted.mats.slice(), recipe: hinted, hinted: true };
    }
  }
  if (candidates.length && rng() < 0.72) {
    candidates.sort(function (a, b) { return a.mats.length - b.mats.length; });
    var top = candidates.slice(0, Math.min(4, candidates.length));
    var r2 = pick(rng, top);
    return { mats: r2.mats.slice(), recipe: r2 };
  }
  /* 일부러 엉뚱한 조합도 시도한다 — 실패 관찰이 재미의 절반 */
  var pool = [];
  kinds.forEach(function (k) { for (var n = 0; n < Math.min(3, invCount(c, k)); n++) pool.push(k); });
  if (pool.length < 2) return null;
  var a = pick(rng, pool);
  var b = pick(rng, pool);
  if (a === b && invCount(c, a) < 2) return null;
  return { mats: [a, b], recipe: null, wild: true };
}

function teachTech(city, teacher, learner, rng) {
  var teachable = (teacher.techs || []).filter(function (id) { return !knowsTech(learner, id) && city.techs[id]; });
  if (!teachable.length) return null;
  var techId = pick(rng || makeRng(city.tick + 3), teachable);
  var t = city.techs[techId];
  learner.techs.push(techId);
  if (t.knowers.indexOf(learner.id) < 0) t.knowers.push(learner.id);
  learner.joy = clamp(learner.joy + 6, 0, 100);
  learner.thought = teacher.name + "에게 " + t.name + " 만드는 법을 배웠다.";
  remember(learner, city, "🧑‍🏫 " + t.name + " 전수받음 (" + teacher.name + ")");
  city.stats.teaches = (city.stats.teaches || 0) + 1;
  addLog(city, "🧑‍🏫 " + teacher.emoji + " " + teacher.name + josa(teacher.name, "이", "가") + " " +
    learner.emoji + " " + learner.name + "에게 " + t.emoji + " " + t.name + " 만드는 법을 전수했다! (" +
    t.formula + ")", "🧑‍🏫", "teach");
  return t;
}

/* ══════════════════ AI 두뇌 프롬프트 ══════════════════ */
function describeIsland(city, c, radius) {
  radius = radius || 3;
  var mats = [], people = [], structures = [], nature = [];
  city.items.forEach(function (it) { if (dist(c, it) <= radius) mats.push(it.name + "(" + it.gx + "," + it.gy + ")"); });
  city.citizens.forEach(function (o) { if (o.id !== c.id && dist(c, o) <= radius) people.push(o.name + "(" + o.gx + "," + o.gy + ")"); });
  city.structures.forEach(function (s) { if (dist(c, s) <= radius) structures.push((STRUCTURE_KINDS[s.kind] || {}).name || s.kind); });
  city.nature.forEach(function (n) { if (dist(c, n) <= radius && n.ready) nature.push((NATURE_KINDS[n.kind] || {}).name || n.kind); });
  return { mats: mats, people: people, structures: structures, nature: nature };
}

function buildBrainPrompt(c, city) {
  var w = WEATHERS[city.weather] || WEATHERS.clear;
  var ph = phaseOf(city.clock);
  var inv = inventoryList(city, c);
  var known = (c.techs || []).map(function (id) { return (city.techs[id] || {}).name || id; });
  var system = [
    "너는 'AI 무인도 문명 관찰기'라는 16×16 텅 빈 무인도에 사는 AI 시민 '" + c.name + "'(" + c.emoji + ")이야.",
    "성격: " + c.persona + ". 목표: " + c.goal + ".",
    "너는 이 섬에 건물도 도구도 없이 맨몸으로 내려왔다. 재료를 줍고, 합쳐 보고, 실패하면서 기술을 터득해야 해.",
    "지금은 " + ph.label + "(" + timeLabel(city.clock) + "), 날씨는 " + w.label + ", " + city.day + "일차야.",
    "네가 이미 터득한 기술: " + (known.length ? known.join(", ") : "아무것도 없음") + ".",
    "소지 재료: " + (inv.length ? inv.map(function (x) { return x.emoji + x.name + "×" + x.count; }).join(", ") : "없음") + ".",
    "규칙: 한 번에 한 가지 행동. 모르는 재료 조합도 두려워하지 말고 실험해. 실패해도 괜찮아.",
    "행동은 반드시 아래 JSON 하나만 출력해. 설명·인사·코드블록 없이 JSON만.",
    '{"action":"gather|pickup|experiment|build|play|talk|teach|eat|sleep|wander",',
    '"target":{"gx":0-15,"gy":0-15} 또는 null,',
    '"mats":["재료id","재료id"] (experiment일 때만),',
    '"say":"지금 하고 싶은 말 한마디(한국어, 40자 이내)",',
    '"memo":"관찰 일지에 남길 생각 한 줄(한국어, 50자 이내)",',
    '"invent":"새 조합으로 발명한다면 지어낼 이름(선택)"}',
    "재료 id: log(통나무) stone(돌) vine(덩굴) flint(부싯돌) fruit(열매) ball(공) iron(철광석). 네 소지품에 있는 것만 쓸 수 있어.",
    "말투는 성격에 맞게 짧고 생생하게."
  ].join("\n");
  var state = {
    나: { 이름: c.name, 성격: c.persona, 목표: c.goal, 위치: { gx: c.gx, gy: c.gy }, 구역: districtAt(city, c.gx, c.gy),
          에너지: Math.round(c.energy), 배고픔: Math.round(c.hunger), 기분: Math.round(c.joy),
          소지품: inv.map(function (x) { return { id: x.id, 이름: x.name, 개수: x.count }; }),
          기술: known, 현재고민: c.thought, 최근메모: (c.memo || []).slice(-4).map(function (m) { return m.text; }) },
    섬: { 이름: city.name, 날씨: w.label, 시간: timeLabel(city.clock), 시간대: ph.label, 날짜: city.day + "일차",
          건물: city.structures.map(function (s) { return (STRUCTURE_KINDS[s.kind] || {}).name; }),
          발명된기술: Object.keys(city.techs).length, 인구: city.citizens.length,
          계시: city.hint ? city.hint.text : null },
    주변: describeIsland(city, c, 3),
    이웃: city.citizens.filter(function (o) { return o.id !== c.id; }).map(function (o) {
      return { 이름: o.name, 성격: o.persona, 위치: { gx: o.gx, gy: o.gy }, 기술: (o.techs || []).length };
    }),
    최근사건: city.log.slice(-6).map(function (l) { return l.text; })
  };
  return { system: system, user: JSON.stringify(state) };
}

function parseBrainResponse(text) {
  var fallback = { ok: false, action: "wander", target: null, say: "", memo: "", mats: null };
  if (typeof text !== "string") return fallback;
  var s = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  var a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return fallback;
  var obj;
  try { obj = JSON.parse(s.slice(a, b + 1)); } catch (e) { return fallback; }
  if (!obj || typeof obj !== "object") return fallback;
  var action = String(obj.action || "").toLowerCase().trim();
  if (ACTIONS.indexOf(action) < 0) action = "wander";
  var target = null;
  if (obj.target && typeof obj.target === "object" && isFinite(obj.target.gx) && isFinite(obj.target.gy)) {
    target = { gx: clamp(Math.round(+obj.target.gx), 0, GRID - 1), gy: clamp(Math.round(+obj.target.gy), 0, GRID - 1) };
  }
  var mats = null;
  if (Array.isArray(obj.mats)) {
    mats = obj.mats.filter(function (m) { return typeof m === "string" && /^[a-z0-9_]+$/i.test(m); }).slice(0, 5);
    if (mats.length < 2) mats = null;
  }
  return {
    ok: true, action: action, target: target,
    say: typeof obj.say === "string" ? obj.say.slice(0, 80) : "",
    memo: typeof obj.memo === "string" ? obj.memo.slice(0, 90) : "",
    invent: typeof obj.invent === "string" ? obj.invent.slice(0, 30) : "",
    mats: mats
  };
}

/* LLM이 제안한 커스텀 조합 이름을 반영한다 */
function applyInventName(city, c, mats, name) {
  if (!name) return null;
  var t = inventCustomTech(city, c, mats, makeRng(city.tick + 5));
  if (!t) return null;
  t.name = name;
  addLog(city, "✨ " + c.name + josa(c.name, "이", "가") + " “" + name + "”" + josa(name, "을", "를") + " 즉석에서 지어냈다!", "✨", "discover");
  return t;
}

/* ══════════════════ 데모 두뇌 ══════════════════ */
function decideDemoAction(c, city, rng) {
  var w = WEATHERS[city.weather] || WEATHERS.clear;
  var night = isNightTime(city.clock);
  var campfire = nearestStructure(city, c, ["campfire", "hearth"]);
  var shelter = nearestStructure(city, c, ["cabin", "hut", "hearth"]);
  var playSpot = nearestStructure(city, c, ["hoop", "raft", "dock"]);

  if (c.energy < 20) {
    if (shelter) return { action: "sleep", target: { gx: shelter.gx, gy: shelter.gy }, say: pick(rng, LINES.sleep), memo: "오두막에서 잠들었다" };
    return { action: "rest", target: null, say: "잠깐 누워서 쉬자…", memo: "모래 위에서 눈을 붙였다" };
  }
  if (c.hunger >= 58) {
    if (invCount(c, "fruit") > 0) return { action: "eat", target: null, say: pick(rng, LINES.eat), memo: "열매를 먹고 배를 채웠다" };
    var berry = nearestNature(city, c, ["berrybush"]);
    if (berry) return { action: "gather", target: { gx: berry.gx, gy: berry.gy }, natureId: berry.id, say: "배고파… 열매 찾자", memo: "열매 덤불을 찾아갔다" };
  }
  if ((w.id === "rain" || w.id === "typhoon") && shelter && rng() < 0.75) {
    return { action: "shelter", target: { gx: shelter.gx, gy: shelter.gy }, say: pick(rng, LINES.shelter), memo: "폭우를 피해 오두막으로 들어갔다" };
  }
  if (night && campfire && rng() < 0.7) {
    return { action: "campfire", target: { gx: campfire.gx, gy: campfire.gy }, say: pick(rng, LINES.campfire), memo: "모닥불 옆에 모여 별을 봤다" };
  }
  if (night && shelter && rng() < 0.55) {
    return { action: "sleep", target: { gx: shelter.gx, gy: shelter.gy }, say: pick(rng, LINES.sleep), memo: "오두막에서 잠들었다" };
  }

  var canExperiment = materialKinds(c).length >= 2 && materialTotal(c) >= 2 && city.tick - (c.lastExperiment || -99) >= 2;
  if (canExperiment && rng() < 0.55) {
    var choice = chooseExperiment(city, c, rng);
    if (choice) {
      var expSpot = freeTileNear(city, c, rng) || { gx: c.gx, gy: c.gy };
      return { action: "experiment", target: expSpot, mats: choice.mats, say: pick(rng, LINES.experiment), memo: choice.mats.map(function (m) { return materialDef(city, m).name; }).join("+") + " 실험" };
    }
  }

  var mate = nearestCitizen(city, c);
  if (mate && dist(c, mate) <= 3) {
    var teachable = (c.techs || []).filter(function (id) { return !knowsTech(mate, id); });
    if (teachable.length && rng() < 0.5) {
      return { action: "teach", target: { gx: mate.gx, gy: mate.gy }, mateId: mate.id, say: pick(rng, LINES.teach).replace("{other}", mate.name), memo: mate.name + "에게 기술을 알려줬다" };
    }
  }
  if (city.tick - (c.lastSocial || -99) > 4 && mate && rng() < 0.18) {
    return { action: "talk", target: { gx: mate.gx, gy: mate.gy }, mateId: mate.id, say: pick(rng, LINES.talk).replace("{other}", mate.name), memo: mate.name + "와 이야기했다" };
  }

  if (playSpot && knowsTech(c, "ballgame") && c.joy < 85 && rng() < 0.28) {
    return { action: "play", target: { gx: playSpot.gx, gy: playSpot.gy }, playKind: playSpot.kind, say: pick(rng, LINES.play), memo: "새로 터득한 놀이를 즐겼다" };
  }
  if (playSpot && playSpot.kind === "raft" && rng() < 0.2) {
    return { action: "row", target: { gx: playSpot.gx, gy: playSpot.gy }, say: "뗏목 타자! 🛶", memo: "뗏목을 타고 바다로 나갔다" };
  }

  var item = nearestItem(city, c);
  if (item && rng() < 0.62) {
    return { action: "pickup", target: { gx: item.gx, gy: item.gy }, itemId: item.id, say: pick(rng, LINES.gather).replace("{item}", item.emoji + " " + item.name), memo: item.name + "을 주우러 갔다" };
  }

  var node = nearestNature(city, c);
  if (node && rng() < 0.8) {
    return { action: "gather", target: { gx: node.gx, gy: node.gy }, natureId: node.id, say: pick(rng, LINES.gather).replace("{item}", NATURE_KINDS[node.kind].name), memo: NATURE_KINDS[node.kind].name + "에서 재료를 채집했다" };
  }

  var dest = (rng() < 0.4 && playSpot) ? { gx: playSpot.gx, gy: playSpot.gy } : randomLandTile(city, rng);
  if (!dest) dest = { gx: c.gx, gy: c.gy };
  return { action: "wander", target: dest, say: rng() < 0.25 ? pick(rng, LINES[phaseOf(city.clock).id] || LINES.clear) : "", memo: "" };
}

/* ══════════════════ 행동 큐·실행 ══════════════════ */
function queueAction(city, c, a) {
  if (!a) return;
  c.pending = {
    action: ACTIONS.indexOf(a.action) >= 0 ? a.action : "wander",
    target: a.target || null,
    say: a.say || "", memo: a.memo || "",
    mats: a.mats || null, itemId: a.itemId, natureId: a.natureId,
    mateId: a.mateId, playKind: a.playKind, invent: a.invent || null
  };
  c.action = c.pending.action;
  c.path = null;
  c.route = null;
  c.thinking = false;
  c.apiWait = 0;
  if (a.say) { c.say = a.say; c.sayAt = city.tick; }
  if (a.target && inBounds(a.target.gx, a.target.gy)) c.target = { gx: a.target.gx, gy: a.target.gy };
  else c.target = null;
}

function remember(c, city, text) {
  if (!text) return;
  var last = c.memory[c.memory.length - 1];
  if (last && last.text === text) return;
  c.memory.push({ tick: city.tick, text: text });
  if (c.memory.length > 24) c.memory = c.memory.slice(-24);
}

function resolveAction(city, c, rng) {
  var a = c.pending;
  if (!a) return [];
  var out = [];
  c.pending = null;
  c.action = "idle";
  c.path = null;
  c.route = null;

  switch (a.action) {
    case "experiment": {
      var mats = a.mats && a.mats.length >= 2 ? a.mats : (chooseExperiment(city, c, rng) || {}).mats;
      if (mats && mats.length >= 2) {
        var res = attemptExperiment(city, c, mats, rng);
        if (res.ok && a.invent && res.tech && res.tech.custom) {
          res.tech.name = String(a.invent).slice(0, 30);
          if (city.techs[res.tech.id]) city.techs[res.tech.id].name = res.tech.name;
          addLog(city, "✨ " + c.name + josa(c.name, "이", "가") + " 방금 만든 것에 “" + res.tech.name + "”" +
            josa(res.tech.name, "이라는", "라는") + " 이름을 붙였다!", "✨", "discover");
        }
        if (res.ok) out.push(ev("💡", c.name + " 발명!"));
        else out.push(ev("💥", c.name + " 실험 실패"));
      }
      break;
    }
    case "gather": {
      var node = null;
      if (a.natureId) {
        for (var i = 0; i < city.nature.length; i++) if (city.nature[i].id === a.natureId) node = city.nature[i];
      }
      if (!node) node = natureAt(city, c.gx, c.gy);
      var g = gatherFromNature(city, c, node);
      if (g.ok) {
        c.say = g.emoji + " " + g.name + " " + g.n + "개 획득!";
        c.sayAt = city.tick;
        out.push(ev(g.emoji, c.name + " · " + g.name + " +" + g.n));
        addLog(city, "🌿 " + c.name + josa(c.name, "이", "가") + " " + NATURE_KINDS[node.kind].name + "에서 " + g.emoji + " " + g.name + " " + g.n + "개를 채집했다.", "🌿", "gather");
      } else {
        c.thought = g.reason;
      }
      break;
    }
    case "pickup": {
      var it = itemAt(city, c.gx, c.gy);
      if (!it && a.itemId) {
        for (var q = 0; q < city.items.length; q++) if (city.items[q].id === a.itemId) it = city.items[q];
      }
      if (it && sameTile(it, c)) {
        addMaterial(c, it.mat || it.kind, 1);
        var def = materialDef(city, it.mat || it.kind);
        city.items.splice(city.items.indexOf(it), 1);
        c.joy = clamp(c.joy + 2, 0, 100);
        c.thought = def.name + "을 주웠다. 뭘 만들 수 있을까?";
        remember(c, city, def.emoji + " " + def.name + " 획득");
        c.say = def.emoji + " " + def.name + " 발견!";
        c.sayAt = city.tick;
        addLog(city, "🎁 " + c.name + josa(c.name, "이", "가") + " " + def.emoji + " " + def.name + josa(def.name, "을", "를") + " 주웠다.", "🎁", "gather");
        out.push(ev(def.emoji, c.name + " · " + def.name + " 획득"));
      }
      break;
    }
    case "eat": {
      if (takeMaterial(c, "fruit", 1)) {
        c.hunger = clamp(c.hunger - 55, 0, 100);
        c.energy = clamp(c.energy + 18, 0, 100);
        c.joy = clamp(c.joy + 5, 0, 100);
        c.say = pick(rng, LINES.eat);
        c.sayAt = city.tick;
        c.thought = "열매를 먹고 배가 불렀다.";
        addLog(city, "🍎 " + c.name + josa(c.name, "이", "가") + " 열매를 먹고 기운을 냈다.", "🍎", "life");
      } else {
        c.hunger = clamp(c.hunger - 20, 0, 100);
        c.thought = "먹을 게 없어서 침만 삼켰다.";
        addLog(city, "😖 " + c.name + josa(c.name, "이", "가") + " 먹을 열매가 없어 배를 곯았다.", "😖", "life");
      }
      break;
    }
    case "sleep": {
      c.energy = clamp(c.energy + 45, 0, 100);
      c.sleeping = true;
      c.say = pick(rng, LINES.sleep);
      c.sayAt = city.tick;
      c.thought = "푹 잤다. 내일은 더 많이 만들자.";
      addLog(city, "😴 " + c.name + josa(c.name, "이", "가") + " " + (a.target ? "지붕 아래에서 " : "모래 위에서 ") + "잠들었다.", "😴", "life");
      break;
    }
    case "rest": {
      c.energy = clamp(c.energy + 15, 0, 100);
      c.thought = "잠깐 쉬면서 숨을 골랐다.";
      addLog(city, "☕ " + c.name + josa(c.name, "이", "가") + " 잠시 쉬어 갔다.", "☕", "life");
      break;
    }
    case "campfire": {
      c.energy = clamp(c.energy + 10, 0, 100);
      c.joy = clamp(c.joy + 9, 0, 100);
      c.thought = "모닥불 옆은 따뜻하고 좋다. 다들 모여든다.";
      c.say = pick(rng, LINES.campfire);
      c.sayAt = city.tick;
      city.citizens.forEach(function (o) {
        if (o.id !== c.id && dist(o, c) <= 2) o.joy = clamp(o.joy + 3, 0, 100);
      });
      addLog(city, "🔥 " + c.name + josa(c.name, "이", "가") + " 모닥불 곁에서 모두와 이야기를 나눴다.", "🔥", "life");
      break;
    }
    case "shelter": {
      c.joy = clamp(c.joy - 3, 0, 100);
      c.thought = "비를 피했다. 밖은 무섭다.";
      c.say = pick(rng, LINES.shelter);
      c.sayAt = city.tick;
      addLog(city, "🛖 " + c.name + josa(c.name, "이", "가") + " 지붕 아래로 대피했다.", "🛖", "life");
      break;
    }
    case "play": {
      c.joy = clamp(c.joy + 16, 0, 100);
      c.energy = clamp(c.energy - 4, 0, 100);
      c.thought = "해보니 재밌다! 이게 놀이구나.";
      c.say = pick(rng, LINES.play);
      c.sayAt = city.tick;
      city.stats.plays = (city.stats.plays || 0) + 1;
      city.citizens.forEach(function (o) {
        if (o.id !== c.id && dist(o, c) <= 3) o.joy = clamp(o.joy + 4, 0, 100);
      });
      addLog(city, "🏀 " + c.name + josa(c.name, "이", "가") + " 새로 터득한 놀이를 즐긴다. 옆에서 구경하다 같이 뛰어든다!", "🎲", "play");
      break;
    }
    case "row": {
      c.joy = clamp(c.joy + 20, 0, 100);
      c.thought = "뗏목이 물 위에 뜬다! 섬 밖 세상은 넓다.";
      c.say = "파도 타자! 🛶";
      c.sayAt = city.tick;
      addLog(city, "🛶 " + c.name + josa(c.name, "이", "가") + " 뗏목을 타고 바다로 나갔다. 돌아오는 길에 수평선을 오래 바라봤다.", "🎲", "play");
      break;
    }
    case "teach": {
      var mate = findCitizen(city, a.mateId) || nearestCitizen(city, c);
      if (mate) {
        var taught = teachTech(city, c, mate, rng);
        if (taught) { out.push(ev("🧑‍🏫", c.name + " → " + mate.name)); }
      }
      break;
    }
    case "talk": {
      var other = findCitizen(city, a.mateId) || nearestCitizen(city, c);
      if (other) {
        c.lastSocial = city.tick;
        other.lastSocial = city.tick;
        c.joy = clamp(c.joy + 4, 0, 100);
        if (rng() < 0.4) teachTech(city, other, c, rng);
        else addLog(city, "💬 " + c.name + "와 " + other.name + josa(other.name, "이", "가") + " 잠깐 이야기를 나눴다.", "💬", "talk");
      }
      break;
    }
    case "build": {
      var b = freeTileNear(city, c, rng);
      if (b) placeStructure(city, "campfire", b.gx, b.gy, c.name);
      break;
    }
    default: break;
  }
  if (a.memo) {
    remember(c, city, a.memo);
    if (c.thought === "" || c.action === "idle") c.thought = a.memo;
  }
  return out;
}

/* ══════════════════ 시민 한 명 진행 ══════════════════ */
function stepCitizen(c, city, rng) {
  var out = [];
  var w = WEATHERS[city.weather] || WEATHERS.clear;

  /* 배고픔·기력 자연 변화 */
  c.hunger = clamp(c.hunger + 0.8, 0, 100);
  var drain = w.energy * 0.34;
  if (c.sleeping) drain -= 0.4;
  if (structureAt(city, c.gx, c.gy)) drain -= 0.2;
  c.energy = clamp(c.energy - Math.max(0, drain), 0, 100);
  if (c.sleeping && c.energy > 65) c.sleeping = false;

  /* 대기 중이면 목표로 이동 */
  if (c.pending && c.target) {
    if (sameTile(c, c.target) || (c.pending.action === "gather" && c.pending.natureId && sameTile(c, c.target))) {
      out = resolveAction(city, c, rng);
      return out;
    }
    ensurePath(c, city);
    if (c.path && c.path.length) {
      var next = c.path.shift();
      if (next.gx !== c.gx) c.facing = next.gx > c.gx ? 1 : -1;
      c.gx = next.gx; c.gy = next.gy;
      c.stepPhase += 0.5;
      return out;
    }
    if (c.path === null) {
      /* 길이 없으면 그 자리에서 시도한다 */
      out = resolveAction(city, c, rng);
      return out;
    }
  }
  if (c.pending && !c.target) {
    out = resolveAction(city, c, rng);
    return out;
  }

  /* 개별 API 두뇌 — 응답이 올 때까지 스스로 판단하지 않고 기다린다 */
  if (brainActive(c) && city.tick >= (c.apiFallbackUntil || 0)) {
    c.thinking = true;
    c.apiWait = (c.apiWait || 0) + 1;
    if (c.apiWait <= 22) return out;
    c.thinking = false;
    c.apiWait = 0;
  }

  /* 새 행동 결정 */
  var a = decideDemoAction(c, city, rng);
  if (a) {
    queueAction(city, c, a);
    if (!a.target) return resolveAction(city, c, rng);
  }
  return out;
}

/* ══════════════════ 섬 한 틱 ══════════════════ */
function stepIsland(city, rng) {
  rng = rng || makeRng((city.tick * 2654435761) >>> 0);
  city.tick += 1;
  if (city.autoTime) {
    city.clock = normalizeClock(city.clock + MINUTES_PER_TICK);
    if (city.clock < MINUTES_PER_TICK) city.day += 1;
  }
  regrowNature(city);

  var events = [];
  for (var i = 0; i < city.citizens.length; i++) {
    var c = city.citizens[i];
    var e = stepCitizen(c, city, rng);
    for (var k = 0; k < e.length; k++) events.push(e[k]);
  }

  /* 밤이 되면 모닥불 곁에 모이는 잔잔한 연출 */
  if (isNightTime(city.clock) && city.weather === "clear" && city.tick % 6 === 0) {
    var fire = findStructure(city, "campfire");
    if (fire) {
      var nearby = city.citizens.filter(function (p) { return dist(p, fire) <= 2; }).length;
      if (nearby >= 2) addLog(city, "🔥 모닥불 곁에 " + nearby + "명이 모여 별과 파도를 이야기한다.", "🔥", "life");
    }
  }
  if (city.weather === "rain" && city.tick % 9 === 0) {
    addLog(city, "🌧️ 폭우가 계속된다. 오두막이 없는 시민은 나뭇잎을 엮어 머리를 가린다.", "🌧️", "weather");
  }
  if (city.weather === "typhoon" && city.tick % 7 === 0) {
    addLog(city, "⛈️ 태풍이 몰아친다! 파도가 모래사장까지 하얗게 부서진다.", "⛈️", "weather");
  }
  return events;
}

/* ══════════════════ 저장·불러오기 ══════════════════ */
function exportState(city) {
  return JSON.stringify({
    version: STATE_VERSION,
    name: city.name,
    map: city.map,
    weather: city.weather,
    clock: city.clock,
    day: city.day,
    autoTime: city.autoTime,
    tick: city.tick,
    structures: city.structures,
    items: city.items,
    nature: city.nature,
    citizens: city.citizens.map(function (c) {
      return Object.assign({}, c, {
        techs: (c.techs || []).filter(function (x, i, a) { return a.indexOf(x) === i; })
      });
    }),
    techs: city.techs,
    customMats: city.customMats,
    log: city.log.slice(-140),
    nextId: city.nextId,
    hint: city.hint,
    watch: city.watch,
    stats: city.stats
  });
}

function importState(json, opts) {
  try {
    var raw = typeof json === "string" ? JSON.parse(json) : json;
    if (!raw || !Array.isArray(raw.citizens)) return null;
    var city = createIsland(Object.assign({ seed: 1, citizens: raw.citizens.length }, opts || {}));
    if (Array.isArray(raw.map) && raw.map.length === GRID) city.map = raw.map.slice();
    if (WEATHERS[raw.weather]) city.weather = raw.weather;
    if (isFinite(raw.clock)) city.clock = normalizeClock(+raw.clock);
    if (isFinite(raw.day)) city.day = Math.max(1, Math.round(+raw.day));
    city.autoTime = raw.autoTime !== false;
    if (isFinite(raw.tick)) city.tick = Math.max(0, Math.round(+raw.tick));
    city.nextId = isFinite(raw.nextId) ? Math.max(1, Math.round(+raw.nextId)) : city.nextId;
    city.structures = Array.isArray(raw.structures) ? raw.structures.filter(function (s) { return s && STRUCTURE_KINDS[s.kind]; }) : [];
    city.items = Array.isArray(raw.items) ? raw.items.filter(function (it) { return it && it.mat; }) : [];
    city.nature = Array.isArray(raw.nature) ? raw.nature.filter(function (n) { return n && NATURE_KINDS[n.kind]; }) : [];
    city.customMats = raw.customMats && typeof raw.customMats === "object" ? raw.customMats : {};
    city.techs = raw.techs && typeof raw.techs === "object" ? raw.techs : {};
    city.log = Array.isArray(raw.log) ? raw.log.slice(-140) : [];
    city.hint = raw.hint && raw.hint.text ? raw.hint : null;
    city.watch = !!raw.watch;
    city.stats = Object.assign(city.stats, raw.stats || {});
    city.citizens = raw.citizens.map(function (src, index) {
      var base = makeCitizen(index, city, makeRng(index + 1));
      var c = Object.assign(base, src || {});
      c.inventory = (src && src.inventory && typeof src.inventory === "object") ? src.inventory : {};
      c.techs = Array.isArray(src && src.techs) ? src.techs.filter(function (x, i, a) { return a.indexOf(x) === i; }) : [];
      c.memory = Array.isArray(src && src.memory) ? src.memory.slice(-24) : base.memory;
      c.memo = Array.isArray(src && src.memo) ? src.memo.slice(-8) : [];
      c.brain = normalizeBrain(src && src.brain);
      c.pending = null; c.path = null; c.target = null; c.route = null;
      c.thinking = false; c.apiWait = 0;
      c.apiFallbackUntil = 0;
      c.gx = clamp(Math.round(c.gx || 7), 0, GRID - 1);
      c.gy = clamp(Math.round(c.gy || 7), 0, GRID - 1);
      if (!tileStandable(city, c.gx, c.gy)) {
        var spot = startTiles()[index % 8];
        c.gx = spot.gx; c.gy = spot.gy;
      }
      return c;
    });
    return city;
  } catch (e) { return null; }
}

/* @@ISLAND_CORE_END@@ */
