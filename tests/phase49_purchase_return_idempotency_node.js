'use strict';
// المرحلة 49 (2.14.9): حماية مرتجع الشراء من التكرار خادميًا
// بالمعالجات الحقيقية من index.js على قاعدة database.js الحقيقية.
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase49-'));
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
  getVersion: () => '2.14.9-test',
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
const { buildXlsx, parseXlsx } = require(path.join(REPO, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
// Backup/restore helpers in the handler slice use the
// Database constructor and core-table constants declared in
// the index.js head; extract that block verbatim too.
const headConstants = sliceBetween(
  INDEX_JS, "const Database = require('better-sqlite3');",
  'app.whenReady().then(() => {');
const combined = headConstants + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-49')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
call('settings:update', { pharmacy_name: 'صيدلية الاختبار' });

// ---------- تجهيز شراء: 20 علبة بسعر شراء 30 ----------
const supplierId = call('suppliers:add', { name: 'مورد 49' }).id;
const medId = call('medicines:add', {
  name: 'دواء مرتجع الشراء', barcode: '49001',
  selling_price: 50, min_stock: 5
}).id;
const purchase = call('purchases:complete', {
  supplierId, invoiceNumber: 'P49-1',
  items: [{
    medicineId: medId, batchNumber: 'B49', quantity: 20,
    purchasePrice: 30, sellingPrice: 50, expiryDate: '2028-01-01'
  }]
});
const purchaseId = purchase.purchaseId || purchase.id;
const purchaseItemId = one(
  'SELECT id FROM purchase_items WHERE purchase_id = ?',
  purchaseId).id;
const batchQty = () => one(
  'SELECT quantity AS q FROM batches WHERE medicine_id = ?',
  medId).q;
const cashIn = () => one(`
  SELECT COALESCE(SUM(amount),0) AS total FROM cashbox_transactions
  WHERE source = 'purchase_return'`).total;
const returnRows = () =>
  one('SELECT COUNT(*) AS c FROM purchase_returns').c;
const auditRows = () => one(`
  SELECT COUNT(*) AS c FROM audit_log
  WHERE action = 'purchase_return'`).c;

// ---------- تكرار بنفس المفتاح: نتيجة واحدة، تنفيذ واحد ----------
const payload = {
  purchaseId,
  items: [{ purchaseItemId, quantity: 5 }],
  reason: 'صلاحية قريبة',
  requestKey: 'phase49-return-1'
};
const first = call('purchases:return', payload);
check('first purchase return refund 150', first.totalRefund === 150,
  JSON.stringify(first));
check('batch deducted once', batchQty() === 15, String(batchQty()));
const cashAfterFirst = cashIn();
const second = call('purchases:return', payload);
check('duplicate same key same result',
  second.returnId === first.returnId &&
  second.totalRefund === first.totalRefund);
check('duplicate one return row', returnRows() === 1);
check('duplicate batch not deducted twice', batchQty() === 15);
check('duplicate cash in once', cashIn() === cashAfterFirst &&
  cashAfterFirst === 150);
check('duplicate one audit row', auditRows() === 1);

// ---------- نفس المفتاح لطلب مختلف: رفض ----------
expectThrow('same key different payload rejected', () =>
  call('purchases:return', {
    ...payload,
    items: [{ purchaseItemId, quantity: 6 }]
  }), 'مفتاح محاولة مرتجع الشراء');
check('rejected reuse no side effects',
  returnRows() === 1 && batchQty() === 15 && cashIn() === 150);

// ---------- مفتاح جديد: مرتجع جزئي متتابع مشروع ----------
const legit = call('purchases:return', {
  purchaseId,
  items: [{ purchaseItemId, quantity: 5 }],
  reason: 'مرتجع جزئي ثانٍ مشروع',
  requestKey: 'phase49-return-2'
});
check('new key partial return works', legit.totalRefund === 150 &&
  returnRows() === 2 && batchQty() === 10 && cashIn() === 300);

// ---------- بلا مفتاح: السلوك القديم كما هو ----------
const noKey = call('purchases:return', {
  purchaseId,
  items: [{ purchaseItemId, quantity: 2 }],
  reason: 'بلا مفتاح'
});
check('no key return still works', noKey.totalRefund === 60 &&
  returnRows() === 3 && batchQty() === 8);

// ---------- فشل لا يحرق المفتاح ----------
expectThrow('over-remaining return rejected', () =>
  call('purchases:return', {
    purchaseId,
    items: [{ purchaseItemId, quantity: 99 }],
    reason: 'أكبر من المتبقي',
    requestKey: 'phase49-return-3'
  }), 'أكبر من الكمية المتبقية');
const afterFail = call('purchases:return', {
  purchaseId,
  items: [{ purchaseItemId, quantity: 3 }],
  reason: 'بعد فشل',
  requestKey: 'phase49-return-3'
});
check('failed attempt does not burn key',
  afterFail.totalRefund === 90 && batchQty() === 5);

// ---------- الواجهة ترسل المفتاح ----------
check('UI sends purchase return request key',
  INDEX_HTML.includes("'purchase-return-'") &&
  INDEX_HTML.includes('requestKey'));

console.log(`phase49 node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
