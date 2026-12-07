// test/ai-island-v6.test.mjs
// 🧭 AI 무인도 v6 — 손가락 위아래 = 앞뒤 이동(패닝) · 시점 각도 토글 · 말풍선 겹침 방지
//  1) 1손가락 세로 드래그 → 지금 보는 방향으로 targetX/targetZ 이동, 좌우는 그대로 회전
//     · 섬 밖으로 날아가지 않게 ±14 클램프 · 손을 떼면 관성
//  2) 🧭 앞뒤 ↔ 📐 각도 토글 + 낮게/보통/위에서 3단계 시점
//  3) 모여서 떠들 때 말풍선이 서로 겹치지 않게 위/옆으로 밀어 배치 (3D DOM · 2.5D 캔버스 공용)
// 실행: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const ISLAND_HTML = path.join(REPO_ROOT, 'www', 'island', 'index.html');
const ISLAND_SINGLE = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-island.html');
const html = fs.readFileSync(ISLAND_HTML, 'utf8');
const single = fs.readFileSync(ISLAND_SINGLE, 'utf8');

function sliceBetween(src, start, end) {
  const a = src.indexOf(start);
  const b = src.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error('구간을 찾지 못했습니다: ' + start);
  return src.slice(a + start.length, b);
}

/* ─── core.js (말풍선 배치) ─── */
function loadCore() {
  const ctx = vm.createContext({ console, Date, Math, JSON, isFinite, Object, Array });
  vm.runInContext(sliceBetween(html, '/* @@ISLAND_CORE_START@@ */', '/* @@ISLAND_CORE_END@@ */'), ctx);
  return vm.runInContext(`({
    layoutBubbleBoxes, bubbleTextWidth, bubbleRect, bubbleRectsOverlap, fitsLabelBox,
    BUBBLE_UP, BUBBLE_GAP, BUBBLE_PAD, BUBBLE_MAX_W
  })`, ctx);
}
const C = loadCore();

/* ─── three3d.js 순수 패닝 함수 ─── */
function loadPan() {
  const ctx = vm.createContext({ console, Math });
  vm.runInContext(sliceBetween(html, '/* @@CAM_PAN_START@@ */', '/* @@CAM_PAN_END@@ */'), ctx);
  return vm.runInContext(`({ panStep, clampPan, PAN_LIM, PAN_K })`, ctx);
}
const P = loadPan();

function overlapPairs(items) {
  const bad = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (C.bubbleRectsOverlap(items[i].rect, items[j].rect, 0)) bad.push([i, j]);
    }
  }
  return bad;
}

/* ═════════ 1. 위아래 드래그 = 앞뒤 이동 ═════════ */
test('v6: 세로 드래그는 지금 보는 방향으로 targetX/Z 를 앞뒤로 민다', () => {
  const t0 = { x: 0, z: 0 };
  P.panStep(t0, 0, 50);                       // 카메라가 +z 쪽에서 -z 를 본다 → 아래로 밀면 앞으로
  assert.ok(t0.z < -1.4 && t0.z > -1.8, 'z 앞으로: ' + t0.z);
  assert.ok(Math.abs(t0.x) < 1e-9, 'x 는 그대로: ' + t0.x);

  const back = { x: 0, z: 0 };
  P.panStep(back, 0, -50);                    // 위로 밀면 뒤로 물러난다
  assert.ok(back.z > 1.4 && back.z < 1.8, 'z 뒤로: ' + back.z);

  // 90도 돌아본 상태에서는 같은 드래그가 x 축으로 움직인다
  const side = { x: 0, z: 0 };
  P.panStep(side, Math.PI / 2, 50);
  assert.ok(side.x < -1.4 && Math.abs(side.z) < 1e-9, 'theta=90° → x 축 이동: ' + JSON.stringify(side));
});

test('v6: 앞뒤 이동은 섬 밖으로 날아가지 않게 ±14 로 막는다', () => {
  assert.equal(P.PAN_LIM, 14);
  const t = { x: 0, z: 0 };
  for (let i = 0; i < 400; i++) P.panStep(t, 0.3, 40);
  assert.equal(t.x, -14);
  assert.equal(t.z, -14);
  const t2 = { x: 0, z: 0 };
  for (let i = 0; i < 400; i++) P.panStep(t2, 0.3, -40);
  assert.equal(t2.x, 14);
  assert.equal(t2.z, 14);
  assert.equal(P.clampPan(99), 14);
  assert.equal(P.clampPan(-99), -14);
});

test('v6: 입력 배선 — 기본은 패닝, 각도 모드에서만 phi 가 바뀌고 관성이 붙는다', () => {
  for (const s of [
    'var dragMode = "pan"',
    'function setDragMode(m)',
    'function setTiltStep(i)',
    'TILT_STEPS = [0.30, 0.72, 1.15]',
    'panStep(cam3.tTarget, cam3.theta, y - py)',
    'if (dragMode === "tilt")',
    'vPanX', 'vPanZ',
    'cam3.tTarget.x = clampPan(cam3.tTarget.x + vPanX * dt)',
    'targetX: cam3.tTarget.x', 'targetZ: cam3.tTarget.z', 'dragMode: dragMode'
  ]) assert.ok(html.includes(s), s);
  // 좌우 회전은 두 모드 모두 그대로
  assert.ok(html.includes('cam3.theta = drag.th0 - dx * ROT_X'), '좌우 = 회전 유지');
});

test('v6: 카메라 모드 토글 버튼과 3단계 시점 버튼이 화면에 있다', () => {
  assert.ok(html.includes('id="btnCamMode"'), '🧭 앞뒤 / 📐 각도 토글');
  assert.ok(html.includes('id="camPresets"'), '3단계 시점 묶음');
  for (const s of ['data-phi-step="0"', 'data-phi-step="1"', 'data-phi-step="2"', '낮게', '보통', '위에서']) {
    assert.ok(html.includes(s), s);
  }
  for (const s of ['.cam-pill', '.cam-presets', 'function syncCamUi()', 'gl3d.setDragMode', 'gl3d.setTiltStep']) {
    assert.ok(html.includes(s), s);
  }
  // 2D 에서는 숨긴다
  assert.ok(/btn\.hidden = !can/.test(html), '3D 일 때만 보인다');
});

test('v6: 버전 표기·단일 파일 동기화', () => {
  assert.ok(html.includes('AI 무인도 문명 v6'), '제목 v6');
  assert.equal(single, html, 'downloads/ai-island.html = www/island/index.html');
});

/* ═════════ 2. 말풍선 겹침 방지 ═════════ */
test('v6: 말풍선 폭 계산 — 한글은 넓게, 최대 180px', () => {
  const ko = C.bubbleTextWidth('우와 저거 뭐야?');
  const en = C.bubbleTextWidth('wow');
  assert.ok(ko > en, '한글 문장이 더 넓다');
  assert.ok(C.bubbleTextWidth('가'.repeat(60)) <= 180, '최대 폭 제한');
  assert.ok(C.bubbleTextWidth('') >= 16, '빈 문자열도 여백은 있다');
});

test('v6: 한 타일 근처에서 4명이 동시에 떠들어도 말풍선이 서로 겹치지 않는다', () => {
  const items = [
    { x: 195, y: 400, w: C.bubbleTextWidth('우와 저거 뭐야?'), h: 20 },
    { x: 197, y: 402, w: C.bubbleTextWidth('저기 뭔가 떨어졌어!'), h: 20 },
    { x: 194, y: 401, w: C.bubbleTextWidth('내가 먼저 갈게!'), h: 20 },
    { x: 196, y: 403, w: C.bubbleTextWidth('같이 실험해 보자'), h: 20 }
  ];
  const laid = C.layoutBubbleBoxes(items, 390, 844);
  assert.equal(laid.length, 4);
  assert.deepEqual(overlapPairs(laid), [], '겹친 쌍이 없어야 한다');
  // 위로 쌓여 화면 순서가 뒤집히지 않는다 (아래→위 또는 옆)
  assert.ok(laid.some(r => r.dy < 0), '적어도 하나는 위로 밀린다');
  laid.forEach((r) => {
    assert.ok(r.rect.t >= 0 && r.rect.b <= 844, '세로 화면 안');
    assert.ok(r.rect.l >= 0 && r.rect.r <= 390, '가로 화면 안');
  });
});

test('v6: 말풍선이 화면 위끝에 닿으면 옆으로 비켜서고 그래도 겹치지 않는다', () => {
  const items = [
    { x: 195, y: 24, w: 120, h: 20 },
    { x: 195, y: 24, w: 120, h: 20 },
    { x: 195, y: 24, w: 120, h: 20 }
  ];
  const laid = C.layoutBubbleBoxes(items, 390, 844);
  assert.deepEqual(overlapPairs(laid), [], '위가 막혀도 겹치지 않는다');
  laid.forEach((r) => {
    assert.ok(r.rect.t >= 0, 'top: ' + r.rect.t);
    assert.ok(r.rect.l >= 0 && r.rect.r <= 390, 'left/right: ' + r.rect.l + '~' + r.rect.r);
  });
  assert.ok(laid.some(r => Math.abs(r.dx) > 1), '옆으로 비켜선 말풍선이 있다');
});

test('v6: 좁은 화면·가장자리에서도 말풍선이 화면 안으로 클램프된다', () => {
  const laid = C.layoutBubbleBoxes([
    { x: 6, y: 500, w: 150, h: 20 },
    { x: 386, y: 500, w: 150, h: 20 }
  ], 390, 844);
  laid.forEach((r) => {
    assert.ok(r.rect.l >= 0 && r.rect.r <= 390, '가로 클램프: ' + r.rect.l + '~' + r.rect.r);
  });
  assert.deepEqual(overlapPairs(laid), []);
});

test('v6: 이름표는 말풍선·앞선 이름표와 겹치면 숨긴다', () => {
  const bubble = C.bubbleRect(195, 400, 140, 20);
  assert.equal(C.fitsLabelBox({ l: 120, r: 140, t: 380, b: 391 }, [bubble], 2), false, '말풍선 자리');
  assert.equal(C.fitsLabelBox({ l: 120, r: 140, t: 500, b: 511 }, [bubble], 2), true, '빈 자리');
});

test('v6: 3D DOM 오버레이가 공용 배치 함수로 말풍선을 밀어낸다', () => {
  const three = sliceBetween(html, '/* @@ISLAND_3D_START@@ */', '/* @@ISLAND_3D_END@@ */');
  assert.ok(three.includes('layoutLabelBoxes(bubbles)'), '배치 함수 호출');
  assert.ok(three.includes('typeof layoutBubbleBoxes === "function"'), 'core 의 순수 함수 사용');
  assert.ok(three.includes('translate(calc(-50% + '), '말풍선만 따로 밀어내 이동');
  assert.ok(three.includes('fitsLabelBox('), '이름표 가벼운 정리');
  assert.ok(/slice\(0, 4\)/.test(three), '동시에 최대 4명까지 말풍선');
});

test('v6: 2.5D 캔버스도 같은 규칙으로 말풍선을 한 단씩 올려 그린다', () => {
  const app = html.slice(html.indexOf('AI 무인도 문명 관찰기 · 화면(app)'));
  assert.ok(app.includes('layoutBubbleBoxes(bubbles, cam.viewW, cam.viewH)'), '공용 배치 함수');
  assert.ok(app.includes('fitsLabelBox('), '이름표 정리');
  assert.ok(!app.includes('Math.max(0, ti) * 22'), '예전 고정 간격 방식 제거');
  assert.ok(app.includes('ctx.measureText(text).width + 14'), '실제 글자 폭으로 계산');
});
