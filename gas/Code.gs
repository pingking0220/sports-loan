/**
 * 體育器材室借還站 — Google 試算表後端
 *
 * 所有資料都在這份試算表，平板不存資料：
 *   「未歸還」　：現在誰借了什麼（每次借還自動重算）
 *   「品項借出」：每個品項目前借出幾個（自動重算）
 *   「借用紀錄」：一次借用的每個品項一列
 *   「照片」　　：在管理頁拍照上傳的器材照片
 *   「品項」　　：器材清單，可以在管理頁改，也可以直接改這張表。「總數量」目前不使用，
 *                 哪天要管庫存再填：填了就會顯示剩餘數並擋下超借
 *
 * 網頁應用程式網址寫在借還站程式裡（公開），所以：
 *   - 一般查詢只回傳遮蔽過的姓名（王○明），不含帳號、用途
 *   - 管理密碼只存在這裡（指令碼屬性 ADMIN_PIN，預設 1234），驗證通過才發 12 小時的通行證
 *   - 看完整紀錄、改品項與設定、作廢都要通行證；一般借還只能新增借用或登記歸還
 *
 * 安裝：執行一次 setup() 授權 → 部署 → 網頁應用程式：執行身分「我」、誰可以存取「所有人」
 */

var LOG = '借用紀錄', OPEN = '未歸還', STOCK = '品項借出', ITEMS = '品項', PHOTO = '照片';
var HEAD = ['紀錄ID', '單號', '品項代號', '品項', '數量', '單位', '借用人', '帳號', '身分', '班級座號', '用途', '借出時間', '已還數量', '歸還時間', '狀態', '最後更新(ms)', '同步時間(ms)'];
var C = { id: 0, loan: 1, item: 2, iname: 3, qty: 4, unit: 5, name: 6, email: 7, role: 8, cls: 9, memo: 10, outAt: 11, back: 12, inAt: 13, status: 14, updated: 15, synced: 16 };
var ITEM_HEAD = ['代號', '分類', '圖示', '品項', '單位', '總數量（留空＝不管庫存）', '照片'];
var RECENT_DAYS = 3;
var DEFAULT_CONFIG = { school: '力行國小', title: '體育器材室', auth: 'google', classes: 8, stuDomain: 'stu.lsps.tp.edu.tw', tchDomain: 'lsps.tp.edu.tw', autoLogout: true };

// 臺北市文山區力行國民小學 體育器材品項（2026-12-28 體育組提供，原表沒有總數量）
var DEFAULT_ITEMS = [
  ['球類', '🏀', '籃球', '顆'], ['球類', '🤾', '躲避球', '顆'], ['球類', '🔴', '軟躲避球', '顆'], ['球類', '🎈', '遊戲球', '顆'],
  ['球類', '🏐', '軟排球', '顆'], ['球類', '⚽', '軟足球', '顆'], ['球類', '⚾', '樂樂棒球', '顆'], ['球類', '🏸', '羽球', '顆'],
  ['球類', '🟢', '匹克球', '顆'], ['球類', '🏓', '桌球', '袋'], ['球類', '🎾', '軟網球', '顆'], ['球類', '🏈', '軟橄欖球', '顆'],
  ['球類', '🎾', '大網球', '顆'], ['球類', '🥎', '壘球', '顆'],
  ['球拍球棒', '🏓', '匹克球拍', '支'], ['球拍球棒', '🏓', '桌球拍', '支'], ['球拍球棒', '🏏', '球棒', '支'], ['球拍球棒', '🔶', '壘包', '個'], ['球拍球棒', '🎯', '打擊座', '個'],
  ['民俗體育', '⭕', '呼拉圈', '個'], ['民俗體育', '➰', '短跳繩', '個'], ['民俗體育', '➿', '長跳繩', '個'], ['民俗體育', '🪀', '扯鈴', '組'],
  ['民俗體育', '🌀', '陀螺', '顆'], ['民俗體育', '🤹', '高蹺', '個'], ['民俗體育', '🌸', '毽子', '個'], ['民俗體育', '📋', '墊板', '個'],
  ['訓練器材', '🚧', '三角錐(架上)', '個/疊'], ['訓練器材', '🔺', '三角錐(地上)', '個'], ['訓練器材', '🔘', '圓盤', '個'], ['訓練器材', '🏃', '欄架', '個'],
  ['訓練器材', '⭕', '訓練圈(大)', '個'], ['訓練器材', '⭕', '訓練圈(中)', '個'], ['訓練器材', '⭕', '訓練圈(小)', '個'],
  ['體適能', '🧘', '仰臥捲腹墊', '個'], ['體適能', '📏', '坐姿體前彎測量器', '個'], ['體適能', '👟', '立定跳遠墊', '個'],
  ['其他', '🏃', '接力棒', '支'], ['其他', '🌈', '彩虹傘', '個'], ['其他', '🥏', '飛盤', '個'], ['其他', '🥏', '軟飛盤', '個'],
  ['其他', '🍩', '軟飛盤(甜甜圈)', '個'], ['其他', '🎀', '頭帶', '個'], ['其他', '🐔', '叫叫雞', '個'], ['其他', '🏉', '橄欖球帶', '條']
];

// 網站 img/ 裡有現成照片的品項；其他先用圖示，之後在管理頁拍照補上
var HAS_PHOTO = 'i01 i02 i05 i06 i07 i08 i09 i10 i11 i12 i14 i15 i16 i17 i19 i20 i23 i24 i26 i28 i29 i31 i35 i39 i40 i42 i44'.split(' ');

function setup() {
  var ss = getSs_();
  upgrade_(ss);
  logSheet_(ss); itemSheet_(ss); adminPin_(); secret_();
  rebuild_(ss);
  Logger.log('試算表：' + ss.getUrl());
  return ss.getUrl();
}

// 第一版的試算表沒有照片欄，補上內建照片；已經有照片欄就不動
function upgrade_(ss) {
  var old = ss.getSheetByName('庫存現況'), sh = ss.getSheetByName(ITEMS), n = sh ? sh.getLastRow() - 1 : 0;
  if (old && !ss.getSheetByName(STOCK)) old.setName(STOCK);
  if (n < 1 || sh.getRange(1, 7).getValues()[0][0] !== '') return;
  head_(sh, 1, ITEM_HEAD);
  sh.getRange(2, 7, n, 1).setValues(sh.getRange(2, 1, n, 1).getValues().map(function (r) {
    return [HAS_PHOTO.indexOf(String(r[0])) >= 0 ? 'img/' + r[0] + '.jpg' : ''];
  }));
}

// ---------- 入口 ----------
function doGet(e) {
  var p = (e && e.parameter) || {};
  try {
    var ss = getSs_();
    if (p.action === 'state') return out_(state_(ss));
    if (p.action === 'photos') return out_({ ok: true, photos: photos_(ss) });
    return out_({ ok: true, app: 'sports-loan', api: 1, time: Date.now() });
  } catch (err) { return out_(fail_(err)); }
}

function doPost(e) {
  var body;
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}') || {}; } catch (x) { return out_({ ok: false, error: '資料格式錯誤' }); }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    if (body.action === 'login') return out_(login_(String(body.pin || '')));
    var ss = getSs_(), admin = okToken_(body.token);
    if (/^(log|config|setpin|photo)$/.test(body.action || '') && !admin) return out_({ ok: false, auth: false, error: '請重新輸入管理密碼' });

    if (body.action === 'log') return out_(log_(ss, Number(body.days) || 0));
    if (body.action === 'setpin') {
      var pin = String(body.pin || '');
      if (!/^\d{4,6}$/.test(pin) || pin === '1234') return out_({ ok: false, error: '管理密碼請用 4～6 位數字，且不能用 1234' });
      PropertiesService.getScriptProperties().setProperty('ADMIN_PIN', pin);
      return out_({ ok: true });
    }
    if (body.action === 'config') {
      if (body.config) saveConfig_(body.config);
      if (body.items) saveItems_(ss, body.items);
      rebuild_(ss);
      return out_(state_(ss));
    }
    if (body.action === 'photo') {
      savePhoto_(ss, String(body.id || ''), String(body.data || ''));
      return out_(state_(ss));
    }
    var saved = upsert_(ss, body.lines || [], admin);
    if (saved.length) rebuild_(ss);
    var res = state_(ss);
    res.saved = saved;
    return out_(res);
  } catch (err) {
    return out_(fail_(err));
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

function fail_(err) { return { ok: false, error: String(err && err.message || err) }; }

// ---------- 管理密碼與通行證 ----------
function props_() { return PropertiesService.getScriptProperties(); }
function adminPin_() { return props_().getProperty('ADMIN_PIN') || '1234'; }
function secret_() {
  var s = props_().getProperty('SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); props_().setProperty('SECRET', s); }
  return s;
}
function sign_(s) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(s, secret_(), Utilities.Charset.UTF_8)); }
function okToken_(t) {
  t = String(t || '');
  var i = t.indexOf('.');
  if (i < 1) return false;
  var exp = Number(t.slice(0, i));
  return exp > Date.now() && sign_('admin|' + exp) === t.slice(i + 1);
}
function login_(pin) {
  var cache = CacheService.getScriptCache(), fails = Number(cache.get('pinfail') || 0);
  if (fails >= 8) return { ok: false, error: '密碼錯太多次，請 10 分鐘後再試' };
  if (pin !== adminPin_()) {
    cache.put('pinfail', String(fails + 1), 600);
    return { ok: false, error: '密碼不對' };
  }
  cache.remove('pinfail');
  var exp = Date.now() + 12 * 3600e3;
  return { ok: true, token: exp + '.' + sign_('admin|' + exp), exp: exp, mustChange: pin === '1234' };
}

// ---------- 讀取 ----------
function state_(ss) {
  var since = Date.now() - RECENT_DAYS * 864e5;
  return {
    ok: true, api: 1, time: Date.now(), pinLen: adminPin_().length, config: config_(), items: readItems_(ss),
    lines: readLog_(ss).filter(function (r) {
      return isOpen_(r) || (r[C.status] !== '已作廢' && (ms_(r[C.outAt]) > since || ms_(r[C.inAt]) > since));
    }).map(publicLine_)
  };
}

function log_(ss, days) {
  var since = days ? Date.now() - days * 864e5 : 0;
  return {
    ok: true, time: Date.now(),
    lines: readLog_(ss).filter(function (r) {
      return !since || isOpen_(r) || ms_(r[C.outAt]) >= since || ms_(r[C.inAt]) >= since;
    }).map(fullLine_)
  };
}

function isOpen_(r) { return r[C.status] !== '已作廢' && Number(r[C.back] || 0) < Number(r[C.qty] || 0); }

function fullLine_(r) {
  return {
    id: String(r[C.id]), loan: String(r[C.loan]), item: String(r[C.item]), iname: String(r[C.iname]), qty: Number(r[C.qty]) || 0, unit: String(r[C.unit]),
    name: String(r[C.name]), email: String(r[C.email]), role: String(r[C.role]), cls: String(r[C.cls]), memo: String(r[C.memo]),
    outAt: ms_(r[C.outAt]), back: Number(r[C.back]) || 0, inAt: ms_(r[C.inAt]) || null, void: r[C.status] === '已作廢', updated: ms_(r[C.updated])
  };
}

// 公開資料：姓名遮蔽；who 是同一個人的代號（畫面用來把同一人借的東西歸在一起，看不出是誰）
function publicLine_(r) {
  var l = fullLine_(r);
  l.who = sign_('who|' + (l.email || [l.role, l.cls, l.name].join('|'))).slice(0, 12);
  l.name = mask_(l.name);
  delete l.email; delete l.memo;
  return l;
}

// 王小明 → 王○明、王明 → 王○
function mask_(s) {
  var a = Array.from(String(s || ''));
  if (a.length <= 1) return a.join('');
  if (a.length === 2) return a[0] + '○';
  return a[0] + new Array(a.length - 1).join('○') + a[a.length - 1];
}

// ---------- 寫入 ----------
// 一般借還只能新增借用、更新已還數量；作廢要通行證。
function upsert_(ss, lines, admin) {
  if (!lines.length) return [];
  if (lines.length > 300) throw new Error('一次送出的資料太多');
  var sh = logSheet_(ss), rows = readLog_(ss), index = {}, items = {}, now = Date.now(), saved = [], add = [];
  rows.forEach(function (r, i) { index[String(r[C.id])] = i; });
  readItems_(ss).forEach(function (it) { items[it.id] = it; });
  lines.forEach(function (l) {
    var id = l && String(l.id || '');
    if (!/^[\w-]{6,40}$/.test(id)) return;
    saved.push(id);
    var i = index[id], upd = Math.min(Number(l.updated) || now, now + 6e4);
    if (i !== undefined) {
      var r = rows[i];
      if (ms_(r[C.updated]) > upd) return;  // 試算表上的比較新
      var q = Number(r[C.qty]), back = int_(l.back, 0, q), isVoid = admin ? !!l.void : r[C.status] === '已作廢';
      var inAt = back > 0 ? new Date(when_(l.inAt, now)) : '';
      var tail = [back, inAt, status_(q, back, isVoid), upd, now];
      sh.getRange(i + 2, C.back + 1, 1, tail.length).setValues([tail]);  // 只寫會變的欄位
      tail.forEach(function (v, k) { r[C.back + k] = v; });
      return;
    }
    var it = items[String(l.item || '')], qty = int_(l.qty, 1, 999), bk = int_(l.back, 0, qty);
    var row = [
      id, safe_(l.loan, 40), safe_(l.item, 40), safe_(it ? it.name : l.iname, 40), qty, safe_(it ? it.unit : l.unit, 10),
      safe_(l.name, 40), safe_(l.email, 80), safe_(l.role, 10), safe_(l.cls, 20), safe_(l.memo, 60),
      new Date(when_(l.outAt, now)), bk, bk > 0 ? new Date(when_(l.inAt, now)) : '', status_(qty, bk, false), upd, now
    ];
    index[id] = rows.length;
    rows.push(row);
    add.push(row);
  });
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, HEAD.length).setValues(add);
  return saved;
}

function status_(qty, back, isVoid) { return isVoid ? '已作廢' : back >= qty ? '已歸還' : back > 0 ? '部分歸還' : '借出中'; }
function int_(v, lo, hi) { v = Math.floor(Number(v)); return Math.max(lo, Math.min(hi, isFinite(v) ? v : lo)); }
function when_(t, now) { t = Number(t); return t > now - 30 * 864e5 && t <= now + 6e4 ? t : now; }
// 網址是公開的：擋掉會被試算表當成公式執行的內容
function safe_(s, max) {
  s = String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
  return /^[=+\-@']/.test(s) ? "'" + s : s;
}

// ---------- 設定與品項 ----------
function config_() {
  var c = {}, o = {};
  try { c = JSON.parse(props_().getProperty('CONFIG') || '{}') || {}; } catch (e) {}
  Object.keys(DEFAULT_CONFIG).forEach(function (k) { o[k] = c[k] === undefined ? DEFAULT_CONFIG[k] : c[k]; });
  return o;
}
function saveConfig_(c) {
  var o = config_();
  Object.keys(DEFAULT_CONFIG).forEach(function (k) { if (c[k] !== undefined && typeof c[k] === typeof DEFAULT_CONFIG[k]) o[k] = c[k]; });
  props_().setProperty('CONFIG', JSON.stringify(o));
}

function readItems_(ss) {
  var sh = itemSheet_(ss), n = sh.getLastRow() - 1, seen = {};
  if (n < 1) return [];
  return sh.getRange(2, 1, n, ITEM_HEAD.length).getValues().map(function (r) {
    var name = String(r[3]).trim(), qty = r[5] === '' ? null : Number(r[5]);
    return { id: String(r[0]).trim() || name, cat: String(r[1]).trim() || '其他', icon: String(r[2]).trim() || '🏅', name: name, unit: String(r[4]).trim() || '個', qty: qty === null || !isFinite(qty) || qty < 0 ? null : Math.floor(qty), photo: photo_(r[6]) };
  }).filter(function (it) { if (!it.name || seen[it.id]) return false; seen[it.id] = 1; return true; });
}

// 照片欄：網站裡的 img/ 檔案、https 圖片網址，或 up:版本（存在「照片」工作表）
function photo_(s) { s = String(s || '').trim(); return /^(up:\d{1,15}|img\/[\w.-]+|https:\/\/[^\s"'<>\\]{4,400})$/.test(s) ? s : ''; }

function photoSheet_(ss) {
  var sh = ss.getSheetByName(PHOTO);
  if (!sh) { sh = ss.insertSheet(PHOTO); head_(sh, 1, ['代號', '版本', '照片資料（請勿修改）']); sh.getRange('A:C').setNumberFormat('@'); }
  return sh;
}
function photos_(ss) {
  var sh = photoSheet_(ss), n = sh.getLastRow() - 1, o = {};
  if (n > 0) sh.getRange(2, 1, n, 3).getValues().forEach(function (r) { o[String(r[0])] = { v: String(r[1]), data: String(r[2]) }; });
  return o;
}
function savePhoto_(ss, id, data) {
  // 一格最多 5 萬字；畫面會先把照片縮小
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(data) || data.length > 48000) throw new Error('照片格式不對或太大');
  var items = itemSheet_(ss), n = items.getLastRow() - 1, at = -1;
  items.getRange(2, 1, n, 1).getValues().forEach(function (r, i) { if (String(r[0]) === id) at = i; });
  if (at < 0) throw new Error('找不到這個品項，請先儲存品項');
  var sh = photoSheet_(ss), m = sh.getLastRow() - 1, row = m + 2, v = String(Date.now());
  if (m > 0) sh.getRange(2, 1, m, 1).getValues().forEach(function (r, i) { if (String(r[0]) === id) row = i + 2; });
  sh.getRange(row, 1, 1, 3).setValues([[id, v, data]]);
  items.getRange(at + 2, 7).setValue('up:' + v);
}

function saveItems_(ss, items) {
  var rows = items.slice(0, 300).filter(function (it) { return it && String(it.name || '').trim(); }).map(function (it) {
    return [safe_(it.id || Utilities.getUuid().slice(0, 8), 40), safe_(it.cat || '其他', 20), safe_(it.icon, 10), safe_(it.name, 40), safe_(it.unit || '個', 10), it.qty === null || it.qty === '' || it.qty === undefined ? '' : int_(it.qty, 0, 9999), photo_(it.photo)];
  });
  if (!rows.length) throw new Error('品項清單不能是空的');
  var sh = itemSheet_(ss);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, ITEM_HEAD.length).clearContent();
  sh.getRange(2, 1, rows.length, ITEM_HEAD.length).setValues(rows);
}

// ---------- 試算表 ----------
function getSs_() {
  var active = null;
  try { active = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) {}
  if (active) return active;
  var id = props_().getProperty('SS_ID');
  if (id) return SpreadsheetApp.openById(id);
  var ss = SpreadsheetApp.create('體育器材借還紀錄');
  props_().setProperty('SS_ID', ss.getId());
  return ss;
}

function head_(sh, row, head) { sh.getRange(row, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#E7F6EC'); sh.setFrozenRows(row); }

function logSheet_(ss) {
  var sh = ss.getSheetByName(LOG);
  if (!sh) {
    sh = ss.insertSheet(LOG);
    head_(sh, 1, HEAD);
    sh.getRange('A:D').setNumberFormat('@'); sh.getRange('F:K').setNumberFormat('@');
    sh.getRange('L:L').setNumberFormat('yyyy/mm/dd hh:mm'); sh.getRange('N:N').setNumberFormat('yyyy/mm/dd hh:mm');
    sh.setColumnWidths(12, 3, 125); sh.setColumnWidth(8, 200);
    sh.hideColumns(1, 3); sh.hideColumns(16, 2);
  }
  return sh;
}

function itemSheet_(ss) {
  var sh = ss.getSheetByName(ITEMS);
  if (!sh) {
    sh = ss.insertSheet(ITEMS);
    head_(sh, 1, ITEM_HEAD);
    sh.getRange('A:E').setNumberFormat('@'); sh.getRange('G:G').setNumberFormat('@');
    sh.setColumnWidth(4, 170); sh.setColumnWidth(6, 180);
    var rows = DEFAULT_ITEMS.map(function (d, i) { var id = 'i' + ('0' + (i + 1)).slice(-2); return [id, d[0], d[1], d[2], d[3], '', HAS_PHOTO.indexOf(id) >= 0 ? 'img/' + id + '.jpg' : '']; });
    sh.getRange(2, 1, rows.length, ITEM_HEAD.length).setValues(rows);
  }
  return sh;
}

function readLog_(ss) {
  var sh = logSheet_(ss), n = sh.getLastRow() - 1;
  return n < 1 ? [] : sh.getRange(2, 1, n, HEAD.length).getValues();
}

function ms_(v) { return v instanceof Date ? v.getTime() : Number(v) > 0 ? Number(v) : 0; }

function rebuild_(ss) {
  var open = readLog_(ss).filter(isOpen_), out = {}, today = new Date(), stamp = Utilities.formatDate(today, 'Asia/Taipei', 'yyyy/MM/dd HH:mm');
  today.setHours(0, 0, 0, 0);
  open.forEach(function (r) { var k = String(r[C.item]); out[k] = (out[k] || 0) + Number(r[C.qty]) - Number(r[C.back] || 0); });

  var rows = open.sort(function (a, b) { return ms_(a[C.outAt]) - ms_(b[C.outAt]); }).map(function (r) {
    return [safe_(r[C.name], 40), safe_(r[C.cls], 20), safe_(r[C.role], 10), safe_(r[C.iname], 40), Number(r[C.qty]) - Number(r[C.back] || 0), safe_(r[C.unit], 10), new Date(ms_(r[C.outAt])), ms_(r[C.outAt]) < today.getTime() ? '逾期' : '', safe_(r[C.memo], 60), safe_(r[C.email], 80)];
  });
  table_(ss, OPEN, '更新時間：' + stamp + '　未歸還 ' + rows.length + ' 項（自動重算，請勿手動修改）',
    ['借用人', '班級座號', '身分', '品項', '未還數量', '單位', '借出時間', '逾期', '用途', '帳號'], rows, 7, function (r) { return r[7] ? '#FFE4E4' : '#FFFFFF'; });

  // 有填總數量才列出庫存欄位
  var items = readItems_(ss), stocked = items.some(function (it) { return it.qty !== null; });
  var stock = items.map(function (it) {
    var o = out[it.id] || 0, r = [safe_(it.cat, 20), safe_(it.name, 40), o, safe_(it.unit, 10)];
    return stocked ? r.concat(it.qty === null ? ['', ''] : [it.qty, it.qty - o]) : r;
  });
  table_(ss, STOCK, '更新時間：' + stamp + '（自動重算，請勿手動修改）',
    ['分類', '品項', '借出中', '單位'].concat(stocked ? ['總數量', '在器材室'] : []), stock, 0, function (r) { return r[2] ? '#FFF1E6' : '#FFFFFF'; });
}

function table_(ss, name, note, head, rows, dateCol, color) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name, 0);
  sh.clear();
  sh.getRange(1, 1).setValue(note).setFontColor('#6B6E85');
  head_(sh, 2, head);
  if (!rows.length) return;
  var rg = sh.getRange(3, 1, rows.length, head.length);
  rg.setValues(rows);
  rg.setBackgrounds(rows.map(function (r) { var c = color(r); return head.map(function () { return c; }); }));
  if (dateCol) sh.getRange(3, dateCol, rows.length, 1).setNumberFormat('yyyy/mm/dd hh:mm');
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
