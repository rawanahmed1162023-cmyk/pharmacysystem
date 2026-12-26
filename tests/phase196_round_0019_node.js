'use strict';
// جولة 2026-12-26 00:19: فرق شراء الاستيراد يقارن بآخر
// سعر شراء فعلي لا بعمود قديم، وتصحيح الاسم العربي وحد
// النواقص في ملف معاد استيراده يُعلن لا يضيع صامتًا،
// ونسخة صالحة أقدم من 20 ملفًا غير صالح لا تُحجب عن
// حوار الطوارئ، ولقطة قبل الترقية لا تدهس نفسها في نفس
// الثانية، وبقايا restore-tmp تُنظَّف بعد حسم التعافي،
// ووجهة النسخة اليدوية فوق القاعدة الحية تُرفض.
// NODE_PATH=~/workspace/tools/bs3/node_modules node tests/phase196_round_0019_node.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name); }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r0019-'));
let currentUserData = tempDir;
const handlers = {};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 1 }),
  showMessageBoxSync: () => 1,
  showOpenDialogSync: () => null
};
const shell = { openPath: async () => '' };
const app = {
  getPath: () => currentUserData,
  setPath: () => {}, getVersion: () => '2.19.62-test',
  isPackaged: true, on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const ipcMain = {
  handle: (c, fn) => { handlers[c] = fn; }, on: () => {} };
const electronStub = {
  app, ipcMain, shell, BrowserWindow: function () {}, dialog,
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t }
};
const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') return electronStub;
  return originalLoad.apply(this, arguments);
};
const db = require(path.join(REPO, 'database.js'));
let mainWindow = {
  webContents: { on: () => {}, print: (o, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {} };
let dbClosed = false, internalQuit = false, exitConfirmed = false;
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
function extractFn(src, marker) {
  const s = src.indexOf(marker);
  if (s < 0) throw new Error(marker);
  const e = src.indexOf('\n}\n', s);
  return src.slice(s, e + 3);
}
const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export(
  { type: 'spki', format: 'pem' });
const backupHeader = sliceBetween(INDEX_JS,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const preBoot = sliceBetween(INDEX_JS,
  'function emptyDatabaseWithValidBackup()', 'app.whenReady()');
const combined = (backupHeader + '\n' + preBoot + '\n' +
  sliceBetween(INDEX_JS, 'const insertCashbox',
    '// نسخة تلقائية عند بدء التشغيل'))
  .replace('path.join(__dirname,', 'path.join(REPO,')
  .replace(/const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;');
const __exports = {};
const names = ['emptyDatabaseWithValidBackup',
  'takePreUpgradeSnapshotIfNeeded', 'recoverInterruptedRestore',
  'backupDestinationKind', 'hashPassword'];
eval(combined + '\n' + names.map(n =>
  '__exports.' + n + '=' + n + ';').join('\n'));
const E = __exports;

const importFactory = new Function('db', 'readAllSettings',
  'logAudit', 'currentUser', 'hasPermission',
  extractFn(INDEX_JS, 'function validateStripDefinition(') +
  extractFn(INDEX_JS, 'function hasRealMedicineLetterOrNumber(') +
  extractFn(INDEX_JS, 'function cleanMedicineBarcode(') +
  extractFn(INDEX_JS, 'function defaultMinStockFromSettings(') +
  extractFn(INDEX_JS, 'function roundedSellingPriceCents(') +
  extractFn(INDEX_JS, 'function roundedSellingPrice(') +
  extractFn(INDEX_JS, 'function hasMoreThanTwoDecimals(') +
  extractFn(INDEX_JS, 'function validateTabletDefinition(') +
  extractFn(INDEX_JS, 'function assertSingleStripDefinition(') +
  extractFn(INDEX_JS, 'function expandScientificInteger(') +
  extractFn(INDEX_JS, 'function normalizeImportDigits(') +
  extractFn(INDEX_JS, 'function normalizeImportNumberText(') +
  extractFn(INDEX_JS, 'function parseImportNumber(') +
  extractFn(INDEX_JS, 'function sanitizeImportMeta(') +
  extractFn(INDEX_JS, 'function importFileSummary(') +
  extractFn(INDEX_JS, 'function normalizeDirectoryName(') +
  extractFn(INDEX_JS, 'function barcodeZeroNormalized(') +
  extractFn(INDEX_JS, 'function importMedicineRows(') +
  '\nreturn {importMedicineRows};');
const imp = importFactory(db, () => ({ low_stock_default: '10' }),
  () => {}, null, null);

(async () => {
  // بذرة: عمود شراء قديم 30 وآخر شراء فعلي 38.10
  db.prepare(`INSERT INTO users (username, display_name,
    password_hash, role) VALUES ('owner1','المالك',?,'owner')`)
    .run(E.hashPassword('owner1-pass'));
  const medId = db.prepare(`INSERT INTO medicines
    (name, arabic_name, barcode, purchase_price, selling_price,
     min_stock) VALUES ('Panadol Extra','بنادول قديم',
     '0622100000001',30,55.5,7)`).run().lastInsertRowid;
  const supId = db.prepare(
    "INSERT INTO suppliers (name) VALUES ('مورد')")
    .run().lastInsertRowid;
  const purId = db.prepare(`INSERT INTO purchases
    (supplier_id, total, paid_now) VALUES (?,3810,3810)`)
    .run(supId).lastInsertRowid;
  const batchId = db.prepare(`INSERT INTO batches
    (medicine_id, batch_number, quantity, purchase_price,
     selling_price, expiry_date)
    VALUES (?,'B1',100,38.10,55.5,'2028-01-31')`)
    .run(medId).lastInsertRowid;
  db.prepare(`INSERT INTO purchase_items
    (purchase_id, medicine_id, batch_id, quantity,
     purchase_price, selling_price, expiry_date)
    VALUES (?,?,?,100,38.10,55.5,'2028-01-31')`)
    .run(purId, medId, batchId);

  const row = (over) => Object.assign({
    name: 'Panadol Extra', arabic_name: 'بنادول قديم',
    barcode: '0622100000001', purchase_price: 38.10,
    selling_price: 55.5, min_stock: 7
  }, over || {});

  let r = imp.importMedicineRows([row()], 'probe');
  check('reimport own export: no false purchase diff',
    r.purchasePriceDifferences.length === 0);
  check('reimport identical card: no card diff',
    r.cardDifferences.length === 0);

  r = imp.importMedicineRows(
    [row({ purchase_price: 30 })], 'probe');
  check('stale supplier list 30 vs last actual 38.10 announced',
    r.purchasePriceDifferences.length === 1 &&
    r.purchasePriceDifferences[0].existingPurchasePrice === 38.10 &&
    r.purchasePriceDifferences[0].filePurchasePrice === 30);

  r = imp.importMedicineRows([row({
    purchase_price: 40, arabic_name: 'بنادول إكسترا الصح',
    min_stock: 25 })], 'probe');
  check('file 40 announced against 38.10 not old column',
    r.purchasePriceDifferences.length === 1 &&
    r.purchasePriceDifferences[0].existingPurchasePrice === 38.10);
  check('arabic + min_stock correction announced, not applied',
    r.cardDifferences.length === 1 &&
    r.cardDifferences[0].existingArabicName === 'بنادول قديم' &&
    r.cardDifferences[0].fileArabicName ===
      'بنادول إكسترا الصح' &&
    r.cardDifferences[0].existingMinStock === 7 &&
    r.cardDifferences[0].fileMinStock === 25 &&
    db.prepare('SELECT arabic_name, min_stock FROM medicines ' +
      'WHERE id=?').get(medId).min_stock === 7);

  r = imp.importMedicineRows([
    { name: 'New Med', arabic_name: 'دواء أ',
      barcode: '111', purchase_price: 10, selling_price: 15,
      min_stock: 5 },
    { name: 'New Med', arabic_name: 'دواء ب المصحح',
      barcode: '111', purchase_price: 10, selling_price: 15,
      min_stock: 25 }
  ], 'probe');
  check('file duplicate card correction announced',
    r.cardDifferences.length === 1 &&
    r.cardDifferences[0].source === 'file' &&
    r.cardDifferences[0].existingMinStock === 5 &&
    r.cardDifferences[0].fileMinStock === 25 &&
    Boolean(r.cardDifferences[0].fileArabicName));
  // رجوع كريم: أول بلا حد (يدخل بالافتراضي 10) وثانٍ 25
  r = imp.importMedicineRows([
    { name: 'No Min Med', barcode: '222',
      purchase_price: 10, selling_price: 15 },
    { name: 'No Min Med', barcode: '222',
      purchase_price: 10, selling_price: 15, min_stock: 25 }
  ], 'probe');
  check('file duplicate vs effective default min announced',
    r.cardDifferences.length === 1 &&
    r.cardDifferences[0].existingMinStock === 10 &&
    r.cardDifferences[0].fileMinStock === 25);
  r = imp.importMedicineRows([
    { name: 'Default Min Med', barcode: '333',
      purchase_price: 10, selling_price: 15 },
    { name: 'Default Min Med', barcode: '333',
      purchase_price: 10, selling_price: 15, min_stock: 10 }
  ], 'probe');
  check('file duplicate equal to default min: no false diff',
    r.cardDifferences.length === 0);
  check('ui renders card differences on both surfaces',
    (HTML.match(/cardDifferenceLines\(result\)\.forEach/g) || [])
      .length === 2);

  // نسخة صالحة أقدم من 20 غير صالحة
  const goodBackup = path.join(tempDir, 'good.db');
  await db.backup(goodBackup);
  const ud2 = fs.mkdtempSync(path.join(os.tmpdir(), 'r0019-ud2-'));
  fs.mkdirSync(path.join(ud2, 'backups'));
  const now = Date.now();
  for (let i = 0; i < 20; i++) {
    const p = path.join(ud2, 'backups',
      'corrupt-20261226-00' + String(i).padStart(2, '0') + '.db');
    fs.writeFileSync(p, Buffer.alloc(16384, 7));
    fs.utimesSync(p, new Date(now - i * 1000),
      new Date(now - i * 1000));
  }
  const autoOld = path.join(ud2, 'backups',
    'pharmacy-auto-20261220-100000.db');
  fs.copyFileSync(goodBackup, autoOld);
  fs.utimesSync(autoOld, new Date(now - 86400000),
    new Date(now - 86400000));
  currentUserData = ud2;
  check('valid auto older than 20 corrupt still triggers emergency',
    E.emptyDatabaseWithValidBackup() === true);

  // لقطة قبل ترقية مرتين في نفس الثانية لا تدهس
  const ud3 = fs.mkdtempSync(path.join(os.tmpdir(), 'r0019-ud3-'));
  fs.copyFileSync(goodBackup, path.join(ud3, 'pharmacy.db'));
  fs.writeFileSync(path.join(ud3, 'last-opened-version.txt'),
    '2.19.61');
  currentUserData = ud3;
  E.takePreUpgradeSnapshotIfNeeded();
  E.takePreUpgradeSnapshotIfNeeded();
  const snaps = fs.readdirSync(path.join(ud3, 'backups'))
    .filter(n => n.startsWith('pre-upgrade-'));
  check('pre-upgrade snapshot same second keeps both', snaps.length === 2);

  // بقايا restore-tmp تُنظَّف بلا علامة
  fs.writeFileSync(path.join(ud3, 'pharmacy.db.restore-tmp'), 'x');
  fs.writeFileSync(path.join(ud3, 'pharmacy.db.restore-tmp-abc123'), 'x');
  const rec = E.recoverInterruptedRestore();
  check('stale restore-tmp cleaned after recovery settled',
    rec.state === 'none' &&
    !fs.existsSync(path.join(ud3, 'pharmacy.db.restore-tmp')) &&
    !fs.existsSync(path.join(ud3, 'pharmacy.db.restore-tmp-abc123')));

  // وجهة فوق القاعدة الحية
  const dbPath = path.join(ud3, 'pharmacy.db');
  const backupsDir = path.join(ud3, 'backups');
  check('manual destination = live db refused',
    E.backupDestinationKind(dbPath, backupsDir, dbPath)
      .isLiveDatabaseFile === true);
  check('manual destination = live wal refused',
    E.backupDestinationKind(dbPath + '-wal', backupsDir, dbPath)
      .isLiveDatabaseFile === true);
  check('normal destination not live db',
    E.backupDestinationKind(path.join(ud3, 'usb-copy.db'),
      backupsDir, dbPath).isLiveDatabaseFile === false);
  check('cleanup reaches recovered/corrupt resolved returns',
    INDEX_JS.includes("cleanupStaleRestoreTmpFiles();\n" +
      "    return { state: 'recovered' }") &&
    INDEX_JS.includes("cleanupStaleRestoreTmpFiles();\n" +
      "        return { state: 'corrupt-restored' }") &&
    INDEX_JS.includes("cleanupStaleRestoreTmpFiles();\n" +
      "      return { state: 'corrupt-present' }"));
  check('handler throws clear live-db message',
    INDEX_JS.includes('فوق ملف قاعدة'));

  console.log('phase196: ' + (checks - failures) + '/' +
    checks + ' passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
