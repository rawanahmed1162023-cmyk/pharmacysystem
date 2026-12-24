// المرحلة 97 (2.19.28): دفعة انقطاع الكهرباء 1 و2 و3 —
// تعميم إعادة استعمال المفتاح المعلّق لكل العمليات الدائمة
// مع مسح/تحذير عند تعارض الخادم، مصالحة صامتة عند الدخول
// تمسح المسجل فقط، ترحيل expense_movements في معاملة واحدة
// مع إصلاح جدول فارغ متضرر بلا ازدواج، ورسالة استعادة
// منقطعة قبل الاستبدال والعلامة باقية حتى الإقرار.
'use strict';
const fs = require('fs');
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

fs.mkdirSync(path.join(REPO, '.tmp-test'), { recursive: true });
const tempDir = fs.mkdtempSync(path.join(REPO, '.tmp-test', 'phase97-'));
const handlers = {};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 1 }),
  showMessageBoxSync: () => 1,
  showOpenDialogSync: () => null
};
const app = {
  getPath: () => tempDir, setPath: () => {},
  getVersion: () => 'test', isPackaged: true, on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, dialog,
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  shell: { openPath: async () => '' },
  BrowserWindow: function () {},
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
let db = require(path.join(REPO, 'database.js'));
const Database = require('better-sqlite3');

function extractFunction(src, name) {
  let start = src.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('missing function ' + name);
  if (src.slice(Math.max(0, start - 6), start) === 'async ') start -= 6;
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

// ---------- واجهة: مفاتيح معلقة ----------
const storageData = new Map();
const localStorageStub = {
  get length() { return storageData.size; },
  key: (i) => [...storageData.keys()][i] ?? null,
  getItem: (k) => storageData.has(k) ? storageData.get(k) : null,
  setItem: (k, v) => storageData.set(k, String(v)),
  removeItem: (k) => storageData.delete(k)
};
const window = { localStorage: localStorageStub, crypto: require('crypto') };
let reconcileResponse = { recorded: [] };
const alertsSeen = [];
global.alert = (text) => alertsSeen.push(String(text));
const api = {
  reconcileAttempts: async () => reconcileResponse
};
const ui = eval(
  'const pendingAttemptKeys = {};\n' +
  ['attemptIdentityCents', 'canonicalAttemptItems',
   'attemptIdentityPayload', 'attemptKeyFor', 'clearAttemptKey',
   'durableAttemptHash', 'durableAttemptFingerprint',
   'legacyDurableAttemptFingerprint', 'durableAttemptKeyFor',
   'clearDurableAttemptKey', 'handleAttemptConflict',
   'reconcilePendingAttemptKeys']
    .map((n) => extractFunction(INDEX_HTML, n)).join('\n') +
  '\n;({ durableAttemptKeyFor, clearDurableAttemptKey,' +
  ' handleAttemptConflict, reconcilePendingAttemptKeys });'
);

(async () => {
  // دفعة عميل 400 من دين 1000 تمت وانقطع الرد؛ إعادة
  // الإدخال بلا ملاحظة تستعمل المفتاح نفسه فلا تتكرر.
  storageData.set('bershama-pending-attempt:customer-payment',
    JSON.stringify({ fingerprint: 'old', key: 'customer-payment-K1' }));
  check('customer payment re-entry without note reuses saved key',
    ui.durableAttemptKeyFor('customer-payment',
      { customerId: 1, amount: 400, paymentMethod: 'cash', notes: '' }) ===
      'customer-payment-K1');
  storageData.set('bershama-pending-attempt:expense-add',
    JSON.stringify({ fingerprint: 'old', key: 'expense-add-K2' }));
  check('expense re-entry different method reuses saved key',
    ui.durableAttemptKeyFor('expense-add',
      { title: 'إيجار', amount: 3000, category: 'rent', notes: '',
        payment_method: 'instapay' }) === 'expense-add-K2');
  storageData.set('bershama-pending-attempt:treasury-manual',
    JSON.stringify({ fingerprint: 'old', key: 'treasury-K3' }));
  check('treasury re-entry different note reuses saved key',
    ui.durableAttemptKeyFor('treasury-manual',
      { direction: 'out', amount: 500, notes: 'بيان آخر' }) ===
      'treasury-K3');
  storageData.set('bershama-pending-attempt:supplier-payment',
    JSON.stringify({ fingerprint: 'old', key: 'supplier-K4' }));
  check('supplier payment re-entry reuses saved key',
    ui.durableAttemptKeyFor('supplier-payment',
      { supplierId: 2, amount: 15000, paymentMethod: 'card', notes: '' }) ===
      'supplier-K4');

  // تعارض الخادم: مسح + تحذير؛ خطأ آخر لا يمسح.
  const warning = ui.handleAttemptConflict('customer-payment',
    new Error('مفتاح محاولة العملية مستخدم لطلب مختلف؛ أعد فتح العملية'));
  check('conflict clears pending key',
    !storageData.has('bershama-pending-attempt:customer-payment'));
  check('conflict warning tells to review record first',
    !!warning && warning.includes('راجع السجل أولًا') &&
    warning.includes('عملية جديدة'), warning);
  check('non-conflict error returns null and keeps key',
    ui.handleAttemptConflict('expense-add', new Error('مبلغ غير صحيح')) === null &&
    storageData.has('bershama-pending-attempt:expense-add'));

  // مصالحة عند الدخول: المسجل يُمسح، غير المسجل يبقى.
  reconcileResponse = { recorded: ['expense-add-K2'] };
  await ui.reconcilePendingAttemptKeys();
  check('reconcile clears recorded key (month-later rent not swallowed)',
    !storageData.has('bershama-pending-attempt:expense-add'));
  check('reconcile alerts naming recorded operation (Karim gate)',
    alertsSeen.length === 1 && alertsSeen[0].includes('مصروف') &&
    alertsSeen[0].includes('لا تعيد إدخالها'),
    JSON.stringify(alertsSeen));
  // مدخل تخزين تالف لا يجهض مصالحة الباقي.
  storageData.set('bershama-pending-attempt:sale', '{corrupt');
  storageData.set('bershama-pending-attempt:expense-add',
    JSON.stringify({ fingerprint: 'x', key: 'expense-add-K9' }));
  reconcileResponse = { recorded: ['expense-add-K9'] };
  await ui.reconcilePendingAttemptKeys();
  check('corrupt storage entry does not abort reconcile',
    !storageData.has('bershama-pending-attempt:expense-add'));
  storageData.delete('bershama-pending-attempt:sale');
  check('reconcile keeps unrecorded key for protected re-entry',
    storageData.has('bershama-pending-attempt:treasury-manual') &&
    storageData.has('bershama-pending-attempt:supplier-payment'));

  // ---------- خادم: attempts:reconcile ----------
  let loggedIn = true;
  const requireLogin = () => {
    if (!loggedIn) throw new Error('سجل الدخول أولًا');
    return { id: 1, username: 'owner' };
  };
  const ipcMain = electronStub.ipcMain;
  const handlerSlice = INDEX_JS.slice(
    INDEX_JS.indexOf("ipcMain.handle('attempts:reconcile'"),
    INDEX_JS.indexOf("ipcMain.handle('auth:setupOwner'"));
  eval(handlerSlice);
  db.prepare(`INSERT INTO completed_attempt_requests
    (attempt_key, scope, actor_id, fingerprint, result_json)
    VALUES ('expense-add-K2','expense_add',1,'{}','{"success":true}')`).run();
  const rec = handlers['attempts:reconcile'](null,
    { keys: ['expense-add-K2', 'treasury-K3', '', 42, 'x'.repeat(200)] });
  check('server reconcile returns only recorded keys',
    JSON.stringify(rec.recorded) === JSON.stringify(['expense-add-K2']),
    JSON.stringify(rec));
  loggedIn = false;
  let threw = false;
  try { handlers['attempts:reconcile'](null, { keys: ['expense-add-K2'] }); }
  catch (e) { threw = true; }
  check('server reconcile requires login', threw);
  loggedIn = true;
  check('server reconcile empty keys safe',
    handlers['attempts:reconcile'](null, {}).recorded.length === 0);

  // ---------- ترحيل المصروفات: إصلاح متضرر بلا ازدواج ----------
  const expenseId = Number(db.prepare(
    `INSERT INTO expenses (title, amount, category, payment_method)
     VALUES ('إيجار قديم', 20000, 'rent', 'cash')`).run().lastInsertRowid);
  db.prepare(`INSERT INTO cashbox_transactions
    (direction, source, reference_id, amount, notes, created_at)
    VALUES ('out','expense',?,20000,'إيجار','2026-11-01 10:00:00')`)
    .run(expenseId);
  // محاكاة قاعدة تضررت: جدول موجود فارغ وبنود في الخزينة.
  db.prepare('DELETE FROM expense_movements').run();
  db.close();
  delete require.cache[require.resolve(path.join(REPO, 'database.js'))];
  db = require(path.join(REPO, 'database.js'));
  let movements = db.prepare(
    'SELECT * FROM expense_movements WHERE expense_id = ?').all(expenseId);
  check('damaged empty movements table repaired from cashbox',
    movements.length === 1 && movements[0].amount === 20000 &&
    movements[0].direction === 'out' &&
    movements[0].created_at === '2026-11-01 10:00:00',
    JSON.stringify(movements));
  // إعادة فتح ثانية: لا ازدواج.
  db.close();
  delete require.cache[require.resolve(path.join(REPO, 'database.js'))];
  db = require(path.join(REPO, 'database.js'));
  movements = db.prepare(
    'SELECT * FROM expense_movements WHERE expense_id = ?').all(expenseId);
  check('repair does not duplicate on next open', movements.length === 1);

  // ---------- استعادة منقطعة قبل الاستبدال ----------
  const restoreFns = [
    'formatLocalDateTimeValue', 'removeTempDbFile', 'plantRestoreAudit',
    'restoreLogLine', 'hasRestoreAudit', 'completeRestoreLog',
    'fsyncFile', 'fsyncDirBestEffort', 'writeFileAtomic',
    'moveDatabaseAside', 'recoverInterruptedRestore'
  ];
  const validateRestoreCandidate = () => {};
  const inspectDatabaseFile = () => ({});
  const assertRestoreFreeSpace = () => {};
  const backupTimestamp = () => '20261223-230000';
  const restore = eval(
    restoreFns.map((n) => extractFunction(INDEX_JS, n)).join('\n') +
    '\n;({ recoverInterruptedRestore });'
  );
  const backupsDir = path.join(tempDir, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });
  const markerPath = path.join(backupsDir, 'restore-pending.json');
  fs.writeFileSync(markerPath, JSON.stringify({
    restoreId: 'deadbeef97', at: new Date().toISOString(),
    sourcePath: 'backup.db', safetyPath: null, corruptPath: null,
    userId: 1, username: 'owner', emergency: false,
    logLine: 'x | restore-id: deadbeef97\n'
  }));
  let recovery = restore.recoverInterruptedRestore();
  check('interrupted-before-replace restore reported not completed',
    recovery.state === 'restore-not-completed', JSON.stringify(recovery));
  check('marker kept until user acknowledges message',
    fs.existsSync(markerPath));
  // استعادة تمت فعلًا (صف تدقيق بالمعرف): إكمال ومسح.
  db.prepare(`INSERT INTO audit_log (user_id, username, action, entity, details)
    VALUES (1,'owner','backup_restore','backup','رقم عملية الاستعادة: deadbeef97')`).run();
  recovery = restore.recoverInterruptedRestore();
  check('completed restore completes log and clears marker',
    recovery.state === 'restore-completed' && !fs.existsSync(markerPath),
    JSON.stringify(recovery));
  check('restore log line written once',
    fs.readFileSync(path.join(backupsDir, 'restore-log.txt'), 'utf8')
      .split('deadbeef97').length - 1 === 1);
  check('no marker means none',
    restore.recoverInterruptedRestore().state === 'none');

  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
  console.log(`phase97 node: ${checks - failures}/${checks}`);
  if (failures) process.exit(1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
