'use strict';
// المرحلة 48 (2.14.8): طباعة ملخص الوردية بالمعدود والفرق
// والمتوقع المسجلين، بلا ضياع عند إعادة التحميل قبل الطباعة.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase48-'));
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
  getPath: () => tempDir, setPath: () => {},
  getVersion: () => '2.14.8-test', isPackaged: true,
  on: () => {}, whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, ipcMain, BrowserWindow: function () {}, dialog,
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
const combined = sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;');
const call = (channel, ...args) => handlers[channel](null, ...args);

const shiftId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('shift48', 'وردية 48', ?, 'morning')`)
  .run(__exports.hashPassword('pass-48')).lastInsertRowid);
__exports.setUser({
  id: shiftId, username: 'shift48', display_name: 'وردية 48',
  role: 'morning', permissions_override: null,
  startedAt: new Date().toISOString()
});
const from = new Date(Date.now() - 2 * 86400e3);
from.setHours(9, 0, 0, 0);
const to = new Date(from.getTime() + 7 * 3600e3);
const sqlTime = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
db.prepare(`
  INSERT INTO cashbox_transactions
    (direction, source, amount, created_by, created_at)
  VALUES ('in', 'sale', 100, ?, ?)`)
  .run(shiftId, sqlTime(new Date(from.getTime() + 3600e3)));

const before = call('reports:shiftSummary', {
  from: from.toISOString(), to: to.toISOString()
});
check('no closing before counted close', before.closing === null);
const closing = call('reports:closeShift', {
  counted: 90, from: from.toISOString(), to: to.toISOString()
});
check('closing expected 100', closing.expected === 100,
  JSON.stringify(closing));
check('closing counted 90 variance -10',
  closing.counted === 90 && closing.variance === -10);

// إعادة التحميل كما تفعل الطباعة: المعدود والفرق من السجل.
const reloaded = call('reports:shiftSummary', {
  from: from.toISOString(), to: to.toISOString()
});
check('reloaded summary carries recorded closing',
  Boolean(reloaded.closing));
check('recorded expected/counted/variance exact',
  reloaded.closing.expected === 100 &&
  reloaded.closing.counted === 90 &&
  reloaded.closing.variance === -10,
  JSON.stringify(reloaded.closing));

// فترة أخرى لا يلتصق بها تقفيل هذه الفترة.
const otherFrom = new Date(from.getTime() - 86400e3);
const otherTo = new Date(to.getTime() - 86400e3);
const other = call('reports:shiftSummary', {
  from: otherFrom.toISOString(), to: otherTo.toISOString()
});
check('other period has no closing attached', other.closing === null);

// سطور الشاشة/المطبوعة نفسها تحمل الأرقام الثلاثة.
const entriesJs =
  sliceBetween(INDEX_HTML, 'function formatReportMoney',
    'function clearProfitReportNumbers') +
  sliceBetween(INDEX_HTML, 'function formatLocalDateTime',
    'function localDateString') +
  sliceBetween(INDEX_HTML, 'function roleName',
    'const APP_SECTION_IDS') +
  sliceBetween(INDEX_HTML, 'const SHIFT_CASHBOX_LABELS',
    'function fillShiftRows');
eval(entriesJs +
  ';globalThis.shiftSummaryEntries = shiftSummaryEntries;');
const entries = Object.fromEntries(shiftSummaryEntries(reloaded));
check('print entries actual drawer after recorded closing',
  entries['الدرج'] === '90.00 جنيه' &&
  entries['فرق تقفيل داخل الفترة'] === '-10.00 جنيه',
  JSON.stringify(entries));
check('print entries counted',
  entries['المبلغ المعدود فعليًا'] === '90.00 جنيه');
check('print entries variance once, no duplicate recorded line',
  entries['فرق تقفيل داخل الفترة'] === '-10.00 جنيه' &&
  !('فرق التقفيل (معدود − الدرج)' in entries) &&
  !('فرق التقفيل المسجل (معدود − المتوقع قبل التقفيل)' in entries));
// الدرج فعلي عند نهاية فترة الملخص المعروضة: بعد تقفيل
// متوقعه 100 ومعدوده 90 يظهر 90 وفرق داخل الفترة ‎-10،
// لا قيمة تقفيل سابق داخل فترة أوسع — انظر phase78/94.
check('drawer from displayed period not recorded closing',
  !INDEX_HTML.includes('summary.closing.expected') &&
  entries['الدرج'] ===
    reloaded.expected_drawer_total.toFixed(2) + ' جنيه');
check('print no longer relies on session closing',
  !sliceBetween(INDEX_HTML, 'async function printShiftSummary',
    '// ---------------------------------------------------------------------------\n// ملصقات الأسعار')
    .includes('lastShiftClosing'));

console.log('phase48 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
