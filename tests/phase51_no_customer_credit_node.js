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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase51-'));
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
// Backup/restore helpers in the handler slice use the
// Database constructor and core-table constants declared in
// the index.js head; extract that block verbatim too.
const headConstants = sliceBetween(
  INDEX_JS, "const Database = require('better-sqlite3');",
  'app.whenReady().then(() => {');
const combined = headConstants + sliceBetween(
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
  .run(__exports.hashPassword('owner-pass-51')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
call('settings:update', { pharmacy_name: 'صيدلية الاختبار' });

// ---------- تجهيز: 40 علبة بسعر شراء 30 وبيع 50 ----------
const supplierId = call('suppliers:add', { name: 'مورد 51' }).id;
const medId = call('medicines:add', {
  name: 'دواء بند اتنين', barcode: '51001',
  selling_price: 50, min_stock: 5
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P51-1',
  items: [{
    medicineId: medId, batchNumber: 'B51', quantity: 40,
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
    reason: 'مرتجع اختبار بند اتنين',
    requestKey: 'phase51-' + (++keySeq)
  });
}

// ---------- ١: سداد كامل ثم مرتجع — كاش وقت المرتجع ----------
const ahmed = call('customers:add',
  { name: 'أحمد 51', phone: '01005100001' }).id;
const saleA = call('sales:complete', {
  items: [{ id: medId, quantity: 10, unit: 'box' }],
  paidCash: 0, paidDeferred: 500, customerId: ahmed
});
call('customers:recordPayment',
  { customerId: ahmed, amount: 500, paymentMethod: 'cash' });
check('ahmed settled to zero', balanceOf(ahmed) === 0);
const stockBeforeA = stockQty();
const cashBeforeA = cashOut();
const retA = doReturn(saleA.saleId, 6); // 300
check('return after full payment refunds 300 cash',
  retA.totalRefund === 300 && retA.cashRefund === 300 &&
  retA.deferredRefund === 0, JSON.stringify(retA));
check('no credit balance created', balanceOf(ahmed) === 0);
check('cash left drawer recorded once',
  cashOut() - cashBeforeA === 300);
check('stock restored by return', stockQty() - stockBeforeA === 6);
const auditA = one(
  "SELECT details FROM audit_log WHERE action = 'sale_return' " +
  'ORDER BY id DESC LIMIT 1');
check('audit shows cash out and zero debt reduction',
  auditA.details.includes('نقد خارج من الدرج 300') &&
  auditA.details.includes('تخفيض دين العميل 0'), auditA.details);

// ---------- ٢: دين أكبر من المرتجع — خصم من الدين فقط ----------
const badr = call('customers:add',
  { name: 'بدر 51', phone: '01005100002' }).id;
const saleB = call('sales:complete', {
  items: [{ id: medId, quantity: 10, unit: 'box' }],
  paidCash: 0, paidDeferred: 500, customerId: badr
});
const cashBeforeB = cashOut();
const retB = doReturn(saleB.saleId, 2); // 100
check('return within debt reduces debt only',
  retB.cashRefund === 0 && retB.deferredRefund === 100 &&
  balanceOf(badr) === 400, JSON.stringify(retB));
check('no cash out when debt absorbs return',
  cashOut() === cashBeforeB);

// ---------- ٣: دين أصغر من نصيب الآجل — الباقي كاش ----------
call('customers:recordPayment',
  { customerId: badr, amount: 350, paymentMethod: 'cash' });
check('badr debt now 50', balanceOf(badr) === 50);
const retB2 = doReturn(saleB.saleId, 2); // 100: 50 دين + 50 كاش
check('excess over debt paid cash at return',
  retB2.deferredRefund === 50 && retB2.cashRefund === 50 &&
  balanceOf(badr) === 0, JSON.stringify(retB2));

// ---------- ٤: مرتجع جزئي متتابع بعد التسوية ----------
const retB3 = doReturn(saleB.saleId, 1); // 50 كاش
check('sequential partial after settlement all cash',
  retB3.cashRefund === 50 && retB3.deferredRefund === 0 &&
  balanceOf(badr) === 0, JSON.stringify(retB3));

// ---------- ٥: بيع مختلط كاش/آجل بعد سداد الآجل ----------
const carmen = call('customers:add',
  { name: 'كارمن 51', phone: '01005100003' }).id;
const saleC = call('sales:complete', {
  items: [{ id: medId, quantity: 4, unit: 'box' }],
  paidCash: 100, paidDeferred: 100, customerId: carmen
});
call('customers:recordPayment',
  { customerId: carmen, amount: 100, paymentMethod: 'cash' });
const retC = doReturn(saleC.saleId, 2); // 100: نصيب كاش 50 + آجل 50
check('mixed sale return after settlement all cash',
  retC.cashRefund === 100 && retC.deferredRefund === 0 &&
  balanceOf(carmen) === 0, JSON.stringify(retC));

// ---------- ٦: بيع نقدي بلا عميل ----------
const saleD = call('sales:complete', {
  items: [{ id: medId, quantity: 2, unit: 'box' }],
  paidCash: 100
});
const retD = doReturn(saleD.saleId, 1);
check('cash sale return cash', retD.cashRefund === 50 &&
  retD.deferredRefund === 0, JSON.stringify(retD));

// ---------- ٧: فاتورة آجلة قديمة بلا عميل (بيانات مزروعة) ----------
const legacySaleId = Number(db.prepare(`
  INSERT INTO sales (total, discount, paid_cash, paid_card,
    customer_id, deferred_amount, paid_wallet, paid_instapay)
  VALUES (100, 0, 0, 0, NULL, 100, 0, 0)`).run().lastInsertRowid);
const legacyItemId = Number(db.prepare(`
  INSERT INTO sale_items (sale_id, medicine_id, medicine_name,
    quantity, unit_price, line_total, unit)
  VALUES (?, ?, 'دواء بند اتنين', 2, 50, 100, 'box')`)
  .run(legacySaleId, medId).lastInsertRowid);
const batchId = one(
  'SELECT id FROM batches WHERE medicine_id = ? LIMIT 1', medId).id;
db.prepare(`
  INSERT INTO sale_item_batches
    (sale_item_id, batch_id, quantity, unit_cost)
  VALUES (?, ?, 2, 30)`).run(legacyItemId, batchId);
db.prepare('UPDATE batches SET quantity = quantity - 2 WHERE id = ?')
  .run(batchId);
const cashBeforeLegacy = cashOut();
const retLegacy = call('sales:return', {
  saleId: legacySaleId,
  items: [{ saleItemId: legacyItemId, quantity: 1 }],
  reason: 'مرتجع فاتورة قديمة بلا عميل',
  requestKey: 'phase51-legacy'
});
check('legacy deferred sale without customer refunds cash',
  retLegacy.cashRefund === 50 && retLegacy.deferredRefund === 0,
  JSON.stringify(retLegacy));
check('legacy cash recorded in drawer',
  cashOut() - cashBeforeLegacy === 50);

// ---------- ٨: لا رصيد سالب في أي عرض ----------
const allCustomers = call('customers:getAll');
check('customers list balances never negative',
  allCustomers.every(c => c.balance >= 0),
  JSON.stringify(allCustomers.map(c => c.balance)));
const statement = call('customers:getStatement', { customerId: ahmed });
check('statement balance never negative',
  statement.balance >= 0 &&
  statement.entries.every(e => e.balance_after >= 0),
  JSON.stringify(statement.balance));
check('UI has no credit-balance wording',
  !INDEX_HTML.includes('له رصيد دائن'));

// ---------- ٩: سداد فوق الدين ما زال مرفوضًا ----------
expectThrow('overpayment still refused', () =>
  call('customers:recordPayment',
    { customerId: ahmed, amount: 1, paymentMethod: 'cash' }),
  'أكبر من رصيد العميل');


// ---------- ١٠: وسيلة رد الفائض باختيار الكاشير ----------
const methodCases = [
  ['cash', 'cashRefund'], ['card', 'cardRefund'],
  ['wallet', 'walletRefund'], ['instapay', 'instapayRefund']
];
let phoneSeq = 10;
for (const [method, field] of methodCases) {
  const cust = call('customers:add', {
    name: 'عميل وسيلة ' + method,
    phone: '010051000' + (phoneSeq++)
  }).id;
  const saleM = call('sales:complete', {
    items: [{ id: medId, quantity: 2, unit: 'box' }],
    paidCash: 0, paidDeferred: 100, customerId: cust
  });
  call('customers:recordPayment',
    { customerId: cust, amount: 100, paymentMethod: 'cash' });
  const cashBeforeM = cashOut();
  const previewM = call('sales:returnPreview', {
    saleId: saleM.saleId,
    items: [{ saleItemId: saleItemOf(saleM.saleId), quantity: 1 }],
    reason: 'رد بوسيلة مختارة',
    excessRefundMethod: method
  });
  check('preview excess via ' + method,
    previewM[field] === 50 && previewM.excessRefund === 50 &&
    previewM.excessRefundMethod === method,
    JSON.stringify(previewM));
  const retM = call('sales:return', {
    saleId: saleM.saleId,
    items: [{ saleItemId: saleItemOf(saleM.saleId), quantity: 1 }],
    reason: 'رد بوسيلة مختارة',
    excessRefundMethod: method,
    requestKey: 'phase51-method-' + method
  });
  check('excess refunded via ' + method,
    retM[field] === 50 && retM.deferredRefund === 0 &&
    balanceOf(cust) === 0, JSON.stringify(retM));
  check('drawer touched only for cash (' + method + ')',
    cashOut() - cashBeforeM === (method === 'cash' ? 50 : 0));
  check('method stored on return row (' + method + ')',
    one('SELECT excess_refund_method AS m FROM sale_returns WHERE id = ?',
      retM.returnId).m === method);
  const auditM = one(
    "SELECT details FROM audit_log WHERE action = 'sale_return' " +
    'ORDER BY id DESC LIMIT 1');
  check('audit names refund method (' + method + ')',
    auditM.details.includes('فائض فوق الدين رُد 50 بوسيلة'),
    auditM.details);
}
expectThrow('invalid refund method rejected', () =>
  call('sales:returnPreview', {
    saleId: saleA.saleId,
    items: [{ saleItemId: saleItemOf(saleA.saleId), quantity: 1 }],
    reason: 'وسيلة غريبة',
    excessRefundMethod: 'bitcoin'
  }), 'وسيلة رد المرتجع غير صحيحة');
check('UI refund method selector wired',
  INDEX_HTML.includes('id="returnExcessMethod"') &&
  INDEX_HTML.includes('excessRefundMethod'));

// تسوية الوسائل في ملخص الوردية تنقص بالرد غير النقدي.
const summaryNow = call('reports:shiftSummary', {
  from: new Date(Date.now() - 86400e3).toISOString(),
  to: new Date(Date.now() + 3600e3).toISOString()
});
check('shift settlement card reduced by card excess refund',
  summaryNow.card_total === -50, JSON.stringify(summaryNow.card_total));
check('shift settlement wallet reduced by wallet excess refund',
  summaryNow.wallet_total === -50,
  JSON.stringify(summaryNow.wallet_total));
check('shift settlement instapay reduced by instapay excess refund',
  summaryNow.instapay_total === -50,
  JSON.stringify(summaryNow.instapay_total));

console.log('phase51 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
