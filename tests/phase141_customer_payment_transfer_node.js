'use strict';

// نقل/حذف دفعة عميل (2026-12-24 جولة 17:12): رحلة متصلة
// شراء 100x37.43، بيع آجل 40x50، سداد جزئي، نقل لعميل آخر،
// حذف دفعة، مرتجع بيع، إغلاق وردية، تسوية مالك + محاولات
// رفض (نفس العميل/فوق الدين/كاشير بلا صلاحية/حذف مكرر/نقل
// بعد إغلاق). الاختبار يثبت السلوك الحالي كما هو.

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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase141-'));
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
const attempt = (label) => 'phase141-' + label + '-' + (++attemptSeq);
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
  VALUES ('owner141', 'مالك 141', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-141')).lastInsertRowid);
const owner = {
  id: ownerId, username: 'owner141', display_name: 'مالك 141',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
};
__exports.setUser(owner);
call('settings:update', { pharmacy_name: 'صيدلية 141' });
const supplier = call('suppliers:add', {
  name: 'مورد 141', phone: '01000000141',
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
    invoiceNumber: o.invoiceNumber || ('P141-' + (++attemptSeq)),
    paidNow: o.paidNow || 0,
    paymentMethod: 'cash',
    attempt_key: attempt('purchase'),
    items: [{
      medicineId,
      batchNumber: o.batch || ('B141-' + attemptSeq),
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

// ---------- رحلة 141 ----------
const balanceOf = (customerId) => Math.round(one(
  'SELECT COALESCE((SELECT SUM(deferred_amount) FROM sales ' +
  'WHERE customer_id=?),0) - COALESCE((SELECT SUM(amount) ' +
  'FROM customer_payments WHERE customer_id=?),0) - ' +
  'COALESCE((SELECT SUM(sr.deferred_credit) FROM sale_returns sr ' +
  'JOIN sales s ON s.id=sr.sale_id WHERE s.customer_id=?),0) AS b',
  customerId, customerId, customerId).b * 100) / 100;
const auditCount = (action) => one(
  'SELECT COUNT(*) AS n FROM audit_log WHERE action=?', action).n;
const cashboxRows = () => one(
  'SELECT COUNT(*) AS n FROM cashbox_transactions').n;
let custA; let custB; let custC; let medId;
function snap(step) {
  const s = {
    step, A: custA ? balanceOf(custA) : null,
    B: custB ? balanceOf(custB) : null,
    C: custC ? balanceOf(custC) : null,
    drawer: drawer(),
    treasury: call('treasury:getSummary').balance,
    stock: medId ? stockBoxes(medId) : null,
    cashboxRows: cashboxRows(),
    auditTransfer: auditCount('customer_payment_transfer'),
    auditDelete: auditCount('customer_payment_delete')
  };
  console.log('SNAP ' + JSON.stringify(s));
  return s;
}
const addCustomer = (name, phone) =>
  call('customers:add', { name, phone }).id;

medId = addMed({ name: 'Pay141', barcode: '1410001', selling_price: 50 });
purchase(medId, { quantity: 100, cost: 37.43, price: 50, batch: 'P141' });
custA = addCustomer('عميل أ 141', '01000014101');
custB = addCustomer('عميل ب 141', '01000014102');
custC = addCustomer('عميل ج 141', '01000014103');
let s = snap('بعد شراء 100x37.43 آجل للمورد');
check('شراء: مخزون 100 ودرج 0 ودين مورد 3743',
  s.stock === 100 && s.drawer === 0 &&
  near(one('SELECT total-paid_now AS d FROM purchases').d, 3743), s);

const saleA = sale(medId, 40, { payload: {
  paidCash: 0, paidDeferred: 2000, customerId: custA } });
sale(medId, 20, { payload: {
  paidCash: 0, paidDeferred: 1000, customerId: custB } });
sale(medId, 2, { payload: {
  paidCash: 0, paidDeferred: 100, customerId: custC } });
s = snap('بعد بيع آجل أ40x50 وب20x50 وج2x50');
check('آجل: أ2000 ب1000 ج100 درج0 مخزون38',
  s.A === 2000 && s.B === 1000 && s.C === 100 &&
  s.drawer === 0 && s.stock === 38, s);

// سداد جزئي على دفعتين: 800 (ستُنقل) + 400 (ستُحذف)
const pay1 = call('customers:recordPayment', {
  customerId: custA, amount: 800, paymentMethod: 'cash',
  attempt_key: attempt('pay1') });
const pay2 = call('customers:recordPayment', {
  customerId: custA, amount: 400, paymentMethod: 'cash',
  attempt_key: attempt('pay2') });
s = snap('بعد سداد جزئي 800+400 من أ');
check('سداد جزئي: أ800 ودرج1200',
  s.A === 800 && s.drawer === 1200 && s.treasury === 1200, s);

// محاولات رفض قبل النقل الصحيح
expectThrow('نقل لنفس العميل يرفض',
  () => call('customers:transferPayment', {
    paymentId: pay1.id, toCustomerId: custA, reason: 'نفس العميل' }),
  'مقيدة أصلًا');
expectThrow('نقل 800 يفوق دين ج (100) يرفض',
  () => call('customers:transferPayment', {
    paymentId: pay1.id, toCustomerId: custC, reason: 'فوق الدين' }),
  'لا يتجاوز دين المستقبِل');
s = snap('بعد رفض نفس-العميل وفوق-الدين');
check('الرفضان لم يغيرا أرصدة ولا درجًا',
  s.A === 800 && s.B === 1000 && s.C === 100 && s.drawer === 1200 &&
  s.auditTransfer === 0, s);

// كاشير بلا customers:view: لا نقل (مالك فقط) ولا حذف
const cashierId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role,
    permissions_override)
  VALUES ('cashier141', 'كاشير 141', ?, 'morning', ?)`)
  .run(__exports.hashPassword('cashier-pass-141'),
    JSON.stringify({ add: [], remove: ['customers:view'] }))
  .lastInsertRowid);
__exports.setUser({
  id: cashierId, username: 'cashier141', display_name: 'كاشير 141',
  role: 'morning',
  permissions_override: JSON.stringify(
    { add: [], remove: ['customers:view'] }),
  startedAt: new Date().toISOString()
});
const cashierTransferErr = expectThrow('كاشير لا ينقل دفعة',
  () => call('customers:transferPayment', {
    paymentId: pay1.id, toCustomerId: custB, reason: 'محاولة كاشير' }),
  'لحساب المالك فقط');
const cashierDeleteErr = expectThrow(
  'كاشير بلا customers:view لا يحذف دفعة',
  () => call('customers:deletePayment', {
    paymentId: pay2.id, reason: 'محاولة كاشير' }));
console.log('cashier delete refusal: ' +
  (cashierDeleteErr && cashierDeleteErr.message));
__exports.setUser(owner);
s = snap('بعد محاولتي الكاشير');
check('محاولتا الكاشير لم تغيرا شيئًا',
  s.A === 800 && s.drawer === 1200 &&
  s.auditTransfer === 0 && s.auditDelete === 0, s);

// النقل الصحيح: 800 من أ إلى ب
const pay1Before = one(
  'SELECT * FROM customer_payments WHERE id=?', pay1.id);
const rowsBeforeTransfer = cashboxRows();
const transferred = call('customers:transferPayment', {
  paymentId: pay1.id, toCustomerId: custB,
  reason: 'دفعة ب اتقيدت على أ بالغلط 141' });
s = snap('بعد نقل 800 من أ إلى ب');
check('نقل: أ1600 ب200 ج100 درج1200 ثابت',
  s.A === 1600 && s.B === 200 && s.C === 100 && s.drawer === 1200 &&
  transferred.fromBalanceAfter === 1600 &&
  transferred.toBalanceAfter === 200, s);
const pay1After = one(
  'SELECT * FROM customer_payments WHERE id=?', pay1.id);
check('نقل: لا حركة خزينة جديدة وهوية الدفعة محفوظة',
  cashboxRows() === rowsBeforeTransfer &&
  pay1After.customer_id === custB &&
  pay1After.amount === pay1Before.amount &&
  pay1After.payment_method === pay1Before.payment_method &&
  pay1After.created_at === pay1Before.created_at &&
  pay1After.created_by === pay1Before.created_by, pay1After);
check('تدقيق النقل: من/إلى/أرصدة/سبب + تصحيحان transfer_out/in',
  auditLatest('customer_payment_transfer').details
    .includes('من «عميل أ 141»') &&
  auditLatest('customer_payment_transfer').details
    .includes('إلى «عميل ب 141»') &&
  auditLatest('customer_payment_transfer').details
    .includes('رصيد المنقول منه قبل 800 وبعده 1600') &&
  auditLatest('customer_payment_transfer').details
    .includes('رصيد المستقبِل قبل 1000 وبعده 200') &&
  one("SELECT COUNT(*) AS n FROM payment_corrections " +
    "WHERE payment_id=? AND kind IN ('transfer_out','transfer_in')",
    pay1.id).n === 2,
  auditLatest('customer_payment_transfer').details);

// حذف دفعة 400 من أ ثم حذف مكرر ونقل المحذوفة
const deleted = call('customers:deletePayment', {
  paymentId: pay2.id, reason: 'تسجيل مكرر 141' });
s = snap('بعد حذف دفعة 400 من أ');
check('حذف: أ2000 ودرج800 (عكس كاش 400)',
  deleted.success === true && s.A === 2000 && s.drawer === 800 &&
  s.treasury === 800, s);
check('تدقيق الحذف: مبلغ/رصيد قبل-بعد/سبب + تصحيح delete',
  auditLatest('customer_payment_delete').details
    .includes('بمبلغ 400') &&
  auditLatest('customer_payment_delete').details
    .includes('رصيد العميل قبل الحذف 1600 وبعده 2000') &&
  auditLatest('customer_payment_delete').details
    .includes('تسجيل مكرر 141') &&
  one("SELECT COUNT(*) AS n FROM payment_corrections " +
    "WHERE payment_id=? AND kind='delete'", pay2.id).n === 1,
  auditLatest('customer_payment_delete').details);
expectThrow('حذف نفس الدفعة مرتين يرفض',
  () => call('customers:deletePayment', {
    paymentId: pay2.id, reason: 'حذف مكرر' }),
  'الدفعة غير موجودة');
expectThrow('نقل دفعة محذوفة يرفض',
  () => call('customers:transferPayment', {
    paymentId: pay2.id, toCustomerId: custB, reason: 'نقل محذوفة' }),
  'الدفعة غير موجودة');
s = snap('بعد حذف مكرر ونقل محذوفة مرفوضين');
check('التكرار لم يغير أ2000/درج800 ولا تدقيقًا جديدًا',
  s.A === 2000 && s.drawer === 800 && s.auditDelete === 1 &&
  s.auditTransfer === 1, s);

// مرتجع بيع: 4 علب من فاتورة أ (200) — دينه 2000 بلا دفعات
// قائمة عليه، فينقص الدين ولا يخرج كاش.
const ret = call('sales:return', {
  saleId: saleA.saleId,
  items: [{ saleItemId: saleItemOf(saleA.saleId).id, quantity: 4 }],
  reason: 'مرتجع 141', excessRefundMethod: 'cash',
  requestKey: attempt('return') });
s = snap('بعد مرتجع 4 علب من أ');
check('مرتجع: أ1800 ب200 درج800 ثابت مخزون42',
  s.A === 1800 && s.B === 200 && s.drawer === 800 && s.stock === 42,
  { s, ret });

// إغلاق وردية بالمعدود 800
const closing = call('reports:closeShift', { counted: 800 });
s = snap('بعد إغلاق وردية معدود800');
check('إغلاق: درج800 معدود800 فرق0 ومسجل',
  closing.expected === 800 && closing.counted === 800 &&
  closing.variance === 0 &&
  one('SELECT expected_cents FROM shift_closings WHERE id=?',
    closing.id).expected_cents === 80000 &&
  auditCount('shift_close') === 1, closing);

// نقل بعد الإغلاق (السلوك الحالي كما هو): الدفعة 800 على ب
// تُنقل عائدة لأ (دينه 1800) — لا حارس إغلاق على النقل،
// الدرج وسجل الإغلاق لا يتغيران، أرصدة العملاء تتغير بعده.
const postClose = call('customers:transferPayment', {
  paymentId: pay1.id, toCustomerId: custA,
  reason: 'تصحيح بعد الإغلاق 141' });
s = snap('بعد نقل 800 من ب إلى أ بعد الإغلاق');
check('نقل بعد إغلاق مسموح حاليًا: أ1000 ب1000 درج800 وإغلاق ثابت',
  postClose.success === true && s.A === 1000 && s.B === 1000 &&
  s.drawer === 800 &&
  one('SELECT expected_cents FROM shift_closings WHERE id=?',
    closing.id).expected_cents === 80000 &&
  s.auditTransfer === 2, s);

// تسوية مالك: تستلم الدرج 800 فيصفر
const preview = call('reports:ownerSettlementPreview');
const settlement = call('reports:ownerSettlement', {
  attempt_key: attempt('settlement') });
s = snap('بعد تسوية مالك');
check('تسوية: معاينة800 ومبلغ800 ودرج0 وأرصدة ثابتة',
  preview.amount === 800 && settlement.amount === 800 &&
  settlement.expected === 800 && s.drawer === 0 && s.treasury === 0 &&
  s.A === 1000 && s.B === 1000 && s.C === 100 &&
  auditCount('owner_settlement') === 1,
  { preview, settlement, s });
check('تدقيق التسوية والإغلاق موجودان بلا حذف',
  !!auditLatest('owner_settlement') && !!auditLatest('shift_close'));

console.log('phase141: ' + passed + '/' + (passed + failed));
process.exit(failed === 0 ? 0 : 1);
