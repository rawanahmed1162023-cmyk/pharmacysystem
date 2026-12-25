'use strict';
// المرحلة 174: جولة 2026-12-25 14:39 — امتصاص
// مرتجع الشراء يشمل أساس الفرط المفتوح، سطر بونص بسعر
// مختلف بقرش يدخل المجمع، حد نواقص لا يدهس صفرًا
// مقصودًا، ملاحظات فاتورة الشراء ظاهرة، وافتتاحي بلا
// أرقام مدفوع متناقضة.
// ومرتجع فرط بعد إثبات التلف لا يبعث أساس العلبة.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
let checks = 0;
let failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  } else {
    console.log('ok - ' + name);
  }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase174-'));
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
    setPath: (name, value) => { paths[name] = value; },
    getPath: (name) => paths[name] || tempDir,
    getVersion: () => 'phase174-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {} },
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
const db = new Database(path.join(
  appData, 'pharmacysystem-training', 'pharmacy.db'));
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
const one = (sql, ...params) => db.prepare(sql).get(...params);
const eq = (name, actual, expected) => check(name,
  Math.abs(Number(actual) - Number(expected)) < 0.005,
  'expected ' + expected + ' got ' + actual);
let keySeq = 0;
const key = (label) => 'phase174-' + label + '-' + (++keySeq);

async function main() {
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const indexJs = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
  // أسطح العرض: ملاحظات الفاتورة وحد النواقص والنسخ
  check('statement purchase notes rendered',
    html.includes("(entry.notes ? ' — ' + entry.notes : '');"));
  check('no entry.note mismatch remains',
    !html.includes('entry.note ?'));
  check('min stock defaults shown in purchase success',
    (html.match(/minStockDefaultsAlertText\(result\.minStockDefaults\)/g) || []).length === 3);
  check('print purchase notes row present',
    html.includes('printPurchaseNotesRow') &&
    html.includes('printPurchaseOpeningRow'));
  check('manual backup name has seconds',
    indexJs.includes("'pharmacy-backup-' + backupTimestamp() + '.db'"));
  check('restore identity stats source file',
    !indexJs.includes('statPath'));
  check('restore audit carries money lines',
    indexJs.includes('restoreMoneyAuditSuffix(operation)'));

  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  await call('treasury:addManual', {
    direction: 'in', amount: 100000,
    notes: 'عهدة اختبار 174', attempt_key: key('float')
  });
  const supplier = await call('suppliers:add', {
    name: 'مورد 174', phone: '0100174', attempt_key: key('sup')
  });
  check('supplier', !!supplier.id, JSON.stringify(supplier));

  let seq = 0;
  async function makeMed(name, sellingPrice, extra) {
    const med = await call('medicines:add', {
      name, barcode: 'P174-' + (++seq),
      selling_price: sellingPrice, min_stock: 0,
      attempt_key: key('med'), ...(extra || {})
    });
    check('medicine ' + name, !!med.id, JSON.stringify(med));
    return med;
  }
  async function buy(med, quantity, bonusQuantity, purchasePrice,
      sellingPrice, paidNow, name, itemsOverride, extra) {
    const result = await call('purchases:complete', {
      supplierId: supplier.id,
      items: itemsOverride || [{
        medicineId: med.id, quantity, bonusQuantity,
        batchNumber: 'B174-' + name, expiryDate: '2028-06-01',
        purchasePrice, sellingPrice
      }],
      notes: '', invoiceNumber: 'P174-' + name,
      paidNow, paymentMethod: 'cash', attempt_key: key(name),
      ...(extra || {})
    });
    check('purchase ' + name, result.success === true,
      JSON.stringify(result));
    return result;
  }
  const batchOf = (purchaseId) => one(
    'SELECT b.* FROM batches b JOIN purchase_items pi ' +
    'ON pi.batch_id=b.id WHERE pi.purchase_id=? ORDER BY pi.id',
    purchaseId);
  const itemOf = (purchaseId) => one(
    'SELECT * FROM purchase_items WHERE purchase_id=? ORDER BY id',
    purchaseId);
  const basis = (batch) =>
    (batch.cost_pool_cents || 0) - (batch.cost_out_cents || 0);
  const openedBasisTotal = (medicineId) => db.prepare(
    'SELECT * FROM opened_stock WHERE medicine_id=? ' +
    'AND strips_remaining>0').all(medicineId)
    .reduce((sum, lot) => sum + Math.max(0,
      (lot.box_cost_cents || 0) - (lot.cost_out_cents || 0)), 0);

  // ===== بونص + فرط: رجوع المقفل كله بخصم كامل =====
  const med = await makeMed('دواء بونص فرط 174', 50,
    { strips_per_box: 3 });
  const bought = await buy(med, 100, 10, 37.43, 50, 0, 'core');
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }],
    paidCash: 500, attempt_key: key('sale10')
  });
  check('sale 10 boxes', !!sale.saleId, JSON.stringify(sale));
  const saleItem = one(
    'SELECT id FROM sale_items WHERE sale_id=?', sale.saleId);
  const saleReturn = await call('sales:return', {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItem.id, quantity: 30, unit: 'strip' }],
    reason: 'رجوع بالفرط 174', requestKey: key('sret')
  });
  check('sale return as strips', saleReturn.success === true,
    JSON.stringify(saleReturn));
  eq('opened basis 34027 before purchase return',
    openedBasisTotal(med.id), 34027);
  eq('closed basis 340273 before purchase return',
    basis(batchOf(bought.purchaseId)), 340273);
  const item = itemOf(bought.purchaseId);
  const preview = await call('purchases:previewReturn', {
    purchaseId: bought.purchaseId,
    items: [{ purchaseItemId: item.id, quantity: 100 }],
    reason: 'مرتجع مقفل 174', refund_method: 'cash',
    supplierDeduction: 3743, attempt_key: key('prev')
  });
  check('preview success', preview.success === true,
    JSON.stringify(preview));
  eq('preview pnl 0 not phantom 340.27', preview.settlementPnl, 0);
  const ret = await call('purchases:return', {
    purchaseId: bought.purchaseId,
    items: [{ purchaseItemId: item.id, quantity: 100 }],
    reason: 'مرتجع مقفل 174', refund_method: 'cash',
    supplierDeduction: 3743, attempt_key: key('ret')
  });
  check('purchase return success', ret.success === true,
    JSON.stringify(ret));
  eq('settlement pnl 0', ret.settlementPnl, 0);
  eq('opened basis absorbed to 0', openedBasisTotal(med.id), 0);
  eq('closed basis 0', basis(batchOf(bought.purchaseId)), 0);
  const archive = await call('medicines:archiveInfo', med.id);
  eq('archive value 0 after absorption', archive.purchase_value, 0);

  // عكس المرتجع يعيد الأساس للمقفل والفرط معًا
  const retItem = one(
    'SELECT id FROM purchase_return_items WHERE purchase_return_id=?',
    ret.returnId);
  const reversal = await call('purchases:reverseReturn', {
    returnId: ret.returnId,
    items: [{ returnItemId: retItem.id, quantity: 100 }],
    reason: 'عكس مرتجع 174', attempt_key: key('rev')
  });
  check('reversal success', reversal.success === true,
    JSON.stringify(reversal));
  eq('closed basis restored 340273',
    basis(batchOf(bought.purchaseId)), 340273);
  eq('opened basis restored 34027', openedBasisTotal(med.id), 34027);
  // بيع شريط بعد العكس بتكلفته الموحدة لا صفرًا ولا قفزة
  const stripSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'strip' }],
    attempt_key: key('strip')
  });
  check('strip sale after reversal', !!stripSale.saleId,
    JSON.stringify(stripSale));
  const stripCost = one(
    'SELECT unit_cost FROM sale_items WHERE sale_id=?',
    stripSale.saleId);
  check('strip cost approx 11.34', Math.abs(
    stripCost.unit_cost - 3743 / 110 / 3) < 0.02,
    String(stripCost.unit_cost));

  // ===== رجوع جزئي 90 مع فرط: أساس موحد على 20 مكافئ =====
  const med2 = await makeMed('دواء بونص فرط جزئي 174', 50,
    { strips_per_box: 3 });
  const bought2 = await buy(med2, 100, 10, 37.43, 50, 0, 'partial');
  const sale2 = await call('sales:complete', {
    items: [{ id: med2.id, quantity: 10, unit: 'box' }],
    paidCash: 500, attempt_key: key('sale10b')
  });
  const saleItem2 = one(
    'SELECT id FROM sale_items WHERE sale_id=?', sale2.saleId);
  await call('sales:return', {
    saleId: sale2.saleId,
    items: [{ saleItemId: saleItem2.id, quantity: 30, unit: 'strip' }],
    reason: 'رجوع بالفرط جزئي', requestKey: key('sret2')
  });
  const ret2 = await call('purchases:return', {
    purchaseId: bought2.purchaseId,
    items: [{ purchaseItemId: itemOf(bought2.purchaseId).id,
      quantity: 90 }],
    reason: 'مرتجع جزئي 174', refund_method: 'cash',
    supplierDeduction: 3368.70, attempt_key: key('ret2')
  });
  check('partial return success', ret2.success === true,
    JSON.stringify(ret2));
  eq('partial pnl 0', ret2.settlementPnl, 0);
  eq('partial total basis 37430',
    basis(batchOf(bought2.purchaseId)) + openedBasisTotal(med2.id),
    37430);
  check('partial closed unit approx 18.715', Math.abs(
    basis(batchOf(bought2.purchaseId)) / 10 / 100 - 18.715) < 0.02,
    String(basis(batchOf(bought2.purchaseId))));

  // ===== سطر بونص بسعر مختلف بقرش يدخل المجمع =====
  const med3 = await makeMed('دواء بونص قرش 174', 50);
  const bought3 = await buy(med3, 0, 0, 37.43, 50, 0, 'piaster', [
    { medicineId: med3.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B174-far', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 50 },
    { medicineId: med3.id, quantity: 0, bonusQuantity: 10,
      batchNumber: 'B174-near', expiryDate: '2027-06-01',
      purchasePrice: 37.44, sellingPrice: 50 }
  ]);
  const batches3 = db.prepare(
    'SELECT b.* FROM batches b JOIN purchase_items pi ' +
    'ON pi.batch_id=b.id WHERE pi.purchase_id=? ORDER BY pi.id'
  ).all(bought3.purchaseId);
  eq('piaster bonus pool total 374300',
    batches3.reduce((sum, b) => sum + (b.cost_pool_cents || 0), 0),
    374300);
  eq('piaster bonus batch not zero cost',
    batches3[1].zero_cost_quantity, 0);
  check('piaster bonus batch pool positive',
    batches3[1].cost_pool_cents > 30000,
    String(batches3[1].cost_pool_cents));

  // بونص مع سعرين مدفوعين: رفض صريح لا صفر صامت
  const med4 = await makeMed('دواء بونص سعرين 174', 50);
  const ambiguous = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [
      { medicineId: med4.id, quantity: 50, bonusQuantity: 0,
        batchNumber: 'B174-a', expiryDate: '2028-06-01',
        purchasePrice: 37.43, sellingPrice: 50 },
      { medicineId: med4.id, quantity: 50, bonusQuantity: 0,
        batchNumber: 'B174-b', expiryDate: '2028-07-01',
        purchasePrice: 38.00, sellingPrice: 50 },
      { medicineId: med4.id, quantity: 0, bonusQuantity: 10,
        batchNumber: 'B174-c', expiryDate: '2027-06-01',
        purchasePrice: 37.44, sellingPrice: 50 }
    ],
    notes: '', invoiceNumber: 'P174-amb', paidNow: 0,
    paymentMethod: 'cash', attempt_key: key('amb')
  });
  check('ambiguous bonus price refused explicitly',
    ambiguous.success === false &&
    String(ambiguous.message).includes('وحّد سعر سطر البونص'),
    JSON.stringify(ambiguous));

  // ===== حد النواقص: صفر يدوي مقصود لا يُدهس =====
  const med5 = await makeMed('دواء حد صفر يدوي 174', 50);
  const bought5 = await buy(med5, 100, 0, 30, 50, 0, 'minzero');
  eq('manual zero min stock kept',
    one('SELECT min_stock FROM medicines WHERE id=?', med5.id)
      .min_stock, 0);
  check('no min stock default reported',
    !(bought5.minStockDefaults || []).length,
    JSON.stringify(bought5.minStockDefaults));
  // صنف دليل (بلا إضافة يدوية): يُضبط ويُعلن
  const dirMedId = Number(db.prepare(
    'INSERT INTO medicines (name, barcode, selling_price, ' +
    'min_stock) VALUES (?, ?, 50, 0)')
    .run('دواء دليل 174', 'P174-DIR').lastInsertRowid);
  const bought6 = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: dirMedId, quantity: 100,
      bonusQuantity: 0, batchNumber: 'B174-dir',
      expiryDate: '2028-06-01', purchasePrice: 30,
      sellingPrice: 50 }],
    notes: '', invoiceNumber: 'P174-dir', paidNow: 0,
    paymentMethod: 'cash', attempt_key: key('dir')
  });
  check('directory purchase success', bought6.success === true,
    JSON.stringify(bought6));
  eq('directory min stock default 25',
    one('SELECT min_stock FROM medicines WHERE id=?', dirMedId)
      .min_stock, 25);
  check('min stock default reported in result',
    (bought6.minStockDefaults || []).length === 1 &&
    bought6.minStockDefaults[0].minStock === 25,
    JSON.stringify(bought6.minStockDefaults));

  // ===== ملاحظات فاتورة إنستا باي ظاهرة ومدققة =====
  const med7 = await makeMed('دواء إنستا 174', 50);
  const bought7 = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: med7.id, quantity: 10, bonusQuantity: 0,
      batchNumber: 'B174-insta', expiryDate: '2028-06-01',
      purchasePrice: 100, sellingPrice: 50 }],
    notes: '', invoiceNumber: 'P174-insta', paidNow: 1000,
    paymentMethod: 'instapay', recipientNumber: '01001740000',
    recipientReference: 'REF174', attempt_key: key('insta')
  });
  check('instapay purchase success', bought7.success === true,
    JSON.stringify(bought7));
  const details7 = await call('purchases:getDetails',
    bought7.purchaseId);
  check('details carry recipient notes',
    String(details7.purchase.notes || '').includes('01001740000'),
    JSON.stringify(details7.purchase.notes));
  const audit7 = one(
    "SELECT details FROM audit_log WHERE action='purchase_create' " +
    'AND entity_id=?', bought7.purchaseId);
  check('audit carries recipient number',
    !!audit7 && audit7.details.includes('01001740000'),
    audit7 && audit7.details);
  const statement = await call('suppliers:getStatement',
    { supplierId: supplier.id });
  const entry7 = (statement.entries || []).find(
    entry => entry.type === 'purchase' &&
      entry.id === bought7.purchaseId);
  check('statement entry carries notes',
    !!entry7 && String(entry7.notes || '').includes('01001740000'),
    JSON.stringify(entry7));

  // ===== افتتاحي: أصفار صريحة لا مدفوع مخترع =====
  const med8 = await makeMed('دواء افتتاحي 174', 50);
  const opening = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: med8.id, quantity: 100,
      bonusQuantity: 0, batchNumber: 'B174-open',
      expiryDate: '2028-06-01', purchasePrice: 480,
      sellingPrice: 50 }],
    notes: '', invoiceNumber: '', paidNow: 0,
    paymentMethod: 'cash', isOpeningStock: true,
    openingCounterpart: 'supplier_due', attempt_key: key('open')
  });
  check('opening purchase success', opening.success === true,
    JSON.stringify(opening));
  const openingDetails = await call('purchases:getDetails',
    opening.purchaseId);
  eq('opening paid_total explicit 0',
    openingDetails.purchase.paid_total, 0);
  eq('opening due explicit 0', openingDetails.purchase.due_amount, 0);
  const all = await call('purchases:getAll', { limit: 50 });
  const openingRow = (Array.isArray(all) ? all : []).find(
    row => row.id === opening.purchaseId);
  check('opening list row explicit zeros',
    !!openingRow && openingRow.paid_total === 0 &&
    openingRow.due_amount === 0, JSON.stringify(openingRow));

  // ===== سطران من نفس التشغيلة: فرطها لا يتضاعف =====
  const med9 = await makeMed('دواء تشغيلة مشتركة 174', 50,
    { strips_per_box: 3 });
  const bought9 = await buy(med9, 100, 10, 37.43, 50, 0, 'shared');
  const sale9 = await call('sales:complete', {
    items: [{ id: med9.id, quantity: 10, unit: 'box' }],
    paidCash: 500, attempt_key: key('sale9')
  });
  const saleItem9 = one(
    'SELECT id FROM sale_items WHERE sale_id=?', sale9.saleId);
  await call('sales:return', {
    saleId: sale9.saleId,
    items: [{ saleItemId: saleItem9.id, quantity: 30, unit: 'strip' }],
    reason: 'رجوع فرط مشترك', requestKey: key('sret9')
  });
  // سطر شراء ثانٍ على نفس التشغيلة بسعر مختلف (بذرة مباشرة
  // كبيانات قديمة): مرتجع السطرين معًا لا يعد الفرط مرتين.
  const batch9 = batchOf(bought9.purchaseId);
  const item9a = itemOf(bought9.purchaseId);
  const item9b = Number(db.prepare(
    'INSERT INTO purchase_items (purchase_id, medicine_id, ' +
    'batch_id, quantity, bonus_quantity, purchase_price, ' +
    'selling_price, expiry_date) VALUES (?, ?, ?, 50, 0, 38, 50, ?)')
    .run(bought9.purchaseId, med9.id, batch9.id,
      '2028-06-01').lastInsertRowid);
  const preview9 = await call('purchases:previewReturn', {
    purchaseId: bought9.purchaseId,
    items: [
      { purchaseItemId: item9a.id, quantity: 60 },
      { purchaseItemId: item9b, quantity: 40 }
    ],
    reason: 'مرتجع سطرين تشغيلة واحدة', refund_method: 'cash',
    supplierDeduction: 3743, attempt_key: key('prev9')
  });
  check('shared batch preview success', preview9.success === true,
    JSON.stringify(preview9));
  eq('shared batch pnl 0 not doubled opened basis',
    preview9.settlementPnl, 0);

  // ترتيب معكوس: غير البونص أولًا وخصم صفر — الأساس
  // كله يمتص في الفرط المتبقي ولا شبح مقفل
  const med10 = await makeMed('دواء تشغيلة معكوسة 174', 50,
    { strips_per_box: 3 });
  const bought10 = await buy(med10, 100, 10, 37.43, 50, 0, 'rev-ord');
  const sale10 = await call('sales:complete', {
    items: [{ id: med10.id, quantity: 10, unit: 'box' }],
    paidCash: 500, attempt_key: key('sale10c')
  });
  const saleItem10 = one(
    'SELECT id FROM sale_items WHERE sale_id=?', sale10.saleId);
  await call('sales:return', {
    saleId: sale10.saleId,
    items: [{ saleItemId: saleItem10.id, quantity: 30, unit: 'strip' }],
    reason: 'رجوع فرط معكوس', requestKey: key('sret10')
  });
  const batch10 = batchOf(bought10.purchaseId);
  const item10a = itemOf(bought10.purchaseId);
  const item10b = Number(db.prepare(
    'INSERT INTO purchase_items (purchase_id, medicine_id, ' +
    'batch_id, quantity, bonus_quantity, purchase_price, ' +
    'selling_price, expiry_date) VALUES (?, ?, ?, 50, 0, 38, 50, ?)')
    .run(bought10.purchaseId, med10.id, batch10.id,
      '2028-06-01').lastInsertRowid);
  const ret10 = await call('purchases:return', {
    purchaseId: bought10.purchaseId,
    items: [
      { purchaseItemId: item10b, quantity: 40 },
      { purchaseItemId: item10a.id, quantity: 60 }
    ],
    reason: 'مرتجع معكوس الترتيب', refund_method: 'cash',
    supplierDeduction: 0, attempt_key: key('ret10')
  });
  check('reversed order return success', ret10.success === true,
    JSON.stringify(ret10));
  eq('reversed order pnl 0', ret10.settlementPnl, 0);
  eq('reversed order closed qty 0',
    batchOf(bought10.purchaseId).quantity, 0);
  eq('reversed order opened carries full basis 374300',
    openedBasisTotal(med10.id), 374300);
  const ret10Items = db.prepare(
    'SELECT id, quantity FROM purchase_return_items ' +
    'WHERE purchase_return_id=? ORDER BY id').all(ret10.returnId);
  const reversal10 = await call('purchases:reverseReturn', {
    returnId: ret10.returnId,
    items: ret10Items.map(row => ({
      returnItemId: row.id, quantity: row.quantity
    })),
    reason: 'عكس معكوس الترتيب', attempt_key: key('rev10')
  });
  check('reversed order reversal success',
    reversal10.success === true, JSON.stringify(reversal10));
  eq('reversal total basis back 374300',
    basis(batchOf(bought10.purchaseId)) +
      openedBasisTotal(med10.id), 374300);

  console.log(checks + ' checks, ' + failures + ' failures');
  if (failures) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
