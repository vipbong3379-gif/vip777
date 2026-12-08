/* @@LOTTO_3D_START@@ */
/* ═══════════════════════════════════════════════════════════════
   🐸 황금 두꺼비 · 〰️ 우주 공명 — Three.js 3D 무대 + 2D 폴백 (v2)
   · 🐸 두꺼비: '꿈꾸는 섬' 토이 디오라마 같은 3D 연못 무대
       — 황금 연못·연꽃잎·분홍 연꽃·황금 동전·바위·석등(PointLight)
       — 따뜻한 3점 조명 + PCFSoftShadowMap + ACES 톤매핑
       — 묵직하고 반들반들한 황금 피규어, v1보다 약 2배 느린 차분한 동작
   · 〰️ 주파수: 드넓은 3D 우주 — 수천 개 별·회전하는 성운·은하수 고리,
       45개 번호 행성이 궤도를 따라 계속 뒤섞이고, 3/6/9Hz 파동에
       공명한 6개만 황금빛으로 카메라 앞에 정렬한다
   · WebGL 이 막힌 브라우저(피클 인앱 등)에서는 같은 이야기를 화려한
     2D Canvas 로 그려 준다. 두 모드 모두 상태 머신은 하나다.
   ═══════════════════════════════════════════════════════════════ */

var Lotto3DKit = (function () {
  var CORE = (typeof window !== "undefined" && window.LottoCore) ? window.LottoCore : null;

  function detectWebGL(canvas) {
    try {
      var probe = document.createElement("canvas");
      var gl = probe.getContext("webgl2") || probe.getContext("webgl") || probe.getContext("experimental-webgl");
      if (!gl) return false;
      return !!(canvas && canvas.getContext);
    } catch (e) { return false; }
  }

  function rand(a, b) { return a + Math.random() * (b - a); }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function ease(t) { t = clamp(t, 0, 1); return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
  function easeOut(t) { t = clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); }
  function lerp(a, b, t) { return a + (b - a) * t; }

  function canvas2d(w, h) {
    var c = document.createElement("canvas");
    c.width = w; c.height = h;
    return c;
  }

  /* 공 텍스처 — 숫자 + 유리처럼 반짝이는 하이라이트 */
  var ballCache = {};
  function ballTexture(num, color) {
    var key = num + "|" + color;
    if (ballCache[key]) return ballCache[key];
    var c = canvas2d(128, 128);
    var g = c.getContext("2d");
    var grd = g.createRadialGradient(46, 38, 5, 64, 68, 76);
    grd.addColorStop(0, "#ffffff");
    grd.addColorStop(0.16, color);
    grd.addColorStop(0.72, color);
    grd.addColorStop(1, "rgba(0,0,0,0.45)");
    g.fillStyle = grd;
    g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(255,255,255,0.55)"; g.lineWidth = 3.5;
    g.beginPath(); g.arc(64, 64, 56, 0, Math.PI * 2); g.stroke();
    /* 유리 반사 */
    g.fillStyle = "rgba(255,255,255,0.42)";
    g.beginPath(); g.ellipse(44, 30, 20, 10, -0.6, 0, Math.PI * 2); g.fill();
    g.fillStyle = num <= 10 || num >= 41 ? "#2a1f00" : "#ffffff";
    g.font = "bold 60px -apple-system, 'Noto Sans KR', 'Malgun Gothic', sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(String(num), 64, 70);
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 2;
    ballCache[key] = t;
    return t;
  }

  /* 부드러운 빛무리(스프라이트) 텍스처 */
  var glowCache = {};
  function glowTexture(key, inner, mid) {
    if (glowCache[key]) return glowCache[key];
    var c = canvas2d(128, 128);
    var g = c.getContext("2d");
    var grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, inner || "rgba(255,255,255,1)");
    grd.addColorStop(0.32, mid || "rgba(255,220,150,0.55)");
    grd.addColorStop(1, "rgba(255,200,120,0)");
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    glowCache[key] = t;
    return t;
  }

  /* 성운 텍스처 — 여러 겹의 부드러운 얼룩 */
  function hexRgba(hex, a) {
    var h = String(hex).replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var r = parseInt(h.slice(0, 2), 16) || 0;
    var g = parseInt(h.slice(2, 4), 16) || 0;
    var b = parseInt(h.slice(4, 6), 16) || 0;
    return "rgba(" + r + "," + g + "," + b + "," + a + ")";
  }
  function nebulaTexture(seed, c1, c2) {
    var c = canvas2d(256, 256);
    var g = c.getContext("2d");
    var s = seed || 1;
    function rnd() { s = (s * 16807) % 2147483647; return s / 2147483647; }
    for (var i = 0; i < 22; i++) {
      var x = 40 + rnd() * 176, y = 40 + rnd() * 176;
      var r = 22 + rnd() * 68;
      var grd = g.createRadialGradient(x, y, 0, x, y, r);
      var col = i % 3 === 0 ? c2 : c1;
      grd.addColorStop(0, hexRgba(col, 0.30));
      grd.addColorStop(0.5, hexRgba(col, 0.12));
      grd.addColorStop(1, hexRgba(col, 0));
      g.fillStyle = grd;
      g.fillRect(0, 0, 256, 256);
    }
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /* 🌍 3D 지구본 텍스처 (v4) — 바다·대륙·극지 얼음.
     지구를 여러 메시로 쪼개면 드로우콜이 늘어나므로 대륙까지 한 장에 그린다. */
  function earthTexture() {
    if (glowCache.earth) return glowCache.earth;
    var W = 1024, H = 512;
    var c = canvas2d(W, H);
    var g = c.getContext("2d");
    var sea = g.createLinearGradient(0, 0, 0, H);
    sea.addColorStop(0, "#0a2b52");
    sea.addColorStop(0.26, "#1d6bab");
    sea.addColorStop(0.5, "#35b2ea");
    sea.addColorStop(0.74, "#1d6bab");
    sea.addColorStop(1, "#0a2b52");
    g.fillStyle = sea;
    g.fillRect(0, 0, W, H);

    function rnd(seed) { var s = seed; return function () { s = (s * 16807) % 2147483647; return s / 2147483647; }; }
    /* 바다의 옅은 물결 */
    var wr = rnd(20261);
    for (var i = 0; i < 80; i++) {
      var wx = wr() * W, wy = wr() * H, ww = 40 + wr() * 170, wh = 8 + wr() * 24;
      var wg = g.createRadialGradient(wx, wy, 0, wx, wy, ww * 0.5);
      wg.addColorStop(0, "rgba(130,215,255,0.10)");
      wg.addColorStop(1, "rgba(130,215,255,0)");
      g.fillStyle = wg;
      g.beginPath(); g.ellipse(wx, wy, ww * 0.5, wh * 0.5, 0, 0, Math.PI * 2); g.fill();
    }

    /* 대륙 — 덩어리들을 겹쳤을 때 자연스러운 해안선이 된다 */
    function continent(cx, cy, rx, ry, seed, col) {
      var cr = rnd(seed);
      for (var k = 0; k < 34; k++) {
        var ang = cr() * Math.PI * 2, d = cr();
        var px = cx + Math.cos(ang) * rx * d;
        var py = cy + Math.sin(ang) * ry * d;
        var rad = (22 + cr() * 44) * (1 - d * 0.28);
        var lg = g.createRadialGradient(px, py, rad * 0.15, px, py, rad);
        lg.addColorStop(0, col[0]);
        lg.addColorStop(0.72, col[1]);
        lg.addColorStop(1, col[2]);
        g.fillStyle = lg;
        g.beginPath(); g.arc(px, py, rad, 0, Math.PI * 2); g.fill();
      }
    }
    var forest = ["rgba(86,158,92,0.99)", "rgba(64,128,72,0.82)", "rgba(30,74,50,0)"];
    var grass = ["rgba(146,168,94,0.97)", "rgba(118,136,74,0.76)", "rgba(74,92,48,0)"];
    var desert = ["rgba(206,180,116,0.96)", "rgba(170,146,90,0.7)", "rgba(124,104,60,0)"];
    continent(150, 168, 80, 62, 11, forest);   /* 북아메리카 */
    continent(196, 302, 42, 80, 22, forest);   /* 남아메리카 */
    continent(330, 86, 40, 26, 77, forest);    /* 그린란드 */
    continent(520, 246, 62, 76, 33, desert);   /* 아프리카 */
    continent(540, 152, 56, 38, 44, grass);    /* 유럽 */
    continent(700, 178, 124, 72, 55, grass);   /* 아시아 */
    continent(636, 262, 40, 38, 66, forest);   /* 인도 */
    continent(834, 330, 48, 34, 88, desert);   /* 호주 */
    continent(890, 226, 22, 24, 99, forest);   /* 동남아 */

    /* 극지 얼음 */
    var north = g.createLinearGradient(0, 0, 0, 52);
    north.addColorStop(0, "rgba(242,251,255,0.98)");
    north.addColorStop(1, "rgba(226,244,255,0)");
    g.fillStyle = north;
    g.fillRect(0, 0, W, 52);
    var south = g.createLinearGradient(0, H - 64, 0, H);
    south.addColorStop(0, "rgba(226,244,255,0)");
    south.addColorStop(1, "rgba(244,252,255,0.99)");
    g.fillStyle = south;
    g.fillRect(0, H - 64, W, 64);

    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.anisotropy = 2;
    glowCache.earth = t;
    return t;
  }

  /* ☁️ 구름 텍스처 — 지구 위를 천천히 흐르는 반투명 구름 */
  function cloudTexture() {
    if (glowCache.clouds) return glowCache.clouds;
    var c = canvas2d(1024, 512);
    var g = c.getContext("2d");
    var s = 7717;
    function rnd() { s = (s * 16807) % 2147483647; return s / 2147483647; }
    for (var i = 0; i < 190; i++) {
      var x = rnd() * 1024;
      var y = 36 + rnd() * 440;
      if (rnd() < 0.4) y = 60 + rnd() * 80 + (rnd() < 0.5 ? 250 : 0);
      var r = 12 + rnd() * 52;
      var cg = g.createRadialGradient(x, y, 0, x, y, r);
      cg.addColorStop(0, "rgba(255,255,255," + (0.30 + rnd() * 0.38).toFixed(2) + ")");
      cg.addColorStop(0.62, "rgba(255,255,255,0.14)");
      cg.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = cg;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    glowCache.clouds = t;
    return t;
  }

  /* 우주 번호 행성 텍스처 — 행성 원반 + 테두리 빛 + 숫자 */
  var nodeCache = {};
  function nodeTexture(num, color, gold) {
    var key = "n" + num + (gold ? "g" : "");
    if (nodeCache[key]) return nodeCache[key];
    var c = canvas2d(128, 128);
    var g = c.getContext("2d");
    var base = gold ? "#ffd66b" : color;
    var halo = g.createRadialGradient(64, 64, 20, 64, 64, 64);
    halo.addColorStop(0, gold ? "rgba(255,222,140,0.55)" : "rgba(160,220,255,0.28)");
    halo.addColorStop(0.6, gold ? "rgba(255,190,80,0.18)" : "rgba(120,190,255,0.10)");
    halo.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = halo;
    g.fillRect(0, 0, 128, 128);
    var grd = g.createRadialGradient(50, 46, 6, 64, 70, 40);
    grd.addColorStop(0, gold ? "#fff4cc" : "#ffffff");
    grd.addColorStop(0.35, base);
    grd.addColorStop(0.86, base);
    grd.addColorStop(1, "rgba(4,10,26,0.9)");
    g.fillStyle = grd;
    g.beginPath(); g.arc(64, 64, 38, 0, Math.PI * 2); g.fill();
    g.strokeStyle = gold ? "rgba(255,240,190,0.95)" : "rgba(190,235,255,0.8)";
    g.lineWidth = 3;
    g.beginPath(); g.arc(64, 64, 37, 0, Math.PI * 2); g.stroke();
    var darkText = gold || num <= 10 || num >= 41;
    if (!darkText) {
      g.lineWidth = 5;
      g.strokeStyle = "rgba(0,0,0,0.55)";
      g.font = "800 40px -apple-system, 'Noto Sans KR', sans-serif";
      g.textAlign = "center"; g.textBaseline = "middle";
      g.strokeText(String(num), 64, 66);
    }
    g.fillStyle = darkText ? "#2a1f00" : "#ffffff";
    g.font = "800 40px -apple-system, 'Noto Sans KR', sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(String(num), 64, 66);
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    nodeCache[key] = t;
    return t;
  }

  /* 별밭 Points */
  function starField(count, rMin, rMax, size, color, opacity) {
    var pos = [], col = [], c = new THREE.Color();
    for (var i = 0; i < count; i++) {
      var a = Math.random() * Math.PI * 2;
      var u = Math.random() * 2 - 1;
      var r = rMin + Math.random() * (rMax - rMin);
      var sq = Math.sqrt(1 - u * u);
      pos.push(Math.cos(a) * sq * r, u * r * 0.75 + 1.6, Math.sin(a) * sq * r);
      var pick = Math.random();
      c.set(pick < 0.12 ? 0xffe1a8 : (pick < 0.34 ? 0xa9d7ff : 0xffffff));
      c.multiplyScalar(0.7 + Math.random() * 0.5);
      col.push(c.r, c.g, c.b);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    var mat = new THREE.PointsMaterial({
      size: size, transparent: true, opacity: opacity == null ? 0.9 : opacity,
      vertexColors: true, depthWrite: false, sizeAttenuation: true,
      map: glowTexture("star", "rgba(255,255,255,0.95)", "rgba(255,255,255,0.55)"),
      alphaTest: 0.01, blending: THREE.AdditiveBlending
    });
    return new THREE.Points(geo, mat);
  }

  /* InstancedMesh 로 정적 소품을 한 번에 */
  function addInstanced(parent, geo, mat, items, opts) {
    opts = opts || {};
    var im = new THREE.InstancedMesh(geo, mat, items.length);
    var d = new THREE.Object3D();
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      d.position.set(it.x, it.y, it.z);
      d.rotation.set(it.rx || 0, it.ry || 0, it.rz || 0);
      var s = it.s == null ? 1 : it.s;
      d.scale.set(it.sx == null ? s : it.sx, it.sy == null ? s : it.sy, it.sz == null ? s : it.sz);
      d.updateMatrix();
      im.setMatrixAt(i, d.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = !!opts.castShadow;
    im.receiveShadow = opts.receiveShadow !== false;
    parent.add(im);
    return im;
  }

  /* ═══════════════ v15 🌀 프랙탈 우주 필드 ═══════════════
     같은 황금각(137.5°)·같은 φ(1.618) 배율의 모양이 세 층으로 겹친다.
       · macro — 은하 나선팔 3줄 (Points 1장)
       · mid   — 황금각 피보나치 소용돌이 3겹 (Points 1장)
       · lines — φ 배로 커지는 연속 소용돌이 3가닥 (LineSegments 1장)
       · rings — 45개 공 주변 자기유사 파문 고리 (InstancedMesh 1장)
     드로우콜은 4장만 쓴다. 〰️ 주파수와 ⚛️ 1:1 공명 두 무대가 같은 필드를 공유한다. */
  function fractalSpecFallback() {
    return {
      phi: 1.618033988749895, goldenAngleRad: 2.399963229728653, goldenAngleDeg: 137.50776405003785,
      scales: [1, 1.618033988749895, 2.618033988749895], microCount: 45,
      weights: { micro: 0.5, mid: 0.30901699437494745, macro: 0.19098300562505258 }
    };
  }

  function fractalField(scene, opts) {
    opts = opts || {};
    var spec = (CORE && CORE.fractalSpec) ? CORE.fractalSpec() : fractalSpecFallback();
    var phi = spec.phi, ga = spec.goldenAngleRad || spec.goldenAngleDeg * Math.PI / 180;
    var baseColor = new THREE.Color(opts.color || "#ffd66b");
    var group = new THREE.Group();
    group.name = "fractalField";
    scene.add(group);
    var spin = new THREE.Group();
    group.add(spin);

    /* ── macro: 은하 나선팔 3줄 ── 반지름 φ^0~φ^4, 팔 간격 120° */
    var macroCount = opts.macroCount || 1200;
    var mPos = [], mCol = [], c = new THREE.Color();
    var baseR = opts.macroRadius || 2.6;
    var macroY = opts.macroY == null ? -3.0 : opts.macroY;
    for (var i = 0; i < macroCount; i++) {
      var arm = i % 3;
      var t = i / macroCount;
      var r = baseR * Math.pow(phi, t * 4);
      var a = arm * (Math.PI * 2 / 3) + Math.log(r / baseR + 1) * 6.2;
      mPos.push(Math.cos(a) * r, macroY + Math.sin(t * Math.PI * 2 + arm) * 0.5, Math.sin(a) * r);
      c.copy(baseColor).multiplyScalar(0.3 + t * 0.62 + Math.random() * 0.25);
      mCol.push(c.r, c.g, c.b);
    }
    var macroGeo = new THREE.BufferGeometry();
    macroGeo.setAttribute("position", new THREE.Float32BufferAttribute(mPos, 3));
    macroGeo.setAttribute("color", new THREE.Float32BufferAttribute(mCol, 3));
    var macroMat = new THREE.PointsMaterial({
      size: opts.macroSize || 0.12, vertexColors: true, transparent: true, opacity: 0.92,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
      map: glowTexture("fractalmacro", "rgba(255,255,255,0.95)", "rgba(255,255,255,0.5)"), alphaTest: 0.01
    });
    var macro = new THREE.Points(macroGeo, macroMat);
    spin.add(macro);

    /* macro 나선팔을 선으로도 한 번 — 작은 점만으로는 은하 팔이 잘 안 읽힌다 */
    var mLinePos = [];
    var mSeg = opts.macroSegments || 90;
    for (var ma = 0; ma < 3; ma++) {
      var prevM = null;
      for (var ms = 0; ms <= mSeg; ms++) {
        var mt = ms / mSeg;
        var mr = baseR * Math.pow(phi, mt * 4);
        var mang = ma * (Math.PI * 2 / 3) + Math.log(mr / baseR + 1) * 6.2;
        var curM = [Math.cos(mang) * mr, macroY + Math.sin(mt * Math.PI * 2 + ma) * 0.5, Math.sin(mang) * mr];
        if (prevM) mLinePos.push(prevM[0], prevM[1], prevM[2], curM[0], curM[1], curM[2]);
        prevM = curM;
      }
    }
    var mLineGeo = new THREE.BufferGeometry();
    mLineGeo.setAttribute("position", new THREE.Float32BufferAttribute(mLinePos, 3));
    var mLineMat = new THREE.LineBasicMaterial({
      color: baseColor.clone(), transparent: true, opacity: 0.36, depthWrite: false, blending: THREE.AdditiveBlending
    });
    var macroLines = new THREE.LineSegments(mLineGeo, mLineMat);
    spin.add(macroLines);

    /* ── mid: 황금각 피보나치 소용돌이 3겹 ── 같은 모양을 φ 배로 키운 자기닮음 */
    var midPer = opts.midPer || 90;
    var midR = opts.midRadius || 1.5;
    var dPos = [], dCol = [];
    for (var L = 0; L < 3; L++) {
      var rr = midR * Math.pow(phi, L);
      for (var k = 0; k < midPer; k++) {
        var pt = (CORE && CORE.goldenSpiralPoint) ? CORE.goldenSpiralPoint(k, { count: midPer, radius: rr, phase: L * 1.15 }) : null;
        var px = pt ? pt.x : Math.cos(k * ga) * rr * Math.sqrt((k + 0.5) / midPer);
        var py = pt ? pt.y : Math.sin(k * ga) * rr * Math.sqrt((k + 0.5) / midPer);
        dPos.push(px, (opts.midY == null ? 0.2 : opts.midY) + py * 0.42, py * 0.28);
        c.copy(baseColor).multiplyScalar(0.45 + L * 0.2 + (k / midPer) * 0.35);
        dCol.push(c.r, c.g, c.b);
      }
    }
    var midGeo = new THREE.BufferGeometry();
    midGeo.setAttribute("position", new THREE.Float32BufferAttribute(dPos, 3));
    midGeo.setAttribute("color", new THREE.Float32BufferAttribute(dCol, 3));
    var midMat = new THREE.PointsMaterial({
      size: opts.midSize || 0.1, vertexColors: true, transparent: true, opacity: 0.96,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
      map: glowTexture("fractalmid", "rgba(255,255,255,0.95)", "rgba(180,230,255,0.45)"), alphaTest: 0.01
    });
    var mid = new THREE.Points(midGeo, midMat);
    spin.add(mid);

    /* ── lines: φ 배로 커지는 연속 황금 소용돌이 3가닥 ── */
    var linePos = [];
    var seg = opts.lineSegments || 78;
    for (var L2 = 0; L2 < 3; L2++) {
      var r0 = (opts.lineRadius || 1.0) * Math.pow(phi, L2);
      var prev = null;
      for (var s = 0; s <= seg; s++) {
        var tt = s / seg;
        var ang = tt * 6.2 + L2 * 1.15;
        var rad = r0 * Math.pow(phi, tt);
        var cur = [Math.cos(ang) * rad, (opts.midY == null ? 0.2 : opts.midY) + Math.sin(ang) * rad * 0.42, Math.sin(ang) * rad * 0.28];
        if (prev) { linePos.push(prev[0], prev[1], prev[2], cur[0], cur[1], cur[2]); }
        prev = cur;
      }
    }
    var lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(linePos, 3));
    var lineMat = new THREE.LineBasicMaterial({
      color: baseColor.clone(), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending
    });
    var lines = new THREE.LineSegments(lineGeo, lineMat);
    spin.add(lines);

    /* ── rings: 45개 공 주변 자기유사 파문 고리 (인스턴스 1장) ── */
    var ringCount = opts.ringCount || spec.microCount || 45;
    var ringGeo = new THREE.RingGeometry(0.78, 1.0, 26);
    var ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.42, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending
    });
    var rings = new THREE.InstancedMesh(ringGeo, ringMat, ringCount);
    rings.frustumCulled = false;
    var dummy = new THREE.Object3D();
    var tint = new THREE.Color();
    for (var ri = 0; ri < ringCount; ri++) {
      tint.copy(baseColor).multiplyScalar(0.5 + (ri % 3) * 0.22);
      if (rings.setColorAt) rings.setColorAt(ri, tint);
      dummy.position.set(0, -999, 0);
      dummy.scale.setScalar(0.001);
      dummy.updateMatrix();
      rings.setMatrixAt(ri, dummy.matrix);
    }
    if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
    group.add(rings);

    function setColor(hex) {
      baseColor.set(hex || "#ffd66b");
      macroMat.color.setHex(0xffffff);
      midMat.color.setHex(0xffffff);
      lineMat.color.copy(baseColor);
      mLineMat.color.copy(baseColor);
      ringMat.color.setHex(0xffffff);
      var col = new THREE.Color();
      for (var j = 0; j < ringCount; j++) {
        col.copy(baseColor).multiplyScalar(0.5 + (j % 3) * 0.22);
        if (rings.setColorAt) rings.setColorAt(j, col);
      }
      if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
    }

    /* posFn(i) 가 돌려주는 자리(공·노드)에 파문을 걸고, 없으면 황금 소용돌이 위에 둔다.
       고리 반지름은 층마다 φ 배 — 45개가 같은 모양으로 다른 크기다. */
    function update(dt, time, posFn, camera) {
      spin.rotation.y = time * 0.045;
      spin.rotation.x = Math.sin(time * 0.07) * 0.05;
      var diskR = opts.ringRadius || 4.6;
      for (var i2 = 0; i2 < ringCount; i2++) {
        var p = posFn ? posFn(i2) : null;
        var x, y, z, extraScale;
        if (p) {
          x = p.x; y = p.y; z = p.z; extraScale = p.scale || 1;
        } else {
          var sp = (CORE && CORE.goldenSpiralPoint) ? CORE.goldenSpiralPoint(i2, { count: ringCount, radius: diskR, phase: time * 0.05 }) : null;
          x = sp ? sp.x : Math.cos(i2 * ga) * diskR * Math.sqrt((i2 + 0.5) / ringCount);
          var sy = sp ? sp.y : Math.sin(i2 * ga) * diskR * Math.sqrt((i2 + 0.5) / ringCount);
          y = (opts.ringY == null ? -0.1 : opts.ringY) + sy * 0.42;
          z = sy * 0.26;
          extraScale = 1;
        }
        var tier = i2 % 3;
        var pulse = 0.5 + 0.5 * Math.sin(time * 2.1 + i2 * ga);
        var s2 = (opts.ringBase || 0.30) * Math.pow(phi, tier) * extraScale * (0.72 + 0.5 * pulse);
        dummy.position.set(x, y, z);
        if (camera) dummy.quaternion.copy(camera.quaternion);
        dummy.scale.set(s2, s2, 1);
        dummy.updateMatrix();
        rings.setMatrixAt(i2, dummy.matrix);
      }
      rings.instanceMatrix.needsUpdate = true;
      rings.material.opacity = 0.28 + 0.18 * Math.abs(Math.sin(time * 1.15));
      mLineMat.opacity = 0.26 + 0.1 * Math.abs(Math.sin(time * 0.5));
      macroMat.opacity = 0.82 + 0.14 * Math.abs(Math.sin(time * 0.6));
      midMat.opacity = 0.9 + 0.1 * Math.abs(Math.sin(time * 0.9));
    }

    return {
      group: group, macro: macro, mid: mid, lines: lines, rings: rings,
      spec: spec, update: update, setColor: setColor, ringCount: ringCount,
      calls: 5
    };
  }

  /* 2D 폴백의 프랙탈 — 같은 황금각·같은 φ 배율을 캔버스로 그린다 */
  function drawFractal2D(g, cx, cy, R, time, color, opts) {
    opts = opts || {};
    var spec = (CORE && CORE.fractalSpec) ? CORE.fractalSpec() : fractalSpecFallback();
    var phi = spec.phi, ga = spec.goldenAngleRad || spec.goldenAngleDeg * Math.PI / 180;
    g.save();
    g.translate(cx, cy);
    /* φ 배로 커지는 연속 소용돌이 3가닥 */
    for (var L = 0; L < 3; L++) {
      var base = R * Math.pow(phi, L - 1.1);
      var rot = time * 0.05 * (L % 2 ? -1 : 1) + L * 1.15;
      g.beginPath();
      for (var i = 0; i < 100; i++) {
        var tt = i / 99;
        var rad = base * Math.pow(phi, tt);
        var ang = rot + tt * 6.2;
        var x = Math.cos(ang) * rad, y = Math.sin(ang) * rad * 0.42;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.strokeStyle = hexRgba(color || "#ffd66b", (0.20 - L * 0.04).toFixed(3));
      g.lineWidth = L === 2 ? 1.5 : 1.0;
      g.stroke();
    }
    /* 45개 공 주변 자기유사 파문 — 황금각 소용돌이 위에 층마다 φ 배 고리 */
    var count = opts.count || 45;
    for (var k = 0; k < count; k++) {
      var q = (CORE && CORE.goldenSpiralPoint) ? CORE.goldenSpiralPoint(k, { count: count, radius: R * 0.95, phase: time * 0.04 }) : null;
      if (!q) break;
      var qx = q.x, qy = q.y * 0.42;
      var tier = k % 3;
      var pulse = 0.5 + 0.5 * Math.sin(time * 1.9 + k * ga);
      var rr = (2.0 + tier * 1.5) * (0.75 + pulse * 0.55);
      g.strokeStyle = hexRgba(color || "#ffd66b", (0.32 - tier * 0.07).toFixed(3));
      g.lineWidth = 0.8;
      g.beginPath(); g.arc(qx, qy, rr, 0, Math.PI * 2); g.stroke();
      g.fillStyle = hexRgba(color || "#ffd66b", 0.55);
      g.beginPath(); g.arc(qx, qy, 1.2, 0, Math.PI * 2); g.fill();
    }
    g.restore();
  }

  /* 한 손가락 회전 · 두 손가락 핀치 줌 · 휠 줌 */
  function attachOrbit(canvas, cam, updateCamera, opts) {
    opts = opts || {};
    var minD = opts.minDist || 4.6, maxD = opts.maxDist || 18;
    var minPhi = opts.minPhi == null ? 0.03 : opts.minPhi;
    var maxPhi = opts.maxPhi == null ? 1.15 : opts.maxPhi;
    var pointers = {}, drag = null, pinch = 0;
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", function (e) {
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pointers);
      if (ids.length === 1) drag = { x: e.clientX, y: e.clientY, theta: cam.theta, phi: cam.phi };
      if (ids.length === 2) pinch = Math.hypot(pointers[ids[0]].x - pointers[ids[1]].x, pointers[ids[0]].y - pointers[ids[1]].y);
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!pointers[e.pointerId]) return;
      pointers[e.pointerId].x = e.clientX; pointers[e.pointerId].y = e.clientY;
      var ids = Object.keys(pointers);
      if (ids.length >= 2) {
        var d = Math.hypot(pointers[ids[0]].x - pointers[ids[1]].x, pointers[ids[0]].y - pointers[ids[1]].y);
        if (pinch > 0) cam.dist = clamp(cam.dist * (pinch / Math.max(d, 1)), minD, maxD);
        pinch = d;
        updateCamera();
        return;
      }
      if (drag) {
        cam.theta = drag.theta - (e.clientX - drag.x) * 0.0075;
        cam.phi = clamp(drag.phi + (e.clientY - drag.y) * 0.0048, minPhi, maxPhi);
        updateCamera();
      }
    });
    function up(e) {
      delete pointers[e.pointerId];
      if (Object.keys(pointers).length === 0) { drag = null; pinch = 0; }
    }
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", function (e) {
      e.preventDefault();
      cam.dist = clamp(cam.dist + e.deltaY * 0.006, minD, maxD);
      updateCamera();
    }, { passive: false });
    return {
      isDragging: function () { return !!drag; },
      reset: function () { pointers = {}; drag = null; pinch = 0; }
    };
  }

  /* v6: 응가 전에는 번호를 말하지 않는 단계 문구 */
  function toadPhases() {
    if (CORE && CORE.TOAD_PHASES) return CORE.TOAD_PHASES;
    return [
      { id: "idle", dur: 0.92, msg: "🐸 천천히 두리번…" },
      { id: "look", dur: 0.74, msg: "🎯 공 하나를 노리는 중…" },
      { id: "tongue", dur: 0.82, msg: "👅 혀로 낚아챈다!" },
      { id: "retract", dur: 0.60, msg: "🌀 공을 감아온다…" },
      { id: "swallow", dur: 0.66, msg: "😮 꿀꺽! 과연 몇 번일까?" },
      { id: "strain", dur: 0.74, msg: "😤 으응… 힘주는 중!" },
      { id: "poop", dur: 0.86, msg: "💩 퐁!" }
    ];
  }

  /* 금빛·도자기 재질이 반짝이도록 작은 환경맵을 한 번만 굽는다 */
  function makeEnv(renderer) {
    try {
      var pmrem = new THREE.PMREMGenerator(renderer);
      var envScene = new THREE.Scene();
      var geo = new THREE.SphereGeometry(40, 24, 16);
      var colors = [];
      var pos = geo.attributes.position;
      var c = new THREE.Color();
      for (var i = 0; i < pos.count; i++) {
        var y = pos.getY(i) / 40;
        if (y > 0.15) c.setRGB(0.92, 0.78, 0.52).multiplyScalar(0.9 + y * 0.5);
        else if (y > -0.2) c.setRGB(0.22, 0.38, 0.30);
        else c.setRGB(0.06, 0.10, 0.09);
        colors.push(c.r, c.g, c.b);
      }
      geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
      envScene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
      var sun = new THREE.Mesh(new THREE.SphereGeometry(6, 12, 8), new THREE.MeshBasicMaterial({ color: 0xfff1c8 }));
      sun.position.set(12, 18, 14);
      envScene.add(sun);
      var cool = new THREE.Mesh(new THREE.SphereGeometry(4, 12, 8), new THREE.MeshBasicMaterial({ color: 0x5fd3a0 }));
      cool.position.set(-16, 6, -10);
      envScene.add(cool);
      var tex = pmrem.fromScene(envScene, 0.04).texture;
      pmrem.dispose();
      geo.dispose();
      return tex;
    } catch (e) { return null; }
  }

  function orbitPos(n, t, hz) {
    if (CORE && CORE.orbitPos) return CORE.orbitPos(n, t, hz);
    var a = n * 0.71 + t * (0.1 + (n % 7) * 0.02);
    var r = 3.2 + (n % 15) * 0.3;
    return { x: Math.cos(a) * r, y: Math.sin(t * 0.6 + n) * 0.6 + (n % 5) * 0.3 - 0.6, z: Math.sin(a) * r };
  }

  /* v16 🪐 행성 이름 라벨 — 작은 태양계의 천체를 한눈에 알아보게 */
  var labelCache = {};
  function labelTexture(key, text, color) {
    if (labelCache[key]) return labelCache[key];
    var c = canvas2d(320, 80), g = c.getContext("2d");
    g.clearRect(0, 0, 320, 80);
    /* 어두운 알약 배지 — 숫자 공 위에 놓여도 읽힌다 */
    g.beginPath();
    if (g.roundRect) g.roundRect(10, 14, 300, 52, 26); else g.rect(10, 14, 300, 52);
    g.fillStyle = "rgba(4,10,22,0.62)";
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = color || "#eaf6ff";
    g.globalAlpha = 0.55;
    g.stroke();
    g.globalAlpha = 1;
    g.font = "800 38px -apple-system, 'Segoe UI', 'Malgun Gothic', sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = color || "#eaf6ff";
    g.fillText(text, 160, 41);
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    labelCache[key] = t;
    return t;
  }

  return {
    detectWebGL: detectWebGL, rand: rand, clamp: clamp, ease: ease, easeOut: easeOut, lerp: lerp,
    canvas2d: canvas2d, ballTexture: ballTexture, glowTexture: glowTexture, nebulaTexture: nebulaTexture,
    earthTexture: earthTexture, cloudTexture: cloudTexture, labelTexture: labelTexture,
    nodeTexture: nodeTexture, starField: starField, addInstanced: addInstanced, attachOrbit: attachOrbit,
    fractalField: fractalField, drawFractal2D: drawFractal2D, fractalSpecFallback: fractalSpecFallback,
    toadPhases: toadPhases, orbitPos: orbitPos, makeEnv: makeEnv, hexRgba: hexRgba,
    ballColor: function (n) { return CORE ? CORE.ballColor(n) : "#ffd66b"; },
    ballTextColor: function (n) { return CORE ? CORE.ballTextColor(n) : "#3a2a00"; }
  };
})();

/* ═══════════════════════════════════════════════════════════════
   🐸 1. 황금 두꺼비 — 황금 연못 토이 디오라마
   ═══════════════════════════════════════════════════════════════ */
var ToadStage = (function () {
  var K = Lotto3DKit;
  var CORE = (typeof window !== "undefined" && window.LottoCore) ? window.LottoCore : null;
  var rand = K.rand, clamp = K.clamp, lerp = K.lerp;
  var BALL_N = 45;
  var PHASES = K.toadPhases();
  var PHASE_INDEX = {};
  for (var _p = 0; _p < PHASES.length; _p++) PHASE_INDEX[PHASES[_p].id] = _p;
  var TOAD_FALLBACK_CAPTIONS = {};
  for (var _c = 0; _c < PHASES.length; _c++) TOAD_FALLBACK_CAPTIONS[PHASES[_c].id] = PHASES[_c].msg;

  function speedValue(v) {
    if (v === "fast") return 1.7;
    if (v === "slow") return 1.0;
    var n = Number(v);
    return n > 0 ? n : 1.0;
  }

  /* 눈 깜빡임 — 4.2초에 한 번, 0.12초 동안만 부드럽게 감았다 뜬다(튐 없음) */
  function blinkAt(t) {
    var bt = (((t % 4.2) + 4.2) % 4.2) / 4.2;
    if (bt < 0.03) return 1 - Math.sin((bt / 0.03) * Math.PI) * 0.86;
    return 1;
  }

  /* ───────────── 3D ───────────── */
  function build3D(canvas, hook, state) {
    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.16;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    var scene = new THREE.Scene();
    scene.background = null;
    scene.fog = new THREE.FogExp2(0x08160f, 0.019);
    var envMap = K.makeEnv(renderer);
    if (envMap) { scene.environment = envMap; }

    var camera = new THREE.PerspectiveCamera(38, 1, 0.1, 220);
    var cam = { theta: 0.12, phi: 0.32, dist: 11.2, target: new THREE.Vector3(0.40, 1.06, 0.24) };

    /* ── 따뜻한 3점 조명 ── */
    scene.add(new THREE.HemisphereLight(0xcfe9ff, 0x2a2010, 0.62));
    var key = new THREE.DirectionalLight(0xfff0c8, 2.35);
    key.position.set(5.5, 9.5, 6.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -7; key.shadow.camera.right = 7;
    key.shadow.camera.top = 8; key.shadow.camera.bottom = -4;
    key.shadow.camera.near = 0.5; key.shadow.camera.far = 30;
    key.shadow.bias = -0.0018;
    key.shadow.radius = 3;
    scene.add(key);
    var rim = new THREE.PointLight(0x6ee7a8, 16, 22);
    rim.position.set(-6.4, 4.6, -5.2);
    scene.add(rim);
    var goldLight = new THREE.PointLight(0xffc266, 34, 20);
    goldLight.position.set(-2.8, 4.2, 5.2);
    scene.add(goldLight);
    var fill = new THREE.PointLight(0x9fd8ff, 13, 18);
    fill.position.set(5.4, 2.8, 6.4);
    scene.add(fill);
    var under = new THREE.PointLight(0x3fa7ff, 8, 14);
    under.position.set(3.4, 0.5, -4.0);
    scene.add(under);

    /* ── 별 · 먼 안개 ── */
    var stars = K.starField(420, 18, 52, 0.24, 0xffffff, 0.75);
    scene.add(stars);
    var skyGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: K.glowTexture("sky", "rgba(120,200,160,0.55)", "rgba(60,140,110,0.16)"),
      color: 0x9be8c0, transparent: true, opacity: 0.5, depthWrite: false
    }));
    skyGlow.scale.set(30, 22, 1);
    skyGlow.position.set(-4, 7, -16);
    scene.add(skyGlow);

    /* ── 디오라마 받침 ───────────────────────────────── */
    var diorama = new THREE.Group();
    scene.add(diorama);
    var stoneBase = new THREE.Mesh(
      new THREE.CylinderGeometry(5.15, 5.5, 0.95, 64, 1),
      new THREE.MeshStandardMaterial({ color: 0x243329, roughness: 0.95, metalness: 0.04 })
    );
    stoneBase.position.y = -0.5;
    stoneBase.receiveShadow = true;
    diorama.add(stoneBase);
    var goldRim = new THREE.Mesh(
      new THREE.TorusGeometry(5.16, 0.055, 8, 72),
      new THREE.MeshStandardMaterial({ color: 0xffcf5c, metalness: 0.95, roughness: 0.25, emissive: 0x2a1c00, emissiveIntensity: 0.5 })
    );
    goldRim.rotation.x = Math.PI / 2;
    goldRim.position.y = -0.04;
    diorama.add(goldRim);
    var grass = new THREE.Mesh(
      new THREE.CylinderGeometry(5.02, 5.16, 0.24, 64, 1),
      new THREE.MeshStandardMaterial({ color: 0x3d7444, roughness: 0.88, metalness: 0.02 })
    );
    grass.position.y = 0.02;
    grass.receiveShadow = true;
    diorama.add(grass);

    /* 연못 — 뒤쪽에 크게, 황금빛 물 */
    var pondX = 1.72, pondZ = -2.12, pondR = 2.05;
    var pondBed = new THREE.Mesh(
      new THREE.CircleGeometry(pondR, 48),
      new THREE.MeshStandardMaterial({ color: 0x123e38, roughness: 0.5, metalness: 0.3 })
    );
    pondBed.rotation.x = -Math.PI / 2;
    pondBed.position.set(pondX, 0.10, pondZ);
    pondBed.receiveShadow = true;
    diorama.add(pondBed);
    var water = new THREE.Mesh(
      new THREE.CircleGeometry(pondR, 48),
      new THREE.MeshPhysicalMaterial({
        color: 0x2f9c86, metalness: 0.35, roughness: 0.09, clearcoat: 1, clearcoatRoughness: 0.05,
        transparent: true, opacity: 0.9, envMapIntensity: 0.6
      })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.set(pondX, 0.145, pondZ);
    diorama.add(water);
    var pondRip = new THREE.Mesh(
      new THREE.TorusGeometry(pondR + 0.01, 0.10, 8, 56),
      new THREE.MeshStandardMaterial({ color: 0x8d9c7a, roughness: 0.8, metalness: 0.15 })
    );
    pondRip.rotation.x = Math.PI / 2;
    pondRip.position.set(pondX, 0.16, pondZ);
    diorama.add(pondRip);

    /* 연못 물결 링 3개 */
    var ripples = [];
    for (var rp = 0; rp < 3; rp++) {
      var rip = new THREE.Mesh(
        new THREE.RingGeometry(0.86, 0.94, 40),
        new THREE.MeshBasicMaterial({ color: 0xcff6e6, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false })
      );
      rip.rotation.x = -Math.PI / 2;
      rip.position.set(pondX, 0.152, pondZ);
      rip.userData.ph = rp / 3;
      diorama.add(rip);
      ripples.push(rip);
    }

    /* 연꽃잎(초록) — InstancedMesh */
    var leafGeo = new THREE.CircleGeometry(0.46, 20, 0.35, 5.5);
    var leafMat = new THREE.MeshStandardMaterial({ color: 0x3f8c4c, roughness: 0.55, metalness: 0.06, side: THREE.DoubleSide });
    var leaves = [];
    for (var lf = 0; lf < 11; lf++) {
      var la = (lf / 11) * Math.PI * 2 + rand(-0.2, 0.2);
      var lr = pondR * (0.28 + Math.random() * 0.62);
      leaves.push({
        x: pondX + Math.cos(la) * lr, y: 0.165, z: pondZ + Math.sin(la) * lr,
        rx: -Math.PI / 2 + rand(-0.06, 0.06), ry: 0, rz: la + Math.PI,
        s: rand(0.7, 1.25)
      });
    }
    K.addInstanced(diorama, leafGeo, leafMat, leaves, { receiveShadow: true });

    /* 분홍 연꽃 — 꽃잎 InstancedMesh 2색 */
    var petalGeo = new THREE.SphereGeometry(0.15, 8, 6);
    var petalOuter = [], petalInner = [], lotusCorePos = [];
    for (var lo = 0; lo < 5; lo++) {
      var oa = (lo / 5) * Math.PI * 2 + 0.6;
      var orr = pondR * (0.32 + (lo % 3) * 0.24);
      var cx = pondX + Math.cos(oa) * orr, cz = pondZ + Math.sin(oa) * orr;
      lotusCorePos.push({ x: cx, y: 0.30, z: cz });
      for (var pe = 0; pe < 9; pe++) {
        var pa = (pe / 9) * Math.PI * 2 + lo;
        var inner = pe % 3 === 0;
        (inner ? petalInner : petalOuter).push({
          x: cx + Math.cos(pa) * (inner ? 0.07 : 0.17),
          y: 0.28 + (inner ? 0.10 : 0.04),
          z: cz + Math.sin(pa) * (inner ? 0.07 : 0.17),
          rx: Math.cos(pa) * 0.5, ry: pa, rz: -0.7,
          sx: 0.8, sy: 1.5, sz: 0.5
        });
      }
    }
    K.addInstanced(diorama, petalGeo, new THREE.MeshStandardMaterial({ color: 0xffb3cf, roughness: 0.42, metalness: 0.05 }), petalOuter);
    K.addInstanced(diorama, petalGeo, new THREE.MeshStandardMaterial({ color: 0xff7fae, roughness: 0.38, metalness: 0.08 }), petalInner);
    K.addInstanced(diorama, new THREE.SphereGeometry(0.07, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0xffd96b, metalness: 0.7, roughness: 0.3, emissive: 0x6b4300, emissiveIntensity: 0.5 }),
      lotusCorePos);

    /* 황금 동전 — InstancedMesh */
    var coinGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.035, 14);
    var coinMat = new THREE.MeshStandardMaterial({ color: 0xffd059, metalness: 0.95, roughness: 0.22, emissive: 0x3d2600, emissiveIntensity: 0.45 });
    var coins = [];
    for (var co = 0; co < 46; co++) {
      var ca = Math.random() * Math.PI * 2;
      var cr = rand(0.9, 4.4);
      var cxp = Math.cos(ca) * cr, czp = Math.sin(ca) * cr;
      /* 연못 안에는 얕게 가라앉힌다 */
      var inPond = Math.hypot(cxp - pondX, czp - pondZ) < pondR - 0.2;
      coins.push({
        x: cxp, y: inPond ? 0.11 : 0.15 + Math.random() * 0.03, z: czp,
        rx: rand(-0.1, 0.1), ry: Math.random() * Math.PI, rz: rand(-0.1, 0.1), s: rand(0.8, 1.2)
      });
    }
    K.addInstanced(diorama, coinGeo, coinMat, coins, { castShadow: false });

    /* 바위 — InstancedMesh */
    var rockGeo = new THREE.DodecahedronGeometry(0.36, 0);
    var rockMat = new THREE.MeshStandardMaterial({ color: 0x6c7268, roughness: 0.92, metalness: 0.08 });
    var rocks = [];
    for (var ro = 0; ro < 16; ro++) {
      var ra = (ro / 16) * Math.PI * 2 + rand(-0.12, 0.12);
      var rr2 = ro % 3 === 0 ? pondR + 0.16 : rand(3.6, 4.7);
      rocks.push({
        x: Math.cos(ra) * rr2, y: 0.18, z: Math.sin(ra) * rr2,
        rx: rand(0, 1), ry: rand(0, 3), rz: rand(0, 1),
        sx: rand(0.7, 1.5), sy: rand(0.5, 1.0), sz: rand(0.7, 1.5)
      });
    }
    rocks.push({ x: pondX + 1.2, y: 0.16, z: pondZ + 1.1, sx: 1.2, sy: 0.6, sz: 1.0 });
    K.addInstanced(diorama, rockGeo, rockMat, rocks, { castShadow: true });

    /* 갈대·풀 — InstancedMesh */
    var reedGeo = new THREE.ConeGeometry(0.045, 1.0, 4);
    var reeds = [];
    for (var rd = 0; rd < 140; rd++) {
      var da = Math.random() * Math.PI * 2;
      var dr = rand(2.35, 4.95);
      reeds.push({
        x: Math.cos(da) * dr, y: 0.55, z: Math.sin(da) * dr,
        rx: rand(-0.16, 0.16), ry: Math.random() * 3, rz: rand(-0.2, 0.2),
        sx: rand(0.7, 1.3), sy: rand(0.6, 1.4), sz: rand(0.7, 1.3)
      });
    }
    K.addInstanced(diorama, reedGeo, new THREE.MeshStandardMaterial({ color: 0x4f9455, roughness: 0.8 }), reeds);

    /* 작은 들꽃 — 노랑·분홍 점박이 */
    var flowerGeo = new THREE.SphereGeometry(0.055, 6, 5);
    var flowersY = [], flowersP = [];
    for (var fw = 0; fw < 70; fw++) {
      var fa = Math.random() * Math.PI * 2;
      var fr = rand(1.15, 4.85);
      var fx = Math.cos(fa) * fr, fz = Math.sin(fa) * fr;
      if (Math.hypot(fx - pondX, fz - pondZ) < pondR + 0.08) continue;
      (fw % 3 === 0 ? flowersP : flowersY).push({ x: fx, y: 0.20, z: fz, s: rand(0.7, 1.3) });
    }
    K.addInstanced(diorama, flowerGeo, new THREE.MeshStandardMaterial({ color: 0xffe08a, emissive: 0x3a2a00, emissiveIntensity: 0.4, roughness: 0.6 }), flowersY);
    K.addInstanced(diorama, flowerGeo, new THREE.MeshStandardMaterial({ color: 0xffa8c8, emissive: 0x3a0018, emissiveIntensity: 0.4, roughness: 0.6 }), flowersP);

    /* 돌길 — 두꺼비에서 배출 접시까지 */
    var stepGeo = new THREE.CylinderGeometry(0.30, 0.34, 0.06, 7);
    var stepMat = new THREE.MeshStandardMaterial({ color: 0x8b8b7a, roughness: 0.9 });
    var pathSteps = [];
    for (var ps = 0; ps < 5; ps++) {
      pathSteps.push({ x: 1.15 + ps * 0.36, y: 0.20, z: 1.12 + ps * 0.18, ry: ps * 0.7, s: rand(0.8, 1.1) });
    }
    K.addInstanced(diorama, stepGeo, stepMat, pathSteps, { receiveShadow: true });

    /* 석등(작은 등불) 3기 — 따뜻한 PointLight 2개 + 발광 코어 */
    var lanternPositions = [
      { x: -3.85, y: 0, z: 1.9, light: true },
      { x: 3.55, y: 0, z: -1.5, light: false },
      { x: 0.1, y: 0, z: -3.9, light: true }
    ];
    var lanternLights = [];
    var lanternFlames = [];
    for (var ln = 0; ln < lanternPositions.length; ln++) {
      var lp = lanternPositions[ln];
      var lg = new THREE.Group();
      lg.position.set(lp.x, 0.16, lp.z);
      var foot = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.36, 0.16, 8), rockMat);
      foot.position.y = 0.08; foot.castShadow = true; lg.add(foot);
      var post = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.13, 0.72, 8), rockMat);
      post.position.y = 0.5; lg.add(post);
      var box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.36, 0.42), new THREE.MeshStandardMaterial({
        color: 0xffcf7a, emissive: 0xff9b32, emissiveIntensity: 1.5, roughness: 0.4, transparent: true, opacity: 0.96
      }));
      box.position.y = 0.98; lg.add(box);
      lanternFlames.push(box);
      var roof = new THREE.Mesh(new THREE.ConeGeometry(0.40, 0.28, 4), rockMat);
      roof.position.y = 1.30; roof.rotation.y = Math.PI / 4; roof.castShadow = true; lg.add(roof);
      var halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: K.glowTexture("lantern", "rgba(255,220,150,0.85)", "rgba(255,150,60,0.25)"),
        color: 0xffc07a, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending
      }));
      halo.scale.set(1.5, 1.5, 1);
      halo.position.y = 0.98;
      lg.add(halo);
      if (lp.light) {
        var pl = new THREE.PointLight(0xffa94d, 9, 5.2);
        pl.position.y = 1.0;
        lg.add(pl);
        lanternLights.push(pl);
      }
      diorama.add(lg);
    }

    /* 반딧불 */
    var fireflies = K.starField(110, 3.2, 5.4, 0.13, 0xffe9a8, 0.9);
    fireflies.material.blending = THREE.AdditiveBlending;
    fireflies.position.y = 0.7;
    diorama.add(fireflies);

    /* ── 유리 항아리(공 45개) ── */
    var jarGroup = new THREE.Group();
    jarGroup.position.set(-2.28, 0.16, 0.98);
    jarGroup.scale.setScalar(0.9);
    diorama.add(jarGroup);
    var glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xd6f2ff, transparent: true, opacity: 0.17, roughness: 0.06, metalness: 0.0,
      clearcoat: 1.0, clearcoatRoughness: 0.06, side: THREE.DoubleSide, depthWrite: false
    });
    var jarGlass = new THREE.Mesh(new THREE.CylinderGeometry(1.32, 1.32, 2.95, 48, 1, true), glassMat);
    jarGlass.position.y = 1.62;
    jarGroup.add(jarGlass);
    var jarGold = new THREE.MeshStandardMaterial({ color: 0xffcf5c, roughness: 0.26, metalness: 0.94, emissive: 0x3a2400, emissiveIntensity: 0.5 });
    var jarTop = new THREE.Mesh(new THREE.TorusGeometry(1.32, 0.075, 10, 56), jarGold);
    jarTop.rotation.x = Math.PI / 2; jarTop.position.y = 3.10; jarTop.castShadow = true; jarGroup.add(jarTop);
    var jarBot = new THREE.Mesh(new THREE.TorusGeometry(1.32, 0.06, 10, 56), jarGold);
    jarBot.rotation.x = Math.PI / 2; jarBot.position.y = 0.16; jarGroup.add(jarBot);
    var jarBase = new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.52, 0.18, 48), new THREE.MeshStandardMaterial({ color: 0x6a5a2c, roughness: 0.5, metalness: 0.5, emissive: 0x201400, emissiveIntensity: 0.3 }));
    jarBase.position.y = 0.07; jarBase.receiveShadow = true; jarGroup.add(jarBase);
    var jarGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: K.glowTexture("jarglow", "rgba(255,230,170,0.6)", "rgba(255,180,80,0.16)"),
      color: 0xffd489, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    jarGlow.scale.set(4.4, 5.2, 1);
    jarGlow.position.y = 1.7;
    jarGroup.add(jarGlow);
    /* 항아리 바닥을 밝게 — 검은 구멍처럼 보이지 않게 */
    var jarFloor = new THREE.Mesh(new THREE.CircleGeometry(1.16, 40), new THREE.MeshStandardMaterial({ color: 0xb08a3c, metalness: 0.6, roughness: 0.4, emissive: 0x2a1c05, emissiveIntensity: 0.4 }));
    jarFloor.rotation.x = -Math.PI / 2;
    jarFloor.position.y = 0.21;
    jarGroup.add(jarFloor);
    for (var hl = 0; hl < 3; hl++) {
      var strip = new THREE.Mesh(
        new THREE.CylinderGeometry(1.325, 1.325, 2.6, 4, 1, true, hl * 2.1, 0.10),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.06, side: THREE.DoubleSide, depthWrite: false })
      );
      strip.position.y = 1.62;
      jarGroup.add(strip);
    }

    /* 공 45개 — 스프라이트라서 숫자가 늘 정면을 향한다 */
    var ballMeshes = [];
    var ballPhysics = [];
    function resetBall(mesh) {
      /* 아래층부터 차곡차곡 — 항아리가 공으로 덮히게 */
      var layer = Math.floor(Math.random() * 4);
      var maxR = 0.80 * (1 - layer * 0.17);
      var ang = Math.random() * Math.PI * 2;
      var rad = maxR * Math.sqrt(Math.random());
      mesh.position.set(Math.cos(ang) * rad, 0.54 + layer * 0.58 + Math.random() * 0.16, Math.sin(ang) * rad);
      mesh.scale.set(0.54, 0.54, 1);
      mesh.visible = true;
    }
    function makeBallSprite(num) {
      var col = K.ballColor(num);
      var mat = new THREE.SpriteMaterial({
        map: K.ballTexture(num, col), transparent: true, alphaTest: 0.35,
        depthWrite: true, depthTest: true
      });
      var sp = new THREE.Sprite(mat);
      sp.scale.set(0.54, 0.54, 1);
      return sp;
    }
    for (var b = 1; b <= BALL_N; b++) {
      var mesh = makeBallSprite(b);
      resetBall(mesh);
      jarGroup.add(mesh);
      ballMeshes.push(mesh);
      ballPhysics.push({
        v: new THREE.Vector3((Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.4),
        spin: new THREE.Vector3(Math.random(), Math.random(), Math.random()).multiplyScalar(1.8)
      });
    }

    /* ── 황금 두꺼비 대왕(재물 두꺼비) — v6 리모델링 ──
       묵직한 덩치·눈썹 능선·금테 눈·턱밑 금빛 주머니·다부진 다리·보석 왕관·
       엽전 메달·여의주·바닥 황금 오라. 반복되는 소품은 인스턴싱으로 묶어
       드로우콜 예산(160 이하) 안에서 웅장하게 만든다. */
    var goldToy = () => new THREE.MeshPhysicalMaterial({
      color: 0xe8a419, metalness: 0.88, roughness: 0.24, clearcoat: 0.85, clearcoatRoughness: 0.12,
      emissive: 0x2a1600, emissiveIntensity: 0.26, envMapIntensity: 1.25
    });
    var goldCream = () => new THREE.MeshPhysicalMaterial({
      color: 0xffe7a4, metalness: 0.62, roughness: 0.28, clearcoat: 0.9, clearcoatRoughness: 0.14,
      emissive: 0x332000, emissiveIntensity: 0.22, envMapIntensity: 1.2
    });
    var goldDeep = () => new THREE.MeshStandardMaterial({ color: 0xb87d16, metalness: 0.95, roughness: 0.26, envMapIntensity: 1.4 });
    var gemStone = (color, glow) => new THREE.MeshPhysicalMaterial({
      color: color, emissive: glow, emissiveIntensity: 1.15, metalness: 0.25, roughness: 0.06,
      clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.8
    });

    var toad = new THREE.Group();
    toad.position.set(0.72, 0.16, 0.95);
    toad.rotation.y = -0.34;
    toad.scale.setScalar(0.96);
    diorama.add(toad);

    /* 앉은 자리 — 이끼 낀 바위 + 연꽃잎 */
    var seat = new THREE.Mesh(new THREE.SphereGeometry(1.28, 26, 14), new THREE.MeshStandardMaterial({ color: 0x2f6b3c, roughness: 0.72, metalness: 0.05 }));
    seat.scale.set(1.15, 0.24, 1.05);
    seat.position.set(0.72, 0.10, 0.95);
    seat.receiveShadow = true;
    diorama.add(seat);
    var seatLeaf = new THREE.Mesh(new THREE.CircleGeometry(1.32, 26, 0.2, 5.7), new THREE.MeshStandardMaterial({ color: 0x4fa05a, roughness: 0.5, side: THREE.DoubleSide }));
    seatLeaf.rotation.x = -Math.PI / 2;
    seatLeaf.position.set(0.72, 0.17, 0.95);
    diorama.add(seatLeaf);

    /* 두꺼비 발밑 접지 그림자 — 그림자맵이 약해도 묵직하게 보이게 */
    var contact = new THREE.Mesh(
      new THREE.PlaneGeometry(3.1, 2.5),
      new THREE.MeshBasicMaterial({
        map: K.glowTexture("contact", "rgba(0,0,0,0.62)", "rgba(0,0,0,0.3)"),
        transparent: true, opacity: 0.55, depthWrite: false
      })
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.set(0.72, 0.19, 0.95);
    diorama.add(contact);
    contact.scale.set(1.15, 1.15, 1);

    var matGold = goldToy(), matCream = goldCream(), matDeep = goldDeep();
    var matRuby = gemStone(0xff2f57, 0x7a0016), matEmerald = gemStone(0x38f0a0, 0x00603a), matSapphire = gemStone(0x4fc3ff, 0x003a66);

    /* 1) 몸통 — 넓은 어깨와 낮게 깔린 배 (v12: 더 통통하고 묵직한 풍채) */
    var torso = new THREE.Mesh(new THREE.SphereGeometry(1.0, 34, 24), matGold);
    torso.scale.set(1.36, 1.00, 1.16);
    torso.position.y = 1.01;
    torso.castShadow = true;
    toad.add(torso);
    var belly = new THREE.Mesh(new THREE.SphereGeometry(0.80, 28, 20), matCream);
    belly.scale.set(1.08, 0.82, 0.62);
    belly.position.set(0, 0.75, 0.59);
    toad.add(belly);
    var chest = new THREE.Mesh(new THREE.SphereGeometry(0.46, 20, 14), matCream);
    chest.scale.set(1.14, 0.86, 0.56);
    chest.position.set(0, 1.28, 0.60);
    toad.add(chest);

    /* 2) 앉은 허벅지 — 뒤쪽 살집이 두툼하게 퍼져 묵직하다 */
    var haunchGeo = new THREE.SphereGeometry(0.62, 20, 14);
    var haunchL = new THREE.Mesh(haunchGeo, matGold);
    haunchL.scale.set(1.06, 0.92, 1.14); haunchL.position.set(-0.95, 0.61, -0.24); haunchL.castShadow = true;
    toad.add(haunchL);
    var haunchR = haunchL.clone(); haunchR.position.x = 0.95; toad.add(haunchR);

    /* 3) 머리 — 넓고 납작한 두꺼비머리, 눈은 눈두덩 위에 얹힌다 */
    var headGroup = new THREE.Group();
    headGroup.position.set(0, 1.66, 0.34);
    toad.add(headGroup);
    var head = new THREE.Mesh(new THREE.SphereGeometry(0.72, 32, 22), matGold);
    head.scale.set(1.26, 0.90, 1.10);
    head.castShadow = true;
    headGroup.add(head);
    /* v12: 복스러운 불목 — 입가 양 옆이 동글게 부푼다 */
    for (var chs = -1; chs <= 1; chs += 2) {
      var cheek = new THREE.Mesh(new THREE.SphereGeometry(0.24, 18, 14), matGold);
      cheek.scale.set(1.0, 0.78, 0.9);
      cheek.position.set(chs * 0.44, -0.14, 0.46);
      headGroup.add(cheek);
    }
    /* 눈두덩이 툭 솟은 두꺼비 눈 — 흰자·금테·홍채·가로 동공 */
    var eyeRimMat = matGold;
    var eyes = [];
    for (var es = -1; es <= 1; es += 2) {
      var eye = new THREE.Mesh(new THREE.SphereGeometry(0.30, 22, 16), new THREE.MeshPhysicalMaterial({
        color: 0xfffdf0, roughness: 0.14, metalness: 0.06, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.2
      }));
      eye.position.set(es * 0.40, 0.44, 0.20);
      headGroup.add(eye);
      var iris = new THREE.Mesh(new THREE.SphereGeometry(0.21, 18, 14), new THREE.MeshStandardMaterial({
        color: 0xffa30c, roughness: 0.16, metalness: 0.5, emissive: 0x6a3000, emissiveIntensity: 0.8
      }));
      iris.scale.set(1, 1, 0.45);
      iris.position.set(es * 0.40, 0.44, 0.44);
      headGroup.add(iris);
      var pupil = new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 12), new THREE.MeshStandardMaterial({ color: 0x0b0700, roughness: 0.12 }));
      pupil.scale.set(1.45, 0.72, 0.5);
      pupil.position.set(es * 0.40, 0.44, 0.50);
      headGroup.add(pupil);
      var glint = new THREE.Mesh(new THREE.SphereGeometry(0.046, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      glint.position.set(es * 0.40 - 0.06, 0.51, 0.56);
      headGroup.add(glint);
      eyes.push({ side: es, eye: eye, iris: iris, pupil: pupil, glint: glint, x: es * 0.40 });
    }
    /* 금테 눈 — 눈두덩 둘레를 감싸는 황금 링(인스턴싱 1콜) */
    K.addInstanced(headGroup, new THREE.TorusGeometry(0.305, 0.048, 8, 26), eyeRimMat, [
      { x: -0.40, y: 0.44, z: 0.30, rx: -0.12, ry: 0, rz: 0, s: 1 },
      { x: 0.40, y: 0.44, z: 0.30, rx: -0.12, ry: 0, rz: 0, s: 1 }
    ]);
    /* 눈썹 능선 — 눈 뒤쪽에서 치켜올라가는 카리스마 눈매 */
    var browL = new THREE.Mesh(new THREE.SphereGeometry(0.32, 18, 12), matGold);
    browL.scale.set(1.25, 0.40, 0.78); browL.position.set(-0.36, 0.66, -0.02); browL.rotation.set(0.06, 0.10, -0.24);
    headGroup.add(browL);
    var browR = new THREE.Mesh(new THREE.SphereGeometry(0.32, 18, 12), matGold);
    browR.scale.set(1.25, 0.40, 0.78); browR.position.set(0.36, 0.66, -0.02); browR.rotation.set(0.06, -0.10, 0.24);
    headGroup.add(browR);

    /* 4) 입 — 넓게 벌어진 두꺼비 입 + 목구멍 + 턱밑 금빛 주머니 */
    var mouth = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.045, 8, 34, Math.PI * 0.94), new THREE.MeshStandardMaterial({ color: 0x3f2200, roughness: 0.45, metalness: 0.45 }));
    mouth.position.set(0, -0.20, 0.70);
    mouth.rotation.set(-0.16, 0, Math.PI + Math.PI * 0.03);
    headGroup.add(mouth);
    var throat = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), new THREE.MeshStandardMaterial({ color: 0x6d1414, roughness: 0.65 }));
    throat.position.set(0, -0.30, 0.62);
    throat.scale.set(0.9, 0.12, 0.3);
    throat.visible = false;
    headGroup.add(throat);
    var pouch = new THREE.Mesh(new THREE.SphereGeometry(0.40, 24, 16), matCream);
    pouch.scale.set(1.14, 0.78, 0.98);
    pouch.position.set(0, -0.52, 0.28);
    pouch.castShadow = true;
    headGroup.add(pouch);
    var nostrilGeo = new THREE.SphereGeometry(0.034, 8, 8);
    var nostrilMat = new THREE.MeshStandardMaterial({ color: 0x4a2a00 });
    var n1 = new THREE.Mesh(nostrilGeo, nostrilMat); n1.position.set(-0.13, 0.06, 0.74); headGroup.add(n1);
    var n2 = n1.clone(); n2.position.x = 0.13; headGroup.add(n2);

    /* 5) 다리 — 앞다리 2 · 뒷다리 2 (넓은 물갈퀴 발) */
    function makeLeg(x, z, scale, front) {
      var g = new THREE.Group();
      var thigh = new THREE.Mesh(new THREE.SphereGeometry(front ? 0.30 : 0.40, 18, 14), matGold);
      thigh.scale.set(1.0, 0.78, front ? 1.20 : 1.45);
      thigh.position.set(0, front ? 0.32 : 0.44, 0);
      thigh.castShadow = true;
      g.add(thigh);
      var shin = new THREE.Mesh(new THREE.SphereGeometry(front ? 0.185 : 0.22, 14, 10), matGold);
      shin.scale.set(1.0, 1.05, 1.15);
      shin.position.set(0, front ? 0.14 : 0.20, 0.26);
      g.add(shin);
      var foot = new THREE.Mesh(new THREE.SphereGeometry(front ? 0.26 : 0.30, 16, 10), matGold);
      foot.scale.set(1.45, 0.30, 1.85);
      foot.position.set(0, 0.03, 0.42);
      g.add(foot);
      g.position.set(x, 0.02, z);
      g.scale.setScalar(scale);
      return g;
    }
    var legFL = makeLeg(-0.67, 0.75, 0.99, true); toad.add(legFL);
    var legFR = makeLeg(0.67, 0.75, 0.99, true); toad.add(legFR);
    var legBL = makeLeg(-1.07, -0.22, 1.23, false); toad.add(legBL);
    var legBR = makeLeg(1.07, -0.22, 1.23, false); toad.add(legBR);

    /* 7) 등 혹 — 황금 구슬 (인스턴싱 1콜) */
    var wartItems = [
      [-0.54, 1.56, -0.34], [0.46, 1.52, -0.40], [0, 1.70, -0.22],
      [-0.78, 1.20, -0.34], [0.72, 1.18, -0.30], [0.12, 1.80, -0.08]
    ].map(function (p, i) { return { x: p[0], y: p[1], z: p[2], s: i % 2 ? 0.88 : 1.05 }; });
    K.addInstanced(toad, new THREE.SphereGeometry(0.115, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xe6ac2c, roughness: 0.28, metalness: 0.9, envMapIntensity: 1.5 }), wartItems, { castShadow: true });

    /* 9) 왕관 — 두 겹 금테 + 뾰족 장식 5개(인스턴싱) + 보석 4개 */
    var crown = new THREE.Group();
    var crownBand = new THREE.Mesh(new THREE.CylinderGeometry(0.40, 0.44, 0.22, 26, 1, true), matDeep);
    crownBand.position.y = 0.0;
    crown.add(crownBand);
    var crownRing = new THREE.Mesh(new THREE.TorusGeometry(0.415, 0.055, 10, 30), jarGold);
    crownRing.rotation.x = Math.PI / 2;
    crownRing.position.y = 0.11;
    crown.add(crownRing);
    var crownBase = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.05, 10, 30), jarGold);
    crownBase.rotation.x = Math.PI / 2;
    crownBase.position.y = -0.10;
    crown.add(crownBase);
    var crownSpikes = [];
    for (var ck = 0; ck < 5; ck++) {
      var cka = (ck / 5) * Math.PI * 2 + Math.PI / 2;
      crownSpikes.push({
        x: Math.cos(cka) * 0.37, y: 0.34, z: Math.sin(cka) * 0.37,
        rx: Math.sin(cka) * 0.26, rz: -Math.cos(cka) * 0.26, s: ck % 2 ? 0.9 : 1.2
      });
    }
    K.addInstanced(crown, new THREE.ConeGeometry(0.095, 0.42, 6), jarGold, crownSpikes, { castShadow: true });
    var crownGems = [
      { mat: matRuby, x: 0, y: 0.10, z: 0.44, s: 1.7 },        /* 정면 루비 */
      { mat: matEmerald, x: -0.36, y: 0.06, z: 0.16, s: 1.0 },  /* 좌 에메랄드 */
      { mat: matEmerald, x: 0.36, y: 0.06, z: 0.16, s: 1.0 },   /* 우 에메랄드 */
      { mat: matSapphire, x: 0, y: 0.06, z: -0.42, s: 0.95 }    /* 뒤 사파이어 */
    ];
    for (var cg = 0; cg < crownGems.length; cg++) {
      var cgs = crownGems[cg];
      var gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.075, 0), cgs.mat);
      gem.position.set(cgs.x, cgs.y, cgs.z);
      gem.scale.setScalar(cgs.s);
      crown.add(gem);
    }
    crown.position.set(0, 0.52, 0.06);
    crown.rotation.set(-0.12, 0.4, 0);
    headGroup.add(crown);

    /* 9) 가슴 엽전 메달 + 앞발 사이 여의주 */
    var medal = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.035, 20), jarGold);
    medal.rotation.x = Math.PI / 2;
    medal.position.set(0, 1.02, 0.86);
    toad.add(medal);
    var medalRing = new THREE.Mesh(new THREE.TorusGeometry(0.185, 0.02, 8, 24), matGold);
    medalRing.position.set(0, 1.02, 0.88);
    toad.add(medalRing);
    var pearl = new THREE.Mesh(new THREE.SphereGeometry(0.19, 20, 14), new THREE.MeshPhysicalMaterial({
      color: 0xfff6d0, emissive: 0xffcf6b, emissiveIntensity: 0.9, metalness: 0.2, roughness: 0.05,
      clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.6
    }));
    pearl.position.set(0.04, 0.28, 1.02);
    toad.add(pearl);
    var pearlGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: K.glowTexture("pearl", "rgba(255,244,200,0.92)", "rgba(255,190,80,0.24)"),
      color: 0xffe2a0, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    pearlGlow.scale.set(0.95, 0.95, 1);
    pearlGlow.position.copy(pearl.position);
    toad.add(pearlGlow);

    /* 10) 바밑 황금 오라 — 천천히 숨쉬는 금빛 띠 */
    var auraRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.58, 0.07, 8, 64),
      new THREE.MeshBasicMaterial({ color: 0xffd070, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    auraRing.rotation.x = Math.PI / 2;
    auraRing.position.set(0.72, 0.205, 0.95);
    diorama.add(auraRing);
    var auraGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: K.glowTexture("aura", "rgba(255,212,124,0.55)", "rgba(255,170,60,0.08)"),
      color: 0xffd08a, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    auraGlow.scale.set(4.6, 3.2, 1);
    auraGlow.position.set(0.72, 0.28, 0.95);
    diorama.add(auraGlow);

    /* ═══ v13: 직전 회차 고유 주파수가 두꺼비 몸 전체를 타고 흐른다 ═══
       당첨 6개 + 보너스의 코드마다 「흐르는 띠(에너지 링)」 하나와 「몸을 스치는 빛가루」를
       준다. 띠는 목덜미에서 발치까지 자기 속도로 오르내리며 몸통 둘레를 감고 돌고,
       코드의 배음에 따라 기울기·박자가 달라 서로 엉키지 않는다. 금빛·청록·에메랄드
       3색을 섞어 기존 황금 재질 위에 신비롭게 맥동한다. 드로우콜은 띠 1장(인스턴스)
       + 빛가루 1장(Points) = 2장만 늘어난다. */
    var echoInfo3D = (CORE && CORE.echoInfo) ? CORE.echoInfo() : null;
    var echoCodes = (echoInfo3D && echoInfo3D.active) ? echoInfo3D.codes.slice() : [];
    var echoBandDummy = new THREE.Object3D();
    var echoBands = null, echoMotes = null, echoMoteData = [];
    /* 몸통 단면 반지름 — 높이 y 에서 두꺼비 몸이 얼마나 넓은지 (타원체 근사) */
    function bodyRadiusAt(y) {
      if (y < 1.0) {
        var dy = (y - 0.55) / 0.45;
        return 0.95 + 0.32 * Math.max(0, 1 - dy * dy);
      }
      if (y < 1.62) {
        var t2 = (y - 1.0) / 0.62;
        return 1.27 - 0.22 * t2 * t2;
      }
      var t3 = Math.min(1, (y - 1.62) / 0.42);
      return 1.05 - 0.34 * t3;
    }
    if (echoCodes.length) {
      var bandGeo = new THREE.TorusGeometry(1, 0.038, 6, 72);
      var bandMat = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false,
        blending: THREE.NormalBlending, side: THREE.DoubleSide
      });
      echoBands = new THREE.InstancedMesh(bandGeo, bandMat, echoCodes.length);
      echoBands.frustumCulled = false;
      var bandTint = new THREE.Color();
      for (var ecb = 0; ecb < echoCodes.length; ecb++) {
        bandTint.set(echoCodes[ecb].color || "#ffd66b");
        if (echoBands.setColorAt) echoBands.setColorAt(ecb, bandTint);
        echoBands.setMatrixAt(ecb, echoBandDummy.matrix);
      }
      if (echoBands.instanceColor) echoBands.instanceColor.needsUpdate = true;
      toad.add(echoBands);

      /* 몸을 스치는 빛가루 — 코드마다 6알씩, 몸통 둘레를 나선으로 훑는다 */
      var moteCount = echoCodes.length * 6;
      var moteGeo = new THREE.BufferGeometry();
      var motePos = new Float32Array(moteCount * 3);
      var moteCol = new Float32Array(moteCount * 3);
      var mc = new THREE.Color();
      for (var emi = 0; emi < moteCount; emi++) {
        var cod = echoCodes[Math.floor(emi / 6)];
        mc.set(cod.color || "#ffd66b");
        moteCol[emi * 3] = mc.r; moteCol[emi * 3 + 1] = mc.g; moteCol[emi * 3 + 2] = mc.b;
        echoMoteData.push({
          code: cod, sub: emi % 6,
          y0: 0.45 + ((emi * 0.137) % 1) * 1.35,
          speed: 0.10 + (cod.harmonic % 5) * 0.026 + (emi % 3) * 0.012,
          ang: (emi * 0.61) % (Math.PI * 2),
          spin: 0.5 + (cod.harmonic % 4) * 0.16
        });
      }
      moteGeo.setAttribute("position", new THREE.Float32BufferAttribute(motePos, 3));
      moteGeo.setAttribute("color", new THREE.Float32BufferAttribute(moteCol, 3));
      echoMotes = new THREE.Points(moteGeo, new THREE.PointsMaterial({
        size: 0.15, vertexColors: true, transparent: true, opacity: 0.95,
        depthWrite: false, blending: THREE.AdditiveBlending,
        map: K.glowTexture("echomote", "rgba(255,255,255,0.95)", "rgba(255,230,160,0.35)"),
        alphaTest: 0.01, sizeAttenuation: true
      }));
      echoMotes.frustumCulled = false;
      toad.add(echoMotes);
    }
    /* 기존 황금 재질의 속삭임 — 몸이 코드를 받아 은은하게 맥동한다 */
    var matGoldEmissive = matGold.emissive.clone();
    var ECHO_EMISSIVE = new THREE.Color(0x0d5a44);

    /* 혀 */
    var tongueGroup = new THREE.Group();
    scene.add(tongueGroup);
    var tongueMat = new THREE.MeshStandardMaterial({ color: 0xff6f96, roughness: 0.38, metalness: 0.1, emissive: 0x5c0018, emissiveIntensity: 0.45 });
    var tongue = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.16, 1, 12, 1, true), tongueMat);
    tongueGroup.add(tongue);
    var tip = new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 10), tongueMat);
    tip.scale.set(1, 0.85, 1.15);
    tongueGroup.add(tip);
    tongueGroup.visible = false;

    /* 파티클: 💩 · 냄새 · 별가루 */
    var poopMat = new THREE.MeshStandardMaterial({ color: 0x6a4a22, roughness: 0.85 });
    var poopGroup = new THREE.Group();
    scene.add(poopGroup);
    var poopBits = [];
    var poopGeo = new THREE.SphereGeometry(1, 8, 6);
    for (var pb = 0; pb < 12; pb++) {
      var bit = new THREE.Mesh(poopGeo, poopMat);
      bit.scale.setScalar(0.08 + Math.random() * 0.05);
      bit.visible = false;
      poopGroup.add(bit);
      poopBits.push({ mesh: bit, v: new THREE.Vector3(), life: 0 });
    }
    var stink = new THREE.Group();
    scene.add(stink);
    var stinkBits = [];
    for (var sb = 0; sb < 6; sb++) {
      var ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.12, 0.018, 6, 16),
        new THREE.MeshBasicMaterial({ color: 0x9bff9b, transparent: true, opacity: 0.3, depthWrite: false })
      );
      ring.visible = false;
      stink.add(ring);
      stinkBits.push({ mesh: ring, life: 0, dir: sb });
    }

    /* 배출 착지 접시 */
    var trayPlate = new THREE.Mesh(
      new THREE.CylinderGeometry(0.82, 0.88, 0.08, 32),
      new THREE.MeshStandardMaterial({ color: 0x5a4318, roughness: 0.35, metalness: 0.8, emissive: 0x2a1c00, emissiveIntensity: 0.4 })
    );
    trayPlate.position.set(2.72, 0.14, 1.95);
    trayPlate.scale.set(1.0, 1, 0.72);
    trayPlate.receiveShadow = true;
    diorama.add(trayPlate);
    var trayRing = new THREE.Mesh(new THREE.TorusGeometry(0.76, 0.035, 8, 32), jarGold);
    trayRing.rotation.x = Math.PI / 2;
    trayRing.position.set(2.72, 0.19, 1.95);
    trayRing.scale.set(1.0, 0.72, 1);
    diorama.add(trayRing);

    /* 공 반짝임 */
    var sparkMat = new THREE.PointsMaterial({
      map: K.glowTexture("spark", "rgba(255,255,255,1)", "rgba(255,220,140,0.5)"),
      color: 0xffe6a0, size: 0.22, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending
    });
    var sparkGeo = new THREE.BufferGeometry();
    var sparkArr = [];
    for (var sp = 0; sp < 70; sp++) sparkArr.push((Math.random() - 0.5) * 4.4, Math.random() * 3.8, (Math.random() - 0.5) * 4.4);
    sparkGeo.setAttribute("position", new THREE.Float32BufferAttribute(sparkArr, 3));
    var sparks = new THREE.Points(sparkGeo, sparkMat);
    sparks.position.set(-0.4, 0.6, 1.0);
    diorama.add(sparks);

    /* ── v12: 수조 속 기포 · 유리 돔 림라이트 ── */
    var TOAD_BUB = (CORE && CORE.TOAD_BUBBLE) ? CORE.TOAD_BUBBLE : { bubbleCount: 44, floor: 0.44, height: 2.42 };
    var bubbleCount = TOAD_BUB.bubbleCount || 44;
    var bubbleGeo = new THREE.BufferGeometry();
    var bubbleArr = new Float32Array(bubbleCount * 3);
    bubbleGeo.setAttribute("position", new THREE.BufferAttribute(bubbleArr, 3));
    var bubbleMat = new THREE.PointsMaterial({
      map: K.glowTexture("jarBubble", "rgba(235,255,255,0.95)", "rgba(150,235,225,0.35)"),
      color: 0xd8f8ff, size: 0.085, transparent: true, opacity: 0.72,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true
    });
    var jarBubbles = new THREE.Points(bubbleGeo, bubbleMat);
    jarBubbles.position.y = 0;
    jarGroup.add(jarBubbles);
    bubbleMat.opacity = 0.7;

    /* 유리 돔 테 위를 도는 청록 림라이트 — 유리가 물빛을 머금은 듯 */
    var jarRim = new THREE.Mesh(
      new THREE.TorusGeometry(1.335, 0.022, 6, 64),
      new THREE.MeshBasicMaterial({ color: 0xa8f0ff, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    jarRim.rotation.x = Math.PI / 2;
    jarRim.position.y = 2.86;
    jarGroup.add(jarRim);
    var jarLamp = new THREE.PointLight(0x9fe8ff, 5.5, 4.6);
    jarLamp.position.set(0, 2.5, 0);
    jarGroup.add(jarLamp);

    var shots = [];
    var captured = null;

    /* ── 카메라 · 입력 ── */
    function updateCamera() {
      var x = cam.target.x + cam.dist * Math.sin(cam.theta) * Math.cos(cam.phi);
      var y = cam.target.y + cam.dist * Math.sin(cam.phi);
      var z = cam.target.z + cam.dist * Math.cos(cam.theta) * Math.cos(cam.phi);
      camera.position.set(x, y, z);
      camera.lookAt(cam.target);
    }
    updateCamera();
    var orbit = K.attachOrbit(canvas, cam, updateCamera, { minDist: 5.2, maxDist: 15, minPhi: 0.05, maxPhi: 1.05 });

    state.headYaw = 0; state.headYawTarget = 0; state.blink = 0;
    var raf = null;

    function ballWorld(mesh, out) {
      return mesh.getWorldPosition(out || new THREE.Vector3());
    }

    function pickTarget(number) {
      var mesh = ballMeshes[number - 1];
      state.targetBall = mesh;
      if (!mesh) return;
      var world = ballWorld(mesh);
      var dx = world.x - toad.position.x;
      var dz = world.z - toad.position.z;
      var ang = Math.atan2(dx, dz) - toad.rotation.y;
      ang = Math.atan2(Math.sin(ang), Math.cos(ang));
      state.headYawTarget = K.clamp(ang, -0.5, 0.5);
    }

    function mouthWorld() {
      return headGroup.localToWorld(new THREE.Vector3(0, -0.22, 0.62));
    }

    function spawnPoop(at) {
      for (var i = 0; i < poopBits.length; i++) {
        var p = poopBits[i];
        p.mesh.visible = true;
        p.mesh.position.set(at.x + rand(-0.22, 0.22), at.y + rand(-0.1, 0.2), at.z + rand(-0.2, 0.2));
        p.v.set(rand(-1.4, 1.4), rand(1.2, 2.6), rand(-1.2, 0.8));
        p.life = 1.0;
      }
      for (var k = 0; k < stinkBits.length; k++) {
        var s = stinkBits[k];
        s.mesh.visible = true;
        s.life = 1.0;
        s.mesh.position.set(at.x + rand(-0.3, 0.3), at.y + rand(0.1, 0.5), at.z + rand(-0.3, 0.3));
      }
    }

    function ejectBall(number, idx, mesh) {
      var m = mesh;
      if (!m) m = makeBallSprite(number);
      if (m.parent !== scene) scene.attach(m);
      m.visible = true;
      m.scale.set(0.56, 0.56, 1);
      var rear = toad.localToWorld(new THREE.Vector3(0.0, 0.55, -0.9));
      m.position.copy(rear);
      shots.push({
        mesh: m, t: 0,
        from: rear.clone(),
        to: new THREE.Vector3(2.72 + (idx - 2.5) * 0.12, 0.42, 1.95),
        number: number
      });
      spawnPoop(rear);
    }

    function resetEjected() {
      for (var i = 0; i < shots.length; i++) {
        var s = shots[i];
        if (s.mesh.parent === scene) jarGroup.attach(s.mesh);
        s.mesh.visible = false;
      }
      shots.length = 0;
      for (var j = 0; j < poopBits.length; j++) { poopBits[j].life = 0; poopBits[j].mesh.visible = false; }
      for (var k = 0; k < stinkBits.length; k++) { stinkBits[k].life = 0; stinkBits[k].mesh.visible = false; }
      if (captured && captured.mesh.parent === scene) jarGroup.attach(captured.mesh);
      captured = null;
      for (var b = 0; b < ballMeshes.length; b++) {
        if (ballMeshes[b].parent !== jarGroup) jarGroup.attach(ballMeshes[b]);
        resetBall(ballMeshes[b]);
      }
    }

    /* ── v12: 공 물리(항아리 안) — 수조 속 거품처럼 나선을 그리며 떠오른다 ──
       예전에는 중력만 있어 공 45개가 바닥에 깔려 있었다. 이제는 공마다 다른 박자(황금각)로
       위로 떠오르며 소용돌이치고, 두꺼비가 삼킬 때(state.bubblePulse) 회오리가 빨라진다. */
    var bubblePhase = 0;
    function updatePhysics(dt, excite) {
      var R = 1.02;
      var speed = (CORE && CORE.toadBubbleSpeed) ? CORE.toadBubbleSpeed(state.bubblePulse || 0)
        : 1 + (state.bubblePulse || 0) * 1.4;
      bubblePhase += dt * speed;
      state.bubblePulse = Math.max(0, (state.bubblePulse || 0) - dt * 0.7);
      for (var i = 0; i < ballMeshes.length; i++) {
        var m = ballMeshes[i], ph = ballPhysics[i];
        if (m.parent !== jarGroup || !m.visible) continue;
        var bub = (CORE && CORE.toadBubbleMotion)
          ? CORE.toadBubbleMotion(i + 1, bubblePhase, { speed: 1 })
          : { x: Math.sin(bubblePhase * 0.6 + i) * 0.5, y: 0.44 + ((bubblePhase * 0.22 + i * 0.13) % 1) * 2.42, z: Math.cos(bubblePhase * 0.6 + i) * 0.5 };
        var pull = Math.min(1, dt * 3.4);
        m.position.x += (bub.x - m.position.x) * pull;
        m.position.z += (bub.z - m.position.z) * pull;
        m.position.y += (bub.y - m.position.y) * pull;
        if (excite) {
          /* 삼킬 때는 공들이 조금 더 들떠 오른다 */
          ph.v.x += (Math.random() - 0.5) * 0.9 * dt;
          ph.v.z += (Math.random() - 0.5) * 0.9 * dt;
          ph.v.y += Math.random() * 0.5 * dt;
          m.position.x += ph.v.x * dt * 0.6;
          m.position.z += ph.v.z * dt * 0.6;
          m.position.y += ph.v.y * dt * 0.5;
        }
        var rr = Math.hypot(m.position.x, m.position.z);
        if (rr > R) {
          var nx = m.position.x / (rr || 1), nz = m.position.z / (rr || 1);
          m.position.x = nx * R; m.position.z = nz * R;
          ph.v.x *= -0.4; ph.v.z *= -0.4;
        }
        if (m.position.y < 0.44) { m.position.y = 0.44; ph.v.y = Math.abs(ph.v.y) * 0.4; }
        if (m.position.y > 2.84) { m.position.y = 2.84; ph.v.y = -Math.abs(ph.v.y) * 0.4; }
        ph.v.multiplyScalar(1 - 1.1 * dt);
      }
      /* 기포 파티클 — 바닥에서 피어올라 수면에서 사라진다 */
      for (var s = 0; s < bubbleCount; s++) {
        var sp = (CORE && CORE.toadBubbleSpark)
          ? CORE.toadBubbleSpark(s, bubblePhase, { speed: 1 })
          : { x: Math.sin(bubblePhase + s) * 0.4, y: 0.44 + ((bubblePhase * 0.5 + s * 0.1) % 1) * 2.42, z: Math.cos(bubblePhase + s) * 0.4, lift: 0 };
        bubbleArr[s * 3] = sp.x;
        bubbleArr[s * 3 + 1] = sp.y;
        bubbleArr[s * 3 + 2] = sp.z;
      }
      bubbleGeo.attributes.position.needsUpdate = true;
      bubbleMat.opacity = 0.5 + 0.25 * Math.abs(Math.sin(bubblePhase * 1.7)) + (state.bubblePulse || 0) * 0.2;
      bubbleMat.size = 0.075 + (state.bubblePulse || 0) * 0.035;
    }

    /* ── 두꺼비 몸짓 ── */
    /* ── 두꺼비 몸짓 — v6: 난수 지터·고주파 사인 없이 0.7Hz 호흡만 ── */
    function updateToad(dt, time) {
      var squat = state.squat || 0;
      var hop = state.hop || 0;
      var step = state.move || 0;
      var bellyAmt = state.belly || 0;
      var pose = (CORE && CORE.toadMotion) ? CORE.toadMotion(time, {
        squat: squat, hop: hop, belly: bellyAmt, move: step
      }) : null;
      var breathe = pose ? pose.y : Math.sin(2 * Math.PI * 0.7 * time) * 0.016;
      toad.position.x = 0.72 + (pose ? pose.x : -step * 0.12);
      toad.position.y = 0.16 + breathe;
      toad.position.z = 0.95 + (pose ? pose.z : step * 0.05);
      contact.position.x = toad.position.x;
      contact.position.z = toad.position.z;
      contact.material.opacity = 0.55 - hop * 1.2;
      contact.scale.setScalar(1 + hop * 0.15);
      toad.scale.set(
        1.0 * (pose ? pose.scaleX : 1 + bellyAmt * 0.05 + squat * 0.04),
        0.975 * (pose ? pose.scaleY : 1 - squat * 0.08 + bellyAmt * 0.02),
        1.0 * (pose ? pose.scaleZ : 1 + bellyAmt * 0.04 + squat * 0.04)
      );
      toad.rotation.z = pose ? pose.rollZ : 0;
      toad.rotation.x = pose ? pose.pitchX : 0;

      state.headYaw += (state.headYawTarget - state.headYaw) * Math.min(1, dt * 2.6);
      headGroup.rotation.y = state.headYaw;
      headGroup.rotation.x = -0.04 + (state.mouth || 0) * 0.06 + (state.lookUp || 0) * 0.2;
      headGroup.position.y = 1.66 + breathe * 0.6 + squat * 0.04;

      /* 눈: 시선 추적 + 깜빡임(부드러운 닫힘) */
      var look = state.headYaw * 0.55;
      for (var i = 0; i < eyes.length; i++) {
        var e = eyes[i];
        var squeeze = state.squint ? 1 - state.squint * 0.55 : 1;
        var blink = state.blink > 0 ? Math.max(0.1, state.blink) : 1;
        e.eye.scale.y = blink * squeeze;
        e.iris.scale.y = blink * squeeze;
        e.pupil.scale.y = blink * squeeze;
        e.glint.scale.y = blink * squeeze;
        e.eye.position.x = e.x + look * 0.10;
        e.iris.position.x = e.x + look * 0.15;
        e.pupil.position.x = e.x + look * 0.16;
        e.glint.position.x = e.x + look * 0.16 - 0.045;
      }

      /* 입·볼·목 */
      var mouthOpen = state.mouth || 0;
      throat.visible = mouthOpen > 0.12;
      throat.scale.set(0.9, 0.12 + mouthOpen * 0.9, 0.3);
      throat.position.set(0, -0.30 - mouthOpen * 0.02, 0.62);
      mouth.scale.setScalar(1 + mouthOpen * 0.35);
      mouth.position.y = -0.22 - mouthOpen * 0.06;
      pouch.scale.set(1.14 + bellyAmt * 0.05, 0.78 + mouthOpen * 0.05, 0.98);

      /* 배 */
      belly.scale.set(1.08 + bellyAmt * 0.09, 0.82 + bellyAmt * 0.10, 0.62 + bellyAmt * 0.12);
      chest.scale.set(1.14 + bellyAmt * 0.05, 0.86 + bellyAmt * 0.04, 0.56 + bellyAmt * 0.05);

      /* 다리 — 깡충·쪼그림에 반응 */
      var legLift = hop > 0 ? hop * 0.6 : 0;
      legBL.rotation.x = -legLift * 1.2 + squat * 0.2;
      legBR.rotation.x = -legLift * 1.2 + squat * 0.2;
      legFL.rotation.x = legLift * 0.7;
      legFR.rotation.x = legLift * 0.7;

      /* 왕관 반짝 · 바밑 금빛 오라 */
      crown.rotation.y = 0.4 + Math.sin(time * 0.7) * 0.06;
      crown.position.y = 0.52 + breathe * 0.4;
      var auraPulse = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.31 * time);
      auraRing.material.opacity = 0.18 + auraPulse * 0.22;
      auraRing.scale.setScalar(1 + auraPulse * 0.03);
      auraGlow.material.opacity = 0.22 + auraPulse * 0.16;
      pearlGlow.material.opacity = 0.45 + 0.22 * Math.sin(2 * Math.PI * 0.55 * time);

      /* 혀 */
      if (state.phase === "tongue") {
        var pT = K.clamp(state.t / (PHASES[PHASE_INDEX.tongue].dur / state.speed), 0, 1);
        updateTongue(K.easeOut(pT) * 0.92 + 0.08);
      } else if (state.phase === "retract") {
        var pR = K.clamp(state.t / (PHASES[PHASE_INDEX.retract].dur / state.speed), 0, 1);
        updateTongue(1 - K.ease(pR));
      } else if (state.phase !== "swallow") {
        tongueGroup.visible = false;
      }
    }

    function updateEchoFlow(dt, time) {
      if (!echoBands || !echoCodes.length) return;
      for (var i = 0; i < echoCodes.length; i++) {
        var c = echoCodes[i];
        var ph = ((time * (0.13 + (c.harmonic % 4) * 0.035) + i * 0.145) % 1 + 1) % 1;
        var up = ph < 0.5 ? ph * 2 : (1 - ph) * 2;          /* 목덜미→발치 왕복 */
        var y = 0.48 + up * 1.05;                 /* 배 → 목덜미 (얼굴은 감싸지 않는다) */
        var rad = bodyRadiusAt(y) * (1.075 + 0.04 * Math.sin(time * 1.7 + i));
        var tilt = Math.sin(time * (0.5 + (c.harmonic % 3) * 0.16) + i) * 0.42;
        echoBandDummy.position.set(0, y, 0);
        echoBandDummy.rotation.set(Math.PI / 2 + tilt * 0.55, 0, tilt);
        echoBandDummy.scale.set(rad, rad, 1);
        echoBandDummy.updateMatrix();
        echoBands.setMatrixAt(i, echoBandDummy.matrix);
      }
      echoBands.instanceMatrix.needsUpdate = true;
      echoBands.material.opacity = 0.62 + 0.22 * (0.5 + 0.5 * Math.sin(time * 1.3)) + (state.phase && state.phase !== "idle" ? 0.10 : 0);

      var mp = echoMotes.geometry.getAttribute("position");
      for (var m = 0; m < echoMoteData.length; m++) {
        var d = echoMoteData[m];
        var yy = 0.40 + ((d.y0 + time * d.speed) % 1) * 1.44;
        var rr = bodyRadiusAt(yy) * (1.10 + 0.04 * Math.sin(time * 1.4 + m));
        var aa = d.ang + time * d.spin * 0.7;
        mp.setXYZ(m, Math.cos(aa) * rr, yy + Math.sin(aa * 2 + time) * 0.03, Math.sin(aa) * rr);
      }
      mp.needsUpdate = true;

      /* 황금 몸이 코드를 받아 은은하게 맥동 — 금색은 그대로, 숨결만 청록으로 물든다 */
      var pulse = 0.5 + 0.5 * Math.sin(time * 1.5);
      matGold.emissive.copy(matGoldEmissive).lerp(ECHO_EMISSIVE, 0.16 + 0.34 * pulse);
      matGold.emissiveIntensity = 0.26 + 0.24 * pulse;
      matCream.emissive.copy(matGoldEmissive).lerp(ECHO_EMISSIVE, 0.10 + 0.22 * pulse);
    }

    function updateTongue(reach) {
      if (!state.targetBall) { tongueGroup.visible = false; return; }
      var from = mouthWorld();
      var to = ballWorld(state.targetBall);
      var dist = from.distanceTo(to);
      var len = Math.max(0, Math.min(1.02, reach)) * dist;
      if (len < 0.06) { tongueGroup.visible = false; return; }
      tongueGroup.visible = true;
      var dir = new THREE.Vector3().subVectors(to, from).normalize();
      var end = from.clone().add(dir.clone().multiplyScalar(len));
      var mid = from.clone().add(end).multiplyScalar(0.5);
      mid.y += Math.sin(reach * Math.PI) * 0.18;
      tongue.position.copy(mid);
      tongue.scale.set(1, len, 1);
      tongue.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      tip.position.copy(end);
      /* 공을 잡으면 혀 끝에 붙인다 */
      if (state.phase === "retract" && captured) {
        var m = captured.mesh;
        if (m.parent !== scene) scene.attach(m);
        m.position.copy(end);
        m.scale.set(0.5, 0.5, 1);
      }
    }

    function updateShots(dt) {
      for (var i = 0; i < shots.length; i++) {
        var s = shots[i];
        s.t = Math.min(1, s.t + dt * 0.85);
        var p = s.t;
        s.mesh.position.x = K.lerp(s.from.x, s.to.x, p);
        s.mesh.position.z = K.lerp(s.from.z, s.to.z, p);
        s.mesh.position.y = K.lerp(s.from.y, s.to.y, p) + Math.sin(p * Math.PI) * 1.5;
        if (p < 1) {
          s.mesh.rotation.z += dt * 3;
          s.mesh.scale.set(0.56 + Math.sin(p * Math.PI) * 0.1, 0.56 + Math.sin(p * Math.PI) * 0.1, 1);
        } else {
          s.mesh.visible = false;
        }
      }
    }

    function render(dt, time) {
      updateToad(dt, time);
      updateEchoFlow(dt, time);
      updatePhysics(dt, state.running && state.phase !== "idle");
      updateShots(dt);

      /* 💩 · 냄새 */
      for (var j = 0; j < poopBits.length; j++) {
        var b2 = poopBits[j];
        if (b2.life <= 0) continue;
        b2.life -= dt * 0.75;
        b2.v.y -= 5.5 * dt;
        b2.mesh.position.addScaledVector(b2.v, dt);
        b2.mesh.visible = b2.life > 0;
        var s2 = 0.05 + b2.life * 0.07;
        b2.mesh.scale.setScalar(s2);
      }
      for (var k = 0; k < stinkBits.length; k++) {
        var st = stinkBits[k];
        if (st.life <= 0) continue;
        st.life -= dt * 0.8;
        st.mesh.visible = st.life > 0;
        st.mesh.position.y += dt * 1.1;
        st.mesh.scale.setScalar(1 + (1 - st.life) * 2.0);
        st.mesh.rotation.z += dt * 1.5;
        st.mesh.material.opacity = Math.max(0, st.life * 0.35);
      }

      /* 물결 · 반딧불 · 반짝임 · 석등 */      for (var r = 0; r < ripples.length; r++) {
        var rip = ripples[r];
        var ph = ((time * 0.22 + rip.userData.ph) % 1 + 1) % 1;
        var rs = 0.25 + ph * 1.85;
        rip.scale.setScalar(rs);
        rip.material.opacity = 0.28 * (1 - ph);
      }
      fireflies.rotation.y = time * 0.05;
      fireflies.position.y = 0.7 + Math.sin(time * 0.4) * 0.15;
      sparks.rotation.y = time * 0.18;
      for (var fl = 0; fl < lanternFlames.length; fl++) {
        lanternFlames[fl].material.emissiveIntensity = 1.3 + Math.sin(time * 2.3 + fl) * 0.25;
      }
      for (var ll = 0; ll < lanternLights.length; ll++) {
        lanternLights[ll].intensity = 8.5 + Math.sin(time * 2.1 + ll * 2) * 1.2;
      }
      stars.rotation.y = time * 0.006;
      jarGlow.material.opacity = 0.42 + Math.sin(time * 1.2) * 0.07;
      /* v12: 유리 돔 림라이트 · 물빛 램프 */
      jarRim.rotation.z = time * 0.45;
      jarRim.material.opacity = 0.3 + 0.16 * Math.sin(time * 1.6);
      jarLamp.intensity = 4.6 + Math.sin(time * 2.2) * 1.4 + (state.bubblePulse || 0) * 3;

      /* 살짝 숨 쉬는 카메라 (사용자가 만지지 않을 때만) */
      if (!orbit.isDragging()) {
        var drift = Math.sin(time * 0.16) * 0.02;
        camera.position.x += drift * 0.4;
        camera.lookAt(cam.target);
      }
      renderer.render(scene, camera);
    }

    var dt = 0.016;
    var last = 0;

    function resize() {
      var w = canvas.clientWidth || 360;
      var h = canvas.clientHeight || 240;
      if (w < 2 || h < 2) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(resize).observe(canvas);
    resize();

    function loop(now) {
      raf = requestAnimationFrame(loop);
      if (!last) last = now;
      var t = now / 1000;
      dt = Math.min(0.06, t - last / 1000);
      dt = Math.max(0.001, Math.min(0.06, dt));
      last = now;
      hook.tick(dt);
      render(dt, t);
    }
    raf = requestAnimationFrame(loop);

    return {
      mode: "3d",
      scene: scene, camera: camera, renderer: renderer,
      echo: { info: echoInfo3D, numbers: echoCodes.map(function (c) { return c.n; }), bands: !!echoBands, motes: !!echoMotes },
      updateCamera: updateCamera,
      setCamera: function (theta, phi, dist) { cam.theta = theta; cam.phi = phi; cam.dist = dist; updateCamera(); },
      pickTarget: pickTarget,
      ejectBall: ejectBall,
      resetEjected: resetEjected,
      captureBall: function (number) {
        var m = ballMeshes[number - 1];
        if (!m) return null;
        if (m.parent !== scene) scene.attach(m);
        captured = { mesh: m, number: number };
        return captured;
      },
      swallowBall: function (dtRatio) {
        if (!captured) return;
        var m = captured.mesh;
        var mouth = mouthWorld();
        m.position.lerp(mouth, Math.min(0.35, dtRatio * 0.5));
        m.scale.set(Math.max(0.05, 0.5 - dtRatio * 0.4), Math.max(0.05, 0.5 - dtRatio * 0.4), 1);
      },
      takeCaptured: function () {
        var c = captured;
        captured = null;
        return c;
      },
      hasCaptured: function () { return !!captured; },
      resize: resize,
      dispose: function () {
        if (raf) cancelAnimationFrame(raf);
        orbit.reset();
        renderer.dispose();
      }
    };
  }

  /* ───────────── 2D 폴백: 연못 디오라마 ───────────── */
  function build2D(canvas, hook, state) {
    var ctx = canvas.getContext("2d");
    var W = 0, H = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
    function resize() {
      W = canvas.clientWidth || 360;
      H = canvas.clientHeight || 240;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(resize).observe(canvas);

    var jar = { cx: W * 0.66, cy: H * 0.46, r: Math.min(W * 0.21, H * 0.40), h: Math.min(H * 0.60, 160) };
    var balls = [];
    /* v13: 직전 회차 고유 주파수 — 2D 두꺼비 몸에도 파동 링이 흐른다 */
    var echo2dToad = (CORE && CORE.echoInfo) ? CORE.echoInfo() : null;
    var echo2dCodes = (echo2dToad && echo2dToad.active) ? echo2dToad.codes.slice() : [];
    var colors = ["#fbc400", "#69c8f2", "#ff7272", "#aaaaaa", "#b0d840"];
    function colorFor(n) { return colors[n <= 10 ? 0 : n <= 20 ? 1 : n <= 30 ? 2 : n <= 40 ? 3 : 4]; }
    for (var i = 1; i <= 45; i++) {
      balls.push({
        n: i, x: (Math.random() - 0.5) * 1.4, y: (Math.random() - 0.5) * 1.4,
        vx: (Math.random() - 0.5) * 1.4, vy: (Math.random() - 0.5) * 1.4,
        r: 6.6 + Math.random() * 0.5
      });
    }
    state.headTurn = state.headTurn || 0;
    var ejected = [];
    var poopDots = [];
    var toad = { x: 0, y: 0 };

    function drawSky(time) {
      var g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, "#061a2a");
      g.addColorStop(0.45, "#0b2a2a");
      g.addColorStop(1, "#07170f");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      /* 별 */
      for (var s = 0; s < 40; s++) {
        var sx = ((s * 71) % 100) / 100 * W;
        var sy = ((s * 37) % 100) / 100 * H * 0.62;
        var a = 0.14 + 0.3 * Math.abs(Math.sin(time * 0.8 + s));
        ctx.globalAlpha = a;
        ctx.fillStyle = s % 6 === 0 ? "#ffe3a4" : "#cfeaff";
        ctx.beginPath(); ctx.arc(sx, sy, s % 4 === 0 ? 1.5 : 0.9, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      /* 달 */
      var mx = W * 0.18, my = H * 0.20;
      var mg = ctx.createRadialGradient(mx, my, 2, mx, my, 28);
      mg.addColorStop(0, "rgba(255,246,210,0.95)");
      mg.addColorStop(0.35, "rgba(255,232,170,0.35)");
      mg.addColorStop(1, "rgba(255,220,150,0)");
      ctx.fillStyle = mg;
      ctx.beginPath(); ctx.arc(mx, my, 28, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#fff6d2";
      ctx.beginPath(); ctx.arc(mx, my, 8, 0, Math.PI * 2); ctx.fill();
      /* 연못 */
      var py = H * 0.68, px = W * 0.56, prx = W * 0.46, pry = H * 0.13;
      var pg = ctx.createRadialGradient(px, py, 4, px, py, prx);
      pg.addColorStop(0, "rgba(70,190,160,0.55)");
      pg.addColorStop(0.7, "rgba(28,110,100,0.45)");
      pg.addColorStop(1, "rgba(10,50,45,0.15)");
      ctx.fillStyle = pg;
      ctx.beginPath(); ctx.ellipse(px, py, prx, pry, 0, 0, Math.PI * 2); ctx.fill();
      /* 물결 */
      for (var r = 0; r < 3; r++) {
        var ph = ((time * 0.22 + r / 3) % 1);
        ctx.strokeStyle = "rgba(190,245,225," + (0.22 * (1 - ph)) + ")";
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.ellipse(px, py, prx * (0.15 + ph * 0.8), pry * (0.15 + ph * 0.8), 0, 0, Math.PI * 2); ctx.stroke();
      }
      /* 연꽃잎 */
      for (var l = 0; l < 6; l++) {
        var la = (l / 6) * Math.PI * 2 + 0.5;
        var lx = px + Math.cos(la) * prx * 0.62;
        var ly = py + Math.sin(la) * pry * 0.62;
        ctx.fillStyle = "rgba(70,160,85,0.85)";
        ctx.beginPath(); ctx.ellipse(lx, ly, 13, 6, la, 0, Math.PI * 2); ctx.fill();
        if (l % 2 === 0) {
          ctx.fillStyle = "rgba(255,150,190,0.9)";
          ctx.beginPath(); ctx.ellipse(lx, ly - 4, 4, 3.2, la, 0, Math.PI * 2); ctx.fill();
        }
      }
      /* 동전 반짝 */
      for (var c = 0; c < 9; c++) {
        var ca = c * 0.8 + 0.3;
        var cx = px + Math.cos(ca) * prx * (0.3 + (c % 3) * 0.2);
        var cy = py + Math.sin(ca) * pry * (0.3 + (c % 3) * 0.2);
        ctx.fillStyle = "rgba(255,208,80," + (0.5 + 0.3 * Math.sin(time * 2 + c)) + ")";
        ctx.beginPath(); ctx.ellipse(cx, cy, 3.4, 2, 0, 0, Math.PI * 2); ctx.fill();
      }
      /* 바위 */
      ctx.fillStyle = "rgba(90,98,88,0.9)";
      ctx.beginPath(); ctx.ellipse(W * 0.9, H * 0.75, 16, 8, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(W * 0.12, H * 0.78, 13, 7, 0, 0, Math.PI * 2); ctx.fill();
    }

    function drawJarAndBalls(time) {
      var top = jar.cy - jar.h / 2, bottom = jar.cy + jar.h / 2;
      /* 받침 그림자 */
      ctx.fillStyle = "rgba(0,0,0,0.30)";
      ctx.beginPath(); ctx.ellipse(jar.cx, bottom + 6, jar.r * 1.2, 8, 0, 0, Math.PI * 2); ctx.fill();
      /* 유리 */
      var g = ctx.createLinearGradient(jar.cx - jar.r, top, jar.cx + jar.r, bottom);
      g.addColorStop(0, "rgba(190,240,255,0.16)");
      g.addColorStop(0.45, "rgba(220,250,255,0.05)");
      g.addColorStop(1, "rgba(140,210,255,0.16)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(jar.cx - jar.r, top);
      ctx.lineTo(jar.cx - jar.r, bottom);
      ctx.quadraticCurveTo(jar.cx, bottom + 10, jar.cx + jar.r, bottom);
      ctx.lineTo(jar.cx + jar.r, top);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(190,240,255,0.38)"; ctx.lineWidth = 1.6; ctx.stroke();
      /* 황금 테두리 */
      ctx.strokeStyle = "rgba(255,207,92,0.9)"; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.ellipse(jar.cx, top, jar.r, 6, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(255,207,92,0.6)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(jar.cx, bottom, jar.r, 6, 0, 0, Math.PI * 2); ctx.stroke();

      /* v12: 수조 속 거품처럼 나선을 그리며 떠오른다 */
      var bubbleSpeed2 = 1 + (state.bubblePulse || 0) * 1.4;
      state.bubblePulse = Math.max(0, (state.bubblePulse || 0) - 0.012);
      for (var i = 0; i < balls.length; i++) {
        var b = balls[i];
        var bub = (CORE && CORE.toadBubbleMotion) ? CORE.toadBubbleMotion(b.n, time * bubbleSpeed2 * 0.55, { speed: 1 }) : null;
        if (bub) {
          b.x += (bub.x - b.x) * 0.16;
          b.y += (((bub.y - 1.65) / 1.21) - b.y) * 0.16;
        } else {
          b.vy += 0.008;
          b.x += b.vx * 0.008; b.y += b.vy * 0.008;
        }
        var lim = 1 - b.r / (jar.r * 1.1);
        if (b.x < -lim) { b.x = -lim; b.vx = Math.abs(b.vx) * 0.7; }
        if (b.x > lim) { b.x = lim; b.vx = -Math.abs(b.vx) * 0.7; }
        if (b.y < -0.95) { b.y = -0.95; b.vy = Math.abs(b.vy) * 0.6; }
        if (b.y > 0.95) { b.y = 0.95; b.vy = -Math.abs(b.vy) * 0.4; }
        b.vx *= 0.985; b.vy *= 0.99;
        var bx = jar.cx + b.x * jar.r * 1.02;
        var by = jar.cy + b.y * (jar.h * 0.44);
        var rg = ctx.createRadialGradient(bx - b.r * 0.35, by - b.r * 0.4, b.r * 0.15, bx, by, b.r);
        rg.addColorStop(0, "#ffffff");
        rg.addColorStop(0.28, colorFor(b.n));
        rg.addColorStop(1, "rgba(0,0,0,0.45)");
        ctx.fillStyle = rg;
        ctx.beginPath(); ctx.arc(bx, by, b.r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = b.n <= 10 || b.n >= 41 ? "#2a1f00" : "#ffffff";
        ctx.font = "bold 8px sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(String(b.n), bx, by + 0.5);
        if (state.phase === "look" && b.n === state.current) {
          ctx.strokeStyle = "rgba(255,230,140," + (0.4 + 0.4 * Math.sin(time * 2.4)) + ")";
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(bx, by, b.r + 4, 0, Math.PI * 2); ctx.stroke();
        }
      }

      /* v12: 피어오르는 기포 · 유리 테 림라이트 */
      ctx.save();
      for (var bb = 0; bb < 22; bb++) {
        var bp = ((time * 0.28 + bb * 0.137) % 1);
        var bxx = jar.cx + Math.sin(bb * 2.1 + time * 0.6) * jar.r * 0.62;
        var byy = bottom - bp * jar.h * 0.96;
        ctx.globalAlpha = Math.sin(bp * Math.PI) * 0.5;
        ctx.fillStyle = "rgba(210,250,255,0.85)";
        ctx.beginPath(); ctx.arc(bxx, byy, 1 + (bb % 4) * 0.5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 0.35 + 0.2 * Math.sin(time * 1.6);
      ctx.strokeStyle = "rgba(168,240,255,0.9)";
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.ellipse(jar.cx, top + 4, jar.r * 0.99, 5.5, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    function drawToad(time) {
      toad.x = W * 0.26;
      toad.y = H * 0.63 + Math.sin(2 * Math.PI * 0.7 * time) * 2.2 + (state.squat || 0) * 6;
      var x = toad.x, y = toad.y - (state.hop || 0) * 42;
      var belly = 1 + (state.belly || 0) * 0.08;
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.beginPath(); ctx.ellipse(x, y + 42, 36, 8, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#d9a52c";
      ctx.beginPath(); ctx.ellipse(x - 27, y + 31, 16, 10, -0.3, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(x + 27, y + 31, 16, 10, 0.3, 0, Math.PI * 2); ctx.fill();
      var bodyG = ctx.createRadialGradient(x - 11, y - 16, 4, x, y, 42);
      bodyG.addColorStop(0, "#fff0b8");
      bodyG.addColorStop(0.42, "#ffcf4d");
      bodyG.addColorStop(1, "#b87d12");
      ctx.fillStyle = bodyG;
      ctx.beginPath(); ctx.ellipse(x, y + 8, 33 * belly, 27 * belly, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(255,244,205,0.8)";
      ctx.beginPath(); ctx.ellipse(x, y + 17, 22 * belly, 15 * belly, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = bodyG;
      ctx.beginPath(); ctx.ellipse(x + state.headTurn * 4, y - 19, 28, 22, 0, 0, Math.PI * 2); ctx.fill();
      var eyeY = y - 31;
      var blink = state.blink > 0 ? Math.max(0.12, state.blink) : 1;
      for (var s = -1; s <= 1; s += 2) {
        ctx.fillStyle = "#fffbe8";
        ctx.beginPath(); ctx.ellipse(x + s * 13, eyeY, 8.4, 8.4 * blink, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#ffb02e";
        ctx.beginPath(); ctx.arc(x + s * 13 + state.headTurn * 3, eyeY, 5.2 * blink, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#1a1200";
        ctx.beginPath(); ctx.arc(x + s * 13 + state.headTurn * 3, eyeY, 2.8 * blink, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.beginPath(); ctx.arc(x + s * 13 - 1.4 + state.headTurn * 3, eyeY - 1.8, 1.2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.strokeStyle = "#6b3d00"; ctx.lineWidth = 2.3;
      var open = (state.mouth || 0) * 6;
      ctx.beginPath(); ctx.arc(x + state.headTurn * 4, y - 13, 9, 0.15, Math.PI - 0.15); ctx.stroke();
      if (open > 0.4) {
        ctx.fillStyle = "#5a1010";
        ctx.beginPath(); ctx.ellipse(x + state.headTurn * 4, y - 10, 7, open * 0.7, 0, 0, Math.PI * 2); ctx.fill();
      }
      if (state.phase === "tongue" && state.target) {
        var tx = jar.cx + state.target.x * jar.r * 1.02;
        var ty = jar.cy + state.target.y * (jar.h * 0.44);
        var mx = (x + tx) / 2, my = (y - 15 + ty) / 2;
        ctx.strokeStyle = "#ff7a9c"; ctx.lineWidth = 4.2; ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x + state.headTurn * 4, y - 13);
        ctx.quadraticCurveTo(mx + 8, my - 20, tx, ty);
        ctx.stroke();
        ctx.lineCap = "butt";
      }
      ctx.strokeStyle = "#ffdf7a"; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.ellipse(x + state.headTurn * 4, y - 40, 10, 3.5, 0, 0, Math.PI * 2); ctx.stroke();

      /* ═══ v13: 직전 회차 고유 주파수가 두꺼비 몸 전체를 타고 흐른다 ═══
         코드마다 링 하나 — 목덜미와 발치 사이를 오르내리며 몸통 둘레를 감고,
         작은 빛가루가 몸 표면을 나선으로 스친다. */
      if (echo2dCodes.length) {
        ctx.save();
        for (var ec = 0; ec < echo2dCodes.length; ec++) {
          var code = echo2dCodes[ec];
          var cph = ((time * (0.17 + (code.harmonic % 4) * 0.045) + ec * 0.143) % 1 + 1) % 1;
          var cup = cph < 0.5 ? cph * 2 : (1 - cph) * 2;
          var cy2 = y + 32 - cup * 50;
          var cw = 1 - Math.abs(cup - 0.58) * 1.15;
          var crx = (30 * belly + 5) * (0.72 + 0.40 * Math.sin(cup * Math.PI));
          ctx.strokeStyle = K.hexRgba(code.color, (0.16 + 0.34 * Math.max(0, cw)).toFixed(3));
          ctx.lineWidth = 1.7;
          ctx.beginPath(); ctx.ellipse(x, cy2, crx, crx * 0.34, Math.sin(time * 0.6 + ec) * 0.16, 0, Math.PI * 2); ctx.stroke();
          /* 몸을 스치는 빛가루 2알 */
          for (var em = 0; em < 2; em++) {
            var ma = time * (0.7 + (code.harmonic % 3) * 0.2) + ec * 1.1 + em * Math.PI;
            var my = y + 30 - ((time * (0.09 + (code.harmonic % 4) * 0.02) + ec * 0.13 + em * 0.5) % 1) * 52;
            var mrx = 27 * belly + 6;
            ctx.fillStyle = K.hexRgba(code.color, (0.42 + 0.30 * Math.sin(time * 2 + ec)).toFixed(3));
            ctx.beginPath(); ctx.arc(x + Math.cos(ma) * mrx, my, 1.7, 0, Math.PI * 2); ctx.fill();
          }
        }
        ctx.restore();
      }
    }

    function draw(time) {
      ctx.clearRect(0, 0, W, H);
      drawSky(time);
      /* 배출된 공 · 💩 */
      for (var p = poopDots.length - 1; p >= 0; p--) {
        var pd = poopDots[p];
        pd.life -= 0.010;
        pd.vy += 0.26;
        pd.x += pd.vx; pd.y += pd.vy;
        ctx.globalAlpha = Math.max(0, Math.min(0.9, pd.life));
        ctx.fillStyle = "#6a4a22";
        ctx.beginPath(); ctx.arc(pd.x, pd.y, pd.r, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 1;
        if (pd.life <= 0) poopDots.splice(p, 1);
      }
      drawJarAndBalls(time);
      drawToad(time);
      for (var e = 0; e < ejected.length; e++) {
        var eb = ejected[e];
        eb.t = Math.min(1, eb.t + 0.028);
        var ex = eb.x0 + (eb.x1 - eb.x0) * eb.t;
        var ey = eb.y0 + (eb.y1 - eb.y0) * eb.t - Math.sin(eb.t * Math.PI) * 34;
        ctx.fillStyle = colorFor(eb.n);
        ctx.beginPath(); ctx.arc(ex, ey, 9.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = eb.n <= 10 || eb.n >= 41 ? "#2a1f00" : "#fff";
        ctx.font = "bold 10px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(String(eb.n), ex, ey + 0.5);
        if (eb.t >= 1) { ejected.splice(e, 1); e--; }
      }
    }

    var lastT = 0;
    var raf = null;
    function loop(now) {
      raf = requestAnimationFrame(loop);
      var t = now / 1000;
      var dt = lastT ? Math.min(0.06, t - lastT) : 0.016;
      lastT = t;
      hook.tick(dt);
      draw(t);
    }
    raf = requestAnimationFrame(loop);

    return {
      mode: "2d",
      echo: { info: echo2dToad, numbers: echo2dCodes.map(function (c) { return c.n; }), bands: echo2dCodes.length > 0, motes: echo2dCodes.length > 0 },
      pickTarget: function (number) { state.target = balls[number - 1]; },
      ejectBall: function (number, idx) {
        ejected.push({
          n: number, t: 0,
          x0: toad.x, y0: toad.y - 8,
          x1: W * 0.5 + (idx - 2.5) * 26, y1: H - 24
        });
        for (var i = 0; i < 8; i++) {
          poopDots.push({
            x: toad.x + (Math.random() - 0.5) * 14, y: toad.y + 34,
            vx: (Math.random() - 0.5) * 2.0, vy: 0.4 + Math.random() * 1.2,
            r: 1.6 + Math.random() * 2.2, life: 0.85
          });
        }
      },
      captureBall: function () { return null; },
      swallowBall: function () {},
      takeCaptured: function () { return null; },
      hasCaptured: function () { return false; },
      resetEjected: function () { ejected.length = 0; poopDots.length = 0; },
      setCamera: function () {},
      resize: resize,
      dispose: function () { if (raf) cancelAnimationFrame(raf); }
    };
  }

  /* ───────────── 공통 상태 머신 ───────────── */
  function create(canvas, opts) {
    opts = opts || {};
    var listeners = opts.onEvent || function () {};
    var renderer = null;
    var mode = "3d";
    var state = {
      phase: "idle", t: 0, step: -1, numbers: [], running: false,
      belly: 0, squat: 0, mouth: 0, blink: 0, headTurn: 0,
      done: false, speed: 1, current: 0, targetBall: null, target: null, hop: 0,
      squint: 0, lookUp: 0, move: 0
    };
    var currentIndex = 0;
    var ejectIndex = 0;
    var capturedInfo = null;
    var idleT = 0;

    var hook = {
      tick: function (dt) {
        if (!state.running) {
          /* v12: 번호 발급 전에도 연못가 돌 위에서 폴짝폴짝 — 착지하면 배가 출렁인다 */
          idleT += dt;
          var ih = (CORE && CORE.toadIdleHop) ? CORE.toadIdleHop(idleT)
            : { hop: 0, squat: 0, belly: 0, move: 0 };
          state.blink = blinkAt(idleT);
          state.hop = ih.hop;
          state.squat = Math.max(0, ih.squat);
          state.belly = Math.max(0, ih.belly);
          state.move = ih.move;
          state.mouth = 0;
          state.squint = 0.18;
          state.headTurn = Math.sin(idleT * 0.9) * 0.24;
          return;
        }
        var ph = PHASES[PHASE_INDEX[state.phase]];
        var dur = ph.dur / state.speed;
        state.t += dt;
        var p = Math.min(1, state.t / dur);
        if (state.phase === "idle") {
          state.headTurn = Math.sin(state.t * 1.5) * 0.75;
          state.mouth = 0; state.squat = 0; state.hop = 0; state.squint = 0; state.move = 0;
        } else if (state.phase === "look") {
          state.headTurn = Math.sin(state.t * 2.2) * 0.10;
          state.mouth = 0.08;
          state.squint = 0.55;
          state.hop = Math.sin(p * Math.PI) * 0.20;
          state.move = Math.sin(p * Math.PI) * 0.55;
        } else if (state.phase === "tongue") {
          state.mouth = 1; state.headTurn = 0.55; state.hop = 0; state.squint = 0.25;
          state.move = 0.55;
        } else if (state.phase === "retract") {
          state.mouth = 0.45; state.squint = 0.1;
          if (!capturedInfo && renderer.captureBall) capturedInfo = renderer.captureBall(state.current);
        } else if (state.phase === "swallow") {
          state.mouth = 1 - p;
          state.belly = Math.min(1, 0.34 + p * 0.66);
          state.squint = 0.9;
          if (renderer.swallowBall) renderer.swallowBall(p);
        } else if (state.phase === "strain") {
          /* v6: 덜덜 떨지 않고 배가 묵직하게 부풀며 힘을 모은다 */
          var swell = (CORE && CORE.toadStrainSwell) ? CORE.toadStrainSwell(p) : p * p * (3 - 2 * p);
          state.squat = 0.16 + swell * 0.62;
          state.mouth = 0.55 + swell * 0.25;
          state.belly = Math.min(1, 0.55 + swell * 0.45);
          state.squint = 0.9;
          state.move = 0.35;
        } else if (state.phase === "poop") {
          state.squat = 0.5 * (1 - p);
          state.mouth = 0;
          state.belly = Math.max(0, 1 - p * 1.2);
          state.squint = 0.4;
          state.move = 0.2;
        }
        state.blink = blinkAt(state.t);
        if (state.t >= dur) advance();
      }
    };

    var use3d = K.detectWebGL(canvas) && typeof THREE !== "undefined";
    var lastError = null;
    if (use3d) {
      try { renderer = build3D(canvas, hook, state); }
      catch (e) {
        lastError = e;
        renderer = null; use3d = false;
        try { console.warn("로또 3D 무대를 만들지 못해 2D로 그립니다:", e && e.message); } catch (err) {}
      }
    }
    if (!renderer) {
      mode = "2d";
      /* WebGL 컨텍스트가 이미 잡힌 캔버스에서는 2D 를 다시 얻을 수 없다 → 새 캔버스로 교체 */
      if (canvas && canvas.getContext) {
        var fresh = canvas.cloneNode(false);
        if (canvas.parentNode) canvas.parentNode.replaceChild(fresh, canvas);
        canvas = fresh;
      }
      renderer = build2D(canvas, hook, state);
    }

    function emit(type, data) {
      try { listeners(Object.assign({ type: type, mode: mode }, data || {})); } catch (e) {}
    }

    function enterPhase(phaseId) {
      state.phase = phaseId;
      state.t = 0;
      var num = state.numbers[currentIndex];
      state.current = num;
      /* v6: 문구는 코어 한 곳에서 — 응가(poop) 전에는 번호를 말하지 않는다 */
      var caption = (CORE && CORE.toadCaption) ? CORE.toadCaption(phaseId, num)
        : (phaseId === "poop" ? "💩 퐁! " + num + "번 등장!" : (TOAD_FALLBACK_CAPTIONS[phaseId] || ""));
      if (phaseId === "idle") {
        emit("msg", { text: caption, step: currentIndex });
      } else if (phaseId === "look") {
        if (renderer.pickTarget) renderer.pickTarget(num);
        state.squint = 0.5;
        emit("msg", { text: caption, step: currentIndex });
      } else if (phaseId === "tongue") {
        /* jump() 로 바로 혀 단계에 와도 목표 공이 있게 */
        if (!state.targetBall && renderer.pickTarget) renderer.pickTarget(num);
        emit("msg", { text: caption, step: currentIndex });
      } else if (phaseId === "retract") {
        capturedInfo = null;
        emit("msg", { text: caption, step: currentIndex });
      } else if (phaseId === "swallow") {
        /* v12: 삼키는 순간 유리 통 속 회오리가 빨라진다 */
        state.bubblePulse = 1;
        emit("msg", { text: caption, step: currentIndex });
        emit("swallow", { number: num, step: currentIndex });
      } else if (phaseId === "strain") {
        emit("msg", { text: caption, step: currentIndex });
      } else if (phaseId === "poop") {
        var cap = renderer.takeCaptured ? renderer.takeCaptured() : null;
        capturedInfo = null;
        if (renderer.ejectBall) renderer.ejectBall(num, ejectIndex, cap ? cap.mesh : null);
        ejectIndex++;
        emit("msg", { text: caption, step: currentIndex });
        emit("poop", { number: num, index: currentIndex });
      }
    }

    function advance() {
      var order = ["idle", "look", "tongue", "retract", "swallow", "strain", "poop"];
      var idx = order.indexOf(state.phase);
      if (idx < order.length - 1) {
        enterPhase(order[idx + 1]);
        return;
      }
      currentIndex++;
      if (currentIndex >= state.numbers.length) {
        state.running = false;
        state.done = true;
        state.phase = "idle";
        state.belly = 0;
        emit("done", { numbers: state.numbers.slice() });
        return;
      }
      enterPhase("idle");
    }

    function run(numbers, doneCb) {
      state.numbers = (numbers || []).slice(0, 6);
      state.running = true;
      state.done = false;
      state.belly = 0;
      state.hop = 0;
      state.squat = 0;
      state.headYawTarget = 0;
      idleT = 0;
      currentIndex = 0;
      ejectIndex = 0;
      capturedInfo = null;
      if (renderer.resetEjected) renderer.resetEjected();
      enterPhase("idle");
      if (doneCb) listeners = (function (old) {
        return function (ev) { old(ev); if (ev.type === "done") doneCb(ev); };
      })(listeners);
    }

    return {
      mode: mode,
      renderer: renderer,
      run: run,
      stop: function () { state.running = false; },
      state: state,
      setSpeed: function (v) { state.speed = speedValue(v); },
      jump: function (step, phaseId) {
        state.running = true;
        currentIndex = step;
        enterPhase(phaseId || "tongue");
      },
      resize: function () { if (renderer.resize) renderer.resize(); },
      dispose: function () { if (renderer.dispose) renderer.dispose(); }
    };
  }

  return { create: create, detectWebGL: K.detectWebGL, PHASES: PHASES, phases: PHASES };
})();

if (typeof window !== "undefined") window.LottoToad = ToadStage;

/* ═══════════════════════════════════════════════════════════════
   〰️ 2. 주파수 공명 — 드넓은 3D 우주 (v4: 은하 + 지구)
   · 한가운데 3D 지구본이 자전하고, 7.83Hz 슈만 공명 링이 바깥으로 퍼진다
   · 은하 나선팔에서는 1,420.4MHz 수소선 링이 중심으로 들어온다
   · 45개 번호 행성은 지구 주위 궤도를 뒤섞이며 떠돈다
   · 3/6/9Hz · 🎵 솔페지오 9음계(174~963Hz)를 고르면 그 파동이 두 바탕 위에 겹친다
   ═══════════════════════════════════════════════════════════════ */
var LottoUniverse = (function () {
  var K = Lotto3DKit;
  var CORE = (typeof window !== "undefined" && window.LottoCore) ? window.LottoCore : null;
  var TIMING = (CORE && CORE.UNIVERSE_TIMING) || { wave: 1.7, align: 1.5, total: 3.6, waves: 3 };
  var GALAXY_ROT = 0.55;
  var DRAW_BUDGET = 96;   /* v15: 프랙탈 필드 4장을 더해도 96 이하 */

  /* 주파수별 우주 색·속도 — v19: 369·639·963Hz 는 주파수 줄에서 빠지고
     아래 솔페지오 9음계(174~963Hz)의 제 색으로 빈다. */
  var STYLES = {
    3: { css: "#7cc4ff", hex: 0x7cc4ff, speed: 0.9, ring: 1 },
    6: { css: "#6ee7c8", hex: 0x6ee7c8, speed: 1.15, ring: 1.15 },
    9: { css: "#c4a7ff", hex: 0xc4a7ff, speed: 1.4, ring: 1.3 },
    cosmic: { css: "#ffd66b", hex: 0xffd66b, speed: 2.6, ring: 2.1, cosmic: true }
  };
  /* v4 바탕 두 우주 — 은하 수소선(보라·청록)과 지구 슈만 공명(에메랄드·파랑) */
  var EARTH_RING_HEX = 0x5cf0c0;
  var GALAXY_RING_HEX = 0xa98cff;
  function styleFor(hz) {
    if (STYLES[hz]) return STYLES[hz];
    /* v19 🎵 솔페지오 9음계 — 낮은 음(174 근본)은 느리고 붉게, 높은 음(963 왕관)은
       빠르고 푸르게. 한 음씩 넘어갈 때마다 무대의 파동 색과 박자가 함께 바뀐다. */
    var ss = (CORE && CORE.solfeggioProfile) ? CORE.solfeggioProfile(hz) : null;
    if (ss) {
      var so = (ss.order || 1) / 9;
      return {
        css: ss.color, hex: parseInt(String(ss.color).replace("#", ""), 16) || 0x9be8ff,
        speed: 0.85 + so * 1.75, ring: 1.0 + so * 1.1, solfeggio: ss.order
      };
    }
    /* v16 🪐 행성 고유주파수는 자기 색·자기 빠르기로 우주를 물들인다 */
    var pp = (CORE && CORE.planetProfile) ? CORE.planetProfile(hz) : null;
    if (pp) {
      var span = (pp.hz - 126.22) / (221.23 - 126.22);
      return {
        css: pp.color, hex: parseInt(String(pp.color).replace("#", ""), 16) || 0xffd66b,
        speed: 0.9 + span * 1.7, ring: 1.0 + span * 1.2, planet: pp.id
      };
    }
    return STYLES[3];
  }

  /* 목성 판 — 줄무늬와 대적점 (둥근 행성으로 보이게 원형으로 잘라낸다) */
  var _jupiterTex = null;
  function jupiterTexture() {
    if (_jupiterTex) return _jupiterTex;
    var S = 128;
    var c = K.canvas2d(S, S), g = c.getContext("2d");
    g.clearRect(0, 0, S, S);
    g.save();
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 1, 0, Math.PI * 2); g.clip();
    var bands = ["#e3b184", "#c98a52", "#f0d2ab", "#b9764a", "#e8c39a", "#c07f4c", "#ddab7c"];
    var bh = S / bands.length;
    for (var i = 0; i < bands.length; i++) {
      g.fillStyle = bands[i];
      g.fillRect(0, i * bh, S, bh + 1);
    }
    g.globalAlpha = 0.28;
    g.fillStyle = "#fff4de";
    for (var k = 0; k < 4; k++) g.fillRect(0, 14 + k * 28, S, 4);
    g.globalAlpha = 1;
    var spot = g.createRadialGradient(86, 82, 1, 86, 82, 20);
    spot.addColorStop(0, "#d8553a");
    spot.addColorStop(0.7, "#b8412c");
    spot.addColorStop(1, "rgba(184,65,44,0)");
    g.fillStyle = spot;
    g.beginPath(); g.ellipse(86, 82, 21, 12, -0.12, 0, Math.PI * 2); g.fill();
    /* 가장자리 어둡게 — 입체감 */
    var rim = g.createRadialGradient(S * 0.36, S * 0.34, S * 0.18, S / 2, S / 2, S / 2);
    rim.addColorStop(0, "rgba(255,255,255,0.10)");
    rim.addColorStop(0.62, "rgba(255,255,255,0)");
    rim.addColorStop(1, "rgba(60,26,10,0.55)");
    g.fillStyle = rim;
    g.fillRect(0, 0, S, S);
    g.restore();
    _jupiterTex = new THREE.CanvasTexture(c);
    _jupiterTex.colorSpace = THREE.SRGBColorSpace;
    return _jupiterTex;
  }

  function build3D(canvas, opts) {
    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    var scene = new THREE.Scene();
    scene.background = null;
    scene.fog = new THREE.FogExp2(0x03040d, 0.012);
    var camera = new THREE.PerspectiveCamera(46, 1, 0.1, 400);
    var cam = { theta: 0.0, phi: 0.17, dist: 13.3, target: new THREE.Vector3(0, 0.05, 0) };
    scene.add(new THREE.AmbientLight(0x8fa8ff, 0.62));
    var glowLight = new THREE.PointLight(0x9fc4ff, 60, 60);
    glowLight.position.set(0, 6, 8);
    scene.add(glowLight);

    /* ── 별 3겹 ── */
    var starsFar = K.starField(1600, 45, 95, 0.55, 0xffffff, 0.9);
    var starsMid = K.starField(1000, 24, 46, 0.38, 0xffffff, 0.95);
    var starsNear = K.starField(520, 10, 23, 0.26, 0xffffff, 1);
    var starLayers = [starsFar, starsMid, starsNear];
    for (var sl = 0; sl < starLayers.length; sl++) scene.add(starLayers[sl]);

    /* ── 나선 은하수 ── */
    var galGeo = new THREE.BufferGeometry();
    var galPos = [], galCol = [];
    var gc = new THREE.Color();
    for (var gi = 0; gi < 2600; gi++) {
      var arm = gi % 3;
      var gr = 1.4 + Math.pow(gi / 2600, 0.75) * 17;
      var ga = arm * (Math.PI * 2 / 3) + gr * 0.52 + (Math.random() - 0.5) * 0.5;
      galPos.push(Math.cos(ga) * gr, (Math.random() - 0.5) * 0.9 - 3.4, Math.sin(ga) * gr);
      var pick = Math.random();
      gc.set(pick < 0.25 ? 0xffd9a0 : (pick < 0.62 ? 0x9fc4ff : 0xd9c4ff));
      gc.multiplyScalar(0.45 + Math.random() * 0.55);
      galCol.push(gc.r, gc.g, gc.b);
    }
    galGeo.setAttribute("position", new THREE.Float32BufferAttribute(galPos, 3));
    galGeo.setAttribute("color", new THREE.Float32BufferAttribute(galCol, 3));
    var galaxy = new THREE.Points(galGeo, new THREE.PointsMaterial({
      size: 0.08, vertexColors: true, transparent: true, opacity: 0.9,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
      map: K.glowTexture("star", "rgba(255,255,255,0.95)", "rgba(255,255,255,0.55)"), alphaTest: 0.01
    }));
    galaxy.rotation.x = -1.15;
    galaxy.position.y = 1.4;
    scene.add(galaxy);

    /* ── 성운 ──(드로우콜 예산을 지키려고 4장만) */
    var nebulas = [];
    var nebSpec = [
      { c: "#5b2d9e", s: 34, x: -18, y: 6, z: -22 },
      { c: "#124a7a", s: 30, x: 20, y: -4, z: -18 },
      { c: "#7a2a55", s: 26, x: 6, y: 10, z: -30 },
      { c: "#3a2a7a", s: 40, x: 2, y: 2, z: -40 }
    ];
    for (var nb = 0; nb < nebSpec.length; nb++) {
      var ns = nebSpec[nb];
      var sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: K.nebulaTexture(nb + 7, ns.c + "", ns.c + ""),
        transparent: true, opacity: 0.42, depthWrite: false, blending: THREE.AdditiveBlending
      }));
      sp.scale.set(ns.s, ns.s, 1);
      sp.position.set(ns.x, ns.y, ns.z);
      sp.userData.rot = Math.random() * Math.PI * 2;
      scene.add(sp);
      nebulas.push(sp);
    }

    /* ── 🌍 3D 지구본 + 전리층 오라 (v4) ──
       푸른 바다·대륙·구름이 감싼 입체 지구가 천천히 자전한다.
       지구는 메시 3장(바다+대륙 / 구름 / 대기권) + 오라 스프라이트 1장 = 드로우콜 4. */
    var EARTH_R = 1.42;
    var earthGroup = new THREE.Group();
    earthGroup.rotation.z = 23.4 * Math.PI / 180;
    scene.add(earthGroup);
    var earthMesh = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R, 48, 32),
      new THREE.MeshPhongMaterial({
        map: K.earthTexture(), shininess: 26, specular: 0x2f5b8a,
        emissive: 0x0c2c4e, emissiveIntensity: 1.0
      })
    );
    earthGroup.add(earthMesh);
    var cloudMesh = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R * 1.018, 40, 26),
      new THREE.MeshLambertMaterial({ map: K.cloudTexture(), transparent: true, opacity: 0.5, depthWrite: false })
    );
    earthGroup.add(cloudMesh);
    var airMesh = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R * 1.17, 32, 22),
      new THREE.MeshBasicMaterial({
        color: 0x54b6ff, transparent: true, opacity: 0.16,
        side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false
      })
    );
    earthGroup.add(airMesh);
    var ionoGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: K.glowTexture("iono", "rgba(140,230,255,0.62)", "rgba(80,140,255,0.24)"),
      transparent: true, opacity: 0.46, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    ionoGlow.scale.set(5.2, 5.2, 1);
    scene.add(ionoGlow);
    var sunLight = new THREE.DirectionalLight(0xe2f1ff, 2.1);
    sunLight.position.set(7, 5, 9);
    scene.add(sunLight);

    /* ── 궤도 고리 ── */
    var ringMats = [];
    var orbitRings = [];
    var ringR = [3.4, 5.5, 7.8];
    for (var ori = 0; ori < ringR.length; ori++) {
      var rm = new THREE.MeshBasicMaterial({
        color: 0x9fc4ff, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending
      });
      var rg = new THREE.Mesh(new THREE.TorusGeometry(ringR[ori], 0.012 + ori * 0.004, 6, 96), rm);
      rg.rotation.x = Math.PI / 2 + (ori - 1) * 0.16;
      rg.rotation.z = ori * 0.4;
      scene.add(rg);
      ringMats.push(rm);
      orbitRings.push(rg);
    }

    /* ── 번호 행성 45개 (Sprite — 숫자가 늘 읽힌다) ── */
    var nodes = [];
    var nodeGroup = new THREE.Group();
    scene.add(nodeGroup);
    for (var n = 1; n <= 45; n++) {
      var css = (CORE ? CORE.ballColor(n) : "#ffd66b");
      var tex = K.nodeTexture(n, css, false);
      var mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.96, depthWrite: false });
      var sp = new THREE.Sprite(mat);
      sp.scale.set(1.05, 1.05, 1);
      sp.position.set(0, 0, 0);
      nodeGroup.add(sp);
      nodes.push({ n: n, sprite: sp, mat: mat, css: css, tex: tex, texGold: K.nodeTexture(n, css, true), energy: 0, yawOff: Math.random() * 6.28 });
    }

    /* ── 파동 링 두 겹 (v4) ──
       🌍 지구 슈만 공명 7.83Hz — 지구에서 바깥으로 퍼지는 에메랄드 링 6장
       🌌 은하 수소선 1,420.4MHz — 은하 바깥에서 중심으로 들어오는 보라 링 4장
       합계 10장. 드로우콜 예산(55~70) 안에서 두 바탕 파동이 동시에 맥동한다. */
    var waveGeo = new THREE.RingGeometry(0.953, 1.0, 84);
    function makeWaveRing(color, opacity, kind) {
      var mat = new THREE.MeshBasicMaterial({
        color: color, transparent: true, opacity: 0, side: THREE.DoubleSide,
        depthWrite: false, blending: THREE.AdditiveBlending
      });
      var mesh = new THREE.Mesh(waveGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      return { mesh: mesh, mat: mat, t: 0, alive: false, kind: kind, strength: 1, spin: Math.random() > 0.5 ? 1 : -1 };
    }
    var earthRings = [], galaxyRings = [];
    for (var eri = 0; eri < 6; eri++) {
      var erg = makeWaveRing(EARTH_RING_HEX, 0.5, "earth");
      erg.mesh.rotation.x = -Math.PI / 2 + 0.52 + (eri % 3 - 1) * 0.1;
      erg.mesh.rotation.y = eri * 0.4;
      earthRings.push(erg);
    }
    for (var gri = 0; gri < 4; gri++) {
      var grg = makeWaveRing(GALAXY_RING_HEX, 0.42, "galaxy");
      grg.mesh.rotation.x = -Math.PI / 2 + 0.35 + (gri % 2) * 0.42;
      grg.mesh.rotation.z = gri * 0.7;
      galaxyRings.push(grg);
    }
    var wavePool = earthRings.concat(galaxyRings);

    /* ── 🎯 v13: 직전 회차 당첨번호 자리의 잔향 링 ──
       당첨 6개＋보너스가 떠 있는 자리마다 고유 주파수 코드의 링이 은은하게 번진다.
       인스턴스 1장으로 묶어 드로우콜은 1장만 는다. */
    var echoInfo = (CORE && CORE.echoInfo) ? CORE.echoInfo() : null;
    var echoItems = (echoInfo && echoInfo.active) ? echoInfo.codes.slice() : [];
    var echoDummy = new THREE.Object3D();
    var echoRings = null;
    if (echoItems.length) {
      var echoRingGeo = new THREE.RingGeometry(0.84, 1.0, 42);
      var echoRingMat = new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.6, side: THREE.DoubleSide,
        depthWrite: false, blending: THREE.AdditiveBlending
      });
      echoRings = new THREE.InstancedMesh(echoRingGeo, echoRingMat, echoItems.length);
      echoRings.frustumCulled = false;
      var echoTint = new THREE.Color();
      for (var ei2 = 0; ei2 < echoItems.length; ei2++) {
        echoTint.set(echoItems[ei2].color || "#ffd66b");
        if (echoRings.setColorAt) echoRings.setColorAt(ei2, echoTint);
        echoRings.setMatrixAt(ei2, echoDummy.matrix);
      }
      if (echoRings.instanceColor) echoRings.instanceColor.needsUpdate = true;
      scene.add(echoRings);
    }

    /* ── 🌀 v15: 프랙탈 우주 필드 — 은하 나선팔 · 황금각 소용돌이 · 45개 공 파문 (4 드로우콜) ── */
    var fractal = K.fractalField(scene, {
      camera: camera, color: "#ffd66b", macroY: -3.4, macroRadius: 2.2,
      midY: 0.35, midRadius: 2.0, lineRadius: 1.5, ringRadius: 6.2, ringY: 0.1, ringBase: 0.16
    });

    /* ── 🪐 v16: 작은 태양계 — 10개 천체가 자기 고유주파수로 공전한다 ──
       천체(InstancedMesh 1) · 태양(1) · 코로나(1) · 목성 판(1) · 토성 고리(1)
       · 궤도선(LineSegments 1) · 달 궤도(1) · 행성 파문(InstancedMesh 1) · 이름 라벨 9 = 17장.
       실제 AU 를 압축해 수성 1.71 ~ 해왕성 5.15 — 45개 번호 공(3.1~7.4) 사이에 들어간다. */
    var SOLAR = (CORE && CORE.planetSpec) ? CORE.planetSpec() : [];
    var solarGroup = new THREE.Group();
    solarGroup.name = "solarSystem";
    scene.add(solarGroup);
    var planetDummy = new THREE.Object3D();
    var pWaveDummy = new THREE.Object3D();
    var planetTint = new THREE.Color();
    var planetGeo = new THREE.SphereGeometry(1, 20, 14);
    var planetMesh = new THREE.InstancedMesh(planetGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), Math.max(1, SOLAR.length));
    planetMesh.frustumCulled = false;
    for (var spi = 0; spi < SOLAR.length; spi++) {
      planetTint.set(SOLAR[spi].color);
      if (planetMesh.setColorAt) planetMesh.setColorAt(spi, planetTint);
      planetDummy.position.set(0, -999, 0);
      planetDummy.scale.setScalar(0.001);
      planetDummy.updateMatrix();
      planetMesh.setMatrixAt(spi, planetDummy.matrix);
    }
    if (planetMesh.instanceColor) planetMesh.instanceColor.needsUpdate = true;
    solarGroup.add(planetMesh);

    /* 태양 — 따뜻한 구체 + 코로나 (중심 발광 항성) */
    var sunMesh = new THREE.Mesh(new THREE.SphereGeometry(0.46, 24, 16), new THREE.MeshBasicMaterial({ color: 0xffe9a8 }));
    solarGroup.add(sunMesh);
    var sunCorona = new THREE.Sprite(new THREE.SpriteMaterial({
      map: K.glowTexture("solarSun", "rgba(255,248,210,1)", "rgba(255,170,52,0.55)"),
      transparent: true, opacity: 0.92, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    sunCorona.scale.set(1.8, 1.8, 1);
    solarGroup.add(sunCorona);

    /* 목성 — 줄무늬와 대적점이 보이는 판 (드는 콜 1) */
    var jupiterPl = null, saturnPl = null;
    for (var sfi = 0; sfi < SOLAR.length; sfi++) {
      if (SOLAR[sfi].id === "jupiter") jupiterPl = SOLAR[sfi];
      if (SOLAR[sfi].id === "saturn") saturnPl = SOLAR[sfi];
    }
    var jupiterSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: jupiterTexture(), transparent: true, opacity: 0.98, depthWrite: false
    }));
    solarGroup.add(jupiterSprite);
    /* 토성 — 고리 */
    var saturnRing = new THREE.Mesh(new THREE.RingGeometry(1.25, 2.05, 48), new THREE.MeshBasicMaterial({
      color: new THREE.Color(saturnPl ? saturnPl.color : "#e6cf8a"), transparent: true, opacity: 0.62,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    saturnRing.rotation.x = 1.18;
    solarGroup.add(saturnRing);

    /* 궤도선 — 천체마다 색이 다른 한 장의 LineSegments (달은 지구를 따라가므로 따로) */
    var orbVerts = [], orbCols = [];
    var ORB_SEG = 90;
    function orbitPointOf(pl, ang) {
      var rr = pl.radius * (1 - pl.ecc * Math.cos(ang));
      var ox = Math.cos(ang) * rr, oz = Math.sin(ang) * rr;
      return { x: ox, y: oz * Math.sin(pl.incl), z: oz * Math.cos(pl.incl) };
    }
    for (var oi = 0; oi < SOLAR.length; oi++) {
      var opl = SOLAR[oi];
      if (!opl.radius || opl.moonOf) continue;
      var ocol = new THREE.Color(opl.color);
      for (var ok = 0; ok < ORB_SEG; ok++) {
        var a1 = (ok / ORB_SEG) * Math.PI * 2, a2 = ((ok + 1) / ORB_SEG) * Math.PI * 2;
        var q1 = orbitPointOf(opl, a1), q2 = orbitPointOf(opl, a2);
        orbVerts.push(q1.x, q1.y, q1.z, q2.x, q2.y, q2.z);
        orbCols.push(ocol.r * 0.7, ocol.g * 0.7, ocol.b * 0.7, ocol.r * 0.7, ocol.g * 0.7, ocol.b * 0.7);
      }
    }
    var orbitGeo = new THREE.BufferGeometry();
    orbitGeo.setAttribute("position", new THREE.Float32BufferAttribute(orbVerts, 3));
    orbitGeo.setAttribute("color", new THREE.Float32BufferAttribute(orbCols, 3));
    var orbitLines = new THREE.LineSegments(orbitGeo, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.34, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    solarGroup.add(orbitLines);

    /* 달 궤도 — 지구를 따라다니는 얇은 고리 */
    var moonOrbit = new THREE.Mesh(new THREE.RingGeometry(0.985, 1.0, 36), new THREE.MeshBasicMaterial({
      color: 0xd8dfe9, transparent: true, opacity: 0.45, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    moonOrbit.rotation.x = -Math.PI / 2;
    solarGroup.add(moonOrbit);

    /* 행성 파문 — 고유주파수 박자로 퍼지는 미세 링 (InstancedMesh 1) */
    var planetWaveGeo = new THREE.RingGeometry(0.82, 1.0, 26);
    var planetWaves = new THREE.InstancedMesh(planetWaveGeo, new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.34, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending
    }), Math.max(1, SOLAR.length));
    planetWaves.frustumCulled = false;
    for (var pwi = 0; pwi < SOLAR.length; pwi++) {
      planetTint.set(SOLAR[pwi].color);
      if (planetWaves.setColorAt) planetWaves.setColorAt(pwi, planetTint);
      planetDummy.position.set(0, -999, 0);
      planetDummy.scale.setScalar(0.001);
      planetDummy.updateMatrix();
      planetWaves.setMatrixAt(pwi, planetDummy.matrix);
    }
    if (planetWaves.instanceColor) planetWaves.instanceColor.needsUpdate = true;
    solarGroup.add(planetWaves);

    /* 행성 이름 라벨 — 숫자 공과 달리 작고 은은하게 (달은 지구 옆이라 생략) */
    var planetLabels2 = [];
    for (var lbl = 0; lbl < SOLAR.length; lbl++) {
      var lpl = SOLAR[lbl];
      if (lpl.moonOf) { planetLabels2.push(null); continue; }
      var lmat2 = new THREE.SpriteMaterial({
        map: K.labelTexture("plabel-" + lpl.id, lpl.emoji + " " + lpl.name, lpl.color),
        transparent: true, opacity: 0.72, depthWrite: false, depthTest: false
      });
      var lspr = new THREE.Sprite(lmat2);
      lspr.scale.set(2.0, 0.5, 1);
      lspr.renderOrder = 4;
      solarGroup.add(lspr);
      planetLabels2.push({ pl: lpl, sprite: lspr, mat: lmat2 });
    }

    var earthNow = new THREE.Vector3(0, 0, 0);
    var EARTH_GLOBE_SCALE = (SOLAR.length ? (planetSpecById("earth") || { size: 0.26 }).size : 0.26) / EARTH_R;
    function planetSpecById(id) {
      for (var z = 0; z < SOLAR.length; z++) if (SOLAR[z].id === id) return SOLAR[z];
      return null;
    }
    earthGroup.scale.setScalar(EARTH_GLOBE_SCALE);

    /* ── 카메라 ── */
    function updateCamera() {
      var x = cam.target.x + cam.dist * Math.sin(cam.theta) * Math.cos(cam.phi);
      var y = cam.target.y + cam.dist * Math.sin(cam.phi);
      var z = cam.target.z + cam.dist * Math.cos(cam.theta) * Math.cos(cam.phi);
      camera.position.set(x, y, z);
      camera.lookAt(cam.target);
    }
    updateCamera();
    var orbit = K.attachOrbit(canvas, cam, updateCamera, { minDist: 7.0, maxDist: 30, minPhi: -0.45, maxPhi: 1.1 });

    /* ── 상태 ── */
    var state = {
      hz: 3, cosmic: false, playing: false, t: 0, aligned: false, done: false,
      selected: [], energy: {}, formation: [], active: true, planet: null
    };
    var startPos = {};
    var raf = null;
    var last = 0;
    /* 바탕 파동은 발급을 누르지 않아도 계속 맥동한다 */
    var nextEarth = 0.25, nextGalaxy = 1.1;

    function fireEarth(count, strength) {
      var used = 0;
      for (var w = 0; w < earthRings.length && used < count; w++) {
        var ww = earthRings[w];
        if (ww.alive) continue;
        ww.alive = true;
        ww.t = -used * 0.12;
        ww.strength = strength || 1;
        ww.mesh.visible = true;
        ww.mat.opacity = 0.5 * ww.strength;
        ww.mesh.position.set(earthNow.x, earthNow.y + 0.02, earthNow.z);
        ww.mesh.scale.setScalar(1.7);
        used++;
      }
    }
    function fireGalaxy(count, strength) {
      var used = 0;
      for (var w = 0; w < galaxyRings.length && used < count; w++) {
        var ww = galaxyRings[w];
        if (ww.alive) continue;
        ww.alive = true;
        ww.t = -used * 0.2;
        ww.strength = strength || 1;
        ww.mesh.visible = true;
        ww.mat.opacity = 0.42 * ww.strength;
        ww.mesh.scale.setScalar(15);
        used++;
      }
    }
    function burst(color, strength) {
      fireEarth(3, strength);
      fireGalaxy(2, strength);
    }

    function computeFormation() {
      camera.updateMatrixWorld();
      var right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      var up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
      var fwd = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2).negate().normalize();
      var base = cam.target.clone().addScaledVector(fwd, -6.2);
      /* 화면 폭에 맞춰 6개 간격을 조절한다 — 좁은 폰에서도 바깥 공이 잘리지 않게 */
      var distToForm = Math.max(2.5, cam.dist - 6.2);
      var halfW = Math.tan((camera.fov * Math.PI / 180) / 2) * distToForm * (camera.aspect || 1);
      var spread = Math.min(1.32, Math.max(0.62, (halfW * 0.84) / 2.5));
      var out = [];
      for (var i = 0; i < 6; i++) {
        var arc = (i - 2.5) / 2.5;
        out.push(base.clone()
          .addScaledVector(right, (i - 2.5) * spread)
          .addScaledVector(up, 0.5 * Math.cos(arc * 1.15) - 0.5)
          .addScaledVector(fwd, Math.abs(arc) * -0.45));
      }
      return out;
    }

    function play(result, doneCb) {
      state.hz = result.hz;
      state.cosmic = !!result.cosmic;
      state.selected = result.numbers.slice();
      state.energy = result.energy || {};
      state.playing = true;
      state.aligned = false;
      state.done = false;
      state.t = 0;
      state.formation = computeFormation();
      /* v16: 선택한 행성이 있으면 그 천체가 빛나며 맥동한다 */
      state.planet = result.planet ? result.planet.id : ((CORE && CORE.planetProfile) ? (function () { var _p = CORE.planetProfile(result.hz); return _p ? _p.id : null; })() : null);
      startPos = {};
      var st = styleFor(state.hz);
      for (var i = 0; i < state.selected.length; i++) {
        var nd = nodes[state.selected[i] - 1];
        startPos[state.selected[i]] = nd.sprite.position.clone();
        nd.mat.map = nd.texGold;
        nd.mat.needsUpdate = true;
        nd.sprite.scale.setScalar(1.35);
      }
      burst(st.hex, 1.25);
      if (state.cosmic) {
        /* 🌍🌌 순수 공명 — 은하와 지구 두 바탕 파동이 동시에 터진다 */
        fireGalaxy(3, 1.8);
        fireEarth(3, 1.8);
      }
      if (doneCb) state.onDone = doneCb;
      cam.dist = Math.max(11.2, cam.dist);
      updateCamera();
    }

    function idle() {
      state.playing = false;
      state.aligned = false;
      state.done = false;
      state.selected = [];
      state.energy = {};
      for (var i = 0; i < nodes.length; i++) {
        nodes[i].mat.map = nodes[i].tex;
        nodes[i].mat.opacity = 0.96;
        nodes[i].mat.needsUpdate = true;
      }
    }

    function setHz(hz) {
      var known = STYLES[hz] || (CORE && CORE.isPlanetHz && CORE.isPlanetHz(hz)) || (CORE && CORE.isSolfeggioHz && CORE.isSolfeggioHz(hz));
      state.hz = known ? hz : 3;
      state.cosmic = !!styleFor(state.hz).cosmic;
      var pp = (CORE && CORE.planetProfile) ? CORE.planetProfile(state.hz) : null;
      state.planet = pp ? pp.id : null;
      var st = styleFor(state.hz);
      for (var i = 0; i < ringMats.length; i++) ringMats[i].color.setHex(st.hex);
      ionoGlow.material.color.setHex(state.cosmic ? 0x8ff0d8 : st.hex);
      for (var er2 = 0; er2 < earthRings.length; er2++) earthRings[er2].mat.color.setHex(EARTH_RING_HEX);
      for (var gr2 = 0; gr2 < galaxyRings.length; gr2++) galaxyRings[gr2].mat.color.setHex(GALAXY_RING_HEX);
      fractal.setColor(st.css);
    }

    function tick(dt, time) {
      var st = styleFor(state.hz);
      if (state.playing) state.t += dt;
      var t = state.t;
      var alignStart = TIMING.wave * 0.75;
      var alignP = K.clamp((t - alignStart) / TIMING.align, 0, 1);

      for (var i = 0; i < nodes.length; i++) {
        var nd = nodes[i];
        var selected = state.playing && state.selected.indexOf(nd.n) >= 0;
        var e = state.energy[nd.n] || 0;
        if (selected) {
          var idx = state.selected.indexOf(nd.n);
          var from = startPos[nd.n] || nd.sprite.position;
          var p = K.easeOut(alignP);
          var target = state.formation[idx] || from;
          nd.sprite.position.set(
            K.lerp(from.x, target.x, p),
            K.lerp(from.y, target.y, p) + Math.sin(p * Math.PI) * 1.1,
            K.lerp(from.z, target.z, p)
          );
          if (p >= 0.98) {
            nd.sprite.position.y += Math.sin(time * 1.6 + idx) * 0.06;
            nd.sprite.position.x += Math.sin(time * 0.9 + idx * 2) * 0.03;
          }
          var pulse = 1 + Math.sin(time * 4 + idx) * 0.05;
          nd.sprite.scale.setScalar((1.02 + 0.22 * p) * pulse);
          nd.mat.opacity = 1;
        } else {
          var pos = K.orbitPos(nd.n, time * st.speed * 0.9 + nd.yawOff * 0.15, state.hz);
          nd.sprite.position.set(pos.x, pos.y, pos.z);
          var dim = state.playing && alignP > 0.2 ? 0.22 : 0.96;
          nd.mat.opacity = dim;
          nd.sprite.scale.setScalar(0.76 + e * 0.5 + (state.playing ? 0 : Math.sin(time * 1.4 + nd.n) * 0.035));
        }
      }

      /* 파동 링 — 지구는 바깥으로, 은하는 중심으로 */
      nextEarth -= dt;
      if (nextEarth <= 0) { fireEarth(state.playing ? 2 : 1, state.playing ? 1.2 : 0.85); nextEarth = state.playing ? 0.5 : 0.85; }
      nextGalaxy -= dt;
      if (nextGalaxy <= 0) { fireGalaxy(state.playing ? 2 : 1, state.playing ? 1.3 : 0.85); nextGalaxy = state.playing ? 0.9 : 2.4; }
      for (var w = 0; w < wavePool.length; w++) {
        var ww = wavePool[w];
        if (!ww.alive) continue;
        ww.t += dt;
        if (ww.t < 0) continue;
        if (ww.kind === "earth") {
          var life = ww.t / 1.6;
          if (life >= 1) { ww.alive = false; ww.mesh.visible = false; ww.mat.opacity = 0; continue; }
          ww.mesh.scale.setScalar(1.7 + life * 15 * st.ring);
          ww.mat.opacity = (1 - life) * 0.78 * ww.strength;
        } else {
          var glife = ww.t / 2.6;
          if (glife >= 1) { ww.alive = false; ww.mesh.visible = false; ww.mat.opacity = 0; continue; }
          ww.mesh.scale.setScalar(Math.max(4.2, 15 - glife * 11));
          ww.mat.opacity = Math.sin(glife * Math.PI) * 0.55 * ww.strength;
          ww.mesh.rotation.z += dt * 0.05 * ww.spin;
        }
      }

      /* 🎯 v13: 잔향 링 — 당첨번호가 떠 있는 자리에서 코드 빛으로 번진다 */
      if (echoRings) {
        for (var eq = 0; eq < echoItems.length; eq++) {
          var eit = echoItems[eq];
          var end = nodes[eit.n - 1];
          if (!end) continue;
          var life = ((time * (0.22 + (eit.harmonic % 4) * 0.05) + eq * 0.137) % 1 + 1) % 1;
          var er3 = 0.20 + life * 0.52;   /* 당첨 공을 감싸며 조금씩 번지는 잔향 링 */
          echoDummy.position.copy(end.sprite.position);
          echoDummy.quaternion.copy(camera.quaternion);
          echoDummy.scale.set(er3, er3, 1);
          echoDummy.updateMatrix();
          echoRings.setMatrixAt(eq, echoDummy.matrix);
        }
        echoRings.instanceMatrix.needsUpdate = true;
        echoRings.material.opacity = state.playing ? 0.5 : 0.72;
      }

      /* 🪐 v16 작은 태양계 — 10개 천체가 자기 고유주파수 박자로 궤도를 돌고 맥동한다 */
      var earthPos = null;
      for (var si = 0; si < SOLAR.length; si++) {
        var sp2 = SOLAR[si];
        var pos2 = (CORE && CORE.planetOrbitPos) ? CORE.planetOrbitPos(sp2.id, time) : { x: 0, y: 0, z: 0 };
        if (!pos2) continue;
        var hot = !!(state.planet && state.planet === sp2.id);
        if (sp2.id === "sun") {
          planetDummy.position.set(0, 0, 0);
          planetDummy.quaternion.set(0, 0, 0, 1);
          planetDummy.scale.setScalar(0.001);
          planetDummy.updateMatrix();
          planetMesh.setMatrixAt(si, planetDummy.matrix);
          sunMesh.scale.setScalar(1 + 0.05 * Math.sin(time * 1.6) + (hot ? 0.18 : 0));
          sunCorona.scale.setScalar(1.8 + (hot ? 0.9 : 0) + 0.16 * Math.sin(time * sp2.pulse * 2.1));
          sunCorona.material.opacity = (hot ? 1 : 0.82) + 0.12 * Math.sin(time * 1.1);
        } else {
          var scl = sp2.size * (hot ? 1.5 + 0.16 * Math.sin(time * 5) : 1) * (1 + 0.05 * Math.sin(time * sp2.pulse * 2.4 + si));
          planetDummy.position.set(pos2.x, pos2.y, pos2.z);
          planetDummy.quaternion.set(0, 0, 0, 1);
          planetDummy.scale.setScalar(scl);
          planetDummy.updateMatrix();
          planetMesh.setMatrixAt(si, planetDummy.matrix);
          planetTint.set(sp2.color);
          if (hot) planetTint.multiplyScalar(1.35);
          if (planetMesh.setColorAt) planetMesh.setColorAt(si, planetTint);
          if (sp2.id === "earth") {
            earthPos = pos2;
            earthGroup.position.set(pos2.x, pos2.y, pos2.z);
            ionoGlow.position.copy(earthGroup.position);
          }
          if (sp2.id === "jupiter") {
            jupiterSprite.position.set(pos2.x, pos2.y, pos2.z);
            var js = sp2.size * 2.15 * (hot ? 1.35 : 1);
            jupiterSprite.scale.set(js, js, 1);
          }
          if (sp2.id === "saturn") {
            saturnRing.position.set(pos2.x, pos2.y, pos2.z);
            saturnRing.rotation.z += dt * 0.25;
            saturnRing.scale.setScalar(sp2.size * (hot ? 1.3 : 1));
          }
        }
        /* 고유주파수 박자로 퍼지는 미세 파문 링 */
        var waveLife = ((time * sp2.pulse * 0.5 + si * 0.13) % 1 + 1) % 1;
        var wScale = (sp2.id === "sun" ? 0.55 : sp2.size) * (1.15 + waveLife * 2.7) * (hot ? 1.55 : 1);
        pWaveDummy.position.set(pos2.x, pos2.y, pos2.z);
        pWaveDummy.quaternion.copy(camera.quaternion);
        pWaveDummy.scale.set(wScale, wScale, 1);
        pWaveDummy.updateMatrix();
        planetWaves.setMatrixAt(si, pWaveDummy.matrix);
        /* 이름 라벨을 천체 위에 */
        var lab = planetLabels2[si];
        if (lab) {
          var labUp = (si % 2 === 0);
          var labY = sp2.id === "sun" ? 1.45 : (labUp ? sp2.size * 1.9 + 0.24 : -(sp2.size * 1.9 + 0.42));
          lab.sprite.position.set(pos2.x, pos2.y + labY, pos2.z);
          var ls = hot ? 1.35 : 1;
          lab.sprite.scale.set(2.0 * ls, 0.5 * ls, 1);
          lab.mat.opacity = hot ? 1 : 0.9;
        }
      }
      if (earthPos) {
        moonOrbit.position.set(earthPos.x, earthPos.y, earthPos.z);
        moonOrbit.scale.setScalar(planetSpecById("moon") ? planetSpecById("moon").radius : 0.24);
      }
      planetMesh.instanceMatrix.needsUpdate = true;
      if (planetMesh.instanceColor) planetMesh.instanceColor.needsUpdate = true;
      planetWaves.instanceMatrix.needsUpdate = true;
      planetWaves.material.opacity = 0.24 + 0.1 * Math.abs(Math.sin(time * 0.9));
      orbitLines.material.opacity = 0.28 + 0.08 * Math.abs(Math.sin(time * 0.4));

      /* 🌀 v15: 45개 공 주변 자기유사 파문 — 공을 따라다니며 φ 배로 맥동한다 */
      fractal.update(dt, time, function (i3) {
        var nd3 = nodes[i3];
        if (!nd3) return null;
        var sp3 = nd3.sprite;
        return {
          x: sp3.position.x, y: sp3.position.y, z: sp3.position.z,
          scale: (state.playing && state.selected.indexOf(nd3.n) >= 0) ? 1.25 : 1
        };
      }, camera);

      /* 은하·성운 회전 + 🌍 지구 자전(구름은 조금 더 빨리) */
      galaxy.rotation.y = time * 0.035 * st.speed;
      galaxy.rotation.x = -1.15 + Math.sin(time * 0.07) * 0.03;
      earthMesh.rotation.y += dt * (state.playing ? 0.16 : 0.075);
      cloudMesh.rotation.y += dt * (state.playing ? 0.23 : 0.105);
      earthMesh.rotation.x = Math.sin(time * 0.14) * 0.02;
      ionoGlow.scale.setScalar((5.2 + Math.sin(time * 1.15) * 0.28 + (state.playing ? 0.4 : 0)) * EARTH_GLOBE_SCALE);
      cloudMesh.material.opacity = 0.46 + Math.sin(time * 0.5) * 0.07;
      for (var nb = 0; nb < nebulas.length; nb++) {
        nebulas[nb].material.rotation = nebulas[nb].userData.rot + time * 0.01 * (nb % 2 ? -1 : 1);
        nebulas[nb].material.opacity = 0.36 + Math.sin(time * 0.3 + nb) * 0.06;
      }
      for (var r = 0; r < orbitRings.length; r++) {
        orbitRings[r].rotation.z += dt * 0.02 * (r + 1) * st.speed;
      }

      /* 진행 이벤트 */
      if (state.playing) {
        if (!state.aligned && t >= alignStart) {
          state.aligned = true;
          if (opts.onEvent) opts.onEvent({ type: "resonate", hz: state.hz, numbers: state.selected.slice() });
        }
        if (!state.done && t >= TIMING.total) {
          state.done = true;
          if (opts.onEvent) opts.onEvent({ type: "done", hz: state.hz, numbers: state.selected.slice() });
          if (state.onDone) { var cb = state.onDone; state.onDone = null; cb(); }
        }
      }
    }

    var dtf = 0.016;
    function render(time) {
      tick(dtf, time);
      if (!orbit.isDragging()) {
        camera.position.x += Math.sin(time * 0.12) * 0.002;
        camera.lookAt(cam.target);
      }
      for (var s = 0; s < starLayers.length; s++) starLayers[s].rotation.y = time * (0.004 + s * 0.006);
      renderer.render(scene, camera);
    }

    function resize() {
      var w = canvas.clientWidth || 360;
      var h = canvas.clientHeight || 240;
      if (w < 2 || h < 2) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(resize).observe(canvas);
    resize();

    function loop(now) {
      raf = requestAnimationFrame(loop);
      if (!state.active) return;
      var t = now / 1000;
      dtf = last ? Math.min(0.06, t - last) : 0.016;
      last = t;
      render(t);
    }
    raf = requestAnimationFrame(loop);

    return {
      mode: "3d", scene: scene, camera: camera, renderer: renderer, state: state,
      echo: { info: echoInfo, numbers: echoItems.map(function (c) { return c.n; }), rings: !!echoRings },
      fractal: { spec: fractal.spec, rings: fractal.ringCount, calls: fractal.calls, field: fractal },
      /* 🪐 v16 작은 태양계 — 천체 10개·궤도선·행성 파문·이름 라벨 (17 드로우콜) */
      solar: {
        bodies: SOLAR.length, calls: 17, spec: SOLAR, group: solarGroup,
        orbitLines: orbitLines, waves: planetWaves, ring: saturnRing, jupiter: jupiterSprite,
        planet: function () { return state.planet; }
      },
      play: play, idle: idle, setHz: setHz, burst: burst,
      pause: function () { state.active = false; last = 0; },
      resume: function () { state.active = true; last = 0; },
      setCamera: function (theta, phi, dist) { cam.theta = theta; cam.phi = phi; cam.dist = dist; updateCamera(); },
      stats: function () { return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, budget: DRAW_BUDGET }; },
      resize: resize,
      dispose: function () { if (raf) cancelAnimationFrame(raf); renderer.dispose(); }
    };
  }

  /* ── 2D 폴백: 화려한 우주 캔버스 ── */
  function build2D(canvas, opts) {
    var ctx = canvas.getContext("2d");
    var W = 0, H = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
    function resize() {
      W = canvas.clientWidth || 360; H = canvas.clientHeight || 240;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(resize).observe(canvas);

    var state = { hz: 3, cosmic: false, playing: false, t: 0, aligned: false, done: false, selected: [], energy: {}, active: true, planet: null };
    var stars = [];
    for (var s = 0; s < 190; s++) stars.push({ x: Math.random(), y: Math.random(), r: 0.6 + Math.random() * 1.6, ph: Math.random() * 6.28, layer: s % 3 });
    var startPos = {};
    var formation = [];
    var waves = [];
    /* 🎯 v13: 직전 회차 잔향 링을 그릴 당첨번호 코드 */
    var echo2d = (CORE && CORE.echoInfo) ? CORE.echoInfo() : null;
    var echo2dCodes = (echo2d && echo2d.active) ? echo2d.codes.slice() : [];

    /* 🌍 2D 지구본 — 자전하는 대륙과 구름, 전리층 오라 */
    var LANDS = [
      { lon: 0.0, lat: -0.30, w: 0.52, h: 0.30, c: "#3f7f4c" },
      { lon: 2.1, lat: 0.18, w: 0.62, h: 0.34, c: "#6f8248" },
      { lon: 3.7, lat: 0.42, w: 0.44, h: 0.24, c: "#5d7a44" },
      { lon: 4.6, lat: -0.35, w: 0.34, h: 0.26, c: "#8a7a4a" },
      { lon: 1.1, lat: 0.55, w: 0.48, h: 0.18, c: "#4f8551" },
      { lon: 5.5, lat: 0.05, w: 0.40, h: 0.30, c: "#3f7f4c" }
    ];
    function drawEarth(g, cx, cy, R, time) {
      /* 대기권 오라 */
      var aura = g.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.42);
      aura.addColorStop(0, "rgba(120,220,255,0.38)");
      aura.addColorStop(0.45, "rgba(80,160,255,0.16)");
      aura.addColorStop(1, "rgba(60,120,255,0)");
      g.fillStyle = aura;
      g.beginPath(); g.arc(cx, cy, R * 1.42, 0, Math.PI * 2); g.fill();

      /* 바다 */
      var sea = g.createRadialGradient(cx - R * 0.38, cy - R * 0.42, R * 0.15, cx, cy, R * 1.05);
      sea.addColorStop(0, "#9fe4ff");
      sea.addColorStop(0.35, "#2a8ed0");
      sea.addColorStop(0.78, "#0e4c85");
      sea.addColorStop(1, "#06203c");
      g.fillStyle = sea;
      g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill();

      /* 대륙 — 지구 둘레를 돌며 원 밖은 잘라낸다 */
      g.save();
      g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip();
      var spin = time * 0.16;
      for (var li = 0; li < LANDS.length; li++) {
        var L = LANDS[li];
        var lon = L.lon + spin;
        var face = Math.cos(lon);
        if (face <= 0.02) continue;
        var lx = cx + Math.sin(lon) * R * 0.92;
        var ly = cy - L.lat * R * 0.92;
        g.globalAlpha = Math.min(1, 0.35 + face * 0.75);
        g.fillStyle = L.c;
        g.beginPath();
        g.ellipse(lx, ly, R * L.w * (0.45 + face * 0.6), R * L.h, 0.4, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
      /* 구름 — 조금 더 빠르게 흐른다 */
      var cspin = time * 0.26;
      for (var ci = 0; ci < 5; ci++) {
        var clon = ci * 1.32 + cspin;
        var cface = Math.cos(clon);
        if (cface <= 0.05) continue;
        var cxx = cx + Math.sin(clon) * R * 0.88;
        var cyy = cy + Math.sin(ci * 1.7 + 0.6) * R * 0.62;
        g.globalAlpha = (0.18 + cface * 0.32).toFixed(3);
        g.fillStyle = "#ffffff";
        g.beginPath();
        g.ellipse(cxx, cyy, R * 0.34 * (0.4 + cface * 0.7), R * 0.13, 0.3, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
      /* 밤쪽 그늘 */
      var shade = g.createRadialGradient(cx + R * 0.45, cy + R * 0.42, R * 0.1, cx, cy, R * 1.05);
      shade.addColorStop(0, "rgba(0,10,28,0.55)");
      shade.addColorStop(0.55, "rgba(0,10,28,0.18)");
      shade.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = shade;
      g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill();
      /* 테두리 */
      g.strokeStyle = "rgba(150,230,255,0.55)";
      g.lineWidth = 1.2;
      g.beginPath(); g.arc(cx, cy, R - 0.4, 0, Math.PI * 2); g.stroke();
      g.restore();
    }

    /* 🪐 v16 2D 작은 태양계 — 3D 와 같은 궤도·박자·색을 캔버스로 그린다.
       궤도선 → 태양 → 10개 천체(목성 줄무늬·토성 고리·지구본 포함) → 고유주파수 파문 순서. */
    function drawSolar2D(g, cx, cy, scale, time) {
      var SOLAR2 = (CORE && CORE.planetSpec) ? CORE.planetSpec() : [];
      if (!SOLAR2.length) return;
      function proj(p) {
        var persp = 1 / (1 + p.z * 0.028);
        return { x: cx + p.x * scale * persp, y: cy - (p.y * 0.55 + p.z * 0.22) * scale * persp, s: persp };
      }
      function shapeAt(pl, ang) {
        var rr = pl.radius * (1 - pl.ecc * Math.cos(ang));
        var ox = Math.cos(ang) * rr, oz = Math.sin(ang) * rr;
        return { x: ox, y: oz * Math.sin(pl.incl), z: oz * Math.cos(pl.incl) };
      }
      /* 궤도선 */
      for (var oi = 0; oi < SOLAR2.length; oi++) {
        var opl = SOLAR2[oi];
        if (!opl.radius || opl.moonOf) continue;
        g.beginPath();
        for (var k = 0; k <= 48; k++) {
          var q = proj(shapeAt(opl, (k / 48) * Math.PI * 2));
          if (k === 0) g.moveTo(q.x, q.y); else g.lineTo(q.x, q.y);
        }
        g.strokeStyle = K.hexRgba(opl.color, 0.20);
        g.lineWidth = 1;
        g.stroke();
      }
      /* 태양 */
      var sunPl = null;
      for (var si2 = 0; si2 < SOLAR2.length; si2++) if (SOLAR2[si2].id === "sun") sunPl = SOLAR2[si2];
      var sunR = Math.max(5, 0.46 * scale);
      var halo = g.createRadialGradient(cx, cy, 1, cx, cy, sunR * 4.2);
      halo.addColorStop(0, "rgba(255,248,214,0.95)");
      halo.addColorStop(0.28, "rgba(255,206,90,0.55)");
      halo.addColorStop(1, "rgba(255,150,40,0)");
      g.fillStyle = halo;
      g.beginPath(); g.arc(cx, cy, sunR * 4.2, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#fff3c2";
      g.beginPath(); g.arc(cx, cy, sunR, 0, Math.PI * 2); g.fill();
      /* 천체 */
      for (var pi2 = 0; pi2 < SOLAR2.length; pi2++) {
        var pl2 = SOLAR2[pi2];
        if (pl2.id === "sun") continue;
        var pos2 = (CORE && CORE.planetOrbitPos) ? CORE.planetOrbitPos(pl2.id, time) : null;
        if (!pos2) continue;
        var pt = proj(pos2);
        var hot = !!(state.planet && state.planet === pl2.id);
        var pr = Math.max(1.6, pl2.size * scale * pt.s) * (hot ? 1.35 : 1);
        /* 고유주파수 박자 파문 */
        var life = ((time * pl2.pulse * 0.5 + pi2 * 0.13) % 1 + 1) % 1;
        g.strokeStyle = K.hexRgba(pl2.color, ((1 - life) * (hot ? 0.6 : 0.34)).toFixed(3));
        g.lineWidth = hot ? 1.6 : 1;
        g.beginPath(); g.arc(pt.x, pt.y, pr * (1.25 + life * 2.7), 0, Math.PI * 2); g.stroke();
        if (pl2.id === "earth") {
          drawEarth(g, pt.x, pt.y, pr, time);
        } else if (pl2.id === "jupiter") {
          var jg = g.createRadialGradient(pt.x - pr * 0.3, pt.y - pr * 0.35, 1, pt.x, pt.y, pr);
          jg.addColorStop(0, "#f4dcb8"); jg.addColorStop(0.55, "#d9a066"); jg.addColorStop(1, "#a0663a");
          g.fillStyle = jg;
          g.beginPath(); g.arc(pt.x, pt.y, pr, 0, Math.PI * 2); g.fill();
          g.save();
          g.beginPath(); g.arc(pt.x, pt.y, pr, 0, Math.PI * 2); g.clip();
          g.globalAlpha = 0.45;
          g.fillStyle = "#8a4a2a";
          for (var bd = -2; bd <= 2; bd++) g.fillRect(pt.x - pr, pt.y + bd * pr * 0.42 - pr * 0.09, pr * 2, pr * 0.16);
          g.fillStyle = "#b8412c";
          g.beginPath(); g.ellipse(pt.x + pr * 0.34, pt.y + pr * 0.28, pr * 0.26, pr * 0.14, -0.1, 0, Math.PI * 2); g.fill();
          g.restore();
        } else {
          var pg = g.createRadialGradient(pt.x - pr * 0.32, pt.y - pr * 0.36, 1, pt.x, pt.y, pr);
          pg.addColorStop(0, "#ffffff");
          pg.addColorStop(0.45, pl2.color);
          pg.addColorStop(1, K.hexRgba(pl2.color, 0.35));
          g.fillStyle = pg;
          g.beginPath(); g.arc(pt.x, pt.y, pr, 0, Math.PI * 2); g.fill();
        }
        /* 토성 고리 */
        if (pl2.ring) {
          g.strokeStyle = K.hexRgba(pl2.color, hot ? 0.9 : 0.65);
          g.lineWidth = Math.max(1, pr * 0.34);
          g.beginPath();
          g.ellipse(pt.x, pt.y, pr * 1.75, pr * 0.62, -0.28, 0, Math.PI * 2);
          g.stroke();
        }
        /* 선택한 행성 — 이름과 Hz */
        if (hot) {
          g.font = "800 9px -apple-system, sans-serif";
          g.textAlign = "center";
          g.textBaseline = "bottom";
          g.fillStyle = "#ffffff";
          g.fillText(pl2.emoji + " " + pl2.name + " " + pl2.hz.toFixed(2) + "Hz", pt.x, pt.y - pr * 1.4 - 2);
        }
      }
    }

    function project(n, time, hz, scale, cx, cy) {
      var p = K.orbitPos(n, time, hz);
      var persp = 1 / (1 + p.z * 0.028);
      return {
        x: cx + p.x * scale * persp,
        y: cy - (p.y * 0.55 + p.z * 0.22) * scale * persp,
        r: 7.5 * persp,
        z: p.z,
        p: p
      };
    }

    function play(result, doneCb) {
      state.hz = result.hz;
      state.cosmic = !!result.cosmic;
      state.selected = result.numbers.slice();
      state.energy = result.energy || {};
      state.playing = true; state.t = 0; state.aligned = false; state.done = false;
      state.onDone = doneCb || null;
      state.planet = result.planet ? result.planet.id : ((CORE && CORE.planetProfile) ? (function () { var _p2 = CORE.planetProfile(result.hz); return _p2 ? _p2.id : null; })() : null);
      var cx = W / 2, cy = H / 2, scale = Math.min(W, H) / 12.5;
      formation = [];
      for (var i = 0; i < 6; i++) {
        formation.push({ x: cx + (i - 2.5) * W * 0.115, y: cy + 4 - Math.cos(((i - 2.5) / 2.5) * 1.2) * 10 });
      }
      startPos = {};
      for (var j = 0; j < state.selected.length; j++) {
        var n = state.selected[j];
        startPos[n] = project(n, performance.now() / 1000, state.hz, scale, cx, cy);
      }
      waves.length = 0;
      for (var w = 0; w < 3; w++) waves.push({ t: -w * 0.18, color: styleFor(state.hz).css });
    }

    function idle() { state.playing = false; state.selected = []; state.energy = {}; state.aligned = false; state.done = false; state.cosmic = false; }
    /* v19 🎵 솔페지오 — 한 음이 울릴 때마다 무대에 파동 한 겹을 보낸다 */
    function burst(color) {
      waves.push({ t: 0, color: color || styleFor(state.hz).css });
      if (waves.length > 6) waves.splice(0, waves.length - 6);
    }
    function setHz(hz) {
      var known = STYLES[hz] || (CORE && CORE.isPlanetHz && CORE.isPlanetHz(hz)) || (CORE && CORE.isSolfeggioHz && CORE.isSolfeggioHz(hz));
      state.hz = known ? hz : 3;
      state.cosmic = !!styleFor(state.hz).cosmic;
      var pp2 = (CORE && CORE.planetProfile) ? CORE.planetProfile(state.hz) : null;
      state.planet = pp2 ? pp2.id : null;
    }

    function draw(time) {
      var W2 = W, H2 = H, cx = W / 2, cy = H / 2;
      var st = styleFor(state.hz);
      ctx.clearRect(0, 0, W2, H2);
      /* 배경 성운 */
      var bg = ctx.createRadialGradient(cx, cy * 0.9, 10, cx, cy, Math.max(W2, H2) * 0.75);
      bg.addColorStop(0, "rgba(30,40,90,0.55)");
      bg.addColorStop(0.45, "rgba(12,16,42,0.9)");
      bg.addColorStop(1, "rgba(3,4,12,1)");
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W2, H2);
      var blobs = [[0.22, 0.3, "rgba(110,70,190,0.18)"], [0.78, 0.26, "rgba(40,110,190,0.16)"], [0.55, 0.75, "rgba(150,60,140,0.13)"]];
      for (var b = 0; b < blobs.length; b++) {
        var bx = blobs[b][0] * W2, by = blobs[b][1] * H2;
        var rg = ctx.createRadialGradient(bx, by, 2, bx, by, W2 * 0.42);
        rg.addColorStop(0, blobs[b][2]); rg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = rg;
        ctx.beginPath(); ctx.arc(bx, by, W2 * 0.42, 0, Math.PI * 2); ctx.fill();
      }
      /* 별 */
      for (var s = 0; s < stars.length; s++) {
        var sp = stars[s];
        var xx = ((sp.x + time * 0.004 * (1 + sp.layer)) % 1) * W2;
        var yy = sp.y * H2;
        ctx.globalAlpha = 0.25 + 0.55 * Math.abs(Math.sin(time * 0.9 + sp.ph));
        ctx.fillStyle = sp.layer === 2 ? "#ffe2a8" : (sp.layer === 1 ? "#bcd8ff" : "#ffffff");
        ctx.beginPath(); ctx.arc(xx, yy, sp.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      /* 은하수 소용돌이 */
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(time * 0.03 * st.speed);
      for (var arm = 0; arm < 3; arm++) {
        ctx.beginPath();
        for (var k = 0; k < 60; k++) {
          var rr = 12 + k * 2.6;
          var aa = arm * 2.1 + k * 0.09;
          var px = Math.cos(aa) * rr, py = Math.sin(aa) * rr * 0.42;
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = "rgba(160,190,255,0.10)";
        ctx.lineWidth = 8; ctx.stroke();
      }
      ctx.restore();
      /* 🌀 v15 프랙탈 — 황금각 137.5° 자기유사 소용돌이 3층 + 45개 공 주변 파문 */
      K.drawFractal2D(ctx, cx, cy, Math.min(W2, H2) * 0.62, time, st.css, { count: 45 });
      /* 🪐 v16 작은 태양계 — 태양·행성·궤도·고유주파수 파문 (3D 와 같은 사양) */
      drawSolar2D(ctx, cx, cy, Math.min(W2, H2) / 12.5, time);
      /* 🌍 7.83Hz 슈만 공명 — 지구에서 바깥으로 퍼지는 에메랄드 물결 */
      for (var ek = 0; ek < 3; ek++) {
        var elife = ((time * 0.55 + ek / 3) % 1);
        var erad = Math.min(W2, H2) * 0.15 + elife * Math.min(W2, H2) * 0.62;
        ctx.strokeStyle = "rgba(92,240,192," + ((1 - elife) * 0.55).toFixed(3) + ")";
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.ellipse(cx, cy, erad, erad * 0.36, 0, 0, Math.PI * 2); ctx.stroke();
      }
      /* 🌌 1,420.4MHz 은하 수소선 — 은하 바깥에서 중심으로 들어오는 보라 물결 */
      for (var gk = 0; gk < 3; gk++) {
        var glife = ((time * 0.26 + gk / 3) % 1);
        var grad2 = Math.min(W2, H2) * 0.95 * (1 - glife * 0.82);
        ctx.strokeStyle = "rgba(196,167,255," + (Math.sin(glife * Math.PI) * 0.45).toFixed(3) + ")";
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.ellipse(cx, cy, grad2, grad2 * 0.5, 0.35, 0, Math.PI * 2); ctx.stroke();
      }

      /* 파동 — 발급 순간의 충격파도 에메랄드로 */
      for (var w = waves.length - 1; w >= 0; w--) {
        var ww = waves[w];
        ww.t += 1 / 60;
        if (ww.t < 0) continue;
        var life = ww.t / 1.1;
        if (life >= 1) { waves.splice(w, 1); continue; }
        ctx.strokeStyle = ww.color;
        ctx.globalAlpha = (1 - life) * 0.55;
        ctx.lineWidth = 2;
        var rad = 16 + life * Math.min(W2, H2) * 0.9;
        ctx.beginPath(); ctx.ellipse(cx, cy, rad, rad * 0.55, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
      }

      /* 번호 행성 */
      var scale = Math.min(W2, H2) / 12.5;
      var alignP = state.playing ? Math.max(0, Math.min(1, (state.t - TIMING.wave * 0.75) / TIMING.align)) : 0;
      /* 🎯 v13: 잔향 링 — 직전 회차 당첨번호 자리에서 코드 빛이 번진다 */
      for (var en2 = 0; en2 < echo2dCodes.length; en2++) {
        var ec = echo2dCodes[en2];
        var ep = project(ec.n, time, state.hz, scale, cx, cy);
        for (var er4 = 0; er4 < 2; er4++) {
          var elife4 = ((time * (0.26 + (ec.harmonic % 4) * 0.06) + en2 * 0.11 + er4 * 0.5) % 1 + 1) % 1;
          var erad4 = ep.r * (0.9 + elife4 * 2.6);
          ctx.strokeStyle = K.hexRgba(ec.color || "#ffd66b", ((1 - elife4) * 0.5).toFixed(3));
          ctx.lineWidth = 1.4;
          ctx.beginPath(); ctx.arc(ep.x, ep.y, erad4, 0, Math.PI * 2); ctx.stroke();
        }
      }
      for (var n = 1; n <= 45; n++) {
        var sel = state.playing && state.selected.indexOf(n) >= 0;
        var pos = project(n, time, state.hz, scale, cx, cy);
        var e = state.energy[n] || 0;
        var x = pos.x, y = pos.y, r = pos.r + e * 3.2;
        if (sel) {
          var idx = state.selected.indexOf(n);
          var f = formation[idx] || { x: cx, y: cy };
          var pp = alignP * alignP * (3 - 2 * alignP);
          x = pos.x + (f.x - pos.x) * pp;
          y = pos.y + (f.y - pos.y) * pp - Math.sin(pp * Math.PI) * 24;
          r = 8 + pp * 6 + Math.sin(time * 4 + idx) * 0.8;
        }
        var alpha = sel ? 1 : (alignP > 0.2 ? 0.25 : 0.95);
        ctx.save();
        ctx.globalAlpha = alpha;
        if (sel || e > 0.4) {
          ctx.shadowColor = sel ? "rgba(255,214,107,0.95)" : "rgba(140,200,255,0.7)";
          ctx.shadowBlur = sel ? 18 : 8;
        }
        var g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, 1, x, y, r);
        g.addColorStop(0, "#ffffff");
        g.addColorStop(0.4, sel ? "#ffd66b" : (CORE ? CORE.ballColor(n) : "#8fd0ff"));
        g.addColorStop(1, "rgba(6,12,30,0.9)");
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = sel ? "#3a2600" : (n <= 10 || n >= 41 ? "#2a1f00" : "#ffffff");
        ctx.font = "800 " + Math.max(6, Math.round(r * 1.05)) + "px -apple-system, sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(String(n), x, y + 0.5);
        ctx.restore();
      }
      /* 공명 그물 */
      if (state.playing && alignP > 0.75 && state.selected.length === 6) {
        ctx.save();
        ctx.strokeStyle = "rgba(255,214,107,0.5)";
        ctx.lineWidth = 1;
        for (var i = 0; i < 6; i++) {
          var pi = formation[i];
          for (var j = i + 1; j < 6; j++) {
            var pj = formation[j];
            ctx.beginPath(); ctx.moveTo(pi.x, pi.y); ctx.lineTo(pj.x, pj.y); ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    var lastT = 0;
    var raf = null;
    function loop(now) {
      raf = requestAnimationFrame(loop);
      if (!state.active) return;
      var t = now / 1000;
      var dt = lastT ? Math.min(0.06, t - lastT) : 0.016;
      lastT = t;
      if (state.playing) {
        state.t += dt;
        if (!state.aligned && state.t >= TIMING.wave * 0.75) {
          state.aligned = true;
          if (opts.onEvent) opts.onEvent({ type: "resonate", hz: state.hz, numbers: state.selected.slice() });
        }
        if (!state.done && state.t >= TIMING.total) {
          state.done = true;
          if (opts.onEvent) opts.onEvent({ type: "done", hz: state.hz, numbers: state.selected.slice() });
          if (state.onDone) { var cb = state.onDone; state.onDone = null; cb(); }
        }
      }
      draw(t);
    }
    raf = requestAnimationFrame(loop);

    return {
      mode: "2d", state: state, play: play, idle: idle, setHz: setHz, burst: burst,
      echo: { info: echo2d, numbers: echo2dCodes.map(function (c) { return c.n; }), rings: echo2dCodes.length > 0 },
      fractal: { mode: "2d", spec: (CORE && CORE.fractalSpec) ? CORE.fractalSpec() : fractalSpecFallback(), rings: 45, calls: 0 },
      solar: {
        mode: "2d", bodies: (CORE && CORE.planetSpec) ? CORE.planetSpec().length : 10,
        spec: (CORE && CORE.planetSpec) ? CORE.planetSpec() : [], calls: 0,
        planet: function () { return state.planet; }
      },
      pause: function () { state.active = false; lastT = 0; },
      resume: function () { state.active = true; lastT = 0; },
      setCamera: function () {}, resize: resize,
      dispose: function () { if (raf) cancelAnimationFrame(raf); }
    };
  }

  function create(canvas, opts) {
    opts = opts || {};
    var lastError = null;
    /* v16: ?gl=0 으로 열면 WebGL 이 되는 브라우저에서도 2D 폴백 작은 태양계를 확인할 수 있다 */
    var force2d = false;
    try { force2d = /(?:^|[?&])gl=0(?:&|$)/.test(String((typeof window !== "undefined" && window.location && window.location.search) || "")); } catch (e) { force2d = false; }
    if (!force2d && K.detectWebGL(canvas) && typeof THREE !== "undefined") {
      try { return build3D(canvas, opts); }
      catch (e) {
        lastError = e;
        try { console.warn("우주 3D 무대를 만들지 못해 2D로 그립니다:", e && e.message); } catch (err) {}
      }
    }
    var fresh = canvas.cloneNode(false);
    if (canvas.parentNode) canvas.parentNode.replaceChild(fresh, canvas);
    var r = build2D(fresh, opts);
    r.error = lastError;
    return r;
  }

  return { create: create, STYLES: STYLES, styleFor: styleFor, TIMING: TIMING, DRAW_BUDGET: DRAW_BUDGET, jupiterTexture: jupiterTexture };
})();

if (typeof window !== "undefined") window.LottoUniverse = LottoUniverse;

/* ═══════════════════════════════════════════════════════════════
   ⚛️ 4. 1:1 공명 정밀 스캔 우주 무대 (v14)
   · 중앙 지구 · 은하수 바탕 위에 직전 회차 당첨번호 6개 공이 둘레에 선다
   · 한 번호씩 차분하게: 발신 공 주위로 후보 불꽃들이 명멸하며 360스텝 정밀 스캔
   · 가장 강하게 공명한 공 1개로 빛줄기가 뻗어 락온(Lock-on) — 공명도 % 는 HUD 에
   · 6쌍이 모두 락온되면 황금 공명 그물이 완성된다
   · WebGL 이 막히면 같은 장면을 2D 캔버스로 그린다 (드로우콜 예산 96 이하)
   ═══════════════════════════════════════════════════════════════ */
var LottoPair = (function () {
  var K = Lotto3DKit;
  var CORE = (typeof window !== "undefined" && window.LottoCore) ? window.LottoCore : null;
  var TIMING = (CORE && CORE.PAIR_TIMING) || { intro: 0.8, scan: 1.25, lock: 0.65 };
  var DRAW_BUDGET = 96;
  var MAX_SOURCES = 6;

  function makeState() {
    return {
      phase: "idle", t: 0, active: true, playing: false, done: true,
      index: -1, lockP: 0, progress: 0,
      pairs: [], sources: [], numbers: [], round: 0, steps: 0, candidates: 0,
      firedScan: -1, firedLock: -1, onDone: null
    };
  }
  function fire(opts, type, data) {
    if (!opts || typeof opts.onEvent !== "function") return;
    var ev = { type: type };
    if (data) for (var k in data) if (Object.prototype.hasOwnProperty.call(data, k)) ev[k] = data[k];
    try { opts.onEvent(ev); } catch (e) { /* 화면 이벤트는 무대를 멈추지 않는다 */ }
  }
  function angleOf(i, n) { return -Math.PI / 3 + (i / Math.max(1, n)) * Math.PI * 2; }
  function timeline(t, n) {
    if (CORE && CORE.pairTimeline) return CORE.pairTimeline(t, n, TIMING);
    var step = TIMING.scan + TIMING.lock, total = TIMING.intro + n * step;
    if (!(t > 0)) return { phase: "idle", index: -1, progress: 0, lockP: 0, total: total };
    if (t < TIMING.intro) return { phase: "intro", index: -1, progress: t / TIMING.intro, lockP: 0, total: total };
    var rel = t - TIMING.intro, i = Math.floor(rel / step);
    if (i >= n) return { phase: "done", index: n - 1, progress: 1, lockP: 1, total: total };
    var w = rel - i * step;
    if (w < TIMING.scan) return { phase: "scan", index: i, progress: w / TIMING.scan, lockP: 0, total: total };
    return { phase: "lock", index: i, progress: 1, lockP: K.clamp((w - TIMING.scan) / TIMING.lock, 0, 1), total: total };
  }
  function cssOf(n) { return (CORE && CORE.ballColor) ? CORE.ballColor(n) : "#ffd66b"; }
  function textOf(n) { return (CORE && CORE.ballTextColor) ? CORE.ballTextColor(n) : "#3a2a00"; }

  /* ── 3D ── */
  function build3D(canvas, opts) {
    var state = makeState();
    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;

    var scene = new THREE.Scene();
    scene.background = null;
    scene.fog = new THREE.FogExp2(0x030614, 0.014);
    var camera = new THREE.PerspectiveCamera(46, 1, 0.1, 200);
    var cam = { theta: 0, phi: 0.2, dist: 14.6, target: new THREE.Vector3(0, 0.05, 0) };
    scene.add(new THREE.AmbientLight(0x9fb8ff, 0.7));
    var key = new THREE.PointLight(0xffd66b, 34, 40);
    key.position.set(2.6, 4.4, 6);
    scene.add(key);
    var rim = new THREE.PointLight(0x5cf0ff, 26, 36);
    rim.position.set(-5, -2.6, -3);
    scene.add(rim);

    /* 별 + 성운 (드로우콜 2) */
    var stars = K.starField(1100, 26, 70, 0.42, 0xffffff, 0.95);
    scene.add(stars);
    var nebula = new THREE.Sprite(new THREE.SpriteMaterial({
      map: K.nebulaTexture(33, "#20507a", "#6a3a7a"), transparent: true, opacity: 0.42,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    nebula.scale.set(30, 30, 1);
    nebula.position.set(0, 1.2, -16);
    scene.add(nebula);

    /* 🌍 중앙 지구 (지구본·구름·대기권 = 3) */
    var EARTH_R = 1.12;
    var earthGroup = new THREE.Group();
    earthGroup.rotation.z = 23.4 * Math.PI / 180;
    scene.add(earthGroup);
    var earthMesh = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R, 44, 30),
      new THREE.MeshPhongMaterial({ map: K.earthTexture(), shininess: 24, specular: 0x2f5b8a, emissive: 0x0a2440, emissiveIntensity: 1.0 })
    );
    earthGroup.add(earthMesh);
    var cloudMesh = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R * 1.02, 36, 24),
      new THREE.MeshLambertMaterial({ map: K.cloudTexture(), transparent: true, opacity: 0.42, depthWrite: false })
    );
    earthGroup.add(cloudMesh);
    var airMesh = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_R * 1.18, 30, 20),
      new THREE.MeshBasicMaterial({ color: 0x54b6ff, transparent: true, opacity: 0.14, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    earthGroup.add(airMesh);
    var iono = new THREE.Sprite(new THREE.SpriteMaterial({
      map: K.glowTexture("pairiono", "rgba(140,220,255,0.55)", "rgba(80,140,255,0.2)"),
      transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    iono.scale.set(4.4, 4.4, 1);
    scene.add(iono);

    /* ── 🌀 v15: 프랙탈 우주 필드 — 은하 나선팔 · 황금각 소용돌이 · 45개 후보 파문 (4 드로우콜) ── */
    var fractal = K.fractalField(scene, {
      camera: camera, color: "#ffd66b", macroY: -2.6, macroRadius: 2.0,
      midY: 0.2, midRadius: 1.7, lineRadius: 1.3, ringRadius: 4.4, ringY: 0.05, ringBase: 0.15
    });

    /* ── 🛰️ v17: 작은 태양계 — 1:1 공명 무대 안쪽에 10개 천체가 자기 고유주파수로 공전한다.
       〰️ 주파수 무대(v16)와 같은 천체·궤도선·고유주파수 파문·이름 배지를 그대로 쓰되,
       6개 발신 공(2.52) 안쪽에 들어가도록 궤도만 0.42배로 압축한다.
       천체(1) · 태양(1) · 코로나(1) · 목성 판(1) · 토성 고리(1) · 궤도선(1) · 달 궤도(1)
       · 행성 파문(1) · 이름 라벨 9 = 17장 (예산 96 안). */
    var SOLAR = (CORE && CORE.planetSpec) ? CORE.planetSpec() : [];
    var SOLAR_SCALE = 0.8;
    var solarGroup = new THREE.Group();
    solarGroup.name = "solarSystem";
    /* 태양계는 공 12개 뒤쪽(z -2.6)에 깔리고, 궤도면을 30° 기울여
       낮은 카메라에서도 타원 판으로 펼쳐 보인다 */
    solarGroup.position.set(0, 0, -2.6);
    solarGroup.rotation.x = 0.52;
    scene.add(solarGroup);
    var planetDummy = new THREE.Object3D();
    var pWaveDummy = new THREE.Object3D();
    var planetTint = new THREE.Color();
    var planetGeo = new THREE.SphereGeometry(1, 18, 12);
    var planetMesh = new THREE.InstancedMesh(planetGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), Math.max(1, SOLAR.length));
    planetMesh.frustumCulled = false;
    for (var spi0 = 0; spi0 < SOLAR.length; spi0++) {
      planetTint.set(SOLAR[spi0].color);
      if (planetMesh.setColorAt) planetMesh.setColorAt(spi0, planetTint);
      planetDummy.position.set(0, -999, 0);
      planetDummy.scale.setScalar(0.001);
      planetDummy.updateMatrix();
      planetMesh.setMatrixAt(spi0, planetDummy.matrix);
    }
    if (planetMesh.instanceColor) planetMesh.instanceColor.needsUpdate = true;
    solarGroup.add(planetMesh);

    /* 태양 — 무대 한가운데 작은 항성 + 코로나 */
    var sunMesh = new THREE.Mesh(new THREE.SphereGeometry(0.5, 22, 14), new THREE.MeshBasicMaterial({ color: 0xffd24a }));
    solarGroup.add(sunMesh);
    var sunCorona = new THREE.Sprite(new THREE.SpriteMaterial({
      map: K.glowTexture("pairSun", "rgba(255,220,120,1)", "rgba(255,140,30,0.5)"),
      transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    sunCorona.scale.set(1.7, 1.7, 1);
    solarGroup.add(sunCorona);

    /* 목성 줄무늬·대적점 판 + 토성 고리 */
    var jupiterSpec = null, saturnSpec = null;
    for (var sfi0 = 0; sfi0 < SOLAR.length; sfi0++) {
      if (SOLAR[sfi0].id === "jupiter") jupiterSpec = SOLAR[sfi0];
      if (SOLAR[sfi0].id === "saturn") saturnSpec = SOLAR[sfi0];
    }
    var jupiterSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: LottoUniverse.jupiterTexture ? LottoUniverse.jupiterTexture() : K.glowTexture("pairJup", "rgba(244,220,184,1)", "rgba(160,102,58,0.6)"),
      transparent: true, opacity: 0.98, depthWrite: false
    }));
    solarGroup.add(jupiterSprite);
    var saturnRing = new THREE.Mesh(new THREE.RingGeometry(1.25, 1.95, 40), new THREE.MeshBasicMaterial({
      color: new THREE.Color(saturnSpec ? saturnSpec.color : "#e6cf8a"), transparent: true, opacity: 0.6,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    saturnRing.rotation.x = 1.18;
    solarGroup.add(saturnRing);

    /* 타원 궤도선 — 천체마다 색이 다른 한 장의 LineSegments */
    var orbVerts = [], orbCols = [];
    var ORB_SEG = 84;
    function pairOrbitPoint(pl, ang) {
      var rr = pl.radius * (1 - pl.ecc * Math.cos(ang));
      var ox = Math.cos(ang) * rr * SOLAR_SCALE, oz = Math.sin(ang) * rr * SOLAR_SCALE;
      return { x: ox, y: oz * Math.sin(pl.incl), z: oz * Math.cos(pl.incl) };
    }
    for (var oi0 = 0; oi0 < SOLAR.length; oi0++) {
      var opl0 = SOLAR[oi0];
      if (!opl0.radius || opl0.moonOf) continue;
      var ocol0 = new THREE.Color(opl0.color);
      for (var ok0 = 0; ok0 < ORB_SEG; ok0++) {
        var oa1 = (ok0 / ORB_SEG) * Math.PI * 2, oa2 = ((ok0 + 1) / ORB_SEG) * Math.PI * 2;
        var oq1 = pairOrbitPoint(opl0, oa1), oq2 = pairOrbitPoint(opl0, oa2);
        orbVerts.push(oq1.x, oq1.y, oq1.z, oq2.x, oq2.y, oq2.z);
        orbCols.push(ocol0.r * 0.72, ocol0.g * 0.72, ocol0.b * 0.72, ocol0.r * 0.72, ocol0.g * 0.72, ocol0.b * 0.72);
      }
    }
    var pairOrbitGeo = new THREE.BufferGeometry();
    pairOrbitGeo.setAttribute("position", new THREE.Float32BufferAttribute(orbVerts, 3));
    pairOrbitGeo.setAttribute("color", new THREE.Float32BufferAttribute(orbCols, 3));
    var pairOrbitLines = new THREE.LineSegments(pairOrbitGeo, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    solarGroup.add(pairOrbitLines);

    /* 달 궤도 — 지구를 따라다니는 얇은 고리 */
    var moonOrbit = new THREE.Mesh(new THREE.RingGeometry(0.985, 1.0, 32), new THREE.MeshBasicMaterial({
      color: 0xd8dfe9, transparent: true, opacity: 0.4, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    moonOrbit.rotation.x = -Math.PI / 2;
    solarGroup.add(moonOrbit);

    /* 고유주파수 파문 — 천체마다 자기 박자로 퍼지는 미세 링 (1 드로우콜) */
    var planetWaveGeo = new THREE.RingGeometry(0.82, 1.0, 24);
    var planetWaves = new THREE.InstancedMesh(planetWaveGeo, new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.3, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending
    }), Math.max(1, SOLAR.length));
    planetWaves.frustumCulled = false;
    for (var pwi0 = 0; pwi0 < SOLAR.length; pwi0++) {
      planetTint.set(SOLAR[pwi0].color);
      if (planetWaves.setColorAt) planetWaves.setColorAt(pwi0, planetTint);
      planetDummy.position.set(0, -999, 0);
      planetDummy.scale.setScalar(0.001);
      planetDummy.updateMatrix();
      planetWaves.setMatrixAt(pwi0, planetDummy.matrix);
    }
    if (planetWaves.instanceColor) planetWaves.instanceColor.needsUpdate = true;
    solarGroup.add(planetWaves);

    /* 이름 배지 — 390px 무대에서 읽히도록 ☀️태양·🌍지구·♃목성·♄토성·♆해왕성 5개만
       (내행성·달·천왕성은 색과 고유주파수 파문으로 구분하고 결과 카드·설명에 이름을 남긴다) */
    var BADGE_IDS = { sun: 1, earth: 1, jupiter: 1, saturn: 1, neptune: 1 };
    var planetBadges = [];
    for (var lbl0 = 0; lbl0 < SOLAR.length; lbl0++) {
      var lpl0 = SOLAR[lbl0];
      if (lpl0.moonOf || !BADGE_IDS[lpl0.id]) { planetBadges.push(null); continue; }
      var lmat0 = new THREE.SpriteMaterial({
        map: K.labelTexture("pairplabel-" + lpl0.id, lpl0.emoji + " " + lpl0.name, lpl0.color),
        transparent: true, opacity: 0.86, depthWrite: false, depthTest: false
      });
      var lspr0 = new THREE.Sprite(lmat0);
      lspr0.scale.set(1.9, 0.48, 1);
      lspr0.renderOrder = 4;
      solarGroup.add(lspr0);
      planetBadges.push({ pl: lpl0, sprite: lspr0, mat: lmat0 });
    }

    /* 🌍 지구는 무대의 지구본 그대로 지구 궤도로 옮겨 앉힌다 (반지름 0.34) */
    var EARTH_GLOBE_SCALE = 0.3 / EARTH_R;
    earthGroup.scale.setScalar(EARTH_GLOBE_SCALE);
    var earthOrbitVec = new THREE.Vector3(0, 0, 0);

    /* 발신 공 6 · 짝꿍 공 6 (스프라이트 — 숫자가 읽힌다) */
    var texCache = {};
    function texFor(n, gold) {
      var k = n + (gold ? "g" : "") + cssOf(n);
      if (!texCache[k]) texCache[k] = K.nodeTexture(n, cssOf(n), gold);
      return texCache[k];
    }
    var sources = [];
    var partners = [];
    for (var i = 0; i < MAX_SOURCES; i++) {
      var sm = new THREE.SpriteMaterial({ map: texFor(i + 1, false), transparent: true, opacity: 0.95, depthWrite: false });
      var ss = new THREE.Sprite(sm);
      ss.scale.set(1.3, 1.3, 1);
      ss.visible = false;
      scene.add(ss);
      sources.push({ sprite: ss, mat: sm, n: 0, base: { x: 0, y: 0, z: 0 } });
      var pm = new THREE.SpriteMaterial({ map: texFor(i + 1, true), transparent: true, opacity: 0, depthWrite: false });
      var ps = new THREE.Sprite(pm);
      ps.scale.set(1.3, 1.3, 1);
      ps.visible = false;
      scene.add(ps);
      partners.push({ sprite: ps, mat: pm, n: 0, base: { x: 0, y: 0, z: 0 } });
    }

    /* 공명 연결선 6쌍 — 빛나는 황금 광선(얇은 원기둥 6장, 쌍마다 하나) */
    var rayGeo = new THREE.CylinderGeometry(0.019, 0.019, 1, 8, 1, true);
    var rays = [];
    for (var ry = 0; ry < MAX_SOURCES; ry++) {
      var rayMat = new THREE.MeshBasicMaterial({
        color: 0xffd66b, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.AdditiveBlending
      });
      var rayMesh = new THREE.Mesh(rayGeo, rayMat);
      rayMesh.visible = false;
      rayMesh.frustumCulled = false;
      scene.add(rayMesh);
      rays.push({ mesh: rayMesh, mat: rayMat, at: 0 });
    }
    var RAY_UP = new THREE.Vector3(0, 1, 0);
    var RAY_DIR = new THREE.Vector3();
    function placeRay(i2, from, to, prog, time) {
      var r2 = rays[i2];
      var dx = (to.x - from.x) * prog;
      var dy = (to.y - from.y) * prog;
      var dz = (to.z - from.z) * prog;
      var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (prog <= 0.01 || len < 0.02) {
        r2.mesh.visible = false; r2.mat.opacity = 0;
        return;
      }
      r2.mesh.visible = true;
      r2.mesh.position.set(from.x + dx / 2, from.y + dy / 2, from.z + dz / 2);
      r2.mesh.scale.set(1 + 0.5 * Math.sin(time * 3 + i2), len, 1 + 0.5 * Math.sin(time * 3 + i2));
      RAY_DIR.set(dx / len, dy / len, dz / len);
      r2.mesh.quaternion.setFromUnitVectors(RAY_UP, RAY_DIR);
      r2.mat.opacity = (0.5 + 0.3 * Math.abs(Math.sin(time * 2.4 + i2))) * Math.min(1, prog * 1.4);
    }

    /* 락온 헤일로 6개 (인스턴스 1 드로우콜) */
    var haloDummy = new THREE.Object3D();
    var haloGeo = new THREE.RingGeometry(0.60, 0.72, 40);
    var haloMat = new THREE.MeshBasicMaterial({ color: 0xffd66b, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    var halos = new THREE.InstancedMesh(haloGeo, haloMat, MAX_SOURCES);
    halos.frustumCulled = false;
    for (var h0 = 0; h0 < MAX_SOURCES; h0++) halos.setMatrixAt(h0, haloDummy.matrix);
    scene.add(halos);

    /* 후보 불꽃 — 발신 공 주위를 맴도는 39개 점 (1 드로우콜) */
    var sparkCount = 45;
    var sparkGeo = new THREE.BufferGeometry();
    var sparkPos = new Float32Array(sparkCount * 3);
    sparkGeo.setAttribute("position", new THREE.BufferAttribute(sparkPos, 3));
    var sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({
      size: 0.115, color: 0xbfe4ff, transparent: true, opacity: 0.85, depthWrite: false,
      blending: THREE.AdditiveBlending, sizeAttenuation: true,
      map: K.glowTexture("pairspark", "rgba(255,255,255,0.95)", "rgba(150,210,255,0.35)"), alphaTest: 0.01
    }));
    sparks.frustumCulled = false;
    sparks.visible = false;
    scene.add(sparks);
    var sparkSeed = [];
    for (var sp0 = 0; sp0 < sparkCount; sp0++) sparkSeed.push({ a: Math.random() * Math.PI * 2, r: 0.34 + Math.random() * 0.72, ph: Math.random() * 6.28, sp: 0.5 + Math.random() * 1.4 });

    /* 스캔 링 — 현재 발신 공을 감싸며 번지는 파동 (1 드로우콜) */
    var scanMat = new THREE.MeshBasicMaterial({ color: 0x9be8ff, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    var scanRing = new THREE.Mesh(new THREE.RingGeometry(0.82, 1.0, 48), scanMat);
    scanRing.visible = false;
    scene.add(scanRing);
    /* 레이더 스캔 조각 — 발신 공 둘레를 돌리는 빛부채 (정밀 탐색 느낌, 1 드로우콜) */
    var sweepMat = new THREE.MeshBasicMaterial({ color: 0xd7f4ff, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    var sweepMesh = new THREE.Mesh(new THREE.RingGeometry(0.30, 1.45, 40, 1, 0, Math.PI * 0.42), sweepMat);
    sweepMesh.visible = false;
    scene.add(sweepMesh);

    function updateCamera() {
      var x = cam.target.x + cam.dist * Math.sin(cam.theta) * Math.cos(cam.phi);
      var y = cam.target.y + cam.dist * Math.sin(cam.phi);
      var z = cam.target.z + cam.dist * Math.cos(cam.theta) * Math.cos(cam.phi);
      camera.position.set(x, y, z);
      camera.lookAt(cam.target);
    }
    updateCamera();
    var orbit = K.attachOrbit(canvas, cam, updateCamera, { minDist: 9.5, maxDist: 28, minPhi: -0.45, maxPhi: 1.1 });

    function sourceSlot(i) {
      var a = angleOf(i, MAX_SOURCES);
      return { x: Math.cos(a) * 3.12, y: Math.sin(a) * 1.62, z: Math.sin(a + 0.6) * 0.35 };
    }
    function partnerSlot(i) {
      var a = angleOf(i, MAX_SOURCES) + 0.03;
      return { x: Math.cos(a) * 4.18, y: Math.sin(a) * 2.56, z: Math.sin(a + 1.2) * 0.6 };
    }

    function applyResult(result) {
      var list = (result && result.pairs && result.pairs.length) ? result.pairs : [];
      state.pairs = list.slice();
      state.sources = (result && result.sources ? result.sources : list.map(function (p) { return p.from; })).slice();
      state.numbers = (result && result.numbers ? result.numbers : []).slice();
      state.round = (result && result.round) || 0;
      state.steps = (result && result.steps) || (CORE ? CORE.PAIR_STEPS : 360);
      state.candidates = (result && result.scan && result.scan.candidates) || Math.max(0, list.length ? 45 - list.length - state.sources.length : 39);
      for (var i = 0; i < MAX_SOURCES; i++) {
        var pair = list[i] || null;
        var s = sources[i], p = partners[i];
        if (pair) {
          s.n = pair.from; p.n = pair.to;
          s.mat.map = texFor(pair.from, false); s.mat.needsUpdate = true;
          p.mat.map = texFor(pair.to, true); p.mat.needsUpdate = true;
          s.base = sourceSlot(i); p.base = partnerSlot(i);
          s.sprite.position.set(s.base.x, s.base.y, s.base.z);
          s.sprite.visible = true; s.mat.opacity = 1;
          p.sprite.position.set(s.base.x, s.base.y, s.base.z);
          p.sprite.visible = false; p.mat.opacity = 0;
        } else {
          s.sprite.visible = false; p.sprite.visible = false;
        }
      }
      state.phase = "intro";
    }

    /* 대기 화면 — 직전 회차 6개 공만 둘레에 세워 둔다 (발급 전에도 누가 기다리는지 보인다) */
    function setSources(nums) {
      var list = (nums || []).slice(0, MAX_SOURCES);
      state.pairs = [];
      state.sources = list.slice();
      for (var i = 0; i < MAX_SOURCES; i++) {
        var s = sources[i], p = partners[i];
        p.sprite.visible = false; p.mat.opacity = 0;
        if (rays[i]) { rays[i].mesh.visible = false; rays[i].mat.opacity = 0; }
        if (i >= list.length) { s.sprite.visible = false; continue; }
        s.n = list[i];
        s.mat.map = texFor(list[i], false); s.mat.needsUpdate = true;
        s.base = sourceSlot(i);
        s.sprite.position.set(s.base.x, s.base.y, s.base.z);
        s.sprite.scale.set(1.02, 1.02, 1);
        s.mat.opacity = 1;
        s.sprite.visible = true;
      }
      state.phase = "idle";
    }

    function play(result, doneCb) {
      applyResult(result);
      state.playing = true; state.done = false; state.t = 0;
      state.firedScan = -1; state.firedLock = -1; state.index = -1; state.lockP = 0; state.progress = 0;
      state.onDone = doneCb || null;
      if (!orbit.isDragging()) { cam.dist = 14.6; cam.theta = 0; cam.phi = 0.2; updateCamera(); }
    }

    function idle() {
      state.playing = false; state.done = true; state.phase = "idle";
      state.pairs = []; state.index = -1; state.t = 0;
      for (var i = 0; i < MAX_SOURCES; i++) {
        sources[i].sprite.visible = false;
        partners[i].sprite.visible = false;
        partners[i].mat.opacity = 0;
        rays[i].mesh.visible = false; rays[i].mat.opacity = 0;
      }
      sparks.visible = false; scanRing.visible = false; sweepMesh.visible = false;
      for (var k = 0; k < MAX_SOURCES; k++) halos.setMatrixAt(k, haloDummy.matrix);
      halos.instanceMatrix.needsUpdate = true;
      if (state.sources.length) setSources(state.sources);
    }

    function tick(dt, time) {
      var n = state.pairs.length || MAX_SOURCES;
      var tl = timeline(state.playing ? state.t : -1, n);
      state.phase = tl.phase; state.index = tl.index; state.lockP = tl.lockP; state.progress = tl.progress;
      if (state.playing) state.t += dt;

      /* 이벤트 — 스캔 시작과 락온 순간을 화면에 알린다 */
      if (state.playing) {
        if (tl.phase === "scan" && state.firedScan < tl.index) {
          state.firedScan = tl.index;
          var ps = state.pairs[tl.index] || {};
          fire(opts, "scan", { index: tl.index, total: n, from: ps.from || 0, candidates: state.candidates, steps: state.steps });
        }
        if ((tl.phase === "lock" || tl.phase === "done") && state.firedLock < tl.index) {
          state.firedLock = tl.index;
          var pl = state.pairs[tl.index] || {};
          fire(opts, "lock", {
            index: tl.index, total: n, from: pl.from || 0, to: pl.to || 0,
            pct: Number(pl.pct) || 0, margin: Number(pl.margin) || 0,
            runnerUp: Number(pl.runnerUp) || 0, runnerPct: Number(pl.runnerPct) || 0, hz: Number(pl.hz) || 0
          });
        }
        if (tl.phase === "done" && !state.done) {
          state.done = true;
          fire(opts, "done", { numbers: state.numbers.slice() });
          if (state.onDone) { var cb = state.onDone; state.onDone = null; cb(); }
        }
      }

      /* 발신 공 — 늘 빛나고, 지금 스캔 중인 공은 크게 맥동 */
      for (var i = 0; i < n; i++) {
        var s = sources[i];
        if (!s.sprite.visible) continue;
        var active = state.playing && tl.index === i;
        var bob = Math.sin(time * 1.3 + i * 1.1) * 0.05;
        s.sprite.position.set(s.base.x, s.base.y + bob, s.base.z);
        var sc = active ? 1.22 + Math.sin(time * 6.4) * 0.06 : 1.02;
        s.sprite.scale.set(sc, sc, 1);
        s.mat.opacity = 1;
      }

      /* 짝꿍 공 — 락온되면 발신 공에서 바깥 자리로 날아가 박힌다 */
      for (var j = 0; j < n; j++) {
        var p = partners[j];
        if (!p.sprite.visible && !(state.playing && tl.index === j)) continue;
        var lp = (j < tl.index) ? 1 : (j === tl.index ? K.ease(tl.lockP) : 0);
        if (lp <= 0) { p.sprite.visible = false; p.mat.opacity = 0; continue; }
        p.sprite.visible = true;
        var fromP = sources[j].base;
        var x = K.lerp(fromP.x, p.base.x, lp);
        var y = K.lerp(fromP.y, p.base.y, lp) + Math.sin(lp * Math.PI) * 0.55;
        var z = K.lerp(fromP.z, p.base.z, lp);
        p.sprite.position.set(x, y, z);
        var ps2 = 0.45 + 0.72 * lp;
        p.sprite.scale.set(ps2, ps2, 1);
        p.mat.opacity = K.clamp(lp * 1.6, 0, 1);
      }

      /*연결선 — 락온된 쌍만 빛난다 */
      for (var q = 0; q < MAX_SOURCES; q++) {
        var prog = (q < n && q < tl.index) ? 1 : (q === tl.index ? K.ease(tl.lockP) : 0);
        var sp = sources[q], pp = partners[q];
        if (q < n && prog > 0) placeRay(q, sp.base, pp.base, prog, time);
        else { rays[q].mesh.visible = false; rays[q].mat.opacity = 0; }
      }

      /* 락온 헤일로 */
      for (var h = 0; h < MAX_SOURCES; h++) {
        var lph = (h < tl.index) ? 1 : (h === tl.index ? K.ease(tl.lockP) : 0);
        if (lph <= 0 || !partners[h].sprite.visible) {
          haloDummy.position.set(0, 0, 0); haloDummy.scale.set(0.001, 0.001, 0.001);
        } else {
          haloDummy.position.copy(partners[h].sprite.position);
          haloDummy.quaternion.copy(camera.quaternion);
          var hs = (0.9 + 0.22 * Math.sin(time * 3.1 + h)) * (0.5 + 0.5 * lph);
          haloDummy.scale.set(hs, hs, 1);
        }
        haloDummy.updateMatrix();
        halos.setMatrixAt(h, haloDummy.matrix);
      }
      halos.instanceMatrix.needsUpdate = true;
      haloMat.opacity = 0.42 + 0.28 * Math.abs(Math.sin(time * 1.7));

      /* 후보 불꽃 — 지금 발신 공 둘레에서 명멸하며 스캔하는 느낌 */
      var scanning = state.playing && tl.phase === "scan" && tl.index >= 0;
      sparks.visible = scanning;
      if (scanning) {
        var src = sources[tl.index];
        var arr = sparkGeo.attributes.position.array;
        var cnt = Math.max(12, Math.min(sparkCount, state.candidates || 39));
        for (var k2 = 0; k2 < sparkCount; k2++) {
          var sd = sparkSeed[k2];
          var use = k2 < cnt;
          var ang = sd.a + time * sd.sp * (0.5 + tl.progress);
          var rr = 0.78 + sd.r * (0.55 + 0.95 * tl.progress) + Math.sin(time * 4 + sd.ph) * 0.05;
          arr[k2 * 3] = use ? src.base.x + Math.cos(ang) * rr : 9999;
          arr[k2 * 3 + 1] = use ? src.base.y + Math.sin(ang) * rr * 0.72 : 9999;
          arr[k2 * 3 + 2] = use ? 1.42 : 9999;
        }
        sparkGeo.attributes.position.needsUpdate = true;
        sparks.material.opacity = 0.62 + 0.34 * Math.abs(Math.sin(time * 3.4));
        sparks.material.size = 0.26 + 0.12 * tl.progress;
      }

      /* 스캔 링 + 레이더 부채 — 발신 공을 감싸며 번지고 돌아간다 */
      scanRing.visible = scanning;
      sweepMesh.visible = scanning;
      if (scanning) {
        var sr = sources[tl.index];
        scanRing.position.set(sr.base.x, sr.base.y, 1.4);
        scanRing.quaternion.copy(camera.quaternion);
        var rs = 0.55 + tl.progress * 1.9;
        scanRing.scale.set(rs, rs, 1);
        scanMat.opacity = (1 - tl.progress) * 0.7 + 0.28;
        sweepMesh.position.set(sr.base.x, sr.base.y, 1.38);
        sweepMesh.quaternion.copy(camera.quaternion);
        sweepMesh.rotateZ(-time * 4.6);
        var ss2 = 0.62 + tl.progress * 0.75;
        sweepMesh.scale.set(ss2, ss2, 1);
        sweepMat.opacity = 0.46 + 0.24 * Math.abs(Math.sin(time * 5.2));
      }

      /* 🌀 v15: 프랙탈 — 45개 후보가 황금각 소용돌이 위에서 φ 배 파문으로 맥동하고,
         락온된 짝꿍 공 자리는 더 큰 파문으로 빛난다 */
      fractal.update(dt, time, function (i4) {
        for (var q4 = 0; q4 < state.pairs.length; q4++) {
          if (state.pairs[q4].to === (i4 + 1)) {
            var pp4 = partners[q4];
            if (pp4 && pp4.sprite.visible) {
              return { x: pp4.sprite.position.x, y: pp4.sprite.position.y, z: pp4.sprite.position.z, scale: 1.6 };
            }
          }
        }
        return null;
      }, camera);

      /* 🛰️ v17 작은 태양계 — 10개 천체가 자기 고유주파수 박자로 궤도를 돌고 맥동한다.
         지구본은 지구 궤도로 옮겨 앉고, 선택·락온된 천체는 지구처럼 빛난다. */
      var earthPos4 = null;
      for (var si5 = 0; si5 < SOLAR.length; si5++) {
        var sp5 = SOLAR[si5];
        var raw5 = (CORE && CORE.planetOrbitPos) ? CORE.planetOrbitPos(sp5.id, time) : null;
        if (!raw5) continue;
        var px5 = raw5.x * SOLAR_SCALE, py5 = raw5.y * SOLAR_SCALE, pz5 = raw5.z * SOLAR_SCALE;
        if (sp5.id === "sun") {
          planetDummy.position.set(0, -999, 0);
          planetDummy.scale.setScalar(0.001);
          planetDummy.updateMatrix();
          planetMesh.setMatrixAt(si5, planetDummy.matrix);
          sunMesh.scale.setScalar(1 + 0.04 * Math.sin(time * 1.6) + (scanning ? 0.12 : 0));
          sunCorona.scale.setScalar(1.7 + 0.14 * Math.sin(time * sp5.pulse * 2.1) + (scanning ? 0.24 : 0));
          sunCorona.material.opacity = 0.72 + 0.14 * Math.sin(time * 1.1);
        } else if (sp5.id === "earth") {
          /* 지구본이 지구 자리를 대신한다 — 인스턴스는 숨긴다 */
          planetDummy.position.set(0, -999, 0);
          planetDummy.scale.setScalar(0.001);
          planetDummy.updateMatrix();
          planetMesh.setMatrixAt(si5, planetDummy.matrix);
          earthPos4 = { x: px5, y: py5, z: pz5 };
          earthGroup.position.set(px5, py5, pz5);
          iono.position.set(px5, py5, pz5);
        } else {
          var scl5 = sp5.size * SOLAR_SCALE * (1 + 0.06 * Math.sin(time * sp5.pulse * 2.4 + si5));
          planetDummy.position.set(px5, py5, pz5);
          planetDummy.quaternion.set(0, 0, 0, 1);
          planetDummy.scale.setScalar(scl5);
          planetDummy.updateMatrix();
          planetMesh.setMatrixAt(si5, planetDummy.matrix);
          planetTint.set(sp5.color);
          if (planetMesh.setColorAt) planetMesh.setColorAt(si5, planetTint);
          if (sp5.id === "jupiter") {
            jupiterSprite.position.set(px5, py5, pz5);
            var js5 = sp5.size * SOLAR_SCALE * 1.9;
            jupiterSprite.scale.set(js5, js5, 1);
          }
          if (sp5.id === "saturn") {
            saturnRing.position.set(px5, py5, pz5);
            saturnRing.rotation.z += dt * 0.22;
            saturnRing.scale.setScalar(sp5.size * SOLAR_SCALE * 1.35);
          }
        }
        /* 고유주파수 박자로 퍼지는 미세 파문 */
        var wl5 = ((time * sp5.pulse * 0.5 + si5 * 0.13) % 1 + 1) % 1;
        var wsc5 = (sp5.id === "sun" ? 0.2 : sp5.size * SOLAR_SCALE) * (1.15 + wl5 * 2.6);
        pWaveDummy.position.set(px5, py5, pz5);
        pWaveDummy.quaternion.copy(camera.quaternion);
        pWaveDummy.scale.set(wsc5, wsc5, 1);
        pWaveDummy.updateMatrix();
        planetWaves.setMatrixAt(si5, pWaveDummy.matrix);
        /* 이름 배지 — 천체 위아래로 엇갈아 겹치지 않게 */
        var bd5 = planetBadges[si5];
        if (bd5) {
          var up5 = (si5 % 2 === 0);
          var by5 = sp5.id === "sun" ? 0.74 : (up5 ? (sp5.size * SOLAR_SCALE * 1.9 + 0.16) : -(sp5.size * SOLAR_SCALE * 1.9 + 0.3));
          bd5.sprite.position.set(px5, py5 + by5, pz5);
        }
      }
      if (earthPos4) {
        var moonSpec = null;
        for (var ms5 = 0; ms5 < SOLAR.length; ms5++) if (SOLAR[ms5].id === "moon") moonSpec = SOLAR[ms5];
        moonOrbit.position.set(earthPos4.x, earthPos4.y, earthPos4.z);
        moonOrbit.scale.setScalar((moonSpec ? moonSpec.radius : 0.24) * SOLAR_SCALE);
      }
      planetMesh.instanceMatrix.needsUpdate = true;
      if (planetMesh.instanceColor) planetMesh.instanceColor.needsUpdate = true;
      planetWaves.instanceMatrix.needsUpdate = true;
      planetWaves.material.opacity = 0.2 + 0.08 * Math.abs(Math.sin(time * 0.9));
      pairOrbitLines.material.opacity = 0.24 + 0.08 * Math.abs(Math.sin(time * 0.4));

      /* 지구·별·성운은 천천히 숨 쉰다 */
      earthMesh.rotation.y += dt * (state.playing ? 0.14 : 0.06);      cloudMesh.rotation.y += dt * (state.playing ? 0.2 : 0.09);
      iono.scale.setScalar(4.4 * EARTH_GLOBE_SCALE + Math.sin(time * 1.1) * 0.22 + (scanning ? 0.5 : 0));
      iono.material.opacity = 0.34 + 0.1 * Math.abs(Math.sin(time * 0.9));
      nebula.material.opacity = 0.38 + 0.06 * Math.sin(time * 0.3);
      stars.rotation.y = time * 0.006;
      if (!orbit.isDragging()) {
        camera.position.x = Math.sin(time * 0.1) * 0.22;
        camera.lookAt(cam.target);
      }
    }

    var raf = null, last = 0, dtf = 0.016;
    function loop(now) {
      raf = requestAnimationFrame(loop);
      if (!state.active) return;
      var t = now / 1000;
      dtf = last ? Math.min(0.06, t - last) : 0.016;
      last = t;
      tick(dtf, t);
      renderer.render(scene, camera);
    }
    raf = requestAnimationFrame(loop);

    function resize() {
      var w = canvas.clientWidth || 360;
      var h = canvas.clientHeight || 240;
      if (w < 2 || h < 2) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(resize).observe(canvas);
    resize();

    return {
      mode: "3d", scene: scene, camera: camera, renderer: renderer, state: state,
      fractal: { spec: fractal.spec, rings: fractal.ringCount, calls: fractal.calls, field: fractal },
      /* 🛰️ v17 작은 태양계 — 3D 17장(천체·태양·코로나·목성·토성고리·궤도·달궤도·파문·라벨9) */
      solar: {
        bodies: SOLAR.length, calls: 17, spec: SOLAR, group: solarGroup, scale: SOLAR_SCALE,
        orbitLines: 1, labels: 9,
        body: function (id) {
          for (var z0 = 0; z0 < SOLAR.length; z0++) if (SOLAR[z0].id === id) return SOLAR[z0];
          return null;
        }
      },
      play: play, idle: idle, setSources: setSources, resize: resize,
      pause: function () { state.active = false; last = 0; },
      resume: function () { state.active = true; last = 0; },
      setCamera: function (theta, phi, dist) { cam.theta = theta; cam.phi = phi; cam.dist = dist; updateCamera(); },
      stats: function () { return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, budget: DRAW_BUDGET }; },
      dispose: function () { if (raf) cancelAnimationFrame(raf); renderer.dispose(); }
    };
  }

  /* ── 2D 폴백 — 같은 장면을 캔버스 2D 로 ── */
  function build2D(canvas, opts) {
    var ctx = canvas.getContext("2d");
    var W = 0, H = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
    function resize() {
      W = canvas.clientWidth || 360; H = canvas.clientHeight || 240;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(resize).observe(canvas);
    var state = makeState();
    var stars = [];
    for (var s = 0; s < 160; s++) stars.push({ x: Math.random(), y: Math.random(), r: 0.6 + Math.random() * 1.5, ph: Math.random() * 6.28, layer: s % 3 });
    var last = 0, raf = null;

    function sourceXY(i) {
      var a = angleOf(i, MAX_SOURCES);
      return { x: W / 2 + Math.cos(a) * W * 0.285, y: H / 2 + Math.sin(a) * H * 0.26 };
    }
    function partnerXY(i) {
      var a = angleOf(i, MAX_SOURCES) + 0.03;
      return { x: W / 2 + Math.cos(a) * W * 0.405, y: H / 2 + Math.sin(a) * H * 0.375 };
    }
    function drawEarth(gx, gy, gr, time) {
      var cx = gx == null ? W / 2 : gx;
      var cy = gy == null ? H / 2 : gy;
      var R = gr == null ? Math.min(W, H) * 0.155 : gr;
      /* 🛰️ v17: 아주 작은 행성(지구본)은 대륙을 그리지 않고 바다·구름·테두리만 */
      var tiny = R < 12;
      if (tiny) {
        var tg = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.4, 1, cx, cy, R);
        tg.addColorStop(0, "#bdeaff"); tg.addColorStop(0.45, "#2a8ed0"); tg.addColorStop(1, "#06203c");
        ctx.fillStyle = tg;
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "rgba(150,230,255,0.55)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
        return;
      }
      var aura = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, R * 1.5);
      aura.addColorStop(0, "rgba(120,220,255,0.34)");
      aura.addColorStop(0.5, "rgba(80,160,255,0.14)");
      aura.addColorStop(1, "rgba(60,120,255,0)");
      ctx.fillStyle = aura;
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.5, 0, Math.PI * 2); ctx.fill();
      var sea = ctx.createRadialGradient(cx - R * 0.4, cy - R * 0.4, R * 0.12, cx, cy, R);
      sea.addColorStop(0, "#9fe4ff"); sea.addColorStop(0.4, "#2a8ed0"); sea.addColorStop(1, "#06203c");
      ctx.fillStyle = sea;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
      for (var i = 0; i < 5; i++) {
        var lon = i * 1.35 + time * 0.18;
        var face = Math.cos(lon);
        if (face <= 0.03) continue;
        ctx.globalAlpha = 0.25 + face * 0.55;
        ctx.fillStyle = i % 2 ? "#3f7f4c" : "#6f8248";
        ctx.beginPath();
        ctx.ellipse(cx + Math.sin(lon) * R * 0.85, cy + Math.sin(i * 1.7) * R * 0.5, R * 0.36 * (0.5 + face * 0.6), R * 0.22, 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1; ctx.restore();
      ctx.strokeStyle = "rgba(150,230,255,0.5)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
    }
    function ball(x, y, r, n, gold, alpha) {
      ctx.save();
      ctx.globalAlpha = alpha == null ? 1 : alpha;
      ctx.shadowColor = gold ? "rgba(255,214,107,0.95)" : "rgba(140,200,255,0.8)";
      ctx.shadowBlur = gold ? 16 : 9;
      var g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, 1, x, y, r);
      g.addColorStop(0, "#ffffff");
      g.addColorStop(0.42, cssOf(n));
      g.addColorStop(1, "rgba(6,12,30,0.92)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = gold ? "#3a2600" : textOf(n);
      ctx.font = "800 " + Math.max(7, Math.round(r * 1.02)) + "px -apple-system, sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(n), x, y + 0.5);
      ctx.restore();
    }

    /* 🛰️ v17 2D 작은 태양계 — 3D 와 같은 10개 천체·궤도·박자·색을 캔버스로 그린다.
       궤도선 → 태양 → 천체(목성 줄무늬·토성 고리·지구본 포함) → 고유주파수 파문 → 이름 배지 순서. */
    var SOLAR2D = (CORE && CORE.planetSpec) ? CORE.planetSpec() : [];
    var SOLAR_SCALE2D = 0.8;
    var BADGE_IDS = { sun: 1, earth: 1, jupiter: 1, saturn: 1, neptune: 1 };
    function drawSolar2D(g, cx, cy, scale, time) {
      if (!SOLAR2D.length) return;
      function proj(p) {
        var persp = 1 / (1 + p.z * 0.03);
        return { x: cx + p.x * scale * persp, y: cy - (p.y * 0.55 + p.z * 0.22) * scale * persp, s: persp };
      }
      function shapeAt(pl, ang) {
        var rr = pl.radius * (1 - pl.ecc * Math.cos(ang)) * SOLAR_SCALE2D;
        var ox = Math.cos(ang) * rr, oz = Math.sin(ang) * rr;
        return { x: ox, y: oz * Math.sin(pl.incl), z: oz * Math.cos(pl.incl) };
      }
      /* 궤도선 */
      for (var oi = 0; oi < SOLAR2D.length; oi++) {
        var opl = SOLAR2D[oi];
        if (!opl.radius || opl.moonOf) continue;
        g.beginPath();
        for (var k = 0; k <= 44; k++) {
          var q = proj(shapeAt(opl, (k / 44) * Math.PI * 2));
          if (k === 0) g.moveTo(q.x, q.y); else g.lineTo(q.x, q.y);
        }
        g.strokeStyle = K.hexRgba(opl.color, 0.2);
        g.lineWidth = 1;
        g.stroke();
      }
      /* 태양 */
      var sunR = Math.max(3.5, 0.5 * SOLAR_SCALE2D * scale);
      var halo = g.createRadialGradient(cx, cy, 1, cx, cy, sunR * 3.6);
      halo.addColorStop(0, "rgba(255,248,214,0.9)");
      halo.addColorStop(0.3, "rgba(255,206,90,0.45)");
      halo.addColorStop(1, "rgba(255,150,40,0)");
      g.fillStyle = halo;
      g.beginPath(); g.arc(cx, cy, sunR * 3.6, 0, Math.PI * 2); g.fill();
      g.fillStyle = "#fff3c2";
      g.beginPath(); g.arc(cx, cy, sunR, 0, Math.PI * 2); g.fill();
      /* 10개 천체 */
      for (var pi = 0; pi < SOLAR2D.length; pi++) {
        var pl = SOLAR2D[pi];
        if (pl.id === "sun") continue;
        var pos = (CORE && CORE.planetOrbitPos) ? CORE.planetOrbitPos(pl.id, time) : null;
        if (!pos) continue;
        var p2 = proj({ x: pos.x * SOLAR_SCALE2D, y: pos.y * SOLAR_SCALE2D, z: pos.z * SOLAR_SCALE2D });
        var pr = Math.max(1.3, pl.size * SOLAR_SCALE2D * scale * p2.s);
        /* 고유주파수 박자 파문 */
        var life = ((time * pl.pulse * 0.5 + pi * 0.13) % 1 + 1) % 1;
        g.strokeStyle = K.hexRgba(pl.color, ((1 - life) * 0.32).toFixed(3));
        g.lineWidth = 1;
        g.beginPath(); g.arc(p2.x, p2.y, pr * (1.25 + life * 2.6), 0, Math.PI * 2); g.stroke();
        if (pl.id === "earth") {
          drawEarth(p2.x, p2.y, 0.3 * SOLAR_SCALE2D * scale, time);
        } else if (pl.id === "jupiter") {
          var jg = g.createRadialGradient(p2.x - pr * 0.3, p2.y - pr * 0.35, 1, p2.x, p2.y, pr);
          jg.addColorStop(0, "#f4dcb8"); jg.addColorStop(0.55, "#d9a066"); jg.addColorStop(1, "#a0663a");
          g.fillStyle = jg;
          g.beginPath(); g.arc(p2.x, p2.y, pr, 0, Math.PI * 2); g.fill();
          g.save();
          g.beginPath(); g.arc(p2.x, p2.y, pr, 0, Math.PI * 2); g.clip();
          g.globalAlpha = 0.42;
          g.fillStyle = "#8a4a2a";
          for (var bd = -2; bd <= 2; bd++) g.fillRect(p2.x - pr, p2.y + bd * pr * 0.42 - pr * 0.08, pr * 2, pr * 0.15);
          g.fillStyle = "#b8412c";
          g.beginPath(); g.ellipse(p2.x + pr * 0.32, p2.y + pr * 0.26, pr * 0.24, pr * 0.13, -0.1, 0, Math.PI * 2); g.fill();
          g.restore();
        } else {
          var pg = g.createRadialGradient(p2.x - pr * 0.32, p2.y - pr * 0.36, 1, p2.x, p2.y, pr);
          pg.addColorStop(0, "#ffffff");
          pg.addColorStop(0.45, pl.color);
          pg.addColorStop(1, K.hexRgba(pl.color, 0.32));
          g.fillStyle = pg;
          g.beginPath(); g.arc(p2.x, p2.y, pr, 0, Math.PI * 2); g.fill();
        }
        /* 토성 고리 */
        if (pl.ring) {
          g.strokeStyle = K.hexRgba(pl.color, 0.62);
          g.lineWidth = Math.max(1, pr * 0.36);
          g.beginPath();
          g.ellipse(p2.x, p2.y, pr * 1.7, pr * 0.6, -0.28, 0, Math.PI * 2);
          g.stroke();
        }
      }
      /* 이름 배지 — 3D 와 같은 5개(태양·지구·목성·토성·해왕성)를 위아래로 엇갈아 */
      g.save();
      g.font = "800 8px -apple-system, sans-serif";
      g.textAlign = "center";
      {
        for (var li = 0; li < SOLAR2D.length; li++) {
          var lp = SOLAR2D[li];
          if (lp.moonOf || !BADGE_IDS[lp.id]) continue;
          var lpos = (li === 0 || lp.id === "sun") ? null : ((CORE && CORE.planetOrbitPos) ? CORE.planetOrbitPos(lp.id, time) : null);
          var lx = cx, ly = cy;
          if (lpos) {
            var lp2 = proj({ x: lpos.x * SOLAR_SCALE2D, y: lpos.y * SOLAR_SCALE2D, z: lpos.z * SOLAR_SCALE2D });
            lx = lp2.x; ly = lp2.y;
          }
          var up = (li % 2 === 0);
          var off = lp.id === "sun" ? 0.5 * SOLAR_SCALE2D * scale + 8 : (lp.size * SOLAR_SCALE2D * scale + (up ? 8 : 12));
          g.globalAlpha = lp.id === "sun" ? 0.78 : 0.6;
          g.fillStyle = lp.color;
          g.textBaseline = "middle";
          g.fillText(lp.emoji + " " + lp.name, lx, up ? ly - off : ly + off);
        }
      }
      g.restore();
    }

    function draw(time) {
      var cx = W / 2, cy = H / 2;
      var tl = timeline(state.playing ? state.t : -1, state.pairs.length || MAX_SOURCES);
      ctx.clearRect(0, 0, W, H);
      var bg = ctx.createRadialGradient(cx, cy * 0.9, 10, cx, cy, Math.max(W, H) * 0.8);
      bg.addColorStop(0, "rgba(26,38,84,0.6)");
      bg.addColorStop(0.5, "rgba(10,14,38,0.92)");
      bg.addColorStop(1, "rgba(3,4,12,1)");
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
      for (var s = 0; s < stars.length; s++) {
        var sp = stars[s];
        ctx.globalAlpha = 0.2 + 0.55 * Math.abs(Math.sin(time * 0.8 + sp.ph));
        ctx.fillStyle = sp.layer === 2 ? "#ffe2a8" : (sp.layer === 1 ? "#bcd8ff" : "#ffffff");
        ctx.beginPath(); ctx.arc(((sp.x + time * 0.003 * (1 + sp.layer)) % 1) * W, sp.y * H, sp.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      /* 은하 소용돌이 */
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(time * 0.03);
      for (var arm = 0; arm < 3; arm++) {
        ctx.beginPath();
        for (var k = 0; k < 50; k++) {
          var rr = 10 + k * 2.2, aa = arm * 2.1 + k * 0.09;
          var px = Math.cos(aa) * rr, py = Math.sin(aa) * rr * 0.42;
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = "rgba(150,190,255,0.10)"; ctx.lineWidth = 7; ctx.stroke();
      }
      ctx.restore();
      /* 🌀 v15 프랙탈 — 황금각 137.5° 자기유사 소용돌이 3층 + 45개 후보 파문 */
      K.drawFractal2D(ctx, cx, cy, Math.min(W, H) * 0.55, time, "#ffd66b", { count: 45 });
      /* 지구 슈만(에메랄드)·은하(보라) 바탕 파동 */
      for (var e = 0; e < 3; e++) {
        var el = ((time * 0.5 + e / 3) % 1);
        var er = Math.min(W, H) * 0.17 + el * Math.min(W, H) * 0.55;
        ctx.strokeStyle = "rgba(92,240,192," + ((1 - el) * 0.45).toFixed(3) + ")";
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.ellipse(cx, cy, er, er * 0.4, 0, 0, Math.PI * 2); ctx.stroke();
      }
      for (var g2 = 0; g2 < 3; g2++) {
        var gl = ((time * 0.24 + g2 / 3) % 1);
        var gr = Math.min(W, H) * 0.9 * (1 - gl * 0.8);
        ctx.strokeStyle = "rgba(196,167,255," + (Math.sin(gl * Math.PI) * 0.4).toFixed(3) + ")";
        ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.ellipse(cx, cy, gr, gr * 0.45, 0.32, 0, Math.PI * 2); ctx.stroke();
      }
      /* 🛰️ v17 작은 태양계 — 지구본이 지구 궤도로 옮겨 앉고, 그 안쪽에서 10개 천체가 공전한다 */
      drawSolar2D(ctx, cx, cy, Math.min(W, H) * 0.085, time);

      var n = state.pairs.length || 0;
      var srcList = n ? state.pairs.map(function (p) { return p.from; }) : (state.sources || []);
      /* 연결선 */
      for (var i = 0; i < n; i++) {
        var prog = (i < tl.index) ? 1 : (i === tl.index ? K.ease(tl.lockP) : 0);
        if (prog <= 0) continue;
        var a1 = sourceXY(i), b1 = partnerXY(i);
        var ex = K.lerp(a1.x, b1.x, prog), ey = K.lerp(a1.y, b1.y, prog);
        ctx.save();
        ctx.strokeStyle = "rgba(255,227,154," + (0.55 + 0.3 * Math.abs(Math.sin(time * 2.2 + i))).toFixed(3) + ")";
        ctx.lineWidth = 1.8; ctx.shadowColor = "rgba(255,214,107,0.8)"; ctx.shadowBlur = 8;
        ctx.beginPath(); ctx.moveTo(a1.x, a1.y); ctx.lineTo(ex, ey); ctx.stroke();
        ctx.restore();
      }
      /* 발신 공 */
      for (var i2 = 0; i2 < srcList.length; i2++) {
        var p1 = sourceXY(i2);
        var act = state.playing && n > 0 && tl.index === i2;
        var rad = Math.min(W, H) * (act ? 0.052 : 0.044);
        if (act) {
          /* 스캔 링 + 후보 불꽃 */
          var scanR = rad * (1.3 + tl.progress * 2.1);
          ctx.save();
          ctx.strokeStyle = "rgba(155,232,255," + ((1 - tl.progress) * 0.8 + 0.15).toFixed(3) + ")";
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(p1.x, p1.y, scanR, 0, Math.PI * 2); ctx.stroke();
          var cnt = Math.max(10, Math.min(39, state.candidates || 39));
          for (var k3 = 0; k3 < cnt; k3++) {
            var ang = (k3 / cnt) * Math.PI * 2 + time * (0.8 + tl.progress * 1.6);
            var rk = rad * (1.15 + 0.75 * ((k3 * 37 % 11) / 11) + tl.progress * 0.3);
            ctx.fillStyle = "rgba(191,228,255," + (0.3 + 0.6 * Math.abs(Math.sin(time * 3 + k3))).toFixed(3) + ")";
            ctx.beginPath(); ctx.arc(p1.x + Math.cos(ang) * rk, p1.y + Math.sin(ang) * rk * 0.7, 1.4, 0, Math.PI * 2); ctx.fill();
          }
          ctx.restore();
          /* 레이더 부채 — 돌아가는 빛조각 */
          ctx.save();
          var sw = time * 4.6;
          ctx.strokeStyle = "rgba(215,244,255," + (0.28 + 0.2 * Math.abs(Math.sin(time * 5.2))).toFixed(3) + ")";
          ctx.lineWidth = 6;
          ctx.beginPath(); ctx.arc(p1.x, p1.y, rad * (1.5 + tl.progress * 1.1), sw, sw + 0.75); ctx.stroke();
          ctx.restore();
        }
        ball(p1.x, p1.y, rad * (act ? 1.12 : 1), srcList[i2], false, 1);
      }
      /* 짝꿍 공 + 공명도 % */
      for (var i3 = 0; i3 < n; i3++) {
        var lp = (i3 < tl.index) ? 1 : (i3 === tl.index ? K.ease(tl.lockP) : 0);
        if (lp <= 0) continue;
        var a3 = sourceXY(i3), b3 = partnerXY(i3);
        var x3 = K.lerp(a3.x, b3.x, lp), y3 = K.lerp(a3.y, b3.y, lp) - Math.sin(lp * Math.PI) * 14;
        var rr3 = Math.min(W, H) * 0.05 * (0.5 + 0.5 * lp);
        ctx.save();
        ctx.globalAlpha = Math.min(1, lp * 1.6);
        ctx.strokeStyle = "rgba(255,214,107,0.75)"; ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.arc(x3, y3, rr3 * 1.45, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
        ball(x3, y3, rr3, state.pairs[i3].to, true, Math.min(1, lp * 1.6));
        if (lp > 0.85) {
          ctx.save();
          ctx.fillStyle = "#ffe7ab";
          ctx.font = "800 9px -apple-system, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(state.pairs[i3].pct.toFixed(1) + "%", b3.x, b3.y + rr3 + 12);
          ctx.restore();
        }
      }
    }

    function loop(now) {
      raf = requestAnimationFrame(loop);
      if (!state.active) return;
      var t = now / 1000;
      var dt2 = last ? Math.min(0.06, t - last) : 0.016;
      last = t;
      if (state.playing) state.t += dt2;
      var n = state.pairs.length || MAX_SOURCES;
      var tl = timeline(state.playing ? state.t : -1, n);
      state.phase = tl.phase; state.index = tl.index;
      if (state.playing) {
        if (tl.phase === "scan" && state.firedScan < tl.index) {
          state.firedScan = tl.index;
          var ps = state.pairs[tl.index] || {};
          fire(opts, "scan", { index: tl.index, total: n, from: ps.from || 0, candidates: state.candidates, steps: state.steps });
        }
        if ((tl.phase === "lock" || tl.phase === "done") && state.firedLock < tl.index) {
          state.firedLock = tl.index;
          var pl = state.pairs[tl.index] || {};
          fire(opts, "lock", {
            index: tl.index, total: n, from: pl.from || 0, to: pl.to || 0,
            pct: Number(pl.pct) || 0, margin: Number(pl.margin) || 0,
            runnerUp: Number(pl.runnerUp) || 0, runnerPct: Number(pl.runnerPct) || 0, hz: Number(pl.hz) || 0
          });
        }
        if (tl.phase === "done" && !state.done) {
          state.done = true;
          fire(opts, "done", { numbers: state.numbers.slice() });
          if (state.onDone) { var cb = state.onDone; state.onDone = null; cb(); }
        }
      }
      draw(t);
    }
    raf = requestAnimationFrame(loop);

    return {
      mode: "2d", state: state, ctx2d: ctx,
      fractal: { mode: "2d", spec: (CORE && CORE.fractalSpec) ? CORE.fractalSpec() : fractalSpecFallback(), rings: 45, calls: 0 },
      /* 🛰️ v17 2D 폴백에도 같은 열 개 천체·궤도·이름 배지 */
      solar: { bodies: SOLAR2D.length, spec: SOLAR2D, scale: SOLAR_SCALE2D, mode: "2d", calls: 0, labels: 9 },
      play: function (result, doneCb) {
        state.pairs = (result && result.pairs ? result.pairs : []).slice();
        state.sources = (result && result.sources ? result.sources : []).slice();
        state.numbers = (result && result.numbers ? result.numbers : []).slice();
        state.round = (result && result.round) || 0;
        state.steps = (result && result.steps) || (CORE ? CORE.PAIR_STEPS : 360);
        state.candidates = (result && result.scan && result.scan.candidates) || 39;
        state.playing = true; state.done = false; state.t = 0;
        state.firedScan = -1; state.firedLock = -1; state.index = -1;
        state.onDone = doneCb || null;
      },
      setSources: function (nums) {
        state.pairs = [];
        state.sources = (nums || []).slice(0, MAX_SOURCES);
      },
      idle: function () {
        state.playing = false; state.done = true; state.pairs = []; state.t = 0; state.index = -1;
      },
      resize: resize,
      pause: function () { state.active = false; last = 0; },
      resume: function () { state.active = true; last = 0; },
      setCamera: function () {},
      stats: function () { return { calls: 0, triangles: 0, budget: DRAW_BUDGET }; },
      dispose: function () { if (raf) cancelAnimationFrame(raf); }
    };
  }

  function create(canvas, opts) {
    opts = opts || {};
    var lastError = "";
    /* v17: ?gl=0 으로 열면 WebGL 이 되는 브라우저에서도 2D 폴백 태양계를 확인할 수 있다 */
    var force2d = false;
    try { force2d = /(?:^|[?&])gl=0(?:&|$)/.test(String((typeof window !== "undefined" && window.location && window.location.search) || "")); } catch (e0) { force2d = false; }
    if (!force2d && K && K.detectWebGL && K.detectWebGL(canvas)) {
      try { return build3D(canvas, opts); }
      catch (e) { lastError = e && e.message ? e.message : String(e); }
    } else if (force2d) {
      lastError = "?gl=0 · 2D 폴백";
    } else if (!K || !K.detectWebGL) {
      lastError = "WebGL 감지기를 찾지 못했습니다";
    } else {
      lastError = "WebGL 을 쓸 수 없습니다";
    }
    var fresh = canvas;
    try { if (canvas && canvas.parentNode) { var clone = canvas.cloneNode(false); canvas.parentNode.replaceChild(clone, canvas); fresh = clone; } } catch (e2) { fresh = canvas; }
    var r = build2D(fresh, opts);
    r.error = lastError;
    return r;
  }

  return { create: create, TIMING: TIMING, DRAW_BUDGET: DRAW_BUDGET, MAX_SOURCES: MAX_SOURCES };
})();
if (typeof window !== "undefined") window.LottoPair = LottoPair;
/* ═══════════════════════════════════════════════════════════════
   🏛️ 3. AI 원탁 우주 회의장 (v12)
   · 가운데 빛나는 황금·에메랄드 코어 = 로또 45구체 홀로그램(인스턴스 1드로우콜)
   · 활성화된 위원 수(1~5명)만큼 고유 색 오브 + 오라 링이 코어 주위를 둥실둥실 공전
   · 🗳️ 위원회 소집 중에는 오브가 코어로 에너지 광선·입자를 쏘며 빠르게 공전
   · 집계가 끝나면 공통 번호 링이 황금빛으로 빛난다
   · WebGL 이 막히면 같은 장면을 2D 캔버스로 그린다 (드로우콜 예산 96 이하)
   ═══════════════════════════════════════════════════════════════ */
var LottoCouncil = (function () {
  var K = Lotto3DKit;
  var CORE = (typeof window !== "undefined" && window.LottoCore) ? window.LottoCore : null;
  var MEMBER_MAX = 5;
  var MEMBER_COLORS = [0x7cc4ff, 0x6ee7a8, 0xffd66b, 0xc4a7ff, 0xff9ec4];
  var MEMBER_CSS = ["#7cc4ff", "#6ee7a8", "#ffd66b", "#c4a7ff", "#ff9ec4"];
  var ORBIT_R = 2.55;
  var TIMING = { orbit: 0.42, summonBoost: 2.8, beat: 1.9, reveal: 1.4 };
  var DRAW_BUDGET = 96;

  /* 위원 목록 정리 — 코어와 테스트가 같은 모양을 쓴다 */
  function normalizeMembers(list) {
    var out = [];
    var src = list || [];
    for (var i = 0; i < src.length && i < MEMBER_MAX; i++) {
      var m = src[i] || {};
      out.push({
        index: Number(m.index) || i + 1,
        name: m.name || ("위원 " + (i + 1)),
        emoji: m.emoji || "🗳️",
        color: MEMBER_COLORS[i % MEMBER_COLORS.length],
        css: MEMBER_CSS[i % MEMBER_CSS.length]
      });
    }
    return out;
  }

  function makeState() {
    return {
      members: [], phase: "idle", t: 0, active: true,
      summon: 0, revealP: 0, done: true, pending: null, onDone: null, common: null
    };
  }

  function fire(opts, type, data) {
    if (!opts || typeof opts.onEvent !== "function") return;
    var ev = { type: type };
    if (data) for (var k in data) if (Object.prototype.hasOwnProperty.call(data, k)) ev[k] = data[k];
    try { opts.onEvent(ev); } catch (e) { /* 화면 이벤트는 무대를 멈추지 않는다 */ }
  }

  /* ── 3D ── */
  function build3D(canvas, opts) {
    opts = opts || {};
    var state = makeState();
    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    var scene = new THREE.Scene();
    scene.background = null;
    scene.fog = new THREE.FogExp2(0x040610, 0.026);
    var camera = new THREE.PerspectiveCamera(44, 1, 0.1, 200);
    var cam = { theta: 0.42, phi: 0.36, dist: 8.7, target: new THREE.Vector3(0, -0.02, 0) };
    scene.add(new THREE.AmbientLight(0xa9c6ff, 0.72));
    var keyLight = new THREE.PointLight(0xffd66b, 30, 34);
    keyLight.position.set(2.4, 4.8, 4.6);
    scene.add(keyLight);
    var rimLight = new THREE.PointLight(0x46f0bd, 22, 28);
    rimLight.position.set(-4.4, -1.8, -3.8);
    scene.add(rimLight);

    /* 별 + 은은한 성운 (드로우콜 2) */
    var stars = K.starField(900, 20, 58, 0.36, 0xffffff, 0.95);
    scene.add(stars);
    var nebula = new THREE.Sprite(new THREE.SpriteMaterial({
      map: K.nebulaTexture(21, "#1d6f5a", "#7a5a12"), transparent: true, opacity: 0.3,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    nebula.scale.set(28, 28, 1);
    nebula.position.set(0, 1.5, -17);
    scene.add(nebula);

    /* 원탁 — 황금 테 + 반투명 상판 (드로우콜 2) */
    var tableRing = new THREE.Mesh(
      new THREE.TorusGeometry(3.02, 0.05, 8, 76),
      new THREE.MeshStandardMaterial({ color: 0xffd66b, metalness: 0.92, roughness: 0.26, emissive: 0x3a2400, emissiveIntensity: 0.8 })
    );
    tableRing.rotation.x = Math.PI / 2;
    tableRing.position.y = -0.94;
    scene.add(tableRing);
    var tableDisc = new THREE.Mesh(
      new THREE.CircleGeometry(2.98, 64),
      new THREE.MeshBasicMaterial({ color: 0x123a26, transparent: true, opacity: 0.62, side: THREE.DoubleSide, depthWrite: false })
    );
    tableDisc.rotation.x = -Math.PI / 2;
    tableDisc.position.y = -0.95;
    scene.add(tableDisc);
    var tableInner = new THREE.Mesh(
      new THREE.TorusGeometry(2.1, 0.012, 6, 64),
      new THREE.MeshBasicMaterial({ color: 0x6ee7a8, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    tableInner.rotation.x = Math.PI / 2;
    tableInner.position.y = -0.93;
    scene.add(tableInner);

    /* ── 중앙 코어: 황금·에메랄드 45구체 홀로그램 ── */
    var coreGroup = new THREE.Group();
    scene.add(coreGroup);
    var coreMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.74, 32, 22),
      new THREE.MeshStandardMaterial({ color: 0xffd66b, emissive: 0xffab25, emissiveIntensity: 1.05, metalness: 0.62, roughness: 0.22 })
    );
    coreGroup.add(coreMesh);
    var coreShell = new THREE.Mesh(
      new THREE.SphereGeometry(0.9, 26, 18),
      new THREE.MeshBasicMaterial({ color: 0x5cffc0, transparent: true, opacity: 0.15, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    coreGroup.add(coreShell);
    var coreGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: K.glowTexture("councilcore", "rgba(255,234,168,0.95)", "rgba(70,240,190,0.34)"),
      transparent: true, opacity: 0.82, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    coreGlow.scale.set(3.6, 3.6, 1);
    coreGroup.add(coreGlow);

    /* 45개 번호 구체 — 인스턴스 1장으로 묶어 드로우콜을 아낀다 */
    var orbGeo = new THREE.SphereGeometry(0.048, 6, 5);
    var orbMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.96 });
    var orbs = new THREE.InstancedMesh(orbGeo, orbMat, 45);
    var tmpColor = new THREE.Color();
    for (var bn = 1; bn <= 45; bn++) {
      tmpColor.set(K.ballColor(bn));
      if (orbs.setColorAt) orbs.setColorAt(bn - 1, tmpColor);
    }
    if (orbs.instanceColor) orbs.instanceColor.needsUpdate = true;
    coreGroup.add(orbs);

    /* 궤도 링 3겹 (드로우콜 3) */
    var coreRings = [];
    for (var cr = 0; cr < 3; cr++) {
      var ring = new THREE.Mesh(
        new THREE.TorusGeometry(1.08 + cr * 0.26, 0.007, 4, 64),
        new THREE.MeshBasicMaterial({ color: cr % 2 ? 0x6ee7a8 : 0xffd66b, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      ring.rotation.x = Math.PI / 2 - 0.22 + cr * 0.18;
      ring.rotation.z = cr * 0.6;
      coreGroup.add(ring);
      coreRings.push(ring);
    }

    /* ── 위원 오브 ── */
    var memberGroup = new THREE.Group();
    scene.add(memberGroup);
    var orbs3d = [];
    function clearGroup(g) {
      for (var i = g.children.length - 1; i >= 0; i--) {
        var ch = g.children[i];
        g.remove(ch);
        if (ch.geometry) ch.geometry.dispose();
        if (ch.material) {
          if (ch.material.map && ch.material.map.dispose) ch.material.map.dispose();
          ch.material.dispose();
        }
      }
    }
    function setMembers(list) {
      state.members = normalizeMembers(list);
      clearGroup(memberGroup);
      orbs3d = [];
      for (var i = 0; i < state.members.length; i++) {
        var m = state.members[i];
        var g = new THREE.Group();
        var body = new THREE.Mesh(
          new THREE.SphereGeometry(0.19, 16, 12),
          new THREE.MeshStandardMaterial({ color: m.color, emissive: m.color, emissiveIntensity: 1.25, metalness: 0.35, roughness: 0.22 })
        );
        g.add(body);
        var aura = new THREE.Mesh(
          new THREE.TorusGeometry(0.33, 0.02, 6, 34),
          new THREE.MeshBasicMaterial({ color: m.color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false })
        );
        aura.rotation.x = Math.PI / 2 - 0.35;
        g.add(aura);
        var halo = new THREE.Sprite(new THREE.SpriteMaterial({
          map: K.glowTexture("council" + i, m.css, m.css),
          color: 0xffffff, transparent: true, opacity: 0.42, depthWrite: false, blending: THREE.AdditiveBlending
        }));
        halo.scale.set(0.95, 0.95, 1);
        g.add(halo);
        memberGroup.add(g);
        orbs3d.push({ group: g, body: body, aura: aura, halo: halo, base: (i / Math.max(1, state.members.length)) * Math.PI * 2 });
      }
      state.done = true;
    }

    /* ── 에너지 광선 (전 위원 합쳐 1드로우콜) ── */
    var beamGeo = new THREE.BufferGeometry();
    var beamArr = new Float32Array(MEMBER_MAX * 6);
    beamGeo.setAttribute("position", new THREE.BufferAttribute(beamArr, 3));
    var beamMat = new THREE.LineBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    var beams = new THREE.LineSegments(beamGeo, beamMat);
    scene.add(beams);

    /* ── 코어로 빨려드는 에너지 입자 (1드로우콜) ── */
    var sparkCount = 72;
    var sparkGeo = new THREE.BufferGeometry();
    var sparkArr = new Float32Array(sparkCount * 3);
    sparkGeo.setAttribute("position", new THREE.BufferAttribute(sparkArr, 3));
    var sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({
      map: K.glowTexture("councilspark", "rgba(255,255,255,1)", "rgba(255,214,107,0.4)"),
      color: 0xffe6a0, size: 0.11, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    scene.add(sparks);
    var sparkSeed = [];
    for (var sp = 0; sp < sparkCount; sp++) sparkSeed.push({ ph: Math.random(), ang: Math.random() * Math.PI * 2, r: 1.4 + Math.random() * 1.5 });

    /* ── 공통 번호 링 (소집 완료 후 빛난다) ── */
    var commonRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.3, 0.05, 8, 72),
      new THREE.MeshBasicMaterial({ color: 0xffd66b, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    commonRing.rotation.x = Math.PI / 2 - 0.3;
    commonRing.visible = false;
    coreGroup.add(commonRing);
    var commonRing2 = new THREE.Mesh(
      new THREE.TorusGeometry(1.48, 0.02, 8, 72),
      new THREE.MeshBasicMaterial({ color: 0x6ee7a8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    commonRing2.rotation.x = Math.PI / 2 - 0.3;
    commonRing2.visible = false;
    coreGroup.add(commonRing2);

    /* 카메라 · 입력 */
    function updateCamera() {
      var x = cam.target.x + cam.dist * Math.sin(cam.theta) * Math.cos(cam.phi);
      var y = cam.target.y + cam.dist * Math.sin(cam.phi);
      var z = cam.target.z + cam.dist * Math.cos(cam.theta) * Math.cos(cam.phi);
      camera.position.set(x, y, z);
      camera.lookAt(cam.target);
    }
    updateCamera();
    var orbit = K.attachOrbit(canvas, cam, updateCamera, { minDist: 3.6, maxDist: 13, minPhi: 0.04, maxPhi: 1.1 });

    var dummy = new THREE.Object3D();
    function updateCoreOrbs(time, boost) {
      for (var n = 1; n <= 45; n++) {
        var ringNo = n % 3;
        var rr = 0.99 + ringNo * 0.17;
        var dir = ringNo % 2 ? -1 : 1;
        var a = (n / 45) * Math.PI * 2 * (ringNo + 1) + time * (0.32 + ringNo * 0.16) * dir * (1 + boost * 0.8);
        dummy.position.set(Math.cos(a) * rr, Math.sin(a * 0.5 + n) * rr * 0.42, Math.sin(a) * rr);
        dummy.scale.setScalar(1 + 0.35 * Math.sin(time * 2 + n));
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        orbs.setMatrixAt(n - 1, dummy.matrix);
      }
      orbs.instanceMatrix.needsUpdate = true;
    }
    updateCoreOrbs(0, 0);

    /* ── 상태 ── */
    function idle() {
      state.phase = "idle";
      state.summon = 0;
      state.revealP = 0;
      state.pending = null;
      state.onDone = null;
      state.common = null;
      state.done = true;
      commonRing.visible = false;
      commonRing2.visible = false;
      beamMat.opacity = 0;
      sparks.material.opacity = 0;
    }
    function beginSummon(list) {
      if (list && list.length) setMembers(list);
      state.phase = "summon";
      state.summon = 0;
      state.revealP = 0;
      state.pending = null;
      state.done = false;
      state.common = null;
      commonRing.visible = false;
      commonRing2.visible = false;
      fire(opts, "summon", { members: state.members.slice() });
    }
    function reveal(common, cb) {
      state.phase = "reveal";
      state.revealP = 0;
      state.done = false;
      state.common = common || null;
      state.onDone = cb || null;
      commonRing.visible = true;
      commonRing2.visible = true;
      fire(opts, "reveal", { common: common || null });
    }
    function summon(members, common, cb) {
      beginSummon(members);
      state.pending = { wait: TIMING.beat, common: common || null, cb: cb || null };
    }

    function tick(dt, time) {
      state.t = time;
      var summoning = state.phase === "summon";
      var revealing = state.phase === "reveal";
      var boost = summoning ? 1 : revealing ? 0.4 : 0;
      if (state.summon < 1 && (summoning || revealing)) state.summon = Math.min(1, state.summon + dt * 2.2);
      if (!summoning && !revealing) state.summon = Math.max(0, state.summon - dt * 1.6);
      var spin = TIMING.orbit * (1 + boost * (TIMING.summonBoost - 1));

      /* 위원 오브 공전 — 소집 중에는 코어 쪽으로 조금씩 조여들며 빨라진다 */
      for (var i = 0; i < orbs3d.length; i++) {
        var o = orbs3d[i];
        var ang = o.base + time * spin;
        var rad = ORBIT_R - state.summon * 0.34 + Math.sin(time * 1.3 + i) * 0.06;
        var y = 0.28 + Math.sin(time * 0.85 + i * 1.7) * 0.24;
        o.group.position.set(Math.cos(ang) * rad, y, Math.sin(ang) * rad);
        o.aura.rotation.z += dt * (1.4 + boost * 3.4);
        var pulse = 0.55 + 0.45 * Math.sin(time * 2.4 + i * 0.9);
        o.halo.material.opacity = 0.34 + pulse * 0.2 + boost * 0.12;
        o.halo.scale.setScalar(1.0 + pulse * 0.1 + boost * 0.14);
        o.body.scale.setScalar(1 + pulse * 0.05 + boost * 0.08);
      }

      /* 광선: 위원 → 코어 */
      beamMat.opacity = 0;
      if (state.summon > 0.02) {
        beamMat.opacity = (0.42 + 0.3 * Math.sin(time * 9)) * state.summon;
        for (var b = 0; b < MEMBER_MAX; b++) {
          var p = orbs3d[b] ? orbs3d[b].group.position : null;
          var o6 = b * 6;
          if (p) {
            beamArr[o6] = p.x; beamArr[o6 + 1] = p.y; beamArr[o6 + 2] = p.z;
          } else {
            beamArr[o6] = 0; beamArr[o6 + 1] = 0; beamArr[o6 + 2] = 0;
          }
          beamArr[o6 + 3] = 0; beamArr[o6 + 4] = 0; beamArr[o6 + 5] = 0;
        }
        beamGeo.attributes.position.needsUpdate = true;
      }

      /* 에너지 입자 — 바깥에서 코어로 */
      sparks.material.opacity = state.summon * 0.85;
      if (state.summon > 0.02) {
        for (var s = 0; s < sparkCount; s++) {
          var sd = sparkSeed[s];
          var prog = ((time * (0.6 + boost * 0.9) + sd.ph) % 1);
          var rr2 = sd.r * (1 - prog);
          var aa = sd.ang + time * 1.1;
          sparkArr[s * 3] = Math.cos(aa) * rr2;
          sparkArr[s * 3 + 1] = Math.sin(time * 1.4 + sd.ph * 7) * rr2 * 0.4;
          sparkArr[s * 3 + 2] = Math.sin(aa) * rr2;
        }
        sparkGeo.attributes.position.needsUpdate = true;
      }

      /* 코어 자전·맥박 */
      coreMesh.rotation.y += dt * (0.35 + boost * 0.8);
      coreShell.rotation.y -= dt * (0.22 + boost * 0.5);
      var corePulse = 0.86 + 0.14 * Math.sin(time * 1.9) + state.summon * 0.16;
      coreMesh.scale.setScalar(corePulse);
      coreGlow.material.opacity = 0.68 + 0.18 * Math.sin(time * 1.7) + state.summon * 0.12;
      coreGlow.scale.setScalar(3.4 + Math.sin(time * 1.3) * 0.22 + state.summon * 0.5);
      for (var r2 = 0; r2 < coreRings.length; r2++) {
        coreRings[r2].rotation.z += dt * (0.1 + r2 * 0.06) * (r2 % 2 ? -1 : 1) * (1 + boost);
      }
      updateCoreOrbs(time, boost);
      stars.rotation.y = time * 0.006;

      /* 공통 번호 링 */
      if (revealing) {
        state.revealP = Math.min(1, state.revealP + dt / TIMING.reveal);
        var e = state.revealP;
        var k = K.easeOut(e);
        commonRing.scale.setScalar(0.55 + k * 0.55);
        commonRing2.scale.setScalar(0.5 + k * 0.7);
        if (e < 1) {
          commonRing.material.opacity = Math.sin(e * Math.PI * 0.85) * 0.95;
          commonRing2.material.opacity = Math.sin(e * Math.PI) * 0.62;
        } else {
          /* 집계가 끝난 뒤에도 공통 번호 링은 은은하게 계속 빛난다 */
          commonRing.material.opacity = 0.52 + 0.2 * Math.sin(time * 2.2);
          commonRing2.material.opacity = 0.26 + 0.12 * Math.sin(time * 1.7 + 1);
        }
        commonRing.rotation.z += dt * 0.6;
        commonRing2.rotation.z -= dt * 0.4;
        if (state.revealP >= 1 && !state.done) {
          state.done = true;
          var cb = state.onDone;
          state.onDone = null;
          if (cb) { try { cb(); } catch (err) {} }
        }
      }

      /* 예약된 공개 (소집 시작 → 잠시 뒤 집계 연출) */
      if (state.pending) {
        state.pending.wait -= dt;
        if (state.pending.wait <= 0) {
          var pd = state.pending;
          state.pending = null;
          reveal(pd.common, pd.cb);
        }
      }
    }

    function resize() {
      var w = canvas.clientWidth || 360;
      var h = canvas.clientHeight || 240;
      if (w < 2 || h < 2) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(resize).observe(canvas);
    resize();

    var last = 0, tAcc = 0, raf = null;
    function drawFrame(dt, time) {
      tick(dt, time);
      if (!orbit.isDragging()) {
        /* 기준 위치에서 아주 조금만 숨 쉰다 — 프레임마다 더하면 카메라가 흘러간다 */
        var cx2 = cam.target.x + cam.dist * Math.sin(cam.theta) * Math.cos(cam.phi);
        var cy2 = cam.target.y + cam.dist * Math.sin(cam.phi) + Math.sin(time * 0.22) * 0.08;
        var cz2 = cam.target.z + cam.dist * Math.cos(cam.theta) * Math.cos(cam.phi);
        camera.position.set(cx2, cy2, cz2);
        camera.lookAt(cam.target);
      }
      renderer.render(scene, camera);
    }
    function loop(now) {
      raf = requestAnimationFrame(loop);
      if (!state.active) { last = 0; return; }
      var t = now / 1000;
      var dt = last ? Math.min(0.06, t - last) : 0.016;
      last = t;
      tAcc += dt;
      drawFrame(dt, tAcc);
    }
    raf = requestAnimationFrame(loop);

    return {
      mode: "3d", scene: scene, camera: camera, renderer: renderer, state: state,
      setMembers: setMembers, idle: idle, beginSummon: beginSummon, reveal: reveal, summon: summon,
      step: function (dt) { tAcc += dt; drawFrame(dt, tAcc); },
      pause: function () { state.active = false; last = 0; },
      resume: function () { state.active = true; last = 0; },
      setCamera: function (theta, phi, dist) { cam.theta = theta; cam.phi = phi; cam.dist = dist; updateCamera(); },
      stats: function () { return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, budget: DRAW_BUDGET }; },
      resize: resize,
      dispose: function () { if (raf) cancelAnimationFrame(raf); orbit.reset(); renderer.dispose(); }
    };
  }

  /* ── 2D 폴백: 같은 이야기를 캔버스로 ── */
  function build2D(canvas, opts) {
    opts = opts || {};
    var state = makeState();
    var ctx = canvas.getContext("2d");
    var W = 0, H = 0, dpr = Math.min(window.devicePixelRatio || 1, 2);
    function resize() {
      W = canvas.clientWidth || 360;
      H = canvas.clientHeight || 240;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(resize).observe(canvas);

    var stars = [];
    for (var s = 0; s < 110; s++) stars.push({ x: Math.random(), y: Math.random(), r: 0.5 + Math.random() * 1.5, ph: Math.random() * 6.28 });

    function setMembers(list) { state.members = normalizeMembers(list); state.done = true; }
    function idle() {
      state.phase = "idle"; state.summon = 0; state.revealP = 0;
      state.pending = null; state.onDone = null; state.common = null; state.done = true;
    }
    function beginSummon(list) {
      if (list && list.length) setMembers(list);
      state.phase = "summon"; state.summon = 0; state.revealP = 0; state.done = false; state.common = null;
      fire(opts, "summon", { members: state.members.slice() });
    }
    function reveal(common, cb) {
      state.phase = "reveal"; state.revealP = 0; state.done = false;
      state.common = common || null; state.onDone = cb || null;
      fire(opts, "reveal", { common: common || null });
    }
    function summon(members, common, cb) {
      beginSummon(members);
      state.pending = { wait: TIMING.beat, common: common || null, cb: cb || null };
    }

    function coreXY() { return { x: W / 2, y: H / 2 } }

    function draw(time, dt) {
      dt = dt || 0.016;
      var c = coreXY(), cx = c.x, cy = c.y;
      var boost = state.phase === "summon" ? 1 : state.phase === "reveal" ? 0.4 : 0;
      if (state.summon < 1 && (state.phase === "summon" || state.phase === "reveal")) state.summon = Math.min(1, state.summon + dt * 1.8);
      if (state.phase === "idle") state.summon = Math.max(0, state.summon - dt * 1.6);
      ctx.clearRect(0, 0, W, H);
      /* 별 */
      for (var i = 0; i < stars.length; i++) {
        var st = stars[i];
        ctx.globalAlpha = 0.2 + 0.5 * Math.abs(Math.sin(time * 0.7 + st.ph));
        ctx.fillStyle = i % 7 === 0 ? "#ffe3a4" : "#cfeaff";
        ctx.beginPath(); ctx.arc(st.x * W, st.y * H, st.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;

      /* 원탁 */
      var tw = Math.min(W * 0.46, 190), th = Math.min(H * 0.30, 62);
      ctx.save();
      var tg = ctx.createRadialGradient(cx, cy + 34, 4, cx, cy + 34, tw);
      tg.addColorStop(0, "rgba(30,90,66,0.5)");
      tg.addColorStop(1, "rgba(6,20,14,0.1)");
      ctx.fillStyle = tg;
      ctx.beginPath(); ctx.ellipse(cx, cy + 34, tw, th, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(255,214,107,0.55)"; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.ellipse(cx, cy + 34, tw, th, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();

      /* 위원 → 코어 광선 */
      var n = state.members.length;
      var pts = [];
      for (var m = 0; m < n; m++) {
        var ang = (m / Math.max(1, n)) * Math.PI * 2 + time * 0.42 * (1 + boost * 1.8);
        var rad = Math.min(W * 0.34, 132) - state.summon * 12;
        pts.push({ x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad * 0.42 + 8, member: state.members[m], ang: ang });
      }
      if (state.summon > 0.02) {
        ctx.save();
        ctx.strokeStyle = "rgba(255,224,138," + (0.35 + 0.35 * Math.abs(Math.sin(time * 5))) * state.summon + ")";
        ctx.lineWidth = 1.6;
        for (var b2 = 0; b2 < pts.length; b2++) {
          ctx.beginPath(); ctx.moveTo(pts[b2].x, pts[b2].y); ctx.lineTo(cx, cy); ctx.stroke();
        }
        ctx.restore();
      }

      /* 코어 — 황금·에메랄드 45구체 */
      var R = Math.min(W, H) * 0.135;
      var pulse = 0.5 + 0.5 * Math.sin(time * 1.8);
      var halo = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 2.4);
      halo.addColorStop(0, "rgba(255,226,150," + (0.32 + pulse * 0.14 + state.summon * 0.1) + ")");
      halo.addColorStop(0.5, "rgba(90,240,190," + (0.12 + pulse * 0.06) + ")");
      halo.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(cx, cy, R * 2.4, 0, Math.PI * 2); ctx.fill();
      var core = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R);
      core.addColorStop(0, "rgba(255,250,225,0.98)");
      core.addColorStop(0.45, "rgba(255,214,107,0.94)");
      core.addColorStop(1, "rgba(24,126,90,0.9)");
      ctx.fillStyle = core;
      ctx.beginPath(); ctx.arc(cx, cy, R * (0.92 + pulse * 0.06), 0, Math.PI * 2); ctx.fill();
      for (var k = 1; k <= 45; k++) {
        var ringNo = k % 3;
        var rr = R * (1.14 + ringNo * 0.28);
        var dir = ringNo % 2 ? -1 : 1;
        var a = (k / 45) * Math.PI * 2 * (ringNo + 1) + time * (0.4 + ringNo * 0.2) * dir * (1 + boost);
        ctx.globalAlpha = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(a + time * 0.6));
        ctx.fillStyle = K.ballColor(k);
        ctx.beginPath(); ctx.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.5, 2 + (k % 3) * 0.4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;

      /* 공통 번호 링 */
      if (state.phase === "reveal") {
        var e = state.revealP;
        var kk = K.easeOut(e);
        ctx.save();
        ctx.strokeStyle = "rgba(255,214,107," + (Math.sin(Math.min(1, e * 1.2) * Math.PI) * 0.9 + 0.1 * kk) + ")";
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.ellipse(cx, cy, R * (0.55 + kk * 0.9), R * (0.32 + kk * 0.5), 0, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = "rgba(110,231,168," + (Math.sin(Math.min(1, e) * Math.PI) * 0.6) + ")";
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.ellipse(cx, cy, R * (0.5 + kk * 1.3), R * (0.3 + kk * 0.7), 0, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }

      /* 위원 오브 */
      for (var p = 0; p < pts.length; p++) {
        var pt = pts[p];
        var pr = 15;
        var pg = ctx.createRadialGradient(pt.x - pr * 0.3, pt.y - pr * 0.35, 2, pt.x, pt.y, pr);
        pg.addColorStop(0, "rgba(255,255,255,0.95)");
        pg.addColorStop(0.45, pt.member.css);
        pg.addColorStop(1, "rgba(8,22,15,0.9)");
        ctx.fillStyle = pg;
        ctx.shadowColor = pt.member.css;
        ctx.shadowBlur = 10 + state.summon * 8;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, pr, 0, Math.PI * 2); ctx.fill();
        ctx.shadowBlur = 0;
        ctx.font = "13px -apple-system, 'Noto Sans KR', sans-serif";
        ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(pt.member.emoji, pt.x, pt.y + 1);
        ctx.fillStyle = "rgba(220,240,230,0.85)";
        ctx.font = "600 9px -apple-system, 'Noto Sans KR', sans-serif";
        ctx.fillText(pt.member.name, pt.x, pt.y + pr + 11);
        ctx.strokeStyle = "rgba(255,255,255," + (0.25 + 0.25 * Math.sin(time * 2 + p)) + ")";
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(pt.x, pt.y, pr + 6, pr * 0.4, 0, 0, Math.PI * 2); ctx.stroke();
      }

      ctx.fillStyle = "#ffe7ab";
      ctx.font = "800 12px -apple-system, 'Noto Sans KR', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(n + "인 위원회", cx, cy + R + 18);
      ctx.fillStyle = "rgba(190,220,203,0.75)";
      ctx.font = "600 9px -apple-system, 'Noto Sans KR', sans-serif";
      ctx.fillText(state.phase === "summon" ? "소집 중 · 코어로 에너지 집중" : "각자 6개 · 공통 번호 집계", cx, cy + R + 30);

      /* 예약 공개 */
      if (state.phase === "reveal") {
        state.revealP = Math.min(1, state.revealP + dt / TIMING.reveal);
        if (state.revealP >= 1 && !state.done) {
          state.done = true;
          var cb = state.onDone; state.onDone = null;
          if (cb) { try { cb(); } catch (err) {} }
        }
      }
      if (state.pending) {
        state.pending.wait -= dt;
        if (state.pending.wait <= 0) {
          var pd = state.pending; state.pending = null;
          reveal(pd.common, pd.cb);
        }
      }
    }

    var tAcc = 0, lastT = 0, raf = null;
    function loop(now) {
      raf = requestAnimationFrame(loop);
      if (!state.active) { lastT = 0; return; }
      var t = now / 1000;
      var dt = lastT ? Math.min(0.06, t - lastT) : 0.016;
      lastT = t; tAcc += dt;
      draw(tAcc, dt);
    }
    raf = requestAnimationFrame(loop);

    return {
      mode: "2d", state: state, ctx: ctx,
      setMembers: setMembers, idle: idle, beginSummon: beginSummon, reveal: reveal, summon: summon,
      step: function (dt) { tAcc += dt; draw(tAcc, dt); },
      pause: function () { state.active = false; lastT = 0; },
      resume: function () { state.active = true; lastT = 0; },
      setCamera: function () {},
      stats: function () { return { calls: 0, triangles: 0, budget: DRAW_BUDGET }; },
      resize: resize,
      dispose: function () { if (raf) cancelAnimationFrame(raf); }
    };
  }

  function create(canvas, opts) {
    opts = opts || {};
    var lastError = null;
    if (K.detectWebGL(canvas) && typeof THREE !== "undefined") {
      try { return build3D(canvas, opts); }
      catch (e) {
        lastError = e;
        try { console.warn("AI 원탁 우주 회의장을 만들지 못해 2D로 그립니다:", e && e.message); } catch (err) {}
      }
    }
    /* WebGL 컨텍스트가 이미 잡힌 캔버스에서는 2D 를 다시 얻을 수 없다 → 새 캔버스로 교체 */
    var target = canvas;
    if (canvas && canvas.cloneNode && canvas.parentNode) {
      var fresh = canvas.cloneNode(false);
      canvas.parentNode.replaceChild(fresh, canvas);
      target = fresh;
    }
    var r = build2D(target, opts);
    r.error = lastError;
    return r;
  }

  return {
    create: create, normalizeMembers: normalizeMembers,
    MEMBER_MAX: MEMBER_MAX, MEMBER_COLORS: MEMBER_COLORS, MEMBER_CSS: MEMBER_CSS,
    TIMING: TIMING, ORBIT_R: ORBIT_R, DRAW_BUDGET: DRAW_BUDGET
  };
})();

if (typeof window !== "undefined") window.LottoCouncil = LottoCouncil;
/* @@LOTTO_3D_END@@ */

