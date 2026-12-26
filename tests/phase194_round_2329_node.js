'use strict';
// جولة 2026-12-25 23:29: customers:manage تفتح الإضافة
// والدفعة كما تعد تسميتها، تسمية requests:manage صادقة،
// قائمة النسخ تفرّق التالفة عن نقاط الرجوع، أسهم لا تقلب
// قوائم مالية ثابتة، تأكيدات تسمي الطرف والمبلغ، تركيز
// لوحة الصلاحيات، وحارس نقر مزدوج على «تم» الملاحظة.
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase194-'));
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
const Database = require('better-sqlite3');
const { spawn } = require('child_process');
const preSlice = sliceBetween(
  INDEX_JS, 'const BACKUP_CORE_TABLES', 'app.whenReady()');
const combined = (preSlice + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .replaceAll('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;' +
  '\n;__exports.inspectBackupFile = inspectBackupFile;' +
  '\n;__exports.createRestoreSnapshot = createRestoreSnapshot;' +
  '\n;__exports.financialSnapshot = financialSnapshot;' +
  '\n;__exports.supplierInvoiceStates = supplierInvoiceStates;' +
  '\n;__exports.createVerifiedBackup = createVerifiedBackup;' +
  '\n;__exports.shiftChainContext = shiftChainContext;' +
  '\n;__exports.closingPeriodWindow = closingPeriodWindow;' +
  '\n;__exports.shiftMethodTotals = shiftMethodTotals;' +
  '\n;__exports.periodExecutorsBreakdown = periodExecutorsBreakdown;' +
  '\n;__exports.openedCountCap = openedCountCap;' +
  '\n;__exports.applyOpenedStockCount = applyOpenedStockCount;' +
  '\n;__exports.cashboxAbsorbedByClosing = cashboxAbsorbedByClosing;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-194')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});



(async () => {
// 1) كاشير مُنح customers:manage وسُحبت منه customers:view:
// يقدر يضيف عميلًا ويسجل تحصيله (تسمية الصلاحية تعد بذلك).
const mgrId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role,
    permissions_override)
  VALUES ('mgr194', 'موثوق', ?, 'morning', ?)`)
  .run(__exports.hashPassword('mgr-pass-194'),
    JSON.stringify({ add: ['customers:manage'],
      remove: ['customers:view'] })).lastInsertRowid);
__exports.setUser({
  id: mgrId, username: 'mgr194', display_name: 'موثوق',
  role: 'morning',
  permissions_override: JSON.stringify({
    add: ['customers:manage'], remove: ['customers:view'] }),
  startedAt: new Date().toISOString()
});
const added = await call('customers:add', {
  name: 'عميل آجل 194', phone: '01012345678',
  attempt_key: 'p194-cust-add'
});
check('manage-only can add customer',
  added && (added.success === true || added.id > 0 ||
    added.customerId > 0), JSON.stringify(added));
const custId = added.id || added.customerId ||
  one("SELECT id FROM customers WHERE name='عميل آجل 194'").id;
db.prepare(`INSERT INTO opening_balances
  (kind, party_id, amount_cents, created_by)
  VALUES ('customer', ?, 100000, ?)`).run(custId, ownerId);
const paid = await call('customers:recordPayment', {
  customerId: custId, amount: 250, payment_method: 'cash',
  attempt_key: 'p194-cust-pay'
});
check('manage-only can record payment',
  paid && paid.success === true, JSON.stringify(paid));
// من بلا أيٍّ منهما مرفوض
const noneId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role,
    permissions_override)
  VALUES ('none194', 'بلا', ?, 'morning', ?)`)
  .run(__exports.hashPassword('none-pass-194'),
    JSON.stringify({ add: [], remove: ['customers:view'] }))
  .lastInsertRowid);
__exports.setUser({
  id: noneId, username: 'none194', display_name: 'بلا',
  role: 'morning',
  permissions_override: JSON.stringify({
    add: [], remove: ['customers:view'] }),
  startedAt: new Date().toISOString()
});
let rejected = false;
try {
  await call('customers:add', {
    name: 'مرفوض 194', attempt_key: 'p194-cust-no' });
} catch (_) { rejected = true; }
check('no customer permission still rejected', rejected);

// 2) قائمة النسخ: تصنيف التالفة/لقطة الترقية/قبل المالك
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
const bdir = path.join(tempDir, 'backups');
fs.mkdirSync(bdir, { recursive: true });
for (const name of ['pharmacy-auto-20261225-120000.db',
    'pre-restore-20261225-120000.db',
    'corrupt-20261225-120000.db',
    'pre-upgrade-2.19.61-to-2.19.62-20261225.db',
    'pharmacy-pre-owner-20261225-120000.db']) {
  fs.writeFileSync(path.join(bdir, name), 'x');
}
let listed = [];
try { listed = await call('backup:listAuto'); } catch (e) {
  check('backup list runs', false, e.message);
}
const kindOf = (frag) => {
  const row = (listed || []).find(f => f.name.includes(frag));
  return row && row.kind;
};
check('auto kind', kindOf('pharmacy-auto-') === 'auto',
  JSON.stringify(listed));
check('pre-restore kind',
  kindOf('pre-restore-') === 'pre-restore');
check('corrupt kind not other', kindOf('corrupt-') === 'corrupt');
check('pre-upgrade kind',
  kindOf('pre-upgrade-') === 'pre-upgrade');
check('pre-owner kind', kindOf('pre-owner-') === 'pre-owner');

// 3) نصيًا: أسهم القوائم الخمس، التسميات، التأكيدات،
// التركيز، حارس النقر المزدوج، عدّاد النسخ، الدليل.
for (const id of ['backdatedMoneyLocation', 'expenseCategory',
    'editExpenseCategory', 'newUserRole', 'editUserRole']) {
  check('kb arrows move: ' + id, INDEX_HTML.includes(
    'id="' + id + '" data-kb-arrows="move"'));
}
check('requests label honest server+ui',
  INDEX_JS.includes('عرض قائمة طلبات العملاء بهواتفها وحذفها نهائيًا') &&
  INDEX_HTML.includes('عرض قائمة طلبات العملاء بهواتفها وحذفها نهائيًا') &&
  INDEX_JS.includes('الهواتف ظاهرة لصلاحية العرض أصلًا أيضًا'));
check('customer panels accept manage',
  INDEX_HTML.includes(
    "['customerAddPanel', ['customers:view', 'customers:manage']]"));
check('opening balance reversal confirm names party+amount',
  INDEX_HTML.includes('عكس متبقي الرصيد الافتتاحي على «') &&
  INDEX_HTML.includes('row.effective_cents / 100'));
check('opening stock reversal confirm names value',
  INDEX_HTML.includes('عكس قيد المخزون الافتتاحي #'));
check('damage/dispose/unrecall confirms name batch+qty',
  INDEX_HTML.includes('إثبات تلف تشغيلة «') &&
  INDEX_HTML.includes('إعدام تشغيلة «') &&
  INDEX_HTML.includes('فك حجر تشغيلة «'));
check('permissions panel focus not first checkbox',
  INDEX_HTML.includes('permissionsPanel.focus()') &&
  !INDEX_HTML.includes('if (firstBox) firstBox.focus()'));
check('shift note done double-click guard',
  INDEX_HTML.includes('if (doneButton.disabled) return;'));
check('backup summary separates corrupt',
  INDEX_HTML.includes('مش نقطة رجوع') &&
  INDEX_HTML.includes('قاعدة تالفة محفوظة للدعم') &&
  INDEX_HTML.includes("file.kind !== 'pre-owner'") &&
  INDEX_HTML.includes('file.hasActiveOwner'));
check('done button re-enabled on failure',
  INDEX_HTML.includes('doneButton.disabled = false;'));
const guide = fs.readFileSync(path.join(REPO, 'USER_GUIDE.md'),
  'utf8');
check('guide print buttons current',
  guide.includes('أيوه، خرجت ورقة — ما تفتحش طباعة ثانية') &&
  !guide.includes('«موافق» يعني خرجت'));

console.log(checks + ' checks, ' + failures + ' failures');
process.exit(failures ? 1 : 0);
})();
