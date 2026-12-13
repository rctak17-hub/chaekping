/* =========================================================
   KBO 승부 시뮬레이터
   데이터: KBO 공식 기록실 2026 정규시즌 (data.js)
   ========================================================= */
(function () {
  'use strict';

  var D = window.KBO_DATA;
  if (!D) {
    document.body.innerHTML = '<p style="padding:24px;color:#ddd">데이터를 불러오지 못했습니다.</p>';
    return;
  }

  /* ---------------- 기본 데이터 ---------------- */
  var TEAMS = D.teams, TB = {}, TEAM_LIST = TEAMS.map(function (t) { TB[t.code] = t; return t; });
  var HIT = {}, PIT = {};
  D.hitters.forEach(function (h) { (HIT[h.team] || (HIT[h.team] = [])).push(h); });
  D.pitchers.forEach(function (p) { (PIT[p.team] || (PIT[p.team] = [])).push(p); });
  Object.keys(HIT).forEach(function (k) { HIT[k].sort(function (a, b) { return b.pa - a.pa; }); });
  Object.keys(PIT).forEach(function (k) { PIT[k].sort(function (a, b) { return b.ip - a.ip; }); });

  var HIT_BY_PID = {}; D.hitters.forEach(function (h) { HIT_BY_PID[h.pid] = h; });
  var PIT_BY_PID = {}; D.pitchers.forEach(function (p) { PIT_BY_PID[p.pid] = p; });
  var YEAR = (D.meta.season || '2026').slice(0, 4);

  var OUTCOMES = ['안타', '2루타', '3루타', '홈런', '볼넷', '삼진', '땅볼', '뜬공'];
  var HIT_OUT = { '안타': 1, '2루타': 2, '3루타': 3, '홈런': 4 };
  var LABEL = { '안타': '안타', '2루타': '2루타', '3루타': '3루타', '홈런': '홈런', '볼넷': '볼넷', '삼진': '삼진', '땅볼': '땅볼 아웃', '뜬공': '뜬공 아웃' };
  var AB_OUT = { '안타': 1, '2루타': 1, '3루타': 1, '홈런': 1, '삼진': 1, '땅볼': 1, '뜬공': 1 };

  /* ---------------- 유틸 ---------------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]; }); }
  function r3(x) { return (Math.round(x * 1000) / 1000).toFixed(3); }
  function rate(x) { if (!isFinite(x)) return '-'; var s = x.toFixed(3); return x >= 1 ? s : s.slice(1); }
  function pct1(x) { return (x * 100).toFixed(1) + '%'; }
  function nf(n) { return Number(n).toLocaleString('ko-KR'); }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  var rnd = Math.random;

  /* ---------------- 상태 ---------------- */
  function defaultLineup(code) {
    var hs = HIT[code].slice(0, 9);
    var byOps = hs.slice().sort(function (a, b) { return b.ops - a.ops; });
    var order = [1, 2, 0, 3, 4, 5, 6, 7, 8];
    return order.map(function (i) { return byOps[i]; }).filter(Boolean).map(function (h) { return h.pid; });
  }
  function defaultStarter(code) {
    var sp = PIT[code].filter(function (p) { return p.role === 'SP'; })
      .sort(function (a, b) { return (a.era || 9) - (b.era || 9) || b.ip - a.ip; });
    return (sp[0] || PIT[code][0]).pid;
  }
  function defaultBullpen(code) {
    var pool = PIT[code].filter(function (p) { return p.role === 'RP' && p.ip >= 20; });
    if (pool.length < 3) pool = PIT[code].filter(function (p) { return p.role === 'RP'; });
    var rp = pool.sort(function (a, b) { return (a.era || 9) - (b.era || 9); });
    var cl = PIT[code].filter(function (p) { return p.role === 'CL'; }).sort(function (a, b) { return b.sv - a.sv; })[0];
    var list = rp.slice(0, 3).map(function (p) { return p.pid; });
    if (cl && list.indexOf(cl.pid) < 0) list.push(cl.pid);
    if (!list.length) list = PIT[code].slice(0, 2).map(function (p) { return p.pid; });
    return list;
  }

  var S = {
    mode: 1,
    away: 'SK', home: 'SS',
    lineup: {}, starter: {}, bullpen: {},
    autoPen: true,
    g: null, plate: null,
    record: {},      // "AWAY-HOME" -> {aw, hw, d, ar, hr}
    teamStats: {},   // team code -> counts
    batStats: {},    // pid -> current game stats
    keyPid: {},
    timers: { auto: null, multi: null },
    running: false
  };

  function rec() {
    var k = S.away + '-' + S.home;
    if (!S.record[k]) S.record[k] = { aw: 0, hw: 0, d: 0, ar: 0, hr: 0, games: 0 };
    return S.record[k];
  }
  function ts(code) {
    if (!S.teamStats[code]) S.teamStats[code] = { pa: 0, ab: 0, h: 0, bb: 0, hr: 0, r: 0, tb: 0, sf: 0, games: 0, rpg: 0 };
    return S.teamStats[code];
  }

  /* ---------------- 확률 모형 ---------------- */
  var probCache = {};
  function probabilities(b, p) {
    var key = b.pid + '_' + (p ? p.pid : 'x');
    if (probCache[key]) return probCache[key];
    var L = D.league, PL = D.pitcherLeague;
    var pa = Math.max(b.pa, 1);
    var s = (b.h - b.b2 - b.b3 - b.hr) / pa,
      d = b.b2 / pa, t = b.b3 / pa, hr = b.hr / pa,
      bb = (b.bb + b.hbp) / pa, so = b.so / pa;

    if (p) {
      var tbf = Math.max(p.tbf, 1);
      var kf = (p.so / tbf) / PL.k;
      var bf = ((p.bb + p.hbp) / tbf) / PL.bb;
      var hf = (p.hr / tbf) / PL.hr;
      var af = (p.h / tbf) / PL.hit;
      so *= Math.pow(clamp(kf, 0.45, 1.9), 0.55);
      bb *= Math.pow(clamp(bf, 0.45, 2.0), 0.50);
      hr *= Math.pow(clamp(hf, 0.25, 2.4), 0.70);
      var fh = Math.pow(clamp(af, 0.62, 1.50), 0.55);
      s *= fh; d *= fh; t *= fh;
      // 좌/우 상성
      var adv = 0;
      if (b.bat === '좌' && p.throw === '좌') adv = -1;
      else if (b.bat === '좌' && p.throw === '우') adv = 1;
      else if (b.bat === '우' && p.throw === '우') adv = -1;
      else if (b.bat === '우' && p.throw === '좌') adv = 1;
      if (adv === 1) { s *= 1.035; d *= 1.045; t *= 1.03; hr *= 1.05; so *= 0.97; }
      else if (adv === -1) { s *= 0.97; d *= 0.965; t *= 0.98; hr *= 0.95; so *= 1.04; }
    }

    var out = 1 - (s + d + t + hr + bb + so);
    if (out < 0.06) { var f = (1 - 0.06) / (s + d + t + hr + bb + so); s *= f; d *= f; t *= f; hr *= f; bb *= f; so *= f; out = 0.06; }
    var gbShare = clamp(0.50 - 0.55 * ((b.slg || 0.4) - 0.40), 0.27, 0.66);
    var pr = {
      '안타': s, '2루타': d, '3루타': t, '홈런': hr, '볼넷': bb, '삼진': so,
      '땅볼': out * gbShare, '뜬공': out * (1 - gbShare)
    };
    var sum = 0; OUTCOMES.forEach(function (k) { sum += pr[k]; });
    OUTCOMES.forEach(function (k) { pr[k] = pr[k] / sum; });
    probCache[key] = pr;
    return pr;
  }
  function roll(pr) {
    var r = rnd(), acc = 0;
    for (var i = 0; i < OUTCOMES.length; i++) { acc += pr[OUTCOMES[i]]; if (r <= acc) return OUTCOMES[i]; }
    return OUTCOMES[OUTCOMES.length - 1];
  }

  /* ---------------- 경기 객체 ---------------- */
  function newGame(light) {
    var away = S.away, home = S.home;
    var g = {
      away: away, home: home,
      inning: 1, half: 'T', outs: 0,
      bases: [null, null, null],
      runs: { away: [], home: [] },
      total: { away: 0, home: 0 },
      hits: { away: 0, home: 0 },
      idx: { away: 0, home: 0 },
      pitcher: { away: PIT_BY_PID[S.starter[away]], home: PIT_BY_PID[S.starter[home]] },
      pstat: {}, pUsed: { away: [], home: [] }, penIdx: { away: 0, home: 0 },
      log: [], finished: false, draw: false, autoPen: S.autoPen,
      light: !!light
    };
    g.pstat[g.pitcher.away.pid] = { outs: 0, h: 0, bb: 0, so: 0, r: 0, np: 0, bf: 0 };
    g.pstat[g.pitcher.home.pid] = { outs: 0, h: 0, bb: 0, so: 0, r: 0, np: 0, bf: 0 };
    g.pUsed.away.push(g.pitcher.away.pid); g.pUsed.home.push(g.pitcher.home.pid);
    return g;
  }
  function sideName(g, side) { return side === 'away' ? g.away : g.home; }
  function teamLabel(g, side) { return TB[sideName(g, side)].name + ' (' + YEAR + ')'; }
  function batSide(g) { return g.half === 'T' ? 'away' : 'home'; }
  function defSide(g) { return g.half === 'T' ? 'home' : 'away'; }

  function makePlate(g) {
    var side = batSide(g), def = defSide(g);
    var order = g.idx[side] % 9;
    var batter = HIT_BY_PID[S.lineup[sideName(g, side)][order]];
    var pitcher = g.pitcher[def];
    return {
      side: side, def: def, batter: batter, pitcher: pitcher, order: order + 1,
      probs: probabilities(batter, pitcher), result: null
    };
  }

  function mkRunner(b) { return { pid: b.pid, name: b.name }; }

  function applyOutcome(g, o, batter) {
    var b1 = g.bases[0], b2 = g.bases[1], b3 = g.bases[2];
    var n1 = null, n2 = null, n3 = null;
    var runs = 0, dp = false;

    if (o === '안타') {
      if (b3) { if (rnd() < 0.98) runs++; else n3 = b3; }
      if (b2) { if (rnd() < 0.70) runs++; else n3 = b2; }
      if (b1) { if (rnd() < 0.27 && !n3) n3 = b1; else if (!n2) n2 = b1; }
      n1 = mkRunner(batter);
    } else if (o === '2루타') {
      if (b3) runs++;
      if (b2) { if (rnd() < 0.85) runs++; else n3 = b2; }
      if (b1) { if (rnd() < 0.48) runs++; else if (!n3) n3 = b1; }
      n2 = mkRunner(batter);
    } else if (o === '3루타') {
      runs += (b3 ? 1 : 0) + (b2 ? 1 : 0) + (b1 ? 1 : 0);
      n3 = mkRunner(batter);
    } else if (o === '홈런') {
      runs += 1 + (b1 ? 1 : 0) + (b2 ? 1 : 0) + (b3 ? 1 : 0);
    } else if (o === '볼넷') {
      if (b1 && b2 && b3) runs++;
      n1 = mkRunner(batter);
      n2 = b1 || b2;
      n3 = b1 ? (b2 || b3) : b3;
    } else if (o === '삼진') {
      g.outs++; n1 = b1; n2 = b2; n3 = b3;
    } else if (o === '땅볼') {
      if (b1 && g.outs <= 1 && rnd() < 0.12) {
        g.outs += 2; dp = true; n2 = b2;
        if (b3) { if (rnd() < 0.50) runs++; else n3 = b3; }
      } else {
        g.outs++;
        if (b3) { if (rnd() < 0.62) runs++; else n3 = b3; }
        if (b2) { if (rnd() < 0.30 && !n3) n3 = b2; else if (!n2) n2 = b2; }
        if (b1) { if (rnd() < 0.85 && !n2) n2 = b1; else if (!n1) n1 = b1; }
      }
    } else {
      g.outs++; n1 = b1; n2 = b2; n3 = b3;
      if (b3 && g.outs < 3 && rnd() < 0.63) { runs++; n3 = null; }
      if (b2 && g.outs < 3 && !n3 && rnd() < 0.25) { n3 = b2; n2 = null; }
    }
    g.bases = [n1, n2, n3];
    return { runs: runs, dp: dp };
  }

  function addRuns(g, side, n) {
    if (!n) return;
    var i = g.inning - 1;
    g.runs[side][i] = (g.runs[side][i] || 0) + n;
    g.total[side] += n;
  }

  function advance(g, plate, live) {
    var o = roll(plate.probs);
    var b = plate.batter;
    var outsBefore = g.outs;
    var st = applyOutcome(g, o, b);
    var isH = !!HIT_OUT[o];
    if (isH) g.hits[plate.side]++;
    addRuns(g, plate.side, st.runs);

    // 누적 팀 지표
    var t = ts(sideName(g, plate.side));
    t.pa++; if (AB_OUT[o]) t.ab++;
    if (isH) { t.h++; t.tb += HIT_OUT[o]; }
    if (o === '볼넷') t.bb++;
    if (o === '홈런') t.hr++;
    t.r += st.runs;
    if (o === '뜬공' && st.runs > 0) t.sf++;

    // 투수 기록
    var ps = g.pstat[plate.pitcher.pid];
    if (ps) {
      ps.np += 3 + Math.floor(rnd() * 4); ps.bf++;
      if (isH) ps.h++;
      if (o === '볼넷') ps.bb++;
      if (o === '삼진') ps.so++;
      ps.r += st.runs;
      ps.outs += (g.outs - outsBefore);
    }

    // 타자 기록(라이브 경기만)
    if (live) {
      var bs = S.batStats[b.pid] || (S.batStats[b.pid] = { pa: 0, ab: 0, h: 0, bb: 0, hr: 0, rbi: 0, r: 0, so: 0, tb: 0, res: [] });
      bs.pa++; if (AB_OUT[o]) bs.ab++;
      if (isH) { bs.h++; bs.tb += HIT_OUT[o]; }
      if (o === '볼넷') bs.bb++;
      if (o === '홈런') bs.hr++;
      if (o === '삼진') bs.so++;
      bs.rbi += st.runs;
      bs.res.push(LABEL[o]);
    }

    g.idx[plate.side]++;
    plate.result = { o: o, runs: st.runs, dp: st.dp, outs: Math.min(g.outs, 3) };
    g.last = plate;

    if (live) {
      if (st.runs > 0) {
        // 득점한 주자 계산은 생략, 득점 수로 표시
      }
      var txt = descPlay(plate, st, g);
      g.log.push({ inn: halfLabel(g), text: txt });
      if (g.log.length > 200) g.log.shift();
    }

    autoBullpen(g, plate.def);

    if (g.outs >= 3) { endHalf(g); return plate; }
    if (g.half === 'B' && g.inning >= 9 && g.total.home > g.total.away) { finishGame(g); return plate; }
    return plate;
  }

  function descPlay(plate, st, g) {
    var b = plate.batter, o = plate.result.o;
    var name = '<b>' + esc(b.name) + '</b> ';
    var tail = '';
    if (o === '홈런') tail = st.runs === 4 ? '만루 홈런!' : (st.runs === 1 ? '솔로 홈런!' : st.runs + '점 홈런!');
    else if (o === '볼넷') tail = st.runs ? '밀어내기 ' + st.runs + '점!' : '볼넷';
    else if (o === '삼진') tail = '삼진 아웃';
    else if (o === '땅볼') tail = st.dp ? '병살타!' : (st.runs ? '땅볼 ' + st.runs + '점!' : '땅볼 아웃');
    else if (o === '뜬공') tail = st.runs ? '희생플라이 ' + st.runs + '점!' : '뜬공 아웃';
    else tail = o + (st.runs ? ' · ' + st.runs + '점 득점!' : '');
    return name + tail;
  }

  function endHalf(g) {
    g.outs = 0; g.bases = [null, null, null];
    if (g.half === 'T') {
      if (g.inning >= 9 && g.total.home > g.total.away) return finishGame(g);
      g.half = 'B';
    } else {
      var a = g.total.away, h = g.total.home;
      if (g.inning >= 9 && a !== h) return finishGame(g);
      if (g.inning >= 12) { g.draw = true; return finishGame(g); }
      g.inning++; g.half = 'T';
    }
  }

  function finishGame(g) {
    if (g.finished) return;
    g.finished = true;
    commitGame(g);
  }

  function commitGame(g) {
    var r = rec();
    r.games++;
    r.ar += g.total.away; r.hr += g.total.home;
    if (g.total.away === g.total.home) r.d++;
    else if (g.total.away > g.total.home) r.aw++;
    else r.hw++;
    ts(g.away).games++; ts(g.home).games++;
  }

  function autoBullpen(g, side) {
    if (!g.autoPen) return;
    var pitcher = g.pitcher[side];
    var ps = g.pstat[pitcher.pid];
    if (!ps) return;
    var runsAllowed = ps.r;
    var team = sideName(g, side);
    var pen = (S.bullpen[team] || []).map(function (pid) { return PIT_BY_PID[pid]; }).filter(Boolean);
    var avail = pen.filter(function (p) { return g.pUsed[side].indexOf(p.pid) < 0; });
    if (!avail.length) return;
    var need = false;
    if (g.inning >= 5 && pitcher.role === 'SP' && (ps.np >= 92 || runsAllowed >= 5)) need = true;
    if (g.inning >= 8 && pitcher.role !== 'CL' && (ps.np >= 60 || runsAllowed >= 4)) need = true;
    if (!need) return;
    var next = avail[0];
    // 마무리는 9회 리드 상황에서
    var closer = avail.filter(function (p) { return p.role === 'CL'; })[0];
    if (closer && g.inning >= 9) next = closer;
    changePitcher(g, side, next, '자동');
  }

  function changePitcher(g, side, p, how) {
    if (g.pUsed[side].indexOf(p.pid) >= 0) return false;
    g.pitcher[side] = p;
    g.pUsed[side].push(p.pid);
    if (!g.pstat[p.pid]) g.pstat[p.pid] = { outs: 0, h: 0, bb: 0, so: 0, r: 0, np: 0, bf: 0 };
    if (!g.light) g.log.push({ inn: halfLabel(g), text: '<b>' + esc(p.name) + '</b> 투수 교체 (' + (how || '감독') + ')' });
    return true;
  }

  function halfLabel(g) { return g.inning + '회' + (g.half === 'T' ? '초' : '말'); }

  /* ---------------- 렌더 ---------------- */
  function teamColor(code) { return TB[code].bar; }

  function renderScore() {
    var g = S.g, maxInn = Math.max(9, g.finished ? g.inning : g.inning);
    var bs = batSide(g);
    var html = '<thead><tr><th></th>';
    for (var i = 1; i <= maxInn; i++) html += '<th' + (i === g.inning && !g.finished ? ' style="color:#e5b84b"' : '') + '>' + i + '</th>';
    html += '<th class="rcol">R</th><th class="rcol">H</th></tr></thead><tbody>';

    ['away', 'home'].forEach(function (side) {
      var code = sideName(g, side), tm = TB[code];
      html += '<tr><th class="score-team"><i class="tbar" style="background:' + tm.bar + '"></i><span class="' + (side === bs && !g.finished ? 'batting' : '') + '">' + esc(tm.name) + ' <span class="yr">(' + YEAR + ')</span></span></th>';
      for (var i = 1; i <= maxInn; i++) {
        var played = side === 'away'
          ? (i < g.inning || i === g.inning)
          : (i < g.inning || (i === g.inning && g.half === 'B'));
        var v = g.runs[side][i - 1];
        var live = (side === bs && i === g.inning && !g.finished);
        html += '<td class="inning-cell' + (live ? ' live-cell' : '') + (played ? '' : ' blank') + '">' + (played ? (v || 0) : '·') + '</td>';
      }
      html += '<td class="rcol">' + g.total[side] + '</td><td class="rcol">' + g.hits[side] + '</td></tr>';
    });
    html += '</tbody>';
    $('scoreTable').innerHTML = html;
    var state = g.finished
      ? (g.draw ? '무승부 · ' + g.total.away + ' : ' + g.total.home : '경기 종료 · ' + g.total.away + ' : ' + g.total.home)
      : (g.inning === 1 && g.half === 'T' && g.outs === 0 && g.total.away + g.total.home === 0 && !S.plate ? '경기 전' : '진행 중 · ' + halfLabel(g));
    $('scoreState').textContent = state;
    $('scoreTitle').textContent = '1경기 · ' + TB[g.home].name + ' (' + YEAR + ') 홈';
  }

  function renderDiamond() {
    var g = S.g, names = ['base1', 'base2', 'base3'];
    for (var i = 0; i < 3; i++) {
      var run = g.bases[i];
      var base = $(names[i]);
      var lab = $('rn' + (i + 1));
      if (run) {
        base.classList.add('on');
        lab.classList.add('on');
        lab.textContent = run.name;
      } else {
        base.classList.remove('on');
        lab.classList.remove('on');
        lab.textContent = '';
      }
    }
    $('innLabel').textContent = g.finished ? (g.draw ? '무승부' : '경기 종료') : halfLabel(g);
    var dots = $('outsDots').children;
    for (var k = 0; k < 3; k++) dots[k].className = k < g.outs ? 'on' : '';
  }

  function renderAtBat() {
    var g = S.g, p = S.plate;
    if (!p) return;
    var code = sideName(g, p.side), tm = TB[code];
    $('abDot').style.background = tm.color;
    $('abTeam').textContent = tm.name + ' (' + YEAR + ') ' + p.order + '번 타자 · vs ' + p.pitcher.name + ' (' + p.pitcher.throw + '투)';
    $('abName').textContent = p.batter.name;
    var bs = S.batStats[p.batter.pid];
    var res = bs && bs.res.length ? bs.res.join(', ') : '—';
    $('abToday').innerHTML = '오늘: <b>' + (bs ? bs.res.length + '타석 ' : '') + esc(res) + '</b>';

    var html = '';
    OUTCOMES.forEach(function (k) {
      var v = p.probs[k] * 100;
      var on = p.result && p.result.o === k ? ' on' : '';
      html += '<div class="prob' + on + '"><span class="lbl">' + k + '</span>' +
        '<span class="tr"><i class="fill" style="width:' + Math.max(1.4, Math.min(100, v * 1.7)).toFixed(1) + '%"></i></span>' +
        '<span class="val">' + v.toFixed(1) + '%</span></div>';
    });
    $('probs').innerHTML = html;

    var rc = $('resultCard');
    if (p.result) {
      rc.classList.remove('empty');
      $('rcMain').textContent = p.result.o === '땅볼' ? (p.result.dp ? '병살타' : '땅볼') : (p.result.o === '뜬공' ? '뜬공' : p.result.o);
      var sub = [];
      if (p.result.runs > 0) sub.push(p.result.runs + '점 득점!');
      if (p.result.dp) sub.push('2아웃');
      sub.push((p.result.outs != null ? p.result.outs : g.outs) + '아웃');
      $('rcSub').textContent = sub.join(' · ');
    } else {
      rc.classList.add('empty');
      $('rcMain').textContent = p ? '타석 준비' : '경기 시작';
      $('rcSub').textContent = '다음 타석 버튼으로 진행';
    }
  }

  function renderRecord() {
    var r = rec(), g = S.g;
    var aName = TB[S.away].name, hName = TB[S.home].name;
    $('recGames').textContent = '총 ' + nf(r.games) + '경기';
    $('recAwayName').textContent = aName;
    $('recHomeName').textContent = hName;
    $('recAwareDot').style.background = TB[S.away].color;
    $('recHomeDot').style.background = TB[S.home].color;
    $('recAwayW').textContent = r.aw;
    $('recHomeW').textContent = r.hw;
    $('recDraw').textContent = r.d;
    var gp = r.games || 1;
    var ap = r.games ? (r.aw / r.games) : 0, hp = r.games ? (r.hw / r.games) : 0;
    $('recAwayP').textContent = r.games ? (ap * 100).toFixed(1) + '%' : '0.0%';
    $('recHomeP').textContent = r.games ? (hp * 100).toFixed(1) + '%' : '0.0%';
    $('recAwayRpg').textContent = (r.ar / gp).toFixed(2);
    $('recHomeRpg').textContent = (r.hr / gp).toFixed(2);
    var tot = (r.aw + r.hw + r.d) || 1;
    $('recBarA').style.background = TB[S.away].bar;
    $('recBarB').style.background = TB[S.home].bar;
    $('recBarA').style.width = (r.aw / tot * 100) + '%';
    $('recBarB').style.width = ((r.hw + r.d) / tot * 100) + '%';
  }

  function renderMetrics() {
    var a = ts(S.away), h = ts(S.home);
    $('mAwayShort').textContent = TB[S.away].name;
    $('mHomeShort').textContent = TB[S.home].name;
    $('metricsNote').textContent = nf(Math.max(a.games, h.games)) + '경기';
    function rt(t, key) { return t[key] || 0; }
    function avg(t) { return t.ab ? t.h / t.ab : 0; }
    function obp(t) { var d = t.ab + t.bb + t.sf; return d ? (t.h + t.bb) / d : 0; }
    function slg(t) { return t.ab ? t.tb / t.ab : 0; }
    function rpg(t) { return t.games ? t.r / t.games : 0; }
    function hpg(t) { return t.games ? t.hr / t.games : 0; }

    var rows = [
      ['타율', rate(avg(a)), rate(avg(h)), avg(a), avg(h), true],
      ['출루율', rate(obp(a)), rate(obp(h)), obp(a), obp(h), true],
      ['장타율', rate(slg(a)), rate(slg(h)), slg(a), slg(h), true],
      ['OPS', rate(obp(a) + slg(a)), rate(obp(h) + slg(h)), obp(a) + slg(a), obp(h) + slg(h), true],
      ['경기당 득점', rpg(a).toFixed(2), rpg(h).toFixed(2), rpg(a), rpg(h), false],
      ['경기당 홈런', hpg(a).toFixed(2), hpg(h).toFixed(2), hpg(a), hpg(h), false]
    ];
    var html = '';
    rows.forEach(function (row) {
      var va = row[3], vh = row[4];
      var mx = Math.max(va, vh, 0.0001) * 1.05;
      var wa = Math.min(50, va / mx * 50), wh = Math.min(50, vh / mx * 50);
      html += '<div class="m-row"><span class="ml">' + row[0] + '</span>' +
        '<span class="mv a" style="color:' + TB[S.away].bar + '">' + row[1] + '</span>' +
        '<span class="mbar"><i class="mid"></i><i class="l" style="width:' + wa.toFixed(1) + '%;background:' + TB[S.away].bar + '"></i>' +
        '<i class="r" style="width:' + wh.toFixed(1) + '%;background:' + TB[S.home].bar + '"></i></span>' +
        '<span class="mv b" style="color:' + TB[S.home].bar + '">' + row[2] + '</span></div>';
    });
    // 경기당 득점/홈런은 0일 때도 보이게
    $('metricsRows').innerHTML = html;
  }

  function keyPidFor(code) {
    if (S.keyPid[code] && HIT_BY_PID[S.keyPid[code]]) return S.keyPid[code];
    var pool = HIT[code].filter(function (h) { return h.pa >= 150; });
    if (!pool.length) pool = HIT[code].slice(0, 5);
    pool.sort(function (a, b) { return b.ops - a.ops || b.pa - a.pa; });
    S.keyPid[code] = pool[0].pid;
    return pool[0].pid;
  }

  function renderKey() {
    var g = S.g;
    var side = S.plate ? S.plate.side : batSide(g);
    var code = sideName(g, side);
    var pid = keyPidFor(code);
    var kp = HIT_BY_PID[pid];
    var bs = S.batStats[pid] || { pa: 0, ab: 0, h: 0, bb: 0, hr: 0, rbi: 0, r: 0, so: 0, tb: 0, res: [] };
    var games = (kp.g || 1) + (bs.pa > 0 ? 1 : 0);
    var f = 144 / games;
    var AB = kp.ab + bs.ab, H = kp.h + bs.h, BB = kp.bb + bs.bb, HBP = kp.hbp, SF = kp.sf;
    var tbase = (kp.h + 2 * kp.b2 + 3 * kp.b3 + 4 * kp.hr) + bs.tb;
    var av = AB ? H / AB : 0;
    var obp = (AB + BB + HBP + SF) ? (H + BB + HBP) / (AB + BB + HBP + SF) : 0;
    var slg = AB ? tbase / AB : 0;
    $('keyName').textContent = kp.name;
    $('keySub').textContent = TB[code].name + ' · 144경기 환산 시즌 페이스 · 시뮬 ' + bs.pa + '타석 반영';
    var stats = [
      ['타율', rate(av), true], ['홈런', Math.round((kp.hr + bs.hr) * f), false], ['타점', Math.round((kp.rbi + bs.rbi) * f), false],
      ['OPS', rate(obp + slg), true], ['안타', Math.round(H * f), false], ['득점', Math.round((kp.r + bs.r) * f), false],
      ['볼넷', Math.round(BB * f), false], ['삼진', Math.round((kp.so + bs.so) * f), false]
    ];
    var html = '';
    stats.forEach(function (s) {
      html += '<div class="kbox"><div class="kl">' + s[0] + '</div><div class="kv' + (s[2] ? ' gold' : '') + '">' + s[1] + '</div></div>';
    });
    $('keyGrid').innerHTML = html;
    var chips = '<span>오늘 ' + bs.res.length + '타석</span>';
    if (!bs.res.length) chips += '<span class="chip out">타석 없음</span>';
    bs.res.forEach(function (r) {
      var cls = (r === '안타' || r === '2루타' || r === '3루타' || r === '홈런') ? ' hit' : (/아웃|삼진/.test(r) ? ' out' : '');
      chips += '<span class="chip' + cls + '">' + r + '</span>';
    });
    $('keyToday').innerHTML = chips;
  }

  function renderLog() {
    var g = S.g;
    var last = g.log[g.log.length - 1];
    if (!last) {
      $('logInning').textContent = '경기 전';
      $('logText').textContent = '라인업과 투수를 정하고 시뮬레이션을 시작하세요.';
      return;
    }
    $('logInning').textContent = last.inn;
    $('logText').innerHTML = last.text;
  }

  function renderAll() {
    renderScore(); renderDiamond(); renderAtBat(); renderRecord();
    renderMetrics(); renderKey(); renderLog(); syncButtons();
  }

  function syncButtons() {
    var g = S.g, over = !g || g.finished;
    ['btnPA', 'btnInning', 'btnEnd', 'btnPit'].forEach(function (id) { $(id).disabled = over; });
    $('btnAuto').textContent = S.timers.auto ? '❚❚ 일시정지' : '▶ 자동 재생';
  }

  /* ---------------- 선수자료 기준일 · 새로고침 ---------------- */
  var lastChecked = null;
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtWhen(d) {
    if (!(d instanceof Date) || isNaN(d.getTime())) return '—';
    var now = new Date();
    var hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) return hm;
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
  }
  function markChecked(d) {
    lastChecked = d;
    try { localStorage.setItem('kbo-sim-data-checked', d.toISOString()); } catch (e) { }
    updateDataInfo();
  }
  function updateDataInfo() {
    var m = D.meta || {};
    var season = m.season || '2026 정규시즌';
    $('seasonTag').textContent = season;
    $('dataCollected').textContent = m.collectedAt || '—';
    $('dataRoster').textContent = '타자 ' + nf(D.hitters.length) + ' · 투수 ' + nf(D.pitchers.length);
    $('dataChecked').textContent = lastChecked ? fmtWhen(lastChecked) : '—';
    $('creditData').textContent = '데이터: KBO 공식 기록실 ' + season +
      ' · 10개 구단 타자 ' + nf(D.hitters.length) + '명 / 투수 ' + nf(D.pitchers.length) + '명 · ' +
      (m.collectedAt || '') + ' 수집';
    document.title = 'KBO 승부 시뮬레이터 · ' + season;
  }

  // 새 data.json을 메모리(KBO_DATA)에 반영하고 화면·설정을 다시 맞춘다
  function applyData(nd) {
    D = nd;
    TEAMS = D.teams;
    TB = {};
    TEAM_LIST = TEAMS.map(function (t) { TB[t.code] = t; return t; });
    HIT = {}; PIT = {};
    D.hitters.forEach(function (h) { (HIT[h.team] || (HIT[h.team] = [])).push(h); });
    D.pitchers.forEach(function (p) { (PIT[p.team] || (PIT[p.team] = [])).push(p); });
    Object.keys(HIT).forEach(function (k) { HIT[k].sort(function (a, b) { return b.pa - a.pa; }); });
    Object.keys(PIT).forEach(function (k) { PIT[k].sort(function (a, b) { return b.ip - a.ip; }); });
    HIT_BY_PID = {}; PIT_BY_PID = {};
    D.hitters.forEach(function (h) { HIT_BY_PID[h.pid] = h; });
    D.pitchers.forEach(function (p) { PIT_BY_PID[p.pid] = p; });
    YEAR = (D.meta.season || '2026').slice(0, 4);
    probCache = {};

    if (!TB[S.away]) S.away = 'SK';
    if (!TB[S.home] || S.home === S.away) S.home = (S.away === 'SS' ? 'SK' : 'SS');
    TEAM_LIST.forEach(function (t) {
      var code = t.code;
      var lu = (S.lineup[code] || []).filter(function (pid) { return HIT_BY_PID[pid]; });
      S.lineup[code] = lu.length === 9 ? lu : defaultLineup(code);
      if (!PIT_BY_PID[S.starter[code]]) S.starter[code] = defaultStarter(code);
      var bp = (S.bullpen[code] || []).filter(function (pid) { return PIT_BY_PID[pid]; });
      S.bullpen[code] = bp.length ? bp : defaultBullpen(code);
    });
    saveSettings();
    fillSelects(); syncTeamSelects();

    if (S.g && !S.g.finished) {
      // 진행 중인 경기는 그대로 이어가고, 다음 타석부터 새 기록으로 계산
      ['away', 'home'].forEach(function (side) {
        var code = side === 'away' ? S.g.away : S.g.home;
        var cur = S.g.pitcher[side];
        if (!cur || !PIT_BY_PID[cur.pid]) S.g.pitcher[side] = PIT_BY_PID[S.starter[code]] || PIT[code][0];
      });
      if (S.plate && !S.plate.result) S.plate = makePlate(S.g);
      renderAll();
    } else {
      resetGame(true);
    }
    if (!$('modal').classList.contains('hidden')) openSetup();
    $('pitModal').classList.add('hidden');
    if (S.mode !== 1) syncMultiHeader();
    updateDataInfo();
  }

  function refreshData() {
    if (dataBusy) return;
    if (location.protocol === 'file:') {
      toast('웹(https)에서 열었을 때 새로고침할 수 있습니다');
      return;
    }
    var btn = $('btnRefreshData');
    dataBusy = true;
    btn.disabled = true;
    btn.classList.add('busy');
    btn.innerHTML = '<span class="sp"></span>불러오는 중…';
    fetch('data.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (nd) {
        if (!nd || !nd.teams || nd.teams.length !== 10 || !nd.hitters || !nd.hitters.length || !nd.pitchers || !nd.pitchers.length) {
          throw new Error('자료 형식이 올바르지 않습니다');
        }
        applyData(nd);
        markChecked(new Date());
        toast('최신 선수자료 반영 완료 · 수집일시 ' + (D.meta.collectedAt || '—'));
      })
      .catch(function (e) {
        toast('선수자료 새로고침 실패 · ' + ((e && e.message) || '네트워크 오류'));
      })
      .then(function () {
        dataBusy = false;
        btn.disabled = false;
        btn.classList.remove('busy');
        btn.innerHTML = '↻ 선수자료 새로고침';
      });
  }
  var dataBusy = false;

  /* ---------------- 라이브 진행 ---------------- */
  function stepOnce() {
    var g = S.g;
    if (!g || g.finished) return false;
    var p = S.plate;
    if (!p || p.result) { p = makePlate(g); S.plate = p; }
    var keyBefore = g.inning + g.half;
    advance(g, p, true);
    if (!g.finished && (g.inning + g.half) !== keyBefore) S.plate = makePlate(g);
    return true;
  }

  function stepPA() {
    if (S.timers.auto) return;
    var g = S.g;
    if (!g || g.finished) { toast('경기가 끝났습니다'); return; }
    stepOnce();
    if (g.finished) finishNotice();
    renderAll();
  }

  function stepInning() {
    var g = S.g;
    if (!g || g.finished) return;
    stopAuto();
    var key = g.inning + g.half, n = 0;
    while (!g.finished && (g.inning + g.half) === key && n < 40) { stepOnce(); n++; }
    if (g.finished) finishNotice();
    renderAll();
  }

  function stepEnd() {
    var g = S.g;
    if (!g || g.finished) return;
    stopAuto();
    var n = 0;
    while (!g.finished && n < 4000) { stepOnce(); n++; }
    finishNotice();
    renderAll();
  }

  function autoToggle() {
    if (S.timers.auto) { stopAuto(); return; }
    var g = S.g;
    if (!g || g.finished) { toast('경기가 끝났습니다'); return; }
    S.timers.auto = setInterval(function () {
      var gg = S.g;
      if (!gg || gg.finished) { stopAuto(); renderAll(); return; }
      stepOnce();
      if (gg.finished) { stopAuto(); finishNotice(); }
      renderAll();
    }, 1150);
    syncButtons();
  }
  function stopAuto() {
    if (S.timers.auto) { clearInterval(S.timers.auto); S.timers.auto = null; }
    syncButtons();
  }

  function finishNotice() {
    var g = S.g;
    toast('경기 종료 · ' + TB[g.away].name + ' ' + g.total.away + ' : ' + g.total.home + ' ' + TB[g.home].name + (g.draw ? ' (무승부)' : ''));
  }

  /* ---------------- 새 경기 ---------------- */
  function resetGame(silent) {
    stopAuto();
    S.g = newGame();
    S.batStats = {};
    S.plate = makePlate(S.g);
    renderAll();
    if (!silent) toast('새 경기를 시작합니다');
  }

  /* ---------------- 다경기 시뮬레이션 ---------------- */
  function runMulti(total) {
    if (S.running) return;
    S.running = true;
    var btn = $('btnRunMulti'), btn2 = $('btnRunMulti2');
    btn.disabled = btn2.disabled = true;
    $('progFill').style.width = '0%';
    $('progInfo').textContent = '0 / ' + nf(total);

    var freq = {}, wins = { away: 0, home: 0, draw: 0 }, runs = { away: 0, home: 0 }, maxRuns = 0, done = 0;
    var chunk = total <= 100 ? 25 : (total <= 1000 ? 100 : 250);
    var t0 = performance.now();

    function work() {
      var end = Math.min(done + chunk, total);
      for (; done < end; done++) {
        var g = newGame(true);
        var n = 0;
        while (!g.finished && n < 3000) {
          var p = makePlate(g);
          advance(g, p, false);
          n++;
        }
        var a = g.total.away, h = g.total.home;
        runs.away += a; runs.home += h;
        if (a === h) wins.draw++; else if (a > h) wins.away++; else wins.home++;
        var key = a + ':' + h;
        freq[key] = (freq[key] || 0) + 1;
        if (Math.max(a, h) > maxRuns) maxRuns = Math.max(a, h);
      }
      var p2 = done / total;
      $('progFill').style.width = (p2 * 100).toFixed(1) + '%';
      $('progInfo').textContent = nf(done) + ' / ' + nf(total);
      if (done < total) { S.timers.multi = setTimeout(work, 0); return; }
      renderMulti(total, wins, runs, freq, maxRuns, performance.now() - t0);
      S.running = false;
      btn.disabled = btn2.disabled = false;
      $('progInfo').textContent = nf(total) + '경기 완료';
      renderRecord(); renderMetrics();
    }
    work();
  }

  function renderMulti(total, wins, runs, freq, maxRuns, ms) {
    var aName = TB[S.away].name, hName = TB[S.home].name;
    $('mRecAwayName').textContent = aName;
    $('mRecHomeName').textContent = hName;
    $('mRecAwayDot').style.background = TB[S.away].color;
    $('mRecHomeDot').style.background = TB[S.home].color;
    $('mRecAwayW').textContent = nf(wins.away);
    $('mRecHomeW').textContent = nf(wins.home);
    $('mRecDraw').textContent = nf(wins.draw);
    $('mRecAwayP').textContent = (wins.away / total * 100).toFixed(1) + '%';
    $('mRecHomeP').textContent = (wins.home / total * 100).toFixed(1) + '%';
    $('mRecAwayRpg').textContent = (runs.away / total).toFixed(2);
    $('mRecHomeRpg').textContent = (runs.home / total).toFixed(2);
    $('multiRecNote').textContent = nf(total) + '경기 결과';
    var tot = wins.away + wins.home + wins.draw || 1;
    $('mRecBarA').style.background = TB[S.away].bar;
    $('mRecBarB').style.background = TB[S.home].bar;
    $('mRecBarA').style.width = (wins.away / tot * 100) + '%';
    $('mRecBarB').style.width = ((wins.home + wins.draw) / tot * 100) + '%';

    var arr = Object.keys(freq).map(function (k) {
      var p = k.split(':');
      return { k: k, a: +p[0], h: +p[1], n: freq[k] };
    }).sort(function (x, y) { return y.n - x.n || (y.a + y.h) - (x.a + x.h); });
    var top = arr[0];
    $('mTopScore').textContent = top ? (top.a + ' : ' + top.h) : '—';
    $('mTotalRuns').textContent = nf(runs.away + runs.home);
    $('mMaxRuns').textContent = maxRuns + '점';

    var show = arr.slice(0, 10);
    var maxN = show.length ? show[0].n : 1;
    var html = '<thead><tr><th>#</th><th style="text-align:left">최종 점수</th><th>횟수</th><th>비율</th><th>분포</th></tr></thead><tbody>';
    show.forEach(function (row, i) {
      var p = row.n / total * 100;
      html += '<tr><td style="color:#6b6e75;font-weight:800">' + (i + 1) + '</td>' +
        '<td class="sc"><span class="' + (row.a >= row.h ? 'win' : 'lose') + '">' + row.a + '</span> : <span class="' + (row.h >= row.a ? 'win' : 'lose') + '">' + row.h + '</span>' +
        '<span style="font-size:10px;color:#6b6e75;margin-left:7px">' + (row.a > row.h ? aName + ' 승' : row.h > row.a ? hName + ' 승' : '무') + '</span></td>' +
        '<td style="font-weight:700">' + nf(row.n) + '</td>' +
        '<td class="pct">' + p.toFixed(1) + '%</td>' +
        '<td class="bar-cell"><div class="rbar"><i style="width:' + (row.n / maxN * 100).toFixed(1) + '%"></i></div></td></tr>';
    });
    if (!show.length) html += '<tr><td colspan="5" style="text-align:center;color:#6b6e75;padding:18px">결과 없음</td></tr>';
    html += '</tbody>';
    $('rankTable').innerHTML = html;
    $('rankNote').textContent = show.length + '개 점수';
  }

  function syncMultiHeader() {
    $('mRecAwayName').textContent = TB[S.away].name;
    $('mRecHomeName').textContent = TB[S.home].name;
    $('mRecAwayDot').style.background = TB[S.away].bar;
    $('mRecHomeDot').style.background = TB[S.home].bar;
  }

  function clearMultiUI() {
    $('rankTable').innerHTML = '';
    $('mTopScore').textContent = '—'; $('mTotalRuns').textContent = '—'; $('mMaxRuns').textContent = '—';
    $('mRecAwayW').textContent = '0'; $('mRecHomeW').textContent = '0'; $('mRecDraw').textContent = '0';
    $('mRecAwayP').textContent = '—'; $('mRecHomeP').textContent = '—';
    $('mRecAwayRpg').textContent = '0.00'; $('mRecHomeRpg').textContent = '0.00';
    $('mRecBarA').style.width = '50%'; $('mRecBarB').style.width = '50%';
    $('multiRecNote').textContent = '—';
    $('rankNote').textContent = 'TOP 10';
    $('progInfo').textContent = '대기'; $('progFill').style.width = '0%';
    syncMultiHeader();
  }

  /* ---------------- 모드 전환 ---------------- */
  function setMode(m) {
    S.mode = m;
    Array.prototype.forEach.call($('modes').children, function (b) {
      b.classList.toggle('on', +b.dataset.mode === m);
    });
    var live = m === 1;
    $('liveView').classList.toggle('hidden', !live);
    $('multiView').classList.toggle('hidden', live);
    $('ctrlLive').classList.toggle('hidden', !live);
    $('ctrlMulti').classList.toggle('hidden', live);
    if (!live) {
      stopAuto();
      $('multiTitle').textContent = nf(m) + '경기 시뮬레이션';
      $('multiSub').textContent = '같은 라인업·투수 조합으로 반복';
      $('btnRunMulti').textContent = nf(m) + '경기 시뮬레이션 실행';
      $('btnRunMulti2').textContent = nf(m) + '경기 실행';
      if (S.mode !== 1) { syncMultiHeader(); }
    } else {
      renderAll();
    }
  }

  /* ---------------- 설정 모달 ---------------- */
  var edit = null; // {side:'away', teams:{away:code,home:code}, data:{code:{lineup:[pid],sp:pid,bp:[pid]}}}

  function openSetup() {
    stopAuto();
    edit = {
      side: 'away',
      teams: { away: S.away, home: S.home },
      data: {}
    };
    ['away', 'home'].forEach(function (side) {
      var code = S[side];
      edit.data[code] = {
        lineup: (S.lineup[code] || defaultLineup(code)).slice(),
        sp: S.starter[code],
        bp: (S.bullpen[code] || defaultBullpen(code)).slice()
      };
    });
    $('modal').classList.remove('hidden');
    $('picker').classList.add('hidden');
    buildSheet();
  }

  function buildSheet() {
    var side = edit.side, code = edit.teams[side], tm = TB[code], d = edit.data[code];
    $('sheetTabs').innerHTML = ['away', 'home'].map(function (s) {
      var c = edit.teams[s];
      return '<button data-side="' + s + '" class="' + (s === side ? 'on' : '') + '">' +
        '<i class="dot" style="background:' + TB[c].color + '"></i>' + (s === 'away' ? '원정' : '홈') + ' · ' + TB[c].name + '</button>';
    }).join('');

    var teamOpts = TEAM_LIST.map(function (t) {
      return '<option value="' + t.code + '"' + (t.code === code ? ' selected' : '') + '>' + t.name + '</option>';
    }).join('');

    var lu = d.lineup.map(function (pid, i) {
      var h = HIT_BY_PID[pid];
      return '<li><span class="no">' + (i + 1) + '</span>' +
        '<button class="pl" data-slot="' + i + '"><span class="nm">' + esc(h.name) + '</span>' +
        '<span class="ps">' + esc(h.pos) + ' · ' + h.bat + '타</span>' +
        '<span class="st">' + rate(h.avg) + ' / OPS ' + rate(h.ops) + '</span></button>' +
        '<span class="mv"><button data-up="' + i + '"' + (i === 0 ? ' disabled' : '') + '>▲</button>' +
        '<button data-down="' + i + '"' + (i === 8 ? ' disabled' : '') + '>▼</button></span></li>';
    }).join('');

    var staff = PIT[code].slice().sort(function (a, b) {
      var o = { SP: 0, CL: 1, RP: 2 };
      return (o[a.role] - o[b.role]) || (a.era || 9) - (b.era || 9);
    });
    var starterOpts = staff.map(function (p) {
      return '<option value="' + p.pid + '"' + (p.pid === d.sp ? ' selected' : '') + '>' +
        p.name + ' · ' + roleKo(p.role) + ' · ERA ' + (p.era ? p.era.toFixed(2) : '-') + ' · ' + ipStr(p.ip) + '이닝</option>';
    }).join('');

    var bpHtml = d.bp.map(function (pid, i) {
      var p = PIT_BY_PID[pid];
      return '<div class="bp-item"><span class="ord">' + (i + 1) + '</span>' +
        '<span><span class="nm">' + esc(p.name) + '</span> <span class="st">' + roleKo(p.role) + ' · ERA ' + (p.era ? p.era.toFixed(2) : '-') + ' · ' + ipStr(p.ip) + '이닝</span></span>' +
        '<span class="mv"><button data-bup="' + i + '"' + (i === 0 ? ' disabled' : '') + '>▲</button>' +
        '<button data-bdown="' + i + '"' + (i === d.bp.length - 1 ? ' disabled' : '') + '>▼</button>' +
        '<button data-bdel="' + i + '">✕</button></span></div>';
    }).join('') || '<div style="color:#6b6e75;font-size:12px;padding:6px 2px">불펜이 없습니다. 아래에서 추가하세요.</div>';

    var addable = staff.filter(function (p) { return d.bp.indexOf(p.pid) < 0 && p.pid !== d.sp; }).slice(0, 14);
    var addHtml = addable.map(function (p) {
      return '<button data-badd="' + p.pid + '">+ ' + esc(p.name) + ' <span style="color:#6b6e75">' + roleKo(p.role) + ' ' + (p.era ? p.era.toFixed(2) : '-') + '</span></button>';
    }).join('');

    $('sheetBody').innerHTML =
      '<div class="sec"><div class="lbl">구단</div><select id="selTeamEdit">' + teamOpts + '</select></div>' +
      '<div class="sec"><div class="lbl">타자 라인업 <span class="hint">이름을 눌러 교체 · ▲▼로 타순 변경</span></div><ol class="lu">' + lu + '</ol></div>' +
      '<div class="sec"><div class="lbl">선발투수 <span class="hint">ERA 순 · 실제 보직(선발/불펜/마무리) 표시</span></div><select id="selStarterEdit">' + starterOpts + '</select></div>' +
      '<div class="sec"><div class="lbl">불펜 <span class="hint">등판 순서 · 자동 교체 시 이 순서대로</span></div><div class="bp-list">' + bpHtml + '</div><div class="bp-add">' + addHtml + '</div></div>';
    bindSheet();
  }

  function roleKo(r) { return r === 'SP' ? '선발' : r === 'CL' ? '마무리' : '불펜'; }
  function ipStr(ip) {
    var w = Math.floor(ip), f = Math.round((ip - w) * 3);
    if (f === 3) { w++; f = 0; }
    return w + (f ? '.' + f : '');
  }

  function bindSheet() {
    var side = edit.side, code = edit.teams[side], d = edit.data[code];

    $('sheetTabs').onclick = function (e) {
      var b = e.target.closest('button[data-side]');
      if (!b) return;
      edit.side = b.dataset.side;
      buildSheet();
    };
    $('selTeamEdit').onchange = function (e) {
      var nc = e.target.value;
      edit.teams[side] = nc;
      if (!edit.data[nc]) edit.data[nc] = { lineup: defaultLineup(nc), sp: defaultStarter(nc), bp: defaultBullpen(nc) };
      buildSheet();
    };
    $('selStarterEdit').onchange = function (e) { d.sp = e.target.value; buildSheet(); };

    $('sheetBody').onclick = function (e) {
      var t = e.target;
      var b;
      if ((b = t.closest('[data-slot]'))) { openPicker(+b.dataset.slot); return; }
      if ((b = t.closest('[data-up]'))) { var i1 = +b.dataset.up; swap(d.lineup, i1, i1 - 1); buildSheet(); return; }
      if ((b = t.closest('[data-down]'))) { var i2 = +b.dataset.down; swap(d.lineup, i2, i2 + 1); buildSheet(); return; }
      if ((b = t.closest('[data-bup]'))) { var i3 = +b.dataset.bup; swap(d.bp, i3, i3 - 1); buildSheet(); return; }
      if ((b = t.closest('[data-bdown]'))) { var i4 = +b.dataset.bdown; swap(d.bp, i4, i4 + 1); buildSheet(); return; }
      if ((b = t.closest('[data-bdel]'))) { d.bp.splice(+b.dataset.bdel, 1); buildSheet(); return; }
      if ((b = t.closest('[data-badd]'))) { d.bp.push(b.dataset.badd); buildSheet(); return; }
    };
  }
  function swap(a, i, j) { if (j < 0 || j >= a.length) return; var t = a[i]; a[i] = a[j]; a[j] = t; }

  var pickSlot = 0;
  function openPicker(slot) {
    pickSlot = slot;
    var code = edit.teams[edit.side];
    $('picker').classList.remove('hidden');
    $('pickerTitle').textContent = (slot + 1) + '번 타자 선택 · ' + TB[code].name;
    $('pickerSearch').value = '';
    drawPicker('');
    $('pickerSearch').oninput = function (e) { drawPicker(e.target.value); };
    $('pickerSearch').focus();
  }
  function drawPicker(q) {
    var code = edit.teams[edit.side], d = edit.data[code];
    var cur = d.lineup[pickSlot];
    var list = HIT[code].filter(function (h) { return !q || h.name.indexOf(q) >= 0; }).slice(0, 60);
    $('pickerList').innerHTML = list.map(function (h) {
      return '<button class="pk' + (h.pid === cur ? ' cur' : '') + '" data-pid="' + h.pid + '">' +
        '<span><span class="l1"><span class="nm">' + esc(h.name) + '</span><span class="ps">' + esc(h.pos) + ' · ' + h.bat + '타</span></span>' +
        '<span class="l2">' + h.pa + '타석 · AVG ' + rate(h.avg) + ' · OBP ' + rate(h.obp) + ' · SLG ' + rate(h.slg) + '</span></span>' +
        '<span class="rt"><b>' + rate(h.ops) + '</b>OPS</span></button>';
    }).join('');
    $('pickerList').onclick = function (e) {
      var b = e.target.closest('[data-pid]');
      if (!b) return;
      d.lineup[pickSlot] = b.dataset.pid;
      $('picker').classList.add('hidden');
      buildSheet();
    };
  }

  function applySetup() {
    S.away = edit.teams.away; S.home = edit.teams.home;
    ['away', 'home'].forEach(function (side) {
      var code = edit.teams[side], d = edit.data[code];
      var line = d.lineup.filter(function (pid) { return HIT_BY_PID[pid]; });
      // 중복 제거
      var seen = {}, uniq = [];
      line.forEach(function (pid) { if (!seen[pid]) { seen[pid] = 1; uniq.push(pid); } });
      while (uniq.length < 9) {
        var cand = HIT[code].filter(function (h) { return !seen[h.pid]; })[0];
        if (!cand) break;
        uniq.push(cand.pid); seen[cand.pid] = 1;
      }
      S.lineup[code] = uniq.slice(0, 9);
      S.starter[code] = d.sp;
      S.bullpen[code] = d.bp.slice();
    });
    saveSettings();
    $('modal').classList.add('hidden');
    syncTeamSelects();
    clearMultiUI();
    resetGame(true);
    toast('라인업·투수를 적용했습니다');
  }

  /* ---------------- 투수 교체 모달 ---------------- */
  function openPit() {
    var g = S.g;
    if (!g || g.finished) { toast('경기가 끝났습니다'); return; }
    var side = defSide(g);
    var team = sideName(g, side);
    var cur = g.pitcher[side];
    var ps = g.pstat[cur.pid] || { np: 0, outs: 0, r: 0, h: 0, so: 0, bb: 0 };
    var staff = PIT[team].filter(function (p) { return g.pUsed[side].indexOf(p.pid) < 0; })
      .sort(function (a, b) { return (a.era || 9) - (b.era || 9); });
    var curIp = (ps.outs / 3).toFixed(1);
    var html = '<div class="sec"><div class="lbl">현재 투수 · ' + TB[team].name + '</div>' +
      '<div style="background:#1a1c20;border:1px solid #2a2d33;border-radius:10px;padding:10px 12px">' +
      '<div style="font-size:16px;font-weight:800">' + esc(cur.name) + ' <span style="font-size:11px;color:#8f949b">' + roleKo(cur.role) + ' · ' + cur.throw + '투 · 시즌 ERA ' + (cur.era ? cur.era.toFixed(2) : '-') + '</span></div>' +
      '<div style="font-size:11.5px;color:#909399;margin-top:4px">오늘 ' + ps.np + '구 · ' + curIp + '이닝 · ' + ps.r + '실점 · ' + ps.so + '탈삼진</div></div></div>' +
      '<div class="sec"><div class="lbl">교체 투수 <span class="hint">ERA 순 · 이번 경기 등판하지 않은 투수</span></div>' +
      '<div class="bp-add" style="margin-top:0">' + staff.slice(0, 16).map(function (p) {
        return '<button data-pit="' + p.pid + '">' + esc(p.name) + ' <span style="color:#6b6e75">' + roleKo(p.role) + ' ' + (p.era ? p.era.toFixed(2) : '-') + '</span></button>';
      }).join('') + '</div></div>';
    $('pitBody').innerHTML = html;
    $('pitModal').classList.remove('hidden');
    $('pitBody').onclick = function (e) {
      var b = e.target.closest('[data-pit]');
      if (!b) return;
      var p = PIT_BY_PID[b.dataset.pit];
      changePitcher(g, side, p, '감독');
      if (S.plate && !S.plate.result) S.plate = makePlate(g);
      $('pitModal').classList.add('hidden');
      renderAll();
      toast(p.name + ' 투입');
    };
  }

  /* ---------------- 기타 UI ---------------- */
  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); }, 2200);
  }

  function syncTeamSelects() {
    $('selAway').value = S.away; $('selHome').value = S.home;
    $('awayDot').style.background = TB[S.away].bar;
    $('homeDot').style.background = TB[S.home].bar;
  }

  function fillSelects() {
    var opts = TEAM_LIST.map(function (t) { return '<option value="' + t.code + '">' + t.name + '</option>'; }).join('');
    $('selAway').innerHTML = opts; $('selHome').innerHTML = opts;
  }

  function onTeamChange() {
    var a = $('selAway').value, h = $('selHome').value;
    if (a === h) {
      if (this.id === 'selAway') $('selHome').value = S.home = (a === 'SS' ? 'SK' : 'SS');
      else $('selAway').value = S.away = (h === 'SS' ? 'SK' : 'SS');
    }
    S.away = $('selAway').value; S.home = $('selHome').value;
    ['away', 'home'].forEach(function (side) {
      var code = S[side];
      if (!S.lineup[code] || S.lineup[code].length < 9) S.lineup[code] = defaultLineup(code);
      if (!S.starter[code]) S.starter[code] = defaultStarter(code);
      if (!S.bullpen[code] || !S.bullpen[code].length) S.bullpen[code] = defaultBullpen(code);
    });
    syncTeamSelects();
    clearMultiUI();
    saveSettings();
    resetGame(true);
  }

  function saveSettings() {
    try {
      localStorage.setItem('kbo-sim-v1', JSON.stringify({
        away: S.away, home: S.home,
        lineup: S.lineup, starter: S.starter, bullpen: S.bullpen, autoPen: S.autoPen
      }));
    } catch (e) { }
  }
  function loadSettings() {
    try {
      var s = JSON.parse(localStorage.getItem('kbo-sim-v1') || 'null');
      if (!s) return;
      if (s.away && TB[s.away]) S.away = s.away;
      if (s.home && TB[s.home]) S.home = s.home;
      if (S.away === S.home) S.home = S.away === 'SS' ? 'SK' : 'SS';
      if (s.lineup) S.lineup = s.lineup;
      if (s.starter) S.starter = s.starter;
      if (s.bullpen) S.bullpen = s.bullpen;
      if (typeof s.autoPen === 'boolean') S.autoPen = s.autoPen;
    } catch (e) { }
  }

  /* ---------------- 초기화 ---------------- */
  var inited = false;
  function init() {
    if (inited) return;
    inited = true;
    loadSettings();
    TEAM_LIST.forEach(function (t) {
      var lu = (S.lineup[t.code] || []).filter(function (pid) { return HIT_BY_PID[pid]; });
      S.lineup[t.code] = lu.length === 9 ? lu : defaultLineup(t.code);
      if (!PIT_BY_PID[S.starter[t.code]]) S.starter[t.code] = defaultStarter(t.code);
      var bp = (S.bullpen[t.code] || []).filter(function (pid) { return PIT_BY_PID[pid]; });
      S.bullpen[t.code] = bp.length ? bp : defaultBullpen(t.code);
    });
    fillSelects(); syncTeamSelects();
    $('selAway').onchange = onTeamChange;
    $('selHome').onchange = onTeamChange;
    $('btnRefreshData').onclick = refreshData;
    markChecked(new Date());

    $('modes').onclick = function (e) {
      var b = e.target.closest('button[data-mode]');
      if (b) setMode(+b.dataset.mode);
    };
    $('btnSetup').onclick = openSetup;
    $('btnSetup2').onclick = openSetup;
    $('btnCloseSheet').onclick = $('btnCancelSheet').onclick = function () { $('modal').classList.add('hidden'); };
    $('btnApplySheet').onclick = applySetup;
    $('btnClosePicker').onclick = function () { $('picker').classList.add('hidden'); };
    $('btnPA').onclick = stepPA;
    $('btnInning').onclick = stepInning;
    $('btnAuto').onclick = autoToggle;
    $('btnEnd').onclick = stepEnd;
    $('btnPit').onclick = openPit;
    $('btnReset').onclick = function () { resetGame(); };
    $('btnClosePit').onclick = $('btnClosePit2').onclick = function () { $('pitModal').classList.add('hidden'); };
    $('btnRunMulti').onclick = $('btnRunMulti2').onclick = function () { runMulti(S.mode); };
    $('btnClearMulti').onclick = function () { clearMultiUI(); toast('결과를 지웠습니다'); };
    $('btnResetRec').onclick = function () {
      delete S.record[S.away + '-' + S.home];
      S.teamStats = {};
      renderRecord(); renderMetrics();
      toast('누적 기록을 초기화했습니다');
    };
    $('chkAutoPen').checked = S.autoPen;
    $('chkAutoPen').onchange = function (e) { S.autoPen = e.target.checked; if (S.g) S.g.autoPen = S.autoPen; saveSettings(); };

    resetGame(true);
  }

  document.addEventListener('DOMContentLoaded', init);
  if (document.readyState !== 'loading') init();
})();
