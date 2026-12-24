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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase61-'));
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
  .replaceAll('path.join(__dirname,', 'path.join(REPO_DIR,')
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
  VALUES ('owner61', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-61')).lastInsertRowid);
const ownerSession = { id: ownerId, username: 'owner61',
  display_name: 'المالك', role: 'owner',
  permissions_override: null, startedAt: periodStart };
__exports.setUser({ ...ownerSession });
const all = (sql, ...args) => db.prepare(sql).all(...args);
const med = id => one('SELECT * FROM medicines WHERE id = ?', id);
const future = '2028-01-01';

// حدود التقريب عند الإضافة والتعديل
const boundaries = [
  [0.01, 0.5], [0.49, 0.5], [0.5, 0.5], [0.51, 1],
  [19.49, 19.5], [19.5, 19.5], [19.51, 20], [19.99, 20], [20, 20]
];
boundaries.forEach(([input, expected], i) => {
  const id = call('medicines:add', {
    name: 'حد 61-' + i, barcode: '6100' + i,
    selling_price: input, min_stock: 0
  }).id;
  near('add rounds ' + input + ' -> ' + expected,
    med(id).selling_price, expected);
});
const editId = call('medicines:add', {
  name: 'تعديل 61', barcode: '61100', selling_price: 10, min_stock: 0
}).id;
call('medicines:update', {
  id: editId, name: 'تعديل 61', barcode: '61100',
  selling_price: 10.01, min_stock: 0
});
near('update rounds 10.01 -> 10.50', med(editId).selling_price, 10.5);

// استيراد: بيع مقرب وشراء بالقرش
const imported = call('medicines:import', [{
  name: 'مستورد 61', barcode: '61200',
  selling_price: 19.99, purchase_price: 12.34, min_stock: 0
}]);
check('import inserted', imported.inserted === 1, JSON.stringify(imported));
const importedMed = one("SELECT * FROM medicines WHERE barcode='61200'");
near('import selling rounded', importedMed.selling_price, 20);
near('import purchase stays piaster', importedMed.purchase_price, 12.34);

// دليل الأدوية: كل سعر معروض مضاعف نصف جنيه
const directory = call('medicines:directorySearch', '');
check('directory has items', directory.items.length > 0);
check('directory prices all half-pound multiples',
  directory.items.every(item =>
    Math.round(item.selling_price * 100) % 50 === 0),
  JSON.stringify(directory.items.slice(0, 3)));

// شراء/استلام: سعر شراء بالقرش وسعر بيع مقرب في كل لقطة
const supplierId = call('suppliers:add', { name: 'مورد 61' }).id;
const buyMedId = call('medicines:add', {
  name: 'شراء 61', barcode: '61300', selling_price: 15, min_stock: 0
}).id;
const purchase = call('purchases:complete', {
  supplierId,
  items: [{ medicineId: buyMedId, batchNumber: 'B61-1', quantity: 10,
    purchasePrice: 12.34, sellingPrice: 19.99, expiryDate: future }]
});
check('purchase created', purchase.purchaseId > 0, JSON.stringify(purchase));
near('purchase updates medicine selling rounded', med(buyMedId).selling_price, 20);
const batch = one('SELECT * FROM batches WHERE medicine_id = ?', buyMedId);
near('batch purchase price piaster', batch.purchase_price, 12.34);
near('batch selling snapshot rounded', batch.selling_price, 20);
const purchaseItem = one(
  'SELECT * FROM purchase_items WHERE medicine_id = ?', buyMedId);
near('purchase item purchase piaster', purchaseItem.purchase_price, 12.34);
near('purchase item selling rounded', purchaseItem.selling_price, 20);

// دواء قديم في القاعدة بسعر قرشي: البيع نفسه يقرب
const legacyId = Number(db.prepare(`
  INSERT INTO medicines (name, barcode, selling_price, min_stock)
  VALUES ('قديم 61', '61400', 19.99, 0)`).run().lastInsertRowid);
db.prepare(`
  INSERT INTO batches
    (medicine_id, batch_number, quantity, purchase_price, selling_price, expiry_date)
  VALUES (?, 'B61-LEGACY', 10, 10.01, 19.99, ?)`).run(legacyId, future);
const customerId = call('customers:add', {
  name: 'عميل 61', phone: '01000000061'
}).id;
const shiftId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('shift61', 'شيفت', ?, 'morning')`)
  .run(__exports.hashPassword('shift-pass-61')).lastInsertRowid);
__exports.setUser({ id: shiftId, username: 'shift61',
  display_name: 'شيفت', role: 'morning',
  permissions_override: null, startedAt: periodStart });

// 19.99 أصبحت 20، فخصم 5% = 1.00 بالضبط ويمر بسقف الوردية
const sale = call('sales:complete', {
  items: [{ id: legacyId, quantity: 1, unit: 'box' }],
  discount: 1, customerId,
  paidCash: 9.5, paidCard: 9.5, paidDeferred: 0
});
near('legacy subtotal rounded to 20', sale.subtotal, 20);
near('legacy net after 5% discount', sale.total, 19);
near('split cash', sale.paidCash, 9.5);
near('split card', sale.paidCard, 9.5);
const saleItem = one('SELECT * FROM sale_items WHERE sale_id = ?', sale.saleId);
near('sale item unit price snapshot rounded', saleItem.unit_price, 20);
near('sale item line total rounded', saleItem.line_total, 20);
near('sale item cost stays piaster', saleItem.unit_cost, 10.01);

// ربح فعلي قبل المرتجع: صافي 19 - تكلفة 10.01 = 8.99
__exports.setUser({ ...ownerSession });
let profit = call('reports:getProfit', 'all');
near('profit uses rounded actual price', profit.gross_profit, 8.99);

// مرتجع بنفس السعر المقرب وبمعامل الخصم: يرجع 19 لا 19.99 ولا 18.99
const ret = call('sales:return', {
  saleId: sale.saleId,
  items: [{ saleItemId: saleItem.id, quantity: 1 }],
  reason: 'مرتجع اختبار التقريب'
});
check('return succeeds', ret.success === true, JSON.stringify(ret));
near('return refund follows rounded discounted price', ret.totalRefund, 19);
const returnItem = one(
  'SELECT * FROM sale_return_items WHERE sale_return_id = ?', ret.returnId);
near('return item unit price rounded snapshot', returnItem.unit_price, 20);
near('return item line total', returnItem.line_total, 19);
profit = call('reports:getProfit', 'all');
near('profit fully reversed after return', profit.gross_profit, 0);

// آجل على سعر مقرب
const deferredSale = call('sales:complete', {
  items: [{ id: legacyId, quantity: 1, unit: 'box' }],
  customerId, paidCash: 0, paidDeferred: 20
});
near('deferred amount rounded', deferredSale.paidDeferred, 20);
near('deferred sale total rounded', deferredSale.total, 20);

// شريط وقرص من علبة قديمة 10.01: علبة 10.50، شريط 3.50، قرص 0.50
const stripId = Number(db.prepare(`
  INSERT INTO medicines
    (name, barcode, selling_price, min_stock, strips_per_box, tablets_per_box)
  VALUES ('فرط 61', '61500', 10.01, 0, 3, 30)`).run().lastInsertRowid);
db.prepare(`
  INSERT INTO batches
    (medicine_id, batch_number, quantity, purchase_price, selling_price, expiry_date)
  VALUES (?, 'B61-STRIP', 10, 6.01, 10.01, ?)`).run(stripId, future);
const mixed = call('sales:complete', {
  items: [
    { id: stripId, quantity: 1, unit: 'box' },
    { id: stripId, quantity: 1, unit: 'strip' },
    { id: stripId, quantity: 1, unit: 'tablet' }
  ],
  paidCash: 14.5
});
near('mixed box+strip+tablet total', mixed.total, 14.5);
const mixedItems = all(
  'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY unit', mixed.saleId);
near('mixed box price', mixedItems[0].unit_price, 10.5);
near('mixed strip price', mixedItems[1].unit_price, 3.5);
near('mixed tablet price', mixedItems[2].unit_price, 0.5);

// خصم مبلغ مكتوب يدويًا على إجمالي 10.50: 0.51 تُقرَّب إلى
// 1.00 فتُرفض بسقف الوردية (لا استغلال يدوي للتقريب)، و0.50
// تمر كما هي. خصم النسبة 5٪ نفسه يمر ويصبح 1.00 — phase62.
__exports.setUser({ id: shiftId, username: 'shift61',
  display_name: 'شيفت', role: 'morning',
  permissions_override: null, startedAt: periodStart });
expectThrow('shift manual amount 0.51 on 10.50 refused after rounding',
  () => call('sales:complete', {
    items: [{ id: stripId, quantity: 1, unit: 'box' }],
    discount: 0.51, paidCash: 9.5
  }), 'سقف خصم');
const capSale = call('sales:complete', {
  items: [{ id: stripId, quantity: 1, unit: 'box' }],
  discount: 0.5, paidCash: 10
});
near('shift manual amount 0.50 on 10.50 passes', capSale.total, 10);
near('shift manual amount discount stored 0.50', capSale.discount, 0.5);

console.log(`phase61-node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
