/* ══════════════════════════════════════════════════════════════
   🧸 AI 무인도 · Three.js 장난감 디오라마 3D 렌더러
   - 꿈꾸는 섬 스타일: 반들반들한 점토·원목 미니어처, 따뜻한 3점 조명
   - WebGL 이 막힌 브라우저(피클 인앱 등)를 위한 4단계 생성 확인 →
     실패하면 app.js 가 기존 2.5D Canvas 로 자동 전환한다.
   - 엔진(core.js)의 상태(city·dispPos)는 읽기만 한다.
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

    if (!canvas) return failApi("no-canvas");

    var support = detectWebGL();
    if (!support.ok) return failApi(support.reason);

    var renderer = null, scene = null, camera = null;
    try {
      renderer = new T.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false, powerPreference: "high-performance", preserveDrawingBuffer: true });
      if (!renderer.getContext()) throw new Error("no-gl");
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.setSize(1, 1, false);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = T.PCFSoftShadowMap;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      if ("outputColorSpace" in renderer && T.SRGBColorSpace) renderer.outputColorSpace = T.SRGBColorSpace;
      else if ("outputEncoding" in renderer && T.sRGBEncoding) renderer.outputEncoding = T.sRGBEncoding;
      scene = new T.Scene();
      scene.fog = new T.Fog(0x9fd6e4, 34, 96);
      camera = new T.PerspectiveCamera(44, 0.46, 0.1, 260);
      scene.add(camera);
      renderer.render(scene, camera);   /* 4단계: 첫 프레임이 실제로 그려지는지 */
    } catch (err) {
      try { if (renderer) renderer.dispose(); } catch (e) {}
      return failApi("renderer-error:" + (err && err.message ? err.message : "unknown"));
    }

    var W = 1, H = 1;
    var DPR = Math.min(1.5, window.devicePixelRatio || 1);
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
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.left = -12; sunLight.shadow.camera.right = 12;
    sunLight.shadow.camera.top = 12; sunLight.shadow.camera.bottom = -12;
    sunLight.shadow.camera.near = 1; sunLight.shadow.camera.far = 70;
    sunLight.shadow.bias = -0.0006;
    sunLight.shadow.normalBias = 0.025;
    sunLight.shadow.radius = 2.5;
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

    var fireLights = [];       /* 밤에 켜지는 모닥불·오두막 불빛 */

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
    var sunSprite = new T.Sprite(new T.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, fog: false, blending: T.AdditiveBlending }));
    sunSprite.scale.set(26, 26, 1);
    sunSprite.renderOrder = 4;
    scene.add(sunSprite);
    var moonSprite = new T.Sprite(new T.SpriteMaterial({ map: radialTexture("rgba(238,246,255,1)", "rgba(170,200,255,0)"), transparent: true, depthWrite: false, fog: false, blending: T.AdditiveBlending }));
    moonSprite.scale.set(15, 15, 1);
    moonSprite.renderOrder = 4;
    scene.add(moonSprite);

    /* 구름 — 아주 천천히 도는 솜뭉치 */
    var clouds = [];
    var cloudMat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
    for (var ci = 0; ci < 4; ci++) {
      var cg = new T.Group();
      var n = 3 + (ci % 3);
      for (var cj = 0; cj < n; cj++) {
        var puff = new T.Mesh(new T.SphereGeometry(1, 12, 9), cloudMat);
        puff.position.set((cj - (n - 1) / 2) * 1.05, hash1(ci * 9 + cj) * 0.3, hash1(ci * 5 + cj * 3) * 0.6);
        puff.scale.set(0.85 + hash1(ci + cj * 7) * 0.35, 0.48, 0.7);
        cg.add(puff);
      }
      cg.userData = { a: (ci / 4) * Math.PI * 2 + 0.6, r: 26 + hash1(ci * 3) * 14, y: 13.5 + hash1(ci * 11) * 4, speed: 0.004 + hash1(ci * 17) * 0.004 };
      scene.add(cg);
      clouds.push(cg);
    }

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

    /* ── 디오라마 받침(바다 밑 둥근 판) ───────────────────── */
    var seabed = new T.Mesh(new T.CylinderGeometry(11.7, 12.1, 0.55, 64, 1), new T.MeshStandardMaterial({ color: col("#1f5f6b"), roughness: 0.85, metalness: 0 }));
    seabed.position.y = -1.18;
    seabed.receiveShadow = true;
    world.add(seabed);
    var seabedRim = new T.Mesh(new T.CylinderGeometry(12.05, 11.6, 0.42, 64, 1), new T.MeshStandardMaterial({ color: col("#173f4c"), roughness: 0.9, metalness: 0 }));
    seabedRim.position.y = -1.62;
    world.add(seabedRim);
    var seabedTop = new T.Mesh(new T.CircleGeometry(11.7, 64), new T.MeshStandardMaterial({ color: col("#3aa0a6"), roughness: 0.75, metalness: 0 }));
    seabedTop.rotation.x = -Math.PI / 2;
    seabedTop.position.y = -0.9;
    world.add(seabedTop);

    /* ── 지형(높이 지도 메시) ─────────────────────────────── */
    var terrainGroup = new T.Group();
    world.add(terrainGroup);
    var terrainMesh = null, cliffMesh = null, pondMesh = null, foamLine = null;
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
      if (fx < -0.5 || fy < -0.5 || fx > 15.5 || fy > 15.5) return -0.62;
      var x0 = Math.floor(fx), y0 = Math.floor(fy);
      var tx = fx - x0, ty = fy - y0;
      var h00 = tileHeight(clamp(x0, 0, 15), clamp(y0, 0, 15));
      var h10 = tileHeight(clamp(x0 + 1, 0, 15), clamp(y0, 0, 15));
      var h01 = tileHeight(clamp(x0, 0, 15), clamp(y0 + 1, 0, 15));
      var h11 = tileHeight(clamp(x0 + 1, 0, 15), clamp(y0 + 1, 0, 15));
      /* 부드러운 보간 — 점토로 빚은 듯한 둥근 경사 */
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), ty);
    }
    function sampleC(fx, fy, out) {
      var x0 = Math.floor(fx), y0 = Math.floor(fy);
      var tx = fx - x0, ty = fy - y0;
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      var c00 = tileColor(clamp(x0, 0, 15), clamp(y0, 0, 15));
      var c10 = tileColor(clamp(x0 + 1, 0, 15), clamp(y0, 0, 15));
      var c01 = tileColor(clamp(x0, 0, 15), clamp(y0 + 1, 0, 15));
      var c11 = tileColor(clamp(x0 + 1, 0, 15), clamp(y0 + 1, 0, 15));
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
      var N = 17;
      var pos = new Float32Array(N * N * 3);
      var cols = new Float32Array(N * N * 3);
      var idx = [];
      var tmpC = new T.Color();
      for (var j = 0; j < N; j++) {
        for (var i = 0; i < N; i++) {
          var fx = i - 0.5, fy = j - 0.5;
          var h = sampleH(fx, fy);
          var vi = j * N + i;
          pos[vi * 3] = (fx - 7.5);
          pos[vi * 3 + 1] = h;
          pos[vi * 3 + 2] = (fy - 7.5);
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
      for (var gy = 0; gy < 16; gy++) {
        for (var gx = 0; gx < 16; gx++) {
          var ch = tileChar(gx, gy);
          if (ch === "~" || ch === "w" || ch === "o") continue;
          var cx = gx - 7.5, cz = gy - 7.5;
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

      /* 연못 물 — 돌 테두리를 두른 작은 물웅덩이 */
      var pondCount = 0;
      for (var py = 0; py < 16; py++) {
        for (var px = 0; px < 16; px++) {
          if (tileChar(px, py) === "o") pondCount++;
        }
      }
      if (pondCount) {
        var pondMat2 = new T.MeshStandardMaterial({ color: col("#1f7f84"), roughness: 0.06, metalness: 0.4 });
        var rimMat = new T.MeshStandardMaterial({ color: col("#8a7b64"), roughness: 0.8 });
        var pondGeo = new T.CircleGeometry(0.52, 24);
        pondGeo.rotateX(-Math.PI / 2);
        var rimGeo = new T.TorusGeometry(0.52, 0.045, 5, 26);
        rimGeo.rotateX(-Math.PI / 2);
        pondMesh = new T.Group();
        for (var py2 = 0; py2 < 16; py2++) {
          for (var px2 = 0; px2 < 16; px2++) {
            if (tileChar(px2, py2) !== "o") continue;
            var disc = new T.Mesh(pondGeo, pondMat2);
            disc.position.set(px2 - 7.5, 0.125, py2 - 7.5);
            disc.receiveShadow = true;
            pondMesh.add(disc);
            var rim = new T.Mesh(rimGeo, rimMat);
            rim.position.set(px2 - 7.5, 0.118, py2 - 7.5);
            rim.castShadow = true; rim.receiveShadow = true;
            pondMesh.add(rim);
          }
        }
        terrainGroup.add(pondMesh);
      }

      buildCoastFoam();
    }

    var pondMat = new T.MeshStandardMaterial({ color: col("#38b3a5"), roughness: 0.12, metalness: 0.15, transparent: true, opacity: 0.92 });

    /* 해안 거품선 */
    function buildCoastFoam() {
      var foamGeo = new T.BufferGeometry();
      var pts = [];
      for (var gy = 0; gy < 16; gy++) {
        for (var gx = 0; gx < 16; gx++) {
          var ch = tileChar(gx, gy);
          if (ch === "~" || ch === "w" || ch === "o") continue;
          var cx = gx - 7.5, cz = gy - 7.5;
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

    /* ── 지형 위 장식(풀·꽃·자갈·나무) ─────────────────────── */
    var decorGroup = new T.Group();
    world.add(decorGroup);
    function buildDecor() {
      while (decorGroup.children.length) {
        var o = decorGroup.children.pop();
        decorGroup.remove(o);
      }
      var grassGeoI = new T.ConeGeometry(0.045, 0.2, 4);
      grassGeoI.translate(0, 0.1, 0);
      var grassCount = 0, spots = [];
      for (var gy = 0; gy < 16; gy++) {
        for (var gx = 0; gx < 16; gx++) {
          var ch = tileChar(gx, gy);
          if (ch !== "." && ch !== "," && ch !== "h") continue;
          var n = ch === "," ? 4 : 2;
          for (var k = 0; k < n; k++) {
            var a = hash1(gx * 11 + gy * 29 + k * 5), b = hash1(gx * 17 + gy * 13 + k * 7);
            spots.push({ x: gx - 7.5 + (a - 0.5) * 0.78, z: gy - 7.5 + (b - 0.5) * 0.78, s: 0.7 + a * 0.8, r: b * 6.28, flower: ch === "," && b > 0.72 });
            grassCount++;
          }
        }
      }
      var grassMesh = new T.InstancedMesh(grassGeoI, new T.MeshStandardMaterial({ color: col("#4f9a4d"), roughness: 0.7 }), spots.length);
      var flowerMesh = new T.InstancedMesh(new T.SphereGeometry(0.035, 6, 5), new T.MeshStandardMaterial({ color: col("#ffd966"), roughness: 0.5 }), spots.length);
      var m4 = new T.Matrix4(), q = new T.Quaternion(), sc = new T.Vector3(), pv = new T.Vector3();
      var fi = 0;
      for (var s = 0; s < spots.length; s++) {
        var sp = spots[s];
        var hy = sampleH(sp.x + 7.5, sp.z + 7.5);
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
      decorGroup.add(grassMesh);
      decorGroup.add(flowerMesh);

      /* 둥근 나무 몇 그루 — 언덕·초원 위 장식 */
      var treeTiles = [[3, 4], [11, 3], [4, 11], [12, 11]];
      for (var ti = 0; ti < treeTiles.length; ti++) {
        var tx = treeTiles[ti][0], tz = treeTiles[ti][1];
        var tc = tileChar(tx, tz);
        if (tc === "~" || tc === "w" || tc === "o" || tc === "r") continue;
        if (hash1(tx * 7 + tz * 13) < 0.35) continue;
        decorGroup.add(makeRoundTree(tx, tz, 0.85 + hash1(tx * 3 + tz) * 0.4));
      }
    }

    function makeRoundTree(gx, gy, s) {
      var g = new T.Group();
      var y = sampleH(gx, gy);
      g.position.set(gx - 7.5, y, gy - 7.5);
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

    /* ── 물건(재료) ───────────────────────────────────────── */
    var itemGroup = new T.Group();
    world.add(itemGroup);
    var itemNodes = {};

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
      halo.rotation.x = -Math.PI / 2; halo.position.y = 0.02; g.add(halo);
      g.userData.halo = halo;
      return g;
    }

    /* ── 자연물 ───────────────────────────────────────────── */
    var natureGroup = new T.Group();
    world.add(natureGroup);
    var natureNodes = {};

    function makeNature(n) {
      var g = new T.Group();
      var v = hashStr(n.id);
      if (n.kind === "palm") {
        var trunkG = new T.Group();
        var seg = 4, topY = 0;
        for (var i = 0; i < seg; i++) {
          var r0 = 0.075 - i * 0.012, r1 = 0.066 - i * 0.012;
          var hgt = 0.34;
          var segM = new T.Mesh(new T.CylinderGeometry(r1, r0, hgt, 7), matCache(i % 2 ? "#96683a" : "#8a5f3c", 0.66));
          segM.position.set(Math.sin(i * 0.7) * 0.07, hgt / 2 + i * hgt * 0.94, 0);
          segM.rotation.z = -0.08 - i * 0.05;
          segM.castShadow = true;
          trunkG.add(segM);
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
        g.add(trunkG); g.add(crown);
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
      }
      if (!n.ready) g.scale.setScalar(0.62);
      return g;
    }

    /* ── 건축물 ───────────────────────────────────────────── */
    var structGroup = new T.Group();
    world.add(structGroup);
    var structNodes = {};
    var glowTexFire = radialTexture("rgba(255,196,110,.95)", "rgba(255,120,40,0)");

    function flameMesh(h, r, hex, emissive) {
      var m = new T.Mesh(new T.ConeGeometry(r, h, 8), new T.MeshStandardMaterial({
        color: col(hex), emissive: col(emissive || hex), emissiveIntensity: 0.95,
        roughness: 0.5, metalness: 0, transparent: true, opacity: 0.95
      }));
      m.userData.baseY = h / 2;
      return m;
    }
    function makeFire(g, scale, seed) {
      var fire = new T.Group();
      var outer = flameMesh(0.36 * scale, 0.12 * scale, "#ff7b3d", "#ff5a1a");
      var inner = flameMesh(0.22 * scale, 0.075 * scale, "#ffd166", "#ffb347");
      outer.position.y = 0.2 * scale + outer.userData.baseY;
      inner.position.y = 0.18 * scale + inner.userData.baseY;
      fire.add(outer); fire.add(inner);
      var glow = new T.Sprite(new T.SpriteMaterial({ map: glowTexFire, transparent: true, depthWrite: false, blending: T.AdditiveBlending, opacity: 0.55 }));
      glow.scale.setScalar(0.95 * scale);
      glow.position.y = 0.34 * scale;
      fire.add(glow);
      fire.userData = { outer: outer, inner: inner, glow: glow, seed: seed || 0, scale: scale };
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
      var net = new T.Mesh(new T.CylinderGeometry(0.075, 0.045, 0.11, 8, 1, true), new T.MeshBasicMaterial({ color: 0xf4f1e4, wireframe: true, transparent: true, opacity: 0.75 }));
      net.position.set(0.03, 0.41, 0); g.add(net);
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

    function buildStructure(s) {
      var g;
      if (s.kind === "campfire") g = makeCampfire(s);
      else if (s.kind === "hearth") g = makeHearth(s);
      else if (s.kind === "hut") g = makeHut(s);
      else if (s.kind === "cabin") g = makeCabin(s);
      else if (s.kind === "raft") g = makeRaft(s);
      else if (s.kind === "statue") g = makeStatue(s);
      else if (s.kind === "hoop") g = makeHoop(s);
      else if (s.kind === "dock") g = makeDock(s);
      else g = new T.Group();
      g.traverse(function (o) { if (o.isMesh) o.castShadow = true; });
      return g;
    }

    /* ── 시민 피규어 ──────────────────────────────────────── */
    var citGroup = new T.Group();
    world.add(citGroup);
    var citNodes = {};
    var citHits = [];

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

      var legGeo = new T.CapsuleGeometry(0.045, 0.12, 4, 8);
      var legL = new T.Group(), legR = new T.Group();
      legL.position.set(-0.07, 0.3, 0); legR.position.set(0.07, 0.3, 0);
      var l1 = new T.Mesh(legGeo, matCache(pants, 0.6)); l1.position.y = -0.085;
      var l2 = new T.Mesh(legGeo, matCache(pants, 0.6)); l2.position.y = -0.085;
      legL.add(l1); legR.add(l2);
      var shoeGeo = new T.SphereGeometry(0.055, 8, 6);
      var s1 = new T.Mesh(shoeGeo, matCache(shoe, 0.6)); s1.scale.set(1, 0.55, 1.35); s1.position.set(0.01, -0.17, 0.03); legL.add(s1);
      var s2 = new T.Mesh(shoeGeo, matCache(shoe, 0.6)); s2.scale.set(1, 0.55, 1.35); s2.position.set(0.01, -0.17, 0.03); legR.add(s2);
      root.add(legL); root.add(legR);

      var body = new T.Mesh(new T.CapsuleGeometry(0.115, 0.16, 5, 10), matCache(shirt, 0.42));
      body.position.y = 0.45;
      root.add(body);
      var collar = new T.Mesh(new T.CylinderGeometry(0.095, 0.1, 0.05, 10), matCache(shadeHex(shirt, 16), 0.45));
      collar.position.y = 0.555; root.add(collar);
      var belt = new T.Mesh(new T.CylinderGeometry(0.118, 0.118, 0.05, 10), matCache(pants, 0.55));
      belt.position.y = 0.34; root.add(belt);

      var armGeo = new T.CapsuleGeometry(0.034, 0.13, 4, 7);
      var armL = new T.Group(), armR = new T.Group();
      armL.position.set(-0.135, 0.53, 0); armR.position.set(0.135, 0.53, 0);
      var a1 = new T.Mesh(armGeo, matCache(shadeHex(shirt, -18), 0.5)); a1.position.y = -0.1;
      var a2 = new T.Mesh(armGeo, matCache(shadeHex(shirt, -18), 0.5)); a2.position.y = -0.1;
      armL.add(a1); armR.add(a2);
      var handGeo = new T.SphereGeometry(0.045, 8, 6);
      var h1 = new T.Mesh(handGeo, matCache(skin, 0.45)); h1.position.y = -0.18; armL.add(h1);
      var h2 = new T.Mesh(handGeo, matCache(skin, 0.45)); h2.position.y = -0.18; armR.add(h2);
      root.add(armL); root.add(armR);

      var headY = 0.78;
      var head = new T.Mesh(new T.SphereGeometry(0.185, 18, 14), matCache(skin, 0.4));
      head.position.y = headY; head.scale.set(1, 0.98, 0.96);
      root.add(head);
      var hairMat = matCache(hair, 0.48);
      var cap = new T.Mesh(new T.SphereGeometry(0.193, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat);
      cap.position.y = headY + 0.006; cap.scale.set(1, 1.02, 1);
      root.add(cap);
      var tuft = new T.Mesh(new T.SphereGeometry(0.09, 10, 8), hairMat);
      tuft.position.set(0, headY + 0.05, -0.145); tuft.scale.set(1.5, 1.05, 0.9);
      root.add(tuft);
      var eyeMat = new T.MeshBasicMaterial({ color: 0x241d18 });
      var e1 = new T.Mesh(new T.SphereGeometry(0.032, 8, 6), eyeMat);
      e1.position.set(-0.063, headY + 0.012, 0.166); e1.scale.set(0.9, 1.25, 0.55);
      var e2 = new T.Mesh(new T.SphereGeometry(0.032, 8, 6), eyeMat);
      e2.position.set(0.063, headY + 0.012, 0.166); e2.scale.set(0.9, 1.25, 0.55);
      root.add(e1); root.add(e2);
      var blushMat = new T.MeshBasicMaterial({ color: 0xe6786e, transparent: true, opacity: 0.35 });
      var bl1 = new T.Mesh(new T.SphereGeometry(0.035, 7, 5), blushMat); bl1.position.set(-0.118, headY - 0.045, 0.132); bl1.scale.set(1, 0.6, 0.25);
      var bl2 = new T.Mesh(new T.SphereGeometry(0.035, 7, 5), blushMat); bl2.position.set(0.118, headY - 0.045, 0.132); bl2.scale.set(1, 0.6, 0.25);
      root.add(bl1); root.add(bl2);
      /* 가끔은 밀짚모자 — 피규어마다 개성 */
      if (v > 0.66) {
        var brim = new T.Mesh(new T.CylinderGeometry(0.26, 0.27, 0.025, 14), matCache("#d9b871", 0.7));
        brim.position.y = headY + 0.145; root.add(brim);
        var top = new T.Mesh(new T.CylinderGeometry(0.13, 0.15, 0.11, 12), matCache("#e3c47f", 0.7));
        top.position.y = headY + 0.205; root.add(top);
        var band = new T.Mesh(new T.CylinderGeometry(0.152, 0.152, 0.03, 12), matCache("#b5623c", 0.6));
        band.position.y = headY + 0.165; root.add(band);
      }

      var shadow = new T.Mesh(new T.CircleGeometry(0.22, 16), new T.MeshBasicMaterial({ color: 0x04202c, transparent: true, opacity: 0.22, depthWrite: false }));
      shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.012;
      g.add(shadow);
      var ring = new T.Mesh(new T.TorusGeometry(0.26, 0.018, 6, 24), new T.MeshBasicMaterial({ color: 0x5eead4, transparent: true, opacity: 0.9 }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03; ring.visible = false;
      g.add(ring);
      /* 레이캐스팅용 투명 원기둥 */
      var hit = new T.Mesh(new T.CylinderGeometry(0.24, 0.24, 0.95, 8), new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
      hit.position.y = 0.48;
      hit.userData.citId = c.id;
      g.add(hit);

      g.traverse(function (o) {
        if (o.isMesh && (o === shadow || o === ring || o === hit)) return;
        if (o.geometry && (o.geometry.type === "SphereGeometry" && o.geometry.parameters.radius < 0.06)) return;
        o.castShadow = true;
      });
      return {
        group: g, root: root, legL: legL, legR: legR, armL: armL, armR: armR,
        body: body, head: head, ring: ring, hit: hit, yaw: 0, phase: 0
      };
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
      el.innerHTML = '<div class="l3d-brain"></div><div class="l3d-name"></div><div class="l3d-bubble"></div><div class="l3d-think">🧠</div>';
      labelHost.appendChild(el);
      var n = {
        el: el,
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
    }

    function ensureNature() {
      var city = getCity(); if (!city) return;
      var seen = {};
      city.nature.forEach(function (n) {
        seen[n.id] = 1;
        var node = natureNodes[n.id];
        if (!node) {
          node = makeNature(n);
          natureNodes[n.id] = node;
          natureGroup.add(node);
        }
        node.position.set(n.gx - 7.5, sampleH(n.gx, n.gy), n.gy - 7.5);
      });
      Object.keys(natureNodes).forEach(function (id) {
        if (!seen[id]) { natureGroup.remove(natureNodes[id]); delete natureNodes[id]; }
      });
    }

    function ensureStructures() {
      var city = getCity(); if (!city) return;
      var seen = {};
      city.structures.forEach(function (s) {
        seen[s.id] = 1;
        var node = structNodes[s.id];
        if (!node || node.userData.kind !== s.kind) {
          if (node) structGroup.remove(node);
          node = buildStructure(s);
          node.userData.kind = s.kind;
          node.userData.seed = hashStr(s.id);
          structNodes[s.id] = node;
          structGroup.add(node);
          if (s.kind === "campfire" || s.kind === "hearth" || s.kind === "hut" || s.kind === "cabin") {
            if (fireLights.length < 10) {
              var pl = new T.PointLight(s.kind === "campfire" ? 0xffa04d : 0xffb162, 0, s.kind === "cabin" || s.kind === "hut" ? 3.2 : 4.2, 2);
              pl.position.set(0, s.kind === "campfire" ? 0.5 : 0.45, 0);
              node.add(pl);
              node.userData.light = pl;
              fireLights.push(pl);
            }
          }
        }
        var water = (s.kind === "raft" || s.kind === "dock");
        var gy = water ? 0.03 : sampleH(s.gx, s.gy);
        if (s.kind === "dock") gy = 0.05;
        node.position.set(s.gx - 7.5, gy, s.gy - 7.5);
      });
      Object.keys(structNodes).forEach(function (id) {
        if (!seen[id]) {
          var node = structNodes[id];
          if (node.userData.light) {
            var li = fireLights.indexOf(node.userData.light);
            if (li >= 0) fireLights.splice(li, 1);
          }
          structGroup.remove(node);
          delete structNodes[id];
        }
      });
    }

    function ensureItems() {
      var city = getCity(); if (!city) return;
      var seen = {};
      city.items.forEach(function (it) {
        seen[it.id] = 1;
        var node = itemNodes[it.id];
        if (!node) {
          node = makeItem(it);
          itemNodes[it.id] = node;
          itemGroup.add(node);
          node.userData.seed = hashStr(it.id);
        }
        node.position.set(it.gx - 7.5, sampleH(it.gx, it.gy) + 0.16, it.gy - 7.5);
      });
      Object.keys(itemNodes).forEach(function (id) {
        if (!seen[id]) { itemGroup.remove(itemNodes[id]); delete itemNodes[id]; }
      });
    }

    function ensureCitizens() {
      var city = getCity(); if (!city) return;
      var seen = {};
      citHits.length = 0;
      city.citizens.forEach(function (c) {
        seen[c.id] = 1;
        var node = citNodes[c.id];
        if (!node) {
          var built = makeFigure(c);
          node = built;
          node.el = labelNode(c.id);
          citNodes[c.id] = node;
          citGroup.add(node.group);
        }
        citHits.push(node.hit);
        if (node.el) {
          node.el.name.textContent = c.name;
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
    }

    /* ── 카메라 ───────────────────────────────────────────── */
    var cam3 = {
      theta: 0.18, phi: 0.72, zoomK: 0.82,
      radius: 30, target: new T.Vector3(0, 0.25, 0),
      tTarget: new T.Vector3(0, 0.25, 0), snap: true
    };
    var MIN_Z = 0.13, MAX_Z = 1.5;
    function fitRadius() {
      var halfH = Math.tan(camera.fov * Math.PI / 360);
      var halfW = Math.max(0.06, halfH * camera.aspect);
      return clamp(8.8 / halfW, 8, 90);
    }
    function applyCamera(force) {
      var k = force ? 1 : 0.16;
      cam3.target.lerp(cam3.tTarget, k);
      var wantR = fitRadius() * cam3.zoomK;
      cam3.radius = force ? wantR : lerp(cam3.radius, wantR, 0.18);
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
      renderer.setPixelRatio(Math.min(1.5, DPR));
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
    rainLines.renderOrder = 6;
    scene.add(rainLines);

    var rainbow = new T.Group();
    var rbCols = ["#ff5d5d", "#ff9f43", "#ffe066", "#7ee081", "#59c2ff", "#8f9bff", "#c58bff"];
    for (var rbi = 0; rbi < rbCols.length; rbi++) {
      var arc = new T.Mesh(new T.TorusGeometry(7.3 - rbi * 0.26, 0.2, 5, 56, Math.PI * 0.96), new T.MeshBasicMaterial({ color: col(rbCols[rbi]), transparent: true, opacity: 0.55, depthWrite: false, fog: false }));
      arc.rotation.z = Math.PI * 0.02;
      rainbow.add(arc);
    }
    rainbow.position.set(0, 0.1, -1.5);
    rainbow.rotation.y = -0.1;
    rainbow.visible = false;
    rainbow.traverse(function (o) { if (o.isMesh) o.renderOrder = 5; });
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
        rainbow.material; rainbow.children.forEach(function (m, i2) {
          m.material.opacity = 0.42 + 0.13 * Math.sin(t * 1.2 + i2 * 0.5);
        });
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
    function updateCitizens(t, dt) {
      var city = getCity(); if (!city) return;
      var disp = getDisp();
      city.citizens.forEach(function (c) {
        var node = citNodes[c.id]; if (!node) return;
        var p = disp[c.id] || c;
        var speed = p.speed || 0;
        var moving = !!p.moving && speed > 0.05;
        var phase = p.stride || 0;
        var swing = moving ? Math.sin(phase) * (0.45 + 0.55 * Math.min(1, speed / 0.9)) : 0;
        node.legL.rotation.x = swing * 0.9;
        node.legR.rotation.x = -swing * 0.9;
        node.armL.rotation.x = -swing * 0.75;
        node.armR.rotation.x = swing * 0.75;
        node.armL.rotation.z = 0.06; node.armR.rotation.z = -0.06;
        var bob = moving ? Math.abs(Math.sin(phase)) * 0.028 : Math.sin((p.idleT || 0) * 1.55) * 0.008;
        var gy = sampleH(p.x, p.y);
        node.group.position.set(p.x - 7.5, gy + bob, p.y - 7.5);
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
        node.ring.visible = selectedId === c.id;
        if (node.ring.visible) node.ring.rotation.z = t * 1.2;
      });
    }

    /* ── 라벨 ─────────────────────────────────────────────── */
    var projV = new T.Vector3();
    function updateLabels(t) {
      var city = getCity(); if (!city || !labelHost) return;
      var disp = getDisp();
      var talkers = city.citizens.filter(function (c) { return c.say && city.tick - c.sayAt < 4; })
        .sort(function (a, b) { return b.sayAt - a.sayAt; }).slice(0, 1).map(function (c) { return c.id; });
      var close = cam3.zoomK < 0.78;
      var BP = window.BRAIN_PROVIDERS || {};
      city.citizens.forEach(function (c) {
        var node = citNodes[c.id]; if (!node || !node.el) return;
        var p = disp[c.id]; if (!p) { node.el.el.style.display = "none"; return; }
        projV.set(p.x - 7.5, sampleH(p.x, p.y) + 1.02, p.y - 7.5);
        projV.project(camera);
        if (projV.z > 1) { node.el.el.style.display = "none"; return; }
        var sx = (projV.x * 0.5 + 0.5) * W;
        var sy = (-projV.y * 0.5 + 0.5) * H;
        if (sx < -90 || sx > W + 90 || sy < -60 || sy > H + 80) { node.el.el.style.display = "none"; return; }
        node.el.el.style.display = "";
        node.el.el.style.transform = "translate3d(" + sx.toFixed(1) + "px," + sy.toFixed(1) + "px,0)";
        var showName = close || selectedId === c.id;
        node.el.name.style.display = showName ? "" : "none";
        var brain = null;
        try { brain = typeof brainOf === "function" ? brainOf(c) : null; } catch (e) { brain = null; }
        var isApi = brain && brain.mode === "api" && BP[brain.provider];
        if (isApi && (close || selectedId === c.id)) {
          node.el.brain.style.display = "";
          node.el.brain.textContent = BP[brain.provider].short || "AI";
          node.el.brain.style.color = BP[brain.provider].color || "#5eead4";
          node.el.brain.style.borderColor = BP[brain.provider].color || "#5eead4";
        } else node.el.brain.style.display = "none";
        var recentSay = c.say && city.tick - c.sayAt < 4 && talkers.indexOf(c.id) >= 0;
        if (recentSay) {
          node.el.bubble.style.display = "";
          node.el.bubble.textContent = String(c.say).slice(0, 34);
        } else node.el.bubble.style.display = "none";
        node.el.think.style.display = c.thinking ? "" : "none";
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
        sunSprite.position.copy(dir).multiplyScalar(120);
        sunSprite.material.opacity = clamp(0.35 + elev, 0, 1) * (1 - night) * (1 - storm * 0.75);
        sunSprite.scale.setScalar(20 + dusk * 16);
        sunSprite.material.color.setRGB(1, 0.9 - dusk * 0.2, 0.78 - dusk * 0.3);
      } else sunSprite.material.opacity = 0;
      moonSprite.position.set(-0.42, 0.72, -0.55).multiplyScalar(122);
      moonSprite.material.opacity = night * 0.95;
      starMat.opacity = night * 0.95;
      stars.rotation.y = tSafe * 0.004;
      flyMat.opacity = night * 0.9;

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

    function frame(t, sun, clock, dt) {
      if (!active || lost) return;
      tSafe = t;
      dt = dt || 0.016;
      frameCount++;
      var city = getCity();
      if (!city) return;
      ensureTerrain();
      ensureNature();
      ensureStructures();
      ensureItems();
      ensureCitizens();
      if (!hoverMesh) hoverMesh = makeHover();

      var night = updateSky(sun, clock);
      waterUniforms.uTime.value = t;
      updateCitizens(t, dt);
      updateWeather(t, dt, city, night);
      applyCamera(false);

      /* 품질 자동 조절 — 반드시 그리기 전에 (버퍼가 비는 순간을 만들지 않는다) */
      fpsAcc += dt; fpsN++;
      var nowMs = (typeof performance !== "undefined" ? performance.now() : Date.now());
      if (nowMs - lastQ > 3000) {
        lastQ = nowMs;
        fpsAcc = 0; fpsN = 0;
      }

      /* 물건 둥실 · 불빛 · 소품 애니메이션 */
      city.items.forEach(function (it) {
        var node = itemNodes[it.id]; if (!node) return;
        var seed = node.userData.seed || 0;
        node.position.y = sampleH(it.gx, it.gy) + 0.17 + Math.sin(t * 2.6 + seed * 6.2) * 0.035;
        node.rotation.y = t * 0.8 + seed * 3;
        if (node.userData.halo) node.userData.halo.material.opacity = 0.3 + 0.22 * Math.sin(t * 3 + seed * 9);
      });
      var lamp = sun.lampGlow;
      Object.keys(structNodes).forEach(function (id) {
        var node = structNodes[id];
        var seed = node.userData.seed || 0;
        var fire = node.userData.fire;
        if (fire) {
          var fl = 0.82 + 0.18 * Math.sin(t * 8 + seed * 5) + 0.06 * Math.sin(t * 17 + seed * 3);
          fire.userData.outer.scale.set(0.9 + fl * 0.12, fl, 0.9 + fl * 0.12);
          fire.userData.inner.scale.set(1, 0.85 + fl * 0.2, 1);
          fire.userData.outer.rotation.y = t * 1.6 + seed * 4;
          fire.userData.inner.rotation.y = -t * 2.2 + seed * 6;
          fire.userData.glow.material.opacity = 0.32 + 0.3 * lamp + 0.08 * fl;
        }
        if (node.userData.light) {
          var f2 = 0.85 + 0.15 * Math.sin(t * 9 + seed * 7);
          node.userData.light.intensity = lamp * (node.userData.kind === "campfire" ? 1.7 : node.userData.kind === "hearth" ? 1.9 : 1.2) * f2;
        }
        if (node.userData.window) {
          node.userData.window.material.emissiveIntensity = 0.15 + lamp * 1.9;
        }
        if (node.userData.float) {
          node.position.y = 0.06 + Math.sin(t * 1.5 + seed * 4) * 0.035;
          node.rotation.z = Math.sin(t * 1.2 + seed * 2) * 0.03;
        }
        if (node.userData.ball) {
          var k = (t * 0.55 + seed) % 1;
          node.userData.ball.position.set(0.2 - k * 0.24, 0.07 + Math.sin(k * Math.PI) * 0.32, 0.1);
        }
      });

      foamMat.opacity = 0.38 + 0.2 * Math.sin(t * 1.7) + night * 0.15;
      for (var cl = 0; cl < clouds.length; cl++) {
        var cd = clouds[cl].userData;
        cd.a += cd.speed * dt;
        clouds[cl].position.set(Math.cos(cd.a) * cd.r, cd.y + Math.sin(t * 0.3 + cl) * 0.25, Math.sin(cd.a) * cd.r);
        clouds[cl].rotation.y = -cd.a;
      }
      if (hoverMesh) {
        hoverMesh.visible = !!(hoverTile && pickModeEnabled());
        if (hoverMesh.visible) {
          hoverMesh.position.set(hoverTile.gx - 7.5, sampleH(hoverTile.gx, hoverTile.gy) + 0.045, hoverTile.gy - 7.5);
          hoverMesh.children[0].material.opacity = 0.12 + 0.08 * Math.sin(t * 5);
        }
      }

      updateLabels(t);
      renderer.render(scene, camera);
    }

    function pickModeEnabled() { return true; }

    /* ── 레이캐스팅 ───────────────────────────────────────── */
    var raycaster = new T.Raycaster();
    function pick(sx, sy) {
      if (!terrainMesh) return null;
      var rect = canvas.getBoundingClientRect();
      var nx = (sx / Math.max(1, rect.width)) * 2 - 1;
      var ny = -(sy / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera({ x: nx, y: ny }, camera);
      var hits = raycaster.intersectObjects(citHits.concat([terrainMesh]), false);
      for (var i = 0; i < hits.length; i++) {
        var id = hits[i].object.userData.citId;
        if (id) return { citizenId: id, point: hits[i].point };
        var p = hits[i].point;
        var gx = Math.round(p.x + 7.5), gy = Math.round(p.z + 7.5);
        if (gx >= 0 && gx < 16 && gy >= 0 && gy < 16) return { gx: gx, gy: gy, point: p };
        return null;
      }
      return null;
    }

    /* ── 입력 ─────────────────────────────────────────────── */
    var pointers = {};
    var drag = { active: false, moved: 0, sx: 0, sy: 0, th0: 0, ph0: 0 };
    var pinch3 = null;
    var pinched = false;

    function ptCount() { return Object.keys(pointers).length; }
    function pointerDown(x, y, id) {
      pointers[id] = { x: x, y: y };
      if (ptCount() === 1) {
        drag.active = true; drag.moved = 0; drag.sx = x; drag.sy = y;
        drag.th0 = cam3.theta; drag.ph0 = cam3.phi;
        pinched = false;
      } else if (ptCount() === 2) {
        var ids = Object.keys(pointers);
        var a = pointers[ids[0]], b = pointers[ids[1]];
        pinch3 = { d: Math.hypot(a.x - b.x, a.y - b.y), z: cam3.zoomK };
        drag.active = false;
      }
    }
    function pointerMove(x, y, id) {
      if (pointers[id]) { pointers[id].x = x; pointers[id].y = y; }
      if (ptCount() === 2 && pinch3) {
        var ids = Object.keys(pointers);
        var a = pointers[ids[0]], b = pointers[ids[1]];
        var d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch3.d > 4) cam3.zoomK = clamp(pinch3.z * (pinch3.d / Math.max(1, d)), MIN_Z, MAX_Z);
        pinched = true;
        return;
      }
      if (!drag.active) return;
      var dx = x - drag.sx, dy = y - drag.sy;
      drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
      if (drag.moved > 5) {
        cam3.theta = drag.th0 - dx * 0.0068;
        cam3.phi = clamp(drag.ph0 + dy * 0.0052, 0.16, 1.32);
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
      var wasTap = !cancel && drag.active && drag.moved < 7 && !pinched && ptCount() === 1;
      delete pointers[id];
      if (ptCount() < 2) pinch3 = null;
      if (ptCount() === 0) drag.active = false;
      if (wasTap) onTapCb(x, y);
      return wasTap;
    }
    function wheel(delta, x, y) {
      cam3.zoomK = clamp(cam3.zoomK * (delta > 0 ? 1.12 : 0.89), MIN_Z, MAX_Z);
    }

    function zoom(f) { cam3.zoomK = clamp(cam3.zoomK / f, MIN_Z, MAX_Z); }
    function fit() { cam3.tTarget.set(0, 0.25, 0); cam3.zoomK = 1.0; cam3.theta = 0.18; cam3.phi = 0.72; }
    function focus(gx, gy) {
      cam3.tTarget.set(clamp(gx - 7.5, -6, 6), 0.2, clamp(gy - 7.5, -6, 6));
      cam3.zoomK = 0.42;
    }
    function view(gx, gy, k) {
      cam3.tTarget.set(clamp(gx - 7.5, -6, 6), 0.2, clamp(gy - 7.5, -6, 6));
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
        citizens: Object.keys(citNodes).length, structures: Object.keys(structNodes).length
      };
    }

    /* ── 공개 API ─────────────────────────────────────────── */
    applyCamera(true);
    return {
      ok: true, reason: "ok", mode: "3d", glVersion: support.version,
      frame: frame, resize: resize, pick: pick,
      pointerDown: pointerDown, pointerMove: pointerMove, pointerUp: pointerUp, wheel: wheel,
      zoom: zoom, fit: fit, focus: focus, view: view, setCam: setCam,
      setSelected: setSelected, setHover: setHover,
      stats: stats, quality: function (k) { DPR = k; renderer.setPixelRatio(DPR); renderer.setSize(W, H, false); },
      debug: function () {
        var c = getCity();
        return { weather: c && c.weather, rainbow: rainbow.visible, rain: rainLines.visible, dpr: DPR };
      },
      dispose: function () { active = false; try { renderer.dispose(); } catch (e) {} }
    };
  };
})();
/* @@ISLAND_3D_END@@ */
