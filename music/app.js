/* ============================================================
   마이뮤직 웹앱 (브라우저용)
   - 검색: iTunes Search API (곡·가수·앨범아트) / 유튜브 직접 검색(Piped·Invidious)
   - 재생: YouTube IFrame Player (저화질 144p 기본 ↔ HD 토글, Wake Lock)
   - 가사: lrclib.net (싱크 가사 하이라이트)
   - 보관함: localStorage (재생목록·즐겨찾기·최근 들은 곡)
   ============================================================ */
'use strict';

/* ---------- 작은 도우미 ---------- */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const LS = {
  playlist: 'mymusic.playlist.v1',
  favorites: 'mymusic.fav.v1',
  recent: 'mymusic.recent.v1',
  ytmap: 'mymusic.ytmap.v2',
  settings: 'mymusic.settings.v1',
  recentSearch: 'mymusic.recentSearch.v1',
  queue: 'mymusic.queue.v1',
};
function loadJSON(key, fallback) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
}
function saveJSON(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {} }

const ITUNES_URL = 'https://itunes.apple.com/search';
const PIPED = ['https://api.piped.private.coffee', 'https://pipedapi.ducks.party'];
const INVIDIOUS = ['https://invidious.f5.si'];
const LRCLIB_URL = 'https://lrclib.net/api/search';

const QUICK = ['임영웅', '아이유', '성시경', '이문세', '김광석', '뉴진스', '잔나비', '데이식스', '발라드', '트로트'];

const QMAP = { tiny: '144p', small: '240p', medium: '360p', large: '480p', hd720: '720p', hd1080: '1080p', hd1440: '1440p', hd2160: '2160p', highres: '고화질', auto: '자동', default: '자동' };

const EXCLUDE_RES = [
  /\blive\b/i, /라이브/i, /\bcover\b/i, /커버/i, /karaoke/i, /노래방/, /\bMR\b/i, /instrumental/i, /\binst\.?\b/i,
  /tribute/i, /\bshorts?\b/i, /쇼츠/, /1\s*시간/, /한\s*시간/, /playlist/i, /플레이리스트/, /모음/, /\bmix\b/i, /remix/i,
  /mashup/i, /리액션/, /reaction/i, /직캠/, /fancam/i, /예능/, /인터뷰/, /뉴스/, /티저/, /teaser/i, /하이라이트/,
  /리뷰/, /반주/, /연주/, /\bacoustic\b/i, /\[piano\]|\(piano\)/i, /piano\s*(ver|version|cover)/i,
  /acoustic\s*(ver|version)/i, /cover\s*(ver|version)/i, /cover\s*compilation/i,
  /방송/, /콘서트/, /모아듣기/, /무대/,
];
function isExcludedText(text) { const t = String(text || ''); return EXCLUDE_RES.some((re) => re.test(t)); }

/* ---------- 상태 ---------- */
const state = {
  view: 'results',
  mode: 'song',          // 'song' | 'yt'
  filter: true,
  results: [],           // 원본 결과
  resultsQuery: '',
  resultsKind: '',       // 'itunes' | 'yt' | 'url'
  searching: false,
  queue: [], order: [], orderPos: -1, queueName: '',
  currentKey: null,
  currentVideoId: null,
  resolvingKey: null,
  isPlaying: false,
  shuffle: false,
  repeat: 'off',         // 'off' | 'all' | 'one'
  quality: 'low',        // 'low' | 'high'
  wake: false,
  lyricsOpen: false,
};

let playlist = [];
let favorites = [];
let recent = [];
let recentSearch = [];
let ytmap = {};

const lyricsState = { key: null, status: 'idle', synced: false, lines: [], plain: '', title: '', artist: '', lastIdx: -1 };

/* ---------- 유틸 ---------- */
function norm(s) {
  return String(s || '').toLowerCase()
    .replace(/\(.*?\)|\[.*?\]|【.*?】/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
function normKeep(s) {
  return String(s || '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}
function ytThumb(id) { return `https://i.ytimg.com/vi/${id}/mqdefault.jpg`; }
function htmlThumb(id) { return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`; }
function altOf(song) { return artOf(song); }
function artOf(song) {
  if (!song) return '';
  if (song.artwork) return song.artwork;
  if (song.videoId) return ytThumb(song.videoId);
  return '';
}
/** 화면에 보여 줄 제목: iTunes 제목이 영어뿐이고 유튜브에서 찾은 제목에 한글이 있으면 유튜브 제목을 쓴다. */
function displayTitle(song) {
  if (!song) return '';
  const t = song.title || '';
  const yt = song.ytTitle ? cleanTitleForLyrics(song.ytTitle) : '';
  if (yt && yt.length <= 48 && !/[\uac00-\ud7a3]/.test(t) && /[\uac00-\ud7a3]/.test(yt)) return yt;
  return t;
}
function shuffleArr(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
async function getJSON(url, timeout = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ctrl.signal, mode: 'cors', credentials: 'omit' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally { clearTimeout(timer); }
}
function cloneSong(s) {
  const c = {};
  for (const k of ['key', 'source', 'title', 'artist', 'album', 'artwork', 'durationSec', 'videoId', 'ytTitle', 'ytAuthor', 'trackId', 'previewUrl']) {
    if (s && s[k] !== undefined) c[k] = s[k];
  }
  if (s && Array.isArray(s._alts) && s._alts.length) c._alts = s._alts.map((a) => ({ ...a }));
  return c;
}
let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

/* ============================================================
   검색
   ============================================================ */
function parseYouTubeInput(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  const m = /(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/|music\.youtube\.com\/watch\?(?:[^#]*&)?v=)([A-Za-z0-9_-]{11})/.exec(t);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{11}$/.test(t) && /[A-Z0-9_-]/.test(t)) return t;
  return null;
}

/* --- iTunes (곡·가수·앨범아트) --- */
async function searchItunes(query) {
  let rows = [];
  for (const country of ['kr', 'us', 'jp']) {
    try {
      const url = `${ITUNES_URL}?term=${encodeURIComponent(query)}&entity=song&country=${country}&limit=30&lang=ko_kr`;
      const d = await getJSON(url, 10000);
      const r = ((d && d.results) || []).filter((x) => x && x.kind === 'song' && x.trackId);
      if (r.length) { rows = r; break; }
    } catch (e) { /* 다음 상점 시도 */ }
  }
  const seenKey = new Set();
  const seenSong = new Set();
  const songs = [];
  for (const r of rows) {
    const key = 'itunes:' + r.trackId;
    const title = r.trackName || '';
    const artist = r.artistName || '';
    const dd = norm(title) + '|' + norm(artist) + '|' + Math.round((r.trackTimeMillis || 0) / 20000);
    if (seenKey.has(key) || seenSong.has(dd)) continue;
    seenKey.add(key); seenSong.add(dd);
    songs.push({
      key,
      source: 'itunes',
      title,
      artist,
      album: r.collectionName || '',
      artwork: String(r.artworkUrl100 || r.artworkUrl60 || '').replace('100x100bb', '300x300bb'),
      durationSec: Math.round((r.trackTimeMillis || 0) / 1000),
      trackId: r.trackId,
      previewUrl: r.previewUrl || '',
    });
  }
  return songs;
}

/* --- 유튜브 검색 (Piped → Invidious 폴백) --- */
function parsePipedItems(d) {
  const items = (d && d.items) || [];
  return items.filter((it) => it && it.type === 'stream' && typeof it.url === 'string')
    .map((it) => {
      const m = /[?&]v=([A-Za-z0-9_-]{11})/.exec(it.url);
      return m ? { videoId: m[1], title: it.title || '', author: it.uploaderName || '', duration: Number(it.duration) || 0 } : null;
    }).filter(Boolean);
}
function parseInvidiousItems(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.filter((it) => it && it.type === 'video' && /^[A-Za-z0-9_-]{11}$/.test(it.videoId || ''))
    .map((it) => ({ videoId: it.videoId, title: it.title || '', author: it.author || '', duration: Number(it.lengthSeconds) || 0 }));
}
async function pipedSearch(q, filter, timeout = 7500) {
  for (const base of PIPED) {
    try {
      const d = await getJSON(`${base}/search?q=${encodeURIComponent(q)}&filter=${encodeURIComponent(filter)}`, timeout);
      const items = parsePipedItems(d);
      if (items.length) return items;
    } catch (e) { /* 다음 인스턴스 */ }
  }
  return [];
}
async function invidiousSearch(q, type, timeout = 7500) {
  for (const base of INVIDIOUS) {
    try {
      const d = await getJSON(`${base}/api/v1/search?q=${encodeURIComponent(q)}&type=${encodeURIComponent(type)}`, timeout);
      const items = parseInvidiousItems(d);
      if (items.length) return items;
    } catch (e) { /* 다음 인스턴스 */ }
  }
  return [];
}
function dedupeCandidates(list) {
  const seen = new Set(); const out = [];
  for (const c of list) { if (!c || !c.videoId || seen.has(c.videoId)) continue; seen.add(c.videoId); out.push(c); }
  return out;
}
async function searchYouTubeDirect(q) {
  let items = await pipedSearch(q, 'videos');
  if (!items.length) items = await invidiousSearch(q, 'video');
  return dedupeCandidates(items);
}
function ytCandidateToSong(c) {
  return {
    key: 'yt:' + c.videoId, source: 'yt', title: c.title || '유튜브 영상', artist: c.author || 'YouTube',
    album: 'YouTube', artwork: ytThumb(c.videoId), durationSec: c.duration || 0, videoId: c.videoId,
  };
}

/* --- 곡 → 유튜브 videoId 매칭 --- */
function scoreCandidate(c, song, idx) {
  const ct = norm(c.title), ca = norm(c.author);
  const songTitle = song.title || '';
  const songArtist = song.artist || '';
  const tt = norm(songTitle).split(' ').filter((x) => x.length > 1);
  const at = norm(songArtist).split(' ').filter((x) => x.length > 1);
  let score = 0;
  if (tt.length) {
    const hit = tt.filter((x) => ct.includes(x)).length;
    score += (hit / tt.length) * 5;
  }
  if (at.length) {
    const hit = at.filter((x) => ca.includes(x) || ct.includes(x)).length;
    score += (hit / at.length) * 4;
  }
  if (song.durationSec && c.duration) {
    const d = Math.abs(c.duration - song.durationSec);
    if (d <= 3) score += 3.5; else if (d <= 8) score += 2.5; else if (d <= 15) score += 1.5; else if (d <= 30) score += 0.5; else if (d > 90) score -= 4;
    if (c.duration < 45) score -= 4;
  }
  if (c.duration > 900) score -= 3;
  if (isExcludedText(c.title)) score -= 5;
  if (idx === 0) score += 1.5; else if (idx === 1) score += 0.9; else if (idx === 2) score += 0.4;
  if (/official|music video|\bm\/v\b|\bmv\b|topic|audio/i.test(c.title + ' ' + c.author)) score += 0.3;
  return score;
}

async function resolveYouTube(song) {
  const cached = ytmap[song.key];
  if (cached && cached.videoId && /^[A-Za-z0-9_-]{11}$/.test(cached.videoId)) {
    return {
      videoId: cached.videoId, ytTitle: cached.title || '', ytAuthor: cached.author || '', duration: cached.duration || 0,
      alts: (cached.alts || []).filter((a) => a && a.videoId && a.videoId !== cached.videoId),
    };
  }
  const cleanTitle = cleanTitleForLyrics(song.title) || song.title || '';
  const queries = [];
  if (song.artist && cleanTitle) queries.push(`${song.artist} ${cleanTitle}`);
  if (song.title && cleanTitle !== song.title) queries.push(`${song.artist} ${song.title}`.trim());
  if (cleanTitle) queries.push(cleanTitle);
  if (song.artist && song.title) queries.push(`${song.title} ${song.artist}`);
  const uniq = Array.from(new Set(queries.map((q) => q.trim()).filter(Boolean)));

  let best = null;
  for (let qi = 0; qi < uniq.slice(0, 4).length; qi++) {
    const q = uniq[qi];
    let cands = await pipedSearch(q, 'music_songs');
    if (!cands.length) cands = await invidiousSearch(q, 'music_songs');
    if (!cands.length) {
      const v = await pipedSearch(q + ' 노래', 'videos');
      cands = v.filter((c) => !isExcludedText(c.title + ' ' + c.author));
    }
    if (!cands.length) continue;
    cands = dedupeCandidates(cands);
    const scored = cands.map((c, i) => ({ ...c, score: scoreCandidate(c, song, i) })).sort((a, b) => b.score - a.score);
    const top = scored[0];
    const rawTop = cands[0];
    // 첫 질의(가수+곡명)에서 유튜브 뮤직 1순위가 말이 되면 그 결과를 우선 신뢰한다.
    // (iTunes 영문 제목 ↔ 유튜브 한글 원제처럼 스크립트가 달라 점수만으로는 밀리는 경우를 살림)
    if (qi === 0 && rawTop && !isExcludedText(rawTop.title) && (!rawTop.duration || (rawTop.duration >= 45 && rawTop.duration <= 900))) {
      const durOk = !song.durationSec || !rawTop.duration || Math.abs(rawTop.duration - song.durationSec) <= 25;
      if (durOk) {
        best = [{ ...rawTop, score: Math.max(rawTop.score, top.score) + 0.1 }, ...scored.filter((c) => c.videoId !== rawTop.videoId)];
        break;
      }
    }
    if (top && top.score >= 4.5) { best = scored; break; }
    if (top && top.score >= 2.5 && (!best || top.score > best[0].score)) best = scored;
  }
  if (!best || !best[0] || best[0].score < 2.5) throw new Error('not-found');
  const pick = best[0];
  const alts = best.slice(1)
    .filter((c) => c.score >= 3.5 && c.duration >= 45 && c.duration <= 900 && !isExcludedText(c.title))
    .slice(0, 3)
    .map((c) => ({ videoId: c.videoId, title: c.title, author: c.author, duration: c.duration }));
  const found = { videoId: pick.videoId, ytTitle: pick.title, ytAuthor: pick.author, duration: pick.duration || 0, alts };
  ytmap[song.key] = { videoId: pick.videoId, title: pick.title, author: pick.author, duration: pick.duration || 0, alts, ts: Date.now() };
  const keys = Object.keys(ytmap);
  if (keys.length > 600) { keys.sort((a, b) => (ytmap[a].ts || 0) - (ytmap[b].ts || 0)).slice(0, keys.length - 400).forEach((k) => delete ytmap[k]); }
  saveJSON(LS.ytmap, ytmap);
  return found;
}

/* ============================================================
   화면: 검색 결과 / 보관함
   ============================================================ */
function visibleResults() {
  if (!state.filter) return state.results;
  return state.results.filter((s) => !isExcludedText(`${s.title} ${s.artist} ${s.album || ''}`));
}
function rowHTML(song, ctx, i) {
  const art = artOf(song);
  const isFav = favorites.some((s) => s.key === song.key);
  const inPl = playlist.some((s) => s.key === song.key);
  const dur = song.durationSec ? fmtTime(song.durationSec) : '';
  const metaBits = [esc(song.artist || '알 수 없음')];
  if (song.album && song.album !== 'YouTube') metaBits.push(esc(song.album));
  if (dur) metaBits.push(`<span class="s-dur">${dur}</span>`);
  const badge = song.source === 'yt' ? '<span class="badge">유튜브</span>' : '';
  let acts;
  if (ctx === 'playlist') {
    acts = `<button type="button" class="ibtn" data-act="up" title="위로" aria-label="위로"${i === 0 ? ' disabled' : ''}><svg class="ic"><use href="#i-up"/></svg></button>`
      + `<button type="button" class="ibtn" data-act="down" title="아래로" aria-label="아래로"${i === playlist.length - 1 ? ' disabled' : ''}><svg class="ic"><use href="#i-down"/></svg></button>`
      + `<button type="button" class="ibtn" data-act="remove" title="삭제" aria-label="삭제"><svg class="ic"><use href="#i-x"/></svg></button>`;
  } else {
    acts = `<button type="button" class="ibtn${isFav ? ' on' : ''}" data-act="fav" title="${isFav ? '즐겨찾기 해제' : '즐겨찾기'}" aria-label="즐겨찾기"><svg class="ic"><use href="#${isFav ? 'i-heart-fill' : 'i-heart'}"/></svg></button>`
      + `<button type="button" class="ibtn plus${inPl ? ' on' : ''}" data-act="add" title="${inPl ? '플레이리스트에 있음' : '플레이리스트에 추가'}" aria-label="플레이리스트에 추가"><svg class="ic"><use href="#${inPl ? 'i-check' : 'i-plus'}"/></svg></button>`;
  }
  return `<div class="song" data-key="${esc(song.key)}" data-i="${i}" tabindex="0" role="button" aria-label="${esc(displayTitle(song))}">`
    + `<div class="s-art">${art ? `<img src="${esc(art)}" alt="" loading="lazy" onerror="this.style.display='none'">` : ''}`
    + `<svg class="ic"><use href="#i-note"/></svg>`
    + `<div class="s-loading"><span class="spin-sm"></span></div>`
    + `<div class="eq"><svg class="ic"><use href="#i-note"/></svg></div></div>`
    + `<div class="s-info"><div class="s-title">${esc(displayTitle(song))}${badge}</div><div class="s-meta">${metaBits.join(' · ')}</div></div>`
    + `<div class="s-acts">${acts}</div></div>`;
}
function syncRowStates() {
  $$('.song').forEach((el) => {
    const k = el.dataset.key;
    el.classList.toggle('playing', k === state.currentKey);
    el.classList.toggle('loading', k === state.resolvingKey);
  });
}
function renderResults() {
  const list = $('#resultsList'); const empty = $('#resultsEmpty');
  if (state.searching) {
    list.innerHTML = '<div class="searching-box"><span class="spin-sm"></span><span>찾는 중…</span></div>';
    empty.hidden = true; return;
  }
  const arr = visibleResults();
  if (!arr.length) {
    list.innerHTML = '';
    if (state.results.length) {
      empty.hidden = true;
      list.innerHTML = `<div class="empty"><p class="empty-t">노래만 보기에서 모두 걸러졌어요</p><p class="empty-d">’노래만’ 스위치를 끄면 ${state.results.length}곡이 보여요.</p></div>`;
    } else {
      empty.hidden = false;
    }
    return;
  }
  empty.hidden = true;
  list.innerHTML = arr.map((s, i) => rowHTML(s, 'results', i)).join('');
  syncRowStates();
}
function totalDurText(arr) {
  const t = arr.reduce((a, s) => a + (Number(s.durationSec) || 0), 0);
  if (!t) return '';
  const h = Math.floor(t / 3600), m = Math.round((t % 3600) / 60);
  return h ? `${h}시간 ${m}분` : `${m}분`;
}
function renderPlaylist() {
  const list = $('#playlistList'), empty = $('#playlistEmpty');
  $('#plCount').textContent = playlist.length;
  const dur = totalDurText(playlist);
  $('#plInfo').textContent = playlist.length ? `내 플레이리스트 · ${playlist.length}곡${dur ? ' · 약 ' + dur : ''}` : '내 플레이리스트';
  $('#plPlayAll').disabled = !playlist.length;
  $('#plShuffle').disabled = !playlist.length;
  $('#plClear').disabled = !playlist.length;
  if (!playlist.length) { list.innerHTML = ''; empty.hidden = false; return; }
  empty.hidden = true;
  list.innerHTML = playlist.map((s, i) => rowHTML(s, 'playlist', i)).join('');
  syncRowStates();
}
function renderFavorites() {
  const list = $('#favoritesList'), empty = $('#favoritesEmpty');
  $('#favCount').textContent = favorites.length;
  if (!favorites.length) { list.innerHTML = ''; empty.hidden = false; return; }
  empty.hidden = true;
  list.innerHTML = favorites.map((s, i) => rowHTML(s, 'favorites', i)).join('');
  syncRowStates();
}
function renderRecent() {
  const list = $('#recentList'), empty = $('#recentEmpty');
  if (!recent.length) { list.innerHTML = ''; empty.hidden = false; return; }
  empty.hidden = true;
  list.innerHTML = recent.map((s, i) => rowHTML(s, 'recent', i)).join('');
  syncRowStates();
}
function updateCounts() {
  $('#plCount').textContent = playlist.length;
  $('#favCount').textContent = favorites.length;
}
function renderCurrentView() {
  if (state.view === 'results') renderResults();
  else if (state.view === 'playlist') renderPlaylist();
  else if (state.view === 'favorites') renderFavorites();
  else renderRecent();
  syncRowStates();
}
function updateStatus() {
  const sl = $('#statusLine');
  if (state.view !== 'results') {
    sl.textContent = state.view === 'playlist' ? '곡을 누르면 그 곡부터 플레이리스트 순서대로 재생돼요'
      : state.view === 'favorites' ? '하트로 담은 곡이에요' : '최근에 들은 곡이에요';
    return;
  }
  if (state.searching) { sl.textContent = '검색 중…'; return; }
  if (state.resultsKind === 'url') { sl.textContent = '붙여넣은 유튜브 링크를 바로 재생했어요'; return; }
  if (!state.resultsQuery) { sl.textContent = ''; return; }
  if (!state.results.length) { sl.textContent = `"${state.resultsQuery}" 검색 결과가 없어요. 다른 검색어를 쓰거나 ‘유튜브’ 검색을 해보세요.`; return; }
  const total = state.results.length, vis = visibleResults().length;
  let s = `"${state.resultsQuery}" · ${state.resultsKind === 'yt' ? '유튜브' : '노래'} ${vis}곡`;
  if (state.filter && vis < total) s += ` (전체 ${total}곡 중 노래만)`;
  s += ' · 곡을 누르면 바로 재생돼요';
  sl.textContent = s;
}
function setView(view, force) {
  if (!force && state.view === view) return;
  state.view = view;
  $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.view === view));
  for (const v of ['results', 'playlist', 'favorites', 'recent']) $('#view-' + v).hidden = v !== view;
  renderCurrentView();
  updateStatus();
}

/* ---------- 보관함 동작 ---------- */
function savePlaylist() { saveJSON(LS.playlist, playlist); }
function saveFavorites() { saveJSON(LS.favorites, favorites); }
function saveRecent() { saveJSON(LS.recent, recent); }

function updateStoredSong(song) {
  const upd = (arr) => { const i = arr.findIndex((s) => s.key === song.key); if (i >= 0) arr[i] = cloneSong(song); };
  upd(recent); upd(playlist); upd(favorites); upd(state.results);
  saveRecent(); savePlaylist(); saveFavorites(); saveQueue();
  syncNowButtons();
  if (state.view === 'results') renderResults(); else renderCurrentView();
}
function addRecent(song) {
  recent = recent.filter((s) => s.key !== song.key);
  recent.unshift(cloneSong(song));
  if (recent.length > 60) recent.length = 60;
  saveRecent();
  if (state.view === 'recent') renderRecent();
}
function toggleFavorite(song) {
  const i = favorites.findIndex((s) => s.key === song.key);
  if (i >= 0) { favorites.splice(i, 1); toast('즐겨찾기에서 뺐어요'); }
  else { favorites.unshift(cloneSong(song)); toast('즐겨찾기에 담았어요'); }
  saveFavorites(); updateCounts(); renderCurrentView(); syncNowButtons();
}
function addToPlaylist(song) {
  if (playlist.some((s) => s.key === song.key)) { toast('이미 내 플레이리스트에 있어요'); return; }
  playlist.push(cloneSong(song));
  savePlaylist(); updateCounts(); renderCurrentView(); syncNowButtons();
  toast('내 플레이리스트에 추가했어요');
}
function updateClearBtn() { $('#clearQ').hidden = !$('#q').value; }

/* ============================================================
   YouTube IFrame Player
   ============================================================ */
let ytApiPromise = null;
let ytPlayer = null;
let playerReady = false;
let playerReadyPromise = null;
let watchdog = null;
let loadedVideoStarted = false;
let lastQualityEnforce = 0;
let tickTimer = null;
let seeking = false;
let playToken = 0;

function loadYTApi() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (!ytApiPromise) {
    ytApiPromise = new Promise((resolve, reject) => {
      let done = false;
      window.onYouTubeIframeAPIReady = () => { if (done) return; done = true; resolve(window.YT); };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = () => { if (done) return; done = true; ytApiPromise = null; reject(new Error('yt api load failed')); };
      document.head.appendChild(s);
      setTimeout(() => { if (!done) { done = true; ytApiPromise = null; reject(new Error('yt api timeout')); } }, 15000);
    });
  }
  return ytApiPromise;
}
function ensurePlayer() {
  if (ytPlayer && playerReady) return Promise.resolve(ytPlayer);
  if (playerReadyPromise) return playerReadyPromise;
  playerReadyPromise = loadYTApi().then((YT) => new Promise((resolve, reject) => {
    try {
      ytPlayer = new YT.Player('ytplayer', {
        width: '100%', height: '100%',
        playerVars: {
          autoplay: 0, controls: 0, disablekb: 1, fs: 0, playsinline: 1,
          rel: 0, modestbranding: 1, iv_load_policy: 3, origin: location.origin,
          vq: state.quality === 'high' ? 'hd1080' : 'tiny', suggestedQuality: state.quality === 'high' ? 'hd1080' : 'tiny',
        },
        events: {
          onReady: () => {
            playerReady = true;
            applyQuality();
            if (!tickTimer) tickTimer = setInterval(tick, 500);
            resolve(ytPlayer);
          },
          onStateChange: onYTState,
          onError: onYTError,
          onPlaybackQualityChange: onYTQuality,
        },
      });
    } catch (e) {
      playerReadyPromise = null;
      reject(e);
    }
  })).catch((e) => { playerReadyPromise = null; throw e; });
  return playerReadyPromise;
}
function qOrderLow() { return ['tiny', 'small', 'medium', 'large', 'hd720', 'hd1080', 'hd1440', 'hd2160', 'highres']; }
function qOrderHigh() { return ['highres', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny']; }
function availQualities() {
  try { return (ytPlayer && playerReady && ytPlayer.getAvailableQualityLevels && ytPlayer.getAvailableQualityLevels()) || []; } catch (e) { return []; }
}
function lowestAvail() { const a = availQualities(); const q = qOrderLow().find((x) => a.includes(x)); return q || 'tiny'; }
function highestAvail() { const a = availQualities(); const q = qOrderHigh().find((x) => a.includes(x)); return q || 'hd720'; }
function onYTQuality() {
  updatePanelOrder();
  if (state.quality === 'low') enforceLowQuality();
}
function enforceLowQuality() {
  if (!ytPlayer || !playerReady) return;
  try {
    const q = ytPlayer.getPlaybackQuality();
    if (q && q !== 'tiny' && q !== 'small') {
      const now = Date.now();
      if (now - lastQualityEnforce > 2500) { lastQualityEnforce = now; ytPlayer.setPlaybackQuality(lowestAvail()); }
    }
  } catch (e) {}
}
function applyQuality() {
  if (!ytPlayer || !playerReady) return;
  try {
    if (state.quality === 'low') {
      ytPlayer.setPlaybackQuality(lowestAvail());
      lastQualityEnforce = Date.now();
    } else {
      ytPlayer.setPlaybackQuality(highestAvail());
    }
  } catch (e) {}
  updatePanelOrder();
}
function onYTState(ev) {
  const st = ev.data;
  if (st === 1) {
    loadedVideoStarted = true;
    state.isPlaying = true;
    setOverlay('hidden');
    clearInterval(watchdog);
    applyQuality();
    toastHide();
  } else if (st === 3) {
    if (!loadedVideoStarted) setOverlay('loading', '버퍼링 중…');
    applyQuality();
  } else if (st === 2) {
    state.isPlaying = false;
    if (loadedVideoStarted) setOverlay('hidden');
    else setOverlay('tap', '자동 재생이 막혀 있어요. 아래 버튼을 눌러 주세요.');
    tickOnce();
  } else if (st === 0) {
    state.isPlaying = false;
    updatePlayButtons();
    onEnded();
  }
  updatePlayButtons();
}
function onYTError(ev) {
  const code = ev && ev.data;
  const song = currentSong();
  if (song && Array.isArray(song._alts) && song._alts.length && (code === 101 || code === 150 || code === 100 || code === 5)) {
    const alt = song._alts.shift();
    song.videoId = alt.videoId;
    if (alt.title) song.ytTitle = alt.title;
    if (alt.author) song.ytAuthor = alt.author;
    const prev = ytmap[song.key] || {};
    ytmap[song.key] = { ...prev, videoId: alt.videoId, title: alt.title || prev.title || '', author: alt.author || prev.author || '', duration: alt.duration || prev.duration || 0, ts: Date.now() };
    saveJSON(LS.ytmap, ytmap);
    updateStoredSong(song);
    updateNowPlayingUI(song);
    loadVideo(ytPlayer, alt.videoId);
    return;
  }
  let msg;
  if (code === 101 || code === 150) msg = '올린 사람이 다른 곳에서의 재생을 막아 두었어요';
  else if (code === 153) msg = '유튜브 임베드 재생이 막혀 있어요';
  else if (code === 100) msg = '영상을 찾을 수 없어요 (비공개·삭제된 영상)';
  else if (code === 2) msg = '잘못된 영상 주소예요';
  else msg = `재생 중 문제가 생겼어요 (오류 ${code})`;
  state.isPlaying = false;
  loadedVideoStarted = false;
  updatePlayButtons();
  setOverlay('error', msg, { link: true });
  updateNowMeta(song, msg);
}
function toastHide() { const el = $('#toast'); if (el) el.classList.remove('show'); }

function setOverlay(kind, text, opts = {}) {
  const ov = $('#ytOverlay');
  if (!ov) return;
  if (kind === 'hidden') { ov.className = 'yt-overlay hidden'; return; }
  ov.className = 'yt-overlay' + (kind ? ' ' + kind : '');
  $('#ovText').textContent = text || '';
  $('#ovPlay').hidden = kind !== 'tap';
  const link = $('#ovLink');
  const song = currentSong();
  if (kind === 'error' && opts.link) {
    link.hidden = false;
    link.href = song && song.videoId ? `https://www.youtube.com/watch?v=${song.videoId}` : `https://www.youtube.com/results?search_query=${encodeURIComponent(((song && song.artist) || '') + ' ' + ((song && song.title) || ''))}`;
  } else {
    link.hidden = true;
  }
}
function startWatchdog(tok) {
  clearInterval(watchdog);
  let lastT = -1;
  let lastAdvance = Date.now();
  watchdog = setInterval(() => {
    if (tok !== playToken) { clearInterval(watchdog); return; }
    let st = -1, t = 0;
    try { st = ytPlayer.getPlayerState(); t = ytPlayer.getCurrentTime() || 0; } catch (e) { return; }
    if (st === 1 || st === 3) return; // 재생·버퍼링 중
    if (t > lastT + 0.15) { lastT = t; lastAdvance = Date.now(); return; } // 광고 등으로 시간이 흐르는 중
    if (st === 2 || st === 5) {
      setOverlay('tap', '아래 버튼을 누르면 재생을 시작해요');
      clearInterval(watchdog);
      return;
    }
    if (st === -1 && Date.now() - lastAdvance > 10000) {
      setOverlay('tap', '자동 재생이 막혀 있어요. 아래 버튼을 눌러 주세요.');
      clearInterval(watchdog);
    }
  }, 2000);
}
function loadVideo(p, videoId) {
  state.currentVideoId = videoId;
  loadedVideoStarted = false;
  const sq = state.quality === 'high' ? highestAvail() : lowestAvail();
  try {
    p.loadVideoById({ videoId, suggestedQuality: sq });
  } catch (e) {
    try { p.loadVideoById(videoId); } catch (e2) {}
  }
  setOverlay('loading', '재생 준비 중…');
  applyQuality();
  updateNowPlayingUI(currentSong());
  startWatchdog(playToken);
}
function tickOnce() {
  if (!ytPlayer || !playerReady) return;
  try {
    const cur = ytPlayer.getCurrentTime() || 0;
    const dur = ytPlayer.getDuration() || 0;
    updateProgress(cur, dur);
    if (state.lyricsOpen && lyricsState.synced) updateLyricsSync(cur);
  } catch (e) {}
}
function tick() {
  if (!ytPlayer || !playerReady) return;
  let cur = 0, dur = 0, st = -1;
  try { cur = ytPlayer.getCurrentTime() || 0; dur = ytPlayer.getDuration() || 0; st = ytPlayer.getPlayerState(); } catch (e) { return; }
  if (st === 1 || st === 3 || st === 2 || st === 0) updateProgress(cur, dur);
  if (state.quality === 'low' && st === 1) enforceLowQuality();
  updatePanelOrder();
  if (state.lyricsOpen && lyricsState.synced) updateLyricsSync(cur);
}
function updateProgress(cur, dur) {
  if (!seeking) {
    const pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;
    const seek = $('#seek');
    seek.value = Math.round(pct * 10);
    seek.style.setProperty('--p', pct.toFixed(1) + '%');
    $('#tCur').textContent = fmtTime(cur);
  }
  if (dur > 0) $('#tDur').textContent = fmtTime(dur);
}
function updatePlayButtons() {
  const href = state.isPlaying ? '#i-pause' : '#i-play';
  const use1 = $('#playBtn').querySelector('use');
  const use2 = $('#miniPlay').querySelector('use');
  if (use1) use1.setAttribute('href', href);
  if (use2) use2.setAttribute('href', href);
  $('#dock').classList.toggle('playing', state.isPlaying);
}

/* ---------- 재생 흐름 ---------- */
function currentSong() {
  if (state.orderPos < 0 || !state.order.length) return null;
  const qi = state.order[state.orderPos];
  return state.queue[qi] || null;
}
function saveQueue() {
  saveJSON(LS.queue, { songs: state.queue.map(cloneSong), order: state.order, orderPos: state.orderPos, name: state.queueName });
}
function isMobile() { return window.matchMedia('(max-width: 979px)').matches; }
function openMobilePanel() { if (isMobile()) $('#dock').classList.add('open'); }

async function startPlayback(pos) {
  if (pos < 0 || pos >= state.order.length) return;
  state.orderPos = pos;
  const song = state.queue[state.order[pos]];
  if (!song) return;
  const token = ++playToken;
  state.currentKey = song.key;
  state.currentVideoId = null;
  state.isPlaying = false;
  state.resolvingKey = null;
  updateNowPlayingUI(song);
  syncRowStates();
  updatePlayButtons();
  addRecent(song);
  fetchLyricsFor(song);
  saveQueue();
  openMobilePanel();

  if (!song.videoId) {
    state.resolvingKey = song.key;
    syncRowStates();
    updateNowMeta(song, '유튜브에서 곡을 찾는 중…');
    setOverlay('loading', '유튜브에서 곡을 찾는 중…');
    try {
      const m = await resolveYouTube(song);
      if (token !== playToken) return;
      song.videoId = m.videoId;
      song.ytTitle = m.ytTitle || song.ytTitle || '';
      song.ytAuthor = m.ytAuthor || song.ytAuthor || '';
      if (m.duration) song.durationSec = song.durationSec || m.duration;
      song._alts = (m.alts || []).slice();
      updateStoredSong(song);
      updateNowPlayingUI(song);
    } catch (err) {
      if (token !== playToken) return;
      state.resolvingKey = null;
      syncRowStates();
      updateNowMeta(song, '유튜브에서 찾지 못했어요');
      setOverlay('error', '유튜브에서 이 곡을 찾지 못했어요. ‘유튜브’ 검색으로 직접 찾아보세요.');
      return;
    }
    state.resolvingKey = null;
    syncRowStates();
  }

  try {
    const p = await ensurePlayer();
    if (token !== playToken) return;
    loadVideo(p, song.videoId);
  } catch (err) {
    if (token !== playToken) return;
    setOverlay('error', '유튜브 플레이어를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.');
  }
}

function playFromList(list, idx, opts = {}) {
  if (!list.length || idx < 0 || idx >= list.length) return;
  const songs = list.map(cloneSong);
  state.queue = songs;
  state.queueName = opts.name || '';
  const doShuffle = !!opts.shuffle || state.shuffle;
  state.order = songs.map((_, i) => i);
  if (doShuffle) {
    const rest = state.order.filter((i) => i !== idx);
    shuffleArr(rest);
    state.order = [idx, ...rest];
    state.orderPos = 0;
  } else {
    state.orderPos = idx;
  }
  startPlayback(state.orderPos);
}

function playPause() {
  const song = currentSong();
  if (!song) { toast('먼저 검색해서 곡을 눌러 주세요'); return; }
  if (!ytPlayer || !playerReady || state.currentVideoId !== song.videoId) {
    startPlayback(state.orderPos);
    return;
  }
  try {
    const st = ytPlayer.getPlayerState();
    if (st === 1 || st === 3) {
      ytPlayer.pauseVideo();
    } else {
      if (!loadedVideoStarted || st === 0) setOverlay('loading', '재생 준비 중…');
      ytPlayer.playVideo();
    }
  } catch (e) { startPlayback(state.orderPos); }
}
function nextTrack() {
  if (!state.order.length) { toast('재생할 곡이 없어요'); return; }
  if (state.orderPos + 1 < state.order.length) startPlayback(state.orderPos + 1);
  else if (state.repeat === 'all') startPlayback(0);
  else toast('마지막 곡이에요');
}
function prevTrack() {
  if (!state.order.length) return;
  let cur = 0;
  try { cur = ytPlayer && playerReady ? (ytPlayer.getCurrentTime() || 0) : 0; } catch (e) {}
  if (cur > 3 && state.currentVideoId) {
    try { ytPlayer.seekTo(0, true); } catch (e) {}
    return;
  }
  if (state.orderPos > 0) startPlayback(state.orderPos - 1);
  else if (state.repeat === 'all' && state.order.length > 1) startPlayback(state.order.length - 1);
  else { try { if (ytPlayer && playerReady) ytPlayer.seekTo(0, true); } catch (e) {} }
}
function onEnded() {
  updatePlayButtons();
  if (state.repeat === 'one') {
    try { ytPlayer.seekTo(0, true); ytPlayer.playVideo(); setOverlay('loading', '다시 재생…'); } catch (e) {}
    return;
  }
  if (state.orderPos + 1 < state.order.length) { startPlayback(state.orderPos + 1); return; }
  if (state.repeat === 'all' && state.order.length) { startPlayback(0); return; }
  loadedVideoStarted = false;
  setOverlay('idle', '재생이 끝났어요');
}

function toggleShuffle() {
  state.shuffle = !state.shuffle;
  if (state.queue.length) {
    const curIdx = state.order[state.orderPos];
    if (state.shuffle) {
      const rest = state.queue.map((_, i) => i).filter((i) => i !== curIdx);
      shuffleArr(rest);
      state.order = [curIdx, ...rest];
      state.orderPos = 0;
    } else {
      state.order = state.queue.map((_, i) => i);
      state.orderPos = Math.max(0, curIdx);
    }
    saveQueue();
    updatePanelOrder();
  }
  saveSettings(); syncShuffleUI();
  toast(state.shuffle ? '셔플을 켰어요' : '셔플을 껐어요');
}
function syncShuffleUI() { $('#shuffleBtn').classList.toggle('on', state.shuffle); }
function cycleRepeat() {
  state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
  saveSettings(); syncRepeatUI();
  toast(state.repeat === 'off' ? '반복 꺼짐' : state.repeat === 'all' ? '전체 반복' : '한 곡 반복');
}
function syncRepeatUI() {
  const btn = $('#repeatBtn');
  btn.classList.toggle('on', state.repeat !== 'off');
  btn.querySelector('use').setAttribute('href', state.repeat === 'one' ? '#i-repeat1' : '#i-repeat');
}
function toggleQuality() {
  state.quality = state.quality === 'low' ? 'high' : 'low';
  saveSettings(); syncQualityUI(); applyQuality();
  toast(state.quality === 'high' ? '고화질로 바꿨어요 · 데이터를 더 씁니다' : '저화질(144p)로 바꿨어요 · 데이터를 아낍니다');
}
function syncQualityUI() {
  const high = state.quality === 'high';
  const btn = $('#qualityBtn'); const wrap = $('#ytWrap');
  btn.classList.toggle('hd', high);
  btn.classList.toggle('on', high);
  $('#qualityTxt').textContent = high ? '화질 HD' : '화질 144p';
  wrap.classList.toggle('hd', high);
  wrap.classList.toggle('low', !high);
  updatePanelOrder();
}

/* ---------- Wake Lock ---------- */
let wakeSentinel = null;
async function toggleWakeLock() {
  if (state.wake) {
    state.wake = false;
    if (wakeSentinel) { try { await wakeSentinel.release(); } catch (e) {} wakeSentinel = null; }
    syncWakeUI(); toast('화면 켜짐 유지를 껐어요');
    return;
  }
  if (!('wakeLock' in navigator) || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
    toast('이 브라우저는 화면 켜짐 유지를 지원하지 않아요'); return;
  }
  try {
    wakeSentinel = await navigator.wakeLock.request('screen');
    state.wake = true;
    wakeSentinel.addEventListener('release', () => { wakeSentinel = null; });
    syncWakeUI();
    toast('화면이 꺼지지 않게 했어요 · 탭이 보일 때 유지돼요');
  } catch (e) {
    state.wake = false; syncWakeUI();
    toast('화면 켜짐 유지를 켜지 못했어요');
  }
}
function syncWakeUI() {
  const btn = $('#wakeBtn');
  if (!btn) return;
  btn.classList.toggle('on', state.wake);
  const supported = ('wakeLock' in navigator) && navigator.wakeLock && typeof navigator.wakeLock.request === 'function';
  btn.classList.toggle('dim', !supported && !state.wake);
  btn.title = supported ? '재생하는 동안 화면이 꺼지지 않게 합니다' : '이 브라우저는 화면 켜짐 유지를 지원하지 않아요';
}
function saveSettings() {
  saveJSON(LS.settings, { quality: state.quality, filter: state.filter, shuffle: state.shuffle, repeat: state.repeat });
}

/* ---------- 지금 재생 중 표시 ---------- */
function setImg(img, src) {
  if (!img) return;
  const icon = img.parentElement ? img.parentElement.querySelector('svg') : null;
  if (src) {
    img.src = src;
    img.hidden = false;
    if (icon) icon.hidden = true;
    img.onerror = () => { img.hidden = true; if (icon) icon.hidden = false; };
  } else {
    img.hidden = true;
    img.removeAttribute('src');
    if (icon) icon.hidden = false;
  }
}
function updateNowPlayingUI(song) {
  if (!song) {
    $('#nowTitle').textContent = '아직 고른 곡이 없어요';
    $('#nowArtist').textContent = '위에서 검색해서 곡을 눌러 보세요';
    $('#nowMeta').textContent = '';
    $('#miniTitle').textContent = '아직 고른 곡이 없어요';
    $('#miniArtist').textContent = '검색해서 곡을 눌러 보세요';
    setImg($('#nowArt'), ''); setImg($('#miniArt'), '');
    $('#panelOrder').textContent = '';
    document.title = '마이뮤직';
    return;
  }
  const art = artOf(song);
  setImg($('#nowArt'), art); setImg($('#miniArt'), art);
  const shownTitle = displayTitle(song);
  $('#nowTitle').textContent = shownTitle;
  $('#miniTitle').textContent = shownTitle;
  $('#nowArtist').textContent = song.artist || '';
  $('#miniArtist').textContent = song.artist || '';
  const meta = [];
  if (song.album && song.album !== 'YouTube') meta.push(song.album);
  else if (song.source === 'yt') meta.push('유튜브');
  if (song.durationSec) meta.push(fmtTime(song.durationSec));
  $('#nowMeta').textContent = meta.join(' · ');
  $('#tDur').textContent = song.durationSec ? fmtTime(song.durationSec) : '0:00';
  updatePanelOrder();
  syncNowButtons();
  setMediaSession(song, shownTitle);
  document.title = (shownTitle ? shownTitle + ' · ' : '') + '마이뮤직';
}
function updateNowMeta(song, text) {
  const el = $('#nowMeta');
  if (!el) return;
  if (text === undefined) {
    const meta = [];
    if (song && song.album && song.album !== 'YouTube') meta.push(song.album);
    if (song && song.durationSec) meta.push(fmtTime(song.durationSec));
    el.textContent = meta.join(' · ');
  } else el.textContent = text;
}
function updatePanelOrder() {
  const el = $('#panelOrder');
  if (!el) return;
  if (!state.queue.length || state.orderPos < 0) { el.textContent = ''; return; }
  let qlabel = state.quality === 'high' ? 'HD' : '144p';
  if (playerReady && state.currentVideoId) {
    try { const q = ytPlayer.getPlaybackQuality(); qlabel = QMAP[q] || qlabel; } catch (e) {}
  }
  el.textContent = `${state.orderPos + 1} / ${state.queue.length} · ${qlabel}`;
}
function syncNowButtons() {
  const song = currentSong();
  const favBtn = $('#favBtn'), addBtn = $('#addBtn');
  if (!song) {
    favBtn.classList.remove('on'); addBtn.classList.remove('on');
    return;
  }
  const isFav = favorites.some((s) => s.key === song.key);
  const inPl = playlist.some((s) => s.key === song.key);
  favBtn.classList.toggle('on', isFav);
  favBtn.querySelector('use').setAttribute('href', isFav ? '#i-heart-fill' : '#i-heart');
  addBtn.classList.toggle('on', inPl);
  addBtn.querySelector('use').setAttribute('href', inPl ? '#i-check' : '#i-plus');
  $('#ytOpen').href = song.videoId ? `https://www.youtube.com/watch?v=${song.videoId}` : `https://www.youtube.com/results?search_query=${encodeURIComponent(((song.artist || '') + ' ' + (song.title || '')).trim())}`;
}

/* ---------- Media Session ---------- */
function setMediaSession(song, shownTitle) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  try {
    const art = artOf(song);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: shownTitle || displayTitle(song), artist: song.artist || '', album: song.album || '마이뮤직',
      artwork: art ? [{ src: art, sizes: '300x300', type: 'image/jpeg' }] : [],
    });
  } catch (e) {}
}
function initMediaSession() {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.setActionHandler('play', () => { if (!state.isPlaying) playPause(); });
    navigator.mediaSession.setActionHandler('pause', () => { if (state.isPlaying) playPause(); });
    navigator.mediaSession.setActionHandler('previoustrack', prevTrack);
    navigator.mediaSession.setActionHandler('nexttrack', nextTrack);
  } catch (e) {}
}

/* ============================================================
   가사 (lrclib)
   ============================================================ */
function cleanTitleForLyrics(t) {
  return String(t || '')
    .replace(/\(official[^)]*\)/gi, ' ').replace(/\[official[^\]]*\]/gi, ' ')
    .replace(/\((?:mv|m\/v|lyrics?|가사|뮤직비디오|audio|color coded[^)]*|한글[^)]*|번역[^)]*|자막[^)]*)\)/gi, ' ')
    .replace(/\[(?:mv|m\/v|lyrics?|가사|뮤직비디오|audio)[^\]]*\]/gi, ' ')
    .replace(/\b(official|lyrics?|audio|music video|m\/v|mv)\b/gi, ' ')
    .replace(/\s+/g, ' ').trim();
}
function parseSynced(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const times = [];
    const re = /\[(\d{1,2}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;
    let m;
    while ((m = re.exec(line))) {
      const mm = parseInt(m[1], 10);
      const ss = parseFloat(String(m[2]).replace(':', '.'));
      if (!isNaN(mm) && !isNaN(ss)) times.push(mm * 60 + ss);
    }
    const content = line.replace(/\[[^\]]*\]/g, '').trim();
    if (times.length && content) for (const t of times) out.push({ t, text: content });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}
function lrcScore(r, song) {
  if (!r) return -99;
  const rt = normKeep(r.trackName), ra = normKeep(r.artistName);
  let score = 0;
  const titleVariants = [song.title, song.ytTitle].filter(Boolean).map(cleanTitleForLyrics).filter(Boolean);
  let tBest = 0;
  for (const tv of titleVariants) {
    const ntv = normKeep(tv);
    if (!ntv) continue;
    const toks = ntv.split(' ').filter((x) => x.length > 1);
    if (!toks.length) continue;
    const hit = toks.filter((x) => rt.includes(x) || (rt.length >= 3 && ntv.includes(rt)) || (ntv.length >= 3 && rt.includes(ntv))).length;
    tBest = Math.max(tBest, hit / toks.length);
  }
  score += tBest * 5;
  const at = normKeep(song.artist).split(' ').filter((x) => x.length > 1);
  const ytA = normKeep(song.ytAuthor || '').split(' ').filter((x) => x.length > 1);
  const authorToks = Array.from(new Set([...at, ...ytA]));
  if (authorToks.length) {
    const hit = authorToks.filter((x) => ra.includes(x) || rt.includes(x)).length;
    score += Math.min(1, hit / authorToks.length) * 4;
  }
  if (song.durationSec && r.duration) {
    const diff = Math.abs(r.duration - song.durationSec);
    if (diff <= 3) score += 3; else if (diff <= 10) score += 1.5; else if (diff > 40) score -= 2;
  }
  if (r.syncedLyrics) score += 0.5;
  if (!r.plainLyrics && !r.syncedLyrics) score -= 5;
  if (r.instrumental) score -= 5;
  return score;
}
function formatLyrics(r) {
  let synced = false, lines = [];
  if (r.syncedLyrics) {
    const parsed = parseSynced(r.syncedLyrics);
    if (parsed.length >= 3) { synced = true; lines = parsed; }
  }
  const plain = String(r.plainLyrics || '').trim();
  return { synced, lines, plain, trackName: r.trackName || '', artistName: r.artistName || '' };
}
async function loadLyricsFromLrclib(song) {
  const t1 = cleanTitleForLyrics(song.title);
  const artist = cleanTitleForLyrics(song.artist);
  const ytT = song.ytTitle ? cleanTitleForLyrics(song.ytTitle) : '';
  const queries = [];
  if (artist && t1) queries.push(`${artist} ${t1}`);
  if (ytT && t1 && norm(ytT) !== norm(t1)) queries.push(`${artist} ${ytT}`.trim());
  if (t1) queries.push(t1);
  if (ytT && norm(ytT) !== norm(t1)) queries.push(ytT);
  const uniq = Array.from(new Set(queries.map((q) => q.trim()).filter(Boolean)));
  const seen = new Map();
  let best = null;
  for (const q of uniq.slice(0, 4)) {
    let list = [];
    try {
      const d = await getJSON(`${LRCLIB_URL}?q=${encodeURIComponent(q)}`, 8000);
      list = Array.isArray(d) ? d : [];
    } catch (e) { list = []; }
    for (const r of list) {
      if (!r || !r.id || seen.has(r.id)) continue;
      seen.set(r.id, r);
      const sc = lrcScore(r, song);
      if (!best || sc > best.score) best = { r, score: sc };
    }
    if (best && best.score >= 7) break;
  }
  if (!best || best.score < 3.5) return null;
  return formatLyrics(best.r);
}
async function fetchLyricsFor(song) {
  const key = song.key;
  lyricsState.key = key;
  lyricsState.status = 'loading';
  lyricsState.synced = false; lyricsState.lines = []; lyricsState.plain = '';
  lyricsState.lastIdx = -1;
  syncLyricsUI();
  if (state.lyricsOpen) renderLyricsPane();
  let res = null;
  try { res = await loadLyricsFromLrclib(song); } catch (e) { res = null; }
  if (lyricsState.key !== key) return; // 그사이 다른 곡으로 넘어감
  if (res && (res.synced || res.plain)) {
    lyricsState.status = 'found';
    lyricsState.synced = res.synced;
    lyricsState.lines = res.lines;
    lyricsState.plain = res.plain;
    lyricsState.title = res.trackName || song.title || '';
    lyricsState.artist = res.artistName || '';
  } else {
    lyricsState.status = 'none';
  }
  lyricsState.lastIdx = -1;
  syncLyricsUI();
  if (state.lyricsOpen) renderLyricsPane();
}
function syncLyricsUI() {
  const btn = $('#lyricsBtn'), txt = $('#lyricsBtnTxt');
  if (!btn) return;
  btn.classList.toggle('on', state.lyricsOpen);
  const st = lyricsState.status;
  txt.textContent = st === 'loading' ? '가사 확인 중' : st === 'found' ? '가사보기' : st === 'none' ? '가사 없음' : '가사보기';
  btn.classList.toggle('dim', st === 'loading' || st === 'none' || st === 'idle');
}
function renderLyricsPane() {
  const body = $('#lyricsBody'), titleEl = $('#lyricsTitle');
  const song = currentSong();
  const st = lyricsState;
  body.innerHTML = '';
  body.scrollTop = 0;
  if (!song || st.key !== song.key || st.status === 'idle') {
    titleEl.textContent = '가사';
    body.innerHTML = '<div class="ly-msg">가사를 확인할 곡이 없어요</div>';
    return;
  }
  if (st.status === 'loading') { titleEl.textContent = '가사'; body.innerHTML = '<div class="ly-msg">가사를 불러오는 중…</div>'; return; }
  if (st.status === 'none') { titleEl.textContent = '가사'; body.innerHTML = '<div class="ly-msg">이 곡은 가사를 찾지 못했어요</div>'; return; }
  titleEl.textContent = `${st.title || song.title}${st.artist ? ' · ' + st.artist : ''}${st.synced ? ' · 싱크 가사' : ''}`;
  if (st.synced && st.lines.length) {
    const frag = document.createDocumentFragment();
    st.lines.forEach((ln, i) => {
      const div = document.createElement('div');
      div.className = 'ly-line';
      div.dataset.i = String(i);
      div.textContent = ln.text;
      frag.appendChild(div);
    });
    body.appendChild(frag);
    const sub = document.createElement('div');
    sub.className = 'ly-sub';
    sub.textContent = 'lrclib · 재생 시간에 맞춰 따라갑니다';
    body.appendChild(sub);
    lyricsState.lastIdx = -1;
    updateLyricsSync(currentTime());
  } else {
    const div = document.createElement('div');
    div.className = 'ly-plain';
    div.textContent = st.plain || st.lines.map((l) => l.text).join('\n');
    body.appendChild(div);
    const sub = document.createElement('div');
    sub.className = 'ly-sub';
    sub.textContent = 'lrclib';
    body.appendChild(sub);
  }
}
function currentTime() {
  try { return ytPlayer && playerReady ? (ytPlayer.getCurrentTime() || 0) : 0; } catch (e) { return 0; }
}
function updateLyricsSync(t) {
  const st = lyricsState;
  const body = $('#lyricsBody');
  if (!body || $('#lyricsPane').hidden) return;
  if (!st.synced || !st.lines.length) return;
  let idx = -1;
  for (let i = 0; i < st.lines.length; i++) { if (st.lines[i].t <= t + 0.25) idx = i; else break; }
  if (idx === st.lastIdx) return;
  st.lastIdx = idx;
  const prev = body.querySelector('.ly-line.on');
  if (prev) prev.classList.remove('on');
  if (idx >= 0) {
    const el = body.querySelector(`.ly-line[data-i="${idx}"]`);
    if (el) {
      el.classList.add('on');
      const target = el.offsetTop - body.clientHeight / 2 + el.clientHeight / 2;
      try { body.scrollTo({ top: Math.max(0, target), behavior: 'smooth' }); } catch (e) { body.scrollTop = Math.max(0, target); }
    }
  }
}
function toggleLyricsPane() {
  const song = currentSong();
  if (!song) { toast('먼저 곡을 재생해 주세요'); return; }
  if (!state.lyricsOpen && lyricsState.status === 'none' && lyricsState.key === song.key) toast('이 곡은 가사를 찾지 못했어요');
  state.lyricsOpen = !state.lyricsOpen;
  $('#lyricsPane').hidden = !state.lyricsOpen;
  if (state.lyricsOpen) renderLyricsPane();
  syncLyricsUI();
}

/* ============================================================
   검색 실행
   ============================================================ */
let searchSeq = 0;
function addRecentSearch(q) {
  const v = String(q || '').trim();
  if (!v) return;
  recentSearch = [v, ...recentSearch.filter((x) => x !== v)].slice(0, 8);
  saveJSON(LS.recentSearch, recentSearch);
  renderRecentSearch();
}
function renderRecentSearch() {
  const row = $('#recentSearchRow');
  if (!recentSearch.length) { row.hidden = true; row.innerHTML = ''; return; }
  row.hidden = false;
  row.innerHTML = `<span class="lbl">최근 검색</span>` + recentSearch.map((q) => `<button type="button" class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('');
}
function renderQuickChips() {
  $('#quickChips').innerHTML = QUICK.map((name) => `<button type="button" class="chip" data-q="${esc(name)}">${esc(name)}</button>`).join('');
}
async function runSearch(kind, query) {
  const q = String(query || '').trim();
  if (!q) return;
  const seq = ++searchSeq;
  state.searching = true;
  state.resultsKind = kind;
  state.resultsQuery = q;
  state.results = [];
  if (state.view !== 'results') setView('results', true); else { renderResults(); updateStatus(); }
  $('#searchBtn').disabled = true;
  try {
    let songs = [];
    if (kind === 'yt') {
      const items = await searchYouTubeDirect(q);
      songs = items.map(ytCandidateToSong);
    } else {
      songs = await searchItunes(q);
    }
    if (seq !== searchSeq) return;
    state.searching = false;
    state.results = songs;
    renderResults();
    updateStatus();
    addRecentSearch(q);
  } catch (e) {
    if (seq !== searchSeq) return;
    state.searching = false;
    state.results = [];
    renderResults();
    $('#statusLine').textContent = '검색에 실패했어요. 잠시 후 다시 시도해 주세요.';
  } finally {
    if (seq === searchSeq) $('#searchBtn').disabled = false;
  }
}
async function fetchOEmbed(id) {
  const watch = `https://www.youtube.com/watch?v=${id}`;
  try {
    const d = await getJSON(`https://www.youtube.com/oembed?url=${encodeURIComponent(watch)}&format=json`, 6000);
    if (d && d.title) return { title: d.title, author: d.author_name || 'YouTube' };
  } catch (e) {}
  try {
    const d = await getJSON(`https://noembed.com/embed?url=${encodeURIComponent(watch)}`, 6000);
    if (d && d.title && !d.error) return { title: d.title, author: d.author_name || 'YouTube' };
  } catch (e) {}
  return null;
}
async function playYouTubeUrl(id) {
  const seq = ++searchSeq;
  state.searching = false;
  $('#statusLine').textContent = '붙여넣은 링크를 준비하는 중…';
  let info = null;
  const ck = 'url:' + id;
  if (ytmap[ck]) info = { title: ytmap[ck].title, author: ytmap[ck].author };
  else info = await fetchOEmbed(id);
  if (seq !== searchSeq) return;
  if (info) { ytmap[ck] = { ...(ytmap[ck] || {}), title: info.title, author: info.author, ts: Date.now() }; saveJSON(LS.ytmap, ytmap); }
  const song = {
    key: 'yt:' + id, source: 'yt', title: info ? info.title : ('유튜브 영상 ' + id), artist: info ? info.author : 'YouTube',
    album: 'YouTube', artwork: ytThumb(id), durationSec: 0, videoId: id,
  };
  state.results = [song];
  state.resultsKind = 'url';
  state.resultsQuery = '';
  setView('results', true);
  updateStatus();
  playFromList(state.results, 0, { name: '붙여넣은 유튜브 링크' });
}
function submitSearch() {
  const v = $('#q').value.trim();
  if (!v) { $('#q').focus(); return; }
  const ytId = parseYouTubeInput(v);
  if (ytId) { playYouTubeUrl(ytId); return; }
  runSearch(state.mode, v);
}

/* ============================================================
   이벤트 연결
   ============================================================ */
function listArray(ctx) {
  if (ctx === 'results') return visibleResults();
  if (ctx === 'playlist') return playlist;
  if (ctx === 'favorites') return favorites;
  return recent;
}
function onListClick(ctx, e) {
  const btn = e.target.closest('[data-act]');
  const row = e.target.closest('.song');
  if (!row) return;
  const arr = listArray(ctx);
  const idx = Number(row.dataset.i);
  const song = arr[idx];
  if (!song || song.key !== row.dataset.key) return;
  if (btn) {
    e.stopPropagation();
    const act = btn.dataset.act;
    if (act === 'fav') { toggleFavorite(song); }
    else if (act === 'add') { addToPlaylist(song); }
    else if (act === 'up' || act === 'down') {
      const j = act === 'up' ? idx - 1 : idx + 1;
      if (j < 0 || j >= playlist.length) return;
      [playlist[idx], playlist[j]] = [playlist[j], playlist[idx]];
      savePlaylist();
      renderPlaylist();
      syncNowButtons();
      toast(act === 'up' ? '순서를 위로 옮겼어요' : '순서를 아래로 옮겼어요');
    } else if (act === 'remove') {
      playlist.splice(idx, 1);
      savePlaylist(); updateCounts(); renderPlaylist(); syncNowButtons();
      toast('플레이리스트에서 뺐어요');
    }
    return;
  }
  const listName = ctx === 'playlist' ? '내 플레이리스트'
    : ctx === 'favorites' ? '즐겨찾기'
      : ctx === 'recent' ? '최근 들은 곡'
        : (state.resultsKind === 'yt' ? '유튜브 검색' : state.resultsKind === 'url' ? '붙여넣은 유튜브 링크' : '검색 결과');
  playFromList(arr, idx, { name: listName });
}
function onListKey(e) {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const row = e.target.closest && e.target.closest('.song');
  if (row && e.target === row) { e.preventDefault(); row.click(); }
}

let plClearArmed = null;
function bindEvents() {
  const qInput = $('#q');
  qInput.addEventListener('input', updateClearBtn);
  qInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitSearch(); } });
  $('#clearQ').addEventListener('click', () => { qInput.value = ''; updateClearBtn(); qInput.focus(); });
  $('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); submitSearch(); });

  $$('.seg-btn').forEach((b) => b.addEventListener('click', () => {
    const mode = b.dataset.mode;
    if (state.mode === mode) return;
    state.mode = mode;
    $$('.seg-btn').forEach((x) => x.classList.toggle('on', x.dataset.mode === mode));
    qInput.placeholder = mode === 'yt' ? '유튜브에서 찾을 말을 입력하세요' : '가수나 노래 제목을 검색하세요';
    const v = qInput.value.trim();
    if (v && !parseYouTubeInput(v)) runSearch(mode, v);
  }));
  $('#filterChk').addEventListener('change', (e) => {
    state.filter = !!e.target.checked;
    saveSettings();
    if (state.view === 'results') { renderResults(); updateStatus(); }
  });
  $('#quickChips').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    qInput.value = b.dataset.q; updateClearBtn(); runSearch(state.mode, b.dataset.q);
  });
  $('#recentSearchRow').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    qInput.value = b.dataset.q; updateClearBtn(); runSearch(state.mode, b.dataset.q);
  });
  $$('.tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));

  const bindList = (sel, ctx) => {
    const el = $(sel);
    el.addEventListener('click', (e) => onListClick(ctx, e));
    el.addEventListener('keydown', onListKey);
  };
  bindList('#resultsList', 'results');
  bindList('#playlistList', 'playlist');
  bindList('#favoritesList', 'favorites');
  bindList('#recentList', 'recent');

  $('#playBtn').addEventListener('click', playPause);
  $('#miniPlay').addEventListener('click', (e) => { e.stopPropagation(); playPause(); });
  $('#nextBtn').addEventListener('click', nextTrack);
  $('#miniNext').addEventListener('click', (e) => { e.stopPropagation(); nextTrack(); });
  $('#prevBtn').addEventListener('click', prevTrack);
  $('#shuffleBtn').addEventListener('click', toggleShuffle);
  $('#repeatBtn').addEventListener('click', cycleRepeat);
  $('#qualityBtn').addEventListener('click', toggleQuality);
  $('#wakeBtn').addEventListener('click', toggleWakeLock);
  $('#lyricsBtn').addEventListener('click', toggleLyricsPane);
  $('#lyricsClose').addEventListener('click', () => { state.lyricsOpen = false; $('#lyricsPane').hidden = true; syncLyricsUI(); });
  $('#favBtn').addEventListener('click', () => { const s = currentSong(); if (s) toggleFavorite(s); });
  $('#addBtn').addEventListener('click', () => { const s = currentSong(); if (s) addToPlaylist(s); });
  $('#miniOpen').addEventListener('click', () => $('#dock').classList.add('open'));
  $('#miniBar').addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    $('#dock').classList.add('open');
  });
  $('#miniClose').addEventListener('click', () => $('#dock').classList.remove('open'));
  $('#ovPlay').addEventListener('click', () => {
    try {
      if (ytPlayer && playerReady) { ytPlayer.playVideo(); setOverlay('loading', '재생 준비 중…'); }
      else playPause();
    } catch (e) {}
  });
  $('#plPlayAll').addEventListener('click', () => {
    if (!playlist.length) { toast('플레이리스트가 비어 있어요'); return; }
    playFromList(playlist, 0, { name: '내 플레이리스트' });
  });
  $('#plShuffle').addEventListener('click', () => {
    if (!playlist.length) { toast('플레이리스트가 비어 있어요'); return; }
    playFromList(playlist, 0, { name: '내 플레이리스트', shuffle: true });
    toast('플레이리스트를 셔플로 재생해요');
  });
  $('#plClear').addEventListener('click', () => {
    if (!playlist.length) { toast('비울 곡이 없어요'); return; }
    const btn = $('#plClear');
    if (!plClearArmed) {
      btn.classList.add('armed'); btn.textContent = '정말 초기화?';
      plClearArmed = setTimeout(() => { plClearArmed = null; btn.classList.remove('armed'); btn.textContent = '초기화'; }, 6000);
    } else {
      clearTimeout(plClearArmed); plClearArmed = null;
      playlist = []; savePlaylist();
      btn.classList.remove('armed'); btn.textContent = '초기화';
      updateCounts(); renderPlaylist(); syncNowButtons();
      toast('플레이리스트를 비웠어요');
    }
  });

  const seek = $('#seek');
  seek.addEventListener('input', () => {
    seeking = true;
    const pct = Number(seek.value) / 10;
    seek.style.setProperty('--p', pct.toFixed(1) + '%');
    let dur = 0; try { dur = ytPlayer && playerReady ? (ytPlayer.getDuration() || 0) : 0; } catch (e) {}
    if (dur > 0) $('#tCur').textContent = fmtTime(dur * pct / 100);
  });
  seek.addEventListener('change', () => {
    let dur = 0; try { dur = ytPlayer && playerReady ? (ytPlayer.getDuration() || 0) : 0; } catch (e) {}
    if (dur > 0) { try { ytPlayer.seekTo(dur * (Number(seek.value) / 1000), true); } catch (e) {} }
    setTimeout(() => { seeking = false; }, 300);
  });

  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && state.wake && !wakeSentinel) {
      try {
        wakeSentinel = await navigator.wakeLock.request('screen');
        wakeSentinel.addEventListener('release', () => { wakeSentinel = null; });
      } catch (e) {}
    }
  });
  window.addEventListener('resize', () => { /* 데스크톱/모바일 전환 시 도크 상태 유지 */ });
}

/* ============================================================
   시작
   ============================================================ */
function boot() {
  const st = loadJSON(LS.settings, {}) || {};
  state.quality = st.quality === 'high' ? 'high' : 'low';
  state.filter = st.filter !== false;
  state.shuffle = !!st.shuffle;
  state.repeat = ['off', 'all', 'one'].includes(st.repeat) ? st.repeat : 'off';
  state.wake = false;
  $('#filterChk').checked = state.filter;

  const pl = loadJSON(LS.playlist, []); playlist = Array.isArray(pl) ? pl.filter((s) => s && s.key) : [];
  const fv = loadJSON(LS.favorites, []); favorites = Array.isArray(fv) ? fv.filter((s) => s && s.key) : [];
  const rc = loadJSON(LS.recent, []); recent = Array.isArray(rc) ? rc.filter((s) => s && s.key) : [];
  const rs = loadJSON(LS.recentSearch, []); recentSearch = Array.isArray(rs) ? rs.slice(0, 8) : [];
  const ym = loadJSON(LS.ytmap, {}); ytmap = (ym && typeof ym === 'object') ? ym : {};

  syncQualityUI(); syncShuffleUI(); syncRepeatUI(); syncWakeUI();
  renderQuickChips(); renderRecentSearch(); updateCounts();
  setView('results', true);
  updateClearBtn();
  bindEvents();
  initMediaSession();
  syncLyricsUI();

  // 지난번에 듣던 큐 복원 (자동 재생은 하지 않음)
  const sq = loadJSON(LS.queue, null);
  if (sq && Array.isArray(sq.songs) && sq.songs.length) {
    const order = Array.isArray(sq.order) ? sq.order.filter((i) => Number.isInteger(i) && i >= 0 && i < sq.songs.length) : [];
    if (order.length) {
      state.queue = sq.songs;
      state.order = order;
      state.orderPos = Math.min(Math.max(0, Number(sq.orderPos) || 0), order.length - 1);
      state.queueName = sq.name || '';
      const song = currentSong();
      if (song) {
        state.currentKey = song.key;
        updateNowPlayingUI(song);
        updatePlayButtons();
        syncRowStates();
        setOverlay('idle', '지난번에 듣던 곡이에요. 재생 버튼을 누르면 이어서 재생돼요');
        fetchLyricsFor(song);
      }
    }
  }

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // 확인용 디버그 핸들 (읽기 위주)
  window.__mmVersion = '1.3';
  window.__mmErrors = [];
  window.addEventListener('error', (e) => { try { window.__mmErrors.push(String((e && e.message) || e)); } catch (x) {} });
  window.addEventListener('unhandledrejection', (e) => { try { window.__mmErrors.push('rejection: ' + ((e && e.reason && e.reason.message) || e.reason)); } catch (x) {} });
  window.__mm = {
    state,
    get player() { return ytPlayer; },
    get playerReady() { return playerReady; },
    get lyrics() { return lyricsState; },
    get playlist() { return playlist; },
    get favorites() { return favorites; },
    get recent() { return recent; },
    get currentSong() { return currentSong(); },
    get visibleResults() { return visibleResults(); },
    runSearch, playFromList, resolveYouTube, searchItunes, searchYouTubeDirect, parseYouTubeInput,
    toggleFavorite, addToPlaylist, toggleLyricsPane, toggleQuality, toggleShuffle, cycleRepeat,
    nextTrack, prevTrack, playPause, startPlayback,
  };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
