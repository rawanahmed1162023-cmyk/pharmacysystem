'use strict';
// المرحلة 108 (دفعة الجلسة) — خادم: إعادة فحص الفاعل
// بعد الانتظار في التصدير الشامل والنسخة اليدوية
// ودخول التدريب والاستعادة. تبدّل مستخدم أو خروج أو
// سحب صلاحية أثناء الحوار/النسخ = لا كتابة ولا تدقيق
// بغير صاحبه، والمسار الطبيعي يعمل ويدقَّق باسم صاحبه.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase108-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const shell = { openPath: async () => '' };
// حوارات قابلة للتحكم: كل اختبار يبدّل الجلسة داخل
// الحوار نفسه كما يفعل قفل الخمول ثم دخول مستخدم آخر.
let saveDialogImpl = async () => ({ canceled: true });
let openDialogImpl = async () =>
  ({ canceled: true, filePaths: [] });
let messageBoxImpl = async () => ({ response: 1 });
const dialog = {
  showSaveDialog: (...args) => saveDialogImpl(...args),
  showOpenDialog: (...args) => openDialogImpl(...args),
  showMessageBox: (...args) => messageBoxImpl(...args),
  showMessageBoxSync: () => 0,
  showOpenDialogSync: () => null
};
let relaunchCalls = 0;
let exitCalls = 0;
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.28-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => { relaunchCalls++; },
  quit: () => {},
  exit: () => { exitCalls++; }
};
const electronStub = {
  app, ipcMain, dialog, shell,
  BrowserWindow: function () {},
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
const Database = require('better-sqlite3');
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {}
};
let dbClosed = false;
let internalQuit = false;
let exitConfirmed = false;
let rendererCartCount = 0;
let rendererPurchaseCartCount = 0;
let rendererStashedCartCount = 0;
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH =
  path.join(tempDir, 'training-pharmacy-name.txt');
const TRAINING_PRINTER_PATH =
  path.join(tempDir, 'training-printer.txt');
const { buildXlsx, parseXlsx, parseXlsxRows, writeXlsxStreaming } =
  require(path.join(REPO, 'xlsx.js'));
function clearTrainingSidecars() {
  for (const sidecar of
    [TRAINING_NAME_PATH, TRAINING_PRINTER_PATH]) {
    try { fs.unlinkSync(sidecar); } catch (e) { /* غائب */ }
  }
}
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const backupHeader = sliceBetween(INDEX_JS,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .split('path.join(__dirname,').join('path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.createVerifiedBackup = createVerifiedBackup;' +
  '\n;__exports.setCarts = (sale, purchase, stashed) => {' +
  ' rendererCartCount = sale;' +
  ' rendererPurchaseCartCount = purchase;' +
  ' rendererStashedCartCount = stashed || 0; };');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const auditCount = (action) => one(
  'SELECT COUNT(*) AS c FROM audit_log WHERE action = ?',
  action).c;
const tick = (ms) => new Promise(r => setTimeout(r, ms));

function insertUser(username, role, override) {
  return Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash,
      role, permissions_override)
    VALUES (?, ?, ?, ?, ?)`)
    .run(username, username,
      __exports.hashPassword(username + '-pass-108'), role,
      override ? JSON.stringify(override) : null)
    .lastInsertRowid);
}
function session(id, username, role) {
  return {
    id, username, display_name: username, role,
    permissions_override: null,
    startedAt: new Date().toISOString()
  };
}

(async () => {
  const owner1Id = insertUser('owner107a', 'owner');
  const owner2Id = insertUser('owner107b', 'owner');
  const cashierId = insertUser('cashier107', 'morning',
    { add: ['training:enter'], remove: [] });
  const owner1 = () => session(owner1Id, 'owner107a', 'owner');
  const owner2 = () => session(owner2Id, 'owner107b', 'owner');
  const cashier = () => session(cashierId, 'cashier107', 'morning');

  // ===== تصدير Excel: تبدّل لمالك آخر أثناء الحوار =====
  __exports.setUser(owner1());
  const exportSwitchPath = path.join(tempDir, 'export-switch.xlsx');
  saveDialogImpl = async () => {
    __exports.setUser(owner2());
    return { canceled: false, filePath: exportSwitchPath };
  };
  let error = null;
  try {
    await call('data:exportAll', 'xlsx');
  } catch (e) { error = e; }
  check('export switch during dialog refused',
    !!error && String(error.message).includes('تغيّرت الجلسة'),
    error && error.message);
  check('export switch writes no file',
    !fs.existsSync(exportSwitchPath));
  check('export switch writes no audit',
    auditCount('data_export') === 0);

  // ===== تصدير Excel: خروج أثناء الحوار =====
  __exports.setUser(owner1());
  const exportLogoutPath = path.join(tempDir, 'export-logout.xlsx');
  saveDialogImpl = async () => {
    __exports.setUser(null);
    return { canceled: false, filePath: exportLogoutPath };
  };
  error = null;
  try {
    await call('data:exportAll', 'xlsx');
  } catch (e) { error = e; }
  check('export logout during dialog refused', !!error,
    error && error.message);
  check('export logout writes no file or audit',
    !fs.existsSync(exportLogoutPath) &&
    auditCount('data_export') === 0);

  // ===== تصدير Excel: تنزيل دور أثناء الحوار (سحب) =====
  __exports.setUser(owner1());
  const exportDemotePath = path.join(tempDir, 'export-demote.xlsx');
  saveDialogImpl = async () => {
    db.prepare("UPDATE users SET role = 'morning' WHERE id = ?")
      .run(owner1Id);
    return { canceled: false, filePath: exportDemotePath };
  };
  error = null;
  try {
    await call('data:exportAll', 'xlsx');
  } catch (e) { error = e; }
  db.prepare("UPDATE users SET role = 'owner' WHERE id = ?")
    .run(owner1Id);
  check('export demotion during dialog refused', !!error,
    error && error.message);
  check('export demotion writes no file or audit',
    !fs.existsSync(exportDemotePath) &&
    auditCount('data_export') === 0);

  // ===== تصدير CSV: تبدّل أثناء حوار المجلد =====
  __exports.setUser(owner1());
  const csvParent = path.join(tempDir, 'csv-parent');
  fs.mkdirSync(csvParent, { recursive: true });
  openDialogImpl = async () => {
    __exports.setUser(owner2());
    return { canceled: false, filePaths: [csvParent] };
  };
  error = null;
  try {
    await call('data:exportAll', 'csv');
  } catch (e) { error = e; }
  check('csv export switch refused, no folder, no audit',
    !!error &&
    fs.readdirSync(csvParent).length === 0 &&
    auditCount('data_export') === 0,
    error && error.message);

  // ===== تصدير طبيعي: يعمل ويدقَّق باسم صاحبه =====
  __exports.setUser(owner1());
  const exportOkPath = path.join(tempDir, 'export-ok.xlsx');
  saveDialogImpl = async () =>
    ({ canceled: false, filePath: exportOkPath });
  let res = await call('data:exportAll', 'xlsx');
  check('normal export succeeds',
    res.success === true && fs.existsSync(exportOkPath),
    JSON.stringify(res));
  const exportAudit = one(
    "SELECT username FROM audit_log WHERE action = 'data_export' " +
    'ORDER BY id DESC LIMIT 1');
  check('normal export audited under its actor',
    exportAudit && exportAudit.username === 'owner107a',
    JSON.stringify(exportAudit));

  // ===== نسخة يدوية: تبدّل أثناء الحوار =====
  __exports.setUser(owner1());
  const manualSwitchPath = path.join(tempDir, 'manual-switch.db');
  fs.writeFileSync(manualSwitchPath, 'old-backup');
  saveDialogImpl = async () => {
    __exports.setUser(owner2());
    return { canceled: false, filePath: manualSwitchPath };
  };
  error = null;
  try {
    await call('backup:createManual');
  } catch (e) { error = e; }
  check('manual backup switch refused',
    !!error && String(error.message).includes('تغيّرت الجلسة'),
    error && error.message);
  check('manual backup switch preserves previous destination',
    fs.readFileSync(manualSwitchPath, 'utf8') === 'old-backup');
  check('manual backup switch writes no audit',
    auditCount('backup_create') === 0);

  // ===== حارس لحظة الالتزام: وجهة سابقة لا تُدهس =====
  const commitPath = path.join(tempDir, 'commit-guard.db');
  fs.writeFileSync(commitPath, 'previous');
  error = null;
  try {
    await __exports.createVerifiedBackup(commitPath, () => {
      throw new Error('تغيّرت الجلسة أثناء العملية');
    });
  } catch (e) { error = e; }
  check('beforeCommit refusal preserves destination',
    !!error &&
    fs.readFileSync(commitPath, 'utf8') === 'previous');
  check('beforeCommit refusal leaves no temp file',
    !fs.readdirSync(tempDir)
      .some(name => name.startsWith('commit-guard.db.tmp-')));

  // ===== نسخة يدوية طبيعية =====
  __exports.setUser(owner1());
  const manualOkPath = path.join(tempDir, 'manual-ok.db');
  saveDialogImpl = async () =>
    ({ canceled: false, filePath: manualOkPath });
  res = await call('backup:createManual');
  check('normal manual backup succeeds',
    res.success === true && fs.existsSync(manualOkPath),
    JSON.stringify(res));
  const manualAudit = one(
    "SELECT username FROM audit_log WHERE action = 'backup_create' " +
    'ORDER BY id DESC LIMIT 1');
  check('normal manual backup audited under its actor',
    manualAudit && manualAudit.username === 'owner107a',
    JSON.stringify(manualAudit));

  // ===== استعادة: تبدّل أثناء حوار اختيار الملف =====
  __exports.setUser(owner1());
  const backupsPath = path.join(tempDir, 'backups');
  const preRestoreBefore = fs.existsSync(backupsPath)
    ? fs.readdirSync(backupsPath)
      .filter(n => n.startsWith('pre-restore-')).length
    : 0;
  openDialogImpl = async () => {
    __exports.setUser(owner2());
    return {
      canceled: false,
      filePaths: [path.join(tempDir, 'whatever.db')]
    };
  };
  error = null;
  try {
    await call('backup:restore');
  } catch (e) { error = e; }
  const preRestoreAfter = fs.existsSync(backupsPath)
    ? fs.readdirSync(backupsPath)
      .filter(n => n.startsWith('pre-restore-')).length
    : 0;
  check('restore switch during dialog refused before identity',
    !!error && String(error.message).includes('تغيّرت الجلسة'),
    error && error.message);
  check('restore switch creates no safety backup or prune',
    preRestoreAfter === preRestoreBefore);

  // ===== تدريب: سلة مشتريات بلا تأكيد تُرفض خادميًا =====
  __exports.setUser(cashier());
  __exports.setCarts(0, 30);
  error = null;
  try {
    await call('training:enter', {});
  } catch (e) { error = e; }
  check('training refuses unconfirmed purchase cart 30',
    !!error && String(error.message).includes('مشتريات') &&
    String(error.message).includes('30'),
    error && error.message);
  // تأكيد مربوط بالعدد: سلة كبرت بعد التحذير تُرفض
  __exports.setCarts(0, 31);
  error = null;
  try {
    await call('training:enter', {
      cartConfirmed: true,
      cartCounts: { sale: 0, purchase: 30, stashed: 0 }
    });
  } catch (e) { error = e; }
  check('training refuses cart grown beyond confirmed count',
    !!error && String(error.message).includes('31'),
    error && error.message);
  error = null;
  try {
    await call('training:enter', { cartConfirmed: true });
  } catch (e) { error = e; }
  check('training refuses confirmation without counts',
    !!error && String(error.message).includes('31'),
    error && error.message);
  __exports.setCarts(0, 0);

  // ===== تدريب: تبدّل أثناء نسخة الإغلاق =====
  __exports.setUser(cashier());
  const trainingSwitch = call('training:enter',
    { cartConfirmed: true });
  __exports.setUser(owner1());
  error = null;
  try {
    await trainingSwitch;
  } catch (e) { error = e; }
  check('training switch during closing backup refused',
    !!error && String(error.message).includes('تغيّرت الجلسة'),
    error && error.message);
  check('training switch writes no flag',
    !fs.existsSync(TRAINING_FLAG_PATH));

  // ===== تدريب: سحب الصلاحية أثناء نسخة الإغلاق =====
  __exports.setUser(cashier());
  const trainingRevoke = call('training:enter',
    { cartConfirmed: true });
  db.prepare(
    'UPDATE users SET permissions_override = ? WHERE id = ?'
  ).run(JSON.stringify({ add: [], remove: [] }), cashierId);
  error = null;
  try {
    await trainingRevoke;
  } catch (e) { error = e; }
  db.prepare(
    'UPDATE users SET permissions_override = ? WHERE id = ?'
  ).run(JSON.stringify(
    { add: ['training:enter'], remove: [] }), cashierId);
  check('training revocation during closing backup refused',
    !!error, error && error.message);
  check('training revocation writes no flag',
    !fs.existsSync(TRAINING_FLAG_PATH));

  // ===== تدريب: خروج في نافذة الـ200ms يلغي العلامة =====
  __exports.setUser(cashier());
  res = await call('training:enter', { cartConfirmed: true });
  check('training enter accepted before relaunch window',
    res === true && fs.existsSync(TRAINING_FLAG_PATH));
  __exports.setUser(null);
  await tick(350);
  check('training logout in relaunch window removes flag',
    !fs.existsSync(TRAINING_FLAG_PATH));
  check('training logout in relaunch window does not relaunch',
    relaunchCalls === 0 && exitCalls === 0);

  // ===== تدريب طبيعي: علامة وإعادة تشغيل =====
  __exports.setUser(cashier());
  res = await call('training:enter', { cartConfirmed: true });
  await tick(350);
  check('normal training enter writes flag and relaunches',
    res === true &&
    fs.existsSync(TRAINING_FLAG_PATH) &&
    relaunchCalls === 1 && exitCalls === 1);
  try { fs.unlinkSync(TRAINING_FLAG_PATH); } catch (e) {}

  console.log('phase108-server: ' + (checks - failures) +
    '/' + checks);
  process.exit(failures ? 1 : 0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
