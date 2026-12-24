'use strict';
// المرحلة 49 (2.14.11): حماية مرتجع الشراء من التكرار خادميًا
// بالمعالجات الحقيقية من index.js على قاعدة database.js الحقيقية.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function expectThrow(name, fn, part) {
  try { fn(); } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase121-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let dialogSavePath = null;
let dialogOpenPath = null;
let messageBoxResponse = 0;
let lastMessageBox = null;
const dialog = {
  showSaveDialog: async () => (dialogSavePath
    ? { canceled: false, filePath: dialogSavePath }
    : { canceled: true }),
  showOpenDialog: async () => (dialogOpenPath
    ? { canceled: false, filePaths: [dialogOpenPath] }
    : { canceled: true, filePaths: [] }),
  showMessageBox: async (win, options) => {
    lastMessageBox = options;
    return { response: messageBoxResponse };
  }
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.30-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, ipcMain,
  BrowserWindow: function () {},
  dialog,
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {}
};
let dbClosed = false;
let internalQuit = false;
let exitConfirmed = false;
let rendererCartCount = 0;
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH =
  path.join(tempDir, 'training-pharmacy-name.txt');
const { buildXlsx, parseXlsx } = require(path.join(REPO, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const combined = sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-52')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
call('settings:update', { pharmacy_name: 'صيدلية الاختبار' });
// عهدة افتتاحية: مشتريات الاختبار مدفوعة كاش ومرتجعاته
// الكاش لا تجعل الدرج سالبًا (غياب مالك 1).
call('treasury:addManual', {
  direction: 'in', amount: 100000, notes: 'رصيد افتتاحي للاختبار',
  attempt_key: 'phase121-opening'
});

// دفعة مرتجعات البيع: عابر للوحدات + وسيلة رد مختارة
// منفذة + حالة طباعة/واجهة + أداء، بأمثلة عددية.
const supplierId = call('suppliers:add', { name: 'مورد 121' }).id;
let barcodeSeq = 121000;
function addMed(name, price, extra) {
  return call('medicines:add', Object.assign({
    name, barcode: String(++barcodeSeq),
    selling_price: price, min_stock: 1
  }, extra || {})).id;
}
function purchase(medId, qty, cost, price, batch) {
  return call('purchases:complete', {
    supplierId, invoiceNumber: 'P121-' + batch,
    items: [{
      medicineId: medId, batchNumber: batch, quantity: qty,
      purchasePrice: cost, sellingPrice: price,
      expiryDate: '2028-06-01'
    }]
  });
}
const batchQty = (medId) => one(
  'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
  'WHERE medicine_id = ?', medId).q;
const openedQty = (medId) => one(
  'SELECT COALESCE(SUM(strips_remaining),0) AS q ' +
  'FROM opened_stock WHERE medicine_id = ?', medId).q;
const cashOut = () => one(
  "SELECT COALESCE(SUM(amount),0) AS t FROM cashbox_transactions " +
  "WHERE source = 'sale_return' AND direction = 'out'").t;
const saleItemsOf = (saleId) => db.prepare(
  'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id'
).all(saleId);
const balanceOf = (customerId) => one(`
  SELECT COALESCE((SELECT SUM(deferred_amount) FROM sales
    WHERE customer_id = ?),0)
  - COALESCE((SELECT SUM(amount) FROM customer_payments
    WHERE customer_id = ?),0)
  - COALESCE((SELECT SUM(sr.deferred_credit) FROM sale_returns sr
    JOIN sales s ON s.id = sr.sale_id
    WHERE s.customer_id = ?),0) AS b`,
  customerId, customerId, customerId).b;
let keySeq = 0;
const nextKey = () => 'phase121-' + (++keySeq);
const eq = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

// ===== 1) عابر للوحدات: 4 شرائط 133.50، شريطان ثم شريطان =====
const medA = addMed('دواء شرائط 121', 100, { strips_per_box: 3 });
const purchaseA = purchase(medA, 20, 60, 100, 'A121');
const saleA = call('sales:complete', {
  items: [{ id: medA, quantity: 4, unit: 'strip' }]
});
check('sale 4 strips normalized box+strip 133.50',
  saleItemsOf(saleA.saleId).length === 2 &&
  eq(one('SELECT total FROM sales WHERE id = ?',
    saleA.saleId).total, 133.50),
  JSON.stringify(saleItemsOf(saleA.saleId)));
check('stock after sale sealed18 opened2',
  batchQty(medA) === 18 && openedQty(medA) === 2,
  batchQty(medA) + '/' + openedQty(medA));
const stripLineA = saleItemsOf(saleA.saleId)
  .find(item => item.unit === 1);
const boxLineA = saleItemsOf(saleA.saleId)
  .find(item => item.unit === 0);
const detailsA = call('sales:getReturnDetails', saleA.saleId);
check('details group data remaining4 sealed1',
  detailsA.items.reduce(
    (s, i) => s + i.remaining_smallest_quantity, 0) === 4 &&
  detailsA.items.reduce(
    (s, i) => s + i.sealed_returnable_boxes, 0) === 1 &&
  detailsA.items.every(i => i.smallest_unit === 'strip'),
  JSON.stringify(detailsA.items));
const previewA1 = call('sales:returnPreview', {
  saleId: saleA.saleId,
  items: [{ saleItemId: stripLineA.id, quantity: 2, unit: 'strip' }],
  reason: 'رجع شريطين'
});
check('preview 2 strips relative 66.75',
  eq(previewA1.totalRefund, 66.75) &&
  previewA1.items.length === 1 &&
  previewA1.items[0].quantity === 2 &&
  previewA1.items[0].unit === 'strip',
  JSON.stringify(previewA1));
const returnA1 = call('sales:return', {
  saleId: saleA.saleId,
  items: [{ saleItemId: stripLineA.id, quantity: 2, unit: 'strip' }],
  reason: 'رجع شريطين', requestKey: nextKey()
});
check('return 2 strips 66.75 cash',
  eq(returnA1.totalRefund, 66.75) && eq(returnA1.cashRefund, 66.75),
  JSON.stringify(returnA1));
check('loose strips not sealed box: batch18 opened4',
  batchQty(medA) === 18 && openedQty(medA) === 4,
  batchQty(medA) + '/' + openedQty(medA));
check('return lot marked from_sale_return',
  one('SELECT COUNT(*) AS c FROM opened_stock ' +
    'WHERE medicine_id = ? AND from_sale_return = 1',
    medA).c === 1);
const printA1 = call('sales:getReturnPrint', returnA1.returnId);
check('print merged 2 strips gross66.75',
  printA1.items.length === 1 &&
  printA1.items[0].quantity === 2 &&
  printA1.items[0].unit === 'strip' &&
  eq(printA1.items[0].gross_total, 66.75) &&
  eq(printA1.items[0].line_total, 66.75),
  JSON.stringify(printA1.items));
check('print unit price exact 33.375 x2 = 66.75',
  Math.abs(printA1.items[0].unit_price - 33.375) < 1e-9 &&
  Math.abs(printA1.items[0].quantity *
    printA1.items[0].unit_price -
    printA1.items[0].gross_total) < 1e-9,
  JSON.stringify(printA1.items[0]));
const purchaseDetailsA = call(
  'purchases:getReturnDetails', purchaseA.purchaseId);
check('supplier returnable 18 not double-counted',
  purchaseDetailsA.items[0].returnable_quantity === 18,
  JSON.stringify(purchaseDetailsA.items[0]));
expectThrow('sealed 1 after loose2 refused (only loose left)',
  () => call('sales:returnPreview', {
    saleId: saleA.saleId,
    items: [{ saleItemId: boxLineA.id, quantity: 1, unit: 'box' }],
    reason: 'علبة'
  }), 'العلب المقفلة المتاحة');
const returnA2 = call('sales:return', {
  saleId: saleA.saleId,
  items: [{ saleItemId: stripLineA.id, quantity: 2, unit: 'strip' }],
  reason: 'رجع الباقي', requestKey: nextKey()
});
check('second 2 strips 66.75 cumulative cap 133.50',
  eq(returnA2.totalRefund, 66.75) &&
  eq(one('SELECT SUM(total_refund) AS t FROM sale_returns ' +
    'WHERE sale_id = ?', saleA.saleId).t, 133.50),
  JSON.stringify(returnA2));
check('all returned stock sealed18 opened6',
  batchQty(medA) === 18 && openedQty(medA) === 6,
  batchQty(medA) + '/' + openedQty(medA));
const returnCostA = one(`
  SELECT COALESCE((SELECT SUM(srib.quantity*srib.unit_cost)
    FROM sale_return_item_batches srib
    JOIN sale_return_items sri
      ON sri.id = srib.sale_return_item_id
    JOIN sale_items si ON si.id = sri.sale_item_id
    WHERE si.sale_id = ?),0)
  + COALESCE((SELECT SUM(srio.total_cost)
    FROM sale_return_item_opened srio
    JOIN sale_return_items sri
      ON sri.id = srio.sale_return_item_id
    JOIN sale_items si ON si.id = sri.sale_item_id
    WHERE si.sale_id = ?),0) AS c`,
  saleA.saleId, saleA.saleId).c;
check('return cost closes 80 (box60+strip20)',
  eq(returnCostA, 80), String(returnCostA));
expectThrow('over-return after full refused',
  () => call('sales:returnPreview', {
    saleId: saleA.saleId,
    items: [{ saleItemId: stripLineA.id, quantity: 1, unit: 'strip' }],
    reason: 'زيادة'
  }), 'أكبر من الكمية المتبقية');

// ===== 2) علبة مقفلة + شريط مفتوح معًا = الكل 133.50 =====
const saleB = call('sales:complete', {
  items: [{ id: medA, quantity: 4, unit: 'strip' }]
});
const linesB = saleItemsOf(saleB.saleId);
const batchBeforeB = batchQty(medA);
const returnB = call('sales:return', {
  saleId: saleB.saleId,
  items: [
    { saleItemId: linesB.find(i => i.unit === 0).id,
      quantity: 1, unit: 'box' },
    { saleItemId: linesB.find(i => i.unit === 1).id,
      quantity: 1, unit: 'strip' }
  ],
  reason: 'رجع الكل', requestKey: nextKey()
});
check('sealed+loose full return 133.50',
  eq(returnB.totalRefund, 133.50) &&
  returnB.items.length === 2,
  JSON.stringify(returnB));
check('sealed box back to batch +1',
  batchQty(medA) === batchBeforeB + 1,
  batchQty(medA) + ' vs ' + batchBeforeB);

// ===== 3) خصم: صافي 120، شريطان 60 ثم 60 =====
const saleC = call('sales:complete', {
  items: [{ id: medA, quantity: 4, unit: 'strip' }],
  discountType: 'percent', discountValue: 10
});
check('discount sale net 120',
  eq(one('SELECT total FROM sales WHERE id = ?',
    saleC.saleId).total, 120));
const stripLineC = saleItemsOf(saleC.saleId)
  .find(item => item.unit === 1);
const returnC1 = call('sales:return', {
  saleId: saleC.saleId,
  items: [{ saleItemId: stripLineC.id, quantity: 2, unit: 'strip' }],
  reason: 'خصم', requestKey: nextKey()
});
const returnC2 = call('sales:return', {
  saleId: saleC.saleId,
  items: [{ saleItemId: stripLineC.id, quantity: 2, unit: 'strip' }],
  reason: 'خصم', requestKey: nextKey()
});
check('discount cross returns 60+60 cap net',
  eq(returnC1.totalRefund, 60) && eq(returnC2.totalRefund, 60),
  returnC1.totalRefund + '/' + returnC2.totalRefund);

// ===== 4) برشامات: 35 برشامة 105، 15 ثم 20 =====
const medT = addMed('دواء برشامات 121', 90, {
  strips_per_box: 3, tablets_per_box: 30
});
purchase(medT, 10, 45, 90, 'T121');
const saleT = call('sales:complete', {
  items: [{ id: medT, quantity: 35, unit: 'tablet' }]
});
check('sale 35 tablets total 105',
  eq(one('SELECT total FROM sales WHERE id = ?',
    saleT.saleId).total, 105),
  JSON.stringify(saleItemsOf(saleT.saleId)));
const anchorT = saleItemsOf(saleT.saleId)[0];
const returnT1 = call('sales:return', {
  saleId: saleT.saleId,
  items: [{ saleItemId: anchorT.id, quantity: 15, unit: 'tablet' }],
  reason: 'برشامات', requestKey: nextKey()
});
check('return 15 tablets relative 45',
  eq(returnT1.totalRefund, 45) &&
  returnT1.items[0].unit === 'tablet' &&
  returnT1.items[0].quantity === 15,
  JSON.stringify(returnT1));
const returnT2 = call('sales:return', {
  saleId: saleT.saleId,
  items: [{ saleItemId: anchorT.id, quantity: 2, unit: 'strip' }],
  reason: 'شريطان بالبرشامة', requestKey: nextKey()
});
check('return 2 strips as 20 tablets 60 cap 105',
  eq(returnT2.totalRefund, 60) &&
  returnT2.items[0].quantity === 20 &&
  returnT2.items[0].unit === 'tablet',
  JSON.stringify(returnT2));

// ===== 5) وسيلة رد مختارة تنفذ فعلًا =====
const medB = addMed('دواء وسيلة 121', 100, {});
purchase(medB, 50, 50, 100, 'B121');
const saleVisa = call('sales:complete', {
  items: [{ id: medB, quantity: 5, unit: 'box' }],
  paidCash: 0, paidCard: 500
});
const itemVisa = saleItemsOf(saleVisa.saleId)[0];
const previewDefault = call('sales:returnPreview', {
  saleId: saleVisa.saleId,
  items: [{ saleItemId: itemVisa.id, quantity: 2, unit: 'box' }],
  reason: 'افتراضي'
});
check('default proportional visa 200',
  eq(previewDefault.cardRefund, 200) &&
  eq(previewDefault.cashRefund, 0) &&
  previewDefault.refundMethod === null,
  JSON.stringify(previewDefault));
const cashBeforeVisa = cashOut();
const returnVisaCash = call('sales:return', {
  saleId: saleVisa.saleId,
  items: [{ saleItemId: itemVisa.id, quantity: 2, unit: 'box' }],
  reason: 'العميل أخذ كاش', refundMethod: 'cash',
  requestKey: 'phase121-visa-cash'
});
check('chosen cash executed 200 drawer out',
  eq(returnVisaCash.cashRefund, 200) &&
  eq(returnVisaCash.cardRefund, 0) &&
  eq(cashOut() - cashBeforeVisa, 200) &&
  returnVisaCash.refundMethod === 'cash',
  JSON.stringify(returnVisaCash));
check('audit records chosen method',
  one("SELECT details FROM audit_log WHERE action='sale_return' " +
    'ORDER BY id DESC LIMIT 1').details
    .includes('بوسيلة مختارة'));
const duplicateVisa = call('sales:return', {
  saleId: saleVisa.saleId,
  items: [{ saleItemId: itemVisa.id, quantity: 2, unit: 'box' }],
  reason: 'العميل أخذ كاش', refundMethod: 'cash',
  requestKey: 'phase121-visa-cash'
});
check('duplicate attempt flagged same return',
  duplicateVisa.duplicateAttempt === true &&
  duplicateVisa.returnId === returnVisaCash.returnId);
expectThrow('same key different method refused',
  () => call('sales:return', {
    saleId: saleVisa.saleId,
    items: [{ saleItemId: itemVisa.id, quantity: 2, unit: 'box' }],
    reason: 'العميل أخذ كاش', refundMethod: 'wallet',
    recipientNumber: '01012112112',
    requestKey: 'phase121-visa-cash'
  }), 'مستخدم لطلب مختلف');
expectThrow('conflicting methods refused',
  () => call('sales:returnPreview', {
    saleId: saleVisa.saleId,
    items: [{ saleItemId: itemVisa.id, quantity: 1, unit: 'box' }],
    reason: 'تعارض', refundMethod: 'cash',
    excessRefundMethod: 'card'
  }), 'وسيلتا رد مختلفتان');
expectThrow('invalid refund method refused',
  () => call('sales:returnPreview', {
    saleId: saleVisa.saleId,
    items: [{ saleItemId: itemVisa.id, quantity: 1, unit: 'box' }],
    reason: 'غلط', refundMethod: 'bitcoin'
  }), 'غير صحيحة');

// آجل: تخفيض دين يبقى، والمدفوع كله بالوسيلة المختارة
const medC = addMed('دواء آجل 121', 50, {});
purchase(medC, 50, 25, 50, 'C121');
let phoneSeq = 12100;
function makeCustomer() {
  return call('customers:add', {
    name: 'عميل 121 ' + (++phoneSeq),
    phone: '0101210' + phoneSeq
  }).id;
}
const cust1 = makeCustomer();
const saleMix = call('sales:complete', {
  items: [{ id: medC, quantity: 10, unit: 'box' }],
  customerId: cust1,
  paidCash: 100, paidCard: 200, paidDeferred: 200
});
call('customers:recordPayment', {
  customerId: cust1, amount: 100, paymentMethod: 'cash'
});
const itemMix = saleItemsOf(saleMix.saleId)[0];
const returnMix = call('sales:return', {
  saleId: saleMix.saleId,
  items: [{ saleItemId: itemMix.id, quantity: 5, unit: 'box' }],
  reason: 'رد محفظة', refundMethod: 'wallet',
  recipientNumber: '01012112113',
  requestKey: nextKey()
});
check('mixed chosen wallet: paid150 wallet, debt cut100',
  eq(returnMix.totalRefund, 250) &&
  eq(returnMix.walletRefund, 150) &&
  eq(returnMix.cashRefund, 0) &&
  eq(returnMix.cardRefund, 0) &&
  eq(returnMix.deferredRefund, 100) &&
  eq(balanceOf(cust1), 0),
  JSON.stringify(returnMix) + ' bal=' + balanceOf(cust1));

const cust2 = makeCustomer();
const saleExcess = call('sales:complete', {
  items: [{ id: medC, quantity: 10, unit: 'box' }],
  customerId: cust2,
  paidCash: 100, paidCard: 200, paidDeferred: 200
});
call('customers:recordPayment', {
  customerId: cust2, amount: 200, paymentMethod: 'cash'
});
const itemExcess = saleItemsOf(saleExcess.saleId)[0];
const returnExcess = call('sales:return', {
  saleId: saleExcess.saleId,
  items: [{ saleItemId: itemExcess.id, quantity: 5, unit: 'box' }],
  reason: 'فائض محفظة', refundMethod: 'wallet',
  recipientNumber: '01012112114',
  requestKey: nextKey()
});
check('excess included in chosen wallet 250',
  eq(returnExcess.walletRefund, 250) &&
  eq(returnExcess.excessRefund, 100) &&
  returnExcess.excessRefundMethod === 'wallet' &&
  eq(balanceOf(cust2), 0),
  JSON.stringify(returnExcess));
const statement2 = call('customers:getStatement',
  { customerId: cust2 });
const statementReturn = statement2.entries
  .find(entry => entry.type === 'return');
check('statement shows wallet refund split',
  statementReturn &&
  eq(statementReturn.wallet_refund, 250) &&
  eq(statementReturn.excess_refund, 100) &&
  statementReturn.excess_refund_method === 'wallet',
  JSON.stringify(statementReturn));

// لا مدفوع أصلًا: اختيار صريح يُرفض لا يُتجاهل
const cust3 = makeCustomer();
const saleDebtOnly = call('sales:complete', {
  items: [{ id: medC, quantity: 10, unit: 'box' }],
  customerId: cust3, paidCash: 0, paidDeferred: 500
});
const itemDebt = saleItemsOf(saleDebtOnly.saleId)[0];
const returnsBefore = one(
  'SELECT COUNT(*) AS c FROM sale_returns').c;
expectThrow('chosen method with no paid-out refused explicit',
  () => call('sales:return', {
    saleId: saleDebtOnly.saleId,
    items: [{ saleItemId: itemDebt.id, quantity: 2, unit: 'box' }],
    reason: 'دين بس', refundMethod: 'cash',
    requestKey: nextKey()
  }), 'لا يمكن تنفيذها');
check('refused choice recorded nothing',
  one('SELECT COUNT(*) AS c FROM sale_returns').c ===
    returnsBefore &&
  eq(balanceOf(cust3), 500));

// ===== 6) مؤرشف: تنبيه في التفاصيل والرد مسموح =====
const saleArch = call('sales:complete', {
  items: [{ id: medB, quantity: 1, unit: 'box' }]
});
db.prepare('UPDATE medicines SET is_archived = 1 WHERE id = ?')
  .run(medB);
const detailsArch = call('sales:getReturnDetails', saleArch.saleId);
check('archived flagged in details',
  detailsArch.items[0].is_archived === 1);
const returnArch = call('sales:return', {
  saleId: saleArch.saleId,
  items: [{
    saleItemId: saleItemsOf(saleArch.saleId)[0].id,
    quantity: 1, unit: 'box'
  }],
  reason: 'مؤرشف', requestKey: nextKey()
});
check('archived return allowed', eq(returnArch.totalRefund, 100));
db.prepare('UPDATE medicines SET is_archived = 0 WHERE id = ?')
  .run(medB);

// ===== 6ب) قديم بلا وحدة بعد عابر لنفس الدواء يُرفض =====
// شريط مفتوح عابر 33.38 ثم علبة بلا وحدة بسعر بندها 100
// كانا يغلقان على 133.38 من 133.50 (نقص 12 قرشًا). الخادم
// يرفض القديم بعد العابر لنفس الدواء ويوجّه للوحدة الصريحة
// التي تغلق على 100.12؛ قديم دواء آخر في الفاتورة نفسها
// والمسار القديم النقي لا يمسان.
const saleModes = call('sales:complete', {
  items: [
    { id: medA, quantity: 4, unit: 'strip' },
    { id: medB, quantity: 1, unit: 'box' }
  ]
});
const linesModes = saleItemsOf(saleModes.saleId);
const stripModes = linesModes.find(
  i => i.medicine_id === medA && i.unit === 1);
const boxModes = linesModes.find(
  i => i.medicine_id === medA && i.unit === 0);
const otherModes = linesModes.find(i => i.medicine_id === medB);
const crossOne = call('sales:return', {
  saleId: saleModes.saleId,
  items: [{ saleItemId: stripModes.id, quantity: 1, unit: 'strip' }],
  reason: 'شريط عابر', requestKey: nextKey()
});
check('cross 1 strip 33.38',
  eq(crossOne.totalRefund, 33.38), JSON.stringify(crossOne));
const legacyOther = call('sales:return', {
  saleId: saleModes.saleId,
  items: [{ saleItemId: otherModes.id, quantity: 1 }],
  reason: 'قديم دواء آخر', requestKey: nextKey()
});
check('legacy other medicine after cross allowed 100',
  eq(legacyOther.totalRefund, 100),
  JSON.stringify(legacyOther));
const returnsBeforeModes = one(
  'SELECT COUNT(*) AS c FROM sale_returns').c;
const cashBeforeModes = cashOut();
expectThrow('legacy box after cross preview refused',
  () => call('sales:returnPreview', {
    saleId: saleModes.saleId,
    items: [{ saleItemId: boxModes.id, quantity: 1 }],
    reason: 'علبة بلا وحدة'
  }), 'بوحدة صريحة');
expectThrow('legacy box after cross execute refused',
  () => call('sales:return', {
    saleId: saleModes.saleId,
    items: [{ saleItemId: boxModes.id, quantity: 1 }],
    reason: 'علبة بلا وحدة', requestKey: nextKey()
  }), 'بوحدة صريحة');
check('refused legacy recorded nothing, drawer untouched',
  one('SELECT COUNT(*) AS c FROM sale_returns').c ===
    returnsBeforeModes &&
  eq(cashOut(), cashBeforeModes));
const crossBox = call('sales:return', {
  saleId: saleModes.saleId,
  items: [{ saleItemId: boxModes.id, quantity: 1, unit: 'box' }],
  reason: 'علبة صريحة', requestKey: nextKey()
});
check('explicit sealed box closes 100.12, sale total 233.50',
  eq(crossBox.totalRefund, 100.12) &&
  eq(one('SELECT SUM(total_refund) AS t FROM sale_returns ' +
    'WHERE sale_id = ?', saleModes.saleId).t, 233.50),
  JSON.stringify(crossBox));
// مسار قديم نقي: علبة 100 ثم شريط 33.50 يغلقان 133.50 كما كان.
const salePureLegacy = call('sales:complete', {
  items: [{ id: medA, quantity: 4, unit: 'strip' }]
});
const linesPure = saleItemsOf(salePureLegacy.saleId);
const pureBox = call('sales:return', {
  saleId: salePureLegacy.saleId,
  items: [{
    saleItemId: linesPure.find(i => i.unit === 0).id, quantity: 1
  }],
  reason: 'قديم نقي علبة', requestKey: nextKey()
});
const pureStrip = call('sales:return', {
  saleId: salePureLegacy.saleId,
  items: [{
    saleItemId: linesPure.find(i => i.unit === 1).id, quantity: 1
  }],
  reason: 'قديم نقي شريط', requestKey: nextKey()
});
check('pure legacy unchanged 100 + 33.50 = 133.50',
  eq(pureBox.totalRefund, 100) &&
  eq(pureStrip.totalRefund, 33.50) &&
  eq(one('SELECT SUM(total_refund) AS t FROM sale_returns ' +
    'WHERE sale_id = ?', salePureLegacy.saleId).t, 133.50),
  pureBox.totalRefund + '/' + pureStrip.totalRefund);

// ===== 7) أداء: فهارس وحد 20 =====
const indexNames = (table) => db.prepare(
  'PRAGMA index_list(' + table + ')').all().map(row => row.name);
check('index sale_return_items(sale_return_id)',
  indexNames('sale_return_items')
    .includes('idx_sale_return_items_return'));
check('index sale_return_item_batches(sale_return_item_id)',
  indexNames('sale_return_item_batches')
    .includes('idx_sale_return_item_batches_item'));
for (let i = 0; i < 22; i++) {
  call('sales:complete', {
    items: [{ id: medC, quantity: 1, unit: 'box' }]
  });
}
check('getSales limit 20 from server',
  call('sales:getAll', { limit: 20 }).length === 20);

// ===== 8) واجهة ثابتة =====
check('UI grouped sealed/loose inputs',
  INDEX_HTML.includes('data-return-kind') ||
  INDEX_HTML.includes("dataset.returnKind = 'sealed'"));
check('UI confirm lists items with units and values',
  INDEX_HTML.includes('itemLines') &&
  INDEX_HTML.includes('علبة مقفلة') &&
  INDEX_HTML.includes('شريط مفتوح'));
check('UI fillAll asks before replacing partial',
  INDEX_HTML.includes('كميات مرتجع جزئية مكتوبة'));
check('UI Enter method skips fillAll to confirm',
  INDEX_HTML.includes(
    "enterNext('returnExcessMethod', 'completeReturnBtn')"));
check('UI print button numbered and hidden on new search',
  INDEX_HTML.includes('طباعة المرتجع رقم') &&
  INDEX_HTML.includes('hideLastReturnPrintButton'));
check('UI duplicate print server printed_before',
  INDEX_HTML.includes('response.printed_before') &&
  INDEX_HTML.includes('!data.printed_before'));
check('UI late success seq guard',
  INDEX_HTML.includes('returnSearchSeq') &&
  INDEX_HTML.includes('نجاح متأخر'));
check('UI number change invalidates details',
  INDEX_HTML.includes('غيّرت رقم الفاتورة'));
check('UI recent sales limit20 and clear on failure',
  INDEX_HTML.includes('api.getSales({ limit: 20 })') &&
  INDEX_HTML.includes('فشل التحميل يمسح قائمة قديمة'));
check('UI archived inline note',
  INDEX_HTML.includes('صنف مؤرشف — المرتجع مسموح'));
check('UI method default proportional option',
  INDEX_HTML.includes('بنسب وسائل دفع الفاتورة الأصلية'));
// أرقام ورقة المرتجع تضرب في نفسها: 33.375×2=66.75 لا
// 33.38×2=66.76، وكسر غير منتهٍ (100.13÷3) لا سعر وحدة
// مضلّلًا فيه — «—» وإجمالي السطر هو الحكم.
const formatReturnUnitPrice = eval('(' + sliceBetween(
  INDEX_HTML, 'function formatReturnUnitPrice',
  '\nfunction showPrintableReturn').trim() + ')');
check('receipt unit 66.75/2 prints 33.375 exact',
  formatReturnUnitPrice({
    quantity: 2, gross_total: 66.75, unit_price: 33.375
  }) === '33.375 جنيه' &&
  parseFloat(formatReturnUnitPrice({
    quantity: 2, gross_total: 66.75, unit_price: 33.375
  })) * 2 === 66.75);
check('receipt unit repeating fraction prints dash',
  formatReturnUnitPrice({
    quantity: 3, gross_total: 100.13, unit_price: 100.13 / 3
  }) === '—');
check('receipt unit exact cents unchanged 100.00/33.50',
  formatReturnUnitPrice({
    quantity: 1, gross_total: 100, unit_price: 100
  }) === '100.00 جنيه' &&
  formatReturnUnitPrice({
    quantity: 2, gross_total: 67, unit_price: 33.5
  }) === '33.50 جنيه');
check('receipt unit without gross derives from stored price',
  formatReturnUnitPrice({
    quantity: 2, unit_price: 33.375
  }) === '33.375 جنيه');
check('receipt row uses exact-or-dash unit formatter',
  INDEX_HTML.includes('formatReturnUnitPrice(item)'));

console.log('phase121 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
