// test/ai-lotto-v5.test.mjs
// ⚡ AI 로또 v5 — 살아있는 무대 + 스마트폰 설치(PWA)
//  · 🌌 다중통계: 45개 공이 성운 포탈 위를 부유·유영하며 맥박치고 이웃끼리 에너지 연결선
//    추첨 중 탈락 공은 빛가루로, 최종 6개는 중앙 별자리로 모여 강하게 발광
//  · 🌪️ 이변번호: 45개 공이 토네이도(와류) 궤도를 입체로 돌고 스파크가 피어오름
//  · 🏛️ AI 위원회 원탁 숨쉬기
//  · 매니페스트·아이콘(192/512/maskable)·서비스워커 캐시
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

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
const W = 360, H = 240;

/* ───────────── 🌌 다중통계: 부유·맥박 ───────────── */
test('v5 다중통계: 45개 공은 가만히 있어도 자리에서 떠다니고 제자리로 돌아오지 않는다', () => {
  const p0 = C.multiFloatPos(0, 0, 1, W, H, 0);
  const p1 = C.multiFloatPos(0, 0, 1, W, H, 1.3);
  const p2 = C.multiFloatPos(0, 0, 1, W, H, 2.6);
  const moved = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  assert.ok(moved > 0.5, '시간이 흐르면 공이 움직인다 (' + moved.toFixed(2) + 'px)');
  assert.ok(Math.hypot(p2.x - p0.x, p2.y - p0.y) > 0.5, '2.6초에도 다른 자리');
  assert.ok(p1.x !== p2.x || p1.y !== p2.y);
});

test('v5 다중통계: 부유해도 45개 공이 무대 밖으로 나가지 않고 크기가 양수다', () => {
  for (let t = 0; t < 12; t += 0.7) {
    for (let i = 0; i < 45; i++) {
      const p = C.multiFloatPos(i % 9, Math.floor(i / 9), i + 1, W, H, t);
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
      assert.ok(p.x > 0 && p.x < W, 'x 밖: ' + p.x);
      assert.ok(p.y > 0 && p.y < H, 'y 밖: ' + p.y);
      assert.ok(p.r > 2, '공 크기');
      assert.ok(p.breath >= 0 && p.breath <= 1, '맥박 0~1');
      assert.ok(p.glow >= 0);
    }
  }
});

test('v5 다중통계: 번호마다 박자가 달라 이웃한 공이 한꺼번에 움직이지 않는다', () => {
  const phases = [];
  for (let n = 1; n <= 45; n++) phases.push(C.ballPhase(n));
  assert.ok(new Set(phases.map((x) => x.toFixed(4))).size >= 40, '서로 다른 위상');
  const a = C.multiFloatPos(0, 0, 1, W, H, 2);
  const b = C.multiFloatPos(1, 0, 2, W, H, 2);
  assert.ok(a.breath !== b.breath);
});

test('v5 다중통계: 가까운 공끼리 잇는 에너지 연결선 짝이 격자 이웃으로 만들어진다', () => {
  const pairs = C.gridLinkPairs();
  assert.ok(pairs.length >= 60 && pairs.length <= 120, '연결선 수 ' + pairs.length);
  const seen = new Set();
  for (const [a, b] of pairs) {
    assert.ok(a >= 0 && a < 45 && b >= 0 && b < 45);
    const ca = a % 9, cb = b % 9, ra = Math.floor(a / 9), rb = Math.floor(b / 9);
    const dist = Math.abs(ca - cb) + Math.abs(ra - rb);
    assert.ok(dist === 1 || dist === 2, '이웃 칸만 연결 (' + dist + ')');
    const key = a + ':' + b;
    assert.ok(!seen.has(key), '중복 없음');
    seen.add(key);
  }
});

test('v5 다중통계: 최종 6개 별자리는 화면 중앙에 서로 겹치지 않게 놓인다', () => {
  const pts = [];
  for (let i = 0; i < 6; i++) pts.push(C.constellationPos(i, 6, W, H));
  const seen = new Set(pts.map((p) => p.x.toFixed(1) + ',' + p.y.toFixed(1)));
  assert.equal(seen.size, 6);
  for (const p of pts) {
    assert.ok(Math.abs(p.x - W / 2) < W * 0.26, '중앙 근처 x');
    assert.ok(Math.abs(p.y - H / 2) < H * 0.34, '중앙 근처 y');
  }
  for (let i = 0; i < 6; i++) {
    for (let j = i + 1; j < 6; j++) {
      const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
      assert.ok(d > 30, '공끼리 최소 간격 ' + d.toFixed(1));
    }
  }
});

/* ───────────── 🌪️ 이변번호: 소용돌이·스파크 ───────────── */
test('v5 이변번호: 45개 공이 9개씩 5겹 소용돌이 궤도에 올라간다', () => {
  const rings = new Set();
  for (let i = 0; i < 45; i++) {
    const p = C.vortexPos(i, i + 1, W, H, 1.2, 1);
    rings.add(p.ring);
    assert.ok(p.z >= -1.001 && p.z <= 1.001, '입체 z');
    assert.ok(p.scale > 0.6 && p.scale < 1.1, '앞뒤 크기');
    assert.ok(p.alpha >= 0.4 && p.alpha <= 1);
  }
  assert.deepEqual([...rings].sort(), [0, 1, 2, 3, 4], '5겹');
});

test('v5 이변번호: 궤도를 따라 빙글빙글 돌고(각도 변화) 아래보다 위가 넓다', () => {
  const a0 = C.vortexPos(0, 1, W, H, 0, 1);
  const a1 = C.vortexPos(0, 1, W, H, 0.6, 1);
  assert.notEqual(a0.angle, a1.angle, '각도가 흐른다');
  assert.ok(Math.hypot(a1.x - a0.x, a1.y - a0.y) > 1, '위치가 움직인다');
  /* 아래 고리(0~8번)보다 위 고리(36~44번)가 더 넓게 퍼진다 */
  const spread = (from) => {
    let mn = Infinity, mx = -Infinity;
    for (let i = from; i < from + 9; i++) {
      const p = C.vortexPos(i, i + 1, W, H, 1.1, 1);
      mn = Math.min(mn, p.x); mx = Math.max(mx, p.x);
    }
    return mx - mn;
  };
  assert.ok(spread(36) > spread(0), '위가 넓은 깔때기');
});

test('v5 이변번호: 빨라져도 45개 공이 무대 안에 머문다', () => {
  for (const speed of [1, 2.6, 3.2]) {
    for (let t = 0; t < 10; t += 0.8) {
      for (let i = 0; i < 45; i++) {
        const p = C.vortexPos(i, i + 1, W, H, t, speed);
        assert.ok(p.x > 0 && p.x < W, 'x ' + p.x.toFixed(1));
        assert.ok(p.y > 0 && p.y < H, 'y ' + p.y.toFixed(1));
      }
    }
  }
});

test('v5 이변번호: 스파크 입자가 아래에서 위로 피어오르며 사라진다', () => {
  let alphas = 0;
  for (let s = 0; s < C.STAGE_MOTION.sparkCount; s++) {
    const sp = C.vortexSpark(s, 2.4);
    const pp = C.sparkPos(sp, W, H, 2.4);
    assert.ok(Number.isFinite(pp.x) && Number.isFinite(pp.y));
    if (pp.alpha > 0.1) alphas++;
  }
  assert.ok(alphas >= 5, '보이는 스파크 ' + alphas);
  const low = C.sparkPos(C.vortexSpark(0, 0), W, H, 0);
  const high = C.sparkPos({ life: 0.9, alpha: 0.3, spread: 0.2, phase: 0 }, W, H, 0);
  assert.ok(high.y < low.y, '수명이 길수록 위로 상승');
});

/* ───────────── 화면 코드 ───────────── */
test('v5 화면: 다중통계·이변번호 대기 무대가 따로 살아 움직인다', () => {
  for (const fn of ['drawMultiIdle', 'drawAnomalyIdle', 'drawEnergyLinks', 'drawVortexGuides',
    'drawVortexSparks', 'drawVortexEye', 'drawHalo', 'animateMulti', 'animateAnomaly']) {
    assert.ok(html.includes('function ' + fn), fn);
  }
  assert.ok(html.includes('빛가루'), '탈락 공이 빛가루로');
  assert.ok(html.includes('별자리'), '최종 6개 별자리');
  assert.ok(html.includes('소용돌이') || html.includes('토네이도'), '회오리');
  assert.ok(/S\.mode === "multi"\) return drawMultiIdle\(\)/.test(html));
  assert.ok(/S\.mode === "anomaly"\) return drawAnomalyIdle\(\)/.test(html));
  /* 투명도·발광으로 맥박(호흡 발광) */
  assert.ok(html.includes('breath'));
});

test('v5 화면: 로또 화면이 /vip777/sw.js 를 등록해 설치형 앱으로 동작한다', () => {
  assert.ok(html.includes('navigator.serviceWorker.register("../sw.js")'));
  assert.ok(html.includes('registerServiceWorker'));
});

/* ───────────── 매니페스트 ───────────── */
test('v5 매니페스트: 이름·시작 주소·범위·standalone·색이 요청대로다', () => {
  const m = JSON.parse(fs.readFileSync(path.join(LOTTO, 'manifest.json'), 'utf8'));
  assert.equal(m.name, 'AI 로또 발급기');
  assert.equal(m.short_name, 'AI 로또');
  assert.equal(m.start_url, '/vip777/lotto/');
  assert.equal(m.scope, '/vip777/lotto/');
  assert.equal(m.display, 'standalone');
  assert.equal(m.background_color, '#0b1512');
  assert.equal(m.theme_color, '#0f241c');
  const sizes = m.icons.map((i) => i.sizes + '/' + i.purpose);
  for (const want of ['192x192/any', '512x512/any', '192x192/maskable', '512x512/maskable']) {
    assert.ok(sizes.includes(want), want);
  }
  for (const icon of m.icons) {
    assert.ok(fs.existsSync(path.join(LOTTO, icon.src)), icon.src + ' 파일 존재');
    assert.equal(icon.type, 'image/png');
  }
});

test('v5 index.html: 매니페스트·아이콘·설치 메타 태그가 연결돼 있다', () => {
  assert.ok(html.includes('<link rel="manifest" href="manifest.json">'));
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="192x192" href="icon-192.png">'));
  assert.ok(html.includes('<link rel="icon" type="image/png" sizes="512x512" href="icon-512.png">'));
  assert.ok(html.includes('<link rel="apple-touch-icon" sizes="192x192" href="icon-192.png">'));
  assert.ok(html.includes('name="apple-mobile-web-app-capable"'));
  assert.ok(html.includes('content="AI 로또"'));
});

/* ───────────── 아이콘 PNG 검사 ───────────── */
function readPng(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG 시그니처');
  let off = 8, width = 0, height = 0, colorType = 0, bitDepth = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  assert.equal(bitDepth, 8, '8비트');
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  assert.ok(bpp > 0, 'RGB/RGBA PNG');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  let pos = 0;
  const paeth = (a, b, c) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    for (let x = 0; x < stride; x++) {
      const cur = raw[pos++];
      const left = x >= bpp ? out[y * stride + x - bpp] : 0;
      const up = y > 0 ? out[(y - 1) * stride + x] : 0;
      const ul = y > 0 && x >= bpp ? out[(y - 1) * stride + x - bpp] : 0;
      let v;
      if (filter === 0) v = cur;
      else if (filter === 1) v = cur + left;
      else if (filter === 2) v = cur + up;
      else if (filter === 3) v = cur + ((left + up) >> 1);
      else v = cur + paeth(left, up, ul);
      out[y * stride + x] = v & 0xff;
    }
  }
  return {
    width, height, bpp,
    px(x, y) {
      const i = y * stride + x * bpp;
      return [out[i], out[i + 1], out[i + 2]];
    }
  };
}

function artStats(png) {
  let minX = png.width, minY = png.height, maxX = -1, maxY = -1, bright = 0;
  for (let y = 0; y < png.height; y += 2) {
    for (let x = 0; x < png.width; x += 2) {
      const [r, g, b] = png.px(x, y);
      const isBg = r < 70 && g < 95 && b < 70;
      if (!isBg) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
      if (r > 150 && g > 120) bright++;
    }
  }
  const total = Math.ceil(png.height / 2) * Math.ceil(png.width / 2);
  return { minX, minY, maxX, maxY, fillX: (maxX - minX) / png.width, fillY: (maxY - minY) / png.height, brightRatio: bright / total };
}

test('v5 아이콘: 192·512·maskable 이 정확한 1:1 PNG 이고 비어 있지 않다', () => {
  for (const [file, size] of [['icon-192.png', 192], ['icon-512.png', 512],
    ['icon-192-maskable.png', 192], ['icon-512-maskable.png', 512]]) {
    const png = readPng(path.join(LOTTO, file));
    assert.equal(png.width, size, file + ' 가로');
    assert.equal(png.height, size, file + ' 세로');
    const st = artStats(png);
    assert.ok(st.brightRatio > 0.10, file + ' 그림이 충분히 밝다 ' + (st.brightRatio * 100).toFixed(1) + '%');
  }
});

test('v5 아이콘: 일반 아이콘은 여백 없이 꽉 차고, maskable 은 안전영역 안에 있다', () => {
  const normal = artStats(readPng(path.join(LOTTO, 'icon-512.png')));
  assert.ok(normal.fillX > 0.75, '가로로 꽉 참 ' + (normal.fillX * 100).toFixed(0) + '%');
  assert.ok(normal.fillY > 0.75, '세로로 꽉 참 ' + (normal.fillY * 100).toFixed(0) + '%');
  const mask = artStats(readPng(path.join(LOTTO, 'icon-512-maskable.png')));
  assert.ok(mask.fillX < 0.86 && mask.fillY < 0.86, 'maskable 은 가장자리를 비운다');
  assert.ok(mask.fillX > 0.55 && mask.fillY > 0.55, 'maskable 그림이 너무 작지 않다');
  const cx = (mask.minX + mask.maxX) / 2 / 512;
  assert.ok(Math.abs(cx - 0.5) < 0.05, '가운데 정렬');
});

/* ───────────── 서비스 워커 ───────────── */
test('v5 서비스 워커: 로또 매니페스트와 아이콘을 미리 캐시한다', () => {
  const sw = fs.readFileSync(path.join(REPO_ROOT, 'www', 'sw.js'), 'utf8');
  for (const f of ['./lotto/manifest.json', './lotto/icon-192.png', './lotto/icon-512.png',
    './lotto/icon-192-maskable.png', './lotto/icon-512-maskable.png', './lotto/index.html']) {
    assert.ok(sw.includes("'" + f + "'"), f + ' 사전 캐시');
  }
  assert.match(sw, /const CACHE_NAME = 'ai-meeting-room-shell-v28';/);
});

/* ───────────── 배포 파일 동기화 ───────────── */
test('v5 배포 파일: downloads/ai-lotto.html 이 www/lotto/index.html 과 같다', () => {
  const a = fs.readFileSync(HTML_PATH, 'utf8');
  const b = fs.readFileSync(path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto.html'), 'utf8');
  assert.equal(a, b);
  assert.ok(fs.existsSync(path.resolve(REPO_ROOT, '..', 'downloads', 'ai-lotto-icon.png')));
});
