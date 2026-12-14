'use strict';
/* =========================================================================
 * 시크릿 (Secret) — 100% 기기 로컬 암호화 보관함
 *  - 모든 제목·본문·파일 본문을 AES-256-GCM 으로 암호화해 IndexedDB 에만 저장
 *  - 키는 PBKDF2-SHA256(마스터 비밀번호 + 랜덤 salt)로만 파생, 서버 전송 없음
 *  - 지문(WebAuthn) 해제: PRF 확장이 되면 PRF 키로, 안 되면 기기 로컬 래핑 키로
 *    마스터키를 감싸 두고 지문 인증을 통과해야 풀린다. 실패하면 항상 비밀번호.
 * ========================================================================= */
(function () {
  const APP_VERSION = '1.0.6';
  const DB_NAME = 'secret-vault';
  const DB_VER = 1;
  const ITER_DEFAULT = 310000;
  const VERIFY_TEXT = 'secret-vault-verify-v1';
  const MAX_TEXT = 4 * 1024 * 1024;        // 텍스트 파일 상한 4MB
  const MAX_PDF = 40 * 1024 * 1024;        // PDF 상한 40MB

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const enc = new TextEncoder();

  /* ---------- 오류 수집(검증용) ---------- */
  window.__secretErrors = [];
  window.addEventListener('error', (e) => {
    window.__secretErrors.push(String((e && e.message) || e));
  });
  window.addEventListener('unhandledrejection', (e) => {
    window.__secretErrors.push('promise: ' + String((e && e.reason && (e.reason.message || e.reason)) || ''));
  });

  /* ---------- 인코딩 도우미 ---------- */
  function b64(buf) {
    const b = new Uint8Array(buf);
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < b.length; i += CH) s += String.fromCharCode.apply(null, b.subarray(i, i + CH));
    return btoa(s);
  }
  function unb64(s) {
    const bin = atob(s);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function b64url(u8) { return b64(u8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function unb64url(s) { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return unb64(s); }
  function newId() { return 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function fmtSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + 'B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + 'KB';
    return (n / 1024 / 1024).toFixed(1) + 'MB';
  }
  function fmtDate(ts) {
    const d = new Date(ts || Date.now());
    const p = (x) => String(x).padStart(2, '0');
    return (d.getMonth() + 1) + '.' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* ---------- IndexedDB ---------- */
  let dbPromise = null;
  function idb() {
    if (!dbPromise) {
      dbPromise = new Promise((res, rej) => {
        const r = indexedDB.open(DB_NAME, DB_VER);
        r.onupgradeneeded = () => {
          const d = r.result;
          if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'k' });
          if (!d.objectStoreNames.contains('items')) d.createObjectStore('items', { keyPath: 'id' });
          if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs', { keyPath: 'id' });
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error || new Error('저장소를 열지 못했습니다'));
        r.onblocked = () => rej(new Error('저장소가 사용 중입니다. 앱을 다시 열어 주세요.'));
      });
      dbPromise.catch(() => { dbPromise = null; });
    }
    return dbPromise;
  }
  async function getRec(store, key) {
    const d = await idb();
    return new Promise((res, rej) => {
      const t = d.transaction(store, 'readonly');
      const r = t.objectStore(store).get(key);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function getAllRec(store) {
    const d = await idb();
    return new Promise((res, rej) => {
      const t = d.transaction(store, 'readonly');
      const r = t.objectStore(store).getAll();
      r.onsuccess = () => res(r.result || []);
      r.onerror = () => rej(r.error);
    });
  }
  async function putRec(store, rec) {
    const d = await idb();
    return new Promise((res, rej) => {
      const t = d.transaction(store, 'readwrite');
      t.objectStore(store).put(rec);
      t.oncomplete = () => res(true);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('저장 실패'));
    });
  }
  async function delRec(store, key) {
    const d = await idb();
    return new Promise((res, rej) => {
      const t = d.transaction(store, 'readwrite');
      t.objectStore(store).delete(key);
      t.oncomplete = () => res(true);
      t.onerror = () => rej(t.error);
    });
  }
  async function wipeDatabase() {
    // 주의: indexedDB.deleteDatabase() 는 다른 연결이 남아 있으면 'blocked' 로 멈춰 있고,
    // 그 상태에서 새로 고치면 다음 열기가 영원히 기다리게 됩니다(빈 화면).
    // 그래서 DB 를 지우는 대신 모든 저장소를 비우고(같은 결과, 멈출 위험 없음) 연결은 그대로 둡니다.
    const d = await idb();
    await new Promise((res, rej) => {
      const t = d.transaction(['meta', 'items', 'blobs'], 'readwrite');
      t.objectStore('meta').clear();
      t.objectStore('items').clear();
      t.objectStore('blobs').clear();
      t.oncomplete = () => res(true);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('삭제가 취소되었습니다'));
    });
    return true;
  }

  /* ---------- 암호화 ---------- */
  async function deriveKey(pw, saltBytes, iterations, extractable) {
    const base = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: iterations || ITER_DEFAULT, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, extractable !== false, ['encrypt', 'decrypt']
    );
  }
  async function encryptJson(key, obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
    return { iv: b64(iv), ct: b64(ct) };
  }
  async function decryptJson(key, rec) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv) }, key, unb64(rec.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  async function encryptBytes(key, buf) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, buf);
    return { iv: b64(iv), ct: b64(ct) };
  }
  async function decryptBytes(key, rec) {
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv) }, key, unb64(rec.ct));
  }
  async function hkdfKey(ikm, saltBytes) {
    const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: saltBytes, info: enc.encode('secret-vault-prf-wrap') },
      k, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']
    );
  }

  /* ---------- 상태 ---------- */
  const S = {
    key: null,
    vault: null,
    items: [],
    unlocked: false,
    filter: 'all',
    query: '',
    edit: null,
    idleTimer: null,
    picking: false,
    pdf: null,
    pdfBlobMeta: null,
    pdfPage: 1,
    pdfZoom: 1,
    busy: false
  };

  /* ---------- 화면 ---------- */
  const SCREENS = ['setup', 'lock', 'main', 'edit', 'pdf', 'settings'];
  function showScreen(name) {
    SCREENS.forEach((n) => $('#screen-' + n).classList.toggle('active', n === name));
    window.scrollTo(0, 0);
  }
  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (bad ? ' bad' : '');
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  /* ---------- 모달 ---------- */
  let modalResolve = null;
  function openModal(opts) {
    return new Promise((resolve) => {
      modalResolve = resolve;
      $('#mdTitle').textContent = opts.title || '확인';
      $('#mdMsg').textContent = opts.message || '';
      $('#mdMsg').classList.toggle('hidden', !opts.message);
      $('#mdPwWrap').classList.toggle('hidden', opts.showPw === false);
      $('#mdNewPwWrap').classList.toggle('hidden', !opts.showNew);
      $('#mdPw').value = '';
      $('#mdNewPw').value = '';
      $('#mdOk').textContent = opts.okText || '확인';
      $('#mdOk').className = 'btn ' + (opts.danger ? 'danger' : 'primary');
      $('#mdErr').classList.add('hidden');
      $('#modal').classList.remove('hidden');
      setTimeout(() => { if (opts.showPw !== false) $('#mdPw').focus(); }, 60);
    });
  }
  function closeModal(val) {
    $('#modal').classList.add('hidden');
    const r = modalResolve;
    modalResolve = null;
    if (r) r(val);
  }
  function modalError(msg) {
    const e = $('#mdErr');
    e.textContent = msg;
    e.classList.remove('hidden');
  }
  function askPassword(title, message, opts) {
    opts = opts || {};
    return openModal({ title, message, showPw: true, showNew: !!opts.showNew, danger: !!opts.danger, okText: opts.okText }).then((v) => v);
  }

  /* ---------- 보관함 meta ---------- */
  async function getVault() { return getRec('meta', 'vault'); }
  async function saveVault(v) { await putRec('meta', v); S.vault = v; }

  async function checkPassword(pw) {
    if (!S.vault) return null;
    const key = await deriveKey(pw, unb64(S.vault.salt), S.vault.iterations || ITER_DEFAULT, true);
    try {
      const v = await decryptJson(key, S.vault.verifier);
      if (v && v.t === VERIFY_TEXT) return key;
    } catch (e) { /* wrong password */ }
    return null;
  }

  /* ---------- 세션 ---------- */
  async function startSession(key) {
    S.key = key;
    S.unlocked = true;
    await loadItems();
    renderList();
    updateLockUI();
    showScreen('main');
    resetIdle();
  }

  async function loadItems() {
    const recs = await getAllRec('items');
    const out = [];
    for (const rec of recs) {
      try {
        const p = await decryptJson(S.key, rec);
        out.push({
          id: rec.id, type: rec.type, created: rec.created, updated: rec.updated,
          pinned: !!rec.pinned, size: rec.size || 0,
          title: p.title || '', text: p.text || '', name: p.name || '', mime: p.mime || '', encName: p.enc || ''
        });
      } catch (e) {
        out.push({ id: rec.id, type: rec.type, created: rec.created, updated: rec.updated, pinned: !!rec.pinned, size: 0, title: '⚠️ 읽을 수 없는 항목', text: '', broken: true });
      }
    }
    S.items = out;
  }

  function lockVault(reason) {
    if (!S.unlocked) return;
    (async () => {
      try { if (S.edit && S.edit.dirty) await editorSave(true); } catch (e) { /* ignore */ }
      if (S.pdf && S.pdf.destroy) { try { S.pdf.destroy(); } catch (e) { /* ignore */ } }
      S.pdf = null; S.pdfBlobMeta = null;
      S.key = null; S.unlocked = false; S.items = []; S.edit = null; S.query = '';
      clearTimeout(S.idleTimer);
      $('#list').innerHTML = '';
      $('#editBody').value = ''; $('#editTitle').value = '';
      updateLockUI();
      showScreen('lock');
      $('#lockPw').value = '';
      $('#lockErr').classList.add('hidden');
      if (reason === 'timeout') toast('자동 잠금되었습니다');
    })();
  }

  function updateLockUI() {
    const bio = S.vault && S.vault.bio;
    $('#bioBtn').classList.toggle('hidden', !bio);
    $('#bioNote').classList.toggle('hidden', !bio);
    $('#bioOr').classList.toggle('hidden', !bio);
  }

  /* ---------- 자동 잠금 ---------- */
  function resetIdle() {
    clearTimeout(S.idleTimer);
    const mins = (S.vault && S.vault.autolock && S.vault.autolock.minutes) || 0;
    if (!S.unlocked || !mins) return;
    S.idleTimer = setTimeout(() => lockVault('timeout'), mins * 60 * 1000);
  }
  ['pointerdown', 'keydown', 'input'].forEach((ev) => {
    document.addEventListener(ev, () => { if (S.unlocked) resetIdle(); }, { passive: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (!S.unlocked) return;
    // 파일 선택기·백업 파일 고르는 동안에는 잠그지 않습니다(고르고 돌아오면 잠겨 있는 일 방지)
    if (!document.hidden) { if (S.picking) S.picking = false; return; }
    if (S.picking) return;
    const onHide = S.vault && S.vault.autolock && S.vault.autolock.onHide;
    if (onHide) lockVault('hide');
  });

  /* ---------- 목록 렌더 ---------- */
  function renderList() {
    const q = S.query.trim().toLowerCase();
    let list = S.items.slice();
    if (S.filter === 'note') list = list.filter((i) => i.type !== 'pdf');
    if (S.filter === 'file') list = list.filter((i) => i.type === 'pdf' || i.type === 'text');
    if (S.filter === 'pin') list = list.filter((i) => i.pinned);
    if (q) list = list.filter((i) => (i.title || '').toLowerCase().includes(q) || (i.text || '').toLowerCase().includes(q));
    list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updated || 0) - (a.updated || 0));

    const el = $('#list');
    $('#empty').classList.toggle('hidden', list.length > 0);
    $('#empty').querySelector('p').textContent = S.items.length ? '조건에 맞는 항목이 없습니다.' : '아직 아무것도 없습니다.';

    el.innerHTML = list.map((i) => {
      const icon = i.type === 'pdf' ? '📕' : i.type === 'text' ? '📄' : '🗒️';
      const kind = i.type === 'pdf' ? 'PDF' : i.type === 'text' ? ((i.name || '').split('.').pop() || 'txt').toUpperCase() : '메모';
      const preview = i.type === 'pdf' ? '암호화된 PDF' : (i.text || '').replace(/\s+/g, ' ').slice(0, 60);
      const t = (i.title || '(제목 없음)');
      return '<div class="row" data-id="' + i.id + '">' +
        '<div class="row-main" data-act="open">' +
        '<div class="row-title">' + (i.pinned ? '<span class="pinmark">📌</span>' : '') + esc(t) + '</div>' +
        '<div class="row-sub">' + icon + ' ' + esc(kind) + ' · ' + fmtSize(i.size) + ' · ' + fmtDate(i.updated) + (preview ? ' · ' + esc(preview) : '') + '</div>' +
        '</div>' +
        '<button class="row-btn' + (i.pinned ? ' on' : '') + '" data-act="pin" aria-label="고정">📌</button>' +
        '<button class="row-btn" data-act="del" aria-label="삭제">🗑</button>' +
        '</div>';
    }).join('');
  }

  /* ---------- 편집기 ---------- */
  function openEditor(item) {
    if (!item) {
      S.edit = { id: null, type: 'note', title: '', text: '', pinned: false, created: Date.now(), name: '', mime: '', encName: '', size: 0, dirty: false };
    } else {
      S.edit = Object.assign({}, item, { dirty: false });
    }
    $('#editKind').textContent = S.edit.type === 'text' ? (S.edit.name || '텍스트 파일') : '메모';
    $('#editTitle').value = S.edit.title || '';
    $('#editBody').value = S.edit.text || '';
    $('#editBody').classList.toggle('mono', S.edit.type === 'text');
    $('#editPin').classList.toggle('on', !!S.edit.pinned);
    $('#editPin').style.color = S.edit.pinned ? '#ffd60a' : '#ddd';
    updateEditMeta();
    updateEditCount();
    $('#editSaved').textContent = '';
    showScreen('edit');
    resetIdle();
  }
  function updateEditMeta() {
    const e = S.edit;
    if (!e) return;
    const parts = [];
    if (e.type === 'text') parts.push('텍스트 · ' + (e.encName || 'UTF-8') + ' · ' + fmtSize(e.size || (e.text || '').length));
    else parts.push('메모 · ' + fmtSize((e.text || '').length));
    if (e.encrypted) parts.push('🔐 암호화됨');
    $('#editMeta').textContent = parts.join('  ·  ');
  }
  function updateEditCount() {
    const t = $('#editBody').value;
    $('#editCount').textContent = t.length.toLocaleString() + '자';
  }
  function markDirty() {
    if (S.edit) S.edit.dirty = true;
    $('#editSaved').textContent = '저장 안 됨';
  }

  async function editorSave(silent) {
    const e = S.edit;
    if (!e) return false;
    if (!S.key) return false;
    const title = $('#editTitle').value.trim();
    const body = $('#editBody').value;
    if (!e.id && !title && !body.trim()) return false;       // 빈 새 메모는 저장하지 않음
    e.title = title; e.text = body;
    if (!e.id) { e.id = newId(); e.created = Date.now(); }
    const payload = {
      title: title || (e.name ? e.name : '제목 없음'),
      text: body, name: e.name || '', mime: e.mime || '', enc: e.encName || ''
    };
    const rec = {
      id: e.id, type: e.type, created: e.created, updated: Date.now(),
      pinned: e.pinned ? 1 : 0, size: e.size || body.length,
      ...(await encryptJson(S.key, payload))
    };
    await putRec('items', rec);
    e.dirty = false;
    e.updated = rec.updated;
    const idx = S.items.findIndex((i) => i.id === e.id);
    const mem = { id: e.id, type: e.type, created: e.created, updated: rec.updated, pinned: !!e.pinned, size: rec.size, title: payload.title, text: body, name: e.name || '', mime: e.mime || '', encName: e.encName || '' };
    if (idx >= 0) S.items[idx] = mem; else S.items.push(mem);
    updateEditMeta();
    if (!silent) { $('#editSaved').textContent = '저장됨 ' + fmtDate(rec.updated); toast('저장했습니다'); }
    return true;
  }

  async function editorDelete() {
    if (!S.edit || !S.edit.id) { showScreen('main'); return; }
    const id = S.edit.id;
    const type = S.edit.type;
    const pw = await askPassword('삭제 확인', '이 항목을 지우려면 마스터 비밀번호를 다시 입력하세요.', { danger: true, okText: '삭제' });
    if (pw === null) return;
    if (!pw) { toast('비밀번호를 입력하세요', true); return; }
    const ok = await verifyPw(pw);
    if (!ok) { toast('비밀번호가 맞지 않습니다', true); return; }
    await deleteItem(id, type);
    toast('삭제했습니다');
    showScreen('main');
  }

  async function deleteItem(id, type) {
    await delRec('items', id);
    if (type === 'pdf') { try { await delRec('blobs', id); } catch (e) { /* ignore */ } }
    S.items = S.items.filter((i) => i.id !== id);
    renderList();
  }

  async function verifyPw(pw) {
    if (!S.vault) return false;
    const key = await deriveKey(pw, unb64(S.vault.salt), S.vault.iterations || ITER_DEFAULT, false);
    try { const v = await decryptJson(key, S.vault.verifier); return !!(v && v.t === VERIFY_TEXT); } catch (e) { return false; }
  }

  /* ---------- 파일 불러오기 ---------- */
  function decodeText(buf) {
    const bytes = new Uint8Array(buf);
    if (bytes.length === 0) return { text: '', enc: 'UTF-8' };
    if (bytes.length > 2 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF)
      return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), enc: 'UTF-8' };
    if (bytes.length > 1 && bytes[0] === 0xFF && bytes[1] === 0xFE)
      return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), enc: 'UTF-16LE' };
    try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), enc: 'UTF-8' }; } catch (e) { /* next */ }
    let bad = 0;
    for (let i = 0; i < bytes.length; i++) { const b = bytes[i]; if (b < 0x09 || (b > 0x0D && b < 0x20)) bad++; }
    if (bad > Math.max(2, bytes.length * 0.02)) return null;   // 이진 파일로 판단
    try { return { text: new TextDecoder('euc-kr', { fatal: true }).decode(bytes), enc: 'EUC-KR' }; } catch (e) { /* next */ }
    try { return { text: new TextDecoder('euc-kr').decode(bytes), enc: 'EUC-KR' }; } catch (e) { return null; }
  }

  async function importFiles(files) {
    if (!files || !files.length) return;
    S.picking = false;
    if (!S.key) { toast('잠겨 있습니다. 다시 열어 주세요', true); return; }
    let okCount = 0, fail = [];
    for (const f of files) {
      try {
        await importOne(f);
        okCount++;
      } catch (err) {
        fail.push((f.name || '파일') + ': ' + (err && err.message ? err.message : '실패'));
      }
    }
    if (okCount) { await loadItems(); renderList(); toast(okCount + '개를 암호화해 보관했습니다'); }
    if (fail.length) toast(fail[0], true);
  }

  async function importOne(file) {
    const name = file.name || '파일';
    const low = name.toLowerCase();
    const isPdf = file.type === 'application/pdf' || low.endsWith('.pdf');
    const buf = await file.arrayBuffer();
    const id = newId();
    if (isPdf) {
      if (buf.byteLength > MAX_PDF) throw new Error('PDF가 너무 큽니다 (40MB 이하)');
      await putRec('blobs', { id, ...(await encryptBytes(S.key, buf)) });
      const payload = { title: name, text: '', name, mime: 'application/pdf', enc: '' };
      await putRec('items', { id, type: 'pdf', created: Date.now(), updated: Date.now(), pinned: 0, size: buf.byteLength, ...(await encryptJson(S.key, payload)) });
      return;
    }
    if (buf.byteLength > MAX_TEXT) throw new Error('텍스트 파일이 너무 큽니다 (4MB 이하)');
    const d = decodeText(buf);
    if (!d) throw new Error('텍스트로 읽을 수 없는 파일입니다 (PDF·텍스트 파일만 보관)');
    const payload = { title: name, text: d.text, name, mime: file.type || 'text/plain', enc: d.enc };
    await putRec('items', { id, type: 'text', created: Date.now(), updated: Date.now(), pinned: 0, size: buf.byteLength, ...(await encryptJson(S.key, payload)) });
  }

  /* ---------- PDF ---------- */
  let pdfLibPromise = null;
  function loadPdfLib() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfLibPromise) {
      pdfLibPromise = new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = './vendor/pdf.min.js';
        s.onload = () => {
          try { window.pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js'; res(window.pdfjsLib); }
          catch (e) { rej(e); }
        };
        s.onerror = () => rej(new Error('PDF 엔진을 불러오지 못했습니다'));
        document.head.appendChild(s);
      });
      pdfLibPromise.catch(() => { pdfLibPromise = null; });
    }
    return pdfLibPromise;
  }

  async function openPdf(item) {
    showScreen('pdf');
    $('#pdfTitle').textContent = item.title || 'PDF';
    $('#pdfLoading').classList.remove('hidden');
    $('#pdfLoading').textContent = 'PDF를 여는 중…';
    S.pdfBlobMeta = { id: item.id, title: item.title };
    try {
      const [lib, rec] = await Promise.all([loadPdfLib(), getRec('blobs', item.id)]);
      if (!rec) throw new Error('PDF 데이터를 찾지 못했습니다');
      const buf = await decryptBytes(S.key, rec);
      const doc = await lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
      if (S.pdf && S.pdf.destroy) { try { S.pdf.destroy(); } catch (e) { /* ignore */ } }
      S.pdf = doc;
      S.pdfPage = 1;
      S.pdfZoom = 1;
      $('#pdfPageMax').textContent = doc.numPages;
      $('#pdfPageNum').value = 1;
      $('#pdfLoading').classList.add('hidden');
      await renderPdfPage();
    } catch (e) {
      $('#pdfLoading').textContent = 'PDF를 열지 못했습니다: ' + (e && e.message ? e.message : e);
    }
  }

  async function renderPdfPage() {
    if (!S.pdf) return;
    try {
      const page = await S.pdf.getPage(S.pdfPage);
      const base = page.getViewport({ scale: 1 });
      const stage = $('#pdfStage');
      const availW = Math.max(240, stage.clientWidth - 20);
      const scale = (availW / base.width) * S.pdfZoom;
      const vp = page.getViewport({ scale });
      const canvas = $('#pdfCanvas');
      const ctx = canvas.getContext('2d', { alpha: false });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(vp.width * dpr);
      canvas.height = Math.floor(vp.height * dpr);
      canvas.style.width = Math.floor(vp.width) + 'px';
      canvas.style.height = Math.floor(vp.height) + 'px';
      await page.render({ canvasContext: ctx, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null }).promise;
      $('#pdfPageNum').value = S.pdfPage;
      stage.scrollTop = 0;
    } catch (e) {
      toast('페이지를 그리지 못했습니다', true);
    }
  }

  /* ---------- 지문 (WebAuthn) ---------- */
  async function platformAuthAvailable() {
    try {
      if (!window.PublicKeyCredential) return false;
      if (!PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) return false;
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch (e) { return false; }
  }

  async function enrollBio(silentOk) {
    if (!S.vault) return false;
    if (!window.PublicKeyCredential || !navigator.credentials) { throw new Error('이 브라우저는 지문 인증을 지원하지 않습니다.'); }
    const avail = await platformAuthAvailable();
    if (!avail) throw new Error('이 기기·브라우저에서는 지문 인증을 쓸 수 없습니다. 마스터 비밀번호를 사용해 주세요.');

    const rpId = location.hostname;
    const prfSalt = crypto.getRandomValues(new Uint8Array(32));
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userId = crypto.getRandomValues(new Uint8Array(16));

    const cred = await navigator.credentials.create({
      publicKey: {
        rp: { id: rpId, name: '시크릿' },
        user: { id: userId, name: 'secret-user', displayName: '시크릿 사용자' },
        challenge,
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
        timeout: 60000,
        attestation: 'none',
        extensions: { prf: { eval: { first: prfSalt } } }
      }
    });
    if (!cred) throw new Error('지문 등록이 취소되었습니다.');

    let extendsOut = {};
    try { extendsOut = cred.getClientExtensionResults() || {}; } catch (e) { extendsOut = {}; }
    let prfOut = extendsOut && extendsOut.prf && extendsOut.prf.results && extendsOut.prf.results.first;
    let prfEnabled = !!(extendsOut && extendsOut.prf && extendsOut.prf.enabled);

    /* PRF 결과는 보통 등록이 아니라 인증(get)에서 돌아옵니다 — 한 번 더 지문을 확인합니다. */
    if (!prfOut) {
      try {
        const assertion = await navigator.credentials.get({
          publicKey: {
            challenge: crypto.getRandomValues(new Uint8Array(32)),
            rpId,
            allowCredentials: [{ type: 'public-key', id: new Uint8Array(cred.rawId) }],
            userVerification: 'required',
            timeout: 60000,
            extensions: { prf: { eval: { first: prfSalt } } }
          }
        });
        const res = assertion && assertion.getClientExtensionResults ? assertion.getClientExtensionResults() : {};
        if (res && res.prf) {
          if (res.prf.results && res.prf.results.first) prfOut = res.prf.results.first;
          if (typeof res.prf.enabled === 'boolean') prfEnabled = res.prf.enabled;
        }
      } catch (e) { /* PRF 없이 진행 */ }
    }

    const rawKey = await crypto.subtle.exportKey('raw', S.key);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    let mode, kek, localKekB64 = null;
    if (prfOut) {
      mode = 'prf';
      kek = await hkdfKey(prfOut, prfSalt);
    } else {
      mode = 'local';
      kek = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
      localKekB64 = b64(await crypto.subtle.exportKey('raw', kek));
    }
    const wrapped = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, kek, rawKey);
    let transports = [];
    try { if (cred.response && cred.response.getTransports) transports = cred.response.getTransports() || []; } catch (e) { transports = []; }

    const v = Object.assign({}, S.vault, {
      bio: {
        credId: b64(new Uint8Array(cred.rawId)),
        mode, prfSalt: b64(prfSalt), iv: b64(iv), ct: b64(wrapped),
        localKek: localKekB64, transports, createdAt: Date.now(), prfEnabled
      }
    });
    await saveVault(v);
    updateLockUI();
    renderSettings();
    if (!silentOk) toast('지문 잠금 해제를 등록했습니다');
    return true;
  }

  async function unlockWithBio() {
    const bio = S.vault && S.vault.bio;
    if (!bio) return;
    $('#bioBtn').disabled = true;
    $('#lockErr').classList.add('hidden');
    try {
      const assertion = await navigator.credentials.get({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          rpId: location.hostname,
          allowCredentials: [{ type: 'public-key', id: unb64(bio.credId), transports: bio.transports && bio.transports.length ? bio.transports : undefined }],
          userVerification: 'required',
          timeout: 60000,
          extensions: bio.mode === 'prf' ? { prf: { eval: { first: unb64(bio.prfSalt) } } } : undefined
        }
      });
      if (!assertion) throw new Error('지문 인증이 취소되었습니다.');
      let kek;
      if (bio.mode === 'prf') {
        const res = assertion.getClientExtensionResults ? assertion.getClientExtensionResults() : {};
        const out = res && res.prf && res.prf.results && res.prf.results.first;
        if (!out) throw new Error('이 기기에서는 지문 키를 꺼내지 못했습니다. 비밀번호로 열어 주세요.');
        kek = await hkdfKey(out, unb64(bio.prfSalt));
      } else {
        if (!bio.localKek) throw new Error('지문 정보가 없습니다. 비밀번호로 열어 주세요.');
        kek = await crypto.subtle.importKey('raw', unb64(bio.localKek), 'AES-GCM', false, ['decrypt']);
      }
      const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(bio.iv) }, kek, unb64(bio.ct));
      const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt', 'decrypt']);
      await decryptJson(key, S.vault.verifier);            // 검증
      await startSession(key);
      toast('지문으로 열었습니다');
    } catch (e) {
      const msg = (e && e.name === 'NotAllowedError')
        ? '지문 인증이 취소되었거나 실패했습니다. 비밀번호로 열 수 있습니다.'
        : ((e && e.message) || '지문 인증에 실패했습니다. 비밀번호로 열어 주세요.');
      $('#lockErr').textContent = msg;
      $('#lockErr').classList.remove('hidden');
    } finally {
      $('#bioBtn').disabled = false;
    }
  }

  async function removeBio() {
    const pw = await askPassword('지문 등록 해제', '해제하려면 마스터 비밀번호를 입력하세요.', { danger: true, okText: '해제' });
    if (pw === null) return;
    if (!(await verifyPw(pw))) { toast('비밀번호가 맞지 않습니다', true); return; }
    const v = Object.assign({}, S.vault, { bio: null });
    await saveVault(v);
    updateLockUI();
    renderSettings();
    toast('지문 잠금 해제를 해제했습니다');
  }

  /* ---------- 설정 ---------- */
  function renderSettings() {
    const bio = S.vault && S.vault.bio;
    $('#verText').textContent = 'v' + APP_VERSION;
    if (bio) {
      $('#bioState').textContent = bio.mode === 'prf' ? '등록됨 · 지문(PRF 보호)' : '등록됨 · 기기 보호';
      $('#bioToggle').textContent = '해제';
      $('#bioHelp').textContent = bio.mode === 'prf'
        ? '지문으로 잠금을 풉니다. 지문이 안 되면 언제든 마스터 비밀번호로 열 수 있습니다.'
        : '이 브라우저는 지문 열쇠(PRF)를 지원하지 않아, 지문 인증을 통과한 뒤 기기에 감춰 둔 열쇠로 풉니다. 이 기기 자체의 잠금이 실질적인 보호선이고, 마스터 비밀번호는 항상 그대로 작동합니다.';
    } else {
      $('#bioState').textContent = '등록되지 않음';
      $('#bioToggle').textContent = '등록';
      $('#bioHelp').textContent = '등록하면 잠금 화면에서 지문(기기 생체인증)으로 열 수 있습니다. 지문이 안 되면 언제든 마스터 비밀번호로 열 수 있습니다.';
    }
    const al = (S.vault && S.vault.autolock) || { minutes: 5, onHide: true };
    $('#autolockSel').value = String(al.minutes || 0);
    $('#hideLock').checked = !!al.onHide;
  }

  async function setAutolock() {
    if (!S.vault) return;
    const v = Object.assign({}, S.vault, {
      autolock: { minutes: parseInt($('#autolockSel').value, 10) || 0, onHide: $('#hideLock').checked }
    });
    await saveVault(v);
    resetIdle();
    toast('자동 잠금 설정을 저장했습니다');
  }

  /* ---------- 비밀번호 변경 ---------- */
  async function changePassword() {
    const res = await openModal({ title: '마스터 비밀번호 변경', message: '지금 비밀번호와 새 비밀번호를 입력하세요. 모든 항목을 새 비밀번호로 다시 암호화합니다.', showPw: true, showNew: true, okText: '변경' });
    if (res === null) return;
    const { a, b } = res;
    if (!a) return;
    if (!b || b.length < 6) { toast('새 비밀번호가 너무 짧습니다 (6자 이상)', true); return; }
    if (a === b) { toast('지금 비밀번호와 같습니다', true); return; }
    const oldKey = await checkPassword(a);
    if (!oldKey) { toast('지금 비밀번호가 맞지 않습니다', true); return; }
    toast('다시 암호화하는 중…');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iter = S.vault.iterations || ITER_DEFAULT;
    const newKey = await deriveKey(b, salt, iter, true);
    // 항목
    const items = await getAllRec('items');
    for (const rec of items) {
      const payload = await decryptJson(S.key, rec);
      await putRec('items', Object.assign({}, rec, await encryptJson(newKey, payload)));
    }
    // 파일
    const blobs = await getAllRec('blobs');
    for (const b2 of blobs) {
      const buf = await decryptBytes(S.key, b2);
      await putRec('blobs', { id: b2.id, ...(await encryptBytes(newKey, buf)) });
    }
    const verifier = await encryptJson(newKey, { t: VERIFY_TEXT });
    const v = Object.assign({}, S.vault, { salt: b64(salt), iterations: iter, verifier, bio: null });
    await saveVault(v);
    await startSession(newKey);
    renderSettings();
    toast('비밀번호를 변경했습니다. 지문은 다시 등록해 주세요.');
  }

  /* ---------- 백업 내보내기 / 가져오기 ---------- */
  async function exportBackup() {
    try {
      const items = await getAllRec('items');
      const blobs = await getAllRec('blobs');
      const obj = {
        app: 'secret', v: 1, appVersion: APP_VERSION, exportedAt: new Date().toISOString(),
        vault: { salt: S.vault.salt, iterations: S.vault.iterations || ITER_DEFAULT, verifier: S.vault.verifier },
        items, blobs
      };
      const json = JSON.stringify(obj);
      const d = new Date();
      const stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'secret-backup-' + stamp + '.secret';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 4000);
      toast('암호화 백업 파일을 내보냈습니다');
    } catch (e) {
      toast('백업 실패: ' + (e && e.message ? e.message : e), true);
    }
  }

  async function importBackup(file) {
    let obj;
    try {
      const text = await file.text();
      obj = JSON.parse(text);
    } catch (e) { toast('백업 파일을 읽지 못했습니다', true); return; }
    if (!obj || obj.app !== 'secret' || !obj.vault || !obj.vault.salt) { toast('시크릿 백업 파일이 아닙니다', true); return; }
    const pw = await askPassword('백업 가져오기', '이 백업 파일을 만든 마스터 비밀번호를 입력하세요.', { okText: '가져오기' });
    if (pw === null) return;
    if (!pw) { toast('비밀번호를 입력하세요', true); return; }
    let key;
    try {
      key = await deriveKey(pw, unb64(obj.vault.salt), obj.vault.iterations || ITER_DEFAULT, true);
      const vv = await decryptJson(key, obj.vault.verifier);
      if (!vv || vv.t !== VERIFY_TEXT) throw new Error('bad');
    } catch (e) { toast('비밀번호가 맞지 않습니다', true); return; }

    if (!S.vault) {
      const v = {
        k: 'vault', v: 1, salt: obj.vault.salt, iterations: obj.vault.iterations || ITER_DEFAULT,
        verifier: obj.vault.verifier, createdAt: Date.now(), bio: null, autolock: { minutes: 5, onHide: true }
      };
      await putRec('meta', v);
      S.vault = v;
    }
    const cur = S.key || key;
    let added = 0, skipped = 0;
    for (const rec of obj.items || []) {
      const exists = await getRec('items', rec.id);
      if (exists) { skipped++; continue; }
      try {
        const payload = await decryptJson(key, rec);
        await putRec('items', Object.assign({}, rec, await encryptJson(cur, payload)));
        added++;
      } catch (e) { /* skip broken */ }
    }
    for (const b of obj.blobs || []) {
      const exists = await getRec('blobs', b.id);
      if (exists) continue;
      try {
        const buf = await decryptBytes(key, b);
        await putRec('blobs', { id: b.id, ...(await encryptBytes(cur, buf)) });
      } catch (e) { /* skip */ }
    }
    if (!S.unlocked) await startSession(cur);
    else { await loadItems(); renderList(); }
    renderSettings();
    toast(added + '개 가져왔습니다' + (skipped ? ' · ' + skipped + '개는 이미 있음' : ''));
  }

  /* ---------- 전체 삭제 ---------- */
  async function wipeAll() {
    const pw = await askPassword('전체 삭제', '저장된 메모·파일·비밀번호를 모두 지웁니다. 되돌릴 수 없습니다.', { danger: true, okText: '모두 삭제' });
    if (pw === null) return;
    if (!(await verifyPw(pw))) { toast('비밀번호가 맞지 않습니다', true); return; }
    try {
      await wipeDatabase();
    } catch (e) {
      toast('지우지 못했습니다: ' + ((e && e.message) || e), true);
      return;
    }
    if (S.pdf && S.pdf.destroy) { try { S.pdf.destroy(); } catch (e) { /* ignore */ } }
    S.pdf = null; S.pdfBlobMeta = null;
    S.key = null; S.unlocked = false; S.vault = null; S.items = []; S.edit = null; S.query = '';
    clearTimeout(S.idleTimer);
    $('#list').innerHTML = '';
    $('#suPw1').value = ''; $('#suPw2').value = '';
    $('#suErr').classList.add('hidden');
    updateLockUI();
    showScreen('setup');
    toast('모두 삭제했습니다');
  }

  /* ---------- 이벤트 연결 ---------- */
  function bind() {
    // 최초 설정
    $('#suGo').addEventListener('click', async () => {
      const p1 = $('#suPw1').value, p2 = $('#suPw2').value;
      const err = $('#suErr');
      err.classList.add('hidden');
      if (!p1 || p1.length < 6) { err.textContent = '비밀번호는 6자 이상으로 정해 주세요.'; err.classList.remove('hidden'); return; }
      if (p1 !== p2) { err.textContent = '두 비밀번호가 서로 다릅니다.'; err.classList.remove('hidden'); return; }
      $('#suGo').disabled = true;
      $('#suGo').textContent = '만드는 중…';
      try {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const key = await deriveKey(p1, salt, ITER_DEFAULT, true);
        const verifier = await encryptJson(key, { t: VERIFY_TEXT });
        await putRec('meta', {
          k: 'vault', v: 1, salt: b64(salt), iterations: ITER_DEFAULT, verifier,
          createdAt: Date.now(), bio: null, autolock: { minutes: 5, onHide: true }
        });
        S.vault = await getVault();
        $('#suPw1').value = ''; $('#suPw2').value = '';
        await startSession(key);
        renderSettings();
        toast('시크릿을 만들었습니다');
      } catch (e) {
        err.textContent = '보관함을 만들지 못했습니다: ' + (e && e.message ? e.message : e);
        err.classList.remove('hidden');
      } finally {
        $('#suGo').disabled = false;
        $('#suGo').textContent = '시크릿 만들기';
      }
    });

    // 잠금 해제
    async function doUnlock() {
      const pw = $('#lockPw').value;
      const err = $('#lockErr');
      err.classList.add('hidden');
      if (!pw) { err.textContent = '비밀번호를 입력하세요.'; err.classList.remove('hidden'); return; }
      $('#lockGo').disabled = true;
      $('#lockGo').textContent = '여는 중…';
      try {
        const key = await checkPassword(pw);
        if (!key) { err.textContent = '비밀번호가 맞지 않습니다.'; err.classList.remove('hidden'); return; }
        $('#lockPw').value = '';
        await startSession(key);
      } catch (e) {
        err.textContent = '열지 못했습니다: ' + (e && e.message ? e.message : e);
        err.classList.remove('hidden');
      } finally {
        $('#lockGo').disabled = false;
        $('#lockGo').textContent = '잠금 해제';
      }
    }
    $('#lockGo').addEventListener('click', doUnlock);
    $('#lockPw').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doUnlock(); } });
    $('#bioBtn').addEventListener('click', unlockWithBio);

    // 목록
    $('#lockNow').addEventListener('click', () => lockVault('manual'));
    $('#openSettings').addEventListener('click', () => { renderSettings(); showScreen('settings'); });
    $('#searchInput').addEventListener('input', (e) => {
      S.query = e.target.value;
      $('#searchClear').classList.toggle('hidden', !S.query);
      renderList();
    });
    $('#searchClear').addEventListener('click', () => { S.query = ''; $('#searchInput').value = ''; $('#searchClear').classList.add('hidden'); renderList(); });
    $('#chips').addEventListener('click', (e) => {
      const b = e.target.closest('.chip');
      if (!b) return;
      S.filter = b.dataset.filter;
      $$('.chip').forEach((c) => c.classList.toggle('on', c === b));
      renderList();
    });
    $('#list').addEventListener('click', async (e) => {
      const row = e.target.closest('.row');
      if (!row) return;
      const id = row.dataset.id;
      const act = e.target.closest('[data-act]');
      const item = S.items.find((i) => i.id === id);
      if (!item) return;
      if (act && act.dataset.act === 'pin') {
        item.pinned = !item.pinned;
        const payload = { title: item.title, text: item.text, name: item.name, mime: item.mime, enc: item.encName };
        await putRec('items', { id: item.id, type: item.type, created: item.created, updated: Date.now(), pinned: item.pinned ? 1 : 0, size: item.size, ...(await encryptJson(S.key, payload)) });
        renderList();
        return;
      }
      if (act && act.dataset.act === 'del') {
        const pw = await askPassword('삭제 확인', '이 항목을 지우려면 마스터 비밀번호를 다시 입력하세요.', { danger: true, okText: '삭제' });
        if (pw === null) return;
        if (!(await verifyPw(pw))) { toast('비밀번호가 맞지 않습니다', true); return; }
        await deleteItem(item.id, item.type);
        toast('삭제했습니다');
        return;
      }
      if (item.type === 'pdf') { await openPdf(item); }
      else { openEditor(item); }
    });
    $('#fabNew').addEventListener('click', () => openEditor(null));
    $('#fabFile').addEventListener('click', () => { S.picking = true; $('#fileInput').click(); });
    $('#fileInput').addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      await importFiles(files);
    });

    // 편집기
    $('#editBack').addEventListener('click', async () => {
      if (S.edit && S.edit.dirty) await editorSave(true);
      showScreen('main');
      renderList();
    });
    $('#editSave').addEventListener('click', () => editorSave(false));
    $('#editPin').addEventListener('click', async () => {
      if (!S.edit) return;
      S.edit.pinned = !S.edit.pinned;
      $('#editPin').style.color = S.edit.pinned ? '#ffd60a' : '#ddd';
      if (S.edit.id) { await editorSave(true); toast(S.edit.pinned ? '고정했습니다' : '고정을 풀었습니다'); }
      else toast(S.edit.pinned ? '저장하면 고정됩니다' : '고정을 풀었습니다');
    });
    $('#editDel').addEventListener('click', editorDelete);
    $('#editTitle').addEventListener('input', () => { markDirty(); });
    $('#editBody').addEventListener('input', () => { markDirty(); updateEditCount(); });

    // PDF
    $('#pdfBack').addEventListener('click', () => {
      if (S.pdf && S.pdf.destroy) { try { S.pdf.destroy(); } catch (e) { /* ignore */ } }
      S.pdf = null;
      showScreen('main');
    });
    $('#pdfPrev').addEventListener('click', async () => {
      if (!S.pdf || S.pdfPage <= 1) return;
      S.pdfPage--; await renderPdfPage();
    });
    $('#pdfNext').addEventListener('click', async () => {
      if (!S.pdf || S.pdfPage >= S.pdf.numPages) return;
      S.pdfPage++; await renderPdfPage();
    });
    $('#pdfZoomIn').addEventListener('click', async () => { S.pdfZoom = Math.min(3, S.pdfZoom + 0.25); await renderPdfPage(); });
    $('#pdfZoomOut').addEventListener('click', async () => { S.pdfZoom = Math.max(0.5, S.pdfZoom - 0.25); await renderPdfPage(); });
    $('#pdfPageNum').addEventListener('change', async (e) => {
      if (!S.pdf) return;
      let n = parseInt(e.target.value, 10) || 1;
      n = Math.max(1, Math.min(S.pdf.numPages, n));
      S.pdfPage = n;
      await renderPdfPage();
    });
    $('#pdfDel').addEventListener('click', async () => {
      if (!S.pdfBlobMeta) return;
      const meta = S.pdfBlobMeta;
      const pw = await askPassword('삭제 확인', '이 PDF를 지우려면 마스터 비밀번호를 다시 입력하세요.', { danger: true, okText: '삭제' });
      if (pw === null) return;
      if (!(await verifyPw(pw))) { toast('비밀번호가 맞지 않습니다', true); return; }
      if (S.pdf && S.pdf.destroy) { try { S.pdf.destroy(); } catch (e) { /* ignore */ } }
      S.pdf = null;
      await deleteItem(meta.id, 'pdf');
      toast('삭제했습니다');
      showScreen('main');
    });
    let rz;
    window.addEventListener('resize', () => {
      clearTimeout(rz);
      rz = setTimeout(() => { if (S.pdf) renderPdfPage(); }, 250);
    });

    // 설정
    $('#setBack').addEventListener('click', () => { showScreen('main'); renderList(); });
    $('#bioToggle').addEventListener('click', async () => {
      if (S.vault && S.vault.bio) { await removeBio(); return; }
      const btn = $('#bioToggle');
      btn.disabled = true; btn.textContent = '…';
      try { await enrollBio(false); toast('지문 잠금 해제를 등록했습니다'); }
      catch (e) {
        const msg = (e && e.name === 'NotAllowedError') ? '지문 등록이 취소되었습니다.' : ((e && e.message) || '지문을 등록하지 못했습니다.');
        toast(msg, true);
      } finally { btn.disabled = false; renderSettings(); }
    });
    $('#autolockSel').addEventListener('change', setAutolock);
    $('#hideLock').addEventListener('change', setAutolock);
    $('#changePw').addEventListener('click', changePassword);
    $('#exportBtn').addEventListener('click', exportBackup);
    $('#importBtn').addEventListener('click', () => { S.picking = true; $('#backupInput').click(); });
    $('#backupInput').addEventListener('change', async (e) => {
      const f = (e.target.files || [])[0];
      e.target.value = '';
      S.picking = false;
      if (f) await importBackup(f);
    });
    $('#wipeBtn').addEventListener('click', wipeAll);

    // 모달
    $('#mdCancel').addEventListener('click', () => closeModal(null));
    $('#mdOk').addEventListener('click', () => {
      const pw = $('#mdPw').value;
      const nw = $('#mdNewPw').value;
      if (!$('#mdNewPwWrap').classList.contains('hidden')) closeModal({ a: pw, b: nw });
      else closeModal(pw);
    });
    $('#mdPw').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); if ($('#mdNewPwWrap').classList.contains('hidden')) closeModal($('#mdPw').value); }
    });
    $('#mdNewPw').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); closeModal({ a: $('#mdPw').value, b: $('#mdNewPw').value }); }
    });
    $('#modal').addEventListener('click', (e) => { if (e.target === $('#modal')) closeModal(null); });

    // 뒤로가기 (안드로이드)
    window.addEventListener('popstate', () => {
      if (!$('#modal').classList.contains('hidden')) { closeModal(null); history.pushState({}, ''); return; }
      const cur = SCREENS.find((n) => $('#screen-' + n).classList.contains('active'));
      if (cur === 'main' || cur === 'lock' || cur === 'setup') return;
      if (cur === 'pdf') { S.pdf = null; }
      if (cur === 'edit' && S.edit && S.edit.dirty) editorSave(true).then(() => { showScreen('main'); renderList(); });
      else { showScreen('main'); renderList(); }
      history.pushState({}, '');
    });
    history.pushState({}, '');
  }

  /* ---------- 부팅 ---------- */
  function showFatal(html) {
    SCREENS.forEach((n) => $('#screen-' + n).classList.remove('active'));
    $('#fatalMsg').innerHTML = html;
    $('#fatal').classList.remove('hidden');
  }

  function withTimeout(promise, ms, msg) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(msg || '저장소 응답이 없습니다')), ms);
      promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
    });
  }

  async function boot() {
    try { bind(); } catch (e) { /* 화면 연결 실패는 아래 저장소 확인으로 이어집니다 */ }
    $('#fatalReload').addEventListener('click', () => location.reload());
    let vault = null;
    try {
      vault = await withTimeout(getVault(), 6000, '저장소 응답이 없습니다');
    } catch (e) {
      showFatal(esc((e && e.message) || '저장소를 열지 못했습니다') + '<br><br>브라우저를 새로 고치거나, 다른 탭에서 시크릿을 닫은 뒤 다시 열어 주세요.');
      return;
    }
    S.vault = vault || null;
    if (!S.vault) { showScreen('setup'); return; }
    updateLockUI();
    renderSettings();
    showScreen('lock');
    if (S.vault.bio) setTimeout(() => { const b = $('#bioBtn'); if (b) b.focus(); }, 200);
  }

  /* ---------- 서비스 워커 ---------- */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* 오프라인 캐시는 없어도 앱은 동작 */ });
    });
  }

  document.addEventListener('DOMContentLoaded', boot);
  if (document.readyState !== 'loading') boot();

  /* 검증용 (읽기 전용 디버그 창) */
  window.__secret = {
    version: APP_VERSION,
    status() {
      return {
        unlocked: S.unlocked, itemCount: S.items.length,
        hasVault: !!S.vault, bio: S.vault && S.vault.bio ? S.vault.bio.mode : null,
        screen: SCREENS.find((n) => $('#screen-' + n).classList.contains('active')) || null,
        errors: window.__secretErrors.slice()
      };
    }
  };
})();
