'use strict';

// =============================================================
// المرحلة 23 (الإصدار 2.4.1): النسخة الاحتياطية التلقائية
// الدورية كل 12 ساعة أثناء التشغيل — بطارية Node بدوال
// الإنتاج الحقيقية من index.js (runAutoBackup وأخواتها مقصوصة
// من الملف نفسه) وقاعدة database.js الحقيقية:
//  A) إطلاقان دوريان في اليوم نفسه = ملفان مستقلان سليمان،
//     والثاني لا يحذف الأول ولا يستبدله (ولو في الثانية نفسها).
//  B) سلامة النسخ الدورية بفحص الإنتاج نفسه + صياغة التدقيق.
//  C) التقليم يحتفظ بأحدث 14 نسخة تلقائية فقط ولا يمس نسخ
//     الأمان قبل الاستعادة ولا النسخ اليدوية.
//  D) سلوك الفتح والإغلاق لم يتغير: الفتح يتخطى مع وجود نسخة
//     اليوم السليمة، والإغلاق يستبدل نسخ اليوم بنسخة واحدة.
//  F) إطلاق دوري بعد إغلاق القاعدة = لا شيء يحدث ولا انهيار.
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
// spawn كما في index.js الحقيقي: inspectBackupFile تفحص
// في عملية وليدة، وبلاها يسقط السائق صامتًا للبديل
// المتزامن فلا تُختبر الآلية الجديدة أصلًا.
const { spawn } = require('child_process');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL: ' + name + (detail !== undefined ? ' :: ' + detail : ''));
  }
}

// --- Electron stub --------------------------------------------
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase23-'));

const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.4.1-test' },
  ipcMain: { handle: () => {} },
  BrowserWindow: function () {},
  dialog: {
    showSaveDialog: async () => ({ canceled: true }),
    showOpenDialog: async () => ({ canceled: true, filePaths: [] })
  },
  shell: {}
};

const moduleAny = module;
const originalLoad = moduleAny.constructor._load;
moduleAny.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return electronStub;
  }
  return originalLoad.call(this, request, parent, isMain);
};

// شريحة النسخ في index.js تبدأ بعد سطر require الخاص بها،
// فتُعرَّف Database هنا في نطاق السائق كما في phase22.
const Database = require('better-sqlite3');
const db = require(path.join(REPO, 'database.js'));

const ownerUser = { id: 1, username: 'owner', display_name: 'المالك', role: 'owner' };
let currentUser = ownerUser;
let dbClosed = false;
const mainWindow = null;
const app = electronStub.app;
const dialog = electronStub.dialog;
const ipcMain = electronStub.ipcMain;

function requireAnyPermission() {}
function requirePermission() {
  return ownerUser;
}

function sliceBetween(startMarker, endMarker) {
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) {
    throw new Error('start marker not found: ' + startMarker);
  }
  const end = INDEX_JS.indexOf(endMarker, start + startMarker.length);
  if (end < 0) {
    throw new Error('end marker not found: ' + endMarker);
  }
  return INDEX_JS.slice(start, end);
}

const combined =
  // writesFrozenReason/assertNotFrozen خارج شرائح هذا
  // السائق وكاتبو التدقيق داخلها ينادونهما (عفن مرحلة).
  'let writesFrozenReason = null;\n' +
  sliceBetween('function assertNotFrozen()',
    'function refreshSessionReadOnly') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function normalizeDirectoryName',
    '// مفتاح باركود قانوني') +
  sliceBetween('// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
    '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====') +
  sliceBetween('function backupsDir()', "ipcMain.handle('data:exportAll'");

const exported = {};
const __exports = exported;
const TRAINING_MODE = false;
eval(
  combined +
  '\n;__exports.runAutoBackup = runAutoBackup;' +
  '\n__exports.pruneAutoBackups = pruneAutoBackups;' +
  '\n__exports.autoBackupFiles = autoBackupFiles;' +
  '\n__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n__exports.inspectBackupFile = inspectBackupFile;' +
  '\n__exports.closeDatabase = closeDatabase;' +
  '\n__exports.backupsDir = backupsDir;'
);

db.prepare(
  'INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)'
).run('owner', 'المالك', 'scrypt:aa:bb', 'owner');

async function main() {
  const { runAutoBackup, pruneAutoBackups, autoBackupFiles,
    inspectBackupFile, closeDatabase, backupsDir } = exported;

  const dir = backupsDir();
  const todayPrefix = (() => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return 'pharmacy-auto-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
  })();

  // ===== A) إطلاقان دوريان: ملفان مستقلان =====
  const first = await runAutoBackup('interval');
  check('first interval backup succeeds', first === true);
  const afterFirst = autoBackupFiles(dir);
  check('one auto backup after the first interval firing', afterFirst.length === 1,
    JSON.stringify(afterFirst.map((f) => f.name)));
  const firstName = afterFirst.length ? afterFirst[0].name : null;
  check('interval backup carries today\'s date', !!firstName && firstName.startsWith(todayPrefix),
    String(firstName));

  const second = await runAutoBackup('interval');
  check('second interval backup succeeds', second === true);
  const afterSecond = autoBackupFiles(dir);
  check('two distinct auto backups after the second firing', afterSecond.length === 2,
    JSON.stringify(afterSecond.map((f) => f.name)));
  check('the two interval backups have distinct names',
    afterSecond.length === 2 && afterSecond[0].name !== afterSecond[1].name,
    JSON.stringify(afterSecond.map((f) => f.name)));
  check('the first interval backup was not deleted or replaced',
    !!firstName && afterSecond.some((f) => f.name === firstName));

  // ===== B) السلامة والتدقيق =====
  for (const file of afterSecond) {
    let info = null;
    try {
      info = await inspectBackupFile(file.fullPath);
    } catch (error) {
      info = null;
    }
    check('interval backup passes integrity inspection: ' + file.name,
      !!info && info.integrity === 'ok',
      info ? String(info.integrity) : 'inspect threw');
    // الآلية الجديدة فعلًا لا بديلها المتزامن: النتيجة
    // جاءت من العملية الوليدة.
    check('interval backup inspected in child process: ' + file.name,
      !!info && info.viaChildProcess === true,
      info ? String(info.viaChildProcess) : 'inspect threw');
  }

  const auditRows = db.prepare(
    "SELECT details FROM audit_log WHERE action = 'backup_auto'"
  ).all();
  check('interval backups are audit-logged with the periodic wording',
    auditRows.some((row) => String(row.details || '').includes('دورية كل 12 ساعة')),
    JSON.stringify(auditRows.map((r) => r.details)));

  // ===== C) التقليم: أحدث 14 فقط =====
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'phase23-prune-'));
  for (let d = 1; d <= 16; d++) {
    const name = 'pharmacy-auto-202612' + String(d).padStart(2, '0') + '-000000.db';
    fs.writeFileSync(path.join(scratch, name), '');
  }
  fs.writeFileSync(path.join(scratch, 'pre-restore-20261205-010000.db'), '');
  fs.writeFileSync(path.join(scratch, 'pharmacy-backup-20261205-1200.db'), '');

  pruneAutoBackups(scratch);

  const remaining = fs.readdirSync(scratch).sort();
  const remainingAuto = remaining.filter((n) => n.startsWith('pharmacy-auto-'));
  check('pruning keeps exactly the newest 14 auto backups', remainingAuto.length === 14,
    remainingAuto.join(','));
  check('pruning deletes the two oldest auto backups',
    !remaining.includes('pharmacy-auto-20261201-000000.db') &&
    !remaining.includes('pharmacy-auto-20261202-000000.db'));
  check('pruning keeps the newest auto backup',
    remaining.includes('pharmacy-auto-20261216-000000.db'));
  check('pruning never touches pre-restore safety backups',
    remaining.includes('pre-restore-20261205-010000.db'));
  check('pruning never touches manual backups',
    remaining.includes('pharmacy-backup-20261205-1200.db'));

  // ===== D) الفتح والإغلاق كما كانا =====
  const countBeforeStartup = autoBackupFiles(dir).length;
  const startupResult = await runAutoBackup('startup');
  check('startup still skips when today\'s valid backup exists', startupResult === false);
  check('startup skip created and deleted nothing',
    autoBackupFiles(dir).length === countBeforeStartup);

  const shutdownResult = await runAutoBackup('shutdown');
  check('shutdown backup succeeds', shutdownResult === true);
  const afterShutdown = autoBackupFiles(dir);
  check('shutdown still replaces today\'s backups with exactly one',
    afterShutdown.length === 1,
    JSON.stringify(afterShutdown.map((f) => f.name)));

  // ===== F) بعد إغلاق القاعدة: صمت تام =====
  closeDatabase();
  check('closeDatabase marks the connection closed', dbClosed === true);
  const listingBefore = fs.readdirSync(dir).sort().join('|');
  const lateInterval = await runAutoBackup('interval');
  check('interval firing after DB close is a no-op (returns false)', lateInterval === false);
  const lateStartup = await runAutoBackup('startup');
  check('startup call after DB close is a no-op (returns false)', lateStartup === false);
  const listingAfter = fs.readdirSync(dir).sort().join('|');
  check('no files created or removed after DB close (no .tmp leftovers either)',
    listingBefore === listingAfter,
    'before=' + listingBefore + ' after=' + listingAfter);

  console.log('RESULT checks=' + checks + ' failures=' + failures);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.log('DRIVER ERROR: ' + (error && error.stack ? error.stack : String(error)));
  console.log('RESULT checks=' + checks + ' failures=' + (failures + 1));
  process.exit(1);
});
