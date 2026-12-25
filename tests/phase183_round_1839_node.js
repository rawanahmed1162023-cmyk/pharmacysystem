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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase183-'));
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
const combined = sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replaceAll('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-183')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});

// جولة 2026-12-25 18:39: بنود تفاصيل/مطبوع الافتتاحي
// تجمع إجمالي المستند بالقرش والبقايا ظاهرة بقيمتها.
const medA = call('medicines:add', {
  name: 'Shelf Basis 183', selling_price: 45, min_stock: 0,
  strips_per_box: 3
}).id;
const shelf = call('purchases:complete', {
  isOpeningStock: true, openingCounterpart: 'capital',
  paidNow: 0, attempt_key: 'phase183-shelf',
  items: [{
    medicineId: medA, quantity: 110, bonusQuantity: 0,
    batchNumber: 'SHELF183', expiryDate: '2028-06-01',
    purchasePrice: 34.03, sellingPrice: 45,
    openingBasisTotal: 3743
  }]
});
const shelfDetails = call('purchases:getDetails', shelf.purchaseId);
check('shelf line total is basis 374300 not 110x34.03',
  shelfDetails.items[0].line_total_cents === 374300,
  JSON.stringify(shelfDetails.items[0]));
check('shelf lines sum to document total',
  shelfDetails.items.reduce(
    (s, i) => s + i.line_total_cents, 0) ===
    Math.round(shelfDetails.purchase.total * 100),
  JSON.stringify(shelfDetails.purchase));

const medB = call('medicines:add', {
  name: 'Loose Basis 183', selling_price: 150, min_stock: 0,
  strips_per_box: 3
}).id;
const loose = call('purchases:complete', {
  isOpeningStock: true, openingCounterpart: 'capital',
  paidNow: 0, attempt_key: 'phase183-loose',
  items: [{
    medicineId: medB, quantity: 10, bonusQuantity: 0,
    batchNumber: 'LOOSE183', expiryDate: '2028-06-01',
    purchasePrice: 100, sellingPrice: 150,
    openingLooseQuantity: 2
  }]
});
const looseDetails = call('purchases:getDetails', loose.purchaseId);
const looseItem = looseDetails.items[0];
check('loose quantity returned', looseItem.opening_loose_quantity === 2,
  JSON.stringify(looseItem));
check('loose value 66.67 returned', looseItem.loose_value_cents === 6667,
  JSON.stringify(looseItem));
check('loose line total 1066.67 sums to document',
  looseItem.line_total_cents === 106667 &&
  Math.round(looseDetails.purchase.total * 100) === 106667,
  JSON.stringify(looseDetails.purchase));

// شراء عادي ببونص: إجمالي البند = المدفوعة × السعر
call('treasury:addManual', {
  direction: 'in', amount: 100000, notes: 'عهدة اختبار',
  attempt_key: 'phase183-opening-cash'
});
const supplierId = call('suppliers:add', { name: 'مورد 183' }).id;
const medC = call('medicines:add', {
  name: 'Bonus Line 183', selling_price: 50, min_stock: 0
}).id;
const bonus = call('purchases:complete', {
  supplierId, invoiceNumber: 'P183',
  attempt_key: 'phase183-bonus',
  items: [{
    medicineId: medC, quantity: 100, bonusQuantity: 10,
    batchNumber: 'BON183', expiryDate: '2028-06-01',
    purchasePrice: 37.43, sellingPrice: 50
  }]
});
const bonusDetails = call('purchases:getDetails', bonus.purchaseId);
check('bonus line total 3743 sums to document',
  bonusDetails.items[0].line_total_cents === 374300 &&
  Math.round(bonusDetails.purchase.total * 100) === 374300,
  JSON.stringify(bonusDetails.items[0]));

// نصوص الواجهة: التسمية والحراس موجودة
check('medicines:view label names purchase price',
  INDEX_JS.includes(
    "'medicines:view': 'عرض الأدوية والمخزون بآخر سعر شراء للعلبة'") &&
  INDEX_HTML.includes(
    "'medicines:view': 'عرض الأدوية والمخزون بآخر سعر شراء للعلبة'"));
check('trace button gated and recall reload gated',
  INDEX_HTML.includes('canLoadMedicines()') &&
  INDEX_HTML.includes(
    "['medicines:view', 'inventory:adjust', 'sales:view']"));
check('badInput guards on three surfaces',
  INDEX_HTML.includes("'purchaseOpeningBasisTotal', 'purchaseOpeningLoose'") &&
  INDEX_HTML.includes('خصم المورد مكتوب غلط') &&
  INDEX_HTML.includes('مكتوب غلط (1..0)'));
check('counted correction uses comma rule',
  INDEX_HTML.includes('normalizeNumberInputText(countedText)'));
check('print/details show loose and line total',
  INDEX_HTML.includes('بقايا مفتوحة') &&
  INDEX_HTML.includes('line_total_cents'));

console.log('\nphase183: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
