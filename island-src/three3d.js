/* ══════════════════════════════════════════════════════════════
   🧸 AI 무인도 · Three.js 장난감 디오라마 3D 렌더러  (v4 모바일 최적화)
   - 꿈꾸는 섬 스타일: 반들반들한 점토·원목 미니어처, 따뜻한 3점 조명
   - WebGL 이 막힌 브라우저(피클 인앱 등)를 위한 4단계 생성 확인 →
     실패하면 app.js 가 기존 2.5D Canvas 로 자동 전환한다.
   - 엔진(core.js)의 상태(city·dispPos)는 읽기만 한다.
   ── v4 최적화 ─────────────────────────────────────────────────
   · 정적 소품(지형 장식·야자수·바위·건축물·재료)을 꼭짓점 색으로
     하나의 지오메트리에 구워 draw call 476 → 60대
   · 시민 피규어도 몸통/팔다리를 각각 한 덩어리로 (20개 → 5개)
   · 그림자 512, 픽셀비 1.5 상한, 느려지면 자동으로 한 단계 더 가볍게
   · touch-action:none + 포인터 상태 머신(1손가락 회전·2손가락 핀치·관성)
   ══════════════════════════════════════════════════════════════ */
/* @@ISLAND_3D_START@@ */
(function () {
  "use strict";

  var T = window.THREE;
  if (!T) {
    window.Island3D = function () { return failApi("three-missing"); };
    return;
  }

  /* ── 작은 도우미 ─────────────────────────────────────────── */
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, k) { return a + (b - a) * k; }
  function hash1(n) {
    var h = Math.imul(n ^ 0x9e3779b9, 2654435761);
    h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
    return (h >>> 0) / 4294967296;
  }
  function hashStr(s) {
    var h = 2166136261;
    s = String(s || "");
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) / 4294967296;
  }
  function col(hex) { return new T.Color(hex); }
  function srgbCol(hex) { return new T.Color(hex).convertLinearToSRGB(); }
  function nowMs() { return (typeof performance !== "undefined" ? performance.now() : Date.now()); }

  /* ══════════════════════════════════════════════════════════
     드로콜 절감 — 정적 메시를 하나로 굽는다
     재질·색이 제각각인 수백 개 소품을 꼭짓점 색이 입혀진
     단일 지오메트리로 합치면 GPU 상태 변경이 사라진다.
     ══════════════════════════════════════════════════════════ */
  var B_WHITE = new T.Color(1, 1, 1);
  var _bn3 = new T.Matrix3();
  var _bm4a = new T.Matrix4(), _bm4b = new T.Matrix4();

  function bakeGeometry(parts) {
    var k, vTotal = 0, iTotal = 0;
    for (k = 0; k < parts.length; k++) {
      var g0 = parts[k].geo;
      var pc0 = g0.attributes && g0.attributes.position ? g0.attributes.position.count : 0;
      vTotal += pc0;
      iTotal += g0.index ? g0.index.count : pc0;
    }
    if (!vTotal) return null;
    var pos = new Float32Array(vTotal * 3), nor = new Float32Array(vTotal * 3), cols = new Float32Array(vTotal * 3);
    var idx = vTotal > 65000 ? new Uint32Array(iTotal) : new Uint16Array(iTotal);
    var vo = 0, io = 0;
    for (k = 0; k < parts.length; k++) {
      var p = parts[k], gg = p.geo;
      var pa = gg.attributes.position.array;
      var na = gg.attributes.normal ? gg.attributes.normal.array : null;
      var pc = gg.attributes.position.count;
      var mm = p.matrix || _bm4a.identity();
      var me = mm.elements;
      var nm = _bn3.getNormalMatrix(mm).elements;
      var c = p.color || B_WHITE;
      for (var i = 0; i < pc; i++) {
        var x = pa[i * 3], y = pa[i * 3 + 1], z = pa[i * 3 + 2], o = (vo + i) * 3;
        pos[o] = me[0] * x + me[4] * y + me[8] * z + me[12];
        pos[o + 1] = me[1] * x + me[5] * y + me[9] * z + me[13];
        pos[o + 2] = me[2] * x + me[6] * y + me[10] * z + me[14];
        if (na) {
          var nx = na[i * 3], ny = na[i * 3 + 1], nz = na[i * 3 + 2];
          var tx = nm[0] * nx + nm[3] * ny + nm[6] * nz;
          var ty = nm[1] * nx + nm[4] * ny + nm[7] * nz;
          var tz = nm[2] * nx + nm[5] * ny + nm[8] * nz;
          var ln = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1;
          nor[o] = tx / ln; nor[o + 1] = ty / ln; nor[o + 2] = tz / ln;
        } else { nor[o + 1] = 1; }
        cols[o] = c.r; cols[o + 1] = c.g; cols[o + 2] = c.b;
      }
      if (gg.index) { var ia = gg.index.array; for (var j = 0; j < ia.length; j++) idx[io++] = ia[j] + vo; }
      else { for (var j2 = 0; j2 < pc; j2++) idx[io++] = vo + j2; }
      vo += pc;
    }
    var out = new T.BufferGeometry();
    out.setAttribute("position", new T.BufferAttribute(pos, 3));
    out.setAttribute("normal", new T.BufferAttribute(nor, 3));
    out.setAttribute("color", new T.BufferAttribute(cols, 3));
    out.setIndex(new T.BufferAttribute(idx, 1));
    out.computeBoundingSphere();
    return out;
  }

  var _bakeMat = null, _bakeMatBasic = null;
  function bakeMaterial(basic) {
    if (basic) {
      if (!_bakeMatBasic) _bakeMatBasic = new T.MeshBasicMaterial({ vertexColors: true });
      return _bakeMatBasic;
    }
    if (!_bakeMat) _bakeMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.03 });
    return _bakeMat;
  }

  /* 그룹 안의 메시를 모은다. local=true 면 그룹 기준 좌표, 아니면 세계 좌표. */
  function collectParts(root, out, skip, local) {
    root.updateMatrixWorld(true);
    var inv = null;
    if (local) { inv = _bm4b.copy(root.matrixWorld).invert(); }
    root.traverse(function (o) {
      if (!o.isMesh || o.isSprite || !o.geometry) return;
      if (skip && skip.indexOf(o) >= 0) return;
      if (o.userData && o.userData.noBake) { o.userData.__bakeSkip = 1; return; }
      var mat = o.material;
      if (!mat || mat.wireframe || mat.colorWrite === false) { o.userData.__bakeSkip = 1; return; }
      if (!o.geometry.attributes || !o.geometry.attributes.position) { o.userData.__bakeSkip = 1; return; }
      var opaque = !mat.transparent || mat.opacity == null || mat.opacity >= 0.92;
      if (!opaque && !(o.userData && o.userData.blend)) { o.userData.__bakeSkip = 1; return; }
      var c = (mat.color || B_WHITE).clone();
      if (!opaque) {
        /* 반투명 볼터치 등은 아래 색과 섞어 불투명하게 근사 */
        c.lerp(new T.Color(o.userData.blend), 1 - (mat.opacity == null ? 1 : mat.opacity));
      }
      var m = new T.Matrix4().multiplyMatrices(inv || _bm4a.identity(), o.matrixWorld);
      out.push({ geo: o.geometry, matrix: m, color: c });
    });
    return out;
  }

  function partsMesh(parts, opt) {
    opt = opt || {};
    var geo = bakeGeometry(parts);
    if (!geo) return null;
    var mesh = new T.Mesh(geo, opt.material || bakeMaterial(!!opt.basic));
    mesh.castShadow = !!opt.cast;
    mesh.receiveShadow = opt.receive !== false;
    if (!opt.dynamic) mesh.matrixAutoUpdate = false;
    return mesh;
  }

  function disposeMesh(mesh) {
    if (!mesh) return;
    if (mesh.parent) mesh.parent.remove(mesh);
    if (mesh.geometry) mesh.geometry.dispose();
  }

  var SKINS = ["#f4cda8", "#e8b489", "#d99e70", "#c9885c", "#f7dcc0"];
  var HAIRS = ["#2b2118", "#4a3423", "#6b4a2f", "#1f1a16", "#a86b3c", "#8f8f99", "#3c2a4a"];
  var PANTS = ["#3b4a63", "#5b4636", "#2f3a4a", "#6d5a7a", "#42566b", "#7a5a45"];
  var SHOES = ["#23262e", "#3a2c22", "#2c3340"];

  /* 2.5D와 같은 색감 — 지형 */
  var TERR = {
    "~": { h: -0.58, cols: ["#2f7d8c", "#2a7382"] },
    "w": { h: -0.26, cols: ["#cdbb8e", "#d6c496"] },
    "s": { h: 0.12,  cols: ["#e4d1a2", "#ddc896", "#e9d7aa"] },
    ".": { h: 0.19,  cols: ["#6fae62", "#68a75c", "#79b96b", "#63a158"] },
    ",": { h: 0.19,  cols: ["#7cbd68", "#86c571", "#73b45f"] },
    "h": { h: 0.68,  cols: ["#86b96a", "#7fb263", "#8fc274"] },
    "r": { h: 0.31,  cols: ["#9a9c93", "#8f928a", "#a5a79d"] },
    "o": { h: 0.09, cols: ["#9fb985", "#96b07d"] }
  };

  /* ── 4단계 WebGL 생성 확인 ──────────────────────────────── */
  function detectWebGL() {
    if (typeof window.WebGLRenderingContext === "undefined" && typeof window.WebGL2RenderingContext === "undefined") {
      return { ok: false, reason: "no-webgl-api" };
    }
    var probe = null, ver = "";
    try {
      probe = document.createElement("canvas");
      var opts = { failIfMajorPerformanceCaveat: false, antialias: false, alpha: false, depth: true, stencil: false };
      /* 1) WebGL2 */
      try { probe.getContext("webgl2", opts); } catch (e) {}
      var gl = null;
      try { gl = probe.getContext("webgl2", opts); } catch (e) { gl = null; }
      if (gl) ver = "webgl2";
      /* 2) WebGL1 */
      if (!gl) { try { gl = probe.getContext("webgl", opts); } catch (e) { gl = null; } if (gl) ver = "webgl1"; }
      /* 3) 실험용 이름 */
      if (!gl) { try { gl = probe.getContext("experimental-webgl", opts); } catch (e) { gl = null; } if (gl) ver = "experimental-webgl"; }
      /* 4) 실제 그리기 가능 여부까지 확인 */
      if (!gl) return { ok: false, reason: "context-null" };
      if (gl.isContextLost && gl.isContextLost()) return { ok: false, reason: "context-lost" };
      var maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0;
      if (!(maxTex > 0)) return { ok: false, reason: "no-texture" };
      return { ok: true, version: ver };
    } catch (e) {
      return { ok: false, reason: "probe-error" };
    }
  }

  function failApi(reason) {
    var noop = function () {};
    return {
      ok: false, reason: reason || "unsupported", mode: "2d",
      frame: noop, resize: noop, pick: function () { return null; }, pointerDown: noop,
      pointerMove: noop, pointerUp: function () { return false; }, wheel: noop,
      zoom: noop, fit: noop, focus: noop, view: noop, setHover: noop, setSelected: noop,
      dispose: noop, stats: function () { return { mode: "2d", reason: reason || "unsupported" }; },
      quality: noop
    };
  }

  /* ══════════════════════════════════════════════════════════
     렌더러
     ══════════════════════════════════════════════════════════ */
  window.Island3D = function createIsland3D(cfg) {
    cfg = cfg || {};
    var canvas = cfg.canvas;
    var labelHost = cfg.labelHost || null;
    var onTapCb = cfg.onTap || function () {};
    var onHoverCb = cfg.onHover || function () {};
    var getCity = cfg.getCity || function () { return null; };
    var getDisp = cfg.getDisp || function () { return {}; };
    var GN = (typeof GRID === "number") ? GRID : 16;
    var HALF = GN / 2 - 0.5;

    if (!canvas) return failApi("no-canvas");

    var support = detectWebGL();
    if (!support.ok) return failApi(support.reason);

    var HD = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    var renderer = null, scene = null, camera = null;
    try {
      /* preserveDrawingBuffer 는 모바일에서 프레임마다 버퍼 복사 → 끈다 */
      renderer = new T.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
      if (!renderer.getContext()) throw new Error("no-gl");
      renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
      renderer.setSize(1, 1, false);
      renderer.setClearColor(0x0a2634, 1);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = T.PCFSoftShadowMap;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      if ("outputColorSpace" in renderer && T.SRGBColorSpace) renderer.outputColorSpace = T.SRGBColorSpace;
      else if ("outputEncoding" in renderer && T.sRGBEncoding) renderer.outputEncoding = T.sRGBEncoding;
      scene = new T.Scene();
      scene.fog = new T.Fog(0x9fd6e4, 34, 96);
      if (GN > 16) scene.fog = new T.Fog(0x9fd6e4, 46, 132);
      camera = new T.PerspectiveCamera(44, 0.46, 0.1, 260);
      scene.add(camera);
      renderer.render(scene, camera);   /* 4단계: 첫 프레임이 실제로 그려지는지 */
    } catch (err) {
      try { if (renderer) renderer.dispose(); } catch (e) {}
      return failApi("renderer-error:" + (err && err.message ? err.message : "unknown"));
    }

    var W = 1, H = 1;
    var DPR_CAP = 1.5;
    var DPR = Math.min(DPR_CAP, window.devicePixelRatio || 1);
    var HQ = /[?&]hq=1/.test(location.search);
    var lost = false, active = true;
    canvas.addEventListener("webglcontextlost", function (e) {
      e.preventDefault(); lost = true; active = false;
      if (cfg.onFail) cfg.onFail("context-lost");
    }, false);
    canvas.addEventListener("webglcontextrestored", function () { lost = false; });

    /* ── 씬 기본 ───────────────────────────────────────────── */
    var world = new T.Group();
    scene.add(world);

    var hemi = new T.HemisphereLight(0xbfe8ff, 0x6f9a5a, 0.9);
    scene.add(hemi);
    var sunLight = new T.DirectionalLight(0xfff1d6, 1.6);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(512, 512);          /* 1024² → 512² (모바일 그림자 비용 절감) */
    sunLight.shadow.camera.left = -GN * 0.75; sunLight.shadow.camera.right = GN * 0.75;
    sunLight.shadow.camera.top = GN * 0.75; sunLight.shadow.camera.bottom = -GN * 0.75;
    sunLight.shadow.camera.near = 1; sunLight.shadow.camera.far = 70;
    sunLight.shadow.bias = -0.0007;
    sunLight.shadow.normalBias = 0.03;
    sunLight.shadow.radius = 2;
    sunLight.shadow.camera.updateProjectionMatrix();
    scene.add(sunLight);
    var fillLight = new T.DirectionalLight(0xaad8ff, 0.35);
    fillLight.position.set(-12, 8, -10);
    scene.add(fillLight);
    var ambLight = new T.AmbientLight(0xffffff, 0.18);
    scene.add(ambLight);
    var flashLight = new T.PointLight(0xcfe8ff, 0, 40);
    flashLight.position.set(0, 18, 0);
    scene.add(flashLight);

    /* ── 하늘 ─────────────────────────────────────────────── */
    var skyUniforms = {
      uTop: { value: srgbCol("#3a86c8") },
      uMid: { value: srgbCol("#9fd0ea") },
      uHor: { value: srgbCol("#e6f6ff") },
      uFlash: { value: 0 }
    };
    var skyMat = new T.ShaderMaterial({
      uniforms: skyUniforms,
      vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader:
        "uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHor; uniform float uFlash; varying vec3 vDir;" +
        "void main(){ float h = vDir.y;" +
        " float t = pow(clamp(h, 0.0, 1.0), 0.62);" +
        " vec3 c = mix(uHor, uTop, t);" +
        " float band = smoothstep(-0.04, 0.12, h) * (1.0 - smoothstep(0.12, 0.38, h));" +
        " c = mix(c, uMid, band * 0.6);" +
        " c += vec3(0.55, 0.65, 0.8) * uFlash;" +
        " gl_FragColor = vec4(c, 1.0); }",
      side: T.BackSide, depthWrite: false, fog: false
    });
    var sky = new T.Mesh(new T.SphereGeometry(150, 32, 18), skyMat);
    scene.add(sky);

    /* 별 */
    var starGeo = new T.BufferGeometry();
    var starPos = [];
    for (var si = 0; si < 700; si++) {
      var sa = hash1(si * 13 + 7) * Math.PI * 2;
      var sb = 0.06 + hash1(si * 31 + 11) * 0.9;
      var sl = Math.acos(1 - sb);
      var sy = Math.cos(sl);
      var sr = Math.sin(sl);
      starPos.push(Math.cos(sa) * sr * 140, sy * 140 + 6, Math.sin(sa) * sr * 140);
    }
    starGeo.setAttribute("position", new T.Float32BufferAttribute(starPos, 3));
    var starMat = new T.PointsMaterial({ color: 0xffffff, size: 2.2, transparent: true, opacity: 0, depthWrite: false, fog: false, map: radialTexture("rgba(255,255,255,1)", "rgba(210,230,255,0)"), blending: T.AdditiveBlending });
    var stars = new T.Points(starGeo, starMat);
    stars.renderOrder = 4;
    stars.visible = false;
    scene.add(stars);

    /* 해·달 (둥근 발광 스프라이트) */
    function radialTexture(inner, outer) {
      var c = document.createElement("canvas");
      c.width = c.height = 128;
      var g = c.getContext("2d");
      var rg = g.createRadialGradient(64, 64, 2, 64, 64, 64);
      rg.addColorStop(0, inner);
      rg.addColorStop(0.28, inner);
      rg.addColorStop(1, outer || "rgba(255,255,255,0)");
      g.fillStyle = rg; g.fillRect(0, 0, 128, 128);
      var tex = new T.CanvasTexture(c);
      if ("colorSpace" in tex && T.SRGBColorSpace) tex.colorSpace = T.SRGBColorSpace;
      else if ("encoding" in tex && T.sRGBEncoding) tex.encoding = T.sRGBEncoding;
      return tex;
    }
    var glowTex = radialTexture("rgba(255,244,214,1)", "rgba(255,214,150,0)");
    var sunSprite = new T.Sprite(new T.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, fog: false, blending: T.AdditiveBlending, opacity: 0 }));
    sunSprite.scale.set(26, 26, 1);
    sunSprite.renderOrder = 4;
    scene.add(sunSprite);
    var moonSprite = new T.Sprite(new T.SpriteMaterial({ map: radialTexture("rgba(238,246,255,1)", "rgba(170,200,255,0)"), transparent: true, depthWrite: false, fog: false, blending: T.AdditiveBlending, opacity: 0 }));
    moonSprite.scale.set(15, 15, 1);
    moonSprite.renderOrder = 4;
    moonSprite.visible = false;
    scene.add(moonSprite);

    /* 구름 — 한 덩어리로 구워 천천히 흐르게 (draw call 1) */
    var cloudMat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
    var cloudMesh = null;
    (function buildClouds() {
      var tmp = new T.Group();
      for (var ci = 0; ci < 4; ci++) {
        var cg = new T.Group();
        var n = 3 + (ci % 3);
        for (var cj = 0; cj < n; cj++) {
          var puff = new T.Mesh(new T.SphereGeometry(1, 10, 8), cloudMat);
          puff.position.set((cj - (n - 1) / 2) * 1.05, hash1(ci * 9 + cj) * 0.3, hash1(ci * 5 + cj * 3) * 0.6);
          puff.scale.set(0.85 + hash1(ci + cj * 7) * 0.35, 0.48, 0.7);
          cg.add(puff);
        }
        var ca = (ci / 4) * Math.PI * 2 + 0.6, cr = 26 + hash1(ci * 3) * 14;
        cg.position.set(Math.cos(ca) * cr, 13.5 + hash1(ci * 11) * 4, Math.sin(ca) * cr);
        tmp.add(cg);
      }
      var cp = [];
      collectParts(tmp, cp);
      cloudMesh = partsMesh(cp, { material: cloudMat, cast: false, receive: false });
      if (cloudMesh) scene.add(cloudMesh);
    })();

    /* ── 바다 (반짝이는 물결 셰이더) ─────────────────────── */
    var waterUniforms = {
      uTime: { value: 0 },
      uDeep: { value: srgbCol("#2478a8") },
      uShallow: { value: srgbCol("#59cfd4") },
      uSun: { value: srgbCol("#fff6d8") },
      uNight: { value: 0 },
      uStorm: { value: 0 }
    };
    var waterMat = new T.ShaderMaterial({
      uniforms: waterUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader:
        "uniform float uTime; varying vec3 vW; varying float vH;" +
        "void main(){ vec3 p = position;" +
        " float a = sin(p.x * 0.62 + uTime * 0.95) * 0.5 + sin(p.y * 0.51 - uTime * 0.8) * 0.5;" +
        " float b = sin((p.x + p.y) * 1.15 + uTime * 1.6) * 0.35;" +
        " p.z += a * 0.055 + b * 0.03;" +
        " vec4 wp = modelMatrix * vec4(p, 1.0); vW = wp.xyz; vH = a + b * 0.6;" +
        " gl_Position = projectionMatrix * viewMatrix * wp; }",
      fragmentShader:
        "uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uSun; uniform float uTime; uniform float uNight; uniform float uStorm;" +
        "varying vec3 vW; varying float vH;" +
        "void main(){ float d = length(vW.xz);" +
        " float shallow = smoothstep(10.5, 5.2, d);" +
        " vec3 c = mix(uDeep, uShallow, shallow * 0.85 + vH * 0.12);" +
        " float g = sin(vW.x * 2.3 + uTime * 1.35) * sin(vW.z * 2.05 - uTime * 1.15);" +
        " c += vec3(0.92, 0.99, 1.0) * smoothstep(0.975, 0.9995, g) * (0.08 + 0.2 * shallow) * (1.0 - uStorm * 0.7);" +
        " float sp = pow(max(0.0, sin(vW.x * 3.4 - uTime * 2.1) * sin(vW.z * 2.9 + uTime * 1.7)), 26.0);" +
        " c += uSun * sp * (0.55 - uNight * 0.34) * (1.0 - uStorm * 0.8);" +
        " c = mix(c, vec3(0.20, 0.30, 0.38), uStorm * 0.55);" +
        " c *= (1.0 - uNight * 0.42);" +
        " gl_FragColor = vec4(c, 0.9); }"
    });
    var waterGeo = new T.PlaneGeometry(110, 110, 96, 96);
    var water = new T.Mesh(waterGeo, waterMat);
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.02;
    water.renderOrder = 0;
    scene.add(water);

    /* ── 디오라마 받침(바다 밑 둥근 판) — 1 draw 로 굽는다 ── */
    (function buildSeabed() {
      var tmp = new T.Group();
      var R = GN * 0.735;
      var a = new T.Mesh(new T.CylinderGeometry(R, R + 0.4, 0.55, 64, 1), new T.MeshStandardMaterial({ color: col("#1f5f6b"), roughness: 0.85, metalness: 0 }));
      a.position.y = -1.18;
      var b = new T.Mesh(new T.CylinderGeometry(R + 0.35, R - 0.1, 0.42, 64, 1), new T.MeshStandardMaterial({ color: col("#173f4c"), roughness: 0.9, metalness: 0 }));
      b.position.y = -1.62;
      var c = new T.Mesh(new T.CircleGeometry(R, 64), new T.MeshStandardMaterial({ color: col("#3aa0a6"), roughness: 0.75, metalness: 0 }));
      c.rotation.x = -Math.PI / 2;
      c.position.y = -0.9;
      tmp.add(a); tmp.add(b); tmp.add(c);
      var parts = [];
      collectParts(tmp, parts);
      var mesh = partsMesh(parts, { receive: true });
      if (mesh) world.add(mesh);
    })();

    /* ── 지형(높이 지도 메시) ─────────────────────────────── */
    var terrainGroup = new T.Group();
    world.add(terrainGroup);
    var terrainMesh = null, cliffMesh = null, pondMesh = null;
    var mapSig = "";

    function tileInfo(gx, gy) {
      var city = getCity();
      var t = "~";
      if (city && city.map && gy >= 0 && gy < city.map.length) {
        var row = city.map[gy];
        if (gx >= 0 && gx < row.length) t = row.charAt(gx);
      }
      return TERR[t] || TERR["."];
    }
    function tileChar(gx, gy) {
      var city = getCity();
      if (!city || !city.map || gy < 0 || gy >= city.map.length) return "~";
      var row = city.map[gy];
      if (gx < 0 || gx >= row.length) return "~";
      return row.charAt(gx);
    }
    function tileHeight(gx, gy) {
      var ch = tileChar(gx, gy);
      var d = TERR[ch] || TERR["."];
      var h = d.h;
      if (ch === "." || ch === "," || ch === "h" || ch === "r") {
        h += (hash1(gx * 73 + gy * 191 + 7) - 0.5) * (ch === "h" ? 0.16 : 0.055);
      }
      return h;
    }
    function tileColor(gx, gy) {
      var ch = tileChar(gx, gy);
      var d = TERR[ch] || TERR["."];
      var k = Math.floor(hash1(gx * 37 + gy * 91 + 3) * d.cols.length) % d.cols.length;
      var c = new T.Color(d.cols[k]);
      return c;
    }
    function sampleH(fx, fy) {
      if (fx < -0.5 || fy < -0.5 || fx > GN - 0.5 || fy > GN - 0.5) return -0.62;
      var x0 = Math.floor(fx), y0 = Math.floor(fy);
      var tx = fx - x0, ty = fy - y0;
      var h00 = tileHeight(clamp(x0, 0, GN - 1), clamp(y0, 0, GN - 1));
      var h10 = tileHeight(clamp(x0 + 1, 0, GN - 1), clamp(y0, 0, GN - 1));
      var h01 = tileHeight(clamp(x0, 0, GN - 1), clamp(y0 + 1, 0, GN - 1));
      var h11 = tileHeight(clamp(x0 + 1, 0, GN - 1), clamp(y0 + 1, 0, GN - 1));
      /* 부드러운 보간 — 점토로 빚은 듯한 둥근 경사 */
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), ty);
    }
    function sampleC(fx, fy, out) {
      var x0 = Math.floor(fx), y0 = Math.floor(fy);
      var tx = fx - x0, ty = fy - y0;
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      var c00 = tileColor(clamp(x0, 0, GN - 1), clamp(y0, 0, GN - 1));
      var c10 = tileColor(clamp(x0 + 1, 0, GN - 1), clamp(y0, 0, GN - 1));
      var c01 = tileColor(clamp(x0, 0, GN - 1), clamp(y0 + 1, 0, GN - 1));
      var c11 = tileColor(clamp(x0 + 1, 0, GN - 1), clamp(y0 + 1, 0, GN - 1));
      out.setRGB(
        lerp(lerp(c00.r, c10.r, tx), lerp(c01.r, c11.r, tx), ty),
        lerp(lerp(c00.g, c10.g, tx), lerp(c01.g, c11.g, tx), ty),
        lerp(lerp(c00.b, c10.b, tx), lerp(c01.b, c11.b, tx), ty)
      );
      return out;
    }

    var terrainMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.02 });
    var cliffMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.02, side: T.DoubleSide });

    function buildTerrain() {
      while (terrainGroup.children.length) {
        var old = terrainGroup.children[0];
        terrainGroup.remove(old);
        if (old.geometry && old.geometry !== waterGeo) old.geometry.dispose();
      }
      var N = GN + 1;
      var pos = new Float32Array(N * N * 3);
      var cols = new Float32Array(N * N * 3);
      var idx = [];
      var tmpC = new T.Color();
      for (var j = 0; j < N; j++) {
        for (var i = 0; i < N; i++) {
          var fx = i - 0.5, fy = j - 0.5;
          var h = sampleH(fx, fy);
          var vi = j * N + i;
          pos[vi * 3] = (fx - HALF);
          pos[vi * 3 + 1] = h;
          pos[vi * 3 + 2] = (fy - HALF);
          sampleC(fx, fy, tmpC);
          cols[vi * 3] = tmpC.r; cols[vi * 3 + 1] = tmpC.g; cols[vi * 3 + 2] = tmpC.b;
        }
      }
      for (var y = 0; y < N - 1; y++) {
        for (var x = 0; x < N - 1; x++) {
          var a = y * N + x, b = a + 1, c = a + N, d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
      var geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.BufferAttribute(pos, 3));
      geo.setAttribute("color", new T.BufferAttribute(cols, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      terrainMesh = new T.Mesh(geo, terrainMat);
      terrainMesh.receiveShadow = true;
      terrainMesh.userData.pickable = true;
      terrainGroup.add(terrainMesh);

      /* 절벽 — 섬 테두리에서 받침까지 이어지는 점토 단면 */
      var cpos = [], ccol = [], cidx = [];
      var sandTop = new T.Color("#dcc79c"), earth = new T.Color("#8d6c4c"), deep = new T.Color("#5f5546");
      function pushCliff(p1, p2, topH) {
        var base = cpos.length / 3;
        var midH = Math.max(-0.55, topH - 0.34);
        var pts = [
          [p1[0], topH, p1[1], sandTop],
          [p2[0], topH, p2[1], sandTop],
          [p2[0], midH, p2[1], earth],
          [p1[0], midH, p1[1], earth],
          [p1[0], -1.05, p1[1], deep],
          [p2[0], -1.05, p2[1], deep]
        ];
        for (var q = 0; q < pts.length; q++) {
          cpos.push(pts[q][0], pts[q][1], pts[q][2]);
          ccol.push(pts[q][3].r, pts[q][3].g, pts[q][3].b);
        }
        cidx.push(base + 0, base + 2, base + 1, base + 0, base + 3, base + 2);
        cidx.push(base + 3, base + 5, base + 2, base + 3, base + 4, base + 5);
      }
      for (var gy = 0; gy < GN; gy++) {
        for (var gx = 0; gx < GN; gx++) {
          var ch = tileChar(gx, gy);
          if (ch === "~" || ch === "w" || ch === "o") continue;
          var cx = gx - HALF, cz = gy - HALF;
          if (tileChar(gx, gy - 1) === "~" || tileChar(gx, gy - 1) === "w") {
            pushCliff([cx - 0.5, cz - 0.5], [cx + 0.5, cz - 0.5], sampleH(gx - 0.5, gy - 0.5));
          }
          if (tileChar(gx, gy + 1) === "~" || tileChar(gx, gy + 1) === "w") {
            pushCliff([cx + 0.5, cz + 0.5], [cx - 0.5, cz + 0.5], sampleH(gx + 0.5, gy + 0.5));
          }
          if (tileChar(gx - 1, gy) === "~" || tileChar(gx - 1, gy) === "w") {
            pushCliff([cx - 0.5, cz + 0.5], [cx - 0.5, cz - 0.5], sampleH(gx - 0.5, gy + 0.5));
          }
          if (tileChar(gx + 1, gy) === "~" || tileChar(gx + 1, gy) === "w") {
            pushCliff([cx + 0.5, cz - 0.5], [cx + 0.5, cz + 0.5], sampleH(gx + 0.5, gy - 0.5));
          }
        }
      }
      if (cpos.length) {
        var cg2 = new T.BufferGeometry();
        cg2.setAttribute("position", new T.Float32BufferAttribute(cpos, 3));
        cg2.setAttribute("color", new T.Float32BufferAttribute(ccol, 3));
        cg2.setIndex(cidx);
        cg2.computeVertexNormals();
        cliffMesh = new T.Mesh(cg2, cliffMat);
        cliffMesh.receiveShadow = true;
        terrainGroup.add(cliffMesh);
      }

      /* 연못 물 — 돌 테두리를 두른 작은 물웅덩이 (한 덩어리로) */
      var pondTiles = [];
      for (var py = 0; py < GN; py++) {
        for (var px = 0; px < GN; px++) {
          if (tileChar(px, py) === "o") pondTiles.push([px, py]);
        }
      }
      if (pondTiles.length) {
        var tmpP = new T.Group();
        var pondMat2 = new T.MeshStandardMaterial({ color: col("#1f7f84"), roughness: 0.06, metalness: 0.4 });
        var rimMat = new T.MeshStandardMaterial({ color: col("#8a7b64"), roughness: 0.8 });
        var pondGeo = new T.CircleGeometry(0.52, 24);
        pondGeo.rotateX(-Math.PI / 2);
        var rimGeo = new T.TorusGeometry(0.52, 0.045, 5, 26);
        rimGeo.rotateX(-Math.PI / 2);
        for (var pi = 0; pi < pondTiles.length; pi++) {
          var disc = new T.Mesh(pondGeo, pondMat2);
          disc.position.set(pondTiles[pi][0] - HALF, 0.125, pondTiles[pi][1] - HALF);
          tmpP.add(disc);
          var rim = new T.Mesh(rimGeo, rimMat);
          rim.position.set(pondTiles[pi][0] - HALF, 0.118, pondTiles[pi][1] - HALF);
          tmpP.add(rim);
        }
        var pparts = [];
        collectParts(tmpP, pparts);
        pondMesh = partsMesh(pparts, { receive: true });
        if (pondMesh) terrainGroup.add(pondMesh);
      }

      buildCoastFoam();
    }

    var pondMat = new T.MeshStandardMaterial({ color: col("#38b3a5"), roughness: 0.12, metalness: 0.15, transparent: true, opacity: 0.92 });

    /* 해안 거품선 */
    function buildCoastFoam() {
      var foamGeo = new T.BufferGeometry();
      var pts = [];
      for (var gy = 0; gy < GN; gy++) {
        for (var gx = 0; gx < GN; gx++) {
          var ch = tileChar(gx, gy);
          if (ch === "~" || ch === "w" || ch === "o") continue;
          var cx = gx - HALF, cz = gy - HALF;
          function edge(p1, p2) {
            pts.push(p1[0], 0.035, p1[1], p2[0], 0.035, p2[1]);
          }
          if (tileChar(gx, gy - 1) === "~" || tileChar(gx, gy - 1) === "w") edge([cx - 0.5, cz - 0.5], [cx + 0.5, cz - 0.5]);
          if (tileChar(gx, gy + 1) === "~" || tileChar(gx, gy + 1) === "w") edge([cx + 0.5, cz + 0.5], [cx - 0.5, cz + 0.5]);
          if (tileChar(gx - 1, gy) === "~" || tileChar(gx - 1, gy) === "w") edge([cx - 0.5, cz + 0.5], [cx - 0.5, cz - 0.5]);
          if (tileChar(gx + 1, gy) === "~" || tileChar(gx + 1, gy) === "w") edge([cx + 0.5, cz - 0.5], [cx + 0.5, cz + 0.5]);
        }
      }
      foamGeo.setAttribute("position", new T.Float32BufferAttribute(pts, 3));
      var foamLine = new T.LineSegments(foamGeo, foamMat);
      foamLine.renderOrder = 3;
      terrainGroup.add(foamLine);
    }
    var foamMat = new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false });

    /* ── 지형 위 장식(풀·꽃·나무) ─────────────────────────── */
    var decorGroup = new T.Group();
    world.add(decorGroup);
    var treeParts = [];
    function buildDecor() {
      while (decorGroup.children.length) {
        var o = decorGroup.children.pop();
        decorGroup.remove(o);
      }
      treeParts.length = 0;
      var grassGeoI = new T.ConeGeometry(0.045, 0.2, 4);
      grassGeoI.translate(0, 0.1, 0);
      var spots = [];
      for (var gy = 0; gy < GN; gy++) {
        for (var gx = 0; gx < GN; gx++) {
          var ch = tileChar(gx, gy);
          if (ch !== "." && ch !== "," && ch !== "h") continue;
          var n = ch === "," ? 4 : 2;
          for (var k = 0; k < n; k++) {
            var a = hash1(gx * 11 + gy * 29 + k * 5), b = hash1(gx * 17 + gy * 13 + k * 7);
            spots.push({ x: gx - HALF + (a - 0.5) * 0.78, z: gy - HALF + (b - 0.5) * 0.78, s: 0.7 + a * 0.8, r: b * 6.28, flower: ch === "," && b > 0.72 });
          }
        }
      }
      var grassMesh = new T.InstancedMesh(grassGeoI, new T.MeshStandardMaterial({ color: col("#4f9a4d"), roughness: 0.7 }), spots.length);
      var flowerMesh = new T.InstancedMesh(new T.SphereGeometry(0.035, 6, 5), new T.MeshStandardMaterial({ color: col("#ffd966"), roughness: 0.5 }), spots.length);
      var m4 = new T.Matrix4(), q = new T.Quaternion(), sc = new T.Vector3(), pv = new T.Vector3();
      var fi = 0;
      for (var s = 0; s < spots.length; s++) {
        var sp = spots[s];
        var hy = sampleH(sp.x + HALF, sp.z + HALF);
        pv.set(sp.x, hy, sp.z);
        q.setFromAxisAngle(new T.Vector3(0, 1, 0), sp.r);
        sc.set(sp.s, sp.s, sp.s);
        m4.compose(pv, q, sc);
        grassMesh.setMatrixAt(s, m4);
        if (sp.flower) {
          pv.set(sp.x, hy + 0.17 * sp.s, sp.z);
          sc.set(1, 1, 1);
          m4.compose(pv, q, sc);
          flowerMesh.setMatrixAt(fi++, m4);
        }
      }
      grassMesh.count = spots.length;
      flowerMesh.count = fi;
      grassMesh.castShadow = false;
      grassMesh.frustumCulled = false;
      flowerMesh.frustumCulled = false;
      decorGroup.add(grassMesh);
      decorGroup.add(flowerMesh);

      /* 둥근 나무 몇 그루 — 언덕·초원 위 장식 (정적 굽기에 합쳐진다) */
      var treeTiles = [[Math.round(GN * 0.19), Math.round(GN * 0.25)], [Math.round(GN * 0.69), Math.round(GN * 0.19)],
                       [Math.round(GN * 0.25), Math.round(GN * 0.69)], [Math.round(GN * 0.75), Math.round(GN * 0.69)]];
      for (var ti = 0; ti < treeTiles.length; ti++) {
        var tx = treeTiles[ti][0], tz = treeTiles[ti][1];
        var tc = tileChar(tx, tz);
        if (tc === "~" || tc === "w" || tc === "o" || tc === "r") continue;
        if (hash1(tx * 7 + tz * 13) < 0.35) continue;
        collectParts(makeRoundTree(tx, tz, 0.85 + hash1(tx * 3 + tz) * 0.4), treeParts);
      }
    }

    function makeRoundTree(gx, gy, s) {
      var g = new T.Group();
      var y = sampleH(gx, gy);
      g.position.set(gx - HALF, y, gy - HALF);
      g.scale.setScalar(s);
      var trunk = new T.Mesh(new T.CylinderGeometry(0.05, 0.075, 0.56, 7), matCache("#8a5f3c", 0.7));
      trunk.position.y = 0.28; trunk.castShadow = true;
      g.add(trunk);
      var cols = ["#4f9c55", "#5aa85c", "#47914f"];
      var leaves = [[0, 0.78, 0, 0.3], [-0.15, 0.68, 0.06, 0.22], [0.16, 0.7, -0.04, 0.24], [0.02, 0.66, 0.17, 0.2]];
      for (var i = 0; i < leaves.length; i++) {
        var lf = new T.Mesh(new T.SphereGeometry(1, 10, 8), matCache(cols[i % 3], 0.5));
        lf.position.set(leaves[i][0], leaves[i][1], leaves[i][2]);
        lf.scale.setScalar(leaves[i][3]);
        lf.castShadow = true;
        g.add(lf);
      }
      return g;
    }

    /* 공용 재질·기하 캐시 */
    var matStore = {}, geoStore = {};
    function matCache(hex, rough, extra) {
      var key = hex + "|" + rough + "|" + (extra ? JSON.stringify(extra) : "");
      if (matStore[key]) return matStore[key];
      var o = { color: col(hex), roughness: rough == null ? 0.38 : rough, metalness: 0.02 };
      if (extra) for (var k in extra) o[k] = extra[k];
      var m = new T.MeshStandardMaterial(o);
      matStore[key] = m;
      return m;
    }
    function geoCache(key, make) {
      if (!geoStore[key]) geoStore[key] = make();
      return geoStore[key];
    }

    /* ── 물건(재료) — 한 덩어리로 굽고 둥실이는 고리만 따로 ── */
    var itemMesh = null, itemSig = "";
    var haloIM = null;
    var _im4 = new T.Matrix4();

    function makeItem(it) {
      var g = new T.Group();
      var mat = it.mat || it.kind || "log";
      var tint = it.color || null;
      if (mat === "log") {
        var log = new T.Mesh(new T.CylinderGeometry(0.065, 0.07, 0.34, 9), matCache("#9a6a3c", 0.55));
        log.rotation.z = Math.PI / 2; log.rotation.y = 0.4;
        log.castShadow = true; g.add(log);
        var cap = new T.Mesh(new T.CylinderGeometry(0.058, 0.058, 0.012, 9), matCache("#d9b483", 0.5));
        cap.rotation.z = Math.PI / 2; cap.position.set(0.17, 0, 0.02); g.add(cap);
      } else if (mat === "stone") {
        var st = new T.Mesh(new T.DodecahedronGeometry(0.105, 0), matCache("#9a9e93", 0.62));
        st.scale.set(1.1, 0.85, 0.95); st.castShadow = true; g.add(st);
      } else if (mat === "vine") {
        var vine = new T.Mesh(new T.TorusGeometry(0.12, 0.028, 6, 14, Math.PI * 1.5), matCache("#4fae67", 0.55));
        vine.rotation.x = Math.PI / 2; vine.castShadow = true; g.add(vine);
      } else if (mat === "flint") {
        var fl = new T.Mesh(new T.ConeGeometry(0.09, 0.2, 6), matCache("#e2803c", 0.35, { emissive: col("#7a2f12"), emissiveIntensity: 0.4 }));
        fl.rotation.set(0.2, 0.5, 0.15); fl.castShadow = true; g.add(fl);
      } else if (mat === "fruit") {
        var fr = new T.Mesh(new T.SphereGeometry(0.095, 12, 10), matCache("#e8503f", 0.28));
        fr.castShadow = true; g.add(fr);
        var stem = new T.Mesh(new T.CylinderGeometry(0.012, 0.012, 0.06, 5), matCache("#5c8a3a", 0.6));
        stem.position.y = 0.12; g.add(stem);
        var leaf = new T.Mesh(new T.SphereGeometry(0.05, 6, 4), matCache("#5fae4f", 0.5));
        leaf.scale.set(1.4, 0.25, 0.8); leaf.position.set(0.04, 0.14, 0); g.add(leaf);
      } else if (mat === "ball") {
        var ball = new T.Mesh(new T.SphereGeometry(0.105, 14, 12), matCache("#ef8b32", 0.32));
        ball.castShadow = true; g.add(ball);
        for (var bi = 0; bi < 3; bi++) {
          var ring = new T.Mesh(new T.TorusGeometry(0.105, 0.006, 4, 20), matCache("#3a2416", 0.5));
          ring.rotation.set(bi * 1.1, bi * 0.7, 0); g.add(ring);
        }
      } else if (mat === "iron") {
        var ir = new T.Mesh(new T.DodecahedronGeometry(0.1, 0), matCache("#5d6672", 0.32, { metalness: 0.65 }));
        ir.scale.set(1.1, 0.9, 1); ir.castShadow = true; g.add(ir);
      } else {
        var gem = new T.Mesh(new T.OctahedronGeometry(0.12, 0), matCache(tint || "#a78bfa", 0.18, { emissive: col(tint || "#7c5cff"), emissiveIntensity: 0.55 }));
        gem.castShadow = true; g.add(gem);
      }
      var halo = new T.Mesh(new T.RingGeometry(0.13, 0.2, 18), new T.MeshBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.45, side: T.DoubleSide, depthWrite: false }));
      halo.rotation.x = -Math.PI / 2; halo.position.y = 0.02;
      halo.userData.noBake = true;
      g.add(halo);
      g.userData.halo = halo;
      return g;
    }

    function ensureItems() {
      var city = getCity(); if (!city) return;
      var sig = city.items.map(function (it) { return it.id + it.mat + it.gx + "," + it.gy; }).join("|");
      if (sig === itemSig) return;
      itemSig = sig;
      disposeMesh(itemMesh); itemMesh = null;
      var parts = [], haloPos = [];
      city.items.forEach(function (it) {
        var g = makeItem(it);
        var y = sampleH(it.gx, it.gy) + 0.17;
        g.position.set(it.gx - HALF, y, it.gy - HALF);
        g.rotation.y = hashStr(it.id) * 6.28;
        collectParts(g, parts);
        haloPos.push([it.gx - HALF, y - 0.135, it.gy - HALF]);
      });
      itemMesh = partsMesh(parts, { cast: true });
      if (itemMesh) world.add(itemMesh);
      if (!haloIM && haloPos.length) {
        var hg = new T.RingGeometry(0.13, 0.2, 16);
        hg.rotateX(-Math.PI / 2);
        haloIM = new T.InstancedMesh(hg, new T.MeshBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.4, side: T.DoubleSide, depthWrite: false }), 256);
        haloIM.frustumCulled = false;
        haloIM.renderOrder = 2;
        world.add(haloIM);
      }
      if (haloIM) {
        var hn = Math.min(haloPos.length, haloIM.instanceMatrix.count);
        haloIM.count = hn;
        for (var i = 0; i < hn; i++) {
          _im4.makeTranslation(haloPos[i][0], haloPos[i][1], haloPos[i][2]);
          haloIM.setMatrixAt(i, _im4);
        }
        haloIM.instanceMatrix.needsUpdate = true;
      }
    }

    /* ── 자연물 ───────────────────────────────────────────── */
    function makeNature(n) {
      var g = new T.Group();
      var v = hashStr(n.id);
      if (n.kind === "palm") {
        var seg = 4, topY = 0;
        for (var i = 0; i < seg; i++) {
          var r0 = 0.075 - i * 0.012, r1 = 0.066 - i * 0.012;
          var hgt = 0.34;
          var segM = new T.Mesh(new T.CylinderGeometry(r1, r0, hgt, 7), matCache(i % 2 ? "#96683a" : "#8a5f3c", 0.66));
          segM.position.set(Math.sin(i * 0.7) * 0.07, hgt / 2 + i * hgt * 0.94, 0);
          segM.rotation.z = -0.08 - i * 0.05;
          segM.castShadow = true;
          g.add(segM);
          topY = hgt * (i + 1) * 0.94;
        }
        var topX = Math.sin(seg * 0.7) * 0.1;
        var crown = new T.Group();
        crown.position.set(topX, topY + 0.02, 0);
        for (var l = 0; l < 7; l++) {
          var ang = -Math.PI * 0.92 + l * (Math.PI * 1.84 / 6);
          var len = 0.46 + (l % 3) * 0.08;
          var leaf = new T.Mesh(new T.SphereGeometry(1, 8, 6), matCache(l % 2 ? "#3f9c5a" : "#4fae67", 0.55));
          leaf.scale.set(len, 0.045, 0.13);
          leaf.position.set(Math.cos(ang) * len * 0.62, -0.02 - Math.abs(Math.sin(ang)) * 0.05, Math.sin(ang) * len * 0.62);
          leaf.rotation.y = -ang;
          leaf.rotation.z = 0.18;
          leaf.castShadow = true;
          crown.add(leaf);
        }
        var nut1 = new T.Mesh(new T.SphereGeometry(0.055, 8, 6), matCache("#7a5230", 0.6));
        nut1.position.set(-0.06, -0.07, 0.05); crown.add(nut1);
        var nut2 = new T.Mesh(new T.SphereGeometry(0.048, 8, 6), matCache("#7a5230", 0.6));
        nut2.position.set(0.08, -0.06, -0.03); crown.add(nut2);
        g.add(crown);
        g.userData.crown = crown;
      } else if (n.kind === "boulder") {
        var s = 0.8 + v * 0.5;
        var b1 = new T.Mesh(new T.IcosahedronGeometry(0.34, 1), matCache(v > 0.5 ? "#8c9087" : "#989c92", 0.6));
        b1.scale.set(1.05 * s, 0.82 * s, 0.95 * s); b1.position.y = 0.2 * s; b1.castShadow = true;
        b1.rotation.set(v, v * 3, 0.12);
        g.add(b1);
        if (v > 0.45) {
          var moss = new T.Mesh(new T.SphereGeometry(0.3, 9, 6), matCache("#6f9f52", 0.7));
          moss.position.set(-0.05, 0.4 * s, 0.02);
          moss.scale.set(0.9 * s, 0.3 * s, 0.8 * s);
          moss.rotation.z = 0.1;
          g.add(moss);
        }
        var b2 = new T.Mesh(new T.IcosahedronGeometry(0.16, 1), matCache("#a2a69b", 0.6));
        b2.position.set(0.25 * s, 0.1 * s, 0.12 * s); b2.castShadow = true; g.add(b2);
      } else if (n.kind === "vinebush" || n.kind === "berrybush") {
        var leafC = n.kind === "berrybush" ? ["#4fae67", "#3f9c5a", "#5cb974"] : ["#3f9c5a", "#37904f", "#4aa65f"];
        for (var b = 0; b < 4; b++) {
          var bs = new T.Mesh(new T.SphereGeometry(1, 10, 8), matCache(leafC[b % 3], 0.55));
          var ba = b * 1.6 + v * 3;
          bs.position.set(Math.cos(ba) * 0.14, 0.16 + (b === 3 ? 0.12 : 0), Math.sin(ba) * 0.14);
          bs.scale.setScalar(0.19 + hash1(b * 7 + Math.floor(v * 90)) * 0.07);
          bs.scale.y *= 0.85;
          bs.castShadow = true;
          g.add(bs);
        }
        if (n.kind === "berrybush") {
          for (var br = 0; br < 5; br++) {
            var berry = new T.Mesh(new T.SphereGeometry(0.035, 7, 6), matCache("#ff5b5b", 0.3));
            var bb = br * 2.1 + v * 2;
            berry.position.set(Math.cos(bb) * 0.22, 0.2 + hash1(br + 3) * 0.16, Math.sin(bb) * 0.22);
            g.add(berry);
          }
        }
      } else if (n.kind === "reeds") {
        for (var rd = 0; rd < 5; rd++) {
          var ra = hash1(rd * 13 + Math.floor(v * 77));
          var reed = new T.Mesh(new T.CylinderGeometry(0.012, 0.016, 0.55 + ra * 0.2, 4), matCache("#7fae5c", 0.6));
          reed.position.set((ra - 0.5) * 0.4, 0.28 + ra * 0.1, (hash1(rd * 7) - 0.5) * 0.4);
          reed.rotation.z = (ra - 0.5) * 0.25;
          g.add(reed);
        }
        var tip = new T.Mesh(new T.CapsuleGeometry(0.02, 0.08, 3, 6), matCache("#c9a36a", 0.6));
        tip.position.set(0.02, 0.62, 0.02); g.add(tip);
      } else if (n.kind === "tree") {
        var tv = 0.75 + v * 0.5;
        var trunk = new T.Mesh(new T.CylinderGeometry(0.055, 0.085, 0.62, 7), matCache("#8a5f3c", 0.7));
        trunk.position.y = 0.31; trunk.castShadow = true; g.add(trunk);
        var blobs = [[0, 0.78, 0, 0.30], [-0.17, 0.68, 0.05, 0.22], [0.18, 0.7, -0.03, 0.24], [0.02, 0.66, 0.18, 0.2]];
        for (var tb = 0; tb < blobs.length; tb++) {
          var blob = new T.Mesh(new T.SphereGeometry(1, 10, 8), matCache(tb % 2 ? "#4f9c55" : "#5aa85c", 0.55));
          blob.position.set(blobs[tb][0], blobs[tb][1], blobs[tb][2]);
          blob.scale.setScalar(blobs[tb][3] * tv);
          blob.castShadow = true; g.add(blob);
        }
        for (var fr = 0; fr < 5; fr++) {
          var fa = fr * 2.3 + v * 4;
          var fruit = new T.Mesh(new T.SphereGeometry(0.045, 8, 6), matCache(fr % 2 ? "#ff6b4a" : "#ffd166", 0.35));
          fruit.position.set(Math.cos(fa) * 0.24, 0.66 + (fr % 3) * 0.07, Math.sin(fa) * 0.22);
          g.add(fruit);
        }
      } else if (n.kind === "sapling") {
        var st = new T.Mesh(new T.CylinderGeometry(0.018, 0.028, 0.32, 5), matCache("#8a5f3c", 0.7));
        st.position.y = 0.16; g.add(st);
        for (var sl = 0; sl < 3; sl++) {
          var slf = new T.Mesh(new T.SphereGeometry(1, 8, 6), matCache(sl % 2 ? "#6fcf74" : "#57b96a", 0.55));
          slf.position.set(Math.cos(sl * 2.1) * 0.06, 0.28 + sl * 0.03, Math.sin(sl * 2.1) * 0.06);
          slf.scale.set(0.09, 0.035, 0.11);
          g.add(slf);
        }
      } else if (n.kind === "shellbed") {
        for (var sh = 0; sh < 4; sh++) {
          var sha = sh * 1.7 + v * 5;
          var shell = new T.Mesh(new T.SphereGeometry(0.075, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.55), matCache(sh % 2 ? "#ffe0c2" : "#ffc9b0", 0.35));
          shell.position.set(Math.cos(sha) * 0.2, 0.03, Math.sin(sha) * 0.2);
          shell.rotation.z = 0.9; shell.rotation.y = sha;
          shell.scale.set(1, 0.55, 1);
          g.add(shell);
        }
      }
      if (!n.ready) g.scale.setScalar(0.62);
      return g;
    }

    /* ── 건축물 ───────────────────────────────────────────── */
    var glowTexFire = radialTexture("rgba(255,196,110,.95)", "rgba(255,120,40,0)");
    /* 불꽃 — 겉불·속불을 한 덩어리로 구워 draw call 을 아낀다 */
    var flameMat = new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.96, fog: false });

    function flameMesh(h, r, hex, emissive) {
      var m = new T.Mesh(new T.ConeGeometry(r, h, 8), new T.MeshBasicMaterial({ color: col(hex) }));
      m.userData.baseY = h / 2;
      return m;
    }
    function makeFire(g, scale, seed) {
      var fire = new T.Group();
      var tmp = new T.Group();
      var outer = flameMesh(0.36 * scale, 0.12 * scale, "#ff7b3d");
      var inner = flameMesh(0.22 * scale, 0.075 * scale, "#ffe08a");
      outer.position.y = 0.2 * scale + outer.userData.baseY;
      inner.position.y = 0.18 * scale + inner.userData.baseY;
      tmp.add(outer); tmp.add(inner);
      var fireParts = [];
      collectParts(tmp, fireParts);
      var flame = partsMesh(fireParts, { material: flameMat, cast: false, receive: false, dynamic: true });
      if (flame) { flame.renderOrder = 3; fire.add(flame); }
      fire.userData = { flame: flame, seed: seed || 0, scale: scale };
      fire.userData.noBake = true;
      g.add(fire);
      return fire;
    }

    function makeCampfire(s) {
      var g = new T.Group();
      var stoneMat = matCache("#8b8f86", 0.62);
      var r = 0.34;
      for (var i = 0; i < 8; i++) {
        var a = i / 8 * Math.PI * 2;
        var st = new T.Mesh(new T.DodecahedronGeometry(0.075, 0), stoneMat);
        st.position.set(Math.cos(a) * r, 0.045, Math.sin(a) * r);
        st.scale.set(1.2, 0.8, 1); st.rotation.y = a;
        st.castShadow = true;
        g.add(st);
      }
      var logMat = matCache("#6f4a2c", 0.7);
      for (var l = 0; l < 3; l++) {
        var log = new T.Mesh(new T.CylinderGeometry(0.045, 0.05, 0.5, 7), logMat);
        log.rotation.z = Math.PI / 2; log.rotation.y = l * 1.05 + 0.4;
        log.position.y = 0.055;
        log.castShadow = true;
        g.add(log);
      }
      g.userData.fire = makeFire(g, 0.9, hashStr(s.id));
      return g;
    }

    function makeHearth(s) {
      var g = new T.Group();
      var stoneMat = matCache("#8c8578", 0.68);
      for (var i = 0; i < 10; i++) {
        var a = i / 10 * Math.PI * 2;
        var st = new T.Mesh(new T.DodecahedronGeometry(0.1, 0), stoneMat);
        st.position.set(Math.cos(a) * 0.42, 0.06, Math.sin(a) * 0.42);
        st.scale.set(1.25, 0.7, 1);
        st.castShadow = true;
        g.add(st);
      }
      var base = new T.Mesh(new T.CylinderGeometry(0.38, 0.42, 0.09, 14), matCache("#6d6357", 0.75));
      base.position.y = 0.045; g.add(base);
      g.userData.fire = makeFire(g, 1.0, hashStr(s.id));
      return g;
    }

    function makeHut(s) {
      var g = new T.Group();
      var wood = matCache("#7a5230", 0.62);
      var poleGeo = new T.CylinderGeometry(0.035, 0.045, 0.5, 6);
      var xs = [-0.3, 0.3], zs = [-0.3, 0.3];
      for (var xi = 0; xi < 2; xi++) for (var zi = 0; zi < 2; zi++) {
        var pole = new T.Mesh(poleGeo, wood);
        pole.position.set(xs[xi], 0.25, zs[zi]);
        pole.castShadow = true;
        g.add(pole);
      }
      var floor = new T.Mesh(new T.BoxGeometry(0.66, 0.05, 0.66), matCache("#9a6b3f", 0.7));
      floor.position.y = 0.025; g.add(floor);
      var roof = new T.Mesh(new T.ConeGeometry(0.68, 0.42, 9), matCache("#3f9c5a", 0.55));
      roof.position.y = 0.64;
      roof.castShadow = true;
      g.add(roof);
      var roof2 = new T.Mesh(new T.ConeGeometry(0.5, 0.2, 9), matCache("#4fae67", 0.5));
      roof2.position.y = 0.76; g.add(roof2);
      var door = new T.Mesh(new T.BoxGeometry(0.16, 0.22, 0.03), matCache("#3a2716", 0.7));
      door.position.set(0.02, 0.14, 0.315); g.add(door);
      var win = new T.Mesh(new T.PlaneGeometry(0.11, 0.11), new T.MeshStandardMaterial({ color: col("#ffe6a8"), emissive: col("#ffb347"), emissiveIntensity: 1.2, roughness: 0.5 }));
      win.position.set(-0.2, 0.26, 0.33);
      win.userData.window = true;
      win.userData.noBake = true;
      g.add(win);
      g.userData.window = win;
      return g;
    }

    function makeCabin(s) {
      var g = new T.Group();
      var body = new T.Mesh(new T.BoxGeometry(0.78, 0.42, 0.66), matCache("#8a5f3a", 0.58));
      body.position.y = 0.21;
      body.castShadow = true; body.receiveShadow = true;
      g.add(body);
      for (var i = 0; i < 3; i++) {
        var ridge = new T.Mesh(new T.BoxGeometry(0.8, 0.025, 0.68), matCache("#6f4a2c", 0.7));
        ridge.position.y = 0.1 + i * 0.12; g.add(ridge);
      }
      var roof = new T.Mesh(new T.ConeGeometry(0.72, 0.4, 4), matCache("#3f7d55", 0.55));
      roof.position.y = 0.62; roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      g.add(roof);
      var door = new T.Mesh(new T.BoxGeometry(0.17, 0.26, 0.04), matCache("#4a3220", 0.7));
      door.position.set(0.12, 0.14, 0.33); g.add(door);
      var win = new T.Mesh(new T.PlaneGeometry(0.14, 0.14), new T.MeshStandardMaterial({ color: col("#ffe6a8"), emissive: col("#ffb347"), emissiveIntensity: 1.3, roughness: 0.5 }));
      win.position.set(-0.2, 0.26, 0.336);
      win.userData.window = true;
      win.userData.noBake = true;
      g.add(win);
      g.userData.window = win;
      return g;
    }

    function makeRaft(s) {
      var g = new T.Group();
      for (var i = 0; i < 5; i++) {
        var plank = new T.Mesh(new T.BoxGeometry(0.13, 0.045, 0.62), matCache(i % 2 ? "#b3854c" : "#a17440", 0.55));
        plank.position.set(-0.28 + i * 0.14, 0.05, 0);
        plank.castShadow = true;
        g.add(plank);
      }
      var rope = matCache("#c9a36a", 0.7);
      for (var r = -1; r <= 1; r += 2) {
        var bar = new T.Mesh(new T.CylinderGeometry(0.015, 0.015, 0.66, 5), rope);
        bar.rotation.x = Math.PI / 2; bar.position.set(r * 0.2, 0.08, 0); g.add(bar);
      }
      var paddle = new T.Mesh(new T.CylinderGeometry(0.018, 0.022, 0.5, 5), matCache("#b08550", 0.6));
      paddle.rotation.z = -0.7; paddle.position.set(0.2, 0.18, 0.15); g.add(paddle);
      g.userData.float = true;
      return g;
    }

    function makeStatue(s) {
      var g = new T.Group();
      var st = matCache("#9a9e95", 0.55);
      var base = new T.Mesh(new T.CylinderGeometry(0.24, 0.28, 0.1, 10), st);
      base.position.y = 0.05; base.castShadow = true; g.add(base);
      var body = new T.Mesh(new T.CylinderGeometry(0.1, 0.16, 0.42, 9), matCache("#b2b5aa", 0.5));
      body.position.y = 0.31; body.castShadow = true; g.add(body);
      var head = new T.Mesh(new T.SphereGeometry(0.115, 12, 9), matCache("#bfc2b6", 0.45));
      head.position.y = 0.58; head.castShadow = true; g.add(head);
      var vine = new T.Mesh(new T.TorusGeometry(0.135, 0.018, 5, 14, Math.PI * 1.25), matCache("#6f9f52", 0.6));
      vine.position.y = 0.4; vine.rotation.y = 0.6; vine.rotation.x = Math.PI / 2; g.add(vine);
      return g;
    }

    function makeHoop(s) {
      var g = new T.Group();
      var pole = new T.Mesh(new T.CylinderGeometry(0.025, 0.03, 0.55, 6), matCache("#8a5f3c", 0.6));
      pole.position.set(-0.22, 0.28, 0); pole.castShadow = true; g.add(pole);
      var board = new T.Mesh(new T.BoxGeometry(0.24, 0.17, 0.035), matCache("#e8e2d2", 0.45));
      board.position.set(-0.08, 0.53, 0); g.add(board);
      var ring = new T.Mesh(new T.TorusGeometry(0.08, 0.012, 6, 16), matCache("#ef8b32", 0.35));
      ring.rotation.x = Math.PI / 2; ring.position.set(0.03, 0.47, 0); g.add(ring);
      /* 그물 — 가는 막대 8개(굽기 가능) */
      for (var ni = 0; ni < 8; ni++) {
        var na = ni / 8 * Math.PI * 2;
        var rod = new T.Mesh(new T.CylinderGeometry(0.004, 0.004, 0.12, 3), matCache("#f4f1e4", 0.5));
        rod.position.set(0.03 + Math.cos(na) * 0.056, 0.41, Math.sin(na) * 0.056);
        rod.rotation.z = Math.cos(na) * 0.22;
        rod.rotation.x = -Math.sin(na) * 0.22;
        g.add(rod);
      }
      var ball = new T.Mesh(new T.SphereGeometry(0.07, 10, 8), matCache("#ef8b32", 0.35));
      ball.position.set(0.2, 0.07, 0.1); ball.castShadow = true; g.add(ball);
      g.userData.ball = ball;
      return g;
    }

    function makeDock(s) {
      var g = new T.Group();
      var city = getCity();
      var alongZ = true;
      if (city) {
        var northLand = tileChar(s.gx, s.gy - 1) !== "~" && tileChar(s.gx, s.gy - 1) !== "w";
        alongZ = !northLand;
      }
      for (var i = 0; i < 6; i++) {
        var plank = new T.Mesh(new T.BoxGeometry(alongZ ? 0.9 : 0.13, 0.035, alongZ ? 0.13 : 0.9), matCache(i % 2 ? "#b3854c" : "#a17440", 0.55));
        plank.position.set(alongZ ? 0 : -0.35 + i * 0.14, 0.07, alongZ ? -0.35 + i * 0.14 : 0);
        plank.castShadow = true;
        g.add(plank);
      }
      var postGeo = new T.CylinderGeometry(0.03, 0.03, 0.6, 5);
      var postMat = matCache("#7c5429", 0.65);
      for (var k = 0; k < 4; k++) {
        var post = new T.Mesh(postGeo, postMat);
        post.position.set(alongZ ? (k < 2 ? -0.36 : 0.36) : (k < 2 ? -0.3 : 0.3), -0.2, alongZ ? (k % 2 ? 0.36 : -0.36) : (k % 2 ? -0.36 : 0.36));
        g.add(post);
      }
      g.userData.float = true;
      return g;
    }

    /* ── v5: 제각각 다른 집 ─────────────────────────────── */
    function makeHouse(s) {
      var g = new T.Group();
      var style = s.style || "leaf";
      var def = (typeof HOUSE_STYLES !== "undefined" && HOUSE_STYLES[style]) || { roof: "#3f9c5a", wall: "#9a6b3f" };
      var wall = matCache(def.wall, 0.65);
      var roofC = matCache(def.roof, 0.55);
      var door = new T.Mesh(new T.BoxGeometry(0.16, 0.24, 0.04), matCache("#3a2716", 0.7));
      door.position.set(0.02, 0.13, 0.31); g.add(door);
      var win = new T.Mesh(new T.PlaneGeometry(0.12, 0.12), new T.MeshStandardMaterial({ color: col("#ffe6a8"), emissive: col("#ffb347"), emissiveIntensity: 1.2, roughness: 0.5 }));
      win.position.set(-0.18, 0.26, 0.325);
      win.userData.window = true; win.userData.noBake = true;
      g.userData.window = win;

      if (style === "leaf") {
        var floor = new T.Mesh(new T.CylinderGeometry(0.42, 0.44, 0.08, 12), matCache("#9a6b3f", 0.7));
        floor.position.y = 0.04; g.add(floor);
        for (var p = 0; p < 4; p++) {
          var pole = new T.Mesh(new T.CylinderGeometry(0.03, 0.038, 0.46, 6), matCache("#7a5230", 0.65));
          pole.position.set(p < 2 ? -0.31 : 0.31, 0.27, p % 2 ? -0.28 : 0.28); g.add(pole);
        }
        var r1 = new T.Mesh(new T.ConeGeometry(0.66, 0.4, 10), roofC); r1.position.y = 0.63; g.add(r1);
        var r2 = new T.Mesh(new T.ConeGeometry(0.46, 0.2, 10), matCache("#5cb974", 0.5)); r2.position.y = 0.77; g.add(r2);
        var leafFringe = new T.Mesh(new T.TorusGeometry(0.5, 0.045, 5, 16), matCache("#3f9c5a", 0.55));
        leafFringe.rotation.x = Math.PI / 2; leafFringe.position.y = 0.5; g.add(leafFringe);
      } else if (style === "log") {
        var body = new T.Mesh(new T.BoxGeometry(0.74, 0.44, 0.62), wall); body.position.y = 0.22; g.add(body);
        for (var lg = 0; lg < 4; lg++) {
          var ridge = new T.Mesh(new T.BoxGeometry(0.76, 0.028, 0.64), matCache(lg % 2 ? "#6f4a2c" : "#8a5f3a", 0.7));
          ridge.position.y = 0.08 + lg * 0.115; g.add(ridge);
        }
        var roof = new T.Mesh(new T.ConeGeometry(0.7, 0.36, 4), roofC); roof.position.y = 0.62; roof.rotation.y = Math.PI / 4; g.add(roof);
        var chimney = new T.Mesh(new T.BoxGeometry(0.09, 0.2, 0.09), matCache("#8c8578", 0.7)); chimney.position.set(0.2, 0.72, -0.1); g.add(chimney);
      } else if (style === "stone") {
        var sb = new T.Mesh(new T.BoxGeometry(0.7, 0.42, 0.6), wall); sb.position.y = 0.21; g.add(sb);
        for (var stn = 0; stn < 9; stn++) {
          var rock = new T.Mesh(new T.DodecahedronGeometry(0.075, 0), matCache(stn % 2 ? "#9a9e95" : "#b2b5aa", 0.7));
          rock.position.set((hash1(stn * 3) - 0.5) * 0.6, 0.06 + Math.floor(stn / 3) * 0.13, 0.31);
          rock.scale.set(1.1, 0.8, 0.6); g.add(rock);
        }
        var flat = new T.Mesh(new T.BoxGeometry(0.82, 0.07, 0.72), matCache("#8c9087", 0.6)); flat.position.y = 0.47; g.add(flat);
      } else if (style === "tent") {
        var tent = new T.Mesh(new T.ConeGeometry(0.55, 0.62, 8), matCache(def.roof, 0.55)); tent.position.y = 0.31; g.add(tent);
        for (var stripe = 0; stripe < 4; stripe++) {
          var st = new T.Mesh(new T.ConeGeometry(0.56, 0.1, 8), matCache(stripe % 2 ? "#ffd166" : "#4fc3f7", 0.5));
          st.position.y = 0.12 + stripe * 0.14; g.add(st);
        }
        var flag = new T.Mesh(new T.PlaneGeometry(0.14, 0.09), new T.MeshStandardMaterial({ color: col("#ff6b6b"), side: T.DoubleSide }));
        flag.position.set(0.08, 0.68, 0); g.add(flag);
        var fp = new T.Mesh(new T.CylinderGeometry(0.008, 0.008, 0.28, 4), matCache("#7a5230", 0.7)); fp.position.set(0, 0.62, 0); g.add(fp);
      } else if (style === "tower") {
        var base = new T.Mesh(new T.BoxGeometry(0.62, 0.32, 0.56), wall); base.position.y = 0.16; g.add(base);
        var upper = new T.Mesh(new T.BoxGeometry(0.48, 0.3, 0.44), matCache("#d9b871", 0.6)); upper.position.y = 0.47; g.add(upper);
        var balc = new T.Mesh(new T.BoxGeometry(0.58, 0.035, 0.52), matCache("#8a5f3a", 0.65)); balc.position.y = 0.32; g.add(balc);
        var tr = new T.Mesh(new T.ConeGeometry(0.36, 0.24, 4), roofC); tr.position.y = 0.74; tr.rotation.y = Math.PI / 4; g.add(tr);
        for (var rail = 0; rail < 6; rail++) {
          var rp = new T.Mesh(new T.CylinderGeometry(0.008, 0.008, 0.09, 4), matCache("#7a5230", 0.7));
          rp.position.set(-0.26 + (rail % 3) * 0.26, 0.37, rail < 3 ? -0.25 : 0.25); g.add(rp);
        }
      } else {
        var shellBody = new T.Mesh(new T.CylinderGeometry(0.34, 0.4, 0.38, 12), matCache(def.wall, 0.6)); shellBody.position.y = 0.19; g.add(shellBody);
        var dome = new T.Mesh(new T.SphereGeometry(0.44, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), matCache(def.roof, 0.4)); dome.position.y = 0.38; dome.scale.y = 0.8; g.add(dome);
        for (var rib = 0; rib < 5; rib++) {
          var rr = new T.Mesh(new T.TorusGeometry(0.44, 0.012, 4, 14, Math.PI), matCache("#ff8fa8", 0.4));
          rr.position.y = 0.38; rr.rotation.y = rib * Math.PI / 5; rr.rotation.x = 0; rr.scale.y = 0.8; g.add(rr);
        }
      }
      g.add(win);
      return g;
    }

    function makeMonument(s) {
      var g = new T.Group();
      var style = s.style || "stone_tower";
      var stone = matCache("#9a9e95", 0.6);
      var light = matCache("#b2b5aa", 0.55);
      if (style === "stone_tower") {
        var ys = [0.09, 0.24, 0.38, 0.5, 0.6];
        for (var i = 0; i < ys.length; i++) {
          var st = new T.Mesh(new T.CylinderGeometry(0.3 - i * 0.05, 0.32 - i * 0.05, 0.13, 8), i % 2 ? stone : light);
          st.position.y = ys[i]; st.rotation.y = i * 0.3; g.add(st);
        }
        var top = new T.Mesh(new T.SphereGeometry(0.07, 8, 6), matCache("#ffd166", 0.3)); top.position.y = 0.7; g.add(top);
      } else if (style === "totem") {
        var pole = new T.Mesh(new T.CylinderGeometry(0.11, 0.13, 0.9, 7), matCache("#8a5f3a", 0.65)); pole.position.y = 0.45; g.add(pole);
        for (var f = 0; f < 3; f++) {
          var face = new T.Mesh(new T.BoxGeometry(0.22, 0.17, 0.08), matCache(f % 2 ? "#a9713f" : "#c98a4f", 0.6));
          face.position.set(0, 0.2 + f * 0.24, 0.11); g.add(face);
          var eye = new T.Mesh(new T.SphereGeometry(0.022, 6, 5), matCache("#2a2320", 0.5));
          eye.position.set(-0.05, 0.23 + f * 0.24, 0.16); g.add(eye);
          var eye2 = eye.clone(); eye2.position.x = 0.05; g.add(eye2);
        }
        var wing = new T.Mesh(new T.ConeGeometry(0.2, 0.18, 4), matCache("#e26a8d", 0.5)); wing.position.y = 0.86; wing.rotation.y = Math.PI / 4; g.add(wing);
      } else if (style === "shell_fountain") {
        var basin = new T.Mesh(new T.CylinderGeometry(0.4, 0.44, 0.1, 14), stone); basin.position.y = 0.05; g.add(basin);
        var water = new T.Mesh(new T.CircleGeometry(0.34, 18), new T.MeshStandardMaterial({ color: col("#4fc3f7"), roughness: 0.1, metalness: 0.3 }));
        water.rotation.x = -Math.PI / 2; water.position.y = 0.11; g.add(water);
        var shell = new T.Mesh(new T.SphereGeometry(0.26, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.6), matCache("#ffe0c2", 0.35));
        shell.position.y = 0.3; shell.rotation.z = 0.3; shell.scale.set(1, 0.8, 1); g.add(shell);
        var spout = new T.Mesh(new T.CylinderGeometry(0.03, 0.05, 0.3, 6), matCache("#ffc9b0", 0.4)); spout.position.set(0, 0.28, -0.05); spout.rotation.x = 0.3; g.add(spout);
        var pearl = new T.Mesh(new T.SphereGeometry(0.06, 10, 8), new T.MeshStandardMaterial({ color: col("#ffffff"), emissive: col("#bfe8ff"), emissiveIntensity: 0.6, roughness: 0.2 })); pearl.position.y = 0.44; g.add(pearl);
      } else if (style === "star_arch") {
        var arch = new T.Mesh(new T.TorusGeometry(0.42, 0.05, 6, 24, Math.PI), matCache("#c9a36a", 0.5));
        arch.position.y = 0.12; g.add(arch);
        var arch2 = new T.Mesh(new T.TorusGeometry(0.42, 0.018, 5, 24, Math.PI), new T.MeshStandardMaterial({ color: col("#fff1b8"), emissive: col("#ffd166"), emissiveIntensity: 0.8, roughness: 0.4 }));
        arch2.position.y = 0.12; g.add(arch2);
        for (var st2 = 0; st2 < 5; st2++) {
          var star = new T.Mesh(new T.OctahedronGeometry(0.035, 0), new T.MeshStandardMaterial({ color: col("#fff6d8"), emissive: col("#ffe08a"), emissiveIntensity: 1.0, roughness: 0.3 }));
          var sa = st2 / 4 * Math.PI;
          star.position.set(Math.cos(sa) * 0.42, 0.12 + Math.sin(sa) * 0.42, 0); g.add(star);
        }
      } else {
        var base = new T.Mesh(new T.BoxGeometry(0.62, 0.12, 0.5), stone); base.position.y = 0.06; g.add(base);
        var base2 = new T.Mesh(new T.BoxGeometry(0.46, 0.1, 0.36), light); base2.position.y = 0.17; g.add(base2);
        for (var a = 0; a < 4; a++) {
          var pil = new T.Mesh(new T.BoxGeometry(0.07, 0.36, 0.07), matCache("#b2b5aa", 0.6));
          pil.position.set(a < 2 ? -0.24 : 0.24, 0.32, a % 2 ? -0.15 : 0.15); g.add(pil);
        }
        var flame = new T.Mesh(new T.ConeGeometry(0.07, 0.16, 6), new T.MeshBasicMaterial({ color: col("#ffb347") }));
        flame.position.y = 0.28; g.add(flame);
      }
      return g;
    }

    function buildStructure(s) {
      var g;
      if (s.kind === "campfire") g = makeCampfire(s);
      else if (s.kind === "hearth") g = makeHearth(s);
      else if (s.kind === "hut") g = makeHut(s);
      else if (s.kind === "cabin") g = makeCabin(s);
      else if (s.kind === "house") g = makeHouse(s);
      else if (s.kind === "monument") g = makeMonument(s);
      else if (s.kind === "raft") g = makeRaft(s);
      else if (s.kind === "statue") g = makeStatue(s);
      else if (s.kind === "hoop") g = makeHoop(s);
      else if (s.kind === "dock") g = makeDock(s);
      else g = new T.Group();
      g.traverse(function (o) { if (o.isMesh) o.castShadow = true; });
      return g;
    }

    /* ── 시민 피규어 — 몸통·팔다리를 각각 한 덩어리로 ──────── */
    var citGroup = new T.Group();
    world.add(citGroup);
    var citNodes = {};
    var citShadowIM = null, selRing = null;
    var _cm4 = new T.Matrix4(), _cq = new T.Quaternion(), _cs = new T.Vector3(1, 1, 1), _cp = new T.Vector3();

    function makeFigure(c) {
      var v = hashStr(c.id);
      var skin = SKINS[Math.floor(v * SKINS.length) % SKINS.length];
      var hair = HAIRS[Math.floor(v * 37 * HAIRS.length) % HAIRS.length];
      var pants = PANTS[Math.floor(v * 53 * PANTS.length) % PANTS.length];
      var shoe = SHOES[Math.floor(v * 71 * SHOES.length) % SHOES.length];
      var shirt = c.color || "#5eead4";
      var g = new T.Group();
      var root = new T.Group();
      g.add(root);
      root.scale.setScalar(0.9);

      /* ── 몸통(머리·옷·모자·눈·볼터치) 한 덩어리 ── */
      var bodyParts = [];
      var bp = new T.Group();

      var body = new T.Mesh(new T.CapsuleGeometry(0.115, 0.16, 5, 10), matCache(shirt, 0.42));
      body.position.y = 0.45;
      bp.add(body);
      var collar = new T.Mesh(new T.CylinderGeometry(0.095, 0.1, 0.05, 10), matCache(shadeHex(shirt, 16), 0.45));
      collar.position.y = 0.555; bp.add(collar);
      var belt = new T.Mesh(new T.CylinderGeometry(0.118, 0.118, 0.05, 10), matCache(pants, 0.55));
      belt.position.y = 0.34; bp.add(belt);

      /* ── v5: 입은 옷을 몸통에 함께 굽는다 (draw call 추가 없음) ── */
      var outfitId = c.wear && c.wear.outfit ? c.wear.outfit : null;
      if (outfitId && typeof OUTFITS !== "undefined" && OUTFITS[outfitId]) {
        var od = OUTFITS[outfitId];
        var oc = matCache(od.color, 0.5);
        if (outfitId === "leafcloak") {
          var cloak = new T.Mesh(new T.SphereGeometry(0.16, 10, 8), oc);
          cloak.position.set(0, 0.46, -0.10); cloak.scale.set(1.15, 1.6, 0.35); bp.add(cloak);
          var hood = new T.Mesh(new T.SphereGeometry(0.11, 10, 8), oc);
          hood.position.set(0, 0.8, -0.11); hood.scale.set(1.15, 0.9, 0.55); bp.add(hood);
        } else if (outfitId === "leathervest") {
          var vest = new T.Mesh(new T.BoxGeometry(0.26, 0.26, 0.2), oc);
          vest.position.set(0, 0.45, 0.005); bp.add(vest);
          var strap = new T.Mesh(new T.BoxGeometry(0.05, 0.24, 0.02), matCache("#6f4a2c", 0.7));
          strap.position.set(-0.06, 0.46, 0.115); bp.add(strap);
        } else if (outfitId === "flowercrown") {
          var crown = new T.Mesh(new T.TorusGeometry(0.2, 0.028, 5, 16), oc);
          crown.position.y = 0.965; crown.rotation.x = Math.PI / 2; bp.add(crown);
          for (var fl = 0; fl < 5; fl++) {
            var flower = new T.Mesh(new T.SphereGeometry(0.045, 6, 5), matCache(fl % 2 ? "#ffd166" : "#ff8fb1", 0.4));
            var fa2 = fl * 1.26;
            flower.position.set(Math.cos(fa2) * 0.2, 0.99, Math.sin(fa2) * 0.2); bp.add(flower);
          }
        } else if (outfitId === "furhat") {
          var hat = new T.Mesh(new T.CylinderGeometry(0.21, 0.215, 0.12, 12), oc);
          hat.position.y = 1.0; bp.add(hat);
          var brim2 = new T.Mesh(new T.TorusGeometry(0.225, 0.028, 5, 16), matCache("#6f4a2c", 0.7));
          brim2.position.y = 0.95; brim2.rotation.x = Math.PI / 2; bp.add(brim2);
        } else if (outfitId === "shellnecklace") {
          var neck = new T.Mesh(new T.TorusGeometry(0.135, 0.02, 5, 16), oc);
          neck.position.y = 0.6; neck.rotation.x = Math.PI / 2; bp.add(neck);
          var pendant = new T.Mesh(new T.SphereGeometry(0.045, 7, 5), matCache("#ffe0c2", 0.3));
          pendant.position.set(0, 0.55, 0.13); bp.add(pendant);
        }
      }

      var headY = 0.78;
      var head = new T.Mesh(new T.SphereGeometry(0.185, 18, 14), matCache(skin, 0.4));
      head.position.y = headY; head.scale.set(1, 0.98, 0.96);
      bp.add(head);
      var hairMat = matCache(hair, 0.48);
      var cap = new T.Mesh(new T.SphereGeometry(0.193, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat);
      cap.position.y = headY + 0.006; cap.scale.set(1, 1.02, 1);
      bp.add(cap);
      var tuft = new T.Mesh(new T.SphereGeometry(0.09, 10, 8), hairMat);
      tuft.position.set(0, headY + 0.05, -0.145); tuft.scale.set(1.5, 1.05, 0.9);
      bp.add(tuft);
      var eyeMat = new T.MeshBasicMaterial({ color: 0x241d18 });
      var e1 = new T.Mesh(new T.SphereGeometry(0.032, 8, 6), eyeMat);
      e1.position.set(-0.063, headY + 0.012, 0.166); e1.scale.set(0.9, 1.25, 0.55);
      var e2 = new T.Mesh(new T.SphereGeometry(0.032, 8, 6), eyeMat);
      e2.position.set(0.063, headY + 0.012, 0.166); e2.scale.set(0.9, 1.25, 0.55);
      bp.add(e1); bp.add(e2);
      var blushMat = new T.MeshBasicMaterial({ color: 0xe6786e, transparent: true, opacity: 0.35 });
      var bl1 = new T.Mesh(new T.SphereGeometry(0.035, 7, 5), blushMat); bl1.position.set(-0.118, headY - 0.045, 0.132); bl1.scale.set(1, 0.6, 0.25);
      bl1.userData.blend = skin;
      var bl2 = new T.Mesh(new T.SphereGeometry(0.035, 7, 5), blushMat); bl2.position.set(0.118, headY - 0.045, 0.132); bl2.scale.set(1, 0.6, 0.25);
      bl2.userData.blend = skin;
      bp.add(bl1); bp.add(bl2);
      /* 가끔은 밀짚모자 — 피규어마다 개성 */
      if (v > 0.66) {
        var brim = new T.Mesh(new T.CylinderGeometry(0.26, 0.27, 0.025, 14), matCache("#d9b871", 0.7));
        brim.position.y = headY + 0.145; bp.add(brim);
        var top = new T.Mesh(new T.CylinderGeometry(0.13, 0.15, 0.11, 12), matCache("#e3c47f", 0.7));
        top.position.y = headY + 0.205; bp.add(top);
        var band = new T.Mesh(new T.CylinderGeometry(0.152, 0.152, 0.03, 12), matCache("#b5623c", 0.6));
        band.position.y = headY + 0.165; bp.add(band);
      }
      /* ── 든 무기 — 몸통 앞쪽에 함께 굽는다 ── */
      var weaponId = c.wear && c.wear.weapon ? c.wear.weapon : null;
      if (weaponId && typeof WEAPONS !== "undefined" && WEAPONS[weaponId]) {
        var wd = WEAPONS[weaponId];
        var wc = matCache(wd.color || "#8a5f3c", 0.6);
        if (weaponId === "spear") {
          var shaft = new T.Mesh(new T.CylinderGeometry(0.022, 0.026, 0.86, 5), wc);
          shaft.position.set(0.22, 0.46, 0.09); bp.add(shaft);
          var tip = new T.Mesh(new T.ConeGeometry(0.055, 0.16, 5), matCache("#b2b5aa", 0.4));
          tip.position.set(0.22, 0.96, 0.09); bp.add(tip);
        } else if (weaponId === "bow") {
          var bow = new T.Mesh(new T.TorusGeometry(0.23, 0.022, 4, 16, Math.PI * 1.05), wc);
          bow.position.set(0.24, 0.46, 0.08); bow.rotation.set(0.15, 0.5, 0.2); bp.add(bow);
          var string = new T.Mesh(new T.CylinderGeometry(0.005, 0.005, 0.42, 3), matCache("#f4f1e4", 0.5));
          string.position.set(0.245, 0.46, 0.08); string.rotation.z = 0.12; bp.add(string);
        } else if (weaponId === "sling") {
          var pouch = new T.Mesh(new T.SphereGeometry(0.06, 6, 5), matCache("#9a6b3f", 0.6));
          pouch.position.set(0.22, 0.38, 0.12); bp.add(pouch);
          var rock2 = new T.Mesh(new T.SphereGeometry(0.035, 5, 4), matCache("#8c9087", 0.6));
          rock2.position.set(0.22, 0.34, 0.14); bp.add(rock2);
        } else if (weaponId === "axe") {
          var handle = new T.Mesh(new T.CylinderGeometry(0.022, 0.026, 0.46, 5), matCache("#8a5f3c", 0.65));
          handle.position.set(0.22, 0.4, 0.1); bp.add(handle);
          var headA = new T.Mesh(new T.BoxGeometry(0.19, 0.13, 0.05), matCache("#8c9087", 0.5));
          headA.position.set(0.3, 0.62, 0.1); bp.add(headA);
        }
      }
      collectParts(bp, bodyParts);
      /* 발밑 그림자(공용 InstancedMesh)로 충분 — 그림자 패스 드로콜을 아낀다 */
      var bodyMesh = partsMesh(bodyParts, { cast: false, receive: true });
      if (bodyMesh) root.add(bodyMesh);

      /* ── 다리 두 개 — 각각 한 덩어리(관절 회전 유지) ── */
      function limb(px, py, geo, colHex, handHex, handY, shoeHex) {
        var grp = new T.Group();
        grp.position.set(px, py, 0);
        var tmp = new T.Group();
        var m = new T.Mesh(geo, matCache(colHex, 0.6));
        m.position.y = -0.085;
        tmp.add(m);
        if (handHex) {
          var hd = new T.Mesh(new T.SphereGeometry(0.045, 8, 6), matCache(handHex, 0.45));
          hd.position.y = handY;
          tmp.add(hd);
        }
        if (shoeHex) {
          var s1 = new T.Mesh(new T.SphereGeometry(0.055, 8, 6), matCache(shoeHex, 0.6));
          s1.scale.set(1, 0.55, 1.35); s1.position.set(0.01, -0.17, 0.03);
          tmp.add(s1);
        }
        var parts = [];
        collectParts(tmp, parts);
        var mesh = partsMesh(parts, { cast: false, receive: true });
        if (mesh) grp.add(mesh);
        return grp;
      }
      var legGeo = new T.CapsuleGeometry(0.045, 0.12, 4, 8);
      var legL = limb(-0.07, 0.3, legGeo, pants, null, 0, shoe);
      var legR = limb(0.07, 0.3, legGeo, pants, null, 0, shoe);
      root.add(legL); root.add(legR);

      /* 두 팔은 한 덩어리 — 어깨를 축으로 함께 흔들린다 (draw call 절감) */
      var armGeo = new T.CapsuleGeometry(0.034, 0.13, 4, 7);
      var armTmp = new T.Group();
      function addArm(sx) {
        var grp = new T.Group();
        grp.position.set(sx, 0.53, 0);
        var m = new T.Mesh(armGeo, matCache(shadeHex(shirt, -18), 0.6));
        m.position.y = -0.085; grp.add(m);
        var hd = new T.Mesh(new T.SphereGeometry(0.045, 8, 6), matCache(skin, 0.45));
        hd.position.y = -0.18; grp.add(hd);
        armTmp.add(grp);
      }
      addArm(-0.135); addArm(0.135);
      var armParts = [];
      collectParts(armTmp, armParts);
      var armMesh = armParts.length ? partsMesh(armParts, { cast: false, receive: true }) : null;
      var arms = new T.Group();
      arms.position.y = 0.53;
      if (armMesh) { armMesh.position.y = -0.53; arms.add(armMesh); }
      root.add(arms);

      return { group: g, root: root, legL: legL, legR: legR, armL: arms, armR: arms, body: bodyMesh, head: null, yaw: 0, phase: 0, sig: (c.wear ? (c.wear.outfit || "-") + "/" + (c.wear.weapon || "-") : "-") };
    }

    function shadeHex(hex, amt) {
      var c = new T.Color(hex);
      c.r = clamp(c.r + amt / 255 * 1.6, 0, 1);
      c.g = clamp(c.g + amt / 255 * 1.6, 0, 1);
      c.b = clamp(c.b + amt / 255 * 1.6, 0, 1);
      return "#" + c.getHexString();
    }

    /* ── 라벨 DOM ─────────────────────────────────────────── */
    var labelNodes = {};
    function labelNode(id) {
      if (!labelHost) return null;
      if (labelNodes[id]) return labelNodes[id];
      var el = document.createElement("div");
      el.className = "l3d";
      el.innerHTML = '<div class="l3d-mood"></div><div class="l3d-brain"></div><div class="l3d-name"></div><div class="l3d-bubble"></div><div class="l3d-think">🧠</div>';
      labelHost.appendChild(el);
      var n = {
        el: el,
        mood: el.querySelector(".l3d-mood"),
        name: el.querySelector(".l3d-name"),
        brain: el.querySelector(".l3d-brain"),
        bubble: el.querySelector(".l3d-bubble"),
        think: el.querySelector(".l3d-think")
      };
      labelNodes[id] = n;
      return n;
    }

    /* ── 상태 → 씬 동기화 ─────────────────────────────────── */
    function ensureTerrain() {
      var city = getCity();
      if (!city) return;
      var sig = (city.map || []).join("") + "|d" + city.nature.length + "|" + city.structures.map(function (s) { return s.kind + s.gx + "," + s.gy; }).join(",");
      if (sig === mapSig) return;
      mapSig = sig;
      buildTerrain();
      buildDecor();
      scenerySig = "";
    }

    /* 정적 소품(나무·자연물·건축물)을 하나로 굽는다 */
    var scenerySig = "", sceneryMesh = null;
    var fireNodes = [], windowNodes = [], floatNodes = [], looseNodes = [];
    var windowIM = null, windowMat = null;
    var fireGlow = null;

    /* 불티 후광 — 모든 모닥불을 점 하나로 그린다(draw call 1) */
    function rebuildFireGlow() {
      var pos = [];
      for (var i = 0; i < fireNodes.length; i++) {
        var f = fireNodes[i];
        pos.push(f.obj.position.x, f.obj.position.y + 0.34 * (f.obj.userData.scale || 1), f.obj.position.z);
      }
      if (fireGlow) { disposeMesh(fireGlow); fireGlow = null; }
      if (!pos.length) return;
      var g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
      fireGlow = new T.Points(g, new T.PointsMaterial({
        map: glowTexFire, size: 1.15, transparent: true, opacity: 0,
        depthWrite: false, blending: T.AdditiveBlending, fog: false
      }));
      fireGlow.renderOrder = 4;
      fireGlow.frustumCulled = false;
      scene.add(fireGlow);
    }

    function ensureScenery() {
      var city = getCity(); if (!city) return;
      var sig = mapSig + "|" + city.nature.map(function (n) { return n.id + n.kind + n.gx + "," + n.gy + (n.ready ? 1 : 0); }).join(";")
        + "|" + city.structures.map(function (s) { return s.id + s.kind + (s.style || "") + s.gx + "," + s.gy; }).join(";");
      if (sig === scenerySig) return;
      scenerySig = sig;
      disposeMesh(sceneryMesh); sceneryMesh = null;
      fireNodes.forEach(function (f) {
        if (f.obj && f.obj.parent) f.obj.parent.remove(f.obj);
        if (f.light && f.light.parent) f.light.parent.remove(f.light);
      });
      windowNodes.forEach(function (w) { if (w.obj && w.obj.parent) w.obj.parent.remove(w.obj); });
      if (windowIM) { disposeMesh(windowIM); windowIM = null; windowMat = null; }
      floatNodes.forEach(function (f) { disposeMesh(f.mesh); if (f.grp && f.grp.parent) f.grp.parent.remove(f.grp); });
      looseNodes.forEach(function (o) { disposeMesh(o); });
      fireNodes.length = 0; windowNodes.length = 0; floatNodes.length = 0; looseNodes.length = 0;

      var parts = [];
      for (var i = 0; i < treeParts.length; i++) parts.push(treeParts[i]);

      /* 자연물 */
      city.nature.forEach(function (n) {
        var g = makeNature(n);
        g.position.set(n.gx - HALF, sampleH(n.gx, n.gy), n.gy - HALF);
        collectParts(g, parts);
      });

      /* 건축물 — 움직이는 조각(불꽃·창문·철망)은 떼어낸다 */
      var detached = [];
      city.structures.forEach(function (s) {
        var g = buildStructure(s);
        var water = (s.kind === "raft" || s.kind === "dock");
        var gy = water ? (s.kind === "dock" ? 0.05 : 0.03) : sampleH(s.gx, s.gy);
        g.position.set(s.gx - HALF, gy, s.gy - HALF);
        g.updateMatrixWorld(true);

        /* 둥둥 떠다니는 것은 따로 굽고 위치를 애니메이션한다 */
        if (s.kind === "raft" || s.kind === "dock") {
          var sparts = [];
          collectParts(g, sparts);
          var sm = partsMesh(sparts, { cast: true, receive: true });
          var wrap = new T.Group();
          wrap.position.copy(g.position);
          if (sm) wrap.add(sm);
          world.add(wrap);
          floatNodes.push({ grp: wrap, mesh: sm, seed: hashStr(s.id), baseY: g.position.y });
          return;
        }

        var skip = [];
        if (g.userData.fire) { g.userData.fire.traverse(function (o) { skip.push(o); }); skip.push(g.userData.fire); }
        if (g.userData.window) skip.push(g.userData.window);
        collectParts(g, parts, skip);

        if (g.userData.fire) {
          var f = g.userData.fire;
          f.updateMatrixWorld(true);
          f.matrixWorld.decompose(f.position, f.quaternion, f.scale);
          world.add(f);
          var pl = new T.PointLight(s.kind === "campfire" ? 0xffa04d : 0xffb162, 0, s.kind === "cabin" || s.kind === "hut" ? 3.2 : 4.2, 2);
          pl.position.set(f.position.x, f.position.y + (s.kind === "campfire" ? 0.5 : 0.45), f.position.z);
          scene.add(pl);
          fireNodes.push({ obj: f, light: pl, seed: hashStr(s.id), kind: s.kind });
        }
        if (g.userData.window) {
          var w = g.userData.window;
          w.updateMatrixWorld(true);
          w.matrixWorld.decompose(w.position, w.quaternion, w.scale);
          w.castShadow = false;
          world.add(w);
          windowNodes.push({ obj: w, seed: hashStr(s.id) });
        }
        /* 철망 같은 굽지 못한 조각은 그대로 붙인다 */
        detached.length = 0;
        g.traverse(function (o) {
          if (o.isMesh && o.userData.__bakeSkip && !o.userData.noBake) detached.push(o);
        });
        for (var di = 0; di < detached.length; di++) {
          var o = detached[di];
          o.updateMatrixWorld(true);
          var mm = o.matrixWorld.clone();
          world.add(o);
          mm.decompose(o.position, o.quaternion, o.scale);
          looseNodes.push(o);
        }
      });

      /* 창문 불빛 — 집마다 따로 그리지 않고 한 번에 InstancedMesh 로 그린다 */
      if (windowNodes.length) {
        windowMat = new T.MeshStandardMaterial({ color: 0xffe6a8, emissive: 0xffb347, emissiveIntensity: 1.1, roughness: 0.5, side: T.DoubleSide });
        var wgeo = new T.PlaneGeometry(1, 1);
        windowIM = new T.InstancedMesh(wgeo, windowMat, windowNodes.length);
        var wm4 = new T.Matrix4();
        for (var wn = 0; wn < windowNodes.length; wn++) {
          var wo = windowNodes[wn].obj;
          wm4.compose(wo.position, wo.quaternion, wo.scale);
          windowIM.setMatrixAt(wn, wm4);
          if (wo.parent) wo.parent.remove(wo);
        }
        windowIM.instanceMatrix.needsUpdate = true;
        windowIM.frustumCulled = false;
        windowIM.renderOrder = 2;
        world.add(windowIM);
      }

      sceneryMesh = partsMesh(parts, { cast: true, receive: true });
      if (sceneryMesh) world.add(sceneryMesh);
      rebuildFireGlow();
    }

    function ensureFarms() {
      var city = getCity(); if (!city) return;
      var sig = (city.farms || []).map(function (f) { return f.id + f.crop + f.stage + f.gx + "," + f.gy; }).join(";");
      if (sig === farmSig) return;
      farmSig = sig;
      disposeMesh(farmMesh); farmMesh = null;
      var parts = [];
      (city.farms || []).forEach(function (f) {
        var g = new T.Group();
        g.position.set(f.gx - HALF, sampleH(f.gx, f.gy), f.gy - HALF);
        var soil = matCache("#7a5133", 0.85);
        var bed = new T.Mesh(new T.BoxGeometry(0.86, 0.05, 0.86), soil);
        bed.position.y = 0.025; g.add(bed);
        for (var r = 0; r < 3; r++) {
          var ridge = new T.Mesh(new T.BoxGeometry(0.78, 0.045, 0.12), matCache("#8d5f3c", 0.82));
          ridge.position.set(0, 0.055, -0.26 + r * 0.26); g.add(ridge);
        }
        var crop = (typeof CROPS !== "undefined" && CROPS[f.crop]) || { color: "#d94f6f", stage: 1 };
        var stage = f.stage || 1;
        for (var c2 = 0; c2 < 4; c2++) {
          var px = -0.28 + (c2 % 2) * 0.56, pz = c2 < 2 ? -0.26 : 0.26;
          if (stage === 1) {
            var sprout = new T.Mesh(new T.SphereGeometry(0.04, 6, 5), matCache("#6fcf74", 0.5));
            sprout.position.set(px, 0.09, pz); g.add(sprout);
          } else {
            var stem = new T.Mesh(new T.CylinderGeometry(0.014, 0.02, 0.26 + stage * 0.08, 4), matCache("#4f9c55", 0.55));
            stem.position.set(px, 0.13 + stage * 0.04, pz); g.add(stem);
            var leaf = new T.Mesh(new T.SphereGeometry(0.115, 7, 5), matCache("#57b96a", 0.5));
            leaf.position.set(px, 0.25 + stage * 0.06, pz); leaf.scale.y = 0.55; g.add(leaf);
            if (stage >= 3) {
              for (var bn = 0; bn < 2; bn++) {
                var berry = new T.Mesh(new T.SphereGeometry(0.058, 7, 5), matCache(crop.color, 0.32));
                berry.position.set(px + (bn ? 0.07 : -0.05), 0.3 + stage * 0.06, pz + (bn ? 0.05 : -0.03)); g.add(berry);
              }
            }
          }
        }
        collectParts(g, parts);
      });
      farmMesh = parts.length ? partsMesh(parts, { cast: true, receive: true }) : null;
      if (farmMesh) world.add(farmMesh);
    }

    /* ── 무리 깃발·영토 색 ─────────────────────────────── */
    function ensureTribes() {
      var city = getCity(); if (!city) return;
      var sig = (city.tribes || []).map(function (t) { return t.id + (t.center ? t.center.gx + "," + t.center.gy : ""); }).join(";")
        + "|" + (city.terrTick || 0) + "|" + Object.keys(city.terrMap || {}).length;
      if (sig === tribeSig) return;
      tribeSig = sig;
      if (terrMesh) { disposeMesh(terrMesh); world.remove(terrMesh); terrMesh = null; }
      if (terrLine) { disposeMesh(terrLine); world.remove(terrLine); terrLine = null; }
      if (terrBorderMesh) { disposeMesh(terrBorderMesh); world.remove(terrBorderMesh); terrBorderMesh = null; }
      if (flagPostMesh) { disposeMesh(flagPostMesh); world.remove(flagPostMesh); flagPostMesh = null; }
      if (flagIM) { disposeMesh(flagIM); world.remove(flagIM); flagIM = null; }
      var terrKeys = Object.keys(city.terrMap || {});
      if (terrKeys.length) {
        var geo = new T.PlaneGeometry(1.0, 1.0);
        geo.rotateX(-Math.PI / 2);
        var mat = new T.MeshBasicMaterial({ transparent: true, opacity: 0.18, depthWrite: false });
        terrMesh = new T.InstancedMesh(geo, mat, terrKeys.length);
        var m4 = new T.Matrix4(), col3 = new T.Color();
        var n = 0;
        terrKeys.forEach(function (k) {
          var p = k.split(","), gx = +p[0], gy = +p[1];
          var t = city.tribes.filter(function (x) { return x.id === city.terrMap[k]; })[0];
          if (!t) return;
          m4.makeTranslation(gx - HALF, sampleH(gx, gy) + 0.012, gy - HALF);
          terrMesh.setMatrixAt(n, m4);
          col3.set(t.color);
          terrMesh.setColorAt(n, col3);
          n++;
        });
        terrMesh.count = n;
        terrMesh.instanceMatrix.needsUpdate = true;
        if (terrMesh.instanceColor) terrMesh.instanceColor.needsUpdate = true;
        terrMesh.renderOrder = 1;
        terrMesh.frustumCulled = false;
        world.add(terrMesh);

        /* 영토 경계선 — 이웃 타일과 무리가 다를 때만 그 색으로 선을 긋는다 */
        var lpos = [], lcol = [];
        terrKeys.forEach(function (k) {
          var p2 = k.split(","), gx2 = +p2[0], gy2 = +p2[1];
          var tid = city.terrMap[k];
          var tb = city.tribes.filter(function (x) { return x.id === tid; })[0];
          if (!tb) return;
          var cc = new T.Color(tb.color);
          var x = gx2 - HALF, z = gy2 - HALF;
          var yy = sampleH(gx2, gy2) + 0.12;
          function edge(ax, az, bx, bz) {
            lpos.push(ax, yy, az, bx, yy, bz);
            lcol.push(cc.r, cc.g, cc.b, cc.r, cc.g, cc.b);
          }
          if (city.terrMap[tileKey(gx2 + 1, gy2)] !== tid) edge(x + 0.5, z - 0.5, x + 0.5, z + 0.5);
          if (city.terrMap[tileKey(gx2 - 1, gy2)] !== tid) edge(x - 0.5, z + 0.5, x - 0.5, z - 0.5);
          if (city.terrMap[tileKey(gx2, gy2 + 1)] !== tid) edge(x + 0.5, z + 0.5, x - 0.5, z + 0.5);
          if (city.terrMap[tileKey(gx2, gy2 - 1)] !== tid) edge(x - 0.5, z - 0.5, x + 0.5, z - 0.5);
        });
        if (lpos.length) {
          var lg2 = new T.BufferGeometry();
          lg2.setAttribute("position", new T.Float32BufferAttribute(lpos, 3));
          lg2.setAttribute("color", new T.Float32BufferAttribute(lcol, 3));
          terrLine = new T.LineSegments(lg2, new T.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 }));
          terrLine.renderOrder = 2;
          world.add(terrLine);
          /* 얇은 선은 모바일에서 잘 안 보이므로 색 박스 띠를 함께 깔아 경계를 또렷하게 */
          var bparts = [], bmatCache = {};
          terrKeys.forEach(function (k) {
            var p2 = k.split(","), gx2 = +p2[0], gy2 = +p2[1];
            var tid = city.terrMap[k];
            var tb = city.tribes.filter(function (x) { return x.id === tid; })[0];
            if (!tb) return;
            var cc = new T.Color(tb.color);
            if (!bmatCache[tb.color]) bmatCache[tb.color] = new T.MeshBasicMaterial({ color: cc });
            var bx = gx2 - HALF, bz = gy2 - HALF, by = sampleH(gx2, gy2) + 0.09;
            function strip(px, pz, w, d) {
              var m = new T.Mesh(new T.BoxGeometry(w, 0.035, d), bmatCache[tb.color]);
              m.position.set(px, by, pz);
              m.updateMatrix();
              bparts.push({ geo: m.geometry, matrix: m.matrix, color: cc });
            }
            if (city.terrMap[tileKey(gx2 + 1, gy2)] !== tid) strip(bx + 0.5, bz, 0.09, 0.98);
            if (city.terrMap[tileKey(gx2 - 1, gy2)] !== tid) strip(bx - 0.5, bz, 0.09, 0.98);
            if (city.terrMap[tileKey(gx2, gy2 + 1)] !== tid) strip(bx, bz + 0.5, 0.98, 0.09);
            if (city.terrMap[tileKey(gx2, gy2 - 1)] !== tid) strip(bx, bz - 0.5, 0.98, 0.09);
          });
          if (bparts.length) {
            terrBorderMesh = partsMesh(bparts, { basic: true, cast: false, receive: false });
            if (terrBorderMesh) { terrBorderMesh.renderOrder = 2; world.add(terrBorderMesh); }
          }
        }
      }
      /* 깃대는 한 덩어리, 깃발 천은 색만 다른 InstancedMesh */
      var posts = [], flagPos = [];
      (city.tribes || []).forEach(function (t) {
        if (!t.center) return;
        var gx = t.center.gx, gy = t.center.gy;
        var g = new T.Group();
        g.position.set(gx - HALF, sampleH(gx, gy), gy - HALF);
        var pole = new T.Mesh(new T.CylinderGeometry(0.02, 0.028, 1.35, 5), matCache("#c9a36a", 0.6));
        pole.position.y = 0.67; g.add(pole);
        var base = new T.Mesh(new T.DodecahedronGeometry(0.09, 0), matCache("#8c8578", 0.7));
        base.position.y = 0.02; g.add(base);
        collectParts(g, posts);
        flagPos.push({ x: gx - HALF, y: sampleH(gx, gy) + 1.18, z: gy - HALF, color: t.color });
      });
      if (posts.length) { flagPostMesh = partsMesh(posts, { cast: true, receive: true }); if (flagPostMesh) world.add(flagPostMesh); }
      if (flagPos.length) {
        var fg = new T.PlaneGeometry(0.55, 0.34);
        fg.translate(0.275, 0, 0);
        var fm = new T.MeshStandardMaterial({ side: T.DoubleSide, roughness: 0.6 });
        flagIM = new T.InstancedMesh(fg, fm, flagPos.length);
        var fm4 = new T.Matrix4(), fq = new T.Quaternion(), fs = new T.Vector3(1, 1, 1), fp = new T.Vector3(), fc = new T.Color();
        for (var i = 0; i < flagPos.length; i++) {
          fp.set(flagPos[i].x, flagPos[i].y, flagPos[i].z);
          fq.setFromAxisAngle(new T.Vector3(0, 1, 0), 0.4 + i * 0.5);
          fm4.compose(fp, fq, fs);
          flagIM.setMatrixAt(i, fm4);
          fc.set(flagPos[i].color);
          flagIM.setColorAt(i, fc);
        }
        flagIM.instanceMatrix.needsUpdate = true;
        if (flagIM.instanceColor) flagIM.instanceColor.needsUpdate = true;
        flagIM.frustumCulled = false;
        world.add(flagIM);
      }
    }

    /* ── 야생 동물 ───────────────────────────────────────── */
    var farmSig = "", farmMesh = null, tribeSig = "", terrMesh = null, terrLine = null, terrBorderMesh = null, flagPostMesh = null, flagIM = null;
    var animalGroup = new T.Group(); world.add(animalGroup);
    var animalNodes = {}, animalDisp = {};
    function makeAnimal(a) {
      var g = new T.Group();
      var parts = [];
      var tmp = new T.Group();
      var kind = a.kind;
      if (kind === "rabbit") {
        var body = new T.Mesh(new T.SphereGeometry(0.13, 9, 7), matCache("#eee6d8", 0.55));
        body.position.y = 0.14; body.scale.set(1.3, 1, 1); tmp.add(body);
        var head = new T.Mesh(new T.SphereGeometry(0.09, 8, 6), matCache("#f4ecdf", 0.5));
        head.position.set(0.13, 0.2, 0); tmp.add(head);
        var e1 = new T.Mesh(new T.CapsuleGeometry(0.022, 0.13, 3, 5), matCache("#f4ecdf", 0.5));
        e1.position.set(0.12, 0.33, 0.05); e1.rotation.z = 0.18; tmp.add(e1);
        var e2 = e1.clone(); e2.position.z = -0.05; tmp.add(e2);
        var tail = new T.Mesh(new T.SphereGeometry(0.04, 6, 5), matCache("#ffffff", 0.6));
        tail.position.set(-0.14, 0.1, 0); tmp.add(tail);
        for (var l = 0; l < 4; l++) {
          var leg = new T.Mesh(new T.CapsuleGeometry(0.018, 0.07, 3, 5), matCache("#e6dccb", 0.55));
          leg.position.set(l < 2 ? 0.07 : -0.08, 0.04, l % 2 ? -0.06 : 0.06); tmp.add(leg);
        }
      } else if (kind === "deer") {
        var dbody = new T.Mesh(new T.CapsuleGeometry(0.11, 0.3, 5, 8), matCache("#a9713f", 0.6));
        dbody.rotation.z = Math.PI / 2; dbody.position.y = 0.24; tmp.add(dbody);
        var dhead = new T.Mesh(new T.SphereGeometry(0.09, 8, 6), matCache("#b3854c", 0.55));
        dhead.position.set(0.26, 0.36, 0); tmp.add(dhead);
        for (var dn = 0; dn < 2; dn++) {
          var antler = new T.Mesh(new T.CylinderGeometry(0.012, 0.016, 0.16, 4), matCache("#6f4a2c", 0.7));
          antler.position.set(0.27, 0.48, dn ? -0.04 : 0.04); antler.rotation.z = dn ? 0.25 : -0.25; tmp.add(antler);
        }
        for (var dl = 0; dl < 4; dl++) {
          var dleg = new T.Mesh(new T.CapsuleGeometry(0.022, 0.16, 3, 5), matCache("#8a5f3a", 0.6));
          dleg.position.set(dl < 2 ? 0.14 : -0.14, 0.09, dl % 2 ? -0.06 : 0.06); tmp.add(dleg);
        }
      } else {
        var bb = new T.Mesh(new T.SphereGeometry(0.16, 9, 7), matCache("#5d4a3f", 0.7));
        bb.position.y = 0.2; bb.scale.set(1.5, 0.9, 1); tmp.add(bb);
        var bh = new T.Mesh(new T.SphereGeometry(0.1, 8, 6), matCache("#6a5548", 0.65));
        bh.position.set(0.22, 0.2, 0); tmp.add(bh);
        var snout = new T.Mesh(new T.CylinderGeometry(0.05, 0.06, 0.08, 6), matCache("#8a6f5c", 0.6));
        snout.rotation.z = Math.PI / 2; snout.position.set(0.32, 0.18, 0); tmp.add(snout);
        for (var t2 = 0; t2 < 2; t2++) {
          var tusk = new T.Mesh(new T.ConeGeometry(0.014, 0.06, 4), matCache("#f4f1e4", 0.4));
          tusk.position.set(0.3, 0.13, t2 ? -0.04 : 0.04); tusk.rotation.z = -0.5; tmp.add(tusk);
        }
        for (var bl = 0; bl < 4; bl++) {
          var bleg = new T.Mesh(new T.CapsuleGeometry(0.025, 0.1, 3, 5), matCache("#4a3a31", 0.7));
          bleg.position.set(bl < 2 ? 0.1 : -0.1, 0.05, bl % 2 ? -0.07 : 0.07); tmp.add(bleg);
        }
      }
      collectParts(tmp, parts);
      var mesh = partsMesh(parts, { cast: true, receive: true });
      if (mesh) g.add(mesh);
      g.userData.kind = kind;
      return g;
    }
    function ensureAnimals() {
      var city = getCity(); if (!city) return;
      var seen = {};
      (city.animals || []).forEach(function (a) {
        seen[a.id] = 1;
        var node = animalNodes[a.id];
        if (!node) {
          var g = makeAnimal(a);
          animalGroup.add(g);
          animalNodes[a.id] = { group: g, id: a.id, kind: a.kind, x: a.gx, y: a.gy, yaw: 0 };
          animalDisp[a.id] = { x: a.gx, y: a.gy };
        }
      });
      Object.keys(animalNodes).forEach(function (id) {
        if (!seen[id]) {
          animalGroup.remove(animalNodes[id].group);
          delete animalNodes[id]; delete animalDisp[id];
        }
      });
    }
    function updateAnimals(t, dt) {
      var city = getCity(); if (!city) return;
      (city.animals || []).forEach(function (a) {
        var node = animalNodes[a.id]; if (!node) return;
        var d = animalDisp[a.id] || (animalDisp[a.id] = { x: a.gx, y: a.gy });
        var k = Math.min(1, dt * 6);
        d.x += (a.gx - d.x) * k; d.y += (a.gy - d.y) * k;
        var gy = sampleH(d.x, d.y);
        node.group.position.set(d.x - HALF, gy + Math.abs(Math.sin(t * 7 + a.gx)) * 0.015, d.y - HALF);
        var want = a.face < 0 ? Math.PI : 0;
        node.yaw += (want - node.yaw) * Math.min(1, dt * 5);
        node.group.rotation.y = node.yaw;
        node.group.scale.setScalar(a.kind === "rabbit" ? 0.85 : a.kind === "deer" ? 1.05 : 1.0);
      });
    }

    function ensureCitizens() {
      var city = getCity(); if (!city) return;
      var seen = {};
      city.citizens.forEach(function (c) {
        seen[c.id] = 1;
        var node = citNodes[c.id];
        var sig = (c.wear ? (c.wear.outfit || "-") + "/" + (c.wear.weapon || "-") : "-");
        if (node && node.sig !== sig) {
          citGroup.remove(node.group);
          delete citNodes[c.id];
          node = null;
        }
        if (!node) {
          node = makeFigure(c);
          node.el = labelNode(c.id);
          citNodes[c.id] = node;
          citGroup.add(node.group);
        }
        if (node.el) {
          if (node.el.name.textContent !== c.name) node.el.name.textContent = c.name;
          if (c.color) node.el.name.style.borderColor = c.color;
        }
      });
      Object.keys(citNodes).forEach(function (id) {
        if (!seen[id]) {
          citGroup.remove(citNodes[id].group);
          if (citNodes[id].el) citNodes[id].el.el.style.display = "none";
          delete citNodes[id];
        }
      });
      if (!citShadowIM) {
        var sg = new T.CircleGeometry(0.22, 14);
        sg.rotateX(-Math.PI / 2);
        citShadowIM = new T.InstancedMesh(sg, new T.MeshBasicMaterial({ color: 0x04202c, transparent: true, opacity: 0.22, depthWrite: false }), 24);
        citShadowIM.frustumCulled = false;
        citShadowIM.renderOrder = 1;
        world.add(citShadowIM);
      }
      if (!selRing) {
        var rg = new T.TorusGeometry(0.26, 0.018, 6, 24);
        rg.rotateX(-Math.PI / 2);
        selRing = new T.Mesh(rg, new T.MeshBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.9, depthWrite: false }));
        selRing.visible = false;
        world.add(selRing);
      }
    }

    /* ── 카메라 ───────────────────────────────────────────── */
    var cam3 = {
      theta: 0.18, phi: 0.72, zoomK: 0.82,
      radius: 30, target: new T.Vector3(0, 0.25, 0),
      tTarget: new T.Vector3(0, 0.25, 0), snap: true
    };
    var MIN_Z = 0.13, MAX_Z = 1.5;

    /* @@CAM_PAN_START@@ */
    /* 한 손가락 위아래 드래그 → 지금 바라보는 수평 방향으로 앞뒤 이동(패닝)
         dy>0(아래로 밀기) → 시선이 향한 쪽(섬 안쪽)으로 전진
         dy<0(위로 밀기)   → 뒤로 물러남
       섬 밖으로 너무 멀리 날아가지 않게 ±PAN_LIM 으로 제한한다. */
    var PAN_LIM = 14, PAN_K = 0.032;
    function clampPan(v) { return v < -PAN_LIM ? -PAN_LIM : (v > PAN_LIM ? PAN_LIM : v); }
    function panStep(tt, theta, dy) {
      var k = (dy || 0) * PAN_K;
      tt.x = clampPan(tt.x - Math.sin(theta) * k);
      tt.z = clampPan(tt.z - Math.cos(theta) * k);
      return tt;
    }
    /* @@CAM_PAN_END@@ */

    /* 위아래 드래그의 두 가지 뜻: pan(앞뒤 이동, 기본) / tilt(시점 각도) */
    var dragMode = "pan";
    var TILT_STEPS = [0.30, 0.72, 1.15];   /* 낮게 · 보통 · 위에서 */
    function setDragMode(m) { dragMode = m === "tilt" ? "tilt" : "pan"; return dragMode; }
    function getDragMode() { return dragMode; }
    function fitRadius() {
      var halfH = Math.tan(camera.fov * Math.PI / 360);
      var halfW = Math.max(0.06, halfH * camera.aspect);
      return clamp(GN * 0.56 / halfW, 8, 120);
    }
    function applyCamera(force) {
      var k = force ? 1 : 0.16;
      cam3.target.lerp(cam3.tTarget, k);
      var wantR = fitRadius() * cam3.zoomK;
      var rk = force ? 1 : (pinch3.active ? 0.55 : 0.18);
      cam3.radius = force ? wantR : lerp(cam3.radius, wantR, rk);
      var r = cam3.radius, th = cam3.theta, ph = cam3.phi;
      camera.position.set(
        cam3.target.x + r * Math.cos(ph) * Math.sin(th),
        cam3.target.y + r * Math.sin(ph),
        cam3.target.z + r * Math.cos(ph) * Math.cos(th)
      );
      camera.lookAt(cam3.target);
    }

    function resize(w, h) {
      W = Math.max(80, w || 1); H = Math.max(80, h || 1);
      renderer.setPixelRatio(Math.min(DPR_CAP, DPR));
      renderer.setSize(W, H, false);
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      applyCamera(true);
    }

    /* ── 날씨 ─────────────────────────────────────────────── */
    var RAIN_N = 620;
    var rainGeo = new T.BufferGeometry();
    var rainPos = new Float32Array(RAIN_N * 6);
    var rainData = [];
    for (var ri = 0; ri < RAIN_N; ri++) {
      rainData.push({ x: (hash1(ri * 7) - 0.5) * 26, y: hash1(ri * 13) * 14, z: (hash1(ri * 23) - 0.5) * 26, v: 7 + hash1(ri * 31) * 6 });
    }
    rainGeo.setAttribute("position", new T.BufferAttribute(rainPos, 3));
    var rainMat = new T.LineBasicMaterial({ color: 0xd6ecff, transparent: true, opacity: 0.42, depthWrite: false, fog: false });
    var rainLines = new T.LineSegments(rainGeo, rainMat);
    rainLines.visible = false;
    rainLines.frustumCulled = false;
    rainLines.renderOrder = 6;
    scene.add(rainLines);

    var rainbow = new T.Group();
    var rbCols = ["#ff5d5d", "#ff9f43", "#ffe066", "#7ee081", "#59c2ff", "#8f9bff", "#c58bff"];
    var rainbowMat = new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false, fog: false, side: T.DoubleSide });
    (function buildRainbow() {
      var tmp = new T.Group();
      for (var rbi = 0; rbi < rbCols.length; rbi++) {
        var arc = new T.Mesh(new T.TorusGeometry(7.3 - rbi * 0.26, 0.2, 5, 56, Math.PI * 0.96), new T.MeshBasicMaterial({ color: col(rbCols[rbi]) }));
        arc.rotation.z = Math.PI * 0.02;
        tmp.add(arc);
      }
      var parts = [];
      collectParts(tmp, parts);
      var geo = bakeGeometry(parts);
      if (geo) {
        var mesh = new T.Mesh(geo, rainbowMat);
        rainbow.add(mesh);
      }
    })();
    rainbow.position.set(0, 0.1, -1.5);
    rainbow.rotation.y = -0.1;
    rainbow.visible = false;
    rainbow.renderOrder = 5;
    scene.add(rainbow);

    /* 반딧불 */
    var flyGeo = new T.BufferGeometry();
    var flyPos = new Float32Array(70 * 3);
    for (var fi2 = 0; fi2 < 70; fi2++) {
      flyPos[fi2 * 3] = (hash1(fi2 * 3) - 0.5) * 14;
      flyPos[fi2 * 3 + 1] = 0.3 + hash1(fi2 * 5) * 0.7;
      flyPos[fi2 * 3 + 2] = (hash1(fi2 * 7) - 0.5) * 14;
    }
    flyGeo.setAttribute("position", new T.BufferAttribute(flyPos, 3));
    var flyMat = new T.PointsMaterial({ color: 0xffe08a, size: 0.12, transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending });
    var flies = new T.Points(flyGeo, flyMat);
    flies.renderOrder = 6;
    flies.visible = false;
    scene.add(flies);

    var flash = 0, flashCool = 2;
    var boltLine = null;

    function updateWeather(t, dt, city, night) {
      var isRain = city && (city.weather === "rain" || city.weather === "typhoon");
      var typhoon = city && city.weather === "typhoon";
      rainLines.visible = !!isRain;
      if (isRain) {
        rainMat.opacity = typhoon ? 0.62 : 0.45;
        var wind = typhoon ? 2.6 : 0.7;
        var speed = typhoon ? 1.9 : 1.2;
        var len = typhoon ? 0.75 : 0.34;
        for (var i = 0; i < RAIN_N; i++) {
          var d = rainData[i];
          d.y -= d.v * dt * speed;
          d.x += wind * dt;
          if (d.y < -0.2) { d.y = 12 + hash1(i + Math.floor(t)) * 3; d.x = (hash1(i * 3 + Math.floor(t * 9)) - 0.5) * 26; }
          if (d.x > 14) d.x -= 28;
          var o = i * 6;
          rainPos[o] = d.x; rainPos[o + 1] = d.y; rainPos[o + 2] = d.z;
          rainPos[o + 3] = d.x - wind * 0.07; rainPos[o + 4] = d.y + len; rainPos[o + 5] = d.z;
        }
        rainGeo.attributes.position.needsUpdate = true;
      }
      rainbow.visible = !!(city && city.weather === "rainbow");
      if (rainbow.visible) {
        rainbowMat.opacity = 0.42 + 0.13 * Math.sin(t * 1.2);
        rainbow.scale.setScalar(1 + Math.sin(t * 0.6) * 0.015);
      }
      /* 번개 */
      if (typhoon) {
        flashCool -= dt;
        if (flashCool <= 0) { flash = 1; flashCool = 4 + Math.random() * 5; }
        if (flash > 0) flash = Math.max(0, flash - dt * 2.2);
      } else if (flash > 0) flash = Math.max(0, flash - dt * 2.2);
      flashLight.intensity = flash * 9;
      skyUniforms.uFlash.value = flash * 0.45;
      return night;
    }

    /* ── 시민 애니메이션 ──────────────────────────────────── */
    var _projTmp = new T.Vector3();
    function updateCitizens(t, dt) {
      var city = getCity(); if (!city) return;
      var disp = getDisp();
      var shadowN = 0;
      city.citizens.forEach(function (c) {
        var node = citNodes[c.id]; if (!node) return;
        var p = disp[c.id] || c;
        var speed = p.speed || 0;
        var moving = !!p.moving && speed > 0.05;
        var phase = p.stride || 0;
        var swing = moving ? Math.sin(phase) * (0.45 + 0.55 * Math.min(1, speed / 0.9)) : 0;
        node.legL.rotation.x = swing * 0.9;
        node.legR.rotation.x = -swing * 0.9;
        node.armR.rotation.x = swing * 0.55;
        node.armR.rotation.z = 0;
        var bob = moving ? Math.abs(Math.sin(phase)) * 0.028 : Math.sin((p.idleT || 0) * 1.55) * 0.008;
        var gy = sampleH(p.x, p.y);
        node.group.position.set(p.x - HALF, gy + bob, p.y - HALF);
        var targetYaw;
        if (moving) targetYaw = Math.atan2(p.dirX || 0, p.dirY || 0);
        else targetYaw = node.yaw;
        if (!moving && Math.abs(p.facing) === 1 && !node.moved) targetYaw = p.facing < 0 ? Math.PI : 0;
        if (moving) node.moved = true;
        var diff = targetYaw - node.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        node.yaw += diff * Math.min(1, dt * 9);
        node.group.rotation.y = node.yaw;
        node.root.position.y = moving ? 0 : Math.sin((p.idleT || 0) * 1.4) * 0.006;
        node.root.rotation.z = c.sleeping ? 0.12 : 0;
        if (citShadowIM && shadowN < 24) {
          _cm4.makeTranslation(p.x - HALF, gy + 0.012, p.y - HALF);
          citShadowIM.setMatrixAt(shadowN++, _cm4);
        }
      });
      if (citShadowIM) {
        citShadowIM.count = shadowN;
        citShadowIM.instanceMatrix.needsUpdate = true;
      }
      if (selRing) {
        var sc = selectedId ? citNodes[selectedId] : null;
        selRing.visible = !!sc;
        if (sc) {
          selRing.position.set(sc.group.position.x, sc.group.position.y + 0.03, sc.group.position.z);
          selRing.rotation.y = t * 1.2;
        }
      }
    }

    /* ── 라벨 ─────────────────────────────────────────────── */
    var projV = new T.Vector3();
    function setText(el, s) { if (el.__t !== s) { el.__t = s; el.textContent = s; } }
    function setVis(el, on) {
      var v = on ? "" : "none";
      if (el.__v !== v) { el.__v = v; el.style.display = v; }
    }
    /* 말풍선 폭 예상치/배치 — core.js의 순수 함수를 쓰고, 없으면 근사치로 */
    function labelWidth(s) {
      return typeof bubbleTextWidth === "function" ? bubbleTextWidth(s) : Math.min(180, 18 + String(s || "").length * 9);
    }
    function estimateNameWidth(s) {
      var w = 16; s = String(s || "");
      for (var i = 0; i < s.length; i++) w += s.charCodeAt(i) < 128 ? 5.2 : 9.6;
      return w;
    }
    function layoutLabelBoxes(items) {
      if (typeof layoutBubbleBoxes === "function") return layoutBubbleBoxes(items, W, H);
      return items.map(function (b) {
        return { x: b.x, y: b.y, dx: 0, dy: 0, rect: { l: b.x - b.w / 2, r: b.x + b.w / 2, t: b.y - 16 - b.h, b: b.y - 16 } };
      });
    }
    function updateLabels(t) {
      var city = getCity(); if (!city || !labelHost) return;
      var disp = getDisp();
      var close = cam3.zoomK < 0.78;
      var BP = window.BRAIN_PROVIDERS || {};
      var talkers = city.citizens.filter(function (c) { return c.say && city.tick - c.sayAt < 4; })
        .sort(function (a, b) { return b.sayAt - a.sayAt; }).slice(0, 4).map(function (c) { return c.id; });

      /* ① 화면에 보이는 시민들의 투영 좌표 */
      var shown = [];
      city.citizens.forEach(function (c) {
        var node = citNodes[c.id]; if (!node || !node.el) return;
        var p = disp[c.id]; if (!p) { setVis(node.el.el, false); return; }
        projV.set(p.x - HALF, sampleH(p.x, p.y) + 1.02, p.y - HALF);
        projV.project(camera);
        if (projV.z > 1) { setVis(node.el.el, false); return; }
        var sx = (projV.x * 0.5 + 0.5) * W;
        var sy = (-projV.y * 0.5 + 0.5) * H;
        if (sx < -90 || sx > W + 90 || sy < -60 || sy > H + 80) { setVis(node.el.el, false); return; }
        setVis(node.el.el, true);
        var tf = "translate3d(" + sx.toFixed(1) + "px," + sy.toFixed(1) + "px,0)";
        if (node.el.el.__tf !== tf) { node.el.el.__tf = tf; node.el.el.style.transform = tf; }
        shown.push({ c: c, node: node, sx: sx, sy: sy });
      });

      /* ② 말풍선끼리는 절대 겹치지 않게 — 화면 좌표에서 위/옆으로 밀어 배치 */
      var bubbles = [];
      shown.forEach(function (it) {
        var c = it.c;
        if (!(c.say && city.tick - c.sayAt < 4 && talkers.indexOf(c.id) >= 0)) return;
        var text = String(c.say).slice(0, 34);
        bubbles.push({
          id: c.id, node: it.node, text: text, sayAt: c.sayAt,
          x: it.sx, y: it.sy, w: labelWidth(text), h: 20
        });
      });
      bubbles.sort(function (a, b) { return b.sayAt - a.sayAt; });
      var laid = layoutLabelBoxes(bubbles);
      var bubbleRects = [];
      var said = {};
      bubbles.forEach(function (b, i) {
        var r = laid[i];
        said[b.id] = true;
        setVis(b.node.el.bubble, true);
        setText(b.node.el.bubble, b.text);
        var tf = "translate(calc(-50% + " + r.dx.toFixed(1) + "px)," + r.dy.toFixed(1) + "px)";
        if (b.node.el.bubble.__btf !== tf) { b.node.el.bubble.__btf = tf; b.node.el.bubble.style.transform = tf; }
        bubbleRects.push(r.rect);
      });
      shown.forEach(function (it) {
        if (said[it.c.id]) return;
        setVis(it.node.el.bubble, false);
      });

      /* ③ 이름표·감정·두뇌 배지 — 말풍선과 겹치면 이름표는 이번 프레임 쉼 */
      var obstacles = bubbleRects.slice();
      var ordered = shown.slice().sort(function (a, b) {
        return (b.c.id === selectedId ? 1 : 0) - (a.c.id === selectedId ? 1 : 0);
      });
      ordered.forEach(function (it) {
        var c = it.c, node = it.node;
        var showName = close || selectedId === c.id;
        if (!showName) { setVis(node.el.name, false); }
        else {
          var nw = estimateNameWidth(node.el.name.textContent);
          var nrect = { l: it.sx - nw / 2, r: it.sx + nw / 2, t: it.sy + 5, b: it.sy + 16 };
          var free = selectedId === c.id || typeof fitsLabelBox !== "function" || fitsLabelBox(nrect, obstacles, 2);
          setVis(node.el.name, free);
          if (free) obstacles.push(nrect);
        }
        if (node.el.mood) {
          var md = (typeof moodOf === "function") ? moodOf(c) : null;
          if (md && close) { setVis(node.el.mood, true); setText(node.el.mood, md.emoji); node.el.mood.style.borderColor = md.color || "#5eead4"; }
          else setVis(node.el.mood, false);
        }
        var brain = null;
        try { brain = typeof brainOf === "function" ? brainOf(c) : null; } catch (e) { brain = null; }
        var isApi = brain && brain.mode === "api" && BP[brain.provider];
        if (isApi && (close || selectedId === c.id)) {
          setVis(node.el.brain, true);
          setText(node.el.brain, BP[brain.provider].short || "AI");
          var bc = BP[brain.provider].color || "#5eead4";
          if (node.el.brain.__c !== bc) { node.el.brain.__c = bc; node.el.brain.style.color = bc; node.el.brain.style.borderColor = bc; }
        } else setVis(node.el.brain, false);
        setVis(node.el.think, !!c.thinking);
      });
    }

    /* ── 조명·하늘 갱신 ───────────────────────────────────── */
    var lastClock = -1;
    function updateSky(sun, clock) {
      var city = getCity();
      var palTop = [58, 134, 200], palMid = [159, 208, 234], palHor = [230, 246, 255];
      /* clock 기반 간단 팔레트 (2.5D와 같은 느낌) */
      var c = clock;
      if (c < 330) { palTop = [6, 14, 30]; palMid = [12, 28, 46]; palHor = [26, 52, 70]; }
      else if (c < 400) { var k = (c - 330) / 70; palTop = mix3([6, 14, 30], [52, 76, 130], k); palMid = mix3([12, 28, 46], [188, 148, 160], k); palHor = mix3([26, 52, 70], [255, 206, 152], k); }
      else if (c < 470) { var k2 = (c - 400) / 70; palTop = mix3([52, 76, 130], [40, 132, 200], k2); palMid = mix3([188, 148, 160], [120, 198, 236], k2); palHor = mix3([255, 206, 152], [220, 246, 255], k2); }
      else if (c < 1010) { palTop = [40, 132, 200]; palMid = [120, 198, 236]; palHor = [220, 246, 255]; }
      else if (c < 1100) { var k3 = (c - 1010) / 90; palTop = mix3([40, 132, 200], [42, 54, 104], k3); palMid = mix3([120, 198, 236], [230, 106, 74], k3); palHor = mix3([220, 246, 255], [255, 154, 62], k3); }
      else if (c < 1180) { var k4 = (c - 1100) / 80; palTop = mix3([42, 54, 104], [18, 26, 58], k4); palMid = mix3([230, 106, 74], [70, 60, 100], k4); palHor = mix3([255, 154, 62], [140, 88, 88], k4); }
      else { palTop = [7, 14, 30]; palMid = [11, 26, 44]; palHor = [26, 50, 68]; }
      if (city && city.weather !== "clear" && city.weather !== "rainbow") {
        var tint = city.weather === "typhoon" ? [54, 72, 88] : [90, 110, 124];
        var wgt = 0.42 + Math.max(0, sun.elevation) * 0.3;
        palTop = mix3(palTop, tint, wgt); palMid = mix3(palMid, tint, wgt * 0.9); palHor = mix3(palHor, tint, wgt * 0.7);
      }
      skyUniforms.uTop.value.setRGB(palTop[0] / 255, palTop[1] / 255, palTop[2] / 255);
      skyUniforms.uMid.value.setRGB(palMid[0] / 255, palMid[1] / 255, palMid[2] / 255);
      skyUniforms.uHor.value.setRGB(palHor[0] / 255, palHor[1] / 255, palHor[2] / 255);
      scene.fog.color.setRGB(palHor[0] / 255, palHor[1] / 255, palHor[2] / 255).convertSRGBToLinear();
      scene.fog.near = 30; scene.fog.far = 88;

      var elev = sun.elevation;
      var night = clamp((0.18 - elev) / 0.35, 0, 1);
      var day = clamp(elev * 3.2, 0, 1);
      var weather = city ? city.weather : "clear";
      var storm = weather === "typhoon" ? 1 : (weather === "rain" ? 0.6 : 0);
      waterUniforms.uStorm.value = storm;
      var dusk = Math.max(0, 1 - Math.abs(elev - 0.18) / 0.26) * (city && (city.weather === "clear" || city.weather === "rainbow") ? 1 : 0.4);

      var az = sun.azimuth;
      var dir = new T.Vector3(az * 0.85, 0.45 + elev * 1.1, 0.42);
      dir.normalize();
      sunLight.position.copy(dir).multiplyScalar(26);
      sunLight.target.position.set(0, 0, 0);
      sunLight.target.updateMatrixWorld();
      sunLight.intensity = (0.32 + day * 2.05) * (1 - storm * 0.5);
      sunLight.color.setRGB(1, 0.94 - dusk * 0.12, 0.82 - dusk * 0.28);
      hemi.intensity = (0.22 + day * 0.46) * (1 - storm * 0.12);
      hemi.color.setRGB(0.55 + day * 0.2, 0.68 + day * 0.16, 0.9);
      hemi.groundColor.setRGB(0.30 + day * 0.18, 0.42 + day * 0.2, 0.30 + day * 0.1);
      ambLight.intensity = 0.08 + day * 0.1;
      fillLight.intensity = 0.18 + night * 0.25;
      fillLight.color.setRGB(0.55 + night * 0.12, 0.68, 1.0);

      if (elev > 0.02) {
        var sunOp = clamp(0.35 + elev, 0, 1) * (1 - night) * (1 - storm * 0.75);
        sunSprite.position.copy(dir).multiplyScalar(120);
        sunSprite.material.opacity = sunOp;
        sunSprite.visible = sunOp > 0.02;
        sunSprite.scale.setScalar(20 + dusk * 16);
        sunSprite.material.color.setRGB(1, 0.9 - dusk * 0.2, 0.78 - dusk * 0.3);
      } else { sunSprite.material.opacity = 0; sunSprite.visible = false; }
      moonSprite.position.set(-0.42, 0.72, -0.55).multiplyScalar(122);
      moonSprite.material.opacity = night * 0.95;
      moonSprite.visible = night > 0.04;
      starMat.opacity = night * 0.95;
      stars.visible = night > 0.04;
      stars.rotation.y = tSafe * 0.004;
      flyMat.opacity = night * 0.9;
      flies.visible = night > 0.04;

      cloudMat.color.setRGB(1 - night * 0.55, 1 - night * 0.5, 1 - night * 0.36);
      waterUniforms.uNight.value = night * 0.9;
      waterUniforms.uDeep.value.setRGB(0.10 - night * 0.06, 0.42 - night * 0.26, 0.62 - night * 0.28);
      waterUniforms.uShallow.value.setRGB(0.28 - night * 0.16, 0.75 - night * 0.46, 0.79 - night * 0.48);
      return night;
    }
    function mix3(a, b, k) { return [Math.round(lerp(a[0], b[0], k)), Math.round(lerp(a[1], b[1], k)), Math.round(lerp(a[2], b[2], k))]; }

    /* ── 프레임 ───────────────────────────────────────────── */
    var tSafe = 0;
    var selectedId = null;
    var hoverTile = null;
    var hoverMesh = null;
    var frameCount = 0;
    var fpsAcc = 0, fpsN = 0, lastQ = 0;

    function makeHover() {
      var g = new T.Group();
      var fill = new T.Mesh(new T.PlaneGeometry(0.92, 0.92), new T.MeshBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.16, depthWrite: false }));
      fill.rotation.x = -Math.PI / 2;
      g.add(fill);
      var pts = [[-0.46, -0.46], [0.46, -0.46], [0.46, 0.46], [-0.46, 0.46]];
      var lg = new T.BufferGeometry();
      var arr = [];
      for (var i = 0; i < 4; i++) { var p1 = pts[i], p2 = pts[(i + 1) % 4]; arr.push(p1[0], 0, p1[1], p2[0], 0, p2[1]); }
      lg.setAttribute("position", new T.Float32BufferAttribute(arr, 3));
      var line = new T.LineSegments(lg, new T.LineBasicMaterial({ color: 0x7affea, transparent: true, opacity: 0.9 }));
      g.add(line);
      g.visible = false;
      world.add(g);
      return g;
    }

    /* 자동 품질 — 느려지면 해상도·그림자를 한 단계씩 내린다 */
    var qLevel = 0, slowScore = 0, qWarm = 2.5, manualQ = false;
    function applyQuality() {
      var cap = qLevel >= 2 ? 1.0 : qLevel === 1 ? 1.18 : DPR_CAP;
      DPR = Math.max(1, Math.min(cap, window.devicePixelRatio || 1));
      renderer.setPixelRatio(DPR);
      renderer.setSize(W, H, false);
      sunLight.castShadow = qLevel < 2;
      if (qLevel < 2) sunLight.shadow.mapSize.set(512, 512);
    }
    function autoQuality(dt) {
      if (HQ || manualQ) return;
      if (qWarm > 0) { qWarm -= dt; return; }
      if (dt > 0.034) slowScore += 1; else slowScore = Math.max(0, slowScore - 0.6);
      if (slowScore > 70 && qLevel < 2) { qLevel++; slowScore = 0; applyQuality(); }
    }

    function frame(t, sun, clock, dt) {
      if (!active || lost) return;
      tSafe = t;
      dt = dt || 0.016;
      frameCount++;
      var city = getCity();
      if (!city) return;
      ensureTerrain();
      ensureScenery();
      ensureFarms();
      ensureTribes();
      ensureAnimals();
      ensureItems();
      ensureCitizens();
      if (!hoverMesh) hoverMesh = makeHover();

      var night = updateSky(sun, clock);
      waterUniforms.uTime.value = t;
      updateCitizens(t, dt);
      updateAnimals(t, dt);
      updateWeather(t, dt, city, night);
      updateInertia(dt);
      applyCamera(false);
      autoQuality(dt);

      /* 불꽃 · 창문 불빛 */
      var lamp = sun.lampGlow;
      for (var fi = 0; fi < fireNodes.length; fi++) {
        var fn = fireNodes[fi], fire = fn.obj;
        var seed = fn.seed || 0;
        var fl = 0.82 + 0.18 * Math.sin(t * 8 + seed * 5) + 0.06 * Math.sin(t * 17 + seed * 3);
        if (fire.userData.flame) {
          fire.userData.flame.scale.set(0.9 + fl * 0.12, fl, 0.9 + fl * 0.12);
          fire.userData.flame.rotation.y = t * 1.6 + seed * 4;
        }
        var gop = 0.32 + 0.3 * lamp + 0.08 * fl;
        if (fn.light) fn.light.intensity = lamp * (fn.kind === "campfire" ? 1.7 : fn.kind === "hearth" ? 1.9 : 1.2) * (0.85 + 0.15 * Math.sin(t * 9 + seed * 7));
      }
      if (fireGlow) {
        fireGlow.material.opacity = 0.3 + 0.34 * lamp;
        fireGlow.visible = lamp > 0.1;
      }
      if (windowMat) windowMat.emissiveIntensity = 0.15 + lamp * 1.9;
      for (var bi = 0; bi < floatNodes.length; bi++) {
        var fo = floatNodes[bi];
        fo.grp.position.y = fo.baseY + 0.03 + Math.sin(t * 1.5 + fo.seed * 4) * 0.035;
        fo.grp.rotation.z = Math.sin(t * 1.2 + fo.seed * 2) * 0.03;
      }
      if (haloIM) haloIM.material.opacity = 0.3 + 0.16 * Math.sin(t * 2.6);

      foamMat.opacity = 0.38 + 0.2 * Math.sin(t * 1.7) + night * 0.15;
      if (cloudMesh) cloudMesh.rotation.y += dt * 0.006;

      if (hoverMesh) {
        hoverMesh.visible = !!(hoverTile && pickModeEnabled());
        if (hoverMesh.visible) {
          hoverMesh.position.set(hoverTile.gx - HALF, sampleH(hoverTile.gx, hoverTile.gy) + 0.045, hoverTile.gy - HALF);
          hoverMesh.children[0].material.opacity = 0.12 + 0.08 * Math.sin(t * 5);
        }
      }

      updateLabels(t);
      renderer.render(scene, camera);
    }

    function pickModeEnabled() { return true; }

    /* ── 레이캐스팅 (시민은 화면 투영으로 바로 찾는다 — 히트 메시 불필요) ── */
    var raycaster = new T.Raycaster();
    var _pickV = new T.Vector3();
    function pick(sx, sy) {
      var city = getCity();
      if (city) {
        var disp = getDisp();
        var best = null, bestD = 1e9;
        city.citizens.forEach(function (c) {
          var p = disp[c.id] || c;
          var gy = sampleH(p.x, p.y);
          _pickV.set(p.x - HALF, gy + 0.95, p.y - HALF).project(camera);
          if (_pickV.z > 1) return;
          var hx = (_pickV.x * 0.5 + 0.5) * W, hy = (-_pickV.y * 0.5 + 0.5) * H;
          _pickV.set(p.x - HALF, gy, p.y - HALF).project(camera);
          if (_pickV.z > 1) return;
          var fx = (_pickV.x * 0.5 + 0.5) * W, fy = (-_pickV.y * 0.5 + 0.5) * H;
          var top = Math.min(hy, fy), bot = Math.max(hy, fy);
          var midX = (hx + fx) / 2, halfW = Math.max(14, Math.abs(bot - top) * 0.42);
          if (sy >= top - 10 && sy <= bot + 6 && Math.abs(sx - midX) <= halfW) {
            var d = Math.abs(sx - midX) + Math.abs(sy - (top + bot) / 2) * 0.2;
            if (d < bestD) { bestD = d; best = c.id; }
          }
        });
        if (best) return { citizenId: best, point: null };
      }
      if (!terrainMesh) return null;
      var rect = canvas.getBoundingClientRect();
      var nx = (sx / Math.max(1, rect.width)) * 2 - 1;
      var ny = -(sy / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera({ x: nx, y: ny }, camera);
      var hits = raycaster.intersectObjects([terrainMesh], false);
      for (var i = 0; i < hits.length; i++) {
        var p2 = hits[i].point;
        var gx = Math.round(p2.x + HALF), gy2 = Math.round(p2.z + HALF);
        if (gx >= 0 && gx < GN && gy2 >= 0 && gy2 < GN) return { gx: gx, gy: gy2, point: p2 };
        return null;
      }
      return null;
    }

    /* ══════════════════════════════════════════════════════
       입력 — 1손가락 회전 · 2손가락 핀치 · 관성
       (touch-action:none 위에서 pointer 이벤트만 쓴다)
       ══════════════════════════════════════════════════════ */
    var pointers = {};          /* pointerId → {x, y} */
    var pointerIds = [];
    var drag = {
      active: false, moved: 0, sx: 0, sy: 0, th0: 0, ph0: 0,
      vTh: 0, vPh: 0, vPanX: 0, vPanZ: 0, tPrev: 0
    };
    var pinch3 = { active: false, d: 0 };
    var pinched = false;
    var vTheta = 0, vPhi = 0, vPanX = 0, vPanZ = 0;   /* 손을 뗀 뒤 남는 관성 */

    var ROT_X = 0.0072;   /* 가로 1px 당 회전(rad) */
    var ROT_Y = 0.0054;

    function ptCount() { return pointerIds.length; }

    function pointerDown(x, y, id) {
      if (pointers[id]) return;
      pointers[id] = { x: x, y: y };
      pointerIds.push(id);
      if (ptCount() === 1) {
        drag.active = true; drag.moved = 0;
        drag.sx = x; drag.sy = y;
        drag.th0 = cam3.theta; drag.ph0 = cam3.phi;
        drag.vTh = 0; drag.vPh = 0; drag.vPanX = 0; drag.vPanZ = 0; drag.tPrev = nowMs();
        pinched = false;
        vTheta = 0; vPhi = 0; vPanX = 0; vPanZ = 0;
      } else if (ptCount() === 2) {
        var a = pointers[pointerIds[0]], b = pointers[pointerIds[1]];
        pinch3.active = true;
        pinch3.d = Math.max(8, Math.hypot(a.x - b.x, a.y - b.y));
        drag.active = false;
        pinched = true;
      }
    }

    function pointerMove(x, y, id) {
      var p = pointers[id];
      if (!p) return;
      var px = p.x, py = p.y;
      p.x = x; p.y = y;
      if (ptCount() >= 2) {
        var a = pointers[pointerIds[0]], b = pointers[pointerIds[1]];
        if (!a || !b) return;
        var d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch3.active && pinch3.d > 6 && d > 6) {
          /* 손가락 사이 거리 비율 그대로 → 즉각적이고 직관적인 확대/축소 */
          cam3.zoomK = clamp(cam3.zoomK * (pinch3.d / d), MIN_Z, MAX_Z);
          pinch3.d = d;
        } else {
          pinch3.active = true;
          pinch3.d = Math.max(8, d);
        }
        pinched = true;
        return;
      }
      if (!drag.active) return;
      var dx = x - drag.sx, dy = y - drag.sy;
      drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
      if (drag.moved > 4) {
        /* 좌우(dx)는 언제나 둘러보기(회전) */
        cam3.theta = drag.th0 - dx * ROT_X;
        var tNow = nowMs();
        var dtm = Math.max(0.008, (tNow - drag.tPrev) / 1000);
        drag.tPrev = tNow;
        var stepX = (x - px) * ROT_X;
        drag.vTh = drag.vTh * 0.55 + (-stepX / dtm) * 0.45;
        if (dragMode === "tilt") {
          /* 각도 모드: 위아래 = 시점을 낮게/높게 */
          cam3.phi = clamp(drag.ph0 + dy * ROT_Y, 0.16, 1.32);
          var stepY = (y - py) * ROT_Y;
          drag.vPh = drag.vPh * 0.55 + (stepY / dtm) * 0.45;
        } else {
          /* 기본 모드: 위아래 = 지금 보는 방향으로 앞뒤 이동 */
          var tx0 = cam3.tTarget.x, tz0 = cam3.tTarget.z;
          panStep(cam3.tTarget, cam3.theta, y - py);
          drag.vPanX = drag.vPanX * 0.55 + ((cam3.tTarget.x - tx0) / dtm) * 0.45;
          drag.vPanZ = drag.vPanZ * 0.55 + ((cam3.tTarget.z - tz0) / dtm) * 0.45;
        }
        onHoverCb(null);
        hoverTile = null;
      } else {
        var hit = pick(x, y);
        var tile = hit && typeof hit.gx === "number" ? { gx: hit.gx, gy: hit.gy } : null;
        hoverTile = tile;
        onHoverCb(tile);
      }
    }

    function pointerUp(x, y, id, cancel) {
      if (!pointers[id]) return false;
      var wasTap = !cancel && drag.active && drag.moved < 7 && !pinched && ptCount() === 1;
      delete pointers[id];
      var idx = pointerIds.indexOf(id);
      if (idx >= 0) pointerIds.splice(idx, 1);

      if (ptCount() >= 1 && ptCount() < 2) {
        /* 2 → 1: 남은 손가락을 새 기준점으로 (화면이 홱 튀지 않게) */
        pinch3.active = false;
        var rid = pointerIds[0], rp = pointers[rid];
        if (rp) {
          drag.active = true;
          drag.moved = 99;
          drag.sx = rp.x; drag.sy = rp.y;
          drag.th0 = cam3.theta; drag.ph0 = cam3.phi;
          drag.vTh = 0; drag.vPh = 0; drag.vPanX = 0; drag.vPanZ = 0; drag.tPrev = nowMs();
        }
        vTheta = 0; vPhi = 0; vPanX = 0; vPanZ = 0;
        return false;
      }
      if (ptCount() === 0) {
        pinch3.active = false;
        drag.active = false;
        if (wasTap) { onTapCb(x, y); return true; }
        /* 손을 뗀 뒤 부드럽게 이어지는 관성 */
        if (!cancel && nowMs() - drag.tPrev < 140) {
          vTheta = clamp(drag.vTh, -7, 7) * 0.55;
          vPhi = clamp(drag.vPh, -4, 4) * 0.55;
          vPanX = clamp(drag.vPanX, -16, 16) * 0.55;
          vPanZ = clamp(drag.vPanZ, -16, 16) * 0.55;
        } else {
          vPanX = 0; vPanZ = 0;
        }
        return false;
      }
      return false;
    }

    function updateInertia(dt) {
      if (drag.active || pinch3.active) return;
      if (!vTheta && !vPhi && !vPanX && !vPanZ) return;
      cam3.theta += vTheta * dt;
      cam3.phi = clamp(cam3.phi + vPhi * dt, 0.16, 1.32);
      cam3.tTarget.x = clampPan(cam3.tTarget.x + vPanX * dt);
      cam3.tTarget.z = clampPan(cam3.tTarget.z + vPanZ * dt);
      var d = Math.pow(0.035, dt);
      vTheta *= d; vPhi *= d; vPanX *= d; vPanZ *= d;
      if (Math.abs(vTheta) < 0.004) vTheta = 0;
      if (Math.abs(vPhi) < 0.004) vPhi = 0;
      if (Math.abs(vPanX) < 0.02) vPanX = 0;
      if (Math.abs(vPanZ) < 0.02) vPanZ = 0;
    }

    function wheel(delta, x, y) {
      cam3.zoomK = clamp(cam3.zoomK * (delta > 0 ? 1.12 : 0.89), MIN_Z, MAX_Z);
    }

    function zoom(f) { cam3.zoomK = clamp(cam3.zoomK / f, MIN_Z, MAX_Z); }
    function fit() {
      cam3.tTarget.set(0, 0.25, 0); cam3.zoomK = 1.0; cam3.theta = 0.18; cam3.phi = 0.72;
      vTheta = 0; vPhi = 0; vPanX = 0; vPanZ = 0;
    }
    /* 시점 3단계: 낮게(수평에 가깝게) / 보통 / 위에서(내려다보기) */
    function setTiltStep(i) {
      var n = clamp(i | 0, 0, TILT_STEPS.length - 1);
      cam3.phi = clamp(TILT_STEPS[n], 0.16, 1.32);
      vPhi = 0;
      applyCamera(true);
      return { step: n, phi: cam3.phi };
    }
    function focus(gx, gy) {
      cam3.tTarget.set(clamp(gx - HALF, -(HALF - 1.2), HALF - 1.2), 0.2, clamp(gy - HALF, -(HALF - 1.2), HALF - 1.2));
      cam3.zoomK = 0.42;
    }
    function view(gx, gy, k) {
      cam3.tTarget.set(clamp(gx - HALF, -(HALF - 1.2), HALF - 1.2), 0.2, clamp(gy - HALF, -(HALF - 1.2), HALF - 1.2));
      if (k) cam3.zoomK = clamp(k, MIN_Z, MAX_Z);
      applyCamera(true);
    }
    function setSelected(id) { selectedId = id; }
    function setCam(theta, phi, zoomK) {
      if (theta != null) cam3.theta = theta;
      if (phi != null) cam3.phi = clamp(phi, 0.16, 1.32);
      if (zoomK != null) cam3.zoomK = clamp(zoomK, MIN_Z, MAX_Z);
      applyCamera(true);
      return { theta: cam3.theta, phi: cam3.phi, zoomK: cam3.zoomK };
    }
    function setHover(tile) { hoverTile = tile || null; }
    function stats() {
      return {
        mode: "3d", glVersion: support.version, triangles: renderer.info.render.triangles,
        calls: renderer.info.render.calls, zoomK: cam3.zoomK, radius: cam3.radius,
        theta: cam3.theta, phi: cam3.phi, frames: frameCount, dpr: DPR,
        targetX: cam3.tTarget.x, targetZ: cam3.tTarget.z, dragMode: dragMode,
        quality: qLevel, shadows: sunLight.castShadow,
        citizens: Object.keys(citNodes).length, structures: getCity() ? getCity().structures.length : 0
      };
    }

    /* ── 공개 API ─────────────────────────────────────────── */
    applyCamera(true);
    return {
      ok: true, reason: "ok", mode: "3d", glVersion: support.version,
      frame: frame, resize: resize, pick: pick,
      pointerDown: pointerDown, pointerMove: pointerMove, pointerUp: pointerUp, wheel: wheel,
      zoom: zoom, fit: fit, focus: focus, view: view, setCam: setCam,
      setDragMode: setDragMode, getDragMode: getDragMode, setTiltStep: setTiltStep, panStep: panStep,
      setSelected: setSelected, setHover: setHover,
      stats: stats,
      quality: function (k) {
        manualQ = true; qLevel = k | 0;
        DPR = clamp(k || 1.5, 1, 2);
        renderer.setPixelRatio(DPR); renderer.setSize(W, H, false);
      },
      debug: function () {
        var c = getCity();
        return { weather: c && c.weather, rainbow: rainbow.visible, rain: rainLines.visible, dpr: DPR, quality: qLevel };
      },
      dispose: function () { active = false; try { renderer.dispose(); } catch (e) {} }
    };
  };
})();
/* @@ISLAND_3D_END@@ */
