'use strict';

// المرحلة 78 (2.19.9): عيوب الطباعة المؤكدة.
// رحلة متصلة بأرقام مستقلة: شراء 40 علبة ×20=800،
// بيع 10×30=300 بخصم 30 صافي 270، مرتجع علبة gross30
// مسترد 27 وخصم موزع 3، درج -800+270-27=-557،
// مخزون 40-10+1=31. وفحوص واجهة مستخرجة حرفيًا.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const REPO = path.resolve(__dirname, '..');
let checks = 0;
let failures = 0;
function check(name, condition, detail) {
  checks += 1;
  if (!condition) {
    failures += 1;
    console.log('FAIL: ' + name +
      (detail !== undefined ? ' :: ' + detail : ''));
  }
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual);
}

// --- استخراج دوال الواجهة حرفيًا من index.html ---
const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
function extractFunction(name) {
  const start = html.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('missing ' + name);
  let depth = 0;
  let seen = false;
  for (let i = start; i < html.length; i++) {
    if (html[i] === '{') { depth++; seen = true; }
    if (html[i] === '}') {
      depth--;
      if (seen && depth === 0) return html.slice(start, i + 1);
    }
  }
  throw new Error('unbalanced ' + name);
}
const uiSandbox = {
  console,
  appSettings: { pharmacy_name: 'صيدلية الاختبار' },
  SHIFT_CASHBOX_LABELS: {}
};
vm.createContext(uiSandbox);
[
  'formatLocalDateTime', 'decomposeStrips', 'decomposedLabel',
  'medicineUnitsPerStrip', 'unitsStockLabel',
  'normalizeWhatsAppNumber', 'roleName', 'shiftCashboxLabel',
  'formatShiftPeriodEnd', 'formatReportMoney', 'shiftSummaryEntries',
  'measureThermalHeightMicrons', 'a4PageStyleCss'
].forEach(name => {
  vm.runInContext(extractFunction(name), uiSandbox);
});

// 8: صافي سالب
check('decomposed -4/3',
  uiSandbox.decomposedLabel(-4, 3) === '-1 علبة + -1 شريط',
  uiSandbox.decomposedLabel(-4, 3));
check('decomposed 7/3 unchanged',
  uiSandbox.decomposedLabel(7, 3) === '2 علبة + 1 شريط');
check('units -35 tablets',
  uiSandbox.unitsStockLabel(
    { strips_per_box: 3, tablets_per_box: 30 }, -35
  ) === '-1 علبة + -5 برشامة',
  uiSandbox.unitsStockLabel(
    { strips_per_box: 3, tablets_per_box: 30 }, -35));
// 9: واتساب عربي
check('whatsapp arabic digits',
  uiSandbox.normalizeWhatsAppNumber('٠١٠١٢٣٤٥٦٧٨') ===
    '201012345678',
  uiSandbox.normalizeWhatsAppNumber('٠١٠١٢٣٤٥٦٧٨'));
// 6: نهاية فترة كما اختيرت (12:00 القاهرة = 10:00Z،
// مخزونة شاملة 10:01Z)
check('shift period end no +minute',
  uiSandbox.formatShiftPeriodEnd('2026-12-23T10:01:00.000Z') ===
    '2026-12-23 12:00',
  uiSandbox.formatShiftPeriodEnd('2026-12-23T10:01:00.000Z'));
// 2: درج واحد يعكس فترة الملخص المعروضة
function shiftSummary(closing) {
  return {
    display_name: 'أ', username: 'a', role: 'owner',
    sales_count: 1, sales_total: 270, card_total: 0,
    wallet_total: 0, instapay_total: 0, returns_count: 0,
    returns_cash_total: 0, customer_payments_count: 0,
    customer_payments_total: 0, supplier_payments_count: 0,
    supplier_payments_total: 0, supplier_out_total: 0,
    discounts_total: 0, returns_total: 0, manual_count: 0,
    manual_in_total: 0, manual_out_total: 0,
    manual_net_total: 0, cashbox: [], total_in: 1250,
    total_out: 0, expected_drawer_net: 1250,
    opening_counted: 0, expected_drawer_total: 1250,
    day_cash_total: 0, day_card_total: 0, day_wallet_total: 0,
    day_instapay_total: 0, audit_count: 0,
    from: '2026-12-23T06:00:00.000Z',
    to: '2026-12-23T12:01:00.000Z',
    closing, unattributed_count: 0
  };
}
// تقفيل سابق داخل فترة أوسع (انتهى 10:01 والملخص حتى
// 12:01): الدرج درج الفترة 1250 لا درج التقفيل 1000،
// والمعدود/الفرق موسومان تقفيلًا سابقًا لا درج الفترة.
const widerEntries = Object.fromEntries(
  uiSandbox.shiftSummaryEntries(shiftSummary({
    from: '2026-12-23T06:00:00.000Z',
    to: '2026-12-23T10:01:00.000Z',
    created_at: '2026-12-23T10:05:00.000Z',
    expected: 1000, counted: 990, variance: -10
  })));
check('drawer is displayed period not earlier closing',
  widerEntries['الدرج'] === '1,250.00 جنيه' &&
    widerEntries['صافي كاش الفترة'] === '1,250.00 جنيه',
  JSON.stringify(widerEntries));
check('earlier closing labelled not period drawer',
  widerEntries['تقفيل سابق داخل الفترة — ' +
    'المبلغ المعدود فعليًا (ليس درج فترة الملخص)'] ===
    '990.00 جنيه' &&
    widerEntries['تقفيل سابق داخل الفترة — ' +
      'فرق التقفيل (معدود − درج فترته هو)'] ===
      '-10.00 جنيه' &&
    !('المبلغ المعدود فعليًا' in widerEntries) &&
    !('فرق التقفيل (معدود − الدرج)' in widerEntries),
  JSON.stringify(widerEntries));
// مثال كريم حرفيًا: تقفيل 748.75 ثم بيع 40 بعده وتوسيع
// الفترة: صافي الورقة 788.75 والدرج 788.75 لا 748.75.
const karimSummary = shiftSummary({
  from: '2026-12-23T06:00:00.000Z',
  to: '2026-12-23T10:01:00.000Z',
  created_at: '2026-12-23T10:05:00.000Z',
  expected: 748.75, counted: 748.75, variance: 0
});
karimSummary.expected_drawer_net = 788.75;
karimSummary.expected_drawer_total = 788.75;
karimSummary.total_in = 788.75;
const karimEntries = Object.fromEntries(
  uiSandbox.shiftSummaryEntries(karimSummary));
check('karim 748.75 closing + 40 sale = drawer 788.75',
  karimEntries['الدرج'] === '788.75 جنيه' &&
    karimEntries['صافي كاش الفترة'] === '788.75 جنيه',
  JSON.stringify(karimEntries));
// تقفيل يطابق فترة الملخص: المعدود والفرق بلا وسم سابق.
const matchingEntries = Object.fromEntries(
  uiSandbox.shiftSummaryEntries(shiftSummary({
    from: '2026-12-23T06:00:00.000Z',
    to: '2026-12-23T12:01:00.000Z',
    created_at: '2026-12-23T12:05:00.000Z',
    expected: 1250, counted: 1240, variance: -10
  })));
check('matching closing counted/variance plain labels',
  matchingEntries['الدرج'] === '1,250.00 جنيه' &&
    matchingEntries['المبلغ المعدود فعليًا'] ===
      '1,240.00 جنيه' &&
    matchingEntries['فرق التقفيل (معدود − الدرج)'] ===
      '-10.00 جنيه',
  JSON.stringify(matchingEntries));
const noClosing = uiSandbox.shiftSummaryEntries(shiftSummary(null))
  .filter(([label]) => label === 'الدرج');
check('drawer single line no closing',
  noClosing.length === 1 && noClosing[0][1] === '1,250.00 جنيه',
  JSON.stringify(noClosing));
// 1/10: قياس بلا أزرار + ذيل صغير
const btn = { style: { display: '' } };
const fakeSection = {
  scrollHeight: 960, offsetHeight: 960,
  querySelectorAll: () => [btn]
};
eq('measure hides no-print, 5mm tail',
  uiSandbox.measureThermalHeightMicrons(fakeSection), 259000);
check('measure restores buttons', btn.style.display === '');
// 10: A4 هوية وترقيم
check('a4 identity and page numbers',
  uiSandbox.a4PageStyleCss().includes('صيدلية الاختبار') &&
    uiSandbox.a4PageStyleCss().includes('counter(page)') &&
    uiSandbox.a4PageStyleCss().includes('counter(pages)'));

// --- رحلة التقارير: معاينة ثم زر الطباعة (إعادة البناء)
// لكل تقرير، والعنوان والجسم لا يتغيران ولا يُبنى غيره ---
function extractAsyncFunction(name) {
  const start = html.indexOf('async function ' + name + '(');
  if (start < 0) throw new Error('missing async ' + name);
  let depth = 0;
  let seen = false;
  for (let i = start; i < html.length; i++) {
    if (html[i] === '{') { depth++; seen = true; }
    if (html[i] === '}') {
      depth--;
      if (seen && depth === 0) return html.slice(start, i + 1);
    }
  }
  throw new Error('unbalanced async ' + name);
}
class FakeEl {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this._text = '';
    this._html = '';
    this.style = {};
    this.value = '';
    this.options = [{ text: 'اليوم' }];
    this.selectedIndex = 0;
    this.colSpan = 1;
  }
  get textContent() {
    return this._text +
      this.children.map(child => child.textContent).join('|');
  }
  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }
  get innerHTML() {
    return this._html + this.children.map(child =>
      '<' + child.tagName + '>' + child.textContent +
      '</' + child.tagName + '>').join('');
  }
  set innerHTML(value) {
    this._html = String(value);
    this.children = [];
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  replaceChildren() {
    this.children = [];
    this._text = '';
    this._html = '';
  }
  querySelectorAll(selector) {
    return this.children.filter(
      child => child.tagName === selector);
  }
}
const reportEls = {};
[
  'reportPrint', 'printReportTitle', 'printReportPeriod',
  'printReportBody', 'reportFrom', 'reportTo', 'reportPeriod',
  'movementMedicine', 'movementPeriod', 'movementRows',
  'movementFrom', 'movementTo',
  'topMedicinesPeriod', 'topMedicinesSort', 'topMedicinesFrom',
  'topMedicinesTo', 'topMedicinesRows', 'labelsPrint',
  'labelsMessage', 'labelsPrintMessage'
].forEach(id => { reportEls[id] = new FakeEl('div'); });
[
  'reportInvoices', 'reportSales', 'reportDiscount',
  'reportCard', 'reportWallet', 'reportInstapay', 'reportCost',
  'reportReturns', 'reportReturnCost', 'reportUncostedSales',
  'reportProfit', 'reportExpenses', 'reportInventoryAdjustment',
  'reportManualIn', 'reportManualOut', 'reportManualNet',
  'reportNetProfit', 'reportNetProfitAfterManual'
].forEach((id, index) => {
  reportEls[id] = new FakeEl('span');
  reportEls[id].textContent = 'قيمة-أرباح-' + (index + 1);
});
reportEls.reportPeriod.options = [{ text: 'الشهر الحالي' }];
reportEls.movementMedicine.value = '5';
reportEls.movementMedicine.options = [{ text: 'دواء الحركة' }];
reportEls.movementPeriod.options = [{ text: 'اليوم' }];
reportEls.movementRows.innerHTML =
  '<tr><td>حركة بيع دواء الحركة 40</td></tr>';
reportEls.topMedicinesPeriod.options = [{ text: 'الشهر الحالي' }];
reportEls.topMedicinesSort.options = [{ text: 'الأكثر مبيعًا' }];
const topRow = new FakeEl('tr');
['دواء الأكثر مبيعًا', 'TOP-1', '99'].forEach(text => {
  const cell = new FakeEl('td');
  cell.textContent = text;
  topRow.appendChild(cell);
});
reportEls.topMedicinesRows.appendChild(topRow);
const reportLoaders = { profit: 0, movement: 0, top: 0 };
const reportAlerts = [];
const reportSandbox = {
  console,
  document: {
    getElementById: id => reportEls[id] || null,
    createElement: tag => new FakeEl(tag)
  },
  alert: message => reportAlerts.push(String(message)),
  friendlyErrorMessage: error => error.message,
  fillPrintHeader: () => {},
  showPrintSection: id => {
    reportEls[id].style.display = 'block';
  },
  PRINT_SECTION_IDS: [
    'invoicePrint', 'purchasePrint', 'returnPrint',
    'shiftPrint', 'labelsPrint', 'reportPrint',
    'customerStatementPrint'
  ],
  printContext: null,
  loadProfitReport: async () => {
    reportLoaders.profit += 1;
    return true;
  },
  loadMedicineMovement: async () => {
    reportLoaders.movement += 1;
    return true;
  },
  loadTopMedicines: async () => {
    reportLoaders.top += 1;
    return true;
  },
  loadLabelsPanel: async () => true,
  printSelectedLabels: () => true
};
vm.createContext(reportSandbox);
[
  'printProfitReport', 'printMovementCard', 'printTopMedicines',
  'refreshPrintPreview'
].forEach(name => {
  vm.runInContext(extractAsyncFunction(name), reportSandbox);
});
reportSandbox.formatLocalDateTime = (v) => String(v);
['reportPeriodDatesText', 'fillReportPrintMeta'].forEach(name => {
  vm.runInContext(extractFunction(name), reportSandbox);
});
['setPrintContext', 'visiblePrintSectionId',
  'showLabelsPrintMessage'].forEach(name => {
  vm.runInContext(extractFunction(name), reportSandbox);
});
async function reportJourney() {
  const journeys = [
    ['profit', 'printProfitReport', 'تقرير الأرباح'],
    ['movement', 'printMovementCard', 'كارت حركة صنف'],
    ['top', 'printTopMedicines', 'تقرير الأكثر مبيعًا'],
    ['profit', 'printProfitReport', 'تقرير الأرباح']
  ];
  for (const [kind, openName, titlePart] of journeys) {
    const opened = await reportSandbox[openName]();
    check('report preview opens ' + kind, opened === true);
    const titleBefore = reportEls.printReportTitle.textContent;
    const periodBefore = reportEls.printReportPeriod.textContent;
    const bodyBefore = reportEls.printReportBody.innerHTML;
    check('report preview title ' + kind,
      titleBefore.includes(titlePart), titleBefore);
    const loadersBefore = { ...reportLoaders };
    // زر الطباعة داخل المعاينة يعيد البناء قبل الورق.
    const refreshed =
      await reportSandbox.refreshPrintPreview('reportPrint');
    check('report print rebuild same ' + kind,
      refreshed === true &&
        reportEls.printReportTitle.textContent === titleBefore &&
        reportEls.printReportPeriod.textContent === periodBefore &&
        reportEls.printReportBody.innerHTML === bodyBefore,
      reportEls.printReportTitle.textContent + ' :: ' +
        reportEls.printReportBody.innerHTML);
    check('report print rebuilds only ' + kind,
      reportLoaders[kind] === loadersBefore[kind] + 1 &&
        Object.keys(reportLoaders).every(other =>
          other === kind ||
          reportLoaders[other] === loadersBefore[other]),
      JSON.stringify(reportLoaders));
  }
  // ب: فشل إعادة بناء الملصقات يظهر داخل المعاينة نفسها.
  reportEls.reportPrint.style.display = 'none';
  reportEls.labelsPrint.style.display = 'block';
  reportSandbox.loadLabelsPanel = async () => {
    reportEls.labelsMessage.textContent =
      'تعذر تحميل الأدوية للملصقات: عطل تجريبي';
    return false;
  };
  let ok = await reportSandbox.refreshPrintPreview('labelsPrint');
  check('labels load failure shown inside preview',
    ok === false &&
      reportEls.labelsPrintMessage.textContent
        .includes('عطل تجريبي') &&
      reportEls.labelsPrintMessage.style.display === 'block',
    reportEls.labelsPrintMessage.textContent);
  reportSandbox.loadLabelsPanel = async () => true;
  reportSandbox.printSelectedLabels = () => {
    reportEls.labelsMessage.textContent =
      'لا يمكن طباعة ملصق بسعر صفر: دواء س';
    return false;
  };
  ok = await reportSandbox.refreshPrintPreview('labelsPrint');
  check('labels rebuild failure shown inside preview',
    ok === false &&
      reportEls.labelsPrintMessage.textContent
        .includes('بسعر صفر: دواء س'),
    reportEls.labelsPrintMessage.textContent);
  reportSandbox.loadLabelsPanel = async () => {
    throw new Error('انقطع الاتصال');
  };
  const alertsBefore = reportAlerts.length;
  ok = await reportSandbox.refreshPrintPreview('labelsPrint');
  check('labels exception shown inside preview not alert',
    ok === false &&
      reportEls.labelsPrintMessage.textContent
        .includes('انقطع الاتصال') &&
      reportAlerts.length === alertsBefore,
    reportEls.labelsPrintMessage.textContent);
  reportSandbox.loadLabelsPanel = async () => true;
  reportSandbox.printSelectedLabels = () => true;
  ok = await reportSandbox.refreshPrintPreview('labelsPrint');
  check('labels success clears inside-preview error',
    ok === true &&
      reportEls.labelsPrintMessage.textContent === '' &&
      reportEls.labelsPrintMessage.style.display === 'none');
}
const reportJourneyPromise = reportJourney();

// --- خادم حقيقي ---
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase78-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(
  path.join(realUserData, 'training-mode.flag'), '1'
);
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (name, value) => { paths[name] = value; },
    getPath: (name) => paths[name] || tempDir,
    getVersion: () => '2.19.9-test',
    whenReady: () => ({
      then: (cb) => { whenReadyCallback = cb; }
    }),
    on: () => {}, quit: () => {}, exit: () => {},
    relaunch: () => {}
  },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {}
  },
  BrowserWindow: function () {
    this.on = () => {};
    this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false;
    this.restore = () => {};
    this.focus = () => {};
    this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: {
    buildFromTemplate: (template) => template,
    setApplicationMenu: () => {}
  }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
require(path.join(REPO, 'index.js'));
whenReadyCallback();

const Database = require('better-sqlite3');
const db = new Database(path.join(
  appData, 'pharmacysystem-training', 'pharmacy.db'
));
db.pragma('journal_mode = WAL');

async function call(channel, ...args) {
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return {
      success: false,
      message: String(error && error.message ? error.message : error)
    };
  }
}
function one(sql, ...params) {
  return db.prepare(sql).get(...params);
}
function cashboxNet() {
  return one(
    "SELECT COALESCE(SUM(CASE WHEN direction='in' " +
    'THEN amount ELSE -amount END), 0) AS net ' +
    'FROM cashbox_transactions'
  ).net;
}

async function main() {
  await reportJourneyPromise;
  db.exec(
    'DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;'
  );
  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false,
    JSON.stringify(login));

  // 9 خادم: حفظ وقراءة أرقام عربية
  const saved = await call('settings:update', {
    whatsapp_number: '٠١٠١٢٣٤٥٦٧٨'
  });
  check('whatsapp saved normalized',
    saved.whatsapp_number === '01012345678',
    JSON.stringify(saved.whatsapp_number));
  db.prepare(
    "UPDATE settings SET value='٠١١١٢٣٤٥٦٧٨' " +
    "WHERE key='whatsapp_number'"
  ).run();
  const read = await call('settings:getAll');
  check('whatsapp read normalized',
    read.whatsapp_number === '01112345678',
    JSON.stringify(read.whatsapp_number));

  const supplier = await call('suppliers:add', {
    name: 'مورد الطباعة 78', phone: '010078',
    attempt_key: 'p78-supplier'
  });
  const med = await call('medicines:add', {
    name: 'دواء طباعة طويل الاسم للاختبار 78',
    barcode: 'P78-001', selling_price: 30, min_stock: 0,
    strips_per_box: 3, attempt_key: 'p78-med'
  });
  check('medicine add', Number.isInteger(med.id),
    JSON.stringify(med));

  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med.id, quantity: 40, batchNumber: 'LOT-78',
      expiryDate: '2028-06-01', purchasePrice: 20,
      sellingPrice: 30
    }],
    notes: '', invoiceNumber: 'P78-INV', paidNow: 800,
    paymentMethod: 'cash', attempt_key: 'p78-purchase'
  });
  check('purchase 800', purchase.success === true,
    JSON.stringify(purchase));
  eq('drawer -800', cashboxNet(), -800);

  const customer = await call('customers:add', {
    name: 'عميل الطباعة 78', phone: '01000000078',
    attempt_key: 'p78-customer'
  });
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }],
    customerId: customer.id, discount: 30,
    discountType: 'amount', discountValue: 30,
    paidCash: 270, attempt_key: 'p78-sale'
  });
  check('sale net 270', Number.isInteger(sale.saleId) &&
    Math.abs(sale.total - 270) < 1e-9, JSON.stringify(sale));
  eq('drawer -530 after sale', cashboxNet(), -530);

  const saleDetails = await call('sales:getReturnDetails', sale.saleId);
  const saleItemId = saleDetails.items[0].id;
  const ret = await call('sales:return', {
    saleId: sale.saleId,
    items: [{ saleItemId, quantity: 1 }],
    reason: 'اختبار طباعة', excessRefundMethod: 'cash',
    attempt_key: 'p78-return'
  });
  check('return refund 27',
    Math.abs(ret.totalRefund - 27) < 1e-9, JSON.stringify(ret));
  check('return meta for receipt',
    ret.customerName === 'عميل الطباعة 78' &&
      Boolean(ret.cashierName) && Boolean(ret.returnDate),
    JSON.stringify(ret));
  eq('drawer -557 after return', cashboxNet(), -557);
  eq('stock 31', one(
    'SELECT COALESCE(SUM(quantity),0) q FROM batches ' +
    'WHERE medicine_id=?', med.id).q, 31);

  // 5: إعادة طباعة مرتجع من المحفوظ
  const printData = await call(
    'sales:getReturnPrint', ret.returnId);
  check('return print stored data',
    printData.totalRefund === 27 &&
      printData.customerName === 'عميل الطباعة 78' &&
      printData.items.length === 1 &&
      printData.items[0].unit_price === 30 &&
      printData.items[0].line_total === 27 &&
      printData.saleDiscount === 30,
    JSON.stringify(printData));
  const gross = printData.items[0].quantity *
    printData.items[0].unit_price;
  eq('discount amount gross-refund', gross - printData.totalRefund, 3);
  const detailsAfter = await call(
    'sales:getReturnDetails', sale.saleId);
  check('previous returns listed for reprint',
    detailsAfter.previousReturns.length === 1 &&
      detailsAfter.previousReturns[0].id === ret.returnId,
    JSON.stringify(detailsAfter.previousReturns));

  // 4: تدقيق طلب إعادة الطباعة مرة لكل طلب
  const auditCount = (action) => one(
    'SELECT COUNT(*) c FROM audit_log WHERE action=?', action).c;
  const beforeReturn = auditCount('sale_return_reprint');
  await call('print:logReprint',
    { kind: 'sale_return', id: ret.returnId });
  await call('print:logReprint',
    { kind: 'sale_return', id: ret.returnId });
  eq('return reprint audited per act',
    auditCount('sale_return_reprint') - beforeReturn, 2);
  const beforePurchase = auditCount('purchase_reprint');
  await call('print:logReprint',
    { kind: 'purchase', id: purchase.purchaseId });
  eq('purchase reprint audited',
    auditCount('purchase_reprint') - beforePurchase, 1);
  await call('print:logReprint',
    { kind: 'sale', id: sale.saleId });
  const reprintDetails = one(
    'SELECT details FROM audit_log ' +
    "WHERE action='sale_reprint' ORDER BY id DESC LIMIT 1"
  ).details;
  check('reprint audit says request not confirmed act',
    reprintDetails ===
      'طلب إعادة طباعة فاتورة بيع رقم ' + sale.saleId,
    reprintDetails);
  const returnReprintDetails = one(
    'SELECT details FROM audit_log ' +
    "WHERE action='sale_return_reprint' " +
    'ORDER BY id DESC LIMIT 1'
  ).details;
  check('return reprint audit says request',
    returnReprintDetails ===
      'طلب إعادة طباعة إيصال مرتجع بيع رقم ' + ret.returnId,
    returnReprintDetails);
  const badReprint = await call('print:logReprint',
    { kind: 'sale', id: 999999 });
  check('reprint missing doc rejected',
    badReprint.success === false, JSON.stringify(badReprint));

  // 1/10: طباعة مباشرة طويلة بلا حصر صامت + متزامن مشغول
  let captured = null;
  const fakeEvent = {
    sender: {
      print: (options, callback) => {
        captured = options;
        setTimeout(() => callback(true, ''), 30);
      }
    }
  };
  const first = handlers['print:direct'](fakeEvent, {
    deviceName: 'Thermal', heightMicrons: 3000000
  });
  const second = await handlers['print:direct'](fakeEvent, {
    deviceName: 'Thermal', heightMicrons: 100000
  });
  check('concurrent direct busy not fake success',
    second && second.busy === true, JSON.stringify(second));
  const firstResult = await first;
  check('direct 3m accepted',
    firstResult && firstResult.success === true,
    JSON.stringify(firstResult));
  eq('direct height not clamped to 2m',
    captured.pageSize.height, 3000000);
  let tooLong = null;
  try {
    await handlers['print:direct'](fakeEvent, {
      deviceName: 'Thermal', heightMicrons: 11000000
    });
  } catch (error) {
    tooLong = error.message;
  }
  check('direct >10m explicit refusal',
    Boolean(tooLong) && tooLong.includes('10 أمتار'), tooLong);

  console.log(
    'phase78-node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.log('FAIL: main :: ' + (error && error.stack || error));
  process.exit(1);
});
