'use strict';

// =============================================================
// المرحلة 30 (الإصدار 2.7.1): دفعة تعديلات المالك الثانية
// 2026-12-10 — بطارية Node بالـ Handlers الحقيقية من
// index.js وقاعدة database.js الحقيقية:
// (1) تدقيق سعر الشراء وقت الاستلام: سعر مختلف عن آخر سعر
//     شراء مسجل يُدوَّن بالقديم/الجديد/رقم الفاتورة، المطابق
//     وأول شراء لا يُدوَّنان، تدقيق سعر البيع يفضل شغال،
//     وسطرا نفس الدواء في فاتورة واحدة يقارنان بسعر ما قبل
//     الفاتورة لا ببعضهما.
// (2) وسيلة دفع سداد الآجل: سداد بكل وسيلة وأثره المضبوط
//     على الدرج المتوقع وسطور تسوية ملخص الوردية، حذف غير
//     النقدي لا يمس الدرج وحذف النقدي يعكسه، صف قديم يقرأ
//     كاش، والوسيلة في الكشف والتدقيق وتصدير Excel، وقيمة
//     وسيلة غريبة تُرفض، وغياب الوسيلة = كاش كما كان.
// هيكل الـ harness منسوخ من المرحلة 29 كما هو.
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    console.log('FAIL: ' + name + (detail !== undefined ? ' :: ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  check(
    name,
    Math.abs(Number(actual) - Number(expected)) < 1e-9,
    'expected ' + expected + ' got ' + actual
  );
}

function expectError(name, result, needle) {
  check(
    name,
    result && result.success === false &&
      String(result.message || '').includes(needle),
    JSON.stringify(result).slice(0, 240)
  );
}

// --- Electron stub + handler capture --------------------------
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase30-'));
const exportPath = path.join(tempDir, 'export.xlsx');

const handlers = {};
const ipcListeners = {};

const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.7.1-test' },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; },
    on: (channel, fn) => { ipcListeners[channel] = fn; }
  },
  BrowserWindow: function () {},
  dialog: {
    showSaveDialog: async () => ({ canceled: false, filePath: exportPath }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [tempDir] }),
    showMessageBox: async () => ({ response: 0 })
  },
  shell: {}
};

const moduleAny = module;
const originalLoad = moduleAny.constructor._load;
moduleAny.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return electronStub;
  }
  return originalLoad.call(this, request, parent, isMain);
};

const db = require(path.join(REPO, 'database.js'));
const app = electronStub.app;
const dialog = electronStub.dialog;
const ipcMain = electronStub.ipcMain;
const mainWindow = null;
const TRAINING_MODE = false;

async function call(channel, ...args) {
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return { success: false, message: String(error && error.message ? error.message : error) };
  }
}

function sliceBetween(startMarker, endMarker) {
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) {
    throw new Error('start marker not found: ' + startMarker);
  }
  const end = INDEX_JS.indexOf(endMarker, start + startMarker.length);
  if (end < 0) {
    throw new Error('end marker not found: ' + endMarker);
  }
  return INDEX_JS.slice(start, end);
}

function sliceHandler(channel) {
  const startMarker = "ipcMain.handle('" + channel + "'";
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) {
    throw new Error('handler not found: ' + channel);
  }
  const end = INDEX_JS.indexOf('\nipcMain.handle(', start + startMarker.length);
  return INDEX_JS.slice(start, end < 0 ? undefined : end + 1);
}

const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export({ type: 'spki', format: 'pem' });

let licenseRegion = sliceBetween(
  'const LICENSE_PUBLIC_KEY_PEM', 'function requireValidLicense'
);
licenseRegion = licenseRegion.replace(
  /const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
  'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;'
);

const combined =
  sliceBetween('const SCRYPT_N', 'let currentUser') +
  sliceBetween('let currentUser', 'const insertAudit') +
  sliceBetween('const insertCashbox', '// ===== المرحلة 3أ') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function normalizeDirectoryName',
    '// مفتاح باركود قانوني') +
  sliceBetween('function validateStripDefinition', 'function importMedicineRows') +
  sliceBetween('function periodFilter', "ipcMain.handle('purchases:complete'") +
  sliceBetween('// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
    '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====') +
  sliceBetween('function backupsDir()', "ipcMain.handle('data:exportAll'") +
  licenseRegion +
  sliceBetween("ipcMain.handle('medicines:getAll'", "ipcMain.handle('medicines:import'") +
  sliceHandler('sales:complete') +
  sliceBetween('function allocateCustomerOpenDebts', "ipcMain.handle('customers:getAll'") +
  sliceBetween('function normalizePhoneForCompare', "ipcMain.handle('customers:add'") +
  sliceHandler('customers:add') +
  // كشف + تسجيل دفعة + حذفها في شريحة واحدة: ثابت وسائل
  // الدفع (2.7.1) يقع بين الكشف ومعالج التسجيل.
  sliceBetween(
    "ipcMain.handle('customers:getStatement'",
    "ipcMain.handle('requests:list'"
  ) +
  sliceHandler('suppliers:add') +
  sliceHandler('purchases:complete');

const exported = {};
const __exports = exported;
eval(
  combined +
  '\n;__exports.setCurrentUser = (u) => { currentUser = u; };' +
  '\n__exports.hashPassword = hashPassword;' +
  '\n__exports.collectExportTables = collectExportTables;'
);

// --- Seed ------------------------------------------------------
function seedUser(username, displayName, role, password) {
  const info = db.prepare(
    'INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)'
  ).run(username, displayName, __exports.hashPassword(password), role);
  return db.prepare('SELECT * FROM users WHERE id = ?')
    .get(Number(info.lastInsertRowid));
}

const owner = seedUser('owner', 'المالك', 'owner', 'ownerpass123');
const shift = seedUser('shift1', 'وردية صباحية', 'morning', 'shiftpass123');

function asUser(user) {
  __exports.setCurrentUser(user ? { ...user } : null);
}

function cashboxSum(source, direction) {
  return db.prepare(
    'SELECT COALESCE(SUM(amount), 0) AS total FROM cashbox_transactions ' +
    'WHERE source = ? AND direction = ?'
  ).get(source, direction).total;
}

function auditRows(action) {
  return db.prepare(
    'SELECT * FROM audit_log WHERE action = ? ORDER BY id'
  ).all(action);
}

async function main() {
  const nowLocal = new Date();
  const window = {
    from: new Date(
      nowLocal.getFullYear(), nowLocal.getMonth(), nowLocal.getDate()
    ).toISOString(),
    to: new Date(Date.now() + 3600e3).toISOString()
  };

  asUser(owner);
  const supplier = await call('suppliers:add', {
    name: 'مورد المرحلة 30', phone: '01000000030'
  });
  check('supplier seeded', Number.isInteger(supplier.id),
    JSON.stringify(supplier));

  const med = await call('medicines:add', {
    name: 'Phase30Med', selling_price: 20, min_stock: 0
  });
  check('medicine seeded', Number.isInteger(med.id), JSON.stringify(med));

  function purchase(items) {
    return call('purchases:complete', {
      supplierId: supplier.id,
      items: items.map(item => ({
        medicineId: med.id,
        batchNumber: item.batch,
        quantity: item.quantity || 10,
        purchasePrice: item.purchasePrice,
        sellingPrice: item.sellingPrice,
        expiryDate: '2030-01-01'
      }))
    });
  }

  // ===== (1) تدقيق سعر الشراء =====
  // أول شراء: لا سعر سابق، فلا تدقيق تغيير مهما كان السعر.
  asUser(shift);
  const buy1 = await purchase([
    { batch: 'P1', purchasePrice: 2.5, sellingPrice: 20 }
  ]);
  check('first purchase completes', Number.isInteger(buy1.purchaseId),
    JSON.stringify(buy1));
  eq('first purchase: no purchase-price audit',
    auditRows('medicine_purchase_price_change').length, 0);
  eq('first purchase: no selling-price audit (same price)',
    auditRows('medicine_price_change').length, 0);

  // شراء بنفس سعر الشراء: لا تدقيق.
  const buy2 = await purchase([
    { batch: 'P2', purchasePrice: 2.5, sellingPrice: 20 }
  ]);
  check('same-price purchase completes',
    Number.isInteger(buy2.purchaseId), JSON.stringify(buy2));
  eq('same purchase price: still no audit',
    auditRows('medicine_purchase_price_change').length, 0);

  // تضخيم سعر الشراء 2.5 ← 3 (مشهد المالك): يُدوَّن
  // بالقديم والجديد ورقم الفاتورة وباسم المنفّذ.
  const buy3 = await purchase([
    { batch: 'P3', purchasePrice: 3, sellingPrice: 20 }
  ]);
  check('inflated purchase completes',
    Number.isInteger(buy3.purchaseId), JSON.stringify(buy3));
  const priceAudits = auditRows('medicine_purchase_price_change');
  eq('inflated purchase price audited once', priceAudits.length, 1);
  check('audit names medicine, old, new, invoice',
    priceAudits[0] &&
    priceAudits[0].details.includes('Phase30Med') &&
    priceAudits[0].details.includes('من 2.5') &&
    priceAudits[0].details.includes('إلى 3') &&
    priceAudits[0].details.includes(
      'فاتورة شراء رقم ' + buy3.purchaseId),
    priceAudits[0] && priceAudits[0].details);
  eq('audit actor is the receiving cashier',
    priceAudits[0] && priceAudits[0].user_id, shift.id);
  eq('audit entity is the medicine',
    priceAudits[0] && priceAudits[0].entity_id, med.id);

  // الشراء التالي بنفس السعر الجديد 3: صار هو «آخر سعر»
  // فلا تدقيق جديد.
  const buy4 = await purchase([
    { batch: 'P4', purchasePrice: 3, sellingPrice: 20 }
  ]);
  check('repeat at new price completes',
    Number.isInteger(buy4.purchaseId), JSON.stringify(buy4));
  eq('repeat at new price: no new audit',
    auditRows('medicine_purchase_price_change').length, 1);

  // تغيير سعر البيع وسعر الشراء معًا: التدقيقان يشتغلان.
  const buy5 = await purchase([
    { batch: 'P5', purchasePrice: 3.25, sellingPrice: 25 }
  ]);
  check('both-prices purchase completes',
    Number.isInteger(buy5.purchaseId), JSON.stringify(buy5));
  eq('selling-price audit still fires',
    auditRows('medicine_price_change').length, 1);
  check('selling audit old/new/invoice',
    auditRows('medicine_price_change')[0].details.includes('من 20') &&
    auditRows('medicine_price_change')[0].details.includes('إلى 25'));
  eq('purchase-price audit fires alongside',
    auditRows('medicine_purchase_price_change').length, 2);
  check('second purchase audit is 3 -> 3.25',
    auditRows('medicine_purchase_price_change')[1].details
      .includes('من 3') &&
    auditRows('medicine_purchase_price_change')[1].details
      .includes('إلى 3.25'));

  // سطرا نفس الدواء في فاتورة واحدة: كلاهما يقارن بآخر سعر
  // قبل الفاتورة (3.25)، لا ببعضهما — فسطر بسعر 3.25 نفسه
  // لا يُدوَّن ولو سبقه في نفس الفاتورة سطر بـ4.
  const buy6 = await purchase([
    { batch: 'P6a', purchasePrice: 4, sellingPrice: 25 },
    { batch: 'P6b', purchasePrice: 3.25, sellingPrice: 25 }
  ]);
  check('two-line same-medicine purchase completes',
    Number.isInteger(buy6.purchaseId), JSON.stringify(buy6));
  const auditsAfter6 = auditRows('medicine_purchase_price_change');
  eq('only the differing line audited', auditsAfter6.length, 3);
  check('two-line audit compares to pre-invoice price',
    auditsAfter6[2].details.includes('من 3.25') &&
    auditsAfter6[2].details.includes('إلى 4'));

  // سعر شراء بأكثر من خانتين عشريتين يُرفض ولا يُقرَّب
  // صامتًا (جزء المحاسبين 4، 2.19.10): 3.254 كانت
  // تُقرَّب 3.25 وتطابق آخر سعر؛ الآن رفض بلا تدقيق
  // وهمي ولا حركة درج.
  const buy7 = await purchase([
    { batch: 'P7', purchasePrice: 3.254, sellingPrice: 25 }
  ]);
  expectError('sub-piaster purchase rejected', buy7,
    'خانتين عشريتين');
  eq('sub-piaster rejection: no phantom audit',
    auditRows('medicine_purchase_price_change').length, 3);

  // ===== (2) وسيلة دفع سداد الآجل =====
  asUser(owner);
  const customer = await call('customers:add', {
    name: 'عميل المرحلة 30', phone: '01000000031'
  });
  check('customer seeded', Number.isInteger(customer.id),
    JSON.stringify(customer));

  // بيع آجل بالكامل 25 (سعر البيع الحالي) + بيع محفظة 25
  // حتى يكون لسطر تسوية المحفظة بيعٌ ينضم إليه التحصيل.
  asUser(shift);
  const creditSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1 }],
    customerId: customer.id,
    paidDeferred: 25
  });
  check('credit sale completes',
    Number.isInteger(creditSale.saleId), JSON.stringify(creditSale));
  const walletSale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1 }],
    paidWallet: 25
  });
  check('wallet sale completes',
    Number.isInteger(walletSale.saleId), JSON.stringify(walletSale));

  const drawerInBefore = cashboxSum('customer_payment', 'in');
  eq('no repayment drawer inflow yet', drawerInBefore, 0);

  // سداد محفظة 500؟ الدين 25 فقط — السداد أكبر من الدين
  // مسموح تاريخيًا (رصيد سالب) لكن نبقى واقعيين: نسدد 10
  // محفظة، 5 إنستا باي، 4 فيزا، 6 كاش = الدين كله 25.
  const payWallet = await call('customers:recordPayment', {
    customerId: customer.id, amount: 10, paymentMethod: 'wallet'
  });
  check('wallet repayment recorded',
    payWallet.success === true, JSON.stringify(payWallet));
  check('wallet repayment returns its method',
    payWallet.paymentMethod === 'wallet', payWallet.paymentMethod);
  eq('wallet repayment does not touch drawer',
    cashboxSum('customer_payment', 'in'), 0);

  const payInsta = await call('customers:recordPayment', {
    customerId: customer.id, amount: 5, paymentMethod: 'instapay'
  });
  check('instapay repayment recorded', payInsta.success === true,
    JSON.stringify(payInsta));
  eq('instapay repayment does not touch drawer',
    cashboxSum('customer_payment', 'in'), 0);

  const payCard = await call('customers:recordPayment', {
    customerId: customer.id, amount: 4, paymentMethod: 'card'
  });
  check('card repayment recorded', payCard.success === true,
    JSON.stringify(payCard));
  eq('card repayment does not touch drawer',
    cashboxSum('customer_payment', 'in'), 0);

  const payCash = await call('customers:recordPayment', {
    customerId: customer.id, amount: 5, paymentMethod: 'cash'
  });
  check('cash repayment recorded', payCash.success === true,
    JSON.stringify(payCash));
  eq('cash repayment enters drawer exactly',
    cashboxSum('customer_payment', 'in'), 5);

  // غياب الوسيلة = كاش كما كان قبل 2.7.1 حرفيًا.
  const payDefault = await call('customers:recordPayment', {
    customerId: customer.id, amount: 1
  });
  check('method-less repayment recorded',
    payDefault.success === true, JSON.stringify(payDefault));
  check('method-less repayment defaults to cash',
    payDefault.paymentMethod === 'cash', payDefault.paymentMethod);
  eq('method-less repayment entered drawer',
    cashboxSum('customer_payment', 'in'), 6);

  // وسيلة غريبة تُرفض ولا تترك أثرًا.
  expectError('unknown payment method rejected',
    await call('customers:recordPayment', {
      customerId: customer.id, amount: 1, paymentMethod: 'bitcoin'
    }),
    'وسيلة دفع الدفعة غير صحيحة');
  eq('rejected repayment left drawer untouched',
    cashboxSum('customer_payment', 'in'), 6);

  // الصفوف المخزونة تحمل وسائلها.
  const storedMethods = db.prepare(
    'SELECT payment_method, amount FROM customer_payments ' +
    'WHERE customer_id = ? ORDER BY id'
  ).all(customer.id);
  check('stored methods in order',
    JSON.stringify(storedMethods.map(r => r.payment_method)) ===
      JSON.stringify(['wallet', 'instapay', 'card', 'cash', 'cash']),
    JSON.stringify(storedMethods));

  // صف قديم قبل العمود: يُدخل بلا وسيلة فيقرأ كاش افتراضيًا.
  const legacyPaymentId = Number(db.prepare(
    'INSERT INTO customer_payments (customer_id, amount, created_by) ' +
    'VALUES (?, ?, ?)'
  ).run(customer.id, 2, shift.id).lastInsertRowid);
  const legacyRow = db.prepare(
    'SELECT payment_method FROM customer_payments WHERE id = ?'
  ).get(legacyPaymentId);
  check('legacy repayment reads as cash',
    legacyRow.payment_method === 'cash', legacyRow.payment_method);

  // ملخص الوردية: سطور التسوية تجمع بيع + تحصيل، والدرج
  // المتوقع كاش فقط. مشتريات الوردية خرجت من الدرج:
  // 25+25+30+30+32.5+72.5 = 215 (شراء 3.254 مرفوض
  // بجزء المحاسبين 4 فلا يخرج من الدرج)؛ داخل الدرج:
  // تحصيل كاش 6 فقط (بيع المحفظة والآجل لا يدخلان).
  const summary = await call('reports:shiftSummary', window);
  eq('summary wallet_total = wallet sale 25 + repayment 10',
    summary.wallet_total, 35);
  eq('summary wallet_count = sale + repayment',
    summary.wallet_count, 2);
  eq('summary instapay_total = repayment only',
    summary.instapay_total, 5);
  eq('summary instapay_count', summary.instapay_count, 1);
  eq('summary card_total = repayment only', summary.card_total, 4);
  eq('summary card_count', summary.card_count, 1);
  eq('collections total all methods',
    summary.customer_payments_total, 27);
  eq('collections cash part', summary.customer_payments_cash_total, 8);
  eq('collections wallet part',
    summary.customer_payments_wallet_total, 10);
  eq('collections instapay part',
    summary.customer_payments_instapay_total, 5);
  eq('collections card part', summary.customer_payments_card_total, 4);
  eq('collections split sums to total',
    summary.customer_payments_cash_total +
      summary.customer_payments_card_total +
      summary.customer_payments_wallet_total +
      summary.customer_payments_instapay_total,
    summary.customer_payments_total);
  eq('expected drawer counts cash only (6 in - 215 purchases out)',
    summary.expected_drawer_net, -209);

  // كشف العميل: كل دفعة بوسيلتها، والرصيد نقص بالكل.
  const statement = await call('customers:getStatement', {
    customerId: customer.id
  });
  const paymentEntries = statement.entries
    .filter(entry => entry.type === 'payment');
  check('statement payment methods in order',
    JSON.stringify(paymentEntries.map(e => e.payment_method)) ===
      JSON.stringify(
        ['wallet', 'instapay', 'card', 'cash', 'cash', 'cash']),
    JSON.stringify(paymentEntries.map(e => e.payment_method)));
  // 2.14.11: لا رصيد دائن للعميل — الكشف لا ينزل تحت الصفر.
  eq('statement balance floored at zero (no customer credit)',
    statement.balance, 0);

  // التدقيق يذكر الوسيلة.
  const payAudits = auditRows('customer_payment');
  check('wallet repayment audit names the method',
    payAudits.some(row =>
      row.details.includes('بوسيلة دفع: محفظة إلكترونية')),
    JSON.stringify(payAudits.map(r => r.details)));
  check('instapay repayment audit names the method',
    payAudits.some(row =>
      row.details.includes('بوسيلة دفع: إنستا باي')));

  // تصدير Excel: عمود payment_method موجود بقيمه.
  const tables = __exports.collectExportTables(db);
  const paymentsTable = tables.find(t => t.name === 'customer_payments');
  check('export has customer_payments table', !!paymentsTable);
  const methodCol = paymentsTable.columns.indexOf('payment_method');
  check('export carries payment_method column', methodCol >= 0,
    paymentsTable.columns.join(','));
  check('export wallet value present',
    paymentsTable.rows.some(row => row[methodCol] === 'wallet'));

  // حذف دفعة محفظة: الدرج لا يُمس، ولا حركة عكس.
  const outBefore = cashboxSum('customer_payment', 'out');
  asUser(owner);
  const delWallet = await call('customers:deletePayment', {
    paymentId: payWallet.id, reason: 'خطأ إدخال'
  });
  check('wallet repayment deleted', delWallet.success === true,
    JSON.stringify(delWallet));
  eq('deleting wallet repayment: no drawer reversal',
    cashboxSum('customer_payment', 'out'), outBefore);
  eq('deleting wallet repayment: drawer inflow unchanged',
    cashboxSum('customer_payment', 'in'), 6);

  // حذف دفعة كاش: العكس يخرج من الدرج بنفس المبلغ.
  const delCash = await call('customers:deletePayment', {
    paymentId: payCash.id, reason: 'خطأ إدخال'
  });
  check('cash repayment deleted', delCash.success === true,
    JSON.stringify(delCash));
  eq('deleting cash repayment reverses drawer exactly',
    cashboxSum('customer_payment', 'out'), outBefore + 5);

  // تدقيق الحذف يفرّق بين النقدي وغير النقدي.
  const deleteAudits = auditRows('customer_payment_delete');
  check('wallet delete audit says drawer untouched',
    deleteAudits.some(row =>
      row.details.includes('محفظة إلكترونية') &&
      row.details.includes('لم تمس الخزينة')),
    JSON.stringify(deleteAudits.map(r => r.details)));
  check('cash delete audit says reversal happened',
    deleteAudits.some(row =>
      row.details.includes('بوسيلة دفع: كاش') &&
      row.details.includes('عُكست حركتها في الخزينة')));

  // بعد الحذفين: سطر تسوية المحفظة رجع لبيعها وحده.
  asUser(shift);
  const summary2 = await call('reports:shiftSummary', window);
  eq('wallet line back to sale only after repayment deletion',
    summary2.wallet_total, 25);
  eq('wallet count back to sale only', summary2.wallet_count, 1);
  eq('expected drawer after cash reversal (1 in - 215 out)',
    summary2.expected_drawer_net, -214);

  console.log('RESULT checks=' + checks + ' failures=' + failures);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.log('DRIVER ERROR: ' + (error && error.stack || error));
  console.log('RESULT checks=' + checks + ' failures=' + (failures + 1));
  process.exit(1);
});
