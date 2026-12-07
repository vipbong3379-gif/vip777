/* @@LOTTO_APP_START@@ */
/* ═══════════════════════════════════════════════════════════════
   🍀 AI 로또복권 번호 발급기 — 화면(app)
   모드 탭 · 1~45 번호판(고정수/제외수) · 무대 애니메이션 · 결과 · AI 해설
   · 발급 내역 · 데이터 통계 · 설정 시트
   ═══════════════════════════════════════════════════════════════ */
(function () {
  var C = window.LottoCore;
  if (!C) { console.error("LottoCore 를 찾지 못했습니다"); return; }

  var S = {
    mode: "multi",
    games: 1,
    padMode: "none",
    fixed: [],
    excluded: [],
    hz: 3,
    busy: false,
    last: null,
    lastItemId: null,
    toad: null,
    toadMode: "3d",
    toadSpeed: "slow",
    universe: null,
    universeMode: "3d",
    keys: C.loadKeys(),
    committee: C.loadCommittee(),
    demoCount: 3,
    picked: [],
    pickedMember: 0,
    committeeResult: null,
    anim: null,
    aiBusy: false
  };
  S.demoCount = S.committee.demoCount || 3;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  /* ── 토스트 ── */
  var toastTimer = null;
  function toast(msg) {
    var t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("show"); }, 2400);
  }

  function copyText(text) {
    var done = function () { toast("📋 복사했습니다"); };
    var fail = function () {
      try {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed"; ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        toast("📋 복사했습니다");
      } catch (e) { toast("복사가 막혔습니다. 길게 눌러 선택해 주세요."); }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fail);
    } else fail();
  }

  /* ── 공 그리기 ── */
  function ballHtml(n, size, opts) {
    var cls = "ball " + (size || "");
    var extra = "";
    if (opts && opts.count > 1) { cls += " common"; extra = ' data-c="' + opts.count + '"'; }
    return '<span class="' + cls + '"' + extra + ' style="background:' + C.ballColor(n) + ";color:" +
      C.ballTextColor(n) + '">' + n + "</span>";
  }
  function ballsHtml(nums, size) {
    return '<div class="balls">' + nums.map(function (n) { return ballHtml(n, size); }).join("") + "</div>";
  }
  function miniBallHtml(n) {
    return '<span class="mini-ball" style="background:' + C.ballColor(n) + ";color:" + C.ballTextColor(n) + '">' + n + "</span>";
  }

  /* ── 상단 · 모드 탭 ── */
  function buildModeTabs() {
    var nav = $("#modeTabs");
    nav.innerHTML = "";
    C.MODES.forEach(function (m) {
      var b = el("button", "mode-btn" + (S.mode === m.id ? " on" : ""));
      b.type = "button";
      b.setAttribute("data-mode", m.id);
      b.innerHTML = '<span class="m-emoji">' + m.emoji + '</span><span class="m-name">' + m.name +
        '</span><span class="m-tag">' + m.tag + "</span>";
      b.addEventListener("click", function () { switchMode(m.id); });
      nav.appendChild(b);
    });
  }

  function switchMode(id) {
    if (S.busy) { toast("발급 중입니다. 잠시만요!"); return; }
    stopAnim();
    if (S.toad && id !== "toad") S.toad.stop();
    S.mode = id;
    $$(".mode-btn").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-mode") === id); });
    var m = C.MODES.filter(function (x) { return x.id === id; })[0];
    $("#stageTitle").textContent = m.emoji + " " + m.name;
    $("#stageSub").textContent = m.tag;
    $("#hzRow").hidden = id !== "freq";
    $("#toadWrap").hidden = id !== "toad";
    $("#universeWrap").hidden = id !== "freq";
    $("#stageCanvas").style.display = (id === "toad" || id === "freq") ? "none" : "block";
    $("#committeeCard").hidden = !(id === "committee" && S.committeeResult);
    $("#resultCard").hidden = id === "committee";
    $("#aiCard").hidden = id === "committee";
    $("#bottomBar").classList.toggle("committee", id === "committee");
    $("#btnIssue").textContent = issueLabel();
    if (id === "committee") {
      var cst = C.committeeStatus(S.committee);
      $("#stageCounter").innerHTML = "위원 <b>" + cst.count + "</b>명 · " + (cst.demo ? "체험" : "AI");
      setCaption("🏛️ 위원들이 각자 6개를 뽑고, 두 명 이상 겹친 번호를 모읍니다. 키 1개 = 위원 1명입니다.");
      drawCommitteeIdle();
      resetStatus();
      return;
    }
    if (id === "toad") {
      ensureToad();
      $("#stageSub").textContent = S.toadMode === "2d" ? "2D 폴백 무대" : "3D 황금 연못 디오라마";
      setCaption("🐸 황금 연못 디오라마 — 두꺼비가 유리 통을 노려보고 있습니다. 번호 발급을 누르면 6개를 천천히 골라 배출합니다.");
      $("#stageCounter").innerHTML = "배출 <b>0</b> / 6";
    } else if (id === "freq") {
      var u = ensureUniverse();
      if (u) {
        u.resume();
        u.idle();
        u.setHz(S.hz);
        u.resize();
        $("#viewBadge2").textContent = S.universeMode === "3d" ? "🧊 3D 우주" : "🖼 2D · 크롬에서 열면 3D";
      }
      $("#stageSub").textContent = S.universeMode === "3d" ? "3D 우주 공명" : "2D 우주 폴백";
      setCaption(defaultCaption("freq"));
      var fc0 = $("#freqCaption");
      if (fc0) fc0.textContent = "🌌 45개 번호 행성이 궤도를 따라 뒤섞이는 중입니다";
      $("#stageCounter").innerHTML = "<b>" + hzLabel(S.hz) + "</b> 공명 대기";
    } else {
      setCaption(defaultCaption(id));
      $("#stageCounter").innerHTML = "후보 <b>45</b> → <b>6</b>";
      drawIdle();
    }
    if (S.universe) {
      if (id === "freq") S.universe.resume();
      else S.universe.pause();
    }
    if (id !== "freq") resetCounterForMode();
    resetStatus();
  }

  function hzLabel(hz) {
    var p = C.frequencyProfile(hz);
    return p ? p.label : (hz + "Hz");
  }
  function hzFamily(hz) {
    var p = C.frequencyProfile(hz);
    return p ? p.family : "공명";
  }
  /* 버튼의 data-hz → 상태 값 ("cosmic" 은 문자열 그대로, 나머지는 Hz 숫자) */
  function hzKey(b) {
    var v = b.getAttribute("data-hz");
    return v === C.COSMIC_HZ ? C.COSMIC_HZ : Number(v);
  }
  function hzShort(hz) {
    var p = C.frequencyProfile(hz);
    return p && p.cosmic ? "🌍🌌 은하×지구" : (p ? p.label : hz + "Hz");
  }

  function defaultCaption(id) {
    if (id === "multi") return "🌌 45개 후보가 1차 통계 → 2차 재통계 → 다중우주 수렴을 거치며 6자리로 줄어듭니다.";
    if (id === "freq") return "🌌 45개 번호 행성이 궤도를 따라 계속 뒤섞이며 유영합니다. 3Hz · 6Hz · 9Hz · 369Hz · 639Hz · 963Hz 중 하나를 고르면 그 파동이 은하 수소선(1,420.4MHz)과 지구 슈만 공명(7.83Hz) 위에 겹쳐 3중 간섭을 만들고, 가장 크게 울린 6개가 카메라 앞에 정렬합니다. 🌍🌌 은하×지구는 두 바탕 파동만으로 순수 공명을 측정합니다.";
    if (id === "anomaly") return "🌪️ 역대 1,253회에서 가장 희귀한 특징을 모아 '통계상 제일 안 나올' 조합을 역추적합니다.";
    return "🐸 황금 두꺼비가 공을 삼키고 💩와 함께 하나씩 배출합니다.";
  }
  function resetCounterForMode() {
    if (S.mode === "multi") $("#stageCounter").innerHTML = "후보 <b>45</b> → <b>6</b>";
    if (S.mode === "anomaly") $("#stageCounter").innerHTML = "역대 <b>" + C.defaultStats().N.toLocaleString() + "</b>회 역추적";
    if (S.mode === "freq") $("#stageCounter").innerHTML = "<b>" + hzLabel(S.hz) + "</b> " + hzFamily(S.hz) + " 공명 대기";
    if (S.mode === "committee") {
      var st = C.committeeStatus(S.committee);
      $("#stageCounter").innerHTML = "위원 <b>" + st.count + "</b>명 · " + (st.demo ? "체험" : "AI");
    }
  }
  function setCaption(text) { $("#stageCaption").textContent = text; }

  /* ── 번호판 ── */
  function buildPad() {
    var pad = $("#pad");
    pad.innerHTML = "";
    for (var n = 1; n <= 45; n++) {
      var b = el("button");
      b.type = "button";
      b.textContent = n;
      b.setAttribute("data-n", n);
      b.addEventListener("click", function (ev) { onPadTap(Number(ev.currentTarget.getAttribute("data-n"))); });
      pad.appendChild(b);
    }
    renderPad();
  }

  function onPadTap(n) {
    if (S.padMode === "none") { S.padMode = "fixed"; syncPadTools(); toast("🔒 고정수 모드 — 번호를 누르면 고정됩니다"); }
    var isFixed = S.fixed.indexOf(n) >= 0;
    var isEx = S.excluded.indexOf(n) >= 0;
    if (S.padMode === "fixed") {
      if (isFixed) { S.fixed = S.fixed.filter(function (x) { return x !== n; }); }
      else {
        if (S.fixed.length >= C.MAX_FIXED) { toast("고정수는 최대 " + C.MAX_FIXED + "개입니다"); return; }
        S.excluded = S.excluded.filter(function (x) { return x !== n; });
        S.fixed.push(n);
      }
    } else if (S.padMode === "exclude") {
      if (isEx) { S.excluded = S.excluded.filter(function (x) { return x !== n; }); }
      else {
        if (isFixed) { S.fixed = S.fixed.filter(function (x) { return x !== n; }); }
        if (S.excluded.length >= C.MAX_EXCLUDE) { toast("제외수는 최대 " + C.MAX_EXCLUDE + "개입니다"); return; }
        S.excluded.push(n);
      }
    }
    S.fixed.sort(function (a, b) { return a - b; });
    S.excluded.sort(function (a, b) { return a - b; });
    renderPad();
    var btn = $('#pad button[data-n="' + n + '"]');
    if (btn) { btn.classList.remove("hit"); void btn.offsetWidth; btn.classList.add("hit"); }
  }

  function renderPad() {
    $$('#pad button').forEach(function (b) {
      var n = Number(b.getAttribute("data-n"));
      b.classList.toggle("fixed", S.fixed.indexOf(n) >= 0);
      b.classList.toggle("excluded", S.excluded.indexOf(n) >= 0);
    });
    var fc = $("#fixedChip"), ec = $("#excludedChip");
    if (S.fixed.length) {
      fc.className = "chip";
      fc.innerHTML = "🔒 고정 " + S.fixed.map(function (n) { return '<b style="color:#ffe7ab">' + n + "</b>"; }).join("·");
    } else { fc.className = "chip empty"; fc.textContent = "🔒 고정수 없음"; }
    if (S.excluded.length) {
      ec.className = "chip";
      ec.innerHTML = "🚫 제외 " + S.excluded.map(function (n) { return '<b style="color:#ffb3b3">' + n + "</b>"; }).join("·");
    } else { ec.className = "chip empty"; ec.textContent = "🚫 제외수 없음"; }
  }

  function syncPadTools() {
    $$("#padTools [data-padmode]").forEach(function (b) {
      b.classList.toggle("on", b.getAttribute("data-padmode") === S.padMode);
    });
  }

  /* ── 게임 수 ── */
  function buildGames() {
    var box = $("#gameCount");
    box.innerHTML = "";
    for (var g = 1; g <= 5; g++) {
      (function (g) {
        var b = el("button", g === S.games ? "on" : "");
        b.type = "button";
        b.textContent = g;
        b.addEventListener("click", function () {
          S.games = g;
          $$("#gameCount button").forEach(function (x) { x.classList.toggle("on", x === b); });
        });
        box.appendChild(b);
      })(g);
    }
  }

  /* ── 캔버스 ── */
  function canvasEnv(canvas) {
    var cssW = canvas.clientWidth || 360;
    var cssH = Math.round(cssW / 1.5);
    var dpr = Math.min(window.devicePixelRatio || 1, 2.2);
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, W: cssW, H: cssH };
  }

  function gridPos(i, W, H) {
    var col = i % 9, row = Math.floor(i / 9);
    var padX = 10, padY = 14;
    var cw = (W - padX * 2) / 9, ch = (H - padY * 2) / 5;
    return { x: padX + cw * (col + 0.5), y: padY + ch * (row + 0.5), cw: cw, ch: ch };
  }

  function drawStars(ctx, W, H, time) {
    ctx.save();
    for (var s = 0; s < 34; s++) {
      var sx = ((s * 137.5) % 100) / 100 * W;
      var sy = ((s * 71.3) % 100) / 100 * H;
      var a = 0.08 + 0.22 * Math.abs(Math.sin(time * 0.9 + s * 1.7));
      ctx.globalAlpha = a;
      ctx.fillStyle = s % 7 === 0 ? "#ffd66b" : "#a9f7cf";
      ctx.beginPath(); ctx.arc(sx, sy, s % 5 === 0 ? 1.4 : 0.8, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  /* 평행우주 차원 포탈 — 다중통계 무대의 배경 성운과 회전 고리 */
  function drawPortal(ctx, W, H, time, strength) {
    var cx = W / 2, cy = H / 2;
    ctx.save();
    var blobs = [[0.3, 0.3, "rgba(110,231,168,0.10)"], [0.72, 0.24, "rgba(255,214,107,0.08)"], [0.55, 0.78, "rgba(80,140,255,0.09)"]];
    for (var b = 0; b < blobs.length; b++) {
      var bx = blobs[b][0] * W, by = blobs[b][1] * H;
      var rg = ctx.createRadialGradient(bx, by, 2, bx, by, W * 0.45);
      rg.addColorStop(0, blobs[b][2]);
      rg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = rg;
      ctx.beginPath(); ctx.arc(bx, by, W * 0.45, 0, Math.PI * 2); ctx.fill();
    }
    ctx.translate(cx, cy);
    ctx.rotate(time * 0.08);
    for (var r = 0; r < 3; r++) {
      ctx.strokeStyle = "rgba(255,214,107," + (0.05 + r * 0.02 + (strength || 0) * 0.05) + ")";
      ctx.lineWidth = 1;
      ctx.setLineDash(r === 1 ? [6, 8] : [2, 6]);
      ctx.beginPath();
      ctx.ellipse(0, 0, W * (0.30 + r * 0.13), H * (0.26 + r * 0.12), r * 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  function drawBallDot(ctx, x, y, r, n, opts) {
    opts = opts || {};
    var alpha = opts.alpha == null ? 1 : opts.alpha;
    r = Math.max(0.5, r || 0);
    ctx.save();
    ctx.globalAlpha = alpha;
    if (opts.glow) {
      ctx.shadowColor = opts.glowColor || "rgba(255,214,107,0.9)";
      ctx.shadowBlur = opts.glow;
    }
    var g = ctx.createRadialGradient(x - r * 0.34, y - r * 0.38, r * 0.12, x, y, r);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.3, opts.color || C.ballColor(n));
    g.addColorStop(1, opts.dim ? "rgba(20,40,30,0.9)" : "rgba(0,0,0,0.45)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = opts.dim ? "rgba(200,220,210,0.5)" : (n <= 10 || n >= 41 ? "#2a1f00" : "#ffffff");
    ctx.font = "800 " + Math.max(8, Math.round(r * 0.95)) + "px -apple-system, 'Noto Sans KR', sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(String(n), x, y + 0.5);
    if (opts.lock) {
      ctx.font = Math.round(r * 0.8) + "px sans-serif";
      ctx.fillText("🔒", x + r * 0.8, y - r * 0.85);
    }
    if (opts.ban) {
      ctx.strokeStyle = "rgba(255,110,110,0.9)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x - r * 0.7, y + r * 0.7); ctx.lineTo(x + r * 0.7, y - r * 0.7);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ── 대기 화면 ── */
  function drawIdle() {
    if (S.mode === "toad" || S.mode === "freq" || S.mode === "committee") return;
    if (S.anim) { cancelAnimationFrame(S.anim); S.anim = null; }
    var canvas = $("#stageCanvas");
    var env = canvasEnv(canvas);
    var ctx = env.ctx, W = env.W, H = env.H;
    var start = performance.now();
    function frame(now) {
      var t = (now - start) / 1000;
      ctx.clearRect(0, 0, W, H);
      drawStars(ctx, W, H, t);
      for (var i = 0; i < 45; i++) {
        var p = gridPos(i, W, H);
        var n = i + 1;
        var locked = S.fixed.indexOf(n) >= 0;
        var banned = S.excluded.indexOf(n) >= 0;
        var pulse = 0.55 + 0.35 * Math.sin(t * 2 + i * 0.35);
        drawBallDot(ctx, p.x, p.y, Math.min(p.cw, p.ch) * 0.40, n, {
          alpha: banned ? 0.25 : 0.42 + 0.26 * pulse,
          dim: banned,
          lock: locked,
          ban: banned
        });
      }
      S.anim = requestAnimationFrame(frame);
    }
    S.anim = requestAnimationFrame(frame);
  }

  function stopAnim() { if (S.anim) { cancelAnimationFrame(S.anim); S.anim = null; } }

  /* ── 오버레이 ── */
  function overlayHtml(modeId) {
    var st = $("#ovStage"), un = $("#ovUniverse"), bars = $("#ovBars");
    bars.hidden = modeId !== "multi";
    if (modeId === "multi") {
      st.textContent = "1차 통계 필터";
      un.textContent = "우주 480";
      $("#ovBar1").style.width = "100%";
      $("#ovBar2").style.width = "13%";
    } else if (modeId === "freq") {
      st.textContent = S.modeLabelHz();
      un.textContent = "공명 측정";
    } else if (modeId === "anomaly") {
      st.textContent = "최저 확률 역추적";
      un.textContent = "이변 탐색";
    } else if (modeId === "committee") {
      st.textContent = "위원회 소집";
      un.textContent = C.committeeStatus(S.committee).count + "인";
    } else {
      st.textContent = "3D 추첨";
      un.textContent = "";
    }
  }

  function resetStatus() {
    var st = $("#ovStage"), un = $("#ovUniverse");
    $("#ovBars").hidden = true;
    if (S.mode === "multi") { st.textContent = "대기 · 45개 후보"; un.textContent = ""; }
    else if (S.mode === "freq") { st.textContent = hzLabel(S.hz) + " 대기"; un.textContent = ""; }
    else if (S.mode === "anomaly") { st.textContent = "탐색 대기"; un.textContent = ""; }
    else if (S.mode === "committee") { st.textContent = "위원회 대기"; un.textContent = C.committeeStatus(S.committee).text; }
    else { st.textContent = "3D 추첨"; un.textContent = ""; }
  }

  /* S.modeLabelHz 는 freq 전용 짧은 라벨 */
  S.modeLabelHz = function () { return hzLabel(S.hz) + " " + hzFamily(S.hz); };

  /* ── ① 다중통계 애니메이션 ── */
  function animateMulti(result, done) {
    stopAnim();
    var canvas = $("#stageCanvas"), env = canvasEnv(canvas), ctx = env.ctx, W = env.W, H = env.H;
    overlayHtml("multi");
    var stages = result.stages;
    var shown = {};
    var all = [];
    for (var i = 0; i < 45; i++) all.push(i + 1);
    var excluded = {};
    (result.excluded || []).forEach(function (n) { excluded[n] = 1; });
    var fixedSet = {};
    (result.fixed || []).forEach(function (n) { fixedSet[n] = 1; });

    var stageIdx = -1;
    var stageT = 0;
    var stageDur = 0.52;
    var phase = "intro";
    var introT = 0;
    var finalAnnounced = false;
    var cutFade = {};
    var start = performance.now();
    var last = start;

    function setStage(i) {
      stageIdx = i;
      stageT = 0;
      if (i < 0) return;
      var st = stages[i];
      $("#ovStage").textContent = st.title;
      if (st.kind === "universe") $("#ovUniverse").textContent = "우주 " + (st.id === "s3" ? "480" : "1,200");
      else if (st.kind === "final") $("#ovUniverse").textContent = "최종 6";
      else $("#ovUniverse").textContent = "후보 " + st.from;
      $("#stageCounter").innerHTML = "후보 <b>" + st.from + "</b> → <b>" + st.to + "</b>";
      st.cut.forEach(function (n) { cutFade[n] = 0; });
      $("#ovBar1").style.width = Math.round((st.from / 45) * 100) + "%";
      $("#ovBar2").style.width = Math.round((st.to / 45) * 100) + "%";
    }

    function frame(now) {
      var dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      var t = Math.max(0, (now - start) / 1000);
      ctx.clearRect(0, 0, W, H);
      drawStars(ctx, W, H, t);
      drawPortal(ctx, W, H, t, phase === "final" ? 1 : 0);

      /* 단계 진행 */
      if (phase === "intro") {
        introT += dt;
        if (introT > 0.35) { phase = "stage"; setStage(0); }
      } else if (phase === "stage") {
        stageT += dt;
        if (stageT > stageDur) {
          if (stageIdx + 1 < stages.length) setStage(stageIdx + 1);
          else phase = "final";
        }
      }
      var st = stageIdx >= 0 ? stages[stageIdx] : null;
      var kept = st ? st.kept : all;
      var dimAll = phase === "intro";

      for (var i = 0; i < 45; i++) {
        var n = i + 1;
        var p = gridPos(i, W, H);
        var r = Math.min(p.cw, p.ch) * 0.40;
        var isCut = st && st.cut.indexOf(n) >= 0;
        var isKept = st && st.kept.indexOf(n) >= 0;
        var alpha = 1;
        var glow = 0;
        if (excluded[n]) { alpha = 0.12; }
        else if (dimAll) { alpha = 0.5; }
        else if (isCut) {
          cutFade[n] = Math.min(1, (cutFade[n] || 0) + dt * 2.6);
          alpha = Math.max(0.06, 1 - cutFade[n]);
          if (cutFade[n] < 0.6) glow = 16;
        } else if (isKept) {
          alpha = 1;
          glow = st && st.kind === "final" ? 18 : (stageIdx >= 2 ? 8 : 0);
          if (stageIdx === stages.length - 1) r *= 1.0 + 0.12 * Math.sin(t * 6 + i);
        } else if (!st) { alpha = 0.5; }
        else { alpha = 0.18; }
        drawBallDot(ctx, p.x, p.y, r, n, {
          alpha: alpha, dim: isCut || excluded[n],
          lock: fixedSet[n], ban: excluded[n],
          glow: glow, glowColor: "rgba(110,231,168,0.85)"
        });
      }

      if (phase === "final" && !finalAnnounced) {
        finalAnnounced = true;
        setCaption("🌌 다중우주가 수렴했습니다 — " + result.numbers.join(", "));
        if (done) { done(); done = null; }
      }

      /* 최종 6개 별자리 선 — 평행우주가 하나로 이어진다 */
      if (phase === "final") {
        ctx.save();
        ctx.strokeStyle = "rgba(255,214,107," + (0.28 + 0.18 * Math.sin(t * 4)) + ")";
        ctx.lineWidth = 1.2;
        ctx.shadowColor = "rgba(255,214,107,0.7)";
        ctx.shadowBlur = 8;
        var fpts = result.numbers.map(function (n) { return gridPos(n - 1, W, H); });
        for (var fi = 0; fi < fpts.length; fi++) {
          for (var fj = fi + 1; fj < fpts.length; fj++) {
            ctx.beginPath();
            ctx.moveTo(fpts[fi].x, fpts[fi].y);
            ctx.lineTo(fpts[fj].x, fpts[fj].y);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
      S.anim = requestAnimationFrame(frame);
    }
    S.anim = requestAnimationFrame(frame);
  }

  /* ── ② 주파수 애니메이션 — 3D 우주 무대 ── */
  function animateFrequency(result, done) {
    stopAnim();
    var u = ensureUniverse();
    if (!u) { if (done) done(); return; }
    overlayHtml("freq");
    $$("[data-hz]").forEach(function (b) {
      b.classList.toggle("on", hzKey(b) === result.hz);
    });
    $("#stageCounter").innerHTML = "<b>" + result.hzLabel + "</b> 파동 주입";
    $("#ovStage").textContent = result.hzLabel + " " + result.hzFamily + " 파동";
    $("#ovUniverse").textContent = result.cosmic ? "은하×지구 간섭" : "공명 측정";
    $("#hzNote").textContent = result.hzLabel + " 파동 발사";
    setCaption(result.cosmic
      ? "🌍🌌 은하 1,420.4MHz 과 지구 7.83Hz 가 정면으로 마주쳐 보강 간섭이 커지는 지점을 찾는 중…"
      : "🌌 " + result.hzLabel + " 파동이 은하·지구 바탕 위로 퍼지고 있습니다…");
    u.setHz(result.hz);
    u.play(result, function () {
      setCaption(result.cosmic
        ? "🌍🌌 은하×지구 순수 공명 — " + result.numbers.join(", ")
        : "〰️ " + result.hzLabel + " " + result.hzFamily + " 공명 — " + result.numbers.join(", "));
      $("#stageCounter").innerHTML = "<b>" + result.hzLabel + "</b> → " + result.numbers.join(" · ");
      $("#ovStage").textContent = result.hzLabel + " 공명 완료";
      $("#ovUniverse").textContent = "공명 완료";
      $("#hzNote").textContent = result.hzLabel + " 공명 완료";
      var fc2 = $("#freqCaption");
      if (fc2) fc2.textContent = "〰️ " + result.hzLabel + " " + result.hzFamily + " — " + result.numbers.join(" · ");
      if (done) done();
    });
  }

  /* ── ③ 이변번호 애니메이션 ── */
  function animateAnomaly(result, done) {
    stopAnim();
    var canvas = $("#stageCanvas"), env = canvasEnv(canvas), ctx = env.ctx, W = env.W, H = env.H;
    overlayHtml("anomaly");
    var start = performance.now();
    var phase = "scan";
    var t0 = 0;
    var last = start;
    var doneCalled = false;

    function frame(now) {
      var dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      var t = Math.max(0, (now - start) / 1000);
      ctx.clearRect(0, 0, W, H);
      drawStars(ctx, W, H, t);
      var cx = W / 2, cy = H / 2 - 6;

      if (phase === "scan") {
        t0 += dt;
        if (t0 > 1.5) { phase = "reveal"; }
      }
      var p = phase === "scan" ? Math.min(1, t0 / 1.5) : 1;

      /* 방사형 눈금 */
      ctx.save();
      ctx.translate(cx, cy);
      for (var k = 0; k < 30; k++) {
        var a = (k / 30) * Math.PI * 2;
        ctx.strokeStyle = "rgba(255,120,120," + (0.08 + (phase === "scan" && k % 6 === 0 ? 0.15 : 0)) + ")";
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 52, Math.sin(a) * 52);
        ctx.lineTo(Math.cos(a) * 66, Math.sin(a) * 66);
        ctx.stroke();
      }
      /* 스캔 부채꼴 */
      if (phase === "scan") {
        var ang = -Math.PI / 2 + t0 * 6.3;
        var grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 78);
        grad.addColorStop(0, "rgba(255,140,140,0.0)");
        grad.addColorStop(1, "rgba(255,120,120,0.28)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, 78, ang - 0.55, ang);
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();

      /* 확률 링 */
      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.lineWidth = 7;
      ctx.beginPath(); ctx.arc(cx, cy, 78, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(255,120,120,0.75)";
      ctx.beginPath(); ctx.arc(cx, cy, 78, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
      ctx.stroke();
      ctx.restore();

      /* 확률 숫자 */
      ctx.save();
      ctx.textAlign = "center";
      ctx.fillStyle = phase === "reveal" ? "#ff9f9f" : "rgba(255,180,180,0.8)";
      ctx.font = "800 26px -apple-system, 'Noto Sans KR', sans-serif";
      var pr = "상위 " + (result.topPercent || 0.1) + "%";
      ctx.fillText(phase === "reveal" ? pr : "탐색 " + Math.round(p * 100) + "%", cx, cy + 8);
      ctx.fillStyle = "rgba(200,225,210,0.75)";
      ctx.font = "600 9.5px -apple-system, 'Noto Sans KR', sans-serif";
      ctx.fillText(phase === "reveal" ? "탐색한 조합 중 희귀도 순위" : "역대 1,253회 대조", cx, cy + 25);
      ctx.restore();

      /* 6개 번호를 고리 주변에 */
      if (phase === "reveal") {
        var nums = result.numbers;
        for (var i = 0; i < nums.length; i++) {
          var ang2 = -Math.PI / 2 + (i / nums.length) * Math.PI * 2;
          var rx = cx + Math.cos(ang2) * 118;
          var ry = cy + Math.sin(ang2) * 86;
          var scaleIn = Math.min(1, Math.max(0, (t - 1.5) * 3 - i * 0.12));
          if (scaleIn <= 0) continue;
          drawBallDot(ctx, rx, ry, 15 * scaleIn, nums[i], {
            glow: 14 * scaleIn, glowColor: "rgba(255,150,150,0.8)"
          });
        }
        if (t > 2.0 && !doneCalled) {
          doneCalled = true;
          setCaption("🌪️ 이변 조합 — " + nums.join(", "));
          $("#stageCounter").innerHTML = "희귀도 <b>" + pr + "</b>";
          $("#ovStage").textContent = "이변 조합 발견";
          $("#ovUniverse").textContent = "발견";
          if (done) { done(); done = null; }
        }
      } else {
        $("#stageCounter").innerHTML = "탐색 <b>" + Math.round(p * 100) + "%</b>";
        setCaption("🌪️ 26,000개 조합을 역대 통계와 대조하며 가장 희귀한 쪽으로 가는 중…");
      }
      S.anim = requestAnimationFrame(frame);
    }
    S.anim = requestAnimationFrame(frame);
  }

  /* ── 우주 주파수 무대 ── */
  function ensureUniverse() {
    if (S.universe) return S.universe;
    if (!window.LottoUniverse) return null;
    var canvas = $("#freqCanvas");
    try {
      S.universe = window.LottoUniverse.create(canvas, {
        onEvent: function (ev) {
          if (ev.type === "resonate") {
            var p = C.frequencyProfile(ev.hz);
            $("#ovStage").textContent = p.label + " 공명 감지";
            $("#ovUniverse").textContent = "6개 정렬";
            setCaption("✨ " + p.label + "에 공명한 6개가 카메라 앞으로 웅장하게 정렬합니다…");
            var fc = $("#freqCaption"); if (fc) fc.textContent = "✨ " + p.label + " — 공명한 6개가 정렬합니다";
          }
        }
      });
      S.universeMode = S.universe.mode;
      var b = $("#viewBadge2");
      b.textContent = S.universeMode === "3d" ? "🧊 3D 우주" : "🖼 2D · 크롬에서 열면 3D";
      b.classList.toggle("fallback", S.universeMode !== "3d");
      b.title = S.universeMode === "3d" ? "3D 우주 무대 · 손가락으로 돌리고 두 손가락으로 줌"
        : "2D 폴백 — 이 브라우저는 WebGL 이 막혀 있습니다. 크롬에서 열면 3D로 보입니다.";
    } catch (e) {
      S.universe = null;
      $("#freqCaption").textContent = "무대를 만들지 못했습니다: " + (e && e.message ? e.message : e);
    }
    return S.universe;
  }

  /* ═══════════════ 🏛️ AI 위원회 (v3) ═══════════════ */

  function issueLabel() { return S.mode === "committee" ? "🗳️ 위원회 소집" : "🎰 번호 발급"; }

  function committeeMembersNow() {
    return C.committeeMembers(S.committee, { demoCount: S.demoCount });
  }

  function sameSet(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    var x = a.slice().sort(function (p, q) { return p - q; });
    var y = b.slice().sort(function (p, q) { return p - q; });
    for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  }

  function committeeSeat(i, n, W, H) {
    var cx = W / 2, cy = H / 2 + 10;
    if (n === 1) return { x: cx, y: cy - 16, ang: 0 };
    var ang = -Math.PI / 2 + (i / n) * Math.PI * 2;
    return { x: cx + Math.cos(ang) * Math.min(W * 0.35, 150), y: cy + Math.sin(ang) * Math.min(H * 0.29, 74), ang: ang };
  }

  function drawSeat(ctx, x, y, member, alpha, pulse, r) {
    r = r || 21;
    ctx.save();
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    var g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, 2, x, y, r);
    g.addColorStop(0, "rgba(255,255,255,0.92)");
    g.addColorStop(0.45, member.providerColor || "#6ee7a8");
    g.addColorStop(1, "rgba(8,22,15,0.92)");
    ctx.fillStyle = g;
    ctx.shadowColor = member.providerColor || "#6ee7a8";
    ctx.shadowBlur = 10 + (pulse || 0) * 10;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.font = Math.round(r * 0.9) + "px -apple-system, 'Noto Sans KR', sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(member.emoji || "🗳️", x, y + 1);
    ctx.fillStyle = "rgba(6,18,12,0.85)";
    ctx.beginPath(); ctx.arc(x + r * 0.72, y - r * 0.72, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#ffe7ab";
    ctx.font = "800 9px -apple-system, sans-serif";
    ctx.fillText(String(member.index), x + r * 0.72, y - r * 0.72 + 0.5);
    ctx.restore();
  }

  function drawCommitteeIdle() {
    if (S.mode !== "committee") return;
    stopAnim();
    var canvas = $("#stageCanvas");
    var env = canvasEnv(canvas), ctx = env.ctx, W = env.W, H = env.H;
    var members = committeeMembersNow();
    var start = performance.now();
    function frame(now) {
      var t = (now - start) / 1000;
      ctx.clearRect(0, 0, W, H);
      drawStars(ctx, W, H, t);
      var cx = W / 2, cy = H / 2 + 10;
      ctx.save();
      ctx.strokeStyle = "rgba(255,214,107,0.34)";
      ctx.lineWidth = 2;
      ctx.fillStyle = "rgba(255,214,107,0.05)";
      ctx.beginPath(); ctx.ellipse(cx, cy, W * 0.39, H * 0.32, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = "rgba(110,231,168,0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(cx, cy, W * 0.30, H * 0.24, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      for (var i = 0; i < members.length; i++) {
        var p = committeeSeat(i, members.length, W, H);
        var pulse = 0.5 + 0.5 * Math.sin(t * 2.4 + i * 0.8);
        drawSeat(ctx, p.x, p.y, members[i], 0.55 + 0.35 * pulse, pulse, 20);
        ctx.save();
        ctx.globalAlpha = 0.75;
        ctx.fillStyle = "#cfe9d8";
        ctx.font = "600 9px -apple-system, 'Noto Sans KR', sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(members[i].name, p.x, p.y + 33);
        ctx.restore();
      }
      ctx.save();
      ctx.textAlign = "center";
      ctx.fillStyle = "#ffe7ab";
      ctx.font = "800 17px -apple-system, 'Noto Sans KR', sans-serif";
      ctx.fillText(members.length + "인 위원회", cx, cy - 4);
      ctx.fillStyle = "rgba(190,220,203,0.8)";
      ctx.font = "600 10px -apple-system, 'Noto Sans KR', sans-serif";
      ctx.fillText("각자 6개 · 공통 번호 집계", cx, cy + 14);
      ctx.restore();
      S.anim = requestAnimationFrame(frame);
    }
    S.anim = requestAnimationFrame(frame);
  }

  function animateCommittee(result, done) {
    stopAnim();
    var canvas = $("#stageCanvas");
    var env = canvasEnv(canvas), ctx = env.ctx, W = env.W, H = env.H;
    overlayHtml("committee");
    var members = result.members;
    var common = result.common;
    var per = 0.40;
    var revealAt = members.length * per + 0.55;
    var start = performance.now();
    var last = start;
    var finished = false;
    function frame(now) {
      last = now;
      var t = Math.max(0, (now - start) / 1000);
      ctx.clearRect(0, 0, W, H);
      drawStars(ctx, W, H, t);
      var cx = W / 2, cy = H / 2 + 10;
      ctx.save();
      ctx.strokeStyle = "rgba(255,214,107,0.4)";
      ctx.lineWidth = 2;
      ctx.fillStyle = "rgba(255,214,107,0.06)";
      ctx.beginPath(); ctx.ellipse(cx, cy, W * 0.39, H * 0.32, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
      for (var i = 0; i < members.length; i++) {
        var p = committeeSeat(i, members.length, W, H);
        var on = t >= i * per;
        var pulse = on ? 0.6 + 0.4 * Math.sin(t * 7 + i) : 0.15;
        drawSeat(ctx, p.x, p.y, members[i], on ? 1 : 0.28, pulse, on ? 22 : 18);
        if (on) {
          var grow = Math.min(1, (t - i * per) * 3);
          for (var k = 0; k < 6; k++) {
            var a2 = -Math.PI / 2 + (k / 6) * Math.PI * 2;
            var rr = 30 + (1 - grow) * 16;
            ctx.save();
            ctx.globalAlpha = 0.85 * grow;
            ctx.fillStyle = C.ballColor(members[i].numbers[k]);
            ctx.beginPath(); ctx.arc(p.x + Math.cos(a2) * rr, p.y + Math.sin(a2) * rr, 4.2, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
          }
        }
      }
      ctx.save();
      ctx.textAlign = "center";
      if (t < revealAt) {
        var step = Math.min(members.length, Math.floor(t / per) + 1);
        ctx.fillStyle = "#ffe7ab";
        ctx.font = "800 16px -apple-system, 'Noto Sans KR', sans-serif";
        ctx.fillText("🗳️ 집계 " + step + "/" + members.length, cx, cy - 2);
        ctx.fillStyle = "rgba(190,220,203,0.8)";
        ctx.font = "600 10px -apple-system, 'Noto Sans KR', sans-serif";
        ctx.fillText("위원마다 6개 · 1,253회 통계 대조", cx, cy + 16);
      } else {
        ctx.fillStyle = "#ffe7ab";
        ctx.font = "800 16px -apple-system, 'Noto Sans KR', sans-serif";
        ctx.fillText("공통 번호 " + common.dupes.length + "개", cx, cy - 2);
        ctx.fillStyle = "rgba(190,220,203,0.85)";
        ctx.font = "600 10px -apple-system, 'Noto Sans KR', sans-serif";
        ctx.fillText(members.length + "인 위원회 · 2명 이상 겹침", cx, cy + 16);
        if (!finished) {
          finished = true;
          setCaption("🏛️ " + result.note + " — 공통 번호 " + common.dupes.length + "개를 모았습니다.");
          $("#stageCounter").innerHTML = "위원 <b>" + members.length + "</b>명 · 공통 <b>" + common.dupes.length + "</b>개";
          $("#ovStage").textContent = "위원회 집계 완료";
          $("#ovUniverse").textContent = "공통 " + common.dupes.length + "개";
          if (done) { done(); done = null; }
        }
      }
      ctx.restore();
      S.anim = requestAnimationFrame(frame);
    }
    S.anim = requestAnimationFrame(frame);
  }

  function committeeRowHtml(m, common) {
    var picked = S.pickedMember === m.index || (S.picked.length === 6 && sameSet(S.picked, m.numbers));
    var ai = m.demo ? "체험 · 내장 엔진" : (m.ai ? m.providerLabel + " · " + m.model : m.providerLabel + " · 내장 대체");
    var nums = m.numbers.map(function (n) {
      var cnt = (common.counts && common.counts[n]) || 0;
      var on = S.picked.indexOf(n) >= 0;
      return '<button type="button" class="cm-ball' + (cnt >= 2 ? " common" : "") + (on ? " picked" : "") +
        '" data-num="' + n + '" data-c="' + cnt + '" aria-pressed="' + on + '" aria-label="' + n + "번" +
        (cnt >= 2 ? ", 공통 " + cnt + "명" : "") + '" style="background:' + C.ballColor(n) + ";color:" + C.ballTextColor(n) + '">' + C.pad2(n) +
        (cnt >= 2 ? "<i>×" + cnt + "</i>" : "") + "</button>";
    }).join("");
    return '<div class="cm-row' + (picked ? " chosen" : "") + '" data-member="' + m.index + '">' +
      '<div class="cm-top">' +
      '<span class="cm-no">' + m.index + "</span>" +
      '<span class="cm-persp">' + m.emoji + " " + escapeHtml(m.name) + "</span>" +
      '<span class="cm-ai"><i style="background:' + m.providerColor + '"></i>' + escapeHtml(ai) + "</span>" +
      '<button type="button" class="cm-check' + (picked ? " on" : "") + '" data-pickmember="' + m.index + '">' +
      (picked ? "✓ 골랐음" : "이 조합 체크") + "</button></div>" +
      '<div class="cm-balls">' + nums + "</div>" +
      '<div class="cm-reason">' + (m.reason ? "“" + escapeHtml(m.reason) + "”" : "") +
      (m.note ? '<span class="cm-note">' + escapeHtml(m.note) + "</span>" : "") + "</div></div>";
  }

  function bindCommitteeTable() {
    $$("#committeeTable .cm-ball").forEach(function (b) {
      b.addEventListener("click", function () { togglePickedNumber(Number(b.getAttribute("data-num"))); });
    });
    $$("#committeeTable [data-pickmember]").forEach(function (b) {
      b.addEventListener("click", function () {
        var idx = Number(b.getAttribute("data-pickmember"));
        var m = (S.committeeResult.members || []).filter(function (x) { return x.index === idx; })[0];
        if (m) pickMemberCombo(m);
      });
    });
  }

  function rerenderCommitteeSelection() {
    var res = S.committeeResult;
    if (!res) return;
    $("#committeeTable").innerHTML = res.members.map(function (m) { return committeeRowHtml(m, res.common); }).join("");
    bindCommitteeTable();
    renderPicked();
    renderCommitteeCommon(res);
  }

  function togglePickedNumber(n) {
    var i = S.picked.indexOf(n);
    if (i >= 0) {
      S.picked.splice(i, 1);
      S.pickedMember = 0;
    } else {
      if (S.picked.length >= 6) { toast("6개까지 고를 수 있습니다 — 하나를 빼고 담아 주세요"); return; }
      S.picked.push(n);
      S.picked.sort(function (a, b) { return a - b; });
      S.pickedMember = 0;
    }
    rerenderCommitteeSelection();
  }

  function pickMemberCombo(m) {
    if (S.pickedMember === m.index || sameSet(S.picked, m.numbers)) {
      S.picked = [];
      S.pickedMember = 0;
      toast("체크를 해제했습니다");
    } else {
      S.picked = m.numbers.slice().sort(function (a, b) { return a - b; });
      S.pickedMember = m.index;
      toast("🙋 " + m.index + "번 " + m.name + " 조합을 체크했습니다");
    }
    rerenderCommitteeSelection();
  }

  function renderPicked() {
    var box = $("#committeePicked");
    box.hidden = false;
    var slots = "";
    for (var i = 0; i < 6; i++) {
      var n = S.picked[i];
      slots += n
        ? '<span class="cm-pick-ball" style="background:' + C.ballColor(n) + ";color:" + C.ballTextColor(n) + '">' + C.pad2(n) + "</span>"
        : '<span class="cm-pick-ball empty">?</span>';
    }
    var ready = S.picked.length === 6;
    box.innerHTML = '<div class="cm-pick-head"><b>🙋 내 6개</b><span>' + S.picked.length +
      '/6</span>' + (ready ? '<span class="cm-ready">완성!</span>' : '') + "</div>" +
      '<div class="cm-pick-balls">' + slots + "</div>" +
      '<div class="cm-pick-actions">' +
      '<button type="button" id="btnPickCopy"' + (S.picked.length ? "" : " disabled") + ">📋 복사</button>" +
      '<button type="button" id="btnPickSave"' + (ready ? "" : " disabled") + ">💾 내역 저장</button>" +
      '<button type="button" id="btnPickClear"' + (S.picked.length ? "" : " disabled") + ">지우기</button>" +
      "</div>" +
      '<p class="hint">번호 공을 탭하면 하나씩, 「이 조합 체크」를 누르면 6개를 한 번에 담습니다.</p>';
    $("#btnPickCopy").addEventListener("click", copyPicked);
    $("#btnPickSave").addEventListener("click", savePicked);
    $("#btnPickClear").addEventListener("click", function () {
      S.picked = []; S.pickedMember = 0; rerenderCommitteeSelection();
    });
  }

  function copyPicked() {
    var res = S.committeeResult;
    if (!res || !S.picked.length) return;
    var lines = ["🏛️ AI 위원회 · " + res.note + (res.demo ? " (체험)" : ""),
      "🙋 내 6개  " + S.picked.map(C.pad2).join("  ")];
    if (S.fixed.length) lines.push("고정수 " + S.fixed.join(", "));
    if (S.excluded.length) lines.push("제외수 " + S.excluded.join(", "));
    lines.push("— " + C.LOTTO_DISCLAIMER);
    copyText(lines.join("\n"));
  }

  function savePicked() {
    if (S.picked.length !== 6) { toast("6개를 다 고른 뒤 저장해 주세요"); return; }
    C.historyAdd({
      mode: "committee",
      games: [{ numbers: S.picked.slice() }],
      fixed: S.fixed, excluded: S.excluded
    });
    toast("💾 발급 내역에 저장했습니다");
  }

  function renderCommitteeCommon(res) {
    var box = $("#committeeCommon");
    var c = res.common;
    box.hidden = false;
    var html = '<div class="cm-common-head"><h4>✅ 위원회 공통 번호 체크사항</h4><span>2명 이상 겹친 번호</span></div>';
    if (c.dupes.length) {
      html += '<div class="cm-common-chips">' + c.dupes.map(function (d) {
        var on = S.picked.indexOf(d.n) >= 0;
        return '<button type="button" class="cm-common-chip' + (on ? " picked" : "") + '" data-common="' + d.n +
          '" aria-pressed="' + on + '"><b>' + C.pad2(d.n) + '</b><i>×' + d.count + "</i></button>";
      }).join("") + "</div>";
      html += '<div class="cm-common-actions">' +
        '<button type="button" id="btnCommonCheck">✅ 공통 번호 체크</button>' +
        '<button type="button" id="btnCommonFixed">📌 공통 번호 고정수에 담기</button></div>';
    } else {
      html += '<p class="cm-common-none">' + (res.members.length < 2
        ? "혼자라서 겹칠 상대가 없습니다 — 키를 더 넣으면 공통 번호가 생깁니다."
        : "이번에는 2명 이상 겹친 번호가 없습니다 — 위원들이 완전히 갈렸습니다.") + "</p>";
    }
    if (c.dupes.length) {
      html += '<p class="hint">표에서 금색 테두리와 ×배지가 붙은 번호가 공통 번호입니다. 탭해서 내 6개에 담을 수 있습니다.</p>';
    }
    box.innerHTML = html;
    $$("#committeeCommon [data-common]").forEach(function (b) {
      b.addEventListener("click", function () { togglePickedNumber(Number(b.getAttribute("data-common"))); });
    });
    var bc = $("#btnCommonCheck");
    if (bc) bc.addEventListener("click", function () {
      var added = 0;
      c.dupes.forEach(function (d) {
        if (S.picked.length >= 6 || S.picked.indexOf(d.n) >= 0) return;
        S.picked.push(d.n); added++;
      });
      S.picked.sort(function (a, b) { return a - b; });
      S.pickedMember = 0;
      rerenderCommitteeSelection();
      toast(added ? "✅ 공통 번호 " + added + "개를 체크했습니다" : "이미 다 담겨 있습니다");
    });
    var bf = $("#btnCommonFixed");
    if (bf) bf.addEventListener("click", function () {
      var added = 0;
      c.dupes.forEach(function (d) {
        if (S.fixed.length >= C.MAX_FIXED) return;
        if (S.fixed.indexOf(d.n) >= 0 || S.excluded.indexOf(d.n) >= 0) return;
        S.fixed.push(d.n); added++;
      });
      S.fixed.sort(function (a, b) { return a - b; });
      renderPad();
      toast(added ? "📌 공통 번호 " + added + "개를 고정수에 담았습니다" : "고정수에 담을 자리가 없습니다 (최대 " + C.MAX_FIXED + "개)");
    });
  }

  function renderCommittee(res) {
    S.committeeResult = res;
    S.picked = [];
    S.pickedMember = 0;
    $("#committeeCard").hidden = false;
    $("#committeeMeta").textContent = res.note + (res.demo ? " · 체험(데모)" : "") + " · 공통 " + res.common.dupes.length + "개";
    $("#committeeTable").innerHTML = res.members.map(function (m) { return committeeRowHtml(m, res.common); }).join("");
    bindCommitteeTable();
    renderPicked();
    renderCommitteeCommon(res);
    $("#resultMeta").textContent = res.note;
    $("#aiProviderLabel").textContent = "위원회";
  }

  function issueCommittee() {
    if (S.busy) return;
    var sel = C.normalizeSelection(S.fixed, S.excluded);
    if (!sel.ok) { toast(sel.message); return; }
    S.fixed = sel.fixed; S.excluded = sel.excluded; renderPad();
    var members = committeeMembersNow();
    if (!members.length) { openSettings(); toast("위원 슬롯에 API 키를 넣어 주세요"); return; }
    S.busy = true;
    var btn = $("#btnIssue");
    btn.classList.add("busy"); btn.disabled = true; btn.textContent = "🗳️ 소집 중…";
    $("#committeeCard").hidden = false;
    $("#committeeMeta").textContent = members.length + "인 위원회 소집 중…";
    $("#committeePicked").hidden = true;
    $("#committeeCommon").hidden = true;
    $("#committeeTable").innerHTML = '<div class="cm-wait">🏛️ ' + members.map(function (m) { return m.emoji; }).join(" ") +
      " " + members.length + "인 위원회가 각자 6개를 고르는 중입니다…</div>";
    $("#stageCounter").innerHTML = "위원 <b>" + members.length + "</b>명 소집";
    setCaption("🏛️ " + members.length + "인 위원회가 각자 관점으로 6개를 뽑고 있습니다…");
    var fail = function (msg) {
      S.busy = false;
      btn.classList.remove("busy"); btn.disabled = false; btn.textContent = issueLabel();
      $("#committeeTable").innerHTML = '<div class="cm-wait">⚠️ ' + escapeHtml(msg || "위원회 소집에 실패했습니다") + "</div>";
      toast(msg || "위원회 소집에 실패했습니다");
    };
    C.runCommittee({
      stats: C.defaultStats(),
      committee: S.committee,
      demoCount: S.demoCount,
      fixed: sel.fixed,
      excluded: sel.excluded,
      seed: Date.now() + "|" + Math.random()
    }).then(function (res) {
      if (!res.ok) { fail(res.message); return; }
      renderCommittee(res);
      animateCommittee(res, function () {
        S.busy = false;
        btn.classList.remove("busy"); btn.disabled = false; btn.textContent = issueLabel();
      });
    }).catch(function (err) { fail(err && err.message ? err.message : "위원회 소집 실패"); });
  }

  /* ── 결과 카드 ── */
  function renderResult(res) {
    var body = $("#resultBody");
    body.innerHTML = "";
    res.games.forEach(function (g, i) {
      var row = el("div", "game-row");
      row.innerHTML = '<span class="game-no">' + (i + 1) + "게임</span>" + ballsHtml(g.numbers);
      body.appendChild(row);
    });
    var meta = res.games[0].numbers.length ? C.MODE_LABEL[res.mode] : "";
    if (res.mode === "freq") meta += " · " + hzShort(res.games[0].hz);
    $("#resultMeta").textContent = meta + " · " + res.games.length + "게임";
    $("#resultActions").hidden = false;
    $("#aiActions").hidden = false;
    $("#aiProviderLabel").textContent = providerLabel();

    if (res.mode === "anomaly" && res.games[0].lines) {
      var lines = el("div", "anomaly-lines");
      res.games[0].lines.slice(0, 6).forEach(function (ln) {
        var d = el("div", "anomaly-line");
        d.innerHTML = '<span class="ico">' + ln.icon + '</span><span><b>' + ln.title + "</b> " + ln.detail + "</span>";
        lines.appendChild(d);
      });
      body.appendChild(lines);
    }
    if (res.mode === "multi" && res.games[0].summary) {
      var s = res.games[0].summary;
      var note = el("div", "anomaly-line");
      note.innerHTML = '<span class="ico">📐</span><span>합계 <b>' + s.sum + '</b> · 홀짝 <b>' +
        s.odd + ":" + s.even + '</b> · 연속 <b>' + s.consec + "</b>쌍 (역대 평균 합계 " + s.avgSum + ")</span>";
      body.appendChild(note);
    }
    if (res.mode === "freq") {
      var fp = C.frequencyProfile(res.games[0].hz);
      var note2 = el("div", "anomaly-line");
      note2.innerHTML = '<span class="ico">🎚️</span><span>' + (fp.cosmic
        ? "은하 수소선 <b>1,420.4MHz</b> × 지구 슈만 공명 <b>7.83Hz</b> 보강 간섭에 가장 강하게 울린 번호 — "
        : fp.label + " " + fp.family + "에 공명한 번호 — ") +
        res.games[0].numbers.join(", ") + "</span>";
      body.appendChild(note2);
    }
  }

  /* ── 발급 ── */
  function issue() {
    if (S.busy) return;
    if (S.mode === "committee") { issueCommittee(); return; }
    var sel = C.normalizeSelection(S.fixed, S.excluded);
    if (!sel.ok) { toast(sel.message); return; }
    S.fixed = sel.fixed; S.excluded = sel.excluded; renderPad();

    S.busy = true;
    $("#btnIssue").classList.add("busy");
    $("#btnIssue").disabled = true;
    $("#resultMeta").textContent = "발급 중…";

    var stats = C.defaultStats();
    var opts = { fixed: sel.fixed, excluded: sel.excluded, games: S.games, stats: stats };
    if (S.mode === "freq") opts.hz = S.hz;

    setTimeout(function () {
      var res = C.issueGames(S.mode, opts);
      if (!res.ok) {
        S.busy = false;
        $("#btnIssue").classList.remove("busy");
        $("#btnIssue").disabled = false;
        toast(res.message || "발급에 실패했습니다");
        return;
      }
      finishIssue(res);
    }, 60);
  }

  function finishIssue(res) {
    S.last = res;
    renderResult(res);
    var item = C.historyAdd({
      mode: res.mode,
      games: res.games.map(function (g) { return { numbers: g.numbers }; }),
      fixed: res.fixed, excluded: res.excluded,
      hz: res.mode === "freq" ? res.games[0].hz : 0
    });
    S.lastItemId = item.id;

    var first = res.games[0];
    var guardMs = res.mode === "toad" ? Math.max(30000, C.toadBallSeconds(S.toadSpeed) * 6 + 15000) : 24000;
    var safety = setTimeout(function () { if (S.busy) done(); }, guardMs);
    var done = function () {
      if (safety) { clearTimeout(safety); safety = null; }
      S.busy = false;
      $("#btnIssue").classList.remove("busy");
      $("#btnIssue").disabled = false;
      $("#btnIssue").textContent = issueLabel();
    };
    if (res.mode === "multi") animateMulti(first, done);
    else if (res.mode === "freq") animateFrequency(first, done);
    else if (res.mode === "anomaly") animateAnomaly(first, done);
    else runToad(first, done);

    /* AI 키가 있으면 자동으로 해설 요청 */
    if (C.anyKeyReady(S.keys)) askAI(true);
    else {
      $("#aiBody").innerHTML = '<div class="empty-state">⚙️ 에 API 키를 넣으면 AI가 이 번호를 직접 해설합니다. ' +
        "지금은 내장 통계 엔진 결과만 보여 주는 중입니다.</div>";
    }
  }

  /* ── 황금 두꺼비 ── */
  function ensureToad() {
    if (S.toad) return S.toad;
    var canvas = $("#toadCanvas");
    try {
      S.toad = window.LottoToad.create(canvas, {
        onEvent: function (ev) {
          if (ev.type === "msg") {
            $("#toadCaption").textContent = ev.text;
          } else if (ev.type === "poop") {
            var tray = $("#toadTray");
            var slot = tray.children[ev.index];
            if (slot) { slot.className = "mini-ball"; slot.style.background = C.ballColor(ev.number); slot.style.color = C.ballTextColor(ev.number); slot.textContent = ev.number; }
            $("#stageCounter").innerHTML = "배출 <b>" + (ev.index + 1) + "</b> / 6";
          } else if (ev.type === "done") {
            $("#toadCaption").textContent = "🎉 6개 모두 배출! " + ev.numbers.join(" · ");
          }
        }
      });
      S.toadMode = S.toad.mode;
      $("#viewBadge").textContent = S.toadMode === "3d" ? "🧊 3D" : "🖼 2D · 크롬에서 열면 3D";
      $("#viewBadge").classList.toggle("fallback", S.toadMode !== "3d");
      $("#stageSub").textContent = S.toadMode === "3d" ? "3D 황금 연못 디오라마" : "2D 폴백 무대";
      $("#viewBadge").title = S.toadMode === "3d" ? "3D 무대 · 손가락으로 돌리고 두 손가락으로 줌"
        : "2D 폴백 — 이 브라우저는 WebGL 이 막혀 있습니다. 크롬에서 열면 3D로 보입니다.";
      $("#speedToggle").hidden = false;
      applyToadSpeed();
    } catch (e) {
      $("#toadCaption").textContent = "무대를 만들지 못했습니다: " + e.message;
    }
    return S.toad;
  }

  function runToad(result, done) {
    var toad = ensureToad();
    if (!toad) { done && done(); return; }
    $("#toadWrap").hidden = false;
    $("#stageCanvas").style.display = "none";
    var tray = $("#toadTray");
    tray.style.display = "flex";
    tray.classList.toggle("tray-3d", S.toadMode === "3d");
    tray.innerHTML = "";
    for (var i = 0; i < 6; i++) {
      var s = el("span", "mini-ball slot", "?");
      s.style.background = "rgba(255,255,255,0.08)";
      tray.appendChild(s);
    }
    toad.setSpeed(S.toadSpeed);
    setTimeout(function () {
      toad.resize();
      toad.run(result.numbers, function () {
        var first = result.numbers.slice();
        setCaption("🐸 황금 두꺼비가 " + first.join(", ") + " 를 배출했습니다!");
        done && done();
      });
    }, 120);
  }

  function applyToadSpeed() {
    var sp = C.TOAD_SPEEDS[S.toadSpeed] || C.TOAD_SPEEDS.slow;
    $("#speedToggle").textContent = sp.label;
    if (S.toad) S.toad.setSpeed(S.toadSpeed);
  }

  function toggleToadSpeed() {
    S.toadSpeed = S.toadSpeed === "slow" ? "fast" : "slow";
    applyToadSpeed();
    var sp = C.TOAD_SPEEDS[S.toadSpeed];
    toast(sp.label + " 모드 · 한 공에 약 " + C.toadBallSeconds(S.toadSpeed).toFixed(1) + "초");
  }

  function resetToadView() {
    if (S.toad && S.toad.renderer && S.toad.renderer.setCamera) S.toad.renderer.setCamera(0, 0.30, 9.0);
  }

  /* ── 복사 · 다시 ── */
  function copyLast() {
    if (!S.last) { toast("아직 발급한 번호가 없습니다"); return; }
    var lines = [C.MODE_LABEL[S.last.mode] + (S.last.mode === "freq" ? " " + C.frequencyProfile(S.last.games[0].hz).label : "")];
    S.last.games.forEach(function (g, i) { lines.push((i + 1) + "게임  " + g.numbers.map(C.pad2).join("  ")); });
    if (S.last.fixed.length) lines.push("고정수 " + S.last.fixed.join(", "));
    if (S.last.excluded.length) lines.push("제외수 " + S.last.excluded.join(", "));
    lines.push("— " + C.LOTTO_DISCLAIMER);
    copyText(lines.join("\n"));
  }

  /* ── AI ── */
  function providerLabel() {
    var ap = C.activeProvider(S.keys);
    return ap.provider.label + (ap.key ? " ✓" : " (키 없음)");
  }

  function askAI(auto) {
    if (S.aiBusy) return;
    if (!S.last) { toast("먼저 번호를 발급해 주세요"); return; }
    var ap = C.activeProvider(S.keys);
    if (!ap.key) {
      openSettings();
      toast("API 키를 넣어 주세요 — 무료 발급 링크가 있습니다");
      return;
    }
    if (S.aiBusy) return;
    S.aiBusy = true;
    $("#aiProviderLabel").textContent = ap.provider.label;
    $("#aiBody").innerHTML = '<div class="ai-text">🤖 ' + ap.provider.label + ' 가 번호를 살펴보는 중<span class="ai-dots"></span></div>';
    var first = S.last.games[0];
    var stats = C.defaultStats();
    var ctx = {
      mode: S.last.mode,
      numbers: first.numbers,
      fixed: S.last.fixed,
      excluded: S.last.excluded,
      hz: S.last.mode === "freq" ? first.hz : 0,
      summary: first.summary || null,
      statsLine: stats.N + "회 역대 데이터 · 최신 " + stats.latestNo + "회 · 평균 합계 " + Math.round(stats.sumAvg)
    };
    var prompt = C.aiPrompt(ctx);
    C.callAI(ap.id, ap.key, ap.model, prompt, { timeout: 26000, maxTokens: 520 }).then(function (out) {
      S.aiBusy = false;
      $("#aiBody").innerHTML = '<div class="ai-text">' + escapeHtml(out.text) +
        '<span class="ai-model">' + ap.provider.label + " · " + out.model + " · " + C.LOTTO_DISCLAIMER + "</span></div>";
      if (S.lastItemId) updateHistoryAI(S.lastItemId, out.text);
    }).catch(function (err) {
      S.aiBusy = false;
      var msg = err && err.message ? err.message : "AI 호출에 실패했습니다";
      $("#aiBody").innerHTML = '<div class="ai-text" style="color:#ffb3b3">⚠️ ' + escapeHtml(msg) +
        '<span class="ai-model">⚙️ 에서 다른 제공사 키나 모델로 바꿔 다시 시도해 보세요.</span></div>';
      if (!auto) toast("AI 호출 실패 — 키·모델을 확인해 주세요");
    });
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function updateHistoryAI(id, text) {
    var list = C.historyList();
    var hit = null;
    list.forEach(function (x) { if (x.id === id) { x.ai = String(text).slice(0, 4000); hit = x; } });
    if (hit) C.storeSet(C.HISTORY_KEY, list);
  }

  /* ── 시트 공통 ── */
  var sheetKind = "";
  function openSheet(kind) {
    sheetKind = kind;
    var bd = $("#sheetBackdrop"), sh = $("#sheet");
    bd.hidden = false; sh.hidden = false;
    if (kind === "settings") { $("#sheetTitle").textContent = "⚙️ AI 설정"; renderSettings(); }
    else if (kind === "data") { $("#sheetTitle").textContent = "📊 데이터"; renderData(); }
    else { $("#sheetTitle").textContent = "🧾 발급 내역"; renderHistory(); }
  }
  function closeSheet() {
    $("#sheetBackdrop").hidden = true;
    $("#sheet").hidden = true;
    sheetKind = "";
  }

  function openSettings() { openSheet("settings"); }

  function committeeSlotHtml(i) {
    var slot = S.committee.slots[i];
    var p = C.PROVIDERS[slot.provider];
    var perspOptions = C.PERSPECTIVES.map(function (pp) {
      return '<option value="' + pp.id + '"' + (slot.perspective === pp.id ? " selected" : "") + ">" + pp.emoji + " " + pp.name + "</option>";
    }).join("");
    var provOptions = C.PROVIDER_ORDER.map(function (id) {
      var pv = C.PROVIDERS[id];
      return '<option value="' + id + '"' + (slot.provider === id ? " selected" : "") + ">" + pv.label + " · " + (pv.free ? "무료" : "유료") + "</option>";
    }).join("");
    var models = p.models.slice();
    if (slot.model && models.indexOf(slot.model) < 0) models.unshift(slot.model);
    var modelOptions = models.map(function (m) {
      return '<option value="' + escapeHtml(m) + '"' + (slot.model === m ? " selected" : "") + ">" + escapeHtml(m) + "</option>";
    }).join("");
    var hasKey = !!String(slot.key || "").trim();
    return '<div class="cslot' + (hasKey ? " on" : "") + '" data-cslot="' + i + '">' +
      '<div class="cslot-head"><span class="cslot-no">' + (i + 1) + '</span>' +
      '<select data-cpersp="' + i + '" aria-label="' + (i + 1) + '번 위원 관점">' + perspOptions + "</select>" +
      '<span class="cslot-state">' + (hasKey ? "✓ 참여" : "빈 슬롯") + "</span></div>" +
      '<div class="prov-fields">' +
      '<select data-cprov="' + i + '" aria-label="' + (i + 1) + '번 위원 제공사">' + provOptions + "</select>" +
      '<select data-cmodel="' + i + '" aria-label="' + (i + 1) + '번 위원 모델">' + modelOptions + "</select>" +
      "</div>" +
      '<input type="password" data-ckey="' + i + '" placeholder="' + escapeHtml(p.label) + ' API 키 — 비우면 이 위원은 빠집니다" value="' +
      escapeHtml(slot.key) + '" autocomplete="off" spellcheck="false">' +
      '<div class="cslot-foot"><a class="link-btn" href="' + p.signup + '" target="_blank" rel="noopener">🔑 ' + p.label + ' 키 발급</a>' +
      "<span>" + (hasKey ? "이 키 1개 = 위원 1명" : "키를 넣는 순간 위원이 됩니다") + "</span></div></div>";
  }

  function committeeSettingsHtml() {
    var st = C.committeeStatus(S.committee);
    var html = '<div class="sheet-section committee-setup">';
    html += '<h4>🏛️ AI 위원회 슬롯 — 키 1개 = 위원 1명</h4>';
    html += '<p class="hint">슬롯마다 제공사·모델·관점을 고르고 API 키를 넣으세요. 키가 든 슬롯 수가 그대로 위원 수입니다 (2개면 2인, 5개면 5인). 같은 키를 여러 슬롯에 넣어도 되고, 키가 없는 슬롯은 빠집니다.</p>';
    for (var i = 0; i < C.COMMITTEE_SLOTS; i++) html += committeeSlotHtml(i);
    html += '<div class="committee-summary" id="committeeSummary">' + committeeSummaryHtml(st) + "</div>";
    html += '<div class="demo-row" id="demoRow"' + (st.keys ? ' style="display:none"' : '') +
      '><span>체험 인원</span><div class="demo-count" id="demoCountBtns">' +
      [2, 3, 4, 5].map(function (n) {
        return '<button type="button" data-demo="' + n + '" class="' + (S.demoCount === n ? "on" : "") + '">' + n + '인</button>';
      }).join("") + '</div><span class="hint" style="margin:0">키가 없을 때만 · 데모</span></div>';
    html += "</div>";
    return html;
  }

  function committeeSummaryHtml(st) {
    return '<b>' + escapeHtml(st.text) + '</b><span>' + (st.demo
      ? "API 키가 없어 내장 엔진이 위원 역할을 대신합니다 — 화면에 데모로 표시됩니다."
      : "키마다 위원 한 명, 1:1로만 씁니다. 키를 더 넣으면 그만큼 위원이 늘어납니다.") + "</span>";
  }

  function updateCommitteeSummaryDom() {
    var st = C.committeeStatus(S.committee);
    var sum = $("#committeeSummary");
    if (sum) sum.innerHTML = committeeSummaryHtml(st);
    $$("[data-cslot]").forEach(function (node) {
      var i = Number(node.getAttribute("data-cslot"));
      var has = !!String(S.committee.slots[i].key || "").trim();
      node.classList.toggle("on", has);
      var stEl = node.querySelector(".cslot-state");
      if (stEl) stEl.textContent = has ? "✓ 참여" : "빈 슬롯";
    });
    var demoRow = $("#demoRow");
    if (demoRow) demoRow.style.display = st.keys ? "none" : "";
    refreshTopBadges();
    if (S.mode === "committee" && !S.busy) {
      $("#stageCounter").innerHTML = "위원 <b>" + st.count + "</b>명 · " + (st.demo ? "체험" : "AI");
      drawCommitteeIdle();
    }
  }

  function bindCommitteeSettings() {
    $$("[data-cprov]").forEach(function (sel) {
      sel.addEventListener("change", function () {
        var i = Number(sel.getAttribute("data-cprov"));
        var id = sel.value;
        if (!C.PROVIDERS[id]) return;
        S.committee.slots[i].provider = id;
        S.committee.slots[i].model = C.PROVIDERS[id].model;
        C.saveCommittee(S.committee);
        renderSettings();
      });
    });
    $$("[data-cmodel]").forEach(function (sel) {
      sel.addEventListener("change", function () {
        var i = Number(sel.getAttribute("data-cmodel"));
        S.committee.slots[i].model = sel.value;
        C.saveCommittee(S.committee);
      });
    });
    $$("[data-cpersp]").forEach(function (sel) {
      sel.addEventListener("change", function () {
        var i = Number(sel.getAttribute("data-cpersp"));
        S.committee.slots[i].perspective = sel.value;
        C.saveCommittee(S.committee);
        updateCommitteeSummaryDom();
      });
    });
    $$("[data-ckey]").forEach(function (inp) {
      inp.addEventListener("change", function () {
        var i = Number(inp.getAttribute("data-ckey"));
        S.committee.slots[i].key = inp.value.trim();
        C.saveCommittee(S.committee);
        updateCommitteeSummaryDom();
        var node = $('[data-cslot="' + i + '"]');
        if (node) {
          node.classList.toggle("on", !!inp.value.trim());
          var stEl = node.querySelector(".cslot-state");
          if (stEl) stEl.textContent = inp.value.trim() ? "✓ 참여" : "빈 슬롯";
          var foot = node.querySelector(".cslot-foot span");
          if (foot) foot.textContent = inp.value.trim() ? "이 키 1개 = 위원 1명" : "키를 넣는 순간 위원이 됩니다";
        }
      });
    });
    $$("#demoCountBtns [data-demo]").forEach(function (b) {
      b.addEventListener("click", function () {
        S.demoCount = Number(b.getAttribute("data-demo"));
        S.committee.demoCount = S.demoCount;
        C.saveCommittee(S.committee);
        $$("#demoCountBtns [data-demo]").forEach(function (x) { x.classList.toggle("on", x === b); });
        updateCommitteeSummaryDom();
      });
    });
  }

  function renderSettings() {
    var body = $("#sheetBody");
    var keys = S.keys;
    var html = "";
    html += committeeSettingsHtml();
    html += '<div class="sheet-section"><h4>AI 제공사 — 키를 넣으면 그 AI가 번호를 해설합니다</h4>';
    html += '<p class="hint">키는 이 기기 브라우저(localStorage)에만 저장됩니다. 키가 없어도 통계 엔진은 그대로 동작합니다.</p>';
    C.PROVIDER_ORDER.forEach(function (id) {
      var p = C.PROVIDERS[id];
      var slot = keys.providers[id];
      var sel = keys.selected === id;
      html += '<div class="prov-row' + (sel ? " sel" : "") + '" data-prov="' + id + '">' +
        '<div class="prov-top"><span class="prov-dot" style="background:' + p.color + '"></span>' +
        '<span class="prov-name">' + p.label + "</span>" +
        '<span class="prov-help">' + (p.free ? "무료" : "유료") + "</span>" +
        '<button type="button" class="prov-pick" data-pick="' + id + '">' + (sel ? "사용 중" : "선택") + "</button></div>" +
        '<div class="prov-fields">' +
        '<input type="password" data-key="' + id + '" placeholder="' + p.label + ' API 키 붙여넣기" value="' + escapeHtml(slot.key) + '" autocomplete="off" spellcheck="false">' +
        "</div>" +
        '<div class="prov-fields"><select data-model="' + id + '">' +
        p.models.map(function (m) { return '<option value="' + m + '"' + (slot.model === m ? " selected" : "") + ">" + m + "</option>"; }).join("") +
        "</select></div>" +
        '<div class="prov-links"><a class="link-btn" href="' + p.signup + '" target="_blank" rel="noopener">🔑 키 발급 바로가기</a>' +
        '<button type="button" class="copy-url" data-copyurl="' + p.signup + '">📋 주소 복사</button></div>' +
        "</div>";
    });
    html += "</div>";
    html += '<div class="sheet-actions">' +
      '<button type="button" id="btnSaveKeys" class="primary">💾 저장</button>' +
      '<button type="button" id="btnClearKeys">🧽 키 지우기</button></div>';
    html += '<p class="hint" style="margin-top:10px">· 실제 응답은 제공사 정책·크레딧에 따라 달라집니다. 키가 거부되면 다른 제공사로 바꿔 보세요.<br>· Gemini·Groq·OpenRouter 는 무료 키로 시작할 수 있습니다.</p>';
    body.innerHTML = html;
    bindCommitteeSettings();

    $$("[data-pick]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-pick");
        keys.selected = id;
        C.saveKeys(keys);
        renderSettings();
        $("#aiProviderLabel").textContent = providerLabel();
      });
    });
    $$("[data-key]").forEach(function (inp) {
      inp.addEventListener("change", function () {
        var id = inp.getAttribute("data-key");
        keys.providers[id].key = inp.value.trim();
        C.saveKeys(keys);
        $("#aiBadge").textContent = C.anyKeyReady(keys) ? "AI 연결됨" : "체험 모드";
        $("#aiBadge").classList.toggle("on", C.anyKeyReady(keys));
        $("#aiProviderLabel").textContent = providerLabel();
      });
    });
    $$("[data-model]").forEach(function (sel2) {
      sel2.addEventListener("change", function () {
        var id = sel2.getAttribute("data-model");
        keys.providers[id].model = sel2.value;
        C.saveKeys(keys);
      });
    });
    $$("[data-copyurl]").forEach(function (b) {
      b.addEventListener("click", function () { copyText(b.getAttribute("data-copyurl")); });
    });
    $("#btnSaveKeys").addEventListener("click", function () {
      $$("[data-key]").forEach(function (inp) {
        keys.providers[inp.getAttribute("data-key")].key = inp.value.trim();
      });
      C.saveKeys(keys);
      $$("[data-ckey]").forEach(function (inp) {
        var i = Number(inp.getAttribute("data-ckey"));
        S.committee.slots[i].key = inp.value.trim();
      });
      C.saveCommittee(S.committee);
      refreshTopBadges();
      $("#aiProviderLabel").textContent = providerLabel();
      toast("💾 저장했습니다");
      closeSheet();
    });
    $("#btnClearKeys").addEventListener("click", function () {
      C.PROVIDER_ORDER.forEach(function (id) { keys.providers[id].key = ""; });
      C.saveKeys(keys);
      S.committee.slots.forEach(function (slot) { slot.key = ""; });
      C.saveCommittee(S.committee);
      renderSettings();
      toast("키를 지웠습니다");
    });
  }

  function renderData() {
    var stats = C.defaultStats();
    var body = $("#sheetBody");
    var top = [];
    for (var n = 1; n <= 45; n++) top.push({ n: n, f: stats.freq[n], g: stats.gaps[n] });
    var hot = top.slice().sort(function (a, b) { return b.f - a.f; }).slice(0, 6);
    var cold = top.slice().sort(function (a, b) { return b.g - a.g; }).slice(0, 6);
    var maxF = hot[0].f || 1;
    var html = "";
    html += '<div class="sheet-section"><h4>역대 당첨번호 데이터</h4>' +
      '<div class="stat-grid">' +
      '<div class="stat-box"><div class="k">수록 회차</div><div class="v">' + stats.N.toLocaleString() + "회</div></div>" +
      '<div class="stat-box"><div class="k">최신 회차</div><div class="v">' + stats.latestNo + "회</div></div>" +
      '<div class="stat-box"><div class="k">최신 추첨일</div><div class="v" style="font-size:12px">' + C.formatDate(stats.latestDate) + "</div></div>" +
      '<div class="stat-box"><div class="k">평균 합계</div><div class="v">' + Math.round(stats.sumAvg) + "</div></div>" +
      "</div>" +
      '<p class="hint">동행복권 공개 당첨번호(1회~' + stats.latestNo + "회)를 앱 안에 넣어 두고, 모든 통계를 이 데이터에서 직접 계산합니다.</p>" +
      '<button type="button" id="btnRefreshDraws" class="ghost-btn">🔄 온라인에서 최신 회차 확인</button></div>';

    html += '<div class="sheet-section"><h4>🔥 많이 나온 번호</h4><div class="freq-list">';
    hot.forEach(function (x) {
      html += '<div class="freq-row"><span class="n">' + x.n + '</span><span class="bar"><i style="width:' +
        Math.round((x.f / maxF) * 100) + '%"></i></span><span class="c">' + x.f + "</span></div>";
    });
    html += '</div><h4 style="margin-top:12px">❄️ 오래 안 나온 번호</h4><div class="freq-list">';
    cold.forEach(function (x) {
      html += '<div class="freq-row"><span class="n">' + x.n + '</span><span class="bar"><i style="width:' +
        Math.round((x.g / (stats.gapMax || 1)) * 100) + '%"></i></span><span class="c">' + x.g + "회</span></div>";
    });
    html += "</div></div>";

    html += '<div class="sheet-section"><h4>➕ 새 회차 직접 추가</h4>' +
      '<p class="hint">추첨 다음 날 바로 반영하고 싶을 때 회차와 당첨번호를 넣어 주세요. 이 기기에만 저장됩니다.</p>' +
      '<div class="draw-form"><input id="addNo" placeholder="회차" inputmode="numeric">' +
      '<input id="addBonus" placeholder="보너스" inputmode="numeric">' +
      '<input id="addNums" class="nums" placeholder="당첨번호 6개 (예: 6 12 16 20 32 41)" inputmode="numeric">' +
      "</div>" +
      '<div class="sheet-actions"><button type="button" id="btnAddDraw" class="primary">➕ 추가하기</button></div></div>';
    body.innerHTML = html;

    $("#btnAddDraw").addEventListener("click", function () {
      var r = C.addDraw($("#addNo").value, $("#addNums").value, $("#addBonus").value);
      if (!r.ok) { toast(r.message); return; }
      toast("✅ " + r.draw.no + "회 추가 — 데이터 " + r.stats.N + "회");
      refreshTopBadges();
      renderData();
      drawIdle();
    });
    $("#btnRefreshDraws").addEventListener("click", function () {
      toast("최신 회차를 확인하는 중…");
      fetch("https://smok95.github.io/lotto/results/latest.json", { cache: "no-store" })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          var no = d.draw_no || d.round;
          var nums = d.numbers;
          var cur = C.defaultStats();
          if (!no) throw new Error("회차 정보 없음");
          if (no <= cur.latestNo) { toast("이미 최신입니다 — " + cur.latestNo + "회까지 있음"); return; }
          var r2 = C.addDraw(no, (nums || []).join(" "), d.bonus_no || d.bonus || 0);
          if (r2.ok) {
            toast("✅ " + no + "회 추가 — 데이터 " + r2.stats.N + "회");
            refreshTopBadges();
            renderData();
            drawIdle();
          } else toast(r2.message);
        })
        .catch(function () {
          toast("온라인 확인 실패 — 직접 회차를 추가해 주세요");
        });
    });
  }

  function whenText(it) {
    try {
      var d = new Date(it.at);
      return (d.getMonth() + 1) + "/" + d.getDate() + " " + C.pad2(d.getHours()) + ":" + C.pad2(d.getMinutes());
    } catch (e) { return ""; }
  }

  function toggleFixed(n) {
    var i = S.fixed.indexOf(n);
    if (i >= 0) {
      S.fixed.splice(i, 1);
      toast("🔓 " + n + "번 고정수 해제");
    } else {
      if (S.fixed.length >= C.MAX_FIXED) { toast("고정수는 최대 " + C.MAX_FIXED + "개입니다"); return; }
      S.excluded = S.excluded.filter(function (x) { return x !== n; });
      S.fixed.push(n);
      S.fixed.sort(function (a, b) { return a - b; });
      toast("🔒 " + n + "번을 고정수로 넣었습니다");
    }
    renderPad();
    renderHistory();
  }

  function renderHistory() {
    var list = C.historyList();
    var body = $("#sheetBody");
    if (!list.length) {
      body.innerHTML = '<div class="empty-state" style="padding:24px 0;text-align:center">아직 발급 내역이 없습니다.<br>번호를 발급하면 자동으로 여기에 쌓입니다.</div>';
      return;
    }
    var common = C.commonNumbers(list);
    var html = "";

    /* ① 공통 출현 숫자 요약 */
    html += '<div class="common-summary">';
    html += '<h5>🔗 공통 출현 숫자 — ' + common.games + "게임 중 2회 이상</h5>";
    if (common.dupes.length) {
      html += '<div class="common-chips">';
      common.dupes.forEach(function (d) {
        var fixed = S.fixed.indexOf(d.n) >= 0;
        html += '<span class="common-chip' + (fixed ? " fixed" : "") + '">' +
          "<b>" + d.n + '</b><span class="cnt">×' + d.count + "</span>" +
          '<button type="button" class="lock" data-lock="' + d.n + '" aria-label="' +
          (fixed ? "고정수에서 빼기" : "고정수로 넣기") + '">' + (fixed ? "🔓" : "🔒") + "</button></span>";
      });
      html += "</div>";
      html += '<p class="hint" style="margin-top:6px">🔒 를 누르면 그 번호가 바로 고정수로 들어갑니다(최대 ' + C.MAX_FIXED + "개). 아래 표에서 금색 테두리와 ×배지로도 구분됩니다.</p>";
    } else {
      html += '<p class="hint">아직 두 번 이상 나온 번호가 없습니다. 게임을 더 뽑으면 자동으로 모입니다.</p>';
    }
    html += "</div>";

    /* ② 비교표 — 모드 · 시간 · 6개 번호 */
    html += '<table class="cmp-table"><thead><tr><th>모드 · 시간</th><th>번호 6개</th><th></th></tr></thead><tbody>';
    list.forEach(function (it) {
      var games = it.games || [];
      if (!games.length) return;
      var meta = (it.modeLabel || it.mode) + (it.hz ? " · " + (it.hz === C.COSMIC_HZ ? "🌍🌌 은하×지구" : it.hz + "Hz") : "");
      games.forEach(function (g, gi) {
        html += "<tr>";
        if (gi === 0) {
          html += '<td class="mode" rowspan="' + games.length + '">' + meta +
            '<span class="t">' + whenText(it) + "</span></td>";
        }
        html += '<td class="nums"><div class="balls">' + (g.numbers || []).map(function (n) {
          return ballHtml(n, "", { count: common.counts[n] });
        }).join("") + "</div></td>";
        if (gi === 0) {
          html += '<td class="act" rowspan="' + games.length + '">' +
            '<button type="button" data-copy="' + it.id + '" aria-label="복사">📋</button>' +
            '<button type="button" data-del="' + it.id + '" aria-label="삭제">🗑</button></td>';
        }
        html += "</tr>";
      });
    });
    html += "</tbody></table>";
    html += '<div class="sheet-actions"><button type="button" id="btnClearHistory">🧹 내역 전체 지우기</button></div>';
    body.innerHTML = html;

    $$("[data-lock]").forEach(function (b) {
      b.addEventListener("click", function () { toggleFixed(Number(b.getAttribute("data-lock"))); });
    });
    $$("[data-copy]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-copy");
        var it = C.historyList().filter(function (x) { return x.id === id; })[0];
        if (it) copyText(C.formatHistoryText(it));
      });
    });
    $$("[data-del]").forEach(function (b) {
      b.addEventListener("click", function () {
        C.historyRemove(b.getAttribute("data-del"));
        renderHistory();
        toast("삭제했습니다");
      });
    });
    $("#btnClearHistory").addEventListener("click", function () {
      if (!window.confirm("발급 내역을 전부 지울까요? 되돌릴 수 없습니다.")) return;
      C.historyClear();
      renderHistory();
      toast("내역을 비웠습니다");
    });
  }

  /* ── 상단 배지 ── */
  function refreshTopBadges() {
    var stats = C.defaultStats();
    $("#drawCount").textContent = stats.N.toLocaleString();
    $("#dataBadge").textContent = C.dataBadge(stats);
    var cst = C.committeeStatus(S.committee);
    var ready = C.anyKeyReady(S.keys) || cst.keys > 0;
    $("#aiBadge").textContent = cst.keys > 0 ? "위원회 " + cst.count + "인" : (ready ? "AI 연결됨" : "체험 모드");
    $("#aiBadge").classList.toggle("on", ready);
    $("#aiProviderLabel").textContent = S.mode === "committee" ? "위원회" : providerLabel();
  }

  /* ── 이벤트 연결 ── */
  function bind() {
    $$("#padTools [data-padmode]").forEach(function (b) {
      b.addEventListener("click", function () {
        S.padMode = b.getAttribute("data-padmode");
        syncPadTools();
      });
    });
    $("#btnClearSel").addEventListener("click", function () {
      S.fixed = []; S.excluded = [];
      renderPad();
      drawIdle();
      toast("고정수·제외수를 지웠습니다");
    });
    $("#btnIssue").addEventListener("click", issue);
    $("#btnCopy").addEventListener("click", copyLast);
    $("#btnAgain").addEventListener("click", issue);
    $("#btnSave").addEventListener("click", function () { openSheet("history"); });
    $("#btnHistory").addEventListener("click", function () { openSheet("history"); });
    $("#btnSettings").addEventListener("click", openSettings);
    $("#btnData").addEventListener("click", function () { openSheet("data"); });
    $("#btnAskAI").addEventListener("click", function () { askAI(false); });
    $("#btnAiSetup").addEventListener("click", openSettings);
    $("#sheetClose").addEventListener("click", closeSheet);
    $("#sheetBackdrop").addEventListener("click", closeSheet);
    $("#viewBadge").addEventListener("click", function () {
      if (!S.toad) return;
      if (S.toadMode === "3d") {
        toast("🧊 3D 무대 · 손가락으로 돌리고 두 손가락으로 줌");
      } else {
        toast("🖼 2D 폴백 — 이 브라우저는 WebGL 이 막혀 있습니다. 크롬에서 열면 3D로 보입니다.");
        resetToadView();
      }
    });
    $("#viewBadge2").addEventListener("click", function () {
      if (S.universeMode === "3d") {
        toast("🧊 3D 우주 · 손가락으로 돌리고 두 손가락으로 줌");
      } else {
        toast("🖼 2D 폴백 — 이 브라우저는 WebGL 이 막혀 있습니다. 크롬에서 열면 3D 우주로 보입니다.");
      }
    });
    $("#speedToggle").addEventListener("click", toggleToadSpeed);
    $$("[data-hz]").forEach(function (b) {
      b.addEventListener("click", function () {
        S.hz = hzKey(b);
        $$("[data-hz]").forEach(function (x) { x.classList.toggle("on", x === b); });
        $("#hzNote").textContent = hzLabel(S.hz) + " " + hzFamily(S.hz) + " 파동 준비";
        if (S.universe) S.universe.setHz(S.hz);
        if (S.mode === "freq" && !S.busy) {
          resetCounterForMode();
          setCaption(S.hz === C.COSMIC_HZ
            ? "🌍🌌 은하 1,420.4MHz 과 지구 7.83Hz 만 남기고 3·6·9 계열은 끕니다. 두 파동이 보강 간섭하는 6개를 뽑습니다."
            : defaultCaption("freq"));
        }
      });
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeSheet();
    });
    var resizeT = null;
    window.addEventListener("resize", function () {
      if (resizeT) clearTimeout(resizeT);
      resizeT = setTimeout(function () {
        if (S.mode === "committee") drawCommitteeIdle();
        else if (S.mode !== "toad" && S.mode !== "freq") drawIdle();
        if (S.toad) S.toad.resize();
        if (S.universe) S.universe.resize();
      }, 180);
    });
  }

  /* ── 시작 ── */
  function init() {
    var v = "";
    try { v = new URLSearchParams(window.location.search).get("v") || ""; } catch (e) { v = ""; }
    if (v === "3") S.mode = "committee";
    if (v === "4") S.mode = "freq";
    buildModeTabs();
    buildPad();
    buildGames();
    bind();
    refreshTopBadges();
    switchMode(S.mode);
    /* 모바일 주소창 높이 변화 대응 */
    setTimeout(function () { if (S.mode === "committee") drawCommitteeIdle(); else drawIdle(); }, 300);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  /* 테스트·디버그용 핸들 (앱 동작에는 영향 없음) */
  window.LottoApp = {
    state: S,
    issue: issue,
    switchMode: switchMode,
    setSelection: function (fixed, excluded) { S.fixed = fixed || []; S.excluded = excluded || []; renderPad(); },
    askAI: askAI,
    drawIdle: drawIdle,
    drawCommitteeIdle: drawCommitteeIdle,
    issueCommittee: issueCommittee,
    renderSettings: renderSettings,
    openSettings: openSettings,
    ensureToad: ensureToad,
    ensureUniverse: ensureUniverse
  };
})();
/* @@LOTTO_APP_END@@ */
