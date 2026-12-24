'use strict';

// تصحيح دفعة غير نقدية عبر الفترات (2026-12-24 جولة 18:27):
// الأصل يبقى في فترته فيطابق ختم التقفيل، والعكس حركة
// مقابلة بتاريخ التصحيح، عميل ومورد، نقدي بلا ازدواج،
// نقل بلا أثر، وتدقيق تسوية المالك يرى العكس.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const indexJs = fs.readFileSync(path.join(root, 'index.js'), 'utf8');

let passed = 0;
let failed = 0;
function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log('ok - ' + name);
  } else {
    failed += 1;
    console.log('FAIL - ' + name +
      (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  }
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
// ---------- خادم حقيقي ----------

const REPO_DIR = root;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase145-'));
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
let relaunchCalls = 0;
let exitCalls = 0;
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.31-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => { relaunchCalls += 1; },
  quit: () => {},
  exit: () => { exitCalls += 1; }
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
const db = require(path.join(root, 'database.js'));
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {}
};
let dbClosed = false;
let internalQuit = false;
let exitConfirmed = false;
let rendererCartCount = 0;
let rendererPurchaseCartCount = 0;
let rendererStashedCartCount = 0;
let rendererCartIdentity = '';
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH = path.join(
  tempDir, 'training-pharmacy-name.txt');
const TRAINING_PRINTER_PATH = path.join(
  tempDir, 'training-printer.txt');
const { buildXlsx, parseXlsx } = require(path.join(root, 'xlsx.js'));
function clearTrainingSidecars() {
  for (const sidecar of [TRAINING_NAME_PATH, TRAINING_PRINTER_PATH]) {
    try { fs.unlinkSync(sidecar); } catch (e) { /* غائب */ }
  }
}
const backupHeader = sliceBetween(
  indexJs,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' + sliceBetween(
  indexJs, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .split('path.join(__dirname,').join('path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.setCarts = (sale, purchase, stashed) => {' +
  ' rendererCartCount = sale;' +
  ' rendererPurchaseCartCount = purchase;' +
  ' rendererStashedCartCount = stashed; };');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const all = (sql, ...args) => db.prepare(sql).all(...args);
function expectThrow(name, fn, part) {
  try {
    fn();
  } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}
let attemptSeq = 0;
const attempt = (label) => 'phase145-' + label + '-' + (++attemptSeq);
const drawer = () => Math.round(one(`
  SELECT COALESCE(SUM(CASE WHEN direction = 'in'
    THEN amount ELSE -amount END), 0) AS net
  FROM cashbox_transactions`).net * 100) / 100;
const auditLatest = (action) => one(
  'SELECT * FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1',
  action);
const stockBoxes = (medicineId) => one(
  'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
  'WHERE medicine_id = ?', medicineId).q;

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner145', 'مالك 145', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-145')).lastInsertRowid);
const owner = {
  id: ownerId, username: 'owner145', display_name: 'مالك 145',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
};
__exports.setUser(owner);
call('settings:update', { pharmacy_name: 'صيدلية 145' });
const supplier = call('suppliers:add', {
  name: 'مورد 145', phone: '01000000145',
  attempt_key: attempt('supplier')
});

function addMed(payload) {
  return call('medicines:add', Object.assign({
    min_stock: 0, attempt_key: attempt('med')
  }, payload)).id;
}
function purchase(medicineId, options) {
  const o = options || {};
  return call('purchases:complete', {
    supplierId: supplier.id,
    invoiceNumber: o.invoiceNumber || ('P145-' + (++attemptSeq)),
    paidNow: o.paidNow || 0,
    paymentMethod: 'cash',
    attempt_key: attempt('purchase'),
    items: [{
      medicineId,
      batchNumber: o.batch || ('B145-' + attemptSeq),
      quantity: o.quantity,
      bonusQuantity: o.bonusQuantity || 0,
      purchasePrice: o.cost,
      sellingPrice: o.price,
      expiryDate: o.expiryDate || '2028-06-01'
    }]
  });
}
function sale(medicineId, quantity, options) {
  const o = options || {};
  return call('sales:complete', Object.assign({
    items: [{ id: medicineId, quantity, unit: o.unit || 'box' }],
    attempt_key: attempt('sale')
  }, o.payload || {}));
}
const saleItemOf = (saleId) => one(
  'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id', saleId);

// ---------- رحلة 145: تصحيح غير نقدي عبر الفترات ----------
// شراء آجل 100x37.43 وبيع آجل 40x50، سداد مورد إنستا باي
// 1000 وتحصيل عميل فيزا 500 «أمس» (تأريخ رجعي للصفوف
// محاكاة لمرور يوم)، ثم عكس/حذف اليوم بالمعالجات
// الحقيقية: ملخص أمس يبقى كما خُتم، واليوم يرى الحركة
// المقابلة، والدرج لا يتحرك.
const medId = addMed({ name: 'Pay145', barcode: '1450001', selling_price: 50 });
purchase(medId, { quantity: 100, cost: 37.43, price: 50, batch: 'P145' });
const custA = call('customers:add', { name: 'عميل أ 145', phone: '01000014501' }).id;
const custB = call('customers:add', { name: 'عميل ب 145', phone: '01000014502' }).id;
sale(medId, 40, { payload: { paidCash: 0, paidDeferred: 2000, customerId: custA } });
sale(medId, 20, { payload: { paidCash: 0, paidDeferred: 1000, customerId: custB } });

const suppPay = call('suppliers:pay', {
  supplierId: supplier.id, amount: 1000, paymentMethod: 'instapay',
  recipientNumber: '01000014599',
  attempt_key: attempt('supppay') });
const custPay = call('customers:recordPayment', {
  customerId: custA, amount: 500, paymentMethod: 'card',
  attempt_key: attempt('custpay') });

// تأريخ رجعي: الدفعتان أمس 10:00 UTC، والبيع/الشراء قبلهما
const yesterday = new Date(Date.now() - 24 * 3600 * 1000);
const yDate = yesterday.toISOString().slice(0, 10);
const yStamp = yDate + ' 10:00:00';
db.prepare('UPDATE supplier_payments SET created_at = ? WHERE id = ?')
  .run(yStamp, suppPay.id);
db.prepare('UPDATE customer_payments SET created_at = ? WHERE id = ?')
  .run(yStamp, custPay.id);
db.prepare('UPDATE sales SET created_at = ?').run(yDate + ' 09:00:00');
db.prepare('UPDATE purchases SET created_at = ?').run(yDate + ' 08:00:00');

const yFrom = yDate + 'T00:00:00.000Z';
const yTo = new Date(Date.parse(yFrom) + 24 * 3600 * 1000).toISOString();
const summaryYesterday = () => call('reports:shiftSummary',
  { from: yFrom, to: yTo });
const todayStart = new Date();
todayStart.setHours(0, 0, 0, 0);
const summaryToday = () => call('reports:shiftSummary',
  { from: todayStart.toISOString() });

let ys = summaryYesterday();
check('أمس قبل التصحيح: إنستا -1000 وفيزا +500',
  ys.instapay_total === -1000 && ys.card_total === 500 &&
  ys.supplier_payments_instapay_total === 1000 &&
  ys.customer_payments_card_total === 500, ys);

// تقفيل أمس وختمه قبل التصحيح
const closing = call('reports:closeShift',
  { counted: 0, from: yFrom, to: yTo });
const stamped = one('SELECT * FROM shift_closings WHERE id = ?',
  closing.id);
check('ختم تقفيل أمس: إنستا -100000 قرش وفيزا 50000',
  stamped.instapay_total_cents === -100000 &&
  stamped.card_total_cents === 50000, stamped);

// التصحيح اليوم بالمعالجات الحقيقية
call('suppliers:reversePayment', {
  paymentId: suppPay.id, reason: 'سداد مكرر 145' });
call('customers:deletePayment', {
  paymentId: custPay.id, reason: 'تحصيل مكرر 145' });

ys = summaryYesterday();
check('أمس بعد التصحيح: الملخص كما خُتم حرفيًا',
  ys.instapay_total === -1000 && ys.card_total === 500 &&
  ys.supplier_payments_instapay_total === 1000 &&
  ys.supplier_payments_count === 1 &&
  ys.customer_payments_card_total === 500 &&
  ys.customer_payments_count === 1, ys);

let ts = summaryToday();
check('اليوم: عكس إنستا +1000 وعكس فيزا -500 حركة مقابلة',
  ts.instapay_total === 1000 && ts.card_total === -500 &&
  ts.supplier_payments_instapay_total === -1000 &&
  ts.customer_payments_card_total === -500, ts);
check('اليوم: داخل/خارج الفيزا بلا سالب (خارج 500 وداخل 0)',
  ts.card_out_total === 500 && ts.card_in_total === 0, ts);
check('إجمالي يوم الوسيلة: إنستا اليوم +1000 وفيزا -500',
  ts.day_instapay_total === 1000 && ts.day_card_total === -500, ts);
check('الدرج لم يتحرك بأي تصحيح غير نقدي',
  drawer() === 0 && ts.day_cash_total === 0, ts);

// نفس الفترة إنشاء وحذف: صافي صفر وعدّاد عمليتين
const walletPay = call('customers:recordPayment', {
  customerId: custA, amount: 300, paymentMethod: 'wallet',
  attempt_key: attempt('walletpay') });
call('customers:deletePayment', {
  paymentId: walletPay.id, reason: 'غلط محفظة 145' });
ts = summaryToday();
check('محفظة نفس الفترة: صافي 0 وعدّاد 2',
  ts.wallet_total === 0 && ts.wallet_count === 2 &&
  ts.customer_payments_wallet_total === 0, ts);

// نقدي: عكسه حركة درج، لا إضافة فترة ثانية
const cashPay = call('customers:recordPayment', {
  customerId: custA, amount: 200, paymentMethod: 'cash',
  attempt_key: attempt('cashpay') });
check('تحصيل كاش 200: الدرج 200', drawer() === 200);
call('customers:deletePayment', {
  paymentId: cashPay.id, reason: 'غلط كاش 145' });
ts = summaryToday();
check('حذف كاش: درج 0 ولا تحصيل كاش وهمي في الملخص',
  drawer() === 0 && ts.customer_payments_cash_total === 0, ts);

// نقل فيزا اليوم: لا أثر فترة (الصف باقٍ بتاريخه)
const cardPay2 = call('customers:recordPayment', {
  customerId: custA, amount: 400, paymentMethod: 'card',
  attempt_key: attempt('cardpay2') });
const cardBeforeTransfer = summaryToday().card_total;
call('customers:transferPayment', {
  paymentId: cardPay2.id, toCustomerId: custB,
  reason: 'نقل 145' });
ts = summaryToday();
check('نقل فيزا: إجمالي فيزا اليوم ثابت',
  ts.card_total === cardBeforeTransfer &&
  ts.customer_payments_card_total === -100, ts);

// تسوية مالك: عدّاد وسائلها يرى عكسي اليوم
const settlement = call('reports:ownerSettlement', {
  attempt_key: attempt('settlement') });
const settleAudit = auditLatest('owner_settlement');
// أول تسوية عدّادها تراكمي من البداية: إنستا أصل -1000
// وعكسه اليوم +1000 = صافي 0 (صف الدفعة التاريخية باقٍ
// موسومًا من دفعة 2 فحدّ القطع يشمله، وحركة العكس اليوم
// مثبتة في ملخص اليوم أعلاه).
check('تدقيق التسوية: فيزا 400 (400 حية+500 أصل-500 عكس) وإنستا صافي 0 ومحفظة 0',
  settleAudit.details.includes('فيزا 400') &&
  settleAudit.details.includes('إنستا باي 0') &&
  settleAudit.details.includes('محفظة 0'),
  settleAudit.details);
check('تسوية الدرج صفر كما كان', settlement.amount === 0, settlement);

console.log('phase145: ' + passed + '/' + (passed + failed));
process.exit(failed === 0 ? 0 : 1);
