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

/* v21 — 〰️ 주파수 탭 제거. v22 — 📊 공명 백테스트 탭 추가, AI 위원회 3인 심의를 ⚛️ 1:1 공명 화면 안에 내장.
   v24 — 🏛️ AI 위원회 탭을 「최근 33회차 · AI 3인 1조합」 전용 단독 메뉴(committee)로 되살리고,
   ⚛️ 1:1 공명(pair)은 v22 그대로(3룰 칩 + 3D 공명 무대 + 9회차 결과 + 화면 안 룰 심의)로 되돌렸다.
   pair 와 committee 는 완전히 분리된 독립 메뉴다. (구 내부 위원회 원탁 함수는 그대로 남는다)
   v24 최종 화면 탭: 🌌 다중통계 · 🌪️ 이변번호 · ⚛️ 1:1 공명 · 📊 공명 백테스트 · 🏛️ AI 위원회 (2열 × 3행) + ⭐ 내 관심표 */
var MODES = [
  { id: "multi",    emoji: "🌌", name: "다중통계",  tag: "다중우주 반복 소거",
    desc: "실제 당첨 통계 → 2차 재통계 → 다중우주 수렴" },
  { id: "anomaly",  emoji: "🌪️", name: "이변번호",  tag: "최저 확률 역추적",
    desc: "통계상 가장 안 나올 것 같은 조합" },
  { id: "pair",     emoji: "⚛️", name: "1:1 공명", tag: "상위 3룰 · 최근 9회차 1:1 짝 · AI 위원회 3인 심의",
    desc: "최근 9회차 1:1 공명으로 상위 3개 룰(가중감쇠 K=9·최고공명 K=3·직전정밀짝 K=1) 중 고른 룰의 추천 6개를 뽑고, AI 위원회 3인이 그 룰의 공명 조합·점수로 각자 6개를 심의해 겹치는 공통 번호까지 모은다" },
  { id: "backtest", emoji: "📊", name: "공명 백테스트", tag: "3룰 vs 무작위 · 과거 데이터 검증",
    desc: "실제 역대 당첨번호로 3개 룰을 과거 데이터에 그대로 돌려 무작위 기준선(0.80개·5등+ 2.38%)과 비교한다" },
  { id: "committee", emoji: "🏛️", name: "AI 위원회", tag: "최근 33회차 · AI 3인 1조합",
    desc: "최근 33회차 실제 당첨번호 조합을 입력으로, 다중우주 480우주 수렴 × 최근 33회차 확률 상위를 저마다 다른 비율로 결합한 AI 3인이 각각 딱 1조합(6개)씩 뽑고 2명 이상 겹친 공통 번호까지 모은다" }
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
var MODE_LABEL = { multi: "🌌 다중통계", freq: "〰️ 주파수", anomaly: "🌪️ 이변번호", toad: "🐸 황금두꺼비", committee: "🏛️ AI 위원회", pair: "⚛️ 1:1 공명", backtest: "📊 공명 백테스트", solfeggio: "🎵 솔페지오", total: "⭐ 내 관심표" };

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

/* "2026-12-12T00:00:00Z" · "2026.12.12" · "2026/12/12" → "2026-12-12" (없거나 이상하면 "") */
function normalizeDrawDate(date) {
  var s = String(date || "").trim();
  var m = s.match(/(\d{4})[-.\/년\s]*(\d{1,2})[-.\/월\s]*(\d{1,2})/);
  if (!m) return "";
  var y = Number(m[1]), mo = Number(m[2]), da = Number(m[3]);
  if (!y || mo < 1 || mo > 12 || da < 1 || da > 31) return "";
  var t = new Date(y, mo - 1, da, 12, 0, 0);
  if (!isFinite(t.getTime()) || t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== da) return "";
  return y + "-" + ("0" + mo).slice(-2) + "-" + ("0" + da).slice(-2);
}

function validateDrawInput(no, nums, bonus, date) {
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
  return { ok: true, draw: { no: n, date: normalizeDrawDate(date), nums: list.sort(function (a, c) { return a - c; }), bonus: b } };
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

/* ═══════════════ ② 주파수 공명 (🌍🌌 은하×지구 · 🪐 행성 · 🎵 솔페지오) ═══════════════ */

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

/* ═══════════════ v20 주파수 줄 — 3·6·9Hz 칩 제거 ═══════════════
   v19 에서 369 · 639 · 963Hz 를 빼고 3 · 6 · 9Hz 만 남겼던 주파수 칩 줄을,
   v20 에서는 3 · 6 · 9Hz 까지 모두 뺐다. 이제 '〰️ 주파수' 탭에서 직접 고르는 주파수는
   첫 항목 🌍🌌 은하×지구(지구 슈만 7.83Hz × 은하 수소선 1,420.4MHz) 와
   🪐 행성 고유주파수 10종 이며, 🎵 솔페지오 9음계(174~963Hz)는 아래 전용 란에서
   한 음씩 순서대로 흘려보낸다. 예전에 3 · 6 · 9Hz 로 저장된 기록은 지금의 기본
   항목인 🌍🌌 은하×지구로 조용히 이어진다. */
var FREQUENCIES = [];
var FREQ_BY_HZ = {};
for (var _fi = 0; _fi < FREQUENCIES.length; _fi++) FREQ_BY_HZ[FREQUENCIES[_fi].hz] = FREQUENCIES[_fi];

/* ═══════════════ v19 🎵 솔페지오 9음계 ═══════════════
   정통 솔페지오(그레고리오 성가의 9개 음)를 174Hz → 963Hz 까지 한 음씩 순서대로
   흘려보내며 45개 번호의 반응을 모은다. 9개 음은 모두 가청 대역이라 실제 음을 그대로 낸다.
   · digits — 그 음에 가장 잘 맞는 번호의 끝자리(digit root). 174 → 1·7·4, 285 → 2·8·5 …
     그래서 음마다 '반응하는 번호'의 성질이 다르고, 9음을 누적하면 한 음만으로는 보이지
     않던 번호가 여러 음에서 겹쳐 올라온다.
   · color — 무대의 파동 색. 낮은 음은 붉은 쪽, 높은 음은 푸른 쪽으로 이어진다. */
var SOLFEGGIO = [
  { hz: 174, order: 1, name: "근본", emoji: "🟥", color: "#ff7a6b", beat: 1.25, digits: [1, 7, 4],
    family: "솔페지오 1음", desc: "아픔을 달래고 몸의 기반을 고르는 가장 낮은 음",
    meaning: "통증 완화 · 기반" },
  { hz: 285, order: 2, name: "재생", emoji: "🟧", color: "#ff9f6b", beat: 1.45, digits: [2, 8, 5],
    family: "솔페지오 2음", desc: "지친 조직을 다시 세우는 회복의 음",
    meaning: "세포 재생 · 회복" },
  { hz: 396, order: 3, name: "해방", emoji: "🟨", color: "#ffc46b", beat: 1.65, digits: [3, 9, 6],
    family: "솔페지오 3음", desc: "두려움과 죄책감의 무게를 내려놓는 음",
    meaning: "두려움 해소 · 해방" },
  { hz: 417, order: 4, name: "변화", emoji: "🟩", color: "#d6f06b", beat: 1.85, digits: [4, 1, 7],
    family: "솔페지오 4음", desc: "굳은 상황을 흔들어 새 길을 트는 음",
    meaning: "변화 · 부정 타파" },
  { hz: 528, order: 5, name: "사랑", emoji: "💚", color: "#7cf0a8", beat: 2.05, digits: [5, 2, 8],
    family: "솔페지오 5음", desc: "기적의 음 — 사랑과 조화로 DNA를 다시 쓰는 소리",
    meaning: "사랑 · 기적" },
  { hz: 639, order: 6, name: "관계", emoji: "🩷", color: "#ff9ec4", beat: 2.30, digits: [6, 3, 9],
    family: "솔페지오 6음", desc: "사람과 사람을 잇는 관계·치유의 음",
    meaning: "관계 · 연결" },
  { hz: 741, order: 7, name: "표현", emoji: "🩵", color: "#8fd0ff", beat: 2.55, digits: [7, 4, 1],
    family: "솔페지오 7음", desc: "막힌 것을 씻어 내고 제 말을 꺼내게 하는 음",
    meaning: "표현 · 정화" },
  { hz: 852, order: 8, name: "직관", emoji: "🟪", color: "#b48cff", beat: 2.80, digits: [8, 5, 2],
    family: "솔페지오 8음", desc: "흐린 것을 꿰뚫어 보는 직관의 음",
    meaning: "직관 · 질서" },
  { hz: 963, order: 9, name: "왕관", emoji: "🟦", color: "#9be8ff", beat: 3.05, digits: [9, 6, 3],
    family: "솔페지오 9음", desc: "머리 위에서 우주와 이어지는 가장 높은 음",
    meaning: "왕관 · 우주 연결" }
];
for (var _si = 0; _si < SOLFEGGIO.length; _si++) {
  var _sg = SOLFEGGIO[_si];
  _sg.label = _sg.hz + "Hz";
  _sg.solfeggio = true;
  _sg.beat = Math.round(_sg.beat * 1000) / 1000;
}
var SOLFEGGIO_BY_HZ = {};
for (var _sj = 0; _sj < SOLFEGGIO.length; _sj++) SOLFEGGIO_BY_HZ[String(SOLFEGGIO[_sj].hz)] = SOLFEGGIO[_sj];
/* 각 음계에서 '반응한' 번호 = 그 음의 공명 상위 9개(45개의 20%).
   이 9개를 9음계 동안 누적해 가장 여러 음에서 반응한 번호를 뽑는다. */
var SOLFEGGIO_TOP = 9;
var SOLFEGGIO_STEP_MS = 900;      /* 한 음을 흘려보내는 시간 — 9음 8.1초 */
function solfeggioProfile(hz) {
  if (hz == null || hz === "") return null;
  return SOLFEGGIO_BY_HZ[String(hz)] || null;
}
function isSolfeggioHz(hz) { return !!solfeggioProfile(hz); }

/* ═══════════════ v16 🪐 작은 태양계 — 10개 천체의 고유주파수 ═══════════════
   행성마다 우주 옥타브(Cousto) 계열로 알려진 고유 음이 있다 — 태양 126.22Hz,
   지구 136.10Hz + 슈만 공명 7.83Hz, 달 210.42Hz, 해왕성 211.44Hz …
   이 값은 주파수 메뉴의 선택 칩이 되고, 3D 무대에서 각 천체가 자기 음의 리듬으로
   맥동하며, 발급할 때 선택한 행성의 음이 실제 소리로 울린다.
   · au(천문단위)·period(지구 공년=1) 는 실제 값 — 무대의 반지름은 압축해 그린다.
   · moonOf 가 있으면 그 천체(지구) 주위를 돈다.
   · alt 는 함께 울리는 두 번째 음(지구의 슈만 공명). */
var PLANET_FREQUENCIES = [
  { id: "sun",     name: "태양",   emoji: "☀️", hz: 126.22, color: "#ffcf4d", kind: "항성",
    au: 0,     period: 0,       size: 0.62, ecc: 0,    digits: [1, 2, 6],
    desc: "태양의 낮은 도 — 항성의 심장이 내는 126.22Hz" },
  { id: "mercury", name: "수성",   emoji: "☿️", hz: 141.27, color: "#c9c2b6", kind: "행성",
    au: 0.387, period: 0.2408,  size: 0.20, ecc: 0.09, digits: [1, 4, 7],
    desc: "가장 빠른 행성 — 141.27Hz로 88일에 한 바퀴" },
  { id: "venus",   name: "금성",   emoji: "♀️", hz: 221.23, color: "#f4c96b", kind: "행성",
    au: 0.723, period: 0.6152,  size: 0.30, ecc: 0.03, digits: [2, 1, 3],
    desc: "샛별 금성 — 221.23Hz, 열의 행성" },
  { id: "earth",   name: "지구",   emoji: "🌍", hz: 136.10, color: "#4ea8de", kind: "행성",
    au: 1.0,   period: 1.0,     size: 0.34, ecc: 0.017, digits: [1, 3, 6], alt: 7.83,
    desc: "공전 한 해의 음 136.10Hz × 지구의 심박 슈만 공명 7.83Hz" },
  { id: "moon",    name: "달",     emoji: "🌙", hz: 210.42, color: "#d8dfe9", kind: "위성", moonOf: "earth",
    au: 1.0,   period: 0.0748,  size: 0.14, ecc: 0.055, digits: [2, 1, 4],
    desc: "지구를 도는 달 — 210.42Hz, 27.3일의 삭망" },
  { id: "mars",    name: "화성",   emoji: "♂️", hz: 144.72, color: "#e2694b", kind: "행성",
    au: 1.524, period: 1.8808,  size: 0.24, ecc: 0.093, digits: [1, 4, 7],
    desc: "붉은 행성 — 144.72Hz, 687일의 공전" },
  { id: "jupiter", name: "목성",   emoji: "♃",  hz: 183.58, color: "#d9a066", kind: "행성",
    au: 5.203, period: 11.862,  size: 0.62, ecc: 0.049, digits: [1, 8, 5],
    desc: "줄무늬와 대적점의 거인 — 183.58Hz, 11.9년의 공전" },
  { id: "saturn",  name: "토성",   emoji: "♄",  hz: 147.85, color: "#e6cf8a", kind: "행성", ring: true,
    au: 9.537, period: 29.457,  size: 0.50, ecc: 0.056, digits: [1, 4, 7],
    desc: "고리를 두른 행성 — 147.85Hz, 29.5년의 공전" },
  { id: "uranus",  name: "천왕성", emoji: "⛢",  hz: 207.36, color: "#7fe3d4", kind: "행성",
    au: 19.19, period: 84.011,  size: 0.36, ecc: 0.047, digits: [2, 3, 6],
    desc: "청록빛 얼음 거인 — 207.36Hz, 84년의 공전" },
  { id: "neptune", name: "해왕성", emoji: "♆",  hz: 211.44, color: "#4a6fe0", kind: "행성",
    au: 30.07, period: 164.79,  size: 0.34, ecc: 0.009, digits: [2, 1, 4],
    desc: "가장 먼 짙푸른 행성 — 211.44Hz, 165년의 공전" }
];
var PLANET_BY_HZ = {}, PLANET_BY_ID = {};
for (var _pi = 0; _pi < PLANET_FREQUENCIES.length; _pi++) {
  var _pl = PLANET_FREQUENCIES[_pi];
  PLANET_BY_HZ[String(_pl.hz)] = _pl;
  PLANET_BY_ID[_pl.id] = _pl;
  var _pb = 0.55 + ((_pl.hz - 126.22) / (221.23 - 126.22)) * 1.45;   /* 천체마다 다른 파동 박자 */
  _pl.beat = Math.round(_pb * 1000) / 1000;
  _pl.family = "행성 " + _pl.hz.toFixed(2) + "Hz";
  _pl.planet = true;
  _pl.label = _pl.emoji + " " + _pl.name;
}
/* 행성대 공명이 프랙탈 몫 안에서 차지하는 비중 — 10개 행성이 늘 은은하게 깔린다 */
var PLANET_GAIN = 0.16;
/* 행성을 고르지 않은 주파수에서 행성 공명이 순서를 가르는 범위 —
   최종 점수의 0.05% 눈금 안에서만 움직여 v13 의 3·6·9 균형 지형을 그대로 지킨다.
   (행성을 고르면 아래 runFrequency 에서 PLANET_GAIN 16% 로 지형을 직접 끌어올린다) */
var PLANET_TIE_GRID = 0.0005;
var PLANET_TIE_SPAN = 0.0004;

/* ═══════════════ v4 바탕 파동 — 은하 수소선 · 지구 슈만 공명 ═══════════════
   1,420.4MHz 는 우주 수소가 21cm 파장으로 내는 '은하 수소선'이다. 우주 어디에나
   깔려 있어 천문학이 은하의 구조를 읽는 기준 주파수로 쓴다.
   7.83Hz 는 지구와 전리층 사이 공동(cavity)이 가장 낮게 울리는 '슈만 공명'으로,
   지구가 스스로 내는 지구의 심박이다.
   이 둘을 바탕에 깔면 3·6·9Hz 와 솔페지오 9음(174~963Hz)이 그 위에서 간섭을 일으킨다. */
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
  /* v16 🪐 행성 고유주파수 — 126.22Hz(태양) ~ 221.23Hz(금성) */
  var planet = PLANET_BY_HZ[String(num)] || (typeof hz === "string" ? PLANET_BY_HZ[hz] : null);
  if (planet) return planet;
  /* v19 🎵 솔페지오 9음계 — 174 · 285 · 396 · 417 · 528 · 639 · 741 · 852 · 963Hz */
  var sol = SOLFEGGIO_BY_HZ[String(num)] || (typeof hz === "string" ? SOLFEGGIO_BY_HZ[hz] : null);
  if (sol) return sol;
  /* v20: 3·6·9Hz 칩이 사라졌으니 모르는 값·예전 값은 첫 항목인 🌍🌌 은하×지구로 */
  return FREQ_BY_HZ[num] || COSMIC_PROFILE;
}
/* 행성 주파수인지 · 행성 정보 하나 꺼내기 */
function planetProfile(hz) {
  var p = frequencyProfile(hz);
  return (p && p.planet) ? p : null;
}
function isPlanetHz(hz) { return !!planetProfile(hz); }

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

/* ═══════════════ v15 🌀 프랙탈 우주 — 황금비(φ) 자기유사 구조 ═══════════════
   김규봉님 구상: "우리 우주 지구 모든 것은 프랙탈 구조잖아요 … 가장 비슷하게 만들어 보고 싶어요"
   작은 우주 안에 같은 모양이 φ(1.618…) 배율로 겹쳐 있다.
     · 대주기(거시) — 은하 나선팔 · 역대 1,253회 전체 통계 흐름
     · 중주기(중시) — 지구 주위 황금각 137.5° 피보나치 소용돌이 · 최근 3주 잔향
     · 미시(미시)   — 45개 공 주변 자기유사 공명 파문 · 단일 파동·직전 회차 코드
   세 층은 같은 황금각과 같은 φ 배율로 축소·확대된 자기닮음이고, 이웃한 층의 몫은
   미시 : 중주기 : 대주기 = φ² : φ : 1 (0.5 : 0.309 : 0.191) 로 정확히 φ분의 1씩 잦아든다.
   프랙탈 공명 지수는 이 세 층을 그 몫으로 합산한 0~1 값이다. */
var PHI = 1.618033988749895;
var GOLDEN_ANGLE_DEG = 137.50776405003785;
var GOLDEN_ANGLE_RAD = GOLDEN_ANGLE_DEG * Math.PI / 180;
var FRACTAL_SCALES = [1, PHI, PHI * PHI];      /* 미시 1 · 중주기 φ · 대주기 φ² */
var FRACTAL_MICRO_COUNT = 45;                  /* 미시 파문 고리 = 45개 공 */
var FRACTAL_GAIN = 0.28;                       /* freq 최종 점수에서 프랙탈 지수가 차지하는 몫 */
var FRACTAL_LABEL = { micro: "미시", mid: "중주기", macro: "대주기" };

function fractalWeights() {
  var micro = PHI * PHI, mid = PHI, macro = 1, sum = micro + mid + macro;
  return { micro: micro / sum, mid: mid / sum, macro: macro / sum };
}

/* 3D·2D 무대와 계산이 같이 쓰는 프랙탈 사양 — 층·배율·황금각·몫 */
function fractalSpec() {
  var w = fractalWeights();
  return {
    phi: PHI, goldenAngleDeg: GOLDEN_ANGLE_DEG, goldenAngleRad: GOLDEN_ANGLE_RAD,
    scales: FRACTAL_SCALES.slice(), weights: w, microCount: FRACTAL_MICRO_COUNT,
    layers: [
      { id: "macro", label: "대주기", scale: PHI * PHI, weight: w.macro, geometry: "은하 나선팔", period: "역대 전체 통계 흐름" },
      { id: "mid", label: "중주기", scale: PHI, weight: w.mid, geometry: "지구 황금각 137.5° 소용돌이", period: "최근 3주 잔향" },
      { id: "micro", label: "미시", scale: 1, weight: w.micro, geometry: "45개 공 주변 공명 파문", period: "단일 파동·직전 회차 코드" }
    ]
  };
}

/* 황금각 피보나치(보겔) 소용돌이의 i번째 점 — 각도는 매번 정확히 137.5°씩 돈다.
   count 를 키워도 모양이 같은 자기닮음이고, 반지름 배율을 φ 로 주면 층이 겹친다. */
function goldenSpiralPoint(i, opts) {
  opts = opts || {};
  var count = Math.max(1, Number(opts.count) || FRACTAL_MICRO_COUNT);
  var radius = Number(opts.radius) || 1;
  var phase = Number(opts.phase) || 0;
  var z = opts.z == null ? 0 : Number(opts.z) || 0;
  var a = phase + i * GOLDEN_ANGLE_RAD;
  var r = radius * Math.sqrt((i + 0.5) / count);
  return {
    i: i, angle: a, angleDeg: ((a * 180 / Math.PI) % 360 + 360) % 360,
    radius: r, x: Math.cos(a) * r, y: Math.sin(a) * r, z: z
  };
}

/* 같은 모양을 φ 배로 키운 고리 반지름 목록 — 3D·2D 파문이 이 값을 쓴다 */
function fractalRingRadii(base, count) {
  var out = [], r = Number(base) || 1;
  var n = Math.max(1, Number(count) || FRACTAL_SCALES.length);
  for (var i = 0; i < n; i++) { out.push(r); r *= PHI; }
  return out;
}

/* ═══════════════ v16 🪐 작은 태양계 기하 ═══════════════
   실제 천문단위(AU)와 공전 주기를 그대로 쓰되, 무대에서는 반지름을 압축하고
   각속도를 주기의 0.62제곱으로 눌러 11.9초(수성) ~ 11분(해왕성) 사이로 시각화한다.
   같은 함수가 3D(three3d.js)와 2D 폴백, 테스트에 함께 쓰인다. */
var PLANET_SPEED_BASE = 0.22;     /* 지구(1년)의 각속도 rad/s */
var PLANET_SPEED_EXP = 0.62;      /* 주기가 길수록 느려지는 정도(압축) */
var PLANET_MOON_GAP = 0.55;       /* 지구 지름 밖 달 궤도 반지름 */
var _planetSpecCache = null;

/* AU → 무대 반지름 (수성 1.72 … 해왕성 5.13, 태양 0) */
function planetRadiusOf(au) {
  var a = Number(au) || 0;
  if (a <= 0) return 0;
  return 1.35 + 4.0 * Math.pow(a / 30.07, 0.45);
}

/* 10개 천체의 무대 사양 — id·이름·Hz·색·반지름·각속도·박자·궤도 기울기 */
function planetSpec() {
  if (_planetSpecCache) return _planetSpecCache;
  var out = [];
  for (var i = 0; i < PLANET_FREQUENCIES.length; i++) {
    var p = PLANET_FREQUENCIES[i];
    var speed = p.period > 0 ? PLANET_SPEED_BASE / Math.pow(p.period, PLANET_SPEED_EXP) : 0;
    var radius = p.moonOf ? PLANET_MOON_GAP : planetRadiusOf(p.au);
    out.push({
      id: p.id, name: p.name, emoji: p.emoji, hz: p.hz, color: p.color, kind: p.kind,
      au: p.au, period: p.period, size: p.size, ecc: p.ecc, digits: p.digits.slice(),
      alt: p.alt == null ? null : p.alt, ring: !!p.ring, moonOf: p.moonOf || null,
      radius: Math.round(radius * 1e4) / 1e4,
      speed: Math.round(speed * 1e6) / 1e6,
      pulse: Math.round(p.beat * 1000) / 1000,
      phase0: Math.round((i * GOLDEN_ANGLE_RAD) * 1e6) / 1e6,
      incl: Math.round((0.012 + (i % 4) * 0.014) * 1e4) / 1e4
    });
  }
  _planetSpecCache = out;
  return out;
}
function planetSpecOne(id) {
  var spec = planetSpec();
  for (var i = 0; i < spec.length; i++) if (spec[i].id === id) return spec[i];
  return null;
}

/* 천체의 궤도 위 자리 — t(초). 달은 지구 자리에 더해진다. */
function planetOrbitPos(id, t) {
  var pl = (typeof id === "string") ? planetSpecOne(id) : planetSpec()[Number(id)];
  if (!pl) return null;
  if (!pl.radius) return { x: 0, y: 0, z: 0, angle: 0, radius: 0, id: pl.id };
  var ang = pl.phase0 + pl.speed * (Number(t) || 0);
  var r = pl.radius * (1 - pl.ecc * Math.cos(ang));
  var x = Math.cos(ang) * r, z = Math.sin(ang) * r;
  var y = z * Math.sin(pl.incl);
  z = z * Math.cos(pl.incl);
  if (pl.moonOf) {
    var par = planetOrbitPos(pl.moonOf, t);
    if (par) { x += par.x; y += par.y; z += par.z; }
  }
  return { x: x, y: y, z: z, angle: ang, radius: r, id: pl.id };
}

/* 행성대 공명장 — 45개 번호마다 0~1.
   각 천체는 (① 무대 위 공전 각도와 번호 자리의 각도, ② 번호 고유 진동수와 행성 음의 박자)
   두 위상으로 파동을 보낸다. 10개 천체의 몫을 가까운 행성일수록 크게 합산하고,
   선택한 행성이 있으면 그 몫을 PLANET_FOCUS 배로 올려 지형에 뚜렷이 얹는다. */
var PLANET_FOCUS = 3.2;
var PLANET_EPOCH = 1253;          /* 기준 회차 — 행성 위상의 기준점 */
function planetField(opts) {
  opts = opts || {};
  var spec = planetSpec();
  var pos = nodeLayout();
  var epoch = Number(opts.epoch) || PLANET_EPOCH;
  var focus = opts.planetId || null;
  var index = zeros(46), raw = zeros(46);
  var min = Infinity, max = -Infinity;
  var planetAngles = [];
  for (var i = 0; i < spec.length; i++) {
    var pl = spec[i];
    var turns = pl.period > 0 ? (epoch / pl.period) : 0;
    planetAngles.push(pl.phase0 + turns * Math.PI * 2);
  }
  for (var n = 1; n <= LOTTO_MAX; n++) {
    var c = numberCode(n), p = pos[n] || { x: 0.5, y: 0.5 };
    var angN = Math.atan2(p.y - 0.5, p.x - 0.5);
    var sum = 0, wsum = 0;
    for (var k = 0; k < spec.length; k++) {
      var sp = spec[k];
      var w = 1 / (0.8 + k * 0.5);
      if (focus && focus === sp.id) w *= PLANET_FOCUS;
      var orbitTerm = 0.5 + 0.5 * Math.cos(planetAngles[k] - angN * 1.6);
      var beat = (c.hz * c.harmonic) / sp.hz;
      var toneTerm = 0.5 + 0.5 * Math.cos(beat * Math.PI * 2 * 3 + planetAngles[k]);
      sum += w * (0.55 * orbitTerm + 0.45 * toneTerm);
      wsum += w;
    }
    raw[n] = wsum ? sum / wsum : 0.5;
    if (raw[n] < min) min = raw[n];
    if (raw[n] > max) max = raw[n];
  }
  var span = (max - min) || 1;
  for (var m = 1; m <= LOTTO_MAX; m++) index[m] = clamp((raw[m] - min) / span, 0, 1);
  return {
    gain: PLANET_GAIN, focus: focus, epoch: epoch,
    index: index, raw: raw, angles: planetAngles
  };
}

/* 발급마다 우주·지구·선택 주파수의 위상 — AI 조율 브리프와 3D 무대가 함께 읽는다 */
function fractalPhase(seed) {
  var rng = makeRng(hashSeed("fractal|" + (seed == null ? "cosmic" : seed)));
  function r3(v) { return Math.round(v * 1000) / 1000; }
  return {
    galaxy: r3(rng() * Math.PI * 2), earth: r3(rng() * Math.PI * 2), freq: r3(rng() * Math.PI * 2),
    seed: hashSeed(seed == null ? "fractal" : seed)
  };
}

/* 대주기 — 역대 전체 통계 흐름. 많이 나온 번호(출현 밀도)와 오래 쉬다 돌아올
   순환 위상(미출현 간격)을 함께 본다. 회차가 쌓이면 저절로 다시 그려진다. */
var _macroFlowCache = { key: "", val: null };
function macroFlow(stats) {
  var s = stats || defaultStats();
  var key = s.N + "|" + s.latestNo + "|" + s.maxFreq + "|" + s.freq.join(",") + "|" + s.gaps.join(",");
  if (_macroFlowCache.key === key && _macroFlowCache.val) return _macroFlowCache.val;
  var raw = zeros(46), avgGap = s.N ? (s.N * LOTTO_PICK / 45) : 1;
  var max = 0;
  for (var n = 1; n <= 45; n++) {
    var density = (s.freq[n] || 0) / (s.maxFreq || 1);
    var cycle = 1 - Math.exp(-((s.gaps[n] || 0) / (avgGap || 1)) * 1.6);
    raw[n] = 0.6 * density + 0.4 * cycle;
    if (raw[n] > max) max = raw[n];
  }
  max = max || 1;
  var out = zeros(46);
  for (var k = 1; k <= 45; k++) out[k] = raw[k] / max;
  _macroFlowCache = { key: key, val: out };
  return out;
}

/* 한 층을 0~1 로 — 후보(pool) 안에서 최소~최대를 펼친다. 값이 모두 같으면 0.5 */
function normalizeLayer(arr, pool) {
  var out = zeros(46), list = (pool && pool.length) ? pool : null;
  var min = Infinity, max = -Infinity, n;
  for (n = 1; n <= 45; n++) {
    if (list && list.indexOf(n) < 0) continue;
    var v = Number(arr && arr[n]) || 0;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  var span = (max - min);
  for (n = 1; n <= 45; n++) {
    var val = Number(arr && arr[n]) || 0;
    out[n] = span > 1e-12 ? clamp((val - min) / span, 0, 1) : 0.5;
  }
  return out;
}

/* 층의 평균 세기 — 화면·프롬프트에 「대주기 0.72 · 중주기 0.58 · 미시 0.81」로 적는다 */
function layerEnergy(layer, pool) {
  var list = (pool && pool.length) ? pool : null, sum = 0, cnt = 0;
  for (var n = 1; n <= 45; n++) {
    if (list && list.indexOf(n) < 0) continue;
    sum += Number(layer && layer[n]) || 0;
    cnt++;
  }
  return cnt ? Math.round((sum / cnt) * 1000) / 1000 : 0;
}

/* 어떤 층이 이 번호를 끌어올렸는지 — 결과 카드·AI 픽 설명에 쓴다 */
function fractalDominant(layers, n) {
  if (!layers) return "미시";
  var micro = Number(layers.micro && layers.micro[n]) || 0;
  var mid = Number(layers.mid && layers.mid[n]) || 0;
  var macro = Number(layers.macro && layers.macro[n]) || 0;
  if (macro >= mid && macro >= micro) return "대주기";
  if (mid >= micro) return "중주기";
  return "미시";
}

/* 🌀 프랙탈 공명 지수 — 미시·중주기·대주기 세 층을 φ²:φ:1 몫으로 자기유사 합산.
   opts.micro/mid/macro 를 주면 그 층을 쓰고, 없으면 잔향·역대 통계에서 만든다. */
function fractalResonance(opts) {
  opts = opts || {};
  var stats = opts.stats || defaultStats();
  var w = fractalWeights();
  var pool = (opts.pool && opts.pool.length) ? opts.pool : null;
  var micro = normalizeLayer(opts.micro != null ? opts.micro : macroFlow(stats), pool);
  var mid = normalizeLayer(opts.mid != null ? opts.mid : echoField(stats.draws), pool);
  var macro = normalizeLayer(opts.macro != null ? opts.macro : macroFlow(stats), pool);
  var raw = zeros(46), index = zeros(46);
  var min = Infinity, max = -Infinity, n;
  for (n = 1; n <= 45; n++) {
    raw[n] = w.micro * micro[n] + w.mid * mid[n] + w.macro * macro[n];
    if (pool && pool.indexOf(n) < 0) continue;
    if (raw[n] < min) min = raw[n];
    if (raw[n] > max) max = raw[n];
  }
  var span = (max - min);
  for (n = 1; n <= 45; n++) index[n] = span > 1e-12 ? clamp((raw[n] - min) / span, 0, 1) : 0.5;
  return {
    phi: PHI, goldenAngle: GOLDEN_ANGLE_DEG, weights: w,
    layers: { micro: micro, mid: mid, macro: macro },
    raw: raw, index: index,
    energies: {
      micro: layerEnergy(micro, pool),
      mid: layerEnergy(mid, pool),
      macro: layerEnergy(macro, pool)
    }
  };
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
var PAIR_CEILING = 0.78;       /* 공명도 100% 로 보는 이론 상한 — v15 프랙탈 지수 실측 최고점 기준 */
var PAIR_SOURCES = 6;          /* 직전 회차 당첨번호 6개가 발신원 */
var PAIR_ROUNDS = 9;           /* v21 — 최근 당첨번호 9회차를 일괄 1:1 공명 스캔한다 */
var PAIR_CANDIDATE_MAX = LOTTO_MAX - 1;  /* v15.1: 자기 자신만 빼고 44후보 — 이월수(직전 당첨번호)도 짝이 될 수 있다 */
/* 🛰️ v17 1:1 공명에도 작은 태양계의 10개 천체가 배경파로 깔린다.
   공명도는 ×(1 - 0.06 + 0.06 × 행성장) — 6% 만 은은하게 흔들어
   44후보 정밀 스캔의 순서와 짝의 성격(배음·화음·프랙탈)을 거의 그대로 지킨다. */
var PAIR_PLANET_GAIN = 0.06;

/* ═══════════════ v22 ⚛️ 1:1 공명 상위 3대 룰 ═══════════════
   감사팀 1,254회 백테스트에서 상대 성적이 가장 나았던 3개 룰이다.
   (88조합 전체에 통계적 유의 우위는 없음 — 참고·재미용 룰 비교. 이월수는 포함 유지)
   ① decay9 — 최근 가중감쇠 (K=9, λ=0.7): Σ 0.7^(t-1-u) · r_u(n) 상위 6개
   ② max3   — 최고 공명 (K=3): max_u r_u(n) 상위 6개
   ③ top1   — 직전 정밀짝 (K=1): 직전 1회차 6발신 → 그리디 1:1 짝 6개 (기존 방식)
   r_u(n) = max_{w∈u회 당첨번호, w≠n} score_u(w,n) — 번호별 공명도. */
var PAIR_RULES = [
  { id: "decay9", emoji: "📉", name: "최근 가중감쇠", short: "가중감쇠", tag: "K=9 · λ=0.7", k: 9, lambda: 0.7,
    desc: "최근 9회차 각 회차 공명도 r(n)에 0.7^(t-1-u) 가중치를 곱해 합산한 상위 6개",
    evidence: "백테스트 5등+ 비율 1위 (2.92~3.00%)" },
  { id: "max3", emoji: "🔥", name: "최고 공명", short: "최고공명", tag: "K=3 · max", k: 3, lambda: 0,
    desc: "최근 3회차 중 최대 공명점수 max_u r_u(n) 상위 6개",
    evidence: "백테스트 평균 적중수 1위 (0.8120개)" },
  { id: "top1", emoji: "🎯", name: "직전 정밀짝", short: "직전짝", tag: "K=1 · 6짝", k: 1, lambda: 0,
    desc: "직전 1회차 6개 발신 → 1:1 정밀 짝 6개 (기존 방식)",
    evidence: "평균 0.8063개 · 5등+ 2.76%" }
];
var PAIR_RULE_DEFAULT = "decay9";
function pairRuleInfo(id) {
  for (var _pri = 0; _pri < PAIR_RULES.length; _pri++) if (PAIR_RULES[_pri].id === id) return PAIR_RULES[_pri];
  return PAIR_RULES[0];
}
function pairRuleDisplay(id) {
  var r = pairRuleInfo(id);
  return r.emoji + " " + r.name + " (" + r.tag + ")";
}

/* 단순 음정 비 — 1(같은 음) · 2(옥타브) · 3/2(완전5도) · 4/3(완전4도) · 5/4·6/5(3도) … */
var PAIR_CHORDS = [1, 2, 0.5, 1.5, 2 / 3, 4 / 3, 0.75, 1.25, 0.8, 5 / 3, 0.6, 3, 1 / 3];

var _pairPos = null;
function pairPositions() {
  if (!_pairPos) _pairPos = nodeLayout();
  return _pairPos;
}

/* 🛰️ v17 — 1:1 공명의 열 번째 발신원은 작은 태양계다.
   10개 천체가 직전 회차 시점(epoch)에 서 있는 공전 위상으로 45개 번호마다 0~1 의
   배경장을 만든다. 주파수 메뉴의 planetField() 와 같은 함수라 두 무대가 같은 우주를 쓴다. */
var _pairPlanetCache = { key: "", field: null };
function pairPlanetField(stats) {
  var s = stats || defaultStats();
  var lastNo = (s && s.draws && s.draws.length) ? (Number(s.draws[s.draws.length - 1].no) || 0) : 0;
  var key = "pair|" + (s ? s.N : 0) + "|" + lastNo;
  if (_pairPlanetCache.key === key && _pairPlanetCache.field) return _pairPlanetCache.field;
  var field = planetField({ epoch: lastNo || PLANET_EPOCH });
  field.key = key;
  _pairPlanetCache = { key: key, field: field };
  return field;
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

/* ⚡ v21 — 9회차 일괄 스캔용 고속 적분기.
   pairIntegrate 와 똑같은 식을 쓰되, 스텝마다 반복되던 Math.sin(은하·지구·발신·수신)을
   미리 표로 만들어 둔다. 실수 연산 순서를 그대로 지켜 pairIntegrate 와 같은 값을 낸다.
   (1회차 11만 번 → 9회차 100만 번의 sin 호출을 표 조회로 바꿔 모바일에서도 빠르다) */
function pairWaveCache(ph, steps, span) {
  var S = Math.max(1, Math.round(steps || PAIR_STEPS));
  var SP = span || PAIR_SPAN;
  var pos = pairPositions();
  var ts = new Float64Array(S);
  var s;
  for (s = 0; s < S; s++) ts[s] = (s / (S - 1)) * SP;
  var kG = 2 * Math.PI * GALAXY_BEAT, kE = 2 * Math.PI * EARTH_BEAT;
  var gal = {}, ear = {};
  function ringTables(ring) {
    if (!gal[ring]) {
      var ga = new Float64Array(S), ea = new Float64Array(S);
      for (var i = 0; i < S; i++) {
        ga[i] = Math.sin(kG * ts[i] + ph.bgG - ring * 1.32);
        ea[i] = Math.sin(kE * ts[i] + ph.bgE + ring * 0.94);
      }
      gal[ring] = ga; ear[ring] = ea;
    }
    return { g: gal[ring], e: ear[ring] };
  }
  /* 번호마다의 각주파수 항: (2*PI*hz/9) * t — pairIntegrate 와 같은 왼쪽부터 곱셈 순서 */
  var kw = new Float64Array(46), phase = new Float64Array(46);
  var recvBase = {}, emitCache = {};
  for (var n = 1; n <= 45; n++) {
    var cn = numberCode(n);
    kw[n] = 2 * Math.PI * (cn.hz / 9);
    phase[n] = cn.phase;
    var arr = new Float64Array(S);
    for (var s2 = 0; s2 < S; s2++) arr[s2] = kw[n] * ts[s2];
    recvBase[n] = arr;
  }
  function emitTable(w) {
    if (!emitCache[w]) {
      var e = new Float64Array(S);
      var src = phase[w] + ph.src[w];
      for (var i = 0; i < S; i++) e[i] = Math.sin(kw[w] * ts[i] + phase[w] + ph.src[w]);
      emitCache[w] = e;
    }
    return emitCache[w];
  }
  function integrate(w, n) {
    var pw = pos[w] || { x: 0.5, y: 0.5, ring: 1 };
    var pn = pos[n] || { x: 0.5, y: 0.5, ring: 1 };
    var dx = pn.x - pw.x, dy = pn.y - pw.y;
    var delay = Math.sqrt(dx * dx + dy * dy) * 7.4;
    var rt = ringTables(pn.ring);
    var em = emitTable(w);
    var rb = recvBase[n];
    var cp = phase[n], lp = ph.local[n];
    var sum = 0, peak = 0;
    for (var i = 0; i < S; i++) {
      var galaxy = rt.g[i];
      var earth = rt.e[i];
      var emit = em[i];
      var recv = Math.sin(rb[i] + cp + lp - delay);
      var field = ((galaxy + earth) * 0.5) * 0.54 + ((emit + recv) * 0.5) * 0.46;
      var inst = field * field;
      sum += inst;
      if (inst > peak) peak = inst;
    }
    var mean = sum / S;
    return { mean: mean, peak: peak, energy: 0.62 * mean + 0.38 * peak, steps: S };
  }
  return { steps: S, span: SP, integrate: integrate };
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

/* 🌀 v15 대주기 — 1,253회 역대 데이터에서 두 번호가 같은 회차에 나온 동반출현 흐름.
   가장 자주 함께 나온짝이 1.0 이 되게 맞춘 46×46 표. 회차가 쌓이면 저절로 갱신된다. */
var _pairMacroCache = { key: "", map: null };
function pairMacroMap(stats) {
  var s = stats || defaultStats();
  var key = s.N + "|" + s.latestNo;
  if (_pairMacroCache.key === key && _pairMacroCache.map) return _pairMacroCache.map;
  var map = [], max = 0, i, j;
  for (i = 0; i <= 45; i++) map.push(zeros(46));
  for (i = 1; i <= 45; i++) {
    for (j = 1; j <= 45; j++) {
      var c = (s.pairs && s.pairs[i]) ? (s.pairs[i][j] || 0) : 0;
      map[i][j] = c;
      if (c > max) max = c;
    }
  }
  max = max || 1;
  for (i = 1; i <= 45; i++) for (j = 1; j <= 45; j++) map[i][j] = map[i][j] / max;
  _pairMacroCache = { key: key, map: map };
  return map;
}

/* ⚛️ 발신번호 w ↔ 후보 n 의 공명도 — 화면·테스트가 같은 함수를 쓴다.
   v15: 배음·화음 친화도 × ① 미시(360스텝 적분 에너지) ② 중주기(최근 3주 잔향)
   ③ 대주기(역대 동반출현 흐름)를 φ²:φ:1 로 합산한 프랙탈 공명 지수. */
function pairResonance(w, n, ph, steps, span, opts) {
  opts = opts || {};
  var cw = numberCode(w), cn = numberCode(n);
  var harmonic = pairHarmonicAffinity(cw, cn);
  var chord = pairChordAffinity(cn.hz / cw.hz);
  var affinity = clamp(0.52 * harmonic + 0.48 * chord, 0, 1);
  var integ = (opts.wave && typeof opts.wave.integrate === "function")
    ? opts.wave.integrate(w, n)
    : pairIntegrate(w, n, ph || pairPhases(1), steps, span);
  var stats = opts.stats || null;
  var macroMap = pairMacroMap(stats);
  var echoMap = opts.echo || echoField((stats || defaultStats()).draws);
  var fw = fractalWeights();
  var micro = clamp(integ.energy, 0, 1);
  var mid = clamp(Number(echoMap[n]) || 0, 0, 1);
  var macro = clamp((macroMap[w] && macroMap[w][n]) || 0, 0, 1);
  var fractalIndex = fw.micro * micro + fw.mid * mid + fw.macro * macro;
  var base = affinity * (0.34 + 0.66 * fractalIndex);
  /* 🛰️ v17: 10행성 공전 배경파 — 후보 번호 자리에 지금 어느 천체의 위상이 얹혔는지 8% 만 반영 */
  var planet = (opts.planet && opts.planet[n] != null) ? clamp(Number(opts.planet[n]), 0, 1) : null;
  var planetScale = planet == null ? 1 : (1 - PAIR_PLANET_GAIN + PAIR_PLANET_GAIN * planet);
  var score = base * planetScale;
  return {
    w: w, n: n, score: score, baseScore: base, pct: pairPercent(score),
    affinity: affinity, harmonic: harmonic, chord: chord,
    mean: integ.mean, peak: integ.peak, energy: integ.energy,
    fractal: { micro: micro, mid: mid, macro: macro }, fractalIndex: fractalIndex,
    planet: planet == null ? null : Math.round(planet * 1000) / 1000,
    planetScale: Math.round(planetScale * 10000) / 10000,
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
  var i;
  var reserved = {};
  for (i = 0; i < sel.fixed.length; i++) reserved[sel.fixed[i]] = 1;

  /* v15.1 후보 — 제외수·고정수만 빼고 1~45 전체를 연다. 직전 당첨번호도 '다른 발신번호의
     짝'으로는 공명할 수 있다(이월수 허용). 오직 자기 자신(w === n)만 짝이 될 수 없고,
     이미 앞선 짝이 데려간 번호는 중복 선택하지 않는다. 6개 발신원 모두 후보였을 때
     44후보 × 360스텝이 첫 스캔의 탐색 범위다. */
  var pool = [];
  for (var n = LOTTO_MIN; n <= LOTTO_MAX; n++) {
    if (sel.excluded.indexOf(n) >= 0) continue;
    if (reserved[n]) continue;
    pool.push(n);
  }

  var taken = {};
  for (i = 0; i < sel.fixed.length; i++) taken[sel.fixed[i]] = 1;
  var out = sel.fixed.slice();
  var pairs = [];
  var energy = zeros(46);
  var scanned = 0;
  /* 🌀 v15 프랙탈 — 잔향 지형과 동반출현 흐름은 한 번만 만든다 */
  var echoMap = echoField(stats.draws);
  var candidatesBySource = [];
  var fSum = { micro: 0, mid: 0, macro: 0 }, fCount = 0;
  /* 🛰️ v17 — 작은 태양계 10개 천체의 공전 배경파 (직전 회차 시점 위상) */
  var planetUse = opts.planets !== false;
  var planetMap = planetUse ? pairPlanetField(stats) : null;
  var planetLayer = planetMap ? planetMap.index : null;
  var pSum = 0, pCount = 0;

  for (var si = 0; si < sources.length && out.length < LOTTO_PICK; si++) {
    var w = sources[si];
    var best = null, second = null;
    var seenCands = [];
    for (var pi = 0; pi < pool.length; pi++) {
      var cand = pool[pi];
      if (cand === w) continue;          /* 자기 자신은 자기 짝이 될 수 없다 */
      if (taken[cand]) continue;         /* 앞선 짝·고정수가 이미 가져간 번호 */
      var r = pairResonance(w, cand, ph, PAIR_STEPS, PAIR_SPAN, { stats: stats, echo: echoMap, planet: planetLayer });
      scanned++;
      fSum.micro += r.fractal.micro; fSum.mid += r.fractal.mid; fSum.macro += r.fractal.macro; fCount++;
      if (r.planet != null) { pSum += r.planet; pCount++; }
      seenCands.push(r);
      if (!best || r.score > best.score) { second = best; best = r; }
      else if (!second || r.score > second.score) second = r;
    }
    /* 이 발신번호가 가장 세게 공명한 후보 4개 — AI 실시간 조율에 넘기는 후보군 */
    seenCands.sort(function (a, b) { return b.score - a.score; });
    candidatesBySource.push({
      from: w,
      candidates: seenCands.slice(0, 4).map(function (c) {
        return {
          to: c.n, pct: c.pct, score: Math.round(c.score * 10000) / 10000,
          layers: {
            micro: Math.round(c.fractal.micro * 1000) / 1000,
            mid: Math.round(c.fractal.mid * 1000) / 1000,
            macro: Math.round(c.fractal.macro * 1000) / 1000
          },
          fractalIndex: Math.round(c.fractalIndex * 1000) / 1000,
          planet: c.planet, hz: c.hz, harmonic: c.harmonic
        };
      })
    });
    if (!best) break;
    taken[best.n] = 1;
    out.push(best.n);
    energy[best.n] = best.score / (PAIR_CEILING || 1);
    pairs.push({
      from: w, to: best.n, pct: best.pct, score: best.score,
      margin: second ? Math.round((best.pct - second.pct) * 10) / 10 : 0,
      runnerUp: second ? second.n : 0,
      runnerPct: second ? second.pct : 0,
      planet: best.planet,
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
      steps: PAIR_STEPS, span: PAIR_SPAN, candidates: Math.max(0, pool.length - 1),
      scanned: scanned, locks: pairs.length,
      points: scanned * PAIR_STEPS
    },
    background: { galaxy: GALAXY_MHZ, earth: EARTH_SCHUMANN_HZ },
    phases: ph, energy: energy, positions: pairPositions(),
    candidatesBySource: candidatesBySource,
    /* 🛰️ v17 — 1:1 공명 뒤에 깔린 작은 태양계의 10개 천체와 그 공전 위상 */
    planets: {
      gain: PAIR_PLANET_GAIN, active: !!planetMap,
      epoch: planetMap ? planetMap.epoch : 0,
      energy: pCount ? Math.round((pSum / pCount) * 1000) / 1000 : 0,
      index: planetLayer,
      angles: planetMap ? planetMap.angles.map(function (a) {
        var turn = Math.PI * 2;
        return Math.round((((a % turn) + turn) % turn) * 1000) / 1000;
      }) : [],
      list: PLANET_FREQUENCIES.map(function (pl2) {
        return { id: pl2.id, name: pl2.name, emoji: pl2.emoji, hz: pl2.hz, color: pl2.color, kind: pl2.kind, moonOf: pl2.moonOf || null };
      })
    },
    fractal: {
      phi: PHI, goldenAngle: GOLDEN_ANGLE_DEG, weights: fractalWeights(),
      energies: {
        micro: fCount ? Math.round((fSum.micro / fCount) * 1000) / 1000 : 0,
        mid: fCount ? Math.round((fSum.mid / fCount) * 1000) / 1000 : 0,
        macro: fCount ? Math.round((fSum.macro / fCount) * 1000) / 1000 : 0
      },
      spec: fractalSpec()
    },
    fractalPhase: fractalPhase(seedText),
    fixed: sel.fixed, excluded: sel.excluded, seed: seed,
    note: "직전 " + lastNo + "회 당첨 " + sources.join("·") + " — 각 번호마다 자기 자신만 빼고 후보 " +
      Math.max(0, pool.length - 1) + "개(이월수 허용)를 " + PAIR_STEPS + "스텝으로 정밀 스캔해 가장 강하게 공명한 짝 " + pairs.length +
      "쌍을 락온했습니다" + (sel.fixed.length ? " (🔒 고정수 " + sel.fixed.length + "개가 먼저 자리를 잡음)" : "") +
      (planetMap
        ? " · 🛰️ 10행성 공전 배경파 " + Math.round(PAIR_PLANET_GAIN * 100) + "% 합산 (직전 " + lastNo + "회 시점 공전 위상)"
        : " · 🛰️ 10행성 공전 배경파 끔") +
      " · 🌀 프랙탈 대주기·중주기·미시(1:" + PHI.toFixed(3) + ":" + (PHI * PHI).toFixed(3) + ") 합산"
  };
}

/* ═══════════════ v21 ⚛️ 1:1 공명 — 최근 9회차 일괄 스캔 ═══════════════
   최신 9개 회차 각각에 대해 독립적으로 1:1 공명(발신 6 → 공명 짝 6)을 돌리고,
   9회차 전체의 빈도·누적 공명도 순위와 추천 조합을 집계한다.
   · 3D 무대·매칭 카드는 최신 회차(rounds[0])의 6쌍을 그대로 보여 준다. */
function pairRecentDraws(draws, count) {
  var list = draws && draws.length ? draws : ((typeof defaultStats === "function") ? defaultStats().draws : []);
  list = list || [];
  var want = Math.max(1, Number(count) || PAIR_ROUNDS);
  var out = [];
  for (var i = list.length - 1; i >= 0 && out.length < want; i--) {
    var d = list[i];
    if (d && d.nums && d.nums.length >= LOTTO_PICK) out.push(d);
  }
  return out;
}

/* 한 회차 스캔 — 직전 회차 1회차용 runPair 와 같은 규칙(자기 자신 금지·
   앞선 짝이 데려간 번호 제외·제외수/고정수 후보 제외)으로 6쌍을 락온하고,
   동시에 번호별 공명도 r_u(n) = max_{w∈u회 당첨번호, w≠n} score(w,n) 를 구한다.
   v22 — 한 번의 스캔으로 그리디 6쌍(직전 정밀짝 룰)과 룰(가중감쇠·최고공명)용
   번호별 공명도·회차 공명 상위(topRes)를 모두 얻는다. */
function pairRoundScan(draw, u) {
  var sources = cleanResultNumbers(draw.nums).slice(0, PAIR_SOURCES);
  var pool = u.pool;
  var res = zeros(46);
  var scanned = 0;
  var fSum = { micro: 0, mid: 0, macro: 0 }, fCount = 0, pSum = 0, pCount = 0;
  var scans = [];
  for (var si = 0; si < sources.length; si++) {
    var w = sources[si];
    var list = [];
    for (var pi = 0; pi < pool.length; pi++) {
      var cand = pool[pi];
      if (cand === w) continue;          /* 자기 자신은 자기 짝이 될 수 없다 */
      var r = pairResonance(w, cand, u.ph, PAIR_STEPS, PAIR_SPAN, { stats: u.stats, echo: u.echoMap, planet: u.planetLayer, wave: u.wave });
      scanned++;
      fSum.micro += r.fractal.micro; fSum.mid += r.fractal.mid; fSum.macro += r.fractal.macro; fCount++;
      if (r.planet != null) { pSum += r.planet; pCount++; }
      if (r.score > res[cand]) res[cand] = r.score;
      list.push(r);
    }
    scans.push({ from: w, list: list });
  }
  var taken = {}, pairs = [], out = [], energy = zeros(46), candidatesBySource = [];
  for (var si2 = 0; si2 < sources.length; si2++) {
    var sw = scans[si2];
    var best = null, second = null;
    var seenCands = [];
    for (var k = 0; k < sw.list.length; k++) {
      var c = sw.list[k];
      if (taken[c.n]) continue;
      seenCands.push(c);
      if (!best || c.score > best.score) { second = best; best = c; }
      else if (!second || c.score > second.score) second = c;
    }
    seenCands.sort(function (a, b) { return b.score - a.score; });
    candidatesBySource.push({
      from: sw.from,
      candidates: seenCands.slice(0, 2).map(function (c) {
        return {
          to: c.n, pct: c.pct, score: Math.round(c.score * 10000) / 10000,
          layers: {
            micro: Math.round(c.fractal.micro * 1000) / 1000,
            mid: Math.round(c.fractal.mid * 1000) / 1000,
            macro: Math.round(c.fractal.macro * 1000) / 1000
          },
          fractalIndex: Math.round(c.fractalIndex * 1000) / 1000,
          planet: c.planet, hz: c.hz, harmonic: c.harmonic
        };
      })
    });
    if (!best) break;
    taken[best.n] = 1;
    out.push(best.n);
    energy[best.n] = best.score / (PAIR_CEILING || 1);
    pairs.push({
      from: sw.from, to: best.n, pct: best.pct, score: best.score,
      margin: second ? Math.round((best.pct - second.pct) * 10) / 10 : 0,
      runnerUp: second ? second.n : 0,
      runnerPct: second ? second.pct : 0,
      planet: best.planet,
      hz: best.hz, harmonic: best.harmonic, chord: best.chord,
      srcHz: best.srcHz, srcHarmonic: best.srcHarmonic
    });
  }
  /* 이 회차 번호별 공명도 상위 — 회차 카드 칩·AI 위원회 표시용 */
  var topRes = [];
  for (var tn = LOTTO_MIN; tn <= LOTTO_MAX; tn++) {
    if (res[tn] > 0) topRes.push({ n: tn, pct: pairPercent(res[tn]), score: res[tn] });
  }
  topRes.sort(function (a, b) { return (b.score - a.score) || (a.n - b.n); });
  var topResOut = topRes.slice(0, 6).map(function (x) {
    return { n: x.n, pct: x.pct, score: Math.round(x.score * 10000) / 10000 };
  });
  return {
    round: Number(draw.no) || 0, roundDate: draw.date || "",
    sources: sources.slice(), pairs: pairs.slice(0, PAIR_SOURCES),
    numbers: uniqSorted(out).slice(0, LOTTO_PICK),
    resonance: res, topRes: topResOut,
    energy: energy, candidatesBySource: candidatesBySource,
    scan: {
      steps: PAIR_STEPS, span: PAIR_SPAN, candidates: Math.max(0, pool.length - 1),
      scanned: scanned, locks: pairs.length, points: scanned * PAIR_STEPS
    },
    fractalEnergies: {
      micro: fCount ? Math.round((fSum.micro / fCount) * 1000) / 1000 : 0,
      mid: fCount ? Math.round((fSum.mid / fCount) * 1000) / 1000 : 0,
      macro: fCount ? Math.round((fSum.macro / fCount) * 1000) / 1000 : 0
    },
    planetEnergy: pCount ? Math.round((pSum / pCount) * 1000) / 1000 : 0
  };
}

/* 선택한 룰로 번호별 점수·순위·추천 6개를 계산한다.
   rounds[0] 이 최신 회차, resonance[n] 은 그 회차 번호별 공명도 r_u(n). */
function pairRuleCompute(ruleId, rounds, sel) {
  var r = pairRuleInfo(ruleId);
  var fixed = (sel && sel.fixed) || [];
  var excluded = (sel && sel.excluded) || [];
  var inPool = {};
  for (var n0 = LOTTO_MIN; n0 <= LOTTO_MAX; n0++) {
    if (fixed.indexOf(n0) >= 0) continue;
    if (excluded.indexOf(n0) >= 0) continue;
    inPool[n0] = 1;
  }
  var list = rounds || [];
  var i, n, a;

  if (r.id === "top1") {
    /* 직전 정밀짝 — 추천은 최신 회차 그리디 락온 6쌍(기존 1:1 공명 발급),
       순위 칩은 9회차 그리디 짝 누적 빈도·누적 공명도(×회·%) */
    var latestNums = (list[0] && list[0].numbers) ? list[0].numbers.slice() : [];
    var agg = {};
    for (i = 0; i < list.length; i++) {
      var rd = list[i] || {};
      var ps = rd.pairs || [];
      for (var pi = 0; pi < ps.length; pi++) {
        var p = ps[pi];
        if (!inPool[p.to]) continue;
        var e = agg[p.to] || (agg[p.to] = { n: p.to, count: 0, sumPct: 0, rounds: [] });
        e.count++; e.sumPct += Number(p.pct) || 0; e.rounds.push(rd.round);
      }
    }
    var arr = [];
    for (var key in agg) if (Object.prototype.hasOwnProperty.call(agg, key)) arr.push(agg[key]);
    arr.sort(function (x, y) { return (y.count - x.count) || (y.sumPct - x.sumPct) || (x.n - y.n); });
    var maxSum = 1;
    for (i = 0; i < arr.length; i++) if (arr[i].sumPct > maxSum) maxSum = arr[i].sumPct;
    var ranking = arr.map(function (d) {
      return {
        n: d.n, count: d.count, rounds: d.rounds.slice(),
        sumPct: Math.round(d.sumPct * 10) / 10,
        avgPct: Math.round((d.sumPct / d.count) * 10) / 10,
        pct: Math.round((d.sumPct / maxSum) * 1000) / 10,
        score: Math.round(d.sumPct * 10) / 10
      };
    });
    var pickNums = [];
    for (i = 0; i < fixed.length; i++) pickNums.push(fixed[i]);
    for (i = 0; i < latestNums.length && pickNums.length < LOTTO_PICK; i++) {
      if (pickNums.indexOf(latestNums[i]) < 0 && excluded.indexOf(latestNums[i]) < 0) pickNums.push(latestNums[i]);
    }
    for (n = LOTTO_MIN; n <= LOTTO_MAX && pickNums.length < LOTTO_PICK; n++) {
      if (pickNums.indexOf(n) < 0 && excluded.indexOf(n) < 0) pickNums.push(n);
    }
    return {
      id: r.id, emoji: r.emoji, name: r.name, tag: r.tag, k: r.k, lambda: r.lambda,
      numbers: uniqSorted(pickNums).slice(0, LOTTO_PICK),
      ranking: ranking,
      top: ranking.slice(0, LOTTO_PICK).map(function (d) { return d.n; }),
      maxScore: Math.round(maxSum * 10) / 10
    };
  }

  /* decay9 · max3 — 번호별 공명도 r_u(n) 에 룰을 적용 */
  var kUse = Math.min(list.length, r.k);
  var score = zeros(46), count = zeros(46), roundsHit = {};
  for (n = LOTTO_MIN; n <= LOTTO_MAX; n++) {
    if (!inPool[n]) continue;
    var s = 0;
    if (r.id === "decay9") {
      for (a = 0; a < kUse; a++) {
        var rv = (list[a] && list[a].resonance) ? (Number(list[a].resonance[n]) || 0) : 0;
        s += Math.pow(r.lambda, a) * rv;
      }
    } else { /* max3 */
      for (a = 0; a < kUse; a++) {
        var rv2 = (list[a] && list[a].resonance) ? (Number(list[a].resonance[n]) || 0) : 0;
        if (rv2 > s) s = rv2;
      }
    }
    score[n] = s;
  }
  for (n = LOTTO_MIN; n <= LOTTO_MAX; n++) {
    if (!inPool[n]) continue;
    var cnt = 0, rds = [];
    for (a = 0; a < kUse; a++) {
      var top = (list[a] && list[a].topRes) || [];
      for (i = 0; i < top.length; i++) if (top[i].n === n) { cnt++; rds.push(list[a].round); break; }
    }
    count[n] = cnt; roundsHit[n] = rds;
  }
  var maxS = 0;
  for (n = LOTTO_MIN; n <= LOTTO_MAX; n++) if (score[n] > maxS) maxS = score[n];
  maxS = maxS || 1;
  var order = [];
  for (n = LOTTO_MIN; n <= LOTTO_MAX; n++) if (inPool[n]) order.push(n);
  order.sort(function (x, y) { return (score[y] - score[x]) || (x - y); });
  var ranking2 = order.map(function (nn) {
    return {
      n: nn, score: Math.round(score[nn] * 10000) / 10000,
      pct: Math.round((score[nn] / maxS) * 1000) / 10,
      rawPct: pairPercent(score[nn]),
      count: count[nn], rounds: (roundsHit[nn] || []).slice()
    };
  });
  var pick = fixed.slice();
  for (i = 0; i < ranking2.length && pick.length < LOTTO_PICK; i++) {
    if (pick.indexOf(ranking2[i].n) < 0) pick.push(ranking2[i].n);
  }
  for (n = LOTTO_MIN; n <= LOTTO_MAX && pick.length < LOTTO_PICK; n++) {
    if (pick.indexOf(n) < 0 && excluded.indexOf(n) < 0) pick.push(n);
  }
  return {
    id: r.id, emoji: r.emoji, name: r.name, tag: r.tag, k: r.k, lambda: r.lambda,
    numbers: uniqSorted(pick).slice(0, LOTTO_PICK),
    ranking: ranking2,
    top: ranking2.slice(0, LOTTO_PICK).map(function (d) { return d.n; }),
    maxScore: Math.round(maxS * 10000) / 10000
  };
}

/* v22 — 이미 계산해 둔 3룰 결과에서 선택한 룰의 추천 조합·순위를 즉시 반영한다 */
function applyPairRule(res, ruleId) {
  if (!res) return res;
  var r = pairRuleInfo(ruleId);
  var targets = (res.games && res.games.length) ? res.games : [res];
  for (var i = 0; i < targets.length; i++) {
    var g = targets[i];
    if (!g || !g.rules) continue;
    var pick = g.rules[r.id];
    if (!pick) continue;
    g.rule = r.id; g.ruleName = r.name; g.ruleTag = r.tag;
    g.ruleLabel = pairRuleDisplay(r.id); g.ruleDesc = r.desc; g.ruleEvidence = r.evidence || "";
    g.numbers = (pick.numbers || []).slice();
    g.recommended = (pick.numbers || []).slice();
    if (g.aggregate) {
      g.aggregate.ranking = (pick.ranking || []).slice();
      g.aggregate.top = (pick.top || []).slice();
      g.aggregate.recommended = (pick.numbers || []).slice();
      g.aggregate.rule = r.id; g.aggregate.ruleName = r.name;
    }
  }
  if (res.games) {
    res.rule = r.id; res.ruleName = r.name; res.ruleTag = r.tag;
    res.ruleLabel = pairRuleDisplay(r.id); res.ruleDesc = r.desc;
    var g0 = res.games[0];
    if (g0) { res.numbers = (g0.numbers || []).slice(); res.recommended = (g0.numbers || []).slice(); }
  }
  return res;
}

function runPairRounds(opts) {
  opts = opts || {};
  var sel = normalizeSelection(opts.fixed, opts.excluded);
  if (!sel.ok) return { ok: false, message: sel.message };
  var stats = opts.stats || defaultStats();
  var wantRounds = Math.min(PAIR_ROUNDS, Math.max(1, Number(opts.rounds) || PAIR_ROUNDS));
  var drawList = pairRecentDraws(stats && stats.draws ? stats.draws : null, wantRounds);
  if (!drawList.length) return { ok: false, message: "최근 당첨 회차가 없어 1:1 공명을 계산하지 못했습니다." };
  var seedText = opts.seed == null ? (Math.random() + "") : opts.seed;
  var seed = hashSeed(seedText);
  var ph = pairPhases(seedText);
  var i;
  var reserved = {};
  for (i = 0; i < sel.fixed.length; i++) reserved[sel.fixed[i]] = 1;
  var pool = [];
  for (var n = LOTTO_MIN; n <= LOTTO_MAX; n++) {
    if (sel.excluded.indexOf(n) >= 0) continue;
    if (reserved[n]) continue;
    pool.push(n);
  }
  var echoMap = echoField(stats.draws);
  var planetUse = opts.planets !== false;
  var planetMap = planetUse ? pairPlanetField(stats) : null;
  var planetLayer = planetMap ? planetMap.index : null;
  var wave = pairWaveCache(ph, PAIR_STEPS, PAIR_SPAN);
  var u = { stats: stats, ph: ph, echoMap: echoMap, planetLayer: planetLayer, wave: wave, pool: pool };

  var rounds = [], agg = {};
  var totalScanned = 0, totalPoints = 0, totalPairs = 0, pctSum = 0;
  for (var ri = 0; ri < drawList.length; ri++) {
    var rd = pairRoundScan(drawList[ri], u);
    rd.index = ri;
    rounds.push(rd);
    totalScanned += rd.scan.scanned; totalPoints += rd.scan.points; totalPairs += rd.pairs.length;
    for (var pi2 = 0; pi2 < rd.pairs.length; pi2++) {
      var pp = rd.pairs[pi2];
      pctSum += pp.pct;
      var a = agg[pp.to] || (agg[pp.to] = { n: pp.to, count: 0, sumPct: 0, sumScore: 0, rounds: [] });
      a.count++; a.sumPct += pp.pct; a.sumScore += pp.score || 0; a.rounds.push(rd.round);
    }
  }
  /* 9회차 그리디 짝 누적 빈도·공명도 순위 (참고용 — v21 집계 그대로) */
  var freqRanking = [];
  var maxFreqSum = 1;
  for (var key in agg) {
    if (!Object.prototype.hasOwnProperty.call(agg, key)) continue;
    var d = agg[key];
    if (d.sumPct > maxFreqSum) maxFreqSum = d.sumPct;
    freqRanking.push({
      n: d.n, count: d.count, rounds: d.rounds.slice(),
      sumPct: Math.round(d.sumPct * 10) / 10,
      avgPct: Math.round((d.sumPct / d.count) * 10) / 10,
      sumScore: Math.round(d.sumScore * 10000) / 10000
    });
  }
  freqRanking.sort(function (x, y) { return (y.count - x.count) || (y.sumPct - x.sumPct) || (x.n - y.n); });
  for (i = 0; i < freqRanking.length; i++) {
    freqRanking[i].pct = Math.round((freqRanking[i].sumPct / maxFreqSum) * 1000) / 10;
  }

  /* v22 — 3룰 각각의 추천 조합·공명 순위를 미리 계산해 결과에 실어 둔다 (룰 전환 즉시 반영) */
  var rules = {};
  for (var rr = 0; rr < PAIR_RULES.length; rr++) {
    rules[PAIR_RULES[rr].id] = pairRuleCompute(PAIR_RULES[rr].id, rounds, sel);
  }
  var ruleReq = pairRuleInfo(opts.rule || PAIR_RULE_DEFAULT);
  var chosen = rules[ruleReq.id];
  var numbers = chosen.numbers.slice();

  var latestR = rounds[0], earliestR = rounds[rounds.length - 1];
  return {
    ok: true, mode: "pair", numbers: numbers, recommended: numbers.slice(),
    rule: ruleReq.id, ruleName: ruleReq.name, ruleTag: ruleReq.tag,
    ruleLabel: pairRuleDisplay(ruleReq.id), ruleDesc: ruleReq.desc, ruleEvidence: ruleReq.evidence || "",
    rules: rules,
    sources: latestR.sources.slice(), pairs: latestR.pairs.slice(),
    round: latestR.round, roundDate: latestR.roundDate,
    rounds: rounds, roundCount: rounds.length,
    aggregate: {
      rounds: rounds.length, latest: latestR.round, earliest: earliestR.round,
      totalPairs: totalPairs, totalScanned: totalScanned, totalPoints: totalPoints,
      avgPct: totalPairs ? Math.round((pctSum / totalPairs) * 10) / 10 : 0,
      ranking: chosen.ranking.slice(), top: chosen.top.slice(),
      recommended: numbers.slice(),
      rule: ruleReq.id, ruleName: ruleReq.name,
      freqRanking: freqRanking.slice()
    },
    steps: PAIR_STEPS, span: PAIR_SPAN, minSteps: PAIR_MIN_STEPS,
    scan: latestR.scan,
    background: { galaxy: GALAXY_MHZ, earth: EARTH_SCHUMANN_HZ },
    phases: ph, energy: latestR.energy, positions: pairPositions(),
    candidatesBySource: latestR.candidatesBySource,
    planets: {
      gain: PAIR_PLANET_GAIN, active: !!planetMap,
      epoch: planetMap ? planetMap.epoch : 0,
      energy: latestR.planetEnergy,
      index: planetLayer,
      angles: planetMap ? planetMap.angles.map(function (a) {
        var turn = Math.PI * 2;
        return Math.round((((a % turn) + turn) % turn) * 1000) / 1000;
      }) : [],
      list: PLANET_FREQUENCIES.map(function (pl2) {
        return { id: pl2.id, name: pl2.name, emoji: pl2.emoji, hz: pl2.hz, color: pl2.color, kind: pl2.kind, moonOf: pl2.moonOf || null };
      })
    },
    fractal: {
      phi: PHI, goldenAngle: GOLDEN_ANGLE_DEG, weights: fractalWeights(),
      energies: latestR.fractalEnergies, spec: fractalSpec()
    },
    fractalPhase: fractalPhase(seedText),
    fixed: sel.fixed, excluded: sel.excluded, seed: seed,
    note: "최근 " + rounds.length + "회차(" + earliestR.round + "~" + latestR.round + "회) 당첨번호 6개씩을 " +
      PAIR_STEPS + "스텝 정밀 스캔해 회차마다 6쌍(총 " + totalPairs + "쌍)을 락온하고, " +
      "룰 " + pairRuleDisplay(ruleReq.id) + " 기준 추천 조합 " + numbers.join("·") + "을 골랐습니다" +
      (sel.fixed.length ? " (🔒 고정수 " + sel.fixed.length + "개 포함)" : "") +
      (planetMap ? " · 🛰️ 10행성 공전 배경파 " + Math.round(PAIR_PLANET_GAIN * 100) + "% 합산" : " · 🛰️ 10행성 공전 배경파 끔")
  };
}

/* 9회차 결과를 AI 위원회·요약용으로 추린다 (스냅숏·화면·위원회 공통 모양).
   v22 — ruleId 를 주면 그 룰 기준의 추천 조합·공명 순위로 요약한다(없으면 현재 룰). */
function pairNineSummary(game, ruleId) {
  var src = game || {};
  if (!src.rounds && src.games && src.games[0]) src = src.games[0];
  var rounds = (src.rounds || []).map(function (rd) {
    rd = rd || {};
    return {
      round: Number(rd.round) || 0, roundDate: String(rd.roundDate || ""),
      sources: (rd.sources || []).slice(),
      numbers: (rd.numbers || []).slice(),
      pairs: (rd.pairs || []).map(function (p) {
        return { from: Number(p.from) || 0, to: Number(p.to) || 0, pct: Number(p.pct) || 0 };
      }),
      topRes: (rd.topRes || []).map(function (x) {
        return { n: Number(x.n) || 0, pct: Number(x.pct) || 0, score: Number(x.score) || 0 };
      }),
      scan: rd.scan ? { steps: Number(rd.scan.steps) || PAIR_STEPS, candidates: Number(rd.scan.candidates) || 0, scanned: Number(rd.scan.scanned) || 0 } : null
    };
  });
  var agg = (src.aggregate && typeof src.aggregate === "object") ? src.aggregate : {};
  var rule = pairRuleInfo(ruleId || src.rule || (agg.rule) || PAIR_RULE_DEFAULT);
  var chosen = (src.rules && src.rules[rule.id]) ? src.rules[rule.id] : null;
  var mapRank = function (list) {
    return (list || []).map(function (d) {
      d = d || {};
      return {
        n: Number(d.n) || 0, count: Number(d.count) || 0,
        sumPct: Number(d.sumPct) || 0, avgPct: Number(d.avgPct) || 0,
        pct: d.pct != null ? Number(d.pct) : 0,
        score: Number(d.score) || 0,
        rawPct: d.rawPct != null ? Number(d.rawPct) : 0,
        rounds: (d.rounds || []).slice()
      };
    });
  };
  var freqRanking = mapRank(agg.freqRanking || (rule.id === "top1" ? (chosen ? null : agg.ranking) : null));
  var ranking = mapRank(chosen ? chosen.ranking : agg.ranking);
  var totalPairs = 0, pctSum = 0;
  rounds.forEach(function (rd) {
    rd.pairs.forEach(function (p) { totalPairs++; pctSum += p.pct; });
  });
  if (!ranking.length && rounds.length) {
    var ag2 = {};
    rounds.forEach(function (rd) {
      rd.pairs.forEach(function (p) {
        var a = ag2[p.to] || (ag2[p.to] = { n: p.to, count: 0, sumPct: 0, rounds: [] });
        a.count++; a.sumPct += p.pct; a.rounds.push(rd.round);
      });
    });
    for (var k in ag2) if (Object.prototype.hasOwnProperty.call(ag2, k)) {
      var d2 = ag2[k];
      ranking.push({ n: d2.n, count: d2.count, sumPct: Math.round(d2.sumPct * 10) / 10, avgPct: Math.round((d2.sumPct / d2.count) * 10) / 10, pct: 0, score: 0, rounds: d2.rounds });
    }
    ranking.sort(function (a, b) { return (b.count - a.count) || (b.sumPct - a.sumPct) || (a.n - b.n); });
  }
  if (!freqRanking.length) freqRanking = ranking.slice();
  var latest = rounds.length ? rounds[0].round : (Number(src.round) || 0);
  var earliest = rounds.length ? rounds[rounds.length - 1].round : latest;
  var recommended = ((chosen && chosen.numbers) || agg.recommended || src.recommended || src.numbers || []).slice(0, LOTTO_PICK);
  var topNumbers = ((chosen && chosen.top) || ranking.slice(0, LOTTO_PICK).map(function (d) { return d.n; })).slice(0, LOTTO_PICK);
  var avgPct = agg.avgPct != null ? Number(agg.avgPct) : (totalPairs ? Math.round((pctSum / totalPairs) * 10) / 10 : 0);
  return {
    ok: rounds.length > 0, count: rounds.length,
    latest: latest, earliest: earliest, span: rounds.length ? (earliest + "~" + latest) : "",
    totalPairs: totalPairs, avgPct: avgPct,
    rule: rule.id, ruleName: rule.name, ruleTag: rule.tag,
    ruleLabel: pairRuleDisplay(rule.id), ruleDesc: rule.desc,
    rounds: rounds, ranking: ranking, freqRanking: freqRanking,
    topNumbers: topNumbers,
    recommended: recommended
  };
}

function pairNineCommitteeLines(data) {
  if (!data || !data.rounds || !data.rounds.length) return [];
  var L = [];
  L.push("최근 " + data.count + "회차 1:1 공명 조합 [" + (data.ruleLabel || data.ruleName || "") + "] (" + data.earliest + "~" + data.latest + "회 · 회차마다 발신 6개의 공명 짝 6쌍):");
  for (var i = 0; i < data.rounds.length; i++) {
    var rd = data.rounds[i];
    L.push("  " + rd.round + "회 당첨 " + (rd.sources || []).map(pad2).join("·") +
      " → 공명 조합 " + (rd.numbers || []).map(pad2).join("·") + " [" +
      (rd.pairs || []).map(function (p) { return pad2(p.from) + "→" + pad2(p.to) + " " + Number(p.pct || 0).toFixed(1) + "%"; }).join(", ") + "]");
  }
  L.push("9회차 누적 최다 공명 번호: " + (data.ranking || []).slice(0, 8).map(function (d) {
    return pad2(d.n) + "(" + (d.count ? d.count + "회·" : "") + (d.pct != null ? d.pct : d.sumPct) + "%)";
  }).join(", "));
  L.push("9회차 평균 공명도 " + data.avgPct + "% · " + (data.ruleLabel || "") + " 추천 조합 " + (data.recommended || []).map(pad2).join("·"));
  return L;
}

/* ═══════════════ v23 🌌 최근 33회차 · AI 3인 1조합 ═══════════════
   규봉님: "1대1공명이아닌 최근 33개번호조합으로 다중우주관점과 확률높은것으로 각기번호하나씩 뽑게 해주세요"
   → "네 조합이 너무 많은데 서로 조합하여 3명의 AI가 하나씩만 내어놓게 해주세요"
   · 입력: 최근 33회차 실제 당첨번호 조합 33세트 (recentDrawsSummary)
   · 관점: 다중우주 480우주 수렴 + 최근 33회차 확률 상위를 저마다 다른 비율로 결합한 AI 3인
     🌌 다중우주 결합파(70:30) · ⚖️ 균형 결합파(50:50) · 📊 확률 결합파(30:70)
   · 출력: 3명이 각각 딱 1조합(6개) + 이유 한 줄, 2명 이상 겹친 공통 번호
   · 키가 있으면 실제 AI 호출(runRecent33AI), 없으면 내장 엔진이 같은 관점으로 계산 */
var RECENT33_WINDOW = 33;
var RECENT33_UNIVERSES = 480;
var RECENT33_KEY = "lotto_recent33_v1";
var RECENT33_PERSPECTIVES = [
  { id: "mv70", emoji: "🌌", name: "다중우주 결합파", tag: "480우주 수렴 70% + 33회 확률 30%", mv: 0.7, prob: 0.3,
    brief: "평행우주 480개가 수렴한 분포를 중심에 두고 최근 33회차 출현 확률 상위로 보정한다." },
  { id: "mix50", emoji: "⚖️", name: "균형 결합파", tag: "480우주 수렴 50% + 33회 확률 50%", mv: 0.5, prob: 0.5,
    brief: "다중우주 480우주 수렴과 최근 33회차 확률 상위를 반반 결합한다." },
  { id: "prob70", emoji: "📊", name: "확률 결합파", tag: "480우주 수렴 30% + 33회 확률 70%", mv: 0.3, prob: 0.7,
    brief: "최근 33회차 출현 빈도·확률·연속 흐름 상위를 중심에 두고 480우주 수렴으로 보정한다." }
];
function recent33PerspectiveInfo(id) {
  for (var _rp = 0; _rp < RECENT33_PERSPECTIVES.length; _rp++) {
    if (RECENT33_PERSPECTIVES[_rp].id === id) return RECENT33_PERSPECTIVES[_rp];
  }
  return RECENT33_PERSPECTIVES[0];
}

/* ═══════════════ v26 — ⚙️ AI 설정 슬롯 성향 반영 · 🔀 위원 분산(겹침 ≤ 2) ═══════════════
   규봉님: ① "AI 위원회 탭에서 AI 설정 슬롯의 성향 그대로 반영"
   → 슬롯의 성향(slot.perspective: 📊 정통 통계파 · 🌪️ 이변·역발상파 · ⚡ 직감·흐름파 ·
     ⚖️ 균형·황금비파 · 🌌 다중우주파)을 카드 제목·이모지·태그·프롬프트 관점·내장 엔진 가중치에
     그대로 반영한다. 키가 없는 빈 슬롯(체험·내장 대체)만 아래 기본 3관점(RECENT33_PERSPECTIVES)으로 채운다.
   ② "위원 3명 간 겹치는 번호 최대 2개 이하 분산"
   → 기본 ON 분산 토글(lotto_diversity_guard_v1) · 프롬프트 다양성 가이드 · 내장 엔진 페널티 ·
     recent33Finalize 후처리(고정수 유지, 쌍별 겹침이 2개를 넘으면 점수/확률 순 비중복 후보로 교체).
     고정수가 3개 이상이면 겹침이 불가피하므로 「고정수 + 2」까지 완화하고 카드에 안내한다. */
var RECENT33_SLOT_VIEWS = {
  stat: { mv: 0.3, prob: 0.7, engine: "stat",
    recent33: "최근 33회차 출현빈도·최근 흐름·미출현 간격(정통 통계)을 중심에 두고 480우주 수렴으로 보정한다." },
  contrarian: { mv: 0.3, prob: 0.7, engine: "contrarian",
    recent33: "최근 33회차에서 드물게 나온 차가운 번호(긴 미출현 간격·낮은 빈도)와 480우주가 덜 지목한 번호에 승부를 건다." },
  flow: { mv: 0.3, prob: 0.7, engine: "flow",
    recent33: "최근 연속 출현(스트릭)·이월(최신 회차 당첨번호)·최근 10회 기세와 33회차 동반출현 흐름을 따라간다." },
  balance: { mv: 0.5, prob: 0.5, engine: "balance",
    recent33: "480우주 수렴과 33회차 확률을 반반 결합하고 합계·홀짝·저고·구간을 황금비로 고르게 배분한다." },
  multiverse: { mv: 0.7, prob: 0.3, engine: "multiverse",
    recent33: "480우주 수렴 분포를 중심에 두고 최근 33회차 확률 상위로 보정한다." }
};
var RECENT33_LEGACY_ENGINE = { mv70: "multiverse", mix50: "balance", prob70: "stat" };
var RECENT33_DIVERSITY = {
  maxOverlap: 2, defaultOn: true, key: "lotto_diversity_guard_v1",
  note: "위원 3명의 번호가 서로 겹치지 않게 나눠 뽑습니다 — 쌍별 겹침 최대 2개 · 고정수가 3개 이상이면 고정수+2로 완화"
};

/* 관점 id → 화면·프롬프트·엔진이 함께 쓰는 뷰. 슬롯 성향(5종)이 있으면 그대로, 없으면 기본 3관점. */
function recent33ViewOf(perspectiveId) {
  var id = String(perspectiveId || "");
  var sv = RECENT33_SLOT_VIEWS[id];
  var ps = PERSPECTIVE_BY_ID[id];
  if (sv && ps) {
    return {
      id: id, source: "slot", emoji: ps.emoji, name: ps.name, tag: ps.tag, brief: ps.brief,
      recent33: sv.recent33, mv: sv.mv, prob: sv.prob, engine: sv.engine
    };
  }
  for (var i = 0; i < RECENT33_PERSPECTIVES.length; i++) {
    var lp = RECENT33_PERSPECTIVES[i];
    if (lp.id === id) {
      return {
        id: lp.id, source: "default", emoji: lp.emoji, name: lp.name, tag: lp.tag, brief: lp.brief,
        recent33: lp.brief, mv: lp.mv, prob: lp.prob, engine: RECENT33_LEGACY_ENGINE[lp.id] || "stat"
      };
    }
  }
  var p0 = RECENT33_PERSPECTIVES[0];
  return {
    id: p0.id, source: "default", emoji: p0.emoji, name: p0.name, tag: p0.tag, brief: p0.brief,
    recent33: p0.brief, mv: p0.mv, prob: p0.prob, engine: RECENT33_LEGACY_ENGINE[p0.id] || "multiverse"
  };
}

function loadDiversityGuard() {
  var v = storeGet(RECENT33_DIVERSITY.key, null);
  if (v === false) return false;
  if (v && typeof v === "object" && v.on === false) return false;
  return RECENT33_DIVERSITY.defaultOn; /* 기본 ON */
}

function saveDiversityGuard(on) {
  var v = !!on;
  storeSet(RECENT33_DIVERSITY.key, { on: v });
  return v;
}

/* 쌍별 겹침 통계 — 위원 i < j 짝마다 몇 개가 겹치는지와 최대 겹침 */
function recent33OverlapStats(members) {
  var list = members || [], pairs = [], max = 0, i, j, k;
  for (i = 0; i < list.length; i++) {
    var a = cleanResultNumbers((list[i] && list[i].numbers) || []);
    for (j = i + 1; j < list.length; j++) {
      var b = cleanResultNumbers((list[j] && list[j].numbers) || []);
      var shared = [];
      for (k = 0; k < a.length; k++) if (b.indexOf(a[k]) >= 0) shared.push(a[k]);
      pairs.push({ a: Number(list[i].index) || (i + 1), b: Number(list[j].index) || (j + 1), overlap: shared.length, numbers: shared });
      if (shared.length > max) max = shared.length;
    }
  }
  return { maxOverlap: max, pairs: pairs };
}

/* 최근 N회차(기본 33) 실제 당첨번호 조합 정리 — 회차별 6개, 번호별 출현 빈도·확률,
   이월(연속 출현)·미출현 간격·연속 흐름까지 한 번에 담는다. 최신 회차가 draws[0]. */
function recentDrawsSummary(stats, n) {
  var s = stats || defaultStats();
  var win = Math.max(1, Math.floor(Number(n) || RECENT33_WINDOW));
  var all = ((s && s.draws) || []).filter(function (d) { return d && d.nums && d.nums.length >= LOTTO_PICK; });
  var picked = all.slice(Math.max(0, all.length - win));
  var count = picked.length;
  var rounds = [], i, j, x;
  for (i = 0; i < count; i++) {
    var d0 = picked[i];
    rounds.push({
      round: Number(d0.no) || 0, date: String(d0.date || ""),
      numbers: cleanResultNumbers(d0.nums), bonus: Number(d0.bonus) || 0
    });
  }
  var counts = zeros(46), recent10 = zeros(46), lastIdx = zeros(46), streak = zeros(46), carryCount = zeros(46);
  for (x = 0; x <= 45; x++) lastIdx[x] = -1;
  for (i = 0; i < count; i++) {
    var nums = rounds[i].numbers;
    for (j = 0; j < nums.length; j++) {
      x = nums[j];
      counts[x]++;
      lastIdx[x] = i;
      if (i >= count - 10) recent10[x]++;
    }
    if (i > 0) {
      var prev = rounds[i - 1].numbers;
      for (j = 0; j < nums.length; j++) if (prev.indexOf(nums[j]) >= 0) carryCount[nums[j]]++;
    }
  }
  for (x = 1; x <= 45; x++) {
    var st = 0;
    for (i = count - 1; i >= 0; i--) {
      if (rounds[i].numbers.indexOf(x) >= 0) st++; else break;
    }
    streak[x] = st;
  }
  var latestNumbers = count ? rounds[count - 1].numbers.slice() : [];
  var totalAppear = count * LOTTO_PICK;
  var maxCount = 1;
  for (x = 1; x <= 45; x++) if (counts[x] > maxCount) maxCount = counts[x];
  var ranking = [];
  for (x = 1; x <= 45; x++) {
    var gap = lastIdx[x] < 0 ? count : (count - 1 - lastIdx[x]);
    ranking.push({
      n: x, count: counts[x],
      probPct: count ? Math.round((counts[x] / count) * 1000) / 10 : 0,
      sharePct: totalAppear ? Math.round((counts[x] / totalAppear) * 1000) / 10 : 0,
      pct: Math.round((counts[x] / maxCount) * 1000) / 10,
      gap: gap,
      lastRound: lastIdx[x] >= 0 ? rounds[lastIdx[x]].round : 0,
      streak: streak[x], carry: carryCount[x], recent10: recent10[x],
      carriedLatest: latestNumbers.indexOf(x) >= 0
    });
  }
  ranking.sort(function (a, b) { return (b.count - a.count) || (b.streak - a.streak) || (a.gap - b.gap) || (a.n - b.n); });
  for (i = 0; i < ranking.length; i++) ranking[i].rank = i + 1;
  var missedNumbers = [], carryNumbers = [];
  for (x = 1; x <= 45; x++) {
    if (!counts[x]) missedNumbers.push(x);
    if (carryCount[x] > 0) carryNumbers.push({ n: x, count: carryCount[x] });
  }
  carryNumbers.sort(function (a, b) { return b.count - a.count || a.n - b.n; });
  var earliest = count ? rounds[0].round : 0;
  var latest = count ? rounds[count - 1].round : 0;
  return {
    ok: count > 0, window: win, count: count, earliest: earliest, latest: latest,
    span: count ? (earliest + "~" + latest) : "",
    draws: rounds.slice().reverse(), rounds: rounds,
    counts: counts, totalAppear: totalAppear,
    avgCount: Math.round((totalAppear / 45) * 10) / 10,
    ranking: ranking,
    top: count ? ranking.slice(0, LOTTO_PICK).map(function (d) { return d.n; }) : [],
    hot: count ? ranking.slice(0, 10) : [],
    latestNumbers: latestNumbers, carryNumbers: carryNumbers, missedNumbers: missedNumbers
  };
}

/* 최근 33회차 확률 점수(prob)와 480우주 수렴 점수(mv) — 3명이 같은 입력 위에서
   자기 결합 비중으로 하나씩 고른다. */
function recent33ScoreParts(summary, sel, rng) {
  var pool = candidatesFor(sel || { fixed: [], excluded: [] });
  var fixed = (sel && sel.fixed) || [];
  var lookup = {}, i, n;
  for (i = 0; i < summary.ranking.length; i++) lookup[summary.ranking[i].n] = summary.ranking[i];
  var maxCount = 1, maxRecent = 1, maxStreak = 1;
  for (i = 0; i < pool.length; i++) {
    n = pool[i];
    var d0 = lookup[n] || { count: 0, recent10: 0, streak: 0, gap: summary.count };
    if (d0.count > maxCount) maxCount = d0.count;
    if (d0.recent10 > maxRecent) maxRecent = d0.recent10;
    if (d0.streak > maxStreak) maxStreak = d0.streak;
  }
  var prob = zeros(46), maxProb = 0;
  for (i = 0; i < pool.length; i++) {
    n = pool[i];
    var d = lookup[n] || { count: 0, recent10: 0, streak: 0, gap: summary.count, carriedLatest: false };
    var f = d.count / maxCount;
    var rc = d.recent10 / maxRecent;
    var st = d.streak / maxStreak;
    var cool = summary.count ? Math.max(0, 1 - d.gap / summary.count) : 0;
    var sc = 0.52 * f + 0.18 * rc + 0.16 * st + 0.08 * (d.carriedLatest ? 1 : 0) + 0.06 * cool;
    prob[n] = sc;
    if (sc > maxProb) maxProb = sc;
  }
  maxProb = maxProb || 1;
  for (i = 0; i < pool.length; i++) prob[pool[i]] = Math.round((prob[pool[i]] / maxProb) * 10000) / 10000;
  /* 다중우주: 최근 33회차 확률 가중 위에서 480우주를 굴려 수렴한 분포 */
  var w0 = zeros(46);
  for (i = 0; i < pool.length; i++) w0[pool[i]] = 0.12 + prob[pool[i]];
  var un = universeRound(pool, w0, RECENT33_UNIVERSES, rng, fixed);
  var hits = un.hits, maxHits = 1;
  for (i = 0; i < pool.length; i++) if (hits[pool[i]] > maxHits) maxHits = hits[pool[i]];
  var mv = zeros(46);
  for (i = 0; i < pool.length; i++) mv[pool[i]] = Math.round((hits[pool[i]] / maxHits) * 10000) / 10000;
  return { pool: pool, prob: prob, mv: mv, hits: hits, maxHits: maxHits, universes: RECENT33_UNIVERSES };
}

/* v26 — 관점(슬롯 성향 5종·기본 3관점)별 결합 점수. mv/prob 비중은 뷰에서 가져오고,
   ⚡ 흐름파는 연속·이월·동반출현을, 🌪️ 이변·역발상파는 차가운 번호(낮은 확률·긴 간격·낮은 mv)를
   강조해 내장 엔진의 가중치가 관점마다 실제로 달라진다. */
function recent33Blend(member, parts, summary) {
  var view = recent33ViewOf(member && member.perspective != null ? member.perspective : member);
  var blend = zeros(46);
  var pool = parts.pool, i, n;
  var lookup = null, maxGap = 1, maxStreak = 1, comp = zeros(46), maxComp = 1;
  if (summary && summary.ranking) {
    lookup = {};
    for (i = 0; i < summary.ranking.length; i++) {
      var d = summary.ranking[i];
      lookup[d.n] = d;
      if (d.gap > maxGap) maxGap = d.gap;
      if (d.streak > maxStreak) maxStreak = d.streak;
    }
  }
  if (view.engine === "flow" && summary && summary.rounds && summary.latestNumbers && summary.latestNumbers.length) {
    for (i = 0; i < summary.rounds.length; i++) {
      var nums = summary.rounds[i].numbers || [];
      var withLatest = false;
      for (var j = 0; j < summary.latestNumbers.length; j++) if (nums.indexOf(summary.latestNumbers[j]) >= 0) { withLatest = true; break; }
      if (!withLatest) continue;
      for (var q = 0; q < nums.length; q++) comp[nums[q]]++;
    }
    for (i = 0; i < pool.length; i++) if (comp[pool[i]] > maxComp) maxComp = comp[pool[i]];
  }
  var maxOut = 0;
  for (i = 0; i < pool.length; i++) {
    n = pool[i];
    var base = view.mv * parts.mv[n] + view.prob * parts.prob[n];
    var dd = lookup ? (lookup[n] || { count: 0, gap: (summary && summary.count) || 0, streak: 0, recent10: 0, carriedLatest: false }) : null;
    var val;
    if (view.engine === "contrarian" && dd) {
      val = 0.5 * (1 - parts.prob[n]) + 0.3 * (dd.gap / maxGap) + 0.2 * (1 - parts.mv[n]);
    } else if (view.engine === "flow" && dd) {
      val = 0.4 * base + 0.2 * (dd.streak / maxStreak) + 0.12 * (dd.carriedLatest ? 1 : 0) + 0.18 * (comp[n] / maxComp) + 0.1 * parts.prob[n];
    } else {
      val = base;
    }
    blend[n] = val;
    if (val > maxOut) maxOut = val;
  }
  if (maxOut > 0) for (i = 0; i < pool.length; i++) blend[pool[i]] = Math.round((blend[pool[i]] / maxOut) * 10000) / 10000;
  return blend;
}

/* 관점별 고유 상위 후보 — 프롬프트의 「네 관점 고유 후보」와 분산 교체 후보 순서에 쓴다 */
function recent33PerspectiveTop(member, summary, parts, k) {
  var blend = recent33Blend(member, parts, summary);
  var arr = parts.pool.slice().sort(function (a, b) {
    return ((blend[b] || 0) - (blend[a] || 0)) || ((parts.prob[b] || 0) - (parts.prob[a] || 0)) || (a - b);
  });
  return arr.slice(0, Math.max(1, Math.floor(Number(k) || 8)));
}

/* ⚖️ 균형·황금비파 내장 엔진 — 합계 138·홀짝 3:3·저고 3:3·구간/끝수 분산이 가장 좋은 조합을 고른다 */
function recent33BalanceScore(set) {
  var f = patternFeatures(set);
  var dec = zeros(6), decMax = 0, ends = zeros(10), endDup = 0, i;
  for (i = 0; i < f.numbers.length; i++) {
    var n = f.numbers[i];
    dec[decadeIndex(n)]++;
    ends[n % 10]++;
  }
  for (i = 0; i < 6; i++) if (dec[i] > decMax) decMax = dec[i];
  for (i = 0; i < 10; i++) if (ends[i] > 1) endDup += ends[i] - 1;
  return -0.8 * Math.abs(f.sum - 138) - 8 * Math.abs(f.odd - 3) - 6 * Math.abs(f.low - 3) - 3 * Math.max(0, decMax - 2) - 2 * endDup;
}

/* 내장 엔진 한 명의 선택 — 슬롯 성향(뷰)에 따른 가중치로 6개(고정수 포함·제외수 제외).
   prior(앞선 위원들의 번호 배열)가 있으면 이미 뽑힌 번호에 페널티를 줘 겹침을 줄인다. */
function recent33LocalPick(member, summary, sel, seedText, parts, prior) {
  var rng = makeRng(hashSeed("recent33|" + member.perspective + "|" + (summary.latest || 0) + "|" + (summary.count || 0) + "|" + (seedText == null ? "" : seedText)));
  var p = parts || recent33ScoreParts(summary, sel, makeRng(hashSeed("recent33|" + summary.latest + "|" + summary.count + "|rng")));
  var view = recent33ViewOf(member && member.perspective);
  var blend = recent33Blend(member, p, summary);
  var pool = p.pool;
  var fixed = (sel && sel.fixed) || [];
  var excluded = (sel && sel.excluded) || [];
  var usedBefore = zeros(46);
  if (prior) {
    for (var q = 0; q < prior.length; q++) {
      var pr = prior[q] || [];
      for (var w = 0; w < pr.length; w++) usedBefore[pr[w]]++;
    }
  }
  var maxB = 1, i;
  for (i = 0; i < pool.length; i++) if (blend[pool[i]] > maxB) maxB = blend[pool[i]];
  var weights = zeros(46);
  for (i = 0; i < pool.length; i++) {
    var v = blend[pool[i]] / maxB;
    var pen = usedBefore[pool[i]] ? Math.pow(0.18, usedBefore[pool[i]]) : 1;
    weights[pool[i]] = 0.02 + Math.pow(v, 3) * (0.75 + 0.5 * rng()) * pen;
  }
  var set;
  if (view.engine === "balance") {
    var bestSet = null, bestScore = -1e9;
    for (var tb = 0; tb < 120; tb++) {
      var cand = pickWeighted(pool, weights, LOTTO_PICK, rng, fixed);
      if (cand.length !== LOTTO_PICK) continue;
      var sc = recent33BalanceScore(cand);
      if (sc > bestScore) { bestScore = sc; bestSet = cand; }
    }
    set = bestSet || pickWeighted(pool, weights, LOTTO_PICK, rng, fixed);
  } else {
    set = pickWeighted(pool, weights, LOTTO_PICK, rng, fixed);
  }
  var guard = 0;
  while (set.length < LOTTO_PICK && guard++ < 500) {
    var c = pool[Math.floor(rng() * pool.length)];
    if (set.indexOf(c) < 0) set.push(c);
  }
  return { numbers: sanitizeCommitteeNumbers(set, fixed, excluded), blend: blend, parts: p, view: view };
}

function recent33LocalReason(member, numbers, summary, blend) {
  var view = recent33ViewOf(member && member.perspective != null ? member.perspective : member);
  var lookup = {};
  for (var i = 0; i < summary.ranking.length; i++) lookup[summary.ranking[i].n] = summary.ranking[i];
  var top = numbers.slice().sort(function (a, b) { return ((blend && blend[b]) || 0) - ((blend && blend[a]) || 0) || a - b; })[0];
  var d = lookup[top] || { count: 0, probPct: 0, gap: 0, streak: 0 };
  if (view.engine === "contrarian") {
    return "33회차 차가운 번호·낮은 확률 역발상 — " + pad2(top) + "번(" + (d.gap ? d.gap + "회째 미출현" : "최신 출현") + ")";
  }
  if (view.engine === "flow") {
    return "최근 기세·연속·이월·동반출현 — " + pad2(top) + "번(" + (d.streak > 1 ? d.streak + "연속" : d.count + "회") + ")";
  }
  if (view.engine === "balance") {
    var f = patternFeatures(numbers);
    return "480우주·33회차 반반 결합 — 합 " + f.sum + "·홀짝 " + f.odd + ":" + f.even + "·저고 " + f.low + ":" + f.high + " 황금비 — " + pad2(top) + "번 축";
  }
  if (view.engine === "multiverse") return "480우주 수렴 중심·33회차 확률 보정 — " + pad2(top) + "번 축";
  return "33회차 확률 상위 " + pad2(top) + "번(" + d.count + "회) 중심, 480우주 보정";
}

/* 최근 33회차 AI 프롬프트 — 1:1 공명이 아닌 실제 당첨번호 33세트가 핵심 입력이고,
   v26: AI 설정 슬롯의 성향(slot.perspective)과 분산 가이드를 그대로 싣는다. */
function recent33MemberPrompt(member, ctx) {
  var sum = ctx.summary;
  var view = recent33ViewOf(member && member.perspective != null ? member.perspective : member);
  var lines = [];
  lines.push("너는 로또 6/45 '최근 33회차 AI' " + member.index + "번 위원 — " + view.emoji + " " + view.name + "다.");
  lines.push("관점: " + view.brief + (view.source === "slot" ? " [" + view.emoji + " " + view.name + " · " + view.tag + "] 최근 33회차 적용: " + view.recent33 : "") +
    " 결합 비중은 다중우주(480우주 수렴) " + Math.round(view.mv * 100) + "% + 최근 33회차 확률 상위 " + Math.round(view.prob * 100) + "% 다.");
  lines.push("");
  lines.push("핵심 입력 — 최근 " + sum.count + "회차(" + sum.earliest + "~" + sum.latest + "회) 실제 당첨번호 조합 " + sum.count + "세트 (최신 회차부터):");
  for (var i = 0; i < sum.draws.length; i++) {
    var d = sum.draws[i];
    lines.push("  " + d.round + "회 당첨번호 " + d.numbers.map(pad2).join("·"));
  }
  lines.push("");
  lines.push("최근 " + sum.count + "회차 번호별 출현 빈도·확률·미출현 간격 (상위 15번): " + sum.ranking.slice(0, 15).map(function (x) {
    return pad2(x.n) + " " + x.count + "회(" + x.probPct + "%·" + (x.gap ? x.gap + "회 쉼" : "최신출현") + (x.streak > 1 ? "·" + x.streak + "연속" : "") + ")";
  }).join(", "));
  lines.push("이월 후보(최신 " + sum.latest + "회 당첨번호): " + sum.latestNumbers.map(pad2).join("·") +
    " · " + sum.count + "회 미출현: " + (sum.missedNumbers.length ? sum.missedNumbers.map(pad2).join("·") : "없음"));
  if (ctx.mvTop && ctx.mvTop.length) {
    lines.push("480우주 수렴 상위: " + ctx.mvTop.slice(0, 10).map(function (n) {
      return pad2(n) + "(" + Math.round((ctx.parts.mv[n] || 0) * 100) + "%)";
    }).join(", "));
  }
  if (ctx.probTop && ctx.probTop.length) {
    lines.push("최근 33회차 확률 상위: " + ctx.probTop.slice(0, 10).map(function (n) {
      var dd = ctx.lookup[n] || { count: 0, probPct: 0 };
      return pad2(n) + "(" + dd.count + "회·" + dd.probPct + "%)";
    }).join(", "));
  }
  lines.push("");
  lines.push("지시: 최근 33회차 실제 당첨번호 조합 33세트가 입력이다. 회차별 6개 조합에서 나온 출현 빈도·기대확률·연속 흐름(확률 상위)과 480개 평행우주가 수렴한 분포(다중우주)를 위 결합 비중으로 합산해, 다음 회차에 나올 번호 6개를 딱 1조합만 고른다. 다른 위원과 상관없이 네 결합 비중만 믿는다.");
  if (view.source === "slot") lines.push("성향 지시: " + view.emoji + " " + view.name + "(" + view.tag + ") — " + view.recent33 + " 이 성향을 번호 선택과 reason 에 분명히 드러낸다.");
  if (ctx.diversity !== false) {
    lines.push("");
    lines.push("다양성 가이드(위원 분산 ON): 1·2·3번 위원은 서로 다른 위원이다. 다른 위원의 6개와 3개 이상 겹치지 않도록 쌍별 겹침을 최대 " + RECENT33_DIVERSITY.maxOverlap + "개로 제한한다. 480우주·확률 상위 공통 후보에 몰리지 말고, 겹칠 것 같으면 네 관점(" + view.emoji + " " + view.name + ") 고유 후보로 바꿔 최소 4개는 다른 위원과 다르게 골라라.");
    var uniqTop = recent33PerspectiveTop(member, sum, ctx.parts, 8);
    if (uniqTop.length) lines.push("네 관점(" + view.emoji + " " + view.name + ") 고유 후보(다양성 참고): " + uniqTop.map(pad2).join("·"));
  }
  if (ctx.fixed && ctx.fixed.length) lines.push("반드시 포함할 고정수: " + ctx.fixed.join(", ") + " (6개 안에 꼭 넣는다. 고정수는 다른 위원과 겹쳐도 어쩔 수 없다)");
  if (ctx.excluded && ctx.excluded.length) lines.push("절대 넣지 말 제외수: " + ctx.excluded.join(", "));
  lines.push("규칙: 번호는 1~45 정수 6개, 서로 다르게, 오름차순. 실제 당첨을 보장하지 않는다는 태도를 지킨다.");
  lines.push("출력: 다른 말 없이 JSON 한 줄만. 예: {\"numbers\":[3,7,16,22,32,41],\"reason\":\"480우주 수렴과 33회차 확률을 결합한 6개\"}");
  lines.push("reason 은 한국어 30자 이내 한 줄로, 왜 이 6개인지 네 결합 비중에 맞게 적는다.");
  return lines.join("\n");
}

/* 최근 33회차 AI 위원 3명 구성 — 위원회 슬롯에 키가 있으면 앞의 3명이 실제 AI,
   나머지는 내장 엔진이 같은 관점으로 채운다(항상 3조합).
   v26 — 슬롯의 실제 성향(slot.perspective 5종)을 이모지·이름·태그·결합 비중·내장 엔진까지 그대로 싣고,
   키가 없는 빈 슬롯(체험·내장 대체)만 기본 3관점(RECENT33_PERSPECTIVES)으로 채운다. */
function recent33Members(comm) {
  var c = comm || defaultCommittee();
  var slots = c.slots || [];
  var keyed = [];
  for (var i = 0; i < slots.length; i++) {
    var sl = slots[i];
    if (sl && cleanKeyText(sl.key)) keyed.push({ slot: sl, no: i + 1 });
  }
  var out = [];
  for (var k = 0; k < RECENT33_PERSPECTIVES.length; k++) {
    var hit = keyed[k] || null;
    var slot = hit ? hit.slot : null;
    var prov = slot && PROVIDERS[slot.provider] ? slot.provider : PROVIDER_ORDER[k % PROVIDER_ORDER.length];
    var view;
    if (slot && slot.perspective && PERSPECTIVE_BY_ID[slot.perspective]) view = recent33ViewOf(slot.perspective);
    else view = recent33ViewOf(RECENT33_PERSPECTIVES[k].id);
    out.push({
      index: k + 1, perspective: view.id, perspectiveSource: view.source, perspectiveName: view.name,
      emoji: view.emoji, name: view.name, tag: view.tag, brief: view.brief, recent33: view.recent33,
      mv: view.mv, prob: view.prob, engine: view.engine,
      slotNo: hit ? hit.no : 0,
      provider: prov, providerLabel: PROVIDERS[prov].label, providerColor: PROVIDERS[prov].color,
      model: slot ? modelFor(prov, slot.model) : PROVIDERS[prov].model,
      key: slot ? cleanKeyText(slot.key) : "",
      demo: !slot
    });
  }
  return out;
}

function recent33PublicSummary(summary) {
  return {
    window: summary.window, count: summary.count, earliest: summary.earliest, latest: summary.latest,
    span: summary.span, avgCount: summary.avgCount, totalAppear: summary.totalAppear,
    draws: summary.draws.slice(0, RECENT33_WINDOW).map(function (d) {
      return { round: d.round, date: d.date, numbers: d.numbers.slice() };
    }),
    ranking: summary.ranking.slice(0, 24).map(function (d) {
      return {
        n: d.n, count: d.count, probPct: d.probPct, sharePct: d.sharePct, pct: d.pct, rank: d.rank,
        gap: d.gap, lastRound: d.lastRound, streak: d.streak, carry: d.carry, recent10: d.recent10,
        carriedLatest: !!d.carriedLatest
      };
    }),
    top: summary.top.slice(),
    latestNumbers: summary.latestNumbers.slice(),
    carryNumbers: summary.carryNumbers.slice(0, 12).map(function (x) { return { n: x.n, count: x.count }; }),
    missedNumbers: summary.missedNumbers.slice()
  };
}

function recent33Assemble(members, summary, sel, seed, divOpts) {
  var list = (members || []).slice().sort(function (a, b) { return a.index - b.index; });
  var common = committeeCommon(list);
  var commonNumbers = (common.dupes || []).map(function (d) { return d.n; });
  var ov = recent33OverlapStats(list);
  var applied = !!(divOpts && divOpts.applied);
  var fixedN = (sel && sel.fixed ? sel.fixed.length : 0);
  var cap = fixedN > RECENT33_DIVERSITY.maxOverlap ? fixedN + RECENT33_DIVERSITY.maxOverlap : RECENT33_DIVERSITY.maxOverlap;
  var diversity = {
    applied: applied, maxOverlap: ov.maxOverlap, pairs: ov.pairs, cap: cap,
    relaxed: applied && (fixedN > RECENT33_DIVERSITY.maxOverlap || ov.maxOverlap > RECENT33_DIVERSITY.maxOverlap),
    ok: !applied || ov.maxOverlap <= cap
  };
  return {
    ok: true, mode: "recent33", at: Date.now(),
    window: summary.window, count: summary.count, earliest: summary.earliest, latest: summary.latest, span: summary.span,
    summary: recent33PublicSummary(summary),
    members: list, common: common, commonNumbers: commonNumbers,
    diversity: diversity,
    numbers: list[0] ? list[0].numbers.slice() : [],
    demo: list.every(function (m) { return m.demo; }),
    fixed: sel.fixed.slice(), excluded: sel.excluded.slice(), seed: seed,
    note: "최근 " + summary.count + "회차(" + summary.span + ") 실제 당첨번호 조합을 입력으로 AI 3인이 480우주 수렴 × 최근 33회차 확률 상위를 결합해 각각 1조합씩 뽑았습니다"
  };
}

/* v25 — AI 3인 결과에 패턴 배지·중복 차단을 입힌다. AI가 준 조합은 그대로 두고(배지만),
   내장 엔진 조합이 겹치거나 균형 밖이면 씨앗을 바꿔 다시 뽑아 본다.
   v26 — 🔀 위원 분산: 쌍별 겹침이 2개를 넘으면(고정수가 3개 이상이면 고정수+2로 완화) 고정수는 유지하고
   겹치는 비고정수를 그 위원 관점 점수·확률 순의 비중복 후보로 교체한다. AI 조합도 포함한다. */
function recent33Finalize(results, summary, sel, seed, parts, guardOn, diversityOn) {
  diversityOn = diversityOn == null ? RECENT33_DIVERSITY.defaultOn : !!diversityOn;
  var used = {};
  var out = (results || []).slice().sort(function (a, b) { return a.index - b.index; });
  var fixed = (sel && sel.fixed) || [];
  var fixedN = fixed.length;
  var strictCap = fixedN > RECENT33_DIVERSITY.maxOverlap ? fixedN : RECENT33_DIVERSITY.maxOverlap;
  var i, j, t;
  function overlapCount(a, b) {
    var c = 0, q;
    for (q = 0; q < (a || []).length; q++) if ((b || []).indexOf(a[q]) >= 0) c++;
    return c;
  }
  function maxOverlapPrior(idx) {
    var mx = 0;
    for (var q = 0; q < idx; q++) {
      var o = overlapCount(out[q].numbers || [], out[idx].numbers || []);
      if (o > mx) mx = o;
    }
    return mx;
  }
  /* ① v25 — 같은 6개 조합 금지 · 패턴 균형 가드: 내장 엔진(비-AI) 조합만 재추첨 */
  for (i = 0; i < out.length; i++) {
    var m = out[i];
    var key = (m.numbers || []).slice().sort(function (a, b) { return a - b; }).join(",");
    var chk = patternGuardCheck(m.numbers);
    var overDiv = diversityOn && i > 0 && maxOverlapPrior(i) > strictCap;
    if ((used[key] || (guardOn && !chk.ok) || overDiv) && !m.ai) {
      var priorNums = [];
      for (j = 0; j < i; j++) priorNums.push(out[j].numbers || []);
      for (t = 1; t <= 24; t++) {
        var pick = recent33LocalPick({ perspective: m.perspective }, summary, sel, String(seed) + "|r33fix" + i + "|" + t, parts, diversityOn ? priorNums : null);
        var k2 = pick.numbers.slice().sort(function (a, b) { return a - b; }).join(",");
        var c2 = patternGuardCheck(pick.numbers);
        var ov2 = 0;
        for (j = 0; j < i; j++) { var o2 = overlapCount(pick.numbers, out[j].numbers || []); if (o2 > ov2) ov2 = o2; }
        if (!used[k2] && (!guardOn || c2.ok) && (!diversityOn || i === 0 || ov2 <= strictCap)) {
          m.numbers = pick.numbers;
          m.reason = recent33LocalReason({ perspective: m.perspective }, pick.numbers, summary, pick.blend);
          m.note = (m.note ? m.note + " · " : "") + "중복·균형 재추첨";
          key = k2; chk = c2;
          break;
        }
      }
    }
    m.pattern = patternFeatures(m.numbers);
    m.patternBadge = patternBadge(m.numbers);
    m.patternGuard = { applied: guardOn, balanced: chk.ok, relaxed: guardOn && !chk.ok, attempts: 1, reasons: chk.reasons };
    m.duplicate = !!used[key];
    if (!used[key]) used[key] = 1;
    out[i] = m;
  }
  /* ② v26 — 🔀 위원 분산 후처리: 고정수는 유지, 쌍별 겹침 ≤ 2 (고정수 3개 이상은 고정수+2로 완화) */
  if (diversityOn && out.length > 1) {
    for (i = 1; i < out.length; i++) {
      var mem = out[i];
      var replaced = [];
      var blocked = false;
      var beforeOv = maxOverlapPrior(i);
      for (j = 0; j < i; j++) {
        var other = out[j];
        var tries = 0;
        while (overlapCount(mem.numbers || [], other.numbers || []) > strictCap) {
          if (tries++ > 24) break;
          var cur = (mem.numbers || []).slice().sort(function (a, b) { return a - b; });
          var shared = cur.filter(function (n) { return (other.numbers || []).indexOf(n) >= 0 && fixed.indexOf(n) < 0; });
          if (!shared.length) break;
          var curBlend = recent33Blend(mem, parts, summary);
          var curProb = parts.prob || {};
          shared.sort(function (a, b) { return ((curBlend[a] || 0) - (curBlend[b] || 0)) || ((curProb[a] || 0) - (curProb[b] || 0)) || (a - b); });
          var cands = parts.pool.slice().sort(function (a, b) {
            return ((curBlend[b] || 0) - (curBlend[a] || 0)) || ((curProb[b] || 0) - (curProb[a] || 0)) || (a - b);
          });
          var done = false;
          for (var si = 0; si < shared.length && !done; si++) {
            var drop = shared[si];
            var fallback = null;
            for (var ci = 0; ci < cands.length; ci++) {
              var cn = cands[ci];
              if (cur.indexOf(cn) >= 0 || fixed.indexOf(cn) >= 0) continue;
              var hitsOther = false;
              for (var q2 = 0; q2 < out.length; q2++) {
                if (q2 === i) continue;
                if ((out[q2].numbers || []).indexOf(cn) >= 0) { hitsOther = true; break; }
              }
              if (hitsOther) continue;
              var trial = cur.filter(function (x) { return x !== drop; }).concat([cn]).sort(function (a, b) { return a - b; });
              if (guardOn && !patternGuardCheck(trial).ok) { if (!fallback) fallback = { cn: cn, trial: trial }; continue; }
              done = true;
              mem.numbers = trial;
              replaced.push({ out: drop, "in": cn });
              break;
            }
            if (!done && fallback) {
              done = true;
              mem.numbers = fallback.trial;
              replaced.push({ out: drop, "in": fallback.cn });
            }
          }
          if (!done) { blocked = true; break; }
        }
        if (blocked) break;
      }
      var afterOv = maxOverlapPrior(i);
      if (replaced.length) {
        mem.numbers = cleanResultNumbers(mem.numbers);
        mem.reason = recent33LocalReason({ perspective: mem.perspective }, mem.numbers, summary, recent33Blend(mem, parts, summary));
        mem.note = (mem.note ? mem.note + " · " : "") + "🔀 분산 조정 → 겹침 " + beforeOv + "→" + afterOv;
        mem.pattern = patternFeatures(mem.numbers);
        mem.patternBadge = patternBadge(mem.numbers);
        var chkD = patternGuardCheck(mem.numbers);
        mem.patternGuard = { applied: guardOn, balanced: chkD.ok, relaxed: guardOn && !chkD.ok, attempts: 1, reasons: chkD.reasons };
        mem.diversity = { applied: true, replaced: replaced, overlapBefore: beforeOv, overlapAfter: afterOv, blocked: blocked };
        out[i] = mem;
      } else if (beforeOv > strictCap) {
        mem.diversity = { applied: true, replaced: [], overlapBefore: beforeOv, overlapAfter: afterOv, blocked: blocked };
        out[i] = mem;
      }
    }
  }
  return out;
}

/* 내장 엔진만으로 3명 1조합씩 (테스트·미리보기용) — v26: 앞선 위원이 뽑은 번호에 페널티를 주고,
   슬롯 성향(opts.committee.slots[].perspective)이 있으면 그 성향으로 뽑는다. */
function runRecent33Local(opts) {
  opts = opts || {};
  var sel = normalizeSelection(opts.fixed, opts.excluded);
  if (!sel.ok) return { ok: false, message: sel.message };
  var stats = opts.stats || defaultStats();
  var summary = recentDrawsSummary(stats, opts.window || RECENT33_WINDOW);
  if (!summary.ok) return { ok: false, message: "최근 33회차 당첨 데이터가 없어 계산하지 못했습니다." };
  var seed = opts.seed == null ? (Date.now() + "|" + Math.random()) : opts.seed;
  var guardOn = opts.patternGuard == null ? PATTERN_GUARD.defaultOn : !!opts.patternGuard;
  var diversityOn = opts.diversityGuard == null ? RECENT33_DIVERSITY.defaultOn : !!opts.diversityGuard;
  var parts = recent33ScoreParts(summary, sel, makeRng(hashSeed("recent33|" + summary.latest + "|" + summary.count + "|rng")));
  var members = recent33Members(opts.committee);
  var results = [], priorNums = [];
  for (var mi = 0; mi < members.length; mi++) {
    var member = members[mi];
    member.demo = true; member.key = "";
    var pick = recent33LocalPick(member, summary, sel, seed, parts, diversityOn ? priorNums : null);
    priorNums.push(pick.numbers.slice());
    results.push({
      index: member.index, perspective: member.perspective, perspectiveSource: member.perspectiveSource,
      perspectiveName: member.perspectiveName, emoji: member.emoji, name: member.name, tag: member.tag,
      brief: member.brief, recent33: member.recent33, mv: member.mv, prob: member.prob, engine: member.engine,
      slotNo: member.slotNo,
      provider: member.provider, providerLabel: member.providerLabel, providerColor: member.providerColor,
      model: member.model, demo: true, ai: false, numbers: pick.numbers,
      reason: recent33LocalReason(member, pick.numbers, summary, pick.blend),
      note: "체험 모드 · 내장 엔진", prompt: "", ms: 0, failReason: ""
    });
  }
  results = recent33Finalize(results, summary, sel, seed, parts, guardOn, diversityOn);
  return recent33Assemble(results, summary, sel, seed, { applied: diversityOn });
}

/* 최근 33회차 AI 3인 1조합 — 키가 있으면 실제 AI 호출, 없으면 내장 엔진 */
function runRecent33AI(opts) {
  opts = opts || {};
  var sel = normalizeSelection(opts.fixed, opts.excluded);
  if (!sel.ok) return Promise.resolve({ ok: false, message: sel.message });
  var stats = opts.stats || defaultStats();
  var summary = recentDrawsSummary(stats, opts.window || RECENT33_WINDOW);
  if (!summary.ok) return Promise.resolve({ ok: false, message: "최근 33회차 당첨 데이터가 없어 계산하지 못했습니다." });
  var seed = opts.seed == null ? (Date.now() + "|" + Math.random()) : opts.seed;
  var guardOn = opts.patternGuard == null ? PATTERN_GUARD.defaultOn : !!opts.patternGuard;
  var diversityOn = opts.diversityGuard == null ? RECENT33_DIVERSITY.defaultOn : !!opts.diversityGuard;
  var members = opts.members || recent33Members(opts.committee);
  var parts = recent33ScoreParts(summary, sel, makeRng(hashSeed("recent33|" + summary.latest + "|" + summary.count + "|rng")));
  var lookup = {};
  for (var ri = 0; ri < summary.ranking.length; ri++) lookup[summary.ranking[ri].n] = summary.ranking[ri];
  var mvTop = parts.pool.slice().sort(function (a, b) { return (parts.mv[b] - parts.mv[a]) || (parts.prob[b] - parts.prob[a]) || (a - b); }).slice(0, 10);
  var probTop = parts.pool.slice().sort(function (a, b) { return (parts.prob[b] - parts.prob[a]) || (parts.mv[b] - parts.mv[a]) || (a - b); }).slice(0, 10);
  var ctx = { summary: summary, sel: sel, parts: parts, mvTop: mvTop, probTop: probTop, lookup: lookup, fixed: sel.fixed, excluded: sel.excluded, seed: seed, diversity: diversityOn };
  function memberViewFields(member) {
    var view = recent33ViewOf(member && member.perspective);
    return {
      perspectiveSource: member.perspectiveSource || view.source, perspectiveName: view.name,
      brief: member.brief || view.brief, recent33: member.recent33 || view.recent33,
      mv: member.mv != null ? member.mv : view.mv, prob: member.prob != null ? member.prob : view.prob,
      engine: member.engine || view.engine, emoji: member.emoji || view.emoji,
      name: member.name || view.name, tag: member.tag || view.tag, slotNo: member.slotNo || 0
    };
  }
  var callOne = opts.callAI || function (member, prompt) {
    return callAI(member.provider, member.key, member.model, prompt, { timeout: opts.timeout || 26000, maxTokens: 700 });
  };
  function localResult(member, why, prompt, t0, failReason) {
    var pick = recent33LocalPick(member, summary, sel, seed, parts);
    var vf = memberViewFields(member);
    return {
      index: member.index, perspective: member.perspective,
      perspectiveSource: vf.perspectiveSource, perspectiveName: vf.perspectiveName,
      emoji: vf.emoji, name: vf.name, tag: vf.tag, brief: vf.brief, recent33: vf.recent33,
      mv: vf.mv, prob: vf.prob, engine: vf.engine, slotNo: vf.slotNo,
      provider: member.provider, providerLabel: member.providerLabel, providerColor: member.providerColor,
      model: member.model, demo: member.demo, ai: false,
      numbers: pick.numbers, reason: recent33LocalReason(member, pick.numbers, summary, pick.blend),
      note: why || "", prompt: prompt || "", ms: Date.now() - t0, failReason: String(failReason || "")
    };
  }
  var jobs = members.map(function (member) {
    var t0 = Date.now();
    var prompt = recent33MemberPrompt(member, ctx);
    if (member.demo) return Promise.resolve(localResult(member, "체험 모드 · 내장 엔진", prompt, t0));
    if (!opts.callAI) {
      var shape = keyShapeIssue(member.provider, member.key);
      if (shape) return Promise.resolve(localResult(member, shape, prompt, t0, "키 형식 오류"));
    }
    return Promise.resolve().then(function () { return callOne(member, prompt); }).then(function (out) {
      var text = out && typeof out === "object" ? out.text : out;
      var parsed = parseCommitteeReply(text, { fixed: sel.fixed, excluded: sel.excluded });
      if (!parsed.ok) return localResult(member, "AI 응답을 해석하지 못해 내장 엔진으로 대신", prompt, t0, "응답 해석 실패");
      var vf = memberViewFields(member);
      return {
        index: member.index, perspective: member.perspective,
        perspectiveSource: vf.perspectiveSource, perspectiveName: vf.perspectiveName,
        emoji: vf.emoji, name: vf.name, tag: vf.tag, brief: vf.brief, recent33: vf.recent33,
        mv: vf.mv, prob: vf.prob, engine: vf.engine, slotNo: vf.slotNo,
        provider: member.provider, providerLabel: member.providerLabel, providerColor: member.providerColor,
        model: (out && out.model) || member.model, demo: false, ai: true,
        numbers: parsed.numbers,
        reason: parsed.reason || recent33LocalReason(member, parsed.numbers, summary, recent33Blend(member, parts, summary)),
        note: (out && out.fallback ? "무료 한도·혼잡으로 " + out.model + " 자동 우회" : "") ||
          (parsed.repaired ? "AI 답을 고정수·제외수에 맞게 보정" : ""),
        prompt: prompt, ms: Date.now() - t0
      };
    }).catch(function (err) {
      var msg = err && err.message ? friendlyAIError(member, String(err.message)) : "AI 호출 실패";
      return localResult(member, msg.slice(0, 160), prompt, t0, tuneErrorShort(member.provider, err));
    });
  });
  return Promise.all(jobs).then(function (results) {
    results = recent33Finalize(results, summary, sel, seed, parts, guardOn, diversityOn);
    return recent33Assemble(results, summary, sel, seed, { applied: diversityOn });
  });
}

/* 저장·복원 — 최근 33회차 결과 스냅숏 */
function recent33Snapshot(res) {
  if (!res || !res.members || !res.members.length) return null;
  var members = res.members.slice(0, RECENT33_PERSPECTIVES.length).map(function (m) {
    return {
      index: Number(m.index) || 1, perspective: String(m.perspective || ""),
      emoji: String(m.emoji || ""), name: String(m.name || ""), tag: String(m.tag || ""),
      provider: String(m.provider || ""), providerLabel: String(m.providerLabel || ""),
      providerColor: String(m.providerColor || "#6ee7a8"), model: String(m.model || ""),
      demo: !!m.demo, ai: !!m.ai, numbers: cleanResultNumbers(m.numbers),
      reason: String(m.reason || ""), note: String(m.note || ""), ms: Number(m.ms) || 0,
      patternBadge: String(m.patternBadge || patternBadge(m.numbers || [])),
      patternGuard: patternGuardSnapshot(m.patternGuard),
      /* v26 — 슬롯 성향 뷰 · 분산 조정 기록 */
      perspectiveSource: String(m.perspectiveSource || ""), perspectiveName: String(m.perspectiveName || ""),
      brief: String(m.brief || ""), recent33: String(m.recent33 || "").slice(0, 160),
      mv: m.mv == null ? null : Number(m.mv), prob: m.prob == null ? null : Number(m.prob),
      engine: String(m.engine || ""), slotNo: Number(m.slotNo) || 0,
      diversity: m.diversity ? {
        applied: !!m.diversity.applied, overlapBefore: Number(m.diversity.overlapBefore) || 0,
        overlapAfter: Number(m.diversity.overlapAfter) || 0, blocked: !!m.diversity.blocked,
        replaced: (m.diversity.replaced || []).slice(0, 4).map(function (r) { return { out: Number(r.out) || 0, "in": Number(r["in"]) || 0 }; })
      } : null
    };
  });
  var sm = res.summary || {};
  var resDiv = res.diversity && typeof res.diversity === "object" ? res.diversity : null;
  var dv = resDiv ? {
    applied: !!resDiv.applied, maxOverlap: Number(resDiv.maxOverlap) || 0,
    cap: Number(resDiv.cap) || RECENT33_DIVERSITY.maxOverlap,
    relaxed: !!resDiv.relaxed, ok: resDiv.ok !== false,
    pairs: (resDiv.pairs || []).slice(0, 6).map(function (p) {
      return { a: Number(p.a) || 0, b: Number(p.b) || 0, overlap: Number(p.overlap) || 0, numbers: (p.numbers || []).slice(0, 6).map(Number) };
    })
  } : null;
  return {
    v: 23, mode: "recent33", at: Number(res.at) || Date.now(),
    window: Number(res.window) || RECENT33_WINDOW, count: Number(res.count) || 0,
    earliest: Number(res.earliest) || 0, latest: Number(res.latest) || 0, span: String(res.span || ""),
    summary: {
      window: Number(sm.window) || RECENT33_WINDOW, count: Number(sm.count) || 0,
      earliest: Number(sm.earliest) || 0, latest: Number(sm.latest) || 0, span: String(sm.span || ""),
      avgCount: Number(sm.avgCount) || 0, totalAppear: Number(sm.totalAppear) || 0,
      draws: (sm.draws || []).slice(0, RECENT33_WINDOW).map(function (d) {
        return { round: Number(d.round) || 0, date: String(d.date || ""), numbers: cleanResultNumbers(d.numbers) };
      }),
      ranking: (sm.ranking || []).slice(0, 24).map(function (d) {
        return {
          n: Number(d.n) || 0, count: Number(d.count) || 0, probPct: Number(d.probPct) || 0,
          sharePct: Number(d.sharePct) || 0, pct: Number(d.pct) || 0, rank: Number(d.rank) || 0,
          gap: Number(d.gap) || 0, lastRound: Number(d.lastRound) || 0, streak: Number(d.streak) || 0,
          carry: Number(d.carry) || 0, recent10: Number(d.recent10) || 0, carriedLatest: !!d.carriedLatest
        };
      }),
      top: (sm.top || []).slice(0, LOTTO_PICK).map(Number),
      latestNumbers: (sm.latestNumbers || []).slice(0, LOTTO_PICK).map(Number),
      carryNumbers: (sm.carryNumbers || []).slice(0, 12).map(function (x) { return { n: Number(x.n) || 0, count: Number(x.count) || 0 }; }),
      missedNumbers: (sm.missedNumbers || []).slice(0, 45).map(Number)
    },
    members: members, common: committeeCommon(members),
    commonNumbers: (committeeCommon(members).dupes || []).map(function (d) { return d.n; }),
    diversity: dv,
    numbers: cleanResultNumbers(res.numbers || (members[0] && members[0].numbers) || []),
    demo: !!res.demo, fixed: (res.fixed || []).slice(), excluded: (res.excluded || []).slice(),
    note: String(res.note || "")
  };
}
function normalizeRecent33(raw) {
  if (!raw || typeof raw !== "object") return null;
  var snap = recent33Snapshot(raw);
  if (!snap || !snap.members.length) return null;
  snap.at = Number(raw.at) || snap.at;
  return snap;
}
function loadRecent33() {
  var raw = storeGet(RECENT33_KEY, null);
  return normalizeRecent33(raw);
}
function saveRecent33(res) {
  var snap = recent33Snapshot(res);
  if (!snap) return null;
  storeSet(RECENT33_KEY, snap);
  return snap;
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
  /* v20 🌍🌌 은하×지구 + 🪐 행성 고유주파수 10줄 — 3·6·9Hz 줄은 빠졌다.
     예전 localStorage 에 369 · 639 · 963Hz 나 3 · 6 · 9Hz 줄이 남아 있어도 이 목록에
     없으니 loadFreqBoard 가 걸러 내고 표에는 나오지 않는다. */
  for (var p = 0; p < PLANET_FREQUENCIES.length; p++) out.push(String(PLANET_FREQUENCIES[p].hz));
  return out;
}
/* v20: 표에 설 수 있는 주파수인가 — 🌍🌌 은하×지구(1,420.4MHz 포함) · 행성 10개.
   예전 기록의 3 · 6 · 9Hz 나 369 · 639 · 963Hz, 모르는 값은 표에 섞이지 않는다. */
function isBoardFrequency(hz) {
  if (hz === COSMIC_HZ) return true;
  var n = Number(hz);
  if (!isFinite(n)) return false;
  if (n === GALAXY_MHZ) return true;
  if (FREQ_BY_HZ[n]) return true;
  if (PLANET_BY_HZ[String(n)]) return true;
  return false;
}
function freqBoardPut(board, entry) {
  var next = {};
  var src = board || {};
  for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) next[k] = src[k];
  /* v19: 표에 설 수 없는 주파수(3·6·9Hz·예전 369·639·963Hz 등)는 조용히 무시한다 */
  if (!entry || !isBoardFrequency(entry.hz)) return next;
  var key = freqBoardKey(entry.hz);
  var prev = next[key] || null;
  var prof = frequencyProfile(entry.hz);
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
    label: entry.label || prof.label,
    numbers: nums,
    at: entry.at || Date.now(),
    count: (prev ? prev.count || 0 : 0) + 1
  };
  /* v16: 행성 줄은 이모지·고유 Hz 를 함께 남겨 표에서 바로 알아보게 한다 */
  if (prof && prof.planet) {
    next[key].planet = prof.id;
    next[key].hzLabel = prof.hz.toFixed(2) + "Hz";
  }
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
    if (row.planet) { out[order[i]].planet = row.planet; out[order[i]].hzLabel = row.hzLabel || ""; }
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
/* v25 — 관심표 안전 보존. 기본 키(lotto_favorites_v1)는 절대 바꾸지 않는다.
   · BACKUP_KEY     : 마지막으로 정상 저장된 비어 있지 않은 목록의 사본(자동)
   · SNAPSHOT_KEY   : 최근 몇 번의 백업 스냅숏(자동 · 비우기 직전 포함)
   · CORRUPT_KEY    : 기본 키가 깨졌을 때 읽지 못한 원본을 그대로 옭겨 두는 곳(덮어쓰기 금지) */
var FAVORITES_BACKUP_KEY = "lotto_favorites_v1_backup";
var FAVORITES_SNAPSHOT_KEY = "lotto_favorites_v1_snapshots";
var FAVORITES_CORRUPT_KEY = "lotto_favorites_v1_corrupt";
var FAVORITE_SNAPSHOT_MAX = 5;
var FAVORITE_MODES = ["multi", "anomaly", "toad", "committee", "freq", "pair", "solfeggio", "recent33"];
var FAVORITE_MAX = 60;
var FAVORITE_MODE_LABEL = {
  multi: "🌌 다중통계", anomaly: "🌪️ 이변번호", toad: "🐸 황금두꺼비",
  committee: "🏛️ AI 위원회", freq: "〰️ 주파수", pair: "⚛️ 1:1 공명",
  solfeggio: "🎵 솔페지오", recent33: "🌌 최근 33회차 AI 3인"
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
    hz: hz, at: Number(opts.at) || Date.now(),
    /* v25 — 출처 메뉴·적용 룰 태그와 패턴 요약 배지 (예: "합 118 · 홀짝 4:2 · 저고 4:2 · 연번 1") */
    source: String(opts.source || ""),
    pattern: String(opts.pattern || patternBadge(nums))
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
      var extra = [];
      if (it.source) extra.push(it.source);
      if (it.pattern) extra.push(it.pattern);
      lines.push("  " + tag + formatFavNumbers(it.numbers) + (extra.length ? "  · " + extra.join(" · ") : ""));
    });
  });
  var top = favoriteTopNumbers(favoritesByMode(arr, "freq"), LOTTO_PICK);
  if (top.length) {
    lines.push("");
    lines.push("🏆 주파수 최다 " + top.length + "개  " + top.map(pad2).join(" "));
  }
  lines.push("");
  lines.push("⚖️ " + PATTERN_GUARD_NOTE);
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

/* v25 — 원본 문자열 그대로 읽기 (깨진 데이터를 진단·보존하기 위해) */
function storeRawGet(key) {
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      var v = localStorage.getItem(key);
      return v == null ? null : String(v);
    }
  } catch (e) {}
  return Object.prototype.hasOwnProperty.call(memoryStore, key) ? JSON.stringify(memoryStore[key]) : null;
}

/* v25 — 원본 문자열 그대로 쓰기. 쓰기가 막히면(용량 초과 등) false 를 돌려준다 */
function storeRawSet(key, rawStr) {
  try {
    if (typeof localStorage !== "undefined" && localStorage) {
      localStorage.setItem(key, rawStr);
      return true;
    }
  } catch (e) { return false; }
  try { memoryStore[key] = JSON.parse(rawStr); } catch (e) { memoryStore[key] = rawStr; }
  return true;
}

/* 저장된 관심표 배열을 항목으로 정리한다 (형식이 틀린 행은 버림) */
function favoritesParseList(raw) {
  var out = [];
  if (!Array.isArray(raw)) return out;
  for (var i = 0; i < raw.length && out.length < FAVORITE_MAX; i++) {
    var row = raw[i];
    if (!row || typeof row !== "object") continue;
    var it = favoriteEntry(row.mode, row.numbers, {
      hz: row.hz, label: row.label, at: row.at,
      source: row.source || row.tag || "", pattern: row.pattern || ""
    });
    if (!it) continue;
    if (favoriteHas(out, it)) continue;
    out.push(it);
  }
  return out;
}

/* v25 — 읽기: 기본 키가 깨졌거나 배열이 아니면 원본을 _corrupt 에 비파괴로 복사해 두고 자동 백업을 읽는다.
   정상이면 기본 키만 읽는다(비우기 후에 백업이 되살아나지 않게). 어떤 경우에도 원본을 지우거나 덮어쓰지 않는다. */
function loadFavorites() {
  var rawStr = storeRawGet(FAVORITES_KEY);
  if (rawStr == null || rawStr === "") {
    /* 예전 키 이름으로 저장된 관심표가 있으면 한 번만 옮겨 온다 (legacy 자동 마이그레이션) */
    var legacy = storeRawGet("lotto_favorites") || storeRawGet("lotto_favorites_v0");
    if (legacy) {
      try {
        var legList = favoritesParseList(JSON.parse(legacy));
        if (legList.length) { saveFavorites(legList); return legList; }
      } catch (e) {}
    }
    return [];
  }
  var parsed = null, okParse = false;
  try { parsed = JSON.parse(rawStr); okParse = Array.isArray(parsed); } catch (e) { okParse = false; }
  if (!okParse) {
    /* 깨진 원본은 그대로 보존 — 덮어쓰지 않는다 */
    try { storeSet(FAVORITES_CORRUPT_KEY, { at: Date.now(), raw: rawStr.slice(0, 20000) }); } catch (e) {}
    var bk = storeGet(FAVORITES_BACKUP_KEY, null);
    var bkList = favoritesParseList(bk && bk.items ? bk.items : bk);
    if (bkList.length) return bkList;
    return [];
  }
  return favoritesParseList(parsed);
}

/* v25 — 비어 있지 않은 목록을 자동 백업 · 스냅숏(최근 5번)으로 남긴다 */
function favoritesSnapshot(list, reason) {
  var arr = (Array.isArray(list) ? list : []).slice(-FAVORITE_MAX);
  if (!arr.length) return null;
  var snap = { at: Date.now(), reason: String(reason || "auto"), count: arr.length, items: arr };
  try { storeSet(FAVORITES_BACKUP_KEY, snap); } catch (e) {}
  try {
    var prev = storeGet(FAVORITES_SNAPSHOT_KEY, []);
    if (!Array.isArray(prev)) prev = [];
    var last = prev[prev.length - 1];
    var same = last && JSON.stringify(last.items) === JSON.stringify(arr);
    if (!same) prev.push(snap);
    if (prev.length > FAVORITE_SNAPSHOT_MAX) prev = prev.slice(prev.length - FAVORITE_SNAPSHOT_MAX);
    storeSet(FAVORITES_SNAPSHOT_KEY, prev);
  } catch (e) {}
  return snap;
}

function saveFavorites(list) {
  var arr = (Array.isArray(list) ? list : []).slice(-FAVORITE_MAX);
  var wrote = storeRawSet(FAVORITES_KEY, JSON.stringify(arr));
  if (arr.length) favoritesSnapshot(arr, "save");
  return wrote;
}

/* 전체 비우기 — 기본 키만 지운다. 앱은 먼저 favoritesSnapshot(S.favorites, "clear") 로
   비우기 직전 목록을 백업에 남기므로 「🕘 최근 백업에서 복원」으로 되살릴 수 있다. */
function favoritesClear() { storeRemove(FAVORITES_KEY); return []; }

function favoritesBackup() {
  var bk = storeGet(FAVORITES_BACKUP_KEY, null);
  if (!bk) return null;
  var items = favoritesParseList(bk.items ? bk.items : bk);
  if (!items.length) return null;
  return { at: Number(bk.at) || 0, reason: String(bk.reason || ""), count: items.length, items: items };
}

function favoritesSnapshots() {
  var list = storeGet(FAVORITES_SNAPSHOT_KEY, []);
  if (!Array.isArray(list)) return [];
  return list.map(function (s) {
    return {
      at: Number(s && s.at) || 0, reason: String((s && s.reason) || ""),
      items: favoritesParseList(s && s.items),
      count: favoritesParseList(s && s.items).length
    };
  }).filter(function (s) { return s.items.length > 0; });
}

/* 진단 — 기본 키·자동 백업·스냅숏·보존된 깨진 원본이 있는지 */
function favoritesHealth() {
  var rawStr = storeRawGet(FAVORITES_KEY);
  var parsed = null, okParse = false, valid = 0;
  if (rawStr != null && rawStr !== "") {
    try { parsed = JSON.parse(rawStr); } catch (e) {}
    okParse = Array.isArray(parsed);
    if (okParse) valid = favoritesParseList(parsed).length;
  }
  var bk = favoritesBackup();
  return {
    hasPrimary: rawStr != null && rawStr !== "", parseOk: okParse, count: valid,
    hasBackup: !!(bk && bk.items.length), backupCount: bk ? bk.items.length : 0, backupAt: bk ? bk.at : 0,
    snapshotCount: favoritesSnapshots().length, corruptSaved: !!storeRawGet(FAVORITES_CORRUPT_KEY)
  };
}

/* 내보내기(백업) — 붙여넣기·파일 저장 모두 같은 JSON */
function favoritesExport(list, opts) {
  opts = opts || {};
  var arr = (Array.isArray(list) ? list : []).slice(-FAVORITE_MAX);
  return JSON.stringify({
    app: "ai-lotto", kind: "favorites-backup", version: 1,
    exportedAt: opts.at ? new Date(opts.at).toISOString() : new Date().toISOString(),
    count: arr.length, items: arr
  });
}

/* 가져오기(복원) — 깨진 문자열·빈 목록이면 ok:false 만 돌려주고 기존 목록은 절대 건드리지 않는다 */
function favoritesImport(text, existing, opts) {
  opts = opts || {};
  var cur = Array.isArray(existing) ? existing.slice() : [];
  var obj = text;
  if (typeof text === "string") {
    var s = text.trim();
    if (!s) return { ok: false, error: "붙여넣은 백업 내용이 비어 있습니다.", list: cur, added: 0, count: cur.length };
    try { obj = JSON.parse(s); } catch (e) {
      return { ok: false, error: "백업 JSON을 읽지 못했습니다 (형식이 깨졌습니다).", list: cur, added: 0, count: cur.length };
    }
  }
  var rows = Array.isArray(obj) ? obj : (obj && Array.isArray(obj.items) ? obj.items : null);
  if (!rows) return { ok: false, error: "이 내용은 로또 관심표 백업이 아닙니다.", list: cur, added: 0, count: cur.length };
  var incoming = favoritesParseList(rows);
  if (!incoming.length) return { ok: false, error: "담을 수 있는 6개 조합이 없습니다.", list: cur, added: 0, count: cur.length };
  var out = opts.mode === "merge" ? cur.slice() : [];
  var added = 0;
  incoming.forEach(function (it) {
    if (favoriteHas(out, it.key)) return;
    out.push(it); added++;
  });
  if (out.length > FAVORITE_MAX) out = out.slice(out.length - FAVORITE_MAX);
  return { ok: true, error: "", list: out, added: added, count: out.length, source: opts.mode === "merge" ? "merge" : "replace" };
}

/* 「🕘 최근 백업에서 복원」 — 마지막 자동 백업(또는 opts.at 스냅숏)을 기본 키로 되돌린다 */
function favoritesRestoreFromBackup(opts) {
  opts = opts || {};
  var items = null;
  if (opts.at != null) {
    var snaps = favoritesSnapshots();
    for (var i = snaps.length - 1; i >= 0; i--) if (snaps[i].at === Number(opts.at)) { items = snaps[i].items; break; }
  }
  if (!items) {
    var bk = favoritesBackup();
    if (bk && bk.items.length) items = bk.items;
  }
  if (!items || !items.length) return { ok: false, error: "되살릴 백업이 없습니다.", list: loadFavorites(), count: 0 };
  var cur = loadFavorites();
  if (cur.length) favoritesSnapshot(cur, "before-restore");
  saveFavorites(items);
  return { ok: true, error: "", list: items.slice(), count: items.length };
}

/* v25 — 이번 주 관심표 요약: 메뉴·패턴별로 최근 회차 당첨번호와 몇 개 맞았는지 한눈에 */
function favoritesWeekSummaryText(list, opts) {
  opts = opts || {};
  var arr = Array.isArray(list) ? list : [];
  if (!arr.length) return "";
  var draw = opts.draw || null;
  var hitNums = draw && draw.nums ? cleanResultNumbers(draw.nums) : [];
  var lines = ["⭐ 이번 주 관심표 요약" + (opts.date ? " · " + opts.date : "")];
  if (draw) lines.push("🎯 최근 " + draw.no + "회 당첨 " + hitNums.map(pad2).join(" ") + (draw.bonus ? " + " + pad2(draw.bonus) : ""));
  lines.push("담은 조합 " + arr.length + "개");
  FAVORITE_MODES.forEach(function (mode) {
    var items = favoritesByMode(arr, mode);
    if (!items.length) return;
    var rows = [];
    var hitSum = 0, best = 0;
    items.forEach(function (it) {
      var hit = 0, bonusHit = false;
      for (var i = 0; i < it.numbers.length; i++) {
        if (hitNums.indexOf(it.numbers[i]) >= 0) hit++;
        if (draw && it.numbers[i] === Number(draw.bonus)) bonusHit = true;
      }
      hitSum += hit; if (hit > best) best = hit;
      rows.push("  " + formatFavNumbers(it.numbers) + (hitNums.length ? " → " + hit + "개" + (bonusHit && hit === 5 ? " + 보너스" : "") : "") +
        (it.source ? "  · " + it.source : "") + (it.pattern ? "  · " + it.pattern : ""));
    });
    lines.push("");
    lines.push("[" + favoriteMenuLabel(mode).replace(/^\S+\s/, "") + " " + items.length + "개]" +
      (hitNums.length ? " 평균 " + (Math.round((hitSum / items.length) * 10) / 10) + "개 적중 · 최고 " + best + "개" : ""));
    lines = lines.concat(rows);
  });
  lines.push("");
  lines.push("⚖️ " + PATTERN_GUARD_NOTE);
  return lines.join("\n");
}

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
        /* v18 — 복원해도 “누가 실패했고 왜”가 남아 있게 */
        failReason: String(mem.failReason || ""),
        numbers: nums,
        /* v25 — 위원 조합의 패턴 배지·균형 가드 상태 */
        patternBadge: String(mem.patternBadge || patternBadge(nums)),
        patternGuard: patternGuardSnapshot(mem.patternGuard)
      });
    }
    if (!members.length) return null;
    return {
      mode: "committee", at: Number(res.at) || Date.now(),
      note: String(res.note || committeeMetaText(members)),
      demo: !!res.demo, size: members.length,
      members: members, common: committeeCommon(members),
      forSolfeggio: !!res.forSolfeggio, forPair: !!res.forPair,
      pairInfo: res.pairInfo ? {
        count: Number(res.pairInfo.count) || 0,
        latest: Number(res.pairInfo.latest) || 0,
        earliest: Number(res.pairInfo.earliest) || 0,
        totalPairs: Number(res.pairInfo.totalPairs) || 0,
        avgPct: Number(res.pairInfo.avgPct) || 0,
        rule: String(res.pairInfo.rule || ""),
        ruleName: String(res.pairInfo.ruleName || ""),
        ruleTag: String(res.pairInfo.ruleTag || ""),
        ruleLabel: String(res.pairInfo.ruleLabel || ""),
        topNumbers: (res.pairInfo.topNumbers || []).slice(0, LOTTO_PICK).map(Number),
        recommended: cleanResultNumbers(res.pairInfo.recommended || [])
      } : null,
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
    /* v17 🛰️ 1:1 공명 뒤의 작은 태양계 — 탭을 오갔다 돌아와도 배경파 줄이 남는다 */
    if (game.planets && game.planets.list && game.planets.list.length) {
      row.planets = {
        gain: Number(game.planets.gain) || 0, active: !!game.planets.active,
        epoch: Number(game.planets.epoch) || 0,
        list: game.planets.list.slice(0, 12).map(function (pl) {
          pl = pl || {};
          return {
            id: String(pl.id || ""), name: String(pl.name || ""), emoji: String(pl.emoji || ""),
            hz: Number(pl.hz) || 0, color: String(pl.color || "#ffffff"), kind: String(pl.kind || ""),
            moonOf: pl.moonOf ? String(pl.moonOf) : null
          };
        })
      };
    }
    if (game.round) row.round = Number(game.round) || 0;
    if (game.roundDate) row.roundDate = String(game.roundDate);
    if (typeof game.recommended !== "undefined" && game.recommended && game.recommended.length) {
      row.recommended = cleanResultNumbers(game.recommended);
    }
    /* v21 ⚛️ 최근 9회차 일괄 1:1 공명 — 회차별 6쌍·누적 순위·추천 조합까지 스냅숏에 남긴다
       v22 — 선택한 룰과 3룰 추천(rules)·회차별 공명 상위(topRes)도 함께 남겨 복원 뒤에도 룰 전환이 된다 */
    if (game.rounds && game.rounds.length) {
      row.rounds = game.rounds.slice(0, PAIR_ROUNDS).map(function (rd) {
        rd = rd || {};
        return {
          round: Number(rd.round) || 0, roundDate: String(rd.roundDate || ""),
          sources: cleanResultNumbers(rd.sources),
          numbers: cleanResultNumbers(rd.numbers),
          pairs: (rd.pairs || []).slice(0, PAIR_SOURCES).map(function (p) {
            p = p || {};
            return {
              from: Number(p.from) || 0, to: Number(p.to) || 0,
              pct: Number(p.pct) || 0, margin: Number(p.margin) || 0,
              runnerUp: Number(p.runnerUp) || 0, runnerPct: Number(p.runnerPct) || 0,
              hz: Number(p.hz) || 0, harmonic: Number(p.harmonic) || 0
            };
          }),
          topRes: (rd.topRes || []).slice(0, 6).map(function (x) {
            x = x || {};
            return { n: Number(x.n) || 0, pct: Number(x.pct) || 0, score: Number(x.score) || 0 };
          }),
          scan: rd.scan ? {
            steps: Number(rd.scan.steps) || 0, span: Number(rd.scan.span) || 0,
            candidates: Number(rd.scan.candidates) || 0, scanned: Number(rd.scan.scanned) || 0
          } : null
        };
      });
      row.roundCount = row.rounds.length;
    }
    if (game.rule) row.rule = String(game.rule);
    if (game.ruleName) row.ruleName = String(game.ruleName);
    if (game.ruleTag) row.ruleTag = String(game.ruleTag);
    if (game.ruleLabel) row.ruleLabel = String(game.ruleLabel);
    if (game.ruleDesc) row.ruleDesc = String(game.ruleDesc);
    if (game.ruleEvidence) row.ruleEvidence = String(game.ruleEvidence);
    if (game.rules && typeof game.rules === "object") {
      row.rules = {};
      for (var rk = 0; rk < PAIR_RULES.length; rk++) {
        var rid = PAIR_RULES[rk].id;
        var pk = game.rules[rid];
        if (!pk) continue;
        row.rules[rid] = {
          id: String(pk.id || rid), emoji: String(pk.emoji || ""), name: String(pk.name || ""), tag: String(pk.tag || ""),
          k: Number(pk.k) || 0, lambda: Number(pk.lambda) || 0, maxScore: Number(pk.maxScore) || 0,
          numbers: cleanResultNumbers(pk.numbers || []),
          top: (pk.top || []).slice(0, LOTTO_PICK).map(Number),
          ranking: (pk.ranking || []).slice(0, 24).map(function (d) {
            d = d || {};
            return {
              n: Number(d.n) || 0, count: Number(d.count) || 0,
              score: Number(d.score) || 0, pct: Number(d.pct) || 0, rawPct: Number(d.rawPct) || 0,
              sumPct: Number(d.sumPct) || 0, avgPct: Number(d.avgPct) || 0,
              rounds: (d.rounds || []).slice(0, PAIR_ROUNDS).map(Number)
            };
          })
        };
      }
    }
    if (game.aggregate && typeof game.aggregate === "object") {
      var ag0 = game.aggregate;
      row.aggregate = {
        rounds: Number(ag0.rounds) || (row.rounds ? row.rounds.length : 0),
        latest: Number(ag0.latest) || Number(game.round) || 0,
        earliest: Number(ag0.earliest) || 0,
        totalPairs: Number(ag0.totalPairs) || 0,
        avgPct: Number(ag0.avgPct) || 0,
        rule: String(ag0.rule || game.rule || ""),
        ruleName: String(ag0.ruleName || game.ruleName || ""),
        recommended: cleanResultNumbers(ag0.recommended || game.recommended || game.numbers),
        top: (ag0.top || []).slice(0, LOTTO_PICK).map(Number),
        ranking: (ag0.ranking || []).slice(0, 24).map(function (d) {
          d = d || {};
          return {
            n: Number(d.n) || 0, count: Number(d.count) || 0,
            score: Number(d.score) || 0, pct: Number(d.pct) || 0, rawPct: Number(d.rawPct) || 0,
            sumPct: Number(d.sumPct) || 0, avgPct: Number(d.avgPct) || 0,
            rounds: (d.rounds || []).slice(0, PAIR_ROUNDS).map(Number)
          };
        }),
        freqRanking: (ag0.freqRanking || []).slice(0, 24).map(function (d) {
          d = d || {};
          return {
            n: Number(d.n) || 0, count: Number(d.count) || 0, pct: Number(d.pct) || 0,
            sumPct: Number(d.sumPct) || 0, avgPct: Number(d.avgPct) || 0,
            rounds: (d.rounds || []).slice(0, PAIR_ROUNDS).map(Number)
          };
        })
      };
    }
    if (game.steps) row.steps = Number(game.steps) || 0;
    if (game.scan && typeof game.scan === "object") {
      row.scan = {
        steps: Number(game.scan.steps) || 0, span: Number(game.scan.span) || 0,
        candidates: Number(game.scan.candidates) || 0, scanned: Number(game.scan.scanned) || 0
      };
    }
    /* v25 — 패턴 요약 배지·출처 태그·균형 가드 상태도 스냅숏에 남긴다 (탭 오가도 배지가 그대로) */
    row.patternBadge = String(game.patternBadge || patternBadge(gn));
    row.sourceTag = String(game.sourceTag || patternSourceTag(m, game));
    var pgSnap = patternGuardSnapshot(game.patternGuard);
    if (pgSnap) row.patternGuard = pgSnap;
    games.push(row);
  }
  if (!games.length) return null;
  return {
    mode: m, at: Number(res.at) || Date.now(), games: games,
    fixed: (res.fixed || []).slice(), excluded: (res.excluded || []).slice(),
    itemId: res.itemId || null,
    ai: res.ai ? String(res.ai).slice(0, 4000) : "",
    aiMeta: res.aiMeta ? String(res.aiMeta).slice(0, 120) : "",
    tuning: tuneSnapshot(res.tuning)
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
/* v10: 주파수는 한 바퀴에 14줄(v19: 3·6·9·은하×지구 + 행성 10)이라 10회만 돌려도 140회가 쌓인다.
   60 에서 자르면 '10회 전부'가 60회로 줄어들므로 200회까지 보관한다(5메뉴 ≈ 200KB). */
var MODE_HISTORY_MAX = 200;     /* 메뉴마다 최근 200회까지 보관 */
var MODE_SHORT = { multi: "다중", freq: "주파", anomaly: "이변", toad: "두꺼비", committee: "위원회", pair: "1:1", backtest: "백테", total: "총통계" };

/* 마지막 메뉴 — 추첨 엔진이 아니라 오늘의 집계 화면이라 MODES 와 분리한다.
   MODES(v24: 다중통계·이변번호·1:1 공명·공명 백테스트·AI 위원회 5개)는 테스트·엔진 선택이 그대로 쓰고,
   화면 탭은 TABS(5개 + ⭐ 내 관심표 = 6탭)를 쓴다. */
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
   v19: 솔페지오 174~963Hz 는 실제 그 주파수의 사인파(+은은한 하모닉)로 한 음씩 울린다.
   슈만 공명 7.83Hz 는 사람 가청 한계(20Hz) 아래라 그대로 내면 들리지 않는다.
   그래서 136.1Hz(낮은 도) 캐리어에 그 주기의 진폭 변조(LFO)를 걸어
   '맥동'으로 주기를 귀로 느끼게 한다. 볼륨은 낮게(0.05~0.075) 유지한다.
   v20: 3·6·9Hz 칩이 빠지면서 그 소리 계획도 함께 지웠다 — 남는 직접 선택 항목은
   첫 항목 🌍🌌 은하×지구(cosmic)와 🪐 행성 10종, 그리고 🎵 솔페지오 9음계다. */
var CARRIER_LOW = 136.1;
var CARRIER_MID = 174.0;
var AUDIO_PLANS = {
  "cosmic": { key: "cosmic", hz: EARTH_SCHUMANN_HZ, mode: "am", carrier: CARRIER_LOW, lfo: EARTH_SCHUMANN_HZ,
              partials: [{ mult: 2, gain: 0.08 }, { mult: 3, gain: 0.04 }], level: 0.075 }
};
/* v18 — ⚛️ 1:1 공명 소리: 발신 번호의 고유 코드(3~27Hz)를 가청 대역 파동음으로 옮긴다.
   스캔 중에는 낮게 깔리고, 락온(짝꿍 결정) 순간에는 그 짝의 배음이 겹친 밝은 한 방이 울린다. */
function pairAudioPlan(srcNum, pair) {
  var code = numberCode(srcNum);
  var toCode = pair && pair.to ? numberCode(pair.to) : null;
  var carrier = Math.round((110 + (code.n % 45) * 4) * 100) / 100;   /* 110~286Hz 가청 */
  var partials = [{ mult: 2, gain: 0.10 }, { mult: 1.5, gain: 0.05 }];
  if (toCode) partials.push({ mult: 1 + toCode.harmonic * 0.25, gain: 0.06 });
  return {
    key: "pair-" + code.n, hz: code.hz, mode: "am", carrier: carrier,
    lfo: code.hz, partials: partials,
    level: toCode ? 0.085 : 0.058,
    code: code.n, pair: toCode ? toCode.n : 0
  };
}

function audioPlan(hz) { return AUDIO_PLANS[freqBoardKey(hz)] || AUDIO_PLANS["cosmic"]; }
/* v19 🎵 솔페지오 한 음의 소리 — 174~963Hz 는 모두 가청 대역이라 실제 음을 그대로 낸다.
   사인파 + 옥타브·5도 배음을 은은하게 얹어 '한 음이 울리고 스러지는' 짧은 소리로 만든다. */
function solfeggioAudioPlan(hz) {
  var prof = solfeggioProfile(hz);
  return AUDIO_PLANS[String(prof ? prof.hz : hz)] || AUDIO_PLANS["cosmic"];
}

/* v16 🪐 행성 고유주파수 소리 — 126.22Hz ~ 221.23Hz 는 가청 대역이라 실제 음을 그대로 낸다.
   사인파 + 옥타브·5도 배음을 은은하게 얹고, 지구는 슈만 공명 7.83Hz 의 진폭 변조를 더한다. */
for (var _ai = 0; _ai < PLANET_FREQUENCIES.length; _ai++) {
  var _ap = PLANET_FREQUENCIES[_ai];
  var _earth = _ap.id === "earth";
  AUDIO_PLANS[String(_ap.hz)] = {
    key: String(_ap.hz), hz: _ap.hz, planet: _ap.id,
    mode: _earth ? "am" : "tone",
    carrier: _ap.hz, lfo: _earth ? EARTH_SCHUMANN_HZ : 0,
    partials: [{ mult: 2, gain: 0.09 }, { mult: 1.5, gain: 0.05 }],
    level: 0.058
  };
}
/* v19 🎵 솔페지오 9음계 소리 — 174Hz(가장 낮은 근본)부터 963Hz(왕관)까지 실제 음.
   한 음이 0.9초쯤 울리고 스러지며 다음 음으로 넘어간다(스캔 리듬). */
for (var _sai = 0; _sai < SOLFEGGIO.length; _sai++) {
  var _sap = SOLFEGGIO[_sai];
  AUDIO_PLANS[String(_sap.hz)] = {
    key: String(_sap.hz), hz: _sap.hz, solfeggio: _sap.order,
    mode: "tone", carrier: _sap.hz, lfo: 0,
    partials: [{ mult: 2, gain: 0.085 }, { mult: 1.5, gain: 0.045 }],
    level: 0.052
  };
}

/* ═══════════════ 3D 우주 궤도 (주파수 모드 v2) ═══════════════
   번호 node 가 가만히 서 있지 않고 우주 궤도를 따라 계속 공전·유영한다.
   위치는 '번호 + 시간'만으로 정해지는 결정적인 함수라 3D(three3d.js)와
   2D 폴백이 같은 궤도를 쓰고, 테스트도 좌표 변화를 직접 확인할 수 있다. */
function orbitParams(n, hz) {
  var rng = makeRng(hashSeed("orbit|" + n + "|" + (hz || COSMIC_HZ)));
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
  /* v16 🪐 행성대 공명 — 10개 천체가 늘 은은하게 깔리고,
     선택한 주파수가 행성이면 그 천체가 지형을 끌어올린다. */
  var planetInfo = prof.planet ? prof : null;
  var planetUse = opts.planets !== false;
  var lastDrawNo = (stats && stats.draws && stats.draws.length) ? stats.draws[stats.draws.length - 1].no : 0;
  var planetMap = planetUse ? planetField({ planetId: planetInfo ? planetInfo.id : null, epoch: lastDrawNo || PLANET_EPOCH }) : null;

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
  var legacy = zeros(46), microRaw = zeros(46), legacyMax = 0;
  for (n = 1; n <= 45; n++) {
    var interference = 0.6 * (sigSum[n] / maxSig) + 0.4 * (sigPeak[n] / maxPeak);
    var harmonicPart = clamp((harmonicFor(n, hz) - hMin) / hSpan, 0, 1);
    /* v13 4중 공명 — v15 에서도 점수의 62% 를 지킨다 */
    legacy[n] = FOUR_WAVE.interference * interference
      + FOUR_WAVE.harmonic * harmonicPart
      + FOUR_WAVE.echo * echoMap[n];
    /* 미시 층 — 지금 이 순간의 간섭과 하모닉 */
    microRaw[n] = 0.82 * interference + 0.18 * harmonicPart;
    if (legacy[n] > legacyMax) legacyMax = legacy[n];
  }
  legacyMax = legacyMax || 1;
  /* 🌀 v15 프랙탈 — 미시(순간 파동) · 중주기(최근 3주 잔향) · 대주기(역대 통계 흐름)를
     φ²:φ:1 로 합산한 지수가 최종 점수의 38% 를 조율한다. */
  var fractal = fractalResonance({ stats: stats, micro: microRaw, mid: echoMap, pool: pool });
  /* v16 🪐 행성대 공명의 두 가지 반영
     ① 행성을 고르면(planetShaped) 그 천체의 음이 프랙탈 지형을 직접 끌어올린다 —
        점수 = 기존 4중 공명 + 프랙탈(1-PLANET_GAIN) + 행성장×PLANET_GAIN.
     ② 어떤 주파수를 골라도 10개 행성은 늘 은은하게 깔린다 — 다만 기존 3·6·9 균형
        (v13 테스트의 45개 지형)을 건드리지 않도록, 최종 순위를 0.5% 눈금으로 묶어
        같은 눈금 안에서만 행성 공명이 순서를 가른다(은은한 tie-break). */
  var planetLayer = zeros(46);
  var planetShaped = !!planetInfo;
  for (n = 1; n <= LOTTO_MAX; n++) planetLayer[n] = planetMap ? planetMap.index[n] : 0.5;
  var baseScore = zeros(46);
  for (n = 1; n <= LOTTO_MAX; n++) {
    baseScore[n] = (1 - FRACTAL_GAIN) * (legacy[n] / legacyMax) + FRACTAL_GAIN * fractal.index[n];
  }
  for (n = 1; n <= LOTTO_MAX; n++) {
    score[n] = planetShaped
      ? (1 - FRACTAL_GAIN) * (legacy[n] / legacyMax) + FRACTAL_GAIN * (fractal.index[n] * (1 - PLANET_GAIN) + planetLayer[n] * PLANET_GAIN)
      : baseScore[n];
    if (score[n] > maxScore) maxScore = score[n];
  }
  maxScore = maxScore || 1;
  for (n = 1; n <= 45; n++) norm[n] = score[n] / maxScore;

  function rankValue(n) {
    if (planetShaped) return score[n];
    return Math.round(baseScore[n] / PLANET_TIE_GRID) * PLANET_TIE_GRID + PLANET_TIE_SPAN * planetLayer[n];
  }
  var ranked = pool.slice().sort(function (a, b) {
    var d = rankValue(b) - rankValue(a);
    return d !== 0 ? d : (rng() - 0.5);
  });
  var out = sel.fixed.slice();
  for (var ri = 0; ri < ranked.length && out.length < LOTTO_PICK; ri++) {
    if (out.indexOf(ranked[ri]) < 0) out.push(ranked[ri]);
  }
  out.sort(function (a, b) { return a - b; });

  var best = ranked.slice(0, 6).sort(function (a, b) { return a - b; });
  /* 🌀 v15: 상위 공명 후보 14개 — 화면·AI 실시간 조율이 같은 목록을 본다.
     번호마다 점수·백분율과 대주기/중주기/미시 세 층의 세기를 함께 남긴다. */
  var topScore = score[ranked[0]] || 1;
  var candidates = ranked.slice(0, 14).map(function (cn) {
    var code = numberCode(cn);
    return {
      n: cn,
      score: Math.round(score[cn] * 10000) / 10000,
      pct: Math.round((score[cn] / topScore) * 1000) / 10,
      layers: {
        micro: Math.round(fractal.layers.micro[cn] * 1000) / 1000,
        mid: Math.round(fractal.layers.mid[cn] * 1000) / 1000,
        macro: Math.round(fractal.layers.macro[cn] * 1000) / 1000
      },
      planet: Math.round(planetLayer[cn] * 1000) / 1000,
      dominant: fractalDominant(fractal.layers, cn),
      hz: code.hz, harmonic: code.harmonic
    };
  });
  var phase = fractalPhase(seed);
  return {
    ok: true, mode: "freq", numbers: out, hz: hz, cosmic: cosmic,
    hzLabel: prof.label, hzColor: prof.color, hzFamily: prof.family, hzBeat: prof.beat,
    top: best, energy: norm, peak: peak, positions: pos,
    candidates: candidates,
    planet: planetInfo ? {
      id: planetInfo.id, name: planetInfo.name, emoji: planetInfo.emoji,
      hz: planetInfo.hz, color: planetInfo.color, kind: planetInfo.kind,
      desc: planetInfo.desc, alt: planetInfo.alt == null ? null : planetInfo.alt,
      label: planetInfo.label
    } : null,
    planets: {
      gain: PLANET_GAIN, focus: planetInfo ? planetInfo.id : null,
      epoch: planetMap ? planetMap.epoch : 0, active: !!planetMap,
      list: PLANET_FREQUENCIES.map(function (p2) {
        return { id: p2.id, name: p2.name, emoji: p2.emoji, hz: p2.hz, color: p2.color, kind: p2.kind };
      }),
      index: planetMap ? planetMap.index : null
    },
    fractal: {
      phi: PHI, goldenAngle: GOLDEN_ANGLE_DEG, weights: fractal.weights,
      energies: fractal.energies, index: fractal.index, layers: fractal.layers,
      gain: FRACTAL_GAIN, spec: fractalSpec()
    },
    phases: phase,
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
      : (planetInfo
        ? planetInfo.emoji + " " + planetInfo.name + " 고유주파수 " + planetInfo.hz.toFixed(2) + "Hz 공명 — " + out.length + "개가 가장 크게 울렸습니다"
        : prof.label + " " + prof.family + " 공명 — " + out.length + "개가 가장 크게 울렸습니다")) +
      (planetMap ? (planetShaped
        ? " · 🪐 10행성 공전 배경파 " + Math.round(PLANET_GAIN * 100) + "% 합산"
        : " · 🪐 10행성 공전 배경파가 은은하게 깔림") : "") +
      (echo.active ? " · 🎯 " + echo.span + "회 잔향 + " + echo.last + "회 코드 " + echo.numbers.length + "개가 네 번째 파동으로 겹쳤습니다" : "") +
      " · 🌀 프랙탈 대주기×중주기×미시(1:" + PHI.toFixed(3) + ":" + (PHI * PHI).toFixed(3) + ") 자기유사 합산"
  };
}

/* ═══════════════ v19 🎵 솔페지오 9음계 순차 공명 ═══════════════
   김규봉님 구상: "솔페지오 주파수를 순서대로 흘려보냈을 때 반응을 하는 숫자들 중
   가장 많은 반응을 한 것을 뽑아내는 것" (실행은 AI 위원회가 맡는다).
   174Hz → 285 → 396 → 417 → 528 → 639 → 741 → 852 → 963Hz 까지 한 음씩 흘려보내며
   ① 그 음의 공명 지형(기존 4중 공명 + 프랙탈 + 10행성 배경)을 그대로 계산하고,
   ② 그 음에서 가장 강하게 울린 반응 상위 9개(SOLFEGGIO_TOP)를 남긴다.
   9음을 다 지나면 번호마다 "몇 개의 음에서 반응했는지(count)"와 "반응 %의 합(sum)"을
   세어, 가장 많은 음에서 반응한 번호 — 동률이면 공명 합계가 큰 번호 — 를 뽑는다.
   한 음만으로는 3·6·9 계열이 독식하기 쉬운데, 음마다 맞는 끝자리(digits)가 달라
   9음을 누적하면 서로 다른 성질의 번호가 '여러 음에서 겹쳐' 올라온다. */
function solfeggioStep(index, opts) {
  opts = opts || {};
  var i = Math.max(0, Math.min(SOLFEGGIO.length - 1, Math.round(Number(index) || 0)));
  var prof = SOLFEGGIO[i];
  var seed = (opts.seed == null ? "solfeggio" : opts.seed) + "|sol|" + prof.hz;
  var r = runFrequency({
    hz: prof.hz, fixed: opts.fixed, excluded: opts.excluded,
    stats: opts.stats, seed: seed, background: opts.background, planets: opts.planets
  });
  if (!r.ok) {
    return { ok: false, message: r.message, index: i, hz: prof.hz, label: prof.label, name: prof.name };
  }
  var reactions = (r.candidates || []).slice(0, SOLFEGGIO_TOP).map(function (c, k) {
    return {
      n: c.n, rank: k + 1, score: c.score, pct: c.pct,
      hz: c.hz, harmonic: c.harmonic, dominant: c.dominant
    };
  });
  var best = reactions[0] || null;
  return {
    ok: true, index: i, order: prof.order, hz: prof.hz, label: prof.label,
    name: prof.name, emoji: prof.emoji, color: prof.color, family: prof.family,
    desc: prof.desc, meaning: prof.meaning,
    numbers: r.numbers.slice(), reactions: reactions,
    topNumber: best ? best.n : 0, topPct: best ? best.pct : 0,
    candidates: (r.candidates || []).slice(),
    energy: r.energy, echo: r.echo, note: r.note
  };
}

/* 9음계 반응 집계 — count(반응한 음의 수) 내림 → sum(반응 % 합) 내림 → 번호 오름차순 */
function solfeggioAggregate(steps, opts) {
  opts = opts || {};
  var list = (steps || []).filter(function (s) { return s && s.ok !== false && s.reactions; });
  var counts = zeros(46), sums = zeros(46), bestPct = zeros(46), bestHits = {};
  for (var i = 0; i < list.length; i++) {
    var st = list[i];
    for (var k = 0; k < st.reactions.length; k++) {
      var r = st.reactions[k];
      var n = Number(r.n);
      if (!(n >= LOTTO_MIN && n <= LOTTO_MAX)) continue;
      counts[n]++;
      sums[n] += Number(r.pct) || 0;
      if ((Number(r.pct) || 0) > bestPct[n]) {
        bestPct[n] = Number(r.pct) || 0;
        bestHits[n] = { index: st.index, hz: st.hz, label: st.label, name: st.name, order: st.order, rank: r.rank };
      }
    }
  }
  var ranked = [];
  for (var v = LOTTO_MIN; v <= LOTTO_MAX; v++) {
    if (!counts[v]) continue;
    ranked.push({
      n: v, count: counts[v], sum: Math.round(sums[v] * 10) / 10,
      bestPct: Math.round(bestPct[v] * 10) / 10, best: bestHits[v] || null
    });
  }
  ranked.sort(function (a, b) {
    return b.count - a.count || b.sum - a.sum || a.n - b.n;
  });
  var top = ranked.slice(0, LOTTO_PICK).map(function (d) { return d.n; }).sort(function (a, b) { return a - b; });
  var stepRows = list.map(function (st) {
    return {
      index: st.index, order: st.order, hz: st.hz, label: st.label,
      name: st.name, emoji: st.emoji, color: st.color, meaning: st.meaning,
      topNumber: st.topNumber, topPct: st.topPct,
      numbers: st.numbers.slice(),
      reactions: st.reactions.map(function (r) { return { n: r.n, pct: r.pct }; })
    };
  });
  var bestStep = null;
  for (var s = 0; s < stepRows.length; s++) if (!bestStep || stepRows[s].topPct > bestStep.topPct) bestStep = stepRows[s];
  var times = ranked.length ? ranked[0].count : 0;
  return {
    ok: true, mode: "solfeggio", numbers: top, ranking: ranked,
    top: ranked.slice(0, SOLFEGGIO_TOP), steps: stepRows,
    stepCount: stepRows.length, reactionTop: times,
    bestStep: bestStep ? { hz: bestStep.hz, label: bestStep.label, name: bestStep.name } : null,
    fixed: (opts.fixed || []).slice(), excluded: (opts.excluded || []).slice(),
    at: Date.now(),
    note: "솔페지오 " + stepRows.length + "음계(174→963Hz)를 순서대로 흘려보낸 뒤 엔진이 직접 집계했습니다"
  };
}

/* 9음계 반응 요약을 AI 프롬프트·화면에 넣을 짧은 줄로 바꾼다 — 누적 행(rank)과 음계별 행 */
function solfeggioLines(summary) {
  var s = summary || {};
  var L = [];
  if (!s.steps || !s.steps.length) return L;
  L.push("🎵 솔페지오 9음계 순차 공명(174Hz→963Hz)을 한 음씩 흘려보낸 결과:");
  (s.steps || []).forEach(function (st) {
    L.push("  " + st.order + "음 " + st.label + " " + st.name + "(" + st.meaning + ")" +
      " — 최고 반응 " + pad2(st.topNumber) + "(" + st.topPct + "%)" +
      " · 반응 상위 " + st.reactions.length + "개 " + st.reactions.map(function (r) { return pad2(r.n); }).join("·"));
  });
  L.push("9음계 누적 순위(반응한 음 수 · 반응 % 합):");
  L.push("  " + (s.ranking || []).slice(0, 12).map(function (d) {
    return pad2(d.n) + "(" + d.count + "음·" + Math.round(d.sum) + "%)";
  }).join(" / "));
  L.push("엔진 집계 최다 반응 6개: " + (s.numbers || []).map(pad2).join(" · ") +
    " · 가장 세게 울린 음은 " + ((s.bestStep && s.bestStep.label) || "-"));
  return L;
}

/* AI 위원회·AI 최종 조율이 받을 짧은 브리프 — 결과 프롬프트에 그대로 실린다 */
function solfeggioBrief(summary, opts) {
  opts = opts || {};
  var s = summary || {};
  var stats = opts.stats || defaultStats();
  var brief = buildTuneBrief("solfeggio", s, opts);
  brief.statsRef = stats;
  return brief;
}

/* ═══════════════ v19 🎵 솔페지오 결과 보관 (lotto_solfeggio_v1) ═══════════════
   탭을 오가거나 앱을 새로 열어도 지난 9음계 스캔(음계별 반응 · 누적 순위 · AI 조율)이 남게 한다.
   저장은 화면에 필요한 만큼만 — 번호·반응 %·조율 리포트. */
var SOLFEGGIO_KEY = "lotto_solfeggio_v1";
function solfeggioSnapshot(summary) {
  if (!summary || !summary.ok) return null;
  return {
    at: summary.at || Date.now(),
    mode: "solfeggio",
    numbers: (summary.numbers || []).slice(),
    ranking: (summary.ranking || []).slice(0, 16).map(function (d) {
      return { n: d.n, count: d.count, sum: d.sum, bestPct: d.bestPct };
    }),
    bestStep: summary.bestStep || null,
    stepCount: summary.stepCount || (summary.steps || []).length,
    steps: (summary.steps || []).map(function (st) {
      return {
        order: st.order, hz: st.hz, label: st.label, name: st.name, emoji: st.emoji,
        color: st.color, meaning: st.meaning, topNumber: st.topNumber, topPct: st.topPct,
        numbers: (st.numbers || []).slice(),
        reactions: (st.reactions || []).map(function (r) { return { n: r.n, pct: r.pct }; })
      };
    }),
    tuned: (summary.tuned && summary.tuned.source) ? summary.tuned : null,
    fixed: (summary.fixed || []).slice(), excluded: (summary.excluded || []).slice(),
    note: summary.note || ""
  };
}
function loadSolfeggio() {
  var raw = storeGet(SOLFEGGIO_KEY, null);
  if (!raw || typeof raw !== "object") return null;
  if (!raw.steps || !raw.steps.length || !raw.numbers || raw.numbers.length !== LOTTO_PICK) return null;
  return raw;
}
function saveSolfeggio(summary) {
  var snap = solfeggioSnapshot(summary);
  if (!snap) return null;
  storeSet(SOLFEGGIO_KEY, snap);
  return snap;
}
function clearSolfeggio() { storeRemove(SOLFEGGIO_KEY); return null; }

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
    /* v25 — 패턴 균형 가드가 켜지면 가장 희귀한 후보 중에서도 합계·저고·홀짝이 균형 잡힌 조합만
       남긴다. 이변번호의 '희귀한 특징'(연속·구간 몰림·끝수 중복·낮은 AC) 자체는 그대로다. */
    if (opts.patternGuard === true && !patternGuardCheck(set).ok) return;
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

/* ═══════════════ v25 🎯 패턴 균형 가드 · 중복 차단 · 패턴 배지 ═══════════════
   1256회 구매복권 10게임 분석: 7게임이 합계 96 이하(역대 평균 138.4) · 1~22에 51/60개 몰림 ·
   같은 조합 3중복. 그래서 번호를 뽑을 때 역대 최다 분포 안으로 조합을 거르고(합계 100~175 ·
   저(1~22):고(23~45) 2:4~4:2 · 홀:짝 2:4~4:2), 같은 6개 조합이 두 번 나오지 않게 한다.
   ※ 회차마다 당첨 확률 자체는 어느 조합이나 같다. 이 필터는 극단 몰빵·중복 낭비를 줄이는
      용도이며 당첨 확률을 높이지 않는다. 토글로 끄면 예전처럼 아무 조합이나 뽑는다. */
var PATTERN_GUARD = {
  sumMin: 100, sumMax: 175, lowMax: 22,
  lowHighMin: 2, lowHighMax: 4, oddMin: 2, oddMax: 4,
  defaultOn: true, maxAttempts: 12
};
var PATTERN_GUARD_KEY = "lotto_pattern_guard_v1";
var PATTERN_GUARD_NOTE = "회차마다 당첨 확률 자체는 같습니다 — 합계·저고·홀짝 극단 몰빵과 중복 낭비를 막는 균형 필터입니다.";

function patternFeatures(numbers) {
  var nums = cleanResultNumbers(numbers);
  var sum = 0, odd = 0, low = 0, consec = 0;
  for (var i = 0; i < nums.length; i++) {
    sum += nums[i];
    if (nums[i] % 2 === 1) odd++;
    if (nums[i] <= PATTERN_GUARD.lowMax) low++;
    if (i > 0 && nums[i] - nums[i - 1] === 1) consec++;
  }
  var n = nums.length;
  var sumOk = sum >= PATTERN_GUARD.sumMin && sum <= PATTERN_GUARD.sumMax;
  var lowHighOk = low >= PATTERN_GUARD.lowHighMin && low <= PATTERN_GUARD.lowHighMax;
  var oddOk = odd >= PATTERN_GUARD.oddMin && odd <= PATTERN_GUARD.oddMax;
  return {
    numbers: nums, sum: sum, odd: odd, even: n - odd, low: low, high: n - low, consec: consec,
    sumOk: sumOk, lowHighOk: lowHighOk, oddOk: oddOk,
    ok: n === LOTTO_PICK && sumOk && lowHighOk && oddOk,
    missed: (sumOk ? 0 : 1) + (lowHighOk ? 0 : 1) + (oddOk ? 0 : 1)
  };
}

function patternGuardCheck(numbers) {
  var f = patternFeatures(numbers);
  var reasons = [];
  if (f.numbers.length !== LOTTO_PICK) {
    reasons.push("번호 " + LOTTO_PICK + "개가 아닙니다");
  } else {
    if (!f.sumOk) reasons.push("합계 " + f.sum + " (" + PATTERN_GUARD.sumMin + "~" + PATTERN_GUARD.sumMax + " 밖)");
    if (!f.lowHighOk) reasons.push("저:고 " + f.low + ":" + f.high + " (2:4~4:2 밖)");
    if (!f.oddOk) reasons.push("홀:짝 " + f.odd + ":" + f.even + " (2:4~4:2 밖)");
  }
  return { ok: f.numbers.length === LOTTO_PICK && f.ok, features: f, reasons: reasons };
}

/* 결과 카드·관심표에 붙는 한 줄 패턴 요약 — 예: "합 118 · 홀짝 4:2 · 저고 4:2 · 연번 1" */
function patternBadge(numbers) {
  var f = patternFeatures(numbers);
  if (f.numbers.length !== LOTTO_PICK) return "";
  return "합 " + f.sum + " · 홀짝 " + f.odd + ":" + f.even + " · 저고 " + f.low + ":" + f.high + " · 연번 " + f.consec;
}

/* 출처 메뉴·적용 룰 태그 — 관심표에 함께 저장해 나중에 어떤 메뉴/룰이 잘 맞았는지 본다 */
function patternSourceTag(mode, res) {
  var m = String(mode || (res && res.mode) || "");
  var r = res || {};
  if (m === "pair") {
    var nm = r.ruleName || (r.rule && pairRuleInfo(r.rule).name) || "";
    return "⚛️ 1:1 공명" + (nm ? " · " + nm : "");
  }
  if (m === "recent33") return "🏛️ AI 위원회";
  return MODE_LABEL[m] || FAVORITE_MODE_LABEL[m] || m;
}

/* 결과에 패턴 요약(불변)과 출처 태그를 붙인다 */
function stampPattern(res) {
  if (!res || !res.ok || !res.numbers) return res;
  res.pattern = patternFeatures(res.numbers);
  res.patternBadge = patternBadge(res.numbers);
  if (!res.sourceTag) res.sourceTag = patternSourceTag(res.mode, res);
  return res;
}

/* 스냅숏·저장용으로 가드 상태를 작게 줄인다 */
function patternGuardSnapshot(g) {
  if (!g || typeof g !== "object") return null;
  return {
    applied: !!g.applied, balanced: !!g.balanced, relaxed: !!g.relaxed,
    attempts: Number(g.attempts) || 0, reasons: (g.reasons || []).slice(0, 4).map(String)
  };
}

function loadPatternGuard() {
  var v = storeGet(PATTERN_GUARD_KEY, null);
  if (v === false) return false;
  if (v && typeof v === "object" && v.on === false) return false;
  return true; /* 기본 ON */
}

function savePatternGuard(on) {
  var v = !!on;
  storeSet(PATTERN_GUARD_KEY, { on: v });
  return v;
}

/* ═══════════════ 통합 발급 ═══════════════ */

function issueSet(mode, opts) {
  opts = opts || {};
  opts.stats = opts.stats || defaultStats();
  var generate = function (o) {
    if (mode === "freq") return runFrequency(o);
    if (mode === "anomaly") return runAnomaly(o);
    if (mode === "toad") return runToad(o);
    /* v21 — 1:1 공명 발급은 최근 9회차 일괄 스캔(runPairRounds)을 기본으로 한다.
       직전 1회차만 스캔하는 runPair 는 그대로 남아 있다(테스트·호환). */
    if (mode === "pair") return runPairRounds(o);
    return runMultiUniverse(o);
  };
  var guardOn = opts.patternGuard == null ? PATTERN_GUARD.defaultOn : !!opts.patternGuard;
  if (!guardOn) {
    var plain = generate(opts);
    if (plain && plain.ok) {
      stampPattern(plain);
      plain.patternGuard = { applied: false, balanced: patternGuardCheck(plain.numbers).ok, relaxed: false, attempts: 1, reasons: [] };
    }
    return plain;
  }
  var attempts = Math.max(1, Number(opts.patternAttempts) || (mode === "anomaly" ? 3 : (mode === "pair" ? 8 : PATTERN_GUARD.maxAttempts)));
  var baseSeed = opts.seed == null ? (Date.now() + "|" + Math.random()) : opts.seed;
  var best = null, bestMissed = 99, bestChk = null, lastFail = null;
  for (var a = 0; a < attempts; a++) {
    var o = {};
    for (var k in opts) if (Object.prototype.hasOwnProperty.call(opts, k)) o[k] = opts[k];
    o.seed = a === 0 ? baseSeed : (baseSeed + "|pg" + a);
    /* 이변번호는 '가장 희귀한 조합'을 찾는 메뉴라 후보를 고를 때부터 균형 조건을 걸어야 한다 */
    if (mode === "anomaly") o.patternGuard = true;
    var res = generate(o);
    if (!res || !res.ok) { lastFail = res; continue; }
    var chk = patternGuardCheck(res.numbers);
    if (chk.ok) {
      stampPattern(res);
      res.patternGuard = { applied: true, balanced: true, relaxed: false, attempts: a + 1, reasons: [] };
      return res;
    }
    if (chk.features.missed < bestMissed) { best = res; bestMissed = chk.features.missed; bestChk = chk; }
  }
  if (!best) return lastFail || { ok: false, message: "번호를 만들지 못했습니다." };
  stampPattern(best);
  best.patternGuard = {
    applied: true, balanced: false, relaxed: true, attempts: attempts,
    reasons: (bestChk && bestChk.reasons ? bestChk.reasons.slice() : [])
  };
  return best;
}

function issueGames(mode, opts) {
  opts = opts || {};
  var games = clamp(Number(opts.games) || 1, 1, 5);
  var sel = normalizeSelection(opts.fixed, opts.excluded);
  if (!sel.ok) return { ok: false, message: sel.message };
  var baseSeed = opts.seed == null ? (Date.now() + "|" + Math.random()) : opts.seed;
  var guardOn = opts.patternGuard == null ? PATTERN_GUARD.defaultOn : !!opts.patternGuard;
  var results = [];
  var seen = {};
  var dupAvoided = 0, dupUnavoidable = 0, relaxed = 0;
  var maxTries = Math.max(8, Number(opts.dedupeAttempts) || (mode === "pair" ? 16 : (mode === "anomaly" ? 24 : 48)));
  for (var g = 0; g < games; g++) {
    var attempt = 0, res = null, key = "", dup = false;
    do {
      res = issueSet(mode, {
        fixed: sel.fixed, excluded: sel.excluded, stats: opts.stats,
        hz: opts.hz, rule: opts.rule, patternGuard: guardOn,
        seed: baseSeed + "|g" + g + "|a" + attempt,
        trials: opts.trials || Math.max(2200, Math.round(11000 / games))
      });
      attempt++;
      if (!res || !res.ok) break;
      key = res.numbers.slice().sort(function (a, b) { return a - b; }).join(",");
      dup = !!seen[key];
    } while (dup && attempt < maxTries);
    if (!res || !res.ok) return res;
    if (dup) { dupUnavoidable++; res.duplicate = true; }
    else { seen[key] = 1; if (attempt > 1) dupAvoided++; }
    if (res.patternGuard && res.patternGuard.relaxed) relaxed++;
    stampPattern(res);
    results.push(res);
  }
  return {
    ok: true, mode: mode, games: results, fixed: sel.fixed, excluded: sel.excluded,
    patternGuard: { applied: guardOn, relaxed: relaxed > 0, relaxedCount: relaxed },
    dedupe: { avoided: dupAvoided, unavoidable: dupUnavoidable, unique: Object.keys(seen).length }
  };
}

/* ═══════════════ AI 제공사 ═══════════════ */

var PROVIDERS = {
  gemini: {
    id: "gemini", label: "Gemini", short: "G", color: "#8ab4f8", free: true,
    /* v18 — 실기기 LTE 에서 gemini-3.6-flash 가 12초 안에 답하지 못해 「연결 테스트 실패」가
       났다. 기본은 빠르고 안정적인 2.5-flash-lite 로 두고, 3.6-flash 는 드롭다운에 그대로 남긴다. */
    model: "gemini-2.5-flash-lite",
    /* 드롭다운 후보 — 자동 우회 목록(무료 예비 모델)을 그대로 고를 수 있게 둔다 */
    models: ["gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-2.0-flash", "gemini-2.0-flash-lite", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.8-flash"],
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
  if (ctx.hz) {
    /* v20: 기본 주파수가 🌍🌌 은하×지구(cosmic)가 되어 문자열 hz 도 사람이 읽는 이름으로 넘긴다 */
    var _fp = frequencyProfile(ctx.hz);
    lines.push("- 공명 주파수: " + (_fp && _fp.cosmic ? "🌍🌌 은하×지구 (은하 1,420.4MHz × 지구 슈만 7.83Hz)" : (_fp ? _fp.label : ctx.hz + "Hz")));
  }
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

/* v18 — Google 은 `AQ.` 로 시작하는 새 형식 키를 **AI Studio 키**와 **Vertex AI express 키**
   두 가지로 발급한다. 꼬리표만 보고 aiplatform 으로 보내면 Studio 키가 401로 죽고,
   반대로 Studio 로만 보내면 express 키가 죽는다. 그래서 AQ. 키는 두 주소를 모두 만들어 두고
   인증이 막혔을 때만 다음 주소로 넘긴다(둘 다 contents[].role = "user" 를 꼭 넣는다). */
var VERTEX_EXPRESS_ENDPOINT = "https://aiplatform.googleapis.com/v1/publishers/google/models/";
function isGoogleAuthKey(key) { return /^AQ\./.test(String(key || "")); }
function vertexExpressRequest(model, key, prompt, maxTokens) {
  var mt = maxTokens || 500;
  return {
    url: VERTEX_EXPRESS_ENDPOINT + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(key),
    host: "vertex",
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
var GEMINI_FALLBACK_MODELS = ["gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-2.0-flash", "gemini-2.0-flash-lite", "gemini-3.5-flash-lite"];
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
/* 응답 시간 안에 답이 오지 않은 경우(AbortError → status 0 + "시간 초과" 문구)인지 */
function aiTimeoutError(err) {
  if (!err) return false;
  if (err.timeout) return true;
  if (err.name === "AbortError") return true;
  if (err.status === 0 && /시간\s*초과|timeout|timed out|늦어/i.test(String(err.detail || "") + " " + String(err.message || ""))) return true;
  return false;
}
/* 같은 모델을 다시 부르지 않고, 빈 답변·모델 미지원·혼잡·무료 한도 초과·시간 초과일 때 다음 모델로 넘어간다 */
function aiShouldFallback(err, providerId) {
  if (!err) return false;
  if (aiAuthFailure(err)) return false;
  if (typeof err.name === "string" && err.name === "AbortError") return false;
  if (err.empty) return true;
  /* v18 — 응답 시간 초과(status 0)도 예비 모델로 넘어간다.
     전에는 12초에 끊기면 그 자리에서 바로 실패해, 다른 무료 모델은 한 번도 써 보지 못했다. */
  if (aiTimeoutError(err)) return true;
  if (providerId === "gemini") {
    if (GEMINI_FALLBACK_STATUS.indexOf(err.status) >= 0) return true;
    if (aiQuotaExceeded(err)) return true;
  }
  return err.status === 400 || err.status === 404 || err.status === 422;
}

/* 한 번 부를 때 실제로 시도할 주소 목록 — 보통 1개, AQ. Gemini 키만 AI Studio → Vertex express */
function aiRequestVariants(providerId, model, clean, prompt, maxTokens) {
  var first = providerRequest(providerId, model, clean, prompt, maxTokens);
  first.host = providerId === "gemini" ? "studio" : providerId;
  if (providerId === "gemini" && isGoogleAuthKey(clean)) {
    return [first, vertexExpressRequest(model, clean, prompt, maxTokens)];
  }
  return [first];
}
/* 주소가 틀려 막힌 오류(401/403 · ACCESS_TOKEN_TYPE_UNSUPPORTED)만 다음 주소로 넘어간다.
   할당량·시간 초과는 주소를 바꿔도 같으므로 여기서 재시도하지 않는다(모델 우회가 따로 처리). */
function aiHostRetryable(err) {
  if (!err) return false;
  if (err.status === 401 || err.status === 403) return true;
  return /ACCESS_TOKEN_TYPE_UNSUPPORTED|API_KEY_INVALID|API keys are not supported/i
    .test(String(err.detail || "") + " " + String(err.message || ""));
}

function callAIOnce(providerId, model, clean, prompt, opts) {
  var p = PROVIDERS[providerId];
  var variants = aiRequestVariants(providerId, model, clean, prompt, opts.maxTokens);
  var ms = opts.timeout || 25000;
  var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  var timer = null;
  var signal = ctrl ? ctrl.signal : undefined;
  if (opts.signal) {
    signal = opts.signal;
  }
  if (timer === null && !opts.signal && ctrl) {
    timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms);
  }
  var vi = 0;
  function run() {
    var req = variants[vi++];
    var fetchInit = {};
    for (var k in req.init) if (Object.prototype.hasOwnProperty.call(req.init, k)) fetchInit[k] = req.init[k];
    fetchInit.signal = signal;
    return fetch(req.url, fetchInit).then(function (res) {
      return res.text().then(function (raw) {
        var data = {};
        try { data = JSON.parse(raw); } catch (e) {}
        if (!res.ok) {
          var httpErr = apiError(res.status, apiErrorMessage(res.status, raw), p.label);
          /* Google 은 왜 막혔는지를 error.details[].reason 에 담아 준다(예: ACCESS_TOKEN_TYPE_UNSUPPORTED).
             이 문구까지 남겨야 AQ. 키가 "이 API 에 연결되지 않음"인지 구분해 안내할 수 있다. */
          var reason = data && data.error && data.error.details && data.error.details[0] && data.error.details[0].reason;
          if (reason) {
            httpErr.reason = String(reason);
            httpErr.detail = String(httpErr.detail || "") + " (" + String(reason) + ")";
          }
          throw httpErr;
        }
        var text = extractAIText(providerId, data);
        if (!text) {
          var emptyErr = apiError(0, "AI가 빈 답변을 보냈습니다. 모델을 바꿔 보세요.", p.label);
          emptyErr.empty = true;
          throw emptyErr;
        }
        return { text: text, model: model, provider: providerId, host: req.host || "" };
      });
    }).catch(function (err) {
      if (err && err.name === "AbortError") throw apiError(0, "AI 응답이 늦어 시간 초과했습니다. 다시 시도해 주세요.", p.label);
      if (err && err.status !== undefined) {
        if (vi < variants.length && aiHostRetryable(err)) return run();
        throw err;
      }
      /* 네트워크·CORS처럼 주소 문제인 경우도 다른 주소를 한 번 더 */
      var netErr = apiError(0, (p.label + " 연결 실패 — " + (err && err.message ? err.message : "네트워크/CORS 차단")), p.label);
      if (vi < variants.length) return run();
      throw netErr;
    });
  }
  return run().finally(function () {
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
  /* v18 — 모델을 갈아타는 동안에도 전체 기다림을 묶어 둔다. 시간 초과로 예비 모델까지
     넘어가게 되었으니, 상한이 없으면 느린 모델 다섯 개를 이어 부르며 몇 분씩 잡아먹는다. */
  var t0 = Date.now();
  var baseTimeout = Number(opts.timeout) || 25000;
  var totalMs = Number(opts.totalTimeout) || Math.max(baseTimeout + 8000, baseTimeout * 2);
  function attempt() {
    if (idx >= chain.length) return Promise.reject(lastErr || apiError(0, p.label + " 응답이 비어 있습니다.", p.label));
    var left = totalMs - (Date.now() - t0);
    if (left < 1200) {
      return Promise.reject(finishAIError(providerId, lastErr ||
        apiError(0, p.label + " 응답이 늦어 시간 초과했습니다. 다시 시도해 주세요.", p.label), tried));
    }
    var useModel = chain[idx++];
    tried.push(useModel);
    var once = { timeout: Math.min(baseTimeout, left), maxTokens: opts.maxTokens, signal: opts.signal };
    return callAIOnce(providerId, useModel, clean, prompt, once).then(function (out) {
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
/* v18 — 모바일 LTE 에서 12초는 짧았다(실기기 screenshot: 12초 timeout). 기본 18초로 늘리고,
   예비 모델까지 고려해 전체는 그보다 조금 더 준다. */
var AI_TEST_TIMEOUT_MS = 18000;

function aiTestErrorText(providerId, err) {
  var p = PROVIDERS[providerId];
  var label = p ? p.label : "AI";
  if (!err) return "알 수 없는 오류가 났습니다.";
  /* v18 — AQ. 새 형식 키가 이 API에 연결되지 않은 경우(ACCESS_TOKEN_TYPE_UNSUPPORTED)는
     "키가 틀렸다"가 아니라 "새 키를 만들어 달라"로 정확히 안내한다. */
  if (/ACCESS_TOKEN_TYPE_UNSUPPORTED/i.test(String(err.detail || "") + " " + String(err.message || ""))) {
    return label + " AQ. 키가 이 API에 연결되지 않았습니다 — AI Studio(aistudio.google.com/apikey)에서 새 키를 만들어 다시 넣어 주세요.";
  }
  if (aiAuthFailure(err)) return "키가 유효하지 않습니다 — " + label + " 키를 다시 복사해 붙여넣어 주세요.";
  if (aiQuotaExceeded(err)) return "무료 할당량(quota)이 찼습니다 — 잠시 뒤 다시 시도해 주세요.";
  /* v18 — 느린 모델을 "네트워크 오류"로 오해하지 않게 따로 알린다 */
  if (aiTimeoutError(err)) return label + " 응답이 제한 시간 안에 오지 않았습니다 — 잠시 뒤 다시 시도하거나 모델을 바꿔 주세요.";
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
  var timeoutMs = Number(opts.timeout) || AI_TEST_TIMEOUT_MS;
  return callAI(providerId, clean, model, opts.prompt || AI_TEST_PROMPT,
    {
      timeout: timeoutMs, maxTokens: opts.maxTokens || 24,
      /* v18 — 한 모델이 느려 시간 초과하면 예비 모델까지 써 볼 수 있게 전체 여유를 둔다 */
      totalTimeout: Number(opts.totalTimeout) || (timeoutMs + 12000)
    }).then(function (out) {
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

/* ═══════════════ v15 🤖 프랙탈 실시간 조율 — 번호를 뽑는 순간 AI가 파동을 잡는다 ═══════════════
   김규봉님 구상: "주파수 추출방식 두 메뉴에서 AI를 투입시켜 … AI가 직접적으로 번호추출 시
   우주 주파수·지구 주파수·각 주파수를 실제 작동하게 하는 방식"
   · ① 프랙탈 파동 엔진이 상위 공명 후보군과 대·중·미시 에너지, 은하/지구/선택 주파수
     위상을 실시간으로 측정해 AI 에게 넘긴다 (freq 상위 14개 · pair 는 직전 6개의 4개씩).
   · ② 연결된 AI(설정 기본 키 → 다른 제공사 키 → 위원회 슬롯 키 순서로 자동 탐색,
     Gemini 무료 한도(429)는 기존 자동 모델 우회를 그대로 탄다)가 그 수치를 해석해 최종
     6개(1:1 공명은 번호별 짝 1개)와 현장 공명 리포트를 돌려준다.
   · ③ 키가 없거나 네트워크·시간 초과·해석 실패 시에는 내장 프랙탈 엔진이 같은 후보군으로
     매끄럽게 폴백한다 — 결과에 「🤖 AI 실시간 조율」과 「🌀 내장 프랙탈 엔진」이 분명히 갈린다. */
var TUNE_FREQ_CANDIDATES = 14;
var TUNE_PAIR_CANDIDATES = 4;
/* v18 — Gemini 무료 모델 자동 우회(최대 6개 모델)와 추론 모델(gpt-oss-20b 등)의
   긴 응답이 중간에 잘리지 않도록 한 키에 주는 시간과 토큰을 넉넉히 늘렸다. */
var TUNE_TIMEOUT_MS = 28000;
var TUNE_MAX_TOKENS = 1400;
/* 여러 키를 이어서 시도할 때의 전체 상한 · 다음 키를 시도할 최소 남은 시간 */
var TUNE_TOTAL_BUDGET_MS = 60000;
var TUNE_MIN_ATTEMPT_MS = 2500;

function nowMs() { return (typeof Date !== "undefined" && Date.now) ? Date.now() : 0; }
function r2(v) { return Math.round((Number(v) || 0) * 100) / 100; }
function pctW(v) { return Math.round((Number(v) || 0) * 1000) / 10 + "%"; }

/* 사용할 수 있는 AI 키를 자동으로 찾는다 — 설정의 기본 제공사부터, 그다음 다른 제공사,
   마지막으로 AI 위원회 슬롯에 넣어 둔 키까지. 하나도 없으면 빈 목록. */
function tuneKeyProviders(keys, committee) {
  var out = [], seen = {};
  function push(id, slot, source) {
    if (!PROVIDERS[id]) return;
    var key = cleanKeyText(slot && slot.key);
    if (!key) return;
    var sig = id + "|" + key;
    if (seen[sig]) return;
    seen[sig] = 1;
    out.push({
      id: id, provider: PROVIDERS[id], key: key,
      model: (slot && slot.model) || PROVIDERS[id].model || "",
      source: source || "⚙️ 설정"
    });
  }
  var ap = activeProvider(keys);
  if (ap.key) push(ap.id, { key: ap.key, model: ap.model }, "⚙️ 설정");
  for (var i = 0; i < PROVIDER_ORDER.length; i++) {
    var id = PROVIDER_ORDER[i];
    var slot = keys && keys.providers && keys.providers[id];
    if (slot && slot.key) push(id, slot, "⚙️ 설정");
  }
  var c = committee || defaultCommittee();
  for (var s = 0; s < (c.slots || []).length; s++) {
    var cs = c.slots[s];
    if (cs && cleanKeyText(cs.key)) push(cs.provider, { key: cs.key, model: cs.model }, "🏛️ 위원회 " + (s + 1) + "번 슬롯");
  }
  return out;
}

/* 발급된 결과에서 AI 에게 넘길 프랙탈 브리프를 만든다 — 화면·테스트·프롬프트가 같은 값을 본다. */
function buildTuneBrief(mode, game, opts) {
  opts = opts || {};
  var stats = opts.stats || defaultStats();
  var lastDraw = (stats.draws && stats.draws.length) ? stats.draws[stats.draws.length - 1] : null;
  var brief = {
    mode: mode, at: nowMs(), phi: PHI, goldenAngle: GOLDEN_ANGLE_DEG,
    weights: (game && game.fractal && game.fractal.weights) ? game.fractal.weights : fractalWeights(),
    statsLine: stats.N.toLocaleString() + "회 역대 데이터 · 최신 " + stats.latestNo + "회 · 평균 합계 " + Math.round(stats.sumAvg),
    latest: lastDraw ? { no: lastDraw.no, nums: (lastDraw.nums || []).slice(), bonus: lastDraw.bonus || 0 } : null,
    fixed: ((opts.fixed || (game && game.fixed) || []) || []).slice(),
    excluded: ((opts.excluded || (game && game.excluded) || []) || []).slice(),
    energies: (game && game.fractal && game.fractal.energies) ? game.fractal.energies : { micro: 0, mid: 0, macro: 0 },
    statsRef: stats
  };
  if (mode === "freq") {
    var prof = frequencyProfile(game && game.hz);
    brief.hz = game && game.hz != null ? game.hz : COSMIC_HZ;
    brief.hzLabel = prof.label; brief.hzFamily = prof.family; brief.cosmic = !!(game && game.cosmic);
    /* v16 🪐 선택한 행성의 이름·고유 Hz 를 그대로 넘긴다 */
    brief.planet = (game && game.planet) ? {
      id: game.planet.id, name: game.planet.name, emoji: game.planet.emoji,
      hz: game.planet.hz, kind: game.planet.kind, alt: game.planet.alt == null ? null : game.planet.alt,
      desc: game.planet.desc || ""
    } : null;
    brief.planetGain = (game && game.planets && game.planets.gain != null) ? game.planets.gain : PLANET_GAIN;
    brief.background = { galaxy: GALAXY_MHZ, earth: EARTH_SCHUMANN_HZ, frequency: brief.hz };
    brief.phases = (game && game.phases && game.phases.galaxy != null) ? game.phases : fractalPhase(opts.seed);
    brief.candidates = ((game && game.candidates) || []).slice(0, TUNE_FREQ_CANDIDATES);
    brief.echo = (game && game.echo) ? { span: game.echo.span, last: game.echo.last, numbers: (game.echo.numbers || []).slice(0, 8) } : null;
    brief.top = ((game && game.top) || []).slice();
  } else if (mode === "pair") {
    brief.round = (game && game.round) || 0;
    brief.sources = ((game && game.sources) || []).slice();
    brief.background = { galaxy: GALAXY_MHZ, earth: EARTH_SCHUMANN_HZ };
    brief.phases = (game && game.fractalPhase) ? game.fractalPhase : fractalPhase(opts.seed);
    /* 🛰️ v17 — 1:1 공명 뒤의 작은 태양계 10천체를 AI 에게도 그대로 보낸다 */
    brief.planetGain = (game && game.planets && game.planets.gain != null) ? game.planets.gain : PAIR_PLANET_GAIN;
    brief.planets = (game && game.planets) ? {
      active: !!game.planets.active, epoch: Number(game.planets.epoch) || 0,
      energy: Number(game.planets.energy) || 0,
      list: (game.planets.list || []).map(function (pl) {
        return { id: pl.id, name: pl.name, emoji: pl.emoji, hz: pl.hz, kind: pl.kind, moonOf: pl.moonOf || null };
      }),
      angles: (game.planets.angles || []).map(function (a) { return Math.round(Number(a) * 100) / 100; })    } : {
      active: false, epoch: 0, energy: 0,
      list: PLANET_FREQUENCIES.map(function (pl) {
        return { id: pl.id, name: pl.name, emoji: pl.emoji, hz: pl.hz, kind: pl.kind, moonOf: pl.moonOf || null };
      }),
      angles: []
    };
    brief.sourcesBrief = ((game && game.candidatesBySource) || []).slice(0, PAIR_SOURCES).map(function (s) {
      return { from: s.from, candidates: (s.candidates || []).slice(0, TUNE_PAIR_CANDIDATES) };
    });
    brief.steps = (game && game.steps) || PAIR_STEPS;
    brief.span = (game && game.span) || PAIR_SPAN;
    brief.phaseRef = (game && game.phases) || null;
    /* v21 — 최근 9회차 일괄 스캔 결과면 AI 에게도 9세트의 1:1 공명 조합과 누적 순위를 넘긴다 */
    if (game && game.rounds && game.rounds.length) {
      var p9 = pairNineSummary(game);
      brief.pairNine = true;
      brief.pairRounds = p9.rounds.map(function (rd) {
        return {
          round: rd.round, sources: rd.sources.slice(), numbers: rd.numbers.slice(),
          pairs: rd.pairs.map(function (p) { return { from: p.from, to: p.to, pct: p.pct }; })
        };
      });
      brief.pairTop = p9.topNumbers.slice();
      brief.recommended = p9.recommended.slice();
      brief.avgPct = p9.avgPct;
      brief.roundCount = p9.count;
      brief.roundSpan = p9.span;
      var maxP9 = 1, kP9;
      for (kP9 = 0; kP9 < p9.ranking.length; kP9++) {
        var rv9 = (p9.ranking[kP9].pct != null && p9.ranking[kP9].pct > 0) ? p9.ranking[kP9].pct : p9.ranking[kP9].sumPct;
        if (rv9 > maxP9) maxP9 = rv9;
      }
      brief.pairRule = p9.rule; brief.pairRuleName = p9.ruleName; brief.pairRuleTag = p9.ruleTag;
      brief.pairRuleLabel = p9.ruleLabel; brief.pairRuleDesc = p9.ruleDesc;
      brief.candidates = p9.ranking.slice(0, TUNE_FREQ_CANDIDATES).map(function (d) {
        var code = numberCode(d.n);
        var pv9 = (d.pct != null && d.pct > 0) ? d.pct : d.sumPct;
        return {
          n: d.n, score: Math.round((pv9 / maxP9) * 10000) / 10000,
          pct: Math.round((pv9 / maxP9) * 1000) / 10,
          layers: { micro: 0, mid: 0, macro: 0 },
          count: d.count, sumPct: d.sumPct, avgPct: d.avgPct,
          dominant: (d.count ? "9회차 중 " + d.count + "회 공명" : (p9.ruleName + " 상위")),
          hz: code.hz, harmonic: code.harmonic
        };
      });
      brief.top = p9.recommended.slice();
    }
  } else if (mode === "solfeggio") {
    /* v19 🎵 솔페지오 9음계 — 9단계 반응 표와 누적 순위를 그대로 AI 에 넘긴다 */
    var rows = (game && game.steps) || [];
    brief.background = { galaxy: GALAXY_MHZ, earth: EARTH_SCHUMANN_HZ };
    brief.phases = fractalPhase(opts.seed == null ? "solfeggio" : opts.seed);
    brief.solfeggio = {
      steps: rows.map(function (st) {
        return {
          order: st.order, hz: st.hz, label: st.label, name: st.name, meaning: st.meaning,
          topNumber: st.topNumber, topPct: st.topPct,
          reactions: (st.reactions || []).map(function (r) { return { n: r.n, pct: r.pct }; })
        };
      }),
      ranking: ((game && game.ranking) || []).slice(0, 16).map(function (d) {
        return { n: d.n, count: d.count, sum: d.sum, bestPct: d.bestPct };
      }),
      bestStep: (game && game.bestStep) || null,
      stepCount: (game && game.stepCount) || rows.length
    };
    var maxSum = 0, kk;
    for (kk = 0; kk < (game && game.ranking ? game.ranking.length : 0); kk++) if (game.ranking[kk].sum > maxSum) maxSum = game.ranking[kk].sum;
    maxSum = maxSum || 1;
    brief.top = ((game && game.numbers) || []).slice();
    brief.candidates = ((game && game.ranking) || []).slice(0, TUNE_FREQ_CANDIDATES).map(function (d) {
      var code = numberCode(d.n);
      return {
        n: d.n, score: Math.round((d.sum / maxSum) * 10000) / 10000,
        pct: Math.round((d.sum / maxSum) * 1000) / 10,
        layers: { micro: 0, mid: 0, macro: 0 },
        count: d.count, sum: d.sum,
        dominant: "솔페지오 " + d.count + "음",
        hz: code.hz, harmonic: code.harmonic
      };
    });
  }
  return brief;
}

/* AI 에게 보내는 프롬프트 — 수치(위상·층별 에너지·후보·공명도)를 그대로 싣고 JSON 만 받는다. */
function tunePrompt(brief) {
  var L = [];
  var w = brief.weights || fractalWeights();
  var e = brief.energies || {};
  L.push("너는 로또 6/45 '프랙탈 우주 조율사'다. 한국어로 짧고 생생하게, 현장 중계 말투로 말한다.");
  L.push("아래는 앱의 프랙탈 파동 엔진이 방금 측정한 실시간 수치다. 너는 이 파동을 해석해 최종 번호를 직접 조율한다.");
  L.push("");
  L.push("- 모드: " + (MODE_LABEL[brief.mode] || brief.mode) + (brief.hzLabel ? " · " + brief.hzLabel + " (" + brief.hzFamily + ")" : ""));
  L.push("- 바탕 파동: 은하 수소선 " + GALAXY_MHZ.toLocaleString() + "MHz(위상 " + r2(brief.phases.galaxy) + "rad) × 지구 슈만 공명 " + EARTH_SCHUMANN_HZ + "Hz(위상 " + r2(brief.phases.earth) + "rad)" +
    (brief.hz ? " × 선택 주파수 " + (brief.cosmic ? "🌍🌌 은하×지구" : brief.hz + "Hz") + "(위상 " + r2(brief.phases.freq) + "rad)" : ""));
  L.push("- 프랙탈 3층 몫: 미시 " + pctW(w.micro) + " · 중주기 " + pctW(w.mid) + " · 대주기 " + pctW(w.macro) + " (미시:중주기:대주기 = φ²:φ:1, 황금각 " + GOLDEN_ANGLE_DEG.toFixed(1) + "°)");
  if (brief.planet) {
    L.push("- 🪐 선택 행성: " + brief.planet.emoji + " " + brief.planet.name + " " + brief.planet.hz.toFixed(2) + "Hz" +
      (brief.planet.alt ? " + " + brief.planet.alt + "Hz(지구 슈만)" : "") + " — " + (brief.planet.desc || "") +
      " · 열한 천체 중 이 행성의 음이 지형을 끌어올리는 중");
  }
  L.push("- 🪐 행성대 배경: " + PLANET_FREQUENCIES.length + "개 천체가 자기 고유주파수(126.22~221.23Hz)로 공전하며 최종 점수의 " + Math.round((brief.planetGain == null ? PLANET_GAIN : brief.planetGain) * 100) + "%를 은은하게 더한다");
  /* 솔페지오는 층별 세기 대신 9음계 반응 표를 자료로 쓴다 */
  if (brief.mode !== "solfeggio") {
    L.push("- 이번 장 층별 평균 세기: 대주기 " + (e.macro == null ? "?" : e.macro) + " · 중주기 " + (e.mid == null ? "?" : e.mid) + " · 미시 " + (e.micro == null ? "?" : e.micro));
  }
  if (brief.mode === "freq") {
    if (brief.echo) L.push("- 중주기 잔향: 최근 " + brief.echo.span + "회 · 직전 " + brief.echo.last + "회 코드 " + (brief.echo.numbers || []).join("·"));
    var cands = (brief.candidates || []).map(function (c, i) {
      return (i + 1) + ") " + pad2(c.n) + " 점수" + c.score + " [미시" + c.layers.micro + " 중주기" + c.layers.mid + " 대주기" + c.layers.macro + "] " + c.hz + "Hz·" + c.harmonic + "배음";
    });
    L.push("- 엔진 상위 후보 " + cands.length + "개: " + cands.join(" / "));
  } else if (brief.mode === "solfeggio") {
    var sol = brief.solfeggio || {};
    L.push("- 🎵 솔페지오 9음계를 174Hz(근본) → 963Hz(왕관)까지 한 음씩 순서대로 흘려보낸 결과다. 여러 음에서 동시에 반응한 번호가 핵심이다.");
    (sol.steps || []).forEach(function (st) {
      L.push("  " + st.order + "음 " + st.label + " " + st.name + "(" + st.meaning + ") — 최고 " + pad2(st.topNumber) + "(" + st.topPct + "%) · 반응 " +
        (st.reactions || []).map(function (r) { return pad2(r.n) + "(" + r.pct + "%)"; }).join(" "));
    });
    L.push("- 9음계 누적 순위: " + (sol.ranking || []).map(function (d) {
      return pad2(d.n) + "(" + d.count + "음·" + Math.round(d.sum) + "%)";
    }).join(" / "));
    L.push("- 엔진 집계 최다 반응: " + (brief.top || []).map(pad2).join("·") + " · 가장 세게 울린 음 " + ((sol.bestStep && sol.bestStep.label) || "-"));
  } else if (brief.mode === "pair") {
    if (brief.pairNine) {
      L.push("- ⚛️ 최근 " + (brief.roundCount || (brief.pairRounds || []).length) + "회차(" + (brief.roundSpan || "") + "회) 1:1 공명 조합 — 회차마다 당첨번호 6개가 저마다 가장 강하게 공명한 짝 6개를 락온한 결과다.");
      L.push("- ⚛️ 선택 룰: " + (brief.pairRuleLabel || pairRuleDisplay(brief.pairRule || PAIR_RULE_DEFAULT)) + " — " + (brief.pairRuleDesc || ""));
      (brief.pairRounds || []).forEach(function (rd) {
        L.push("  " + rd.round + "회 당첨 " + rd.sources.map(pad2).join("·") + " → 공명 조합 " + rd.numbers.map(pad2).join("·") +
          " [" + rd.pairs.map(function (p) { return pad2(p.from) + "→" + pad2(p.to) + " " + Number(p.pct).toFixed(1) + "%"; }).join(", ") + "]");
      });
      L.push("- 9회차 누적 공명 순위: " + (brief.candidates || []).map(function (c) {
        return pad2(c.n) + "(" + (c.count ? c.count + "회·" : "") + c.pct + "%)";
      }).join(" / "));
      L.push("- 엔진 추천 조합: " + (brief.recommended || brief.top || []).map(pad2).join("·") + " · 9회차 평균 공명도 " + brief.avgPct + "%");
    } else {
      L.push("- 발신원: 직전 " + brief.round + "회 당첨 " + (brief.sources || []).map(pad2).join("·") + " — 각 번호가 고유 주파수 코드로 파동을 낸다.");
      L.push("- 🛰️ 10행성 공전 배경파: " + (brief.planets && brief.planets.list ? brief.planets.list.map(function (pl, i) {
        var a = (brief.planets.angles && brief.planets.angles[i] != null) ? brief.planets.angles[i] : null;
        return pl.emoji + " " + pl.name + " " + pl.hz.toFixed(2) + "Hz" + (a == null ? "" : "(위상 " + a + "rad)");
      }).join(" · ") : "10개 천체") +
        " — 이 천체들이 직전 " + (brief.planets && brief.planets.epoch ? brief.planets.epoch : brief.round) + "회 시점 궤도에 서서 후보 번호의 공명도에 " +
        Math.round((brief.planetGain == null ? PAIR_PLANET_GAIN : brief.planetGain) * 100) + "% 를 은은하게 더한다.");
      (brief.sourcesBrief || []).forEach(function (sb) {
        L.push("  " + pad2(sb.from) + " → " + (sb.candidates || []).map(function (c) {
          return pad2(c.to) + "(" + c.pct + "% · 미시" + c.layers.micro + "/중주기" + c.layers.mid + "/대주기" + c.layers.macro +
            (c.planet != null ? " · 🛰️" + c.planet : "") + ")";
        }).join(", "));
      });
    }
  }
  L.push("- 데이터: " + brief.statsLine);
  if (brief.fixed && brief.fixed.length) L.push("- 반드시 포함할 고정수: " + brief.fixed.join(", "));
  if (brief.excluded && brief.excluded.length) L.push("- 절대 넣지 말 제외수: " + brief.excluded.join(", "));
  L.push("");
  if (brief.mode === "freq") {
    L.push("규칙: 번호 6개, 1~45 정수, 서로 다르게, 오름차순. 상위 후보를 중심으로 고르되 후보 밖에서 1개까지는 네 판단으로 골라도 된다.");
    L.push("출력: 다른 말 없이 JSON 한 줄만.");
    L.push('{"numbers":[12,18,24,31,37,42],"report":"은하·지구 프랙탈 2차 파동에서 포착… (현장 중계 2문장)","tune":{"layer":"중주기","phase":0.42,"picks":[{"n":12,"layer":"미시","why":"짧은 이유"}]}}');
  } else if (brief.mode === "solfeggio") {
    L.push("규칙: 번호 6개, 1~45 정수, 서로 다르게, 오름차순. 여러 음계에서 함께 반응한 번호(누적 1위)를 우선하고, 한 음에서만 강했던 번호는 한두 개까지만 반영한다.");
    L.push("출력: 다른 말 없이 JSON 한 줄만.");
    L.push('{"numbers":[7,16,23,28,34,41],"report":"174~963Hz를 한 음씩 흘려보내며 7음에서 함께 울린 번호를 잡았다… (현장 중계 2문장)","tune":{"layer":"솔페지오 8음","picks":[{"n":7,"why":"짧은 이유"}]}}');
  } else if (brief.pairNine) {
    L.push("규칙: 번호 6개, 1~45 정수, 서로 다르게, 오름차순. 선택한 룰(" + (brief.pairRuleName || "최근 가중감쇠") + ")이 매긴 번호별 공명 순위와 엔진 추천 조합을 근거로, 최근 9회차 1:1 공명 조합(회차별 공명 짝 9세트)에서 가장 많이·세게 공명한 번호를 조합해 다음 회차 번호 6개를 선별한다.");
    L.push("출력: 다른 말 없이 JSON 한 줄만.");
    L.push('{"numbers":[7,16,23,28,34,41],"report":"최근 9회차 1:1 공명 조합에서 겹친 번호를 잡았다… (현장 중계 2문장)","tune":{"layer":"대주기","picks":[{"n":7,"why":"짧은 이유"}]}}');
  } else {
    L.push("규칙: 발신번호 6개마다 짝 1개. 짝은 1~45 정수, 서로 겹치지 않게. 발신 6개·고정수·제외수는 짝이 될 수 없다.");
    L.push("출력: 다른 말 없이 JSON 한 줄만.");
    L.push('{"pairs":[{"from":6,"to":21,"why":"짧은 이유"}],"report":"프랙탈 잔향에서 짝을 잡았다는 현장 중계 2문장","tune":{"layer":"미시","phase":0.31}}');
  }
  L.push("report 는 2문장 이내, 이모지는 문장마다 하나까지. 실제 당첨을 보장하지 않는다는 점을 숨기지 않는다.");
  return L.join("\n");
}

/* v18 — 추론 모델(reasoning / reasoning_content)이 JSON 앞뒤에 설명을 붙여도 건져 낸다.
   v15 는 첫 '{' ~ 마지막 '}' 한 덩어리만 JSON.parse 해서, 추론 모델이 "…정리하면 {"a":1}
   이런 식으로 말을 섞으면 통째로 실패했다. 이제는 중괄호 짝이 맞는 덩어리를 모두 모아
   (문자열 안의 중괄호는 건너뛰고) numbers·pairs·report 가 있는 객체를 먼저 고른다. */
function jsonObjectSpans(text) {
  var out = [], depth = 0, start = -1, inStr = false, quote = "", esc = false;
  for (var i = 0; i < text.length; i++) {
    var ch = text.charAt(i);
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === quote) inStr = false;
      continue;
    }
    if (ch === '"' || ch === "'") { inStr = true; quote = ch; continue; }
    if (ch === "{") { if (depth === 0) start = i; depth++; continue; }
    if (ch === "}" && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) { out.push(text.slice(start, i + 1)); start = -1; }
    }
  }
  return out;
}
function parseJsonLoose(body) {
  var s = String(body || "");
  var noTrailing = s.replace(/,\s*([}\]])/g, "$1");
  var squoted = noTrailing.replace(/'([^'\\\n]*)'\s*:/g, '"$1":').replace(/:\s*'([^'\\\n]*)'/g, ': "$1"');
  var tries = [s, noTrailing, squoted];
  for (var i = 0; i < tries.length; i++) {
    try {
      var o = JSON.parse(tries[i]);
      if (o && typeof o === "object") return o;
    } catch (e) { /* 다음 시도 */ }
  }
  return null;
}
function pickTuneJson(raw) {
  var cands = [];
  var a = raw.indexOf("{"), b = raw.lastIndexOf("}");
  if (a >= 0 && b > a) cands.push(raw.slice(a, b + 1));
  var spans = jsonObjectSpans(raw);
  /* 마지막 완결 객체부터 — 추론 모델은 보통 맨 끝에 JSON 을 놓는다 */
  for (var i = spans.length - 1; i >= 0; i--) if (cands.indexOf(spans[i]) < 0) cands.push(spans[i]);
  var loose = null;
  for (var c = 0; c < cands.length; c++) {
    var obj = parseJsonLoose(cands[c]);
    if (!obj) continue;
    if (Array.isArray(obj.numbers) || Array.isArray(obj.picks) || Array.isArray(obj.pairs) || obj.report != null || obj.comment != null) return obj;
    if (!loose) loose = obj;
  }
  return loose;
}

/* AI 응답 해석 — JSON 한 줄을 우선, 깨졌으면 텍스트에서 6개 숫자를 건진다. */
function parseTuneText(text, brief) {
  brief = brief || {};
  var raw = String(text == null ? "" : text).trim();
  if (!raw) return { ok: false, reason: "AI가 빈 답변을 보냈습니다", numbers: [], pairs: [], report: "", raw: "" };
  var obj = pickTuneJson(raw);
  var numbers = [], pairs = [], report = "", tune = null;
  if (obj && typeof obj === "object") {
    if (Array.isArray(obj.numbers)) numbers = toNumArray(obj.numbers);
    else if (Array.isArray(obj.picks)) numbers = toNumArray(obj.picks.map(function (p) {
      return p && (p.n != null ? p.n : (p.number != null ? p.number : p.to));
    }));
    if (Array.isArray(obj.pairs)) pairs = obj.pairs;
    if (obj.report != null) report = String(obj.report);
    else if (obj.comment != null) report = String(obj.comment);
    tune = (obj.tune && typeof obj.tune === "object") ? obj.tune : null;
  }
  if (!numbers.length && !pairs.length && (brief.mode === "freq" || brief.mode === "solfeggio" || brief.pairNine)) {
    var cleaned = stripNoiseNumbers(raw);
    var lines = cleaned.split(/\n+/);
    for (var i = 0; i < lines.length; i++) {
      var got = toNumArray(lines[i].match(/\d{1,2}/g) || []);
      var uniq = [];
      for (var j = 0; j < got.length; j++) if (uniq.indexOf(got[j]) < 0) uniq.push(got[j]);
      if (uniq.length >= LOTTO_PICK) {
        numbers = uniq;
        if (!report) report = lines.slice(i + 1).join(" ");
        break;
      }
    }
  }
  report = String(report || "").replace(/\s+/g, " ").trim().slice(0, 320);
  /* v18 — 1:1 공명도 JSON 이 깨졌으면 "6 → 21" 짝 표기를 건진다 */
  if (!pairs.length && brief.mode === "pair") {
    var pairRe = /(\d{1,2})\s*번?\s*(?:→|->|=>|⇒|➜)\s*(\d{1,2})\s*번?/g, pm;
    while ((pm = pairRe.exec(raw)) && pairs.length < 8) {
      var pf = Number(pm[1]), pt = Number(pm[2]);
      if (pf >= 1 && pf <= 45 && pt >= 1 && pt <= 45 && pf !== pt) pairs.push({ from: pf, to: pt, why: "" });
    }
  }
  var ok = (brief.mode === "pair" && !brief.pairNine) ? pairs.length > 0 : numbers.length > 0;
  return {
    ok: ok, numbers: numbers, pairs: pairs, report: report, tune: tune,
    raw: raw.slice(0, 600), reason: ok ? "" : "AI 응답에서 번호를 찾지 못했습니다"
  };
}

/* 고정수·제외수를 지키며 6개를 만든다 — AI 번호 → 프랙탈 후보 → 1~45 순서로 채운다. */
function tuneNumbers(brief, wanted) {
  var fixed = (brief.fixed || []).slice();
  var excluded = (brief.excluded || []).slice();
  var used = {}, out = [];
  function add(n) {
    n = Math.floor(Number(n));
    if (n < LOTTO_MIN || n > LOTTO_MAX || used[n] || out.length >= LOTTO_PICK) return false;
    if (excluded.indexOf(n) >= 0) return false;
    used[n] = 1; out.push(n); return true;
  }
  for (var i = 0; i < fixed.length; i++) add(fixed[i]);
  for (var j = 0; j < (wanted || []).length; j++) add(wanted[j]);
  var cands = brief.candidates || [];
  for (var c = 0; c < cands.length && out.length < LOTTO_PICK; c++) add(cands[c].n);
  for (var n = LOTTO_MIN; n <= LOTTO_MAX && out.length < LOTTO_PICK; n++) add(n);
  out.sort(function (x, y) { return x - y; });
  return out;
}

function tunePickInfo(brief, n) {
  var cands = brief.candidates || [];
  for (var i = 0; i < cands.length; i++) {
    if (cands[i].n === n) return { layer: cands[i].dominant, hz: cands[i].hz, score: cands[i].score };
  }
  var code = numberCode(n);
  return { layer: "AI 선택", hz: code.hz, score: 0 };
}

function tuneCandLayer(layers) {
  if (!layers) return "미시";
  var micro = Number(layers.micro) || 0, mid = Number(layers.mid) || 0, macro = Number(layers.macro) || 0;
  if (macro >= mid && macro >= micro) return "대주기";
  if (mid >= micro) return "중주기";
  return "미시";
}

/* 내장 프랙탈 엔진 — AI 키가 없거나 실패해도 같은 후보군으로 매끄럽게 마무리한다. */
function builtinTune(brief) {
  brief = brief || {};
  var t0 = nowMs();
  var weights = brief.weights || fractalWeights();
  var e = brief.energies || {};
  var picks = [], pairs = [], numbers = [];
  if (brief.mode === "pair" && !brief.pairNine) {
    var fixed = (brief.fixed || []).slice();
    var excluded = (brief.excluded || []).slice();
    var sources = (brief.sources || []).slice();
    var used = {};
    for (var f = 0; f < fixed.length; f++) used[fixed[f]] = 1;
    var need = LOTTO_PICK - fixed.length;
    for (var s = 0; s < sources.length && pairs.length < need; s++) {
      var w = sources[s];
      var list = [];
      for (var sb = 0; sb < (brief.sourcesBrief || []).length; sb++) if (brief.sourcesBrief[sb].from === w) list = brief.sourcesBrief[sb].candidates || [];
      var got = null;
      for (var c = 0; c < list.length; c++) {
        var cand = list[c];
        if (!cand || used[cand.to] || excluded.indexOf(cand.to) >= 0) continue;
        got = cand; break;
      }
      if (!got) continue;
      used[got.to] = 1;
      pairs.push({
        from: w, to: got.to, pct: got.pct, score: got.score || 0, margin: 0, runnerUp: 0, runnerPct: 0,
        hz: got.hz, harmonic: got.harmonic, layer: tuneCandLayer(got.layers),
        why: "내장 프랙탈 엔진 최고 공명점"
      });
    }
    for (var p = 0; p < pairs.length; p++) picks.push({ n: pairs[p].to, layer: pairs[p].layer, hz: pairs[p].hz, why: pairs[p].why });
    for (var q = 0; q < pairs.length; q++) numbers.push(pairs[q].to);
    numbers = tuneNumbers({ fixed: fixed, excluded: excluded, candidates: brief.candidates || [] }, numbers);
  } else {
    numbers = tuneNumbers(brief, (brief.top || []).slice(0, LOTTO_PICK));
    for (var k = 0; k < numbers.length; k++) {
      var info = tunePickInfo(brief, numbers[k]);
      picks.push({ n: numbers[k], layer: info.layer, hz: info.hz, why: info.layer === "AI 선택" ? "프랙탈 후보 보충" : info.layer + " 파동 최고점" });
    }
  }
  var layerText = "대주기 " + (e.macro == null ? "?" : e.macro) + " · 중주기 " + (e.mid == null ? "?" : e.mid) + " · 미시 " + (e.micro == null ? "?" : e.micro);
  var report = (brief.mode === "pair" && !brief.pairNine)
    ? "직전 " + (brief.round || 0) + "회 6개가 낸 파동을 " + (brief.steps || PAIR_STEPS) + "스텝으로 끝까지 훑었습니다. 대주기 동반출현·중주기 잔향·미시 순간파동이 황금비로 겹친 짝만 락온했습니다."
    : (brief.mode === "pair" && brief.pairNine
      ? "최근 " + (brief.roundCount || (brief.pairRounds || []).length) + "회차(" + (brief.roundSpan || "") + "회) 1:1 공명에 " + (brief.pairRuleLabel || "선택한 룰") + "을 적용했습니다. 룰 공명 순위 상위 번호를 모아 " + numbers.map(pad2).join("·") + "를 추천 조합으로 잡았습니다."
      : (brief.mode === "solfeggio"
      ? "솔페지오 " + ((brief.solfeggio && brief.solfeggio.stepCount) || SOLFEGGIO.length) + "음을 174Hz 근본에서 963Hz 왕관까지 한 음씩 흘려보냈습니다. 여러 음에서 함께 울린 번호를 세어 " + numbers.map(pad2).join("·") + "를 최종으로 잡았습니다."
      : "은하 " + GALAXY_MHZ + "MHz × 지구 " + EARTH_SCHUMANN_HZ + "Hz 바탕 위에서 세 층의 파동이 황금비(1:φ:φ²)로 겹친 자리를 잡았습니다. " + layerText + " — 상위 공명 후보에서 " + numbers.map(pad2).join("·") + "를 골랐습니다."));
  return {
    ok: numbers.length === LOTTO_PICK, source: "builtin", label: "🌀 내장 프랙탈 엔진",
    numbers: numbers, pairs: pairs, picks: picks, report: report,
    weights: weights, energies: brief.energies || null, ms: nowMs() - t0, error: ""
  };
}

/* AI 해석 + 프랙탈 후보를 합쳐 최종 결과를 만든다. */
function applyTune(brief, parsed) {
  brief = brief || {};
  parsed = parsed || {};
  var weights = brief.weights || fractalWeights();
  if (brief.mode === "pair" && !brief.pairNine) {
    var fixed = (brief.fixed || []).slice();
    var excluded = (brief.excluded || []).slice();
    var sources = (brief.sources || []).slice();
    var forbidden = {};
    for (var f = 0; f < fixed.length; f++) forbidden[fixed[f]] = 1;
    var used = {};
    for (var u = 0; u < fixed.length; u++) used[fixed[u]] = 1;
    var wanted = {};
    var rawPairs = parsed.pairs || [];
    for (var p = 0; p < rawPairs.length; p++) {
      var item = rawPairs[p] || {};
      var from = Math.floor(Number(item.from != null ? item.from : item.w));
      var to = Math.floor(Number(item.to != null ? item.to : item.n));
      if (!from || sources.indexOf(from) < 0) continue;
      if (!(to >= LOTTO_MIN && to <= LOTTO_MAX)) continue;
      if (to === from) continue;        /* 자기 자신은 짝이 될 수 없다 */
      if (forbidden[to] || excluded.indexOf(to) >= 0 || used[to]) continue;
      wanted[from] = { to: to, why: String(item.why || item.reason || "").slice(0, 60) };
      used[to] = 1;
    }
    var builtinMap = {};
    for (var b = 0; b < (brief.sourcesBrief || []).length; b++) {
      var sb = brief.sourcesBrief[b];
      if (sb.candidates && sb.candidates[0]) builtinMap[sb.from] = sb.candidates[0];
    }
    var need = LOTTO_PICK - fixed.length;
    var pairs = [], picks = [];
    for (var k = 0; k < sources.length && pairs.length < need; k++) {
      var w = sources[k];
      var pick = wanted[w] || null;
      if (!pick && builtinMap[w] && !used[builtinMap[w].to] && excluded.indexOf(builtinMap[w].to) < 0) {
        pick = { to: builtinMap[w].to, why: "내장 프랙탈 최고점으로 보충" };
      }
      if (!pick) {
        for (var sb2 = 0; sb2 < (brief.sourcesBrief || []).length && !pick; sb2++) {
          var list = brief.sourcesBrief[sb2].candidates || [];
          for (var c = 0; c < list.length; c++) {
            if (used[list[c].to] || excluded.indexOf(list[c].to) >= 0) continue;
            pick = { to: list[c].to, why: "프랙탈 후보 보충" };
            break;
          }
        }
      }
      if (!pick) continue;
      used[pick.to] = 1;
      var info = null;
      for (var sb3 = 0; sb3 < (brief.sourcesBrief || []).length; sb3++) {
        var list3 = brief.sourcesBrief[sb3].candidates || [];
        for (var c3 = 0; c3 < list3.length; c3++) if (list3[c3].to === pick.to) { info = list3[c3]; break; }
        if (info) break;
      }
      var pct = info ? info.pct : 0;
      if (!info && brief.phaseRef && brief.steps) {
        var rr = pairResonance(w, pick.to, brief.phaseRef, brief.steps, brief.span, { stats: brief.statsRef });
        pct = rr.pct;
        info = { to: pick.to, pct: rr.pct, score: rr.score, hz: rr.hz, harmonic: rr.harmonic, layers: rr.fractal };
      }
      pairs.push({
        from: w, to: pick.to, pct: pct, score: (info && info.score) || 0, margin: 0, runnerUp: 0, runnerPct: 0,
        hz: (info && info.hz) || numberCode(pick.to).hz,
        harmonic: (info && info.harmonic) || numberCode(pick.to).harmonic,
        layer: tuneCandLayer(info && info.layers), why: pick.why
      });
    }
    for (var pi = 0; pi < pairs.length; pi++) picks.push({ n: pairs[pi].to, layer: pairs[pi].layer, hz: pairs[pi].hz, why: pairs[pi].why });
    var nums = [];
    for (var q = 0; q < pairs.length; q++) nums.push(pairs[q].to);
    var numbers = tuneNumbers({ fixed: fixed, excluded: excluded, candidates: brief.candidates || [] }, nums);
    return {
      ok: numbers.length === LOTTO_PICK, source: "ai", numbers: numbers, pairs: pairs, picks: picks,
      report: parsed.report || builtinTune(brief).report, weights: weights, energies: brief.energies || null,
      tuned: parsed.tune || null
    };
  }
  var f2 = (brief.fixed || []).slice();
  var ex2 = (brief.excluded || []).slice();
  var numbers2 = tuneNumbers(brief, parsed.numbers || []);
  var candMap = {};
  for (var ci = 0; ci < (brief.candidates || []).length; ci++) candMap[brief.candidates[ci].n] = brief.candidates[ci];
  var aiPicks = (parsed.tune && parsed.tune.picks) || [];
  var picks2 = [];
  for (var ni = 0; ni < numbers2.length; ni++) {
    var num = numbers2[ni];
    var cd = candMap[num];
    var why = "";
    for (var ap = 0; ap < aiPicks.length; ap++) {
      var apn = Number(aiPicks[ap] && (aiPicks[ap].n != null ? aiPicks[ap].n : aiPicks[ap].number));
      if (apn === num) { why = String(aiPicks[ap].why || "").slice(0, 60); break; }
    }
    picks2.push({
      n: num,
      layer: cd ? cd.dominant : ((parsed.tune && parsed.tune.layer) || "AI 선택"),
      hz: cd ? cd.hz : numberCode(num).hz,
      why: why || (cd ? cd.dominant + " 파동" : "AI 선택")
    });
  }
  return {
    ok: numbers2.length === LOTTO_PICK, source: "ai", numbers: numbers2, pairs: [], picks: picks2,
    report: parsed.report || builtinTune(brief).report, weights: weights, energies: brief.energies || null,
    tuned: parsed.tune || null
  };
}

/* 결과 카드·HUD에 쓰는 한 줄 이름 */
function tuneLabel(t) {
  if (!t) return "";
  if (t.source === "ai") {
    var who = t.model || t.providerLabel || t.provider || "AI";
    return "🤖 AI 실시간 조율 (" + who + ")" + (t.fallbackModel ? " · 무료 한도 우회" : "");
  }
  return "🌀 내장 프랙탈 엔진" + (t.error ? " (AI 조율 폴백)" : "");
}

/* 저장된 결과에 남길 조율 요약 — 탭을 오가도 결과 카드가 그대로 되살아난다 */
function tuneSnapshot(t) {
  if (!t || typeof t !== "object") return null;
  return {
    source: t.source === "ai" ? "ai" : "builtin",
    label: String(t.label || ""),
    model: String(t.model || ""), provider: String(t.provider || ""), providerLabel: String(t.providerLabel || ""),
    keySource: String(t.keySource || ""), fallbackModel: !!t.fallbackModel,
    /* v18 — 어느 키로 성공했는지 · 앞서 막힌 키와 사유까지 되살린다 */
    attempted: !!t.attempted,
    keyInfo: t.keyInfo ? {
      id: String(t.keyInfo.id || ""), model: String(t.keyInfo.model || ""),
      source: String(t.keyInfo.source || ""), label: String(t.keyInfo.label || "")
    } : null,
    keyIndex: Number(t.keyIndex) || 0, keyTotal: Number(t.keyTotal) || 0,
    failures: (t.failures || []).slice(0, 6).map(function (f) {
      return {
        id: String((f && f.id) || ""), label: String((f && f.label) || ""),
        model: String((f && f.model) || ""), source: String((f && f.source) || ""),
        reason: String((f && f.reason) || "")
      };
    }),
    route: String(t.route || tuneRouteDetail(t) || "").slice(0, 240),
    report: String(t.report || "").slice(0, 600),
    error: String(t.error || "").slice(0, 200),
    picks: (t.picks || []).slice(0, 6).map(function (p) {
      return { n: Number(p.n) || 0, layer: String(p.layer || ""), why: String(p.why || "").slice(0, 80), hz: Number(p.hz) || 0 };
    }),
    weights: t.weights ? { micro: Number(t.weights.micro) || 0, mid: Number(t.weights.mid) || 0, macro: Number(t.weights.macro) || 0 } : null,
    tuned: t.tuned ? { layer: String(t.tuned.layer || ""), phase: Number(t.tuned.phase) || 0 } : null,
    energies: t.energies ? { micro: Number(t.energies.micro) || 0, mid: Number(t.energies.mid) || 0, macro: Number(t.energies.macro) || 0 } : null,
    ms: Number(t.ms) || 0, at: Number(t.at) || 0
  };
}

/* ═══════════════ v18 🔌 키별 실패 사유 · 순차 자동 페일오버 ═══════════════
   김규봉님 증상: "주파수·1:1 공명 AI 실시간 조율이 계속 AI 실패 → 내장 프랙탈 폴백".
   원인은 두 가지였다 — ① 설정의 첫 키 하나만 부르고 그 키가 할당량(429)·키 오류·
   시간 초과로 막히면 뒤의 다른 제공사 키·위원회 슬롯 키로 넘어가지 않았다.
   ② 화면에는 언제나 "AI 실패 → 내장 프랙탈 폴백"만 떠서 왜 막혔는지 알 수 없었다.
   이제 키를 앞에서부터 차례로 시도하고, 어느 키가 왜 막혔는지(할당량 초과 / API 키 오류 /
   시간 초과 / 응답 해석 실패 / 연결 실패 …)를 짧게 모아 HUD·결과 카드에 그대로 보여 준다. */

/* 실패 사유 한 마디 — 429 quota·401 키 오류·시간 초과를 사람이 읽는 짧은 말로 */
function tuneErrorShort(providerId, err) {
  if (!err) return "알 수 없는 오류";
  var text = String(err.detail || "") + " " + String(err.message || "");
  if (err.name === "AbortError" || /시간\s*초과|timeout|timed out|aborted/i.test(text)) return "시간 초과";
  if (aiAuthFailure(err)) return "API 키 오류";
  if (aiQuotaExceeded(err)) return "할당량 초과";
  if (err.empty) return "빈 응답";
  if (err.status === 404) return "모델 없음";
  if (err.status === 400 || err.status === 422) return "요청 형식 오류";
  if (err.status === 408) return "시간 초과";
  if (err.status >= 500) return "서버 혼잡";
  if (!err.status) return "연결 실패";
  return "HTTP " + err.status;
}

/* 실패 한 줄 — { id, label, model, source, reason } */
function tuneFailEntry(info, reason) {
  var it = info || {};
  var label = it.label || (PROVIDERS[it.id] && PROVIDERS[it.id].label) || it.id || "AI";
  return {
    id: String(it.id || ""), label: String(label),
    model: String(it.model || ""), source: String(it.source || ""),
    reason: String(reason || "오류")
  };
}

/* 키별 실패 이유 요약 — "Gemini: 할당량 초과 / Groq: 응답 해석 실패" */
function tuneFailureSummary(failures) {
  var list = failures || [], out = [], seen = {};
  for (var i = 0; i < list.length; i++) {
    var f = list[i] || {};
    var label = f.label || (PROVIDERS[f.id] && PROVIDERS[f.id].label) || f.id || "AI";
    var line = label + ": " + (f.reason || "오류");
    if (seen[line]) continue;
    seen[line] = 1;
    out.push(line);
  }
  return out.join(" / ");
}

/* 화면 한 줄 — 실제로 어느 제공사·모델·키 출처로 조율됐는지 (설정의 🔌 연결 테스트처럼) */
function tuneRouteLine(t) {
  if (!t || typeof t !== "object") return "";
  var sec = t.ms ? (Number(t.ms) / 1000).toFixed(1) + "초" : "";
  if (t.source === "ai") {
    var label = t.providerLabel || (PROVIDERS[t.provider] && PROVIDERS[t.provider].label) || t.provider || "AI";
    var bits = [label];
    if (t.model) bits.push(String(t.model));
    if (t.keySource) bits.push(String(t.keySource));
    if (t.fallbackModel) bits.push("무료 한도 우회");
    return "🔌 " + bits.join(" · ") + (sec ? " · " + sec : "");
  }
  var fails = t.failures || [];
  if (fails.length) return "⚠️ " + tuneFailureSummary(fails) + (sec ? " · " + sec : "");
  return "🌀 내장 프랙탈 엔진" + (sec ? " · " + sec : "");
}

/* 카드·HUD 상세 줄 — 앞선 키가 막혀 다음 키에서 성공했으면 그 사실까지 */
function tuneRouteDetail(t) {
  if (!t || typeof t !== "object") return "";
  var head = tuneRouteLine(t);
  var before = t.failedBefore || [];
  if (t.source === "ai" && before.length) {
    return head + " — 앞선 " + tuneFailureSummary(before) + " → 다음 키에서 성공";
  }
  if (t.source !== "ai" && (t.failures || []).length) {
    return "🔌 AI 키 " + t.failures.length + "개를 차례로 시도: " + tuneFailureSummary(t.failures) + " → 🌀 내장 프랙탈 폴백";
  }
  return head;
}

/* 키 하나에 붙는 제한 시간 안에서 프롬프트를 보내고 응답을 해석한다.
   성공 { ok:true, tuned } · 실패 { ok:false, reason, detail } 로만 끝난다(던지지 않는다). */
function tuneAttempt(brief, attempt, timeoutMs) {
  var keyInfo = (attempt && attempt.keyInfo) || null;
  var providerId = keyInfo ? keyInfo.id : "";
  var t0 = nowMs();
  return new Promise(function (resolve) {
    var settled = false, timer = null;
    function finish(v) { if (settled) return; settled = true; if (timer) clearTimeout(timer); resolve(v); }
    timer = setTimeout(function () {
      finish({ ok: false, reason: "시간 초과", detail: "AI 응답 시간 초과", ms: nowMs() - t0 });
    }, Math.max(300, Number(timeoutMs) || TUNE_TIMEOUT_MS));
    var out;
    try { out = attempt.call(tunePrompt(brief), brief); }
    catch (err) {
      finish({ ok: false, reason: tuneErrorShort(providerId, err), detail: (err && err.message) ? err.message : "AI 호출 오류", err: err, ms: nowMs() - t0 });
      return;
    }
    Promise.resolve(out).then(function (res) {
      var text = (res && typeof res.text === "string") ? res.text : (typeof res === "string" ? res : "");
      var parsed = parseTuneText(text, brief);
      if (!parsed.ok) {
        finish({ ok: false, reason: "응답 해석 실패", detail: parsed.reason || "AI 응답을 해석하지 못했습니다", raw: parsed.raw || "", ms: nowMs() - t0 });
        return;
      }
      var tuned = applyTune(brief, parsed);
      tuned.source = "ai";
      tuned.label = "🤖 AI 실시간 조율";
      tuned.model = (res && res.model) || (keyInfo && keyInfo.model) || "";
      tuned.provider = (res && res.provider) || providerId || "";
      tuned.providerLabel = (PROVIDERS[tuned.provider] && PROVIDERS[tuned.provider].label) || "";
      tuned.keySource = keyInfo ? String(keyInfo.source || "") : "";
      tuned.keyInfo = keyInfo ? {
        id: String(providerId), model: String(tuned.model || ""),
        source: String(keyInfo.source || ""),
        label: String(keyInfo.label || tuned.providerLabel || providerId || "AI")
      } : null;
      tuned.fallbackModel = !!(res && res.fallback);
      tuned.ms = nowMs() - t0;
      tuned.raw = parsed.raw || "";
      finish({ ok: true, tuned: tuned, ms: tuned.ms });
    }, function (err) {
      finish({ ok: false, reason: tuneErrorShort(providerId, err), detail: (err && err.message) ? err.message : "AI 호출 실패", err: err, ms: nowMs() - t0 });
    });
  });
}

/* 실시간 조율 오케스트레이션 — AI 가 있으면 부르고, 없거나 실패하면 내장 엔진으로.
   어떤 경우에도 Promise 는 반드시 결과로 끝난다(화면이 멈추지 않는다). */
function orchestrateTune(brief, opts) {
  opts = opts || {};
  var started = nowMs();
  var fallback = builtinTune(brief);
  if (!brief || (brief.mode !== "freq" && brief.mode !== "pair" && brief.mode !== "solfeggio")) { fallback.ms = nowMs() - started; return Promise.resolve(fallback); }
  if (typeof opts.call !== "function") { fallback.ms = nowMs() - started; return Promise.resolve(fallback); }
  return tuneAttempt(brief, { call: opts.call, keyInfo: opts.keyInfo }, opts.timeout || TUNE_TIMEOUT_MS).then(function (r) {
    if (r && r.ok) { r.tuned.ms = nowMs() - started; return r.tuned; }
    var f = builtinTune(brief);
    f.error = (r && r.reason === "응답 해석 실패")
      ? ((r && r.detail) || "AI 응답을 해석하지 못했습니다")
      : ((r && r.detail) || (r && r.reason) || "AI 호출 실패");
    f.attempted = true;
    f.failures = [tuneFailEntry(opts.keyInfo, (r && r.reason) || "오류")];
    f.raw = (r && r.raw) || "";
    f.ms = nowMs() - started;
    return f;
  });
}

/* v18 — 등록된 키 순차 자동 페일오버.
   attempts: [{ keyInfo:{id,model,source,label,index}, call(prompt) }, …] 를 앞에서부터 시도한다.
   · 하나가 실패(오류·시간 초과·응답 해석 실패)하면 곧바로 다음 키로 — 첫 키가 막혀도 멈추지 않는다.
   · 성공하면 어느 키였는지(keyInfo·keyIndex/keyTotal)와 앞서 막힌 키들의 사유(failedBefore)를 남긴다.
   · 모두 실패해야 내장 프랙탈 폴백으로 가고, tuned.error 에 "Gemini: 할당량 초과 / Groq: …" 요약을 남긴다.
   · 전체 상한(TUNE_TOTAL_BUDGET_MS)을 넘겨 기다리게 만들지 않는다. */
function orchestrateTuneMulti(brief, attempts, opts) {
  opts = opts || {};
  var started = nowMs();
  var list = (attempts || []).filter(function (a) { return a && typeof a.call === "function"; });
  if (!brief || (brief.mode !== "freq" && brief.mode !== "pair" && brief.mode !== "solfeggio")) {
    var nb = builtinTune(brief); nb.ms = nowMs() - started; return Promise.resolve(nb);
  }
  if (!list.length) {
    /* 키가 하나도 없으면 'AI 실패'가 아니다 — 조용히 내장 엔진 (사유 표시 없음) */
    var nk = builtinTune(brief); nk.ms = nowMs() - started; return Promise.resolve(nk);
  }
  var perTimeout = Number(opts.timeout) || TUNE_TIMEOUT_MS;
  var budget = Number(opts.budget) || TUNE_TOTAL_BUDGET_MS;
  var failures = [];
  var idx = 0;
  var stopNote = "";
  function fallbackNow() {
    var f = builtinTune(brief);
    var sum = tuneFailureSummary(failures);
    f.error = sum + (stopNote ? " · " + stopNote : "");
    f.attempted = true;
    f.failures = failures.slice();
    f.ms = nowMs() - started;
    return f;
  }
  function next() {
    if (idx >= list.length) return Promise.resolve(fallbackNow());
    var at = list[idx++];
    var info = at.keyInfo || {};
    var label = info.label || (PROVIDERS[info.id] && PROVIDERS[info.id].label) || info.id || "AI";
    var left = budget - (nowMs() - started);
    /* 첫 키는 언제나 시도한다 — 예산이 짧더라도 "아무 키도 안 불러 보고 폴백"은 없게.
       두 번째 키부터는 남은 시간이 최소치보다 적으면 건너뛴다(전체 상한). */
    if (idx > 1 && left < TUNE_MIN_ATTEMPT_MS) {
      var skipped = list.length - idx + 1;
      stopNote = "전체 " + Math.round(budget / 1000) + "초 상한을 넘겨 " + skipped + "개 키는 시도하지 못했습니다";
      return Promise.resolve(fallbackNow());
    }
    if (typeof opts.onAttempt === "function") {
      try {
        opts.onAttempt({
          id: String(info.id || ""), label: String(label), model: String(info.model || ""),
          source: String(info.source || ""), index: idx, total: list.length
        }, failures.slice());
      } catch (e) { /* 화면 갱신 실패가 조율을 막지 않는다 */ }
    }
    return tuneAttempt(brief, at, Math.min(perTimeout, Math.max(300, left))).then(function (r) {
      if (r && r.ok) {
        var t = r.tuned;
        t.attempted = true;
        t.failures = failures.slice();
        t.failedBefore = failures.slice();
        t.keysTried = failures.length + 1;
        t.keyIndex = idx;
        t.keyTotal = list.length;
        t.ms = nowMs() - started;
        t.route = tuneRouteDetail(t).slice(0, 240);
        return t;
      }
      failures.push(tuneFailEntry(info, (r && r.reason) || "오류"));
      return next();
    });
  }
  return next();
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
  /* v21 ⚛️ 최근 9회차 1:1 공명 조합 — AI 위원회의 핵심 재료.
     원시 당첨번호가 아니라 회차별 1:1 공명 짝 9세트·누적 최다 공명 번호·평균 공명도를 싣고,
     각 위원이 자기 관점으로 이 공명 조합들에서 다음 회차 번호 6개를 조합·선별하게 한다. */
  if (ctx && ctx.pairNine && ctx.pairNine.rounds && ctx.pairNine.rounds.length) {
    var pn = ctx.pairNine;
    var pnRule = pn.ruleLabel || pairRuleDisplay(pn.rule || PAIR_RULE_DEFAULT);
    lines.push("");
    lines.push("핵심 자료 — 최근 " + pn.count + "회차 1:1 공명 조합 [" + pnRule + "] (" + pn.earliest + "~" + pn.latest + "회 · 회차마다 당첨번호 6개가 저마다 가장 강하게 공명한 짝 6개를 락온한 결과):");
    for (var pr = 0; pr < pn.rounds.length; pr++) {
      var pRd = pn.rounds[pr] || {};
      lines.push("  " + pRd.round + "회 당첨 " + (pRd.sources || []).map(pad2).join("·") + " → 1:1 공명 조합 " + (pRd.numbers || []).map(pad2).join("·") +
        " [" + (pRd.pairs || []).map(function (p) { return pad2(p.from) + "→" + pad2(p.to) + " " + Number(p.pct || 0).toFixed(1) + "%"; }).join(", ") + "]" +
        ((pRd.topRes && pRd.topRes.length) ? " · 회차 공명 상위 " + pRd.topRes.slice(0, 4).map(function (x) { return pad2(x.n) + "(" + Number(x.pct || 0).toFixed(1) + "%)"; }).join(" ") : ""));
    }
    lines.push("  · 선택한 룰: " + pnRule + " — " + (pn.ruleDesc || pairRuleInfo(pn.rule || PAIR_RULE_DEFAULT).desc));
    lines.push("  · " + pn.count + "회차 누적 최다 공명 번호: " + (pn.ranking || []).slice(0, 8).map(function (d) {
      return pad2(d.n) + "(" + (d.count ? d.count + "회·" : "") + (d.pct != null ? d.pct : d.sumPct) + "%)";
    }).join(", ") + " · 평균 공명도 " + pn.avgPct + "%");
    lines.push("  · 엔진 추천 조합: " + (pn.recommended || []).map(pad2).join("·"));
    lines.push("지시: 최근 9회차의 원시 당첨번호가 아니라 이 1:1 공명 조합들을 핵심 재료로 삼는다. 선택한 룰(" + pnRule + ")이 매긴 번호별 공명 점수 순위와 엔진 추천 조합, 회차별 공명 짝 " + pn.count + "세트에서 겹친 번호와 점수, 그리고 네 관점을 조합해 다음 회차에 나올 번호 6개를 선별·제안한다.");
  }
  if (ctx && ctx.extra && ctx.extra.length) {
    lines.push("");
    lines.push("추가 자료 — 이번 심의에 함께 보는 데이터:");
    for (var x = 0; x < ctx.extra.length; x++) lines.push(String(ctx.extra[x]));
    lines.push(ctx && ctx.pairNine
      ? "위 추가 자료도 네 관점으로 함께 해석해 번호를 고른다."
      : "위 추가 자료(9음계 반응)를 네 관점으로 해석해 번호를 고른다.");
  }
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
  /* v21 ⚛️ 최근 9회차 1:1 공명 조합을 기본 재료로 — 내장 폴백 위원도 같은 공명 조합 위에서
     자기 관점대로 6개를 조합·선별한다 (공명 빈도·누적 공명도가 큰 번호에 가중) */
  var p9rk = (ctx && ctx.pairNine && ctx.pairNine.ranking) ? ctx.pairNine.ranking : [];
  if (p9rk.length) {
    var rw = zeros(46), rkMap = {}, maxC = 1, maxS = 1;
    for (i = 0; i < p9rk.length; i++) {
      var dd = p9rk[i];
      rkMap[dd.n] = dd;
      if (dd.count > maxC) maxC = dd.count;
      var ddv = (dd.pct != null && dd.pct > 0) ? dd.pct : dd.sumPct;
      if (ddv > maxS) maxS = ddv;
    }
    for (i = 0; i < pool.length; i++) {
      n = pool[i];
      var rkd = rkMap[n];
      if (!rkd) { rw[n] = 0.02 + rng() * 0.03; continue; }
      var rv = (rkd.pct != null && rkd.pct > 0) ? rkd.pct : rkd.sumPct;
      var cf = (rkd.count || 0) / maxC, sf = rv / maxS;
      if (member.perspective === "contrarian") rw[n] = 0.08 + 1.5 * (1 - cf) + 0.45 * (1 - sf) + rng() * 0.05;
      else if (member.perspective === "flow") rw[n] = 0.08 + 1.7 * cf + 0.5 * sf + rng() * 0.05;
      else if (member.perspective === "balance") rw[n] = 0.1 + 0.8 * cf + 0.8 * sf + rng() * 0.05;
      else if (member.perspective === "multiverse") rw[n] = 0.1 + 1.0 * cf + 0.9 * sf + rng() * 0.05;
      else rw[n] = 0.1 + 1.1 * cf + 0.9 * sf + rng() * 0.05;
    }
    if (member.perspective === "balance") {
      var bestPB = null, bestPBScore = -1e9;
      for (var tb = 0; tb < 900; tb++) {
        var cb = pickWeighted(pool, rw, LOTTO_PICK, rng, fixed);
        if (cb.length !== LOTTO_PICK) continue;
        var sb = committeeBalanceScore(cb, stats);
        if (sb > bestPBScore) { bestPBScore = sb; bestPB = cb; }
      }
      set = bestPB || pickWeighted(pool, rw, LOTTO_PICK, rng, fixed);
      return sanitizeCommitteeNumbers(set, fixed, excluded);
    }
    if (member.perspective === "multiverse") {
      var unP = universeRound(pool, rw, 480, rng, fixed);
      rw = unP.scores;
    }
    set = pickWeighted(pool, rw, LOTTO_PICK, rng, fixed);
    var guardP = 0;
    while (set.length < LOTTO_PICK && guardP++ < 200) {
      var cP = pool[Math.floor(rng() * pool.length)];
      if (set.indexOf(cP) < 0) set.push(cP);
    }
    return sanitizeCommitteeNumbers(set, fixed, excluded);
  }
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

function committeeLocalReason(member, set, stats, ctx) {
  var sum = sumOf(set), odd = 0;
  for (var i = 0; i < set.length; i++) if (set[i] % 2 === 1) odd++;
  if (ctx && ctx.pairNine && ctx.pairNine.ranking && ctx.pairNine.ranking.length) {
    var pnR = ctx.pairNine, pm = {};
    for (var ri = 0; ri < pnR.ranking.length; ri++) pm[pnR.ranking[ri].n] = pnR.ranking[ri];
    var pStr = function (d) { return (d && d.pct != null && d.pct > 0) ? d.pct : (d ? d.sumPct : 0); };
    var rName = pnR.ruleName || pairRuleInfo(pnR.rule || PAIR_RULE_DEFAULT).name;
    if (member.perspective === "balance") {
      return "합계 " + sum + " · 홀짝 " + odd + ":" + (6 - odd) + " · 9회차 1:1 공명(" + rName + ") 위에서 구간 분산까지";
    }
    if (member.perspective === "contrarian") {
      var lowN = set.slice().sort(function (a, b) {
        return ((pm[a] ? pm[a].count : 0) - (pm[b] ? pm[b].count : 0)) || (pStr(pm[a]) - pStr(pm[b])) || (a - b);
      })[0];
      return "9회차 1:1 공명에서 적게 겹친 " + lowN + "번 등 소수 공명에 승부";
    }
    var topN = set.slice().sort(function (a, b) {
      return ((pm[b] ? pm[b].count : 0) - (pm[a] ? pm[a].count : 0)) || (pStr(pm[b]) - pStr(pm[a])) || (a - b);
    })[0];
    var td = pm[topN] || { count: 0, sumPct: 0, pct: 0 };
    var tline = topN + "번(" + (td.count ? td.count + "회·" : "") + pStr(td) + "%)";
    if (member.perspective === "flow") return "9회차 1:1 공명 " + rName + " 상위 " + tline + " 중심으로 흐름을 탄다";
    if (member.perspective === "multiverse") return "480개 평행우주가 1:1 공명 조합에서 가장 많이 모은 " + topN + "번 중심";
    return "9회차 1:1 공명 " + rName + " 상위 " + tline + " 축으로 골랐다";
  }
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

function committeeMetaText(results) {
  var list = results || [], ai = 0, demo = 0;
  for (var i = 0; i < list.length; i++) { if (list[i].ai) ai++; if (list[i].demo) demo++; }
  var t = list.length + "인 위원회";
  if (ai) t += " · AI " + ai + "명";
  if (demo) t += " · 체험 " + demo + "명";
  if (list.length - ai - demo > 0) t += " · 내장 " + (list.length - ai - demo) + "명";
  return t;
}

/* ═══════════════ v18 🏛️ 위원별 작동 상태 — 누가 진짜 AI 로 답했고 누가 내장으로 대체됐나 ═══════════════
   김규봉님 요구: "어떤 위원이 실제 AI 로 정상 작동했고 어떤 위원이 실패/중단되어 내장 대체됐는지
   한눈에, 위원 줄마다 ✅ 정상 vs ⚠️ 작동 안 함 · 사유(할당량 초과/키 오류/시간 초과)
   → 내장 대체, 그리고 상단에 「3명 중 2명 AI 성공 · 1명 실패」 요약". */
function committeeMemberStatus(m) {
  if (!m) return { state: "none", badge: "", short: "", reason: "", provider: "" };
  var label = m.providerLabel || (PROVIDERS[m.provider] && PROVIDERS[m.provider].label) || m.provider || "AI";
  if (m.demo) {
    return { state: "demo", badge: "🧪 체험 위원 · 내장 엔진", short: "체험", reason: "내장 엔진", provider: label };
  }
  if (m.ai) {
    return { state: "ok", badge: "✅ " + label + " 정상", short: "AI 성공", reason: "", provider: label };
  }
  var why = m.failReason || (m.note ? "AI 실패" : "AI 실패");
  return {
    state: "fail",
    badge: "⚠️ 작동 안 함 · " + why + " → 내장 대체",
    short: "실패", reason: why, provider: label
  };
}

/* 상단 요약 — "3명 중 2명 AI 성공 · 1명 실패(Gemini 할당량 초과)" */
function committeeStatusSummary(members) {
  var list = members || [], ok = 0, demo = 0, fails = [];
  for (var i = 0; i < list.length; i++) {
    var m = list[i] || {};
    if (m.demo) demo++;
    else if (m.ai) ok++;
    else {
      var st = committeeMemberStatus(m);
      fails.push((st.provider || "AI") + (st.reason ? " " + st.reason : ""));
    }
  }
  var fail = list.length - ok - demo;
  var parts = [];
  if (ok) parts.push("AI 성공 " + ok + "명");
  if (fail) parts.push("실패 " + fail + "명" + (fails.length ? "(" + fails.join(", ") + ")" : ""));
  if (demo) parts.push("체험 " + demo + "명");
  return list.length + "명 중 " + (parts.length ? parts.join(" · ") : "0명");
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
    statsLine: committeeStatsLine(stats),
    pairNine: opts.pairNine || null,
    extra: (opts.extra || []).map(function (x) { return String(x); }).filter(function (x) { return x; })
  };
  var callOne = opts.callAI || function (member, prompt) {
    return callAI(member.provider, member.key, member.model, prompt, { timeout: opts.timeout || 26000, maxTokens: 700 });
  };
  function localResult(member, why, prompt, t0, failReason) {
    var nums = committeeLocalPick(member, ctx);
    return {
      index: member.index, slot: member.slot, name: member.name, emoji: member.emoji, tag: member.tag,
      perspective: member.perspective, provider: member.provider, providerLabel: member.providerLabel,
      providerColor: member.providerColor, model: member.model, demo: member.demo,
      numbers: nums, reason: committeeLocalReason(member, nums, stats, ctx),
      ai: false, repaired: false, note: why || "", prompt: prompt || "", ms: Date.now() - t0,
      failReason: String(failReason || "")
    };
  }
  var jobs = members.map(function (member) {
    var t0 = Date.now();
    var prompt = committeePrompt(member, ctx);
    if (member.demo) return Promise.resolve(localResult(member, "체험 모드 · 내장 엔진", prompt, t0));
    /* 엉뚱한 슬롯의 키(다른 제공사 키·공백 섞임)는 API 를 부르지 않고 바로 알려 준다 */
    var shape = keyShapeIssue(member.provider, member.key);
    if (shape) return Promise.resolve(localResult(member, shape, prompt, t0, "키 형식 오류"));
    return Promise.resolve().then(function () {
      return callOne(member, prompt);
    }).then(function (out) {
      var text = out && typeof out === "object" ? out.text : out;
      var parsed = parseCommitteeReply(text, { fixed: sel.fixed, excluded: sel.excluded });
      if (!parsed.ok) return localResult(member, "AI 응답을 해석하지 못해 내장 엔진으로 대신", prompt, t0, "응답 해석 실패");
      return {
        index: member.index, slot: member.slot, name: member.name, emoji: member.emoji, tag: member.tag,
        perspective: member.perspective, provider: member.provider, providerLabel: member.providerLabel,
        providerColor: member.providerColor, model: (out && out.model) || member.model, demo: false,
        numbers: parsed.numbers, reason: parsed.reason || committeeLocalReason(member, parsed.numbers, stats, ctx),
        ai: true, repaired: parsed.repaired,
        note: (out && out.fallback ? "무료 한도·혼잡으로 " + out.model + " 자동 우회" : "") ||
          (parsed.repaired ? "AI 답을 고정수·제외수에 맞게 보정" : ""),
        prompt: prompt, ms: Date.now() - t0
      };
    }).catch(function (err) {
      var msg = err && err.message ? friendlyAIError(member, String(err.message)) : "AI 호출 실패";
      return localResult(member, msg.slice(0, 160), prompt, t0, tuneErrorShort(member.provider, err));
    });
  });
  return Promise.all(jobs).then(function (results) {
    results.sort(function (a, b) { return a.index - b.index; });
    /* v25 — 위원 조합에 패턴 배지를 붙이고, 내장 엔진 조합이 겹치거나 균형 밖이면 다시 뽑는다.
       AI가 준 조합은 그대로 두고 배지·균형 여부만 표시한다. */
    var guardOnC = opts.patternGuard == null ? PATTERN_GUARD.defaultOn : !!opts.patternGuard;
    var usedC = {};
    for (var ci = 0; ci < results.length; ci++) {
      var mc = results[ci];
      var kc = (mc.numbers || []).slice().sort(function (a, b) { return a - b; }).join(",");
      var ckc = patternGuardCheck(mc.numbers);
      if ((usedC[kc] || (guardOnC && !ckc.ok)) && !mc.ai) {
        for (var ct = 1; ct <= 8; ct++) {
          var cctx = {};
          for (var ck in ctx) if (Object.prototype.hasOwnProperty.call(ctx, ck)) cctx[ck] = ctx[ck];
          cctx.seed = String(ctx.seed) + "|cmfix" + ci + "|" + ct;
          var nums2 = committeeLocalPick(mc, cctx);
          var k2c = nums2.slice().sort(function (a, b) { return a - b; }).join(",");
          var c2c = patternGuardCheck(nums2);
          if (!usedC[k2c] && (!guardOnC || c2c.ok)) {
            mc.numbers = nums2;
            mc.reason = committeeLocalReason(mc, nums2, stats, ctx);
            mc.note = (mc.note ? mc.note + " · " : "") + "중복·균형 재추첨";
            kc = k2c; ckc = c2c;
            break;
          }
        }
      }
      mc.pattern = patternFeatures(mc.numbers);
      mc.patternBadge = patternBadge(mc.numbers);
      mc.patternGuard = { applied: guardOnC, balanced: ckc.ok, relaxed: guardOnC && !ckc.ok, reasons: ckc.reasons };
      mc.duplicate = !!usedC[kc];
      if (!usedC[kc]) usedC[kc] = 1;
    }
    var p9r = ctx.pairNine;
    return {
      ok: true, mode: "committee", members: results,
      common: committeeCommon(results),
      numbers: results[0] ? results[0].numbers.slice() : [],
      fixed: sel.fixed, excluded: sel.excluded, size: results.length,
      demo: results.every(function (r) { return r.demo; }),
      forSolfeggio: !!(opts.extra && opts.extra.length),
      forPair: !!(p9r && p9r.rounds && p9r.rounds.length),
      pairInfo: (p9r && p9r.rounds && p9r.rounds.length) ? {
        count: p9r.count, latest: p9r.latest, earliest: p9r.earliest,
        totalPairs: p9r.totalPairs, avgPct: p9r.avgPct,
        rule: p9r.rule || pairRuleInfo(PAIR_RULE_DEFAULT).id,
        ruleName: p9r.ruleName || pairRuleInfo(PAIR_RULE_DEFAULT).name,
        ruleTag: p9r.ruleTag || pairRuleInfo(PAIR_RULE_DEFAULT).tag,
        ruleLabel: p9r.ruleLabel || pairRuleDisplay(p9r.rule || PAIR_RULE_DEFAULT),
        topNumbers: (p9r.topNumbers || []).slice(0, LOTTO_PICK),
        recommended: (p9r.recommended || []).slice(0, LOTTO_PICK)
      } : null,
      seed: seed, statsLine: ctx.statsLine, note: committeeMetaText(results)
    };
  });
}

/* ═══════════════ v22 📊 공명 백테스트 — 3룰 vs 무작위 기준선 ═══════════════
   실제 역대 당첨번호로 1:1 공명 3개 룰을 과거 데이터에 그대로 돌려 본다.
   · 미래참조 0 — t회차 예측에는 t-1회차까지의 데이터(통계·잔향·동반출현·행성 위상)만 쓴다.
   · 결정론 기준 위상(위상 흔들림 0)으로 계산해 45×45 기본 행렬을 한 번만 만들어 캐시한다.
   · 평가 구간: 21회차 ~ 최신 회차 (직전 20회차 이력 확보).
   · 3룰: 📉 최근 가중감쇠(K=9, λ=0.7) · 🔥 최고 공명(K=3) · 🎯 직전 정밀짝(K=1)
   · 무작위 기준선: 평균 적중 0.8000개 · 5등+(3개 이상) 2.3834% (초기하분포 정확값)
   · 3등 이상은 회차별 당첨금이 달라 평균 예시값(1,500,000원)으로 계산한다. */
var PAIR_BACKTEST_START = 20;
var PAIR_BACKTEST_WINDOWS = [
  { id: "50",  label: "최근 50회",  n: 50 },
  { id: "100", label: "최근 100회", n: 100 },
  { id: "300", label: "최근 300회", n: 300 },
  { id: "all", label: "전체",       n: 0 }
];
var PAIR_BACKTEST_RANDOM = {
  meanHits: 0.8, sdHits: 0.7839,
  dist: { "0": 0.40056, "1": 0.42413, "2": 0.15147, "3": 0.02244, "4": 0.001365, "5": 0.0000287, "6": 0.000000123 },
  exactly3: 0.0224406, exactly4: 0.0013646, ge4: 0.0013935, ge5: 0.00002885, ge6: 0.000000123,
  ge3: 0.0238341,
  expectedPrize: 223.7
};
var PAIR_BACKTEST_PRIZES = { rank5: 5000, rank4: 50000, rank3: 1500000, ticket: 1000 };
var PAIR_BACKTEST_HONESTY = "로또는 독립 추첨이라 통계적으로는 무작위(0.80개)와 같으며, 참고·재미용 룰 비교입니다.";
var _pairBtStatic = null;
var _pairBtEchoBase = null;
var _pairBtPlanet = null;
var _pairBtCache = { key: "", data: null };

/* 공통 정적 기저 — 배음·화음 친화도 + 결정론(위상 0) 360스텝 적분 에너지 45×45 를 한 번만 계산한다.
   pairWaveCache 와 같은 식이되 sin 합각 공식(sin(a-d)=sin a cos d - cos a sin d)으로
   스텝마다 하던 Math.sin 을 표 조회로 바꿔 브라우저에서도 빠르다. */
function pairBacktestStatic() {
  if (_pairBtStatic) return _pairBtStatic;
  var pos = pairPositions();
  var steps = Math.max(1, Math.round(PAIR_STEPS));
  var span = PAIR_SPAN;
  var ts = new Float64Array(steps);
  var s, n;
  for (s = 0; s < steps; s++) ts[s] = (s / (steps - 1)) * span;
  var kG = 2 * Math.PI * GALAXY_BEAT, kE = 2 * Math.PI * EARTH_BEAT;
  var hz = new Float64Array(46), harm = new Float64Array(46), phase = new Float64Array(46);
  var kwn = new Float64Array(46);
  for (n = 1; n <= LOTTO_MAX; n++) {
    var c = numberCode(n);
    hz[n] = c.hz; harm[n] = c.harmonic; phase[n] = c.phase;
    kwn[n] = 2 * Math.PI * (c.hz / 9);
  }
  var bgG = [], bgE = [];
  for (var r = 0; r < 3; r++) {
    var g = new Float64Array(steps), e = new Float64Array(steps);
    for (s = 0; s < steps; s++) {
      g[s] = Math.sin(kG * ts[s] - r * 1.32);
      e[s] = Math.sin(kE * ts[s] + r * 0.94);
    }
    bgG.push(g); bgE.push(e);
  }
  var emit = [];
  for (n = 0; n <= LOTTO_MAX; n++) emit.push(null);
  for (var w = 1; w <= LOTTO_MAX; w++) {
    var em = new Float64Array(steps);
    for (s = 0; s < steps; s++) em[s] = Math.sin(kwn[w] * ts[s] + phase[w]);
    emit[w] = em;
  }
  var rsin = [], rcos = [];
  for (n = 0; n <= LOTTO_MAX; n++) { rsin.push(null); rcos.push(null); }
  for (n = 1; n <= LOTTO_MAX; n++) {
    var sa = new Float64Array(steps), ca = new Float64Array(steps);
    for (s = 0; s < steps; s++) {
      var a = kwn[n] * ts[s] + phase[n];
      sa[s] = Math.sin(a); ca[s] = Math.cos(a);
    }
    rsin[n] = sa; rcos[n] = ca;
  }
  var micro = new Float64Array(46 * 46), aff = new Float64Array(46 * 46);
  for (w = 1; w <= LOTTO_MAX; w++) {
    var pwc = pos[w] || { x: 0.5, y: 0.5, ring: 1 };
    var emw = emit[w];
    var cw = { hz: hz[w], harmonic: harm[w] };
    for (n = 1; n <= LOTTO_MAX; n++) {
      if (w === n) continue;
      var cn = { hz: hz[n], harmonic: harm[n] };
      var harmA = pairHarmonicAffinity(cw, cn);
      var chordA = pairChordAffinity(hz[n] / hz[w]);
      aff[w * 46 + n] = clamp(0.52 * harmA + 0.48 * chordA, 0, 1);
      var pn = pos[n] || { x: 0.5, y: 0.5, ring: 1 };
      var dx = pn.x - pwc.x, dy = pn.y - pwc.y;
      var delay = Math.sqrt(dx * dx + dy * dy) * 7.4;
      var cd = Math.cos(delay), sd = Math.sin(delay);
      var g2 = bgG[pn.ring], e2 = bgE[pn.ring];
      var sa2 = rsin[n], ca2 = rcos[n];
      var sum = 0, peak = 0;
      for (s = 0; s < steps; s++) {
        var galaxy = g2[s], earth = e2[s];
        var recv = sa2[s] * cd - ca2[s] * sd;
        var field = ((galaxy + earth) * 0.5) * 0.54 + ((emw[s] + recv) * 0.5) * 0.46;
        var inst = field * field;
        sum += inst;
        if (inst > peak) peak = inst;
      }
      var mean = sum / steps;
      micro[w * 46 + n] = 0.62 * mean + 0.38 * peak;
    }
  }
  _pairBtStatic = { micro: micro, aff: aff, fw: fractalWeights() };
  return _pairBtStatic;
}

/* 잔향 지형 기본 표 — echoField 의 (발신 src → 후보 n) 항을 한 번만 계산해 둔다 */
function pairBacktestEchoBase() {
  if (_pairBtEchoBase) return _pairBtEchoBase;
  var pos = pairPositions();
  var base = new Float64Array(46 * 46);
  for (var src = 1; src <= LOTTO_MAX; src++) {
    var c = numberCode(src), p0 = pos[src];
    for (var n = 1; n <= LOTTO_MAX; n++) {
      if (n === src) continue;
      var cn = numberCode(n), pn = pos[n];
      var dx = pn.x - p0.x, dy = pn.y - p0.y;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var spatial = Math.exp(-dist * 2.3);
      var res = 0.5 + 0.5 * Math.cos((c.phase - cn.phase) + dist * (c.harmonic + cn.harmonic) * 2.4);
      var kin = (c.harmonic % cn.harmonic === 0 || cn.harmonic % c.harmonic === 0) ? 0.32 : 0;
      base[src * 46 + n] = spatial * (0.28 + 0.72 * res) * (1 + kin);
    }
  }
  _pairBtEchoBase = base;
  return base;
}

function pairBacktestFastEcho(base, drawsList, u, outBuf, rawBuf) {
  var raw = rawBuf || new Float64Array(46);
  raw.fill(0);
  for (var r = 0; r < ECHO_ROUNDS; r++) {
    var idx = u - r;
    if (idx < 0) break;
    var d = drawsList[idx];
    if (!d) continue;
    var w = ECHO_WEIGHTS[r] || 0;
    var nums = (d.nums || []).slice();
    if (d.bonus) nums.push(d.bonus);
    for (var s = 0; s < nums.length; s++) {
      var src = Number(nums[s]) || 0;
      if (src < LOTTO_MIN || src > LOTTO_MAX) continue;
      var off = src * 46;
      for (var n = 1; n <= LOTTO_MAX; n++) raw[n] += w * base[off + n];
    }
  }
  var mx = 0;
  for (var n2 = 1; n2 <= LOTTO_MAX; n2++) if (raw[n2] > mx) mx = raw[n2];
  mx = mx || 1;
  var out = outBuf || new Float64Array(46);
  for (var n3 = 1; n3 <= LOTTO_MAX; n3++) out[n3] = raw[n3] / mx;
  return out;
}

/* 행성 배경장 상수 — planetField({epoch}).index 를 회차마다 빠르게 계산하기 위한 표 */
function pairBacktestPlanetConsts() {
  if (_pairBtPlanet) return _pairBtPlanet;
  var spec = planetSpec(), pos = pairPositions();
  var nK = spec.length;
  var cosA = new Float64Array(46), sinA = new Float64Array(46);
  var cosPC = new Float64Array(46 * 10), sinPC = new Float64Array(46 * 10);
  for (var n = 1; n <= LOTTO_MAX; n++) {
    var c = numberCode(n), p = pos[n] || { x: 0.5, y: 0.5 };
    var an = Math.atan2(p.y - 0.5, p.x - 0.5) * 1.6;
    cosA[n] = Math.cos(an); sinA[n] = Math.sin(an);
    var hzH = c.hz * c.harmonic;
    for (var k = 0; k < nK; k++) {
      var pc = (hzH / spec[k].hz) * Math.PI * 2 * 3;
      cosPC[n * 10 + k] = Math.cos(pc); sinPC[n * 10 + k] = Math.sin(pc);
    }
  }
  var wts = new Float64Array(nK), wsum = 0;
  for (k = 0; k < nK; k++) { wts[k] = 1 / (0.8 + k * 0.5); wsum += wts[k]; }
  var periods = spec.map(function (sp) { return sp.period; });
  var phase0 = spec.map(function (sp) { return sp.phase0; });
  _pairBtPlanet = { nK: nK, cosA: cosA, sinA: sinA, cosPC: cosPC, sinPC: sinPC, wts: wts, wsum: wsum, periods: periods, phase0: phase0 };
  return _pairBtPlanet;
}
function pairBacktestPlanetScale(epoch) {
  var pc = pairBacktestPlanetConsts();
  var nK = pc.nK;
  var ca = new Float64Array(nK), sa = new Float64Array(nK);
  for (var k = 0; k < nK; k++) {
    var period = pc.periods[k];
    var ang = pc.phase0[k] + (period > 0 ? (epoch / period) * Math.PI * 2 : 0);
    ca[k] = Math.cos(ang); sa[k] = Math.sin(ang);
  }
  var raw = new Float64Array(46), out = new Float64Array(46);
  var mn = Infinity, mx = -Infinity;
  for (var n = 1; n <= LOTTO_MAX; n++) {
    var cA = pc.cosA[n], sA = pc.sinA[n], sum = 0;
    var off = n * 10;
    for (k = 0; k < nK; k++) {
      var orbit = 0.5 + 0.5 * (ca[k] * cA + sa[k] * sA);
      var tone = 0.5 + 0.5 * (pc.cosPC[off + k] * ca[k] - pc.sinPC[off + k] * sa[k]);
      sum += pc.wts[k] * (0.55 * orbit + 0.45 * tone);
    }
    raw[n] = sum / pc.wsum;
    if (raw[n] < mn) mn = raw[n];
    if (raw[n] > mx) mx = raw[n];
  }
  var span = (mx - mn) || 1;
  var gain = PAIR_PLANET_GAIN;
  for (n = 1; n <= LOTTO_MAX; n++) {
    out[n] = 1 - gain + gain * clamp((raw[n] - mn) / span, 0, 1);
  }
  return out;
}

/* 키가 큰 순서로 6개 고르기 — 동점이면 낮은 번호(백테스트 argsort stable 과 동일) */
function pairBacktestTop6(keys, usedBuf) {
  var used = usedBuf || new Uint8Array(46);
  used.fill(0);
  var out = [];
  for (var c = 0; c < LOTTO_PICK; c++) {
    var bn = 0, bk = -Infinity;
    for (var n = 1; n <= LOTTO_MAX; n++) {
      if (used[n]) continue;
      if (keys[n] > bk) { bk = keys[n]; bn = n; }
    }
    if (!bn) break;
    used[bn] = 1; out.push(bn);
  }
  return out;
}

function pairBacktestWindowMetrics(hits, fromIdx) {
  var dist = [0, 0, 0, 0, 0, 0, 0];
  var total = 0, maxHits = 0, n = 0;
  for (var i = fromIdx; i < hits.length; i++) {
    var h = hits[i];
    if (h < 0) h = 0; if (h > 6) h = 6;
    dist[h]++; total += h; if (h > maxHits) maxHits = h; n++;
  }
  var meanHits = n ? total / n : 0;
  var exactly3 = dist[3], exactly4 = dist[4], ge5 = dist[5] + dist[6];
  var ge3 = exactly3 + exactly4 + ge5;
  var prizes = PAIR_BACKTEST_PRIZES;
  var spend = n * prizes.ticket;
  var prize = exactly3 * prizes.rank5 + exactly4 * prizes.rank4 + ge5 * prizes.rank3;
  return {
    n: n, totalHits: total,
    meanHits: Math.round(meanHits * 10000) / 10000,
    dist: dist,
    exactly3: exactly3, exactly4: exactly4, ge5: ge5, ge6: dist[6],
    ge3: ge3,
    ge3Rate: n ? Math.round((ge3 / n) * 100000) / 100000 : 0,
    exactly3Rate: n ? Math.round((exactly3 / n) * 100000) / 100000 : 0,
    exactly4Rate: n ? Math.round((exactly4 / n) * 100000) / 100000 : 0,
    ge5Rate: n ? Math.round((ge5 / n) * 100000) / 100000 : 0,
    maxHits: maxHits,
    spend: spend, prize: prize, profit: prize - spend
  };
}

/* 한 회차 분 — t-1회차(u)까지의 prefix 데이터로 S_u(w,n) · 번호별 r_u(n) · 그리디 락온을 만든다.
   작은 함수로 쪼개 두면 브라우저 V8 이 몇십 번 호출 만에 최적화해 전체가 빠르다. */
function pairBacktestSolveRound(u, d, drawsList, counts, maxc, echoBase, micro, aff, fw, R, T1, echoBuf, echoRaw, srcBufs, takenBuf) {
  var nums = cleanResultNumbers(d.nums);
  var i, j, n;
  for (i = 0; i < nums.length; i++) {
    for (j = i + 1; j < nums.length; j++) {
      var a = nums[i], b = nums[j];
      counts[a * 46 + b]++; counts[b * 46 + a]++;
      if (counts[a * 46 + b] > maxc) maxc = counts[a * 46 + b];
    }
  }
  var echo = pairBacktestFastEcho(echoBase, drawsList, u, echoBuf, echoRaw);
  var pscale = pairBacktestPlanetScale(Number(d.no) || 0);
  var rowBase = u * 46;
  for (n = 1; n <= LOTTO_MAX; n++) R[rowBase + n] = -Infinity;
  var invDenom = 1 / (maxc || 1);
  var wm = fw.micro, wd = fw.mid, wc = fw.macro;
  for (var si = 0; si < nums.length; si++) {
    var w = nums[si];
    var wOff = w * 46;
    var srow = srcBufs[si];
    for (n = 1; n <= LOTTO_MAX; n++) {
      if (n === w) continue;
      var fi = wm * micro[wOff + n] + wd * echo[n] + wc * (counts[wOff + n] * invDenom);
      var sc = aff[wOff + n] * (0.34 + 0.66 * fi) * pscale[n];
      srow[n] = sc;
      if (sc > R[rowBase + n]) R[rowBase + n] = sc;
    }
  }
  /* 그리디 top-1 락온 — 직전 정밀짝(K=1) 룰 */
  takenBuf.fill(0);
  for (var si2 = 0; si2 < nums.length; si2++) {
    var w2 = nums[si2], srow2 = srcBufs[si2];
    var bestN = 0, bestS = -Infinity;
    for (n = 1; n <= LOTTO_MAX; n++) {
      if (n === w2 || takenBuf[n]) continue;
      if (srow2[n] > bestS) { bestS = srow2[n]; bestN = n; }
    }
    if (bestN) { takenBuf[bestN] = 1; T1[rowBase + bestN] = 1; }
  }
  return maxc;
}

var PAIR_BT_POW70 = [1, 0.7, 0.49, 0.343, 0.2401, 0.16807, 0.117649, 0.0823543, 0.05764801];

/* 한 회차 평가 — t회차 예측(가중감쇠 K=9 · 최고공명 K=3 · 직전정밀짝 K=1)의 적중 개수 3개 */
function pairBacktestEvalRound(t, drawsList, R, T1, dec, mx3, dec3, keys, top6Used, actBuf) {
  var n, aStep;
  for (n = 1; n <= LOTTO_MAX; n++) { dec[n] = 0; mx3[n] = 0; dec3[n] = 0; }
  for (aStep = 0; aStep < 9; aStep++) {
    var idx9 = t - 1 - aStep;
    if (idx9 < 0) break;
    var rr = idx9 * 46, wt = PAIR_BT_POW70[aStep];
    for (n = 1; n <= LOTTO_MAX; n++) dec[n] += wt * R[rr + n];
    if (aStep < 3) {
      for (n = 1; n <= LOTTO_MAX; n++) {
        var rv = R[rr + n];
        if (rv > mx3[n]) mx3[n] = rv;
        dec3[n] += wt * rv;
      }
    }
  }
  var maxDec = 0, maxDec3 = 0;
  for (n = 1; n <= LOTTO_MAX; n++) {
    if (dec[n] > maxDec) maxDec = dec[n];
    if (dec3[n] > maxDec3) maxDec3 = dec3[n];
  }
  var invMaxDec = 1 / (maxDec || 1), invMaxDec3 = 1 / (maxDec3 || 1);
  for (n = 1; n <= LOTTO_MAX; n++) keys[n] = dec[n] + 1e-4 * (dec[n] * invMaxDec);
  var pickD = pairBacktestTop6(keys, top6Used);
  for (n = 1; n <= LOTTO_MAX; n++) keys[n] = mx3[n] + 1e-4 * (dec3[n] * invMaxDec3);
  var pickM = pairBacktestTop6(keys, top6Used);
  var t1row = (t - 1) * 46;

  actBuf.fill(0);
  var actNums = drawsList[t].nums || [];
  var i;
  for (i = 0; i < actNums.length; i++) actBuf[Number(actNums[i])] = 1;
  var hD = 0, hM = 0, hT = 0, k;
  for (k = 0; k < pickD.length; k++) if (actBuf[pickD[k]]) hD++;
  for (k = 0; k < pickM.length; k++) if (actBuf[pickM[k]]) hM++;
  for (n = 1; n <= LOTTO_MAX; n++) if (T1[t1row + n] && actBuf[n]) hT++;
  return [hD, hM, hT];
}

function computePairBacktest(stats) {
  var t0 = nowMs();
  var drawsList = (stats && stats.draws) ? stats.draws : defaultStats().draws;
  var N = drawsList.length;
  if (N < PAIR_BACKTEST_START + 2) return { ok: false, message: "백테스트에 필요한 회차가 부족합니다." };
  var st = pairBacktestStatic();
  var micro = st.micro, aff = st.aff, fw = st.fw;
  var echoBase = pairBacktestEchoBase();
  var U = N - 1;
  var counts = new Float64Array(46 * 46);
  var maxc = 0;
  var R = new Float64Array(U * 46);
  var T1 = new Uint8Array(U * 46);
  var echoRaw = new Float64Array(46), echoBuf = new Float64Array(46);
  var srcBufs = [], i;
  for (i = 0; i < PAIR_SOURCES; i++) srcBufs.push(new Float64Array(46));
  var takenBuf = new Uint8Array(46);
  var u;
  for (u = 0; u < U; u++) {
    maxc = pairBacktestSolveRound(u, drawsList[u], drawsList, counts, maxc, echoBase, micro, aff, fw, R, T1, echoBuf, echoRaw, srcBufs, takenBuf);
  }
  /* 평가: t = 20..N-1 (21회차~최신) — t회차 예측에는 t-1회차까지의 데이터만 사용 */
  var rounds = [], hitsById = { decay9: [], max3: [], top1: [] };
  var dec = new Float64Array(46), mx3 = new Float64Array(46), dec3 = new Float64Array(46);
  var keys = new Float64Array(46);
  var top6Used = new Uint8Array(46);
  var actBuf = new Uint8Array(46);
  for (var t = PAIR_BACKTEST_START; t < N; t++) {
    var h = pairBacktestEvalRound(t, drawsList, R, T1, dec, mx3, dec3, keys, top6Used, actBuf);
    rounds.push(Number(drawsList[t].no) || (t + 1));
    hitsById.decay9.push(h[0]);
    hitsById.max3.push(h[1]);
    hitsById.top1.push(h[2]);
  }
  var total = rounds.length;
  var windows = {};
  for (var wi = 0; wi < PAIR_BACKTEST_WINDOWS.length; wi++) {
    var wdef = PAIR_BACKTEST_WINDOWS[wi];
    var fromIdx = wdef.n ? Math.max(0, total - wdef.n) : 0;
    var wn = total - fromIdx;
    var wobj = {
      id: wdef.id, label: wdef.label, n: wn,
      from: rounds[fromIdx] || 0, to: rounds[total - 1] || 0,
      rules: []
    };
    for (var ri = 0; ri < PAIR_RULES.length; ri++) {
      var rd2 = PAIR_RULES[ri];
      var m = pairBacktestWindowMetrics(hitsById[rd2.id], fromIdx);
      m.id = rd2.id; m.emoji = rd2.emoji; m.name = rd2.name; m.tag = rd2.tag; m.desc = rd2.desc; m.evidence = rd2.evidence;
      wobj.rules.push(m);
    }
    windows[wdef.id] = wobj;
  }
  return {
    ok: true, at: nowMs(), ms: nowMs() - t0,
    dataInfo: {
      N: N, latestNo: (stats && stats.latestNo) || 0,
      from: rounds[0] || 0, to: rounds[total - 1] || 0, n: total,
      startRound: PAIR_BACKTEST_START + 1
    },
    windows: windows,
    baseline: PAIR_BACKTEST_RANDOM,
    prizes: PAIR_BACKTEST_PRIZES,
    honesty: PAIR_BACKTEST_HONESTY,
    method: "미래참조 0 — t회차 예측에는 t-1회차까지의 데이터만 사용 · 결정론 기준 위상(위치 흔들림 0) · " +
      (rounds[0] || 0) + "~" + (rounds[total - 1] || 0) + "회 " + total.toLocaleString() + "회 평가"
  };
}

/* 전체 구간 결과를 한 번 계산해 캐시한다 — 구간 칩 전환은 캐시에서 바로 집계 */
function runPairBacktest(opts) {
  opts = opts || {};
  var stats = opts.stats || defaultStats();
  var drawsList = stats.draws || [];
  var key = stats.N + "|" + stats.latestNo + "|" + (drawsList.length ? (drawsList[drawsList.length - 1].nums || []).join(",") : "");
  if (_pairBtCache.key === key && _pairBtCache.data) return _pairBtCache.data;
  var data = computePairBacktest(stats);
  if (data.ok) _pairBtCache = { key: key, data: data };
  return data;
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
    gemini: { key: "", model: "gemini-2.5-flash-lite" },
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

/* date 는 선택 — "2026-12-12" 처럼 추첨일을 주면 통계·최근 회차 카드가 그 날짜를 쓴다.
   전에는 날짜가 늘 빈 문자열이라 온라인에서 받은 회차의 추첨일이 비어 있었다. */
function addDraw(no, nums, bonus, date) {
  var v = validateDrawInput(no, nums, bonus, date);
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
  normalizeDrawDate: normalizeDrawDate,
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
  isGoogleAuthKey: isGoogleAuthKey, vertexExpressRequest: vertexExpressRequest,
  aiRequestVariants: aiRequestVariants, aiHostRetryable: aiHostRetryable, aiTimeoutError: aiTimeoutError,
  VERTEX_EXPRESS_ENDPOINT: VERTEX_EXPRESS_ENDPOINT,
  testAIKey: testAIKey, aiTestErrorText: aiTestErrorText, AI_TEST_PROMPT: AI_TEST_PROMPT,
  AI_TEST_TIMEOUT_MS: AI_TEST_TIMEOUT_MS,
  storeGet: storeGet, storeSet: storeSet, storeRemove: storeRemove,
  storeRawGet: storeRawGet, storeRawSet: storeRawSet,
  /* v25 🎯 패턴 균형 가드 · 중복 차단 · 관심표 백업/복원 */
  PATTERN_GUARD: PATTERN_GUARD, PATTERN_GUARD_KEY: PATTERN_GUARD_KEY, PATTERN_GUARD_NOTE: PATTERN_GUARD_NOTE,
  patternFeatures: patternFeatures, patternGuardCheck: patternGuardCheck, patternBadge: patternBadge,
  patternSourceTag: patternSourceTag, stampPattern: stampPattern, patternGuardSnapshot: patternGuardSnapshot,
  loadPatternGuard: loadPatternGuard, savePatternGuard: savePatternGuard,
  FAVORITES_BACKUP_KEY: FAVORITES_BACKUP_KEY, FAVORITES_SNAPSHOT_KEY: FAVORITES_SNAPSHOT_KEY,
  FAVORITES_CORRUPT_KEY: FAVORITES_CORRUPT_KEY, FAVORITE_SNAPSHOT_MAX: FAVORITE_SNAPSHOT_MAX,
  favoritesParseList: favoritesParseList, favoritesSnapshot: favoritesSnapshot,
  favoritesBackup: favoritesBackup, favoritesSnapshots: favoritesSnapshots, favoritesHealth: favoritesHealth,
  favoritesExport: favoritesExport, favoritesImport: favoritesImport,
  favoritesRestoreFromBackup: favoritesRestoreFromBackup, favoritesWeekSummaryText: favoritesWeekSummaryText,
  historyList: historyList, historyAdd: historyAdd, historyRemove: historyRemove,
  historyClear: historyClear, formatHistoryText: formatHistoryText, formatGamesText: formatGamesText,
  commonNumbers: commonNumbers, historyCommon: historyCommon,
  FREQUENCIES: FREQUENCIES, frequencyProfile: frequencyProfile, harmonicFor: harmonicFor,
  /* v19 🎵 솔페지오 9음계 — 174 · 285 · 396 · 417 · 528 · 639 · 741 · 852 · 963Hz */
  SOLFEGGIO: SOLFEGGIO, SOLFEGGIO_BY_HZ: SOLFEGGIO_BY_HZ, SOLFEGGIO_TOP: SOLFEGGIO_TOP,
  SOLFEGGIO_STEP_MS: SOLFEGGIO_STEP_MS, solfeggioProfile: solfeggioProfile, isSolfeggioHz: isSolfeggioHz,
  solfeggioStep: solfeggioStep, solfeggioAggregate: solfeggioAggregate,
  solfeggioLines: solfeggioLines, solfeggioBrief: solfeggioBrief, solfeggioAudioPlan: solfeggioAudioPlan,
  SOLFEGGIO_KEY: SOLFEGGIO_KEY, solfeggioSnapshot: solfeggioSnapshot,
  loadSolfeggio: loadSolfeggio, saveSolfeggio: saveSolfeggio, clearSolfeggio: clearSolfeggio,
  /* v16 🪐 작은 태양계 — 10개 천체 고유주파수 */
  PLANET_FREQUENCIES: PLANET_FREQUENCIES, PLANET_BY_HZ: PLANET_BY_HZ, PLANET_BY_ID: PLANET_BY_ID,
  planetProfile: planetProfile, isPlanetHz: isPlanetHz, PLANET_GAIN: PLANET_GAIN, PLANET_FOCUS: PLANET_FOCUS,
  PLANET_EPOCH: PLANET_EPOCH, planetSpec: planetSpec, planetSpecOne: planetSpecOne,
  PLANET_MOON_GAP: PLANET_MOON_GAP, PLANET_SPEED_BASE: PLANET_SPEED_BASE, PLANET_SPEED_EXP: PLANET_SPEED_EXP,
  planetOrbitPos: planetOrbitPos, planetRadiusOf: planetRadiusOf, planetField: planetField,
  ECHO_ROUNDS: ECHO_ROUNDS, ECHO_WEIGHTS: ECHO_WEIGHTS, ECHO_GAIN: ECHO_GAIN, TOAD_ECHO_BIAS: TOAD_ECHO_BIAS,
  ECHO_PALETTE: ECHO_PALETTE, numberCode: numberCode, echoRecent: echoRecent, echoField: echoField,
  echoInfo: echoInfo, toadEchoWeights: toadEchoWeights,
  PAIR_STEPS: PAIR_STEPS, PAIR_MIN_STEPS: PAIR_MIN_STEPS, PAIR_SPAN: PAIR_SPAN,
  PAIR_CEILING: PAIR_CEILING, PAIR_SOURCES: PAIR_SOURCES, PAIR_PHASE_JITTER: PAIR_PHASE_JITTER,
  PAIR_CANDIDATE_MAX: PAIR_CANDIDATE_MAX, PAIR_ROUNDS: PAIR_ROUNDS,
  pairWaveCache: pairWaveCache, pairRecentDraws: pairRecentDraws,
  PAIR_PLANET_GAIN: PAIR_PLANET_GAIN, pairPlanetField: pairPlanetField,
  PAIR_TIMING: PAIR_TIMING,
  PHI: PHI, GOLDEN_ANGLE_DEG: GOLDEN_ANGLE_DEG, GOLDEN_ANGLE_RAD: GOLDEN_ANGLE_RAD,
  FRACTAL_SCALES: FRACTAL_SCALES, FRACTAL_MICRO_COUNT: FRACTAL_MICRO_COUNT, FRACTAL_GAIN: FRACTAL_GAIN,
  fractalWeights: fractalWeights, fractalSpec: fractalSpec, goldenSpiralPoint: goldenSpiralPoint,
  fractalRingRadii: fractalRingRadii, fractalPhase: fractalPhase, macroFlow: macroFlow,
  normalizeLayer: normalizeLayer, layerEnergy: layerEnergy, fractalDominant: fractalDominant,
  fractalResonance: fractalResonance, pairMacroMap: pairMacroMap,
  TUNE_FREQ_CANDIDATES: TUNE_FREQ_CANDIDATES, TUNE_PAIR_CANDIDATES: TUNE_PAIR_CANDIDATES,
  TUNE_TIMEOUT_MS: TUNE_TIMEOUT_MS, TUNE_MAX_TOKENS: TUNE_MAX_TOKENS,
  TUNE_TOTAL_BUDGET_MS: TUNE_TOTAL_BUDGET_MS, TUNE_MIN_ATTEMPT_MS: TUNE_MIN_ATTEMPT_MS,
  tuneKeyProviders: tuneKeyProviders, buildTuneBrief: buildTuneBrief, tunePrompt: tunePrompt,
  parseTuneText: parseTuneText, tuneNumbers: tuneNumbers, builtinTune: builtinTune,
  applyTune: applyTune, tuneLabel: tuneLabel, tuneSnapshot: tuneSnapshot, orchestrateTune: orchestrateTune,
  tuneErrorShort: tuneErrorShort, tuneFailEntry: tuneFailEntry, tuneFailureSummary: tuneFailureSummary,
  tuneRouteLine: tuneRouteLine, tuneRouteDetail: tuneRouteDetail, tuneAttempt: tuneAttempt,
  orchestrateTuneMulti: orchestrateTuneMulti,
  pairLatest: pairLatest, pairPhases: pairPhases, pairResonance: pairResonance,
  pairHarmonicAffinity: pairHarmonicAffinity, pairChordAffinity: pairChordAffinity,
  pairIntegrate: pairIntegrate, pairPercent: pairPercent, runPair: runPair,
  runPairRounds: runPairRounds, pairNineSummary: pairNineSummary, pairNineCommitteeLines: pairNineCommitteeLines,
  RECENT33_WINDOW: RECENT33_WINDOW, RECENT33_UNIVERSES: RECENT33_UNIVERSES, RECENT33_KEY: RECENT33_KEY,
  RECENT33_PERSPECTIVES: RECENT33_PERSPECTIVES, recent33PerspectiveInfo: recent33PerspectiveInfo,
  /* v26 — 슬롯 성향 반영 · 위원 분산(겹침 ≤ 2) */
  RECENT33_SLOT_VIEWS: RECENT33_SLOT_VIEWS, RECENT33_DIVERSITY: RECENT33_DIVERSITY,
  recent33ViewOf: recent33ViewOf, loadDiversityGuard: loadDiversityGuard, saveDiversityGuard: saveDiversityGuard,
  recent33OverlapStats: recent33OverlapStats, recent33PerspectiveTop: recent33PerspectiveTop,
  recent33Finalize: recent33Finalize, recent33BalanceScore: recent33BalanceScore,
  recentDrawsSummary: recentDrawsSummary, recent33ScoreParts: recent33ScoreParts, recent33Blend: recent33Blend,
  recent33LocalPick: recent33LocalPick, recent33LocalReason: recent33LocalReason, recent33MemberPrompt: recent33MemberPrompt,
  recent33Members: recent33Members, recent33PublicSummary: recent33PublicSummary, recent33Assemble: recent33Assemble,
  runRecent33Local: runRecent33Local, runRecent33AI: runRecent33AI,
  recent33Snapshot: recent33Snapshot, normalizeRecent33: normalizeRecent33, loadRecent33: loadRecent33, saveRecent33: saveRecent33,
  PAIR_RULES: PAIR_RULES, PAIR_RULE_DEFAULT: PAIR_RULE_DEFAULT, pairRuleInfo: pairRuleInfo,
  pairRuleDisplay: pairRuleDisplay, pairRuleCompute: pairRuleCompute, applyPairRule: applyPairRule,
  PAIR_BACKTEST_START: PAIR_BACKTEST_START, PAIR_BACKTEST_WINDOWS: PAIR_BACKTEST_WINDOWS,
  PAIR_BACKTEST_RANDOM: PAIR_BACKTEST_RANDOM, PAIR_BACKTEST_PRIZES: PAIR_BACKTEST_PRIZES,
  PAIR_BACKTEST_HONESTY: PAIR_BACKTEST_HONESTY, runPairBacktest: runPairBacktest,
  pairBacktestStatic: pairBacktestStatic, pairBacktestPlanetScale: pairBacktestPlanetScale,
  pairBacktestEchoBase: pairBacktestEchoBase, pairBacktestFastEcho: pairBacktestFastEcho,
  pairBacktestWindowMetrics: pairBacktestWindowMetrics,
  pairTimeline: pairTimeline,
  GALAXY_MHZ: GALAXY_MHZ, EARTH_SCHUMANN_HZ: EARTH_SCHUMANN_HZ, COSMIC_HZ: COSMIC_HZ,
  GALAXY_BEAT: GALAXY_BEAT, EARTH_BEAT: EARTH_BEAT, COSMIC_PROFILE: COSMIC_PROFILE,
  FREQ_BOARD_KEY: FREQ_BOARD_KEY, freqBoardKey: freqBoardKey, freqBoardOrder: freqBoardOrder,
  freqBoardPut: freqBoardPut, freqBoardRows: freqBoardRows, freqBoardCommon: freqBoardCommon,
  isBoardFrequency: isBoardFrequency,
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
  AUDIO_PLANS: AUDIO_PLANS, audioPlan: audioPlan, pairAudioPlan: pairAudioPlan, CARRIER_LOW: CARRIER_LOW, CARRIER_MID: CARRIER_MID,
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
  committeeMetaText: committeeMetaText, committeeMemberStatus: committeeMemberStatus,
  committeeStatusSummary: committeeStatusSummary, runCommittee: runCommittee, PERSPECTIVES: PERSPECTIVES,
  COMMITTEE_KEY: COMMITTEE_KEY, COMMITTEE_SLOTS: COMMITTEE_SLOTS, COMMITTEE_MIN: COMMITTEE_MIN, COMMITTEE_MAX: COMMITTEE_MAX,
  defaultDraws: defaultDraws, defaultStats: defaultStats, invalidateStats: invalidateStats,
  addDraw: addDraw, dataBadge: dataBadge,
  HISTORY_KEY: HISTORY_KEY, KEYS_KEY: KEYS_KEY, EXTRA_KEY: EXTRA_KEY
};
if (typeof window !== "undefined") window.LottoCore = LottoCore;
if (typeof module !== "undefined" && module.exports) module.exports = LottoCore;
/* @@LOTTO_CORE_END@@ */
