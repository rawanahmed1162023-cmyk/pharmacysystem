'use strict';

// المرحلة 102: دفعتا الآجل والتسعير — هوية تحصيل، حجب
// صلاحية العملاء، تكرار مطبّع، سطرا وردية، إعادة تسعير
// الشراء بصلاحية، تحت التكلفة كاملًا، تدقيق إعدادات.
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
function rejected(name, result, needle) {
  check(name, result && result.success === false &&
    (!needle || String(result.message).includes(needle)),
    JSON.stringify(result));
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase102-'));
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
    getVersion: () => '2.19.28-test',
    whenReady: () => ({
      then: (cb) => { whenReadyCallback = cb; }
    }),
    on: () => {},
    quit: () => {},
    exit: () => {},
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
function stock(medicineId) {
  return one(
    'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
    'WHERE medicine_id=?', medicineId
  ).q;
}

const SHIFT = [
  'medicines:view', 'sales:create', 'sales:view',
  'sales:return', 'suppliers:view', 'purchases:create',
  'purchases:view', 'expenses:view', 'customers:view',
  'requests:view', 'treasury:manual'
];

async function makeUser(username, keep, add) {
  const created = await call('users:create', {
    username, displayName: username,
    password: 'pass1234', role: 'morning'
  });
  check('create ' + username, created.success === true,
    JSON.stringify(created));
  const set = await call('users:setPermissions', {
    id: created.id,
    add: add || [],
    remove: SHIFT.filter(p => !keep.includes(p))
  });
  check('perms ' + username, set.success === true,
    JSON.stringify(set));
  return created.id;
}
async function loginAs(username, password) {
  await call('auth:logout');
  const login = await call('auth:login', { username, password });
  check('login ' + username, login.success !== false,
    JSON.stringify(login));
  return login;
}

async function main() {
  db.exec(
    'DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;'
  );
  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false,
    JSON.stringify(login));
  const ownerId = one(
    "SELECT id FROM users WHERE username='demo'").id;

  const supplier = await call('suppliers:add', {
    name: 'مورد المرحلة 102', phone: '0100102',
    attempt_key: 'p102-supplier'
  });
  const med = await call('medicines:add', {
    name: 'دواء المرحلة 102', barcode: 'P102-001',
    selling_price: 500, min_stock: 0,
    attempt_key: 'p102-med'
  });
  const med2 = await call('medicines:add', {
    name: 'دواء ثان 102', barcode: 'P102-002',
    selling_price: 100, min_stock: 0,
    strips_per_box: 2,
    attempt_key: 'p102-med2'
  });
  check('medicines add',
    Number.isInteger(med.id) && Number.isInteger(med2.id),
    JSON.stringify([med, med2]));
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [
      { medicineId: med.id, quantity: 20, batchNumber: 'L102',
        expiryDate: '2028-06-01', purchasePrice: 300,
        sellingPrice: 500 },
      { medicineId: med2.id, quantity: 10, batchNumber: 'L102B',
        expiryDate: '2028-06-01', purchasePrice: 90,
        sellingPrice: 100 }
    ],
    notes: '', invoiceNumber: 'P102-1',
    paidNow: 6900, paymentMethod: 'cash',
    attempt_key: 'p102-purchase'
  });
  check('purchase succeeds', purchase.success === true,
    JSON.stringify(purchase));
  db.exec('DELETE FROM cashbox_transactions');

  // ===== آجل: بيع جزئي، سطر نجاح بالاسم والمتبقي =====
  const cust = await call('customers:add', {
    name: 'أحمد سمير 102', phone: '+201001234567'
  });
  check('customer add', Number.isInteger(cust.id),
    JSON.stringify(cust));
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 2, unit: 'box' }],
    paidCash: 200, paidCard: 300, paidDeferred: 500,
    customerId: cust.id, attempt_key: 'p102-sale-1'
  });
  check('deferred sale', !!sale.saleId, JSON.stringify(sale));
  check('sale result names customer',
    sale.customerName === 'أحمد سمير 102', JSON.stringify(sale));
  eq('sale result remaining 500', sale.customerBalanceAfter, 500);
  eq('drawer +200 only', cashboxNet(), 200);

  // ===== تحصيل: نتيجة بالاسم والمبلغ والمتبقي =====
  const payment = await call('customers:recordPayment', {
    customerId: cust.id, amount: 200, paymentMethod: 'wallet',
    notes: 'دفعة أولى', attempt_key: 'p102-pay-1'
  });
  check('payment succeeds', payment.success === true,
    JSON.stringify(payment));
  check('payment result identity',
    payment.customerName === 'أحمد سمير 102' &&
    payment.customerId === cust.id);
  eq('payment amount', payment.amount, 200);
  eq('payment balanceBefore 500', payment.balanceBefore, 500);
  eq('payment balanceAfter 300', payment.balanceAfter, 300);
  check('payment createdAt present', !!payment.createdAt);
  eq('drawer untouched by wallet', cashboxNet(), 200);

  // أول طبعة إيصال التحصيل تُدقَّق «طباعة» لا «إعادة»،
  // والطلب التالي «إعادة طباعة» (دفعة الطباعة أ-د).
  const firstPrint = await call('print:logReprint', {
    kind: 'customer_payment', id: payment.id
  });
  check('payment receipt first print logged as print',
    firstPrint.success === true &&
    firstPrint.firstPrint === true,
    JSON.stringify(firstPrint));
  check('first print audit row', !!one(
    "SELECT id FROM audit_log WHERE action=" +
    "'customer_payment_print' AND entity_id=?", payment.id));
  const reprint = await call('print:logReprint', {
    kind: 'customer_payment', id: payment.id
  });
  check('payment receipt reprint logged',
    reprint.success === true &&
    reprint.firstPrint === false, JSON.stringify(reprint));
  check('reprint audit row', !!one(
    "SELECT id FROM audit_log WHERE action=" +
    "'customer_payment_reprint' AND entity_id=?", payment.id));

  // ===== حارس التكرار: همزة/ة/ي + اسم بلا هاتف =====
  const ibrahim = await call('customers:add', {
    name: 'إبراهيم خليل 102'
  });
  check('ibrahim add', Number.isInteger(ibrahim.id),
    JSON.stringify(ibrahim));
  rejected('hamza variant no-phone duplicate',
    await call('customers:add', { name: 'ابراهيم خليل 102' }),
    'إبراهيم خليل 102');
  const fatma = await call('customers:add', {
    name: 'فاطمة علي 102'
  });
  check('fatma add', Number.isInteger(fatma.id),
    JSON.stringify(fatma));
  rejected('teh marbuta variant duplicate',
    await call('customers:add', {
      name: 'فاطمه علي 102'
    }), 'فاطمة علي 102');
  const mona = await call('customers:add', { name: 'منى حسن 102' });
  rejected('alef maksura variant duplicate',
    await call('customers:add', { name: 'مني حسن 102' }),
    'منى حسن 102');
  const namesake1 = await call('customers:add', {
    name: 'محمد أحمد 102', phone: '01001110001'
  });
  const namesakeWarning = await call('customers:add', {
    name: 'محمد احمد 102', phone: '01001110002'
  });
  rejected('same name different phone warns first',
    namesakeWarning, 'DUPLICATE_CUSTOMER_CONFIRM');
  const namesake2 = await call('customers:add', {
    name: 'محمد احمد 102', phone: '01001110002',
    confirmDuplicateCustomer: true
  });
  check('same name different phones pass after confirmation',
    Number.isInteger(namesake1.id) &&
    Number.isInteger(namesake2.id),
    JSON.stringify([namesake1, namesake2]));
  rejected('same phone other format duplicate',
    await call('customers:add', {
      name: 'شخص آخر 102', phone: '01001234567'
    }), 'أحمد سمير 102');

  // ===== تدقيق تعديل عميل قديم ← جديد =====
  const upd = await call('customers:update', {
    id: cust.id, name: 'أحمد سمير المعدل 102',
    phone: '01007776655', notes: ''
  });
  check('customer update', upd.success === true,
    JSON.stringify(upd));
  const updAudit = one(
    "SELECT details FROM audit_log WHERE action=" +
    "'customer_update' AND entity_id=? ORDER BY id DESC",
    cust.id);
  check('update audit old->new name and phone',
    updAudit.details.includes('أحمد سمير 102') &&
    updAudit.details.includes('أحمد سمير المعدل 102') &&
    updAudit.details.includes('+201001234567') &&
    updAudit.details.includes('01007776655') &&
    updAudit.details.includes('←'), updAudit.details);
  await call('customers:update', {
    id: cust.id, name: 'أحمد سمير 102',
    phone: '+201001234567', notes: ''
  });

  // ===== مرتجع آجل + سطرا الوردية =====
  const saleItem = one(
    'SELECT id FROM sale_items WHERE sale_id=?', sale.saleId);
  const ret = await call('sales:return', {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItem.id, quantity: 1 }],
    reason: 'مرتجع 102', requestKey: 'p102-return-1'
  });
  check('return succeeds', ret.success !== false,
    JSON.stringify(ret));
  // مرتجع 500 من فاتورة 1000 آجلها 500: نصيب الآجل 250
  // يخفض الدين القائم 300 إلى 50.
  eq('deferred credit 250', ret.deferredRefund, 250);

  const summary = await call('reports:shiftSummary', {
    userId: ownerId,
    from: new Date(Date.now() - 3600000).toISOString(),
    to: new Date(Date.now() + 3600000).toISOString()
  });
  check('shift summary ok', summary && summary.sales_count >= 1,
    JSON.stringify(summary).slice(0, 200));
  eq('shift deferred_new_total 500',
    summary.deferred_new_total, 500);
  eq('shift return_deferred_credit_total 250',
    summary.return_deferred_credit_total, 250);

  // ===== صلاحية العملاء: بيع فقط يرى أسماء بلا هاتف/رصيد =====
  await makeUser('salesonly102',
    ['sales:create', 'medicines:view']);
  await loginAs('salesonly102', 'pass1234');
  const redacted = await call('customers:getAll');
  check('sales-only getAll returns list',
    Array.isArray(redacted) && redacted.length > 0);
  const redactedCust = redacted.find(c => c.id === cust.id);
  check('sales-only sees name for counter deferred',
    !!redactedCust && redactedCust.name === 'أحمد سمير 102');
  check('sales-only phone hidden',
    redactedCust.phone === null &&
    redactedCust.notes === null);
  check('sales-only balance hidden',
    redactedCust.balance === null &&
    redactedCust.total_deferred === null &&
    redactedCust.aging_current === null &&
    redactedCust.details_hidden === true);
  check('no phone leaks anywhere',
    !JSON.stringify(redacted).includes('1001234567'));
  // آجل الكاونتر يفضل شغالًا، والمتبقي الكلي لا يصل
  const sale2 = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    paidCash: 400, paidDeferred: 100,
    customerId: cust.id, attempt_key: 'p102-sale-2'
  });
  check('sales-only deferred sale works', !!sale2.saleId,
    JSON.stringify(sale2));
  check('sales-only sale result hides remaining',
    sale2.customerBalanceAfter === null &&
    sale2.customerName === 'أحمد سمير 102');
  rejected('sales-only cannot collect',
    await call('customers:recordPayment', {
      customerId: cust.id, amount: 10,
      attempt_key: 'p102-pay-denied'
    }), 'غير مسموحة');
  rejected('sales-only cannot statement',
    await call('customers:getStatement',
      { customerId: cust.id }), 'صلاحية');
  rejected('sales-only cannot reprint receipt',
    await call('print:logReprint',
      { kind: 'customer_payment', id: payment.id }), 'صلاحية');

  // ===== تسعير: شراء بلا medicines:add يستلم بالسعر القديم =====
  await loginAs('demo', 'demo1234');
  await makeUser('buyer102',
    ['purchases:create', 'medicines:view', 'suppliers:view']);
  await loginAs('buyer102', 'pass1234');
  const stockBefore = stock(med.id);
  const buyKept = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: med.id, quantity: 1,
      batchNumber: 'L102C', expiryDate: '2028-06-01',
      purchasePrice: 300, sellingPrice: 74 }],
    notes: '', invoiceNumber: 'P102-2',
    paidNow: 300, paymentMethod: 'cash',
    attempt_key: 'p102-buy-kept'
  });
  check('purchase without medicines:add succeeds',
    buyKept.success === true, JSON.stringify(buyKept));
  eq('stock received', stock(med.id), stockBefore + 1);
  eq('shelf price kept 500', one(
    'SELECT selling_price AS p FROM medicines WHERE id=?',
    med.id).p, 500);
  check('kept price named in result',
    Array.isArray(buyKept.sellingPriceKept) &&
    buyKept.sellingPriceKept.length === 1 &&
    buyKept.sellingPriceKept[0].attemptedPrice === 74 &&
    buyKept.sellingPriceKept[0].keptPrice === 500,
    JSON.stringify(buyKept.sellingPriceKept));
  eq('batch selling price is old price', one(
    'SELECT selling_price AS p FROM batches WHERE ' +
    "batch_number='L102C'").p, 500);
  check('kept price in purchase audit', !!one(
    "SELECT id FROM audit_log WHERE action='purchase_create' " +
    "AND details LIKE '%سعر بيع لم يتغير%'"));

  // سعران مختلفان لنفس الدواء في فاتورة واحدة يُرفضان
  const stockBefore2 = stock(med.id);
  rejected('two selling prices same medicine refused',
    await call('purchases:complete', {
      supplierId: supplier.id,
      items: [
        { medicineId: med.id, quantity: 1, batchNumber: 'L102D',
          expiryDate: '2028-06-01', purchasePrice: 300,
          sellingPrice: 80 },
        { medicineId: med.id, quantity: 1, batchNumber: 'L102E',
          expiryDate: '2028-06-01', purchasePrice: 300,
          sellingPrice: 90 }
      ],
      notes: '', invoiceNumber: 'P102-3',
      paidNow: 600, paymentMethod: 'cash',
      attempt_key: 'p102-buy-two-prices'
    }), 'سعري بيع مختلفين');
  eq('no stock from refused invoice',
    stock(med.id), stockBefore2);

  // بصلاحية تعديل الأدوية إعادة التسعير تمر وتُدقَّق
  await loginAs('demo', 'demo1234');
  const buyReprice = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: med2.id, quantity: 1,
      batchNumber: 'L102F', expiryDate: '2028-06-01',
      purchasePrice: 90, sellingPrice: 120 }],
    notes: '', invoiceNumber: 'P102-4',
    paidNow: 90, paymentMethod: 'cash',
    attempt_key: 'p102-buy-reprice'
  });
  check('owner purchase reprices',
    buyReprice.success === true &&
    (!buyReprice.sellingPriceKept ||
     buyReprice.sellingPriceKept.length === 0),
    JSON.stringify(buyReprice));
  eq('shelf price now 120', one(
    'SELECT selling_price AS p FROM medicines WHERE id=?',
    med2.id).p, 120);

  // ===== تحت التكلفة: كل البنود بالكمية والوحدة =====
  // med: بيع 500 تكلفة 300؛ med2: بيع 120 تكلفة 90 شريط 60.
  // خصم كبير يدفع البندين تحت التكلفة معًا.
  const below = await call('sales:complete', {
    items: [
      { id: med.id, quantity: 1, unit: 'box' },
      { id: med2.id, quantity: 3, unit: 'strip' }
    ],
    discountType: 'amount', discountValue: 560,
    discount: 560, paidCash: 120,
    attempt_key: 'p102-below-1'
  });
  check('below-cost confirm lists both lines with units',
    below.success === false &&
    below.message.includes('BELOW_COST_CONFIRM') &&
    below.message.includes('دواء المرحلة 102') &&
    below.message.includes('× 1 علبة') &&
    below.message.includes('دواء ثان 102') &&
    below.message.includes('× 1 شريط'),
    JSON.stringify(below));
  const belowOk = await call('sales:complete', {
    items: [
      { id: med.id, quantity: 1, unit: 'box' },
      { id: med2.id, quantity: 3, unit: 'strip' }
    ],
    discountType: 'amount', discountValue: 560,
    discount: 560, paidCash: 120, confirmBelowCost: true,
    attempt_key: 'p102-below-2'
  });
  check('below-cost confirmed sale', !!belowOk.saleId,
    JSON.stringify(belowOk));
  const belowAudit = one(
    "SELECT details FROM audit_log WHERE action=" +
    "'sale_below_cost' AND entity_id=?", belowOk.saleId);
  check('below-cost audit lists both with units',
    !!belowAudit &&
    belowAudit.details.includes('× 1 علبة') &&
    belowAudit.details.includes('× 1 شريط'),
    belowAudit && belowAudit.details);

  // كاشير تحت التكلفة: الرفض يسمي كل البنود أيضًا
  await makeUser('cashier102',
    ['sales:create', 'medicines:view', 'customers:view']);
  // سقف خصم مفتوح مؤقتًا حتى يصل الطلب لحارس تحت
  // التكلفة نفسه لا لرفض السقف قبله.
  await call('settings:update',
    { shift_discount_cap_percent: '100' });
  await loginAs('cashier102', 'pass1234');
  const belowCashier = await call('sales:complete', {
    items: [
      { id: med.id, quantity: 1, unit: 'box' },
      { id: med2.id, quantity: 3, unit: 'strip' }
    ],
    discountType: 'amount', discountValue: 560,
    discount: 560, paidCash: 120,
    attempt_key: 'p102-below-3'
  });
  check('cashier below-cost refusal lists both',
    belowCashier.success === false &&
    belowCashier.message.includes('للمالك فقط') &&
    belowCashier.message.includes('× 1 علبة') &&
    belowCashier.message.includes('× 1 شريط'),
    JSON.stringify(belowCashier));

  // ===== إعدادات رقابية قديم ← جديد =====
  await loginAs('demo', 'demo1234');
  await call('settings:update',
    { shift_discount_cap_percent: '5' });
  const before = await call('settings:getAll');
  const capBefore = String(
    before.shift_discount_cap_percent ?? '5');
  const setRes = await call('settings:update', {
    shift_discount_cap_percent: '7',
    owner_discount_warn_percent: '30'
  });
  check('settings update ok', setRes && setRes.shift_discount_cap_percent === '7',
    JSON.stringify(setRes).slice(0, 160));
  const setAudit = one(
    "SELECT details FROM audit_log WHERE action=" +
    "'settings_update' ORDER BY id DESC");
  check('settings audit old->new control values',
    setAudit.details.includes(
      'سقف خصم الوردية ٪: ' + capBefore + ' ← 7') &&
    setAudit.details.includes('حد تنبيه خصم المالك ٪:') &&
    setAudit.details.includes('← 30'),
    setAudit.details);
  await call('settings:update', {
    shift_discount_cap_percent: capBefore,
    owner_discount_warn_percent:
      String(before.owner_discount_warn_percent ?? '25')
  });

  // ===== دوال الواجهة نفسها: بحث هاتف، سطر نجاح، وردية =====
  const html = fs.readFileSync(
    path.join(REPO, 'index.html'), 'utf8');
  const normStart = html.indexOf('function normalizeArabic');
  const normEnd = html.indexOf(
    '// بحث الباركود', normStart);
  check('ui normalize slice exists',
    normStart >= 0 && normEnd > normStart);
  const ui = {};
  vm.runInNewContext(
    html.slice(normStart, normEnd) +
    '\nthis.customerMatchesSearch = customerMatchesSearch;' +
    '\nthis.normalizePhoneForSearch = normalizePhoneForSearch;',
    ui
  );
  const stored = { name: 'أحمد سمير', phone: '+201001234567' };
  check('phone search 01 finds +20 stored',
    ui.customerMatchesSearch(stored, '01001234567'));
  check('phone search partial suffix',
    ui.customerMatchesSearch(stored, '4521') === false &&
    ui.customerMatchesSearch(stored, '34567'));
  check('phone search arabic digits',
    ui.customerMatchesSearch(stored, '٠١٠٠١٢٣٤٥٦٧'));
  check('name search hamza variant',
    ui.customerMatchesSearch(stored, 'احمد'));

  const saleTextStart = html.indexOf(
    'function saleSuccessText');
  const saleTextEnd = html.indexOf(
    'async function completeSale', saleTextStart);
  const ui2 = {};
  const moneyStart = html.indexOf('function formatMoney');
  const moneyEnd = html.indexOf(
    '// قيمة خام لخانة رقم', moneyStart);
  check('ui formatMoney slice exists',
    moneyStart >= 0 && moneyEnd > moneyStart);
  const replayStart = html.indexOf('function attemptReplayText');
  const replayEnd = html.indexOf(
    '// مفتاح محاولة لكل عملية مالية', replayStart);
  vm.runInNewContext(
    html.slice(moneyStart, moneyEnd) +
    html.slice(replayStart, replayEnd) +
    html.slice(saleTextStart, saleTextEnd) +
    '\nthis.saleSuccessText = saleSuccessText;', ui2);
  const line = ui2.saleSuccessText({
    saleId: 9, total: 1000, paidDeferred: 500,
    customerName: 'أحمد سمير', customerBalanceAfter: 800
  });
  check('sale success line name/amount/remaining',
    line.includes('آجل على «أحمد سمير» 500.00') &&
    line.includes('المتبقي عليه 800.00'), line);
  const lineHidden = ui2.saleSuccessText({
    saleId: 9, total: 1000, paidDeferred: 500,
    customerName: 'أحمد سمير', customerBalanceAfter: null
  });
  check('sale success line hides remaining when redacted',
    !lineHidden.includes('المتبقي'), lineHidden);

  const shiftStart = html.indexOf(
    'function shiftSummaryEntries');
  const shiftEnd = html.indexOf(
    'function fillShiftRows', shiftStart);
  const ui3 = {
    roleName: () => 'مالك',
    shiftCashboxLabel: () => 'حركة',
    formatLocalDateTime: (v) => String(v),
    formatShiftPeriodEnd: (v) => String(v)
  };
  const fmtStart = html.indexOf('function formatReportMoney');
  const fmtEnd = html.indexOf('function formatReportProfit', fmtStart);
  vm.runInNewContext(
    html.slice(fmtStart, fmtEnd) +
    html.slice(shiftStart, shiftEnd) +
    '\nthis.shiftSummaryEntries = shiftSummaryEntries;', ui3);
  const entries = ui3.shiftSummaryEntries({
    display_name: 'مالك', username: 'demo', role: 'owner',
    sales_count: 1, sales_total: 1000,
    deferred_new_total: 500, card_total: 0, card_count: 0,
    wallet_total: 0, wallet_count: 0, instapay_total: 0,
    instapay_count: 0, returns_count: 1,
    returns_cash_total: 0, customer_payments_count: 0,
    customer_payments_total: 0, supplier_payments_count: 0,
    supplier_payments_total: 0, supplier_out_total: 0,
    supplier_out_cash_total: 0, supplier_out_card_total: 0,
    supplier_out_wallet_total: 0,
    supplier_out_instapay_total: 0, discounts_total: 0,
    returns_total: 500, return_deferred_credit_total: 250,
    manual_count: 0, manual_in_total: 0, manual_out_total: 0,
    manual_net_total: 0, cashbox: [], total_in: 0,
    total_out: 0, expected_drawer_net: 0, opening_counted: 0,
    expected_drawer_total: 0, day_cash_total: 0,
    day_card_total: 0, day_wallet_total: 0,
    day_instapay_total: 0, audit_count: 0,
    unattributed_count: 0
  });
  const labels = entries.map(e => e[0] + '=' + e[1]).join('\n');
  check('shift entries show new deferred line',
    labels.includes('آجل جديد في الفترة') &&
    labels.includes('500.00'), labels.slice(0, 400));
  check('shift entries show return credit line',
    labels.includes('تخفيض دين بالمرتجع في الفترة') &&
    labels.includes('250.00'));

  console.log('phase102-node: ' +
    (checks - failures) + '/' + checks);
  if (failures > 0) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
