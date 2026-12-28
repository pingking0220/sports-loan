// node tests/test_backend.js
const m = require('./mock_server').create();
let bad = 0;
const ok = (name, cond, extra) => { if (!cond) bad++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra) : '')); };
const t = Date.now();
const line = (id, o) => Object.assign({ id, loan: 'loan-0001', item: 'i01', qty: 3, back: 0, name: '王小明', email: 's1@stu.lsps.tp.edu.tw', role: '學生', cls: '', memo: '', outAt: t, updated: t }, o);
const find = (r, id) => r.lines.find(l => l.id === id);
m.setup();

let s = m.get({ action: 'state' });
ok('45 個品項、6 個分類', s.items.length === 45 && new Set(s.items.map(i => i.cat)).size === 6, s.items.length);
ok('總數量預設不限制', s.items.every(i => i.qty === null));
ok('桌球單位是袋', s.items.find(i => i.name === '桌球').unit === '袋');

ok('密碼錯誤被拒', !m.post({ action: 'login', pin: '0000' }).ok);
const lg = m.post({ action: 'login', pin: '1234' }), T = lg.token;
ok('預設密碼可登入並要求更換', lg.ok && lg.mustChange);
ok('不能把密碼改回 1234', !m.post({ action: 'setpin', token: T, pin: '1234' }).ok);
ok('改密碼', m.post({ action: 'setpin', token: T, pin: '246810' }).ok && !m.post({ action: 'login', pin: '1234' }).ok && !m.post({ action: 'login', pin: '246810' }).mustChange);
['log', 'config', 'setpin'].forEach(a => ok('沒通行證不能 ' + a, m.post({ action: a, token: '9999999999999.x' }).auth === false));

ok('沒填總數量就不列庫存欄位', m.sheets.find(x => x.name === '品項借出').cells[1].length === 4);
let r = m.post({ lines: [line('line-0001'), line('line-0002', { item: 'i20', qty: 1 }), line('line-0003', { loan: 'loan-0002', name: '林美玲', email: 't@lsps.tp.edu.tw', role: '教師', memo: '四年級體育課' })] });
ok('借出 3 筆', r.saved.length === 3 && r.lines.length === 3);
ok('品項名稱與單位以雲端為準', find(r, 'line-0002').iname === '呼拉圈' && find(r, 'line-0002').unit === '個');
ok('姓名遮蔽、沒有帳號與用途', find(r, 'line-0001').name === '王○明' && !('email' in find(r, 'line-0001')) && !('memo' in find(r, 'line-0001')));
ok('同一人代號相同、不同人不同', find(r, 'line-0001').who === find(r, 'line-0002').who && find(r, 'line-0001').who !== find(r, 'line-0003').who);
ok('重送不會重複', m.post({ lines: [line('line-0001')] }).lines.length === 3);

r = m.post({ lines: [{ id: 'line-0001', back: 2, inAt: t + 1, updated: t + 1, name: '駭客', qty: 99, void: true }] });
ok('部分歸還；不能改姓名數量或作廢', find(r, 'line-0001').back === 2 && find(r, 'line-0001').qty === 3 && find(r, 'line-0001').name === '王○明');
r = m.post({ lines: [{ id: 'line-0001', back: 0, updated: t }] });
ok('較舊的更新不會蓋掉新的', find(r, 'line-0001').back === 2);
r = m.post({ lines: [{ id: 'line-0001', back: 50, inAt: t + 2, updated: t + 2 }] });
ok('歸還數量不會超過借出', find(r, 'line-0001').back === 3);
let log = m.post({ action: 'log', token: T, days: 0 });
ok('通行證看得到完整資料', log.lines.find(l => l.id === 'line-0003').name === '林美玲' && log.lines.find(l => l.id === 'line-0003').memo === '四年級體育課');
r = m.post({ lines: [{ id: 'line-0001', back: 0, updated: t + 3 }] });
ok('復原歸還', find(r, 'line-0001').back === 0 && find(r, 'line-0001').inAt === null);
r = m.post({ token: T, lines: [{ id: 'line-0002', back: 0, void: true, updated: t + 4 }] });
ok('通行證可作廢，作廢後不再顯示', !find(r, 'line-0002'));

r = m.post({ lines: [line('line-0009', { name: '=IMPORTXML("http://x")', memo: '+1', qty: -5, item: 'nope', iname: '=1+1' })] });
log = m.post({ action: 'log', token: T, days: 0 }).lines.find(l => l.id === 'line-0009');
ok('公式內容當成文字、數量至少 1', log.name.startsWith('=IMPORT') && log.iname === '=1+1' && log.qty === 1, log);
m.post({ lines: [{ id: 'line-0009', back: 1, updated: t + 5 }] });
ok('更新時不會重新變成公式', m.post({ action: 'log', token: T, days: 0 }).lines.find(l => l.id === 'line-0009').name.startsWith('=IMPORT'));
ok('整份試算表沒有任何公式', !JSON.stringify(m.sheets).includes('#FORMULA!'));
ok('壞掉的 ID 被忽略', m.post({ lines: [line('x'), null] }).saved.length === 0);

const items = m.get({ action: 'state' }).items;
items[0].qty = 10; items.push({ name: '碼錶', cat: '其他', icon: '⏱️', unit: '個', qty: '' });
r = m.post({ action: 'config', token: T, items, config: { title: '器材室', classes: 7, evil: 1, auth: 5 } });
ok('存品項與設定', r.items.length === 46 && r.items[0].qty === 10 && r.items[45].id && r.items[45].qty === null && r.config.title === '器材室' && r.config.auth === 'google' && !('evil' in r.config));
const stock = m.sheets.find(x => x.name === '品項借出').cells[2];
ok('品項借出：籃球借出 6；填了總數量才列庫存', stock[1] === '籃球' && stock[2] === 6 && stock[4] === 10 && stock[5] === 4, stock);
items[0].photo = 'javascript:alert(1)'; items[1].photo = 'https://example.com/a.jpg';
r = m.post({ action: 'config', token: T, items });
ok('照片只收 img/ 或 https', r.items[0].photo === '' && r.items[1].photo === 'https://example.com/a.jpg' && r.items[4].photo === 'img/i05.jpg');
ok('未歸還工作表有 2 列', m.sheets.find(x => x.name === '未歸還').cells.length === 4);
ok('品項不能存成空的', !m.post({ action: 'config', token: T, items: [] }).ok);
const jpg = 'data:image/jpeg;base64,' + 'A'.repeat(400);
ok('沒通行證不能換照片', m.post({ action: 'photo', id: 'i03', data: jpg }).auth === false);
ok('照片格式不對被拒', !m.post({ action: 'photo', token: T, id: 'i03', data: 'data:text/html,x' }).ok && !m.post({ action: 'photo', token: T, id: 'i03', data: jpg + 'A'.repeat(48000) }).ok);
m.post({ action: 'photo', token: T, id: 'i03', data: jpg });
r = m.post({ action: 'photo', token: T, id: 'i03', data: jpg + 'BB' });
let ph = m.get({ action: 'photos' }).photos;
ok('換照片：只留最新一張，品項指到新版本', Object.keys(ph).length === 1 && ph.i03.data.endsWith('BB') && r.items.find(i => i.id === 'i03').photo === 'up:' + ph.i03.v);
ok('存品項後照片還在', m.post({ action: 'config', token: T, items: r.items }).items.find(i => i.id === 'i03').photo === 'up:' + ph.i03.v);
for (let i = 0; i < 8; i++) m.post({ action: 'login', pin: '0' });
ok('連錯 8 次鎖住', /太多次/.test(m.post({ action: 'login', pin: '246810' }).error));
// 第一版試算表（沒有照片欄、庫存現況）升級
const v1 = require('./mock_server').create(); v1.setup();
const its = v1.sheets.find(s => s.name === '品項'), stk = v1.sheets.find(s => s.name === '品項借出');
its.cells = its.cells.map(x => x.slice(0, 6)); its.cells[1][3] = '改過名的籃球'; stk.name = '庫存現況';
v1.setup();
const its2 = v1.get({ action: 'state' }).items;
ok('舊試算表升級：補照片、保留原本修改', its2.length === 45 && its2[0].name === '改過名的籃球' && its2[0].photo === 'img/i01.jpg' && its2[2].photo === '' && v1.sheets.filter(s => s.name === '品項借出').length === 1 && !v1.sheets.some(s => s.name === '庫存現況'));
its.cells[1][6] = ''; v1.setup();
ok('已升級過的不會再動照片', v1.get({ action: 'state' }).items[0].photo === '');
console.log(bad ? bad + ' 項失敗' : '全部通過');
process.exit(bad ? 1 : 0);
