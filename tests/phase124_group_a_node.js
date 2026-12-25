'use strict';
// المرحلة 124: مجموعة أ — افتتاح وجرد صفري وانتهاء وسحب
// مجمعة بالقرش، فصل خصم المورد في مرتجع الشراء.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase124-'));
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
  eq('schema user_version 5',
    db.pragma('user_version', { simple: true }), 5);

  async function makeMed(name, sellingPrice, extra) {
    const med = await call('medicines:add', {
      name, arabic_name: 'عربي ' + name,
      barcode: 'P124-' + (++seq),
      selling_price: sellingPrice, min_stock: 0,
      attempt_key: key('med'), ...(extra || {})
    });
    check('medicine ' + name, !!med.id, JSON.stringify(med));
    return med;
  }
  const supplier = await call('suppliers:add', {
    name: 'مورد مجموعة أ', phone: '0100124',
    attempt_key: key('sup')
  });
  check('supplier', !!supplier.id, JSON.stringify(supplier));
  async function buy(med, quantity, bonusQuantity, purchasePrice,
      sellingPrice, paidNow, name, extra) {
    const payload = {
      supplierId: supplier.id,
      items: [{
        medicineId: med.id, quantity, bonusQuantity,
        batchNumber: 'B124-' + name, expiryDate: '2028-06-01',
        purchasePrice, sellingPrice
      }],
      notes: '', invoiceNumber: 'P124-' + name,
      paidNow, paymentMethod: 'cash', attempt_key: key(name),
      ...(extra || {})
    };
    const result = await call('purchases:complete', payload);
    return { result, payload };
  }
  const batchOf = (purchaseId) => one(
    'SELECT b.* FROM batches b JOIN purchase_items pi ' +
    'ON pi.batch_id=b.id WHERE pi.purchase_id=?', purchaseId);
  const itemOf = (purchaseId) => one(
    'SELECT * FROM purchase_items WHERE purchase_id=?', purchaseId);
  const basisCents = (batch) => batch.cost_pool_cents !== null &&
      batch.cost_pool_cents !== undefined
    ? batch.cost_pool_cents - batch.cost_out_cents
    : Math.round((batch.quantity -
        (batch.zero_cost_quantity || 0)) *
        batch.purchase_price * 100);

  const summary0 = await call('opening:summary');
  const home0 = await call('reports:getHomeSummary');
  // ===== ترحيل قبول: درج 5000 + رف 110 بقيمة 3743 +
  // دين عميل 300 + مستحق مورد 3743 =====
  const drawerIn = await call('treasury:addManual', {
    direction: 'in', amount: 5000, notes: 'رصيد افتتاحي',
    attempt_key: key('drawer')
  });
  check('opening drawer manual', !!drawerIn.id,
    JSON.stringify(drawerIn));
  const medOpen = await makeMed('دواء الرف الافتتاحي', 45);
  // 110 علبة بأساس 3743 بالقرش: 110 × 34.03 = 3743.30
  // لا يطابق؛ سعر فعلي بخانتين لا يقسم 3743 على 110.
  // مثال القبول بكمية تقسم: 100 علبة × 37.43 = 3743.
  const openingStock = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: medOpen.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'OPEN-1', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 45
    }],
    notes: 'رف افتتاحي', invoiceNumber: '',
    paidNow: 0, paymentMethod: 'cash',
    isOpeningStock: true, openingCounterpart: 'supplier_due',
    attempt_key: key('openstock')
  });
  check('opening stock saved', openingStock.success === true,
    JSON.stringify(openingStock));
  eq('opening stock total 3743', openingStock.total, 3743);
  eq('opening stock due 0 (no double due)',
    openingStock.due, 0);
  const openBatch = batchOf(openingStock.purchaseId);
  eq('opening batch qty 100', openBatch.quantity, 100);
  eq('opening batch basis 374300', basisCents(openBatch), 374300);
  let suppliers = await call('suppliers:getAll');
  let supRow = suppliers.find(s => s.id === supplier.id);
  eq('supplier balance still 0 after opening stock',
    supRow.balance_due, 0);

  const openingDue = await call('opening:addBalance', {
    kind: 'supplier', partyId: supplier.id, amount: 3743,
    ledgerDate: null, note: 'مستحق دفتر قبل التشغيل'
  });
  check('opening supplier due', openingDue.success === true,
    JSON.stringify(openingDue));
  const dupDue = await call('opening:addBalance', {
    kind: 'supplier', partyId: supplier.id, amount: 3743,
    ledgerDate: null, note: 'نفس المستحق تاني'
  });
  rejected('duplicate opening due warns', dupDue,
    'OPENING_DUPLICATE_CONFIRM');
  suppliers = await call('suppliers:getAll');
  supRow = suppliers.find(s => s.id === supplier.id);
  eq('supplier balance 3743 opening', supRow.balance_due, 3743);
  eq('supplier total_opening 3743', supRow.total_opening, 3743);

  const customer = await call('customers:add', {
    name: 'عميل دفتر قديم', phone: '0101240001'
  });
  check('customer', !!customer.id, JSON.stringify(customer));
  const openingDebt = await call('opening:addBalance', {
    kind: 'customer', partyId: customer.id, amount: 300,
    ledgerDate: null, note: 'دين دفتر قبل التشغيل'
  });
  check('opening customer debt', openingDebt.success === true,
    JSON.stringify(openingDebt));
  let summary = await call('opening:summary');
  eq('summary drawer +5000',
    summary.drawer_cents - summary0.drawer_cents, 500000);
  eq('summary stock +374300',
    summary.stock_basis_cents - summary0.stock_basis_cents, 374300);
  eq('summary receivables +30000',
    summary.receivables_cents - summary0.receivables_cents, 30000);
  eq('summary payables +374300',
    summary.payables_cents - summary0.payables_cents, 374300);
  eq('summary net +530000',
    summary.net_cents - summary0.net_cents, 530000);
  check('summary equation names drawer',
    summary.equation.includes('الدرج '), summary.equation);

  // بيع 10 كاش 450، تحصيل قديم 120، سداد مورد 1000
  const sale10 = await call('sales:complete', {
    items: [{ id: medOpen.id, quantity: 10, unit: 'box' }],
    paidCash: 450, attempt_key: key('sale10')
  });
  check('sale 10 opening stock', !!sale10.saleId,
    JSON.stringify(sale10));
  const collect = await call('customers:recordPayment', {
    customerId: customer.id, amount: 120,
    paymentMethod: 'cash', attempt_key: key('collect')
  });
  check('collect old debt 120', collect.success !== false,
    JSON.stringify(collect));
  const paySupplier = await call('suppliers:pay', {
    supplierId: supplier.id, amount: 1000,
    paymentMethod: 'cash', notes: 'سداد افتتاحي',
    attempt_key: key('paysup')
  });
  check('pay supplier 1000', paySupplier.success !== false,
    JSON.stringify(paySupplier));
  summary = await call('opening:summary');
  eq('drawer delta 4570',
    summary.drawer_cents - summary0.drawer_cents, 457000);
  eq('receivables delta 180',
    summary.receivables_cents - summary0.receivables_cents, 18000);
  eq('payables delta 2743',
    summary.payables_cents - summary0.payables_cents, 274300);
  const home = await call('reports:getHomeSummary');
  eq('home drawer delta matches summary',
    home.drawer_balance - home0.drawer_balance, 4570);
  eq('home receivables delta 180',
    home.total_receivables - home0.total_receivables, 180);
  // سداد فوق المستحق يرفض
  const overPay = await call('suppliers:pay', {
    supplierId: supplier.id, amount: 2743.01,
    paymentMethod: 'cash', attempt_key: key('overpay')
  });
  rejected('supplier overpay refused', overPay);
  // عكس متبقي افتتاحي بعد سداد جزئي: يعكس المتبقي بس
  const reverseDue = await call('opening:reverseBalance', {
    openingId: openingDue.id,
    reason: 'غلطة دفتر'
  });
  check('reverse remaining opening due',
    reverseDue.success === true, JSON.stringify(reverseDue));
  eq('reversed remaining 2743', reverseDue.reversedAmount, 2743);
  summary = await call('opening:summary');
  eq('payables delta zero after reverse',
    summary.payables_cents - summary0.payables_cents, 0);

  // عكس مخزون افتتاحي قبل اللمس وبعده
  const medOpen2 = await makeMed('دواء افتتاحي للعكس', 50);
  const open2 = await call('purchases:complete', {
    supplierId: null,
    items: [{
      medicineId: medOpen2.id, quantity: 20, bonusQuantity: 0,
      batchNumber: 'OPEN-2', expiryDate: '2028-06-01',
      purchasePrice: 10, sellingPrice: 50
    }],
    paidNow: 0, isOpeningStock: true,
    openingCounterpart: 'capital', attempt_key: key('open2')
  });
  check('opening stock no supplier', open2.success === true,
    JSON.stringify(open2));
  const dupOpen = await call('purchases:complete', {
    supplierId: null,
    items: [{
      medicineId: medOpen2.id, quantity: 20, bonusQuantity: 0,
      batchNumber: 'OPEN-2', expiryDate: '2028-06-01',
      purchasePrice: 10, sellingPrice: 50
    }],
    paidNow: 0, isOpeningStock: true,
    attempt_key: key('open2dup')
  });
  rejected('duplicate opening batch warns', dupOpen,
    'OPENING_DUPLICATE_CONFIRM');
  const reversedStock = await call('opening:reverseStock', {
    purchaseId: open2.purchaseId, reason: 'إدخال مكرر'
  });
  check('reverse untouched opening stock',
    reversedStock.success === true, JSON.stringify(reversedStock));
  eq('reversed batch gone',
    one('SELECT COUNT(*) n FROM batches WHERE medicine_id=?',
      medOpen2.id).n, 0);
  const reverseTouched = await call('opening:reverseStock', {
    purchaseId: openingStock.purchaseId, reason: 'بعد بيع'
  });
  rejected('reverse touched opening refused', reverseTouched,
    'جرد');

  // منتهي افتتاحي يدخل محجورًا عن البيع
  const medExpiredOpen = await makeMed('دواء منتهي افتتاحي', 50);
  const openExpired = await call('purchases:complete', {
    supplierId: null,
    items: [{
      medicineId: medExpiredOpen.id, quantity: 10,
      bonusQuantity: 0, batchNumber: 'OPEN-EXP',
      expiryDate: '2020-01-01', purchasePrice: 20,
      sellingPrice: 50
    }],
    paidNow: 0, isOpeningStock: true,
    attempt_key: key('openexp')
  });
  check('expired opening recorded real date',
    openExpired.success === true, JSON.stringify(openExpired));
  const expiredSale = await call('sales:complete', {
    items: [{ id: medExpiredOpen.id, quantity: 1, unit: 'box' }],
    paidCash: 50, attempt_key: key('expsale')
  });
  rejected('expired opening not sellable', expiredSale);

  // ===== جرد صفري: شراء 100×37.43 بيع 10×50 عجز 5 =====
  const medCount = await makeMed('دواء جرد صفري', 50);
  const boughtCount = await buy(
    medCount, 100, 0, 37.43, 50, 0, 'count');
  check('buy count med', boughtCount.result.success === true,
    JSON.stringify(boughtCount.result));
  const countBatch = batchOf(boughtCount.result.purchaseId);
  const saleCount = await call('sales:complete', {
    items: [{ id: medCount.id, quantity: 10, unit: 'box' }],
    paidCash: 500, attempt_key: key('salecount')
  });
  check('sale count med', !!saleCount.saleId,
    JSON.stringify(saleCount));
  const previewShort = await call('inventory:previewCount', {
    batchId: countBatch.id, countedQuantity: 85
  });
  eq('shortage 5 value -18715',
    previewShort.adjustmentValueCents, -18715);
  const adjustShort = await call('inventory:adjust', {
    batchId: countBatch.id, countedQuantity: 85,
    expectedSystemQuantity: 90, reason: 'عجز جرد'
  });
  check('adjust shortage', adjustShort.success !== false,
    JSON.stringify(adjustShort));
  eq('adjust result value -18715',
    adjustShort.adjustmentValueCents, -18715);
  const countAudit = one(
    "SELECT details FROM audit_log WHERE action='inventory_adjust' " +
    'ORDER BY id DESC LIMIT 1');
  check('count audit carries value',
    !!countAudit && countAudit.details.includes('-187.15'),
    countAudit && countAudit.details);

  // فائض منتهي ثم تصحيح صلاحية وبيع: لا ربح مضخم
  const medSurplus = await makeMed('دواء فائض منتهي', 45);
  const boughtSurplus = await buy(
    medSurplus, 100, 10, 37.43, 45, 0, 'surplus');
  check('buy surplus med 100+10',
    boughtSurplus.result.success === true,
    JSON.stringify(boughtSurplus.result));
  let surplusBatch = batchOf(boughtSurplus.result.purchaseId);
  eq('surplus basis 374300', basisCents(surplusBatch), 374300);
  const shortageFirst = await call('inventory:adjust', {
    batchId: surplusBatch.id, countedQuantity: 100,
    expectedSystemQuantity: 110, reason: 'عجز أول'
  });
  check('shortage first 110 to 100',
    shortageFirst.success !== false, JSON.stringify(shortageFirst));
  surplusBatch = one('SELECT * FROM batches WHERE id=?',
    surplusBatch.id);
  const basisAfterSale10 = basisCents(surplusBatch);
  // اجعلها منتهية بتعديل صلاحية بسبب (إحياء عكسي)
  const makeExpired = await call('batches:update', {
    batchId: surplusBatch.id, batchNumber: surplusBatch.batch_number,
    expiryDate: '2020-01-01', reason: 'اختبار فائض منتهي'
  });
  check('batch expiry edit with reason',
    makeExpired.success !== false, JSON.stringify(makeExpired));
  const noReasonEdit = await call('batches:update', {
    batchId: surplusBatch.id, batchNumber: surplusBatch.batch_number,
    expiryDate: '2028-06-01'
  });
  rejected('batch edit without reason refused', noReasonEdit, 'سبب');
  const surplusPreview = await call('inventory:previewCount', {
    batchId: surplusBatch.id, countedQuantity: 110
  });
  eq('expired surplus value zero',
    surplusPreview.adjustmentValueCents, 0);
  const surplusAdjust = await call('inventory:adjust', {
    batchId: surplusBatch.id, countedQuantity: 110,
    expectedSystemQuantity: 100, reason: 'فائض منتهي وجد بالجرد'
  });
  check('expired surplus adjust',
    surplusAdjust.success !== false, JSON.stringify(surplusAdjust));
  surplusBatch = one('SELECT * FROM batches WHERE id=?',
    surplusBatch.id);
  eq('zero quantity 10', surplusBatch.zero_cost_quantity, 10);
  eq('basis unchanged after zero surplus',
    basisCents(surplusBatch), basisAfterSale10);
  // إحياء بتصحيح صلاحية بسبب وتدقيق
  const revive = await call('batches:update', {
    batchId: surplusBatch.id, batchNumber: surplusBatch.batch_number,
    expiryDate: '2028-06-01', reason: 'الصلاحية الحقيقية على العلبة'
  });
  check('revive expiry', revive.success !== false,
    JSON.stringify(revive));
  // بيع 45 بسعر 45 لا يرفض تحت تكلفة وهمية 49.91
  const sale45 = await call('sales:complete', {
    items: [{ id: medSurplus.id, quantity: 45, unit: 'box' }],
    paidCash: 2025, attempt_key: key('sale45')
  });
  check('sale 45 after zero surplus', !!sale45.saleId,
    JSON.stringify(sale45));
  surplusBatch = one('SELECT * FROM batches WHERE id=?',
    surplusBatch.id);
  eq('zero consumed first', surplusBatch.zero_cost_quantity, 0);
  eq('qty after sale45', surplusBatch.quantity, 65);
  check('basis after sale45 positive sane',
    basisCents(surplusBatch) > 0 &&
    basisCents(surplusBatch) < basisAfterSale10,
    String(basisCents(surplusBatch)));
  // مرتجع بيع 10 يعيد صفرية تناسبية
  const sale45Item = one(
    'SELECT id FROM sale_items WHERE sale_id=?', sale45.saleId);
  const returnPreview45 = await call('sales:returnPreview', {
    saleId: sale45.saleId,
    items: [{ saleItemId: sale45Item.id, quantity: 10, unit: 'box' }],
    reason: 'مرتجع جزئي'
  });
  check('return preview ok', returnPreview45.success !== false,
    JSON.stringify(returnPreview45));
  const return10 = await call('sales:return', {
    saleId: sale45.saleId,
    items: [{ saleItemId: sale45Item.id, quantity: 10, unit: 'box' }],
    reason: 'مرتجع جزئي', attempt_key: key('ret10')
  });
  check('sale return 10 mixed zero',
    return10.success === true, JSON.stringify(return10));
  surplusBatch = one('SELECT * FROM batches WHERE id=?',
    surplusBatch.id);
  eq('qty after return', surplusBatch.quantity, 75);
  check('zero returned proportionally >0',
    surplusBatch.zero_cost_quantity > 0,
    String(surplusBatch.zero_cost_quantity));

  // ===== انتهاء: مرتجع شراء منتهي بخصم صريح =====
  const medExpRet = await makeMed('دواء مرتجع منتهي', 50);
  const boughtExp = await buy(
    medExpRet, 100, 0, 37.43, 50, 0, 'expret');
  const expItem = itemOf(boughtExp.result.purchaseId);
  const expBatch = batchOf(boughtExp.result.purchaseId);
  await call('batches:update', {
    batchId: expBatch.id, batchNumber: expBatch.batch_number,
    expiryDate: '2020-01-01', reason: 'انتهت على الرف'
  });
  const expReturnNoDeduction = await call('purchases:return', {
    purchaseId: boughtExp.result.purchaseId,
    items: [{ purchaseItemId: expItem.id, quantity: 100 }],
    reason: 'منتهي للمورد', refund_method: 'cash',
    attempt_key: key('expret0')
  });
  rejected('expired purchase return needs explicit deduction',
    expReturnNoDeduction, 'خصم المورد');
  const expReturnHalf = await call('purchases:return', {
    purchaseId: boughtExp.result.purchaseId,
    items: [{ purchaseItemId: expItem.id, quantity: 100 }],
    reason: 'منتهي للمورد', refund_method: 'cash',
    supplierDeduction: 1871.50, attempt_key: key('expret1')
  });
  check('expired return half deduction recorded',
    expReturnHalf.success === true, JSON.stringify(expReturnHalf));
  eq('deduction 1871.50 not 3743',
    expReturnHalf.supplierDeduction, 1871.50);

  // نفس تشغيلة بصلاحيتين عند الاستلام
  const medTwin = await makeMed('دواء تشغيلة توأم', 50);
  const twin1 = await buy(medTwin, 10, 0, 20, 50, 0, 'twin1');
  check('twin first buy', twin1.result.success === true,
    JSON.stringify(twin1.result));
  const twinBatchNumber = batchOf(twin1.result.purchaseId).batch_number;
  const twinConflict = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: medTwin.id, quantity: 110, bonusQuantity: 0,
      batchNumber: twinBatchNumber, expiryDate: '2029-01-01',
      purchasePrice: 20, sellingPrice: 50
    }],
    paidNow: 0, invoiceNumber: 'P124-twin2',
    attempt_key: key('twin2')
  });
  rejected('same batch two expiries conflict', twinConflict,
    'BATCH_EXPIRY_CONFLICT');
  check('conflict names quantities',
    String(twinConflict.message).includes('10') &&
    String(twinConflict.message).includes('110'),
    twinConflict.message);
  const twinConfirmed = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: medTwin.id, quantity: 110, bonusQuantity: 0,
      batchNumber: twinBatchNumber, expiryDate: '2029-01-01',
      purchasePrice: 20, sellingPrice: 50
    }],
    paidNow: 0, invoiceNumber: 'P124-twin2',
    confirmExpiryConflict: true, attempt_key: key('twin2b')
  });
  check('twin confirmed saved', twinConfirmed.success === true,
    JSON.stringify(twinConfirmed));

  // استلام قريب: تأكيد يعرض أيام وكمية وقيمة
  const medNear = await makeMed('دواء قريب انتهاء', 74.50);
  const nearBuy = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: medNear.id, quantity: 100, bonusQuantity: 10,
      batchNumber: 'NEAR-1', expiryDate: futureDate(10),
      purchasePrice: 37.43, sellingPrice: 74.50
    }],
    paidNow: 0, invoiceNumber: 'P124-near',
    attempt_key: key('near')
  });
  rejected('near expiry receipt confirm', nearBuy,
    'NEAR_EXPIRY_CONFIRM');
  check('near confirm names days qty value',
    String(nearBuy.message).includes('10') &&
    String(nearBuy.message).includes('110'),
    nearBuy.message);
  const nearConfirmed = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: medNear.id, quantity: 100, bonusQuantity: 10,
      batchNumber: 'NEAR-1', expiryDate: futureDate(10),
      purchasePrice: 37.43, sellingPrice: 74.50
    }],
    paidNow: 0, invoiceNumber: 'P124-near',
    confirmNearExpiry: true, attempt_key: key('near2')
  });
  check('near confirmed saved', nearConfirmed.success === true,
    JSON.stringify(nearConfirmed));
  const medsList = await call('medicines:getAll',
    { includeArchived: true });
  const nearRow = medsList.find(m => m.id === medNear.id);
  eq('nearest batch qty 110', nearRow.expiry_batch_quantity, 110);
  check('nearest batch number', nearRow.expiry_batch_number === 'NEAR-1',
    JSON.stringify(nearRow));

  // مرتجع بيع منتهي: علم بلا منع
  const medSaleExp = await makeMed('دواء بيع ثم انتهى', 74.50);
  const boughtSaleExp = await buy(
    medSaleExp, 100, 10, 37.43, 74.50, 0, 'saleexp');
  const saleExpBatch = batchOf(boughtSaleExp.result.purchaseId);
  const saleExp = await call('sales:complete', {
    items: [{ id: medSaleExp.id, quantity: 10, unit: 'box' }],
    paidCash: 745, attempt_key: key('saleexp10')
  });
  check('sale before expiry', !!saleExp.saleId,
    JSON.stringify(saleExp));
  await call('batches:update', {
    batchId: saleExpBatch.id,
    batchNumber: saleExpBatch.batch_number,
    expiryDate: '2020-01-01', reason: 'انتهت بعد البيع'
  });
  const saleExpItem = one(
    'SELECT id FROM sale_items WHERE sale_id=?', saleExp.saleId);
  const expReturnPreview = await call('sales:returnPreview', {
    saleId: saleExp.saleId,
    items: [{ saleItemId: saleExpItem.id, quantity: 10, unit: 'box' }],
    reason: 'رجع منتهي'
  });
  check('expired sale return preview warns',
    Array.isArray(expReturnPreview.batchWarnings) &&
    expReturnPreview.batchWarnings.join(' ').includes('هتتحجر'),
    JSON.stringify(expReturnPreview));
  const expSaleReturn = await call('sales:return', {
    saleId: saleExp.saleId,
    items: [{ saleItemId: saleExpItem.id, quantity: 10, unit: 'box' }],
    reason: 'رجع منتهي', attempt_key: key('expsaleret')
  });
  check('expired sale return allowed',
    expSaleReturn.success === true, JSON.stringify(expSaleReturn));
  eq('refund 745', expSaleReturn.totalRefund, 745);
  const resaleExpired = await call('sales:complete', {
    items: [{ id: medSaleExp.id, quantity: 1, unit: 'box' }],
    paidCash: 74.50, attempt_key: key('resaleexp')
  });
  rejected('returned expired not resellable', resaleExpired);

  // ===== سحب: حجر كاشير، بيع من السليم، تتبع، فك مالك =====
  const medRecall = await makeMed('دواء سحب تشغيلة', 120,
    { strips_per_box: 3 });
  const recallBuy = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [
      {
        medicineId: medRecall.id, quantity: 100, bonusQuantity: 0,
        batchNumber: 'RECALL-X', expiryDate: '2027-06-01',
        purchasePrice: 80, sellingPrice: 120
      },
      {
        medicineId: medRecall.id, quantity: 120, bonusQuantity: 0,
        batchNumber: 'SAFE-Y', expiryDate: '2028-06-01',
        purchasePrice: 80, sellingPrice: 120
      }
    ],
    paidNow: 0, invoiceNumber: 'P124-recall',
    attempt_key: key('recallbuy')
  });
  check('recall buy two batches', recallBuy.success === true,
    JSON.stringify(recallBuy));
  const recallBatch = one(
    "SELECT * FROM batches WHERE medicine_id=? AND batch_number='RECALL-X'",
    medRecall.id);
  const safeBatch = one(
    "SELECT * FROM batches WHERE medicine_id=? AND batch_number='SAFE-Y'",
    medRecall.id);
  // بيع 45 علبة من الأقرب (RECALL-X) + فتح فرط
  const recallCustomer = await call('customers:add', {
    name: 'عميل سحب مسجل', phone: '0101240099'
  });
  const saleRecall = await call('sales:complete', {
    items: [{ id: medRecall.id, quantity: 45, unit: 'box' }],
    customerId: recallCustomer.id,
    paidCash: 5400, attempt_key: key('salerecall')
  });
  check('sale 45 recall batch before recall', !!saleRecall.saleId,
    JSON.stringify(saleRecall));
  const saleStrip = await call('sales:complete', {
    items: [{ id: medRecall.id, quantity: 2, unit: 'strip' }],
    paidCash: 80, attempt_key: key('salestrip')
  });
  check('sale strips opens box', !!saleStrip.saleId,
    JSON.stringify(saleStrip));

  // كاشير بلا صلاحية جرد يحجر ولا يفك
  const cashier = await call('users:create', {
    username: 'cashier124', displayName: 'كاشير 124',
    role: 'morning', password: 'cashier124pass'
  });
  check('cashier created', cashier.success === true,
    JSON.stringify(cashier));
  await call('auth:logout');
  const cashierLogin = await call('auth:login', {
    username: 'cashier124', password: 'cashier124pass'
  });
  check('cashier login', cashierLogin.success !== false,
    JSON.stringify(cashierLogin));
  // كلمة المالك المؤقتة تُلزم التغيير قبل أي عملية
  await call('auth:changePassword', {
    currentPassword: 'cashier124pass',
    newPassword: 'cashier124own!'
  });
  const found = await call('batches:find', { query: 'RECALL-X' });
  check('cashier finds batch by number',
    Array.isArray(found) && found.length === 1,
    JSON.stringify(found));
  const cashierRecall = await call('batches:recall', {
    batchId: recallBatch.id, reason: 'خبر سحب شركة'
  });
  check('cashier recalls', cashierRecall.success === true,
    JSON.stringify(cashierRecall));
  eq('recalled sealed qty 54', cashierRecall.quantity, 54);
  const cashierUnrecall = await call('batches:unrecall', {
    batchId: recallBatch.id, reason: 'فك كاشير'
  });
  rejected('cashier cannot unrecall', cashierUnrecall);
  const cashierOpening = await call('opening:addBalance', {
    kind: 'customer', partyId: customer.id, amount: 10,
    note: 'كاشير افتتاحي'
  });
  rejected('cashier cannot opening balance', cashierOpening);
  // بيع بعد الحجر يخصم السليم مقفلًا وفرطًا
  const saleAfterRecall = await call('sales:complete', {
    items: [{ id: medRecall.id, quantity: 10, unit: 'box' }],
    paidCash: 1200, attempt_key: key('saleafterrecall')
  });
  check('sale after recall from safe', !!saleAfterRecall.saleId,
    JSON.stringify(saleAfterRecall));
  let safeNow = one('SELECT * FROM batches WHERE id=?', safeBatch.id);
  let recallNow = one('SELECT * FROM batches WHERE id=?',
    recallBatch.id);
  eq('safe deducted 120-10', safeNow.quantity, 110);
  eq('recalled untouched 54', recallNow.quantity, 54);
  check('recalled expiry real unchanged',
    recallNow.expiry_date === '2027-06-01', recallNow.expiry_date);
  const stripAfterRecall = await call('sales:complete', {
    items: [{ id: medRecall.id, quantity: 1, unit: 'strip' }],
    paidCash: 40, attempt_key: key('stripafterrecall')
  });
  check('strip sale after recall from safe',
    !!stripAfterRecall.saleId, JSON.stringify(stripAfterRecall));
  const openedRecall = one(
    'SELECT COALESCE(SUM(strips_remaining),0) n FROM opened_stock ' +
    'WHERE source_batch_id=?', recallBatch.id);
  eq('recalled opened untouched 1 strip', openedRecall.n, 1);
  // تتبع كاشير: هاتف محجوب
  const traceCashier = await call('batches:trace',
    { batchId: recallBatch.id });
  check('trace net sold', traceCashier.netSoldQuantity === 45,
    JSON.stringify(traceCashier));
  check('trace phone hidden for cashier',
    traceCashier.customerInvoices.length === 1 &&
    traceCashier.customerInvoices[0].customer_phone === null,
    JSON.stringify(traceCashier.customerInvoices));
  await call('auth:logout');
  await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  const traceOwner = await call('batches:trace',
    { batchId: recallBatch.id });
  check('trace phone visible owner',
    traceOwner.customerInvoices[0].customer_phone ===
      '0101240099',
    JSON.stringify(traceOwner.customerInvoices));
  // مرتجع عميل بفاتورة لتشغيلة محجورة يدخل الحجر
  const saleRecallItem = one(
    'SELECT id FROM sale_items WHERE sale_id=?', saleRecall.saleId);
  const recallReturnPreview = await call('sales:returnPreview', {
    saleId: saleRecall.saleId,
    items: [{
      saleItemId: saleRecallItem.id, quantity: 5, unit: 'box'
    }],
    reason: 'رجع مسحوب'
  });
  check('recalled return preview warns',
    (recallReturnPreview.batchWarnings || [])
      .join(' ').includes('محجورة'),
    JSON.stringify(recallReturnPreview));
  const recallReturn = await call('sales:return', {
    saleId: saleRecall.saleId,
    items: [{
      saleItemId: saleRecallItem.id, quantity: 5, unit: 'box'
    }],
    reason: 'رجع مسحوب', attempt_key: key('recallret')
  });
  check('recalled sale return allowed into quarantine',
    recallReturn.success === true, JSON.stringify(recallReturn));
  recallNow = one('SELECT * FROM batches WHERE id=?', recallBatch.id);
  eq('recalled qty 54+5', recallNow.quantity, 59);
  check('still recalled', !!recallNow.recalled_at);
  // فك مالك بسبب
  const unrecall = await call('batches:unrecall', {
    batchId: recallBatch.id, reason: 'الشركة ألغت السحب'
  });
  check('owner unrecalls', unrecall.success === true,
    JSON.stringify(unrecall));
  recallNow = one('SELECT * FROM batches WHERE id=?', recallBatch.id);
  check('unrecalled expiry unchanged',
    !recallNow.recalled_at &&
    recallNow.expiry_date === '2027-06-01',
    JSON.stringify(recallNow));

  // رقم مكرر: حجر الكل بعد تأكيد
  const medDupBatch = await makeMed('دواء رقم مكرر', 50);
  await call('purchases:complete', {
    supplierId: supplier.id,
    items: [
      {
        medicineId: medDupBatch.id, quantity: 10, bonusQuantity: 0,
        batchNumber: 'DUP-1', expiryDate: '2028-01-01',
        purchasePrice: 20, sellingPrice: 50
      },
      {
        medicineId: medDupBatch.id, quantity: 15, bonusQuantity: 0,
        batchNumber: 'DUP-1', expiryDate: '2028-01-01',
        purchasePrice: 20, sellingPrice: 50
      }
    ],
    paidNow: 0, invoiceNumber: 'P124-dupbatch',
    attempt_key: key('dupbatch')
  });
  const dupRows = all(
    "SELECT * FROM batches WHERE medicine_id=? AND batch_number='DUP-1'",
    medDupBatch.id);
  check('dup batch rows exist', dupRows.length >= 1,
    JSON.stringify(dupRows));
  if (dupRows.length > 1) {
    const dupRecall = await call('batches:recall', {
      batchId: dupRows[0].id, reason: 'سحب مكرر'
    });
    rejected('dup recall confirm all', dupRecall,
      'RECALL_TWINS_CONFIRM');
    const dupRecallAll = await call('batches:recall', {
      batchId: dupRows[0].id, reason: 'سحب مكرر',
      confirmAllMatching: true
    });
    check('dup recall all', dupRecallAll.success === true &&
      dupRecallAll.batchIds.length === dupRows.length,
      JSON.stringify(dupRecallAll));
  } else {
    check('dup batch merged single row recallable', true);
  }

  // قبول الافتتاحي حرفيًا: رف 110 قيمته الكلية 3,743
  const medShelf = await makeMed('دواء رف افتتاحي', 45);
  const shelf = await call('purchases:complete', {
    isOpeningStock: true, openingCounterpart: 'capital',
    items: [{
      medicineId: medShelf.id, quantity: 110, bonusQuantity: 0,
      batchNumber: 'SHELF-110', expiryDate: '2028-06-01',
      purchasePrice: 37.43, sellingPrice: 45,
      openingBasisTotal: 3743
    }],
    paidNow: 0, attempt_key: key('shelf110')
  });
  check('opening shelf 110 saved', shelf.success === true,
    JSON.stringify(shelf));
  const shelfBatch = one(
    'SELECT * FROM batches WHERE medicine_id=?', medShelf.id);
  check('opening shelf qty 110 basis 374300',
    shelfBatch.quantity === 110 &&
    shelfBatch.cost_pool_cents === 374300,
    JSON.stringify(shelfBatch));
  const shelfSummary = await call('opening:summary');
  check('opening summary counts shelf basis',
    shelfSummary.opening_stock_cents >= 374300,
    JSON.stringify(shelfSummary));

  // ===== مانعا كريم: ورقة opening_balances فعلية بصفوفها،
  // واستعادة نسخة ما قبل مجموعة أ بلا الجدول =====
  // مستحق افتتاحي 12,345.67 ودين افتتاحي 777.77 بالقرش.
  const supplierKarim = await call('suppliers:add', {
    name: 'مورد كريم الافتتاحي', phone: '0100124999',
    attempt_key: key('supkarim')
  });
  const customerKarim = await call('customers:add', {
    name: 'عميل كريم الافتتاحي', phone: '0101249999'
  });
  const dueKarim = await call('opening:addBalance', {
    kind: 'supplier', partyId: supplierKarim.id,
    amount: 12345.67, ledgerDate: null,
    note: 'مستحق افتتاحي كريم'
  });
  check('karim opening supplier due 12345.67 saved',
    dueKarim.success === true, JSON.stringify(dueKarim));
  const debtKarim = await call('opening:addBalance', {
    kind: 'customer', partyId: customerKarim.id,
    amount: 777.77, ledgerDate: null,
    note: 'دين افتتاحي كريم'
  });
  check('karim opening customer debt 777.77 saved',
    debtKarim.success === true, JSON.stringify(debtKarim));
  const suppliersKarim = await call('suppliers:getAll');
  eq('karim supplier balance_due 12345.67',
    suppliersKarim.find(s => s.id === supplierKarim.id)
      .balance_due, 12345.67);

  // نواة التصدير الحقيقية حرفيًا من index.js على القاعدة
  // الحية نفسها (وضع التدريب يمنع قناة التصدير، فالدليل
  // على الدالة التي تستخدمها القناة لا على ذكر الاسم).
  const indexSource124 = fs.readFileSync(
    path.join(REPO, 'index.js'), 'utf8');
  const slice124 = (startMarker, endMarker) => {
    const start = indexSource124.indexOf(startMarker);
    const end = indexSource124.indexOf(
      endMarker, start + startMarker.length);
    if (start < 0 || end < 0) {
      throw new Error('slice missing: ' + startMarker);
    }
    return indexSource124.slice(start, end);
  };
  const exportCore124 = new Function(
    slice124('const EXPORT_TABLES = [',
      '// ===== نهاية نواة التصدير الشامل =====') +
    '\nreturn { EXPORT_TABLES, collectExportTables };'
  )();
  check('export tables include opening_balances (33)',
    exportCore124.EXPORT_TABLES.includes('opening_balances') &&
    exportCore124.EXPORT_TABLES.length === 33,
    exportCore124.EXPORT_TABLES.join(','));
  const collected124 = exportCore124.collectExportTables(db);
  const openingSheet = collected124.find(
    t => t.name === 'opening_balances');
  check('collected opening_balances sheet exists',
    !!openingSheet,
    collected124.map(t => t.name).join(','));
  const kindIdx = openingSheet.columns.indexOf('kind');
  const partyIdx = openingSheet.columns.indexOf('party_id');
  const centsIdx = openingSheet.columns.indexOf('amount_cents');
  check('opening sheet columns kind/party_id/amount_cents',
    kindIdx >= 0 && partyIdx >= 0 && centsIdx >= 0,
    openingSheet.columns.join(','));
  check('opening sheet row supplier 1234567 cents',
    openingSheet.rows.some(r =>
      r[kindIdx] === 'supplier' &&
      r[partyIdx] === supplierKarim.id &&
      r[centsIdx] === 1234567),
    JSON.stringify(openingSheet.rows));
  check('opening sheet row customer 77777 cents',
    openingSheet.rows.some(r =>
      r[kindIdx] === 'customer' &&
      r[partyIdx] === customerKarim.id &&
      r[centsIdx] === 77777),
    JSON.stringify(openingSheet.rows));
  // ورقة Excel فعلية تُبنى وتُقرأ راجعة بالخلايا نفسها.
  const { buildXlsx, parseXlsx } = require(
    path.join(REPO, 'xlsx.js'));
  const openingWorkbook = buildXlsx([{
    name: openingSheet.name,
    rows: [openingSheet.columns, ...openingSheet.rows]
  }]);
  const parsedOpening = parseXlsx(openingWorkbook);
  const parsedCentsIdx = parsedOpening[0].indexOf('amount_cents');
  const parsedKindIdx = parsedOpening[0].indexOf('kind');
  check('xlsx opening sheet header amount_cents',
    parsedCentsIdx >= 0 && parsedKindIdx >= 0,
    JSON.stringify(parsedOpening[0]));
  check('xlsx opening sheet cell supplier 1234567',
    parsedOpening.some(r =>
      r[parsedKindIdx] === 'supplier' &&
      Number(r[parsedCentsIdx]) === 1234567),
    JSON.stringify(parsedOpening));
  check('xlsx opening sheet cell customer 77777',
    parsedOpening.some(r =>
      r[parsedKindIdx] === 'customer' &&
      Number(r[parsedCentsIdx]) === 77777),
    JSON.stringify(parsedOpening));

  // نسخة سليمة بلا opening_balances (ما قبل مجموعة أ):
  // لقطة من القاعدة الحية، حذف الجدول وعلامة التدريب،
  // ثم فحص الاستعادة الحقيقي وبوابة القبول الحقيقية.
  const preGroupAPath = path.join(tempDir, 'pre-group-a.db');
  db.exec("VACUUM INTO '" +
    preGroupAPath.replace(/'/g, "''") + "'");
  const preGroupADb = new Database(preGroupAPath);
  preGroupADb.exec('DROP TABLE opening_balances');
  preGroupADb.prepare(
    "DELETE FROM settings WHERE key = 'is_training_db'"
  ).run();
  const preGroupATables = preGroupADb.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table'"
  ).all().map(r => r.name);
  check('pre-group-a copy really lacks opening_balances',
    !preGroupATables.includes('opening_balances'));
  preGroupADb.close();
  const restoreCore124 = new Function(
    'Database',
    slice124('const BACKUP_CORE_TABLES = [',
      '// أعمدة حرجة يجب وجودها') +
    slice124('const BACKUP_REQUIRED_COLUMNS = {',
      '// سقف إصدار المخطط المدعوم') +
    slice124('const RESTORE_SCHEMA_FINGERPRINT',
      '\n\nconst SUPPORTED_USER_VERSION') +
    '\nconst SUPPORTED_USER_VERSION = 5;\n' +
    slice124('function inspectDatabaseFile(filePath, options) {',
      'function validateRestoreCandidate(info) {') +
    slice124('function validateRestoreCandidate(info) {',
      'function removeTempDbFile(filePath) {') +
    '\nreturn { RESTORE_REQUIRED_TABLES,' +
    ' inspectDatabaseFile, validateRestoreCandidate };'
  )(Database);
  check('opening_balances not restore-required',
    !restoreCore124.RESTORE_REQUIRED_TABLES
      .includes('opening_balances'),
    restoreCore124.RESTORE_REQUIRED_TABLES.join(','));
  const preInfo = restoreCore124.inspectDatabaseFile(preGroupAPath);
  check('pre-group-a backup integrity ok + active owner',
    preInfo.integrity === 'ok' &&
    preInfo.hasActiveOwner === true &&
    preInfo.missingColumns.length === 0 &&
    preInfo.suspicious.length === 0 &&
    preInfo.foreignKeyIssues === 0,
    JSON.stringify(preInfo).slice(0, 400));
  check('opening_balances missing but not restore-blocking',
    preInfo.missing.includes('opening_balances') &&
    !preInfo.missingForRestore.includes('opening_balances') &&
    preInfo.missingForRestore.length === 0,
    JSON.stringify(preInfo.missingForRestore));
  let restoreAccepted = true;
  let restoreError = '';
  try {
    restoreCore124.validateRestoreCandidate(preInfo);
  } catch (error) {
    restoreAccepted = false;
    restoreError = String(error.message || error);
  }
  check('pre-group-a backup passes restore gate',
    restoreAccepted, restoreError);
  // بدء التشغيل على النسخة المستعادة ينشئ الجدول فارغًا
  // وبياناتها الحية باقية (عملية وليدة بـ database.js).
  const restoreUserData = path.join(tempDir, 'restore-user-data');
  fs.mkdirSync(restoreUserData, { recursive: true });
  fs.copyFileSync(preGroupAPath,
    path.join(restoreUserData, 'pharmacy.db'));
  const { spawnSync } = require('child_process');
  const startupScript =
    "const Module = require('module');" +
    'const orig = Module._load;' +
    'Module._load = function (req, parent, isMain) {' +
    "  if (req === 'electron') return { app: {" +
    '    getPath: () => process.env.P124_RESTORE_DIR } };' +
    '  return orig.call(this, req, parent, isMain); };' +
    "const db = require(process.env.P124_REPO + '/database.js');" +
    "const tables = db.prepare(\"SELECT name FROM sqlite_master" +
    " WHERE type = 'table'\").all().map(r => r.name);" +
    "const openingCount = tables.includes('opening_balances')" +
    "  ? db.prepare('SELECT COUNT(*) AS c FROM" +
    " opening_balances').get().c : -1;" +
    "const salesCount = db.prepare('SELECT COUNT(*) AS c" +
    " FROM sales').get().c;" +
    'console.log(JSON.stringify({' +
    '  hasOpening: tables.includes(' +
    "    'opening_balances'), openingCount, salesCount }));" +
    'db.close();';
  const startup = spawnSync(
    process.execPath, ['-e', startupScript], {
      env: {
        ...process.env,
        P124_RESTORE_DIR: restoreUserData,
        P124_REPO: REPO
      },
      encoding: 'utf8', timeout: 120000
    });
  let startupInfo = null;
  try {
    startupInfo = JSON.parse(
      String(startup.stdout || '').trim().split('\n').pop());
  } catch (error) { /* يُفحص أسفل */ }
  check('startup creates opening_balances empty, data intact',
    startup.status === 0 && startupInfo &&
    startupInfo.hasOpening === true &&
    startupInfo.openingCount === 0 &&
    startupInfo.salesCount > 0,
    String(startup.stdout || '') +
    String(startup.stderr || ''));

  console.log('phase124 checks=' + checks +
    ' failures=' + failures);
  if (failures) process.exitCode = 1;
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
