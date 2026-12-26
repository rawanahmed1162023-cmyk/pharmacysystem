'use strict';
// جولة 2026-12-25 18:39: مطبوع/تفاصيل الافتتاحي يجمعان
// بنودهما، تسمية medicines:view، حراس badInput والفاصلة.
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
function expectThrow(name, fn, part) {
  try { fn(); } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase183-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let dialogSavePath = null;
let dialogOpenPath = null;
let messageBoxResponse = 0;
let lastMessageBox = null;
const dialog = {
  showSaveDialog: async () => (dialogSavePath
    ? { canceled: false, filePath: dialogSavePath }
    : { canceled: true }),
  showOpenDialog: async () => (dialogOpenPath
    ? { canceled: false, filePaths: [dialogOpenPath] }
    : { canceled: true, filePaths: [] }),
  showMessageBox: async (win, options) => {
    lastMessageBox = options;
    return { response: messageBoxResponse };
  }
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.14.11-test',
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
const { buildXlsx, parseXlsx, parseXlsxRows } = require(path.join(REPO, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const combined = sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replaceAll('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-183')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});



// جولة 2026-12-25 18:59
// مستخدم كاشير بصلاحيات مضبوطة بالتجاوز
function makeUser(name, add, remove) {
  const id = Number(db.prepare(
    "INSERT INTO users (username, display_name, password_hash, role, permissions_override) VALUES (?, ?, ?, 'morning', ?)")
    .run(name, name, __exports.hashPassword('pass-185-xx'),
      JSON.stringify({ add, remove })).lastInsertRowid);
  return { id, username: name, display_name: name, role: 'morning',
    permissions_override: JSON.stringify({ add, remove }),
    startedAt: new Date().toISOString() };
}
// فاتورة شراء أنشأها الكاشير اليوم وأخرى للمالك
const cashier = makeUser('cashier185', ['purchases:create'],
  ['purchases:view', 'purchases:return']);
const insP = db.prepare(
  'INSERT INTO purchases (supplier_id, total, paid_now, payment_method, created_by) VALUES (NULL, 100, 100, ?, ?)');
const ownPurchase = Number(insP.run('cash', cashier.id).lastInsertRowid);
const ownerPurchase = Number(insP.run('cash', ownerId).lastInsertRowid);
__exports.setUser(cashier);
let r = call('print:logReprint', { kind: 'purchase', id: ownPurchase });
check('creator prints own purchase without view', r.success === true);
expectThrow('creator cannot print owner purchase',
  () => call('print:logReprint', { kind: 'purchase', id: ownerPurchase }),
  'فواتير الشراء التي أنشأتها');
// audit:view ممنوحة تفتح طباعة السجل، وبدونها تُرفض
const auditor = makeUser('auditor185', ['audit:view'], []);
__exports.setUser(auditor);
r = call('audit:logPrint', { criteria: 'x', count: 3 });
check('audit:view grant opens audit print', r.success === true);
__exports.setUser(cashier);
expectThrow('no audit:view no audit print',
  () => call('audit:logPrint', { criteria: '', count: 0 }));
// قائمة النسخ لا تنهار لمجلد .db
__exports.setUser({ id: ownerId, username: 'owner',
  display_name: 'المالك', role: 'owner',
  permissions_override: null, startedAt: new Date().toISOString() });
const bdir = path.join(tempDir, 'backups');
fs.mkdirSync(path.join(bdir, 'old.db'), { recursive: true });
fs.writeFileSync(path.join(bdir, 'pharmacy-auto-x.db'), 'x');
let list = null;
const listPromise = Promise.resolve(call('backup:listAuto'))
  .then((v) => { list = v; })
  .catch((e) => { console.log('listAuto error', e); list = null; });
// نصوص/حراس الواجهة والخادم
check('received cash cleared with payment form',
  /clearCustomerPaymentForm[\s\S]{0,900}customerPaymentReceived/.test(INDEX_HTML));
check('opening mode paid bypass', INDEX_HTML.includes(
  "if (isOpeningStockMode()) {\n    document.getElementById('purchasePaidNow').value = '0';"));
check('opening mode cleared for non-owner + session',
  (INDEX_HTML.match(/openingBox/g) || []).length >= 4);
check('export warns selling pauses',
  INDEX_HTML.includes('البيع هيقف أثناء التصدير'));
check('restore reserves snapshot+replacement+current',
  INDEX_JS.includes('sourceSize * 2 + currentSize'));
check('space warning data-dir only',
  INDEX_JS.includes('isDataDir'));
check('emergency dialog default close',
  /buttons: \['استعادة نسخة احتياطية', 'إغلاق'\],[\s\S]{0,200}defaultId: 1/.test(INDEX_JS));

// رحلة كاملة: جلب تفاصيل فاتورته للطباعة، ورفض غيره وأمس
__exports.setUser(cashier);
let det = call('purchases:getDetails', ownPurchase);
check('creator fetches own purchase details', det && det.purchase && det.purchase.id === ownPurchase);
expectThrow('creator cannot fetch owner purchase details',
  () => call('purchases:getDetails', ownerPurchase), 'أنشأتها أنت اليوم');
const yesterday = Number(db.prepare(
  "INSERT INTO purchases (supplier_id, total, paid_now, payment_method, created_by, created_at) VALUES (NULL, 50, 50, 'cash', ?, datetime('now','-1 day'))")
  .run(cashier.id).lastInsertRowid);
expectThrow('creator cannot fetch yesterday purchase',
  () => call('purchases:getDetails', yesterday), 'أنشأتها أنت اليوم');
check('audit print button by audit:view',
  INDEX_HTML.includes("printBtn.classList.toggle(\n      'hidden', !hasPerm('audit:view'))") &&
  !INDEX_HTML.includes('طباعة المفلتر (للمالك)'));

listPromise.then(() => {
  check('backup list skips .db directory',
    Array.isArray(list) && list.every(x => x.name !== 'old.db'),
    JSON.stringify(list && list.map(x => x.name)));
  console.log(checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
});
