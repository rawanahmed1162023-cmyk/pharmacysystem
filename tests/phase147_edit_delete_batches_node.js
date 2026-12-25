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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase147-'));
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
  getVersion: () => '2.19.33-test',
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
  '\n;__exports.setReadOnly = (v) => {' +
  ' sessionReadOnly = v; sessionLicenseTracked = false; };' +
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
const attempt = (label) => 'phase147-' + label + '-' + (++attemptSeq);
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
  VALUES ('owner147', 'مالك 147', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-147')).lastInsertRowid);
const owner = {
  id: ownerId, username: 'owner147', display_name: 'مالك 147',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
};
__exports.setUser(owner);
call('settings:update', { pharmacy_name: 'صيدلية 147' });
const supplier = call('suppliers:add', {
  name: 'مورد 147', phone: '01000000147',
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
    supplierId: o.supplierId || supplier.id,
    invoiceNumber: o.invoiceNumber || ('P147-' + (++attemptSeq)),
    paidNow: o.paidNow || 0,
    paymentMethod: o.paymentMethod || 'cash',
    attempt_key: attempt('purchase'),
    items: [{
      medicineId,
      batchNumber: o.batch || ('B147-' + attemptSeq),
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


// ---------- أدوات الرحلات ----------
const cashierId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role,
    permissions_override)
  VALUES ('cashier147', 'كاشير 147', ?, 'morning', ?)`)
  .run(__exports.hashPassword('cashier-pass-147'),
    JSON.stringify({ add: ['customers:manage'], remove: [] }))
  .lastInsertRowid);
const cashier = {
  id: cashierId, username: 'cashier147',
  display_name: 'كاشير 147', role: 'morning',
  permissions_override: JSON.stringify({
    add: ['customers:manage'], remove: [] }),
  startedAt: new Date().toISOString()
};
const asOwner = () => __exports.setUser(owner);
const asCashier = () => __exports.setUser(cashier);
const batchOf = (purchaseId) => one(
  'SELECT b.* FROM purchase_items pi JOIN batches b ' +
  'ON b.id = pi.batch_id WHERE pi.purchase_id = ?', purchaseId);
const returnItemOf = (returnId) => one(
  'SELECT * FROM purchase_return_items WHERE purchase_return_id = ?',
  returnId);
const supplierDue = (supplierId) => {
  const list = call('suppliers:getAll');
  const row = list.find(s => s.id === supplierId);
  return row ? row.balance_due : null;
};
function setClockFloor(ms) {
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('clock_floor_ms', ?) " +
    "ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(String(ms));
}

// ---------- دفعة 1: مثال الأرقام حرفيًا ----------
// شراء 100×37.43 آجل، بيع 50، مرتجع 40 بدل 4، عكس 36:
// مخزون 10←46 ومستحق 2,245.80←3,593.28.
const med1 = addMed({ name: 'Rev147', barcode: '1470001', selling_price: 50 });
const pur1 = purchase(med1, {
  quantity: 100, cost: 37.43, price: 50, batch: 'R147' });
sale(med1, 50, { payload: { paidCash: 2500 } });
check('قبل المرتجع: مخزون 50 ومستحق 3743',
  stockBoxes(med1) === 50 && near(supplierDue(supplier.id), 3743),
  supplierDue(supplier.id));
const ret1 = call('purchases:return', {
  purchaseId: pur1.purchaseId,
  items: [{ purchaseItemId: one(
    'SELECT id FROM purchase_items WHERE purchase_id = ?',
    pur1.purchaseId).id, quantity: 40 }],
  attempt_key: attempt('return1')
});
check('مرتجع 40: مخزون 10 ومستحق 2245.80',
  stockBoxes(med1) === 10 &&
  near(supplierDue(supplier.id), 2245.80),
  supplierDue(supplier.id));
const retItem1 = returnItemOf(ret1.returnId);
const preview1 = call('purchases:previewReturnReversal', {
  returnId: ret1.returnId,
  items: [{ returnItemId: retItem1.id, quantity: 36 }]
});
check('معاينة عكس 36: خصم 1347.48 ومستحق 2245.80←3593.28 ومخزون 10←46',
  near(preview1.deductionReversed, 1347.48) &&
  near(preview1.restoredDue, 1347.48) &&
  near(preview1.surplusReversed, 0) &&
  near(preview1.supplierBalanceBefore, 2245.80) &&
  near(preview1.supplierBalanceAfter, 3593.28) &&
  preview1.lines[0].stockBefore === 10 &&
  preview1.lines[0].stockAfter === 46, preview1);
expectThrow('عكس بلا سبب مرفوض', () =>
  call('purchases:reverseReturn', {
    returnId: ret1.returnId,
    items: [{ returnItemId: retItem1.id, quantity: 36 }]
  }), 'سبب');
asCashier();
expectThrow('عكس مرتجع بغير المالك مرفوض خادميًا', () =>
  call('purchases:reverseReturn', {
    returnId: ret1.returnId,
    items: [{ returnItemId: retItem1.id, quantity: 36 }],
    reason: 'غلط كمية'
  }), 'المالك');
asOwner();
const revKey1 = attempt('reversal1');
const rev1 = call('purchases:reverseReturn', {
  returnId: ret1.returnId,
  items: [{ returnItemId: retItem1.id, quantity: 36 }],
  reason: 'المرتجع اتسجل 40 بدل 4',
  attempt_key: revKey1
});
check('عكس 36: مخزون 46 ومستحق 3593.28',
  stockBoxes(med1) === 46 &&
  near(supplierDue(supplier.id), 3593.28),
  supplierDue(supplier.id));
const rev1Again = call('purchases:reverseReturn', {
  returnId: ret1.returnId,
  items: [{ returnItemId: retItem1.id, quantity: 36 }],
  reason: 'المرتجع اتسجل 40 بدل 4',
  attempt_key: revKey1
});
check('محاولة مزدوجة بنفس المفتاح: نفس المستند بلا تكرار مخزون/مال',
  rev1Again.reversalId === rev1.reversalId &&
  stockBoxes(med1) === 46 &&
  near(supplierDue(supplier.id), 3593.28) &&
  one('SELECT COUNT(*) AS c FROM purchase_returns ' +
    'WHERE reversal_of_id = ?', ret1.returnId).c === 1,
  rev1Again);
expectThrow('عكس أكثر من المتبقي (5 من 4) مرفوض', () =>
  call('purchases:previewReturnReversal', {
    returnId: ret1.returnId,
    items: [{ returnItemId: retItem1.id, quantity: 5 }]
  }), 'المتبقي القابل للعكس 4');
const details1 = call('purchases:getDetails', pur1.purchaseId);
check('تفاصيل الشراء: الأصلي والعكس المرتبط والمتبقي 4',
  details1.returns.length === 2 &&
  details1.returns[0].items[0].reversed_quantity === 36 &&
  details1.returns[0].items[0].reversible_quantity === 4 &&
  details1.returns[1].is_reversal &&
  details1.returns[1].reversal_of_id === ret1.returnId,
  details1.returns);
const stmt1 = call('suppliers:getStatement', { supplierId: supplier.id });
const revEntry1 = stmt1.entries.find(
  e => e.type === 'purchase_return_reversal');
check('كشف المورد: سطر عكس مرتجع بمستحق مستعاد ورصيد يجمع',
  revEntry1 && near(revEntry1.amount, -1347.48) &&
  near(stmt1.balance_due, 3593.28), stmt1.balance_due);
check('تدقيق عكس المرتجع بالسبب والأرقام',
  auditLatest('purchase_return_reversal').details
    .includes('المرتجع اتسجل 40 بدل 4'));
// إكمال عكس الباقي 4: يرجع كل شيء كما قبل المرتجع
call('purchases:reverseReturn', {
  returnId: ret1.returnId,
  items: [{ returnItemId: retItem1.id, quantity: 4 }],
  reason: 'إلغاء المرتجع كله',
  attempt_key: attempt('reversal1b')
});
check('عكس الباقي 4: مخزون 50 ومستحق 3743 كما قبل المرتجع',
  stockBoxes(med1) === 50 &&
  near(supplierDue(supplier.id), 3743),
  supplierDue(supplier.id));

// ---------- دفعة 1: فائض نقدي وغير نقدي وانقسام بالقرش ----------
// شراء مدفوع كاش 10×10.01، مرتجع 3 بخصم 30.03:
// للمورد مستحق قائم من شراء سابق فيقاصّ الفائض
// المستحق أولًا والدرج ثابت، وعكس 1 يزيد المستحق
// 10.01 والدرج ثابت، وعكس الباقي يعيد المستحق كما كان.
const med2 = addMed({ name: 'Sur147', barcode: '1470002', selling_price: 20 });
const pur2 = purchase(med2, {
  quantity: 10, cost: 10.01, price: 20, batch: 'S147',
  paidNow: 100.10 });
const drawerBeforeSurplus = drawer();
const dueBeforeSurplus = supplierDue(supplier.id);
const ret2 = call('purchases:return', {
  purchaseId: pur2.purchaseId,
  items: [{ purchaseItemId: one(
    'SELECT id FROM purchase_items WHERE purchase_id = ?',
    pur2.purchaseId).id, quantity: 3 }],
  reason: 'مرتجع فائض كاش',
  attempt_key: attempt('return2')
});
check('فائض 30.03 قاصّ مستحق المورد والدرج ثابت',
  near(ret2.dueOffset, 30.03) &&
  near(supplierDue(supplier.id) - dueBeforeSurplus, -30.03) &&
  near(drawer() - drawerBeforeSurplus, 0),
  JSON.stringify({ ret2, drawer: drawer(),
    due: supplierDue(supplier.id) }));
const retItem2 = returnItemOf(ret2.returnId);
const rev2a = call('purchases:reverseReturn', {
  returnId: ret2.returnId,
  items: [{ returnItemId: retItem2.id, quantity: 1 }],
  reason: 'عكس علبة من الفائض',
  attempt_key: attempt('reversal2a')
});
check('عكس فائض 1: مستحق +10.01 والدرج ثابت',
  near(rev2a.cashSurplusReversed, 0) &&
  near(rev2a.restoredDue, 10.01) &&
  near(supplierDue(supplier.id) - dueBeforeSurplus, -20.02) &&
  near(drawer() - drawerBeforeSurplus, 0), drawer());
call('purchases:reverseReturn', {
  returnId: ret2.returnId,
  items: [{ returnItemId: retItem2.id, quantity: 2 }],
  reason: 'عكس باقي الفائض',
  attempt_key: attempt('reversal2b')
});
check('عكس باقي الفائض: درج ومستحق كما قبل المرتجع والمخزون 10',
  near(drawer() - drawerBeforeSurplus, 0) &&
  near(supplierDue(supplier.id), dueBeforeSurplus) &&
  stockBoxes(med2) === 10, drawer());

// انقسام مختلط: شراء 100×37.43 دفع الآن 3000 كاش فالمستحق
// 743، مرتجع 40 خصمه 1497.20 = إزاحة 743 + فائض إنستا
// 754.20، عكس 36 ينقسم بنفس النسبة تراكميًا بالقرش.
const med3 = addMed({ name: 'Mix147', barcode: '1470003', selling_price: 50 });
// مورد مستقل للخلط: مستحق المورد الأول القائم كان
// سيبتلع خصم المرتجع كله مقاصةً فلا ينقسم إزاحة/فائض
// كما صُمم القسم. عهدة درج قبل مدفوع الآن 3000 كاش
// (حارس الدرج السالب).
const supplierMix = call('suppliers:add', {
  name: 'مورد خلط 147', phone: '01000000148',
  attempt_key: attempt('supplierMix') });
call('treasury:addManual', {
  direction: 'in', amount: 5000, notes: 'عهدة درج 147',
  attempt_key: attempt('float147') });
const pur3 = purchase(med3, {
  supplierId: supplierMix.id,
  quantity: 100, cost: 37.43, price: 50, batch: 'M147',
  paidNow: 3000 });
const dueBeforeMix = supplierDue(supplierMix.id);
const ret3 = call('purchases:return', {
  purchaseId: pur3.purchaseId,
  items: [{ purchaseItemId: one(
    'SELECT id FROM purchase_items WHERE purchase_id = ?',
    pur3.purchaseId).id, quantity: 40 }],
  refundMethod: 'instapay',
  reason: 'مرتجع مختلط',
  attempt_key: attempt('return3')
});
check('مرتجع مختلط: إزاحة 743 وفائض إنستا 754.20',
  near(ret3.dueOffset, 743) && near(ret3.refundAmount, 754.20),
  ret3);
const retItem3 = returnItemOf(ret3.returnId);
const rev3 = call('purchases:reverseReturn', {
  returnId: ret3.returnId,
  items: [{ returnItemId: retItem3.id, quantity: 36 }],
  reason: 'عكس 36 من المختلط',
  recipientNumber: '01000014798',
  attempt_key: attempt('reversal3')
});
check('انقسام العكس بالقرش: مستعاد+فائض=1347.48 والفائض إنستا',
  Math.round((rev3.restoredDue + rev3.surplusReversed) * 100) ===
    134748 &&
  near(rev3.instapaySurplusReversed, rev3.surplusReversed) &&
  rev3.restoredDue > 0 && rev3.surplusReversed > 0, rev3);
const rev3b = call('purchases:reverseReturn', {
  returnId: ret3.returnId,
  items: [{ returnItemId: retItem3.id, quantity: 4 }],
  reason: 'عكس باقي المختلط',
  recipientNumber: '01000014798',
  attempt_key: attempt('reversal3b')
});
check('عكسا المختلط يجمعان على الأصلي: إزاحة 743 وفائض 754.20',
  near(rev3.restoredDue + rev3b.restoredDue, 743) &&
  near(rev3.surplusReversed + rev3b.surplusReversed, 754.20) &&
  near(supplierDue(supplierMix.id), dueBeforeMix),
  supplierDue(supplierMix.id));

// ---------- دفعة 1: بونص وأساس ----------
// 100+10 بونص ×37.43، مرتجع 10 بونص بخصم صفر، عكسها:
// المخزون 110 والأساس 3743 موزعًا عليها.
const med4 = addMed({ name: 'Bon147', barcode: '1470004', selling_price: 50 });
const pur4 = purchase(med4, {
  quantity: 100, bonusQuantity: 10, cost: 37.43, price: 50,
  batch: 'BN147' });
const purItem4 = one(
  'SELECT id FROM purchase_items WHERE purchase_id = ?', pur4.purchaseId);
const ret4 = call('purchases:return', {
  purchaseId: pur4.purchaseId,
  items: [{ purchaseItemId: purItem4.id, quantity: 10 }],
  supplierDeduction: 0,
  reason: 'رجوع البونص',
  attempt_key: attempt('return4')
});
check('مرتجع بونص: مخزون 100', stockBoxes(med4) === 100);
call('purchases:reverseReturn', {
  returnId: ret4.returnId,
  items: [{ returnItemId: returnItemOf(ret4.returnId).id, quantity: 10 }],
  reason: 'البونص رجع بالغلط',
  attempt_key: attempt('reversal4')
});
const batch4 = batchOf(pur4.purchaseId);
check('عكس البونص: مخزون 110 وأساس المجمع 374300 قرش',
  stockBoxes(med4) === 110 &&
  batch4.cost_pool_cents === 374300 &&
  batch4.received_quantity === 110, batch4);
// بيع 10 بعد العكس تكلفته المخففة 340.27 تقريبًا لا 374.30
const sale4 = sale(med4, 10, { payload: { paidCash: 500 } });
check('بيع 10 بعد عكس البونص بتكلفة مخففة 340.27',
  near(saleItemOf(sale4.saleId || sale4.id).unit_cost * 10, 340.27),
  saleItemOf(sale4.saleId || sale4.id));

// ---------- دفعة 1: تسوية بلا متبقٍّ ----------
// شراء 10×10 مدفوع، بيع الكل، مرتجع لا يمكن (لا مخزون) —
// بدلًا: شراء 10×10 آجل مرتجع الكل بخصم 80 (أقل من
// الأساس 100) فخسارة تسوية -20، عكس الكل يرجع الأساس
// 100 وربح/خسارة العكس +20 والمستحق 100.
const med5 = addMed({ name: 'Pnl147', barcode: '1470005', selling_price: 20 });
const pur5 = purchase(med5, {
  quantity: 10, cost: 10, price: 20, batch: 'PN147' });
const dueBeforePnl = supplierDue(supplier.id);
const ret5 = call('purchases:return', {
  purchaseId: pur5.purchaseId,
  items: [{ purchaseItemId: one(
    'SELECT id FROM purchase_items WHERE purchase_id = ?',
    pur5.purchaseId).id, quantity: 10 }],
  supplierDeduction: 80,
  reason: 'مرتجع بخصم أقل',
  attempt_key: attempt('return5')
});
check('مرتجع الكل بخصم 80: مخزون 0 ومستحق نقص 80',
  stockBoxes(med5) === 0 &&
  near(supplierDue(supplier.id), dueBeforePnl - 80),
  supplierDue(supplier.id));
const rev5 = call('purchases:reverseReturn', {
  returnId: ret5.returnId,
  items: [{ returnItemId: returnItemOf(ret5.returnId).id, quantity: 10 }],
  reason: 'المرتجع كان غلط',
  attempt_key: attempt('reversal5')
});
const batch5 = batchOf(pur5.purchaseId);
check('عكس الكل: مخزون 10 وأساس 10000 قرش وتسوية عكس +20 ومستحق رجع',
  stockBoxes(med5) === 10 &&
  batch5.cost_pool_cents === 10000 &&
  near(rev5.settlementPnl, 20) &&
  near(supplierDue(supplier.id), dueBeforePnl),
  { batch5, rev5 });

// ---------- دفعة 2: دفعات تاريخية موسومة ----------
// بيع آجل ودفعات أمس، تقفيل أمس، عكس اليوم: الصف باقٍ
// موسومًا بملاحظاته، أمس كما خُتم، اليوم حركة مقابلة
// منسوبة للجامع الأصلي، والكشفان يجمعان على الرصيد.
const med6 = addMed({ name: 'Pay147', barcode: '1470006', selling_price: 50 });
purchase(med6, { quantity: 100, cost: 37.43, price: 50, batch: 'PY147' });
const cust6 = call('customers:add', {
  name: 'عميل 147', phone: '01000014701' }).id;
sale(med6, 40, { payload: {
  paidCash: 0, paidDeferred: 2000, customerId: cust6 } });
asCashier();
const custPay6 = call('customers:recordPayment', {
  customerId: cust6, amount: 500, paymentMethod: 'card',
  notes: 'تحصيل أمس 147',
  attempt_key: attempt('custpay6') });
asOwner();
const suppPay6 = call('suppliers:pay', {
  supplierId: supplier.id, amount: 1000, paymentMethod: 'instapay',
  recipientNumber: '01000014799', notes: 'سداد أمس 147',
  attempt_key: attempt('supppay6') });
const yesterday = new Date(Date.now() - 24 * 3600 * 1000);
const yDate = yesterday.toISOString().slice(0, 10);
const yStamp = yDate + ' 10:00:00';
db.prepare('UPDATE customer_payments SET created_at = ? WHERE id = ?')
  .run(yStamp, custPay6.id);
db.prepare('UPDATE supplier_payments SET created_at = ? WHERE id = ?')
  .run(yStamp, suppPay6.id);
const yFrom = yDate + 'T00:00:00.000Z';
const yTo = new Date(
  Date.parse(yFrom) + 24 * 3600 * 1000).toISOString();
const summaryYesterday = () => call('reports:shiftSummary',
  { from: yFrom, to: yTo, userId: cashierId });
const todayStart = new Date();
todayStart.setHours(0, 0, 0, 0);
const summaryTodayCashier = () => call('reports:shiftSummary',
  { from: todayStart.toISOString(), userId: cashierId });
const closing6 = call('reports:closeShift',
  { counted: Math.max(0, drawer()), from: yFrom, to: yTo,
    // حارس حركات ما بعد الفترة: المعدود هنا عدّ نهاية
    // فترة أمس في سيناريو الاختبار، فيُؤكَّد صراحة.
    countedAtPeriodEnd: true });
let ys6 = summaryYesterday();
check('أمس قبل العكس: تحصيل فيزا الكاشير 500',
  near(ys6.customer_payments_card_total, 500), ys6);
asCashier();
expectThrow('تاريخية عميل بغير المالك ولو معه manage مرفوضة', () =>
  call('customers:deletePayment', {
    paymentId: custPay6.id, reason: 'محاولة كاشير'
  }), 'المالك');
asOwner();
const delKey6 = attempt('custdel6');
const del6 = call('customers:deletePayment', {
  paymentId: custPay6.id, reason: 'تحصيل مكرر 147',
  attempt_key: delKey6 });
const custRow6 = one(
  'SELECT * FROM customer_payments WHERE id = ?', custPay6.id);
check('صف العميل التاريخي باقٍ موسومًا بملاحظاته وسببه',
  del6.historical === true && custRow6 &&
  custRow6.reversed_at && custRow6.notes === 'تحصيل أمس 147' &&
  custRow6.reversal_reason === 'تحصيل مكرر 147' &&
  custRow6.reversed_by === ownerId, custRow6);
const del6Again = call('customers:deletePayment', {
  paymentId: custPay6.id, reason: 'تحصيل مكرر 147',
  attempt_key: delKey6 });
check('محاولة مزدوجة حذف تاريخي: بلا سطر تصحيح ثانٍ',
  del6Again.historical === true &&
  one('SELECT COUNT(*) AS c FROM payment_corrections ' +
    'WHERE payment_id = ? AND kind = ?',
    custPay6.id, 'delete').c === 1, del6Again);
expectThrow('حذف المعكوسة ثانية بمفتاح جديد مرفوض', () =>
  call('customers:deletePayment', {
    paymentId: custPay6.id, reason: 'مرة تانية',
    attempt_key: attempt('custdel6b')
  }), 'معكوسة أصلًا');
expectThrow('نقل المعكوسة مرفوض', () =>
  call('customers:transferPayment', {
    paymentId: custPay6.id, toCustomerId: cust6,
    reason: 'نقل معكوسة'
  }), 'معكوسة أصلًا');
ys6 = summaryYesterday();
check('أمس بعد العكس: تحصيل الفيزا كما خُتم 500',
  near(ys6.customer_payments_card_total, 500), ys6);
const ts6 = summaryTodayCashier();
check('اليوم: عكس فيزا -500 منسوب للكاشير الجامع الأصلي',
  near(ts6.customer_payments_card_total, -500) &&
  near(ts6.card_total, -500), ts6);
const custStmt6 = call('customers:getStatement',
  { customerId: cust6 });
const custOrig6 = custStmt6.entries.find(
  e => e.type === 'payment' && e.id === custPay6.id);
const custCorr6 = custStmt6.entries.find(
  e => e.type === 'correction' && e.payment_id === custPay6.id);
check('كشف العميل: أصلية موسومة -500 وعكس +500 والرصيد 2000',
  custOrig6 && custOrig6.reversed &&
  custCorr6 && custCorr6.historical_reversal &&
  near(custStmt6.balance, 2000) &&
  near(custStmt6.totals.total_paid, 0), custStmt6.totals);

const revSuppKey6 = attempt('supprev6');
const revSupp6 = call('suppliers:reversePayment', {
  paymentId: suppPay6.id, reason: 'سداد مكرر 147',
  attempt_key: revSuppKey6 });
const suppRow6 = one(
  'SELECT * FROM supplier_payments WHERE id = ?', suppPay6.id);
check('صف المورد التاريخي باقٍ موسومًا بملاحظاته',
  revSupp6.historical === true && suppRow6 &&
  suppRow6.reversed_at && suppRow6.notes.includes('سداد أمس 147'),
  suppRow6);
call('suppliers:reversePayment', {
  paymentId: suppPay6.id, reason: 'سداد مكرر 147',
  attempt_key: revSuppKey6 });
check('محاولة مزدوجة عكس مورد: بلا سطر تصحيح ثانٍ',
  one('SELECT COUNT(*) AS c FROM payment_corrections ' +
    'WHERE payment_id = ? AND kind = ?',
    suppPay6.id, 'reverse').c === 1);
const suppStmt6 = call('suppliers:getStatement',
  { supplierId: supplier.id });
const suppOrig6 = suppStmt6.entries.find(
  e => e.type === 'payment' && e.id === suppPay6.id);
const suppCorr6 = suppStmt6.entries.find(
  e => e.type === 'correction' && e.payment_id === suppPay6.id);
check('كشف المورد: أصلية موسومة وعكس تاريخي وإجمالي دفعات صافٍ',
  suppOrig6 && suppOrig6.reversed &&
  suppCorr6 && suppCorr6.historical_reversal &&
  near(suppStmt6.balance_due, supplierDue(supplier.id)),
  suppStmt6.balance_due);

// كاش تاريخي: حركة خزينة اليوم منسوبة للجامع وبمصحح المالك
asCashier();
const custCash6 = call('customers:recordPayment', {
  customerId: cust6, amount: 200, paymentMethod: 'cash',
  notes: 'كاش أمس 147',
  attempt_key: attempt('custcash6') });
asOwner();
db.prepare('UPDATE customer_payments SET created_at = ? WHERE id = ?')
  .run(yStamp, custCash6.id);
const drawerBeforeCashRev = drawer();
call('customers:deletePayment', {
  paymentId: custCash6.id, reason: 'كاش مكرر 147',
  attempt_key: attempt('custcashdel6') });
const cashRevRow = one(
  "SELECT * FROM cashbox_transactions WHERE source = " +
  "'customer_payment' AND direction = 'out' " +
  'ORDER BY id DESC LIMIT 1');
check('كاش تاريخي: درج اليوم -200 منسوب للكاشير ومصححه المالك والصف باقٍ',
  near(drawer() - drawerBeforeCashRev, -200) &&
  cashRevRow.created_by === cashierId &&
  cashRevRow.corrected_by === ownerId &&
  one('SELECT reversed_at FROM customer_payments WHERE id = ?',
    custCash6.id).reversed_at, cashRevRow);

// داخل الوردية المفتوحة: الحذف الحالي يمحو الصف
const openPay6 = call('customers:recordPayment', {
  customerId: cust6, amount: 100, paymentMethod: 'wallet',
  attempt_key: attempt('openpay6') });
const openDel6 = call('customers:deletePayment', {
  paymentId: openPay6.id, reason: 'غلط لحظي 147',
  attempt_key: attempt('opendel6') });
check('داخل الوردية المفتوحة: الصف اتمحى كما كان',
  openDel6.historical === false &&
  !one('SELECT id FROM customer_payments WHERE id = ?',
    openPay6.id), openDel6);

// ---------- حراس الساعة والترخيص ----------
setClockFloor(Date.now() + 24 * 3600 * 1000);
expectThrow('ساعة متراجعة تمنع عكس مرتجع جديد', () =>
  call('purchases:reverseReturn', {
    returnId: ret4.returnId,
    items: [{ returnItemId: returnItemOf(ret4.returnId).id,
      quantity: 1 }],
    reason: 'ساعة',
    attempt_key: attempt('clockrev')
  }), 'ساعة الجهاز متراجعة');
expectThrow('ساعة متراجعة تمنع تصحيح معدود', () =>
  call('reports:correctShiftCounted', {
    closingId: closing6.id, counted: 1, reason: 'ساعة',
    attempt_key: attempt('clockcounted')
  }), 'ساعة الجهاز متراجعة');
setClockFloor(Date.now() - 1000);
__exports.setReadOnly(true);
expectThrow('ترخيص منتهي يمنع عكس دفعة مورد', () =>
  call('suppliers:reversePayment', {
    paymentId: suppPay6.id, reason: 'ترخيص',
    attempt_key: attempt('licrev')
  }), 'انتهت مدة الترخيص');
__exports.setReadOnly(false);

// ---------- دفعة 4: تصحيح معدود آخر تقفيل ----------
// درج متوقع 4900 بمبيعات كاش، معدود اتكتب 490 ففرق
// -4410، تصحيحه 4900 يصفّر الفرق ويرسي الوردية الجاية.
const med7 = addMed({ name: 'Cnt147', barcode: '1470007', selling_price: 100 });
purchase(med7, {
  quantity: 100, cost: 10, price: 100, batch: 'CT147',
  paidNow: 1000 });
sale(med7, 49, { payload: { paidCash: 4900 } });
// ضبط عهدة الدرج على مثال التقرير حرفيًا: درج 4900
const chainBefore7 = call('reports:shiftSummary', {});
const floatDiff7 = Math.round(
  (4900 - chainBefore7.expected_drawer_total) * 100) / 100;
if (floatDiff7 !== 0) {
  call('treasury:addManual', {
    direction: floatDiff7 > 0 ? 'in' : 'out',
    amount: Math.abs(floatDiff7),
    notes: 'ضبط عهدة درج لاختبار المعدود 147',
    attempt_key: attempt('float7')
  });
}
const expectedDrawer = 4900;
check('درج قبل التقفيل 4900 كما مثال التقرير',
  near(call('reports:shiftSummary', {})
    .expected_drawer_total, 4900));
const closeFrom7 = new Date(Date.now() - 3600 * 1000).toISOString();
const closing7 = call('reports:closeShift', {
  counted: 490,
  from: closeFrom7
});
check('تقفيل بمعدود ناقص 4410: فرق -4410',
  near(closing7.variance, -4410), closing7);
asCashier();
expectThrow('تصحيح معدود بغير المالك مرفوض', () =>
  call('reports:correctShiftCounted', {
    closingId: closing7.id, counted: expectedDrawer,
    reason: 'صفر ناقص'
  }), 'المالك');
asOwner();
expectThrow('تصحيح معدود بلا سبب مرفوض', () =>
  call('reports:correctShiftCounted', {
    closingId: closing7.id, counted: expectedDrawer
  }), 'سبب');
expectThrow('تصحيح معدود بثلاث خانات مرفوض', () =>
  call('reports:correctShiftCounted', {
    closingId: closing7.id, counted: expectedDrawer + 0.001,
    reason: 'كسور'
  }), 'خانتين');
const countedKey7 = attempt('counted7');
const corrected7 = call('reports:correctShiftCounted', {
  closingId: closing7.id, counted: expectedDrawer,
  reason: 'اتكتب 490 بدل المعدود الصحيح',
  attempt_key: countedKey7
});
check('تصحيح المعدود: فرق -4410 ← 0',
  near(corrected7.variance_before, -4410) &&
  near(corrected7.variance, 0) &&
  near(corrected7.counted, expectedDrawer), corrected7);
const corrected7Again = call('reports:correctShiftCounted', {
  closingId: closing7.id, counted: expectedDrawer,
  reason: 'اتكتب 490 بدل المعدود الصحيح',
  attempt_key: countedKey7
});
check('محاولة مزدوجة تصحيح معدود: بلا تدقيق ثانٍ',
  corrected7Again.id === closing7.id &&
  one('SELECT COUNT(*) AS c FROM audit_log WHERE action = ?',
    'shift_counted_correction').c === 1, corrected7Again);
const closings7 = call('reports:getShiftClosings',
  { limit: 5, includeTotals: true });
const closingRow7 = closings7.closings.find(
  c => c.id === closing7.id);
check('سجل التقفيلات موسوم بالقديم والسبب وآخر تقفيل معروف',
  closingRow7.counted_corrected_at &&
  near(closingRow7.counted_before_correction_cents / 100, 490) &&
  closingRow7.counted_correction_reason
    .includes('490') &&
  closings7.latest_closing_id === closing7.id, closingRow7);
check('تدقيق تصحيح المعدود بالقديم والجديد والسبب',
  auditLatest('shift_counted_correction').details
    .includes('اتكتب 490'));
// مرساة الوردية الجاية هي المعدود المصحح
const summaryAfter7 = call('reports:shiftSummary', {});
check('ملخص بعد التصحيح: أول الفترة/الدرج على المرساة المصححة',
  near(summaryAfter7.expected_drawer_total, expectedDrawer) ||
  near(summaryAfter7.opening_counted, expectedDrawer),
  summaryAfter7);
// تقفيل لاحق يمنع تصحيح السابق صراحة
const closing7b = call('reports:closeShift', {
  counted: expectedDrawer,
  from: closing7.to
});
expectThrow('تصحيح بعد تقفيل لاحق مرفوض صراحة', () =>
  call('reports:correctShiftCounted', {
    closingId: closing7.id, counted: expectedDrawer - 100,
    reason: 'متأخر',
    attempt_key: attempt('countedlate')
  }), 'تقفيلًا لاحقًا');
// تسوية لاحقة تمنع تصحيح آخر تقفيل صراحة
call('reports:ownerSettlement', {
  attempt_key: attempt('settlement7') });
expectThrow('تصحيح بعد تسوية لاحقة مرفوض صراحة', () =>
  call('reports:correctShiftCounted', {
    closingId: closing7b.id, counted: expectedDrawer - 100,
    reason: 'بعد تسوية',
    attempt_key: attempt('countedsettled')
  }), 'تسوية مالك لاحقة');

// انحدار منطقة زمنية (كريم): دفعة في أول فترة تقفيل
// قصيرة نفس اليوم تاريخية ولو فرق المنطقة ساعتين —
// created_at نص UTC وقراءته محليًا كانت تخرجها من
// فترتها فيحذفها غير المالك صفًا بعد توقيع التقفيل.
const tzPay = call('customers:recordPayment', {
  customerId: cust6, amount: 100, paymentMethod: 'card',
  notes: 'فيزا أول الفترة', attempt_key: attempt('tzpay') });
db.prepare("UPDATE customer_payments SET created_at = " +
  "datetime('now', '-100 minutes') WHERE id = ?").run(tzPay.id);
// تقفيل الفترة القائم يُزرع صفًا: كتابته الآن بالمعالج
// تقفيل منسي داخل تقفيل أحدث ابتلع فترته، مرفوض بقرار
// أحمد رقم 5 — والمقصود هنا أثر تقفيل قائم على الحذف.
db.prepare(
  'INSERT INTO shift_closings (user_id, username, ' +
  'display_name, period_from, period_to, expected_cents, ' +
  'counted_cents, variance_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
).run(ownerId, owner.username, owner.display_name,
  new Date(Date.now() - 120 * 60 * 1000).toISOString(),
  new Date(Date.now() - 90 * 60 * 1000).toISOString(),
  Math.round(drawer() * 100), Math.round(drawer() * 100), 0);
asCashier();
expectThrow('نفس اليوم أول فترة مقفولة: غير المالك مرفوض بأي منطقة', () =>
  call('customers:deletePayment', {
    paymentId: tzPay.id, reason: 'محاولة كاشير',
    attempt_key: attempt('tzdelcashier') }), 'المالك');
asOwner();
const tzDel = call('customers:deletePayment', {
  paymentId: tzPay.id, reason: 'فيزا مكررة أول الفترة',
  attempt_key: attempt('tzdel') });
check('نفس اليوم أول فترة مقفولة: تاريخية والصف باقٍ موسومًا',
  tzDel.historical === true &&
  !!one('SELECT reversed_at FROM customer_payments WHERE id = ?',
    tzPay.id).reversed_at);

// مخطط القاعدة 5 وبصمة/واجهة موجودة
check('مخطط القاعدة user_version = 5',
  db.pragma('user_version', { simple: true }) === 5);
const html147 = fs.readFileSync(
  path.join(root, 'index.html'), 'utf8');
const preload147 = fs.readFileSync(
  path.join(root, 'preload.js'), 'utf8');
check('واجهة: أزرار عكس مرتجع وتصحيح معدود ووسم معكوسة',
  html147.includes('عكس جزء من المرتجع ده') &&
  html147.includes('تصحيح المعدود') &&
  html147.includes('دفعة معكوسة موسومة') &&
  html147.includes('ورقة مصححة المعدود'));
check('preload: قنوات العكس والتصحيح مربوطة',
  preload147.includes('purchases:reverseReturn') &&
  preload147.includes('reports:correctShiftCounted'));

console.log('phase147: ' + passed + '/' + (passed + failed));
process.exit(failed === 0 ? 0 : 1);
