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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase95-'));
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
  getVersion: () => '2.14.11-test',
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
  .run(__exports.hashPassword('owner-pass-95')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
call('settings:update', { pharmacy_name: 'صيدلية الاختبار' });
// عهدة افتتاحية: مرتجع الكاش لا يجعل الدرج سالبًا.
call('treasury:addManual', {
  direction: 'in', amount: 100000, notes: 'رصيد افتتاحي للاختبار',
  attempt_key: 'phase95-opening'
});

// ---------- تجهيز: 40 علبة بسعر شراء 30 وبيع 50 ----------
const supplierId = call('suppliers:add', { name: 'مورد 95' }).id;
const medId = call('medicines:add', {
  name: 'دواء وسيلة الرد', barcode: '95001',
  selling_price: 50, min_stock: 5
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P95-1',
  items: [{
    medicineId: medId, batchNumber: 'B95', quantity: 200,
    purchasePrice: 30, sellingPrice: 50, expiryDate: '2028-01-01'
  }]
});
const balanceOf = (customerId) => one(`
  SELECT COALESCE((SELECT SUM(deferred_amount) FROM sales
    WHERE customer_id = ?),0)
  - COALESCE((SELECT SUM(amount) FROM customer_payments
    WHERE customer_id = ?),0)
  - COALESCE((SELECT SUM(sr.deferred_credit) FROM sale_returns sr
    JOIN sales s ON s.id = sr.sale_id
    WHERE s.customer_id = ?),0) AS b`,
  customerId, customerId, customerId).b;
const cashOut = () => one(`
  SELECT COALESCE(SUM(amount),0) AS t FROM cashbox_transactions
  WHERE source = 'sale_return' AND direction = 'out'`).t;
const stockQty = () => one(
  'SELECT COALESCE(SUM(quantity),0) AS q FROM batches WHERE medicine_id = ?',
  medId).q;
function saleItemOf(saleId) {
  return one('SELECT id FROM sale_items WHERE sale_id = ?', saleId).id;
}

// ===== خادم: فيزا 200 + آجل 800 اتسدد، مرتجع كامل =====
{
  const cust = call('customers:add', {
    name: 'عميل 95', phone: '01009500001'
  }).id;
  const sale = call('sales:complete', {
    items: [{ id: medId, quantity: 20, unit: 'box' }],
    paidCash: 0, paidCard: 200, paidDeferred: 800,
    customerId: cust
  });
  call('customers:recordPayment', {
    customerId: cust, amount: 800, paymentMethod: 'cash'
  });
  const details = call('sales:getReturnDetails', sale.saleId);
  check('excess default cash in details',
    details.defaultExcessRefundMethod === 'cash');
  const cashBefore = cashOut();
  const preview = call('sales:returnPreview', {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItemOf(sale.saleId), quantity: 20 }],
    reason: 'مرتجع كامل رحلة البيع'
  });
  check('preview card capped at original 200',
    preview.cardRefund === 200, JSON.stringify(preview));
  check('preview excess 800 cash',
    preview.excessRefund === 800 &&
    preview.excessRefundMethod === 'cash' &&
    preview.cashRefund === 800, JSON.stringify(preview));
  const ret = call('sales:return', {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItemOf(sale.saleId), quantity: 20 }],
    reason: 'مرتجع كامل رحلة البيع',
    requestKey: 'phase95-full-return'
  });
  check('return card 200 cash 800 total 1000',
    ret.cardRefund === 200 && ret.cashRefund === 800 &&
    ret.totalRefund === 1000, JSON.stringify(ret));
  check('drawer out exactly cash 800',
    cashOut() - cashBefore === 800);
  check('customer balance stays zero', balanceOf(cust) === 0);
}


// ===== خادم: المستلم أقل من الكاش يرفض البيع كله =====
{
  const salesBefore = one('SELECT COUNT(*) AS c FROM sales').c;
  expectThrow('server refuses received 50 cash due 100', () =>
    call('sales:complete', {
      items: [{ id: medId, quantity: 2, unit: 'box' }],
      receivedCash: 50
    }), 'أقل من الكاش المستحق');
  check('refused sale wrote nothing',
    one('SELECT COUNT(*) AS c FROM sales').c === salesBefore);
  expectThrow('server refuses split received 59.99 cash 60', () =>
    call('sales:complete', {
      items: [{ id: medId, quantity: 2, unit: 'box' }],
      paidCash: 60, paidCard: 40, paidDeferred: 0,
      receivedCash: 59.99
    }), 'أقل من الكاش المستحق');
  expectThrow('server refuses received 99.999 decimals', () =>
    call('sales:complete', {
      items: [{ id: medId, quantity: 2, unit: 'box' }],
      receivedCash: 99.999
    }), 'خانتين عشريتين');
  const okSale = call('sales:complete', {
    items: [{ id: medId, quantity: 2, unit: 'box' }],
    receivedCash: 100
  });
  check('received equal cash due passes', okSale.saleId > 0);
}

// ===== واجهة: تقسيم لا يخترع وسيلة + نية اختصار =====
{
  const fields = {};
  const makeField = (value) => ({
    value: value || '', title: '', disabled: false,
    classList: {
      _set: new Set(),
      add(n) { this._set.add(n); },
      remove(n) { this._set.delete(n); },
      contains(n) { return this._set.has(n); }
    },
    removeAttribute() { this.title = ''; },
    focus() {}, select() {}
  });
  for (const id of ['salePaidCash','salePaidCard','salePaidWallet',
    'salePaidInstapay','salePaidDeferred','saleDiscountValue',
    'saleDiscountType','saleReceived','saleCustomer']) {
    fields[id] = makeField(id === 'saleDiscountValue' ? '0'
      : id === 'saleDiscountType' ? 'amount' : '');
  }
  const splitRegion = sliceBetween(INDEX_HTML,
    'let paidSplitTouched', 'function updateSaleSummary');
  const shortcutFn = sliceBetween(INDEX_HTML,
    'function setSalePaymentMethod', '\ndocument.addEventListener');
  const commitFn = sliceBetween(INDEX_HTML,
    'function commitFocusedCartQuantity',
    '\n// تصفير ما يخص الفاتورة');
  const formatMoneyFn = sliceBetween(INDEX_HTML,
    'function formatMoney(value) {',
    '// تأكيد حذف دفعة عميل');
  const api95 = eval(
    formatMoneyFn + '\n' +
    'const document = { getElementById: (id) => fields[id],' +
    ' activeElement: null, querySelector: () => null };\n' +
    'let saleItems = [{ price: 100, quantity: 1 }];\n' +
    'let submitting = false;\n' +
    'let lastSetQty = null;\n' +
    'function setCartLineQuantity(i, v) {' +
    ' lastSetQty = [i, v];' +
    ' if (Number(v) > 5) return false;' +
    ' saleItems[i].quantity = Number(v); return true; }\n' +
    'function focusSaleField() {}\n' +
    'function updateSaleSummary() { applySplitRemainder(); }\n' +
    'function updateSaleCustomerState() {}\n' +
    splitRegion + '\n' + shortcutFn + '\n' + commitFn +
    '\n;({ applySplitRemainder, resetPaidSplit, setSalePaymentMethod,' +
    ' commitFocusedCartQuantity,' +
    ' setCart: (items) => { saleItems = items; },' +
    ' getCart: () => saleItems,' +
    ' setActive: (el) => { document.activeElement = el; },' +
    ' typeSplit: (id, value) => {' +
    '   paidSplitTouched = true;' +
    '   paymentMethodIntentField = null;' +
    '   explicitSplitFields.add(id);' +
    '   splitRemainderField = id === "salePaidCash" ? null' +
    '     : "salePaidCash";' +
    '   fields[id].value = value;' +
    '   applySplitRemainder(); },' +
    ' intent: () => paymentMethodIntentField })'
  );

  // كاش جزئي 30 من 100: لا فيزا وهمية
  api95.typeSplit('salePaidCash', '30');
  check('partial cash invents no visa',
    fields.salePaidCard.value === '' &&
    fields.salePaidWallet.value === '');
  // محفظة أولًا: الباقي كاش لا فيزا
  api95.resetPaidSplit();
  api95.typeSplit('salePaidWallet', '60');
  check('wallet first remainder cash not visa',
    Number(fields.salePaidCash.value) === 40 &&
    fields.salePaidCard.value === '');
  // إلغاء عميل: كاش60+آجل40 ثم حذف الآجل لا يصنع فيزا
  api95.resetPaidSplit();
  api95.typeSplit('salePaidCash', '60');
  api95.typeSplit('salePaidDeferred', '40');
  fields.salePaidDeferred.value = '';
  api95.applySplitRemainder();
  check('customer cancel invents no visa',
    fields.salePaidCard.value === '' &&
    fields.salePaidCash.value === '60');
  // اختصار فيزا ثم إضافة صنف: نفس الوسيلة تكبر
  api95.resetPaidSplit();
  api95.setCart([{ price: 100, quantity: 1 }]);
  api95.setSalePaymentMethod('salePaidCard');
  check('shortcut visa full 100',
    Number(fields.salePaidCard.value) === 100);
  api95.setCart([{ price: 100, quantity: 1 },
    { price: 50, quantity: 1 }]);
  api95.applySplitRemainder();
  check('add item after shortcut stays visa 150 no cash',
    Number(fields.salePaidCard.value) === 150 &&
    fields.salePaidCash.value === '');
  // اختصار على سلة فاضية ثم إضافة
  api95.resetPaidSplit();
  api95.setCart([]);
  api95.setSalePaymentMethod('salePaidWallet');
  api95.setCart([{ price: 70, quantity: 1 }]);
  api95.applySplitRemainder();
  check('shortcut empty cart then add pays wallet',
    Number(fields.salePaidWallet.value) === 70 &&
    fields.salePaidCash.value === '');
  // كمية معدلة والتركيز فيها تُثبت، والمرفوضة توقف
  api95.setCart([{ price: 10, quantity: 1 }]);
  const qtyEl = {
    value: '3', dataset: { saleIndex: '0' },
    classList: { contains: (c) => c === 'cart-qty-input' },
    focus() {}, select() {}
  };
  api95.setActive(qtyEl);
  check('focused qty 3 commits before complete',
    api95.commitFocusedCartQuantity() === true &&
    api95.getCart()[0].quantity === 3);
  qtyEl.value = '9';
  check('rejected qty blocks complete',
    api95.commitFocusedCartQuantity() === false &&
    api95.getCart()[0].quantity === 3);
}

console.log('phase95 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
