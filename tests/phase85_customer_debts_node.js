'use strict';

// المرحلة 85 (2.19.16): ديون العملاء — حذف دفعة بعد
// مرتجع فائض يُرفض فلا يحيا دين ميت، وهاتف العميل في
// الكشف والمطبوعة، وسطر المرتجع يبين الفائض ووسيلته.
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
function rejected(name, result, needle) {
  check(name, result && result.success === false &&
    (!needle || String(result.message).includes(needle)),
    JSON.stringify(result));
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase85-'));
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
    getVersion: () => '2.19.16-test',
    whenReady: () => ({
      then: (cb) => { whenReadyCallback = cb; }
    }),
    on: () => {},
    quit: () => {},
    exit: () => {},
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
function stock(medicineId) {
  return one(
    'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
    'WHERE medicine_id=?', medicineId
  ).q;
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

  const supplier = await call('suppliers:add', {
    name: 'مورد المرحلة 85', phone: '010085',
    attempt_key: 'p85-supplier'
  });
  const med = await call('medicines:add', {
    name: 'دواء المرحلة 85', barcode: 'P85-001',
    selling_price: 500, min_stock: 0,
    attempt_key: 'p85-med'
  });
  check('medicine add', Number.isInteger(med.id),
    JSON.stringify(med));
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med.id, quantity: 10, batchNumber: 'LOT-85',
      expiryDate: '2028-06-01', purchasePrice: 300,
      sellingPrice: 500
    }],
    notes: '', invoiceNumber: 'P85-1',
    paidNow: 3000, paymentMethod: 'cash',
    attempt_key: 'p85-purchase'
  });
  check('purchase succeeds', purchase.success === true,
    JSON.stringify(purchase));
  db.exec('DELETE FROM cashbox_transactions');

  const balanceOf = (customerId) => one(
    'SELECT COALESCE((SELECT SUM(deferred_amount) FROM sales ' +
    'WHERE customer_id=?),0) - COALESCE((SELECT SUM(amount) ' +
    'FROM customer_payments WHERE customer_id=?),0) - ' +
    'COALESCE((SELECT SUM(sr.deferred_credit) FROM sale_returns sr ' +
    'JOIN sales s ON s.id=sr.sale_id WHERE s.customer_id=?),0) AS b',
    customerId, customerId, customerId).b;
  const saleItemOf = (saleId) => one(
    'SELECT id FROM sale_items WHERE sale_id=?', saleId).id;

  // السيناريو الأصلي: آجل 500، سداد كاش 500، مرتجع كامل
  // فائضه 500 محفظة، ثم حذف الدفعة يجب أن يُرفض.
  const cust = await call('customers:add', {
    name: 'أحمد المرحلة 85', phone: '01008500001'
  });
  check('customer add', Number.isInteger(cust.id),
    JSON.stringify(cust));
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    paidCash: 0, paidDeferred: 500, customerId: cust.id,
    attempt_key: 'p85-sale-1'
  });
  check('deferred sale 500', sale.success !== false && !!sale.saleId,
    JSON.stringify(sale));
  eq('balance 500 after sale', balanceOf(cust.id), 500);
  const payment = await call('customers:recordPayment', {
    customerId: cust.id, amount: 500, paymentMethod: 'cash',
    attempt_key: 'p85-payment-1'
  });
  check('payment succeeds', payment.success === true,
    JSON.stringify(payment));
  eq('balance zero after payment', balanceOf(cust.id), 0);
  eq('drawer +500 cash payment', cashboxNet(), 500);

  const ret = await call('sales:return', {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItemOf(sale.saleId), quantity: 1 }],
    reason: 'مرتجع فائض 85',
    excessRefundMethod: 'wallet',
    recipientNumber: '01008508508',
    requestKey: 'p85-return-1'
  });
  check('return succeeds', ret.success !== false,
    JSON.stringify(ret));
  eq('excess refund 500', ret.excessRefund, 500);
  check('excess method wallet', ret.excessRefundMethod === 'wallet');
  eq('balance still zero after return', balanceOf(cust.id), 0);
  eq('drawer unchanged by wallet excess', cashboxNet(), 500);

  const del = await call('customers:deletePayment', {
    paymentId: payment.id, reason: 'محاولة حذف بعد فائض'
  });
  rejected('delete payment after surplus return refused', del,
    'مرتجعًا رُدّ فيه فائض 500.00');
  eq('balance still zero after refused delete',
    balanceOf(cust.id), 0);
  eq('drawer still 500 after refused delete', cashboxNet(), 500);
  check('payment row still exists',
    !!one('SELECT id FROM customer_payments WHERE id=?', payment.id));

  // الكشف: الهاتف، وسطر المرتجع بالفائض ووسيلته.
  const statement = await call('customers:getStatement', {
    customerId: cust.id
  });
  check('statement customer phone',
    statement.customer.phone === '01008500001',
    JSON.stringify(statement.customer));
  const retEntry = statement.entries.find(
    e => e.type === 'return' && e.id === ret.returnId);
  check('statement return entry exists', !!retEntry);
  eq('statement excess_refund 500', retEntry.excess_refund, 500);
  check('statement excess method wallet',
    retEntry.excess_refund_method === 'wallet');
  eq('statement balance zero', statement.balance, 0);

  // دوال العرض نفسها: خلايا السطر ونموذج الطباعة.
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const labelsStart = html.indexOf(
    'const STATEMENT_TYPE_LABELS');
  const cellsEnd = html.indexOf(
    'function customerStatementOpenDebtCells', labelsStart);
  check('ui cells slice exists', labelsStart >= 0 && cellsEnd > labelsStart);
  const fmtStart = html.indexOf('function formatMoney(value) {');
  const fmtEnd = html.indexOf('// تأكيد حذف دفعة عميل', fmtStart);
  const ui = { formatLocalDateTime: (v) => String(v) };
  vm.runInNewContext(html.slice(fmtStart, fmtEnd) +
    '\nthis.formatMoney = formatMoney;', ui);
  vm.runInNewContext(
    html.slice(labelsStart, cellsEnd) +
    '\nthis.cells = customerStatementEntryCells;',
    ui
  );
  const cells = ui.cells(retEntry);
  check('entry cells show surplus amount and method',
    cells[2].includes('فائض رُدّ للعميل 500.00 جنيه') &&
    cells[2].includes('محفظة إلكترونية'), cells[2]);

  const modelStart = html.indexOf(
    'function buildCustomerStatementPrintModel');
  const modelEnd = html.indexOf(
    'async function printCustomerStatement', modelStart);
  const ui2 = {
    customerStatementOpenDebtCells: () => [],
    customerStatementEntryCells: ui.cells,
    formatMoney: ui.formatMoney
  };
  vm.runInNewContext(
    html.slice(modelStart, modelEnd) +
    '\nthis.model = buildCustomerStatementPrintModel;',
    ui2
  );
  const model = ui2.model(statement, 'صيدلية 85', 'الآن');
  check('print model customer phone',
    model.customerPhone === '01008500001', model.customerPhone);
  check('print rows show surplus',
    model.entryRows.some(row =>
      row[2].includes('فائض رُدّ للعميل 500.00 جنيه')));
  check('screen phone span exists',
    html.includes('id="statementCustomerPhone"'));
  check('payment identity span exists',
    html.includes('id="customerPaymentIdentity"'));
  check('print phone span exists',
    html.includes('id="printStatementCustomerPhone"'));
  check('delete customer confirm honest',
    html.includes('لو له فواتير أو دفعات مسجلة الحذف هيترفض') &&
    !html.includes('حذف العميل «\' + customer.name + \'» نهائيًا؟'));

  // مقابل 1: مرتجع بلا فائض (يخفض الدين) لا يمنع حذف
  // دفعة لاحقة له.
  const cust2 = await call('customers:add', {
    name: 'عميل مقابل 85', phone: '01008500002'
  });
  const sale2 = await call('sales:complete', {
    items: [{ id: med.id, quantity: 2, unit: 'box' }],
    paidCash: 0, paidDeferred: 1000, customerId: cust2.id,
    attempt_key: 'p85-sale-2'
  });
  const ret2 = await call('sales:return', {
    saleId: sale2.saleId,
    items: [{ saleItemId: saleItemOf(sale2.saleId), quantity: 1 }],
    reason: 'مرتجع يخفض الدين 85',
    requestKey: 'p85-return-2'
  });
  eq('no-excess return deferred credit 500',
    ret2.deferredRefund, 500);
  eq('no-excess return excess zero', ret2.excessRefund, 0);
  eq('balance 500 after debt-reducing return',
    balanceOf(cust2.id), 500);
  const payment2 = await call('customers:recordPayment', {
    customerId: cust2.id, amount: 500, paymentMethod: 'cash',
    attempt_key: 'p85-payment-2'
  });
  const del2 = await call('customers:deletePayment', {
    paymentId: payment2.id, reason: 'خطأ إدخال مقابل'
  });
  check('delete payment after no-excess return allowed',
    del2.success === true, JSON.stringify(del2));
  eq('balance back to 500 after allowed delete',
    balanceOf(cust2.id), 500);

  // مقابل 2: دفعة عادية بلا أي مرتجع تُحذف كما كانت.
  const payment3 = await call('customers:recordPayment', {
    customerId: cust2.id, amount: 200, paymentMethod: 'wallet',
    attempt_key: 'p85-payment-3'
  });
  const del3 = await call('customers:deletePayment', {
    paymentId: payment3.id, reason: 'خطأ إدخال عادي'
  });
  check('ordinary payment delete allowed',
    del3.success === true, JSON.stringify(del3));
  eq('balance 500 after ordinary delete', balanceOf(cust2.id), 500);

  console.log('phase85 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
