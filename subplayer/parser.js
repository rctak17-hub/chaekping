/*
 * SubPlayer 자막 파서 (의존성 없는 순수 함수 모음)
 * - decodeBuffer: UTF-8(BOM 포함) 우선 → 실패 시 EUC-KR(CP949) 자동 판별, UTF-16 BOM도 지원
 * - parseSubtitle / parseSubtitleBuffer: .srt / .smi 자동 판별 및 파싱
 * - cleanSubtitleText: <br> 줄바꿈, <i>/<b>/<font>/{\an8} 제거, HTML 엔티티 디코딩
 * - findCueIndex: 현재 재생 시각(초)에 해당하는 대사 찾기 (이진 탐색)
 * - parseYouTubeId: 유튜브 주소(/watch, youtu.be, shorts, embed, live) · 11자리 ID 파싱
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SubParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- 인코딩 자동 판별 ---------- */

  function decodeBuffer(buffer) {
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
      return new TextDecoder('utf-8').decode(bytes);
    }
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
      return new TextDecoder('utf-16le').decode(bytes);
    }
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
      return new TextDecoder('utf-16be').decode(bytes);
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (e) {
      try {
        return new TextDecoder('euc-kr').decode(bytes);
      } catch (e2) {
        return new TextDecoder('utf-8').decode(bytes);
      }
    }
  }

  /* ---------- 태그·엔티티 정리 ---------- */

  var NAMED = {
    nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
    hellip: '…', middot: '·', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’'
  };

  function decodeEntities(s) {
    return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, function (m, body) {
      if (body.charAt(0) === '#') {
        var code = (body.charAt(1) === 'x' || body.charAt(1) === 'X')
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
        if (!isNaN(code) && code > 0 && code <= 0x10FFFF) {
          try { return String.fromCodePoint(code); } catch (e) { return m; }
        }
        return m;
      }
      var key = body.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(NAMED, key)) return NAMED[key];
      return m;
    });
  }

  function cleanSubtitleText(raw) {
    if (raw == null) return '';
    var s = String(raw).replace(/\r\n?/g, '\n');
    // 줄바꿈 태그를 먼저 개행으로
    s = s.replace(/<\s*br\s*\/?\s*>/gi, '\n');
    // ASS/SSA 위치·스타일 태그 {\an8} 등
    s = s.replace(/\{\\[^}]*\}/g, '');
    // <i>, <b>, <font color=...>, <P ...>, <span ...> 같은 태그 제거
    s = s.replace(/<\/?[a-zA-Z][^>]*>/g, '');
    // 엔티티 디코딩 (&nbsp; &amp; &#39; 등)
    s = decodeEntities(s);
    // 행마다 앞뒤 공백 정리, 빈 행 제거, 공백 여러 개를 하나로
    var lines = s.split('\n').map(function (line) {
      return line.replace(/[ \t\u00a0\u200b]+/g, ' ').trim();
    }).filter(function (line) { return line.length > 0; });
    return lines.join('\n').trim();
  }

  function hasHangul(s) {
    return /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F]/.test(s || '');
  }

  /* ---------- 시간 ---------- */

  // "00:01:02,500" / "0:01:02.5" / "01:02,500" → 초(소수)
  function parseSrtTime(str) {
    var m = String(str || '').trim().match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})$/);
    if (!m) return null;
    var h = m[1] ? parseInt(m[1], 10) : 0;
    var min = parseInt(m[2], 10);
    var sec = parseInt(m[3], 10);
    var ms = parseInt((m[4] + '000').slice(0, 3), 10);
    return h * 3600 + min * 60 + sec + ms / 1000;
  }

  function formatTime(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    sec = Math.floor(sec);
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    var ss = s < 10 ? '0' + s : String(s);
    if (h > 0) return h + ':' + (m < 10 ? '0' + m : m) + ':' + ss;
    return m + ':' + ss;
  }

  /* ---------- SRT ---------- */

  var SRT_TIME_RE = /^\s*((?:\d{1,3}:)?\d{1,2}:\d{1,2}[.,]\d{1,3})\s*-->\s*((?:\d{1,3}:)?\d{1,2}:\d{1,2}[.,]\d{1,3})(?:\s.*)?$/;

  function parseSrt(text) {
    var lines = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
    var cues = [];
    var i = 0;
    var n = lines.length;
    while (i < n) {
      var m = lines[i].match(SRT_TIME_RE);
      if (!m) { i++; continue; }
      var start = parseSrtTime(m[1]);
      var end = parseSrtTime(m[2]);
      i++;
      var textLines = [];
      while (i < n && !SRT_TIME_RE.test(lines[i])) {
        if (lines[i].trim() === '') break;
        // 줄 사이 빈 줄 없이 다음 블록 번호 + 시간이 이어지는 파일 대비
        if (/^\s*\d{1,6}\s*$/.test(lines[i]) && i + 1 < n && SRT_TIME_RE.test(lines[i + 1])) break;
        textLines.push(lines[i]);
        i++;
      }
      while (i < n && lines[i].trim() === '') i++;
      var cleaned = cleanSubtitleText(textLines.join('\n'));
      if (cleaned && start != null && end != null && end > start) {
        cues.push({ start: start, end: end, text: cleaned });
      }
    }
    cues.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    return cues;
  }

  /* ---------- SMI (SAMI) ---------- */

  function parseSmi(text) {
    var src = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var body = src;
    var bm = src.match(/<BODY[^>]*>([\s\S]*?)<\/BODY>/i);
    if (bm) body = bm[1];

    var re = /<SYNC\s+Start\s*=\s*["']?(\d+)["']?[^>]*>/gi;
    var entries = [];
    var m, lastIndex = 0, lastTime = null;
    while ((m = re.exec(body)) !== null) {
      if (lastTime !== null) {
        entries.push({ time: lastTime, chunk: body.slice(lastIndex, m.index) });
      }
      lastTime = parseInt(m[1], 10) / 1000;
      lastIndex = re.lastIndex;
    }
    if (lastTime !== null) entries.push({ time: lastTime, chunk: body.slice(lastIndex) });

    var parsed = entries.map(function (en) {
      var chunk = en.chunk;
      var parts = [];
      var pRe = /<P\b([^>]*)>([\s\S]*?)(?=<P\b|<\/(?:BODY|SAMI|SYNC)>|$)/gi;
      var pm;
      while ((pm = pRe.exec(chunk)) !== null) {
        var clean = cleanSubtitleText(pm[2]);
        if (clean) parts.push({ attrs: pm[1] || '', text: clean });
      }
      var text = '';
      if (parts.length) {
        var pick = null;
        for (var k = 0; k < parts.length; k++) {
          if (/KRCC|KOR|KO\b|한국/i.test(parts[k].attrs)) { pick = parts[k]; break; }
        }
        if (!pick) {
          for (var h = 0; h < parts.length; h++) {
            if (hasHangul(parts[h].text)) { pick = parts[h]; break; }
          }
        }
        if (!pick) pick = parts[0];
        text = pick.text;
      } else {
        // <P> 태그 없이 바로 적힌 자막도 처리
        text = cleanSubtitleText(chunk);
      }
      return { time: en.time, text: text };
    });

    var cues = [];
    for (var i = 0; i < parsed.length; i++) {
      var cur = parsed[i];
      if (!cur.text) continue; // &nbsp; 같은 비움 표시는 앞 대사의 끝 시각 역할
      var end = null;
      for (var j = i + 1; j < parsed.length; j++) {
        if (parsed[j].time > cur.time) { end = parsed[j].time; break; }
      }
      if (end == null) end = cur.time + 4;
      cues.push({ start: cur.time, end: end, text: cur.text });
    }
    cues.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    return cues;
  }

  /* ---------- 형식 판별·통합 파싱 ---------- */

  function detectFormat(text, filename) {
    var s = String(text || '');
    if (/<SAMI\b|<SYNC\s+Start\s*=/i.test(s)) return 'smi';
    if (/-->/m.test(s)) return 'srt';
    if (/\.smi$/i.test(filename || '')) return 'smi';
    if (/\.srt$/i.test(filename || '')) return 'srt';
    return 'srt';
  }

  function parseSubtitle(text, filename) {
    var fmt = detectFormat(text, filename);
    var cues = fmt === 'smi' ? parseSmi(text) : parseSrt(text);
    return { format: fmt, cues: cues };
  }

  function parseSubtitleBuffer(buffer, filename) {
    return parseSubtitle(decodeBuffer(buffer), filename);
  }

  /* ---------- 현재 시각 대사 찾기 ---------- */

  function findCueIndex(cues, t) {
    if (!cues || !cues.length) return -1;
    var lo = 0, hi = cues.length - 1, ans = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (cues[mid].start <= t) { ans = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    for (var i = ans; i >= 0 && i > ans - 32; i--) {
      if (cues[i].start <= t && t < cues[i].end) return i;
    }
    return -1;
  }

  /* ---------- 유튜브 주소 파싱 ---------- */

  var YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

  function parseYouTubeId(input) {
    if (!input) return null;
    var s = String(input).trim();
    if (!s) return null;
    if (YT_ID_RE.test(s)) return s;
    var urlStr = /^https?:\/\//i.test(s) ? s : 'https://' + s;
    var u;
    try { u = new URL(urlStr); } catch (e) { u = null; }
    if (u) {
      var host = u.hostname.replace(/^(www|m|music)\./i, '').toLowerCase();
      if (host === 'youtu.be') {
        var seg = u.pathname.split('/').filter(Boolean)[0] || '';
        return YT_ID_RE.test(seg) ? seg : null;
      }
      if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        var v = u.searchParams.get('v');
        if (v && YT_ID_RE.test(v)) return v;
        var mm = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
        if (mm) return mm[1];
      }
      return null;
    }
    var m2 = s.match(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})(?:[^A-Za-z0-9_-]|$)/);
    return m2 ? m2[1] : null;
  }

  return {
    decodeBuffer: decodeBuffer,
    cleanSubtitleText: cleanSubtitleText,
    decodeEntities: decodeEntities,
    parseSrtTime: parseSrtTime,
    formatTime: formatTime,
    parseSrt: parseSrt,
    parseSmi: parseSmi,
    detectFormat: detectFormat,
    parseSubtitle: parseSubtitle,
    parseSubtitleBuffer: parseSubtitleBuffer,
    findCueIndex: findCueIndex,
    parseYouTubeId: parseYouTubeId
  };
});
