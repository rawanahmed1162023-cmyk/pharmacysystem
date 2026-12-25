'use strict';
// المرحلة 114 (داخل 2.19.28): تعميم حارس الساعة
// المتراجعة من إتمام البيع إلى كل منفذ ترحيل مالي،
// وبذرة تدريب صباحية بلا ختم مستقبلي. معالجات حقيقية
// من index.js على قاعدة database.js الحقيقية: ساعة
// متراجعة (أرضية بعد الآن بساعة) تمنع كل منفذ مالي
// وتُدقَّق باسمه ولا تحرك قرشًا ولا علبة، والقراءة
// والمعاينة والطباعة والنسخ الاحتياطي مفتوحة، وإعادة
// نتيجة محاولة مكتملة لا تُمنع، وساعة سليمة تمر.
// وجلسة طويلة بأرضية قديمة: ترحيل سليم يجدد الأرضية
// بحد 60 ثانية، فتراجع لما بعد الدخول وقبل الأرضية
// المجددة يُمنع، وتراجع 1ms تحتها يُمنع، والمحاولة
// الممنوعة لا تحرق مفتاحها فتنجح إعادتها عند الأرضية.
// بذرة التدريب في عملية ابن بساعة صباحية ثابتة 08:00:
// لا ختم مستقبلي والرئيسية والربح وسلسلة الدرج متفقة.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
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
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase114-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let dialogSavePath = null;
const dialog = {
  showSaveDialog: async () => (dialogSavePath
    ? { canceled: false, filePath: dialogSavePath }
    : { canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 })
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.28-test',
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
const { buildXlsx, parseXlsx, parseXlsxRows, buildZip } =
  require(path.join(REPO, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const combined = (
  sliceBetween(INDEX_JS, 'const BACKUP_CORE_TABLES',
    'function emptyDatabaseWithValidBackup') +
  sliceBetween(
    INDEX_JS, 'const insertCashbox',
    '// نسخة تلقائية عند بدء التشغيل'))
  .replaceAll('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.setSessionActivity = (ms) => {' +
  ' sessionLastActivityAt = ms; };' +
  '\n;__exports.seedTrainingData = seedTrainingData;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

// ===== عملية ابن: بذرة تدريب صباحية 08:00 =====
if (process.env.PHASE114_SEED_CHILD === '1') {
  const RealDate = Date;
  const morning = new RealDate();
  morning.setHours(8, 0, 0, 0);
  class FakeDate extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [morning.getTime()]));
    }
    static now() { return morning.getTime(); }
  }
  global.Date = FakeDate;
  __exports.seedTrainingData();
  const demo = one("SELECT * FROM users WHERE username = 'demo'");
  __exports.setUser({ ...demo, startedAt: morning.toISOString() });
  const morningText = morning.toISOString()
    .slice(0, 19).replace('T', ' ');
  const maxSale = one(
    'SELECT MAX(created_at) AS m FROM sales').m;
  const maxCash = one(
    'SELECT MAX(created_at) AS m FROM cashbox_transactions').m;
  check('seed morning: no sale stamped in future',
    maxSale <= morningText, maxSale + ' > ' + morningText);
  check('seed morning: no cashbox stamped in future',
    maxCash <= morningText, maxCash + ' > ' + morningText);
  const home = call('reports:getHomeSummary');
  const profit = call('reports:getProfit', 'today');
  const preview = call('reports:ownerSettlementPreview');
  const cashNet = one(
    "SELECT COALESCE(SUM(CASE WHEN direction = 'in' " +
    'THEN amount ELSE -amount END), 0) AS net ' +
    'FROM cashbox_transactions').net;
  // بيع اليوم التدريبي: قطرة 25 + واقي شمس 130 = 155 كاش.
  eq('seed morning: home today sales 155', home.today_sales, 155);
  eq('seed morning: profit today sales 155',
    profit.total_sales, 155);
  eq('seed morning: home equals profit',
    home.today_sales, profit.total_sales);
  eq('seed morning: drawer chain equals cashbox net',
    home.drawer_balance, cashNet);
  eq('seed morning: settlement preview equals drawer',
    preview.expected, home.drawer_balance);
  check('seed morning: drawer includes today cash 155',
    cashNet >= 155, String(cashNet));
  console.log('phase114 seed child: ' +
    (checks - failures) + '/' + checks);
  process.exit(failures === 0 ? 0 : 1);
}

async function main() {
  const ownerId = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES ('owner', 'المالك', ?, 'owner')`)
    .run(__exports.hashPassword('owner-pass-114')).lastInsertRowid);
  __exports.setUser({
    id: ownerId, username: 'owner', display_name: 'المالك',
    role: 'owner', startedAt: new Date().toISOString()
  });

  // ===== ساعة سليمة: كل منفذ يمر ويبني كيانات للمنع =====
  const supplier1 = call('suppliers:add', { name: 'مورد 114 أ' }).id;
  const supplier2 = call('suppliers:add', { name: 'مورد 114 ب' }).id;
  const customer = call('customers:add', { name: 'عميل 114' }).id;
  const medId = call('medicines:add', {
    name: 'دواء 114', selling_price: 80, min_stock: 5
  }).id;

  call('treasury:addManual', {
    direction: 'in', amount: 5000,
    notes: 'عهدة درج افتتاحية لاختبار الساعة',
    attempt_key: 'p114-opening-float'
  });
  const purchasePayload = {
    supplierId: supplier1,
    items: [{
      medicineId: medId, quantity: 100, batchNumber: 'LOT-114',
      expiryDate: '2028-06-01', purchasePrice: 60,
      sellingPrice: 80
    }],
    notes: '', invoiceNumber: 'P114-1',
    paidNow: 3000, paymentMethod: 'cash',
    attempt_key: 'p114-purchase-1'
  };
  const purchase = call('purchases:complete', purchasePayload);
  check('healthy purchase passes', purchase.success === true,
    JSON.stringify(purchase));
  const purchaseItem = one(
    'SELECT id, batch_id FROM purchase_items WHERE purchase_id = ?',
    purchase.purchaseId);

  const salePayload = {
    items: [{ id: medId, quantity: 10 }],
    paidCash: 800, attempt_key: 'p114-sale-1'
  };
  const sale = call('sales:complete', salePayload);
  check('healthy sale passes', !!sale.saleId, JSON.stringify(sale));
  const saleItem = one(
    'SELECT id FROM sale_items WHERE sale_id = ?', sale.saleId);

  const deferredSale = call('sales:complete', {
    items: [{ id: medId, quantity: 2 }],
    customerId: customer, paidDeferred: 160,
    attempt_key: 'p114-sale-deferred'
  });
  check('healthy deferred sale passes', !!deferredSale.saleId,
    JSON.stringify(deferredSale));

  // مرتجعات سليمة بمفاتيح محاولة لإعادة نتيجتها لاحقًا.
  const saleReturnPayload = {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItem.id, quantity: 1 }],
    reason: 'مرتجع 114', requestKey: 'p114-sale-return-1'
  };
  const saleReturn = call('sales:return', saleReturnPayload);
  check('healthy sale return passes', !!saleReturn.returnId,
    JSON.stringify(saleReturn));

  const purchaseReturnPayload = {
    purchaseId: purchase.purchaseId,
    items: [{ purchaseItemId: purchaseItem.id, quantity: 1 }],
    reason: 'مرتجع شراء 114', attempt_key: 'p114-purchase-return-1'
  };
  const purchaseReturn = call(
    'purchases:return', purchaseReturnPayload);
  check('healthy purchase return passes',
    purchaseReturn.success === true,
    JSON.stringify(purchaseReturn));

  const supplierPayPayload = {
    supplierId: supplier1, amount: 500,
    paymentMethod: 'cash', attempt_key: 'p114-supplier-pay-1'
  };
  const supplierPay = call('suppliers:pay', supplierPayPayload);
  check('healthy supplier payment passes',
    supplierPay.success === true, JSON.stringify(supplierPay));

  const customerPayPayload = {
    customerId: customer, amount: 60,
    paymentMethod: 'cash', attempt_key: 'p114-customer-pay-1'
  };
  const customerPay = call(
    'customers:recordPayment', customerPayPayload);
  check('healthy customer payment passes',
    customerPay.success === true, JSON.stringify(customerPay));

  const expensePayload = {
    title: 'مصروف 114', amount: 50, category: 'عام',
    payment_method: 'cash', attempt_key: 'p114-expense-1'
  };
  const expense = call('expenses:add', expensePayload);
  check('healthy expense passes', !!expense.id,
    JSON.stringify(expense));

  const treasuryPayload = {
    direction: 'in', amount: 100, notes: 'حركة 114',
    attempt_key: 'p114-treasury-1'
  };
  const treasury = call('treasury:addManual', treasuryPayload);
  check('healthy treasury manual passes', !!treasury.id,
    JSON.stringify(treasury));

  // لقطة مال ومخزون قبل المنع: المنع لا يحرك قرشًا.
  const snapshot = () => JSON.stringify({
    sales: one('SELECT COUNT(*) n, COALESCE(SUM(total),0) t FROM sales'),
    saleReturns: one(
      'SELECT COUNT(*) n, COALESCE(SUM(total_refund),0) t ' +
      'FROM sale_returns'),
    purchases: one(
      'SELECT COUNT(*) n, COALESCE(SUM(total),0) t, ' +
      'GROUP_CONCAT(supplier_id) s FROM purchases'),
    purchaseReturns: one(
      'SELECT COUNT(*) n, COALESCE(SUM(total_refund),0) t ' +
      'FROM purchase_returns'),
    supplierPayments: one(
      'SELECT COUNT(*) n, COALESCE(SUM(amount),0) t ' +
      'FROM supplier_payments'),
    customerPayments: one(
      'SELECT COUNT(*) n, COALESCE(SUM(amount),0) t ' +
      'FROM customer_payments'),
    expenses: one(
      'SELECT COUNT(*) n, COALESCE(SUM(amount),0) t FROM expenses'),
    cashbox: one(
      'SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN ' +
      "direction = 'in' THEN amount ELSE -amount END), 0) t " +
      'FROM cashbox_transactions'),
    closings: one('SELECT COUNT(*) n FROM shift_closings'),
    settlements: one('SELECT COUNT(*) n FROM owner_settlements'),
    counts: one('SELECT COUNT(*) n FROM inventory_counts'),
    batchQty: one(
      'SELECT COALESCE(SUM(quantity),0) t FROM batches')
  });
  const before = snapshot();

  // ===== ساعة متراجعة: أرضية بعد الآن بساعة =====
  db.prepare(
    "INSERT INTO settings (key, value) VALUES ('clock_floor_ms', ?) " +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(String(Date.now() + 3600000));

  const blocked = (name, fn) => {
    try {
      fn();
      check('rolled clock blocks ' + name, false, 'no error thrown');
    } catch (error) {
      check('rolled clock blocks ' + name,
        String(error.message).includes('ساعة الجهاز متراجعة') &&
        String(error.message).includes('من غير كود بائع') &&
        String(error.message).includes('ما تقدّمهاش'),
        error.message);
    }
  };

  blocked('sale complete', () => call('sales:complete', {
    items: [{ id: medId, quantity: 1 }], paidCash: 80,
    attempt_key: 'p114-sale-blocked'
  }));
  blocked('sale return', () => call('sales:return', {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItem.id, quantity: 1 }],
    reason: 'مرتجع ممنوع', requestKey: 'p114-sale-return-blocked'
  }));
  blocked('purchase complete', () => call('purchases:complete', {
    supplierId: supplier1,
    items: [{
      medicineId: medId, quantity: 10, batchNumber: 'LOT-114B',
      expiryDate: '2028-06-01', purchasePrice: 60,
      sellingPrice: 80
    }],
    paidNow: 0, attempt_key: 'p114-purchase-blocked'
  }));
  blocked('purchase return', () => call('purchases:return', {
    purchaseId: purchase.purchaseId,
    items: [{ purchaseItemId: purchaseItem.id, quantity: 1 }],
    reason: 'مرتجع شراء ممنوع',
    attempt_key: 'p114-purchase-return-blocked'
  }));
  blocked('purchase move supplier', () =>
    call('purchases:moveSupplier', {
      purchaseId: purchase.purchaseId, supplierId: supplier2
    }));
  blocked('supplier payment', () => call('suppliers:pay', {
    supplierId: supplier1, amount: 100,
    paymentMethod: 'cash', attempt_key: 'p114-supplier-pay-blocked'
  }));
  blocked('supplier payment reversal', () =>
    call('suppliers:reversePayment', {
      paymentId: supplierPay.id || supplierPay.paymentId,
      reason: 'عكس ممنوع'
    }));
  blocked('customer payment', () =>
    call('customers:recordPayment', {
      customerId: customer, amount: 10,
      paymentMethod: 'cash',
      attempt_key: 'p114-customer-pay-blocked'
    }));
  blocked('customer payment delete', () =>
    call('customers:deletePayment', {
      paymentId: customerPay.id || customerPay.paymentId,
      reason: 'حذف ممنوع'
    }));
  blocked('expense add', () => call('expenses:add', {
    title: 'مصروف ممنوع', amount: 10, category: 'عام',
    payment_method: 'cash', attempt_key: 'p114-expense-blocked'
  }));
  blocked('expense update', () => call('expenses:update', {
    id: expense.id, title: 'مصروف 114', amount: 60,
    category: 'عام', payment_method: 'cash'
  }));
  blocked('expense delete', () =>
    call('expenses:delete', { id: expense.id, reason: 'سبب اختبار' }));
  blocked('treasury manual', () => call('treasury:addManual', {
    direction: 'out', amount: 10, notes: 'حركة ممنوعة',
    attempt_key: 'p114-treasury-blocked'
  }));
  blocked('shift close', () =>
    call('reports:closeShift', { counted: 0 }));
  blocked('owner settlement', () =>
    call('reports:ownerSettlement', {}));
  blocked('inventory adjust', () => call('inventory:adjust', {
    batchId: purchaseItem.batch_id,
    countedQuantity: 1, reason: 'جرد ممنوع'
  }));

  check('blocked attempts moved no money or stock',
    snapshot() === before, snapshot() + ' vs ' + before);

  // تدقيق المنع باسم كل عملية.
  const auditDetails = db.prepare(
    "SELECT details FROM audit_log WHERE action IN " +
    "('clock_rollback_sale_blocked', " +
    "'clock_rollback_financial_blocked')"
  ).all().map(row => row.details).join('\n');
  for (const label of [
    'إتمام بيع', 'مرتجع بيع', 'إتمام شراء', 'مرتجع شراء',
    'نقل فاتورة شراء لمورد آخر', 'دفعة مورد', 'عكس دفعة مورد',
    'تحصيل دفعة عميل', 'حذف دفعة عميل', 'إضافة مصروف',
    'تعديل مصروف', 'حذف مصروف', 'حركة خزينة يدوية',
    'تقفيل وردية', 'تسوية المالك', 'تسوية جرد'
  ]) {
    check('denial audited: ' + label,
      auditDetails.includes('منع ' + label + ':'),
      auditDetails);
  }

  // ===== إعادة نتيجة مكتملة لا تُمنع =====
  const saleReplay = call('sales:complete', salePayload);
  check('replay sale result not blocked',
    saleReplay.saleId === sale.saleId, JSON.stringify(saleReplay));
  const purchaseReplay = call('purchases:complete', purchasePayload);
  check('replay purchase result not blocked',
    purchaseReplay.purchaseId === purchase.purchaseId,
    JSON.stringify(purchaseReplay));
  const saleReturnReplay = call('sales:return', saleReturnPayload);
  check('replay sale return result not blocked',
    saleReturnReplay.returnId === saleReturn.returnId,
    JSON.stringify(saleReturnReplay));
  const purchaseReturnReplay = call(
    'purchases:return', purchaseReturnPayload);
  check('replay purchase return result not blocked',
    purchaseReturnReplay.returnId === purchaseReturn.returnId,
    JSON.stringify(purchaseReturnReplay));
  const supplierPayReplay = call('suppliers:pay', supplierPayPayload);
  check('replay supplier payment not blocked',
    supplierPayReplay.success === true,
    JSON.stringify(supplierPayReplay));
  const customerPayReplay = call(
    'customers:recordPayment', customerPayPayload);
  check('replay customer payment not blocked',
    customerPayReplay.success === true,
    JSON.stringify(customerPayReplay));
  const expenseReplay = call('expenses:add', expensePayload);
  check('replay expense result not blocked',
    expenseReplay.id === expense.id, JSON.stringify(expenseReplay));
  const treasuryReplay = call('treasury:addManual', treasuryPayload);
  check('replay treasury result not blocked',
    treasuryReplay.id === treasury.id,
    JSON.stringify(treasuryReplay));
  check('replays moved no money or stock',
    snapshot() === before);

  // ===== قراءة ومعاينة وطباعة ونسخ مفتوحة =====
  const home = call('reports:getHomeSummary');
  check('read home summary open', typeof home.today_sales === 'number',
    JSON.stringify(home));
  const profit = call('reports:getProfit', 'today');
  check('read profit report open',
    typeof profit.total_sales === 'number', JSON.stringify(profit));
  check('read sales list open',
    Array.isArray(call('sales:getAll', {})));
  check('read treasury summary open',
    typeof call('treasury:getSummary').balance === 'number');
  check('read expenses list open',
    Array.isArray(call('expenses:getAll', {})));
  const preview = call('sales:returnPreview', {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItem.id, quantity: 1 }],
    reason: 'معاينة'
  });
  check('sale return preview open',
    preview && typeof preview === 'object',
    JSON.stringify(preview));
  const settlePreview = call('reports:ownerSettlementPreview');
  check('settlement preview open',
    typeof settlePreview.expected === 'number',
    JSON.stringify(settlePreview));
  const printData = call('sales:getReturnPrint', saleReturn.returnId);
  check('return print data open',
    printData.returnId === saleReturn.returnId,
    JSON.stringify(printData));
  dialogSavePath = path.join(tempDir, 'manual-backup-114.db');
  const backup = await call('backup:createManual');
  check('manual backup open while clock rolled back',
    backup && backup.success !== false &&
    fs.existsSync(dialogSavePath) &&
    fs.statSync(dialogSavePath).size > 0,
    JSON.stringify(backup));

  // ===== ساعة سليمة من جديد: الترحيل يمر =====
  db.prepare(
    "UPDATE settings SET value = '0' WHERE key = 'clock_floor_ms'"
  ).run();
  const expense2 = call('expenses:add', {
    title: 'مصروف بعد ضبط الساعة', amount: 20, category: 'عام',
    payment_method: 'cash', attempt_key: 'p114-expense-after'
  });
  check('healthy clock expense passes again', !!expense2.id);
  const sale2 = call('sales:complete', {
    items: [{ id: medId, quantity: 1 }], paidCash: 80,
    attempt_key: 'p114-sale-after'
  });
  check('healthy clock sale passes again', !!sale2.saleId);
  const closing = call('reports:closeShift', { counted: 0 });
  check('healthy clock shift close passes', !!closing.id,
    JSON.stringify(closing));
  const settlementPayload = { attempt_key: 'p114-settlement-1' };
  const settlement = call(
    'reports:ownerSettlement', settlementPayload);
  check('healthy clock owner settlement passes',
    typeof settlement.amount === 'number',
    JSON.stringify(settlement));

  // إعادة التسوية المكتملة لا تُمنع ولو تراجعت الساعة بعدها.
  db.prepare(
    "UPDATE settings SET value = ? WHERE key = 'clock_floor_ms'"
  ).run(String(Date.now() + 3600000));
  const settlementReplay = call(
    'reports:ownerSettlement', settlementPayload);
  check('replay owner settlement not blocked',
    settlementReplay.id === settlement.id,
    JSON.stringify(settlementReplay));
  db.prepare(
    "UPDATE settings SET value = '0' WHERE key = 'clock_floor_ms'"
  ).run();

  // ===== جلسة طويلة: ترحيل سليم يجدد الأرضية القديمة =====
  // دخول قبل 3 أيام وأرضية عند وقت الدخول، بلا دخول أو
  // فحص ترخيص جديد (ترخيص دائم): الترحيل المالي نفسه
  // يجدد الأرضية لوقته، فتأخير الساعة ليوم بعد الدخول
  // — قبل الأرضية المجددة بيومين — يُمنع. Date.now
  // وحدها مضبوطة هنا؛ الحارس وeffectiveNowMs يقرآنها.
  const realDateNow = Date.now;
  const dayMs = 24 * 3600000;
  const loginMs = realDateNow() - 3 * dayMs;
  const renewMs = realDateNow();
  let mockNow = renewMs;
  const setFloor = (value) => db.prepare(
    "UPDATE settings SET value = ? WHERE key = 'clock_floor_ms'"
  ).run(String(value));
  const readFloor = () => Number(one(
    "SELECT value FROM settings WHERE key = 'clock_floor_ms'"
  ).value);
  Date.now = () => mockNow;
  try {
    __exports.setUser({
      id: ownerId, username: 'owner', display_name: 'المالك',
      role: 'owner', startedAt: new Date(loginMs).toISOString()
    });
    setFloor(loginMs);
    const renewExpense = call('expenses:add', {
      title: 'مصروف جلسة طويلة 114', amount: 5, category: 'عام',
      payment_method: 'cash',
      attempt_key: 'p114-long-session-renew'
    });
    check('long session healthy posting passes',
      !!renewExpense.id, JSON.stringify(renewExpense));
    const renewedFloor = readFloor();
    check('long session posting renews floor to posting time',
      renewedFloor === renewMs,
      renewedFloor + ' vs ' + renewMs);
    mockNow = loginMs + dayMs;
    check('rollback target after login, before renewed floor',
      mockNow > loginMs && mockNow < renewedFloor,
      mockNow + ' login ' + loginMs + ' floor ' + renewedFloor);
    const longBlockedPayload = {
      title: 'مصروف جلسة طويلة ممنوع 114', amount: 7,
      category: 'عام', payment_method: 'cash',
      attempt_key: 'p114-long-session-blocked'
    };
    blocked('long session rollback after login', () =>
      call('expenses:add', longBlockedPayload));
    check('long session blocked expense not recorded',
      !one('SELECT id FROM expenses WHERE title = ?',
        longBlockedPayload.title));
    // صفر تسامح: 1ms تحت الأرضية المجددة يمنع بنفس المفتاح.
    mockNow = renewedFloor - 1;
    __exports.setSessionActivity(mockNow);
    blocked('one millisecond below renewed floor', () =>
      call('expenses:add', longBlockedPayload));
    // عند الأرضية تمامًا يمر بنفس المفتاح: المنع لم يحرقه.
    mockNow = renewedFloor;
    __exports.setSessionActivity(mockNow);
    const retried = call('expenses:add', longBlockedPayload);
    check('blocked attempt key not burned, retry at floor passes',
      !!retried.id, JSON.stringify(retried));
    eq('retried expense recorded exactly once',
      one('SELECT COUNT(*) n FROM expenses WHERE title = ?',
        longBlockedPayload.title).n, 1);
    // حد التجديد 60 ثانية: تأخر الأرضية 60s تمامًا لا
    // يجددها، وتجاوزها بملي ثانية يجددها لوقت الترحيل.
    mockNow = renewedFloor + 120000;
    setFloor(mockNow - 60000);
    const boundExpense = call('expenses:add', {
      title: 'مصروف حد ستين ثانية 114', amount: 3,
      category: 'عام', payment_method: 'cash',
      attempt_key: 'p114-floor-bound-60s'
    });
    check('posting at 60s floor lag passes', !!boundExpense.id,
      JSON.stringify(boundExpense));
    eq('floor not renewed at exactly 60s lag',
      readFloor(), mockNow - 60000);
    setFloor(mockNow - 60001);
    const boundExpense2 = call('expenses:add', {
      title: 'مصروف بعد حد ستين ثانية 114', amount: 3,
      category: 'عام', payment_method: 'cash',
      attempt_key: 'p114-floor-bound-60001'
    });
    check('posting past 60s floor lag passes',
      !!boundExpense2.id, JSON.stringify(boundExpense2));
    eq('floor renewed to posting time past 60s lag',
      readFloor(), mockNow);
  } finally {
    Date.now = realDateNow;
    __exports.setUser({
      id: ownerId, username: 'owner', display_name: 'المالك',
      role: 'owner', startedAt: new Date().toISOString()
    });
    setFloor(0);
  }

  // ===== بذرة التدريب الصباحية في عملية ابن =====
  const child = spawnSync(process.execPath, [__filename], {
    env: { ...process.env, PHASE114_SEED_CHILD: '1' },
    encoding: 'utf8', timeout: 180000
  });
  process.stdout.write(child.stdout || '');
  if (child.stderr) process.stderr.write(child.stderr);
  check('morning training seed child battery green',
    child.status === 0, 'exit ' + child.status);

  console.log('phase114 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
