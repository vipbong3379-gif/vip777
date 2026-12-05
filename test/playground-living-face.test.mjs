// test/playground-living-face.test.mjs
// 🫧 v16 · 살아 있는 AI 아바타 — 진짜 눈·입·표정·시선·젤리 탄성
// 1) SVG 얼굴 부품(흰자·눈동자·하이라이트·입·눈썹·하트 눈·웃는 눈)
// 2) 시선 계산 faceLookUnit / faceLookOffset — 좌우·상하·클램프
// 3) renderPlayStage — 얼굴 SVG·리액션 말풍선·표정 클래스가 붙는다
// 4) playSpeech/playGestureOn — 감정별 표정 + 말하는 동안 입 오물오물(talking)
// 5) playFaceUpdate — 말하는 AI 쪽으로, 손가락이 닿은 곳으로 눈동자가 움직인다
// 6) playPoke / playStageTap — 젤리 반동·리액션·물결
// 7) 생각 중 눈동자 굴리기, 낮잠 표정
// 8) 단톡방 무대도 같은 눈을 쓰고 말하는 AI 쪽을 본다
// 9) 배경 5종의 살아 있는 환경 애니메이션
// 10) 서비스 워커 캐시 v16
// 실행: npm test  (또는 node --test)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import { readAppHtml, REPO_ROOT } from '../tools/extract-api.mjs';

function sliceSrc(html, startMarker, endMarker) {
  const a = html.indexOf(startMarker);
  if (a < 0) throw new Error('구간 시작을 찾지 못했습니다: ' + startMarker);
  const b = html.indexOf(endMarker, a + startMarker.length);
  if (b < 0) throw new Error('구간 끝을 찾지 못했습니다: ' + endMarker);
  return html.slice(a, b);
}

/* ───────────── 가짜 DOM ───────────── */

function fakeEl(tag) {
  return {
    tagName: tag,
    className: '',
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    style: {},
    children: [],
    attrs: {},
    appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
    removeChild(child) {
      const k = this.children.indexOf(child);
      if (k >= 0) this.children.splice(k, 1);
      return child;
    },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    querySelector() { return fakeEl('div'); },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { left: 0, top: 0, right: 390, bottom: 188, width: 390, height: 188 }; },
    parentNode: null
  };
}

const FIVE = ['factbomb', 'contrarian', 'prophet', 'timid', 'flirt'];
const EMOJI = ['🤬', '😤', '😵‍💫', '🥺', '😏'];

function slotsOf(on) {
  return FIVE.map((id, k) => ({ preset: id, trait: '', provider: 'gemini', on: on ? !!on[k] : true, name: '' }));
}

/* ───────────── 놀이터 앱 로더 ───────────── */

function loadPlayApp(opts = {}) {
  const html = readAppHtml();
  const textSrc = sliceSrc(html, 'function plainText(s) {', 'function chatPrevTurn() {');
  const classSrc = sliceSrc(html, 'function stageAddClass(el, cls) {', '/* 무대에 올릴 AI 목록');
  const playSrc = sliceSrc(
    html,
    '/* ═══════════════════ 🎪 AI 놀이터 (v14)',
    '/* ═══════════════════ AI 단톡방 엔진 (v4)'
  );

  const slots = slotsOf(opts.on);
  const els = {};
  const rafQueue = [];

  const ctx = vm.createContext({
    state: {
      mode: opts.mode || 'playground',
      slots,
      playParty: false,
      playFocus: false,
      chat: { turns: opts.turns || [], startedAt: '', topic: '' }
    },
    document: { createElement: fakeEl, body: fakeEl('body'), hidden: false },
    window: { requestAnimationFrame(fn) { rafQueue.push(fn); return rafQueue.length; }, cancelAnimationFrame() {} },
    esc: (s) => String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    $: (id) => (els[id] = els[id] || fakeEl('div')),
    modeInfo: () => ({
      actives: [0, 1, 2, 3, 4].filter((i) => slots[i] && slots[i].on),
      keyed: [],
      real: false
    }),
    slotAvatar: (i) => EMOJI[i],
    slotAvatarClass: () => ' emo',
    toast: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    console
  });
  vm.runInContext(textSrc + '\n' + classSrc + '\n' + playSrc, ctx);

  return {
    ctx,
    els,
    rafQueue,
    run: (expr) => vm.runInContext(expr, ctx),
    faceSvgHtml: vm.runInContext('faceSvgHtml', ctx),
    faceLookUnit: vm.runInContext('faceLookUnit', ctx),
    faceLookOffset: vm.runInContext('faceLookOffset', ctx),
    renderPlayStage: vm.runInContext('renderPlayStage', ctx),
    playSpeech: vm.runInContext('playSpeech', ctx),
    playGestureOn: vm.runInContext('playGestureOn', ctx),
    playThinking: vm.runInContext('playThinking', ctx),
    playFaceUpdate: vm.runInContext('playFaceUpdate', ctx),
    playLookAt: vm.runInContext('playLookAt', ctx),
    playPoke: vm.runInContext('playPoke', ctx),
    playStageTap: vm.runInContext('playStageTap', ctx),
    playCast: () => vm.runInContext('playCast', ctx),
    playGaze: () => vm.runInContext('playGaze', ctx)
  };
}

/* 눈동자 transform 문자열 → {x, y} */
function pupil(el) {
  const t = (el && el.style && el.style.transform) || '';
  const m = t.match(/translate\((-?[\d.]+)px,(-?[\d.]+)px\)/);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
}

/* ───────────── 1. SVG 얼굴 ───────────── */

test('v16 얼굴: 흰자·눈동자·하이라이트·입·눈썹·하트 눈·웃는 눈을 SVG 로 그린다', () => {
  const app = loadPlayApp();
  const play = app.faceSvgHtml('play');
  const stage = app.faceSvgHtml('stage');

  assert.match(play, /class="pc-face-svg"[^>]*viewBox="0 0 42 36"/, '놀이터 얼굴 SVG');
  assert.match(stage, /class="st-face-svg"[^>]*viewBox="0 0 42 36"/, '무대 얼굴 SVG');
  for (const piece of ['fv-eye-in l', 'fv-eye-in r', 'fv-sclera', 'fv-pupil l', 'fv-pupil r', 'fv-gl']) {
    assert.match(play, new RegExp('class="' + piece.replace(/ /g, '\\s') + '"'), piece);
  }
  for (const mouth of ['fv-m-smile', 'fv-m-open', 'fv-m-o', 'fv-m-flat', 'fv-m-wavy', 'fv-m-grin']) {
    assert.ok(play.indexOf(mouth) > 0, mouth);
  }
  assert.match(play, /class="fv-happy"/, '웃는 눈(^ ^)');
  assert.match(play, /class="fv-heart"/, '하트 눈');
  assert.match(play, /class="fv-brow l"/, '눈썹');
});

test('v16 CSS: 깜빡임·립싱크·표정·젤리 반동·리액션 말풍선 규칙이 있다', () => {
  const html = readAppHtml();
  assert.match(html, /@keyframes fvBlink/, '자연스러운 눈 깜빡임');
  assert.match(html, /@keyframes fvLip/, '입 오물오물(립싱크)');
  assert.match(html, /\.play-crit\.talking \.fv-m-open/, '말하는 동안 입 벌림');
  assert.match(html, /\.play-crit\.m-happy \.fv-happy-eyes\{opacity:1;\}/, '웃는 눈 표정');
  assert.match(html, /\.play-crit\.m-love \.fv-hearts\{opacity:1;\}/, '하트 눈 표정');
  assert.match(html, /\.play-crit\.m-angry \.fv-m-wavy\{opacity:1;\}/, '화난 입');
  assert.match(html, /\.play-crit\.m-shock \.fv-m-o\{opacity:1;\}/, '놀란 O 입');
  assert.match(html, /\.play-crit\.m-sleep \.fv-eye\{animation:none;transform:scaleY\(\.16\);/, '졸린 눈');
  assert.match(html, /\.fv-pupil\{transition:transform/, '눈동자가 스르륵 움직인다');
  assert.match(html, /@keyframes pcJelly/, '젤리 탄성');
  assert.match(html, /\.play-crit\.touched \.pc-bodywrap\{animation:pcJelly/, '톡 치면 몸통이 찌그러졌다 튄다');
  assert.match(html, /\.play-crit\.touched \.pc-head\{animation:pcHeadJelly/, '머리도 함께 탄성');
  assert.match(html, /@keyframes pcLand/, '착지 스쿼시');
  assert.match(html, /\.pc-react\.on\{opacity:1/, '톡 리액션 말풍선');
  assert.match(html, /@keyframes playRipple/, '손가락 자리 물결');
  assert.match(html, /\.play-crit\{cursor:pointer/, '누를 수 있는 커서');
});

/* ───────────── 2. 시선 계산 ───────────── */

test('faceLookUnit/Offset: 오른쪽·왼쪽·위·아래를 바라보고, 무대 밖은 ±1 로 자른다', () => {
  const app = loadPlayApp();
  const right = app.faceLookOffset(50, 24, 90, 24);
  assert.ok(right.x > 1.4, `오른쪽 눈동자 ${right.x}`);
  assert.ok(Math.abs(right.y) < 0.3, `높이가 같으면 y≈0 (${right.y})`);

  const left = app.faceLookOffset(50, 24, 10, 24);
  assert.ok(left.x < -1.4, `왼쪽 눈동자 ${left.x}`);

  const up = app.faceLookOffset(50, 24, 50, 64);
  assert.ok(up.y < -1, `위를 보면 y 음수 (${up.y})`);

  const down = app.faceLookOffset(50, 24, 50, 2);
  assert.ok(down.y > 0.5, `아래를 보면 y 양수 (${down.y})`);

  const far = app.faceLookOffset(50, 24, 500, 24);
  assert.equal(far.x, 2.2, '아무리 멀어도 ±2.2px 로 자른다');
  const unit = app.faceLookUnit(50, 24, 500, 24);
  assert.equal(unit.x, 1, '단위값은 ±1');
});

/* ───────────── 3. renderPlayStage ───────────── */

test('renderPlayStage: 캐릭터마다 SVG 얼굴·리액션 말풍선·기본 표정(m-talk)이 붙는다', () => {
  const app = loadPlayApp();
  app.renderPlayStage();
  const host = app.els.playCast;
  assert.equal(host.children.length, 5);

  host.children.forEach((el, k) => {
    assert.match(el.className, /\bm-talk\b/, '기본 표정');
    const pop = el.children[0];
    const wrap = pop.children[3];
    assert.match(wrap.innerHTML, /class="pc-face-svg"/, '진짜 눈·입 SVG');
    assert.match(wrap.innerHTML, new RegExp(EMOJI[k]), '이모지는 폴백으로 남는다');
    assert.equal(pop.children[5].className, 'pc-react', '리액션 말풍선은 이름표 뒤에 붙는다');
    assert.equal(pop.children[4].textContent, `AI ${k + 1}`, '이름표 자리는 그대로');
  });

  const cast = app.playCast();
  assert.ok(cast[0].eyeL && cast[0].eyeL.style, '왼눈 눈동자 참조');
  assert.ok(cast[0].eyeR && cast[0].eyeR.style, '오른눈 눈동자 참조');
  assert.equal(cast[0].mood, 'talk');
});

/* ───────────── 4. 표정 · 립싱크 ───────────── */

test('playGestureOn: 감정마다 표정이 바뀌고, 말하는 동안 입이 오물오물 움직인다', () => {
  const app = loadPlayApp();
  app.renderPlayStage();

  const cases = [
    ['party', 'm-happy'],
    ['angry', 'm-angry'],
    ['love', 'm-love'],
    ['shock', 'm-shock'],
    ['talk', 'm-talk']
  ];
  for (const [g, cls] of cases) {
    app.playGestureOn(1, g);
    const r = app.playCast()[1];
    assert.match(r.el.className, new RegExp('\\b' + cls + '\\b'), `${g} → ${cls}`);
    assert.match(r.el.className, /\btalking\b/, `${g} 하는 동안 입이 움직인다`);
    assert.ok(r.talkUntil > 0, '입 움직임 종료 시각');
  }

  app.playGestureOn(2, 'angry');
  assert.ok(app.playCast()[1].el.className.indexOf('m-angry') < 0, '표정은 한 번에 하나');
});

/* ───────────── 5. 시선 추적 ───────────── */

test('playFaceUpdate: 말하는 AI 쪽으로, 손가락이 닿은 곳으로 눈동자가 따라간다', () => {
  const app = loadPlayApp();
  app.renderPlayStage();
  const cast = app.playCast();
  const now = Date.now() + 100000;

  /* 5번(맨 오른쪽)이 말하면 왼쪽 AI 들은 오른쪽을 본다 */
  app.playSpeech(4, '오늘 날씨 좋다');
  app.run('playGaze.until = 0');
  app.playFaceUpdate(now);

  const farLeft = pupil(app.playCast()[0].eyeL);
  assert.ok(farLeft && farLeft.x > 1, `맨 왼쪽 AI 는 오른쪽을 본다 (${JSON.stringify(farLeft)})`);
  const nearLeft = pupil(app.playCast()[3].eyeL);
  assert.ok(nearLeft && nearLeft.x > 0.3, `가까운 AI 도 오른쪽을 본다 (${JSON.stringify(nearLeft)})`);
  assert.ok(nearLeft.x < farLeft.x, '멀수록 눈동자가 더 돌아간다');

  /* 손가락이 오른쪽 끝을 누르면 모두 오른쪽을 본다 */
  app.playLookAt(95, 30, 5000);
  app.playFaceUpdate(now + 1000);
  const afterTouch = pupil(app.playCast()[0].eyeL);
  assert.ok(afterTouch && afterTouch.x > 1, `터치 지점을 따라간다 (${JSON.stringify(afterTouch)})`);

  /* 시간이 지나면 다시 제자리(말하는 AI·두리번)로 */
  app.playFaceUpdate(now + 9000);
  assert.ok(app.playGaze().until < now + 9000, '터치 시선은 잠시만');
  void cast;
});

test('playFaceUpdate: 같은 값이면 DOM 을 다시 쓰지 않는다 (60fps 최적화)', () => {
  const app = loadPlayApp();
  app.renderPlayStage();
  const now = Date.now() + 200000;
  app.run('playGaze.until = 0');
  app.playFaceUpdate(now);
  const first = app.playCast()[3].eyeTX;
  app.run('playFaceAt = 0');
  app.playFaceUpdate(now);
  assert.equal(app.playCast()[3].eyeTX, first, '같은 시각이면 같은 문자열 — style 을 또 쓰지 않는다');
});

/* ───────────── 6. 톡 치기 ───────────── */

test('playPoke: 톡 치면 젤리 반동 클래스·리액션 말풍선·반짝이 파티클·표정이 뜬다', () => {
  const app = loadPlayApp();
  app.renderPlayStage();
  const r = app.playPoke(2);
  assert.ok(r, '퐁 반응');
  assert.match(r.el.className, /\btouched\b/, '젤리 반동');
  assert.match(r.el.className, /\bm-(happy|love)\b/, '웃거나 하트 눈');
  assert.match(r.react.className, /\bon\b/, '리액션 말풍선 켜짐');
  assert.ok(r.react.textContent.length > 0, `리액션 문구 (${r.react.textContent})`);
  assert.ok(r.fx.innerHTML.indexOf('✨') >= 0 || r.fx.innerHTML.indexOf('💕') >= 0, '파티클');
  assert.ok(r.touchedUntil > 0, '반동 종료 시각');

  assert.equal(app.playPoke(2), null, '연타는 잠깐 무시한다');
  assert.equal(app.playPoke(99), null, '없는 슬롯은 무시');
});

test('playStageTap: 캐릭터를 누르면 그 캐릭터가 반응하고, 빈 곳을 누르면 물결만 남는다', () => {
  const app = loadPlayApp();
  app.renderPlayStage();
  const target = fakeEl('span');
  target.setAttribute('data-slot', '3');
  const slot = app.playStageTap({ clientX: 195, clientY: 150, target });
  assert.equal(slot, 2, '3번 슬롯');
  assert.match(app.playCast()[2].el.className, /\btouched\b/);
  assert.ok(app.playGaze().until > 0, '누른 곳을 바라본다');

  const before = app.els.playInner.children.length;
  const empty = fakeEl('span');
  const slot2 = app.playStageTap({ clientX: 300, clientY: 60, target: empty });
  assert.equal(slot2, -1, '캐릭터가 아닌 곳');
  assert.equal(app.els.playInner.children.length, before + 1, '물결 하나 추가');
  assert.equal(app.els.playInner.children[before].className, 'play-ripple');
});

/* ───────────── 7. 생각 · 낮잠 ───────────── */

test('생각 중에는 눈동자가 굴러가고, 낮잠 표정은 반쯤 감긴 눈이 된다', () => {
  const app = loadPlayApp();
  app.renderPlayStage();
  app.playThinking(1);
  assert.match(app.playCast()[1].el.className, /\bm-think\b/);

  app.run('playGaze.until = 0');
  const base = Date.now() + 300000;
  const seen = [];
  for (let f = 0; f < 8; f++) {
    app.run('playFaceAt = 0');
    app.playFaceUpdate(base + f * 190);
    const p = pupil(app.playCast()[1].eyeL);
    if (p) seen.push(p.x);
  }
  assert.ok(new Set(seen).size > 1, `생각 중 눈동자가 굴러간다 (${seen.join(' → ')})`);

  app.playThinking(-1);
  assert.ok(app.playCast()[1].el.className.indexOf('m-think') < 0, '생각이 끝나면 표정도 돌아온다');
  assert.match(app.playCast()[1].el.className, /\bm-talk\b/);
});

/* ───────────── 8. 단톡방 무대 ───────────── */

function loadStageApp() {
  const html = readAppHtml();
  const presetsSrc = sliceSrc(html, 'var PRESETS = [', 'var LS_SLOTS');
  const accessorsSrc = sliceSrc(html, 'function presetOf(i) {', 'function presetTag(i) {');
  const textSrc = sliceSrc(html, 'function plainText(s) {', 'function chatPrevTurn() {');
  const stageSrc = sliceSrc(
    html,
    '/* ═══════════════════ 🎭 단톡방 라이브 무대 (v12)',
    '/* ═══════════════════ 모드 전환 (v4)'
  );

  const slots = slotsOf();
  const els = {};
  const ctx = vm.createContext({
    state: { mode: 'chatroom', slots, stageCollapsed: false, chat: { turns: [], startedAt: '', topic: '' } },
    document: { createElement: fakeEl },
    esc: (s) => String(s == null ? '' : s),
    $: (id) => (els[id] = els[id] || fakeEl('div')),
    presetShort: () => '성격',
    slotName: (i) => '나의 AI ' + (i + 1) + '번',
    slotAvatar: (i) => EMOJI[i],
    slotAvatarClass: () => ' emo',
    modeInfo: () => ({ actives: [0, 1, 2, 3, 4], keyed: [], real: false }),
    isChatMode: () => ctx.state.mode === 'chatroom',
    setTimeout: () => 1,
    clearTimeout: () => {},
    toast: () => {},
    console
  });
  vm.runInContext(presetsSrc + '\n' + accessorsSrc + '\n' + textSrc + '\n' + stageSrc, ctx);
  return {
    ctx,
    els,
    renderStage: vm.runInContext('renderStage', ctx),
    stageSpeech: vm.runInContext('stageSpeech', ctx),
    stageRefs: () => vm.runInContext('stageRefs', ctx)
  };
}

test('단톡방 무대도 같은 눈을 쓰고, 말하는 AI 쪽을 바라본다', () => {
  const app = loadStageApp();
  app.renderStage();
  const refs = app.stageRefs();
  assert.equal(refs.length, 5);
  const bob = refs[0].el.children[0].children[2];
  assert.match(bob.innerHTML, /class="st-face-svg"/, '무대 캐릭터에도 SVG 눈·입');
  assert.match(refs[0].el.children[0].attrs.style, /--fv-blink:/, '깜빡임 박자');

  app.stageSpeech(4, '야, 뭐 해');
  const after = app.stageRefs();
  assert.match(after[0].el.className, /\blook-r\b/, '왼쪽 AI 는 오른쪽(말하는 AI)을 본다');
  assert.ok(after[0].el.className.indexOf('look-l') < 0, '반대쪽 클래스는 지운다');
  assert.match(after[4].el.className, /\bis-speaking\b/, '말하는 AI 는 입이 움직인다');
});

/* ───────────── 9. 배경 환경 애니메이션 ───────────── */

test('배경 5종: 구름·파도 반짝임·보트·조명 회전·가로등·차·불티·별똥별이 살아 움직인다', () => {
  const html = readAppHtml();
  const box = sliceSrc(html, '<div class="play-bg" id="playBg"', '<div class="play-lights"');
  for (const cls of ['pb-cloud c1', 'pb-shimmer s1', 'pb-boat', 'pb-foam', 'pb-spot s1', 'pb-lampglow', 'pb-car', 'pb-spark s1', 'pb-shoot']) {
    assert.ok(box.indexOf(cls) >= 0, `마크업 ${cls}`);
  }
  for (const kf of ['pbgDrift', 'pbgSun', 'pbgShimmer', 'pbgFoam', 'pbgBoat', 'pbgSpotSpin', 'pbgLamp', 'pbgCar', 'pbgSpark', 'pbgShoot']) {
    assert.match(html, new RegExp('@keyframes ' + kf), `애니메이션 ${kf}`);
  }
  assert.match(html, /\.pbg-disco \.pb-spot\{[^}]*animation:pbgSpotSpin 9s linear infinite/, '파티룸 조명 회전');
  assert.match(html, /\.pbg-mountain \.pb-cloud\{[^}]*animation:pbgDrift 30s linear infinite/, '산 구름 흐름');
  assert.match(html, /\.pbg-street \.pb-lampglow\{[^}]*animation:pbgLamp/, '가로등 빛');
  assert.match(html, /\.pbg-camp \.pb-fire\{animation:pbFire 1.3s[^}]*pbgFireGlow/, '모닥불 일렁임');
});

/* ───────────── 10. 서비스 워커 ───────────── */

test('서비스 워커 캐시 이름이 v17 으로 올라간다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  assert.match(sw, /CACHE_NAME\s*=\s*['"]ai-meeting-room-shell-v17['"]/, 'ai-meeting-room-shell-v17');
  assert.ok(sw.indexOf('ai-meeting-room-shell-v15') < 0, 'v15 캐시 이름은 남아 있지 않다');
  assert.match(sw, /v16: '🎪 AI 놀이터'의 AI 캐릭터에 진짜 눈·입/, 'sw 주석에 v16 변경 요약');
});
