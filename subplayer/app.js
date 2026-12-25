/* 자막 플레이어 (SubPlayer) — 유튜브·동영상 + 자막 통합 플레이어 */
(function () {
  'use strict';

  var SP = window.SubParser;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };

  /* ---------- DOM ---------- */
  var layout = $('.layout');
  var stage = $('#stage');
  var videoArea = $('#videoArea');
  var ytHost = $('#ytHost');
  var ytPlayerEl = $('#ytPlayer');
  var localVideo = $('#localVideo');
  var tapLayer = $('#tapLayer');
  var placeholder = $('#placeholder');
  var phH2 = $('h2', placeholder), phP = $('p', placeholder), phSub = $('.ph-sub', placeholder);
  var phDefault = { h2: phH2.textContent, p: phP.textContent, sub: phSub.textContent };
  var errorBox = $('#errorBox'), errorMsg = $('#errorMsg'), errorLink = $('#errorLink');
  var subtitleBox = $('#subtitleBox');
  var toastEl = $('#toast');
  var fsQuick = $('#fsQuick');
  var controls = $('#controls');
  var seekBar = $('#seekBar');
  var playBtn = $('#playBtn'), playIcon = $('#playIcon');
  var backBtn = $('#backBtn'), fwdBtn = $('#fwdBtn');
  var timeLabel = $('#timeLabel');
  var speedSel = $('#speedSel');
  var muteBtn = $('#muteBtn'), muteIcon = $('#muteIcon');
  var fsBtn = $('#fsBtn'), fsIcon = $('#fsIcon'), fsLabel = $('#fsLabel');
  var mirrorBtn = $('#mirrorBtn');
  var mirrorModal = $('#mirrorModal'), mirrorClose = $('#mirrorClose');
  var mirrorFsBtn = $('#mirrorFsBtn'), mirrorCapStatus = $('#mirrorCapStatus');
  var mirrorPresentBtn = $('#mirrorPresentBtn'), presentStatus = $('#presentStatus');
  var remoteRow = $('#remoteRow'), mirrorRemoteBtn = $('#mirrorRemoteBtn'), presentMsg = $('#presentMsg');
  var deviceTabs = $('#deviceTabs'), guideMain = $('#guideMain'), guideAlt = $('#guideAlt');
  var copyUrlBtn = $('#copyUrlBtn'), copyShareBtn = $('#copyShareBtn'), shareUrlText = $('#shareUrlText');
  var mirrorQuick = $('#mirrorQuick'), mqExit = $('#mqExit'), mqSyncVal = $('#mqSyncVal');
  var sizePresets = $('#sizePresets'), sizeRange = $('#sizeRange'), sizeVal = $('#sizeVal');
  var ratioPresets = $('#ratioPresets'), ratioVal = $('#ratioVal');
  var freeRow = $('#freeRow'), freeHRange = $('#freeHRange'), freeHVal = $('#freeHVal');
  var nocookieToggle = $('#nocookieToggle');

  var ytForm = $('#ytForm'), ytUrl = $('#ytUrl');
  var ytSearchForm = $('#ytSearchForm'), ytSearchQ = $('#ytSearchQ'), ytSearchBtn = $('#ytSearchBtn');
  var ytSearchStatus = $('#ytSearchStatus'), ytSearchOut = $('#ytSearchOut'), ytSearchResults = $('#ytSearchResults');
  var qualitySel = $('#qualitySel'), qualityNow = $('#qualityNow');
  var videoFile = $('#videoFile'), videoName = $('#videoName');
  var recentList = $('#recentList'), recentClear = $('#recentClear');
  var subDrop = $('#subDrop'), subFile = $('#subFile'), subName = $('#subName'), subToggle = $('#subToggle');
  var syncVal = $('#syncVal'), syncReset = $('#syncReset');
  var fontSize = $('#fontSize'), fontSizeVal = $('#fontSizeVal');
  var colorRow = $('#colorRow');
  var bgOpacity = $('#bgOpacity'), bgOpacityVal = $('#bgOpacityVal');
  var bottomPos = $('#bottomPos'), bottomPosVal = $('#bottomPosVal');
  var cueToggle = $('#cueToggle'), cueCount = $('#cueCount'), cueBody = $('#cueBody');
  var cueSearch = $('#cueSearch'), cueList = $('#cueList');

  /* ---------- 설정 · 상태 ---------- */
  var SETTINGS_KEY = 'subplayer.settings.v1';
  var RECENT_KEY = 'subplayer.recent.v1';
  var DEFAULTS = { fontSize: 32, color: '#ffffff', bgOpacity: 60, bottom: 8, size: 100, ratio: '16:9', freeH: 45, nocookie: true, quality: '144' };
  var COLORS = ['#ffffff', '#ffe14d', '#8dff6a', '#6fd3ff', '#ff8fc7'];
  var RATIOS = ['16:9', '4:3', '21:9', 'free'];
  var RATIO_NUM = { '16:9': 16 / 9, '4:3': 4 / 3, '21:9': 21 / 9, 'free': 99 };
  // 유튜브 화질: 144p 기본(성탁님 평소 취향) — 필요할 때 고화질로 바꿈
  var QUALITY_KEYS = ['auto', '144', '240', '360', '480', '720', '1080'];
  var QUALITY_MAP = { auto: 'default', '144': 'tiny', '240': 'small', '360': 'medium', '480': 'large', '720': 'hd720', '1080': 'hd1080' };
  var QUALITY_LABELS = {
    default: '자동', tiny: '144p', '144p': '144p', small: '240p', '240p': '240p',
    medium: '360p', '360p': '360p', large: '480p', '480p': '480p',
    hd720: '720p', '720p': '720p', hd1080: '1080p', '1080p': '1080p', highres: '1080p+'
  };
  // 2026-12-25 실측 확인한 CORS 열린 공개 검색 엔드포인트 (Piped 2 → Invidious 1 순서로 폴백)
  var YT_SEARCH_SOURCES = [
    { type: 'piped', base: 'https://api.piped.private.coffee' },
    { type: 'piped', base: 'https://pipedapi.ducks.party' },
    { type: 'invidious', base: 'https://invidious.f5.si' }
  ];

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function loadSettings() {
    var raw = lsGet(SETTINGS_KEY);
    var s = {};
    try { s = JSON.parse(raw || '{}') || {}; } catch (e) { s = {}; }
    // 저장한 적 없고 좁은 화면(폰 접은 화면 등)이면 글자 크기 기본값을 조금 작게
    var defSize = (raw == null && window.innerWidth < 560) ? 24 : DEFAULTS.fontSize;
    var out = {
      fontSize: clampNum(s.fontSize, 18, 60, defSize),
      color: COLORS.indexOf(String(s.color || '').toLowerCase()) >= 0 ? String(s.color).toLowerCase() : DEFAULTS.color,
      bgOpacity: clampNum(s.bgOpacity, 0, 100, DEFAULTS.bgOpacity),
      bottom: clampNum(s.bottom, 2, 30, DEFAULTS.bottom),
      size: s.size === 'fit' ? 'fit' : clampNum(s.size, 40, 100, DEFAULTS.size),
      ratio: RATIOS.indexOf(String(s.ratio || '')) >= 0 ? String(s.ratio) : DEFAULTS.ratio,
      freeH: clampNum(s.freeH, 20, 80, DEFAULTS.freeH),
      nocookie: s.nocookie !== false,
      quality: QUALITY_KEYS.indexOf(String(s.quality || '')) >= 0 ? String(s.quality) : DEFAULTS.quality
    };
    return out;
  }
  function clampNum(v, lo, hi, def) {
    v = Number(v);
    if (!isFinite(v)) return def;
    return Math.min(hi, Math.max(lo, Math.round(v)));
  }
  function saveSettings() {
    lsSet(SETTINGS_KEY, JSON.stringify(state.settings));
  }

  var state = {
    mode: null,            // 'yt' | 'file' | null
    ytId: null,
    ytPlayer: null,
    ytReady: false,
    ytApiPromise: null,
    ytPendingId: null,
    ytPendingStart: 0,
    ytGen: 0,
    ytQuality: null,
    searchItems: [],
    ytError: null,
    objectUrl: null,
    fileName: '',
    cues: [],
    subName: '',
    format: '',
    syncOffset: 0,
    showSubs: true,
    curIdx: -2,
    curTime: 0,
    duration: 0,
    playing: false,
    muted: false,
    ended: false,
    draggingSeek: false,
    ctrlHover: false,
    fallbackFs: false,
    // v1.3 미러링 · TV
    mirror: false,           // 미러링용 전체화면 중인지
    mirrorOpen: false,       // TV · 미러링 패널이 열려 있는지
    wakeLock: null,          // Screen Wake Lock 객체
    wakeWanted: false,
    wakeState: 'idle',       // idle | active | denied | unsupported
    device: null,            // 안내 탭(자동 감지): android | pc | ios
    pendingSync: null,       // ?sync= 로 진입한 값 — 자막을 불러올 때 한 번 반영
    shareUrl: '',
    settings: loadSettings()
  };
  window.__sub = state;

  /* ---------- 화면 크기 · 비율 ---------- */
  function baseColWidth() {
    var vw = document.documentElement.clientWidth || window.innerWidth;
    if (vw <= 560) return Math.max(200, vw - 20);
    if (vw <= 960) return Math.max(300, vw - 32);
    var lw = Math.min(1280, vw) - 32;
    return Math.max(400, lw - 392 - 18);
  }

  var _subScaleRaf = 0;
  function scheduleSubScale() {
    if (typeof requestAnimationFrame !== 'function') { updateSubScale(); return; }
    if (_subScaleRaf) return;
    _subScaleRaf = requestAnimationFrame(function () { _subScaleRaf = 0; updateSubScale(); });
  }
  // 자막 크기를 플레이어 실제 폭에 비례하게 맞춤(칸 전체 폭 = 1.0 기준)
  function updateSubScale() {
    var w;
    if (inFs()) w = state.mirror ? (videoArea.clientWidth || stage.clientWidth || window.innerWidth) : (stage.clientWidth || window.innerWidth);
    else w = videoArea.clientWidth || stage.clientWidth;
    var base = baseColWidth();
    var sc = base > 0 ? w / base : 1;
    sc = Math.max(0.35, Math.min(2.4, sc));
    stage.style.setProperty('--sub-scale', sc.toFixed(3));
  }

  function updateViewUI() {
    var s = state.settings;
    var fit = s.size === 'fit';
    Array.prototype.forEach.call(sizePresets.querySelectorAll('.seg-btn'), function (b) {
      var on = fit ? b.dataset.size === 'fit' : String(s.size) === b.dataset.size;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    sizeRange.value = fit ? '100' : String(s.size);
    sizeVal.textContent = fit ? '전체 폭' : s.size + '%';
    Array.prototype.forEach.call(ratioPresets.querySelectorAll('.seg-btn'), function (b) {
      var on = b.dataset.ratio === s.ratio;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    ratioVal.textContent = s.ratio === 'free' ? '높이 자유' : '';
    freeRow.hidden = s.ratio !== 'free';
    freeHRange.value = String(s.freeH);
    freeHVal.textContent = s.freeH + '%';
    if (nocookieToggle) nocookieToggle.checked = !!s.nocookie;
  }

  function applyViewSettings() {
    var s = state.settings;
    var fit = s.size === 'fit';
    layout.classList.toggle('size-wide', fit);
    stage.classList.toggle('ratio-free', s.ratio === 'free');
    if (fit) stage.style.removeProperty('--size-pct');
    else stage.style.setProperty('--size-pct', s.size + '%');
    var parts = s.ratio === 'free' ? ['16', '9'] : s.ratio.split(':');
    stage.style.setProperty('--ar-w', parts[0]);
    stage.style.setProperty('--ar-h', parts[1]);
    stage.style.setProperty('--ar-num', String(RATIO_NUM[s.ratio] || 16 / 9));
    stage.style.setProperty('--free-h', String(s.freeH));
    updateViewUI();
    scheduleSubScale();
  }

  /* ---------- 공용 UI ---------- */
  var toastTimer = 0;
  function toast(msg, ms) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, ms || 1800);
  }

  function showPlaceholder(kind) {
    if (kind === 'hide') { placeholder.hidden = true; return; }
    placeholder.hidden = false;
    if (kind === 'loading') {
      phH2.textContent = '영상 불러오는 중…';
      phP.textContent = '잠시만 기다려 주세요.';
      phSub.textContent = '';
    } else {
      phH2.textContent = phDefault.h2;
      phP.textContent = phDefault.p;
      phSub.textContent = phDefault.sub;
    }
  }

  function showError(msg, watchUrl) {
    errorMsg.textContent = msg;
    if (watchUrl) { errorLink.href = watchUrl; errorLink.hidden = false; }
    else errorLink.hidden = true;
    errorBox.hidden = false;
    showPlaceholder('hide');
    fsQuick.hidden = true;
  }
  function hideError() { errorBox.hidden = true; }

  var _lastPlayIcon = '', _lastMuteIcon = '', _lastTimeText = '', _lastSeekVal = '';
  function updatePlayButton() {
    var icon = state.ended ? '#i-replay' : (state.playing ? '#i-pause' : '#i-play');
    if (icon === _lastPlayIcon) return;
    _lastPlayIcon = icon;
    playIcon.setAttribute('href', icon);
    playBtn.setAttribute('aria-label', state.ended ? '다시 재생' : (state.playing ? '일시정지' : '재생'));
  }
  function updateMuteIcon() {
    var icon = state.muted ? '#i-mute' : '#i-volume';
    if (icon === _lastMuteIcon) return;
    _lastMuteIcon = icon;
    muteIcon.setAttribute('href', icon);
    muteBtn.setAttribute('aria-label', state.muted ? '소리 켜기' : '소리 끄기');
  }

  /* ---------- 자막 표시 ---------- */
  function renderSubtitle(idx) {
    if (idx < 0 || !state.showSubs || !state.cues[idx]) {
      subtitleBox.hidden = true;
      subtitleBox.replaceChildren();
      return;
    }
    var cue = state.cues[idx];
    subtitleBox.replaceChildren();
    cue.text.split('\n').forEach(function (line) {
      var d = document.createElement('div');
      d.className = 'sub-line';
      d.textContent = line;
      subtitleBox.appendChild(d);
    });
    subtitleBox.hidden = false;
  }

  function highlightCue(idx, scroll) {
    var prev = cueList.querySelector('.cue-item.on');
    if (prev) prev.classList.remove('on');
    if (idx < 0) return;
    var el = cueList.querySelector('.cue-item[data-idx="' + idx + '"]');
    if (!el) return;
    el.classList.add('on');
    if (scroll !== false && el.offsetParent !== null) {
      try { el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { el.scrollIntoView(false); }
    }
  }

  function renderCueList() {
    var q = cueSearch.value.trim().toLowerCase();
    var total = state.cues.length;
    cueList.replaceChildren();
    if (!total) {
      cueCount.textContent = '0';
      var p0 = document.createElement('p');
      p0.className = 'cue-empty';
      p0.textContent = '자막 파일을 불러오면 대사가 여기에 나와요.';
      cueList.appendChild(p0);
      return;
    }
    var indices = [];
    for (var i = 0; i < total; i++) {
      if (!q || state.cues[i].text.toLowerCase().indexOf(q) >= 0) indices.push(i);
    }
    cueCount.textContent = q ? (indices.length + ' / ' + total) : String(total);
    if (!indices.length) {
      var p1 = document.createElement('p');
      p1.className = 'cue-empty';
      p1.textContent = '검색 결과가 없어요.';
      cueList.appendChild(p1);
      return;
    }
    var LIMIT = 800;
    var frag = document.createDocumentFragment();
    indices.slice(0, LIMIT).forEach(function (idx) {
      var c = state.cues[idx];
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'cue-item' + (idx === state.curIdx ? ' on' : '');
      b.dataset.idx = String(idx);
      b.title = '눌러서 이 대사 시간으로 이동';
      var tm = document.createElement('span');
      tm.className = 'cue-time';
      tm.textContent = SP.formatTime(c.start);
      var tx = document.createElement('span');
      tx.className = 'cue-text';
      tx.textContent = c.text;
      b.appendChild(tm);
      b.appendChild(tx);
      frag.appendChild(b);
    });
    cueList.appendChild(frag);
    if (indices.length > LIMIT) {
      var p2 = document.createElement('p');
      p2.className = 'cue-empty';
      p2.textContent = '대사가 많아 앞 ' + LIMIT + '개만 보여요. 검색어로 좁혀 보세요.';
      cueList.appendChild(p2);
    }
    highlightCue(state.curIdx, false);
  }

  function setSubInfo() {
    if (state.subName && state.cues.length) {
      subName.textContent = state.subName + ' · ' + state.cues.length + '개 대사 (' + state.format.toUpperCase() + ')';
      subName.classList.add('has');
      subName.title = state.subName;
    } else {
      subName.textContent = '자막 없음';
      subName.classList.remove('has');
      subName.title = '';
    }
  }

  /* ---------- 싱크 ---------- */
  function formatOffset(v) {
    if (!v) return '0.0초';
    return (v > 0 ? '+' : '-') + Math.abs(v).toFixed(1) + '초';
  }
  function updateSyncUI() {
    var v = state.syncOffset;
    syncVal.textContent = formatOffset(v);
    syncVal.classList.toggle('plus', v > 0);
    syncVal.classList.toggle('minus', v < 0);
    if (mqSyncVal) mqSyncVal.textContent = formatOffset(v);
  }
  function adjustSync(delta) {
    var v = Math.round((state.syncOffset + delta) * 10) / 10;
    if (v > 60) v = 60;
    if (v < -60) v = -60;
    if (Math.abs(v) < 0.001) v = 0;
    state.syncOffset = v;
    updateSyncUI();
    state.curIdx = -2;
    readTime();
    updateTick();
    toast('싱크 보정 ' + formatOffset(v));
    kickFsControls();
  }

  /* ---------- 재생 시각 · 진행 ---------- */
  function readTime() {
    if (state.mode === 'yt') {
      if (state.ytPlayer && state.ytReady) {
        try {
          state.curTime = state.ytPlayer.getCurrentTime() || 0;
          var d = state.ytPlayer.getDuration();
          if (d && isFinite(d)) state.duration = d;
          var st = state.ytPlayer.getPlayerState();
          state.playing = st === 1;
          if (state.ytPlayer.isMuted) state.muted = !!state.ytPlayer.isMuted();
        } catch (e) {}
      }
    } else if (state.mode === 'file') {
      state.curTime = localVideo.currentTime || 0;
      state.duration = (localVideo.duration && isFinite(localVideo.duration)) ? localVideo.duration : 0;
      state.playing = !localVideo.paused && !localVideo.ended;
    }
  }

  function updateTick() {
    // 자막
    var t = state.curTime - state.syncOffset;
    var idx = -1;
    if (state.showSubs && state.cues.length) idx = SP.findCueIndex(state.cues, t);
    if (idx !== state.curIdx) {
      state.curIdx = idx;
      renderSubtitle(idx);
      highlightCue(idx, true);
    }

    // 시간 · 재생바
    var dur = state.duration || 0;
    if (!state.draggingSeek) {
      var pct = dur > 0 ? Math.max(0, Math.min(100, (state.curTime / dur) * 100)) : 0;
      var val = String(Math.round(pct * 10));
      if (val !== _lastSeekVal) {
        _lastSeekVal = val;
        seekBar.value = val;
        seekBar.style.setProperty('--seek', pct.toFixed(2) + '%');
      }
    }
    var tText = SP.formatTime(state.curTime) + ' / ' + SP.formatTime(dur);
    if (tText !== _lastTimeText) { _lastTimeText = tText; timeLabel.textContent = tText; }
    updatePlayButton();
    updateMuteIcon();
  }

  function tick() {
    if (!state.mode) return;
    readTime();
    updateTick();
  }

  /* ---------- 재생 제어 ---------- */
  function seekTo(sec) {
    if (!state.mode) return;
    sec = Number(sec);
    if (!isFinite(sec)) return;
    var dur = state.duration || 0;
    if (sec < 0) sec = 0;
    if (dur > 0 && sec > dur) sec = Math.max(0, dur - 0.05);
    if (state.mode === 'yt') {
      if (state.ytPlayer && state.ytReady) { try { state.ytPlayer.seekTo(sec, true); } catch (e) {} }
    } else if (state.mode === 'file') {
      try { localVideo.currentTime = sec; } catch (e) {}
    }
    state.curTime = sec;
    state.ended = false;
    updateTick();
    kickFsControls();
  }
  function seekBy(delta) {
    if (!state.mode) { toast('먼저 영상을 불러와 주세요'); return; }
    readTime();
    seekTo(state.curTime + delta);
    toast(delta > 0 ? ('+' + delta + '초') : (delta + '초'), 900);
  }

  function togglePlay() {
    if (!state.mode) { toast('먼저 영상을 불러와 주세요'); return; }
    if (state.mode === 'yt') {
      if (!state.ytPlayer || !state.ytReady) { toast('영상을 준비하고 있어요'); return; }
      var st = -1;
      try { st = state.ytPlayer.getPlayerState(); } catch (e) {}
      if (st === 1) {
        try { state.ytPlayer.pauseVideo(); } catch (e) {}
        state.playing = false;
      } else {
        if (state.ended || (state.duration && state.curTime >= state.duration - 0.3)) {
          try { state.ytPlayer.seekTo(0, true); } catch (e) {}
          state.curTime = 0;
          state.curIdx = -2;
        }
        try { state.ytPlayer.playVideo(); } catch (e) {}
        state.ended = false;
        state.playing = true;
      }
    } else if (state.mode === 'file') {
      if (localVideo.ended || (state.duration && state.curTime >= state.duration - 0.15)) {
        try { localVideo.currentTime = 0; } catch (e) {}
        state.curTime = 0;
        state.curIdx = -2;
      }
      if (localVideo.paused || localVideo.ended) {
        var pr = localVideo.play();
        if (pr && pr.catch) pr.catch(function () {});
        state.ended = false;
      } else {
        localVideo.pause();
      }
    }
    updatePlayButton();
    kickFsControls();
  }

  function toggleMute() {
    if (!state.mode) return;
    if (state.mode === 'yt') {
      if (!state.ytPlayer || !state.ytReady) return;
      try {
        if (state.ytPlayer.isMuted()) { state.ytPlayer.unMute(); state.muted = false; }
        else { state.ytPlayer.mute(); state.muted = true; }
      } catch (e) {}
    } else if (state.mode === 'file') {
      localVideo.muted = !localVideo.muted;
      state.muted = localVideo.muted;
    }
    updateMuteIcon();
    kickFsControls();
  }

  function applySpeed() {
    var r = parseFloat(speedSel.value) || 1;
    if (state.mode === 'yt' && state.ytPlayer && state.ytReady) {
      try { state.ytPlayer.setPlaybackRate(r); } catch (e) {}
    } else if (state.mode === 'file') {
      try { localVideo.playbackRate = r; } catch (e) {}
    }
  }

  /* ---------- 유튜브 화질 ---------- */
  function qualityLabel(code) {
    if (!code) return '';
    var key = String(code).toLowerCase();
    return QUALITY_LABELS[key] || key;
  }
  function setQualityNow(code, fallbackText) {
    if (code && String(code).toLowerCase() === 'unknown') code = null;
    state.ytQuality = code || null;
    if (!code) { qualityNow.textContent = fallbackText || '현재: -'; return; }
    qualityNow.textContent = '현재: ' + qualityLabel(code);
  }
  function applyQuality() {
    if (state.mode !== 'yt' || !state.ytPlayer || !state.ytReady) return;
    var q = QUALITY_MAP[state.settings.quality] || 'default';
    try {
      if (typeof state.ytPlayer.setPlaybackQuality === 'function') state.ytPlayer.setPlaybackQuality(q);
    } catch (e) {}
  }
  function refreshQualityNow() {
    if (state.mode !== 'yt' || !state.ytPlayer || !state.ytReady) return;
    try {
      if (typeof state.ytPlayer.getPlaybackQuality === 'function') {
        var q = state.ytPlayer.getPlaybackQuality();
        if (q) setQualityNow(q);
      }
    } catch (e) {}
  }
  function qualityLoadSettings(id, start) {
    var o = { videoId: id, suggestedQuality: QUALITY_MAP[state.settings.quality] || 'default' };
    if (start && start > 0.5) o.startSeconds = start;
    return o;
  }
  function applyQualityUI() {
    qualitySel.value = state.settings.quality;
  }

  /* ---------- 유튜브 ---------- */
  function loadYouTubeApi() {
    if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
    if (state.ytApiPromise) return state.ytApiPromise;
    state.ytApiPromise = new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true; state.ytApiPromise = null;
        reject(new Error('YouTube API 시간 초과'));
      }, 15000);
      var prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () {
        try { if (typeof prev === 'function') prev(); } catch (e) {}
        if (settled) return;
        settled = true; clearTimeout(timer);
        resolve(window.YT);
      };
      var s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = function () {
        if (settled) return;
        settled = true; clearTimeout(timer); state.ytApiPromise = null;
        reject(new Error('YouTube API 로드 실패'));
      };
      document.head.appendChild(s);
    });
    return state.ytApiPromise;
  }

  function ensureYtPlayer() {
    if (state.ytPlayer) {
      if (state.ytReady) return Promise.resolve(state.ytPlayer);
      return new Promise(function (resolve) { state._ytReadyResolve = resolve; });
    }
    var gen = state.ytGen;
    return loadYouTubeApi().then(function (YT) {
      if (gen !== state.ytGen) return Promise.reject(new Error('플레이어 재설정'));
      return new Promise(function (resolve, reject) {
        var settled = false;
        var timer = setTimeout(function () {
          if (settled) return;
          settled = true;
          reject(new Error('플레이어 준비 시간 초과'));
        }, 12000);
        state._ytReadyResolve = function () {
          if (settled) return;
          settled = true; clearTimeout(timer);
          resolve(state.ytPlayer);
        };
        var p = new YT.Player(ytPlayerEl, {
          width: '100%',
          height: '100%',
          // 기본은 youtube-nocookie.com(추적 적은 임베드). 재생이 막히는 영상은 설정에서 끌 수 있음
          host: state.settings.nocookie ? 'https://www.youtube-nocookie.com' : 'https://www.youtube.com',
          playerVars: {
            autoplay: 0,
            controls: 0,
            fs: 0,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            disablekb: 1,
            iv_load_policy: 3,
            enablejsapi: 1,
            origin: window.location.origin
          },
          events: {
            onReady: function () {
              state.ytPlayer = p;
              state.ytReady = true;
              if (state.ytPendingId) {
                var id = state.ytPendingId;
                var st = state.ytPendingStart || 0;
                state.ytPendingId = null;
                state.ytPendingStart = 0;
                try {
                  p.loadVideoById(qualityLoadSettings(id, st));
                  applySpeed();
                  applyQuality();
                  setTimeout(refreshQualityNow, 600);
                } catch (e) {}
              }
              if (state._ytReadyResolve) { state._ytReadyResolve(); state._ytReadyResolve = null; }
            },
            onStateChange: function (e) {
              var st = e.data;
              state.playing = st === 1;
              if (st === 0) { state.ended = true; state.playing = false; toast('영상이 끝났어요'); }
              else if (st === 2) { state.ended = false; }
              if (st === 1) {
                // 재생 상태로 바뀔 때 선택 화질을 다시 한 번 제안 (유튜브가 무시할 수 있음)
                applyQuality();
                setTimeout(refreshQualityNow, 500);
              }
              if (state.mode === 'yt' && state.ytId && !state.ytError && placeholder.hidden === false) {
                showPlaceholder('hide');
              }
              updatePlayButton();
            },
            onPlaybackQualityChange: function (e) {
              setQualityNow(e && e.data);
            },
            onError: function (e) { onYtError(e.data); }
          }
        });
        state.ytPlayer = p;
      });
    });
  }

  function resetYtPlayer() {
    state.ytGen++;
    try { if (state.ytPlayer && typeof state.ytPlayer.destroy === 'function') state.ytPlayer.destroy(); } catch (e) {}
    state.ytPlayer = null;
    state.ytReady = false;
    state._ytReadyResolve = null;
    state.ytPendingId = null;
    state.ytPendingStart = 0;
    try { ytHost.innerHTML = '<div id="ytPlayer"></div>'; } catch (e) {}
    ytPlayerEl = $('#ytPlayer');
  }

  function onYtError(code) {
    state.ytError = code;
    state.playing = false;
    state.ended = false;
    var msg;
    if (code === 2) msg = '유튜브 주소가 올바르지 않아요.';
    else if (code === 5) msg = '이 브라우저에서 영상을 재생하지 못했어요.';
    else if (code === 100) msg = '영상을 찾을 수 없어요. 삭제되었거나 비공개 영상이에요.';
    else if (code === 101 || code === 150) msg = '이 영상은 다른 사이트에서 재생할 수 없게 막혀 있어요.' + (state.settings.nocookie ? " '추적 적은 임베드'를 끄고 다시 시도해 보세요." : '');
    else msg = '유튜브 영상을 재생하지 못했어요. (' + code + ')';
    setQualityNow(null, '현재: -');
    var url = state.ytId ? ('https://www.youtube.com/watch?v=' + state.ytId) : '';
    showError(msg, url);
    if (window.console && console.warn) console.warn('[SubPlayer] YouTube error', code);
  }

  function stopLocal() {
    try { localVideo.pause(); } catch (e) {}
    localVideo.hidden = true;
    tapLayer.hidden = true;
  }

  function loadYouTube(id, opts) {
    opts = opts || {};
    id = SP.parseYouTubeId(id);
    if (!id) { toast('유튜브 주소나 영상 ID를 확인해 주세요'); return; }
    stopLocal();
    hideError();
    state.mode = 'yt';
    state.ytId = id;
    state.ytError = null;
    state.ended = false;
    state.playing = false;
    state.curTime = opts.startAt || 0;
    state.duration = 0;
    state.curIdx = -2;
    state.ytPendingStart = opts.startAt || 0;
    ytHost.hidden = false;
    showPlaceholder('loading');
    fsQuick.hidden = false;
    if (!opts.skipRecent) {
      addRecent(id, opts.title || '');
      fetchYtTitle(id);
    }
    setQualityNow(null, '현재: 확인 중…');
    updateTick();

    var gen = state.ytGen;
    ensureYtPlayer().then(function (p) {
      if (gen !== state.ytGen) return;
      if (state.mode !== 'yt' || state.ytId !== id) return;
      try {
        if (state.ytReady && p.loadVideoById) {
          p.loadVideoById(qualityLoadSettings(id, opts.startAt));
          state.ytPendingStart = 0;
          applySpeed();
          applyQuality();
          setTimeout(function () { if (state.mode === 'yt' && state.ytId === id) refreshQualityNow(); }, 700);
          setTimeout(function () { if (state.mode === 'yt' && state.ytId === id) refreshQualityNow(); }, 1800);
        } else {
          state.ytPendingId = id;
        }
      } catch (e) {
        showError('유튜브 영상을 불러오지 못했어요.', 'https://www.youtube.com/watch?v=' + id);
      }
    }).catch(function (err) {
      if (gen !== state.ytGen) return;
      if (window.console && console.warn) console.warn('[SubPlayer]', err && err.message);
      if (state.mode !== 'yt' || state.ytId !== id) return;
      showError('유튜브 플레이어를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.', 'https://www.youtube.com/watch?v=' + id);
    });
  }

  function fetchYtTitle(id) {
    var url = 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id);
    fetch(url).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (j && j.title) updateRecentTitle(id, j.title);
    }).catch(function () {});
  }

  /* ---------- 로컬 동영상 ---------- */
  function stopYouTube() {
    if (state.ytPlayer && state.ytReady) {
      try { state.ytPlayer.pauseVideo(); } catch (e) {}
    }
    state.ytId = null;
    ytHost.hidden = true;
  }

  function loadLocalFile(file) {
    if (!file) return;
    stopYouTube();
    hideError();
    state.mode = 'file';
    state.ytError = null;
    state.ended = false;
    state.playing = false;
    state.curTime = 0;
    state.duration = 0;
    state.curIdx = -2;
    state.fileName = file.name;
    setQualityNow(null, '현재: -');
    if (state.objectUrl) { try { URL.revokeObjectURL(state.objectUrl); } catch (e) {} }
    state.objectUrl = URL.createObjectURL(file);
    localVideo.src = state.objectUrl;
    localVideo.hidden = false;
    tapLayer.hidden = false;
    showPlaceholder('hide');
    fsQuick.hidden = false;
    videoName.textContent = file.name;
    videoName.title = file.name;
    try { localVideo.load(); } catch (e) {}
    try { localVideo.playbackRate = parseFloat(speedSel.value) || 1; } catch (e) {}
    var pr = localVideo.play();
    if (pr && pr.catch) pr.catch(function () {});
    toast('동영상: ' + file.name);
    updateTick();
  }

  localVideo.addEventListener('loadedmetadata', function () {
    if (state.mode === 'file') {
      state.duration = (localVideo.duration && isFinite(localVideo.duration)) ? localVideo.duration : 0;
      updateTick();
    }
  });
  localVideo.addEventListener('play', function () { if (state.mode === 'file') { state.playing = true; state.ended = false; updatePlayButton(); } });
  localVideo.addEventListener('pause', function () { if (state.mode === 'file') { state.playing = false; updatePlayButton(); } });
  localVideo.addEventListener('ended', function () { if (state.mode === 'file') { state.playing = false; state.ended = true; updatePlayButton(); toast('영상이 끝났어요'); } });
  localVideo.addEventListener('error', function () {
    if (state.mode !== 'file') return;
    showError('이 동영상 형식은 브라우저에서 재생할 수 없어요. mp4(또는 webm) 파일로 바꿔 보세요.', '');
  });

  /* ---------- 최근 본 유튜브 ---------- */
  function readRecent() {
    var arr = [];
    try { arr = JSON.parse(lsGet(RECENT_KEY) || '[]'); } catch (e) { arr = []; }
    if (!Array.isArray(arr)) return [];
    return arr.filter(function (x) { return x && typeof x.id === 'string' && SP.parseYouTubeId(x.id) === x.id; }).slice(0, 10);
  }
  function writeRecent(arr) {
    lsSet(RECENT_KEY, JSON.stringify(arr.slice(0, 10)));
  }
  function addRecent(id, title) {
    var arr = readRecent().filter(function (x) { return x.id !== id; });
    arr.unshift({ id: id, title: title || '', at: Date.now() });
    writeRecent(arr);
    renderRecent();
  }
  function updateRecentTitle(id, title) {
    var arr = readRecent();
    var hit = false;
    arr.forEach(function (x) { if (x.id === id && x.title !== title) { x.title = title; hit = true; } });
    if (hit) { writeRecent(arr); renderRecent(); }
  }
  function renderRecent() {
    var arr = readRecent();
    recentList.replaceChildren();
    recentClear.hidden = !arr.length;
    if (!arr.length) {
      var p = document.createElement('p');
      p.className = 'recent-empty';
      p.textContent = '최근 본 유튜브 영상이 없어요.';
      recentList.appendChild(p);
      return;
    }
    arr.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'recent-item';
      var main = document.createElement('button');
      main.type = 'button';
      main.className = 'recent-main';
      main.dataset.id = item.id;
      var img = document.createElement('img');
      img.className = 'recent-thumb';
      img.alt = '';
      img.loading = 'lazy';
      img.src = 'https://i.ytimg.com/vi/' + item.id + '/mqdefault.jpg';
      img.addEventListener('error', function () { img.style.visibility = 'hidden'; });
      var title = document.createElement('span');
      title.className = 'recent-title';
      title.textContent = item.title || item.id;
      main.appendChild(img);
      main.appendChild(title);
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'recent-del';
      del.dataset.del = item.id;
      del.setAttribute('aria-label', '기록에서 지우기');
      del.innerHTML = '<svg class="ic"><use href="#i-x"/></svg>';
      row.appendChild(main);
      row.appendChild(del);
      recentList.appendChild(row);
    });
  }

  recentList.addEventListener('click', function (e) {
    var del = e.target.closest ? e.target.closest('.recent-del') : null;
    if (del) {
      var id = del.dataset.del;
      writeRecent(readRecent().filter(function (x) { return x.id !== id; }));
      renderRecent();
      toast('최근 기록에서 지웠어요', 1200);
      return;
    }
    var main = e.target.closest ? e.target.closest('.recent-main') : null;
    if (main) loadYouTube(main.dataset.id);
  });
  recentClear.addEventListener('click', function () {
    writeRecent([]);
    renderRecent();
    toast('최근 기록을 지웠어요', 1200);
  });

  /* ---------- 유튜브 검색 ---------- */
  function fetchJsonTimeout(url, ms) {
    var ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = setTimeout(function () { try { if (ctrl) ctrl.abort(); } catch (e) {} }, ms);
    var opts = { cache: 'no-store' };
    if (ctrl) opts.signal = ctrl.signal;
    return fetch(url, opts).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (d) { clearTimeout(timer); return d; }, function (err) { clearTimeout(timer); throw err; });
  }
  function parsePipedSearch(d) {
    var items = (d && Array.isArray(d.items)) ? d.items : [];
    var out = [];
    items.forEach(function (it) {
      if (!it || it.type !== 'stream' || typeof it.url !== 'string') return;
      var m = /[?&]v=([A-Za-z0-9_-]{11})/.exec(it.url);
      if (!m) return;
      out.push({
        id: m[1],
        title: it.title || m[1],
        author: it.uploaderName || it.uploader || '',
        duration: Number(it.duration) || 0
      });
    });
    return out;
  }
  function parseInvidiousSearch(arr) {
    if (!Array.isArray(arr)) return [];
    var out = [];
    arr.forEach(function (it) {
      if (!it || it.type !== 'video') return;
      var id = String(it.videoId || '');
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return;
      out.push({
        id: id,
        title: it.title || id,
        author: it.author || '',
        duration: Number(it.lengthSeconds) || 0
      });
    });
    return out;
  }
  function searchYouTube(q) {
    var idx = 0;
    function tryNext() {
      if (idx >= YT_SEARCH_SOURCES.length) return Promise.resolve(null);
      var src = YT_SEARCH_SOURCES[idx++];
      var url = src.type === 'piped'
        ? src.base + '/search?q=' + encodeURIComponent(q) + '&filter=videos'
        : src.base + '/api/v1/search?q=' + encodeURIComponent(q) + '&type=video';
      return fetchJsonTimeout(url, 6000).then(function (d) {
        var items = src.type === 'piped' ? parsePipedSearch(d) : parseInvidiousSearch(d);
        if (items.length) return { items: items.slice(0, 20), source: src };
        return tryNext();
      }).catch(function () {
        return tryNext();
      });
    }
    return tryNext();
  }
  function updateSearchOut(q) {
    ytSearchOut.href = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q || '');
  }
  function renderSearchMessage(msg) {
    ytSearchResults.hidden = false;
    ytSearchResults.replaceChildren();
    var p = document.createElement('p');
    p.className = 'search-empty';
    p.textContent = msg;
    ytSearchResults.appendChild(p);
  }
  function renderSearchResults(items) {
    state.searchItems = items.slice();
    ytSearchResults.hidden = false;
    ytSearchResults.replaceChildren();
    var frag = document.createDocumentFragment();
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'sr-item';
      b.dataset.id = it.id;
      b.title = it.title + ' — 눌러서 불러오기';
      var img = document.createElement('img');
      img.className = 'sr-thumb';
      img.alt = '';
      img.loading = 'lazy';
      img.src = 'https://i.ytimg.com/vi/' + it.id + '/mqdefault.jpg';
      img.addEventListener('error', function () { img.style.visibility = 'hidden'; });
      var info = document.createElement('span');
      info.className = 'sr-info';
      var tt = document.createElement('span');
      tt.className = 'sr-title';
      tt.textContent = it.title;
      var meta = document.createElement('span');
      meta.className = 'sr-meta';
      meta.textContent = [it.author, it.duration > 0 ? SP.formatTime(it.duration) : ''].filter(Boolean).join(' · ');
      info.appendChild(tt);
      info.appendChild(meta);
      b.appendChild(img);
      b.appendChild(info);
      frag.appendChild(b);
    });
    ytSearchResults.appendChild(frag);
  }
  var ytSearchSeq = 0;
  function runYouTubeSearch(q) {
    q = String(q || '').trim();
    if (!q) { toast('검색어를 입력해 주세요', 1500); ytSearchQ.focus(); return; }
    updateSearchOut(q);
    var seq = ++ytSearchSeq;
    ytSearchBtn.disabled = true;
    ytSearchStatus.textContent = '검색 중…';
    renderSearchMessage('유튜브 영상을 찾는 중…');
    searchYouTube(q).then(function (res) {
      if (seq !== ytSearchSeq) return;
      ytSearchBtn.disabled = false;
      if (!res || !res.items.length) {
        ytSearchStatus.textContent = '검색 서버에 연결하지 못했어요';
        renderSearchMessage('검색 결과를 불러오지 못했어요. \'유튜브에서 검색 ↗\'으로 새 탭에서 찾아 보세요.');
        return;
      }
      ytSearchStatus.textContent = '검색 결과 ' + res.items.length + '개 · 누르면 바로 재생';
      renderSearchResults(res.items);
    }).catch(function () {
      if (seq !== ytSearchSeq) return;
      ytSearchBtn.disabled = false;
      ytSearchStatus.textContent = '검색 서버에 연결하지 못했어요';
      renderSearchMessage('검색 결과를 불러오지 못했어요. \'유튜브에서 검색 ↗\'으로 새 탭에서 찾아 보세요.');
    });
  }

  /* ---------- 자막 파일 ---------- */
  function parseSubtitleFile(file) {
    if (!file) return;
    if (!/\.(srt|smi|sami)$/i.test(file.name)) {
      toast('자막 파일(.srt, .smi)을 골라 주세요');
      return;
    }
    if (file.size > 20 * 1024 * 1024) { toast('자막 파일이 너무 커요 (20MB 이하)'); return; }
    file.arrayBuffer().then(function (buf) {
      var res = SP.parseSubtitleBuffer(buf, file.name);
      if (!res.cues.length) {
        toast('자막에서 대사를 찾지 못했어요. 파일을 확인해 주세요.', 2600);
        return;
      }
      state.cues = res.cues;
      state.subName = file.name;
      state.format = res.format;
      state.syncOffset = 0;
      // 공유 URL(?sync=)로 들어온 경우, 자막을 새로 골라도 그 싱크값을 한 번 반영
      if (state.pendingSync != null && isFinite(state.pendingSync)) {
        state.syncOffset = state.pendingSync;
      }
      state.pendingSync = null;
      state.curIdx = -2;
      updateSyncUI();
      setSubInfo();
      cueSearch.value = '';
      renderCueList();
      updateTick();
      toast(file.name + ' · 대사 ' + res.cues.length + '개 불러왔어요');
    }).catch(function (err) {
      if (window.console && console.warn) console.warn('[SubPlayer] subtitle read failed', err);
      toast('자막 파일을 읽지 못했어요', 2200);
    });
  }

  /* ---------- 전체화면 ---------- */
  var hideTimer = 0;
  function inFs() { return stage.classList.contains('is-fs'); }
  function updateFsButton() {
    var fs = inFs();
    fsIcon.setAttribute('href', fs ? '#i-compress' : '#i-expand');
    fsLabel.textContent = fs ? '나가기' : '전체화면';
    fsBtn.setAttribute('aria-label', fs ? '전체화면 나가기' : '전체화면');
  }
  function scheduleHide() {
    clearTimeout(hideTimer);
    if (!inFs()) return;
    if (state.ctrlHover || state.draggingSeek) return;
    var delay = state.mirror ? 3000 : 2600; // 미러링 전체화면은 약 3초 무조작 시 숨김
    hideTimer = setTimeout(function () {
      if (inFs() && !state.ctrlHover && !state.draggingSeek) stage.classList.add('ctrl-hidden');
    }, delay);
  }
  function showFsControls() {
    if (!inFs()) return;
    stage.classList.remove('ctrl-hidden');
    scheduleHide();
  }
  function kickFsControls() { if (inFs()) showFsControls(); }

  function enterFullscreen() {
    state.fallbackFs = false;
    stage.classList.add('is-fs');
    document.documentElement.classList.add('fs-open');
    state.ctrlHover = false;
    showFsControls();
    updateFsButton();
    try {
      var req = stage.requestFullscreen || stage.webkitRequestFullscreen || stage.msRequestFullscreen;
      if (req) {
        var r = req.call(stage);
        if (r && typeof r.then === 'function') {
          r.catch(function () { state.fallbackFs = true; });
        }
      } else {
        state.fallbackFs = true;
      }
    } catch (e) {
      state.fallbackFs = true;
    }
    // 포커스를 스테이지 밖으로 되돌려 단축키가 계속 먹도록
    setTimeout(function () { try { window.focus(); } catch (e) {} }, 60);
    showFsControls();
    scheduleSubScale();
  }
  function exitFullscreen() {
    state.fallbackFs = false;
    // 미러링 전체화면에서 나가면 화면 꺼짐 방지·가로 잠금도 같이 정리
    if (state.mirror) {
      state.mirror = false;
      stage.classList.remove('is-mirror');
      releaseWakeLock();
      unlockOrientation();
      updateMirrorCapabilities();
    }
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        var ex = document.exitFullscreen || document.webkitExitFullscreen;
        if (ex) { var r = ex.call(document); if (r && r.catch) r.catch(function () {}); }
      }
    } catch (e) {}
    stage.classList.remove('is-fs', 'ctrl-hidden');
    document.documentElement.classList.remove('fs-open');
    clearTimeout(hideTimer);
    updateFsButton();
    scheduleSubScale();
  }
  function toggleFullscreen() {
    if (inFs()) exitFullscreen(); else enterFullscreen();
  }
  function onFsChange() {
    var native = (document.fullscreenElement === stage) || (document.webkitFullscreenElement === stage);
    if (native) {
      stage.classList.add('is-fs');
      document.documentElement.classList.add('fs-open');
      updateFsButton();
      showFsControls();
      if (state.mirror) lockLandscape();
    } else if (!state.fallbackFs) {
      // 사용자가 ESC·뒤로가기로 전체화면을 나가면 미러링 상태·화면 꺼짐 방지도 정리
      if (state.mirror) {
        state.mirror = false;
        stage.classList.remove('is-mirror');
        releaseWakeLock();
        unlockOrientation();
        updateMirrorCapabilities();
      }
      stage.classList.remove('is-fs', 'ctrl-hidden');
      document.documentElement.classList.remove('fs-open');
      clearTimeout(hideTimer);
      updateFsButton();
    }
    scheduleSubScale();
  }
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);

  stage.addEventListener('pointermove', function () { if (inFs()) showFsControls(); });
  stage.addEventListener('pointerdown', function () { if (inFs()) showFsControls(); });
  stage.addEventListener('touchstart', function () { if (inFs()) showFsControls(); }, { passive: true });

  controls.addEventListener('pointerenter', function () {
    state.ctrlHover = true;
    if (inFs()) { stage.classList.remove('ctrl-hidden'); clearTimeout(hideTimer); }
  });
  controls.addEventListener('pointerleave', function () {
    state.ctrlHover = false;
    if (inFs()) scheduleHide();
  });
  controls.addEventListener('pointerdown', function (e) {
    if (e.target === seekBar) { state.draggingSeek = true; }
    if (inFs()) showFsControls();
  });
  controls.addEventListener('pointerup', function () {
    state.draggingSeek = false;
    if (inFs()) showFsControls();
  });
  controls.addEventListener('pointercancel', function () {
    state.draggingSeek = false;
    if (inFs()) showFsControls();
  });
  controls.addEventListener('touchstart', function () { if (inFs()) showFsControls(); }, { passive: true });

  /* ---------- TV · 미러링 (v1.3) ---------- */
  var DEVICES = {
    android: {
      label: 'Android',
      main: "상단바 내려서 Smart View / 화면 전송 → TV 선택 → 위의 '미러링용 전체화면' 눌러 주세요.",
      alt: 'Chrome 앱이면 우측 상단 ⋮ → 전송(Cast) → 탭 전송 → TV 선택으로도 보낼 수 있어요.'
    },
    pc: {
      label: 'PC Chrome/Edge',
      main: "브라우저 우측 상단 ⋮ → 전송(Cast) → 탭 전송 → TV 선택 → '미러링용 전체화면'",
      alt: '전송 대상이 안 보이면 TV와 같은 Wi-Fi에 연결돼 있는지 확인해 주세요. (Edge는 ··· 메뉴 → 전송)'
    },
    ios: {
      label: 'iOS/Safari',
      main: "제어 센터 → 화면 미러링 → TV 선택 → '미러링용 전체화면'",
      alt: 'AirPlay를 쓰려면 iPhone/iPad와 TV가 같은 Wi-Fi에 있어야 해요.'
    }
  };

  function detectDevice() {
    var ua = navigator.userAgent || '';
    if (/android/i.test(ua)) return 'android';
    if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
    if (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return 'ios';
    if (/mobile/i.test(ua)) return 'android';
    return 'pc';
  }

  function buildShareUrl() {
    var base = location.origin + location.pathname;
    if (state.mode === 'yt' && state.ytId) {
      var t = Math.max(0, Math.floor(state.curTime || 0));
      var sync = Math.round((state.syncOffset || 0) * 10) / 10;
      return base + '?v=' + encodeURIComponent(state.ytId) + '&t=' + t + '&sync=' + sync;
    }
    return base;
  }

  function renderDeviceGuide(dev) {
    if (!DEVICES[dev]) dev = 'pc';
    state.device = dev;
    var g = DEVICES[dev];
    guideMain.textContent = g.main;
    guideAlt.textContent = g.alt;
    Array.prototype.forEach.call(deviceTabs.querySelectorAll('.device-tab'), function (b) {
      var on = b.dataset.dev === dev;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }
  deviceTabs.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.device-tab') : null;
    if (!b) return;
    renderDeviceGuide(b.dataset.dev);
  });

  function refreshShareBox() {
    var share = buildShareUrl();
    state.shareUrl = share;
    shareUrlText.hidden = false;
    shareUrlText.textContent = share;
    copyShareBtn.hidden = !(state.mode === 'yt' && state.ytId);
  }

  function wakerSupported() { return !!(navigator.wakeLock && typeof navigator.wakeLock.request === 'function'); }
  function orientSupported() { return !!(screen.orientation && typeof screen.orientation.lock === 'function'); }
  function presentationSupported() { return typeof window.PresentationRequest === 'function'; }
  function remoteSupported() {
    return !!(state.mode === 'file' && localVideo.remote && typeof localVideo.remote.prompt === 'function');
  }

  function updateMirrorCapabilities() {
    if (!mirrorCapStatus) return;
    var wakeText;
    if (state.wakeState === 'active') wakeText = '화면 꺼짐 방지(Wake Lock): 켜짐';
    else if (state.wakeState === 'denied') wakeText = '화면 꺼짐 방지(Wake Lock): 요청이 거부됐어요 — 기기 설정에서 화면 꺼짐 시간을 늘려 주세요';
    else if (state.mirror && state.wakeState === 'released') wakeText = '화면 꺼짐 방지(Wake Lock): 잠시 꺼짐 — 화면을 다시 보고 있으면 자동으로 다시 켜져요';
    else if (wakerSupported()) wakeText = '화면 꺼짐 방지(Wake Lock): 지원됨 — 미러링 전체화면을 켜면 자동으로 켜져요';
    else wakeText = '화면 꺼짐 방지(Wake Lock): 이 브라우저 미지원 — 기기 설정에서 화면 꺼짐 시간을 늘려 주세요';
    var orientText = orientSupported()
      ? '가로 방향 잠금: 지원됨(기기에 따라 거부될 수 있어요)'
      : '가로 방향 잠금: 이 브라우저 미지원';
    mirrorCapStatus.textContent = wakeText + ' · ' + orientText;

    if (presentationSupported()) {
      mirrorPresentBtn.hidden = false;
      mirrorPresentBtn.disabled = false;
      presentStatus.textContent = '지원됨 — PC Chrome/Edge + 같은 네트워크의 전송 대상이 있을 때 동작해요';
      presentStatus.className = 'mp-state ok';
    } else {
      mirrorPresentBtn.hidden = true;
      presentStatus.textContent = '현재 브라우저 미지원 — 이 브라우저에서는 외부 화면으로 직접 보내기(Presentation API)를 지원하지 않아요';
      presentStatus.className = 'mp-state off';
    }

    remoteRow.hidden = !remoteSupported();
  }

  function isMirrorOpen() { return !mirrorModal.hidden; }
  function openMirrorModal() {
    state.mirrorOpen = true;
    mirrorModal.hidden = false;
    document.body.classList.add('modal-open');
    presentMsg.hidden = true;
    presentMsg.textContent = '';
    renderDeviceGuide(detectDevice());
    refreshShareBox();
    updateMirrorCapabilities();
    try { mirrorClose.focus(); } catch (e) {}
  }
  function closeMirrorModal() {
    if (mirrorModal.hidden) return;
    state.mirrorOpen = false;
    mirrorModal.hidden = true;
    document.body.classList.remove('modal-open');
    try { mirrorBtn.focus(); } catch (e) {}
  }

  mirrorBtn.addEventListener('click', function () {
    if (inFs()) exitFullscreen();
    openMirrorModal();
  });
  mirrorClose.addEventListener('click', closeMirrorModal);
  mirrorModal.addEventListener('click', function (e) { if (e.target === mirrorModal) closeMirrorModal(); });

  /* 화면 꺼짐 방지(Screen Wake Lock) · 가로 방향 잠금 */
  function lockLandscape() {
    try {
      if (orientSupported()) {
        var r = screen.orientation.lock('landscape');
        if (r && typeof r.catch === 'function') r.catch(function () {});
      }
    } catch (e) {}
  }
  function unlockOrientation() {
    try { if (screen.orientation && typeof screen.orientation.unlock === 'function') screen.orientation.unlock(); } catch (e) {}
  }
  function acquireWakeLock() {
    state.wakeWanted = true;
    if (!wakerSupported()) { state.wakeState = 'unsupported'; updateMirrorCapabilities(); return; }
    try {
      var req = navigator.wakeLock.request('screen');
      if (!req || typeof req.then !== 'function') { updateMirrorCapabilities(); return; }
      req.then(function (lock) {
        state.wakeLock = lock;
        state.wakeState = 'active';
        try {
          lock.addEventListener('release', function () {
            if (state.wakeLock !== lock) return;
            state.wakeLock = null;
            if (state.mirror && state.wakeWanted) state.wakeState = 'released';
            else state.wakeState = wakerSupported() ? 'idle' : 'unsupported';
            updateMirrorCapabilities();
          });
        } catch (e) {}
        updateMirrorCapabilities();
      }).catch(function () {
        state.wakeLock = null;
        state.wakeState = 'denied';
        updateMirrorCapabilities();
      });
    } catch (e) {
      state.wakeState = 'denied';
      updateMirrorCapabilities();
    }
  }
  function releaseWakeLock() {
    state.wakeWanted = false;
    var lock = state.wakeLock;
    state.wakeLock = null;
    state.wakeState = wakerSupported() ? 'idle' : 'unsupported';
    if (lock) {
      try { var r = lock.release(); if (r && typeof r.catch === 'function') r.catch(function () {}); } catch (e) {}
    }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && state.mirror && state.wakeWanted && !state.wakeLock) acquireWakeLock();
  });

  function enterMirrorFullscreen() {
    closeMirrorModal();
    state.mirror = true;
    stage.classList.add('is-mirror');
    enterFullscreen();
    lockLandscape();
    acquireWakeLock();
    showFsControls();
    updateMirrorCapabilities();
    scheduleSubScale();
    toast('미러링 전체화면 — 종료는 우측 상단 [종료]', 2400);
  }
  mirrorFsBtn.addEventListener('click', enterMirrorFullscreen);
  mqExit.addEventListener('click', function () {
    exitFullscreen();
    toast('미러링 전체화면 종료', 1300);
  });

  /* 브라우저 표준 전송 API: Presentation · Remote Playback */
  function showPresentMsg(text) {
    presentMsg.hidden = false;
    presentMsg.textContent = text;
  }
  mirrorPresentBtn.addEventListener('click', function () {
    if (!presentationSupported()) return;
    var url = buildShareUrl();
    var req;
    try { req = new window.PresentationRequest([url]); }
    catch (e) {
      showPresentMsg('외부 화면 전송 요청을 만들지 못했어요' + (e && e.name ? ' (' + e.name + ')' : '') + '. 화면 미러링/탭 전송을 써 주세요.');
      return;
    }
    showPresentMsg('외부 화면 전송 대상을 찾는 중…');
    var p;
    try { p = req.start(); } catch (e) { p = Promise.reject(e); }
    Promise.resolve(p).then(function (conn) {
      showPresentMsg('외부 화면에 연결을 시작했어요 — 외부 화면에서도 자막(.srt/.smi) 파일을 한 번 더 선택해 주세요.');
      try {
        conn.addEventListener('close', function () { showPresentMsg('외부 화면 연결이 종료됐어요.'); });
      } catch (e) {}
    }).catch(function (err) {
      var name = (err && err.name) || '';
      if (name === 'AbortError') showPresentMsg('전송을 취소했어요.');
      else if (name === 'NotAllowedError' || name === 'SecurityError') showPresentMsg('전송이 허용되지 않았어요 — 버튼을 누른 직후에만 전송할 수 있고, HTTPS와 전송 대상(TV·Chromecast)이 있어야 해요.');
      else if (name === 'NotFoundError') showPresentMsg('전송할 외부 화면을 찾지 못했어요. TV·Chromecast가 같은 네트워크에 있는지 확인해 주세요.');
      else showPresentMsg('외부 화면으로 보내지 못했어요' + (name ? ' (' + name + ')' : '') + '. 화면 미러링/탭 전송을 써 주세요.');
    });
  });
  mirrorRemoteBtn.addEventListener('click', function () {
    if (!remoteSupported()) return;
    showPresentMsg('영상만 캐스트할 기기를 찾는 중…');
    var p;
    try { p = localVideo.remote.prompt(); } catch (e) { p = Promise.reject(e); }
    if (p && typeof p.then === 'function') {
      p.then(function () {
        showPresentMsg('영상만 캐스트로 보냈어요 — 자막은 넘어가지 않아요. 자막까지 보려면 화면 미러링/탭 전송을 써 주세요.');
      }).catch(function (err) {
        var name = (err && err.name) || '';
        if (name === 'AbortError') showPresentMsg('캐스트를 취소했어요.');
        else if (name === 'NotAllowedError') showPresentMsg('이 영상은 캐스트가 허용되지 않았어요.');
        else showPresentMsg('영상 캐스트를 시작하지 못했어요' + (name ? ' (' + name + ')' : '') + '.');
      });
    }
  });

  /* 주소 복사 · 공유 URL */
  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { ta.setSelectionRange(0, ta.value.length); } catch (e) {}
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }
  function copyToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function handleCopy(text, what) {
    copyToClipboard(text).then(function (ok) {
      if (ok) { toast(what + ' 복사했어요', 1600); }
      else {
        showPresentMsg('복사가 막혀 있어요 — 아래 주소를 길게 눌러 직접 복사해 주세요.');
        toast('복사가 막혀 있어요 — 아래 주소를 길게 눌러 주세요', 2200);
      }
    });
  }
  copyUrlBtn.addEventListener('click', function () {
    refreshShareBox();
    handleCopy(location.origin + location.pathname, '현재 주소');
  });
  copyShareBtn.addEventListener('click', function () {
    refreshShareBox();
    handleCopy(buildShareUrl(), '영상 위치·싱크 URL');
  });

  /* ?v= · t= · sync= 쿼리로 진입하면 자동 로드 */
  function applyQueryParams() {
    var q;
    try { q = new URLSearchParams(location.search || ''); } catch (e) { return; }
    if (!q) return;
    var vRaw = q.get('v');
    var syncRaw = q.get('sync');
    if (syncRaw != null && syncRaw !== '') {
      var sync = parseFloat(syncRaw);
      if (isFinite(sync)) {
        sync = Math.round(sync * 10) / 10;
        if (sync > 60) sync = 60;
        if (sync < -60) sync = -60;
        state.syncOffset = sync;
        state.pendingSync = sync;
        updateSyncUI();
      }
    }
    var id = vRaw ? SP.parseYouTubeId(vRaw) : null;
    if (id) {
      var t = parseFloat(q.get('t'));
      loadYouTube(id, { startAt: (isFinite(t) && t > 0) ? t : 0 });
    }
  }

  /* ---------- 컨트롤 이벤트 ---------- */
  playBtn.addEventListener('click', togglePlay);
  tapLayer.addEventListener('click', togglePlay);
  backBtn.addEventListener('click', function () { seekBy(-10); });
  fwdBtn.addEventListener('click', function () { seekBy(10); });
  muteBtn.addEventListener('click', toggleMute);
  fsBtn.addEventListener('click', toggleFullscreen);
  fsQuick.addEventListener('click', enterFullscreen);

  seekBar.addEventListener('input', function () {
    state.draggingSeek = true;
    var dur = state.duration || 0;
    var pct = Number(seekBar.value) / 10;
    seekBar.style.setProperty('--seek', pct.toFixed(2) + '%');
    if (dur > 0) timeLabel.textContent = SP.formatTime(dur * pct / 100) + ' / ' + SP.formatTime(dur);
  });
  seekBar.addEventListener('change', function () {
    var dur = state.duration || 0;
    state.draggingSeek = false;
    if (dur > 0) seekTo((Number(seekBar.value) / 1000) * dur);
    if (inFs()) showFsControls();
  });
  seekBar.addEventListener('pointerdown', function () { state.draggingSeek = true; if (inFs()) { stage.classList.remove('ctrl-hidden'); clearTimeout(hideTimer); } });
  seekBar.addEventListener('pointerup', function () { state.draggingSeek = false; if (inFs()) showFsControls(); });

  speedSel.addEventListener('change', function () {
    applySpeed();
    toast('재생 속도 ' + speedSel.value + 'x', 1100);
    kickFsControls();
  });

  /* ---------- 유튜브 폼 · 파일 ---------- */
  ytForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var id = SP.parseYouTubeId(ytUrl.value);
    if (!id) { toast('유튜브 주소나 11자리 영상 ID를 확인해 주세요', 2200); ytUrl.focus(); return; }
    ytUrl.value = '';
    loadYouTube(id);
  });

  ytSearchForm.addEventListener('submit', function (e) {
    e.preventDefault();
    runYouTubeSearch(ytSearchQ.value);
  });
  ytSearchQ.addEventListener('input', function () { updateSearchOut(ytSearchQ.value.trim()); });
  ytSearchResults.addEventListener('click', function (e) {
    var item = e.target.closest ? e.target.closest('.sr-item') : null;
    if (!item) return;
    var id = item.dataset.id;
    if (!id) return;
    var found = null;
    for (var i = 0; i < state.searchItems.length; i++) {
      if (state.searchItems[i].id === id) { found = state.searchItems[i]; break; }
    }
    loadYouTube(id, { title: found ? found.title : '' });
    toast('유튜브 영상 불러오는 중…', 1200);
    if (window.innerWidth <= 960) {
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (err) { window.scrollTo(0, 0); }
    }
  });

  qualitySel.addEventListener('change', function () {
    state.settings.quality = QUALITY_KEYS.indexOf(qualitySel.value) >= 0 ? qualitySel.value : DEFAULTS.quality;
    saveSettings();
    applyQuality();
    var label = qualitySel.options[qualitySel.selectedIndex] ? qualitySel.options[qualitySel.selectedIndex].textContent : state.settings.quality;
    toast('유튜브 화질: ' + label + ' (참고값)', 1400);
    if (state.mode === 'yt' && state.ytId) {
      setQualityNow(null, '현재: 확인 중…');
      setTimeout(refreshQualityNow, 600);
      setTimeout(refreshQualityNow, 1600);
    }
  });

  videoFile.addEventListener('change', function () {
    var f = videoFile.files && videoFile.files[0];
    videoFile.value = '';
    if (f) loadLocalFile(f);
  });
  subFile.addEventListener('change', function () {
    var f = subFile.files && subFile.files[0];
    subFile.value = '';
    if (f) parseSubtitleFile(f);
  });

  /* ---------- 싱크 버튼: 짧게 누르면 1회, 길게 누르면 연속 반복 ---------- */
  var SYNC_HOLD_DELAY = 380;
  var SYNC_REPEAT_SLOW = 120;
  var SYNC_REPEAT_FAST = 60;
  var SYNC_ACCEL_AFTER = 1500;
  function bindSyncHold(btn) {
    var delta = parseFloat(btn.dataset.sync);
    if (!isFinite(delta)) return;
    var holdTimer = 0, repTimer = 0, startedAt = 0, held = false, activeId = null, suppressClick = false;
    function stopTimers() {
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; }
      if (repTimer) { clearTimeout(repTimer); repTimer = 0; }
    }
    function repeat() {
      if (!held) return;
      adjustSync(delta);
      var elapsed = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - startedAt;
      repTimer = setTimeout(repeat, elapsed >= SYNC_ACCEL_AFTER ? SYNC_REPEAT_FAST : SYNC_REPEAT_SLOW);
    }
    btn.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (activeId !== null) return;
      activeId = e.pointerId;
      held = false;
      suppressClick = false;
      startedAt = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());
      holdTimer = setTimeout(function () {
        holdTimer = 0;
        held = true;
        btn.classList.add('holding');
        repeat();
      }, SYNC_HOLD_DELAY);
    });
    function finish(e) {
      if (activeId === null) return;
      if (e && typeof e.pointerId === 'number' && e.pointerId !== activeId) return;
      activeId = null;
      stopTimers();
      btn.classList.remove('holding');
      suppressClick = held;
      held = false;
    }
    btn.addEventListener('pointerup', finish);
    btn.addEventListener('pointercancel', finish);
    btn.addEventListener('pointerleave', finish);
    btn.addEventListener('lostpointercapture', finish);
    btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    btn.addEventListener('click', function (e) {
      if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopPropagation(); return; }
      adjustSync(delta);
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-sync]'), bindSyncHold);
  syncReset.addEventListener('click', function () {
    state.syncOffset = 0;
    updateSyncUI();
    state.curIdx = -2;
    updateTick();
    toast('싱크 보정 초기화');
    kickFsControls();
  });

  subToggle.addEventListener('change', function () {
    state.showSubs = subToggle.checked;
    state.curIdx = -2;
    updateTick();
    toast(state.showSubs ? '자막 표시' : '자막 숨김', 1000);
  });

  /* ---------- 화면 크기 · 비율 · 임베드 설정 ---------- */
  sizePresets.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.seg-btn') : null;
    if (!b) return;
    var v = b.dataset.size;
    state.settings.size = v === 'fit' ? 'fit' : clampNum(v, 40, 100, DEFAULTS.size);
    applyViewSettings(); saveSettings();
    toast(state.settings.size === 'fit' ? '화면 꽉 차게' : '화면 크기 ' + state.settings.size + '%', 900);
  });
  sizeRange.addEventListener('input', function () {
    state.settings.size = clampNum(sizeRange.value, 40, 100, DEFAULTS.size);
    applyViewSettings(); saveSettings();
  });
  ratioPresets.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.seg-btn') : null;
    if (!b) return;
    state.settings.ratio = b.dataset.ratio;
    applyViewSettings(); saveSettings();
    toast('화면 비율 ' + (state.settings.ratio === 'free' ? '자유' : state.settings.ratio), 900);
  });
  freeHRange.addEventListener('input', function () {
    state.settings.freeH = clampNum(freeHRange.value, 20, 80, DEFAULTS.freeH);
    applyViewSettings(); saveSettings();
  });
  nocookieToggle.addEventListener('change', function () {
    state.settings.nocookie = !!nocookieToggle.checked;
    saveSettings();
    toast(state.settings.nocookie ? 'youtube-nocookie 임베드로 바꿨어요' : '일반 유튜브 임베드로 바꿨어요', 1500);
    if (state.mode === 'yt' && state.ytId) {
      var curId = state.ytId, curT = state.curTime || 0;
      resetYtPlayer();
      loadYouTube(curId, { skipRecent: true, startAt: curT });
    }
  });

  /* ---------- 스타일 ---------- */
  function applyStyleSettings() {
    var s = state.settings;
    stage.style.setProperty('--sub-size', s.fontSize + 'px');
    stage.style.setProperty('--sub-color', s.color);
    stage.style.setProperty('--sub-bg', (s.bgOpacity / 100).toFixed(2));
    stage.style.setProperty('--sub-bottom', s.bottom + '%');
    fontSize.value = String(s.fontSize);
    fontSizeVal.textContent = s.fontSize + 'px';
    bgOpacity.value = String(s.bgOpacity);
    bgOpacityVal.textContent = s.bgOpacity + '%';
    bottomPos.value = String(s.bottom);
    bottomPosVal.textContent = s.bottom + '%';
    Array.prototype.forEach.call(colorRow.querySelectorAll('.color-swatch'), function (b) {
      var on = b.dataset.color.toLowerCase() === s.color.toLowerCase();
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }
  fontSize.addEventListener('input', function () {
    state.settings.fontSize = clampNum(fontSize.value, 18, 60, DEFAULTS.fontSize);
    applyStyleSettings(); saveSettings();
  });
  bgOpacity.addEventListener('input', function () {
    state.settings.bgOpacity = clampNum(bgOpacity.value, 0, 100, DEFAULTS.bgOpacity);
    applyStyleSettings(); saveSettings();
  });
  bottomPos.addEventListener('input', function () {
    state.settings.bottom = clampNum(bottomPos.value, 2, 30, DEFAULTS.bottom);
    applyStyleSettings(); saveSettings();
  });
  colorRow.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('.color-swatch') : null;
    if (!b) return;
    state.settings.color = b.dataset.color.toLowerCase();
    applyStyleSettings(); saveSettings();
  });

  /* ---------- 대사 목록 ---------- */
  function setCueOpen(open) {
    cueToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) highlightCue(state.curIdx, true);
  }
  cueToggle.addEventListener('click', function () {
    setCueOpen(cueToggle.getAttribute('aria-expanded') !== 'true');
  });
  var searchTimer = 0;
  cueSearch.addEventListener('input', function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderCueList, 100);
  });
  cueList.addEventListener('click', function (e) {
    var item = e.target.closest ? e.target.closest('.cue-item') : null;
    if (!item) return;
    var idx = parseInt(item.dataset.idx, 10);
    var c = state.cues[idx];
    if (!c) return;
    if (!state.mode) { toast('먼저 영상을 불러와 주세요'); return; }
    // 표시 시각 계산은 t = curTime - syncOffset → 이 대사가 뜨는 실제 영상 시점은 c.start + syncOffset
    seekTo(Math.max(0, c.start + state.syncOffset + 0.01));
    state.curIdx = -2;
    updateTick();
    toast('대사로 이동 · ' + SP.formatTime(c.start), 1100);
  });

  /* ---------- 드래그 앤 드롭 ---------- */
  var dragDepth = 0;
  function hasFiles(e) {
    if (!e.dataTransfer) return false;
    var t = e.dataTransfer.types;
    if (!t) return false;
    for (var i = 0; i < t.length; i++) if (t[i] === 'Files') return true;
    return false;
  }
  function handleDroppedFiles(files) {
    if (!files || !files.length) return;
    var vid = null, sub = null;
    Array.prototype.forEach.call(files, function (f) {
      if (!sub && /\.(srt|smi|sami)$/i.test(f.name)) sub = f;
      else if (!vid && (/^video\//.test(f.type) || /\.(mp4|webm|mkv|mov|m4v|ogv|avi)$/i.test(f.name))) vid = f;
    });
    if (vid) loadLocalFile(vid);
    if (sub) parseSubtitleFile(sub);
    if (!vid && !sub) toast('자막(.srt/.smi)이나 동영상 파일을 놓아 주세요', 2200);
  }
  window.addEventListener('dragenter', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    stage.classList.add('dragover');
    subDrop.classList.add('dragover');
  });
  window.addEventListener('dragover', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    try { e.dataTransfer.dropEffect = 'copy'; } catch (err) {}
  });
  window.addEventListener('dragleave', function (e) {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) { stage.classList.remove('dragover'); subDrop.classList.remove('dragover'); }
  });
  window.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    stage.classList.remove('dragover');
    subDrop.classList.remove('dragover');
    handleDroppedFiles(e.dataTransfer.files);
  });

  /* ---------- 키보드 단축키 ---------- */
  document.addEventListener('keydown', function (e) {
    if (isMirrorOpen()) {
      if (e.key === 'Escape') { e.preventDefault(); closeMirrorModal(); }
      return;
    }
    var t = e.target;
    var tag = (t && t.tagName ? t.tagName : '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var code = e.code || '';
    var key = e.key;
    if (code === 'Space' || key === ' ') {
      e.preventDefault(); togglePlay();
    } else if (code === 'ArrowLeft' || key === 'ArrowLeft') {
      e.preventDefault(); seekBy(-10);
    } else if (code === 'ArrowRight' || key === 'ArrowRight') {
      e.preventDefault(); seekBy(10);
    } else if (code === 'BracketLeft' || key === '[') {
      e.preventDefault(); adjustSync(-0.5);
    } else if (code === 'BracketRight' || key === ']') {
      e.preventDefault(); adjustSync(0.5);
    } else if (code === 'KeyF' || key === 'f' || key === 'F') {
      e.preventDefault(); toggleFullscreen();
    } else if (key === 'Escape' && state.fallbackFs) {
      exitFullscreen();
    }
    if (inFs()) showFsControls();
  });

  /* ---------- 시작 ---------- */
  applyStyleSettings();
  applyViewSettings();
  applyQualityUI();
  setQualityNow(null, '현재: -');
  updateSearchOut('');
  updateSyncUI();
  updateMuteIcon();
  updatePlayButton();
  renderRecent();
  renderCueList();
  setSubInfo();
  if (window.innerWidth < 960) setCueOpen(false);
  updateMirrorCapabilities();
  applyQueryParams();

  window.addEventListener('resize', function () { scheduleSubScale(); });
  if (typeof ResizeObserver === 'function') {
    try { new ResizeObserver(function () { scheduleSubScale(); }).observe(stage); } catch (e) {}
  }

  setInterval(tick, 100);

  // 서비스 워커 (PWA)
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    });
  }
})();
