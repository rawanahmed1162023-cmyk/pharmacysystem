'use strict';

// =============================================================
// المرحلة 29 (الإصدار 2.7.0): دفعة تعديلات المالك
// 2026-12-10 — بطارية Node بالـ Handlers الحقيقية من
// index.js وقاعدة database.js الحقيقية:
// (2) وسيلتا المحفظة وإنستا باي: تقسيم خمس وسائل بقروش
//     دقيقة، استبعاد الدرج، سطور ملخص الوردية، استرداد
//     مرتجع متناسب على المكونات الخمسة ومخزون، صفوف
//     قديمة، فلاتر وسيلة الدفع (دالة الواجهة نفسها
//     مستخرجة)، وقاعدة الإكمال التلقائي للباقي (دوال
//     الواجهة نفسها مستخرجة مع DOM وهمي).
// (3) رسالة نقص المخزون: المتاح فقط بلا مطلوب.
// (4) تقفيل فترة ماضية منسية: متوقع مضبوط، رفض التداخل،
//     البائع يقفّل ورديته، المالك يرى السجل، والتقفيل
//     الطبيعي كما هو.
// (5) تأكيد الخروج في العملية الرئيسية: إلغاء يبقي كل
//     شيء، تأكيد يكمل، سلة مفتوحة بخيارين مسمّيين،
//     وإغلاق داخلي يتجاوز التأكيد.
// (6) أعمار ديون لكل دين: FIFO بدفعات جزئية، عميل في
//     أكثر من خانة، مجموع الخانات = المستحق بالضبط،
//     وديون مفتوحة مفصلة في الكشف.
// (7) دفتر الملاحظات: إضافة/إنجاز/حذف، عدد الرئيسية،
//     صلاحيات صاحب الملاحظة أو المالك، تدقيق الحذف،
//     وبقاء المنجزة للمالك.
// هيكل الـ harness منسوخ من المرحلة 28 كما هو.
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(
  path.join(REPO, 'index.html'), 'utf8'
);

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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase29-'));
const exportPath = path.join(tempDir, 'export.xlsx');

const handlers = {};
const ipcListeners = {};
let dialogResponse = 0;
let lastDialogOptions = null;

const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.7.0-test' },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; },
    on: (channel, fn) => { ipcListeners[channel] = fn; }
  },
  BrowserWindow: function () {},
  dialog: {
    showSaveDialog: async () => ({ canceled: false, filePath: exportPath }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [tempDir] }),
    showMessageBox: async (win, options) => {
      lastDialogOptions = options;
      return { response: dialogResponse };
    }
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
  sliceBetween('let rendererCartCount', '// نسخة واحدة فقط') +
  sliceBetween('function hashPassword', 'let currentUser') +
  sliceBetween('let currentUser', 'const insertAudit') +
  sliceBetween('const insertCashbox', '// ===== المرحلة 3أ') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function validateStripDefinition', 'function importMedicineRows') +
  sliceBetween('function periodFilter', "ipcMain.handle('purchases:complete'") +
  sliceBetween('// ===== تهيئة النسخ والطوارئ قبل بدء التشغيل =====',
    '// ===== نهاية تهيئة النسخ والطوارئ قبل بدء التشغيل =====') +
  sliceBetween('function backupsDir()', "ipcMain.handle('data:exportAll'") +
  licenseRegion +
  sliceBetween('const SETTINGS_KEYS', "ipcMain.handle('printers:list'") +
  sliceBetween("ipcMain.handle('medicines:getAll'", "ipcMain.handle('medicines:import'") +
  sliceHandler('auth:login') +
  sliceBetween("ipcMain.handle('auth:logout'", 'const LICENSE_PUBLIC_KEY_PEM') +
  sliceHandler('sales:complete') +
  sliceHandler('sales:return') +
  sliceHandler('sales:getAll') +
  sliceHandler('sales:getById') +
  sliceHandler('reports:getProfit') +
  sliceBetween('function allocateCustomerOpenDebts', "ipcMain.handle('customers:getAll'") +
  sliceHandler('customers:getAll') +
  sliceBetween('function normalizePhoneForCompare', "ipcMain.handle('customers:add'") +
  sliceHandler('customers:add') +
  sliceHandler('customers:getStatement') +
  sliceHandler('customers:recordPayment') +
  // عنوان المرحلة 3ب انتقل لرأس الملف مع ثوابت النسخ؛ نهاية
  // قسم الملاحظات الآن تعليق التهيئة قبل backupsDir.
  sliceBetween("ipcMain.handle('notes:list'",
    '// ثوابت النسخ الاحتياطي وDatabase معرّفة قبل app.whenReady');

const exported = {};
const __exports = exported;
eval(
  combined +
  '\n;__exports.setCurrentUser = (u) => { currentUser = u; };' +
  '\n__exports.getCurrentUser = () => currentUser;' +
  '\n__exports.hashPassword = hashPassword;' +
  '\n__exports.handleWindowCloseRequest = handleWindowCloseRequest;' +
  '\n__exports.getCartCount = () => rendererCartCount;' +
  '\n__exports.setInternalQuit = (v) => { internalQuit = v; };' +
  '\n__exports.isExitConfirmed = () => exitConfirmed;'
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
const shift2 = seedUser('shift2', 'وردية مسائية', 'evening', 'shiftpass123');

function asUser(user) {
  __exports.setCurrentUser(user ? { ...user } : null);
}

function addBatch(medicineId, number, quantity, purchasePrice, expiry) {
  return Number(db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, ?, ?, ?, ?)'
  ).run(medicineId, number, quantity, purchasePrice, 0, expiry).lastInsertRowid);
}

function saleItemIdOf(saleId) {
  return db.prepare(
    'SELECT id FROM sale_items WHERE sale_id = ? ORDER BY id LIMIT 1'
  ).get(saleId).id;
}

function cashboxSum(source, direction) {
  return db.prepare(
    'SELECT COALESCE(SUM(amount), 0) AS total FROM cashbox_transactions ' +
    'WHERE source = ? AND direction = ?'
  ).get(source, direction).total;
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
  const med = await call('medicines:add', {
    name: 'Phase29Med', selling_price: 100, min_stock: 0
  });
  check('medicine seeded', Number.isInteger(med.id), JSON.stringify(med));
  addBatch(med.id, 'B1', 1000, 80, '2030-01-01');

  const customer = await call('customers:add', {
    name: 'عميل المرحلة 29', phone: '01000000029'
  });
  check('customer seeded', Number.isInteger(customer.id),
    JSON.stringify(customer));

  // ===== (2) تقسيم خمس وسائل =====
  asUser(shift);
  const sale5 = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1 }],
    customerId: customer.id,
    paidCash: 20, paidCard: 30, paidWallet: 25,
    paidInstapay: 15, paidDeferred: 10
  });
  check('five-bucket sale completes', Number.isInteger(sale5.saleId),
    JSON.stringify(sale5));
  eq('result paidWallet', sale5.paidWallet, 25);
  eq('result paidInstapay', sale5.paidInstapay, 15);

  const sale5Row = db.prepare(
    'SELECT * FROM sales WHERE id = ?'
  ).get(sale5.saleId);
  eq('stored paid_cash', sale5Row.paid_cash, 20);
  eq('stored paid_card', sale5Row.paid_card, 30);
  eq('stored paid_wallet', sale5Row.paid_wallet, 25);
  eq('stored paid_instapay', sale5Row.paid_instapay, 15);
  eq('stored deferred_amount', sale5Row.deferred_amount, 10);
  eq('five components sum to net exactly',
    sale5Row.paid_cash + sale5Row.paid_card + sale5Row.paid_wallet +
      sale5Row.paid_instapay + sale5Row.deferred_amount,
    sale5Row.total);
  eq('drawer received cash component only',
    cashboxSum('sale', 'in'), 20);

  // محفظة فقط: لا نقد درج إطلاقًا
  const saleWalletOnly = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1 }],
    paidWallet: 100
  });
  check('wallet-only sale completes',
    Number.isInteger(saleWalletOnly.saleId),
    JSON.stringify(saleWalletOnly));
  eq('wallet-only paid_cash is zero', saleWalletOnly.paidCash, 0);
  eq('drawer unchanged by wallet-only sale',
    cashboxSum('sale', 'in'), 20);

  // إنستا باي فقط
  const saleInstaOnly = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1 }],
    paidInstapay: 100
  });
  check('instapay-only sale completes',
    Number.isInteger(saleInstaOnly.saleId),
    JSON.stringify(saleInstaOnly));
  eq('drawer unchanged by instapay-only sale',
    cashboxSum('sale', 'in'), 20);

  // تثبيت القرش: 33.33×3 = 99.99 داخل السماحية، الكاش يمتص
  const salePin = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1 }],
    paidCash: 33.33, paidCard: 33.33, paidWallet: 33.33
  });
  check('pinning sale completes', Number.isInteger(salePin.saleId),
    JSON.stringify(salePin));
  eq('cash absorbs the piaster', salePin.paidCash, 33.34);
  eq('pinned components sum to net',
    salePin.paidCash + salePin.paidCard + salePin.paidWallet, 100);

  // رفض مجموع لا يساوي الصافي وقيمة سالبة
  expectError('split not summing to net is rejected',
    await call('sales:complete', {
      items: [{ id: med.id, quantity: 1 }],
      paidCash: 10, paidWallet: 10
    }),
    'مجموع المدفوع بكل وسائل الدفع');
  expectError('negative wallet component is rejected',
    await call('sales:complete', {
      items: [{ id: med.id, quantity: 1 }],
      paidCash: 110, paidWallet: -10
    }),
    'بيانات الدفع غير صحيحة');

  // صف قديم قبل تقسيم الدفع: paid_cash فارغ والباقي صفر
  const legacyId = Number(db.prepare(
    'INSERT INTO sales (total, created_by) VALUES (50, ?)'
  ).run(shift.id).lastInsertRowid);
  const legacyRow = db.prepare(
    'SELECT paid_cash, paid_card, paid_wallet, paid_instapay ' +
    'FROM sales WHERE id = ?'
  ).get(legacyId);
  check('legacy row paid_cash is NULL', legacyRow.paid_cash === null);
  eq('legacy paid_wallet defaults zero', legacyRow.paid_wallet, 0);
  eq('legacy paid_instapay defaults zero', legacyRow.paid_instapay, 0);

  // ملخص الوردية: سطور المحفظة وإنستا باي بالمبلغ والعدد،
  // والمتوقع كاش فقط (20 + 33.34 من بيع التثبيت)
  const summary = await call('reports:shiftSummary', window);
  eq('summary wallet_total', summary.wallet_total, 158.33);
  eq('summary wallet_count', summary.wallet_count, 3);
  eq('summary instapay_total', summary.instapay_total, 115);
  eq('summary instapay_count', summary.instapay_count, 2);
  eq('summary card_total', summary.card_total, 63.33);
  eq('expected drawer is cash only',
    summary.expected_drawer_net, 53.34);

  // تقرير الأرباح يشمل الوسيلتين
  asUser(owner);
  const profit = await call('reports:getProfit', 'all');
  eq('profit total_wallet', profit.total_wallet, 158.33);
  eq('profit total_instapay', profit.total_instapay, 115);

  // سجل الفواتير والفاتورة المفردة يحملان الوسيلتين
  const history = await call('sales:getAll');
  const historyRow = history.find(row => row.id === sale5.saleId);
  eq('history paid_wallet', historyRow.paid_wallet, 25);
  eq('history paid_instapay', historyRow.paid_instapay, 15);
  const byId = await call('sales:getById', sale5.saleId);
  eq('getById paid_wallet', byId.paid_wallet, 25);
  eq('getById paid_instapay', byId.paid_instapay, 15);

  // ===== (2) مرتجع على فاتورة خمس وسائل =====
  // بيع بعلبتين (200) بنفس نسب الوسائل، إرجاع علبة واحدة
  // (100): الاسترداد يتقسم بنفس النسب بالضبط.
  asUser(shift);
  const sale200 = await call('sales:complete', {
    items: [{ id: med.id, quantity: 2 }],
    customerId: customer.id,
    paidCash: 40, paidCard: 60, paidWallet: 50,
    paidInstapay: 30, paidDeferred: 20
  });
  check('two-box five-bucket sale completes',
    Number.isInteger(sale200.saleId), JSON.stringify(sale200));

  const cashInBeforeReturn = cashboxSum('sale', 'in');
  const ret = await call('sales:return', {
    saleId: sale200.saleId,
    reason: 'مرتجع اختبار المرحلة 29',
    items: [{ saleItemId: saleItemIdOf(sale200.saleId), quantity: 1 }]
  });
  check('return completes', ret.success === true,
    JSON.stringify(ret).slice(0, 240));
  eq('return totalRefund', ret.totalRefund, 100);
  eq('return cashRefund is cash share only', ret.cashRefund, 20);
  eq('return cardRefund', ret.cardRefund, 30);
  eq('return walletRefund', ret.walletRefund, 25);
  eq('return instapayRefund', ret.instapayRefund, 15);
  eq('return deferredRefund', ret.deferredRefund, 10);
  eq('refund components sum to total',
    ret.cashRefund + ret.cardRefund + ret.walletRefund +
      ret.instapayRefund + ret.deferredRefund,
    ret.totalRefund);
  eq('drawer lost cash component only',
    cashboxSum('sale_return', 'out'), 20);
  eq('sale cash-in untouched by return',
    cashboxSum('sale', 'in'), cashInBeforeReturn);

  const returnRow = db.prepare(
    'SELECT * FROM sale_returns WHERE id = ?'
  ).get(ret.returnId);
  eq('stored wallet_refund', returnRow.wallet_refund, 25);
  eq('stored instapay_refund', returnRow.instapay_refund, 15);
  eq('stored refund components sum to total_refund',
    returnRow.cash_refund + returnRow.card_refund +
      returnRow.wallet_refund + returnRow.instapay_refund +
      returnRow.deferred_credit,
    returnRow.total_refund);

  // مرتجع ثانٍ يكمل الفاتورة: التراكمي يغلق على المكونات
  const ret2 = await call('sales:return', {
    saleId: sale200.saleId,
    reason: 'إكمال مرتجع المرحلة 29',
    items: [{ saleItemId: saleItemIdOf(sale200.saleId), quantity: 1 }]
  });
  check('second return completes', ret2.success === true,
    JSON.stringify(ret2).slice(0, 240));
  eq('cumulative wallet refund closes at original wallet part',
    ret.walletRefund + ret2.walletRefund, 50);
  eq('cumulative instapay refund closes at original part',
    ret.instapayRefund + ret2.instapayRefund, 30);
  eq('cumulative cash refund closes at original cash part',
    ret.cashRefund + ret2.cashRefund, 40);

  // ===== (3) رسالة نقص المخزون: المتاح فقط =====
  const shortage = await call('sales:complete', {
    items: [{ id: med.id, quantity: 100000 }]
  });
  check('shortage sale is refused', shortage.success === false,
    JSON.stringify(shortage).slice(0, 200));
  check('shortage message names medicine and available only',
    /^المتاح من «Phase29Med»: \d+ علبة\.$/.test(shortage.message || ''),
    shortage.message);
  check('shortage message has no requested/shortfall text',
    !(shortage.message || '').includes('المطلوب') &&
      !(shortage.message || '').includes('غير كافية'),
    shortage.message);

  // ===== (4) تقفيل فترة ماضية منسية =====
  // حركات درج مؤرخة أمس للوردية الأولى، وحركة اليوم.
  const dayMs = 86400000;
  const todayStart = new Date(
    nowLocal.getFullYear(), nowLocal.getMonth(), nowLocal.getDate()
  );
  const yesterdayStart = new Date(todayStart.getTime() - dayMs);
  const sqlTime = (date) =>
    date.toISOString().slice(0, 19).replace('T', ' ');

  const insertMovement = db.prepare(
    'INSERT INTO cashbox_transactions ' +
    '(direction, source, amount, created_by, created_at) ' +
    'VALUES (?, ?, ?, ?, ?)'
  );
  insertMovement.run('in', 'sale', 500, shift.id,
    sqlTime(new Date(yesterdayStart.getTime() + 10 * 3600e3)));
  insertMovement.run('out', 'sale_return', 50, shift.id,
    sqlTime(new Date(yesterdayStart.getTime() + 12 * 3600e3)));
  // حركة اليوم بوقت مضمون أنه مضى: المنتج يقصّ نهاية
  // الفترة عند «الآن» (لا تقفيل لزمن لم يأتِ)، فحركة مؤرخة
  // 01:00 كانت تخرج من المتوقع لو شُغّلت البطارية قبل
  // الواحدة فجرًا — عيب افتراض توقيت في الاختبار لا المنتج.
  insertMovement.run('in', 'sale', 200, shift.id,
    sqlTime(new Date(Math.max(
      todayStart.getTime(), Date.now() - 60000))));

  // ترتيب المعرّفات في الإنتاج هو ترتيب التسجيل نفسه:
  // الحركات تُختم لحظة وقوعها ولا تُؤرَّخ بأثر رجعي، فحركة
  // أمس معرّفها أصغر من حركة اليوم دائمًا، وسلسلة القطع
  // بالمعرّف (1ج) مبنية على ذلك. إدخال حركات أمس هنا بعد
  // مبيعات اليوم يقلب الترتيب استحالةً إنتاجية، فنعيد ترقيم
  // المعرّفات بترتيب created_at محاكاةً للتسجيل الحقيقي.
  const movementIds = db.prepare(
    'SELECT id FROM cashbox_transactions ' +
    'ORDER BY created_at ASC, id ASC'
  ).all().map(row => row.id);
  db.exec('UPDATE cashbox_transactions SET id = id + 100000');
  movementIds.forEach((oldId, index) => {
    db.prepare('UPDATE cashbox_transactions SET id = ? WHERE id = ?')
      .run(index + 1, oldId + 100000);
  });

  // البائع نفسه يقفّل وردية أمس المنسية تاني يوم
  asUser(shift);
  const lateClosing = await call('reports:closeShift', {
    counted: 440,
    from: yesterdayStart.toISOString(),
    to: todayStart.toISOString()
  });
  check('seller closes his own forgotten shift',
    Number.isInteger(lateClosing.id), JSON.stringify(lateClosing));
  eq('past-period expected is exact for that window',
    lateClosing.expected, 450);
  eq('past-period variance', lateClosing.variance, -10);
  eq('closing recorded under the period user',
    lateClosing.user_id, shift.id);

  // نفس الفترة تاني = تداخل مرفوض، وتداخل جزئي مرفوض
  expectError('closing the same period twice is refused',
    await call('reports:closeShift', {
      counted: 450,
      from: yesterdayStart.toISOString(),
      to: todayStart.toISOString()
    }),
    'متداخلة مع تقفيل مسجل');
  expectError('partially overlapping period is refused',
    await call('reports:closeShift', {
      counted: 450,
      from: new Date(yesterdayStart.getTime() + 12 * 3600e3)
        .toISOString(),
      to: new Date(todayStart.getTime() + 12 * 3600e3).toISOString()
    }),
    'متداخلة مع تقفيل مسجل');

  // فترة ملاصقة تبدأ من نهاية السابقة بالضبط: مسموحة
  const adjacent = await call('reports:closeShift', {
    counted: 693.34,
    from: todayStart.toISOString(),
    to: new Date(Date.now() + 3600e3).toISOString()
  });
  check('adjacent period closing is allowed',
    Number.isInteger(adjacent.id), JSON.stringify(adjacent));
  // متوقع اليوم تكاملي (2.14.4): معدود تقفيل أمس (440) +
  // صافي كاش اليوم (20 + 33.34 + 40 + 200 − 20 − 20 =
  // 253.34) = 693.34 — الفكة الباقية لا تصنع فرقًا وهميًا.
  eq('adjacent opening is yesterday counted',
    adjacent.opening, 440);
  eq('adjacent expected is cumulative drawer total',
    adjacent.expected, 693.34);
  eq('adjacent variance is zero', adjacent.variance, 0);

  // منع التداخل عالمي (1د معتمد): وردية ثانية لا تقفّل
  // الفترة نفسها ولو أرسلت userId غيرها — الدرج واحد
  // ونفس الفلوس ما تتقفلش مرتين.
  asUser(shift2);
  expectError('second user closing same period is refused globally',
    await call('reports:closeShift', {
      counted: 450,
      userId: owner.id,
      from: yesterdayStart.toISOString(),
      to: todayStart.toISOString()
    }),
    'متداخلة مع تقفيل مسجل');

  // حساب وردية يرسل userId غيره في فترة حرة: يُجبر على نفسه
  const threeDaysAgo = new Date(yesterdayStart.getTime() - 2 * dayMs);
  insertMovement.run('in', 'sale', 120, shift2.id,
    sqlTime(new Date(threeDaysAgo.getTime() + 9 * 3600e3)));
  const forced = await call('reports:closeShift', {
    counted: 120,
    userId: owner.id,
    from: threeDaysAgo.toISOString(),
    to: new Date(yesterdayStart.getTime() - dayMs).toISOString()
  });
  check('shift closing is self-forced',
    Number.isInteger(forced.id) && forced.user_id === shift2.id,
    JSON.stringify(forced));
  eq('shift2 past expected is drawer window net',
    forced.expected, 120);

  // المالك يقفّل فترة ماضية لحساب وردية: السجل باسم صاحب
  // الفترة والتدقيق باسم المالك المنفّذ
  asUser(owner);
  const twoDaysAgo = new Date(yesterdayStart.getTime() - dayMs);
  insertMovement.run('in', 'sale', 300, shift2.id,
    sqlTime(new Date(twoDaysAgo.getTime() + 9 * 3600e3)));
  const ownerClosing = await call('reports:closeShift', {
    counted: 420,
    userId: shift2.id,
    from: twoDaysAgo.toISOString(),
    to: yesterdayStart.toISOString()
  });
  check('owner closes a past period for a shift account',
    Number.isInteger(ownerClosing.id), JSON.stringify(ownerClosing));
  // تكاملي: معدود تقفيل shift2 السابق الملاصق (120) +
  // صافي نافذة اليومين الماضيين (300) = 420.
  eq('owner closing expected', ownerClosing.expected, 420);
  eq('owner closing recorded under shift2',
    ownerClosing.user_id, shift2.id);

  const closingAudit = db.prepare(
    "SELECT user_id, details FROM audit_log " +
    "WHERE action = 'shift_close' AND entity_id = ?"
  ).get(ownerClosing.id);
  eq('closing audit actor is the owner who performed it',
    closingAudit.user_id, owner.id);
  check('closing audit names the period owner',
    (closingAudit.details || '').includes('لحساب'),
    closingAudit.details);

  // سجل التقفيلات: المالك يرى الكل، الوردية ترى نفسها بس
  const ownerRegister = await call('reports:getShiftClosings', {});
  check('owner register sees the late closing',
    ownerRegister.some(row => row.id === lateClosing.id));
  check('owner register sees owner-performed closing',
    ownerRegister.some(row => row.id === ownerClosing.id));
  asUser(shift);
  const shiftRegister = await call('reports:getShiftClosings', {});
  check('shift register sees own closings only',
    shiftRegister.length > 0 &&
      shiftRegister.every(row => row.user_id === shift.id),
    JSON.stringify(shiftRegister.map(r => r.user_id)));

  // التقفيل الطبيعي في وقته كما هو (بلا نهاية مرسلة):
  // يبدأ من حيث انتهى التقفيل الملاصق، فلا تداخل عالميًا.
  asUser(owner);
  const normalClosing = await call('reports:closeShift', {
    counted: 693.34,
    from: adjacent.to
  });
  check('normal in-time closing still works',
    Number.isInteger(normalClosing.id),
    JSON.stringify(normalClosing));
  check('normal closing ends at about now',
    Math.abs(Date.now() - new Date(normalClosing.to).getTime()) <
      120e3,
    normalClosing.to);

  // ===== (6) أعمار ديون لكل دين على حدة =====
  asUser(owner);
  const debtor = await call('customers:add', {
    name: 'عميل ديون المرحلة 29', phone: '01000000030'
  });
  check('debtor seeded', Number.isInteger(debtor.id),
    JSON.stringify(debtor));

  const insertDebt = db.prepare(
    'INSERT INTO sales (total, customer_id, deferred_amount, ' +
    'paid_cash, created_at) VALUES (?, ?, ?, 0, ?)'
  );
  const debtA = Number(insertDebt.run(100, debtor.id, 100,
    sqlTime(new Date(Date.now() - 70 * dayMs))).lastInsertRowid);
  const debtB = Number(insertDebt.run(100, debtor.id, 100,
    sqlTime(new Date(Date.now() - 40 * dayMs))).lastInsertRowid);
  const debtC = Number(insertDebt.run(100, debtor.id, 100,
    sqlTime(new Date(Date.now() - 5 * dayMs))).lastInsertRowid);

  // دفعة 150 تسدد الأقدم كله (70 يوم) ونص اللي بعده
  // (40 يوم) فيبقى نصه بتاريخه هو في خانة أكثر من 30
  const payment = await call('customers:recordPayment', {
    customerId: debtor.id, amount: 150
  });
  check('partial payment recorded', payment.success === true,
    JSON.stringify(payment));

  const customers = await call('customers:getAll');
  const debtorRow = customers.find(row => row.id === debtor.id);
  eq('debtor balance', debtorRow.balance, 150);
  eq('aging current bucket (5-day debt)', debtorRow.aging_current, 100);
  eq('aging over30 bucket (40-day remainder)',
    debtorRow.aging_over30, 50);
  eq('aging over60 bucket empty after FIFO settlement',
    debtorRow.aging_over60, 0);
  eq('buckets sum exactly to balance',
    debtorRow.aging_current + debtorRow.aging_over30 +
      debtorRow.aging_over60,
    debtorRow.balance);
  eq('open debts count', debtorRow.open_debts_count, 2);
  check('oldest open debt is the 40-day invoice',
    (debtorRow.oldest_open_debt_at || '').startsWith(
      sqlTime(new Date(Date.now() - 40 * dayMs)).slice(0, 10)),
    debtorRow.oldest_open_debt_at);

  const statement = await call('customers:getStatement', {
    customerId: debtor.id
  });
  eq('statement balance', statement.balance, 150);
  eq('statement open debts listed individually',
    statement.open_debts.length, 2);
  eq('oldest open debt is invoice B remainder',
    statement.open_debts[0].sale_id, debtB);
  eq('invoice B remainder amount', statement.open_debts[0].amount, 50);
  check('invoice B age is about 40 days',
    statement.open_debts[0].age_days >= 39 &&
      statement.open_debts[0].age_days <= 41,
    statement.open_debts[0].age_days);
  check('invoice B bucket',
    statement.open_debts[0].bucket === 'over30',
    statement.open_debts[0].bucket);
  eq('invoice C remainder amount', statement.open_debts[1].amount, 100);
  check('invoice C bucket',
    statement.open_debts[1].bucket === 'current',
    statement.open_debts[1].bucket);
  eq('open debts sum to statement balance',
    statement.open_debts.reduce((sum, d) => sum + d.amount, 0),
    statement.balance);

  // عميل يمتد على الخانات الثلاث + تخفيض مرتجع ينقص دين
  // فاتورته نفسها: دين 80 من 65 يوم عليه تخفيض مرتجع 30
  // فيبقى 50 في أكثر من 60، ودين 60 من 35 يوم، ودين 40
  // من يومين — بلا دفعات.
  const debtor2 = await call('customers:add', {
    name: 'عميل ثلاث خانات', phone: '01000000031'
  });
  const debtD = Number(insertDebt.run(80, debtor2.id, 80,
    sqlTime(new Date(Date.now() - 65 * dayMs))).lastInsertRowid);
  insertDebt.run(60, debtor2.id, 60,
    sqlTime(new Date(Date.now() - 35 * dayMs)));
  insertDebt.run(40, debtor2.id, 40,
    sqlTime(new Date(Date.now() - 2 * dayMs)));
  db.prepare(
    'INSERT INTO sale_returns (sale_id, total_refund, ' +
    'cash_refund, card_refund, deferred_credit) ' +
    'VALUES (?, 30, 0, 0, 30)'
  ).run(debtD);

  const customers2 = await call('customers:getAll');
  const debtor2Row = customers2.find(row => row.id === debtor2.id);
  eq('three-bucket balance', debtor2Row.balance, 150);
  eq('three-bucket current', debtor2Row.aging_current, 40);
  eq('three-bucket over30', debtor2Row.aging_over30, 60);
  eq('three-bucket over60 after return credit',
    debtor2Row.aging_over60, 50);
  eq('three buckets sum exactly to balance',
    debtor2Row.aging_current + debtor2Row.aging_over30 +
      debtor2Row.aging_over60,
    debtor2Row.balance);

  // مجموع خانات كل العملاء = إجمالي المستحق بالضبط
  const totals = customers2.reduce((acc, row) => {
    if (row.balance > 0) {
      acc.balance += Math.round(row.balance * 100);
      acc.buckets += Math.round(
        (row.aging_current + row.aging_over30 +
          row.aging_over60) * 100
      );
    }
    return acc;
  }, { balance: 0, buckets: 0 });
  eq('all customers buckets reconcile to total outstanding',
    totals.buckets, totals.balance);

  // ===== (7) دفتر ملاحظات الورديات =====
  asUser(shift);
  const note1 = await call('notes:add', {
    text: 'دواء كذا ناقص — اطلبه من المورد'
  });
  check('shift adds a note', Number.isInteger(note1.id),
    JSON.stringify(note1));
  const note2 = await call('notes:add', {
    text: 'عميل هيعدي يستلم طلبه بالليل'
  });
  check('second note added', Number.isInteger(note2.id),
    JSON.stringify(note2));

  let notesList = await call('notes:list', {});
  eq('open notes count for home badge', notesList.open_count, 2);
  eq('notes listed newest first', notesList.notes[0].id, note2.id);
  check('note carries author name',
    notesList.notes[0].author_name === 'وردية صباحية',
    notesList.notes[0].author_name);

  expectError('empty note is refused',
    await call('notes:add', { text: '   ' }),
    'اكتب نص الملاحظة');

  // وردية تانية لا تنجز ولا تحذف ملاحظة غيرها
  asUser(shift2);
  expectError('another shift cannot complete the note',
    await call('notes:setDone', { id: note1.id }),
    'لصاحبها أو المالك');
  expectError('another shift cannot delete the note',
    await call('notes:delete', note1.id),
    'لصاحبها أو المالك');

  // صاحبها ينجزها: تختفي من المفتوحة وتبقى محفوظة
  asUser(shift);
  const doneResult = await call('notes:setDone', { id: note1.id });
  check('author completes own note', doneResult.success === true,
    JSON.stringify(doneResult));
  notesList = await call('notes:list', {});
  eq('open count drops after done', notesList.open_count, 1);
  check('done note hidden from open list',
    !notesList.notes.some(note => note.id === note1.id));

  // المالك يعرض المنجزة باسم من أنجزها
  asUser(owner);
  const ownerNotes = await call('notes:list', { includeDone: true });
  const doneNote = ownerNotes.notes.find(note => note.id === note1.id);
  check('completed note retained for owner', Boolean(doneNote));
  check('completed note names who completed it',
    doneNote && doneNote.done_by_name === 'وردية صباحية' &&
      Boolean(doneNote.done_at),
    JSON.stringify(doneNote));

  // غير المالك لا يرى المنجزة حتى لو طلبها
  asUser(shift);
  const shiftNotes = await call('notes:list', { includeDone: true });
  check('shift cannot list completed notes',
    !shiftNotes.notes.some(note => note.id === note1.id));

  // الحذف في أي وقت لصاحبها، ومدوّن في التدقيق بنصها
  const deleteResult = await call('notes:delete', note2.id);
  check('author deletes own note anytime',
    deleteResult.success === true, JSON.stringify(deleteResult));
  const deleteAudit = db.prepare(
    "SELECT user_id, details FROM audit_log " +
    "WHERE action = 'shift_note_delete' AND entity_id = ?"
  ).get(note2.id);
  check('note deletion is audit-logged',
    Boolean(deleteAudit), JSON.stringify(deleteAudit));
  eq('deletion audit actor is the deleter',
    deleteAudit.user_id, shift.id);
  check('deletion audit carries note text and author',
    (deleteAudit.details || '').includes('هيعدي يستلم') &&
      (deleteAudit.details || '').includes('وردية صباحية'),
    deleteAudit.details);

  // المالك يحذف ملاحظة غيره
  asUser(owner);
  const ownerDelete = await call('notes:delete', note1.id);
  check('owner deletes another user note',
    ownerDelete.success === true, JSON.stringify(ownerDelete));
  const finalNotes = await call('notes:list', { includeDone: true });
  eq('notebook empty at the end', finalNotes.notes.length, 0);
  eq('open count zero at the end', finalNotes.open_count, 0);

  // ===== (5) تأكيد الخروج في العملية الرئيسية =====
  const fakeWin = {
    closeCalls: 0,
    close() { this.closeCalls++; }
  };
  const fakeEvent = () => ({
    prevented: false,
    preventDefault() { this.prevented = true; }
  });
  const tick = () => new Promise(resolve => setImmediate(resolve));

  // سلة فارغة + إلغاء: لا إغلاق، والجلسة كما هي
  dialogResponse = 0;
  let event = fakeEvent();
  __exports.handleWindowCloseRequest(fakeWin, event);
  await tick();
  check('window close is intercepted for confirmation',
    event.prevented === true);
  check('empty-cart dialog message',
    lastDialogOptions.message === 'متأكد إنك هتغادر؟',
    lastDialogOptions.message);
  check('empty-cart dialog buttons',
    JSON.stringify(lastDialogOptions.buttons) ===
      JSON.stringify(['رجوع', 'إكمال الإغلاق']),
    JSON.stringify(lastDialogOptions.buttons));
  eq('cancel keeps the window open', fakeWin.closeCalls, 0);
  check('exit not confirmed after cancel',
    __exports.isExitConfirmed() === false);

  // سلة مفتوحة مبلغة من الواجهة: الرسالة تقولها صراحة
  // والخياران مسمّيان كما طلب المالك
  ipcListeners['app:cartState'](null, 3);
  eq('cart count reported to main process',
    __exports.getCartCount(), 3);
  event = fakeEvent();
  __exports.handleWindowCloseRequest(fakeWin, event);
  await tick();
  check('open-cart dialog says the cart is open',
    (lastDialogOptions.detail || '').includes('سلة') &&
      (lastDialogOptions.detail || '').includes('3'),
    lastDialogOptions.detail);
  check('open-cart dialog offers return-to-cart vs close',
    JSON.stringify(lastDialogOptions.buttons) ===
      JSON.stringify(['الرجوع للسلة', 'إكمال الإغلاق']),
    JSON.stringify(lastDialogOptions.buttons));
  eq('return-to-cart keeps the window open', fakeWin.closeCalls, 0);

  // تأكيد الإغلاق: يكمل الإغلاق الطبيعي مرة واحدة
  dialogResponse = 1;
  event = fakeEvent();
  __exports.handleWindowCloseRequest(fakeWin, event);
  await tick();
  eq('confirmed close closes the window', fakeWin.closeCalls, 1);
  check('exit confirmed flag set', __exports.isExitConfirmed() === true);

  event = fakeEvent();
  __exports.handleWindowCloseRequest(fakeWin, event);
  check('confirmed exit passes through without re-asking',
    event.prevented === false);

  // إغلاق داخلي (استعادة/إعادة تشغيل) يتجاوز التأكيد
  __exports.setInternalQuit(true);
  event = fakeEvent();
  __exports.handleWindowCloseRequest(fakeWin, event);
  check('internal quit bypasses confirmation',
    event.prevented === false);
  __exports.setInternalQuit(false);

  // ===== (2) فلاتر وسيلة الدفع — دالة الواجهة نفسها =====
  const filterFnText = (() => {
    const start = INDEX_HTML.indexOf(
      'function saleUsedPaymentMethod'
    );
    const end = INDEX_HTML.indexOf(
      'function filteredSalesHistory', start
    );
    return INDEX_HTML.slice(start, end);
  })();
  const saleUsedPaymentMethod = eval(
    filterFnText + '\n;saleUsedPaymentMethod;'
  );

  const splitSale = {
    paid_cash: 20, paid_card: 30, paid_wallet: 25,
    paid_instapay: 15, deferred_amount: 10
  };
  for (const method of
    ['cash', 'card', 'wallet', 'instapay', 'deferred']) {
    check('split invoice matches method ' + method,
      saleUsedPaymentMethod(splitSale, method) === true);
  }
  const walletSale = {
    paid_cash: 0, paid_card: 0, paid_wallet: 100,
    paid_instapay: 0, deferred_amount: 0
  };
  check('wallet invoice matches wallet filter',
    saleUsedPaymentMethod(walletSale, 'wallet') === true);
  check('wallet invoice does not match cash filter',
    saleUsedPaymentMethod(walletSale, 'cash') === false);
  check('wallet invoice does not match instapay filter',
    saleUsedPaymentMethod(walletSale, 'instapay') === false);
  const legacySale = {
    paid_cash: null, paid_card: 0, paid_wallet: 0,
    paid_instapay: 0, deferred_amount: 0
  };
  check('legacy invoice matches cash filter',
    saleUsedPaymentMethod(legacySale, 'cash') === true);
  check('legacy invoice does not match wallet filter',
    saleUsedPaymentMethod(legacySale, 'wallet') === false);

  // ===== (2) قاعدة الإكمال التلقائي — دوال الواجهة نفسها =====
  // DOM وهمي بسيط: خانات التقسيم والخصم، وسلة بصنف واحد.
  const fields = {};
  const makeField = (value) => ({
    value: value || '',
    title: '',
    classList: {
      _set: new Set(),
      add(name) { this._set.add(name); },
      remove(name) { this._set.delete(name); },
      contains(name) { return this._set.has(name); }
    }
  });
  for (const id of [
    'salePaidCash', 'salePaidCard', 'salePaidWallet',
    'salePaidInstapay', 'salePaidDeferred'
  ]) {
    fields[id] = makeField('');
  }
  fields.saleDiscountValue = makeField('0');
  fields.saleDiscountType = makeField('amount');

  const splitRegion = (() => {
    const start = INDEX_HTML.indexOf('let paidSplitTouched');
    const end = INDEX_HTML.indexOf('function updateSaleSummary', start);
    return INDEX_HTML.slice(start, end);
  })();

  const splitApi = eval(
    'const document = { getElementById: (id) => fields[id] };\n' +
    'let saleItems = [{ price: 100, quantity: 1 }];\n' +
    splitRegion +
    '\n;({ applySplitRemainder, resetPaidSplit,' +
    ' setTouched: (v) => { paidSplitTouched = v; },' +
    ' setRemainder: (v) => { splitRemainderField = v; },' +
    ' getRemainder: () => splitRemainderField,' +
    ' setCart: (items) => { saleItems = items; } });'
  );

  // كتابة كاش 20: الفيزا تكمل الباقي، المحفظة وإنستا باي
  // لا يأخذان مليمًا لم يكتبه الكاشير
  splitApi.setTouched(true);
  splitApi.setRemainder('salePaidCard');
  fields.salePaidCash.value = '20';
  splitApi.applySplitRemainder();
  eq('typing cash makes card complete the rest',
    Number(fields.salePaidCard.value), 80);
  check('card field marked auto-filled',
    fields.salePaidCard.classList.contains('auto-filled'));
  eq('wallet untouched by auto-balance',
    fields.salePaidWallet.value, '');
  eq('instapay untouched by auto-balance',
    fields.salePaidInstapay.value, '');

  // كتابة محفظة 25: الباقي يفضل في الفيزا ويُعاد حسابه
  fields.salePaidWallet.value = '25';
  splitApi.applySplitRemainder();
  eq('typing wallet keeps remainder in card',
    Number(fields.salePaidCard.value), 55);
  check('remainder field is still card',
    splitApi.getRemainder() === 'salePaidCard',
    splitApi.getRemainder());

  // كتابة فيزا 30: الكاش يبقى هو الباقي
  splitApi.setRemainder('salePaidCash');
  fields.salePaidCard.value = '30';
  splitApi.applySplitRemainder();
  eq('typing card makes cash complete the rest',
    Number(fields.salePaidCash.value), 45);
  check('cash field marked auto-filled',
    fields.salePaidCash.classList.contains('auto-filled'));
  check('wallet keeps typed amount, unmarked',
    fields.salePaidWallet.value === '25' &&
      !fields.salePaidWallet.classList.contains('auto-filled'));

  // تغيّر السلة (صنف تاني): خانة الباقي وحدها تتحرك
  splitApi.setCart([
    { price: 100, quantity: 1 },
    { price: 50, quantity: 1 }
  ]);
  splitApi.applySplitRemainder();
  eq('cart change rebalances remainder field only',
    Number(fields.salePaidCash.value), 95);
  eq('typed card amount survives cart change',
    fields.salePaidCard.value, '30');
  eq('typed wallet amount survives cart change',
    fields.salePaidWallet.value, '25');

  // تجاوز المكتوب للصافي: الباقي صفر والتحذير يظهر في
  // الواجهة — لا مبلغ سالب ولا رمي في وسيلة غلط
  splitApi.setCart([{ price: 100, quantity: 1 }]);
  fields.salePaidWallet.value = '90';
  splitApi.applySplitRemainder();
  eq('over-typed split floors remainder at zero',
    Number(fields.salePaidCash.value), 0);

  // تصفير التقسيم يعيد كل شيء لافتراضيه
  splitApi.resetPaidSplit();
  check('reset clears all five fields',
    ['salePaidCash', 'salePaidCard', 'salePaidWallet',
      'salePaidInstapay', 'salePaidDeferred']
      .every(id => fields[id].value === ''));
  check('reset restores card as remainder field',
    splitApi.getRemainder() === 'salePaidCard',
    splitApi.getRemainder());

  console.log('RESULT checks=' + checks + ' failures=' + failures);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.log('DRIVER ERROR: ' + (error && error.stack || error));
  console.log('RESULT checks=' + checks + ' failures=' + (failures + 1));
  process.exit(1);
});
