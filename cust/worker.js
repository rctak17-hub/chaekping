/* 구내안경원 고객조회 — 엑셀 파싱 + IndexedDB 저장 워커
 * 모든 처리는 브라우저(기기) 안에서만 이루어지며, 어디에도 전송하지 않습니다.
 */
importScripts('xlsx.full.min.js');

var DB_NAME = 'gucust-db';
var DB_VERSION = 1;
var CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';

self.onmessage = function (ev) {
  var msg = ev.data || {};
  if (msg.type === 'import') {
    runImport(msg).catch(function (err) {
      console.error('[worker] import error', err);
      post('error', { message: (err && err.message) ? err.message : String(err) });
    });
  }
};

function post(type, data) {
  var out = Object.assign({ type: type }, data || {});
  self.postMessage(out);
}
function progress(step, text) {
  post('progress', { step: step, text: text });
}

/* ---------- 값 정규화 도우미 ---------- */
function pad2(n) { return (n < 10 ? '0' : '') + n; }

function str(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.replace(/\u00a0/g, ' ').trim();
  if (typeof v === 'number') return isFinite(v) ? String(v) : '';
  if (v instanceof Date) {
    if (isNaN(v)) return '';
    return v.getFullYear() + '-' + pad2(v.getMonth() + 1) + '-' + pad2(v.getDate());
  }
  return String(v).trim();
}

function keyOf(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  var s = String(v).trim();
  if (!s) return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    var n = Number(s);
    if (isFinite(n) && Math.floor(n) === n && Math.abs(n) <= 9007199254740991) return n;
  }
  return s;
}

function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  var s = String(v).replace(/[,\s원₩]/g, '');
  if (!s) return null;
  var n = Number(s);
  return isFinite(n) ? n : null;
}

function digitsOnly(v) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/\D+/g, '');
}

function normDate(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    if (isNaN(v)) return '';
    return v.getFullYear() + '-' + pad2(v.getMonth() + 1) + '-' + pad2(v.getDate());
  }
  if (typeof v === 'number') {
    if (v > 20000 && v < 80000) {
      var d = XLSX.SSF.parse_date_code(v);
      if (d && d.y >= 1900) return d.y + '-' + pad2(d.m) + '-' + pad2(d.d);
    }
    return '';
  }
  var s = String(v).trim();
  if (!s || s === '--' || s === '-' || s === '.') return '';
  var m = s.match(/(\d{4})\s*[-./_]\s*(\d{1,2})\s*[-./_]\s*(\d{1,2})/);
  if (m) {
    var y = Number(m[1]);
    if (y < 1900) return '';
    return m[1] + '-' + pad2(Number(m[2])) + '-' + pad2(Number(m[3]));
  }
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  return '';
}

function choOf(name) {
  var out = '';
  var s = String(name || '');
  for (var i = 0; i < s.length; i++) {
    var code = s.charCodeAt(i);
    if (code >= 0xac00 && code <= 0xd7a3) {
      out += CHO.charAt(Math.floor((code - 0xac00) / 588));
    } else if (s.charAt(i).trim()) {
      out += s.charAt(i);
    }
  }
  return out;
}

/* ---------- 시트 읽기 ---------- */
function sheetRows(wb, name) {
  var target = null;
  for (var i = 0; i < wb.SheetNames.length; i++) {
    var n = String(wb.SheetNames[i] || '').replace(/\s+/g, '').toUpperCase();
    if (n === name) { target = wb.SheetNames[i]; break; }
  }
  if (!target) return null;
  var ws = wb.Sheets[target];
  if (!ws) return null;
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: false });
}

function normHeader(h) {
  return String(h === null || h === undefined ? '' : h).replace(/^\ufeff/, '').replace(/\s+/g, '').trim();
}

function headerIndex(headerRow) {
  var map = new Map();
  if (headerRow) {
    for (var i = 0; i < headerRow.length; i++) {
      var k = normHeader(headerRow[i]);
      if (k && !map.has(k)) map.set(k, i);
    }
  }
  return map;
}

function col(map, name) {
  var i = map.get(normHeader(name));
  return i === undefined ? -1 : i;
}

function requireCol(map, name, sheetName) {
  var i = col(map, name);
  if (i < 0) {
    throw new Error("'" + sheetName + "' 시트에서 '" + name + "' 열을 찾을 수 없습니다.\n구내안경원 백업 엑셀 파일이 맞는지 확인해 주세요.");
  }
  return i;
}

/* 도수 필드 정의 (저장용 짧은 키 ← 엑셀 열 이름) */
var RX_MAP = {
  rs: '우안SPH', rc: '우안CYL', ra: '우안AXIS', rp: '우안원용PD', radd: '우안ADD',
  rnp: '우안근용PD', rnv: '우안나안시력', rcv: '우안교정시력',
  ls: '좌안SPH', lc: '좌안CYL', la: '좌안AXIS', lp: '좌안원용PD', ladd: '좌안ADD',
  lnp: '좌안근용PD', lnv: '좌안나안시력', lcv: '좌안교정시력'
};
var LENS_MAP = {
  rs: '렌즈우안SPH', rc: '렌즈우안CYL', ra: '렌즈우안AXIS', rbc: '렌즈우안BC', rdia: '렌즈우안DIA', radd: '렌즈우안ADD',
  ls: '렌즈좌안SPH', lc: '렌즈좌안CYL', la: '렌즈좌안AXIS', lbc: '렌즈좌안BC', ldia: '렌즈좌안DIA', ladd: '렌즈좌안ADD'
};

function collectFields(row, defs, tIdx) {
  var out = null;
  for (var key in defs) {
    if (!Object.prototype.hasOwnProperty.call(defs, key)) continue;
    var i = col(tIdx, defs[key]);
    if (i < 0) continue;
    var val = str(row[i]);
    if (val !== '') {
      if (!out) out = {};
      out[key] = val;
    }
  }
  return out;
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

/* ---------- 메인 가져오기 ---------- */
async function runImport(msg) {
  var file = msg.file;
  var fileName = msg.fileName || (file && file.name) || '백업파일.xlsx';
  var fileSize = msg.fileSize || (file && file.size) || 0;

  progress(0, '엑셀 파일을 읽는 중...');
  var buf = await file.arrayBuffer();

  progress(0, '시트 구조를 분석하는 중...');
  var wb = XLSX.read(new Uint8Array(buf), { type: 'array', dense: true, cellDates: false, cellNF: false, cellHTML: false, cellStyles: false });

  var cRows = sheetRows(wb, 'CUST');
  var tRows = sheetRows(wb, 'TEST');
  var sRows = sheetRows(wb, 'SALES');
  if (!cRows) throw new Error("'CUST' 시트를 찾을 수 없습니다.\n구내안경원 백업 엑셀 파일(CUST · TEST · SALES)이 맞는지 확인해 주세요.");
  if (!tRows) throw new Error("'TEST' 시트를 찾을 수 없습니다.\n구내안경원 백업 엑셀 파일(CUST · TEST · SALES)이 맞는지 확인해 주세요.");
  if (!sRows) throw new Error("'SALES' 시트를 찾을 수 없습니다.\n구내안경원 백업 엑셀 파일(CUST · TEST · SALES)이 맞는지 확인해 주세요.");

  /* 1) 고객 */
  progress(1, '고객(CUST) 정보를 분석하는 중...');
  var cIdx = headerIndex(cRows[0] || []);
  var C_NO = requireCol(cIdx, '고객번호', 'CUST');
  var C_NAME = requireCol(cIdx, '고객명', 'CUST');
  var C_P1 = col(cIdx, '전화번호1');
  var C_P2 = col(cIdx, '전화번호2');
  var C_MEMO = col(cIdx, '메모');
  var C_SPECIAL = col(cIdx, '특이사항');
  var C_BIRTH = col(cIdx, '생년월일');
  var C_LAST = col(cIdx, '최종방문일');
  var C_UNPAID = col(cIdx, '총미수금액');

  var customers = new Map();
  for (var i = 1; i < cRows.length; i++) {
    var r = cRows[i];
    if (!r) continue;
    var no = keyOf(r[C_NO]);
    if (no === null || customers.has(no)) continue;
    var name = str(r[C_NAME]);
    var phone1 = C_P1 >= 0 ? str(r[C_P1]) : '';
    var phone2 = C_P2 >= 0 ? str(r[C_P2]) : '';
    var memo = C_MEMO >= 0 ? str(r[C_MEMO]) : '';
    var special = C_SPECIAL >= 0 ? str(r[C_SPECIAL]) : '';
    var birth = C_BIRTH >= 0 ? normDate(r[C_BIRTH]) : '';
    var lastVisit = C_LAST >= 0 ? normDate(r[C_LAST]) : '';
    var unpaid = C_UNPAID >= 0 ? (numOrNull(r[C_UNPAID]) || 0) : 0;
    var digits = [digitsOnly(phone1), digitsOnly(phone2), digitsOnly(special)].filter(Boolean).join(' ');
    customers.set(no, {
      no: no,
      name: name,
      cho: choOf(name),
      phone1: phone1,
      phone2: phone2,
      memo: memo,
      special: special,
      birth: birth,
      lastVisit: lastVisit,
      unpaid: unpaid,
      digits: digits,
      visitCount: 0,
      saleCount: 0,
      spent: 0
    });
  }
  cRows = null;

  /* 2) 검사(TEST) */
  progress(2, '검사(TEST) 기록 ' + (tRows.length - 1).toLocaleString() + '건을 분석하는 중...');
  var tIdx = headerIndex(tRows[0] || []);
  var T_NO = requireCol(tIdx, '고객번호', 'TEST');
  var T_V = requireCol(tIdx, '방문번호', 'TEST');
  var T_EXAM = col(tIdx, '검사일');
  var T_SALE = col(tIdx, '판매일');
  var T_KIND = col(tIdx, '판매구분');
  var T_TOTAL = col(tIdx, '총판매금액');
  var T_AMOUNT = col(tIdx, '판매금액');
  var T_DISCOUNT = col(tIdx, '할인금액');
  var T_CASH = col(tIdx, '현금');
  var T_CARD = col(tIdx, '카드');
  var T_GIFT = col(tIdx, '상품권');
  var T_PUSED = col(tIdx, '사용포인트');
  var T_UNPAID = col(tIdx, '미수금액');
  var T_RXMEMO = col(tIdx, '처방메모');
  var T_SMEMO = col(tIdx, '판매메모');

  var visits = new Map();
  var joinIndex = new Map();
  var testCount = 0;

  for (var ti = 1; ti < tRows.length; ti++) {
    var tr = tRows[ti];
    if (!tr) continue;
    var tc = keyOf(tr[T_NO]);
    if (tc === null) continue;
    testCount++;
    var tv = keyOf(tr[T_V]);
    var dExam = T_EXAM >= 0 ? normDate(tr[T_EXAM]) : '';
    var dSale = T_SALE >= 0 ? normDate(tr[T_SALE]) : '';

    var vid = 'v|' + tc + '|' + (tv === null ? 't' + ti : tv);
    var dup = 2;
    while (visits.has(vid)) { vid = 'v|' + tc + '|' + (tv === null ? 't' + ti : tv) + '#' + (dup++); }

    var visit = {
      id: vid,
      c: tc,
      v: tv,
      dExam: dExam,
      dSale: dSale,
      date: dSale || dExam || '',
      kind: T_KIND >= 0 ? str(tr[T_KIND]) : '',
      total: T_TOTAL >= 0 ? (numOrNull(tr[T_TOTAL]) || 0) : 0,
      amount: T_AMOUNT >= 0 ? (numOrNull(tr[T_AMOUNT]) || 0) : 0,
      discount: T_DISCOUNT >= 0 ? (numOrNull(tr[T_DISCOUNT]) || 0) : 0,
      cash: T_CASH >= 0 ? (numOrNull(tr[T_CASH]) || 0) : 0,
      card: T_CARD >= 0 ? (numOrNull(tr[T_CARD]) || 0) : 0,
      gift: T_GIFT >= 0 ? (numOrNull(tr[T_GIFT]) || 0) : 0,
      pointsUsed: T_PUSED >= 0 ? (numOrNull(tr[T_PUSED]) || 0) : 0,
      unpaid: T_UNPAID >= 0 ? (numOrNull(tr[T_UNPAID]) || 0) : 0
    };
    var rx = collectFields(tr, RX_MAP, tIdx);
    if (rx) visit.rx = rx;
    var lens = collectFields(tr, LENS_MAP, tIdx);
    if (lens) visit.lens = lens;
    if (T_RXMEMO >= 0) { var rxm = str(tr[T_RXMEMO]); if (rxm) visit.rxMemo = rxm; }
    if (T_SMEMO >= 0) { var smm = str(tr[T_SMEMO]); if (smm) visit.saleMemo = smm; }
    if (tv === null) visit.orphanType = 'no-visit-no';

    visits.set(vid, visit);
    if (tv !== null) {
      var jk = tc + '|' + tv;
      if (!joinIndex.has(jk)) joinIndex.set(jk, visit);
    }
  }
  tRows = null;

  /* 3) 판매(SALES) */
  progress(3, '판매(SALES) 기록 ' + (sRows.length - 1).toLocaleString() + '건을 분석하는 중...');
  var sIdx = headerIndex(sRows[0] || []);
  var S_NO = requireCol(sIdx, '고객번호', 'SALES');
  var S_V = requireCol(sIdx, '방문번호', 'SALES');
  var S_SEQ = col(sIdx, '순서');
  var S_CAT = col(sIdx, '상품구분');
  var S_BRAND = col(sIdx, '브랜드명');
  var S_NAME = col(sIdx, '상품명');
  var S_QTY = col(sIdx, '판매수량');
  var S_PRICE = col(sIdx, '상품가격');
  var S_DISC = col(sIdx, '할인금액');
  var S_NOTE = col(sIdx, '비고');
  var S_SPH = col(sIdx, 'SPH');
  var S_CYL = col(sIdx, 'CYL');
  var S_AXIS = col(sIdx, 'AXIS');
  var S_COLOR = col(sIdx, '색상');

  var orphanSaleMap = new Map();
  var salesCount = 0;

  for (var si = 1; si < sRows.length; si++) {
    var sr = sRows[si];
    if (!sr) continue;
    var sc = keyOf(sr[S_NO]);
    if (sc === null) continue;
    salesCount++;
    var sv = keyOf(sr[S_V]);

    var qty = S_QTY >= 0 ? numOrNull(sr[S_QTY]) : null;
    var price = S_PRICE >= 0 ? numOrNull(sr[S_PRICE]) : null;
    var disc = S_DISC >= 0 ? numOrNull(sr[S_DISC]) : null;
    var amount = 0;
    if (disc !== null && (disc !== 0 || price === null || price === 0)) {
      amount = disc;
    } else if (price !== null) {
      amount = price * ((qty !== null && qty > 0) ? qty : 1);
    }

    var item = {
      seq: S_SEQ >= 0 ? numOrNull(sr[S_SEQ]) : null,
      cat: S_CAT >= 0 ? str(sr[S_CAT]) : '',
      name: S_NAME >= 0 ? str(sr[S_NAME]) : '',
      qty: qty,
      price: price,
      disc: disc,
      amount: amount
    };
    if (S_BRAND >= 0) { var br = str(sr[S_BRAND]); if (br) item.brand = br; }
    if (S_NOTE >= 0) { var nt = str(sr[S_NOTE]); if (nt) item.note = nt; }
    if (S_COLOR >= 0) { var co = str(sr[S_COLOR]); if (co) item.color = co; }
    if (S_SPH >= 0) { var sp = str(sr[S_SPH]); if (sp) item.sph = sp; }
    if (S_CYL >= 0) { var cy = str(sr[S_CYL]); if (cy) item.cyl = cy; }
    if (S_AXIS >= 0) { var ax = str(sr[S_AXIS]); if (ax) item.axis = ax; }

    var target = null;
    if (sv !== null) target = joinIndex.get(sc + '|' + sv);
    if (target) {
      if (!target.items) target.items = [];
      target.items.push(item);
    } else {
      /* 방문번호가 없거나 TEST에 짝이 없는 판매 → 별도 기록으로 보존 */
      var okey = sc + '|' + (sv === null ? 'none' : sv);
      var ov = orphanSaleMap.get(okey);
      if (!ov) {
        ov = {
          id: 'orphan|' + okey,
          c: sc,
          v: sv,
          dExam: '',
          dSale: '',
          date: '',
          kind: '',
          orphanType: 'sale-only',
          amount: 0,
          total: 0,
          discount: 0,
          unpaid: 0,
          items: []
        };
        orphanSaleMap.set(okey, ov);
        visits.set(ov.id, ov);
      }
      ov.items.push(item);
    }
  }
  sRows = null;
  joinIndex = null;
  orphanSaleMap = null;
  wb = null;

  /* 4) 방문 기록 정리 + 고객 집계 */
  progress(4, '방문 기록을 정리하는 중...');
  var orphanIds = [];
  visits.forEach(function (v) {
    var cu = customers.get(v.c);
    if (!cu) { orphanIds.push(v.id); return; }
    if (v.items && v.items.length) {
      v.items.sort(function (a, b) {
        var sa = (a.seq === null || a.seq === undefined) ? Infinity : a.seq;
        var sb = (b.seq === null || b.seq === undefined) ? Infinity : b.seq;
        return sa - sb;
      });
      var itemsTotal = 0;
      for (var k = 0; k < v.items.length; k++) itemsTotal += v.items[k].amount || 0;
      v.itemsTotal = itemsTotal;
    }
    cu.visitCount += 1;
    if (v.items) cu.saleCount += v.items.length;
    if (v.orphanType === 'sale-only') cu.spent += v.itemsTotal || 0;
    else cu.spent += v.amount || 0;
    if (v.date && v.date > cu.lastVisit) cu.lastVisit = v.date;
  });
  for (var oi = 0; oi < orphanIds.length; oi++) visits.delete(orphanIds[oi]);

  /* 5) IndexedDB 저장 (한 트랜잭션: 실패하면 기존 데이터가 그대로 남습니다) */
  progress(5, '기기에 저장 준비 중...');
  var db = await openDB();
  var custArr = Array.from(customers.values());
  var visitArr = Array.from(visits.values());
  var meta = {
    key: 'dataset',
    fileName: fileName,
    fileSize: fileSize,
    loadedAt: new Date().toISOString(),
    custCount: custArr.length,
    testCount: testCount,
    salesCount: salesCount,
    visitCount: visitArr.length
  };

  await new Promise(function (resolve, reject) {
    var tx = db.transaction(['customers', 'visits', 'meta'], 'readwrite');
    tx.oncomplete = function () { resolve(); };
    tx.onerror = function () { reject(tx.error || new Error('기기에 저장하는 중 오류가 발생했습니다.')); };
    tx.onabort = function () { reject(tx.error || new Error('저장이 중단되었습니다. 파일을 닫고 다시 시도해 주세요.')); };

    var cs = tx.objectStore('customers');
    var vs = tx.objectStore('visits');
    var ms = tx.objectStore('meta');
    cs.clear();
    vs.clear();

    for (var ci = 0; ci < custArr.length; ci++) {
      cs.put(custArr[ci]);
      if (ci > 0 && ci % 1000 === 0) {
        progress(5, '기기에 저장 중... 고객 ' + ci.toLocaleString() + ' / ' + custArr.length.toLocaleString());
      }
    }
    for (var vi = 0; vi < visitArr.length; vi++) {
      vs.put(visitArr[vi]);
      if (vi > 0 && vi % 1500 === 0) {
        progress(5, '기기에 저장 중... 방문 ' + vi.toLocaleString() + ' / ' + visitArr.length.toLocaleString());
      }
    }
    ms.put(meta);
  });

  try { db.close(); } catch (e) { /* ignore */ }
  progress(5, '저장 완료');

  post('done', { meta: meta });
}
