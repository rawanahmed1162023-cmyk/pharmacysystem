'use strict';
// المرحلة 179: جولة 2026-12-25 16:29 — خارجية النسخة
// اليدوية الموثقة (لا حرف قرص وحده)، اختفاء ملف بعد
// إعادة التسمية، ولصق باركود توأم الدليل بالقائم بلا
// باركود. معالجات ودوال حقيقية من index.js، وحقن نتيجة
// فحص القرص (mock) لأن الفحص الحقيقي Windows فقط.
process.env.TZ = 'Africa/Cairo';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase179-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let saveDialogResult = { canceled: true };
const dialog = {
  showSaveDialog: async () => saveDialogResult,
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 1 }),
  showMessageBoxSync: () => 1,
  showOpenDialogSync: () => null
};
const shell = { openPath: async () => '' };
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.60-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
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
const { buildXlsx, parseXlsx, parseXlsxRows } =
  require(path.join(REPO, 'xlsx.js'));
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export(
  { type: 'spki', format: 'pem' });
const backupHeader = sliceBetween(INDEX_JS,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' +
  sliceBetween(INDEX_JS, 'const insertCashbox',
    '// نسخة تلقائية عند بدء التشغيل'))
  .split('path.join(__dirname,').join('path.join(REPO,')
  .replace(/const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.backupDestinationKind = backupDestinationKind;' +
  '\n;__exports.probeWindowsBackupDisks =' +
  ' probeWindowsBackupDisks;' +
  '\n;__exports.resolveBackupDestination =' +
  ' resolveBackupDestination;' +
  '\n;__exports.createVerifiedBackup = createVerifiedBackup;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

(async () => {
  const ownerId = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES ('owner179', 'المالك', ?, 'owner')`)
    .run(__exports.hashPassword('owner-pass-179')).lastInsertRowid);
  __exports.setUser({
    id: ownerId, username: 'owner179', display_name: 'المالك',
    role: 'owner', permissions_override: null,
    startedAt: new Date().toISOString()
  });

  // ===== تصنيف نقي بحقن فحص القرص =====
  const kind = __exports.backupDestinationKind;
  const winDb = 'C:\\Users\\x\\AppData\\pharmacy.db';
  const winDir = 'C:\\Users\\x\\AppData\\backups';
  const dbDisk0 = { diskNumber: 0, busType: 'NVMe', driveType: 3 };

  const sameDisk = kind('D:\\backup.db', winDir, winDb, {
    dest: { diskNumber: 0, busType: 'NVMe', driveType: 3 },
    db: dbDisk0
  }, 'PHARMACY-PC');
  check('D same DiskNumber not external',
    sameDisk.kind === 'sameOrUnknown' &&
    sameDisk.reason === 'samePhysicalDisk' &&
    sameDisk.external === false, JSON.stringify(sameDisk));

  const flash = kind('E:\\backup.db', winDir, winDb, {
    dest: { diskNumber: 1, busType: 'USB', driveType: 2 },
    db: dbDisk0
  }, 'PHARMACY-PC');
  check('removable flash verified',
    flash.kind === 'externalVerified' &&
    flash.verifiedVia === 'removable' &&
    flash.external === true, JSON.stringify(flash));

  const usbHdd = kind('F:\\backup.db', winDir, winDb, {
    dest: { diskNumber: 2, busType: 'USB', driveType: 3 },
    db: dbDisk0
  }, 'PHARMACY-PC');
  check('USB HDD Fixed+BusType USB verified',
    usbHdd.kind === 'externalVerified' &&
    usbHdd.external === true, JSON.stringify(usbHdd));

  const internal2 = kind('D:\\backup.db', winDir, winDb, {
    dest: { diskNumber: 1, busType: 'SATA', driveType: 3 },
    db: dbDisk0
  }, 'PHARMACY-PC');
  check('second internal disk not verified external',
    internal2.kind === 'internalDifferentDisk' &&
    internal2.external === false, JSON.stringify(internal2));

  const probeFail = kind('E:\\backup.db', winDir, winDb, null,
    'PHARMACY-PC');
  check('probe failure unverified',
    probeFail.kind === 'sameOrUnknown' &&
    probeFail.reason === 'probeUnavailable' &&
    probeFail.external === false, JSON.stringify(probeFail));
  const noPartition = kind('E:\\backup.db', winDir, winDb, {
    dest: { diskNumber: null, busType: null, driveType: null },
    db: dbDisk0
  }, 'PHARMACY-PC');
  check('letter without partition unverified',
    noPartition.kind === 'sameOrUnknown' &&
    noPartition.external === false, JSON.stringify(noPartition));

  check('UNC localhost not external',
    kind('\\\\localhost\\share\\b.db', winDir, winDb, null,
      'PHARMACY-PC').external === false);
  check('UNC own hostname not external',
    kind('\\\\PHARMACY-PC\\share\\b.db', winDir, winDb, null,
      'PHARMACY-PC').external === false);
  const uncOther = kind('\\\\nas\\share\\b.db', winDir, winDb,
    null, 'PHARMACY-PC');
  check('UNC other host verified network',
    uncOther.kind === 'externalVerified' &&
    uncOther.verifiedVia === 'network', JSON.stringify(uncOther));

  // فحص Windows الحقيقي: شكل الاستدعاء وحارس الحرف في
  // المصدر، وعلى غير Windows لا استدعاء أصلًا.
  check('probe source one PowerShell CIM call guarded',
    INDEX_JS.includes('Get-Partition -DriveLetter') &&
    INDEX_JS.includes('Get-Disk -Number') &&
    INDEX_JS.includes('Win32_LogicalDisk') &&
    INDEX_JS.includes('/^[A-Z]$/') &&
    INDEX_JS.includes('windowsHide: true') &&
    INDEX_JS.includes('timeout: 4000'));
  check('probe null off Windows',
    process.platform === 'win32' ||
    __exports.probeWindowsBackupDisks('E:\\b.db', winDb) === null);

  // junction: وجهة عبر رابط لمجلد النسخ تُكشف بالـrealpath
  const backupsDir = path.join(tempDir, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });
  const linkDir = path.join(tempDir, 'flash-link');
  try {
    fs.symlinkSync(backupsDir, linkDir, 'junction');
    const viaLink = __exports.resolveBackupDestination(
      path.join(linkDir, 'b.db'), backupsDir, db.__dbPath);
    check('junction into backups dir detected',
      viaLink.insideBackupDir === true, JSON.stringify(viaLink));
  } catch (error) {
    check('junction into backups dir detected', false,
      error.message);
  }

  // ===== صف تدقيق قديم لا يطفي، والموثقة تطفئ =====
  db.prepare(`
    INSERT INTO audit_log (user_id, username, action, entity, details)
    VALUES (?, 'owner179', 'backup_create', 'backup', ?)`)
    .run(ownerId,
      'نسخة احتياطية يدوية موثقة: D:\\b.db' +
      ' — وجهة خارجية على قرص مختلف');
  let status = call('backup:getStatus');
  check('old phrase keeps external stale',
    status.external_stale === true &&
    status.last_external_backup_at === null,
    JSON.stringify(status));
  check('old phrase guide step not done',
    call('guide:getStatus').backup === false);

  // يدوية حقيقية على نفس الجهاز (مسار بلا حرف قرص هنا):
  // تتم، غير موثقة، والتنبيه قائم، والتدقيق صادق.
  const manualPath = path.join(tempDir, 'manual179.db');
  saveDialogResult = { canceled: false, filePath: manualPath };
  const made = await call('backup:createManual');
  check('manual backup created unverified',
    made.success === true && made.external === false &&
    made.destinationKind === 'sameOrUnknown' &&
    fs.existsSync(manualPath) &&
    fs.statSync(manualPath).size > 0, JSON.stringify(made));
  const manualAudit = one(
    "SELECT details FROM audit_log WHERE action='backup_create' " +
    'ORDER BY id DESC LIMIT 1');
  check('manual audit honest unverified phrase',
    manualAudit.details.includes('ليست خارجية') &&
    !manualAudit.details.includes('وجهة خارجية موثقة'),
    manualAudit.details);
  status = call('backup:getStatus');
  check('unverified manual keeps stale',
    status.external_stale === true, JSON.stringify(status));

  // اسم مجلد يحمل العبارة لا يطفئ: العلامة في الذيل فقط
  db.prepare(`
    INSERT INTO audit_log (user_id, username, action, entity, details)
    VALUES (?, 'owner179', 'backup_create', 'backup', ?)`)
    .run(ownerId,
      'نسخة احتياطية يدوية موثقة: ' +
      'C:\\وجهة خارجية موثقة\\b.db' +
      ' — ليست خارجية: على نفس قرص قاعدة البيانات' +
      ' | خارجية موثقة: لا');
  status = call('backup:getStatus');
  check('folder named verified phrase keeps stale',
    status.external_stale === true &&
    call('guide:getStatus').backup === false,
    JSON.stringify(status));

  // UNC بعنوان IP الجهاز نفسه ليست خارجية، وبجهاز آخر موثقة
  const uncSelfIp = kind('\\\\192.168.1.10\\share\\b.db',
    'C:\\app\\backups', 'C:\\app\\pharmacy.db',
    null, 'pharmacy-pc', ['192.168.1.10', 'fe80::1']);
  check('UNC own LAN IP not external',
    uncSelfIp.external === false &&
    uncSelfIp.kind === 'sameOrUnknown', JSON.stringify(uncSelfIp));
  const uncOtherIp = kind('\\\\192.168.1.99\\share\\b.db',
    'C:\\app\\backups', 'C:\\app\\pharmacy.db',
    null, 'pharmacy-pc', ['192.168.1.10']);
  check('UNC other LAN IP verified external',
    uncOtherIp.external === true &&
    uncOtherIp.kind === 'externalVerified',
    JSON.stringify(uncOtherIp));

  db.prepare(`
    INSERT INTO audit_log (user_id, username, action, entity, details)
    VALUES (?, 'owner179', 'backup_create', 'backup', ?)`)
    .run(ownerId,
      'نسخة احتياطية يدوية موثقة: E:\\b.db' +
      ' — وجهة خارجية موثقة على وسيط قابل للإزالة' +
      ' | خارجية موثقة: نعم');
  status = call('backup:getStatus');
  check('verified phrase clears stale',
    status.external_stale === false &&
    !!status.last_external_backup_at, JSON.stringify(status));
  check('verified phrase guide step done',
    call('guide:getStatus').backup === true);

  // رسائل الواجهة لكل حالة بلا «اخرج الفلاشة» للداخلي
  check('html messages per destination kind',
    INDEX_HTML.includes("result.destinationKind === 'externalVerified'") &&
    INDEX_HTML.includes("result.destinationKind === 'internalDifferentDisk'") &&
    INDEX_HTML.includes('قرص داخلي تاني جوه الجهاز') &&
    INDEX_HTML.includes('تنبيه الخارجية لسه قائم'));

  // ===== اختفاء ملف بعد rename لا نجاح =====
  const vanishPath = path.join(tempDir, 'vanish179.db');
  const realRename = fs.renameSync;
  let vanishError = null;
  fs.renameSync = (from, to) => {
    realRename(from, to);
    if (to === vanishPath) fs.unlinkSync(to);
  };
  try {
    await __exports.createVerifiedBackup(vanishPath);
  } catch (error) {
    vanishError = error;
  } finally {
    fs.renameSync = realRename;
  }
  check('file vanishing after rename is error not success',
    !!vanishError &&
    vanishError.message.includes('اختفت النسخة') &&
    !fs.existsSync(vanishPath),
    vanishError && vanishError.message);

  // ===== باركود توأم يُلصق بالقائم بلا باركود =====
  const med = call('medicines:add', {
    name: 'Twin179 Med', selling_price: 80, min_stock: 5
  });
  const supplier = call('suppliers:add', { name: 'مورد 179' });
  call('treasury:addManual', {
    direction: 'in', amount: 5000, notes: 'عهدة 179'
  });
  call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: med.id, quantity: 10,
      batchNumber: 'B179', expiryDate: '2028-01-01',
      purchasePrice: 40, sellingPrice: 80 }]
  });
  const before = one(
    'SELECT barcode, selling_price FROM medicines WHERE id=?',
    med.id);
  const stockBefore = one(
    'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
    'WHERE medicine_id=?', med.id).q;
  const imported = call('medicines:import', [{
    name: 'twin179  med', barcode: '622179000001',
    selling_price: 999
  }]);
  const after = one(
    'SELECT barcode, selling_price FROM medicines WHERE id=?',
    med.id);
  check('twin barcode attached, price/stock untouched',
    imported.inserted === 0 && imported.skipped === 1 &&
    imported.barcodeAttachedCount === 1 &&
    imported.skippedDetails[0].barcodeAttachedTo.medicineId ===
      med.id &&
    before.barcode === null &&
    after.barcode === '622179000001' &&
    after.selling_price === 80 &&
    one('SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
      'WHERE medicine_id=?', med.id).q === stockBefore,
    JSON.stringify(imported.barcodesAttached));

  // باركود مستخدم لصنف آخر لا يُسرق لتوأم بلا باركود
  const other = call('medicines:add', {
    name: 'Other179 Med', barcode: '622179000002',
    selling_price: 60, min_stock: 5
  });
  const med2 = call('medicines:add', {
    name: 'Twin179 Second', selling_price: 70, min_stock: 5
  });
  const imported2 = call('medicines:import', [{
    name: 'Twin179 Second', barcode: '622179000002',
    selling_price: 70
  }]);
  check('barcode owned by another medicine not stolen',
    imported2.barcodeAttachedCount === 0 &&
    one('SELECT barcode FROM medicines WHERE id=?', med2.id)
      .barcode === null &&
    one('SELECT barcode FROM medicines WHERE id=?', other.id)
      .barcode === '622179000002',
    JSON.stringify(imported2.skippedDetails));


  // ===== ب) أول تقفيل ببداية صريحة بعد بيع الصباحي =====
  // صباحي فيزا 200 وكاش 300، مسائي فيزا 50 وكاش 100.
  // الدرج قبلها: عهدة 5,000 − شراء كاش 400 = 4,600،
  // فالمعدود 5,000 فرقه صفر، وختم الفيزا 250 لا 50.
  const stamp = (msAgo) => new Date(Date.now() - msAgo)
    .toISOString().slice(0, 19).replace('T', ' ');
  const isoAgo = (msAgo) => new Date(Date.now() - msAgo)
    .toISOString();
  const HOUR = 3600000;
  const seedSale = (cash, card, msAgo) => {
    const at = stamp(msAgo);
    db.prepare(`
      INSERT INTO sales (total, paid_cash, paid_card,
        created_by, created_at)
      VALUES (?, ?, ?, ?, ?)`)
      .run(cash + card, cash, card, ownerId, at);
    db.prepare(`
      INSERT INTO cashbox_transactions
        (direction, source, amount, created_by, created_at)
      VALUES ('in', 'sale', ?, ?, ?)`)
      .run(cash, ownerId, at);
    return at;
  };
  const morningStamp = seedSale(300, 200, 6 * HOUR);
  seedSale(100, 50, 2 * HOUR);
  const firstClose = call('reports:closeShift', {
    counted: 5000, from: isoAgo(3 * HOUR)
  });
  check('first explicit-from close seals morning+evening visa 250',
    firstClose.card_total === 250 &&
    firstClose.variance === 0 &&
    firstClose.period_from ===
      new Date(morningStamp.replace(' ', 'T') + 'Z')
        .toISOString(),
    JSON.stringify(firstClose));

  // بداية قبل أول حركة كما هي (إعادة ضبط بذرة الاختبار)
  db.prepare('DELETE FROM shift_closings').run();
  const earlyFrom = isoAgo(7 * HOUR);
  const earlyClose = call('reports:closeShift', {
    counted: 5000, from: earlyFrom
  });
  check('explicit start before first movement unchanged',
    earlyClose.period_from === earlyFrom &&
    earlyClose.card_total === 250,
    JSON.stringify(earlyClose));

  // افتراضي بلا بداية لا يتغير: من أول حركة، ختم 250
  db.prepare('DELETE FROM shift_closings').run();
  const defaultClose = call('reports:closeShift', {
    counted: 5000
  });
  check('default no-from close unchanged seals 250',
    defaultClose.card_total === 250 &&
    defaultClose.variance === 0,
    JSON.stringify(defaultClose));

  // بعد تسوية لا يتغير: تسوية بين الصباحي والمسائي
  // تقطع، فختم ما بعدها 50 وحده ولا يُعاد ختم الصباحي
  db.prepare('DELETE FROM shift_closings').run();
  db.prepare(`
    INSERT INTO owner_settlements
      (amount_cents, expected_cents, created_by, username,
       created_at)
    VALUES (0, 0, ?, 'owner179', ?)`)
    .run(ownerId, isoAgo(4 * HOUR));
  // الدرج بعد التسوية: عهدة/شراء اليوم 4,600 + مسائي
  // 100 = 4,700؛ المهم ختم الفيزا 50 وحده.
  const afterSettlement = call('reports:closeShift', {
    counted: 4700, from: isoAgo(3 * HOUR)
  });
  check('after settlement morning visa not resealed',
    afterSettlement.card_total === 50 &&
    afterSettlement.expected === 4700 &&
    afterSettlement.variance === 0,
    JSON.stringify(afterSettlement));
  db.prepare('DELETE FROM owner_settlements').run();
  db.prepare('DELETE FROM shift_closings').run();

  // ===== أ) تقفيل فترة منتهية بمعدود «دلوقتي» =====
  // الاثنين متوقع 5,000، الثلاثاء بيع كاش 500 فالدرج
  // 5,500: تقفيل الاثنين بمعدود الآن بلا تأكيد يُرفض،
  // وبالتأكيد بمعدود 5,000 يبقى متوقع الثلاثاء 5,500.
  db.prepare('DELETE FROM cashbox_transactions').run();
  db.prepare('DELETE FROM sales').run();
  const seedCash = (amount, msAgo) => db.prepare(`
    INSERT INTO cashbox_transactions
      (direction, source, amount, created_by, created_at)
    VALUES ('in', 'sale', ?, ?, ?)`)
    .run(amount, ownerId, stamp(msAgo));
  seedCash(5000, 48 * HOUR);
  seedCash(500, 24 * HOUR);
  let pastError = null;
  try {
    call('reports:closeShift', {
      counted: 5500,
      from: isoAgo(49 * HOUR), to: isoAgo(36 * HOUR)
    });
  } catch (error) { pastError = error; }
  check('past period counted-now refused without confirmation',
    !!pastError &&
    pastError.message.includes(
      'صافي حركات الدرج بعد نهاية الفترة +500.00') &&
    pastError.message.includes('المعدود عدّ وقت نهاية الفترة') &&
    one('SELECT COUNT(*) AS c FROM shift_closings').c === 0,
    pastError && pastError.message);
  const mondayClose = call('reports:closeShift', {
    counted: 5000,
    from: isoAgo(49 * HOUR), to: isoAgo(36 * HOUR),
    countedAtPeriodEnd: true
  });
  check('past period confirmed counted-at-end accepted',
    mondayClose.expected === 5000 &&
    mondayClose.variance === 0, JSON.stringify(mondayClose));
  const tuesdayClose = call('reports:closeShift', {
    counted: 5500, from: isoAgo(36 * HOUR)
  });
  check('next period expected 5500 not 6000, innocent clear',
    tuesdayClose.expected === 5500 &&
    tuesdayClose.variance === 0,
    JSON.stringify(tuesdayClose));

  // فترة انتهت من 30 دقيقة وحركة بعدها تُسأل أيضًا
  db.prepare('DELETE FROM shift_closings').run();
  db.prepare('DELETE FROM cashbox_transactions').run();
  seedCash(1000, 2 * HOUR);
  seedCash(100, 10 * 60000);
  let halfHourError = null;
  try {
    call('reports:closeShift', {
      counted: 1100,
      from: isoAgo(3 * HOUR), to: isoAgo(30 * 60000)
    });
  } catch (error) { halfHourError = error; }
  check('period ended 30min ago with later movement asked',
    !!halfHourError &&
    halfHourError.message.includes(
      'صافي حركات الدرج بعد نهاية الفترة +100.00'),
    halfHourError && halfHourError.message);
  const halfHourClose = call('reports:closeShift', {
    counted: 1000,
    from: isoAgo(3 * HOUR), to: isoAgo(30 * 60000),
    countedAtPeriodEnd: true
  });
  check('30min past period confirmed accepted variance 0',
    halfHourClose.expected === 1000 &&
    halfHourClose.variance === 0,
    JSON.stringify(halfHourClose));

  // واجهة السؤال بصافي ما بعد الفترة والتوجيه لدلوقتي
  check('html asks with post-period net, directs to close now',
    INDEX_HTML.includes('countedAtPeriodEnd') &&
    INDEX_HTML.includes('اقفل حتى الآن') &&
    INDEX_HTML.includes('بدل الفترة المنتهية') &&
    !INDEX_HTML.includes('خلصت من بدري (وردية منسية؟)'));

  console.log('phase179: ' + (checks - failures) + '/' + checks);
  if (failures) process.exit(1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
