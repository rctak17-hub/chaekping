/* 구내안경원 고객조회 — 메인 스크립트
 * 엑셀 파일은 브라우저(기기) 안에서만 파싱·저장되며 서버로 전송하지 않습니다.
 */
(function () {
  'use strict';

  var DB_NAME = 'gucust-db';
  var DB_VERSION = 1;
  var RESULT_LIMIT = 150;
  var RECENT_LIMIT = 100;
  var SEARCH_MIN_DIGITS = 3;

  var PROG_STEPS = [
    '엑셀 파일 읽기',
    '고객(CUST) 분석',
    '검사(TEST) 분석',
    '판매(SALES) 분석',
    '방문 기록 정리',
    '기기에 저장'
  ];

  var RX_DISP = [
    { rk: 'rs', lk: 'ls', label: 'SPH', always: true },
    { rk: 'rc', lk: 'lc', label: 'CYL', always: true },
    { rk: 'ra', lk: 'la', label: 'AXIS', always: true },
    { rk: 'rp', lk: 'lp', label: '원용PD' },
    { rk: 'radd', lk: 'ladd', label: 'ADD' },
    { rk: 'rnp', lk: 'lnp', label: '근용PD' },
    { rk: 'rnv', lk: 'lnv', label: '나안시력' },
    { rk: 'rcv', lk: 'lcv', label: '교정시력' }
  ];

  var LENS_DISP = [
    { rk: 'rs', lk: 'ls', label: 'SPH', always: true },
    { rk: 'rc', lk: 'lc', label: 'CYL', always: true },
    { rk: 'ra', lk: 'la', label: 'AXIS', always: true },
    { rk: 'rbc', lk: 'lbc', label: 'BC' },
    { rk: 'rdia', lk: 'ldia', label: 'DIA' },
    { rk: 'radd', lk: 'ladd', label: 'ADD' }
  ];

  var els = {};
  var state = {
    db: null,
    meta: null,
    customers: [],
    byNo: new Map(),
    recent: [],
    selectedNo: null,
    visitCache: new Map(),
    worker: null,
    modalAction: null,
    toastTimer: null,
    dragDepth: 0
  };

  /* ---------- 유틸 ---------- */
  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function p2(n) { return (n < 10 ? '0' : '') + n; }

  function fmtNum(n) {
    var v = Number(n);
    if (!isFinite(v)) v = 0;
    return Math.round(v).toLocaleString('ko-KR');
  }
  function fmtWon(n) { return fmtNum(n) + '원'; }

  function fmtDate(iso) {
    if (!iso) return '';
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? m[1] + '.' + m[2] + '.' + m[3] : iso;
  }

  function fmtDateTime(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    return d.getFullYear() + '.' + p2(d.getMonth() + 1) + '.' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }

  function digitsOnly(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/\D+/g, '');
  }

  function truncate(s, n) {
    s = String(s === null || s === undefined ? '' : s);
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function ageFrom(birth) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birth || '');
    if (!m) return null;
    var y = Number(m[1]);
    if (y < 1900) return null;
    var now = new Date();
    var age = now.getFullYear() - y;
    if (now.getMonth() + 1 < Number(m[2]) || (now.getMonth() + 1 === Number(m[2]) && now.getDate() < Number(m[3]))) age--;
    if (age < 0 || age > 130) return null;
    return age;
  }

  function linkifyPhones(text) {
    var s = esc(text);
    return s.replace(/(01\d[-.\s]?\d{3,4}[-.\s]?\d{4})/g, function (m) {
      return '<a class="inline-tel" href="tel:' + digitsOnly(m) + '">📞 ' + m + '</a>';
    });
  }

  /* ---------- IndexedDB ---------- */
  function openDB() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('customers')) db.createObjectStore('customers', { keyPath: 'no' });
        if (!db.objectStoreNames.contains('visits')) {
          var s = db.createObjectStore('visits', { keyPath: 'id' });
          s.createIndex('byCust', 'c', { unique: false });
        }
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('저장소를 열지 못했습니다.')); };
    });
  }

  function idbGet(storeName, key) {
    return new Promise(function (resolve, reject) {
      var tx = state.db.transaction(storeName, 'readonly');
      var req = tx.objectStore(storeName).get(key);
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function idbGetAll(storeName) {
    return new Promise(function (resolve, reject) {
      var tx = state.db.transaction(storeName, 'readonly');
      var req = tx.objectStore(storeName).getAll();
      req.onsuccess = function () { resolve(req.result || []); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function getVisitsFor(no) {
    if (state.visitCache.has(no)) return Promise.resolve(state.visitCache.get(no));
    return new Promise(function (resolve, reject) {
      var tx = state.db.transaction('visits', 'readonly');
      var idx = tx.objectStore('visits').index('byCust');
      var req = idx.getAll(no);
      req.onsuccess = function () {
        var rows = req.result || [];
        state.visitCache.set(no, rows);
        resolve(rows);
      };
      req.onerror = function () { reject(req.error); };
    });
  }

  /* ---------- 초기화 ---------- */
  function cacheEls() {
    els.topbar = $('topbar');
    els.dsActions = $('dsActions');
    els.btnReplace = $('btnReplace');
    els.btnClear = $('btnClear');
    els.datasetBar = $('datasetBar');
    els.dsFileWrap = $('dsFileWrap');
    els.dsFile = $('dsFile');
    els.dsMeta = $('dsMeta');
    els.dsCounts = $('dsCounts');
    els.layout = $('layout');
    els.listPane = $('listPane');
    els.searchInput = $('searchInput');
    els.btnClearSearch = $('btnClearSearch');
    els.listMeta = $('listMeta');
    els.custList = $('custList');
    els.listEmpty = $('listEmpty');
    els.detailPane = $('detailPane');
    els.emptyDetail = $('emptyDetail');
    els.detailContent = $('detailContent');
    els.onboarding = $('onboarding');
    els.dropzone = $('dropzone');
    els.progressOverlay = $('progressOverlay');
    els.progTitle = $('progTitle');
    els.progFile = $('progFile');
    els.progSpinner = $('progSpinner');
    els.progBarFill = $('progBarFill');
    els.progText = $('progText');
    els.progSteps = $('progSteps');
    els.progError = $('progError');
    els.progErrorMsg = $('progErrorMsg');
    els.btnProgErrClose = $('btnProgErrClose');
    els.modalBackdrop = $('modalBackdrop');
    els.modalTitle = $('modalTitle');
    els.modalBody = $('modalBody');
    els.modalCancel = $('modalCancel');
    els.modalOk = $('modalOk');
    els.dropOverlay = $('dropOverlay');
    els.toast = $('toast');
    els.fileInput = $('fileInput');
  }

  function bindEvents() {
    els.btnReplace.addEventListener('click', function () { pickFile(); });
    els.btnClear.addEventListener('click', function () {
      askConfirm(
        '기기 데이터를 지울까요?',
        '이 브라우저에 저장된 고객 · 검사 · 판매 데이터를 모두 삭제합니다.\n원본 엑셀 파일과 서버의 데이터는 그대로입니다.',
        '🗑️ 지우기',
        clearAllData,
        true
      );
    });

    els.dropzone.addEventListener('click', function () { pickFile(); });
    els.dropzone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickFile(); }
    });

    els.fileInput.addEventListener('change', function () {
      var files = els.fileInput.files;
      var f = files && files[0];
      els.fileInput.value = '';
      if (f) onFileChosen(f);
    });

    els.searchInput.addEventListener('input', function () { renderList(); });
    els.btnClearSearch.addEventListener('click', function () {
      els.searchInput.value = '';
      renderList();
      els.searchInput.focus();
    });
    els.searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (els.searchInput.value) { els.searchInput.value = ''; renderList(); }
      } else if (e.key === 'Enter') {
        var first = els.custList.querySelector('.cust-item');
        if (first) { e.preventDefault(); openItem(first); }
      }
    });

    els.custList.addEventListener('click', function (e) {
      var li = e.target.closest ? e.target.closest('.cust-item') : null;
      if (li) openItem(li);
    });

    els.detailPane.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('#btnBack') : null;
      if (t) closeDetail();
    });

    els.modalCancel.addEventListener('click', closeModal);
    els.modalOk.addEventListener('click', function () {
      var fn = state.modalAction;
      closeModal();
      if (fn) fn();
    });
    els.modalBackdrop.addEventListener('click', function (e) {
      if (e.target === els.modalBackdrop) closeModal();
    });

    els.btnProgErrClose.addEventListener('click', function () {
      els.progressOverlay.hidden = true;
      if (!state.meta) showOnboarding();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !els.modalBackdrop.hidden) closeModal();
    });

    /* 드래그 앤 드롭 */
    window.addEventListener('dragenter', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      state.dragDepth++;
      if (state.meta) els.dropOverlay.hidden = false;
      else els.dropzone.classList.add('dragover');
    });
    window.addEventListener('dragover', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('dragleave', function (e) {
      if (!hasFiles(e)) return;
      state.dragDepth = Math.max(0, state.dragDepth - 1);
      if (state.dragDepth === 0) {
        els.dropOverlay.hidden = true;
        els.dropzone.classList.remove('dragover');
      }
    });
    window.addEventListener('drop', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      state.dragDepth = 0;
      els.dropOverlay.hidden = true;
      els.dropzone.classList.remove('dragover');
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      if (state.meta) {
        askConfirm(
          '새 엑셀 파일로 교체할까요?',
          '"' + f.name + '"\n파일을 불러오면 지금 저장된 데이터가 새 파일 내용으로 바로 바뀝니다.',
          '교체하기',
          function () { onFileChosen(f); },
          false
        );
      } else {
        onFileChosen(f);
      }
    });
  }

  function hasFiles(e) {
    if (!e.dataTransfer) return false;
    var types = e.dataTransfer.types;
    if (!types) return false;
    for (var i = 0; i < types.length; i++) {
      if (types[i] === 'Files') return true;
    }
    return false;
  }

  async function init() {
    cacheEls();
    bindEvents();
    try {
      state.db = await openDB();
      var meta = await idbGet('meta', 'dataset');
      if (meta && meta.custCount > 0) {
        await loadFromDB(meta);
        renderHeader();
        showMain();
        renderList();
      } else {
        showOnboarding();
      }
    } catch (e) {
      console.error(e);
      showOnboarding();
      showToast('저장소를 열지 못했습니다: ' + (e && e.message ? e.message : e));
    }
  }

  async function loadFromDB(meta) {
    var customers = await idbGetAll('customers');
    state.meta = meta;
    state.customers = customers;
    state.byNo = new Map();
    for (var i = 0; i < customers.length; i++) state.byNo.set(customers[i].no, customers[i]);
    state.recent = customers.slice().sort(function (a, b) {
      var da = a.lastVisit || '', db = b.lastVisit || '';
      if (da !== db) return db.localeCompare(da);
      if ((b.saleCount || 0) !== (a.saleCount || 0)) return (b.saleCount || 0) - (a.saleCount || 0);
      return String(a.name || '').localeCompare(String(b.name || ''), 'ko');
    });
    state.visitCache.clear();
    state.selectedNo = null;
  }

  function showMain() {
    els.onboarding.hidden = true;
    els.layout.hidden = false;
    els.datasetBar.hidden = false;
    els.dsActions.hidden = false;
    document.body.classList.remove('detail-open');
    resetDetail();
  }

  function showOnboarding() {
    els.onboarding.hidden = false;
    els.layout.hidden = true;
    els.datasetBar.hidden = true;
    els.dsActions.hidden = true;
    document.body.classList.remove('detail-open');
  }

  function renderHeader() {
    var m = state.meta;
    if (!m) return;
    els.dsFile.textContent = m.fileName || '백업파일.xlsx';
    els.dsFile.title = m.fileName || '';
    els.dsFileWrap.title = m.fileName || '';
    els.dsMeta.textContent = '불러온 시각 ' + fmtDateTime(m.loadedAt);
    els.dsCounts.innerHTML =
      '<span class="chip">고객 <b>' + fmtNum(m.custCount) + '</b>명</span>' +
      '<span class="chip">검사 <b>' + fmtNum(m.testCount) + '</b>건</span>' +
      '<span class="chip">판매 <b>' + fmtNum(m.salesCount) + '</b>건</span>';
  }

  /* ---------- 파일 선택 · 가져오기 ---------- */
  function pickFile() {
    els.fileInput.value = '';
    els.fileInput.click();
  }

  function onFileChosen(file) {
    var name = file.name || '';
    if (!/\.(xlsx|xls)$/i.test(name)) {
      showToast('엑셀 파일(.xlsx)을 선택해 주세요.');
      return;
    }
    if (!file.size) {
      showToast('파일이 비어 있습니다.');
      return;
    }
    startImport(file);
  }

  function showProgress(file) {
    els.progressOverlay.hidden = false;
    els.progTitle.textContent = '엑셀 파일 불러오는 중';
    var sizeTxt = file.size ? ' · ' + (file.size / 1048576).toFixed(1) + 'MB' : '';
    els.progFile.textContent = (file.name || '') + sizeTxt;
    els.progSpinner.classList.remove('done');
    els.progError.hidden = true;
    els.progErrorMsg.textContent = '';
    els.progBarFill.style.width = '4%';
    els.progText.textContent = '준비 중...';
    var html = '';
    for (var i = 0; i < PROG_STEPS.length; i++) {
      html += '<li data-step="' + i + '"><span class="step-dot">✓</span><span>' + esc(PROG_STEPS[i]) + '</span></li>';
    }
    els.progSteps.innerHTML = html;
    // 페인트가 먼저 일어나도록 한 프레임 양보
    void els.progressOverlay.offsetWidth;
  }

  function updateProgress(step, text) {
    var lis = els.progSteps.children;
    for (var i = 0; i < lis.length; i++) {
      lis[i].className = i < step ? 'done' : (i === step ? 'active' : '');
    }
    var pct = Math.min(96, Math.round(((step + 0.5) / PROG_STEPS.length) * 100));
    if (step >= PROG_STEPS.length) pct = 100;
    els.progBarFill.style.width = pct + '%';
    if (text) els.progText.textContent = text;
  }

  function showProgressError(message) {
    els.progTitle.textContent = '불러오지 못했습니다';
    els.progSpinner.classList.remove('done');
    els.progText.textContent = '';
    els.progError.hidden = false;
    els.progErrorMsg.textContent = String(message || '파일을 처리하는 중 오류가 발생했습니다.') + '\n\n기존에 저장된 데이터는 그대로 유지됩니다.';
  }

  function startImport(file) {
    if (state.worker) {
      try { state.worker.terminate(); } catch (e) { /* ignore */ }
      state.worker = null;
    }
    showProgress(file);
    var worker;
    try {
      worker = new Worker('worker.js');
    } catch (e) {
      showProgressError('이 브라우저에서는 파일을 처리할 수 없습니다: ' + (e && e.message ? e.message : e));
      return;
    }
    state.worker = worker;
    worker.onmessage = function (ev) {
      var m = ev.data || {};
      if (m.type === 'progress') {
        updateProgress(m.step, m.text);
      } else if (m.type === 'done') {
        finishImport(m.meta, worker);
      } else if (m.type === 'error') {
        if (state.worker === worker) state.worker = null;
        try { worker.terminate(); } catch (e) { /* ignore */ }
        showProgressError(m.message || '파일을 처리하는 중 오류가 발생했습니다.');
      }
    };
    worker.onerror = function (err) {
      if (state.worker === worker) state.worker = null;
      try { worker.terminate(); } catch (e) { /* ignore */ }
      showProgressError((err && err.message) ? err.message : '파일을 처리하는 중 오류가 발생했습니다.');
    };
    worker.postMessage({ type: 'import', file: file, fileName: file.name, fileSize: file.size });
  }

  async function finishImport(meta, worker) {
    try { worker.terminate(); } catch (e) { /* ignore */ }
    if (state.worker === worker) state.worker = null;

    updateProgress(PROG_STEPS.length, '저장 완료');
    els.progSpinner.classList.add('done');
    els.progTitle.textContent = '불러오기 완료';

    try {
      await loadFromDB(meta);
      els.searchInput.value = '';
      els.btnClearSearch.hidden = true;
      renderHeader();
      showMain();
      renderList();
      await sleep(240);
      els.progressOverlay.hidden = true;
      showToast('불러오기 완료 · 고객 ' + fmtNum(meta.custCount) + '명');
    } catch (e) {
      console.error(e);
      showProgressError('데이터를 불러오지 못했습니다: ' + (e && e.message ? e.message : e));
    }
  }

  async function clearAllData() {
    try {
      if (state.db) {
        await new Promise(function (resolve, reject) {
          var tx = state.db.transaction(['customers', 'visits', 'meta'], 'readwrite');
          tx.objectStore('customers').clear();
          tx.objectStore('visits').clear();
          tx.objectStore('meta').clear();
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { reject(tx.error); };
          tx.onabort = function () { reject(tx.error); };
        });
      }
      state.meta = null;
      state.customers = [];
      state.byNo = new Map();
      state.recent = [];
      state.selectedNo = null;
      state.visitCache.clear();
      els.searchInput.value = '';
      els.btnClearSearch.hidden = true;
      els.detailContent.hidden = true;
      els.detailContent.innerHTML = '';
      els.emptyDetail.hidden = false;
      showOnboarding();
      showToast('기기 데이터를 지웠습니다');
    } catch (e) {
      console.error(e);
      showToast('데이터를 지우지 못했습니다: ' + (e && e.message ? e.message : e));
    }
  }

  /* ---------- 확인 모달 ---------- */
  function askConfirm(title, body, okLabel, onOk, danger) {
    els.modalTitle.textContent = title;
    els.modalBody.textContent = body;
    els.modalOk.textContent = okLabel || '확인';
    els.modalOk.className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary');
    state.modalAction = onOk;
    els.modalBackdrop.hidden = false;
  }

  function closeModal() {
    els.modalBackdrop.hidden = true;
    state.modalAction = null;
  }

  /* ---------- 토스트 ---------- */
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { els.toast.hidden = true; }, 2800);
  }

  /* ---------- 검색 ---------- */
  function nameMatch(c, q) {
    var name = c.name || '';
    if (!name) return false;
    if (name.indexOf(q) >= 0) return true;
    // 초성만 입력한 경우
    var onlyCho = q.replace(/[^ㄱ-ㅎ]/g, '');
    if (onlyCho.length > 0 && onlyCho === q) {
      return (c.cho || '').indexOf(q) >= 0;
    }
    // 한글 음절/초성 섞인 입력 (예: 김ㅎㄹ)
    var ql = q.length;
    if (ql === 0 || ql > name.length) return false;
    for (var start = 0; start + ql <= name.length; start++) {
      var ok = true;
      for (var j = 0; j < ql; j++) {
        var qch = q.charAt(j);
        var nch = name.charAt(start + j);
        var ncho = (c.cho || '').charAt(start + j);
        if (qch !== nch && qch !== ncho) { ok = false; break; }
      }
      if (ok) return true;
    }
    return false;
  }

  function searchCustomers(rawQuery) {
    var q = String(rawQuery || '').trim();
    if (!q) {
      return { list: state.recent.slice(0, RECENT_LIMIT), matched: state.recent.length, recent: true };
    }
    var qDigits = q.replace(/\D+/g, '');
    var usePhone = qDigits.length >= SEARCH_MIN_DIGITS;
    var numericQ = /^\d+$/.test(q);
    var qLower = q.toLowerCase();
    var results = [];

    for (var i = 0; i < state.customers.length; i++) {
      var c = state.customers[i];
      var score = 0;

      if (numericQ && String(c.no) === q) {
        score = 120;
      } else {
        var idStr = String(c.no);
        if (numericQ && idStr.indexOf(q) === 0) score = Math.max(score, 62);
        else if (numericQ && idStr.indexOf(q) >= 0) score = Math.max(score, 35);
      }

      var nm = c.name || '';
      if (nm) {
        if (nm === q) score = Math.max(score, 110);
        else if (nm.indexOf(q) === 0) score = Math.max(score, 95);
        else if (nm.indexOf(q) > 0) score = Math.max(score, 85);
        else if (nameMatch(c, q)) score = Math.max(score, 80);
        else if (nm.toLowerCase().indexOf(qLower) >= 0) score = Math.max(score, 72);
      }

      if (usePhone && c.digits && c.digits.indexOf(qDigits) >= 0) {
        var s = 70;
        var segs = c.digits.split(' ');
        for (var k = 0; k < segs.length; k++) {
          if (segs[k].length >= qDigits.length && segs[k].lastIndexOf(qDigits) === segs[k].length - qDigits.length) {
            s = 78;
            break;
          }
        }
        score = Math.max(score, s);
      }

      if (score > 0) results.push({ c: c, s: score });
    }

    results.sort(function (a, b) {
      if (b.s !== a.s) return b.s - a.s;
      var da = a.c.lastVisit || '', db = b.c.lastVisit || '';
      if (da !== db) return db.localeCompare(da);
      return String(a.c.name || '').localeCompare(String(b.c.name || ''), 'ko');
    });

    var list = [];
    var n = Math.min(results.length, RESULT_LIMIT);
    for (var j = 0; j < n; j++) list.push(results[j].c);
    return { list: list, matched: results.length, recent: false };
  }

  function listItemHtml(c) {
    var phone = c.phone1 || c.phone2 || '';
    var sel = state.selectedNo !== null && c.no === state.selectedNo;
    var bits = '';
    bits += '<span class="badge-soft">구매 ' + fmtNum(c.saleCount) + '건</span>';
    if (c.visitCount) bits += '<span class="badge-soft">방문 ' + fmtNum(c.visitCount) + '회</span>';
    if (c.unpaid > 0) bits += '<span class="badge-soft warn">미수 ' + fmtWon(c.unpaid) + '</span>';
    if (c.special) bits += '<span class="badge-soft special">📝 ' + esc(truncate(c.special, 14)) + '</span>';

    return '<li class="cust-item' + (sel ? ' selected' : '') + '" role="option" aria-selected="' + (sel ? 'true' : 'false') + '" data-no="' + esc(c.no) + '">' +
      '<div class="ci-top"><span class="ci-name">' + esc(c.name || '(이름 없음)') + '</span><span class="ci-no">#' + esc(c.no) + '</span></div>' +
      '<div class="ci-mid"><span class="ci-phone' + (phone ? '' : ' none') + '">' + (phone ? esc(phone) : '연락처 없음') + '</span>' +
      '<span class="ci-date">' + (c.lastVisit ? '최근 ' + fmtDate(c.lastVisit) : '방문 기록 없음') + '</span></div>' +
      '<div class="ci-bot">' + bits + '</div>' +
    '</li>';
  }

  function renderList() {
    var q = els.searchInput.value || '';
    els.btnClearSearch.hidden = q.length === 0;
    var res = searchCustomers(q);
    var list = res.list;

    if (res.recent) {
      els.listMeta.innerHTML = '<span>최근 방문 고객</span><span>' + fmtNum(res.matched) + '명 중 상위 ' + fmtNum(list.length) + '명</span>';
    } else {
      els.listMeta.innerHTML = '<span>검색 결과 ' + fmtNum(res.matched) + '명</span>' +
        (res.matched > list.length ? '<span>상위 ' + fmtNum(list.length) + '명 표시 · 검색어를 더 입력해 주세요</span>' : '<span></span>');
    }

    if (!list.length) {
      els.custList.innerHTML = '';
      els.listEmpty.hidden = false;
      els.listEmpty.innerHTML = q.trim()
        ? '검색 결과가 없습니다.<br>이름 일부 · 초성(예: <b>ㄱㅎㄹ</b>) · 전화번호 뒷4자리 · 고객번호로 찾아보세요.'
        : '등록된 고객이 없습니다.';
      return;
    }
    els.listEmpty.hidden = true;
    var html = [];
    for (var i = 0; i < list.length; i++) html.push(listItemHtml(list[i]));
    els.custList.innerHTML = html.join('');
    els.custList.scrollTop = 0;
  }

  function noFromAttr(raw) {
    if (state.byNo.has(raw)) return raw;
    var n = Number(raw);
    if (isFinite(n) && state.byNo.has(n)) return n;
    return null;
  }

  function openItem(li) {
    var no = noFromAttr(li.getAttribute('data-no'));
    if (no === null) return;
    selectCustomer(no);
  }

  function updateSelectedListItem() {
    var items = els.custList.querySelectorAll('.cust-item');
    for (var i = 0; i < items.length; i++) {
      var no = noFromAttr(items[i].getAttribute('data-no'));
      var on = state.selectedNo !== null && no === state.selectedNo;
      if (on) items[i].classList.add('selected'); else items[i].classList.remove('selected');
      items[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }

  function resetDetail() {
    state.selectedNo = null;
    els.detailContent.hidden = true;
    els.detailContent.innerHTML = '';
    els.emptyDetail.hidden = false;
  }

  function closeDetail() {
    state.selectedNo = null;
    document.body.classList.remove('detail-open');
    updateSelectedListItem();
  }

  /* ---------- 고객 상세 ---------- */
  async function selectCustomer(no) {
    var c = state.byNo.get(no);
    if (!c) return;
    state.selectedNo = no;
    document.body.classList.add('detail-open');
    updateSelectedListItem();
    els.emptyDetail.hidden = true;
    els.detailContent.hidden = false;
    els.detailContent.innerHTML = '<div class="card"><span class="muted-val">기록을 불러오는 중...</span></div>';
    try {
      var visits = await getVisitsFor(no);
      if (state.selectedNo !== no) return;
      renderDetail(c, visits);
      els.detailPane.scrollTop = 0;
    } catch (e) {
      console.error(e);
      els.detailContent.innerHTML = '<div class="card">기록을 불러오지 못했습니다.</div>';
    }
  }

  function sortVisits(a, b) {
    var da = a.date || '', db = b.date || '';
    if (da !== db) return db.localeCompare(da);
    var va = typeof a.v === 'number' ? a.v : -Infinity;
    var vb = typeof b.v === 'number' ? b.v : -Infinity;
    if (va !== vb) return vb - va;
    return String(b.id).localeCompare(String(a.id));
  }

  function hasVisitNo(v) {
    return v !== null && v !== undefined && v !== '';
  }

  function detailInfoHtml(c) {
    var tels = [];
    if (c.phone1) tels.push(c.phone1);
    if (c.phone2) tels.push(c.phone2);
    var phoneHtml;
    if (tels.length) {
      phoneHtml = '<div class="tel-list">' + tels.map(function (p) {
        return '<a class="tel-link" href="tel:' + esc(digitsOnly(p)) + '">📞 ' + esc(p) + '</a>';
      }).join('') + '</div>';
    } else {
      phoneHtml = '<span class="muted-val">등록된 전화번호 없음</span>';
    }

    var birthHtml = '<span class="muted-val">-</span>';
    if (c.birth) {
      var age = ageFrom(c.birth);
      birthHtml = esc(fmtDate(c.birth)) + (age !== null ? ' <span class="muted-val">(만 ' + age + '세)</span>' : '');
    }
    var lastHtml = c.lastVisit ? esc(fmtDate(c.lastVisit)) : '<span class="muted-val">기록 없음</span>';
    var unpaidHtml = c.unpaid > 0 ? '<span class="unpaid-amount">' + fmtWon(c.unpaid) + '</span>' : '<span class="muted-val">없음</span>';
    var specialHtml = c.special ? linkifyPhones(c.special) : '<span class="muted-val">-</span>';
    var memoHtml = c.memo ? esc(c.memo) : '<span class="muted-val">-</span>';

    return '<section class="card info-card">' +
      '<div class="info-head">' +
        '<div class="avatar" aria-hidden="true">' + esc((c.name || '?').charAt(0)) + '</div>' +
        '<div class="info-name-wrap">' +
          '<h2 class="info-name">' + esc(c.name || '(이름 없음)') + ' <span class="cust-no-chip">고객번호 ' + esc(c.no) + '</span></h2>' +
          '<div class="info-badges">' +
            (c.unpaid > 0 ? '<span class="badge warn">미수금 있음</span>' : '') +
            '<span class="badge visitno">' + (c.lastVisit ? '최종 방문 ' + fmtDate(c.lastVisit) : '방문 기록 없음') + '</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="stat-row">' +
        '<div class="stat"><label>방문</label><b>' + fmtNum(c.visitCount) + '회</b></div>' +
        '<div class="stat"><label>구매</label><b>' + fmtNum(c.saleCount) + '건</b></div>' +
        '<div class="stat"><label>누적 판매금액</label><b class="accent">' + fmtWon(c.spent) + '</b></div>' +
      '</div>' +
      '<dl class="info-grid">' +
        '<div><dt>전화번호</dt><dd>' + phoneHtml + '</dd></div>' +
        '<div><dt>생년월일</dt><dd>' + birthHtml + '</dd></div>' +
        '<div><dt>최종 방문일</dt><dd>' + lastHtml + '</dd></div>' +
        '<div><dt>총 미수금액</dt><dd>' + unpaidHtml + '</dd></div>' +
        '<div class="full"><dt>특이사항</dt><dd>' + specialHtml + '</dd></div>' +
        '<div class="full"><dt>메모</dt><dd>' + memoHtml + '</dd></div>' +
      '</dl>' +
    '</section>';
  }

  function rxTableHtml(rx, disp) {
    if (!rx) return '';
    var hasAny = false;
    for (var i = 0; i < disp.length; i++) {
      if (rx[disp[i].rk] || rx[disp[i].lk]) { hasAny = true; break; }
    }
    if (!hasAny) return '';

    var cols = [];
    for (var j = 0; j < disp.length; j++) {
      var d = disp[j];
      if (d.always || rx[d.rk] || rx[d.lk]) cols.push(d);
    }

    var head = '<tr><th>구분</th>';
    for (var c = 0; c < cols.length; c++) head += '<th>' + esc(cols[c].label) + '</th>';
    head += '</tr>';

    function rowHtml(label, side) {
      var out = '<tr><td class="eye">' + label + '</td>';
      for (var k = 0; k < cols.length; k++) {
        var v = rx[side === 'r' ? cols[k].rk : cols[k].lk];
        out += v ? '<td class="val-strong">' + esc(v) + '</td>' : '<td class="na">–</td>';
      }
      return out + '</tr>';
    }

    return '<div class="table-scroll"><table class="data-table rx-table"><thead>' + head + '</thead><tbody>' +
      rowHtml('우안 R', 'r') + rowHtml('좌안 L', 'l') + '</tbody></table></div>';
  }

  function itemsTableHtml(items) {
    if (!items || !items.length) return '';
    var rows = '';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var sub = [];
      if (it.brand && it.brand !== '미분류') sub.push('브랜드 ' + esc(it.brand));
      if (it.color) sub.push('색상 ' + esc(it.color));
      if (it.sph || it.cyl || it.axis) {
        sub.push('도수 ' + [it.sph, it.cyl, it.axis].filter(Boolean).map(esc).join(' / '));
      }
      if (it.note) sub.push('비고 ' + esc(it.note));
      var nameHtml = esc(it.name || '(상품명 없음)') + (sub.length ? '<span class="item-sub">' + sub.join(' · ') + '</span>' : '');
      var catHtml = it.cat ? '<span class="cat-tag">' + esc(it.cat) + '</span>' : '<span class="muted-val">–</span>';
      var qtyTxt = (it.qty === null || it.qty === undefined) ? '–' : fmtNum(it.qty);
      var priceTxt = (it.price === null || it.price === undefined) ? '–' : fmtNum(it.price);
      rows += '<tr>' +
        '<td class="cat-cell">' + catHtml + '</td>' +
        '<td class="name-cell">' + nameHtml + '</td>' +
        '<td class="num">' + qtyTxt + '</td>' +
        '<td class="num">' + priceTxt + '</td>' +
        '<td class="num">' + fmtNum(it.amount) + '</td>' +
      '</tr>';
    }
    return '<div class="table-scroll"><table class="data-table items-table">' +
      '<thead><tr><th>구분</th><th class="name-h">상품명</th><th class="num">수량</th><th class="num">가격</th><th class="num">금액</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>';
  }

  function parseSaleMemo(memo) {
    if (!memo) return { pay: '', text: '' };
    var pay = '';
    var text = String(memo).replace(/PAY=\(([^)]*)\)/g, function (m, p1) {
      pay = String(p1 || '').trim();
      return '';
    }).replace(/^\s+|\s+$/g, '');
    return { pay: pay, text: text };
  }

  function visitTotalHtml(v) {
    var amount = v.amount || 0;
    var total = v.total || 0;
    var discount = v.discount || 0;
    var unpaid = v.unpaid || 0;
    var itemsTotal = v.itemsTotal || 0;
    var pointsUsed = v.pointsUsed || 0;
    var hasItems = !!(v.items && v.items.length);
    if (!hasItems && !(amount > 0) && !(total > 0) && v.orphanType !== 'sale-only') return '';

    var primary;
    if (amount > 0) primary = amount;
    else if (itemsTotal > 0) primary = itemsTotal;
    else if (total > 0) primary = total;
    else primary = 0;

    var subs = [];
    if (discount > 0 && total > 0 && total !== amount) {
      subs.push('정가 ' + fmtWon(total) + ' · 할인 ' + fmtWon(discount));
    } else if (discount > 0 && total > amount && v.orphanType !== 'sale-only') {
      subs.push('할인 ' + fmtWon(discount));
    }
    if (v.orphanType !== 'sale-only' && itemsTotal > 0 && primary > 0 && Math.abs(itemsTotal - primary) >= 1) {
      subs.push('상품가격 합계 ' + fmtWon(itemsTotal));
    }
    if (v.orphanType === 'sale-only' && total > 0 && total !== itemsTotal) {
      subs.push('기록 금액 ' + fmtWon(total));
    }

    var pays = '';
    if (v.card > 0) pays += '<span class="pay-chip">카드 ' + fmtWon(v.card) + '</span>';
    if (v.cash > 0) pays += '<span class="pay-chip">현금 ' + fmtWon(v.cash) + '</span>';
    if (v.gift > 0) pays += '<span class="pay-chip">상품권 ' + fmtWon(v.gift) + '</span>';
    if (pointsUsed > 0) pays += '<span class="pay-chip">포인트 사용 ' + fmtWon(pointsUsed) + '</span>';
    if (unpaid > 0) pays += '<span class="pay-chip unpaid">미수 ' + fmtWon(unpaid) + '</span>';

    return '<div class="vc-total">' +
      '<div class="total-line"><span>방문 합계 금액</span><b>' + fmtWon(primary) + '</b></div>' +
      (subs.length ? '<div class="total-sub">' + esc(subs.join(' · ')) + '</div>' : '') +
      (pays ? '<div class="pay-line">' + pays + '</div>' : '') +
    '</div>';
  }

  function visitCardHtml(v, isLatest) {
    var dateStr;
    if (v.date) dateStr = fmtDate(v.date);
    else if (v.dExam) dateStr = fmtDate(v.dExam);
    else if (v.dSale) dateStr = fmtDate(v.dSale);
    else dateStr = '날짜 없음';

    var badges = '';
    if (v.kind) badges += '<span class="badge sale">' + esc(v.kind) + '</span>';
    if (v.orphanType === 'sale-only') badges += '<span class="badge amber">검사기록 없음</span>';
    if (hasVisitNo(v.v)) badges += '<span class="badge visitno">방문 #' + esc(v.v) + '</span>';
    if (v.orphanType === 'no-visit-no') badges += '<span class="badge amber">방문번호 없음</span>';
    if (v.unpaid > 0) badges += '<span class="badge warn">미수 ' + fmtWon(v.unpaid) + '</span>';

    var sm = parseSaleMemo(v.saleMemo || '');

    var subDates = '';
    if (v.dExam && v.dSale) {
      if (v.dExam !== v.dSale) subDates = '검사일 ' + fmtDate(v.dExam) + ' · 판매일 ' + fmtDate(v.dSale);
      else subDates = '검사·판매 ' + fmtDate(v.dSale);
    } else if (v.dExam) subDates = '검사일 ' + fmtDate(v.dExam);
    else if (v.dSale) subDates = '판매일 ' + fmtDate(v.dSale);
    if (sm.pay) subDates += (subDates ? ' · ' : '') + '결제 ' + sm.pay;

    var parts = '';
    var rxHtml = rxTableHtml(v.rx, RX_DISP);
    if (rxHtml) {
      parts += '<div class="section-block"><div class="section-title">👓 안경 도수</div>' + rxHtml + '</div>';
    }
    var lensHtml = rxTableHtml(v.lens, LENS_DISP);
    if (lensHtml) {
      parts += '<div class="section-block"><div class="section-title">👁️ 콘택트 렌즈 도수</div>' + lensHtml + '</div>';
    }
    if (v.items && v.items.length) {
      parts += '<div class="section-block"><div class="section-title">🛍️ 구입 물품 <span class="st-sub">' + fmtNum(v.items.length) + '건</span></div>' + itemsTableHtml(v.items) + '</div>';
    }

    var memos = '';
    if (v.rxMemo) memos += '<div class="vc-memo"><b>처방메모</b>' + esc(v.rxMemo) + '</div>';
    if (sm.text) memos += '<div class="vc-memo"><b>판매메모</b>' + esc(sm.text) + '</div>';
    if (memos) memos = '<div class="vc-memos">' + memos + '</div>';

    return '<article class="visit-card' + (isLatest ? ' is-latest' : '') + '">' +
      '<div class="vc-head">' +
        '<div class="vc-date">' + esc(dateStr) + '</div>' +
        '<div class="vc-badges">' + badges + '</div>' +
      '</div>' +
      (subDates ? '<div class="vc-subdates">' + esc(subDates) + '</div>' : '') +
      parts +
      visitTotalHtml(v) +
      memos +
    '</article>';
  }

  function renderDetail(c, visits) {
    var sorted = visits.slice().sort(sortVisits);
    var normal = [];
    var orphans = [];
    for (var i = 0; i < sorted.length; i++) {
      var v = sorted[i];
      if (hasVisitNo(v.v) && !v.orphanType) normal.push(v);
      else orphans.push(v);
    }

    var html = '';
    html += '<div class="detail-toolbar"><button type="button" class="back-btn" id="btnBack">← 목록으로</button></div>';
    html += detailInfoHtml(c);
    html += '<div class="timeline-head"><h3>🗂️ 방문 이력</h3><span class="tl-count">최신순 · ' + fmtNum(normal.length) + '건</span></div>';
    if (!normal.length) {
      html += '<div class="card"><span class="muted-val">방문 기록이 없습니다.</span></div>';
    } else {
      for (var j = 0; j < normal.length; j++) html += visitCardHtml(normal[j], j === 0);
    }
    if (orphans.length) {
      html += '<div class="orphan-section">' +
        '<div class="orphan-head">⚠️ 방문번호가 없거나 연결되지 않은 기록 · ' + fmtNum(orphans.length) + '건</div>';
      for (var k = 0; k < orphans.length; k++) html += visitCardHtml(orphans[k], false);
      html += '</div>';
    }
    els.detailContent.innerHTML = html;
  }

  document.addEventListener('DOMContentLoaded', init);
})();
