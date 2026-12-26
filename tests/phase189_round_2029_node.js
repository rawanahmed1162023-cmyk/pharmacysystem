'use strict';
// جولة 2026-12-25 18:39: مطبوع/تفاصيل الافتتاحي يجمعان
// بنودهما، تسمية medicines:view، حراس badInput والفاصلة.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function expectThrow(name, fn, part) {
  try { fn(); } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase189-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let dialogSavePath = null;
let dialogOpenPath = null;
let messageBoxResponse = 0;
let lastMessageBox = null;
const dialog = {
  showSaveDialog: async () => (dialogSavePath
    ? { canceled: false, filePath: dialogSavePath }
    : { canceled: true }),
  showOpenDialog: async () => (dialogOpenPath
    ? { canceled: false, filePaths: [dialogOpenPath] }
    : { canceled: true, filePaths: [] }),
  showMessageBox: async (win, options) => {
    lastMessageBox = options;
    return { response: messageBoxResponse };
  }
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.14.11-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, ipcMain,
  BrowserWindow: function () {},
  dialog,
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {}
};
let dbClosed = false;
let internalQuit = false;
let exitConfirmed = false;
let rendererCartCount = 0;
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH =
  path.join(tempDir, 'training-pharmacy-name.txt');
const { buildXlsx, parseXlsx, parseXlsxRows } = require(path.join(REPO, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const Database = require('better-sqlite3');
const { spawn } = require('child_process');
const preSlice = sliceBetween(
  INDEX_JS, 'const BACKUP_CORE_TABLES', 'app.whenReady()');
const combined = (preSlice + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .replaceAll('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;' +
  '\n;__exports.inspectBackupFile = inspectBackupFile;' +
  '\n;__exports.createRestoreSnapshot = createRestoreSnapshot;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-189')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});

// جولة 2026-12-25 20:29: إجمالي بند شراء مختوم لا يتحرك
// مع مجمع التشغيلة، ملخص وردية لا يعزل راتبًا للكاشير،
// فحص لقطة استعادة بالوليدة بالهوية المالية مرة واحدة.
(async () => {
// 1) شراء 100 × 37.43 بيع 45.50، بيع 30، مرتجع 10 مقفلة
call('treasury:addManual', {
  direction: 'in', amount: 100000, notes: 'عهدة اختبار 189',
  attempt_key: 'phase189-cash'
});
const supplierId = call('suppliers:add', { name: 'مورد 189' }).id;
const med = call('medicines:add', {
  name: 'Line Total 189', selling_price: 45.5, min_stock: 0
}).id;
const purchase = call('purchases:complete', {
  supplierId, invoiceNumber: 'P189', paidNow: 0,
  attempt_key: 'phase189-purchase',
  items: [{
    medicineId: med, quantity: 100, bonusQuantity: 0,
    batchNumber: 'LT189', expiryDate: '2028-06-01',
    purchasePrice: 37.43, sellingPrice: 45.5
  }]
});
const sale = call('sales:complete', {
  items: [{ id: med, quantity: 30, unit: 'box' }],
  attempt_key: 'phase189-sale'
});
const saleItem = one(
  'SELECT id FROM sale_items WHERE sale_id = ?', sale.saleId);
call('sales:return', {
  saleId: sale.saleId,
  items: [{ saleItemId: saleItem.id, quantity: 10, unit: 'box' }],
  reason: 'رجع 10 مقفلة', requestKey: 'phase189-return'
});
const details = call('purchases:getDetails', purchase.purchaseId);
check('line total frozen 374300 after sale+return',
  details.items[0].line_total_cents === 374300,
  JSON.stringify(details.items[0]));
check('lines sum to invoice total and due',
  details.items.reduce((s, i) => s + i.line_total_cents, 0) ===
    Math.round(details.purchase.total * 100) &&
  Math.round(details.purchase.due_amount * 100) === 374300,
  JSON.stringify(details.purchase));
check('stored stamp in purchase_items',
  one('SELECT line_total_cents AS c FROM purchase_items ' +
    'WHERE purchase_id = ?', purchase.purchaseId).c === 374300);
// صف قديم بلا ختم: الاشتقاق من كمية×سعر لا المجمع الحالي
db.prepare('UPDATE purchase_items SET line_total_cents = NULL, ' +
  'loose_value_cents = NULL WHERE purchase_id = ?')
  .run(purchase.purchaseId);
const legacy = call('purchases:getDetails', purchase.purchaseId);
check('legacy unstamped line derives qty x price 374300',
  legacy.items[0].line_total_cents === 374300,
  JSON.stringify(legacy.items[0]));

// 2) راتب نقدي 6,000 بيد المالك + كاشير افتراضي يضيّق الفترة
const salaryAt = new Date(Date.now() - 30000);
call('expenses:add', {
  title: 'راتب مسائي', amount: 6000, category: 'رواتب',
  payment_method: 'cash'
});
const cashierId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('cashier189', 'كاشير 189', ?, 'morning')`)
  .run(__exports.hashPassword('cashier-pass-189')).lastInsertRowid);
__exports.setUser({
  id: cashierId, username: 'cashier189',
  display_name: 'كاشير 189', role: 'morning',
  permissions_override: null,
  startedAt: new Date().toISOString()
});
// نهاية ماضية حرة في فترة مفتوحة: تُرفض لغير الكاشف
// (بوابة 20:29) فلا عزل بالطرح بين استعلامين.
expectThrow('cashier past open window rejected', () =>
  call('reports:shiftSummary', {
    from: salaryAt.toISOString(),
    to: new Date(salaryAt.getTime() + 10000).toISOString()
  }), 'للمالك بس');
// بداية ضيقة حتى الآن: تُثبّت على مرساة السلسلة
// والمنفذون الآخرون مجمّعون بلا أسماء.
const narrow = call('reports:shiftSummary', {
  from: salaryAt.toISOString()
});
check('cashier from pinned before salary minute',
  new Date(narrow.from).getTime() < salaryAt.getTime(),
  JSON.stringify({ from: narrow.from, to: narrow.to }));
check('no named other executor for cashier',
  narrow.executors.every((e) => e.user_id === cashierId ||
    (e.user_id === null &&
     e.display_name === 'منفذون آخرون')),
  JSON.stringify(narrow.executors));
check('no isolated -6000 owner line for cashier',
  !narrow.executors.some((e) => e.cash_net === -6000 &&
    e.user_id !== null),
  JSON.stringify(narrow.executors));
check('settlement_id hidden from cashier',
  narrow.settlement_id === null, String(narrow.settlement_id));
const current = call('reports:shiftSummary', {});
check('current period summary still works for cashier',
  typeof current.expected_drawer_total === 'number' &&
  current.executors.every((e) => e.user_id === cashierId ||
    e.display_name === 'منفذون آخرون'),
  JSON.stringify(current.executors));
// المالك يرى التفصيل كما كان
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
const ownerView = call('reports:shiftSummary', {
  from: salaryAt.toISOString(),
  to: new Date(salaryAt.getTime() + 60000).toISOString()
});
check('owner still sees named executors',
  ownerView.executors.some((e) => e.user_id === ownerId),
  JSON.stringify(ownerView.executors));

// فترة مقفلة مسجلة بحدّيها حرفيًا وبنهاية +دقيقة واجهة:
// تُقرأ كما خُتمت للكاشير بلا رفض ولا قفز (بوابة ثانية).
const recFrom = new Date(salaryAt.getTime() - 3600000);
const recTo = new Date(salaryAt.getTime() + 10000);
db.prepare(`
  INSERT INTO shift_closings
    (user_id, username, display_name, period_from, period_to,
     expected_cents, counted_cents, variance_cents)
  VALUES (?, 'cashier189', 'كاشير 189', ?, ?, 0, 0, 0)`)
  .run(cashierId, recFrom.toISOString(), recTo.toISOString());
__exports.setUser({
  id: cashierId, username: 'cashier189',
  display_name: 'كاشير 189', role: 'morning',
  permissions_override: null,
  startedAt: new Date().toISOString()
});
const recordedExact = call('reports:shiftSummary', {
  from: recFrom.toISOString(), to: recTo.toISOString()
});
check('recorded period exact bounds returned as sealed',
  recordedExact.from === recFrom.toISOString() &&
  recordedExact.to === recTo.toISOString(),
  JSON.stringify({ from: recordedExact.from, to: recordedExact.to }));
const recordedMinute = call('reports:shiftSummary', {
  from: recFrom.toISOString(),
  to: new Date(recTo.getTime() + 60000).toISOString()
});
check('recorded period +60s UI minute snaps to seal',
  recordedMinute.to === recTo.toISOString() &&
  recordedMinute.from === recFrom.toISOString(),
  JSON.stringify({ from: recordedMinute.from, to: recordedMinute.to }));
check('no probing audit for recorded period print',
  one("SELECT COUNT(*) AS c FROM audit_log " +
    "WHERE action = 'shift_summary_past_period'").c === 1);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});

// 3) فحص الوليدة بالهوية المالية + لقطة استعادة مرة واحدة
const dbPath = db.__dbPath || db.name;
const info = await __exports.inspectBackupFile(
  dbPath, undefined, { financial: true });
check('child inspect returns financial snapshot',
  !!info.financial &&
  typeof info.financial.drawerCents === 'number' ||
  !!info.financial,
  JSON.stringify(Object.keys(info)));
check('child inspect via child process',
  info.viaChildProcess === true, String(info.viaChildProcess));
const snapshot = await __exports.createRestoreSnapshot(
  dbPath, tempDir);
check('restore snapshot returns path+info with financial',
  !!snapshot.path && !!snapshot.info &&
  !!snapshot.info.financial,
  JSON.stringify(Object.keys(snapshot)));
try { fs.unlinkSync(snapshot.path); } catch (e) {}
check('fsyncFileAsync defined', INDEX_JS.includes('async function fsyncFileAsync'));

// 4) نصوص الواجهة: لا confirm أصلي، سلاسل Enter، لاصقات
check('no native confirm left in UI',
  !/(^|[^A-Za-z])confirm\(/.test(INDEX_HTML));
check('appConfirmSafe defined and used',
  INDEX_HTML.includes('function appConfirmSafe') &&
  (INDEX_HTML.match(/await appConfirmSafe\(/g) || []).length >= 40);
check('dialog backdrop + document keydown',
  INDEX_HTML.includes('onBackdrop') &&
  INDEX_HTML.includes(
    "document.addEventListener('keydown', onKeydown, true)"));
check('opening stock reset after save wired',
  (INDEX_HTML.match(/resetOpeningStockModeAfterSave\(\)/g) || [])
    .length >= 4);
check('purchase return reason reset on invoice change',
  INDEX_HTML.includes('purchaseReturnReasonForId'));
check('enter chains include received/recipient/reference',
  INDEX_HTML.includes(
    "enterNext('customerPaymentMethod', 'customerPaymentReceived')") &&
  INDEX_HTML.includes(
    "enterNext('supplierPaymentMethod', 'supplierPaymentRecipient')") &&
  INDEX_HTML.includes('supplierPaymentRecipientReference'));
check('async fsync used for backup/export',
  (INDEX_JS.match(/await fsyncFileAsync\(/g) || []).length >= 6);
check('child fallback keeps financial options',
  INDEX_JS.includes(
    'inspectDatabaseFile(filePath, options)'));
check('restore copy+inspect before closeDatabase',
  INDEX_JS.indexOf('await inspectBackupFile(restoreTmpPath)') <
    INDEX_JS.indexOf('closeDatabase();\n    databaseClosedForRestore'));
check('inspect fallback surfaced in backup status',
  INDEX_JS.includes('inspect_fallback: lastInspectChildFallback') &&
  INDEX_HTML.includes('status.inspect_fallback'));

console.log('\nphase189: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.log('phase189 ERROR: ' + (error && error.stack || error));
  process.exit(1);
});
