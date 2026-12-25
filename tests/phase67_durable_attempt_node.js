// آخر حتة في الجزء الخامس: منع تكرار دائم خزينة/مصروف
'use strict';
// دفعة 2026-12-14 الخادمية: تسوية/تقفيل، مرتجع شراء بوسيلة
// رد، صلاحيات طازجة، تصدير وتسميات، idempotency وذرية
// تدقيق، تقارير وحدود مدخلات، تصدير مجزأ.
// المعالجات الحقيقية من index.js على قاعدة database.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function near(name, actual, expected) {
  check(name, Math.abs(Number(actual) - expected) < 0.005,
    'actual=' + actual + ' expected=' + expected);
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase67-'));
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
  getVersion: () => 'test',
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
const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export({
  type: 'spki', format: 'pem'
});
// Database وثوابت النسخ انتقلت لرأس index.js قبل whenReady
// بين علامتي التهيئة؛ تُستخرج وتُسبق للشريحة الرئيسية.
const backupHeader = sliceBetween(INDEX_JS,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,')
  .replace(
    /const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;'
  );
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;' +
  '\n;__exports.getMachineCodes = getMachineCodes;' +
  '\n;__exports.verifyPassword = verifyPassword;' +
  '\n;__exports.shiftControlSettings = shiftControlSettings;' +
  '\n;__exports.BACKUP_CORE_TABLES = BACKUP_CORE_TABLES;' +
  '\n;__exports.EXPORT_TABLES = EXPORT_TABLES;' +
  '\n;__exports.RESTORE_REQUIRED_TABLES = RESTORE_REQUIRED_TABLES;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const count = (table) =>
  one('SELECT COUNT(*) AS c FROM ' + table).c;
const cashboxSum = (direction, source) => Number(one(
  'SELECT COALESCE(SUM(amount),0) AS s FROM cashbox_transactions ' +
  'WHERE direction = ? AND source = ?', direction, source).s);



const periodStart = new Date(Date.now() - 60000).toISOString();
function seedUser(username, displayName, role) {
  const id = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES (?, ?, ?, ?)`).run(
      username, displayName, __exports.hashPassword(username + '-pass'), role
    ).lastInsertRowid);
  return { id, username, display_name: displayName, role,
    permissions_override: null, startedAt: periodStart };
}
const owner = seedUser('owner67', 'المالك', 'owner');
const cashier = seedUser('cashier67', 'الكاشير', 'morning');
const asOwner = () => __exports.setUser({ ...owner });
const asCashier = () => __exports.setUser({ ...cashier });
const audit = (action, entityId) => entityId === undefined
  ? db.prepare('SELECT * FROM audit_log WHERE action=? ORDER BY id DESC').all(action)
  : db.prepare('SELECT * FROM audit_log WHERE action=? AND entity_id=? ORDER BY id DESC').all(action, entityId);

asOwner();

// migration table exists with permanent primary key
const attemptTable = one(
  "SELECT sql FROM sqlite_master WHERE type='table' " +
  "AND name='completed_attempt_requests'");
check('durable attempt table migrated',
  !!attemptTable && attemptTable.sql.includes('attempt_key TEXT PRIMARY KEY'),
  attemptTable && attemptTable.sql);
check('backup core includes attempt table, restore does not require it',
  __exports.BACKUP_CORE_TABLES.includes('completed_attempt_requests') &&
  !__exports.RESTORE_REQUIRED_TABLES.includes('completed_attempt_requests'));

// عهدة افتتاحية 1,000 قبل مصروفات كاش (حارس الدرج).
call('treasury:addManual', {
  direction: 'in', amount: 1000, notes: 'عهدة افتتاحية 67'
});

// expense: same key + same payload returns first id, one row/cash/audit
const expensePayload = {
  title: 'كهرباء 67', amount: 125.50, category: 'مرافق',
  notes: 'محاولة واحدة', attempt_key: 'expense-add-test-67-a'
};
const expense1 = call('expenses:add', { ...expensePayload });
const expense2 = call('expenses:add', { ...expensePayload });
check('expense retry returns same id',
  expense1.id === expense2.id, JSON.stringify([expense1, expense2]));
check('expense retry creates one expense row',
  one('SELECT COUNT(*) AS c FROM expenses WHERE title=?',
    'كهرباء 67').c === 1);
near('expense retry one cashbox out', cashboxSum('out', 'expense'), 125.50);
check('expense retry one audit row',
  audit('expense_add', expense1.id).length === 1);
check('expense attempt stored durably',
  one('SELECT COUNT(*) AS c FROM completed_attempt_requests ' +
    'WHERE attempt_key=?', expensePayload.attempt_key).c === 1);

// same key, different payload refused, nothing extra
expectThrow('expense same key different payload refused',
  () => call('expenses:add', { ...expensePayload, amount: 126 }),
  'مستخدم لطلب مختلف');
check('refused expense reuse adds no row',
  one('SELECT COUNT(*) AS c FROM expenses WHERE title=?',
    'كهرباء 67').c === 1);

// failed validation does not burn key; corrected same key succeeds once
expectThrow('invalid expense refused before storing key',
  () => call('expenses:add', {
    title: '', amount: 10, category: 'تشغيل', notes: '',
    attempt_key: 'expense-add-test-67-b'
  }), 'بيانات المصروف غير صحيحة');
const corrected = call('expenses:add', {
  title: 'مياه 67', amount: 10, category: 'مرافق', notes: '',
  attempt_key: 'expense-add-test-67-b'
});
const correctedRetry = call('expenses:add', {
  title: 'مياه 67', amount: 10, category: 'مرافق', notes: '',
  attempt_key: 'expense-add-test-67-b'
});
check('corrected expense key succeeds then dedupes',
  corrected.id === correctedRetry.id &&
  one('SELECT COUNT(*) AS c FROM expenses WHERE title=?',
    'مياه 67').c === 1);

// no key keeps legacy behavior: identical expenses are two rows
const legacy1 = call('expenses:add', {
  title: 'أكياس 67', amount: 20, category: 'تشغيل', notes: ''
});
const legacy2 = call('expenses:add', {
  title: 'أكياس 67', amount: 20, category: 'تشغيل', notes: ''
});
check('expense without key remains legacy two rows',
  legacy1.id !== legacy2.id &&
  one('SELECT COUNT(*) AS c FROM expenses WHERE title=?',
    'أكياس 67').c === 2);

// treasury manual: same key + same payload one movement/audit
const treasuryPayload = {
  direction: 'out', amount: 300, notes: 'توصيل 67',
  attempt_key: 'treasury-manual-test-67-a'
};
const treasury1 = call('treasury:addManual', { ...treasuryPayload });
const treasury2 = call('treasury:addManual', { ...treasuryPayload });
check('treasury retry returns same id',
  treasury1.id === treasury2.id, JSON.stringify([treasury1, treasury2]));
check('treasury retry creates one manual row',
  one("SELECT COUNT(*) AS c FROM cashbox_transactions " +
    "WHERE source='manual' AND notes=?", 'توصيل 67').c === 1);
near('treasury retry one manual out',
  cashboxSum('out', 'manual'), 300);
check('treasury retry one audit row',
  audit('treasury_manual', treasury1.id).length === 1);

expectThrow('treasury same key different payload refused',
  () => call('treasury:addManual', { ...treasuryPayload, amount: 301 }),
  'مستخدم لطلب مختلف');
check('refused treasury reuse adds no row',
  one("SELECT COUNT(*) AS c FROM cashbox_transactions " +
    "WHERE source='manual' AND notes=?", 'توصيل 67').c === 1);

// cross-scope reuse of a key is a different fingerprint and refused
expectThrow('expense key cannot be reused for treasury',
  () => call('treasury:addManual', {
    direction: 'in', amount: 125.50, notes: 'كهرباء 67',
    attempt_key: expensePayload.attempt_key
  }), 'مستخدم لطلب مختلف');

// failed treasury validation does not burn key
expectThrow('invalid treasury refused before storing key',
  () => call('treasury:addManual', {
    direction: 'sideways', amount: 10, notes: 'غلط',
    attempt_key: 'treasury-manual-test-67-b'
  }), 'بيانات حركة الخزينة غير صحيحة');
const treasuryCorrected = call('treasury:addManual', {
  direction: 'in', amount: 10, notes: 'قبض 67',
  attempt_key: 'treasury-manual-test-67-b'
});
const treasuryCorrectedRetry = call('treasury:addManual', {
  direction: 'in', amount: 10, notes: 'قبض 67',
  attempt_key: 'treasury-manual-test-67-b'
});
check('corrected treasury key succeeds then dedupes',
  treasuryCorrected.id === treasuryCorrectedRetry.id &&
  one("SELECT COUNT(*) AS c FROM cashbox_transactions " +
    "WHERE source='manual' AND notes=?", 'قبض 67').c === 1);

// no key legacy treasury duplicates remain possible intentionally
const legacyT1 = call('treasury:addManual', {
  direction: 'in', amount: 5, notes: 'يدوي بلا مفتاح 67'
});
const legacyT2 = call('treasury:addManual', {
  direction: 'in', amount: 5, notes: 'يدوي بلا مفتاح 67'
});
check('treasury without key remains legacy two rows',
  legacyT1.id !== legacyT2.id &&
  one("SELECT COUNT(*) AS c FROM cashbox_transactions " +
    "WHERE source='manual' AND notes=?",
    'يدوي بلا مفتاح 67').c === 2);

// overlong key rejected instead of truncated into a collision
expectThrow('overlong durable key refused',
  () => call('expenses:add', {
    title: 'مفتاح طويل', amount: 1, category: 'تشغيل', notes: '',
    attempt_key: 'x'.repeat(129)
  }), 'مفتاح محاولة العملية غير صحيح');
check('overlong key adds no expense',
  one('SELECT COUNT(*) AS c FROM expenses WHERE title=?',
    'مفتاح طويل').c === 0);

// stored result is in DB, not the in-memory map: row survives
// independently and carries scope/actor/result for restart lookup
const stored = one(
  'SELECT scope, actor_id, result_json FROM completed_attempt_requests ' +
  'WHERE attempt_key=?', treasuryPayload.attempt_key);
check('stored attempt carries scope actor and first result',
  stored.scope === 'treasury-manual' &&
  stored.actor_id === owner.id &&
  JSON.parse(stored.result_json).id === treasury1.id,
  JSON.stringify(stored));

console.log(`phase67 node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
