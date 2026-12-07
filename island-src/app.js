/* ══════════════════════════════════════════════════════════════
   🏝️ AI 무인도 문명 관찰기 · 화면(app)
   16×16 아이소메트릭 무인도 · 파도·모래·언덕·연못 · 낮/노을/밤
   · 시민별 개별 AI 두뇌(데모 / 5개 제공사 API)
   ══════════════════════════════════════════════════════════════ */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var STORE_ISLAND = "ai-island-save-v1";
  var STORE_SET = "ai-island-settings-v1";
  var TICK_MS = 1150;

  var PROVIDERS = BRAIN_PROVIDERS;
  var PROVIDER_ORDER = ["gemini", "chatgpt", "claude", "groq", "openrouter"];
  var FALLBACK = {
    gemini: ["gemini-3.5-flash-lite", "gemini-2.5-flash-lite", "gemini-3.8-flash"],
    chatgpt: ["gpt-4o-mini"],
    claude: ["claude-haiku-4-5"],
    groq: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    openrouter: ["meta-llama/llama-3.3-70b-instruct:free", "openrouter/auto"]
  };

  /* ── 상태 ─────────────────────────────────────────────── */
  var city = null;
  var cam = { zoom: 1, baseZoom: 0.9, panX: 0, panY: 0, viewW: 390, viewH: 520, minZoom: 0.3, maxZoom: 3 };
  var tool = null;
  var hoverTile = null;
  var selectedId = null;
  var dispPos = {};   // 시민별 연속 보행기(시각 좌표) — makeWalker 참고
  var animalDisp = {}; // 동물별 부드러운 이동 표시
  var settings = { commonProvider: "gemini", commonKey: "", commonModel: PROVIDERS.gemini.model, commonMode: "api" };
  var islandRng = makeRng((Date.now() ^ 0x51a7e3) >>> 0);
  var apiTurn = 0, liveBusy = false, apiFailShown = false;
  var lastFrame = 0;
  var flash = 0, boltLife = 0, boltPath = null, nextBolt = 5000;
  var particles = { rain: generateRain(), splash: generateSplash() };
  var stars = generateStars();
  var birds = [
    { x: 0.1, y: 0.22, v: 0.010, p: 0 }, { x: 0.55, y: 0.15, v: 0.008, p: 1.6 },
    { x: 0.8, y: 0.3, v: 0.012, p: 3.1 }
  ];
  var clouds = [
    { x: 0.10, y: 0.16, s: 1.2, a: 0.42, v: 0.0035 },
    { x: 0.62, y: 0.10, s: 0.9, a: 0.30, v: 0.0024 },
    { x: 0.38, y: 0.26, s: 0.7, a: 0.20, v: 0.0048 },
    { x: 0.86, y: 0.33, s: 0.55, a: 0.15, v: 0.003 }
  ];
  var skyDrops = [];
  var DPR_TARGET = Math.min(2, window.devicePixelRatio || 1);
  var DPR = DPR_TARGET, DPR_MIN = 1.1;
  var NO_ADAPT = /[?&]hq=1/.test(location.search);
  var fpsAcc = 0, fpsN = 0, lastQualityCheck = 0;
  var lastTickAt = performance.now();
  var miniTimer = 0;
  var logFilter = "all";
  var openBrainId = null;

  var canvas = $("islandCanvas");
  var ctx = canvas.getContext("2d");
  var stage = $("stage");
  var mini = $("miniCanvas");
  var mctx = mini ? mini.getContext("2d") : null;
  var canvas3d = $("island3d");
  var gl3d = null;          /* Three.js 장난감 디오라마 (WebGL 가능할 때만) */
  var use3d = false;        /* 지금 이 프레임을 3D로 그리는가 */
  var mode3dBroken = false; /* WebGL 실패 사유가 있으면 배지에 알린다 */
  var hint3dShown = false;

  /* ══════════════════ 저장/불러오기 ══════════════════ */
  function loadSettings() {
    try {
      var raw = JSON.parse(localStorage.getItem(STORE_SET) || "null");
      if (raw && typeof raw === "object") {
        if (PROVIDERS[raw.commonProvider]) settings.commonProvider = raw.commonProvider;
        settings.commonKey = typeof raw.commonKey === "string" ? raw.commonKey : "";
        settings.commonModel = typeof raw.commonModel === "string" ? raw.commonModel : PROVIDERS[settings.commonProvider].model;
        settings.commonMode = raw.commonMode === "demo" ? "demo" : "api";
      }
    } catch (e) {}
  }
  function saveSettings() {
    try { localStorage.setItem(STORE_SET, JSON.stringify(settings)); } catch (e) {}
  }
  function loadIsland() {
    try {
      var raw = localStorage.getItem(STORE_ISLAND);
      if (!raw) return null;
      return importState(raw);
    } catch (e) { return null; }
  }
  var saveTimer = 0;
  function saveSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = 0;
      try { localStorage.setItem(STORE_ISLAND, exportState(city)); } catch (e) {}
    }, 900);
  }

  /* ══════════════════ 색 도우미 ══════════════════ */
  var AMB = { r: 255, g: 255, b: 255, a: 0 };
  var ambKey = "d";
  var shadeCache = {};
  var hexCache = {};

  function hexToRgb(hex) {
    var hit = hexCache[hex];
    if (hit) return hit;
    var h = String(hex).replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var out = [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
    hexCache[hex] = out;
    return out;
  }
  function shade(hex, amt) {
    var key = hex + "|" + amt + "|" + ambKey;
    var hit = shadeCache[key];
    if (hit) return hit;
    var c = hexToRgb(hex);
    var a = AMB.a;
    var r = Math.max(0, Math.min(255, c[0] + amt));
    var g = Math.max(0, Math.min(255, c[1] + amt));
    var b = Math.max(0, Math.min(255, c[2] + amt));
    if (a > 0) {
      r = r * (1 - a) + AMB.r * a;
      g = g * (1 - a) + AMB.g * a;
      b = b * (1 - a) + AMB.b * a;
    }
    if (Object.keys(shadeCache).length > 6000) shadeCache = {};
    var out = "rgb(" + (r | 0) + "," + (g | 0) + "," + (b | 0) + ")";
    shadeCache[key] = out;
    return out;
  }
  function C(hex) { return shade(hex, 0); }
  function rgba(hex, alpha) {
    var c = hexToRgb(hex);
    return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + alpha + ")";
  }
  function hash01(n) {
    var h = Math.imul(n ^ 0x9e3779b9, 2654435761);
    h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
    return (h >>> 0) / 4294967296;
  }
  function hashStr(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) / 4294967296;
  }
  function lerp(a, b, k) { return a + (b - a) * k; }
  function ellipse(x, y, rx, ry) { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); }
  function roundRect(x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  function diamondPath(cx, cy, hw, hd) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - hd);
    ctx.lineTo(cx + hw, cy);
    ctx.lineTo(cx, cy + hd);
    ctx.lineTo(cx - hw, cy);
    ctx.closePath();
  }
  function shadeHex(hex, amt) {
    var c = hexToRgb(hex);
    var r = Math.max(0, Math.min(255, c[0] + amt));
    var g = Math.max(0, Math.min(255, c[1] + amt));
    var b = Math.max(0, Math.min(255, c[2] + amt));
    return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }
  function toast(msg) {
    var el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); }, 2600);
  }

  /* ══════════════════ 부팅·카메라 ══════════════════ */
  loadSettings();
  var bootParams = new URLSearchParams(location.search);
  city = bootParams.get("fresh") ? null : loadIsland();
  if (!city) city = createIsland({ seed: (Date.now() % 100000), citizens: 6, clock: 7 * 60 + 40 });
  city.citizens.forEach(function (c) { dispPos[c.id] = makeWalker(c); });

  function worldCenter() { return worldOf((GRID - 1) / 2, (GRID - 1) / 2); }

  function resize() {
    var r = stage.getBoundingClientRect();
    cam.viewW = Math.max(220, r.width);
    cam.viewH = Math.max(200, r.height);
    applyCanvasSize();
    computeFit();
    if (!resize._done) { defaultView(); resize._done = true; }
    else clampCamera();
    if (gl3d) gl3d.resize(cam.viewW, cam.viewH);
  }
  function computeFit() {
    var padX = 20, padY = 72;
    var fitW = (cam.viewW - padX * 2) / (GRID * TILE_W);
    var fitH = (cam.viewH - padY) / (GRID * TILE_H + 20);
    cam.baseZoom = Math.max(0.18, Math.min(fitW, fitH));
    cam.minZoom = Math.max(0.16, cam.baseZoom * 0.92);
    cam.maxZoom = Math.max(2.6, cam.baseZoom * 4.2);
  }
  function applyCanvasSize() {
    canvas.width = Math.round(cam.viewW * DPR);
    canvas.height = Math.round(cam.viewH * DPR);
    canvas.style.width = cam.viewW + "px";
    canvas.style.height = cam.viewH + "px";
  }
  function defaultView() {
    var z = clamp(cam.baseZoom * 1.85, 0.60, 1.0);
    cam.zoom = clampZoom(z);
    var w = worldOf(7.5, 7.5);
    cam.panX = -w.x;
    cam.panY = -w.y + 10;
  }
  function clampZoom(z) { return Math.max(cam.minZoom, Math.min(cam.maxZoom, z)); }
  function fitWorld() {
    if (use3d && gl3d) { gl3d.fit(); toast("🧸 섬 전체를 내려다봅니다"); return; }
    computeFit();
    cam.zoom = clampZoom(cam.baseZoom);
    var c = worldCenter();
    cam.panX = -c.x;
    cam.panY = -c.y;
    toast("🏝️ 섬 전체를 내려다봅니다");
  }
  function focusTile(gx, gy, zoom) {
    if (use3d && gl3d) {
      gl3d.focus(gx, gy);
      toast("지도를 옮겼어요 · " + districtAt(city, gx, gy));
      return;
    }
    var w = worldOf(gx, gy);
    cam.zoom = clampZoom(zoom || Math.max(0.95, cam.baseZoom * 1.9));
    cam.panX = -w.x;
    cam.panY = -w.y + 8;
    toast("지도를 옮겼어요 · " + districtAt(city, gx, gy));
  }
  function clampCamera() {
    cam.zoom = clampZoom(cam.zoom);
    var c = worldCenter();
    var limitX = GRID * TILE_W * 0.72;
    var limitY = GRID * TILE_H * 0.85;
    cam.panX = Math.max(-c.x - limitX, Math.min(-c.x + limitX, cam.panX));
    cam.panY = Math.max(-c.y - limitY, Math.min(-c.y + limitY, cam.panY));
  }
  if (window.ResizeObserver) new ResizeObserver(resize).observe(stage);
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", function () { setTimeout(resize, 250); });

  /* ══════════════════ 3D 장난감 디오라마 ══════════════════ */
  function initView3D() {
    var forced2d = /[?&]mode=2d/.test(location.search);
    if (!window.Island3D || !canvas3d) {
      mode3dBroken = true;
      setViewMode("2d", true);
      return;
    }
    try {
      gl3d = window.Island3D({
        canvas: canvas3d,
        labelHost: $("labels3d"),
        getCity: function () { return city; },
        getDisp: function () { return dispPos; },
        onTap: function (x, y) { handleTap(x, y); },
        onHover: function (tile) { hoverTile = tile; },
        onFail: function (reason) {
          mode3dBroken = true;
          console.warn("[island] 3D 렌더러 중단:", reason);
          if (use3d) { setViewMode("2d", true); toast("🧊 3D를 그리지 못해 2.5D로 이어갑니다"); }
        }
      });
    } catch (e) {
      gl3d = null; mode3dBroken = true;
      console.warn("[island] 3D 생성 실패:", e && e.message);
    }
    if (!gl3d || !gl3d.ok) {
      gl3d = null; mode3dBroken = true;
      setViewMode("2d", true);
      return;
    }
    setViewMode(forced2d ? "2d" : "3d", true);
  }

  function setViewMode(mode, silent) {
    var want = mode === "3d" && !!gl3d;
    use3d = want;
    stage.classList.toggle("mode3d", use3d);
    syncCamUi();
    var badge = $("viewBadge");
    if (badge) {
      badge.classList.toggle("fallback", !use3d);
      badge.classList.toggle("off", !gl3d);
      badge.textContent = use3d ? "🧊 3D" : (gl3d ? "🖼 2D" : "🖼 2D · 크롬 권장");
      badge.title = use3d ? "2.5D로 전환" : (gl3d ? "3D 장난감 디오라마로 전환" : "이 브라우저는 WebGL을 막고 있어 2.5D로 그립니다");
    }
    if (gl3d) gl3d.resize(cam.viewW, cam.viewH);
    if (!use3d) {
      /* 3D에서 2D로 돌아오면 섬 전체가 보이게 */
      computeFit();
      var wc = worldCenter();
      cam.zoom = clampZoom(cam.baseZoom);
      cam.panX = -wc.x;
      cam.panY = -wc.y;
    }
    if (use3d) {
      if (gl3d.stats) {
        var st = gl3d.stats();
        if (!silent) console.log("[island] 3D 모드 · " + st.glVersion + " · 카메라 " + st.radius.toFixed(1));
      }
      if (!silent && !hint3dShown) {
        hint3dShown = true;
        toast("🧸 3D 디오라마 · 좌우로 돌리고, 위아래로 밀면 앞뒤 이동! 핀치로 확대");
      }
    }
  }

  /* 3D 카메라 모드 버튼: 🧭 앞뒤 이동(기본) ↔ 📐 각도(낮게/보통/위에서) */
  var TILT_LABELS = ["낮게", "보통", "위에서"];
  function syncCamUi() {
    var btn = $("btnCamMode"), pre = $("camPresets");
    if (!btn) return;
    var can = !!(use3d && gl3d && gl3d.setDragMode);
    if (btn.__can !== can) { btn.__can = can; btn.hidden = !can; }
    if (!can) { if (pre && !pre.hidden) pre.hidden = true; return; }
    var tilt = (gl3d.getDragMode ? gl3d.getDragMode() : "pan") === "tilt";
    var label = tilt ? "📐 각도" : "🧭 앞뒤";
    if (btn.__label !== label) {
      btn.__label = label; btn.textContent = label;
      btn.classList.toggle("tilt", tilt);
      btn.title = tilt ? "지금은 위아래 드래그 = 시점 각도 · 눌러서 앞뒤 이동으로" : "지금은 위아래 드래그 = 앞뒤 이동 · 눌러서 각도 조절로";
    }
    if (pre) {
      if (pre.hidden !== !tilt) pre.hidden = !tilt;
      if (tilt) {
        var st = gl3d.stats ? gl3d.stats() : null;
        var best = 1, bd = 9;
        var steps = [0.30, 0.72, 1.15];
        if (st) for (var i = 0; i < steps.length; i++) { var d = Math.abs(st.phi - steps[i]); if (d < bd) { bd = d; best = i; } }
        pre.querySelectorAll("button").forEach(function (b) {
          b.classList.toggle("on", (+b.getAttribute("data-phi-step")) === best);
        });
      }
    }
  }

  function toggleViewMode() {
    if (!gl3d) {
      toast("이 브라우저는 3D(WebGL)를 막고 있어요 · 크롬에서 열면 장난감 3D로 보입니다");
      return;
    }
    setViewMode(use3d ? "2d" : "3d");
  }

  /* ══════════════════ 입자 ══════════════════ */
  function generateRain() {
    var a = [];
    for (var i = 0; i < 180; i++) a.push({ x: Math.random(), y: Math.random(), l: 0.5 + Math.random(), v: 0.9 + Math.random() * 0.7 });
    return a;
  }
  function generateSplash() {
    var a = [];
    for (var i = 0; i < 26; i++) a.push({ x: Math.random(), y: 0.38 + Math.random() * 0.6, life: Math.random() });
    return a;
  }
  function generateStars() {
    var a = [];
    for (var i = 0; i < 110; i++) a.push({ x: Math.random(), y: Math.random() * 0.46, r: 0.5 + Math.random() * 1.2, p: Math.random() * 6 });
    return a;
  }

  /* ══════════════════ 하늘 팔레트 ══════════════════ */
  var SKY_KEYS = [
    { m: 0,    top: [5, 12, 26],   mid: [9, 24, 40],   hor: [22, 48, 66],   amb: [14, 30, 52],   a: 0.58, far: [12, 32, 44] },
    { m: 300,  top: [5, 12, 26],   mid: [9, 24, 40],   hor: [22, 48, 66],   amb: [14, 30, 52],   a: 0.58, far: [12, 32, 44] },
    { m: 385,  top: [52, 76, 130], mid: [188, 148, 160], hor: [255, 206, 152], amb: [255, 166, 140], a: 0.28, far: [96, 120, 120] },
    { m: 470,  top: [40, 132, 200], mid: [120, 198, 236], hor: [220, 246, 255], amb: [255, 253, 240], a: 0.02, far: [120, 190, 180] },
    { m: 960,  top: [38, 140, 208], mid: [126, 200, 238], hor: [224, 246, 255], amb: [255, 250, 236], a: 0.02, far: [118, 192, 182] },
    { m: 1075, top: [42, 54, 104],  mid: [230, 106, 74],  hor: [255, 154, 62],  amb: [255, 118, 52], a: 0.26, far: [110, 86, 82] },
    { m: 1160, top: [18, 26, 58],   mid: [70, 60, 100],   hor: [140, 88, 88],  amb: [98, 72, 88],   a: 0.42, far: [46, 52, 68] },
    { m: 1230, top: [5, 12, 26],    mid: [9, 24, 40],     hor: [22, 48, 66],   amb: [14, 30, 52],   a: 0.58, far: [12, 32, 44] },
    { m: 1440, top: [5, 12, 26],    mid: [9, 24, 40],     hor: [22, 48, 66],   amb: [14, 30, 52],   a: 0.58, far: [12, 32, 44] }
  ];
  function mixRgb(a, b, k) {
    return [Math.round(lerp(a[0], b[0], k)), Math.round(lerp(a[1], b[1], k)), Math.round(lerp(a[2], b[2], k))];
  }
  function skyPalette(clock) {
    var c = normalizeClock(clock);
    var i = 0;
    while (i < SKY_KEYS.length - 2 && SKY_KEYS[i + 1].m <= c) i++;
    var a = SKY_KEYS[i], b = SKY_KEYS[i + 1];
    var k = (c - a.m) / Math.max(1, b.m - a.m);
    var pal = {
      top: mixRgb(a.top, b.top, k), mid: mixRgb(a.mid, b.mid, k), hor: mixRgb(a.hor, b.hor, k),
      far: mixRgb(a.far, b.far, k), amb: mixRgb(a.amb, b.amb, k), alpha: lerp(a.a, b.a, k)
    };
    if (city.weather !== "clear" && city.weather !== "rainbow") {
      var sunUp = Math.max(0, Math.sin(Math.PI * clamp((c - 330) / 830, 0, 1)));
      var w = 0.2 + sunUp * 0.5;
      var tint = city.weather === "typhoon" ? [54, 72, 88] : [90, 110, 124];
      pal.top = mixRgb(pal.top, tint, w);
      pal.mid = mixRgb(pal.mid, tint, w * 0.95);
      pal.hor = mixRgb(pal.hor, tint, w * 0.8);
      pal.far = mixRgb(pal.far, tint, w * 0.7);
      pal.amb = mixRgb(pal.amb, [96, 116, 130], 0.55);
      pal.alpha = Math.max(pal.alpha, 0.12);
    }
    return pal;
  }
  function rgbStr(c) { return "rgb(" + c[0] + "," + c[1] + "," + c[2] + ")"; }

  /* ══════════════════ 하늘 ══════════════════ */
  function drawSky(t, sun, pal) {
    var w = cam.viewW, h = cam.viewH;
    var g = ctx.createLinearGradient(0, 0, 0, h * 0.72);
    g.addColorStop(0, rgbStr(pal.top));
    g.addColorStop(0.5, rgbStr(pal.mid));
    g.addColorStop(0.84, rgbStr(pal.hor));
    g.addColorStop(1, rgbStr(mixRgb(pal.hor, pal.mid, 0.3)));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h * 0.76);

    var nightness = clamp((0.16 - sun.elevation) / 0.3, 0, 1);
    if (nightness > 0.05) {
      stars.forEach(function (s) {
        var a = (0.25 + 0.6 * (0.5 + 0.5 * Math.sin(t * 1.7 + s.p))) * nightness;
        ctx.fillStyle = "rgba(255,255,255," + a.toFixed(3) + ")";
        ctx.beginPath(); ctx.arc(s.x * w, s.y * h, s.r, 0, 7); ctx.fill();
      });
    }
    if (sun.elevation > 0.02) {
      var sx = w * (0.5 + sun.azimuth * 0.38);
      var sy = h * (0.36 - sun.elevation * 0.28);
      var warm = clamp(1 - sun.elevation * 1.5, 0, 1);
      var col = warm > 0.4 ? "255,150,90" : "255,246,200";
      var rad = 95 - sun.elevation * 20;
      var sg = ctx.createRadialGradient(sx, sy, 2, sx, sy, rad);
      sg.addColorStop(0, "rgba(" + col + ",.85)");
      sg.addColorStop(0.35, "rgba(" + col + ",.28)");
      sg.addColorStop(1, "rgba(" + col + ",0)");
      ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, rad, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,250,225,.95)";
      ctx.beginPath(); ctx.arc(sx, sy, 12 + sun.elevation * 3, 0, 7); ctx.fill();
    }
    if (nightness > 0.2) {
      var mx = w * 0.78, my = h * 0.14;
      var mg = ctx.createRadialGradient(mx, my, 2, mx, my, 64);
      mg.addColorStop(0, "rgba(232,244,255,.5)");
      mg.addColorStop(1, "rgba(232,244,255,0)");
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(mx, my, 64, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(250,249,232," + (0.9 * nightness).toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(mx, my, 15, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(205,208,220," + (0.5 * nightness).toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(mx - 5, my - 4, 3, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(mx + 5, my + 4, 2.2, 0, 7); ctx.fill();
    }
    if (city.weather !== "clear" || nightness < 0.7) {
      var cloudTint = city.weather === "typhoon" ? [96, 112, 128] : city.weather === "rain" ? [176, 192, 208] : (nightness > 0.4 ? [118, 138, 172] : [255, 255, 255]);
      clouds.forEach(function (c) {
        var cx = ((c.x + t * c.v) % 1.3 - 0.15) * w;
        var cy = c.y * h;
        drawCloud(cx, cy, c.s * Math.min(1.25, w / 400), c.a * (city.weather === "rain" || city.weather === "typhoon" ? 1.25 : 1) * (1 - nightness * 0.35), cloudTint);
      });
    }
    if (nightness < 0.5 && city.weather !== "typhoon") {
      birds.forEach(function (b) {
        var bx = ((b.x + t * b.v) % 1.2 - 0.1) * w;
        var by = (b.y + Math.sin(t * 0.4 + b.p) * 0.02) * h;
        ctx.strokeStyle = "rgba(40,60,70," + (0.3 * (1 - nightness)).toFixed(2) + ")";
        ctx.lineWidth = 1.2;
        var flap = Math.sin(t * 6 + b.p) * 2;
        ctx.beginPath();
        ctx.moveTo(bx - 5, by - 1 + flap);
        ctx.quadraticCurveTo(bx - 2, by - 2, bx, by);
        ctx.quadraticCurveTo(bx + 2, by - 2, bx + 5, by - 1 + flap);
        ctx.stroke();
      });
    }
    if (city.weather === "rainbow") drawRainbow(t, w, h);
    drawDistantIslands(pal, nightness, t);
  }

  function drawCloud(x, y, s, a, tint) {
    ctx.fillStyle = "rgba(" + tint[0] + "," + tint[1] + "," + tint[2] + "," + a.toFixed(2) + ")";
    ellipse(x, y, 32 * s, 13 * s);
    ellipse(x - 22 * s, y + 3 * s, 19 * s, 10 * s);
    ellipse(x + 22 * s, y + 4 * s, 17 * s, 9 * s);
    ellipse(x + 4 * s, y - 9 * s, 17 * s, 11 * s);
    ctx.fillStyle = "rgba(255,255,255," + (a * 0.3).toFixed(2) + ")";
    ellipse(x - 6 * s, y - 8 * s, 14 * s, 6 * s);
  }

  function drawRainbow(t, w, h) {
    ctx.save();
    var cx = w * 0.5, cy = h * 0.62, r = Math.min(w, h) * 0.62;
    var cols = ["rgba(255,90,90,.22)", "rgba(255,180,80,.22)", "rgba(255,240,120,.22)",
                "rgba(110,230,140,.22)", "rgba(90,180,255,.22)", "rgba(160,120,255,.22)"];
    ctx.lineWidth = 7;
    cols.forEach(function (c, i) {
      ctx.strokeStyle = c;
      ctx.beginPath();
      ctx.arc(cx, cy, r - i * 7, Math.PI * 1.05, Math.PI * 1.95);
      ctx.stroke();
    });
    ctx.restore();
  }

  function drawDistantIslands(pal, nightness, t) {
    var w = cam.viewW, h = cam.viewH;
    var hz = h * 0.46;
    var col = "rgba(" + Math.max(0, pal.far[0] - 6) + "," + Math.max(0, pal.far[1] - 2) + "," + Math.max(0, pal.far[2]) + ",.85)";
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(0, hz + 14);
    ctx.bezierCurveTo(w * 0.1, hz + 2, w * 0.2, hz + 16, w * 0.32, hz + 12);
    ctx.lineTo(w * 0.32, hz + 26);
    ctx.lineTo(0, hz + 26);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(w * 0.78, hz + 18);
    ctx.bezierCurveTo(w * 0.85, hz + 4, w * 0.95, hz + 10, w, hz + 16);
    ctx.lineTo(w, hz + 28); ctx.lineTo(w * 0.78, hz + 28);
    ctx.closePath();
    ctx.fill();
    /* 아주 먼 섬의 야자수 실루엣 */
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.4;
    [[w * 0.16, hz + 10], [w * 0.2, hz + 12], [w * 0.9, hz + 12]].forEach(function (p) {
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] - 1, p[1] - 9); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p[0] - 1, p[1] - 9); ctx.quadraticCurveTo(p[0] - 6, p[1] - 12, p[0] - 9, p[1] - 10); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p[0] - 1, p[1] - 9); ctx.quadraticCurveTo(p[0] + 5, p[1] - 13, p[0] + 8, p[1] - 9); ctx.stroke();
    });
  }

  /* ══════════════════ 바다 (섬 바깥) ══════════════════ */
  function drawOcean(t, sun, pal) {
    var w = cam.viewW, h = cam.viewH;
    var nightness = clamp((0.18 - sun.elevation) / 0.35, 0, 1);
    var top = mixRgb(pal.hor, [40, 150, 190], 0.55);
    var mid = nightness > 0.45 ? [18, 62, 88] : [30, 132, 166];
    var deep = nightness > 0.45 ? [8, 30, 52] : [10, 82, 120];
    var g = ctx.createLinearGradient(0, h * 0.38, 0, h);
    g.addColorStop(0, rgbStr(top));
    g.addColorStop(0.45, rgbStr(mid));
    g.addColorStop(1, rgbStr(deep));
    ctx.fillStyle = g;
    ctx.fillRect(0, h * 0.38, w, h * 0.62);

    /* 수평선 */
    ctx.strokeStyle = "rgba(255,255,255,.28)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, h * 0.395); ctx.lineTo(w, h * 0.395); ctx.stroke();

    /* 잔물결 — 멀수록 촘촘하고 가깝수록 길게 */
    for (var i = 0; i < 26; i++) {
      var yy = h * (0.42 + i * 0.023);
      var a = 0.05 + (i / 26) * 0.12;
      ctx.strokeStyle = "rgba(255,255,255," + a.toFixed(3) + ")";
      ctx.lineWidth = 1 + (i / 26) * 0.8;
      var off = Math.sin(t * 0.7 + i * 1.3) * 14;
      ctx.beginPath();
      for (var x = -20; x < w + 20; x += 44) {
        var yy2 = yy + Math.sin((x + off) * 0.035 + i) * 2.2;
        if (x === -20) ctx.moveTo(x, yy2);
        else ctx.lineTo(x, yy2);
      }
      ctx.stroke();
    }
    /* 햇빛/달빛 물길 */
    if (sun.elevation > 0.05 || nightness > 0.3) {
      var col = nightness > 0.3 ? "220,235,255" : "255,244,200";
      var cx = w * (0.5 + sun.azimuth * 0.3);
      for (var k = 0; k < 22; k++) {
        var ry = h * (0.42 + k * 0.026);
        var spread = 8 + k * 3.4;
        var alpha = (nightness > 0.3 ? 0.16 : 0.12) * (1 - k / 26);
        ctx.fillStyle = "rgba(" + col + "," + alpha.toFixed(3) + ")";
        ctx.fillRect(cx - spread + Math.sin(t * 1.5 + k) * 5, ry, spread * 1.7, 1.4);
      }
    }
    /* 반짝임 */
    for (var s = 0; s < 16; s++) {
      var sx = hash01(s * 37) * w;
      var sy = h * (0.42 + hash01(s * 91) * 0.5);
      var tw = 0.5 + 0.5 * Math.sin(t * 2.2 + s * 2.1);
      ctx.fillStyle = "rgba(255,255,240," + (0.20 * tw).toFixed(3) + ")";
      ctx.beginPath(); ctx.arc(sx, sy, 1.1, 0, 7); ctx.fill();
    }
  }

  /* ══════════════════ 지형 ══════════════════ */
  var SAND = ["#e4d1a2", "#ddc896", "#e9d7aa"];
  var GRASS = ["#6fae62", "#68a75c", "#79b96b", "#63a158"];
  var MEADOW = ["#7cbd68", "#86c571", "#73b45f"];
  var HILL = ["#86b96a", "#7fb263", "#8fc274"];
  var ROCKC = ["#9a9c93", "#8f928a", "#a5a79d"];

  function drawGround(t, sun) {
    /* 섬 아래 물그림자 */
    var c = worldOf(GRID / 2, GRID / 2);
    ctx.save();
    ctx.translate(c.x, c.y + 26);
    ctx.scale(1, 0.5);
    var sg = ctx.createRadialGradient(0, 0, 10, 0, 0, GRID * TILE_W * 0.62);
    sg.addColorStop(0, "rgba(4,28,40,.42)");
    sg.addColorStop(0.7, "rgba(4,28,40,.18)");
    sg.addColorStop(1, "rgba(4,28,40,0)");
    ctx.fillStyle = sg;
    ctx.beginPath(); ctx.arc(0, 0, GRID * TILE_W * 0.62, 0, 7); ctx.fill();
    ctx.restore();

    var margin = 100;
    var total = (GRID - 1) * 2;
    for (var sum = 0; sum <= total; sum++) {
      for (var gx = 0; gx < GRID; gx++) {
        var gy = sum - gx;
        if (gy < 0 || gy >= GRID) continue;
        var w = worldOf(gx, gy);
        var s = projectWorld(w.x, w.y, cam);
        if (s.x < -margin || s.x > cam.viewW + margin || s.y < -margin || s.y > cam.viewH + margin * 1.6) continue;
        drawTile(gx, gy, w, t, sun);
      }
    }
  }

  function drawTile(gx, gy, w, t, sun) {
    var hw = TILE_W / 2, hd = TILE_H / 2;
    var terr = terrainAt(city, gx, gy);
    var h = hash01(gx * 73 + gy * 191 + 7);
    var nightness = clamp((0.18 - sun.elevation) / 0.35, 0, 1);

    if (terr === "~" || terr === "w" || terr === "o") {
      drawWaterTile(gx, gy, w, t, sun, h, terr);
      return;
    }
    var palette = terr === "s" ? SAND : terr === "," ? MEADOW : terr === "h" ? HILL : terr === "r" ? ROCKC : GRASS;
    var col = palette[Math.floor(h * palette.length) % palette.length];
    diamondPath(w.x, w.y, hw - 0.2, hd - 0.2);
    ctx.fillStyle = C(shadeHex(col, (gx + gy) % 2 ? 4 : -2));
    ctx.fill();
    ctx.strokeStyle = "rgba(20,60,40,.08)";
    ctx.lineWidth = 0.7;
    ctx.stroke();

    if (cam.zoom > 0.7) drawGroundDetail(gx, gy, w, h, terr);

    /* v5: 무리 영토 색 */
    var zone = tileTribe(city, gx, gy);
    if (zone) {
      diamondPath(w.x, w.y, hw - 1, hd - 1);
      ctx.fillStyle = rgba(zone.color, 0.16);
      ctx.fill();
      ctx.strokeStyle = rgba(zone.color, 0.45);
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
    /* v5: 밭 고랑·작물 */
    var fm = farmAt(city, gx, gy);
    if (fm) drawFarmTile(w, fm);

    if (terr === "h") {
      /* 언덕 — 살짝 솟은 판 */
      diamondPath(w.x, w.y - 3, hw * 0.78, hd * 0.74);
      ctx.fillStyle = C(shadeHex(col, 14));
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,.12)";
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
    if (terr === "r" && h > 0.55) {
      ctx.fillStyle = "rgba(70,72,66,.22)";
      for (var i = 0; i < 2; i++) {
        var a = hash01(gx * 31 + gy * 17 + i * 9);
        ctx.beginPath();
        ctx.ellipse(w.x + (a - 0.5) * 26, w.y + (hash01(i * 7 + gx) - 0.5) * 10, 2.6, 1.4, a, 0, 7);
        ctx.fill();
      }
    }
    /* 물가 모래 젖은 자리 + 거품 */
    var nearWater = false, edges = [];
    if (isWater(city, gx, gy - 1)) { nearWater = true; edges.push([w.x - hw, w.y, w.x, w.y - hd]); }
    if (isWater(city, gx + 1, gy)) { nearWater = true; edges.push([w.x + hw, w.y, w.x, w.y + hd]); }
    if (isWater(city, gx - 1, gy)) { nearWater = true; edges.push([w.x - hw, w.y, w.x, w.y - hd]); }
    if (isWater(city, gx, gy + 1)) { nearWater = true; edges.push([w.x, w.y + hd, w.x - hw, w.y]); }
    if (nearWater && terr === "s") {
      ctx.strokeStyle = "rgba(150,120,80,.20)";
      ctx.lineWidth = 3.4;
      edges.forEach(function (e) {
        ctx.beginPath(); ctx.moveTo(e[0], e[1]); ctx.lineTo(e[2], e[3]); ctx.stroke();
      });
    }
    if (nearWater) {
      ctx.save();
      ctx.globalAlpha = 0.55 + 0.2 * Math.sin(t * 2 + gx + gy);
      ctx.strokeStyle = "rgba(255,255,255,.85)";
      ctx.lineWidth = 1.8;
      edges.forEach(function (e) {
        ctx.beginPath(); ctx.moveTo(e[0], e[1]); ctx.lineTo(e[2], e[3]); ctx.stroke();
      });
      ctx.restore();
    }
    if (nightness > 0.2) {
      ctx.fillStyle = "rgba(10,24,42," + (nightness * 0.22).toFixed(3) + ")";
      diamondPath(w.x, w.y, hw - 0.2, hd - 0.2); ctx.fill();
    }
  }

  function drawGroundDetail(gx, gy, w, h, terr) {
    var n = terr === "," ? 4 : terr === "h" ? 3 : terr === "r" ? 2 : 2;
    for (var k = 0; k < n; k++) {
      var a = hash01(gx * 11 + gy * 29 + k * 5);
      var b = hash01(gx * 17 + gy * 13 + k * 7);
      var px = w.x + (a - 0.5) * 30, py = w.y + (b - 0.5) * 15;
      if (terr === "s") {
        ctx.fillStyle = "rgba(160,132,90,.30)";
        ctx.beginPath(); ctx.arc(px, py, 0.8, 0, 7); ctx.fill();
      } else if (terr === "r") {
        ctx.fillStyle = "rgba(60,64,58,.30)";
        ctx.beginPath(); ctx.ellipse(px, py, 1.6, 0.9, a * 3, 0, 7); ctx.fill();
      } else if (terr === "h") {
        ctx.strokeStyle = "rgba(30,90,50,.34)";
        ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - 1, py - 2.4); ctx.stroke();
      } else {
        ctx.strokeStyle = "rgba(30,96,56,.40)";
        ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - 1.1, py - 2.6); ctx.stroke();
        if (terr === "," && h > 0.55) {
          ctx.fillStyle = h > 0.8 ? C("#ffe066") : C("#ff9ecb");
          ctx.beginPath(); ctx.arc(px - 1.1, py - 3.2, 1.2, 0, 7); ctx.fill();
        }
      }
    }
  }

  function drawWaterTile(gx, gy, w, t, sun, h, terr) {
    var hw = TILE_W / 2, hd = TILE_H / 2;
    var nightness = clamp((0.2 - sun.elevation) / 0.4, 0, 1);
    var base;
    if (terr === "o") base = nightness > 0.35 ? "#1d5a58" : "#4fb9a8";
    else if (terr === "w") base = nightness > 0.35 ? "#1d5c78" : "#4fc3d7";
    else base = nightness > 0.35 ? "#123c5c" : "#2b8db8";
    diamondPath(w.x, w.y, hw + 1.4, hd + 1.4);
    ctx.fillStyle = C(base);
    ctx.fill();

    ctx.strokeStyle = "rgba(255,255,255," + (0.18 + 0.12 * Math.sin(t * 1.4 + h * 4)).toFixed(2) + ")";
    ctx.lineWidth = 1;
    for (var i = 0; i < 2; i++) {
      var ph = t * 1.25 + i * 1.9 + h * 5;
      var yy = w.y - 6 + i * 9 + Math.sin(ph) * 1.8;
      ctx.beginPath();
      ctx.moveTo(w.x - 15 + Math.sin(ph) * 3, yy);
      ctx.quadraticCurveTo(w.x, yy - 2.4, w.x + 15, yy);
      ctx.stroke();
    }
    if (sun.elevation > 0.18) {
      var sp = 0.5 + 0.5 * Math.sin(t * 2.1 + h * 12);
      ctx.fillStyle = "rgba(255,255,245," + (0.5 * sp).toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(w.x + Math.sin(h * 9) * 10, w.y + Math.cos(h * 7) * 4, 1.2, 0, 7); ctx.fill();
    }
    if (terr === "o") {
      /* 연못 — 수련잎과 갈대 */
      if (h > 0.45) {
        ctx.fillStyle = "rgba(70,140,80,.75)";
        ctx.beginPath(); ctx.ellipse(w.x - 5, w.y - 1, 4.4, 2.4, 0.3, 0, 7); ctx.fill();
        ctx.fillStyle = "rgba(255,180,210,.7)";
        ctx.beginPath(); ctx.arc(w.x - 5, w.y - 3, 1.1, 0, 7); ctx.fill();
      }
      if (h > 0.8) {
        ctx.strokeStyle = "rgba(120,180,110,.8)"; ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.moveTo(w.x + 6, w.y + 2); ctx.lineTo(w.x + 5, w.y - 8); ctx.stroke();
      }
    }
    /* 달빛 반사 */
    if (nightness > 0.25) {
      ctx.fillStyle = "rgba(225,240,255," + (0.30 * nightness).toFixed(2) + ")";
      ctx.fillRect(w.x - 10, w.y - 1 + Math.sin(t * 1.2 + h * 6) * 2, 20, 1.5);
    }
  }

  /* ══════════════════ 그림자 ══════════════════ */
  function drawShadow(cx, cy, rx, ry, sun, alpha, height) {
    alpha = alpha == null ? 0.22 : alpha;
    ctx.fillStyle = "rgba(8,20,30," + (alpha * 0.5).toFixed(3) + ")";
    ellipse(cx, cy + 0.6, rx * 0.95, ry * 0.9);
    if (sun.elevation <= 0.06) return;
    var len = sun.shadowLen * (0.5 + Math.min(1.25, (height || 20) / 48));
    var dx = sun.shadowDir * len * rx * 0.55;
    var dy = len * ry * 0.5;
    ctx.save();
    ctx.translate(cx + dx, cy + dy);
    ctx.rotate(sun.shadowDir * 0.10);
    ctx.scale(1 + len * 0.28, 0.66);
    ctx.fillStyle = "rgba(10,22,32," + (alpha * 0.42).toFixed(3) + ")";
    ellipse(0, 0, rx, rx * 0.92);
    ctx.fillStyle = "rgba(10,22,32," + (alpha * 0.52).toFixed(3) + ")";
    ellipse(-rx * 0.08, 0, rx * 0.7, rx * 0.68);
    ctx.restore();
  }

  /* ══════════════════ 자연물 ══════════════════ */
  function drawNature(n, t, sun) {
    var w = worldOf(n.gx, n.gy);
    var cx = w.x, cy = w.y;
    var v = hashStr(n.id);
    var ready = n.ready;
    ctx.save();
    if (!ready) ctx.globalAlpha = 0.55;
    if (n.kind === "palm") drawPalm(cx, cy, v, t, sun);
    else if (n.kind === "boulder") drawBoulder(cx, cy, v, sun);
    else if (n.kind === "vinebush") drawBush(cx, cy, v, t, "#3f9c5a", 9, sun);
    else if (n.kind === "berrybush") drawBush(cx, cy, v, t, "#4fae67", 10, sun, true);
    else if (n.kind === "reeds") drawReeds(cx, cy, v, t);
    ctx.restore();
  }

  function drawPalm(cx, cy, v, t, sun) {
    var sway = Math.sin(t * 1.1 + v * 6) * 1.6;
    drawShadow(cx + 1, cy + 1, 10, 4, sun, 0.2, 40);
    ctx.strokeStyle = C("#8a5f3c");
    ctx.lineWidth = 3.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.quadraticCurveTo(cx - 3 + sway * 0.4, cy - 20, cx + 6 + sway, cy - 36);
    ctx.stroke();
    ctx.strokeStyle = C("#a5713f");
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx + 1.4, cy - 2);
    ctx.quadraticCurveTo(cx - 1.6 + sway * 0.4, cy - 20, cx + 7.4 + sway, cy - 34);
    ctx.stroke();
    var top = { x: cx + 6 + sway, y: cy - 36 };
    for (var i = 0; i < 7; i++) {
      var ang = -Math.PI * 0.95 + i * (Math.PI * 1.9 / 6);
      var len = 15 + (i % 3) * 3;
      ctx.strokeStyle = C(i % 2 ? "#3f9c5a" : "#4fae67");
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(top.x, top.y);
      ctx.quadraticCurveTo(top.x + Math.cos(ang) * len * 0.6, top.y + Math.sin(ang) * len * 0.55 - 3,
                           top.x + Math.cos(ang) * len, top.y + Math.sin(ang) * len * 0.75 + 3);
      ctx.stroke();
    }
    ctx.fillStyle = C("#7a5230");
    ctx.beginPath(); ctx.arc(top.x - 2, top.y + 3, 2.2, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(top.x + 3, top.y + 4, 1.8, 0, 7); ctx.fill();
  }

  function drawBoulder(cx, cy, v, sun) {
    drawShadow(cx + 1, cy + 1, 9, 4, sun, 0.24, 12);
    var s = 0.8 + v * 0.45;
    ctx.fillStyle = C("#7f837a");
    ctx.beginPath(); ctx.ellipse(cx, cy - 4 * s, 9 * s, 7 * s, 0, 0, 7); ctx.fill();
    ctx.fillStyle = C("#a2a69b");
    ctx.beginPath(); ctx.ellipse(cx - 2, cy - 7 * s, 6.4 * s, 4.6 * s, 0, 0, 7); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.28)";
    ctx.beginPath(); ctx.ellipse(cx - 3.4, cy - 8.4 * s, 2.6 * s, 1.4 * s, 0, 0, 7); ctx.fill();
    ctx.fillStyle = C("#5d6259");
    ctx.beginPath(); ctx.ellipse(cx + 5 * s, cy - 2 * s, 3.2 * s, 2.4 * s, 0, 0, 7); ctx.fill();
  }

  function drawBush(cx, cy, v, t, leaf, size, sun, berries) {
    drawShadow(cx + 1, cy + 1, size * 0.9, size * 0.4, sun, 0.18, 12);
    var sway = Math.sin(t * 1.8 + v * 5) * 0.7;
    ctx.fillStyle = C(shadeHex(leaf, -22));
    ellipse(cx + sway + 1, cy - 5, size, size * 0.62);
    ctx.fillStyle = C(leaf);
    ellipse(cx + sway, cy - 7, size * 0.95, size * 0.6);
    ctx.fillStyle = C(shadeHex(leaf, 18));
    ellipse(cx + sway - 2.4, cy - 8.8, size * 0.55, size * 0.32);
    if (berries) {
      ctx.fillStyle = C("#ff6b6b");
      for (var i = 0; i < 3; i++) {
        var a = hash01(i * 17 + Math.floor(v * 99));
        ctx.beginPath(); ctx.arc(cx + sway - 4 + a * 9, cy - 8 + a * 4, 1.3, 0, 7); ctx.fill();
      }
    }
    ctx.strokeStyle = "rgba(40,110,60,.6)"; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(cx - 2, cy - 2); ctx.quadraticCurveTo(cx - 8, cy - 4, cx - 11, cy - 10); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + 2, cy - 2); ctx.quadraticCurveTo(cx + 9, cy - 3, cx + 12, cy - 9); ctx.stroke();
  }

  function drawReeds(cx, cy, v, t) {
    ctx.strokeStyle = C("#7fae5c");
    ctx.lineWidth = 1.2;
    for (var i = 0; i < 4; i++) {
      var a = hash01(i * 13 + Math.floor(v * 77));
      var bx = cx + (a - 0.5) * 12;
      var sway = Math.sin(t * 2 + i) * 1.4;
      ctx.beginPath();
      ctx.moveTo(bx, cy + 2);
      ctx.quadraticCurveTo(bx + sway, cy - 6, bx + sway * 1.8, cy - 13 - a * 5);
      ctx.stroke();
    }
    ctx.fillStyle = C("#c9a36a");
    ctx.beginPath(); ctx.ellipse(cx + 3, cy - 12, 1.4, 3, 0.1, 0, 7); ctx.fill();
  }

  /* ══════════════════ 건축물 ══════════════════ */
  function drawStructure(s, t, sun) {
    var w = worldOf(s.gx, s.gy);
    var cx = w.x, cy = w.y;
    var v = hashStr(s.id);
    if (s.kind === "campfire") drawCampfire(cx, cy, s, t, sun);
    else if (s.kind === "hearth") drawHearth(cx, cy, s, t, sun);
    else if (s.kind === "hut") drawHut(cx, cy, s, t, sun, false);
    else if (s.kind === "cabin") drawHut(cx, cy, s, t, sun, true);
    else if (s.kind === "house") drawHouse(cx, cy, s, t, sun);
    else if (s.kind === "monument") drawMonument(cx, cy, s, t, sun);
    else if (s.kind === "raft") drawRaft(cx, cy, s, t, sun);
    else if (s.kind === "statue") drawStatue(cx, cy, s, t, sun);
    else if (s.kind === "hoop") drawHoop(cx, cy, s, t, sun);
    else if (s.kind === "dock") drawDock(cx, cy, s, t, sun);
  }

  /* ── v5: 제각각 집·조형물 2.5D ─────────────────────── */
  function drawHouse(cx, cy, s, t, sun) {
    var st = (typeof HOUSE_STYLES !== "undefined" && HOUSE_STYLES[s.style]) ? HOUSE_STYLES[s.style] : HOUSE_STYLES.leaf;
    var W = 18, H = 12, bodyH = st.id === "tower" ? 30 : 19;
    drawShadow(cx + 1, cy + 2, W, H * 0.6, sun, 0.28, 36);
    ctx.fillStyle = "rgba(0,0,0,.13)";
    diamondPath(cx, cy + 1.5, W, H * 0.55); ctx.fill();
    if (st.id === "tent") {
      ctx.fillStyle = C(st.roof);
      ctx.beginPath(); ctx.moveTo(cx, cy - 32); ctx.lineTo(cx + W + 3, cy); ctx.lineTo(cx, cy + 5); ctx.lineTo(cx - W - 3, cy); ctx.closePath(); ctx.fill();
      ctx.fillStyle = C(st.wall);
      ctx.beginPath(); ctx.moveTo(cx, cy - 32); ctx.lineTo(cx + W + 3, cy); ctx.lineTo(cx, cy + 5); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,.45)"; ctx.lineWidth = 1;
      for (var ts = 1; ts <= 3; ts++) { ctx.beginPath(); ctx.moveTo(cx, cy - 30 + ts * 7); ctx.lineTo(cx + (W + 3) * (ts / 4), cy - (ts * 0.1)); ctx.stroke(); }
    } else if (st.id === "stone" || st.id === "shell") {
      ctx.fillStyle = C(st.wall);
      ctx.beginPath(); ctx.moveTo(cx - W, cy); ctx.lineTo(cx - W, cy - bodyH); ctx.lineTo(cx, cy - H - bodyH); ctx.lineTo(cx, cy - H); ctx.closePath(); ctx.fill();
      ctx.fillStyle = C(shadeHex(st.wall, -18));
      ctx.beginPath(); ctx.moveTo(cx, cy - H); ctx.lineTo(cx, cy - H - bodyH); ctx.lineTo(cx + W, cy - bodyH); ctx.lineTo(cx + W, cy); ctx.closePath(); ctx.fill();
      ctx.fillStyle = C(st.roof);
      if (st.id === "shell") {
        ctx.beginPath(); ctx.ellipse(cx, cy - H - bodyH, W + 3, 12, 0, Math.PI, 0); ctx.fill();
        ctx.strokeStyle = "rgba(255,143,168,.55)"; ctx.lineWidth = 1;
        for (var rib = -2; rib <= 2; rib++) { ctx.beginPath(); ctx.ellipse(cx, cy - H - bodyH, (W + 3) * Math.abs(rib) / 2.4 + 2, 12, 0, Math.PI, 0); ctx.stroke(); }
      } else {
        ctx.beginPath(); ctx.moveTo(cx - W - 3, cy - H - bodyH + 4); ctx.lineTo(cx, cy - H - bodyH - 8); ctx.lineTo(cx + W + 3, cy - H - bodyH + 4); ctx.lineTo(cx, cy - H - bodyH + 9); ctx.closePath(); ctx.fill();
      }
    } else if (st.id === "tower") {
      ctx.fillStyle = C(st.wall);
      ctx.beginPath(); ctx.moveTo(cx - W, cy); ctx.lineTo(cx - W, cy - 14); ctx.lineTo(cx, cy - H - 14); ctx.lineTo(cx, cy - H); ctx.closePath(); ctx.fill();
      ctx.fillStyle = C(shadeHex(st.wall, -14));
      ctx.beginPath(); ctx.moveTo(cx, cy - H); ctx.lineTo(cx, cy - H - 14); ctx.lineTo(cx + W, cy - 14); ctx.lineTo(cx + W, cy); ctx.closePath(); ctx.fill();
      ctx.fillStyle = C("#d9b871");
      ctx.beginPath(); ctx.moveTo(cx - W + 4, cy - 15); ctx.lineTo(cx - W + 4, cy - 28); ctx.lineTo(cx, cy - H - 26); ctx.lineTo(cx, cy - H - 13); ctx.closePath(); ctx.fill();
      ctx.fillStyle = C(st.roof);
      ctx.beginPath(); ctx.moveTo(cx - W, cy - 28); ctx.lineTo(cx, cy - H - 26); ctx.lineTo(cx + W, cy - 28); ctx.lineTo(cx, cy - H - 36); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(90,60,30,.8)"; ctx.fillRect(cx - W, cy - 16, W * 2, 1.6);
    } else {
      ctx.fillStyle = C(st.wall);
      ctx.beginPath(); ctx.moveTo(cx - W, cy); ctx.lineTo(cx - W, cy - bodyH); ctx.lineTo(cx, cy - H - bodyH); ctx.lineTo(cx, cy - H); ctx.closePath(); ctx.fill();
      ctx.fillStyle = C(shadeHex(st.wall, -16));
      ctx.beginPath(); ctx.moveTo(cx, cy - H); ctx.lineTo(cx, cy - H - bodyH); ctx.lineTo(cx + W, cy - bodyH); ctx.lineTo(cx + W, cy); ctx.closePath(); ctx.fill();
      ctx.fillStyle = C(st.roof);
      ctx.beginPath(); ctx.moveTo(cx, cy - H - bodyH - 12); ctx.lineTo(cx + W + 4, cy - H - bodyH + 3); ctx.lineTo(cx, cy - bodyH + 2); ctx.lineTo(cx - W - 4, cy - H - bodyH + 3); ctx.closePath(); ctx.fill();
      ctx.fillStyle = C(shadeHex(st.roof, 16));
      ctx.beginPath(); ctx.moveTo(cx, cy - H - bodyH - 12); ctx.lineTo(cx + W + 4, cy - H - bodyH + 3); ctx.lineTo(cx, cy - bodyH + 2); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = "rgba(58,39,22,.9)";
    roundRect(cx + 2, cy - 11, 5.5, 11, 1.4); ctx.fill();
    ctx.fillStyle = "rgba(255,225,150,.95)";
    ctx.fillRect(cx - 9, cy - 13, 4, 4);
  }

  function drawMonument(cx, cy, s, t, sun) {
    var style = s.style || "stone_tower";
    drawShadow(cx + 1, cy + 2, 12, 7, sun, 0.24, 30);
    if (style === "stone_tower") {
      for (var i = 0; i < 5; i++) {
        ctx.fillStyle = C(i % 2 ? "#9a9e95" : "#b2b5aa");
        var rr = 9 - i * 1.4;
        ctx.beginPath(); ctx.ellipse(cx, cy - 3 - i * 6, rr, rr * 0.4, 0, 0, 7); ctx.fill();
      }
      ctx.fillStyle = "#ffd166"; ctx.beginPath(); ctx.arc(cx, cy - 33, 2.2, 0, 7); ctx.fill();
    } else if (style === "totem") {
      ctx.fillStyle = C("#8a5f3a"); roundRect(cx - 4, cy - 40, 8, 38, 2); ctx.fill();
      for (var f = 0; f < 3; f++) {
        ctx.fillStyle = C(f % 2 ? "#c98a4f" : "#a9713f");
        roundRect(cx - 6, cy - 36 + f * 10, 12, 8, 2); ctx.fill();
        ctx.fillStyle = "#2a2320"; ctx.fillRect(cx - 3, cy - 33 + f * 10, 1.5, 1.5); ctx.fillRect(cx + 1.5, cy - 33 + f * 10, 1.5, 1.5);
      }
      ctx.fillStyle = C("#e26a8d"); ctx.beginPath(); ctx.moveTo(cx, cy - 46); ctx.lineTo(cx + 8, cy - 40); ctx.lineTo(cx, cy - 36); ctx.closePath(); ctx.fill();
    } else if (style === "shell_fountain") {
      ctx.fillStyle = C("#9a9e95"); ctx.beginPath(); ctx.ellipse(cx, cy, 12, 5, 0, 0, 7); ctx.fill();
      ctx.fillStyle = C("#4fc3f7"); ctx.beginPath(); ctx.ellipse(cx, cy - 1, 9, 3.5, 0, 0, 7); ctx.fill();
      ctx.fillStyle = C("#ffe0c2"); ctx.beginPath(); ctx.ellipse(cx, cy - 8, 6, 7, 0, Math.PI, 0); ctx.fill();
      ctx.fillStyle = "rgba(180,230,255,.75)";
      for (var d = 0; d < 3; d++) { ctx.beginPath(); ctx.arc(cx - 2 + d * 2, cy - 16 - ((t * 12 + d * 7) % 9), 1.1, 0, 7); ctx.fill(); }
    } else if (style === "star_arch") {
      ctx.strokeStyle = C("#c9a36a"); ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(cx, cy, 15, Math.PI, 0); ctx.stroke();
      ctx.strokeStyle = "rgba(255,224,138,.85)"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(cx, cy, 15, Math.PI, 0); ctx.stroke();
      for (var st2 = 0; st2 < 5; st2++) {
        var a2 = Math.PI + st2 / 4 * Math.PI;
        ctx.fillStyle = "#fff6d8"; ctx.beginPath(); ctx.arc(cx + Math.cos(a2) * 15, cy + Math.sin(a2) * 15, 1.4, 0, 7); ctx.fill();
      }
    } else {
      ctx.fillStyle = C("#9a9e95"); ctx.beginPath(); ctx.ellipse(cx, cy, 12, 5.5, 0, 0, 7); ctx.fill();
      ctx.fillStyle = C("#b2b5aa"); ctx.beginPath(); ctx.ellipse(cx, cy - 3, 8, 4, 0, 0, 7); ctx.fill();
      for (var p = 0; p < 4; p++) {
        ctx.fillStyle = C("#b2b5aa");
        ctx.fillRect(cx - 8 + (p < 2 ? 0 : 13), cy - 12 - (p % 2) * 2, 3, 12);
      }
      ctx.fillStyle = "rgba(255,179,71,.9)"; ctx.beginPath(); ctx.ellipse(cx, cy - 8, 2.4, 4, 0, 0, 7); ctx.fill();
    }
  }

  /* ── v5: 밭·동물·깃발 2.5D ───────────────────────────── */
  function drawFarmTile(w, f) {
    var crop = (typeof CROPS !== "undefined" && CROPS[f.crop]) ? CROPS[f.crop] : CROPS.berry;
    diamondPath(w.x, w.y, TILE_W / 2 - 4, TILE_H / 2 - 4);
    ctx.fillStyle = "rgba(122,81,51,.85)"; ctx.fill();
    ctx.strokeStyle = "rgba(80,50,30,.5)"; ctx.lineWidth = 1; ctx.stroke();
    for (var r = -1; r <= 1; r++) {
      var yy = w.y + r * 5;
      ctx.strokeStyle = "rgba(141,95,60,.9)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(w.x - 14, yy); ctx.lineTo(w.x + 14, yy); ctx.stroke();
    }
    if (f.stage >= 1) {
      for (var c2 = 0; c2 < 4; c2++) {
        var px = w.x - 11 + (c2 % 2) * 22, py = w.y - 5 + (c2 < 2 ? -3 : 4);
        if (f.stage === 1) {
          ctx.fillStyle = "#6fcf74"; ctx.beginPath(); ctx.arc(px, py, 1.6, 0, 7); ctx.fill();
        } else {
          ctx.strokeStyle = "#4f9c55"; ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(px, py + 2); ctx.lineTo(px, py - 4); ctx.stroke();
          ctx.fillStyle = "#57b96a"; ctx.beginPath(); ctx.arc(px, py - 5, 2.3, 0, 7); ctx.fill();
          if (f.stage >= 3) { ctx.fillStyle = crop.color; ctx.beginPath(); ctx.arc(px + 1.6, py - 3, 1.5, 0, 7); ctx.fill(); }
        }
      }
    }
  }

  function drawAnimal(a, t, sun) {
    var p = animalDisp[a.id] || (animalDisp[a.id] = { x: a.gx, y: a.gy });
    p.x += (a.gx - p.x) * 0.18; p.y += (a.gy - p.y) * 0.18;
    var w = worldOf(p.x, p.y);
    var cx = w.x, cy = w.y;
    drawShadow(cx, cy + 0.5, 5.5, 2.3, sun, 0.2, 10);
    var bob = Math.abs(Math.sin(t * 7 + a.gx)) * 0.8;
    ctx.save();
    ctx.translate(cx, cy - bob);
    if (a.face < 0) ctx.scale(-1, 1);
    if (a.kind === "rabbit") {
      ctx.fillStyle = "#eee6d8"; ctx.beginPath(); ctx.ellipse(0, -4, 5, 3.6, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(4.2, -7, 2.6, 0, 7); ctx.fill();
      ctx.strokeStyle = "#e6dccb"; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(4, -9); ctx.lineTo(4.6, -14); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(5.4, -9); ctx.lineTo(6.4, -13); ctx.stroke();
      ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(-4.5, -5, 1.6, 0, 7); ctx.fill();
    } else if (a.kind === "deer") {
      ctx.fillStyle = "#a9713f"; ctx.beginPath(); ctx.ellipse(0, -7, 7, 4, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(6, -12, 2.8, 0, 7); ctx.fill();
      ctx.strokeStyle = "#6f4a2c"; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(6, -14); ctx.lineTo(6, -19); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(7, -14); ctx.lineTo(9, -18); ctx.stroke();
      ctx.strokeStyle = "#8a5f3a"; ctx.lineWidth = 1.4;
      for (var l = 0; l < 4; l++) { ctx.beginPath(); ctx.moveTo(l < 2 ? 4 : -4, -4); ctx.lineTo(l < 2 ? 4 : -4, 0); ctx.stroke(); }
    } else {
      ctx.fillStyle = "#5d4a3f"; ctx.beginPath(); ctx.ellipse(0, -5, 7, 4.2, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(6, -6, 3.4, 0, 7); ctx.fill();
      ctx.fillStyle = "#8a6f5c"; ctx.beginPath(); ctx.ellipse(8.4, -5, 2, 1.5, 0, 0, 7); ctx.fill();
      ctx.fillStyle = "#f4f1e4"; ctx.beginPath(); ctx.moveTo(8, -3); ctx.lineTo(9.6, -1.4); ctx.lineTo(9, -3.4); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "#4a3a31"; ctx.lineWidth = 1.4;
      for (var bl = 0; bl < 4; bl++) { ctx.beginPath(); ctx.moveTo(bl < 2 ? 4 : -4, -2); ctx.lineTo(bl < 2 ? 4 : -4, 1); ctx.stroke(); }
    }
    ctx.restore();
  }

  function drawTribeFlag(tb, t, sun) {
    if (!tb.center) return;
    var w = worldOf(tb.center.gx, tb.center.gy);
    var cx = w.x, cy = w.y;
    drawShadow(cx, cy + 1, 3, 1.4, sun, 0.2, 20);
    ctx.strokeStyle = C("#c9a36a"); ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - 30); ctx.stroke();
    ctx.fillStyle = C(tb.color);
    var wave = Math.sin(t * 2.2 + hashStr(tb.id) * 5) * 1.8;
    ctx.beginPath(); ctx.moveTo(cx, cy - 30); ctx.lineTo(cx + 13 + wave, cy - 26); ctx.lineTo(cx, cy - 21); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.85)"; ctx.font = "700 6px sans-serif"; ctx.textAlign = "center";
    ctx.fillText(tb.flag || "🏴", cx + 6, cy - 25);
  }

  function drawCampfire(cx, cy, s, t, sun) {
    var flick = 0.8 + 0.2 * Math.sin(t * 8 + hashStr(s.id) * 5);
    ctx.fillStyle = "rgba(8,20,30,.22)";
    ellipse(cx, cy + 1, 10, 4);
    ctx.strokeStyle = C("#6f4a2c");
    ctx.lineWidth = 2.6; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(cx - 8, cy + 1); ctx.lineTo(cx + 7, cy - 3); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - 7, cy - 3); ctx.lineTo(cx + 8, cy + 1); ctx.stroke();
    for (var i = 0; i < 9; i++) {
      var a = i * 0.7;
      ctx.fillStyle = C(i % 2 ? "#8b8f86" : "#777b73");
      ctx.beginPath();
      ctx.ellipse(cx + Math.cos(a) * 9, cy + 1 + Math.sin(a) * 3.4, 2, 1.3, a, 0, 7);
      ctx.fill();
    }
    var g = ctx.createRadialGradient(cx, cy - 8, 2, cx, cy - 8, 26);
    g.addColorStop(0, "rgba(255,170,80,.40)"); g.addColorStop(1, "rgba(255,170,80,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy - 8, 26, 0, 7); ctx.fill();
    var fh = 12 * flick;
    ctx.fillStyle = "#ff7b3d";
    ctx.beginPath();
    ctx.moveTo(cx - 5, cy - 1);
    ctx.quadraticCurveTo(cx - 6, cy - fh, cx, cy - fh - 5);
    ctx.quadraticCurveTo(cx + 6, cy - fh, cx + 5, cy - 1);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#ffb347";
    ctx.beginPath();
    ctx.moveTo(cx - 3, cy - 1);
    ctx.quadraticCurveTo(cx - 2.6, cy - fh * 0.7, cx + 0.5, cy - fh * 0.92);
    ctx.quadraticCurveTo(cx + 3.4, cy - fh * 0.66, cx + 3, cy - 1);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#ffe08a";
    ctx.beginPath(); ctx.ellipse(cx, cy - 4, 1.8, 3 * flick, 0, 0, 7); ctx.fill();
    for (var k = 0; k < 3; k++) {
      var ph = (t * 0.9 + k * 0.37 + hashStr(s.id)) % 1;
      ctx.fillStyle = "rgba(255,200,110," + (1 - ph).toFixed(2) + ")";
      ctx.beginPath();
      ctx.arc(cx + Math.sin((ph + k) * 6) * 5, cy - 10 - ph * 22, 0.9 + (1 - ph), 0, 7);
      ctx.fill();
    }
  }

  function drawHearth(cx, cy, s, t, sun) {
    drawShadow(cx + 1, cy + 1, 12, 5, sun, 0.22, 20);
    ctx.fillStyle = C("#8c8578");
    ctx.beginPath(); ctx.ellipse(cx, cy, 14, 7, 0, 0, 7); ctx.fill();
    for (var i = 0; i < 7; i++) {
      var a = i / 7 * Math.PI * 2;
      ctx.fillStyle = C(i % 2 ? "#a49c8c" : "#948c7e");
      ctx.beginPath();
      ctx.ellipse(cx + Math.cos(a) * 11, cy + Math.sin(a) * 5, 4, 3, a, 0, 7);
      ctx.fill();
    }
    ctx.fillStyle = "#3a2c22";
    ctx.beginPath(); ctx.ellipse(cx, cy - 1, 7, 3.6, 0, 0, 7); ctx.fill();
    ctx.save();
    ctx.translate(cx, cy - 2);
    ctx.scale(0.72, 0.72);
    drawCampfire(0, 0, s, t, sun);
    ctx.restore();
  }

  function drawHut(cx, cy, s, t, sun, cabin) {
    var v = hashStr(s.id);
    var scale = cabin ? 1.15 : 1;
    var baseW = cabin ? 20 : 17, baseH = cabin ? 15 : 13;
    drawShadow(cx + 1, cy + 2, baseW, baseH * 0.6, sun, 0.26, 32 * scale);
    ctx.fillStyle = "rgba(0,0,0,.12)";
    diamondPath(cx, cy + 1.5, baseW, baseH * 0.55); ctx.fill();

    if (cabin) {
      /* 통나무 벽 */
      var bodyH = 20;
      ctx.fillStyle = C("#8a5f3a");
      ctx.beginPath();
      ctx.moveTo(cx - baseW, cy);
      ctx.lineTo(cx - baseW, cy - bodyH);
      ctx.lineTo(cx, cy - baseH - bodyH);
      ctx.lineTo(cx, cy - baseH);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = C("#6f4a2c");
      ctx.beginPath();
      ctx.moveTo(cx, cy - baseH);
      ctx.lineTo(cx, cy - baseH - bodyH);
      ctx.lineTo(cx + baseW, cy - bodyH);
      ctx.lineTo(cx + baseW, cy);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(45,28,14,.45)"; ctx.lineWidth = 1;
      for (var r = 1; r <= 3; r++) {
        var yy = cy - (bodyH / 3) * r;
        ctx.beginPath(); ctx.moveTo(cx - baseW, yy); ctx.lineTo(cx, yy - baseH); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx, yy - baseH); ctx.lineTo(cx + baseW, yy); ctx.stroke();
      }
      /* 지붕 */
      ctx.fillStyle = C("#3f7d55");
      ctx.beginPath();
      ctx.moveTo(cx, cy - baseH - bodyH - 13);
      ctx.lineTo(cx + baseW + 4, cy - baseH - bodyH + 2);
      ctx.lineTo(cx, cy - bodyH + 1);
      ctx.lineTo(cx - baseW - 4, cy - baseH - bodyH + 2);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = C("#4f9668");
      ctx.beginPath();
      ctx.moveTo(cx, cy - baseH - bodyH - 13);
      ctx.lineTo(cx + baseW + 4, cy - baseH - bodyH + 2);
      ctx.lineTo(cx, cy - bodyH + 1);
      ctx.closePath(); ctx.fill();
      /* 문 + 창 */
      ctx.fillStyle = C("#4a3220");
      roundRect(cx + 2, cy - 12, 6, 12, 1.5); ctx.fill();
      ctx.fillStyle = "rgba(255,215,140,.9)";
      ctx.fillRect(cx - 8, cy - 14, 4, 4);
      ctx.fillStyle = "rgba(80,50,20,.6)";
      ctx.fillRect(cx - 7.4, cy - 13.2, 1.3, 2.2);
    } else {
      /* 나뭇잎 오두막 — 삼각 지붕 */
      ctx.fillStyle = C("#6a4a2a");
      ctx.beginPath();
      ctx.moveTo(cx - baseW, cy);
      ctx.lineTo(cx - baseW + 3, cy - 13);
      ctx.lineTo(cx + baseW - 3, cy - 13);
      ctx.lineTo(cx + baseW, cy);
      ctx.lineTo(cx, cy + baseH * 0.55);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = C("#5a3d22");
      ctx.beginPath();
      ctx.moveTo(cx, cy + baseH * 0.55);
      ctx.lineTo(cx + baseW, cy);
      ctx.lineTo(cx + baseW - 3, cy - 13);
      ctx.lineTo(cx, cy - 18);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = C("#3f9c5a");
      ctx.beginPath();
      ctx.moveTo(cx, cy - 34);
      ctx.lineTo(cx + baseW + 5, cy - 12);
      ctx.lineTo(cx, cy - 4);
      ctx.lineTo(cx - baseW - 5, cy - 12);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = C("#4fae67");
      ctx.beginPath();
      ctx.moveTo(cx, cy - 34);
      ctx.lineTo(cx + baseW + 5, cy - 12);
      ctx.lineTo(cx, cy - 4);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(30,90,45,.5)"; ctx.lineWidth = 0.9;
      for (var i = 1; i <= 3; i++) {
        ctx.beginPath();
        ctx.moveTo(cx - baseW + i * 6, cy - 12 - i * 2);
        ctx.lineTo(cx - 2, cy - 30 + i * 3);
        ctx.stroke();
      }
      ctx.fillStyle = C("#3a2716");
      ctx.beginPath();
      ctx.ellipse(cx + 3, cy - 4, 4, 5, 0, Math.PI, 0);
      ctx.fill();
    }
    if (s.by) {
      ctx.fillStyle = "rgba(255,255,255,.5)";
      ctx.font = "700 " + (6.4) + "px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("by " + s.by, cx, cy + 12);
    }
  }

  function drawRaft(cx, cy, s, t, sun) {
    var bob = Math.sin(t * 1.6 + hashStr(s.id) * 4) * 1.4;
    var yy = cy + bob;
    ctx.fillStyle = "rgba(4,30,44,.30)";
    ellipse(cx, cy + 4, 16, 6);
    for (var i = 0; i < 5; i++) {
      ctx.fillStyle = C(i % 2 ? "#a8763f" : "#96683a");
      roundRect(cx - 15 + i * 6.2, yy - 4.5, 6, 9, 2.4); ctx.fill();
      ctx.fillStyle = "rgba(70,45,20,.5)";
      ctx.fillRect(cx - 14.4 + i * 6.2, yy - 4.2, 0.8, 8.4);
    }
    ctx.strokeStyle = C("#6f4a2c"); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx - 15, yy - 1); ctx.lineTo(cx + 15, yy - 1); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - 15, yy + 2.6); ctx.lineTo(cx + 15, yy + 2.6); ctx.stroke();
    /* 노 */
    ctx.strokeStyle = C("#b08550"); ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(cx + 4, yy - 2); ctx.lineTo(cx + 12, yy - 10); ctx.stroke();
    ctx.fillStyle = C("#c99a5e");
    ctx.beginPath(); ctx.ellipse(cx + 13, yy - 11, 2.6, 1.4, -0.8, 0, 7); ctx.fill();
    if (sun.lampGlow > 0.2) {
      ctx.fillStyle = "rgba(255,220,150,.9)";
      ctx.beginPath(); ctx.arc(cx - 8, yy - 6, 1.8, 0, 7); ctx.fill();
    }
  }

  function drawStatue(cx, cy, s, t, sun) {
    drawShadow(cx + 1, cy + 1, 10, 4.4, sun, 0.26, 34);
    ctx.fillStyle = C("#8d9088");
    ctx.beginPath();
    ctx.moveTo(cx - 8, cy); ctx.lineTo(cx - 5, cy - 5); ctx.lineTo(cx + 5, cy - 5); ctx.lineTo(cx + 8, cy);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = C("#a7aaa0");
    ctx.beginPath();
    ctx.moveTo(cx - 4, cy - 5); ctx.lineTo(cx - 3, cy - 24); ctx.lineTo(cx + 3, cy - 24); ctx.lineTo(cx + 4, cy - 5);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = C("#b5b8ad");
    ctx.beginPath(); ctx.ellipse(cx, cy - 28, 4.6, 5.2, 0, 0, 7); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.3)";
    ctx.beginPath(); ctx.ellipse(cx - 1.4, cy - 29.6, 1.8, 2.2, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = C("#6f8f5a"); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(cx - 4, cy - 12); ctx.quadraticCurveTo(cx, cy - 9, cx + 4, cy - 13); ctx.stroke();
    ctx.fillStyle = C("#7fae5c");
    ctx.beginPath(); ctx.arc(cx - 4, cy - 12, 1.4, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + 4, cy - 13, 1.4, 0, 7); ctx.fill();
  }

  function drawHoop(cx, cy, s, t, sun) {
    drawShadow(cx + 1, cy + 1, 7, 3, sun, 0.2, 30);
    ctx.strokeStyle = C("#8a5f3c"); ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(cx - 5, cy); ctx.lineTo(cx - 5, cy - 28); ctx.stroke();
    ctx.strokeStyle = C("#a5713f"); ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(cx - 5, cy - 28); ctx.lineTo(cx + 4, cy - 28); ctx.stroke();
    ctx.strokeStyle = C("#e8e2d2"); ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.ellipse(cx + 4, cy - 25, 3.6, 1.8, 0, 0, 7); ctx.stroke();
    ctx.strokeStyle = "rgba(240,240,230,.75)"; ctx.lineWidth = 0.8;
    for (var i = 0; i < 4; i++) {
      var a = i / 4 * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + 4 + Math.cos(a) * 3.4, cy - 25 + Math.sin(a) * 1.6);
      ctx.lineTo(cx + 4 + Math.cos(a) * 2.2, cy - 21 + Math.sin(a) * 1.2);
      ctx.stroke();
    }
    /* 공이 날아가는 연출 */
    if (t % 4 < 2) {
      var p = ((t * 0.5 + hashStr(s.id)) % 1);
      ctx.fillStyle = C("#ef8b32");
      ctx.beginPath();
      ctx.arc(cx + 4 - p * 18, cy - 25 - Math.sin(p * Math.PI) * 14, 2.2, 0, 7);
      ctx.fill();
    }
  }

  function drawDock(cx, cy, s, t, sun) {
    var along = isLand(city, s.gx, s.gy - 1) || isLand(city, s.gx, s.gy + 1);
    var dx = along ? 0 : 24, dy = along ? 22 : 0;
    ctx.save();
    ctx.translate(cx, cy + Math.sin(t * 1.4 + hashStr(s.id)) * 0.6);
    ctx.rotate(0);
    ctx.fillStyle = "rgba(4,30,44,.28)";
    ctx.fillRect(-18 + 3, -8 + 4, 36, 16);
    for (var i = 0; i < 6; i++) {
      ctx.fillStyle = C(i % 2 ? "#b3854c" : "#a17440");
      ctx.save();
      ctx.rotate(along ? 0 : Math.PI / 2);
      ctx.fillRect(-16, -8 + i * 2.8, 32, 2.4);
      ctx.restore();
    }
    ctx.strokeStyle = C("#7c5429"); ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(-18, -8); ctx.lineTo(18, -8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-18, 8); ctx.lineTo(18, 8); ctx.stroke();
    for (var k = -1; k <= 1; k += 2) {
      ctx.beginPath(); ctx.moveTo(k * 15, -9); ctx.lineTo(k * 15, -15); ctx.stroke();
    }
    ctx.restore();
  }

  /* ══════════════════ 물건(재료) ══════════════════ */
  function drawItem(it, t, sun) {
    var w = worldOf(it.gx, it.gy);
    var v = hashStr(it.id);
    var bob = Math.sin(t * 3.2 + v * 6.2) * 2.2;
    var y = w.y - 8 + bob;
    drawShadow(w.x, w.y + 1, 5, 2.2, sun, 0.2, 8);
    var g = ctx.createRadialGradient(w.x, y, 1, w.x, y, 14);
    g.addColorStop(0, "rgba(255,240,170,.42)"); g.addColorStop(1, "rgba(255,240,170,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(w.x, y, 14, 0, 7); ctx.fill();

    var mat = it.mat || it.kind;
    if (mat === "log") {
      ctx.save(); ctx.translate(w.x, y); ctx.rotate(-0.35);
      ctx.fillStyle = C("#9a6a3c"); roundRect(-6, -2.6, 12, 5.2, 2.4); ctx.fill();
      ctx.fillStyle = C("#c9a06a"); ctx.beginPath(); ctx.ellipse(6, 0, 1.8, 2.6, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(90,55,25,.5)"; ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.moveTo(-4, -1); ctx.lineTo(4, -1); ctx.stroke();
      ctx.restore();
    } else if (mat === "stone") {
      ctx.fillStyle = C("#9a9e93");
      ctx.beginPath(); ctx.ellipse(w.x, y, 5.4, 4.2, 0.2, 0, 7); ctx.fill();
      ctx.fillStyle = C("#b9bdb0");
      ctx.beginPath(); ctx.ellipse(w.x - 1.6, y - 1.4, 3, 2.2, 0.2, 0, 7); ctx.fill();
    } else if (mat === "vine") {
      ctx.strokeStyle = C("#4fae67"); ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(w.x - 5, y + 1); ctx.quadraticCurveTo(w.x, y - 5, w.x + 5, y); ctx.stroke();
      ctx.fillStyle = C("#6fcf84");
      ctx.beginPath(); ctx.ellipse(w.x - 3, y - 2, 2, 1.2, -0.6, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(w.x + 3, y - 2, 2, 1.2, 0.6, 0, 7); ctx.fill();
    } else if (mat === "flint") {
      ctx.fillStyle = C("#6d7078");
      ctx.beginPath();
      ctx.moveTo(w.x - 4, y + 2); ctx.lineTo(w.x - 1, y - 4); ctx.lineTo(w.x + 4, y - 1); ctx.lineTo(w.x + 2, y + 3);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#ffcf6b";
      ctx.beginPath(); ctx.arc(w.x + 1, y - 1, 1.2, 0, 7); ctx.fill();
    } else if (mat === "fruit") {
      ctx.fillStyle = C("#d93b38"); ctx.beginPath(); ctx.arc(w.x, y, 4.8, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.55)"; ctx.beginPath(); ctx.arc(w.x - 1.5, y - 1.4, 1.3, 0, 7); ctx.fill();
      ctx.strokeStyle = C("#6b4b2e"); ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(w.x, y - 4.4); ctx.lineTo(w.x, y - 7); ctx.stroke();
      ctx.fillStyle = C("#4fae67"); ctx.beginPath(); ctx.ellipse(w.x + 2.2, y - 6.4, 2.4, 1.2, -0.5, 0, 7); ctx.fill();
    } else if (mat === "ball") {
      ctx.fillStyle = C("#ef8b32"); ctx.beginPath(); ctx.arc(w.x, y, 5, 0, 7); ctx.fill();
      ctx.strokeStyle = C("#7a3d0c"); ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.arc(w.x, y, 5, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w.x - 4.8, y); ctx.lineTo(w.x + 4.8, y); ctx.stroke();
      ctx.beginPath(); ctx.arc(w.x, y, 4.8, -1.1, 1.1); ctx.stroke();
    } else if (mat === "iron") {
      ctx.fillStyle = C("#69707c");
      ctx.beginPath();
      ctx.moveTo(w.x - 4, y + 2); ctx.lineTo(w.x - 2, y - 3); ctx.lineTo(w.x + 3, y - 4); ctx.lineTo(w.x + 4, y + 2);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(180,210,235,.55)";
      ctx.beginPath(); ctx.arc(w.x - 1, y - 1.4, 1.2, 0, 7); ctx.fill();
    } else {
      var def = materialDef(city, mat);
      ctx.fillStyle = C("#7ad7ff");
      ctx.beginPath();
      for (var i = 0; i < 10; i++) {
        var ang = -Math.PI / 2 + i * Math.PI / 5;
        var rad = i % 2 ? 2.4 : 5.6;
        var px = w.x + Math.cos(ang) * rad, py = y + Math.sin(ang) * rad;
        i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,.8)"; ctx.lineWidth = 0.8; ctx.stroke();
    }
  }

  /* ══════════════════ 시민 (미니어처) ══════════════════ */
  var SKINS = ["#f4cda8", "#e8b489", "#d99e70", "#c9885c", "#f7dcc0"];
  var HAIRS = ["#2b2118", "#4a3423", "#6b4a2f", "#1f1a16", "#a86b3c", "#8f8f99", "#3c2a4a"];
  var PANTS = ["#3b4a63", "#5b4636", "#2f3a4a", "#6d5a7a", "#42566b", "#7a5a45"];
  var SHOES = ["#23262e", "#3a2c22", "#2c3340"];

  function drawCitizen(c, t, sun) {
    var p = dispPos[c.id] || (dispPos[c.id] = makeWalker(c));
    var w = worldOf(p.x, p.y);
    var v = hashStr(c.id);
    var skin = SKINS[Math.floor(v * SKINS.length) % SKINS.length];
    var hair = HAIRS[Math.floor(v * 37 * HAIRS.length) % HAIRS.length];
    var pants = PANTS[Math.floor(v * 53 * PANTS.length) % PANTS.length];
    var shoe = SHOES[Math.floor(v * 71 * SHOES.length) % SHOES.length];
    var shirt = shadeHex(c.color, -6);
    /* 보폭 위상은 실제 이동 거리에 비례한다 → 빨리 걸을수록 다리가 빨리 흔들린다 */
    var speedN = clamp((p.speed || 0) / WALK_TILES_PER_SEC, 0, 1.25);
    var moving = !!p.moving && speedN > 0.04;
    var vert = moving ? (p.dirY || 0) : 0;          // -1 위로, 1 아래로 걷는 중
    var phase = p.stride || 0;
    var swing = moving ? Math.sin(phase) * (0.5 + 0.5 * Math.min(1, speedN)) : 0;
    var stepUp = moving ? Math.abs(Math.sin(phase)) : 0;
    var bob = moving
      ? stepUp * (0.9 + 1.0 * Math.min(1, speedN)) + (vert ? 0.3 : 0)
      : Math.sin(p.idleT * 1.55) * 0.5;             // 서 있을 때 숨쉬기
    var idleSway = moving ? 0 : Math.sin(p.idleT * 0.72 + v * 6.1) * 0.55;
    var cx = w.x, cy = w.y;
    var dir = p.facing < 0 ? -1 : 1;

    if (selectedId === c.id) {
      ctx.strokeStyle = "rgba(94,234,212,.9)";
      ctx.lineWidth = 2 / Math.max(0.6, cam.zoom);
      diamondPath(cx, cy, 13, 6.5); ctx.stroke();
      ctx.fillStyle = "rgba(94,234,212,.10)"; ctx.fill();
    }
    drawShadow(cx, cy + 0.6, 6.5, 2.8, sun, 0.26, 24);

    ctx.save();
    ctx.translate(cx, cy);
    if (c.sleeping) ctx.globalAlpha = 0.92;
    /* 가만히 있을 때도 숨쉬기·가벼운 몸 흔들림 */
    ctx.rotate(moving ? 0 : Math.sin(p.idleT * 0.7 + v * 6) * 0.022);
    ctx.scale(dir * (vert ? 0.95 : 1), 1);
    var hip = -9.5 - bob;
    var legPhase = swing * 2.6;
    var fx = vert ? 0 : legPhase * 0.55;
    var fy = vert ? legPhase * 0.45 : 0;
    ctx.strokeStyle = C(pants); ctx.lineWidth = 2.5; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(-1.7, hip); ctx.lineTo(-2.1 - fx, -1.2 + fy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(1.7, hip); ctx.lineTo(2.1 + fx, -1.2 - fy); ctx.stroke();
    ctx.strokeStyle = C(shoe); ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(-2.1 - fx, -1.1 + fy); ctx.lineTo(-3.4 - fx, -0.8 + fy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(2.1 + fx, -1.1 - fy); ctx.lineTo(3.5 + fx, -0.8 - fy); ctx.stroke();

    var breath = moving ? 0 : Math.sin(p.idleT * 1.55) * 0.35;
    var bodyTop = hip - 8.6 + breath * 0.5;
    ctx.save();
    ctx.translate(idleSway * 0.6, 0);
    ctx.fillStyle = C(shadeHex(shirt, -14));
    roundRect(-3.8, bodyTop, 7.6, 9 - breath, 2.4); ctx.fill();
    ctx.fillStyle = C(shadeHex(shirt, 16));
    roundRect(-3.4, bodyTop + 0.4, 4.2, 8.2 - breath, 2); ctx.fill();
    ctx.strokeStyle = C(shadeHex(shirt, 30)); ctx.lineWidth = 0.7;
    ctx.beginPath(); ctx.moveTo(-1.2, bodyTop + 0.6); ctx.lineTo(0, bodyTop + 2.2); ctx.lineTo(1.2, bodyTop + 0.6); ctx.stroke();
    ctx.fillStyle = C(shadeHex(pants, 12));
    ctx.fillRect(-3.5, hip - 0.9, 7, 1.5);

    var armAmp = moving ? (1.3 + 1.7 * Math.min(1, speedN)) : 0;
    var armSwing = moving ? -swing * armAmp : Math.sin(p.idleT * 1.35 + v * 4) * 0.35;
    var armX = vert ? armSwing * 0.25 : 0;
    ctx.strokeStyle = C(shadeHex(shirt, -22)); ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(-3.1, bodyTop + 2.4); ctx.lineTo(-4.6 - armX, bodyTop + 5.8 + armSwing); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(3.1, bodyTop + 2.4); ctx.lineTo(4.7 + armX, bodyTop + 5.8 - armSwing); ctx.stroke();
    ctx.fillStyle = C(skin);
    ctx.beginPath(); ctx.arc(-4.7 - armX, bodyTop + 6.4 + armSwing, 1.15, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(4.8 + armX, bodyTop + 6.4 - armSwing, 1.15, 0, 7); ctx.fill();

    /* v5: 입은 옷·든 무기 */
    var od = (c.wear && c.wear.outfit && typeof OUTFITS !== "undefined") ? OUTFITS[c.wear.outfit] : null;
    if (od) {
      if (c.wear.outfit === "leafcloak") {
        ctx.fillStyle = rgba(od.color, 0.85);
        ctx.beginPath(); ctx.moveTo(-4.2, bodyTop + 1); ctx.quadraticCurveTo(0, hip + 2, 4.2, bodyTop + 1); ctx.lineTo(3, bodyTop + 5); ctx.lineTo(-3, bodyTop + 5); ctx.closePath(); ctx.fill();
      } else if (c.wear.outfit === "leathervest") {
        ctx.fillStyle = rgba(od.color, 0.9); roundRect(-3.2, bodyTop + 1.5, 6.4, 5.5, 1.6); ctx.fill();
      } else if (c.wear.outfit === "shellnecklace") {
        ctx.strokeStyle = rgba(od.color, 0.95); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(0, bodyTop + 1.4, 2.4, 0.2, Math.PI - 0.2); ctx.stroke();
      } else {
        ctx.fillStyle = rgba(od.color, 0.85); roundRect(-3, bodyTop + 1.5, 1.6, 5.5, 1); ctx.fill();
      }
    }
    var wd = (c.wear && c.wear.weapon && typeof WEAPONS !== "undefined") ? WEAPONS[c.wear.weapon] : null;
    if (wd) {
      var hx = 4.8 + armX, hy = bodyTop + 6.4 - armSwing;
      if (c.wear.weapon === "spear") {
        ctx.strokeStyle = C("#8a5f3c"); ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.moveTo(hx, hy + 4); ctx.lineTo(hx + 1, hy - 9); ctx.stroke();
        ctx.fillStyle = "#b2b5aa"; ctx.beginPath(); ctx.moveTo(hx + 1, hy - 9); ctx.lineTo(hx - 0.6, hy - 11.5); ctx.lineTo(hx + 2.4, hy - 10.8); ctx.closePath(); ctx.fill();
      } else if (c.wear.weapon === "bow") {
        ctx.strokeStyle = C("#a9713f"); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(hx + 1, hy, 5, -1.2, 1.2); ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,.7)"; ctx.beginPath(); ctx.moveTo(hx + 3, hy - 4.6); ctx.lineTo(hx + 3, hy + 4.6); ctx.stroke();
      } else if (c.wear.weapon === "axe") {
        ctx.strokeStyle = C("#8a5f3c"); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(hx, hy + 3); ctx.lineTo(hx + 2, hy - 4); ctx.stroke();
        ctx.fillStyle = "#8c9087"; ctx.beginPath(); ctx.moveTo(hx + 1, hy - 4); ctx.lineTo(hx + 5, hy - 5); ctx.lineTo(hx + 4, hy - 2); ctx.closePath(); ctx.fill();
      } else {
        ctx.fillStyle = C("#9a6b3f"); ctx.beginPath(); ctx.arc(hx + 1, hy + 2, 1.8, 0, 7); ctx.fill();
      }
    }
    ctx.restore();

    ctx.fillStyle = C(skin);
    ctx.fillRect(-1, bodyTop - 1.6, 2, 1.8);
    var headY = bodyTop - 6.2;
    ctx.beginPath(); ctx.ellipse(0, headY, 4.6, 4.9, 0, 0, 7); ctx.fill();
    ctx.fillStyle = C(hair);
    ctx.beginPath(); ctx.ellipse(0, headY - 2.4, 4.8, 3.6, 0, Math.PI, 0); ctx.fill();
    ctx.beginPath(); ctx.ellipse(-4.2, headY - 0.4, 1.5, 2.4, 0.3, 0, 7); ctx.fill();
    /* 눈 — 가만히 있을 때 가끔 깜빡인다 */
    var blink = !moving && !c.sleeping && ((p.idleT + v * 5) % 3.6) < 0.14;
    if (c.sleeping || blink) {
      ctx.strokeStyle = "#2a2320"; ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.moveTo(-2.2, headY + 0.5); ctx.lineTo(-1.1, headY + 0.5); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(1.1, headY + 0.5); ctx.lineTo(2.2, headY + 0.5); ctx.stroke();
    } else {
      ctx.fillStyle = "#2a2320";
      ctx.beginPath(); ctx.arc(-1.6, headY + 0.4, 0.62, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(1.6, headY + 0.4, 0.62, 0, 7); ctx.fill();
    }
    /* 볼 */
    ctx.fillStyle = "rgba(230,120,110,.25)";
    ctx.beginPath(); ctx.arc(-2.9, headY + 2, 1.1, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(2.9, headY + 2, 1.1, 0, 7); ctx.fill();
    /* v5: 꽃관·털모자 */
    if (c.wear && c.wear.outfit === "flowercrown") {
      ctx.fillStyle = "#ff8fb1"; ctx.beginPath(); ctx.arc(-2.4, headY - 4.4, 1.4, 0, 7); ctx.fill();
      ctx.fillStyle = "#ffd166"; ctx.beginPath(); ctx.arc(0, headY - 5, 1.4, 0, 7); ctx.fill();
      ctx.fillStyle = "#ff8fb1"; ctx.beginPath(); ctx.arc(2.4, headY - 4.4, 1.4, 0, 7); ctx.fill();
    } else if (c.wear && c.wear.outfit === "furhat") {
      ctx.fillStyle = C("#8d6a45"); ctx.beginPath(); ctx.ellipse(0, headY - 3.6, 5, 3.2, 0, Math.PI, 0); ctx.fill();
      ctx.fillRect(-5, headY - 4.2, 10, 1.6);
    }
    ctx.restore();

    /* 횃불을 아는 시민은 밤에 작은 횃불을 든다 */
    if (sun.lampGlow > 0.25 && knowsTech(c, "torch")) {
      var tx = cx + dir * 5.4, ty = cy - 17;
      ctx.fillStyle = "rgba(255,180,90,.9)";
      ctx.beginPath(); ctx.arc(tx, ty, 2.4, 0, 7); ctx.fill();
      var fg = ctx.createRadialGradient(tx, ty, 1, tx, ty, 18);
      fg.addColorStop(0, "rgba(255,190,110,.35)"); fg.addColorStop(1, "rgba(255,190,110,0)");
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(tx, ty, 18, 0, 7); ctx.fill();
    }
    /* 머리 위 두뇌 배지 */
    if (cam.zoom > 0.62 && (brainOf(c).mode === "api")) {
      var label = BRAIN_PROVIDERS[brainOf(c).provider].short;
      var bw = 7 + label.length * 3.4;
      var bx = cx, by = cy - 32;
      ctx.fillStyle = "rgba(6,26,32,.82)";
      roundRect(bx - bw / 2, by - 5, bw, 8, 4); ctx.fill();
      ctx.strokeStyle = BRAIN_PROVIDERS[brainOf(c).provider].color;
      ctx.lineWidth = 0.7; ctx.stroke();
      ctx.fillStyle = BRAIN_PROVIDERS[brainOf(c).provider].color;
      ctx.font = "800 5px sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(label, bx, by - 0.7);
    }
  }

  /* ══════════════════ 말풍선·이름표 ══════════════════ */
  function drawLabels(t, sun) {
    var nightness = clamp((0.18 - sun.elevation) / 0.35, 0, 1);
    var talkers = city.citizens.filter(function (c) {
      return c.say && city.tick - c.sayAt < 4;
    }).sort(function (a, b) { return b.sayAt - a.sayAt; }).slice(0, 4).map(function (c) { return c.id; });

    /* ① 화면에 그릴 사람들 좌표 */
    var vis = [];
    city.citizens.forEach(function (c) {
      var p = dispPos[c.id] || (dispPos[c.id] = makeWalker(c));
      var w = worldOf(p.x, p.y);
      var s = projectWorld(w.x, w.y, cam);
      if (s.x < -60 || s.x > cam.viewW + 60 || s.y < -30 || s.y > cam.viewH + 30) return;
      var showName = cam.zoom > 1.15 || selectedId === c.id;
      var recentSay = c.say && city.tick - c.sayAt < 4 && talkers.indexOf(c.id) >= 0;
      if (!showName && !recentSay) return;
      vis.push({ c: c, x: s.x, y: s.y, showName: showName, recentSay: recentSay });
    });

    /* ② 말풍선 — 이미 놓인 말풍선 사각형과 겹치면 위로 한 단씩 올려 그린다 */
    var bubbles = [];
    ctx.font = "700 9.5px sans-serif";
    vis.forEach(function (it) {
      if (!it.recentSay) return;
      var text = String(it.c.say).slice(0, 34);
      var w = Math.min(150, ctx.measureText(text).width + 14);
      bubbles.push({
        ref: it, text: text, w: w, h: 18, sayAt: it.c.sayAt,
        x: it.x, y: it.y - (it.showName ? 20 : 26)
      });
    });
    bubbles.sort(function (a, b) { return b.sayAt - a.sayAt; });
    var laid = layoutBubbleBoxes(bubbles, cam.viewW, cam.viewH);
    var obstacles = [];
    bubbles.forEach(function (b, i) {
      var r = laid[i];
      b.rect = r.rect; b.bx = r.x; b.top = r.rect.t; b.w = r.rect.r - r.rect.l;
      obstacles.push(r.rect);
    });

    /* ③ 이름표 — 말풍선·앞선 이름표와 겹치면 이번 프레임은 쉼 */
    var named = [];
    vis.forEach(function (it) {
      if (!it.showName) return;
      ctx.font = "800 " + Math.max(8, 9 * Math.min(1.25, cam.zoom)) + "px sans-serif";
      var md = (typeof moodOf === "function") ? moodOf(it.c) : null;
      it.name = (md ? md.emoji + " " : "") + it.c.name;
      it.tw = ctx.measureText(it.name).width;
      it.nameRect = { l: it.x - it.tw / 2 - 4, r: it.x + it.tw / 2 + 4, t: it.y + 5, b: it.y + 16 };
      named.push(it);
    });
    named.sort(function (a, b) { return (b.c.id === selectedId ? 1 : 0) - (a.c.id === selectedId ? 1 : 0); });
    named.forEach(function (it) {
      var free = selectedId === it.c.id || fitsLabelBox(it.nameRect, obstacles, 2);
      it.drawName = free;
      if (free) obstacles.push(it.nameRect);
    });

    /* ④ 그리기: 이름표 → 말풍선(맨 위) → 생각 중 */
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    named.forEach(function (it) {
      if (!it.drawName) return;
      var ny = it.nameRect.t + (it.nameRect.b - it.nameRect.t) / 2;
      ctx.fillStyle = "rgba(4,20,26,.55)";
      roundRect(it.nameRect.l, it.nameRect.t, it.nameRect.r - it.nameRect.l, it.nameRect.b - it.nameRect.t, 5); ctx.fill();
      ctx.fillStyle = "rgba(235,253,255,.95)";
      ctx.fillText(it.name, it.x, ny);
    });
    bubbles.forEach(function (b) {
      var it = b.ref;
      ctx.fillStyle = "rgba(247,255,253,.95)";
      roundRect(b.bx - b.w / 2, b.top, b.w, 18, 8); ctx.fill();
      var tx = clamp(it.x, b.bx - b.w / 2 + 8, b.bx + b.w / 2 - 8);
      ctx.beginPath();
      ctx.moveTo(tx - 4, b.top + 17); ctx.lineTo(b.bx + (tx - b.bx) * 0.5, b.top + 23); ctx.lineTo(tx + 4, b.top + 17);
      ctx.fill();
      ctx.fillStyle = "#0a2a2c";
      ctx.fillText(b.text, b.bx, b.top + 9);
    });
    vis.forEach(function (it) {
      if (!it.c.thinking) return;
      ctx.font = "700 9px sans-serif";
      ctx.fillStyle = "rgba(10,30,34,.7)";
      roundRect(it.x + 8, it.y - 56, 16, 12, 5); ctx.fill();
      ctx.fillStyle = "#ffe08a";
      ctx.fillText("🧠", it.x + 16, it.y - 50);
    });
  }

  /* ══════════════════ 날씨 효과 ══════════════════ */
  function drawWeatherFx(t, dt, sun) {
    var w = cam.viewW, h = cam.viewH;
    if (city.weather === "rain" || city.weather === "typhoon") {
      var slant = city.weather === "typhoon" ? 0.22 : 0.06;
      var speed = city.weather === "typhoon" ? 1.7 : 1.15;
      ctx.save();
      ctx.strokeStyle = city.weather === "typhoon" ? "rgba(186,220,255,.55)" : "rgba(196,224,255,.48)";
      ctx.lineWidth = city.weather === "typhoon" ? 1.5 : 1.1;
      particles.rain.forEach(function (d) {
        d.y += d.v * dt * speed;
        d.x += slant * dt;
        if (d.y > 1.04) { d.y = -0.04; d.x = Math.random(); }
        if (d.x > 1.04) d.x -= 1.08;
        var x = d.x * w, y = d.y * h;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 2.4 - slant * 10, y + 13 * d.l); ctx.stroke();
      });
      particles.splash.forEach(function (s) {
        s.life -= dt * 1.6;
        if (s.life <= 0) { s.life = 1; s.x = Math.random(); s.y = 0.42 + Math.random() * 0.54; }
        var r = (1 - s.life) * 5.5;
        ctx.strokeStyle = "rgba(220,238,255," + (s.life * 0.32).toFixed(2) + ")";
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(s.x * w, s.y * h, r, r * 0.4, 0, 0, 7); ctx.stroke();
      });
      ctx.restore();
      if (city.weather === "typhoon") {
        nextBolt -= dt * 1000;
        if (nextBolt <= 0) {
          nextBolt = 3800 + Math.random() * 5200;
          flash = 1; boltLife = 1; boltPath = makeBolt();
        }
      }
    }
    if (flash > 0) {
      ctx.fillStyle = "rgba(230,245,255," + (flash * 0.40).toFixed(3) + ")";
      ctx.fillRect(0, 0, w, h);
      if (boltLife > 0.3 && boltPath) {
        ctx.save();
        ctx.strokeStyle = "rgba(255,255,255,.92)";
        ctx.lineWidth = 2.2;
        ctx.shadowColor = "#bfe6ff"; ctx.shadowBlur = 12;
        ctx.beginPath();
        for (var b = 0; b < boltPath.length; b++) {
          var p = boltPath[b];
          b ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
        }
        ctx.stroke();
        ctx.restore();
      }
      flash = Math.max(0, flash - dt * 2.4);
      boltLife = Math.max(0, boltLife - dt * 1.6);
    }
    /* 하늘에서 내려온 재료 낙하 연출 */
    for (var i = skyDrops.length - 1; i >= 0; i--) {
      var d = skyDrops[i];
      d.t += dt;
      var k = clamp(d.t / 0.7, 0, 1);
      var x = d.x * w, y = lerp(-20, d.y * h, k * k);
      ctx.globalAlpha = 1 - Math.max(0, k - 0.85) * 4;
      ctx.font = "16px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(d.emoji, x, y);
      ctx.globalAlpha = 1;
      if (d.t > 1.1) skyDrops.splice(i, 1);
    }
  }

  function makeBolt() {
    var x = cam.viewW * (0.3 + Math.random() * 0.45);
    var y = cam.viewH * 0.06;
    var pts = [{ x: x, y: y }];
    var cur = { x: x, y: y };
    var segs = 5 + Math.floor(Math.random() * 3);
    for (var i = 0; i < segs; i++) {
      cur = { x: cur.x + (Math.random() - 0.5) * 26, y: cur.y + cam.viewH * 0.055 };
      pts.push(cur);
    }
    return pts;
  }

  /* ══════════════════ 밤의 빛 ══════════════════ */
  function drawNightGlow(t, sun) {
    var glow = sun.lampGlow;
    if (glow < 0.05) return;
    ctx.save();
    var margin = 120;

    function glowAt(gx, gy, height, radius, color, strength) {
      var w = worldOf(gx, gy);
      var p = projectWorld(w.x, w.y - height, cam);
      if (p.x < -margin || p.x > cam.viewW + margin || p.y < -margin || p.y > cam.viewH + margin) return;
      var r = radius * cam.zoom;
      var g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      g.addColorStop(0, "rgba(" + color + "," + (strength * glow).toFixed(3) + ")");
      g.addColorStop(0.5, "rgba(" + color + "," + (strength * glow * 0.35).toFixed(3) + ")");
      g.addColorStop(1, "rgba(" + color + ",0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.fill();
    }
    function poolAt(gx, gy, radius, color, strength) {
      var w = worldOf(gx, gy);
      var p = projectWorld(w.x, w.y, cam);
      if (p.x < -margin || p.x > cam.viewW + margin || p.y < -margin || p.y > cam.viewH + margin) return;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(1, 0.52);
      var g = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * cam.zoom);
      g.addColorStop(0, "rgba(" + color + "," + (strength * glow).toFixed(3) + ")");
      g.addColorStop(0.65, "rgba(" + color + "," + (strength * glow * 0.25).toFixed(3) + ")");
      g.addColorStop(1, "rgba(" + color + ",0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, radius * cam.zoom, 0, 7); ctx.fill();
      ctx.restore();
    }

    for (var i = 0; i < city.structures.length; i++) {
      var s = city.structures[i];
      if (s.kind === "campfire") { glowAt(s.gx, s.gy, 6, 52, "255,170,80", 0.75); poolAt(s.gx, s.gy, 42, "255,170,80", 0.32); }
      else if (s.kind === "hearth") { glowAt(s.gx, s.gy, 10, 46, "255,160,70", 0.58); poolAt(s.gx, s.gy, 34, "255,160,70", 0.22); }
      else if (s.kind === "hut") { glowAt(s.gx, s.gy, 12, 28, "255,208,130", 0.42); }
      else if (s.kind === "cabin") { glowAt(s.gx, s.gy, 16, 34, "255,214,150", 0.52); poolAt(s.gx, s.gy, 24, "255,200,120", 0.10); }
      else if (s.kind === "raft" || s.kind === "dock") glowAt(s.gx, s.gy, 6, 16, "255,220,150", 0.40);
      else if (s.kind === "statue") glowAt(s.gx, s.gy, 26, 18, "210,230,255", 0.25);
    }
    /* 횃불 든 시민 */
    city.citizens.forEach(function (c) {
      if (!knowsTech(c, "torch")) return;
      var p = dispPos[c.id] || (dispPos[c.id] = makeWalker(c));
      glowAt(p.x, p.y, 17, 30, "255,190,110", 0.34);
    });
    /* 연못·바다 달빛 */
    for (var gy = 0; gy < GRID; gy++) {
      for (var gx = 0; gx < GRID; gx++) {
        if (!isWater(city, gx, gy)) continue;
        var ww = worldOf(gx, gy);
        var pp = projectWorld(ww.x, ww.y, cam);
        if (pp.x < -margin || pp.x > cam.viewW + margin || pp.y < -margin || pp.y > cam.viewH + margin) continue;
        ctx.fillStyle = "rgba(220,235,255," + (0.035 + 0.035 * Math.sin(t * 1.4 + gx + gy)).toFixed(3) + ")";
        ctx.beginPath(); ctx.ellipse(pp.x, pp.y, 11 * cam.zoom, 2.6 * cam.zoom, 0, 0, 7); ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawVignette() {
    var w = cam.viewW, h = cam.viewH;
    var vg = ctx.createRadialGradient(w / 2, h * 0.5, Math.min(w, h) * 0.42, w / 2, h * 0.5, Math.max(w, h) * 0.82);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,.26)");
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
  }

  function drawSunWash(sun) {
    if (sun.elevation < 0.02) return;
    var w = cam.viewW, h = cam.viewH;
    var sx = w * (0.5 + sun.azimuth * 0.36);
    var sy = h * (0.36 - sun.elevation * 0.28);
    var strength = 0.04 + (1 - sun.elevation) * 0.12;
    var col = sun.elevation < 0.45 ? "255,168,104" : "255,242,208";
    var g = ctx.createRadialGradient(sx, sy, 8, sx, sy, Math.max(w, h) * 0.95);
    g.addColorStop(0, "rgba(" + col + "," + strength.toFixed(3) + ")");
    g.addColorStop(0.55, "rgba(" + col + "," + (strength * 0.22).toFixed(3) + ")");
    g.addColorStop(1, "rgba(" + col + ",0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  /* ══════════════════ 프레임 루프 ══════════════════ */
  function displayClock(now) {
    if (!city.autoTime) return city.clock;
    var extra = (now - lastTickAt) / TICK_MS * MINUTES_PER_TICK;
    return normalizeClock(city.clock + clamp(extra, 0, MINUTES_PER_TICK));
  }

  function frame(now) {
    window.__frameCount = (window.__frameCount || 0) + 1;
    var rawDt = (now - lastFrame) / 1000 || 0.016;
    var dt = Math.min(0.05, rawDt);
    lastFrame = now;
    var t = now / 1000;
    var clock = displayClock(now);
    var sun = sunAt(clock);
    var pal = skyPalette(clock);

    AMB.r = pal.amb[0]; AMB.g = pal.amb[1]; AMB.b = pal.amb[2];
    AMB.a = sun.phase === "night" ? Math.max(pal.alpha, 0.30) : pal.alpha;
    ambKey = sun.phase + "|" + Math.round(pal.alpha * 40) + "|" + pal.amb[0] + "," + pal.amb[1] + "," + pal.amb[2];

    updateDisp(Math.min(0.3, rawDt));   // 느린 기기(10fps)에서도 걸음이 논리 이동을 놓치지 않게

    if (use3d && gl3d) {
      /* Three.js 장난감 디오라마 — 2D 캔버스는 잠시 숨는다 */
      gl3d.frame(t, sun, clock, dt);
    } else {
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      drawSky(t, sun, pal);
      drawOcean(t, sun, pal);

      ctx.save();
      ctx.translate(cam.viewW / 2 + cam.panX * cam.zoom, cam.viewH / 2 + cam.panY * cam.zoom);
      ctx.scale(cam.zoom, cam.zoom);
      drawGround(t, sun);
      drawEntities(t, sun);
      if (hoverTile && tool) drawTileHighlight(hoverTile, t);
      ctx.restore();

      drawWeatherFx(t, dt, sun);
      drawSunWash(sun);
      drawNightGlow(t, sun);
      drawVignette();
      drawLabels(t, sun);
    }

    if (now - miniTimer > 380) { miniTimer = now; drawMinimap(); }

    fpsAcc += dt; fpsN++;
    if (now - lastQualityCheck > 2200) {
      var avgMs = fpsAcc / Math.max(1, fpsN) * 1000;
      if (!NO_ADAPT && avgMs > 19.5 && DPR > DPR_MIN) { DPR = Math.max(DPR_MIN, DPR - 0.25); applyCanvasSize(); }
      else if (!NO_ADAPT && avgMs < 13.5 && DPR < DPR_TARGET) { DPR = Math.min(DPR_TARGET, DPR + 0.25); applyCanvasSize(); }
      fpsAcc = 0; fpsN = 0; lastQualityCheck = now;
    }
    requestAnimationFrame(frame);
  }

  function drawEntities(t, sun) {
    var list = [];
    city.nature.forEach(function (n) { list.push({ z: n.gx + n.gy, kind: "nature", obj: n, gy: n.gy, gx: n.gx }); });
    city.structures.forEach(function (s) { list.push({ z: s.gx + s.gy, kind: "struct", obj: s, gy: s.gy, gx: s.gx }); });
    city.items.forEach(function (it) { list.push({ z: it.gx + it.gy + 0.2, kind: "item", obj: it, gy: it.gy, gx: it.gx }); });
    (city.animals || []).forEach(function (a) {
      var p = animalDisp[a.id] || a;
      list.push({ z: p.x + p.y + 0.3, kind: "animal", obj: a, gy: p.y, gx: p.x });
    });
    (city.tribes || []).forEach(function (tb) {
      if (!tb.center) return;
      list.push({ z: tb.center.gx + tb.center.gy + 0.35, kind: "flag", obj: tb, gy: tb.center.gy, gx: tb.center.gx });
    });
    city.citizens.forEach(function (c) {
      var p = dispPos[c.id] || (dispPos[c.id] = makeWalker(c));
      list.push({ z: p.x + p.y + 0.4, kind: "cit", obj: c, gy: p.y, gx: p.x });
    });
    list.sort(function (a, b) {
      if (a.z !== b.z) return a.z - b.z;
      return a.gx - b.gx;
    });
    list.forEach(function (e) {
      if (e.kind === "nature") drawNature(e.obj, t, sun);
      else if (e.kind === "struct") drawStructure(e.obj, t, sun);
      else if (e.kind === "item") drawItem(e.obj, t, sun);
      else if (e.kind === "animal") drawAnimal(e.obj, t, sun);
      else if (e.kind === "flag") drawTribeFlag(e.obj, t, sun);
      else drawCitizen(e.obj, t, sun);
    });
  }

  function drawTileHighlight(tile, t) {
    var w = worldOf(tile.gx, tile.gy);
    var pulse = 0.55 + 0.45 * Math.sin(t * 5);
    diamondPath(w.x, w.y, TILE_W / 2 - 1.5, TILE_H / 2 - 1.5);
    ctx.fillStyle = "rgba(94,234,212," + (0.14 + 0.09 * pulse).toFixed(3) + ")";
    ctx.fill();
    ctx.strokeStyle = "rgba(150,255,240," + (0.6 + 0.3 * pulse).toFixed(3) + ")";
    ctx.lineWidth = 2 / cam.zoom;
    ctx.stroke();
  }

  function updateDisp(dt) {
    var seen = {};
    for (var i = 0; i < city.citizens.length; i++) {
      var c = city.citizens[i];
      var w = dispPos[c.id];
      if (!w) w = dispPos[c.id] = makeWalker(c);
      stepWalker(w, c, city, dt);
      seen[c.id] = true;
    }
    Object.keys(dispPos).forEach(function (id) { if (!seen[id]) delete dispPos[id]; });
  }

  /* ══════════════════ 미니맵 ══════════════════ */
  function drawMinimap() {
    if (!mctx || !mini || $("minimapCard").classList.contains("folded")) return;
    var size = 96, px = size / GRID, pad = 4;
    mctx.setTransform(1, 0, 0, 1, 0, 0);
    mctx.clearRect(0, 0, mini.width, mini.height);
    var scale = mini.width / (size + pad * 2);
    mctx.scale(scale, scale);
    mctx.translate(pad, pad);
    mctx.fillStyle = "#166a8c";
    mctx.fillRect(0, 0, size, size);
    for (var gy = 0; gy < GRID; gy++) {
      for (var gx = 0; gx < GRID; gx++) {
        var tt = terrainAt(city, gx, gy);
        var c = tt === "~" ? "#1d7fa4" : tt === "w" ? "#3fb6c9" : tt === "o" ? "#4fb9a8" :
          tt === "s" ? "#e6d3a2" : tt === "h" ? "#86b96a" : tt === "r" ? "#9a9c93" :
          tt === "," ? "#86c571" : "#6fae62";
        mctx.fillStyle = c;
        mctx.fillRect(gx * px, gy * px, px + 0.6, px + 0.6);
      }
    }
    for (var i = 0; i < city.nature.length; i++) {
      var n = city.nature[i];
      if (n.kind !== "palm" && n.kind !== "boulder") continue;
      mctx.fillStyle = n.kind === "palm" ? "#2f7d55" : "#6f7168";
      mctx.fillRect(n.gx * px + 1.4, n.gy * px + 1.4, px - 2.2, px - 2.2);
    }
    for (var j = 0; j < city.structures.length; j++) {
      var s = city.structures[j];
      mctx.fillStyle = s.kind === "house" ? "#ffd9a0" : s.kind === "monument" ? "#cfd4cc" :
        s.kind === "cabin" ? "#ffe6b8" : s.kind === "hut" ? "#e8d2a4" :
        s.kind === "campfire" ? "#ff9d5c" : s.kind === "statue" ? "#cfd4cc" : "#ffe0a0";
      mctx.fillRect(s.gx * px + 0.6, s.gy * px + 0.6, px - 1.2, px - 1.2);
    }
    (city.farms || []).forEach(function (f) {
      mctx.fillStyle = "#8d5f3c";
      mctx.fillRect(f.gx * px + 0.8, f.gy * px + 0.8, px - 1.6, px - 1.6);
    });
    (city.animals || []).forEach(function (a) {
      mctx.fillStyle = a.kind === "boar" ? "#5d4a3f" : a.kind === "deer" ? "#a9713f" : "#f4ecdf";
      mctx.beginPath(); mctx.arc(a.gx * px + px / 2, a.gy * px + px / 2, 1.1, 0, 7); mctx.fill();
    });
    (city.tribes || []).forEach(function (tb) {
      if (!tb.center) return;
      mctx.fillStyle = tb.color;
      mctx.fillRect(tb.center.gx * px, tb.center.gy * px, px * 0.8, px * 0.8);
    });
    for (var k = 0; k < city.citizens.length; k++) {
      var c2 = city.citizens[k];
      var wp = dispPos[c2.id] || c2;
      mctx.fillStyle = c2.color;
      mctx.beginPath();
      mctx.arc(wp.x * px + px / 2, wp.y * px + px / 2, 1.7, 0, 7);
      mctx.fill();
      mctx.strokeStyle = "rgba(255,255,255,.8)";
      mctx.lineWidth = 0.5;
      mctx.stroke();
    }
    if (!use3d) {
      var cxw = -cam.panX, cyw = -cam.panY;
      var hwWorld = cam.viewW / 2 / cam.zoom, hhWorld = cam.viewH / 2 / cam.zoom;
      var corners = [
        [cxw - hwWorld, cyw - hhWorld], [cxw + hwWorld, cyw - hhWorld],
        [cxw - hwWorld, cyw + hhWorld], [cxw + hwWorld, cyw + hhWorld]
      ];
      var minGx = 99, maxGx = -99, minGy = 99, maxGy = -99;
      for (var q = 0; q < 4; q++) {
        var tx = corners[q][0] / TILE_W + corners[q][1] / TILE_H;
        var ty = corners[q][1] / TILE_H - corners[q][0] / TILE_W;
        minGx = Math.min(minGx, tx); maxGx = Math.max(maxGx, tx);
        minGy = Math.min(minGy, ty); maxGy = Math.max(maxGy, ty);
      }
      var rx0 = clamp(minGx / GRID * size, 0, size);
      var ry0 = clamp(minGy / GRID * size, 0, size);
      var rx1 = clamp(maxGx / GRID * size, 0, size);
      var ry1 = clamp(maxGy / GRID * size, 0, size);
      mctx.strokeStyle = "rgba(120,255,235,.95)";
      mctx.lineWidth = 1.6;
      mctx.strokeRect(rx0, ry0, Math.max(8, rx1 - rx0), Math.max(8, ry1 - ry0));
    }
    var sn = sunAt(displayClock(performance.now()));
    var night = clamp((0.18 - sn.elevation) / 0.35, 0, 1);
    if (night > 0.15) {
      mctx.fillStyle = "rgba(8,18,40," + (0.38 * night).toFixed(2) + ")";
      mctx.fillRect(0, 0, size, size);
    }
  }

  function miniPick(clientX, clientY) {
    var r = mini.getBoundingClientRect();
    var size = 96, pad = 4;
    var x = (clientX - r.left) / r.width * (size + pad * 2) - pad;
    var y = (clientY - r.top) / r.height * (size + pad * 2) - pad;
    var gx = clamp(Math.floor(x / size * GRID), 0, GRID - 1);
    var gy = clamp(Math.floor(y / size * GRID), 0, GRID - 1);
    focusTile(gx, gy, Math.max(0.9, cam.baseZoom * 1.7));
  }

  /* ══════════════════ 입력 ══════════════════ */
  var pointers = new Map();
  var drag = { active: false, moved: 0, sx: 0, sy: 0, startPanX: 0, startPanY: 0 };
  var pinch = null;

  function localPoint(e) {
    var r = stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  stage.addEventListener("pointerdown", function (e) {
    if (e.target.closest("button") || e.target.closest("#minimapCard")) return;
    if (use3d && gl3d) {
      var p3 = localPoint(e);
      gl3d.pointerDown(p3.x, p3.y, e.pointerId);
      try { stage.setPointerCapture(e.pointerId); } catch (err) {}
      return;
    }
    var p = localPoint(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 1) {
      drag.active = true; drag.moved = 0;
      drag.sx = p.x; drag.sy = p.y;
      drag.startPanX = cam.panX; drag.startPanY = cam.panY;
      try { stage.setPointerCapture(e.pointerId); } catch (err) {}
    } else if (pointers.size === 2) {
      var pts = Array.from(pointers.values());
      var mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      var wpt = screenToWorld(mid.x, mid.y);
      pinch = { dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), zoom: cam.zoom, mid: mid, world: wpt };
      drag.active = false;
    }
  });

  stage.addEventListener("pointermove", function (e) {
    if (use3d && gl3d) {
      var q3 = localPoint(e);
      gl3d.pointerMove(q3.x, q3.y, e.pointerId);
      return;
    }
    var p = localPoint(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
    if (pointers.size === 2 && pinch) {
      var pts = Array.from(pointers.values());
      var dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      var mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      var z = clamp(pinch.zoom * (dist / Math.max(1, pinch.dist)), cam.minZoom, cam.maxZoom);
      cam.zoom = z;
      cam.panX = (mid.x - cam.viewW / 2) / z - pinch.world.x;
      cam.panY = (mid.y - cam.viewH / 2) / z - pinch.world.y;
      return;
    }
    if (!drag.active) return;
    var dx = p.x - drag.sx, dy = p.y - drag.sy;
    drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
    if (drag.moved > 5) {
      cam.panX = drag.startPanX + dx / cam.zoom;
      cam.panY = drag.startPanY + dy / cam.zoom;
      hoverTile = null;
    } else {
      hoverTile = tileUnder(p.x, p.y);
      if (hoverTile && !inBounds(hoverTile.gx, hoverTile.gy)) hoverTile = null;
    }
  });

  function endPointer(e) {
    if (use3d && gl3d) {
      var q3 = localPoint(e);
      gl3d.pointerUp(q3.x, q3.y, e.pointerId);
      return;
    }
    var p = localPoint(e);
    var wasTap = drag.active && drag.moved < 7;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) {
      if (wasTap) handleTap(p.x, p.y);
      drag.active = false;
    }
  }
  stage.addEventListener("pointerup", endPointer);
  stage.addEventListener("pointercancel", function (e) {
    if (use3d && gl3d) { gl3d.pointerUp(0, 0, e.pointerId, true); return; }
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) drag.active = false;
  });
  stage.addEventListener("wheel", function (e) {
    e.preventDefault();
    if (use3d && gl3d) {
      var w3 = localPoint(e);
      gl3d.wheel(e.deltaY, w3.x, w3.y);
      return;
    }
    var p = localPoint(e);
    var before = screenToWorld(p.x, p.y);
    var z = clamp(cam.zoom * (e.deltaY > 0 ? 0.9 : 1.1), cam.minZoom, cam.maxZoom);
    cam.zoom = z;
    cam.panX = (p.x - cam.viewW / 2) / z - before.x;
    cam.panY = (p.y - cam.viewH / 2) / z - before.y;
  }, { passive: false });

  /* 모바일 — 기본 스크롤·더블탭 확대·길게 누르기 메뉴를 막는다.
     CSS touch-action:none 과 함께 걸어야 안드로이드 크롬에서 제스처가
     pointercancel 로 끊기지 않고 끝까지 들어온다. */
  function blockTouch(e) {
    if (e.target && e.target.closest && (e.target.closest("button") || e.target.closest("#minimapCard"))) return;
    if (e.cancelable) e.preventDefault();
  }
  stage.addEventListener("touchstart", blockTouch, { passive: false });
  stage.addEventListener("touchmove", blockTouch, { passive: false });
  stage.addEventListener("gesturestart", blockTouch, { passive: false });
  stage.addEventListener("dblclick", function (e) { e.preventDefault(); }, { passive: false });

  function screenToWorld(sx, sy) {
    return { x: (sx - cam.viewW / 2) / cam.zoom - cam.panX,
             y: (sy - cam.viewH / 2) / cam.zoom - cam.panY };
  }
  function tileUnder(sx, sy) { return tileFromScreen(sx, sy, cam); }

  function citizenNear(sx, sy) {
    var best = null, bestD = 20;
    for (var i = 0; i < city.citizens.length; i++) {
      var c = city.citizens[i];
      var p = dispPos[c.id] || (dispPos[c.id] = makeWalker(c));
      var w = worldOf(p.x, p.y);
      var s = projectWorld(w.x, w.y, cam);
      var hy = s.y - 22 * cam.zoom;
      var d = Math.hypot(sx - s.x, sy - hy);
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }

  function handleTap(sx, sy) {
    if (use3d && gl3d) {
      var hit = gl3d.pick(sx, sy);
      if (!hit) return;
      if (hit.citizenId) {
        var c3 = findCitizen(city, hit.citizenId);
        if (c3) openCitizen(c3);
        return;
      }
      if (typeof hit.gx === "number") tapTile(hit.gx, hit.gy);
      return;
    }
    var c = citizenNear(sx, sy);
    if (c) { openCitizen(c); return; }
    var tile = tileUnder(sx, sy);
    if (!tile || !inBounds(tile.gx, tile.gy)) return;
    tapTile(tile.gx, tile.gy);
  }

  /* 2D·3D 공통 — 한 칸을 탭했을 때 (재료 투하 / 지형 도구 / 설명) */
  function tapTile(gx, gy) {
    if (tool && tool.kind === "mat") {
      var res = dropMaterial(city, tool.id, gx, gy, tool.extra || {});
      if (res.ok) {
        skyDrops.push({ x: 0.5, y: 0.5, emoji: res.item.emoji, t: 0 });
        toast(res.item.emoji + " " + res.item.name + " 투하! (" + gx + "," + gy + ")");
        nudgeCitizensTo(res.item);
        saveSoon(); updateAll();
      } else toast(res.reason);
      return;
    }
    if (tool && tool.kind === "farm") {
      var cf = createFarm(city, gx, gy, "창조주", pick(islandRng, CROP_ORDER));
      if (cf) {
        toast("🌾 밭이 생겼어요! AI들이 씨앗을 심고 수확합니다"); saveSoon(); updateAll();
      } else toast("여기에는 밭을 만들 수 없어요 (풀·들꽃·언덕 칸에만)");
      return;
    }
    if (tool && tool.kind === "terrain") {
      var r;
      if (tool.id === "pond") r = digPond(city, gx, gy);
      else if (tool.id === "erase") r = removeAt(city, gx, gy);
      else r = placeNature(city, tool.id, gx, gy);
      if (r.ok) {
        toast(tool.id === "erase" ? "🧽 지웠어요" : (NATURE_KINDS[tool.id] ? NATURE_KINDS[tool.id].emoji + " " + NATURE_KINDS[tool.id].name + " 심음!" : "💧 연못을 팠어요"));
        saveSoon(); updateAll();
      } else toast(r.reason);
      return;
    }
    var s = structureAt(city, gx, gy);
    if (s) toast((STRUCTURE_KINDS[s.kind] || {}).emoji + " " + (STRUCTURE_KINDS[s.kind] || {}).name + " · " + structureNote(s));
    else {
      var n = natureAt(city, gx, gy);
      if (n) toast(NATURE_KINDS[n.kind].emoji + " " + NATURE_KINDS[n.kind].name + " · " + NATURE_KINDS[n.kind].desc);
      else {
        var fm2 = farmAt(city, gx, gy);
        var an2 = animalAt(city, gx, gy);
        if (fm2) {
          var cb = cropDef(fm2.crop);
          toast("🌾 " + cb.emoji + " " + cb.name + " 밭 · " + stageName(fm2.stage));
        } else if (an2) {
          var ab = ANIMAL_KINDS[an2.kind];
          toast(ab.emoji + " 야생 " + ab.name + " · 사냥하면 🥩 고기와 🟫 가죽을 얻습니다");
        } else toast(districtAt(city, gx, gy));
      }
    }
  }

  function structureNote(s) {
    var k = STRUCTURE_KINDS[s.kind];
    if (s.kind === "campfire") return "AI들이 모여드는 불 · 밤을 밝힙니다";
    if (s.kind === "hearth") return "비가 와도 꺼지지 않는 화덕";
    if (s.kind === "hut") return "비·밤을 피하는 첫 지붕";
    if (s.kind === "cabin") return "돌을 채워 튼튼하게 키운 집";
    if (s.kind === "house") {
      var hd = HOUSE_STYLES[s.style] || HOUSE_STYLES.leaf;
      var owner = s.owner ? findCitizen(city, s.owner) : null;
      return (owner ? owner.emoji + owner.name + "의 " : "") + hd.name + " · 지은 사람마다 모양이 다르다";
    }
    if (s.kind === "monument") {
      var md = MONUMENTS[s.style] || MONUMENTS.stone_tower;
      return md.emoji + " " + md.name + " · " + md.desc + (s.by ? " (" + s.by + " 작)" : "");
    }
    if (s.kind === "raft") return "바다로 나가 노는 뗏목";
    if (s.kind === "statue") return "섬의 첫 기념비";
    if (s.kind === "hoop") return "공을 던져 넣는 놀이터";
    if (s.kind === "dock") return "뗏목을 대는 나무 부두";
    return k ? k.name : "";
  }

  function nudgeCitizensTo(item) {
    for (var i = 0; i < city.citizens.length; i++) {
      var c = city.citizens[i];
      if (c.pending) continue;
      var d = dist(c, item);
      if (d <= 4 && materialTotal(c) < 8) {
        c.say = pick(islandRng, ["우와, 저거 뭐야?", "저기 뭔가 떨어졌어!", "내가 먼저 갈게!"]);
        c.sayAt = city.tick;
        queueAction(city, c, { action: "pickup", target: { gx: item.gx, gy: item.gy }, itemId: item.id });
      }
    }
  }

  /* ══════════════════ 시뮬레이션 루프 ══════════════════ */
  var running = true;
  var loopTimer = 0;
  function tickLoop() {
    if (!running) return;
    maybeLiveTurn();
    maybeChatTurn();
    var events = stepIsland(city, islandRng);
    if (events.length) saveSoon();
    lastTickAt = performance.now();
    updateAll();
    loopTimer = setTimeout(tickLoop, TICK_MS);
  }

  /* API 두뇌 시민끼리 실제 LLM 티키타카 — 가끔 한 쌍 */
  var chatBusy = false;
  function maybeChatTurn() {
    if (chatBusy || liveBusy || city.tick % 9 !== 0) return;
    var live = city.citizens.filter(brainActive);
    if (live.length < 1) return;
    var a = null, b = null;
    for (var i = 0; i < live.length && !a; i++) {
      for (var j = 0; j < city.citizens.length; j++) {
        var o = city.citizens[j];
        if (o.id === live[i].id) continue;
        if (dist(live[i], o) <= 3) { a = live[i]; b = o; break; }
      }
    }
    if (!a) { a = live[Math.floor(Math.random() * live.length)]; b = nearestCitizen(city, a); }
    if (!a || !b) return;
    chatBusy = true;
    var prompt = buildChatPrompt(a, b, city);
    callCitizenAI(a, prompt.system, prompt.user).then(function (text) {
      var res = parseChatResponse(text);
      if (!res.ok) return;
      applyChatResponse(city, a, b, res);
      saveSoon(); updateAll();
    }).catch(function () {
      /* 실패는 조용히 — 데모 대화가 계속된다 */
    }).finally(function () { chatBusy = false; });
  }

  function maybeLiveTurn() {
    var active = city.citizens.filter(function (c) { return brainActive(c) && !c.pending && !c.thinking && city.tick >= (c.apiFallbackUntil || 0); });
    if (!active.length) return;
    var c = active[apiTurn % active.length];
    apiTurn++;
    if (liveBusy) return;
    liveBusy = true;
    c.thinking = true;
    var prompt = buildBrainPrompt(c, city);
    callCitizenAI(c, prompt.system, prompt.user).then(function (text) {
      var a = parseBrainResponse(text);
      if (!a.ok) {
        addLog(city, "🧠 " + c.name + "의 응답을 JSON으로 읽지 못해 데모 판단으로 대신합니다.", "🧠", "fail");
        queueAction(city, c, decideDemoAction(c, city, islandRng));
        return;
      }
      if (a.action === "experiment" && (!a.mats || a.mats.length < 2 || !canUseMats(c, a.mats))) {
        var ch = chooseExperiment(city, c, islandRng);
        if (ch) a.mats = ch.mats;
      }
      if (a.action === "experiment" && a.mats && a.mats.some(function (m) { return !MATERIALS[m] && !city.customMats[m]; }) && a.invent) {
        /* 커스텀 조합 이름 반영은 실험 실행 뒤에 한다 */
      }
      queueAction(city, c, a);
      c.apiFallbackUntil = 0;
      addLog(city, "🧠 [" + brainLabel(c) + "] " + c.name + "의 판단 · " + (ACTION_LABEL[a.action] || a.action) +
        (a.memo ? " · " + a.memo : "") + (a.say ? " · “" + a.say + "”" : ""), "🧠", "brain");
      apiFailShown = false;
    }).catch(function (err) {
      c.thinking = false;
      c.apiFallbackUntil = city.tick + 45;
      queueAction(city, c, decideDemoAction(c, city, islandRng));
      if (!apiFailShown) {
        apiFailShown = true;
        toast("⚠️ " + brainLabel(c) + " 연결 실패 · 이 시민은 데모 두뇌로 계속합니다");
        addLog(city, "⚠️ " + c.name + "(" + brainLabel(c) + ") 연결 실패: " + (err && err.message ? err.message : "알 수 없는 오류"), "⚠️", "fail");
      }
    }).finally(function () {
      c.thinking = false;
      liveBusy = false;
    });
  }

  /* ══════════════════ AI 호출 (시민별 제공사 라우팅) ══════════════════ */
  function modelQueue(providerId, primary) {
    var q = [primary];
    var fb = FALLBACK[providerId] || [];
    for (var i = 0; i < fb.length; i++) if (fb[i] !== primary) q.push(fb[i]);
    return q;
  }
  function timeoutSignal(ms) {
    var ctl = new AbortController();
    var id = setTimeout(function () { ctl.abort(); }, ms);
    return { signal: ctl.signal, done: function () { clearTimeout(id); } };
  }
  function readJson(res, raw, label) {
    var data = null;
    try { data = JSON.parse(raw); } catch (e) {}
    if (!res.ok) {
      var msg = data && data.error && (data.error.message || data.error) || ("HTTP " + res.status);
      var err = new Error(label + " 오류: " + String(msg).slice(0, 120));
      err.status = res.status;
      return Promise.reject(err);
    }
    if (!data) return Promise.reject(new Error(label + " 응답을 해석하지 못했습니다"));
    return Promise.resolve(data);
  }
  function callCitizenAI(c, system, user) {
    var b = brainOf(c);
    var pid = b.provider;
    var queue = modelQueue(pid, b.model || PROVIDERS[pid].model);
    var lastErr = null;
    function next(i) {
      if (i >= queue.length) return Promise.reject(lastErr || new Error("AI 응답을 받지 못했습니다"));
      var trial = Object.assign({}, c, { brain: normalizeBrain({ mode: "api", provider: pid, model: queue[i], key: b.key }) });
      var req = buildBrainRequest(trial, system, user);
      if (!req.ok) return Promise.reject(new Error(req.reason || "요청을 만들 수 없습니다"));
      return callModel(req).catch(function (e) {
        lastErr = e;
        var st = e.status || 0;
        if (!(st === 404 || st === 429 || st === 503 || st === 500 || st === 0)) throw e;
        return next(i + 1);
      });
    }
    return next(0);
  }
  function callModel(req) {
    var t = timeoutSignal(14000);
    return fetch(req.url, { method: "POST", headers: req.headers, body: req.body, signal: t.signal })
      .then(function (res) { return res.text().then(function (raw) { return readJson(res, raw, req.label || req.provider); }); })
      .then(function (data) {
        var text = "";
        if (req.provider === "gemini") {
          var cand = data.candidates && data.candidates[0];
          var parts = cand && cand.content && cand.content.parts;
          text = parts ? parts.map(function (p) { return p.text || ""; }).join("") : "";
        } else if (req.provider === "claude") {
          text = (data.content || []).map(function (x) { return x.text || ""; }).join("");
        } else {
          text = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        }
        if (!text) throw new Error((req.label || req.provider) + "가 빈 응답을 보냈습니다");
        return text;
      })
      .catch(function (e) {
        if (e && e.name === "AbortError") { var err = new Error("응답 시간 초과(14초)"); err.status = 0; throw err; }
        throw e;
      })
      .finally(t.done);
  }

  /* ══════════════════ UI 그리기 ══════════════════ */
  function stripLeadEmoji(text) {
    var txt = String(text == null ? "" : text);
    var first = txt.charCodeAt(0);
    if ((first >= 0x1F000 && first <= 0x1FAFF) || (first >= 0x2600 && first <= 0x27BF) || (first >= 0x2B00 && first <= 0x2BFF)) {
      var i = 1;
      while (txt.charCodeAt(i) === 0xFE0F || txt.charCodeAt(i) === 0x200D) i++;
      return txt.slice(i).trim();
    }
    return txt;
  }
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (m) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m];
    });
  }
  function timeOf(ms) {
    var d = new Date(ms || Date.now());
    return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }

  function renderRail() {
    var rail = $("citizenRail");
    if (rail.children.length !== city.citizens.length) {
      var html = "";
      city.citizens.forEach(function (c) {
        html += '<button class="rail-btn" data-cit="' + c.id + '" title="' + escapeHtml(c.name) + '">' +
          '<span class="face">' + c.emoji + '</span>' +
          '<span class="brain-chip"></span>' +
          '<span class="mini-bar"><i style="width:' + Math.round(clamp(c.energy, 0, 100)) + '%"></i></span>' +
          '</button>';
      });
      rail.innerHTML = html;
    }
    city.citizens.forEach(function (c, i) {
      var b = rail.children[i];
      if (!b) return;
      if (b.dataset.cit !== c.id) b.dataset.cit = c.id;
      b.classList.toggle("active", selectedId === c.id);
      var face = b.querySelector(".face");
      if (face && face.textContent !== c.emoji) face.textContent = c.emoji;
      b.classList.toggle("thinking", !!c.thinking);
      var chip = b.querySelector(".brain-chip");
      var label = brainOf(c).mode === "api" ? BRAIN_PROVIDERS[brainOf(c).provider].short : "데모";
      if (chip && chip.textContent !== label) chip.textContent = label;
      if (chip) chip.classList.toggle("api", brainOf(c).mode === "api");
      var bar = b.querySelector(".mini-bar i");
      var wpc = Math.round(clamp(c.energy, 0, 100)) + "%";
      if (bar && bar.style.width !== wpc) bar.style.width = wpc;
    });
  }

  function renderSide() {
    var box = $("sideCitizens");
    if (!box) return;
    if (box.children.length !== city.citizens.length) {
      var html = "";
      city.citizens.forEach(function (c) {
        html += '<div class="side-cit" data-cit="' + c.id + '">' +
          '<span class="em">' + c.emoji + '</span>' +
          '<span class="nm"><b></b><small></small></span>' +
          '<span class="ebar"><i></i></span></div>';
      });
      box.innerHTML = html;
    }
    city.citizens.forEach(function (c, i) {
      var el = box.children[i];
      if (!el) return;
      if (el.dataset.cit !== c.id) el.dataset.cit = c.id;
      var em = el.querySelector(".em");
      if (em && em.textContent !== c.emoji) em.textContent = c.emoji;
      var nm = el.querySelector(".nm b");
      if (nm && nm.textContent !== c.name) nm.textContent = c.name;
      var sm = el.querySelector(".nm small");
      var line = (ACTION_STATUS[c.sleeping ? "sleep" : c.action] || "") + " " + (c.say || c.thought || "");
      if (sm && sm.textContent !== line) sm.textContent = line;
      var bar = el.querySelector(".ebar i");
      var wpc = Math.round(c.energy) + "%";
      if (bar && bar.style.width !== wpc) bar.style.width = wpc;
    });
  }

  function renderLog(el, count, filter) {
    if (!el) return;
    var items = city.log.filter(function (l) {
      if (!filter || filter === "all") return true;
      if (filter === "experiment") return l.kind === "experiment" || l.kind === "fail" || l.kind === "discover";
      return l.kind === filter;
    }).slice(-count).reverse();
    var html = "";
    items.forEach(function (l) {
      var txt = String(l.text || "");
      var ic = l.icon || "•";
      if (txt.indexOf(ic) === 0) txt = txt.slice(ic.length).trim();
      else txt = stripLeadEmoji(txt);
      html += '<div class="log-item ' + (l.kind || "") + '"><span class="ic">' + ic + '</span><span class="tx">' +
        escapeHtml(txt) + '</span><span class="tm">' + timeOf(l.t) + '</span></div>';
    });
    el.innerHTML = html || '<div class="empty">아직 기록이 없어요. AI들이 재료를 줍고 실험하기 시작하면 여기에 쌓입니다.</div>';
  }

  function renderCodexGrid() {
    var grid = $("codexGrid");
    if (!grid) return;
    var known = Object.keys(city.techs).length;
    var html = "";
    RECIPES.slice(0, 12).forEach(function (r) {
      var t = city.techs[r.id];
      html += '<div class="codex-chip ' + (t ? "on" : "") + '"><b>' + (t ? r.emoji : "❔") + '</b>' +
        '<span>' + escapeHtml(t ? r.name : "???") + '</span><small>' + (t ? "숙련 " + t.knowers.length + "명" : "미발견") + '</small></div>';
    });
    grid.innerHTML = html;
  }

  function renderCodexSheet() {
    var box = $("codexList");
    if (!box) return;
    var known = Object.keys(city.techs).length;
    $("codexSummary").textContent = "AI들이 " + city.stats.experiments + "번 실험해 " + known + "개의 기술을 터득했습니다 · 실패 " +
      city.stats.failures + "회 · 기술 전수 " + city.stats.teaches + "회 · 조형물 " + (city.artworks || []).length + "점";
    var html = "";
    if ((city.artworks || []).length) {
      html += '<div class="art-sec"><h4 style="font-size:11px;margin:6px 0 5px;color:#d9fff9">🗿 창작 조형물 ' + city.artworks.length + '점</h4>';
      html += artworkList(city).map(function (a) {
        return '<div class="codex-item on" style="margin-bottom:5px"><span class="ci-em">' + a.emoji + '</span>' +
          '<div class="ci-body"><b>' + escapeHtml(a.name) + '<em>🎨 창작</em></b>' +
          '<div class="ci-desc">' + escapeHtml(a.desc) + '</div>' +
          '<div class="ci-meta">' + escapeHtml(a.by || "?") + ' 작 · ' + (a.tick + 1) + '틱</div></div></div>';
      }).join("");
      html += '</div>';
    }
    RECIPES.forEach(function (r) {
      var t = city.techs[r.id];
      var names = t ? t.knowers.map(function (id) { var c = findCitizen(city, id); return c ? c.name : "?"; }).join(", ") : "";
      var first = t ? findCitizen(city, t.firstBy) : null;
      html += '<div class="codex-item ' + (t ? "on" : "") + '">' +
        '<span class="ci-em">' + (t ? r.emoji : "❔") + '</span>' +
        '<div class="ci-body"><b>' + (t ? escapeHtml(r.name) : "아직 모름") +
        '<em>' + TECH_KINDS[r.kind].icon + " " + TECH_KINDS[r.kind].label + '</em></b>' +
        '<div class="ci-formula">' + r.formula + '</div>' +
        '<div class="ci-desc">' + escapeHtml(t ? r.desc : "AI들이 이 조합을 아직 시도하지 않았습니다.") + '</div>' +
        (t ? '<div class="ci-meta">최초 발명 ' + (first ? first.emoji + " " + first.name : "?") + ' · ' + (t.firstTick + 1) + '틱 · 아는 시민 ' + names + '</div>' : '') +
        '</div>' +
        '<span class="ci-count">' + (t ? "숙련<br>" + t.knowers.length + "명" : "미발견") + '</span></div>';
    });
    box.innerHTML = html;
  }

  /* ══════════════════ v5 사회·농사·시민 UI ══════════════════ */
  function tribeTag(c) {
    var t = tribeOf(city, c);
    if (!t) return '<span class="pr-tribe" style="background:rgba(255,255,255,.06);color:var(--muted)">무리 없음</span>';
    return '<span class="pr-tribe" style="background:' + rgba(t.color, 0.18) + ';border:1px solid ' + rgba(t.color, 0.55) + ';color:' + t.color + '">' + t.flag + ' ' + escapeHtml(t.name) + '</span>';
  }
  function renderSociety() {
    var stats = $("societyStats");
    if (stats) {
      var chatN = (city.chats || []).length;
      stats.innerHTML = '<span>👥 시민 <b>' + city.citizens.length + '명</b></span>' +
        '<span>🏴 무리 <b>' + (city.tribes || []).length + '개</b></span>' +
        '<span>💬 대화 <b>' + (city.stats.chats || 0) + '회</b></span>' +
        '<span>🤝 교환 <b>' + (city.stats.trades || 0) + '회</b></span>';
    }
    var tl = $("tribeList");
    if (tl) {
      if (!(city.tribes || []).length) {
        tl.innerHTML = '<div class="empty" style="padding:6px">아직 무리가 없어요. 시민들이 친해지면 스스로 무리를 만듭니다.</div>';
      } else {
        tl.innerHTML = city.tribes.map(function (t) {
          var names = tribeMembers(city, t).map(function (m) { return m.emoji + m.name; }).join(" · ");
          return '<div class="tribe-chip" style="border-color:' + rgba(t.color, 0.5) + '">' +
            '<span class="flag" style="background:' + rgba(t.color, 0.22) + ';color:' + t.color + '">' + t.flag + '</span>' +
            '<span>' + escapeHtml(t.name) + '</span><small>' + escapeHtml(names) + ' (' + t.members.length + ')</small></div>';
        }).join("");
      }
    }
    var cl = $("chatList");
    if (cl) {
      var chats = (city.chats || []).slice(-8).reverse();
      cl.innerHTML = chats.length ? chats.map(function (ch) {
        return '<div class="chat-line ' + (ch.kind || "") + '">' + escapeHtml(ch.text) + '</div>';
      }).join("") : '<div class="empty" style="padding:6px">아직 대화가 없어요. AI들이 마주치면 인사를 건넵니다.</div>';
    }
  }
  function renderFarmPanel() {
    var el = $("farmStats");
    if (!el) return;
    var ripe = (city.farms || []).filter(function (f) { return f.stage >= 3; }).length;
    el.innerHTML = '<span>🌾 밭 <b>' + (city.farms || []).length + '개</b></span>' +
      '<span>🧺 익은 밭 <b>' + ripe + '개</b></span>' +
      '<span>🐇 동물 <b>' + (city.animals || []).length + '마리</b></span>' +
      '<span>🏹 사냥 <b>' + (city.stats.hunts || 0) + '회</b></span>' +
      '<span>🌳 나무 <b>' + city.nature.filter(function (n) { return n.kind === "tree"; }).length + '그루</b></span>';
  }
  var newCitProviderId = "gemini";
  function renderPeople() {
    var box = $("peopleList");
    if (!box) return;
    $("peopleCount").textContent = "지금 " + city.citizens.length + "명 · 최소 " + MIN_CITIZENS + "명, 최대 " + MAX_CITIZENS + "명까지 살 수 있어요. 빼기를 누르면 3D 피규어와 관계에서 바로 사라집니다.";
    box.innerHTML = city.citizens.map(function (c) {
      var b = brainOf(c);
      var md = moodOf(c);
      return '<div class="people-row" data-pid="' + c.id + '">' +
        '<span class="pr-em">' + c.emoji + '</span>' +
        '<span class="pr-name"><b>' + escapeHtml(c.name) + ' <small style="display:inline;color:var(--muted)">' + md.emoji + ' ' + md.label + '</small></b>' +
        '<small>' + escapeHtml(c.persona) + ' · ' + (b.mode === "api" ? BRAIN_PROVIDERS[b.provider].label : "데모") + '</small></span>' +
        tribeTag(c) +
        '<button class="pr-del" data-del="' + c.id + '" aria-label="' + escapeHtml(c.name) + ' 내보내기"' + (city.citizens.length <= MIN_CITIZENS ? " disabled" : "") + '>－</button>' +
        '</div>';
    }).join("");
    var pg = $("newCitProvider");
    if (pg && !pg.children.length) {
      pg.innerHTML = PROVIDER_ORDER.map(function (pid) {
        return '<button data-pcpid="' + pid + '" class="' + (pid === newCitProviderId ? "active" : "") + '">' + PROVIDERS[pid].label + '</button>';
      }).join("");
    }
  }

  function updateAll() {
    syncCamUi();
    var w = WEATHERS[city.weather];
    var ph = phaseOf(city.clock);
    $("weatherIcon").textContent = w.icon;
    $("weatherLabel").textContent = w.label;
    $("modeBadge").textContent = "🏝️ 무인도 · " + city.day + "일차 · " + city.citizens.length + "명 · " + Object.keys(city.techs).length + "개 발명";
    if ($("sideMode")) $("sideMode").textContent = brainActiveCount() + "/" + city.citizens.length + " API 두뇌";
    $("miniClock").textContent = ph.icon + " " + timeLabel(city.clock) + " · " + city.day + "일차";
    var avgE = Math.round(city.citizens.reduce(function (a, c) { return a + c.energy; }, 0) / Math.max(1, city.citizens.length));
    $("miniStats").innerHTML = '<span>👥 시민 <b>' + city.citizens.length + '명</b></span>' +
      '<span>💡 발명 <b>' + Object.keys(city.techs).length + '개</b></span>' +
      '<span>🏗️ 건축 <b>' + city.structures.length + '개</b></span>';
    var n = brainActiveCount();
    $("brainBadge").textContent = n ? "🧠 AI 실연동 " + n + "/" + city.citizens.length : "🎮 데모 엔진";
    $("brainBadge").classList.toggle("live", n > 0);
    var last = city.log[city.log.length - 1];
    var lastText = last ? String(last.text || "") : "";
    if (last && lastText.indexOf(last.icon) === 0) lastText = lastText.slice(String(last.icon).length).trim();
    else lastText = stripLeadEmoji(lastText);
    $("ticker").innerHTML = last ? '<span class="tk"><b>' + last.icon + '</b>' + escapeHtml(lastText) + '</span>' : "";
    document.querySelectorAll("#weatherChips button").forEach(function (b) {
      b.classList.toggle("active", b.dataset.weather === city.weather);
    });
    document.querySelectorAll("#timeChips button").forEach(function (b) {
      b.classList.toggle("active", b.dataset.time === ph.id);
    });
    $("autoTime").checked = !!city.autoTime;
    $("watchToggle").checked = !!city.watch;
    renderRail();
    renderSide();
    renderLog($("sideLog"), 12, null);
    renderCodexGrid();
    renderSociety();
    renderFarmPanel();
    if (!$("sheetPeople").hidden) renderPeople();
    if (!$("sheetCodex").hidden) renderCodexSheet();
    if (!$("sheetCitizen").hidden && selectedId) fillCitizenCard(findCitizen(city, selectedId));
    if ($("brainCount")) $("brainCount").textContent = brainActiveCount() + "/" + city.citizens.length + " 실연동";
  }
  function brainActiveCount() { return city.citizens.filter(brainActive).length; }

  /* ══════════════════ 시민 카드 ══════════════════ */
  var cardId = null;
  function openCitizen(c) {
    selectedId = c.id; cardId = c.id;
    if (gl3d) gl3d.setSelected(c.id);
    fillCitizenCard(c);
    openSheet("sheetCitizen");
    updateAll();
  }
  function fillCitizenCard(c) {
    if (!c) return;
    selectedId = c.id;
    $("citAvatar").textContent = c.emoji;
    $("citName").textContent = c.name;
    $("citPersona").textContent = c.persona;
    $("citBrainLine").textContent = brainBadge(c) + " · " + (brainOf(c).mode === "api" ? (brainOf(c).model || "") : "성격·실험 스타일 내장");
    $("citEnergy").textContent = Math.round(c.energy);
    $("citEnergyBar").style.width = Math.round(c.energy) + "%";
    $("citJoy").textContent = Math.round(c.joy);
    $("citHunger").textContent = Math.round(c.hunger);
    var md = moodOf(c);
    $("citMood").innerHTML = '<span class="mood-em">' + md.emoji + '</span><b>' + md.label + '</b>' +
      '<span class="mood-bar"><i style="width:' + Math.round(clamp(c.joy, 0, 100)) + '%;background:' + (md.color || "#5eead4") + '"></i></span>' +
      '<small style="color:var(--muted);font-size:9px">기분 ' + Math.round(c.joy) + '</small>';
    var emos = emotionTop(c, 6);
    $("citEmotions").innerHTML = emos.length ? emos.map(function (e) {
      return '<span class="mood-chip" style="border-color:' + rgba(e.color, 0.5) + '">' + e.emoji + ' ' + e.label + ' <b style="opacity:.65">' + e.value + '</b></span>';
    }).join("") : '<span class="empty" style="padding:2px">감정이 잔잔하다</span>';
    var tb = tribeOf(city, c);
    $("citTribe").innerHTML = tb ? '<span style="color:' + tb.color + ';font-weight:900">' + tb.flag + ' ' + escapeHtml(tb.name) + '</span> · 함께 사는 이: ' +
      tribeMembers(city, tb).filter(function (m) { return m.id !== c.id; }).map(function (m) { return m.emoji + m.name; }).join(", ") : "아직 무리가 없다. 친해지면 무리가 생긴다.";
    var gearHtml = "";
    var wo = wornDef(c, "outfit"), ww = wornDef(c, "weapon");
    if (wo) gearHtml += '<span class="gear-chip worn">' + wo.emoji + ' ' + wo.name + ' 입음</span>';
    if (ww) gearHtml += '<span class="gear-chip worn">' + ww.emoji + ' ' + ww.name + ' 들음</span>';
    (c.gear || []).forEach(function (g) {
      if ((c.wear && c.wear.outfit === g.id) || (c.wear && c.wear.weapon === g.id)) return;
      var gd = gearDef(g.id);
      if (gd) gearHtml += '<span class="gear-chip">' + gd.emoji + ' ' + gd.name + ' (여분)</span>';
    });
    $("citGear").innerHTML = gearHtml || '<span class="empty" style="padding:2px">아직 만든 옷·무기가 없다</span>';
    var rels = topRelations(city, c, 5);
    $("citRelations").innerHTML = rels.length ? rels.map(function (r) {
      var bl = bondLabel(r.rel.bond);
      return '<li>' + r.other.emoji + ' ' + escapeHtml(r.other.name) + ' · ' + bl.emoji + ' ' + bl.label +
        ' <b style="color:' + bl.color + ';font-size:9px">' + Math.round(r.rel.bond) + '</b>' +
        ' <small style="color:var(--muted);font-size:8.5px">대화 ' + (r.rel.chats || 0) + ' · 선물 ' + (r.rel.gifts || 0) + ' · 다툼 ' + (r.rel.quarrels || 0) + '</small></li>';
    }).join("") : '<li style="list-style:none;color:var(--muted)">아직 가까운 사이가 없다</li>';
    $("citGoal").textContent = c.goal;
    $("citThink").textContent = c.thought || "아직 아무 생각도 없다.";
    var inv = inventoryList(city, c);
    $("citInventory").innerHTML = inv.length ? inv.map(function (x) {
      return '<span class="rel">' + x.emoji + " " + escapeHtml(x.name) + " ×" + x.count + "</span>";
    }).join("") : '<span class="empty" style="padding:2px">아직 아무것도 없다</span>';
    var techIds = (c.techs || []).filter(function (x, i, a) { return a.indexOf(x) === i; });
    $("citTechCount").textContent = "(" + techIds.length + ")";
    $("citTechs").innerHTML = techIds.length ? techIds.map(function (id) {
      var t = city.techs[id] || {};
      return '<span class="cit-tech on">' + (t.emoji || "✨") + " " + escapeHtml(t.name || id) + "</span>";
    }).join("") : '<span class="empty" style="padding:2px">아직 터득한 기술이 없다</span>';
    $("citMemo").innerHTML = (c.memo && c.memo.length) ? c.memo.slice(-6).reverse().map(function (m) {
      return "<li>" + escapeHtml(m.text) + "</li>";
    }).join("") : '<li style="list-style:none;color:var(--muted)">실험 메모가 아직 없다</li>';
    $("citMemory").innerHTML = (c.memory || []).slice(-8).reverse().map(function (m) {
      return "<li>" + escapeHtml(m.text) + "</li>";
    }).join("");
    $("citNow").textContent = (ACTION_STATUS[c.sleeping ? "sleep" : c.action] || "") + " " +
      (ACTION_LABEL[c.sleeping ? "sleep" : c.action] || "대기") + " · " +
      (c.target ? "(" + c.target.gx + "," + c.target.gy + ")로 이동 중" : "제자리") +
      " · 실험 " + (c.experiments || 0) + "회 · 실패 " + (c.failures || 0) + "회";
  }

  /* ══════════════════ 시트 열기·닫기 ══════════════════ */
  function openSheet(id) {
    document.querySelectorAll(".sheet").forEach(function (s) { s.hidden = true; });
    $(id).hidden = false;
  }
  function closeSheets() {
    document.querySelectorAll(".sheet").forEach(function (s) { s.hidden = true; });
    if (gl3d) gl3d.setSelected(null);
  }

  /* ══════════════════ 패널 채우기 ══════════════════ */
  function buildPanels() {
    var matChips = $("matChips");
    var mhtml = "";
    MATERIAL_ORDER.forEach(function (id) {
      var m = MATERIALS[id];
      mhtml += '<button data-mat="' + id + '"><i>' + m.emoji + '</i>' + m.name + '</button>';
    });
    matChips.innerHTML = mhtml;
    matChips.style.gridTemplateColumns = "repeat(4,1fr)";

    var whtml = "";
    WEATHER_ORDER.forEach(function (id) {
      var w = WEATHERS[id];
      whtml += '<button data-weather="' + id + '"><i>' + w.icon + '</i>' + w.label + '</button>';
    });
    $("weatherChips").innerHTML = whtml;

    var thtml = "";
    TIME_ORDER.forEach(function (id) {
      var p = TIME_PHASES[id];
      thtml += '<button data-time="' + id + '"><i>' + p.icon + '</i>' + p.label + '</button>';
    });
    $("timeChips").innerHTML = thtml;

    var terrain = [
      { id: "palm", emoji: "🌴", label: "야자수" },
      { id: "boulder", emoji: "🪨", label: "바위" },
      { id: "vinebush", emoji: "🌿", label: "덩굴 덤불" },
      { id: "berrybush", emoji: "🍒", label: "열매 덤불" },
      { id: "reeds", emoji: "🌾", label: "갈대" },
      { id: "tree", emoji: "🌳", label: "과일나무" },
      { id: "sapling", emoji: "🌱", label: "묘목" },
      { id: "shellbed", emoji: "🐚", label: "조개밭" },
      { id: "pond", emoji: "💧", label: "연못 파기" },
      { id: "erase", emoji: "🧽", label: "지우기" }
    ];
    $("terrainChips").innerHTML = terrain.map(function (t) {
      return '<button data-terrain="' + t.id + '"><i>' + t.emoji + '</i>' + t.label + '</button>';
    }).join("");

    var fhtml = "";
    logKinds().forEach(function (k) {
      fhtml += '<button data-filter="' + k.id + '" class="' + (k.id === logFilter ? "active" : "") + '">' + k.icon + " " + k.label + "</button>";
    });
    $("logFilter").innerHTML = fhtml;
  }

  function selectTool(t) {
    tool = t;
    var hint = $("toolHint");
    if (!t) { hint.hidden = true; return; }
    hint.hidden = false;
    var label = t.kind === "mat" ? (MATERIALS[t.id] ? MATERIALS[t.id].emoji + " " + MATERIALS[t.id].name : "재료") :
      t.kind === "farm" ? "🌾 밭 개간" :
      t.kind === "terrain" ? (t.id === "erase" ? "🧽 지우기" : t.id === "pond" ? "💧 연못" : (NATURE_KINDS[t.id] ? NATURE_KINDS[t.id].emoji + " " + NATURE_KINDS[t.id].name : "지형")) : "";
    hint.innerHTML = '<span>' + label + ' · 섬을 터치하세요</span><button id="toolClear" aria-label="도구 해제">✕</button>';
    var btn = $("toolClear");
    if (btn) btn.onclick = function () {
      tool = null; hint.hidden = true;
      document.querySelectorAll(".chips button").forEach(function (b) { b.classList.remove("active"); });
    };
  }

  /* ══════════════════ 설정 UI ══════════════════ */
  function renderKeyLinks() {
    var html = "";
    PROVIDER_ORDER.forEach(function (pid) {
      var p = PROVIDERS[pid];
      html += '<div class="key-row">' +
        '<a class="key-link" href="' + p.signup + '" target="_blank" rel="noopener noreferrer" data-open-url="' + p.signup + '" title="' + p.signup + '">' +
          '<span class="kl-ico" style="color:' + p.color + '">🔑</span>' +
          '<span class="kl-body"><b>' + p.label + '</b><small>' + escapeHtml(p.help) + '</small>' +
          '<em class="kl-url">' + escapeHtml(p.signup.replace(/^https?:\/\//, "")) + '</em></span>' +
          '<span class="kl-tag ' + (p.free ? "free" : "paid") + '">' + (p.free ? "무료" : "유료") + '</span>' +
          '<span class="kl-go">↗</span></a>' +
        '<button class="kl-copy" data-copy-url="' + p.signup + '" data-copy-label="' + p.label + '" aria-label="' + p.label + ' 키 발급 주소 복사" title="주소 복사">📋</button></div>';
    });
    $("keyLinks").innerHTML = html;
  }

  /* 새 창이 막히는 인앱 브라우저(WebView)에서도 반드시 열리도록 */
  function openExternal(url) {
    if (!url) return;
    var win = null;
    try { win = window.open(url, "_blank"); } catch (e) { win = null; }
    if (win) { try { win.opener = null; } catch (e2) {} return; }
    /* window.open 이 막힌 환경 → 같은 창에서 이동 (뒤로 가기로 돌아온다) */
    try { location.href = url; } catch (e3) {}
  }
  function copyText(text, label) {
    var name = label ? label + " " : "";
    var done = function (ok) {
      if (ok) toast("📋 " + name + "주소 복사됨 · " + text);
      else toast("📋 복사가 안 되면 주소를 길게 눌러 선택하세요 · " + text);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallbackCopy(text)); });
      return;
    }
    done(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, ta.value.length);
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }
  function renderCommonProvider() {
    $("commonProviderGrid").innerHTML = PROVIDER_ORDER.map(function (pid) {
      var p = PROVIDERS[pid];
      return '<button data-cpid="' + pid + '" class="' + (settings.commonProvider === pid ? "active" : "") + '">' + p.label + '</button>';
    }).join("");
    renderCommonModels();
  }
  function renderCommonModels() {
    var p = PROVIDERS[settings.commonProvider];
    var models = p.models.slice();
    if (settings.commonModel && models.indexOf(settings.commonModel) < 0) models.push(settings.commonModel);
    $("commonModel").innerHTML = models.map(function (m) {
      return '<option value="' + escapeHtml(m) + '"' + (m === settings.commonModel ? " selected" : "") + '>' + escapeHtml(m) + '</option>';
    }).join("") + '<option value="__custom">✍️ 직접 입력</option>';
    $("commonKey").value = settings.commonKey;
  }
  function renderBrainList() {
    var box = $("brainList");
    if (!box) return;
    $("brainCount").textContent = brainActiveCount() + "/" + city.citizens.length + " 실연동";
    var html = "";
    city.citizens.forEach(function (c) {
      var b = brainOf(c);
      var open = openBrainId === c.id;
      var p = PROVIDERS[b.provider];
      html += '<div class="brain-row ' + (open ? "open" : "") + '" data-brain="' + c.id + '">' +
        '<button class="brain-head" data-bhead="' + c.id + '">' +
          '<span class="bh-em">' + c.emoji + '</span>' +
          '<span class="bh-name">' + escapeHtml(c.name) + '<small>' + escapeHtml(c.persona) + '</small></span>' +
          '<span class="bh-badge ' + (b.mode === "api" ? "api" : "") + '">' + (b.mode === "api" ? "🧠 " + p.label : "🎮 데모") + '</span>' +
          '<span style="color:var(--muted);font-size:11px">' + (open ? "▲" : "▼") + '</span>' +
        '</button>' +
        '<div class="brain-body">' +
          '<div class="mode-mini">' +
            '<button data-mode="demo" data-cid="' + c.id + '" class="' + (b.mode === "demo" ? "active" : "") + '">🎮 데모</button>' +
            '<button data-mode="api" data-cid="' + c.id + '" class="' + (b.mode === "api" ? "active" : "") + '">🔑 개별 API</button>' +
          '</div>' +
          '<div class="provider-grid" style="grid-template-columns:repeat(5,1fr);margin:0 0 6px">' +
            PROVIDER_ORDER.map(function (pid) {
              return '<button data-bprov="' + pid + '" data-cid="' + c.id + '" class="' + (b.provider === pid ? "active" : "") + '">' + PROVIDERS[pid].label + '</button>';
            }).join("") +
          '</div>' +
          '<label class="field"><span>모델</span><select data-bmodel="' + c.id + '" class="select-mini">' +
            PROVIDERS[b.provider].models.map(function (m) {
              return '<option value="' + escapeHtml(m) + '"' + (m === b.model ? " selected" : "") + '>' + escapeHtml(m) + '</option>';
            }).join("") +
            '<option value="__custom"' + (PROVIDERS[b.provider].models.indexOf(b.model) < 0 ? " selected" : "") + '>✍️ 직접 입력(' + escapeHtml(b.model) + ')</option>' +
          '</select></label>' +
          '<label class="field"><span>API 키 <small>' + (b.key ? "저장됨 · " + b.key.slice(0, 4) + "••••" + b.key.slice(-3) : "없음") + '</small></span>' +
            '<input data-bkey="' + c.id + '" type="password" value="' + escapeHtml(b.key) + '" placeholder="' + PROVIDERS[b.provider].label + ' 키" autocomplete="off"></label>' +
          '<div class="brain-foot">' +
            '<button data-btest="' + c.id + '" class="test">🧪 연결 테스트</button>' +
            '<a class="key-open" href="' + PROVIDERS[b.provider].signup + '" target="_blank" rel="noopener noreferrer" data-open-url="' + PROVIDERS[b.provider].signup + '">🔑 키 발급</a>' +
            '<button class="copy-url" data-copy-url="' + PROVIDERS[b.provider].signup + '" data-copy-label="' + PROVIDERS[b.provider].label + '" aria-label="' + PROVIDERS[b.provider].label + ' 키 발급 주소 복사" title="주소 복사">📋</button>' +
          '</div>' +
        '</div></div>';
    });
    box.innerHTML = html;
  }

  /* ══════════════════ 이벤트 ══════════════════ */
  function bind() {
    $("tabs").addEventListener("click", function (e) {
      var b = e.target.closest(".tab");
      if (!b) return;
      document.querySelectorAll(".tab").forEach(function (x) { x.classList.toggle("active", x === b); });
      document.querySelectorAll(".panel").forEach(function (p) {
        p.classList.toggle("active", p.dataset.panel === b.dataset.tab);
      });
    });

    $("matChips").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-mat]");
      if (!b) return;
      var on = b.classList.contains("active");
      document.querySelectorAll(".chips button").forEach(function (x) { x.classList.remove("active"); });
      if (on) { selectTool(null); return; }
      b.classList.add("active");
      selectTool({ kind: "mat", id: b.dataset.mat });
    });

    $("terrainChips").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-terrain]");
      if (!b) return;
      var on = b.classList.contains("active");
      document.querySelectorAll(".chips button").forEach(function (x) { x.classList.remove("active"); });
      if (on) { selectTool(null); return; }
      b.classList.add("active");
      selectTool({ kind: "terrain", id: b.dataset.terrain });
    });

    $("weatherChips").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-weather]");
      if (!b) return;
      setWeather(city, b.dataset.weather, islandRng);
      toast(WEATHERS[b.dataset.weather].icon + " " + WEATHERS[b.dataset.weather].label + " · " + WEATHERS[b.dataset.weather].tip);
      saveSoon(); updateAll();
    });
    $("timeChips").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-time]");
      if (!b) return;
      city.autoTime = false;
      setTimeOfDay(city, b.dataset.time, islandRng);
      toast(TIME_PHASES[b.dataset.time].icon + " " + TIME_PHASES[b.dataset.time].label + "로 바꿨어요");
      saveSoon(); updateAll();
    });
    $("autoTime").addEventListener("change", function () {
      setAutoTime(city, this.checked);
      saveSoon(); updateAll();
    });
    $("watchToggle").addEventListener("change", function () {
      setWatch(city, this.checked);
      saveSoon(); updateAll();
    });

    $("btnRandomDrop").onclick = function () { randomDrop(5); };
    $("btnRainDrop").onclick = function () {
      var kind = pick(islandRng, ["log", "stone", "vine", "flint", "fruit", "ball", "iron"]);
      var items = rainMaterials(city, kind, 7, islandRng);
      items.forEach(function (it) {
        skyDrops.push({ x: Math.random(), y: 0.5 + Math.random() * 0.3, emoji: it.emoji, t: Math.random() * 0.3 });
      });
      toast("☔ 하늘에서 " + items.length + "개가 쏟아졌어요!");
      saveSoon(); updateAll();
    };
    $("btnCustomMat").onclick = function () {
      $("customEmoji").value = "✨";
      $("customName").value = "";
      $("customTrait").value = "";
      openSheet("sheetCustom");
    };
    $("btnCustomDrop").onclick = function () {
      var name = $("customName").value.trim() || "정체불명";
      var emoji = $("customEmoji").value.trim() || "✨";
      var trait = $("customTrait").value.trim() || "직접 만든 재료";
      var def = registerCustomMaterial(city, { name: name, emoji: emoji, trait: trait });
      var spot = randomLandTile(city, islandRng);
      if (!spot) { toast("떨어뜨릴 자리가 없어요"); return; }
      var res = dropMaterial(city, "custom", spot.gx, spot.gy, { matId: def.id, name: name, emoji: emoji });
      if (res.ok) {
        closeSheets();
        toast(emoji + " " + name + " 투하! AI들이 이걸로도 실험합니다");
        saveSoon(); updateAll();
      } else toast(res.reason);
    };

    $("btnHintSend").onclick = function () {
      var txt = $("hintInput").value.trim();
      if (!txt) { toast("계시할 말을 적어 주세요"); return; }
      applyHint(city, txt, null, islandRng);
      $("hintInput").value = "";
      toast("📢 하늘의 목소리가 울려 퍼졌다");
      saveSoon(); updateAll();
    };
    $("hintInput").addEventListener("keydown", function (e) { if (e.key === "Enter") $("btnHintSend").click(); });
    $("hintQuick").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-tech]");
      if (!b) return;
      applyHint(city, b.dataset.msg, b.dataset.tech, islandRng);
      toast("📢 " + b.dataset.msg);
      saveSoon(); updateAll();
    });

    $("btnLog").onclick = function () { renderLog($("logList"), 200, logFilter); openSheet("sheetLog"); };
    $("btnLogMore").onclick = function () { renderLog($("logList"), 200, logFilter); openSheet("sheetLog"); };
    $("logFilter").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-filter]");
      if (!b) return;
      logFilter = b.dataset.filter;
      document.querySelectorAll("#logFilter button").forEach(function (x) { x.classList.toggle("active", x === b); });
      renderLog($("logList"), 200, logFilter);
    });
    $("btnCodex").onclick = function () { renderCodexSheet(); openSheet("sheetCodex"); };
    $("btnCodexMore").onclick = function () { renderCodexSheet(); openSheet("sheetCodex"); };

    $("btnSettings").onclick = function () {
      renderCommonProvider();
      renderBrainList();
      openSheet("sheetSettings");
    };

    /* ── v5: 시민 추가·빼기 ── */
    $("btnPeople").onclick = function () { renderPeople(); openSheet("sheetPeople"); };
    if ($("btnPeoplePanel")) $("btnPeoplePanel").onclick = function () { renderPeople(); openSheet("sheetPeople"); };
    $("btnAddRandom").onclick = function () {
      var r = addCitizen(city, {}, islandRng);
      if (!r.ok) { toast(r.reason); return; }
      renderPeople(); saveSoon(); updateAll();
      toast("✨ " + r.citizen.emoji + " " + r.citizen.name + " 영입! 3D 섬에 바로 나타났어요");
    };
    $("btnAddCitizen").onclick = function () {
      var opts = {
        name: $("newCitName").value.trim(),
        emoji: $("newCitEmoji").value.trim(),
        persona: $("newCitPersona").value.trim(),
        provider: newCitProviderId
      };
      var r = addCitizen(city, opts, islandRng);
      if (!r.ok) { toast(r.reason); return; }
      $("newCitName").value = ""; $("newCitPersona").value = "";
      renderPeople(); saveSoon(); updateAll();
      toast("✨ " + r.citizen.emoji + " " + r.citizen.name + " 영입! " + r.citizen.persona);
    };
    $("peopleList").addEventListener("click", function (e) {
      var del = e.target.closest("button[data-del]");
      if (!del) return;
      var c = findCitizen(city, del.dataset.del);
      if (!c) return;
      if (!confirm(c.name + "을(를) 섬에서 내보낼까요? 관계·무리에서도 사라집니다.")) return;
      var r = removeCitizen(city, c.id);
      if (!r.ok) { toast(r.reason); return; }
      if (selectedId === c.id) selectedId = null;
      renderPeople(); saveSoon(); updateAll();
      toast("👋 " + c.name + "이(가) 섬을 떠났어요");
    });
    $("newCitProvider").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-pcpid]");
      if (!b) return;
      newCitProviderId = b.dataset.pcpid;
      document.querySelectorAll("#newCitProvider button").forEach(function (x) { x.classList.toggle("active", x === b); });
    });

    /* ── v5: 농사·사냥 도구 ── */
    $("btnTillFarm").onclick = function () { selectTool({ kind: "farm", id: "farm" }); toast("🌾 밭을 일굴 칸을 터치하세요"); };
    $("btnGiveSeed").onclick = function () {
      var items = rainMaterials(city, "seed", 5, islandRng);
      items.forEach(function (it) { skyDrops.push({ x: 0.5, y: 0.5, emoji: it.emoji, t: 0 }); });
      toast("🌰 씨앗 " + items.length + "개를 하늘에서 내려줬어요");
      saveSoon(); updateAll();
    };
    $("btnPlantSapling").onclick = function () { selectTool({ kind: "terrain", id: "sapling" }); toast("🌳 묘목을 심을 칸을 터치하세요"); };
    $("btnSpawnAnimal").onclick = function () {
      var spot = randomLandTile(city, islandRng);
      if (!spot) { toast("동물이 나타날 자리가 없어요"); return; }
      var kind = pick(islandRng, ["rabbit", "deer", "boar"]);
      var a = spawnAnimal(city, kind, spot.gx, spot.gy);
      if (!a) { toast("그 자리에는 동물이 나올 수 없어요"); return; }
      toast(ANIMAL_KINDS[kind].emoji + " 야생 " + ANIMAL_KINDS[kind].name + " 등장!");
      saveSoon(); updateAll();
    };
    $("btnChatMore").onclick = function () {
      logFilter = "social";
      document.querySelectorAll("#logFilter button").forEach(function (x) { x.classList.toggle("active", x.dataset.filter === "social"); });
      renderLog($("logList"), 200, "social");
      openSheet("sheetLog");
    };

    /* 키 발급 바로가기·주소 복사 — 부모 시트 이벤트보다 먼저 잡는다 */
    document.addEventListener("click", function (e) {
      var openEl = e.target.closest ? e.target.closest("[data-open-url]") : null;
      if (openEl) {
        e.preventDefault();
        e.stopPropagation();
        openExternal(openEl.getAttribute("data-open-url"));
        return;
      }
      var copyEl = e.target.closest ? e.target.closest("[data-copy-url]") : null;
      if (copyEl) {
        e.preventDefault();
        e.stopPropagation();
        copyText(copyEl.getAttribute("data-copy-url"), copyEl.getAttribute("data-copy-label"));
      }
    }, true);

    $("commonProviderGrid").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-cpid]");
      if (!b) return;
      settings.commonProvider = b.dataset.cpid;
      settings.commonModel = PROVIDERS[b.dataset.cpid].model;
      saveSettings();
      renderCommonProvider();
    });
    $("commonModel").addEventListener("change", function () {
      if (this.value === "__custom") {
        var v = prompt("사용할 모델 이름을 입력하세요", settings.commonModel);
        if (v) settings.commonModel = v.trim();
      } else settings.commonModel = this.value;
      saveSettings();
      renderCommonModels();
      $("commonModel").value = settings.commonModel;
    });
    $("commonKey").addEventListener("input", function () {
      settings.commonKey = this.value.trim();
      saveSettings();
    });
    $("btnApplyAll").onclick = function () {
      if (!settings.commonKey) { toast("공통 API 키를 먼저 붙여넣어 주세요"); return; }
      var n = assignCommonBrain(city, settings.commonProvider, settings.commonKey, settings.commonModel);
      addLog(city, "🔑 창조주가 시민 " + n + "명에게 " + PROVIDERS[settings.commonProvider].label + " 두뇌를 붙였다.", "🔑", "creator");
      toast("🔑 시민 " + n + "명에게 " + PROVIDERS[settings.commonProvider].label + " 두뇌 적용!");
      saveSoon(); renderBrainList(); updateAll();
    };
    $("btnCopySame").onclick = function () {
      var n = copyProviderKeys(city, settings.commonProvider, settings.commonKey);
      toast(n ? "📋 " + n + "명에게 같은 회사 키를 복사했어요" : "같은 회사를 쓰는 시민이 없어요. 키를 먼저 입력하세요");
      saveSoon(); renderBrainList(); updateAll();
    };
    $("brainList").addEventListener("click", function (e) {
      var head = e.target.closest("button[data-bhead]");
      if (head) { openBrainId = openBrainId === head.dataset.bhead ? null : head.dataset.bhead; renderBrainList(); return; }
      var mode = e.target.closest("button[data-mode]");
      if (mode) {
        setCitizenBrain(city, mode.dataset.cid, { mode: mode.dataset.mode });
        saveSoon(); renderBrainList(); updateAll(); return;
      }
      var prov = e.target.closest("button[data-bprov]");
      if (prov) {
        setCitizenBrain(city, prov.dataset.cid, { provider: prov.dataset.bprov, model: PROVIDERS[prov.dataset.bprov].model });
        saveSoon(); renderBrainList(); updateAll(); return;
      }
      var test = e.target.closest("button[data-btest]");
      if (test) { testCitizen(test.dataset.btest); return; }
    });
    $("brainList").addEventListener("change", function (e) {
      var sel = e.target.closest("select[data-bmodel]");
      if (sel) {
        var v = sel.value;
        if (v === "__custom") {
          var c = findCitizen(city, sel.dataset.bmodel);
          var dv = prompt("모델 이름", c ? brainOf(c).model : "");
          if (dv) v = dv.trim(); else { renderBrainList(); return; }
        }
        setCitizenBrain(city, sel.dataset.bmodel, { model: v });
        saveSoon(); renderBrainList(); return;
      }
      var inp = e.target.closest("input[data-bkey]");
      if (inp) {
        setCitizenBrain(city, inp.dataset.bkey, { key: inp.value.trim() });
        saveSoon(); updateAll(); return;
      }
    });
    $("brainList").addEventListener("input", function (e) {
      var inp = e.target.closest("input[data-bkey]");
      if (!inp) return;
      setCitizenBrain(city, inp.dataset.bkey, { key: inp.value.trim() });
      saveSoon();
    });
    $("btnTestAll").onclick = function () {
      var active = city.citizens.filter(brainActive);
      if (!active.length) { $("apiStatus").textContent = "실연동 중인 시민이 없어요. 키와 API 모드를 먼저 설정하세요."; return; }
      $("apiStatus").textContent = "테스트 중…";
      var c = active[0];
      var prompt = buildBrainPrompt(c, city);
      callCitizenAI(c, prompt.system, prompt.user).then(function (txt) {
        $("apiStatus").textContent = "✅ " + c.name + "(" + brainLabel(c) + ") 연결 성공 · " + txt.slice(0, 24) + "…";
        toast("🧪 " + brainLabel(c) + " 연결 성공!");
      }).catch(function (err) {
        $("apiStatus").textContent = "❌ " + c.name + "(" + brainLabel(c) + ") 실패 · " + (err.message || "");
        toast("❌ 연결 실패 · 키/모델을 확인하세요");
      });
    };
    $("btnResetIsland").onclick = function () {
      if (!confirm("섬을 처음부터 다시 시작할까요? 지금까지의 발명과 시민 기록이 사라집니다.")) return;
      localStorage.removeItem(STORE_ISLAND);
      location.href = location.pathname + "?fresh=1";
    };

    stage.addEventListener("click", function (e) {
      var b = e.target.closest(".rail-btn");
      if (b) {
        var c = findCitizen(city, b.dataset.cit);
        if (c) openCitizen(c);
      }
    });
    $("sideCitizens").addEventListener("click", function (e) {
      var el = e.target.closest(".side-cit");
      if (!el) return;
      var c = findCitizen(city, el.dataset.cit);
      if (c) openCitizen(c);
    });

    $("btnCitBrain").onclick = function () {
      closeSheets();
      renderCommonProvider();
      openBrainId = cardId;
      renderBrainList();
      openSheet("sheetSettings");
    };

    document.querySelectorAll("[data-close]").forEach(function (el) {
      el.addEventListener("click", closeSheets);
    });

    $("btnZoomIn").onclick = function () {
      if (use3d && gl3d) gl3d.zoom(1.22);
      else cam.zoom = clampZoom(cam.zoom * 1.2);
    };
    $("btnZoomOut").onclick = function () {
      if (use3d && gl3d) gl3d.zoom(1 / 1.22);
      else cam.zoom = clampZoom(cam.zoom / 1.2);
    };
    $("btnFitWorld").onclick = fitWorld;
    $("viewBadge").onclick = toggleViewMode;
    $("btnCamMode").onclick = function () {
      if (!(use3d && gl3d && gl3d.setDragMode)) { toast("2D 화면에서는 드래그로 지도를 옮깁니다"); return; }
      var next = gl3d.getDragMode() === "tilt" ? "pan" : "tilt";
      gl3d.setDragMode(next);
      syncCamUi();
      toast(next === "tilt"
        ? "📐 위아래 드래그 = 시점 각도 · 낮게/보통/위에서 버튼으로도 바뀝니다"
        : "🧭 위아래 드래그 = 앞뒤 이동 · 좌우는 둘러보기");
    };
    $("camPresets").querySelectorAll("button").forEach(function (b) {
      b.onclick = function () {
        if (!(use3d && gl3d && gl3d.setTiltStep)) return;
        var i = +(b.getAttribute("data-phi-step") || 1);
        gl3d.setTiltStep(i);
        syncCamUi();
        toast("📐 시점 " + TILT_LABELS[i] + "으로");
      };
    });
    $("btnFire").onclick = function () {
      var f = findStructure(city, "campfire");
      if (f) focusTile(f.gx, f.gy, 1.15);
      else toast("아직 모닥불이 없어요. AI들이 '나무+부싯돌'을 터득하면 피워집니다");
    };
    $("btnMiniFold").onclick = function () {
      $("minimapCard").classList.toggle("folded");
      this.textContent = $("minimapCard").classList.contains("folded") ? "+" : "–";
    };
    $("minimapCard").querySelector("canvas").addEventListener("click", function (e) { miniPick(e.clientX, e.clientY); });
  }

  function randomDrop(n) {
    for (var i = 0; i < n; i++) {
      var spot = randomLandTile(city, islandRng);
      if (!spot) break;
      var kind = pick(islandRng, MATERIAL_ORDER);
      dropMaterial(city, kind, spot.gx, spot.gy);
    }
    toast("🎲 재료 " + n + "개를 흩뿌렸어요");
    saveSoon(); updateAll();
  }

  function testCitizen(id) {
    var c = findCitizen(city, id);
    if (!c) return;
    if (!brainActive(c)) { toast("이 시민은 데모 두뇌입니다. 개별 API와 키를 먼저 설정하세요"); return; }
    var prompt = buildBrainPrompt(c, city);
    toast("🧪 " + c.name + " · " + brainLabel(c) + " 연결 확인 중…");
    callCitizenAI(c, prompt.system, prompt.user).then(function (txt) {
      toast("✅ " + c.name + " 연결 성공 · " + txt.slice(0, 30));
    }).catch(function (err) {
      toast("❌ " + c.name + " 연결 실패 · " + (err.message || "키를 확인하세요"));
    });
  }

  /* ══════════════════ 시작 ══════════════════ */
  buildPanels();
  renderKeyLinks();
  bind();
  updateAll();
  initView3D();
  resize();
  requestAnimationFrame(frame);
  setTimeout(tickLoop, TICK_MS);
  setTimeout(function () {
    toast("🏝️ 텅 빈 무인도에 AI " + city.citizens.length + "명이 내려왔습니다 · 재료를 내려주세요");
  }, 900);

  /* 테스트·디버그용 (window.aiIsland) */
  window.aiIsland = {
    city: function () { return city; },
    step: function (n) { for (var i = 0; i < (n || 1); i++) stepIsland(city, islandRng); updateAll(); return city; },
    drop: function (kind, gx, gy) { return dropMaterial(city, kind, gx, gy); },
    rain: function (kind, n) { return rainMaterials(city, kind, n, islandRng); },
    hint: function (t, id) { return applyHint(city, t, id, islandRng); },
    fit: fitWorld,
    view: function (gx, gy, zoom) {
      if (use3d && gl3d) { gl3d.view(gx, gy, zoom || 0.42); return; }
      var w = worldOf(gx, gy);
      if (zoom) cam.zoom = clampZoom(zoom);
      cam.panX = -w.x;
      cam.panY = -w.y + 8;
    },
    mode: function () { return use3d ? "3d" : "2d"; },
    set3d: function (on) {
      if (on && !gl3d) return false;
      setViewMode(on ? "3d" : "2d", true);
      return use3d;
    },
    glstats: function () { return gl3d ? gl3d.stats() : null; },
    debug3d: function () { return gl3d && gl3d.debug ? gl3d.debug() : null; },
    pickAt: function (x, y) { return gl3d ? gl3d.pick(x, y) : null; },
    tapAt: function (x, y) { handleTap(x, y); },
    cam3d: function (theta, phi, zoomK) {
      if (!gl3d || !gl3d.setCam) return null;
      return gl3d.setCam(theta, phi, zoomK);
    },
    camMode: function (m) {
      if (!gl3d || !gl3d.setDragMode) return null;
      if (m) gl3d.setDragMode(m);
      syncCamUi();
      return gl3d.getDragMode();
    },
    tilt: function (i) {
      if (!gl3d || !gl3d.setTiltStep) return null;
      var r = gl3d.setTiltStep(i);
      syncCamUi();
      return r;
    },
    bolt: function () { flash = 1; boltLife = 1; boltPath = makeBolt(); },
    pause: function () { running = false; clearTimeout(loopTimer); },
    moment: function (id, say, logText) {
      running = false; clearTimeout(loopTimer);
      function apply() {
        city.citizens.forEach(function (p) { if (p.id !== id) { p.say = ""; p.sayAt = -99; } });
        var c = findCitizen(city, id);
        if (c) { c.say = say || ""; c.sayAt = city.tick; }
        updateAll();
      }
      apply();
      requestAnimationFrame(frame);
      setTimeout(function () { apply(); requestAnimationFrame(frame); }, 140);
      if (logText) addLog(city, logText, "💡", "discover");
    },
    resume: function () { if (!running) { running = true; lastTickAt = performance.now(); tickLoop(); } },
    clearTool: function () { selectTool(null); document.querySelectorAll(".chips button").forEach(function (b) { b.classList.remove("active"); }); },
    disp: function () { return dispPos; },
    walk: function (id, gx, gy, action) {
      var c = findCitizen(city, id);
      if (!c) return false;
      queueAction(city, c, { action: action || "wander", target: { gx: gx, gy: gy } });
      return true;
    },
    codex: function () { return codexList(city); },
    addCitizen: function (opts) { var r = addCitizen(city, opts || {}, islandRng); updateAll(); return r; },
    removeCitizen: function (id) { var r = removeCitizen(city, id); updateAll(); return r; },
    farm: function (gx, gy, crop) { var f = createFarm(city, gx, gy, "창조주", crop); updateAll(); return f; },
    spawnAnimal: function (kind, gx, gy) {
      var a = spawnAnimal(city, kind || "rabbit", gx, gy); updateAll(); return a;
    },
    buildHouse: function (id, gx, gy) { var c = findCitizen(city, id); return c ? buildHouse(city, c, gx, gy) : null; },
    monument: function (id, style, gx, gy) { var c = findCitizen(city, id); return c ? buildMonument(city, c, style, gx, gy) : null; },
    converse: function (aId, bId) { var a = findCitizen(city, aId), b = findCitizen(city, bId); return a && b ? converse(city, a, b, islandRng) : null; },
    equip: function (id, gearId) { var c = findCitizen(city, id); return c ? equipGear(c, gearId) : false; },
    give: function (id, mat, n) { var c = findCitizen(city, id); if (!c) return false; addMaterial(c, mat, n || 1); updateAll(); return true; },
    tribes: function () { return city.tribes; },
    relations: function () { return city.relations; }
  };
})();
