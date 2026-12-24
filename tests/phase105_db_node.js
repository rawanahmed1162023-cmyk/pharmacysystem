'use strict';
// المرحلة 105: تثبيت/ترقية — فتح قاعدة v1 وترقيتها
// إلى 4 ببياناتها، رفض قاعدة أحدث (v5) بعلامة
// DB_NEWER_VERSION، ولقطة قبل الترقية واحدة مثبتة
// خارج تدوير الـ14 قبل تحميل database.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
const Database = require('better-sqlite3');

// طفل يفتح database.js على userData معطى ويطبع النتيجة
const childScript = `
const path = require('path');
const userData = process.argv[1];
const repo = process.argv[2];
const electronStub = { app: { getPath: () => userData } };
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
try {
  const db = require(path.join(repo, 'database.js'));
  const v = db.pragma('user_version', { simple: true });
  let marker = null;
  try {
    marker = db.prepare(
      "SELECT value FROM settings WHERE key='phase105_marker'"
    ).get();
  } catch (e) {}
  console.log(JSON.stringify({
    ok: true, userVersion: v,
    marker: marker ? marker.value : null
  }));
  db.close();
} catch (error) {
  console.log(JSON.stringify({
    ok: false, code: error.code || null,
    message: error.message
  }));
}
`;
function openDbInChild(userData) {
  const out = execFileSync(
    process.execPath, ['-e', childScript, userData, REPO],
    { encoding: 'utf8', env: process.env }
  );
  return JSON.parse(out.trim().split('\n').pop());
}

// قاعدة v1 ببيانات: تُفتح وتُرقّى إلى 4 وبياناتها باقية
const dir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'phase105-v1-'));
{
  const db = new Database(path.join(dir1, 'pharmacy.db'));
  db.exec(`CREATE TABLE settings (
    key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO settings VALUES ('phase105_marker', 'بيانات v1');`);
  db.pragma('user_version = 1');
  db.close();
}
let res = openDbInChild(dir1);
check('v1 db opens and upgrades to 5',
  res.ok && res.userVersion === 5, JSON.stringify(res));
check('v1 data survives upgrade',
  res.marker === 'بيانات v1', JSON.stringify(res));
res = openDbInChild(dir1);
check('v5 db reopens as 5',
  res.ok && res.userVersion === 5, JSON.stringify(res));

// قاعدة أحدث v6: رفض بعلامة صريحة (إصدار أقدم لا يفتحها)
const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'phase105-v3-'));
{
  const db = new Database(path.join(dir3, 'pharmacy.db'));
  db.exec('CREATE TABLE t (x)');
  db.pragma('user_version = 6');
  db.close();
}
res = openDbInChild(dir3);
check('newer db refused with DB_NEWER_VERSION',
  !res.ok && res.code === 'DB_NEWER_VERSION' &&
  res.message.includes('إصدار أحدث'), JSON.stringify(res));

// لقطة قبل الترقية: استخراج الدوال حرفيًا من index.js
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const snapDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase105-snap-'));
let appVersion = '2.19.29';
const app = {
  getPath: () => snapDir,
  getVersion: () => appVersion
};
let dialogShown = null;
const dialog = {
  showMessageBoxSync: (opts) => { dialogShown = opts; return 0; }
};
const TRAINING_MODE = false;
function backupTimestamp(date) {
  const d = date || new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) +
    '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
}
function inspectDatabaseFile(filePath) {
  const other = new Database(filePath, { readonly: true });
  const integrity = other.pragma('integrity_check', { simple: true });
  other.close();
  return { integrity };
}
function fsyncFile(p) {
  const fd = fs.openSync(p, 'r');
  fs.fsyncSync(fd);
  fs.closeSync(fd);
}
function fsyncDirBestEffort() {}
function removeTempDbFile(p) {
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(p + suffix); } catch (e) {}
  }
}
function writeFileAtomic(dest, data) {
  fs.writeFileSync(dest + '.tmp', data);
  fs.renameSync(dest + '.tmp', dest);
}
function backupFileMtimeMs(p) {
  try { return fs.statSync(p).mtimeMs; } catch (e) { return 0; }
}
const combined = sliceBetween(
  INDEX_JS, '// لقطة قبل الترقية', 'app.whenReady().then');
const __exports = {};
eval(combined +
  '\n;__exports.take = takePreUpgradeSnapshotIfNeeded;' +
  '\n;__exports.mark = markOpenedVersionAndPrunePreUpgrade;');

// قاعدة قائمة بلا علامة (ترقية من قبل الدفعة): لقطة
{
  const db = new Database(path.join(snapDir, 'pharmacy.db'));
  db.pragma('journal_mode = WAL');
  db.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO settings VALUES ('k', 'قبل الترقية');`);
  db.pragma('user_version = 1');
  // معاملة في WAL لم تُدمج بعد: اللقطة تشملها
  db.exec("INSERT INTO settings VALUES ('wal', 'في الذاكرة المؤقتة')");
  db.close();
}
check('snapshot taken on version change (no marker)',
  __exports.take() === true);
let backups = fs.readdirSync(path.join(snapDir, 'backups'));
let preUpgrade = backups.filter(n => n.startsWith('pre-upgrade-'));
check('one pre-upgrade snapshot outside auto rotation naming',
  preUpgrade.length === 1 &&
  !preUpgrade[0].startsWith('pharmacy-auto-'),
  backups.join(','));
{
  const snap = new Database(
    path.join(snapDir, 'backups', preUpgrade[0]),
    { readonly: true });
  const row = snap.prepare(
    "SELECT value FROM settings WHERE key='wal'").get();
  check('snapshot includes WAL data',
    row && row.value === 'في الذاكرة المؤقتة');
  check('snapshot is pre-upgrade state (user_version 1)',
    snap.pragma('user_version', { simple: true }) === 1);
  snap.close();
}
// بعد فتح ناجح: علامة + نفس الإصدار لا لقطة جديدة
__exports.mark();
check('marker written after open',
  fs.readFileSync(
    path.join(snapDir, 'last-opened-version.txt'), 'utf8')
    .trim() === '2.19.29');
check('same version takes no snapshot',
  __exports.take() === true &&
  fs.readdirSync(path.join(snapDir, 'backups'))
    .filter(n => n.startsWith('pre-upgrade-')).length === 1);
// ترقية تالية: لقطة جديدة والتقليم يبقي واحدة
appVersion = '2.19.30';
check('next upgrade snapshots again', __exports.take() === true);
__exports.mark();
preUpgrade = fs.readdirSync(path.join(snapDir, 'backups'))
  .filter(n => n.startsWith('pre-upgrade-'));
check('prune keeps one per version, original preserved',
  preUpgrade.length === 2 &&
  preUpgrade.some(n => n.includes('2.19.29-to-2.19.30')) &&
  preUpgrade.some(n => n.includes('unknown-to-2.19.29')),
  preUpgrade.join(','));
// أول تثبيت بلا قاعدة: لا لقطة ولا حوار
{
  const emptyDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'phase105-empty-'));
  app.getPath = () => emptyDir;
  dialogShown = null;
  check('fresh install no snapshot, proceeds',
    __exports.take() === true && dialogShown === null);
  app.getPath = () => snapDir;
}

console.log(`phase105-db: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
