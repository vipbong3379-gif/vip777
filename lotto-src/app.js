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
    hz: C.COSMIC_HZ,
    busy: false,
    last: null,
    lastItemId: null,
    toad: null,
    toadMode: "3d",
    toadSpeed: "slow",
    universe: null,
    universeMode: "3d",
    council: null,
    councilMode: "3d",
    pair: null,
    pairMode: "3d",
    /* v22 ⚛️ 1:1 공명 상위 3룰 · 화면 안 AI 위원회 3인 심의 · 📊 공명 백테스트 */
    pairRule: C.PAIR_RULE_DEFAULT,
    pairCommittee: null,
    pairBacktest: null,
    pairBacktestWindow: "100",
    backtestBusy: false,
    /* v24 🏛️ AI 위원회 단독 탭 — 최근 33회차 · AI 3인 1조합 (⚛️ 1:1 공명과 완전히 분리된 독립 메뉴) */
    recent33: null,
    recent33Busy: false,
    recent33Error: "",
    keys: C.loadKeys(),
    committee: C.loadCommittee(),
    freqBoard: C.loadFreqBoard(),
    favorites: C.loadFavorites(),
    /* v25 🎯 패턴 균형 가드 — 기본 ON (localStorage lotto_pattern_guard_v1) */
    patternGuard: C.loadPatternGuard(),
    /* v26 🔀 위원 분산 가드 — 기본 ON (localStorage lotto_diversity_guard_v1) */
    diversityGuard: C.loadDiversityGuard(),
    modeResults: C.loadModeResults(),
    modeHistory: C.loadModeHistory(),
    modeAI: C.loadModeAI(),
    sound: false,
    demoCount: 3,
    picked: [],
    pickedMember: 0,
    committeeResult: null,
    /* v19 🎵 솔페지오 9음계 — 스캔 상태 · 누적 집계 · AI 조율 · 위원회 전달 */
    solf: null,
    solfSeq: 0,
    committeeExtra: null,
    committeeSolfeggio: null,
    /* v21 ⚛️ 최근 9회차 1:1 공명 조합 — AI 위원회 핵심 재료(명시/자동) · 자동 캐시 */
    committeePair: null,
    pairNineCache: null,
    anim: null,
    aiBusy: false,
    tuneSeq: 0,
    tuning: null
  };
  S.demoCount = S.committee.demoCount || 3;
  /* v7: 메뉴별 마지막 발급 결과 — 새로 열어도 그대로 복원한다 */
  S.committeeResult = C.modeResultsGet(S.modeResults, "committee");
  /* v19: 지난 솔페지오 9음계 스캔도 새로 열면 그대로 되살린다 */
  S.recent33 = C.loadRecent33();
  var savedSolf = C.loadSolfeggio();
  if (savedSolf) {
    S.solf = {
      running: false, index: (savedSolf.steps || []).length - 1,
      steps: savedSolf.steps || [], summary: savedSolf, tuned: savedSolf.tuned || null,
      seed: "saved", aiBusy: false
    };
  }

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
    if (opts && opts.hit) cls += " hit";
    return '<span class="' + cls + '"' + extra + ' style="background:' + C.ballColor(n) + ";color:" +
      C.ballTextColor(n) + '">' + n + "</span>";
  }
  function ballsHtml(nums, size) {
    return '<div class="balls">' + nums.map(function (n) { return ballHtml(n, size); }).join("") + "</div>";
  }
  function miniBallHtml(n) {
    return '<span class="mini-ball" style="background:' + C.ballColor(n) + ";color:" + C.ballTextColor(n) + '">' + n + "</span>";
  }

  /* ══════════ v11: ⭐ 관심 담기 (내 관심번호표 · lotto_favorites_v1) ══════════
     각 메뉴의 발급 결과·누적 기록·주파수 줄·위원회 표에서 ⭐를 누르면 담기고,
     같은 메뉴의 같은 번호를 다시 누르면 빠진다. 담긴 목록은 여섯 번째 탭
     「⭐ 내 관심표」에서 메뉴별로 모아 복권방에서 한눈에 보게 한다. */
  function favCount() { return S.favorites.length; }

  function favDateText() {
    var d = new Date();
    var days = ["일", "월", "화", "수", "목", "금", "토"];
    return C.localDateKey(Date.now()).replace(/-/g, ".") + " (" + days[d.getDay()] + ")";
  }

  /* 담기 버튼 한 개 — kind: text(⭐ 담기/⭐ 담김) · icon(⭐) · check(☐/☑️) */
  function favBtnHtml(mode, numbers, opts) {
    opts = opts || {};
    var it = C.favoriteEntry(mode, numbers, opts);
    if (!it) return "";
    var on = C.favoriteHas(S.favorites, it);
    var kind = opts.kind || "text";
    var cls = "fav-btn-sm " + (kind === "check" ? "fav-check" : kind === "icon" ? "fav-icon" : kind === "wide" ? "fav-wide" : "fav-text") +
      (on ? " on" : "") + (opts.cls ? " " + opts.cls : "");
    var txt = kind === "check" ? (on ? "☑️" : "☐")
      : kind === "icon" ? (on ? "⭐" : "☆")
      : kind === "wide" ? (on ? "⭐ 담김" : "⭐ 최다 6개 담기")
      : (on ? "⭐ 담김" : "⭐ 담기");
    return '<button type="button" class="' + cls + '" data-fav="' + escapeHtml(it.key) + '" data-fav-kind="' + kind +
      '" data-fav-mode="' + it.mode + '" data-fav-nums="' + it.numbers.join(",") + '"' +
      (it.hz != null ? ' data-fav-hz="' + escapeHtml(String(it.hz)) + '"' : "") +
      (opts.label ? ' data-fav-label="' + escapeHtml(opts.label) + '"' : "") +
      /* v25 — 출처 메뉴·적용 룰 태그와 패턴 요약 배지를 버튼에 실어 두면 관심표 저장 때 함께 남는다 */
      (it.source ? ' data-fav-source="' + escapeHtml(it.source) + '"' : "") +
      (it.pattern ? ' data-fav-pattern="' + escapeHtml(it.pattern) + '"' : "") +
      ' aria-pressed="' + (on ? "true" : "false") + '" title="' + (on ? "관심표에서 빼기" : "관심표에 담기") + '">' + txt + "</button>";
  }

  function readFavHref(raw) {
    if (raw == null || raw === "") return null;
    if (raw === C.COSMIC_HZ) return C.COSMIC_HZ;
    var n = Number(raw);
    return isFinite(n) ? n : null;
  }

  function toggleFavorite(mode, numbers, opts) {
    var it = C.favoriteEntry(mode, numbers, opts);
    if (!it) { toast("6개 번호만 관심표에 담을 수 있습니다"); return false; }
    var res = C.favoriteToggle(S.favorites, it);
    S.favorites = res.list;
    var wrote = C.saveFavorites(S.favorites);
    refreshFavUI();
    if (wrote === false) toast("⚠️ 브라우저 저장 공간이 가득 차 저장하지 못했습니다 — 💾 백업으로 남겨 주세요");
    else if (res.added) {
      toast("⭐ 관심표에 담았습니다 · " + it.numbers.map(C.pad2).join(" ") + " (" + favCount() + "개)");
    } else {
      toast("⭐ 관심표에서 뺐습니다 (" + favCount() + "개)");
    }
    return res.added;
  }

  function removeFavorite(key) {
    var before = S.favorites.length;
    S.favorites = C.favoriteRemove(S.favorites, key);
    if (S.favorites.length === before) { toast("이미 빠져 있습니다"); return false; }
    C.saveFavorites(S.favorites);
    refreshFavUI();
    toast("⭐ 관심표에서 뺐습니다 (" + favCount() + "개)");
    return true;
  }

  function clearFavorites() {
    if (!S.favorites.length) { toast("비울 관심 번호가 없습니다"); return; }
    var ok = false;
    try { ok = window.confirm("⭐ 내 관심표의 " + S.favorites.length + "개 조합을 모두 비울까요?\n복권방에 들고 갈 목록이 사라집니다."); } catch (e) { ok = false; }
    if (!ok) return;
    /* v25 — 비우기 직전 목록을 자동 백업에 남겨 「🕘 최근 백업에서 복원」으로 되살릴 수 있게 한다 */
    C.favoritesSnapshot(S.favorites, "clear");
    S.favorites = C.favoritesClear();
    refreshFavUI();
    toast("🗑️ 관심표를 비웠습니다 — 🕘 최근 백업에서 되살릴 수 있습니다");
  }

  /* 탭 배지(⭐ 관심표 4) · 각 화면의 ⭐ 버튼 상태를 현재 목록에 맞춘다 */
  function refreshFavBadge() {
    var badge = $("#favTabBadge");
    if (!badge) return;
    var n = favCount();
    badge.textContent = n ? "(" + n + ")" : "";
    badge.classList.toggle("on", n > 0);
    var tab = $('.mode-btn[data-mode="total"]');
    if (tab) tab.classList.toggle("has-fav", n > 0);
  }

  function paintFavButtons() {
    $$("[data-fav-mode]").forEach(function (b) {
      var on = C.favoriteHas(S.favorites, b.getAttribute("data-fav"));
      var kind = b.getAttribute("data-fav-kind") || "text";
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.setAttribute("title", on ? "관심표에서 빼기" : "관심표에 담기");
      b.textContent = kind === "check" ? (on ? "☑️" : "☐")
        : kind === "icon" ? (on ? "⭐" : "☆")
        : kind === "wide" ? (on ? "⭐ 담김" : "⭐ 최다 6개 담기")
        : (on ? "⭐ 담김" : "⭐ 담기");
    });
  }

  function refreshFavUI() {
    refreshFavBadge();
    paintFavButtons();
    if (S.mode === "total") { renderFavorites(); return; }
    if (S.mode === "council" && S.committeeResult) renderPicked();
  }

  /* 담기 버튼 클릭은 화면마다 다시 그려지므로 문서 하나에 위임해 둔다 */
  function findFavTrigger(ev, attr) {
    var t = ev && ev.target;
    while (t && t.getAttribute) {
      if (t.getAttribute(attr) != null) return t;
      t = t.parentNode;
    }
    return null;
  }

  function onFavDelegatedClick(ev) {
    var del = findFavTrigger(ev, "data-fav-del");
    if (del) {
      if (ev.preventDefault) ev.preventDefault();
      removeFavorite(del.getAttribute("data-fav-del"));
      return;
    }
    var b = findFavTrigger(ev, "data-fav-mode");
    if (!b) return;
    if (ev.preventDefault) ev.preventDefault();
    var nums = String(b.getAttribute("data-fav-nums") || "").split(",").map(Number);
    toggleFavorite(b.getAttribute("data-fav-mode"), nums, {
      hz: readFavHref(b.getAttribute("data-fav-hz")),
      label: b.getAttribute("data-fav-label") || "",
      source: b.getAttribute("data-fav-source") || "",
      pattern: b.getAttribute("data-fav-pattern") || ""
    });
  }

  function copyFavorites() {
    if (!S.favorites.length) { toast("담은 관심 번호가 없습니다 — 각 메뉴에서 ⭐를 눌러 주세요"); return; }
    copyText(C.favoritesCopyText(S.favorites, { date: favDateText() }));
  }

  function copyFavTop() {
    var freqItems = C.favoritesByMode(S.favorites, "freq");
    if (!freqItems.length) { toast("주파수 메뉴에서 체크(☐)한 줄이 없습니다"); return; }
    copyText(C.favoriteTopCopyText(freqItems, C.LOTTO_PICK));
  }

  /* ══════════ v25 📋 이번 주 관심표 요약 · 💾 백업/복원 ══════════ */
  function favWeekSummaryText() {
    var d = (typeof C.latestDraw === "function") ? C.latestDraw() : null;
    return C.favoritesWeekSummaryText(S.favorites, { date: favDateText(), draw: d });
  }

  function copyFavWeekSummary() {
    if (!S.favorites.length) { toast("담은 관심 번호가 없습니다 — 각 메뉴에서 ⭐를 눌러 주세요"); return; }
    copyText(favWeekSummaryText());
  }

  function setFavBackupStatus(text, kind) {
    var box = $("#favBackupStatus");
    if (box) {
      box.textContent = text || "";
      box.className = "fbp-status" + (kind ? " " + kind : "");
    }
  }

  function renderFavBackupStatus() {
    var box = $("#favBackupStatus");
    if (!box) return;
    var h = C.favoritesHealth();
    box.textContent = "🛡️ 저장된 조합 " + S.favorites.length + "개 · 자동 백업 " + (h.hasBackup ? h.backupCount + "개" : "없음") +
      " · 스냅숏 " + h.snapshotCount + "개" + (h.corruptSaved ? " · ⚠️ 깨진 원본 보존됨" : "");
    box.className = "fbp-status";
  }

  function favBackupFileName() { return "lotto-favorites-" + C.localDateKey(Date.now()) + ".json"; }

  function favBackupDownload(json) {
    try {
      if (typeof Blob === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) return false;
      var blob = new Blob([json], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = favBackupFileName();
      (document.body || document.documentElement).appendChild(a);
      a.click();
      if (a.parentNode) a.parentNode.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 1500);
      return true;
    } catch (e) { return false; }
  }

  /* 💾 백업 저장 — JSON 파일 내려받기 + 클립보드 복사 (파일이 막혀도 클립보드로 남는다) */
  function favBackupSave() {
    if (!S.favorites.length) { toast("백업할 관심 번호가 없습니다"); return ""; }
    var json = C.favoritesExport(S.favorites);
    favBackupDownload(json);
    copyText(json);
    setFavBackupStatus("✅ 백업 " + S.favorites.length + "개를 JSON 파일과 클립보드에 저장했습니다", "ok");
    toast("💾 관심표 백업을 저장했습니다 (" + S.favorites.length + "개)");
    return json;
  }

  function toggleFavBackupPanel(force) {
    var panel = $("#favBackupPanel");
    if (!panel) return false;
    var show = force == null ? !!panel.hidden : !!force;
    panel.hidden = !show;
    if (show) renderFavBackupStatus();
    return show;
  }

  /* 복원 적용 — 깨진 백업이면 기존 목록을 건드리지 않고 그대로 둔다 */
  function applyFavRestore(text, label) {
    var res = C.favoritesImport(text, S.favorites, { mode: "replace" });
    if (!res.ok) {
      setFavBackupStatus("⚠️ " + res.error + " — 지금 관심표 " + S.favorites.length + "개는 그대로 두었습니다", "err");
      toast("⚠️ " + res.error);
      return res;
    }
    if (S.favorites.length) C.favoritesSnapshot(S.favorites, "before-restore");
    S.favorites = res.list;
    C.saveFavorites(S.favorites);
    refreshFavUI();
    setFavBackupStatus("✅ " + (label || "백업") + "에서 " + res.count + "개를 복원했습니다", "ok");
    toast("📥 관심표 " + res.count + "개를 복원했습니다");
    return res;
  }

  function restoreFavFromPanel() {
    var ta = $("#favBackupText");
    return applyFavRestore(ta ? String(ta.value || "") : "", "붙여넣은 백업");
  }

  function restoreFavLastBackup() {
    var r = C.favoritesRestoreFromBackup();
    if (!r.ok) {
      setFavBackupStatus("⚠️ " + r.error, "err");
      toast("⚠️ " + r.error);
      return r;
    }
    S.favorites = r.list;
    refreshFavUI();
    setFavBackupStatus("✅ 최근 자동 백업에서 " + r.count + "개를 되살렸습니다", "ok");
    toast("🕘 최근 백업에서 " + r.count + "개를 되살렸습니다");
    return r;
  }

  function restoreFavFromFile(file) {
    if (!file) return Promise.resolve({ ok: false, error: "파일이 없습니다" });
    if (typeof FileReader === "undefined") {
      setFavBackupStatus("⚠️ 이 브라우저에서는 파일 읽기를 지원하지 않습니다 — 파일 내용을 붙여넣어 주세요", "err");
      return Promise.resolve({ ok: false, error: "FileReader 없음" });
    }
    return new Promise(function (resolve) {
      var fr = new FileReader();
      fr.onload = function () { resolve(applyFavRestore(String(fr.result || ""), "백업 파일")); };
      fr.onerror = function () { setFavBackupStatus("⚠️ 파일을 읽지 못했습니다", "err"); resolve({ ok: false, error: "파일 읽기 실패" }); };
      fr.readAsText(file);
    });
  }

  /* ══════════ v25 🎯 패턴 균형 가드 토글 ══════════ */
  function paintPatternGuard() {
    var b = $("#btnPatternGuard");
    if (!b) return;
    var on = !!S.patternGuard;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.textContent = on ? "🎯 패턴 균형 ON" : "🎯 패턴 균형 OFF";
    b.title = C.PATTERN_GUARD_NOTE;
  }

  function setPatternGuard(on, opts) {
    opts = opts || {};
    S.patternGuard = C.savePatternGuard(!!on);
    paintPatternGuard();
    if (opts.silent !== true) {
      toast(S.patternGuard
        ? "🎯 패턴 균형 ON — 합계 100~175 · 저고 2:4~4:2 · 홀짝 2:4~4:2 · 중복 금지"
        : "🎯 패턴 균형 OFF — 예전처럼 아무 조합이나 뽑습니다");
    }
    return S.patternGuard;
  }

  function togglePatternGuard() { return setPatternGuard(!S.patternGuard); }

  /* ══════════ v26 🔀 위원 분산 가드 토글 (기본 ON) — AI 위원회 3인 쌍별 겹침 ≤ 2 ══════════ */
  function paintDiversityGuard() {
    var b = $("#btnDiversity");
    if (!b) return;
    var on = !!S.diversityGuard;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.textContent = on ? "🔀 위원 분산 ON" : "🔀 위원 분산 OFF";
    b.title = C.RECENT33_DIVERSITY.note;
  }

  function setDiversityGuard(on, opts) {
    opts = opts || {};
    S.diversityGuard = C.saveDiversityGuard(!!on);
    paintDiversityGuard();
    if (opts.silent !== true) {
      toast(S.diversityGuard
        ? "🔀 위원 분산 ON — AI 위원회 3명 쌍별 겹침 최대 2개(고정수 3개 이상은 고정수+2로 완화)"
        : "🔀 위원 분산 OFF — 위원들이 겹쳐도 그대로 둡니다");
    }
    return S.diversityGuard;
  }

  function toggleDiversityGuard() { return setDiversityGuard(!S.diversityGuard); }

  /* 패턴 요약 배지 HTML — 출처(메뉴·룰) + 합계·홀짝·저고·연번 */
  function patternBadgeHtml(nums, opts) {
    opts = opts || {};
    var badge = opts.badge || C.patternBadge(nums);
    if (!badge) return "";
    var guard = opts.guard || null;
    var relaxed = !!(guard && guard.relaxed);
    var src = opts.source ? '<span class="pat-src">' + escapeHtml(opts.source) + '</span> ' : "";
    return '<span class="pat-badge' + (relaxed ? " relaxed" : "") + '">' + src + escapeHtml(badge) +
      (relaxed ? " · ⚠️ 완화" : "") + "</span>" +
      (relaxed && guard.reasons && guard.reasons.length
        ? ' <span class="pat-warn">⚠️ ' + escapeHtml(guard.reasons.join(" · ")) + " 완화 적용</span>" : "");
  }

  /* ── 상단 · 모드 탭 ── */
  function buildModeTabs() {
    var nav = $("#modeTabs");
    nav.innerHTML = "";
    C.TABS.forEach(function (m) {
      var b = el("button", "mode-btn" + (S.mode === m.id ? " on" : "") + (m.id === "total" ? " total" : ""));
      b.type = "button";
      b.setAttribute("data-mode", m.id);
      b.innerHTML = '<span class="m-emoji">' + m.emoji + '</span><span class="m-name">' + m.name +
        '</span><span class="m-tag">' + m.tag + "</span>" +
        (m.id === "total" ? '<span class="m-count" id="favTabBadge"></span>' : "");
      b.addEventListener("click", function () { switchMode(m.id); });
      nav.appendChild(b);
    });
    refreshFavBadge();
  }

  function switchMode(id) {
    if (S.busy) {
      /* v19: 솔페지오 스캔 중이면 먼저 멈추고 탭을 옮긴다(8초를 기다리게 하지 않는다) */
      if (S.solf && S.solf.running) solfeggioStop(true);
      else { toast("발급 중입니다. 잠시만요!"); return; }
    }
    var th = $("#tuneHud");
    if (th) th.hidden = true;
    stopAnim();
    if (S.toad && id !== "toad") S.toad.stop();
    if (id !== "freq") { stopFreqSound(); if (S.solf && S.solf.running) solfeggioStop(true); }
    /* v19: 위원회 탭을 떠나면 솔페지오 심의 자료도 함께 내려둔다 */
    if (id !== "council") {
      S.committeeExtra = null;
      S.committeeSolfeggio = null;
      S.committeePair = null;
      var cs0 = $("#committeeSolfeggio");
      if (cs0) cs0.hidden = true;
      var cp0 = $("#committeePair");
      if (cp0) cp0.hidden = true;
    }
    S.mode = id;
    $$(".mode-btn").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-mode") === id); });
    var m = C.TABS.filter(function (x) { return x.id === id; })[0] ||
      (id === "council" ? { emoji: "🏛️", name: "AI 위원회", tag: "위원회 소집" } : C.MODES[0]);
    var isTotal = id === "total";
    var isBacktest = id === "backtest";
    var isCommittee = id === "committee";   /* v24 🏛️ AI 위원회 단독 탭 — 최근 33회차 · AI 3인 1조합 */
    var isCouncil = id === "council";       /* 구 내부 위원회 원탁 (탭 없음 · 내부 경로) */
    $("#stageTitle").textContent = m.emoji + " " + m.name;
    $("#stageSub").textContent = m.tag;
    /* v11: ⭐ 내 관심표 탭 · v22: 📊 공명 백테스트 탭은 무대·번호판·발급 바 없이 별도 카드만 보여 준다.
       v24: 🏛️ AI 위원회 탭은 최근 33회차 카드 + 번호판(고정수/제외수)만 보여 준다 (무대·결과·하단 바 없음) */
    $("#stageCard").hidden = isTotal || isBacktest || isCommittee;
    $("#totalCard").hidden = !isTotal;
    if ($("#backtestCard")) $("#backtestCard").hidden = !isBacktest;
    if ($("#recent33Card")) $("#recent33Card").hidden = !isCommittee;
    $("#padCard").hidden = isTotal || isBacktest;
    $("#bottomBar").hidden = isTotal || isBacktest || isCommittee;
    if ($("#pairRules")) $("#pairRules").hidden = id !== "pair";
    if ($("#pairCommitteeCard")) $("#pairCommitteeCard").hidden = id !== "pair";
    if (isTotal) {
      $("#hzRow").hidden = true;
      if ($("#hzPlanetRow")) $("#hzPlanetRow").hidden = true;
      $("#freqBoard").hidden = true;
      if ($("#solfeggioCard")) $("#solfeggioCard").hidden = true;
      $("#committeeCard").hidden = true;
      $("#resultCard").hidden = true;
      $("#aiCard").hidden = true;
      $("#accumCard").hidden = true;
      if (S.universe) S.universe.pause();
      if (S.council) S.council.pause();
      if (S.pair) S.pair.pause();
      renderFavorites();
      return;
    }
    if (isBacktest) {
      $("#hzRow").hidden = true;
      if ($("#hzPlanetRow")) $("#hzPlanetRow").hidden = true;
      $("#freqBoard").hidden = true;
      if ($("#solfeggioCard")) $("#solfeggioCard").hidden = true;
      $("#committeeCard").hidden = true;
      $("#resultCard").hidden = true;
      $("#aiCard").hidden = true;
      $("#accumCard").hidden = true;
      if (S.universe) S.universe.pause();
      if (S.council) S.council.pause();
      if (S.pair) S.pair.pause();
      renderPairBacktest();
      return;
    }
    /* v24 🏛️ AI 위원회 — 최근 33회차 · AI 3인 1조합 전용 화면 (⚛️ 1:1 공명과 분리) */
    if (isCommittee) {
      $("#hzRow").hidden = true;
      if ($("#hzPlanetRow")) $("#hzPlanetRow").hidden = true;
      $("#freqBoard").hidden = true;
      if ($("#solfeggioCard")) $("#solfeggioCard").hidden = true;
      $("#committeeCard").hidden = true;
      $("#resultCard").hidden = true;
      $("#aiCard").hidden = true;
      $("#accumCard").hidden = true;
      if (S.universe) S.universe.pause();
      if (S.council) S.council.pause();
      if (S.pair) { S.pair.pause(); stopPairSound(); }
      renderRecent33();
      return;
    }
    $("#hzRow").hidden = id !== "freq";
    if ($("#hzPlanetRow")) $("#hzPlanetRow").hidden = id !== "freq";
    /* v16 🪐 주파수 무대는 작은 태양계가 들어가도록 더 높게 / v17 🛰️ 1:1 공명 무대도 같은 태양계를 품는다 */
    if ($("#stage")) {
      $("#stage").classList.toggle("solar", id === "freq" || id === "pair");
      $("#stage").classList.toggle("pair", id === "pair");
    }
    $("#freqBoard").hidden = id !== "freq";
    if ($("#solfeggioCard")) $("#solfeggioCard").hidden = id !== "freq";
    if (id === "freq") { renderFreqBoard(); renderSolfeggio(); }
    $("#toadWrap").hidden = id !== "toad";
    $("#universeWrap").hidden = id !== "freq";
    /* v14 ⚛️ 1:1 공명 전용 우주 무대 */
    if ($("#pairWrap")) $("#pairWrap").hidden = id !== "pair";
    if ($("#pairFoot")) $("#pairFoot").hidden = id !== "pair";
    if ($("#councilWrap")) $("#councilWrap").hidden = true;
    $("#stageCanvas").style.display = (id === "toad" || id === "freq" || id === "pair") ? "none" : "block";
    $("#committeeCard").hidden = !isCouncil;
    $("#resultCard").hidden = isCouncil;
    $("#aiCard").hidden = isCouncil;
    $("#bottomBar").classList.toggle("committee", isCouncil);
    $("#btnIssue").textContent = issueLabel();
    if (isCouncil) {
      var cst = C.committeeStatus(S.committee);
      $("#stageCounter").innerHTML = "위원 <b>" + cst.count + "</b>명 · " + (cst.demo ? "체험" : "AI");
      setCaption("🏛️ 위원들이 각자 6개를 뽑고, 두 명 이상 겹친 번호를 모읍니다. 키 1개 = 위원 1명입니다.");
      /* v12: 3D AI 원탁 우주 회의장 — WebGL 이 막히면 아래 2D 캔버스 무대 */
      var council = ensureCouncil();
      var use3d = !!(council && S.councilMode === "3d");
      if ($("#councilWrap")) $("#councilWrap").hidden = !use3d;
      $("#stageCanvas").style.display = use3d ? "none" : "block";
      if (use3d) {
        var cm = committeeMembersNow();
        council.setMembers(cm);
        council.idle();
        council.resize();
        council.resume();
        $("#stageSub").textContent = "3D AI 원탁 우주 회의장";
        var cap3 = $("#councilCaption");
        if (cap3) cap3.textContent = "🏛️ 45구체 황금 코어 주위를 " + cm.length + "명의 위원이 공전합니다";
      } else {
        drawCommitteeIdle();
      }
      resetStatus();
      restoreCommitteeCard();
      renderAccum();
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
      $("#stageSub").textContent = S.universeMode === "3d" ? "3D 우주 · 작은 태양계" : "2D 우주 폴백";
      setCaption(defaultCaption("freq"));
      var fc0 = $("#freqCaption");
      if (fc0) fc0.textContent = "☀️ 태양 · 🪐 10개 천체가 126.22~221.23Hz로 공전 중 — 45개 번호가 그 사이를 유영합니다";
      updateEchoBadge();
      var eInfo = C.echoInfo();
      $("#hzNote").textContent = eInfo.active ? "4중 공명 · " + eInfo.short : "파동을 고르고 발급을 누르세요";
      $("#stageCounter").innerHTML = "<b>" + hzLabel(S.hz) + "</b> 공명 대기";
    } else if (id === "pair") {
      /* v14 ⚛️ 1:1 공명 — 직전 회차 6개가 저마다 가장 강하게 공명하는 짝 1개를 찾는 무대 */
      var pu = ensurePair();
      if (pu) {
        pu.resume();
        pu.idle();
        pu.resize();
        $("#viewBadge4").textContent = S.pairMode === "3d" ? "🧊 3D 우주" : "🖼 2D · 크롬에서 열면 3D";
      }
      $("#stageSub").textContent = S.pairMode === "3d" ? "3D 우주 · 태양계 1:1 정밀 스캔" : "2D 우주 폴백 · 태양계";
      setCaption(defaultCaption("pair"));
      updatePairBadge();
      pairHudReset();
      renderPairRuleChips();
      /* 발급 전에도 직전 회차 6개 공이 둘레에 기다리게 한다 */
      var latestPair = C.pairLatest();
      if (pu && latestPair && pu.setSources) pu.setSources(C.cleanResultNumbers(latestPair.nums));
      $("#stageCounter").innerHTML = "최근 <b>" + C.PAIR_ROUNDS + "</b>회차 × <b>" + C.PAIR_CANDIDATE_MAX + "</b>후보 × <b>" + C.PAIR_STEPS + "</b>스텝";
    } else {
      setCaption(defaultCaption(id));
      $("#stageCounter").innerHTML = "후보 <b>45</b> → <b>6</b>";
      drawIdle();
    }
    if (S.universe) {
      if (id === "freq") S.universe.resume();
      else S.universe.pause();
    }
    /* v12: 원탁장도 다른 탭으로 가면 쉰다 — 두 개의 3D 루프가 같이 돌지 않게 */
    if (S.council) S.council.pause();
    /* v14: 1:1 공명 우주 무대도 다른 탭으로 가면 쉰다 */
    if (S.pair && id !== "pair") { S.pair.pause(); stopPairSound(); }
    if (id !== "freq") resetCounterForMode();
    resetStatus();
    /* v7: 이 메뉴에서 뽑았던 번호가 있으면 결과 카드에 그대로 되살린다.
       없으면 다른 메뉴의 번호를 보여 주지 않고 빈 상태 안내만 보여 준다. */
    restoreModeResult(id);
    /* v22 ⚛️ 1:1 공명 — 룰 칩과 화면 안 AI 위원회 심의 패널을 지금 상태에 맞춘다 */
    if (id === "pair") { renderPairRuleChips(); renderPairCommittee(); }
    /* v8: 이 메뉴의 누적 중복 순위 · 누적 기록 리스트를 다시 그린다 */
    renderAccum();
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
    if (id === "freq") return "🌌 45개 번호 행성이 궤도를 따라 계속 뒤섞이며 유영합니다. 첫 항목 🌍🌌 은하×지구(은하 수소선 1,420.4MHz × 지구 슈만 공명 7.83Hz)를 고르면 두 파동만으로 보강 간섭하는 6개를 뽑고, 🪐 행성 칩을 고르면 그 천체의 고유주파수가 은하·지구 위에 겹치며, 여기에 최근 3회차 잔향과 직전 회차 당첨번호의 고유 주파수 코드가 네 번째 파동으로 얹혀 4중 공명을 만듭니다. 아래 🎵 솔페지오 9음계 란에서는 174Hz 근본부터 963Hz 왕관까지 9음을 한 음씩 순서대로 흘려보내며, 여러 음에서 함께 울린 번호를 뽑습니다. 가운데 작은 태양계에서는 ☀️ 태양부터 ♆ 해왕성까지 10개 천체가 제 고유주파수(126.22~221.23Hz)로 공전하며, 행성 칩을 고르면 그 천체가 빛나며 음이 실제로 울립니다.";
    if (id === "anomaly") return "🌪️ 역대 1,253회에서 가장 희귀한 특징을 모아 '통계상 제일 안 나올' 조합을 역추적합니다.";
    if (id === "pair") return "🛰️ 무대 한가운데 작은 태양계가 돌아갑니다 — ☀️ 태양부터 ♆ 해왕성까지 10개 천체가 각자의 고유주파수(126.22~221.23Hz)로 궤도를 그리고, 🌍 지구는 136.10Hz + 슈만 7.83Hz 로 맥동합니다. 그 위에서 최근 9회차 당첨번호 각각 6개가 저마다의 고유 주파수로 파동을 내고, 자기 자신만 뺀 44후보(이월수 허용)를 360스텝 정밀 스캔해 회차마다 6쌍을 락온합니다. 3D 무대는 최신 회차의 스캔을 보여 주고, 아래 결과에는 9회차 전체의 누적 공명 순위와 추천 조합이 모입니다.";
    return "🐸 두꺼비의 온몸에 직전 회차 고유 주파수가 흐릅니다 — 무작위로 골라 삼키되 그 기운을 은은히 탑니다.";
  }
  function resetCounterForMode() {
    if (S.mode === "multi") $("#stageCounter").innerHTML = "후보 <b>45</b> → <b>6</b>";
    if (S.mode === "anomaly") $("#stageCounter").innerHTML = "역대 <b>" + C.defaultStats().N.toLocaleString() + "</b>회 역추적";
    if (S.mode === "freq") $("#stageCounter").innerHTML = "<b>" + hzLabel(S.hz) + "</b> " + hzFamily(S.hz) + " 공명 대기";
    if (S.mode === "pair") $("#stageCounter").innerHTML = "최근 <b>" + C.PAIR_ROUNDS + "</b>회차 × <b>" + C.PAIR_CANDIDATE_MAX + "</b>후보 × <b>" + C.PAIR_STEPS + "</b>스텝";
    if (S.mode === "council") {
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

  /* 평행우주 차원 포탈 — 다중통계 무대의 배경 성운과 회전 고리
     strength 가 커질수록 고리가 빨리 돌고 밝아진다(추첨 중 가속). */
  function drawPortal(ctx, W, H, time, strength) {
    var cx = W / 2, cy = H / 2;
    var s = strength || 0;
    ctx.save();
    var blobs = [[0.3, 0.3, "rgba(110,231,168,0.10)"], [0.72, 0.24, "rgba(255,214,107,0.08)"], [0.55, 0.78, "rgba(80,140,255,0.09)"]];
    for (var b = 0; b < blobs.length; b++) {
      var wob = 1 + 0.10 * Math.sin(time * 0.5 + b * 2.1);
      var bx = (blobs[b][0] + 0.03 * Math.sin(time * 0.33 + b * 1.9)) * W;
      var by = (blobs[b][1] + 0.03 * Math.cos(time * 0.29 + b * 2.7)) * H;
      var rg = ctx.createRadialGradient(bx, by, 2, bx, by, W * 0.45 * wob);
      rg.addColorStop(0, blobs[b][2]);
      rg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = rg;
      ctx.beginPath(); ctx.arc(bx, by, W * 0.45 * wob, 0, Math.PI * 2); ctx.fill();
    }
    ctx.translate(cx, cy);
    ctx.rotate(time * (0.07 + 0.55 * s));
    for (var r = 0; r < 4; r++) {
      ctx.strokeStyle = "rgba(255,214,107," + (0.05 + r * 0.018 + s * 0.09) + ")";
      ctx.lineWidth = r === 3 ? 1.6 : 1;
      ctx.setLineDash(r === 1 ? [6, 8] : (r === 3 ? [1, 5] : [2, 6]));
      ctx.beginPath();
      ctx.ellipse(0, 0, W * (0.28 + r * 0.11), H * (0.24 + r * 0.10), r * 0.42, 0, Math.PI * 2);
      ctx.stroke();
    }
    /* 반대로 도는 성운 소용돌이 — 포탈이 살아 숨쉬는 느낌 */
    ctx.rotate(-time * (0.12 + 0.9 * s));
    for (var a = 0; a < 3; a++) {
      ctx.strokeStyle = "rgba(150,255,205," + (0.06 + 0.05 * Math.sin(time * 1.2 + a)) + ")";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, W * (0.16 + a * 0.05), a * 1.9, a * 1.9 + Math.PI * (0.7 + 0.2 * s));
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
  var LINK_PAIRS = null;

  /* 가까운 공끼리 은은하게 흐르는 에너지 연결선 */
  function drawEnergyLinks(ctx, pts, t, alphaScale) {
    if (!LINK_PAIRS) LINK_PAIRS = C.gridLinkPairs();
    var a0 = alphaScale == null ? 1 : alphaScale;
    ctx.save();
    ctx.lineCap = "round";
    for (var k = 0; k < LINK_PAIRS.length; k++) {
      var pa = pts[LINK_PAIRS[k][0]], pb = pts[LINK_PAIRS[k][1]];
      if (!pa || !pb) continue;
      var flow = 0.5 + 0.5 * Math.sin(t * 1.7 - LINK_PAIRS[k][0] * 0.55);
      var al = (pa.alpha == null ? 1 : pa.alpha) * (pb.alpha == null ? 1 : pb.alpha);
      if (al < 0.05) continue;
      ctx.globalAlpha = (0.07 + 0.13 * flow) * a0 * al;
      ctx.strokeStyle = "#9dffcf";
      ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
      if (flow > 0.55) {
        /* 연결선 위를 흐르는 빛 토막 */
        ctx.globalAlpha = 0.42 * a0 * al * ((flow - 0.55) / 0.45);
        ctx.strokeStyle = "#ffe9b0";
        ctx.lineWidth = 1.1;
        ctx.setLineDash([2.5, 20]);
        ctx.lineDashOffset = -((t * 30 + LINK_PAIRS[k][0] * 6) % 22.5);
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }

  /* 공 뒤에 번지는 빛무리 — 최종 6개가 '강하게 발광'하도록 */
  function drawHalo(ctx, x, y, r, inner, outer) {
    var g = ctx.createRadialGradient(x, y, r * 0.15, x, y, r);
    g.addColorStop(0, inner);
    g.addColorStop(0.55, outer);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }

  function drawIdle() {
    if (S.mode === "multi") return drawMultiIdle();
    if (S.mode === "anomaly") return drawAnomalyIdle();
  }

  /* 🌌 다중통계 대기 — 성운 포탈 위를 45개 공이 부유·유영하며 맥박친다 */
  function drawMultiIdle() {
    if (S.mode !== "multi") return;
    stopAnim();
    var canvas = $("#stageCanvas");
    var env = canvasEnv(canvas), ctx = env.ctx, W = env.W, H = env.H;
    var start = performance.now();
    function frame(now) {
      var t = (now - start) / 1000;
      ctx.clearRect(0, 0, W, H);
      drawStars(ctx, W, H, t);
      drawPortal(ctx, W, H, t, 0.35);
      var pts = [];
      for (var i = 0; i < 45; i++) {
        var n = i + 1;
        var p = C.multiFloatPos(i % 9, Math.floor(i / 9), n, W, H, t);
        p.alpha = S.excluded.indexOf(n) >= 0 ? 0.20 : 0.60 + 0.34 * p.breath;
        pts.push(p);
      }
      drawEnergyLinks(ctx, pts, t, 1);
      for (var j = 0; j < 45; j++) {
        var q = pts[j], m = j + 1;
        var locked = S.fixed.indexOf(m) >= 0;
        var banned = S.excluded.indexOf(m) >= 0;
        drawBallDot(ctx, q.x, q.y, q.r, m, {
          alpha: q.alpha, dim: banned, lock: locked, ban: banned,
          glow: banned ? 0 : q.glow * (locked ? 1.7 : 1),
          glowColor: locked ? "rgba(255,214,107,0.95)" : "rgba(110,231,168,0.85)"
        });
      }
      S.anim = requestAnimationFrame(frame);
    }
    S.anim = requestAnimationFrame(frame);
  }

  /* 🌪️ 이변번호 대기 — 45개 공이 소용돌이 궤도를 입체로 돌고 스파크가 피어오른다 */
  function drawVortexEye(ctx, cx, cy, t, heat) {
    ctx.save();
    var pulse = 0.5 + 0.5 * Math.sin(t * 1.6);
    var rg = ctx.createRadialGradient(cx, cy, 4, cx, cy, 66);
    rg.addColorStop(0, "rgba(255,150,150," + (0.10 + 0.10 * pulse + 0.12 * (heat || 0)) + ")");
    rg.addColorStop(0.55, "rgba(255,90,110,0.05)");
    rg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rg;
    ctx.beginPath(); ctx.arc(cx, cy, 66, 0, Math.PI * 2); ctx.fill();
    for (var k = 0; k < 3; k++) {
      ctx.strokeStyle = "rgba(255,148,148," + (0.10 + 0.09 * k + 0.10 * (heat || 0)) + ")";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, 22 + k * 11, t * (0.9 + k * 0.5), t * (0.9 + k * 0.5) + Math.PI * 1.25);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* 소용돌이의 깔때기 벽과 5겹 궤도 — 공이 어느 궤도를 도는지 눈에 보이게 */
  function drawVortexGuides(ctx, W, H, t, speed, heat) {
    var cx = W / 2, cy = H / 2 - 6;
    var k = C.STAGE_MOTION;
    var yB = cy + 0.30 * H, yT = cy + (0.30 - 0.62) * H;
    var rB = k.vortexBottom * W * 0.5, rT = k.vortexTop * W * 0.5;
    ctx.save();
    var wall = ctx.createLinearGradient(0, yT - 26, 0, yB);
    wall.addColorStop(0, "rgba(255,150,150,0)");
    wall.addColorStop(0.22, "rgba(255,150,150," + (0.10 + 0.08 * (heat || 0)) + ")");
    wall.addColorStop(1, "rgba(255,120,120,0.03)");
    ctx.fillStyle = wall;
    ctx.beginPath();
    ctx.moveTo(cx - rB, yB); ctx.lineTo(cx - rT, yT);
    ctx.lineTo(cx + rT, yT); ctx.lineTo(cx + rB, yB);
    ctx.closePath(); ctx.fill();
    ctx.lineWidth = 1.1;
    for (var r = 0; r < 5; r++) {
      var u = (r + 0.5) / 5;
      var rad = (k.vortexBottom + u * (k.vortexTop - k.vortexBottom)) * W * 0.5;
      var y = cy + (0.30 - u * 0.62) * H;
      ctx.strokeStyle = "rgba(255,190,175," + (0.17 + 0.08 * (heat || 0)) + ")";
      ctx.setLineDash([3, 8]);
      ctx.lineDashOffset = -t * (12 + u * 26) * (speed || 1);
      ctx.beginPath(); ctx.ellipse(cx, y, rad, rad * 0.30, 0, 0, Math.PI * 2); ctx.stroke();
    }
    /* 나선형 회오리 줄기 — 도는 방향이 눈에 보인다 */
    for (var h = 0; h < 4; h++) {
      ctx.strokeStyle = "rgba(255,180,160," + (0.15 + 0.05 * (heat || 0)) + ")";
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 7]);
      ctx.lineDashOffset = -t * 24 * (speed || 1) - h * 9;
      ctx.beginPath();
      for (var q = 0; q <= 24; q++) {
        var uq = 0.06 + (q / 24) * 0.9;
        var rq = (k.vortexBottom + uq * (k.vortexTop - k.vortexBottom)) * W * 0.5;
        var aq = h * (Math.PI / 2) + uq * 3.4 + t * (0.9 + uq * 0.9) * (speed || 1);
        var xq = cx + Math.cos(aq) * rq;
        var yq = cy + (0.30 - uq * 0.62) * H + Math.sin(aq) * rq * 0.30;
        if (q === 0) ctx.moveTo(xq, yq); else ctx.lineTo(xq, yq);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  function drawAnomalyIdle() {
    if (S.mode !== "anomaly") return;
    stopAnim();
    var canvas = $("#stageCanvas");
    var env = canvasEnv(canvas), ctx = env.ctx, W = env.W, H = env.H;
    var start = performance.now();
    function frame(now) {
      var t = (now - start) / 1000;
      ctx.clearRect(0, 0, W, H);
      drawStars(ctx, W, H, t);
      var cx = W / 2, cy = H / 2 - 6;
      drawVortexEye(ctx, cx, cy, t, 0);
      drawVortexGuides(ctx, W, H, t, 1, 0);
      drawVortexSparks(ctx, W, H, t, 1);
      var list = [];
      for (var i = 0; i < 45; i++) {
        var n = i + 1;
        var p = C.vortexPos(i, n, W, H, t, 1);
        p.n = n;
        list.push(p);
      }
      list.sort(function (a, b) { return a.z - b.z; });
      for (var k = 0; k < list.length; k++) {
        var q = list[k];
        var locked = S.fixed.indexOf(q.n) >= 0, banned = S.excluded.indexOf(q.n) >= 0;
        drawBallDot(ctx, q.x, q.y, q.r, q.n, {
          alpha: banned ? q.alpha * 0.35 : q.alpha, dim: banned,
          lock: locked, ban: banned,
          glow: banned ? 0 : 5 + 5 * q.scale * (locked ? 2 : 1),
          glowColor: locked ? "rgba(255,214,107,0.9)" : "rgba(255,150,150,0.75)"
        });
      }
      ctx.save();
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(255,190,190,0.72)";
      ctx.font = "700 9.5px -apple-system, 'Noto Sans KR', sans-serif";
      ctx.fillText("45개 번호 · 저확률 와류", cx, H - 8);
      ctx.restore();
      S.anim = requestAnimationFrame(frame);
    }
    S.anim = requestAnimationFrame(frame);
  }

  function drawVortexSparks(ctx, W, H, t, alphaScale) {
    var a0 = alphaScale == null ? 1 : alphaScale;
    ctx.save();
    for (var s = 0; s < C.STAGE_MOTION.sparkCount; s++) {
      var sp = C.vortexSpark(s, t);
      var pp = C.sparkPos(sp, W, H, t);
      if (pp.alpha <= 0.02) continue;
      ctx.globalAlpha = pp.alpha * a0;
      ctx.fillStyle = s % 4 === 0 ? "#ffd9a0" : (s % 3 === 0 ? "#b9ffe0" : "#ff9d9d");
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 6;
      ctx.beginPath(); ctx.arc(pp.x, pp.y, pp.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.shadowBlur = 0;
    ctx.restore();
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
    else if (S.mode === "council") { st.textContent = "위원회 대기"; un.textContent = C.committeeStatus(S.committee).text; }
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
    var excluded = {};
    (result.excluded || []).forEach(function (n) { excluded[n] = 1; });
    var fixedSet = {};
    (result.fixed || []).forEach(function (n) { fixedSet[n] = 1; });

    var stageIdx = -1;
    var stageT = 0;
    var stageDur = 0.62;
    var phase = "intro";
    var introT = 0;
    var finalAnnounced = false;
    var cutFade = {};
    var dust = [];
    var gather = null;
    var gatherStart = 0;
    var start = performance.now();
    var last = start;

    function floatOf(n, t) {
      return C.multiFloatPos((n - 1) % 9, Math.floor((n - 1) / 9), n, W, H, t);
    }

    /* 탈락한 공이 빛가루로 흩어진다 */
    function burst(n, t) {
      var p = floatOf(n, t);
      for (var k = 0; k < 10; k++) {
        var a = Math.random() * Math.PI * 2;
        var sp = 14 + Math.random() * 62;
        dust.push({
          x: p.x, y: p.y,
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 16,
          life: 1, decay: 0.7 + Math.random() * 0.6,
          r: 0.8 + Math.random() * 2.0,
          c: C.ballColor(n)
        });
      }
      if (dust.length > 260) dust.splice(0, dust.length - 260);
    }

    function setStage(i) {
      stageIdx = i;
      stageT = 0;
      if (i < 0) return;
      var st = stages[i];
      var nowT = (performance.now() - start) / 1000;
      $("#ovStage").textContent = st.title;
      if (st.kind === "universe") $("#ovUniverse").textContent = "우주 " + (st.id === "s3" ? "480" : "1,200");
      else if (st.kind === "final") $("#ovUniverse").textContent = "최종 6";
      else $("#ovUniverse").textContent = "후보 " + st.from;
      $("#stageCounter").innerHTML = "후보 <b>" + st.from + "</b> → <b>" + st.to + "</b>";
      st.cut.forEach(function (n) { cutFade[n] = 0; burst(n, nowT); });
      $("#ovBar1").style.width = Math.round((st.from / 45) * 100) + "%";
      $("#ovBar2").style.width = Math.round((st.to / 45) * 100) + "%";
    }

    function frame(now) {
      var dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      var t = Math.max(0, (now - start) / 1000);
      ctx.clearRect(0, 0, W, H);
      drawStars(ctx, W, H, t);
      var spin = 0.3 + Math.max(0, stageIdx) * 0.22 + (phase === "final" ? 0.45 : 0);
      drawPortal(ctx, W, H, t, spin);

      /* 단계 진행 */
      if (phase === "intro") {
        introT += dt;
        if (introT > 0.36) { phase = "stage"; setStage(0); }
      } else if (phase === "stage") {
        stageT += dt;
        if (stageT > stageDur) {
          if (stageIdx + 1 < stages.length) setStage(stageIdx + 1);
          else {
            phase = "final";
            gatherStart = t;
            gather = result.numbers.map(function (n, i) {
              var p = floatOf(n, t);
              return { n: n, x0: p.x, y0: p.y, to: C.constellationPos(i, result.numbers.length, W, H), ph: C.ballPhase(n) };
            });
          }
        }
      }
      var st = stageIdx >= 0 ? stages[stageIdx] : null;

      /* 45개 공의 부유 위치 */
      var pts = [];
      for (var i = 0; i < 45; i++) {
        var n = i + 1;
        var p = C.multiFloatPos(i % 9, Math.floor(i / 9), n, W, H, t);
        var alpha = 0.55 + 0.38 * p.breath;
        var isCut = st && st.cut.indexOf(n) >= 0;
        var isKept = st && st.kept.indexOf(n) >= 0;
        if (excluded[n]) alpha = 0.13;
        else if (phase === "intro") alpha = 0.55 + 0.30 * p.breath;
        else if (isCut) {
          cutFade[n] = Math.min(1, (cutFade[n] || 0) + dt * 2.6);
          alpha = Math.max(0.05, 1 - cutFade[n]);
        } else if (isKept) alpha = 0.72 + 0.28 * p.breath;
        else if (st) alpha = 0.13;
        if (phase === "final") {
          alpha = result.numbers.indexOf(n) >= 0 ? 0.08 : 0.06;
        }
        p.alpha = alpha;
        pts.push(p);
      }
      drawEnergyLinks(ctx, pts, t, phase === "final" ? 0.5 : 0.9);

      for (var j = 0; j < 45; j++) {
        var q = pts[j], m = j + 1;
        var banned = !!excluded[m];
        var glow = banned ? 0 : q.glow;
        if (phase === "final" && result.numbers.indexOf(m) < 0) glow = 0;
        if (st && st.kind === "final" && st.kept.indexOf(m) >= 0) glow = 16;
        drawBallDot(ctx, q.x, q.y, q.r, m, {
          alpha: q.alpha, dim: banned || (phase === "final" && result.numbers.indexOf(m) < 0),
          lock: !!fixedSet[m], ban: banned,
          glow: glow, glowColor: "rgba(110,231,168,0.85)"
        });
      }

      /* 빛가루 */
      if (dust.length) {
        ctx.save();
        for (var d = dust.length - 1; d >= 0; d--) {
          var dp = dust[d];
          dp.life -= dt * dp.decay;
          if (dp.life <= 0) { dust.splice(d, 1); continue; }
          dp.x += dp.vx * dt; dp.y += dp.vy * dt;
          dp.vx *= 0.985; dp.vy = dp.vy * 0.985 + 6 * dt;
          ctx.globalAlpha = Math.max(0, dp.life) * 0.85;
          ctx.fillStyle = dp.c;
          ctx.shadowColor = dp.c;
          ctx.shadowBlur = 7;
          ctx.beginPath(); ctx.arc(dp.x, dp.y, dp.r * (0.4 + dp.life * 0.8), 0, Math.PI * 2); ctx.fill();
        }
        ctx.shadowBlur = 0;
        ctx.restore();
      }

      /* 최종 6개 — 중앙 별자리로 모여 강하게 발광 */
      if (phase === "final" && gather) {
        var gt = C.easeOutCubic((t - gatherStart) / 0.95);
        ctx.save();
        var rg = ctx.createRadialGradient(W / 2, H / 2, 6, W / 2, H / 2, Math.min(W, H) * 0.34);
        rg.addColorStop(0, "rgba(255,226,150," + (0.10 + 0.10 * gt + 0.04 * Math.sin(t * 5)) + ")");
        rg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = rg;
        ctx.beginPath(); ctx.arc(W / 2, H / 2, Math.min(W, H) * 0.34, 0, Math.PI * 2); ctx.fill();
        ctx.restore();

        var gp = [];
        for (var g = 0; g < gather.length; g++) {
          var it = gather[g];
          var x = it.x0 + (it.to.x - it.x0) * gt;
          var y = it.y0 + (it.to.y - it.y0) * gt;
          gp.push({ x: x, y: y });
        }
        /* 별자리 선 */
        if (gt > 0.35) {
          ctx.save();
          ctx.strokeStyle = "rgba(255,214,107," + (0.25 + 0.20 * Math.sin(t * 4)) + ")";
          ctx.lineWidth = 1.2;
          ctx.shadowColor = "rgba(255,214,107,0.8)";
          ctx.shadowBlur = 9;
          for (var fi = 0; fi < gp.length; fi++) {
            for (var fj = fi + 1; fj < gp.length; fj++) {
              ctx.beginPath(); ctx.moveTo(gp[fi].x, gp[fi].y); ctx.lineTo(gp[fj].x, gp[fj].y); ctx.stroke();
            }
          }
          ctx.restore();
        }
        ctx.save();
        for (var gi = 0; gi < gather.length; gi++) {
          var pulse = 0.5 + 0.5 * Math.sin(t * 5.5 + gather[gi].ph);
          var rr = Math.min(W, H) * 0.058 * (1 + 0.16 * gt + 0.05 * pulse);
          drawHalo(ctx, gp[gi].x, gp[gi].y, rr * 2.6,
            "rgba(255,232,168," + (0.26 + 0.18 * gt + 0.08 * pulse) + ")",
            "rgba(255,190,90," + (0.10 + 0.08 * gt) + ")");
          drawBallDot(ctx, gp[gi].x, gp[gi].y, rr, gather[gi].n, {
            glow: 20 + 22 * gt + 10 * pulse,
            glowColor: "rgba(255,226,150,0.95)"
          });
        }
        ctx.restore();
        if (gt >= 1) {
          ctx.save();
          ctx.strokeStyle = "rgba(255,240,190," + (0.10 + 0.10 * Math.sin(t * 3)) + ")";
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(W / 2, H / 2, Math.min(W * 0.26, H * 0.4) * (1 + 0.05 * Math.sin(t * 2.2)), 0, Math.PI * 2); ctx.stroke();
          ctx.restore();
        }
      }

      if (phase === "final" && !finalAnnounced) {
        finalAnnounced = true;
        setCaption("🌌 다중우주가 수렴했습니다 — " + result.numbers.join(", "));
        if (done) { done(); done = null; }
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
    if (AUD.on) playFreqSound(result.hz);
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
      if (AUD.on) AUD.tail = setTimeout(stopFreqSound, 2200);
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
    var rise = null;
    var revealStart = 0;

    function frame(now) {
      var dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      var t = Math.max(0, (now - start) / 1000);
      ctx.clearRect(0, 0, W, H);
      drawStars(ctx, W, H, t);
      var cx = W / 2, cy = H / 2 - 6;

      if (phase === "scan") {
        t0 += dt;
        if (t0 > 1.6) {
          phase = "reveal";
          revealStart = t;
          rise = result.numbers.map(function (n, i) {
            var p = C.vortexPos(n - 1, n, W, H, t, 2.6);
            return { n: n, x0: p.x, y0: p.y, to: C.constellationPos(i, result.numbers.length, W, H), ph: C.ballPhase(n) };
          });
        }
      }
      var p = phase === "scan" ? Math.min(1, t0 / 1.6) : 1;
      var speed = phase === "scan" ? 1 + 2.1 * p : 1.15;
      var heat = phase === "scan" ? p : 1;

      /* 회오리의 눈 — 가속하면 더 뜨겁게 맥동한다 */
      drawVortexEye(ctx, cx, cy, t, heat);
      drawVortexGuides(ctx, W, H, t, speed, heat);

      /* 스파크 입자 — 탐색 중에는 더 많이, 더 빠르게 피어오른다 */
      drawVortexSparks(ctx, W, H, t, phase === "scan" ? 0.6 + p * 0.9 : 1.1);

      /* 45개 공이 소용돌이 궤도를 입체로 돈다 */
      var list = [];
      var rising = {};
      if (rise) rise.forEach(function (r) { rising[r.n] = 1; });
      for (var i = 0; i < 45; i++) {
        var n = i + 1;
        if (rising[n]) continue;
        var q = C.vortexPos(i, n, W, H, t, speed);
        q.n = n;
        list.push(q);
      }
      list.sort(function (a, b) { return a.z - b.z; });
      for (var k = 0; k < list.length; k++) {
        var b = list[k];
        var banned = S.excluded.indexOf(b.n) >= 0;
        var nearEye = phase === "scan" && Math.hypot(b.x - cx, b.y - cy) < 64;
        var aBall = (banned ? b.alpha * 0.35 : b.alpha) * (phase === "reveal" ? 0.38 : (nearEye ? 0.22 : 1));
        drawBallDot(ctx, b.x, b.y, b.r, b.n, {
          alpha: aBall,
          dim: banned, ban: banned,
          glow: banned ? 0 : 4 + 5 * b.scale,
          glowColor: "rgba(255,150,150,0.7)"
        });
      }

      /* 중앙 확률 링 · 숫자 */
      ctx.save();
      ctx.textAlign = "center";
      if (phase === "scan") {
        ctx.strokeStyle = "rgba(255,255,255,0.08)";
        ctx.lineWidth = 6;
        ctx.beginPath(); ctx.arc(cx, cy, 46, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = "rgba(255,120,120,0.8)";
        ctx.beginPath(); ctx.arc(cx, cy, 46, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p); ctx.stroke();
        ctx.fillStyle = "rgba(255,190,190,0.9)";
        ctx.font = "800 13px -apple-system, 'Noto Sans KR', sans-serif";
        ctx.fillText("탐색 " + Math.round(p * 100) + "%", cx, cy + 4);
        ctx.fillStyle = "rgba(200,225,210,0.7)";
        ctx.font = "600 8px -apple-system, 'Noto Sans KR', sans-serif";
        ctx.fillText("역대 대조", cx, cy + 17);
      } else {
        /* 발견 뒤에는 중앙을 6개 별자리에 내준다 */
        ctx.fillStyle = "rgba(255,214,180,0.95)";
        ctx.font = "800 12px -apple-system, 'Noto Sans KR', sans-serif";
        ctx.fillText("🌪️ 희귀도 상위 " + (result.topPercent || 0.1) + "%", cx, 20);
      }
      ctx.restore();

      /* 탐색 완료 — 희귀 조합 6개가 에너지 링과 함께 중앙에 솟아오른다 */
      if (phase === "reveal" && rise) {
        var rt = t - revealStart;
        ctx.save();
        for (var ring = 0; ring < 3; ring++) {
          var rp = (rt - ring * 0.28);
          if (rp <= 0 || rp > 1.1) continue;
          var rr = 30 + rp * 120;
          ctx.strokeStyle = "rgba(255,205,165," + (0.24 * (1 - rp / 1.1)) + ")";
          ctx.lineWidth = 1.6 * (1 - rp / 1.1) + 0.4;
          ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.restore();

        var gt = C.easeOutCubic(rt / 0.9);
        var gp = [];
        for (var r2 = 0; r2 < rise.length; r2++) {
          var it = rise[r2];
          var rx = it.x0 + (it.to.x - it.x0) * gt;
          var ry = it.y0 + (it.to.y - it.y0) * gt - Math.sin(gt * Math.PI) * 14;
          gp.push({ x: rx, y: ry });
        }
        if (gt > 0.35) {
          ctx.save();
          ctx.strokeStyle = "rgba(255,214,140," + (0.22 + 0.18 * Math.sin(t * 5)) + ")";
          ctx.lineWidth = 1.1;
          ctx.shadowColor = "rgba(255,190,120,0.8)";
          ctx.shadowBlur = 8;
          for (var a = 0; a < gp.length; a++) {
            for (var c2 = a + 1; c2 < gp.length; c2++) {
              ctx.beginPath(); ctx.moveTo(gp[a].x, gp[a].y); ctx.lineTo(gp[c2].x, gp[c2].y); ctx.stroke();
            }
          }
          ctx.restore();
        }
        ctx.save();
        for (var r3 = 0; r3 < rise.length; r3++) {
          var pulse2 = 0.5 + 0.5 * Math.sin(t * 6 + rise[r3].ph);
          var br3 = Math.min(W, H) * 0.050 * (0.7 + 0.3 * gt) * (1 + 0.06 * pulse2);
          drawHalo(ctx, gp[r3].x, gp[r3].y, br3 * 2.6,
            "rgba(255,222,170," + (0.26 + 0.16 * gt + 0.08 * pulse2) + ")",
            "rgba(255,150,110," + (0.10 + 0.08 * gt) + ")");
          drawBallDot(ctx, gp[r3].x, gp[r3].y, br3, rise[r3].n, {
            glow: 14 + 18 * gt + 8 * pulse2,
            glowColor: "rgba(255,200,150,0.95)"
          });
        }
        ctx.restore();
        if (rt > 0.55 && !doneCalled) {
          doneCalled = true;
          setCaption("🌪️ 이변 조합 — " + result.numbers.join(", "));
          $("#stageCounter").innerHTML = "희귀도 <b>상위 " + (result.topPercent || 0.1) + "%</b>";
          $("#ovStage").textContent = "이변 조합 발견";
          $("#ovUniverse").textContent = "발견";
          if (done) { done(); done = null; }
        }
      } else if (phase === "scan") {
        $("#stageCounter").innerHTML = "탐색 <b>" + Math.round(p * 100) + "%</b>";
        setCaption("🌪️ 26,000개 조합을 역대 통계와 대조하며 가장 희귀한 쪽으로 가는 중…");
      }
      S.anim = requestAnimationFrame(frame);
    }
    S.anim = requestAnimationFrame(frame);
  }

  /* ── 우주 주파수 무대 ── */
  function ensureUniverse() {
    if (S.universe) { updateEchoBadge(); return S.universe; }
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
      updateEchoBadge();
    } catch (e) {
      S.universe = null;
      $("#freqCaption").textContent = "무대를 만들지 못했습니다: " + (e && e.message ? e.message : e);
    }
    return S.universe;
  }

  /* ═══════════════ v13: 최근 회차 공명 배지 ═══════════════
     우주 무대 위에 「🎯 1251~1253회 잔향 · 1253회 코드 공명」을 띄워, 지금 네 번째
     파동이 어느 회차에서 왔는지 바로 보이게 한다. */
  function updateEchoBadge() {
    var badge = $("#bgWaveBadge");
    if (!badge) return;
    var info = C.echoInfo();
    badge.textContent = info.badge;
    badge.classList.toggle("echo", !!info.active);
    badge.title = info.text;
  }

  /* ═══════════════ ⚛️ 1:1 공명 우주 무대 (v14) ═══════════════
     직전 회차 6개 공이 우주 바탕 위에 뜨고, 한 번호씩 차분하게 후보를 정밀 스캔한 뒤
     가장 강하게 공명한 공 1개에 빛줄기로 락온한다. WebGL 이 막히면 2D 로 같은 장면. */
  function updatePairBadge() {
    var badge = $("#pairBadge");
    if (!badge) return;
    var d = C.pairLatest();
    if (!d) { badge.textContent = "직전 회차 없음"; return; }
    var nums = C.cleanResultNumbers(d.nums);
    badge.textContent = "🎯 " + d.no + "회 당첨 " + nums.map(C.pad2).join(" · ");
    badge.title = "최신 " + d.no + "회 " + nums.length + "개가 저마다 고유 주파수로 파동을 냅니다 — 최근 " + C.PAIR_ROUNDS + "회차 일괄 스캔 · 은하 1,420.4MHz × 지구 7.83Hz 바탕";
  }

  function pairHudReset() {
    var st = $("#pairStep");
    if (st) st.textContent = "⚛️ 대기 — 발급을 누르면 최근 " + C.PAIR_ROUNDS + "회차를 " + C.PAIR_STEPS + "스텝 정밀 스캔합니다";
    var pct = $("#pairPct");
    if (pct) pct.textContent = "최근 " + C.PAIR_ROUNDS + "회차 × " + C.PAIR_CANDIDATE_MAX + "후보 × " + C.PAIR_STEPS + "스텝";
    var bar = $("#pairBar");
    if (bar) { bar.classList.remove("run"); bar.style.width = "0%"; }
  }

  function ensurePair() {
    if (S.pair) { updatePairBadge(); return S.pair; }
    if (!window.LottoPair) return null;
    var canvas = $("#pairCanvas");
    if (!canvas) return null;
    try {
      S.pair = window.LottoPair.create(canvas, {
        onEvent: function (ev) {
          if (!ev) return;
          if (ev.type === "scan") {
            /* v18 — 스캔마다 그 발신 번호의 공명음이 은은하게 깔린다 */
            playPairScanSound(ev.from);
            $("#ovStage").textContent = "1:1 정밀 스캔";
            $("#ovUniverse").textContent = (ev.index + 1) + "/" + ev.total;
            var st = $("#pairStep");
            if (st) st.textContent = "🔎 " + (ev.index + 1) + "/" + ev.total + " · 최신 " + C.pad2(ev.from) + "번의 짝 정밀 스캔";
            var bar = $("#pairBar");
            if (bar) { bar.classList.remove("run"); bar.style.width = "0%"; void bar.offsetWidth; bar.classList.add("run"); }
            var pct = $("#pairPct");
            if (pct) pct.textContent = ev.candidates + "후보 × " + ev.steps + "스텝";
            setCaption("🔎 " + (ev.index + 1) + "번째 — 최신 회차 " + C.pad2(ev.from) + "번이 낸 파동과 후보 " +
              ev.candidates + "개의 공명을 " + ev.steps + "스텝씩 끝까지 훑는 중입니다… (최근 " + C.PAIR_ROUNDS + "회차를 차례로 스캔합니다)");
          } else if (ev.type === "lock") {
            /* v18 — 짝이 정해지는 순간, 그 짝의 배음이 겹친 밝은 한 방 */
            playPairLockSound(ev.from, ev.to);
            $("#ovStage").textContent = "🔒 락온";
            $("#ovUniverse").textContent = (ev.index + 1) + "/" + ev.total + " 락온";
            var st2 = $("#pairStep");
            if (st2) st2.textContent = "🔒 " + (ev.index + 1) + "/" + ev.total + " · " + C.pad2(ev.from) + " → " + C.pad2(ev.to);
            var pct2 = $("#pairPct");
            if (pct2) pct2.textContent = ev.pct.toFixed(1) + "%";
            setCaption("🔒 " + C.pad2(ev.from) + "번의 짝은 " + C.pad2(ev.to) + "번 — 공명도 " + ev.pct.toFixed(1) +
              "% (2위 " + C.pad2(ev.runnerUp) + "번 " + ev.runnerPct.toFixed(1) + "%보다 " + ev.margin.toFixed(1) + "%p 강함)");
          } else if (ev.type === "done") {
            $("#ovUniverse").textContent = "6쌍 락온";
            /* 스캔이 끝나면 마지막 울림도 깔끔히 걷어 낸다 */
            stopPairSound();
            setCaption("✅ 최신 회차 6쌍 모두 락온 — 아래 발급 결과에서 최근 " + C.PAIR_ROUNDS + "회차 1:1 공명 결과·누적 순위·추천 조합을 확인하세요.");
          }
        }
      });
      S.pairMode = S.pair.mode;
      var b = $("#viewBadge4");
      if (b) {
        b.textContent = S.pairMode === "3d" ? "🧊 3D 우주" : "🖼 2D · 크롬에서 열면 3D";
        b.classList.toggle("fallback", S.pairMode !== "3d");
        b.title = S.pairMode === "3d" ? "3D 우주 무대 · 손가락으로 돌리고 두 손가락으로 줌"
          : "2D 폴백 — 이 브라우저는 WebGL 이 막혀 있습니다. 크롬에서 열면 3D로 보입니다.";
      }
      updatePairBadge();
    } catch (e) {
      S.pair = null; S.pairMode = "2d";
      var capE = $("#stageCaption");
      if (capE) capE.textContent = "무대를 만들지 못해 2D로 그립니다: " + (e && e.message ? e.message : e);
    }
    return S.pair;
  }

  function animatePair(result, done) {
    var pair = ensurePair();
    if (!pair) { done && done(); return; }
    $("#pairWrap").hidden = false;
    $("#stageCanvas").style.display = "none";
    pairHudReset();
    stopPairSound();
    setTimeout(function () {
      pair.resize();
      pair.play(result, function () { done && done(); });
    }, 120);
  }

  /* ═══════════════ 🏛️ AI 원탁 우주 회의장 (v12) ═══════════════ */
  function ensureCouncil() {
    if (S.council) return S.council;
    if (!window.LottoCouncil) return null;
    var canvas = $("#councilCanvas");
    if (!canvas) return null;
    try {
      S.council = window.LottoCouncil.create(canvas, {
        onEvent: function (ev) {
          if (!ev) return;
          if (ev.type === "summon") {
            $("#ovStage").textContent = "위원회 소집";
            $("#ovUniverse").textContent = "에너지 집중";
          } else if (ev.type === "reveal") {
            var cc = $("#councilCaption");
            if (cc) cc.textContent = "✨ 공통 번호 " + ((ev.common && ev.common.dupes) ? ev.common.dupes.length : 0) + "개 — 황금 링이 빛났습니다";
          }
        }
      });
      S.councilMode = S.council.mode;
      /* WebGL 이 막혀 2D 로 만든 원탁장은 화면에 쓰지 않는다 → 루프를 재워 둔다 */
      if (S.councilMode !== "3d" && S.council.pause) S.council.pause();
      var b = $("#viewBadge3");
      if (b) {
        b.textContent = S.councilMode === "3d" ? "🧊 3D 우주 회의장" : "🖼 2D · 크롬에서 열면 3D";
        b.classList.toggle("fallback", S.councilMode !== "3d");
        b.title = S.councilMode === "3d" ? "3D 원탁 우주 회의장 · 손가락으로 돌리고 두 손가락으로 줌"
          : "2D 폴백 — 이 브라우저는 WebGL 이 막혀 있습니다. 크롬에서 열면 3D로 보입니다.";
      }
    } catch (e) {
      S.council = null; S.councilMode = "2d";
      var cap = $("#councilCaption");
      if (cap) cap.textContent = "무대를 만들지 못해 2D로 그립니다: " + (e && e.message ? e.message : e);
    }
    return S.council;
  }

  /* 3D 원탁장이 살아 있을 때만 돌려준다 — WebGL 이 막히면 기존 2D 캔버스 무대를 쓴다 */
  function committeeCouncil() {
    return (S.council && S.councilMode === "3d") ? S.council : null;
  }

  /* ═══════════════ 🏛️ AI 위원회 (v3) ═══════════════ */

  function issueLabel() { return S.mode === "council" ? "🗳️ 위원회 소집" : (S.mode === "pair" ? "⚛️ 1:1 정밀 스캔" : "🎰 번호 발급"); }

  function committeeMembersNow() {
    return C.committeeMembers(S.committee, { demoCount: S.demoCount });
  }

  /* 설정 시트의 키 입력값을 지금 읽어 S.committee 에 반영한다.
     · 저장 버튼을 누르지 않고 소집해도 방금 붙여넣은 키를 쓴다
     · 다른 선택(제공사·관점) 때문에 시트가 다시 그려져도 입력 중이던 키가 날아가지 않는다 */
  function syncCommitteeKeysFromDom() {
    var changed = false;
    $$("[data-ckey]").forEach(function (inp) {
      var i = Number(inp.getAttribute("data-ckey"));
      if (!S.committee.slots[i]) return;
      var v = readSecretInput(inp);
      if (v === null) return;               /* ••• 로 가려진 값이면 저장된 키를 지키다 */
      if (v !== S.committee.slots[i].key) { S.committee.slots[i].key = v; changed = true; }
    });
    if (changed) C.saveCommittee(S.committee);
    return changed;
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

  function drawCouncilCore2D(ctx, cx, cy, t, R) {
    var pulse = 0.5 + 0.5 * Math.sin(t * 1.6);
    var halo = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.9);
    halo.addColorStop(0, "rgba(255,224,140," + (0.32 + pulse * 0.12) + ")");
    halo.addColorStop(0.5, "rgba(110,231,168," + (0.12 + pulse * 0.06) + ")");
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(cx, cy, R * 1.9, 0, Math.PI * 2); ctx.fill();
    var core = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R);
    core.addColorStop(0, "rgba(255,250,225,0.98)");
    core.addColorStop(0.45, "rgba(255,214,107,0.92)");
    core.addColorStop(1, "rgba(26,120,86,0.85)");
    ctx.fillStyle = core;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    /* 45개 번호 — 세 겹 궤도가 서로 반대 방향으로 자전한다 */
    for (var n = 1; n <= 45; n++) {
      var ring = n % 3;
      var rr = R * (1.16 + ring * 0.30);
      var dir = ring % 2 ? -1 : 1;
      var a = (n / 45) * Math.PI * 2 * (ring + 1) + t * (0.55 + ring * 0.28) * dir;
      ctx.globalAlpha = 0.5 + 0.5 * (0.5 + 0.5 * Math.sin(a + t * 0.6));
      ctx.fillStyle = C.ballColor(n);
      ctx.beginPath(); ctx.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.52, 2.1 + (n % 3) * 0.4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawCommitteeIdle() {
    if (S.mode !== "council") return;
    if (committeeCouncil()) return;              /* 3D 원탁장이 살아 있으면 2D는 쉰다 */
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
      /* 원탁이 은은히 숨 쉬듯 — 테두리와 빛이 천천히 부풀었다 가라앉는다 */
      var breathe = 0.5 + 0.5 * Math.sin(t * 1.15);
      ctx.save();
      var halo = ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.min(W, H) * 0.42);
      halo.addColorStop(0, "rgba(255,214,107," + (0.06 + 0.05 * breathe) + ")");
      halo.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(cx, cy, Math.min(W, H) * 0.42, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(255,214,107," + (0.26 + 0.16 * breathe) + ")";
      ctx.lineWidth = 2;
      ctx.fillStyle = "rgba(255,214,107," + (0.04 + 0.03 * breathe) + ")";
      var br = 1 + 0.02 * breathe;
      ctx.beginPath(); ctx.ellipse(cx, cy, W * 0.39 * br, H * 0.32 * br, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = "rgba(110,231,168," + (0.12 + 0.10 * (1 - breathe)) + ")";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(cx, cy, W * 0.30 * (2 - br), H * 0.24 * (2 - br), 0, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      /* v12: 45구체 황금 코어 홀로그램 */
      drawCouncilCore2D(ctx, cx, cy, t, Math.min(W, H) * 0.115);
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
      ctx.font = "800 12px -apple-system, 'Noto Sans KR', sans-serif";
      ctx.fillText(members.length + "인 위원회", cx, cy + Math.min(W, H) * 0.115 + 17);
      ctx.fillStyle = "rgba(190,220,203,0.75)";
      ctx.font = "600 9px -apple-system, 'Noto Sans KR', sans-serif";
      ctx.fillText("각자 6개 · 공통 번호 집계", cx, cy + Math.min(W, H) * 0.115 + 29);
      ctx.restore();
      S.anim = requestAnimationFrame(frame);
    }
    S.anim = requestAnimationFrame(frame);
  }

  function animateCommittee(result, done) {
    stopAnim();
    var council = committeeCouncil();
    if (council) {
      /* v12: 3D 원탁장 — 위원 오브가 코어로 광선을 쏘며 빨리 돌고, 끝나면 공통 번호 링이 빛난다 */
      overlayHtml("committee");
      var cm = result.members;
      var cn = result.common;
      council.summon(cm, cn, function () {
        setCaption("🏛️ " + result.note + " — 공통 번호 " + cn.dupes.length + "개를 모았습니다.");
        $("#stageCounter").innerHTML = "위원 <b>" + cm.length + "</b>명 · 공통 <b>" + cn.dupes.length + "</b>개";
        $("#ovStage").textContent = "위원회 집계 완료";
        $("#ovUniverse").textContent = "공통 " + cn.dupes.length + "개";
        if (done) { done(); done = null; }
      });
      return;
    }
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
    var st = C.committeeMemberStatus(m);
    var modelLine = m.demo ? "내장 엔진" : ((m.providerLabel || "") + (m.model ? " · " + m.model : ""));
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
      /* v18 — 이 위원이 진짜 AI 로 답했는지(✅) / 실패해 내장으로 대체됐는지(⚠️ + 사유) */
      '<span class="cm-status ' + st.state + '" title="' + escapeHtml(st.badge) + '">' + escapeHtml(st.badge) + '</span>' +
      '<span class="cm-ai"><i style="background:' + m.providerColor + '"></i>' + escapeHtml(modelLine) + "</span>" +
      '<button type="button" class="cm-check' + (picked ? " on" : "") + '" data-pickmember="' + m.index + '">' +
      (picked ? "✓ 골랐음" : "이 조합 체크") + "</button>" +
      favBtnHtml("committee", m.numbers, {
        label: m.index + "번 " + m.name, kind: "icon", cls: "cm-fav",
        source: "🏛️ AI 위원회 · " + (m.name || (m.index + "번")), pattern: m.patternBadge || C.patternBadge(m.numbers)
      }) + "</div>" +
      '<div class="cm-balls">' + nums + "</div>" +
      '<div class="cm-pat">' + patternBadgeHtml(m.numbers, { badge: m.patternBadge, guard: m.patternGuard }) + "</div>" +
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
    var favOn = ready && C.favoriteHas(S.favorites, C.favoriteEntry("committee", S.picked, { label: "내 6개" }));
    box.innerHTML = '<div class="cm-pick-head"><b>🙋 내 6개</b><span>' + S.picked.length +
      '/6</span>' + (ready ? '<span class="cm-ready">완성!</span>' : '') + "</div>" +
      '<div class="cm-pick-balls">' + slots + "</div>" +
      '<div class="cm-pick-actions">' +
      '<button type="button" id="btnPickCopy"' + (S.picked.length ? "" : " disabled") + ">📋 복사</button>" +
      '<button type="button" id="btnPickSave"' + (ready ? "" : " disabled") + ">💾 내역 저장</button>" +
      '<button type="button" id="btnPickFav" class="pick-fav' + (favOn ? " on" : "") + (ready ? "" : " disabled") + '"' + (ready ? "" : " disabled") + ">" +
      (favOn ? "⭐ 담김" : "⭐ 내 6개 담기") + "</button>" +
      '<button type="button" id="btnPickClear"' + (S.picked.length ? "" : " disabled") + ">지우기</button>" +
      "</div>" +
      '<p class="hint">번호 공을 탭하면 하나씩, 「이 조합 체크」를 누르면 6개를 한 번에 담습니다.</p>';
    $("#btnPickCopy").addEventListener("click", copyPicked);
    $("#btnPickSave").addEventListener("click", savePicked);
    $("#btnPickFav").addEventListener("click", function () {
      if (S.picked.length !== 6) { toast("6개를 다 고른 뒤 담아 주세요"); return; }
      toggleFavorite("committee", S.picked, { label: "내 6개" });
    });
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

  /* ══════════ v7: 메뉴별 마지막 발급 결과 저장·복원 ══════════
     메뉴를 오갈 때마다 결과 카드가 모든 메뉴의 마지막 결과를 따로 기억한다.
     새로고침(localStorage) 뒤에도 같다. */
  function rememberModeResult(res) {
    if (!res || !res.mode) return;
    S.modeResults = C.modeResultsPut(S.modeResults, res.mode, res);
    C.saveModeResults(S.modeResults);
  }

  function rememberModeAI(mode, text, meta) {
    if (!text) return;
    /* v8: 메뉴별 AI 해설은 전용 저장소(lotto_mode_ai_v1)에 따로 둔다 — 탭을 오가도 안 섞인다 */
    S.modeAI = C.modeAIPut(S.modeAI, mode, text, meta);
    C.saveModeAI(S.modeAI);
    var res = C.modeResultsGet(S.modeResults, mode);
    if (res) {
      res.ai = String(text).slice(0, 4000);
      res.aiMeta = meta || "";
      S.modeResults = C.modeResultsPut(S.modeResults, mode, res);
      C.saveModeResults(S.modeResults);
    }
  }

  /* 지금 보고 있는 탭의 최신 발급 결과 — 전역 last 가 아니라 메뉴별 저장본을 쓴다 */
  function currentModeResult(mode) {
    return C.modeResultsGet(S.modeResults, mode);
  }

  /* 새 번호를 발급했으면 그 메뉴의 예전 해설은 지운다 — 어제 번호를 해설한 글이 남지 않게 */
  function clearModeAI(mode) {
    if (!C.modeAIGet(S.modeAI, mode)) return;
    S.modeAI = C.modeAIClear(S.modeAI, mode);
    C.saveModeAI(S.modeAI);
  }

  function fillToadTray(nums) {
    var tray = $("#toadTray");
    if (!tray) return;
    tray.style.display = "flex";
    tray.classList.toggle("tray-3d", S.toadMode === "3d");
    tray.innerHTML = "";
    for (var i = 0; i < 6; i++) {
      var n = (nums || [])[i];
      var s = el("span", "mini-ball slot", n ? String(n) : "?");
      if (n) { s.style.background = C.ballColor(n); s.style.color = C.ballTextColor(n); }
      else s.style.background = "rgba(255,255,255,0.08)";
      tray.appendChild(s);
    }
  }

  function restoreModeResult(id) {
    var res = C.modeResultsGet(S.modeResults, id);
    if (!res) {
      S.last = null;
      S.lastItemId = null;
      renderResultEmpty(id);
      return null;
    }
    S.last = res;
    S.lastItemId = res.itemId || null;
    renderResult(res);
    renderAIForMode(id);
    if (id === "toad" && res.games && res.games[0]) {
      fillToadTray(res.games[0].numbers);
      $("#stageCounter").innerHTML = "배출 <b>6</b> / 6";
      setCaption("🐸 이 메뉴에서 지난번에 배출한 번호입니다 — " + res.games[0].numbers.join(", "));
    }
    return res;
  }

  function renderResultEmpty(id) {
    var e = C.modeEmptyState(id);
    $("#resultMeta").textContent = "아직 없음";
    $("#resultBody").innerHTML = '<div class="result-empty">' +
      '<span class="re-ico" aria-hidden="true">' + e.emoji + "</span>" +
      '<span class="re-title">' + escapeHtml(e.title) + "</span>" +
      '<span class="re-hint">' + escapeHtml(e.hint) + "</span></div>";
    $("#resultActions").hidden = true;
    /* 이 메뉴에서 뽑은 번호가 없으면 AI 해설도 그 메뉴 기준 안내만 보여 준다 */
    renderAIForMode(id);
  }

  function noKeyAiHtml() {
    return '<div class="empty-state">⚙️ 에 API 키를 넣으면 AI가 이 번호를 직접 해설합니다. ' +
      "지금은 내장 통계 엔진 결과만 보여 주는 중입니다.</div>";
  }

  /* 이 메뉴에서 받은 AI 해설만 보여 준다 — 다른 메뉴의 해설은 절대 재사용하지 않는다 */
  function renderAIForMode(id) {
    if (id === "total") { renderTotalAI(); return; }
    var res = currentModeResult(id);
    var saved = C.modeAIGet(S.modeAI, id);
    $("#aiProviderLabel").textContent = providerLabel();
    if (!res) {
      $("#aiActions").hidden = true;
      $("#aiBody").innerHTML = '<div class="empty-state">이 메뉴에서 번호를 발급하면 여기에 AI 해설이 나옵니다. 다른 메뉴의 해설은 보여 주지 않아요.</div>';
      return;
    }
    $("#aiActions").hidden = false;
    if (saved) {
      $("#aiBody").innerHTML = '<div class="ai-text">' + escapeHtml(saved.text) +
        '<span class="ai-model">' + escapeHtml(saved.meta || providerLabel()) + " · " +
        C.LOTTO_DISCLAIMER + "</span></div>";
      $("#aiProviderLabel").textContent = saved.meta ? saved.meta.split(" · ")[0] : providerLabel();
      return;
    }
    if (!C.anyKeyReady(S.keys)) { $("#aiBody").innerHTML = noKeyAiHtml(); return; }
    $("#aiBody").innerHTML = '<div class="empty-state">🤖 위의 <b>AI 해설 받기</b>를 누르면 ' +
      escapeHtml(C.MODE_LABEL[id] || "이 메뉴") + " 에서 방금 뽑은 번호를 AI가 해설합니다.</div>";
  }

  function renderRestoredAI(id, res) {
    void res;
    renderAIForMode(id);
  }

  function setCommitteeStatusLine(text, state) {
    var el2 = $("#committeeStatus");
    if (!el2) return;
    el2.hidden = !text;
    el2.textContent = text || "";
    el2.className = "committee-status" + (state ? " " + state : "");
  }

  function showCommitteeEmpty() {
    S.committeeResult = null;
    $("#committeeCard").hidden = false;
    $("#committeeMeta").textContent = "아직 소집 전";
    setCommitteeStatusLine("", "");
    $("#committeePicked").hidden = true;
    $("#committeeCommon").hidden = true;
    var solE = $("#committeeSolfeggio"); if (solE) solE.hidden = true;
    var pairE = $("#committeePair"); if (pairE) pairE.hidden = true;
    $("#committeeTable").innerHTML = '<div class="cm-empty">🏛️ 아직 이 메뉴에서 발급한 번호가 없어요 —<br>아래 <b>🗳️ 위원회 소집</b>을 눌러 위원들을 불러 보세요.</div>';
  }

  /* 위원회 탭으로 돌아왔을 때 — 그 위원회 결과표·공통 번호 체크사항을 그대로 복원 */
  function restoreCommitteeCard() {
    var res = S.committeeResult || C.modeResultsGet(S.modeResults, "committee");
    if (!res) { showCommitteeEmpty(); return null; }
    renderCommittee(res, { keepPicked: true });
    var cst = C.committeeStatus(S.committee);
    $("#stageCounter").innerHTML = "위원 <b>" + cst.count + "</b>명 · 공통 <b>" + res.common.dupes.length + "</b>개";
    setCaption("🏛️ 이 메뉴에서 지난번에 소집한 위원회입니다 — " + res.note +
      " · 공통 번호 " + res.common.dupes.length + "개");
    return res;
  }

  function renderCommittee(res, opts) {
    opts = opts || {};
    var same = S.committeeResult === res;
    S.committeeResult = res;
    if (!same) {
      S.picked = [];
      S.pickedMember = 0;
    }
    $("#committeeCard").hidden = false;
    $("#committeeMeta").textContent = res.note + (res.demo ? " · 체험(데모)" : "") + " · 공통 " + res.common.dupes.length + "개";
    /* v19 — 솔페지오 반응을 안고 소집된 위원회인지 표 위에 한 줄 */
    var solBox = $("#committeeSolfeggio");
    if (solBox) {
      var solSrc = res.forSolfeggio ? S.committeeSolfeggio : null;
      solBox.hidden = !res.forSolfeggio;
      if (res.forSolfeggio) {
        solBox.innerHTML = "🎵 솔페지오 9음계 반응을 함께 심의한 결과입니다 — " +
          (solSrc ? "최다 <b>" + solSrc.numbers.map(C.pad2).join(" · ") + "</b> · " : "") +
          "위원들이 9단계 반응 표를 각자 관점으로 해석해 6개를 뽑았습니다";
      }
    }
    /* v21 ⚛️ 최근 9회차 1:1 공명 조합을 핵심 재료로 심의했을 때의 안내 */
    var pairBox = $("#committeePair");
    if (pairBox) {
      var pInfo = res.pairInfo || (S.committeePair ? {
        count: S.committeePair.count, latest: S.committeePair.latest, earliest: S.committeePair.earliest,
        totalPairs: S.committeePair.totalPairs, avgPct: S.committeePair.avgPct,
        topNumbers: S.committeePair.topNumbers, recommended: S.committeePair.recommended
      } : null);
      pairBox.hidden = !(res.forPair && pInfo);
      if (res.forPair && pInfo) {
        pairBox.innerHTML = "⚛️ 최근 " + pInfo.count + "회차(" + pInfo.earliest + "~" + pInfo.latest + "회) 1:1 공명 조합을 핵심 재료로 심의한 결과입니다 — 최다 공명 <b>" +
          (pInfo.topNumbers || []).map(C.pad2).join(" · ") + "</b> · 평균 <b>" + (Number(pInfo.avgPct) || 0).toFixed(1) + "%</b>" +
          ((pInfo.recommended && pInfo.recommended.length) ? " · 엔진 추천 <b>" + pInfo.recommended.map(C.pad2).join(" · ") + "</b>" : "");
      }
    }
    $("#committeeTable").innerHTML = res.members.map(function (m) { return committeeRowHtml(m, res.common); }).join("");
    bindCommitteeTable();
    renderPicked();
    renderCommitteeCommon(res);
    /* v18 — “3명 중 2명 AI 성공 · 1명 실패(Gemini 할당량 초과)” 요약 */
    var sum = C.committeeStatusSummary(res.members);
    var anyFail = res.members.some(function (m) { return !m.demo && !m.ai; });
    setCommitteeStatusLine(sum, anyFail ? "warn" : "ok");
    $("#resultMeta").textContent = res.note + " · " + sum;
    $("#aiProviderLabel").textContent = "위원회";
  }

  function issueCommittee() {
    if (S.busy) return;
    /* 설정에서 방금 붙여넣은 키가 저장 전이라도 그 키로 소집한다 */
    syncCommitteeKeysFromDom();
    var sel = C.normalizeSelection(S.fixed, S.excluded);
    if (!sel.ok) { toast(sel.message); return; }
    S.fixed = sel.fixed; S.excluded = sel.excluded; renderPad();
    var members = committeeMembersNow();
    if (!members.length) { openSettings(); toast("위원 슬롯에 API 키를 넣어 주세요"); return; }
    /* v21 ⚛️ 최근 9회차 1:1 공명 조합을 기본 재료로 — 1:1 공명 화면에서 방금 스캔한 결과가
       있으면 그대로, 없으면 최신 회차 기준으로 자동 계산해 위원 프롬프트에 싣는다 */
    var pairNine = S.committeePair || null;
    if (!pairNine) {
      var lastP = pairNineFromMode();
      if (lastP && lastP.latest === C.defaultStats().latestNo) pairNine = lastP;
      else pairNine = defaultPairNine(sel);
    }
    S.busy = true;
    var btn = $("#btnIssue");
    btn.classList.add("busy"); btn.disabled = true; btn.textContent = "🗳️ 소집 중…";
    $("#committeeCard").hidden = false;
    $("#committeeMeta").textContent = members.length + "인 위원회 소집 중…";
    $("#committeePicked").hidden = true;
    $("#committeeCommon").hidden = true;
    $("#committeeTable").innerHTML = members.map(function (m) {
      /* v18 — 실행 도중에도 누가 아직 호출 중인지 한눈에 */
      return '<div class="cm-row" data-member="' + m.index + '">' +
        '<div class="cm-top"><span class="cm-no">' + m.index + '</span>' +
        '<span class="cm-persp">' + m.emoji + ' ' + escapeHtml(m.name) + '</span>' +
        '<span class="cm-status waiting">⏳ ' + escapeHtml(m.providerLabel || "AI") + ' 호출 중…</span></div>' +
        '<div class="cm-balls"><span class="cm-wait-ball">···</span></div></div>';
    }).join("");
    setCommitteeStatusLine(members.length + "명 위원 호출 중… 끝나면 위원별 ✅ 정상 / ⚠️ 내장 대체가 표시됩니다", "busy");
    $("#stageCounter").innerHTML = "위원 <b>" + members.length + "</b>명 소집";
    setCaption("🏛️ " + members.length + "인 위원회가 각자 관점으로 6개를 뽑고 있습니다…");
    /* v12: 소집이 시작되면 3D 원탁장이 먼저 빨라지고 코어로 광선을 뻗는다 */
    var summonRoom = committeeCouncil();
    if (summonRoom) {
      summonRoom.setMembers(members);
      summonRoom.beginSummon();
    }
    var fail = function (msg) {
      S.busy = false;
      btn.classList.remove("busy"); btn.disabled = false; btn.textContent = issueLabel();
      $("#committeeTable").innerHTML = '<div class="cm-wait">⚠️ ' + escapeHtml(msg || "위원회 소집에 실패했습니다") + "</div>";
      setCommitteeStatusLine("⚠️ " + (msg || "위원회 소집 실패"), "warn");
      if (summonRoom) summonRoom.idle();
      toast(msg || "위원회 소집에 실패했습니다");
    };
    C.runCommittee({
      stats: C.defaultStats(),
      committee: S.committee,
      demoCount: S.demoCount,
      fixed: sel.fixed,
      excluded: sel.excluded,
      patternGuard: S.patternGuard,
      /* v21 ⚛️ 최근 9회차 1:1 공명 조합을 위원 프롬프트의 핵심 자료로 싣는다 */
      pairNine: pairNine,
      /* v19 🎵 솔페지오 결과를 안고 소집됐으면 9음계 반응 표를 위원 프롬프트에 싣는다 */
      extra: S.committeeExtra || [],
      seed: Date.now() + "|" + Math.random()
    }).then(function (res) {
      if (!res.ok) { fail(res.message); return; }
      renderCommittee(res);
      rememberModeResult(res);
      rememberModeHistory(res);
      animateCommittee(res, function () {
        S.busy = false;
        btn.classList.remove("busy"); btn.disabled = false; btn.textContent = issueLabel();
      });
    }).catch(function (err) { fail(err && err.message ? err.message : "위원회 소집 실패"); });
  }

  /* ── 결과 카드 ── */
  /* 🌀 v15 프랙탈 조율 카드 — AI(또는 내장 엔진)가 어느 층에서 어떤 숫자를 잡았는지 */
  function tunePanelEl(t, res) {
    var card = el("div", "tune-card " + (t.source === "ai" ? "ai" : "local"));
    var w = t.weights || C.fractalWeights();
    var e = t.energies || null;
    var who = t.source === "ai" ? "🤖 AI 실시간 조율" : "🌀 내장 프랙탈 엔진";
    var model = t.model || t.providerLabel || (t.source === "ai" ? "AI" : "프랙탈 파동 엔진");
    var head = '<div class="tc-head"><span class="tc-title">' + who + ((res && res.games && res.games.length > 1) ? ' <i class="tc-multi">1게임</i>' : '') + '</span>' +
      '<span class="tc-model">' + escapeHtml(model) + (t.keySource ? " · " + escapeHtml(t.keySource) : "") + (t.fallbackModel ? " · 무료 한도 우회" : "") + '</span></div>';
    /* v18 — 어느 제공사·모델·키로 조율됐는지(실패면 키별 사유) 카드 맨 위에 한 줄 */
    var routeText = String(t.route || C.tuneRouteDetail(t) || "");
    var route = routeText ? '<div class="tc-route ' + (t.source === "ai" ? "ok" : "fail") + '">' +
      escapeHtml(routeText) + '</div>' : "";
    var layers = '<div class="tc-layers">' +
      '<span class="tc-layer micro"><b>미시</b><i>' + Math.round((w.micro || 0) * 100) + '%</i></span>' +
      '<span class="tc-layer mid"><b>중주기</b><i>' + Math.round((w.mid || 0) * 100) + '%</i></span>' +
      '<span class="tc-layer macro"><b>대주기</b><i>' + Math.round((w.macro || 0) * 100) + '%</i></span>' +
      '<span class="tc-golden">1 : φ : φ² · 137.5°</span></div>';
    var energy = e ? '<div class="tc-energy">이번 장 파동 세기 — 대주기 <b>' + Math.round((e.macro || 0) * 100) +
      '</b>% · 중주기 <b>' + Math.round((e.mid || 0) * 100) + '</b>% · 미시 <b>' + Math.round((e.micro || 0) * 100) + '</b>%</div>' : "";
    var tunedLine = (t.tuned && (t.tuned.layer || t.tuned.phase)) ? '<div class="tc-tuned">AI 가 맞춘 위상 <b>' +
      (Number(t.tuned.phase) || 0).toFixed(2) + '</b>rad · <b>' + escapeHtml(t.tuned.layer || "미시") + '</b> 층을 중심으로 조율</div>' : "";
    var report = t.report ? '<div class="tc-report">' + escapeHtml(t.report) + '</div>' : "";
    var picks = "";
    if (t.picks && t.picks.length) {
      picks = '<div class="tc-picks">' + t.picks.map(function (p) {
        return '<span class="tc-pick" title="' + escapeHtml(p.why || "") + '"><b>' + C.pad2(p.n) + '</b><i>' + escapeHtml(p.layer || "") +
          (p.hz ? " · " + p.hz.toFixed(1) + "Hz" : "") + '</i></span>';
      }).join("") + "</div>";
    }
    var err = t.error ? '<div class="tc-err">⚠️ ' + escapeHtml(t.error) + ' → 내장 프랙탈 엔진으로 매끄럽게 폴백했습니다.</div>' : "";
    card.innerHTML = head + route + layers + energy + tunedLine + report + picks + err;
    return card;
  }

  /* ⚛️ 1:1 공명 매칭 카드 — 직전 회차 번호 → 끌어낸 짝번호 · 공명도 % · 2위와의 차이 */
  function pairCardEl(g, res) {
    var card = el("div", "pair-card");
    var scan = g.scan || {};
    var steps = scan.steps || g.steps || C.PAIR_STEPS;
    var cands = scan.candidates || 0;
    var samples = (scan.scanned || 0) * steps;
    var head = '<div class="pair-card-head"><span class="pc-title">⚛️ 1:1 공명 매칭</span>' +
      '<span class="pc-meta">정밀 스캔 <b>' + steps + '</b>스텝 × 후보 <b>' + cands + '</b>개' +
      (samples ? ' · ' + samples.toLocaleString() + '표본' : "") + '</span></div>';
    var rows = "";
    (g.pairs || []).forEach(function (p, i) {
      var pct = Number(p.pct) || 0;
      var margin = Number(p.margin) || 0;
      rows += '<div class="pair-row" data-pair="' + i + '">' +
        '<span class="pair-from">' + C.pad2(p.from) + '</span>' +
        '<span class="pair-arrow">➜</span>' +
        '<span class="pair-to" style="background:' + C.ballColor(p.to) + ";color:" + C.ballTextColor(p.to) + '">' + p.to + '</span>' +
        '<span class="pair-meter"><i style="width:' + Math.max(3, Math.min(100, pct)) + '%"></i></span>' +
        '<span class="pair-pct">' + pct.toFixed(1) + '%</span>' +
        (p.runnerUp ? '<span class="pair-2nd">2위 ' + C.pad2(p.runnerUp) + ' · ' + (Number(p.runnerPct) || 0).toFixed(1) + '%' +
          (margin > 0 ? ' (+' + margin.toFixed(1) + ')' : "") + '</span>' : "") +
        "</div>";
    });
    var srcs = (g.sources && g.sources.length) ? g.sources : (res && res.sources) || [];
    /* 🛰️ v17 — 이 6쌍 뒤에 깔린 작은 태양계 10개 천체 */
    var solarLine = "";
    var pl = g.planets;
    if (pl && pl.active && pl.list && pl.list.length) {
      solarLine = '<div class="pair-solar">' +
        '<span class="ps-label">🛰️ 10행성 공전 배경파</span>' +
        '<span class="ps-gain">' + Math.round((Number(pl.gain) || 0) * 100) + '%</span>' +
        '<span class="ps-bodies">' + pl.list.map(function (p) {
          return '<i title="' + escapeHtml(p.emoji + " " + p.name + " " + Number(p.hz).toFixed(2) + "Hz") + '" style="color:' + p.color + '">' + p.emoji + '</i>';
        }).join("") + '</span>' +
        '<span class="ps-meta">직전 ' + ((pl.epoch || g.round) ? (pl.epoch || g.round) + '회' : '') +
        ' 시점 궤도 위상이 후보 공명도에 은은하게 겹쳤습니다</span></div>';
    }
    var foot = '<div class="pair-foot">' + (g.round ? '직전 <b>' + g.round + '회</b> 당첨 ' : "") +
      srcs.map(C.pad2).join(" · ") + ' → <b>' + (g.pairs || []).length + '쌍</b> 락온 · 고유 주파수로 가장 강하게 공명한 번호만' +
      ((res && res.fixed && res.fixed.length) ? ' · 🔒 고정수 ' + res.fixed.length + '개 제외' : "") + "</div>";
    card.innerHTML = head + solarLine + '<div class="pair-rows">' + rows + "</div>" + foot;
    return card;
  }

  /* ⚛️ v21/v22 최근 9회차 1:1 공명 집계 카드 — 선택한 룰 · 공명 순위 · 추천 조합 · 회차별 결과 */
  function pairNineEl(g, res) {
    var card = el("div", "pair-nine");
    var agg = g.aggregate || {};
    var rounds = g.rounds || [];
    var rule = C.pairRuleInfo(g.rule || agg.rule || S.pairRule || C.PAIR_RULE_DEFAULT);
    var rec = (agg.recommended && agg.recommended.length) ? agg.recommended : (g.recommended || g.numbers || []);
    var latest = agg.latest || g.round || (rounds[0] && rounds[0].round) || 0;
    var earliest = agg.earliest || (rounds.length ? rounds[rounds.length - 1].round : latest);
    var totalPairs = agg.totalPairs || 0;
    var html = '<div class="pn-head"><span class="pn-title">⚛️ 최근 ' + rounds.length + '회차 1:1 공명 집계</span>' +
      '<span class="pn-meta">' + earliest + '~' + latest + '회 · <b>' + totalPairs + '</b>쌍 · 평균 공명도 <b>' +
      (Number(agg.avgPct) || 0).toFixed(1) + '%</b></span></div>';
    html += '<div class="pn-rule"><span class="pn-rule-title">' + rule.emoji + ' ' + escapeHtml(rule.name) + '</span>' +
      '<span class="pn-rule-tag">' + escapeHtml(rule.tag) + '</span>' +
      '<span class="pn-rule-desc">' + escapeHtml(rule.desc) + ' · ' + escapeHtml(rule.evidence || "") + '</span></div>';
    var rank = (agg.ranking || []).slice(0, 12);
    if (rank.length) {
      var rankLabel = rule.id === "top1" ? "9회차 누적 공명" : (rule.id === "decay9" ? "가중감쇠 공명 순위" : "최고 공명 순위");
      html += '<div class="pn-rrank"><span class="pn-rrank-label">' + rankLabel + '</span>' + rank.map(function (d, i) {
        var metric = rule.id === "top1"
          ? ("×" + d.count + " · " + Number(d.sumPct || 0).toFixed(1) + "%")
          : (Number(d.count ? d.count : 0) > 0 ? "×" + d.count + " · " : "") + Number(d.pct || 0).toFixed(1) + "%";
        return '<span class="pn-chip' + (i < 6 ? " top" : "") + '">' +
          '<b style="background:' + C.ballColor(d.n) + ";color:" + C.ballTextColor(d.n) + '">' + C.pad2(d.n) + '</b>' +
          '<i>' + metric + '</i></span>';
      }).join("") + '</div>';
      html += '<p class="pn-rank-note">9회차 누적 공명에서 선택한 룰(' + escapeHtml(rule.name) + ')로 매긴 순위입니다' +
        (rule.id === "top1" ? ' — 9회차 그리디 1:1 짝의 누적 빈도(×회)·누적 공명도이고, 추천 조합은 직전 회차 6짝입니다.' : ' — 상위 번호가 100% 기준입니다.') + '</p>';
    }
    if (rec && rec.length) {
      html += '<div class="pn-reco"><span class="pn-reco-label">🏆 추천 조합</span>' +
        '<div class="balls">' + rec.map(function (n) { return ballHtml(n, "sm"); }).join("") + '</div>' +
        '<span class="pn-reco-meta">' + rule.emoji + ' ' + escapeHtml(rule.name) + ' 상위 ' + rec.length + '개</span></div>';
    }
    html += '<div class="pn-rounds">' + rounds.map(function (rd, ri) {
      var nums = rd.numbers || [];
      var topRes = rd.topRes || [];
      return '<div class="pn-round' + (ri === 0 ? " latest" : "") + '">' +
        '<div class="pn-round-head"><b>' + rd.round + '회</b>' +
        (rd.roundDate ? '<span>' + escapeHtml(String(rd.roundDate).slice(0, 10)) + '</span>' : '') +
        '<span class="pn-round-nums">공명 조합 ' + nums.map(C.pad2).join("·") + '</span></div>' +
        '<div class="pn-pairs">' + (rd.pairs || []).map(function (p) {
          var pct = Number(p.pct) || 0;
          return '<span class="pn-pair" title="' + p.from + '번 → ' + p.to + '번 · 공명도 ' + pct.toFixed(1) + '%">' +
            '<i class="pn-from">' + C.pad2(p.from) + '</i><u>➜</u>' +
            '<b style="background:' + C.ballColor(p.to) + ";color:" + C.ballTextColor(p.to) + '">' + C.pad2(p.to) + '</b>' +
            '<em>' + pct.toFixed(1) + '%</em></span>';
        }).join("") + '</div>' +
        (topRes.length ? '<div class="pn-topres"><span class="pn-topres-label">회차 공명 상위 r(n)</span>' + topRes.slice(0, 4).map(function (x) {
          return '<span class="pn-tr"><b style="background:' + C.ballColor(x.n) + ";color:" + C.ballTextColor(x.n) + '">' + C.pad2(x.n) + '</b><em>' + Number(x.pct || 0).toFixed(1) + '%</em></span>';
        }).join("") + '</div>' : "") +
        '</div>';
    }).join("") + '</div>';
    html += '<div class="pn-foot">최신 회차(' + latest + '회)는 위 3D 우주 무대에서 스캔 연출을 보여 줍니다 — 회차별 발신번호 6개의 1:1 공명 짝과 공명도, 번호별 공명 상위 r(n)입니다.</div>';
    card.innerHTML = html;
    return card;
  }

  function pairNineFromMode() {
    var res = currentModeResult("pair");
    var g = res && res.games && res.games[0];
    if (!g || !g.rounds || !g.rounds.length) return null;
    return C.pairNineSummary(g);
  }

  function defaultPairNine(sel) {
    var stats = C.defaultStats();
    var rule = C.pairRuleInfo(S.pairRule || C.PAIR_RULE_DEFAULT).id;
    var key = "auto|" + stats.latestNo + "|" + rule + "|" + (sel.fixed || []).join(",") + "|" + (sel.excluded || []).join(",");
    if (S.pairNineCache && S.pairNineCache.key === key) return S.pairNineCache.data;
    var r = C.runPairRounds({ stats: stats, fixed: sel.fixed, excluded: sel.excluded, seed: key, rule: rule });
    if (!r.ok) return null;
    var data = C.pairNineSummary(r);
    data.source = "auto";
    S.pairNineCache = { key: key, data: data };
    return data;
  }

  /* ══════════ v22 ⚛️ 1:1 공명 상위 3룰 · 화면 안 AI 위원회 3인 심의 · 📊 공명 백테스트 ══════════ */

  function renderPairRuleChips() {
    var r = C.pairRuleInfo(S.pairRule);
    $$(".pr-chip").forEach(function (b) {
      var on = b.getAttribute("data-pair-rule") === r.id;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    var desc = $("#pairRuleDesc");
    if (desc) desc.textContent = r.desc + " · " + (r.evidence || "");
    var note = $("#pairRuleNote");
    if (note) note.textContent = "지금 룰: " + r.emoji + " " + r.name + " (" + r.tag + ")";
  }

  function currentPairGame() {
    var res = currentModeResult("pair");
    var g = res && res.games && res.games[0];
    if (g && g.rounds && g.rounds.length) return g;
    if (S.last && S.last.mode === "pair" && S.last.games && S.last.games[0] && S.last.games[0].rounds && S.last.games[0].rounds.length) return S.last.games[0];
    return null;
  }

  /* 선택한 룰을 즉시 적용한다 — 이미 스캔한 결과가 있으면 추천 조합·순위를 바꾸고,
     그 룰의 AI 위원회 3인 심의를 (캐시가 없으면) 바로 돌린다. */
  function setPairRule(id, opts) {
    opts = opts || {};
    var r = C.pairRuleInfo(id);
    S.pairRule = r.id;
    renderPairRuleChips();
    var res = currentModeResult("pair");
    var g = res && res.games && res.games[0];
    if (g && g.rules && g.rules[r.id]) {
      C.applyPairRule(res, r.id);
      rememberModeResult(res);
      if (S.mode === "pair") {
        renderResult(res);
        renderAIForMode("pair");
        pairCommitteeOnRule(r.id, { auto: true });
      }
    }
    return r.id;
  }

  /* ── 화면 안 AI 위원회 3인 룰 심의 ── */
  function pairGameKey(g) {
    if (!g) return "";
    var r0 = (g.rounds && g.rounds[0]) || {};
    return "g|" + (r0.round || 0) + "|" + (r0.sources || []).join("-") + "|" +
      (r0.pairs || []).map(function (p) { return p.to; }).join("-") + "|" +
      (S.fixed || []).join(",") + "|" + (S.excluded || []).join(",");
  }

  function ensurePairCommitteeState(g) {
    var key = pairGameKey(g);
    if (!S.pairCommittee || S.pairCommittee.key !== key) {
      S.pairCommittee = { key: key, byRule: {}, showAll: false, activeRule: S.pairRule, busyRule: null, busyAll: false, error: "" };
    }
    return S.pairCommittee;
  }

  function pairCommitteeExec(pc, g, ruleId) {
    var pairNine = C.pairNineSummary(g, ruleId);
    var stats = C.defaultStats();
    return C.runCommittee({
      stats: stats, committee: S.committee, demoCount: S.demoCount,
      fixed: S.fixed, excluded: S.excluded,
      patternGuard: S.patternGuard,
      pairNine: pairNine,
      seed: Date.now() + "|" + Math.random()
    }).then(function (res) {
      if (S.pairCommittee !== pc) return res;
      if (!res || !res.ok) {
        pc.error = (res && res.message) || "위원회 심의에 실패했습니다";
      } else {
        pc.byRule[ruleId] = res;
      }
      return res;
    }, function (err) {
      if (S.pairCommittee !== pc) return null;
      pc.error = (err && err.message) || "위원회 심의에 실패했습니다";
      return null;
    });
  }

  /* 한 룰 심의 — opts.force 면 캐시를 무시하고 다시 소집한다 */
  function pairCommitteeOnRule(ruleId, opts) {
    opts = opts || {};
    var g = currentPairGame();
    if (!g) { toast("먼저 ⚛️ 1:1 정밀 스캔을 실행해 주세요"); return; }
    var r = C.pairRuleInfo(ruleId || S.pairRule);
    var pc = ensurePairCommitteeState(g);
    pc.error = "";
    if (opts.all) { pairCommitteeRunAll(); return; }
    if (pc.byRule[r.id] && !opts.force) {
      pc.showAll = false;
      pc.activeRule = r.id;
      renderPairCommittee();
      return;
    }
    pc.showAll = false;
    pc.activeRule = r.id;
    pc.busyAll = false;
    pc.busyRule = r.id;
    renderPairCommittee();
    pairCommitteeExec(pc, g, r.id).then(function () {
      if (S.pairCommittee !== pc) return;
      pc.busyRule = null;
      renderPairCommittee();
    });
  }

  /* 3개 룰 전체 한꺼번에 AI 심의 — 룰마다 3인이 각자 6개를 뽑고 공통 번호를 모은다 */
  function pairCommitteeRunAll() {
    var g = currentPairGame();
    if (!g) { toast("먼저 ⚛️ 1:1 정밀 스캔을 실행해 주세요"); return; }
    var pc = ensurePairCommitteeState(g);
    pc.error = "";
    pc.showAll = true;
    pc.busyAll = true;
    pc.busyRule = null;
    renderPairCommittee();
    var jobs = C.PAIR_RULES.map(function (r) { return pairCommitteeExec(pc, g, r.id); });
    Promise.all(jobs).then(function () {
      if (S.pairCommittee !== pc) return;
      pc.busyAll = false;
      renderPairCommittee();
    });
  }

  /* 스캔(3D 연출)이 끝나 결과가 공개된 직후 — 선택한 룰로 AI 위원회 3인 심의를 자동으로 시작한다 */
  function pairAfterScanAuto() {
    var g = currentPairGame();
    if (!g) return;
    S.pairCommittee = null;
    pairCommitteeOnRule(S.pairRule, { force: true });
  }

  function pairCommitteeRowHtml(m, common) {
    var st = C.committeeMemberStatus(m);
    var badgeCls = st.state === "ok" ? "pcc-badge" : (st.state === "demo" ? "pcc-badge demo" : "pcc-badge fail");
    var counts = (common && common.counts) || {};
    var balls = (m.numbers || []).map(function (n) {
      var cnt = counts[n] || 0;
      return '<span class="pcc-ball' + (cnt >= 2 ? " common" : "") + '" style="background:' + C.ballColor(n) + ";color:" + C.ballTextColor(n) + '">' + C.pad2(n) +
        (cnt >= 2 ? "<i>×" + cnt + "</i>" : "") + "</span>";
    }).join("");
    return '<div class="pcc-member">' +
      '<div class="pcc-m-top"><span class="pcc-no">' + m.index + '</span>' +
      '<span class="pcc-persp">' + (m.emoji || "🗳️") + " " + escapeHtml(m.name || ("위원 " + m.index)) + '</span>' +
      '<span class="' + badgeCls + '">' + escapeHtml(st.badge || (m.demo ? "🧪 체험 위원 · 내장 엔진" : "AI")) + '</span></div>' +
      '<div class="pcc-balls">' + balls + '</div>' +
      (m.reason ? '<div class="pcc-reason">“' + escapeHtml(m.reason) + '”' + (m.note ? ' <span>' + escapeHtml(m.note) + "</span>" : "") + '</div>' : "") +
      "</div>";
  }

  function pairCommitteeCommonHtml(common) {
    var dupes = (common && common.dupes) || [];
    var c3 = 0, c2 = 0;
    dupes.forEach(function (d) { if (d.count >= 3) c3++; else c2++; });
    var html = '<div class="pcc-common"><div class="pcc-common-head">✅ 공통 번호 (2명 이상 겹침)' +
      '<span>' + (dupes.length ? "3명 공통 " + c3 + " · 2명 공통 " + c2 : "") + '</span></div>';
    if (dupes.length) {
      html += '<div class="pcc-common-chips">' + dupes.map(function (d) {
        return '<span class="pcc-cchip' + (d.count >= 3 ? " c3" : "") + '" title="' + escapeHtml((d.who || []).join(" · ")) + '">' +
          '<b style="background:' + C.ballColor(d.n) + ";color:" + C.ballTextColor(d.n) + '">' + C.pad2(d.n) + '</b><i>×' + d.count + '</i></span>';
      }).join("") + '</div>';
    } else {
      html += '<div class="pcc-cnone">이번에는 2명 이상 겹친 번호가 없습니다 — 위원들이 서로 다른 번호를 골랐습니다.</div>';
    }
    html += "</div>";
    return html;
  }

  function pairCommitteeBlockHtml(g, ruleId, pc) {
    var r = C.pairRuleInfo(ruleId);
    var pick = (g.rules && g.rules[r.id]) ? g.rules[r.id] : null;
    var p9 = C.pairNineSummary(g, r.id);
    var rec = (pick && pick.numbers) ? pick.numbers : (p9 && p9.recommended) || [];
    var res = pc.byRule[r.id] || null;
    var busy = pc.busyAll || pc.busyRule === r.id;
    var html = '<div class="pcc-block' + (pc.showAll ? "" : " active") + '" data-pcc-rule="' + r.id + '">' +
      '<div class="pcc-block-head"><span class="pcc-rule-title">' + r.emoji + " " + escapeHtml(r.name) + ' <small>' + escapeHtml(r.tag) + '</small></span>' +
      (rec.length ? '<span class="pcc-reco">추천 <span class="balls">' + rec.map(function (n) { return ballHtml(n, "sm"); }).join("") + "</span></span>" : "") +
      "</div>";
    if (res) {
      var sum = C.committeeStatusSummary(res.members);
      html += '<div class="pcc-status" style="margin-bottom:5px">🏛️ ' + escapeHtml(sum) + ' · ' + escapeHtml(r.name) + ' 룰 공명 조합·점수로 각자 6개를 뽑았습니다</div>';
      html += '<div class="pcc-members">' + res.members.map(function (m) { return pairCommitteeRowHtml(m, res.common); }).join("") + "</div>";
      html += pairCommitteeCommonHtml(res.common);
    } else if (busy) {
      html += '<div class="pcc-loading">🏛️ 위원 3인이 ' + escapeHtml(r.name) + ' 룰의 9회차 공명 조합·점수로 각자 6개를 뽑는 중…</div>';
    } else {
      html += '<div class="pcc-loading">아래 「🏛️ AI 위원회로 룰 심의」를 누르면 ' + escapeHtml(r.emoji + " " + r.name) + ' 룰로 위원 3인이 각자 6개를 뽑고 공통 번호를 모읍니다.</div>';
    }
    html += "</div>";
    return html;
  }

  function renderPairCommittee() {
    var card = $("#pairCommitteeCard");
    if (!card) return;
    var g = currentPairGame();
    /* v22 — 1:1 공명 화면 안 AI 위원회 3인 룰 심의. v24: pair 전용(최근 33회차는 🏛️ AI 위원회 탭으로 분리) */
    if (S.mode !== "pair" || !g) { card.hidden = true; return; }
    card.hidden = false;
    var pc = ensurePairCommitteeState(g);
    var rule = C.pairRuleInfo(S.pairRule);
    var ruleBox = $("#pairCommitteeRule");
    if (ruleBox) {
      ruleBox.innerHTML = pc.showAll
        ? "🧠 <b>3개 룰 전체</b>를 한꺼번에 심의합니다 — 룰마다 위원 3인이 그 룰의 공명 조합·점수로 각자 6개를 뽑고 2명 이상 겹친 공통 번호를 모읍니다."
        : "선택한 룰 <b>" + rule.emoji + " " + escapeHtml(rule.name) + " (" + escapeHtml(rule.tag) + ")</b>의 9회차 공명 조합·점수로 위원 3인이 각자 6개를 뽑고, 2명 이상 겹친 공통 번호를 모읍니다.";
    }
    var meta = $("#pairCommitteeMeta");
    if (meta) {
      if (pc.busyAll) meta.textContent = "3룰 전체 심의 중…";
      else if (pc.busyRule) meta.textContent = C.pairRuleInfo(pc.busyRule).name + " 심의 중…";
      else {
        var doneN = 0;
        for (var k in pc.byRule) if (Object.prototype.hasOwnProperty.call(pc.byRule, k)) doneN++;
        meta.textContent = doneN ? ("3인 심의 · " + doneN + "개 룰 결과") : "아직 심의 전";
      }
    }
    var stBox = $("#pairCommitteeStatus");
    if (stBox) {
      if (pc.error) { stBox.hidden = false; stBox.textContent = "⚠️ " + pc.error; }
      else if (pc.busyAll || pc.busyRule) {
        stBox.hidden = false;
        stBox.textContent = "🏛️ 위원들이 " + (pc.busyAll ? "3개 룰 각각의" : (C.pairRuleInfo(pc.busyRule).name + " 룰")) + " 공명 조합·점수로 6개를 뽑고 있습니다… (키가 없으면 내장 위원 3인이 즉시 답합니다)";
      } else stBox.hidden = true;
    }
    var body = $("#pairCommitteeBody");
    if (!body) return;
    var ids = pc.showAll ? C.PAIR_RULES.map(function (r) { return r.id; }) : [rule.id];
    body.innerHTML = ids.map(function (rid) { return pairCommitteeBlockHtml(g, rid, pc); }).join("");
  }

  /* ══════════ v24 🏛️ AI 위원회 · v23 🌌 최근 33회차 · AI 3인 1조합 ══════════
     규봉님: "1대1공명이아닌 최근 33개번호조합으로 다중우주관점과 확률높은것으로 각기번호하나씩"
     → "조합이 너무 많은데 서로 조합하여 3명의 AI가 하나씩만"
     → v24 "1대1공명은그대로두고" "Ai위원회이름이로 새로메뉴창을 만들어주세요~
     최근 33회차 실제 당첨번호 조합을 입력으로, 다중우주 480우주 수렴 + 최근 33회차 확률 상위를
     저마다 다른 비율로 결합한 AI 3인이 각각 딱 1조합(6개)씩만 내어놓는다.
     v24: 🏛️ AI 위원회 "committee" 단독 탭으로 분리 — ⚛️ 1:1 공명(pair)과 소스 전환 칩 없이 독립 동작한다. */
  function recent33KeyHintHtml() {
    var cst = C.committeeStatus(S.committee);
    if (cst.keys > 0) return "";
    return '<div class="r33-keynote">🔑 지금은 내장 엔진 3명이 대신 계산합니다 — ⚙️ AI 설정의 위원회 슬롯에 키를 넣으면 AI 3명이 각자 1조합씩 뽑습니다. ' +
      '<button type="button" id="btnRecent33Keys" class="r33-keybtn">⚙️ AI 키 설정</button></div>';
  }

  function recent33MemberCardHtml(m, res) {
    var st = C.committeeMemberStatus(m);
    var badgeCls = st.state === "ok" ? "r33-badge" : (st.state === "demo" ? "r33-badge demo" : "r33-badge fail");
    var counts = (res.common && res.common.counts) || {};
    var balls = (m.numbers || []).map(function (n) {
      var cnt = counts[n] || 0;
      return '<span class="r33-ball' + (cnt >= 2 ? " common" : "") + '" style="background:' + C.ballColor(n) + ";color:" + C.ballTextColor(n) + '">' + C.pad2(n) +
        (cnt >= 2 ? "<i>×" + cnt + "</i>" : "") + "</span>";
    }).join("");
    var fav = favBtnHtml("recent33", m.numbers, {
      label: "🌌 최근 33회차 · " + m.index + "번 " + (m.emoji || "") + " " + (m.name || ""),
      kind: "text", cls: "r33-fav",
      source: "🏛️ AI 위원회 · " + (m.name || (m.index + "번")),
      pattern: m.patternBadge || C.patternBadge(m.numbers)
    });
    return '<div class="r33-member" data-r33-member="' + m.index + '">' +
      '<div class="r33-m-head"><span class="r33-m-no">AI ' + m.index + '</span>' +
      '<span class="r33-m-name">' + (m.emoji || "🤖") + " " + escapeHtml(m.name || ("위원 " + m.index)) + '</span>' +
      '<span class="' + badgeCls + '">' + escapeHtml(st.badge || (m.demo ? "🧪 내장 엔진" : "AI")) + '</span></div>' +
      '<div class="r33-m-tag">' + escapeHtml(m.tag || "") +
      (m.perspectiveSource === "slot" && m.slotNo ? ' <span class="r33-m-src">⚙️ AI 설정 ' + m.slotNo + '번 슬롯 성향</span>' : "") + '</div>' +
      '<div class="r33-m-balls">' + balls + '</div>' +
      '<div class="r33-m-pat">' + patternBadgeHtml(m.numbers, { badge: m.patternBadge, guard: m.patternGuard }) + "</div>" +
      (m.reason ? '<div class="r33-m-reason">“' + escapeHtml(m.reason) + '”' + (m.note && !(m.demo && m.note === "체험 모드 · 내장 엔진") ? ' <span>' + escapeHtml(m.note) + "</span>" : "") + '</div>' : "") +
      (fav ? '<div class="r33-m-foot">' + fav + "</div>" : "") +
      "</div>";
  }

  function recent33CommonHtml(common, diversity) {
    var dupes = (common && common.dupes) || [];
    var c3 = 0;
    dupes.forEach(function (d) { if (d.count >= 3) c3++; });
    var html = '<div class="r33-common"><div class="r33-common-head">✅ 공통 번호 (2명 이상 겹침)' +
      '<span>' + (dupes.length ? "3명 공통 " + c3 + " · 2명 공통 " + (dupes.length - c3) : "없음") + '</span></div>';
    if (dupes.length) {
      html += '<div class="r33-common-chips">' + dupes.map(function (d) {
        return '<span class="r33-cchip' + (d.count >= 3 ? " c3" : "") + '" title="' + escapeHtml((d.who || []).join(" · ")) + '">' +
          '<b style="background:' + C.ballColor(d.n) + ";color:" + C.ballTextColor(d.n) + '">' + C.pad2(d.n) + '</b><i>×' + d.count + '</i></span>';
      }).join("") + "</div>";
    } else {
      html += '<div class="r33-cnone">이번에는 2명 이상 겹친 번호가 없습니다 — 3명이 서로 다른 번호를 골랐습니다.</div>';
    }
    /* v26 — 분산 적용 안내 (쌍별 최대 겹침 ≤ 2 · 고정수로 완화 시 안내) */
    if (diversity && diversity.applied) {
      var fN = (S.recent33 && S.recent33.fixed ? S.recent33.fixed.length : 0);
      var relaxed = !!diversity.relaxed;
      var line;
      if (relaxed && fN > C.RECENT33_DIVERSITY.maxOverlap) {
        line = "⚠️ 고정수 " + fN + "개로 겹침 완화 — 쌍별 최대 겹침 " + diversity.maxOverlap + "개 (허용 " + diversity.cap + "개)";
      } else if (relaxed) {
        line = "⚠️ 분산 완화 — 쌍별 최대 겹침 " + diversity.maxOverlap + "개 (허용 " + diversity.cap + "개)";
      } else {
        line = "🔀 위원 분산 ON — 쌍별 최대 겹침 " + diversity.maxOverlap + "개 (≤" + C.RECENT33_DIVERSITY.maxOverlap + ") · 3명이 서로 다른 번호로 분산";
      }
      html += '<div class="r33-divnote' + (relaxed ? " relaxed" : "") + '">' + escapeHtml(line) + '</div>';
    }
    html += "</div>";
    return html;
  }

  function renderRecent33() {
    var box = $("#recent33Result");
    if (!box) return;
    var meta = $("#recent33Meta");
    var res = S.recent33;
    if (S.recent33Busy) {
      if (meta) meta.textContent = "뽑는 중…";
      box.innerHTML = '<div class="r33-loading">🌌 최근 33회차 실제 당첨번호 조합으로 AI 3인이 「480우주 수렴 × 확률 상위」를 결합해 각각 1조합씩 뽑는 중…</div>';
      return;
    }
    if (S.recent33Error) {
      if (meta) meta.textContent = "⚠️ 실패";
      box.innerHTML = '<div class="r33-loading err">⚠️ ' + escapeHtml(S.recent33Error) + "</div>";
      return;
    }
    if (!res || !res.members || !res.members.length) {
      if (meta) meta.textContent = "아직 실행 전";
      var stats0 = C.defaultStats();
      var sum0 = C.recentDrawsSummary(stats0, C.RECENT33_WINDOW);
      box.innerHTML = '<div class="r33-empty"><span class="r33-empty-ico">🌌</span>' +
        '<b>아직 뽑지 않았어요</b>' +
        '<span>위 <b>「🎲 AI 3인 번호 뽑기 (최근 33회차)」</b>를 누르면 최근 ' + sum0.count + '회차(' + escapeHtml(sum0.span) + '회) 실제 당첨번호 조합 ' + sum0.count + '세트에서<br>' +
        'AI 3인이 각각 딱 1조합(6개)씩 뽑습니다. ⚙️ AI 설정 슬롯의 성향을 그대로 반영하고, 겹침은 최대 2개로 분산합니다.</span></div>' +
        recent33KeyHintHtml();
      bindRecent33Keys();
      return;
    }
    var sm = res.summary || {};
    if (meta) {
      meta.textContent = (res.span || "") + "회 · " + res.count + "세트 · AI " + res.members.length + "명 1조합씩 · " + (res.demo ? "내장 엔진" : "AI");
    }
    var html = "";
    /* ① 최근 33회차 실제 당첨번호 조합 요약 */
    html += '<div class="r33-window">' +
      '<div class="r33-window-head"><span class="r33-window-title">🎯 최근 ' + res.count + '회차 실제 당첨번호 조합 <b>' + escapeHtml(res.span) + '회</b></span>' +
      '<span class="r33-window-meta">' + res.count + '세트 · 번호당 평균 ' + (sm.avgCount != null ? sm.avgCount : "-") + '회 출현</span></div>' +
      '<div class="r33-hot">' + (sm.ranking || []).slice(0, 10).map(function (d, i) {
        return '<span class="r33-hchip' + (i < 6 ? " top" : "") + '" title="' + d.count + '회 · ' + d.probPct + '% · ' + (d.gap ? d.gap + '회째 미출현' : '최신 회차 출현') + (d.streak > 1 ? ' · ' + d.streak + '연속' : '') + '">' +
          '<b style="background:' + C.ballColor(d.n) + ";color:" + C.ballTextColor(d.n) + '">' + C.pad2(d.n) + '</b>' +
          '<i>' + d.count + '회</i><em>' + d.probPct + '%</em></span>';
      }).join("") + '</div>' +
      '<div class="r33-window-foot">최다 출현 <b>' + (sm.top || []).map(C.pad2).join(" · ") + '</b> · 최신 ' + res.latest + '회 당첨(이월 후보) <b>' + (sm.latestNumbers || []).map(C.pad2).join(" · ") + '</b>' +
      ' · ' + res.count + '회 미출현 <b>' + ((sm.missedNumbers || []).length ? sm.missedNumbers.map(C.pad2).join(" · ") : "없음") + '</b></div>' +
      '</div>';
    /* ② AI 3명 — 각각 딱 1조합 */
    html += '<div class="r33-members">' + res.members.map(function (m) { return recent33MemberCardHtml(m, res); }).join("") + '</div>';
    /* ③ 공통 번호 + 🔀 분산 안내 */
    html += recent33CommonHtml(res.common, res.diversity);
    /* v24 — 키가 없으면 AI 키 설정 안내 (위원회 슬롯에 키를 넣으면 AI 3명이 직접 뽑습니다) */
    html += recent33KeyHintHtml();
    var withPrompt = res.members.filter(function (m) { return !!m.prompt; });
    if (withPrompt.length) {
      html += '<details class="r33-prompt"><summary>🧾 AI 프롬프트 미리보기 — 최근 33회차 실제 당첨번호 조합 입력</summary>' +
        withPrompt.map(function (m) {
          return '<div class="r33-prompt-one"><b>' + m.index + '번 ' + (m.emoji || "") + " " + escapeHtml(m.name || "") + ' · ' + escapeHtml(m.tag || "") + '</b><pre>' + escapeHtml(m.prompt) + '</pre></div>';
        }).join("") + '</details>';
    }
    html += '<div class="r33-foot">최근 33회차 실제 당첨번호 조합이 입력이며, 1:1 공명이 아닙니다. 로또는 독립 추첨이라 통계적으로는 무작위와 같고 참고·재미용입니다.' +
      ((res.fixed && res.fixed.length) ? " · 🔒 고정수 " + res.fixed.map(C.pad2).join("·") + " 반영" : "") +
      ((res.excluded && res.excluded.length) ? " · 🚫 제외수 " + res.excluded.length + "개 반영" : "") + '</div>';
    box.innerHTML = html;
    bindRecent33Keys();
  }

  /* v24 — 최근 33회차 카드의 「⚙️ AI 키 설정」 버튼을 설정 시트로 연결한다 */
  function bindRecent33Keys() {
    var kb = $("#btnRecent33Keys");
    if (kb && !kb._r33KeysBound) {
      kb._r33KeysBound = true;
      kb.addEventListener("click", openSettings);
    }
  }

  /* 최근 33회차 AI 3인 1조합 실행 — 키가 있으면 실제 AI, 없으면 내장 엔진 */
  function runRecent33Now() {
    if (S.mode !== "committee") switchMode("committee");
    if (S.recent33Busy) return null;
    var sel = C.normalizeSelection(S.fixed, S.excluded);
    if (!sel.ok) { toast(sel.message); return null; }
    S.fixed = sel.fixed; S.excluded = sel.excluded; renderPad();
    S.recent33Busy = true; S.recent33Error = "";
    renderRecent33();
    var done = function (res) {
      S.recent33Busy = false;
      if (!res || !res.ok) {
        S.recent33Error = (res && res.message) || "최근 33회차 번호를 뽑지 못했습니다";
        toast(S.recent33Error);
        renderRecent33();
        return null;
      }
      S.recent33 = res;
      C.saveRecent33(res);
      renderRecent33();
      toast("🌌 최근 33회차 AI 3인 1조합 완료!");
      return res;
    };
    return C.runRecent33AI({
      stats: C.defaultStats(), fixed: sel.fixed, excluded: sel.excluded,
      committee: S.committee, seed: Date.now() + "|" + Math.random(),
      patternGuard: S.patternGuard, diversityGuard: S.diversityGuard
    }).then(done, function (err) {
      return done({ ok: false, message: (err && err.message) || "최근 33회차 번호를 뽑지 못했습니다" });
    });
  }

  /* ── 📊 공명 백테스트 ── */
  function btPct(v) { return (Number(v) * 100).toFixed(2) + "%"; }
  function btWon(v) { return Math.round(Number(v)).toLocaleString("ko-KR") + "원"; }
  function btBall(n, sm) {
    return '<b style="display:inline-grid;place-items:center;width:19px;height:19px;border-radius:50%;font-size:8.5px;font-weight:800;background:' +
      C.ballColor(n) + ";color:" + C.ballTextColor(n) + '">' + C.pad2(n) + "</b>";
  }
  function btDistBarHtml(dist, n) {
    if (!n) return "";
    var ge3 = dist[3] + dist[4] + dist[5] + dist[6];
    var parts = [
      { c: "d0", label: "0개", v: dist[0], p: dist[0] / n },
      { c: "d1", label: "1개", v: dist[1], p: dist[1] / n },
      { c: "d2", label: "2개", v: dist[2], p: dist[2] / n },
      { c: "d3", label: "3개+", v: ge3, p: ge3 / n }
    ];
    return '<div class="bt-dist-bar">' + parts.map(function (x) {
      var w = Math.max(0, Math.min(100, x.p * 100));
      return '<i class="' + x.c + '" style="width:' + w.toFixed(2) + '%" title="' + x.label + " " + w.toFixed(2) + '% (' + x.v + '회)">' +
        (w >= 8 ? Math.round(w) + "%" : "") + "</i>";
    }).join("") + "</div>";
  }

  function renderPairBacktest() {
    var card = $("#backtestCard");
    if (!card) return;
    $$("[data-bt-window]").forEach(function (b) {
      b.classList.toggle("on", b.getAttribute("data-bt-window") === S.pairBacktestWindow);
    });
    var btn = $("#btnBacktestRun");
    if (btn) {
      btn.classList.toggle("busy", !!S.backtestBusy);
      btn.disabled = !!S.backtestBusy;
      btn.textContent = S.backtestBusy ? "⏳ 계산 중…" : "▶ 백테스트 실행";
    }
    var meta = $("#backtestMeta");
    var box = $("#backtestResult");
    var data = S.pairBacktest;
    if (!data) {
      if (meta) meta.textContent = "아직 실행 전";
      if (box) box.innerHTML = '<div class="bt-empty">▶ 백테스트 실행을 누르면 실제 역대 당첨번호로 3개 룰을 돌려<br>무작위 기준선(0.80개 · 5등+ 2.38%)과 비교합니다.</div>';
      return;
    }
    var w = data.windows[S.pairBacktestWindow] || data.windows.all;
    var base = data.baseline || C.PAIR_BACKTEST_RANDOM;
    var prizes = data.prizes || C.PAIR_BACKTEST_PRIZES;
    if (!w) return;
    if (meta) meta.textContent = data.dataInfo.from + "~" + data.dataInfo.to + "회 · " + w.n.toLocaleString() + "회 평가";
    var html = '<div class="bt-period">평가 구간 <b>' + w.from + "~" + w.to + "회</b> (" + w.n.toLocaleString() + "회) · " +
      escapeHtml(data.method || "") + '</div>';
    /* 1) 3룰 vs 무작위 성적 비교표 */
    html += '<div class="bt-sec-title">📋 3개 룰 vs 무작위 기준선 성적 비교</div>' +
      '<div class="bt-table-wrap"><table class="bt-table"><thead><tr>' +
      '<th>룰</th><th>평균 적중</th><th>5등(3개)</th><th>4등(4개)</th><th>3등+(5개+)</th><th>최고</th><th>5등+ 비율</th>' +
      '</tr></thead><tbody>';
    html += '<tr class="bt-random"><td>🎲 무작위 기준선<small>이론값 (초기하분포)</small></td>' +
      '<td>' + Number(base.meanHits).toFixed(3) + '개</td>' +
      '<td>' + btPct(base.exactly3) + '</td><td>' + btPct(base.exactly4) + '</td><td>' + btPct(base.ge5) + '</td>' +
      '<td class="dim">—</td><td>' + btPct(base.ge3) + '</td></tr>';
    w.rules.forEach(function (rm) {
      var betterMean = rm.meanHits > base.meanHits;
      var betterGe3 = rm.ge3Rate > base.ge3;
      html += '<tr class="bt-rule" data-bt-rule="' + rm.id + '"><td>' + rm.emoji + " " + escapeHtml(rm.name) + '<small>' + escapeHtml(rm.tag) + '</small></td>' +
        '<td class="' + (betterMean ? "good" : "dim") + '">' + Number(rm.meanHits).toFixed(3) + '개</td>' +
        '<td>' + rm.exactly3 + '회 (' + btPct(rm.exactly3Rate) + ')</td>' +
        '<td>' + rm.exactly4 + '회 (' + btPct(rm.exactly4Rate) + ')</td>' +
        '<td>' + rm.ge5 + '회 (' + btPct(rm.ge5Rate) + ')</td>' +
        '<td>' + rm.maxHits + '개</td>' +
        '<td class="' + (betterGe3 ? "good" : "dim") + '">' + btPct(rm.ge3Rate) + '</td></tr>';
    });
    html += '</tbody></table></div>';
    /* 2) 적중 분포 막대 */
    html += '<div class="bt-sec-title">📊 적중 분포 (0개 · 1개 · 2개 · 3개+ 비율)</div><div class="bt-dist">';
    w.rules.forEach(function (rm) {
      html += '<div class="bt-dist-row"><span class="bt-dist-label">' + rm.emoji + " " + escapeHtml(rm.name) + '</span>' + btDistBarHtml(rm.dist, rm.n) + '</div>';
    });
    var bdist = {};
    for (var dk in base.dist) if (Object.prototype.hasOwnProperty.call(base.dist, dk)) bdist[Number(dk)] = base.dist[dk];
    var bn = 1000000;
    var bcounts = [bdist[0] * bn, bdist[1] * bn, bdist[2] * bn, bdist[3] * bn, bdist[4] * bn, bdist[5] * bn, bdist[6] * bn];
    html += '<div class="bt-dist-row"><span class="bt-dist-label">🎲 무작위(이론)</span>' + btDistBarHtml(bcounts, bn) + '</div>';
    html += '<div class="bt-legend"><span><i style="background:#6b86a3"></i>0개</span><span><i style="background:#6ee7a8"></i>1개</span>' +
      '<span><i style="background:#ffd66b"></i>2개</span><span><i style="background:#ff9c6b"></i>3개+ (5등 이상)</span></div></div>';
    /* 3) 가상 구매 시뮬레이션 */
    html += '<div class="bt-sec-title">💸 가상 구매 시뮬레이션 (회차당 1게임 = ' + btWon(prizes.ticket) + ')</div><div class="bt-sim">';
    w.rules.forEach(function (rm) {
      var sign = rm.profit < 0 ? "−" : "+";
      html += '<div class="bt-sim-row"><b>' + rm.emoji + " " + escapeHtml(rm.name) + '</b>' +
        '<span>투입 ' + w.n.toLocaleString() + '게임 × ' + btWon(prizes.ticket) + ' = ' + btWon(rm.spend) + '</span>' +
        '<span>당첨금 ' + btWon(rm.prize) + ' (5등 ' + rm.exactly3 + '×' + btWon(prizes.rank5) + ' · 4등 ' + rm.exactly4 + '×' + btWon(prizes.rank4) + ' · 3등+ ' + rm.ge5 + '×' + btWon(prizes.rank3) + ')</span>' +
        '<span class="sim-money ' + (rm.profit < 0 ? "neg" : "pos") + '">손익 ' + sign + btWon(Math.abs(rm.profit)) + '</span></div>';
    });
    var basePrize = w.n * Number(base.expectedPrize || 0);
    html += '<div class="bt-sim-row"><b>🎲 무작위 기준선(이론)</b><span>투입 ' + btWon(w.n * prizes.ticket) + '</span>' +
      '<span>기대 당첨금 약 ' + btWon(basePrize) + ' (회차당 기대 ' + btWon(base.expectedPrize) + ')</span>' +
      '<span class="sim-money neg">손익 −' + btWon(w.n * prizes.ticket - basePrize) + '</span></div>';
    html += '</div>';
    /* 4) 이 룰로 1:1 공명 쓰기 */
    html += '<div class="bt-use-all">' + w.rules.map(function (rm) {
      return '<button type="button" class="bt-use" data-bt-use="' + rm.id + '">' + rm.emoji + " " + escapeHtml(rm.name) + '로 1:1 공명 쓰기</button>';
    }).join("") + '</div>';
    html += '<p class="bt-foot">※ ' + escapeHtml(data.honesty || C.PAIR_BACKTEST_HONESTY) +
      ' · 결정론 기준 위상(위상 흔들림 0)으로 계산했습니다. · 3등 이상은 회차별 당첨금이 달라 평균 예시값 ' + btWon(prizes.rank3) + '으로 계산했습니다. · 계산 ' + (data.ms != null ? data.ms + "ms" : "-") + '</p>';
    if (box) box.innerHTML = html;
  }

  /* 백테스트 실행 — 계산은 한 번(전체 구간)하고 구간 칩 전환은 캐시에서 바로 그린다 */
  function runPairBacktestNow() {
    var data = null;
    try { data = C.runPairBacktest({ stats: C.defaultStats() }); }
    catch (e) { data = { ok: false, message: e && e.message ? e.message : "백테스트에 실패했습니다" }; }
    if (data && data.ok) S.pairBacktest = data;
    else toast((data && data.message) || "백테스트에 실패했습니다");
    if (S.mode === "backtest") renderPairBacktest();
    return data;
  }

  function runPairBacktestClick() {
    if (S.backtestBusy) return;
    S.backtestBusy = true;
    renderPairBacktest();
    setTimeout(function () {
      S.backtestBusy = false;
      runPairBacktestNow();
    }, 40);
  }

  function useBacktestRule(ruleId) {
    var r = C.pairRuleInfo(ruleId);
    setPairRule(r.id);
    switchMode("pair");
    toast("⚛️ 1:1 공명 룰을 " + r.emoji + " " + r.name + " (" + r.tag + ")로 바꿨습니다");
  }

  function renderResult(res, opts) {
    opts = opts || {};
    var mask = !!opts.mask;
    var body = $("#resultBody");
    body.innerHTML = "";
    res.games.forEach(function (g, i) {
      var row = el("div", "game-row");
      var balls = mask
        ? g.numbers.map(function () { return '<span class="ball mask">?</span>'; }).join("")
        : g.numbers.map(function (n) { return ballHtml(n); }).join("");
      /* v11: 이 게임 줄을 ⭐ 내 관심표에 담는 버튼 (응가로 공개되기 전에는 숨김) */
      var fav = mask ? "" : favBtnHtml(res.mode, g.numbers, {
        hz: res.mode === "freq" ? (g.hz != null ? g.hz : res.games[0].hz) : null,
        kind: "text", cls: "game-fav",
        /* v25 — 출처 메뉴·적용 룰 태그와 패턴 요약 배지도 관심표에 함께 저장 */
        source: g.sourceTag || C.patternSourceTag(res.mode, g),
        pattern: g.patternBadge || C.patternBadge(g.numbers)
      });
      row.innerHTML = '<span class="game-no">' + (i + 1) + "게임</span>" + '<div class="balls">' + balls + "</div>" + fav;
      body.appendChild(row);
      /* v25 🎯 패턴 요약 배지 + 적용 룰·메뉴 출처 (번호를 가리는 연출 중에는 숨김) */
      if (!mask) {
        var patEl = el("div", "game-pat");
        patEl.innerHTML = patternBadgeHtml(g.numbers, {
          badge: g.patternBadge || C.patternBadge(g.numbers),
          source: g.sourceTag || C.patternSourceTag(res.mode, g),
          guard: g.patternGuard || null
        });
        body.appendChild(patEl);
      }
      /* v14: ⚛️ 1:1 공명 — 최신 회차 각 번호가 어떤 짝을 끌어냈는지(공명도 %)
         v21: 최근 9회차 일괄 스캔이면 그 아래에 누적 순위·추천 조합·회차별 결과를 붙인다 */
      if (res.mode === "pair" && !mask) {
        if (g.pairs && g.pairs.length) body.appendChild(pairCardEl(g, res));
        if (g.rounds && g.rounds.length) body.appendChild(pairNineEl(g, res));
      }
    });
    /* v15 🌀 프랙탈 실시간 조율 — 어느 층·어느 주파수에서 이 번호를 잡았는지 */
    if (res.tuning && !mask) body.appendChild(tunePanelEl(res.tuning, res));
    var meta = res.games[0].numbers.length ? C.MODE_LABEL[res.mode] : "";
    if (res.mode === "freq") meta += " · " + hzShort(res.games[0].hz);
    if (res.mode === "pair") {
      var pg0 = res.games[0] || {};
      if (pg0.rule || pg0.ruleName) {
        var pr0 = C.pairRuleInfo(pg0.rule || S.pairRule);
        meta += " · " + pr0.emoji + " " + pr0.name + " (" + pr0.tag + ")";
      }
      meta += (pg0.rounds && pg0.rounds.length)
        ? " · 최근 " + pg0.rounds.length + "회차 · " + ((pg0.aggregate && pg0.aggregate.totalPairs) || (pg0.rounds.length * C.PAIR_SOURCES)) + "쌍"
        : " · " + (pg0.pairs || []).length + "쌍";
    }
    if (res.tuning) {
      var tn = res.tuning;
      meta += " · " + (tn.source === "ai"
        ? "🤖 AI 조율" + (tn.model ? " (" + tn.model + ")" : "")
        : "🌀 내장 프랙탈" + (tn.error ? " · AI 실패" : ""));
    }
    $("#resultMeta").textContent = mask
      ? (res.mode === "toad" ? "🐸 응가로 공개 중…" : "🔒 6쌍 정밀 스캔·락온 중…")
      : (meta + " · " + res.games.length + "게임");
    $("#resultActions").hidden = false;
    $("#aiActions").hidden = false;
    $("#aiProviderLabel").textContent = providerLabel();
    /* v22 — 1:1 공명 결과가 9회차 일괄 스캔이면 화면 안 AI 위원회 심의 버튼 두 개를 보인다 */
    var showPairComm = !!(res.mode === "pair" && !mask && res.games[0] && res.games[0].rounds && res.games[0].rounds.length);
    var pcb = $("#btnPairCommittee");
    if (pcb) pcb.hidden = !showPairComm;
    var pcba = $("#btnPairCommitteeAll");
    if (pcba) pcba.hidden = !showPairComm;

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
      var pl = res.planet || (res.games[0] && res.games[0].planet) || C.planetProfile(res.games[0].hz);
      note2.innerHTML = '<span class="ico">' + (pl ? "🪐" : "🎚️") + '</span><span>' + (pl
        ? pl.emoji + " " + pl.name + "의 고유주파수 <b>" + pl.hz.toFixed(2) + "Hz</b>" +
          (pl.alt ? " × 지구 슈만 " + pl.alt + "Hz" : "") + " 공명 — 10개 천체가 각자 음으로 공전하는 작은 태양계 배경 위에서 " +
          res.games[0].numbers.join(", ") + "가 가장 크게 울렸습니다"
        : (fp.cosmic
          ? "은하 수소선 <b>1,420.4MHz</b> × 지구 슈만 공명 <b>7.83Hz</b> 보강 간섭에 가장 강하게 울린 번호 — "
          : fp.label + " " + fp.family + "에 공명한 번호 — ") + res.games[0].numbers.join(", ")) + "</span>";
      body.appendChild(note2);
      /* v16: 행성대 공명 — 45개 번호에 깔린 행성 배경파 상위 6개 */
      var pidx = (res.planets && res.planets.index) || (res.games[0] && res.games[0].planets && res.games[0].planets.index);
      var pgain = (res.planets && res.planets.gain) || (res.games[0] && res.games[0].planets && res.games[0].planets.gain) || 0;
      if (pidx) {
        var ptop = [];
        for (var pn = 1; pn <= 45; pn++) ptop.push({ n: pn, v: pidx[pn] });
        ptop.sort(function (a, b) { return b.v - a.v || a.n - b.n; });
        var plLine = el("div", "anomaly-line planet-line");
        plLine.innerHTML = '<span class="ico">🛰️</span><span>10행성 공전 배경파 — 지금 세게 울린 자리 ' +
          ptop.slice(0, 6).map(function (x) { return "<b>" + C.pad2(x.n) + "</b>"; }).join(" · ") +
          ' <i class="pl-gain">(프랙탈 몫의 ' + Math.round(pgain * 100) + "%)" + "</i></span>";
        body.appendChild(plLine);
      }
    }
    /* v13: 네 번째 파동 — 이번 공명에 반영된 최근 회차 정보 */
    var echoNow = res.echo || C.echoInfo();
    if ((res.mode === "freq" || res.mode === "toad") && echoNow.active) {
      var echoLine = el("div", "anomaly-line echo-line");
      echoLine.innerHTML = '<span class="ico">🎯</span><span><b>' + echoNow.span + '회 잔향</b> + <b>' +
        echoNow.last + '회 코드 ' + echoNow.numbers.length + '개</b> — ' +
        echoNow.numbers.map(function (n) {
          var code = C.numberCode(n);
          return n + "(" + code.hz.toFixed(1) + "Hz·" + code.harmonic + "배음)";
        }).join(" · ") + "</span>";
      body.appendChild(echoLine);
      var echoSub = el("div", "echo-sub");
      echoSub.innerHTML = res.mode === "toad"
        ? "🐸 두꺼비의 몸을 타고 이 코드들이 흐르며, 자유로운 뽑기에 은은하게 섞였습니다 (50·30·20%)"
        : "〰️ 선택 주파수·은하·지구 3중 간섭 위에 네 번째 파동으로 겹쳤습니다 (직전 50% · 2회차 전 30% · 3회차 전 20%)";
      body.appendChild(echoSub);
    }
  }

  /* ── 발급 ── */
  function issue() {
    if (S.busy) return;
    if (S.mode === "council") { issueCommittee(); return; }
    var sel = C.normalizeSelection(S.fixed, S.excluded);
    if (!sel.ok) { toast(sel.message); return; }
    S.fixed = sel.fixed; S.excluded = sel.excluded; renderPad();

    S.busy = true;
    $("#btnIssue").classList.add("busy");
    $("#btnIssue").disabled = true;
    $("#resultMeta").textContent = "발급 중…";

    var stats = C.defaultStats();
    var opts = { fixed: sel.fixed, excluded: sel.excluded, games: S.games, stats: stats, patternGuard: S.patternGuard };
    if (S.mode === "freq") opts.hz = S.hz;
    if (S.mode === "pair") opts.rule = C.pairRuleInfo(S.pairRule).id;

    /* v15: 〰️ 주파수 · ⚛️ 1:1 공명은 번호를 뽑는 순간 AI가 프랙탈 파동을 조율한다 */
    if (S.mode === "freq" || S.mode === "pair") { issueTuned(opts); return; }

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

  /* ═══════════════ v15 🤖 프랙탈 실시간 조율 — 발급 과정에 AI가 직접 개입 ═══════════════
     ① 엔진이 상위 공명 후보와 대·중·미시 에너지, 은하·지구·주파수 위상을 넘긴다
     ② AI 가 해석해 최종 6개(1:1 는 6쌍)와 현장 리포트를 돌려준다
     ③ 키·네트워크·시간 문제면 내장 프랙탈 엔진이 매끄럽게 폴백 — 결과에 출처가 갈린다 */
  function endIssueBusy() {
    S.busy = false;
    var btn = $("#btnIssue");
    if (!btn) return;
    btn.classList.remove("busy");
    btn.disabled = false;
    btn.textContent = issueLabel();
  }

  /* v18 — HUD 아래 한 줄에 실제 조율 경로(어느 제공사·모델·키 출처) 또는 키별 실패 사유를 남긴다.
     설정의 🔌 연결 테스트처럼 "지금 어떤 AI 가 잡았는지"가 한눈에 보이게. */
  function tuneHudRouteSet(text, ok) {
    var route = $("#tuneHudRoute");
    if (!route) return;
    route.hidden = !text;
    route.textContent = text || "";
    route.className = "tune-route" + (text ? (ok ? " ok" : " fail") : "");
  }
  function tuneHudRouteReset() { tuneHudRouteSet("", true); }

  /* v18 — 앞선 키가 할당량·키 오류로 막혀 다음 키로 넘어갈 때, 화면에도 그 사실을 보여 준다 */
  function tuneHudRetry(info, failures) {
    var hud = $("#tuneHud");
    if (hud) { hud.hidden = false; hud.className = "tune-hud ai retry"; }
    var text = $("#tuneHudText");
    if (text) text.textContent = "🔌 " + info.label + " 키로 다시 조율 중… (" + info.index + "/" + info.total + ")";
    var meta = $("#tuneHudMeta");
    if (meta) meta.textContent = "앞선 키 " + failures.length + "개 실패 · 자동 전환";
    tuneHudRouteSet(failures.length ? "⚠️ " + C.tuneFailureSummary(failures) : "", false);
    setCaption("🔌 " + info.label + (info.model ? " · " + info.model : "") +
      " 로 다시 조율합니다 — 앞선 AI 키가 막혀 다음 키로 자동 전환했습니다.");
  }

  function showTuneHud(key, total) {
    var hud = $("#tuneHud");
    if (!hud) return;
    hud.hidden = false;
    hud.className = "tune-hud " + (key ? "ai" : "local");
    var text = $("#tuneHudText");
    if (text) text.textContent = key
      ? "🤖 AI가 프랙탈 우주 파동을 실시간 조율 중…"
      : "🌀 내장 프랙탈 엔진이 프랙탈 파동을 조율 중…";
    var meta = $("#tuneHudMeta");
    if (meta) meta.textContent = key
      ? ((key.provider ? key.provider.label : key.id) + " · " + key.source + (total > 1 ? " · 키 " + total + "개 순차 대기" : "") + " · φ 1.618")
      : "φ 1.618 · 137.5° · 1 : φ : φ²";
    /* v18 — 이전 결과의 🔌 경로 줄은 새 조율을 시작할 때 비운다 */
    tuneHudRouteReset();
    var ovs = $("#ovStage");
    if (ovs) ovs.textContent = key ? "🤖 AI 실시간 조율" : "🌀 프랙탈 조율";
    var ovu = $("#ovUniverse");
    if (ovu) ovu.textContent = "1 : φ : φ²";
    setCaption(key
      ? "🤖 " + key.provider.label + "가 은하·지구·선택 주파수 위상과 프랙탈 대주기·중주기·미시 수치를 해석해 최종 6개를 조율하는 중입니다…"
      : "🌀 내장 프랙탈 엔진이 대주기·중주기·미시 파동을 황금비(1:φ:φ²)로 합산해 최종 번호를 조율하는 중입니다…");
    var rm = $("#resultMeta");
    if (rm) rm.textContent = key ? "🤖 AI 실시간 조율 중…" : "🌀 프랙탈 조율 중…";
    var sc = $("#stageCounter");
    if (sc) sc.innerHTML = "🌀 <b>대주기</b> × <b>중주기</b> × <b>미시</b>";
  }

  function tuneHudDone(tuned) {
    var hud = $("#tuneHud");
    if (!hud) return;
    hud.hidden = false;
    var isAI = !!(tuned && tuned.source === "ai");
    hud.className = "tune-hud " + (isAI ? "ai" : "local") + " done" + ((tuned && tuned.error) ? " fail" : "");
    var text = $("#tuneHudText");
    if (text) text.textContent = C.tuneLabel(tuned);
    var meta = $("#tuneHudMeta");
    if (meta) meta.textContent = (tuned && tuned.error)
      ? "AI 실패 → 내장 프랙탈 폴백"
      : (tuned && tuned.ms ? (tuned.ms / 1000).toFixed(1) + "초 만에 조율 완료" : "조율 완료");
    /* v18 — 성공·실패와 무관하게 실제 제공사·모델·키 출처를. 모두 실패면 키별 사유를 그대로 */
    tuneHudRouteSet(C.tuneRouteDetail(tuned), isAI);
  }

  function applyTunedResult(base, tuned) {
    base.tuning = tuned;
    if (!base.games || !base.games.length || !tuned) return base;
    var game = base.games[0];
    if (tuned.numbers && tuned.numbers.length === 6) game.numbers = tuned.numbers.slice();
    /* v25 — AI 조율이 번호를 바꾸면 패턴 배지·균형 여부를 그 번호 기준으로 다시 매긴다 */
    game.pattern = C.patternFeatures(game.numbers);
    game.patternBadge = C.patternBadge(game.numbers);
    game.patternGuard = {
      applied: !!S.patternGuard, balanced: game.pattern.ok,
      relaxed: !!S.patternGuard && !game.pattern.ok, attempts: 1, reasons: []
    };
    if (base.mode === "pair" && tuned.pairs && tuned.pairs.length) {
      /* 같은 짝을 골랐으면 원래 정밀 스캔의 2위·마진까지 살린다 */
      var orig = game.pairs || [];
      game.pairs = tuned.pairs.map(function (p) {
        for (var i = 0; i < orig.length; i++) {
          if (orig[i].from === p.from && orig[i].to === p.to) {
            return {
              from: p.from, to: p.to, pct: p.pct || orig[i].pct, score: p.score || orig[i].score,
              margin: orig[i].margin, runnerUp: orig[i].runnerUp, runnerPct: orig[i].runnerPct,
              planet: orig[i].planet,
              hz: p.hz || orig[i].hz, harmonic: p.harmonic || orig[i].harmonic,
              layer: p.layer, why: p.why
            };
          }
        }
        return p;
      });
      if (game.scan) game.scan.locks = game.pairs.length;
    }
    return base;
  }

  function issueTuned(opts) {
    var mode = S.mode;
    var base;
    try { base = C.issueGames(mode, opts); }
    catch (err) { endIssueBusy(); toast(err && err.message ? err.message : "발급에 실패했습니다"); return; }
    if (!base.ok) { endIssueBusy(); toast(base.message || "발급에 실패했습니다"); return; }
    var game = base.games[0];
    var brief = C.buildTuneBrief(mode, game, { stats: opts.stats, fixed: opts.fixed, excluded: opts.excluded, seed: opts.seed });
    var found = C.tuneKeyProviders(S.keys, S.committee);
    var seq = ++S.tuneSeq;
    showTuneHud(found.length ? found[0] : null, found.length);
    /* v18 — 설정 키 → 다른 제공사 키 → 위원회 슬롯 키를 **앞에서부터 차례로** 시도한다.
       첫 키가 할당량(429)·키 오류·시간 초과·응답 해석 실패로 막혀도 다음 키로 자동 전환하고,
       모두 막혔을 때만 내장 프랙탈로 폴백하며 키별 사유를 결과에 남긴다. */
    var attempts = found.map(function (k, i) {
      var info = {
        id: k.id, model: k.model, source: k.source,
        label: (k.provider && k.provider.label) || k.id, index: i + 1
      };
      return {
        keyInfo: info,
        call: function (prompt) {
          /* 한 키가 조율 전체를 잡아먹지 않게 — 제한 시간에 맞춰 이 키의 요청을 끊고 다음 키로 */
          var ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
          var ms = Math.max(2000, C.TUNE_TIMEOUT_MS - 800);
          var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms) : null;
          var stop = function () { if (timer) clearTimeout(timer); };
          return C.callAI(k.id, k.key, k.model, prompt, {
            timeout: ms, maxTokens: C.TUNE_MAX_TOKENS,
            signal: ctrl ? ctrl.signal : undefined
          }).then(function (r) { stop(); return r; }, function (e) { stop(); throw e; });
        }
      };
    });
    return C.orchestrateTuneMulti(brief, attempts, {
      timeout: C.TUNE_TIMEOUT_MS,
      keyInfo: found[0] || null,
      onAttempt: function (info, failures) {
        if (seq !== S.tuneSeq) return;
        if (info.index > 1) tuneHudRetry(info, failures);
      }
    }).then(function (tuned) {
      if (seq !== S.tuneSeq) return null;
      applyTunedResult(base, tuned);
      tuneHudDone(tuned);
      finishIssue(base);
      return base;
    }, function (err) {
      if (seq !== S.tuneSeq) return null;
      var fallback = C.builtinTune(brief);
      fallback.error = err && err.message ? err.message : "조율 실패";
      applyTunedResult(base, fallback);
      tuneHudDone(fallback);
      finishIssue(base);
      return base;
    });
  }

  function finishIssue(res) {
    S.last = res;
    /* v6: 두꺼비는 응가로 번호가 나오기 전까지, v14: 1:1 공명은 6쌍 락온이 끝날 때까지 결과를 가린다 */
    var staged = res.mode === "toad" || res.mode === "pair";
    renderResult(res, { mask: staged });
    var item = C.historyAdd({
      mode: res.mode,
      games: res.games.map(function (g) { return { numbers: g.numbers }; }),
      fixed: res.fixed, excluded: res.excluded,
      hz: res.mode === "freq" ? res.games[0].hz : 0
    });
    S.lastItemId = item.id;
    res.itemId = item.id;
    /* v7: 이 메뉴의 마지막 결과로 따로 기억해 둔다 (다른 메뉴 갔다 와도 남는다) */
    rememberModeResult(res);
    /* v8: 새 번호면 그 메뉴의 예전 AI 해설은 지운다 */
    clearModeAI(res.mode);
    renderAIForMode(res.mode);
    /* v8: 이 메뉴의 누적 기록에 한 회차로 쌓는다 — 황금두꺼비는 응가로 공개된 뒤에 */
    if (res.mode !== "toad") rememberModeHistory(res);
    /* v16: 주파수 결과표는 3D 무대가 없어도 바로 쌓는다 — 행성 줄도 함께 */
    if (res.mode === "freq" && res.games[0]) rememberFreqResult(res.games[0]);

    var first = res.games[0];
    /* v15: AI가 이미 조율 리포트를 남겼으면 해설 자동 호출은 생략한다(같은 AI를 두 번 부르지 않는다)
       v18: 조율을 시도했다가 실패한 경우(attempted)도 생략 — 같은 키로 또 실패하며 기다리게 하지 않고
       사유는 조율 카드·HUD가 그대로 보여 준다. */
    var hasTune = !!(res.tuning && (res.tuning.source === "ai" || res.tuning.attempted));
    /* 두꺼비는 응가(poop)로 공이 나온 뒤에만 번호를 공개한다. 느린 기기에서도
       애니메이션이 도는 중에 안전장치가 먼저 터져 번호를 미리 흘리지 않도록,
       단계가 진행되는 동안에는 안전시간을 다시 채운다.
       v14 1:1 공명도 6쌍 락온이 끝날 때까지 "?"로 가린다(스캔·락온은 무대에서 보인다). */
    var guardMs = res.mode === "toad" ? Math.max(28000, C.toadBallSeconds(S.toadSpeed) * 6 * 1.25 + 8000)
      : (res.mode === "pair" ? 34000 : 24000);
    var revealed = !staged;
    var lastPhase = null;
    var safety = null;
    var revealToad = function () {
      if (revealed) return;
      revealed = true;
      renderResult(res);
      rememberModeHistory(res);
      /* v22 ⚛️ 1:1 공명 — 스캔이 끝나 결과가 공개되면 선택한 룰로 AI 위원회 3인 심의를 바로 시작 */
      if (res.mode === "pair") pairAfterScanAuto();
      if (C.anyKeyReady(S.keys) && !hasTune) askAI(true);
    };
    var armSafety = function () {
      if (safety) clearTimeout(safety);
      safety = setTimeout(function () {
        safety = null;
        var st = S.toad && S.toad.state;
        if (st && st.running && st.phase !== lastPhase) { lastPhase = st.phase; armSafety(); return; }
        revealToad();
        done();
      }, guardMs);
    };
    var done = function () {
      revealToad();
      if (safety) { clearTimeout(safety); safety = null; }
      S.busy = false;
      $("#btnIssue").classList.remove("busy");
      $("#btnIssue").disabled = false;
      $("#btnIssue").textContent = issueLabel();
    };
    armSafety();
    if (res.mode === "multi") animateMulti(first, done);
    else if (res.mode === "freq") animateFrequency(first, done);
    else if (res.mode === "anomaly") animateAnomaly(first, done);
    else if (res.mode === "pair") animatePair(first, done);
    else runToad(first, done);

    /* AI 키가 있으면 자동으로 해설 요청 — 두꺼비는 번호가 공개된 뒤에.
       v15: 주파수·1:1 공명은 실시간 조율 리포트가 이미 AI 해설을 대신한다 */
    if (!C.anyKeyReady(S.keys)) {
      $("#aiBody").innerHTML = '<div class="empty-state">⚙️ 에 API 키를 넣으면 AI가 프랙탈 파동을 실시간 조율하고 번호를 해설합니다. ' +
        "지금은 내장 프랙탈 엔진 결과만 보여 주는 중입니다.</div>";
    } else if (res.mode !== "toad" && !hasTune) {
      askAI(true);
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

  /* ══════════ 📊 주파수별 공명 결과표 (v6 · v7 공통번호 횟수 순위 · v10 전체 누적 합산) ══════════ */
  /* v10: 표의 7줄(마지막 한 바퀴)만 보여 주는 상단 🌟 공통 번호를 freq 전체 누적 기록으로
     합산한다. 10회를 돌렸으면 10회 전부 — 번호마다 몇 게임에서 나왔는지(N회) 내림차순.
     예전에 표만 저장해 둔 기록이 있거나 누적 기록이 비어 있으면 표 줄 기준으로 물러난다. */
  function freqCommonNow() {
    var entries = C.modeHistoryList(S.modeHistory, "freq");
    var hist = C.freqHistoryCommonStats(entries);
    if (hist.entries > 0) return { list: hist.list, entries: hist.entries, games: hist.games, history: true };
    var rows = C.freqBoardCommonStats(S.freqBoard);
    return { list: rows, entries: 0, games: C.freqBoardRows(S.freqBoard).length, history: false };
  }

  function renderFreqBoard() {
    var body = $("#freqBoardBody");
    if (!body) return;
    var rows = C.freqBoardRows(S.freqBoard);
    var common = C.freqBoardCommon(S.freqBoard);
    var picked = freqCommonNow();
    var commonBox = $("#freqBoardCommon");
    if (!rows.length) {
      body.innerHTML = '<div class="fb-empty">아직 뽑은 주파수가 없습니다. 주파수를 고르고 <b>🎰 번호 발급</b>을 누르면 주파수마다 한 줄씩 쌓입니다.</div>';
      if (commonBox) {
        commonBox.innerHTML = picked.history
          ? commonBoxHtml(picked.list, picked)
          : "같은 번호가 <b>2개 이상</b> 주파수에서 겹치면 금색으로 빛납니다.";
      }
      return;
    }
    var html = "";
    rows.forEach(function (row) {
      var cur = C.freqBoardKey(S.hz) === row.key;
      /* v11: 이 줄을 ⭐ 내 관심표에 체크 — 10회 배지 옆에 ☐/☑️ */
      var fav = favBtnHtml("freq", row.numbers, { hz: row.hz, label: row.label, kind: "check", cls: "fb-fav" });
      html += '<div class="fb-row' + (cur ? " on" : "") + (row.planet ? " planet" : "") + '">' +
        '<span class="fb-label' + (row.planet ? " planet" : "") + '">' + escapeHtml(row.label) +
        (row.planet ? '<i class="fb-hz">' + escapeHtml(row.hzLabel || (C.frequencyProfile(row.hz).hz.toFixed(2) + "Hz")) + "</i>" : "") + "</span>" +
        '<div class="balls">' + row.numbers.map(function (n) {
          return ballHtml(n, "", common.indexOf(n) >= 0 ? { count: 2 } : null);
        }).join("") + "</div>" +
        '<span class="fb-count">' + (row.count > 1 ? row.count + "회" : "1회") + "</span>" +
        fav +
        "</div>";
    });
    body.innerHTML = html;
    if (commonBox) commonBox.innerHTML = commonBoxHtml(picked.list, picked);
    $$("#freqBoardCommon [data-fix-common]").forEach(function (b) {
      b.addEventListener("click", function () { fixCommonNumber(Number(b.getAttribute("data-fix-common"))); });
    });
  }

  /* v7: 공통 번호를 많이 겹친 순서대로 칩으로 — 칩에는 몇 게임에서 나왔는지 보인다.
     가장 많이 겹친 번호는 더 진한 금장 배지로 강조하고, 칩을 탭하면 고정수에 담는다.
     v10: 칩의 N회는 freq 누적 기록 전체(10회면 10회 전부)를 센 값이고, 머리말에 몇 회·
     몇 게임을 합산했는지 함께 적어 '최근 7줄만' 보이던 예전과 헷갈리지 않게 한다. */
  function commonBoxHtml(stats, info) {
    info = info || {};
    var srcNote = info.history ? "전체 누적 기준 · 많이 겹친 순서" : "표의 주파수 줄 기준 · 많이 겹친 순서";
    var meta = info.history
      ? "주파수 <b>" + info.entries + "회</b> · <b>" + info.games + "게임</b> 전부 합산"
      : "";
    var head = '<div class="fb-common-head"><span class="fb-common-title">🌟 공통 번호</span>' +
      '<span class="fb-common-note">' + srcNote + '</span>' +
      (meta ? '<span class="fb-common-meta">' + meta + "</span>" : "") + "</div>";
    if (!stats.length) {
      return head + (info.history
        ? "아직 <b>2게임 이상</b> 겹친 번호가 없습니다 — 주파수를 한 번 더 돌리면 여기에 쌓입니다. (지금 " + info.games + "게임)"
        : "지금은 겹친 번호가 없습니다. 다른 주파수도 뽑아 보세요.");
    }
    var top = stats[0].count;
    var chips = stats.map(function (d) {
      var fixed = S.fixed.indexOf(d.n) >= 0;
      return '<button type="button" class="fb-common-chip' + (d.count === top ? " top" : "") +
        (fixed ? " fixed" : "") + '" data-fix-common="' + d.n + '" aria-pressed="' + fixed +
        '" title=" 탭하면 ' + C.pad2(d.n) + '번을 고정수에 담습니다"><b>' + C.pad2(d.n) +
        "</b><i>" + d.count + "회</i></button>";
    }).join("");
    /* v11: 공통 번호에서 가장 많이 겹친 6개를 한 번에 관심표로 */
    var favAll = "";
    if (stats.length >= LOTTO_PICK) {
      var top6 = stats.slice(0, LOTTO_PICK).map(function (d) { return d.n; });
      favAll = '<div class="fb-common-fav">' +
        favBtnHtml("freq", top6, { label: "공통 최다", kind: "wide", cls: "fb-common-fav-btn" }) +
        "<span>겹친 순서 상위 6개를 관심표로</span></div>";
    }
    return head + '<div class="fb-common-chips">' + chips + "</div>" + favAll;
  }

  function fixCommonNumber(n) { return pinNumber(n); }

  /* ══════════ v8: 메뉴별 누적 중복 순위 · 🏆 오늘 총통계 ══════════ */
  function rememberModeHistory(res) {
    if (!res || !res.mode) return null;
    S.modeHistory = C.modeHistoryPut(S.modeHistory, res.mode, res);
    C.saveModeHistory(S.modeHistory);
    /* 오늘 총평은 오늘 기록이 바뀌면 옛 기록을 설명한 글이 되므로 지운다 */
    if (res.mode !== "total") clearModeAI("total");
    if (S.mode === "total") renderFavorites();
    else renderAccum();
    /* v10: 주파수 표의 🌟 공통 번호도 전체 누적이므로 새 회차가 쌓이면 바로 다시 그린다 */
    if (res.mode === "freq") renderFreqBoard();
    return S.modeHistory;
  }

  /* 번호를 🔒 고정수에 담는 공통 동작 — 누적 순위 칩·오늘 총통계 순위·주파수 공통 칩이 같이 쓴다 */
  function pinNumber(n) {
    n = Number(n);
    if (!(n >= C.LOTTO_MIN && n <= C.LOTTO_MAX)) return false;
    if (S.fixed.indexOf(n) >= 0) { toast("🔒 " + n + "번은 이미 고정수입니다"); return false; }
    if (S.fixed.length >= C.MAX_FIXED) { toast("고정수는 최대 " + C.MAX_FIXED + "개입니다"); return false; }
    S.excluded = S.excluded.filter(function (x) { return x !== n; });
    S.fixed.push(n);
    S.fixed.sort(function (a, b) { return a - b; });
    renderPad();
    if (S.mode !== "total") drawIdle();
    if (S.mode === "freq") renderFreqBoard();
    renderAccum();
    if (S.mode === "total") renderTotal();
    toast("🔒 " + C.pad2(n) + "번을 고정수에 담았습니다");
    return true;
  }

  function accTime(ts) {
    var d = new Date(Number(ts));
    if (!isFinite(d.getTime())) return "";
    if (C.localDateKey(ts) === C.localDateKey(Date.now())) return C.localTimeKey(ts);
    return C.pad2(d.getMonth() + 1) + "." + C.pad2(d.getDate());
  }

  function accumListHtml(entries, mode) {
    var html = '<div class="acc-list-head"><span>누적 기록</span><b>' + entries.length + "회</b><i>최신 회차가 맨 위</i></div>";
    entries.forEach(function (e) {
      html += '<div class="acc-row"><span class="acc-no">' + (e.no || 0) + "회</span><div class=\"acc-games\">";
      (e.games || []).forEach(function (g, gi) {
        var nums = (g.numbers || []).map(function (n) {
          return '<span class="acc-ball" style="background:' + C.ballColor(n) + ";color:" + C.ballTextColor(n) + '">' + n + "</span>";
        }).join("");
        var tags = "";
        if (g.hz != null) tags += '<span class="acc-tag">' + hzShort(g.hz) + "</span>";
        if (g.by) tags += '<span class="acc-tag">' + escapeHtml(g.by) + "</span>";
        if ((e.games || []).length > 1) tags += '<span class="acc-gi">' + (gi + 1) + "</span>";
        /* v11: 예전 회차도 바로 관심표에 담을 수 있게 게임마다 ⭐ */
        var fav = mode ? favBtnHtml(mode, g.numbers, {
          hz: g.hz, kind: "icon", cls: "acc-fav",
          source: C.patternSourceTag(mode, { mode: mode }), pattern: C.patternBadge(g.numbers)
        }) : "";
        html += '<div class="acc-game">' + tags + '<span class="acc-balls">' + nums + "</span>" + fav + "</div>";
      });
      var f = (e.fixed && e.fixed.length) ? "🔒" + e.fixed.join("·") : "";
      html += '</div><span class="acc-side">' + (f ? '<span class="acc-fix">' + f + "</span>" : "") +
        '<span class="acc-time">' + accTime(e.at) + "</span></span></div>";
    });
    return html;
  }

  function renderAccum() {
    var card = $("#accumCard");
    if (!card) return;
    /* v24: 새 🏛️ AI 위원회 탭(최근 33회차)에는 누적 카드가 없다. 구 내부 원탁(council)은 committee 기록을 쓴다 */
    if (S.mode === "total" || S.mode === "committee") { card.hidden = true; return; }
    var mode = S.mode === "council" ? "committee" : S.mode;
    var entries = C.modeHistoryList(S.modeHistory, mode);
    if (!entries.length) { card.hidden = true; return; }
    card.hidden = false;
    var stats = C.modeDupStats(entries);
    var top = stats.maxCount;
    var chips = stats.list.map(function (d) {
      var fixed = S.fixed.indexOf(d.n) >= 0;
      var cls = "fb-common-chip acc-chip" + (d.count >= 2 ? " dup" : " once") +
        (d.count === top ? " top" : "") + (fixed ? " fixed" : "");
      return '<button type="button" class="' + cls + '" data-acc-fix="' + d.n + '" aria-pressed="' + fixed +
        '" title="탭하면 ' + C.pad2(d.n) + '번을 고정수에 담습니다"><b>' + C.pad2(d.n) +
        "</b><i>" + d.count + "회</i></button>";
    }).join("");
    var chipsBox = $("#accChips");
    if (chipsBox) {
      chipsBox.innerHTML = '<div class="acc-note">지금까지 <b>' + stats.entries + "회</b> · <b>" + stats.games +
        "게임</b>에서 나온 번호 <b>" + stats.list.length + "개</b> — 많이 나온 순서</div>" +
        '<div class="acc-chip-row">' + chips + "</div>";
    }
    var listBox = $("#accList");
    if (listBox) listBox.innerHTML = accumListHtml(entries, mode);
    $$("#accChips [data-acc-fix]").forEach(function (b) {
      b.addEventListener("click", function () { pinNumber(Number(b.getAttribute("data-acc-fix"))); });
    });
  }

  function resetModeAccum() {
    if (S.mode === "committee") return;
    var mode = S.mode === "council" ? "committee" : S.mode;
    if (mode === "total") return;
    var entries = C.modeHistoryList(S.modeHistory, mode);
    if (!entries.length) { toast("비울 기록이 없습니다"); return; }
    var ok = true;
    try { ok = window.confirm((C.MODE_LABEL[mode] || mode) + " 누적 기록 " + entries.length + "회를 비울까요?"); } catch (e) { ok = true; }
    if (!ok) return;
    S.modeHistory = C.modeHistoryClearMode(S.modeHistory, mode);
    C.saveModeHistory(S.modeHistory);
    renderAccum();
    /* v10: 주파수 누적을 비우면 표의 🌟 공통 번호도 같은 기준으로 다시 그린다 */
    if (mode === "freq") renderFreqBoard();
    toast("📊 " + (C.MODE_LABEL[mode] || mode) + " 누적 기록을 비웠습니다");
  }

  /* ── 🏆 오늘의 총통계 ── */

  /* ══════════ v11: ⭐ 내 관심표 (여섯 번째 탭) ══════════
     복권방에 들고 가서 이 화면만 보고 마킹하도록, 메뉴별로 담은 조합을 큰 공으로
     묶어 보여 주고 바로 아래에 주파수 체크 줄들과 '체크한 것 중 최다 출현 순위'를
     둔다. 오늘 전체 자동 집계(총통계)와 AI 총평은 맨 아래 접이식으로 남긴다. */
  var FAV_MENU_ORDER = ["multi", "anomaly", "toad", "committee", "pair", "recent33", "solfeggio"];

  function favRowHtml(it, size) {
    var hit = latestHit(it);
    /* v25 — 관심표 목록에서도 출처 메뉴·룰 태그와 패턴 배지를 함께 보여 준다 */
    var meta = (it.source || it.pattern)
      ? '<div class="fav-row-meta">' +
        (it.source ? '<span class="fav-src">' + escapeHtml(it.source) + '</span>' : '') +
        (it.pattern ? '<span class="fav-pat">' + escapeHtml(it.pattern) + '</span>' : '') +
        '</div>'
      : "";
    return '<div class="fav-row' + (hit.count ? " hit" : "") + '">' +
      '<div class="fav-balls">' + it.numbers.map(function (n) {
        return ballHtml(n, size || "xl", { hit: hit.numbers.indexOf(n) >= 0 });
      }).join("") + "</div>" +
      '<button type="button" class="fav-del" data-fav-del="' + escapeHtml(it.key) +
      '" aria-label="관심표에서 빼기" title="관심표에서 빼기">✕</button>' +
      "</div>" + meta;
  }

  /* ══════════ v12: 🎯 최근 회차 당첨번호 카드 (내 관심표 맨 아래) ══════════
     가장 최근 실제 회차(내장 데이터 + 직접 넣은 회차)의 6개 + 보너스를 크게 보여 주고,
     담아 둔 관심표에서 그 회차 번호와 겹친 개수를 배지로 알린다. */
  var LATEST = { draw: null, win: null };

  function latestDrawNow() {
    if (LATEST.draw === null) {
      LATEST.draw = C.latestDraw();
      LATEST.win = {};
      var d = LATEST.draw;
      if (d) for (var i = 0; i < d.nums.length; i++) LATEST.win[d.nums[i]] = 1;
    }
    return LATEST.draw;
  }

  function latestHit(it) {
    latestDrawNow();
    var nums = (it && it.numbers) || [];
    var hit = [];
    for (var i = 0; i < nums.length; i++) if (LATEST.win[nums[i]]) hit.push(nums[i]);
    return { count: hit.length, numbers: hit };
  }

  function favLatestHtml() {
    var d = latestDrawNow();
    if (!d || !d.nums || !d.nums.length) {
      return '<div class="fav-latest-head"><span class="fav-latest-title">🎯 최근 회차 당첨번호</span></div>' +
        '<p class="fav-latest-sub">당첨 데이터를 읽지 못했습니다 — 📊 데이터에서 회차를 확인해 주세요.</p>';
    }
    var m = C.latestDrawMatch(S.favorites, d);
    var balls = d.nums.map(function (n) { return ballHtml(n, ""); }).join("");
    var bonus = d.bonus ? '<span class="fav-latest-plus">+</span>' + ballHtml(d.bonus, "bonus") : "";
    var badge, hits = "";
    if (m.entries > 0) {
      badge = '<span class="fav-latest-badge on">직전 회차 일치 <b>' + m.count + '</b>개</span>';
      hits = '<span class="fav-latest-hits">겹친 번호 <b>' + m.numbers.map(C.pad2).join(" · ") + "</b>" +
        (m.bonusHit ? " · 보너스 " + C.pad2(d.bonus) + "번도 담았습니다" : "") + "</span>";
    } else if (favCount() > 0) {
      badge = '<span class="fav-latest-badge">이번 회차와 겹치는 번호 없음</span>';
      hits = '<span class="fav-latest-hits">실제 당첨은 매 회차 독립 추첨입니다 — 참고용</span>';
    } else {
      badge = '<span class="fav-latest-badge">관심표에 담으면 겹친 번호를 표시합니다</span>';
    }
    return '<div class="fav-latest-head"><span class="fav-latest-title">🎯 최근 회차 당첨번호</span>' +
      '<span class="fav-latest-meta">' + d.no + '회 · ' + C.drawDateText(d.date) + "</span></div>" +
      '<div class="fav-latest-balls">' + balls + bonus + "</div>" +
      '<div class="fav-latest-foot">' + badge + hits + "</div>" +
      '<p class="fav-latest-sub">동행복권 로또 6/45 실제 당첨번호 · 보너스 번호는 금장 표시</p>';
  }

  function favSummaryHtml() {
    var total = favCount();
    var usedMenus = FAV_MENU_ORDER.filter(function (m) { return C.favoritesByMode(S.favorites, m).length > 0; }).length;
    var freqItems = C.favoritesByMode(S.favorites, "freq");
    var html = '<div class="ts-cell"><span>담은 조합</span><b>' + total + '</b><i>개</i></div>' +
      '<div class="ts-cell"><span>담은 메뉴</span><b>' + usedMenus + '</b><i>/' + FAV_MENU_ORDER.length + '</i></div>';
    /* 예전 주파수 탭에서 담아 둔 기록이 남아 있을 때만 주파수 칸을 보여 준다 */
    if (freqItems.length) {
      var st = C.favoriteStats(freqItems);
      var best = st.list[0] || null;
      html += '<div class="ts-cell"><span>주파수 체크</span><b>' + freqItems.length + '</b><i>줄</i></div>' +
        '<div class="ts-cell"><span>주파수 최다</span><b>' + (best ? C.pad2(best.n) : "--") + '</b><i>' +
        (best ? best.count + "회" : "없음") + "</i></div>";
    }
    return html;
  }

  function favEmptyHtml() {
    return '<div class="fav-empty"><span class="fe-ico">⭐</span>' +
      '<b>아직 담은 관심 번호가 없어요</b>' +
      '<span>각 메뉴의 <b>발급 결과</b> · <b>누적 기록</b> · <b>위원회 표</b> · <b>1:1 공명 조합</b>에서 <b>⭐</b>를 누르면 ' +
      "여기에 메뉴별로 모입니다. 복권방에서는 이 화면만 보면 됩니다.</span></div>";
  }

  function favMenusHtml() {
    if (!favCount()) return favEmptyHtml();
    var html = "";
    var emptyModes = [];
    FAV_MENU_ORDER.forEach(function (mode) {
      var items = C.favoritesByMode(S.favorites, mode);
      if (!items.length) { emptyModes.push(C.favoriteMenuLabel(mode).replace(/^\S+\s/, "")); return; }
      html += '<div class="fav-sec" data-mode="' + mode + '">' +
        '<div class="fav-sec-head"><b>' + C.favoriteMenuLabel(mode) + '</b><i>' + items.length + '개</i></div>' +
        items.map(function (it) { return favRowHtml(it, "xl"); }).join("") +
        "</div>";
    });
    if (emptyModes.length) {
      html += '<p class="fav-empty-line">➕ ' + emptyModes.join(" · ") +
        " — 그 메뉴 결과에서 <b>⭐ 담기</b>를 누르면 여기에 쌓입니다.</p>";
    }
    return html;
  }

  function favFreqHtml() {
    var items = C.favoritesByMode(S.favorites, "freq");
    var html = '<div class="fav-sec freq">' +
      '<div class="fav-sec-head"><b>〰️ 주파수 체크</b><i>' + items.length + "줄</i></div>";
    if (!items.length) {
      return html + '<p class="fav-hint">주파수 메뉴의 결과표에서 각 줄 오른쪽 <b>☐</b>를 누르면 그 줄이 여기에 담깁니다.</p></div>';
    }
    items.forEach(function (it) {
      var label = it.label || (it.hz != null ? C.frequencyProfile(it.hz).label : "공통 최다");
      var hit = latestHit(it);
      html += '<div class="fav-row freq-row' + (hit.count ? " hit" : "") + '"><span class="fav-hz">' + escapeHtml(label) + "</span>" +
        '<div class="fav-balls">' + it.numbers.map(function (n) {
          return ballHtml(n, "lg", { hit: hit.numbers.indexOf(n) >= 0 });
        }).join("") + "</div>" +
        '<button type="button" class="fav-del" data-fav-del="' + escapeHtml(it.key) +
        '" aria-label="관심표에서 빼기" title="관심표에서 빼기">✕</button></div>';
    });
    html += "</div>";

    var st = C.favoriteStats(items);
    var top = st.list.slice(0, C.LOTTO_PICK);
    html += '<div class="fav-rank" id="favRank">' +
      '<div class="fav-rank-head"><b>🏆 주파수 체크 중 최다 출현 순위</b><span>' +
      st.entries + "줄 · " + st.games + "게임 합산</span></div>";
    if (top.length) {
      html += '<div class="fav-top6"><span class="fav-top6-label">최다 ' + top.length + "개</span>" +
        '<div class="fav-top6-balls">' + top.map(function (d) {
          return '<span class="fav-pick-ball' + (d.count === st.maxCount ? " top" : "") +
            '" style="background:' + C.ballColor(d.n) + ";color:" + C.ballTextColor(d.n) + '">' +
            C.pad2(d.n) + "<i>" + d.count + "회</i></span>";
        }).join("") + "</div></div>";
    }
    html += '<div class="fav-rank-list">' + st.list.map(function (d) {
      return '<span class="fav-chip' + (d.count === st.maxCount ? " top" : "") + (d.count >= 2 ? " dup" : "") +
        '"><b>' + C.pad2(d.n) + "</b><i>" + d.count + "회</i></span>";
    }).join("") + "</div>";
    html += '<p class="fav-hint">체크한 주파수 줄 ' + st.entries + "줄(" + st.games +
      "게임)만 합산했습니다 · 위 「최다 " + top.length + "개」를 복권방에서 그대로 마킹하세요.</p></div>";
    return html;
  }

  function renderFavorites() {
    var card = $("#totalCard");
    if (!card) return;
    var dateEl = $("#favDate");
    if (dateEl) dateEl.textContent = favDateText();
    var sum = $("#favSummary");
    if (sum) sum.innerHTML = favSummaryHtml();
    var menus = $("#favMenus");
    if (menus) menus.innerHTML = favMenusHtml();
    var freq = $("#favFreq");
    if (freq) {
      var fItems0 = C.favoritesByMode(S.favorites, "freq");
      freq.hidden = !fItems0.length;
      freq.innerHTML = fItems0.length ? favFreqHtml() : "";
    }
    var latest = $("#favLatest");
    if (latest) latest.innerHTML = favLatestHtml();
    var hasAny = favCount() > 0;
    var all = $("#btnFavCopyAll");
    if (all) all.disabled = !hasAny;
    var top = $("#btnFavCopyTop");
    if (top) {
      var fItems1 = C.favoritesByMode(S.favorites, "freq");
      top.disabled = fItems1.length === 0;
      top.hidden = fItems1.length === 0;
    }
    var clr = $("#btnFavClear");
    if (clr) clr.disabled = !hasAny;
    var bsave = $("#btnFavBackupSave");
    if (bsave) bsave.disabled = !hasAny;
    var bweek = $("#btnFavWeek");
    if (bweek) bweek.disabled = !hasAny;
    if (hasAny || (S.mode === "total")) renderFavBackupStatus();
    refreshFavBadge();
    renderTotal();
  }

  function totalEmptyHtml() {
    return '<div class="total-empty"><span class="te-ico">🏆</span>' +
      "<b>오늘은 아직 뽑은 번호가 없어요</b>" +
      "<span>다중통계·이변번호·황금두꺼비·AI 위원회·1:1 공명에서 번호를 발급하면<br>오늘 날짜 기준으로 여기 한 번에 모아 순위를 매깁니다.</span></div>";
  }

  function totalRankHtml(st) {
    var top = st.maxCount || 1;
    var html = '<div class="total-rank-head"><h3>🏆 오늘 전체 최다 중복 순위</h3>' +
      "<span>" + st.list.length + "개 번호 · " + st.games + "게임</span></div>";
    html += '<div class="rank-rows">';
    st.list.forEach(function (d, i) {
      var fixed = S.fixed.indexOf(d.n) >= 0;
      var srcs = (st.byNumber[d.n] || []).map(function (m) { return C.modeShort(m); }).join("·");
      var w = Math.max(10, Math.round((d.count / top) * 100));
      html += '<button type="button" class="rank-row' + (i === 0 ? " top" : "") +
        (d.count >= 2 ? " dup" : " once") + (fixed ? " fixed" : "") +
        '" data-total-fix="' + d.n + '" aria-pressed="' + fixed +
        '" title="탭하면 ' + C.pad2(d.n) + '번을 고정수에 담습니다">' +
        '<span class="rank-no">' + (i + 1) + "</span>" +
        ballHtml(d.n) +
        '<span class="rank-bar"><i style="width:' + w + '%"></i></span>' +
        '<span class="rank-cnt">' + d.count + "회</span>" +
        '<span class="rank-src">' + srcs + "</span>" +
        "</button>";
    });
    html += "</div>";
    return html;
  }

  function totalModesHtml(st) {
    var html = '<div class="tm-head"><h3>📋 메뉴별 오늘 요약</h3><span>오늘 뽑은 횟수 · 최다 번호</span></div>';
    C.MODE_RESULT_MODES.forEach(function (id) {
      var m = st.modes[id];
      var label = C.MODE_LABEL[id] || id;
      if (!m) {
        html += '<div class="tm-row empty"><span class="tm-name">' + label +
          '</span><span class="tm-meta">오늘 기록 없음</span></div>';
        return;
      }
      var tops = m.list.slice(0, 3).map(function (d) {
        return '<span class="tm-num"><b>' + C.pad2(d.n) + "</b>" + d.count + "회</span>";
      }).join("");
      html += '<div class="tm-row"><span class="tm-name">' + label + "</span>" +
        '<span class="tm-meta">' + m.entries + "회 · " + m.games + "게임</span>" +
        '<span class="tm-nums">' + tops + "</span></div>";
    });
    return html;
  }

  function renderTotal() {
    var card = $("#totalCard");
    if (!card) return;
    var today = C.localDateKey(Date.now());
    var st = C.todayTotalStats(S.modeHistory, today);
    var has = st.entries > 0;
    var dateEl = $("#totalDate");
    if (dateEl) dateEl.textContent = today.replace(/-/g, ".") + " · 오늘";
    var top6 = C.topRankedNumbers(st, 6);
    var best = st.list[0] || null;

    var sum = $("#totalSummary");
    if (sum) {
      sum.innerHTML =
        '<div class="ts-cell"><span>오늘 발급</span><b>' + st.entries + "</b><i>회</i></div>" +
        '<div class="ts-cell"><span>총 게임</span><b>' + st.games + "</b><i>게임</i></div>" +
        '<div class="ts-cell"><span>참여 메뉴</span><b>' + st.activeMenus + "</b><i>/5</i></div>" +
        '<div class="ts-cell"><span>최다 출현</span><b>' + (best ? C.pad2(best.n) : "--") + "</b><i>" +
        (best ? best.count + "회" : "기록 없음") + "</i></div>";
    }

    var topBox = $("#totalTopBalls");
    if (topBox) {
      topBox.innerHTML = has
        ? '<span class="tt-label">🏅 최다 출현 TOP ' + top6.length + "</span><div class=\"balls\">" +
          top6.map(function (n) { return ballHtml(n); }).join("") + "</div>"
        : "";
    }

    var rank = $("#totalRank");
    if (rank) rank.innerHTML = has ? totalRankHtml(st) : totalEmptyHtml();

    var modesBox = $("#totalModes");
    if (modesBox) modesBox.innerHTML = has ? totalModesHtml(st) : "";

    ["#btnTotalCopyTop", "#btnTotalFixTop", "#btnTotalReset"].forEach(function (sel) {
      var b = $(sel);
      if (b) b.disabled = !has;
    });

    $$("#totalRank [data-total-fix]").forEach(function (b) {
      b.addEventListener("click", function () { pinNumber(Number(b.getAttribute("data-total-fix"))); });
    });
    renderTotalAI();
  }

  function copyTotalTop() {
    var st = C.todayTotalStats(S.modeHistory, C.localDateKey(Date.now()));
    if (!st.list.length) { toast("오늘 뽑은 번호가 없습니다"); return; }
    copyText(C.formatTopNumbers(st, 6));
  }

  function fixTotalTop() {
    var st = C.todayTotalStats(S.modeHistory, C.localDateKey(Date.now()));
    var top = C.topRankedNumbers(st, C.MAX_FIXED);
    if (!top.length) { toast("오늘 뽑은 번호가 없습니다"); return; }
    var added = 0;
    top.forEach(function (n) {
      if (S.fixed.length >= C.MAX_FIXED) return;
      if (S.fixed.indexOf(n) >= 0) return;
      S.excluded = S.excluded.filter(function (x) { return x !== n; });
      S.fixed.push(n);
      added++;
    });
    S.fixed.sort(function (a, b) { return a - b; });
    renderPad();
    renderTotal();
    toast(added
      ? "🔒 TOP " + added + "개를 고정수에 담았습니다 (" + S.fixed.join("·") + ")"
      : "이미 고정수에 담겨 있습니다 (" + S.fixed.join("·") + ")");
  }

  function resetToday() {
    var today = C.localDateKey(Date.now());
    var st = C.todayTotalStats(S.modeHistory, today);
    if (!st.entries) { toast("오늘 기록이 없습니다"); return; }
    var ok = true;
    try { ok = window.confirm("오늘(" + today + ") 다섯 메뉴에서 뽑은 기록 " + st.entries + "회를 지울까요? 지난 날짜 기록은 남습니다."); } catch (e) { ok = true; }
    if (!ok) return;
    S.modeHistory = C.modeHistoryClearDate(S.modeHistory, today);
    C.saveModeHistory(S.modeHistory);
    clearModeAI("total");
    renderTotal();
    renderFreqBoard();
    toast("🗑️ 오늘 기록을 초기화했습니다");
  }

  function rememberFreqResult(result) {
    var hz = result.hz;
    var prof = C.frequencyProfile(hz);
    S.freqBoard = C.freqBoardPut(S.freqBoard, {
      hz: hz,
      label: prof.label,
      numbers: result.numbers,
      at: Date.now()
    });
    C.saveFreqBoard(S.freqBoard);
    renderFreqBoard();
  }

  /* v10: 초기화는 표와 freq 누적 기록을 '함께' 비운다. 표만 지우면 🌟 공통 번호(전체
     누적)가 예전 숫자를 그대로 들고 있어 서로 어긋나기 때문이다. */
  function resetFreqBoard() {
    var rows = C.freqBoardRows(S.freqBoard);
    var entries = C.modeHistoryList(S.modeHistory, "freq");
    if (!rows.length && !entries.length) { toast("비울 주파수 기록이 없습니다"); return; }
    var ok = true;
    try {
      ok = window.confirm("주파수 결과표" + (entries.length ? "와 누적 기록 " + entries.length + "회" : "") +
        "를 함께 비울까요?\n🌟 공통 번호도 처음부터 다시 쌓입니다.");
    } catch (e) { ok = true; }
    if (!ok) return;
    S.freqBoard = C.clearFreqBoard();
    S.modeHistory = C.modeHistoryClearMode(S.modeHistory, "freq");
    C.saveModeHistory(S.modeHistory);
    renderFreqBoard();
    renderAccum();
    toast("📊 주파수 결과표와 누적 기록을 함께 비웠습니다");
  }

  /* ══════════ v19 🎵 솔페지오 9음계 순차 공명 ══════════
     김규봉님: "솔페지오 주파수를 순서대로 흘려보냈을 때 반응을 하는 숫자들 중 가장 많은
     반응을 한 것을 뽑아내는 것" — 실행은 AI 위원회가 한다.
     174Hz 근본부터 963Hz 왕관까지 한 음씩 0.9초씩 흘려보낸다. 음마다
      ① 3D/2D 무대의 파동 색·배지가 그 음으로 바뀌고(파동 한 겹 burst),
      ② 소리 켜짐이면 그 음(174~963Hz)이 실제로 짧게 울리고,
      ③ 그 음의 반응 상위 9개가 단계 칩과 표에 차례로 쌓인다.
     9음을 다 지나면 누적 집계로 '가장 많은 음에서 반응한 6개'를 뽑아 보여 주고,
     키가 있으면 AI 가 9단계 표를 받아 최종 조율하고, 🏛️ 버튼으로 위원회에 바로 넘긴다. */
  function solfNow() { return (S.solf && S.solf.summary) ? S.solf.summary : null; }

  function solStepBadge(step) {
    var badge = $("#solBadge");
    if (!badge) return;
    if (!step) { badge.hidden = true; return; }
    badge.hidden = false;
    badge.style.setProperty("--sc", step.color || "#9be8ff");
    badge.textContent = "🎵 " + step.label + " " + step.emoji + " " + step.name + " · " + (step.index + 1) + "/9";
  }

  function solStepsHtml() {
    var steps = (S.solf && S.solf.steps) || [];
    var running = !!(S.solf && S.solf.running);
    var cur = running && S.solf ? S.solf.index : -1;
    return C.SOLFEGGIO.map(function (s, i) {
      var got = steps[i];
      var on = running && cur === i;
      var cls = "sol-step " + (on ? "on" : (got ? "done" : "idle"));
      var top = got ? ("최고 " + C.pad2(got.topNumber)) : (on ? "듣는 중…" : "대기");
      var prog = got ? 1 : 0;
      return '<div class="' + cls + '" style="--sc:' + s.color + ";--p:" + prog + '">' +
        '<span class="ss-hz">' + s.label + '</span>' +
        '<span class="ss-name">' + s.emoji + " " + s.name + '</span>' +
        '<span class="ss-top">' + top + '</span><i></i></div>';
    }).join("");
  }

  /* 9음계별 반응 표 — 음마다 반응 상위 9개, 그 음의 최고 반응은 금색 */
  function solTableHtml(summary) {
    if (!summary || !summary.steps || !summary.steps.length) return "";
    return '<div class="sol-table">' + summary.steps.map(function (st) {
      return '<div class="sol-trow" style="--sc:' + (st.color || "#cfc6e4") + '">' +
        '<span class="st-hz">' + st.label + '<br><i style="font-style:normal;font-size:8px;opacity:.8">' + st.name + '</i></span>' +
        '<span class="st-nums">' + (st.reactions || []).map(function (r) {
          return r.n === st.topNumber ? "<b>" + C.pad2(r.n) + "</b>" : C.pad2(r.n);
        }).join(" ") + '</span>' +
        '<span class="st-pct">' + Math.round(st.topPct) + "%</span></div>";
    }).join("") + "</div>";
  }

  /* 누적 순위 칩 — 9음 중 몇 음에서 반응했는지(반응 % 합 순서) */
  function solRankHtml(summary) {
    var list = (summary && summary.ranking) || [];
    if (!list.length) return "";
    var top = summary.numbers || [];
    return '<div class="sol-rank">' + list.slice(0, 12).map(function (d) {
      var isTop = top.indexOf(d.n) >= 0;
      return '<span class="sol-rank-chip' + (isTop ? " top" : "") + '"><b>' + C.pad2(d.n) + '</b>' +
        d.count + "음·" + Math.round(d.sum) + "%</span>";
    }).join("") + "</div>";
  }

  /* AI 조율(또는 내장) 결과 — 누적 집계와 AI 최종 6개를 나란히 */
  function solTunedHtml(summary, tuned) {
    if (!tuned || !tuned.source) return "";
    var isAI = tuned.source === "ai";
    var route = String(tuned.route || C.tuneRouteDetail(tuned) || "");
    var head = '<div class="sol-ai-head"><b>' + (isAI ? "🤖 AI 최종 조율" : "🌀 내장 엔진 집계") + '</b>' +
      '<span>' + escapeHtml(isAI ? (tuned.model || tuned.providerLabel || "AI") : "AI 키 없이 누적 집계 그대로") + '</span>' +
      (route ? '<span class="sol-route ' + (isAI ? "ok" : "fail") + '">' + escapeHtml(route) + '</span>' : "") + '</div>';
    var nums = (tuned.numbers && tuned.numbers.length === C.LOTTO_PICK) ? tuned.numbers : (summary.numbers || []);
    var changed = nums.join(",") !== (summary.numbers || []).join(",");
    var balls = '<div class="balls">' + nums.map(function (n) { return ballHtml(n, ""); }).join("") + '</div>';
    var fav = favBtnHtml("solfeggio", nums, { label: "🎵 솔페지오 " + (isAI ? "AI 조율" : "최다"), kind: "text", cls: "sol-fav" });
    var report = tuned.report ? '<div class="sol-report">' + escapeHtml(tuned.report) + '</div>' : "";
    var err = tuned.error ? '<p class="sol-note">⚠️ ' + escapeHtml(tuned.error) + " → 누적 집계로 마무리했습니다.</p>" : "";
    return '<div class="sol-final" style="border-color:rgba(110,231,168,0.42)">' +
      head + balls + '<div class="sol-final-sub">' + (changed ? "AI 가 9음계 반응을 해석해 집계와 다르게 조율했습니다." : "AI 가 9음계 반응을 해석해 집계와 같은 6개로 모았습니다.") + "</div>" +
      '<div class="sol-final-head" style="margin-top:6px">' + fav + "</div></div>" + report + err;
  }

  function renderSolfeggio() {
    var card = $("#solfeggioCard");
    if (!card) return;
    var meta = $("#solfeggioMeta");
    var stepsBox = $("#solfeggioSteps");
    var body = $("#solfeggioResult");
    var startBtn = $("#btnSolfeggio");
    var stopBtn = $("#btnSolfeggioStop");
    var aiBtn = $("#btnSolfeggioAI");
    var comBtn = $("#btnSolfeggioCommittee");
    var prog = $("#solfeggioProgress");
    var bar = $("#solfeggioBar");
    var running = !!(S.solf && S.solf.running);
    var summary = solfNow();
    if (stepsBox) stepsBox.innerHTML = solStepsHtml();
    if (meta) {
      meta.textContent = running
        ? ("스캔 중 " + ((S.solf.index < 0 ? 0 : S.solf.index + 1)) + "/9 " + (S.solf.index >= 0 && S.solf.steps[S.solf.index] ? S.solf.steps[S.solf.index].label : ""))
        : (summary
          ? (summary.stepCount + "음계 완료 · 최다 " + (summary.numbers || []).map(C.pad2).join("·"))
          : "아직 없음");
    }
    if (startBtn) {
      startBtn.hidden = running;
      startBtn.disabled = running;
      startBtn.textContent = summary ? "🔄 솔페지오 9음계 다시 돌리기" : "🎵 솔페지오 9음계 공명 시작";
    }
    if (stopBtn) stopBtn.hidden = !running;
    if (aiBtn) aiBtn.hidden = running || !summary;
    if (comBtn) comBtn.hidden = running || !summary;
    if (prog) prog.hidden = !running;
    if (bar) bar.style.width = (running ? Math.round(((S.solf.index + 1) / C.SOLFEGGIO.length) * 100) : 0) + "%";
    if (!body) return;
    if (running) {
      var curStep = S.solf.index >= 0 ? S.solf.steps[S.solf.index] : null;
      body.innerHTML = curStep
        ? '<div class="sol-note">🎵 ' + curStep.order + "음 " + curStep.label + " " + curStep.emoji + " " + curStep.name + " — " + curStep.desc +
          " · 반응 상위 " + curStep.reactions.length + "개: " + curStep.reactions.map(function (r) { return C.pad2(r.n); }).join(" ") + "</div>"
        : '<div class="sol-note">174Hz 근본부터 차례로 흘려보냅니다…</div>';
      return;
    }
    if (!summary) {
      body.innerHTML = '<div class="sol-note">🎵 버튼을 누르면 174Hz → 963Hz 9음을 한 음씩 흘려보냅니다 (9초 남짓).</div>';
      return;
    }
    var top = summary.ranking && summary.ranking[0] ? summary.ranking[0] : null;
    var finalHtml = '<div class="sol-final">' +
      '<div class="sol-final-head"><b>🏆 9음계 최다 반응 6개</b>' +
      '<span>' + summary.stepCount + "음 누적 · " + (top ? C.pad2(top.n) + "번 " + top.count + "음" : "") + '</span>' +
      '<button type="button" id="btnSolCopy" class="sol-btn" style="padding:3px 7px;font-size:9.5px;margin-left:auto">📋 복사</button></div>' +
      '<div class="balls">' + summary.numbers.map(function (n) { return ballHtml(n, ""); }).join("") + '</div>' +
      '<div class="sol-final-head" style="margin-top:6px">' +
      favBtnHtml("solfeggio", summary.numbers, { label: "🎵 솔페지오 최다", kind: "text", cls: "sol-fav" }) + '</div>' +
      '<div class="sol-final-sub">' + summary.stepCount + "음 중 가장 많은 음에서 함께 울린 번호" +
      (summary.bestStep ? " · 가장 세게 울린 음 " + summary.bestStep.label + " " + summary.bestStep.name : "") +
      " · 동률은 반응 % 합계 순</div></div>";
    body.innerHTML = finalHtml + solTableHtml(summary) + solRankHtml(summary) +
      solTunedHtml(summary, summary.tuned) +
      '<p class="sol-note">🎵 반응한 번호만 모은 순위입니다 · 실제 당첨은 매 회차 독립 추첨이라 어떤 음도 당첨을 보장하지 않습니다.</p>';
    var cb = $("#btnSolCopy");
    if (cb) cb.addEventListener("click", solfeggioCopy);
    paintFavButtons();
  }

  function solfeggioCopy() {
    var summary = solfNow();
    if (!summary) return;
    var lines = ["🎵 솔페지오 9음계 순차 공명 (174→963Hz)"];
    (summary.steps || []).forEach(function (st) {
      lines.push(st.order + "음 " + st.label + " " + st.name + " — 최고 " + C.pad2(st.topNumber) + " · " +
        (st.reactions || []).map(function (r) { return C.pad2(r.n); }).join(" "));
    });
    lines.push("\n최다 반응 6개: " + (summary.numbers || []).map(C.pad2).join("  "));
    if (summary.tuned && summary.tuned.numbers && summary.tuned.numbers.length) {
      lines.push("AI 최종 조율 6개: " + summary.tuned.numbers.map(C.pad2).join("  "));
    }
    lines.push("— " + C.LOTTO_DISCLAIMER);
    copyText(lines.join("\n"));
  }

  /* 한 음을 무대·소리·화면에 동시에 흘려보낸다 */
  function applySolfeggioStage(step) {
    if (!step) return;
    var u = ensureUniverse();
    if (u) {
      u.setHz(step.hz);
      if (u.burst) u.burst(step.color, 1.05);
    }
    solStepBadge(step);
    var sc = $("#stageCounter");
    if (sc) sc.innerHTML = "<b>" + step.label + "</b> " + step.emoji + " " + step.name + " · " + (step.index + 1) + "/9";
    var ov = $("#ovStage");
    if (ov) ov.textContent = "🎵 " + step.label + " 솔페지오";
    var ovu = $("#ovUniverse");
    if (ovu) ovu.textContent = (step.index + 1) + "/9 · " + step.meaning;
    setCaption("🎵 " + step.order + "음 " + step.label + " " + step.emoji + " " + step.name + " — " + step.desc +
      " (반응 최고 " + C.pad2(step.topNumber) + " · " + step.topPct + "%)");
    var hzn = $("#hzNote");
    if (hzn) hzn.textContent = "🎵 " + step.label + " " + step.name + " " + (step.index + 1) + "/9";
    var fc = $("#freqCaption");
    if (fc) fc.textContent = "🎵 " + step.label + " " + step.name + " — " + step.reactions.map(function (r) { return C.pad2(r.n); }).join(" ");
    if (AUD.on) playPlan(C.solfeggioAudioPlan(step.hz), 0.9);
  }

  function solfeggioCompute(sel, seed) {
    var stats = C.defaultStats();
    var out = [];
    for (var i = 0; i < C.SOLFEGGIO.length; i++) {
      var step = C.solfeggioStep(i, { fixed: sel.fixed, excluded: sel.excluded, stats: stats, seed: seed });
      if (!step.ok) return { ok: false, message: step.message, steps: out };
      out.push(step);
    }
    return { ok: true, steps: out };
  }

  function solfeggioFinish(opts) {
    opts = opts || {};
    if (!S.solf) return null;
    S.solf.running = false;
    var summary = C.solfeggioAggregate(S.solf.steps, { fixed: S.fixed, excluded: S.excluded });
    S.solf.summary = summary;
    S.solf.index = C.SOLFEGGIO.length - 1;
    C.saveSolfeggio(summary);
    endIssueBusy();
    solStepBadge(null);
    if (!opts.quiet) {
      setCaption("🎵 솔페지오 9음계 완료 — 가장 많은 음에서 함께 울린 " + summary.numbers.map(C.pad2).join(" · ") + " (반응 " + summary.reactionTop + "음)");
      var sc = $("#stageCounter");
      if (sc) sc.innerHTML = "🎵 <b>" + summary.stepCount + "</b>음계 · 최다 <b>" + summary.numbers.map(C.pad2).join(" ") + "</b>";
      var hzn = $("#hzNote");
      if (hzn) hzn.textContent = "🎵 9음계 완료 · 최다 " + summary.numbers.map(C.pad2).join("·");
      var fc = $("#freqCaption");
      if (fc) fc.textContent = "🎵 솔페지오 9음계 — 최다 반응 " + summary.numbers.join(" · ");
    }
    renderSolfeggio();
    var found = C.tuneKeyProviders(S.keys, S.committee);
    if (opts.ai && found.length) solfeggioAI(true);
    else if (opts.ai && !opts.quiet) toast("🎵 9음계 완료 · AI 키가 없어 누적 집계로 마무리했습니다");
    return summary;
  }

  function solfeggioStart() {
    if (S.busy) { toast("발급 중입니다. 잠시만요!"); return; }
    var sel = C.normalizeSelection(S.fixed, S.excluded);
    if (!sel.ok) { toast(sel.message); return; }
    var seq = ++S.solfSeq;
    var seed = "sol|" + Date.now() + "|" + Math.random();
    S.solf = { running: true, index: -1, steps: [], summary: null, tuned: null, seed: seed, started: Date.now() };
    S.busy = true;
    var btn = $("#btnIssue");
    if (btn) { btn.classList.add("busy"); btn.disabled = true; }
    setCaption("🎵 솔페지오 9음계 — 174Hz 근본부터 963Hz 왕관까지 한 음씩 흘려보냅니다…");
    renderSolfeggio();
    var i = 0;
    var tick = function () {
      if (seq !== S.solfSeq || !S.solf || !S.solf.running) return;
      if (i >= C.SOLFEGGIO.length) { solfeggioFinish({ ai: true }); return; }
      var step = C.solfeggioStep(i, { fixed: sel.fixed, excluded: sel.excluded, stats: C.defaultStats(), seed: seed });
      if (!step.ok) { solfeggioStop(true); toast(step.message || "솔페지오 공명에 실패했습니다"); return; }
      S.solf.steps.push(step);
      S.solf.index = i;
      applySolfeggioStage(step);
      renderSolfeggio();
      i++;
      setTimeout(tick, C.SOLFEGGIO_STEP_MS);
    };
    tick();
  }

  /* 테스트·스크린샷용 — 9음을 한 번에 계산해 바로 결과를 그린다 */
  function solfeggioRunSync(opts) {
    opts = opts || {};
    var sel = C.normalizeSelection(S.fixed, S.excluded);
    if (!sel.ok) return { ok: false, message: sel.message };
    var seed = (opts.seed == null) ? ("sol-sync|" + Date.now()) : opts.seed;
    var got = solfeggioCompute(sel, seed);
    if (!got.ok) return got;
    S.solfSeq++;
    S.solf = { running: false, index: C.SOLFEGGIO.length - 1, steps: got.steps, summary: null, tuned: null, seed: seed };
    if (got.steps.length) applySolfeggioStage(got.steps[got.steps.length - 1]);
    var summary = solfeggioFinish({ quiet: !!opts.quiet });
    return { ok: true, summary: summary };
  }

  function solfeggioStop(silent) {
    if (!S.solf) return;
    var was = S.solf.running;
    S.solfSeq++;
    S.solf.running = false;
    endIssueBusy();
    solStepBadge(null);
    renderSolfeggio();
    if (was && !silent) toast("⏹ 솔페지오 스캔을 멈췄습니다");
  }

  /* AI 최종 조율 — 9단계 반응 표를 그대로 넘기고, 실패하면 내장 집계로 매끄럽게 */
  function solfeggioAI(auto) {
    var summary = solfNow();
    if (!summary) { toast("먼저 솔페지오 9음계를 돌려 주세요"); return Promise.resolve(null); }
    if (S.solf.aiBusy) return Promise.resolve(null);
    var brief = C.solfeggioBrief(summary, { stats: C.defaultStats(), fixed: S.fixed, excluded: S.excluded, seed: S.solf.seed });
    var found = C.tuneKeyProviders(S.keys, S.committee);
    if (!found.length) {
      var local = C.builtinTune(brief);
      S.solf.tuned = local; summary.tuned = local;
      C.saveSolfeggio(summary);
      renderSolfeggio();
      if (!auto) toast("AI 키가 없어 내장 엔진 집계로 마무리했습니다");
      return Promise.resolve(local);
    }
    S.solf.aiBusy = true;
    renderSolfeggio();
    var seq = S.solfSeq;
    var attempts = found.map(function (k, i) {
      var info = {
        id: k.id, model: k.model, source: k.source,
        label: (k.provider && k.provider.label) || k.id, index: i + 1
      };
      return {
        keyInfo: info,
        call: function (prompt) {
          var ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
          var ms = Math.max(2000, C.TUNE_TIMEOUT_MS - 800);
          var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, ms) : null;
          var stop = function () { if (timer) clearTimeout(timer); };
          return C.callAI(k.id, k.key, k.model, prompt, {
            timeout: ms, maxTokens: C.TUNE_MAX_TOKENS,
            signal: ctrl ? ctrl.signal : undefined
          }).then(function (r) { stop(); return r; }, function (e) { stop(); throw e; });
        }
      };
    });
    return C.orchestrateTuneMulti(brief, attempts, {
      timeout: C.TUNE_TIMEOUT_MS, keyInfo: found[0] || null,
      onAttempt: function (info, failures) {
        if (seq !== S.solfSeq) return;
        if (info.index > 1) tuneHudRetry(info, failures);
      }
    }).then(function (tuned) {
      if (seq !== S.solfSeq || !S.solf) return null;
      S.solf.aiBusy = false;
      S.solf.tuned = tuned;
      if (S.solf.summary) S.solf.summary.tuned = tuned;
      C.saveSolfeggio(S.solf.summary);
      renderSolfeggio();
      tuneHudDone(tuned);
      return tuned;
    }, function (err) {
      var fallback = C.builtinTune(brief);
      fallback.error = err && err.message ? err.message : "조율 실패";
      if (S.solf) {
        S.solf.aiBusy = false;
        S.solf.tuned = fallback;
        if (S.solf.summary) S.solf.summary.tuned = fallback;
        C.saveSolfeggio(S.solf.summary);
        renderSolfeggio();
      }
      return fallback;
    });
  }

  /* 🏛️ AI 위원회로 최종 심의 — 9음계 반응 표를 위원회 프롬프트에 실어 바로 소집한다 */
  function solfeggioToCommittee() {
    var summary = solfNow();
    if (!summary) { toast("먼저 솔페지오 9음계를 돌려 주세요"); return; }
    S.committeeExtra = C.solfeggioLines(summary);
    S.committeeSolfeggio = summary;
    switchMode("council");
    var box = $("#committeeSolfeggio");
    if (box) {
      box.hidden = false;
      box.innerHTML = "🎵 솔페지오 9음계 반응을 함께 심의합니다 — 최다 <b>" +
        summary.numbers.map(C.pad2).join(" · ") + "</b> · 9음 중 <b>" + summary.reactionTop + "</b>음에서 반응";
    }
    toast("🏛️ 위원회가 솔페지오 9음계 반응을 안고 심의합니다");
    issueCommittee();
  }

  /* ⚛️ v21 — 최근 9회차 1:1 공명 조합을 AI 위원회 핵심 재료로 넘긴다.
     원시 당첨번호가 아니라 회차별 1:1 공명 6개 조합 9세트·최다 공명 번호·평균 공명도를
     위원들 프롬프트에 실어 각자 관점으로 다음 회차 번호를 조합·선별하게 한다. */
  function pairToCommittee() {
    var data = pairNineFromMode();
    if (!data) { toast("먼저 ⚛️ 1:1 정밀 스캔을 실행해 주세요"); return; }
    S.committeePair = data;
    S.committeeExtra = null;
    S.committeeSolfeggio = null;
    switchMode("council");
    var box = $("#committeePair");
    if (box) {
      box.hidden = false;
      box.innerHTML = "⚛️ 최근 " + data.count + "회차(" + data.earliest + "~" + data.latest + "회) 1:1 공명 조합을 핵심 재료로 심의합니다 — 최다 공명 <b>" +
        (data.topNumbers || []).map(C.pad2).join(" · ") + "</b> · 평균 <b>" + data.avgPct + "%</b>";
    }
    toast("🏛️ 위원회가 최근 " + data.count + "회차 1:1 공명 조합을 안고 심의합니다");
    issueCommittee();
  }

  /* ══════════ 🔊 주파수 소리 (Web Audio · v6) ══════════
     iPhone 구형·Web Audio 없는 환경에서는 AudioContext 가 없을 수 있으므로
     생성자를 먼저 확인하고, 없으면 조용히 넘어간다(소리 버튼도 비활성). */
  var AUD = { ctx: null, master: null, voice: null, on: false, hz: null, tail: 0 };

  function audioCtor() {
    if (typeof window === "undefined") return null;
    return window.AudioContext || window.webkitAudioContext || null;
  }

  function ensureAudio() {
    var AC = audioCtor();
    if (!AC) return null;
    if (!AUD.ctx) {
      try { AUD.ctx = new AC(); } catch (e) { return null; }
      try {
        AUD.master = AUD.ctx.createGain();
        AUD.master.gain.value = 0.9;
        AUD.master.connect(AUD.ctx.destination);
      } catch (e) { AUD.ctx = null; return null; }
    }
    try { if (AUD.ctx.state === "suspended" && AUD.ctx.resume) AUD.ctx.resume(); } catch (e) {}
    return AUD.ctx;
  }

  function dropVoice(fade) {
    var v = AUD.voice;
    AUD.voice = null;
    if (!v) return;
    try {
      var t = AUD.ctx.currentTime;
      var f = fade == null ? 0.35 : fade;
      v.out.gain.cancelScheduledValues(t);
      v.out.gain.setValueAtTime(v.out.gain.value, t);
      v.out.gain.linearRampToValueAtTime(0, t + f);
      v.oscs.forEach(function (o) { try { o.stop(t + f + 0.05); } catch (e) {} });
    } catch (e) {}
  }

  /* 파동음 하나를 낸다. release(초)를 주면 그 시간 뒤 스스로 스르르 사라진다(스캔·락온 한 방). */
  function playPlan(plan, release) {
    if (!AUD.on || !plan) return;
    var ctx = ensureAudio();
    if (!ctx) return;
    dropVoice(0.3);
    if (AUD.tail) { clearTimeout(AUD.tail); AUD.tail = 0; }
    var t = ctx.currentTime;
    var out = ctx.createGain();
    out.gain.value = 0;
    out.connect(AUD.master);
    var amGain = ctx.createGain();
    amGain.gain.value = plan.mode === "am" ? 0.5 : 1;
    amGain.connect(out);
    var oscs = [];
    function tone(freq, gain) {
      var o = ctx.createOscillator();
      var g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      g.gain.value = gain;
      o.connect(g); g.connect(amGain);
      o.start(t);
      oscs.push(o);
    }
    tone(plan.carrier, plan.mode === "am" ? 0.55 : 0.5);
    (plan.partials || []).forEach(function (pt) { tone(plan.carrier * pt.mult, pt.gain); });
    if (plan.mode === "am") {
      var lfo = ctx.createOscillator();
      var depth = ctx.createGain();
      lfo.type = "sine";
      lfo.frequency.value = plan.lfo;
      depth.gain.value = 0.45;
      lfo.connect(depth);
      depth.connect(amGain.gain);
      lfo.start(t);
      oscs.push(lfo);
    }
    var peak = Math.max(0.03, Math.min(0.12, plan.level * 1.2));
    out.gain.linearRampToValueAtTime(peak, t + 0.7);
    AUD.voice = { out: out, oscs: oscs, amGain: amGain };
    AUD.hz = plan.hz;
    if (release) {
      AUD.tail = setTimeout(function () {
        AUD.tail = 0;
        dropVoice(Math.max(0.18, Math.min(0.5, release * 0.8)));
      }, Math.max(140, release * 1000));
    }
  }

  function playFreqSound(hz) {
    if (!AUD.on) return;
    playPlan(C.audioPlan(hz));
  }

  /* ══════════ v18 ⚛️ 1:1 공명 소리 — 주파수 탭과 같은 스위치를 쓴다 ══════════
     스캔: 발신 번호의 고유 코드(3~27Hz)가 가청 파동(110~286Hz)으로 낮게 깔린다.
     락온: 짝꿍 번호의 배음이 겹친 밝은 한 방 — “이 짝으로 정해졌다”가 귀로도 보인다. */
  function playPairScanSound(from) {
    if (!AUD.on) return;
    playPlan(C.pairAudioPlan(from, null), 0.95);
  }
  function playPairLockSound(from, to) {
    if (!AUD.on) return;
    playPlan(C.pairAudioPlan(from, { to: to }), 0.55);
  }
  function stopPairSound() {
    if (AUD.tail) { clearTimeout(AUD.tail); AUD.tail = 0; }
    dropVoice(0.3);
  }

  function stopFreqSound() {
    if (AUD.tail) { clearTimeout(AUD.tail); AUD.tail = 0; }
    dropVoice(0.35);
  }

  function paintSoundButton() {
    var b = $("#btnSound");
    var bp = $("#btnSoundPair");
    var ok = !!audioCtor();
    if (b) {
      b.classList.toggle("on", AUD.on);
      b.classList.toggle("no-audio", !ok);
      b.setAttribute("aria-pressed", AUD.on ? "true" : "false");
      b.textContent = !ok ? "🔇 소리 없음" : (AUD.on ? "🔇 소리 끄기" : "🔊 소리 켜기");
      b.title = ok ? "주파수 파동음을 켜고 끕니다" : "이 브라우저는 Web Audio 를 지원하지 않습니다";
    }
    /* v18 — ⚛️ 1:1 공명 무대의 소리 스위치도 같은 상태를 보여 준다 */
    if (bp) {
      bp.classList.toggle("on", AUD.on);
      bp.classList.toggle("no-audio", !ok);
      bp.setAttribute("aria-pressed", AUD.on ? "true" : "false");
      bp.textContent = !ok ? "🔇 소리 없음" : (AUD.on ? "🔇 소리 끄기" : "🔊 공명 소리");
      bp.title = ok ? "1:1 정밀 스캔·락온 공명음을 켜고 끕니다" : "이 브라우저는 Web Audio 를 지원하지 않습니다";
    }
  }

  function toggleFreqSound() {
    if (!audioCtor()) { toast("이 브라우저는 소리를 지원하지 않습니다"); return; }
    AUD.on = !AUD.on;
    if (!AUD.on) { stopFreqSound(); toast("🔇 공명 소리를 껐습니다"); }
    else {
      ensureAudio();
      if (S.mode === "pair") {
        var latest = C.pairLatest();
        var src = latest && latest.nums && latest.nums.length ? latest.nums[0] : 7;
        playPairLockSound(src, src + 6 > 45 ? src - 6 : src + 6);
        toast("🔊 1:1 공명 소리 — 스캔은 낮게, 락온은 짝의 배음으로 울립니다");
      } else {
        playFreqSound(S.hz);
        var plan = C.audioPlan(S.hz);
        toast("🔊 " + (plan.mode === "am" ? plan.lfo + "Hz 맥동 · " + Math.round(plan.carrier) + "Hz 바탕" : plan.hz + "Hz 파동음"));
      }
    }
    paintSoundButton();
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

  /* 해설 하단에 남기는 모델 이름 — 무료 한도·혼잡으로 예비 모델로 넘어갔으면 그 사실도 적는다 */
  function aiMetaText(label, out) {
    var meta = label + " · " + ((out && out.model) || "");
    if (out && out.fallback) meta += " · 무료 한도 우회";
    return meta;
  }

  function askAI(auto) {
    if (S.aiBusy) return;
    if (S.mode === "total") { askTotalAI(auto); return; }
    var askedMode = S.mode;
    /* v8: 전역 last 가 아니라 지금 탭의 최신 결과로 해설한다 */
    var res = currentModeResult(askedMode);
    if (!res || !res.games || !res.games.length) {
      toast("이 메뉴에서 먼저 번호를 발급해 주세요");
      renderAIForMode(askedMode);
      return;
    }
    var ap = C.activeProvider(S.keys);
    if (!ap.key) {
      openSettings();
      toast("API 키를 넣어 주세요 — 무료 발급 링크가 있습니다");
      return;
    }
    S.aiBusy = true;
    $("#aiProviderLabel").textContent = ap.provider.label;
    $("#aiBody").innerHTML = '<div class="ai-text">🤖 ' + ap.provider.label + ' 가 ' +
      escapeHtml(C.MODE_LABEL[askedMode] || "이 메뉴") + ' 번호를 살펴보는 중<span class="ai-dots"></span></div>';
    var first = res.games[0];
    var stats = C.defaultStats();
    var dup = C.modeDupStats(C.modeHistoryList(S.modeHistory, askedMode));
    var ctx = {
      mode: askedMode,
      numbers: first.numbers,
      fixed: res.fixed || [],
      excluded: res.excluded || [],
      hz: askedMode === "freq" ? first.hz : 0,
      summary: first.summary || null,
      anomalyLines: (askedMode === "anomaly" && first.lines) ? first.lines.map(function (l) { return l.icon + " " + l.title; }) : null,
      dup: dup.list.slice(0, 8),
      dupGames: dup.games,
      dupEntries: dup.entries,
      statsLine: stats.N + "회 역대 데이터 · 최신 " + stats.latestNo + "회 · 평균 합계 " + Math.round(stats.sumAvg)
    };
    var prompt = C.aiPrompt(ctx);
    C.callAI(ap.id, ap.key, ap.model, prompt, { timeout: 26000, maxTokens: 520 }).then(function (out) {
      S.aiBusy = false;
      rememberModeAI(askedMode, out.text, aiMetaText(ap.provider.label, out));
      if (S.mode !== askedMode) return;
      $("#aiBody").innerHTML = '<div class="ai-text">' + escapeHtml(out.text) +
        '<span class="ai-model">' + escapeHtml(aiMetaText(ap.provider.label, out)) + " · " + C.LOTTO_DISCLAIMER + "</span></div>";
      if (res.itemId) updateHistoryAI(res.itemId, out.text);
    }).catch(function (err) {
      S.aiBusy = false;
      if (S.mode !== askedMode) return;
      var msg = err && err.message ? err.message : "AI 호출에 실패했습니다";
      $("#aiBody").innerHTML = '<div class="ai-text" style="color:#ffb3b3">⚠️ ' + escapeHtml(msg) +
        '<span class="ai-model">⚙️ 에서 다른 제공사 키나 모델로 바꿔 다시 시도해 보세요.</span></div>';
      if (!auto) toast("AI 호출 실패 — 키·모델을 확인해 주세요");
    });
  }

  /* 🏆 오늘 총통계 탭의 AI 총평 — 오늘 전체 순위·메뉴별 요약으로 물어본다 */
  function askTotalAI(auto) {
    if (S.aiBusy) return;
    var st = C.todayTotalStats(S.modeHistory, C.localDateKey(Date.now()));
    if (!st.list.length) {
      toast("오늘 뽑은 번호가 없습니다 — 먼저 메뉴에서 번호를 발급해 주세요");
      renderTotalAI();
      return;
    }
    var ap = C.activeProvider(S.keys);
    if (!ap.key) {
      openSettings();
      toast("API 키를 넣어 주세요 — 무료 발급 링크가 있습니다");
      return;
    }
    S.aiBusy = true;
    var btn = $("#btnTotalAI");
    if (btn) btn.disabled = true;
    var body = $("#totalAiBody");
    if (body) body.innerHTML = '<div class="ai-text">🤖 ' + ap.provider.label + ' 가 오늘 기록을 살펴보는 중<span class="ai-dots"></span></div>';
    var stats = C.defaultStats();
    var rank = st.list.slice(0, 10).map(function (d) {
      return { n: d.n, count: d.count, modes: (st.byNumber[d.n] || []).map(function (m) { return C.modeShort(m); }) };
    });
    var menus = [];
    C.MODE_RESULT_MODES.forEach(function (id) {
      var m = st.modes[id];
      if (!m) return;
      menus.push({ label: C.MODE_SHORT[id] || id, entries: m.entries, games: m.games, top: m.list[0] || null });
    });
    var ctx = {
      mode: "total", date: st.date, entries: st.entries, games: st.games,
      rank: rank, menus: menus,
      statsLine: stats.N + "회 역대 데이터 · 최신 " + stats.latestNo + "회 · 평균 합계 " + Math.round(stats.sumAvg)
    };
    C.callAI(ap.id, ap.key, ap.model, C.aiPrompt(ctx), { timeout: 26000, maxTokens: 620 }).then(function (out) {
      S.aiBusy = false;
      if (btn) btn.disabled = false;
      rememberModeAI("total", out.text, aiMetaText(ap.provider.label, out));
      if (S.mode !== "total") return;
      renderTotalAI();
    }).catch(function (err) {
      S.aiBusy = false;
      if (btn) btn.disabled = false;
      if (S.mode !== "total") return;
      var msg = err && err.message ? err.message : "AI 호출에 실패했습니다";
      if (body) body.innerHTML = '<div class="ai-text" style="color:#ffb3b3">⚠️ ' + escapeHtml(msg) +
        '<span class="ai-model">⚙️ 에서 다른 제공사 키나 모델로 바꿔 다시 시도해 보세요.</span></div>';
      if (!auto) toast("AI 호출 실패 — 키·모델을 확인해 주세요");
    });
  }

  function renderTotalAI() {
    var body = $("#totalAiBody");
    if (!body) return;
    var saved = C.modeAIGet(S.modeAI, "total");
    var st = C.todayTotalStats(S.modeHistory, C.localDateKey(Date.now()));
    var btn = $("#btnTotalAI");
    if (btn) btn.disabled = !st.list.length || !!S.aiBusy;
    var label = $("#totalAiLabel");
    if (label) label.textContent = saved && saved.meta ? saved.meta.split(" · ")[0] : providerLabel();
    if (saved) {
      body.innerHTML = '<div class="ai-text">' + escapeHtml(saved.text) +
        '<span class="ai-model">' + escapeHtml(saved.meta || providerLabel()) + " · " + C.LOTTO_DISCLAIMER + "</span></div>";
      return;
    }
    if (!st.list.length) {
      body.innerHTML = '<div class="empty-state">오늘 번호를 발급하면 전체 순위를 AI가 한 번에 총평해 줍니다.</div>';
      return;
    }
    if (!C.anyKeyReady(S.keys)) {
      body.innerHTML = '<div class="empty-state">⚙️ 에 API 키를 넣으면 AI가 오늘 전체 기록을 총평합니다.</div>';
      return;
    }
    body.innerHTML = '<div class="empty-state">🤖 아래 <b>AI 총평 받기</b>를 누르면 오늘 TOP 번호와 메뉴별 기록을 총평합니다.</div>';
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
    var keyHint = hasKey ? "저장됨 · 끝 " + escapeHtml(String(slot.key).slice(-4)) + " · " + String(slot.key).length + "자" : "키를 넣는 순간 위원이 됩니다";
    return '<div class="cslot' + (hasKey ? " on" : "") + '" data-cslot="' + i + '">' +
      '<div class="cslot-head"><span class="cslot-no">' + (i + 1) + '</span>' +
      '<select data-cpersp="' + i + '" aria-label="' + (i + 1) + '번 위원 관점">' + perspOptions + "</select>" +
      '<span class="cslot-state">' + (hasKey ? "✓ 참여" : "빈 슬롯") + "</span></div>" +
      '<div class="prov-fields">' +
      '<select data-cprov="' + i + '" aria-label="' + (i + 1) + '번 위원 제공사">' + provOptions + "</select>" +
      '<select data-cmodel="' + i + '" aria-label="' + (i + 1) + '번 위원 모델">' + modelOptions + "</select>" +
      "</div>" +
      secretInputHtml({ attr: "ckey", index: i, name: "committee-key-" + (i + 1), value: slot.key, placeholder: p.label + " API 키 — 비우면 이 위원은 빠집니다" }) +
      '<div class="key-test-row"><button type="button" class="test-btn" data-ctest="' + i + '">🔌 연결 테스트</button>' +
      '<span class="test-badge" data-ctestbadge="' + i + '" role="status" aria-live="polite"></span></div>' +
      '<div class="cslot-foot"><a class="link-btn" href="' + p.signup + '" target="_blank" rel="noopener">🔑 ' + p.label + ' 키 발급</a>' +
      "<span>" + keyHint + "</span></div></div>";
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
    if (S.mode === "council" && !S.busy) {
      $("#stageCounter").innerHTML = "위원 <b>" + st.count + "</b>명 · " + (st.demo ? "체험" : "AI");
      drawCommitteeIdle();
    }
    if (S.mode === "committee" && !S.busy) renderRecent33();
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
        /* v18 — 제공사를 바꾸면 지난 제공사의 테스트 결과는 지운다 */
        clearTestBadge(document.querySelector('[data-ctestbadge="' + i + '"]'));
        renderSettings();
      });
    });
    $$("[data-cmodel]").forEach(function (sel) {
      sel.addEventListener("change", function () {
        var i = Number(sel.getAttribute("data-cmodel"));
        S.committee.slots[i].model = sel.value;
        C.saveCommittee(S.committee);
        clearTestBadge(document.querySelector('[data-ctestbadge="' + i + '"]'));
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
        var v = readSecretInput(inp);
        if (v === null) return;
        S.committee.slots[i].key = v;
        C.saveCommittee(S.committee);
        /* v18 — 키를 비우거나 바꾸면 지난 연결 테스트 배지도 같이 지운다 */
        clearTestBadge(document.querySelector('[data-ctestbadge="' + i + '"]'));
        updateCommitteeSummaryDom();
        var node = $('[data-cslot="' + i + '"]');
        if (node) {
          node.classList.toggle("on", !!v);
          var stEl = node.querySelector(".cslot-state");
          if (stEl) stEl.textContent = v ? "✓ 참여" : "빈 슬롯";
          var foot = node.querySelector(".cslot-foot span");
          if (foot) foot.textContent = v ? "저장됨 · 끝 " + v.slice(-4) + " · " + v.length + "자" : "키를 넣는 순간 위원이 됩니다";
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

  /* ── API 키 입력칸 — 브라우저 비밀번호 관리자가 ‘비밀번호’로 오인하지 않게 한다 ──
     크롬·삼성 인터넷은 type="password" 입력을 보고 ‘비밀번호를 업데이트하시겠습니까?’
     팝업을 띄우고, 저장된 비밀번호로 입력값을 덮어쓰기도 한다. 그래서 키 칸은 type="text" +
     -webkit-text-security 로 가리고, autocomplete="off"·비밀번호 관리자 무시 속성을 붙인다. */
  function textSecuritySupported() {
    try {
      var s = document.createElement("input").style;
      return !!s && ("webkitTextSecurity" in s || "textSecurity" in s);
    } catch (e) { return false; }
  }

  function isMaskedValue(v) { return /^[•●*·\s]+$/.test(String(v || "")); }

  /* 입력값을 읽는다. 가려진(•••) 값이면 null — 저장된 키를 훼손하지 않는다 */
  function readSecretInput(inp) {
    if (!inp) return null;
    var raw = String(inp.value == null ? "" : inp.value);
    if (isMaskedValue(raw)) return null;
    return C.cleanKeyText(raw);
  }

  function secretInputHtml(opts) {
    var secure = textSecuritySupported();
    return '<input type="' + (secure ? "text" : "password") + '" class="secret-input"' +
      ' autocomplete="' + (secure ? "off" : "new-password") + '"' +
      ' autocapitalize="off" autocorrect="off" spellcheck="false"' +
      ' data-lpignore="true" data-1p-ignore="true" data-form-type="other"' +
      ' name="' + opts.name + '" data-' + opts.attr + '="' + opts.index + '"' +
      ' placeholder="' + escapeHtml(opts.placeholder) + '"' +
      ' value="' + escapeHtml(opts.value || "") + '">';
  }

  /* ── 🔌 연결 테스트 — 키 칸에 넣은 키·고른 모델로 「OK 두 글자만」 요청을 실제로 보낸다 ── */
  function setTestBadge(badge, cls, text) {
    if (!badge) return;
    badge.className = "test-badge " + cls;
    badge.textContent = text;
  }

  /* v18 — 키를 비우거나 바꾸면 지난 연결 테스트 결과(❌ 네트워크 오류 …)는 이미 다른 키의 것이다.
     빈 슬롯에 옛 실패 배지가 남아 있으면 키를 넣지도 않은 위원이 실패한 것처럼 보인다. */
  function clearTestBadge(badge) {
    if (!badge) return;
    badge.className = "test-badge";
    badge.textContent = "";
  }

  function runKeyTest(btn, badge, providerId, key, model) {
    var p = C.PROVIDERS[providerId];
    if (!p || (btn && btn.disabled)) return;
    if (btn) { btn.disabled = true; btn.classList.add("busy"); }
    setTestBadge(badge, "busy", "⏳ 연결 확인 중…");
    C.testAIKey(providerId, key, model).then(function (r) {
      if (btn) { btn.disabled = false; btn.classList.remove("busy"); }
      if (r.ok) {
        var used = r.model + (r.fallback ? " · 자동 우회" : "");
        setTestBadge(badge, "ok", "✅ 연결 성공 (" + used + ")");
        toast("✅ " + p.label + " 연결 성공 — " + r.model);
      } else {
        setTestBadge(badge, "fail", "❌ " + r.message);
        if (!r.auth) toast("❌ " + p.label + " 연결 실패");
      }
    });
  }

  /* 칸에 방금 입력한 키를 먼저 쓰고, 비어 있으면 저장된 키를 쓴다 */
  function testKeyFromDom(attr, value, storedKey) {
    var inp = document.querySelector("[data-" + attr + "=\"" + value + "\"]");
    var v = readSecretInput(inp);
    var key = v ? v : "";
    return key || storedKey || "";
  }
  function modelFromDom(attr, value, fallback) {
    var el = document.querySelector("[data-" + attr + "=\"" + value + "\"]");
    return el && el.value ? el.value : fallback;
  }

  function bindConnectionTests() {
    $$("[data-test]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.getAttribute("data-test");
        if (!C.PROVIDERS[id]) return;
        var slot = S.keys.providers[id] || {};
        runKeyTest(btn, document.querySelector('[data-testbadge="' + id + '"]'),
          id, testKeyFromDom("key", id, slot.key), modelFromDom("model", id, slot.model));
      });
    });
    $$("[data-ctest]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var i = Number(btn.getAttribute("data-ctest"));
        var slot = S.committee.slots[i];
        if (!slot) return;
        runKeyTest(btn, document.querySelector('[data-ctestbadge="' + i + '"]'),
          slot.provider, testKeyFromDom("ckey", i, slot.key), modelFromDom("cmodel", i, slot.model));
      });
    });
  }

  function renderSettings() {
    /* 시트를 다시 그리기 전에 입력 중인 위원 키를 먼저 거둔다 */
    syncCommitteeKeysFromDom();
    var body = $("#sheetBody");
    var keys = S.keys;
    var html = "";
    html += committeeSettingsHtml();
    html += '<div class="sheet-section"><h4>AI 제공사 — 키를 넣으면 그 AI가 번호를 해설합니다</h4>';
    html += '<p class="hint">키는 이 기기 브라우저(localStorage)에만 저장됩니다. 키가 없어도 통계 엔진은 그대로 동작합니다. 키 칸은 비밀번호 관리자에 저장되지 않는 전용 칸입니다.</p>';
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
        secretInputHtml({ attr: "key", index: id, name: "apikey-" + id, value: slot.key, placeholder: p.label + " API 키 붙여넣기" }) +
        "</div>" +
        '<div class="prov-fields"><select data-model="' + id + '">' +
        p.models.map(function (m) { return '<option value="' + m + '"' + (slot.model === m ? " selected" : "") + ">" + m + "</option>"; }).join("") +
        "</select></div>" +
        '<div class="key-test-row"><button type="button" class="test-btn" data-test="' + id + '">🔌 연결 테스트</button>' +
        '<span class="test-badge" data-testbadge="' + id + '" role="status" aria-live="polite"></span></div>' +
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
    bindConnectionTests();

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
        var v = readSecretInput(inp);
        if (v === null) return;
        keys.providers[id].key = v;
        C.saveKeys(keys);
        /* v18 — 키를 비우거나 바꾸면 지난 연결 테스트 배지도 같이 지운다 */
        clearTestBadge(document.querySelector('[data-testbadge="' + id + '"]'));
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
        clearTestBadge(document.querySelector('[data-testbadge="' + id + '"]'));
      });
    });
    $$("[data-copyurl]").forEach(function (b) {
      b.addEventListener("click", function () { copyText(b.getAttribute("data-copyurl")); });
    });
    $("#btnSaveKeys").addEventListener("click", function () {
      $$("[data-key]").forEach(function (inp) {
        var v = readSecretInput(inp);
        if (v !== null) keys.providers[inp.getAttribute("data-key")].key = v;
      });
      C.saveKeys(keys);
      $$("[data-ckey]").forEach(function (inp) {
        var i = Number(inp.getAttribute("data-ckey"));
        var v = readSecretInput(inp);
        if (v !== null) S.committee.slots[i].key = v;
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
      syncDrawsFromOnline({ manual: true });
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
    $("#aiProviderLabel").textContent = S.mode === "council" ? "위원회" : providerLabel();
  }

  /* ── 온라인 최신 당첨번호 동기화 (수동 버튼 · 앱 시작 자동) ──
     latest.json 으로 최신 회차를 보고, 한 회차만 밀렸으면 그 회차만,
     두 회차 이상 밀렸으면 all.json 에서 cur.latestNo+1 ~ 최신까지 모두 채운다.
     all.json 이 막히면 latest.json 한 회차라도 반영한다(폴백).
     새 회차가 실제로 들어왔을 때만 화면·토스트를 건드리고, 실패는 조용히 넘긴다. */
  var DRAW_SYNC_URL_LATEST = "https://smok95.github.io/lotto/results/latest.json";
  var DRAW_SYNC_URL_ALL = "https://smok95.github.io/lotto/results/all.json";
  var DRAW_SYNC_KEY = "lotto_autosync_v1";
  var DRAW_SYNC_GAP_MS = 5 * 60 * 1000; /* 자동 확인은 5분에 한 번까지만 */
  var drawSyncBusy = false;
  var drawSyncTried = false;    /* 이번 실행에서 자동 확인을 한 번 했는지 */

  function drawSyncJson(url) {
    return fetch(url, { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function drawSyncIsoDate(v) {
    var s = String(v || "");
    return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : "";
  }

  function drawSyncRowNo(row) {
    return Number(row && (row.draw_no || row.round)) || 0;
  }

  function syncDrawsFromOnline(opts) {
    opts = opts || {};
    var manual = !!opts.manual;
    if (drawSyncBusy) {
      if (manual) toast("최신 회차를 확인하는 중…");
      return;
    }
    var from = C.defaultStats().latestNo;
    drawSyncBusy = true;
    fetch(DRAW_SYNC_URL_LATEST, { cache: "no-store" })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (d) {
        var no = drawSyncRowNo(d);
        if (!no) throw new Error("회차 정보 없음");
        if (no <= from) return { added: 0, latest: no, first: 0 };
        var nums = (d.numbers || []).join(" ");
        var bonus = d.bonus_no || d.bonus || 0;
        var date = drawSyncIsoDate(d.date);

        /* 한 회차만 밀렸으면 latest.json 만으로 충분 */
        if (no - from < 2) {
          var r1 = C.addDraw(no, nums, bonus, date);
          if (!r1.ok) throw new Error(r1.message);
          return { added: 1, latest: no, first: no };
        }

        /* 여러 회차가 밀렸다 — 누락분을 한 번에 */
        return drawSyncJson(DRAW_SYNC_URL_ALL).then(function (rows) {
          if (Object.prototype.toString.call(rows) !== "[object Array]") throw new Error("목록 형식 오류");
          var added = 0, first = 0;
          rows.slice().sort(function (a, b) { return drawSyncRowNo(a) - drawSyncRowNo(b); })
            .forEach(function (row) {
              var n = drawSyncRowNo(row);
              if (n <= from || n > no) return;
              var rr = C.addDraw(n, (row.numbers || []).join(" "), row.bonus_no || row.bonus || 0, drawSyncIsoDate(row.date));
              if (rr.ok) { added++; if (!first) first = n; }
            });
          if (!added || C.defaultStats().latestNo < no) {
            var rl = C.addDraw(no, nums, bonus, date);
            if (rl.ok) { added++; if (!first) first = no; }
          }
          return { added: added, latest: no, first: first };
        }).catch(function () {
          /* all.json 실패 → latest.json 한 회차라도 */
          var r2 = C.addDraw(no, nums, bonus, date);
          return { added: r2.ok ? 1 : 0, latest: no, first: r2.ok ? no : 0 };
        });
      })
      .then(function (res) {
        drawSyncBusy = false;
        var stats = C.defaultStats();
        C.storeSet(DRAW_SYNC_KEY, { at: Date.now(), latest: stats.latestNo });
        if (!res || !res.added) {
          if (manual) toast("이미 최신입니다 — " + stats.latestNo + "회까지 있음");
          return;
        }
        /* 통계 · 상단 뱃지 · 관심표 최근 회차 카드 · 열린 시트까지 갱신 */
        refreshTopBadges();
        if (sheetKind === "data") renderData();
        else if (sheetKind === "history") renderHistory();
        try { renderFavorites(); } catch (e) {}
        /* v21 — 1:1 공명 화면을 보고 있으면 최신 회차 뱃지와 대기 중인 발신 공도 새 회차로 */
        if (S.mode === "pair") {
          updatePairBadge();
          var lpSync = C.pairLatest();
          if (S.pair && S.pair.setSources && lpSync) S.pair.setSources(C.cleanResultNumbers(lpSync.nums));
        }
        /* v24: 🏛️ AI 위원회 탭을 보고 있으면 최근 33회차 요약도 새 회차로 갱신 */
        if (S.mode === "committee") renderRecent33();
        drawIdle();
        var span = res.added > 1 ? (res.first + "~" + res.latest + "회 ") : (res.latest + "회 ");
        toast("✅ " + span + "최신 당첨번호 반영 — 데이터 " + stats.N.toLocaleString() + "회");
      })
      .catch(function () {
        drawSyncBusy = false;
        if (manual) toast("온라인 확인 실패 — 직접 회차를 추가해 주세요");
      });
  }

  /* 앱을 켤 때마다 조용히 한 번 — 부팅을 막지 않고, 최근에 확인했으면 건너뛴다 */
  function autoSyncDraws() {
    if (drawSyncTried) return;
    drawSyncTried = true;
    var last = null;
    try { last = C.storeGet(DRAW_SYNC_KEY, null); } catch (e) { last = null; }
    if (last && last.at && (Date.now() - Number(last.at)) < DRAW_SYNC_GAP_MS) return;
    syncDrawsFromOnline({ manual: false });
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
    if ($("#viewBadge4")) $("#viewBadge4").addEventListener("click", function () {
      if (S.pairMode === "3d") {
        toast("🧊 3D 1:1 공명 우주 · 손가락으로 돌리고 두 손가락으로 줌");
      } else {
        toast("🖼 2D 폴백 — 이 브라우저는 WebGL 이 막혀 있습니다. 크롬에서 열면 3D로 보입니다.");
      }
    });
    if ($("#viewBadge3")) $("#viewBadge3").addEventListener("click", function () {
      if (S.councilMode === "3d") {
        toast("🧊 3D 원탁 우주 회의장 · 손가락으로 돌리고 두 손가락으로 줌");
      } else {
        toast("🖼 2D 폴백 — 이 브라우저는 WebGL 이 막혀 있습니다. 크롬에서 열면 3D 원탁장으로 보입니다.");
      }
    });
    $("#speedToggle").addEventListener("click", toggleToadSpeed);
    $("#btnSound").addEventListener("click", toggleFreqSound);
    /* v18 — ⚛️ 1:1 공명 무대의 소리 스위치도 같은 토글 */
    var bsp = $("#btnSoundPair");
    if (bsp) bsp.addEventListener("click", toggleFreqSound);
    $("#btnFreqReset").addEventListener("click", resetFreqBoard);
    /* v19 🎵 솔페지오 9음계 — 시작 · 증지 · AI 최종 조율 · 위원회 심의 */
    if ($("#btnSolfeggio")) $("#btnSolfeggio").addEventListener("click", solfeggioStart);
    if ($("#btnSolfeggioStop")) $("#btnSolfeggioStop").addEventListener("click", function () { solfeggioStop(false); });
    if ($("#btnSolfeggioAI")) $("#btnSolfeggioAI").addEventListener("click", function () { solfeggioAI(false); });
    if ($("#btnSolfeggioCommittee")) $("#btnSolfeggioCommittee").addEventListener("click", solfeggioToCommittee);
    /* v22 ⚛️ 1:1 공명 → 화면 안 AI 위원회 3인 룰 심의 (탭 이동 없음) */
    if ($("#btnPairCommittee")) $("#btnPairCommittee").addEventListener("click", function () { pairCommitteeOnRule(S.pairRule, { force: true }); });
    if ($("#btnPairCommitteeAll")) $("#btnPairCommitteeAll").addEventListener("click", function () { pairCommitteeOnRule(S.pairRule, { all: true }); });
    $$("[data-pair-rule]").forEach(function (b) {
      b.addEventListener("click", function () { setPairRule(b.getAttribute("data-pair-rule")); });
    });
    /* v24 🏛️ AI 위원회 탭 — 최근 33회차 AI 3인 1조합 실행 버튼 (탭 이동 없음) */
    if ($("#btnRecent33")) $("#btnRecent33").addEventListener("click", function () { runRecent33Now(); });
    $$("[data-bt-window]").forEach(function (b) {
      b.addEventListener("click", function () {
        S.pairBacktestWindow = b.getAttribute("data-bt-window");
        if (S.mode === "backtest") renderPairBacktest();
      });
    });
    if ($("#btnBacktestRun")) $("#btnBacktestRun").addEventListener("click", runPairBacktestClick);
    var btBox = $("#backtestResult");
    if (btBox) btBox.addEventListener("click", function (ev) {
      var t = ev && ev.target;
      while (t && t.getAttribute && t.getAttribute("data-bt-use") == null) t = t.parentNode;
      if (t && t.getAttribute) useBacktestRule(t.getAttribute("data-bt-use"));
    });
    if ($("#btnAccumReset")) $("#btnAccumReset").addEventListener("click", resetModeAccum);
    if ($("#btnTotalCopyTop")) $("#btnTotalCopyTop").addEventListener("click", copyTotalTop);
    if ($("#btnTotalFixTop")) $("#btnTotalFixTop").addEventListener("click", fixTotalTop);
    if ($("#btnTotalReset")) $("#btnTotalReset").addEventListener("click", resetToday);
    if ($("#btnTotalAI")) $("#btnTotalAI").addEventListener("click", function () { askTotalAI(false); });
    /* v11: ⭐ 관심 담기/빼기 — 화면을 다시 그려도 살아 있도록 문서 하나에 위임한다 */
    document.addEventListener("click", onFavDelegatedClick);
    if ($("#btnFavCopyAll")) $("#btnFavCopyAll").addEventListener("click", copyFavorites);
    if ($("#btnFavCopyTop")) $("#btnFavCopyTop").addEventListener("click", copyFavTop);
    if ($("#btnFavClear")) $("#btnFavClear").addEventListener("click", clearFavorites);
    /* v25 📋 이번 주 요약 · 💾 백업/복원 · 🎯 패턴 균형 토글 */
    if ($("#btnFavWeek")) $("#btnFavWeek").addEventListener("click", copyFavWeekSummary);
    if ($("#btnFavBackupSave")) $("#btnFavBackupSave").addEventListener("click", favBackupSave);
    if ($("#btnFavBackupToggle")) $("#btnFavBackupToggle").addEventListener("click", function () { toggleFavBackupPanel(); });
    if ($("#btnFavRestoreApply")) $("#btnFavRestoreApply").addEventListener("click", restoreFavFromPanel);
    if ($("#btnFavRestoreLast")) $("#btnFavRestoreLast").addEventListener("click", restoreFavLastBackup);
    if ($("#btnFavRestoreClose")) $("#btnFavRestoreClose").addEventListener("click", function () { toggleFavBackupPanel(false); });
    if ($("#btnFavRestoreFile") && $("#favBackupFile")) {
      $("#btnFavRestoreFile").addEventListener("click", function () {
        try { $("#favBackupFile").click(); } catch (e) {}
      });
      $("#favBackupFile").addEventListener("change", function (ev) {
        var f = ev && ev.target && ev.target.files ? ev.target.files[0] : null;
        if (f) restoreFavFromFile(f);
      });
    }
    if ($("#btnPatternGuard")) $("#btnPatternGuard").addEventListener("click", togglePatternGuard);
    if ($("#btnDiversity")) $("#btnDiversity").addEventListener("click", toggleDiversityGuard);
    $$("[data-hz]").forEach(function (b) {
      b.addEventListener("click", function () {
        S.hz = hzKey(b);
        $$("[data-hz]").forEach(function (x) { x.classList.toggle("on", x === b); });
        $("#hzNote").textContent = hzLabel(S.hz) + " " + hzFamily(S.hz) + " 파동 준비";
        if (S.universe) S.universe.setHz(S.hz);
        if (AUD.on) playFreqSound(S.hz);
        renderFreqBoard();
        if (S.mode === "freq" && !S.busy) {
          resetCounterForMode();
          resetStatus();
          var pp = C.planetProfile(S.hz);
          setCaption(pp
            ? pp.emoji + " " + pp.name + " " + pp.hz.toFixed(2) + "Hz — " + pp.desc + ". 10개 천체가 이 음의 배경 위에서 공전하고, 이 행성이 빛나며 6개를 깨웁니다."
            : (S.hz === C.COSMIC_HZ
              ? "🌍🌌 은하 수소선 1,420.4MHz 과 지구 슈만 공명 7.83Hz 두 파동이 보강 간섭하는 6개를 뽑습니다."
              : defaultCaption("freq")));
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
        if (S.mode === "council") {
          if (committeeCouncil()) S.council.resize();
          else drawCommitteeIdle();
        } else if (S.mode === "pair") {
          if (S.pair) S.pair.resize();
        } else if (S.mode !== "toad" && S.mode !== "freq") drawIdle();
        if (S.toad) S.toad.resize();
        if (S.universe) S.universe.resize();
        if (S.pair) S.pair.resize();
      }, 180);
    });
  }

  /* ── 시작 ── */
  function registerServiceWorker() {
    /* 설치형 앱(PWA): /vip777/sw.js 가 /vip777/lotto/ 화면과 아이콘·매니페스트를 캐시한다.
       로컬 파일(file://)로 열었을 때는 등록하지 않는다. */
    if (!("serviceWorker" in navigator)) return;
    if (!/^https?:$/.test(window.location.protocol)) return;
    try {
      navigator.serviceWorker.register("../sw.js").catch(function () { /* 오프라인 캐시는 없어도 앱은 동작 */ });
    } catch (e) { /* ignore */ }
  }

  function init() {
    var v = "";
    try { v = new URLSearchParams(window.location.search).get("v") || ""; } catch (e) { v = ""; }
    if (v === "3") S.mode = "council";
    if (v === "4") S.mode = "freq";
    if (v === "6") S.mode = "toad";
    if (v === "14") S.mode = "pair";
    if (v === "15") S.mode = "freq";
    if (v === "16") S.mode = "freq";
    if (v === "17") S.mode = "pair";
    if (v === "18") S.mode = "freq";
    if (v === "19") S.mode = "freq";
    if (v === "20") S.mode = "freq";
    if (v === "21") S.mode = "pair";
    if (v === "22") S.mode = "pair";
    if (v === "23" || v === "24") S.mode = "committee";
    if (v === "25") S.mode = "total";
    if (v === "26") S.mode = "committee";
    if (v === "backtest") S.mode = "backtest";
    buildModeTabs();
    buildPad();
    buildGames();
    bind();
    refreshTopBadges();
    paintSoundButton();
    paintPatternGuard();
    paintDiversityGuard();
    renderFreqBoard();
    renderSolfeggio();
    switchMode(S.mode);
    registerServiceWorker();
    /* 최신 당첨번호 자동 확인 — 첫 화면이 뜬 뒤 백그라운드로 조용히 1회 */
    setTimeout(function () { try { autoSyncDraws(); } catch (e) {} }, 1200);
    /* 모바일 주소창 높이 변화 대응 */
    setTimeout(function () {
      if (S.mode === "council") {
        if (committeeCouncil()) S.council.resize();
        else drawCommitteeIdle();
      } else drawIdle();
    }, 300);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  /* 테스트·디버그용 핸들 (앱 동작에는 영향 없음) */
  window.LottoApp = {
    state: S,
    issue: issue,
    issueTuned: issueTuned,
    applyTunedResult: applyTunedResult,
    tunePanelEl: tunePanelEl,
    switchMode: switchMode,
    toggleFavorite: toggleFavorite,
    removeFavorite: removeFavorite,
    clearFavorites: clearFavorites,
    renderFavorites: renderFavorites,
    refreshFavUI: refreshFavUI,
    copyFavorites: copyFavorites,
    copyFavTop: copyFavTop,
    /* v25 📋 이번 주 관심표 요약 · 💾 백업/복원 · 🎯 패턴 균형 */
    copyFavWeekSummary: copyFavWeekSummary,
    favWeekSummaryText: favWeekSummaryText,
    favBackupSave: favBackupSave,
    toggleFavBackupPanel: toggleFavBackupPanel,
    restoreFavFromPanel: restoreFavFromPanel,
    restoreFavLastBackup: restoreFavLastBackup,
    restoreFavFromFile: restoreFavFromFile,
    applyFavRestore: applyFavRestore,
    renderFavBackupStatus: renderFavBackupStatus,
    togglePatternGuard: togglePatternGuard,
    setPatternGuard: setPatternGuard,
    paintPatternGuard: paintPatternGuard,
    /* v26 🔀 위원 분산 가드 */
    toggleDiversityGuard: toggleDiversityGuard,
    setDiversityGuard: setDiversityGuard,
    paintDiversityGuard: paintDiversityGuard,
    patternBadgeHtml: patternBadgeHtml,
    onFavDelegatedClick: onFavDelegatedClick,
    setSelection: function (fixed, excluded) { S.fixed = fixed || []; S.excluded = excluded || []; renderPad(); },
    askAI: askAI,
    drawIdle: drawIdle,
    syncDrawsFromOnline: syncDrawsFromOnline,
    autoSyncDraws: autoSyncDraws,
    drawCommitteeIdle: drawCommitteeIdle,
    issueCommittee: issueCommittee,
    renderSettings: renderSettings,
    openSettings: openSettings,
    ensureToad: ensureToad,
    ensureUniverse: ensureUniverse,
    ensurePair: ensurePair,
    updatePairBadge: updatePairBadge,
    pairCardEl: pairCardEl,
    animatePair: animatePair,
    rememberModeResult: rememberModeResult,
    restoreModeResult: restoreModeResult,
    restoreCommitteeCard: restoreCommitteeCard,
    renderResult: renderResult,
    renderResultEmpty: renderResultEmpty,
    renderFreqBoard: renderFreqBoard,
    resetFreqBoard: resetFreqBoard,
    /* v19 🎵 솔페지오 9음계 */
    renderSolfeggio: renderSolfeggio,
    solfeggioStart: solfeggioStart,
    solfeggioStop: solfeggioStop,
    solfeggioRunSync: solfeggioRunSync,
    solfeggioAI: solfeggioAI,
    solfeggioToCommittee: solfeggioToCommittee,
    solfeggioCopy: solfeggioCopy,
    pairToCommittee: pairToCommittee,
    pairNineEl: pairNineEl,
    pairNineFromMode: pairNineFromMode,
    defaultPairNine: defaultPairNine,
    /* v22 ⚛️ 상위 3룰 · 화면 안 AI 위원회 3인 심의 · 📊 공명 백테스트 */
    setPairRule: setPairRule,
    renderPairRuleChips: renderPairRuleChips,
    pairCommitteeOnRule: pairCommitteeOnRule,
    pairCommitteeRunAll: pairCommitteeRunAll,
    renderPairCommittee: renderPairCommittee,
    pairAfterScanAuto: pairAfterScanAuto,
    /* v24 🏛️ AI 위원회 탭 — 🌌 최근 33회차 · AI 3인 1조합 */
    runRecent33Now: runRecent33Now,
    renderRecent33: renderRecent33,
    useBacktestRule: useBacktestRule,
    runPairBacktestNow: runPairBacktestNow,
    renderPairBacktest: renderPairBacktest,
    fixCommonNumber: fixCommonNumber,
    rememberModeHistory: rememberModeHistory,
    renderAccum: renderAccum,
    renderTotal: renderTotal,
    pinNumber: pinNumber,
    fixTotalTop: fixTotalTop,
    copyTotalTop: copyTotalTop,
    resetToday: resetToday,
    resetModeAccum: resetModeAccum,
    askTotalAI: askTotalAI,
    renderTotalAI: renderTotalAI,
    renderAIForMode: renderAIForMode,
    clearModeAI: clearModeAI,
    currentModeResult: currentModeResult,
    syncCommitteeKeysFromDom: syncCommitteeKeysFromDom,
    readSecretInput: readSecretInput,
    isMaskedValue: isMaskedValue
  };
})();
/* @@LOTTO_APP_END@@ */
