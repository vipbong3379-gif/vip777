/* ══════════════════════════════════════════════════════════════
   AI 창조주 도시 · 화면(app) — 2.5D 아이소메트릭 렌더러 + 창조주 패널
   ══════════════════════════════════════════════════════════════ */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var STORE_CITY = "ai-city-save-v1";
  var STORE_SET = "ai-city-settings-v1";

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
    wander: "배회", pickup: "물건 줍기", play: "놀이", build: "건설", trade: "거래",
    talk: "대화", steal: "도둑질", ally: "동맹", threaten: "협박", rescue: "구출",
    rest: "휴식", enter: "건물로 대피", complain: "투덜", praise: "찬양", dance: "춤", guard: "순찰"
  };

  /* ── 상태 ─────────────────────────────────────────────── */
  var city = null;
  var cam = { zoom: 1, baseZoom: 1, panX: 0, panY: -150, viewW: 390, viewH: 520, minZoom: 0.45, maxZoom: 2.6 };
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
  var particles = { rain: generateRain(), snow: generateSnow() };
  var cloudSeeds = [
    { x: 0.10, y: 0.13, s: 1.15, a: 0.55, v: 0.006 },
    { x: 0.62, y: 0.09, s: 0.85, a: 0.42, v: 0.004 },
    { x: 0.38, y: 0.23, s: 0.62, a: 0.28, v: 0.008 }
  ];
  var stars = generateStars();
  var DPR = Math.min(2, window.devicePixelRatio || 1);

  var canvas = $("cityCanvas");
  var ctx = canvas.getContext("2d");
  var stage = $("stage");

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

  /* ══════════════════ 작은 도우미 ══════════════════ */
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
    toast._t = setTimeout(function () { el.classList.remove("show"); }, 2300);
  }

  /* ══════════════════ 부팅 ══════════════════ */
  loadSettings();
  var bootParams = new URLSearchParams(location.search);
  city = bootParams.get("fresh") ? null : loadCity();
  if (!city) city = createCity({ seed: (Date.now() % 100000) });
  city.citizens.forEach(function (c) { dispPos[c.id] = { x: c.gx, y: c.gy }; facing[c.id] = 1; });

  function resize() {
    var r = stage.getBoundingClientRect();
    cam.viewW = Math.max(200, r.width);
    cam.viewH = Math.max(160, r.height);
    canvas.width = Math.round(cam.viewW * DPR);
    canvas.height = Math.round(cam.viewH * DPR);
    canvas.style.width = cam.viewW + "px";
    canvas.style.height = cam.viewH + "px";
    fitCamera(false);
  }
  function fitCamera(keepZoom) {
    var pad = 8;
    var fitW = (cam.viewW - pad * 2) / (GRID * TILE_W);
    var fitH = (cam.viewH - 66) / (GRID * TILE_H + 118);
    cam.baseZoom = Math.min(fitW, fitH);
    if (!keepZoom) cam.zoom = cam.baseZoom;
    cam.minZoom = cam.baseZoom * 0.75;
    cam.maxZoom = Math.max(2.2, cam.baseZoom * 2.8);
    cam.panX = 0;
    cam.panY = -((GRID - 1) * TILE_H / 2) + 44;
  }
  if (window.ResizeObserver) new ResizeObserver(resize).observe(stage);
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", function () { setTimeout(resize, 250); });

  /* ══════════════════ 날씨 입자 ══════════════════ */
  function generateRain() {
    var a = [];
    for (var i = 0; i < 90; i++) a.push({ x: Math.random(), y: Math.random(), l: 0.5 + Math.random(), v: 0.9 + Math.random() * 0.7 });
    return a;
  }
  function generateSnow() {
    var a = [];
    for (var i = 0; i < 64; i++) a.push({ x: Math.random(), y: Math.random(), r: 1 + Math.random() * 1.8, v: 0.10 + Math.random() * 0.14, p: Math.random() * 6 });
    return a;
  }
  function generateStars() {
    var a = [];
    for (var i = 0; i < 70; i++) a.push({ x: Math.random(), y: Math.random() * 0.55, r: 0.5 + Math.random() * 1.1, p: Math.random() * 6 });
    return a;
  }

  /* ══════════════════ 그리기 ══════════════════ */
  function drawSky(t) {
    var w = cam.viewW, h = cam.viewH;
    var cols;
    switch (city.weather) {
      case "rain": cols = ["#25344b", "#4a5f7c", "#93a6bb"]; break;
      case "snow": cols = ["#7e97b5", "#b9ccdf", "#e8f2fb"]; break;
      case "night": cols = ["#05091a", "#0d1730", "#233a63"]; break;
      case "rainbow": cols = ["#3f9fe0", "#8fd2f8", "#e6f7ff"]; break;
      default: cols = ["#3d9de0", "#7cc8f4", "#dff2ff"];
    }
    var g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, cols[0]);
    g.addColorStop(0.55, cols[1]);
    g.addColorStop(1, cols[2]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    if (city.weather === "night") {
      stars.forEach(function (s) {
        var a = 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.6 + s.p));
        ctx.fillStyle = "rgba(255,255,255," + a.toFixed(3) + ")";
        ctx.beginPath(); ctx.arc(s.x * w, s.y * h, s.r, 0, 7); ctx.fill();
      });
      /* 달 */
      var mx = w * 0.80, my = h * 0.15;
      var mg = ctx.createRadialGradient(mx, my, 2, mx, my, 46);
      mg.addColorStop(0, "rgba(255,250,220,.55)");
      mg.addColorStop(1, "rgba(255,250,220,0)");
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(mx, my, 46, 0, 7); ctx.fill();
      ctx.fillStyle = "#fff8dc"; ctx.beginPath(); ctx.arc(mx, my, 13, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(230,225,200,.55)"; ctx.beginPath(); ctx.arc(mx - 4, my - 3, 2.4, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(mx + 4, my + 4, 1.8, 0, 7); ctx.fill();
    } else {
      /* 해 */
      var sx = w * 0.82, sy = h * 0.13;
      var sg = ctx.createRadialGradient(sx, sy, 3, sx, sy, city.weather === "rain" ? 52 : 74);
      sg.addColorStop(0, city.weather === "rain" ? "rgba(255,240,200,.30)" : "rgba(255,244,190,.75)");
      sg.addColorStop(1, "rgba(255,244,190,0)");
      ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, 74, 0, 7); ctx.fill();
      ctx.fillStyle = city.weather === "rain" ? "rgba(255,244,200,.22)" : "#fff6c8";
      ctx.beginPath(); ctx.arc(sx, sy, city.weather === "rain" ? 11 : 14, 0, 7); ctx.fill();
    }

    /* 구름 */
    cloudSeeds.forEach(function (c) {
      var cx = ((c.x + t * c.v) % 1.25 - 0.12) * w;
      var cy = c.y * h;
      drawCloud(cx, cy, c.s * Math.min(1.2, w / 420), c.a * (city.weather === "rain" ? 1.25 : 1), city.weather);
    });

    /* 먼 언덕 — 도시 뒤로 겹겹이 */
    var hz = h * 0.50;
    var night = city.weather === "night", snow = city.weather === "snow";
    var far1 = ctx.createLinearGradient(0, hz - 70, 0, h);
    far1.addColorStop(0, night ? "rgba(24,44,78,.95)" : snow ? "rgba(196,214,232,.98)" : "rgba(132,199,171,.95)");
    far1.addColorStop(1, night ? "rgba(10,20,40,.98)" : snow ? "rgba(168,192,214,.98)" : "rgba(63,137,110,.98)");
    ctx.fillStyle = far1;
    ctx.beginPath();
    ctx.moveTo(0, hz + 26);
    ctx.bezierCurveTo(w * 0.20, hz - 48, w * 0.38, hz + 10, w * 0.58, hz - 26);
    ctx.bezierCurveTo(w * 0.74, hz - 56, w * 0.88, hz + 4, w, hz - 26);
    ctx.lineTo(w, h + 10); ctx.lineTo(0, h + 10); ctx.closePath(); ctx.fill();
    var far2 = ctx.createLinearGradient(0, hz, 0, h);
    far2.addColorStop(0, night ? "rgba(18,34,62,.95)" : snow ? "rgba(214,228,242,.98)" : "rgba(104,179,146,.97)");
    far2.addColorStop(1, night ? "rgba(7,14,30,.99)" : snow ? "rgba(190,208,226,.98)" : "rgba(46,116,86,.98)");
    ctx.fillStyle = far2;
    ctx.beginPath();
    ctx.moveTo(0, hz + 70);
    ctx.bezierCurveTo(w * 0.24, hz + 12, w * 0.44, hz + 62, w * 0.66, hz + 26);
    ctx.bezierCurveTo(w * 0.82, hz - 2, w * 0.94, hz + 40, w, hz + 20);
    ctx.lineTo(w, h + 10); ctx.lineTo(0, h + 10); ctx.closePath(); ctx.fill();
    /* 먼 나무 몇 그루 */
    for (var hi = 0; hi < 7; hi++) {
      var hx = (0.05 + hi * 0.145) * w;
      var hyy = hz + 24 + ((hi * 37) % 40);
      ctx.fillStyle = night ? "rgba(8,18,34,.9)" : "rgba(35,92,66,.75)";
      ctx.beginPath(); ctx.ellipse(hx, hyy, 5, 9, 0, 0, 7); ctx.fill();
      ctx.fillRect(hx - 0.8, hyy + 7, 1.6, 5);
    }

    if (city.weather === "rainbow") drawRainbow(t);
  }

  function drawCloud(x, y, s, a, weather) {
    var col = weather === "rain" ? "220,228,240" : (weather === "night" ? "150,170,210" : "255,255,255");
    ctx.fillStyle = "rgba(" + col + "," + a.toFixed(2) + ")";
    ellipse(x, y, 30 * s, 13 * s);
    ellipse(x - 20 * s, y + 3 * s, 18 * s, 10 * s);
    ellipse(x + 20 * s, y + 4 * s, 16 * s, 9 * s);
    ellipse(x + 4 * s, y - 8 * s, 16 * s, 10 * s);
  }

  function drawRainbow(t) {
    var cx = cam.viewW * 0.5, cy = cam.viewH * 0.62, rad = Math.min(cam.viewW, cam.viewH) * 0.62;
    var bands = ["#ff6b6b", "#ffa94d", "#ffe066", "#69db7c", "#4dabf7", "#9775fa"];
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 6;
    for (var i = 0; i < bands.length; i++) {
      ctx.strokeStyle = bands[i];
      ctx.beginPath();
      ctx.arc(cx, cy, rad - i * 7, Math.PI * 1.04, Math.PI * 1.96);
      ctx.stroke();
    }
    ctx.restore();
    for (var s = 0; s < 9; s++) {
      var a = Math.PI * (1.05 + 0.11 * s);
      var x = cx + Math.cos(a) * (rad + 12), y = cy + Math.sin(a) * (rad + 12);
      var tw = 0.4 + 0.6 * Math.abs(Math.sin(t * 2 + s));
      ctx.fillStyle = "rgba(255,255,255," + tw.toFixed(2) + ")";
      ctx.beginPath(); ctx.arc(x, y, 1.7, 0, 7); ctx.fill();
    }
  }

  function drawGround(t) {
    /* 도시 전체 그림자 — 가장자리가 부드러운 타원 */
    var gc = worldOf((GRID - 1) / 2, (GRID - 1) / 2);
    var rx = GRID * TILE_W * 0.46;
    ctx.save();
    ctx.translate(gc.x, gc.y + 8);
    ctx.scale(1, 1.12);
    var sg2 = ctx.createRadialGradient(0, 0, rx * 0.25, 0, 0, rx);
    sg2.addColorStop(0, "rgba(0,0,0,.20)");
    sg2.addColorStop(0.62, "rgba(0,0,0,.12)");
    sg2.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = sg2;
    ctx.beginPath(); ctx.arc(0, 0, rx, 0, 7); ctx.fill();
    ctx.restore();

    for (var sum = 0; sum <= (GRID - 1) * 2; sum++) {
      for (var gx = 0; gx < GRID; gx++) {
        var gy = sum - gx;
        if (gy < 0 || gy >= GRID) continue;
        drawTile(gx, gy, t);
      }
    }
  }

  function drawTile(gx, gy, t) {
    var w = worldOf(gx, gy);
    var hw = TILE_W / 2, hd = TILE_H / 2;
    var h = hash01(gx * 73 + gy * 191 + 7);
    var road = (gx === 4 || gy === 4);
    var plaza = (gx === 4 && gy === 4);
    var color;
    if (road) {
      color = plaza ? "#e3d3ae" : (h < 0.5 ? "#d9c8a4" : "#d3c09a");
    } else {
      var greens = ["#5fbf76", "#57b96f", "#68c77e", "#4fae67", "#62c079"];
      color = greens[Math.floor(h * greens.length) % greens.length];
    }
    diamondPath(w.x, w.y, hw - 0.4, hd - 0.4);
    ctx.fillStyle = color;
    ctx.fill();
    if (city.weather === "snow" && !road) {
      ctx.fillStyle = "rgba(255,255,255,.34)";
      diamondPath(w.x, w.y, hw - 0.4, hd - 0.4);
      ctx.fill();
    }
    ctx.strokeStyle = road ? "rgba(120,100,66,.18)" : "rgba(20,70,40,.16)";
    ctx.lineWidth = 1;
    ctx.stroke();

    if (plaza) {
      ctx.strokeStyle = "rgba(255,255,255,.22)";
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.ellipse(w.x, w.y, 12, 6.5, 0, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(w.x, w.y, 5, 2.8, 0, 0, 7); ctx.stroke();
    } else if (road) {
      ctx.fillStyle = "rgba(120,100,66,.16)";
      for (var i = 0; i < 3; i++) {
        var hh = hash01(gx * 31 + gy * 17 + i * 13);
        ctx.beginPath();
        ctx.ellipse(w.x + (hh - 0.5) * 26, w.y + (hash01(i + gx * 7) - 0.5) * 10, 1.5, 1, 0, 0, 7);
        ctx.fill();
      }
    } else {
      /* 풀숲·꽃 */
      var n = 1 + Math.floor(h * 3);
      for (var k = 0; k < n; k++) {
        var a = hash01(gx * 11 + gy * 29 + k * 5);
        var b = hash01(gx * 17 + gy * 13 + k * 7);
        var px = w.x + (a - 0.5) * 30, py = w.y + (b - 0.5) * 14;
        ctx.strokeStyle = "rgba(30,96,56,.45)";
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - 1.2, py - 3); ctx.stroke();
        if (h > 0.82) {
          ctx.fillStyle = h > 0.92 ? "#ffe066" : "#ff9ecb";
          ctx.beginPath(); ctx.arc(px - 1.2, py - 3.6, 1.3, 0, 7); ctx.fill();
        }
      }
    }
  }

  var DECOR = [
    { gx: -1.15, gy: 2.3, s: 1.05 }, { gx: 8.7, gy: 1.3, s: 0.9 },
    { gx: 1.1, gy: 8.85, s: 1.15 }, { gx: 4.6, gy: 9.05, s: 1.0 },
    { gx: 8.55, gy: 7.3, s: 0.85 }, { gx: -1.0, gy: 6.9, s: 0.95 },
    { gx: 2.9, gy: -0.95, s: 0.8 }, { gx: 6.3, gy: -0.85, s: 0.75 }
  ];

  function drawEntities(t) {
    var list = [];
    for (var di = 0; di < DECOR.length; di++) {
      list.push({ d: DECOR[di].gx + DECOR[di].gy, r: -1, dec: di });
    }
    for (var i = 0; i < city.structures.length; i++) {
      var s = city.structures[i];
      list.push({ d: s.gx + s.gy + (s.kind === "lake" ? -0.4 : 0), r: 0, s: s });
    }
    for (var j = 0; j < city.items.length; j++) {
      var it = city.items[j];
      list.push({ d: it.gx + it.gy, r: 1, it: it });
    }
    for (var k = 0; k < city.citizens.length; k++) {
      var c = city.citizens[k];
      var p = dispPos[c.id] || c;
      list.push({ d: p.x + p.y, r: 2, c: c });
    }
    list.sort(function (a, b) { return a.d - b.d || a.r - b.r; });
    for (var n = 0; n < list.length; n++) {
      var e = list[n];
      if (e.dec !== undefined) drawDecor(DECOR[e.dec], t, e.dec);
      else if (e.s) drawStructure(e.s, t);
      else if (e.it) drawItem(e.it, t);
      else drawCitizen(e.c, t);
    }
  }

  function drawDecor(d, t, i) {
    var w = worldOf(d.gx, d.gy);
    ctx.save();
    ctx.translate(w.x, w.y);
    ctx.scale(d.s, d.s);
    ctx.translate(-w.x, -w.y);
    ctx.globalAlpha = 0.92;
    drawTree(w.x, w.y, { id: "decor" + i, kind: "tree", gx: d.gx, gy: d.gy }, t);
    ctx.restore();
  }

  function drawStructure(s, t) {
    var w = worldOf(s.gx, s.gy);
    switch (s.kind) {
      case "house": drawHouse(w.x, w.y, s, t); break;
      case "shop": drawShop(w.x, w.y, s, t); break;
      case "library": drawLibrary(w.x, w.y, s, t); break;
      case "tree": drawTree(w.x, w.y, s, t); break;
      case "lake": drawLake(w.x, w.y, s, t); break;
      case "fire": drawFire(w.x, w.y, s, t); break;
      case "jail": drawJail(w.x, w.y, s, t); break;
    }
  }

  function drawBox(cx, cy, hw, hd, h, top, left, right) {
    ctx.beginPath();
    ctx.moveTo(cx - hw, cy); ctx.lineTo(cx, cy + hd); ctx.lineTo(cx, cy + hd - h); ctx.lineTo(cx - hw, cy - h);
    ctx.closePath(); ctx.fillStyle = left; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy + hd); ctx.lineTo(cx + hw, cy); ctx.lineTo(cx + hw, cy - h); ctx.lineTo(cx, cy + hd - h);
    ctx.closePath(); ctx.fillStyle = right; ctx.fill();
    diamondPath(cx, cy - h, hw, hd);
    ctx.fillStyle = top; ctx.fill();
    ctx.strokeStyle = "rgba(30,20,10,.16)"; ctx.lineWidth = 0.8;
    diamondPath(cx, cy - h, hw, hd); ctx.stroke();
  }

  function windowGlow(cx, cy, w, h, lit) {
    ctx.fillStyle = lit ? "#ffe08a" : "rgba(120,170,210,.55)";
    roundRect(cx - w / 2, cy - h / 2, w, h, 1.4); ctx.fill();
    ctx.strokeStyle = "rgba(70,50,30,.45)"; ctx.lineWidth = 0.8;
    roundRect(cx - w / 2, cy - h / 2, w, h, 1.4); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, cy - h / 2); ctx.lineTo(cx, cy + h / 2); ctx.stroke();
  }

  function drawHouse(cx, cy, s, t) {
    var vig = hashStr(s.id);
    var wall = ["#f7e9d3", "#f4e0d2", "#e9eefa"][Math.floor(vig * 3) % 3];
    var wallL = ["#e3cba9", "#e0bfae", "#cad5ea"][Math.floor(vig * 3) % 3];
    var wallR = ["#efdcbf", "#eed0c1", "#dbe4f5"][Math.floor(vig * 3) % 3];
    var roof = ["#e2605c", "#d9793f", "#8d7bd6", "#4fa9a3"][Math.floor(vig * 4) % 4];
    var hw = 19, hd = 13, wh = 25;
    /* 그림자 */
    ctx.fillStyle = "rgba(0,0,0,.16)";
    ellipse(cx - 3, cy + 3, hw + 2, hd * 0.85);
    drawBox(cx, cy, hw, hd, wh, "#ffffff", wallL, wallR);
    /* 지붕 */
    var rh = 17, ow = hw + 2.5, od = hd + 2;
    ctx.beginPath();
    ctx.moveTo(cx - ow, cy - wh); ctx.lineTo(cx, cy + od - wh); ctx.lineTo(cx, cy - wh - rh);
    ctx.closePath(); ctx.fillStyle = shade(roof, -18); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy + od - wh); ctx.lineTo(cx + ow, cy - wh); ctx.lineTo(cx, cy - wh - rh);
    ctx.closePath(); ctx.fillStyle = roof; ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,.18)"; ctx.lineWidth = 0.9;
    ctx.beginPath(); ctx.moveTo(cx - ow, cy - wh); ctx.lineTo(cx, cy + od - wh); ctx.lineTo(cx + ow, cy - wh); ctx.stroke();
    if (city.weather === "snow") {
      ctx.fillStyle = "rgba(255,255,255,.92)";
      ctx.beginPath();
      ctx.moveTo(cx - ow * 0.82, cy - wh - rh * 0.28);
      ctx.lineTo(cx, cy - wh - rh * 0.74);
      ctx.lineTo(cx + ow * 0.82, cy - wh - rh * 0.28);
      ctx.lineTo(cx, cy + od - wh - 1.5);
      ctx.closePath(); ctx.fill();
    }
    /* 굴뚝 */
    drawBox(cx + 9, cy - wh - 6, 2.6, 1.8, 8, "#d9c3a3", "#c2a888", "#cfb695");
    /* 문 + 창문 */
    var night = city.weather === "night";
    ctx.fillStyle = "#8a5a3b";
    roundRect(cx - 12, cy - 11, 7, 10, 1.5); ctx.fill();
    ctx.fillStyle = "#ffd98a"; ctx.beginPath(); ctx.arc(cx - 6, cy - 6, 0.7, 0, 7); ctx.fill();
    windowGlow(cx + 7, cy - 15, 9, 8, night);
    windowGlow(cx - 15, cy - 18, 8, 7, night);
  }

  function drawShop(cx, cy, s, t) {
    var hw = 20, hd = 13.5, wh = 34;
    ctx.fillStyle = "rgba(0,0,0,.17)";
    ellipse(cx - 3, cy + 3, hw + 2, hd * 0.85);
    drawBox(cx, cy, hw, hd, wh, "#fbeccd", "#e0c189", "#f0d8a8");
    if (city.weather === "snow") {
      diamondPath(cx + 2, cy - wh + 1, hw - 4, hd - 3);
      ctx.fillStyle = "rgba(255,255,255,.85)"; ctx.fill();
    }
    /* 차양 줄무늬 */
    for (var i = 0; i < 5; i++) {
      ctx.beginPath();
      var x0 = cx + 2 + i * 3.6;
      ctx.moveTo(x0, cy + hd - 12);
      ctx.lineTo(x0 + 2.4, cy + hd - 12);
      ctx.lineTo(x0 + 2.4, cy + hd - 21);
      ctx.lineTo(x0, cy + hd - 21);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? "#ff8a8a" : "#fff4e2";
      ctx.fill();
    }
    /* 간판 */
    ctx.fillStyle = "#5b3b2a";
    roundRect(cx - 9, cy - wh - 12, 30, 10, 2.5);
    ctx.fill();
    ctx.fillStyle = "#ffe9b8";
    ctx.font = "800 7.5px -apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("상점", cx + 6, cy - wh - 7);
    /* 문 */
    var night = city.weather === "night";
    ctx.fillStyle = "#7b5230";
    roundRect(cx - 14, cy - 16, 9, 15, 2); ctx.fill();
    windowGlow(cx + 6, cy - 19, 10, 8, night);
  }

  function drawLibrary(cx, cy, s, t) {
    var hw = 21, hd = 14, wh = 48;
    ctx.fillStyle = "rgba(0,0,0,.18)";
    ellipse(cx - 3, cy + 3, hw + 2, hd * 0.9);
    drawBox(cx, cy, hw, hd, wh, "#f3efe3", "#d9d2c0", "#e8e2d2");
    /* 기둥 */
    for (var i = 0; i < 3; i++) {
      var x = cx - 16 + i * 8;
      ctx.beginPath();
      ctx.moveTo(x, cy + 1); ctx.lineTo(x + 2.2, cy - 1.2); ctx.lineTo(x + 2.2, cy - 30); ctx.lineTo(x, cy - 28);
      ctx.closePath(); ctx.fillStyle = "#fffdf6"; ctx.fill();
    }
    /* 박공지붕 */
    var rh = 12, ow = hw + 2.5;
    ctx.beginPath();
    ctx.moveTo(cx - ow, cy - wh); ctx.lineTo(cx, cy + hd + 2 - wh); ctx.lineTo(cx, cy - wh - rh);
    ctx.closePath(); ctx.fillStyle = "#3f6fc4"; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy + hd + 2 - wh); ctx.lineTo(cx + ow, cy - wh); ctx.lineTo(cx, cy - wh - rh);
    ctx.closePath(); ctx.fillStyle = "#5b8def"; ctx.fill();
    if (city.weather === "snow") {
      ctx.fillStyle = "rgba(255,255,255,.9)";
      ctx.beginPath();
      ctx.moveTo(cx - ow * 0.8, cy - wh - rh * 0.3);
      ctx.lineTo(cx, cy - wh - rh * 0.8);
      ctx.lineTo(cx + ow * 0.8, cy - wh - rh * 0.3);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = "#2d4f92";
    roundRect(cx - 9, cy - wh - 8, 30, 10, 2.5); ctx.fill();
    ctx.fillStyle = "#eaf1ff";
    ctx.font = "800 7px -apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("도서관", cx + 6, cy - wh - 3);
    var night = city.weather === "night";
    windowGlow(cx + 5, cy - 21, 11, 9, night);
    ctx.fillStyle = "#6b4b2e";
    roundRect(cx - 13, cy - 17, 8, 16, 1.6); ctx.fill();
  }

  function drawTree(cx, cy, s, t) {
    var v = hashStr(s.id);
    var sway = Math.sin(t * 1.6 + v * 6) * 1.1;
    ctx.fillStyle = "rgba(0,0,0,.18)";
    ellipse(cx - 2, cy + 2, 12, 5);
    drawBox(cx, cy, 3, 2.2, 16, "#a5713f", "#8a5a3b", "#9c6842");
    var leaf = ["#3f9c5a", "#4fae67", "#378c50"][Math.floor(v * 3) % 3];
    var light = shade(leaf, 22);
    var dark = shade(leaf, -16);
    var g = ctx.createRadialGradient(cx + sway - 4, cy - 34, 2, cx + sway, cy - 28, 20);
    g.addColorStop(0, light); g.addColorStop(1, leaf);
    ctx.fillStyle = g;
    ellipse(cx + sway, cy - 30, 13.5, 13);
    ctx.fillStyle = dark;
    ellipse(cx + sway - 7, cy - 24, 7.5, 7);
    ctx.fillStyle = leaf;
    ellipse(cx + sway + 7, cy - 26, 7, 6.6);
    if (city.weather === "snow") {
      ctx.fillStyle = "rgba(255,255,255,.85)";
      ellipse(cx + sway - 2, cy - 37, 9, 3.6);
    }
    if (v > 0.62) {
      ctx.fillStyle = "#ff8fab";
      ctx.beginPath(); ctx.arc(cx + sway + 3, cy - 35, 1.6, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + sway - 6, cy - 31, 1.4, 0, 7); ctx.fill();
    }
  }

  function drawLake(cx, cy, s, t) {
    var hw = TILE_W / 2 - 0.5, hd = TILE_H / 2 - 0.5;
    var g = ctx.createLinearGradient(cx, cy - hd, cx, cy + hd);
    g.addColorStop(0, "#73d2f5"); g.addColorStop(1, "#2b7fc4");
    diamondPath(cx, cy, hw, hd);
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = 1; ctx.stroke();
    /* 물결 */
    ctx.save();
    diamondPath(cx, cy, hw, hd); ctx.clip();
    ctx.strokeStyle = "rgba(255,255,255,.42)";
    ctx.lineWidth = 1.1;
    for (var i = 0; i < 3; i++) {
      var ph = t * 1.4 + i * 1.7 + hashStr(s.id) * 4;
      var yy = cy - 6 + i * 6 + Math.sin(ph) * 1.6;
      ctx.beginPath();
      ctx.moveTo(cx - 14 + Math.sin(ph) * 3, yy);
      ctx.quadraticCurveTo(cx, yy - 2.6, cx + 14, yy);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawFire(cx, cy, s, t) {
    var flick = 0.8 + 0.2 * Math.sin(t * 8 + hashStr(s.id) * 5);
    /* 빛무리 */
    var g = ctx.createRadialGradient(cx, cy - 8, 2, cx, cy - 8, 30);
    g.addColorStop(0, "rgba(255,170,80,.35)"); g.addColorStop(1, "rgba(255,170,80,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy - 8, 30, 0, 7); ctx.fill();
    /* 장작 */
    ctx.strokeStyle = "#7a4b2a"; ctx.lineWidth = 3; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(cx - 8, cy + 1); ctx.lineTo(cx + 7, cy - 3); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - 7, cy - 3); ctx.lineTo(cx + 8, cy + 1); ctx.stroke();
    /* 불꽃 */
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
    /* 불티 */
    for (var i = 0; i < 3; i++) {
      var ph = (t * 0.9 + i * 0.37 + hashStr(s.id)) % 1;
      ctx.fillStyle = "rgba(255,200,110," + (1 - ph).toFixed(2) + ")";
      ctx.beginPath();
      ctx.arc(cx + Math.sin((ph + i) * 6) * 5, cy - 10 - ph * 24, 0.9 + (1 - ph), 0, 7);
      ctx.fill();
    }
  }

  function drawJail(cx, cy, s, t) {
    var hw = 19, hd = 12.5, h = 21;
    ctx.strokeStyle = "#9aa4bb"; ctx.lineWidth = 2; ctx.lineCap = "round";
    ctx.fillStyle = "rgba(0,0,0,.14)";
    diamondPath(cx, cy + 1.5, hw, hd); ctx.fill();
    /* 네 기둥 + 가로 막대 */
    var corners = [[cx - hw, cy], [cx, cy - hd], [cx + hw, cy], [cx, cy + hd]];
    ctx.strokeStyle = "#b9c2d8"; ctx.lineWidth = 2.4;
    for (var i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(corners[i][0], corners[i][1]);
      ctx.lineTo(corners[i][0], corners[i][1] - h);
      ctx.stroke();
    }
    ctx.lineWidth = 1.5;
    for (var b = 1; b <= 2; b++) {
      ctx.beginPath();
      var yy = -b * 7;
      ctx.moveTo(cx - hw, cy + yy);
      ctx.lineTo(cx, cy - hd + yy);
      ctx.lineTo(cx + hw, cy + yy);
      ctx.lineTo(cx, cy + hd + yy);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.fillStyle = "#46506b";
    ctx.font = "800 6.5px -apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText("감옥", cx, cy - h - 4);
  }

  function drawItem(it, t) {
    var w = worldOf(it.gx, it.gy);
    var v = hashStr(it.id);
    var bob = Math.sin(t * 3.2 + v * 6.2) * 2.2;
    var y = w.y - 10 + bob;
    ctx.fillStyle = "rgba(0,0,0,.22)";
    ellipse(w.x, w.y + 1, 7, 3);
    var g = ctx.createRadialGradient(w.x, y, 1, w.x, y, 15);
    g.addColorStop(0, "rgba(255,240,170,.45)"); g.addColorStop(1, "rgba(255,240,170,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(w.x, y, 15, 0, 7); ctx.fill();

    if (it.kind === "apple") {
      ctx.fillStyle = "#e8433f"; ctx.beginPath(); ctx.arc(w.x, y, 5.2, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.55)"; ctx.beginPath(); ctx.arc(w.x - 1.7, y - 1.6, 1.4, 0, 7); ctx.fill();
      ctx.strokeStyle = "#6b4b2e"; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(w.x, y - 5); ctx.lineTo(w.x, y - 8); ctx.stroke();
      ctx.fillStyle = "#4fae67"; ctx.beginPath(); ctx.ellipse(w.x + 2.4, y - 7.4, 2.6, 1.4, -0.5, 0, 7); ctx.fill();
    } else if (it.kind === "coin") {
      ctx.fillStyle = "#f2c14b"; ctx.beginPath(); ctx.arc(w.x, y, 5.4, 0, 7); ctx.fill();
      ctx.strokeStyle = "#c99722"; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.arc(w.x, y, 3.6, 0, 7); ctx.stroke();
      ctx.fillStyle = "#8a6512"; ctx.font = "800 5px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("₩", w.x, y + 0.5);
    } else if (it.kind === "ball") {
      ctx.fillStyle = "#ef8b32"; ctx.beginPath(); ctx.arc(w.x, y, 5.4, 0, 7); ctx.fill();
      ctx.strokeStyle = "#7a3d0c"; ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.arc(w.x, y, 5.4, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w.x - 5.2, y); ctx.lineTo(w.x + 5.2, y); ctx.stroke();
      ctx.beginPath(); ctx.arc(w.x, y, 5.2, -1.1, 1.1); ctx.stroke();
    } else if (it.kind === "ember") {
      drawFire(w.x, y + 4, it, t);
    } else if (it.kind === "box") {
      ctx.fillStyle = "#c58bf2"; roundRect(w.x - 5.5, y - 4.5, 11, 9, 2); ctx.fill();
      ctx.fillStyle = "#ffd166"; ctx.fillRect(w.x - 1.2, y - 4.5, 2.4, 9);
      ctx.fillRect(w.x - 5.5, y - 1.4, 11, 2.4);
      ctx.strokeStyle = "#9a5fd0"; ctx.lineWidth = 0.8; roundRect(w.x - 5.5, y - 4.5, 11, 9, 2); ctx.stroke();
    } else {
      ctx.fillStyle = it.color || "#7ad7ff";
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

  function drawCitizen(c, t) {
    var p = dispPos[c.id] || c;
    var w = worldOf(p.x, p.y);
    var moving = Math.abs(p.x - c.gx) + Math.abs(p.y - c.gy) > 0.03;
    var phase = t * 8 + hashStr(c.id) * 6.2;
    var bob = moving ? Math.abs(Math.sin(phase)) * 2.4 : Math.sin(t * 2.2 + hashStr(c.id) * 5) * 0.9;
    var cx = w.x, cy = w.y;

    if (selectedId === c.id) {
      ctx.strokeStyle = "rgba(110,231,255,.9)";
      ctx.lineWidth = 2;
      diamondPath(cx, cy, 13, 7);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(0,0,0,.24)";
    ellipse(cx, cy + 1, 8.4, 3.6);

    var jail = c.jailTicks > 0;
    if (jail) ctx.globalAlpha = 0.75;

    /* 발 */
    var step = moving ? Math.sin(phase) * 2.2 : 0;
    ctx.fillStyle = shade(c.color, -32);
    ellipse(cx - 3.4, cy - 2 + Math.max(0, step) * 0.5, 2.7, 1.7);
    ellipse(cx + 3.4, cy - 2 + Math.max(0, -step) * 0.5, 2.7, 1.7);

    /* 몸통 */
    var bodyY = cy - 12 - bob;
    var bg = ctx.createLinearGradient(cx, bodyY - 9, cx, bodyY + 9);
    bg.addColorStop(0, shade(c.color, 34));
    bg.addColorStop(1, c.color);
    ctx.fillStyle = bg;
    ellipse(cx, bodyY, 7.8, 9);

    /* 배 */
    ctx.fillStyle = "rgba(255,255,255,.32)";
    ellipse(cx, bodyY + 2.6, 4.6, 5.2);

    /* 팔 */
    ctx.strokeStyle = shade(c.color, -14);
    ctx.lineWidth = 2.4; ctx.lineCap = "round";
    var swing = moving ? Math.sin(phase) * 2.4 : Math.sin(t * 2 + 1) * 0.7;
    ctx.beginPath(); ctx.moveTo(cx - 7, bodyY - 2); ctx.lineTo(cx - 9.4, bodyY + 3 + swing); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + 7, bodyY - 2); ctx.lineTo(cx + 9.4, bodyY + 3 - swing); ctx.stroke();

    /* 머리 */
    var headY = bodyY - 15;
    ctx.fillStyle = bg;
    ellipse(cx, headY, 7.6, 7.2);
    /* 귀 */
    ctx.fillStyle = shade(c.color, -8);
    ellipse(cx - 5.6, headY - 5.6, 2.8, 2.8);
    ellipse(cx + 5.6, headY - 5.6, 2.8, 2.8);
    ctx.fillStyle = "rgba(255,255,255,.5)";
    ellipse(cx - 5.6, headY - 5.6, 1.4, 1.4);
    ellipse(cx + 5.6, headY - 5.6, 1.4, 1.4);

    /* 얼굴 */
    var look = moving ? Math.sin(phase * 0.5) * 0.9 : 0;
    var blinking = (Math.sin(t * 1.3 + hashStr(c.id) * 9) > 0.985);
    ctx.fillStyle = "#fff";
    ellipse(cx - 2.8, headY - 0.6, 2.3, blinking ? 0.5 : 2.5);
    ellipse(cx + 2.8, headY - 0.6, 2.3, blinking ? 0.5 : 2.5);
    if (!blinking) {
      ctx.fillStyle = "#20263d";
      ellipse(cx - 2.7 + look, headY - 0.4, 1.2, 1.5);
      ellipse(cx + 2.9 + look, headY - 0.4, 1.2, 1.5);
      ctx.fillStyle = "rgba(255,255,255,.9)";
      ctx.beginPath(); ctx.arc(cx - 3.1 + look, headY - 0.9, 0.45, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + 2.5 + look, headY - 0.9, 0.45, 0, 7); ctx.fill();
    }
    ctx.fillStyle = "rgba(255,140,160,.45)";
    ellipse(cx - 5.4, headY + 2.6, 1.5, 0.9);
    ellipse(cx + 5.4, headY + 2.6, 1.5, 0.9);
    /* 입 */
    ctx.strokeStyle = "#7a3b46"; ctx.lineWidth = 0.9;
    var talking = c.say && (city.tick - c.sayAt) < 3;
    ctx.beginPath();
    if (talking) { ctx.arc(cx, headY + 2.6, 1.8, 0, Math.PI); }
    else { ctx.arc(cx, headY + 2.2, 1.9, 0.3, Math.PI - 0.3); }
    ctx.stroke();

    ctx.globalAlpha = 1;
  }

  function shade(hex, amt) {
    var h = hex.replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    r = Math.max(0, Math.min(255, r + amt));
    g = Math.max(0, Math.min(255, g + amt));
    b = Math.max(0, Math.min(255, b + amt));
    return "rgb(" + r + "," + g + "," + b + ")";
  }

  function drawTileHighlight(tile, t) {
    var w = worldOf(tile.gx, tile.gy);
    var pulse = 0.55 + 0.45 * Math.sin(t * 5);
    diamondPath(w.x, w.y, TILE_W / 2 - 1.5, TILE_H / 2 - 1.5);
    ctx.fillStyle = "rgba(110,231,255," + (0.14 + 0.10 * pulse).toFixed(3) + ")";
    ctx.fill();
    ctx.strokeStyle = "rgba(150,240,255," + (0.65 + 0.3 * pulse).toFixed(3) + ")";
    ctx.lineWidth = 2 / cam.zoom;
    ctx.stroke();
  }

  function drawWeatherFx(t, dt) {
    var w = cam.viewW, h = cam.viewH;
    if (city.weather === "rain") {
      ctx.save();
      ctx.strokeStyle = "rgba(190,220,255,.42)";
      ctx.lineWidth = 1.1;
      particles.rain.forEach(function (d) {
        d.y += d.v * dt * 1.15;
        d.x += 0.035 * dt;
        if (d.y > 1.04) { d.y = -0.04; d.x = Math.random(); }
        if (d.x > 1.04) d.x -= 1.08;
        var x = d.x * w, y = d.y * h;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 2.2, y + 12 * d.l);
        ctx.stroke();
      });
      ctx.restore();
      /* 번개 */
      nextBolt -= dt * 1000;
      if (nextBolt <= 0) {
        nextBolt = 5200 + Math.random() * 6500;
        flash = 1;
        boltLife = 1;
        boltPath = makeBolt();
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
        ctx.beginPath();
        ctx.arc(f.x * w, f.y * h, f.r, 0, 7);
        ctx.fill();
      });
      ctx.restore();
    } else if (city.weather === "night") {
      /* 반딧불 */
      for (var i = 0; i < 12; i++) {
        var ph = t * 0.5 + i * 1.7;
        var x = (0.16 + 0.68 * ((i * 0.137 + Math.sin(ph * 0.6) * 0.06) % 1)) * w;
        var y = (0.42 + 0.38 * ((i * 0.211 + Math.cos(ph * 0.8) * 0.08) % 1)) * h;
        var a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 3 + i));
        ctx.fillStyle = "rgba(255,240,150," + a.toFixed(2) + ")";
        ctx.beginPath(); ctx.arc(x, y, 1.5, 0, 7); ctx.fill();
      }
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

  function drawTint() {
    var w = cam.viewW, h = cam.viewH;
    if (city.weather === "night") {
      ctx.fillStyle = "rgba(6,12,34,.26)";
      ctx.fillRect(0, 0, w, h);
      var vg = ctx.createRadialGradient(w / 2, h * 0.55, Math.min(w, h) * 0.25, w / 2, h * 0.55, Math.max(w, h) * 0.75);
      vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,.32)");
      ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
    } else if (city.weather === "snow") {
      ctx.fillStyle = "rgba(230,245,255,.16)";
      ctx.fillRect(0, 0, w, h);
    } else if (city.weather === "rain") {
      ctx.fillStyle = "rgba(20,38,64,.12)";
      ctx.fillRect(0, 0, w, h);
    }
  }

  function drawNightLights(t) {
    if (city.weather !== "night") return;
    ctx.save();
    for (var i = 0; i < city.structures.length; i++) {
      var s = city.structures[i];
      if (s.kind !== "house" && s.kind !== "shop" && s.kind !== "library") continue;
      var w = worldOf(s.gx, s.gy);
      var p = projectWorld(w.x + 5, w.y - 16, cam);
      var r = 28 * cam.zoom;
      var g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      g.addColorStop(0, "rgba(255,200,110,.46)");
      g.addColorStop(1, "rgba(255,200,110,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.fill();
    }
    ctx.restore();
    /* 모닥불 불빛 */
    for (var j = 0; j < city.structures.length; j++) {
      var f = city.structures[j];
      if (f.kind !== "fire") continue;
      var fw = worldOf(f.gx, f.gy);
      var fp = projectWorld(fw.x, fw.y - 8, cam);
      var fr = 34 * cam.zoom * (0.9 + 0.1 * Math.sin(t * 6));
      var fg = ctx.createRadialGradient(fp.x, fp.y, 0, fp.x, fp.y, fr);
      fg.addColorStop(0, "rgba(255,170,80,.30)");
      fg.addColorStop(1, "rgba(255,170,80,0)");
      ctx.fillStyle = fg;
      ctx.beginPath(); ctx.arc(fp.x, fp.y, fr, 0, 7); ctx.fill();
    }
  }

  /* ── 이름표·말풍선 (화면 좌표) ───────────────────── */
  function drawLabels(t) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    var fontName = "800 9.5px -apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif";
    var fontSay = "600 10.5px -apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif";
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
      var y = s.y - 36 * cam.zoom - 9;

      var label = c.emoji + " " + c.name;
      ctx.font = fontName;
      var tw = ctx.measureText(label).width;
      var rect = { x: x - tw / 2 - 6, y: y - 7.5, w: tw + 12, h: 15 };
      var baseY = y;
      /* 겹치면 좌우로 먼저 비켜 보고, 그래도 겹치면 위로 올린다 */
      var shifts = [[0, 0], [tw / 2 + 12, 0], [-tw / 2 - 12, 0], [0, -16], [tw / 2 + 10, -16], [-tw / 2 - 10, -16]];
      var fitted = false;
      for (var tries = 0; tries < shifts.length; tries++) {
        var cand = { x: x + shifts[tries][0] - tw / 2 - 6, y: y + shifts[tries][1] - 7.5, w: tw + 12, h: 15 };
        if (!hits(cand)) { rect = cand; fitted = true; break; }
      }
      /* 너무 붙어 있어 자리가 없으면 이름표를 잠시 숨긴다 (선택된 시민은 항상 보인다) */
      if (!fitted && selectedId !== c.id) continue;
      placed.push(rect);
      if (rect.x + rect.w / 2 !== x || baseY - (rect.y + 8) > 4) {
        ctx.strokeStyle = "rgba(10,16,32,.38)"; ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(rect.x + rect.w / 2, rect.y + (rect.y + 8 > baseY ? 0 : rect.h));
        ctx.lineTo(x, s.y - 24 * cam.zoom);
        ctx.stroke();
      }

      /* 에너지 바 */
      var bw = 30, bh = 3;
      var barX = rect.x + rect.w / 2;
      roundRect(barX - bw / 2, rect.y + rect.h + 1, bw, bh, 1.5);
      ctx.fillStyle = "rgba(8,12,26,.55)"; ctx.fill();
      var ratio = clamp(c.energy / 100, 0, 1);
      roundRect(barX - bw / 2, rect.y + rect.h + 1, Math.max(2, bw * ratio), bh, 1.5);
      ctx.fillStyle = ratio > 0.5 ? "#6ee7a8" : (ratio > 0.22 ? "#ffd166" : "#ff7b7b");
      ctx.fill();

      /* 이름표 */
      roundRect(rect.x, rect.y, rect.w, rect.h, 8);
      ctx.fillStyle = "rgba(7,11,24,.78)"; ctx.fill();
      ctx.strokeStyle = c.color; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = "#f2f6ff";
      ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2);
    }

    /* 말풍선은 최신 3개만, 겹치면 건너뛴다 */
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
    var maxW = Math.min(126, cam.viewW * 0.34);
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
    var y = s.y - 36 * cam.zoom - 30 - bh;
    if (hits && hits({ x: x, y: y, w: bw, h: bh })) return;
    if (placed) placed.push({ x: x, y: y, w: bw, h: bh });

    roundRect(x, y, bw, bh, 8);
    ctx.fillStyle = "rgba(255,255,255,.96)"; ctx.fill();
    ctx.strokeStyle = "rgba(20,30,55,.10)"; ctx.lineWidth = 1; ctx.stroke();
    /* 꼬리 */
    var tailX = clamp(s.x, x + 10, x + bw - 10);
    ctx.beginPath();
    ctx.moveTo(tailX - 4, y + bh - 1);
    ctx.lineTo(tailX + 4, y + bh - 1);
    ctx.lineTo(tailX, y + bh + 6);
    ctx.closePath();
    ctx.fillStyle = "rgba(255,255,255,.96)"; ctx.fill();

    ctx.fillStyle = "#1b2338";
    ctx.textAlign = "left";
    for (var m = 0; m < lines.length; m++) {
      ctx.fillText(lines[m], x + padX, y + padY + lh * m + lh / 2 - 0.5);
    }
    ctx.textAlign = "center";
  }

  /* ══════════════════ 프레임 루프 ══════════════════ */
  function frame(now) {
    var dt = Math.min(0.05, (now - lastFrame) / 1000 || 0.016);
    lastFrame = now;
    var t = now / 1000;

    updateDisp(dt);

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    drawSky(t);

    ctx.save();
    ctx.translate(cam.viewW / 2 + cam.panX * cam.zoom, cam.viewH / 2 + cam.panY * cam.zoom);
    ctx.scale(cam.zoom, cam.zoom);
    drawGround(t);
    drawEntities(t);
    if (hoverTile) drawTileHighlight(hoverTile, t);
    ctx.restore();

    drawWeatherFx(t, dt);
    drawTint();
    drawNightLights(t);
    drawLabels(t);

    requestAnimationFrame(frame);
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
        var k = Math.min(1, dt * 8);
        if (Math.abs(dx) > Math.abs(dy)) { d.x += dx * k; d.y = lerp(d.y, c.gy, k * 0.6); }
        else { d.y += dy * k; d.x = lerp(d.x, c.gx, k * 0.6); }
        facing[c.id] = dx !== 0 ? (dx > 0 ? 1 : -1) : facing[c.id];
      } else { d.x = c.gx; d.y = c.gy; }
    }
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
    if (e.target.closest("button")) return;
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
      pinch = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        zoom: cam.zoom, mid: mid, world: wpt
      };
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
    var best = null, bestD = 18;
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
        saveSoon();
        updateAll();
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
    if (s) {
      toast(STRUCTURE_KINDS[s.kind].emoji + " " + STRUCTURE_KINDS[s.kind].name + " · " + structureNote(s));
    }
  }

  function structureNote(s) {
    if (s.kind === "house") return "비·눈·밤을 피해 들어갑니다";
    if (s.kind === "shop") return "생존 모드에서 크레딧으로 에너지 회복";
    if (s.kind === "library") return "지식이 쌓이는 곳";
    if (s.kind === "tree") return "그늘과 열매";
    if (s.kind === "lake") return "물가 산책";
    if (s.kind === "fire") return s.fireTicks ? "불씨가 타고 있어요!" : "따뜻한 모닥불";
    if (s.kind === "jail") return "도둑이 잡히면 갇히는 곳";
    return "";
  }

  function nudgeCitizensTo(item) {
    var i, c;
    for (i = 0; i < city.citizens.length; i++) {
      c = city.citizens[i];
      if (c.pending) continue;
      var d = dist(c, item);
      if (d <= 2) {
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
  async function tickLoop() {
    if (!running) return;
    maybeLiveTurn();
    var events = stepCity(city, cityRng);
    if (events.length) saveSoon();
    updateAll();
    loopTimer = setTimeout(tickLoop, 1150);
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

  async function callAI(system, user) {
    var pid = settings.provider;
    var queue = modelQueue(pid, settings.model || PROVIDERS[pid].model);
    var lastErr = null;
    for (var i = 0; i < queue.length; i++) {
      try {
        return await callModel(pid, queue[i], system, user);
      } catch (e) {
        lastErr = e;
        var st = e.status || 0;
        if (!(st === 404 || st === 429 || st === 503 || st === 500 || st === 0)) throw e;
      }
    }
    throw lastErr || new Error("AI 응답을 받지 못했습니다");
  }

  function timeoutSignal(ms) {
    var ctl = new AbortController();
    var id = setTimeout(function () { ctl.abort(); }, ms);
    return { signal: ctl.signal, done: function () { clearTimeout(id); } };
  }

  async function readJson(res, raw, label) {
    var data = null;
    try { data = JSON.parse(raw); } catch (e) {}
    if (!res.ok) {
      var msg = data && data.error && (data.error.message || data.error) || ("HTTP " + res.status);
      var err = new Error(label + " 오류: " + String(msg).slice(0, 120));
      err.status = res.status;
      throw err;
    }
    if (!data) throw new Error(label + " 응답을 해석하지 못했습니다");
    return data;
  }

  async function callModel(pid, model, system, user) {
    var key = settings.key.trim();
    if (!key) throw new Error("API 키가 없습니다");
    var t = timeoutSignal(14000);
    try {
      if (pid === "gemini") {
        var url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) +
          ":generateContent?key=" + encodeURIComponent(key);
        var res = await fetch(url, {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: t.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: user }] }],
            generationConfig: { temperature: 0.95, topP: 0.9, maxOutputTokens: 320 }
          })
        });
        var data = await readJson(res, await res.text(), "Gemini");
        var cand = data.candidates && data.candidates[0];
        var parts = cand && cand.content && cand.content.parts;
        var text = parts ? parts.map(function (p) { return p.text || ""; }).join("") : "";
        if (!text) throw new Error("Gemini가 빈 응답을 보냈습니다");
        return text;
      }
      if (pid === "claude") {
        var res2 = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST", signal: t.signal,
          headers: {
            "content-type": "application/json",
            "x-api-key": key,
            "anthropic-version": "2023-06-01",
            "anthropic-dangerous-direct-browser-access": "true"
          },
          body: JSON.stringify({ model: model, max_tokens: 320, system: system, messages: [{ role: "user", content: user }] })
        });
        var d2 = await readJson(res2, await res2.text(), "Claude");
        var txt2 = (d2.content || []).map(function (x) { return x.text || ""; }).join("");
        if (!txt2) throw new Error("Claude가 빈 응답을 보냈습니다");
        return txt2;
      }
      var endpoint = pid === "chatgpt" ? "https://api.openai.com/v1/chat/completions"
        : pid === "groq" ? "https://api.groq.com/openai/v1/chat/completions"
        : "https://openrouter.ai/api/v1/chat/completions";
      var res3 = await fetch(endpoint, {
        method: "POST", signal: t.signal,
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key },
        body: JSON.stringify({
          model: model,
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          temperature: 0.95, max_tokens: 320
        })
      });
      var d3 = await readJson(res3, await res3.text(), PROVIDERS[pid].label);
      var txt3 = d3.choices && d3.choices[0] && d3.choices[0].message && d3.choices[0].message.content;
      if (!txt3) throw new Error(PROVIDERS[pid].label + "가 빈 응답을 보냈습니다");
      return txt3;
    } catch (e) {
      if (e && e.name === "AbortError") { var err = new Error("응답 시간 초과(14초)"); err.status = 0; throw err; }
      throw e;
    } finally { t.done(); }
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
      var line = c.say || c.persona;
      if (sm && sm.textContent !== line) sm.textContent = line;
      var bar = el.querySelector(".ebar i");
      var wpc = Math.round(c.energy) + "%";
      if (bar && bar.style.width !== wpc) bar.style.width = wpc;
    });
  }

  function renderLog(el, count) {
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
    $("weatherIcon").textContent = w.icon;
    $("weatherLabel").textContent = w.label;
    $("modeBadge").textContent = city.rules.mode === "city" ? "🏙️ 생존 경쟁 도시" : "🏝️ 자유 놀이 섬";
    $("sideMode").textContent = city.rules.mode === "city" ? "생존 경쟁" : "자유 놀이";
    $("weatherTip").textContent = w.tip;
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
    if (!$("sheetLog").hidden) renderLog($("logList"), 80);

    Array.prototype.forEach.call($("weatherChips").children, function (b) {
      b.classList.toggle("active", b.dataset.weather === city.weather);
    });
    $("ruleMischief").checked = !!(city.rules.theft || city.rules.arson);
    $("ruleCraft").checked = !!city.rules.crafting;
    $("popValue").textContent = city.citizens.length;
    $("popRange").value = city.citizens.length;
    Array.prototype.forEach.call(document.querySelectorAll(".mode-btn"), function (b) {
      b.classList.toggle("active", b.dataset.mode === city.rules.mode);
    });
    if (!$("sheetCitizen").hidden && selectedId) refreshCitizenSheet();
  }

  /* ══════════════════ 패널 만들기 ══════════════════ */
  function buildPanels() {
    var wc = $("weatherChips");
    wc.innerHTML = WEATHER_ORDER.map(function (id) {
      var w = WEATHERS[id];
      return '<button data-weather="' + id + '"><i>' + w.icon + '</i>' + w.label + '</button>';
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
    hint.innerHTML = '<span>' + label + "</span><button aria-label=\"취소\">✕</button>";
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
          var dock = $("dockPanel");
          dock.style.display = "none";
          return;
        }
        var dock2 = $("dockPanel");
        dock2.style.display = "";
        tab.classList.add("active");
        document.querySelector('.panel[data-panel="' + name + '"]').classList.add("active");
      });
    });

    /* 날씨 */
    $("weatherChips").addEventListener("click", function (e) {
      var b = e.target.closest("[data-weather]");
      if (!b) return;
      var r = setWeather(city, b.dataset.weather, cityRng);
      if (r.ok) {
        toast(r.tip);
        saveSoon();
        updateAll();
      }
    });
    $("weatherPill").addEventListener("click", function () {
      document.querySelector('.tab[data-tab="weather"]').click();
    });

    /* 물건 */
    $("itemChips").addEventListener("click", function (e) {
      var b = e.target.closest("[data-item]");
      if (!b) return;
      if (tool && tool.kind === "item" && tool.id === b.dataset.item && !tool.extra) setTool(null);
      else setTool({ kind: "item", id: b.dataset.item });
      syncToolButtons();
    });
    $("btnRandomDrop").addEventListener("click", function () {
      randomDrop();
    });
    $("btnCustomItem").addEventListener("click", function () {
      openSheet("sheetCustom");
    });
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
      if (b.dataset.build === "erase") {
        setTool(tool && tool.kind === "erase" ? null : { kind: "erase" });
      } else {
        setTool(tool && tool.kind === "build" && tool.id === b.dataset.build ? null : { kind: "build", id: b.dataset.build });
      }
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
    $("popRange").addEventListener("input", function () {
      $("popValue").textContent = this.value;
    });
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
    $("citizenRail").addEventListener("click", function (e) {
      var b = e.target.closest("[data-cit]");
      if (!b) return;
      var c = city.citizens.find(function (x) { return x.id === b.dataset.cit; });
      if (c) openCitizen(c);
    });
    $("sideCitizens").addEventListener("click", function (e) {
      var b = e.target.closest("[data-cit]");
      if (!b) return;
      var c = city.citizens.find(function (x) { return x.id === b.dataset.cit; });
      if (c) openCitizen(c);
    });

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
    $("modelSelect").addEventListener("change", function () {
      settings.model = this.value; saveSettings();
    });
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
    $("btnTestApi").addEventListener("click", async function () {
      if (!settings.key) { $("apiStatus").textContent = "키가 없어요"; return; }
      $("apiStatus").textContent = "테스트 중…";
      try {
        var txt = await callModel(settings.provider, settings.model, "너는 연결 테스트 도우미다.", "딱 한 단어로 '연결성공'이라고만 답해.");
        $("apiStatus").textContent = "✅ " + String(txt).slice(0, 40);
      } catch (e) {
        $("apiStatus").textContent = "❌ " + (e.message || "실패").slice(0, 60);
      }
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
      city = createCity({ seed: (Date.now() % 100000) });
      dispPos = {};
      city.citizens.forEach(function (c) { dispPos[c.id] = { x: c.gx, y: c.gy }; });
      selectedId = null;
      saveSoon();
      closeSheet("sheetSettings");
      toast("🏙️ 도시를 새로 만들었습니다");
      updateAll();
    });

    /* 줌 */
    $("btnZoomIn").addEventListener("click", function () {
      cam.zoom = clamp(cam.zoom * 1.25, cam.minZoom, cam.maxZoom);
    });
    $("btnZoomOut").addEventListener("click", function () {
      cam.zoom = clamp(cam.zoom / 1.25, cam.minZoom, cam.maxZoom);
    });
    $("btnCenter").addEventListener("click", function () {
      fitCamera(false);
      toast("🎯 시점을 초기화했어요");
    });

    /* 도구 힌트 닫기 */
    $("toolHint").addEventListener("click", function (e) {
      if (e.target.closest("button")) {
        setTool(null);
        syncToolButtons();
      }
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
        if (!structureAt(city, gx, gy)) free.push({ gx: gx, gy: gy });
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
        if (!structureAt(city, gx, gy)) free.push({ gx: gx, gy: gy });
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
    $("citGoal").textContent = c.goal;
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
      var word = v > 5 ? "친함" : (v < -5 ? "경계" : "무난");
      html += '<span class="rel ' + cls + '">' + o.emoji + " " + escapeHtml(o.name) + " · " + word + "</span>";
    });
    $("citRelations").innerHTML = html || '<span class="hint">아직 관계가 없어요</span>';
    $("citNow").textContent = (c.jailTicks > 0 ? "감옥에 갇혀 있어요 (" + c.jailTicks + "턴 남음)" :
      (c.thinking ? "🧠 실제 AI에게 판단을 묻는 중…" :
      (c.action && c.action !== "idle" ? ACTION_LABEL[c.action] || c.action : "쉬는 중"))) +
      (c.say ? " · “" + c.say + "”" : "");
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
  resize();
  updateAll();
  requestAnimationFrame(frame);
  tickLoop();

  /* 개발용 노출 (테스트/디버깅) */
  window.AICity = {
    getCity: function () { return city; },
    setWeather: function (w) { return setWeather(city, w, cityRng); },
    drop: function (kind, gx, gy, extra) { return dropItem(city, kind, gx, gy, extra); },
    build: function (kind, gx, gy) { return placeStructure(city, kind, gx, gy); },
    step: function (n) { for (var i = 0; i < (n || 1); i++) stepCity(city, cityRng); updateAll(); },
    reveal: function (m) { return applyRevelation(city, m, cityRng); },
    setMode: function (m) { city.rules.mode = m; updateAll(); },
    camera: cam,
    fit: fitCamera
  };
})();
