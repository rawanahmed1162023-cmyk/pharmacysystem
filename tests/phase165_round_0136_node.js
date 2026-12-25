'use strict';
// phase165 جولة 2026-12-25 01:36: افتتاحي بعد سداد لا يسرق
// دفعة سابقة (مورد وعميل)، جرد بعد إعدام صفرية القيمة،
// فواصل أرقام الاستيراد العربية والأوروبية.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase164-'));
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
    getVersion: () => '2.19.44-test',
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
const dbPath = path.join(
  appData, 'pharmacysystem-training', 'pharmacy.db');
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

let seq = 0;
const key = (n) => 'p165-' + n + '-' + (++seq);
const { buildXlsx } = require(path.join(REPO, 'xlsx.js'));
const INDEX_HTML = fs.readFileSync(
  path.join(REPO, 'index.html'), 'utf8');
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const __exports = {};
eval(sliceBetween(INDEX_HTML,
  'function parseCsvText(', 'function readTextFile(') +
  '\n;__exports.csvRowsToMedicines = csvRowsToMedicines;');

async function main() {
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  await call('treasury:addManual', {
    direction: 'in', amount: 20000, notes: 'عهدة اختبار',
    attempt_key: key('float') });

  // 1) مورد: فاتورة 100×37.43 سُددت إنستا باي، ثم افتتاحي
  // 10,000 ثم عكسه: لا مستحق وهمي ولا دفع ثانٍ.
  const sup = await call('suppliers:add', {
    name: 'مورد 165', phone: '0100165', attempt_key: key('sup') });
  const med = await call('medicines:add', {
    name: 'دواء 165', barcode: 'P165-1', selling_price: 50,
    min_stock: 0, attempt_key: key('med') });
  const buy = await call('purchases:complete', {
    supplierId: sup.id, paidNow: 0, paymentMethod: 'cash',
    invoiceNumber: 'INV165', attempt_key: key('buy'),
    items: [{ medicineId: med.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B165', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 50 }] });
  check('purchase 3743', buy.success === true, JSON.stringify(buy));
  const pay = await call('suppliers:pay', {
    supplierId: sup.id, amount: 3743, paymentMethod: 'instapay',
    recipientNumber: '01001234567', attempt_key: key('pay') });
  check('pay 3743', pay.success === true, JSON.stringify(pay));
  const opening = await call('opening:addBalance', {
    kind: 'supplier', partyId: sup.id, amount: 10000,
    ledgerDate: '2026-01-05', note: 'دفتر', attempt_key: key('op') });
  check('opening after payment', opening.success === true,
    JSON.stringify(opening));
  const detRaw = await call('purchases:getDetails', buy.purchaseId);
  const det = detRaw.purchase || detRaw;
  eq('paid invoice stays closed', det && det.due_amount, 0);
  const rev = await call('opening:reverseBalance', {
    openingId: opening.id, reason: 'قيد مكرر' });
  eq('opening reversed in full', rev.reversedAmount, 10000);
  const supAll = await call('suppliers:getAll');
  const supRow = (Array.isArray(supAll) ? supAll : supAll.suppliers)
    .find((s) => s.id === sup.id);
  eq('supplier balance 0 after reversal', supRow.balance_due, 0);
  const payAgain = await call('suppliers:pay', {
    supplierId: sup.id, amount: 3743, paymentMethod: 'instapay',
    recipientNumber: '01001234567', attempt_key: key('pay2') });
  check('second payment refused', payAgain.success === false,
    JSON.stringify(payAgain));

  // مرتجع بعد افتتاحي لاحق: الفاتورة مسددة فالفائض يرد.
  const sup2 = await call('suppliers:add', {
    name: 'مورد 165ب', phone: '0101165', attempt_key: key('sup2') });
  const med2 = await call('medicines:add', {
    name: 'دواء 165ب', barcode: 'P165-2', selling_price: 50,
    min_stock: 0, attempt_key: key('med2') });
  const buy2 = await call('purchases:complete', {
    supplierId: sup2.id, paidNow: 0, paymentMethod: 'cash',
    invoiceNumber: 'INV165B', attempt_key: key('buy2'),
    items: [{ medicineId: med2.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B165B', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 50 }] });
  await call('suppliers:pay', {
    supplierId: sup2.id, amount: 3743, paymentMethod: 'card',
    attempt_key: key('payB') });
  await call('opening:addBalance', {
    kind: 'supplier', partyId: sup2.id, amount: 10000,
    ledgerDate: '2026-01-05', note: 'دفتر', attempt_key: key('opB') });
  const item2 = one(
    'SELECT * FROM purchase_items WHERE purchase_id = ?',
    buy2.purchaseId);
  const ret = await call('purchases:return', {
    purchaseId: buy2.purchaseId, reason: 'مرتجع اختبار',
    refundMethod: 'instapay', attempt_key: key('ret'),
    items: [{ purchaseItemId: item2.id, quantity: 20 }] });
  check('return accepted', ret.success === true, JSON.stringify(ret));
  eq('return surplus refunded 748.60', ret.instapayRefund, 748.60);
  eq('return due offset 0', ret.dueOffset, 0);

  // 2) عميل مرآة: آجل 500 حُصّل، ثم افتتاحي 1,000 ثم عكسه.
  const cust = await call('customers:add', {
    name: 'عميل 165', phone: '0102165', attempt_key: key('cust') });
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }],
    paidDeferred: 500, customerId: cust.id, attempt_key: key('sale') });
  check('credit sale', !!sale.saleId, JSON.stringify(sale));
  const collect = await call('customers:recordPayment', {
    customerId: cust.id, amount: 500, paymentMethod: 'cash',
    attempt_key: key('collect') });
  check('collect 500', collect.success === true,
    JSON.stringify(collect));
  const custOpening = await call('opening:addBalance', {
    kind: 'customer', partyId: cust.id, amount: 1000,
    ledgerDate: '2026-01-05', note: 'دفتر', attempt_key: key('cop') });
  const custRev = await call('opening:reverseBalance', {
    openingId: custOpening.id, reason: 'قيد مكرر' });
  eq('customer opening reversed in full', custRev.reversedAmount, 1000);
  const custAll = await call('customers:getAll');
  const custRow = (Array.isArray(custAll) ? custAll : custAll.customers)
    .find((c) => c.id === cust.id);
  eq('customer balance 0', custRow.balance, 0);
  const collectAgain = await call('customers:recordPayment', {
    customerId: cust.id, amount: 500, paymentMethod: 'cash',
    attempt_key: key('collect2') });
  check('second collection refused', collectAgain.success === false,
    JSON.stringify(collectAgain));

  // 3) جرد بعد إعدام: رجوع صفرية القيمة لا قيمة مضاعفة.
  const med3 = await call('medicines:add', {
    name: 'دواء 165ج', barcode: 'P165-3', selling_price: 50,
    min_stock: 0, attempt_key: key('med3') });
  await call('purchases:complete', {
    supplierId: sup.id, paidNow: 3743, paymentMethod: 'cash',
    invoiceNumber: 'INV165C', attempt_key: key('buy3'),
    items: [{ medicineId: med3.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B165C', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 50 }] });
  const batch3 = one(
    'SELECT * FROM batches WHERE medicine_id = ?', med3.id);
  await call('batches:recall',
    { batchId: batch3.id, reason: 'تلف ثلاجة' });
  const loss = await call('batches:writeDownLoss',
    { batchId: batch3.id, reason: 'تلف مثبت' });
  eq('loss 374300 cents', loss.lossCents, 374300);
  await call('batches:disposeLoss',
    { batchId: batch3.id, reason: 'محضر إعدام' });
  const preview = await call('inventory:previewCount', {
    batchId: batch3.id, countedQuantity: 100 });
  eq('preview adjustment 0 after disposal',
    preview.adjustmentValueCents, 0);
  const count = await call('inventory:adjust', {
    batchId: batch3.id, countedQuantity: 100,
    expectedSystemQuantity: 0, reason: 'وجدتها في الجرد' });
  check('count accepted', count.success === true,
    JSON.stringify(count));
  eq('count adjustment 0 not 748600', count.adjustmentValueCents, 0);
  const batch3After = one(
    'SELECT * FROM batches WHERE id = ?', batch3.id);
  eq('resurrected qty zero-cost', batch3After.zero_cost_quantity, 100);

  // 4) فواصل الاستيراد: عربية وأوروبية وملتبس مرفوض.
  const importCsv = async (name, selling, purchase) => {
    const medicines = __exports.csvRowsToMedicines(
      'name;selling_price;purchase_price\n' +
      name + ';' + selling + ';' + purchase);
    return call('medicines:import', medicines, {});
  };
  const imp1 = await importCsv('دواء فواصل أ', '١٬٢٥٠٫٥٠', '٩٨٧٫٦٥');
  check('arabic thousands imports',
    imp1.inserted === 1, JSON.stringify(imp1));
  const impRow = one(
    "SELECT * FROM medicines WHERE name = 'دواء فواصل أ'");
  eq('arabic selling 1250.50', impRow.selling_price, 1250.50);
  const imp2 = await importCsv('دواء فواصل ب', '12,50', '8,25');
  check('decimal comma imports',
    imp2.inserted === 1, JSON.stringify(imp2));
  const imp3 = await importCsv('دواء فواصل ج', '1,00,000', '8');
  check('ambiguous stays row error',
    imp3.inserted === 0 && imp3.errors.length === 1, JSON.stringify(imp3));
  const xlsx = buildXlsx([{ name: 'أدوية', rows: [
    ['name', 'barcode', 'selling_price', 'purchase_price'],
    ['دواء فواصل د', '1,000', '1,250.50', '987.65']] }]).toString('base64');
  const imp4 = await call('medicines:importXlsx', xlsx);
  check('xlsx thousands imports',
    imp4.inserted === 1, JSON.stringify(imp4));
  const imp4Row = one(
    "SELECT * FROM medicines WHERE name = 'دواء فواصل د'");
  eq('xlsx selling 1250.50', imp4Row.selling_price, 1250.50);
  check('barcode comma kept', imp4Row.barcode === '1,000',
    JSON.stringify(imp4Row));

  // 5) بوابة كريم: افتتاحي ثم دفعة/تحصيل بعده مباشرة
  // (الثانية نفسها غالبًا) يخصص للافتتاحي أولًا.
  const sup3 = await call('suppliers:add', {
    name: 'مورد 165ج', phone: '0103165', attempt_key: key('sup3') });
  const buy4 = await call('purchases:complete', {
    supplierId: sup3.id, paidNow: 0, paymentMethod: 'cash',
    invoiceNumber: 'INV165D', attempt_key: key('buy4'),
    items: [{ medicineId: med.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B165D', expiryDate: '2028-06-01',
      purchasePrice: 1, sellingPrice: 50 }] });
  const opening3 = await call('opening:addBalance', {
    kind: 'supplier', partyId: sup3.id, amount: 100,
    ledgerDate: '2026-01-05', note: 'دفتر', attempt_key: key('op3') });
  await call('suppliers:pay', {
    supplierId: sup3.id, amount: 100, paymentMethod: 'instapay',
    recipientNumber: '01001234567', attempt_key: key('pay3') });
  const det4Raw = await call('purchases:getDetails', buy4.purchaseId);
  const det4 = det4Raw.purchase || det4Raw;
  eq('payment after opening leaves invoice due 100',
    det4 && det4.due_amount, 100);
  const rev3 = await call('opening:reverseBalance', {
    openingId: opening3.id, reason: 'اختبار' });
  check('paid opening has no remainder to reverse',
    rev3.success === false, JSON.stringify(rev3));

  const cust2 = await call('customers:add', {
    name: 'عميل 165ب', phone: '0104165', attempt_key: key('cust2') });
  await call('sales:complete', {
    items: [{ id: med.id, quantity: 2, unit: 'box' }],
    paidDeferred: 100, customerId: cust2.id, attempt_key: key('sale2') });
  const custOpening2 = await call('opening:addBalance', {
    kind: 'customer', partyId: cust2.id, amount: 100,
    ledgerDate: '2026-01-05', note: 'دفتر', attempt_key: key('cop2') });
  await call('customers:recordPayment', {
    customerId: cust2.id, amount: 100, paymentMethod: 'cash',
    attempt_key: key('collect3') });
  const custRev2 = await call('opening:reverseBalance', {
    openingId: custOpening2.id, reason: 'اختبار' });
  check('collected opening has no remainder to reverse',
    custRev2.success === false, JSON.stringify(custRev2));
  const cust2All = await call('customers:getAll');
  const cust2Row = (Array.isArray(cust2All)
    ? cust2All : cust2All.customers).find((c) => c.id === cust2.id);
  eq('customer2 balance still 100 (sale)', cust2Row.balance, 100);

  // 6) بوابة حازم: معدوم 60 وفائض جرد 100 = 60 صفرية
  // + 40 مقيّمة بتسوية 1,497.20 لا صفر.
  const med4 = await call('medicines:add', {
    name: 'دواء 165د', barcode: 'P165-4', selling_price: 50,
    min_stock: 0, attempt_key: key('med4') });
  await call('purchases:complete', {
    supplierId: sup.id, paidNow: 3743, paymentMethod: 'cash',
    invoiceNumber: 'INV165E', attempt_key: key('buy5'),
    items: [{ medicineId: med4.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B165E', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 50 }] });
  const batch4 = one(
    'SELECT * FROM batches WHERE medicine_id = ?', med4.id);
  const shrink = await call('inventory:adjust', {
    batchId: batch4.id, countedQuantity: 60,
    expectedSystemQuantity: 100, reason: 'عجز جرد' });
  check('shrinkage count to 60', shrink.success === true,
    JSON.stringify(shrink));
  await call('batches:recall',
    { batchId: batch4.id, reason: 'تلف' });
  await call('batches:writeDownLoss',
    { batchId: batch4.id, reason: 'تلف مثبت' });
  await call('batches:disposeLoss',
    { batchId: batch4.id, reason: 'محضر إعدام' });
  const preview4 = await call('inventory:previewCount', {
    batchId: batch4.id, countedQuantity: 100 });
  eq('partial preview 149720', preview4.adjustmentValueCents, 149720);
  const count4 = await call('inventory:adjust', {
    batchId: batch4.id, countedQuantity: 100,
    expectedSystemQuantity: 0, reason: 'جرد شامل' });
  eq('partial count adjustment 149720',
    count4.adjustmentValueCents, 149720);
  const batch4After = one(
    'SELECT * FROM batches WHERE id = ?', batch4.id);
  eq('partial zero qty 60', batch4After.zero_cost_quantity, 60);
  eq('partial cost pool 149720', batch4After.cost_pool_cents, 149720);
  eq('partial received 40', batch4After.received_quantity, 40);
  eq('partial purchase price 37.43',
    Math.round(batch4After.purchase_price * 100), 3743);


  console.log('phase165: ' + (checks - failures) + '/' + checks);
  if (failures) process.exitCode = 1;
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
