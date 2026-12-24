// المرحلة 86 (2.19.17): دفعة النسخ الاحتياطي 1 و2 —
// صف تدقيق الاستعادة نفسه مزروع في اللقطة قبل الاستبدال
// بمعرف فريد، والعلامة تحمل المعرف وسطر السجل حتى يكتمل
// مرة واحدة؛ فشل قبل الاستبدال صفر تدقيق، وعلامة بلا صف
// بالمعرف لا تصنع سجلًا، وتقليم pre-restore عند الإنشاء،
// ونسخة أول يوم فارغة لا تُحسب اليوم، وتنقية حروف التحكم
// من Excel، وأوقات محلية، وطريق رجوع pre-restore.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase86-'));
let currentUserData = tempDir;
const handlers = {};
const dialogSeen = { open: [], message: [] };
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async (win, opts) => {
    dialogSeen.open.push(opts || win);
    return { canceled: true, filePaths: [] };
  },
  showMessageBox: async (win, opts) => {
    dialogSeen.message.push(opts || win);
    return { response: 1 };
  },
  showMessageBoxSync: () => 1,
  showOpenDialogSync: (opts) => {
    dialogSeen.open.push(opts);
    return null;
  }
};
const shellSeen = [];
const shell = {
  openPath: async (dir) => { shellSeen.push(dir); return ''; }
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
  app, ipcMain, shell,
  BrowserWindow: function () {}, dialog,
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t }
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
const crypto = require('crypto');
const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export({ type: 'spki', format: 'pem' });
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
  '\n;__exports.createRestoreSnapshot=createRestoreSnapshot;' +
  '\n;__exports.newRestoreOperation=newRestoreOperation;' +
  '\n;__exports.plantRestoreAuditInSnapshot=' +
  'plantRestoreAuditInSnapshot;' +
  '\n;__exports.restoreMarkerFromOperation=' +
  'restoreMarkerFromOperation;' +
  '\n;__exports.completeRestoreLog=completeRestoreLog;' +
  '\n;__exports.prunePreRestoreBackups=prunePreRestoreBackups;' +
  '\n;__exports.recoverInterruptedRestore=recoverInterruptedRestore;' +
  '\n;__exports.restoreIdentityLines=restoreIdentityLines;' +
  '\n;__exports.inspectRestoreCandidate=inspectRestoreCandidate;' +
  '\n;__exports.runAutoBackup=runAutoBackup;' +
  '\n;__exports.backupHasActiveOwner=backupHasActiveOwner;' +
  '\n;__exports.formatLocalDateTimeValue=formatLocalDateTimeValue;');
const Database = require('better-sqlite3');
const call = (channel, ...args) => handlers[channel](null, ...args);

function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('missing function ' + name);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('unbalanced ' + name);
}
const renderer = eval(
  ['localDateString', 'backupStatusInfo', 'backupStatusText',
   'formatLocalDateTime']
    .map((n) => extractFunction(INDEX_HTML, n)).join('\n') +
  '\n;({ backupStatusInfo, backupStatusText, formatLocalDateTime });'
);

(async () => {
  const ownerId = Number(db.prepare(
    `INSERT INTO users (username,display_name,password_hash,role)
     VALUES (?,?,?,'owner')`).run(
    'owner86', 'المالك', __exports.hashPassword('owner86-pass')).lastInsertRowid);
  __exports.setUser({ id: ownerId, username: 'owner86',
    display_name: 'المالك', role: 'owner', permissions_override: null,
    startedAt: new Date(Date.now() - 60000).toISOString() });
  db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('pharmacy_name',?)")
    .run('صيدلية اليوم');
  db.prepare(`INSERT INTO medicines(name,barcode,quantity,purchase_price,selling_price)
    VALUES('دواء 86','86001',10,5,10)`).run();
  db.prepare("INSERT INTO sales(total,created_at) VALUES(10,'2026-12-21 09:30:00')").run();

  async function cloneDb(dest, mutate) {
    await db.backup(dest);
    if (mutate) {
      const other = new Database(dest);
      try { mutate(other); } finally { other.close(); }
    }
    return dest;
  }
  function auditRows(dbPath) {
    const other = new Database(dbPath, { readonly: true });
    try {
      return other.prepare(
        "SELECT username, details FROM audit_log " +
        "WHERE action='backup_restore'").all();
    } finally { other.close(); }
  }
  function traceRows(dbPath) {
    const other = new Database(dbPath, { readonly: true });
    try {
      const table = other.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' " +
        "AND name='restore_trace'").get();
      if (!table) return [];
      return other.prepare('SELECT * FROM restore_trace').all();
    } finally { other.close(); }
  }

  // ---------- 1ب) نسخة أول يوم فارغة بلا مالك ----------
  const backupsDir = path.join(tempDir, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });
  const pad = (n) => String(n).padStart(2, '0');
  const now = new Date();
  const todayStamp = now.getFullYear() + pad(now.getMonth() + 1) +
    pad(now.getDate());
  const emptyTodayName =
    'pharmacy-auto-' + todayStamp + '-000101.db';
  const emptyTodayPath = path.join(backupsDir, emptyTodayName);
  await cloneDb(emptyTodayPath, (other) => {
    other.prepare("UPDATE users SET is_active=0 WHERE role='owner'").run();
  });
  check('empty first-day backup has no active owner',
    __exports.backupHasActiveOwner(emptyTodayPath) === false);
  let listed = call('backup:listAuto');
  const emptyEntry = listed.find((f) => f.name === emptyTodayName);
  check('listAuto flags no-owner backup',
    !!emptyEntry && emptyEntry.hasActiveOwner === false,
    JSON.stringify(emptyEntry));
  check('getStatus last_auto ignores no-owner backup',
    call('backup:getStatus').last_auto === null);
  check('today badge ignores no-owner backup',
    renderer.backupStatusInfo(listed, new Date()).state !== 'today',
    JSON.stringify(renderer.backupStatusInfo(listed, new Date())));

  // بعد إنشاء المالك (القاعدة الحالية فيها مالك) نسخة بدء
  // التشغيل في نفس اليوم لا تُحجب بالفارغة.
  const made = await __exports.runAutoBackup('startup');
  check('startup backup after owner not blocked by empty today',
    made === true);
  listed = call('backup:listAuto');
  const validToday = listed.filter((f) =>
    f.kind === 'auto' && f.hasActiveOwner === true &&
    f.name.includes(todayStamp));
  check('valid today backup exists after owner',
    validToday.length >= 1, JSON.stringify(listed));
  check('today badge now counts valid backup',
    renderer.backupStatusInfo(listed, new Date()).state === 'today');
  check('getStatus last_auto is the valid backup',
    !!call('backup:getStatus').last_auto &&
    call('backup:getStatus').last_auto.name === validToday[0].name);

  // ---------- 2د) أوقات محلية في الحوار والقائمة ----------
  const identity = __exports.restoreIdentityLines(
    validToday[0] ? path.join(backupsDir, validToday[0].name)
      : emptyTodayPath,
    { pharmacyName: 'صيدلية', latestActivityAt: '2026-12-21 09:30:00',
      counts: { medicines: 1, sales: 1, purchases: 0, customers: 0 } },
    false).join('\n');
  check('identity latest activity is local not raw UTC',
    identity.includes('آخر نشاط مسجل: 2026-12-21 11:30') &&
    !identity.includes('09:30'), identity);
  check('identity file mtime local format',
    /تاريخ تعديل الملف: \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(identity),
    identity);
  check('renderer list time local format',
    renderer.formatLocalDateTime('2026-12-21T09:30:00.000Z') ===
      '2026-12-21 11:30',
    renderer.formatLocalDateTime('2026-12-21T09:30:00.000Z'));

  // ---------- 2ز) defaultPath وزر فتح المجلد ----------
  dialogSeen.open = [];
  const restoreResult = await call('backup:restore');
  check('restore dialog opens on backups folder',
    restoreResult.canceled === true &&
    dialogSeen.open.length === 1 &&
    dialogSeen.open[0].defaultPath === backupsDir,
    JSON.stringify(dialogSeen.open));
  const openResult = await call('backup:openFolder');
  check('open backups folder handler opens backups dir',
    openResult.success === true &&
    shellSeen[shellSeen.length - 1] === backupsDir,
    JSON.stringify(shellSeen));

  // ---------- 1أ) فشل قبل الاستبدال: صفر تدقيق ----------
  // صورة كريم/المحاسب: بيانات الحالية كما هي (كمية 37
  // ومبيعات 4,500) والتدقيق مزروع في اللقطة فقط، والعلامة
  // موجودة لكن الاستبدال لم يتم — الإقلاع لا يصنع سجلًا
  // ولا تدقيقًا في الحالية ويمسح العلامة.
  const yesterday = await cloneDb(path.join(tempDir, 'yesterday.db'),
    (other) => {
      other.prepare(
        "UPDATE settings SET value='صيدلية أمس' WHERE key='pharmacy_name'"
      ).run();
    });
  const failDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase86-fail-'));
  const failBackups = path.join(failDir, 'backups');
  fs.mkdirSync(failBackups);
  const failDbPath = path.join(failDir, 'pharmacy.db');
  await cloneDb(failDbPath, (other) => {
    other.prepare(
      "UPDATE medicines SET quantity=37 WHERE barcode='86001'").run();
    other.prepare(
      "UPDATE sales SET total=4500").run();
  });
  const failSnapshot = await __exports.createRestoreSnapshot(
    yesterday, failBackups);
  const failSafety = path.join(
    failBackups, 'pre-restore-20261223-115900.db');
  const failOperation = __exports.newRestoreOperation({
    sourcePath: yesterday, safetyPath: failSafety,
    userId: ownerId, username: 'owner86', emergency: false
  });
  __exports.plantRestoreAuditInSnapshot(failSnapshot, failOperation);
  check('audit planted in snapshot only before replacement',
    auditRows(failSnapshot).length === 1 &&
    auditRows(failDbPath).length === 0);
  fs.writeFileSync(
    path.join(failBackups, 'restore-pending.json'),
    JSON.stringify(
      __exports.restoreMarkerFromOperation(failOperation)));
  currentUserData = failDir;
  const failBoot = __exports.recoverInterruptedRestore();
  const failDb = new Database(failDbPath, { readonly: true });
  const failState = {
    quantity: failDb.prepare(
      "SELECT quantity FROM medicines WHERE barcode='86001'"
    ).get().quantity,
    sales: failDb.prepare(
      'SELECT COALESCE(SUM(total),0) AS t FROM sales').get().t
  };
  failDb.close();
  check('failure before replacement leaves data and zero audit',
    failBoot.state === 'restore-not-completed' &&
    failState.quantity === 37 && failState.sales === 4500 &&
    auditRows(failDbPath).length === 0,
    JSON.stringify(failState));
  // 2.19.28: العلامة تبقى حتى إقرار المستخدم برسالة
  // «الاستعادة لم تكتمل» عند الفتح، ولا سطر سجل.
  check('marker without audit id makes no restore-log',
    !fs.existsSync(path.join(failBackups, 'restore-log.txt')) &&
    fs.existsSync(path.join(failBackups, 'restore-pending.json')));
  fs.unlinkSync(path.join(failBackups, 'restore-pending.json'));

  // فشل زرع التدقيق نفسه يرمي قبل لمس الحالية.
  let plantThrew = false;
  try {
    __exports.plantRestoreAuditInSnapshot(
      path.join(tempDir, 'no-such-snapshot.db'), failOperation);
  } catch (error) { plantThrew = true; }
  check('plant failure throws before touching current',
    plantThrew && auditRows(failDbPath).length === 0);

  // ---------- 1أ) انقطاع بعد الاستبدال وقبل سطر السجل ----------
  const cutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase86-cut-'));
  const cutBackups = path.join(cutDir, 'backups');
  fs.mkdirSync(cutBackups);
  const snapshot = await __exports.createRestoreSnapshot(
    yesterday, cutBackups);
  const safetyPath = path.join(cutBackups, 'pre-restore-20261223-120000.db');
  const operation = __exports.newRestoreOperation({
    sourcePath: yesterday, safetyPath,
    userId: ownerId, username: 'owner86', emergency: false
  });
  __exports.plantRestoreAuditInSnapshot(snapshot, operation);
  // محاكاة الاستبدال ثم انقطاع الكهرباء: اللقطة بصف
  // التدقيق أصبحت القاعدة الحالية، والعلامة موجودة، ولا
  // سطر restore-log بعد.
  const cutDbPath = path.join(cutDir, 'pharmacy.db');
  fs.copyFileSync(snapshot, cutDbPath);
  const cutMarker =
    __exports.restoreMarkerFromOperation(operation);
  fs.writeFileSync(
    path.join(cutBackups, 'restore-pending.json'),
    JSON.stringify(cutMarker));
  check('marker carries id and log line',
    cutMarker.restoreId === operation.restoreId &&
    cutMarker.logLine.includes(operation.restoreId) &&
    cutMarker.logLine.includes(yesterday));
  check('cut state has exactly one audit already',
    auditRows(cutDbPath).length === 1);
  check('cut state has no restore-log yet',
    !fs.existsSync(path.join(cutBackups, 'restore-log.txt')));

  currentUserData = cutDir;
  const recovered = __exports.recoverInterruptedRestore();
  check('boot completes interrupted restore log',
    recovered.state === 'restore-completed', JSON.stringify(recovered));
  const cutAudit = auditRows(cutDbPath);
  check('exactly one audit with who/which/when after boot',
    cutAudit.length === 1 &&
    cutAudit[0].username === 'owner86' &&
    cutAudit[0].details.includes(yesterday) &&
    cutAudit[0].details.includes(operation.restoreId) &&
    cutAudit[0].details.includes('وقت بدء الاستعادة'),
    JSON.stringify(cutAudit));
  const cutLog = fs.readFileSync(
    path.join(cutBackups, 'restore-log.txt'), 'utf8');
  check('boot writes restore-log once with id',
    cutLog.includes('restored from: ' + yesterday) &&
    cutLog.split(operation.restoreId).length === 2, cutLog);
  check('marker removed after completion',
    !fs.existsSync(path.join(cutBackups, 'restore-pending.json')));

  // إقلاع ثانٍ: لا تكرار تدقيق ولا سجل.
  const again = __exports.recoverInterruptedRestore();
  check('second boot does not repeat audit/log',
    again.state === 'none' &&
    auditRows(cutDbPath).length === 1 &&
    fs.readFileSync(path.join(cutBackups, 'restore-log.txt'), 'utf8')
      .split(operation.restoreId).length === 2);

  // ---------- انقطاع أثناء الإكمال نفسه ----------
  // (أ) سطر السجل مكتوب والعلامة باقية: لا تكرار.
  // (ب) سطر ناقص من انقطاع أثناء الإلحاق: يُستبدل بسطر
  // كامل واحد.
  async function partialCase(name, logContent) {
    const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'phase86-' + name + '-'));
    const backups = path.join(dir, 'backups');
    fs.mkdirSync(backups);
    const snap = await __exports.createRestoreSnapshot(
      yesterday, backups);
    const op = __exports.newRestoreOperation({
      sourcePath: yesterday, safetyPath,
      userId: ownerId, username: 'owner86', emergency: false
    });
    __exports.plantRestoreAuditInSnapshot(snap, op);
    const dbPath = path.join(dir, 'pharmacy.db');
    fs.copyFileSync(snap, dbPath);
    const marker = __exports.restoreMarkerFromOperation(op);
    fs.writeFileSync(path.join(backups, 'restore-log.txt'),
      logContent(marker));
    fs.writeFileSync(path.join(backups, 'restore-pending.json'),
      JSON.stringify(marker));
    currentUserData = dir;
    __exports.recoverInterruptedRestore();
    const log = fs.readFileSync(
      path.join(backups, 'restore-log.txt'), 'utf8');
    return { dbPath, backups, op, marker, log };
  }
  const doneLine = await partialCase('done-line',
    (marker) => marker.logLine);
  check('interruption after log line does not duplicate',
    auditRows(doneLine.dbPath).length === 1 &&
    doneLine.log === doneLine.marker.logLine &&
    !fs.existsSync(
      path.join(doneLine.backups, 'restore-pending.json')),
    doneLine.log);
  const tornLine = await partialCase('torn-line',
    // إلحاق انقطع في منتصف المعرف: بادئة مقطوعة من السطر.
    (marker) => marker.logLine.slice(0, marker.logLine.length - 20));
  check('torn log line replaced by one complete line',
    auditRows(tornLine.dbPath).length === 1 &&
    tornLine.log === tornLine.marker.logLine &&
    tornLine.log.split(tornLine.op.restoreId).length === 2,
    tornLine.log);
  const dupLine = await partialCase('dup-line',
    (marker) => marker.logLine + marker.logLine);
  check('duplicated log line deduplicated to one',
    dupLine.log === dupLine.marker.logLine, dupLine.log);

  // ---------- علامة بلا صف تدقيق بالمعرف + جدول قديم ----------
  // قاعدة قديمة فيها restore_trace: يُتجاهل ولا يُحذف ولا
  // يصنع تدقيقًا أو سجلًا، وعلامة بمعرف لا صف له كذلك.
  const oldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase86-old-'));
  const oldBackups = path.join(oldDir, 'backups');
  fs.mkdirSync(oldBackups);
  const oldDbPath = path.join(oldDir, 'pharmacy.db');
  await cloneDb(oldDbPath, (other) => {
    other.exec(
      'CREATE TABLE restore_trace (restore_id TEXT PRIMARY KEY, ' +
      'source_path TEXT, safety_path TEXT, corrupt_path TEXT, ' +
      'user_id INTEGER, username TEXT, emergency INTEGER, ' +
      'started_at TEXT, status TEXT, completed_at TEXT)');
    other.prepare(
      'INSERT INTO restore_trace VALUES (?,?,?,?,?,?,?,?,?,NULL)'
    ).run('a'.repeat(32), '/fake/source.db', null, null, null,
      'قديم', 0, new Date().toISOString(), 'pending');
  });
  const orphanOperation = __exports.newRestoreOperation({
    sourcePath: yesterday, safetyPath: null,
    userId: ownerId, username: 'owner86', emergency: false
  });
  fs.writeFileSync(
    path.join(oldBackups, 'restore-pending.json'),
    JSON.stringify(
      __exports.restoreMarkerFromOperation(orphanOperation)));
  currentUserData = oldDir;
  __exports.recoverInterruptedRestore();
  check('marker without audit row makes no audit or log',
    auditRows(oldDbPath).length === 0 &&
    !fs.existsSync(path.join(oldBackups, 'restore-log.txt')) &&
    fs.existsSync(path.join(oldBackups, 'restore-pending.json')));
  fs.unlinkSync(path.join(oldBackups, 'restore-pending.json'));
  check('legacy restore_trace ignored and untouched',
    traceRows(oldDbPath).length === 1 &&
    traceRows(oldDbPath)[0].status === 'pending');

  // نسخة خارجية فيها تدقيق استعادة قديم: الزرع الجديد
  // يضيف صفًا ثانيًا بمعرفه، فلا يلتبس القديم بالجديد.
  const external = await cloneDb(path.join(tempDir, 'external.db'),
    (other) => {
      other.prepare(
        "INSERT INTO audit_log (user_id, username, action, entity, " +
        "details) VALUES (?, 'owner86', 'backup_restore', 'backup', ?)"
      ).run(ownerId, 'استعادة قديمة — رقم عملية الاستعادة: ' +
        'e'.repeat(32));
    });
  const externalSnapshot = await __exports.createRestoreSnapshot(
    external, backupsDir);
  const genuineOperation = __exports.newRestoreOperation({
    sourcePath: external, safetyPath,
    userId: ownerId, username: 'owner86', emergency: false
  });
  __exports.plantRestoreAuditInSnapshot(
    externalSnapshot, genuineOperation);
  const externalAudit = auditRows(externalSnapshot);
  check('new audit planted beside old with its own id',
    externalAudit.length === 2 &&
    externalAudit.some((row) =>
      row.details.includes(genuineOperation.restoreId)),
    JSON.stringify(externalAudit));

  // ---------- تعافي إقلاع: طوارئ منقطعة ورجوع للأمان ----------
  // طوارئ انقطعت بعد العلامة وقبل التثبيت والقاعدة تالفة:
  // الإقلاع يثبت اللقطة (بتدقيقها) ويكمل السطر مرة واحدة
  // ويحفظ التالفة جانبًا.
  const emergDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'phase86-emerg-'));
  const emergBackups = path.join(emergDir, 'backups');
  fs.mkdirSync(emergBackups);
  const emergSnapshot = await __exports.createRestoreSnapshot(
    yesterday, emergBackups);
  const emergCorrupt = path.join(emergBackups, 'corrupt-planned.db');
  const emergOperation = __exports.newRestoreOperation({
    sourcePath: yesterday, safetyPath: emergSnapshot,
    corruptPath: emergCorrupt, userId: null,
    username: 'استعادة طوارئ', emergency: true
  });
  __exports.plantRestoreAuditInSnapshot(
    emergSnapshot, emergOperation);
  fs.writeFileSync(path.join(emergDir, 'pharmacy.db'), 'TORN');
  fs.writeFileSync(
    path.join(emergBackups, 'restore-pending.json'),
    JSON.stringify(
      __exports.restoreMarkerFromOperation(emergOperation)));
  currentUserData = emergDir;
  const emergBoot = __exports.recoverInterruptedRestore();
  check('interrupted emergency installs snapshot, one audit/log',
    emergBoot.state === 'recovered' &&
    auditRows(path.join(emergDir, 'pharmacy.db')).length === 1 &&
    fs.readFileSync(path.join(emergBackups, 'restore-log.txt'), 'utf8')
      .split(emergOperation.restoreId).length === 2 &&
    fs.readFileSync(emergCorrupt, 'utf8') === 'TORN' &&
    !fs.existsSync(path.join(emergBackups, 'restore-pending.json')) &&
    !fs.existsSync(emergSnapshot),
    JSON.stringify(emergBoot));

  // استعادة عادية انقطعت والقاعدة ممزقة: الإقلاع يرجع
  // لنسخة الأمان، ولا صف تدقيق بالمعرف فيها فلا سطر سجل.
  const rollbackDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'phase86-rollback-'));
  const rollbackBackups = path.join(rollbackDir, 'backups');
  fs.mkdirSync(rollbackBackups);
  const rollbackSafety = path.join(
    rollbackBackups, 'pre-restore-20261223-121500.db');
  await cloneDb(rollbackSafety, null);
  const rollbackOperation = __exports.newRestoreOperation({
    sourcePath: yesterday, safetyPath: rollbackSafety,
    userId: ownerId, username: 'owner86', emergency: false
  });
  fs.writeFileSync(path.join(rollbackDir, 'pharmacy.db'), 'TORN');
  fs.writeFileSync(
    path.join(rollbackBackups, 'restore-pending.json'),
    JSON.stringify(
      __exports.restoreMarkerFromOperation(rollbackOperation)));
  currentUserData = rollbackDir;
  const rollbackBoot = __exports.recoverInterruptedRestore();
  check('rollback to safety makes no audit or log line',
    rollbackBoot.state === 'recovered' &&
    auditRows(path.join(rollbackDir, 'pharmacy.db')).length === 0 &&
    !fs.existsSync(path.join(rollbackBackups, 'restore-log.txt')) &&
    !fs.existsSync(
      path.join(rollbackBackups, 'restore-pending.json')),
    JSON.stringify(rollbackBoot));

  // تعذر إكمال السطر (مساره مجلد): العلامة تبقى، والإقلاع
  // التالي بعد زوال العائق يكمل مرة واحدة بلا تدقيق ثانٍ.
  const blockedDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'phase86-blocked-'));
  const blockedBackups = path.join(blockedDir, 'backups');
  fs.mkdirSync(blockedBackups);
  const blockedSnapshot = await __exports.createRestoreSnapshot(
    yesterday, blockedBackups);
  const blockedOperation = __exports.newRestoreOperation({
    sourcePath: yesterday, safetyPath,
    userId: ownerId, username: 'owner86', emergency: false
  });
  __exports.plantRestoreAuditInSnapshot(
    blockedSnapshot, blockedOperation);
  const blockedDbPath = path.join(blockedDir, 'pharmacy.db');
  fs.copyFileSync(blockedSnapshot, blockedDbPath);
  fs.mkdirSync(path.join(blockedBackups, 'restore-log.txt'));
  fs.writeFileSync(
    path.join(blockedBackups, 'restore-pending.json'),
    JSON.stringify(
      __exports.restoreMarkerFromOperation(blockedOperation)));
  currentUserData = blockedDir;
  __exports.recoverInterruptedRestore();
  check('failed log completion keeps marker for next boot',
    fs.existsSync(path.join(blockedBackups, 'restore-pending.json')) &&
    auditRows(blockedDbPath).length === 1);
  fs.rmdirSync(path.join(blockedBackups, 'restore-log.txt'));
  const blockedRetry = __exports.recoverInterruptedRestore();
  check('next boot completes blocked log once',
    blockedRetry.state === 'restore-completed' &&
    auditRows(blockedDbPath).length === 1 &&
    fs.readFileSync(path.join(blockedBackups, 'restore-log.txt'), 'utf8')
      .split(blockedOperation.restoreId).length === 2 &&
    !fs.existsSync(path.join(blockedBackups, 'restore-pending.json')));

  // ---------- تقليم pre-restore عند إنشاء نسخة الأمان ----------
  const pruneDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'phase86-prune-'));
  const pruneNames = [];
  for (let i = 0; i < 6; i++) {
    const name = 'pre-restore-2026122' + i + '-120000.db';
    const full = path.join(pruneDir, name);
    fs.writeFileSync(full, 'x');
    const when = new Date(Date.now() - (6 - i) * 60000);
    fs.utimesSync(full, when, when);
    pruneNames.push(name);
    // محاكاة إنشاء نسخة أمان ثم فشل الاستعادة كل مرة:
    // التقليم عند الإنشاء يبقي المجموع آخر 3 دائمًا.
    __exports.prunePreRestoreBackups(pruneDir, full);
    const remaining = fs.readdirSync(pruneDir)
      .filter((n) => n.startsWith('pre-restore-'));
    check('failed restores never stack pre-restore above 3 (' + i + ')',
      remaining.length <= 3 && remaining.includes(name),
      remaining.join(','));
  }
  // نسخة العملية الجارية محمية ولو كان وقتها الأقدم.
  const protectedPath = path.join(pruneDir, pruneNames[5]);
  const oldTime = new Date(Date.now() - 86400000);
  fs.utimesSync(protectedPath, oldTime, oldTime);
  for (let i = 0; i < 3; i++) {
    const name = 'pre-restore-20261223-13000' + i + '.db';
    const full = path.join(pruneDir, name);
    fs.writeFileSync(full, 'x');
    const when = new Date(Date.now() - (3 - i) * 60000);
    fs.utimesSync(full, when, when);
  }
  __exports.prunePreRestoreBackups(pruneDir, protectedPath);
  const afterProtected = fs.readdirSync(pruneDir)
    .filter((n) => n.startsWith('pre-restore-'));
  check('current safety backup protected, total stays 3',
    afterProtected.length === 3 &&
    afterProtected.includes(pruneNames[5]),
    afterProtected.join(','));

  // ---------- 1هـ) حرف تحكم في تصدير Excel ----------
  const dirty = 'دواء\u0000\u0007\u000B\u000C\u001Fمهم\tسطر\nجديد';
  const xlsxBuffer = buildXlsx([{
    name: 'أدوية\u0001',
    rows: [[dirty, 'عميل\u0002\u0008'], ['سليم', 12.5]]
  }]);
  const xlsxPath = path.join(tempDir, 'phase86-export.xlsx');
  fs.writeFileSync(xlsxPath, xlsxBuffer);
  console.log('XLSX_PATH=' + xlsxPath);
  const parsed = parseXlsx(xlsxBuffer);
  const firstCell = parsed && parsed[0] && parsed[0][0];
  check('xlsx roundtrip strips control chars, keeps tab/newline',
    firstCell === 'دواءمهم\tسطر\nجديد', JSON.stringify(firstCell));

  console.log(`phase86 node: ${checks - failures}/${checks}`);
  process.exit(failures ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
