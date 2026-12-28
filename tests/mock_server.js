// 本機測試用：把 gas/Code.gs 跑在模擬的試算表上，當成 Apps Script 網頁應用程式
//   node tests/mock_server.js            → http://127.0.0.1:8771/exec
//   require('./mock_server').create()    → 給 test_backend.js 直接呼叫
const fs = require('fs'), vm = require('vm'), http = require('http'), path = require('path'), crypto = require('crypto');

function create() {
  function Sheet(name) { this.name = name; this.cells = []; }
  Sheet.prototype = {
    getLastRow() { let n = this.cells.length; while (n && !(this.cells[n - 1] || []).some(x => x !== '' && x !== undefined)) n--; return n; },
    getRange(r, c, nr = 1, nc = 1) {
      const sh = this, self = {};
      ['setFontWeight', 'setBackground', 'setNumberFormat', 'setBackgrounds', 'setFontColor'].forEach(k => { self[k] = () => self; });
      if (typeof r === 'string') return self;
      // 真的試算表會把 = 開頭當公式、把開頭的 ' 當成「純文字」記號
      const put = x => typeof x === 'string' && x[0] === '=' ? '#FORMULA!' : typeof x === 'string' && x[0] === "'" ? x.slice(1) : x;
      self.setValues = v => {
        if (v.length !== nr || v.some(x => x.length !== nc)) throw new Error('範圍大小不符');
        v.forEach((row, i) => row.forEach((x, j) => { (sh.cells[r - 1 + i] = sh.cells[r - 1 + i] || [])[c - 1 + j] = put(x); }));
        return self;
      };
      self.setValue = v => self.setValues([[v]]);
      self.getValues = () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => { const x = (sh.cells[r - 1 + i] || [])[c - 1 + j]; return x === undefined ? '' : x; }));
      self.clearContent = () => self.setValues(Array.from({ length: nr }, () => Array(nc).fill('')));
      return self;
    },
    setName(n) { this.name = n; return this; }, setFrozenRows() {}, setColumnWidth() {}, setColumnWidths() {}, hideColumns() {}, clear() { this.cells = []; }
  };
  const sheets = [], props = {}, cache = {};
  const ss = { getSheetByName: n => sheets.find(s => s.name === n) || null, insertSheet: (n, i) => { const s = new Sheet(n); sheets.splice(i === undefined ? sheets.length : i, 0, s); return s; }, getUrl: () => 'mock', getId: () => 'mock' };
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: {}, createTextOutput: t => ({ setMimeType: () => t }) },
    Utilities: {
      Charset: { UTF_8: 'utf8' }, getUuid: () => crypto.randomUUID(), formatDate: d => d.toISOString(),
      computeHmacSha256Signature: (v, k) => [...crypto.createHmac('sha256', k).update(v).digest()],
      base64EncodeWebSafe: b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
    },
    Logger: { log() {} }, Date
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../gas/Code.gs'), 'utf8'), ctx);
  return {
    sheets, props, cache,
    get: q => JSON.parse(ctx.doGet({ parameter: q })),
    post: b => JSON.parse(ctx.doPost({ postData: { contents: typeof b === 'string' ? b : JSON.stringify(b) } })),
    setup: () => ctx.setup()
  };
}
module.exports = { create };

if (require.main === module) {
  const m = create();
  m.setup();
  http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = o => { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(o)); };
    if (u.pathname === '/_dump') return send({ props: m.props, sheets: m.sheets.map(s => ({ name: s.name, cells: s.cells })) });
    if (req.method === 'GET') return send(m.get(Object.fromEntries(u.searchParams)));
    let body = ''; req.on('data', d => { body += d; }); req.on('end', () => send(m.post(body)));
  }).listen(8771, '127.0.0.1', () => console.log('mock 後端 http://127.0.0.1:8771/exec'));
}
