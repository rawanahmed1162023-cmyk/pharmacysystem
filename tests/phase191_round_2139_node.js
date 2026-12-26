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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase191-'));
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
  '\n;__exports.createVerifiedBackup = createVerifiedBackup;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-191')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});

// جولة 2026-12-25 20:29: إجمالي بند شراء مختوم لا يتحرك

(async () => {
// سيناريو فريق الفلوس: أ 10000 وب 3000، دفعة 8650،
// مرتجع أ إزاحة 2760 (فائض 1410 لب)، ج 1000،
// دفعة 710 ثم 1530. الصح: ب صفر، ج 350، الكل 350.
const sup = Number(db.prepare(
  "INSERT INTO suppliers (name) VALUES ('مورد 191')")
  .run().lastInsertRowid);
const mkPurchase = (total, at, inv) => Number(db.prepare(`
  INSERT INTO purchases (supplier_id, invoice_number, total,
    paid_now, payment_method, created_at)
  VALUES (?, ?, ?, 0, 'cash', ?)`).run(sup, inv, total, at)
  .lastInsertRowid);
const aId = mkPurchase(10000, '2026-12-01 10:00:00', 'A191');
const bId = mkPurchase(3000, '2026-12-01 11:00:00', 'B191');
const mkPay = (amount, at) => Number(db.prepare(`
  INSERT INTO supplier_payments (supplier_id, amount,
    payment_method, created_at) VALUES (?, ?, 'cash', ?)`)
  .run(sup, amount, at).lastInsertRowid);
mkPay(8650, '2026-12-02 10:00:00');
db.prepare(`INSERT INTO purchase_returns (purchase_id,
  total_refund, due_offset, created_at)
  VALUES (?, 2760, 2760, '2026-12-03 10:00:00')`).run(aId);
const cId = mkPurchase(1000, '2026-12-04 10:00:00', 'C191');
mkPay(710, '2026-12-05 10:00:00');
mkPay(1530, '2026-12-06 10:00:00');
const states = __exports.supplierInvoiceStates(sup);
const due = (id) => states.find(s => s.purchase_id === id)
  .due_cents;
check('A due 0', due(aId) === 0, String(due(aId)));
check('B due 0 (cross offset + payments)', due(bId) === 0,
  String(due(bId)));
check('C due 350 not phantom 1000', due(cId) === 35000,
  String(due(cId)));
check('total due 350', states.reduce(
  (sum, s) => sum + s.due_cents, 0) === 35000);
const cState = states.find(s => s.purchase_id === cId);
check('C allocated 650 from last payment',
  cState.allocated_payment_cents === 65000,
  String(cState.allocated_payment_cents));
const tables = db.prepare(
  "SELECT name FROM sqlite_master WHERE type='table'")
  .all().map(r => r.name);
const snap = __exports.financialSnapshot(
  db, tables, new Date().toISOString());
check('snapshot payables 350 = live',
  snap.payables_cents === 35000, JSON.stringify(snap));

// نسخة يدوية بقيمة مكسورة تُرفض ببوابة الاستعادة كاملة
db.prepare(`INSERT INTO medicines (name, quantity,
  purchase_price, selling_price)
  VALUES ('دواء مكسور 191', -1, 10, 20)`).run();
let backupError = null;
try {
  await __exports.createVerifiedBackup(
    path.join(tempDir, 'manual191.db'));
} catch (e) { backupError = e; }
check('manual backup with broken value refused',
  !!backupError &&
  String(backupError.message).includes('لا تقبلها الاستعادة'),
  backupError && backupError.message);
check('refused backup file not committed',
  !fs.existsSync(path.join(tempDir, 'manual191.db')));
db.prepare("DELETE FROM medicines WHERE name = 'دواء مكسور 191'").run();
await __exports.createVerifiedBackup(
  path.join(tempDir, 'manual191.db'));
check('clean manual backup passes full gate',
  fs.existsSync(path.join(tempDir, 'manual191.db')));

// نصي: قفل بعد المسار، إقلاع مؤقت بلا زر، مسودات جلسة
const lockAt = INDEX_JS.indexOf('requestSingleInstanceLock()');
const setPathAt = INDEX_JS.indexOf("app.setPath(\n  'userData'");
check('single instance lock after userData pin',
  setPathAt > 0 && lockAt > setPathAt);
check('boot transient codes no restore button',
  INDEX_JS.includes("'SQLITE_FULL'") &&
  INDEX_JS.includes('سبب مؤقت'));
check('backdated draft cleared on session clear',
  INDEX_HTML.includes("setValue('backdatedReason', '');"));
check('opening subfields cleared on session clear',
  INDEX_HTML.includes(
    "setValue('purchaseOpeningBasisTotal', '');"));
check('purchases total label excludes opening',
  INDEX_HTML.includes('إجمالي الكل (بدون الافتتاحي)'));
check('closing cutoff explicit past end',
  INDEX_JS.includes('toDate.getTime() >= now.getTime()'));
console.log('\nphase191: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
