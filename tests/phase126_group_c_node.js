'use strict';
// المرحلة 126: مجموعة ج — تدقيق/نزاع + نهاية سنة + دعم (غير المشروط فقط).
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + (detail ? ' :: ' + detail : '')); }
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}
function rejected(name, result, needle) {
  check(name, result && result.success === false &&
    (!needle || String(result.message).includes(needle)), JSON.stringify(result));
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase126-'));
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
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false;
    this.restore = () => {}; this.focus = () => {}; this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1, showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
require(path.join(REPO, 'index.js'));
whenReadyCallback();
const Database = require('better-sqlite3');
const db = new Database(path.join(appData, 'pharmacysystem-training', 'pharmacy.db'));
db.pragma('journal_mode = WAL');
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) { return { success: false, message: String(error.message || error) }; }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
const all = (sql, ...p) => db.prepare(sql).all(...p);
let seq = 0;
const key = (name) => 'p126-' + name + '-' + (++seq);

async function main() {
  const login = await call('auth:login', { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));
  eq('user_version stays 5', db.pragma('user_version', { simple: true }), 5);
  const owner = one("SELECT * FROM users WHERE username='demo'");

  // ===== سيناريو النزاع: شراء 100+10 ×37.43 مدفوع 1743 مستحق 2000 =====
  const supplier = await call('suppliers:add', {
    name: 'مورد النزاع', phone: '01009998877', attempt_key: key('sup') });
  const med = await call('medicines:add', {
    name: 'دواء النزاع', barcode: 'P126-1', selling_price: 50,
    min_stock: 0, attempt_key: key('med') });
  check('med+supplier', !!supplier.id && !!med.id);
  // عهدة درج 5000 قبل شراء كاش 1743 (حارس الدرج السالب):
  // بلا تمويل يرفض الشراء فوق ما في الدرج، والمستحق
  // يبقى 2000 كما هو. counted آخر الملف محسوب عليها.
  const float126 = await call('treasury:addManual', {
    direction: 'in', amount: 5000, notes: 'عهدة درج 126',
    attempt_key: key('float') });
  check('drawer float 5000', float126.success !== false,
    JSON.stringify(float126));
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: med.id, quantity: 100, bonusQuantity: 10,
      batchNumber: 'B126-1', expiryDate: '2028-08-31',
      purchasePrice: 37.43, sellingPrice: 50,
      expectedSellingPrice: 50, sellingPriceEdited: false }],
    notes: '', invoiceNumber: 'P126-INV', paidNow: 1743,
    paymentMethod: 'cash', attempt_key: key('buy') });
  check('purchase', !!purchase.purchaseId, JSON.stringify(purchase));
  eq('due 2000', purchase.due, 2000);
  const purchaseDetails = await call('purchases:getDetails', purchase.purchaseId);
  check('purchase executor_name stamped',
    !!(purchaseDetails && purchaseDetails.purchase) &&
    purchaseDetails.purchase.executor_name === owner.display_name,
    JSON.stringify(purchaseDetails && purchaseDetails.purchase &&
      purchaseDetails.purchase.executor_name));

  const customer = await call('customers:add', {
    name: 'عميل النزاع', phone: '01001112233', attempt_key: key('cust') });
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 20, unit: 'box' }],
    paidCash: 300, paidCard: 300, paidDeferred: 400,
    customerId: customer.id, attempt_key: key('sale') });
  check('sale 1000 split', !!sale.saleId, JSON.stringify(sale));
  const saleRow = await call('sales:getById', sale.saleId);
  check('sale executor_name stamped',
    saleRow.executor_name === owner.display_name, JSON.stringify(saleRow.executor_name));
  eq('stock 90', one('SELECT quantity q FROM batches WHERE medicine_id=?', med.id).q, 90);

  const collection = await call('customers:recordPayment', {
    customerId: customer.id, amount: 160, paymentMethod: 'instapay',
    notes: 'تحويل', attempt_key: key('collect') });
  check('collection 160', !!collection.id, JSON.stringify(collection));
  check('collection executorName', collection.executorName === owner.display_name,
    JSON.stringify(collection.executorName));
  eq('debt 240', collection.balanceAfter, 240);

  // ===== 3) ختم اسم+دور في التدقيق =====
  const saleAudit = one(
    "SELECT * FROM audit_log WHERE action='sale_create' AND entity_id=?", sale.saleId);
  check('audit actor display stamped',
    saleAudit.actor_display_name === owner.display_name, JSON.stringify(saleAudit));
  check('audit actor role stamped', saleAudit.actor_role === 'owner');

  // ===== 2) بحث سجل العمليات =====
  const byDoc = await call('audit:getLog', { search: String(sale.saleId), limit: 50 });
  check('audit search by doc id', Array.isArray(byDoc) &&
    byDoc.some(r => r.action === 'sale_create' && r.entity_id === sale.saleId),
    JSON.stringify(byDoc && byDoc.length));
  const byName = await call('audit:getLog', { search: 'عميل النزاع', limit: 50 });
  check('audit search by name', Array.isArray(byName) && byName.length >= 2,
    JSON.stringify(byName && byName.length));
  const byAmount = await call('audit:getLog', { search: '3743', limit: 50 });
  check('audit search by amount 3743', Array.isArray(byAmount) &&
    byAmount.some(r => r.action === 'purchase_create'), JSON.stringify(byAmount));
  const byAmountComma = await call('audit:getLog', { search: '1,743', limit: 50 });
  check('audit search amount comma', Array.isArray(byAmountComma) &&
    byAmountComma.length >= 1, JSON.stringify(byAmountComma));
  const byPercent = await call('audit:getLog', { search: '%', limit: 50 });
  check('audit search % literal not wildcard',
    Array.isArray(byPercent) && byPercent.length === 0, JSON.stringify(byPercent));

  // ===== عمود ظل البحث search_norm =====
  check('audit shadow written with row',
    typeof saleAudit.search_norm === 'string' &&
    saleAudit.search_norm.includes('عميلالنزاع'),
    JSON.stringify(saleAudit.search_norm));
  const seedShadow = Number(db.prepare(
    'INSERT INTO audit_log (user_id, username, action, entity, ' +
    'entity_id, details, actor_display_name, actor_role, ' +
    'search_norm) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(owner.id, 'seed126', 'seed_shadow', 'seed', 999126,
    'إبراهيم مدرسة الفتى ٥٠٠', 'منفذ البذرة', 'owner',
    'ابراهيممدرسهالفتي500\u0001seed126\u0001منفذالبذره')
    .lastInsertRowid);
  const shadowSearch = async (term) =>
    call('audit:getLog', { search: term, limit: 50 });
  const findsSeed = (rows) => Array.isArray(rows) &&
    rows.some(r => r.id === seedShadow);
  check('audit shadow hamza variant',
    findsSeed(await shadowSearch('ابراهيم')));
  check('audit shadow taa marbuta variant',
    findsSeed(await shadowSearch('مدرسه')));
  check('audit shadow alef maqsura variant',
    findsSeed(await shadowSearch('الفتي')));
  check('audit shadow arabic digits',
    findsSeed(await shadowSearch('٥٠٠')));
  check('audit shadow actor display name',
    findsSeed(await shadowSearch('منفذ البذرة')));
  check('audit shadow no cross-part match',
    !findsSeed(await shadowSearch('500seed126')));
  // صف NULL (قديم/زرع استعادة): البديل الحي يجده حتى
  // تشفيه التعبئة الرجعية عند الإقلاع التالي.
  const seedNull = Number(db.prepare(
    'INSERT INTO audit_log (user_id, username, action, entity, ' +
    'entity_id, details, actor_display_name, actor_role, ' +
    'search_norm) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)'
  ).run(owner.id, null, 'seed_null', 'seed', 999127,
    'سطر قديم بلا ظل إسماعيل', null, null).lastInsertRowid);
  const nullRows = await shadowSearch('اسماعيل');
  check('audit NULL shadow found by live fallback',
    Array.isArray(nullRows) &&
    nullRows.some(r => r.id === seedNull),
    JSON.stringify(nullRows && nullRows.length));
  // التصدير بلا عمود الظل في النسختين (نواة التصدير كما
  // تستخدمها القناة، وضع التدريب يمنع القناة نفسها).
  const indexSource126 = fs.readFileSync(
    path.join(REPO, 'index.js'), 'utf8');
  const exportStart = indexSource126.indexOf(
    'const EXPORT_TABLES = [');
  const exportEnd = indexSource126.indexOf(
    '// ===== نهاية نواة التصدير الشامل =====', exportStart);
  const exportCore126 = new Function(
    indexSource126.slice(exportStart, exportEnd) +
    '\nreturn { collectExportTables, ' +
    'collectExportTablesChunked };'
  )();
  const auditSheet = exportCore126.collectExportTables(db)
    .find(t => t.name === 'audit_log');
  check('export audit columns exclude search_norm',
    !!auditSheet &&
    !auditSheet.columns.includes('search_norm') &&
    auditSheet.columns.includes('details'),
    JSON.stringify(auditSheet && auditSheet.columns));
  const auditSheetChunked =
    (await exportCore126.collectExportTablesChunked(db))
      .find(t => t.name === 'audit_log');
  check('chunked export audit columns exclude search_norm',
    !!auditSheetChunked &&
    !auditSheetChunked.columns.includes('search_norm') &&
    auditSheetChunked.columns.includes('details'),
    JSON.stringify(auditSheetChunked &&
      auditSheetChunked.columns));
  const printLog = await call('audit:logPrint', { criteria: 'بحث: عميل النزاع', count: 3 });
  check('audit print logged owner', printLog.success === true, JSON.stringify(printLog));
  check('audit_print row', !!one(
    "SELECT id FROM audit_log WHERE action='audit_print'"));

  // ===== 8) حذف تحصيل يترك سطر تصحيح في الكشف =====
  const del = await call('customers:deletePayment',
    { paymentId: collection.id, reason: 'اتسجل على عميل غلط' });
  check('delete collection', del.success === true, JSON.stringify(del));
  let stmt = await call('customers:getStatement', { customerId: customer.id });
  eq('debt back 400', stmt.balance, 400);
  const corr = stmt.entries.find(e => e.type === 'correction');
  check('correction line in statement', !!corr, JSON.stringify(stmt.entries));
  if (corr) {
    eq('correction amount 160', corr.amount, 160);
    eq('correction balance_before 240', corr.balance_before, 240);
    eq('correction balance_after 400', corr.balance_after, 400);
    check('correction reason+method+collector',
      corr.reason === 'اتسجل على عميل غلط' &&
      corr.payment_method === 'instapay' &&
      corr.collected_by_name === owner.display_name &&
      corr.corrected_by_name === owner.display_name &&
      !!corr.original_created_at, JSON.stringify(corr));
  }
  const delAudit = one(
    "SELECT details FROM audit_log WHERE action='customer_payment_delete' AND entity_id=?",
    collection.id);
  check('delete audit snapshot original date+balances',
    delAudit && delAudit.details.includes('240') &&
    delAudit.details.includes('400') &&
    delAudit.details.includes('تاريخ الدفعة الأصلي'), delAudit && delAudit.details);

  // نقل دفعة: تحصيل جديد 160 ثم نقل لعميل ثانٍ مدين 200
  const collection2 = await call('customers:recordPayment', {
    customerId: customer.id, amount: 160, paymentMethod: 'cash',
    notes: '', attempt_key: key('collect2') });
  const customer2 = await call('customers:add', {
    name: 'عميل ثانٍ', phone: '', attempt_key: key('cust2') });
  const sale2 = await call('sales:complete', {
    items: [{ id: med.id, quantity: 4, unit: 'box' }],
    paidDeferred: 200, customerId: customer2.id, attempt_key: key('sale2') });
  check('sale2 deferred 200', !!sale2.saleId, JSON.stringify(sale2));
  const transfer = await call('customers:transferPayment', {
    paymentId: collection2.id, toCustomerId: customer2.id,
    reason: 'الدفعة بتاعة العميل التاني' });
  check('transfer', transfer.success === true, JSON.stringify(transfer));
  stmt = await call('customers:getStatement', { customerId: customer.id });
  check('transfer_out correction line',
    stmt.entries.some(e => e.type === 'correction' && e.kind === 'transfer_out'),
    JSON.stringify(stmt.entries));
  const stmt2 = await call('customers:getStatement', { customerId: customer2.id });
  eq('customer2 debt 40', stmt2.balance, 40);
  check('transfer_in correction line',
    stmt2.entries.some(e => e.type === 'correction' && e.kind === 'transfer_in'),
    JSON.stringify(stmt2.entries));

  // ===== 8) عكس سداد مورد + سطر تصحيح بكشف المورد =====
  const supPay = await call('suppliers:pay', {
    supplierId: supplier.id, amount: 1000, paymentMethod: 'cash',
    notes: '', attempt_key: key('suppay') });
  check('supplier pay 1000', supPay.success !== false, JSON.stringify(supPay));
  const supPayId = supPay.id || supPay.paymentId ||
    one('SELECT MAX(id) id FROM supplier_payments').id;
  const reverse = await call('suppliers:reversePayment',
    { paymentId: supPayId, reason: 'سداد مكرر' });
  check('reverse supplier pay', reverse.success === true, JSON.stringify(reverse));
  const supStmt = await call('suppliers:getStatement', { supplierId: supplier.id });
  eq('supplier due back 2000', supStmt.balance_due ?? supStmt.balance, 2000);
  const supCorr = supStmt.entries.find(e => e.type === 'correction');
  check('supplier correction line', !!supCorr, JSON.stringify(supStmt.entries));
  if (supCorr) {
    eq('supplier correction before 1000', supCorr.balance_before, 1000);
    eq('supplier correction after 2000', supCorr.balance_after, 2000);
    check('supplier correction reason', supCorr.reason === 'سداد مكرر');
  }

  // ===== 11+10+نهاية سنة 2: مصروف كاشير، سبب إلزامي، ختم تصنيف، مصحح =====
  const cashier = await call('users:create', {
    username: 'cashier126', displayName: 'كاشير النزاع',
    role: 'morning', password: 'cashier126pass' });
  check('cashier created', cashier.success === true, JSON.stringify(cashier));
  const cashierRow = one("SELECT * FROM users WHERE username='cashier126'");
  await call('users:setPermissions', {
    id: cashierRow.id, add: ['expenses:add'], remove: [] });
  await call('auth:logout');
  await call('auth:login', { username: 'cashier126', password: 'cashier126pass' });
  // كلمة المالك المؤقتة تُغيَّر بعد أول دخول قبل أي
  // عملية باسم الحساب (سلوك مقصود).
  const cashierPw = await call('auth:changePassword', {
    currentPassword: 'cashier126pass',
    newPassword: 'cashier126-own' });
  check('cashier temp password changed',
    cashierPw.success === true, JSON.stringify(cashierPw));
  const expense = await call('expenses:add', {
    title: 'كهرباء ديسمبر', amount: 1200, category: 'كهرباء',
    notes: '', payment_method: 'cash', attempt_key: key('exp') });
  check('cashier expense 1200', !!expense.id, JSON.stringify(expense));
  // طباعة سجل للكاشير مرفوضة خادميًا
  const cashierPrint = await call('audit:logPrint', { criteria: 'x', count: 1 });
  rejected('audit print owner only', cashierPrint);
  await call('auth:logout');
  await call('auth:login', { username: 'demo', password: 'demo1234' });

  const delNoReason = await call('expenses:delete', { id: expense.id });
  rejected('expense delete needs reason', delNoReason, 'سبب');
  const updAmountNoReason = await call('expenses:update', {
    id: expense.id, title: 'كهرباء ديسمبر', amount: 1300,
    category: 'كهرباء', notes: '', payment_method: 'cash' });
  rejected('expense amount change needs reason', updAmountNoReason, 'سبب');
  // تغيير تصنيف فقط بلا سبب: مسموح، ويصل التفصيل
  // بحركتين في فترة التصحيح (داخل بالقديم وخارج
  // بالجديد) فلا تُعاد كتابة حركة الأصل؛ صافي كل
  // الفترات على التصنيف الجديد والقديم صفر.
  const updCategory = await call('expenses:update', {
    id: expense.id, title: 'كهرباء ديسمبر', amount: 1200,
    category: 'مياه', notes: '', payment_method: 'cash' });
  check('category-only update no reason ok',
    updCategory.success === true, JSON.stringify(updCategory));
  let profit = await call('reports:getProfit', 'all');
  const catRow = (profit.expenses_by_category || [])
    .find(r => r.category === 'مياه');
  check('reclassified category net in all periods',
    !!catRow && Math.abs(catRow.total - 1200) < 1e-9,
    JSON.stringify(profit.expenses_by_category));
  check('old category nets zero after reclassify',
    !(profit.expenses_by_category || [])
      .some(r => r.category === 'كهرباء' &&
        Math.abs(r.total) > 1e-9),
    JSON.stringify(profit.expenses_by_category));
  const movementRow = one(
    'SELECT * FROM expense_movements WHERE expense_id=? ORDER BY id LIMIT 1',
    expense.id);
  check('movement category+title snapshot columns',
    movementRow.category_snapshot === 'كهرباء' &&
    movementRow.title_snapshot === 'كهرباء ديسمبر', JSON.stringify(movementRow));

  const delExpense = await call('expenses:delete',
    { id: expense.id, reason: 'اتسجل مرتين' });
  check('expense delete with reason', delExpense.success === true,
    JSON.stringify(delExpense));
  const expAudit = one(
    "SELECT details FROM audit_log WHERE action='expense_delete' AND entity_id=?",
    expense.id);
  check('expense delete audit has reason',
    expAudit && expAudit.details.includes('اتسجل مرتين'), expAudit && expAudit.details);
  profit = await call('reports:getProfit', 'all');
  const catAfter = (profit.expenses_by_category || [])
    .find(r => r.category === 'مياه');
  check('category net zero after delete',
    !catAfter || Math.abs(catAfter.total) < 1e-9,
    JSON.stringify(profit.expenses_by_category));

  // 10) حركة العكس: وردية الكاشير + صححها المالك
  const treasury = await call('treasury:getTransactions', { limit: 50 });
  const reversal = (Array.isArray(treasury) ? treasury : [])
    .find(r => r.source === 'expense_reversal' && r.reference_id === expense.id);
  check('treasury reversal row', !!reversal, JSON.stringify(treasury && treasury.length));
  if (reversal) {
    check('treasury shift owner = cashier',
      reversal.actor_name === 'كاشير النزاع', JSON.stringify(reversal));
    check('treasury corrected_by = owner',
      reversal.corrected_by_name === owner.display_name, JSON.stringify(reversal));
  }
  // 5) خزينة: عرض المزيد + فلتر تاريخ
  const page1 = await call('treasury:getTransactions', { limit: 2, offset: 0 });
  const page2 = await call('treasury:getTransactions', { limit: 2, offset: 2 });
  check('treasury pagination disjoint',
    page1.length === 2 && page2.length >= 1 &&
    !page1.some(a => page2.some(b => b.id === a.id)),
    JSON.stringify([page1.map(r => r.id), page2.map(r => r.id)]));
  const future = await call('treasury:getTransactions',
    { limit: 50, from: '2999-01-01', to: '2999-01-02' });
  check('treasury future date filter empty',
    Array.isArray(future) && future.length === 0, JSON.stringify(future));
  const badDate = await call('treasury:getTransactions',
    { limit: 50, from: 'مش تاريخ' });
  rejected('treasury bad date rejected', badDate);

  // ===== 4) تجميد تقفيل: ختم غير نقدي + مجموع فروق خادمي =====
  const counted = 5000 - 1743 + 300 + 160 - 160 + 1000 - 1000 - 1200 + 1200;
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  // ختم الفيزا لفترة المال كلها بكل المنفذين، وأول
  // تقفيل يوسّع بدايته لأول حركة مال (بذرة التدريب قبل
  // اليوم داخلة)، فيُشتق من الجداول كلها لا رقم مثبت
  // ولا ملخص منفذ واحد.
  const cardSum = (sql) => Number(one(sql).s || 0);
  const expectedCardCents = Math.round((
    cardSum('SELECT COALESCE(SUM(paid_card),0) s FROM sales ' +
      'WHERE COALESCE(is_backdated,0)=0') +
    cardSum('SELECT COALESCE(SUM(amount),0) s FROM ' +
      "customer_payments WHERE 1=1 " +
      "AND payment_method='card'") -
    cardSum('SELECT COALESCE(SUM(card_refund),0) s FROM ' +
      'sale_returns WHERE 1=1') -
    cardSum('SELECT COALESCE(SUM(COALESCE(paid_now,total)),0) s ' +
      "FROM purchases WHERE " +
      "COALESCE(payment_method,'cash')='card'") -
    cardSum('SELECT COALESCE(SUM(amount),0) s FROM ' +
      "supplier_payments WHERE " +
      "payment_method='card'") +
    cardSum('SELECT COALESCE(SUM(card_refund),0) s FROM ' +
      'purchase_returns WHERE 1=1') -
    cardSum('SELECT COALESCE(SUM(CASE WHEN ' +
      "direction='out' THEN amount ELSE -amount END),0) s " +
      'FROM expense_movements WHERE ' +
      "payment_method='card'")
  ) * 100);
  const closing = await call('reports:closeShift',
    { counted, from: dayStart.toISOString() });
  check('close shift', !!closing.id, JSON.stringify(closing));
  const closingRow = one('SELECT * FROM shift_closings WHERE id=?', closing.id);
  eq('closing card stamped = all executors card',
    closingRow.card_total_cents, expectedCardCents);
  check('closing card stamp includes sale 300',
    closingRow.card_total_cents >= 30000,
    JSON.stringify(closingRow.card_total_cents));
  check('closing card count stamped >=1', closingRow.card_count >= 1,
    JSON.stringify(closingRow.card_count));
  check('closing wallet/instapay stamped columns exist',
    closingRow.wallet_total_cents !== null &&
    closingRow.instapay_total_cents !== null);
  const closingsWithTotals = await call('reports:getShiftClosings',
    { limit: 500, includeTotals: true });
  check('closings totals server-side',
    closingsWithTotals && Array.isArray(closingsWithTotals.closings) &&
    closingsWithTotals.total_count >= 1 &&
    typeof closingsWithTotals.total_variance_cents === 'number',
    JSON.stringify(closingsWithTotals && closingsWithTotals.total_count));
  eq('total variance = sum all rows',
    closingsWithTotals.total_variance_cents,
    one('SELECT COALESCE(SUM(variance_cents),0) s FROM shift_closings').s);

  // ===== 7) دفتر حركة زمني للصنف/التشغيلة =====
  const card = await call('reports:medicineMovement',
    { medicineId: med.id, period: 'all' });
  check('movement timeline present', Array.isArray(card.timeline) &&
    card.timeline.length >= 3, JSON.stringify(card.timeline));
  if (Array.isArray(card.timeline) && card.timeline.length) {
    const first = card.timeline[0];
    eq('timeline first +110 (100+10 bonus)', first.delta, 110);
    eq('timeline first balance 110', first.balance_after, 110);
    const last = card.timeline[card.timeline.length - 1];
    eq('timeline ends at current stock', last.balance_after,
      card.current_stock + card.expired_stock);
    check('timeline rows have doc+executor+batch',
      card.timeline.every(r => r.document && r.batch_number !== undefined),
      JSON.stringify(card.timeline[0]));
  }
  const batchRow = one('SELECT id FROM batches WHERE medicine_id=?', med.id);
  const batchCard = await call('reports:medicineMovement',
    { medicineId: med.id, period: 'all', batchId: batchRow.id });
  check('batch timeline filtered',
    Array.isArray(batchCard.timeline) && batchCard.timeline.length >= 3 &&
    batchCard.timeline.every(r => r.batch_id === batchRow.id),
    JSON.stringify(batchCard.timeline));
  const badBatch = await call('reports:medicineMovement',
    { medicineId: med.id, period: 'all', batchId: 999999 });
  rejected('unknown batch rejected', badBatch);

  console.log('phase126 checks=' + checks + ' failures=' + failures);
  if (failures) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
