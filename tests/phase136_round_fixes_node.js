'use strict';

// جولة 2026-12-24: ثلاجة/بدائل/نقل ملكية/أمان 8 وقفل
// أسبوعين/روشتة جزئية/فكة/تسوية إلكترونية/مستند متأخر.
// الأرقام واقعية، وكل رفض إلكتروني يُفحص بلا حركة جزئية.

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const indexJs = fs.readFileSync(
  path.join(root, 'index.js'), 'utf8'
);
const html = fs.readFileSync(
  path.join(root, 'index.html'), 'utf8'
);
const guide = fs.readFileSync(
  path.join(root, 'USER_GUIDE.md'), 'utf8'
);
const sellerGuide = fs.readFileSync(
  path.join(root, 'SELLER_GUIDE.md'), 'utf8'
);

let passed = 0;
let failed = 0;

function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log('ok - ' + name);
  } else {
    failed += 1;
    console.log(
      'FAIL - ' + name +
      (detail === undefined
        ? ''
        : ' :: ' + JSON.stringify(detail))
    );
  }
}

function near(a, b) {
  return Math.abs(Number(a) - Number(b)) < 0.005;
}

function datePlus(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' +
    pad(d.getMonth() + 1) + '-' + pad(d.getDate());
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

// ---------- واجهة: بحث وبدائل وترخيص ----------

global.appSettings = { expiry_alert_days: 30 };
global.safeSettingInteger = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max
    ? n : fallback;
};
global.medicines = [];
global.COUNTER_SEARCH_LIMIT = 50;
global.medicineKeysCache = new WeakMap();
global.lastQueryRaw = null;
global.lastQueryParts = null;
global.document = {
  createElement: () => ({
    value: '',
    textContent: '',
    dataset: {},
    setAttribute() {}
  })
};

const uiNames = [
  'localDateString', 'expiryAlertDays',
  'expiryAlertLimitString', 'normalizeArabic',
  'barcodeZeroNormalized', 'medicineKeys',
  'searchQueryParts', 'normalizedSearchQuery',
  'isNumericSearchQuery', 'barcodeMatchesSearch',
  'medicineBarcodeMatchesQuery', 'medicineSearchKey',
  'canonSearchText', 'medicineSearchCanonMatch',
  'medicineSearchTextMatch', 'medicineMatchesQuery',
  'medicineDisplayKey', 'medicineTwinKeys',
  'medicineTwinSuffix', 'medicineWordRescueMatches',
  'appendCounterOptions', 'formatMoney',
  'medicineTotalStrips', 'medicineTotalUnits',
  'medicineUnitsPerStrip', 'unitsStockLabel', 'stockLabel', 'roundedSellingPriceCents',
  'roundedSellingPrice',
  'derivedStripPrice', 'derivedTabletPrice',
  'saleMedicineOptionText', 'licenseExpiryInfo'
];
const ui = eval(
  uiNames.map((name) =>
    extractFunction(html, name)
  ).join('\n') +
  '\n;({' + uiNames.join(',') + '})'
);

const searchMeds = [
  { id: 1, name: 'Panadol 5mg', barcode: '' },
  { id: 2, name: 'Panadol 15mg', barcode: '' },
  { id: 3, name: 'Panadol 25', barcode: '' },
  { id: 4, name: 'Drug 500mg', barcode: '' },
  { id: 5, name: 'Drug 1500mg', barcode: '' },
  { id: 6, name: 'Drug 500 mcg', barcode: '' },
  { id: 7, name: 'دواء ٥٠٠ مجم', barcode: '' }
];
const matchIds = (query) => searchMeds
  .filter((m) => ui.medicineMatchesQuery(m, query))
  .map((m) => m.id);

check('بحث 5 لا يطابق 15/25',
  JSON.stringify(matchIds('5')) === '[1]',
  matchIds('5'));
check('بحث 500 لا يطابق 1500',
  JSON.stringify(matchIds('500')) === '[4,6,7]',
  matchIds('500'));
check('500 mg تطابق 500mg ومجم ولا تخلط mcg',
  JSON.stringify(matchIds('500 mg')) === '[4,7]',
  matchIds('500 mg'));
check('500 مجم توحّد مع mg',
  JSON.stringify(matchIds('500 مجم')) === '[4,7]',
  matchIds('500 مجم'));
check('أرقام مشرقية في البحث',
  JSON.stringify(matchIds('٥٠٠')) === '[4,6,7]',
  matchIds('٥٠٠'));
check('500 mcg وحدها',
  JSON.stringify(matchIds('500 mcg')) === '[6]',
  matchIds('500 mcg'));
check('إنقاذ mg 500 لا يجرّ mcg',
  JSON.stringify(
    ui.medicineWordRescueMatches(searchMeds, 'mg 500')
      .map((m) => m.id)
  ) === '[4,7]',
  ui.medicineWordRescueMatches(searchMeds, 'mg 500'));

const baseOption = {
  id: 10, name: 'دواء اختبار', quantity: 0,
  selling_price: 100, strips_per_box: 3,
  strip_price: 35, tablets_per_box: 30,
  expiry_date: datePlus(90),
  opened_expiry_date: null,
  expired_quantity: 0, invalid_expiry_quantity: 0,
  recalled_quantity: 0, opened_strips: 0,
  expired_opened_quantity: 0,
  recalled_opened_quantity: 0,
  opened_tablets: 0,
  expired_opened_tablets_quantity: 0,
  recalled_opened_tablets_quantity: 0
};
const recalledText = ui.saleMedicineOptionText(
  { ...baseOption, recalled_quantity: 92 }, new Set()
);
check('صفر المحجور يسمي الحجر لا نفد',
  recalledText.includes('محجور') &&
  !recalledText.includes('نفد'), recalledText);
const invalidText = ui.saleMedicineOptionText(
  { ...baseOption, invalid_expiry_quantity: 4 },
  new Set()
);
check('صفر الفاسد يسمي الصلاحية الفاسدة',
  invalidText.includes('صلاحية فاسدة') &&
  !invalidText.includes('نفد'), invalidText);
const expiredText = ui.saleMedicineOptionText(
  { ...baseOption, expired_quantity: 7 }, new Set()
);
check('صفر المنتهي يسمي الانتهاء',
  expiredText.includes('منتهي') &&
  !expiredText.includes('نفد'), expiredText);
const nearText = ui.saleMedicineOptionText(
  {
    ...baseOption, quantity: 20,
    expiry_date: datePlus(10)
  },
  new Set()
);
check('خيار البيع ينبه قرب الانتهاء بتاريخه',
  nearText.includes('قرب ينتهي ' + datePlus(10)),
  nearText);

const twinShown = {
  id: 20, name: 'توأم', barcode: '111',
  quantity: 5, selling_price: 50
};
global.medicines = [
  twinShown,
  {
    id: 21, name: 'توأم', barcode: '999888',
    quantity: 5, selling_price: 50
  }
];
const twinSelect = {
  children: [],
  appendChild(option) { this.children.push(option); }
};
ui.appendCounterOptions(
  twinSelect, [twinShown], []
);
check('توأم خارج المعروض يجعل باركود المعروض ظاهرًا',
  twinSelect.children[0].textContent.includes('باركود 111'),
  twinSelect.children[0].textContent);
const twinNoBarcode = { ...twinShown, barcode: '' };
global.medicines = [
  twinNoBarcode,
  {
    id: 22, name: 'توأم', barcode: '999888',
    quantity: 5, selling_price: 50
  }
];
const twinSelect2 = {
  children: [],
  appendChild(option) { this.children.push(option); }
};
ui.appendCounterOptions(
  twinSelect2, [twinNoBarcode], []
);
check('معروض توأم بلا باركود يظهر برقم صنفه',
  twinSelect2.children[0].textContent.includes('صنف #20'),
  twinSelect2.children[0].textContent);
global.medicines = [];
global.COUNTER_SEARCH_LIMIT = 50;
global.medicineKeysCache = new WeakMap();
global.lastQueryRaw = null;
global.lastQueryParts = null;

check('ترخيص بعد 15 يومًا ينبه',
  ui.licenseExpiryInfo(new Date(Date.now() + 15 * 86400000).toISOString(), Date.now()).expiringSoon === true);
check('ترخيص بعد 30 يومًا ينبه',
  ui.licenseExpiryInfo(new Date(Date.now() + 30 * 86400000).toISOString(), Date.now()).expiringSoon === true);
check('ترخيص بعد 31 يومًا لا ينبه',
  ui.licenseExpiryInfo(new Date(Date.now() + 31 * 86400000).toISOString(), Date.now()).expiringSoon === false);

// شارات السلة وسطور المستند المتأخر: وجود الكود الحاكم.
// شارة قرب الانتهاء لأقرب صلاحية في الحوضين معًا
// (مقفل/مفتوح): حساب nearest نفسه يُستخرج ويُشغَّل
// على الحالات، لا مطابقة نص قديم.
const nearestStart = html.indexOf('const nearest = [');
const nearestEnd = html.indexOf(
  'const today = localDateString();', nearestStart);
const nearestOf = new Function('cartMedicine',
  html.slice(nearestStart, nearestEnd) +
  '\nreturn nearest;');
const nearestClosed = nearestOf({
  expiry_date: '2027-01-10',
  expiry_batch_number: 'CLOSED136',
  opened_expiry_date: '2027-03-10',
  opened_expiry_batch_number: 'OPEN136'
});
const nearestOpened = nearestOf({
  expiry_date: '2027-03-10',
  expiry_batch_number: 'CLOSED136',
  opened_expiry_date: '2027-01-10',
  opened_expiry_batch_number: 'OPEN136'
});
const nearestNoOpened = nearestOf({
  expiry_date: '2027-01-10',
  expiry_batch_number: 'CLOSED136',
  opened_expiry_date: null,
  opened_expiry_batch_number: null
});
check('شارة قرب الانتهاء لأقرب الحوضين مقفلًا ومفتوحًا',
  nearestStart >= 0 && nearestEnd > nearestStart &&
  nearestClosed.date === '2027-01-10' &&
  nearestClosed.opened === false &&
  nearestClosed.batch === 'CLOSED136' &&
  nearestOpened.date === '2027-01-10' &&
  nearestOpened.opened === true &&
  nearestOpened.batch === 'OPEN136' &&
  nearestNoOpened.date === '2027-01-10' &&
  nearestNoOpened.opened === false,
  JSON.stringify(
    [nearestClosed, nearestOpened, nearestNoOpened]));
check('شارة المنتهي تشمل المفتوح شرائط وبرشامات',
  html.includes('expired_opened_quantity') &&
  html.includes('expired_opened_tablets_quantity'));
check('شارات المخلوط على متاح وحدة البيع',
  html.includes('unitAvailable > 0'));
check('بحث الشراء يحسب التوأم من الكتالوج كله',
  html.includes('purchaseMedicinesCache.length') &&
  html.includes('? purchaseMedicinesCache : purchaseRanked'));
check('تاريخ دفتر الافتتاحي يُمسح بعد الحفظ',
  html.includes(
    "document.getElementById('opening' + K + 'Date')" +
    ".value = '';"
  ));
check('تحذير مدفوع شراء متأخر ثابت',
  html.includes('المدفوع الآن الكاش هيتخصم من درج'));
check('تحذير مصروف متأخر ثابت',
  html.includes('المصروف الكاش هيتخصم من درج'));
check('تحذير عدّ قديم ثابت في الجرد',
  html.includes('عدّ قديم على ورقة يُعاد عدّه'));
check('حوار الإغلاق يذكر سلة قفل الخمول',
  indexJs.includes('سلة محفوظة من قفل الخمول') &&
  html.includes('stashed,'));
check('لوحة الحجر معممة لأي سبب',
  html.includes('حجر تشغيلة (عزلها عن البيع لأي سبب)') &&
  !html.includes('محجورة مسحوبة'));

// ---------- أدلة: وعود مصححة وحدود محتجزة ----------

check('دليل الثلاجة مستقل ويحجر قبل الجرد النازل',
  guide.includes('عطل الثلاجة أو شك في التخزين') &&
  guide.includes('قبل أي جرد نازل'));
check('دليل الثلاجة يحذر تصفير قبل تعويض المورد',
  guide.includes('ما تصفّرش بالجرد قبل حسم تعويض'));
check('دليل قفل أسبوعين يحذر تسوية تبتلع العجز',
  guide.includes('الصيدلية تقفل أسبوعين') &&
  guide.includes('6,735') && guide.includes('15.00'));
check('روشتة جزئية سطر تشغيل بلا عربون',
  guide.includes('لا تقبض مقدمًا للباقي') &&
  guide.includes('بيعًا جديدًا بسعر يومه'));
check('فكة: المستلم المحفوظ يعاد طباعته',
  guide.includes('يظهر هو والباقي المشتق منه') &&
  !guide.includes('المستلم لا يُحفظ'));
check('فكة: فرق التقفيل لا يُغسل بحركة مجمعة',
  guide.includes('لا بحركة خزينة يدوية مجمعة'));
check('إلكتروني: لا وعد مطابقة كشف تسوية',
  !guide.includes('يطابق كشف تسويتها') &&
  guide.includes('قبل عمولة الوسيلة وتوقيت وصولها'));
check('إلكتروني: تحقق من تطبيق الصيدلية لا سكرين شوت',
  guide.includes('لا من سكرين شوت العميل'));
check('مستند متأخر: ربح حسب تاريخ التسجيل',
  guide.includes('مستند وصل متأخر') &&
  guide.includes('حسب تاريخ التسجيل') &&
  !guide.includes('يوم حدوثها'));
check('بائع: تأهيل إلكتروني وحدوده',
  sellerGuide.includes('بتسدد موردين إلكترونيًا بانتظام') &&
  sellerGuide.includes('لا مطابقة كشف تلقائية'));
check('بائع: مستند متأخر بلا تأريخ بأثر رجعي',
  sellerGuide.includes('لا تأريخ بأثر رجعي'));
check('بائع: مواعيد دعم إجازة طويلة',
  sellerGuide.includes('قبل العيد أو إجازة طويلة أعلن مواعيد الدعم'));
check('لا عربون ولا تقريب فكة مبني في الواجهة',
  !html.includes('عربون الروشتة') &&
  !html.includes('تقريب فكة'));

// ---------- خادم: تجهيزة حقيقية ----------

const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO_DIR = root;
const tempDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'phase136-')
);
const handlers = {};
const ipcListeners = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: (channel, fn) => { ipcListeners[channel] = fn; }
};
let lastMessageBox = null;
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({
    canceled: true, filePaths: []
  }),
  showMessageBox: async (win, options) => {
    lastMessageBox = options;
    return { response: 0 };
  }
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
  tempDir, 'training-mode.flag'
);
const TRAINING_NAME_PATH = path.join(
  tempDir, 'training-pharmacy-name.txt'
);
const { buildXlsx, parseXlsx } = require(
  path.join(root, 'xlsx.js')
);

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
const one = (sql, ...args) =>
  db.prepare(sql).get(...args);
const all = (sql, ...args) =>
  db.prepare(sql).all(...args);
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
  VALUES ('owner136', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-136'))
  .lastInsertRowid);
const owner = {
  id: ownerId, username: 'owner136',
  display_name: 'المالك', role: 'owner',
  permissions_override: null,
  startedAt: new Date().toISOString()
};
__exports.setUser(owner);
call('settings:update', { pharmacy_name: 'صيدلية 136' });

const shiftPermissions = [
  'medicines:view', 'sales:create', 'sales:view',
  'sales:return', 'suppliers:view',
  'purchases:create', 'purchases:view',
  'expenses:view', 'customers:view',
  'requests:view', 'treasury:manual'
];
function makeUser(username, override) {
  const id = Number(db.prepare(`
    INSERT INTO users
      (username, display_name, password_hash, role,
       permissions_override)
    VALUES (?, ?, ?, 'morning', ?)`)
    .run(username, username,
      __exports.hashPassword('pass-136'),
      JSON.stringify(override)).lastInsertRowid);
  return {
    id, username, display_name: username,
    role: 'morning',
    permissions_override: JSON.stringify(override),
    startedAt: new Date().toISOString()
  };
}
function userWithOnly(username, permissions) {
  return makeUser(username, {
    add: permissions,
    remove: shiftPermissions.filter(
      (p) => !permissions.includes(p)
    )
  });
}
const cashier = makeUser('cashier136', {
  add: [], remove: []
});
let attemptSeq = 0;
const attempt = (label) =>
  'phase136-' + label + '-' + (++attemptSeq);

let barcodeSeq = 1360000;
function addMed(name, price, extra) {
  return call('medicines:add', Object.assign({
    name, barcode: String(++barcodeSeq),
    selling_price: price, min_stock: 1
  }, extra || {})).id;
}
function addSupplier(name) {
  return call('suppliers:add', { name }).id;
}
function purchase(supplierId, medId, options) {
  const o = options || {};
  return call('purchases:complete', {
    supplierId,
    invoiceNumber: o.invoiceNumber ||
      ('P136-' + (++attemptSeq)),
    paidNow: o.paidNow || 0,
    paymentMethod: o.paymentMethod || 'cash',
    recipientNumber: o.recipientNumber,
    recipientReference: o.recipientReference,
    attempt_key: attempt('purchase'),
    items: [{
      medicineId: medId,
      batchNumber: o.batch || ('B136-' + attemptSeq),
      quantity: o.quantity,
      bonusQuantity: o.bonusQuantity || 0,
      purchasePrice: o.cost,
      sellingPrice: o.price,
      expiryDate: o.expiryDate || '2028-06-01'
    }]
  });
}
function sale(medId, quantity, options) {
  const o = options || {};
  return call('sales:complete', Object.assign({
    items: [{
      id: medId, quantity,
      unit: o.unit || 'box'
    }],
    attempt_key: attempt('sale')
  }, o.payload || {}));
}
function saleItemOf(saleId) {
  return one(
    'SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id',
    saleId
  );
}
function drawer() {
  const row = one(`
    SELECT COALESCE(SUM(CASE WHEN direction = 'in'
      THEN amount ELSE -amount END), 0) AS net
    FROM cashbox_transactions
    WHERE source <> 'owner_settlement'`);
  return Math.round(row.net * 100) / 100;
}
function manual(direction, amount, notes) {
  return call('treasury:addManual', {
    direction, amount, notes,
    attempt_key: attempt('manual')
  });
}
function batchOfPurchase(purchaseId) {
  return one(`
    SELECT b.* FROM batches b
    JOIN purchase_items pi ON pi.batch_id = b.id
    WHERE pi.purchase_id = ?`, purchaseId);
}

// أرقام محفظة/إنستا الصيدلية تحفظ وتقرأ، ولا تدخل فاتورة.
call('settings:update', {
  wallet_number: '01013613613',
  instapay_number: 'pharmacy136@instapay'
});
const savedSettings = call('settings:getAll');
check('رقما محفظة وإنستا الصيدلية محفوظان',
  savedSettings.wallet_number === '01013613613' &&
  savedSettings.instapay_number ===
    'pharmacy136@instapay',
  JSON.stringify(savedSettings));
// لا عدّ وقوعات: الرقمان قد يظهران في إعدادات وبيع
// بمواضع مشروعة كثيرة؛ الحارس أن لا دالة طباعة بعينها
// تقرأهما أصلًا، والدوال تُكتشف من المصدر لا قائمة مثبتة.
const printFunctionNames = [...html.matchAll(
  /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)]
  .map((match) => match[1])
  .filter((name) => /print/i.test(name));
const printSources = printFunctionNames.map((name) =>
  extractFunction(html, name));
check('رقما الدفع يظهران في البيع ولا يدخلان الطباعة',
  html.includes('saleElectronicNumbers') &&
  printFunctionNames.length > 10 &&
  printSources.every((source) =>
    !source.includes('wallet_number') &&
    !source.includes('instapay_number')) &&
  guide.includes('ولا يُطبع على الفاتورة'),
  printFunctionNames.filter((name, index) =>
    printSources[index].includes('wallet_number') ||
    printSources[index].includes('instapay_number')));

// ثلاجة: 100 + 10 بونص × 180، بيع 20 بخصم 5%،
// مرتجع علبتين، ثم حجر 92. الأساس 18,000 على 110.
const fridgeSupplier = addSupplier('مورد ثلاجة 136');
const fridgeMed = addMed('دواء ثلاجة 136', 250, {
  strips_per_box: 3, strip_price: 90,
  tablets_per_box: 30
});
const fridgePurchase = purchase(
  fridgeSupplier, fridgeMed, {
    quantity: 100, bonusQuantity: 10,
    cost: 180, price: 250, batch: 'FRIDGE136'
  }
);
const fridgeBatch = batchOfPurchase(
  fridgePurchase.purchaseId
);
const fridgeSale = sale(fridgeMed, 20, {
  payload: {
    discountType: 'percent', discountValue: 5,
    paidCash: 4750
  }
});
check('بيع الثلاجة 20 بخصم 5% صافي 4750',
  near(fridgeSale.total, 4750), fridgeSale);
const fridgeReturn = call('sales:return', {
  saleId: fridgeSale.saleId,
  items: [{
    saleItemId: saleItemOf(fridgeSale.saleId).id,
    quantity: 2
  }],
  reason: 'مرتجع قبل عطل الثلاجة',
  attempt_key: attempt('fridge-return')
});
check('مرتجع علبتين يعيد 475 نقدًا',
  near(fridgeReturn.cashRefund, 475), fridgeReturn);
const fridgeRecall = call('batches:recall', {
  batchId: fridgeBatch.id,
  reason: 'عطل ثلاجة وشك تخزين'
});
check('حجر 92 بقيمة 15054.54',
  fridgeRecall.quantity === 92 &&
  fridgeRecall.valueCents === 1505454,
  fridgeRecall);
const fridgeCard = call('reports:medicineMovement', {
  medicineId: fridgeMed, period: 'all'
});
check('كارت الحركة: صالح صفر ومحجور 92',
  fridgeCard.current_stock === 0 &&
  fridgeCard.recalled_stock === 92,
  fridgeCard);
const fridgeBatches = call('inventory:getBatches', {
  medicineId: fridgeMed
});
check('قائمة التشغيلات قيمة الحجر كاملة',
  fridgeBatches.length === 1 &&
  near(fridgeBatches[0].recalled_value_cents / 100,
    15054.54),
  fridgeBatches);
const fridgeArchive = call(
  'medicines:archiveInfo', fridgeMed
);
check('الأرشفة تذكر محجور 92 وقيمته',
  fridgeArchive.recalled_locked_boxes === 92 &&
  near(fridgeArchive.recalled_value, 15054.54),
  fridgeArchive);

// مفتوح من تشغيلة محجورة: شريطان أساسهما 109.09
// لا يسقطان من قيمة الحجر ولا الأرشفة.
const openedMed = addMed('دواء مفتوح ثلاجة 136', 200, {
  strips_per_box: 3, strip_price: 75
});
const openedPurchase = purchase(
  fridgeSupplier, openedMed, {
    quantity: 10, cost: 163.64, price: 200,
    batch: 'OPEN136'
  }
);
sale(openedMed, 1, { unit: 'strip' });
const openedBatch = batchOfPurchase(
  openedPurchase.purchaseId
);
const openedRecall = call('batches:recall', {
  batchId: openedBatch.id,
  reason: 'شك تخزين بعد فتح علبة'
});
check('قيمة الحجر تشمل شريطين مفتوحين 109.09',
  openedRecall.valueCents === 158185,
  openedRecall);
const openedCard = call('reports:medicineMovement', {
  medicineId: openedMed, period: 'all'
});
check('كارت الحركة يفصل محجور المفتوح',
  openedCard.current_stock === 0 &&
  openedCard.recalled_stock === 9 &&
  openedCard.recalled_opened_stock === 2,
  openedCard);
const openedArchive = call(
  'medicines:archiveInfo', openedMed
);
check('أرشفة المفتوح تذكر شريطين وقيمتهما',
  openedArchive.recalled_opened_strips === 2 &&
  near(openedArchive.recalled_opened_value, 109.09) &&
  near(openedArchive.recalled_value, 1581.85),
  openedArchive);

// أمان 8: سعر الشراء لمن يحتاجه في عمله فقط.
const securityMed = addMed('دواء أمان 136', 250);
purchase(fridgeSupplier, securityMed, {
  quantity: 20, cost: 180, price: 250,
  batch: 'SEC136'
});
const permissionCases = [
  ['medicines:view', true],
  ['purchases:create', true],
  [['purchases:view', 'sales:create'], true],
  ['sales:create', false],
  ['requests:view', false],
  ['reports:view', false],
  ['inventory:adjust', false],
  ['medicines:price', false],
  ['medicines:add', false],
  ['medicines:archive', false]
];
permissionCases.forEach(([permission, visible], index) => {
  const permissions = Array.isArray(permission)
    ? permission : [permission];
  const user = userWithOnly(
    'perm136_' + index, permissions
  );
  __exports.setUser(user);
  const row = call('medicines:getAll', {})
    .find((m) => m.id === securityMed);
  check('سعر الشراء مع ' + permissions.join('+') +
    (visible ? ' ظاهر' : ' محجوب'),
  !!row && (visible
    ? near(row.purchase_price, 180)
    : row.purchase_price === null),
  row);
});
__exports.setUser(cashier);
const cashierRow = call('medicines:getAll', {})
  .find((m) => m.id === securityMed);
check('وردية عادية ترى آخر سعر شراء لتعبئة الشراء',
  !!cashierRow && near(cashierRow.purchase_price, 180),
  cashierRow);

// تحت التكلفة: الكاشير لا يتعلم التكلفة من الرفض،
// والمالك يؤكد بالأرقام ويُدقق بها.
__exports.setUser(owner);
call('settings:update', {
  shift_discount_cap_percent: '50'
});
__exports.setUser(cashier);
const belowError = expectThrow(
  'كاشير يرفض تحت التكلفة',
  () => sale(securityMed, 1, {
    payload: {
      discountType: 'percent', discountValue: 40,
      paidCash: 150
    }
  }),
  'أقل من التكلفة للمالك فقط'
);
check('رفض الكاشير بلا رقم تكلفة',
  !!belowError &&
  !belowError.message.includes('180') &&
  !belowError.message.includes('150'),
  belowError && belowError.message);
__exports.setUser(owner);
const ownerBelow = sale(securityMed, 1, {
  payload: {
    discountType: 'percent', discountValue: 40,
    paidCash: 150, confirmBelowCost: true
  }
});
const belowAudit = one(`
  SELECT * FROM audit_log
  WHERE action = 'sale_below_cost'
  ORDER BY id DESC LIMIT 1`);
check('مالك يؤكد تحت التكلفة وتدقيقه بالأرقام',
  !!ownerBelow.saleId && !!belowAudit &&
  belowAudit.details.includes('150') &&
  belowAudit.details.includes('180'),
  belowAudit);
call('settings:update', {
  shift_discount_cap_percent: '5'
});

// نقل ملكية 2: الصافي على الصالح فقط، والمنتهي/
// الفاسد والمحجور ظاهر خارج الصافي. فروق نسبية حتى
// لا تلوثها معاملات السيناريوهات السابقة.
const openingBefore = call('opening:summary');
const ownValid = addMed('افتتاح صالح 136', 150);
purchase(fridgeSupplier, ownValid, {
  quantity: 10, cost: 100, price: 150,
  batch: 'OWN-VALID136'
});
const ownExpired = addMed('افتتاح منتهي 136', 150);
db.prepare(`
  INSERT INTO batches
    (medicine_id, batch_number, quantity,
     purchase_price, selling_price, expiry_date,
     received_quantity, cost_pool_cents)
  VALUES (?, 'OWN-EXP136', 10, 100, 150,
          ?, 10, 100000)`)
  .run(ownExpired, datePlus(-1));
const ownInvalid = addMed('افتتاح فاسد 136', 150);
db.prepare(`
  INSERT INTO batches
    (medicine_id, batch_number, quantity,
     purchase_price, selling_price, expiry_date,
     received_quantity, cost_pool_cents)
  VALUES (?, 'OWN-INVALID136', 10, 100, 150,
          '2026-13-01', 10, 100000)`)
  .run(ownInvalid);
const ownRecalled = addMed('افتتاح محجور 136', 150);
const ownRecalledPurchase = purchase(
  fridgeSupplier, ownRecalled, {
    quantity: 10, cost: 100, price: 150,
    batch: 'OWN-REC136'
  }
);
call('batches:recall', {
  batchId: batchOfPurchase(
    ownRecalledPurchase.purchaseId
  ).id,
  reason: 'حجر نقل ملكية'
});
const openingAfter = call('opening:summary');
check('مطابقة الافتتاح: صالح +1000 داخل الصافي',
  openingAfter.stock_basis_cents -
    openingBefore.stock_basis_cents === 100000 &&
  openingAfter.net_cents ===
    openingAfter.drawer_cents +
    openingAfter.stock_basis_cents +
    openingAfter.receivables_cents -
    openingAfter.payables_cents,
  { openingBefore, openingAfter });
check('مطابقة الافتتاح: منتهي وفاسد +2000 خارج الصافي',
  openingAfter.expired_stock_cents -
    openingBefore.expired_stock_cents === 200000,
  openingAfter);
check('مطابقة الافتتاح: محجور +1000 خارج الصافي',
  openingAfter.recalled_stock_cents -
    openingBefore.recalled_stock_cents === 100000,
  openingAfter);
check('مطابقة الافتتاح تسمي الدرج غير معدود ولحظة العرض',
  openingAfter.equation.includes('مش معدود دلوقتي') &&
  !!openingAfter.as_of &&
  openingAfter.equation.includes('تسويات'),
  openingAfter.equation);

// قفل أسبوعين 4: أقدم مستحق مورد بلا ادعاء استحقاق.
const oldestSupplier = addSupplier('مورد أقدم مستحق 136');
const oldestMed = addMed('دواء أقدم مستحق 136', 150);
purchase(oldestSupplier, oldestMed, {
  quantity: 10, cost: 100, price: 150,
  batch: 'OLD136'
});
const openingSupplier = addSupplier(
  'مورد افتتاحي بتاريخ 136'
);
call('opening:addBalance', {
  kind: 'supplier', partyId: openingSupplier,
  amount: 5000, ledgerDate: '2025-01-15',
  note: 'رصيد قبل التشغيل',
  attempt_key: attempt('opening-supplier')
});
const openingNoDateSupplier = addSupplier(
  'مورد افتتاحي بلا تاريخ 136'
);
call('opening:addBalance', {
  kind: 'supplier', partyId: openingNoDateSupplier,
  amount: 3000, note: 'رصيد قبل التشغيل',
  attempt_key: attempt('opening-supplier-nodate')
});
const supplierRows = call('suppliers:getAll');
const oldestRow = supplierRows.find(
  (s) => s.id === oldestSupplier
);
const openingRow = supplierRows.find(
  (s) => s.id === openingSupplier
);
const openingNoDateRow = supplierRows.find(
  (s) => s.id === openingNoDateSupplier
);
check('أقدم فاتورة مورد مفتوحة بتاريخها',
  !!oldestRow && !!oldestRow.oldest_due_at &&
  oldestRow.oldest_open_is_opening === false,
  oldestRow);
check('أقدم افتتاحي بتاريخ دفتره',
  !!openingRow &&
  openingRow.oldest_open_is_opening === true &&
  openingRow.oldest_open_ledger_date === '2025-01-15',
  openingRow);
check('افتتاحي بلا تاريخ لا يخترع تاريخًا',
  !!openingNoDateRow &&
  openingNoDateRow.oldest_open_is_opening === true &&
  !openingNoDateRow.oldest_open_ledger_date,
  openingNoDateRow);
const purchaseOnly = userWithOnly(
  'purchaseonly136', ['purchases:create']
);
__exports.setUser(purchaseOnly);
const hiddenSupplierRow = call('suppliers:getAll')
  .find((s) => s.id === oldestSupplier);
check('أقدم مستحق محجوب عن إنشاء شراء وحده',
  !!hiddenSupplierRow &&
  hiddenSupplierRow.oldest_due_at == null &&
  hiddenSupplierRow.oldest_open_is_opening == null,
  hiddenSupplierRow);
__exports.setUser(owner);

// تسوية إلكترونية: داخل/خارج فيزا منفصلان قبل الصافي.
const cardSupplier = addSupplier('مورد فيزا 136');
const cardMed = addMed('دواء فيزا 136', 1000);
purchase(cardSupplier, cardMed, {
  quantity: 20, cost: 600, price: 1000,
  batch: 'CARD136'
});
const summaryPeriod = {
  from: new Date(Date.now() - 86400000).toISOString(),
  to: new Date(Date.now() + 86400000).toISOString()
};
const summaryBeforeCard = call(
  'reports:shiftSummary', summaryPeriod
);
sale(cardMed, 10, {
  payload: { paidCash: 0, paidCard: 10000 }
});
call('suppliers:pay', {
  supplierId: cardSupplier, amount: 4000,
  paymentMethod: 'card', notes: 'سداد فيزا',
  attempt_key: attempt('supplier-card')
});
const summaryAfterCard = call(
  'reports:shiftSummary', summaryPeriod
);
check('فيزا داخل 10000 وخارج 4000 وصافي 6000',
  near(summaryAfterCard.card_in_total -
    summaryBeforeCard.card_in_total, 10000) &&
  near(summaryAfterCard.card_out_total -
    summaryBeforeCard.card_out_total, 4000) &&
  near(summaryAfterCard.card_total -
    summaryBeforeCard.card_total, 6000),
  { summaryBeforeCard, summaryAfterCard });

// رقم مستلم إلزامي لكل خروج محفظة/إنستا.
const walletSupplier = addSupplier('مورد محفظة 136');
const walletMed = addMed('دواء محفظة 136', 500);
purchase(walletSupplier, walletMed, {
  quantity: 20, cost: 300, price: 500,
  batch: 'WALLET136'
});
const supplierPaymentsBefore = one(
  'SELECT COUNT(*) AS c FROM supplier_payments'
).c;
expectThrow('سداد مورد محفظة بلا رقم مستلم يرفض', () =>
  call('suppliers:pay', {
    supplierId: walletSupplier, amount: 1000,
    paymentMethod: 'wallet',
    attempt_key: attempt('supplier-wallet-no-number')
  }), 'رقم مستلم');
check('رفض سداد المحفظة بلا حركة جزئية',
  one('SELECT COUNT(*) AS c FROM supplier_payments').c ===
    supplierPaymentsBefore);
call('suppliers:pay', {
  supplierId: walletSupplier, amount: 1000,
  paymentMethod: 'wallet',
  recipientNumber: '٠١٠١٣٦١٣٦١٣',
  recipientReference: 'REF136',
  attempt_key: attempt('supplier-wallet-number')
});
const supplierWalletPayment = one(`
  SELECT * FROM supplier_payments
  ORDER BY id DESC LIMIT 1`);
check('سداد محفظة برقم عربي ومرجع يظهر في الملاحظات',
  supplierWalletPayment.notes.includes('01013613613') &&
  supplierWalletPayment.notes.includes('REF136'),
  supplierWalletPayment);

const expensesBefore = one(
  'SELECT COUNT(*) AS c FROM expenses'
).c;
expectThrow('مصروف إنستا بلا رقم مستلم يرفض', () =>
  call('expenses:add', {
    title: 'صيانة إنستا 136', amount: 750,
    category: 'صيانة', paymentMethod: 'instapay',
    attempt_key: attempt('expense-no-number')
  }), 'رقم مستلم');
check('رفض مصروف إنستا بلا حركة جزئية',
  one('SELECT COUNT(*) AS c FROM expenses').c ===
    expensesBefore);
const instaExpense = call('expenses:add', {
  title: 'صيانة إنستا 136', amount: 750,
  category: 'صيانة', paymentMethod: 'instapay',
  recipientNumber: '01113613613',
  recipientReference: 'INSTA136',
  attempt_key: attempt('expense-number')
});
const instaExpenseRow = one(
  'SELECT * FROM expenses WHERE id = ?',
  instaExpense.id || instaExpense.expenseId
);
check('مصروف إنستا برقم ومرجع يظهر في ملاحظاته',
  !!instaExpenseRow &&
  instaExpenseRow.notes.includes('01113613613') &&
  instaExpenseRow.notes.includes('INSTA136'),
  instaExpenseRow);

const purchasesBefore = one(
  'SELECT COUNT(*) AS c FROM purchases'
).c;
expectThrow('مدفوع شراء محفظة بلا رقم مستلم يرفض', () =>
  purchase(walletSupplier, walletMed, {
    quantity: 5, cost: 300, price: 500,
    batch: 'WALLET-NO136', paidNow: 500,
    paymentMethod: 'wallet'
  }), 'رقم مستلم');
check('رفض مدفوع الشراء بلا فاتورة جزئية',
  one('SELECT COUNT(*) AS c FROM purchases').c ===
    purchasesBefore);
const walletPurchase = purchase(
  walletSupplier, walletMed, {
    quantity: 5, cost: 300, price: 500,
    batch: 'WALLET-PAID136', paidNow: 500,
    paymentMethod: 'wallet',
    recipientNumber: '01213613613',
    recipientReference: 'PUR136'
  }
);
const walletPurchaseRow = one(
  'SELECT * FROM purchases WHERE id = ?',
  walletPurchase.purchaseId
);
check('مدفوع شراء محفظة برقم ومرجع في ملاحظات الفاتورة',
  walletPurchaseRow.notes.includes('01213613613') &&
  walletPurchaseRow.notes.includes('PUR136'),
  walletPurchaseRow);

const walletSale = sale(walletMed, 1, {
  payload: { paidCash: 0, paidWallet: 500 }
});
const returnsBefore = one(
  'SELECT COUNT(*) AS c FROM sale_returns'
).c;
const walletPreview = call('sales:returnPreview', {
  saleId: walletSale.saleId,
  items: [{
    saleItemId: saleItemOf(walletSale.saleId).id,
    quantity: 1
  }],
  reason: 'مرتجع محفظة'
});
check('معاينة مرتجع محفظة لا تطلب الرقم بعد',
  near(walletPreview.walletRefund, 500),
  walletPreview);
expectThrow('تنفيذ مرتجع محفظة بلا رقم مستلم يرفض', () =>
  call('sales:return', {
    saleId: walletSale.saleId,
    items: [{
      saleItemId: saleItemOf(walletSale.saleId).id,
      quantity: 1
    }],
    reason: 'مرتجع محفظة',
    attempt_key: attempt('return-wallet-no-number')
  }), 'رقم مستلم');
check('رفض مرتجع المحفظة بلا حركة جزئية',
  one('SELECT COUNT(*) AS c FROM sale_returns').c ===
    returnsBefore);
const walletReturn = call('sales:return', {
  saleId: walletSale.saleId,
  items: [{
    saleItemId: saleItemOf(walletSale.saleId).id,
    quantity: 1
  }],
  reason: 'مرتجع محفظة',
  recipientNumber: '01513613613',
  recipientReference: 'RET136',
  attempt_key: attempt('return-wallet-number')
});
const walletReturnRow = one(
  'SELECT * FROM sale_returns WHERE id = ?',
  walletReturn.returnId || walletReturn.id
);
const walletReturnAudit = one(`
  SELECT * FROM audit_log
  WHERE action = 'sale_return'
  ORDER BY id DESC LIMIT 1`);
check('مرتجع محفظة برقم ومرجع في السبب والتدقيق',
  !!walletReturnRow &&
  walletReturnRow.reason.includes('01513613613') &&
  walletReturnRow.reason.includes('RET136') &&
  walletReturnAudit.details.includes('محفظة') &&
  walletReturnAudit.details.includes('01513613613'),
  { walletReturnRow, walletReturnAudit });

// تعديل مصروف يصنع خروجًا إلكترونيًا جديدًا يطلب الرقم؛
// تعديل عنوان قائم أو نقصانه لا يطلب رقمًا جديدًا.
const cashExpense = call('expenses:add', {
  title: 'مصروف كاش للتعديل 136', amount: 100,
  category: 'تشغيل', paymentMethod: 'cash',
  attempt_key: attempt('expense-cash-edit')
});
const cashExpenseId = cashExpense.id ||
  cashExpense.expenseId;
const expenseManager = userWithOnly(
  'expensemanager136', ['expenses:manage']
);
__exports.setUser(expenseManager);
expectThrow('تحويل مصروف لمحفظة بلا رقم يرفض', () =>
  call('expenses:update', {
    id: cashExpenseId,
    title: 'مصروف كاش للتعديل 136',
    amount: 100, category: 'تشغيل',
    paymentMethod: 'wallet',
    reason: 'تصحيح وسيلة',
    attempt_key: attempt('expense-edit-no-number')
  }), 'رقم مستلم');
call('expenses:update', {
  id: cashExpenseId,
  title: 'مصروف محفظة بعد التعديل 136',
  amount: 100, category: 'تشغيل',
  paymentMethod: 'wallet',
  recipientNumber: '01099913613',
  reason: 'تصحيح وسيلة',
  attempt_key: attempt('expense-edit-number')
});
const editedMovement = one(`
  SELECT * FROM expense_movements
  WHERE expense_id = ? AND payment_method = 'wallet'
  ORDER BY id DESC LIMIT 1`, cashExpenseId);
check('حركة تعديل المصروف منسوبة للمعدّل لا المنشئ',
  !!editedMovement &&
  editedMovement.created_by === expenseManager.id,
  editedMovement);
call('expenses:update', {
  id: cashExpenseId,
  title: 'عنوان مصروف محفظة معدل 136',
  amount: 100, category: 'تشغيل',
  paymentMethod: 'wallet',
  attempt_key: attempt('expense-edit-title')
});
call('expenses:update', {
  id: cashExpenseId,
  title: 'عنوان مصروف محفظة معدل 136',
  amount: 80, category: 'تشغيل',
  paymentMethod: 'wallet',
  reason: 'تصحيح مبلغ',
  attempt_key: attempt('expense-edit-decrease')
});
check('تعديل عنوان أو نقص مصروف إلكتروني بلا رقم جديد',
  near(one(
    'SELECT amount FROM expenses WHERE id = ?',
    cashExpenseId
  ).amount, 80));
__exports.setUser(owner);

// تسوية المالك تختم أرقام الوسائل قبل تصفير العدّادات.
const settlement = call('reports:ownerSettlement', {});
const settlementAudit = one(`
  SELECT * FROM audit_log
  WHERE action = 'owner_settlement'
  ORDER BY id DESC LIMIT 1`);
check('تسوية مالك تختم فيزا ومحفظة وإنستا كعدّاد وردية',
  !!settlement && !!settlementAudit &&
  settlementAudit.details.includes('فيزا') &&
  settlementAudit.details.includes('محفظة') &&
  settlementAudit.details.includes('إنستا') &&
  settlementAudit.details.includes('لا قبض بنكي'),
  settlementAudit);

// روشتة جزئية: بيع المتاح، طلب الناقص بلا مقدم،
// ثم بيع جديد بسعر يوم الوصول وإغلاق الطلب.
const partialSupplier = addSupplier('مورد روشتة 136');
const availableMed = addMed('متاح روشتة 136', 167);
const missingMed = addMed('ناقص روشتة 136', 130);
purchase(partialSupplier, availableMed, {
  quantity: 10, cost: 130, price: 167,
  batch: 'PART-AV136'
});
const profitBeforePartial = call('reports:getProfit', 'all');
const drawerBeforePartial = drawer();
const partialFirst = sale(availableMed, 1, {
  payload: {
    discountType: 'percent', discountValue: 5,
    paidCash: 158.5
  }
});
check('روشتة جزئية أول بيع 167 خصم 8.50 صافي 158.50',
  near(partialFirst.total, 158.5) &&
  near(partialFirst.discount, 8.5),
  partialFirst);
const partialRequest = call('requests:add', {
  customerName: 'عميل روشتة 136',
  phone: '01013613613',
  medicineId: missingMed, quantity: 1,
  notes: 'باقي روشتة بلا مقدم',
  attempt_key: attempt('partial-request')
});
const partialRequestId = partialRequest.id ||
  partialRequest.requestId;
purchase(partialSupplier, missingMed, {
  quantity: 10, cost: 94.35, price: 141.5,
  batch: 'PART-MISS136'
});
const partialSecond = sale(missingMed, 1, {
  payload: {
    discountType: 'percent', discountValue: 5,
    paidCash: 134
  }
});
call('requests:setStatus', {
  id: partialRequestId, status: 'fulfilled',
  attempt_key: attempt('partial-fulfill')
});
const profitAfterPartial = call('reports:getProfit', 'all');
check('إكمال الروشتة بيع جديد 141.50 خصم 7.50 صافي 134',
  near(partialSecond.total, 134) &&
  near(partialSecond.discount, 7.5),
  partialSecond);
check('روشتة جزئية درج +292.50 وتكلفة 224.35 وربح 68.15',
  near(drawer() - drawerBeforePartial, 292.5) &&
  near(profitAfterPartial.total_cost -
    profitBeforePartial.total_cost, 224.35) &&
  near(profitAfterPartial.gross_profit -
    profitBeforePartial.gross_profit, 68.15),
  { profitBeforePartial, profitAfterPartial });
check('طلب الروشتة أغلق بعد البيع الثاني',
  one(
    'SELECT status FROM customer_requests WHERE id = ?',
    partialRequestId
  ).status === 'fulfilled');

// فكة: مستلم محفوظ، كسور قرش في التحصيل والمورد
// والمصروف، وفرق التقفيل ظاهر لا يُغسل.
const fakaSupplier = addSupplier('مورد فكة 136');
const fakaMed = addMed('دواء فكة 136', 74.5);
purchase(fakaSupplier, fakaMed, {
  quantity: 20, cost: 40, price: 74.5,
  batch: 'FAKA136'
});
const fakaSale = sale(fakaMed, 1, {
  payload: { paidCash: 74.5, receivedCash: 75 }
});
const fakaSaleRow = call('sales:getById', fakaSale.saleId);
check('مستلم 75 محفوظ على بيع 74.50 لإعادة الطباعة',
  near(fakaSaleRow.received_cash, 75) &&
  near(fakaSaleRow.total, 74.5),
  fakaSaleRow);
const fakaCustomer = call('customers:add', {
  name: 'عميل فكة 136',
  attempt_key: attempt('faka-customer')
}).id;
sale(fakaMed, 1, {
  payload: {
    customerId: fakaCustomer,
    paidCash: 0, paidDeferred: 74.5
  }
});
call('customers:recordPayment', {
  customerId: fakaCustomer, amount: 49.83,
  paymentMethod: 'cash', receivedCash: 50,
  attempt_key: attempt('faka-collection')
});
call('suppliers:pay', {
  supplierId: fakaSupplier, amount: 49.83,
  paymentMethod: 'cash', notes: 'سداد بكسور قرش',
  attempt_key: attempt('faka-supplier')
});
call('expenses:add', {
  title: 'مصروف فكة 136', amount: 24.83,
  category: 'تشغيل', paymentMethod: 'cash',
  attempt_key: attempt('faka-expense')
});
const summaryBeforeClose = call('reports:shiftSummary', {});
const counted = Math.round(
  (summaryBeforeClose.expected_drawer_total - 0.84) * 100
) / 100;
const closing = call('reports:closeShift', { counted });
check('فرق فكة -0.84 يبقى في تقفيل الوردية ظاهرًا',
  near(closing.variance, -0.84) &&
  near(closing.counted, counted),
  closing);
const openingAfterClose = call('opening:summary');
check('مطابقة الافتتاح تعرض آخر معدود وفرقه',
  openingAfterClose.last_counted_cents ===
    Math.round(counted * 100) &&
  openingAfterClose.last_variance_cents === -84 &&
  !!openingAfterClose.last_closing_at,
  openingAfterClose);

// سلة قفل الخمول تدخل حوار الإغلاق بعددها فقط.
rendererCartCount = 0;
rendererPurchaseCartCount = 0;
rendererStashedCartCount = 3;
rendererCartIdentity = '';
let prevented = false;
const closeHandler = eval(
  extractFunction(indexJs, 'handleWindowCloseRequest') +
  '\n;handleWindowCloseRequest'
);
closeHandler(
  { close() {} },
  { preventDefault: () => { prevented = true; } }
);
check('حوار الإغلاق يذكر سلة خمول محفوظة 3 أصناف',
  prevented && !!lastMessageBox &&
  lastMessageBox.detail.includes(
    'سلة محفوظة من قفل الخمول (3 صنف)'
  ),
  lastMessageBox);


// ---------- رجوع بوابات التصليحات المنطقية ----------

// كريم: بحث 5mg لا يجرّ 0.5/2.5 لحد الفاصلة.
const decimalMeds = [
  { id: 1, name: 'Drug 0.5mg', barcode: '' },
  { id: 2, name: 'Drug 2.5mg', barcode: '' },
  { id: 3, name: 'Drug 5mg', barcode: '' },
  { id: 4, name: 'Drug 5.5mg', barcode: '' }
];
const decimalIds = (q) => decimalMeds
  .filter((m) => ui.medicineMatchesQuery(m, q))
  .map((m) => m.id);
check('بحث 5mg لا يطابق 0.5/2.5/5.5',
  JSON.stringify(decimalIds('5mg')) === '[3]',
  decimalIds('5mg'));
check('بحث 0.5mg يطابق صاحبها فقط',
  JSON.stringify(decimalIds('0.5mg')) === '[1]',
  decimalIds('0.5mg'));
check('بحث 2 لا يطابق 2.5',
  JSON.stringify(decimalIds('2')) === '[]',
  decimalIds('2'));
check('بحث 5 لا يطابق 0.5/2.5/5.5',
  JSON.stringify(decimalIds('5')) === '[3]',
  decimalIds('5'));

// كريم: رقم محفظة الإعدادات يرفض النص العبثي.
expectThrow('محفظة إعدادات بنص عبثي ترفض', () =>
  call('settings:update', { wallet_number: 'abc!!' }),
  'رقم محفظة الصيدلية');
check('رفض محفظة الإعدادات لم يغير المحفوظ',
  call('settings:getAll').wallet_number ===
    '01013613613');
call('settings:update', {
  wallet_number: '٠١٠١٣٦١٣٦١٣',
  instapay_number: 'pharmacy136@instapay'
});
check('محفظة عربية تطبّع وإنستا اسم حساب يقبل',
  call('settings:getAll').wallet_number ===
    '01013613613' &&
  call('settings:getAll').instapay_number ===
    'pharmacy136@instapay');

// حازم: داخل ماكينة وخارج بنك سطران مستقلان شاشة وطباعة.
check('فيزا داخل ماكينة سطر مستقل',
  html.includes(
    "['فيزا داخل ماكينة الكارت"));
check('فيزا خارج بنك/بطاقة سطر مستقل',
  html.includes(
    "['فيزا خارج بنك/بطاقة"));
check('صافي الفيزا نتيجة السطرين لا عنوانهما',
  html.includes(
    'صافي الفيزا/الكارت (داخل ماكينة − خارج بنك/بطاقة'));

// حازم: وصفة القفل تسحب قبل التقفيل على الباقي.
const holidayGuide = guide.slice(
  guide.indexOf('الصيدلية تقفل أسبوعين'));
check('وصفة القفل: سحب الزائد قبل تقفيل الباقي',
  holidayGuide.indexOf('اسحب الكاش الزائد') >= 0 &&
  holidayGuide.indexOf('اسحب الكاش الزائد') <
    holidayGuide.indexOf('قفّل آخر وردية') &&
  holidayGuide.includes('عجز وهمي'));

// المحاسب: نص الربح بيوم التسجيل شاشة ومطبوعة.
check('ربح بلا بيوم حدوثها في الشاشة والمطبوعة',
  !html.includes('بيوم حدوثها') &&
  (html.match(/بيوم تسجيلها في البرنامج/g) || [])
    .length === 2);

// حازم: مرتجع محفظة+إنستا بمستلمين منفصلين.
const mixedMed = addMed('دواء مرتجع مختلط 136', 500);
purchase(walletSupplier, mixedMed, {
  quantity: 10, cost: 300, price: 500,
  batch: 'MIXED136'
});
const mixedSale = sale(mixedMed, 1, {
  payload: {
    paidCash: 0, paidWallet: 250, paidInstapay: 250
  }
});
const mixedItemId = saleItemOf(mixedSale.saleId).id;
const mixedReturnsBefore = one(
  'SELECT COUNT(*) AS c FROM sale_returns').c;
expectThrow('مرتجع محفظة+إنستا برقم واحد يرفض', () =>
  call('sales:return', {
    saleId: mixedSale.saleId,
    items: [{ saleItemId: mixedItemId, quantity: 1 }],
    reason: 'مرتجع مختلط',
    recipientNumber: '01013613613',
    attempt_key: attempt('return-mixed-single')
  }), 'معًا');
check('رفض الرقم الواحد بلا حركة جزئية',
  one('SELECT COUNT(*) AS c FROM sale_returns').c ===
    mixedReturnsBefore);
const mixedReturn = call('sales:return', {
  saleId: mixedSale.saleId,
  items: [{ saleItemId: mixedItemId, quantity: 1 }],
  reason: 'مرتجع مختلط',
  walletRecipientNumber: '01011113613',
  walletRecipientReference: 'W136',
  instapayRecipientNumber: '01122213613',
  instapayRecipientReference: 'I136',
  attempt_key: attempt('return-mixed-separate')
});
const mixedReturnRow = one(
  'SELECT * FROM sale_returns WHERE id = ?',
  mixedReturn.returnId || mixedReturn.id);
check('مرتجع مختلط يختم مستلم كل وسيلة ومرجعها',
  near(mixedReturn.walletRefund, 250) &&
  near(mixedReturn.instapayRefund, 250) &&
  mixedReturnRow.reason.includes(
    'مستلم المحفظة: 01011113613') &&
  mixedReturnRow.reason.includes('مرجع W136') &&
  mixedReturnRow.reason.includes(
    'مستلم إنستا باي: 01122213613') &&
  mixedReturnRow.reason.includes('مرجع I136'),
  mixedReturnRow);
check('واجهة المرتجع خانتا مستلم منفصلتان',
  html.includes('returnWalletRecipient') &&
  html.includes('returnInstapayRecipient') &&
  !html.includes('id="returnRecipient"'));

// المحاسب: عكس مصروف فيزا لا يصنع خارجًا سالبًا.
const cardSummary0 = call(
  'reports:shiftSummary', summaryPeriod);
const cardExpense = call('expenses:add', {
  title: 'مصروف فيزا للعكس 136', amount: 300,
  category: 'تشغيل', paymentMethod: 'card',
  attempt_key: attempt('expense-card-reversal')
});
const cardSummary1 = call(
  'reports:shiftSummary', summaryPeriod);
call('expenses:delete', {
  id: cardExpense.id || cardExpense.expenseId,
  reason: 'عكس مصروف فيزا اختبار'
});
const cardSummary2 = call(
  'reports:shiftSummary', summaryPeriod);
check('مصروف فيزا 300 خارج بنك لا داخل ماكينة',
  near(cardSummary1.card_out_total -
    cardSummary0.card_out_total, 300) &&
  near(cardSummary1.card_in_total -
    cardSummary0.card_in_total, 0),
  { cardSummary0, cardSummary1 });
check('عكس مصروف فيزا داخل 300 والخارج لا يسلب',
  near(cardSummary2.card_in_total -
    cardSummary1.card_in_total, 300) &&
  near(cardSummary2.card_out_total -
    cardSummary1.card_out_total, 0) &&
  near(cardSummary2.card_total -
    cardSummary0.card_total, 0),
  { cardSummary0, cardSummary2 });

// المحاسب: بصمة الشراء تشمل المستلم والمرجع.
const fingerprintPayload = {
  supplierId: walletSupplier,
  invoiceNumber: 'FP136',
  paidNow: 500,
  paymentMethod: 'wallet',
  recipientNumber: '01033313613',
  recipientReference: 'FP-REF-1',
  attempt_key: 'phase136-fingerprint-fixed',
  items: [{
    medicineId: walletMed, batchNumber: 'FP136',
    quantity: 5, bonusQuantity: 0, purchasePrice: 300,
    sellingPrice: 500, expiryDate: '2028-06-01'
  }]
};
const fingerprintFirst = call(
  'purchases:complete', fingerprintPayload);
const fingerprintRetry = call(
  'purchases:complete', { ...fingerprintPayload });
check('إعادة شراء بنفس المستلم ترجع النتيجة الأولى',
  fingerprintRetry.purchaseId ===
    fingerprintFirst.purchaseId,
  { fingerprintFirst, fingerprintRetry });
expectThrow('نفس مفتاح الشراء لمستلم آخر يرفض', () =>
  call('purchases:complete', {
    ...fingerprintPayload,
    recipientNumber: '01044413613'
  }), 'طلب مختلف');
expectThrow('نفس مفتاح الشراء لمرجع آخر يرفض', () =>
  call('purchases:complete', {
    ...fingerprintPayload,
    recipientReference: 'FP-REF-2'
  }), 'طلب مختلف');

// المحاسب: أساس المفتوح المحجور موحّد وبلا شبح صفري.
const ghostMed = addMed('دواء مفتوح شبحي 136', 150, {
  strips_per_box: 3, strip_price: 60
});
const ghostPurchase = purchase(
  fridgeSupplier, ghostMed, {
    quantity: 10, cost: 100, price: 150,
    batch: 'GHOST136'
  });
sale(ghostMed, 1, { unit: 'strip' });
db.prepare(`
  UPDATE opened_stock
  SET zero_cost_quantity = strips_remaining
  WHERE medicine_id = ?`).run(ghostMed);
const ghostBatch = batchOfPurchase(
  ghostPurchase.purchaseId);
const ghostRecall = call('batches:recall', {
  batchId: ghostBatch.id,
  reason: 'حجر مفتوح صفري القيمة'
});
check('حجر مفتوح صفري: القيمة مقفل 900 فقط بلا شبح',
  ghostRecall.valueCents === 90000, ghostRecall);
const ghostArchive = call(
  'medicines:archiveInfo', ghostMed);
check('أرشفة مفتوح صفري محجور قيمته صفر موحدة',
  ghostArchive.recalled_opened_strips === 2 &&
  near(ghostArchive.recalled_opened_value, 0) &&
  near(ghostArchive.recalled_value, 900),
  ghostArchive);
const ghostBatches = call('inventory:getBatches', {
  medicineId: ghostMed
});
check('قائمة تشغيلات محجورة بلا أساس مفتوح شبحي',
  ghostBatches.length === 1 &&
  ghostBatches[0].recalled_value_cents === 90000,
  ghostBatches);
const ghostOpening = call('opening:summary');
check('مطابقة افتتاح محجور تشمل 900 بلا شبح مفتوح',
  ghostOpening.recalled_stock_cents >= 90000,
  ghostOpening.recalled_stock_cents);
check('قائمة أدوية تسمي محجور برشامات مفتوحة',
  html.includes('recalled_opened_tablets_quantity') &&
  html.includes("' برشامة'"));

console.log(
  'phase136: ' + passed + '/' + (passed + failed)
);
process.exit(failed ? 1 : 0);
