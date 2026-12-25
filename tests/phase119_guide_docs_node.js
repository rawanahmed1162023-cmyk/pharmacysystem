'use strict';
// المرحلة 119: دفعة الدليل والمستندات — سلوك خادمي
// بأمثلة الجولة: تسوية وسيلة 10,000−4,000=6,000،
// إيراد بلا تكلفة 20×500=10,000 وربحه صفر، عمر دين
// بالأيام الكاملة 30/31/61.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase119-'));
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

async function main() {
  db.exec('DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;');
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  const ownerId = one(
    "SELECT id FROM users WHERE role='owner'").id;

  const supplier = await call('suppliers:add', {
    name: 'مورد 119', phone: '0100119', attempt_key: 'p119-sup'
  });
  const med = await call('medicines:add', {
    name: 'دواء 119', barcode: 'P119-001',
    selling_price: 500, min_stock: 0, attempt_key: 'p119-med'
  });
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: med.id, quantity: 40,
      batchNumber: 'L119', expiryDate: '2028-06-01',
      purchasePrice: 300, sellingPrice: 500 }],
    notes: '', invoiceNumber: 'P119-1',
    paidNow: 0, paymentMethod: 'cash', attempt_key: 'p119-pur'
  });
  check('purchase due 12000', purchase.success === true,
    JSON.stringify(purchase));

  // بيع 20×500 فيزا = 10,000 ودفع مورد 4,000 فيزا.
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 20, unit: 'box' }],
    paidCash: 0, paidCard: 10000, paidDeferred: 0,
    attempt_key: 'p119-sale'
  });
  check('visa sale 10000', sale.success !== false && !!sale.saleId,
    JSON.stringify(sale));
  const pay = await call('suppliers:pay', {
    supplierId: supplier.id, amount: 4000,
    paymentMethod: 'card', attempt_key: 'p119-pay'
  });
  check('supplier visa pay 4000', pay.success !== false,
    JSON.stringify(pay));

  const range = { from: new Date(Date.now()-3600000).toISOString(), to: new Date(Date.now()+3600000).toISOString() };
  const summary = await call('reports:shiftSummary', range);
  eq('card settlement line 6000 not 10000',
    summary.card_total, 6000);

  // فائض مرتجع شراء غير نقدي يزيد التسوية: مرتجع
  // 4 علب×300=1,200 والمستحق 8,000 فيخصم كله بلا
  // فائض؛ نسدد الباقي ثم مرتجع آخر فائضه فيزا.
  // عهدة 10,000 قبل سداد مورد كاش 8,000 (حارس الدرج).
  const float119 = await call('treasury:addManual', {
    direction: 'in', amount: 10000, notes: 'عهدة 119',
    attempt_key: 'p119-float'
  });
  check('drawer float 10000', float119.success !== false,
    JSON.stringify(float119));
  const payRest = await call('suppliers:pay', {
    supplierId: supplier.id, amount: 8000,
    paymentMethod: 'cash', attempt_key: 'p119-pay2'
  });
  check('supplier cash pay rest', payRest.success !== false,
    JSON.stringify(payRest));
  const purchaseId = purchase.purchaseId || purchase.id ||
    one('SELECT MAX(id) AS id FROM purchases').id;
  const itemId = one(
    'SELECT id FROM purchase_items WHERE purchase_id=?',
    purchaseId).id;
  const ret = await call('purchases:return', {
    purchaseId, items: [{ purchaseItemId: itemId, quantity: 4 }],
    reason: 'اختبار 119', refund_method: 'card',
    attempt_key: 'p119-ret'
  });
  check('purchase return surplus visa 1200',
    ret.success !== false &&
    Math.abs(Number(ret.totalRefund) - 1200) < 1e-9,
    JSON.stringify(ret));
  const summary2 = await call('reports:shiftSummary', range);
  eq('card line rises by surplus 6000+1200',
    summary2.card_total, 7200);

  // إيراد بلا تكلفة: صنف بيع 20×500 cost_recorded=0.
  const medU = Number(db.prepare(
    "INSERT INTO medicines (name, selling_price) " +
    "VALUES ('دواء بلا تكلفة 119', 500)").run().lastInsertRowid);
  const stamp = new Date().toISOString().slice(0, 19)
    .replace('T', ' ');
  const saleU = Number(db.prepare(
    'INSERT INTO sales (total, discount, paid_cash, paid_card, ' +
    'created_by, created_at) VALUES (10000, 0, 10000, 0, ?, ?)')
    .run(ownerId, stamp).lastInsertRowid);
  db.prepare(
    'INSERT INTO sale_items (sale_id, medicine_id, ' +
    'medicine_name, quantity, unit_price, line_total, ' +
    'unit_cost, cost_recorded) VALUES (?, ?, ?, 20, 500, ' +
    '10000, 0, 0)').run(saleU, medU, 'دواء بلا تكلفة 119');
  const top = await call('reports:topMedicines',
    { period: 'all', limit: 20, sort: 'quantity' });
  const rowU = (top || []).find(r => r.medicine_id === medU);
  check('uncosted row present', !!rowU, JSON.stringify(top));
  if (rowU) {
    eq('uncosted revenue 10000 not 0', rowU.revenue, 10000);
    eq('uncosted disclosed 10000', rowU.uncosted_revenue, 10000);
    eq('uncosted profit 0', rowU.profit, 0);
    eq('uncosted cost 0', rowU.cost, 0);
  }
  const rowCosted = (top || []).find(r => r.medicine_id === med.id);
  if (rowCosted) {
    eq('costed revenue 10000', rowCosted.revenue, 10000);
    eq('costed uncosted 0', rowCosted.uncosted_revenue, 0);
    // مرتجع شراء لا يمس ربح البيع: 10,000−20×300=4,000.
    eq('costed profit 4000', rowCosted.profit, 4000);
  } else {
    check('costed row present', false, JSON.stringify(top));
  }

  // عمر دين بالأيام الكاملة.
  const cust = await call('customers:add',
    { name: 'عميل عمر 119', phone: '01001190000' });
  const ages = [
    [30.5, 'current', 30], [31.1, 'over30', 31],
    [60.5, 'over30', 60], [61.1, 'over60', 61]
  ];
  for (const [days, bucket, ageDays] of ages) {
    const created = new Date(Date.now() - days * 86400000)
      .toISOString().slice(0, 19).replace('T', ' ');
    const debtSaleId = Number(db.prepare(
      'INSERT INTO sales (total, discount, paid_cash, ' +
      'deferred_amount, customer_id, created_by, created_at) ' +
      'VALUES (100, 0, 0, 100, ?, ?, ?)')
      .run(cust.id, ownerId, created).lastInsertRowid);
    const statement = await call('customers:getStatement',
      { customerId: cust.id });
    const debts = statement.open_debts || [];
    const debt = debts.find(d => d.sale_id === debtSaleId);
    check('age ' + days + ' bucket ' + bucket,
      debt && debt.bucket === bucket &&
      debt.age_days === ageDays, JSON.stringify(debt));
  }

  // نسخة README مشتقة من package.json لا رقمًا ثابتًا
  // يقدُم، وعبارات الدليل الثابتة على السلوك الحالي.
  const pkgVersion = JSON.parse(fs.readFileSync(
    path.join(REPO, 'package.json'), 'utf8')).version;
  const readme = fs.readFileSync(
    path.join(REPO, 'README.md'), 'utf8');
  const guide = fs.readFileSync(
    path.join(REPO, 'USER_GUIDE.md'), 'utf8');
  check('README version derived from package.json',
    readme.includes('الإصدار الحالي: ' + pkgVersion), pkgVersion);
  check('guide fixed phrases current',
    guide.includes('الخارجية الموثقة') &&
    guide.includes('قسم D على نفس القرص الفيزيائي') &&
    !guide.includes('على قرص مختلف (خارجية)'));

  console.log('phase119 node: ' +
    (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main().catch(error => {
  console.log('FAIL: exception :: ' + (error.stack || error));
  process.exit(1);
});
