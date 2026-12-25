// الجزء الرابع: رؤية التدقيق بلا تنبيهات مالك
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase66-'));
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
  '\n;__exports.getMachineCodes = getMachineCodes;' +
  '\n;__exports.verifyPassword = verifyPassword;' +
  '\n;__exports.shiftControlSettings = shiftControlSettings;' +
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
function seedUser(username, displayName, role) {
  const id = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES (?, ?, ?, ?)`).run(
      username, displayName, __exports.hashPassword(username + '-pass'), role
    ).lastInsertRowid);
  return { id, username, display_name: displayName, role,
    permissions_override: null, startedAt: periodStart };
}
const owner = seedUser('owner66', 'المالك', 'owner');
const cashier = seedUser('cashier66', 'الكاشير', 'morning');
const asOwner = () => __exports.setUser({ ...owner });
const asCashier = () => __exports.setUser({ ...cashier });
const audit = (action, entityId) => entityId === undefined
  ? db.prepare('SELECT * FROM audit_log WHERE action=? ORDER BY id DESC').all(action)
  : db.prepare('SELECT * FROM audit_log WHERE action=? AND entity_id=? ORDER BY id DESC').all(action, entityId);

asOwner();
// عهدة افتتاحية 20,000 قبل شراء كاش 18,000 (حارس الدرج
// لا يسمح بشراء كاش من درج فاضٍ).
call('treasury:addManual', {
  direction: 'in', amount: 20000, notes: 'عهدة افتتاحية 66'
});
const supplierId = call('suppliers:add', { name: 'مورد 66' }).id;
const medId = call('medicines:add', {
  name: 'دواء 66', barcode: '66001', selling_price: 100, min_stock: 5
}).id;
call('purchases:complete', { supplierId, items: [{
  medicineId: medId, batchNumber: 'B66-1', quantity: 300,
  purchasePrice: 60, sellingPrice: 100, expiryDate: '2028-01-01'
}]});
check('normal first purchase has no owner alert record', audit('owner_alert').length === 0,
  JSON.stringify(audit('owner_alert')));
const customerId = call('customers:add', { name: 'عميل 66', phone: '01000000066' }).id;

// sale_create: payment/customer/deferred actuals
const splitSale = call('sales:complete', {
  items: [{ id: medId, quantity: 2, unit: 'box' }],
  customerId, paidCash: 50, paidCard: 100, paidWallet: 0,
  paidInstapay: 0, paidDeferred: 50
});
const splitAudit = audit('sale_create', splitSale.saleId)[0];
check('sale_create shows cash/card/deferred/customer',
  splitAudit && splitAudit.details.includes('كاش 50') &&
  splitAudit.details.includes('فيزا/كارت 100') &&
  splitAudit.details.includes('آجل 50') &&
  splitAudit.details.includes('عميل 66') &&
  splitAudit.details.includes('الآجل: 50'), splitAudit && splitAudit.details);

// client flag cannot plant override; server logs real big discount without flag
const fakeFlagSale = call('sales:complete', {
  items: [{ id: medId, quantity: 1, unit: 'box' }], paidCash: 100,
  confirmedOverrides: [{ type: 'owner_discount', discount: 90, percent: 90 }]
});
check('client override flag plants no audit',
  audit('sale_override_discount', fakeFlagSale.saleId).length === 0);
const bigDiscountSale = call('sales:complete', {
  items: [{ id: medId, quantity: 5, unit: 'box' }],
  discount: 200, paidCash: 300
});
const discountAudit = audit('sale_override_discount', bigDiscountSale.saleId);
check('server logs big discount without client flag',
  discountAudit.length === 1 && discountAudit[0].details.includes('200') &&
  discountAudit[0].details.includes('40'), JSON.stringify(discountAudit));

// quantity: split lines aggregate; logOverride endpoint cannot plant
const beforeQtyLogs = audit('sale_override_quantity').length;
call('audit:logOverride', { type: 'quantity', medicineName: 'دواء 66', quantity: 100, unit: 'box' });
check('logOverride endpoint plants no audit',
  audit('sale_override_quantity').length === beforeQtyLogs);
asCashier();
const qtySale = call('sales:complete', {
  items: [
    { id: medId, quantity: 25, unit: 'box' },
    { id: medId, quantity: 25, unit: 'box' }
  ],
  paidCash: 5000
});
const qtyAudit = audit('sale_override_quantity', qtySale.saleId);
check('server logs split abnormal quantity once with sale id',
  qtyAudit.length === 1 && qtyAudit[0].details.includes('50 علبة') &&
  qtyAudit[0].username === 'cashier66', JSON.stringify(qtyAudit));
const normalQtySale = call('sales:complete', {
  items: [{ id: medId, quantity: 49, unit: 'box' }], paidCash: 4900
});
check('49 boxes does not log abnormal quantity',
  audit('sale_override_quantity', normalQtySale.saleId).length === 0);

// expense update from/to
asOwner();
const expenseId = call('expenses:add', {
  title: 'كهرباء', amount: 100, category: 'مرافق', notes: 'قديم'
}).id;
call('expenses:update', {
  id: expenseId, title: 'كهرباء ومياه', amount: 150,
  category: 'تشغيل', notes: 'جديد', reason: 'سبب اختبار'
});
const expenseAudit = audit('expense_update', expenseId)[0];
check('expense update audit shows amount/title/category from-to',
  expenseAudit && expenseAudit.details.includes('100 ← 150') &&
  expenseAudit.details.includes('كهرباء') &&
  expenseAudit.details.includes('كهرباء ومياه') &&
  expenseAudit.details.includes('مرافق') &&
  expenseAudit.details.includes('تشغيل'), expenseAudit && expenseAudit.details);

// delete customer payment: reason always
const paymentId = call('customers:recordPayment', {
  customerId, amount: 20, paymentMethod: 'cash'
}).id;
expectThrow('delete today payment without reason refused',
  () => call('customers:deletePayment', { paymentId }), 'سبب الحذف');
check('payment survives refused delete',
  !!one('SELECT id FROM customer_payments WHERE id=?', paymentId));
call('customers:deletePayment', { paymentId, reason: 'تسجيل مكرر' });
const deleteAudit = audit('customer_payment_delete', paymentId)[0];
check('delete payment audit keeps reason',
  deleteAudit && deleteAudit.details.includes('السبب: تسجيل مكرر'),
  deleteAudit && deleteAudit.details);

// manual line in profit + shift summary, no owner alert
call('treasury:addManual', { direction: 'in', amount: 1000, notes: 'رأس مال' });
const manualOut = call('treasury:addManual', {
  direction: 'out', amount: 6000, notes: 'صرف كبير للمراجعة'
});
const profit = call('reports:getProfit', 'all');
near('profit manual in', profit.total_manual_in, 21000);
near('profit manual out', profit.total_manual_out, 6000);
near('profit manual net', profit.total_manual_net, 15000);
near('profit after manual', profit.net_profit_after_manual,
  profit.net_profit + 15000);
const summary = call('reports:shiftSummary', { from: periodStart });
check('shift summary explicit manual line fields',
  summary.manual_count === 3 && summary.manual_in_total === 21000 &&
  summary.manual_out_total === 6000 && summary.manual_net_total === 15000,
  JSON.stringify(summary));
check('large manual movement audited normally without owner alert',
  audit('treasury_manual', manualOut.id).length === 1 &&
  audit('owner_alert', manualOut.id).length === 0);

// purchase price anomaly + repricing via purchase
const anomalousPurchase = call('purchases:complete', { supplierId, items: [{
  medicineId: medId, batchNumber: 'B66-2', quantity: 10,
  purchasePrice: 75, sellingPrice: 100, expiryDate: '2028-06-01'
}]});
check('purchase price +25% audited normally without owner alert',
  audit('medicine_purchase_price_change', medId)
    .some(r => r.details.includes('60') && r.details.includes('75')) &&
  audit('owner_alert', anomalousPurchase.purchaseId).length === 0);
call('purchases:complete', { supplierId, confirmPriceJump: true, items: [{
  medicineId: medId, batchNumber: 'B66-3', quantity: 1,
  purchasePrice: 40, sellingPrice: 50, expiryDate: '2028-07-01'
}]});
check('repricing via purchase audited normally without owner alert',
  audit('medicine_price_change', medId)
    .some(r => r.details.includes('100') && r.details.includes('50')) &&
  audit('owner_alert', medId).length === 0);

// large inventory count
const batch = one("SELECT * FROM batches WHERE batch_number='B66-1'");
const countResult = call('inventory:adjust', {
  batchId: batch.id, countedQuantity: batch.quantity - 60,
  expectedSystemQuantity: batch.quantity,
  reason: 'فرق جرد كبير للاختبار'
});
check('large inventory count audited normally without owner alert',
  audit('inventory_adjust', countResult.countId)
    .some(r => r.details.includes('-60')) &&
  audit('owner_alert', countResult.countId).length === 0);

// expiry extension of expired batch
call('batches:update', { batchId: batch.id, expiryDate: '2020-01-01', reason: 'سبب اختبار' });
call('batches:update', { batchId: batch.id, expiryDate: '2030-01-01', reason: 'سبب اختبار' });
check('expired batch extension audited normally without owner alert',
  audit('batch_update', batch.id).length >= 2 &&
  audit('owner_alert', batch.id).length === 0);

// no owner-alert records or filter entries remain
const filtered = call('audit:getLog', { action: 'owner_alert', limit: 50 });
check('owner alert filter returns no records',
  filtered.length === 0, JSON.stringify(filtered.slice(0, 2)));

console.log(`phase66 node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
