'use strict';
// جولة 2026-12-25 18:09: تحذير رواتب سطح المصروفات،
// باب ملحوظة الروشتة وحدها، تجميد كاتبي تدقيق الطباعة/
// المصالحة، debounce بحث الكاونتر + canon محفوظ، مهلة
// فحص الوليدة. معالجات حقيقية من index.js على قاعدة
// database.js الحقيقية + فحوص نصية للواجهة.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  } else console.log('ok - ' + name);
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase181-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 })
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.62-test',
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
const { buildXlsx, parseXlsx } = require(path.join(REPO, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const combined =
  sliceBetween(INDEX_JS, 'const BACKUP_CORE_TABLES',
    '// دوال مساعدة على مستوى الملف') +
  sliceBetween(INDEX_JS,
    'function inspectDatabaseFile(filePath, options)',
    'function validateRestoreCandidate') +
  'function financialSnapshot() {' +
  ' throw new Error("financial snapshot not in phase181"); }\n' +
  sliceBetween(
    INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
    .replace('path.join(__dirname,', 'path.join(REPO,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.setFrozen = (r) => { writesFrozenReason = r; };' +
  '\n;__exports.inspectBackupFile = inspectBackupFile;' +
  '\n;__exports.inspectTimeoutMs = INSPECT_CHILD_TIMEOUT_MS;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-181')).lastInsertRowid);
const ownerUser = {
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
};
function makeShiftUser(username, override) {
  const id = Number(db.prepare(`
    INSERT INTO users
      (username, display_name, password_hash, role,
       permissions_override)
    VALUES (?, ?, ?, 'morning', ?)`)
    .run(username, username,
      __exports.hashPassword('pass-181'),
      override ? JSON.stringify(override) : null)
    .lastInsertRowid);
  return {
    id, username, display_name: username, role: 'morning',
    permissions_override: override
      ? JSON.stringify(override) : null,
    startedAt: new Date().toISOString()
  };
}
const overrideOf = (id) => one(
  'SELECT permissions_override AS o FROM users WHERE id = ?',
  id).o;

(async () => {
// ===== 1) تحذير الرواتب يشمل سطح المصروفات =====
__exports.setUser(ownerUser);
const cashier1 = makeShiftUser('cashier181a');
const cashier2 = makeShiftUser('cashier181b');
// راتب مسجل كمصروف بعنوانه: هو ما تكشفه القائمة
db.prepare(`
  INSERT INTO expenses (title, amount, category, created_by)
  VALUES ('راتب كاشير181', 5000, 'رواتب', ?)`).run(ownerId);

expectThrow('grant expenses:view without ack refused',
  () => call('users:setPermissions', {
    id: cashier1.id, add: ['expenses:view'], remove: []
  }), 'تنبيه رواتب');
check('refused grant saved nothing',
  !overrideOf(cashier1.id) ||
  !overrideOf(cashier1.id).includes('expenses:view'),
  String(overrideOf(cashier1.id)));
const grantedView = call('users:setPermissions', {
  id: cashier1.id, add: ['expenses:view'], remove: [],
  salaryVisibilityAcknowledged: true
});
check('grant expenses:view with ack saved',
  grantedView.success === true &&
  overrideOf(cashier1.id).includes('expenses:view'),
  JSON.stringify(grantedView));
// expenses:add وحدها لا تكشف: منحها جديدًا بلا تحذير
const grantedAdd = call('users:setPermissions', {
  id: cashier2.id, add: ['expenses:add'], remove: []
});
check('grant expenses:add alone needs no ack',
  grantedAdd.success === true &&
  overrideOf(cashier2.id).includes('expenses:add'),
  JSON.stringify(grantedAdd));
expectThrow('grant expenses:manage without ack refused',
  () => call('users:setPermissions', {
    id: cashier2.id,
    add: ['expenses:add', 'expenses:manage'], remove: []
  }), 'تنبيه رواتب');
// صاحب العرض يرى عنوان الراتب فعلًا، وصاحب الإضافة وحده لا قائمة له
__exports.setUser({
  ...cashier1,
  permissions_override: overrideOf(cashier1.id)
});
const expensesSeen = call('expenses:getAll', {});
check('expenses:view sees salary expense title',
  expensesSeen.some((row) =>
    String(row.title).includes('راتب كاشير181')),
  JSON.stringify(expensesSeen.map((r) => r.title)));
__exports.setUser({
  ...cashier2,
  permissions_override: overrideOf(cashier2.id)
});
expectThrow('expenses:add alone cannot list expenses',
  () => call('expenses:getAll', {}));
__exports.setUser(ownerUser);
check('server+ui labels warn on expenses view/manage',
  INDEX_JS.includes(
    "'expenses:view': 'عرض المصروفات — تنبيه: منحها لغير المالك يكشف رواتب") &&
  INDEX_JS.includes(
    "'expenses:manage': 'عرض وتعديل وحذف المصروفات — تنبيه: منحها لغير المالك يكشف رواتب") &&
  INDEX_HTML.includes(
    "'expenses:view': 'عرض المصروفات — تنبيه: منحها لغير المالك يكشف رواتب") &&
  INDEX_HTML.includes(
    "'expenses:manage': 'عرض/تعديل/حذف المصروفات — تنبيه: منحها لغير المالك يكشف رواتب") &&
  INDEX_HTML.includes("'expenses:view', 'expenses:manage'\n  ].filter") &&
  !INDEX_JS.includes("'expenses:add': 'إضافة المصروفات — تنبيه"));

// ===== 2) ملحوظة الروشتة وحدها لها باب =====
const customerId = Number(db.prepare(`
  INSERT INTO customers (name, phone, notes, created_by)
  VALUES ('عميل مزمن181', '01018118118', 'كونكور 5 صباحًا', ?)`)
  .run(ownerId).lastInsertRowid);
// وردية سُحبت منها customers:view وبقيت الملحوظة وحدها
const noteOnly = makeShiftUser('note181', {
  add: [], remove: ['customers:view']
});
__exports.setUser(noteOnly);
const noteList = call('customers:getAll');
const noteRow = noteList.find((c) => c.id === customerId);
check('note-only lists customers with note visible',
  !!noteRow && noteRow.notes === 'كونكور 5 صباحًا',
  JSON.stringify(noteRow));
check('note-only phone/debts hidden server-side',
  noteRow.phone === null && noteRow.balance === null &&
  noteRow.total_deferred === null &&
  noteRow.details_hidden === true,
  JSON.stringify(noteRow));
const noteUpdate = call('customers:updatePrescriptionNote', {
  id: customerId, notes: 'كونكور 5 صباحًا + أسبرين مساءً'
});
check('note-only updates prescription note alone',
  noteUpdate.success === true &&
  one('SELECT notes FROM customers WHERE id = ?',
    customerId).notes.includes('أسبرين'),
  JSON.stringify(noteUpdate));
expectThrow('note-only cannot open statement',
  () => call('customers:getStatement', { customerId }));
// صاحب view لا يتأثر: هاتف ورصيد وكشف كما كانوا
const viewUser = makeShiftUser('view181');
__exports.setUser(viewUser);
const viewRow = call('customers:getAll')
  .find((c) => c.id === customerId);
check('customers:view unaffected (phone+balance visible)',
  viewRow.phone === '01018118118' &&
  typeof viewRow.balance === 'number',
  JSON.stringify(viewRow));
__exports.setUser(ownerUser);
check('ui card+load open for prescription-note alone',
  INDEX_HTML.includes(
    'data-perm-any="customers:view,customers:manage,' +
    'customers:prescription-note"') &&
  INDEX_HTML.includes(
    "hasPerm('customers:prescription-note')) {\n" +
    '    const loaded = await loadCustomers();'));
check('ui hides statement/totals/debt columns for note-only',
  INDEX_HTML.includes('function customerDetailsVisible()') &&
  INDEX_HTML.includes('if (detailsVisible) {\n' +
    '        const statementButton') &&
  INDEX_HTML.includes("line.classList.add('hidden')") &&
  INDEX_HTML.includes("['customerAddPanel', 'customers:view']") &&
  INDEX_HTML.includes("['customerPaymentPanel', 'customers:view']"));

// ===== 4) كاتبو تدقيق لا يتجاوزون التجميد =====
const backupsPath = path.join(tempDir, 'backups');
fs.mkdirSync(backupsPath, { recursive: true });
const reconciliationPath = path.join(
  backupsPath, 'restore-reconciliation.json');
fs.writeFileSync(reconciliationPath, JSON.stringify({
  restoreId: 'restore-181',
  current: { financial: {} },
  candidate: { financial: {} }
}));
const auditCount = () => one(
  'SELECT COUNT(*) AS c FROM audit_log').c;
const auditBeforeFreeze = auditCount();
__exports.setFrozen('التصدير الشامل');
expectThrow('dismiss reconciliation refused while frozen',
  () => call('backup:dismissRestoreReconciliation'),
  'جارٍ التصدير الشامل');
check('reconciliation file survives frozen dismiss',
  fs.existsSync(reconciliationPath));
expectThrow('reports:logPrint refused while frozen',
  () => call('reports:logPrint', { kind: 'profit' }),
  'جارٍ التصدير الشامل');
expectThrow('audit:logPrint refused while frozen',
  () => call('audit:logPrint', { count: 3 }),
  'جارٍ التصدير الشامل');
check('no audit rows written while frozen',
  auditCount() === auditBeforeFreeze,
  auditCount() + ' vs ' + auditBeforeFreeze);
__exports.setFrozen(null);
check('dismiss accepted after unfreeze, file deleted',
  call('backup:dismissRestoreReconciliation').success === true &&
  !fs.existsSync(reconciliationPath));
check('logPrint accepted after unfreeze',
  call('reports:logPrint', { kind: 'profit' }).success === true &&
  call('audit:logPrint', { count: 3 }).success === true &&
  auditCount() === auditBeforeFreeze + 3,
  String(auditCount()));

// ===== 5) debounce الكاونتر + canon محفوظ =====
check('counter search debounced 150ms, exact/flush immediate',
  INDEX_HTML.includes('function renderCounterSearch()') &&
  INDEX_HTML.includes('function flushCounterSearch()') &&
  INDEX_HTML.includes(
    'salesSearchTimer = setTimeout(() => {') &&
  INDEX_HTML.includes('renderCounterSearch();\n    }, 150);') &&
  INDEX_HTML.includes('!event.isTrusted || !rawQuery ||') &&
  INDEX_HTML.includes(
    'exactBarcodeMatches(medicines, rawQuery).length === 1'));
check('canon cached per medicine and per query',
  INDEX_HTML.includes('canonSearchKey: canonSearchText(searchKey)') &&
  INDEX_HTML.includes('canonQuery: canonSearchText(') &&
  INDEX_HTML.includes('medicineSearchCanonMatch('));
// مكافأة المطابقة بعد التخزين على أمثلة تركيز حقيقية
eval(sliceBetween(INDEX_HTML, 'function normalizeArabic',
    '// تحويل الأرقام العربية') +
  ';globalThis.__s181 = {medicineMatchesQuery,' +
  ' medicineWordRescueMatches, exactBarcodeMatches};');
const S = globalThis.__s181;
const sample = [
  { id: 1, name: 'Panadol 5mg', arabic_name: '', barcode: '111' },
  { id: 2, name: 'Panadol 15mg', arabic_name: '', barcode: '222' },
  { id: 3, name: 'Concor 5', arabic_name: 'كونكور 5', barcode: '333' },
  { id: 4, name: 'Drug 500 mcg', arabic_name: '', barcode: '444' }
];
const idsFor = (q) => sample
  .filter((m) => S.medicineMatchesQuery(m, q))
  .map((m) => m.id).join(',');
check('cached canon keeps concentration boundaries',
  idsFor('5') === '1,3' && idsFor('500') === '4' &&
  idsFor('كونكور') === '3' && idsFor('panadol 5mg') === '1',
  [idsFor('5'), idsFor('500'), idsFor('كونكور')].join('|'));
check('word rescue still works on cached canon',
  S.medicineWordRescueMatches(sample, 'mg 5')
    .map((m) => m.id).join(',') === '1');

// ===== 6) مهلة فحص الوليدة =====
check('inspect timeout generous (10min) constant',
  __exports.inspectTimeoutMs === 10 * 60 * 1000,
  String(__exports.inspectTimeoutMs));
const smallDbPath = path.join(tempDir, 'small181.db');
const smallDb = new Database(smallDbPath);
smallDb.exec('CREATE TABLE users (id INTEGER PRIMARY KEY,' +
  ' username TEXT, password_hash TEXT, role TEXT,' +
  ' is_active INT, created_at TEXT)');
smallDb.prepare("INSERT INTO users VALUES" +
  " (1,'owner','x','owner',1,'2026-01-01 00:00:00')").run();
smallDb.close();
const info = await __exports.inspectBackupFile(smallDbPath);
check('normal child inspect still succeeds',
  info.integrity === 'ok' && info.viaChildProcess === true,
  JSON.stringify(info));
let timeoutError = null;
try {
  await __exports.inspectBackupFile(smallDbPath, 1);
} catch (error) { timeoutError = error; }
check('injected 1ms timeout kills child, Arabic error, no hang',
  !!timeoutError &&
  timeoutError.integrityChildTimeout === true &&
  String(timeoutError.message).includes('فحص سلامة النسخة'),
  timeoutError && timeoutError.message);

console.log('phase181 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
