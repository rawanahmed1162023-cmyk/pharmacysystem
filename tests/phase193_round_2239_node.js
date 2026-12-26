'use strict';
// جولة 2026-12-25 22:39: رد التقفيل لا يكشف راتب
// المالك للكاشير، إزاحة مرتجع الشراء العابرة تظهر على
// كل سطح، عجلة الماوس وسحب ملف على الرئيسية محروسان.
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase193-'));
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
  '\n;__exports.createRestoreSnapshot = createRestoreSnapshot;' +
  '\n;__exports.financialSnapshot = financialSnapshot;' +
  '\n;__exports.supplierInvoiceStates = supplierInvoiceStates;' +
  '\n;__exports.createVerifiedBackup = createVerifiedBackup;' +
  '\n;__exports.shiftChainContext = shiftChainContext;' +
  '\n;__exports.closingPeriodWindow = closingPeriodWindow;' +
  '\n;__exports.shiftMethodTotals = shiftMethodTotals;' +
  '\n;__exports.periodExecutorsBreakdown = periodExecutorsBreakdown;' +
  '\n;__exports.openedCountCap = openedCountCap;' +
  '\n;__exports.applyOpenedStockCount = applyOpenedStockCount;' +
  '\n;__exports.cashboxAbsorbedByClosing = cashboxAbsorbedByClosing;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-193')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});


(async () => {
// 1) راتب مالك كاش 6000 في فترة مفتوحة بلا مبيعات مالك،
// وكاشير وردية افتراضي (بلا أي صلاحية كاشفة) يقفّل:
// رد التقفيل لا يحمل سطر مالك معزولًا بـ-6000.
const cashierSeedId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('morning193', 'الصباحي', ?, 'morning')`)
  .run(__exports.hashPassword('cashier-pass-193')).lastInsertRowid);
// فكة درج 10000 باسم الكاشير حتى يكفي الدرج الراتب
db.prepare(`INSERT INTO cashbox_transactions
  (direction, source, amount, notes, created_by)
  VALUES ('in', 'manual', 10000, 'فكة افتتاحية', ?)`)
  .run(cashierSeedId);
const salary = await call('expenses:add', {
  title: 'راتب المسائي', amount: 6000, category: 'مرتبات',
  payment_method: 'cash', attempt_key: 'p193-salary'
});
check('owner salary expense ok', salary.success === true,
  JSON.stringify(salary));
const cashierId = cashierSeedId;
__exports.setUser({
  id: cashierId, username: 'morning193',
  display_name: 'الصباحي', role: 'morning',
  permissions_override: null,
  startedAt: new Date().toISOString()
});
const summary = await call('reports:shiftSummary', {});
const summaryNames = (summary.executors || [])
  .map(e => e.display_name);
check('summary masks owner row',
  !summaryNames.includes('المالك'), summaryNames.join(','));
const closing = await call('reports:closeShift',
  { counted: 4000 });
const closingNames = (closing.executors || [])
  .map(e => e.display_name);
check('closeShift masks owner row',
  !closingNames.includes('المالك'), closingNames.join(','));
const others = (closing.executors || [])
  .find(e => e.display_name === 'منفذون آخرون');
check('others merged carries -6000 total',
  !!others && others.cash_net === -6000,
  JSON.stringify(closing.executors));
check('no isolated -6000 named row',
  !(closing.executors || []).some(e =>
    e.cash_net === -6000 && e.display_name !== 'منفذون آخرون'));
// التدقيق الخام باقٍ للمالك خلف audit:view
const auditRow = one(
  "SELECT details FROM audit_log WHERE action='shift_close' " +
  'ORDER BY id DESC LIMIT 1');
check('audit keeps raw executor detail',
  !!auditRow && auditRow.details.includes('المالك') &&
  auditRow.details.includes('-6000'),
  auditRow && auditRow.details);

// 2) إزاحة عابرة: أ 10000 مسددة، ب 10000 مستحقة،
// مرتجع من أ بخصم 3000 => ب مستحقها 7000 بعابرة واردة
// 3000، وأ عابرة صادرة 3000، ومعادلة كل فاتورة تنغلق.
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
const sup = Number(db.prepare(
  "INSERT INTO suppliers (name) VALUES ('مورد 193')")
  .run().lastInsertRowid);
const mkPurchase = (total, paidNow, at, inv) =>
  Number(db.prepare(`
    INSERT INTO purchases (supplier_id, invoice_number, total,
      paid_now, payment_method, created_at)
    VALUES (?, ?, ?, ?, 'cash', ?)`)
    .run(sup, inv, total, paidNow, at).lastInsertRowid);
const aId = mkPurchase(10000, 10000, '2026-12-01 10:00:00', 'A193');
const bId = mkPurchase(10000, 0, '2026-12-01 11:00:00', 'B193');
db.prepare(`INSERT INTO purchase_returns (purchase_id,
  total_refund, due_offset, created_at)
  VALUES (?, 3000, 3000, '2026-12-02 10:00:00')`).run(aId);
const states = __exports.supplierInvoiceStates(sup);
const stA = states.find(s => s.purchase_id === aId);
const stB = states.find(s => s.purchase_id === bId);
check('B due 7000', stB.due_cents === 700000,
  String(stB.due_cents));
check('B cross incoming 3000',
  stB.cross_due_offset_cents === 300000,
  String(stB.cross_due_offset_cents));
check('A due 0', stA.due_cents === 0, String(stA.due_cents));
// أسطح الواجهة تقرأ العابرة وتفككها
check('html reads cross_due_offset',
  INDEX_HTML.includes('cross_due_offset'));
check('html breakdown helper present',
  INDEX_HTML.includes('function purchaseOffsetBreakdown'));
check('print cross rows present',
  INDEX_HTML.includes('printPurchaseCrossInRow') &&
  INDEX_HTML.includes('printPurchaseCrossOutRow') &&
  INDEX_HTML.includes('printPurchaseExcessOffsetRow'));
check('statement column uses breakdown',
  INDEX_HTML.includes('offset.ownApplied + offset.crossIn'));
// تفكيك بنفس معادلة الواجهة على أرقام الخادم
const breakdown = (total, paidTotal, dueOffset, crossIn,
    excess) => {
  const ownApplied = Math.min(dueOffset,
    Math.max(0, total - paidTotal));
  return { ownApplied, crossIn,
    crossOut: Math.max(0, dueOffset - ownApplied - excess),
    excess };
};
const bdA = breakdown(10000, 10000, 3000, 0,
  (stA.excess_due_offset_cents || 0) / 100);
const bdB = breakdown(10000, 0, 0,
  stB.cross_due_offset_cents / 100, 0);
check('A equation closes with cross out 3000',
  bdA.crossOut === 3000 && bdA.ownApplied === 0,
  JSON.stringify(bdA));
check('B equation closes: 10000-0-0-3000=7000',
  10000 - bdB.ownApplied - bdB.crossIn === 7000);
// صيغة اقرأني في التصدير تشرح العابرة
check('export readme explains cross offset',
  INDEX_JS.includes('إزاحة عابرة واردة'));

// 3) عجلة ماوس وسحب ملف
check('wheel guard present',
  INDEX_HTML.includes("window.addEventListener('wheel'") &&
  INDEX_HTML.includes('passive: false'));
check('main window navigate guard',
  INDEX_JS.includes('win.webContents.on(\'will-navigate\'') &&
  INDEX_JS.includes('win.webContents.setWindowOpenHandler'));
// حارس التقفيل نفسه في الكود
check('closeShift result masked in code',
  INDEX_JS.includes(
    'executors: maskExecutorsForActor(executors, actor)'));

console.log('phase193: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
