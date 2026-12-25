'use strict';

// المرحلة 93 (2.19.25): مبلغ تأكيد تسوية المالك يُجلب طازجًا
// من مصدر التسوية نفسه، وفشل الجلب يوقف التسوية بلا تأكيد
// بمبلغ قديم ولا تنفيذ. معالجات حقيقية من index.js على
// database.js الحقيقية، ودالة الواجهة الحقيقية من index.html.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');

let checks = 0;
let failures = 0;
function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL ' + name +
      (detail !== undefined ? ' :: ' + detail : ''));
  }
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase93-'));
const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => 'phase93-test' },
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
  sliceHandler('reports:ownerSettlementPreview') +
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
const owner = seedUser('owner93', 'المالك', 'owner');
const cashier = seedUser('cashier93', 'الكاشير', 'morning');
function asUser(user) {
  __exports.setCurrentUser(user ? { ...user } : null);
}
const sqlTime = (ms) =>
  new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const insertCashbox = db.prepare(
  'INSERT INTO cashbox_transactions ' +
  '(direction, source, amount, created_by, created_at) ' +
  'VALUES (?, ?, ?, ?, ?)'
);
function counts() {
  return {
    settlements: db.prepare(
      'SELECT COUNT(*) AS n FROM owner_settlements').get().n,
    cashbox: db.prepare(
      'SELECT COUNT(*) AS n FROM cashbox_transactions').get().n,
    audit: db.prepare(
      'SELECT COUNT(*) AS n FROM audit_log').get().n
  };
}

async function serverTests() {
  // درج 7,900 ثم بيع كاش 100 بعد عرض الملخص: المعاينة
  // الطازجة 8,000 وهي ما تنفذه التسوية فعلًا.
  insertCashbox.run('in', 'sale', 7900, cashier.id,
    sqlTime(Date.now() - 120000));
  asUser(owner);
  const before = counts();
  const stalePreview = await call('reports:ownerSettlementPreview');
  eq('preview before later sale 7900', stalePreview.amount, 7900);
  eq('preview expected 7900', stalePreview.expected, 7900);
  const afterPreview = counts();
  check('preview is read-only',
    JSON.stringify(before) === JSON.stringify(afterPreview),
    JSON.stringify({ before, afterPreview }));

  insertCashbox.run('in', 'sale', 100, cashier.id,
    sqlTime(Date.now() - 60000));
  const freshPreview = await call('reports:ownerSettlementPreview');
  eq('fresh preview after sale 8000', freshPreview.amount, 8000);

  asUser(cashier);
  const refused = await call('reports:ownerSettlementPreview');
  check('cashier preview refused',
    refused.success === false &&
      String(refused.message).includes('للمالك فقط'),
    JSON.stringify(refused));

  asUser(owner);
  const settlement = await call('reports:ownerSettlement');
  eq('settlement executes previewed 8000', settlement.amount, 8000);
  eq('settlement expected 8000', settlement.expected, 8000);

  // درج سالب: الاستلام صفر والدرج يظهر سالبًا في المعاينة.
  insertCashbox.run('out', 'manual', 500, owner.id,
    sqlTime(Date.now()));
  const negative = await call('reports:ownerSettlementPreview');
  eq('negative drawer amount 0', negative.amount, 0);
  eq('negative drawer expected -500', negative.expected, -500);
}

async function uiTests() {
  const start = INDEX_HTML.indexOf('let ownerSettlementInFlight');
  const end = INDEX_HTML.indexOf('// سجل التقفيلات (الإصدار', start);
  check('ui function found', start >= 0 && end > start);
  const fnText = INDEX_HTML.slice(start, end);
  check('ui does not read stale summary',
    !fnText.includes('lastShiftSummary'));

  const resultEl = {
    textContent: '', style: {}, value: '', dataset: {},
    classList: { add: () => {}, remove: () => {} }
  };
  global.document = {
    getElementById: () => resultEl
  };
  // اعتماديات حقيقية أضافتها مجموعتا ب/د: منسّق المبالغ
  // بفواصل الآلاف وحارس كاش السلة المفتوحة قبل التسوية.
  global.saleItems = [];
  global.saleCustomersCache = [];
  const htmlSlice = (startMarker, endMarker) => {
    const a = INDEX_HTML.indexOf(startMarker);
    const b = INDEX_HTML.indexOf(endMarker, a + startMarker.length);
    if (a < 0 || b < 0) throw new Error('missing ' + startMarker);
    return INDEX_HTML.slice(a, b);
  };
  const uiDeps =
    htmlSlice('function friendlyErrorMessage',
      '// تأكيدات الخادم الموسومة') +
    htmlSlice('function formatMoney',
      '// قيمة خام لخانة رقم') +
    htmlSlice('function saleIdentityText() {',
      'function updateSaleIdentityStrip() {') +
    htmlSlice('function updateShiftOpenCartWarning() {',
      'async function closeShiftCounted() {') +
    htmlSlice('function setSaveButtonBusy',
      '// مفتاح محاولة لكل عملية مالية');
  global.loadShiftSummary = async () => {};
  global.loadShiftClosings = async () => {};
  // مفتاح محاولة التسوية ونص الانتظار وتسمية الإعادة
  // (نقر مزدوج دفعات 3-4): مساعدات حقيقية من الواجهة
  // ومفتاح ثابت يثبت وصوله لنداء التسوية.
  global.durableAttemptKeyFor = () => 'p93-settlement-key';
  global.clearDurableAttemptKey = () => {};
  global.handleAttemptConflict = () => null;

  let confirmCalls = [];
  let settleCalls = 0;
  let confirmAnswer = true;
  global.confirm = (text) => {
    confirmCalls.push(text);
    return confirmAnswer;
  };

  // فشل الجلب: لا تأكيد ولا تنفيذ.
  global.api = {
    ownerSettlementPreview: async () => {
      throw new Error('انقطع الجلب');
    },
    ownerSettlement: async () => { settleCalls++; }
  };
  eval(uiDeps + fnText +
    '\n;global.__ownerSettlement = ownerSettlement;');
  await global.__ownerSettlement();
  eq('fetch failure: no confirm', confirmCalls.length, 0);
  eq('fetch failure: no settlement', settleCalls, 0);
  check('fetch failure message says not executed',
    resultEl.textContent.includes('ما اتنفذتش التسوية'),
    resultEl.textContent);

  // معاينة طازجة 8,000 تظهر في التأكيد وتنفذ.
  confirmCalls = [];
  settleCalls = 0;
  global.api = {
    ownerSettlementPreview: async () => (
      { amount: 8000, expected: 8000 }),
    ownerSettlement: async () => {
      settleCalls++;
      return { amount: 8000 };
    }
  };
  await global.__ownerSettlement();
  check('confirm shows fresh 8,000.00',
    confirmCalls.length === 1 &&
      confirmCalls[0].includes('8,000.00'),
    JSON.stringify(confirmCalls));
  check('confirm warns uncounted variance does not carry',
    confirmCalls[0].includes('فرق الدرج مش هيتسجل ومش هيترحّل'),
    JSON.stringify(confirmCalls));
  eq('confirmed settlement executed once', settleCalls, 1);

  // رفض التأكيد: لا تنفيذ.
  settleCalls = 0;
  confirmAnswer = false;
  await global.__ownerSettlement();
  eq('declined confirm: no settlement', settleCalls, 0);
  confirmAnswer = true;

  // دوسة مكررة أثناء الجلب: تأكيد واحد وتنفيذ واحد.
  confirmCalls = [];
  settleCalls = 0;
  let releasePreview;
  global.api = {
    ownerSettlementPreview: () => new Promise((resolve) => {
      releasePreview = () =>
        resolve({ amount: 8000, expected: 8000 });
    }),
    ownerSettlement: async () => {
      settleCalls++;
      return { amount: 8000 };
    }
  };
  const first = global.__ownerSettlement();
  const second = global.__ownerSettlement();
  releasePreview();
  await Promise.all([first, second]);
  eq('double click: one confirm', confirmCalls.length, 1);
  eq('double click: one settlement', settleCalls, 1);

  // معاينة مشوهة: توقف بلا تأكيد ولا تنفيذ.
  confirmCalls = [];
  settleCalls = 0;
  global.api = {
    ownerSettlementPreview: async () => ({ amount: 'x' }),
    ownerSettlement: async () => { settleCalls++; }
  };
  await global.__ownerSettlement();
  eq('malformed preview: no confirm', confirmCalls.length, 0);
  eq('malformed preview: no settlement', settleCalls, 0);
}

(async () => {
  await serverTests();
  await uiTests();
  console.log('phase93 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
