// test/island-mobile-perf.test.mjs
// ⚡ 무인도 3D v4 · 모바일 버벅임·핀치 줌 최적화
//  · 정적 소품을 꼭짓점 색으로 구워 draw call 을 476 → 80 이하로 낮춘다
//  · 시민 피규어도 몸통/팔다리 = 5덩어리 (예전 ~20개 메시)
//  · 픽셀비 1.5 상한 · 그림자 512 · 느려지면 자동으로 한 단계 더 가볍게
//  · 1손가락 회전 / 2손가락 핀치 / 2→1 전환에 화면이 튀지 않는다 / 관성
// 실행: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const html = fs.readFileSync(path.join(REPO_ROOT, 'www', 'island', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(REPO_ROOT, 'island-src', 'style.css'), 'utf8');
const app = fs.readFileSync(path.join(REPO_ROOT, 'island-src', 'app.js'), 'utf8');

test('모바일 무대: touch-action:none 을 무대·캔버스·라벨 레이어에 확실히 건다', () => {
  assert.match(css, /\.stage\{[^}]*touch-action:none/, '.stage touch-action:none');
  assert.match(css, /#island3d\{[^}]*touch-action:none/, '#island3d touch-action:none');
  assert.match(css, /\.labels3d\{[^}]*touch-action:none/, '.labels3d touch-action:none');
  assert.match(css, /overscroll-behavior:none/, '당겨서 새로고침 방지');
  assert.ok(app.includes('stage.addEventListener("touchmove", blockTouch, { passive: false })'), '터치 기본동작 차단');
  assert.ok(app.includes('stage.addEventListener("touchstart", blockTouch, { passive: false })'), '터치 시작 기본동작 차단');
  assert.ok(app.includes('e.cancelable') && app.includes('preventDefault'), 'cancelable 확인 후 preventDefault');
});

test('렌더러: 픽셀비 1.5 상한 · preserveDrawingBuffer 제거 · 그림자 512', () => {
  assert.ok(html.includes('setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1))'), 'DPR 1.5 상한');
  assert.ok(html.includes('var DPR_CAP = 1.5'), 'DPR 상한 상수');
  assert.ok(!html.includes('preserveDrawingBuffer: true'), '모바일 프레임 복사 옵션 제거');
  assert.ok(html.includes('shadow.mapSize.set(512, 512)'), '그림자 맵 512');
  assert.ok(html.includes('PCFSoftShadowMap'), '그림자 종류');
});

test('드로콜 절감: 정적 메시를 꼭짓점 색으로 구워 하나로 합친다', () => {
  assert.ok(html.includes('function bakeGeometry'), '병합 지오메트리');
  assert.ok(html.includes('function collectParts'), '메시 수집');
  assert.ok(html.includes('new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.58'), '구운 재질');
  assert.ok(html.includes('ensureScenery'), '나무·자연물·건축물 한 덩어리');
  assert.ok(html.includes('disposeMesh(sceneryMesh)'), '다시 구울 때 이전 지오메트리 정리');
  assert.ok(!html.includes('itemNodes'), '재료마다 메시를 만들지 않는다');
  assert.ok(!html.includes('citHits'), '시민 히트용 투명 원기둥 제거(화면 투영 픽)');
});

test('시민 피규어: 몸통·팔다리 각각 한 덩어리로 굽는다', () => {
  assert.ok(html.includes('var bodyMesh = partsMesh(bodyParts'), '몸통 한 덩어리');
  assert.ok(html.includes('function limb('), '팔다리 한 덩어리');
  assert.ok(html.includes('collectParts(bp, bodyParts)'), '머리·옷·눈·볼터치 병합');
  assert.ok(html.includes('legL.rotation.x'), '다리 관절 회전 유지');
  assert.ok(html.includes('armR.rotation.x'), '팔 관절 회전 유지');
  assert.ok(html.includes('citShadowIM'), '발밑 그림자는 공용 InstancedMesh');
  assert.ok(html.includes('userData.blend'), '반투명 볼터치는 피부색과 섞어 근사');
});

test('재료·불꽃: 재료는 한 덩어리 + 후광 InstancedMesh, 불꽃은 겉불+속불 한 덩어리', () => {
  assert.ok(html.includes('haloIM'), '재료 후광 InstancedMesh');
  assert.ok(html.includes('rebuildFireGlow'), '모닥불 후광은 점 하나로');
  assert.ok(html.includes('var flameMat = new T.MeshBasicMaterial({ vertexColors: true'), '불꽃 병합 재질');
  assert.ok(html.includes('looseNodes'), '굽지 못한 조각도 다시 구울 때 정리');
});

test('터치 상태 머신: 1손가락 회전 · 2손가락 핀치 · 2→1 리셋 · 관성', () => {
  assert.ok(html.includes('cam3.zoomK * (pinch3.d / d)'), '두 손가락 거리 비율 그대로 확대/축소');
  assert.ok(html.includes('pinch3.d = d;'), '기준 거리 갱신');
  assert.ok(html.includes('drag.moved = 99'), '2→1 전환 뒤 탭으로 오인하지 않게');
  assert.ok(html.includes('drag.sx = rp.x'), '남은 손가락을 새 기준점으로(화면 튐 방지)');
  assert.ok(html.includes('function updateInertia'), '관성');
  assert.ok(html.includes('drag.vTh'), '손을 떼는 순간의 속도');
  assert.ok(html.includes('if (ptCount() >= 2)'), '두 손가락이면 회전 대신 핀치');
});

test('자동 품질: 느려지면 해상도·그림자를 한 단계씩 내린다', () => {
  assert.ok(html.includes('function autoQuality'), '자동 품질');
  assert.ok(html.includes('qLevel >= 2 ? 1.0 : qLevel === 1 ? 1.18 : DPR_CAP'), '단계별 픽셀비');
  assert.ok(html.includes('sunLight.castShadow = qLevel < 2'), '마지막 단계는 그림자 끔');
  assert.ok(html.includes('slowScore > 70'), '느린 프레임 누적 판정');
});

test('계측: renderer.info.render.calls 를 stats() 로 확인할 수 있다', () => {
  assert.ok(html.includes('calls: renderer.info.render.calls'), 'draw call 계측');
  assert.ok(html.includes('triangles: renderer.info.render.triangles'), '삼각형 계측');
  assert.ok(app.includes('glstats: function () { return gl3d ? gl3d.stats() : null; }'), '앱에서 읽기');
});

test('기존 동작 유지: 3D/2D 전환·레이캐스팅·날씨·이름표', () => {
  for (const s of ['setViewMode("2d", true)', 'Raycaster', 'intersectObjects', 'updateSky', 'rainLines', 'rainbow', 'l3d-name', 'l3d-bubble', 'l3d-brain', 'tapTile']) {
    assert.ok(html.includes(s), s);
  }
  assert.ok(html.includes('if (!terrainMesh) return null;'), '지형 레이캐스팅 유지');
});
