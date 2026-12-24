'use strict';
// المرحلة 125: مجموعة ب — أرقام/أسماء/طباعة/أسعار.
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
function rejected(name, result, needle) {
  check(name, result && result.success === false &&
    (!needle || String(result.message).includes(needle)),
    JSON.stringify(result));
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase125-'));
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
let seq = 0;
const key = (name) => 'p124-' + name + '-' + (++seq);

const all = (sql, ...p) => db.prepare(sql).all(...p);
function futureDate(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
}

async function main() {
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  eq('schema user_version stays 5',
    db.pragma('user_version', { simple: true }), 5);

  // ===== لصق رقم واحد صارم (دالة الواجهة المستخرجة) =====
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const normStart = html.indexOf('function normalizeNumberInputText');
  const normEnd = html.indexOf('\n}\n', normStart) + 3;
  eval('global.normalizeNumberInputText = (' +
    html.slice(normStart, normEnd) + ')');
  const pasteStart = html.indexOf('function parsePastedNumberText');
  const pasteEnd = html.indexOf('\n}\n', pasteStart) + 3;
  const parsePastedNumberText = eval(
    '(' + html.slice(pasteStart, pasteEnd) + ')');
  const pasteOk = (text, expected) => {
    const r = parsePastedNumberText(text);
    check('paste ' + text, r && Math.abs(r.value - expected) < 1e-9,
      JSON.stringify(r));
  };
  const pasteBad = (text) => {
    const r = parsePastedNumberText(text);
    check('paste rejects ' + text, r && !!r.error, JSON.stringify(r));
  };
  pasteOk('3,743.00', 3743); pasteOk('1.000,50', 1000.50);
  pasteOk('12,5', 12.5); pasteOk('12 500', 12500);
  pasteOk('٣٧٤٣', 3743); pasteOk('3,743 جنيه', 3743);
  pasteOk('EGP 500', 500); pasteOk('1e3', 1000);
  pasteBad('فاتورة 12 باقي 500'); pasteBad('100 37.43');
  pasteBad('(3743)'); pasteBad('−500'); pasteBad('1,00,000');

  // ===== رحلة بونص 100+10 × 37.43 =====
  const supplier = await call('suppliers:add', {
    name: 'شركة الأمل', phone: '01001234567',
    attempt_key: key('sup') });
  check('supplier', !!supplier.id, JSON.stringify(supplier));
  const dupSupplier = await call('suppliers:add', {
    name: 'شركه الامل', phone: '+20 1001234567',
    attempt_key: key('supdup') });
  rejected('supplier ة/ه + phone duplicate warned', dupSupplier,
    'DUPLICATE');
  const med = await call('medicines:add', {
    name: 'دواء مجموعة ب', arabic_name: 'دواء ب',
    barcode: 'P125-1', selling_price: 45, min_stock: 0,
    strips_per_box: 3, tablets_per_box: 30,
    attempt_key: key('med') });
  check('medicine', !!med.id, JSON.stringify(med));
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: med.id, quantity: 100,
      bonusQuantity: 10, batchNumber: 'B125-1',
      expiryDate: '2028-08-31', purchasePrice: 37.43,
      sellingPrice: 45, expectedSellingPrice: 45,
      sellingPriceEdited: false }],
    notes: '', invoiceNumber: 'P125-1', paidNow: 0,
    paymentMethod: 'cash', attempt_key: key('buy') });
  check('bonus purchase', !!purchase.purchaseId,
    JSON.stringify(purchase));
  eq('due 3743', purchase.due, 3743);
  const batch = one('SELECT * FROM batches WHERE medicine_id=?', med.id);
  eq('stock 110', batch.quantity, 110);
  eq('pool 374300', batch.cost_pool_cents, 374300);

  // ===== بيع بمستلم/باقي + أول طبعة خادمية =====
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' },
            { id: med.id, quantity: 1, unit: 'strip' }],
    paidCash: 60, receivedCash: 200, attempt_key: key('sale') });
  // 45 + 15 = 60
  check('sale 60 received 200', !!sale.saleId, JSON.stringify(sale));
  let saleRow = await call('sales:getById', sale.saleId);
  eq('received saved 200', saleRow.received_cash, 200);
  check('printed_before false first', saleRow.printed_before === false,
    JSON.stringify(saleRow.printed_before));
  const firstPrint = await call('print:logReprint',
    { kind: 'sale', id: sale.saleId });
  check('first print logged first', firstPrint.firstPrint === true,
    JSON.stringify(firstPrint));
  saleRow = await call('sales:getById', sale.saleId);
  check('printed_before true after', saleRow.printed_before === true);
  const secondPrint = await call('print:logReprint',
    { kind: 'sale', id: sale.saleId });
  check('second is reprint', secondPrint.firstPrint === false);
  eq('audit sale_print once', one(
    "SELECT COUNT(*) n FROM audit_log WHERE action='sale_print' " +
    'AND entity_id=?', sale.saleId).n, 1);
  eq('audit sale_reprint once', one(
    "SELECT COUNT(*) n FROM audit_log WHERE action='sale_reprint' " +
    'AND entity_id=?', sale.saleId).n, 1);

  // ===== عميل سميّ بلا هاتف + هاتف عبثي + تأكيد =====
  const cust1 = await call('customers:add', {
    name: 'أحمد محمد', phone: '', attempt_key: key('c1') });
  check('customer phoneless', !!cust1.id, JSON.stringify(cust1));
  const namesake = await call('customers:add', {
    name: 'احمد محمد', phone: '123', attempt_key: key('c2') });
  rejected('namesake junk phone warned', namesake,
    'DUPLICATE_CUSTOMER_CONFIRM');
  const namesakeOk = await call('customers:add', {
    name: 'احمد محمد', phone: '123',
    confirmDuplicateCustomer: true, attempt_key: key('c3') });
  check('namesake confirmed passes', !!namesakeOk.id,
    JSON.stringify(namesakeOk));
  const statement = await call('customers:getStatement',
    { customerId: cust1.id });
  check('statement duplicate flag',
    statement.customer.name_is_duplicate === true,
    JSON.stringify(statement.customer));

  // ===== آجل + تحصيل بمستلم =====
  const deferredSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 2, unit: 'box' }],
    paidCash: 40, paidDeferred: 50, customerId: cust1.id,
    attempt_key: key('deferred') });
  check('deferred sale 90', !!deferredSale.saleId,
    JSON.stringify(deferredSale));
  const payment = await call('customers:recordPayment', {
    customerId: cust1.id, amount: 50, paymentMethod: 'cash',
    notes: '', receivedCash: 200, attempt_key: key('pay') });
  check('payment received 200', !!payment.id, JSON.stringify(payment));
  eq('payment receivedCash', payment.receivedCash, 200);
  const stmt2 = await call('customers:getStatement',
    { customerId: cust1.id });
  const payEntry = stmt2.entries.find(e => e.type === 'payment');
  check('statement payment received + printed_before',
    payEntry && payEntry.received_cash === 200 &&
    payEntry.printed_before === false, JSON.stringify(payEntry));
  const payPrint = await call('print:logReprint',
    { kind: 'customer_payment', id: payment.id });
  check('payment first print', payPrint.firstPrint === true);

  // ===== بحث فواتير عربي و% =====
  const byArabic = await call('sales:getAll',
    { search: 'احمد', limit: 50 });
  check('invoice search ahmed finds deferred',
    Array.isArray(byArabic) &&
    byArabic.some(r => r.id === deferredSale.saleId),
    JSON.stringify(byArabic));
  const byPercent = await call('sales:getAll',
    { search: '%', limit: 50 });
  check('invoice search % literal empty',
    Array.isArray(byPercent) && byPercent.length === 0,
    JSON.stringify(byPercent));
  const byArabicDigits = await call('sales:getAll',
    { search: String(sale.saleId).replace(/\d/g,
        d => '٠١٢٣٤٥٦٧٨٩'[Number(d)]), limit: 50 });
  check('invoice search arabic digits',
    Array.isArray(byArabicDigits) &&
    byArabicDigits.some(r => r.id === sale.saleId),
    JSON.stringify(byArabicDigits));

  // ===== أسعار: رفع عادي + حارس إصبع + تدقيق موحد =====
  const medNow = one('SELECT * FROM medicines WHERE id=?', med.id);
  const raise = await call('medicines:update', {
    id: med.id, name: medNow.name, arabic_name: medNow.arabic_name,
    barcode: medNow.barcode, selling_price: 52.50,
    min_stock: 0, strips_per_box: 3, tablets_per_box: 30,
    expected_selling_price: 45 });
  check('raise 45->52.50 no confirm needed',
    raise.success === true, JSON.stringify(raise));
  eq('audit price change manual', one(
    "SELECT COUNT(*) n FROM audit_log WHERE " +
    "action='medicine_price_change' AND entity_id=?", med.id).n, 1);
  const jump = await call('medicines:update', {
    id: med.id, name: medNow.name, arabic_name: medNow.arabic_name,
    barcode: medNow.barcode, selling_price: 525,
    min_stock: 0, strips_per_box: 3, tablets_per_box: 30,
    expected_selling_price: 52.50 });
  rejected('525 finger guard', jump, 'PRICE_CONFIRM_REQUIRED');
  const under = await call('medicines:update', {
    id: med.id, name: medNow.name, arabic_name: medNow.arabic_name,
    barcode: medNow.barcode, selling_price: 5.25,
    min_stock: 0, strips_per_box: 3, tablets_per_box: 30,
    expected_selling_price: 52.50 });
  rejected('5.25 under effective cost 34.03 guard', under,
    'PRICE_CONFIRM_REQUIRED');
  check('under guard names cost',
    String(under.message).includes('34.03'), under.message);
  const stale = await call('medicines:update', {
    id: med.id, name: medNow.name, arabic_name: medNow.arabic_name,
    barcode: medNow.barcode, selling_price: 60,
    min_stock: 0, strips_per_box: 3, tablets_per_box: 30,
    expected_selling_price: 45 });
  rejected('stale edit form stands', stale, 'PRICE_STALE');
  eq('price still 52.50', one(
    'SELECT selling_price p FROM medicines WHERE id=?', med.id).p,
    52.50);

  // ===== استيراد اختلاف بلا تطبيق =====
  const imported = await call('medicines:import', [{
    name: 'دواء مجموعة ب', barcode: 'P125-1',
    selling_price: 55, purchase_price: 40, source_row: 2 }], null);
  check('import inserted 0', imported.inserted === 0,
    JSON.stringify(imported));
  check('import price diff 52.50->55 listed',
    imported.priceDifferenceCount === 1 &&
    imported.priceDifferences[0].existingPrice === 52.50 &&
    imported.priceDifferences[0].filePrice === 55,
    JSON.stringify(imported.priceDifferences));
  eq('import did not apply price', one(
    'SELECT selling_price p FROM medicines WHERE id=?', med.id).p,
    52.50);

  // ===== سلة شراء قديمة: غير معدّل يأخذ الحالي =====
  const refreshed = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: med.id, quantity: 10,
      bonusQuantity: 0, batchNumber: 'B125-2',
      expiryDate: '2028-08-31', purchasePrice: 40,
      sellingPrice: 45, expectedSellingPrice: 45,
      sellingPriceEdited: false }],
    notes: '', invoiceNumber: 'P125-2', paidNow: 400,
    paymentMethod: 'cash', attempt_key: key('buy2') });
  check('stale cart purchase completes', !!refreshed.purchaseId,
    JSON.stringify(refreshed));
  check('refreshed named 45->52.50',
    Array.isArray(refreshed.sellingPriceRefreshed) &&
    refreshed.sellingPriceRefreshed.length === 1,
    JSON.stringify(refreshed.sellingPriceRefreshed));
  eq('shelf price not overwritten 52.50', one(
    'SELECT selling_price p FROM medicines WHERE id=?', med.id).p,
    52.50);

  // ===== صلاحية إضافة فقط لا تسعّر =====
  const cashier = await call('users:create', {
    username: 'cashier125', displayName: 'كاشير 125',
    role: 'morning', password: 'cashier125pass' });
  check('cashier created', cashier.success === true,
    JSON.stringify(cashier));
  const users = await call('users:list');
  const cashierRow = (Array.isArray(users) ? users : users.users)
    .find(u => u.username === 'cashier125');
  await call('users:setPermissions', {
    id: cashierRow.id,
    add: ['medicines:add', 'customers:view'],
    remove: ['suppliers:view'] });
  await call('auth:logout');
  await call('auth:login',
    { username: 'cashier125', password: 'cashier125pass' });
  const addOnlyUpdate = await call('medicines:update', {
    id: med.id, name: medNow.name, arabic_name: medNow.arabic_name,
    barcode: medNow.barcode, selling_price: 35,
    min_stock: 0, strips_per_box: 3, tablets_per_box: 30,
    expected_selling_price: 52.50 });
  rejected('add-only cannot cut price 52.50->35', addOnlyUpdate,
    'تغيير سعر البيع');
  const suppliersHidden = await call('suppliers:getAll');
  const supRow = (Array.isArray(suppliersHidden)
    ? suppliersHidden : []).find(r => r.id === supplier.id);
  check('supplier details hidden for purchases-only',
    supRow && supRow.details_hidden === true &&
    !supRow.phone && !supRow.balance_due,
    JSON.stringify(supRow));
  await call('auth:logout');
  await call('auth:login',
    { username: 'demo', password: 'demo1234' });

  // ===== مرتجع أول طبعة =====
  const saleItemRow = one(
    'SELECT id FROM sale_items WHERE sale_id=? AND unit=0',
    sale.saleId);
  const ret = await call('sales:return', {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItemRow.id, quantity: 1,
      unit: 'box' }],
    reason: 'اختبار مجموعة ب', refundMethod: 'cash',
    attempt_key: key('return') });
  check('return completes', !!ret.returnId, JSON.stringify(ret));
  const retPrint = await call('sales:getReturnPrint', ret.returnId);
  check('return printed_before false',
    retPrint.printed_before === false, JSON.stringify(retPrint));
  const retFirst = await call('print:logReprint',
    { kind: 'sale_return', id: ret.returnId });
  check('return first print', retFirst.firstPrint === true);

  console.log('phase125 checks=' + checks +
    ' failures=' + failures);
  if (failures) process.exitCode = 1;
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
