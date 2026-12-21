// test/ai-lotto-v6.test.mjs
// 👑 AI 로또 v6 — 웅장한 황금 두꺼비 대왕 · 떨림 제거 · 응가 후 번호 공개
//   · 두꺼비는 0.7Hz 호흡만 하고 난수 지터로 떨지 않는다 (대기·이동·힘주기·종료)
//   · 번호는 응가(poop)로 공이 튀어나오는 순간에만 공개된다 (캡션·결과 카드·트레이)
//   · 황금 두꺼비 대왕: 보석 왕관·금테 눈·눈썹 능선·턱밑 주머니·여의주·금빛 오라
//   · 📊 주파수별 공명 결과표: 주파수마다 한 줄씩 누적(같은 주파수는 그 줄만 갱신)
//   · 🔊 주파수 소리: 369/639/963Hz 실제 사인파, 3/6/9/7.83Hz 는 캐리어 진폭 변조
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const LOTTO = path.join(REPO_ROOT, 'www', 'lotto');
const HTML_PATH = path.join(LOTTO, 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');

function loadCore() {
  const a = html.indexOf('/* @@LOTTO_CORE_START@@ */');
  const b = html.indexOf('/* @@LOTTO_CORE_END@@ */');
  const coreSrc = html.slice(a, b);
  const drawsJson = html.match(/window\.LOTTO_DRAWS_RAW = (\[[\s\S]*?\]);\n/)[1];
  const ctx = vm.createContext({
    console, Date, Math, JSON, isFinite, Object, Array, Number, String, RegExp,
    parseInt, parseFloat, Promise, setTimeout, clearTimeout
  });
  ctx.window = ctx;
  ctx.LOTTO_DRAWS_RAW = JSON.parse(drawsJson);
  vm.runInContext(coreSrc, ctx);
  return ctx.window.LottoCore;
}
const C = loadCore();

/* ───────────── 1. 번호 스포일러 차단 ───────────── */

test('v6 스포일러: 응가(poop) 전 단계 캡션에는 목표 번호가 절대 나오지 않는다', () => {
  const before = ['idle', 'look', 'tongue', 'retract', 'swallow', 'strain'];
  for (const num of [1, 7, 22, 45]) {
    for (const phase of before) {
      const cap = C.toadCaption(phase, num);
      assert.ok(cap.length > 0, phase + ' 문구가 있다');
      assert.ok(!cap.includes(String(num)), phase + ' 캡션에 번호 노출: ' + cap);
      assert.ok(!new RegExp('(^|[^0-9])' + num + '($|[^0-9])').test(cap), phase + ' 숫자 노출');
    }
  }
});

test('v6 스포일러: 응가(poop) 단계에서만 번호를 공개한다', () => {
  for (const num of [1, 22, 45]) {
    const cap = C.toadCaption('poop', num);
    assert.ok(cap.includes(num + '번 등장'), 'poop 공개 문구: ' + cap);
    assert.ok(cap.includes('💩'));
  }
});

test('v6 스포일러: 단계 문구 자체에 숫자가 없고, 궁금증만 남긴다', () => {
  for (const p of C.TOAD_PHASES) {
    if (p.id === 'poop') continue;
    assert.ok(!/[0-9]/.test(p.msg), p.id + ' 문구에 숫자: ' + p.msg);
  }
  assert.ok(C.TOAD_PHASE_CAPTIONS.swallow.includes('과연'));
  assert.ok(C.TOAD_PHASE_CAPTIONS.look.includes('노리는'));
});

test('v6 스포일러: 3D 무대도 번호를 먼저 말하지 않는 캡션 함수를 쓴다', () => {
  assert.ok(html.includes('CORE.toadCaption(phaseId, num)'), 'enterPhase 가 코어 캡션 사용');
  for (const bad of ['"번 공… 저거다"', '혀가 천천히 " + num', '"번을 감아온다"', '"꿀꺽… " + num']) {
    assert.ok(!html.includes(bad), '예전 스포일러 문구가 남아 있다: ' + bad);
  }
});

test('v6 스포일러: 두꺼비 결과 카드는 응가 전까지 "?"로 가려진다', () => {
  assert.ok(html.includes('mask: staged'));
  assert.ok(html.includes('var staged = res.mode === "toad" || res.mode === "pair"'));
  assert.ok(html.includes('class="ball mask"'));
  assert.ok(html.includes('.ball.mask'));
  assert.ok(html.includes('revealed = !staged'));
  /* 응가가 끝나면 같은 결과를 가리지 않고 다시 그린다 */
  assert.match(html, /revealed = true;\s*renderResult\(res\);/);
});

/* ───────────── 2. 떨림 0 ───────────── */

test('v6 떨림: 두꺼비 몸짓은 같은 시간이면 늘 같은 값(난수 없음)이고 60fps에서 매프레임 매끄럽다', () => {
  for (const st of [{}, { squat: 0.3, belly: 0.4, move: 0.2 }, { hop: 0.12, belly: 0.8 }]) {
    const a = C.toadMotion(3.21, st);
    const b = C.toadMotion(3.21, st);
    assert.equal(a.y, b.y);
    assert.equal(a.x, b.x);
    assert.equal(a.rollZ, b.rollZ);
  }
  let maxStep = 0;
  let prev = C.toadMotion(0, {});
  for (let i = 1; i <= 600; i++) {
    const t = i / 60;
    const p = C.toadMotion(t, {});
    maxStep = Math.max(maxStep, Math.abs(p.y - prev.y));
    prev = p;
  }
  assert.ok(maxStep < 0.004, '프레임 사이 y 변화 ' + maxStep.toFixed(5) + ' — 떨림 없음');
});

test('v6 떨림: 호흡은 0.7Hz 의 느긋한 저주파(10초에 14번)뿐이다', () => {
  assert.ok(Math.abs(C.TOAD_BREATH_HZ - 0.7) < 1e-9);
  let crossings = 0;
  let last = C.toadBreath(0);
  if (last === 0) last = 1e-9;
  for (let i = 1; i <= 1000; i++) {
    const v = C.toadBreath(i * 0.01);
    if (v === 0) continue;
    if ((v > 0) !== (last > 0)) crossings++;
    last = v;
  }
  /* 0.7Hz → 10초에 주기 7번 = 영점 통과 14번 */
  assert.ok(crossings >= 13 && crossings <= 15, '영점 통과 ' + crossings);
  for (let t = 0; t < 20; t += 0.13) {
    assert.ok(Math.abs(C.toadBreathOffset(t)) <= 0.0161, '호흡 진폭이 작다');
  }
});

test('v6 떨림: 힘주기는 덜덜 떨지 않고 배가 단조 증가로 부푼다', () => {
  assert.equal(C.toadStrainSwell(0), 0);
  assert.equal(C.toadStrainSwell(1), 1);
  let prev = -1;
  let maxJump = 0;
  let lastSwell = C.toadStrainSwell(0);
  for (let i = 0; i <= 60; i++) {
    const v = C.toadStrainSwell(i / 60);
    assert.ok(v >= prev, '단조 증가');
    prev = v;
    maxJump = Math.max(maxJump, Math.abs(v - lastSwell));
    lastSwell = v;
  }
  assert.ok(maxJump < 0.06, '프레임 사이 팽창 폭 ' + maxJump.toFixed(3));
});

test('v6 떨림: 3D 두꺼비 몸짓에 난수 지터·shake 상태가 남아 있지 않다', () => {
  const a = html.indexOf('function updateToad(dt, time)');
  const b = html.indexOf('function updateTongue(', a);
  assert.ok(a > 0 && b > a);
  const body = html.slice(a, b);
  assert.ok(!body.includes('Math.random'), 'updateToad 안에 난수 없음');
  assert.ok(!body.includes('shake'), 'updateToad 안에 shake 없음');
  assert.ok(!html.includes('state.shake'), 'shake 상태 자체가 없다');
  /* 2D 폴백도 같은 0.7Hz 호흡을 쓴다 */
  assert.ok(html.includes('Math.sin(2 * Math.PI * 0.7 * time)'));
});

/* ───────────── 3. 웅장한 황금 두꺼비 대왕 ───────────── */

test('v6 두꺼비 조형: 보석 왕관·금테 눈·눈썹 능선·턱밑 주머니·여의주·금빛 오라가 있다', () => {
  for (const part of [
    '황금 두꺼비 대왕', '왕관', '루비', '에메랄드', '사파이어',
    '금테 눈', '눈썹 능선', '금빛 주머니', '여의주', '황금 오라', '엽전 메달'
  ]) assert.ok(html.includes(part), part);
  assert.ok(html.includes('OctahedronGeometry'), '보석 컷');
  assert.ok(html.includes('matRuby') && html.includes('matEmerald') && html.includes('matSapphire'));
  assert.ok(html.includes('metalness: 0.88'), '순금 메탈릭 광택');
  assert.ok(html.includes('envMapIntensity: 1.25'));
});

test('v6 두꺼비 조형: 반복 소품은 인스턴싱으로 묶어 드로우콜을 아낀다', () => {
  assert.ok(html.includes('K.addInstanced(toad'), '등 혹 인스턴싱');
  assert.ok(html.includes('K.addInstanced(headGroup'), '금테 눈 인스턴싱');
  assert.ok(html.includes('K.addInstanced(crown'), '왕관 뾰족 장식 인스턴싱');
  assert.ok(!html.includes('for (var t = -1; t <= 1; t++)'), '발가락 12개 개별 메시 제거');
});

/* ───────────── 4. 주파수별 공명 결과표 ───────────── */

test('v6 주파수표: 주파수를 바꿔 뽑아도 각 줄이 남고, 같은 주파수는 그 줄만 갱신된다', () => {
  let board = {};
  board = C.freqBoardPut(board, { hz: C.COSMIC_HZ, numbers: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual(Array.from(C.freqBoardRows(board).map((r) => r.key)), [C.COSMIC_HZ]);
  board = C.freqBoardPut(board, { hz: 126.22, numbers: [5, 6, 7, 8, 9, 10] });
  board = C.freqBoardPut(board, { hz: 136.1, numbers: [3, 6, 9, 12, 15, 18] });
  assert.deepEqual(Array.from(C.freqBoardRows(board).map((r) => r.key)), [C.COSMIC_HZ, '126.22', '136.1']);
  assert.deepEqual(Array.from(board[C.COSMIC_HZ].numbers), [1, 2, 3, 4, 5, 6], '은하×지구 유지');
  /* 같은 주파수 다시 뽑기 → 그 줄만 교체 + 횟수 증가 */
  board = C.freqBoardPut(board, { hz: 126.22, numbers: [11, 12, 13, 14, 15, 16] });
  assert.deepEqual(Array.from(board['126.22'].numbers), [11, 12, 13, 14, 15, 16]);
  assert.equal(board['126.22'].count, 2);
  assert.equal(board[C.COSMIC_HZ].count, 1);
  assert.deepEqual(Array.from(board['136.1'].numbers), [3, 6, 9, 12, 15, 18]);
  /* v19: 369·639·963Hz, v20: 3·6·9Hz 줄은 더 이상 표에 서지 않는다 (예전 기록도 걸러진다) */
  for (const legacyHz of [3, 6, 9, 369]) {
    const legacy = C.freqBoardPut({}, { hz: legacyHz, numbers: [3, 6, 9, 12, 15, 18] });
    assert.deepEqual(Array.from(C.freqBoardRows(legacy)), [], 'v20: ' + legacyHz + 'Hz 줄은 표에 안 남는다');
  }
});

test('v6 주파수표: 은하×지구 줄은 따로 서고, 2개 이상 주파수에 겹친 번호만 공통으로 뽑힌다', () => {
  let board = {};
  board = C.freqBoardPut(board, { hz: C.COSMIC_HZ, numbers: [1, 2, 3, 4, 5, 6] });
  board = C.freqBoardPut(board, { hz: 126.22, numbers: [6, 7, 8, 9, 10, 11] });
  const rows = C.freqBoardRows(board);
  assert.deepEqual(Array.from(rows.map((r) => r.key)), [C.COSMIC_HZ, '126.22']);
  assert.equal(rows[0].label, C.COSMIC_PROFILE.label);
  assert.deepEqual(Array.from(C.freqBoardCommon(board)), [6]);
  board = C.freqBoardPut(board, { hz: 136.1, numbers: [6, 8, 22, 23, 24, 25] });
  assert.deepEqual(Array.from(C.freqBoardCommon(board)), [6, 8]);
  /* 한 줄만 있을 때는 공통이 없다 */
  const only = C.freqBoardPut({}, { hz: C.COSMIC_HZ, numbers: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual(Array.from(C.freqBoardCommon(only)), []);
});

test('v6 주파수표: 결과표는 저장되어 새로 열어도 남고, 초기화하면 비워진다', () => {
  assert.equal(C.FREQ_BOARD_KEY, 'lotto_freq_board_v1');
  const saved = C.freqBoardPut({}, { hz: 126.22, numbers: [2, 4, 6, 8, 10, 12], at: 1 });
  C.saveFreqBoard(saved);
  const back = C.loadFreqBoard();
  assert.deepEqual(Array.from(back['126.22'].numbers), [2, 4, 6, 8, 10, 12]);
  const empty = C.clearFreqBoard();
  assert.deepEqual(Array.from(C.freqBoardRows(empty)), []);
  assert.deepEqual(Array.from(C.freqBoardRows(C.loadFreqBoard())), []);
});

test('v6 주파수표: 화면에 표·초기화 버튼이 있고 주파수 모드에서만 보인다', () => {
  assert.ok(html.includes('id="freqBoard"'));
  assert.ok(html.includes('📊 주파수별 공명 결과표'));
  assert.ok(html.includes('id="btnFreqReset"'));
  assert.ok(html.includes('$("#freqBoard").hidden = id !== "freq"'));
  assert.ok(html.includes('rememberFreqResult(result)'));
});

/* ───────────── 5. 주파수 소리 ───────────── */

test('v6 소리: 솔페지오 174~963Hz 는 실제 그 주파수의 사인파로 낸다', () => {
  for (const hz of [174, 528, 963]) {
    const plan = C.audioPlan(hz);
    assert.equal(plan.mode, 'tone');
    assert.equal(plan.carrier, hz);
    assert.equal(plan.lfo, 0);
    assert.ok(plan.partials.length >= 1, '은은한 하모닉');
    assert.equal(plan.solfeggio > 0, true, '솔페지오 음 표시');
    assert.equal(C.solfeggioAudioPlan(hz).carrier, hz);
  }
});

test('v6 소리: 🌍🌌 은하×지구는 가청 캐리어에 슈만 7.83Hz 진폭 변조(LFO)를 건다', () => {
  /* v20: 3·6·9Hz 소리 계획은 지워지고 모르는 값은 🌍🌌 은하×지구 소리로 이어진다 */
  for (const gone of ['3', '6', '9']) assert.equal(C.AUDIO_PLANS[gone], undefined, gone + ' 소리 없음');
  const cosmic = C.audioPlan(C.COSMIC_HZ);
  assert.equal(cosmic.mode, 'am');
  assert.ok(Math.abs(cosmic.lfo - 7.83) < 1e-9, '슈만 공명 7.83Hz 변조');
  assert.ok(cosmic.carrier >= 20, '캐리어가 가청대역 (' + cosmic.carrier + 'Hz)');
  assert.equal(cosmic.carrier, C.CARRIER_LOW);
  for (const legacy of [3, 6, 9]) assert.equal(C.audioPlan(legacy).key, 'cosmic', legacy + 'Hz → 은하×지구 소리');
});

test('v6 소리: 볼륨은 낮고 듣기 편하며, 없는 주파수는 안전한 기본값으로 떨어진다', () => {
  for (const key of Object.keys(C.AUDIO_PLANS)) {
    const plan = C.AUDIO_PLANS[key];
    assert.ok(plan.level <= 0.08, key + ' 볼륨 ' + plan.level);
    for (const pt of plan.partials) assert.ok(pt.gain <= 0.15, '하모닉은 은은하게');
    assert.ok(plan.carrier > 0);
  }
  const fallback = C.audioPlan(12345);
  assert.equal(fallback.key, 'cosmic');
});

test('v6 소리: AudioContext 가 없는 환경을 막는 가드와 토글·자동 정지가 있다', () => {
  assert.ok(html.includes('window.AudioContext || window.webkitAudioContext'));
  assert.ok(html.includes('if (!AC) return null'));
  assert.ok(html.includes('id="btnSound"'));
  assert.ok(html.includes('🔊 소리 켜기'));
  assert.ok(html.includes('🔇 소리 끄기'));
  assert.ok(html.includes('if (id !== "freq") { stopFreqSound();'));
  assert.ok(html.includes('if (AUD.on) playFreqSound(S.hz)'));
  assert.ok(html.includes('if (AUD.on) playFreqSound(result.hz)'));
});

/* ───────────── 6. 기존 기능 보존 · 배포 ───────────── */

test('v6 기능 보존: 다중통계·주파수·이변번호·황금두꺼비·AI 위원회가 그대로다', () => {
  for (const part of ['runMultiUniverse', 'runFrequency', 'runAnomaly', 'runToad', 'runCommittee',
    'LottoToad', 'LottoUniverse', 'frequencyProfile', '시작']) {
    assert.ok(html.includes(part), part);
  }
  assert.equal(C.TOAD_PHASES.length, 7);
  assert.equal(C.FREQUENCIES.length, 0, 'v20: 3·6·9Hz 칩 없다');
  assert.equal(C.SOLFEGGIO.length, 9, 'v19 솔페지오 9음계');
});

test('v6 딥링크: ?v=6 은 3D 황금 두꺼비 무대로 열린다 (v=3·v=4 그대로)', () => {
  assert.ok(html.includes('if (v === "6") S.mode = "toad"'));
  assert.ok(html.includes('if (v === "4") S.mode = "freq"'));
  assert.ok(html.includes('if (v === "3") S.mode = "council"'), 'v=3 구 내부 위원회(원탁) 딥링크');
});

test('v6 배포 파일: downloads/ai-lotto.html 이 www/lotto/index.html 과 같다', () => {
  const a = fs.readFileSync(HTML_PATH, 'utf8');
  const b = fs.readFileSync(path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html'), 'utf8');
  assert.equal(a, b);
});
