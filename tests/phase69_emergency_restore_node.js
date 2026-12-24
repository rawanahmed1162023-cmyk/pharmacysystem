// استعادة الطوارئ بنفس بوابة الاستعادة العادية + حالة النسخ.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + (detail ? ' :: ' + detail : '')); }
}
async function expectThrowAsync(name, fn, part) {
  try { await fn(); } catch (e) {
    check(name, !part || String(e.message).includes(part), e.message);
    return e;
  }
  check(name, false, 'no error thrown'); return null;
}
function expectThrow(name, fn, part) {
  try { fn(); } catch (e) {
    check(name, !part || String(e.message).includes(part), e.message);
    return e;
  }
  check(name, false, 'no error thrown'); return null;
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase69-'));
let currentUserData = tempDir;
const handlers = {};
const dialogQueue = { message: [], open: [], seen: [] };
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 }),
  showMessageBoxSync: (opts) => {
    dialogQueue.seen.push(opts);
    return dialogQueue.message.shift();
  },
  showOpenDialogSync: () => dialogQueue.open.shift()
};
const app = {
  getPath: () => currentUserData,
  setPath: () => {}, getVersion: () => 'test', isPackaged: true,
  on: () => {}, whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const ipcMain = { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} };
const electronStub = {
  app, ipcMain,
  BrowserWindow: function () {}, dialog,
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
let mainWindow = { webContents: { on: () => {}, print: (o, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {} };
let dbClosed = false, internalQuit = false, exitConfirmed = false;
let rendererCartCount = 0;
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH = path.join(tempDir, 'training-pharmacy-name.txt');
const { buildXlsx, parseXlsx } = require(path.join(REPO, 'xlsx.js'));
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export({ type: 'spki', format: 'pem' });
// Database وثوابت النسخ انتقلت لرأس index.js قبل whenReady
// (إصلاح TDZ الطوارئ) بين علامتي التهيئة؛ تُستخرج وتُسبق
// للشريحة الرئيسية حتى تراها دوال الاستعادة كما في المنتج.
const backupHeader = sliceBetween(INDEX_JS,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' +
  sliceBetween(INDEX_JS, 'const insertCashbox',
  '// نسخة تلقائية عند بدء التشغيل'))
  .replace('path.join(__dirname,', 'path.join(REPO,')
  .replace(/const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;');
const __exports = {};
eval(combined +
  '\n;__exports.setUser=(u)=>{currentUser=u;};' +
  '\n;__exports.hashPassword=hashPassword;' +
  '\n;__exports.inspectRestoreCandidate=inspectRestoreCandidate;' +
  '\n;__exports.restoreIdentityLines=restoreIdentityLines;' +
  '\n;__exports.createRestoreSnapshot=createRestoreSnapshot;' +
  '\n;__exports.installEmergencySnapshot=installEmergencySnapshot;' +
  '\n;__exports.recoverInterruptedRestore=recoverInterruptedRestore;' +
  '\n;__exports.runEmergencyRestore=runEmergencyRestore;' +
  '\n;__exports.runAutoBackup=runAutoBackup;' +
  '\n;__exports.userFacingError=userFacingError;' +
  '\n;__exports.plantRestoreAudit=plantRestoreAudit;' +
  '\n;__exports.completeRestoreLog=completeRestoreLog;' +
  '\n;__exports.getLastAutoError=()=>lastAutoBackupError;');
const Database = require('better-sqlite3');
const call = (channel, ...args) => handlers[channel](null, ...args);

(async () => {
  const ownerId = Number(db.prepare(
    `INSERT INTO users (username,display_name,password_hash,role)
     VALUES (?,?,?,'owner')`).run(
    'owner69', 'المالك', __exports.hashPassword('owner69-pass')).lastInsertRowid);
  __exports.setUser({ id: ownerId, username: 'owner69',
    display_name: 'المالك', role: 'owner', permissions_override: null,
    startedAt: new Date(Date.now() - 60000).toISOString() });
  db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('pharmacy_name',?)")
    .run('صيدلية الأصل');
  db.prepare(`INSERT INTO medicines(name,barcode,quantity,purchase_price,selling_price)
    VALUES('دواء 69','69001',10,5,10)`).run();
  db.prepare("INSERT INTO sales(total,created_at) VALUES(10,'2026-12-20 10:00:00')").run();

  async function cloneDb(name, mutate) {
    const dest = path.join(tempDir, name);
    await db.backup(dest);
    if (mutate) {
      const other = new Database(dest);
      try { mutate(other); } finally { other.close(); }
    }
    return dest;
  }

  const otherPharmacy = await cloneDb('other.db', (other) => {
    other.prepare("UPDATE settings SET value='صيدلية تانية' WHERE key='pharmacy_name'").run();
    other.prepare(`INSERT INTO medicines(name,barcode,quantity,purchase_price,selling_price)
      VALUES('دواء إضافي','69002',3,2,4)`).run();
    other.prepare("INSERT INTO sales(total,created_at) VALUES(4,'2026-12-21 09:30:00')").run();
  });
  const otherInfo = __exports.inspectRestoreCandidate(otherPharmacy);
  const identity = __exports.restoreIdentityLines(otherPharmacy, otherInfo, true).join('\n');
  check('other pharmacy identity name', identity.includes('الصيدلية: صيدلية تانية'), identity);
  // آخر نشاط مخزون UTC ويُعرض محليًا (Africa/Cairo: +2 شتاءً)
  check('identity latest activity local time',
    identity.includes('آخر نشاط مسجل: 2026-12-21 11:30') &&
    !identity.includes('09:30'), identity);
  check('identity counts', identity.includes('الأدوية: 2') && identity.includes('فواتير البيع: 2'), identity);
  check('identity warning',
    identity.includes('كلمات المرور والصلاحيات وسؤال الأمان') &&
    identity.includes('الترخيص فيبقى الأبعد انتهاءً بين الحالي والمستعاد'), identity);

  const training = await cloneDb('training.db', (other) => {
    other.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('is_training_db','1')").run();
  });
  expectThrow('training candidate refused',
    () => __exports.inspectRestoreCandidate(training), 'وضع التدريب');

  const missing = await cloneDb('missing.db', (other) => {
    other.pragma('foreign_keys = OFF');
    other.exec('DROP TABLE expenses');
  });
  expectThrow('missing table refused',
    () => __exports.inspectRestoreCandidate(missing), 'جداول أساسية مفقودة');

  const suspicious = await cloneDb('suspicious.db', (other) => {
    other.exec(`CREATE TRIGGER evil AFTER INSERT ON sales BEGIN
      UPDATE medicines SET quantity=0; END`);
  });
  expectThrow('suspicious trigger refused',
    () => __exports.inspectRestoreCandidate(suspicious), 'عناصر غير متوقعة');

  const noOwner = await cloneDb('no-owner.db', (other) => {
    other.prepare("UPDATE users SET is_active=0 WHERE role='owner'").run();
  });
  expectThrow('no active owner refused',
    () => __exports.inspectRestoreCandidate(noOwner), 'مالك نشط');

  const newer = await cloneDb('newer.db', (other) => {
    other.pragma('user_version = 6');
  });
  expectThrow('newer schema refused',
    () => __exports.inspectRestoreCandidate(newer), 'أحدث من إصدار البرنامج');

  const corruptCandidate = path.join(tempDir, 'garbage.db');
  fs.writeFileSync(corruptCandidate, 'not sqlite at all');
  expectThrow('garbage candidate refused',
    () => __exports.inspectRestoreCandidate(corruptCandidate), 'ليس قاعدة بيانات SQLite صالحة');

  // حوار الطوارئ عربي صافي: سطور فحص السلامة الإنجليزية وقوائم
  // المعرفات تُخفى خلف تفسير عربي (التفاصيل في console فقط)
  const integrityMsg = __exports.userFacingError(new Error(
    'قاعدة البيانات تالفة (*** in database main ***\n' +
    'Page 3 is never used\nrow 5 missing from index idx_sales)')).message;
  check('integrity lines hidden behind Arabic',
    integrityMsg.includes('تالفة') &&
    !/Page \d+|\*\*\*|missing from index/.test(integrityMsg), integrityMsg);
  const missingMsg = __exports.userFacingError(new Error(
    'الملف المختار ليس نسخة من قاعدة بيانات هذا النظام؛ ' +
    'جداول أساسية مفقودة: expenses, sales')).message;
  check('missing-table identifiers hidden behind Arabic',
    missingMsg.includes('جداول أساسية') &&
    !/expenses|sales/.test(missingMsg), missingMsg);
  const suspiciousMsg = __exports.userFacingError(new Error(
    'الملف المختار يحتوي على عناصر غير متوقعة داخل قاعدة البيانات ' +
    '(trigger: evil) ولا يمكن استعادته لأسباب أمنية')).message;
  check('suspicious-object identifiers hidden behind Arabic',
    suspiciousMsg.includes('أسباب أمنية') &&
    !/trigger|evil/.test(suspiciousMsg), suspiciousMsg);

  // زرع صف تدقيق الاستعادة في اللقطة: فشله يرمي فيوقف
  // الاستعادة قبل لمس الحالية.
  expectThrow('plantRestoreAudit failure throws',
    () => __exports.plantRestoreAudit(
      corruptCandidate, null, 'استعادة طوارئ', 'أثر اختبار'));

  // لقطة موثقة ثم تثبيت طوارئ مع حفظ التالفة
  const installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase69-install-'));
  const backupDir = path.join(installDir, 'backups');
  fs.mkdirSync(backupDir);
  const snapshot = await __exports.createRestoreSnapshot(otherPharmacy, backupDir);
  check('snapshot created verified', fs.existsSync(snapshot));
  const dbPath = path.join(installDir, 'pharmacy.db');
  fs.writeFileSync(dbPath, 'CORRUPT-ORIGINAL');
  fs.writeFileSync(dbPath + '-wal', 'WAL-ORIGINAL');
  const corruptPath = __exports.installEmergencySnapshot(snapshot, dbPath, backupDir);
  const installed = new Database(dbPath, { readonly: true });
  const installedName = installed.prepare(
    "SELECT value FROM settings WHERE key='pharmacy_name'").get().value;
  installed.close();
  check('emergency install restored other pharmacy', installedName === 'صيدلية تانية');
  check('corrupt original preserved',
    fs.readFileSync(corruptPath, 'utf8') === 'CORRUPT-ORIGINAL' &&
    fs.readFileSync(corruptPath + '-wal', 'utf8') === 'WAL-ORIGINAL');
  // العلامة تبقى بعد التثبيت حتى إكمال سطر السجل (التدقيق
  // مزروع في اللقطة أصلًا)، واللقطة وحدها تُنظف.
  check('marker kept until log completion, snapshot cleaned',
    fs.existsSync(path.join(backupDir, 'restore-pending.json')) &&
    !fs.existsSync(snapshot));
  const installMarker = JSON.parse(fs.readFileSync(
    path.join(backupDir, 'restore-pending.json'), 'utf8'));
  check('log completion after install',
    __exports.completeRestoreLog(dbPath, backupDir, installMarker)
      === 'completed');
  fs.unlinkSync(path.join(backupDir, 'restore-pending.json'));

  // فشل لحظة إعادة التسمية يرجع الأصلية كما هي
  const failDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase69-fail-'));
  const failBackups = path.join(failDir, 'backups'); fs.mkdirSync(failBackups);
  const failSnapshot = await __exports.createRestoreSnapshot(otherPharmacy, failBackups);
  const failDbPath = path.join(failDir, 'pharmacy.db');
  fs.writeFileSync(failDbPath, 'KEEP-ME');
  const realRename = fs.renameSync;
  let renameFailed = false;
  fs.renameSync = function (from, to) {
    if (!renameFailed && String(from).includes('.restore-tmp-') && to === failDbPath) {
      renameFailed = true;
      const e = new Error('simulated rename failure'); e.code = 'EPERM'; throw e;
    }
    return realRename.call(fs, from, to);
  };
  try {
    expectThrow('install rename failure surfaces',
      () => __exports.installEmergencySnapshot(failSnapshot, failDbPath, failBackups),
      'simulated rename failure');
  } finally { fs.renameSync = realRename; }
  check('failed install preserves original',
    fs.readFileSync(failDbPath, 'utf8') === 'KEEP-ME');
  check('failed install clears marker',
    !fs.existsSync(path.join(failBackups, 'restore-pending.json')));
  fs.unlinkSync(failSnapshot);

  // تعافي انقطاع: علامة + قاعدة تالفة + لقطة سليمة
  const recoverDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase69-recover-'));
  currentUserData = recoverDir;
  const recoverBackups = path.join(recoverDir, 'backups'); fs.mkdirSync(recoverBackups);
  const recoverSnapshot = await __exports.createRestoreSnapshot(otherPharmacy, recoverBackups);
  const recoverDbPath = path.join(recoverDir, 'pharmacy.db');
  fs.writeFileSync(recoverDbPath, 'TORN');
  const plannedCorrupt = path.join(recoverBackups, 'corrupt-planned.db');
  fs.writeFileSync(path.join(recoverBackups, 'restore-pending.json'), JSON.stringify({
    emergency: true, safetyPath: recoverSnapshot, corruptPath: plannedCorrupt,
    at: new Date().toISOString()
  }));
  __exports.recoverInterruptedRestore();
  const recovered = new Database(recoverDbPath, { readonly: true });
  check('interrupted restore completes from snapshot',
    recovered.prepare("SELECT value FROM settings WHERE key='pharmacy_name'").get().value === 'صيدلية تانية');
  const recoveredAudit = recovered.prepare(
    "SELECT username, details FROM audit_log WHERE action='backup_restore'").all();
  check('interrupted emergency recovery plants audit row',
    recoveredAudit.length === 1 &&
    recoveredAudit[0].username === 'استعادة طوارئ' &&
    recoveredAudit[0].details.includes('استعادة الطوارئ'),
    JSON.stringify(recoveredAudit));
  recovered.close();
  check('interrupted restore preserves torn db',
    fs.readFileSync(plannedCorrupt, 'utf8') === 'TORN');
  check('interrupted restore clears marker/snapshot',
    !fs.existsSync(path.join(recoverBackups, 'restore-pending.json')) &&
    !fs.existsSync(recoverSnapshot));


  // فشل تعافي منقطع مع قاعدة مفقودة: لا قاعدة فاضية، والعلامة
  // واللقطة باقيتان، والمحاولة التالية تكمل.
  const blockedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase69-blocked-'));
  currentUserData = blockedDir;
  const blockedBackups = path.join(blockedDir, 'backups'); fs.mkdirSync(blockedBackups);
  const blockedSnapshot = await __exports.createRestoreSnapshot(otherPharmacy, blockedBackups);
  const blockedCorrupt = path.join(blockedBackups, 'corrupt-blocked.db');
  fs.writeFileSync(blockedCorrupt, 'BLOCKED-CORRUPT');
  fs.writeFileSync(path.join(blockedBackups, 'restore-pending.json'), JSON.stringify({
    emergency: true, safetyPath: blockedSnapshot, corruptPath: blockedCorrupt,
    at: new Date().toISOString()
  }));
  const realCopy = fs.copyFileSync;
  let copyFailed = false;
  fs.copyFileSync = function (from, to) {
    if (!copyFailed && from === blockedSnapshot) {
      copyFailed = true;
      const e = new Error('simulated copy failure'); e.code = 'ENOSPC'; throw e;
    }
    return realCopy.call(fs, from, to);
  };
  let blockedResult;
  try {
    blockedResult = __exports.recoverInterruptedRestore();
  } finally { fs.copyFileSync = realCopy; }
  check('failed recovery demands emergency, not empty db',
    blockedResult.state === 'needs-emergency' &&
    !fs.existsSync(path.join(blockedDir, 'pharmacy.db')));
  check('failed recovery keeps marker and snapshot',
    fs.existsSync(path.join(blockedBackups, 'restore-pending.json')) &&
    fs.existsSync(blockedSnapshot));
  const retryResult = __exports.recoverInterruptedRestore();
  check('next startup completes blocked recovery',
    retryResult.state === 'recovered' &&
    fs.existsSync(path.join(blockedDir, 'pharmacy.db')));
  check('blocked corrupt remains preserved',
    fs.readFileSync(blockedCorrupt, 'utf8') === 'BLOCKED-CORRUPT');

  // لقطة غير صالحة وقاعدة مفقودة بلا تالفة محفوظة: طوارئ صريحة
  const invalidDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase69-invalid-'));
  currentUserData = invalidDir;
  const invalidBackups = path.join(invalidDir, 'backups'); fs.mkdirSync(invalidBackups);
  const invalidSnapshot = path.join(invalidBackups, 'restore-snapshot-invalid.db');
  fs.writeFileSync(invalidSnapshot, 'garbage');
  fs.writeFileSync(path.join(invalidBackups, 'restore-pending.json'), JSON.stringify({
    emergency: true, safetyPath: invalidSnapshot,
    corruptPath: path.join(invalidBackups, 'corrupt-missing.db'),
    at: new Date().toISOString()
  }));
  const invalidResult = __exports.recoverInterruptedRestore();
  check('invalid snapshot missing db demands emergency',
    invalidResult.state === 'needs-emergency' &&
    !fs.existsSync(path.join(invalidDir, 'pharmacy.db')));


  // علامة سابقة + لقطة غير صالحة + فشل تثبيت نسخة سليمة قبل
  // كتابة علامة جديدة: العلامة القديمة لا تُحذف.
  dialogQueue.message = [0, 0, 1];
  dialogQueue.open = [[otherPharmacy]];
  const realCopy2 = fs.copyFileSync;
  let installCopyFailed = false;
  fs.copyFileSync = function (from, to) {
    if (!installCopyFailed && String(to).includes('.restore-tmp-')) {
      installCopyFailed = true;
      const e = new Error('simulated install copy failure');
      e.code = 'ENOSPC'; throw e;
    }
    return realCopy2.call(fs, from, to);
  };
  let oldMarkerFlow;
  try {
    oldMarkerFlow = await __exports.runEmergencyRestore(
      new Error('استعادة سابقة لم تكتمل'));
  } finally { fs.copyFileSync = realCopy2; }
  const oldMarker = JSON.parse(fs.readFileSync(
    path.join(invalidBackups, 'restore-pending.json'), 'utf8'));
  check('failed install keeps previous marker',
    oldMarkerFlow === false && oldMarker.safetyPath === invalidSnapshot &&
    !fs.existsSync(path.join(invalidDir, 'pharmacy.db')));
  check('next boot still demands emergency after failed install',
    __exports.recoverInterruptedRestore().state === 'needs-emergency');


  // فشل التثبيت والرجوع معًا: اللقطة المرجعية في العلامة لا تُحذف
  const pendingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase69-pending-'));
  currentUserData = pendingDir;
  fs.writeFileSync(path.join(pendingDir, 'pharmacy.db'), 'PENDING-CORRUPT');
  dialogQueue.message = [0, 0];
  dialogQueue.open = [[otherPharmacy]];
  const realRename2 = fs.renameSync;
  fs.renameSync = function (from, to) {
    if (to === path.join(pendingDir, 'pharmacy.db') &&
        (String(from).includes('.restore-tmp-') ||
         path.basename(String(from)).startsWith('corrupt-'))) {
      const e = new Error('simulated rename and rollback failure');
      e.code = 'EPERM'; throw e;
    }
    return realRename2.call(fs, from, to);
  };
  try {
    await expectThrowAsync('rollback failure surfaces recovery pending',
      () => __exports.runEmergencyRestore(new Error('قاعدة تالفة')),
      'سيكمل التعافي');
  } finally { fs.renameSync = realRename2; }
  const pendingMarker = JSON.parse(fs.readFileSync(
    path.join(pendingDir, 'backups', 'restore-pending.json'), 'utf8'));
  check('recovery pending keeps referenced snapshot',
    fs.existsSync(pendingMarker.safetyPath) &&
    !fs.existsSync(path.join(pendingDir, 'pharmacy.db')));
  const pendingRetry = __exports.recoverInterruptedRestore();
  check('recovery pending next boot completes',
    pendingRetry.state === 'recovered' &&
    fs.existsSync(path.join(pendingDir, 'pharmacy.db')));


  // فشل جزئي داخل حفظ التالفة جانبًا: الأساسي اتنقل، WAL فشل،
  // والرجوع فشل؛ العلامة واللقطة يبقيان ولا قاعدة فاضية.
  const partialDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase69-partial-'));
  currentUserData = partialDir;
  fs.writeFileSync(path.join(partialDir, 'pharmacy.db'), 'PARTIAL-CORRUPT');
  fs.writeFileSync(path.join(partialDir, 'pharmacy.db-wal'), 'PARTIAL-WAL');
  dialogQueue.message = [0, 0];
  dialogQueue.open = [[otherPharmacy]];
  const realRename3 = fs.renameSync;
  fs.renameSync = function (from, to) {
    const fromText = String(from), toText = String(to);
    if (fromText.endsWith('pharmacy.db-wal') &&
        toText.includes('corrupt-')) {
      const e = new Error('simulated wal move failure');
      e.code = 'EPERM'; throw e;
    }
    if (path.basename(fromText).startsWith('corrupt-') &&
        toText === path.join(partialDir, 'pharmacy.db')) {
      const e = new Error('simulated partial rollback failure');
      e.code = 'EPERM'; throw e;
    }
    return realRename3.call(fs, from, to);
  };
  try {
    await expectThrowAsync('partial preserve failure surfaces recovery pending',
      () => __exports.runEmergencyRestore(new Error('قاعدة تالفة')),
      'سيكمل التعافي');
  } finally { fs.renameSync = realRename3; }
  const partialMarker = JSON.parse(fs.readFileSync(
    path.join(partialDir, 'backups', 'restore-pending.json'), 'utf8'));
  check('partial preserve keeps marker snapshot and corrupt',
    fs.existsSync(partialMarker.safetyPath) &&
    fs.existsSync(partialMarker.corruptPath) &&
    !fs.existsSync(path.join(partialDir, 'pharmacy.db')));
  check('partial preserve next boot recovers not empty',
    __exports.recoverInterruptedRestore().state === 'recovered' &&
    fs.existsSync(path.join(partialDir, 'pharmacy.db')));

  // حالة النسخ: فشل سلامة يسجل، ونجاح لاحق يمسح
  currentUserData = tempDir;
  const realBackup = db.backup.bind(db);
  db.backup = async (dest) => { fs.writeFileSync(dest, 'garbage'); };
  const failedAuto = await __exports.runAutoBackup('interval');
  check('auto integrity failure returns false', failedAuto === false);
  check('auto integrity failure recorded',
    !!__exports.getLastAutoError() &&
    __exports.getLastAutoError().message.includes('فحص سلامة'));
  check('status exposes auto error in backup section data',
    !!call('backup:getStatus').last_auto_error);
  db.backup = realBackup;
  const okAuto = await __exports.runAutoBackup('interval');
  check('auto backup later succeeds', okAuto === true);
  check('auto success clears old error', __exports.getLastAutoError() === null);
  check('status error cleared', call('backup:getStatus').last_auto_error === null);

  // تدفق الطوارئ الكامل: هوية تانية ثم اختيار تاني، تدريب مرفوض، ثم سليم
  const flowDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase69-flow-'));
  currentUserData = flowDir;
  fs.writeFileSync(path.join(flowDir, 'pharmacy.db'), 'FLOW-CORRUPT');
  dialogQueue.message = [0, 1, 0, 0];
  dialogQueue.open = [[otherPharmacy], [training], [otherPharmacy]];
  dialogQueue.seen = [];
  const flowOk = await __exports.runEmergencyRestore(new Error('قاعدة تالفة'));
  check('emergency flow eventually restores', flowOk === true);
  const seenText = dialogQueue.seen.map((o) => (o.message || '') + '\n' + (o.detail || '')).join('\n---\n');
  check('flow showed identity before confirm', seenText.includes('الصيدلية: صيدلية تانية'));
  check('flow showed training refusal', seenText.includes('وضع التدريب'));
  const flowDb = new Database(path.join(flowDir, 'pharmacy.db'), { readonly: true });
  check('flow installed valid candidate',
    flowDb.prepare("SELECT value FROM settings WHERE key='pharmacy_name'").get().value === 'صيدلية تانية');
  const flowAudit = flowDb.prepare(
    "SELECT user_id, username, entity, details FROM audit_log " +
    "WHERE action='backup_restore'").all();
  check('emergency flow plants audit row in restored db',
    flowAudit.length === 1 && flowAudit[0].user_id === null &&
    flowAudit[0].username === 'استعادة طوارئ' &&
    flowAudit[0].entity === 'backup' &&
    flowAudit[0].details.includes(otherPharmacy) &&
    flowAudit[0].details.includes('محفوظة جانبًا'),
    JSON.stringify(flowAudit));
  flowDb.close();
  const flowBackups = fs.readdirSync(path.join(flowDir, 'backups'));
  check('flow preserved corrupt file', flowBackups.some((n) => n.startsWith('corrupt-')));
  check('flow kept restore-log.txt',
    fs.readFileSync(path.join(flowDir, 'backups', 'restore-log.txt'), 'utf8')
      .includes('emergency restored from: ' + otherPharmacy));

  console.log(`phase69 node: ${checks - failures}/${checks}`);
  process.exit(failures ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
