// بطارية كود البائع القانوني وسقف الخصم الفارغ (الجزء الثاني 2026-12-20)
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase64-'));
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
const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner64', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-64')).lastInsertRowid);
__exports.setUser({ id: ownerId, username: 'owner64',
  display_name: 'المالك', role: 'owner',
  permissions_override: null, startedAt: periodStart });
// سقف الخصم: الفارغ يُرفض ولا يغير المحفوظ، وصفر المكتوب يقبل.
// الحفظ يكتب المتغير فعلًا فقط، فحفظ الافتراضي 5 وحده لا
// يصنع صف settings؛ نبدأ بقيمة غير افتراضية حتى يوجد صف
// محفوظ يُتحقق أنه لم يتغير بعد الرفض.
call('settings:update', { shift_discount_cap_percent: '7' });
expectThrow('empty cap refused',
  () => call('settings:update', { shift_discount_cap_percent: '' }),
  'سقف خصم الوردية مطلوب');
check('cap stays 7 after empty refusal',
  one("SELECT value FROM settings WHERE key='shift_discount_cap_percent'").value === '7' &&
  __exports.shiftControlSettings().discountCapPercent === 7);
expectThrow('spaces-only cap refused',
  () => call('settings:update', { shift_discount_cap_percent: '   ' }),
  'سقف خصم الوردية مطلوب');
call('settings:update', { shift_discount_cap_percent: '0' });
check('written zero cap accepted and effective',
  __exports.shiftControlSettings().discountCapPercent === 0);
call('settings:update', { shift_discount_cap_percent: '5' });
// فارغ قديم في القاعدة لا يقرأ صفرًا بصمت
db.prepare("UPDATE settings SET value='' WHERE key='shift_discount_cap_percent'").run();
check('legacy empty cap falls back to 5 not 0',
  __exports.shiftControlSettings().discountCapPercent === 5);
call('settings:update', { shift_discount_cap_percent: '5' });

// كود البائع
const machine = __exports.getMachineCodes()[0].replace(/-/g, '').toUpperCase();
function sign(payload) {
  const p = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const s = crypto.sign(null, Buffer.from(p, 'utf8'), testPair.privateKey);
  return p + '.' + s.toString('base64url');
}
let codeSeq = 0;
function freshCode() {
  return sign({ v: 1, machine, name: 'OWNER-RESET-' + (++codeSeq), kind: 'owner-reset',
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 2 * 86400000).toISOString() });
}
const code = freshCode();
const [payloadPart, sigPart] = code.split('.');
// صيغ مكافئة قبل الاستعمال: حشو وفراغات وأبجدية قياسية
for (const [name, variant] of [
  ['padded signature', payloadPart + '.' + sigPart + '='],
  ['padded payload', payloadPart + '=.' + sigPart],
  ['leading space', ' ' + code],
  ['trailing newline', code + '\n'],
  ['inner space', payloadPart + ' .' + sigPart],
]) {
  expectThrow('equivalent form refused: ' + name,
    () => call('auth:recoverOwnerPassword',
      { code: variant, newPassword: 'newownerpass64' }),
    'غير صحيح');
}
check('password unchanged by refused variants',
  __exports.verifyPassword('owner-pass-64',
    one('SELECT password_hash FROM users WHERE id=?', ownerId).password_hash));
// خمس محاولات فاشلة تقفل الاستعادة خمس دقائق (حد
// المحاولات الاصطناعي) حتى للكود القانوني، ولا تستهلكه.
expectThrow('canonical code locked after five failed variants',
  () => call('auth:recoverOwnerPassword',
    { code, newPassword: 'newownerpass64' }),
  'محاولات استعادة فاشلة كثيرة');
// محاكاة مرور الخمس دقائق: إرجاع lockedUntil للماضي في
// صف القفل المخزن نفسه، كما يقرأه syntheticAttemptState.
for (const row of db.prepare(
  "SELECT key, value FROM settings WHERE key LIKE 'login_lock:%'"
).all()) {
  const state = JSON.parse(row.value);
  state.lockedUntil = 1;
  db.prepare('UPDATE settings SET value = ? WHERE key = ?')
    .run(JSON.stringify(state), row.key);
}
// قفلا الدخول والتحقق الحالي للمالك قبل الاستعادة.
const passwordLockKey64 = (name) => 'login_lock:' + crypto
  .createHash('sha256').update(name, 'utf8').digest('hex');
for (const name of ['owner64', 'pw_verify:' + ownerId]) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ' +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(passwordLockKey64(name), JSON.stringify({
    failures: 25, lockedUntil: Date.now() + 3600000
  }));
}
// الكود القانوني يعمل مرة واحدة بعد انتهاء القفل
const ok = call('auth:recoverOwnerPassword',
  { code, newPassword: 'newownerpass64' });
check('canonical code works once', ok && ok.success === true);
check('seller recovery clears login and current-password locks',
  !one('SELECT value FROM settings WHERE key=?',
    passwordLockKey64('owner64')) &&
  !one('SELECT value FROM settings WHERE key=?',
    passwordLockKey64('pw_verify:' + ownerId)));
expectThrow('canonical replay refused',
  () => call('auth:recoverOwnerPassword',
    { code, newPassword: 'anotherpass64' }), 'استُخدم');
expectThrow('padded replay refused',
  () => call('auth:recoverOwnerPassword',
    { code: payloadPart + '.' + sigPart + '==',
      newPassword: 'anotherpass64' }), 'غير صحيح');
// عدم النسيان: 25 استعمالًا، الأول ما زال مرفوضًا
const firstCode = freshCode();
call('auth:recoverOwnerPassword',
  { code: firstCode, newPassword: 'pass-first-64' });
for (let i = 0; i < 24; i++) {
  call('auth:recoverOwnerPassword',
    { code: freshCode(), newPassword: 'pass-loop-' + i + '-64' });
}
const stored = JSON.parse(
  one("SELECT value FROM settings WHERE key='used_recovery_codes'").value);
check('all 26 used codes retained within validity', stored.length === 26,
  'stored=' + stored.length);
expectThrow('oldest code still refused after 25 more uses',
  () => call('auth:recoverOwnerPassword',
    { code: firstCode, newPassword: 'anotherpass64' }), 'استُخدم');

console.log(`phase64 node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
