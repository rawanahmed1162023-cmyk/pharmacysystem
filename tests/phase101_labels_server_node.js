'use strict';
// المرحلة 101 (2.19.28): دفعة الملصقات — خادم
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase101-'));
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

// ===== جسم phase101: تغيّرات سعر الخادم لتنبيه الملصقات =====
const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-101')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  startedAt: new Date().toISOString()
});
const supplierId = call('suppliers:add', { name: 'مورد 101' }).id;
const farExpiry = new Date(Date.now() + 700 * 86400000)
  .toISOString().slice(0, 10);
const medId = call('medicines:add', {
  name: 'Label Med 101', barcode: '101001',
  selling_price: 75, min_stock: 0
}).id;
const med2Id = call('medicines:add', {
  name: 'Label Med2 101', barcode: '101002',
  selling_price: 45.01, min_stock: 0
}).id;

// تعديل بلا تغيّر سعر فعلي: لا priceChange
{
  const res = call('medicines:update', {
    id: medId, name: 'Label Med 101', barcode: '101001',
    selling_price: 75, min_stock: 2
  });
  check('3 edit same price returns no priceChange',
    res.success && res.priceChange === null, JSON.stringify(res));
}
// تعديل 75 ← 90: priceChange بالأسماء والقديم والجديد
{
  const res = call('medicines:update', {
    id: medId, name: 'Label Med 101', barcode: '101001',
    selling_price: 90, min_stock: 2
  });
  check('3 edit 75 to 90 returns priceChange',
    res.priceChange && res.priceChange.name === 'Label Med 101' &&
    res.priceChange.oldPrice === 75 &&
    res.priceChange.newPrice === 90, JSON.stringify(res));
}
// شراء بسعر بيع نفسه: لا تغيّرات
{
  const res = call('purchases:complete', {
    supplierId, invoiceNumber: 'P101-SAME',
    items: [{
      medicineId: medId, batchNumber: 'B1', quantity: 40,
      purchasePrice: 60, sellingPrice: 90, expiryDate: farExpiry
    }, {
      medicineId: med2Id, batchNumber: 'B2', quantity: 10,
      purchasePrice: 30, sellingPrice: 45.5, expiryDate: farExpiry
    }]
  });
  check('3 purchase same rounded prices: no priceChanges ' +
    '(45.01 stored rounds to 45.50)',
    Array.isArray(res.priceChanges) && res.priceChanges.length === 0,
    JSON.stringify(res.priceChanges));
}
// نفس الدواء بسعري بيع مختلفين في فاتورة واحدة مرفوض
// خادميًا أصلًا، فلا آخر-يفوز صامت ولا تنبيه يحتاج دمجًا:
// السعر والمخزون يثبتان كما هما.
{
  const stockBefore = one(
    'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
    'WHERE medicine_id = ?', medId).q;
  expectThrow('3 same medicine two selling prices rejected',
    () => call('purchases:complete', {
      supplierId, invoiceNumber: 'P101-TWO-PRICES',
      items: [{
        medicineId: medId, batchNumber: 'B3', quantity: 20,
        purchasePrice: 65, sellingPrice: 95, expiryDate: farExpiry
      }, {
        medicineId: medId, batchNumber: 'B4', quantity: 20,
        purchasePrice: 65, sellingPrice: 100, expiryDate: farExpiry
      }]
    }), 'بسعري بيع مختلفين');
  check('3 rejected invoice: price and stock unchanged',
    one('SELECT selling_price FROM medicines WHERE id = ?', medId)
      .selling_price === 90 &&
    one('SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
      'WHERE medicine_id = ?', medId).q === stockBefore);
}
// شراء يغيّر سعرين في فاتورة واحدة: تنبيه لكل دواء
{
  const res = call('purchases:complete', {
    supplierId, invoiceNumber: 'P101-CHANGE',
    items: [{
      medicineId: medId, batchNumber: 'B3', quantity: 40,
      purchasePrice: 65, sellingPrice: 100, expiryDate: farExpiry
    }, {
      medicineId: med2Id, batchNumber: 'B5', quantity: 10,
      purchasePrice: 32, sellingPrice: 50, expiryDate: farExpiry
    }]
  });
  const byName = Object.fromEntries(
    res.priceChanges.map(c => [c.name, c]));
  check('3 purchase priceChanges old to new per medicine',
    res.priceChanges.length === 2 &&
    byName['Label Med 101'].oldPrice === 90 &&
    byName['Label Med 101'].newPrice === 100 &&
    byName['Label Med2 101'].oldPrice === 45.5 &&
    byName['Label Med2 101'].newPrice === 50,
    JSON.stringify(res.priceChanges));
  check('3 stored prices are final 100 and 50',
    one('SELECT selling_price FROM medicines WHERE id = ?', medId)
      .selling_price === 100 &&
    one('SELECT selling_price FROM medicines WHERE id = ?', med2Id)
      .selling_price === 50);
}
// أول شراء لدواء سعره صفر قديمًا: لا ملصق صفري على الرف
// أصلًا (مرفوض) فلا تنبيه إعادة طباعة ضجيجًا.
{
  const zeroId = Number(db.prepare(
    "INSERT INTO medicines (name, barcode, selling_price, " +
    "min_stock) VALUES ('Zero Old 101', '101003', 0, 0)")
    .run().lastInsertRowid);
  const res = call('purchases:complete', {
    supplierId, invoiceNumber: 'P101-ZERO',
    items: [{
      medicineId: zeroId, batchNumber: 'B8', quantity: 10,
      purchasePrice: 50, sellingPrice: 90, expiryDate: farExpiry
    }]
  });
  check('3 zero old price first purchase: no reprint noise',
    res.priceChanges.length === 0, JSON.stringify(res.priceChanges));
}

console.log(`phase101 server node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
