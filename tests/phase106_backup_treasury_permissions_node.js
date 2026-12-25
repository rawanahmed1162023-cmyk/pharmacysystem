'use strict';
// المرحلة 106 (داخل 2.19.28): دفعات النسخ 2057 والدرج
// 2127 والصلاحيات 2157 — معالجات حقيقية: تصنيف وجهة
// اليدوية، backup:manage للمالك فقط، فرق جنيهات الاستعادة
// والمصالحة، تثبيت أقدم pre-restore وتقليم corrupt،
// تداخل محلي، سجل تقفيلات الكاشير، تسمية تسوية،
// users:list في وضع القراءة.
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
  }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase106-'));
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
  getVersion: () => '2.19.28-test',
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
  '\n;__exports.setReadOnly = (v) => { sessionReadOnly = v; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.permissionsForUser = permissionsForUser;' +
  '\n;__exports.backupDestinationKind = backupDestinationKind;' +
  '\n;__exports.inspectRestoreCandidate = inspectRestoreCandidate;' +
  '\n;__exports.currentRestoreIdentity = currentRestoreIdentity;' +
  '\n;__exports.restoreIdentityLines = restoreIdentityLines;' +
  '\n;__exports.restoreReconciliationPayload =' +
  ' restoreReconciliationPayload;' +
  '\n;__exports.writeRestoreReconciliation =' +
  ' writeRestoreReconciliation;' +
  '\n;__exports.prunePreRestoreBackups = prunePreRestoreBackups;' +
  '\n;__exports.pruneCorruptBackups = pruneCorruptBackups;');
const Database = require('better-sqlite3');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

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
  ['localDateString', 'formatLocalDateTime',
   'externalBackupAgeText']
    .map((n) => extractFunction(INDEX_HTML, n)).join('\n') +
  '\n;({ externalBackupAgeText });');

(async () => {
  const ownerId = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role)
    VALUES ('owner106', 'المالك', ?, 'owner')`)
    .run(__exports.hashPassword('owner-pass-106')).lastInsertRowid);
  const cashierId = Number(db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role,
      permissions_override)
    VALUES ('cashier106', 'كاشير', ?, 'morning', ?)`)
    .run(__exports.hashPassword('cashier-pass-106'),
      JSON.stringify({ add: ['backup:manage'], remove: [] }))
    .lastInsertRowid);
  const owner = {
    id: ownerId, username: 'owner106', display_name: 'المالك',
    role: 'owner', permissions_override: null,
    startedAt: new Date(Date.now() - 3600000).toISOString()
  };
  const cashier = {
    id: cashierId, username: 'cashier106', display_name: 'كاشير',
    role: 'morning',
    permissions_override: JSON.stringify(
      { add: ['backup:manage'], remove: [] }),
    startedAt: new Date().toISOString()
  };
  db.prepare(
    "INSERT OR REPLACE INTO settings (key, value) " +
    "VALUES ('pharmacy_name', 'صيدلية النور')").run();

  // backup:manage غير قابلة للمنح ولو مكتوبة في تجاوز قديم
  const cashierRow = one('SELECT * FROM users WHERE id = ?', cashierId);
  check('legacy backup grant not effective',
    !__exports.permissionsForUser(cashierRow)
      .includes('backup:manage'));
  __exports.setUser({ ...cashier });
  let rejected = false;
  try { call('backup:listAuto'); } catch (error) {
    rejected = /غير مسموحة/.test(error.message);
  }
  check('cashier with legacy grant cannot list backups', rejected);
  __exports.setUser({ ...owner });
  call('users:setPermissions', {
    id: cashierId, add: ['backup:manage', 'audit:view'], remove: [],
    salaryVisibilityAcknowledged: true
  });
  const override = JSON.parse(
    one('SELECT permissions_override AS o FROM users WHERE id = ?',
      cashierId).o);
  check('setPermissions does not save backup grant',
    !override.add.includes('backup:manage') &&
    override.add.includes('audit:view'),
    JSON.stringify(override));

  // users:list قراءة خالصة في وضع قراءة الترخيص
  __exports.setReadOnly(true);
  let listed = null;
  try { listed = call('users:list'); } catch (error) { /* يفشل الفحص */ }
  check('users:list works in license read-only',
    Array.isArray(listed) && listed.length >= 2);
  __exports.setReadOnly(false);

  // تصنيف الوجهة بصيغ Windows وUNC
  const kind = __exports.backupDestinationKind;
  const winDb = 'C:\\Users\\x\\AppData\\pharmacy.db';
  const winDir = 'C:\\Users\\x\\AppData\\backups';
  // حرف مختلف وحده لا يوثق خارجية (جولة 16:29): بلا
  // فحص قرص فهي غير موثقة، والموثقة بفحص وسيط قابل
  // للإزالة أو UNC لجهاز آخر فقط.
  check('different letter unprobed not external',
    kind('E:\\pharmacy-backup.db', winDir, winDb).external === false &&
    kind('E:\\pharmacy-backup.db', winDir, winDb).kind ===
      'sameOrUnknown');
  check('removable flash verified external',
    kind('E:\\pharmacy-backup.db', winDir, winDb, {
      dest: { diskNumber: 1, busType: 'USB', driveType: 2 },
      db: { diskNumber: 0, busType: 'NVMe', driveType: 3 }
    }).external === true);
  check('desktop same drive not external',
    kind('C:\\Users\\x\\Desktop\\b.db', winDir, winDb)
      .external === false);
  check('inside backups dir flagged',
    kind(winDir + '\\pre-restore-20261223-010101.db', winDir, winDb)
      .insideBackupDir === true);
  check('UNC other host verified external',
    kind('\\\\nas\\share\\b.db', winDir, winDb, null,
      'PHARMACY-PC').external === true);
  check('UNC localhost not external',
    kind('\\\\localhost\\share\\b.db', winDir, winDb, null,
      'PHARMACY-PC').external === false);

  // يدوية داخل مجلد النسخ مرفوضة ولا تدهس قائمًا
  const backupsDir = path.join(tempDir, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });
  const safetyPath = path.join(
    backupsDir, 'pre-restore-20261223-010101.db');
  fs.writeFileSync(safetyPath, 'original-safety');
  saveDialogResult = { canceled: false, filePath: safetyPath };
  let insideRejected = false;
  try { await call('backup:createManual'); } catch (error) {
    insideRejected = /جوه مجلد النسخ/.test(error.message);
  }
  check('manual inside backups dir rejected', insideRejected);
  check('existing safety file untouched',
    fs.readFileSync(safetyPath, 'utf8') === 'original-safety');

  // يدوية على نفس القرص لا تطفئ تنبيه الخارجية
  const sameDrivePath = path.join(tempDir, 'manual-same.db');
  saveDialogResult = { canceled: false, filePath: sameDrivePath };
  const made = await call('backup:createManual');
  check('same-drive manual created not external',
    made.success === true && made.external === false,
    JSON.stringify(made));
  let status = call('backup:getStatus');
  check('same-drive manual keeps external stale',
    status.external_stale === true &&
    status.last_external_backup_at === null &&
    !!status.last_manual_backup_at,
    JSON.stringify(status));
  // صف قديم بعبارة «قرص مختلف» لا يطفي التنبيه (قد يكون
  // قسم D على نفس القرص)، والموثقة الجديدة وحدها تطفئه.
  db.prepare(
    "UPDATE audit_log SET details = details || " +
    "' — وجهة خارجية على قرص مختلف' " +
    "WHERE action = 'backup_create'").run();
  status = call('backup:getStatus');
  check('old different-disk phrase does not clear stale',
    status.external_stale === true &&
    status.last_external_backup_at === null,
    JSON.stringify(status));
  db.prepare(
    "UPDATE audit_log SET details = details || " +
    "' — وجهة خارجية موثقة على وسيط قابل للإزالة' " +
    "WHERE action = 'backup_create'").run();
  status = call('backup:getStatus');
  check('external manual clears stale',
    status.external_stale === false &&
    !!status.last_external_backup_at,
    JSON.stringify(status));
  check('badge age text today',
    renderer.externalBackupAgeText(status, new Date())
      .includes('النهاردة'));
  check('badge age text none',
    renderer.externalBackupAgeText({}, new Date())
      .includes('لا توجد نسخة خارجية'));

  // ===== فرق جنيهات الاستعادة =====
  // حالة النسخة: درج 2000، دين عميل 3000، مستحق مورد 9000،
  // فيزا 4500، آخر فاتورة 1
  const customerId = Number(db.prepare(
    "INSERT INTO customers (name, phone) VALUES ('عميل', '0100')")
    .run().lastInsertRowid);
  const supplierId = Number(db.prepare(
    "INSERT INTO suppliers (name) VALUES ('مورد')")
    .run().lastInsertRowid);
  db.prepare(`
    INSERT INTO sales (id, total, paid_cash, paid_card,
      customer_id, deferred_amount)
    VALUES (1, 18500, 11000, 4500, ?, 3000)`).run(customerId);
  db.prepare(`
    INSERT INTO purchases (id, supplier_id, total, paid_now,
      payment_method)
    VALUES (1, ?, 9000, 0, 'cash')`).run(supplierId);
  db.prepare(`
    INSERT INTO cashbox_transactions
      (direction, source, amount, notes)
    VALUES ('in', 'manual', 2000, 'رصيد افتتاحي')`).run();

  const candidatePath = path.join(tempDir, 'candidate.db');
  await db.backup(candidatePath);
  const cand = new Database(candidatePath);
  cand.prepare(
    "UPDATE settings SET value = 'صيدلية تانية' " +
    "WHERE key = 'pharmacy_name'").run();
  cand.prepare(
    'UPDATE users SET is_active = 0 WHERE id = ?').run(cashierId);
  cand.close();

  // ما بعد النسخة في الحالية: درج +5450، تحصيل دين 1200،
  // سداد مورد 6000، فيزا +500، فاتورة جديدة رقم 2
  db.prepare(`
    INSERT INTO cashbox_transactions
      (direction, source, amount, notes)
    VALUES ('in', 'sale', 5450, 'بيع بعد النسخة')`).run();
  db.prepare(`
    INSERT INTO customer_payments
      (customer_id, amount, payment_method)
    VALUES (?, 1200, 'cash')`).run(customerId);
  db.prepare(`
    INSERT INTO supplier_payments
      (supplier_id, amount, payment_method)
    VALUES (?, 6000, 'cash')`).run(supplierId);
  db.prepare(`
    INSERT INTO sales (id, total, paid_cash, paid_card)
    VALUES (2, 500, 0, 500)`).run();

  const info = __exports.inspectRestoreCandidate(candidatePath);
  const current = __exports.currentRestoreIdentity();
  check('candidate drawer 2000',
    info.financial.drawer_cents === 200000,
    JSON.stringify(info.financial));
  check('current drawer 7450',
    current.financial.drawer_cents === 745000,
    JSON.stringify(current.financial));
  check('candidate debts 3000 current 1800',
    info.financial.debts_cents === 300000 &&
    current.financial.debts_cents === 180000);
  check('candidate payables 9000 current 3000',
    info.financial.payables_cents === 900000 &&
    current.financial.payables_cents === 300000);
  check('candidate card 4500 current 5000',
    info.financial.card_cents === 450000 &&
    current.financial.card_cents === 500000);
  check('last sale ids 1 vs 2',
    info.financial.last_sale_id === 1 &&
    current.financial.last_sale_id === 2);
  const lines = __exports.restoreIdentityLines(
    candidatePath, info, false, current).join('\n');
  check('identity shows drawer diff -5450',
    lines.includes('الدرج: الحالي 7450.00') &&
    lines.includes('الفرق بعد الاستعادة -5450.00'), lines);
  check('identity shows debts and payables diffs',
    lines.includes('ديون العملاء المستحقة') &&
    lines.includes('+1200.00') &&
    lines.includes('مستحقات الموردين') &&
    lines.includes('+6000.00'), lines);
  check('identity warns different pharmacy loudly',
    lines.includes('نسخة صيدلية تانية') &&
    lines.includes('صيدلية تانية') &&
    lines.includes('صيدلية النور'), lines);
  check('identity lists returning users incl disabled',
    lines.includes('المستخدمون اللي هيرجعوا') &&
    lines.includes('cashier106') &&
    lines.includes('معطّل'), lines);

  // نسخة أقدم بلا جداول لاحقة: الهوية المالية لا تنكسر
  const oldPath = path.join(tempDir, 'old-candidate.db');
  await db.backup(oldPath);
  const oldDb = new Database(oldPath);
  oldDb.pragma('foreign_keys = OFF');
  for (const table of ['shift_closings', 'owner_settlements',
      'expense_movements', 'supplier_payments']) {
    oldDb.exec('DROP TABLE IF EXISTS ' + table);
  }
  oldDb.close();
  const oldInfo = __exports.inspectRestoreCandidate(oldPath);
  check('old candidate financial snapshot survives missing tables',
    !!oldInfo.financial &&
    Number.isFinite(oldInfo.financial.drawer_cents) &&
    Number.isFinite(oldInfo.financial.payables_cents),
    JSON.stringify(oldInfo.financial));

  // مصالحة: لا تعرض بلا صف تدقيق الاستعادة بمعرفها
  const payload = __exports.restoreReconciliationPayload(
    info, current, candidatePath, 'restore106test', false);
  __exports.writeRestoreReconciliation(backupsDir, payload);
  check('reconciliation hidden before planted audit',
    call('backup:getRestoreReconciliation') === null);
  __exports.writeRestoreReconciliation(backupsDir, payload);
  db.prepare(`
    INSERT INTO audit_log (user_id, username, action, entity, details)
    VALUES (?, 'owner106', 'backup_restore', 'backup', ?)`)
    .run(ownerId, 'استعادة — رقم عملية الاستعادة: restore106test');
  const shown = call('backup:getRestoreReconciliation');
  check('reconciliation shown after planted audit',
    !!shown && shown.candidate.financial.drawer_cents === 200000 &&
    shown.current.financial.drawer_cents === 745000,
    JSON.stringify(shown));
  call('backup:dismissRestoreReconciliation');
  check('reconciliation dismissed',
    call('backup:getRestoreReconciliation') === null);

  // ===== محفظة وإنستا باي في فرق الاستعادة =====
  // بطارية المحاسب: نسخة ثم بيع محفظة 1000 وتحصيل إنستا
  // باي 500 بعدها — الفرق لازم يظهر غير صفري لكل وسيلة
  // في التأكيد وحزمة المصالحة، لا يختفي صامتًا.
  const candidate2Path = path.join(tempDir, 'candidate2.db');
  await db.backup(candidate2Path);
  db.prepare(`
    INSERT INTO sales (total, paid_cash, paid_card, paid_wallet)
    VALUES (1000, 0, 0, 1000)`).run();
  db.prepare(`
    INSERT INTO customer_payments
      (customer_id, amount, payment_method)
    VALUES (?, 500, 'instapay')`).run(customerId);
  const info2 = __exports.inspectRestoreCandidate(candidate2Path);
  const current2 = __exports.currentRestoreIdentity();
  check('candidate wallet/instapay zero before post movements',
    info2.financial.wallet_cents === 0 &&
    info2.financial.instapay_cents === 0,
    JSON.stringify(info2.financial));
  check('current wallet 1000 instapay 500 after backup',
    current2.financial.wallet_cents === 100000 &&
    current2.financial.instapay_cents === 50000,
    JSON.stringify(current2.financial));
  const lines2 = __exports.restoreIdentityLines(
    candidate2Path, info2, false, current2).join('\n');
  check('identity shows wallet diff -1000',
    lines2.includes('صافي المحفظة الإلكترونية التراكمي') &&
    lines2.includes('الحالي 1000.00') &&
    lines2.includes('الفرق بعد الاستعادة -1000.00'), lines2);
  check('identity shows instapay diff -500',
    lines2.includes('صافي إنستا باي التراكمي') &&
    lines2.includes('الحالي 500.00') &&
    lines2.includes('الفرق بعد الاستعادة -500.00'), lines2);
  const payload2 = __exports.restoreReconciliationPayload(
    info2, current2, candidate2Path, 'restore106wallet', false);
  check('reconciliation payload carries wallet/instapay',
    payload2.candidate.financial.wallet_cents === 0 &&
    payload2.current.financial.wallet_cents === 100000 &&
    payload2.candidate.financial.instapay_cents === 0 &&
    payload2.current.financial.instapay_cents === 50000,
    JSON.stringify(payload2));

  // كل مصادر الوسيلتين بنفس منطق الفيزا: بيع وتحصيل داخل،
  // مرتجع بيع وشراء وسداد مورد ومصروف خارج، فائض مرتجع
  // شراء ومصروف راجع داخل. محفظة: 1000 +2000+300-100
  // -400-250+150-80+30 = 2650. إنستا: 500 +700+200-50
  // -300-100+60-40+10 = 980.
  const seedMethod = (method, sale, collect, saleRefund,
    purchase, supplierPay, purchaseRefund, expenseOut,
    expenseIn) => {
    db.prepare(
      'INSERT INTO sales (total, paid_' + method + ') ' +
      'VALUES (?, ?)').run(sale, sale);
    db.prepare(`
      INSERT INTO customer_payments
        (customer_id, amount, payment_method)
      VALUES (?, ?, ?)`).run(customerId, collect, method);
    db.prepare(
      'INSERT INTO sale_returns (sale_id, total_refund, ' +
      method + '_refund) VALUES (1, ?, ?)')
      .run(saleRefund, saleRefund);
    db.prepare(`
      INSERT INTO purchases
        (supplier_id, total, paid_now, payment_method)
      VALUES (?, ?, ?, ?)`)
      .run(supplierId, purchase, purchase, method);
    db.prepare(`
      INSERT INTO supplier_payments
        (supplier_id, amount, payment_method)
      VALUES (?, ?, ?)`).run(supplierId, supplierPay, method);
    db.prepare(
      'INSERT INTO purchase_returns (purchase_id, ' +
      'total_refund, ' + method + '_refund) ' +
      'VALUES (1, ?, ?)').run(purchaseRefund, purchaseRefund);
    db.prepare(`
      INSERT INTO expense_movements
        (expense_id, direction, amount, payment_method)
      VALUES (1, 'out', ?, ?)`).run(expenseOut, method);
    db.prepare(`
      INSERT INTO expense_movements
        (expense_id, direction, amount, payment_method)
      VALUES (1, 'in', ?, ?)`).run(expenseIn, method);
  };
  seedMethod('wallet', 2000, 300, 100, 400, 250, 150, 80, 30);
  seedMethod('instapay', 700, 200, 50, 300, 100, 60, 40, 10);
  const candidate3Path = path.join(tempDir, 'candidate3.db');
  await db.backup(candidate3Path);
  // بعد النسخة: سداد مورد محفظة 650 وبيع إنستا 520
  db.prepare(`
    INSERT INTO supplier_payments
      (supplier_id, amount, payment_method)
    VALUES (?, 650, 'wallet')`).run(supplierId);
  db.prepare(`
    INSERT INTO sales (total, paid_instapay)
    VALUES (520, 520)`).run();
  const info3 = __exports.inspectRestoreCandidate(candidate3Path);
  const current3 = __exports.currentRestoreIdentity();
  check('all-sources candidate wallet 2650 instapay 980',
    info3.financial.wallet_cents === 265000 &&
    info3.financial.instapay_cents === 98000,
    JSON.stringify(info3.financial));
  check('all-sources current wallet 2000 instapay 1500',
    current3.financial.wallet_cents === 200000 &&
    current3.financial.instapay_cents === 150000,
    JSON.stringify(current3.financial));
  const lines3 = __exports.restoreIdentityLines(
    candidate3Path, info3, false, current3).join('\n');
  check('identity wallet diff +650 instapay diff -520',
    lines3.includes('الفرق بعد الاستعادة +650.00') &&
    lines3.includes('الفرق بعد الاستعادة -520.00'), lines3);

  // حزمة/لقطة أقدم بلا مفاتيح المحفظة وإنستا: صفر لا NaN
  const oldFinancial = {
    drawer_cents: 0, debts_cents: 0, payables_cents: 0,
    card_cents: 0, last_sale_id: 0, users: []
  };
  const oldLines = __exports.restoreIdentityLines(
    candidate3Path,
    { pharmacyName: '', latestActivityAt: null, counts: {},
      financial: oldFinancial },
    false,
    { pharmacyName: '', financial: oldFinancial }).join('\n');
  check('old snapshot without wallet keys shows zero not NaN',
    oldLines.includes('صافي المحفظة الإلكترونية التراكمي') &&
    oldLines.includes('صافي إنستا باي التراكمي') &&
    !oldLines.includes('NaN'), oldLines);

  // تثبيت أقدم pre-restore وتقليم corrupt
  const pruneDir = path.join(tempDir, 'prune');
  fs.mkdirSync(pruneDir, { recursive: true });
  const names = [];
  for (let i = 1; i <= 5; i++) {
    const name = 'pre-restore-2026122' + i + '-010101.db';
    const file = path.join(pruneDir, name);
    fs.writeFileSync(file, 'x' + i);
    const when = new Date(2026, 11, 20 + i);
    fs.utimesSync(file, when, when);
    names.push(name);
  }
  __exports.prunePreRestoreBackups(
    pruneDir, path.join(pruneDir, names[4]));
  let kept = fs.readdirSync(pruneDir).sort();
  check('oldest pre-restore pinned, newest kept, total 3',
    kept.length === 3 && kept.includes(names[0]) &&
    kept.includes(names[4]) && kept.includes(names[3]),
    kept.join(','));
  for (let i = 6; i <= 8; i++) {
    const name = 'pre-restore-2026122' + i + '-010101.db';
    const file = path.join(pruneDir, name);
    fs.writeFileSync(file, 'x' + i);
    const when = new Date(2026, 11, 20 + i);
    fs.utimesSync(file, when, when);
    __exports.prunePreRestoreBackups(pruneDir, file);
  }
  kept = fs.readdirSync(pruneDir);
  check('panic restores never evict oldest',
    kept.includes(names[0]) && kept.length === 3, kept.join(','));

  for (let i = 1; i <= 4; i++) {
    const file = path.join(
      pruneDir, 'corrupt-2026122' + i + '-010101.db');
    fs.writeFileSync(file, 'c' + i);
    fs.writeFileSync(file + '-wal', 'w');
    const when = new Date(2026, 11, 20 + i);
    fs.utimesSync(file, when, when);
  }
  __exports.pruneCorruptBackups(pruneDir);
  const corrupts = fs.readdirSync(pruneDir)
    .filter((n) => n.startsWith('corrupt-') && n.endsWith('.db'));
  check('corrupt pruned to newest two with sidecars',
    corrupts.length === 2 &&
    !fs.existsSync(path.join(
      pruneDir, 'corrupt-20261221-010101.db-wal')),
    corrupts.join(','));

  // ===== درج: تداخل محلي وسجل الكاشير وتسمية التسوية =====
  __exports.setUser({ ...owner });
  const close1 = call('reports:closeShift', {
    counted: 7450, countedAtPeriodEnd: true,
    from: '2026-12-23T06:00:00.000Z',
    to: '2026-12-23T14:00:00.000Z'
  });
  check('owner closing saved', close1.id > 0, JSON.stringify(close1));
  let overlapError = '';
  try {
    call('reports:closeShift', {
      counted: 7450,
      from: '2026-12-23T07:00:00.000Z',
      to: '2026-12-23T15:00:00.000Z'
    });
  } catch (error) { overlapError = error.message; }
  check('overlap message local Cairo time not ISO',
    overlapError.includes('2026-12-23 08:00') &&
    overlapError.includes('2026-12-23 16:00') &&
    !overlapError.includes('T06:00'),
    overlapError);

  __exports.setUser({ ...cashier });
  const close2 = call('reports:closeShift', {
    counted: 7450, countedAtPeriodEnd: true,
    from: '2026-12-23T14:00:00.000Z',
    to: '2026-12-23T22:00:00.000Z'
  });
  check('cashier closing saved', close2.id > 0);
  const cashierClosings = call('reports:getShiftClosings', {});
  // قرار أحمد 2026-12-25: الورديتان تكملان على فلوس
  // بعض والتقفيل في الآخر، فسجل التقفيلات ظاهر لكل
  // حساب (ختم فلوس الورديتين) لا تقفيلاته وحده.
  check('cashier sees shared closing chain',
    cashierClosings.length === 2 &&
    cashierClosings.some((row) => row.user_id === cashierId) &&
    cashierClosings.some((row) => row.user_id === ownerId),
    JSON.stringify(cashierClosings));
  __exports.setUser({ ...owner });
  const ownerClosings = call('reports:getShiftClosings', {});
  check('owner sees all closings', ownerClosings.length === 2);

  db.prepare(`
    INSERT INTO cashbox_transactions
      (direction, source, amount, notes)
    VALUES ('out', 'owner_settlement', 100, 'تسوية')`).run();
  const txs = call('treasury:getTransactions', 200);
  const settlementTx = txs.find(
    (tx) => tx.source === 'owner_settlement');
  check('settlement source labelled Arabic server-side',
    settlementTx &&
    settlementTx.source_label === 'تسوية المالك واستلام الدرج',
    JSON.stringify(settlementTx));

  console.log('phase106 node: ' +
    (checks - failures) + '/' + checks);
  if (failures) process.exit(1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
