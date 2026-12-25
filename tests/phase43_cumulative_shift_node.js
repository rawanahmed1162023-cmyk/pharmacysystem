'use strict';

// =============================================================
// المرحلة 43 (الإصدار 2.14.4): تقفيل ورديات تكاملي — فكرة
// المالك: الورديات تكمل بعضها في كل وسائل الدفع. بقاعدة
// 2026-12-25 فترة المال من آخر تقفيل لتقفيل الليل: وردية
// أولى 50 من كل وسيلة وقفّلت، التانية 50 من كل واحدة،
// فدرجها 100 (معدود الأول + صافيها) وإجماليات فترتها 50
// بلا إعادة عدّ ما قُفّل؛ وبلا تقفيل وسيط يجمع تقفيل
// الليل الواحد 100 من كل وسيلة (phase175). وفوقه:
// فكة باقية لا تصنع فرقًا وهميًا، سحب مالك مسجل مصروفًا بيد
// غير الكاشير ينقص المتوقع، سداد/مرتجع كل وسيلة صافيًا في
// إجمالي يومها، وتقفيل متأخر لا يعيد كتابة تقفيلات بعده.
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');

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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase43-'));
const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.14.4-test' },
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
  sliceBetween('function shiftChainContext',
    "ipcMain.handle('reports:shiftSummary'") +
  sliceHandler('reports:shiftSummary') +
  sliceHandler('reports:closeShift') +
  sliceHandler('reports:getShiftClosings') +
  sliceHandler('reports:ownerSettlement');

const exported = {};
const __exports = exported;
eval(
  combined +
  '\n;__exports.setCurrentUser = (u) => { currentUser = u; };' +
  '\n__exports.hashPassword = hashPassword;'
);

function seedUser(username, displayName, role) {
  const info = db.prepare(
    'INSERT INTO users (username, display_name, password_hash, role) ' +
    'VALUES (?, ?, ?, ?)'
  ).run(username, displayName,
    __exports.hashPassword('password123'), role);
  return db.prepare('SELECT * FROM users WHERE id = ?')
    .get(Number(info.lastInsertRowid));
}

const owner = seedUser('owner', 'المالك', 'owner');
const shift1 = seedUser('morning', 'وردية أولى', 'morning');
const shift2 = seedUser('evening', 'وردية تانية', 'evening');

function asUser(user) {
  __exports.setCurrentUser(user ? { ...user } : null);
}

// أيام محلية ماضية كاملة حتى لا يقصّ «الآن» أي نهاية فترة.
const nowLocal = new Date();
function dayAt(offset, hour) {
  return new Date(
    nowLocal.getFullYear(), nowLocal.getMonth(),
    nowLocal.getDate() + offset, hour, 0, 0
  );
}
const sqlTime = (date) =>
  date.toISOString().slice(0, 19).replace('T', ' ');

const insertSale = db.prepare(
  'INSERT INTO sales (total, paid_cash, paid_card, paid_wallet, ' +
  'paid_instapay, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
);
const insertCashbox = db.prepare(
  'INSERT INTO cashbox_transactions ' +
  '(direction, source, amount, created_by, created_at) ' +
  'VALUES (?, ?, ?, ?, ?)'
);

function sale50(user, at) {
  insertSale.run(200, 50, 50, 50, 50, user.id, sqlTime(at));
  insertCashbox.run('in', 'sale', 50, user.id, sqlTime(at));
}

async function main() {
  // ===== مثال المالك حرفيًا: 50 + 50 = 100 لكل وسيلة =====
  sale50(shift1, dayAt(-3, 10));

  asUser(shift1);
  const first = await call('reports:closeShift', {
    counted: 50,
    from: dayAt(-3, 9).toISOString(),
    to: dayAt(-3, 16).toISOString()
  });
  eq('first closing opening is zero', first.opening, 0);
  eq('first closing expected 50 cash', first.expected, 50);
  eq('first closing variance zero', first.variance, 0);
  eq('first closing day cash 50', first.day_cash_total, 50);
  eq('first closing day card 50', first.day_card_total, 50);
  eq('first closing day wallet 50', first.day_wallet_total, 50);
  eq('first closing day instapay 50', first.day_instapay_total, 50);

  sale50(shift2, dayAt(-3, 17));

  asUser(shift2);
  const secondSummary = await call('reports:shiftSummary', {
    from: dayAt(-3, 16).toISOString(),
    to: dayAt(-3, 23).toISOString()
  });
  eq('second summary opening is first counted',
    secondSummary.opening_counted, 50);
  eq('second summary period cash net 50',
    secondSummary.expected_drawer_net, 50);
  eq('second summary expected drawer 100',
    secondSummary.expected_drawer_total, 100);
  eq('second summary period cash 50 no recount',
    secondSummary.day_cash_total, 50);
  eq('second summary period card 50 no recount',
    secondSummary.day_card_total, 50);
  eq('second summary period wallet 50 no recount',
    secondSummary.day_wallet_total, 50);
  eq('second summary period instapay 50 no recount',
    secondSummary.day_instapay_total, 50);

  const second = await call('reports:closeShift', {
    counted: 100,
    from: dayAt(-3, 16).toISOString(),
    to: dayAt(-3, 23).toISOString()
  });
  eq('second closing opening 50', second.opening, 50);
  eq('second closing expected 100', second.expected, 100);
  eq('second closing variance zero', second.variance, 0);

  const storedSecond = db.prepare(
    'SELECT opening_cents, expected_cents FROM shift_closings WHERE id = ?'
  ).get(second.id);
  eq('stored opening_cents 5000', storedSecond.opening_cents, 5000);
  eq('stored expected_cents 10000', storedSecond.expected_cents, 10000);

  // ===== فكة باقية + سحب مالك مصروفًا بيد غير الكاشير =====
  // الدرج فيه 100 من أمس؛ وردية اليوم باعت كاش 1000 والمالك
  // سحب 30 مسجلة مصروفًا باسمه أثناء وردية الكاشير.
  insertSale.run(1000, 1000, 0, 0, 0, shift1.id,
    sqlTime(dayAt(-2, 10)));
  insertCashbox.run('in', 'sale', 1000, shift1.id,
    sqlTime(dayAt(-2, 10)));
  insertCashbox.run('out', 'expense', 30, owner.id,
    sqlTime(dayAt(-2, 12)));

  asUser(shift1);
  const floatSummary = await call('reports:shiftSummary', {
    from: dayAt(-2, 9).toISOString(),
    to: dayAt(-2, 16).toISOString()
  });
  eq('float opening carried 100', floatSummary.opening_counted, 100);
  eq('owner withdrawal reduces expected to 1070',
    floatSummary.expected_drawer_total, 1070);

  const floatClosing = await call('reports:closeShift', {
    counted: 1070,
    from: dayAt(-2, 9).toISOString(),
    to: dayAt(-2, 16).toISOString()
  });
  eq('float closing variance zero, no phantom difference',
    floatClosing.variance, 0);

  // ===== سداد ومرتجع كل وسيلة صافيًا في إجمالي يومها =====
  const customerId = Number(db.prepare(
    "INSERT INTO customers (name) VALUES ('عميل مرحلة 43')"
  ).run().lastInsertRowid);
  const saleId = Number(insertSale.run(
    310, 10, 100, 100, 100, shift2.id, sqlTime(dayAt(-1, 10))
  ).lastInsertRowid);
  insertCashbox.run('in', 'sale', 10, shift2.id,
    sqlTime(dayAt(-1, 10)));

  const insertPayment = db.prepare(
    'INSERT INTO customer_payments ' +
    '(customer_id, amount, payment_method, created_by, created_at) ' +
    'VALUES (?, ?, ?, ?, ?)'
  );
  insertPayment.run(customerId, 5, 'cash', shift2.id,
    sqlTime(dayAt(-1, 11)));
  insertCashbox.run('in', 'customer_payment', 5, shift2.id,
    sqlTime(dayAt(-1, 11)));
  insertPayment.run(customerId, 20, 'card', shift2.id,
    sqlTime(dayAt(-1, 11)));
  insertPayment.run(customerId, 10, 'wallet', shift2.id,
    sqlTime(dayAt(-1, 11)));
  insertPayment.run(customerId, 10, 'instapay', shift2.id,
    sqlTime(dayAt(-1, 11)));

  db.prepare(
    'INSERT INTO sale_returns (sale_id, total_refund, card_refund, ' +
    'wallet_refund, instapay_refund, created_by, created_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(saleId, 18, 5, 5, 5, shift2.id, sqlTime(dayAt(-1, 12)));
  insertCashbox.run('out', 'sale_return', 3, shift2.id,
    sqlTime(dayAt(-1, 12)));
  insertCashbox.run('out', 'expense', 2, shift2.id,
    sqlTime(dayAt(-1, 13)));

  asUser(shift2);
  const netSummary = await call('reports:shiftSummary', {
    from: dayAt(-1, 9).toISOString(),
    to: dayAt(-1, 16).toISOString()
  });
  eq('day cash net 10+5-3-2', netSummary.day_cash_total, 10);
  eq('day card net 100+20-5', netSummary.day_card_total, 115);
  eq('day wallet net 100+10-5', netSummary.day_wallet_total, 105);
  eq('day instapay net 100+10-5', netSummary.day_instapay_total, 105);
  eq('expected drawer 1070+10', netSummary.expected_drawer_total, 1080);

  const netClosing = await call('reports:closeShift', {
    counted: 1080,
    from: dayAt(-1, 9).toISOString(),
    to: dayAt(-1, 16).toISOString()
  });
  eq('net closing variance zero', netClosing.variance, 0);

  // ===== تقفيل متأخر لا يكسر السلسلة ولا يعيد كتابة ما بعده =====
  insertCashbox.run('in', 'sale', 70, shift1.id,
    sqlTime(dayAt(-5, 10)));
  asUser(shift1);
  const late = await call('reports:closeShift', {
    counted: 70,
    from: dayAt(-5, 9).toISOString(),
    to: dayAt(-5, 16).toISOString()
  });
  eq('late closing expected its own window 70', late.expected, 70);
  eq('late closing variance zero', late.variance, 0);

  const storedAfterLate = db.prepare(
    'SELECT expected_cents, counted_cents FROM shift_closings WHERE id = ?'
  ).get(netClosing.id);
  eq('later closing unchanged after late insert',
    storedAfterLate.expected_cents, 108000);

  // التقفيل التالي يتصل بأحدث فترة منتهية (1080) لا بالمتأخر.
  asUser(shift1);
  const nextSummary = await call('reports:shiftSummary', {
    from: dayAt(0, 0).toISOString(),
    to: new Date().toISOString()
  });
  eq('next opening chains from latest closing 1080',
    nextSummary.opening_counted, 1080);

  // ===== تسوية المالك: استلام الدرج وقطع التراكم =====
  asUser(shift1);
  const refused = await call('reports:ownerSettlement');
  check('settlement refused for shift account',
    refused && refused.success === false &&
      String(refused.message).includes('للمالك فقط'),
    JSON.stringify(refused));

  asUser(owner);
  const settlement = await call('reports:ownerSettlement');
  eq('owner receives expected drawer 1080', settlement.amount, 1080);
  eq('settlement expected recorded 1080', settlement.expected, 1080);

  const settlementRow = db.prepare(
    'SELECT amount_cents, created_by FROM owner_settlements WHERE id = ?'
  ).get(settlement.id);
  eq('settlement row amount cents', settlementRow.amount_cents, 108000);
  eq('settlement row writer is owner',
    settlementRow.created_by, owner.id);

  const settlementCashbox = db.prepare(
    "SELECT direction, amount, created_by FROM cashbox_transactions " +
    "WHERE source = 'owner_settlement' AND reference_id = ?"
  ).get(settlement.id);
  check('settlement cashbox out movement recorded',
    settlementCashbox && settlementCashbox.direction === 'out' &&
      settlementCashbox.amount === 1080 &&
      settlementCashbox.created_by === owner.id,
    JSON.stringify(settlementCashbox));

  const settlementAudit = db.prepare(
    "SELECT user_id FROM audit_log WHERE action = 'owner_settlement' " +
    'AND entity_id = ?'
  ).get(settlement.id);
  eq('settlement audit actor is owner',
    settlementAudit && settlementAudit.user_id, owner.id);

  // وردية جديدة بعد التسوية: كله صفر قبل أي فاتورة.
  asUser(shift1);
  const zeroSummary = await call('reports:shiftSummary', {
    from: dayAt(0, 0).toISOString(),
    to: dayAt(1, 0).toISOString()
  });
  eq('after settlement opening zero', zeroSummary.opening_counted, 0);
  eq('after settlement expected drawer zero',
    zeroSummary.expected_drawer_total, 0);
  eq('after settlement day cash zero', zeroSummary.day_cash_total, 0);
  eq('after settlement day card zero', zeroSummary.day_card_total, 0);
  eq('after settlement day wallet zero',
    zeroSummary.day_wallet_total, 0);
  eq('after settlement day instapay zero',
    zeroSummary.day_instapay_total, 0);

  // أول فاتورة بعد التسوية تبدأ العد من الصفر.
  sale50(shift1, new Date());
  const freshSummary = await call('reports:shiftSummary', {
    from: dayAt(0, 0).toISOString(),
    to: dayAt(1, 0).toISOString()
  });
  eq('fresh shift expected 50', freshSummary.expected_drawer_total, 50);
  eq('fresh shift day cash 50', freshSummary.day_cash_total, 50);
  eq('fresh shift day card 50', freshSummary.day_card_total, 50);
  eq('fresh shift day wallet 50', freshSummary.day_wallet_total, 50);
  eq('fresh shift day instapay 50',
    freshSummary.day_instapay_total, 50);

  console.log(
    'phase43 cumulative shift: ' + checks + ' checks, ' +
    failures + ' failures'
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
