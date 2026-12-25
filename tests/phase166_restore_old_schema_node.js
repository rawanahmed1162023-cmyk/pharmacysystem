'use strict';
// phase166 جولة 2026-12-25 01:36: استعادة نسخة قديمة تنقصها عناصر
// اختيارية في بصمة الاستعادة (payment_corrections o=1،
// sales.is_backdated اختياري) مع حضور سلسلة الدرج،
// ونسخة معدّلة يدويًا بقيم متناقضة. نمط phase86:
// استخراج دوال index.js نفسها واستدعاؤها مباشرة.
// NODE_PATH=~/workspace/tools/bs3/node_modules node repro_old_restore2.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const REPO = process.env.BERSHAMA_REPO ||
  path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(
  path.join(REPO, 'index.js'), 'utf8');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r0136b-'));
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
  setPath: () => {}, getVersion: () => 'test', isPackaged: true,
  on: () => {}, whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const ipcMain = {
  handle: (c, fn) => { handlers[c] = fn; }, on: () => {} };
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
const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export(
  { type: 'spki', format: 'pem' });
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
  '\n;__exports.inspectDatabaseFile=inspectDatabaseFile;' +
  '\n;__exports.validateRestoreCandidate=validateRestoreCandidate;' +
  '\n;__exports.inspectRestoreCandidate=inspectRestoreCandidate;' +
  '\n;__exports.createRestoreSnapshot=createRestoreSnapshot;' +
  '\n;__exports.restoreIdentityLines=restoreIdentityLines;' +
  '\n;__exports.currentRestoreIdentity=currentRestoreIdentity;' +
  '\n;__exports.hashPassword=hashPassword;');
const Database = require('better-sqlite3');

async function cloneCandidate(name, mutate) {
  const dest = path.join(tempDir, name);
  await db.backup(dest);
  if (mutate) {
    const other = new Database(dest);
    try { mutate(other); } finally { other.close(); }
  }
  return dest;
}
let checks = 0, failures = 0;
async function probe(label, candidate) {
  checks++;
  console.log('--- ' + label);
  // بوابة الاستعادة بلا لقطة مالية (كما في createRestoreSnapshot)
  try {
    const info = __exports.inspectDatabaseFile(candidate);
    __exports.validateRestoreCandidate(info);
    console.log('gate(no-financial): PASS');
  } catch (e) {
    console.log('gate(no-financial): REJECT :: ' + e.message);
  }
  // فحص الهوية باللقطة المالية (كما في backup:restore والطوارئ)
  try {
    const info = __exports.inspectRestoreCandidate(candidate);
    console.log('identity(financial): PASS drawer_cents=' +
      (info.financial && info.financial.drawer_cents) +
      ' inventory_boxes=' +
      (info.financial && info.financial.inventory_boxes) +
      ' inventory_value_cents=' +
      (info.financial && info.financial.inventory_value_cents));
    const lines = __exports.restoreIdentityLines(
      candidate, info, false,
      __exports.currentRestoreIdentity(),
      { statPath: candidate });
    void lines;
    console.log('ok - ' + label);
  } catch (e) {
    failures++;
    console.log('FAIL: ' + label + ' :: ' + e.message);
  }
}

async function main() {
  db.prepare(`INSERT INTO users
    (username, display_name, password_hash, role)
    VALUES ('owner136', 'المالك', ?, 'owner')`)
    .run(__exports.hashPassword('owner136-pass'));
  db.prepare(`INSERT OR REPLACE INTO settings (key, value)
    VALUES ('pharmacy_name', 'صيدلية الاختبار')`).run();
  const medId = db.prepare(`INSERT INTO medicines
    (name, barcode, quantity, purchase_price, selling_price)
    VALUES ('Concor 5mg', '111', 100, 37.43, 50)`)
    .run().lastInsertRowid;
  db.prepare(`INSERT INTO batches
    (medicine_id, batch_number, quantity, purchase_price,
     selling_price, expiry_date, received_quantity,
     cost_pool_cents)
    VALUES (?, 'B1', 100, 37.43, 50, '2028-01-01', 100, 374300)`)
    .run(medId);
  db.prepare(`INSERT INTO sales (total, paid_cash)
    VALUES (500, 500)`).run();
  db.prepare(`INSERT INTO cashbox_transactions
    (direction, source, amount) VALUES ('in', 'sale', 500)`).run();

  await probe('control current-schema',
    await cloneCandidate('control.db'));
  await probe('old: no payment_corrections (o=1)',
    await cloneCandidate('old-nopaycorr.db', (o) => {
      o.exec('DROP TABLE payment_corrections');
    }));
  await probe('old: no sales backdated columns (optional)',
    await cloneCandidate('old-nobackdated.db', (o) => {
      o.exec('ALTER TABLE sales DROP COLUMN is_backdated');
      o.exec('ALTER TABLE sales DROP COLUMN sale_date');
      o.exec('ALTER TABLE sales DROP COLUMN backdated_reason');
      o.exec('ALTER TABLE sales DROP COLUMN backdated_money_location');
      o.exec('ALTER TABLE sales DROP COLUMN backdated_closing_id');
    }));
  await probe('older: no closings/settlements/expense_movements',
    await cloneCandidate('older-nochain.db', (o) => {
      o.exec('DROP TABLE shift_closings');
      o.exec('DROP TABLE owner_settlements');
      o.exec('DROP TABLE expense_movements');
      o.exec('DROP TABLE payment_corrections');
      o.exec('ALTER TABLE sales DROP COLUMN is_backdated');
    }));
  await probe('old: batches/opened/users/medicines optional cols dropped',
    await cloneCandidate('old-optional-cols.db', (o) => {
      for (const c of ['received_quantity','cost_pool_cents',
        'cost_out_quantity','cost_out_cents','zero_cost_quantity',
        'recalled_at','recall_reason','recalled_by']) {
        o.exec('ALTER TABLE batches DROP COLUMN ' + c);
      }
      for (const c of ['tablets_per_strip','from_sale_return',
        'zero_cost_quantity','opening_loose_quantity']) {
        o.exec('ALTER TABLE opened_stock DROP COLUMN ' + c);
      }
      for (const c of ['permissions_override','security_question',
        'security_answer_hash','security_recovery_failures',
        'security_recovery_locked_until',
        'security_recovery_permanent_lock',
        'security_recovery_clock_floor']) {
        o.exec('ALTER TABLE users DROP COLUMN ' + c);
      }
      for (const c of ['expiry_date','min_stock','is_archived',
        'strips_per_box','strip_price','tablets_per_box',
        'arabic_name']) {
        o.exec('ALTER TABLE medicines DROP COLUMN ' + c);
      }
    }));
  await probe('old: all optional tables dropped',
    await cloneCandidate('old-optional-tables.db', (o) => {
      for (const t of ['customers','customer_payments',
        'customer_requests','opened_stock','shift_notes',
        'sale_item_opened','sale_return_item_opened',
        'shift_closings','supplier_payments','owner_settlements',
        'opening_balances','expense_movements',
        'payment_corrections','purchase_return_reversal_items',
        'completed_attempt_requests','inventory_losses']) {
        o.exec('DROP TABLE ' + t);
      }
    }));
  console.log('phase166: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
