'use strict';

// =============================================================
// المرحلة 175 (2026-12-25): قاعدة أحمد حرفيًا «الورديتين
// يكملوا علي فلوس بعض والتقفيل ف الاخر، فانا مهما ابدل
// بين الحسابين يبقا الفلوس زي مهي لحد ميتم التقفيل بليل»
// + رقم 2: الوردية تحدّث ملحوظة روشتة العميل المزمن
// بصلاحية حقيقية وتدقيق قديم/جديد بمنفذ ووقت.
// مثال عددي: معدود آخر تقفيل 200، صباحي قبل منتصف الليل
// كاش 300/فيزا 200/محفظة 100/إنستا 50، مسائي بعد منتصف
// الليل كاش 100/فيزا 50 ومصروف كاش 30 ومرتجع كاش 10
// وفيزا 20 وتحصيل محفظة 40. تقفيل الليل الواحد: درج
// 560، فترة كاش 360، فيزا 230، محفظة 140، إنستا 50.
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(
  path.join(REPO, 'index.html'), 'utf8');

let checks = 0;
let failures = 0;
function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL: ' + name +
      (detail !== undefined ? ' :: ' + detail : ''));
  }
}
function eq(name, actual, expected) {
  check(name,
    Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase175-'));
const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => 'test' },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; }
  },
  BrowserWindow: function () {},
  dialog: {},
  shell: {}
};
const moduleAny = module;
const originalLoad = moduleAny.constructor._load;
moduleAny.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
const app = electronStub.app;
const dialog = electronStub.dialog;
const ipcMain = electronStub.ipcMain;
const mainWindow = null;
const TRAINING_MODE = false;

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
function sliceBetween(startMarker, endMarker) {
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) throw new Error('start marker not found: ' + startMarker);
  const end = INDEX_JS.indexOf(endMarker, start + startMarker.length);
  if (end < 0) throw new Error('end marker not found: ' + endMarker);
  return INDEX_JS.slice(start, end);
}
function sliceHandler(channel) {
  const startMarker = "ipcMain.handle('" + channel + "'";
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) throw new Error('handler not found: ' + channel);
  const end = INDEX_JS.indexOf(
    '\nipcMain.handle(', start + startMarker.length);
  return INDEX_JS.slice(start, end < 0 ? undefined : end + 1);
}

const combined =
  sliceBetween('const SCRYPT_N', 'let currentUser') +
  sliceBetween('let currentUser', 'const insertAudit') +
  sliceBetween('const insertCashbox', '// ===== المرحلة 3أ') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function normalizeDirectoryName',
    '// مفتاح باركود قانوني') +
  sliceBetween('function hasMoreThanTwoDecimals',
    '// مبلغ الخصم نفسه') +
  sliceBetween('function utcBoundText',
    '// تاريخ حقيقي بصيغة') +
  sliceBetween('function formatLocalDateTimeValue',
    '// لقطة مالية واحدة') +
  sliceBetween('function shiftChainContext',
    "ipcMain.handle('reports:shiftSummary'") +
  sliceHandler('reports:shiftSummary') +
  sliceHandler('reports:closeShift') +
  sliceHandler('reports:getShiftClosings') +
  sliceHandler('reports:ownerSettlement') +
  sliceHandler('customers:updatePrescriptionNote') +
  sliceBetween('function openingBalanceRows',
    '// توحيد رقم التليفون') +
  sliceBetween('function saleReturnExcessById',
    "ipcMain.handle('customers:getStatement'") +
  sliceBetween('const CUSTOMER_PAYMENT_METHOD_LABELS',
    "ipcMain.handle('customers:recordPayment'") +
  sliceHandler('customers:deletePayment');

const exported = {};
const __exports = exported;
eval(
  combined +
  '\n;__exports.setCurrentUser = (u) => { currentUser = u; };' +
  '\n__exports.hashPassword = hashPassword;' +
  '\n__exports.permissionsForUser = permissionsForUser;'
);

function seedUser(username, displayName, role, override) {
  const info = db.prepare(
    'INSERT INTO users (username, display_name, password_hash, ' +
    'role, permissions_override) VALUES (?, ?, ?, ?, ?)'
  ).run(username, displayName,
    __exports.hashPassword('password123'), role,
    override ? JSON.stringify(override) : null);
  return db.prepare('SELECT * FROM users WHERE id = ?')
    .get(Number(info.lastInsertRowid));
}
const owner = seedUser('owner175', 'المالك', 'owner');
const morning = seedUser('morning175', 'صباحي', 'morning');
const evening = seedUser('evening175', 'مسائي', 'evening');
const noNote = seedUser('nonote175', 'بلا صلاحية ملحوظة',
  'morning', { remove: ['customers:prescription-note'] });

function asUser(user, freshLogin) {
  __exports.setCurrentUser(user ? {
    ...user,
    startedAt: freshLogin
      ? new Date().toISOString() : undefined
  } : null);
}

const nowLocal = new Date();
function dayAt(offset, hour, minute) {
  return new Date(
    nowLocal.getFullYear(), nowLocal.getMonth(),
    nowLocal.getDate() + offset, hour, minute || 0, 0);
}
const sqlTime = (date) =>
  date.toISOString().slice(0, 19).replace('T', ' ');

const insertSale = db.prepare(
  'INSERT INTO sales (total, paid_cash, paid_card, paid_wallet, ' +
  'paid_instapay, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
const insertCashbox = db.prepare(
  'INSERT INTO cashbox_transactions ' +
  '(direction, source, amount, created_by, created_at) ' +
  'VALUES (?, ?, ?, ?, ?)');

async function main() {
  // آخر تقفيل قبل يومين 22:00 معدوده 200 فكة باقية.
  const anchorFrom = dayAt(-2, 14);
  const anchorTo = dayAt(-2, 22);
  db.prepare(`
    INSERT INTO shift_closings (
      user_id, username, display_name, period_from, period_to,
      opening_cents, expected_cents, counted_cents,
      variance_cents, cashbox_cutoff_id, sales_cutoff_id,
      customer_payments_cutoff_id, sale_returns_cutoff_id,
      purchases_cutoff_id, supplier_payments_cutoff_id,
      purchase_returns_cutoff_id, expense_movements_cutoff_id,
      card_total_cents, card_count, wallet_total_cents,
      wallet_count, instapay_total_cents, instapay_count)
    VALUES (?, ?, ?, ?, ?, 0, 20000, 20000, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
  `).run(evening.id, evening.username, evening.display_name,
    anchorFrom.toISOString(), anchorTo.toISOString());

  // صباحي 23:30 قبل منتصف الليل.
  const morningSaleId = Number(insertSale.run(
    650, 300, 200, 100, 50, morning.id,
    sqlTime(dayAt(-2, 23, 30))).lastInsertRowid);
  insertCashbox.run('in', 'sale', 300, morning.id,
    sqlTime(dayAt(-2, 23, 30)));

  // تبديل حساب: مسائي 00:30 بعد منتصف الليل يبيع ويصرف
  // ويرتجع ويحصّل.
  insertSale.run(150, 100, 50, 0, 0, evening.id,
    sqlTime(dayAt(-1, 0, 30)));
  insertCashbox.run('in', 'sale', 100, evening.id,
    sqlTime(dayAt(-1, 0, 30)));
  const expenseId = Number(db.prepare(
    'INSERT INTO expenses (title, amount, category, ' +
    'payment_method, created_by, created_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?)'
  ).run('أجرة توصيل', 30, 'تشغيل', 'cash', evening.id,
    sqlTime(dayAt(-1, 1))).lastInsertRowid);
  db.prepare(
    'INSERT INTO expense_movements (expense_id, direction, ' +
    'amount, payment_method, created_by, created_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?)'
  ).run(expenseId, 'out', 30, 'cash', evening.id,
    sqlTime(dayAt(-1, 1)));
  insertCashbox.run('out', 'expense', 30, evening.id,
    sqlTime(dayAt(-1, 1)));
  db.prepare(
    'INSERT INTO sale_returns (sale_id, total_refund, ' +
    'cash_refund, card_refund, created_by, created_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?)'
  ).run(morningSaleId, 30, 10, 20, evening.id,
    sqlTime(dayAt(-1, 2)));
  insertCashbox.run('out', 'sale_return', 10, evening.id,
    sqlTime(dayAt(-1, 2)));
  const customerId = Number(db.prepare(
    "INSERT INTO customers (name, notes) VALUES (?, ?)"
  ).run('عميل مزمن 175',
    'روشتة قديمة: صنف أ 5مجم ×30 — تحديث 1/12')
    .lastInsertRowid);
  db.prepare(
    'INSERT INTO customer_payments (customer_id, amount, ' +
    'payment_method, created_by, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(customerId, 40, 'wallet', evening.id,
    sqlTime(dayAt(-1, 3)));

  // إعادة دخول الصباحي الآن (قطع كهرباء/خمول): الفترة
  // لا تبدأ من دخوله ولا من منتصف الليل.
  asUser(morning, true);
  const summary = await call('reports:shiftSummary', {});
  check('summary from anchor not login/midnight',
    summary.from === anchorTo.toISOString(),
    JSON.stringify(summary) + ' vs ' + anchorTo.toISOString());
  eq('opening counted 200', summary.opening_counted, 200);
  eq('period cash 360', summary.period_cash_total, 360);
  eq('period card 230 across midnight',
    summary.period_card_total, 230);
  eq('period wallet 140', summary.period_wallet_total, 140);
  eq('period instapay 50', summary.period_instapay_total, 50);
  eq('drawer 560', summary.expected_drawer_total, 560);
  eq('morning activity only his sale', summary.sales_count, 1);
  const execCash = summary.executors.reduce(
    (sum, e) => sum + e.cash_net, 0);
  const execCard = summary.executors.reduce(
    (sum, e) => sum + e.card_total, 0);
  eq('executors cash sums to period', execCash, 360);
  eq('executors card sums to period', execCard, 230);
  const morningExec = summary.executors.find(
    (e) => e.user_id === morning.id);
  const eveningExec = summary.executors.find(
    (e) => e.user_id === evening.id);
  eq('morning cash attributed 300', morningExec.cash_net, 300);
  eq('evening cash attributed 60', eveningExec.cash_net, 60);
  eq('morning card attributed 200', morningExec.card_total, 200);
  eq('evening card attributed 30', eveningExec.card_total, 30);

  // مراجعة المالك لغير صاحب الفترة: نشاط الصباحي وحده
  // وإجماليات الفترة بكل الحسابات.
  asUser(owner, true);
  const review = await call('reports:shiftSummary',
    { userId: morning.id });
  eq('owner review morning sales', review.sales_count, 1);
  eq('owner review period card all', review.period_card_total, 230);
  eq('owner review drawer all', review.expected_drawer_total, 560);

  // تقفيل واحد آخر الليل بيد المسائي يجمع الكل.
  asUser(evening, true);
  const closing = await call('reports:closeShift',
    { counted: 560 });
  check('closing succeeded',
    closing.success !== false && !!closing.id,
    JSON.stringify(closing));
  eq('closing expected 560', closing.expected, 560);
  eq('closing variance 0', closing.variance, 0);
  eq('closing stamp card all executors', closing.card_total, 230);
  eq('closing stamp wallet all', closing.wallet_total, 140);
  eq('closing stamp instapay all', closing.instapay_total, 50);
  check('closing period from anchor',
    closing.period_from === anchorTo.toISOString(),
    closing.period_from);
  const stored = db.prepare(
    'SELECT * FROM shift_closings WHERE id = ?').get(closing.id);
  eq('stored stamp card cents', stored.card_total_cents, 23000);
  check('stored cutoffs present',
    stored.sales_cutoff_id > 0 &&
    stored.cashbox_cutoff_id > 0,
    JSON.stringify(stored));
  const closeAudit = db.prepare(
    "SELECT * FROM audit_log WHERE action = 'shift_close' " +
    'AND entity_id = ?').get(closing.id);
  check('closing audit names both executors',
    closeAudit && closeAudit.details.includes('صباحي') &&
    closeAudit.details.includes('مسائي') &&
    closeAudit.user_id === evening.id,
    closeAudit && closeAudit.details);

  // الصباحي يرى تقفيل المسائي في السجل والملخص.
  asUser(morning, true);
  const register = await call('reports:getShiftClosings',
    { limit: 10 });
  check('morning sees evening closing in register',
    Array.isArray(register) &&
    register.some((row) => row.id === closing.id),
    JSON.stringify(register));
  const closedSummary = await call('reports:shiftSummary', {
    from: anchorTo.toISOString(),
    to: closing.period_to
  });
  check('recorded closing visible to other executor',
    closedSummary.closing &&
    closedSummary.closing.id === closing.id &&
    closedSummary.closing.display_name === 'مسائي',
    JSON.stringify(closedSummary.closing));
  eq('reprint stamp card matches', closedSummary.closing.card_total, 230);

  // رقم 5: تقفيل منسي لفترة أقدم بعد تقفيل الليل
  // الأحدث يُرفض خادميًا برسالة تسمي التقفيل الذي
  // ابتلع الفترة وطريق تصحيح المعدود، بلا كتابة وبلا
  // تغيير فروق — فرقه محسوب داخل الأحدث أصلًا.
  const closingsBeforeForgotten = db.prepare(
    'SELECT COUNT(*) AS count, ' +
    'COALESCE(SUM(variance_cents), 0) AS variance ' +
    'FROM shift_closings').get();
  asUser(morning, true);
  const forgotten = await call('reports:closeShift', {
    counted: 500,
    from: dayAt(-2, 23).toISOString(),
    to: dayAt(-1, 1).toISOString()
  });
  check('forgotten closing after newer refused server-side',
    forgotten.success === false, JSON.stringify(forgotten));
  check('refusal names swallowing closing and correction path',
    String(forgotten.message).includes(
      'تقفيل رقم ' + closing.id) &&
    String(forgotten.message).includes('مرتين') &&
    String(forgotten.message).includes('تصحيح المعدود'),
    forgotten.message);
  const closingsAfterForgotten = db.prepare(
    'SELECT COUNT(*) AS count, ' +
    'COALESCE(SUM(variance_cents), 0) AS variance ' +
    'FROM shift_closings').get();
  eq('no closing row written by refusal',
    closingsAfterForgotten.count,
    closingsBeforeForgotten.count);
  eq('variances unchanged by refusal',
    closingsAfterForgotten.variance,
    closingsBeforeForgotten.variance);

  // بيع بعد التقفيل: فترة نظيفة بلا إعادة عدّ.
  insertSale.run(100, 70, 30, 0, 0, morning.id,
    sqlTime(new Date()));
  insertCashbox.run('in', 'sale', 70, morning.id,
    sqlTime(new Date()));
  const fresh = await call('reports:shiftSummary', {});
  eq('fresh opening is counted 560', fresh.opening_counted, 560);
  eq('fresh period cash only 70', fresh.period_cash_total, 70);
  eq('fresh period card only 30', fresh.period_card_total, 30);
  eq('fresh drawer 630', fresh.expected_drawer_total, 630);
  const closing2 = await call('reports:closeShift',
    { counted: 630 });
  eq('second closing expected 630', closing2.expected, 630);
  eq('second stamp card only new 30', closing2.card_total, 30);
  check('normal closing after refusal works', closing2.id > closing.id);

  // عملية في بقية ثانية التقفيل: ختمها قبل مرساة
  // الفترة بثانية لكن معرّفها بعد حد قطع التقفيل، فتدخل
  // فترتها الجديدة ولا تضيع ولا تُعد في المختومة.
  const remainderAt = new Date(
    new Date(closing2.period_to).getTime() - 1000);
  insertSale.run(60, 15, 45, 0, 0, evening.id,
    sqlTime(remainderAt));
  insertCashbox.run('in', 'sale', 15, evening.id,
    sqlTime(remainderAt));
  asUser(evening, true);
  const remainder = await call('reports:shiftSummary', {});
  eq('remainder-of-second period cash 15',
    remainder.period_cash_total, 15);
  eq('remainder-of-second period card 45',
    remainder.period_card_total, 45);
  eq('remainder drawer 645', remainder.expected_drawer_total, 645);

  // تسوية مالك تقطع الفترة: ما بعدها وحده في الفترة
  // والختم التالي، بلا إعادة عدّ ما استلمه المالك.
  asUser(owner, true);
  const settlement = await call('reports:ownerSettlement', {});
  eq('settlement receives drawer 645', settlement.amount, 645);
  insertSale.run(100, 40, 60, 0, 0, morning.id,
    sqlTime(new Date()));
  insertCashbox.run('in', 'sale', 40, morning.id,
    sqlTime(new Date()));
  asUser(morning, true);
  const postSettlement = await call(
    'reports:shiftSummary', {});
  eq('post-settlement period cash 40',
    postSettlement.period_cash_total, 40);
  eq('post-settlement period card 60',
    postSettlement.period_card_total, 60);
  eq('post-settlement drawer 40',
    postSettlement.expected_drawer_total, 40);

  // ===== ملحوظة روشتة المزمن =====
  check('shift template has prescription-note permission',
    __exports.permissionsForUser(morning)
      .includes('customers:prescription-note'));
  asUser(evening, true);
  const noteResult = await call(
    'customers:updatePrescriptionNote', {
      id: customerId,
      notes: 'روشتة جديدة: صنف أ 10مجم ×30 + صنف ب ×14 — تحديث اليوم'
    });
  check('cashier updates prescription note',
    noteResult.success === true, JSON.stringify(noteResult));
  const customerAfter = db.prepare(
    'SELECT notes FROM customers WHERE id = ?').get(customerId);
  check('note stored',
    customerAfter.notes.includes('10مجم'), customerAfter.notes);
  const noteAudit = db.prepare(
    "SELECT * FROM audit_log WHERE action = " +
    "'customer_prescription_note_update' AND entity_id = ? " +
    'ORDER BY id DESC LIMIT 1').get(customerId);
  check('owner can review who/when/old/new in audit',
    noteAudit && noteAudit.user_id === evening.id &&
    noteAudit.created_at &&
    noteAudit.details.includes('روشتة قديمة') &&
    noteAudit.details.includes('روشتة جديدة'),
    noteAudit && JSON.stringify(noteAudit));

  // بلا صلاحية يُرفض خادميًا ولا تتغير الملحوظة.
  asUser(noNote, true);
  const refused = await call(
    'customers:updatePrescriptionNote',
    { id: customerId, notes: 'محاولة بلا صلاحية' });
  check('no-permission refused server-side',
    refused.success === false, JSON.stringify(refused));
  eq('note unchanged after refusal',
    db.prepare('SELECT notes FROM customers WHERE id = ?')
      .get(customerId).notes.includes('10مجم') ? 1 : 0, 1);

  // إلغاء الصلاحية أثناء الجلسة يوقف الفعل فورًا.
  asUser(morning, true);
  const beforeRevoke = await call(
    'customers:updatePrescriptionNote', {
      id: customerId,
      notes: 'روشتة جديدة: صنف أ 10مجم ×30 + صنف ب ×14 — أكدها الصباحي'
    });
  check('morning updates before revoke',
    beforeRevoke.success === true, JSON.stringify(beforeRevoke));
  db.prepare(
    'UPDATE users SET permissions_override = ? WHERE id = ?'
  ).run(JSON.stringify(
    { remove: ['customers:prescription-note'] }), morning.id);
  const afterRevoke = await call(
    'customers:updatePrescriptionNote',
    { id: customerId, notes: 'بعد سحب الصلاحية' });
  check('revoke during session stops action',
    afterRevoke.success === false, JSON.stringify(afterRevoke));

  // حد 500 حرف محترم.
  asUser(owner, true);
  const tooLong = await call(
    'customers:updatePrescriptionNote',
    { id: customerId, notes: 'أ'.repeat(501) });
  check('501 chars refused', tooLong.success === false &&
    String(tooLong.message).includes('500'),
    JSON.stringify(tooLong));

  // ===== بوابة كريم + المحاسب المستقل =====
  // كريم 4: تقفيل مكرر متتابع بعد نجاح الأول بنفس
  // الفترة مرفوض بلا صف جديد.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  asUser(morning, true);
  const closing3 = await call('reports:closeShift',
    { counted: 40 });
  check('closing3 succeeds', closing3.success !== false && closing3.id > 0, JSON.stringify(closing3));
  eq('closing3 stamp card 60', closing3.card_total, 60);
  const countBeforeDup = db.prepare(
    'SELECT COUNT(*) AS c FROM shift_closings').get().c;
  const duplicate = await call('reports:closeShift', {
    counted: 40,
    from: closing3.period_from,
    to: closing3.period_to
  });
  check('consecutive duplicate closing refused',
    duplicate.success === false, JSON.stringify(duplicate));
  eq('duplicate wrote no row',
    db.prepare('SELECT COUNT(*) AS c FROM shift_closings')
      .get().c, countBeforeDup);

  // كريم 1+3: تحصيل فيزا 100 للصباحي يُختم، ثم عكسه
  // في بقية ثانية التقفيل وحده في الفترة الجديدة:
  // إجماليها -100 وتفصيل المنفذين سطر الصباحي -100
  // يطابق الختم، لا تفصيل فارغ ولا ضياع بحد الثانية.
  const paymentInfo = db.prepare(`
    INSERT INTO customer_payments
      (customer_id, amount, payment_method, created_by,
       created_at)
    VALUES (?, 100, 'card', ?, ?)
  `).run(customerId, morning.id, sqlTime(new Date()));
  const closing4 = await call('reports:closeShift',
    { counted: 40 });
  eq('closing4 stamp card 100', closing4.card_total, 100);
  asUser(owner, true);
  const deleted = await call('customers:deletePayment', {
    paymentId: Number(paymentInfo.lastInsertRowid),
    reason: 'عكس تحصيل فيزا مسجل بالغلط'
  });
  check('owner reverses card collection',
    deleted.success !== false, JSON.stringify(deleted));
  db.prepare(`
    UPDATE payment_corrections SET created_at = ?
    WHERE payment_id = ?
  `).run(
    sqlTime(new Date(
      new Date(closing4.period_to).getTime() - 1000)),
    Number(paymentInfo.lastInsertRowid));
  asUser(evening, true);
  const correctionOnly = await call('reports:shiftSummary', {});
  eq('correction-only period card -100',
    correctionOnly.period_card_total, -100);
  check('correction attributed to collector in breakdown',
    correctionOnly.executors.length === 1 &&
    correctionOnly.executors[0].user_id === morning.id &&
    correctionOnly.executors[0].card_total === -100,
    JSON.stringify(correctionOnly.executors));
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const closing5 = await call('reports:closeShift',
    { counted: 40 });
  check('closing5 succeeds', closing5.success !== false, JSON.stringify(closing5));
  eq('closing5 stamp card -100', closing5.card_total, -100);
  check('closing5 executors match stamp',
    closing5.executors.length === 1 &&
    closing5.executors[0].card_total === -100,
    JSON.stringify(closing5.executors));

  // كريم 2 + المحاسب: صباحي وحده كاش 300/فيزا 200،
  // المسائي يراجع فيظهر المنفذ الوحيد، تسوية تستلم
  // الدرج وتقطع، مسائي كاش 100/فيزا 50، تقفيل صريح
  // من قبل التسوية يُطبَّع لمرساتها فختمه فيزا 50 لا
  // 250 وتفصيله المسائي وحده بلا صفر مالك.
  insertSale.run(500, 300, 200, 0, 0, morning.id,
    sqlTime(new Date()));
  insertCashbox.run('in', 'sale', 300, morning.id,
    sqlTime(new Date()));
  asUser(evening, true);
  const singleExecutor = await call('reports:shiftSummary', {});
  check('single other executor named in summary',
    singleExecutor.executors.length === 1 &&
    singleExecutor.executors[0].user_id === morning.id &&
    singleExecutor.executors[0].card_total === 200,
    JSON.stringify(singleExecutor.executors));
  check('ui shows single executor always',
    INDEX_HTML.includes('(summary.executors || []).length >= 1'));
  asUser(owner, true);
  const settlement2 = await call('reports:ownerSettlement', {});
  eq('settlement2 receives 340', settlement2.amount, 340);
  insertSale.run(150, 100, 50, 0, 0, evening.id,
    sqlTime(new Date()));
  insertCashbox.run('in', 'sale', 100, evening.id,
    sqlTime(new Date()));
  asUser(evening, true);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const crossing = await call('reports:closeShift', {
    counted: 100,
    from: closing5.period_from
  });
  check('crossing-settlement closing succeeds normalized',
    crossing.success !== false && crossing.id > 0,
    JSON.stringify(crossing));
  eq('crossing opening 0 after settlement',
    crossing.opening, 0);
  eq('crossing expected 100', crossing.expected, 100);
  eq('crossing stamp card only post-settlement 50',
    crossing.card_total, 50);
  check('crossing period_from is settlement anchor',
    new Date(crossing.period_from).getTime() >=
      new Date(closing5.period_to).getTime(),
    crossing.period_from);
  check('crossing executors evening only, no owner zero',
    crossing.executors.length === 1 &&
    crossing.executors[0].user_id === evening.id &&
    crossing.executors[0].cash_net === 100 &&
    crossing.executors[0].card_total === 50,
    JSON.stringify(crossing.executors));

  // أسطح الواجهة: زر الصلاحية وappPrompt وتسميات الفترة.
  check('ui note button gated by permission',
    INDEX_HTML.includes("hasPerm('customers:prescription-note')") &&
    INDEX_HTML.includes('ملحوظة الروشتة'));
  check('ui note uses appPrompt',
    INDEX_HTML.includes(
      'async function updateCustomerPrescriptionNote') &&
    INDEX_HTML.includes('await appPrompt('));
  check('ui executors breakdown in entries',
    INDEX_HTML.includes('منفذ في الفترة: '));
  check('ui period labels not calendar day',
    INDEX_HTML.includes('إجمالي فترة التقفيل — فيزا/كارت') &&
    !INDEX_HTML.includes('إجمالي اليوم — فيزا'));

  console.log('phase175 closing period + chronic note: ' +
    checks + ' checks, ' + failures + ' failures');
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
