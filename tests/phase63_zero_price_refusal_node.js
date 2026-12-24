// بطارية رفض السعر الصفر/السالب (قرار المالك 2026-12-20)
'use strict';
// دفعة 2026-12-14 الخادمية: تسوية/تقفيل، مرتجع شراء بوسيلة
// رد، صلاحيات طازجة، تصدير وتسميات، idempotency وذرية
// تدقيق، تقارير وحدود مدخلات، تصدير مجزأ.
// المعالجات الحقيقية من index.js على قاعدة database.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function near(name, actual, expected) {
  check(name, Math.abs(Number(actual) - expected) < 0.005,
    'actual=' + actual + ' expected=' + expected);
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase63-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 })
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => 'test',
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
const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export({
  type: 'spki', format: 'pem'
});
// Database وثوابت النسخ انتقلت لرأس index.js قبل whenReady
// بين علامتي التهيئة؛ تُستخرج وتُسبق للشريحة الرئيسية.
const backupHeader = sliceBetween(INDEX_JS,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,')
  .replace(
    /const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;'
  );
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;' +
  '\n;__exports.BACKUP_CORE_TABLES = BACKUP_CORE_TABLES;' +
  '\n;__exports.EXPORT_TABLES = EXPORT_TABLES;' +
  '\n;__exports.RESTORE_REQUIRED_TABLES = RESTORE_REQUIRED_TABLES;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const count = (table) =>
  one('SELECT COUNT(*) AS c FROM ' + table).c;
const cashboxSum = (direction, source) => Number(one(
  'SELECT COALESCE(SUM(amount),0) AS s FROM cashbox_transactions ' +
  'WHERE direction = ? AND source = ?', direction, source).s);

const periodStart = new Date(Date.now() - 60000).toISOString();
const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner63', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-63')).lastInsertRowid);
const ownerSession = { id: ownerId, username: 'owner63',
  display_name: 'المالك', role: 'owner',
  permissions_override: null, startedAt: periodStart };
__exports.setUser({ ...ownerSession });
const all = (sql, ...args) => db.prepare(sql).all(...args);
const med = id => one('SELECT * FROM medicines WHERE id = ?', id);
const future = '2028-01-01';

// إضافة: صفر وسالب مرفوضان، موجب صغير مقبول ويقرب لنصف جنيه
for (const bad of [0, -5, 0.001]) {
  expectThrow('add selling ' + bad + ' refused',
    () => call('medicines:add', { name: 'سيئ 63 ' + bad,
      selling_price: bad, min_stock: 0 }), 'أكبر من صفر');
}
const smallId = call('medicines:add', { name: 'صغير 63',
  barcode: '63001', selling_price: 0.01, min_stock: 0 }).id;
near('add small positive 0.01 -> 0.50', med(smallId).selling_price, 0.5);

// تعديل: صفر وسالب مرفوضان والسعر المخزن لا يتغير
const editId = call('medicines:add', { name: 'تعديل 63',
  barcode: '63002', selling_price: 20, min_stock: 0 }).id;
for (const bad of [0, -1]) {
  expectThrow('update selling ' + bad + ' refused',
    () => call('medicines:update', { id: editId, name: 'تعديل 63',
      barcode: '63002', selling_price: bad, min_stock: 0 }),
    'أكبر من صفر');
}
near('stored price unchanged after refused updates',
  med(editId).selling_price, 20);
call('medicines:update', { id: editId, name: 'تعديل 63',
  barcode: '63002', selling_price: 0.51, min_stock: 0,
  confirmPriceJump: true });
near('update small positive rounds up', med(editId).selling_price, 1);

// استيراد: صفر/سالب بيع وشراء صفوف مرفوضة، موجب صغير يدخل
const imp = call('medicines:import', [
  { name: 'استيراد بيع صفر', selling_price: 0, purchase_price: 5 },
  { name: 'استيراد بيع سالب', selling_price: -10, purchase_price: 5 },
  { name: 'استيراد شراء صفر', selling_price: 10, purchase_price: 0 },
  { name: 'استيراد شراء سالب', selling_price: 10, purchase_price: -3 },
  { name: 'استيراد سليم', barcode: '63003',
    selling_price: 0.01, purchase_price: 0.01, min_stock: 0 }
]);
check('import only valid row inserted', imp.inserted === 1,
  JSON.stringify(imp));
check('import four zero/negative rows rejected',
  imp.errors && imp.errors.length === 4, JSON.stringify(imp.errors));
check('import rejection reasons mention greater than zero',
  imp.errors.every(e => e.reason.includes('أكبر من صفر')),
  JSON.stringify(imp.errors));

// استلام شراء: صفر/سالب في أي سعر مرفوض ولا يمس سعر الرف
const supplierId = call('suppliers:add', { name: 'مورد 63' }).id;
const buyId = call('medicines:add', { name: 'شراء 63',
  barcode: '63004', selling_price: 20, min_stock: 0 }).id;
const buyItem = (purchasePrice, sellingPrice) => ({
  supplierId,
  items: [{ medicineId: buyId, batchNumber: 'B63', quantity: 5,
    purchasePrice, sellingPrice, expiryDate: future }]
});
for (const [pp, sp, label] of [
  [0, 20, 'purchase zero'], [-2, 20, 'purchase negative'],
  [10, 0, 'selling zero'], [10, -5, 'selling negative'],
  [10, 0.001, 'selling sub-piaster']
]) {
  expectThrow('receiving ' + label + ' refused',
    () => call('purchases:complete', buyItem(pp, sp)), 'أكبر من صفر');
}
// سعر شراء دون القرش بأكثر من خانتين عشريتين: رفض
// الخانتين (جزء المحاسبين 4، 2.19.10) لا تقريب لصفر.
expectThrow('receiving purchase sub-piaster refused',
  () => call('purchases:complete', buyItem(0.001, 20)),
  'خانتين عشريتين');
near('shelf price not zeroed by refused receiving',
  med(buyId).selling_price, 20);
check('no batches from refused receiving',
  count('batches') === 0, 'batches=' + count('batches'));

// شراء وبيع عاديان سليمان
const purchase = call('purchases:complete', buyItem(12.34, 19.99));
check('normal purchase created', purchase.purchaseId > 0);
near('normal purchase shelf price rounded', med(buyId).selling_price, 20);
const sale = call('sales:complete', {
  items: [{ id: buyId, quantity: 1, unit: 'box' }], paidCash: 20
});
near('normal sale total', sale.total, 20);

// دواء قديم بسعر صفر/سالب في القاعدة: البيع مرفوض لا ببلاش
for (const [name, price] of [['قديم صفر', 0], ['قديم سالب', -15]]) {
  const legacyId = Number(db.prepare(`
    INSERT INTO medicines (name, selling_price, min_stock)
    VALUES (?, ?, 0)`).run(name, price).lastInsertRowid);
  db.prepare(`
    INSERT INTO batches
      (medicine_id, batch_number, quantity, purchase_price,
       selling_price, expiry_date)
    VALUES (?, 'OLD63', 5, 10, ?, ?)`).run(legacyId, price, future);
  const salesBefore = count('sales');
  expectThrow('legacy ' + name + ' sale refused',
    () => call('sales:complete', {
      items: [{ id: legacyId, quantity: 1, unit: 'box' }], paidCash: 0
    }), 'أكبر من صفر');
  check('legacy ' + name + ' stock untouched',
    one('SELECT quantity FROM batches WHERE medicine_id = ?',
      legacyId).quantity === 5);
  check('legacy ' + name + ' no sale recorded',
    count('sales') === salesBefore);
}

console.log(`phase63-node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
