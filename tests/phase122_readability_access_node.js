'use strict';
// المرحلة 122: قراءة الأرقام والوصول (دفعات 1-3) —
// فواصل آلاف، تأكيدات حذف/عكس مسمّاة بمبلغ 500،
// شراء 125,000.75، رسائل عربية بدل الخام الإنجليزي.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}

// ===== دوال الواجهة مستخرجة من index.html نفسه =====
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
function extract(startMarker, endMarker) {
  const a = HTML.indexOf(startMarker);
  const b = HTML.indexOf(endMarker, a);
  if (a < 0 || b < 0) throw new Error('extract ' + startMarker);
  return HTML.slice(a, b);
}
const uiCode =
  extract('function formatLocalDateTime(value) {',
    '// تاريخ اليوم بالتوقيت المحلي') +
  extract('function friendlyErrorMessage(error) {',
    '// منسّق مبالغ التشغيل') +
  extract('function formatMoney(value) {',
    '// ارتفاع الهيدر اللاصق') +
  extract('const CUSTOMER_PAYMENT_METHOD_LABELS = {',
    'async function showCustomerStatement') +
  extract('const SUPPLIER_PAYMENT_METHOD_LABELS = {', '};') + '};\n' +
  '({ formatMoney, friendlyErrorMessage, ' +
  'customerPaymentDeleteConfirmText, ' +
  'supplierPaymentReverseConfirmText, formatLocalDateTime });';
const ui = eval(uiCode);

check('format 125000.75 with separators',
  ui.formatMoney(125000.75) === '125,000.75', ui.formatMoney(125000.75));
check('format 500', ui.formatMoney(500) === '500.00');
check('format 1000000.5', ui.formatMoney(1000000.5) === '1,000,000.50');
check('format -0.001 is 0.00 not -0.00',
  ui.formatMoney(-0.001) === '0.00', ui.formatMoney(-0.001));
check('format negative keeps sign',
  ui.formatMoney(-1250.5) === '-1,250.50', ui.formatMoney(-1250.5));
check('format NaN/undefined is 0.00',
  ui.formatMoney(undefined) === '0.00' &&
  ui.formatMoney('x') === '0.00');

const entry500 = {
  amount: 500, payment_method: 'cash',
  created_at: '2026-12-24 01:00:00'
};
const custA = ui.customerPaymentDeleteConfirmText(entry500, 'عميل أول');
const custB = ui.customerPaymentDeleteConfirmText(entry500, 'عميل ثانٍ');
check('customer delete confirm names amount/name/method/date',
  custA.includes('500.00') && custA.includes('عميل أول') &&
  custA.includes('كاش') && custA.includes('2026-12-24'), custA);
check('two 500 customer payments distinguishable',
  custA !== custB && custB.includes('عميل ثانٍ'));
const supA = ui.supplierPaymentReverseConfirmText(entry500, 'مورد أول');
const supB = ui.supplierPaymentReverseConfirmText(
  { ...entry500, payment_method: 'card' }, 'مورد ثانٍ');
check('supplier reverse confirm names amount/name/method/date',
  supA.includes('500.00') && supA.includes('مورد أول') &&
  supA.includes('2026-12-24'), supA);
check('two 500 supplier payments distinguishable',
  supA !== supB && supB.includes('مورد ثانٍ'));

check('english raw error becomes Arabic',
  /[؀-ۿ]/.test(ui.friendlyErrorMessage(
    new Error('SQLITE_BUSY: database is locked'))) &&
  !ui.friendlyErrorMessage(
    new Error('SQLITE_BUSY: database is locked')).includes('SQLITE'));
check('unknown english error becomes Arabic',
  ui.friendlyErrorMessage(new Error('boom xyz')) ===
  'حدث خطأ غير متوقع؛ راجع السجل أولًا قبل أي إعادة ' +
  'حتى لا تتسجل العملية مرتين، وإن تكرر كلّم المالك أو الدعم');
check('arabic server message passes through',
  ui.friendlyErrorMessage(new Error('المبلغ أكبر من الدين')) ===
  'المبلغ أكبر من الدين');

// ===== خادم حقيقي: حذف/عكس 500 وأثر دين ودرج =====
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase122-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || tempDir,
    getVersion: () => '2.19.30-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: {
    handle: (c, fn) => { handlers[c] = fn; }, on: () => {}
  },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false;
    this.restore = () => {}; this.focus = () => {};
    this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: {
    buildFromTemplate: (t) => t, setApplicationMenu: () => {}
  }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
require(path.join(REPO, 'index.js'));
whenReadyCallback();
const Database = require('better-sqlite3');
const db = new Database(path.join(
  appData, 'pharmacysystem-training', 'pharmacy.db'));
db.pragma('journal_mode = WAL');
async function call(channel, ...args) {
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return { success: false, message: String(error.message || error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
const cashboxNet = () => one(
  "SELECT COALESCE(SUM(CASE WHEN direction='in' " +
  'THEN amount ELSE -amount END), 0) AS net ' +
  'FROM cashbox_transactions').net;
const balanceOf = (customerId) => one(
  'SELECT COALESCE((SELECT SUM(deferred_amount) FROM sales ' +
  'WHERE customer_id=?),0) - COALESCE((SELECT SUM(amount) ' +
  'FROM customer_payments WHERE customer_id=?),0) AS b',
  customerId, customerId).b;
let seq = 0;
const key = (name) => 'p122-' + name + '-' + (++seq);

async function main() {
  db.exec('DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;');
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  // حارس الدرج السالب: الشراء الكاش يحتاج رصيدًا افتتاحيًا
  // مسجلًا أولًا كما في صيدلية حقيقية، لا درجًا سالبًا.
  const opening = await call('treasury:addManual', {
    direction: 'in', amount: 200000,
    notes: 'رصيد افتتاحي 122', attempt_key: key('opening')
  });
  check('opening drawer seeded', opening.success !== false,
    JSON.stringify(opening));

  const supplier = await call('suppliers:add', {
    name: 'مورد القراءة 122', phone: '0100122',
    attempt_key: key('sup')
  });
  check('supplier', !!supplier.id, JSON.stringify(supplier));
  const med = await call('medicines:add', {
    name: 'دواء القراءة 122', barcode: 'P122-001',
    selling_price: 500, min_stock: 0, attempt_key: key('med')
  });
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med.id, quantity: 10, batchNumber: 'LOT-122',
      expiryDate: '2028-06-01', purchasePrice: 300,
      sellingPrice: 500
    }],
    notes: '', invoiceNumber: 'P122-1', paidNow: 3000,
    paymentMethod: 'cash', attempt_key: key('buy')
  });
  check('purchase 3000', purchase.success === true,
    JSON.stringify(purchase));
  db.exec('DELETE FROM cashbox_transactions');

  // عميلان، آجل 500 لكل، دفعة كاش 500 لكل
  const custs = [];
  for (const name of ['عميل أول 122', 'عميل ثانٍ 122']) {
    const cust = await call('customers:add',
      { name, phone: '0100122' + (++seq) });
    const sale = await call('sales:complete', {
      items: [{ id: med.id, quantity: 1, unit: 'box' }],
      paidCash: 0, paidDeferred: 500, customerId: cust.id,
      attempt_key: key('sale')
    });
    check('deferred sale 500 ' + name, !!sale.saleId,
      JSON.stringify(sale));
    const payment = await call('customers:recordPayment', {
      customerId: cust.id, amount: 500, paymentMethod: 'cash',
      attempt_key: key('pay')
    });
    check('payment 500 ' + name, payment.success === true,
      JSON.stringify(payment));
    custs.push({ cust, payment });
  }
  eq('both balances zero', balanceOf(custs[0].cust.id) +
    balanceOf(custs[1].cust.id), 0);
  eq('drawer +1000 two cash payments', cashboxNet(), 1000);

  // حذف دفعة الأول وحده (التأكيد سمّاه): دينه يرجع 500
  // والدرج ينقص 500، والثاني لا يمس.
  const del = await call('customers:deletePayment', {
    paymentId: custs[0].payment.id, reason: 'حذف دفعة غلط 122'
  });
  check('delete first 500 payment', del.success !== false,
    JSON.stringify(del));
  eq('first balance back to 500', balanceOf(custs[0].cust.id), 500);
  eq('second balance still zero', balanceOf(custs[1].cust.id), 0);
  eq('drawer 500 after delete', cashboxNet(), 500);

  // شراء 125,000.75: مدفوع 100,000 وباقي 25,000.75
  const med2 = await call('medicines:add', {
    name: 'دواء كبير 122', barcode: 'P122-002',
    selling_price: 6000, min_stock: 0, attempt_key: key('med2')
  });
  const opening2 = await call('treasury:addManual', {
    direction: 'in', amount: 200000,
    notes: 'رصيد افتتاحي قبل الشراء الكبير 122',
    attempt_key: key('opening2')
  });
  check('drawer reseeded for big purchase',
    opening2.success !== false, JSON.stringify(opening2));
  const big = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med2.id, quantity: 25, batchNumber: 'LOT-122B',
      expiryDate: '2028-06-01', purchasePrice: 5000.03,
      sellingPrice: 6000
    }],
    notes: '', invoiceNumber: 'P122-BIG', paidNow: 100000,
    paymentMethod: 'cash', attempt_key: key('big')
  });
  check('big purchase succeeds', big.success === true,
    JSON.stringify(big));
  eq('big total 125000.75', big.total, 125000.75);
  eq('big due 25000.75', big.due, 25000.75);
  check('big total formatted 125,000.75',
    ui.formatMoney(big.total) === '125,000.75');
  check('big due formatted 25,000.75',
    ui.formatMoney(big.due) === '25,000.75');

  // دفعة مورد 500 كاش ثم عكسها: المستحق والدرج يرجعان
  const dueOf = async () => (await call(
    'suppliers:getStatement', { supplierId: supplier.id }))
    .balance_due;
  const dueBefore = await dueOf();
  eq('supplier due before pay', dueBefore, 25000.75);
  const drawerBefore = cashboxNet();
  const supPay = await call('suppliers:pay', {
    supplierId: supplier.id, amount: 500, paymentMethod: 'cash',
    notes: 'دفعة 122', attempt_key: key('suppay')
  });
  check('supplier payment 500', supPay.success !== false,
    JSON.stringify(supPay));
  eq('supplier due after pay', await dueOf(), 24500.75);
  eq('drawer -500 supplier cash', cashboxNet(), drawerBefore - 500);
  const paymentRow = one(
    'SELECT id FROM supplier_payments WHERE supplier_id=? ' +
    'ORDER BY id DESC LIMIT 1', supplier.id);
  const reversed = await call('suppliers:reversePayment', {
    paymentId: paymentRow.id, reason: 'عكس دفعة غلط 122'
  });
  check('reverse supplier 500', reversed.success !== false,
    JSON.stringify(reversed));
  eq('supplier due restored', await dueOf(), 25000.75);
  eq('drawer restored', cashboxNet(), drawerBefore);

  console.log('phase122 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main().catch((error) => {
  console.log('FAIL: exception :: ' + (error && error.stack || error));
  process.exit(1);
});
