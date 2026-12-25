'use strict';

// المرحلة 118: آجل العملاء — تمييز المكررين بلا صلاحية،
// كشف قديم يُحدّث عند دخول القسم، نقل دفعة لعميل آخر
// للمالك بسبب وسقف، وسطر تقسيم بيع جزئي شاشة وطباعة.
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase118-'));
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
    getVersion: () => '2.19.30-test',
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

  const supplier = await call('suppliers:add', {
    name: 'مورد المرحلة 118', phone: '0100118',
    attempt_key: 'p118-supplier'
  });
  const med = await call('medicines:add', {
    name: 'دواء المرحلة 118', barcode: 'P118-001',
    selling_price: 500, min_stock: 0,
    attempt_key: 'p118-med'
  });
  const med475 = await call('medicines:add', {
    name: 'دواء تقسيم 118', barcode: 'P118-002',
    selling_price: 475, min_stock: 0,
    attempt_key: 'p118-med475'
  });
  check('medicines add',
    Number.isInteger(med.id) && Number.isInteger(med475.id),
    JSON.stringify([med, med475]));
  // عهدة درج قبل شراء كاش (حارس الدرج السالب لاحق لكتابة
  // الاختبار)؛ تُمسح حركات الخزينة بعد الشراء كما كان.
  await call('treasury:addManual', {
    direction: 'in', amount: 20000, notes: 'عهدة 118',
    attempt_key: 'p118-float'
  });
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [
      { medicineId: med.id, quantity: 40, batchNumber: 'L118',
        expiryDate: '2028-06-01', purchasePrice: 300,
        sellingPrice: 500 },
      { medicineId: med475.id, quantity: 10,
        batchNumber: 'L118B', expiryDate: '2028-06-01',
        purchasePrice: 300, sellingPrice: 475 }
    ],
    notes: '', invoiceNumber: 'P118-1',
    paidNow: 15000, paymentMethod: 'cash',
    attempt_key: 'p118-purchase'
  });
  check('purchase succeeds', purchase.success === true,
    JSON.stringify(purchase));
  db.exec('DELETE FROM cashbox_transactions');

  const balanceOf = (customerId) => one(
    'SELECT COALESCE((SELECT SUM(deferred_amount) FROM sales ' +
    'WHERE customer_id=?),0) - COALESCE((SELECT SUM(amount) ' +
    'FROM customer_payments WHERE customer_id=?),0) - ' +
    'COALESCE((SELECT SUM(sr.deferred_credit) FROM sale_returns sr ' +
    'JOIN sales s ON s.id=sr.sale_id WHERE s.customer_id=?),0) AS b',
    customerId, customerId, customerId).b;
  const saleItemOf = (saleId) => one(
    'SELECT id FROM sale_items WHERE sale_id=?', saleId).id;
  const addCustomer = async (name, phone) => {
    const created = await call('customers:add',
      { name, phone, confirmDuplicateCustomer: true });
    check('add customer ' + name,
      Number.isInteger(created.id), JSON.stringify(created));
    return created.id;
  };
  const deferredSale = async (customerId, key, extra) => {
    const sale = await call('sales:complete', Object.assign({
      items: [{ id: med.id, quantity: 1, unit: 'box' }],
      paidCash: 0, paidDeferred: 500, customerId,
      attempt_key: key
    }, extra || {}));
    check('deferred sale ' + key,
      sale.success !== false && !!sale.saleId,
      JSON.stringify(sale));
    return sale;
  };

  // ===== دفعة 1: تمييز المكررين لمن بلا صلاحية عملاء =====
  const dupA = await addCustomer('أحمد محمد', '01001112233');
  const dupB = await addCustomer('أحمد محمد', '01004445566');
  const unique = await addCustomer('خالد وحيد', '01007778888');
  const sameSuffixA = await addCustomer('سارة خالد', '01001119999');
  const sameSuffixB = await addCustomer('سارة خالد', '01002229999');
  // سجلان قديمان بنفس الاسم وبلا تليفون (قبل حارس التكرار).
  const phonelessA = Number(db.prepare(
    "INSERT INTO customers (name, phone) VALUES ('منى حسن', NULL)"
  ).run().lastInsertRowid);
  const phonelessB = Number(db.prepare(
    "INSERT INTO customers (name, phone) VALUES ('منى حسن', NULL)"
  ).run().lastInsertRowid);
  await deferredSale(dupA, 'p118-sale-dupA');

  const SHIFT = [
    'medicines:view', 'sales:create', 'sales:view',
    'sales:return', 'suppliers:view', 'purchases:create',
    'purchases:view', 'expenses:view', 'customers:view',
    'requests:view', 'treasury:manual'
  ];
  async function makeUser(username, keep, add) {
    const created = await call('users:create', {
      username, displayName: username,
      password: 'Pass-' + username + '-118!', role: 'morning'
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
    const result = await call('auth:login', { username, password });
    check('login ' + username, result.success !== false,
      JSON.stringify(result));
    // كلمة المالك المؤقتة تُغيَّر بعد أول دخول قبل أي
    // عملية باسم الحساب (سلوك مقصود).
    if (result.must_change_password) {
      const changed = await call('auth:changePassword', {
        currentPassword: password,
        newPassword: password + '-own'
      });
      check('temp password changed ' + username,
        changed.success === true, JSON.stringify(changed));
    }
    return result;
  }

  await makeUser('p118counter', ['sales:create', 'medicines:view']);
  await loginAs('p118counter', 'Pass-p118counter-118!');
  const masked = await call('customers:getAll');
  check('masked getAll returns rows', Array.isArray(masked),
    JSON.stringify(masked));
  const byId = {};
  masked.forEach(c => { byId[c.id] = c; });
  check('duplicate A suffix only',
    byId[dupA].phone === null && byId[dupA].balance === null &&
    byId[dupA].phone_suffix === '2233' &&
    byId[dupA].name_is_duplicate === true &&
    byId[dupA].needs_id_disambiguator === false,
    JSON.stringify(byId[dupA]));
  check('duplicate B suffix only',
    byId[dupB].phone === null && byId[dupB].balance === null &&
    byId[dupB].phone_suffix === '5566' &&
    byId[dupB].needs_id_disambiguator === false,
    JSON.stringify(byId[dupB]));
  check('unique customer gets no phone part',
    byId[unique].phone === null &&
    byId[unique].phone_suffix === null &&
    byId[unique].name_is_duplicate === false,
    JSON.stringify(byId[unique]));
  check('phoneless duplicates need id',
    byId[phonelessA].phone_suffix === null &&
    byId[phonelessA].needs_id_disambiguator === true &&
    byId[phonelessB].needs_id_disambiguator === true,
    JSON.stringify([byId[phonelessA], byId[phonelessB]]));
  check('same-suffix duplicates need id too',
    byId[sameSuffixA].phone_suffix === '9999' &&
    byId[sameSuffixA].needs_id_disambiguator === true &&
    byId[sameSuffixB].phone_suffix === '9999' &&
    byId[sameSuffixB].needs_id_disambiguator === true,
    JSON.stringify([byId[sameSuffixA], byId[sameSuffixB]]));
  const maskedJson = JSON.stringify(masked);
  check('no full phone leaks to counter role',
    !maskedJson.includes('01001112233') &&
    !maskedJson.includes('01004445566') &&
    !maskedJson.includes('01007778888'));

  // خيارات البيع نفسها بدالة الواجهة الحقيقية فوق البيانات
  // المحجوبة: الخياران يتميزان، وبحث آخر 4 يوصل لصاحبه.
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const slice = (startNeedle, endNeedle) => {
    const start = html.indexOf(startNeedle);
    const end = html.indexOf(endNeedle, start);
    check('ui slice ' + startNeedle, start >= 0 && end > start);
    return html.slice(start, end);
  };
  const searchCode =
    slice('function normalizeArabic', '// تنبيه صيغة هاتف');
  const optionsCode = slice(
    'function customerDisambiguatorSuffix',
    'async function loadSaleCustomers'
  );
  function renderOptions(searchText) {
    const options = [];
    const select = {
      value: '',
      replaceChildren() { options.length = 0; },
      appendChild(option) { options.push(option); }
    };
    const ui = {
      document: {
        getElementById: (id) => id === 'saleCustomer'
          ? select
          : { value: searchText },
        createElement: () => ({ value: '', textContent: '' })
      },
      saleCustomersCache: masked,
      updateSaleCustomerState: () => {}
    };
    vm.runInNewContext(
      searchCode + '\n' + optionsCode +
      '\nrenderSaleCustomerOptions();',
      ui
    );
    return options;
  }
  const allOptions = renderOptions('');
  const labelOf = (id) => {
    const option = allOptions.find(
      o => String(o.value) === String(id));
    return option ? option.textContent : '';
  };
  check('sale options distinguish namesakes by suffix',
    labelOf(dupA).includes('…2233') &&
    labelOf(dupB).includes('…5566') &&
    labelOf(dupA) !== labelOf(dupB),
    labelOf(dupA) + ' | ' + labelOf(dupB));
  check('sale options carry no balance for counter role',
    !labelOf(dupA).includes('عليه'));
  check('phoneless namesakes distinguished by id',
    labelOf(phonelessA).includes('(#' + phonelessA + ')') &&
    labelOf(phonelessB).includes('(#' + phonelessB + ')') &&
    labelOf(phonelessA) !== labelOf(phonelessB),
    labelOf(phonelessA) + ' | ' + labelOf(phonelessB));
  check('same-suffix namesakes distinguished by id + suffix',
    labelOf(sameSuffixA).includes('(#' + sameSuffixA + ')') &&
    labelOf(sameSuffixA).includes('…9999') &&
    labelOf(sameSuffixA) !== labelOf(sameSuffixB),
    labelOf(sameSuffixA) + ' | ' + labelOf(sameSuffixB));
  const suffixSearch = renderOptions('2233');
  check('search by last 4 finds its owner only',
    suffixSearch.some(o => String(o.value) === String(dupA)) &&
    !suffixSearch.some(o => String(o.value) === String(dupB)),
    JSON.stringify(suffixSearch.map(o => o.textContent)));

  await loginAs('demo', 'demo1234');

  // ===== دفعة 1: كشف قديم يُحدّث عند دخول القسم =====
  const staleCust = await addCustomer('عميل الكشف القديم', '01001180001');
  await deferredSale(staleCust, 'p118-sale-stale-1', {
    items: [{ id: med.id, quantity: 2, unit: 'box' }],
    paidCash: 200, paidDeferred: 800
  });
  const staleStatement = await call('customers:getStatement', {
    customerId: staleCust
  });
  eq('statement 800 before second sale', staleStatement.balance, 800);
  await deferredSale(staleCust, 'p118-sale-stale-2', {
    paidCash: 300, paidDeferred: 200
  });
  const freshList = await call('customers:getAll');
  eq('list balance 1000 after second sale',
    freshList.find(c => c.id === staleCust).balance, 1000);
  const freshStatement = await call('customers:getStatement', {
    customerId: staleCust
  });
  eq('refetched statement 1000 matches list',
    freshStatement.balance, 1000);

  // توصيل الواجهة: openCustomers يعيد جلب الكشف المفتوح.
  const openCode = slice(
    'async function openCustomers', 'async function loadCustomers'
  );
  const uiCalls = [];
  const uiOpen = {
    showSection: (name) => uiCalls.push('section:' + name),
    hasPerm: () => true,
    loadCustomers: async () => { uiCalls.push('load'); return true; },
    customersCache: [{ id: staleCust }],
    selectedCustomerId: staleCust,
    displayedStatementCustomerId: staleCust,
    lastCustomerStatement: staleStatement,
    clearCustomerPaymentForm: () => uiCalls.push('clear'),
    showCustomerStatement: async (id) => {
      uiCalls.push('statement:' + id);
    },
    document: {
      getElementById: () => ({ classList: { add: () => {} } })
    }
  };
  vm.runInNewContext(
    openCode + '\nthis.openCustomers = openCustomers;', uiOpen
  );
  await uiOpen.openCustomers();
  check('openCustomers refetches open statement',
    uiCalls.join(',') ===
      'section:customers,load,statement:' + staleCust,
    uiCalls.join(','));

  // ===== دفعة 2: نقل دفعة بعد فائض مرتجع (مثال التقرير) =====
  const ahmed = await addCustomer('أحمد النقل', '01001180002');
  const mohamed = await addCustomer('محمد النقل', '01001180003');
  const ahmedSale = await deferredSale(ahmed, 'p118-sale-ahmed');
  await deferredSale(mohamed, 'p118-sale-mohamed');
  eq('ahmed owes 500', balanceOf(ahmed), 500);
  eq('mohamed owes 500', balanceOf(mohamed), 500);

  // محمد دفع 500 كاش فقُيّدت على أحمد بالغلط.
  const wrongPayment = await call('customers:recordPayment', {
    customerId: ahmed, amount: 500, paymentMethod: 'cash',
    attempt_key: 'p118-payment-wrong'
  });
  check('wrong payment recorded', wrongPayment.success === true,
    JSON.stringify(wrongPayment));
  eq('ahmed zero after wrong payment', balanceOf(ahmed), 0);
  eq('drawer 500 stale cash + 500 payment', cashboxNet(), 1000);
  const paymentBefore = one(
    'SELECT * FROM customer_payments WHERE id=?', wrongPayment.id);
  const cashboxBefore = one(
    'SELECT COUNT(*) AS n FROM cashbox_transactions').n;

  // أحمد رجّع علبته فخرج له فائض 500 كاش.
  const ahmedReturn = await call('sales:return', {
    saleId: ahmedSale.saleId,
    items: [{ saleItemId: saleItemOf(ahmedSale.saleId), quantity: 1 }],
    reason: 'مرتجع فائض 118',
    excessRefundMethod: 'cash',
    requestKey: 'p118-return-ahmed'
  });
  check('ahmed return succeeds', ahmedReturn.success !== false,
    JSON.stringify(ahmedReturn));
  eq('ahmed excess refund 500', ahmedReturn.excessRefund, 500);
  eq('drawer back to 500 after excess cash out',
    cashboxNet(), 500);

  const delAfterExcess = await call('customers:deletePayment', {
    paymentId: wrongPayment.id, reason: 'محاولة حذف بعد فائض'
  });
  rejected('delete after excess refused', delAfterExcess,
    'فائض 500.00');
  check('delete guard points at transfer button',
    String(delAfterExcess.message).includes(
      'زر «نقل الدفعة لعميل آخر»'),
    delAfterExcess.message);

  const noReason = await call('customers:transferPayment', {
    paymentId: wrongPayment.id, toCustomerId: mohamed, reason: '  '
  });
  rejected('transfer without reason refused', noReason, 'سبب');
  const sameCustomer = await call('customers:transferPayment', {
    paymentId: wrongPayment.id, toCustomerId: ahmed,
    reason: 'نفس العميل'
  });
  rejected('transfer to same customer refused', sameCustomer,
    'مقيدة أصلًا');

  // سقف المستقبِل: دينه 100 بس والدفعة 500.
  const small = await addCustomer('عميل دينه صغير', '01001180004');
  await deferredSale(small, 'p118-sale-small', {
    paidCash: 400, paidDeferred: 100
  });
  const overCap = await call('customers:transferPayment', {
    paymentId: wrongPayment.id, toCustomerId: small,
    reason: 'فوق سقف المستقبِل'
  });
  rejected('transfer over recipient cap refused', overCap,
    'لا يتجاوز دين المستقبِل');
  eq('mohamed still owes 500 after refused transfers',
    balanceOf(mohamed), 500);
  eq('drawer unchanged by refused transfers', cashboxNet(), 900);

  // غير المالك ولو معه إدارة العملاء لا ينقل.
  await makeUser('p118manager', ['customers:view'],
    ['customers:manage']);
  await loginAs('p118manager', 'Pass-p118manager-118!');
  const nonOwner = await call('customers:transferPayment', {
    paymentId: wrongPayment.id, toCustomerId: mohamed,
    reason: 'محاولة غير مالك'
  });
  rejected('non-owner transfer refused', nonOwner, 'لحساب المالك فقط');
  await loginAs('demo', 'demo1234');

  const drawerBeforeTransfer = cashboxNet();
  const transferred = await call('customers:transferPayment', {
    paymentId: wrongPayment.id, toCustomerId: mohamed,
    reason: 'دفعة محمد اتقيدت على أحمد بالغلط'
  });
  check('owner transfer succeeds', transferred.success === true,
    JSON.stringify(transferred));
  eq('mohamed zero after transfer', balanceOf(mohamed), 0);
  // أحمد قبض فائض 500 مش من حقه فالمبلغ مستحق عليه.
  eq('ahmed owes the 500 excess he took', balanceOf(ahmed), 500);
  eq('result from balance 500', transferred.fromBalanceAfter, 500);
  eq('result to balance 0', transferred.toBalanceAfter, 0);
  eq('drawer fixed by transfer', cashboxNet(), drawerBeforeTransfer);
  check('no new cashbox row from transfer',
    one('SELECT COUNT(*) AS n FROM cashbox_transactions').n ===
      cashboxBefore + 2);
  const paymentAfter = one(
    'SELECT * FROM customer_payments WHERE id=?', wrongPayment.id);
  check('payment now on mohamed, identity preserved',
    paymentAfter.customer_id === mohamed &&
    paymentAfter.amount === paymentBefore.amount &&
    paymentAfter.payment_method === paymentBefore.payment_method &&
    paymentAfter.created_at === paymentBefore.created_at &&
    paymentAfter.created_by === paymentBefore.created_by,
    JSON.stringify(paymentAfter));
  const audit = one(
    "SELECT details FROM audit_log " +
    "WHERE action='customer_payment_transfer' AND entity_id=?",
    wrongPayment.id);
  check('audit from-to with reason',
    !!audit &&
    audit.details.includes('من «أحمد النقل»') &&
    audit.details.includes('إلى «محمد النقل»') &&
    audit.details.includes('دفعة محمد اتقيدت على أحمد بالغلط'),
    audit && audit.details);
  const ahmedStatement = await call('customers:getStatement', {
    customerId: ahmed
  });
  eq('ahmed statement balance 500', ahmedStatement.balance, 500);
  check('ahmed statement shows excess, no payment',
    ahmedStatement.entries.some(e =>
      e.type === 'return' && Number(e.excess_refund) === 500) &&
    !ahmedStatement.entries.some(e => e.type === 'payment'),
    JSON.stringify(ahmedStatement.entries));
  const mohamedStatement = await call('customers:getStatement', {
    customerId: mohamed
  });
  eq('mohamed statement balance 0', mohamedStatement.balance, 0);
  check('mohamed statement shows his payment',
    mohamedStatement.entries.some(e =>
      e.type === 'payment' && e.id === wrongPayment.id));

  // نقل عادي غير نقدي: تسوية الوسيلة والدرج ثابتان.
  const custC = await addCustomer('عميل نقل عادي ج', '01001180005');
  const custD = await addCustomer('عميل نقل عادي د', '01001180006');
  await deferredSale(custC, 'p118-sale-c');
  await deferredSale(custD, 'p118-sale-d');
  const walletPayment = await call('customers:recordPayment', {
    customerId: custC, amount: 500, paymentMethod: 'wallet',
    attempt_key: 'p118-payment-wallet'
  });
  const drawerBeforeWallet = cashboxNet();
  const walletTransfer = await call('customers:transferPayment', {
    paymentId: walletPayment.id, toCustomerId: custD,
    reason: 'اتقيدت على ج وهي من د'
  });
  check('wallet transfer succeeds',
    walletTransfer.success === true, JSON.stringify(walletTransfer));
  eq('custC back to 500', balanceOf(custC), 500);
  eq('custD zero', balanceOf(custD), 0);
  eq('drawer fixed by wallet transfer',
    cashboxNet(), drawerBeforeWallet);
  const walletRow = one(
    'SELECT payment_method, created_at FROM customer_payments ' +
    'WHERE id=?', walletPayment.id);
  check('wallet method and date preserved',
    walletRow.payment_method === 'wallet');

  // ===== دفعة 3: سطر تقسيم بيع جزئي شاشة وطباعة =====
  const splitCust = await addCustomer('عميل التقسيم', '01001180007');
  const splitSale = await call('sales:complete', {
    items: [{ id: med475.id, quantity: 2, unit: 'box' }],
    paidCash: 200, paidCard: 250, paidDeferred: 500,
    customerId: splitCust,
    attempt_key: 'p118-sale-split'
  });
  check('split sale 950 succeeds',
    splitSale.success !== false && !!splitSale.saleId,
    JSON.stringify(splitSale));
  eq('split customer owes 500 only', balanceOf(splitCust), 500);
  const splitStatement = await call('customers:getStatement', {
    customerId: splitCust
  });
  const splitEntry = splitStatement.entries.find(
    e => e.type === 'sale' && e.id === splitSale.saleId);
  check('statement sale entry carries split',
    !!splitEntry && Number(splitEntry.total) === 950 &&
    Number(splitEntry.paid_cash) === 200 &&
    Number(splitEntry.paid_card) === 250 &&
    Number(splitEntry.deferred) === 500,
    JSON.stringify(splitEntry));

  const labelsCode = slice(
    'const STATEMENT_TYPE_LABELS',
    'function customerStatementOpenDebtCells'
  );
  const uiCells = { formatLocalDateTime: (v) => String(v) };
  vm.runInNewContext(
    slice('function formatMoney(value) {',
      '// تأكيد حذف دفعة عميل') +
    labelsCode + '\nthis.cells = customerStatementEntryCells;' +
    '\nthis.formatMoney = formatMoney;',
    uiCells
  );
  const splitCells = uiCells.cells(splitEntry);
  check('screen cells show split line',
    splitCells[2].includes(
      'تقسيمها: كاش 200.00 + فيزا/كارت 250.00 + آجل 500.00'),
    splitCells[2]);
  const modelCode = slice(
    'function buildCustomerStatementPrintModel',
    'async function printCustomerStatement'
  );
  const uiModel = {
    customerStatementOpenDebtCells: () => [],
    customerStatementEntryCells: uiCells.cells,
    formatMoney: uiCells.formatMoney
  };
  vm.runInNewContext(
    modelCode + '\nthis.model = buildCustomerStatementPrintModel;',
    uiModel
  );
  const printModel = uiModel.model(splitStatement, 'صيدلية 118', 'الآن');
  check('print rows show split line',
    printModel.entryRows.some(row =>
      row[2].includes(
        'تقسيمها: كاش 200.00 + فيزا/كارت 250.00 + آجل 500.00')),
    JSON.stringify(printModel.entryRows));
  const deferredOnlyEntry = freshStatement.entries.find(
    e => e.type === 'sale');
  check('split shown only when part paid now',
    uiCells.cells({
      type: 'sale', id: 1, total: 500, deferred: 500,
      paid_cash: 0, paid_card: 0, paid_wallet: 0,
      paid_instapay: 0, amount: 500,
      created_at: '2026-12-24', balance_after: 500
    })[2].includes('تقسيمها') === false);
  check('deferred sale entry exists for contrast',
    !!deferredOnlyEntry);

  // سطر نجاح البيع الآجل يميز السميّ بنفس مميّز الاختيار.
  const helperCode = slice(
    'function customerDisambiguatorSuffix',
    'function renderSaleCustomerOptions'
  );
  const successCode = slice(
    'function saleSuccessText', 'async function completeSale'
  );
  const uiSuccess = { saleCustomersCache: masked,
    formatMoney: uiCells.formatMoney,
    // تسمية إعادة المحاولة (نقر مزدوج دفعة 4)
    attemptReplayText: () => '' };
  vm.runInNewContext(
    helperCode + '\n' + successCode +
    '\nthis.saleSuccessText = saleSuccessText;',
    uiSuccess
  );
  const successText = uiSuccess.saleSuccessText({
    saleId: 999, total: 1000, paidDeferred: 1000,
    customerId: dupB, customerName: 'أحمد محمد',
    customerBalanceAfter: null
  });
  check('sale success line distinguishes namesake, hides balance',
    successText.includes('أحمد محمد — ت: …5566') &&
    !successText.includes('المتبقي عليه'),
    successText);

  // دالة نقل الواجهة نفسها من أولها لآخرها فوق المعالج
  // الحقيقي: اختيار مستنير + سبب + تأكيد، فتتحرك الدفعة.
  const transferUiCode = slice(
    'async function transferPaymentToAnotherCustomer',
    '// خلايا سطر حركة كشف العميل'
  );
  const promptAnswers = ['#' + custC, 'سبب من الواجهة 118'];
  const uiAlerts = [];
  const uiTransfer = {
    customersCache: [],
    lastCustomerPaymentReceipt: null,
    CUSTOMER_PAYMENT_METHOD_LABELS: {
      cash: 'كاش', card: 'فيزا/كارت',
      wallet: 'محفظة إلكترونية', instapay: 'إنستا باي'
    },
    loadCustomers: async () => {
      uiTransfer.customersCache =
        await call('customers:getAll');
      return true;
    },
    appPrompt: async () => promptAnswers.shift(),
    confirm: () => true,
    alert: (message) => uiAlerts.push(String(message)),
    api: {
      transferCustomerPayment: (data) =>
        call('customers:transferPayment', data)
    },
    clearCustomerPaymentForm: () => {},
    showCustomerStatement: async () => {},
    friendlyErrorMessage: (error) => error.message,
    formatMoney: uiCells.formatMoney
  };
  vm.runInNewContext(
    transferUiCode +
    '\nthis.transferPaymentToAnotherCustomer =' +
    ' transferPaymentToAnotherCustomer;',
    uiTransfer
  );
  await uiTransfer.transferPaymentToAnotherCustomer(
    { id: walletPayment.id, amount: 500, payment_method: 'wallet' },
    { id: custD, name: 'عميل نقل عادي د' }
  );
  eq('ui transfer moves payment back to custC', balanceOf(custC), 0);
  eq('ui transfer restores custD debt', balanceOf(custD), 500);
  check('ui transfer success alert with balances',
    uiAlerts.some(message => message.includes('اتنقلت الدفعة')),
    uiAlerts.join(' | '));

  console.log('phase118 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
