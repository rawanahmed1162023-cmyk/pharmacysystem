'use strict';
// المرحلة 94 (2.19.26): درج الفترة الفعلي وفرق تقفيل داخلها.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0;
let failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name +
      (detail !== undefined ? ' :: ' + detail : ''));
  }
}
function eq(name, actual, expected) {
  check(name, Math.round(Number(actual) * 100) ===
    Math.round(Number(expected) * 100),
  'expected ' + expected + ' got ' + actual);
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase94-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 1 })
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.26-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {},
  quit: () => {},
  exit: () => {}
};
const electronStub = {
  app,
  ipcMain,
  BrowserWindow: function () {},
  dialog,
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: t => t },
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
  on: () => {},
  loadFile: () => {},
  isMinimized: () => false,
  focus: () => {},
  close: () => {}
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
  '\n;__exports.hashPassword = hashPassword;');
const call = (channel, ...args) => handlers[channel](null, ...args);

function seedUser(username, displayName, role) {
  const id = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES (?, ?, ?, ?)
  `).run(username, displayName,
    __exports.hashPassword('pass-94'), role).lastInsertRowid);
  return {
    id,
    username,
    display_name: displayName,
    role,
    permissions_override: null,
    startedAt: new Date().toISOString()
  };
}
const morning = seedUser('morning94', 'صباحي 94', 'morning');
const evening = seedUser('evening94', 'مسائي 94', 'evening');
const owner = seedUser('owner94', 'مالك 94', 'owner');
const asUser = user => __exports.setUser(user);

const base = new Date(Date.now() - 12 * 86400e3);
base.setHours(0, 0, 0, 0);
const at = (day, hour, minute = 0) =>
  new Date(base.getTime() + day * 86400e3 +
    hour * 3600e3 + minute * 60e3);
const sqlTime = d => d.toISOString().slice(0, 19).replace('T', ' ');
const insertCash = db.prepare(`
  INSERT INTO cashbox_transactions
    (direction, source, amount, created_by, created_at)
  VALUES (?, ?, ?, ?, ?)
`);
function cash(amount, user, when, direction = 'in', source = 'sale') {
  insertCash.run(direction, source, amount, user.id, sqlTime(when));
}
function close(user, counted, from, to) {
  asUser(user);
  return call('reports:closeShift', {
    counted,
    from: from.toISOString(),
    to: to.toISOString()
  });
}
function summary(user, from, to) {
  asUser(user);
  return call('reports:shiftSummary', {
    from: from.toISOString(),
    to: to.toISOString()
  });
}
function equation(name, s) {
  eq(name + ' equation closes in piasters',
    s.opening_counted + s.target_chain_net +
      s.other_executors_net + s.unattributed_chain_net +
      s.closing_variance_inside_period,
    s.expected_drawer_total);
}

// مثال أحمد حرفيًا: صباحي 5,000 عُدّ 4,900 ومسائي +3,000.
cash(5000, morning, at(0, 10));
const morningClose = close(morning, 4900, at(0, 9), at(0, 14));
eq('morning expected 5000', morningClose.expected, 5000);
eq('morning variance -100', morningClose.variance, -100);
cash(3000, evening, at(0, 15));

const wholeDay = summary(evening, at(0, 9), at(0, 22));
eq('whole day opening 0', wholeDay.opening_counted, 0);
eq('whole day evening chain 3000', wholeDay.target_chain_net, 3000);
eq('whole day morning other 5000', wholeDay.other_executors_net, 5000);
eq('whole day closing variance -100',
  wholeDay.closing_variance_inside_period, -100);
eq('whole day actual drawer 7900', wholeDay.expected_drawer_total, 7900);
equation('whole day', wholeDay);

const morningOnly = summary(morning, at(0, 9), at(0, 14));
eq('morning-only variance -100',
  morningOnly.closing_variance_inside_period, -100);
eq('morning-only actual drawer 4900',
  morningOnly.expected_drawer_total, 4900);
equation('morning-only', morningOnly);

const eveningOnly = summary(evening, at(0, 14), at(0, 22));
eq('evening opening counted 4900', eveningOnly.opening_counted, 4900);
eq('evening variance line zero',
  eveningOnly.closing_variance_inside_period, 0);
eq('evening actual drawer 7900', eveningOnly.expected_drawer_total, 7900);
equation('evening-only', eveningOnly);

const beforeClose = summary(morning, at(0, 9), at(0, 13));
eq('before closing variance zero',
  beforeClose.closing_variance_inside_period, 0);
eq('before closing drawer 5000', beforeClose.expected_drawer_total, 5000);
equation('before closing', beforeClose);

// زيادة بدل نقص: أول الفترة 7,900 وبيع 1,000 وعُدّ 9,000.
cash(1000, morning, at(1, 10));
const surplusClose = close(morning, 9000, at(1, 9), at(1, 14));
eq('surplus expected 8900', surplusClose.expected, 8900);
eq('surplus variance +100', surplusClose.variance, 100);
cash(500, evening, at(1, 15));
const surplusDay = summary(evening, at(1, 9), at(1, 22));
eq('surplus day variance +100',
  surplusDay.closing_variance_inside_period, 100);
eq('surplus day actual drawer 9500',
  surplusDay.expected_drawer_total, 9500);
equation('surplus day', surplusDay);

// تقفيلان متتاليان -100 ثم +100: الصافي صفر والسطر يختفي.
cash(1000, morning, at(2, 10));
close(morning, 10400, at(2, 9), at(2, 14));
cash(2000, evening, at(2, 15));
close(evening, 12500, at(2, 14), at(2, 22));
const twoClosings = summary(evening, at(2, 9), at(2, 22));
eq('two closings net variance zero',
  twoClosings.closing_variance_inside_period, 0);
eq('two closings actual drawer 12500',
  twoClosings.expected_drawer_total, 12500);
equation('two closings', twoClosings);

// تسوية مالك بعد تقفيل بفرق: الفرق لا يعود بعد قطع السلسلة.
cash(1000, morning, at(3, 10));
close(morning, 13400, at(3, 9), at(3, 14));
const settlementCutoff = Number(db.prepare(
  'SELECT COALESCE(MAX(id), 0) AS id FROM cashbox_transactions'
).get().id);
const settlementId = Number(db.prepare(`
  INSERT INTO owner_settlements
    (amount_cents, expected_cents, created_by, username,
     created_at, cashbox_cutoff_id)
  VALUES (?, ?, ?, ?, ?, ?)
`).run(1340000, 1340000, owner.id, owner.username,
  at(3, 14, 30).toISOString(), settlementCutoff).lastInsertRowid);
insertCash.run('out', 'owner_settlement', 13400, owner.id,
  sqlTime(at(3, 14, 30)));
db.prepare(
  'UPDATE cashbox_transactions SET reference_id = ? WHERE id = ?'
).run(settlementId, Number(db.prepare(
  'SELECT MAX(id) AS id FROM cashbox_transactions').get().id));
cash(700, evening, at(3, 15));
const afterSettlement = summary(evening, at(3, 9), at(3, 22));
eq('settlement after closing variance zero',
  afterSettlement.closing_variance_inside_period, 0);
eq('settlement after closing drawer 700',
  afterSettlement.expected_drawer_total, 700);
equation('settlement after closing', afterSettlement);

// تقفيل بفرق بعد التسوية: الفرق يظهر ولا يبتلعه القطع السابق.
cash(1000, morning, at(4, 10));
close(morning, 1600, at(4, 9), at(4, 14));
cash(500, evening, at(4, 15));
const closingAfterSettlement = summary(evening, at(4, 9), at(4, 22));
eq('closing after settlement variance -100',
  closingAfterSettlement.closing_variance_inside_period, -100);
eq('closing after settlement drawer 2100',
  closingAfterSettlement.expected_drawer_total, 2100);
equation('closing after settlement', closingAfterSettlement);

// تقفيل مسائي أولًا جمع فترة المال كلها من آخر تقفيل
// (قاعدة 2026-12-25)، فتقفيل صباحي منسي بعده لنفس
// الفلوس يُرفض تداخلًا ولا يُعد الفرق مرتين.
cash(5000, morning, at(5, 10));
cash(3000, evening, at(5, 15));
close(evening, 10000, at(5, 14), at(5, 22));
let forgottenAfterNight = null;
try {
  forgottenAfterNight = close(
    morning, 7000, at(5, 9), at(5, 14));
} catch (error) {
  forgottenAfterNight = {
    success: false, message: String(error.message || error) };
}
check('forgotten closing after night closing refused overlap',
  forgottenAfterNight && forgottenAfterNight.success === false,
  JSON.stringify(forgottenAfterNight));
const outOfOrder = summary(evening, at(5, 9), at(5, 22));
eq('out-of-order net variance -100 once',
  outOfOrder.closing_variance_inside_period, -100);
eq('out-of-order actual drawer 10000',
  outOfOrder.expected_drawer_total, 10000);
equation('out-of-order', outOfOrder);

// قرش واحد لا يضيع ولا يتضاعف.
cash(123.45, morning, at(6, 10));
close(morning, 10123.44, at(6, 9), at(6, 14));
cash(0.02, evening, at(6, 15));
const piaster = summary(evening, at(6, 9), at(6, 22));
eq('one piaster variance', piaster.closing_variance_inside_period, -0.01);
eq('one piaster actual drawer', piaster.expected_drawer_total, 10123.46);
equation('one piaster', piaster);

// الشاشة والمطبوعة من دالة البنود نفسها.
const entriesJs =
  sliceBetween(INDEX_HTML, 'function formatReportMoney',
    'function formatReportProfit') +
  sliceBetween(INDEX_HTML, 'function formatLocalDateTime',
    'function localDateString') +
  sliceBetween(INDEX_HTML, 'function roleName',
    'const APP_SECTION_IDS') +
  sliceBetween(INDEX_HTML, 'const SHIFT_CASHBOX_LABELS',
    'function fillShiftRows');
eval(entriesJs + ';globalThis.shiftSummaryEntries=shiftSummaryEntries;');
const entries = shiftSummaryEntries(wholeDay);
const entryMap = Object.fromEntries(entries);
check('screen/print variance line -100',
  entryMap['فرق تقفيل داخل الفترة'] === '-100.00 جنيه',
  JSON.stringify(entryMap));
check('screen/print drawer 7900 once',
  entryMap['الدرج'] === '7,900.00 جنيه' &&
  entries.filter(([label]) => label === 'الدرج').length === 1,
  JSON.stringify(entries));
const varianceIndex = entries.findIndex(
  ([label]) => label === 'فرق تقفيل داخل الفترة');
const drawerIndex = entries.findIndex(([label]) => label === 'الدرج');
check('variance line immediately before drawer',
  varianceIndex >= 0 && drawerIndex === varianceIndex + 1,
  JSON.stringify(entries.slice(varianceIndex - 1, drawerIndex + 1)));
const zeroEntries = Object.fromEntries(shiftSummaryEntries(eveningOnly));
check('zero variance hides line',
  !('فرق تقفيل داخل الفترة' in zeroEntries),
  JSON.stringify(zeroEntries));
const morningEntries = shiftSummaryEntries(morningOnly);
check('closing period shows variance exactly once',
  morningEntries.filter(([label]) =>
    label.includes('فرق تقفيل')).length === 1 &&
  Object.fromEntries(morningEntries)['الدرج'] === '4,900.00 جنيه',
  JSON.stringify(morningEntries));
const twoClosingEntries =
  Object.fromEntries(shiftSummaryEntries(twoClosings));
check('net-zero closings keep recorded variance with exact label',
  !('فرق تقفيل داخل الفترة' in twoClosingEntries) &&
  twoClosingEntries[
    'تقفيل سابق داخل الفترة — ' +
    'فرق التقفيل المسجل (معدود − المتوقع قبل التقفيل)'
  ] === '100.00 جنيه',
  JSON.stringify(twoClosingEntries));
check('print reuses same rows function',
  INDEX_HTML.includes("document.getElementById('printShiftRows')") &&
  INDEX_HTML.includes("document.getElementById('shiftSummaryRows')"));

console.log('phase94 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
