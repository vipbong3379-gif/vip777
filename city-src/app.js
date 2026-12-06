/* ══════════════════════════════════════════════════════════════
   AI 창조주 도시 v2 · 화면(app)
   16×16 아이소메트릭 미니어처 도시 · 시간대 광원 · 미니맵
   ══════════════════════════════════════════════════════════════ */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var STORE_CITY = "ai-city-save-v2";
  var STORE_SET = "ai-city-settings-v1";
  var TICK_MS = 1150;

  /* ── 제공사 (기존 AI 회의실과 동일한 5곳) ─────────────── */
  var PROVIDERS = {
    gemini: { id: "gemini", label: "Gemini", model: "gemini-3.6-flash",
      models: ["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-4-hydrogen"],
      help: "aistudio.google.com → Get API key" },
    chatgpt: { id: "chatgpt", label: "ChatGPT", model: "gpt-6-luna",
      models: ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-4o-mini"],
      help: "platform.openai.com → API keys" },
    claude: { id: "claude", label: "Claude", model: "claude-sonnet-4-5",
      models: ["claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"],
      help: "console.anthropic.com → API keys" },
    groq: { id: "groq", label: "Groq", model: "openai/gpt-oss-20b",
      models: ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b", "llama-3.3-70b-versatile"],
      help: "console.groq.com → API Keys (무료)" },
    openrouter: { id: "openrouter", label: "OpenRouter", model: "openrouter/auto",
      models: ["openrouter/auto", "meta-llama/llama-3.3-70b-instruct:free", "openai/gpt-4o-mini"],
      help: "openrouter.ai → Keys" }
  };
  var PROVIDER_ORDER = ["gemini", "chatgpt", "claude", "groq", "openrouter"];
  var FALLBACK = {
    gemini: ["gemini-3.5-flash-lite", "gemini-2.5-flash-lite", "gemini-3.8-flash"],
    chatgpt: ["gpt-4o-mini"],
    claude: ["claude-haiku-4-5"],
    groq: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    openrouter: ["meta-llama/llama-3.3-70b-instruct:free", "openrouter/auto"]
  };
  var ACTION_LABEL = {
    wander: "배회", pickup: "물건 줍기", play: "여가·놀이", build: "건설", trade: "거래",
    talk: "대화", steal: "도둑질", ally: "동맹", threaten: "언쟁", rescue: "구출",
    rest: "휴식", enter: "건물로 대피", complain: "투덜", praise: "찬양", dance: "춤",
    guard: "순찰", work: "일하는 중", eat: "식사", sleep: "잠자는 중", gossip: "소문",
    idle: "쉬는 중", jailed: "감옥"
  };

  /* ── 상태 ─────────────────────────────────────────────── */
  var city = null;
  var cam = { zoom: 1, baseZoom: 0.9, panX: 0, panY: 0, viewW: 390, viewH: 520, minZoom: 0.3, maxZoom: 3 };
  var tool = null;
  var hoverTile = null;
  var selectedId = null;
  var dispPos = {};
  var facing = {};
  var settings = { provider: "gemini", model: PROVIDERS.gemini.model, key: "", live: false };
  var cityRng = makeRng((Date.now() ^ 0x5bf03635) >>> 0);
  var apiTurn = 0, liveBusy = false, apiFailureNotified = false;
  var lastFrame = 0, walkPhase = 0;
  var flash = 0, boltLife = 0, boltPath = null, nextBolt = 6000;
  var particles = { rain: generateRain(), snow: generateSnow(), splash: generateSplash() };
  var cloudSeeds = [
    { x: 0.10, y: 0.12, s: 1.25, a: 0.50, v: 0.0035 },
    { x: 0.62, y: 0.08, s: 0.9, a: 0.36, v: 0.0024 },
    { x: 0.38, y: 0.22, s: 0.7, a: 0.24, v: 0.0048 },
    { x: 0.86, y: 0.28, s: 0.55, a: 0.18, v: 0.003 }
  ];
  var cloudShadows = [
    { x: -120, y: 120, rx: 190, ry: 90, v: 7 },
    { x: 240, y: 380, rx: 230, ry: 110, v: 5 },
    { x: 40, y: 640, rx: 170, ry: 80, v: 9 }
  ];
  var stars = generateStars();
  var birds = [
    { x: 0.1, y: 0.18, v: 0.010, p: 0 }, { x: 0.55, y: 0.12, v: 0.008, p: 1.6 },
    { x: 0.8, y: 0.24, v: 0.012, p: 3.1 }
  ];
  var cars = [];
  var DPR_TARGET = Math.min(2, window.devicePixelRatio || 1);
  var DPR = DPR_TARGET;
  var DPR_MIN = 1.1;
  var NO_ADAPT = /[?&]hq=1/.test(location.search);
  var fpsAcc = 0, fpsN = 0, lastQualityCheck = 0;
  var lastTickAt = performance.now();
  var miniTimer = 0;

  var canvas = $("cityCanvas");
  var ctx = canvas.getContext("2d");
  var stage = $("stage");
  var mini = $("miniCanvas");
  var mctx = mini ? mini.getContext("2d") : null;

  /* ══════════════════ 저장/불러오기 ══════════════════ */
  function loadSettings() {
    try {
      var raw = JSON.parse(localStorage.getItem(STORE_SET) || "null");
      if (raw && PROVIDERS[raw.provider]) {
        settings.provider = raw.provider;
        settings.model = raw.model || PROVIDERS[raw.provider].model;
        settings.key = raw.key || "";
        settings.live = !!raw.live;
      }
    } catch (e) {}
  }
  function saveSettings() {
    try { localStorage.setItem(STORE_SET, JSON.stringify(settings)); } catch (e) {}
  }
  function loadCity() {
    try {
      var raw = localStorage.getItem(STORE_CITY);
      if (!raw) return null;
      return importState(raw);
    } catch (e) { return null; }
  }
  var saveTimer = 0;
  function saveSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(function () {
      saveTimer = 0;
      try { localStorage.setItem(STORE_CITY, exportState(city)); } catch (e) {}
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
    var out = "rgb(" + (r | 0) + "," + (g | 0) + "," + (b | 0) + ")";
    var n = 0;
    for (var k in shadeCache) { n++; if (n > 1) break; }
    if (Object.keys(shadeCache).length > 5000) shadeCache = {};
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
  function toast(msg) {
    var el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); }, 2400);
  }

  /* ══════════════════ 부팅·카메라 ══════════════════ */
  loadSettings();
  var bootParams = new URLSearchParams(location.search);
  city = bootParams.get("fresh") ? null : loadCity();
  if (!city) city = createCity({ seed: (Date.now() % 100000), citizens: 8, clock: 8 * 60 + 40 });
  city.citizens.forEach(function (c) { dispPos[c.id] = { x: c.gx, y: c.gy }; facing[c.id] = 1; });

  function worldCenter() {
    return worldOf((GRID - 1) / 2, (GRID - 1) / 2);
  }

  function resize() {
    var r = stage.getBoundingClientRect();
    cam.viewW = Math.max(220, r.width);
    cam.viewH = Math.max(200, r.height);
    applyCanvasSize();
    computeFit();
    if (!resize._done) { defaultView(); resize._done = true; }
    else clampCamera();
  }

  function computeFit() {
    var padX = 26, padY = 84;
    var fitW = (cam.viewW - padX * 2) / (GRID * TILE_W);
    var fitH = (cam.viewH - padY) / (GRID * TILE_H + 40);
    cam.baseZoom = Math.max(0.18, Math.min(fitW, fitH));
    cam.minZoom = Math.max(0.16, cam.baseZoom * 0.92);
    cam.maxZoom = Math.max(2.6, cam.baseZoom * 4);
  }

  function applyCanvasSize() {
    canvas.width = Math.round(cam.viewW * DPR);
    canvas.height = Math.round(cam.viewH * DPR);
    canvas.style.width = cam.viewW + "px";
    canvas.style.height = cam.viewH + "px";
  }

  function defaultView() {
    var z = clamp(cam.baseZoom * 1.95, 0.62, 1.02);
    cam.zoom = clampZoom(z);
    var w = worldOf(8, 8);
    cam.panX = -w.x;
    cam.panY = -w.y + 14;
  }

  function clampZoom(z) { return Math.max(cam.minZoom, Math.min(cam.maxZoom, z)); }

  function fitWorld() {
    computeFit();
    cam.zoom = clampZoom(cam.baseZoom);
    var c = worldCenter();
    cam.panX = -c.x;
    cam.panY = -c.y;
  }

  function focusTile(gx, gy, zoom) {
    var w = worldOf(gx, gy);
    cam.zoom = clampZoom(zoom || Math.max(0.95, cam.baseZoom * 1.9));
    cam.panX = -w.x;
    cam.panY = -w.y + 10;
    toast("지도를 옮겼어요 · " + districtAt(gx, gy));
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

  /* ══════════════════ 입자 ══════════════════ */
  function generateRain() {
    var a = [];
    for (var i = 0; i < 170; i++) a.push({ x: Math.random(), y: Math.random(), l: 0.5 + Math.random(), v: 0.9 + Math.random() * 0.7 });
    return a;
  }
  function generateSnow() {
    var a = [];
    for (var i = 0; i < 80; i++) a.push({ x: Math.random(), y: Math.random(), r: 1 + Math.random() * 1.8, v: 0.10 + Math.random() * 0.14, p: Math.random() * 6 });
    return a;
  }
  function generateSplash() {
    var a = [];
    for (var i = 0; i < 22; i++) a.push({ x: Math.random(), y: 0.35 + Math.random() * 0.6, life: Math.random() });
    return a;
  }
  function generateStars() {
    var a = [];
    for (var i = 0; i < 90; i++) a.push({ x: Math.random(), y: Math.random() * 0.52, r: 0.5 + Math.random() * 1.1, p: Math.random() * 6 });
    return a;
  }

  /* ══════════════════ 하늘 팔레트 ══════════════════ */
  var SKY_KEYS = [
    { m: 0,    top: [6, 10, 24],    mid: [12, 20, 44],   hor: [26, 38, 66],   amb: [16, 24, 52],   a: 0.58, hill: [13, 22, 40],  hill2: [8, 16, 30] },
    { m: 300,  top: [6, 10, 24],    mid: [12, 20, 44],   hor: [26, 38, 66],   amb: [16, 24, 52],   a: 0.58, hill: [13, 22, 40],  hill2: [8, 16, 30] },
    { m: 385,  top: [68, 64, 124],  mid: [196, 138, 158], hor: [255, 196, 146], amb: [255, 150, 140], a: 0.30, hill: [82, 74, 100], hill2: [54, 50, 74] },
    { m: 470,  top: [54, 138, 208], mid: [138, 200, 240], hor: [226, 245, 255], amb: [255, 252, 240], a: 0.02, hill: [118, 180, 158], hill2: [86, 150, 126] },
    { m: 960,  top: [56, 142, 210], mid: [140, 200, 238], hor: [228, 245, 255], amb: [255, 250, 235], a: 0.02, hill: [120, 180, 158], hill2: [90, 152, 128] },
    { m: 1075, top: [46, 48, 96],   mid: [226, 96, 70],  hor: [255, 146, 58],  amb: [255, 108, 44], a: 0.28, hill: [106, 66, 74],  hill2: [78, 46, 60] },
    { m: 1160, top: [22, 26, 58],   mid: [82, 56, 94],   hor: [146, 84, 82],  amb: [104, 66, 84],  a: 0.42, hill: [44, 40, 64],  hill2: [28, 28, 48] },
    { m: 1230, top: [6, 10, 24],    mid: [12, 20, 44],   hor: [26, 38, 66],   amb: [16, 24, 52],   a: 0.58, hill: [13, 22, 40],  hill2: [8, 16, 30] },
    { m: 1440, top: [6, 10, 24],    mid: [12, 20, 44],   hor: [26, 38, 66],   amb: [16, 24, 52],   a: 0.58, hill: [13, 22, 40],  hill2: [8, 16, 30] }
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
    var amb = mixRgb(a.amb, b.amb, k);
    var pal = {
      top: mixRgb(a.top, b.top, k), mid: mixRgb(a.mid, b.mid, k), hor: mixRgb(a.hor, b.hor, k),
      hill: mixRgb(a.hill, b.hill, k), hill2: mixRgb(a.hill2, b.hill2, k),
      amb: amb, alpha: lerp(a.a, b.a, k)
    };
    /* 날씨에 따른 하늘 기운 */
    if (city && city.weather !== "clear" && city.weather !== "rainbow") {
      var dayness = clamp(city.weather === "fog" ? 0.6 : 0.5, 0, 1);
      var sunUp = Math.max(0, Math.sin(Math.PI * clamp((c - 330) / 830, 0, 1)));
      var w = 0.15 + sunUp * 0.55;
      var tint = city.weather === "snow" ? [176, 190, 205] : city.weather === "fog" ? [196, 202, 210] : [84, 96, 114];
      pal.top = mixRgb(pal.top, tint, w);
      pal.mid = mixRgb(pal.mid, tint, w * 0.9);
      pal.hor = mixRgb(pal.hor, tint, w * 0.8);
      pal.hill = mixRgb(pal.hill, tint, w * 0.7);
      pal.hill2 = mixRgb(pal.hill2, tint, w * 0.6);
      if (city.weather === "rain" || city.weather === "fog") {
        pal.amb = mixRgb(pal.amb, [106, 120, 138], 0.55);
        pal.alpha = Math.max(pal.alpha, 0.10);
      }
    }
    return pal;
  }
  function rgbStr(c) { return "rgb(" + c[0] + "," + c[1] + "," + c[2] + ")"; }

  /* ══════════════════ 하늘 ══════════════════ */
  function drawSky(t, sun, pal) {
    var w = cam.viewW, h = cam.viewH;
    var g = ctx.createLinearGradient(0, 0, 0, h * 0.86);
    g.addColorStop(0, rgbStr(pal.top));
    g.addColorStop(0.52, rgbStr(pal.mid));
    g.addColorStop(0.8, rgbStr(pal.hor));
    g.addColorStop(1, rgbStr(mixRgb(pal.hor, pal.mid, 0.35)));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    var nightness = clamp((0.16 - sun.elevation) / 0.3, 0, 1);

    /* 별 */
    if (nightness > 0.05) {
      stars.forEach(function (s) {
        var a = (0.25 + 0.6 * (0.5 + 0.5 * Math.sin(t * 1.7 + s.p))) * nightness;
        ctx.fillStyle = "rgba(255,255,255," + a.toFixed(3) + ")";
        ctx.beginPath(); ctx.arc(s.x * w, s.y * h, s.r, 0, 7); ctx.fill();
      });
    }

    /* 해 */
    if (sun.elevation > 0.02) {
      var sx = w * (0.5 + sun.azimuth * 0.36);
      var sy = h * (0.40 - sun.elevation * 0.32);
      var warm = clamp(1 - sun.elevation * 1.5, 0, 1);
      var col = warm > 0.4 ? "255,150,90" : "255,246,200";
      var rad = 90 - sun.elevation * 20;
      var sg = ctx.createRadialGradient(sx, sy, 2, sx, sy, rad);
      sg.addColorStop(0, "rgba(" + col + ",.85)");
      sg.addColorStop(0.35, "rgba(" + col + ",.28)");
      sg.addColorStop(1, "rgba(" + col + ",0)");
      ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, rad, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,250,225,.95)";
      ctx.beginPath(); ctx.arc(sx, sy, 13 + sun.elevation * 3, 0, 7); ctx.fill();
    }

    /* 달 */
    if (nightness > 0.2) {
      var mx = w * 0.78, my = h * 0.14;
      var mg = ctx.createRadialGradient(mx, my, 2, mx, my, 62);
      mg.addColorStop(0, "rgba(240,246,255,.45)");
      mg.addColorStop(1, "rgba(240,246,255,0)");
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(mx, my, 62, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(250,249,232," + (0.85 * nightness).toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(mx, my, 15, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(205,208,220," + (0.5 * nightness).toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(mx - 5, my - 4, 3, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(mx + 5, my + 4, 2.2, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(mx + 2, my - 6, 1.6, 0, 7); ctx.fill();
    }

    /* 구름 */
    if (city.weather !== "clear" || nightness < 0.7) {
      var cloudTint = city.weather === "rain" ? [190, 200, 216] : (nightness > 0.4 ? [120, 138, 175] : [255, 255, 255]);
      cloudSeeds.forEach(function (c) {
        var cx = ((c.x + t * c.v) % 1.3 - 0.15) * w;
        var cy = c.y * h;
        drawCloud(cx, cy, c.s * Math.min(1.25, w / 400), c.a * (city.weather === "rain" ? 1.2 : 1) * (1 - nightness * 0.35), cloudTint);
      });
    }

    /* 새 */
    if (nightness < 0.5) {
      birds.forEach(function (b) {
        var bx = ((b.x + t * b.v) % 1.2 - 0.1) * w;
        var by = (b.y + Math.sin(t * 0.4 + b.p) * 0.02) * h;
        ctx.strokeStyle = "rgba(40,50,70," + (0.35 * (1 - nightness)).toFixed(2) + ")";
        ctx.lineWidth = 1.2;
        var flap = Math.sin(t * 6 + b.p) * 2;
        ctx.beginPath();
        ctx.moveTo(bx - 5, by - 1 + flap);
        ctx.quadraticCurveTo(bx - 2, by - 2, bx, by);
        ctx.quadraticCurveTo(bx + 2, by - 2, bx + 5, by - 1 + flap);
        ctx.stroke();
      });
    }

    drawHills(pal, nightness);
  }

  function drawCloud(x, y, s, a, tint) {
    ctx.fillStyle = "rgba(" + tint[0] + "," + tint[1] + "," + tint[2] + "," + a.toFixed(2) + ")";
    ellipse(x, y, 32 * s, 13 * s);
    ellipse(x - 22 * s, y + 3 * s, 19 * s, 10 * s);
    ellipse(x + 22 * s, y + 4 * s, 17 * s, 9 * s);
    ellipse(x + 4 * s, y - 9 * s, 17 * s, 11 * s);
    ctx.fillStyle = "rgba(255,255,255," + (a * 0.35).toFixed(2) + ")";
    ellipse(x - 6 * s, y - 8 * s, 14 * s, 6 * s);
  }

  /* 먼 산과 멀리 보이는 대도시 스카이라인 */
  function drawHills(pal, nightness) {
    var w = cam.viewW, h = cam.viewH;
    var hz = h * 0.50;

    var far = ctx.createLinearGradient(0, hz - 90, 0, h);
    far.addColorStop(0, "rgba(" + pal.hill[0] + "," + pal.hill[1] + "," + pal.hill[2] + ",.98)");
    far.addColorStop(1, "rgba(" + pal.hill2[0] + "," + pal.hill2[1] + "," + pal.hill2[2] + ",.99)");
    ctx.fillStyle = far;
    ctx.beginPath();
    ctx.moveTo(0, hz + 20);
    ctx.bezierCurveTo(w * 0.18, hz - 54, w * 0.34, hz + 8, w * 0.52, hz - 30);
    ctx.bezierCurveTo(w * 0.70, hz - 62, w * 0.86, hz + 2, w, hz - 30);
    ctx.lineTo(w, h + 10); ctx.lineTo(0, h + 10); ctx.closePath(); ctx.fill();

    /* 스카이라인 — 멀리 있는 다른 도시 */
    var baseY = hz + 6;
    ctx.fillStyle = "rgba(" + pal.hill2[0] + "," + pal.hill2[1] + "," + pal.hill2[2] + ",.92)";
    var seed = 1;
    for (var i = 0; i < 26; i++) {
      seed = (seed * 48271) % 2147483647;
      var bw = 10 + (seed % 16);
      var bh = 16 + ((seed >> 3) % 46);
      var bx = (i * 0.043 + (seed % 7) * 0.004) * w;
      ctx.fillRect(bx, baseY - bh, bw, bh);
      if (nightness > 0.25 && (seed % 3 !== 0)) {
        ctx.fillStyle = "rgba(255,214,140," + (0.45 * nightness).toFixed(2) + ")";
        for (var wy = 0; wy < 4; wy++) {
          for (var wx = 0; wx < 2; wx++) {
            if ((seed >> (wy + wx)) % 3 === 0) continue;
            ctx.fillRect(bx + 2 + wx * 5, baseY - bh + 3 + wy * 7, 2, 3);
          }
        }
        ctx.fillStyle = "rgba(" + pal.hill2[0] + "," + pal.hill2[1] + "," + pal.hill2[2] + ",.92)";
      }
    }

    var near = ctx.createLinearGradient(0, hz + 40, 0, h);
    near.addColorStop(0, "rgba(" + pal.hill2[0] + "," + pal.hill2[1] + "," + pal.hill2[2] + ",.98)");
    near.addColorStop(1, "rgba(" + Math.max(0, pal.hill2[0] - 6) + "," + Math.max(0, pal.hill2[1] - 6) + "," + Math.max(0, pal.hill2[2] - 6) + ",.99)");
    ctx.fillStyle = near;
    ctx.beginPath();
    ctx.moveTo(0, hz + 68);
    ctx.bezierCurveTo(w * 0.24, hz + 18, w * 0.44, hz + 64, w * 0.66, hz + 30);
    ctx.bezierCurveTo(w * 0.82, hz + 4, w * 0.94, hz + 46, w, hz + 24);
    ctx.lineTo(w, h + 10); ctx.lineTo(0, h + 10); ctx.closePath(); ctx.fill();

    /* 도시 밖 먼 숲 — 배경의 빈 들판을 채운다 */
    var forestCol = "rgba(" + Math.max(0, pal.hill2[0] - 16) + "," + Math.max(0, pal.hill2[1] - 12) + "," + Math.max(0, pal.hill2[2] - 14) + ",.75)";
    var forestCol2 = "rgba(" + Math.max(0, pal.hill2[0] - 24) + "," + Math.max(0, pal.hill2[1] - 20) + "," + Math.max(0, pal.hill2[2] - 20) + ",.85)";
    for (var f = 0; f < 18; f++) {
      var fx = (f * 0.059 + (f % 3) * 0.017) * w - 10;
      var fy = h * (0.66 + ((f * 7) % 5) * 0.043);
      var fs = 0.75 + (f % 4) * 0.18;
      ctx.fillStyle = forestCol;
      ctx.beginPath(); ctx.ellipse(fx + 2, fy + 3, 9 * fs, 7 * fs, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(fx - 5 * fs, fy + 4, 6 * fs, 5 * fs, 0, 0, 7); ctx.fill();
      ctx.fillStyle = forestCol2;
      ctx.fillRect(fx - 1, fy + 6, 2, 5);
      ctx.beginPath(); ctx.ellipse(fx - 2 * fs, fy - 1, 6.5 * fs, 6 * fs, 0, 0, 7); ctx.fill();
    }
  }

  /* ══════════════════ 지형 ══════════════════ */
  var GRASS = ["#6aa96b", "#64a266", "#71b273", "#5d9a60", "#6cad6e"];
  var PARK = ["#78bd6c", "#80c471", "#72b567"];
  var FOREST = ["#4a8b53", "#44844d", "#4e9257"];
  var SAND = ["#ddca9c", "#d7c193", "#e1ce9f"];

  function drawGround(t, sun) {
    drawWorldBase();
    var margin = 90;
    var total = (GRID - 1) * 2;
    for (var sum = 0; sum <= total; sum++) {
      for (var gx = 0; gx < GRID; gx++) {
        var gy = sum - gx;
        if (gy < 0 || gy >= GRID) continue;
        var w = worldOf(gx, gy);
        var s = projectWorld(w.x, w.y, cam);
        /* 뷰포트 밖 타일은 건너뛴다 (컬링) */
        if (s.x < -margin || s.x > cam.viewW + margin || s.y < -margin || s.y > cam.viewH + margin * 1.6) continue;
        drawTile(gx, gy, w, t, sun);
      }
    }
    drawCloudShadows(t);
  }

  function drawWorldBase() {
    /* 도시 전체를 받치는 흙 단면 — 미니어처 디오라마 느낌 */
    var hw = GRID * TILE_W / 2, hd = GRID * TILE_H / 2;
    var c = worldOf(GRID / 2, GRID / 2);
    var top = { x: c.x, y: c.y - hd }, right = { x: c.x + hw, y: c.y },
        bottom = { x: c.x, y: c.y + hd }, left = { x: c.x - hw, y: c.y };
    var depth = 16;
    ctx.fillStyle = C("#5b4a37");
    ctx.beginPath();
    ctx.moveTo(left.x, left.y); ctx.lineTo(bottom.x, bottom.y);
    ctx.lineTo(bottom.x, bottom.y + depth); ctx.lineTo(left.x, left.y + depth);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = C("#463829");
    ctx.beginPath();
    ctx.moveTo(bottom.x, bottom.y); ctx.lineTo(right.x, right.y);
    ctx.lineTo(right.x, right.y + depth); ctx.lineTo(bottom.x, bottom.y + depth);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.06)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(right.x, right.y); ctx.stroke();
  }

  function drawTile(gx, gy, w, t, sun) {
    var hw = TILE_W / 2, hd = TILE_H / 2;
    var terr = terrainAt(gx, gy);
    var h = hash01(gx * 73 + gy * 191 + 7);
    var snow = city.weather === "snow";

    if (terr === "~") { drawWater(gx, gy, w, t, sun, h); return; }
    if (terr === "=") { drawBridge(gx, gy, w, t, sun); return; }

    var col;
    if (terr === "r") {
      col = h < 0.5 ? "#4d5360" : "#484e5a";
      diamondPath(w.x, w.y, hw - 0.3, hd - 0.3);
      ctx.fillStyle = C(shadeHex(col, h < 0.5 ? 2 : -4));
      ctx.fill();
      /* 아스팔트 자갈 질감 */
      ctx.fillStyle = "rgba(255,255,255,.045)";
      for (var i = 0; i < 3; i++) {
        var a = hash01(gx * 17 + gy * 31 + i * 7), b = hash01(gx * 13 + gy * 11 + i * 3);
        ctx.fillRect(w.x + (a - 0.5) * 26, w.y + (b - 0.5) * 12, 1.2, 1.2);
      }
      drawRoadMarks(gx, gy, w, h, sun);
      drawCurbs(gx, gy, w);
    } else {
      if (terr === "p") {
        col = h < 0.5 ? "#ded2b6" : "#d7caac";
        diamondPath(w.x, w.y, hw - 0.3, hd - 0.3);
        ctx.fillStyle = C(shadeHex(col, (gx + gy) % 2 ? 2 : -3)); ctx.fill();
        ctx.strokeStyle = "rgba(120,100,70,.18)";
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(w.x - hw / 2, w.y - hd / 2); ctx.lineTo(w.x + hw / 2, w.y + hd / 2);
        ctx.moveTo(w.x + hw / 2, w.y - hd / 2); ctx.lineTo(w.x - hw / 2, w.y + hd / 2);
        ctx.stroke();
        ctx.fillStyle = "rgba(120,100,70,.16)";
        ctx.beginPath(); ctx.arc(w.x, w.y, 0.8, 0, 7); ctx.fill();
      } else {
        var palette = terr === "forest" ? FOREST : terr === "park" || terr === "island" ? PARK :
                      terr === "sand" ? SAND : terr === "camp" ? ["#b99a6b", "#b3946a", "#bfa173"] : GRASS;
        col = palette[Math.floor(h * palette.length) % palette.length];
        diamondPath(w.x, w.y, hw - 0.3, hd - 0.3);
        ctx.fillStyle = C(shadeHex(col, (gx + gy) % 2 ? 4 : -2));
        ctx.fill();
        ctx.strokeStyle = "rgba(20,60,30,.10)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
        if (cam.zoom > 0.75) drawGroundDetail(gx, gy, w, h, terr, sun);
      }
      if (snow) {
        ctx.fillStyle = "rgba(255,255,255,.42)";
        diamondPath(w.x, w.y, hw - 0.3, hd - 0.3);
        ctx.fill();
      }
    }
  }

  var shadeHexCache = {};
  function shadeHex(hex, amt) {
    var key = hex + amt;
    if (shadeHexCache[key]) return shadeHexCache[key];
    var c = hexToRgb(hex);
    var r = Math.max(0, Math.min(255, c[0] + amt));
    var g = Math.max(0, Math.min(255, c[1] + amt));
    var b = Math.max(0, Math.min(255, c[2] + amt));
    var out = "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
    shadeHexCache[key] = out;
    return out;
  }

  function drawGroundDetail(gx, gy, w, h, terr, sun) {
    if (terr === "water") return;
    var n = terr === "forest" ? 4 : terr === "sand" ? 2 : 2;
    for (var k = 0; k < n; k++) {
      var a = hash01(gx * 11 + gy * 29 + k * 5);
      var b = hash01(gx * 17 + gy * 13 + k * 7);
      var px = w.x + (a - 0.5) * 30, py = w.y + (b - 0.5) * 15;
      if (terr === "sand") {
        ctx.fillStyle = "rgba(150,125,85,.35)";
        ctx.beginPath(); ctx.arc(px, py, 0.8, 0, 7); ctx.fill();
      } else if (terr === "forest") {
        ctx.fillStyle = "rgba(28,86,48,.5)";
        ctx.beginPath(); ctx.ellipse(px, py, 1.6, 0.9, a * 3, 0, 7); ctx.fill();
      } else {
        ctx.strokeStyle = "rgba(30,96,56,.40)";
        ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - 1.1, py - 2.6); ctx.stroke();
        if (h > 0.86) {
          ctx.fillStyle = h > 0.94 ? C("#ffe066") : C("#ff9ecb");
          ctx.beginPath(); ctx.arc(px - 1.1, py - 3.2, 1.2, 0, 7); ctx.fill();
        }
      }
    }
  }

  function drawWater(gx, gy, w, t, sun, h) {
    var hw = TILE_W / 2, hd = TILE_H / 2;
    var nightness = clamp((0.2 - sun.elevation) / 0.4, 0, 1);
    var base = nightness > 0.3 ? "#1f4f7a" : "#4d99c8";
    diamondPath(w.x, w.y, hw + 1.2, hd + 1.2);
    ctx.fillStyle = C(base);
    ctx.fill();

    /* 물결·반짝임 — 타일 경계에서 잘리지 않도록 클립 없이 그린다 */
    ctx.strokeStyle = "rgba(255,255,255," + (0.20 + 0.14 * Math.sin(t + h * 4)).toFixed(2) + ")";
    ctx.lineWidth = 1;
    for (var i = 0; i < 2; i++) {
      var ph = t * 1.3 + i * 1.9 + h * 5;
      var yy = w.y - 5 + i * 8 + Math.sin(ph) * 1.6;
      ctx.beginPath();
      ctx.moveTo(w.x - 14 + Math.sin(ph) * 3, yy);
      ctx.quadraticCurveTo(w.x, yy - 2.4, w.x + 14, yy);
      ctx.stroke();
    }
    /* 달빛 반사 */
    if (nightness > 0.25) {
      ctx.fillStyle = "rgba(230,240,255," + (0.38 * nightness).toFixed(2) + ")";
      ctx.fillRect(w.x - 10, w.y - 1 + Math.sin(t * 1.2 + h * 6) * 2, 20, 1.6);
    }
    /* 햇빛 반짝임 */
    if (sun.elevation > 0.2) {
      var sp = 0.5 + 0.5 * Math.sin(t * 2.2 + h * 12);
      ctx.fillStyle = "rgba(255,255,240," + (0.55 * sp).toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(w.x + Math.sin(h * 9) * 9, w.y + Math.cos(h * 7) * 4, 1.2, 0, 7); ctx.fill();
    }

    /* 모래사장 경계 물거품 */
    var dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
    for (var d = 0; d < dirs.length; d++) {
      var nx = gx + dirs[d][0], ny = gy + dirs[d][1];
      if (!inBounds(nx, ny) || isWater(nx, ny)) continue;
      ctx.strokeStyle = "rgba(255,255,255," + (0.32 + 0.18 * Math.sin(t * 2 + gx + gy)).toFixed(2) + ")";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      var e1, e2;
      if (dirs[d][0] === 0 && dirs[d][1] === -1) { e1 = { x: w.x - hw, y: w.y }; e2 = { x: w.x, y: w.y - hd }; }
      else if (dirs[d][0] === 0 && dirs[d][1] === 1) { e1 = { x: w.x, y: w.y + hd }; e2 = { x: w.x + hw, y: w.y }; }
      else if (dirs[d][0] === -1) { e1 = { x: w.x, y: w.y + hd }; e2 = { x: w.x - hw, y: w.y }; }
      else { e1 = { x: w.x + hw, y: w.y }; e2 = { x: w.x, y: w.y - hd }; }
      ctx.moveTo(e1.x, e1.y);
      ctx.lineTo(e2.x, e2.y);
      ctx.stroke();
    }
  }

  function bridgeLike(gx, gy) {
    if (!inBounds(gx, gy)) return false;
    var t = terrainAt(gx, gy);
    return t === "=" || t === "i" || t === "s" || t === "r" || t === "." || t === ",";
  }

  function drawBridge(gx, gy, w, t, sun) {
    drawWater(gx, gy, w, t, sun, 0.5);
    var alongGy = bridgeLike(gx, gy - 1) && bridgeLike(gx, gy + 1);
    var ax = alongGy ? -26 : 26, ay = 20;
    var len = Math.hypot(ax, ay);
    ax /= len; ay /= len;
    var px = -ay, py = ax;
    var halfL = 31, halfW = 13;
    function pt(a, p) { return { x: w.x + ax * a + px * p, y: w.y + ay * a + py * p }; }
    var c1 = pt(-halfL, -halfW), c2 = pt(halfL, -halfW), c3 = pt(halfL, halfW), c4 = pt(-halfL, halfW);
    /* 교각 그림자 */
    ctx.fillStyle = "rgba(8,20,34,.30)";
    ctx.beginPath();
    ctx.moveTo(c1.x + 4, c1.y + 8); ctx.lineTo(c2.x + 4, c2.y + 8);
    ctx.lineTo(c3.x + 4, c3.y + 8); ctx.lineTo(c4.x + 4, c4.y + 8);
    ctx.closePath(); ctx.fill();
    /* 나무 상판 */
    ctx.beginPath();
    ctx.moveTo(c1.x, c1.y); ctx.lineTo(c2.x, c2.y); ctx.lineTo(c3.x, c3.y); ctx.lineTo(c4.x, c4.y);
    ctx.closePath();
    ctx.fillStyle = C("#a9773f"); ctx.fill();
    /* 넓은 판자 */
    ctx.strokeStyle = C("#8a5f30");
    ctx.lineWidth = 0.9;
    for (var i = -4; i <= 4; i++) {
      var a1 = pt(i * halfL / 4.6, -halfW), a2 = pt(i * halfL / 4.6, halfW);
      ctx.beginPath(); ctx.moveTo(a1.x, a1.y); ctx.lineTo(a2.x, a2.y); ctx.stroke();
    }
    /* 난간 */
    ctx.strokeStyle = C("#7c5429");
    ctx.lineWidth = 2.2;
    for (var side = -1; side <= 1; side += 2) {
      var s1 = pt(-halfL, side * (halfW - 1)), s2 = pt(halfL, side * (halfW - 1));
      ctx.beginPath(); ctx.moveTo(s1.x, s1.y - 7); ctx.lineTo(s2.x, s2.y - 7); ctx.stroke();
      ctx.strokeStyle = C("#c99a5e");
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(s1.x, s1.y - 10); ctx.lineTo(s2.x, s2.y - 10); ctx.stroke();
      ctx.strokeStyle = C("#7c5429");
      ctx.lineWidth = 2.2;
      for (var k = 0; k <= 3; k++) {
        var p2 = pt(-halfL + k * halfL * 2 / 3, side * (halfW - 1));
        ctx.beginPath(); ctx.moveTo(p2.x, p2.y); ctx.lineTo(p2.x, p2.y - 10); ctx.stroke();
      }
    }
  }

  function roadAxes(gx, gy) {
    return { h: (gy === 4 || gy === 8 || gy === 12), v: (gx === 4 || gx === 8 || gx === 12) };
  }
  function isIntersection(gx, gy) { var a = roadAxes(gx, gy); return a.h && a.v; }
  function nearIntersection(gx, gy) {
    if (!isRoad(gx, gy)) return false;
    var a = roadAxes(gx, gy);
    if (a.h && !a.v) return isIntersection(gx - 1, gy) || isIntersection(gx + 1, gy);
    if (a.v && !a.h) return isIntersection(gx, gy - 1) || isIntersection(gx, gy + 1);
    return false;
  }

  function drawRoadMarks(gx, gy, w, h, sun) {
    var hw = TILE_W / 2, hd = TILE_H / 2;
    var a = roadAxes(gx, gy);
    if (!a.h && !a.v) return;
    if (a.h && a.v) {
      /* 교차로 — 중앙 점선 없이 */
      return;
    }
    var horizontal = a.h;
    var dx = horizontal ? hw : -hw, dy = hd;
    /* 중앙선 점선 */
    if (!nearIntersection(gx, gy)) {
      ctx.save();
      ctx.globalAlpha = 0.62;
      ctx.strokeStyle = C("#f2edcf");
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 6]);
      ctx.beginPath();
      ctx.moveTo(w.x - dx * 0.62, w.y - dy * 0.62);
      ctx.lineTo(w.x + dx * 0.62, w.y + dy * 0.62);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    /* 횡단보도 — 도로를 가로지르는 흰 줄무늬 */
    if (nearIntersection(gx, gy)) {
      var alongX, alongY, crossX, crossY;
      if (a.h) { alongX = hw; alongY = hd; crossX = -hw; crossY = hd; }
      else { alongX = -hw; alongY = hd; crossX = hw; crossY = hd; }
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = C("#f4f2e4");
      ctx.lineWidth = 1.7;
      for (var i = -1.5; i <= 1.5; i++) {
        var bx = w.x + alongX * 0.19 * i;
        var by = w.y + alongY * 0.19 * i;
        ctx.beginPath();
        ctx.moveTo(bx - crossX * 0.52, by - crossY * 0.52);
        ctx.lineTo(bx + crossX * 0.52, by + crossY * 0.52);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawCurbs(gx, gy, w) {
    var hw = TILE_W / 2, hd = TILE_H / 2;
    var edges = [];
    if (!isRoad(gx, gy - 1) && inBounds(gx, gy - 1)) edges.push([w.x, w.y - hd, w.x + hw, w.y]);
    if (!isRoad(gx + 1, gy) && inBounds(gx + 1, gy)) edges.push([w.x + hw, w.y, w.x, w.y + hd]);
    if (!isRoad(gx - 1, gy) && inBounds(gx - 1, gy)) edges.push([w.x - hw, w.y, w.x, w.y - hd]);
    if (!isRoad(gx, gy + 1) && inBounds(gx, gy + 1)) edges.push([w.x, w.y + hd, w.x - hw, w.y]);
    for (var i = 0; i < edges.length; i++) {
      var x1 = edges[i][0], y1 = edges[i][1], x2 = edges[i][2], y2 = edges[i][3];
      var mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      var dx = w.x - mx, dy = w.y - my;
      var len = Math.hypot(dx, dy) || 1;
      var ox = dx / len * 2.6, oy = dy / len * 2.6;
      /* 인도 포장 띠 */
      ctx.strokeStyle = C("#b8b5aa");
      ctx.lineWidth = 4.2;
      ctx.beginPath(); ctx.moveTo(x1 + ox, y1 + oy); ctx.lineTo(x2 + ox, y2 + oy); ctx.stroke();
      /* 연석 */
      ctx.strokeStyle = C("#e4e1d6");
      ctx.lineWidth = 1.7;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = "rgba(40,40,45,.30)";
      ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.moveTo(x1 + ox * 2.2, y1 + oy * 2.2); ctx.lineTo(x2 + ox * 2.2, y2 + oy * 2.2); ctx.stroke();
    }
  }

  function drawCloudShadows(t) {
    ctx.save();
    cloudShadows.forEach(function (c, i) {
      var x = ((c.x + t * c.v) % 900) - 200;
      var y = c.y + Math.sin(t * 0.08 + i) * 20;
      var g = ctx.createRadialGradient(x, y, 10, x, y, c.rx);
      g.addColorStop(0, "rgba(12,22,36,.13)");
      g.addColorStop(0.6, "rgba(12,22,36,.07)");
      g.addColorStop(1, "rgba(12,22,36,0)");
      ctx.fillStyle = g;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, c.ry / c.rx);
      ctx.beginPath(); ctx.arc(0, 0, c.rx, 0, 7); ctx.fill();
      ctx.restore();
    });
    ctx.restore();
  }

  /* ══════════════════ 그림자 ══════════════════ */
  function drawShadow(cx, cy, rx, ry, sun, alpha, height) {
    alpha = alpha == null ? 0.22 : alpha;
    /* 바닥 접지 그림자 */
    ctx.fillStyle = "rgba(8,14,26," + (alpha * 0.5).toFixed(3) + ")";
    ellipse(cx, cy + 0.6, rx * 0.95, ry * 0.9);
    if (sun.elevation <= 0.06) return;
    var len = sun.shadowLen * (0.5 + Math.min(1.25, (height || 20) / 48));
    var dx = sun.shadowDir * len * rx * 0.55;
    var dy = len * ry * 0.5;
    ctx.save();
    ctx.translate(cx + dx, cy + dy);
    ctx.rotate(sun.shadowDir * 0.10);
    ctx.scale(1 + len * 0.28, 0.66);
    ctx.fillStyle = "rgba(10,16,28," + (alpha * 0.42).toFixed(3) + ")";
    ellipse(0, 0, rx, rx * 0.92);
    ctx.fillStyle = "rgba(10,16,28," + (alpha * 0.52).toFixed(3) + ")";
    ellipse(-rx * 0.08, 0, rx * 0.7, rx * 0.68);
    ctx.restore();
  }

  /* ══════════════════ 엔티티 정렬·그리기 ══════════════════ */
  /* ══════════════════ 거리 소품 ══════════════════ */
  var PROPS = [];
  var LAKE_PROPS = [
    { kind: 5, gx: 10, gy: 1 }, { kind: 6, gx: 13, gy: 2 }, { kind: 6, gx: 14, gy: 2 },
    { kind: 7, gx: 11, gy: 3 }, { kind: 7, gx: 15, gy: 2 }, { kind: 7, gx: 9, gy: 0 },
    { kind: 8, gx: 12, gy: 1 }
  ];
  function initProps() {
    PROPS = [];
    LAKE_PROPS.forEach(function (p) { PROPS.push(p); });
    for (var gy = 0; gy < GRID; gy++) {
      for (var gx = 0; gx < GRID; gx++) {
        var t = terrainAt(gx, gy);
        if (t !== "." && t !== "," && t !== "p") continue;
        if (structureAt(city, gx, gy)) continue;
        var near = isRoad(gx, gy - 1) || isRoad(gx, gy + 1) || isRoad(gx - 1, gy) || isRoad(gx + 1, gy);
        if (!near) continue;
        if ((gx * 7 + gy * 5) % 6 !== 2) continue;
        var hv = hash01(gx * 37 + gy * 53 + 11);
        PROPS.push({ gx: gx, gy: gy, kind: Math.floor(hv * 5), v: hv });
      }
    }
  }

  function drawProp(p, t, sun) {
    var w = worldOf(p.gx, p.gy);
    var cx = w.x, cy = w.y;
    ctx.fillStyle = "rgba(8,14,26,.16)";
    ellipse(cx + sun.shadowDir * 2, cy + 0.8, 4, 1.8);
    if (p.kind === 0) {
      /* 쓰레기통 */
      ctx.fillStyle = C("#4f6b57");
      roundRect(cx - 2.4, cy - 6, 4.8, 6.4, 1.2); ctx.fill();
      ctx.fillStyle = C("#6d8a72");
      roundRect(cx - 2.8, cy - 7.2, 5.6, 1.6, 0.8); ctx.fill();
    } else if (p.kind === 1) {
      /* 화단 */
      ctx.fillStyle = C("#a9773f");
      roundRect(cx - 4, cy - 3.2, 8, 3.6, 0.8); ctx.fill();
      ctx.fillStyle = C("#4fae67");
      ellipse(cx - 1.6, cy - 4.6, 2.4, 2);
      ellipse(cx + 1.6, cy - 4.4, 2.2, 1.9);
      ctx.fillStyle = C(p.v > 0.5 ? "#ff9ecb" : "#ffe066");
      ctx.beginPath(); ctx.arc(cx - 1.6, cy - 6, 0.9, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + 1.6, cy - 5.6, 0.8, 0, 7); ctx.fill();
    } else if (p.kind === 2) {
      /* 소화전 */
      ctx.fillStyle = C("#c9453f");
      roundRect(cx - 1.6, cy - 5, 3.2, 5, 1); ctx.fill();
      ctx.fillStyle = C("#e8c56a");
      ctx.fillRect(cx - 2.6, cy - 4.4, 5.2, 1.1);
    } else if (p.kind === 3) {
      /* 자전거 */
      ctx.strokeStyle = C("#3f4652"); ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.arc(cx - 3, cy - 1.6, 2, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx + 3, cy - 1.6, 2, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx - 3, cy - 1.6); ctx.lineTo(cx, cy - 4.4); ctx.lineTo(cx + 3, cy - 1.6); ctx.stroke();
      ctx.strokeStyle = C("#c9453f"); ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(cx, cy - 4.4); ctx.lineTo(cx + 1.4, cy - 4.4); ctx.stroke();
    } else if (p.kind === 5) {
      /* 나룻배 */
      ctx.save();
      ctx.translate(cx, cy - 1);
      ctx.rotate(-0.12 + Math.sin(t * 0.8) * 0.03);
      ctx.fillStyle = C("#7a4f28");
      ctx.beginPath();
      ctx.moveTo(-9, -2.4); ctx.quadraticCurveTo(0, -5.6, 9, -2.4);
      ctx.quadraticCurveTo(0, 3.4, -9, -2.4);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = C("#a9773f");
      ctx.beginPath();
      ctx.moveTo(-7.4, -2.2); ctx.quadraticCurveTo(0, -4.6, 7.4, -2.2);
      ctx.quadraticCurveTo(0, 2.2, -7.4, -2.2);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = C("#c99a5e");
      ctx.fillRect(-3, -3.4, 6, 1.4);
      ctx.strokeStyle = C("#6b4a2f"); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(4, -2.6); ctx.lineTo(9, 3); ctx.stroke();
      ctx.restore();
    } else if (p.kind === 6) {
      /* 오리 */
      var bob = Math.sin(t * 1.6 + p.gx * 2) * 0.8;
      ctx.fillStyle = "rgba(255,255,255,.35)";
      ctx.beginPath(); ctx.ellipse(cx + 2, cy + 1, 5, 1.4, 0, 0, 7); ctx.fill();
      ctx.fillStyle = C("#f6f2e6");
      ctx.beginPath(); ctx.ellipse(cx, cy - 2 + bob, 3.4, 2.4, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + 2.6, cy - 4 + bob, 1.6, 0, 7); ctx.fill();
      ctx.fillStyle = C("#e8a33d");
      ctx.beginPath(); ctx.moveTo(cx + 4.1, cy - 4.2 + bob); ctx.lineTo(cx + 6, cy - 3.6 + bob); ctx.lineTo(cx + 4.1, cy - 3.1 + bob); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#2c2c2c";
      ctx.beginPath(); ctx.arc(cx + 3.1, cy - 4.4 + bob, 0.4, 0, 7); ctx.fill();
    } else if (p.kind === 7) {
      /* 갈대 */
      for (var ri = 0; ri < 4; ri++) {
        var rx = cx + (hash01(p.gx * 13 + ri) - 0.5) * 14;
        var rh = 9 + hash01(p.gy * 17 + ri) * 7;
        ctx.strokeStyle = C("#6f8f46");
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(rx, cy + 2);
        ctx.quadraticCurveTo(rx + 1.5, cy - rh * 0.6, rx + Math.sin(t * 1.4 + ri) * 2, cy - rh);
        ctx.stroke();
        ctx.fillStyle = C("#a8894c");
        ctx.beginPath(); ctx.ellipse(rx + Math.sin(t * 1.4 + ri) * 2, cy - rh, 0.8, 2.2, 0, 0, 7); ctx.fill();
      }
    } else if (p.kind === 8) {
      /* 섬 바위 */
      ctx.fillStyle = C("#8d8b84");
      ellipse(cx - 4, cy + 1, 4.4, 2.6);
      ellipse(cx + 2, cy + 2, 3.2, 2);
      ctx.fillStyle = "rgba(255,255,255,.22)";
      ellipse(cx - 4.6, cy - 0.4, 2.4, 1);
    } else {
      /* 우체통 */
      ctx.fillStyle = C("#b8352f");
      roundRect(cx - 2.2, cy - 6.6, 4.4, 4.6, 1.2); ctx.fill();
      ctx.fillStyle = C("#7a2320");
      ctx.fillRect(cx - 1.4, cy - 5.4, 2.8, 0.9);
      ctx.fillStyle = C("#5f6673");
      ctx.fillRect(cx - 0.5, cy - 2, 1, 2);
    }
  }

  function drawEntities(t, sun) {
    var list = [];
    var margin = 140;
    for (var i = 0; i < city.structures.length; i++) {
      var s = city.structures[i];
      var w = worldOf(s.gx, s.gy);
      var sc = projectWorld(w.x, w.y, cam);
      if (sc.x < -margin || sc.x > cam.viewW + margin || sc.y < -margin || sc.y > cam.viewH + margin * 1.8) continue;
      list.push({ d: w.y, r: 0, s: s });
    }
    for (var pi = 0; pi < PROPS.length; pi++) {
      var pr = PROPS[pi];
      var pw = worldOf(pr.gx, pr.gy);
      list.push({ d: pw.y - 0.2, r: -1, prop: pr });
    }
    for (var j = 0; j < city.items.length; j++) {
      var it = city.items[j];
      var iw = worldOf(it.gx, it.gy);
      list.push({ d: iw.y, r: 1, it: it });
    }
    for (var k = 0; k < city.citizens.length; k++) {
      var c = city.citizens[k];
      var p = dispPos[c.id] || c;
      var cw = worldOf(p.x, p.y);
      list.push({ d: cw.y, r: 2, c: c });
    }
    for (var m = 0; m < cars.length; m++) {
      var car = cars[m];
      list.push({ d: car.wy, r: 2, car: car });
    }
    list.sort(function (a, b) { return a.d - b.d || a.r - b.r; });
    for (var n = 0; n < list.length; n++) {
      var e = list[n];
      if (e.prop) drawProp(e.prop, t, sun);
      else if (e.s) drawStructure(e.s, t, sun);
      else if (e.it) drawItem(e.it, t, sun);
      else if (e.c) drawCitizen(e.c, t, sun);
      else if (e.car) drawCar(e.car, t, sun);
    }
  }

  function drawStructure(s, t, sun) {
    var w = worldOf(s.gx, s.gy);
    var cue = { cx: w.x, cy: w.y };
    switch (s.kind) {
      case "house": drawHouse(cue.cx, cue.cy, s, t, sun); break;
      case "apartment": drawApartment(cue.cx, cue.cy, s, t, sun); break;
      case "shop": drawShop(cue.cx, cue.cy, s, t, sun); break;
      case "cafe": drawCafe(cue.cx, cue.cy, s, t, sun); break;
      case "mart": drawMart(cue.cx, cue.cy, s, t, sun); break;
      case "library": drawLibrary(cue.cx, cue.cy, s, t, sun); break;
      case "lab": drawLab(cue.cx, cue.cy, s, t, sun); break;
      case "cityhall": drawCityHall(cue.cx, cue.cy, s, t, sun); break;
      case "court": drawCourt(cue.cx, cue.cy, s, t, sun); break;
      case "bench": drawBench(cue.cx, cue.cy, s, t, sun); break;
      case "fountain": drawFountain(cue.cx, cue.cy, s, t, sun); break;
      case "gazebo": drawGazebo(cue.cx, cue.cy, s, t, sun); break;
      case "tent": drawTent(cue.cx, cue.cy, s, t, sun); break;
      case "tree": drawTree(cue.cx, cue.cy, s, t, sun); break;
      case "lamp": drawLamp(cue.cx, cue.cy, s, t, sun); break;
      case "signal": drawSignal(cue.cx, cue.cy, s, t, sun); break;
      case "fire": drawFire(cue.cx, cue.cy, s, t, sun); break;
      case "jail": drawJail(cue.cx, cue.cy, s, t, sun); break;
    }
  }

  /* ── 3D 박스 ─────────────────────────────────────────── */
  function isoBox(cx, cy, hw, hd, h, top, left, right, sun) {
    var leftLit = sun.azimuth < 0;
    var lc = shade(left, leftLit ? 8 : -30);
    var rc = shade(right, leftLit ? -30 : 8);
    ctx.beginPath();
    ctx.moveTo(cx - hw, cy); ctx.lineTo(cx, cy + hd); ctx.lineTo(cx, cy + hd - h); ctx.lineTo(cx - hw, cy - h);
    ctx.closePath();
    ctx.fillStyle = lc; ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,.10)";
    ctx.beginPath();
    ctx.moveTo(cx - hw, cy - 1); ctx.lineTo(cx, cy + hd - 1); ctx.lineTo(cx, cy + hd - h * 0.55); ctx.lineTo(cx - hw, cy - h * 0.55);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy + hd); ctx.lineTo(cx + hw, cy); ctx.lineTo(cx + hw, cy - h); ctx.lineTo(cx, cy + hd - h);
    ctx.closePath();
    ctx.fillStyle = rc; ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.07)";
    ctx.beginPath();
    ctx.moveTo(cx, cy + hd); ctx.lineTo(cx + hw, cy); ctx.lineTo(cx + hw, cy - h * 0.5); ctx.lineTo(cx, cy + hd - h * 0.5);
    ctx.closePath(); ctx.fill();
    diamondPath(cx, cy - h, hw, hd);
    ctx.fillStyle = C(top);
    ctx.fill();
    ctx.strokeStyle = "rgba(20,18,12,.18)"; ctx.lineWidth = 0.8;
    diamondPath(cx, cy - h, hw, hd); ctx.stroke();
    /* 벽 하단 걸레받이(플린스) */
    ctx.fillStyle = "rgba(40,32,24,.16)";
    ctx.beginPath();
    ctx.moveTo(cx - hw, cy); ctx.lineTo(cx, cy + hd); ctx.lineTo(cx, cy + hd - 2.4); ctx.lineTo(cx - hw, cy - 2.4);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy + hd); ctx.lineTo(cx + hw, cy); ctx.lineTo(cx + hw, cy - 2.4); ctx.lineTo(cx, cy + hd - 2.4);
    ctx.closePath(); ctx.fill();
    /* 벽 마감선·모서리 — 가까이 볼 때의 디테일 */
    if (cam.zoom > 0.95 && h > 18) {
      ctx.strokeStyle = "rgba(40,30,20,.10)";
      ctx.lineWidth = 0.7;
      for (var li = 1; li <= 3; li++) {
        var ly = h * li / 4;
        ctx.beginPath();
        ctx.moveTo(cx - hw, cy - ly); ctx.lineTo(cx, cy + hd - ly);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx, cy + hd - ly); ctx.lineTo(cx + hw, cy - ly);
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(255,255,255,.16)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx, cy + hd); ctx.lineTo(cx, cy + hd - h);
      ctx.stroke();
    }
    return { left: lc, right: rc };
  }

  function roofGable(cx, cy, hw, hd, h, rh, roof, sun, snow) {
    var ow = hw + 2, od = hd + 1.6;
    var litRight = sun.azimuth >= 0;
    ctx.beginPath();
    ctx.moveTo(cx - ow, cy - h);
    ctx.lineTo(cx, cy + od - h);
    ctx.lineTo(cx, cy - h - rh);
    ctx.closePath();
    ctx.fillStyle = C(shadeHex(roof, litRight ? -26 : 6));
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy + od - h);
    ctx.lineTo(cx + ow, cy - h);
    ctx.lineTo(cx, cy - h - rh);
    ctx.closePath();
    ctx.fillStyle = C(shadeHex(roof, litRight ? 8 : -26));
    ctx.fill();
    /* 용마루 하이라이트 */
    ctx.strokeStyle = "rgba(255,255,255,.28)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx, cy + od - h); ctx.lineTo(cx, cy - h - rh); ctx.stroke();
    /* 처마 */
    ctx.strokeStyle = "rgba(30,20,10,.25)"; ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx - ow, cy - h); ctx.lineTo(cx, cy + od - h); ctx.lineTo(cx + ow, cy - h);
    ctx.stroke();
    /* 처마 두께 */
    ctx.strokeStyle = C(shadeHex(roof, -44));
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(cx - ow, cy - h + 1.4); ctx.lineTo(cx, cy + od - h + 1.4); ctx.lineTo(cx + ow, cy - h + 1.4);
    ctx.stroke();
    /* 처마 밑 그림자 */
    ctx.fillStyle = "rgba(20,16,10,.18)";
    ctx.beginPath();
    ctx.moveTo(cx - ow + 2, cy - h + 0.5);
    ctx.lineTo(cx, cy + od - h - 1);
    ctx.lineTo(cx - ow + 2, cy - h + 5);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx + ow - 2, cy - h + 0.5);
    ctx.lineTo(cx, cy + od - h - 1);
    ctx.lineTo(cx + ow - 2, cy - h + 5);
    ctx.closePath(); ctx.fill();
    /* 지붕 기와 이음선 */
    ctx.strokeStyle = "rgba(30,20,10,.16)";
    ctx.lineWidth = 0.7;
    for (var ri = 1; ri <= 4; ri++) {
      var k1 = ri / 5;
      ctx.beginPath();
      ctx.moveTo(cx, cy - h - rh);
      ctx.lineTo(cx - ow + ow * k1, cy - h + od * k1);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy - h - rh);
      ctx.lineTo(cx + ow - ow * k1, cy - h + od * k1);
      ctx.stroke();
    }
    if (snow) {
      ctx.fillStyle = "rgba(255,255,255,.92)";
      ctx.beginPath();
      ctx.moveTo(cx - ow * 0.8, cy - h - rh * 0.24);
      ctx.lineTo(cx, cy - h - rh * 0.78);
      ctx.lineTo(cx + ow * 0.8, cy - h - rh * 0.24);
      ctx.lineTo(cx, cy + od - h - 1.4);
      ctx.closePath(); ctx.fill();
    }
  }

  function drawWindow(x, y, w, h, lit, warm) {
    ctx.fillStyle = C("#e9eef5");
    roundRect(x - w / 2 - 1, y - h / 2 - 1, w + 2, h + 2, 1.6); ctx.fill();
    ctx.fillStyle = lit ? (warm || "#ffca66") : C("#87a9c4");
    roundRect(x - w / 2, y - h / 2, w, h, 1.2); ctx.fill();
    if (!lit) {
      ctx.fillStyle = C("#b7d0e2");
      roundRect(x - w / 2, y - h / 2, w, h * 0.45, 1.2); ctx.fill();
    } else {
      ctx.fillStyle = "rgba(255,250,220,.75)";
      roundRect(x - w / 2, y - h / 2, w, h * 0.4, 1.2); ctx.fill();
    }
    /* 유리 반사광 */
    ctx.fillStyle = "rgba(255,255,255,.40)";
    ctx.beginPath();
    ctx.moveTo(x - w / 2 + 1, y + h / 2 - 1);
    ctx.lineTo(x - w / 2 + w * 0.55, y - h / 2 + 1);
    ctx.lineTo(x - w / 2 + w * 0.8, y - h / 2 + 1);
    ctx.lineTo(x - w / 2 + 1, y + h / 2 - h * 0.35);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = "rgba(60,50,35,.5)"; ctx.lineWidth = 0.7;
    roundRect(x - w / 2, y - h / 2, w, h, 1.2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y - h / 2); ctx.lineTo(x, y + h / 2); ctx.stroke();
    /* 창턱 */
    ctx.fillStyle = "rgba(250,246,236,.85)";
    ctx.fillRect(x - w / 2 - 1.4, y + h / 2 + 0.6, w + 2.8, 1.6);
    ctx.fillStyle = "rgba(60,50,35,.18)";
    ctx.fillRect(x - w / 2 - 1.4, y + h / 2 + 2.2, w + 2.8, 0.7);
  }

  function drawDoor(x, y, w, h, color) {
    ctx.fillStyle = C("#efe6d3");
    roundRect(x - w / 2 - 1.2, y - 1, w + 2.4, h + 1.4, 2); ctx.fill();
    ctx.fillStyle = C(color || "#7b5230");
    roundRect(x - w / 2, y, w, h, 1.6); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.16)";
    roundRect(x - w / 2 + 0.8, y + 1, w - 1.6, h - 2, 1); ctx.fill();
    ctx.fillStyle = C("#e8c56a");
    ctx.beginPath(); ctx.arc(x + w / 2 - 1.4, y + h * 0.55, 0.6, 0, 7); ctx.fill();
    /* 현관 계단 */
    ctx.fillStyle = C("#cdc3b0");
    ctx.beginPath();
    ctx.moveTo(x - w / 2 - 1.5, y + h);
    ctx.lineTo(x + w / 2 + 1.5, y + h);
    ctx.lineTo(x + w / 2 + 2.5, y + h + 1.6);
    ctx.lineTo(x - w / 2 - 2.5, y + h + 1.6);
    ctx.closePath(); ctx.fill();
  }

  function drawAwning(cx, cy, w, h, colA, colB, stripes) {
    stripes = stripes || 5;
    var sw = w / stripes;
    for (var i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 ? C(colA) : C(colB);
      ctx.beginPath();
      ctx.moveTo(cx - w / 2 + i * sw, cy);
      ctx.lineTo(cx - w / 2 + (i + 1) * sw, cy);
      ctx.lineTo(cx - w / 2 + (i + 1) * sw, cy - h);
      ctx.lineTo(cx - w / 2 + i * sw, cy - h);
      ctx.closePath(); ctx.fill();
      /* 물결 처마 */
      ctx.beginPath();
      ctx.arc(cx - w / 2 + i * sw + sw / 2, cy, sw / 2, 0, Math.PI);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(0,0,0,.12)";
    ctx.fillRect(cx - w / 2, cy - 1, w, 1.2);
  }

  function drawSign(cx, cy, text, bg, fg, size) {
    size = size || 7;
    ctx.font = "800 " + size + "px -apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif";
    var tw = ctx.measureText(text).width;
    var w = tw + 10, h = size + 6;
    ctx.fillStyle = C("#3c2c1e");
    roundRect(cx - w / 2, cy - h / 2, w, h, 3); ctx.fill();
    ctx.fillStyle = C(bg || "#5b3b2a");
    roundRect(cx - w / 2 + 0.8, cy - h / 2 + 0.8, w - 1.6, h - 1.6, 2.4); ctx.fill();
    ctx.fillStyle = fg || "#ffe9b8";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(text, cx, cy + 0.5);
    return w;
  }

  /* ── 집 ─────────────────────────────────────────────── */
  function drawHouse(cx, cy, s, t, sun) {
    var v = hashStr(s.id);
    var walls = ["#f6e7cf", "#f4dfd0", "#e9eefa", "#f0e6c8"];
    var roofs = ["#d9625c", "#d9793f", "#8d7bd6", "#4fa9a3", "#c96a4d"];
    var wall = walls[Math.floor(v * walls.length) % walls.length];
    var roof = roofs[Math.floor(v * roofs.length) % roofs.length];
    var hw = 18, hd = 12.5, wh = 24;
    drawShadow(cx - 2, cy + 2, hw + 4, hd * 0.95, sun, 0.26, 34);
    isoBox(cx, cy, hw, hd, wh, shadeHex(wall, 12), shadeHex(wall, -14), shadeHex(wall, 2), sun);
    roofGable(cx, cy, hw, hd, wh, 16, roof, sun, city.weather === "snow");
    /* 굴뚝 */
    isoBox(cx + 9, cy - wh - 2, 2.8, 2, 8, "#d9c3a3", "#b99d7c", "#cfb695", sun);
    drawSmoke(cx + 9, cy - wh - 12, t, v);
    /* 창문 */
    var lit = sun.lampGlow > 0.25 && v > 0.25;
    drawWindow(cx + 6, cy - 14, 8.5, 7.5, lit);
    drawWindow(cx - 12, cy - 17, 7.5, 6.5, lit && v > 0.5);
    drawDoor(cx - 1, cy - 8, 6.5, 9);
    /* 창가 화단 */
    ctx.fillStyle = C("#a9773f");
    roundRect(cx + 2.2, cy - 10.4, 8.6, 2, 0.6); ctx.fill();
    ctx.fillStyle = C(v > 0.5 ? "#ff8fab" : "#ffe066");
    for (var q = 0; q < 3; q++) {
      ctx.beginPath();
      ctx.arc(cx + 3.6 + q * 2.6, cy - 11.1 + (q % 2) * 0.5, 0.75, 0, 7);
      ctx.fill();
    }
    /* 화분 */
    ctx.fillStyle = C("#a5713f");
    ctx.fillRect(cx + 11, cy - 6, 3.4, 3);
    ctx.fillStyle = C("#4fae67");
    ellipse(cx + 12.7, cy - 7.4, 2.4, 2.2);
  }

  function drawSmoke(cx, cy, t, seed) {
    if (city.weather === "rain" || city.weather === "snow") return;
    for (var i = 0; i < 3; i++) {
      var ph = (t * 0.42 + i * 0.33 + seed) % 1;
      var x = cx + Math.sin(ph * 6 + seed * 9) * 3.2;
      var y = cy - ph * 17;
      var a = (1 - ph) * 0.32;
      ctx.fillStyle = "rgba(236,240,248," + a.toFixed(3) + ")";
      ctx.beginPath(); ctx.arc(x, y, 1.6 + ph * 2.6, 0, 7); ctx.fill();
    }
  }

  /* ── 아파트 ─────────────────────────────────────────── */
  function drawApartment(cx, cy, s, t, sun) {
    var v = hashStr(s.id);
    var walls = ["#dfe6f0", "#e8e2d6", "#e2e9df"];
    var wall = walls[Math.floor(v * walls.length) % walls.length];
    var hw = 19, hd = 13, wh = 52;
    drawShadow(cx - 2, cy + 2, hw + 5, hd, sun, 0.30, 70);
    isoBox(cx, cy, hw, hd, wh, shadeHex(wall, 14), shadeHex(wall, -12), shadeHex(wall, 4), sun);
    /* 옥상 물탱크·안테나 */
    isoBox(cx - 5, cy - wh + 2, 4, 3, 7, "#cfd6e2", "#aeb7c6", "#c2cad8", sun);
    ctx.strokeStyle = C("#8b93a3"); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(cx + 9, cy - wh); ctx.lineTo(cx + 9, cy - wh - 11); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + 6, cy - wh - 8); ctx.lineTo(cx + 12, cy - wh - 8); ctx.stroke();
    /* 창문 그리드 */
    var litBase = sun.lampGlow;
    for (var row = 0; row < 4; row++) {
      for (var col = 0; col < 2; col++) {
        var wx = cx - 9 + col * 13, wy = cy - 10 - row * 12;
        var lit = litBase > 0.25 && hash01(row * 31 + col * 17 + Math.floor(v * 100)) > 0.42;
        drawWindow(wx, wy, 7.5, 6.5, lit);
      }
    }
    /* 발코니 */
    ctx.strokeStyle = C("#9aa7ba"); ctx.lineWidth = 1.2;
    for (var b = 0; b < 3; b++) {
      var by = cy - 5 - b * 12;
      ctx.beginPath(); ctx.moveTo(cx + 6, by); ctx.lineTo(cx + 14, by - 4); ctx.stroke();
    }
    drawDoor(cx - 4, cy - 8, 7, 9, "#5b6b82");
  }

  function parapet(cx, cy, hw, hd, h, color) {
    ctx.strokeStyle = C(color || "#cfc3a8");
    ctx.lineWidth = 2.4;
    diamondPath(cx, cy - h, hw, hd); ctx.stroke();
    ctx.strokeStyle = "rgba(50,40,25,.22)";
    ctx.lineWidth = 0.8;
    diamondPath(cx, cy - h - 1.3, hw - 1.2, hd - 1); ctx.stroke();
  }

  /* ── 상점 ───────────────────────────────────────────── */
  function drawShop(cx, cy, s, t, sun) {
    var hw = 20, hd = 13.5, wh = 32;
    drawShadow(cx - 2, cy + 2, hw + 5, hd, sun, 0.26, 46);
    isoBox(cx, cy, hw, hd, wh, "#e2d1b0", "#e0c189", "#f0d8a8", sun);
    parapet(cx, cy, hw, hd, wh, "#d5c39f");
    /* 옥상 실외기·환기구 */
    isoBox(cx - 8, cy - wh + 4, 4, 2.6, 3.4, "#d9dee6", "#aab2bf", "#c5ccd8", sun);
    ctx.fillStyle = C("#9aa3b0");
    roundRect(cx + 7, cy - wh + 2.5, 4.6, 3, 0.8); ctx.fill();
    /* 지붕 처마 */
    ctx.fillStyle = C("#c98f4f");
    ctx.beginPath();
    ctx.moveTo(cx - hw - 1, cy - wh); ctx.lineTo(cx, cy + hd - wh + 1);
    ctx.lineTo(cx + hw + 1, cy - wh); ctx.lineTo(cx, cy - wh - 5);
    ctx.closePath(); ctx.fill();
    /* 차양 */
    drawAwning(cx + 2, cy + hd - 12, 30, 6, "#e2605c", "#fff4e2", 5);
    /* 큰 진열 창 */
    var lit = sun.lampGlow > 0.2;
    drawWindow(cx + 5, cy - 13, 13, 10, lit, "#ffd98a");
    drawDoor(cx - 9, cy - 13, 7, 12);
    drawSign(cx + 2, cy - wh + 7, "상점", "#7a3d2c", "#ffe9b8", 7.5);
    /* 과일 상자 */
    ctx.fillStyle = C("#b07a43");
    ctx.fillRect(cx - 20, cy - 4, 5, 3);
    ctx.fillStyle = C("#e2605c");
    ctx.beginPath(); ctx.arc(cx - 18.9, cy - 5.2, 1.3, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(cx - 16.9, cy - 5.4, 1.3, 0, 7); ctx.fill();
  }

  /* ── 카페 ───────────────────────────────────────────── */
  function drawCafe(cx, cy, s, t, sun) {
    var hw = 18, hd = 12.5, wh = 30;
    drawShadow(cx - 2, cy + 2, hw + 4, hd, sun, 0.25, 40);
    isoBox(cx, cy, hw, hd, wh, "#e6d8bd", "#dfc9a8", "#eddbc0", sun);
    parapet(cx, cy, hw, hd, wh, "#d8c8a8");
    /* 초록 차양 */
    drawAwning(cx + 1, cy + hd - 11, 28, 5.5, "#5d8a63", "#f6f1e4", 5);
    drawWindow(cx + 4, cy - 12, 13, 9, sun.lampGlow > 0.2, "#ffd9a0");
    drawDoor(cx - 10, cy - 12, 6.5, 11, "#5f4632");
    /* 간판 */
    drawSign(cx + 1, cy - wh + 6, "CAFE", "#4b3a2a", "#ffd9a8", 7);
    /* 야외 테이블 + 파라솔 */
    var tx = cx + 17, ty = cy + 3;
    ctx.strokeStyle = C("#8a6a4b"); ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx, ty - 9); ctx.stroke();
    ctx.fillStyle = C("#e8dcc4");
    ellipse(tx, ty - 9, 8, 3.4);
    ctx.fillStyle = C("#e3b04b");
    ellipse(tx, ty - 9.6, 5, 2.2);
    ctx.fillStyle = C("#f4ead6");
    ctx.beginPath(); ctx.arc(tx, ty - 1.5, 2.2, 0, 7); ctx.fill();
    ctx.strokeStyle = C("#cdbfa4"); ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(tx + 1, ty); ctx.lineTo(tx + 3, ty + 2.4); ctx.stroke();
    /* 컵 연기 */
    for (var i = 0; i < 2; i++) {
      var ph = (t * 0.5 + i * 0.5) % 1;
      ctx.fillStyle = "rgba(255,255,255," + ((1 - ph) * 0.3).toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(tx + Math.sin(ph * 5) * 1.6, ty - 12 - ph * 8, 1.4 + ph, 0, 7); ctx.fill();
    }
  }

  /* ── 편의점 ─────────────────────────────────────────── */
  function drawMart(cx, cy, s, t, sun) {
    var hw = 19, hd = 13, wh = 26;
    drawShadow(cx - 2, cy + 2, hw + 4, hd, sun, 0.24, 34);
    isoBox(cx, cy, hw, hd, wh, "#dde5ef", "#cfd9e8", "#e2eaf5", sun);
    parapet(cx, cy, hw, hd, wh, "#c9d3e0");
    /* 파란 띠 */
    ctx.fillStyle = C("#3f78c8");
    ctx.beginPath();
    ctx.moveTo(cx - hw, cy - 9); ctx.lineTo(cx, cy + hd - 9);
    ctx.lineTo(cx, cy + hd - 12); ctx.lineTo(cx - hw, cy - 12);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy + hd - 9); ctx.lineTo(cx + hw, cy - 9);
    ctx.lineTo(cx + hw, cy - 12); ctx.lineTo(cx, cy + hd - 12);
    ctx.closePath(); ctx.fill();
    drawWindow(cx + 4, cy - 16, 16, 8, sun.lampGlow > 0.2, "#dff0ff");
    drawWindow(cx - 12, cy - 16, 7, 8, sun.lampGlow > 0.2, "#dff0ff");
    drawDoor(cx - 2, cy - 11, 7, 10, "#48607e");
    drawSign(cx, cy - wh + 6, "편의점", "#2f5fa8", "#eaf4ff", 7);
  }

  /* ── 도서관 ─────────────────────────────────────────── */
  function drawLibrary(cx, cy, s, t, sun) {
    var hw = 21, hd = 14, wh = 44;
    drawShadow(cx - 2, cy + 2, hw + 5, hd, sun, 0.28, 62);
    isoBox(cx, cy, hw, hd, wh, "#f3efe3", "#d9d2c0", "#e8e2d2", sun);
    /* 기둥 */
    for (var i = 0; i < 3; i++) {
      var x = cx - 15 + i * 8;
      ctx.fillStyle = C("#fffdf6");
      ctx.beginPath();
      ctx.moveTo(x, cy + 1); ctx.lineTo(x + 2.4, cy - 1.2);
      ctx.lineTo(x + 2.4, cy - 26); ctx.lineTo(x, cy - 24);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(0,0,0,.08)";
      ctx.fillRect(x + 2, cy - 25, 0.8, 24);
    }
    roofGable(cx, cy, hw, hd, wh, 11, "#3f6fc4", sun, city.weather === "snow");
    drawSign(cx + 1, cy - wh - 4, "도서관", "#2d4f92", "#eaf1ff", 7);
    var lit = sun.lampGlow > 0.2;
    drawWindow(cx + 5, cy - 34, 10, 9, lit);
    drawWindow(cx - 6, cy - 34, 8, 9, lit);
    /* 계단 */
    ctx.fillStyle = C("#ded7c6");
    for (var st = 0; st < 3; st++) {
      ctx.fillRect(cx - 9 - st * 1.5, cy - 2 + st * 2, 18 + st * 3, 2);
    }
    drawDoor(cx - 1, cy - 11, 8, 10, "#5d4630");
    /* 책 더미 */
    ctx.fillStyle = C("#c26a5a");
    ctx.fillRect(cx + 13, cy - 3, 6, 2.4);
    ctx.fillStyle = C("#5d8a63");
    ctx.fillRect(cx + 13.6, cy - 5, 5, 2);
  }

  /* ── 연구소 ─────────────────────────────────────────── */
  function drawLab(cx, cy, s, t, sun) {
    var hw = 20, hd = 13.5, wh = 42;
    drawShadow(cx - 2, cy + 2, hw + 5, hd, sun, 0.28, 58);
    isoBox(cx, cy, hw, hd, wh, "#cdd8e4", "#b7c4d4", "#cfdae8", sun);
    parapet(cx, cy, hw, hd, wh, "#bcc9d8");
    /* 유리 커튼월 */
    for (var row = 0; row < 3; row++) {
      for (var col = 0; col < 3; col++) {
        var lit = sun.lampGlow > 0.2 && hash01(row * 13 + col * 7 + Math.floor(hashStr(s.id) * 50)) > 0.45;
        drawWindow(cx - 10 + col * 8, cy - 12 - row * 10, 6.5, 6, lit, "#cfeaff");
      }
    }
    ctx.strokeStyle = C("#8d9cae"); ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(cx + 8, cy - wh); ctx.lineTo(cx + 8, cy - wh - 14); ctx.stroke();
    ctx.fillStyle = C("#e8eef5");
    ctx.beginPath(); ctx.ellipse(cx + 8, cy - wh - 14, 4.6, 2.4, 0.4, 0, 7); ctx.fill();
    var blink = (Math.sin(t * 2.4) > 0.6);
    if (blink) {
      ctx.fillStyle = "rgba(255,90,90,.9)";
      ctx.beginPath(); ctx.arc(cx + 8, cy - wh - 17, 1.3, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,90,90,.28)";
      ctx.beginPath(); ctx.arc(cx + 8, cy - wh - 17, 4.5, 0, 7); ctx.fill();
    }
    drawSign(cx + 1, cy - 8, "연구소", "#3d4b63", "#dff3ff", 6.5);
    drawDoor(cx - 1, cy - 12, 7, 11, "#43566e");
  }

  /* ── 시청 ───────────────────────────────────────────── */
  function drawCityHall(cx, cy, s, t, sun) {
    var hw = 23, hd = 15, wh = 50;
    drawShadow(cx - 2, cy + 2, hw + 6, hd, sun, 0.30, 70);
    isoBox(cx, cy, hw, hd, wh, "#f2ecdc", "#d9d0ba", "#eae2cc", sun);
    /* 계단 */
    ctx.fillStyle = C("#e2dac6");
    for (var st = 0; st < 4; st++) {
      ctx.fillRect(cx - 12 - st * 2, cy + st * 2, 24 + st * 4, 2.2);
    }
    /* 기둥 */
    for (var i = 0; i < 4; i++) {
      var x = cx - 15 + i * 10;
      ctx.fillStyle = C("#fffdf3");
      ctx.beginPath();
      ctx.moveTo(x, cy); ctx.lineTo(x + 2.6, cy - 1.4);
      ctx.lineTo(x + 2.6, cy - 26); ctx.lineTo(x, cy - 24);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(30,25,15,.10)";
      ctx.fillRect(x + 2.2, cy - 25, 0.8, 24);
    }
    /* 페디먼트 */
    ctx.beginPath();
    ctx.moveTo(cx - hw - 2, cy - wh + 2);
    ctx.lineTo(cx, cy + hd - wh + 5);
    ctx.lineTo(cx, cy - wh - 10);
    ctx.closePath();
    ctx.fillStyle = C("#e7ddc4"); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy + hd - wh + 5);
    ctx.lineTo(cx + hw + 2, cy - wh + 2);
    ctx.lineTo(cx, cy - wh - 10);
    ctx.closePath();
    ctx.fillStyle = C("#f4ecd8"); ctx.fill();
    /* 지붕 돔 */
    ctx.fillStyle = C("#4b8c74");
    ctx.beginPath(); ctx.arc(cx, cy - wh - 12, 8, Math.PI, 0); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.25)";
    ctx.beginPath(); ctx.arc(cx - 2.5, cy - wh - 14, 3, Math.PI, 0); ctx.fill();
    /* 시계 */
    ctx.fillStyle = C("#f8f2df");
    ctx.beginPath(); ctx.arc(cx, cy - wh + 4, 4.4, 0, 7); ctx.fill();
    ctx.strokeStyle = C("#4a3b29"); ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.arc(cx, cy - wh + 4, 4.4, 0, 7); ctx.stroke();
    var mins = normalizeClock(city.clock) / 60;
    var ang = (mins % 12) / 12 * Math.PI * 2 - Math.PI / 2;
    ctx.beginPath(); ctx.moveTo(cx, cy - wh + 4);
    ctx.lineTo(cx + Math.cos(ang) * 2.8, cy - wh + 4 + Math.sin(ang) * 2.8); ctx.stroke();
    drawSign(cx + 1, cy - wh + 13, "시청", "#3e5c48", "#f0fbf2", 7);
    drawWindow(cx - 6, cy - 34, 8, 9, sun.lampGlow > 0.2);
    drawWindow(cx + 5, cy - 34, 8, 9, sun.lampGlow > 0.2);
    drawDoor(cx - 1, cy - 12, 9, 12, "#4f3d28");
    /* 깃발 */
    ctx.strokeStyle = C("#8b93a3"); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx - hw + 3, cy - 30); ctx.lineTo(cx - hw + 3, cy - 46); ctx.stroke();
    ctx.fillStyle = C("#e2605c");
    ctx.beginPath();
    ctx.moveTo(cx - hw + 3, cy - 46);
    ctx.quadraticCurveTo(cx - hw + 10 + Math.sin(t * 3) * 2, cy - 43,
                         cx - hw + 3, cy - 39);
    ctx.closePath(); ctx.fill();
  }

  /* ── 농구장 ─────────────────────────────────────────── */
  function drawCourt(cx, cy, s, t, sun) {
    var hw = TILE_W / 2 - 2, hd = TILE_H / 2 - 2;
    diamondPath(cx, cy, hw, hd);
    ctx.fillStyle = C("#c98b5a"); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 1;
    diamondPath(cx, cy, hw - 4, hd - 3); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy - hd + 3); ctx.lineTo(cx, cy + hd - 3); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, 5, 0, 7); ctx.stroke();
    /* 골대 두 개 */
    drawHoop(cx - 12, cy - 8, -1);
    drawHoop(cx + 12, cy + 8, 1);
  }
  function drawHoop(cx, cy, dir) {
    ctx.strokeStyle = C("#8b8f9a"); ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - 13); ctx.stroke();
    ctx.fillStyle = C("#f2f4f8");
    ctx.fillRect(cx + (dir > 0 ? 0 : -6), cy - 15, 6, 4.4);
    ctx.strokeStyle = C("#e2605c"); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(cx + (dir > 0 ? 5 : -5), cy - 12, 2.2, 0, 7); ctx.stroke();
  }

  /* ── 벤치 ───────────────────────────────────────────── */
  function drawBench(cx, cy, s, t, sun) {
    drawShadow(cx + 1, cy + 1, 11, 4, sun, 0.22, 10);
    ctx.strokeStyle = C("#6b4a2f"); ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(cx - 8, cy + 1); ctx.lineTo(cx - 8, cy - 5); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + 8, cy + 1); ctx.lineTo(cx + 8, cy - 5); ctx.stroke();
    ctx.fillStyle = C("#a9773f");
    roundRect(cx - 9, cy - 5, 18, 2.6, 1); ctx.fill();
    ctx.fillStyle = C("#b9854a");
    roundRect(cx - 9, cy - 9, 18, 2.2, 1); ctx.fill();
    ctx.strokeStyle = "rgba(90,60,30,.5)"; ctx.lineWidth = 0.6;
    ctx.beginPath(); ctx.moveTo(cx - 9, cy - 7.6); ctx.lineTo(cx + 9, cy - 7.6); ctx.stroke();
  }

  /* ── 분수대 ─────────────────────────────────────────── */
  function drawFountain(cx, cy, s, t, sun) {
    /* 광장 포장 — 분수대를 둘러싼 원형 패턴 */
    for (var ring = 0; ring < 3; ring++) {
      ctx.strokeStyle = "rgba(120,100,70," + (0.22 - ring * 0.05).toFixed(2) + ")";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 20 + ring * 9, (20 + ring * 9) * 0.72, 0, 0, 7);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(120,100,70,.14)";
    ctx.lineWidth = 1;
    for (var ray = 0; ray < 8; ray++) {
      var ang = ray / 8 * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * 20, cy + Math.sin(ang) * 14.4);
      ctx.lineTo(cx + Math.cos(ang) * 38, cy + Math.sin(ang) * 27.4);
      ctx.stroke();
    }
    drawShadow(cx + 1, cy + 2, 17, 8, sun, 0.24, 20);
    /* 석재 물받이 */
    ctx.fillStyle = C("#cfc6b4");
    ctx.beginPath(); ctx.ellipse(cx, cy, 16, 8, 0, 0, 7); ctx.fill();
    ctx.fillStyle = C("#e8e1d0");
    ctx.beginPath(); ctx.ellipse(cx, cy - 3, 16, 8, 0, 0, 7); ctx.fill();
    ctx.fillStyle = C("#8fc8e8");
    ctx.beginPath(); ctx.ellipse(cx, cy - 3, 13, 6.2, 0, 0, 7); ctx.fill();
    /* 물결 */
    ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 0.8;
    for (var i = 0; i < 2; i++) {
      var rr = 4 + ((t * 6 + i * 4) % 9);
      ctx.globalAlpha = 1 - rr / 14;
      ctx.beginPath(); ctx.ellipse(cx, cy - 3, rr, rr * 0.45, 0, 0, 7); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    /* 중앙 기둥 */
    ctx.fillStyle = C("#ded6c4");
    ctx.fillRect(cx - 2, cy - 18, 4, 15);
    ctx.beginPath(); ctx.ellipse(cx, cy - 18, 5, 2.4, 0, 0, 7); ctx.fill();
    /* 물줄기 */
    for (var j = 0; j < 6; j++) {
      var ang = j / 6 * Math.PI * 2 + t * 0.4;
      var dx = Math.cos(ang) * 10, dy = Math.sin(ang) * 4;
      ctx.strokeStyle = "rgba(190,235,255,.75)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 19);
      ctx.quadraticCurveTo(cx + dx * 0.4, cy - 26, cx + dx, cy - 6 + dy * 0.3);
      ctx.stroke();
    }
    /* 물보라 */
    for (var k = 0; k < 6; k++) {
      var ph = (t * 0.9 + k * 0.31) % 1;
      var a = 1 - ph;
      ctx.fillStyle = "rgba(220,245,255," + (a * 0.7).toFixed(2) + ")";
      ctx.beginPath();
      ctx.arc(cx + Math.sin(k * 2 + t) * 9, cy - 20 - ph * 6, 0.9 + a * 0.9, 0, 7);
      ctx.fill();
    }
  }

  /* ── 정자 ───────────────────────────────────────────── */
  function drawGazebo(cx, cy, s, t, sun) {
    drawShadow(cx + 1, cy + 2, 15, 7, sun, 0.22, 30);
    ctx.fillStyle = C("#d8c9ad");
    ctx.beginPath(); ctx.ellipse(cx, cy, 14, 7, 0, 0, 7); ctx.fill();
    var corners = [[cx - 11, cy + 1], [cx - 5, cy - 6], [cx + 11, cy - 1], [cx + 5, cy + 6]];
    ctx.strokeStyle = C("#a9773f"); ctx.lineWidth = 2;
    corners.forEach(function (p) {
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0], p[1] - 18); ctx.stroke();
    });
    ctx.fillStyle = C("#b3543f");
    ctx.beginPath();
    ctx.moveTo(cx - 15, cy - 17);
    ctx.lineTo(cx, cy - 8 - 17);
    ctx.lineTo(cx + 15, cy - 17);
    ctx.lineTo(cx, cy - 26);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = C("#c9705a");
    ctx.beginPath();
    ctx.moveTo(cx, cy - 25);
    ctx.lineTo(cx + 15, cy - 17);
    ctx.lineTo(cx, cy - 12);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,.10)";
    ctx.beginPath(); ctx.ellipse(cx, cy - 2, 9, 4, 0, 0, 7); ctx.fill();
  }

  /* ── 텐트 ───────────────────────────────────────────── */
  function drawTent(cx, cy, s, t, sun) {
    drawShadow(cx + 2, cy + 2, 14, 7, sun, 0.24, 26);
    ctx.fillStyle = C("#c95f3e");
    ctx.beginPath();
    ctx.moveTo(cx - 14, cy); ctx.lineTo(cx, cy - 25); ctx.lineTo(cx + 14, cy);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = C("#e07a55");
    ctx.beginPath();
    ctx.moveTo(cx, cy - 25); ctx.lineTo(cx + 14, cy); ctx.lineTo(cx + 3, cy);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = C("#8f3c26");
    ctx.beginPath();
    ctx.moveTo(cx - 4, cy); ctx.lineTo(cx, cy - 12); ctx.lineTo(cx + 4, cy);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = C("#7c5a3a"); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx - 14, cy); ctx.lineTo(cx - 17, cy + 1); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + 14, cy); ctx.lineTo(cx + 17, cy + 1); ctx.stroke();
  }

  /* ── 나무 ───────────────────────────────────────────── */
  function drawTree(cx, cy, s, t, sun) {
    var v = hashStr(s.id);
    var sway = Math.sin(t * 1.3 + v * 6) * (1.1 + v);
    var slen = sun.elevation > 0.06 ? sun.shadowLen * 0.85 : 0.5;
    ctx.fillStyle = "rgba(8,14,26,.20)";
    ellipse(cx + sun.shadowDir * slen * 7, cy + 2.4 + slen * 1.4, 10 + slen * 2.4, 4.4);
    ctx.fillStyle = "rgba(8,14,26,.10)";
    ellipse(cx + sun.shadowDir * slen * 11, cy + 4.2 + slen * 2.2, 11 + slen * 2.6, 3.8);
    /* 줄기 */
    ctx.fillStyle = C("#8a5a3b");
    ctx.beginPath();
    ctx.moveTo(cx - 2.2, cy); ctx.lineTo(cx - 1.2, cy - 15); ctx.lineTo(cx + 1.4, cy - 15); ctx.lineTo(cx + 2.4, cy);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = C("#a5713f");
    ctx.fillRect(cx - 1.2, cy - 15, 1.1, 14);
    var leaf = ["#3f9c5a", "#4fae67", "#378c50", "#5ab872"][Math.floor(v * 4) % 4];
    var light = shadeHex(leaf, 26);
    var dark = shadeHex(leaf, -20);
    /* 3겹 수관 — 그림자 → 본체 → 하이라이트 */
    var cyBase = cy - 26;
    ctx.fillStyle = C(dark);
    ellipse(cx + sway + 2, cyBase + 5, 12.5, 8.6);
    ctx.fillStyle = C(leaf);
    ellipse(cx + sway, cyBase, 13, 10);
    ctx.fillStyle = C(shadeHex(leaf, 14));
    ellipse(cx + sway - 3.4, cyBase - 3.6, 9.4, 7);
    ctx.fillStyle = C(light);
    ellipse(cx + sway - 5, cyBase - 6, 5.4, 3.8);
    ctx.fillStyle = C(shadeHex(leaf, -30));
    ellipse(cx + sway + 6, cyBase + 5, 5.6, 4);
    /* 잎 하이라이트 점 */
    ctx.fillStyle = "rgba(255,255,255,.16)";
    for (var i = 0; i < 3; i++) {
      var a = hash01(i * 17 + Math.floor(v * 99));
      ctx.beginPath();
      ctx.arc(cx + sway - 5 + a * 9, cyBase - 7 + a * 5, 1.3, 0, 7);
      ctx.fill();
    }
    if (city.weather === "snow") {
      ctx.fillStyle = "rgba(255,255,255,.85)";
      ellipse(cx + sway - 2, cyBase - 9, 8, 3.2);
    }
    if (v > 0.7) {
      ctx.fillStyle = C("#ff8fab");
      ctx.beginPath(); ctx.arc(cx + sway + 4, cyBase - 8, 1.4, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + sway - 6, cyBase - 3, 1.2, 0, 7); ctx.fill();
    }
  }

  /* ── 가로등 ─────────────────────────────────────────── */
  function drawLamp(cx, cy, s, t, sun) {
    drawShadow(cx + 1, cy + 1, 4, 2, sun, 0.2, 34);
    ctx.strokeStyle = C("#3d4453"); ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - 28); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy - 28); ctx.quadraticCurveTo(cx + 4, cy - 30, cx + 5, cy - 26); ctx.stroke();
    var lit = sun.lampGlow;
    ctx.fillStyle = lit > 0.25 ? "#ffe6a8" : C("#dfe6f2");
    roundRect(cx + 2, cy - 26, 6, 3.4, 1.6); ctx.fill();
    if (lit > 0.1) {
      ctx.fillStyle = "rgba(255,226,150," + (0.55 * lit).toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(cx + 5, cy - 24, 3.4, 0, 7); ctx.fill();
    }
  }

  /* ── 신호등 ─────────────────────────────────────────── */
  function drawSignal(cx, cy, s, t, sun) {
    drawShadow(cx + 1, cy + 1, 4, 2, sun, 0.18, 26);
    ctx.strokeStyle = C("#39404e"); ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - 22); ctx.stroke();
    ctx.fillStyle = C("#2f3542");
    roundRect(cx - 3, cy - 32, 6, 11, 2); ctx.fill();
    var phase = Math.floor(t * 0.5) % 3;
    var cols = ["#ff5a5a", "#ffd166", "#5ee08b"];
    for (var i = 0; i < 3; i++) {
      ctx.fillStyle = i === phase ? cols[i] : "rgba(255,255,255,.15)";
      ctx.beginPath(); ctx.arc(cx, cy - 30 + i * 3.2, 1.1, 0, 7); ctx.fill();
    }
  }

  /* ── 모닥불 ─────────────────────────────────────────── */
  function drawFire(cx, cy, s, t, sun) {
    var flick = 0.8 + 0.2 * Math.sin(t * 8 + hashStr(s.id) * 5);
    var g = ctx.createRadialGradient(cx, cy - 8, 2, cx, cy - 8, 30);
    g.addColorStop(0, "rgba(255,170,80,.40)"); g.addColorStop(1, "rgba(255,170,80,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy - 8, 30, 0, 7); ctx.fill();
    ctx.strokeStyle = C("#7a4b2a"); ctx.lineWidth = 3; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(cx - 8, cy + 1); ctx.lineTo(cx + 7, cy - 3); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - 7, cy - 3); ctx.lineTo(cx + 8, cy + 1); ctx.stroke();
    var fh = 13 * flick;
    ctx.fillStyle = "#ff7b3d";
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy - 1);
    ctx.quadraticCurveTo(cx - 7, cy - fh, cx, cy - fh - 5);
    ctx.quadraticCurveTo(cx + 7, cy - fh, cx + 6, cy - 1);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#ffb347";
    ctx.beginPath();
    ctx.moveTo(cx - 3.5, cy - 1);
    ctx.quadraticCurveTo(cx - 3, cy - fh * 0.72, cx + 0.5, cy - fh * 0.95);
    ctx.quadraticCurveTo(cx + 4, cy - fh * 0.7, cx + 3.5, cy - 1);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#ffe08a";
    ctx.beginPath(); ctx.ellipse(cx, cy - 5, 2, 3.2 * flick, 0, 0, 7); ctx.fill();
    for (var i = 0; i < 3; i++) {
      var ph = (t * 0.9 + i * 0.37 + hashStr(s.id)) % 1;
      ctx.fillStyle = "rgba(255,200,110," + (1 - ph).toFixed(2) + ")";
      ctx.beginPath();
      ctx.arc(cx + Math.sin((ph + i) * 6) * 5, cy - 10 - ph * 24, 0.9 + (1 - ph), 0, 7);
      ctx.fill();
    }
  }

  /* ── 감옥 ───────────────────────────────────────────── */
  function drawJail(cx, cy, s, t, sun) {
    var hw = 18, hd = 12, h = 20;
    drawShadow(cx + 1, cy + 2, hw, hd, sun, 0.22, 24);
    ctx.fillStyle = "rgba(0,0,0,.14)";
    diamondPath(cx, cy + 1.5, hw, hd); ctx.fill();
    var corners = [[cx - hw, cy], [cx, cy - hd], [cx + hw, cy], [cx, cy + hd]];
    ctx.strokeStyle = C("#9aa4bb"); ctx.lineWidth = 2.2;
    corners.forEach(function (p) {
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0], p[1] - h); ctx.stroke();
    });
    ctx.lineWidth = 1.2;
    for (var b = 1; b <= 2; b++) {
      var yy = -b * 7;
      ctx.beginPath();
      ctx.moveTo(cx - hw, cy + yy); ctx.lineTo(cx, cy - hd + yy);
      ctx.lineTo(cx + hw, cy + yy); ctx.lineTo(cx, cy + hd + yy);
      ctx.closePath(); ctx.stroke();
    }
    drawSign(cx, cy - h - 6, "감옥", "#4b556e", "#dfe6f5", 6);
  }

  /* ── 물건 ───────────────────────────────────────────── */
  function drawItem(it, t, sun) {
    var w = worldOf(it.gx, it.gy);
    var v = hashStr(it.id);
    var bob = Math.sin(t * 3.2 + v * 6.2) * 2.2;
    var y = w.y - 10 + bob;
    drawShadow(w.x, w.y + 1, 6, 2.6, sun, 0.2, 8);
    var g = ctx.createRadialGradient(w.x, y, 1, w.x, y, 15);
    g.addColorStop(0, "rgba(255,240,170,.45)"); g.addColorStop(1, "rgba(255,240,170,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(w.x, y, 15, 0, 7); ctx.fill();

    if (it.kind === "apple") {
      ctx.fillStyle = C("#d93b38"); ctx.beginPath(); ctx.arc(w.x, y, 5.2, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.55)"; ctx.beginPath(); ctx.arc(w.x - 1.7, y - 1.6, 1.4, 0, 7); ctx.fill();
      ctx.strokeStyle = C("#6b4b2e"); ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(w.x, y - 5); ctx.lineTo(w.x, y - 8); ctx.stroke();
      ctx.fillStyle = C("#4fae67"); ctx.beginPath(); ctx.ellipse(w.x + 2.4, y - 7.4, 2.6, 1.4, -0.5, 0, 7); ctx.fill();
    } else if (it.kind === "coin") {
      ctx.fillStyle = C("#f2c14b"); ctx.beginPath(); ctx.arc(w.x, y, 5.4, 0, 7); ctx.fill();
      ctx.strokeStyle = C("#c99722"); ctx.lineWidth = 1.1; ctx.beginPath(); ctx.arc(w.x, y, 3.6, 0, 7); ctx.stroke();
      ctx.fillStyle = C("#8a6512"); ctx.font = "800 5px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("₩", w.x, y + 0.5);
    } else if (it.kind === "ball") {
      ctx.fillStyle = C("#ef8b32"); ctx.beginPath(); ctx.arc(w.x, y, 5.4, 0, 7); ctx.fill();
      ctx.strokeStyle = C("#7a3d0c"); ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.arc(w.x, y, 5.4, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w.x - 5.2, y); ctx.lineTo(w.x + 5.2, y); ctx.stroke();
      ctx.beginPath(); ctx.arc(w.x, y, 5.2, -1.1, 1.1); ctx.stroke();
    } else if (it.kind === "ember") {
      drawFire(w.x, y + 4, it, t, sun);
    } else if (it.kind === "box") {
      ctx.fillStyle = C("#c58bf2"); roundRect(w.x - 5.5, y - 4.5, 11, 9, 2); ctx.fill();
      ctx.fillStyle = C("#ffd166"); ctx.fillRect(w.x - 1.2, y - 4.5, 2.4, 9);
      ctx.fillRect(w.x - 5.5, y - 1.4, 11, 2.4);
      ctx.strokeStyle = C("#9a5fd0"); ctx.lineWidth = 0.8; roundRect(w.x - 5.5, y - 4.5, 11, 9, 2); ctx.stroke();
    } else {
      ctx.fillStyle = C(it.color || "#7ad7ff");
      ctx.beginPath();
      for (var i = 0; i < 10; i++) {
        var ang = -Math.PI / 2 + i * Math.PI / 5;
        var rad = i % 2 ? 2.6 : 6;
        var px = w.x + Math.cos(ang) * rad, py = y + Math.sin(ang) * rad;
        i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,.8)"; ctx.lineWidth = 0.8; ctx.stroke();
    }
  }

  /* ══════════════════ 미니어처 사람 시민 ══════════════════ */
  var SKINS = ["#f4cda8", "#e8b489", "#d99e70", "#c9885c", "#f7dcc0"];
  var HAIRS = ["#2b2118", "#4a3423", "#6b4a2f", "#1f1a16", "#a86b3c", "#8f8f99", "#3c2a4a"];
  var PANTS = ["#3b4a63", "#5b4636", "#2f3a4a", "#6d5a7a", "#42566b", "#7a5a45"];
  var SHOES = ["#23262e", "#3a2c22", "#2c3340"];

  function drawCitizen(c, t, sun) {
    var p = dispPos[c.id] || c;
    var w = worldOf(p.x, p.y);
    var moving = Math.abs(p.x - c.gx) + Math.abs(p.y - c.gy) > 0.03;
    var v = hashStr(c.id);
    var skin = SKINS[Math.floor(v * SKINS.length) % SKINS.length];
    var hair = HAIRS[Math.floor(v * 37 * HAIRS.length) % HAIRS.length];
    var pants = PANTS[Math.floor(v * 53 * PANTS.length) % PANTS.length];
    var shoe = SHOES[Math.floor(v * 71 * SHOES.length) % SHOES.length];
    var shirt = shadeHex(c.color, -6);
    var phase = walkPhase * 7 + v * 6.2;
    var swing = moving ? Math.sin(phase) : 0;
    var bob = moving ? Math.abs(Math.sin(phase)) * 1.6 : Math.sin(t * 1.9 + v * 5) * 0.45;
    var cx = w.x, cy = w.y;
    var dir = facing[c.id] || 1;
    var asleep = c.sleeping;

    if (selectedId === c.id) {
      ctx.strokeStyle = "rgba(110,231,255,.9)";
      ctx.lineWidth = 2 / Math.max(0.6, cam.zoom);
      diamondPath(cx, cy, 13, 6.5);
      ctx.stroke();
      ctx.fillStyle = "rgba(110,231,255,.10)";
      ctx.fill();
    }
    /* 그림자 */
    drawShadow(cx, cy + 0.6, 6.5, 2.8, sun, 0.26, 24);

    ctx.save();
    ctx.translate(cx, cy);
    if (asleep) { ctx.globalAlpha = 0.92; }
    ctx.scale(dir, 1);

    var hip = -9.5 - bob;
    var legPhase = swing * 2.4;
    /* 다리 */
    ctx.strokeStyle = C(pants);
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(-1.7, hip); ctx.lineTo(-2.1 + legPhase * 0.55, -1.2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(1.7, hip); ctx.lineTo(2.1 - legPhase * 0.55, -1.2); ctx.stroke();
    /* 신발 */
    ctx.strokeStyle = C(shoe);
    ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(-2.1 + legPhase * 0.55, -1.1); ctx.lineTo(-3.5 + legPhase * 0.55, -0.8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(2.1 - legPhase * 0.55, -1.1); ctx.lineTo(3.7 - legPhase * 0.55, -0.8); ctx.stroke();

    /* 몸통 — 셔츠 */
    var bodyTop = hip - 8.6;
    ctx.fillStyle = C(shadeHex(shirt, -14));
    roundRect(-3.8, bodyTop, 7.6, 9, 2.4); ctx.fill();
    ctx.fillStyle = C(shadeHex(shirt, 16));
    roundRect(-3.4, bodyTop + 0.4, 4.2, 8.2, 2); ctx.fill();
    /* 옷깃 */
    ctx.strokeStyle = C(shadeHex(shirt, 30));
    ctx.lineWidth = 0.7;
    ctx.beginPath(); ctx.moveTo(-1.2, bodyTop + 0.6); ctx.lineTo(0, bodyTop + 2.2); ctx.lineTo(1.2, bodyTop + 0.6); ctx.stroke();
    /* 벨트 */
    ctx.fillStyle = C(shadeHex(pants, 12));
    ctx.fillRect(-3.5, hip - 0.9, 7, 1.5);
    /* 치마·앞치마 */
    if (Math.floor(v * 23) % 3 === 0) {
      ctx.fillStyle = C(shadeHex(shirt, -26));
      ctx.beginPath();
      ctx.moveTo(-3.4, hip - 0.4); ctx.lineTo(3.4, hip - 0.4);
      ctx.lineTo(4.4, hip + 4); ctx.lineTo(-4.4, hip + 4);
      ctx.closePath(); ctx.fill();
    } else if (Math.floor(v * 29) % 5 === 0) {
      ctx.fillStyle = C("#f4efe2");
      ctx.beginPath();
      ctx.moveTo(-2.8, bodyTop + 1.4); ctx.lineTo(2.8, bodyTop + 1.4);
      ctx.lineTo(2.4, hip + 3); ctx.lineTo(-2.4, hip + 3);
      ctx.closePath(); ctx.fill();
    }
    /* 팔 */
    var armSwing = moving ? -swing * 2.5 : Math.sin(t * 2 + v * 4) * 0.5;
    ctx.strokeStyle = C(shadeHex(shirt, -22));
    ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(-3.1, bodyTop + 2.4); ctx.lineTo(-4.7, bodyTop + 5.8 + armSwing); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(3.1, bodyTop + 2.4); ctx.lineTo(4.8, bodyTop + 5.8 - armSwing); ctx.stroke();
    /* 소매 */
    ctx.strokeStyle = C(shadeHex(shirt, 4));
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(-3.1, bodyTop + 2.4); ctx.lineTo(-3.8, bodyTop + 3.9); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(3.1, bodyTop + 2.4); ctx.lineTo(3.9, bodyTop + 3.9); ctx.stroke();
    /* 손 */
    ctx.fillStyle = C(skin);
    ctx.beginPath(); ctx.arc(-4.8, bodyTop + 6.4 + armSwing, 1.15, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(4.9, bodyTop + 6.4 - armSwing, 1.15, 0, 7); ctx.fill();

    /* 목 */
    ctx.fillStyle = C(skin);
    ctx.fillRect(-1, bodyTop - 1.6, 2, 1.8);

    /* 머리 */
    var headY = bodyTop - 6.2;
    ctx.fillStyle = C(skin);
    ctx.beginPath(); ctx.ellipse(0, headY, 4.6, 4.9, 0, 0, 7); ctx.fill();
    /* 턱 그늘 */
    ctx.fillStyle = "rgba(120,70,40,.10)";
    ctx.beginPath(); ctx.ellipse(0, headY + 2.2, 3.4, 2.2, 0, 0, 7); ctx.fill();
    /* 귀 */
    ctx.fillStyle = C(skin);
    ctx.beginPath(); ctx.arc(-4.3, headY + 0.4, 1.1, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(4.3, headY + 0.4, 1.1, 0, 7); ctx.fill();
    /* 헤어스타일 */
    var style = Math.floor(v * 6) % 6;
    ctx.fillStyle = C(hair);
    if (style === 0) {
      ctx.beginPath(); ctx.arc(0, headY - 1.2, 4.5, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
      ctx.fillRect(-4.4, headY - 1.6, 8.8, 1.6);
    } else if (style === 1) {
      ctx.beginPath(); ctx.arc(0, headY - 0.8, 4.7, Math.PI, 0); ctx.fill();
      ctx.fillRect(-4.7, headY - 1, 2.1, 5.2);
      ctx.fillRect(2.6, headY - 1, 2.1, 5.2);
    } else if (style === 2) {
      ctx.beginPath(); ctx.arc(0, headY - 1.2, 4.4, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
      ctx.beginPath(); ctx.arc(0, headY - 5.6, 2.3, 0, 7); ctx.fill();
    } else if (style === 3) {
      /* 모자 */
      ctx.fillStyle = C("#e2605c");
      ctx.beginPath(); ctx.arc(0, headY - 1.6, 4.4, Math.PI, 0); ctx.fill();
      ctx.fillRect(-5.4, headY - 2.1, 10.8, 1.4);
      ctx.fillStyle = "rgba(255,255,255,.25)";
      ctx.fillRect(-3.4, headY - 2.4, 6.8, 0.7);
    } else if (style === 4) {
      /* 비니 */
      ctx.fillStyle = C("#5d8a63");
      ctx.beginPath(); ctx.arc(0, headY - 1, 4.6, Math.PI, 0); ctx.fill();
      ctx.fillRect(-4.6, headY - 1.6, 9.2, 2.4);
      ctx.fillStyle = C("#eaf2d8");
      ctx.beginPath(); ctx.arc(0, headY - 5.4, 1.2, 0, 7); ctx.fill();
    } else {
      /* 긴 머리 */
      ctx.beginPath(); ctx.arc(0, headY - 0.8, 4.7, Math.PI, 0); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-4.7, headY - 1);
      ctx.quadraticCurveTo(-5.8, headY + 5, -3.6, headY + 6);
      ctx.lineTo(-3.2, headY + 1);
      ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(4.7, headY - 1);
      ctx.quadraticCurveTo(5.8, headY + 5, 3.6, headY + 6);
      ctx.lineTo(3.2, headY + 1);
      ctx.closePath(); ctx.fill();
    }
    /* 눈·입 */
    if (!asleep) {
      var blink = Math.sin(t * 1.6 + v * 8) > 0.985;
      ctx.fillStyle = "#243049";
      if (blink) {
        ctx.fillRect(-2.1, headY + 0.2, 1.5, 0.5);
        ctx.fillRect(0.8, headY + 0.2, 1.5, 0.5);
      } else {
        ctx.beginPath(); ctx.arc(-1.4, headY + 0.2, 0.62, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.arc(1.4, headY + 0.2, 0.62, 0, 7); ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,.85)";
        ctx.beginPath(); ctx.arc(-1.6, headY - 0.1, 0.22, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.arc(1.2, headY - 0.1, 0.22, 0, 7); ctx.fill();
      }
      ctx.strokeStyle = "#8a4a4f"; ctx.lineWidth = 0.55;
      ctx.beginPath();
      ctx.arc(0, headY + 1.9, 1.1, 0.25, Math.PI - 0.25);
      ctx.stroke();
      ctx.fillStyle = "rgba(240,130,140,.28)";
      ctx.beginPath(); ctx.arc(-3, headY + 1.4, 1.1, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(3, headY + 1.4, 1.1, 0, 7); ctx.fill();
    } else {
      ctx.strokeStyle = "#243049"; ctx.lineWidth = 0.6;
      ctx.beginPath(); ctx.arc(-1.4, headY + 0.4, 1.1, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
      ctx.beginPath(); ctx.arc(1.4, headY + 0.4, 1.1, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
      ctx.fillStyle = "#8a4a4f";
      ctx.beginPath(); ctx.ellipse(0, headY + 2.2, 0.9, 0.7, 0, 0, 7); ctx.fill();
    }
    /* 안경 */
    if (Math.floor(v * 13) % 5 === 0 && !asleep) {
      ctx.strokeStyle = "rgba(50,58,74,.75)"; ctx.lineWidth = 0.4;
      ctx.beginPath(); ctx.arc(-1.4, headY + 0.2, 1.25, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(1.4, headY + 0.2, 1.25, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-0.15, headY + 0.2); ctx.lineTo(0.15, headY + 0.2); ctx.stroke();
    }
    /* 가방(탐험가) */
    if (Math.floor(v * 19) % 4 === 0) {
      ctx.fillStyle = C("#6b4a2f");
      roundRect(-4.6, bodyTop + 2, 2.6, 4.4, 1.1); ctx.fill();
    }
    /* 잠자는 Z */
    if (asleep) {
      ctx.fillStyle = "rgba(255,255,255,.85)";
      ctx.font = "700 5px sans-serif";
      ctx.fillText("z", 4, headY - 5 - Math.sin(t * 2) * 1.4);
      ctx.font = "700 4px sans-serif";
      ctx.fillText("z", 6.4, headY - 8.4 - Math.sin(t * 2 + 1) * 1.4);
    }
    ctx.restore();
  }

  function shadeHex2(hex, amt) { return shadeHex(hex, amt); }

  /* ══════════════════ 자동차 ══════════════════ */
  function initCars() {
    cars = [];
    var ring = [];
    var i;
    for (i = 5; i <= 11; i++) ring.push({ gx: i, gy: 4 });
    for (i = 5; i <= 11; i++) ring.push({ gx: 12, gy: i });
    for (i = 11; i >= 5; i--) ring.push({ gx: i, gy: 12 });
    for (i = 11; i >= 5; i--) ring.push({ gx: 4, gy: i });
    var colors = ["#e2605c", "#4f8fe0", "#f2b84b", "#7fd1ae", "#c58bf2", "#e8eef7"];
    for (i = 0; i < 4; i++) {
      cars.push({
        route: ring, idx: Math.floor(i * ring.length / 4), t: 0,
        speed: 0.9 + (i % 2) * 0.18, color: colors[i % colors.length],
        dir: i % 2 ? 1 : -1, lane: i % 2 ? 2.6 : -2.6,
        wx: 0, wy: 0, heading: 0
      });
    }
    var avenue = [];
    for (i = 0; i <= 15; i++) avenue.push({ gx: i, gy: 8 });
    for (i = 0; i < 2; i++) {
      cars.push({
        route: avenue, idx: i * 8, t: 0, speed: 1.5 + i * 0.2,
        color: colors[(i + 3) % colors.length], dir: 1, lane: 3.2, wrap: true,
        wx: 0, wy: 0, heading: 0
      });
    }
    updateCars(0);
  }

  function updateCars(dt) {
    for (var i = 0; i < cars.length; i++) {
      var car = cars[i];
      var route = car.route;
      car.idx += car.dir * car.speed * dt * 2.2;
      var n = route.length;
      if (car.wrap) {
        if (car.idx >= n) car.idx -= n;
        if (car.idx < 0) car.idx += n;
      } else {
        if (car.idx >= n) car.idx = 0;
        if (car.idx < 0) car.idx = n - 1;
      }
      var a = route[Math.floor(car.idx) % n];
      var b = route[(Math.floor(car.idx) + 1) % n];
      var f = car.idx - Math.floor(car.idx);
      var wa = worldOf(a.gx, a.gy), wb = worldOf(b.gx, b.gy);
      var dx = wb.x - wa.x, dy = wb.y - wa.y;
      var len = Math.hypot(dx, dy) || 1;
      var nx = -dy / len, ny = dx / len;
      car.wx = lerp(wa.x, wb.x, f) + nx * car.lane * car.dir;
      car.wy = lerp(wa.y, wb.y, f) + ny * car.lane * car.dir;
      car.heading = Math.atan2(dy * car.dir, dx * car.dir);
    }
  }

  function drawCar(car, t, sun) {
    var cx = car.wx, cy = car.wy;
    drawShadow(cx, cy + 1, 8, 3, sun, 0.24, 14);
    ctx.save();
    ctx.translate(cx, cy - 3);
    ctx.rotate(car.heading);
    var body = car.color;
    var g = ctx.createLinearGradient(0, -5, 0, 4);
    g.addColorStop(0, C(shadeHex(body, 28)));
    g.addColorStop(1, C(shadeHex(body, -20)));
    ctx.fillStyle = g;
    roundRect(-7.5, -3.4, 15, 6.6, 2.4); ctx.fill();
    /* 지붕·유리 */
    ctx.fillStyle = C(shadeHex(body, 12));
    roundRect(-3.4, -5.2, 7.6, 4.2, 1.6); ctx.fill();
    ctx.fillStyle = "rgba(190,225,245,.85)";
    roundRect(-2.4, -4.6, 3, 3.2, 0.9); ctx.fill();
    roundRect(0.6, -4.6, 2.6, 3.2, 0.9); ctx.fill();
    /* 바퀴 */
    ctx.fillStyle = "#1d2028";
    ctx.beginPath(); ctx.arc(-4.6, 2.6, 1.5, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(4.6, 2.6, 1.5, 0, 7); ctx.fill();
    /* 헤드라이트 */
    var lit = sun.lampGlow > 0.2;
    ctx.fillStyle = lit ? "#fff2c0" : "rgba(255,255,255,.7)";
    ctx.fillRect(6.4, -2.2, 1.4, 1.8);
    ctx.fillStyle = lit ? "#ff6a5a" : "rgba(200,80,70,.7)";
    ctx.fillRect(-7.7, -2, 1.2, 1.5);
    ctx.restore();
  }

  /* ══════════════════ 이름표·말풍선·상태 ══════════════════ */
  function drawLabels(t) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    var fontName = "800 9.5px -apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif";
    var fontSay = "600 10.5px -apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif";
    var showNames = cam.zoom > 0.42;
    var placed = [];

    function hits(r) {
      for (var q = 0; q < placed.length; q++) {
        var p = placed[q];
        if (!(r.x + r.w < p.x || p.x + p.w < r.x || r.y + r.h < p.y || p.y + p.h < r.y)) return true;
      }
      return false;
    }

    for (var i = 0; i < city.citizens.length; i++) {
      var c = city.citizens[i];
      var p = dispPos[c.id] || c;
      var w = worldOf(p.x, p.y);
      var s = projectWorld(w.x, w.y, cam);
      var x = s.x;
      var headY = s.y - 34 * cam.zoom;

      /* 상태 아이콘 */
      var st = ACTION_STATUS[c.sleeping ? "sleep" : (c.action || "idle")] || "·";
      if (st !== "·" && cam.zoom > 0.3) {
        var iconY = headY - 10;
        ctx.fillStyle = "rgba(8,14,28,.62)";
        ctx.beginPath(); ctx.arc(x, iconY, 7.2, 0, 7); ctx.fill();
        ctx.font = "8px -apple-system,'Apple Color Emoji','Segoe UI Emoji',sans-serif";
        ctx.fillStyle = "#fff";
        ctx.fillText(st, x, iconY + 0.5);
      }

      if (!showNames && selectedId !== c.id) continue;
      var label = c.emoji + " " + c.name;
      ctx.font = fontName;
      var tw = ctx.measureText(label).width;
      var y = headY - 22;
      var rect = { x: x - tw / 2 - 6, y: y - 7.5, w: tw + 12, h: 15 };
      var shifts = [[0, 0], [tw / 2 + 12, 0], [-tw / 2 - 12, 0], [0, -16], [tw / 2 + 10, -16], [-tw / 2 - 10, -16]];
      var fitted = false;
      for (var tries = 0; tries < shifts.length; tries++) {
        var cand = { x: x + shifts[tries][0] - tw / 2 - 6, y: y + shifts[tries][1] - 7.5, w: tw + 12, h: 15 };
        if (!hits(cand)) { rect = cand; fitted = true; break; }
      }
      if (!fitted && selectedId !== c.id) continue;
      placed.push(rect);
      roundRect(rect.x, rect.y, rect.w, rect.h, 8);
      ctx.fillStyle = "rgba(7,11,24,.74)"; ctx.fill();
      ctx.strokeStyle = c.color; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = "#f2f6ff";
      ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2);
    }

    var speakers = city.citizens.filter(function (c2) {
      return c2.say && city.tick - c2.sayAt <= 7;
    }).sort(function (a, b) { return (b.sayAt || 0) - (a.sayAt || 0); }).slice(0, 3);
    for (var j = 0; j < speakers.length; j++) {
      drawBubble(speakers[j], fontSay, placed, hits);
    }
  }

  function drawBubble(c, font, placed, hits) {
    var p = dispPos[c.id] || c;
    var w = worldOf(p.x, p.y);
    var s = projectWorld(w.x, w.y, cam);
    var maxW = Math.min(132, cam.viewW * 0.36);
    ctx.font = font;
    var words = String(c.say).split(" ");
    var lines = [], line = "";
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + " " + words[i] : words[i];
      if (ctx.measureText(test).width > maxW && line) {
        lines.push(line); line = words[i];
      } else line = test;
    }
    if (line) lines.push(line);
    if (lines.length > 2) { lines = lines.slice(0, 2); lines[1] = lines[1].slice(0, 14) + "…"; }

    var lh = 13, padX = 7, padY = 5;
    var bw = 0;
    for (var k = 0; k < lines.length; k++) bw = Math.max(bw, ctx.measureText(lines[k]).width);
    bw += padX * 2;
    var bh = lines.length * lh + padY * 2;
    var x = clamp(s.x - bw / 2, 6, cam.viewW - bw - 6);
    var y = s.y - 40 * cam.zoom - 22 - bh;
    if (hits && hits({ x: x, y: y, w: bw, h: bh })) return;
    if (placed) placed.push({ x: x, y: y, w: bw, h: bh });

    roundRect(x, y, bw, bh, 8);
    ctx.fillStyle = "rgba(255,255,255,.97)"; ctx.fill();
    ctx.strokeStyle = "rgba(20,30,55,.10)"; ctx.lineWidth = 1; ctx.stroke();
    var tailX = clamp(s.x, x + 10, x + bw - 10);
    ctx.beginPath();
    ctx.moveTo(tailX - 4, y + bh - 1);
    ctx.lineTo(tailX + 4, y + bh - 1);
    ctx.lineTo(tailX, y + bh + 6);
    ctx.closePath();
    ctx.fillStyle = "rgba(255,255,255,.97)"; ctx.fill();

    ctx.fillStyle = "#1b2338";
    ctx.textAlign = "left";
    for (var m = 0; m < lines.length; m++) {
      ctx.fillText(lines[m], x + padX, y + padY + lh * m + lh / 2 - 0.5);
    }
    ctx.textAlign = "center";
  }

  /* ══════════════════ 날씨 효과 ══════════════════ */
  function drawWeatherFx(t, dt, sun) {
    var w = cam.viewW, h = cam.viewH;
    if (city.weather === "rain") {
      ctx.save();
      ctx.strokeStyle = "rgba(196,224,255,.52)";
      ctx.lineWidth = 1.2;
      particles.rain.forEach(function (d) {
        d.y += d.v * dt * 1.15;
        d.x += 0.035 * dt;
        if (d.y > 1.04) { d.y = -0.04; d.x = Math.random(); }
        if (d.x > 1.04) d.x -= 1.08;
        var x = d.x * w, y = d.y * h;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 2.4, y + 13 * d.l); ctx.stroke();
      });
      /* 빗방울 튀김 */
      particles.splash.forEach(function (s) {
        s.life -= dt * 1.6;
        if (s.life <= 0) { s.life = 1; s.x = Math.random(); s.y = 0.38 + Math.random() * 0.58; }
        var r = (1 - s.life) * 5.5;
        ctx.strokeStyle = "rgba(220,238,255," + (s.life * 0.35).toFixed(2) + ")";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(s.x * w, s.y * h, r, r * 0.4, 0, 0, 7);
        ctx.stroke();
      });
      ctx.restore();
      nextBolt -= dt * 1000;
      if (nextBolt <= 0) {
        nextBolt = 5200 + Math.random() * 6500;
        flash = 1; boltLife = 1; boltPath = makeBolt();
      }
    } else if (city.weather === "snow") {
      ctx.save();
      ctx.fillStyle = "rgba(255,255,255,.85)";
      particles.snow.forEach(function (f) {
        f.y += f.v * dt * 1.3;
        f.x += Math.sin(t * 1.2 + f.p) * 0.0006;
        if (f.y > 1.03) { f.y = -0.03; f.x = Math.random(); }
        if (f.x > 1.03) f.x -= 1.06;
        if (f.x < -0.03) f.x += 1.06;
        ctx.beginPath(); ctx.arc(f.x * w, f.y * h, f.r, 0, 7); ctx.fill();
      });
      ctx.restore();
    } else if (city.weather === "fog") {
      ctx.save();
      var fg = ctx.createLinearGradient(0, h * 0.25, 0, h);
      fg.addColorStop(0, "rgba(226,234,240,0)");
      fg.addColorStop(0.55, "rgba(226,234,240,.30)");
      fg.addColorStop(1, "rgba(226,234,240,.10)");
      ctx.fillStyle = fg; ctx.fillRect(0, 0, w, h);
      for (var i = 0; i < 4; i++) {
        var fx = ((t * 6 + i * 90) % (w + 220)) - 110;
        ctx.fillStyle = "rgba(255,255,255,.10)";
        ellipse(fx, h * (0.45 + i * 0.1), 90, 26);
      }
      ctx.restore();
    }

    if (flash > 0) {
      ctx.fillStyle = "rgba(230,245,255," + (flash * 0.42).toFixed(3) + ")";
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
  }

  function makeBolt() {
    var x = cam.viewW * (0.3 + Math.random() * 0.45);
    var y = cam.viewH * 0.08;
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
      var kind = s.kind;
      if (kind === "lamp") { glowAt(s.gx, s.gy, 24, 52, "255,224,150", 0.72); poolAt(s.gx, s.gy, 34, "255,214,130", 0.19); }
      else if (kind === "house") { glowAt(s.gx, s.gy, 14, 30, "255,206,130", 0.45); poolAt(s.gx, s.gy, 24, "255,200,120", 0.10); }
      else if (kind === "apartment") glowAt(s.gx, s.gy, 30, 38, "255,214,150", 0.42);
      else if (kind === "shop" || kind === "cafe" || kind === "mart") { glowAt(s.gx, s.gy, 16, 38, "255,198,120", 0.55); poolAt(s.gx, s.gy, 30, "255,196,120", 0.12); }
      else if (kind === "library" || kind === "cityhall") glowAt(s.gx, s.gy, 26, 42, "255,222,160", 0.48);
      else if (kind === "lab") glowAt(s.gx, s.gy, 22, 30, "180,230,255", 0.35);
      else if (kind === "fire") { glowAt(s.gx, s.gy, 6, 44, "255,170,80", 0.6); poolAt(s.gx, s.gy, 40, "255,170,80", 0.3); }
      else if (kind === "signal") glowAt(s.gx, s.gy, 26, 16, "255,120,110", 0.32);
    }
    /* 자동차 헤드라이트 */
    for (var c = 0; c < cars.length; c++) {
      var car = cars[c];
      var p2 = projectWorld(car.wx, car.wy - 4, cam);
      var hx = Math.cos(car.heading), hy = Math.sin(car.heading);
      var g2 = ctx.createRadialGradient(p2.x + hx * 12, p2.y + hy * 12, 1, p2.x + hx * 12, p2.y + hy * 12, 26 * cam.zoom);
      g2.addColorStop(0, "rgba(255,240,190," + (0.55 * glow).toFixed(3) + ")");
      g2.addColorStop(1, "rgba(255,240,190,0)");
      ctx.fillStyle = g2;
      ctx.beginPath(); ctx.arc(p2.x + hx * 12, p2.y + hy * 12, 26 * cam.zoom, 0, 7); ctx.fill();
    }
    /* 호수 달빛 반사 */
    var moonTiles = [];
    for (var gy = 0; gy < 4; gy++) for (var gx = 9; gx < 16; gx++) {
      if (isWater(gx, gy)) moonTiles.push([gx, gy]);
    }
    for (var m2 = 0; m2 < moonTiles.length; m2++) {
      var ww = worldOf(moonTiles[m2][0], moonTiles[m2][1]);
      var pp = projectWorld(ww.x, ww.y, cam);
      ctx.fillStyle = "rgba(220,235,255," + (0.05 + 0.04 * Math.sin(t * 1.6 + m2)).toFixed(3) + ")";
      ctx.beginPath(); ctx.ellipse(pp.x, pp.y, 12 * cam.zoom, 3 * cam.zoom, 0, 0, 7); ctx.fill();
    }
    ctx.restore();
  }

  function drawVignette() {
    var w = cam.viewW, h = cam.viewH;
    var vg = ctx.createRadialGradient(w / 2, h * 0.5, Math.min(w, h) * 0.42, w / 2, h * 0.5, Math.max(w, h) * 0.82);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,.28)");
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
  }

  /* 햇빛의 공간감 — 화면 전체에 은은한 빛 번짐 */
  function drawSunWash(sun) {
    if (sun.elevation < 0.02) return;
    var w = cam.viewW, h = cam.viewH;
    var sx = w * (0.5 + sun.azimuth * 0.36);
    var sy = h * (0.40 - sun.elevation * 0.32);
    var strength = 0.05 + (1 - sun.elevation) * 0.13;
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
    var dt = Math.min(0.05, (now - lastFrame) / 1000 || 0.016);
    lastFrame = now;
    var t = now / 1000;
    var clock = displayClock(now);
    var sun = sunAt(clock);
    var pal = skyPalette(clock);

    AMB.r = pal.amb[0]; AMB.g = pal.amb[1]; AMB.b = pal.amb[2];
    AMB.a = pal.alpha;
    ambKey = sun.phase + "|" + Math.round(pal.alpha * 40) + "|" + pal.amb[0] + "," + pal.amb[1] + "," + pal.amb[2];

    updateDisp(dt);
    updateCars(dt);
    walkPhase += dt;

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    drawSky(t, sun, pal);

    ctx.save();
    ctx.translate(cam.viewW / 2 + cam.panX * cam.zoom, cam.viewH / 2 + cam.panY * cam.zoom);
    ctx.scale(cam.zoom, cam.zoom);
    drawGround(t, sun);
    drawEntities(t, sun);
    if (hoverTile) drawTileHighlight(hoverTile, t);
    ctx.restore();

    drawWeatherFx(t, dt, sun);
    drawSunWash(sun);
    drawNightGlow(t, sun);
    drawVignette();
    drawLabels(t);

    if (now - miniTimer > 350) { miniTimer = now; drawMinimap(); }

    /* 자동 화질 — 60fps를 지키기 위해 해상도를 조금씩 조절한다 */
    fpsAcc += dt; fpsN++;
    if (now - lastQualityCheck > 2200) {
      var avgMs = fpsAcc / Math.max(1, fpsN) * 1000;
      if (!NO_ADAPT && avgMs > 19.5 && DPR > DPR_MIN) {
        DPR = Math.max(DPR_MIN, DPR - 0.25);
        applyCanvasSize();
      } else if (!NO_ADAPT && avgMs < 13.5 && DPR < DPR_TARGET) {
        DPR = Math.min(DPR_TARGET, DPR + 0.25);
        applyCanvasSize();
      }
      fpsAcc = 0; fpsN = 0; lastQualityCheck = now;
    }
    requestAnimationFrame(frame);
  }

  function drawTileHighlight(tile, t) {
    var w = worldOf(tile.gx, tile.gy);
    var pulse = 0.55 + 0.45 * Math.sin(t * 5);
    diamondPath(w.x, w.y, TILE_W / 2 - 1.5, TILE_H / 2 - 1.5);
    ctx.fillStyle = "rgba(110,231,255," + (0.13 + 0.09 * pulse).toFixed(3) + ")";
    ctx.fill();
    ctx.strokeStyle = "rgba(150,240,255," + (0.6 + 0.3 * pulse).toFixed(3) + ")";
    ctx.lineWidth = 2 / cam.zoom;
    ctx.stroke();
  }

  function updateDisp(dt) {
    for (var i = 0; i < city.citizens.length; i++) {
      var c = city.citizens[i];
      var d = dispPos[c.id];
      if (!d) { d = dispPos[c.id] = { x: c.gx, y: c.gy }; }
      var dx = c.gx - d.x, dy = c.gy - d.y;
      var dd = Math.abs(dx) + Math.abs(dy);
      if (dd > 2.5) { d.x = c.gx; d.y = c.gy; }
      else if (dd > 0.01) {
        var k = Math.min(1, dt * 9);
        if (Math.abs(dx) > Math.abs(dy)) { d.x += dx * k; d.y = lerp(d.y, c.gy, k * 0.6); }
        else { d.y += dy * k; d.x = lerp(d.x, c.gx, k * 0.6); }
        facing[c.id] = dx !== 0 ? (dx > 0 ? 1 : -1) : (facing[c.id] || 1);
      } else { d.x = c.gx; d.y = c.gy; }
    }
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
    var night = sunNight();
    for (var gy = 0; gy < GRID; gy++) {
      for (var gx = 0; gx < GRID; gx++) {
        var t = terrainAt(gx, gy);
        var c = t === "~" ? "#2f6fa0" : t === "=" ? "#a9773f" : t === "r" ? "#5b6170" : t === "p" ? "#ded2b6" : t === "s" ? "#e2cf9f" : t === "f" ? "#3f7d4c" : t === "c" ? "#b3946a" : t === "i" ? "#5faa63" : "#6cb96f";
        mctx.fillStyle = c;
        mctx.fillRect(gx * px, gy * px, px + 0.6, px + 0.6);
      }
    }
    for (var i = 0; i < city.structures.length; i++) {
      var s = city.structures[i];
      var k = s.kind;
      if (k === "tree" || k === "lamp" || k === "signal" || k === "bench") continue;
      mctx.fillStyle = k === "house" || k === "apartment" ? "#f2e2c4" : k === "cityhall" ? "#f8f0d6" : "#e8d6b0";
      mctx.fillRect(s.gx * px + 0.5, s.gy * px + 0.5, px - 1, px - 1);
    }
    for (var j = 0; j < city.citizens.length; j++) {
      var c2 = city.citizens[j];
      mctx.fillStyle = c2.color;
      mctx.beginPath();
      mctx.arc(c2.gx * px + px / 2, c2.gy * px + px / 2, 1.7, 0, 7);
      mctx.fill();
      mctx.strokeStyle = "rgba(255,255,255,.75)";
      mctx.lineWidth = 0.5;
      mctx.stroke();
    }
    /* 카메라 사각형 */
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
    mctx.strokeStyle = "rgba(120,240,255,.95)";
    mctx.lineWidth = 1.6;
    mctx.strokeRect(rx0, ry0, Math.max(8, rx1 - rx0), Math.max(8, ry1 - ry0));
    if (night > 0.4) {
      mctx.fillStyle = "rgba(10,18,40," + (0.35 * night).toFixed(2) + ")";
      mctx.fillRect(0, 0, size, size);
    }
  }
  function sunNight() {
    var s = sunAt(displayClock(performance.now()));
    return clamp((0.18 - s.elevation) / 0.35, 0, 1);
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
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) drag.active = false;
  });

  stage.addEventListener("wheel", function (e) {
    e.preventDefault();
    var p = localPoint(e);
    var before = screenToWorld(p.x, p.y);
    var z = clamp(cam.zoom * (e.deltaY > 0 ? 0.9 : 1.1), cam.minZoom, cam.maxZoom);
    cam.zoom = z;
    cam.panX = (p.x - cam.viewW / 2) / z - before.x;
    cam.panY = (p.y - cam.viewH / 2) / z - before.y;
  }, { passive: false });

  function screenToWorld(sx, sy) {
    return {
      x: (sx - cam.viewW / 2) / cam.zoom - cam.panX,
      y: (sy - cam.viewH / 2) / cam.zoom - cam.panY
    };
  }
  function tileUnder(sx, sy) { return tileFromScreen(sx, sy, cam); }

  function citizenNear(sx, sy) {
    var best = null, bestD = 20;
    for (var i = 0; i < city.citizens.length; i++) {
      var c = city.citizens[i];
      var p = dispPos[c.id] || c;
      var w = worldOf(p.x, p.y);
      var s = projectWorld(w.x, w.y, cam);
      var hy = s.y - 22 * cam.zoom;
      var d = Math.hypot(sx - s.x, sy - hy);
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }

  function handleTap(sx, sy) {
    var c = citizenNear(sx, sy);
    if (c) { openCitizen(c); return; }
    var tile = tileUnder(sx, sy);
    if (!tile || !inBounds(tile.gx, tile.gy)) return;

    if (tool && tool.kind === "item") {
      var res = dropItem(city, tool.id, tile.gx, tile.gy, tool.extra || {});
      if (res.ok) {
        toast(res.item.emoji + " " + res.item.name + " 투하! (" + tile.gx + "," + tile.gy + ")");
        nudgeCitizensTo(res.item);
        saveSoon(); updateAll();
      } else toast(res.reason);
      return;
    }
    if (tool && tool.kind === "build") {
      var b = placeStructure(city, tool.id, tile.gx, tile.gy);
      if (b.ok) { toast(STRUCTURE_KINDS[tool.id].emoji + " " + STRUCTURE_KINDS[tool.id].name + " 설치!"); saveSoon(); updateAll(); }
      else toast(b.reason);
      return;
    }
    if (tool && tool.kind === "erase") {
      var r = removeAt(city, tile.gx, tile.gy);
      if (r.ok) { toast("🧽 지웠어요 (" + r.removed.length + "개)"); saveSoon(); updateAll(); }
      else toast(r.reason);
      return;
    }
    var s = structureAt(city, tile.gx, tile.gy);
    if (s) toast(STRUCTURE_KINDS[s.kind].emoji + " " + STRUCTURE_KINDS[s.kind].name + " · " + structureNote(s));
  }

  function structureNote(s) {
    var k = STRUCTURE_KINDS[s.kind];
    if (s.kind === "house" || s.kind === "apartment") return "밤이면 시민이 돌아와 잠드는 집";
    if (s.kind === "cityhall") return "공무원이 일하는 도시의 심장";
    if (s.kind === "shop") return "점원이 일하고 크레딧이 오가는 곳";
    if (s.kind === "cafe") return "식사·커피로 에너지와 기분을 채웁니다";
    if (s.kind === "mart") return "편의점 · 간단한 식사";
    if (s.kind === "library") return "사서가 일하고 지식이 쌓이는 곳";
    if (s.kind === "lab") return "연구원이 실험하는 곳";
    if (s.kind === "jail") return "도둑이 잡히면 갇히는 곳";
    if (s.kind === "tree") return "그늘과 열매";
    if (s.kind === "fountain") return "광장의 물보라";
    if (s.kind === "bench") return "앉아서 쉬는 자리";
    if (s.kind === "court") return "농구 한 판";
    if (s.kind === "lamp") return "밤에 길을 밝힙니다";
    if (s.kind === "signal") return "교차로 신호등";
    if (s.kind === "fire") return s.fireTicks ? "불씨가 타고 있어요!" : "따뜻한 모닥불";
    return k ? k.name : "";
  }

  function nudgeCitizensTo(item) {
    for (var i = 0; i < city.citizens.length; i++) {
      var c = city.citizens[i];
      if (c.pending) continue;
      var d = dist(c, item);
      if (d <= 3) {
        c.say = pick(cityRng, ["우와, 저거 뭐야?", "저기 뭔가 떨어졌어!", "내가 먼저 갈게!"]);
        c.sayAt = city.tick;
        c.mood = "😲";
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
    var events = stepCity(city, cityRng);
    if (events.length) saveSoon();
    lastTickAt = performance.now();
    updateAll();
    loopTimer = setTimeout(tickLoop, TICK_MS);
  }

  function maybeLiveTurn() {
    if (!settings.live || !settings.key || liveBusy) return;
    if (city.tick % 2 !== 0) return;
    var c = city.citizens[apiTurn % city.citizens.length];
    apiTurn++;
    if (!c || c.jailTicks > 0) return;
    liveBusy = true;
    c.thinking = true;
    var prompt = buildAiPrompt(c, city);
    callAI(prompt.system, prompt.user).then(function (text) {
      var a = parseAiResponse(text);
      if (a.ok) {
        queueAction(city, c, a);
        addLog(city, "🧠 " + c.name + "의 판단 · " + (ACTION_LABEL[a.action] || a.action) + (a.say ? " · “" + a.say + "”" : ""), "🧠");
        apiFailureNotified = false;
      } else {
        addLog(city, "🧠 " + c.name + "의 응답을 JSON으로 읽지 못해 데모 엔진으로 넘어갑니다", "🧠");
      }
    }).catch(function (err) {
      if (!apiFailureNotified) {
        apiFailureNotified = true;
        toast("⚠️ AI 연결 실패 · 데모 엔진으로 계속합니다");
        addLog(city, "⚠️ AI 연결 실패: " + (err && err.message ? err.message : "알 수 없는 오류"), "⚠️");
      }
    }).finally(function () {
      c.thinking = false;
      liveBusy = false;
    });
  }

  /* ══════════════════ AI 호출 ══════════════════ */
  function modelQueue(providerId, primary) {
    var q = [primary];
    var fb = FALLBACK[providerId] || [];
    for (var i = 0; i < fb.length; i++) if (fb[i] !== primary) q.push(fb[i]);
    return q;
  }

  function callAI(system, user) {
    var pid = settings.provider;
    var queue = modelQueue(pid, settings.model || PROVIDERS[pid].model);
    var lastErr = null;
    function next(i) {
      if (i >= queue.length) return Promise.reject(lastErr || new Error("AI 응답을 받지 못했습니다"));
      return callModel(pid, queue[i], system, user).catch(function (e) {
        lastErr = e;
        var st = e.status || 0;
        if (!(st === 404 || st === 429 || st === 503 || st === 500 || st === 0)) throw e;
        return next(i + 1);
      });
    }
    return next(0);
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

  function callModel(pid, model, system, user) {
    var key = settings.key.trim();
    if (!key) return Promise.reject(new Error("API 키가 없습니다"));
    var t = timeoutSignal(14000);
    if (pid === "gemini") {
      var url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) +
        ":generateContent?key=" + encodeURIComponent(key);
      return fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: t.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { temperature: 0.95, topP: 0.9, maxOutputTokens: 320 }
        })
      }).then(function (res) {
        return res.text().then(function (raw) { return readJson(res, raw, "Gemini"); });
      }).then(function (data) {
        var cand = data.candidates && data.candidates[0];
        var parts = cand && cand.content && cand.content.parts;
        var text = parts ? parts.map(function (p) { return p.text || ""; }).join("") : "";
        if (!text) throw new Error("Gemini가 빈 응답을 보냈습니다");
        return text;
      }).catch(function (e) {
        if (e && e.name === "AbortError") { var err = new Error("응답 시간 초과(14초)"); err.status = 0; throw err; }
        throw e;
      }).finally(t.done);
    }
    if (pid === "claude") {
      return fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: t.signal,
        headers: {
          "content-type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true"
        },
        body: JSON.stringify({ model: model, max_tokens: 320, system: system, messages: [{ role: "user", content: user }] })
      }).then(function (res) {
        return res.text().then(function (raw) { return readJson(res, raw, "Claude"); });
      }).then(function (d2) {
        var txt2 = (d2.content || []).map(function (x) { return x.text || ""; }).join("");
        if (!txt2) throw new Error("Claude가 빈 응답을 보냈습니다");
        return txt2;
      }).catch(function (e) {
        if (e && e.name === "AbortError") { var err = new Error("응답 시간 초과(14초)"); err.status = 0; throw err; }
        throw e;
      }).finally(t.done);
    }
    var endpoint = pid === "chatgpt" ? "https://api.openai.com/v1/chat/completions"
      : pid === "groq" ? "https://api.groq.com/openai/v1/chat/completions"
      : "https://openrouter.ai/api/v1/chat/completions";
    return fetch(endpoint, {
      method: "POST", signal: t.signal,
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key },
      body: JSON.stringify({
        model: model,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        temperature: 0.95, max_tokens: 320
      })
    }).then(function (res) {
      return res.text().then(function (raw) { return readJson(res, raw, PROVIDERS[pid].label); });
    }).then(function (d3) {
      var txt3 = d3.choices && d3.choices[0] && d3.choices[0].message && d3.choices[0].message.content;
      if (!txt3) throw new Error(PROVIDERS[pid].label + "가 빈 응답을 보냈습니다");
      return txt3;
    }).catch(function (e) {
      if (e && e.name === "AbortError") { var err = new Error("응답 시간 초과(14초)"); err.status = 0; throw err; }
      throw e;
    }).finally(t.done);
  }

  /* ══════════════════ UI 그리기 ══════════════════ */
  function renderRail() {
    var rail = $("citizenRail");
    if (rail.children.length !== city.citizens.length) {
      var html = "";
      city.citizens.forEach(function (c) {
        html += '<button class="rail-btn" data-cit="' + c.id + '" title="' + escapeHtml(c.name) + '">' +
          '<span class="face">' + c.emoji + '</span>' +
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
      var f = c.thinking ? "🧠" : c.emoji;
      if (face && face.textContent !== f) face.textContent = f;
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
      var f = c.thinking ? "🧠" : c.emoji;
      if (em && em.textContent !== f) em.textContent = f;
      var nm = el.querySelector(".nm b");
      if (nm && nm.textContent !== c.name) nm.textContent = c.name;
      var sm = el.querySelector(".nm small");
      var line = (ACTION_STATUS[c.sleeping ? "sleep" : c.action] || "") + " " + (c.say || c.job);
      if (sm && sm.textContent !== line) sm.textContent = line;
      var bar = el.querySelector(".ebar i");
      var wpc = Math.round(c.energy) + "%";
      if (bar && bar.style.width !== wpc) bar.style.width = wpc;
    });
  }

  function renderLog(el, count) {
    if (!el) return;
    var items = city.log.slice(-count).reverse();
    var html = "";
    items.forEach(function (l) {
      html += '<div class="log-item"><span class="ic">' + l.icon + '</span><span class="tx">' + escapeHtml(l.text) + '</span><span class="tm">' + timeOf(l.t) + '</span></div>';
    });
    el.innerHTML = html || '<div class="log-item"><span class="ic">·</span><span class="tx">아직 일어난 일이 없어요</span></div>';
  }

  function timeOf(ms) {
    var d = new Date(ms || Date.now());
    return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (m) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m];
    });
  }

  function updateAll() {
    var w = WEATHERS[city.weather];
    var ph = phaseOf(city.clock);
    $("weatherIcon").textContent = w.icon;
    $("weatherLabel").textContent = w.label;
    $("modeBadge").textContent = (city.rules.mode === "city" ? "🏙️ 생존 경쟁" : "🏝️ 자유 놀이") + " · " + city.day + "일차";
    if ($("sideMode")) $("sideMode").textContent = (city.rules.mode === "city" ? "생존 경쟁" : "자유 놀이") + " · " + timeLabel(city.clock);
    $("weatherTip").textContent = w.tip;
    $("miniClock").textContent = ph.icon + " " + timeLabel(city.clock) + " · " + city.day + "일차";
    var avgE = Math.round(city.citizens.reduce(function (a, c) { return a + c.energy; }, 0) / Math.max(1, city.citizens.length));
    var totalC = city.citizens.reduce(function (a, c) { return a + c.credits; }, 0);
    $("miniStats").innerHTML = '<span>👥 시민 <b>' + city.citizens.length + '명</b></span>' +
      '<span>⚡ 평균 <b>' + avgE + '</b></span><span>💰 크레딧 <b>' + totalC + '</b></span>';
    $("brainBadge").textContent = (settings.live && settings.key) ? "🧠 AI 실연동" : "🎮 데모 엔진";
    $("brainBadge").classList.toggle("live", !!(settings.live && settings.key));

    var last = city.log[city.log.length - 1];
    $("ticker").innerHTML = last ? '<span class="tk"><b>' + last.icon + '</b>' + escapeHtml(last.text) + '</span>' : "";

    renderRail();
    renderSide();
    renderLog($("sideLog"), 26);
    if (!document.getElementById("sheetLog").hidden) renderLog($("logList"), 80);

    Array.prototype.forEach.call($("weatherChips").children, function (b) {
      b.classList.toggle("active", b.dataset.weather === city.weather);
    });
    Array.prototype.forEach.call($("timeChips").children, function (b) {
      b.classList.toggle("active", b.dataset.phase === ph.id);
    });
    $("autoTime").checked = city.autoTime !== false;
    $("ruleMischief").checked = !!(city.rules.theft || city.rules.arson);
    $("ruleCraft").checked = !!city.rules.crafting;
    $("popValue").textContent = city.citizens.length;
    $("popRange").value = city.citizens.length;
    Array.prototype.forEach.call(document.querySelectorAll(".mode-btn"), function (b) {
      b.classList.toggle("active", b.dataset.mode === city.rules.mode);
    });
    if (!document.getElementById("sheetCitizen").hidden && selectedId) refreshCitizenSheet();
  }

  /* ══════════════════ 패널 만들기 ══════════════════ */
  function buildPanels() {
    var wc = $("weatherChips");
    wc.innerHTML = WEATHER_ORDER.map(function (id) {
      var w = WEATHERS[id];
      return '<button data-weather="' + id + '"><i>' + w.icon + '</i>' + w.label + '</button>';
    }).join("");

    $("timeChips").innerHTML = TIME_ORDER.map(function (id) {
      var t = TIME_PHASES[id];
      return '<button data-phase="' + id + '"><i>' + t.icon + '</i>' + t.label + '</button>';
    }).join("");

    $("itemChips").innerHTML = ITEM_ORDER.map(function (id) {
      var it = ITEM_KINDS[id];
      return '<button data-item="' + id + '">' + it.emoji + ' ' + it.name + '<small>' + it.desc + '</small></button>';
    }).join("");

    $("buildChips").innerHTML = STRUCTURE_ORDER.map(function (id) {
      var s = STRUCTURE_KINDS[id];
      return '<button data-build="' + id + '">' + s.emoji + ' ' + s.name + '</button>';
    }).join("") + '<button data-build="erase">🧽 지우기</button>';

    $("providerGrid").innerHTML = PROVIDER_ORDER.map(function (id) {
      return '<button data-provider="' + id + '">' + PROVIDERS[id].label + '</button>';
    }).join("");
  }

  function renderModelSelect() {
    var p = PROVIDERS[settings.provider];
    var sel = $("modelSelect");
    sel.innerHTML = p.models.map(function (m) {
      return '<option value="' + m + '"' + (m === settings.model ? " selected" : "") + '>' + m + "</option>";
    }).join("");
  }

  function updateProviderUI() {
    Array.prototype.forEach.call($("providerGrid").children, function (b) {
      b.classList.toggle("active", b.dataset.provider === settings.provider);
    });
    renderModelSelect();
    $("apiKey").value = settings.key;
    $("liveToggle").checked = settings.live;
    $("apiStatus").textContent = settings.live && settings.key ? "실연동 대기" : "데모 엔진";
  }

  /* ══════════════════ 도구 선택 ══════════════════ */
  function setTool(t) {
    tool = t;
    var hint = $("toolHint");
    if (!tool) { hint.hidden = true; return; }
    var label = "";
    if (tool.kind === "item") {
      var it = tool.extra && tool.extra.name ? { emoji: tool.extra.emoji, name: tool.extra.name } : ITEM_KINDS[tool.id];
      label = it.emoji + " " + it.name + " · 도시를 터치해 투하";
    } else if (tool.kind === "build") {
      label = STRUCTURE_KINDS[tool.id].emoji + " " + STRUCTURE_KINDS[tool.id].name + " · 칸을 터치해 설치";
    } else if (tool.kind === "erase") {
      label = "🧽 지우기 · 지울 칸을 터치";
    }
    hint.innerHTML = '<span>' + label + '</span><button aria-label="취소">✕</button>';
    hint.hidden = false;
  }

  function syncToolButtons() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-item]"), function (b) {
      b.classList.toggle("active", !!tool && tool.kind === "item" && tool.id === b.dataset.item && !tool.extra);
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-build]"), function (b) {
      if (b.dataset.build === "erase") b.classList.toggle("active", !!tool && tool.kind === "erase");
      else b.classList.toggle("active", !!tool && tool.kind === "build" && tool.id === b.dataset.build);
    });
  }

  /* ══════════════════ 이벤트 연결 ══════════════════ */
  function openSheet(id) { $(id).hidden = false; }
  function closeSheet(id) { $(id).hidden = true; }

  function bind() {
    /* 탭 */
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (tab) {
      tab.addEventListener("click", function () {
        var name = tab.dataset.tab;
        var wasActive = tab.classList.contains("active") && document.querySelector(".panel.active") &&
          document.querySelector(".panel.active").dataset.panel === name;
        Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (t) { t.classList.remove("active"); });
        Array.prototype.forEach.call(document.querySelectorAll(".panel"), function (p) { p.classList.remove("active"); });
        if (wasActive) {
          document.querySelector('.panel[data-panel="' + name + '"]').classList.add("active");
          $("dockPanel").style.display = "none";
          return;
        }
        $("dockPanel").style.display = "";
        tab.classList.add("active");
        document.querySelector('.panel[data-panel="' + name + '"]').classList.add("active");
      });
    });

    /* 날씨 */
    $("weatherChips").addEventListener("click", function (e) {
      var b = e.target.closest("[data-weather]");
      if (!b) return;
      var r = setWeather(city, b.dataset.weather, cityRng);
      if (r.ok) { toast(r.tip); saveSoon(); updateAll(); }
    });
    $("weatherPill").addEventListener("click", function () {
      document.querySelector('.tab[data-tab="weather"]').click();
    });

    /* 시간대 */
    $("timeChips").addEventListener("click", function (e) {
      var b = e.target.closest("[data-phase]");
      if (!b) return;
      var r = setTimeOfDay(city, b.dataset.phase, cityRng);
      if (r.ok) {
        city.autoTime = false;
        toast(r.tip);
        saveSoon(); updateAll();
      }
    });
    $("autoTime").addEventListener("change", function () {
      setAutoTime(city, this.checked);
      toast(this.checked ? "🕒 시간이 자동으로 흐릅니다" : "⏸️ 시간을 멈췄어요 · 시간대를 골라 보세요");
      saveSoon(); updateAll();
    });

    /* 물건 */
    $("itemChips").addEventListener("click", function (e) {
      var b = e.target.closest("[data-item]");
      if (!b) return;
      if (tool && tool.kind === "item" && tool.id === b.dataset.item && !tool.extra) setTool(null);
      else setTool({ kind: "item", id: b.dataset.item });
      syncToolButtons();
    });
    $("btnRandomDrop").addEventListener("click", randomDrop);
    $("btnCustomItem").addEventListener("click", function () { openSheet("sheetCustom"); });
    $("btnCustomDrop").addEventListener("click", function () {
      var name = $("customName").value.trim() || "신비한 물건";
      var emoji = $("customEmoji").value.trim() || "✨";
      var effect = $("customEffect").value.trim() || "신기한 효과";
      var spot = randomFreeTile();
      if (!spot) { toast("빈 칸이 없어요"); return; }
      var res = dropItem(city, "custom", spot.gx, spot.gy, { name: name, emoji: emoji, effectText: effect });
      if (res.ok) {
        toast(emoji + " " + name + " 투하! (" + effect + ")");
        nudgeCitizensTo(res.item);
        closeSheet("sheetCustom");
        saveSoon(); updateAll();
      } else toast(res.reason);
    });

    /* 지형 */
    $("buildChips").addEventListener("click", function (e) {
      var b = e.target.closest("[data-build]");
      if (!b) return;
      if (b.dataset.build === "erase") setTool(tool && tool.kind === "erase" ? null : { kind: "erase" });
      else setTool(tool && tool.kind === "build" && tool.id === b.dataset.build ? null : { kind: "build", id: b.dataset.build });
      syncToolButtons();
    });

    /* 규칙 */
    Array.prototype.forEach.call(document.querySelectorAll(".mode-btn"), function (b) {
      b.addEventListener("click", function () {
        if (city.rules.mode === b.dataset.mode) return;
        city.rules.mode = b.dataset.mode;
        addLog(city, b.dataset.mode === "city"
          ? "⚖️ 창조주가 규칙을 바꿨다: 🏙️ 생존 경쟁 도시 (에너지가 줄고 크레딧이 오갑니다)"
          : "⚖️ 창조주가 규칙을 바꿨다: 🏝️ 자유 놀이 섬 (에너지 걱정 없이 자유롭게)", "⚖️");
        toast(b.dataset.mode === "city" ? "🏙️ 생존 경쟁 도시 · 이제 에너지가 줄어요" : "🏝️ 자유 놀이 섬 · 에너지 걱정 없음");
        saveSoon(); updateAll();
      });
    });
    $("ruleMischief").addEventListener("change", function () {
      city.rules.theft = this.checked;
      city.rules.arson = this.checked;
      addLog(city, this.checked ? "😈 도둑질·방화가 허용됐다. 도시가 술렁인다…" : "🕊️ 도둑질·방화가 금지됐다. 도시가 평화로워졌다.", "⚖️");
      saveSoon(); updateAll();
    });
    $("ruleCraft").addEventListener("change", function () {
      city.rules.crafting = this.checked;
      addLog(city, this.checked ? "🤝 물건 제작·거래가 허용됐다." : "🚫 물건 제작·거래가 금지됐다.", "⚖️");
      saveSoon(); updateAll();
    });
    $("popRange").addEventListener("input", function () { $("popValue").textContent = this.value; });
    $("popRange").addEventListener("change", function () {
      setCitizenCount(city, +this.value, cityRng);
      city.citizens.forEach(function (c) { if (!dispPos[c.id]) dispPos[c.id] = { x: c.gx, y: c.gy }; });
      addLog(city, "👥 시민 수가 " + city.citizens.length + "명이 되었다", "👥");
      saveSoon(); updateAll();
    });

    /* 계시 */
    function sendVoice() {
      var msg = $("voiceInput").value.trim();
      if (!msg) { toast("하늘에 외칠 말을 적어 주세요"); return; }
      applyRevelation(city, msg, cityRng);
      $("voiceInput").value = "";
      toast("📢 하늘의 목소리가 도시에 울렸다");
      saveSoon(); updateAll();
      flash = 0.55;
    }
    $("btnVoiceSend").addEventListener("click", sendVoice);
    $("voiceInput").addEventListener("keydown", function (e) { if (e.key === "Enter") sendVoice(); });
    $("voiceQuick").addEventListener("click", function (e) {
      var b = e.target.closest("[data-msg]");
      if (!b) return;
      $("voiceInput").value = b.dataset.msg;
      sendVoice();
    });

    /* 레일·사이드 시민 */
    function pickCitizen(e) {
      var b = e.target.closest("[data-cit]");
      if (!b) return;
      var c = city.citizens.find(function (x) { return x.id === b.dataset.cit; });
      if (c) openCitizen(c);
    }
    $("citizenRail").addEventListener("click", pickCitizen);
    $("sideCitizens").addEventListener("click", pickCitizen);

    /* 시트 닫기 */
    document.addEventListener("click", function (e) {
      var close = e.target.closest("[data-close]");
      if (close) {
        var sheet = close.closest(".sheet");
        if (sheet) sheet.hidden = true;
      }
    });
    $("btnLog").addEventListener("click", function () {
      renderLog($("logList"), 80);
      openSheet("sheetLog");
    });
    $("btnSettings").addEventListener("click", function () {
      updateProviderUI();
      openSheet("sheetSettings");
    });

    /* 시민 카드 저장 */
    $("btnCitSave").addEventListener("click", function () {
      var c = city.citizens.find(function (x) { return x.id === selectedId; });
      if (!c) return;
      c.name = $("citName").value.trim().slice(0, 8) || c.name;
      c.persona = $("citPersona").value.trim().slice(0, 26) || c.persona;
      addLog(city, "✏️ 창조주가 시민의 이름·성격을 바꿨다: " + c.emoji + " " + c.name, "✏️");
      toast("저장했어요");
      closeSheet("sheetCitizen");
      saveSoon(); updateAll();
    });

    /* 설정 */
    $("providerGrid").addEventListener("click", function (e) {
      var b = e.target.closest("[data-provider]");
      if (!b) return;
      settings.provider = b.dataset.provider;
      settings.model = PROVIDERS[settings.provider].model;
      saveSettings(); updateProviderUI();
    });
    $("modelSelect").addEventListener("change", function () { settings.model = this.value; saveSettings(); });
    $("apiKey").addEventListener("input", function () {
      settings.key = this.value.trim(); saveSettings();
      $("brainBadge").textContent = (settings.live && settings.key) ? "🧠 AI 실연동" : "🎮 데모 엔진";
      $("brainBadge").classList.toggle("live", !!(settings.live && settings.key));
    });
    $("liveToggle").addEventListener("change", function () {
      settings.live = this.checked; saveSettings();
      if (settings.live && !settings.key) toast("API 키를 먼저 넣어 주세요");
      else toast(settings.live ? "🧠 AI 실연동 시작 · 시민들이 직접 생각합니다" : "🎮 데모 엔진으로 전환");
      updateAll();
    });
    $("btnTestApi").addEventListener("click", function () {
      if (!settings.key) { $("apiStatus").textContent = "키가 없어요"; return; }
      $("apiStatus").textContent = "테스트 중…";
      callModel(settings.provider, settings.model, "너는 연결 테스트 도우미다.", "딱 한 단어로 '연결성공'이라고만 답해.")
        .then(function (txt) { $("apiStatus").textContent = "✅ " + String(txt).slice(0, 40); })
        .catch(function (e) { $("apiStatus").textContent = "❌ " + (e.message || "실패").slice(0, 60); });
    });
    var resetArmed = false, resetTimer = 0;
    $("btnResetCity").addEventListener("click", function () {
      if (!resetArmed) {
        resetArmed = true;
        this.textContent = "⚠️ 정말 초기화? 6초 안에 한 번 더";
        clearTimeout(resetTimer);
        resetTimer = setTimeout(function () {
          resetArmed = false;
          $("btnResetCity").textContent = "🗑️ 도시 초기화";
        }, 6000);
        return;
      }
      clearTimeout(resetTimer);
      resetArmed = false;
      this.textContent = "🗑️ 도시 초기화";
      city = createCity({ seed: (Date.now() % 100000), citizens: 8, clock: 8 * 60 + 40 });
      dispPos = {};
      city.citizens.forEach(function (c) { dispPos[c.id] = { x: c.gx, y: c.gy }; });
      initProps();
      selectedId = null;
      saveSoon();
      closeSheet("sheetSettings");
      toast("🏙️ 도시를 새로 만들었습니다");
      updateAll();
    });

    /* 줌·시점 */
    $("btnZoomIn").addEventListener("click", function () { cam.zoom = clamp(cam.zoom * 1.25, cam.minZoom, cam.maxZoom); });
    $("btnZoomOut").addEventListener("click", function () { cam.zoom = clamp(cam.zoom / 1.25, cam.minZoom, cam.maxZoom); });
    $("btnFitWorld").addEventListener("click", function () { fitWorld(); toast("🗺️ 도시 전체를 봅니다"); });
    $("btnPlaza").addEventListener("click", function () { focusTile(8, 8, Math.max(0.95, cam.baseZoom * 2)); });
    $("btnMiniFold").addEventListener("click", function () {
      $("minimapCard").classList.toggle("folded");
      this.textContent = $("minimapCard").classList.contains("folded") ? "+" : "–";
    });
    mini.addEventListener("click", function (e) {
      var r = mini.getBoundingClientRect();
      miniPick(e.clientX, e.clientY);
    });

    /* 도구 힌트 닫기 */
    $("toolHint").addEventListener("click", function (e) {
      if (e.target.closest("button")) { setTool(null); syncToolButtons(); }
    });

    document.addEventListener("visibilitychange", function () {
      running = !document.hidden;
      if (running) { clearTimeout(loopTimer); tickLoop(); }
    });
  }

  function randomDrop() {
    var free = [];
    for (var gx = 0; gx < GRID; gx++) {
      for (var gy = 0; gy < GRID; gy++) {
        if (!structureAt(city, gx, gy) && !isWater(gx, gy)) free.push({ gx: gx, gy: gy });
      }
    }
    if (!free.length) { toast("빈 칸이 없어요"); return; }
    var spot = pick(cityRng, free);
    var kinds = ["apple", "coin", "ball", "ember", "box"];
    var kind = pick(cityRng, kinds);
    var res = dropItem(city, kind, spot.gx, spot.gy);
    if (res.ok) {
      toast(res.item.emoji + " " + res.item.name + " 투하! (" + spot.gx + "," + spot.gy + ")");
      nudgeCitizensTo(res.item);
      saveSoon(); updateAll();
    }
  }
  function randomFreeTile() {
    var free = [];
    for (var gx = 0; gx < GRID; gx++) {
      for (var gy = 0; gy < GRID; gy++) {
        if (!structureAt(city, gx, gy) && !isWater(gx, gy)) free.push({ gx: gx, gy: gy });
      }
    }
    return free.length ? pick(cityRng, free) : null;
  }

  /* ══════════════════ 시민 카드 ══════════════════ */
  function openCitizen(c) {
    selectedId = c.id;
    refreshCitizenSheet();
    openSheet("sheetCitizen");
    updateAll();
  }
  function refreshCitizenSheet() {
    var c = city.citizens.find(function (x) { return x.id === selectedId; });
    if (!c) return;
    $("citAvatar").textContent = c.emoji;
    $("citAvatar").style.borderColor = c.color;
    if (document.activeElement !== $("citName")) $("citName").value = c.name;
    if (document.activeElement !== $("citPersona")) $("citPersona").value = c.persona;
    $("citEnergy").textContent = Math.round(c.energy);
    $("citEnergyBar").style.width = clamp(c.energy, 0, 100) + "%";
    $("citCredits").textContent = c.credits;
    $("citJoy").textContent = Math.round(c.joy);
    $("citGoal").textContent = c.goal + " · " + c.job;
    $("citInventory").innerHTML = c.inventory.length
      ? c.inventory.map(function (i) { return "<button>" + i.emoji + " " + escapeHtml(i.name) + "</button>"; }).join("")
      : "<span class=\"hint\">아직 주운 게 없어요</span>";
    $("citMemory").innerHTML = c.memory.slice(-8).reverse().map(function (m) {
      return "<li>" + escapeHtml(m.text) + "</li>";
    }).join("") || "<li>기억이 없어요</li>";
    var rels = c.relations || {};
    var html = "";
    city.citizens.forEach(function (o) {
      if (o.id === c.id) return;
      var v = rels[o.id] || 0;
      var cls = v > 5 ? "pos" : (v < -5 ? "neg" : "");
      var word = c.allies[o.id] ? "동맹" : (v > 30 ? "친함" : (v < -20 ? "경계" : "무난"));
      html += '<span class="rel ' + cls + '">' + o.emoji + " " + escapeHtml(o.name) + " · " + word + "</span>";
    });
    $("citRelations").innerHTML = html || '<span class="hint">아직 관계가 없어요</span>';
    $("citNow").textContent = (c.jailTicks > 0 ? "감옥에 갇혀 있어요 (" + c.jailTicks + "턴 남음)" :
      (c.thinking ? "🧠 실제 AI에게 판단을 묻는 중…" :
      (c.sleeping ? "😴 잠자는 중" :
      (c.action && c.action !== "idle" ? ACTION_LABEL[c.action] || c.action : "쉬는 중")))) +
      (c.say ? " · “" + c.say + "”" : "") + " · " + districtAt(c.gx, c.gy);
  }

  /* 화면 오류는 조용히 넘기지 않고 하단에 보여 준다 */
  window.addEventListener("error", function (e) {
    var t = $("ticker");
    if (t) t.innerHTML = '<span class="tk"><b>⚠️</b> 화면 오류 · ' + escapeHtml((e && e.message) || "알 수 없는 오류") + '</span>';
  });

  /* ══════════════════ 시작 ══════════════════ */
  buildPanels();
  updateProviderUI();
  bind();
  /* 토스트는 무대 안에서만 떠서 미니맵·레일을 가리지 않는다 */
  stage.appendChild($("toast"));
  resize();
  initCars();
  initProps();
  updateAll();
  drawMinimap();
  requestAnimationFrame(frame);
  tickLoop();

  /* 개발용 노출 (테스트/디버깅) */
  window.AICity = {
    getCity: function () { return city; },
    setWeather: function (w) { var r = setWeather(city, w, cityRng); updateAll(); return r; },
    setTime: function (p) { var r = setTimeOfDay(city, p, cityRng); updateAll(); drawMinimap(); return r; },
    drop: function (kind, gx, gy, extra) { return dropItem(city, kind, gx, gy, extra); },
    build: function (kind, gx, gy) { return placeStructure(city, kind, gx, gy); },
    step: function (n) { for (var i = 0; i < (n || 1); i++) stepCity(city, cityRng); updateAll(); },
    reveal: function (m) { return applyRevelation(city, m, cityRng); },
    setMode: function (m) { city.rules.mode = m; updateAll(); },
    camera: cam,
    fit: fitWorld,
    focus: focusTile,
    cars: function () { return cars; },
    perf: function () { return { zoom: cam.zoom, view: [cam.viewW, cam.viewH] }; }
  };
})();
