'use strict';
// المرحلة 152: رحلة يوم كامل لوكشة واحدة بأرقام مستقلة
// محسوبة خارج النظام (جولة 2026-12-24 20:24):
// عهدة 5000؛ شراء 100+10 بونص ×37.43 بيع 50، دفع 2000؛
// بيع نقدي10، آجل5، مختلط4 (100 نقدي+100 آجل)، خصم كاشير10% مرفوض ثم5% على2؛
// مرتجع بيع1 نقدي؛ تحصيل عميل150؛ سداد مورد1000؛
// مصروف75.50؛ مرتجع شراء5 بخصم مورد187.15؛ تقفيل؛ نسخ/استعادة.
// المتوقع مستقلًا: درج 2719.50، مخزون 85، أساس تكلفة 2875.31،
// دين عميل 200، مستحق مورد 555.85، مبيعات صافية 995،
// تكلفة مباع 680.54، مجمل 314.46، صافي بعد مصروف 238.96.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase152-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const backupPath = path.join(tempDir, 'journey-backup.db');
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || tempDir,
    getVersion: () => '2.19.35-test',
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
    showSaveDialog: async () => ({ canceled: false, filePath: backupPath }),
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
const key = (n) => 'p152-' + n + '-' + (++seq);
const SHIFT = [
  'medicines:view', 'sales:create', 'sales:view', 'sales:return',
  'suppliers:view', 'purchases:create', 'purchases:view',
  'expenses:view', 'customers:view', 'requests:view', 'treasury:manual'
];

async function main() {
  db.exec('DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;');
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  const profit0 = await call('reports:getProfit', 'all');
  const dayStart = new Date(Date.now() - 3600000).toISOString();

  // عهدة افتتاحية 5000
  const floatPayload = { direction: 'in', amount: 5000,
    notes: 'عهدة افتتاحية رحلة 152', attempt_key: key('float') };
  const float1 = await call('treasury:addManual', floatPayload);
  check('opening float', !!float1.id, JSON.stringify(float1));
  const floatReplay = await call('treasury:addManual', floatPayload);
  eq('float replay no double drawer', drawer(), 5000);
  check('float replay same id', floatReplay.id === float1.id,
    JSON.stringify(floatReplay));

  const supplier = await call('suppliers:add', {
    name: 'مورد رحلة 152', phone: '0100152', attempt_key: key('sup') });
  check('supplier', !!supplier.id, JSON.stringify(supplier));
  const customer = await call('customers:add', {
    name: 'عميل رحلة 152', phone: '0101152', attempt_key: key('cust') });
  check('customer', !!customer.id, JSON.stringify(customer));
  const med = await call('medicines:add', {
    name: 'دواء رحلة 152', barcode: 'P152-1', selling_price: 50,
    min_stock: 0, attempt_key: key('med') });
  check('medicine', !!med.id, JSON.stringify(med));

  // شراء 100+10 ×37.43، دفع 2000 نقدًا
  const buyPayload = {
    supplierId: supplier.id,
    items: [{ medicineId: med.id, quantity: 100, bonusQuantity: 10,
      batchNumber: 'B152', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 50 }],
    notes: '', invoiceNumber: 'P152-INV', paidNow: 2000,
    paymentMethod: 'cash', attempt_key: key('buy') };
  const buy = await call('purchases:complete', buyPayload);
  check('purchase', buy.success === true, JSON.stringify(buy));
  eq('purchase total 3743', buy.total, 3743);
  eq('supplier due 1743', buy.due, 1743);
  eq('drawer after purchase 3000', drawer(), 3000);
  const buyReplay = await call('purchases:complete', buyPayload);
  eq('purchase replay drawer still 3000', drawer(), 3000);
  eq('stock 110', one('SELECT quantity q FROM batches WHERE medicine_id=?',
    med.id).q, 110);

  // بيع نقدي 10 = 500 (مالك)
  const cashSalePayload = { items: [{ id: med.id, quantity: 10, unit: 'box' }],
    paidCash: 500, attempt_key: key('cash-sale') };
  const cashSale = await call('sales:complete', cashSalePayload);
  check('cash sale', !!cashSale.saleId, JSON.stringify(cashSale));
  eq('drawer 3500', drawer(), 3500);
  const cashReplay = await call('sales:complete', cashSalePayload);
  eq('cash sale replay drawer 3500', drawer(), 3500);
  check('cash sale replay same sale',
    cashReplay.saleId === cashSale.saleId, JSON.stringify(cashReplay));

  // بيع آجل 5 = 250
  const creditSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 5, unit: 'box' }],
    paidDeferred: 250, customerId: customer.id,
    attempt_key: key('credit-sale') });
  check('credit sale', !!creditSale.saleId, JSON.stringify(creditSale));
  eq('drawer unchanged by credit', drawer(), 3500);

  // أدوار: كاشير افتراضي + متدرب بلا صلاحيات
  const cashier = await call('users:create', { username: 'cashier152',
    displayName: 'كاشير 152', password: 'pass1234', role: 'morning' });
  check('cashier created', cashier.success === true, JSON.stringify(cashier));
  const trainee = await call('users:create', { username: 'trainee152',
    displayName: 'متدرب 152', password: 'trainee152pass', role: 'evening' });
  check('trainee created', trainee.success === true, JSON.stringify(trainee));
  const strip = await call('users:setPermissions', { id: trainee.id,
    add: [], remove: SHIFT });
  check('trainee stripped', strip.success === true, JSON.stringify(strip));

  await call('auth:logout');
  const tLogin = await call('auth:login',
    { username: 'trainee152', password: 'trainee152pass' });
  check('trainee login', tLogin.success !== false, JSON.stringify(tLogin));
  // الكلمة المؤقتة تُغيَّر بعد أول دخول قبل أي عملية.
  const tChange = await call('auth:changePassword', {
    currentPassword: 'trainee152pass',
    newPassword: 'trainee152pass-own'
  });
  check('trainee temp password changed',
    tChange.success === true, JSON.stringify(tChange));
  const tSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }], paidCash: 50,
    attempt_key: key('trainee-sale') });
  check('trainee sale refused', tSale.success === false && !tSale.saleId,
    JSON.stringify(tSale));
  const tExpense = await call('expenses:add', { title: 'مصروف متدرب',
    amount: 10, category: 'عام', payment_method: 'cash',
    attempt_key: key('trainee-exp') });
  check('trainee expense refused', tExpense.success === false,
    JSON.stringify(tExpense));
  const tPay = await call('suppliers:pay', { supplierId: supplier.id,
    amount: 10, paymentMethod: 'cash', attempt_key: key('trainee-pay') });
  check('trainee supplier pay refused', tPay.success === false,
    JSON.stringify(tPay));
  const tTreasury = await call('treasury:getSummary');
  check('trainee treasury refused', tTreasury.success === false,
    JSON.stringify(tTreasury).slice(0, 200));
  const tProfit = await call('reports:getProfit', 'all');
  check('trainee profit refused', tProfit.success === false,
    JSON.stringify(tProfit).slice(0, 200));
  eq('drawer untouched by trainee', drawer(), 3500);

  // كاشير: مختلط 4 (100 نقدي + 100 آجل) ثم خصم 10% على 2 = 90
  await call('auth:logout');
  const cLogin = await call('auth:login',
    { username: 'cashier152', password: 'pass1234' });
  check('cashier login', cLogin.success !== false, JSON.stringify(cLogin));
  const cChange = await call('auth:changePassword', {
    currentPassword: 'pass1234',
    newPassword: 'pass1234-own152'
  });
  check('cashier temp password changed',
    cChange.success === true, JSON.stringify(cChange));
  const mixed = await call('sales:complete', {
    items: [{ id: med.id, quantity: 4, unit: 'box' }],
    paidCash: 100, paidDeferred: 100, customerId: customer.id,
    attempt_key: key('mixed-sale') });
  check('mixed sale', !!mixed.saleId, JSON.stringify(mixed));
  eq('drawer 3600', drawer(), 3600);
  const discountOver = await call('sales:complete', {
    items: [{ id: med.id, quantity: 2, unit: 'box' }],
    discountType: 'percent', discountValue: 10, paidCash: 90,
    attempt_key: key('discount-over') });
  check('cashier 10% discount over cap refused',
    discountOver.success === false, JSON.stringify(discountOver));
  eq('drawer still 3600 after refused discount', drawer(), 3600);
  const discount = await call('sales:complete', {
    items: [{ id: med.id, quantity: 2, unit: 'box' }],
    discountType: 'percent', discountValue: 5, paidCash: 95,
    attempt_key: key('discount-sale') });
  check('discount sale', !!discount.saleId, JSON.stringify(discount));
  eq('discount net 95', discount.total, 95);
  eq('drawer 3695', drawer(), 3695);

  // مرتجع بيع نقدي 1 من فاتورة النقدي (كاشير) + إعادة إرسال
  const cashItem = one('SELECT id FROM sale_items WHERE sale_id=?',
    cashSale.saleId);
  const retPayload = { saleId: cashSale.saleId,
    items: [{ saleItemId: cashItem.id, quantity: 1 }],
    reason: 'مرتجع رحلة 152', attempt_key: key('sale-return') };
  const ret = await call('sales:return', retPayload);
  check('sale return', ret.success === true, JSON.stringify(ret));
  eq('return cash refund 50', ret.cashRefund, 50);
  eq('drawer 3645', drawer(), 3645);
  const retReplay = await call('sales:return', retPayload);
  eq('return replay drawer 3645', drawer(), 3645);
  check('return replay duplicate marked',
    retReplay.duplicateAttempt === true || retReplay.success === false,
    JSON.stringify(retReplay));

  // مالك: تحصيل 150، سداد مورد 1000، مصروف 75.50
  await call('auth:logout');
  await call('auth:login', { username: 'demo', password: 'demo1234' });
  const collectPayload = { customerId: customer.id, amount: 150,
    paymentMethod: 'cash', notes: 'تحصيل 152',
    attempt_key: key('collect') };
  const collect = await call('customers:recordPayment', collectPayload);
  check('collect', collect.success === true, JSON.stringify(collect));
  eq('drawer 3795', drawer(), 3795);
  await call('customers:recordPayment', collectPayload);
  eq('collect replay drawer 3795', drawer(), 3795);

  const payPayload = { supplierId: supplier.id, amount: 1000,
    paymentMethod: 'cash', attempt_key: key('supplier-pay') };
  const pay = await call('suppliers:pay', payPayload);
  check('supplier pay', pay.success === true, JSON.stringify(pay));
  eq('drawer 2795', drawer(), 2795);
  await call('suppliers:pay', payPayload);
  eq('supplier pay replay drawer 2795', drawer(), 2795);

  const expPayload = { title: 'مصروف رحلة 152', amount: 75.50,
    category: 'عام', payment_method: 'cash', attempt_key: key('expense') };
  const expense = await call('expenses:add', expPayload);
  check('expense', !!expense.id, JSON.stringify(expense));
  eq('drawer 2719.50', drawer(), 2719.50);
  await call('expenses:add', expPayload);
  eq('expense replay drawer 2719.50', drawer(), 2719.50);

  // مرتجع شراء 5 بخصم مورد 187.15 (من الدين، لا نقد)
  const purchaseItem = one(
    'SELECT id FROM purchase_items WHERE purchase_id=?', buy.purchaseId);
  const pRetPayload = { purchaseId: buy.purchaseId,
    items: [{ purchaseItemId: purchaseItem.id, quantity: 5 }],
    reason: 'مرتجع شراء 152', refund_method: 'cash',
    supplierDeduction: 187.15, attempt_key: key('purchase-return') };
  const preview = await call('purchases:previewReturn', pRetPayload);
  check('purchase return preview', preview.success === true,
    JSON.stringify(preview));
  eq('preview inventory 170.14', preview.inventoryValue, 170.14);
  eq('preview due offset 187.15', preview.dueOffset, 187.15);
  eq('preview cash refund 0', preview.refundAmount, 0);
  const pRet = await call('purchases:return', pRetPayload);
  check('purchase return', pRet.success === true, JSON.stringify(pRet));
  eq('drawer unchanged by purchase return', drawer(), 2719.50);
  await call('purchases:return', pRetPayload);
  eq('purchase return replay drawer same', drawer(), 2719.50);

  // مطابقة نهائية مستقلة
  const batch = one('SELECT * FROM batches WHERE medicine_id=?', med.id);
  eq('final stock 85', batch.quantity, 85);
  const basisCents = batch.cost_pool_cents - batch.cost_out_cents;
  eq('final basis cents 287531', basisCents, 287531);
  const custStmt = await call('customers:getStatement',
    { customerId: customer.id });
  check('customer statement ok', custStmt.success !== false,
    JSON.stringify(custStmt).slice(0, 200));
  const custBalance = custStmt.balance !== undefined ? custStmt.balance
    : (custStmt.customer && custStmt.customer.balance);
  eq('customer debt 200', custBalance, 200);
  const supStmt = await call('suppliers:getStatement',
    { supplierId: supplier.id });
  const supDue = supStmt.balance_due !== undefined ? supStmt.balance_due
    : (supStmt.supplier && supStmt.supplier.balance_due);
  eq('supplier due 555.85', supDue, 555.85);
  const treasury = await call('treasury:getSummary');
  eq('treasury balance 2719.50', treasury.balance, 2719.50);
  const profit = await call('reports:getProfit', 'all');
  eq('sales net delta 995', profit.total_sales - profit0.total_sales, 995);
  eq('cost delta 680.54', profit.total_cost - profit0.total_cost, 680.54);
  eq('gross delta 314.46', profit.gross_profit - profit0.gross_profit, 314.46);
  eq('expenses delta 75.50',
    profit.total_expenses - profit0.total_expenses, 75.50);
  eq('net delta 238.96', profit.net_profit - profit0.net_profit, 238.96);

  // تقفيل وردية بالمعدود نفسه + إعادة تقفيل متداخلة مرفوضة
  const close = await call('reports:closeShift', { counted: 2719.50,
    from: dayStart, to: new Date(Date.now() + 60000).toISOString() });
  check('shift close', close.success !== false && (close.id > 0 || close.expected !== undefined),
    JSON.stringify(close));
  const closeAgain = await call('reports:closeShift', { counted: 2719.50,
    from: dayStart, to: new Date(Date.now() + 60000).toISOString() });
  check('overlapping re-close refused', closeAgain.success === false,
    JSON.stringify(closeAgain));

  // نسخة احتياطية ثم استعادة على نسخة نظيفة (ملف جديد)
  const made = await call('backup:createManual');
  check('manual backup refused in training by design',
    made.success === false && String(made.message).includes('التدريب'),
    JSON.stringify(made));
  await db.backup(backupPath);
  check('backup file exists', fs.existsSync(backupPath));
  const cleanDir = path.join(tempDir, 'clean-restore');
  fs.mkdirSync(cleanDir, { recursive: true });
  const cleanPath = path.join(cleanDir, 'pharmacy.db');
  fs.copyFileSync(backupPath, cleanPath);
  const clean = new Database(cleanPath, { readonly: true });
  check('clean integrity ok', clean.pragma('integrity_check', { simple: true }) === 'ok');
  const cleanDrawer = clean.prepare(
    "SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount " +
    "ELSE -amount END),0) AS v FROM cashbox_transactions").get().v;
  eq('clean drawer 2719.50', cleanDrawer, 2719.50);
  eq('clean stock 85', clean.prepare(
    'SELECT quantity q FROM batches WHERE medicine_id=?').get(med.id).q, 85);
  clean.close();


  // عيبا كريم في هذه الجولة (بعد المطابقة، لا يغيّران أرقامها):
  // 1) كسر قرش في تقسيم الدفع يُرفض لا يُقرَّب صامتًا.
  const fracSplit = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    paidCash: 25.005, paidCard: 24.995, attempt_key: key('frac-split') });
  check('fraction-of-piaster split refused',
    fracSplit.success === false, JSON.stringify(fracSplit));
  eq('drawer unchanged by refused split', drawer(), 2719.50);
  // 2) نفس مفتاح المحاولة بتصنيف بيع سابق مختلف = طلب مختلف.
  const fpKey = key('fp-backdated');
  const fpSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    paidCash: 50, attempt_key: fpKey });
  check('fingerprint base sale', !!fpSale.saleId, JSON.stringify(fpSale));
  const yesterday = new Date(Date.now() - 86400000);
  const yStr = yesterday.getFullYear() + '-' +
    String(yesterday.getMonth() + 1).padStart(2, '0') + '-' +
    String(yesterday.getDate()).padStart(2, '0');
  const fpReplay = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    paidCash: 50, attempt_key: fpKey,
    backdated: { saleDate: yStr, reason: 'بيع سابق 152',
      moneyLocation: 'previous_closing' } });
  check('same key backdated replay refused as different',
    fpReplay.success === false, JSON.stringify(fpReplay));
  eq('drawer only base sale added', drawer(), 2769.50);

  console.log('\nphase152: ' + (checks - failures) + '/' + checks);
  db.close();
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
