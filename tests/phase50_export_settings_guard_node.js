'use strict';
// المرحلة 50 (2.14.11): حارس قائمة تصدير الإعدادات — كل مفتاح
// إعدادات معروف في الكود مصنف صراحة «يُصدَّر/لا يُصدَّر»،
// ومفتاح الترخيص وأكواد الاستعادة وأقفال الدخول لا تخرج في
// التصدير الشامل فعليًا على قاعدة database.js الحقيقية.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const DATABASE_JS =
  fs.readFileSync(path.join(REPO, 'database.js'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}

// ---------- التصنيف من المصدر ----------
function arrayLiteral(src, name) {
  const m = src.match(new RegExp(
    'const ' + name + ' = \\[([\\s\\S]*?)\\];'));
  if (!m) throw new Error('missing array: ' + name);
  return [...m[1].matchAll(/'([a-z_]+:?)'/g)].map(x => x[1]);
}
const settingsKeys = arrayLiteral(INDEX_JS, 'SETTINGS_KEYS');
// دفعة الإعدادات: المفاتيح الميتة باقية في القاعدة
// للتوافق ولا تُصدَّر للمحاسب كرقابة قائمة.
const deadKeys = arrayLiteral(INDEX_JS, 'DEAD_SETTINGS_KEYS');
const exported = settingsKeys.filter(k => !deadKeys.includes(k));
const nonExported = arrayLiteral(INDEX_JS, 'NON_EXPORT_SETTINGS_KEYS');
const nonExportPrefixes =
  arrayLiteral(INDEX_JS, 'NON_EXPORT_SETTINGS_KEY_PREFIXES');

check('export and non-export disjoint',
  !exported.some(k => nonExported.includes(k)));
check('license_key classified non-export',
  nonExported.includes('license_key'));
check('used_recovery_codes classified non-export',
  nonExported.includes('used_recovery_codes'));
check('login lock prefix classified non-export',
  nonExportPrefixes.includes('login_lock:'));
check('clock_floor_ms classified non-export',
  nonExported.includes('clock_floor_ms'));
check('is_training_db classified non-export',
  nonExported.includes('is_training_db'));
check('dead keys are shift_return_limit+backup_reminder',
  JSON.stringify(deadKeys) === JSON.stringify(
    ['shift_return_limit', 'backup_reminder']));
check('dead keys classified non-export',
  deadKeys.every(k => nonExported.includes(k)));

// كل مفتاح إعدادات يظهر في الكود بسياق settings يجب أن يكون
// مصنفًا؛ مفتاح جديد غير مصنف يفشل هنا قبل أن يصل لعميل.
const src = INDEX_JS + '\n' + DATABASE_JS;
const discovered = new Set();
const patterns = [
  /key = '([a-z_]+)'/g,
  /INTO settings[\s\S]{0,120}?VALUES \('([a-z_]+)',/g,
  /setSetting\.run\('([a-z_]+)'/g,
  /LICENSE_SETTING_KEY = '([a-z_]+)'/g,
  /\.run\('([a-z_]+)', realName\)/g
];
for (const pat of patterns) {
  for (const m of src.matchAll(pat)) discovered.add(m[1]);
}
for (const key of settingsKeys) discovered.add(key);
const unclassified = [...discovered].filter(k =>
  !exported.includes(k) && !nonExported.includes(k));
check('every known settings key classified',
  unclassified.length === 0, unclassified.join(','));

// البادئات المركبة المستعملة مفاتيح إعدادات/أقفال مصنفة أيضًا.
const prefixes = new Set();
for (const m of src.matchAll(
  /(?:'login_lock:' \+|const key = '([a-z_]+:)' \+)/g)) {
  prefixes.add(m[1] || 'login_lock:');
}
const unclassifiedPrefixes = [...prefixes].filter(p =>
  !nonExportPrefixes.includes(p));
check('every settings key prefix classified',
  unclassifiedPrefixes.length === 0, unclassifiedPrefixes.join(','));

// ---------- التصدير الفعلي على قاعدة حقيقية ----------
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase50-'));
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
const { buildXlsx, parseXlsx } = require(path.join(REPO, 'xlsx.js'));

function sliceBetween(s, a, b) {
  const start = s.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = s.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return s.slice(start, end);
}
// Backup/restore helpers in the handler slice use the
// Database constructor and core-table constants declared in
// the index.js head; extract that block verbatim too.
const headConstants = sliceBetween(
  INDEX_JS, "const Database = require('better-sqlite3');",
  'app.whenReady().then(() => {');
const combined = headConstants + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;' +
  '\n;__exports.EXPORT_SETTINGS_KEYS = EXPORT_SETTINGS_KEYS;' +
  '\n;__exports.NON_EXPORT_SETTINGS_KEYS =' +
  ' NON_EXPORT_SETTINGS_KEYS;');

check('runtime export list equals SETTINGS_KEYS minus dead',
  JSON.stringify(__exports.EXPORT_SETTINGS_KEYS) ===
    JSON.stringify(exported));
check('runtime non-export list matches source',
  JSON.stringify(__exports.NON_EXPORT_SETTINGS_KEYS) ===
    JSON.stringify(nonExported));

const insert = db.prepare(
  'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
for (const key of settingsKeys) insert.run(key, 'value-' + key);
insert.run('license_key', 'SECRET-LICENSE-50');
insert.run('used_recovery_codes', 'SECRET-RECOVERY-50');
insert.run('login_lock:owner', 'SECRET-LOCK-50');
insert.run('login_lock:pw_verify:1', 'SECRET-PW-50');
insert.run('future_internal_key', 'SECRET-FUTURE-50');
insert.run('clock_floor_ms', 'SECRET-CLOCK-FLOOR-50');
insert.run('is_training_db', 'SECRET-TRAINING-50');

function settingsRows(tables) {
  const t = tables.find(x => x.name === 'settings');
  const ki = t.columns.indexOf('key');
  const vi = t.columns.indexOf('value');
  return t.rows.map(r => ({ key: r[ki], value: r[vi] }));
}
function assertExportClean(label, tables) {
  const rows = settingsRows(tables);
  const keys = rows.map(r => r.key);
  check(label + ': all exported settings present',
    exported.every(k => keys.includes(k)),
    keys.join(','));
  check(label + ': no license/recovery/lock/future keys',
    !keys.includes('license_key') &&
    !keys.includes('used_recovery_codes') &&
    !keys.includes('future_internal_key') &&
    !keys.some(k => String(k).startsWith('login_lock:')));
  check(label + ': no dead settings keys',
    !keys.includes('shift_return_limit') &&
    !keys.includes('backup_reminder'));
  check(label + ': no clock_floor_ms/is_training_db keys',
    !keys.includes('clock_floor_ms') &&
    !keys.includes('is_training_db'));
  check(label + ': no secret values',
    !rows.some(r => String(r.value).startsWith('SECRET-')));
}
assertExportClean('sync export', __exports.collectExportTables(db));
(async () => {
  assertExportClean('chunked export',
    await __exports.collectExportTablesChunked(db));
  console.log('phase50-node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
})();
