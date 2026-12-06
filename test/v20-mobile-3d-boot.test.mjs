// test/v20-mobile-3d-boot.test.mjs
// 🔧 v20 · 안드로이드 WebView(피클 앱 내장 브라우저)에서 3D 가 2D 로 떨어지던 문제
// 1) 렌더러 옵션을 단계(TIERS)로 나누고, 실패하면 다음 단계로 넘어간다 (실제 실행 검증)
// 2) 모든 단계가 실패하면 이유를 남기고 null — 그리고 잠시 뒤 자동 재시도(최대 3회)
// 3) 0×0 무대(숨은 탭·레이아웃 전)에서 1px 캔버스를 만들지 않는다
// 4) 컨텍스트 손실·프레임 오류도 2D 로 굳지 않고 더 안전한 단계로 복구 시도
// 5) 🧊 3D / 🖼 2D 모드 배지 + 진단 창 + '다시 시도' 버튼이 화면에 있다
// 6) 서비스 워커 캐시 v20
// 실행: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

import { readAppHtml, REPO_ROOT } from '../tools/extract-api.mjs';
import { toSingleFile } from '../tools/build-single-file.mjs';

const BOOT_START = '/* @@P3_BOOT_START@@ */';
const BOOT_END = '/* @@P3_BOOT_END@@ */';
const P3_START = '/* @@P3_STAGE_START@@ */';
const P3_END = '/* @@P3_STAGE_END@@ */';

function sliceSrc(html, startMarker, endMarker) {
  const a = html.indexOf(startMarker);
  const b = html.indexOf(endMarker, a + startMarker.length);
  if (a < 0 || b < 0) throw new Error('구간을 찾지 못했습니다: ' + startMarker + ' ~ ' + endMarker);
  return html.slice(a + startMarker.length, b);
}

/* 부팅 키트(TIERS·p3ClampSize·p3MakeRenderer)만 떼어 실제로 실행한다 */
function loadBootKit(globals = {}) {
  const src = sliceSrc(readAppHtml(), BOOT_START, BOOT_END);
  const ctx = vm.createContext(Object.assign({ console }, globals));
  vm.runInContext(src + '\nthis.p3ClampSize = p3ClampSize; this.p3MakeRenderer = p3MakeRenderer; this.p3TierList = p3TierList;', ctx);
  return ctx;
}

/* 가짜 THREE — 원하는 단계에서만 예외를 던진다 */
function fakeThree(failTiers = [], ctxNull = false) {
  const calls = [];
  return {
    calls,
    WebGLRenderer: function (opts) {
      calls.push(opts);
      const idx = calls.length - 1;
      if (failTiers.indexOf(idx) >= 0) {
        throw new Error('Error creating WebGL context (tier ' + idx + ')');
      }
      return {
        opts,
        domElement: { style: {} },
        getContext: function () { return ctxNull ? null : { ok: true }; },
        dispose: function () {}
      };
    }
  };
}

/* ───────────── 1. 단계별 렌더러 생성 ───────────── */

test('v20 단계: 좋은 설정 → 안전한 설정 → 최소 설정 순서다', () => {
  const kit = loadBootKit();
  const tiers = kit.p3TierList();
  assert.equal(tiers.length, 3, '세 단계');
  assert.equal(tiers[0].id, 'full');
  assert.equal(tiers[0].opts.antialias, true, '1단계는 안티앨리어싱');
  assert.equal(tiers[0].opts.powerPreference, 'high-performance');
  assert.equal(tiers[1].opts.antialias, false, '2단계는 AA 끄고 보존버퍼 없이');
  assert.equal(tiers[1].opts.preserveDrawingBuffer, false);
  assert.equal(tiers[2].id, 'low');
  assert.equal(tiers[2].quality, 1, '마지막 단계는 품질 1(표준 재질·반사 생략)');
  for (const t of tiers) assert.equal(t.opts.failIfMajorPerformanceCaveat, false, '소프트웨어 렌더러도 허용');
});

test('v20 단계: 첫 설정이 실패하면 두 번째 단계로 자동 재시도해 3D 를 얻는다 (안드로이드 WebView 재현)', () => {
  const kit = loadBootKit();
  const three = fakeThree([0]);           /* 1단계만 WebGL 컨텍스트 생성 실패 */
  const made = kit.p3MakeRenderer(three, 0);
  assert.ok(made.renderer, '3D 렌더러를 결국 얻는다');
  assert.equal(made.tier.id, 'mobile', '2단계(mobile)로 떨어져 성공');
  assert.equal(made.tier.quality, 2);
  assert.equal(three.calls.length, 2, '두 번 시도');
  assert.equal(three.calls[1].antialias, false, '실패한 옵션을 그대로 반복하지 않는다');
  assert.match(made.log[0], /^full: Error creating WebGL context/, '실패 이유를 남긴다');
});

test('v20 단계: 중간 단계부터 다시 시작할 수 있다 (재시도는 더 안전한 쪽으로)', () => {
  const kit = loadBootKit();
  const three = fakeThree([]);
  const made = kit.p3MakeRenderer(three, 2);
  assert.equal(made.tier.id, 'low');
  assert.equal(three.calls.length, 1);
  assert.equal(made.tier.quality, 1);
});

test('v20 단계: 세 단계가 모두 실패하면 직접 만든 컨텍스트로 마지막 시도, 그것도 안 되면 이유와 함께 null', () => {
  const kit = loadBootKit();
  const three = fakeThree([0, 1, 2, 3]);
  const canvas = { getContext: function () { return null; } };
  const made = kit.p3MakeRenderer(three, 0);
  assert.equal(made.renderer, null, '렌더러 없음');
  assert.ok(made.log.length >= 3, '단계마다 이유를 남긴다: ' + made.log.join(' | '));
  /* document 가 있는 환경이면 manual 시도까지 간다 */
  const kit2 = loadBootKit({ document: { createElement: function () { return canvas; } } });
  const made2 = kit2.p3MakeRenderer(fakeThree([0, 1, 2]), 0);
  assert.equal(made2.renderer, null);
  assert.ok(made2.log.some((l) => /^manual:/.test(l)), 'manual 실패도 기록: ' + made2.log.join(' | '));
});

test('v20 단계: 옵션 생성이 거부돼도 직접 만든 캔버스+컨텍스트로 3D 를 살린다', () => {
  const ctxObj = { ok: true };
  const canvas = { getContext: function () { return ctxObj; } };
  const kit = loadBootKit({ document: { createElement: function () { return canvas; } } });
  const T = {
    WebGLRenderer: function (opts) {
      if (opts && opts.canvas === canvas) {
        return { domElement: canvas, getContext: function () { return ctxObj; }, dispose() {} };
      }
      throw new Error('options rejected');
    }
  };
  const made = kit.p3MakeRenderer(T, 0);
  assert.ok(made.renderer, '수동 컨텍스트로 성공');
  assert.equal(made.tier.id, 'manual');
  assert.equal(made.tier.quality, 1);
});

/* ───────────── 2. 0×0 무대 ───────────── */

test('v20 모바일 0×0: 숨은 탭·레이아웃 전에는 크기를 0 으로 보고한다(1px 캔버스 금지)', () => {
  const kit = loadBootKit();
  assert.equal(JSON.stringify(kit.p3ClampSize(0, 0)), JSON.stringify({ w: 0, h: 0, ok: false }));
  assert.equal(kit.p3ClampSize(1, 1).ok, false, '1px 짜리 3D 를 만들지 않는다');
  assert.equal(kit.p3ClampSize(4, 900).ok, false);
  assert.equal(JSON.stringify(kit.p3ClampSize(390, 188)), JSON.stringify({ w: 390, h: 188, ok: true }));
  assert.equal(JSON.stringify(kit.p3ClampSize('404', '188')), JSON.stringify({ w: 404, h: 188, ok: true }), 'clientWidth 문자열도 처리');
});

test('v20 모바일 0×0: resize 가 0×0 을 1px 로 눌러 만들지 않고 다시 재도록 예약한다', () => {
  const html = readAppHtml();
  const src = sliceSrc(html, P3_START, P3_END);
  assert.match(src, /var box = p3ClampSize\(host\.clientWidth, host\.clientHeight\);/, '실제 크기를 검사');
  assert.match(src, /if \(!box\.ok\) \{[\s\S]{0,200}?scheduleResize\(\);/, '0×0 이면 다음에 다시');
  assert.match(src, /if \(S\.w > 1 && S\.h > 1\) \{ scheduleResize\(\); return; \}/, '이전 크기가 있으면 유지');
  assert.match(src, /function scheduleResize\(\)/, '한 번만 예약하는 타이머');
  assert.match(src, /if \(S\.host && \(S\.w < 2 \|\| S\.h < 2\)\) scheduleResize\(\);/, '프레임 루프도 스스로 다시 잰다');
  assert.ok(src.indexOf('Math.max(1, host.clientWidth || 360)') < 0, '1px 로 눌러 만들던 코드가 없다');
});

/* ───────────── 3. 재시도 · 복구 ───────────── */

test('v20 재시도: 실패하면 잠시 뒤 더 안전한 단계로 최대 3번 다시 시도한다', () => {
  const src = sliceSrc(readAppHtml(), P3_START, P3_END);
  assert.match(src, /function scheduleRetry\(\)/, '재시도 예약');
  assert.match(src, /if \(S\.tries >= 3\) \{ notifyMode\(\); return; \}/, '3회 제한');
  assert.match(src, /var delay = \[400, 1200, 2600\]/, '점점 간격을 늘린다');
  assert.match(src, /S\.maxTier = Math\.min\(S\.maxTier \+ 1, TIERS\.length - 1\);/, '재시도는 더 안전한 단계부터');
  assert.match(src, /if \(boot\(\)\) \{ try \{ sync\(\); \} catch \(e\) \{\} \}/, '성공하면 무대를 다시 그린다');
});

test('v20 복구: WebGL 컨텍스트를 잃어도 2D 로 굳지 않고 다시 세운다', () => {
  const src = sliceSrc(readAppHtml(), P3_START, P3_END);
  assert.match(src, /cv\.addEventListener\("webglcontextlost"/, '컨텍스트 손실 감지');
  assert.match(src, /if \(S\.lostCount <= 2\)/, '두 번까지 복구 시도');
  assert.match(src, /teardown\(true\);\s*\n\s*if \(boot\(\)\)/, '장면을 치우고 다시 세운다');
  assert.match(src, /S\.why = "frame: " \+ \(\(e && e\.message\) \|\| e\);/, '프레임 오류는 마지막에만 2D');
  assert.match(src, /if \(S\.frameErrs <= 2\) \{[\s\S]{0,160}?scheduleRetry\(\);/, '프레임 오류도 두 번까지 복구');
  assert.match(src, /function teardown\(dropStep\)/, '재시작용 정리 함수');
  assert.match(src, /function onVisibility\(\)/, '앱으로 돌아오면 상태를 다시 확인');
});

/* ───────────── 4. 캐릭터 하나가 실패해도 무대는 3D ───────────── */

test('v20 견고성: 캐릭터·배경 하나가 실패해도 무대 전체가 2D 로 떨어지지 않는다', () => {
  const src = sliceSrc(readAppHtml(), P3_START, P3_END);
  assert.match(src, /try \{\s*\n\s*var o = S\.chars\[c\.slot\];[\s\S]{0,600}?catch \(e\) \{ note\("캐릭터 "/, '캐릭터별 보호');
  assert.match(src, /o\.root\.parent !== S\.scene[\s\S]{0,80}?S\.scene\.add\(o\.root\)/, '새 장면에 캐릭터를 다시 붙인다');
  assert.match(src, /if \(list\.length > 0 && built === 0\) \{[\s\S]{0,140}?failBoot\("3D 캐릭터를 만들지 못했습니다"\)/, '한 마리도 못 만들면 그때 2D');
  assert.match(src, /try \{ setBg\(/, '배경 실패도 따로 보호');
  assert.match(src, /try \{ setParty\(/, '파티 실패도 따로 보호');
  assert.match(src, /function jellyMat\(opts\) \{[\s\S]{0,700}?new T\.MeshStandardMaterial\(o\)/, '저사양은 표준 재질');
  assert.match(src, /if \(S\.mirrorRT && S\.floorMat && S\.floorMat\.uniforms\) renderMirror\(\);/, '반사 없이도 그린다');
  assert.match(src, /if \(S\.floorMat && S\.floorMat\.uniforms && S\.floorMat\.uniforms\.uOpacity\)/, '저사양 바닥에는 uniforms 가 없다');
  assert.match(src, /function buildPlainFloor\(\)/, '반사 없는 바닥');
});

/* ───────────── 5. 모드 배지 ───────────── */

test('v20 배지: LIVE 옆에 🧊 3D / 🖼 2D 배지가 있고 누르면 진단·다시 시도가 열린다', () => {
  const html = readAppHtml();
  const live = html.indexOf('<span class="play-live" aria-hidden="true"><i></i>LIVE</span>');
  const badge = html.indexOf('id="p3Mode"');
  assert.ok(live > 0 && badge > live, 'LIVE 바로 뒤에 배지');
  assert.ok(html.indexOf('data-mode="wait"') > 0, '초기 상태');
  assert.match(html, /\.p3-mode\[data-mode="on"\]\{[\s\S]{0,120}?color:#0d6a97/, '3D 일 때 파란 배지');
  assert.ok(html.indexOf('id="p3Why"') > 0, '진단 창');
  assert.ok(html.indexOf('id="p3RetryBtn"') > 0, '다시 시도 버튼');
  assert.match(html, /function p3BadgeSync\(\)/, '배지 갱신 함수');
  assert.match(html, /btn\.textContent = mode === "on" \? "🧊 3D" : \(mode === "try" \? "⏳ 3D" : \(mode === "off" \? "🖼 2D" : "⏳ 3D"\)\);/, '3D/2D 문구');
  assert.match(html, /modeBtn\.addEventListener\("click", function \(\) \{ p3WhyToggle\(\); \}\)/, '배지를 누르면 진단');
  assert.match(html, /var ok = p3Do\("retry", true\);/, '다시 시도 실행');
  assert.match(html, /msg\.textContent = st\.why \|\| "2D 화면으로 보이고 있어요"/, '2D 면 이유를 보여 준다');
});

test('v20 배지: P3 상태에 단계·품질·진단 로그가 담긴다', () => {
  const src = sliceSrc(readAppHtml(), P3_START, P3_END);
  assert.match(src, /mode: S\.mode, tier: S\.tierId, tierIndex: S\.tier, quality: S\.qual, tries: S\.tries/, '상태 노출');
  assert.match(src, /log: S\.log\.slice\(-8\)/, '최근 로그');
  assert.match(src, /retry: function \(hard\)/, 'retry API');
  assert.match(src, /function note\(m\)/, '로그 기록');
});

/* ───────────── 6. 서비스 워커 · 단일 파일 ───────────── */

test('v20 서비스 워커: 캐시 이름을 v20 으로 올리고 3D 번들을 미리 받아 둔다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v20';/);
  assert.ok(sw.indexOf("'./vendor/three.min.js'") > 0, 'vendor 사전 캐시');
  assert.match(sw, /caches\.delete\(key\)/, '이전 캐시 정리');
});

test('v20 단일 파일: 배지와 방어 코드가 file:// 판에도 들어간다', () => {
  const single = toSingleFile(readAppHtml(), { root: REPO_ROOT });
  assert.ok(single.indexOf('id="p3Mode"') > 0, '배지');
  assert.ok(single.indexOf('p3MakeRenderer') > 0, '단계별 렌더러');
  assert.ok(single.indexOf('vendor/three.min.js') < 0, '외부 vendor 경로 없이 인라인');
});
