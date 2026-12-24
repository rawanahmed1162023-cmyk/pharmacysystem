'use strict';

// المرحلة 116 (2.19.30): ملصقات خزينة عربية، معرف مورد
// مكرر في الجدول، وخام/مطروح/صافي بلا تكلفة.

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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase116-'));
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
    getVersion: () => '2.19.30-test',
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
  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false, JSON.stringify(login));

  // ===== 1) كل تركيبات الاتجاه/المصدر الممكنة معربة =====
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
  const slice = (a, b) => html.slice(html.indexOf(a), html.indexOf(b));
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(
    slice('const SHIFT_CASHBOX_LABELS', 'function toLocalInputValue') +
    slice('const TREASURY_SOURCE_LABELS', 'async function loadTreasury') +
    slice('function supplierNameIsDuplicate',
      'async function loadPurchases') +
    ';this.SHIFT_CASHBOX_LABELS=SHIFT_CASHBOX_LABELS;' +
    'this.shiftCashboxLabel=shiftCashboxLabel;' +
    'this.TREASURY_SOURCE_LABELS=TREASURY_SOURCE_LABELS;' +
    'this.supplierDisplayName=supplierDisplayName;' +
    'this.supplierOptionText=supplierOptionText;', ctx);
  // حصر التركيبات من نداءات recordCashbox واليدوي في الخادم
  const combos = new Set();
  const re = /recordCashbox\(\s*'(in|out)',\s*'([a-z_]+)'/g;
  let m;
  while ((m = re.exec(js)) !== null) combos.add(m[1] + ':' + m[2]);
  combos.add('in:manual'); combos.add('out:manual');
  check('combos enumerated >= 15', combos.size >= 15, combos.size);
  for (const combo of combos) {
    const [direction, source] = combo.split(':');
    const label = ctx.shiftCashboxLabel({ direction, source });
    check('shift label arabic ' + combo,
      !/[a-z_]/.test(label) && label.includes('—'), label);
    check('treasury label arabic ' + combo,
      Boolean(ctx.TREASURY_SOURCE_LABELS[source]) &&
      !/[a-z_]/.test(ctx.TREASURY_SOURCE_LABELS[source]),
      ctx.TREASURY_SOURCE_LABELS[source]);
  }
  check('in supplier_payment label',
    ctx.shiftCashboxLabel(
      { direction: 'in', source: 'supplier_payment' }) ===
      'داخل — عكس سداد مورد');
  check('out customer_payment label',
    ctx.shiftCashboxLabel(
      { direction: 'out', source: 'customer_payment' }) ===
      'خارج — عكس تحصيل عملاء');
  check('unknown source never raw english',
    !/[a-z_]/.test(ctx.shiftCashboxLabel(
      { direction: 'in', source: 'future_source' })));

  // حركتان حقيقيتان في المتخزن تظهران في ملخص الوردية والخزينة
  const owner = one("SELECT id FROM users WHERE username='demo'");
  const ins = db.prepare(
    'INSERT INTO cashbox_transactions ' +
    '(direction, source, reference_id, amount, notes, created_by) ' +
    'VALUES (?, ?, NULL, ?, ?, ?)');
  ins.run('in', 'supplier_payment', 300, 'عكس دفعة مورد', owner.id);
  ins.run('out', 'customer_payment', 200, 'عكس تحصيل', owner.id);
  const summary = await call('reports:shiftSummary', {
    from: new Date(Date.now() - 86400000).toISOString()
  });
  const rows = (summary && summary.cashbox) || [];
  check('shift summary has both reversal rows',
    rows.some(r => r.direction === 'in' &&
      r.source === 'supplier_payment') &&
    rows.some(r => r.direction === 'out' &&
      r.source === 'customer_payment'), JSON.stringify(rows));
  const txs = await call('treasury:getTransactions', 50);
  check('treasury source_label arabic for reversals',
    Array.isArray(txs) && txs
      .filter(t => ['supplier_payment', 'customer_payment']
        .includes(t.source))
      .every(t => !/[a-z_]/.test(t.source_label || '')),
    JSON.stringify(txs && txs.slice(0, 3)));
  check('treasury reversal labels explicit',
    txs.some(t => t.direction === 'in' &&
      t.source_label === 'عكس سداد مورد نقدي') &&
    txs.some(t => t.direction === 'out' &&
      t.source_label === 'عكس تحصيل عميل نقدي'),
    JSON.stringify(txs && txs.slice(0, 3)));

  // ===== 2) معرف المورد المكرر في الجدول فقط عند التكرار =====
  const dupA = { id: 41, name: 'شركة النور', phone: '' };
  const dupB = { id: 42, name: ' شركة  النور ', phone: '' };
  const solo = { id: 43, name: 'شركة الشفاء', phone: '' };
  const all = [dupA, dupB, solo];
  check('duplicate row shows id',
    ctx.supplierDisplayName(dupA, all) === 'شركة النور (#41)');
  check('duplicate row B shows id',
    ctx.supplierDisplayName(dupB, all) === ' شركة  النور  (#42)');
  check('solo row no id',
    ctx.supplierDisplayName(solo, all) === 'شركة الشفاء');
  check('table uses display name',
    html.includes('supplierDisplayName(supplier, suppliers)'));
  check('picker logic unchanged',
    ctx.supplierOptionText(dupA, all) === 'شركة النور (#41)' &&
    ctx.supplierOptionText(solo, all) === 'شركة الشفاء');

  const dupSup1 = await call('suppliers:add', {
    name: 'مورد مكرر 116', attempt_key: 'p116-dup1' });
  const dupSup2 = await call('suppliers:add', {
    name: 'مورد مكرر 116', confirmDuplicateSupplier: true,
    attempt_key: 'p116-dup2' });
  const dupStatement = await call('suppliers:getStatement',
    { supplierId: dupSup2.id });
  check('statement flags duplicate name',
    dupStatement.supplier.name_is_duplicate === true,
    JSON.stringify(dupStatement.supplier));
  const soloStatement = await call('suppliers:getStatement',
    { supplierId: dupSup1.id });
  check('statement header id logic in ui',
    html.includes('statement.supplier.name_is_duplicate'));

  // ===== 3) خام − مطروح = صافي مطروح من الربح =====
  const supplier = await call('suppliers:add', {
    name: 'مورد 116', phone: '01000000116',
    attempt_key: 'p116-sup'
  });
  const med = await call('medicines:add', {
    name: 'دواء بلا تكلفة 116', barcode: 'P116-001',
    selling_price: 85, min_stock: 0, attempt_key: 'p116-med'
  });
  const before = await call('reports:getProfit', 'all');
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: med.id, quantity: 12,
      batchNumber: 'LOT-116', expiryDate: '2028-06-01',
      purchasePrice: 50, sellingPrice: 85 }],
    notes: '', invoiceNumber: '', paidNow: 600,
    paymentMethod: 'cash', attempt_key: 'p116-buy'
  });
  check('purchase ok', purchase.success === true,
    JSON.stringify(purchase));
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 12, unit: 'box' }],
    discount: 255, discountType: 'amount', discountValue: 255,
    paidCash: 765, attempt_key: 'p116-sale'
  });
  const details = await call('sales:getReturnDetails', sale.saleId);
  const ret = await call('sales:return', {
    saleId: sale.saleId,
    items: [{ saleItemId: details.items[0].id, quantity: 3 }],
    reason: 'اختبار 116', excessRefundMethod: 'cash',
    attempt_key: 'p116-return'
  });
  eq('return refund 191.25', ret.totalRefund, 191.25);
  db.prepare('UPDATE sale_items SET cost_recorded=0 WHERE sale_id=?')
    .run(sale.saleId);
  const report = await call('reports:getProfit', 'all');
  eq('uncosted gross delta 1020',
    report.uncosted_gross_sales - before.uncosted_gross_sales, 1020);
  eq('uncosted net delta 573.75',
    report.uncosted_sales - before.uncosted_sales, 573.75);
  eq('uncosted deductions delta 446.25',
    report.uncosted_deductions - before.uncosted_deductions, 446.25);
  check('gross - deductions = net stored',
    Math.abs(report.uncosted_gross_sales -
      report.uncosted_deductions - report.uncosted_sales) < 0.005,
    JSON.stringify(report));
  check('profit identity unchanged',
    Math.abs((report.total_sales - report.uncosted_sales -
      report.total_cost) - report.gross_profit) < 0.005);
  check('screen+print label explicit net subtracted',
    html.split(
      'صافي مبيعات بتكلفة غير مسجلة (مطروح من الربح)').length - 1 >= 2);
  check('screen shows gross and deductions',
    html.includes("' (الخام '") &&
    html.includes("' − خصم ومرتجعات '"));

  console.log('phase116 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main().catch((error) => { console.error(error); process.exit(1); });
