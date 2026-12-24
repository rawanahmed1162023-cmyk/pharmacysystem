'use strict';
// دفعة 2026-12-14 الخادمية: تسوية/تقفيل، مرتجع شراء بوسيلة
// رد، صلاحيات طازجة، تصدير وتسميات، idempotency وذرية
// تدقيق، تقارير وحدود مدخلات، تصدير مجزأ.
// المعالجات الحقيقية من index.js على قاعدة database.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase57-'));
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
  getVersion: () => 'test',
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
// Database وثوابت النسخ انتقلت لرأس index.js قبل whenReady
// بين علامتي التهيئة؛ تُستخرج وتُسبق للشريحة الرئيسية.
const backupHeader = sliceBetween(INDEX_JS,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,')
  .replace(
    /const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;'
  );
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;' +
  '\n;__exports.BACKUP_CORE_TABLES = BACKUP_CORE_TABLES;' +
  '\n;__exports.EXPORT_TABLES = EXPORT_TABLES;' +
  '\n;__exports.RESTORE_REQUIRED_TABLES = RESTORE_REQUIRED_TABLES;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const count = (table) =>
  one('SELECT COUNT(*) AS c FROM ' + table).c;
const cashboxSum = (direction, source) => Number(one(
  'SELECT COALESCE(SUM(amount),0) AS s FROM cashbox_transactions ' +
  'WHERE direction = ? AND source = ?', direction, source).s);

const periodStart = new Date(Date.now() - 60000).toISOString();
const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner57', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-57')).lastInsertRowid);
const ownerSession = {
  id: ownerId, username: 'owner57', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: periodStart
};
__exports.setUser({ ...ownerSession });

const supplierA = call('suppliers:add', { name: 'مورد أ 57' }).id;
const supplierB = call('suppliers:add', { name: 'مورد ب 57' }).id;
const medId = call('medicines:add', {
  name: 'دواء 57', barcode: '57001',
  selling_price: 150, min_stock: 5
}).id;
// عهدة درج افتتاحية حتى يكون المتوقع موجبًا عند التسوية.
call('treasury:addManual', {
  direction: 'in', amount: 20000, notes: 'عهدة افتتاحية 57'
});

let batchSeq = 0;
function buy(supplierId, qty, extra) {
  return call('purchases:complete', {
    supplierId,
    items: [{
      medicineId: medId,
      batchNumber: 'B57-' + (++batchSeq),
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

// مخزون أساسي: 100 علبة كاش 10000.
buy(supplierA, 100);

// ---------- 5أ: بيع بمفتاح محاولة ----------
const salePayload = {
  items: [{ id: medId, quantity: 10, unit: 'box' }],
  paidCash: 1500, attempt_key: 'sale-57-1'
};
const sale1 = call('sales:complete', salePayload);
const salesAfter1 = count('sales');
const sale1Again = call('sales:complete', { ...salePayload });
check('5a sale same key same result',
  sale1Again.saleId === sale1.saleId);
check('5a sale same key no second invoice',
  count('sales') === salesAfter1);
near('5a sale cash entered once',
  cashboxSum('in', 'sale'), 1500);
expectThrow('5a sale same key different request refused',
  () => call('sales:complete', {
    items: [{ id: medId, quantity: 1, unit: 'box' }],
    paidCash: 150, attempt_key: 'sale-57-1'
  }));
expectThrow('5a sale failure does not burn key (setup)',
  () => call('sales:complete', {
    items: [{ id: medId, quantity: 99999, unit: 'box' }],
    paidCash: 1, attempt_key: 'sale-57-fail'
  }));
const saleRetry = call('sales:complete', {
  items: [{ id: medId, quantity: 1, unit: 'box' }],
  paidCash: 150, attempt_key: 'sale-57-fail'
});
check('5a sale corrected retry succeeds', saleRetry.saleId > 0);
const saleNoKey1 = call('sales:complete', {
  items: [{ id: medId, quantity: 1, unit: 'box' }], paidCash: 150
});
const saleNoKey2 = call('sales:complete', {
  items: [{ id: medId, quantity: 1, unit: 'box' }], paidCash: 150
});
check('5a sale without key behaves as before',
  saleNoKey1.saleId !== saleNoKey2.saleId);

// ---------- 5أ: شراء بمفتاح محاولة ----------
const cardBuyPayload = {
  supplierId: supplierA,
  items: [{
    medicineId: medId, batchNumber: 'B57-card',
    quantity: 10, purchasePrice: 100, sellingPrice: 150,
    expiryDate: '2028-01-01'
  }],
  paidNow: 1000, paymentMethod: 'card',
  attempt_key: 'pur-57-1'
};
const cardBuy = call('purchases:complete', cardBuyPayload);
const purchasesAfterCard = count('purchases');
const cardBuyAgain = call('purchases:complete',
  JSON.parse(JSON.stringify(cardBuyPayload)));
check('5a purchase same key same result',
  cardBuyAgain.purchaseId === cardBuy.purchaseId);
check('5a purchase same key no second invoice',
  count('purchases') === purchasesAfterCard);
expectThrow('5a purchase same key different request refused',
  () => call('purchases:complete', {
    ...JSON.parse(JSON.stringify(cardBuyPayload)),
    paidNow: 500
  }));
// فشل تحذير فاتورة مكررة لا يحرق المفتاح.
buy(supplierA, 1, { invoiceNumber: 'INV-57' });
expectThrow('5a duplicate invoice warning (setup)',
  () => buy(supplierA, 1, {
    invoiceNumber: 'INV-57', attempt_key: 'pur-57-dup'
  }), 'DUPLICATE_INVOICE');
const dupRetry = buy(supplierA, 1, {
  invoiceNumber: 'INV-57', attempt_key: 'pur-57-dup',
  confirmDuplicateInvoice: true
});
check('5a purchase corrected retry succeeds',
  dupRetry.purchaseId > 0);
const buyNoKey1 = buy(supplierA, 1);
const buyNoKey2 = buy(supplierA, 1);
check('5a purchase without key behaves as before',
  buyNoKey1.purchaseId !== buyNoKey2.purchaseId);

// ---------- 5أ: دفعة عميل ----------
const customerId = call('customers:add',
  { name: 'عميل 57', phone: '01005700001' }).id;
call('sales:complete', {
  items: [{ id: medId, quantity: 4, unit: 'box' }],
  paidCash: 0, paidDeferred: 600, customerId
});
const cpPayload = {
  customerId, amount: 200, paymentMethod: 'cash',
  attempt_key: 'cp-57-1'
};
const cp1 = call('customers:recordPayment', cpPayload);
const cpCount = count('customer_payments');
const cpAgain = call('customers:recordPayment', { ...cpPayload });
check('5a customer payment same key same result',
  JSON.stringify(cpAgain) === JSON.stringify(cp1));
check('5a customer payment no second row',
  count('customer_payments') === cpCount);
expectThrow('5a customer payment same key different refused',
  () => call('customers:recordPayment', {
    customerId, amount: 100, paymentMethod: 'cash',
    attempt_key: 'cp-57-1'
  }));
expectThrow('5a customer payment failure setup',
  () => call('customers:recordPayment', {
    customerId, amount: 100, paymentMethod: 'cheque',
    attempt_key: 'cp-57-fail'
  }));
call('customers:recordPayment', {
  customerId, amount: 100, paymentMethod: 'cash',
  attempt_key: 'cp-57-fail'
});
check('5a customer payment corrected retry succeeds',
  count('customer_payments') === cpCount + 1);
call('customers:recordPayment',
  { customerId, amount: 50, paymentMethod: 'cash' });
call('customers:recordPayment',
  { customerId, amount: 50, paymentMethod: 'cash' });
check('5a customer payment without key twice',
  count('customer_payments') === cpCount + 3);

// ---------- 5أ: دفعة مورد ----------
const deferredBuy = buy(supplierB, 10,
  { paidNow: 0, paymentMethod: 'cash' });
const spPayload = {
  supplierId: supplierB, amount: 300, paymentMethod: 'cash',
  attempt_key: 'sp-57-1'
};
const sp1 = call('suppliers:pay', spPayload);
const spCount = count('supplier_payments');
const spAgain = call('suppliers:pay', { ...spPayload });
check('5a supplier payment same key same result',
  JSON.stringify(spAgain) === JSON.stringify(sp1));
check('5a supplier payment no second row',
  count('supplier_payments') === spCount);
expectThrow('5a supplier payment same key different refused',
  () => call('suppliers:pay', {
    supplierId: supplierB, amount: 100, paymentMethod: 'cash',
    attempt_key: 'sp-57-1'
  }));
expectThrow('5a supplier overpay failure setup',
  () => call('suppliers:pay', {
    supplierId: supplierB, amount: 99999, paymentMethod: 'cash',
    attempt_key: 'sp-57-fail'
  }));
call('suppliers:pay', {
  supplierId: supplierB, amount: 200, paymentMethod: 'cash',
  attempt_key: 'sp-57-fail'
});
call('suppliers:pay',
  { supplierId: supplierB, amount: 100, paymentMethod: 'cash' });
call('suppliers:pay',
  { supplierId: supplierB, amount: 100, paymentMethod: 'cash' });
check('5a supplier payment retries and no-key rows',
  count('supplier_payments') === spCount + 3);

// ---------- 2ب: مرتجع شراء بوسيلة رد ----------
function purchaseReturn(purchaseId, qty, extra) {
  return call('purchases:return', {
    purchaseId,
    items: [{
      purchaseItemId: purchaseItemId(purchaseId), quantity: qty
    }],
    reason: 'مرتجع 57',
    ...(extra || {})
  });
}
const cashReturnInBefore = cashboxSum('in', 'purchase_return');
// شراء فيزا كامل: الافتراضي فيزا، لا كاش للدرج.
const retCard = purchaseReturn(cardBuy.purchaseId, 2);
check('2b default refund method is original card',
  retCard.refund_method === 'card', JSON.stringify(retCard));
near('2b card refund amount', retCard.cardRefund, 200);
near('2b card refund no cash', retCard.cashRefund, 0);
near('2b card refund no drawer movement',
  cashboxSum('in', 'purchase_return'), cashReturnInBefore);
near('2b card refund column recorded', one(
  'SELECT card_refund AS v FROM purchase_returns WHERE id = ?',
  retCard.returnId).v, 200);
// visa مقبولة وتُخزَّن card.
const retVisa = purchaseReturn(cardBuy.purchaseId, 1,
  { refund_method: 'visa' });
check('2b visa accepted canonical card',
  retVisa.refund_method === 'card' && retVisa.cardRefund === 100);
// كاش صريح يدخل الدرج.
const retCash = purchaseReturn(cardBuy.purchaseId, 1,
  { refund_method: 'cash' });
near('2b explicit cash enters drawer',
  cashboxSum('in', 'purchase_return'),
  cashReturnInBefore + 100);
near('2b explicit cash result', retCash.cashRefund, 100);
// محفظة وإنستاباي.
const walletBuy = buy(supplierA, 5,
  { paidNow: 500, paymentMethod: 'wallet',
    recipientNumber: '01005705705' });
const retWallet = purchaseReturn(walletBuy.purchaseId, 2,
  { refund_method: 'wallet' });
near('2b wallet refund recorded', retWallet.walletRefund, 200);
near('2b wallet refund no drawer',
  cashboxSum('in', 'purchase_return'),
  cashReturnInBefore + 100);
const instapayBuy = buy(supplierA, 5,
  { paidNow: 500, paymentMethod: 'instapay',
    recipientNumber: '01005705706' });
const retInstapay = purchaseReturn(instapayBuy.purchaseId, 1);
check('2b default instapay from original',
  retInstapay.refund_method === 'instapay' &&
  retInstapay.instapayRefund === 100);
// خصم المستحق أولًا: مستحق مورد ب المتبقي 300، مرتجع 500.
const retDue = purchaseReturn(deferredBuy.purchaseId, 5);
near('2b due offset first', retDue.dueOffset, 300);
near('2b only excess refunded cash', retDue.cashRefund, 200);
near('2b due after zero', retDue.dueAfter, 0);
const dueDetails = call('purchases:getDetails',
  deferredBuy.purchaseId).purchase;
near('4b returns total field', dueDetails.returns_total, 500);
near('4b deduction from due field',
  dueDetails.return_deduction_from_due, 300);
// وسيلة فاسدة تُرفض بلا صف.
const returnsBeforeBad = count('purchase_returns');
expectThrow('2b invalid refund method refused',
  () => purchaseReturn(cardBuy.purchaseId, 1,
    { refund_method: 'cheque' }));
check('2b invalid method wrote nothing',
  count('purchase_returns') === returnsBeforeBad);
// idempotency المرتجع محفوظ ويقبل attempt_key.
const retKeyPayload = {
  purchaseId: cardBuy.purchaseId,
  items: [{
    purchaseItemId: purchaseItemId(cardBuy.purchaseId),
    quantity: 1
  }],
  reason: 'مرتجع 57 بمفتاح', refund_method: 'cash',
  attempt_key: 'pr-57-1'
};
const retKey1 = call('purchases:return', retKeyPayload);
const cashAfterRetKey = cashboxSum('in', 'purchase_return');
const retKeyAgain = call('purchases:return',
  JSON.parse(JSON.stringify(retKeyPayload)));
check('2b return idempotency same key',
  retKeyAgain.returnId === retKey1.returnId);
near('2b return idempotency no second cash',
  cashboxSum('in', 'purchase_return'), cashAfterRetKey);
expectThrow('2b return same key different refused',
  () => call('purchases:return', {
    ...JSON.parse(JSON.stringify(retKeyPayload)),
    refund_method: 'wallet'
  }));
// تسوية الوسائل في ملخص الوردية: فيزا ‎-1000 شراء +300 رد.
const summary1 = call('reports:shiftSummary', {
  from: periodStart,
  to: new Date(Date.now() + 60000).toISOString()
});
near('2b summary card refund total',
  summary1.purchase_return_refund_card_total, 300);
near('2b summary wallet refund total',
  summary1.purchase_return_refund_wallet_total, 200);
near('2b summary instapay refund total',
  summary1.purchase_return_refund_instapay_total, 100);
near('2b summary day card net includes refund',
  summary1.day_card_total, -700);
near('2b summary day wallet net includes refund',
  summary1.day_wallet_total, -300);
near('2b summary day instapay net includes refund',
  summary1.day_instapay_total, -400);

// ---------- 1أ/1ب: تسوية بلا تقفيل سابق ومزدوجة ----------
const drawerNetBefore = Number(one(`
  SELECT COALESCE(SUM(CASE WHEN direction = 'in'
    THEN amount ELSE -amount END), 0) AS s
  FROM cashbox_transactions
  WHERE source <> 'owner_settlement'`).s);
check('1a no prior closing exists',
  count('shift_closings') === 0);
const settlement1 = call('reports:ownerSettlement',
  { attempt_key: 'settle-57-1' });
near('1a settlement records expected not zero',
  settlement1.amount, drawerNetBefore);
near('1a settlement expected field',
  settlement1.expected, drawerNetBefore);
check('1a settlement amount positive', settlement1.amount > 0);
const settlementOutAfter1 =
  cashboxSum('out', 'owner_settlement');
near('1a settlement cashbox out once',
  settlementOutAfter1, drawerNetBefore);
const settlementAgain = call('reports:ownerSettlement',
  { attempt_key: 'settle-57-1' });
check('1b same attempt key same settlement',
  settlementAgain.id === settlement1.id);
const settlementSecond = call('reports:ownerSettlement', {});
near('1b immediate second settlement no double deduct',
  cashboxSum('out', 'owner_settlement'), settlementOutAfter1);
check('1b second is duplicate or zero',
  settlementSecond.duplicate === true ||
  settlementSecond.amount === 0,
  JSON.stringify(settlementSecond));

// ---------- 1ج: حركة في بقية ثانية القطع ----------
const settlementRow = one(
  'SELECT created_at FROM owner_settlements WHERE id = ?',
  settlement1.id);
db.prepare(`
  INSERT INTO cashbox_transactions
    (direction, source, amount, notes, created_at, created_by)
  VALUES ('in', 'manual', 777, 'بقية ثانية القطع 57', ?, ?)`)
  .run(settlementRow.created_at, ownerId);
const summaryAfterCut = call('reports:shiftSummary', {
  from: periodStart,
  to: new Date(Date.now() + 60000).toISOString()
});
near('1c remainder-of-second movement in next chain',
  summaryAfterCut.expected_drawer_total, 777);
// حركة مؤرخة قديمًا أُدخلت الآن لا تدخل السلسلة بمجرد حداثة id.
db.prepare(`
  INSERT INTO cashbox_transactions
    (direction, source, amount, notes, created_at, created_by)
  VALUES ('in', 'manual', 555, 'مؤرخة قديمًا 57',
    datetime('now', '-5 days'), ?)`)
  .run(ownerId);
const summaryAfterBackdated = call('reports:shiftSummary', {
  from: periodStart,
  to: new Date(Date.now() + 60000).toISOString()
});
near('1c backdated movement stays out of chain',
  summaryAfterBackdated.expected_drawer_total, 777);

// ---------- 4ج: تسميات عربية وتصدير ----------
const auditRows = call('audit:getLog',
  { action: 'owner_settlement', limit: 5 });
check('4c audit settlement row exists', auditRows.length >= 1);
check('4c audit action label arabic',
  auditRows[0].action_label === 'تسوية المالك واستلام الدرج',
  JSON.stringify(auditRows[0]));
check('4c audit entity label arabic',
  auditRows[0].entity_label === 'تسويات المالك');
const filterOptions = call('audit:filterOptions');
check('4c audit filter action_labels map',
  filterOptions.action_labels.owner_settlement ===
    'تسوية المالك واستلام الدرج');
const treasuryRows = call('treasury:getTransactions', 200);
const settlementTx = treasuryRows.find(
  (r) => r.source === 'owner_settlement');
check('4c treasury source label arabic',
  settlementTx &&
  settlementTx.source_label === 'تسوية المالك واستلام الدرج',
  JSON.stringify(settlementTx));
check('4c export tables include owner_settlements',
  __exports.EXPORT_TABLES.includes('owner_settlements'));
check('4c backup core includes owner_settlements',
  __exports.BACKUP_CORE_TABLES.includes('owner_settlements'));
check('4c restore does not require owner_settlements',
  !__exports.RESTORE_REQUIRED_TABLES.includes('owner_settlements'));

// ---------- 3أ/3ب: صلاحية طازجة وتسميات ----------
const currentUserView = call('auth:getCurrentUser');
check('3b permission labels provided',
  currentUserView.permission_labels &&
  currentUserView.permission_labels['medicines:add'] ===
    'إضافة/تعديل/استيراد الأدوية' &&
  currentUserView.permission_labels['backup:manage'] ===
    'النسخ الاحتياطي والتصدير الشامل',
  JSON.stringify(currentUserView.permission_labels));
const shiftId = call('users:create', {
  username: 'shift57', displayName: 'وردية 57',
  password: 'shift-pass-57', role: 'morning'
}).id;
const shiftSession = {
  id: shiftId, username: 'shift57', display_name: 'وردية 57',
  role: 'morning', permissions_override: null,
  startedAt: periodStart
};
__exports.setUser(shiftSession);
const custByShift = call('customers:add',
  { name: 'عميل وردية 57', phone: '01005700002' });
check('3a shift can add customer before revoke',
  custByShift.id > 0);
// المالك يسحب الصلاحية وجلسة الوردية مفتوحة كما هي.
__exports.setUser({ ...ownerSession });
call('users:setPermissions', {
  id: shiftId, add: [], remove: ['customers:view']
});
__exports.setUser(shiftSession);
expectThrow('3a revocation applies to open session',
  () => call('customers:add',
    { name: 'عميل مرفوض 57', phone: '01005700003' }),
  'غير مسموحة');
// وإعادتها تسري أيضًا بلا إعادة دخول.
__exports.setUser({ ...ownerSession });
call('users:setPermissions', { id: shiftId, add: [], remove: [] });
__exports.setUser(shiftSession);
check('3a grant applies to open session',
  call('customers:add',
    { name: 'عميل بعد الإعادة 57', phone: '01005700004' }).id > 0);
// التعطيل ينهي الجلسة المفتوحة.
__exports.setUser({ ...ownerSession });
call('users:setActive', { id: shiftId, isActive: false });
__exports.setUser(shiftSession);
expectThrow('3a deactivation ends open session',
  () => call('customers:add',
    { name: 'عميل معطل 57', phone: '01005700005' }));
__exports.setUser({ ...ownerSession });
call('users:setActive', { id: shiftId, isActive: true });

// ---------- 5ب: كتابة إدارية وتدقيقها ذريان ----------
function withAuditAbort(action, fn) {
  db.exec(
    'CREATE TRIGGER phase57_abort BEFORE INSERT ON audit_log ' +
    "WHEN NEW.action = '" + action + "' " +
    "BEGIN SELECT RAISE(ABORT, 'phase57 audit abort'); END");
  try { return fn(); } finally {
    db.exec('DROP TRIGGER IF EXISTS phase57_abort');
  }
}
const customersBeforeAtomic = count('customers');
expectThrow('5b customer add aborts with audit',
  () => withAuditAbort('customer_add', () =>
    call('customers:add',
      { name: 'عميل ذري 57', phone: '01005700006' })));
check('5b customer add rolled back',
  count('customers') === customersBeforeAtomic);
const usersBeforeAtomic = count('users');
expectThrow('5b user create aborts with audit',
  () => withAuditAbort('user_create', () =>
    call('users:create', {
      username: 'atomic57', displayName: 'ذري 57',
      password: 'atomic-pass-57', role: 'evening'
    })));
check('5b user create rolled back',
  count('users') === usersBeforeAtomic);
const requestsBeforeAtomic = count('customer_requests');
expectThrow('5b request add aborts with audit',
  () => withAuditAbort('customer_request_add', () =>
    call('requests:add', { customerName: 'طلب ذري 57' })));
check('5b request add rolled back',
  count('customer_requests') === requestsBeforeAtomic);
const notesBeforeAtomic = count('shift_notes');
expectThrow('5b note add aborts with audit',
  () => withAuditAbort('shift_note_add', () =>
    call('notes:add', { text: 'ملاحظة ذرية 57' })));
check('5b note add rolled back',
  count('shift_notes') === notesBeforeAtomic);
const hashBeforeAtomic = one(
  'SELECT password_hash AS h FROM users WHERE id = ?',
  ownerId).h;
expectThrow('5b password change aborts with audit',
  () => withAuditAbort('change_password', () =>
    call('auth:changePassword', {
      currentPassword: 'owner-pass-57',
      newPassword: 'owner-pass-57-new'
    })));
check('5b password change rolled back',
  one('SELECT password_hash AS h FROM users WHERE id = ?',
    ownerId).h === hashBeforeAtomic);

// ---------- 7أ: تقارير ترفض تواريخ فاسدة ----------
expectThrow('7a top medicines rejects 2026-02-30 period',
  () => call('reports:topMedicines', {
    period: { from: '2026-02-30', to: '2026-03-01' }
  }));
expectThrow('7a top medicines rejects 2026-02-30 range',
  () => call('reports:topMedicines',
    { from: '2026-02-30', to: '2026-03-01' }));
expectThrow('7a top medicines rejects unknown period',
  () => call('reports:topMedicines', { period: 'bogus' }));
expectThrow('7a top medicines rejects reversed range',
  () => call('reports:topMedicines',
    { from: '2026-03-02', to: '2026-03-01' }));
check('7a top medicines valid period works',
  Array.isArray(call('reports:topMedicines',
    { period: 'month' })));
expectThrow('7a movement rejects 2026-02-30',
  () => call('reports:medicineMovement', {
    medicineId: medId,
    period: { from: '2026-02-30', to: '2026-03-01' }
  }));
expectThrow('7a movement rejects unknown period',
  () => call('reports:medicineMovement',
    { medicineId: medId, period: 'bogus' }));
check('7a movement valid range works',
  !!call('reports:medicineMovement', {
    medicineId: medId, period: 'month'
  }));

// ---------- 7ب: حدود مدخلات وسقف فاتورة ----------
expectThrow('7b medicine name cap',
  () => call('medicines:add', {
    name: 'د'.repeat(201), selling_price: 10
  }));
expectThrow('7b barcode cap',
  () => call('medicines:add', {
    name: 'دواء باركود طويل 57',
    barcode: '9'.repeat(101), selling_price: 10
  }));
expectThrow('7b settings text cap',
  () => call('settings:update',
    { pharmacy_name: 'ص'.repeat(201) }));
expectThrow('7b import rows cap',
  () => call('medicines:import', new Array(100001).fill(null)));
const expensiveId = call('medicines:add', {
  name: 'دواء غالٍ 57', barcode: '57002',
  selling_price: 600000000
}).id;
db.prepare(`
  INSERT INTO batches
    (medicine_id, batch_number, quantity, purchase_price,
     selling_price, expiry_date)
  VALUES (?, 'EXP57', 10, 1, 600000000, '2028-01-01')`)
  .run(expensiveId);
const salesBeforeCap = count('sales');
expectThrow('7b sale invoice total cap 1e9',
  () => call('sales:complete', {
    items: [{ id: expensiveId, quantity: 2, unit: 'box' }],
    paidCash: 1200000000
  }), 'مليار');
check('7b capped sale wrote nothing',
  count('sales') === salesBeforeCap);

// ---------- 7ج: ملخص أول ثانية ----------
__exports.setUser({
  ...ownerSession,
  startedAt: new Date().toISOString()
});
let firstSecondOk = true;
try {
  call('reports:shiftSummary', {});
} catch (error) {
  firstSecondOk = false;
  console.log('first-second error: ' + error.message);
}
check('7c first-second summary does not throw', firstSecondOk);
__exports.setUser({ ...ownerSession });

// ---------- 8ب: تصدير مجزأ مطابق ----------
(async () => {
  const syncTables = __exports.collectExportTables(db);
  const chunkedTables =
    await __exports.collectExportTablesChunked(db);
  check('8b chunked export same tables',
    JSON.stringify(chunkedTables.map((t) => t.name)) ===
    JSON.stringify(syncTables.map((t) => t.name)));
  const chunkedSettlements = chunkedTables.find(
    (t) => t.name === 'owner_settlements');
  check('8b chunked export includes settlements rows',
    chunkedSettlements && chunkedSettlements.rows.length >= 1);
  check('8b chunked export row counts match sync',
    chunkedTables.every((t, i) =>
      t.rows.length === syncTables[i].rows.length));

  // ---------- 1د/7ج: تقفيل متداخل وصفري ومعدود ----------
  const base = Date.now() - 3600000;
  const iso = (ms) => new Date(ms).toISOString();
  expectThrow('7c counted null refused',
    () => call('reports:closeShift', {
      counted: null, from: iso(base), to: iso(base + 100000)
    }), 'المعدود');
  const closing1 = call('reports:closeShift', {
    counted: 0, from: iso(base), to: iso(base + 100000)
  });
  check('7c explicit counted zero accepted',
    closing1.id > 0 && closing1.counted === 0);
  check('4a closing period fields',
    closing1.period_from === closing1.from &&
    closing1.period_to === closing1.to,
    JSON.stringify(closing1));
  __exports.setUser(shiftSession);
  expectThrow('1d second user cannot close same period',
    () => call('reports:closeShift', {
      counted: 0, from: iso(base), to: iso(base + 100000)
    }));
  expectThrow('1d overlapping period refused globally',
    () => call('reports:closeShift', {
      counted: 0,
      from: iso(base + 50000), to: iso(base + 150000)
    }));
  const adjacent = call('reports:closeShift', {
    counted: 0,
    from: iso(base + 100000), to: iso(base + 200000)
  });
  check('1d adjacent period allowed', adjacent.id > 0);
  __exports.setUser({ ...ownerSession });
  const zeroAt = iso(base + 300000);
  expectThrow('7c past zero period closing refused',
    () => call('reports:closeShift', {
      counted: 5000, from: zeroAt, to: zeroAt
    }), 'صفرية وفي الماضي');

  console.log(
    'phase57 node: ' + (checks - failures) + '/' + checks +
    ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
