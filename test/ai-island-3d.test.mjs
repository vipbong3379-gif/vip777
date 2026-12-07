// test/ai-island-3d.test.mjs
// 🧸 AI 무인도 · Three.js 장난감 디오라마 3D
//  · three.min.js 로컬 번들이 단일 HTML에 인라인되어 오프라인에서도 3D가 뜬다
//  · WebGL 4단계 확인 → 실패하면 2.5D Canvas 로 자동 전환(피클 인앱 브라우저 안전장치)
//  · 기존 2.5D 그리기·연속 보행·17종 발명 등 기존 기능은 그대로 남아 있다
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const ISLAND_HTML = path.join(REPO_ROOT, 'www', 'island', 'index.html');
const ISLAND_SINGLE = path.resolve(REPO_ROOT, '..', 'downloads', 'ai-island.html');
const THREE_VENDOR = path.join(REPO_ROOT, 'www', 'vendor', 'three.min.js');
const html = fs.readFileSync(ISLAND_HTML, 'utf8');
const single = fs.readFileSync(ISLAND_SINGLE, 'utf8');

function scriptBlocks(src) {
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  const out = [];
  let m;
  while ((m = re.exec(src)) !== null) out.push({ attrs: m[1] || '', code: m[2] });
  return out;
}
const blocks = scriptBlocks(html);

/* ───────────── 1. 번들·단일 파일 구성 ───────────── */
test('섬 HTML은 three.min.js를 인라인한 스크립트 4개로 구성된다', () => {
  assert.equal(blocks.length, 4, 'three + 3D + core + app');
  assert.ok(!/<script[^>]+\bsrc\s*=/.test(html), 'file:// 단일 파일에서는 외부 스크립트를 쓰지 않는다');
  assert.ok(fs.existsSync(THREE_VENDOR), 'www/vendor/three.min.js 로컬 번들');
  const vendor = fs.readFileSync(THREE_VENDOR, 'utf8');
  assert.ok(html.includes(vendor.slice(0, 400)), '로컬 three 번들이 그대로 인라인된다');
  assert.ok(blocks[0].code.includes('WebGLRenderer'), '첫 스크립트가 Three.js');
});

test('3D 모듈은 three 다음, 엔진·화면 스크립트 앞에 온다', () => {
  const order = ['@@ISLAND_3D_START@@', '@@ISLAND_CORE_START@@', 'AI 무인도 문명 관찰기 · 화면(app)'];
  let last = -1;
  for (const token of order) {
    const at = html.indexOf(token);
    assert.ok(at > last, token + ' 순서');
    last = at;
  }
});

test('downloads/ai-island.html 은 www/island/index.html 과 같은 빌드다', () => {
  assert.equal(single, html);
});

/* ───────────── 2. Three.js 장난감 디오라마 구성 ───────────── */
test('반들반들한 장난감 질감: 표준/물리 재질과 부드러운 그림자', () => {
  assert.ok(html.includes('MeshStandardMaterial'), 'MeshStandardMaterial');
  assert.ok(html.includes('PCFSoftShadowMap'), 'PCFSoftShadowMap');
  assert.ok(html.includes('ACESFilmicToneMapping'), '영화 같은 톤매핑');
  assert.ok(html.includes('HemisphereLight'), '하늘·땅 보조광');
  assert.ok(html.includes('PointLight'), '모닥불·오두막 불빛');
  assert.ok(html.includes('castShadow'), '입체 그림자');
});

test('물결 셰이더 바다와 입체 지형(높이 지도)을 쓴다', () => {
  assert.ok(html.includes('ShaderMaterial'), '바다·하늘 셰이더');
  assert.ok(html.includes('uTime'), '물결 애니메이션');
  assert.ok(html.includes('sampleH'), '높이 지도 보간 지형');
  assert.ok(html.includes('buildTerrain'), '지형 메시 생성');
  assert.ok(html.includes('buildCoastFoam'), '해안 거품선');
});

test('3등신 피규어 시민: 걷기 위상과 연동된 팔다리·이름표·말풍선·두뇌 배지', () => {
  assert.ok(html.includes('makeFigure'), '피규어 조립');
  assert.ok(html.includes('p.stride'), '연속 보행 위상 연동');
  assert.ok(html.includes('legL'), '다리 관절');
  assert.ok(html.includes('armR'), '팔 관절');
  assert.ok(html.includes('l3d-name'), '머리 위 이름표 DOM');
  assert.ok(html.includes('l3d-bubble'), '말풍선 DOM');
  assert.ok(html.includes('l3d-brain'), 'API 두뇌 배지 DOM');
});

test('카메라 조작: 회전·핀치 줌·휠·레이캐스팅 탭', () => {
  for (const s of ['cam3.theta', 'cam3.phi', 'pinch3', 'wheel', 'Raycaster', 'intersectObjects', 'pointerDown']) {
    assert.ok(html.includes(s), s);
  }
  assert.ok(html.includes('gl3d.pick'), '탭 → 레이캐스팅');
  assert.ok(html.includes('tapTile'), '2D·3D 공통 타일 처리');
});

test('날씨·시간대 효과가 3D에도 있다', () => {
  for (const s of ['rainLines', 'rainbow', 'uStorm', 'updateSky', 'lampGlow', 'flies']) {
    assert.ok(html.includes(s), s);
  }
});

/* ───────────── 3. 4단계 WebGL 확인 + 2.5D 자동 전환 ───────────── */
test('WebGL2 → WebGL1 → experimental → 실제 첫 프레임 4단계 확인', () => {
  assert.ok(html.includes('detectWebGL'), '검출 함수');
  assert.ok(html.includes('"webgl2"'), 'WebGL2');
  assert.ok(html.includes('"webgl"'), 'WebGL');
  assert.ok(html.includes('"experimental-webgl"'), 'experimental-webgl');
  assert.ok(html.includes('renderer.render(scene, camera)'), '첫 프레임 확인');
  assert.ok(html.includes('failApi'), '실패 시 빈 API 객체');
});

test('WebGL이 막히면 2.5D Canvas로 자동 전환되고 배지로 알린다', () => {
  assert.ok(html.includes('if (!gl3d || !gl3d.ok)'), '실패 감지');
  assert.ok(html.includes('setViewMode("2d", true)'), '자동 2D 전환');
  assert.ok(html.includes('🧊 3D'), '3D 배지');
  assert.ok(html.includes('🖼 2D · 크롬 권장'), '2D 폴백 배지');
  assert.ok(html.includes('id="viewBadge"'), '배지 버튼');
  assert.ok(html.includes('toggleViewMode'), '배지 탭 전환');
  assert.ok(html.includes('webglcontextlost'), '컨텍스트 손실 대비');
});

test('기존 2.5D 그리기는 그대로 남아 있다 (폴백 경로)', () => {
  for (const fn of ['drawSky', 'drawOcean', 'drawGround', 'drawEntities', 'drawCitizen', 'drawWeatherFx', 'drawNightGlow', 'drawMinimap']) {
    assert.ok(html.includes('function ' + fn), fn);
  }
  assert.ok(/if \(use3d && gl3d\) \{[\s\S]*?\} else \{[\s\S]*?drawSky\(t, sun, pal\)/.test(html), '3D가 아니면 2.5D로 그린다');
});

test('기존 기능(연속 보행·17종 발명·개별 API·키 발급) 유지', () => {
  for (const s of ['makeWalker', 'stepWalker', 'WALK_TILES_PER_SEC', 'attemptExperiment', 'teachTech', 'setCitizenBrain', 'renderKeyLinks', 'data-copy-url']) {
    assert.ok(html.includes(s), s);
  }
  const core = html.slice(html.indexOf('@@ISLAND_CORE_START@@'), html.indexOf('@@ISLAND_CORE_END@@'));
  const recipeCount = (core.match(/\{ id: "[a-z]+", name: /g) || []).length;
  assert.ok(recipeCount >= 27, '레시피 27종 이상: ' + recipeCount);
  assert.ok(core.includes('GRID = 24'), '24×24 무인도');
});
