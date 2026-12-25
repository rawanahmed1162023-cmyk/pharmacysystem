'use strict';

// فاتورة «بيع سابق» مسجلة متأخرًا (قرار أحمد 2026-12-24):
// مالك فقط خادميًا، تاريخ بيع منفصل عن تاريخ التسجيل
// الحقيقي، سبب إجباري، ومصفوفة مكان فلوس كاملة تقرر
// حركة الدرج — «تقفيل سابق مختوم» يشترط تقفيلًا مختومًا
// يغطي يوم البيع فعلًا ولا يُمس، وغير نقدي البيع السابق
// خارج تسوية وسائل يوم التسجيل. الربح والمخزون أثرهما
// يوم التسجيل، والوسم ظاهر في سجل الفواتير وملخص
// الوردية والرئيسية والمطبوع.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');
const indexJs = fs.readFileSync(path.join(root, 'index.js'), 'utf8');

let passed = 0;
let failed = 0;
function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log('ok - ' + name);
  } else {
    failed += 1;
    console.log('FAIL - ' + name +
      (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  }
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
// ---------- خادم حقيقي ----------

const REPO_DIR = root;
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase148-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 })
};
let relaunchCalls = 0;
let exitCalls = 0;
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.31-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => { relaunchCalls += 1; },
  quit: () => {},
  exit: () => { exitCalls += 1; }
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
const db = require(path.join(root, 'database.js'));
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {}
};
let dbClosed = false;
let internalQuit = false;
let exitConfirmed = false;
let rendererCartCount = 0;
let rendererPurchaseCartCount = 0;
let rendererStashedCartCount = 0;
let rendererCartIdentity = '';
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH = path.join(
  tempDir, 'training-pharmacy-name.txt');
const TRAINING_PRINTER_PATH = path.join(
  tempDir, 'training-printer.txt');
const { buildXlsx, parseXlsx } = require(path.join(root, 'xlsx.js'));
function clearTrainingSidecars() {
  for (const sidecar of [TRAINING_NAME_PATH, TRAINING_PRINTER_PATH]) {
    try { fs.unlinkSync(sidecar); } catch (e) { /* غائب */ }
  }
}
const backupHeader = sliceBetween(
  indexJs,
  '// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
  '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====');
const combined = (backupHeader + '\n' + sliceBetween(
  indexJs, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .split('path.join(__dirname,').join('path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.setCarts = (sale, purchase, stashed) => {' +
  ' rendererCartCount = sale;' +
  ' rendererPurchaseCartCount = purchase;' +
  ' rendererStashedCartCount = stashed; };');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const all = (sql, ...args) => db.prepare(sql).all(...args);
function expectThrow(name, fn, part) {
  try {
    fn();
  } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}
let attemptSeq = 0;
const attempt = (label) => 'phase148-' + label + '-' + (++attemptSeq);
const drawer = () => Math.round(one(`
  SELECT COALESCE(SUM(CASE WHEN direction = 'in'
    THEN amount ELSE -amount END), 0) AS net
  FROM cashbox_transactions`).net * 100) / 100;
const auditLatest = (action) => one(
  'SELECT * FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1',
  action);
const stockBoxes = (medicineId) => one(
  'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
  'WHERE medicine_id = ?', medicineId).q;


// ---------- رحلة 148: فاتورة بيع سابق مسجلة متأخرًا ----------
const pad2 = (n) => String(n).padStart(2, '0');
const localDate = (d) => d.getFullYear() + '-' +
  pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
const daysAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return localDate(d);
};
const yesterday = daysAgo(1);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner148', 'مالك 148', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-148')).lastInsertRowid);
const owner = {
  id: ownerId, username: 'owner148', display_name: 'مالك 148',
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
};
const cashierId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('cashier148', 'كاشير 148', ?, 'morning')`)
  .run(__exports.hashPassword('cashier-pass-148')).lastInsertRowid);
const cashier = {
  id: cashierId, username: 'cashier148',
  display_name: 'كاشير 148', role: 'morning',
  permissions_override: null,
  startedAt: new Date().toISOString()
};
__exports.setUser(owner);
call('settings:update', { pharmacy_name: 'صيدلية 148' });
const supplier = call('suppliers:add', {
  name: 'مورد 148', phone: '01000000148',
  attempt_key: attempt('supplier')
});
const medId = call('medicines:add', {
  name: 'Back148', barcode: '1480001', selling_price: 100,
  min_stock: 0, attempt_key: attempt('med')
}).id;
call('purchases:complete', {
  supplierId: supplier.id, invoiceNumber: 'P148-1',
  paidNow: 0, paymentMethod: 'cash',
  attempt_key: attempt('purchase'),
  items: [{
    medicineId: medId, batchNumber: 'B148', quantity: 100,
    bonusQuantity: 0, purchasePrice: 70, sellingPrice: 100,
    expiryDate: '2028-06-01'
  }]
});
check('مخزون البداية 100 علبة', stockBoxes(medId) === 100,
  stockBoxes(medId));

// امبارح: الفلوس دخلت الدرج والتقفيل اتختم بزيادة 2,000
const yStart = new Date();
yStart.setDate(yStart.getDate() - 1);
yStart.setHours(0, 0, 0, 0);
const yNoonUtc = new Date(yStart.getTime() + 12 * 3600 * 1000)
  .toISOString().slice(0, 19).replace('T', ' ');
db.prepare(`
  INSERT INTO cashbox_transactions
    (direction, source, reference_id, amount, notes, created_at)
  VALUES ('in', 'manual', NULL, 2000, 'كاش امبارح 148', ?)
`).run(yNoonUtc);
const closing = call('reports:closeShift', {
  counted: 2000,
  from: yStart.toISOString(),
  to: new Date(yStart.getTime() + 86400000).toISOString()
});
const sealedBefore = one(
  'SELECT * FROM shift_closings WHERE id = ?', closing.id);
check('تقفيل امبارح مختوم: الدرج 2000 والمعدود 2000 والفرق 0',
  sealedBefore.expected_cents === 200000 &&
  sealedBefore.counted_cents === 200000 &&
  sealedBefore.variance_cents === 0, sealedBefore);
check('درج قبل التسجيل 2000', drawer() === 2000, drawer());

function backdatedSale(qty, payload, backdated) {
  return call('sales:complete', Object.assign({
    items: [{ id: medId, quantity: qty, unit: 'box' }],
    attempt_key: attempt('sale'),
    // تكرارات هذا الملف مقصودة (نفس الصنف والكمية
    // والتاريخ لأماكن فلوس مختلفة) فيُؤكَّد التكرار
    // صراحة؛ فحص الرفض بلا تأكيد يمرر false بنفسه.
    confirmDuplicateBackdated: true,
    backdated
  }, payload || {}));
}

// مثال القبول: امبارح 20×100=2000 كاش في تقفيل سابق
const registrationDayBefore = localDate(new Date());
const accepted = backdatedSale(20, { paidCash: 2000 }, {
  saleDate: yesterday,
  reason: 'الفاتورة اتنسيت في درج امبارح',
  moneyLocation: 'previous_closing'
});
const acceptedRow = one(
  'SELECT * FROM sales WHERE id = ?', accepted.saleId);
check('الفاتورة موسومة بيع سابق بتاريخ بيع امبارح',
  acceptedRow.is_backdated === 1 &&
  acceptedRow.sale_date === yesterday &&
  acceptedRow.backdated_money_location === 'previous_closing',
  acceptedRow);
// created_at مخزنة UTC: تُحوَّل لمحلي قبل المقارنة،
// ويُقبل عبور منتصف الليل أثناء الفحص نفسه (يوم ما قبل
// الإتمام أو يوم ما بعده) فلا يهتز الفحص حول منتصف الليل
// ولا في أول ساعات اليوم المحلي حيث UTC لسه امبارح.
const registrationDayAfter = localDate(new Date());
const createdLocalDay = localDate(new Date(
  String(acceptedRow.created_at).replace(' ', 'T') + 'Z'));
check('تاريخ التسجيل الحقيقي يوم الإتمام لا يوم البيع',
  (createdLocalDay === registrationDayBefore ||
    createdLocalDay === registrationDayAfter) &&
  createdLocalDay !== yesterday,
  { created_at: acceptedRow.created_at, createdLocalDay,
    registrationDayBefore, registrationDayAfter });
check('الفاتورة مرتبطة بتقفيل امبارح المختوم',
  acceptedRow.backdated_closing_id === closing.id, acceptedRow);
const sealedAfter = one(
  'SELECT * FROM shift_closings WHERE id = ?', closing.id);
check('التقفيل المختوم لم يتغير رقمًا واحدًا',
  JSON.stringify(sealedAfter) === JSON.stringify(sealedBefore),
  sealedAfter);
check('درج النهاردة لم يزد ولا عجز وهمي 2000',
  drawer() === 2000, drawer());
check('المخزون نقص 20 وقت التسجيل (100←80)',
  stockBoxes(medId) === 80, stockBoxes(medId));
const profitToday = call('reports:getProfit', 'today');
check('ربح النهاردة 600 موسوم مسجلًا متأخرًا',
  near(profitToday.gross_profit, 600) &&
  near(profitToday.backdated_profit, 600) &&
  profitToday.backdated_invoice_count === 1 &&
  near(profitToday.backdated_sales_total, 2000), profitToday);
const auditRow = auditLatest('sale_backdated');
check('تدقيق كامل: سبب ومكان فلوس وتقفيل وتاريخ بيع',
  !!auditRow &&
  auditRow.entity_id === accepted.saleId &&
  auditRow.details.includes('الفاتورة اتنسيت في درج امبارح') &&
  auditRow.details.includes('تقفيل سابق مختوم') &&
  auditRow.details.includes('تقفيل رقم ' + closing.id) &&
  auditRow.details.includes(yesterday) &&
  Number(auditRow.user_id) === ownerId, auditRow);
const printData = call('sales:getById', accepted.saleId);
check('بيانات الطباعة تحمل التاريخين والوسم',
  printData.is_backdated === 1 &&
  printData.sale_date === yesterday &&
  !!printData.created_at, printData);
const indexHtml = fs.readFileSync(
  path.join(root, 'index.html'), 'utf8');
check('قالب الطباعة يعرض «مسجلة متأخرًا» بالتاريخين',
  indexHtml.includes('مسجلة متأخرًا — تاريخ البيع:') &&
  indexHtml.includes('printInvoiceRecordedDate') &&
  indexHtml.includes('backdatedSaleBox'));
const resetSaleFormBody = sliceBetween(
  indexHtml, 'function resetSaleForm() {',
  '// إلغاء الفاتورة الحالية');
check('إلغاء/بدء فاتورة جديدة يصفّر البيع السابق وتاريخه',
  resetSaleFormBody.includes('clearSaleInvoiceFields();') &&
  indexHtml.includes(
    "document.getElementById('backdatedSaleDate').value = '';"));

// «تقفيل سابق مختوم» بلا تقفيل يغطي يوم البيع مرفوض
// خادميًا (بوابتا كريم وعادل): يوم قبل امبارح لا يغطيه
// تقفيل امبارح، والرفض لا يغير درجًا ولا مخزونًا ولا
// ينشئ فاتورة.
const salesCountBeforeNoClosing = one(
  'SELECT COUNT(*) AS c FROM sales').c;
const drawerBeforeNoClosing = drawer();
const stockBeforeNoClosing = stockBoxes(medId);
expectThrow('تقفيل سابق بلا تقفيل مغطي مرفوض', () =>
  backdatedSale(1, { paidCash: 100 }, {
    saleDate: daysAgo(2), reason: 'لا تقفيل يغطي اليوم',
    moneyLocation: 'previous_closing'
  }), 'لا يوجد تقفيل مختوم انتهى بعد يوم البيع السابق');
check('رفض بلا تقفيل: لا فاتورة ولا درج ولا مخزون تغير',
  one('SELECT COUNT(*) AS c FROM sales').c ===
    salesCountBeforeNoClosing &&
  drawer() === drawerBeforeNoClosing &&
  stockBoxes(medId) === stockBeforeNoClosing,
  { drawer: drawer(), stock: stockBoxes(medId) });

// مصفوفة مكان الفلوس المتناقضة كلها مرفوضة خادميًا.
expectThrow('دخلت درج النهاردة بلا كاش (فيزا فقط) مرفوض', () =>
  backdatedSale(1, { paidCash: 0, paidCard: 100 }, {
    saleDate: yesterday, reason: 'فيزا بلا كاش درج',
    moneyLocation: 'today_drawer'
  }), 'دخلت درج النهاردة');
expectThrow('تقفيل سابق بلا كاش (فيزا فقط) مرفوض', () =>
  backdatedSale(1, { paidCash: 0, paidCard: 100 }, {
    saleDate: yesterday, reason: 'فيزا بلا كاش تقفيل',
    moneyLocation: 'previous_closing'
  }), 'كانت في تقفيل سابق مختوم');
expectThrow('آجل/تحويل مع مستلم موجب بلا كاش مرفوض', () =>
  backdatedSale(1, {
    paidCash: 0, paidCard: 100, receivedCash: 100
  }, {
    saleDate: yesterday, reason: 'مستلم بلا كاش آجل',
    moneyLocation: 'deferred_or_transfer'
  }), 'مستلم من العميل');
expectThrow('مستلم موجب بلا كاش مرفوض في درج النهاردة', () =>
  backdatedSale(1, {
    paidCash: 0, paidCard: 100, receivedCash: 100
  }, {
    saleDate: yesterday, reason: 'مستلم بلا كاش درج',
    moneyLocation: 'today_drawer'
  }), 'مستلم من العميل');
expectThrow('مستلم موجب بلا كاش مرفوض في تقفيل سابق', () =>
  backdatedSale(1, {
    paidCash: 0, paidCard: 100, receivedCash: 100
  }, {
    saleDate: yesterday, reason: 'مستلم بلا كاش تقفيل',
    moneyLocation: 'previous_closing'
  }), 'مستلم من العميل');
expectThrow('آجل/تحويل مع كاش مقسم مرفوض', () =>
  backdatedSale(1, { paidCash: 50, paidCard: 50 }, {
    saleDate: yesterday, reason: 'كاش مقسم آجل',
    moneyLocation: 'deferred_or_transfer'
  }), 'آجل/تحويل');
check('كل رفض المصفوفة بلا فاتورة ولا درج ولا مخزون',
  one('SELECT COUNT(*) AS c FROM sales').c ===
    salesCountBeforeNoClosing &&
  drawer() === drawerBeforeNoClosing &&
  stockBoxes(medId) === stockBeforeNoClosing,
  { drawer: drawer(), stock: stockBoxes(medId) });

// مكان الفلوس 2: دخلت درج النهاردة → الدرج يزيد
const drawerBefore2 = drawer();
backdatedSale(1, { paidCash: 100 }, {
  saleDate: yesterday, reason: 'كاش وصل النهاردة',
  moneyLocation: 'today_drawer'
});
check('دخلت درج النهاردة: الدرج زاد 100',
  drawer() === drawerBefore2 + 100, drawer());

// تكرار نفس الفاتورة بلا تأكيد صريح مرفوض، بلا فاتورة
// ولا حركة درج ولا مخزون.
const salesCountBeforeDup = one(
  'SELECT COUNT(*) AS c FROM sales').c;
const drawerBeforeDup = drawer();
const stockBeforeDup = stockBoxes(medId);
expectThrow('تكرار بيع سابق بلا تأكيد مرفوض', () =>
  backdatedSale(1, {
    paidCash: 100, confirmDuplicateBackdated: false
  }, {
    saleDate: yesterday, reason: 'إعادة إدخال محتملة',
    moneyLocation: 'today_drawer'
  }), 'BACKDATED_DUPLICATE');
check('رفض التكرار: لا فاتورة ولا درج ولا مخزون تغير',
  one('SELECT COUNT(*) AS c FROM sales').c ===
    salesCountBeforeDup &&
  drawer() === drawerBeforeDup &&
  stockBoxes(medId) === stockBeforeDup,
  { drawer: drawer(), stock: stockBoxes(medId) });

// مكان الفلوس 3: آجل/تحويل → لا كاش درج
const custId = call('customers:add', {
  name: 'عميل 148', phone: '01000014801'
}).id;
const drawerBefore3 = drawer();
backdatedSale(1, {
  paidCash: 0, paidDeferred: 100, customerId: custId
}, {
  saleDate: yesterday, reason: 'بيع آجل اتسجل متأخر',
  moneyLocation: 'deferred_or_transfer'
});
backdatedSale(1, { paidCash: 0, paidCard: 100 }, {
  saleDate: yesterday, reason: 'تحويل فيزا اتسجل متأخر',
  moneyLocation: 'deferred_or_transfer'
});
check('آجل/تحويل: الدرج لم يتحرك',
  drawer() === drawerBefore3, drawer());
// فيزا البيع السابق سُوّيت امبارح مع الماكينة: لا تدخل
// إجمالي فيزا وردية/يوم النهاردة وإلا فرق وهمي يتهم الكاشير.
const summary148 = call('reports:shiftSummary', {
  from: new Date(new Date().setHours(0, 0, 0, 0)).toISOString(),
  to: new Date(Date.now() + 86400000).toISOString()
});
check('فيزا بيع سابق لا تضخم تسوية فيزا النهاردة',
  summary148.card_total === 0 &&
  summary148.day_card_total === 0, summary148);
expectThrow('آجل/تحويل مع كاش مسجل مرفوض', () =>
  backdatedSale(1, { paidCash: 100 }, {
    saleDate: yesterday, reason: 'تناقض مكان الفلوس',
    moneyLocation: 'deferred_or_transfer'
  }), 'آجل/تحويل');

// غير المالك مرفوض خادميًا ولو معه صلاحية بيع
__exports.setUser(cashier);
expectThrow('الكاشير لا يسجل بيعًا سابقًا', () =>
  backdatedSale(1, { paidCash: 100 }, {
    saleDate: yesterday, reason: 'محاولة كاشير',
    moneyLocation: 'today_drawer'
  }), 'للمالك فقط');
__exports.setUser(owner);

// غياب السبب / مستقبل / حدود
expectThrow('غياب السبب مرفوض', () =>
  backdatedSale(1, { paidCash: 100 }, {
    saleDate: yesterday, reason: '  ',
    moneyLocation: 'today_drawer'
  }), 'سبب التسجيل المتأخر إجباري');
expectThrow('غياب مكان الفلوس مرفوض', () =>
  backdatedSale(1, { paidCash: 100 }, {
    saleDate: yesterday, reason: 'سبب موجود',
    moneyLocation: ''
  }), 'حدد مكان الفلوس');
expectThrow('تاريخ مستقبلي مرفوض', () =>
  backdatedSale(1, { paidCash: 100 }, {
    saleDate: daysAgo(-1), reason: 'تاريخ مستقبلي',
    moneyLocation: 'today_drawer'
  }), 'المستقبل');
expectThrow('أقدم من 30 يومًا مرفوض', () =>
  backdatedSale(1, { paidCash: 100 }, {
    saleDate: daysAgo(31), reason: 'قديم قوي',
    moneyLocation: 'today_drawer'
  }), '30 يومًا');
const thirty = backdatedSale(1, { paidCash: 100 }, {
  saleDate: daysAgo(30), reason: 'على حد الثلاثين',
  moneyLocation: 'today_drawer'
});
check('30 يومًا بالضبط مقبول', !!thirty.saleId, thirty);

// شهر مقفول
call('settings:update', {
  closed_months_through: yesterday.slice(0, 7)
});
expectThrow('شهر مقفول مرفوض', () =>
  backdatedSale(1, { paidCash: 100 }, {
    saleDate: yesterday, reason: 'داخل شهر مقفول',
    moneyLocation: 'today_drawer'
  }), 'شهر مقفول');
call('settings:update', { closed_months_through: '' });
expectThrow('صيغة شهر مقفول غلط مرفوضة في الإعدادات', () =>
  call('settings:update', { closed_months_through: '2026-13' }),
  'YYYY-MM');

// مرتجع لاحق من فاتورة بيع سابق: الربح الكلي وسطر
// «مسجل متأخرًا» ينقصان معًا بالقرش، والدرج يخرج منه
// الرد النقدي اليوم، والمخزون يرجع.
const acceptedItem = one(
  'SELECT id FROM sale_items WHERE sale_id = ?',
  accepted.saleId);
const drawerBeforeReturn = drawer();
const stockBeforeReturn = stockBoxes(medId);
const profitBeforeReturn = call('reports:getProfit', 'today');
const backdatedReturn = call('sales:return', {
  saleId: accepted.saleId,
  items: [{ saleItemId: acceptedItem.id, quantity: 1 }],
  reason: 'مرتجع علبة من بيع سابق 148',
  requestKey: 'phase148-return-1'
});
check('مرتجع بيع سابق: رد نقدي 100 من درج اليوم',
  backdatedReturn.success === true &&
  near(backdatedReturn.cashRefund, 100) &&
  drawer() === drawerBeforeReturn - 100, backdatedReturn);
check('مرتجع بيع سابق: المخزون رجع علبة',
  stockBoxes(medId) === stockBeforeReturn + 1,
  stockBoxes(medId));
const profitAfterReturn = call('reports:getProfit', 'today');
check('سطر مسجل متأخرًا صافي بعد المرتجع لا يتجاوز الكل',
  near(profitAfterReturn.gross_profit,
    profitBeforeReturn.gross_profit - 30) &&
  near(profitAfterReturn.backdated_profit,
    profitBeforeReturn.backdated_profit - 30) &&
  near(profitAfterReturn.backdated_sales_total,
    profitBeforeReturn.backdated_sales_total - 100) &&
  profitAfterReturn.backdated_profit <=
    profitAfterReturn.gross_profit + 0.005,
  { before: profitBeforeReturn, after: profitAfterReturn });

// الدفع المقسم: الكاش يحكمه مكان الفلوس، وغير النقدي
// خارج تسوية وسائل يوم التسجيل في الحالتين.
const drawerBeforeSplitToday = drawer();
backdatedSale(1, { paidCash: 50, paidCard: 50 }, {
  saleDate: yesterday, reason: 'مقسم كاشه دخل النهاردة',
  moneyLocation: 'today_drawer'
});
check('مقسم درج النهاردة: الدرج زاد الكاش فقط 50',
  drawer() === drawerBeforeSplitToday + 50, drawer());
const drawerBeforeSplitPrevious = drawer();
backdatedSale(1, { paidCash: 50, paidCard: 50 }, {
  saleDate: yesterday, reason: 'مقسم كاشه في تقفيل سابق',
  moneyLocation: 'previous_closing'
});
check('مقسم تقفيل سابق: الدرج لم يتحرك',
  drawer() === drawerBeforeSplitPrevious, drawer());

// أسطح المراجعة: ملخص الوردية يفسر البيع السابق داخل
// إجمالي فترة التسجيل وخارج تسوية وسائلها حتى تغلق
// معادلة الورقة، والرئيسية توسّم منه مسجلًا متأخرًا،
// وسجل الفواتير الرئيسي يعرض الوسم بتاريخ البيع.
const todayStart148 = new Date();
todayStart148.setHours(0, 0, 0, 0);
const finalSummary = call('reports:shiftSummary', {
  from: todayStart148.toISOString(),
  to: new Date(Date.now() + 86400000).toISOString()
});
check('ملخص الوردية: بيع سابق 2600 في 7 فواتير داخل الإجمالي',
  near(finalSummary.sales_total, 2600) &&
  finalSummary.sales_count === 7 &&
  near(finalSummary.backdated_sales_total, 2600) &&
  finalSummary.backdated_sales_count === 7, finalSummary);
check('ملخص الوردية: خارج الدرج والتسوية 2250 يغلق المعادلة',
  near(finalSummary.backdated_outside_settlement_total, 2250) &&
  finalSummary.card_total === 0 &&
  finalSummary.day_card_total === 0 &&
  near(250 + finalSummary.card_total +
    finalSummary.deferred_new_total +
    finalSummary.backdated_outside_settlement_total,
    finalSummary.sales_total), finalSummary);
const homeSummary = call('reports:getHomeSummary');
check('الرئيسية: مبيعات اليوم 2500 منها مسجل متأخرًا 2500',
  near(homeSummary.today_sales, 2500) &&
  near(homeSummary.today_backdated_sales_total, 2500) &&
  homeSummary.today_backdated_sales_count === 7, homeSummary);
const historyRows = call('sales:getAll');
const historyAccepted = historyRows.find(
  (row) => row.id === accepted.saleId);
const historyBody = sliceBetween(
  indexHtml, 'function renderSalesHistory() {',
  'async function loadSalesHistory()');
const shiftEntriesBody = sliceBetween(
  indexHtml, 'function shiftSummaryEntries(summary) {',
  'function fillShiftRows');
check('سجل الفواتير الرئيسي يعرض «مسجلة متأخرًا (بيع …)»',
  !!historyAccepted &&
  historyAccepted.is_backdated === 1 &&
  historyAccepted.sale_date === yesterday &&
  historyBody.includes('مسجلة متأخرًا (بيع '),
  historyAccepted);
check('سطر الوردية ووسم الرئيسية موجودان في الواجهة',
  shiftEntriesBody.includes(
    'منها مسجل متأخرًا (بيع سابق) داخل إجمالي مبيعات ' +
    'فترة التسجيل وخارج تسوية وسائلها') &&
  shiftEntriesBody.includes(
    'backdated_outside_settlement_total') &&
  indexHtml.includes('homeTodayBackdated') &&
  indexHtml.includes('منه مسجل متأخرًا '));
const userGuide = fs.readFileSync(
  path.join(root, 'USER_GUIDE.md'), 'utf8');
const sellerGuide = fs.readFileSync(
  path.join(root, 'SELLER_GUIDE.md'), 'utf8');
check('الدليلان يشرحان البيع السابق بمثال 20×100=2,000',
  userGuide.includes('20 علبة × 100 = 2,000') &&
  sellerGuide.includes('20 علبة × 100 = 2,000') &&
  userGuide.includes('تقفيل مختوم يغطي يوم البيع فعلًا') &&
  sellerGuide.includes('تقفيل مختوم يغطي يوم البيع فعلًا') &&
  userGuide.includes('الشهور المقفولة حتى') &&
  sellerGuide.includes('الشهور المقفولة حتى') &&
  !userGuide.includes('البرنامج لا يقفل فترة ولا'));

// تقفيل النهاردة بعد فاتورة تقفيل سابق: المتوقع هو
// الدرج الفعلي بلا عجز وهمي بقيمة البيع السابق، وفيزا
// البيع السابق لا تُختم في تقفيل النهاردة.
const drawerBeforeTodayClosing = drawer();
const todayClosing = call('reports:closeShift', {
  counted: drawerBeforeTodayClosing,
  from: todayStart148.toISOString(),
  to: new Date(todayStart148.getTime() + 86400000)
    .toISOString()
});
check('تقفيل النهاردة بعد تقفيل سابق: فرق صفر وفيزا مختومة صفر',
  near(todayClosing.expected, drawerBeforeTodayClosing) &&
  near(todayClosing.variance, 0) &&
  todayClosing.card_total === 0 &&
  drawer() === drawerBeforeTodayClosing, todayClosing);
const sealedFinal = one(
  'SELECT * FROM shift_closings WHERE id = ?', closing.id);
check('تقفيل امبارح المختوم ثابت بعد كل التسجيلات والتقفيل',
  JSON.stringify(sealedFinal) === JSON.stringify(sealedBefore),
  sealedFinal);

console.log('phase148: ' + passed + '/' + (passed + failed));
process.exit(failed === 0 ? 0 : 1);
