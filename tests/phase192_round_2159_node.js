'use strict';
// جولة 2026-12-25 18:39: مطبوع/تفاصيل الافتتاحي يجمعان
// بنودهما، تسمية medicines:view، حراس badInput والفاصلة.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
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
function expectThrow(name, fn, part) {
  try { fn(); } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase192-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let dialogSavePath = null;
let dialogOpenPath = null;
let messageBoxResponse = 0;
let lastMessageBox = null;
const dialog = {
  showSaveDialog: async () => (dialogSavePath
    ? { canceled: false, filePath: dialogSavePath }
    : { canceled: true }),
  showOpenDialog: async () => (dialogOpenPath
    ? { canceled: false, filePaths: [dialogOpenPath] }
    : { canceled: true, filePaths: [] }),
  showMessageBox: async (win, options) => {
    lastMessageBox = options;
    return { response: messageBoxResponse };
  }
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.14.11-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, ipcMain,
  BrowserWindow: function () {},
  dialog,
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
  shell: {}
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
const { buildXlsx, parseXlsx, parseXlsxRows } = require(path.join(REPO, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const Database = require('better-sqlite3');
const { spawn } = require('child_process');
const preSlice = sliceBetween(
  INDEX_JS, 'const BACKUP_CORE_TABLES', 'app.whenReady()');
const combined = (preSlice + sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .replaceAll('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;' +
  '\n;__exports.inspectBackupFile = inspectBackupFile;' +
  '\n;__exports.createRestoreSnapshot = createRestoreSnapshot;' +
  '\n;__exports.financialSnapshot = financialSnapshot;' +
  '\n;__exports.supplierInvoiceStates = supplierInvoiceStates;' +
  '\n;__exports.createVerifiedBackup = createVerifiedBackup;' +
  '\n;__exports.shiftChainContext = shiftChainContext;' +
  '\n;__exports.closingPeriodWindow = closingPeriodWindow;' +
  '\n;__exports.shiftMethodTotals = shiftMethodTotals;' +
  '\n;__exports.periodExecutorsBreakdown = periodExecutorsBreakdown;' +
  '\n;__exports.openedCountCap = openedCountCap;' +
  '\n;__exports.applyOpenedStockCount = applyOpenedStockCount;' +
  '\n;__exports.cashboxAbsorbedByClosing = cashboxAbsorbedByClosing;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-192')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});

// جولة 2026-12-25 21:59: تصحيح دفعة غير نقدية أصلها في
// بقية ثانية التقفيل — عضوية الأصل بحد معرّف لا زمني وحده.
// تقفيل الليل period_to = 20:00:00Z (سقف الثانية)، ودفعة
// إنستا 500 وقعت بعده في بقية ثانيته (ختمها 19:59:59
// ومعرّفها بعد حد قطع التقفيل) فهي من الفترة التالية.
// تصحيحها تاني يوم كان يخصم 500 من الفترة التالية بلا
// أصل مقابل (الأصل زمنيًا قبل مرساة الفترة) = ختم وهمي
// سالب. الصح: أصلها يدخل فترتها بمعرّفه فيلغي العكس.
// وبالمقابل تصحيح في بقية الثانية نفسها لدفعة مختومة في
// التقفيل (300) يخصم من الفترة التالية كما هو مصمم.
(async () => {
const cust = Number(db.prepare(
  "INSERT INTO customers (name) VALUES ('عميل 192')")
  .run().lastInsertRowid);
const sup = Number(db.prepare(
  "INSERT INTO suppliers (name) VALUES ('مورد 192')")
  .run().lastInsertRowid);

// دفعة مختومة داخل فترة التقفيل: إنستا 300 الساعة 19:00
const sealedPay = Number(db.prepare(`
  INSERT INTO customer_payments (customer_id, amount,
    payment_method, created_by, created_at)
  VALUES (?, 300, 'instapay', ?, '2026-12-25 19:00:00')`)
  .run(cust, ownerId).lastInsertRowid);

// تقفيل الليل: حدود القطع عند آخر صف موجود لحظته
db.prepare(`
  INSERT INTO shift_closings (user_id, username, display_name,
    period_from, period_to, expected_cents, counted_cents,
    variance_cents, cashbox_cutoff_id, sales_cutoff_id,
    customer_payments_cutoff_id, sale_returns_cutoff_id,
    purchases_cutoff_id, supplier_payments_cutoff_id,
    purchase_returns_cutoff_id, expense_movements_cutoff_id,
    payment_corrections_cutoff_id)
  VALUES (?, 'owner', 'المالك',
    '2026-12-25T08:00:00.000Z', '2026-12-25T20:00:00.000Z',
    0, 0, 0, 0, 0, ?, 0, 0, 0, 0, 0, 0)`)
  .run(ownerId, sealedPay);

// بعد التقفيل في بقية ثانيته: تحصيل إنستا 500 وسداد
// مورد محفظة 700 (ختمهما 19:59:59، معرّفاهما بعد القطع)
const remainderCustPay = Number(db.prepare(`
  INSERT INTO customer_payments (customer_id, amount,
    payment_method, created_by, created_at)
  VALUES (?, 500, 'instapay', ?, '2026-12-25 19:59:59')`)
  .run(cust, ownerId).lastInsertRowid);
const remainderSupPay = Number(db.prepare(`
  INSERT INTO supplier_payments (supplier_id, amount,
    payment_method, created_by, created_at)
  VALUES (?, 700, 'wallet', ?, '2026-12-25 19:59:59')`)
  .run(sup, ownerId).lastInsertRowid);

// تصحيح الدفعة المختومة في بقية الثانية نفسها
db.prepare('DELETE FROM customer_payments WHERE id = ?')
  .run(sealedPay);
db.prepare(`
  INSERT INTO payment_corrections (party_type, party_id,
    payment_id, kind, amount_cents, payment_method,
    original_created_at, collected_by, corrected_by, reason,
    created_at)
  VALUES ('customer', ?, ?, 'delete', 30000, 'instapay',
    '2026-12-25 19:00:00', ?, ?, 'تحصيل مكرر',
    '2026-12-25 19:59:59')`)
  .run(cust, sealedPay, ownerId, ownerId);

// تاني يوم: تصحيح دفعتي بقية الثانية
db.prepare('DELETE FROM customer_payments WHERE id = ?')
  .run(remainderCustPay);
db.prepare(`
  INSERT INTO payment_corrections (party_type, party_id,
    payment_id, kind, amount_cents, payment_method,
    original_created_at, collected_by, corrected_by, reason,
    created_at)
  VALUES ('customer', ?, ?, 'delete', 50000, 'instapay',
    '2026-12-25 19:59:59', ?, ?, 'تحصيل بالغلط',
    '2026-12-26 10:00:00')`)
  .run(cust, remainderCustPay, ownerId, ownerId);
db.prepare('DELETE FROM supplier_payments WHERE id = ?')
  .run(remainderSupPay);
db.prepare(`
  INSERT INTO payment_corrections (party_type, party_id,
    payment_id, kind, amount_cents, payment_method,
    original_created_at, collected_by, corrected_by, reason,
    created_at)
  VALUES ('supplier', ?, ?, 'delete', 70000, 'wallet',
    '2026-12-25 19:59:59', ?, ?, 'سداد مكرر',
    '2026-12-26 10:05:00')`)
  .run(sup, remainderSupPay, ownerId, ownerId);

const chain = __exports.shiftChainContext(
  '2026-12-25T20:00:00.000Z', '2026-12-26T20:00:00.000Z');
const window = __exports.closingPeriodWindow(
  chain, chain.chain_from, '2026-12-26T20:00:00.000Z');
const totals = __exports.shiftMethodTotals(null, window);
// الصح: -300 فقط (عكس المختومة)، ودفعة بقية الثانية
// أصلها وعكسها في الفترة نفسها فيلغي أحدهما الآخر
check('instapay next period -300 not phantom -800',
  totals.instapay_total_cents === -30000,
  String(totals.instapay_total_cents));
check('wallet next period 0 not phantom +700',
  totals.wallet_total_cents === 0,
  String(totals.wallet_total_cents));
check('day instapay -300', chain.day_instapay_cents === -30000,
  String(chain.day_instapay_cents));
check('day wallet 0', chain.day_wallet_cents === 0,
  String(chain.day_wallet_cents));

// تفصيل المنفذين يطابق ختم الفترة بالقرش
const breakdown = __exports.periodExecutorsBreakdown(window);
const ownerRow = breakdown.find((e) => e.user_id === ownerId);
check('executor instapay -300 matches period',
  !!ownerRow && ownerRow.instapay_total === -300,
  JSON.stringify(breakdown));
check('executor wallet 0 matches period',
  !!ownerRow && ownerRow.wallet_total === 0,
  JSON.stringify(breakdown));


// --- فريق الفلوس 2: سقف جرد الفرط المنتهي لا يرفع نفسه
// علبة 10 شرائط شراء 80 بيع الشريط 12، بيع 4 فالمتبقي 6
// والسقف 6. جرد خاطئ 3 ثم إعادة عدّ 6 (فائض منتهٍ +3
// صفرية والإجمالي 13) — السقف يفضل 6 لا 9، وجرد 9 يُرفض.
const med192 = Number(db.prepare(`
  INSERT INTO medicines (name, quantity, purchase_price,
    selling_price, strips_per_box)
  VALUES ('دواء فرط 192', 99, 80, 120, 10)`).run().lastInsertRowid);
const batch192 = Number(db.prepare(`
  INSERT INTO batches (medicine_id, batch_number, quantity,
    purchase_price, selling_price, expiry_date)
  VALUES (?, 'B192', 99, 80, 120, '2020-01-01')`)
  .run(med192).lastInsertRowid);
const lot192 = Number(db.prepare(`
  INSERT INTO opened_stock (medicine_id, source_batch_id,
    expiry_date, strips_total, strips_remaining,
    box_cost_cents, cost_out_cents, zero_cost_quantity)
  VALUES (?, ?, '2020-01-01', 10, 6, 8000, 3200, 0)`)
  .run(med192, batch192).lastInsertRowid);
const sale192 = Number(db.prepare(
  "INSERT INTO sales (total) VALUES (48)").run().lastInsertRowid);
const saleItem192 = Number(db.prepare(`
  INSERT INTO sale_items (sale_id, medicine_id, medicine_name,
    quantity, unit_price, line_total, unit)
  VALUES (?, ?, 'دواء فرط 192', 4, 12, 48, 1)`)
  .run(sale192, med192).lastInsertRowid);
db.prepare(`
  INSERT INTO sale_item_opened (sale_item_id, opened_id,
    quantity, total_cost, strips_per_box, zero_quantity)
  VALUES (?, ?, 4, 32, 10, 0)`).run(saleItem192, lot192);
const lotRow = () => db.prepare(
  'SELECT * FROM opened_stock WHERE id = ?').get(lot192);
check('opened cap 6 before counts',
  __exports.openedCountCap(lotRow()).cap === 6,
  String(__exports.openedCountCap(lotRow()).cap));
__exports.applyOpenedStockCount({
  openedId: lot192, countedQuantity: 3,
  expectedSystemQuantity: 6, reason: 'عد خاطئ 192'
});
__exports.applyOpenedStockCount({
  openedId: lot192, countedQuantity: 6,
  expectedSystemQuantity: 3, reason: 'إعادة عد 192'
});
check('expired surplus zero 3 total 13',
  lotRow().zero_cost_quantity === 3 &&
  lotRow().strips_total === 13,
  JSON.stringify(lotRow()));
check('opened cap stays 6 not self-raised 9',
  __exports.openedCountCap(lotRow()).cap === 6,
  String(__exports.openedCountCap(lotRow()).cap));
expectThrow('count 9 ghost strips refused', () =>
  __exports.applyOpenedStockCount({
    openedId: lot192, countedQuantity: 9,
    expectedSystemQuantity: 6, reason: 'عد شبحي 192'
  }), 'أكبر مما يمكن');

// --- فريق الفلوس 1: امتصاص تقفيل لرد كاش مرتجع شراء
const cashTx192 = Number(db.prepare(`
  INSERT INTO cashbox_transactions (direction, source,
    reference_id, amount, created_at)
  VALUES ('in', 'purchase_return', 777192, 1347.48,
    '2026-12-24 10:00:00')`).run().lastInsertRowid);
check('not absorbed before closing covers it',
  __exports.cashboxAbsorbedByClosing(
    ['purchase_return'], 777192,
    '2026-12-24 10:00:00') === false);
db.prepare(`
  UPDATE shift_closings SET cashbox_cutoff_id = ?
  WHERE period_to = '2026-12-25T20:00:00.000Z'`)
  .run(cashTx192);
check('absorbed after closing cutoff covers it',
  __exports.cashboxAbsorbedByClosing(
    ['purchase_return'], 777192,
    '2026-12-24 10:00:00') === true);
check('reversal mirror wired server+ui',
  INDEX_JS.includes("cashboxAbsorbedByClosing(\n        ['purchase_return']") &&
  INDEX_HTML.includes('هل هتدفع مبلغ فائض الكاش للمورد'));

// --- فريق الفلوس 3: حارس ساعة الإعدام
const disposeAt = INDEX_JS.indexOf("batches:disposeLoss");
check('disposeLoss clock guard',
  INDEX_JS.slice(disposeAt, disposeAt + 700)
    .includes('assertClockNotRolledBackForFinancial'));

// --- فريق النسخ 1: علامة مبكرة قبل نسخة الأمان
const confirmAt = INDEX_JS.indexOf(
  'علامة معلّقة من لحظة التأكيد');
const safetyAt = INDEX_JS.indexOf(
  'await createVerifiedBackup(\n      safetyPath');
check('early restore marker before safety backup',
  confirmAt > 0 && safetyAt > confirmAt);
check('early marker cleared on managed failure',
  INDEX_JS.includes('clearEarlyRestoreMarker();'));

// --- فريق النسخ 2/3: شارة ومساحة ورسالة بوابة
check('badge shows space + auto error',
  INDEX_HTML.includes(
    "badge.textContent += ' — ' + externalText +") &&
  INDEX_HTML.includes('status.space_warning\n            ?'));
check('startup space check with valid today backup',
  INDEX_JS.includes('فحص المساحة حتى مع نسخة اليوم السليمة'));
check('auto gate message names real cause',
  INDEX_JS.includes('السبب: ') &&
  INDEX_JS.includes('valueIssues: info.valueIssues'));

// --- ملاحظتا الدليل
const guide192 = fs.readFileSync(
  path.join(REPO, 'USER_GUIDE.md'), 'utf8');
check('guide corrupt not a restore point',
  guide192.includes('مش نقطة رجوع'));
check('guide update order backup before close',
  guide192.indexOf('اعمل نسخة احتياطية يدوية على فلاشة') <
  guide192.indexOf('وبعدها اقفل البرنامج خالص'));
check('guide pre-upgrade snapshots auto-pruned',
  guide192.includes('بيقلمها لوحده لآخر 3'));

check('startup space warning not auto failure (Karim)',
  INDEX_JS.includes('تحذير مساحة وحده (بوابة كريم 21:59)'));
check('executor discovery per-party cutoff',
  INDEX_JS.includes('حد كل طرف منفردًا كحساب التصحيح نفسه'));
console.log('\nphase192: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
