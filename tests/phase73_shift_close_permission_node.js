'use strict';

// إصلاح تدقيق 2026-12-22 (الجزآن 4 و5 بموافقة أحمد):
// تقفيل الوردية بالمعدود مربوط بصلاحية إنشاء فواتير البيع
// القائمة sales:create من الخادم — لا صلاحية جديدة. حساب
// بلا أي صلاحية أو بتدريب فقط يُرفض ولا يُزرع تقفيل ولا
// سجل تدقيق، والكاشير صاحب البيع يقفّل عادي ويظهر معدوده
// في سلسلة الدرج، والمالك يقفّل، والتسوية كما هي. المعالجات
// الحقيقية من index.js على database.js الحقيقية.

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
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase73-'));
const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => 'phase73-test' },
  ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
  BrowserWindow: function () {},
  dialog: {},
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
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
  '\n__exports.hashPassword = hashPassword;' +
  '\n__exports.permissionsForUser = permissionsForUser;' +
  '\n__exports.SHIFT_PERMISSIONS = SHIFT_PERMISSIONS;'
);

function seedUser(username, displayName, role, override) {
  const info = db.prepare(
    'INSERT INTO users ' +
    '(username, display_name, password_hash, role, ' +
    'permissions_override) VALUES (?, ?, ?, ?, ?)'
  ).run(username, displayName,
    __exports.hashPassword('password123'), role,
    override ? JSON.stringify(override) : null);
  return db.prepare('SELECT * FROM users WHERE id = ?')
    .get(Number(info.lastInsertRowid));
}

const shiftPerms = __exports.SHIFT_PERMISSIONS.slice();
const owner = seedUser('owner73', 'المالك', 'owner');
const cashier = seedUser('cashier73', 'الكاشير', 'morning');
const noPerm = seedUser('noperm73', 'بلا صلاحية', 'morning',
  { add: [], remove: shiftPerms });
const trainee = seedUser('trainee73', 'تدريب فقط', 'evening',
  { add: ['training:enter'], remove: shiftPerms });

function asUser(user) {
  __exports.setCurrentUser(user ? { ...user } : null);
}

const iso = (ms) => new Date(ms).toISOString();
const sqlTime = (ms) => iso(ms).slice(0, 19).replace('T', ' ');
const ago = (seconds) => Date.now() - seconds * 1000;

const insertSale = db.prepare(
  'INSERT INTO sales (total, paid_cash, paid_card, paid_wallet, ' +
  'paid_instapay, created_by, created_at) VALUES (?, ?, 0, 0, 0, ?, ?)'
);
const insertCashbox = db.prepare(
  'INSERT INTO cashbox_transactions ' +
  '(direction, source, amount, created_by, created_at) ' +
  'VALUES (?, ?, ?, ?, ?)'
);
function cashSale(amount, atMs, user) {
  insertSale.run(amount, amount, user.id, sqlTime(atMs));
  insertCashbox.run('in', 'sale', amount, user.id, sqlTime(atMs));
}
async function close(user, counted, fromMs, toMs) {
  asUser(user);
  return call('reports:closeShift', {
    counted, from: iso(fromMs), to: iso(toMs)
  });
}
function closingCount() {
  return db.prepare(
    'SELECT COUNT(*) AS c FROM shift_closings').get().c;
}
function shiftCloseAuditCount() {
  return db.prepare(
    "SELECT COUNT(*) AS c FROM audit_log " +
    "WHERE action = 'shift_close'").get().c;
}

async function main() {
  // صلاحيات الحسابات الأربعة كما سيفرضها الخادم فعلًا.
  check('no-permission account has no permissions',
    __exports.permissionsForUser(noPerm).length === 0,
    JSON.stringify(__exports.permissionsForUser(noPerm)));
  check('training-only account has only training:enter',
    JSON.stringify(__exports.permissionsForUser(trainee)) ===
      JSON.stringify(['training:enter']),
    JSON.stringify(__exports.permissionsForUser(trainee)));
  check('cashier has sales:create',
    __exports.permissionsForUser(cashier).includes('sales:create'));
  check('owner has sales:create',
    __exports.permissionsForUser(owner).includes('sales:create'));

  // بيع كاش 1000 داخل فترة التقفيل الأولى.
  cashSale(1000, ago(570), cashier);

  // 1) بلا صلاحية بيع: يُرفض ولا يُزرع تقفيل ولا تدقيق.
  const noPermTry = await close(noPerm, 9999, ago(600), ago(540));
  check('no-permission closing refused',
    noPermTry.success === false, JSON.stringify(noPermTry));
  eq('no closing planted by no-permission account',
    closingCount(), 0);
  eq('no shift_close audit planted by no-permission account',
    shiftCloseAuditCount(), 0);

  // 2) تدريب فقط: يُرفض كذلك على الفترة نفسها.
  const traineeTry = await close(trainee, 8888, ago(600), ago(540));
  check('training-only closing refused',
    traineeTry.success === false, JSON.stringify(traineeTry));
  eq('no closing planted by training-only account',
    closingCount(), 0);
  eq('no shift_close audit planted by training-only account',
    shiftCloseAuditCount(), 0);

  // 3) الكاشير صاحب صلاحية البيع يقفّل عادي بالمعدود.
  const cashierClosing = await close(cashier, 1000, ago(600), ago(540));
  check('cashier closing succeeds',
    Number.isInteger(cashierClosing.id),
    JSON.stringify(cashierClosing));
  eq('cashier closing expected 1000', cashierClosing.expected, 1000);
  eq('cashier closing counted 1000', cashierClosing.counted, 1000);
  eq('cashier closing variance 0', cashierClosing.variance, 0);
  check('cashier closing recorded under cashier',
    cashierClosing.user_id === cashier.id,
    JSON.stringify(cashierClosing));
  eq('one closing in register', closingCount(), 1);

  // 4) معدود الكاشير يظهر في سلسلة الدرج: بيع 200 بعده،
  // فالملخص التالي يفتح على 1000 ومتوقعه 1200.
  cashSale(200, ago(510), cashier);
  asUser(cashier);
  const nextSummary = await call('reports:shiftSummary', {
    from: iso(ago(540)), to: iso(ago(480))
  });
  eq('chain opening is cashier counted 1000',
    nextSummary.opening_counted, 1000);
  eq('chain expected 1200', nextSummary.expected_drawer_total, 1200);
  check('chain previous closing is cashier closing',
    nextSummary.previous_closing_id === cashierClosing.id,
    JSON.stringify(nextSummary));

  // 5) المالك يقفّل الفترة التالية عادي.
  const ownerClosing = await close(owner, 1200, ago(540), ago(480));
  check('owner closing succeeds',
    Number.isInteger(ownerClosing.id), JSON.stringify(ownerClosing));
  eq('owner closing opening 1000', ownerClosing.opening, 1000);
  eq('owner closing expected 1200', ownerClosing.expected, 1200);
  eq('owner closing variance 0', ownerClosing.variance, 0);
  check('owner closing recorded under owner',
    ownerClosing.user_id === owner.id, JSON.stringify(ownerClosing));
  eq('two closings in register', closingCount(), 2);
  eq('two shift_close audit rows', shiftCloseAuditCount(), 2);

  // 6) سحب sales:create من الكاشير يسري على جلسته المفتوحة
  // فورًا: محاولة جديدة تُرفض ولا يتغير السجل.
  db.prepare(
    'UPDATE users SET permissions_override = ? WHERE id = ?'
  ).run(JSON.stringify({ add: [], remove: ['sales:create'] }),
    cashier.id);
  const revokedTry = await close(cashier, 1200, ago(480), ago(420));
  check('revoked sales:create closing refused in open session',
    revokedTry.success === false, JSON.stringify(revokedTry));
  eq('register unchanged after revoked attempt', closingCount(), 2);

  // 7) التسوية كما هي: المالك يستلم 1200 وتبدأ السلسلة صفرًا.
  asUser(owner);
  const settlement = await call('reports:ownerSettlement');
  eq('settlement receives 1200', settlement.amount, 1200);
  eq('settlement expected 1200', settlement.expected, 1200);
  const afterSummary = await call('reports:shiftSummary', {
    from: iso(ago(80))
  });
  eq('after settlement opening 0', afterSummary.opening_counted, 0);
  eq('after settlement expected 0',
    afterSummary.expected_drawer_total, 0);

  // السجل النهائي: تقفيلان فقط، باسمي الكاشير والمالك،
  // وبمعدوديهما بالقرش.
  const rows = db.prepare(
    'SELECT user_id, counted_cents FROM shift_closings ORDER BY id'
  ).all();
  check('register rows are cashier 1000 then owner 1200',
    rows.length === 2 &&
    rows[0].user_id === cashier.id &&
    rows[0].counted_cents === 100000 &&
    rows[1].user_id === owner.id &&
    rows[1].counted_cents === 120000,
    JSON.stringify(rows));

  console.log(
    'phase73 shift close permission node: ' +
    (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
