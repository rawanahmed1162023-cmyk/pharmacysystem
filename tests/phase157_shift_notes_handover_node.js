'use strict';
// المرحلة 157: دفتر ملاحظات الورديات كتسليم متصل
// (جولة 2026-12-24 21:29) بأرقام مستقلة: صباحية تكتب
// «اطلب 100 علبة» وملاحظة تسليم درج، المالك يشتري
// 100×37.43=3,743 ويبيع 10×60=600 (مخزون 90، مجمل
// 225.70، دلتا درج −3,143)، مسائية تنجز ملاحظة الطلب
// باسمها ولا ترى المنجزة ولا تحذف ملاحظة غيرها، والمالك
// يرى المنجزة ويحذف بتدقيق. القصّ عند 500 يجب أن يكون
// صادقًا: open_count هو الكل، وopen_truncated/
// done_truncated يقولان إن المعروض أحدث 500 فقط،
// وملخص الواجهة يعدّ الكل لا المعروض.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = process.env.BERSHAMA_REPO ||
  path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + ' :: ' +
      JSON.stringify(detail));
  } else console.log('ok - ' + name);
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 0.005,
    'expected ' + expected + ' got ' + actual);
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase157-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || tempDir,
    getVersion: () => '2.19.37-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false; this.restore = () => {};
    this.focus = () => {}; this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} },
  shell: { openPath: async () => '' }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
require(path.join(REPO, 'index.js'));
whenReadyCallback();
const Database = require('better-sqlite3');
const dbPath = path.join(
  appData, 'pharmacysystem-training', 'pharmacy.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) {
    return { success: false,
      message: String(error && error.message ? error.message : error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
const drawer = () => one(
  "SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount " +
  "ELSE -amount END),0) AS v FROM cashbox_transactions").v;
let seq = 0;
const key = (n) => 'p157-' + n + '-' + (++seq);
const login = (u, p) => call('auth:login', { username: u, password: p });

async function main() {
  db.exec('DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests; ' +
    'DELETE FROM shift_notes;');
  const ownerLogin = await login('demo', 'demo1234');
  check('owner login', ownerLogin.success !== false, ownerLogin);
  const morning = await call('users:create', {
    username: 'morning157', displayName: 'صباحية 157',
    password: 'MorningPass157!', role: 'morning' });
  const evening = await call('users:create', {
    username: 'evening157', displayName: 'مسائية 157',
    password: 'EveningPass157!', role: 'evening' });
  check('shift users created',
    morning.success === true && evening.success === true,
    { morning, evening });
  await call('treasury:addManual', { direction: 'in', amount: 10000,
    notes: 'عهدة اختبار 157', attempt_key: key('float') });
  const drawer0 = drawer();
  const profit0 = await call('reports:getProfit', 'all');

  // صباحية تكتب التسليم؛ ضغط مزدوج بنفس مفتاح المحاولة
  // لا يكرر الملاحظة.
  await call('auth:logout');
  await login('morning157', 'MorningPass157!');
  const orderPayload = {
    text: 'اطلب 100 علبة دواء 157 من المورد — ناقص على الرف',
    attempt_key: key('note-order') };
  const noteOrder = await call('notes:add', orderPayload);
  const noteOrderAgain = await call('notes:add', orderPayload);
  check('morning writes order note once despite double submit',
    Number.isInteger(noteOrder.id) &&
    noteOrderAgain.id === noteOrder.id &&
    one('SELECT COUNT(*) c FROM shift_notes').c === 1,
    { noteOrder, noteOrderAgain });
  const noteDrawer = await call('notes:add', {
    text: 'تسليم درج: فكة نصف جنيهات في الظرف الأزرق',
    attempt_key: key('note-drawer') });
  const noteHtml = await call('notes:add', {
    text: '<b>عميل</b> هيعدي بالليل & يستلم',
    attempt_key: key('note-html') });
  check('drawer + html-text notes written',
    Number.isInteger(noteDrawer.id) &&
    Number.isInteger(noteHtml.id), { noteDrawer, noteHtml });
  const empty = await call('notes:add', { text: '   ' });
  const tooLong = await call('notes:add',
    { text: 'ا'.repeat(1001) });
  check('empty and >1000 refused, nothing stored',
    empty.success === false && tooLong.success === false &&
    one('SELECT COUNT(*) c FROM shift_notes').c === 3,
    { empty, tooLong });
  eq('notes move no drawer money', drawer(), drawer0);

  // المالك ينفذ الطلب: شراء 100×37.43 وبيع 10×60
  await call('auth:logout');
  await login('demo', 'demo1234');
  const sup = await call('suppliers:add',
    { name: 'مورد 157', attempt_key: key('sup') });
  const med = await call('medicines:add', {
    name: 'دواء 157', barcode: 'P157-1', selling_price: 60,
    min_stock: 0, attempt_key: key('med') });
  const buy = await call('purchases:complete', {
    supplierId: sup.id, invoiceNumber: 'P157-INV',
    items: [{ medicineId: med.id, quantity: 100,
      batchNumber: 'B157', expiryDate: '2027-06-01',
      purchasePrice: 37.43, sellingPrice: 60 }],
    paidNow: 3743, paymentMethod: 'cash', attempt_key: key('buy') });
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }],
    paidCash: 600, attempt_key: key('sale') });
  eq('purchase 100x37.43=3743', buy.total, 3743);
  eq('sale 10x60=600', sale.total, 600);
  eq('stock 90 after journey',
    one('SELECT COALESCE(SUM(quantity),0) q FROM batches ' +
      'WHERE medicine_id=?', med.id).q, 90);
  eq('drawer delta -3743+600', drawer() - drawer0, -3143);
  const profit1 = await call('reports:getProfit', 'all');
  eq('gross profit delta 225.70',
    profit1.gross_profit - profit0.gross_profit, 225.70);

  // مسائية تستلم: ترى المفتوح، تنجز طلب غيرها باسمها،
  // لا تحذف ملاحظة غيرها، ولا ترى المنجزة ولو طلبتها.
  await call('auth:logout');
  await login('evening157', 'EveningPass157!');
  let list = await call('notes:list', { includeDone: true });
  eq('evening sees 3 open', list.open_count, 3);
  check('newest first, author stamped',
    list.notes[0].id === noteHtml.id &&
    list.notes[0].author_name === 'صباحية 157', list.notes[0]);
  const delOther = await call('notes:delete', noteDrawer.id);
  check('evening cannot delete morning note',
    delOther.success === false, delOther);
  const done = await call('notes:setDone', { id: noteOrder.id });
  check('evening completes morning order note',
    done.success === true, done);
  const doneAgain = await call('notes:setDone', { id: noteOrder.id });
  check('second done refused, no overwrite',
    doneAgain.success === false &&
    one('SELECT done_by_name n FROM shift_notes WHERE id=?',
      noteOrder.id).n === 'مسائية 157', doneAgain);
  list = await call('notes:list', { includeDone: true });
  eq('open count drops to 2', list.open_count, 2);
  check('done hidden from non-owner even when asked',
    !list.notes.some(n => n.id === noteOrder.id), list.notes);
  check('non-owner gets no done count leak',
    !list.done_count, list.done_count);
  eq('handover actions move no drawer money',
    drawer() - drawer0, -3143);

  // المالك يرى المنجزة باسم منفذها؛ إعادة تسمية المنفذة
  // لا تعيد كتابة التاريخ؛ حذف المالك مدقق بالنص والصاحب.
  await call('auth:logout');
  await login('demo', 'demo1234');
  list = await call('notes:list', { includeDone: true });
  const doneRow = list.notes.find(n => n.id === noteOrder.id);
  check('owner sees done note with executor name+time',
    Boolean(doneRow) &&
    doneRow.done_by_name === 'مسائية 157' &&
    Boolean(doneRow.done_at), doneRow);
  eq('owner done_count is 1', list.done_count, 1);
  check('no truncation flags when small',
    list.open_truncated === false &&
    list.done_truncated === false, list);
  await call('users:update', { id: evening.id,
    displayName: 'مسائية جديدة 157', role: 'evening' });
  check('rename does not rewrite done_by snapshot',
    one('SELECT done_by_name n FROM shift_notes WHERE id=?',
      noteOrder.id).n === 'مسائية 157');
  const ownerDelete = await call('notes:delete', noteDrawer.id);
  const delAudit = one(
    "SELECT user_id, details FROM audit_log " +
    "WHERE action='shift_note_delete' AND entity_id=?",
    noteDrawer.id);
  check('owner delete audited with text and author',
    ownerDelete.success === true && Boolean(delAudit) &&
    delAudit.details.includes('الظرف الأزرق') &&
    delAudit.details.includes('صباحية 157'),
    { ownerDelete, delAudit });

  // القصّ الصادق: 505 مفتوحة + منجزة واحدة قائمة.
  // المعروض أحدث 500 مفتوحة، والعدد الكلي والقصّ معلنان،
  // والمنجزة خلف المفتوحة لا تختفي صامتًا.
  const insertNote = db.prepare(
    'INSERT INTO shift_notes (text, created_by, author_name) ' +
    'VALUES (?, ?, ?)');
  const bulk = db.transaction(() => {
    for (let i = 1; i <= 505; i++) {
      insertNote.run('ملاحظة جماعية 157 رقم ' + i,
        morning.id, 'صباحية 157');
    }
  });
  bulk();
  // المفتوح الآن: 505 جماعية + ملاحظة HTML = 506
  list = await call('notes:list', { includeDone: true });
  eq('open_count counts all 506, not shown 500',
    list.open_count, 506);
  eq('shown rows capped at 500', list.notes.length, 500);
  check('open truncation declared',
    list.open_truncated === true, list.open_truncated);
  eq('done_count still 1 behind the cap', list.done_count, 1);
  check('done truncation declared when crowded out',
    list.done_truncated === true, list.done_truncated);
  check('oldest open note is the one crowded out',
    !list.notes.some(n => n.id === noteHtml.id) &&
    list.notes.every(n => !n.done_at), list.notes.length);
  // إنجاز 10 جماعية يفسح مكانًا: مفتوح 496، منجزة 11،
  // المعروض 496+4 والقصّ في المنجزة وحدها معلن.
  db.exec('UPDATE shift_notes SET done_at=CURRENT_TIMESTAMP, ' +
    'done_by_name=\'مسائية 157\' WHERE id IN ' +
    '(SELECT id FROM shift_notes WHERE done_at IS NULL ' +
    'ORDER BY id DESC LIMIT 10)');
  list = await call('notes:list', { includeDone: true });
  eq('open_count 496 after 10 done', list.open_count, 496);
  eq('done_count 11', list.done_count, 11);
  check('open no longer truncated, done still declared',
    list.open_truncated === false &&
    list.done_truncated === true,
    { o: list.open_truncated, d: list.done_truncated });
  eq('shown 496 open + 4 done',
    list.notes.filter(n => !n.done_at).length + 'x' +
    list.notes.filter(n => n.done_at).length === '496x4'
      ? 1 : 0, 1);
  // غير المالك: قصّ المفتوح معلن، ولا عدد منجزة يتسرب
  await call('auth:logout');
  await login('morning157', 'MorningPass157!');
  db.exec('UPDATE shift_notes SET done_at=NULL, ' +
    'done_by=NULL, done_by_name=NULL WHERE text LIKE ' +
    '\'ملاحظة جماعية 157%\' AND done_at IS NOT NULL');
  list = await call('notes:list', { includeDone: true });
  eq('non-owner open_count all 506', list.open_count, 506);
  check('non-owner open truncation declared, done hidden',
    list.open_truncated === true && !list.done_count &&
    list.notes.every(n => !n.done_at), list.done_count);

  // «عرض المزيد» يوصل للأقدم المدفون بنفس الترتيب:
  // إزاحة 500 تجيب الست المفتوحة الباقية ومنها الأقدم،
  // وإزاحة غلط مرفوضة خادميًا.
  const more = await call('notes:list',
    { includeDone: true, offset: 500 });
  eq('offset page returns remaining 6 open',
    more.notes.filter(n => !n.done_at).length, 6);
  check('oldest buried note reachable via offset',
    more.notes.some(n => n.id === noteHtml.id), more.notes.length);
  check('no open truncation after offset page',
    more.open_truncated === false && more.has_more === false,
    { o: more.open_truncated, h: more.has_more });
  const badOffset = await call('notes:list', { offset: -1 });
  const fracOffset = await call('notes:list', { offset: 1.5 });
  check('invalid offsets refused server-side',
    badOffset.success === false && fracOffset.success === false,
    { badOffset, fracOffset });

  // أسطح الواجهة والدليل تقول نفس الحقيقة
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const guide = fs.readFileSync(
    path.join(REPO, 'USER_GUIDE.md'), 'utf8');
  check('note text rendered as text, never HTML',
    html.includes('text.textContent = note.text'));
  check('UI summary counts all open, declares truncation',
    html.includes('result.open_count') &&
    html.includes('open_truncated') &&
    html.includes('done_truncated') &&
    html.includes('shiftNotesMoreBtn'));
  check('multiline note keeps its lines on screen',
    html.includes("whiteSpace = 'pre-wrap'"));
  check('double-load race guarded by generation counter',
    html.includes('shiftNotesGeneration') &&
    html.includes('generation !== shiftNotesGeneration') &&
    html.includes('shiftNotesLoadingMore || shiftNotesLoading'));
  const guideNotes = guide.slice(
    guide.indexOf('## 14. دفتر ملاحظات الورديات'),
    guide.indexOf('## 15. البيع بالشريط'));
  check('guide states the 500 honesty rule',
    guideNotes.includes('أحدث 500'));

  console.log(checks + ' checks, ' + failures + ' failures');
  if (failures) process.exitCode = 1;
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
