/* 體育器材借還站 — 點器材與數量借出、點名字歸還；資料都在雲端（Google 試算表） */
(function () {
  'use strict';

  // 雲端後端（Apps Script 網頁應用程式）。公開沒關係：一般查詢只有遮蔽過的姓名，其他都要管理密碼。
  var API = 'https://script.google.com/macros/s/AKfycbyvE7hM7iuBOy5925-2W6X78yFWHOLG9yA-Zp7AWF6Eet4axFRklMJhCLZMxMNiPW85/exec';
  // 在自己電腦測試時可改用模擬後端：localStorage 的 sl.api
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) API = ls('sl.api') || API;

  // 借用人 Google 登入：沿用場地預約、平板借還同一個 Firebase 專案
  var FIREBASE_CONFIG = { apiKey: 'AIzaSyCq54PZl6uYgW4Tei-BBZr_uMmfn9AWILk', authDomain: 'award-seat.firebaseapp.com', projectId: 'award-seat', appId: '1:848306139968:web:48d02efaf32161a5f240a5' };

  var $ = function (id) { return document.getElementById(id); };
  var WK = '日一二三四五六', DAY = 864e5;

  var cfg = { title: '體育器材室', auth: 'google', classes: 8, stuDomain: '', tchDomain: '', autoLogout: true };
  var items = [], lines = [], dirty = {}, loaded = false, pinLen = 4, skew = 0;

  function ls(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch (e) {}
    return null;
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function now() { return Date.now() + skew; }  // 用雲端的時間，平板時鐘不準也沒關係
  function uid() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function sod(t) { return new Date(t).setHours(0, 0, 0, 0); }
  function hm(t) { var d = new Date(t); return p2(d.getHours()) + ':' + p2(d.getMinutes()); }
  function when(t) {
    var today = sod(now()), d = new Date(t);
    if (t >= today) return '今天 ' + hm(t);
    if (t >= today - DAY) return '昨天 ' + hm(t);
    return (d.getMonth() + 1) + '/' + d.getDate() + '（' + WK[d.getDay()] + '）' + hm(t);
  }
  function full(t) { if (!t) return ''; var d = new Date(t); return d.getFullYear() + '/' + p2(d.getMonth() + 1) + '/' + p2(d.getDate()) + ' ' + hm(t); }
  function left(l) { return l.void ? 0 : Math.max(0, l.qty - l.back); }
  function isLate(l) { return left(l) > 0 && l.outAt < sod(now()); }
  function by(id) { return lines.filter(function (l) { return l.id === id; })[0]; }
  function itemOf(id) { return items.filter(function (i) { return i.id === id; })[0]; }

  // ---------- 提示 ----------
  function toast(msg, bad, ms, undo) {
    var el = document.createElement('div');
    el.className = 'toast' + (bad ? ' bad' : '');
    el.innerHTML = '<span>' + esc(msg) + '</span>';
    if (undo) {
      var b = document.createElement('button');
      b.textContent = '復原';
      b.onclick = function () { el.remove(); undo(); };
      el.appendChild(b);
    }
    $('toasts').appendChild(el);
    while ($('toasts').children.length > 2) $('toasts').firstChild.remove();
    setTimeout(function () { el.remove(); }, ms || 4000);
  }
  var flashT = 0;
  function flash(kind, icon, t1, t2) {
    var f = $('flash');
    f.className = 'flash ' + kind + ' show';
    [icon, t1, t2].forEach(function (t, i) { f.children[i].textContent = t; });
    clearTimeout(flashT);
    flashT = setTimeout(function () { f.classList.remove('show'); }, 2200);
  }

  // ---------- 雲端 ----------
  var sync = { busy: false, again: false, ok: 0, err: '' }, syncT = 0;

  function call(opt, what) {
    if (!API) return Promise.reject(new Error('還沒有設定雲端後端'));
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 25000);
    // 字串內容＝text/plain，不會觸發 CORS 預檢，Apps Script 才收得到
    var req = opt ? fetch(API, { method: 'POST', body: JSON.stringify(opt), signal: ctl.signal }) : fetch(API + '?action=' + (what || 'state'), { signal: ctl.signal });
    return req.then(function (r) { return r.json(); }, function () { throw new Error('連不上網路'); }).then(function (j) {
      clearTimeout(t);
      if (!j || !j.ok) { var e = new Error((j && j.error) || '雲端回應錯誤'); e.auth = j && j.auth; throw e; }
      return j;
    }, function (e) { clearTimeout(t); throw e; });
  }

  function apply(j) {
    loaded = true; pinLen = j.pinLen || 4; skew = j.time - Date.now();
    cfg = j.config; items = j.items;
    ls('sl.cache', JSON.stringify({ config: cfg, items: items }));  // 只有設定與品項，斷線時也能先開
    var mine = lines.filter(function (l) { return dirty[l.id]; });
    lines = j.lines.filter(function (l) { return !dirty[l.id]; }).concat(mine);
    trimCart();
    loadPhotos();
  }

  // 平板上只暫存還沒送到雲端的借還動作
  function savePending() { ls('sl.pending', JSON.stringify(lines.filter(function (l) { return dirty[l.id]; }))); }

  function touch(l) { l.updated = Math.max(Math.round(now()), (l.updated || 0) + 1); dirty[l.id] = 1; }
  function changed() { savePending(); render(); clearTimeout(syncT); syncT = setTimeout(syncNow, 300); }

  function syncNow() {
    if (sync.busy) { sync.again = true; return Promise.resolve(); }
    sync.busy = true;
    var recs = lines.filter(function (l) { return dirty[l.id]; }).slice(0, 200), sent = {};
    recs.forEach(function (l) { sent[l.id] = l.updated; });
    return call(recs.length ? { lines: recs } : null).then(function (j) {
      (j.saved || []).forEach(function (id) { var l = by(id); if (!l || l.updated === sent[id]) delete dirty[id]; });
      apply(j);
      sync.ok = Date.now(); sync.err = '';
    }).catch(function (e) { sync.err = e.message; }).then(function () {
      sync.busy = false;
      savePending(); render();
      if (sync.again) { sync.again = false; syncNow(); }
    });
  }

  // ---------- 主畫面 ----------
  var cat = '', find = '', cart = {}, person = null, role = '學生', grade = 0, klass = 0, seat = '';

  // 有照片用照片，沒有或載不到就用圖示
  var badPhoto = {}, uploads = {}, photoT = 0;
  function src(i) {
    if (!i || !i.photo) return '';
    if (i.photo.slice(0, 3) !== 'up:') return badPhoto[i.photo] ? '' : i.photo;
    var u = uploads[i.id];
    return u && 'up:' + u.v === i.photo ? u.data : '';
  }
  // 自己拍的照片存在試算表：只有換過照片時才重新下載
  function loadPhotos() {
    if (Date.now() - photoT < 20e3 || !items.some(function (i) { return /^up:/.test(i.photo) && !src(i); })) return;
    photoT = Date.now();
    call(null, 'photos').then(function (j) { uploads = j.photos; ls('sl.photos', JSON.stringify(uploads)); render(); }, function () {});
  }
  function pic(i) {
    return src(i) ? '<img class="ic" src="' + esc(src(i)) + '" alt="" decoding="sync" data-icon="' + esc(i.icon) + '">' : '<span class="ic" aria-hidden="true">' + esc(i ? i.icon : '🏅') + '</span>';
  }

  function outQty(id) { return lines.reduce(function (n, l) { return n + (l.item === id ? left(l) : 0); }, 0); }
  function maxQty(it) { return it.qty === null ? 999 : Math.max(0, it.qty - outQty(it.id)); }
  function trimCart() {
    Object.keys(cart).forEach(function (id) {
      var it = itemOf(id), n = it ? Math.min(cart[id], maxQty(it)) : 0;
      if (n > 0) cart[id] = n; else delete cart[id];
    });
  }
  function setQty(id, n) {
    var it = itemOf(id), max = maxQty(it);
    if (n > max) toast(max ? it.name + ' 只剩 ' + max + ' ' + it.unit : it.name + ' 已經借完了', true, 2500);
    n = Math.max(0, Math.min(n, max));
    if (n) cart[id] = n; else delete cart[id];
    if (!Object.keys(cart).length && !person) resetBorrow(true); else render();
  }
  function stepper(id, n, max) {
    return '<div class="step"><button data-s="-1" data-id="' + esc(id) + '" aria-label="減少">−</button><button class="n" data-s="0" data-id="' + esc(id) + '" aria-label="輸入數量">' + n +
      '</button><button data-s="1" data-id="' + esc(id) + '" aria-label="增加"' + (n >= max ? ' disabled' : '') + '>＋</button></div>';
  }

  // 搜尋：不分大小寫與全形半形，空白隔開的每個詞都要符合；品項名稱或分類都找得到
  function norm(s) { return String(s).normalize('NFKC').toLowerCase(); }
  function hit(i) { var t = norm(i.name + ' ' + i.cat); return norm(find).split(/\s+/).every(function (w) { return t.indexOf(w) >= 0; }); }
  function setFind(v) { find = v.trim(); if ($('find').value.trim() !== find) $('find').value = v; $('findX').hidden = !v; renderItems(); $('items').scrollTop = 0; }

  function renderItems() {
    var cats = [], list = items.filter(hit);
    items.forEach(function (i) { if (cats.indexOf(i.cat) < 0) cats.push(i.cat); });
    if (cats.indexOf(cat) < 0) cat = '';
    $('cats').hidden = !!find;  // 搜尋時跨所有分類找
    $('cats').innerHTML = [''].concat(cats).map(function (c) { return '<button data-c="' + esc(c) + '"' + (c === cat ? ' class="on"' : '') + '>' + esc(c || '全部') + '</button>'; }).join('');
    $('items').innerHTML = !items.length ? '<div class="none-msg"><b>☁️</b>' + (sync.err ? '連不上雲端：' + esc(sync.err) + '<br>會自動重試' : '正在載入器材…') + '</div>' :
      !list.length ? '<div class="none-msg"><b>🔍</b>找不到「' + esc(find) + '」<br>換個字試試，例如「球」「繩」</div>' :
      cats.filter(function (c) { return find ? list.some(function (i) { return i.cat === c; }) : !cat || c === cat; }).map(function (c) {
        return '<div class="ct">' + esc(c) + '</div><div class="grid">' + list.filter(function (i) { return i.cat === c; }).map(function (i) {
          var n = cart[i.id] || 0, max = maxQty(i);
          var sk = i.qty === null ? '' : max ? '剩 ' + max + '／' + i.qty + ' ' + i.unit : '借完了';
          return '<div class="it' + (n ? ' on' : '') + (max ? '' : ' none') + '"><button class="tap" data-add="' + esc(i.id) + '">' + pic(i) + '<span class="nm">' + esc(i.name) +
            '</span>' + (sk ? '<span class="sk">' + esc(sk) + '</span>' : '') + '</button>' + (n ? stepper(i.id, n, max) : '') + '</div>';
        }).join('') + '</div>';
      }).join('');
  }

  // 同一個人借的東西歸成一張卡；最近借的排前面
  function people() {
    var map = {}, list = [];
    lines.forEach(function (l) {
      if (!left(l)) return;
      var k = l.who || 'new:' + l.loan;
      if (!map[k]) list.push(map[k] = { key: k, name: l.name, cls: l.cls, role: l.role, lines: [], at: 0, late: false });
      map[k].lines.push(l);
      map[k].at = Math.max(map[k].at, l.outAt);
      if (isLate(l)) map[k].late = true;
    });
    list.forEach(function (p) { p.lines.sort(function (a, b) { return a.outAt - b.outAt; }); });
    return list.sort(function (a, b) { return b.at - a.at; });
  }
  function label(p) { return p.name || p.cls || '（沒有姓名）'; }
  function sub(p) { return [p.name ? p.cls : '', p.role === '教師' ? '老師' : p.role].filter(Boolean).join('・'); }

  function renderPeople() {
    var list = people(), late = list.filter(function (p) { return p.late; }).length;
    $('stOut').hidden = !list.length; $('stOut').textContent = '借用中 ' + list.length + ' 人';
    $('stLate').hidden = !late; $('stLate').textContent = '逾期 ' + late + ' 人';
    $('people').innerHTML = list.length ? list.map(function (p) {
      return '<button class="pp' + (p.late ? ' late' : '') + '" data-k="' + esc(p.key) + '"><div class="r1"><span class="who">' + esc(label(p)) + '</span><span class="sub">' + esc(sub(p)) + '　' + esc(when(p.at)) + '</span>' +
        (p.late ? '<span class="tag l">逾期</span>' : '') + '<span class="go">歸還 ›</span></div><div class="its">' +
        p.lines.map(function (l) { return esc(l.iname) + ' ' + left(l) + ' ' + esc(l.unit); }).join('、') + '</div></button>';
    }).join('') : '<div class="none-msg"><b>🎉</b>' + (loaded ? '目前沒有人借器材' : '正在載入…') + '</div>';
  }

  function render() {
    $('title').textContent = cfg.title || '體育器材室';
    document.title = (cfg.title || '體育器材室') + ' 借還站';
    renderItems(); renderPeople(); renderBorrow();
    var n = Object.keys(dirty).length, s = $('sync');
    s.className = 'sync' + (sync.err ? ' err' : '');
    s.textContent = sync.err ? '⚠️ 離線' + (n ? '・' + n + ' 筆待送出' : '') : n ? '⏫ 送出中' : sync.ok ? '☁️ 已同步' : '☁️ 連線中…';
  }

  // ---------- 借用單 ----------
  function renderBorrow() {
    var ids = Object.keys(cart), on = ids.length > 0 || !!person;
    $('pReturn').hidden = on; $('pBorrow').hidden = !on;
    if (!on) return;
    $('cart').innerHTML = ids.length ? items.filter(function (i) { return cart[i.id]; }).map(function (i) {
      return '<div class="row">' + pic(i) + '<span class="nm">' + esc(i.name) + '</span>' + stepper(i.id, cart[i.id], maxQty(i)) + '<span class="sub">' + esc(i.unit) + '</span></div>';
    }).join('') : '<p class="note">請在器材清單點選要借的器材</p>';
    var g = cfg.auth === 'google';
    $('personBox').hidden = !person; $('whoBox').hidden = !!person;
    if (person) $('personBox').innerHTML = '<div class="person"><div><b>✅ ' + esc(person.name) + '</b><span>' + esc(person.email) + '</span></div><button id="notMe">不是我</button></div>';
    [].forEach.call($('roles').children, function (b) { b.classList.toggle('on', b.dataset.r === role); });
    $('gBox').hidden = !g; $('mBox').hidden = g;
    var stu = role === '學生';
    $('gLabel').textContent = '用' + (stu ? '學生' : '老師') + ' Google 帳號登入';
    $('gNote').textContent = '請用 @' + (stu ? cfg.stuDomain : cfg.tchDomain) + ' 的帳號' + (cfg.autoLogout ? '，借完會自動登出。' : '。');
    $('stuBox').hidden = !stu;
    $('nameLbl').textContent = stu ? '姓名（選填）' : '姓名';
    var pick = function (id, n, cur, suf) { var h = ''; for (var i = 1; i <= n; i++) h += '<button data-v="' + i + '"' + (cur === i ? ' class="on"' : '') + '>' + i + suf + '</button>'; $(id).innerHTML = h; };
    pick('grade', 6, grade, ' 年'); pick('klass', Math.max(1, Math.min(20, cfg.classes || 8)), klass, ' 班');
    $('seat').textContent = seat || '—';
    $('btnOk').disabled = !ids.length;
    $('btnOk').textContent = ids.length ? '確認借出 ' + ids.length + ' 種器材' : '確認借出';
  }

  function resetBorrow(click) {
    cart = {}; person = null; role = '學生'; grade = klass = 0; seat = '';
    $('name').value = $('memo').value = $('bErr').textContent = '';
    if (document.activeElement) document.activeElement.blur();
    $('bScroll').scrollTop = 0;
    find = $('find').value = ''; $('findX').hidden = true;
    render();
    if (needLogout) finishGoogle(click);
  }
  function bErr(m) { $('bErr').textContent = m; if (m) $('bErr').scrollIntoView({ block: 'nearest' }); }

  function confirmBorrow() {
    var b = person;
    if (!b && cfg.auth === 'google') return bErr('請先按上面的按鈕登入學校 Google 帳號');
    if (!b && role === '學生') {
      if (!grade || !klass || !+seat) return bErr('請選年級、班級並按座號');
      b = { name: $('name').value.trim(), email: '', role: role, cls: grade + p2(klass) + '班' + (+seat) + '號' };
    }
    if (!b) {
      b = { name: $('name').value.trim(), email: '', role: role, cls: '' };
      if (!b.name) return bErr('請填寫姓名');
    }
    var loan = uid(), t = Math.round(now()), memo = $('memo').value.trim(), what = [];
    items.forEach(function (i) {
      if (!cart[i.id]) return;
      var l = { id: uid(), loan: loan, item: i.id, iname: i.name, unit: i.unit, qty: cart[i.id], back: 0, name: b.name, email: b.email, role: b.role, cls: b.cls, memo: memo, outAt: t, inAt: null, void: false };
      touch(l); lines.push(l);
      what.push(i.name + ' ' + l.qty + ' ' + i.unit);
    });
    flash('', '🎉', '借出成功！', what.join('、'));
    resetBorrow(true);
    changed();
  }

  // ---------- 歸還 ----------
  var ret = null;  // { name, rows: [{id, n}] }
  function openReturn(key) {
    var p = people().filter(function (x) { return x.key === key; })[0];
    if (!p) return;
    ret = { name: label(p), rows: p.lines.map(function (l) { return { id: l.id, n: left(l) }; }) };
    $('rTitle').textContent = '📥 ' + ret.name + (p.name && p.cls ? '（' + p.cls + '）' : '');
    renderReturn(); show('mReturn');
  }
  function renderReturn() {
    var sum = 0, all = 0;
    $('rRows').innerHTML = ret.rows.map(function (r) {
      var l = by(r.id), max = l ? left(l) : 0, it = l && itemOf(l.item);
      if (!max) return '';
      r.n = Math.min(r.n, max); sum += r.n; all += max;
      return '<div class="row">' + pic(it) + '<span class="nm">' + esc(l.iname) + '<small>' + esc(when(l.outAt)) + ' 借，還有 ' + max + ' ' + esc(l.unit) + '沒還</small></span>' + stepper(r.id, r.n, max) + '</div>';
    }).join('');
    $('rOk').disabled = !sum;
    $('rOk').textContent = sum && sum < all ? '歸還這些（還差 ' + (all - sum) + '）' : '歸還';
    if (!all) hide('mReturn');
  }
  function confirmReturn() {
    var done = [], undo = [];
    ret.rows.forEach(function (r) {
      var l = by(r.id);
      if (!l || !r.n) return;
      var before = l.back;
      l.back = Math.min(l.qty, l.back + r.n);
      l.inAt = Math.round(now());
      touch(l);
      undo.push([l.id, before, l.back]);
      done.push(l.iname + ' ' + (l.back - before) + ' ' + l.unit);
    });
    hide('mReturn');
    if (!done.length) return;
    flash('back', '✅', ret.name + ' 已歸還', done.join('、'));
    toast('已歸還：' + done.join('、'), false, 8000, function () {
      undo.forEach(function (u) { var l = by(u[0]); if (l && l.back === u[2]) { l.back = u[1]; l.inAt = u[1] ? l.inAt : null; touch(l); } });
      changed(); toast('已改回借用中');
    });
    changed();
  }

  // ---------- 數量鍵盤 ----------
  var num = null;
  function askNum(title, cur, max, cb) {
    num = { buf: '', cur: cur, max: max, cb: cb };
    $('nTitle').textContent = title;
    $('nMsg').textContent = max < 999 ? '最多 ' + max : '';
    $('nVal').textContent = cur;
    show('mNum');
  }
  function numKey(k) {
    num.buf = k === '⌫' ? num.buf.slice(0, -1) : k === 'C' ? '' : (num.buf + k).slice(0, 3).replace(/^0+(?=\d)/, '');
    if (+num.buf > num.max) num.buf = String(num.max);
    $('nVal').textContent = num.buf || '0';
    num.cur = +num.buf;
  }

  // 共用：− 數字 ＋
  function onStep(e, get, set, title) {
    var b = e.target.closest('button[data-s]');
    if (!b) return false;
    var id = b.dataset.id, d = +b.dataset.s, c = get(id);
    if (d) set(id, c.n + d); else askNum(title(id), c.n, c.max, function (n) { set(id, n); });
    return true;
  }

  // ---------- Google 登入 ----------
  var fb = null, fbLoad = null, needLogout = false, signing = false;
  function loadFirebase() {
    if (!fbLoad) fbLoad = ['app', 'auth'].reduce(function (p, f) {
      return p.then(function () {
        return new Promise(function (res, rej) {
          var s = document.createElement('script');
          s.src = 'https://www.gstatic.com/firebasejs/10.12.0/firebase-' + f + '-compat.js'; s.onload = res; s.onerror = rej;
          document.head.appendChild(s);
        });
      });
    }, Promise.resolve()).then(function () {
      var a = firebase.initializeApp(FIREBASE_CONFIG, 'sports-loan').auth();
      return a.setPersistence(firebase.auth.Auth.Persistence.NONE).then(function () { fb = a; });  // 登入狀態不留在平板
    }).catch(function () { fbLoad = null; });
    return fbLoad;
  }
  function signIn() {
    if (!fb) { bErr('登入元件還在載入，請稍等再按一次'); loadFirebase(); return; }
    var r = role, dom = r === '學生' ? cfg.stuDomain : cfg.tchDomain, pv = new firebase.auth.GoogleAuthProvider();
    pv.setCustomParameters({ hd: dom, prompt: 'select_account' });
    needLogout = signing = true; bErr('');
    // 一定要在點擊當下呼叫，Safari 才不會擋彈出視窗
    fb.signInWithPopup(pv).then(function (c) {
      var email = String(c.user.email || '').toLowerCase(), name = c.user.displayName || email.split('@')[0];
      fb.signOut();
      if (email.slice(-dom.length - 1) !== '@' + dom.toLowerCase()) return bErr('請用 @' + dom + ' 的帳號登入（剛剛是 ' + email + '）');
      person = { name: name, email: email, role: r, cls: '' };
      render();
    }).catch(function (e) {
      var c = e.code || '';
      bErr(c === 'auth/popup-blocked' ? '登入視窗被擋住了：請到「設定 → Safari」關閉「阻擋彈出式視窗」' : /popup-closed|cancelled-popup/.test(c) ? '登入視窗已關閉，請再按一次登入' :
        c === 'auth/network-request-failed' ? '網路連線失敗，請稍後再試' : '登入失敗：' + (c || e.message));
    }).then(function () { signing = false; active(); });
  }
  // 把這台平板的 Google 登入清掉，下一個人才不會選到前一個人的帳號（只有點擊當下能開新分頁）
  function finishGoogle(click) {
    needLogout = false;
    if (!cfg.autoLogout) return;
    var pop = function () {
      var w = window.open('https://accounts.google.com/Logout', 'sl_logout');
      if (w) setTimeout(function () { w.close(); }, 2500);
      return !!w;
    };
    if (click && pop()) return;
    var b = document.createElement('button');
    b.className = 'lock';
    b.innerHTML = '🔒 請點一下，完成 Google 登出<small>上一位借用人還沒登出</small>';
    b.onclick = function () { pop(); b.remove(); };
    document.body.appendChild(b);
  }

  // ---------- 管理 ----------
  var admin = { token: '', until: 0 }, pin = '', pinBusy = false, tab = 'log', days = 1, log = [], draft = [];

  function askAdmin() {
    if (admin.token && Date.now() < admin.until) return openAdmin();
    pin = ''; pinBusy = false; $('pMsg').textContent = ''; dots(); show('mPin');
  }
  function dots() { var h = ''; for (var i = 0; i < pinLen; i++) h += '<i' + (i < pin.length ? ' class="f"' : '') + '></i>'; $('pDots').innerHTML = h; }
  function pinKey(k) {
    if (pinBusy) return;
    pin = k === 'C' ? '' : k === '⌫' ? pin.slice(0, -1) : pin + k;
    dots();
    if (pin.length < pinLen) return;
    pinBusy = true; $('pMsg').textContent = '確認中…';
    call({ action: 'login', pin: pin }).then(function (j) {
      admin.token = j.token; $('pinWarn').hidden = !j.mustChange;
      hide('mPin'); openAdmin();
    }, function (e) { $('pMsg').textContent = e.message; }).then(function () { pin = ''; pinBusy = false; dots(); });
  }
  function adminCall(o) {
    o.token = admin.token;
    return call(o).catch(function (e) {
      if (e.auth === false) { admin.token = ''; hide('mAdmin'); askAdmin(); }
      toast(e.message, true, 6000);
      throw e;
    });
  }
  function openAdmin() {
    admin.until = Date.now() + 3 * 60e3;
    draft = items.map(function (i) { return Object.assign({}, i); });
    $('sAuth').value = cfg.auth; $('sStu').value = cfg.stuDomain; $('sTch').value = cfg.tchDomain; $('sOut').checked = !!cfg.autoLogout;
    $('sTitle').value = cfg.title; $('sClasses').value = cfg.classes; $('sPin').value = '';
    show('mAdmin'); setTab(tab);
  }
  function setTab(t) {
    tab = t;
    [].forEach.call($('tabs').children, function (b) { b.classList.toggle('on', b.dataset.t === t); });
    [].forEach.call(document.querySelectorAll('[data-p]'), function (p) { p.hidden = p.dataset.p !== t; });
    if (t === 'log') loadLog();
    if (t === 'items') renderDraft();
  }

  function loadLog() {
    [].forEach.call(document.querySelectorAll('#logTools .chip'), function (b) { b.classList.toggle('on', +b.dataset.d === days); });
    log = []; $('logTable').innerHTML = ''; $('logSum').textContent = '讀取中…';
    var want = days;
    adminCall({ action: 'log', days: days }).then(function (j) { if (want === days) { log = j.lines; renderLog(); } }, function (e) { $('logSum').textContent = e.message; });
  }
  function logRows() {
    var q = $('logQ').value.trim().toLowerCase(), since = days ? sod(now()) - (days - 1) * DAY : 0;
    return log.filter(function (l) {
      return (left(l) || l.outAt >= since || (l.inAt || 0) >= since) && (!q || [l.name, l.email, l.cls, l.iname, l.memo].join(' ').toLowerCase().indexOf(q) >= 0);
    }).sort(function (a, b) { return b.outAt - a.outAt; });
  }
  function stat(l) { return l.void ? '已作廢' : !left(l) ? '已歸還' : isLate(l) ? '逾期' : l.back ? '部分歸還' : '借用中'; }
  function renderLog() {
    var rows = logRows(), open = rows.filter(left).length;
    $('logSum').textContent = '共 ' + rows.length + ' 筆' + (open ? '，' + open + ' 筆還沒還完' : '') + (rows.length > 300 ? '（只顯示最新 300 筆，完整資料請匯出）' : '');
    $('logTable').innerHTML = '<tr><th>借用人</th><th>器材</th><th>借出</th><th>歸還</th><th>狀態</th><th></th></tr>' + rows.slice(0, 300).map(function (l) {
      var s = stat(l);
      return '<tr' + (l.void ? ' class="void"' : '') + '><td><b>' + esc(l.name || l.cls) + '</b>' + [l.name ? l.cls : '', l.email, l.memo].filter(Boolean).map(function (x) { return '<div class="note">' + esc(x) + '</div>'; }).join('') + '</td><td>' + esc(l.iname) + ' ' + l.qty + ' ' + esc(l.unit) +
        (l.back && left(l) ? '<div class="note">已還 ' + l.back + '</div>' : '') + '</td><td class="t">' + esc(when(l.outAt)) + '</td><td class="t">' + (l.inAt ? esc(when(l.inAt)) : '—') + '</td><td><span class="tag ' + (l.void ? 'v' : s === '逾期' ? 'l' : left(l) ? 'o' : '') + '">' + s + '</span></td><td>' +
        (left(l) ? '<button class="btn" data-a="back" data-id="' + esc(l.id) + '">歸還</button> ' : '') + '<button class="btn" data-a="void" data-id="' + esc(l.id) + '">' + (l.void ? '還原' : '作廢') + '</button></td></tr>';
    }).join('');
  }
  function logAct(b) {
    var l = log.filter(function (x) { return x.id === b.dataset.id; })[0];
    if (!l) return;
    if (b.dataset.a === 'back') { l.back = l.qty; l.inAt = Math.round(now()); }
    else {
      if (!l.void && !confirm('把「' + (l.name || l.cls) + ' 借 ' + l.iname + ' ' + l.qty + ' ' + l.unit + '」作廢？作廢後視為沒有借過。')) return;
      l.void = !l.void;
    }
    l.updated = Math.max(Math.round(now()), l.updated + 1);
    renderLog();
    adminCall({ lines: [l] }).then(function (j) { apply(j); render(); }, loadLog);
  }
  function csv() {
    var q = function (v) {
      v = String(v == null ? '' : v);
      if (/^[=+\-@]/.test(v)) v = "'" + v;  // 避免 Excel 當成公式
      return '"' + v.replace(/"/g, '""') + '"';
    };
    var out = [['借用人', '帳號', '身分', '班級座號', '器材', '數量', '單位', '已還', '用途', '借出時間', '歸還時間', '狀態']].concat(logRows().reverse().map(function (l) {
      return [l.name, l.email, l.role, l.cls, l.iname, l.qty, l.unit, l.back, l.memo, full(l.outAt), full(l.inAt), stat(l)];
    })).map(function (r) { return r.map(q).join(','); }).join('\r\n');
    var a = document.createElement('a'), d = new Date();
    a.href = URL.createObjectURL(new Blob(['\ufeff' + out], { type: 'text/csv;charset=utf-8' }));
    a.download = cfg.title + '借用紀錄_' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '.csv';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }

  function renderDraft() {
    var f = function (i, k, v, w, extra) { return '<td style="min-width:' + w + 'px"><input data-i="' + i + '" data-f="' + k + '" value="' + esc(v == null ? '' : v) + '" ' + (extra || '') + '></td>'; };
    $('itTable').innerHTML = '<tr><th></th><th>品項</th><th>單位</th><th>分類</th><th>圖示</th><th>順序</th><th></th></tr>' + draft.map(function (d, i) {
      return '<tr><td style="white-space:nowrap">' + pic(d) + ' <label class="btn cam" title="換照片">📷<input type="file" accept="image/*" data-photo="' + i + '" aria-label="換照片"></label>' + (d.photo ? '<button class="btn" data-nophoto="' + i + '" aria-label="移除照片">✕</button>' : '') + '</td>' + f(i, 'name', d.name, 170, 'maxlength="30" aria-label="品項"') + f(i, 'unit', d.unit, 66, 'maxlength="6" aria-label="單位"') +
        f(i, 'cat', d.cat, 110, 'maxlength="12" list="catList" aria-label="分類"') + f(i, 'icon', d.icon, 58, 'maxlength="8" aria-label="圖示"') +
        '<td style="white-space:nowrap"><button class="btn" data-m="-1" data-i="' + i + '" aria-label="上移">↑</button> <button class="btn" data-m="1" data-i="' + i + '" aria-label="下移">↓</button></td><td><button class="btn" data-del="' + i + '">刪除</button></td></tr>';
    }).join('') + '<datalist id="catList">' + draft.map(function (d) { return d.cat; }).filter(function (c, i, a) { return c && a.indexOf(c) === i; }).map(function (c) { return '<option value="' + esc(c) + '">'; }).join('') + '</datalist>';
  }
  // 拍照或選照片 → 縮小成小圖 → 存到試算表
  function usePhoto(input) {
    var d = draft[+input.dataset.photo], file = input.files[0];
    if (!file) return;
    if (!itemOf(d.id)) return toast('新品項請先按「儲存品項」，再換照片', true);
    var img = new Image(), url = URL.createObjectURL(file);
    img.onload = function () {
      var k = Math.min(1, 360 / Math.max(img.width, img.height)), c = document.createElement('canvas'), q = 0.85, data;
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      var x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      do { data = c.toDataURL('image/jpeg', q); q -= 0.1; } while (data.length > 45000 && q > 0.2);
      toast('照片上傳中…');
      adminCall({ action: 'photo', id: d.id, data: data }).then(function (j) {
        apply(j);
        d.photo = itemOf(d.id).photo;
        uploads[d.id] = { v: d.photo.slice(3), data: data };
        ls('sl.photos', JSON.stringify(uploads));
        render(); renderDraft(); toast(d.name + ' 的照片已更換');
      }, function () {});
    };
    img.onerror = function () { URL.revokeObjectURL(url); toast('這個檔案不是圖片', true); };
    img.src = url;
  }
  function saved(j, msg) { apply(j); render(); toast(msg); }
  function busy(btn, p) { btn.disabled = true; var done = function () { btn.disabled = false; }; p.then(done, done); }
  function saveItems() {
    var empty = draft.filter(function (d) { return !String(d.name).trim(); }).length;
    if (empty) return toast('有品項沒有填名稱', true);
    busy($('itSave'), adminCall({ action: 'config', items: draft }).then(function (j) { saved(j, '品項已儲存，共 ' + j.items.length + ' 項'); openAdmin(); }));
  }
  function saveSet() {
    var np = $('sPin').value.trim(), dom = function (id) { return $(id).value.trim().replace(/^@/, '').toLowerCase(); };
    if (np && (!/^\d{4,6}$/.test(np) || np === '1234')) return toast('管理密碼請用 4～6 位數字，且不能用 1234', true);
    if ($('sAuth').value === 'google' && (!dom('sStu') || !dom('sTch'))) return toast('請填寫帳號網域', true);
    var c = { auth: $('sAuth').value, stuDomain: dom('sStu'), tchDomain: dom('sTch'), autoLogout: $('sOut').checked, title: $('sTitle').value.trim() || '體育器材室', classes: Math.max(1, Math.min(20, +$('sClasses').value || 8)) };
    busy($('sSave'), (np ? adminCall({ action: 'setpin', pin: np }) : Promise.resolve()).then(function () {
      if (np) $('pinWarn').hidden = true;
      return adminCall({ action: 'config', config: c });
    }).then(function (j) { $('sPin').value = ''; saved(j, np ? '設定與新密碼已儲存' : '設定已儲存'); if (cfg.auth === 'google') loadFirebase(); }));
  }

  // ---------- 視窗與閒置 ----------
  function show(id) { $(id).hidden = false; }
  function hide(id) { $(id).hidden = true; }
  var last = Date.now();
  function active() { last = Date.now(); }
  function tick() {
    var d = new Date(now()), idle = Date.now() - last;
    $('clock').textContent = (d.getMonth() + 1) + '/' + d.getDate() + '（' + WK[d.getDay()] + '）' + hm(now());
    if (signing) return;
    if (idle > 120e3 && (Object.keys(cart).length || person)) { resetBorrow(false); toast('太久沒有動作，已取消這次借用'); }
    if (idle > 60e3) { if (find) setFind(''); hide('mReturn'); hide('mNum'); hide('mPin'); }
    if (idle > 5 * 60e3) { hide('mAdmin'); admin.token = ''; }
    if (document.visibilityState === 'visible' && Date.now() - Math.max(sync.ok, lastTry) > (idle < 5 * 60e3 ? 30e3 : 180e3)) { lastTry = Date.now(); syncNow(); }
  }
  var lastTry = 0;

  // ---------- 事件 ----------
  function on(id, fn, ev) { $(id).addEventListener(ev || 'click', fn); }
  function pad(id, keys, fn, cls) {
    $(id).innerHTML = keys.map(function (k) { return '<button data-k="' + k + '"' + (cls || '') + '>' + k + '</button>'; }).join('');
    on(id, function (e) { var b = e.target.closest('button[data-k]'); if (b) fn(b.dataset.k); });
  }
  var cartGet = function (id) { return { n: cart[id] || 0, max: maxQty(itemOf(id)) }; }, cartTitle = function (id) { return itemOf(id).name + ' 要借幾' + itemOf(id).unit.charAt(0) + '？'; };
  document.addEventListener('error', function (e) {
    var t = e.target;
    if (t.tagName !== 'IMG' || !t.dataset.icon) return;
    badPhoto[t.getAttribute('src')] = 1;
    var s = document.createElement('span');
    s.className = 'ic'; s.textContent = t.dataset.icon;
    t.replaceWith(s);
  }, true);
  document.addEventListener('pointerdown', active, true);
  document.addEventListener('keydown', active, true);
  document.addEventListener('click', function (e) {
    var c = e.target.closest('[data-close]');
    if (c) hide(c.closest('.modal').id);
    else if (e.target.classList.contains('modal') && e.target.id !== 'mAdmin') hide(e.target.id);
  });
  // 注音還沒選字時先不篩選，選好字再找
  on('find', function (e) { if (!e.isComposing) setFind(e.target.value); }, 'input');
  on('find', function (e) { setFind(e.target.value); }, 'compositionend');
  on('findX', function () { $('find').value = ''; setFind(''); });
  on('cats', function (e) { var b = e.target.closest('button'); if (b) { cat = b.dataset.c; renderItems(); $('items').scrollTop = 0; } });
  on('items', function (e) {
    if (onStep(e, cartGet, setQty, cartTitle)) return;
    var b = e.target.closest('[data-add]');
    if (b) setQty(b.dataset.add, (cart[b.dataset.add] || 0) + 1);
  });
  on('cart', function (e) { onStep(e, cartGet, setQty, cartTitle); });
  on('people', function (e) { var b = e.target.closest('.pp'); if (b) openReturn(b.dataset.k); });
  on('rRows', function (e) {
    var row = function (id) { return ret.rows.filter(function (r) { return r.id === id; })[0]; };
    onStep(e, function (id) { return { n: row(id).n, max: left(by(id)) }; }, function (id, n) { row(id).n = Math.max(0, n); renderReturn(); }, function (id) { return by(id).iname + ' 還幾' + by(id).unit.charAt(0) + '？'; });
  });
  on('rOk', confirmReturn);
  pad('nPad', ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'], numKey);
  on('nOk', function () { hide('mNum'); num.cb(num.cur); });
  on('roles', function (e) { var b = e.target.closest('button'); if (b) { role = b.dataset.r; bErr(''); renderBorrow(); } });
  on('grade', function (e) { var b = e.target.closest('button'); if (b) { grade = +b.dataset.v; renderBorrow(); } });
  on('klass', function (e) { var b = e.target.closest('button'); if (b) { klass = +b.dataset.v; renderBorrow(); } });
  pad('seatPad', ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '⌫'], function (k) { seat = k === '⌫' ? seat.slice(0, -1) : (seat + k).slice(0, 2).replace(/^0/, ''); renderBorrow(); });
  on('btnGoogle', signIn);
  on('personBox', function (e) { if (e.target.id === 'notMe') { person = null; if (Object.keys(cart).length) render(); else resetBorrow(true); } });
  ['name', 'memo', 'find'].forEach(function (id) { on(id, function (e) { if (e.key === 'Enter') e.target.blur(); }, 'keydown'); });
  on('btnCancel', function () { resetBorrow(true); });
  on('btnOk', confirmBorrow);
  on('btnAdmin', askAdmin);
  pad('pPad', ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'], pinKey);
  document.addEventListener('keydown', function (e) { if (!$('mPin').hidden) { if (/^\d$/.test(e.key)) pinKey(e.key); if (e.key === 'Backspace') pinKey('⌫'); } });
  on('tabs', function (e) { var b = e.target.closest('button'); if (b) setTab(b.dataset.t); });
  on('logTools', function (e) { var b = e.target.closest('.chip'); if (b) { days = +b.dataset.d; loadLog(); } });
  on('logQ', renderLog, 'input');
  on('btnCsv', csv);
  on('logTable', function (e) { var b = e.target.closest('button[data-a]'); if (b) logAct(b); });
  on('itTable', function (e) { if (e.target.dataset.photo) usePhoto(e.target); }, 'change');
  on('itTable', function (e) { var t = e.target; if (t.dataset.f) draft[+t.dataset.i][t.dataset.f] = t.value; }, 'input');
  on('itTable', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.nophoto) draft[+b.dataset.nophoto].photo = '';
    else if (b.dataset.del) draft.splice(+b.dataset.del, 1);
    else { var i = +b.dataset.i, j = i + +b.dataset.m; if (!draft[j]) return; var x = draft[i]; draft[i] = draft[j]; draft[j] = x; }
    renderDraft();
  });
  on('itAdd', function () {
    draft.push({ id: '', icon: '🏅', name: '', unit: '個', qty: null, photo: '', cat: draft.length ? draft[draft.length - 1].cat : '其他' });
    renderDraft();
    $('itTable').querySelector('tr:last-of-type [data-f=name]').focus();
  });
  on('itSave', saveItems);
  on('sSave', saveSet);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && !signing) syncNow(); });
  window.addEventListener('online', syncNow);

  // ---------- 啟動 ----------
  try {
    var c = JSON.parse(ls('sl.cache') || 'null');
    if (c && c.items) { cfg = c.config; items = c.items; }
    uploads = JSON.parse(ls('sl.photos') || '{}') || {};
    lines = (JSON.parse(ls('sl.pending') || '[]') || []).filter(function (l) { return l && l.id; });
    lines.forEach(function (l) { dirty[l.id] = 1; });
  } catch (e) { lines = []; }
  render();
  tick();
  setInterval(tick, 5000);
  syncNow().then(function () { if (cfg.auth === 'google') loadFirebase(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
})();
