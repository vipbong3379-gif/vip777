/* @@LOTTO_CORE_START@@ */
/* ═══════════════════════════════════════════════════════════════
   🍀 AI 로또복권 번호 발급기 — 엔진(core)
   · 역대 동행복권 로또 6/45 실제 당첨번호(1회~최신) 통계
   · 4가지 추첨 엔진: 다중통계 · 주파수 공명 · 이변번호 · 두꺼비
   · 고정수/제외수 규칙, 발급 내역, 5개 AI 제공사 호출
   UI(app.js)와 3D(three3d.js)는 이 파일의 함수만 쓴다.
   ═══════════════════════════════════════════════════════════════ */

var LOTTO_MIN = 1;
var LOTTO_MAX = 45;
var LOTTO_PICK = 6;
var MAX_FIXED = 5;              /* 고정수는 최대 5개 — 6개를 다 고정하면 추첨이 아니다 */
var MAX_EXCLUDE = 39;           /* 제외수 최대 39개 — 6개는 남겨야 한다 */
var HISTORY_KEY = "lotto_history_v1";
var KEYS_KEY = "lotto_ai_keys_v1";
var EXTRA_KEY = "lotto_extra_draws_v1";
var HISTORY_MAX = 60;

var LOTTO_DISCLAIMER =
  "통계·AI·시뮬레이션은 재미와 참고용이며 실제 당첨을 보장하지 않습니다.";

var MODES = [
  { id: "multi",    emoji: "🌌", name: "다중통계",  tag: "다중우주 반복 소거",
    desc: "실제 당첨 통계 → 2차 재통계 → 다중우주 수렴" },
  { id: "freq",     emoji: "〰️", name: "주파수",    tag: "3·6·9·369·639·963Hz 우주 공명",
    desc: "3/6/9/369/639/963Hz — 파동 간섭에서 가장 강하게 울리는 6개" },
  { id: "anomaly",  emoji: "🌪️", name: "이변번호",  tag: "최저 확률 역추적",
    desc: "통계상 가장 안 나올 것 같은 조합" },
  { id: "toad",     emoji: "🐸", name: "황금두꺼비", tag: "3D 황금 연못 디오라마",
    desc: "황금 두꺼비가 삼키고 💩로 배출" },
  { id: "committee", emoji: "🏛️", name: "AI 위원회", tag: "2~5인 가변 위원회 · 공통 번호",
    desc: "키를 넣은 수만큼 2~5인 위원이 각자 6개를 뽑고, 겹친 번호를 모은다" },
  { id: "pair",      emoji: "⚛️", name: "1:1 공명", tag: "직전 회차 1:1 짝 · 정밀 스캔",
    desc: "직전 회차 당첨번호 6개가 저마다 가장 강하게 공명하는 숫자 1개씩을 불러낸다" }
];

/* ═══════════════ 두꺼비 동작 타이머 (v2 슬로우 · v6 무떨림) ═══════════════
   v1은 한 공에 2.59초(0.45+0.32+0.38+0.26+0.30+0.36+0.52)였다.
   v2는 5.34초로 약 2.06배 느리고 차분하다. 화면의 🐢/⚡ 토글이 배속을 바꾼다.
   v6: 단계 문구는 여기 한 곳에서만 만든다. 응가(poop) 전에는 번호를 말하지 않는다. */
var TOAD_PHASE_CAPTIONS = {
  idle:    "🐸 천천히 두리번…",
  look:    "🎯 공 하나를 노리는 중…",
  tongue:  "👅 혀로 낚아챈다!",
  retract: "🌀 공을 감아온다…",
  swallow: "😮 꿀꺽! 과연 몇 번일까?",
  strain:  "😤 으응… 힘주는 중!",
  poop:    "💩 퐁!"
};
var TOAD_PHASES = [
  { id: "idle",    dur: 0.92, msg: TOAD_PHASE_CAPTIONS.idle },
  { id: "look",    dur: 0.74, msg: TOAD_PHASE_CAPTIONS.look },
  { id: "tongue",  dur: 0.82, msg: TOAD_PHASE_CAPTIONS.tongue },
  { id: "retract", dur: 0.60, msg: TOAD_PHASE_CAPTIONS.retract },
  { id: "swallow", dur: 0.66, msg: TOAD_PHASE_CAPTIONS.swallow },
  { id: "strain",  dur: 0.74, msg: TOAD_PHASE_CAPTIONS.strain },
  { id: "poop",    dur: 0.86, msg: TOAD_PHASE_CAPTIONS.poop }
];
var TOAD_V1_PER_BALL = 2.592;
var TOAD_SPEEDS = { slow: { id: "slow", label: "🐢 차분", value: 1.0 }, fast: { id: "fast", label: "⚡ 빠르게", value: 1.7 } };
function toadPhaseTotal() {
  var s = 0;
  for (var i = 0; i < TOAD_PHASES.length; i++) s += TOAD_PHASES[i].dur;
  return s;
}
function toadBallSeconds(mode) {
  var sp = TOAD_SPEEDS[mode] || TOAD_SPEEDS.slow;
  return toadPhaseTotal() / sp.value;
}
function toadSlowRatio() { return toadPhaseTotal() / TOAD_V1_PER_BALL; }

/* ── v6 번호 스포일러 차단 ──
   두꺼비가 공을 찾고·감고·삼키고·힘줄 때까지는 번호를 모른 채 흐르고,
   응가(poop)로 공이 톡 튀어나오는 순간에만 번호를 공개한다. */
function toadCaption(phase, num) {
  if (phase === "poop") return "💩 퐁! " + num + "번 등장!";
  return TOAD_PHASE_CAPTIONS[phase] || TOAD_PHASE_CAPTIONS.idle;
}

/* ── v6 떨림 제거 ──
   예전에는 힘주기에서 프레임마다 난수를 더해 두꺼비가 달달달 떨었고,
   그 떨림 값이 끝나도 0으로 돌아오지 않아 대기·이동·종료에서도 계속 떨렸다.
   이제 두꺼비는 0.7Hz 의 묵직한 호흡만 하고, 힘주기는 배가 천천히 부푸는 곡선이다. */
var TOAD_BREATH_HZ = 0.7;
function toadBreath(t) { return Math.sin(2 * Math.PI * TOAD_BREATH_HZ * t); }
function toadBreathOffset(t, amp) { return toadBreath(t) * (amp == null ? 0.016 : amp); }
/* 힘주기 팽창 — 0→1 로 단조 증가하는 부드러운 곡선(떨림 없음) */
function toadStrainSwell(p) { p = clamp(p, 0, 1); return p * p * (3 - 2 * p); }
/* 두꺼비 몸짓 한 프레임 — 3D·2D·테스트가 같은 값을 쓴다. 난수·고주파 성분 없음. */
function toadMotion(t, opt) {
  opt = opt || {};
  var breath = toadBreath(t);
  var squat = opt.squat || 0, hop = opt.hop || 0, belly = opt.belly || 0, move = opt.move || 0;
  return {
    breath: breath,
    x: -move * 0.12,
    y: breath * 0.016 + hop - squat * 0.09,
    z: move * 0.05,
    rollZ: breath * 0.006 - squat * 0.03,
    pitchX: hop * 0.12 - squat * 0.05,
    scaleX: 1 + belly * 0.05 + squat * 0.04,
    scaleY: 1 - squat * 0.08 + belly * 0.02,
    scaleZ: 1 + belly * 0.04 + squat * 0.04
  };
}
var MODE_LABEL = { multi: "🌌 다중통계", freq: "〰️ 주파수", anomaly: "🌪️ 이변번호", toad: "🐸 황금두꺼비", committee: "🏛️ AI 위원회", pair: "⚛️ 1:1 공명", total: "⭐ 내 관심표" };

/* ═══════════════ v12: 🐸 유리 통 속 버블 회전 ═══════════════
   두꺼비의 유리 항아리 안 45개 공이 수조 속 거품처럼 바닥에서 위로 떠오르며
   나선(소용돌이)을 그린다. 예전에는 중력만 있어 공이 아래에 가라앉아 있었다.
   · lift  0→1 : 바닥(0.44)에서 물 높이(2.86)까지 한 번 떠오르는 진행도
   · ang        : 공마다 다른 박자(황금각)로 도는 나선 각도 — 다 같이 돌지 않는다
   · radius     : 아래·위에서는 좁고 가운데에서 넓어지는 수조 단면
   · speed      : 두꺼비가 삼킬 때(swallow) 커지면 회오리가 빨라진다
   순수 함수이므로 3D·2D·테스트가 같은 값을 쓴다. */
var TOAD_BUBBLE = {
  floor: 0.50,
  height: 2.20,
  rise: 0.30,          /* 초당 떠오르는 비율(0~1) — 차분한 수조 */
  riseHz: 0.21,        /* 위아래로 살짝 흔들리는 부력 박자 */
  swirl: 0.52,         /* 초당 나선 회전(라디안) */
  turns: 1.35,         /* 한 번 떠오르는 동안 감기는 바퀴 수 */
  radius: 1.02,        /* 가운데에서의 최대 반지름(항아리 안벽 1.32 보다 안쪽) */
  minRadius: 0.36,     /* 아래·위에서 조여드는 반지름 */
  exciteBoost: 2.4,    /* 삼킬 때 회오리 배속 */
  bubbleCount: 44,     /* 기포 파티클 수 */
  bubbleRise: 0.55     /* 기포가 떠오르는 속도 */
};
/* 번호마다 다른 박자 — 황금각(137.5°) */
function toadBubblePhase(i) { return ((i * 2.399963229728653) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2); }

function toadBubbleMotion(i, t, opt) {
  opt = opt || {};
  var speed = opt.speed == null ? 1 : Math.max(0.2, Number(opt.speed) || 1);
  var ph = toadBubblePhase(i);
  var travels = t * TOAD_BUBBLE.rise * speed + ph / (Math.PI * 2);
  var lift = travels - Math.floor(travels);                     /* 0→1 반복 */
  var y = TOAD_BUBBLE.floor + lift * TOAD_BUBBLE.height;
  /* 위아래 부력 흔들림 — 떠오르는 결을 거스르지 않게 작게 */
  y += Math.sin(t * Math.PI * 2 * TOAD_BUBBLE.riseHz + ph) * 0.055;
  var shape = Math.sin(lift * Math.PI);                          /* 0(바닥) → 1(가운데) → 0(위) */
  /* 공마다 조금씩 다른 반지름 — 한 줄로 줄 서지 않고 수조를 채운다 */
  var spread = 0.84 + 0.16 * Math.sin(i * 1.73 + 0.6);
  var radius = (TOAD_BUBBLE.minRadius + (TOAD_BUBBLE.radius - TOAD_BUBBLE.minRadius) * shape) * spread;
  var ang = toadBubblePhase(i) + t * TOAD_BUBBLE.swirl * speed + lift * TOAD_BUBBLE.turns * Math.PI * 2;
  return {
    x: Math.cos(ang) * radius,
    y: y,
    z: Math.sin(ang) * radius,
    ang: ang,
    lift: lift,
    radius: radius,
    speed: speed
  };
}
/* 삼킬 때 회오리 배속 — 1 → 1+부스트 (0.5초 동안 부드럽게) */
function toadBubbleSpeed(swallowPulse) {
  var p = clamp(Number(swallowPulse) || 0, 0, 1);
  return 1 + p * (TOAD_BUBBLE.exciteBoost - 1);
}
/* 기포 파티클 한 개 — i 번째 기포의 시작 위치와 떠오르는 위상 */
function toadBubbleSpark(i, t, opt) {
  opt = opt || {};
  var speed = opt.speed == null ? 1 : Math.max(0.2, Number(opt.speed) || 1);
  var ph = toadBubblePhase(i * 3 + 1);
  var travels = t * TOAD_BUBBLE.bubbleRise * speed * (0.6 + (i % 7) * 0.08) + ph;
  var lift = travels - Math.floor(travels);
  var ang = ph + t * 0.8 * speed;
  var radius = 0.16 + (i % 9) * 0.09;
  return { x: Math.cos(ang) * radius, y: TOAD_BUBBLE.floor + lift * TOAD_BUBBLE.height, z: Math.sin(ang) * radius, lift: lift };
}

/* ═══════════════ v12: 🐸 대기 중 폴짝폴짝 ═══════════════
   번호 발급 전(idle)에도 두꺼비가 돌 위에서 일정 리듬으로 1~2번 폴짝 뛰고 착지한다.
   착지 순간에는 몸이 살짝 주저앉고 배가 출렁인다. 세 번째 바퀴는 한 번만 뛴다.
   순수 함수 — 3D·2D·테스트가 같은 값을 쓴다. */
var TOAD_IDLE_HOP = {
  period: 3.2,      /* 한 바퀴(초) */
  hopDur: 0.66,     /* 한 번 뛰는 체공 시간 */
  gap: 0.24,        /* 두 번 뛸 때 사이 간격 */
  height: 0.34,     /* 점프 높이 */
  belly: 0.30,      /* 착지 후 배 출렁임 */
  landDur: 0.55     /* 착지 여운 */
};
function toadIdleJump(t, offset, dur) {
  var p = (t - offset) / dur;
  if (!(p >= 0 && p <= 1)) return null;
  var s = Math.sin(p * Math.PI);
  return {
    hop: s * TOAD_IDLE_HOP.height,
    /* 이륙은 8자로 늘고 착지는 주저앉는다 */
    squat: -0.22 * s + (p > 0.8 ? (p - 0.8) * 1.6 : 0),
    move: 0.30 * s,
    airborne: p > 0.04 && p < 0.96
  };
}
function toadIdleHop(t) {
  var P = TOAD_IDLE_HOP.period;
  var cyc = Math.floor(t / P);
  var local = t - cyc * P;
  var jumps = (cyc % 3 === 2) ? 1 : 2;      /* 가끔은 한 번만 폴짝 */
  var out = { hop: 0, squat: 0, belly: 0, move: 0, airborne: false, jump: 0, cycle: cyc };
  for (var i = 0; i < jumps; i++) {
    var start = i * (TOAD_IDLE_HOP.hopDur + TOAD_IDLE_HOP.gap);
    var j = toadIdleJump(local, start, TOAD_IDLE_HOP.hopDur);
    if (j) {
      out.hop = Math.max(out.hop, j.hop);
      out.squat = Math.min(out.squat, j.squat);
      out.move = Math.max(out.move, j.move);
      out.airborne = out.airborne || j.airborne;
      out.jump = i + 1;
    }
    /* 착지 — 주저앉았다 일어나고 배가 출렁 */
    var land = local - (start + TOAD_IDLE_HOP.hopDur);
    if (land >= 0 && land < TOAD_IDLE_HOP.landDur) {
      var d = 1 - land / TOAD_IDLE_HOP.landDur;
      out.squat = Math.max(out.squat, 0.34 * d * Math.cos(land * 14));
      out.belly = Math.max(out.belly, TOAD_IDLE_HOP.belly * d * Math.abs(Math.sin(land * 13)));
    }
  }
  return out;
}

/* 동행복권 공식 공 색상 (1~10 노랑 · 11~20 파랑 · 21~30 빨강 · 31~40 회색 · 41~45 초록) */
var BALL_COLORS = ["#fbc400", "#69c8f2", "#ff7272", "#aaaaaa", "#b0d840"];
function ballColor(n) {
  if (n <= 10) return BALL_COLORS[0];
  if (n <= 20) return BALL_COLORS[1];
  if (n <= 30) return BALL_COLORS[2];
  if (n <= 40) return BALL_COLORS[3];
  return BALL_COLORS[4];
}
function ballTextColor(n) { return n <= 10 || n >= 41 ? "#3a2a00" : "#ffffff"; }

/* ═══════════════ 데이터베이스 ═══════════════ */

function parseRawDraws(raw) {
  var out = [];
  if (!raw || !raw.length) return out;
  for (var i = 0; i < raw.length; i++) {
    var r = raw[i];
    if (!r || r.length < 4) continue;
    var nums = (r[2] || []).slice().sort(function (a, b) { return a - b; });
    if (nums.length !== 6) continue;
    out.push({ no: r[0], date: r[1], nums: nums, bonus: r[3] || 0 });
  }
  out.sort(function (a, b) { return a.no - b.no; });
  return out;
}

function mergeDraws(base, extra) {
  var map = {};
  var out = [];
  var i;
  for (i = 0; i < base.length; i++) map[base[i].no] = base[i];
  for (i = 0; extra && i < extra.length; i++) {
    var e = extra[i];
    if (!e || !e.no || !e.nums || e.nums.length !== 6) continue;
    map[e.no] = { no: e.no, date: e.date || "", nums: e.nums.slice().sort(function (a, b) { return a - b; }), bonus: e.bonus || 0 };
  }
  for (var k in map) if (Object.prototype.hasOwnProperty.call(map, k)) out.push(map[k]);
  out.sort(function (a, b) { return a.no - b.no; });
  return out;
}

function validateDrawInput(no, nums, bonus) {
  var n = Number(no);
  if (!n || n < 1 || n > 9999 || Math.floor(n) !== n) return { ok: false, message: "회차는 1~9999 사이 숫자로 넣어 주세요." };
  var list = String(nums).split(/[^0-9]+/).filter(Boolean).map(Number);
  if (list.length !== 6) return { ok: false, message: "당첨번호 6개를 넣어 주세요." };
  var seen = {};
  for (var i = 0; i < list.length; i++) {
    var v = list[i];
    if (v < 1 || v > 45) return { ok: false, message: "번호는 1~45 사이여야 합니다." };
    if (seen[v]) return { ok: false, message: "같은 번호가 두 번 들어갔습니다." };
    seen[v] = 1;
  }
  var b = Number(bonus) || 0;
  if (b && (b < 1 || b > 45)) return { ok: false, message: "보너스 번호는 1~45 사이여야 합니다." };
  if (b && seen[b]) return { ok: false, message: "보너스 번호가 당첨번호와 겹칩니다." };
  return { ok: true, draw: { no: n, date: "", nums: list.sort(function (a, c) { return a - c; }), bonus: b } };
}

/* ═══════════════ 통계 ═══════════════ */

function computeStats(draws) {
  var N = draws.length;
  var freq = zeros(46), recent20 = zeros(46), recent52 = zeros(46), lastIdx = zeros(46);
  var i, j, n;
  for (n = 0; n <= 45; n++) lastIdx[n] = -1;
  var sums = [], odds = [], highs = [], cons = [], acs = [], endDup = [], decMax = [], endCounts = [];
  var pairs = [];
  for (i = 0; i <= 45; i++) pairs.push(zeros(46));
  var decadeTotals = zeros(6), endTotals = zeros(10);
  var sumHist = {}, oddHist = {}, consHist = {}, acHist = {}, endDupHist = {}, decMaxHist = {};

  for (i = 0; i < N; i++) {
    var d = draws[i];
    var odd = 0, high = 0, sum = 0, cp = 0, ac, edup = 0;
    var dec = zeros(6), ends = zeros(10);
    for (j = 0; j < 6; j++) {
      n = d.nums[j];
      freq[n]++; lastIdx[n] = i;
      if (i >= N - 20) recent20[n]++;
      if (i >= N - 52) recent52[n]++;
      sum += n;
      if (n % 2 === 1) odd++;
      if (n >= 23) high++;
      dec[decadeIndex(n)]++; decadeTotals[decadeIndex(n)]++;
      ends[n % 10]++; endTotals[n % 10]++;
      if (j > 0 && n - d.nums[j - 1] === 1) cp++;
      for (var k = j + 1; k < 6; k++) pairs[n][d.nums[k]]++, pairs[d.nums[k]][n]++;
    }
    for (var e = 0; e < 10; e++) if (ends[e] > 1) edup += ends[e] - 1;
    var dm = 0;
    for (var q = 0; q < 6; q++) if (dec[q] > dm) dm = dec[q];
    var diffs = {};
    var diffCount = 0;
    for (j = 0; j < 6; j++) for (k = j + 1; k < 6; k++) {
      var diff = d.nums[k] - d.nums[j];
      if (!diffs[diff]) { diffs[diff] = 1; diffCount++; }
    }
    ac = diffCount - 5;
    sums.push(sum); odds.push(odd); highs.push(high); cons.push(cp); acs.push(ac);
    endDup.push(edup); decMax.push(dm);
    sumHist[sum] = (sumHist[sum] || 0) + 1;
    oddHist[odd] = (oddHist[odd] || 0) + 1;
    consHist[cp] = (consHist[cp] || 0) + 1;
    acHist[ac] = (acHist[ac] || 0) + 1;
    endDupHist[edup] = (endDupHist[edup] || 0) + 1;
    decMaxHist[dm] = (decMaxHist[dm] || 0) + 1;
  }

  var maxFreq = 0, maxR20 = 0, maxR52 = 0;
  for (n = 1; n <= 45; n++) {
    if (freq[n] > maxFreq) maxFreq = freq[n];
    if (recent20[n] > maxR20) maxR20 = recent20[n];
    if (recent52[n] > maxR52) maxR52 = recent52[n];
  }
  var gaps = zeros(46), gapMax = 1;
  for (n = 1; n <= 45; n++) {
    gaps[n] = lastIdx[n] < 0 ? N : (N - 1 - lastIdx[n]);
    if (gaps[n] > gapMax) gapMax = gaps[n];
  }
  var latestNo = N ? draws[N - 1].no : 0;

  return {
    draws: draws, N: N, latestNo: latestNo,
    latestDate: N ? draws[N - 1].date : "",
    freq: freq, recent20: recent20, recent52: recent52,
    lastIdx: lastIdx, gaps: gaps, gapMax: gapMax,
    maxFreq: maxFreq || 1, maxR20: maxR20 || 1, maxR52: maxR52 || 1,
    pairs: pairs,
    sums: sums, sumAvg: mean(sums), sumMin: minOf(sums), sumMax: maxOf(sums),
    odds: odds, highs: highs, cons: cons, acs: acs,
    endDup: endDup, decMax: decMax,
    decadeTotals: decadeTotals, endTotals: endTotals,
    sumHist: sumHist, oddHist: oddHist, consHist: consHist,
    acHist: acHist, endDupHist: endDupHist, decMaxHist: decMaxHist
  };
}

function decadeIndex(n) {
  if (n <= 9) return 0;
  if (n <= 19) return 1;
  if (n <= 29) return 2;
  if (n <= 39) return 3;
  if (n <= 45) return 4;
  return 5;
}
function decadeLabel(i) {
  return ["1~9", "10~19", "20~29", "30~39", "40~45", "그 외"][i] || "";
}

/* ═══════════════ 난수 · 도우미 ═══════════════ */

function makeRng(seed) {
  var s = (seed >>> 0) || 1;
  return function () {
    s |= 0; s = (s + 0x6D2B79F5) | 0;
    var t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSeed(str) {
  var h = 2166136261;
  var s = String(str);
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function zeros(n) { var a = []; for (var i = 0; i < n; i++) a.push(0); return a; }
function mean(a) { if (!a.length) return 0; var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
function minOf(a) { var m = Infinity; for (var i = 0; i < a.length; i++) if (a[i] < m) m = a[i]; return a.length ? m : 0; }
function maxOf(a) { var m = -Infinity; for (var i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return a.length ? m : 0; }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function sumOf(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s; }
function uniqSorted(a) {
  var seen = {}, out = [];
  for (var i = 0; i < a.length; i++) {
    var v = Number(a[i]);
    if (v >= 1 && v <= 45 && !seen[v]) { seen[v] = 1; out.push(v); }
  }
  out.sort(function (x, y) { return x - y; });
  return out;
}
function shuffleRng(arr, rng) {
  for (var i = arr.length - 1; i > 0; i--) {
    var j = Math.floor(rng() * (i + 1));
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}
function pickWeighted(pool, weights, count, rng, mustInclude) {
  var out = [];
  var used = {};
  var i;
  for (i = 0; i < (mustInclude || []).length && out.length < count; i++) {
    var m = mustInclude[i];
    if (pool.indexOf(m) >= 0 && !used[m]) { out.push(m); used[m] = 1; }
  }
  var guard = 0;
  while (out.length < count && guard < 4000) {
    guard++;
    var total = 0;
    for (i = 0; i < pool.length; i++) if (!used[pool[i]]) total += weights[pool[i]] || 0.0001;
    if (total <= 0) break;
    var r = rng() * total;
    for (i = 0; i < pool.length; i++) {
      var n = pool[i];
      if (used[n]) continue;
      r -= weights[n] || 0.0001;
      if (r <= 0) { out.push(n); used[n] = 1; break; }
    }
  }
  out.sort(function (a, b) { return a - b; });
  return out;
}

/* ═══════════════ 고정수 · 제외수 ═══════════════ */

function normalizeSelection(fixed, excluded) {
  var f = uniqSorted(fixed || []);
  var e = uniqSorted(excluded || []).filter(function (n) { return f.indexOf(n) < 0; });
  if (f.length > MAX_FIXED) {
    return { ok: false, message: "고정수는 최대 " + MAX_FIXED + "개까지 고를 수 있습니다.", fixed: f.slice(0, MAX_FIXED), excluded: e };
  }
  if (e.length > MAX_EXCLUDE) {
    return { ok: false, message: "제외수는 최대 " + MAX_EXCLUDE + "개까지 고를 수 있습니다.", fixed: f, excluded: e.slice(0, MAX_EXCLUDE) };
  }
  if (LOTTO_MAX - e.length < LOTTO_PICK) {
    return { ok: false, message: "제외수가 너무 많습니다. 6개 이상은 남겨 두세요.", fixed: f, excluded: e };
  }
  if (f.length + (LOTTO_MAX - e.length - f.length) < LOTTO_PICK) {
    return { ok: false, message: "고정수와 제외수가 겹칩니다. 다시 골라 주세요.", fixed: f, excluded: e };
  }
  return { ok: true, fixed: f, excluded: e };
}

function candidatesFor(sel) {
  var out = [];
  for (var n = LOTTO_MIN; n <= LOTTO_MAX; n++) {
    if (sel.excluded.indexOf(n) >= 0) continue;
    out.push(n);
  }
  return out;
}

/* ═══════════════ 점수 · 통계 필터 ═══════════════ */

function gapShape(gap, gapMax) {
  /* 너무 뜨겁지도 차갑지도 않은 '중간 대기' 번호에 힘을 준다 (시각을 위한 규칙) */
  var ideal = gapMax * 0.42;
  return 1 - clamp(Math.abs(gap - ideal) / (gapMax || 1), 0, 1);
}

function baseScores(pool, stats) {
  var sc = zeros(46);
  var medianGap = stats.gapMax * 0.45;
  for (var i = 0; i < pool.length; i++) {
    var n = pool[i];
    var f = stats.freq[n] / stats.maxFreq;
    var r = stats.recent20[n] / stats.maxR20;
    var g = gapShape(stats.gaps[n], stats.gapMax);
    var ac = 1 - Math.abs(stats.gaps[n] - medianGap) / (stats.gapMax || 1);
    sc[n] = 0.34 * f + 0.30 * r + 0.24 * g + 0.12 * clamp(ac, 0, 1) + 0.0001;
  }
  return sc;
}

function pairAffinityScore(pool, stats, survivors, rng) {
  /* 2차 재통계: 살아남은 번호들끼리 실제로 '같이 나온 적'이 많은지 */
  var sc = zeros(46);
  for (var i = 0; i < pool.length; i++) {
    var n = pool[i];
    var s = 0, cnt = 0;
    for (var j = 0; j < survivors.length; j++) {
      var m = survivors[j];
      if (m === n) continue;
      s += stats.pairs[n][m] || 0;
      cnt++;
    }
    sc[n] = (cnt ? s / cnt : 0) + rng() * 0.6 + 0.05;
  }
  return sc;
}

function cutTo(pool, scores, keepTarget, fixedSet, rng) {
  var keep = Math.max(LOTTO_PICK, Math.min(keepTarget, pool.length));
  var protectedList = pool.filter(function (n) { return fixedSet.indexOf(n) >= 0; });
  var rest = pool.filter(function (n) { return fixedSet.indexOf(n) < 0; });
  rest.sort(function (a, b) {
    var d = (scores[b] || 0) - (scores[a] || 0);
    return d !== 0 ? d : (rng() - 0.5);
  });
  var needNonFixed = Math.max(0, keep - protectedList.length);
  var kept = protectedList.concat(rest.slice(0, needNonFixed));
  kept.sort(function (a, b) { return a - b; });
  var cut = pool.filter(function (n) { return kept.indexOf(n) < 0; });
  return { kept: kept, cut: cut };
}

function normalizeScores(pool, sc) {
  var mx = 0;
  for (var i = 0; i < pool.length; i++) if (sc[pool[i]] > mx) mx = sc[pool[i]];
  mx = mx || 1;
  var out = zeros(46);
  for (var j = 0; j < pool.length; j++) out[pool[j]] = sc[pool[j]] / mx;
  return out;
}

function universeRound(pool, scores, universes, rng, fixed) {
  var hits = zeros(46);
  var weights = normalizeScores(pool, scores);
  for (var u = 0; u < universes; u++) {
    var set = pickWeighted(pool, weights, LOTTO_PICK, rng, fixed);
    for (var i = 0; i < set.length; i++) hits[set[i]]++;
  }
  var mx = 0;
  for (var n = 1; n <= 45; n++) if (hits[n] > mx) mx = hits[n];
  mx = mx || 1;
  var next = zeros(46);
  for (var k in scores) if (Object.prototype.hasOwnProperty.call(scores, k)) next[k] = scores[k];
  for (var j = 0; j < pool.length; j++) {
    var num = pool[j];
    next[num] = 0.45 * (scores[num] || 0) + 0.55 * (hits[num] / mx);
  }
  return { scores: next, hits: hits, universes: universes };
}

/* 우주 공명 연출 타이밍 — 파동이 퍼지고 → 6개가 카메라 앞으로 정렬 */
var UNIVERSE_TIMING = { wave: 1.7, align: 1.5, total: 3.6, waves: 3 };

/* ═══════════════ ① 다중통계 (다중우주 반복 소거) ═══════════════ */

function runMultiUniverse(opts) {
  opts = opts || {};
  var sel = normalizeSelection(opts.fixed, opts.excluded);
  if (!sel.ok) return { ok: false, message: sel.message };
  var stats = opts.stats;
  var seed = hashSeed(opts.seed == null ? Math.random() + "" : opts.seed);
  var rng = makeRng(seed);
  var pool = candidatesFor(sel);
  var fixed = sel.fixed;
  var stages = [];
  var sc = baseScores(pool, stats);
  var stepDefs = [
    { id: "s1", title: "1차 통계 필터", note: "출현빈도 · 최근 20회 · 미출현 간격을 한 번에 훑는다", ratio: 0.66, kind: "stat" },
    { id: "s2", title: "2차 재통계", note: "살아남은 번호들끼리 실제로 같이 나온 동반출현을 다시 계산", ratio: 0.54, kind: "pair" },
    { id: "s3", title: "평행우주 1차 수렴", note: "480개 우주의 당첨 조합을 모아 표를 다시 매긴다", ratio: 0.0, keep: 12, kind: "universe" },
    { id: "s4", title: "평행우주 2차 수렴", note: "살아남은 우주들의 공통 후보만 남긴다", ratio: 0.0, keep: 9, kind: "universe" },
    { id: "s5", title: "최종 소거", note: "마지막 6자리 — 우주가 가장 많이 선택한 번호", ratio: 0.0, keep: 6, kind: "final" }
  ];

  var current = pool.slice();
  var from = pool.length;
  for (var i = 0; i < stepDefs.length; i++) {
    var def = stepDefs[i];
    var target;
    if (def.kind === "stat") {
      target = Math.max(LOTTO_PICK, Math.round(45 * def.ratio));
    } else if (def.kind === "pair") {
      target = Math.max(LOTTO_PICK, Math.round(45 * def.ratio));
    } else {
      target = def.keep;
    }
    target = Math.max(LOTTO_PICK, Math.min(target, current.length));

    if (def.kind === "pair") {
      sc = pairAffinityScore(current, stats, current, rng);
    } else if (def.kind === "universe" || def.kind === "final") {
      var un = universeRound(current, sc, def.kind === "final" ? 1200 : 480, rng, fixed);
      sc = un.scores;
    }
    var res = cutTo(current, sc, target, fixed, rng);
    /* 고정수·제외수는 어떤 단계에서도 흔들리지 않는다 */
    res.kept = res.kept.filter(function (n) { return sel.excluded.indexOf(n) < 0; });
    stages.push({
      id: def.id, title: def.title, note: def.note, kind: def.kind,
      from: current.length, to: res.kept.length,
      kept: res.kept.slice(), cut: res.cut.slice(),
      scores: snapshotScores(res.kept, sc)
    });
    current = res.kept;
    from = current.length;
  }

  var finalSet = finalizeSet(current, sc, fixed, sel, rng);
  return {
    ok: true, mode: "multi", numbers: finalSet, stages: stages,
    fixed: sel.fixed, excluded: sel.excluded, seed: seed,
    summary: multiSummary(stats, finalSet)
  };
}

function snapshotScores(list, sc) {
  var out = {};
  for (var i = 0; i < list.length; i++) out[list[i]] = Math.round((sc[list[i]] || 0) * 1000) / 1000;
  return out;
}

function finalizeSet(pool, sc, fixed, sel, rng) {
  var sorted = pool.slice().sort(function (a, b) {
    var d = (sc[b] || 0) - (sc[a] || 0);
    return d !== 0 ? d : (rng() - 0.5);
  });
  var out = fixed.slice();
  for (var i = 0; i < sorted.length && out.length < LOTTO_PICK; i++) {
    if (out.indexOf(sorted[i]) < 0 && sel.excluded.indexOf(sorted[i]) < 0) out.push(sorted[i]);
  }
  /* 후보가 모자라면(제외수 과다) 남은 번호에서 채운다 */
  for (var n = 1; n <= 45 && out.length < LOTTO_PICK; n++) {
    if (out.indexOf(n) < 0 && sel.excluded.indexOf(n) < 0) out.push(n);
  }
  return out.sort(function (a, b) { return a - b; });
}

function multiSummary(stats, set) {
  var sum = sumOf(set), odd = 0, i;
  for (i = 0; i < set.length; i++) if (set[i] % 2 === 1) odd++;
  var cons = 0;
  for (i = 1; i < set.length; i++) if (set[i] - set[i - 1] === 1) cons++;
  return {
    sum: sum, odd: odd, even: 6 - odd, consec: cons,
    avgSum: Math.round(stats.sumAvg),
    hot: set.slice().sort(function (a, b) { return stats.freq[b] - stats.freq[a]; })[0],
    cold: set.slice().sort(function (a, b) { return stats.gaps[b] - stats.gaps[a]; })[0]
  };
}

/* ═══════════════ ② 주파수 공명 (3Hz · 6Hz · 9Hz) ═══════════════ */

function nodeLayout() {
  /* 1~45를 세 겹 고리(반경 0.42 / 0.7 / 0.95)에 시계방향으로 배치 — 화면 좌표 0~1 */
  var pos = {};
  var rings = [
    { count: 9, r: 0.40 },
    { count: 15, r: 0.68 },
    { count: 21, r: 0.95 }
  ];
  var n = 1;
  for (var ri = 0; ri < rings.length; ri++) {
    for (var k = 0; k < rings[ri].count; k++) {
      if (n > 45) break;
      var ang = -Math.PI / 2 + (k / rings[ri].count) * Math.PI * 2 + ri * 0.22;
      pos[n] = { x: 0.5 + Math.cos(ang) * rings[ri].r * 0.5, y: 0.5 + Math.sin(ang) * rings[ri].r * 0.5, ring: ri, ang: ang };
      n++;
    }
  }
  return pos;
}

function naturalHarmonic(n) {
  var m = n % 9;
  if (m === 0) return 9;
  if (m % 3 === 0) return 6;
  if (m % 2 === 0) return 3;
  return 3;
}

/* ═══════════════ 주파수 6종 ═══════════════
   3 · 6 · 9Hz 는 가청 저음 대역, 369 · 639 · 963Hz 는 '솔페지오' 계열의
   높은 공명 주파수다. 주파수마다 파동 주기(beat) · 하모닉 규칙 · 우주 색이 다르다.
   369Hz = 테슬라 3-6-9, 639Hz = 관계·치유, 963Hz = 왕관(직관) */
var FREQUENCIES = [
  { hz: 3,   label: "3Hz",   beat: 1.00, color: "#7cc4ff", family: "물결",  digits: null },
  { hz: 6,   label: "6Hz",   beat: 1.35, color: "#6ee7c8", family: "공명",  digits: [6, 3] },
  { hz: 9,   label: "9Hz",   beat: 1.70, color: "#c4a7ff", family: "은하",  digits: [9] },
  { hz: 369, label: "369Hz", beat: 2.20, color: "#ffd66b", family: "테슬라", digits: [3, 6, 9] },
  { hz: 639, label: "639Hz", beat: 2.60, color: "#ff9ec4", family: "관계",  digits: [6, 3, 9] },
  { hz: 963, label: "963Hz", beat: 3.00, color: "#9be8ff", family: "왕관",  digits: [9, 6, 3] }
];
var FREQ_BY_HZ = {};
for (var _fi = 0; _fi < FREQUENCIES.length; _fi++) FREQ_BY_HZ[FREQUENCIES[_fi].hz] = FREQUENCIES[_fi];

/* ═══════════════ v4 바탕 파동 — 은하 수소선 · 지구 슈만 공명 ═══════════════
   1,420.4MHz 는 우주 수소가 21cm 파장으로 내는 '은하 수소선'이다. 우주 어디에나
   깔려 있어 천문학이 은하의 구조를 읽는 기준 주파수로 쓴다.
   7.83Hz 는 지구와 전리층 사이 공동(cavity)이 가장 낮게 울리는 '슈만 공명'으로,
   지구가 스스로 내는 지구의 심박이다.
   이 둘을 바탕에 깔면 3·6·9·369·639·963Hz 는 그 위에서 '3중 간섭'을 일으킨다. */
var GALAXY_MHZ = 1420.4;
var EARTH_SCHUMANN_HZ = 7.83;
var COSMIC_HZ = "cosmic";
/* 화면에서 천천히 맥동하도록 1,000분의 1 · 10분의 1 로 정규화한 위상 속도 */
var GALAXY_BEAT = 1.4204;
var EARTH_BEAT = 0.783;

var COSMIC_PROFILE = {
  hz: COSMIC_HZ, cosmic: true,
  label: "🌍🌌 은하×지구", name: "은하×지구", family: "순수 공명",
  color: "#ffd66b", beat: 3.4, digits: null,
  galaxy: GALAXY_MHZ, earth: EARTH_SCHUMANN_HZ,
  desc: "은하 수소선 1,420.4MHz × 지구 슈만 공명 7.83Hz 보강 간섭"
};

/* 3중 간섭 가중치 — 선택 주파수 · 은하 · 지구가 한 우주에서 겹치는 비율 */
var INTERFERENCE = { galaxy: 0.32, earth: 0.24, freq: 0.44 };
var COSMIC_INTERFERENCE = { galaxy: 0.5, earth: 0.5, freq: 0 };

function interferenceWeights(hz) {
  if (frequencyProfile(hz).cosmic) {
    return {
      galaxy: COSMIC_INTERFERENCE.galaxy, earth: COSMIC_INTERFERENCE.earth,
      freq: COSMIC_INTERFERENCE.freq
    };
  }
  return { galaxy: INTERFERENCE.galaxy, earth: INTERFERENCE.earth, freq: INTERFERENCE.freq };
}

function frequencyProfile(hz) {
  if (hz === COSMIC_HZ) return COSMIC_PROFILE;
  var num = Number(hz);
  if (num === GALAXY_MHZ) return COSMIC_PROFILE;
  return FREQ_BY_HZ[num] || FREQ_BY_HZ[3];
}

/* 바탕 파동 두 겹의 순간 진폭 (-1~1) — 3D 와 2D 가 같은 파동을 그린다 */
function backgroundWave(t) {
  return {
    galaxy: Math.sin(2 * Math.PI * GALAXY_BEAT * t),
    earth: Math.sin(2 * Math.PI * EARTH_BEAT * t)
  };
}

/* 은하×지구 순수 공명 — 7.83 의 끝수(7·8·3)와 1,420.4 의 자리수(1·4·2·0)에
   번호가 얼마나 얹혀 있는지 0~1 */
function cosmicHarmonic(n) {
  var last = n % 10;
  var tens = Math.floor(n / 10);
  var earth = (last === 7 || last === 8 || last === 3) ? 1 : ((last === 6 || last === 9) ? 0.58 : 0.3);
  var galaxy = (last === 1 || last === 4 || last === 2) ? 1
    : ((tens >= 1 && (tens === 1 || tens === 4 || tens === 2)) ? 0.85 : 0.4);
  return clamp(0.5 * earth + 0.5 * galaxy, 0, 1);
}

/* 번호의 끝수(digit root)가 주파수의 하모닉에 얼마나 잘 맞는지 0~1
   v13: 편차를 부드럽게 — 예전에는 0.13~1.0(약 7.7배)이라 6Hz·9Hz 에서 3·6·9 계열이
   거의 전부를 차지했다. 이제 하한을 0.55 로 올려(0.55~1.0 · 1.8배) 각 주파수의
   3·6·9 색깔은 남기되 다른 번호도 간섭으로 치고 올라올 수 있게 한다. */
function harmonicFor(n, hz) {
  var p = frequencyProfile(hz);
  if (p.cosmic) return cosmicHarmonic(n);
  var r = n % 9;
  if (r === 0) r = 9;
  if (!p.digits) {
    var base = naturalHarmonic(n);
    return base === 3 ? 1 : (base === 6 ? 0.78 : 0.55);
  }
  var idx = p.digits.indexOf(r);
  var affinity = idx === 0 ? 1 : (idx === 1 ? 0.87 : (idx === 2 ? 0.72 : 0.55));
  /* 369Hz 는 3·6·9가 한 번 더 겹치는 번호(9·18·27…)에 조금 더 반응한다 */
  if (p.hz === 369 && r === 9) affinity += 0.02;
  return clamp(affinity, 0, 1);
}

/* ═══════════════ v13 네 번째 공명 파동 — 최근 3회차 잔향 · 숫자 고유 주파수 코드 ═══════
   ① 잔향(echo) — 최근 3회차의 당첨번호(6 + 보너스)가 저마다의 고유 주파수 코드로 우주에
      파동을 새긴다. 직전 1회차 50% · 2회차 전 30% · 3회차 전 20% 로 잦아들고,
      코드의 위상·배음이 대상 번호의 코드와 맞물리는 자리에 잔향이 세게 남는다.
      (당첨번호 자신은 파동을 '보내는' 쪽이라 스스로는 울리지 않는다 — 잔향은 옆으로 번진다.)
   ② 숫자 고유 주파수 코드 — 1~45 의 번호마다 진동수(3~27Hz)·배음(1~7차)·위상이 다르다.
      직전 회차 7개 코드가 가장 강하게 겹치는 자리가 이번 주의 공명 지형이 된다.
   고정된 상수가 아니라 매번 당첨 데이터에서 계산하므로, 새 회차(예: 1254회)가 들어오면
   잔향 지형 자체가 저절로 달라진다. */
var ECHO_ROUNDS = 3;
var ECHO_WEIGHTS = [0.5, 0.3, 0.2];   /* 직전 1회차 50% · 2회차 전 30% · 3회차 전 20% */
var ECHO_GAIN = 0.25;                 /* 4중 공명 장에서 잔향·코드 파동이 차지하는 몫 */
var FOUR_WAVE = { interference: 0.6, harmonic: 0.15, echo: ECHO_GAIN };
var TOAD_ECHO_BIAS = 0.9;             /* 두꺼비의 자유로운 뽑기에 스며드는 세기(최대 1.9배, 은은하게) */
var ECHO_PALETTE = ["#ffd66b", "#6ee7c8", "#38f0a0"];  /* 금빛 · 청록 · 에메랄드 */
var _echoCache = {};

/* 숫자 n 고유의 주파수 코드 — 진동수·배음·위상이 1~45 모두 다르다 */
function numberCode(n) {
  var num = Math.round(Number(n) || 0);
  return {
    n: num,
    hz: Math.round((3 + (((num * 47) % 89) / 89) * 24) * 100) / 100,  /* 3.00 ~ 26.97Hz */
    harmonic: 1 + ((num * 5 + 3) % 7),                                 /* 1~7차 배음 */
    phase: (((num * 137) % 360) / 360) * Math.PI * 2,                  /* 고유 위상 */
    color: ECHO_PALETTE[num % ECHO_PALETTE.length]
  };
}

/* 최근 회차 — 직전 1회차가 먼저 오도록 뒤집어 돌려준다 */
function echoRecent(draws) {
  var list = draws;
  if (!list || !list.length) list = (typeof defaultStats === "function") ? defaultStats().draws : [];
  list = list || [];
  var out = [];
  for (var i = Math.max(0, list.length - ECHO_ROUNDS); i < list.length; i++) {
    var d = list[i];
    if (d && d.nums && d.nums.length) out.push(d);
  }
  out.reverse();
  return out;
}

/* 잔향 지형 — 번호마다 0~1 (가장 세게 울린 번호가 1) */
function echoField(draws) {
  var recent = echoRecent(draws);
  var key = "";
  for (var k = 0; k < recent.length; k++) key += recent[k].no + ":" + recent[k].nums.join(",") + "+" + (recent[k].bonus || 0) + "|";
  if (!key) key = "empty";
  if (_echoCache[key]) return _echoCache[key];
  var pos = nodeLayout();
  var raw = zeros(46);
  for (var r = 0; r < recent.length; r++) {
    var w = ECHO_WEIGHTS[r] || 0;
    var d = recent[r];
    var nums = (d.nums || []).slice();
    if (d.bonus) nums.push(d.bonus);
    for (var s = 0; s < nums.length; s++) {
      var src = nums[s];
      if (!pos[src]) continue;
      var c = numberCode(src);
      var p0 = pos[src];
      for (var n = 1; n <= 45; n++) {
        if (n === src) continue;
        var cn = numberCode(n), pn = pos[n];
        var dx = pn.x - p0.x, dy = pn.y - p0.y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var spatial = Math.exp(-dist * 2.3);
        var res = 0.5 + 0.5 * Math.cos((c.phase - cn.phase) + dist * (c.harmonic + cn.harmonic) * 2.4);
        var kin = (c.harmonic % cn.harmonic === 0 || cn.harmonic % c.harmonic === 0) ? 0.32 : 0;
        raw[n] += w * spatial * (0.28 + 0.72 * res) * (1 + kin);
      }
    }
  }
  var max = 0;
  for (var n2 = 1; n2 <= 45; n2++) if (raw[n2] > max) max = raw[n2];
  max = max || 1;
  var norm = zeros(46);
  for (var n3 = 1; n3 <= 45; n3++) norm[n3] = raw[n3] / max;
  var keys = 0;
  for (var kk in _echoCache) if (Object.prototype.hasOwnProperty.call(_echoCache, kk)) keys++;
  if (keys > 24) _echoCache = {};
  _echoCache[key] = norm;
  return norm;
}

/* 화면·결과에 쓸 최근 회차 공명 요약 */
function echoInfo(draws) {
  var recent = echoRecent(draws);
  if (!recent.length) {
    return {
      active: false, rounds: [], span: "", last: 0, lastDate: "", numbers: [], bonus: 0, codes: [],
      weights: [], badge: "🌌 은하 1,420.4MHz · 🌍 지구 7.83Hz",
      short: "최근 회차 없음",
      text: "최근 회차 데이터가 없어 잔향 파동을 만들지 못했습니다"
    };
  }
  var last = recent[0];
  var numbers = (last.nums || []).slice();
  if (last.bonus) numbers.push(last.bonus);
  numbers.sort(function (a, b) { return a - b; });
  var rounds = recent.map(function (d) { return d.no; }).sort(function (a, b) { return a - b; });
  var span = rounds.length > 1 ? rounds[0] + "~" + rounds[rounds.length - 1] : String(rounds[0]);
  return {
    active: true,
    rounds: rounds, span: span, last: last.no, lastDate: last.date || "",
    numbers: numbers, bonus: last.bonus || 0,
    weights: ECHO_WEIGHTS.slice(0, recent.length),
    codes: numbers.map(function (n) { return numberCode(n); }),
    badge: "🎯 " + span + "회 잔향 · " + last.no + "회 코드 공명",
    short: "🎯 " + last.no + "회 코드 " + numbers.length + "개 + " + span + "회 잔향",
    text: "최근 " + span + "회 잔향(직전 " + last.no + "회 50% · 2회차 전 30% · 3회차 전 20%) + " +
      last.no + "회 당첨 6개＋보너스의 고유 주파수 코드 — " + numbers.length + "개 코드가 가장 강하게 겹칩니다"
  };
}

/* 두꺼비 추첨 가중치 — 자유로운 랜덤(1.0)에 잔향 공명을 은은하게 얹는다.
   잔향 장은 중간값이 높게 깔려(0.7~1.0) 그대로 쓰면 차이가 흐릿해지므로 네제곱으로
   세워 "코드가 가장 세게 울린 번호"만 기운을 타게 한다 (최대 1.9배·최소 1.0배). */
function toadEchoWeights(pool, draws) {
  var field = echoField(draws);
  var w = zeros(46);
  for (var i = 0; i < pool.length; i++) {
    var v = field[pool[i]] || 0;
    w[pool[i]] = 1 + TOAD_ECHO_BIAS * v * v * v * v;
  }
  return w;
}

/* ═══════════════ v14 ⚛️ 1:1 공명 — 직전 회차 6개가 저마다 가장 강하게
   공명하는 숫자 '단 1개'씩을 정밀 스캔으로 불러낸다 ═══════════════
   사용자 구상: "우주 주파수와 지구 주파수를 깔아 두고 각 숫자에 고유 주파수를 부여한 뒤,
   직전 회차 당첨번호들을 주파수로 변환해 각 숫자 하나하나에 가장 크게 반응하는 숫자
   하나씩만 뽑아내는 방법".

   · 바탕 장 — 🌌 은하 수소선 1,420.4MHz + 🌍 지구 슈만 공명 7.83Hz 두 파동이 늘 깔린다.
   · 발신원 — 직전 회차 당첨번호 6개(w). 저마다 고유 주파수 코드(numberCode)로 파동을 낸다.
   · 후보 — 1~45 의 n. 저마다 고유 진동수·배음·위상을 가진 수신기다.
   · 공명도 = ① 배음·화음 친화도(같은 배음·배수 배음·단순 음정 비) ×
                ② 시간 구간 정밀 적분(은하·지구 바탕 + 발신 w + 후보 n 의 보강 간섭 에너지).

   ■ 속도보다 정밀 (v14 사용자 지시)
     대충 적분하거나 짧은 스텝으로 건너뛰지 않는다. 한 짝을 찾을 때 PAIR_STEPS(360) 개의
     시간 표본으로 4.8초 구간을 끝까지 훑고, 후보 1~45 를 하나도 남기지 않고 전부 계산해
     '진짜 가장 강하게 공명한 단 1개'를 고른다. 고른 1개는 그 발신번호의 후보 중 최고점이며,
     2위와의 차이(마진)도 함께 남겨 화면에서 확인할 수 있다.
   ■ 매 발급마다 살아 있는 짝
     시드에서 우주·지구 바탕 위상과 발신·수신 위상을 조금씩(±1.25rad) 흔들어, 같은 직전
     회차라도 매번 똑같은 6개만 고정되지 않게 한다. 번호 고유 진동수·배음·위상은 고정이다. */
var PAIR_STEPS = 360;          /* 한 짝을 찾을 때 시간 해상도 — 정밀 스캔(최소 240 이상) */
var PAIR_MIN_STEPS = 240;      /* 이보다 성기면 '정밀 스캔'이라 부르지 않는다 */
var PAIR_SPAN = 4.8;           /* 한 번의 스캔이 훑는 시간 구간(초) */
var PAIR_PHASE_JITTER = 1.25;  /* 발급마다 흔들리는 위상 폭(rad) */
var PAIR_TIMING = { intro: 0.8, scan: 1.25, lock: 0.65 };  /* 한 짝당 차분한 스캔·락온 박자(초) */
var PAIR_CEILING = 0.64;       /* 공명도 100% 로 보는 이론 상한 — 실측 최고점 기준 */
var PAIR_SOURCES = 6;          /* 직전 회차 당첨번호 6개가 발신원 */

/* 단순 음정 비 — 1(같은 음) · 2(옥타브) · 3/2(완전5도) · 4/3(완전4도) · 5/4·6/5(3도) … */
var PAIR_CHORDS = [1, 2, 0.5, 1.5, 2 / 3, 4 / 3, 0.75, 1.25, 0.8, 5 / 3, 0.6, 3, 1 / 3];

var _pairPos = null;
function pairPositions() {
  if (!_pairPos) _pairPos = nodeLayout();
  return _pairPos;
}

/* 직전 회차 — 보너스를 뺀 당첨번호 6개만 쓴다(사용자 구상: 1 2 3 4 5 6 이었다면 그 6개) */
function pairLatest(draws) {
  var list = draws && draws.length ? draws : ((typeof defaultStats === "function") ? defaultStats().draws : []);
  list = list || [];
  for (var i = list.length - 1; i >= 0; i--) {
    var d = list[i];
    if (d && d.nums && d.nums.length >= LOTTO_PICK) return d;
  }
  return null;
}

/* 배음 친화도 — 배음이 같거나 서로 배수(1:2, 1:3 …)면 강하게 붙는다 */
function pairHarmonicAffinity(cw, cn) {
  var gap = Math.abs(cw.harmonic - cn.harmonic);
  var kin = (cw.harmonic % cn.harmonic === 0 || cn.harmonic % cw.harmonic === 0) ? 1 : 0;
  return clamp(0.28 + 0.46 * kin + 0.30 * (1 - gap / 6), 0, 1);
}

/* 화음 친화도 — 진동수 비가 단순 음정에 가까울수록 크다 (옥타브·5도·4도·3도) */
function pairChordAffinity(ratio) {
  if (!isFinite(ratio) || ratio <= 0) return 0;
  var target = Math.log2(ratio);
  var best = 0;
  for (var i = 0; i < PAIR_CHORDS.length; i++) {
    var d = Math.abs(target - Math.log2(PAIR_CHORDS[i]));
    var v = 1 - Math.min(1, d * 5.2);
    if (v > best) best = v;
  }
  return clamp(best, 0, 1);
}

/* 발급마다 바뀌는 위상 — 바탕(은하·지구)은 온전히, 발신·수신은 ±PAIR_PHASE_JITTER 만큼 */
function pairPhases(seed) {
  var rng = makeRng(hashSeed(seed == null ? "pair" : seed));
  var src = zeros(46), local = zeros(46);
  var bgG = rng() * Math.PI * 2;
  var bgE = rng() * Math.PI * 2;
  for (var n = 1; n <= 45; n++) {
    src[n] = (rng() - 0.5) * 2 * PAIR_PHASE_JITTER;
    local[n] = (rng() - 0.5) * 2 * PAIR_PHASE_JITTER;
  }
  return { bgG: bgG, bgE: bgE, src: src, local: local, seed: hashSeed(seed == null ? "pair" : seed) };
}

/* 시간 구간 정밀 적분 — 은하·지구 바탕 + 발신 w 파동 + 후보 n 파동의 보강 간섭.
   360 스텝으로 4.8초를 끝까지 훑어 평균(지속 공명)과 최고점(순간 보강)을 함께 낸다. */
function pairIntegrate(w, n, ph, steps, span) {
  var cw = numberCode(w), cn = numberCode(n);
  var pos = pairPositions();
  var pw = pos[w] || { x: 0.5, y: 0.5, ring: 1 };
  var pn = pos[n] || { x: 0.5, y: 0.5, ring: 1 };
  var dx = pn.x - pw.x, dy = pn.y - pw.y;
  var delay = Math.sqrt(dx * dx + dy * dy) * 7.4;   /* w 에서 n 까지 파동이 건너가는 지연 */
  var radial = pn.ring;                              /* 고리마다 바탕 파동의 위상이 다르다 */
  var wBeat = cw.hz / 9, nBeat = cn.hz / 9;          /* 0.33~3.0Hz 의 느린 맥동으로 편 파동 */
  var S = Math.max(1, Math.round(steps || PAIR_STEPS));
  var SP = span || PAIR_SPAN;
  var sum = 0, peak = 0;
  for (var s = 0; s < S; s++) {
    var t = (s / (S - 1)) * SP;
    var galaxy = Math.sin(2 * Math.PI * GALAXY_BEAT * t + ph.bgG - radial * 1.32);
    var earth = Math.sin(2 * Math.PI * EARTH_BEAT * t + ph.bgE + radial * 0.94);
    var emit = Math.sin(2 * Math.PI * wBeat * t + cw.phase + ph.src[w]);
    var recv = Math.sin(2 * Math.PI * nBeat * t + cn.phase + ph.local[n] - delay);
    var field = ((galaxy + earth) * 0.5) * 0.54 + ((emit + recv) * 0.5) * 0.46;
    var inst = field * field;                        /* 보강 간섭의 세기 0~1 */
    sum += inst;
    if (inst > peak) peak = inst;
  }
  var mean = sum / S;
  return { mean: mean, peak: peak, energy: 0.62 * mean + 0.38 * peak, steps: S };
}

/* 스캔·락온 타임라인 — 3D·2D·화면·테스트가 같은 박자를 쓴다.
   한 번호씩 scan(1.25초) → lock(0.65초) 순서로 6개를 차분하게 넘긴다. */
function pairTimeline(t, count, timing) {
  var T = timing || PAIR_TIMING;
  var n = count || PAIR_SOURCES;
  var step = T.scan + T.lock;
  var total = T.intro + n * step;
  if (!(t > 0)) return { phase: "idle", index: -1, progress: 0, lockP: 0, total: total, elapsed: 0 };
  if (t < T.intro) return { phase: "intro", index: -1, progress: t / T.intro, lockP: 0, total: total, elapsed: t };
  var rel = t - T.intro;
  var i = Math.floor(rel / step);
  if (i >= n) return { phase: "done", index: n - 1, progress: 1, lockP: 1, total: total, elapsed: t };
  var w = rel - i * step;
  if (w < T.scan) return { phase: "scan", index: i, progress: w / T.scan, lockP: 0, total: total, elapsed: t };
  return { phase: "lock", index: i, progress: 1, lockP: clamp((w - T.scan) / T.lock, 0, 1), total: total, elapsed: t };
}

function pairPercent(score) {
  var pct = (score / PAIR_CEILING) * 100;
  pct = Math.round(pct * 10) / 10;          /* 소수 첫째 자리까지 — 2위와의 차이도 보인다 */
  return clamp(pct, 1, 99.9);
}

/* 발신번호 w ↔ 후보 n 의 공명도 — 화면·테스트가 같은 함수를 쓴다 */
function pairResonance(w, n, ph, steps, span) {
  var cw = numberCode(w), cn = numberCode(n);
  var harmonic = pairHarmonicAffinity(cw, cn);
  var chord = pairChordAffinity(cn.hz / cw.hz);
  var affinity = clamp(0.52 * harmonic + 0.48 * chord, 0, 1);
  var integ = pairIntegrate(w, n, ph || pairPhases(1), steps, span);
  var score = affinity * (0.34 + 0.66 * integ.energy);
  return {
    w: w, n: n, score: score, pct: pairPercent(score),
    affinity: affinity, harmonic: harmonic, chord: chord,
    mean: integ.mean, peak: integ.peak, energy: integ.energy,
    hz: cn.hz, srcHz: cw.hz, harmonicOrder: cn.harmonic, srcHarmonic: cw.harmonic
  };
}

/* ⚛️ 1:1 공명 발급
   직전 회차 6개를 순서대로 하나씩 발신원으로 세우고, 그 발신원마다 후보 전부를
   PAIR_STEPS 로 정밀 스캔해 가장 강하게 공명한 단 1개를 락온한다. 이미 고정수이거나
   앞선 발신원이 데려간 번호는 후보에서 빠지고, 제외수는 처음부터 후보가 아니다. */
function runPair(opts) {
  opts = opts || {};
  var sel = normalizeSelection(opts.fixed, opts.excluded);
  if (!sel.ok) return { ok: false, message: sel.message };
  var stats = opts.stats || defaultStats();
  var latest = pairLatest(stats && stats.draws ? stats.draws : null);
  if (!latest) return { ok: false, message: "직전 회차 당첨번호가 없어 1:1 공명을 계산하지 못했습니다." };
  var sources = cleanResultNumbers(latest.nums).slice(0, PAIR_SOURCES);
  if (sources.length < PAIR_SOURCES) return { ok: false, message: "직전 회차 당첨번호 6개를 읽지 못했습니다." };

  var seedText = opts.seed == null ? (Math.random() + "") : opts.seed;
  var seed = hashSeed(seedText);
  var ph = pairPhases(seedText);
  var sourceSet = {};
  var i;
  for (i = 0; i < sources.length; i++) sourceSet[sources[i]] = 1;
  var reserved = {};
  for (i = 0; i < sel.fixed.length; i++) reserved[sel.fixed[i]] = 1;

  /* 후보 — 제외수·직전 회차 발신 6개·고정수는 뺀다. 발신한 공은 서로의 짝이 되지 않고
     새 번호만 불러낸다(같은 공끼리 1:1 로 묶이면 짝의 의미가 사라진다). */
  var pool = [];
  for (var n = LOTTO_MIN; n <= LOTTO_MAX; n++) {
    if (sel.excluded.indexOf(n) >= 0) continue;
    if (sourceSet[n]) continue;
    if (reserved[n]) continue;
    pool.push(n);
  }

  var taken = {};
  for (i = 0; i < sel.fixed.length; i++) taken[sel.fixed[i]] = 1;
  var out = sel.fixed.slice();
  var pairs = [];
  var energy = zeros(46);
  var scanned = 0;

  for (var si = 0; si < sources.length && out.length < LOTTO_PICK; si++) {
    var w = sources[si];
    var best = null, second = null;
    for (var pi = 0; pi < pool.length; pi++) {
      var cand = pool[pi];
      if (taken[cand]) continue;
      var r = pairResonance(w, cand, ph);
      scanned++;
      if (!best || r.score > best.score) { second = best; best = r; }
      else if (!second || r.score > second.score) second = r;
    }
    if (!best) break;
    taken[best.n] = 1;
    out.push(best.n);
    energy[best.n] = best.score / (PAIR_CEILING || 1);
    pairs.push({
      from: w, to: best.n, pct: best.pct, score: best.score,
      margin: second ? Math.round((best.pct - second.pct) * 10) / 10 : 0,
      runnerUp: second ? second.n : 0,
      runnerPct: second ? second.pct : 0,
      hz: best.hz, harmonic: best.harmonic, chord: best.chord,
      srcHz: best.srcHz, srcHarmonic: best.srcHarmonic
    });
  }

  /* 이론상 나올 수 없는 경우(제외수가 너무 많아 후보가 모자람)만 안전하게 채운다 */
  if (out.length < LOTTO_PICK) {
    for (var f = LOTTO_MIN; f <= LOTTO_MAX && out.length < LOTTO_PICK; f++) {
      if (taken[f] || sel.excluded.indexOf(f) >= 0) continue;
      out.push(f); taken[f] = 1;
    }
  }
  if (out.length < LOTTO_PICK) return { ok: false, message: "제외수가 너무 많아 6개를 채우지 못했습니다." };

  var numbers = uniqSorted(out).slice(0, LOTTO_PICK);
  var lastNo = Number(latest.no) || 0;
  return {
    ok: true, mode: "pair", numbers: numbers,
    sources: sources.slice(), pairs: pairs.slice(0, PAIR_SOURCES),
    round: lastNo, roundDate: latest.date || "",
    steps: PAIR_STEPS, span: PAIR_SPAN, minSteps: PAIR_MIN_STEPS,
    scan: {
      steps: PAIR_STEPS, span: PAIR_SPAN, candidates: pool.length,
      scanned: scanned, locks: pairs.length,
      points: scanned * PAIR_STEPS
    },
    background: { galaxy: GALAXY_MHZ, earth: EARTH_SCHUMANN_HZ },
    phases: ph, energy: energy, positions: pairPositions(),
    fixed: sel.fixed, excluded: sel.excluded, seed: seed,
    note: "직전 " + lastNo + "회 당첨 " + sources.join("·") + " — 각 번호마다 후보 " + pool.length +
      "개를 " + PAIR_STEPS + "스텝으로 정밀 스캔해 가장 강하게 공명한 짝 " + pairs.length +
      "쌍을 락온했습니다" + (sel.fixed.length ? " (🔒 고정수 " + sel.fixed.length + "개가 먼저 자리를 잡음)" : "")
  };
}

/* ═══════════════ v6 주파수별 공명 결과표 ═══════════════
   주파수를 바꿔 가며 뽑아도 표에는 주파수마다 한 줄씩 남는다.
   같은 주파수를 다시 뽑으면 그 줄만 새 번호로 갱신되고,
   2개 이상 주파수 줄에 겹친 번호는 '공통'으로 금색 강조된다. */
var FREQ_BOARD_KEY = "lotto_freq_board_v1";
function freqBoardKey(hz) {
  var p = frequencyProfile(hz);
  return p.cosmic ? COSMIC_HZ : String(p.hz);
}
function freqBoardOrder() {
  var out = [];
  for (var i = 0; i < FREQUENCIES.length; i++) out.push(String(FREQUENCIES[i].hz));
  out.push(COSMIC_HZ);
  return out;
}
function freqBoardPut(board, entry) {
  var next = {};
  var src = board || {};
  for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) next[k] = src[k];
  var key = freqBoardKey(entry.hz);
  var prev = next[key] || null;
  var nums = [];
  var list = (entry && entry.numbers) || [];
  for (var i = 0; i < list.length && nums.length < LOTTO_PICK; i++) {
    var n = Number(list[i]);
    if (n >= LOTTO_MIN && n <= LOTTO_MAX && nums.indexOf(n) < 0) nums.push(n);
  }
  nums.sort(function (a, b) { return a - b; });
  next[key] = {
    key: key,
    hz: entry.hz,
    label: entry.label || frequencyProfile(entry.hz).label,
    numbers: nums,
    at: entry.at || Date.now(),
    count: (prev ? prev.count || 0 : 0) + 1
  };
  return next;
}
function freqBoardRows(board) {
  var out = [];
  var order = freqBoardOrder();
  for (var i = 0; i < order.length; i++) {
    var row = board && board[order[i]];
    if (row && row.numbers && row.numbers.length) out.push(row);
  }
  return out;
}
/* 2개 이상 주파수 줄에 나온 번호 — 금색 강조 대상.
   v7: 중복 횟수 내림차순 → 같으면 번호 오름차순으로 정렬해 돌려준다.
   [ { n: 6, count: 4 }, { n: 18, count: 3 }, … ] */
function freqBoardCommonStats(board) {
  var counts = zeros(46);
  var rows = freqBoardRows(board);
  for (var i = 0; i < rows.length; i++) {
    var seen = {};
    for (var k = 0; k < rows[i].numbers.length; k++) {
      var n = rows[i].numbers[k];
      if (seen[n]) continue;
      seen[n] = 1;
      counts[n]++;
    }
  }
  var out = [];
  for (var v = LOTTO_MIN; v <= LOTTO_MAX; v++) if (counts[v] >= 2) out.push({ n: v, count: counts[v] });
  out.sort(function (a, b) { return b.count - a.count || a.n - b.n; });
  return out;
}
/* v10: 🌟 공통 번호를 '표의 최근 줄'이 아니라 freq 메뉴의 전체 누적 기록으로 합산한다.
   freqBoardCommonStats(board) 는 표에 남은 주파수 줄(최대 7줄)만 세므로, 10회를 돌려도
   마지막 한 바퀴만 보였다. 이 함수는 lotto_mode_history_v1['freq'] 의 모든 회차·게임을
   세어(10회면 10회 전부) 번호마다 몇 게임에서 나왔는지(N회) 내림차순 → 번호 오름차순으로
   돌려준다. 2게임 이상에서 나온 번호만 '공통'으로 본다. */
function freqHistoryCommonStats(entries) {
  var st = modeDupStats(entries);
  return {
    list: st.dupes,
    counts: st.counts,
    entries: st.entries,
    games: st.games,
    maxCount: st.dupes.length ? st.dupes[0].count : 0
  };
}
function freqBoardCommon(board) {
  var stats = freqBoardCommonStats(board);
  var out = [];
  for (var i = 0; i < stats.length; i++) out.push(stats[i].n);
  out.sort(function (a, b) { return a - b; });
  return out;
}
function loadFreqBoard() {
  var raw = storeGet(FREQ_BOARD_KEY, null);
  if (!raw || typeof raw !== "object") return {};
  var out = {};
  var order = freqBoardOrder();
  for (var i = 0; i < order.length; i++) {
    var row = raw[order[i]];
    if (!row || !row.numbers || !row.numbers.length) continue;
    out[order[i]] = {
      key: order[i], hz: row.hz, label: row.label || frequencyProfile(row.hz).label,
      numbers: row.numbers.slice(0, LOTTO_PICK), at: row.at || 0, count: row.count || 1
    };
  }
  return out;
}
function saveFreqBoard(board) { return storeSet(FREQ_BOARD_KEY, board || {}); }
function clearFreqBoard() { storeRemove(FREQ_BOARD_KEY); return {}; }

/* ═══════════════ v11 ⭐ 내 관심번호표 (lotto_favorites_v1) ═══════════════
   복권방에 들고 가서 한눈에 보려고, 각 메뉴에서 뽑은 6자리와 주파수 결과표의 줄을
   ⭐(관심)로 담아 두는 목록이다. 메뉴 + 같은 6개 번호는 같은 항목으로 보고, 한 번 더
   누르면 목록에서 뺀다(토글). 주파수는 줄(3Hz·6Hz·…)마다 따로 담기므로 식별 키에
   주파수를 넣는다 — 같은 6개가 다른 주파수 줄에 나와도 각각 담긴다.
   저장 모양: [ { key, mode, label, numbers:[6], hz, at } ] — 담은 순서를 그대로 지킨다. */
var FAVORITES_KEY = "lotto_favorites_v1";
var FAVORITE_MODES = ["multi", "anomaly", "toad", "committee", "freq", "pair"];
var FAVORITE_MAX = 60;
var FAVORITE_MODE_LABEL = {
  multi: "🌌 다중통계", anomaly: "🌪️ 이변번호", toad: "🐸 황금두꺼비",
  committee: "🏛️ AI 위원회", freq: "〰️ 주파수", pair: "⚛️ 1:1 공명"
};

function favoriteKey(mode, numbers, hz) {
  var m = String(mode == null ? "" : mode);
  var head = m === "freq" ? "freq:" + (hz == null || hz === "" ? "-" : String(hz)) : m;
  return head + "|" + cleanResultNumbers(numbers).join(",");
}

/* 담을 항목 하나로 정리한다 — 6개가 아니면 null(담을 수 없다) */
function favoriteEntry(mode, numbers, opts) {
  opts = opts || {};
  var m = String(mode == null ? "" : mode);
  if (FAVORITE_MODES.indexOf(m) < 0) return null;
  var nums = cleanResultNumbers(numbers);
  if (nums.length !== LOTTO_PICK) return null;
  var hz = m === "freq" ? (opts.hz == null || opts.hz === "" ? null : opts.hz) : null;
  var label = String(opts.label || "");
  if (!label && m === "freq" && hz != null) label = frequencyProfile(hz).label;
  if (!label) label = FAVORITE_MODE_LABEL[m];
  return {
    key: favoriteKey(m, nums, hz), mode: m, label: label, numbers: nums,
    hz: hz, at: Number(opts.at) || Date.now()
  };
}

function favoriteIndexOf(list, item) {
  var arr = Array.isArray(list) ? list : [];
  var key = (typeof item === "string") ? item : (item && item.key);
  if (!key) return -1;
  for (var i = 0; i < arr.length; i++) {
    if (arr[i] && arr[i].key === key) return i;
  }
  return -1;
}

function favoriteHas(list, item) { return favoriteIndexOf(list, item) >= 0; }

/* 담기/빼기 토글 — 새 목록을 돌려준다(원본은 건드리지 않는다) */
function favoriteToggle(list, item) {
  var next = (Array.isArray(list) ? list : []).slice();
  var i = favoriteIndexOf(next, item);
  if (i >= 0) {
    next.splice(i, 1);
    return { list: next, added: false };
  }
  if (!item || !item.key) return { list: next, added: false };
  next.push(item);
  if (next.length > FAVORITE_MAX) next = next.slice(next.length - FAVORITE_MAX);
  return { list: next, added: true };
}

function favoriteRemove(list, keyOrItem) {
  var next = (Array.isArray(list) ? list : []).slice();
  var i = favoriteIndexOf(next, keyOrItem);
  if (i >= 0) next.splice(i, 1);
  return next;
}

function favoritesByMode(list, mode) {
  var arr = Array.isArray(list) ? list : [];
  var m = String(mode == null ? "" : mode);
  return arr.filter(function (it) { return it && it.mode === m; });
}

/* 담은 항목들만 합산해 번호별 출현 횟수 순위를 만든다 — 주파수 체크 줄들로 최다 순위를 낼 때 쓴다 */
function favoriteStats(entries) {
  var list = entries || [];
  var counts = zeros(46);
  var games = 0, entryCount = 0;
  for (var i = 0; i < list.length; i++) {
    var it = list[i] || {};
    var nums = cleanResultNumbers(it.numbers);
    if (nums.length !== LOTTO_PICK) continue;
    entryCount++;
    games++;
    for (var k = 0; k < nums.length; k++) counts[nums[k]]++;
  }
  var ranked = rankNumbers(counts);
  return {
    counts: counts, list: ranked, games: games, entries: entryCount,
    maxCount: ranked.length ? ranked[0].count : 0,
    top: ranked.slice(0, LOTTO_PICK)
  };
}

function favoriteTopNumbers(entries, count) {
  var st = favoriteStats(entries);
  return st.list.slice(0, count || LOTTO_PICK).map(function (d) { return d.n; });
}

/* 복권방에서 그대로 마킹할 수 있는 표기 — 두 자리, 한 칸 띄어쓰기 */
function formatFavNumbers(numbers) {
  return cleanResultNumbers(numbers).map(pad2).join(" ");
}

function favoriteMenuLabel(mode) {
  var m = String(mode == null ? "" : mode);
  for (var i = 0; i < MODES.length; i++) if (MODES[i].id === m) return MODES[i].emoji + " " + MODES[i].name;
  return FAVORITE_MODE_LABEL[m] || m;
}

/* 카톡·메모장에 붙여넣기 좋은 전체 관심번호표 */
function favoritesCopyText(list, opts) {
  opts = opts || {};
  var arr = Array.isArray(list) ? list : [];
  if (!arr.length) return "";
  var lines = ["⭐ 내 관심번호표" + (opts.date ? " · " + opts.date : "")];
  FAVORITE_MODES.forEach(function (mode) {
    var items = favoritesByMode(arr, mode);
    if (!items.length) return;
    lines.push("");
    lines.push("[" + favoriteMenuLabel(mode).replace(/^\S+\s/, "") + "]");
    items.forEach(function (it) {
      var tag = (mode === "freq" && it.label) ? it.label + "  " : "";
      lines.push("  " + tag + formatFavNumbers(it.numbers));
    });
  });
  var top = favoriteTopNumbers(favoritesByMode(arr, "freq"), LOTTO_PICK);
  if (top.length) {
    lines.push("");
    lines.push("🏆 주파수 최다 " + top.length + "개  " + top.map(pad2).join(" "));
  }
  return lines.join("\n");
}

/* 주파수 체크 줄들만의 최다 6개 한 줄 복사 — 많이 나온 순서 그대로 적는다 */
function favoriteTopCopyText(entries, count) {
  var st = favoriteStats(entries);
  var top = st.list.slice(0, count || LOTTO_PICK);
  if (!top.length) return "";
  return "🏆 주파수 최다 " + top.length + "개 (" + st.entries + "줄 · " + st.games + "게임 합산)\n" +
    top.map(function (d) { return pad2(d.n); }).join(" ");
}

function loadFavorites() {
  var raw = storeGet(FAVORITES_KEY, null);
  var out = [];
  if (!Array.isArray(raw)) return out;
  for (var i = 0; i < raw.length && out.length < FAVORITE_MAX; i++) {
    var row = raw[i];
    if (!row || typeof row !== "object") continue;
    var it = favoriteEntry(row.mode, row.numbers, { hz: row.hz, label: row.label, at: row.at });
    if (!it) continue;
    if (favoriteHas(out, it)) continue;
    out.push(it);
  }
  return out;
}

function saveFavorites(list) {
  var arr = Array.isArray(list) ? list : [];
  return storeSet(FAVORITES_KEY, arr.slice(-FAVORITE_MAX));
}
function favoritesClear() { storeRemove(FAVORITES_KEY); return []; }

/* ═══════════════ v7 메뉴별 마지막 발급 결과 ═══════════════
   메뉴(다중통계·주파수·이변번호·황금두꺼비·AI 위원회)마다 마지막 발급 결과를 따로
   보관한다. 다른 메뉴를 갔다가 돌아오거나 앱을 새로 열어도 그 메뉴에서 뽑았던 번호가
   그대로 다시 보이고, 한 번도 뽑지 않은 메뉴는 빈 상태로 시작한다.
   저장 모양(스냅숏)은 화면이 다시 그리는 데 필요한 값만 담는다:
     · 게임형: { mode, at, games:[{numbers, hz, summary, lines}], fixed, excluded, ai, aiMeta }
     · 위원회: { mode:"committee", at, note, demo, size, members:[…], common, fixed, excluded } */
var MODE_RESULTS_KEY = "lotto_mode_results_v1";
var MODE_RESULT_MODES = ["multi", "freq", "anomaly", "toad", "committee", "pair"];

function cleanResultNumbers(list) {
  var out = [];
  var src = list || [];
  for (var i = 0; i < src.length && out.length < LOTTO_PICK; i++) {
    var n = Number(src[i]);
    if (n >= LOTTO_MIN && n <= LOTTO_MAX && out.indexOf(n) < 0) out.push(n);
  }
  out.sort(function (a, b) { return a - b; });
  return out;
}

function modeResultSnapshot(mode, res) {
  if (!res || mode == null) return null;
  var m = String(mode);
  if (m === "committee") {
    var members = [];
    var srcMembers = res.members || [];
    for (var i = 0; i < srcMembers.length; i++) {
      var mem = srcMembers[i] || {};
      var nums = cleanResultNumbers(mem.numbers);
      if (nums.length !== LOTTO_PICK) continue;
      members.push({
        index: Number(mem.index) || members.length + 1,
        name: String(mem.name || ("위원 " + (members.length + 1))),
        emoji: String(mem.emoji || "🗳️"),
        providerLabel: String(mem.providerLabel || ""),
        providerColor: String(mem.providerColor || "#6ee7a8"),
        model: String(mem.model || ""),
        demo: !!mem.demo, ai: !!mem.ai,
        reason: String(mem.reason || ""), note: String(mem.note || ""),
        numbers: nums
      });
    }
    if (!members.length) return null;
    return {
      mode: "committee", at: Number(res.at) || Date.now(),
      note: String(res.note || committeeMetaText(members)),
      demo: !!res.demo, size: members.length,
      members: members, common: committeeCommon(members),
      fixed: (res.fixed || []).slice(), excluded: (res.excluded || []).slice()
    };
  }
  var games = [];
  var srcGames = res.games || [];
  for (var g = 0; g < srcGames.length; g++) {
    var game = srcGames[g] || {};
    var gn = cleanResultNumbers(game.numbers);
    if (gn.length !== LOTTO_PICK) continue;
    var row = { numbers: gn };
    if (game.hz != null) row.hz = game.hz;
    if (game.summary) {
      row.summary = {
        sum: game.summary.sum, odd: game.summary.odd, even: game.summary.even,
        consec: game.summary.consec, avgSum: game.summary.avgSum
      };
    }
    if (game.lines && game.lines.length) {
      row.lines = game.lines.slice(0, 6).map(function (ln) {
        return { icon: String(ln.icon || ""), title: String(ln.title || ""), detail: String(ln.detail || "") };
      });
    }
    /* v14 ⚛️ 1:1 공명 — 직전 회차 번호 → 짝꿍 번호·공명도까지 스냅숏에 남긴다.
       탭을 오갔다 돌아와도 1:1 매칭 카드가 그대로 되살아난다. */
    if (game.pairs && game.pairs.length) {
      row.pairs = game.pairs.slice(0, PAIR_SOURCES).map(function (p) {
        p = p || {};
        return {
          from: Number(p.from) || 0, to: Number(p.to) || 0,
          pct: Number(p.pct) || 0, margin: Number(p.margin) || 0,
          runnerUp: Number(p.runnerUp) || 0, runnerPct: Number(p.runnerPct) || 0,
          hz: Number(p.hz) || 0, harmonic: Number(p.harmonic) || 0
        };
      });
    }
    if (game.sources && game.sources.length) row.sources = cleanResultNumbers(game.sources);
    if (game.round) row.round = Number(game.round) || 0;
    if (game.steps) row.steps = Number(game.steps) || 0;
    if (game.scan && typeof game.scan === "object") {
      row.scan = {
        steps: Number(game.scan.steps) || 0, span: Number(game.scan.span) || 0,
        candidates: Number(game.scan.candidates) || 0, scanned: Number(game.scan.scanned) || 0
      };
    }
    games.push(row);
  }
  if (!games.length) return null;
  return {
    mode: m, at: Number(res.at) || Date.now(), games: games,
    fixed: (res.fixed || []).slice(), excluded: (res.excluded || []).slice(),
    itemId: res.itemId || null,
    ai: res.ai ? String(res.ai).slice(0, 4000) : "",
    aiMeta: res.aiMeta ? String(res.aiMeta).slice(0, 120) : ""
  };
}

function normalizeModeResult(mode, raw) {
  if (!raw || typeof raw !== "object") return null;
  var snap = modeResultSnapshot(mode, raw);
  if (!snap) return null;
  snap.at = Number(raw.at) || snap.at;
  return snap;
}

function loadModeResults() {
  var raw = storeGet(MODE_RESULTS_KEY, null);
  var out = {};
  if (!raw || typeof raw !== "object") return out;
  for (var i = 0; i < MODE_RESULT_MODES.length; i++) {
    var mode = MODE_RESULT_MODES[i];
    var res = normalizeModeResult(mode, raw[mode]);
    if (res) out[mode] = res;
  }
  return out;
}

function saveModeResults(map) { return storeSet(MODE_RESULTS_KEY, map || {}); }
function modeResultsPut(map, mode, res) {
  var next = {};
  var src = map || {};
  for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) next[k] = src[k];
  var snap = modeResultSnapshot(mode, res);
  if (snap) next[String(mode)] = snap;
  else delete next[String(mode)];
  return next;
}
function modeResultsGet(map, mode) { return (map && map[mode]) ? map[mode] : null; }
function modeResultsClear() { storeRemove(MODE_RESULTS_KEY); return {}; }

/* 메뉴에 결과가 없을 때 보여 줄 안내 — 다른 메뉴의 번호를 절대 빌려 오지 않는다 */
function modeEmptyState(mode) {
  var committee = mode === "committee";
  return {
    emoji: committee ? "🏛️" : "🎟️",
    title: "아직 이 메뉴에서 발급한 번호가 없어요",
    hint: committee
      ? "아래 '🗳️ 위원회 소집'을 눌러 위원들을 불러 보세요."
      : "아래 '🎰 번호 발급'을 눌러 보세요."
  };
}

/* ═══════════════ v8 메뉴별 누적 기록 · 오늘 총통계 ═══════════════
   v7 이 '메뉴별 마지막 결과' 하나만 남겼다면, v8 은 메뉴마다 번호를 발급할 때마다
   기록을 계속 쌓는다(최신 회차가 맨 위, 1회·2회·3회… 라벨).
   그 메뉴에서 지금까지 뽑힌 모든 게임의 번호를 세어 중복 횟수 내림차순 → 번호 오름차순
   순위를 만들고, 여섯 번째 메뉴 '🏆 오늘 총통계'는 오늘(로컬 YYYY-MM-DD) 다섯 메뉴 전체를
   합산한다. 저장 키는 lotto_mode_history_v1 이다. */
var MODE_HISTORY_KEY = "lotto_mode_history_v1";
/* v10: 주파수는 한 바퀴에 7줄(3·6·9·369·639·963·은하×지구)이라 10회만 돌려도 70회가 쌓인다.
   60 에서 자르면 '10회 전부'가 60회로 줄어들므로 200회까지 보관한다(5메뉴 ≈ 200KB). */
var MODE_HISTORY_MAX = 200;     /* 메뉴마다 최근 200회까지 보관 */
var MODE_SHORT = { multi: "다중", freq: "주파", anomaly: "이변", toad: "두꺼비", committee: "위원회", pair: "1:1", total: "총통계" };

/* 여섯 번째 메뉴 — 추첨 엔진이 아니라 오늘의 집계 화면이라 MODES 와 분리한다.
   MODES(추첨 엔진 5개)는 테스트·엔진 선택이 그대로 쓰고, 화면 탭은 TABS 를 쓴다. */
var TOTAL_MODE = {
  id: "total", emoji: "⭐", name: "내 관심표", tag: "복권방용 · 담은 번호 한눈에",
  desc: "메뉴별로 ⭐ 담은 조합과 주파수 체크 줄에서 가장 많이 나온 번호를 복권방에서 한눈에"
};
var TABS = MODES.concat([TOTAL_MODE]);

function modeShort(id) { return MODE_SHORT[String(id)] || MODE_LABEL[String(id)] || String(id); }

/* 로컬 날짜 키 — UTC 가 아니라 기기 시간대의 연-월-일을 쓴다 */
function localDateKey(ts) {
  var d = (ts instanceof Date) ? ts : new Date(ts == null ? Date.now() : Number(ts));
  if (!isFinite(d.getTime())) d = new Date();
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}
function localTimeKey(ts) {
  var d = new Date(Number(ts));
  if (!isFinite(d.getTime())) return "--:--";
  return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}

/* 발급 결과 → 누적 기록에 넣을 게임 목록. 위원회는 위원 한 명이 한 게임이다. */
function modeHistoryGames(mode, res) {
  var out = [];
  if (!res) return out;
  var i, nums;
  if (String(mode) === "committee") {
    var members = res.members || [];
    for (i = 0; i < members.length; i++) {
      nums = cleanResultNumbers(members[i] && members[i].numbers);
      if (nums.length !== LOTTO_PICK) continue;
      out.push({ numbers: nums, by: String((members[i] && members[i].name) || "") });
    }
    return out;
  }
  var games = res.games || [];
  for (i = 0; i < games.length; i++) {
    var g = games[i] || {};
    nums = cleanResultNumbers(g.numbers);
    if (nums.length !== LOTTO_PICK) continue;
    var row = { numbers: nums };
    if (g.hz != null) row.hz = g.hz;
    out.push(row);
  }
  return out;
}

/* 한 번의 발급을 한 회차 기록으로 — 날짜(로컬)와 시각을 함께 남긴다 */
function modeHistoryEntry(mode, res, at) {
  var m = String(mode == null ? "" : mode);
  if (MODE_RESULT_MODES.indexOf(m) < 0) return null;
  var games = modeHistoryGames(m, res);
  if (!games.length) return null;
  var when = Number(at != null ? at : (res && res.at != null ? res.at : Date.now()));
  if (!isFinite(when) || when <= 0) when = Date.now();
  return {
    no: 0, mode: m, at: when, date: localDateKey(when),
    games: games,
    fixed: uniqSorted((res && res.fixed) || []),
    excluded: uniqSorted((res && res.excluded) || [])
  };
}

function normalizeModeHistoryEntry(mode, raw) {
  if (!raw || typeof raw !== "object") return null;
  var when = Number(raw.at);
  var entry = modeHistoryEntry(mode, raw, (isFinite(when) && when > 0) ? when : undefined);
  if (!entry) return null;
  if (isFinite(when) && when > 0) entry.at = when;
  entry.date = localDateKey(entry.at);
  if (typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)) entry.date = raw.date;
  entry.no = Math.max(0, Math.floor(Number(raw.no) || 0));
  return entry;
}

function emptyModeHistory() {
  var out = {};
  for (var i = 0; i < MODE_RESULT_MODES.length; i++) out[MODE_RESULT_MODES[i]] = [];
  return out;
}

function loadModeHistory() {
  var raw = storeGet(MODE_HISTORY_KEY, null);
  var out = emptyModeHistory();
  if (!raw || typeof raw !== "object") return out;
  for (var i = 0; i < MODE_RESULT_MODES.length; i++) {
    var mode = MODE_RESULT_MODES[i];
    var src = raw[mode];
    if (!Array.isArray(src)) continue;
    var list = [];
    for (var k = 0; k < src.length && list.length < MODE_HISTORY_MAX; k++) {
      var e = normalizeModeHistoryEntry(mode, src[k]);
      if (e) list.push(e);
    }
    out[mode] = list;
  }
  return out;
}

function saveModeHistory(map) { return storeSet(MODE_HISTORY_KEY, map || {}); }
function modeHistoryList(map, mode) {
  var list = map && map[String(mode)];
  return Array.isArray(list) ? list : [];
}

/* 새 발급을 맨 위에 쌓는다 — 회차 라벨(no)은 그 메뉴에서 1, 2, 3… 으로 계속 올라간다 */
function modeHistoryPut(map, mode, res, at) {
  var next = {};
  var src = map || {};
  var i;
  for (i = 0; i < MODE_RESULT_MODES.length; i++) {
    var key = MODE_RESULT_MODES[i];
    next[key] = Array.isArray(src[key]) ? src[key].slice() : [];
  }
  var m = String(mode == null ? "" : mode);
  var entry = modeHistoryEntry(m, res, at);
  if (!entry) return next;
  var list = next[m];
  var maxNo = 0;
  for (i = 0; i < list.length; i++) maxNo = Math.max(maxNo, Math.floor(Number(list[i].no) || 0));
  entry.no = maxNo + 1;
  list.unshift(entry);
  next[m] = list.slice(0, MODE_HISTORY_MAX);
  return next;
}

function modeHistoryClearMode(map, mode) {
  var next = {};
  var src = map || {};
  for (var i = 0; i < MODE_RESULT_MODES.length; i++) {
    var key = MODE_RESULT_MODES[i];
    next[key] = Array.isArray(src[key]) ? src[key].slice() : [];
  }
  next[String(mode)] = [];
  return next;
}

/* '오늘 기록 초기화' — 그 날짜의 회차만 지우고 지난 날짜는 남긴다 */
function modeHistoryClearDate(map, dateKey) {
  var key = String(dateKey || localDateKey(Date.now()));
  var next = {};
  var src = map || {};
  for (var i = 0; i < MODE_RESULT_MODES.length; i++) {
    var mode = MODE_RESULT_MODES[i];
    var list = Array.isArray(src[mode]) ? src[mode] : [];
    next[mode] = list.filter(function (e) { return e && e.date !== key; });
  }
  return next;
}

function modeHistoryClear() {
  storeRemove(MODE_HISTORY_KEY);
  return emptyModeHistory();
}

/* 번호 집계 → 중복 횟수 내림차순 → 같으면 번호 오름차순 */
function rankNumbers(counts) {
  var out = [];
  for (var n = LOTTO_MIN; n <= LOTTO_MAX; n++) {
    if (counts[n] > 0) out.push({ n: n, count: counts[n] });
  }
  out.sort(function (a, b) { return b.count - a.count || a.n - b.n; });
  return out;
}

/* 한 메뉴의 누적 기록 전체를 세어 순위를 만든다 (1회 이상 전부, 2회 이상은 dupes) */
function modeDupStats(entries) {
  var list = entries || [];
  var counts = zeros(46);
  var games = 0, entryCount = 0;
  for (var i = 0; i < list.length; i++) {
    var e = list[i] || {};
    entryCount++;
    var gs = e.games || [];
    for (var g = 0; g < gs.length; g++) {
      var nums = gs[g].numbers || [];
      games++;
      for (var k = 0; k < nums.length; k++) {
        var n = Number(nums[k]);
        if (n >= LOTTO_MIN && n <= LOTTO_MAX) counts[n]++;
      }
    }
  }
  var ranked = rankNumbers(counts);
  return {
    counts: counts, list: ranked, games: games, entries: entryCount,
    maxCount: ranked.length ? ranked[0].count : 0,
    dupes: ranked.filter(function (d) { return d.count >= 2; })
  };
}

/* 오늘(로컬 날짜) 다섯 메뉴 전체 합산 — 총 게임 수·메뉴별 요약·번호별 출처 */
function todayTotalStats(map, dateKey) {
  var date = String(dateKey || localDateKey(Date.now()));
  var counts = zeros(46);
  var games = 0, entries = 0, active = 0;
  var byNumber = {}, modes = {};
  for (var i = 0; i < MODE_RESULT_MODES.length; i++) {
    var mode = MODE_RESULT_MODES[i];
    var list = modeHistoryList(map, mode);
    var mCounts = zeros(46), mGames = 0, mEntries = 0;
    for (var e = 0; e < list.length; e++) {
      var entry = list[e];
      if (!entry || entry.date !== date) continue;
      mEntries++;
      var gs = entry.games || [];
      for (var g = 0; g < gs.length; g++) {
        var nums = gs[g].numbers || [];
        mGames++;
        for (var k = 0; k < nums.length; k++) {
          var n = Number(nums[k]);
          if (n < LOTTO_MIN || n > LOTTO_MAX) continue;
          counts[n]++; mCounts[n]++;
          if (!byNumber[n]) byNumber[n] = [];
          if (byNumber[n].indexOf(mode) < 0) byNumber[n].push(mode);
        }
      }
    }
    games += mGames;
    entries += mEntries;
    if (mEntries) {
      active++;
      modes[mode] = { mode: mode, entries: mEntries, games: mGames, counts: mCounts, list: rankNumbers(mCounts) };
    }
  }
  var ranked = rankNumbers(counts);
  return {
    date: date, counts: counts, list: ranked, games: games, entries: entries, activeMenus: active,
    maxCount: ranked.length ? ranked[0].count : 0, byNumber: byNumber, modes: modes
  };
}

/* 순위 상위 N개 번호 (TOP 6 복사 · TOP 5 고정수) */
function topRankedNumbers(stats, count) {
  var list = (stats && stats.list) || [];
  var out = [];
  for (var i = 0; i < list.length && out.length < (count || LOTTO_PICK); i++) out.push(list[i].n);
  return out;
}
function formatTopNumbers(stats, count) {
  return topRankedNumbers(stats, count).map(pad2).join(", ");
}

/* ═══════════════ v8 메뉴별 AI 해설 보관 (lotto_mode_ai_v1) ═══════════════
   v7 까지는 AI 해설이 발급 결과 스냅숏 안에만 붙어 있어 화면이 마지막 한 건을
   다시 그리면 다른 메뉴의 해설이 남거나 사라졌다. v8 은 메뉴(다섯 + total)마다
   해설을 따로 보관해, 탭을 오가도 그 메뉴에서 받은 해설만 보인다. */
var MODE_AI_KEY = "lotto_mode_ai_v1";
var MODE_AI_MODES = MODE_RESULT_MODES.concat(["total"]);
var MODE_AI_MAX = 4000;

function emptyModeAI() {
  var out = {};
  for (var i = 0; i < MODE_AI_MODES.length; i++) out[MODE_AI_MODES[i]] = null;
  return out;
}

function loadModeAI() {
  var raw = storeGet(MODE_AI_KEY, null);
  var out = emptyModeAI();
  if (!raw || typeof raw !== "object") return out;
  for (var i = 0; i < MODE_AI_MODES.length; i++) {
    var mode = MODE_AI_MODES[i];
    var row = raw[mode];
    if (!row || typeof row !== "object" || !row.text) continue;
    out[mode] = {
      text: String(row.text).slice(0, MODE_AI_MAX),
      meta: String(row.meta || "").slice(0, 120),
      at: Number(row.at) || 0
    };
  }
  return out;
}

function saveModeAI(map) { return storeSet(MODE_AI_KEY, map || {}); }
function modeAIGet(map, mode) {
  var row = map && map[String(mode)];
  return row && row.text ? row : null;
}
function modeAIPut(map, mode, text, meta, at) {
  var next = {};
  var src = map || {};
  for (var i = 0; i < MODE_AI_MODES.length; i++) next[MODE_AI_MODES[i]] = src[MODE_AI_MODES[i]] || null;
  var m = String(mode);
  if (MODE_AI_MODES.indexOf(m) < 0) return next;
  var t = String(text == null ? "" : text).slice(0, MODE_AI_MAX);
  if (!t) { next[m] = null; return next; }
  next[m] = { text: t, meta: String(meta || "").slice(0, 120), at: Number(at) || Date.now() };
  return next;
}
function modeAIClear(map, mode) {
  var next = {};
  var src = map || {};
  for (var i = 0; i < MODE_AI_MODES.length; i++) next[MODE_AI_MODES[i]] = src[MODE_AI_MODES[i]] || null;
  next[String(mode)] = null;
  return next;
}

/* ═══════════════ v6 주파수 소리 (Web Audio) ═══════════════
   369·639·963Hz 는 실제 그 주파수의 사인파(+은은한 하모닉).
   3·6·9Hz 와 슈만 공명 7.83Hz 는 사람 가청 한계(20Hz) 아래라 그대로 내면 들리지 않는다.
   그래서 136.1Hz(낮은 도) · 174Hz 캐리어에 그 주기의 진폭 변조(LFO)를 걸어
   '맥동'으로 주기를 귀로 느끼게 한다. 볼륨은 낮게(0.05~0.075) 유지한다. */
var CARRIER_LOW = 136.1;
var CARRIER_MID = 174.0;
var AUDIO_PLANS = {
  "3":      { key: "3",      hz: 3,    mode: "am",   carrier: CARRIER_LOW, lfo: 3,    partials: [{ mult: 2, gain: 0.10 }], level: 0.075 },
  "6":      { key: "6",      hz: 6,    mode: "am",   carrier: CARRIER_LOW, lfo: 6,    partials: [{ mult: 2, gain: 0.10 }], level: 0.075 },
  "9":      { key: "9",      hz: 9,    mode: "am",   carrier: CARRIER_MID, lfo: 9,    partials: [{ mult: 2, gain: 0.09 }], level: 0.075 },
  "369":    { key: "369",    hz: 369,  mode: "tone", carrier: 369, lfo: 0, partials: [{ mult: 2, gain: 0.12 }, { mult: 3, gain: 0.05 }], level: 0.060 },
  "639":    { key: "639",    hz: 639,  mode: "tone", carrier: 639, lfo: 0, partials: [{ mult: 2, gain: 0.10 }, { mult: 3, gain: 0.04 }], level: 0.050 },
  "963":    { key: "963",    hz: 963,  mode: "tone", carrier: 963, lfo: 0, partials: [{ mult: 2, gain: 0.08 }], level: 0.045 },
  "cosmic": { key: "cosmic", hz: EARTH_SCHUMANN_HZ, mode: "am", carrier: CARRIER_LOW, lfo: EARTH_SCHUMANN_HZ,
              partials: [{ mult: 2, gain: 0.08 }, { mult: 3, gain: 0.04 }], level: 0.075 }
};
function audioPlan(hz) { return AUDIO_PLANS[freqBoardKey(hz)] || AUDIO_PLANS["3"]; }

/* ═══════════════ 3D 우주 궤도 (주파수 모드 v2) ═══════════════
   번호 node 가 가만히 서 있지 않고 우주 궤도를 따라 계속 공전·유영한다.
   위치는 '번호 + 시간'만으로 정해지는 결정적인 함수라 3D(three3d.js)와
   2D 폴백이 같은 궤도를 쓰고, 테스트도 좌표 변화를 직접 확인할 수 있다. */
function orbitParams(n, hz) {
  var rng = makeRng(hashSeed("orbit|" + n + "|" + (hz || 3)));
  var shell = n <= 15 ? 0 : (n <= 33 ? 1 : 2);
  var baseR = [3.1, 5.2, 7.4][shell];
  return {
    n: n, shell: shell,
    radius: baseR + (rng() - 0.5) * 1.3,
    tilt: (rng() - 0.5) * 1.25 + shell * 0.18,
    phase: rng() * Math.PI * 2,
    speed: (0.10 + rng() * 0.17) * (shell === 1 ? -1 : 1),
    bobAmp: 0.32 + rng() * 0.62,
    bobSpeed: 0.45 + rng() * 0.85,
    y0: (rng() - 0.5) * 1.7
  };
}

function orbitPos(n, t, hz) {
  var p = orbitParams(n, hz);
  var a = p.phase + t * p.speed;
  var x = Math.cos(a) * p.radius;
  var z = Math.sin(a) * p.radius;
  var y = p.y0 + Math.sin(t * p.bobSpeed + p.phase) * p.bobAmp;
  var ct = Math.cos(p.tilt), st = Math.sin(p.tilt);
  return {
    x: x,
    y: y * ct - z * st,
    z: z * ct + y * st,
    shell: p.shell,
    radius: p.radius
  };
}

function runFrequency(opts) {
  opts = opts || {};
  var sel = normalizeSelection(opts.fixed, opts.excluded);
  if (!sel.ok) return { ok: false, message: sel.message };
  var prof = frequencyProfile(opts.hz);
  var hz = prof.hz;
  var cosmic = !!prof.cosmic;
  var seed = hashSeed(opts.seed == null ? Math.random() + "" : opts.seed);
  var rng = makeRng(seed);
  var stats = opts.stats;
  var pool = candidatesFor(sel);
  var pos = nodeLayout();
  var phases = zeros(46), sigSum = zeros(46), sigPeak = zeros(46), peak = zeros(46);
  var bgPhaseG = zeros(46), bgPhaseE = zeros(46);
  var n;
  for (n = 1; n <= 45; n++) {
    phases[n] = rng() * Math.PI * 2;
    bgPhaseG[n] = rng() * Math.PI * 2;
    bgPhaseE[n] = rng() * Math.PI * 2;
  }
  var w3 = interferenceWeights(hz);
  var useBg = opts.background !== false;
  /* v13: 네 번째 공명 파동 — 최근 3회차 잔향 + 직전 회차 숫자 고유 주파수 코드 */
  var echoMap = echoField(stats && stats.draws ? stats.draws : null);
  var echo = echoInfo(stats && stats.draws ? stats.draws : null);

  var emitters = [
    { x: 0.5, y: 0.5, phase: phases[1], spin: 0 },
    { x: 0.5 + 0.3 * Math.cos(phases[2]), y: 0.5 + 0.3 * Math.sin(phases[2]), phase: phases[2], spin: 1 },
    { x: 0.5 + 0.32 * Math.cos(phases[3] + 2), y: 0.5 + 0.32 * Math.sin(phases[3] + 2), phase: phases[3], spin: -1 }
  ];
  var STEPS = 150, SPAN = 4.8;
  for (var step = 0; step < STEPS; step++) {
    var t = (step / STEPS) * SPAN;
    for (var ei = 0; ei < emitters.length; ei++) {
      var em = emitters[ei];
      var er = 0.06 + 0.10 * ei;
      em.x = 0.5 + Math.cos(em.phase + t * prof.beat * 0.55 * (ei === 0 ? 0 : 1) + ei) * er;
      em.y = 0.5 + Math.sin(em.phase + t * prof.beat * 0.55 * (ei === 0 ? 0 : 1) + ei) * er;
    }
    for (var pi = 0; pi < pool.length; pi++) {
      var num = pool[pi];
      var p = pos[num];
      /* 바탕 파동 두 겹 — 은하는 바깥에서 중심으로, 지구는 중심에서 바깥으로.
         두 파동이 마주 보며 같은 위상으로 만나는 자리가 '보강 간섭' 지점이다. */
      var rad = Math.sqrt((p.x - 0.5) * (p.x - 0.5) + (p.y - 0.5) * (p.y - 0.5)) / 0.475;
      var galaxyW = Math.sin(2 * Math.PI * GALAXY_BEAT * t - rad * 9.42 + bgPhaseG[num]);
      var earthW = Math.sin(2 * Math.PI * EARTH_BEAT * t + rad * 7.83 + bgPhaseE[num]);
      var amp = 0;
      for (var e2 = 0; e2 < emitters.length; e2++) {
        var dx = p.x - emitters[e2].x, dy = p.y - emitters[e2].y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var wave = Math.sin(2 * Math.PI * prof.beat * t - dist * 22 + emitters[e2].phase);
        amp += wave * Math.exp(-dist * 2.1) / (1 + dist * 2.2);
      }
      var resonance = harmonicFor(num, hz);
      var flutter = 0.55 + 0.45 * Math.abs(Math.sin(2 * Math.PI * (prof.beat / 3) * t + phases[num]));
      var signal;
      if (cosmic) {
        /* 순수 공명 — 선택 주파수 없이 두 바탕 파동만. 같은 위상으로 포개질 때 2배로 커진다 */
        signal = useBg ? Math.abs(galaxyW + earthW) * 0.5 : 0.5;
      } else if (useBg) {
        /* 3중 간섭 — 선택 주파수 + 은하 수소선 + 지구 슈만 공명 */
        signal = Math.abs(amp * w3.freq + galaxyW * w3.galaxy + earthW * w3.earth);
      } else {
        signal = Math.abs(amp);
      }
      /* v13: 이번 장에서 이 번호 자리의 정상파 위상 — 발급할 때마다 달라져
         같은 회차·같은 주파수라도 다른 6개가 나오고, 3·6·9 계열 밖의 번호도
         간섭이 맞물리면 지형 위로 올라온다 */
      var standing = 0.5 + 0.5 * Math.cos(phases[num]);
      var wave3 = signal * flutter * (0.5 + 0.5 * standing);
      var statBoost = 1 + 0.10 * ((stats.freq[num] / stats.maxFreq) - 0.5);
      sigSum[num] += wave3 * statBoost;
      if (wave3 > sigPeak[num]) sigPeak[num] = wave3;
      var e3 = wave3 * resonance;
      if (e3 > peak[num]) peak[num] = e3;
    }
  }

  /* ═══ v13: 네 파동의 합 — 4중 공명 장 ═══
     ① 3중 간섭(선택 주파수 + 은하 1,420.4MHz + 지구 7.83Hz)  45%
     ② 하모닉 공명(주파수의 3·6·9 색깔)                    30%
     ③ 최근 3회차 잔향 + 직전 회차 숫자 고유 주파수 코드       25%
     세 가지를 각자 0~1 로 맞춘 뒤 합친다. 그래서 하모닉이 높은 3·6·9 계열만
     독식하지 않고, 간섭이 크게 맞물린 다른 번호도 지형 위로 치고 오른다. */
  var maxSig = 0, maxPeak = 0;
  for (n = 1; n <= 45; n++) {
    if (sigSum[n] > maxSig) maxSig = sigSum[n];
    if (sigPeak[n] > maxPeak) maxPeak = sigPeak[n];
  }
  maxSig = maxSig || 1; maxPeak = maxPeak || 1;
  var hMin = 1, hMax = 0;
  for (n = 1; n <= 45; n++) {
    var hv = harmonicFor(n, hz);
    if (hv < hMin) hMin = hv;
    if (hv > hMax) hMax = hv;
  }
  var hSpan = (hMax - hMin) || 1;
  var score = zeros(46), norm = zeros(46), maxScore = 0;
  for (n = 1; n <= 45; n++) {
    var interference = 0.6 * (sigSum[n] / maxSig) + 0.4 * (sigPeak[n] / maxPeak);
    var harmonicPart = clamp((harmonicFor(n, hz) - hMin) / hSpan, 0, 1);
    score[n] = FOUR_WAVE.interference * interference
      + FOUR_WAVE.harmonic * harmonicPart
      + FOUR_WAVE.echo * echoMap[n];
    if (score[n] > maxScore) maxScore = score[n];
  }
  maxScore = maxScore || 1;
  for (n = 1; n <= 45; n++) norm[n] = score[n] / maxScore;

  var ranked = pool.slice().sort(function (a, b) {
    var d = score[b] - score[a];
    return d !== 0 ? d : (rng() - 0.5);
  });
  var out = sel.fixed.slice();
  for (var ri = 0; ri < ranked.length && out.length < LOTTO_PICK; ri++) {
    if (out.indexOf(ranked[ri]) < 0) out.push(ranked[ri]);
  }
  out.sort(function (a, b) { return a - b; });

  var best = ranked.slice(0, 6).sort(function (a, b) { return a - b; });
  return {
    ok: true, mode: "freq", numbers: out, hz: hz, cosmic: cosmic,
    hzLabel: prof.label, hzColor: prof.color, hzFamily: prof.family, hzBeat: prof.beat,
    top: best, energy: norm, peak: peak, positions: pos,
    triple: {
      galaxy: w3.galaxy, earth: w3.earth, frequency: w3.freq,
      galaxyMhz: GALAXY_MHZ, earthHz: EARTH_SCHUMANN_HZ
    },
    background: { galaxy: GALAXY_MHZ, earth: EARTH_SCHUMANN_HZ, active: useBg },
    emitters: emitters.map(function (e) { return { x: e.x, y: e.y }; }),
    echo: echo,
    fourFold: {
      weights: { interference: FOUR_WAVE.interference, harmonic: FOUR_WAVE.harmonic, echo: FOUR_WAVE.echo },
      echoRounds: ECHO_WEIGHTS.slice(0, echo.weights.length),
      interference: FOUR_WAVE.interference, harmonic: FOUR_WAVE.harmonic, frequency: FOUR_WAVE.echo,
      echo: FOUR_WAVE.echo
    },
    stats: { resonant: out.map(function (x) { return harmonicFor(x, hz); }) },
    fixed: sel.fixed, excluded: sel.excluded, seed: seed,
    note: (cosmic
      ? "은하 1,420.4MHz × 지구 7.83Hz 보강 간섭 — " + out.length + "개가 가장 강하게 울렸습니다"
      : prof.label + " " + prof.family + " 공명 — " + out.length + "개가 가장 크게 울렸습니다") +
      (echo.active ? " · 🎯 " + echo.span + "회 잔향 + " + echo.last + "회 코드 " + echo.numbers.length + "개가 네 번째 파동으로 겹쳤습니다" : "")
  };
}

/* ═══════════════ ③ 이변번호 (최저 확률 역추적) ═══════════════ */

function tailCount(list, value, tol) {
  var c = 0;
  for (var i = 0; i < list.length; i++) if (Math.abs(list[i] - value) <= tol) c++;
  return c;
}
function exactShare(list, value) {
  var c = 0;
  for (var i = 0; i < list.length; i++) if (list[i] === value) c++;
  return c;
}

function setFeatures(set, stats) {
  var sum = sumOf(set), odd = 0, high = 0, cons = 0, dec = zeros(5), ends = zeros(10), diffs = {};
  var i;
  for (i = 0; i < set.length; i++) {
    var n = set[i];
    if (n % 2 === 1) odd++;
    if (n >= 23) high++;
    dec[decadeIndex(n)]++;
    ends[n % 10]++;
    if (i > 0 && n - set[i - 1] === 1) cons++;
  }
  var diffCount = 0;
  for (i = 0; i < set.length; i++) for (var j = i + 1; j < set.length; j++) {
    var d = set[j] - set[i];
    if (!diffs[d]) { diffs[d] = 1; diffCount++; }
  }
  var endDup = 0;
  for (i = 0; i < 10; i++) if (ends[i] > 1) endDup += ends[i] - 1;
  var decMax = 0, decIdx = 0;
  for (i = 0; i < 5; i++) if (dec[i] > decMax) { decMax = dec[i]; decIdx = i; }
  var lowFreqIncluded = 0;
  for (i = 0; i < set.length; i++) if (stats.freq[set[i]] <= stats.N * 0.11) lowFreqIncluded++;
  return {
    sum: sum, odd: odd, high: high, cons: cons, endDup: endDup,
    decMax: decMax, decIdx: decIdx, ac: diffCount - 5,
    lowFreq: lowFreqIncluded
  };
}

/* 각 특징이 역대 실제 회차에서 얼마나 희귀했는지(0~1) — 작을수록 희귀 */
function featureRarity(f, stats) {
  var N = stats.N || 1;
  var sumTol = 12;
  var pSum = Math.max(tailFromHist(stats.sumHist, f.sum, sumTol), 1) / N;
  var pOdd = Math.max(histShare(stats.oddHist, f.odd), 1) / N;
  var pCons = Math.max(histShare(stats.consHist, f.cons), 1) / N;
  var pAc = Math.max(histShare(stats.acHist, f.ac), 1) / N;
  var pEnd = Math.max(histShare(stats.endDupHist, f.endDup), 1) / N;
  var pDec = Math.max(histShare(stats.decMaxHist, f.decMax), 1) / N;
  var comb = pSum * pOdd * pCons * pAc * pEnd * pDec;
  return { sum: pSum, odd: pOdd, cons: pCons, ac: pAc, endDup: pEnd, decMax: pDec, comb: comb };
}

function histShare(hist, value) {
  if (!hist) return 0;
  return hist[value] || 0;
}
function tailFromHist(hist, value, tol) {
  if (!hist) return 0;
  var c = 0;
  for (var v = value - tol; v <= value + tol; v++) c += hist[v] || 0;
  return c;
}

function numberWeightedProbability(set, stats) {
  var p = 1, N = stats.N || 1;
  for (var i = 0; i < set.length; i++) {
    p *= (stats.freq[set[i]] + 6) / (N + 45);
  }
  return p;
}

function anomalyScore(set, stats) {
  var f = setFeatures(set, stats);
  var r = featureRarity(f, stats);
  var pNum = numberWeightedProbability(set, stats);
  /* 낮을수록 더 '안 나올 것 같은' 조합.
     특징을 그냥 다 곱하면 '1~9 여섯 개 연속' 같은 조합만 독점해서, 특징별 무게를 둔다. */
  var score = Math.log(pNum + 1e-12)
    + 0.55 * Math.log(r.sum + 1e-12)
    + 0.45 * Math.log(r.odd + 1e-12)
    + 0.22 * (Math.log(r.cons + 1e-12) + Math.log(r.ac + 1e-12))
    + 0.18 * (Math.log(r.endDup + 1e-12) + Math.log(r.decMax + 1e-12));
  /* 한 구간(1~9 등)에 6개가 전부 몰린 조합은 '만들어 낸' 느낌이 강해 약하게 감점 */
  if (f.decMax === 6) score += 1.0;
  if (f.cons >= 4) score += 0.18;
  return { score: score, features: f, rarity: r, pNum: pNum };
}

function structuredCandidates(pool, sel, rng, count) {
  var out = [];
  var i;
  function add(list) {
    var s = uniqSorted(list);
    if (s.length !== LOTTO_PICK) return;
    for (i = 0; i < sel.excluded.length; i++) if (s.indexOf(sel.excluded[i]) >= 0) return;
    for (i = 0; i < sel.fixed.length; i++) if (s.indexOf(sel.fixed[i]) < 0) return;
    out.push(s);
  }
  /* 같은 구간 몰림 */
  for (var d = 0; d < 5; d++) {
    var dec = pool.filter(function (n) { return decadeIndex(n) === d; });
    if (dec.length >= 6) {
      for (var t = 0; t < 60; t++) {
        add(sel.fixed.concat(shuffleRng(dec.slice(), rng).slice(0, LOTTO_PICK - sel.fixed.length)));
      }
      /* 그 구간 전부 + 인접 */
    }
  }
  /* 등차수열 · 연속 러시 */
  for (var start = 1; start <= 20; start++) {
    for (var diff = 1; diff <= 6; diff++) {
      var seq = [];
      for (var k = 0; k < 6; k++) seq.push(start + diff * k);
      add(seq);
    }
  }
  /* 극단 합계 (최소·최대 근처) */
  add([1, 2, 3, 4, 5, 6]);
  add([40, 41, 42, 43, 44, 45]);
  add([1, 2, 3, 43, 44, 45]);
  /* 전부 홀수 / 전부 짝수 */
  var odds = pool.filter(function (n) { return n % 2 === 1; });
  var evens = pool.filter(function (n) { return n % 2 === 0; });
  if (odds.length >= 6) add(sel.fixed.concat(shuffleRng(odds.slice(), rng).slice(0, LOTTO_PICK - sel.fixed.length)));
  if (evens.length >= 6) add(sel.fixed.concat(shuffleRng(evens.slice(), rng).slice(0, LOTTO_PICK - sel.fixed.length)));
  /* 같은 끝수 */
  for (var e = 0; e < 10; e++) {
    var sameEnd = pool.filter(function (n) { return n % 10 === e; });
    if (sameEnd.length >= 4) add(sel.fixed.concat(sameEnd.slice(0, LOTTO_PICK - sel.fixed.length)));
  }
  return out;
}

function runAnomaly(opts) {
  opts = opts || {};
  var sel = normalizeSelection(opts.fixed, opts.excluded);
  if (!sel.ok) return { ok: false, message: sel.message };
  var stats = opts.stats;
  var seed = hashSeed(opts.seed == null ? Math.random() + "" : opts.seed);
  var rng = makeRng(seed);
  var pool = candidatesFor(sel);
  var trials = opts.trials || 9000;

  /* 가장 희귀한 후보 60개를 남겨 두고, 그 안에서 씨앗에 따라 고른다.
     → 같은 통계라도 매번 '제일 희귀한 하나'만 나오지 않고, 상위 희귀 조합 사이에서
       골라져 게임마다 다른 이변 번호가 나온다. */
  var TOP_KEEP = 200;
  var top = [];
  var seen = {};
  var considered = 0;

  function insertTop(entry) {
    if (top.length < TOP_KEEP) {
      top.push(entry);
      if (top.length === TOP_KEEP) top.sort(function (a, b) { return a.score - b.score; });
      return;
    }
    if (entry.score >= top[top.length - 1].score) return;
    top[top.length - 1] = entry;
    top.sort(function (a, b) { return a.score - b.score; });
  }

  function consider(set) {
    var key = set.join(",");
    if (seen[key]) return;
    seen[key] = 1;
    considered++;
    var a = anomalyScore(set, stats);
    insertTop({ score: a.score, set: set.slice(), features: a.features, rarity: a.rarity, pNum: a.pNum });
  }

  var struct = structuredCandidates(pool, sel, rng, trials);
  for (var si = 0; si < struct.length; si++) consider(struct[si]);

  for (var t = 0; t < trials; t++) {
    var cand = pickWeighted(pool, antiWeights(pool, stats), LOTTO_PICK, rng, sel.fixed);
    if (cand.length === LOTTO_PICK) consider(cand);
  }

  var best;
  if (top.length) {
    top.sort(function (a, b) { return a.score - b.score; });
    /* 구조(구간 분포+홀짝)가 똑같은 조합만 잔뜩 나오지 않게 다양성 필터 */
    var sigCount = {}, diverse = [];
    for (var ti = 0; ti < top.length; ti++) {
      var f2 = top[ti].features;
      var sig = f2.decIdx + ":" + f2.decMax + ":" + f2.odd + ":" + f2.cons + ":" + f2.endDup;
      if ((sigCount[sig] || 0) >= 2) continue;
      sigCount[sig] = (sigCount[sig] || 0) + 1;
      diverse.push(top[ti]);
      if (diverse.length >= 40) break;
    }
    if (!diverse.length) diverse = top.slice(0, 40);
    var pickIdx = Math.min(diverse.length - 1, Math.floor(rng() * Math.min(diverse.length, 16)));
    best = diverse[pickIdx];
    best.rank = top.indexOf(best) + 1;
  } else {
    var fallback = finalizeSet(pool, baseScores(pool, stats), sel.fixed, sel, rng);
    best = { score: -999, set: fallback, features: setFeatures(fallback, stats), rarity: { comb: 0 }, pNum: 0 };
  }

  var lines = anomalyLines(best.set, best.features, best.rarity, stats);
  /* 특징들이 한꺼번에 겹칠수록 100에 가까운 '희귀도 지수' (0~99) */
  var consideredN = Math.max(considered, 1);
  var rankN = Math.max(best.rank || 1, 1);
  var topPercent = Math.max(0.1, Math.round((rankN / consideredN) * 10000) / 100);
  var rarityIndex = Math.round(clamp(100 - (rankN / consideredN) * 100, 50, 99));
  return {
    ok: true, mode: "anomaly", numbers: best.set,
    features: best.features, rarity: best.rarity, rarityIndex: rarityIndex,
    topPercent: topPercent, considered: consideredN,
    probability: best.pNum, lines: lines,
    fixed: sel.fixed, excluded: sel.excluded, seed: seed,
    note: "역대 " + stats.N.toLocaleString() + "회 기준 — 가장 희귀한 특징을 모은 조합"
  };
}

function antiWeights(pool, stats) {
  /* 통계적으로 '덜 나온' 번호에 더 자주 뽑히게 해서 이변 후보를 만든다 */
  var w = zeros(46);
  var maxGap = stats.gapMax || 1;
  for (var i = 0; i < pool.length; i++) {
    var n = pool[i];
    var cold = 1 - (stats.freq[n] / stats.maxFreq);
    var gap = stats.gaps[n] / maxGap;
    w[n] = 0.05 + 0.6 * cold + 0.5 * gap;
  }
  return w;
}

function pctText(p) {
  if (!p || p <= 0) return "0%";
  var v = p * 100;
  if (v >= 1) return v.toFixed(1) + "%";
  if (v >= 0.01) return v.toFixed(2) + "%";
  if (v >= 0.001) return v.toFixed(3) + "%";
  return v.toPrecision(2) + "%";
}

function anomalyLines(set, f, rarity, stats) {
  var lines = [];
  var pct = function (p) { return pctText(p); };
  lines.push({
    icon: "🎯", title: "번호 " + set.join(" · "),
    detail: "역대 출현이 적은 번호에 무게를 두고 골랐습니다. " +
      "이 조합의 데이터 가중 확률은 " + pctText(numberWeightedProbability(set, stats)) + " 수준."
  });
  lines.push({
    icon: "➕", title: "합계 " + f.sum,
    detail: "역대 평균 합계 " + Math.round(stats.sumAvg) + ". 합계 " + (f.sum - 12) + "~" + (f.sum + 12) +
      " 구간은 역대 " + tailCount(stats.sums, f.sum, 12) + "회(" + pct(rarity.sum) + ")뿐입니다."
  });
  lines.push({
    icon: "⚖️", title: "홀 " + f.odd + " : 짝 " + (6 - f.odd),
    detail: "역대 이 홀짝 비율은 " + exactShare(stats.odds, f.odd) + "회(" + pct(rarity.odd) + "). " +
      (f.odd === 6 || f.odd === 0 ? "한쪽으로 완전히 쏠린 조합입니다." : "흔한 편은 아닙니다.")
  });
  if (f.cons > 0) {
    lines.push({
      icon: "🔗", title: "연속번호 " + f.cons + "쌍",
      detail: "역대 연속번호 " + f.cons + "쌍은 " + exactShare(stats.cons, f.cons) + "회(" + pct(rarity.cons) + ")."
    });
  } else {
    lines.push({
      icon: "🔗", title: "연속번호 0쌍",
      detail: "역대 연속번호가 하나도 없는 회차는 " + exactShare(stats.cons, 0) + "회(" + pct(rarity.cons) + ")입니다."
    });
  }
  lines.push({
    icon: "🔚", title: "끝수 중복 " + f.endDup + "개 · " + decadeLabel(f.decIdx) + " 구간 " + f.decMax + "개",
    detail: "끝수 겹침 " + f.endDup + "개는 역대 " + exactShare(stats.endDup, f.endDup) + "회(" + pct(rarity.endDup) + "), " +
      decadeLabel(f.decIdx) + " 구간에 " + f.decMax + "개 몰린 회차는 " + exactShare(stats.decMax, f.decMax) + "회(" + pct(rarity.decMax) + ")."
  });
  lines.push({
    icon: "🧊", title: "AC값 " + f.ac + " (번호 간격의 다양성)",
    detail: "역대 AC " + f.ac + "은 " + exactShare(stats.acs, f.ac) + "회(" + pct(rarity.ac) + "). " +
      (f.ac <= 4 ? "번호가 촘촘히 붙어 있는 조합입니다." : "번호가 넓게 흩어진 조합입니다.")
  });
  return lines;
}

/* ═══════════════ ④ 황금두꺼비 (랜덤) ═══════════════ */

function runToad(opts) {
  opts = opts || {};
  var sel = normalizeSelection(opts.fixed, opts.excluded);
  if (!sel.ok) return { ok: false, message: sel.message };
  var seed = hashSeed(opts.seed == null ? Math.random() + "" : opts.seed);
  var rng = makeRng(seed);
  var stats = opts.stats;
  var pool = candidatesFor(sel);
  /* v13: 직전 회차 고유 주파수 코드의 잔향을 은은하게 얹은 가중치 (자유로운 랜덤이 기본) */
  var draws = stats && stats.draws ? stats.draws : null;
  var echo = echoInfo(draws);
  var set = pickWeighted(pool, toadEchoWeights(pool, draws), LOTTO_PICK, rng, sel.fixed);
  set = uniqSorted(set.concat(sel.fixed));
  var guard = 0;
  while (set.length < LOTTO_PICK && guard++ < 200) {
    var n = pool[Math.floor(rng() * pool.length)];
    if (set.indexOf(n) < 0) set.push(n);
  }
  set.sort(function (a, b) { return a - b; });
  var moods = ["두리번", "혀 날름", "깡충", "꿀꺽", "힘주기", "💩 배출"];
  return {
    ok: true, mode: "toad", numbers: set.slice(0, LOTTO_PICK),
    fixed: sel.fixed, excluded: sel.excluded, seed: seed,
    moods: moods,
    echo: echo,
    note: "두꺼비가 " + LOTTO_PICK + "번 삼키고 " + LOTTO_PICK + "번 배출했습니다" +
      (echo.active ? " · " + echo.short + "이 몸을 타고 흐르며 은은하게 섞였습니다" : "")
  };
}

function uniformWeights(pool) {
  var w = zeros(46);
  for (var i = 0; i < pool.length; i++) w[pool[i]] = 1;
  return w;
}

/* ═══════════════ 통합 발급 ═══════════════ */

function issueSet(mode, opts) {
  opts = opts || {};
  opts.stats = opts.stats || defaultStats();
  if (mode === "freq") return runFrequency(opts);
  if (mode === "anomaly") return runAnomaly(opts);
  if (mode === "toad") return runToad(opts);
  if (mode === "pair") return runPair(opts);
  return runMultiUniverse(opts);
}

function issueGames(mode, opts) {
  opts = opts || {};
  var games = clamp(Number(opts.games) || 1, 1, 5);
  var sel = normalizeSelection(opts.fixed, opts.excluded);
  if (!sel.ok) return { ok: false, message: sel.message };
  var baseSeed = opts.seed == null ? (Date.now() + "|" + Math.random()) : opts.seed;
  var results = [];
  var seen = {};
  for (var g = 0; g < games; g++) {
    var attempt = 0, res = null;
    do {
      res = issueSet(mode, {
        fixed: sel.fixed, excluded: sel.excluded, stats: opts.stats,
        hz: opts.hz, seed: baseSeed + "|g" + g + "|a" + attempt,
        trials: opts.trials || Math.max(2200, Math.round(11000 / games))
      });
      attempt++;
    } while (res.ok && seen[res.numbers.join(",")] && attempt < 12);
    if (!res.ok) return res;
    seen[res.numbers.join(",")] = 1;
    results.push(res);
  }
  return { ok: true, mode: mode, games: results, fixed: sel.fixed, excluded: sel.excluded };
}

/* ═══════════════ AI 제공사 ═══════════════ */

var PROVIDERS = {
  gemini: {
    id: "gemini", label: "Gemini", short: "G", color: "#8ab4f8", free: true,
    model: "gemini-3.6-flash",
    /* 드롭다운 후보 — 자동 우회 목록(무료 예비 모델)을 그대로 고를 수 있게 둔다 */
    models: ["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-2.0-flash", "gemini-2.0-flash-lite", "gemini-3.8-flash"],
    signup: "https://aistudio.google.com/apikey",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/models/",
    help: "Google AI Studio에서 무료 발급"
  },
  chatgpt: {
    id: "chatgpt", label: "ChatGPT", short: "GPT", color: "#6ee7a8", free: false,
    model: "gpt-6-luna",
    models: ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-4o-mini"],
    signup: "https://platform.openai.com/api-keys",
    endpoint: "https://api.openai.com/v1/chat/completions",
    help: "OpenAI 플랫폼 · 유료 크레딧 필요"
  },
  claude: {
    id: "claude", label: "Claude", short: "CL", color: "#ffb37a", free: false,
    model: "claude-sonnet-4-5",
    models: ["claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"],
    signup: "https://console.anthropic.com/settings/keys",
    endpoint: "https://api.anthropic.com/v1/messages",
    help: "Anthropic 콘솔 · 유료 크레딧 필요"
  },
  groq: {
    id: "groq", label: "Groq", short: "GQ", color: "#ffd166", free: true,
    model: "openai/gpt-oss-20b",
    models: ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b", "llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    signup: "https://console.groq.com/keys",
    endpoint: "https://api.groq.com/openai/v1/chat/completions",
    help: "Groq 콘솔에서 무료 발급 · 빠른 응답"
  },
  openrouter: {
    id: "openrouter", label: "OpenRouter", short: "OR", color: "#c4a7ff", free: true,
    model: "openrouter/auto",
    models: ["openrouter/auto", "meta-llama/llama-3.3-70b-instruct:free", "openrouter/free", "openai/gpt-4o-mini"],
    signup: "https://openrouter.ai/keys",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    help: "OpenRouter에서 무료 모델 키 발급"
  }
};
var PROVIDER_ORDER = ["gemini", "chatgpt", "claude", "groq", "openrouter"];

function apiError(status, detail, provider) {
  var e = new Error(detail || ("HTTP " + status));
  e.status = status;
  e.detail = detail || "";
  e.provider = provider || "";
  return e;
}

/* 붙여넣은 키에 섞인 공백·줄바꿈·보이지 않는 글자·앞의 "Bearer "를 정리하고,
   쓸 수 없는 글자(한글 등)는 fetch 의 알 수 없는 오류 대신 분명한 오류로 알려 준다. */
function cleanKeyText(v) {
  var s = String(v == null ? "" : v);
  if (typeof s.normalize === "function") s = s.normalize("NFKC");
  s = s.replace(/[\u200b\u200c\u200d\ufeff]/g, "");
  s = s.trim().replace(/^Bearer\s+/i, "").trim();
  return s;
}
function cleanApiKey(key, label) {
  var s = cleanKeyText(key);
  if (!s) return "";
  if (/[^\x21-\x7e]/.test(s)) {
    throw apiError(0, (label || "AI") + " API 키에 쓸 수 없는 글자(한글·공백·줄바꿈 등)가 들어 있습니다. 키를 다시 복사해 붙여넣어 주세요.", label);
  }
  return s;
}

function modelFor(providerId, chosen) {
  var p = PROVIDERS[providerId];
  if (!p) return "";
  var m = String(chosen || "").trim();
  return m || p.model;
}

function aiPrompt(ctx) {
  if (ctx && ctx.mode === "total") return totalAiPrompt(ctx);
  var mode = ctx.mode;
  var nums = (ctx.numbers || []).join(", ");
  var lines = [];
  lines.push("너는 로또 6/45 번호 발급기의 해설가다. 한국어로 짧고 통통 튀게, 겁주지 말고 솔직하게 말한다.");
  lines.push("아래 번호는 앱이 역대 당첨 통계와 시뮬레이션으로 뽑은 결과다. 실제 당첨을 보장하지 않는다는 점을 숨기지 않는다.");
  lines.push("");
  lines.push("- 모드: " + (MODE_LABEL[mode] || mode));
  lines.push("- 이번 번호: " + nums);
  if (ctx.fixed && ctx.fixed.length) lines.push("- 사용자가 고정한 번호: " + ctx.fixed.join(", "));
  if (ctx.excluded && ctx.excluded.length) lines.push("- 사용자가 제외한 번호: " + ctx.excluded.join(", "));
  if (ctx.summary) {
    var s = ctx.summary;
    lines.push("- 합계 " + s.sum + " / 홀짝 " + s.odd + ":" + s.even + " / 연속 " + s.consec + "쌍 / 역대 평균 합계 " + s.avgSum);
  }
  if (ctx.hz) lines.push("- 공명 주파수: " + ctx.hz + "Hz");
  if (ctx.anomalyLines && ctx.anomalyLines.length) lines.push("- 이변번호 특징: " + ctx.anomalyLines.join(" / "));
  if (ctx.dup && ctx.dup.length) {
    lines.push("- 이 메뉴 누적 " + (ctx.dupEntries || 0) + "회 · " + (ctx.dupGames || 0) + "게임에서의 중복 순위: " +
      ctx.dup.slice(0, 8).map(function (d) { return pad2(d.n) + "(" + d.count + "회)"; }).join(", "));
  }
  if (ctx.statsLine) lines.push("- 데이터: " + ctx.statsLine);
  lines.push("");
  lines.push("바로 이 메뉴에서 방금 뽑은 번호만 해설한다. 다른 메뉴의 번호는 언급하지 않는다.");
  lines.push("3~5문장으로 답한다. 1) 이 번호들의 성격 한 줄 2) 통계에서 눈에 띄는 점 3) 재미있는 비유 한 가지. 이모지는 문장마다 하나까지. 마지막에 '재미로만!' 같은 짧은 말로 끝낸다.");
  return lines.join("\n");
}

/* 🏆 오늘 총통계 해설 — 다섯 메뉴 오늘 전체 순위·메뉴별 요약을 한 번에 본다 */
function totalAiPrompt(ctx) {
  var lines = [];
  lines.push("너는 로또 6/45 번호 발급기의 해설가다. 한국어로 짧고 통통 튀게, 겁주지 말고 솔직하게 말한다.");
  lines.push("아래는 오늘 하루 다섯 메뉴(다중통계·주파수·이변번호·황금두꺼비·AI 위원회)에서 뽑힌 번호를 모두 합산한 결과다. 실제 당첨을 보장하지 않는다.");
  lines.push("");
  lines.push("- 모드: 🏆 오늘 총통계 · " + (ctx.date || ""));
  lines.push("- 오늘 발급 " + (ctx.entries || 0) + "회 · 총 " + (ctx.games || 0) + "게임");
  var rank = ctx.rank || [];
  if (rank.length) {
    lines.push("- 오늘 전체 중복 순위: " + rank.slice(0, 10).map(function (d) {
      return pad2(d.n) + "(" + d.count + "회" + (d.modes && d.modes.length ? " · " + d.modes.join("·") : "") + ")";
    }).join(", "));
  }
  var menus = ctx.menus || [];
  if (menus.length) {
    lines.push("- 메뉴별: " + menus.map(function (m) {
      return m.label + " " + m.entries + "회·" + m.games + "게임" + (m.top ? "(최다 " + pad2(m.top.n) + " " + m.top.count + "회)" : "");
    }).join(" / "));
  }
  if (ctx.statsLine) lines.push("- 데이터: " + ctx.statsLine);
  lines.push("");
  lines.push("3~5문장으로 답한다. 1) 오늘 가장 많이 겹친 번호와 그 이유를 짧게 2) 메뉴별로 눈에 띄는 차이 3) 내일 참고할 만한 재미있는 한마디. 이모지는 문장마다 하나까지. 마지막에 '재미로만!' 같은 짧은 말로 끝낸다.");
  return lines.join("\n");
}

function providerRequest(providerId, model, key, prompt, maxTokens) {
  var p = PROVIDERS[providerId];
  var mt = maxTokens || 500;
  /* Groq·OpenRouter 의 추론(reasoning) 모델은 max_tokens 를 추론에 다 써 버리고
     message.content 를 빈 문자열로 돌려준다. 넉넉히 1000 이상을 준다. */
  if (providerId === "groq" || providerId === "openrouter") mt = Math.max(mt, 1200);
  if (providerId === "gemini") {
    return {
      url: p.endpoint + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(key),
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.95, topP: 0.95, maxOutputTokens: mt }
        })
      }
    };
  }
  if (providerId === "claude") {
    return {
      url: p.endpoint,
      init: {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true"
        },
        body: JSON.stringify({
          model: model, max_tokens: mt,
          messages: [{ role: "user", content: prompt }]
        })
      }
    };
  }
  return {
    url: p.endpoint,
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + key
      },
      body: JSON.stringify({
        model: model,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.95,
        max_tokens: mt
      })
    }
  };
}

function extractAIText(providerId, data) {
  if (!data) return "";
  if (providerId === "gemini") {
    var c = data.candidates && data.candidates[0];
    if (!c || !c.content || !c.content.parts) return "";
    return c.content.parts.map(function (x) { return x.text || ""; }).join("").trim();
  }
  if (providerId === "claude") {
    var parts = data.content || [];
    var t = "";
    for (var i = 0; i < parts.length; i++) if (parts[i] && parts[i].type === "text") t += parts[i].text || "";
    return t.trim();
  }
  /* OpenAI 호환(Groq·OpenRouter·ChatGPT): content 가 비면 reasoning 필드까지 본다.
     추론 모델(gpt-oss·qwen 등)은 추론을 reasoning_content 에만 쓰고 content 를 비우기도 한다. */
  var ch = data.choices && data.choices[0];
  if (!ch) return "";
  var msg = ch.message || {};
  var content = msg.content;
  if (Array.isArray(content)) {
    content = content.map(function (part) {
      if (typeof part === "string") return part;
      return (part && part.text) || "";
    }).join("");
  }
  if (typeof content === "string" && content.trim()) return content.trim();
  var reasoning = msg.reasoning_content || msg.reasoning || ch.reasoning_content || ch.reasoning;
  if (typeof reasoning === "string" && reasoning.trim()) return reasoning.trim();
  if (typeof ch.text === "string" && ch.text.trim()) return ch.text.trim();
  return "";
}

function apiErrorMessage(status, raw) {
  var text = String(raw || "");
  try {
    var d = JSON.parse(text);
    if (d && d.error) {
      if (typeof d.error === "string") return d.error;
      if (d.error.message) return d.error.message;
    }
    if (d && d.message) return d.message;
  } catch (e) { /* JSON 아님 */ }
  if (status === 401 || status === 403) return "API 키가 거부되었습니다. 키를 다시 확인해 주세요.";
  if (status === 429) return "요청 한도를 넘었습니다. 잠시 뒤 다시 시도해 주세요.";
  if (status === 404) return "모델을 찾지 못했습니다. 설정에서 모델을 바꿔 주세요.";
  if (status >= 500) return "제공사 서버가 혼잡합니다. 잠시 뒤 다시 시도해 주세요.";
  return text.slice(0, 200) || ("HTTP " + status);
}

/* Gemini 무료 모델 자동 우회 목록 — 실기기에서 잘 통과한 gemini-3.5-flash-lite 를 맨 앞에 둔다.
   무료 한도(quota) 초과(429 / RESOURCE_EXHAUSTED / You exceeded your current quota), 혼잡(503),
   모델 없음(404) 이면 이 순서로 즉시 다음 무료 모델을 부른다. */
var GEMINI_FALLBACK_MODELS = ["gemini-3.5-flash-lite", "gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-2.0-flash", "gemini-2.0-flash-lite"];
var GEMINI_FALLBACK_STATUS = [429, 503, 404];
var GEMINI_QUOTA_TEXT = /RESOURCE_EXHAUSTED|exceeded your current quota|exceeded the quota|quota|rate limit|too many requests/i;
var AI_AUTH_TEXT = /API key not valid|API_KEY_INVALID|API_KEY_EXPIRED|API key expired|invalid api key|PERMISSION_DENIED|unregistered callers/i;

/* 빈 답변이 잦은 추론 모델의 비추론 빠른 대체 모델 — 자동으로 한 번 더 시도한다 */
var AI_FALLBACK_MODELS = {
  groq: ["llama-3.1-8b-instant", "llama-3.3-70b-versatile"],
  openrouter: ["meta-llama/llama-3.3-70b-instruct:free", "openrouter/free", "openai/gpt-4o-mini"],
  chatgpt: ["gpt-4o-mini"],
  gemini: GEMINI_FALLBACK_MODELS,
  claude: []
};
function aiFallbackModels(providerId, model) {
  var list = AI_FALLBACK_MODELS[providerId] || [];
  var out = [];
  for (var i = 0; i < list.length; i++) if (list[i] !== model && out.indexOf(list[i]) < 0) out.push(list[i]);
  return out;
}
/* 키 자체가 거부된 오류는 모델을 바꿔도 소용없다 — 재시도하지 않고 그대로 알린다. */
function aiAuthFailure(err) {
  if (!err) return false;
  if (err.status === 401 || err.status === 403) return true;
  return AI_AUTH_TEXT.test(String(err.detail || "") + " " + String(err.message || ""));
}
/* Gemini 무료 한도(quota)가 찼는지 — 상태 코드가 429 가 아니어도 문구로 잡는다. */
function aiQuotaExceeded(err) {
  if (!err) return false;
  if (err.status === 429) return true;
  return GEMINI_QUOTA_TEXT.test(String(err.detail || "") + " " + String(err.message || ""));
}
/* 같은 모델을 다시 부르지 않고, 빈 답변·모델 미지원·혼잡·무료 한도 초과일 때 다음 모델로 넘어간다 */
function aiShouldFallback(err, providerId) {
  if (!err) return false;
  if (aiAuthFailure(err)) return false;
  if (typeof err.name === "string" && err.name === "AbortError") return false;
  if (err.empty) return true;
  if (providerId === "gemini") {
    if (GEMINI_FALLBACK_STATUS.indexOf(err.status) >= 0) return true;
    if (aiQuotaExceeded(err)) return true;
  }
  return err.status === 400 || err.status === 404 || err.status === 422;
}

function callAIOnce(providerId, model, clean, prompt, opts) {
  var p = PROVIDERS[providerId];
  var req = providerRequest(providerId, model, clean, prompt, opts.maxTokens);
  var ms = opts.timeout || 25000;
  var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  var timer = null;
  var signal = ctrl ? ctrl.signal : undefined;
  if (opts.signal) {
    signal = opts.signal;
  }
  var fetchInit = req.init;
  fetchInit.signal = signal;
  if (timer === null && !opts.signal && ctrl) {
    timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms);
  }
  return fetch(req.url, fetchInit).then(function (res) {
    return res.text().then(function (raw) {
      var data = {};
      try { data = JSON.parse(raw); } catch (e) {}
      if (!res.ok) throw apiError(res.status, apiErrorMessage(res.status, raw), p.label);
      var text = extractAIText(providerId, data);
      if (!text) {
        var emptyErr = apiError(0, "AI가 빈 답변을 보냈습니다. 모델을 바꿔 보세요.", p.label);
        emptyErr.empty = true;
        throw emptyErr;
      }
      return { text: text, model: model, provider: providerId };
    });
  }).catch(function (err) {
    if (err && err.name === "AbortError") throw apiError(0, "AI 응답이 늦어 시간 초과했습니다. 다시 시도해 주세요.", p.label);
    if (err && err.status !== undefined) throw err;
    throw apiError(0, (p.label + " 연결 실패 — " + (err && err.message ? err.message : "네트워크/CORS 차단")), p.label);
  }).finally(function () {
    if (timer) clearTimeout(timer);
  });
}

function callAI(providerId, key, model, prompt, opts) {
  opts = opts || {};
  var p = PROVIDERS[providerId];
  if (!p) return Promise.reject(apiError(0, "알 수 없는 AI 제공사입니다.", providerId));
  var clean;
  try { clean = cleanApiKey(key, p.label); } catch (e) { return Promise.reject(e); }
  if (!clean) return Promise.reject(apiError(0, p.label + " API 키가 비어 있습니다.", p.label));
  var m = modelFor(providerId, model);
  var chain = [m].concat(aiFallbackModels(providerId, m));
  var idx = 0;
  var lastErr = null;
  var tried = [];
  function attempt() {
    if (idx >= chain.length) return Promise.reject(lastErr || apiError(0, p.label + " 응답이 비어 있습니다.", p.label));
    var useModel = chain[idx++];
    tried.push(useModel);
    return callAIOnce(providerId, useModel, clean, prompt, opts).then(function (out) {
      /* 예비 모델로 넘어가서 성공했으면 화면이 그 사실을 보여 줄 수 있게 남긴다 */
      if (out && tried.length > 1) { out.fallback = true; out.tried = tried.slice(); }
      return out;
    }).catch(function (err) {
      lastErr = err;
      if (idx < chain.length && aiShouldFallback(err, providerId)) return attempt();
      throw finishAIError(providerId, err, tried);
    });
  }
  return attempt();
}

/* 마지막 실패에 실제로 시도한 모델 목록을 남기고, Gemini 무료 한도가 전부 막혔으면
   무엇이 막혔는지·어떻게 하면 되는지 한 줄 덧붙인다. */
function finishAIError(providerId, err, tried) {
  if (!err || typeof err !== "object") return err;
  try { err.tried = (tried || []).slice(); } catch (e) {}
  if (providerId === "gemini" && tried && tried.length > 1 && aiQuotaExceeded(err)) {
    try {
      err.message = String(err.message || "") +
        " — 시도한 Gemini 모델(" + tried.join(", ") + ")이 모두 무료 한도에 막혔습니다. 잠시 뒤 다시 시도하거나 ⚙️에서 다른 제공사 키를 넣어 보세요.";
    } catch (e) {}
  }
  return err;
}

/* ═══════════ 🔌 연결 테스트 — 넣은 키·모델이 실제로 통하는지 바로 확인 ═══════════ */

var AI_TEST_PROMPT = "연결 확인용 테스트입니다. 설명 없이 OK 두 글자만 답하세요.";

function aiTestErrorText(providerId, err) {
  var p = PROVIDERS[providerId];
  var label = p ? p.label : "AI";
  if (!err) return "알 수 없는 오류가 났습니다.";
  if (aiAuthFailure(err)) return "키가 유효하지 않습니다 — " + label + " 키를 다시 복사해 붙여넣어 주세요.";
  if (aiQuotaExceeded(err)) return "무료 할당량(quota)이 찼습니다 — 잠시 뒤 다시 시도해 주세요.";
  if (err.status === 404) return "모델을 찾지 못했습니다 — 설정에서 모델을 바꿔 주세요.";
  if (err.status >= 500) return "제공사 서버가 혼잡합니다 — 잠시 뒤 다시 시도해 주세요.";
  if (!err.status) return "네트워크 오류 — 인터넷 연결을 확인해 주세요. (" + (err.message || "연결 실패") + ")";
  return err.message || ("HTTP " + err.status);
}

/*  키·모델로 가벼운 요청("OK 두 글자만")을 실제로 보낸다. Gemini 는 무료 한도·혼잡일 때
    callAI 의 자동 우회를 그대로 타고, 성공한 모델·우회 여부를 함께 돌려준다. */
function testAIKey(providerId, key, model, opts) {
  opts = opts || {};
  var p = PROVIDERS[providerId];
  var label = p ? p.label : "AI";
  var t0 = Date.now();
  var clean = "";
  try { clean = cleanApiKey(key, label); } catch (e) { clean = ""; }
  if (!clean) {
    return Promise.resolve({
      ok: false, provider: providerId, status: 0, auth: false, quota: false,
      message: label + " 키가 비어 있습니다 — 키를 먼저 넣어 주세요.", detail: "", tried: [], ms: 0
    });
  }
  return callAI(providerId, clean, model, opts.prompt || AI_TEST_PROMPT,
    { timeout: opts.timeout || 12000, maxTokens: opts.maxTokens || 24 }).then(function (out) {
    return {
      ok: true, provider: providerId, model: out.model, text: out.text,
      fallback: !!out.fallback, tried: out.tried || [out.model], ms: Date.now() - t0
    };
  }).catch(function (err) {
    return {
      ok: false, provider: providerId, status: (err && err.status) || 0,
      auth: aiAuthFailure(err), quota: aiQuotaExceeded(err),
      message: aiTestErrorText(providerId, err),
      detail: err && err.message ? err.message : "",
      tried: (err && err.tried) || [], ms: Date.now() - t0
    };
  });
}

/* ═══════════════════════════════════════════════════════════════
   🏛️ v3 — 가변 N인 AI 위원회
   · 위원 슬롯 5개. 키가 입력된 슬롯 수가 곧 위원 수다 (1개면 1인, 2개면 2인 … 5개면 5인).
   · 키마다 한 명씩만 쓴다 — 한 키를 여러 역할로 쪼개지 않는다.
   · 키가 0개면 내장 엔진 체험 위원회(데모임을 화면에 분명히 표시).
   · 각 위원은 고유 관점으로 6개 번호 + 한 줄 이유를 내고,
     표 맨 아래에 2명 이상 겹친 '공통 번호'를 횟수와 함께 모은다.
   ═══════════════════════════════════════════════════════════════ */

var COMMITTEE_KEY = "lotto_committee_v1";
var COMMITTEE_SLOTS = 5;
var COMMITTEE_MIN = 2;
var COMMITTEE_MAX = 5;

var PERSPECTIVES = [
  { id: "stat", emoji: "📊", name: "정통 통계파", tag: "출현빈도 · 최근흐름 · 간격",
    brief: "역대 출현빈도와 최근 20회 흐름, 미출현 간격을 가장 신뢰한다." },
  { id: "contrarian", emoji: "🌪️", name: "이변·역발상파", tag: "차가운 번호 · 낮은 확률",
    brief: "남들이 외면한 차가운 번호와 통계상 희귀한 쪽에 승부를 건다." },
  { id: "flow", emoji: "⚡", name: "직감·흐름파", tag: "최근 기세 · 동반출현",
    brief: "최근 20회의 기세와 함께 나온 짝(동반출현)을 따라간다." },
  { id: "balance", emoji: "⚖️", name: "균형·황금비파", tag: "합계 138 · 홀짝 3:3",
    brief: "합계·홀짝·구간·끝수를 황금비로 고르게 배분한다." },
  { id: "multiverse", emoji: "🌌", name: "다중우주파", tag: "480우주 수렴",
    brief: "수많은 평행우주의 선택이 가장 많이 겹친 번호를 믿는다." }
];
var PERSPECTIVE_BY_ID = {};
for (var _pi = 0; _pi < PERSPECTIVES.length; _pi++) PERSPECTIVE_BY_ID[PERSPECTIVES[_pi].id] = PERSPECTIVES[_pi];

function defaultCommittee() {
  var slots = [];
  for (var i = 0; i < COMMITTEE_SLOTS; i++) {
    var prov = PROVIDER_ORDER[i];
    slots.push({
      no: i + 1,
      provider: prov,
      model: PROVIDERS[prov].model,
      key: "",
      perspective: PERSPECTIVES[i].id
    });
  }
  return { slots: slots, demoCount: 3 };
}

function normalizeCommittee(saved) {
  var out = defaultCommittee();
  if (!saved || typeof saved !== "object") return out;
  out.demoCount = clamp(Number(saved.demoCount) || 3, COMMITTEE_MIN, COMMITTEE_MAX);
  var list = saved.slots || [];
  for (var i = 0; i < COMMITTEE_SLOTS; i++) {
    var s = list[i] || {};
    var slot = out.slots[i];
    if (PROVIDERS[s.provider]) slot.provider = s.provider;
    var m = String(s.model || "").trim();
    slot.model = m || PROVIDERS[slot.provider].model;
    slot.key = cleanKeyText(s.key);
    if (PERSPECTIVE_BY_ID[s.perspective]) slot.perspective = s.perspective;
  }
  return out;
}

function loadCommittee() {
  var saved = storeGet(COMMITTEE_KEY, null);
  return normalizeCommittee(saved);
}
function saveCommittee(comm) { storeSet(COMMITTEE_KEY, normalizeCommittee(comm)); }

function committeeKeyCount(comm) {
  var c = comm || defaultCommittee();
  var n = 0;
  for (var i = 0; i < c.slots.length; i++) if (String(c.slots[i].key || "").trim()) n++;
  return n;
}

function makeCommitteeMember(index, cfg, demo, slotNo, source, perspId) {
  cfg = cfg || {};
  var pid = PERSPECTIVE_BY_ID[perspId] ? perspId : (PERSPECTIVE_BY_ID[cfg.perspective] ? cfg.perspective : PERSPECTIVES[(index - 1) % PERSPECTIVES.length].id);
  var persp = PERSPECTIVE_BY_ID[pid];
  var prov = PROVIDERS[cfg.provider] ? cfg.provider : "gemini";
  return {
    index: index,
    slot: slotNo || index,
    perspective: pid,
    emoji: persp.emoji,
    name: persp.name,
    tag: persp.tag,
    provider: prov,
    providerLabel: PROVIDERS[prov].label,
    providerColor: PROVIDERS[prov].color,
    model: modelFor(prov, cfg.model),
    /* 위원 키도 해설 키와 똑같이 다듬는다 — 붙여넣은 줄바꿈·공백·Bearer 가 남으면
       Google 이 ‘API key not valid’ 로 거절한다. */
    key: cleanKeyText(cfg.key),
    demo: !!demo,
    source: source || "slot"
  };
}

/* 키 모양 점검 — 다른 제공사 키를 잘못된 슬롯에 붙여넣은 경우를 콕 집어 알려 준다.
   (예: Gemini 슬롯에 Groq 의 gsk_… 키, OpenRouter 슬롯에 AIza… 키) */
var KEY_PREFIX = { gemini: "AIza", groq: "gsk_", openrouter: "sk-or-", chatgpt: "sk-", claude: "sk-ant-" };
function keyShapeIssue(providerId, key) {
  var k = cleanKeyText(key);
  if (!k) return "";
  var pid = String(providerId || "");
  var own = KEY_PREFIX[pid] || "";
  for (var id in KEY_PREFIX) {
    if (!Object.prototype.hasOwnProperty.call(KEY_PREFIX, id) || id === pid) continue;
    var pre = KEY_PREFIX[id];
    if (own && own.indexOf(pre) === 0) continue;          /* sk-or- 는 sk- 보다 구체적 — 겹침 방지 */
    if (k.indexOf(pre) === 0) {
      return (PROVIDERS[pid] ? PROVIDERS[pid].label : pid) + " 슬롯에 " +
        (PROVIDERS[id] ? PROVIDERS[id].label : id) + " 키가 들어 있습니다 — 이 슬롯에는 " +
        (PROVIDERS[pid] ? PROVIDERS[pid].label : pid) + " 키를 넣어 주세요.";
    }
  }
  if (/[\s]/.test(k)) return "키 안에 공백·줄바꿈이 섞여 있습니다 — 키를 다시 복사해 붙여넣어 주세요.";
  if (/[•●*]{3,}/.test(k)) return "가려진(•••) 값이 키로 저장되었습니다 — 키를 다시 붙여넣어 주세요.";
  if (/[^\x21-\x7e]/.test(k)) return "키에 쓸 수 없는 글자(한글 등)가 있습니다 — 키를 다시 복사해 붙여넣어 주세요.";
  return "";
}

/* 키가 입력된 슬롯 수 = 위원 수, 1:1 원칙. 키 1개면 1인 위원, 0개면 데모. */
function committeeMembers(comm, opts) {
  opts = opts || {};
  var c = comm || defaultCommittee();
  var slots = c.slots || [];
  var keyed = [];
  for (var i = 0; i < slots.length; i++) {
    if (slots[i] && String(slots[i].key || "").trim()) keyed.push({ no: i + 1, cfg: slots[i] });
  }
  var members = [];
  if (!keyed.length) {
    if (opts.demo === false) return members;
    var n = clamp(Number(opts.demoCount || c.demoCount) || 3, COMMITTEE_MIN, COMMITTEE_MAX);
    for (var d = 0; d < n; d++) {
      var prov = PROVIDER_ORDER[d % PROVIDER_ORDER.length];
      members.push(makeCommitteeMember(d + 1,
        { provider: prov, model: PROVIDERS[prov].model, perspective: PERSPECTIVES[d].id },
        true, d + 1, "demo", PERSPECTIVES[d].id));
    }
    return members;
  }
  for (var k = 0; k < keyed.length && k < COMMITTEE_MAX; k++) {
    members.push(makeCommitteeMember(k + 1, keyed[k].cfg, false, keyed[k].no, "slot"));
  }
  return members;
}

function committeeStatus(comm) {
  var c = comm || defaultCommittee();
  var keyed = [], i;
  for (i = 0; i < c.slots.length; i++) if (String(c.slots[i].key || "").trim()) keyed.push(i + 1);
  var members = committeeMembers(c, { demoCount: c.demoCount }).length;
  var demo = keyed.length === 0;
  var text;
  if (demo) text = "체험 모드 — 내장 엔진 " + members + "인 위원회";
  else if (keyed.length === 1) text = "지금 1인 위원 (단독) · " + keyed[0] + "번 슬롯 키";
  else text = "지금 " + members + "인 위원회 · " + keyed.join("·") + "번 위원";
  return { count: members, keys: keyed.length, slotsWithKey: keyed, demo: demo, text: text };
}

function committeeStatsLine(stats) {
  var hot = [], cold = [], n;
  for (n = 1; n <= 45; n++) {
    hot.push({ n: n, f: stats.freq[n] });
    cold.push({ n: n, g: stats.gaps[n], f: stats.freq[n] });
  }
  hot.sort(function (a, b) { return b.f - a.f || a.n - b.n; });
  cold.sort(function (a, b) { return b.g - a.g || a.f - b.f || a.n - b.n; });
  return "역대 " + stats.N.toLocaleString() + "회 실제 당첨번호 · 평균 합계 " + Math.round(stats.sumAvg) +
    " · 많이 나온 번호 " + hot.slice(0, 5).map(function (x) { return x.n + "(" + x.f + "회)"; }).join(", ") +
    " · 오래 안 나온 번호 " + cold.slice(0, 5).map(function (x) { return x.n + "(" + x.g + "회째)"; }).join(", ");
}

function committeePrompt(member, ctx) {
  var persp = PERSPECTIVE_BY_ID[member.perspective] || PERSPECTIVES[0];
  var stats = (ctx && ctx.stats) || defaultStats();
  var lines = [];
  lines.push("너는 로또 6/45 'AI 위원회' " + member.index + "번 위원 — " + persp.emoji + " " + persp.name + "다.");
  lines.push("관점: " + persp.brief + " 다른 위원과 상관없이 네 관점만 믿고 6개를 고른다.");
  lines.push("자료: " + ((ctx && ctx.statsLine) || committeeStatsLine(stats)));
  if (ctx && ctx.fixed && ctx.fixed.length) lines.push("반드시 포함할 고정수: " + ctx.fixed.join(", ") + " (6개 안에 꼭 넣는다)");
  if (ctx && ctx.excluded && ctx.excluded.length) lines.push("절대 넣지 말 제외수: " + ctx.excluded.join(", "));
  lines.push("규칙: 번호는 1~45 정수 6개, 서로 다르게, 오름차순. 실제 당첨을 보장하지 않는다는 태도를 지킨다.");
  lines.push("출력: 다른 말 없이 JSON 한 줄만. 예: {\"numbers\":[3,7,16,22,32,41],\"reason\":\"출현 상위 번호 중심으로 골랐다\"}");
  lines.push("reason 은 한국어 30자 이내 한 줄로, 왜 이 6개인지 네 관점답게 적는다.");
  return lines.join("\n");
}

function toNumArray(v) {
  var out = [];
  if (v == null) return out;
  var list = typeof v === "string" ? v.split(/[^0-9]+/) : v;
  if (!list || !list.length) return out;
  for (var i = 0; i < list.length; i++) {
    var n = Math.floor(Number(list[i]));
    if (n >= 1 && n <= 45) out.push(n);
  }
  return out;
}

function stripNoiseNumbers(text) {
  return String(text)
    .replace(/\d{1,4}(?:,\d{3})+\s*회/g, " ")
    .replace(/\d+\s*회/g, " ")
    .replace(/\d+(?:\.\d+)?\s*%/g, " ")
    .replace(/\d{3,}/g, " ");
}

/* 고정수는 반드시 넣고, 제외수는 빼고, 모자라면 1~45에서 채워 항상 6개로 만든다. */
function sanitizeCommitteeNumbers(list, fixed, excluded) {
  var used = {}, out = [];
  var fx = (fixed || []).slice();
  var ex = (excluded || []).slice();
  function add(n) {
    n = Math.floor(Number(n));
    if (n < 1 || n > 45 || used[n] || out.length >= LOTTO_PICK) return;
    if (ex.indexOf(n) >= 0) return;
    used[n] = 1;
    out.push(n);
  }
  var i;
  for (i = 0; i < fx.length; i++) add(fx[i]);
  for (i = 0; i < (list || []).length; i++) add(list[i]);
  for (var n = 1; n <= 45 && out.length < LOTTO_PICK; n++) add(n);
  out.sort(function (a, b) { return a - b; });
  return out;
}

function parseCommitteeReply(text, opts) {
  opts = opts || {};
  var fixed = uniqSorted(opts.fixed || []);
  var excluded = uniqSorted(opts.excluded || []).filter(function (n) { return fixed.indexOf(n) < 0; });
  var raw = String(text == null ? "" : text).trim();
  var reason = "", source = "none", got = [];
  var jsonMatch = raw.match(/\{[\s\S]*\}/);
  var obj = null;
  if (jsonMatch) {
    try { obj = JSON.parse(jsonMatch[0]); } catch (e) { obj = null; }
    if (!obj) {
      try { obj = JSON.parse(jsonMatch[0].replace(/'/g, '"')); } catch (e2) { obj = null; }
    }
  }
  if (obj) {
    got = toNumArray(obj.numbers || obj.number || obj.picks || obj.nums || obj["번호"]);
    if (obj.reason != null) reason = String(obj.reason);
    if (got.length) source = "json";
  }
  if (!got.length) {
    var cleaned = stripNoiseNumbers(raw);
    var lines = cleaned.split(/\n+/);
    var best = [];
    for (var i = 0; i < lines.length; i++) {
      var nums = toNumArray(lines[i].match(/\d{1,2}/g) || []);
      var uniq = [];
      for (var j = 0; j < nums.length; j++) if (uniq.indexOf(nums[j]) < 0) uniq.push(nums[j]);
      if (uniq.length >= LOTTO_PICK) {
        best = uniq;
        if (/번호|조합|픽|선택|num/i.test(lines[i])) break;
      }
    }
    if (!best.length) {
      var all = toNumArray(cleaned.match(/\d{1,2}/g) || []);
      for (var k = 0; k < all.length; k++) if (best.indexOf(all[k]) < 0) best.push(all[k]);
    }
    got = best;
    if (got.length) source = "text";
  }
  var numbers = sanitizeCommitteeNumbers(got, fixed, excluded);
  var clean = [];
  for (var q = 0; q < got.length; q++) if (clean.indexOf(got[q]) < 0) clean.push(got[q]);
  var repaired = clean.length !== LOTTO_PICK;
  for (var r = 0; r < clean.length; r++) if (numbers.indexOf(clean[r]) < 0) repaired = true;
  for (var f = 0; f < fixed.length; f++) if (clean.indexOf(fixed[f]) < 0) repaired = true;
  if (!reason) reason = opts.fallbackReason || "";
  reason = String(reason).replace(/\s+/g, " ").trim().slice(0, 60);
  return {
    ok: numbers.length === LOTTO_PICK,
    numbers: numbers, reason: reason, repaired: repaired,
    source: source, raw: raw.slice(0, 400)
  };
}

function committeeCommon(members) {
  var counts = zeros(46);
  var list = members || [];
  var i, j, n;
  for (i = 0; i < list.length; i++) {
    var nums = (list[i] && list[i].numbers) || [];
    for (j = 0; j < nums.length; j++) {
      n = Number(nums[j]);
      if (n >= 1 && n <= 45) counts[n]++;
    }
  }
  var dupes = [];
  for (n = 1; n <= 45; n++) {
    if (counts[n] < 2) continue;
    var who = [];
    for (i = 0; i < list.length; i++) if ((list[i].numbers || []).indexOf(n) >= 0) who.push(list[i].emoji || (list[i].index + "번"));
    dupes.push({ n: n, count: counts[n], who: who });
  }
  dupes.sort(function (a, b) { return b.count - a.count || a.n - b.n; });
  var shared = {};
  for (i = 0; i < dupes.length; i++) shared[dupes[i].n] = dupes[i].count;
  return {
    counts: counts, dupes: dupes, shared: shared,
    members: list.length, totalPicks: list.length * LOTTO_PICK,
    maxCount: dupes.length ? dupes[0].count : 0
  };
}

function committeeBalanceScore(set, stats) {
  var sum = sumOf(set), odd = 0, ends = zeros(10), dec = zeros(6);
  var decMax = 0, endDup = 0;
  for (var i = 0; i < set.length; i++) {
    var n = set[i];
    if (n % 2 === 1) odd++;
    ends[n % 10]++;
    dec[decadeIndex(n)]++;
  }
  for (i = 0; i < 6; i++) if (dec[i] > decMax) decMax = dec[i];
  for (i = 0; i < 10; i++) if (ends[i] > 1) endDup += ends[i] - 1;
  return -0.6 * Math.abs(sum - (stats.sumAvg || 138)) - 9 * Math.abs(odd - 3) - 5 * Math.max(0, decMax - 2) - 4 * endDup;
}

function committeeLocalPick(member, ctx) {
  var stats = ctx.stats;
  var fixed = uniqSorted(ctx.fixed || []);
  var excluded = uniqSorted(ctx.excluded || []).filter(function (n) { return fixed.indexOf(n) < 0; });
  var pool = candidatesFor({ fixed: fixed, excluded: excluded });
  var seed = hashSeed("committee|" + member.perspective + "|" + member.index + "|" + (ctx.seed == null ? "0" : ctx.seed));
  var rng = makeRng(seed);
  var i, n, weights = zeros(46), set;
  if (member.perspective === "contrarian") {
    weights = antiWeights(pool, stats);
  } else if (member.perspective === "flow") {
    for (i = 0; i < pool.length; i++) {
      n = pool[i];
      weights[n] = 0.08 + 1.35 * (stats.recent20[n] / stats.maxR20) + 0.5 * (stats.freq[n] / stats.maxFreq) + rng() * 0.12;
    }
  } else if (member.perspective === "balance") {
    var weightsB = baseScores(pool, stats);
    var best = null, bestScore = -1e9;
    for (var t = 0; t < 900; t++) {
      var cand = pickWeighted(pool, weightsB, LOTTO_PICK, rng, fixed);
      if (cand.length !== LOTTO_PICK) continue;
      var sc = committeeBalanceScore(cand, stats);
      if (sc > bestScore) { bestScore = sc; best = cand; }
    }
    set = best || pickWeighted(pool, weightsB, LOTTO_PICK, rng, fixed);
    return sanitizeCommitteeNumbers(set, fixed, excluded);
  } else if (member.perspective === "multiverse") {
    var sc0 = baseScores(pool, stats);
    var un = universeRound(pool, sc0, 480, rng, fixed);
    weights = un.scores;
  } else {
    weights = baseScores(pool, stats);
  }
  set = pickWeighted(pool, weights, LOTTO_PICK, rng, fixed);
  var guard = 0;
  while (set.length < LOTTO_PICK && guard++ < 200) {
    var c = pool[Math.floor(rng() * pool.length)];
    if (set.indexOf(c) < 0) set.push(c);
  }
  return sanitizeCommitteeNumbers(set, fixed, excluded);
}

function committeeLocalReason(member, set, stats) {
  var sum = sumOf(set), odd = 0;
  for (var i = 0; i < set.length; i++) if (set[i] % 2 === 1) odd++;
  var hottest = set.slice().sort(function (a, b) { return (stats.freq[b] - stats.freq[a]) || (a - b); })[0];
  var coldest = set.slice().sort(function (a, b) { return (stats.gaps[b] - stats.gaps[a]) || (a - b); })[0];
  if (member.perspective === "contrarian") {
    return "차가운 " + coldest + "번(" + stats.gaps[coldest] + "회째)과 저출현 번호에 승부";
  }
  if (member.perspective === "flow") {
    return "최근 20회 기세가 붙은 " + hottest + "번 중심으로 흐름을 탄다";
  }
  if (member.perspective === "balance") {
    return "합계 " + sum + " · 홀짝 " + odd + ":" + (6 - odd) + " · 구간 분산까지 황금비";
  }
  if (member.perspective === "multiverse") {
    return "480개 평행우주가 가장 많이 모은 " + hottest + "번 중심";
  }
  return "출현 상위 " + hottest + "번(" + stats.freq[hottest] + "회) 축에 최근 흐름을 더함";
}

function committeeMetaText(results) {  var list = results || [], ai = 0, demo = 0;
  for (var i = 0; i < list.length; i++) { if (list[i].ai) ai++; if (list[i].demo) demo++; }
  var t = list.length + "인 위원회";
  if (ai) t += " · AI " + ai + "명";
  if (demo) t += " · 체험 " + demo + "명";
  if (list.length - ai - demo > 0) t += " · 내장 " + (list.length - ai - demo) + "명";
  return t;
}

/* 위원회 소집 — AI가 답하면 그 답을, 실패하면 같은 관점의 내장 엔진이 대신 뽑는다. */
function friendlyAIError(member, msg) {
  var s = String(msg || "");
  if (/API key not valid|API_KEY_INVALID|invalid api key/i.test(s)) {
    return (member.providerLabel || "AI") + " 키가 유효하지 않다고 합니다 — 설정 → 위원회 " +
      (member.slot || "") + "번 슬롯의 키를 다시 복사해 붙여넣어 주세요. (" + s + ")";
  }
  return s;
}
function runCommittee(opts) {
  opts = opts || {};
  var sel = normalizeSelection(opts.fixed, opts.excluded);
  if (!sel.ok) return Promise.resolve({ ok: false, message: sel.message });
  var stats = opts.stats || defaultStats();
  var comm = opts.committee || loadCommittee();
  var members = committeeMembers(comm, { demoCount: opts.demoCount, demo: opts.demo !== false });
  if (!members.length) {
    return Promise.resolve({ ok: false, message: "위원 슬롯에 API 키를 넣거나 체험 인원을 골라 주세요." });
  }
  var seed = opts.seed == null ? (Date.now() + "|" + Math.random()) : opts.seed;
  var ctx = {
    stats: stats, fixed: sel.fixed, excluded: sel.excluded, seed: seed,
    statsLine: committeeStatsLine(stats)
  };
  var callOne = opts.callAI || function (member, prompt) {
    return callAI(member.provider, member.key, member.model, prompt, { timeout: opts.timeout || 26000, maxTokens: 700 });
  };
  function localResult(member, why, prompt, t0) {
    var nums = committeeLocalPick(member, ctx);
    return {
      index: member.index, slot: member.slot, name: member.name, emoji: member.emoji, tag: member.tag,
      perspective: member.perspective, provider: member.provider, providerLabel: member.providerLabel,
      providerColor: member.providerColor, model: member.model, demo: member.demo,
      numbers: nums, reason: committeeLocalReason(member, nums, stats),
      ai: false, repaired: false, note: why || "", prompt: prompt || "", ms: Date.now() - t0
    };
  }
  var jobs = members.map(function (member) {
    var t0 = Date.now();
    var prompt = committeePrompt(member, ctx);
    if (member.demo) return Promise.resolve(localResult(member, "체험 모드 · 내장 엔진", prompt, t0));
    /* 엉뚱한 슬롯의 키(다른 제공사 키·공백 섞임)는 API 를 부르지 않고 바로 알려 준다 */
    var shape = keyShapeIssue(member.provider, member.key);
    if (shape) return Promise.resolve(localResult(member, shape, prompt, t0));
    return Promise.resolve().then(function () {
      return callOne(member, prompt);
    }).then(function (out) {
      var text = out && typeof out === "object" ? out.text : out;
      var parsed = parseCommitteeReply(text, { fixed: sel.fixed, excluded: sel.excluded });
      if (!parsed.ok) return localResult(member, "AI 응답을 해석하지 못해 내장 엔진으로 대신", prompt, t0);
      return {
        index: member.index, slot: member.slot, name: member.name, emoji: member.emoji, tag: member.tag,
        perspective: member.perspective, provider: member.provider, providerLabel: member.providerLabel,
        providerColor: member.providerColor, model: (out && out.model) || member.model, demo: false,
        numbers: parsed.numbers, reason: parsed.reason || committeeLocalReason(member, parsed.numbers, stats),
        ai: true, repaired: parsed.repaired,
        note: (out && out.fallback ? "무료 한도·혼잡으로 " + out.model + " 자동 우회" : "") ||
          (parsed.repaired ? "AI 답을 고정수·제외수에 맞게 보정" : ""),
        prompt: prompt, ms: Date.now() - t0
      };
    }).catch(function (err) {
      var msg = err && err.message ? friendlyAIError(member, String(err.message)) : "AI 호출 실패";
      return localResult(member, msg.slice(0, 160), prompt, t0);
    });
  });
  return Promise.all(jobs).then(function (results) {
    results.sort(function (a, b) { return a.index - b.index; });
    return {
      ok: true, mode: "committee", members: results,
      common: committeeCommon(results),
      numbers: results[0] ? results[0].numbers.slice() : [],
      fixed: sel.fixed, excluded: sel.excluded, size: results.length,
      demo: results.every(function (r) { return r.demo; }),
      seed: seed, statsLine: ctx.statsLine, note: committeeMetaText(results)
    };
  });
}

/* ═══════════════ 저장소 (localStorage · 테스트용 메모리) ═══════════════ */

var memoryStore = {};
function storeGet(key, fallback) {
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      var v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    }
  } catch (e) {}
  return Object.prototype.hasOwnProperty.call(memoryStore, key) ? memoryStore[key] : fallback;
}
function storeSet(key, value) {
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    }
  } catch (e) {}
  memoryStore[key] = value;
  return true;
}
function storeRemove(key) {
  try {
    if (typeof localStorage !== "undefined" && localStorage) localStorage.removeItem(key);
  } catch (e) {}
  delete memoryStore[key];
}

/* ═══════════════ 발급 내역 ═══════════════ */

function historyList() {
  var list = storeGet(HISTORY_KEY, []);
  return Array.isArray(list) ? list : [];
}

function historyAdd(entry) {
  var list = historyList();
  var item = {
    id: "h" + Date.now() + Math.floor(Math.random() * 999),
    at: new Date().toISOString(),
    mode: entry.mode,
    modeLabel: MODE_LABEL[entry.mode] || entry.mode,
    games: (entry.games || []).map(function (g) {
      return { numbers: (g.numbers || g).slice() };
    }),
    fixed: (entry.fixed || []).slice(),
    excluded: (entry.excluded || []).slice(),
    hz: entry.hz || 0,
    ai: entry.ai ? String(entry.ai).slice(0, 4000) : ""
  };
  list.unshift(item);
  if (list.length > HISTORY_MAX) list = list.slice(0, HISTORY_MAX);
  storeSet(HISTORY_KEY, list);
  return item;
}

function historyRemove(id) {
  var list = historyList().filter(function (x) { return x.id !== id; });
  storeSet(HISTORY_KEY, list);
  return list;
}

function historyClear() {
  storeRemove(HISTORY_KEY);
  return [];
}

/* ═══════════════ 공통 출현 번호 집계 ═══════════════
   지금까지 뽑은 모든 게임을 세어 '2회 이상' 나온 번호를 찾는다.
   발급 내역 비교표와 고정수 추천에 같이 쓴다. */
function commonNumbers(items) {
  var counts = zeros(46);
  var list = items || [];
  var games = 0;
  for (var i = 0; i < list.length; i++) {
    var gs = (list[i] && list[i].games) || [];
    for (var g = 0; g < gs.length; g++) {
      var nums = gs[g].numbers || gs[g] || [];
      games++;
      for (var k = 0; k < nums.length; k++) {
        var n = Number(nums[k]);
        if (n >= 1 && n <= 45) counts[n]++;
      }
    }
  }
  var dupes = [];
  for (var num = 1; num <= 45; num++) {
    if (counts[num] >= 2) dupes.push({ n: num, count: counts[num] });
  }
  dupes.sort(function (a, b) { return b.count - a.count || a.n - b.n; });
  return {
    counts: counts, dupes: dupes, games: games,
    totalPicks: games * LOTTO_PICK,
    maxCount: dupes.length ? dupes[0].count : 0
  };
}

function historyCommon() {
  return commonNumbers(historyList());
}

function formatHistoryText(item) {
  var when = "";
  try {
    var d = new Date(item.at);
    when = d.getFullYear() + "." + pad2(d.getMonth() + 1) + "." + pad2(d.getDate()) + " " +
      pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  } catch (e) { when = item.at || ""; }
  var lines = ["🍀 AI 로또 발급 내역 · " + when, item.modeLabel || item.mode, ""];
  for (var i = 0; i < item.games.length; i++) {
    lines.push((i + 1) + "게임  " + item.games[i].numbers.map(pad2).join("  "));
  }
  if (item.fixed && item.fixed.length) lines.push("고정수: " + item.fixed.join(", "));
  if (item.excluded && item.excluded.length) lines.push("제외수: " + item.excluded.join(", "));
  lines.push("", LOTTO_DISCLAIMER);
  return lines.join("\n");
}

function formatGamesText(games) {
  var out = [];
  for (var i = 0; i < games.length; i++) out.push(games[i].numbers.map(pad2).join("  "));
  return out.join("\n");
}
function pad2(n) { return (n < 10 ? "0" : "") + n; }

function formatDate(iso) {
  return String(iso || "").replace(/-/g, ".");
}

/* ═══════════════ 키 보관 ═══════════════ */

var DEFAULT_KEYS = {
  selected: "gemini",
  providers: {
    gemini: { key: "", model: "gemini-3.6-flash" },
    chatgpt: { key: "", model: "gpt-6-luna" },
    claude: { key: "", model: "claude-sonnet-4-5" },
    groq: { key: "", model: "openai/gpt-oss-20b" },
    openrouter: { key: "", model: "openrouter/auto" }
  }
};

function loadKeys() {
  var saved = storeGet(KEYS_KEY, null) || {};
  var out = { selected: saved.selected || DEFAULT_KEYS.selected, providers: {} };
  for (var i = 0; i < PROVIDER_ORDER.length; i++) {
    var id = PROVIDER_ORDER[i];
    var src = (saved.providers && saved.providers[id]) || {};
    out.providers[id] = {
      key: cleanKeyText(src.key),
      model: src.model || PROVIDERS[id].model
    };
  }
  if (PROVIDER_ORDER.indexOf(out.selected) < 0) out.selected = "gemini";
  return out;
}
function saveKeys(keys) {
  var out = { selected: keys && keys.selected ? keys.selected : DEFAULT_KEYS.selected, providers: {} };
  for (var i = 0; i < PROVIDER_ORDER.length; i++) {
    var id = PROVIDER_ORDER[i];
    var src = (keys && keys.providers && keys.providers[id]) || {};
    out.providers[id] = {
      key: cleanKeyText(src.key),
      model: src.model || PROVIDERS[id].model
    };
  }
  return storeSet(KEYS_KEY, out);
}

function activeProvider(keys) {
  var id = keys && keys.selected ? keys.selected : "gemini";
  var slot = (keys && keys.providers && keys.providers[id]) || { key: "", model: PROVIDERS[id].model };
  return { id: id, provider: PROVIDERS[id], key: slot.key || "", model: slot.model || PROVIDERS[id].model };
}
function anyKeyReady(keys) {
  for (var i = 0; i < PROVIDER_ORDER.length; i++) {
    var id = PROVIDER_ORDER[i];
    if (keys && keys.providers && keys.providers[id] && keys.providers[id].key) return true;
  }
  return false;
}

/* ═══════════════ 기본 통계 (앱 시작 시 한 번) ═══════════════ */

var _statsCache = null;
var _allDrawsCache = null;

function defaultDraws() {
  var raw = (typeof window !== "undefined" && window.LOTTO_DRAWS_RAW) || [];
  var base = parseRawDraws(raw);
  var extra = storeGet(EXTRA_KEY, []);
  return mergeDraws(base, extra);
}
function defaultStats() {
  if (!_statsCache) {
    _allDrawsCache = defaultDraws();
    _statsCache = computeStats(_allDrawsCache);
  }
  return _statsCache;
}
function invalidateStats() { _statsCache = null; _allDrawsCache = null; }

function addDraw(no, nums, bonus) {
  var v = validateDrawInput(no, nums, bonus);
  if (!v.ok) return v;
  var extra = storeGet(EXTRA_KEY, []);
  extra = extra.filter(function (x) { return x.no !== v.draw.no; });
  extra.push(v.draw);
  storeSet(EXTRA_KEY, extra);
  invalidateStats();
  return { ok: true, draw: v.draw, stats: defaultStats() };
}

/* 앱 상태 기반 요약 문구 (상단에 짧게) */
function dataBadge(stats) {
  return stats.N + "회 · 최신 " + stats.latestNo + "회(" + formatDate(stats.latestDate) + ")";
}

/* ═══════════════ v12: 🎯 최근 회차 당첨번호 카드 ═══════════════
   ⭐ 내 관심표 맨 아래에 "가장 최근 실제 당첨번호"를 회차 · 추첨일 · 당첨 6개 · 보너스로
   보여 준다. 내장 데이터(LOTTO_DRAWS_RAW)뿐 아니라 📊 데이터에서 직접 넣은 회차
   (EXTRA_KEY)까지 합친 defaultStats().draws 의 마지막 회차를 쓴다. */
var DRAW_WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function latestDraw(draws) {
  /* 인자 없이 부르면 내장+직접 넣은 회차의 마지막, 빈 배열을 주면 null */
  var list = draws;
  if (list == null) {
    try { list = defaultStats().draws; } catch (e) { list = []; }
  }
  if (!list || !list.length) return null;
  var d = list[list.length - 1];
  if (!d) return null;
  return {
    no: Number(d.no) || 0,
    date: d.date || "",
    nums: (d.nums || []).slice().sort(function (a, b) { return a - b; }),
    bonus: Number(d.bonus) || 0
  };
}
/* 2026-12-05 → "2026.12.05 (토)" — 날짜가 없거나 이상하면 빈 문자열 */
function drawDateText(date) {
  var iso = String(date || "");
  if (!/^\d{4}-\d{2}-\d{2}/.test(iso)) return formatDate(iso);
  var d = new Date(iso.slice(0, 10) + "T12:00:00");
  var wd = isFinite(d.getTime()) ? DRAW_WEEKDAYS[d.getDay()] : "";
  return formatDate(iso.slice(0, 10)) + (wd ? " (" + wd + ")" : "");
}

/* 내 관심표에 담은 번호 중 최근 회차 당첨번호와 겹친 것 — 카드의 힌트 배지가 쓴다 */
function latestDrawMatch(list, draw) {
  var d = draw || latestDraw();
  var out = { draw: d, numbers: [], items: [], entries: 0, count: 0, bonusHit: false };
  if (!d) return out;
  var win = {}, seen = {}, i, n;
  for (i = 0; i < d.nums.length; i++) win[d.nums[i]] = 1;
  for (i = 0; i < (list || []).length; i++) {
    var it = list[i] || {};
    var hit = [];
    var nums = it.numbers || [];
    for (var j = 0; j < nums.length; j++) {
      n = Number(nums[j]);
      if (win[n]) hit.push(n);
    }
    if (!hit.length) continue;
    hit.sort(function (a, b) { return a - b; });
    out.items.push({
      key: it.key || favoriteKey(it.mode, nums, it.hz),
      mode: it.mode || "",
      label: favoriteMenuLabel(it.mode),
      count: hit.length,
      numbers: hit
    });
    out.count += hit.length;
    for (var k = 0; k < hit.length; k++) if (!seen[hit[k]]) { seen[hit[k]] = 1; out.numbers.push(hit[k]); }
  }
  out.entries = out.items.length;
  out.numbers.sort(function (a, b) { return a - b; });
  out.bonusHit = !!(d.bonus && ((list || []).some(function (x) {
    return (x.numbers || []).indexOf(d.bonus) >= 0;
  })));
  return out;
}

/* ═══════════════ v5: 살아있는 무대 — 45개 공의 움직임 ═══════════════
   다중통계(평행우주 부유·맥박)와 이변번호(소용돌이·스파크) 무대가
   가만히 있어도 살아 숨 쉬도록 좌표를 시간에 따라 계산한다.
   모두 순수 함수라 화면 없이도(테스트에서도) 같은 값이 나온다. */
var STAGE_MOTION = {
  driftX: 0.26,        /* 칸 너비 대비 좌우 부유 폭 */
  driftY: 0.22,        /* 칸 높이 대비 상하 부유 폭 */
  breathHz: 1.6,       /* 맥박(호흡 발광) 속도 */
  linkCells: 1.45,     /* 에너지 연결선을 긋는 이웃 칸 거리 */
  vortexTop: 0.85,     /* 소용돌이 위쪽 반지름(화면 반폭 대비) */
  vortexBottom: 0.55,  /* 소용돌이 아래쪽 반지름 */
  sparkCount: 26
};

function ballPhase(n) {
  /* 황금각으로 번호마다 다른 박자 — 이웃한 공이 같이 움직이지 않는다 */
  return (n * 2.399963229728653) % (Math.PI * 2);
}

function multiGridMetrics(W, H) {
  var padX = 10, padY = 14;
  return { padX: padX, padY: padY, cw: (W - padX * 2) / 9, ch: (H - padY * 2) / 5 };
}

/* 다중통계: 격자 자리에서 성운 위를 부드럽게 떠다니는 공 하나 */
function multiFloatPos(col, row, n, W, H, t) {
  var g = multiGridMetrics(W, H);
  var bx = g.padX + g.cw * (col + 0.5);
  var by = g.padY + g.ch * (row + 0.5);
  var ph = ballPhase(n);
  var sp = 0.42 + (n % 7) * 0.055;
  var dx = Math.sin(t * sp + ph) * g.cw * STAGE_MOTION.driftX
         + Math.sin(t * 0.31 + ph * 1.7) * g.cw * 0.075;
  var dy = Math.cos(t * sp * 0.92 + ph * 1.3) * g.ch * STAGE_MOTION.driftY
         + Math.sin(t * 0.44 + ph) * g.ch * 0.06;
  var breath = 0.5 + 0.5 * Math.sin(t * STAGE_MOTION.breathHz + ph);
  var base = Math.min(g.cw, g.ch);
  return {
    x: bx + dx, y: by + dy,
    r: base * 0.375 * (0.94 + 0.10 * breath),
    breath: breath,
    glow: 5 + 11 * breath,
    phase: ph
  };
}

/* 이웃한 공끼리 은은한 에너지 연결선을 그을 짝 (격자 기준, 프레임마다 다시 계산하지 않는다) */
function gridLinkPairs() {
  var pairs = [];
  for (var i = 0; i < 45; i++) {
    var col = i % 9, row = Math.floor(i / 9);
    if (col < 8) pairs.push([i, i + 1]);
    if (row < 4) pairs.push([i, i + 9]);
    if (col < 8 && row < 4 && (i + row) % 3 === 0) pairs.push([i, i + 10]);
  }
  return pairs;
}

/* 이변번호: 토네이도/와류 궤도 — 아래는 좁고 위는 넓은 깔때기를 빙글빙글 돈다
   45개를 9개씩 5겹 고리로 나눠, 겹마다 다른 속도로 돌며 위로 갈수록 반지름이 커진다. */
function vortexPos(i, n, W, H, t, speed) {
  speed = speed || 1;
  var cx = W / 2, cy = H / 2 - 6;
  var ring = Math.floor(i / 9);            /* 0 = 깔때기 아래 ~ 4 = 위 */
  var slot = i % 9;
  var u = (ring + 0.5) / 5;                /* 0.1 ~ 0.9 */
  var ph = ballPhase(n);
  var ang = slot * (Math.PI * 2 / 9) + ring * 0.42 + t * (0.85 + u * 0.95) * speed;
  var radius = (STAGE_MOTION.vortexBottom + u * (STAGE_MOTION.vortexTop - STAGE_MOTION.vortexBottom)) * W * 0.5;
  var wob = 1 + 0.045 * Math.sin(t * 1.6 + ph * 2.1);
  var rx = radius * wob;
  var ry = radius * 0.30 * wob;
  var x = cx + Math.cos(ang) * rx;
  var y = cy + (0.30 - u * 0.62) * H + Math.sin(ang) * ry + Math.sin(t * 0.85 + ph) * H * 0.018;
  var z = Math.sin(ang);                   /* -1 뒤 ~ 1 앞 (입체감) */
  var depth = (z + 1) / 2;
  var scale = 0.70 + 0.36 * depth;
  return {
    x: x, y: y, z: z,
    scale: scale,
    alpha: 0.42 + 0.58 * depth,
    r: Math.min(W, H) * 0.045 * scale,
    angle: ang,
    phase: ph,
    speed: speed,
    ring: ring
  };
}

/* 소용돌이에서 피어오르는 스파크 — 위로 상승하다 사라지기를 반복한다 */
function vortexSpark(idx, t) {
  var ph = (idx * 0.61803398875) % 1;
  var life = ((t * (0.22 + (idx % 5) * 0.035) + ph) % 1);
  return {
    life: life,
    alpha: Math.sin(life * Math.PI) * 0.85,
    spread: (idx % 7) / 6,
    phase: ph
  };
}

function sparkPos(spark, W, H, t) {
  var cx = W / 2, cy = H / 2 - 6;
  var ring = (STAGE_MOTION.vortexBottom + spark.spread * (STAGE_MOTION.vortexTop - STAGE_MOTION.vortexBottom)) * W * 0.5;
  var ang = spark.phase * Math.PI * 2 + t * (1.4 + spark.spread);
  return {
    x: cx + Math.cos(ang) * ring * (1 + 0.06 * Math.sin(t * 2 + spark.phase * 9)),
    y: cy + (0.31 - spark.life * 0.66) * H + Math.sin(ang) * ring * 0.18,
    alpha: spark.alpha,
    r: 1.1 + (1 - spark.life) * 1.5
  };
}

/* 최종 6개가 중앙 별자리로 모이는 자리 (정육각 별) */
function constellationPos(i, count, W, H) {
  count = count || 6;
  var cx = W / 2, cy = H / 2;
  var rad = Math.min(W * 0.215, H * 0.31);
  var ang = -Math.PI / 2 + (i / count) * Math.PI * 2;
  return { x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad * 0.92, angle: ang };
}

function easeOutCubic(t) {
  t = clamp(t, 0, 1);
  return 1 - Math.pow(1 - t, 3);
}

/* 내보내기 */
var LottoCore = {
  LOTTO_MIN: LOTTO_MIN, LOTTO_MAX: LOTTO_MAX, LOTTO_PICK: LOTTO_PICK,
  MAX_FIXED: MAX_FIXED, MAX_EXCLUDE: MAX_EXCLUDE,
  MODES: MODES, MODE_LABEL: MODE_LABEL, PROVIDERS: PROVIDERS, PROVIDER_ORDER: PROVIDER_ORDER,
  TOAD_PHASES: TOAD_PHASES, TOAD_SPEEDS: TOAD_SPEEDS, TOAD_V1_PER_BALL: TOAD_V1_PER_BALL,
  toadPhaseTotal: toadPhaseTotal, toadBallSeconds: toadBallSeconds, toadSlowRatio: toadSlowRatio,
  TOAD_PHASE_CAPTIONS: TOAD_PHASE_CAPTIONS, toadCaption: toadCaption,
  TOAD_BREATH_HZ: TOAD_BREATH_HZ, toadBreath: toadBreath, toadBreathOffset: toadBreathOffset,
  toadStrainSwell: toadStrainSwell, toadMotion: toadMotion,
  UNIVERSE_TIMING: UNIVERSE_TIMING, orbitParams: orbitParams, orbitPos: orbitPos,
  LOTTO_DISCLAIMER: LOTTO_DISCLAIMER,
  BALL_COLORS: BALL_COLORS, ballColor: ballColor, ballTextColor: ballTextColor,
  parseRawDraws: parseRawDraws, mergeDraws: mergeDraws, validateDrawInput: validateDrawInput,
  computeStats: computeStats, decadeIndex: decadeIndex, decadeLabel: decadeLabel,
  makeRng: makeRng, hashSeed: hashSeed, clamp: clamp, sumOf: sumOf, mean: mean,
  cleanResultNumbers: cleanResultNumbers,
  uniqSorted: uniqSorted, shuffleRng: shuffleRng, pickWeighted: pickWeighted,
  normalizeSelection: normalizeSelection, candidatesFor: candidatesFor,
  baseScores: baseScores, cutTo: cutTo, snapshotScores: snapshotScores,
  runMultiUniverse: runMultiUniverse, runFrequency: runFrequency, runAnomaly: runAnomaly,
  runToad: runToad, issueSet: issueSet, issueGames: issueGames, finalizeSet: finalizeSet,
  nodeLayout: nodeLayout, naturalHarmonic: naturalHarmonic,
  STAGE_MOTION: STAGE_MOTION, ballPhase: ballPhase, multiGridMetrics: multiGridMetrics,
  multiFloatPos: multiFloatPos, gridLinkPairs: gridLinkPairs,
  vortexPos: vortexPos, vortexSpark: vortexSpark, sparkPos: sparkPos,
  constellationPos: constellationPos, easeOutCubic: easeOutCubic,
  TOAD_BUBBLE: TOAD_BUBBLE, toadBubblePhase: toadBubblePhase, toadBubbleMotion: toadBubbleMotion,
  toadBubbleSpeed: toadBubbleSpeed, toadBubbleSpark: toadBubbleSpark,
  TOAD_IDLE_HOP: TOAD_IDLE_HOP, toadIdleHop: toadIdleHop, toadIdleJump: toadIdleJump,
  DRAW_WEEKDAYS: DRAW_WEEKDAYS, latestDraw: latestDraw, drawDateText: drawDateText,
  latestDrawMatch: latestDrawMatch,
  setFeatures: setFeatures, featureRarity: featureRarity, anomalyScore: anomalyScore,
  anomalyLines: anomalyLines, pctText: pctText,
  cleanApiKey: cleanApiKey, cleanKeyText: cleanKeyText, modelFor: modelFor, aiPrompt: aiPrompt,
  providerRequest: providerRequest, extractAIText: extractAIText, apiErrorMessage: apiErrorMessage,
  callAI: callAI, callAIOnce: callAIOnce, apiError: apiError,
  AI_FALLBACK_MODELS: AI_FALLBACK_MODELS, aiFallbackModels: aiFallbackModels, aiShouldFallback: aiShouldFallback,
  GEMINI_FALLBACK_MODELS: GEMINI_FALLBACK_MODELS, GEMINI_FALLBACK_STATUS: GEMINI_FALLBACK_STATUS,
  aiAuthFailure: aiAuthFailure, aiQuotaExceeded: aiQuotaExceeded, finishAIError: finishAIError,
  testAIKey: testAIKey, aiTestErrorText: aiTestErrorText, AI_TEST_PROMPT: AI_TEST_PROMPT,
  storeGet: storeGet, storeSet: storeSet, storeRemove: storeRemove,
  historyList: historyList, historyAdd: historyAdd, historyRemove: historyRemove,
  historyClear: historyClear, formatHistoryText: formatHistoryText, formatGamesText: formatGamesText,
  commonNumbers: commonNumbers, historyCommon: historyCommon,
  FREQUENCIES: FREQUENCIES, frequencyProfile: frequencyProfile, harmonicFor: harmonicFor,
  ECHO_ROUNDS: ECHO_ROUNDS, ECHO_WEIGHTS: ECHO_WEIGHTS, ECHO_GAIN: ECHO_GAIN, TOAD_ECHO_BIAS: TOAD_ECHO_BIAS,
  ECHO_PALETTE: ECHO_PALETTE, numberCode: numberCode, echoRecent: echoRecent, echoField: echoField,
  echoInfo: echoInfo, toadEchoWeights: toadEchoWeights,
  PAIR_STEPS: PAIR_STEPS, PAIR_MIN_STEPS: PAIR_MIN_STEPS, PAIR_SPAN: PAIR_SPAN,
  PAIR_CEILING: PAIR_CEILING, PAIR_SOURCES: PAIR_SOURCES, PAIR_PHASE_JITTER: PAIR_PHASE_JITTER,
  PAIR_TIMING: PAIR_TIMING,
  pairLatest: pairLatest, pairPhases: pairPhases, pairResonance: pairResonance,
  pairHarmonicAffinity: pairHarmonicAffinity, pairChordAffinity: pairChordAffinity,
  pairIntegrate: pairIntegrate, pairPercent: pairPercent, runPair: runPair,
  pairTimeline: pairTimeline,
  GALAXY_MHZ: GALAXY_MHZ, EARTH_SCHUMANN_HZ: EARTH_SCHUMANN_HZ, COSMIC_HZ: COSMIC_HZ,
  GALAXY_BEAT: GALAXY_BEAT, EARTH_BEAT: EARTH_BEAT, COSMIC_PROFILE: COSMIC_PROFILE,
  FREQ_BOARD_KEY: FREQ_BOARD_KEY, freqBoardKey: freqBoardKey, freqBoardOrder: freqBoardOrder,
  freqBoardPut: freqBoardPut, freqBoardRows: freqBoardRows, freqBoardCommon: freqBoardCommon,
  freqBoardCommonStats: freqBoardCommonStats, freqHistoryCommonStats: freqHistoryCommonStats,
  loadFreqBoard: loadFreqBoard, saveFreqBoard: saveFreqBoard, clearFreqBoard: clearFreqBoard,
  FAVORITES_KEY: FAVORITES_KEY, FAVORITE_MODES: FAVORITE_MODES, FAVORITE_MAX: FAVORITE_MAX,
  FAVORITE_MODE_LABEL: FAVORITE_MODE_LABEL, favoriteKey: favoriteKey, favoriteEntry: favoriteEntry,
  favoriteIndexOf: favoriteIndexOf, favoriteHas: favoriteHas, favoriteToggle: favoriteToggle,
  favoriteRemove: favoriteRemove, favoritesByMode: favoritesByMode, favoriteStats: favoriteStats,
  favoriteTopNumbers: favoriteTopNumbers, formatFavNumbers: formatFavNumbers,
  favoriteMenuLabel: favoriteMenuLabel, favoritesCopyText: favoritesCopyText,
  favoriteTopCopyText: favoriteTopCopyText, loadFavorites: loadFavorites,
  saveFavorites: saveFavorites, favoritesClear: favoritesClear,
  MODE_RESULTS_KEY: MODE_RESULTS_KEY, MODE_RESULT_MODES: MODE_RESULT_MODES,
  modeResultSnapshot: modeResultSnapshot, normalizeModeResult: normalizeModeResult,
  loadModeResults: loadModeResults, saveModeResults: saveModeResults,
  modeResultsPut: modeResultsPut, modeResultsGet: modeResultsGet, modeResultsClear: modeResultsClear,
  modeEmptyState: modeEmptyState,
  TOTAL_MODE: TOTAL_MODE, TABS: TABS, MODE_SHORT: MODE_SHORT, modeShort: modeShort,
  MODE_HISTORY_KEY: MODE_HISTORY_KEY, MODE_HISTORY_MAX: MODE_HISTORY_MAX,
  localDateKey: localDateKey, localTimeKey: localTimeKey,
  modeHistoryGames: modeHistoryGames, modeHistoryEntry: modeHistoryEntry,
  normalizeModeHistoryEntry: normalizeModeHistoryEntry, emptyModeHistory: emptyModeHistory,
  loadModeHistory: loadModeHistory, saveModeHistory: saveModeHistory, modeHistoryList: modeHistoryList,
  modeHistoryPut: modeHistoryPut, modeHistoryClearMode: modeHistoryClearMode,
  modeHistoryClearDate: modeHistoryClearDate, modeHistoryClear: modeHistoryClear,
  rankNumbers: rankNumbers, modeDupStats: modeDupStats, todayTotalStats: todayTotalStats,
  topRankedNumbers: topRankedNumbers, formatTopNumbers: formatTopNumbers,
  MODE_AI_KEY: MODE_AI_KEY, MODE_AI_MODES: MODE_AI_MODES, emptyModeAI: emptyModeAI,
  loadModeAI: loadModeAI, saveModeAI: saveModeAI, modeAIGet: modeAIGet,
  modeAIPut: modeAIPut, modeAIClear: modeAIClear, totalAiPrompt: totalAiPrompt,
  AUDIO_PLANS: AUDIO_PLANS, audioPlan: audioPlan, CARRIER_LOW: CARRIER_LOW, CARRIER_MID: CARRIER_MID,
  INTERFERENCE: INTERFERENCE, interferenceWeights: interferenceWeights,
  backgroundWave: backgroundWave, cosmicHarmonic: cosmicHarmonic,
  pad2: pad2, formatDate: formatDate,
  loadKeys: loadKeys, saveKeys: saveKeys, activeProvider: activeProvider, anyKeyReady: anyKeyReady,
  defaultCommittee: defaultCommittee, normalizeCommittee: normalizeCommittee, loadCommittee: loadCommittee,
  saveCommittee: saveCommittee, committeeKeyCount: committeeKeyCount, committeeMembers: committeeMembers,
  committeeStatus: committeeStatus, committeeStatsLine: committeeStatsLine, committeePrompt: committeePrompt,
  parseCommitteeReply: parseCommitteeReply, sanitizeCommitteeNumbers: sanitizeCommitteeNumbers,
  keyShapeIssue: keyShapeIssue, KEY_PREFIX: KEY_PREFIX,
  committeeCommon: committeeCommon, committeeLocalPick: committeeLocalPick, committeeLocalReason: committeeLocalReason,
  friendlyAIError: friendlyAIError,
  committeeMetaText: committeeMetaText, runCommittee: runCommittee, PERSPECTIVES: PERSPECTIVES,
  COMMITTEE_KEY: COMMITTEE_KEY, COMMITTEE_SLOTS: COMMITTEE_SLOTS, COMMITTEE_MIN: COMMITTEE_MIN, COMMITTEE_MAX: COMMITTEE_MAX,
  defaultDraws: defaultDraws, defaultStats: defaultStats, invalidateStats: invalidateStats,
  addDraw: addDraw, dataBadge: dataBadge,
  HISTORY_KEY: HISTORY_KEY, KEYS_KEY: KEYS_KEY, EXTRA_KEY: EXTRA_KEY
};
if (typeof window !== "undefined") window.LottoCore = LottoCore;
if (typeof module !== "undefined" && module.exports) module.exports = LottoCore;
/* @@LOTTO_CORE_END@@ */
