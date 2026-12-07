// test/v19-3d-stage.test.mjs
// 🧊 v19 · 진짜 3D 무대(Three.js WebGL) + 짧고 통통한 젤리 팔
// 1) Three.js 로컬 번들(vendor/three.min.js)을 앱보다 먼저 읽고, 단일 파일에는 인라인된다
// 2) 3D 무대 모듈: 부팅·동기화·프레임·거울 반사·레이캐스팅 터치·6종 3D 배경
// 3) WebGL 이 없으면 v18 SVG 젤리로 조용히 폴백한다 (p3-on 클래스·p3Do 가드)
// 4) 팔은 눈·볼 아래 몸통 옆에 짧고 통통하게 (SVG 그림 좌표로 검증)
// 5) 단톡방 무대 얼굴 위에 옛 몸통 광택 액자가 그려지지 않는다
// 6) 서비스 워커 캐시 v19 + vendor 사전 캐시, 단일 파일 빌드가 Three.js 를 품는다
// 실행: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

import { readAppHtml, REPO_ROOT } from '../tools/extract-api.mjs';
import { toSingleFile } from '../tools/build-single-file.mjs';

const ART_START = '/* @@JELLY_ART_START@@ */';
const ART_END = '/* @@JELLY_ART_END@@ */';

function sliceSrc(html, startMarker, endMarker) {
  const a = html.indexOf(startMarker);
  const b = html.indexOf(endMarker, a + startMarker.length);
  if (a < 0 || b < 0) throw new Error('구간을 찾지 못했습니다: ' + startMarker + ' ~ ' + endMarker);
  return html.slice(a + startMarker.length, b);
}

function loadJellySvg(html = readAppHtml()) {
  const ctx = vm.createContext({});
  vm.runInContext(sliceSrc(html, ART_START, ART_END) + '\nthis.jellySvg = jellySvg;', ctx);
  return (slot, withFace) => vm.runInContext(`jellySvg(${slot}, ${withFace ? 'true' : 'false'})`, ctx);
}

const P3_START = '/* @@P3_STAGE_START@@ */';
const P3_END = '/* @@P3_STAGE_END@@ */';

/* ───────────── 1. Three.js 번들 ───────────── */

test('v19 Three.js: 로컬 번들이 앱 스크립트보다 먼저 실려 있다 (오프라인·Pages 공통)', () => {
  const html = readAppHtml();
  const vendorTag = html.indexOf('<script src="vendor/three.min.js"></script>');
  assert.ok(vendorTag > 0, 'vendor/three.min.js 를 읽는 태그');
  assert.ok(html.indexOf('<script>\n\n(function () {') > vendorTag, '앱 스크립트보다 먼저');
  const file = path.join(REPO_ROOT, 'www', 'vendor', 'three.min.js');
  assert.ok(fs.existsSync(file), 'www/vendor/three.min.js 가 저장소에 있다');
  const js = fs.readFileSync(file, 'utf8');
  assert.ok(js.length > 400000, '압축 번들이 통째로 들어 있다 (' + js.length + 'B)');
  assert.ok(js.indexOf('THREE') > 0, 'THREE 전역 노출');
  assert.ok(!/<\/script/i.test(js), '</script> 가 들어 있지 않아 인라인해도 안전하다');
});

test('v19 단일 파일: 빌드가 Three.js 를 인라인해 file:// 에서도 3D 가 열린다', () => {
  const single = toSingleFile(readAppHtml(), { root: REPO_ROOT });
  assert.ok(single.indexOf('vendor/three.min.js') < 0, '외부 vendor 경로가 남지 않는다');
  assert.ok(single.indexOf('THREE') > 0, 'THREE 코드가 파일 안에 들어 있다');
  assert.ok(single.length > 900000, '단일 파일 크기 ' + single.length);
  assert.ok(single.indexOf('manifest.json') < 0, 'PWA 전용 설정은 빠진다');
});

/* ───────────── 2. 3D 무대 모듈 ───────────── */

test('v19 3D 무대: WebGL 렌더러·거울 바닥·카메라·6종 배경이 모두 들어 있다', () => {
  const html = readAppHtml();
  const src = sliceSrc(html, P3_START, P3_END);
  /* v20: 렌더러 옵션은 단계별 표(TIERS)로 빼고 p3MakeRenderer 가 골라 만든다 */
  assert.match(src, /antialias: true, alpha: true, preserveDrawingBuffer: true/, 'WebGL 렌더러(고품질 단계 옵션)');
  assert.match(src, /new TT\.WebGLRenderer\(t\.opts\)/, '단계별 옵션으로 렌더러 생성');
  assert.match(src, /new T\.MeshPhysicalMaterial\(opts\)/, '유리 젤리 재질(MeshPhysicalMaterial)');
  assert.match(src, /function jellyMat\(opts\)/, '품질별 재질 선택');
  assert.match(src, /clearcoat: [\d.]+, clearcoatRoughness/, '클리어코트 광택');
  assert.match(src, /new T\.WebGLRenderTarget\(/, '실시간 반사용 렌더 타깃');
  assert.match(src, /makeScale\(1, -1, 1\)/, '거울 카메라 = y 반사 행렬');
  assert.match(src, /texture2D\(tDiffuse/, '바닥이 반사를 샘플한다');
  assert.match(src, /sin\(vWorld\.z \* 3\.4 \+ uTime \* 1\.25\)/, '물결 왜곡');
  assert.match(src, /new T\.PMREMGenerator\(/, '환경 반사(스튜디오 조명)');
  assert.match(src, /new T\.Raycaster\(\)/, '레이캐스팅 터치');
  assert.match(src, /S\.camYawT = clamp\(S\.drag\.yaw - dx \* 0\.0055/, '드래그로 카메라 회전');
  assert.match(src, /S\.camZoomT = clamp\(zoom0 \* \(d \/ pinch0\)/, '두 손가락 줌');
  for (const id of ['mountain', 'sea', 'disco', 'street', 'camp', 'galaxy']) {
    assert.ok(src.indexOf('build' + id.charAt(0).toUpperCase() + id.slice(1)) > 0 || src.indexOf('"' + id + '"') > 0, id + ' 배경');
  }
  assert.ok(src.indexOf('SKY') > 0 && src.indexOf('galaxy:') > 0, '6종 하늘 정의');
});

test('v19 3D 무대: 5종 젤리 지오메트리와 짧은 팔, 표정·눈·입이 3D 로 만들어진다', () => {
  const src = sliceSrc(readAppHtml(), P3_START, P3_END);
  assert.match(src, /function heartGeometry\(\)/, '핑크 하트');
  assert.match(src, /function starGeometry\(\)/, '보라 별');
  assert.match(src, /function dropletGeometry\(\)/, '초록 물방울');
  assert.match(src, /function puddingGeometry\(\)/, '노랑 푸딩');
  assert.match(src, /function splashGeometry\(\)/, '파랑 스플래시');
  assert.match(src, /function puffNormals\(/, '납작한 압출면을 돔 노멀로');
  assert.match(src, /function paintGradient\(/, '위→아래 유리 그라데이션');
  /* 팔: 눈(y=0)보다 아래, 몸통 옆, 캡슐 길이 0.2 안팎의 짧고 통통한 팔 */
  assert.match(src, /function makeArm\(side\)/, '팔 만들기');
  assert.match(src, /new T\.CapsuleGeometry\(0\.185, 0\.2,/, '짧은 캡슐 팔');
  assert.match(src, /pivot\.position\.set\(side \* f\.armX \* 1\.02, f\.armY \+ 0\.04/, '몸통 옆');
  assert.match(src, /armY: -0\.4\d/, '팔은 눈·볼 아래(음수 y)');
  assert.match(src, /new T\.TorusGeometry\(0\.112 \* f\.s, 0\.03 \* f\.s, 8, 18, Math\.PI\)/, '웃는 입');
  assert.match(src, /o\.open\.scale\.set\(1, mo, 0\.55\)/, '말할 때 입 벌어짐');
  assert.match(src, /o\.blinkAt = now \+ 2200/, '눈 깜빡임');
});

test('v19 3D 무대: 톡·말하기·파티·실시간 반영 애니메이션이 연결돼 있다', () => {
  const src = sliceSrc(readAppHtml(), P3_START, P3_END);
  assert.match(src, /o\.sq = -0\.42;/, '톡 → 납작 찌그러짐');
  assert.match(src, /o\.sqv \+= \(-o\.sq \* 210 - o\.sqv \* 16\) \* dt;/, '스프링으로 푸딩처럼 복원');
  assert.match(src, /function burst\(o, kind\)/, '하트·별 파티클');
  assert.match(src, /function ring\(o\)/, '말할 때 파문');
  assert.match(src, /function makeConfetti\(\)/, '파티 색종이');
  assert.match(src, /c\.el\.style\.left = px\.toFixed\(2\) \+ "%"/, 'DOM 말풍선을 3D 위치에 붙인다');
  const html = readAppHtml();
  assert.match(html, /p3Do\("sync"\);[\s\S]{0,120}?p3BadgeSync\(\);/, '놀이터를 그릴 때 3D 동기화 + 모드 배지');
});

/* ───────────── 3. 폴백 ───────────── */

test('v19 폴백: 3D 가 없거나 실패하면 조용히 v18 SVG 젤리로 돌아간다', () => {
  const html = readAppHtml();
  assert.match(html, /function p3Do\(name, arg\) \{/, 'p3Do 가드');
  assert.match(html, /if \(typeof P3 === "undefined" \|\| !P3 \|\| typeof P3\[name\] !== "function"\) return null;/, 'P3 없으면 null');
  assert.match(html, /if \(!T\) \{ failBoot\("three\.js 없음/, 'Three.js 없음 감지');
  assert.match(html, /failBoot\("WebGL 사용 불가 — "/, 'WebGL 실패 감지');
  assert.match(html, /\.play-stage\.p3-on \.pc-bodywrap\{opacity:0;visibility:hidden;pointer-events:none;\}/, '3D 가 켜질 때만 옛 몸통을 숨긴다');
  assert.match(html, /\.play-stage\.p3-on \.play-bg,/, '3D 가 켜질 때만 2D 배경을 숨긴다');
});

/* ───────────── 4. 짧고 통통한 팔 (SVG) ───────────── */

test('v19 젤리 팔: 눈·볼 아래 몸통 옆에, 아주 짧고 통통하게 달렸다', () => {
  const jelly = loadJellySvg();
  const faceY = { 1: 57, 2: 57, 3: 64, 4: 68, 5: 62 };
  for (let slot = 1; slot <= 5; slot++) {
    const svg = jelly(slot, false);
    const left = svg.match(/<g class="jl-arm l" style="transform-origin:([\d.]+)px ([\d.]+)px">/);
    const right = svg.match(/<g class="jl-arm r" style="transform-origin:([\d.]+)px ([\d.]+)px">/);
    assert.ok(left && right, 'slot ' + slot + ' 양팔');
    const ay = Number(left[2]);
    assert.ok(ay > faceY[slot] + 8, 'slot ' + slot + ' 팔이 눈·볼보다 확실히 아래 (y=' + ay + ' > 얼굴 ' + faceY[slot] + ')');
    const hand = svg.match(/<circle class="jl-hand" cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/);
    assert.ok(hand, 'slot ' + slot + ' 손');
    const len = Math.hypot(Number(hand[1]) - Number(left[1]), Number(hand[2]) - ay);
    assert.ok(len <= 14, 'slot ' + slot + ' 팔 길이 ' + len.toFixed(1) + ' (<=14, 짧고 귀엽게)');
    assert.ok(Number(hand[3]) >= 5.0, 'slot ' + slot + ' 손은 통통하게 (r=' + hand[3] + ')');
    /* 손은 몸통 밖으로 조금만 나온다 (예전처럼 길게 뻗지 않는다) */
    assert.ok(Number(hand[1]) > 18 && Number(hand[1]) < 82, 'slot ' + slot + ' 손이 몸통 가까이');
  }
});

test('v19 CSS: 단톡방 무대 얼굴 위에 옛 몸통 광택 액자가 그려지지 않는다', () => {
  const html = readAppHtml();
  assert.match(html, /\.stage-crit\.is-speaking \.st-body,[\s\S]{0,120}?\{background:none;box-shadow:none;/, '말할 때 얼굴 액자·배경 제거');
});

/* ───────────── 5. 서비스 워커 ───────────── */

test('v19 서비스 워커: 캐시 v19 + Three.js 사전 캐시', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v23';/);
  assert.ok(sw.indexOf("'./vendor/three.min.js'") > 0, 'vendor 가 셸 파일 목록에 있다');
  assert.match(sw, /v19: '🎪 AI 놀이터'가 진짜 3D\(Three\.js WebGL\) 무대로 바뀌었습니다/);
});
