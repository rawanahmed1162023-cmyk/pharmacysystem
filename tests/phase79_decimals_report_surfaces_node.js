'use strict';

// المرحلة 79 (2.19.10): جزآ المحاسبين 4 و6 فقط.
// 4: رفض أكثر من خانتين عشريتين بلا تقريب صامت في سعر
// الشراء والمدفوع الآن ودفعة المورد وكل مدخل مالي بنفس
// الجذر (مصروف/حركة يدوية/دفعة عميل/معدود تقفيل/سعر شراء
// مستورد). مثال المحاسب 200×10.005 (شاشة 2001 ومخزن 2002)
// وأرقام مستقلة: 37×4.57=169.09، مدفوع 100 ومستحق 69.09.
// 6: مصروفات الشهر بالتوقيت المحلي (77 أول الشهر محليًا +
// 100 + 55 آخره = 232؛ 44 شهر سابق و33 شهر تالٍ خارجان)،
// وسطر بلا تكلفة يعرض الصافي المطروح: بيع 12×85=1020
// بخصم 255 ومرتجع 3 بمبلغ 191.25 فالصافي 573.75 لا الخام.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const REPO = path.resolve(__dirname, '..');
let checks = 0;
let failures = 0;
function check(name, condition, detail) {
  checks += 1;
  if (!condition) {
    failures += 1;
    console.log('FAIL: ' + name +
      (detail !== undefined ? ' :: ' + detail : ''));
  }
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}

// --- دالة الواجهة المستخرجة حرفيًا ---
const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
function extractFunction(name) {
  const start = html.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('missing ' + name);
  let depth = 0;
  let seen = false;
  for (let i = start; i < html.length; i++) {
    if (html[i] === '{') { depth++; seen = true; }
    if (html[i] === '}') {
      depth--;
      if (seen && depth === 0) return html.slice(start, i + 1);
    }
  }
  throw new Error('unbalanced ' + name);
}
const uiSandbox = { console };
vm.createContext(uiSandbox);
vm.runInContext(
  extractFunction('hasMoreThanTwoDecimals'), uiSandbox);
const uiDecimals = uiSandbox.hasMoreThanTwoDecimals;
check('ui 10.005 rejected', uiDecimals(10.005) === true);
check('ui 69.095 rejected', uiDecimals(69.095) === true);
check('ui 2.675 rejected', uiDecimals(2.675) === true);
check('ui 10.01 accepted', uiDecimals(10.01) === false);
check('ui 19.99 accepted', uiDecimals(19.99) === false);
check('ui integer accepted', uiDecimals(100) === false);
check('ui float artifact accepted',
  uiDecimals(0.1 + 0.2) === false);

// --- خادم حقيقي ---
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase79-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(
  path.join(realUserData, 'training-mode.flag'), '1'
);
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (name, value) => { paths[name] = value; },
    getPath: (name) => paths[name] || tempDir,
    getVersion: () => '2.19.10-test',
    whenReady: () => ({
      then: (cb) => { whenReadyCallback = cb; }
    }),
    on: () => {}, quit: () => {}, exit: () => {},
    relaunch: () => {}
  },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {}
  },
  BrowserWindow: function () {
    this.on = () => {};
    this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false;
    this.restore = () => {};
    this.focus = () => {};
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
    buildFromTemplate: (template) => template,
    setApplicationMenu: () => {}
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
  appData, 'pharmacysystem-training', 'pharmacy.db'
));
db.pragma('journal_mode = WAL');

async function call(channel, ...args) {
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return {
      success: false,
      message: String(error && error.message ? error.message : error)
    };
  }
}
function one(sql, ...params) {
  return db.prepare(sql).get(...params);
}
function cashboxNet() {
  return one(
    "SELECT COALESCE(SUM(CASE WHEN direction='in' " +
    'THEN amount ELSE -amount END), 0) AS net ' +
    'FROM cashbox_transactions'
  ).net;
}
function rejectedWithDecimals(name, result) {
  check(name, result && result.success === false &&
    String(result.message || '').includes('خانتين عشريتين'),
    JSON.stringify(result));
}

async function main() {
  db.exec(
    'DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;'
  );
  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false,
    JSON.stringify(login));

  // ===== جزء 4: سعر الشراء والمدفوع الآن ودفعة المورد =====
  const supplier = await call('suppliers:add', {
    name: 'مورد المرحلة 79', phone: '010079',
    attempt_key: 'p79-supplier'
  });
  const med = await call('medicines:add', {
    name: 'دواء المرحلة 79', barcode: 'P79-001',
    selling_price: 30, min_stock: 0, attempt_key: 'p79-med'
  });
  check('medicine add', Number.isInteger(med.id),
    JSON.stringify(med));

  const buyPayload = (quantity, purchasePrice, paidNow, key) => ({
    supplierId: supplier.id,
    items: [{
      medicineId: med.id, quantity, batchNumber: 'LOT-79',
      expiryDate: '2028-06-01', purchasePrice,
      sellingPrice: 30
    }],
    notes: '', invoiceNumber: '', paidNow,
    paymentMethod: 'cash', attempt_key: key
  });
  const stockOf = (id) => one(
    'SELECT COALESCE(SUM(quantity),0) q FROM batches ' +
    'WHERE medicine_id=?', id).q;
  const purchaseCount = () => one(
    'SELECT COUNT(*) c FROM purchases WHERE supplier_id=?',
    supplier.id).c;

  // مثال المحاسب حرفيًا: 200×10.005
  rejectedWithDecimals('purchase price 10.005 rejected',
    await call('purchases:complete',
      buyPayload(200, 10.005, 2001, 'p79-bad-price')));
  eq('no purchase stored', purchaseCount(), 0);
  eq('no stock stored', stockOf(med.id), 0);
  eq('drawer untouched', cashboxNet(), 0);

  rejectedWithDecimals('purchase price 4.567 rejected',
    await call('purchases:complete',
      buyPayload(37, 4.567, 168.98, 'p79-bad-price-2')));
  eq('still no purchase', purchaseCount(), 0);

  // المدفوع الآن بثلاث خانات يرفض الفاتورة كلها،
  // والمفتاح لا يحترق: نفس المفتاح بمبلغ صحيح ينجح.
  rejectedWithDecimals('paidNow 100.005 rejected',
    await call('purchases:complete',
      buyPayload(37, 4.57, 100.005, 'p79-buy')));
  eq('paidNow rejection stores nothing', purchaseCount(), 0);
  eq('paidNow rejection no stock', stockOf(med.id), 0);
  eq('paidNow rejection no drawer', cashboxNet(), 0);

  const purchase = await call('purchases:complete',
    buyPayload(37, 4.57, 100, 'p79-buy'));
  check('valid purchase after correction same key',
    purchase.success === true, JSON.stringify(purchase));
  eq('purchase total 169.09', purchase.total, 169.09);
  eq('purchase due 69.09', purchase.due, 69.09);
  eq('stock 37', stockOf(med.id), 37);
  eq('drawer -100', cashboxNet(), -100);

  rejectedWithDecimals('supplier payment 69.095 rejected',
    await call('suppliers:pay', {
      supplierId: supplier.id, amount: 69.095,
      paymentMethod: 'cash', notes: '',
      attempt_key: 'p79-sup-pay'
    }));
  eq('supplier rejection drawer unchanged', cashboxNet(), -100);
  const supplierPay = await call('suppliers:pay', {
    supplierId: supplier.id, amount: 69.09,
    paymentMethod: 'cash', notes: '',
    attempt_key: 'p79-sup-pay'
  });
  check('supplier payment 69.09 ok',
    supplierPay.success === true, JSON.stringify(supplierPay));
  eq('supplier due zero', supplierPay.balance_due, 0);
  eq('drawer -169.09', cashboxNet(), -169.09);

  // ===== جزء 4: باقي المداخل المالية بنفس الجذر =====
  rejectedWithDecimals('expense 12.345 rejected',
    await call('expenses:add', {
      title: 'مصروف 79', amount: 12.345,
      category: 'تشغيل', notes: '', attempt_key: 'p79-exp'
    }));
  eq('expense rejection drawer unchanged', cashboxNet(), -169.09);
  const expense = await call('expenses:add', {
    title: 'مصروف 79', amount: 12.34,
    category: 'تشغيل', notes: '', attempt_key: 'p79-exp'
  });
  check('expense 12.34 ok', expense.success === true,
    JSON.stringify(expense));
  eq('drawer -181.43', cashboxNet(), -181.43);
  rejectedWithDecimals('expense update 12.345 rejected',
    await call('expenses:update', {
      id: expense.id, title: 'مصروف 79', amount: 12.345,
      category: 'تشغيل', notes: ''
    }));
  eq('expense amount unchanged after rejection',
    one('SELECT amount FROM expenses WHERE id=?',
      expense.id).amount, 12.34);
  const expenseEdit = await call('expenses:update', {
    id: expense.id, title: 'مصروف 79', amount: 20,
    category: 'تشغيل', notes: '', reason: 'سبب اختبار'
  });
  check('expense update 20 ok', expenseEdit.success === true,
    JSON.stringify(expenseEdit));
  eq('drawer -189.09 after 7.66 adjustment',
    cashboxNet(), -189.09);

  rejectedWithDecimals('manual 5.555 rejected',
    await call('treasury:addManual', {
      direction: 'in', amount: 5.555, notes: 'يدوي 79',
      attempt_key: 'p79-manual'
    }));
  const manual = await call('treasury:addManual', {
    direction: 'in', amount: 5.55, notes: 'يدوي 79',
    attempt_key: 'p79-manual'
  });
  check('manual 5.55 ok', manual.success === true,
    JSON.stringify(manual));
  eq('drawer -183.54', cashboxNet(), -183.54);

  const customer = await call('customers:add', {
    name: 'عميل المرحلة 79', phone: '01000000079',
    attempt_key: 'p79-customer'
  });
  const creditSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 2, unit: 'box' }],
    customerId: customer.id, paidDeferred: 60,
    attempt_key: 'p79-credit-sale'
  });
  check('credit sale 60 ok',
    Number.isInteger(creditSale.saleId),
    JSON.stringify(creditSale));
  eq('stock 35', stockOf(med.id), 35);
  rejectedWithDecimals('customer payment 25.555 rejected',
    await call('customers:recordPayment', {
      customerId: customer.id, amount: 25.555,
      paymentMethod: 'cash', notes: '',
      attempt_key: 'p79-cust-pay'
    }));
  const custPay = await call('customers:recordPayment', {
    customerId: customer.id, amount: 25.55,
    paymentMethod: 'cash', notes: '',
    attempt_key: 'p79-cust-pay'
  });
  check('customer payment 25.55 ok',
    custPay.success === true, JSON.stringify(custPay));
  eq('drawer -157.99', cashboxNet(), -157.99);
  eq('customer balance 34.45', one(
    'SELECT (SELECT COALESCE(SUM(deferred_amount),0) ' +
    'FROM sales WHERE customer_id=?) - ' +
    '(SELECT COALESCE(SUM(amount),0) ' +
    'FROM customer_payments WHERE customer_id=?) AS bal',
    customer.id, customer.id).bal, 34.45);

  // سعر شراء مستورد بثلاث خانات: خطأ صف لا تقريب صامت
  const badImport = await call('medicines:import', [{
    name: 'دواء استيراد 79', barcode: 'P79-IMP',
    selling_price: 20, purchase_price: '7.777'
  }]);
  check('import purchase 7.777 row error',
    badImport.inserted === 0 && badImport.errors.length === 1 &&
      badImport.errors[0].reason.includes('خانتين عشريتين'),
    JSON.stringify(badImport));
  const goodImport = await call('medicines:import', [{
    name: 'دواء استيراد 79', barcode: 'P79-IMP',
    selling_price: 20, purchase_price: '7.77'
  }]);
  check('import purchase 7.77 ok',
    goodImport.inserted === 1, JSON.stringify(goodImport));
  eq('imported purchase price stored 7.77', one(
    'SELECT purchase_price FROM medicines WHERE barcode=?',
    'P79-IMP').purchase_price, 7.77);

  // قيم خانتين حقيقية وغبار فاصلة عائمة تُقبل كما هي
  const artifact = await call('expenses:add', {
    title: 'غبار فاصلة 79', amount: 0.1 + 0.2,
    category: 'تشغيل', notes: '', attempt_key: 'p79-artifact'
  });
  check('float artifact expense accepted',
    artifact.success === true, JSON.stringify(artifact));
  eq('artifact stored 0.30', one(
    'SELECT amount FROM expenses WHERE id=?',
    artifact.id).amount, 0.3);
  // حذف أثره من حسابات الشهر لاحقًا بقياس دلتا فقط

  // ===== جزء 6ب: سطر بلا تكلفة يعرض الصافي المطروح =====
  const med2 = await call('medicines:add', {
    name: 'دواء بلا تكلفة 79', barcode: 'P79-002',
    selling_price: 85, min_stock: 0, attempt_key: 'p79-med2'
  });
  const reportBefore = await call('reports:getProfit', 'all');
  const purchase2 = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med2.id, quantity: 12,
      batchNumber: 'LOT-79B', expiryDate: '2028-06-01',
      purchasePrice: 50, sellingPrice: 85
    }],
    notes: '', invoiceNumber: '', paidNow: 600,
    paymentMethod: 'cash', attempt_key: 'p79-buy2'
  });
  check('purchase2 600 ok', purchase2.success === true,
    JSON.stringify(purchase2));
  const sale2 = await call('sales:complete', {
    items: [{ id: med2.id, quantity: 12, unit: 'box' }],
    discount: 255, discountType: 'amount',
    discountValue: 255, paidCash: 765,
    attempt_key: 'p79-sale2'
  });
  check('sale2 net 765 ok',
    Number.isInteger(sale2.saleId) &&
      Math.abs(sale2.total - 765) < 1e-9,
    JSON.stringify(sale2));
  const details2 = await call(
    'sales:getReturnDetails', sale2.saleId);
  const ret2 = await call('sales:return', {
    saleId: sale2.saleId,
    items: [{ saleItemId: details2.items[0].id, quantity: 3 }],
    reason: 'اختبار 79', excessRefundMethod: 'cash',
    attempt_key: 'p79-return2'
  });
  eq('return refund 191.25', ret2.totalRefund, 191.25);

  const reportCosted = await call('reports:getProfit', 'all');
  eq('costed total_sales delta 573.75',
    reportCosted.total_sales - reportBefore.total_sales, 573.75);
  eq('costed total_cost delta 450',
    reportCosted.total_cost - reportBefore.total_cost, 450);
  eq('costed gross delta 123.75',
    reportCosted.gross_profit - reportBefore.gross_profit, 123.75);
  eq('costed uncosted delta 0',
    reportCosted.uncosted_sales - reportBefore.uncosted_sales, 0);

  // بيع قديم بلا تكلفة مسجلة (حالة legacy)
  db.prepare(
    'UPDATE sale_items SET cost_recorded=0 WHERE sale_id=?'
  ).run(sale2.saleId);
  const reportUncosted = await call('reports:getProfit', 'all');
  eq('uncosted line shows net 573.75 not gross 1020',
    reportUncosted.uncosted_sales -
      reportBefore.uncosted_sales, 573.75);
  eq('uncosted gross delta 0',
    reportUncosted.gross_profit - reportBefore.gross_profit, 0);
  eq('uncosted cost delta 0',
    reportUncosted.total_cost - reportBefore.total_cost, 0);
  // هوية الشاشة: صافي مبيعات − بلا تكلفة − تكلفة = الربح
  check('report identity screen=stored',
    Math.abs(
      (reportUncosted.total_sales -
        reportUncosted.uncosted_sales -
        reportUncosted.total_cost) -
        reportUncosted.gross_profit) < 0.005,
    JSON.stringify(reportUncosted));
  check('uncosted displayed format 573.75 delta',
    (reportUncosted.uncosted_sales -
      reportBefore.uncosted_sales).toFixed(2) === '573.75');

  // ===== جزء 6أ: مصروفات الشهر بالتوقيت المحلي =====
  const summaryBefore = await call('expenses:getSummary');
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const utcStamp = (localDate) =>
    localDate.toISOString().slice(0, 19).replace('T', ' ');
  const monthCases = [
    // أول الشهر محليًا 00:30: UTC في الشهر السابق
    [77, new Date(y, m, 1, 0, 30)],
    [100, new Date(y, m, 15, 12, 0)],
    // آخر الشهر محليًا 23:30
    [55, new Date(y, m + 1, 0, 23, 30)],
    // آخر الشهر السابق محليًا: خارج الشهر الحالي
    [44, new Date(y, m, 0, 23, 30)],
    // أول الشهر التالي محليًا 00:30: UTC في الشهر الحالي
    [33, new Date(y, m + 1, 1, 0, 30)]
  ];
  for (const [amount, localDate] of monthCases) {
    const added = await call('expenses:add', {
      title: 'مصروف شهر 79 بمبلغ ' + amount, amount,
      category: 'تشغيل', notes: '',
      attempt_key: 'p79-month-' + amount
    });
    check('month expense ' + amount + ' added',
      added.success === true, JSON.stringify(added));
    db.prepare('UPDATE expenses SET created_at=? WHERE id=?')
      .run(utcStamp(localDate), added.id);
    // ملخص الشهر من الحركات بأساس الربح (دفعة المصروفات 2):
    // تاريخ الحركة هو تاريخ المصروف نفسه في هذا السيناريو.
    db.prepare(
      'UPDATE expense_movements SET created_at=? WHERE expense_id=?')
      .run(utcStamp(localDate), added.id);
  }
  const summaryAfter = await call('expenses:getSummary');
  eq('month total delta 232 local (77+100+55)',
    summaryAfter.monthTotal - summaryBefore.monthTotal, 232);
  eq('all-time total delta 309',
    summaryAfter.total - summaryBefore.total, 309);
  eq('count delta 5',
    summaryAfter.count - summaryBefore.count, 5);

  // ===== جزء 4: معدود تقفيل الوردية =====
  const closingsBefore = one(
    'SELECT COUNT(*) c FROM shift_closings').c;
  rejectedWithDecimals('counted 100.005 rejected',
    await call('reports:closeShift', { counted: 100.005 }));
  eq('no closing stored on rejection',
    one('SELECT COUNT(*) c FROM shift_closings').c,
    closingsBefore);
  const closing = await call('reports:closeShift', {
    counted: 123.45,
    from: new Date(Date.now() - 3600000).toISOString(),
    to: new Date(Date.now() + 60000).toISOString()
  });
  check('counted 123.45 accepted as typed',
    closing && Math.abs(Number(closing.counted) - 123.45) < 1e-9,
    JSON.stringify(closing));

  console.log(
    'phase79-node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.log('FAIL: main :: ' + (error && error.stack || error));
  process.exit(1);
});
