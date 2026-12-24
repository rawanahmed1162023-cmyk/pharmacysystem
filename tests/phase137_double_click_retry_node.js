'use strict';

// نقر مزدوج وإعادة محاولة بعد خطأ غامض (2026-12-24):
// دفعات 1-4. أرقام التقرير نفسها: مستلم 50 بدل 500،
// مستحق افتتاحي 10,000، بقايا 8 بدل 5، أساس 3,600 بدل
// 3,743، بيعة 100 بعد تسوية مالك. كل إعادة تُفحص
// بالمال والمخزون والدرج، لا برسالة النجاح وحدها.

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const indexJs = fs.readFileSync(
  path.join(root, 'index.js'), 'utf8');
const html = fs.readFileSync(
  path.join(root, 'index.html'), 'utf8');
const preload = fs.readFileSync(
  path.join(root, 'preload.js'), 'utf8');
const guide = fs.readFileSync(
  path.join(root, 'USER_GUIDE.md'), 'utf8');

let passed = 0;
let failed = 0;
function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log('ok - ' + name);
  } else {
    failed += 1;
    console.log('FAIL - ' + name +
      (detail === undefined
        ? '' : ' :: ' + JSON.stringify(detail)));
  }
}
function near(a, b) {
  return Math.abs(Number(a) - Number(b)) < 0.005;
}

function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('missing function ' + name);
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && next === '/') {
      lineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      blockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error('unterminated function ' + name);
}

// ---------- واجهة: هوية وتسمية ونص انتظار وأخطاء ----------

const uiNames = [
  'attemptIdentityCents', 'canonicalAttemptItems',
  'attemptIdentityPayload', 'attemptReplayText',
  'setSaveButtonBusy', 'friendlyErrorMessage'
];
const ui = eval(
  uiNames.map((name) => extractFunction(html, name))
    .join('\n') +
  '\n;({' + uiNames.join(',') + '})');

const uiOpeningPurchase = {
  supplierId: null,
  isOpeningStock: true,
  openingCounterpart: 'capital',
  paidNow: 0,
  paymentMethod: 'cash',
  notes: '',
  invoiceNumber: '',
  items: [{
    medicineId: 7, quantity: 100, bonusQuantity: 0,
    batchNumber: 'OP1', expiryDate: '2028-06-01',
    purchasePrice: 37.43, sellingPrice: 50,
    openingLooseQuantity: 5, openingBasisTotal: 3743
  }]
};
const identityOf = (payload) => JSON.stringify(
  ui.attemptIdentityPayload(payload, 'purchase'));
const baseIdentity = identityOf(uiOpeningPurchase);
const variant = (mutate) => {
  const copy = JSON.parse(JSON.stringify(uiOpeningPurchase));
  mutate(copy);
  return identityOf(copy);
};
check('هوية شراء: بقايا 8 غير بقايا 5',
  variant((c) => { c.items[0].openingLooseQuantity = 8; }) !==
    baseIdentity);
check('هوية شراء: أساس 3600 غير أساس 3743',
  variant((c) => { c.items[0].openingBasisTotal = 3600; }) !==
    baseIdentity);
check('هوية شراء: مقابل مستحق مورد غير رأس مال',
  variant((c) => {
    c.openingCounterpart = 'supplier_due';
  }) !== baseIdentity);
check('هوية شراء: عادي غير افتتاحي',
  variant((c) => {
    c.isOpeningStock = false;
    delete c.openingCounterpart;
  }) !== baseIdentity);
check('هوية شراء: بونص مختلف هوية مختلفة',
  variant((c) => { c.items[0].bonusQuantity = 10; }) !==
    baseIdentity);
check('هوية شراء: علم تأكيد لا يغير الهوية',
  variant((c) => { c.confirmOpeningDuplicate = true; }) ===
    baseIdentity);
check('هوية عميل: علم تأكيد التكرار لا يغير الهوية',
  JSON.stringify(ui.attemptIdentityPayload(
    { name: 'أ', phone: '01', notes: '' }, 'customer-add')) ===
  JSON.stringify(ui.attemptIdentityPayload(
    {
      name: 'أ', phone: '01', notes: '',
      confirmDuplicateCustomer: true
    }, 'customer-add')));
check('هوية افتتاحي: علم تأكيد لا يغير الهوية',
  JSON.stringify(ui.attemptIdentityPayload(
    { kind: 'supplier', partyId: 1, amount: 10000 },
    'opening-balance-supplier')) ===
  JSON.stringify(ui.attemptIdentityPayload(
    {
      kind: 'supplier', partyId: 1, amount: 10000,
      confirmDuplicateOpening: true
    }, 'opening-balance-supplier')));

check('تسمية إعادة برقم العملية',
  ui.attemptReplayText({ attemptReplay: true, saleId: 42 }) ===
    'دي نفس العملية رقم 42، ما اتسجلتش تاني.');
check('تسجيل جديد بلا تسمية إعادة',
  ui.attemptReplayText({ saleId: 42 }) === '');

const fakeBtn = { textContent: 'إتمام البيع (F9)', dataset: {} };
ui.setSaveButtonBusy(fakeBtn, true);
check('زر الحفظ يقول جارٍ الحفظ… استنى ويتعطل',
  fakeBtn.disabled === true &&
  fakeBtn.textContent === 'جارٍ الحفظ… استنى');
ui.setSaveButtonBusy(fakeBtn, false);
check('زر الحفظ يرجع نصه الأصلي ويشتغل',
  fakeBtn.disabled === false &&
  fakeBtn.textContent === 'إتمام البيع (F9)');

const sqliteMsg = ui.friendlyErrorMessage(
  new Error('SQLITE_IOERR: disk I/O error'));
check('خطأ قاعدة غامض: راجع السجل ولا اقتراح استعادة',
  sqliteMsg.includes('راجع السجل أولًا') &&
  sqliteMsg.includes('ما تستعيدش نسخة احتياطية من نفسك') &&
  !sqliteMsg.includes('فاستعد'),
  sqliteMsg);
const corruptMsg = ui.friendlyErrorMessage(
  new Error('file is not a database'));
check('تلف قاعدة: الاستعادة قرار المالك وحده',
  corruptMsg.includes('قرار المالك وحده') &&
  !corruptMsg.includes('استعد نسخة احتياطية سليمة قبل'),
  corruptMsg);
const unknownMsg = ui.friendlyErrorMessage(new Error('boom'));
check('خطأ مجهول: راجع السجل أولًا قبل أي إعادة',
  unknownMsg.includes('راجع السجل أولًا قبل أي إعادة'),
  unknownMsg);

// دفعة 1 في الواجهة: مستلم ناقص لا يعلّق، والتصحيح يحفظ فورًا
const elements = {};
function fakeEl(id, value) {
  elements[id] = {
    id, value: value || '', textContent: '',
    disabled: false, dataset: {},
    classList: { add() {}, remove() {} },
    focus() {}, select() {}
  };
  return elements[id];
}
fakeEl('customerPaymentAmount', '500');
fakeEl('customerPaymentReceived', '50');
fakeEl('customerPaymentMethod', 'cash');
fakeEl('customerPaymentNotes', '');
fakeEl('customerPaymentMessage');
fakeEl('recordPaymentBtn').textContent = 'حفظ الدفعة';
fakeEl('printCustomerPaymentBtn');

let paymentCalls = 0;
global.document = {
  getElementById: (id) => elements[id] || null
};
global.submitting = false;
global.statementLoading = false;
global.displayedStatementCustomerId = 9;
global.selectedCustomerId = 9;
global.lastCustomerStatement = null;
global.lastCustomerPaymentReceipt = null;
global.CUSTOMER_PAYMENT_METHOD_LABELS = { cash: 'كاش' };
global.rejectBadNumberInput = () => false;
global.hasMoreThanTwoDecimals = (v) =>
  Math.abs(v * 100 - Math.round(v * 100)) > 1e-9;
global.submittingBusyMessage = () => {
  throw new Error('busy message must not fire');
};
global.durableAttemptKeyFor = () => 'ui-payment-key';
global.clearDurableAttemptKey = () => {};
global.handleAttemptConflict = () => null;
global.formatMoney = (v) => Number(v).toFixed(2);
global.refreshCustomerPaymentAvailability = () => {};
global.loadCustomers = async () => {};
global.showCustomerStatement = async () => {};
global.api = {
  recordCustomerPayment: async (payload) => {
    paymentCalls += 1;
    return {
      id: 31, customerId: payload.customerId,
      customerName: 'عميل', amount: payload.amount,
      paymentMethod: 'cash', notes: '',
      balanceAfter: 0, createdAt: '2026-12-24 10:00:00',
      receivedCash: payload.receivedCash ?? null,
      printed_before: false
    };
  }
};
const recordPayment = eval(
  uiNames.map((name) => extractFunction(html, name))
    .join('\n') + '\n' +
  'async ' +
  extractFunction(html, 'recordCustomerPaymentFromForm') +
  '\n;recordCustomerPaymentFromForm');

async function uiJourney() {
  await recordPayment();
  check('مستلم 50 بدل 500: رفض بلا حفظ وبلا تعليق علم',
    paymentCalls === 0 &&
    global.submitting === false &&
    elements.customerPaymentMessage.textContent
      .includes('أقل من مبلغ الدفعة'),
    elements.customerPaymentMessage.textContent);
  check('زر التحصيل رجع شغالًا بنصه بعد الرفض',
    elements.recordPaymentBtn.disabled === false);

  elements.customerPaymentReceived.value = '500';
  await recordPayment();
  check('تصحيح المستلم وحفظ فورًا بلا إعادة تشغيل',
    paymentCalls === 1 &&
    global.submitting === false &&
    elements.customerPaymentMessage.textContent
      .includes('تم تسجيل دفعة 500.00'),
    elements.customerPaymentMessage.textContent);
  check('زر التحصيل رجع نصه بعد الحفظ',
    elements.recordPaymentBtn.textContent === 'حفظ الدفعة' &&
    elements.recordPaymentBtn.disabled === false);
}

// توصيلات ثابتة: مفاتيح الأنواع الجديدة وpreload التسوية
check('واجهة: مفتاح دائم للرصيد الافتتاحي بنوع الطرف',
  html.includes("durableAttemptKeyFor(attemptKind, payload)") &&
  html.includes("'opening-balance-' + kind"));
check('واجهة: مفتاح دائم لإضافة العميل',
  html.includes("durableAttemptKeyFor('customer-add'"));
check('واجهة: مفتاح نية تسوية مالك واحدة',
  html.includes(
    "durableAttemptKeyFor('owner-settlement', settlementPayload)"));
check('preload يمرر حمولة التسوية للخادم',
  preload.includes(
    "ipcRenderer.invoke('reports:ownerSettlement', data)"));
check('واجهة: حارس إرسال للعميل والافتتاحي',
  html.includes("beginCreateForm('customer')") &&
  html.includes('beginCreateForm(formKind)'));
check('مصالحة الدخول تسمي الأنواع الجديدة',
  html.includes("'customer-add': 'إضافة عميل'") &&
  html.includes("'owner-settlement': 'تسوية المالك'"));

// دليل: فقرة علّق الحفظ في مواضعها الثلاثة
const saleSection = guide.slice(
  guide.indexOf('## 5. البيع'),
  guide.indexOf('## 6. المرتجعات'));
check('دليل البيع فيه فقرة علّق الحفظ كاملة',
  saleSection.includes('**علّق الحفظ؟**') &&
  saleSection.includes('ما تقفلش البرنامج') &&
  saleSection.includes('زر آخر فاتورة') &&
  saleSection.includes('دي نفس العملية رقم كذا') &&
  saleSection.includes('جهاز بطيء'));
const problemsSection = guide.slice(
  guide.indexOf('## 18. المشاكل الشائعة'),
  guide.indexOf('## ابدأ هنا'));
check('المشاكل الشائعة فيها علّق الحفظ',
  problemsSection.includes('علّق الحفظ أو الشاشة اتجمدت') &&
  problemsSection.includes('راجع سجل الفواتير'));
const faultSection = guide.slice(
  guide.indexOf('## يوم العطل'));
check('بطاقة العطل فيها علّق الحفظ وبطء الجهاز',
  faultSection.includes('### علّق الحفظ؟') &&
  faultSection.includes('ما تغيّرش خانة') &&
  faultSection.includes('جارٍ الحفظ… استنى'));

// ---------- خادم حقيقي: رحلة مال ومخزون ودرج ----------

const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO_DIR = root;
const tempDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'phase137-'));
const handlers = {};
const ipcListeners = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: (channel, fn) => { ipcListeners[channel] = fn; }
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({
    canceled: true, filePaths: []
  }),
  showMessageBox: async () => ({ response: 0 })
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.31-test',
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
  Menu: {
    setApplicationMenu: () => {},
    buildFromTemplate: (t) => t
  },
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(root, 'database.js'));
let mainWindow = {
  webContents: {
    on: () => {}, print: (opts, cb) => cb(true)
  },
  on: () => {}, loadFile: () => {},
  isMinimized: () => false,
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
const TRAINING_FLAG_PATH = path.join(
  tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH = path.join(
  tempDir, 'training-pharmacy-name.txt');
const { buildXlsx, parseXlsx } = require(
  path.join(root, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const combined = sliceBetween(
  indexJs,
  'const insertCashbox',
  '// نسخة تلقائية عند بدء التشغيل'
).replace('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;');
const call = (channel, ...args) =>
  handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
function expectThrow(name, fn, part) {
  try {
    fn();
  } catch (error) {
    check(name,
      !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}

const ownerId = Number(db.prepare(`
  INSERT INTO users
    (username, display_name, password_hash, role)
  VALUES ('owner137', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-137'))
  .lastInsertRowid);
const owner = {
  id: ownerId, username: 'owner137',
  display_name: 'المالك', role: 'owner',
  permissions_override: null,
  startedAt: new Date().toISOString()
};
__exports.setUser(owner);
call('settings:update', { pharmacy_name: 'صيدلية 137' });

// مورد بمفتاح: إعادة مسماة بلا توأم
const supplierPayload = {
  name: 'مورد 137', phone: '01000000137',
  attempt_key: 'p137-supplier-1'
};
const supplier = call('suppliers:add', supplierPayload);
const supplierReplay = call('suppliers:add', supplierPayload);
check('إضافة مورد: إعادة مسماة ونفس الرقم بلا توأم',
  supplierReplay.id === supplier.id &&
  supplierReplay.attemptReplay === true &&
  one('SELECT COUNT(*) AS c FROM suppliers').c === 1,
  supplierReplay);

// دواء شرائط 10 للبقايا
const medId = call('medicines:add', {
  name: 'دواء 137', barcode: '1370001',
  selling_price: 100, min_stock: 1,
  strips_per_box: 10, strip_price: 10
}).id;

// مخزون افتتاحي 100 علبة + بقايا 5، أساس 3,743
const openingPurchasePayload = {
  supplierId: null,
  isOpeningStock: true,
  openingCounterpart: 'capital',
  paidNow: 0,
  paymentMethod: 'cash',
  notes: '',
  invoiceNumber: '',
  attempt_key: 'p137-opening-purchase-1',
  items: [{
    medicineId: medId, quantity: 100, bonusQuantity: 0,
    batchNumber: 'OP137', expiryDate: '2028-06-01',
    purchasePrice: 37.43, sellingPrice: 100,
    openingLooseQuantity: 5, openingBasisTotal: 3743
  }]
};
const openingPurchase = call(
  'purchases:complete', openingPurchasePayload);
const stockAfterOpening = one(
  'SELECT COALESCE(SUM(quantity),0) AS quantity ' +
  'FROM batches WHERE medicine_id = ?', medId);
const openedAfterOpening = one(
  'SELECT COALESCE(SUM(strips_remaining),0) AS s ' +
  'FROM opened_stock WHERE medicine_id = ?', medId);
check('مخزون افتتاحي: 100 علبة وبقايا 5 شرائط',
  stockAfterOpening.quantity === 100 &&
  openedAfterOpening.s === 5,
  { stockAfterOpening, openedAfterOpening });

const openingReplay = call(
  'purchases:complete', openingPurchasePayload);
check('إعادة افتتاحي بنفس البيانات: مسماة بلا مخزون ثانٍ',
  openingReplay.purchaseId === openingPurchase.purchaseId &&
  openingReplay.attemptReplay === true &&
  one('SELECT COALESCE(SUM(quantity),0) AS quantity ' +
    'FROM batches WHERE medicine_id = ?',
    medId).quantity === 100 &&
  one('SELECT COUNT(*) AS c FROM purchases').c === 1,
  openingReplay);

const changedOpening = (mutate) => {
  const copy = JSON.parse(
    JSON.stringify(openingPurchasePayload));
  mutate(copy);
  return () => call('purchases:complete', copy);
};
expectThrow('نفس المفتاح وبقايا 8 بدل 5: رفض صريح لا ابتلاع',
  changedOpening((c) => {
    c.items[0].openingLooseQuantity = 8;
  }), 'راجع السجل أولًا');
expectThrow('نفس المفتاح وأساس 3600 بدل 3743: رفض صريح',
  changedOpening((c) => {
    c.items[0].openingBasisTotal = 3600;
  }), 'مستخدم لطلب مختلف');
expectThrow('نفس المفتاح ومقابل مستحق مورد: رفض صريح',
  changedOpening((c) => {
    c.openingCounterpart = 'supplier_due';
  }), 'مستخدم لطلب مختلف');
expectThrow('نفس المفتاح وشراء عادي بدل افتتاحي: رفض صريح',
  changedOpening((c) => {
    c.isOpeningStock = false;
    c.supplierId = supplier.id;
    delete c.openingCounterpart;
    delete c.items[0].openingLooseQuantity;
    delete c.items[0].openingBasisTotal;
  }), 'مستخدم لطلب مختلف');
check('بعد كل الرفض: المخزون والبقايا كما هما',
  one('SELECT COALESCE(SUM(quantity),0) AS quantity ' +
    'FROM batches WHERE medicine_id = ?',
    medId).quantity === 100 &&
  one('SELECT COALESCE(SUM(strips_remaining),0) AS s ' +
    'FROM opened_stock WHERE medicine_id = ?',
    medId).s === 5 &&
  one('SELECT COUNT(*) AS c FROM purchases').c === 1);

// رصيد افتتاحي مورد 10,000: لا يتضاعف بتأكيد منعكس
const openingBalancePayload = {
  kind: 'supplier', partyId: supplier.id,
  amount: 10000, ledgerDate: null,
  note: 'باقي حساب قديم من الدفتر',
  attempt_key: 'p137-opening-balance-1'
};
const openingBalance = call(
  'opening:addBalance', openingBalancePayload);
const openingBalanceReplay = call(
  'opening:addBalance', openingBalancePayload);
const openingBalanceConfirmReplay = call(
  'opening:addBalance',
  { ...openingBalancePayload, confirmDuplicateOpening: true });
const openingRows = one(
  'SELECT COUNT(*) AS c, ' +
  'COALESCE(SUM(amount_cents),0) AS cents ' +
  'FROM opening_balances WHERE kind = ? AND party_id = ?',
  'supplier', supplier.id);
check('مستحق افتتاحي 10,000 لا يصير 20,000 بإعادة أو تأكيد منعكس',
  openingBalanceReplay.id === openingBalance.id &&
  openingBalanceReplay.attemptReplay === true &&
  openingBalanceConfirmReplay.id === openingBalance.id &&
  openingBalanceConfirmReplay.attemptReplay === true &&
  openingRows.c === 1 && openingRows.cents === 1000000,
  openingRows);
expectThrow('نفس مفتاح الافتتاحي ومبلغ مختلف: رفض صريح',
  () => call('opening:addBalance',
    { ...openingBalancePayload, amount: 10001 }),
  'راجع السجل أولًا');
expectThrow('قيد افتتاحي جديد بلا تأكيد: تحذير التكرار قائم',
  () => call('opening:addBalance', {
    ...openingBalancePayload,
    attempt_key: 'p137-opening-balance-2'
  }), 'OPENING_DUPLICATE_CONFIRM');
const intentionalSecond = call('opening:addBalance', {
  ...openingBalancePayload,
  attempt_key: 'p137-opening-balance-2',
  confirmDuplicateOpening: true
});
check('قيد إضافي مقصود بمفتاح جديد وتأكيد: يسجل وحده',
  intentionalSecond.id !== openingBalance.id &&
  !intentionalSecond.attemptReplay &&
  one('SELECT COUNT(*) AS c FROM opening_balances ' +
    'WHERE kind = ? AND party_id = ?',
    'supplier', supplier.id).c === 2);

// إضافة عميل: لا توأم بتأكيد منعكس
const customerPayload = {
  name: 'عميل 137', phone: '01000001371', notes: '',
  attempt_key: 'p137-customer-1'
};
const customer = call('customers:add', customerPayload);
const customerReplay = call('customers:add', customerPayload);
const customerConfirmReplay = call('customers:add', {
  ...customerPayload, confirmDuplicateCustomer: true
});
check('إضافة عميل: إعادة وتأكيد منعكس بلا توأم',
  customerReplay.id === customer.id &&
  customerReplay.attemptReplay === true &&
  customerConfirmReplay.id === customer.id &&
  one('SELECT COUNT(*) AS c FROM customers').c === 1);
expectThrow('نفس مفتاح العميل ورقم مختلف: رفض صريح',
  () => call('customers:add',
    { ...customerPayload, phone: '01000001372' }),
  'راجع السجل أولًا');
expectThrow('عميل جديد بنفس الرقم: رفض صريح بلا توأم',
  () => call('customers:add', {
    ...customerPayload, attempt_key: 'p137-customer-2'
  }), 'مسجل بالفعل');
call('customers:add', {
  name: 'سمي 137', phone: '', notes: '',
  attempt_key: 'p137-customer-phoneless'
});
expectThrow('سمي بلا هاتف ثم إضافة بهاتف بلا تأكيد: سؤال قائم',
  () => call('customers:add', {
    name: 'سمي 137', phone: '01000001379', notes: '',
    attempt_key: 'p137-customer-3'
  }), 'DUPLICATE_CUSTOMER_CONFIRM');
const namesake = call('customers:add', {
  name: 'سمي 137', phone: '01000001379', notes: '',
  attempt_key: 'p137-customer-3',
  confirmDuplicateCustomer: true
});
check('سمي مقصود بتأكيد ومفتاحه نفسه: يسجل وحده',
  namesake.id !== customer.id &&
  !namesake.attemptReplay &&
  one('SELECT COUNT(*) AS c FROM customers').c === 3);

// دين عميل افتتاحي 500 وتحصيله: درج مرة واحدة
call('opening:addBalance', {
  kind: 'customer', partyId: customer.id,
  amount: 500, ledgerDate: null,
  note: 'دين قديم من الدفتر',
  attempt_key: 'p137-customer-opening-1'
});
const paymentPayload = {
  customerId: customer.id, amount: 500,
  paymentMethod: 'cash', notes: '',
  receivedCash: 500,
  attempt_key: 'p137-customer-payment-1'
};
const payment = call('customers:recordPayment', paymentPayload);
const paymentReplay = call(
  'customers:recordPayment', paymentPayload);
check('تحصيل 500: إعادة مسماة والدرج دخل مرة واحدة',
  paymentReplay.id === payment.id &&
  paymentReplay.attemptReplay === true &&
  near(one(`SELECT COALESCE(SUM(CASE WHEN direction='in'
    THEN amount ELSE -amount END),0) AS net
    FROM cashbox_transactions`).net, 500));

// تسوية مالك 500 ثم بيعة 100 ثم إعادة ضغط بنفس المفتاح
const settlementPayload = {
  attempt_key: 'p137-owner-settlement-1'
};
const settlement = call(
  'reports:ownerSettlement', settlementPayload);
check('تسوية مالك أولى تستلم 500',
  near(settlement.amount, 500) &&
  !settlement.attemptReplay, settlement);

const salePayload = {
  items: [{ id: medId, quantity: 1, unit: 'box' }],
  attempt_key: 'p137-sale-1'
};
const sale = call('sales:complete', salePayload);
const saleReplay = call('sales:complete', salePayload);
check('بيعة 100 بعد التسوية: إعادة مسماة ومخزون نقص مرة',
  near(sale.total, 100) &&
  saleReplay.saleId === sale.saleId &&
  saleReplay.attemptReplay === true &&
  one('SELECT COALESCE(SUM(quantity),0) AS quantity ' +
    'FROM batches WHERE medicine_id = ?',
    medId).quantity === 99);

const receivedSalePayload = {
  items: [{ id: medId, quantity: 1, unit: 'box' }],
  receivedCash: 100,
  attempt_key: 'p137-sale-received-1'
};
const receivedSale = call('sales:complete', receivedSalePayload);
const receivedSaleReplay = call(
  'sales:complete', receivedSalePayload);
check('بيعة بمستلم: إعادة مسماة بنفس الرقم',
  receivedSaleReplay.saleId === receivedSale.saleId &&
  receivedSaleReplay.attemptReplay === true);
expectThrow('نفس مفتاح البيع ومستلم مختلف: رفض لا ابتلاع',
  () => call('sales:complete', {
    ...receivedSalePayload, receivedCash: 200
  }), 'مستخدم لطلب مختلف');

const settlementReplay = call(
  'reports:ownerSettlement', settlementPayload);
const settlementRows = one(
  'SELECT COUNT(*) AS c, ' +
  'COALESCE(SUM(amount_cents),0) AS cents ' +
  'FROM owner_settlements');
check('إعادة ضغط التسوية لا تسحب بيعة 100 ولا تصنع فائضًا',
  settlementReplay.id === settlement.id &&
  settlementReplay.attemptReplay === true &&
  near(settlementReplay.amount, 500) &&
  settlementRows.c === 1 &&
  settlementRows.cents === 50000,
  settlementReplay);
const summary = call('reports:shiftSummary', {});
check('الدرج بعد إعادة التسوية فيه البيعتان 200',
  near(summary.expected_drawer_total, 200),
  summary.expected_drawer_total);
// مرور وقت حقيقي بين تسويتين مقصودتين: حارس نفس
// الثانية القائم يرجع الأولى، فتُرجع لحظتها ثانيتين
// محاكاة لوقت مرّ فعلًا قبل التسوية المقصودة الثانية.
db.prepare(`UPDATE owner_settlements
  SET created_at = datetime(created_at, '-2 seconds')
  WHERE id = ?`).run(settlement.id);
const settlementSecond = call('reports:ownerSettlement', {
  attempt_key: 'p137-owner-settlement-2'
});
check('تسوية مقصودة جديدة بمفتاح جديد تستلم 200',
  near(settlementSecond.amount, 200) &&
  !settlementSecond.attemptReplay &&
  one('SELECT COUNT(*) AS c FROM owner_settlements').c === 2,
  settlementSecond);

// شراء عادي 100×37.43 آجل: إعادة مسماة وبونص مختلف يرفض
const purchasePayload = {
  supplierId: supplier.id,
  invoiceNumber: 'INV137',
  paidNow: 0,
  paymentMethod: 'cash',
  notes: '',
  attempt_key: 'p137-purchase-1',
  items: [{
    medicineId: medId, quantity: 100, bonusQuantity: 0,
    batchNumber: 'B137', expiryDate: '2028-06-01',
    purchasePrice: 37.43, sellingPrice: 100
  }]
};
const purchase = call('purchases:complete', purchasePayload);
const purchaseReplay = call(
  'purchases:complete', purchasePayload);
check('شراء 3,743 آجل: إعادة مسماة والمستحق لم يتضاعف',
  purchaseReplay.purchaseId === purchase.purchaseId &&
  purchaseReplay.attemptReplay === true &&
  near(purchase.due, 3743),
  purchase);
expectThrow('نفس مفتاح الشراء وبونص مختلف: رفض صريح',
  () => call('purchases:complete', {
    ...purchasePayload,
    items: [{ ...purchasePayload.items[0], bonusQuantity: 10 }]
  }), 'مستخدم لطلب مختلف');

// دفعة مورد ومصروف وخزينة: إعادة مسماة بلا حركة ثانية
const supplierPayPayload = {
  supplierId: supplier.id, amount: 1000,
  paymentMethod: 'cash', notes: '',
  attempt_key: 'p137-supplier-payment-1'
};
const supplierPay = call('suppliers:pay', supplierPayPayload);
const supplierPayReplay = call(
  'suppliers:pay', supplierPayPayload);
check('دفعة مورد 1,000: إعادة مسماة بلا سداد ثانٍ',
  supplierPayReplay.id === supplierPay.id &&
  supplierPayReplay.attemptReplay === true &&
  one('SELECT COUNT(*) AS c FROM supplier_payments').c === 1);

const expensePayload = {
  title: 'إيجار 137', amount: 3000,
  category: 'إيجار', notes: '',
  payment_method: 'cash',
  attempt_key: 'p137-expense-1'
};
const expense = call('expenses:add', expensePayload);
const expenseReplay = call('expenses:add', expensePayload);
check('مصروف 3,000: إعادة مسماة بلا مصروف ثانٍ',
  expenseReplay.id === expense.id &&
  expenseReplay.attemptReplay === true &&
  one('SELECT COUNT(*) AS c FROM expenses').c === 1);

const treasuryPayload = {
  direction: 'in', amount: 250,
  notes: 'حركة 137',
  attempt_key: 'p137-treasury-1'
};
const treasury = call('treasury:addManual', treasuryPayload);
const treasuryReplay = call(
  'treasury:addManual', treasuryPayload);
check('حركة خزينة: إعادة مسماة بلا حركة ثانية',
  treasuryReplay.id === treasury.id &&
  treasuryReplay.attemptReplay === true &&
  one(`SELECT COUNT(*) AS c FROM cashbox_transactions
    WHERE source = 'manual'`).c === 1);

// بلا مفتاح: السلوك القديم كما هو (لا إلزام خادمي)
const noKeyCustomer = call('customers:add', {
  name: 'عميل بلا مفتاح 137', phone: '01000001373',
  notes: ''
});
check('بلا مفتاح محاولة يعمل كما كان',
  noKeyCustomer.success === true && noKeyCustomer.id > 0);

uiJourney().then(() => {
  console.log(
    'phase137: ' + passed + '/' + (passed + failed));
  process.exit(failed ? 1 : 0);
}).catch((error) => {
  console.log('FAIL - uiJourney threw :: ' +
    (error && error.stack || error));
  console.log(
    'phase137: ' + passed + '/' + (passed + failed + 1));
  process.exit(1);
});
