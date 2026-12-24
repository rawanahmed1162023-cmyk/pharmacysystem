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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase52-'));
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
  .run(__exports.hashPassword('owner-pass-52')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
call('settings:update', { pharmacy_name: 'صيدلية الاختبار' });

// ---------- تجهيز: 40 علبة بسعر شراء 30 وبيع 50 ----------
const supplierId = call('suppliers:add', { name: 'مورد 52' }).id;
const medId = call('medicines:add', {
  name: 'دواء وسيلة الرد', barcode: '52001',
  selling_price: 50, min_stock: 5
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P52-1',
  items: [{
    medicineId: medId, batchNumber: 'B52', quantity: 200,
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
let keySeq = 0;
function doReturn(saleId, qty) {
  return call('sales:return', {
    saleId,
    items: [{ saleItemId: saleItemOf(saleId), quantity: qty }],
    reason: 'مرتجع اختبار وسيلة الرد',
    requestKey: 'phase52-' + (++keySeq)
  });
}


// افتراضي فائض الآجل كاش دائمًا (2.19.27): بيع 100
// (50 وسيلة + 50 آجل)، سداد الآجل، مرتجع علبة 50 بلا
// اختيار — الأصلي 25 على وسيلته والفائض 25 كاش.
const methodField = {
  cash: 'cashRefund', card: 'cardRefund',
  wallet: 'walletRefund', instapay: 'instapayRefund'
};
const paidField = {
  cash: 'paidCash', card: 'paidCard',
  wallet: 'paidWallet', instapay: 'paidInstapay'
};
let phoneSeq = 20;
function makeSale(payments, boxes) {
  const cust = call('customers:add', {
    name: 'عميل 52 ' + (++phoneSeq),
    phone: '010052000' + phoneSeq
  }).id;
  const sale = call('sales:complete', Object.assign({
    items: [{ id: medId, quantity: boxes, unit: 'box' }],
    paidCash: 0, paidDeferred: 0, customerId: cust
  }, payments));
  if (payments.paidDeferred > 0) {
    call('customers:recordPayment', {
      customerId: cust, amount: payments.paidDeferred,
      paymentMethod: 'cash'
    });
  }
  return { cust, saleId: sale.saleId };
}
for (const method of Object.keys(methodField)) {
  const payments = { paidDeferred: 50 };
  payments[paidField[method]] = 50;
  const { cust, saleId } = makeSale(payments, 2);
  const details = call('sales:getReturnDetails', saleId);
  check('default excess is cash (' + method + ')',
    details.defaultExcessRefundMethod === 'cash',
    JSON.stringify(details.defaultExcessRefundMethod));
  const cashBefore = cashOut();
  const preview = call('sales:returnPreview', {
    saleId,
    items: [{ saleItemId: saleItemOf(saleId), quantity: 1 }],
    reason: 'افتراضي الوسيلة الأصلية'
  });
  check('preview without choice excess cash (' + method + ')',
    preview.excessRefund === 25 &&
    preview.excessRefundMethod === 'cash' &&
    preview.defaultExcessRefundMethod === 'cash' &&
    preview[methodField[method]] === (method === 'cash' ? 50 : 25) &&
    preview.cashRefund === (method === 'cash' ? 50 : 25),
    JSON.stringify(preview));
  const ret = call('sales:return', {
    saleId,
    items: [{ saleItemId: saleItemOf(saleId), quantity: 1 }],
    reason: 'افتراضي الوسيلة الأصلية',
    requestKey: 'phase52-default-' + method
  });
  check('return without choice excess cash (' + method + ')',
    ret[methodField[method]] === (method === 'cash' ? 50 : 25) &&
    ret.cashRefund === (method === 'cash' ? 50 : 25) &&
    balanceOf(cust) === 0,
    JSON.stringify(ret));
  check('drawer gets cash excess (' + method + ')',
    cashOut() - cashBefore === (method === 'cash' ? 50 : 25));
  check('stored method is cash default (' + method + ')',
    one('SELECT excess_refund_method AS m FROM sale_returns WHERE id = ?',
      ret.returnId).m === 'cash');
}

// تغيير حر: أصلية فيزا والرد كاش، وأصلية كاش والرد محفظة،
// وأصلية محفظة والرد إنستا باي، وأصلية إنستا باي والرد فيزا.
const changeCases = [
  ['card', 'cash'], ['cash', 'wallet'],
  ['wallet', 'instapay'], ['instapay', 'card']
];
for (const [original, chosen] of changeCases) {
  const payments = { paidDeferred: 50 };
  payments[paidField[original]] = 50;
  const { cust, saleId } = makeSale(payments, 2);
  const cashBefore = cashOut();
  const ret = call('sales:return', {
    saleId,
    items: [{ saleItemId: saleItemOf(saleId), quantity: 1 }],
    reason: 'رد فعلي بوسيلة تانية',
    excessRefundMethod: chosen,
    requestKey: 'phase52-change-' + original + '-' + chosen
  });
  check('change ' + original + ' -> ' + chosen + ' honoured',
    ret.excessRefundMethod === chosen &&
    ret[methodField[chosen]] >= 25 &&
    ret[methodField[original]] >= 25 &&
    balanceOf(cust) === 0, JSON.stringify(ret));
  check('drawer follows chosen cash only (' + original + '->' + chosen + ')',
    cashOut() - cashBefore ===
      (original === 'cash' ? 25 : 0) + (chosen === 'cash' ? 25 : 0));
  const audit = one(
    "SELECT details FROM audit_log WHERE action = 'sale_return' " +
    'ORDER BY id DESC LIMIT 1');
  check('audit flags non-default method (' + original + '->' + chosen + ')',
    chosen === 'cash'
      ? !audit.details.includes('مختلفة عن الافتراضي')
      : audit.details.includes('مختلفة عن الافتراضي'),
    audit.details);
}

// مختلط: الافتراضي كاش مهما كانت الأكبر.
{
  const { saleId } = makeSale(
    { paidCard: 60, paidWallet: 20, paidDeferred: 20 }, 2);
  const details = call('sales:getReturnDetails', saleId);
  check('mixed default excess is cash',
    details.defaultExcessRefundMethod === 'cash',
    details.defaultExcessRefundMethod);
}
{
  const { saleId } = makeSale(
    { paidCash: 60, paidCard: 60, paidDeferred: 80 }, 4);
  const details = call('sales:getReturnDetails', saleId);
  check('mixed tie default is cash by documented order',
    details.defaultExcessRefundMethod === 'cash',
    details.defaultExcessRefundMethod);
}
// آجل بالكامل بعد السداد: الافتراضي كاش.
{
  const { saleId } = makeSale({ paidDeferred: 100 }, 2);
  const details = call('sales:getReturnDetails', saleId);
  check('pure deferred default is cash',
    details.defaultExcessRefundMethod === 'cash',
    details.defaultExcessRefundMethod);
}

// واجهة: تعليم الافتراضي وتنبيه الاختلاف.
check('UI sets selector to original method',
  INDEX_HTML.includes('result.defaultExcessRefundMethod') &&
  INDEX_HTML.includes('updateReturnExcessMethodHint'));
check('UI warns when method differs from cash default',
  INDEX_HTML.includes('مختلفة عن الافتراضي'));

console.log('phase52 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
