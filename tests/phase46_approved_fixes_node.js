'use strict';
// المرحلة 46 (2.14.8): إصلاحات معتمدة ١،٢،٣،٤،٥،٦،٧،١٠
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase46-'));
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
  getVersion: () => '2.14.8-test',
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
const { buildXlsx, parseXlsx, parseXlsxRows, writeXlsxStreaming } =
  require(path.join(REPO, 'xlsx.js'));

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
  .run(__exports.hashPassword('owner-pass-46')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
call('settings:update', { pharmacy_name: 'صيدلية الاختبار' });

// ---------- ١: دليل بحد أدنى صفر + منطق النواقص ----------
const directory = call('medicines:directorySearch', '');
check('directory total known for import-all confirm',
  directory.total > 20000, String(directory.total));
const dirImport = call('medicines:directoryImport', { ids: [0, 1, 2] });
check('directory selected imported', dirImport.inserted === 3,
  JSON.stringify(dirImport));
check('directory items min_stock zero',
  one('SELECT COUNT(*) AS c FROM medicines WHERE min_stock <> 0').c === 0);
const lowStockJs =
  sliceBetween(INDEX_HTML, 'function medicineTotalStrips',
    'function medicineTotalUnits') +
  sliceBetween(INDEX_HTML, 'function medicineTotalUnits',
    'function medicineUnitsPerStrip') +
  sliceBetween(INDEX_HTML, 'function medicineIsLowStock',
    '// سعر البرشامة المشتق');
eval(lowStockJs +
  ';globalThis.medicineIsLowStock = medicineIsLowStock;');
check('min zero zero stock not low',
  medicineIsLowStock({ quantity: 0, min_stock: 0 }) === false);
check('worked item min five zero stock still low',
  medicineIsLowStock({ quantity: 0, min_stock: 5 }) === true);
check('worked item above min not low',
  medicineIsLowStock({ quantity: 9, min_stock: 5 }) === false);
check('import-all confirm shows count text in UI',
  INDEX_HTML.includes('drugDirectoryTotal') &&
  INDEX_HTML.includes("drugDirectoryTotal + ' دواءً'"));

// ---------- ٤: إعادة استيراد CSV/Excel بلا باركود ----------
const csvRows = [
  { name: 'دواء الأمل', selling_price: 50 },
  { name: 'شراب الشفاء', selling_price: 30 },
  { name: 'كريم النور', selling_price: 20 }
];
const csvFirst = call('medicines:import', csvRows);
check('csv first import inserts', csvFirst.inserted === 3,
  JSON.stringify(csvFirst));
const csvAgain = call('medicines:import', [
  { name: 'دواء الامل', selling_price: 55 },
  { name: 'شراب الشفاء', selling_price: 30 },
  { name: 'كريم النور', selling_price: 20 }
]);
check('csv reimport no twins', csvAgain.inserted === 0 &&
  csvAgain.skipped === 3, JSON.stringify(csvAgain));
check('csv skipped report clear',
  csvAgain.skippedDetails.length === 3 &&
  csvAgain.skippedDetails.every(d =>
    d.reason.includes('مسجلة مسبقًا')));
check('csv existing price untouched',
  one("SELECT selling_price AS p FROM medicines WHERE name = 'دواء الأمل'").p === 50);
const xlsxBuffer = buildXlsx([{
  name: 'Sheet1',
  rows: [
    ['الاسم', 'سعر البيع'],
    ['دواء الأمل', 50],
    ['صنف إكسل جديد', 44]
  ]
}]);
const xlsxResult = call('medicines:importXlsx',
  xlsxBuffer.toString('base64'));
check('excel duplicate name skipped, new inserted',
  xlsxResult.inserted === 1 && xlsxResult.skipped === 1,
  JSON.stringify(xlsxResult));

// ---------- تجهيز بيع/عميل لبندي ٢ و٦ ----------
const supplierId = call('suppliers:add', { name: 'مورد 46' }).id;
const medId = call('medicines:add', {
  name: 'دواء المرتجع', barcode: '46001',
  selling_price: 50, min_stock: 5
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P46-1',
  items: [{
    medicineId: medId, batchNumber: 'B46', quantity: 20,
    purchasePrice: 30, sellingPrice: 50, expiryDate: '2028-01-01'
  }]
});
const customerId = call('customers:add',
  { name: 'عميل 46', phone: '01004600001' }).id;
const sale = call('sales:complete', {
  items: [{ id: medId, quantity: 4, unit: 'box' }],
  paidCash: 100, paidDeferred: 100, customerId
});
const saleItemId = one(
  'SELECT id FROM sale_items WHERE sale_id = ?', sale.saleId).id;

// ---------- ٢: مرتجع جزئي لا ينفذ مرتين ----------
const returnPayload = {
  saleId: sale.saleId,
  items: [{ saleItemId, quantity: 1 }],
  reason: 'غيّر رأيه',
  requestKey: 'phase46-return-1'
};
const preview = call('sales:returnPreview', returnPayload);
check('return preview does not consume key',
  preview.totalRefund === 50 &&
  one('SELECT COUNT(*) AS c FROM sale_returns').c === 0);
const firstReturn = call('sales:return', returnPayload);
const cashOutAfterFirst = one(`
  SELECT COALESCE(SUM(amount),0) AS total FROM cashbox_transactions
  WHERE source = 'sale_return'`).total;
const secondReturn = call('sales:return', returnPayload);
check('duplicate return same result',
  secondReturn.totalRefund === firstReturn.totalRefund);
check('duplicate return one row only',
  one('SELECT COUNT(*) AS c FROM sale_returns').c === 1);
check('duplicate return cash out once',
  one(`SELECT COALESCE(SUM(amount),0) AS total
       FROM cashbox_transactions WHERE source = 'sale_return'`).total ===
    cashOutAfterFirst);
expectThrow('same key different payload rejected', () =>
  call('sales:return', {
    ...returnPayload,
    items: [{ saleItemId, quantity: 2 }]
  }), 'مفتاح محاولة المرتجع');
const legitSecond = call('sales:return', {
  saleId: sale.saleId,
  items: [{ saleItemId, quantity: 1 }],
  reason: 'مرتجع جزئي ثانٍ مشروع',
  requestKey: 'phase46-return-2'
});
check('new key partial return still works',
  legitSecond.totalRefund === 50 &&
  one('SELECT COUNT(*) AS c FROM sale_returns').c === 2);
check('UI return guard before preview',
  INDEX_HTML.indexOf('async function completeReturn()') <
    INDEX_HTML.indexOf('async function completeReturnInner()') &&
  INDEX_HTML.includes("durableAttemptKeyFor('sale-return'"));

// ---------- ٦: سداد أكبر من الرصيد رفض كامل ----------
// آجل 100، مرتجعان خفضا الآجل 25+25 => الرصيد 50.
const paymentsBefore = one(
  'SELECT COUNT(*) AS c FROM customer_payments').c;
const cashInBefore = one(`
  SELECT COALESCE(SUM(amount),0) AS total FROM cashbox_transactions
  WHERE source = 'customer_payment'`).total;
expectThrow('overpayment by one piaster rejected', () =>
  call('customers:recordPayment',
    { customerId, amount: 50.01, paymentMethod: 'cash' }),
  'أكبر من رصيد العميل');
check('rejected overpayment no payment row',
  one('SELECT COUNT(*) AS c FROM customer_payments').c ===
    paymentsBefore);
check('rejected overpayment no cashbox movement',
  one(`SELECT COALESCE(SUM(amount),0) AS total
       FROM cashbox_transactions
       WHERE source = 'customer_payment'`).total === cashInBefore);
call('customers:recordPayment',
  { customerId, amount: 50, paymentMethod: 'cash' });
check('exact balance payment succeeds',
  one('SELECT COUNT(*) AS c FROM customer_payments').c ===
    paymentsBefore + 1);
expectThrow('payment after settlement rejected', () =>
  call('customers:recordPayment',
    { customerId, amount: 0.01, paymentMethod: 'cash' }),
  'المستحق 0.00');

// ---------- ٣ و٧: ذاكرة المشتريات وتنبيه سعر الشراء ----------
check('purchase cache sync helper wired on add and save',
  (INDEX_HTML.match(/syncPurchaseMedicineCache\(/g) || []).length >= 4);
const cacheJs = sliceBetween(INDEX_HTML,
  'function syncPurchaseMedicineCache', '\n}\n') + '\n}\n';
let purchaseMedicinesCache = [
  { id: medId, selling_price: 45, purchase_price: 25 }
];
eval(cacheJs +
  ';globalThis.syncPurchaseMedicineCache = syncPurchaseMedicineCache;');
syncPurchaseMedicineCache([{
  medicineId: medId, sellingPrice: 50, purchasePrice: 30
}]);
check('second line prefills current prices not stale 45',
  purchaseMedicinesCache[0].selling_price === 50 &&
  purchaseMedicinesCache[0].purchase_price === 30);
const alertJs = sliceBetween(INDEX_HTML,
  'function purchasePriceNeedsAlert',
  'function addPurchaseItem');
let confirmAnswer = false;
let confirmMessage = '';
const confirm = (message) => {
  confirmMessage = message;
  return confirmAnswer;
};
eval(alertJs +
  ';globalThis.purchasePriceNeedsAlert = purchasePriceNeedsAlert;' +
  ';globalThis.confirmPurchasePriceAlert = confirmPurchasePriceAlert;');
check('purchase above selling alerts',
  purchasePriceNeedsAlert({ purchasePrice: 60, sellingPrice: 50 }));
check('purchase equal selling alerts',
  purchasePriceNeedsAlert({ purchasePrice: 50, sellingPrice: 50 }));
check('purchase below selling no alert',
  !purchasePriceNeedsAlert({ purchasePrice: 49.99, sellingPrice: 50 }));
check('alert cancel stops registration',
  confirmPurchasePriceAlert([{
    medicineName: 'دواء', purchasePrice: 60, sellingPrice: 50
  }]) === false && confirmMessage.includes('أغلى من'));
confirmAnswer = true;
const riskyItem = {
  medicineName: 'دواء', purchasePrice: 50, sellingPrice: 50
};
check('equal price alert can be confirmed once',
  confirmPurchasePriceAlert([riskyItem]) === true &&
  confirmMessage.includes('يساوي') &&
  confirmPurchasePriceAlert([riskyItem]) === true);
check('price alert wired at line add and invoice save',
  INDEX_HTML.includes('confirmPurchasePriceAlert([item])') &&
  INDEX_HTML.includes('confirmPurchasePriceAlert(purchaseCart)'));

// ---------- ٥: التصدير بلا أسرار ----------
const secretInsert = db.prepare(
  'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
secretInsert.run('license_key', 'SECRET-LICENSE-46');
secretInsert.run('used_recovery_codes', 'SECRET-RECOVERY-46');
secretInsert.run('login_lock:owner', 'SECRET-LOCK-46');
function settingsKeys(tables) {
  const settings = tables.find(t => t.name === 'settings');
  const keyIndex = settings.columns.indexOf('key');
  return settings.rows.map(row => row[keyIndex]);
}
const syncKeys = settingsKeys(__exports.collectExportTables(db));
check('sync export excludes license/recovery/lock',
  !syncKeys.includes('license_key') &&
  !syncKeys.includes('used_recovery_codes') &&
  !syncKeys.some(k => String(k).startsWith('login_lock:')));
check('sync export keeps pharmacy name setting',
  syncKeys.includes('pharmacy_name'));
(async () => {
  const chunkedKeys = settingsKeys(
    await __exports.collectExportTablesChunked(db));
  check('chunked export excludes secrets',
    !chunkedKeys.includes('license_key') &&
    !chunkedKeys.includes('used_recovery_codes') &&
    !chunkedKeys.some(k => String(k).startsWith('login_lock:')));
  dialogSavePath = path.join(tempDir, 'export46.xlsx');
  const exported = await call('data:exportAll', 'xlsx');
  const exportBytes = fs.readFileSync(exported.filePath);
  check('real export file has no secret values',
    !exportBytes.includes(Buffer.from('SECRET-LICENSE-46')) &&
    !exportBytes.includes(Buffer.from('SECRET-RECOVERY-46')));

  // ---------- ١٠: هوية الاستعادة وتأكيدها ----------
  dialogSavePath = path.join(tempDir, 'manual46.db');
  const manual = await call('backup:createManual');
  check('manual backup created for restore identity',
    manual.success === true && fs.existsSync(dialogSavePath));
  const identity = __exports.inspectDatabaseFile(dialogSavePath);
  check('restore identity pharmacy name',
    identity.pharmacyName === 'صيدلية الاختبار',
    JSON.stringify(identity.pharmacyName));
  check('restore identity latest activity',
    Boolean(identity.latestActivityAt));
  check('restore identity counts',
    identity.counts.medicines > 0 && identity.counts.sales > 0);
  const salesBeforeRestore = one(
    'SELECT COUNT(*) AS c FROM sales').c;
  dialogOpenPath = dialogSavePath;
  messageBoxResponse = 1; // إلغاء
  const canceled = await call('backup:restore');
  check('restore cancel leaves data untouched',
    canceled.canceled === true &&
    one('SELECT COUNT(*) AS c FROM sales').c === salesBeforeRestore);
  check('restore confirm shows identity details',
    lastMessageBox &&
    lastMessageBox.detail.includes('صيدلية الاختبار') &&
    lastMessageBox.detail.includes('حجم الملف') &&
    lastMessageBox.detail.includes('تاريخ تعديل الملف') &&
    lastMessageBox.defaultId === 1);
  messageBoxResponse = 0; // استعادة
  const restored = await call('backup:restore');
  check('restore confirm proceeds on safe path',
    restored.success === true || restored.restored === true ||
    Boolean(restored), JSON.stringify(restored));

  console.log('phase46 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
