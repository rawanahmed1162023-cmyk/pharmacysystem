'use strict';
// المرحلة 54 (2.14.13): الشراء الآجل من المورد بالمعالجات
// الحقيقية من index.js على قاعدة database.js الحقيقية.
// مثال المالك المحوري: فاتورة 10000 دُفع منها 4000 —
// الدرج أو تسوية الوسيلة ينقصان 4000 فقط والمستحق 6000.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
const PRELOAD = fs.readFileSync(path.join(REPO, 'preload.js'), 'utf8');
const PACKAGE = JSON.parse(
  fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function near(name, actual, expected) {
  check(name, Math.abs(Number(actual) - expected) < 0.005,
    'actual=' + actual + ' expected=' + expected);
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase54-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 })
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.14.13-test',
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

const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export({
  type: 'spki', format: 'pem'
});
// Backup/restore helpers in the handler slice use the
// Database constructor and core-table constants declared in
// the index.js head; extract that block verbatim too.
const headConstants = sliceBetween(
  INDEX_JS, "const Database = require('better-sqlite3');",
  'app.whenReady().then(() => {');
const combined = headConstants + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,')
  .replace(
    /const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;'
  );
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.BACKUP_CORE_TABLES = BACKUP_CORE_TABLES;' +
  '\n;__exports.EXPORT_TABLES = EXPORT_TABLES;' +
  '\n;__exports.RESTORE_REQUIRED_TABLES = RESTORE_REQUIRED_TABLES;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const all = (sql, ...args) => db.prepare(sql).all(...args);
const cashboxSum = (direction, source) => Number(one(
  'SELECT COALESCE(SUM(amount),0) AS s FROM cashbox_transactions ' +
  'WHERE direction = ? AND source = ?', direction, source).s);

const periodStart = new Date(Date.now() - 60000).toISOString();
const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner54', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-54')).lastInsertRowid);
const ownerSession = {
  id: ownerId, username: 'owner54', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: periodStart
};
__exports.setUser({ ...ownerSession });

const shiftId = call('users:create', {
  username: 'shift54', displayName: 'وردية 54',
  password: 'shift-pass-54', role: 'morning'
}).id;
const restrictedId = call('users:create', {
  username: 'restricted54', displayName: 'مقيد 54',
  password: 'restricted-pass-54', role: 'morning'
}).id;
db.prepare(
  'UPDATE users SET permissions_override = ? WHERE id = ?'
).run(JSON.stringify({ add: [], remove: ['purchases:create'] }),
  restrictedId);

const supplierA = call('suppliers:add', { name: 'مورد أ 54' }).id;
const supplierC = call('suppliers:add', { name: 'مورد ج 54' }).id;
const medId = call('medicines:add', {
  name: 'دواء 54', barcode: '54001',
  selling_price: 150, min_stock: 5
}).id;

function buy(supplierId, qty, extra) {
  return call('purchases:complete', {
    supplierId,
    items: [{
      medicineId: medId,
      batchNumber: 'B54-' + Math.random().toString(36).slice(2, 9),
      quantity: qty, purchasePrice: 100, sellingPrice: 150,
      expiryDate: '2028-01-01'
    }],
    ...(extra || {})
  });
}
function purchaseItemId(purchaseId) {
  return one(
    'SELECT id FROM purchase_items WHERE purchase_id = ?',
    purchaseId).id;
}
function supplierRow(id) {
  return call('suppliers:getAll').find(s => s.id === id);
}

// ---------- نقدي كامل بغياب الحقول = السلوك التاريخي ----------
const cashFull = buy(supplierA, 10);
near('absent fields: paid full', cashFull.paidNow, 1000);
check('absent fields: method cash',
  cashFull.paymentMethod === 'cash');
near('absent fields: due zero', cashFull.due, 0);
near('cash full: drawer out 1000',
  cashboxSum('out', 'purchase'), 1000);
near('cash full: supplier balance zero',
  supplierRow(supplierA).balance_due, 0);

// ---------- آجل كامل ----------
const deferred = buy(supplierA, 100,
  { paidNow: 0, paymentMethod: 'cash' });
near('deferred full: due 10000', deferred.due, 10000);
near('deferred full: drawer untouched',
  cashboxSum('out', 'purchase'), 1000);
near('deferred full: balance 10000',
  supplierRow(supplierA).balance_due, 10000);

// ---------- جزئي 10000/4000 كاش ----------
const partialCash = buy(supplierA, 100,
  { paidNow: 4000, paymentMethod: 'cash' });
near('partial cash: due 6000', partialCash.due, 6000);
near('partial cash: drawer out only paid 4000 more',
  cashboxSum('out', 'purchase'), 5000);
near('partial cash: balance 16000',
  supplierRow(supplierA).balance_due, 16000);

// ---------- جزئي 10000/4000 فيزا ----------
const partialCard = buy(supplierC, 100,
  { paidNow: 4000, paymentMethod: 'card' });
near('partial card: due 6000', partialCard.due, 6000);
near('partial card: drawer untouched',
  cashboxSum('out', 'purchase'), 5000);
near('partial card: balance 6000',
  supplierRow(supplierC).balance_due, 6000);

// ---------- تحقق المدفوع الآن ----------
const purchasesBefore = one(
  'SELECT COUNT(*) AS c FROM purchases').c;
expectThrow('paid now above total refused',
  () => buy(supplierA, 10, { paidNow: 1000.01 }), 'أكبر من إجمالي');
expectThrow('negative paid now refused',
  () => buy(supplierA, 10, { paidNow: -1 }), 'غير صحيح');
expectThrow('invalid purchase method refused',
  () => buy(supplierA, 10,
    { paidNow: 10, paymentMethod: 'cheque' }), 'وسيلة الدفع');
check('refused purchases wrote nothing',
  one('SELECT COUNT(*) AS c FROM purchases').c ===
    purchasesBefore);

// ---------- دفعات لاحقة وFIFO وأكبر من المستحق ----------
const pay1 = call('suppliers:pay', {
  supplierId: supplierA, amount: 12000, paymentMethod: 'cash',
  notes: 'دفعة أولى'
});
check('FIFO allocation oldest first',
  pay1.allocations.length === 2 &&
  pay1.allocations[0].purchase_id === deferred.purchaseId &&
  pay1.allocations[0].amount === 10000 &&
  pay1.allocations[1].purchase_id === partialCash.purchaseId &&
  pay1.allocations[1].amount === 2000,
  JSON.stringify(pay1.allocations));
near('pay cash: balance 4000', pay1.balance_due, 4000);
near('pay cash: drawer out supplier_payment 12000',
  cashboxSum('out', 'supplier_payment'), 12000);

expectThrow('payment above due refused',
  () => call('suppliers:pay', {
    supplierId: supplierA, amount: 4000.01,
    paymentMethod: 'cash'
  }), 'أكبر من مستحق المورد');
near('overpay refusal kept balance',
  supplierRow(supplierA).balance_due, 4000);
expectThrow('invalid pay method refused',
  () => call('suppliers:pay', {
    supplierId: supplierA, amount: 10, paymentMethod: 'cheque'
  }), 'وسيلة الدفع');
expectThrow('pay missing supplier refused',
  () => call('suppliers:pay', {
    supplierId: 99999, amount: 10, paymentMethod: 'cash'
  }), 'غير موجود');

const payWallet = call('suppliers:pay', {
  supplierId: supplierA, amount: 1500, paymentMethod: 'wallet',
  recipientNumber: '01005405405'
});
near('pay wallet: balance 2500', payWallet.balance_due, 2500);
near('pay wallet: drawer untouched',
  cashboxSum('out', 'supplier_payment'), 12000);

const payCard = call('suppliers:pay', {
  supplierId: supplierC, amount: 2000, paymentMethod: 'card'
});
near('pay card: balance 4000', payCard.balance_due, 4000);
near('pay card: drawer untouched',
  cashboxSum('out', 'supplier_payment'), 12000);

// ---------- كشف وسجل وتفاصيل ----------
const statementA = call('suppliers:getStatement',
  { supplierId: supplierA });
near('statement balance', statementA.balance_due, 2500);
near('statement total purchases',
  statementA.totals.total_purchases, 21000);
near('statement total paid now',
  statementA.totals.total_paid_now, 5000);
near('statement total payments',
  statementA.totals.total_payments, 13500);
check('statement open invoice is partial one',
  statementA.open_invoices.length === 1 &&
  statementA.open_invoices[0].purchase_id ===
    partialCash.purchaseId &&
  statementA.open_invoices[0].due === 2500,
  JSON.stringify(statementA.open_invoices));
near('statement running balance ends at due',
  statementA.entries[statementA.entries.length - 1]
    .balance_after, 2500);

const historyRow = call('purchases:getAll')
  .find(r => r.id === partialCash.purchaseId);
near('history paid total', historyRow.paid_total, 7500);
near('history due', historyRow.due_amount, 2500);
const details = call('purchases:getDetails',
  partialCash.purchaseId);
near('details paid now', details.purchase.paid_now, 4000);
near('details paid total', details.purchase.paid_total, 7500);
near('details due', details.purchase.due_amount, 2500);

// ---------- بيع فيزا ثم ملخص وردية وتسويات ----------
call('sales:complete', {
  items: [{ id: medId, quantity: 100, unit: 'box' }],
  paidCash: 0, paidCard: 15000, paidDeferred: 0
});
const summaryTo = new Date(Date.now() + 60000).toISOString();
const summary = call('reports:shiftSummary', {
  from: periodStart, to: summaryTo
});
near('shift card settlement net of supplier card out',
  summary.card_total, 9000);
near('shift wallet settlement net of supplier wallet out',
  summary.wallet_total, -1500);
near('day card cumulative net', summary.day_card_total, 9000);
near('day wallet cumulative net',
  summary.day_wallet_total, -1500);
near('shift supplier payments total',
  summary.supplier_payments_total, 15500);
near('shift supplier payments cash split',
  summary.supplier_payments_cash_total, 12000);
near('shift supplier out total', summary.supplier_out_total,
  24500);
near('shift supplier out card split',
  summary.supplier_out_card_total, 6000);
near('shift drawer out cash only', summary.total_out, 17000);
near('shift expected drawer', summary.expected_drawer_total,
  -17000);
const purchaseCashRow = summary.cashbox.find(
  r => r.direction === 'out' && r.source === 'purchase');
const supplierCashRow = summary.cashbox.find(
  r => r.direction === 'out' && r.source === 'supplier_payment');
near('shift cashbox purchase row', purchaseCashRow.total, 5000);
near('shift cashbox supplier payment row',
  supplierCashRow.total, 12000);

// ---------- تقفيل وتسوية مالك ----------
const closing = call('reports:closeShift', {
  counted: 0, from: periodStart, to: summaryTo
});
near('closing expected from cashbox chain',
  closing.expected, -17000);
near('closing variance', closing.variance, 17000);
near('closing day card net', closing.day_card_total, 9000);

const settlement = call('reports:ownerSettlement');
near('owner settlement amount floored at zero',
  settlement.amount, 0);
const afterSettlement = call('reports:shiftSummary', {
  from: new Date().toISOString(),
  to: new Date(Date.now() + 60000).toISOString()
});
near('after settlement day card zero',
  afterSettlement.day_card_total, 0);
near('after settlement day wallet zero',
  afterSettlement.day_wallet_total, 0);
near('after settlement expected drawer zero',
  afterSettlement.expected_drawer_total, 0);

// ---------- مرتجع قبل السداد: إزاحة فقط ----------
const supplierD = call('suppliers:add', { name: 'مورد د 54' }).id;
const deferredD = buy(supplierD, 100,
  { paidNow: 0, paymentMethod: 'cash' });
const cashInBefore = cashboxSum('in', 'purchase_return');
const retBefore = call('purchases:return', {
  purchaseId: deferredD.purchaseId,
  items: [{
    purchaseItemId: purchaseItemId(deferredD.purchaseId),
    quantity: 10
  }],
  reason: 'قبل السداد'
});
near('return before payment: offset', retBefore.dueOffset, 1000);
near('return before payment: cash zero', retBefore.cashRefund, 0);
near('return before payment: due after', retBefore.dueAfter, 9000);
near('return before payment: no cash in',
  cashboxSum('in', 'purchase_return'), cashInBefore);
near('return before payment: balance',
  supplierRow(supplierD).balance_due, 9000);

// مرتجع بعد سداد جزئي وأكبر من المستحق المتبقي
call('suppliers:pay', {
  supplierId: supplierD, amount: 8000, paymentMethod: 'cash'
});
const retAfterPartial = call('purchases:return', {
  purchaseId: deferredD.purchaseId,
  items: [{
    purchaseItemId: purchaseItemId(deferredD.purchaseId),
    quantity: 20
  }],
  reason: 'بعد سداد جزئي'
});
near('return above remaining due: offset capped',
  retAfterPartial.dueOffset, 1000);
near('return above remaining due: excess cash',
  retAfterPartial.cashRefund, 1000);
near('return above remaining due: due zero not negative',
  retAfterPartial.dueAfter, 0);
near('return excess entered drawer',
  cashboxSum('in', 'purchase_return'), cashInBefore + 1000);

// ---------- مرتجع بعد سداد كامل: نقد داخل كله ----------
const supplierE = call('suppliers:add', { name: 'مورد هـ 54' }).id;
const cashE = buy(supplierE, 100,
  { paidNow: 10000, paymentMethod: 'cash' });
const retPaid = call('purchases:return', {
  purchaseId: cashE.purchaseId,
  items: [{
    purchaseItemId: purchaseItemId(cashE.purchaseId),
    quantity: 10
  }],
  reason: 'بعد سداد كامل'
});
near('return after full payment: offset zero',
  retPaid.dueOffset, 0);
near('return after full payment: cash all',
  retPaid.cashRefund, 1000);

// ---------- مرتجع أكبر من مستحق فاتورة جزئية ----------
const supplierF = call('suppliers:add', { name: 'مورد و 54' }).id;
const partialF = buy(supplierF, 100,
  { paidNow: 8000, paymentMethod: 'cash' });
const retF = call('purchases:return', {
  purchaseId: partialF.purchaseId,
  items: [{
    purchaseItemId: purchaseItemId(partialF.purchaseId),
    quantity: 30
  }],
  reason: 'أكبر من المستحق'
});
near('partial return offset', retF.dueOffset, 2000);
near('partial return cash excess', retF.cashRefund, 1000);
near('partial return balance zero',
  supplierRow(supplierF).balance_due, 0);

// مرتجع فاتورة أ الجزئية بعد دفعات FIFO
const retA = call('purchases:return', {
  purchaseId: partialCash.purchaseId,
  items: [{
    purchaseItemId: purchaseItemId(partialCash.purchaseId),
    quantity: 30
  }],
  reason: 'بعد دفعات'
});
near('FIFO invoice return offset', retA.dueOffset, 2500);
near('FIFO invoice return cash', retA.cashRefund, 500);
near('supplier A settled', supplierRow(supplierA).balance_due, 0);

// تقسيم كل مرتجع يساوي إجماليه في القاعدة
const badSplits = one(`
  SELECT COUNT(*) AS c FROM purchase_returns
  WHERE ROUND(total_refund * 100) <>
        ROUND(due_offset * 100) + ROUND(cash_refund * 100)`).c;
check('every purchase return split sums to total',
  badSplits === 0);

// ---------- صلاحيات ----------
__exports.setUser({
  id: shiftId, username: 'shift54', display_name: 'وردية 54',
  role: 'morning', permissions_override: null,
  startedAt: periodStart
});
const shiftPay = call('suppliers:pay', {
  supplierId: supplierC, amount: 500, paymentMethod: 'wallet',
  recipientNumber: '01005405406'
});
near('shift with purchases:create can pay',
  shiftPay.balance_due, 3500);
check('shift payment attributed',
  one('SELECT created_by FROM supplier_payments WHERE id = ?',
    shiftPay.id).created_by === shiftId);

__exports.setUser({
  id: restrictedId, username: 'restricted54',
  display_name: 'مقيد 54', role: 'morning',
  permissions_override: JSON.stringify(
    { add: [], remove: ['purchases:create'] }),
  startedAt: periodStart
});
expectThrow('without purchases:create cannot pay supplier',
  () => call('suppliers:pay', {
    supplierId: supplierC, amount: 100, paymentMethod: 'cash'
  }), 'غير مسموحة');
expectThrow('without purchases:create cannot buy on credit',
  () => buy(supplierC, 1, { paidNow: 0 }), 'غير مسموحة');
check('restricted can still view statement',
  call('suppliers:getStatement', { supplierId: supplierC })
    .balance_due === 3500);
__exports.setUser({ ...ownerSession });

// ---------- تدقيق ----------
const payAudit = all(
  "SELECT * FROM audit_log WHERE action = 'supplier_payment'");
check('supplier payments audited with method and allocation',
  payAudit.length >= 4 &&
  payAudit.some(r => r.details.includes('فاتورة')) &&
  payAudit.every(r => r.user_id !== null));
check('purchase audit carries paid and due',
  all("SELECT details FROM audit_log " +
    "WHERE action = 'purchase_create'")
    .some(r => r.details.includes('المستحق للمورد')));
check('purchase return audit carries split',
  all("SELECT details FROM audit_log " +
    "WHERE action = 'purchase_return'")
    .some(r => r.details.includes('خُصم من مستحق الفاتورة')));

// ---------- تصدير ونسخ واستعادة ----------
check('supplier_payments in backup core tables',
  __exports.BACKUP_CORE_TABLES.includes('supplier_payments'));
check('supplier_payments in export tables',
  __exports.EXPORT_TABLES.includes('supplier_payments'));
check('supplier_payments not required for old restore',
  !__exports.RESTORE_REQUIRED_TABLES
    .includes('supplier_payments'));
const exported = __exports.collectExportTables(db);
const exportedPayments = exported.find(
  t => t.name === 'supplier_payments');
check('export carries supplier payment rows and columns',
  exportedPayments &&
  exportedPayments.columns.includes('payment_method') &&
  exportedPayments.rows.length ===
    one('SELECT COUNT(*) AS c FROM supplier_payments').c);
const exportedPurchases = exported.find(
  t => t.name === 'purchases');
check('export purchases carry paid_now and method',
  exportedPurchases.columns.includes('paid_now') &&
  exportedPurchases.columns.includes('payment_method'));

// نسخة بلا جدول دفعات الموردين (ما قبل 2.14.13) تُقبل
// للاستعادة، وبدء التشغيل يعيد إنشاء الجدول.
db.pragma('wal_checkpoint(TRUNCATE)');
const oldCopyDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'phase54-old-'));
const oldCopyPath = path.join(oldCopyDir, 'pharmacy.db');
fs.copyFileSync(path.join(tempDir, 'pharmacy.db'), oldCopyPath);
const Database = require('better-sqlite3');
const oldDb = new Database(oldCopyPath);
oldDb.exec('DROP TABLE supplier_payments');
oldDb.close();
const inspected = __exports.inspectDatabaseFile(oldCopyPath);
check('old backup missing supplier_payments is restorable',
  inspected.missing.includes('supplier_payments') &&
  !inspected.missingForRestore.includes('supplier_payments'),
  JSON.stringify(inspected.missingForRestore));

// ---------- ترحيل قاعدة قديمة بلا الأعمدة والجدول ----------
const legacyDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'phase54-legacy-'));
const legacyDb = new Database(path.join(legacyDir, 'pharmacy.db'));
legacyDb.exec(`
  CREATE TABLE suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
    phone TEXT, address TEXT, notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT, supplier_id INTEGER,
    invoice_number TEXT, total REAL NOT NULL DEFAULT 0,
    notes TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE purchase_returns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL,
    total_refund REAL NOT NULL DEFAULT 0, reason TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  INSERT INTO suppliers (id, name) VALUES (1, 'مورد قديم');
  INSERT INTO purchases (id, supplier_id, total)
    VALUES (1, 1, 10000);
  INSERT INTO purchase_returns (id, purchase_id, total_refund)
    VALUES (1, 1, 500);
`);
legacyDb.close();
const childCode = `
  const path = require('path');
  const dir = process.argv[1];
  const repo = process.argv[2];
  const stub = { app: { getPath: () => dir } };
  const orig = module.constructor._load;
  module.constructor._load = function (r, p, m) {
    if (r === 'electron') return stub;
    return orig.call(this, r, p, m);
  };
  const db = require(path.join(repo, 'database.js'));
  const purchase = db.prepare(
    'SELECT paid_now, payment_method FROM purchases WHERE id = 1'
  ).get();
  const ret = db.prepare(
    'SELECT due_offset, cash_refund FROM purchase_returns WHERE id = 1'
  ).get();
  const table = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' " +
    "AND name = 'supplier_payments'").get();
  console.log(JSON.stringify({ purchase, ret, table: !!table }));
`;
const childOut = execFileSync(process.execPath,
  ['-e', childCode, legacyDir, REPO],
  { encoding: 'utf8', env: process.env });
const migrated = JSON.parse(childOut.trim().split('\n').pop());
near('legacy purchase migrated paid full',
  migrated.purchase.paid_now, 10000);
check('legacy purchase migrated cash',
  migrated.purchase.payment_method === 'cash');
near('legacy return migrated cash refund',
  migrated.ret.cash_refund, 500);
near('legacy return migrated offset zero',
  migrated.ret.due_offset, 0);
check('legacy migration creates supplier_payments',
  migrated.table === true);

// ---------- واجهة وإصدار ----------
check('package version is semver',
  /^\d+\.\d+\.\d+$/.test(PACKAGE.version));
check('ui version badge matches package.json',
  INDEX_HTML.includes('الإصدار ' + PACKAGE.version));
check('misleading on-account placeholder removed',
  !INDEX_HTML.includes('دفعة على الحساب'));
check('purchase form paid now and live due present',
  INDEX_HTML.includes('id="purchasePaidNow"') &&
  INDEX_HTML.includes('id="purchasePaymentMethod"') &&
  INDEX_HTML.includes('id="purchaseDueLive"') &&
  INDEX_HTML.includes('updatePurchaseDueLive'));
check('suppliers screen due pay statement present',
  INDEX_HTML.includes('المستحق للمورد') &&
  INDEX_HTML.includes('showSupplierStatement') &&
  INDEX_HTML.includes('recordSupplierPaymentFromForm') &&
  INDEX_HTML.includes('id="supplierStatementPanel"'));
check('history and print paid due present',
  INDEX_HTML.includes('id="printPurchasePaid"') &&
  INDEX_HTML.includes('id="printPurchaseDue"') &&
  INDEX_HTML.includes('purchase.paid_total'));
check('preload supplier channels present',
  PRELOAD.includes('suppliers:getStatement') &&
  PRELOAD.includes('suppliers:pay'));
check('shift summary supplier lines present',
  INDEX_HTML.includes('supplier_payments_total') &&
  INDEX_HTML.includes('out:supplier_payment'));

console.log(
  'phase54 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
