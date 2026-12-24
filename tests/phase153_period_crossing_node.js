'use strict';
// المرحلة 153: عبور الفترة (جولة 2026-12-24 20:50).
// فترة أ (نوفمبر 2025): عهدة 5000؛ شراء 100x40 بيع 60 دفع 2500
// (مستحق 1500)؛ بيع نقدي 10=600؛ آجل 5=300.
// فترة ب (ديسمبر 2025): مرتجع بيع نقدي 2=120؛ تحصيل 300؛
// مرتجع شراء 5 بخصم مورد 200 (من المستحق)؛ سداد 1300؛ مصروف 100.
// مستقلًا: أ درج 3100 ربح 300؛ ب درج 1880 مبيعات -120 تكلفة -80
// مجمل -40 صافي -140؛ تراكمي مبيعات 780 تكلفة 520 صافي 160؛
// مخزون 82 بأساس 3280؛ دين عميل 0؛ مستحق مورد 0.
// التواريخ تُزرع في القاعدة بعد كل فترة محاكاةً لعبور الشهر،
// والعمليات نفسها بالمعالجات الحقيقية.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = process.env.BERSHAMA_REPO ||
  path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  } else console.log('ok - ' + name);
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 0.005,
    'expected ' + expected + ' got ' + actual);
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase153-'));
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
    getVersion: () => '2.19.36-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false; this.restore = () => {};
    this.focus = () => {}; this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} },
  shell: { openPath: async () => '' }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
require(path.join(REPO, 'index.js'));
whenReadyCallback();
const Database = require('better-sqlite3');
const dbPath = path.join(appData, 'pharmacysystem-training', 'pharmacy.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) {
    return { success: false,
      message: String(error && error.message ? error.message : error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
const drawer = () => one(
  "SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount " +
  "ELSE -amount END),0) AS v FROM cashbox_transactions").v;
let seq = 0;
const key = (n) => 'p153-' + n + '-' + (++seq);
const TABLES = ['cashbox_transactions', 'sales', 'sale_returns',
  'purchases', 'purchase_returns', 'customer_payments',
  'supplier_payments', 'expenses', 'expense_movements'];
const baseline = {};
function stampAll(when) {
  for (const t of TABLES) {
    db.prepare(`UPDATE ${t} SET created_at=? WHERE id > ?`)
      .run(when, baseline[t] || 0);
    baseline[t] = one(`SELECT COALESCE(MAX(id),0) m FROM ${t}`).m;
  }
}

async function main() {
  db.exec('DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;');
  for (const t of TABLES) {
    baseline[t] = one(`SELECT COALESCE(MAX(id),0) m FROM ${t}`).m;
  }
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));

  // ===== فترة أ =====
  const float1 = await call('treasury:addManual', { direction: 'in',
    amount: 5000, notes: 'عهدة 153', attempt_key: key('float') });
  check('float', !!float1.id, JSON.stringify(float1));
  const supplier = await call('suppliers:add', {
    name: 'مورد 153', phone: '0100153', attempt_key: key('sup') });
  const customer = await call('customers:add', {
    name: 'عميل 153', phone: '0101153', attempt_key: key('cust') });
  const med = await call('medicines:add', {
    name: 'دواء 153', barcode: 'P153-1', selling_price: 60,
    min_stock: 0, attempt_key: key('med') });
  check('parties+med', !!supplier.id && !!customer.id && !!med.id,
    JSON.stringify({ supplier, customer, med }));
  const buy = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: med.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B153', expiryDate: '2028-06-01',
      purchasePrice: 40, sellingPrice: 60 }],
    notes: '', invoiceNumber: 'P153-INV', paidNow: 2500,
    paymentMethod: 'cash', attempt_key: key('buy') });
  check('purchase A', buy.success === true, JSON.stringify(buy));
  eq('due A 1500', buy.due, 1500);
  const cashSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }],
    paidCash: 600, attempt_key: key('cash-sale') });
  check('cash sale A', !!cashSale.saleId, JSON.stringify(cashSale));
  const creditSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 5, unit: 'box' }],
    paidDeferred: 300, customerId: customer.id,
    attempt_key: key('credit-sale') });
  check('credit sale A', !!creditSale.saleId, JSON.stringify(creditSale));
  eq('drawer end A 3100', drawer(), 3100);
  eq('stock end A 85', one(
    'SELECT quantity q FROM batches WHERE medicine_id=?', med.id).q, 85);
  stampAll('2025-11-30 12:00:00');

  const profitA1 = await call('reports:getProfit',
    { from: '2025-11-01', to: '2025-11-30' });
  eq('A sales 900', profitA1.total_sales, 900);
  eq('A cost 600', profitA1.total_cost, 600);
  eq('A gross 300', profitA1.gross_profit, 300);
  eq('A net 300', profitA1.net_profit, 300);
  eq('A manual in 5000', profitA1.total_manual_in, 5000);
  eq('A net after manual 5300', profitA1.net_profit_after_manual, 5300);
  const profitB0 = await call('reports:getProfit',
    { from: '2025-12-01', to: '2025-12-31' });
  eq('B empty before crossing sales 0', profitB0.total_sales, 0);
  eq('B empty net 0', profitB0.net_profit, 0);

  // ===== فترة ب =====
  const cashItem = one('SELECT id FROM sale_items WHERE sale_id=?',
    cashSale.saleId);
  const ret = await call('sales:return', { saleId: cashSale.saleId,
    items: [{ saleItemId: cashItem.id, quantity: 2 }],
    reason: 'مرتجع شهر تالٍ 153', attempt_key: key('sale-return') });
  check('sale return B', ret.success === true, JSON.stringify(ret));
  eq('return refund 120', ret.cashRefund, 120);
  eq('drawer 2980', drawer(), 2980);
  const collect = await call('customers:recordPayment',
    { customerId: customer.id, amount: 300, paymentMethod: 'cash',
      notes: 'تحصيل 153', attempt_key: key('collect') });
  check('collect B', collect.success === true, JSON.stringify(collect));
  eq('drawer 3280', drawer(), 3280);
  const purchaseItem = one(
    'SELECT id FROM purchase_items WHERE purchase_id=?', buy.purchaseId);
  const pRetPayload = { purchaseId: buy.purchaseId,
    items: [{ purchaseItemId: purchaseItem.id, quantity: 5 }],
    reason: 'مرتجع شراء 153', refund_method: 'cash',
    supplierDeduction: 200, attempt_key: key('purchase-return') };
  const preview = await call('purchases:previewReturn', pRetPayload);
  eq('preview due offset 200', preview.dueOffset, 200);
  eq('preview cash refund 0', preview.refundAmount, 0);
  const pRet = await call('purchases:return', pRetPayload);
  check('purchase return B', pRet.success === true, JSON.stringify(pRet));
  eq('drawer unchanged 3280', drawer(), 3280);
  const pay = await call('suppliers:pay', { supplierId: supplier.id,
    amount: 1300, paymentMethod: 'cash', attempt_key: key('pay') });
  check('supplier pay B 1300', pay.success === true, JSON.stringify(pay));
  eq('drawer 1980', drawer(), 1980);
  const expense = await call('expenses:add', { title: 'مصروف 153',
    amount: 100, category: 'عام', payment_method: 'cash',
    attempt_key: key('expense') });
  check('expense B', !!expense.id, JSON.stringify(expense));
  eq('drawer end B 1880', drawer(), 1880);
  stampAll('2025-12-01 12:00:00');

  // فترة أ لم تُمس بعد عبور ب، وب وحدها تحمل أثرها
  const profitA2 = await call('reports:getProfit',
    { from: '2025-11-01', to: '2025-11-30' });
  eq('A sales still 900 after B', profitA2.total_sales, 900);
  eq('A net still 300 after B', profitA2.net_profit, 300);
  const profitB = await call('reports:getProfit',
    { from: '2025-12-01', to: '2025-12-31' });
  eq('B sales -120', profitB.total_sales, -120);
  eq('B cost -80', profitB.total_cost, -80);
  eq('B gross -40', profitB.gross_profit, -40);
  eq('B expenses 100', profitB.total_expenses, 100);
  eq('B net -140', profitB.net_profit, -140);
  eq('B returns 120', profitB.total_returns, 120);
  const profitAB = await call('reports:getProfit',
    { from: '2025-11-01', to: '2025-12-31' });
  eq('AB sales 780', profitAB.total_sales, 780);
  eq('AB cost 520', profitAB.total_cost, 520);
  eq('AB net 160', profitAB.net_profit, 160);
  eq('A+B net = AB net',
    profitA2.net_profit + profitB.net_profit, profitAB.net_profit);

  const batch = one('SELECT * FROM batches WHERE medicine_id=?', med.id);
  eq('final stock 82', batch.quantity, 82);
  eq('final basis cents 328000',
    batch.cost_pool_cents - batch.cost_out_cents, 328000);
  const custStmt = await call('customers:getStatement',
    { customerId: customer.id });
  const custBalance = custStmt.balance !== undefined ? custStmt.balance
    : (custStmt.customer && custStmt.customer.balance);
  eq('customer debt 0', custBalance, 0);
  const supStmt = await call('suppliers:getStatement',
    { supplierId: supplier.id });
  const supDue = supStmt.balance_due !== undefined ? supStmt.balance_due
    : (supStmt.supplier && supStmt.supplier.balance_due);
  eq('supplier due 0', supDue, 0);
  // ميزانية: درج 1880 + مخزون 3280 = عهدة 5000 + ربح 160
  eq('balance sheet closes', drawer() + 3280, 5000 + profitAB.net_profit);

  // حد الفترة: يوم واحد في ب وحده، ويوم قبله فارغ
  const dayB = await call('reports:getProfit',
    { from: '2025-12-01', to: '2025-12-01' });
  eq('single day B net -140', dayB.net_profit, -140);
  const dayBefore = await call('reports:getProfit',
    { from: '2025-11-29', to: '2025-11-29' });
  eq('day before A activity net 0', dayBefore.net_profit, 0);

  // بعد سداد المورد كاملًا: مرتجع شراء جديد يُعرض صراحة
  // استردادًا نقديًا لا رصيدًا دائنًا صامتًا (قرار محجوز 15:27).
  const pRet2Payload = { purchaseId: buy.purchaseId,
    items: [{ purchaseItemId: purchaseItem.id, quantity: 1 }],
    reason: 'مرتجع بعد سداد كامل 153', refund_method: 'cash',
    supplierDeduction: 40, attempt_key: key('purchase-return-2') };
  const preview2 = await call('purchases:previewReturn', pRet2Payload);
  eq('after full pay preview due offset 0', preview2.dueOffset, 0);
  eq('after full pay preview cash refund 40 explicit',
    preview2.refundAmount, 40);

  console.log('\nphase153: ' + (checks - failures) + '/' + checks);
  db.close();
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
