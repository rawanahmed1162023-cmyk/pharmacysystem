'use strict';

// المرحلة 87 (2.19.18): دفعة الموردين والمشتريات.
// المانع: مرتجع شراء فائضه رُدّ من المورد بوسيلة غير نقدية
// لفاتورة مسددة كاملة كان يتحول نقدًا وهميًا عند إعادة
// التشغيل (معالج بدء التشغيل يملأ cash_refund=total_refund
// دون فحص الردود غير النقدية) فيتضاعف في الكشف والمطبوعة
// ويصنع عجز درج وهميًا. مثال: شراء 100×60=6,000 فيزا
// كاملة، مرتجع 10=600 رد فيزا والمستحق صفر؛ بعد إعادة
// التشغيل لازم يفضل كاش 0 + فيزا 600 لا 1,200.
// الراكب: returnable_quantity يخصم صافي المباع كالخادم،
// سلة الشراء وتأكيدها يعرضان سعر بيع الوحدة، تأكيد سداد
// المورد يسمّيه وكشف الجلسة السابقة يتمسح عند الخروج.
// امتداد 2.19.19 (بوابة كريم): القابل للإرجاع يخصم أيضًا
// كل علبة فُتحت من التشغيلة للبيع بالفرط أيًا كان متبقي
// دفعتها — شراء 30×54 إنستا باي وبيع شريط وجرد بعدّ 30
// كان يقبل إرجاع 30 برد 1,620 والشريطان باقيان للبيع،
// وشراء 10 وبيع شريطين ورجوعهما كاملين (3/3) وجرد بعدّ
// 10 كان يقبل إرجاع 10 والشرائط الثلاثة باقية للبيع.

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase87-'));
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
    getVersion: () => '2.19.19-test',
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
function storedReturn(id) {
  return one(
    'SELECT total_refund, due_offset, cash_refund, card_refund, ' +
    'wallet_refund, instapay_refund, refund_method ' +
    'FROM purchase_returns WHERE id=?', id
  );
}

// إعادة تشغيل حقيقية في عملية ابن: نفس مجلد البيانات،
// إقلاع كامل يمر بمعالج بدء التشغيل في database.js، ثم
// قراءة الكشف والتفاصيل (أساس المطبوعة) وملخص الوردية.
function restartAndRead(payload) {
  const childPath = path.join(tempDir, 'restart-child.js');
  fs.writeFileSync(childPath, `
'use strict';
const path = require('path');
const appData = process.env.P87_APPDATA;
const realUserData = path.join(appData, 'pharmacysystem');
const handlers = {};
let ready = null;
const paths = { appData, userData: realUserData };
const stub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || appData,
    getVersion: () => '2.19.19-test',
    whenReady: () => ({ then: (cb) => { ready = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {},
    relaunch: () => {}
  },
  ipcMain: {
    handle: (c, fn) => { handlers[c] = fn; },
    on: () => {}
  },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false;
    this.restore = () => {}; this.focus = () => {};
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
    buildFromTemplate: (t) => t,
    setApplicationMenu: () => {}
  }
};
const orig = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return stub;
  return orig.call(this, request, parent, isMain);
};
require(path.join(process.env.P87_REPO, 'index.js'));
ready();
async function call(channel, ...args) {
  return handlers[channel](null, ...args);
}
(async () => {
  await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  const supplierId = Number(process.env.P87_SUPPLIER);
  const purchaseId = Number(process.env.P87_PURCHASE);
  const statement = await call('suppliers:getStatement',
    { supplierId });
  const details = await call('purchases:getDetails', purchaseId);
  const summary = await call('reports:shiftSummary', {
    from: process.env.P87_FROM,
    to: new Date(Date.now() + 60000).toISOString()
  });
  console.log('P87JSON ' + JSON.stringify({
    statement, details, summary
  }));
  process.exit(0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
`);
  const proc = spawnSync(process.execPath, [childPath], {
    cwd: REPO,
    env: {
      ...process.env,
      P87_APPDATA: appData,
      P87_REPO: REPO,
      P87_SUPPLIER: String(payload.supplierId),
      P87_PURCHASE: String(payload.purchaseId),
      P87_FROM: payload.from
    },
    encoding: 'utf8',
    timeout: 120000
  });
  const line = String(proc.stdout || '')
    .split('\n').find(l => l.startsWith('P87JSON '));
  check('restart child succeeds', proc.status === 0 && !!line,
    'status ' + proc.status + ' stderr ' +
    String(proc.stderr || '').slice(0, 500));
  return line ? JSON.parse(line.slice('P87JSON '.length)) : null;
}

async function main() {
  db.exec(
    'DELETE FROM cashbox_transactions; ' +
    'DELETE FROM completed_attempt_requests;'
  );
  const periodStart = new Date(Date.now() - 60000).toISOString();
  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false,
    JSON.stringify(login));
  const ownerId = one(
    "SELECT id FROM users WHERE username='demo'"
  ).id;

  const supplier = await call('suppliers:add', {
    name: 'مورد المرحلة 87', phone: '010087',
    attempt_key: 'p87-supplier'
  });
  check('supplier add', supplier.success === true,
    JSON.stringify(supplier));
  const med = await call('medicines:add', {
    name: 'دواء المرحلة 87', barcode: 'P87-001',
    selling_price: 80, min_stock: 0,
    attempt_key: 'p87-med'
  });
  check('medicine add', Number.isInteger(med.id),
    JSON.stringify(med));

  // ---------- المانع: فيزا لفاتورة مسددة كاملة ----------
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med.id, quantity: 100, batchNumber: 'LOT-87A',
      expiryDate: '2028-06-01', purchasePrice: 60,
      sellingPrice: 80
    }],
    notes: '', invoiceNumber: 'P87-1',
    paidNow: 6000, paymentMethod: 'card',
    attempt_key: 'p87-purchase-card'
  });
  check('purchase 100x60 paid full card',
    purchase.success === true, JSON.stringify(purchase));
  eq('drawer untouched by card purchase', cashboxNet(), 0);

  const itemA = one(
    'SELECT id FROM purchase_items WHERE purchase_id=?',
    purchase.purchaseId
  );
  const retCard = await call('purchases:return', {
    purchaseId: purchase.purchaseId,
    items: [{ purchaseItemId: itemA.id, quantity: 10 }],
    reason: 'مرتجع فيزا 87',
    refund_method: 'card',
    attempt_key: 'p87-return-card'
  });
  check('card return succeeds', retCard.success === true,
    JSON.stringify(retCard));
  eq('return total 600', retCard.totalRefund, 600);
  eq('due offset zero', retCard.dueOffset, 0);
  eq('cash refund zero before restart', retCard.cashRefund, 0);
  eq('card refund 600', retCard.cardRefund, 600);
  eq('drawer still zero after card return', cashboxNet(), 0);

  // محفظة وإنستا باي بنفس الشكل: فاتورة مسددة كاملة
  // وفائض يرجع بوسيلته.
  const purchaseWallet = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med.id, quantity: 10, batchNumber: 'LOT-87B',
      expiryDate: '2028-06-01', purchasePrice: 50,
      sellingPrice: 80
    }],
    notes: '', invoiceNumber: 'P87-2',
    paidNow: 500, paymentMethod: 'wallet',
    recipientNumber: '01008708708',
    attempt_key: 'p87-purchase-wallet'
  });
  const itemB = one(
    'SELECT id FROM purchase_items WHERE purchase_id=?',
    purchaseWallet.purchaseId
  );
  const retWallet = await call('purchases:return', {
    purchaseId: purchaseWallet.purchaseId,
    items: [{ purchaseItemId: itemB.id, quantity: 2 }],
    reason: 'مرتجع محفظة 87',
    refund_method: 'wallet',
    attempt_key: 'p87-return-wallet'
  });
  eq('wallet refund 100', retWallet.walletRefund, 100);
  eq('wallet return cash zero', retWallet.cashRefund, 0);

  const purchaseInsta = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med.id, quantity: 10, batchNumber: 'LOT-87C',
      expiryDate: '2028-06-01', purchasePrice: 40,
      sellingPrice: 80
    }],
    notes: '', invoiceNumber: 'P87-3',
    paidNow: 400, paymentMethod: 'instapay',
    recipientNumber: '01008708709',
    attempt_key: 'p87-purchase-instapay'
  });
  const itemC = one(
    'SELECT id FROM purchase_items WHERE purchase_id=?',
    purchaseInsta.purchaseId
  );
  const retInsta = await call('purchases:return', {
    purchaseId: purchaseInsta.purchaseId,
    items: [{ purchaseItemId: itemC.id, quantity: 3 }],
    reason: 'مرتجع إنستا باي 87',
    refund_method: 'instapay',
    attempt_key: 'p87-return-instapay'
  });
  eq('instapay refund 120', retInsta.instapayRefund, 120);
  eq('instapay return cash zero', retInsta.cashRefund, 0);
  eq('drawer zero after all non-cash', cashboxNet(), 0);

  // ---------- صفوف مزروعة: فاسد وشرعي وصفري ----------
  const supplier2 = await call('suppliers:add', {
    name: 'مورد الصفوف 87', phone: '010088',
    attempt_key: 'p87-supplier2'
  });
  const purchaseSeed = await call('purchases:complete', {
    supplierId: supplier2.id,
    items: [{
      medicineId: med.id, quantity: 1, batchNumber: 'LOT-87D',
      expiryDate: '2028-06-01', purchasePrice: 10,
      sellingPrice: 80
    }],
    notes: '', invoiceNumber: 'P87-4',
    paidNow: 0, paymentMethod: 'cash',
    attempt_key: 'p87-purchase-seed'
  });
  const insertReturn = db.prepare(
    'INSERT INTO purchase_returns ' +
    '(purchase_id, reason, total_refund, due_offset, ' +
    'cash_refund, card_refund, wallet_refund, ' +
    'instapay_refund, refund_method, created_by) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const seed = (reason, total, due, cash, card, wallet,
    instapay, method) => Number(insertReturn.run(
    purchaseSeed.purchaseId, reason, total, due, cash, card,
    wallet, instapay, method, ownerId
  ).lastInsertRowid);
  // فاسد بالملء القديم: فيزا 600 + كاش وهمي 600.
  const corruptCard = seed('فاسد فيزا', 600, 0, 600, 600, 0, 0,
    'card');
  // فاسد مختلط: إزاحة 200 + محفظة 400 = الإجمالي،
  // وكاش 400 زائد فوقها.
  const corruptMixed = seed('فاسد مختلط', 600, 200, 400, 0,
    400, 0, 'wallet');
  // شرعي قديم كاش فعلًا: لا يمس.
  const legitCash = seed('كاش شرعي', 300, 0, 300, 0, 0, 0,
    'cash');
  // شرعي مختلط كاش+فيزا: مجموع مكوناته = إجماليه.
  const legitMixed = seed('مختلط شرعي', 600, 0, 250, 350, 0,
    0, 'card');
  // تقسيم صفري كامل: يعالج نقدًا كاملًا كما قبل.
  const zeroSplit = seed('تقسيم صفري', 150, 0, 0, 0, 0, 0,
    null);
  // غير نقدي فقط شرعي: لا يملأ نقدًا أبدًا.
  const nonCashOnly = seed('إنستا فقط', 200, 0, 0, 0, 0, 200,
    'instapay');

  // ---------- إعادة التشغيل والأسطح كلها ----------
  const after = restartAndRead({
    supplierId: supplier.id,
    purchaseId: purchase.purchaseId,
    from: periodStart
  });
  check('restart read returned', !!after);

  const storedCard = storedReturn(retCard.returnId);
  eq('after restart stored cash still zero',
    storedCard.cash_refund, 0);
  eq('after restart stored card 600', storedCard.card_refund, 600);
  eq('after restart stored total 600',
    storedCard.total_refund, 600);
  eq('after restart wallet cash zero',
    storedReturn(retWallet.returnId).cash_refund, 0);
  eq('after restart wallet 100',
    storedReturn(retWallet.returnId).wallet_refund, 100);
  eq('after restart instapay cash zero',
    storedReturn(retInsta.returnId).cash_refund, 0);
  eq('after restart instapay 120',
    storedReturn(retInsta.returnId).instapay_refund, 120);

  eq('corrupt card phantom cash zeroed',
    storedReturn(corruptCard).cash_refund, 0);
  eq('corrupt card keeps card 600',
    storedReturn(corruptCard).card_refund, 600);
  eq('corrupt mixed phantom cash zeroed',
    storedReturn(corruptMixed).cash_refund, 0);
  eq('corrupt mixed keeps due offset 200',
    storedReturn(corruptMixed).due_offset, 200);
  eq('corrupt mixed keeps wallet 400',
    storedReturn(corruptMixed).wallet_refund, 400);
  eq('legit legacy cash untouched 300',
    storedReturn(legitCash).cash_refund, 300);
  eq('legit mixed cash untouched 250',
    storedReturn(legitMixed).cash_refund, 250);
  eq('legit mixed card untouched 350',
    storedReturn(legitMixed).card_refund, 350);
  eq('zero split healed to cash 150',
    storedReturn(zeroSplit).cash_refund, 150);
  eq('non-cash only never filled cash',
    storedReturn(nonCashOnly).cash_refund, 0);
  eq('non-cash only keeps instapay 200',
    storedReturn(nonCashOnly).instapay_refund, 200);
  eq('drawer zero after restart repair', cashboxNet(), 0);

  if (after) {
    const entry = after.statement.entries.find(
      e => e.type === 'purchase_return' && e.id === retCard.returnId
    );
    check('statement entry exists after restart', !!entry);
    eq('statement refund_amount 600 not 1200',
      entry.refund_amount, 600);
    eq('statement cash zero', entry.cash_refund, 0);
    eq('statement card 600', entry.card_refund, 600);
    eq('statement balance due zero',
      after.statement.balance_due, 0);
    eq('statement totals cash refund zero',
      after.statement.totals.total_cash_refund, 0);
    eq('statement totals refund amount 820',
      after.statement.totals.total_refund_amount, 820);

    // التفاصيل هي أساس المطبوعة (showPrintablePurchase).
    eq('print basis refund_amount 600',
      after.details.purchase.refund_amount, 600);
    eq('print basis cash zero',
      after.details.purchase.cash_refund, 0);
    eq('print basis card 600',
      after.details.purchase.card_refund, 600);
    eq('print basis due zero', after.details.purchase.due_amount, 0);

    // ملخص الوردية يشمل الصفوف المزروعة بعد إصلاحها:
    // كاش 300 شرعي + 250 مختلط + 150 معالج = 700 (لا كاش
    // وهمي من الفاسدين)، فيزا 600 + 600 + 350 = 1,550،
    // محفظة 100 + 400 = 500، إنستا 120 + 200 = 320.
    eq('shift purchase return cash total 700 legit only',
      after.summary.purchase_return_refund_cash_total, 700);
    eq('shift purchase return card total 1550',
      after.summary.purchase_return_refund_card_total, 1550);
    eq('shift purchase return wallet total 500',
      after.summary.purchase_return_refund_wallet_total, 500);
    eq('shift purchase return instapay total 320',
      after.summary.purchase_return_refund_instapay_total, 320);
    // تسوية الفيزا: شراء 6,000 خارج وردود 1,550 داخل.
    eq('shift card settlement -4450', after.summary.card_total,
      -4450);
    eq('shift expected drawer zero',
      after.summary.expected_drawer_total, 0);
  }

  // دالة عرض المطبوعة/الكشف نفسها من index.html.
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const labelsStart = html.indexOf(
    'const PURCHASE_RETURN_REFUND_LABELS'
  );
  const helperEnd = html.indexOf(
    'function updatePurchaseReturnRefundHint', labelsStart
  );
  const ui = {};
  vm.runInNewContext(
    html.slice(labelsStart, helperEnd) +
    '\nthis.breakdown = purchaseReturnRefundBreakdown;',
    ui
  );
  if (after) {
    const printed = ui.breakdown(after.details.purchase);
    eq('printed breakdown total 600', printed.total, 600);
    check('printed breakdown names card only',
      printed.text === 'فيزا/كارت 600.00 جنيه', printed.text);
  }

  // ---------- الراكب 2: returnable بعد بيع وجرد زيادة ----------
  const med2 = await call('medicines:add', {
    name: 'دواء القابل للإرجاع 87', barcode: 'P87-002',
    selling_price: 20, min_stock: 0,
    attempt_key: 'p87-med2'
  });
  const purchase2 = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med2.id, quantity: 100, batchNumber: 'LOT-87E',
      expiryDate: '2028-06-01', purchasePrice: 10,
      sellingPrice: 20
    }],
    notes: '', invoiceNumber: 'P87-5',
    paidNow: 1000, paymentMethod: 'cash',
    attempt_key: 'p87-purchase-returnable'
  });
  check('returnable purchase succeeds',
    purchase2.success === true, JSON.stringify(purchase2));
  const sale = await call('sales:complete', {
    items: [{ id: med2.id, quantity: 10, unit: 'box' }],
    paidCash: 200, paidCard: 0, paidDeferred: 0,
    attempt_key: 'p87-sale-10'
  });
  check('sale 10 boxes succeeds', sale.success !== false,
    JSON.stringify(sale));
  const batch2 = one(
    'SELECT id, quantity FROM batches WHERE medicine_id=? ' +
    'ORDER BY id DESC LIMIT 1', med2.id
  );
  eq('batch 90 after sale', batch2.quantity, 90);
  // 2.19.21: السقف الفيزيائي يرفض هذا العدّ اليوم؛
  // نزرع رصيد ما قبل السقف مباشرة لاختبار حارس
  // القابل للإرجاع على بيانات موروثة.
  const counted = await call('inventory:adjust', {
    batchId: batch2.id, countedQuantity: 100,
    expectedSystemQuantity: batch2.quantity,
    reason: 'جرد بزيادة 87'
  });
  check('physical cap refuses ghost count today',
    counted.success === false, JSON.stringify(counted));
  db.prepare('UPDATE batches SET quantity = 100 WHERE id = ?')
    .run(batch2.id);

  const returnDetails = await call(
    'purchases:getReturnDetails', purchase2.purchaseId
  );
  const rItem = returnDetails.items[0];
  eq('remaining quantity 100', rItem.remaining_quantity, 100);
  eq('batch quantity 100 after count', rItem.batch_quantity, 100);
  eq('net sold quantity 10', rItem.net_sold_quantity, 10);
  eq('returnable deducts net sold: 90',
    rItem.returnable_quantity, 90);

  const tooMany = await call('purchases:return', {
    purchaseId: purchase2.purchaseId,
    items: [{ purchaseItemId: rItem.id, quantity: 91 }],
    reason: 'فوق القابل 87',
    refund_method: 'cash',
    attempt_key: 'p87-return-91'
  });
  check('server rejects 91 as screen promises',
    tooMany.success === false &&
    String(tooMany.message).includes('المتبقي القابل للإرجاع 90'),
    JSON.stringify(tooMany));
  const ninety = await call('purchases:return', {
    purchaseId: purchase2.purchaseId,
    items: [{ purchaseItemId: rItem.id, quantity: 90 }],
    reason: 'القابل كله 87',
    refund_method: 'cash',
    attempt_key: 'p87-return-90'
  });
  check('server accepts 90', ninety.success === true,
    JSON.stringify(ninety));
  eq('cash refund 900 for 90x10', ninety.cashRefund, 900);
  const afterReturn = await call(
    'purchases:getReturnDetails', purchase2.purchaseId
  );
  eq('returnable zero after returning 90',
    afterReturn.items[0].returnable_quantity, 0);

  // ---------- امتداد 2.19.19: العلب المفتوحة للفرط ----------
  // أرقام كريم المستقلة: القابل للإرجاع يخصم كل علبة
  // فُتحت من التشغيلة للبيع بالشريط/البرشامة أيًا كان
  // متبقي دفعتها، ولو عدّها الجرد مقفلة فرفع كمية
  // التشغيلة ظاهريًا.
  async function openedMedicine(key, name, extra) {
    const created = await call('medicines:add', {
      name, barcode: 'P87-' + key, selling_price: 60,
      min_stock: 0, strips_per_box: 3,
      attempt_key: 'p87-' + key + '-med', ...extra
    });
    check('opened medicine ' + key, Number.isInteger(created.id),
      JSON.stringify(created));
    return created;
  }
  async function openedPurchase(key, medicineId, quantity,
    price, method, paid, expiryDate) {
    const bought = await call('purchases:complete', {
      supplierId: supplier.id,
      items: [{
        medicineId, quantity, batchNumber: 'LOT-87-' + key,
        expiryDate: expiryDate || '2028-06-01',
        purchasePrice: price, sellingPrice: 60
      }],
      notes: '', invoiceNumber: 'P87-' + key,
      paidNow: paid, paymentMethod: method,
      attempt_key: 'p87-' + key + '-purchase'
    });
    check('opened purchase ' + key, bought.success === true,
      JSON.stringify(bought));
    const item = one(
      'SELECT id, batch_id FROM purchase_items WHERE purchase_id=?',
      bought.purchaseId
    );
    return {
      purchaseId: bought.purchaseId,
      itemId: item.id, batchId: item.batch_id
    };
  }
  async function openedSale(key, medicineId, quantity, unit, paid) {
    const sold = await call('sales:complete', {
      items: [{ id: medicineId, quantity, unit }],
      paidCash: paid, paidCard: 0, paidDeferred: 0,
      attempt_key: 'p87-' + key + '-sale'
    });
    check('opened sale ' + key, sold.success !== false,
      JSON.stringify(sold));
    return sold;
  }
  async function countOpenedBatch(key, batchId, quantity) {
    // 2.19.21: عدّ العلبة المفتوحة مقفلة يرفضه السقف
    // الفيزيائي اليوم؛ الزرع المباشر يحاكي رصيدًا
    // موروثًا من قبل السقف لاختبار حارس الإرجاع.
    const countedBatch = await call('inventory:adjust', {
      batchId, countedQuantity: quantity,
      expectedSystemQuantity: one(
        'SELECT quantity FROM batches WHERE id=?', batchId).quantity,
      reason: 'جرد العلب المفتوحة 87 ' + key
    });
    check('count batch ' + key + ' answered',
      countedBatch.success === true ||
        countedBatch.success === false,
      JSON.stringify(countedBatch));
    db.prepare('UPDATE batches SET quantity = ? WHERE id = ?')
      .run(quantity, batchId);
  }
  async function returnableItem(purchaseId) {
    const details = await call(
      'purchases:getReturnDetails', purchaseId
    );
    return details.items[0];
  }
  function lotOfBatch(batchId) {
    return one(
      'SELECT strips_total, strips_remaining FROM opened_stock ' +
      'WHERE source_batch_id=? ORDER BY id DESC LIMIT 1', batchId
    );
  }
  function batchQuantity(batchId) {
    return one('SELECT quantity FROM batches WHERE id=?',
      batchId).quantity;
  }

  // كريم 1: شراء 30×54=1,620 إنستا باي، بيع شريط (20)،
  // التشغيلة 29 والفرط شريطان، جرد بعدّ 30: القابل 29.
  const medK1 = await openedMedicine('K1', 'دواء كريم شريط 87', {});
  const buyK1 = await openedPurchase(
    'K1', medK1.id, 30, 54, 'instapay', 1620
  );
  await openedSale('K1', medK1.id, 1, 'strip', 20);
  eq('K1 batch 29 after opening one box',
    batchQuantity(buyK1.batchId), 29);
  eq('K1 opened lot keeps 2 strips',
    lotOfBatch(buyK1.batchId).strips_remaining, 2);
  await countOpenedBatch('K1', buyK1.batchId, 30);
  const itemK1 = await returnableItem(buyK1.purchaseId);
  eq('K1 remaining 30', itemK1.remaining_quantity, 30);
  eq('K1 batch counted 30', itemK1.batch_quantity, 30);
  eq('K1 net sold boxes 0', itemK1.net_sold_quantity, 0);
  eq('K1 opened boxes 1',
    itemK1.opened_quantity, 1);
  eq('K1 returnable 29 not 30', itemK1.returnable_quantity, 29);
  const tooManyK1 = await call('purchases:return', {
    purchaseId: buyK1.purchaseId,
    items: [{ purchaseItemId: buyK1.itemId, quantity: 30 }],
    reason: 'إرجاع العلبة المفتوحة 87',
    refund_method: 'instapay',
    attempt_key: 'p87-K1-return-30'
  });
  check('K1 server rejects returning 30',
    tooManyK1.success === false &&
    String(tooManyK1.message).includes('فُتح منها 1 علبة') &&
    String(tooManyK1.message).includes('المتبقي القابل للإرجاع 29'),
    JSON.stringify(tooManyK1));
  const drawerBeforeK1 = cashboxNet();
  const returnK1 = await call('purchases:return', {
    purchaseId: buyK1.purchaseId,
    items: [{ purchaseItemId: buyK1.itemId, quantity: 29 }],
    reason: 'إرجاع المقفلة فقط 87',
    refund_method: 'instapay',
    attempt_key: 'p87-K1-return-29'
  });
  check('K1 server accepts returning 29',
    returnK1.success === true, JSON.stringify(returnK1));
  eq('K1 instapay refund 29x54=1566',
    returnK1.instapayRefund, 1566);
  eq('K1 cash refund zero', returnK1.cashRefund, 0);
  eq('K1 drawer untouched', cashboxNet(), drawerBeforeK1);
  eq('K1 opened lot still sellable 2 strips',
    lotOfBatch(buyK1.batchId).strips_remaining, 2);
  const afterK1 = await returnableItem(buyK1.purchaseId);
  eq('K1 remaining 1 after prior return',
    afterK1.remaining_quantity, 1);
  eq('K1 returnable zero after returning 29',
    afterK1.returnable_quantity, 0);

  // كريم 2: شراء 20، بيع برشامة واحدة، جرد بعدّ 20:
  // القابل 19 لا 20.
  const medK2 = await openedMedicine(
    'K2', 'دواء كريم برشامة 87', { tablets_per_box: 30 }
  );
  const buyK2 = await openedPurchase(
    'K2', medK2.id, 20, 30, 'cash', 600
  );
  await openedSale('K2', medK2.id, 1, 'tablet', 2);
  eq('K2 batch 19 after opening one box',
    batchQuantity(buyK2.batchId), 19);
  eq('K2 opened lot keeps 29 tablets',
    lotOfBatch(buyK2.batchId).strips_remaining, 29);
  await countOpenedBatch('K2', buyK2.batchId, 20);
  const itemK2 = await returnableItem(buyK2.purchaseId);
  eq('K2 opened boxes 1',
    itemK2.opened_quantity, 1);
  eq('K2 returnable 19 not 20', itemK2.returnable_quantity, 19);
  const tooManyK2 = await call('purchases:return', {
    purchaseId: buyK2.purchaseId,
    items: [{ purchaseItemId: buyK2.itemId, quantity: 20 }],
    reason: 'إرجاع علبة البرشامة المفتوحة 87',
    refund_method: 'cash',
    attempt_key: 'p87-K2-return-20'
  });
  check('K2 server rejects returning 20',
    tooManyK2.success === false &&
    String(tooManyK2.message).includes('المتبقي القابل للإرجاع 19'),
    JSON.stringify(tooManyK2));

  // كريم 3: بيع 4 شرائط من 30 (علبة + شريط)، جرد بعدّ
  // 30: صافي المباع 1 والمفتوحة 1 فالقابل 28 لا 29.
  const medK3 = await openedMedicine('K3', 'دواء كريم أربعة 87', {});
  const buyK3 = await openedPurchase(
    'K3', medK3.id, 30, 10, 'cash', 300
  );
  await openedSale('K3', medK3.id, 4, 'strip', 80);
  eq('K3 batch 28 after box plus opened box',
    batchQuantity(buyK3.batchId), 28);
  await countOpenedBatch('K3', buyK3.batchId, 30);
  const itemK3 = await returnableItem(buyK3.purchaseId);
  eq('K3 net sold boxes 1', itemK3.net_sold_quantity, 1);
  eq('K3 opened boxes 1',
    itemK3.opened_quantity, 1);
  eq('K3 returnable 28 not 29', itemK3.returnable_quantity, 28);
  const tooManyK3 = await call('purchases:return', {
    purchaseId: buyK3.purchaseId,
    items: [{ purchaseItemId: buyK3.itemId, quantity: 29 }],
    reason: 'فوق قابل الأربعة شرائط 87',
    refund_method: 'cash',
    attempt_key: 'p87-K3-return-29'
  });
  check('K3 server rejects returning 29',
    tooManyK3.success === false &&
    String(tooManyK3.message).includes('المتبقي القابل للإرجاع 28'),
    JSON.stringify(tooManyK3));

  // مرتجع بيع فرط: شراء 10 وبيع شريطين (التشغيلة 9
  // والدفعة 1/3) وجرد بعدّ 10 فالقابل 9؛ إرجاع شريط
  // واحد يبقيها جزئية (2/3) فالقابل 9، وإرجاع الثاني
  // يعيدها كاملة للفرط (3/3) لكنها لا تعود علبة مقفلة
  // في التشغيلة فتُخصم أيضًا والقابل 9 لا 10: إرجاع 10
  // مرفوض، وإرجاع 9 مقبول برد 90 فقط والدفعة الكاملة
  // باقية شرعيًا للبيع لأن ثمنها لم يُرد للمورد.
  const medK4 = await openedMedicine('K4', 'دواء مرتجع الفرط 87', {});
  const buyK4 = await openedPurchase(
    'K4', medK4.id, 10, 10, 'cash', 100
  );
  const saleK4 = await openedSale('K4', medK4.id, 2, 'strip', 40);
  const saleItemK4 = one(
    'SELECT id FROM sale_items WHERE sale_id=?', saleK4.saleId
  );
  await countOpenedBatch('K4', buyK4.batchId, 10);
  eq('K4 returnable 9 with 2 strips sold',
    (await returnableItem(buyK4.purchaseId)).returnable_quantity, 9);
  const saleReturnK4a = await call('sales:return', {
    saleId: saleK4.saleId,
    items: [{ saleItemId: saleItemK4.id, quantity: 1 }],
    reason: 'مرتجع شريط أول 87'
  });
  check('K4 first strip return succeeds',
    saleReturnK4a.success === true,
    JSON.stringify(saleReturnK4a));
  eq('K4 lot back to 2 strips',
    lotOfBatch(buyK4.batchId).strips_remaining, 2);
  const itemK4a = await returnableItem(buyK4.purchaseId);
  eq('K4 opened box still deducted after partial return',
    itemK4a.opened_quantity, 1);
  eq('K4 returnable still 9 after partial return',
    itemK4a.returnable_quantity, 9);
  const saleReturnK4b = await call('sales:return', {
    saleId: saleK4.saleId,
    items: [{ saleItemId: saleItemK4.id, quantity: 1 }],
    reason: 'مرتجع شريط ثانٍ 87'
  });
  check('K4 second strip return succeeds',
    saleReturnK4b.success === true,
    JSON.stringify(saleReturnK4b));
  eq('K4 lot complete again 3 strips',
    lotOfBatch(buyK4.batchId).strips_remaining, 3);
  const itemK4b = await returnableItem(buyK4.purchaseId);
  eq('K4 batch still counted 10',
    itemK4b.batch_quantity, 10);
  eq('K4 complete returned box still deducted',
    itemK4b.opened_quantity, 1);
  eq('K4 returnable 9 not 10 after complete return',
    itemK4b.returnable_quantity, 9);
  const tooManyK4 = await call('purchases:return', {
    purchaseId: buyK4.purchaseId,
    items: [{ purchaseItemId: buyK4.itemId, quantity: 10 }],
    reason: 'إرجاع الكل والدفعة الكاملة باقية 87',
    refund_method: 'cash',
    attempt_key: 'p87-K4-return-10'
  });
  check('K4 server rejects returning 10',
    tooManyK4.success === false &&
    String(tooManyK4.message).includes('فُتح منها 1 علبة') &&
    String(tooManyK4.message).includes('المتبقي القابل للإرجاع 9'),
    JSON.stringify(tooManyK4));
  eq('K4 lot untouched by rejected return',
    lotOfBatch(buyK4.batchId).strips_remaining, 3);
  const returnK4 = await call('purchases:return', {
    purchaseId: buyK4.purchaseId,
    items: [{ purchaseItemId: buyK4.itemId, quantity: 9 }],
    reason: 'إرجاع المقفلة فقط والدفعة باقية 87',
    refund_method: 'cash',
    attempt_key: 'p87-K4-return-9'
  });
  check('K4 server accepts returning 9',
    returnK4.success === true, JSON.stringify(returnK4));
  eq('K4 cash refund 9x10=90 only',
    returnK4.cashRefund, 90);
  eq('K4 complete lot still sellable 3 strips',
    lotOfBatch(buyK4.batchId).strips_remaining, 3);
  const afterK4 = await returnableItem(buyK4.purchaseId);
  eq('K4 remaining 1 after prior return',
    afterK4.remaining_quantity, 1);
  eq('K4 returnable zero after returning 9',
    afterK4.returnable_quantity, 0);

  // فرط مستهلك بالكامل: بيع شريط ثم شريطين من العلبة
  // نفسها ففرغت الدفعة، وجرد بعدّ 10: القابل 9 لا 10.
  const medK5 = await openedMedicine('K5', 'دواء فرط مستهلك 87', {});
  const buyK5 = await openedPurchase(
    'K5', medK5.id, 10, 10, 'cash', 100
  );
  await openedSale('K5a', medK5.id, 1, 'strip', 20);
  await openedSale('K5b', medK5.id, 2, 'strip', 40);
  eq('K5 lot fully consumed',
    lotOfBatch(buyK5.batchId).strips_remaining, 0);
  eq('K5 batch 9 sealed', batchQuantity(buyK5.batchId), 9);
  await countOpenedBatch('K5', buyK5.batchId, 10);
  const itemK5 = await returnableItem(buyK5.purchaseId);
  eq('K5 consumed opened box still deducted',
    itemK5.opened_quantity, 1);
  eq('K5 returnable 9 not 10', itemK5.returnable_quantity, 9);
  const tooManyK5 = await call('purchases:return', {
    purchaseId: buyK5.purchaseId,
    items: [{ purchaseItemId: buyK5.itemId, quantity: 10 }],
    reason: 'إرجاع علبة مستهلكة فرطًا 87',
    refund_method: 'cash',
    attempt_key: 'p87-K5-return-10'
  });
  check('K5 server rejects returning 10',
    tooManyK5.success === false &&
    String(tooManyK5.message).includes('المتبقي القابل للإرجاع 9'),
    JSON.stringify(tooManyK5));

  // فرط تشغيلة أخرى لا يخصم من هذه: تشغيلتان للدواء
  // نفسه، البيع يفتح من الأقرب انتهاءً (الثانية) فتنقص
  // قابلها وحدها، والأولى تبقى 10 حتى جرد بنقص يحدّها.
  const medK6 = await openedMedicine('K6', 'دواء تشغيلتين 87', {});
  const buyK6a = await openedPurchase(
    'K6A', medK6.id, 10, 10, 'cash', 100, '2028-06-01'
  );
  const buyK6b = await openedPurchase(
    'K6B', medK6.id, 10, 10, 'cash', 100, '2027-06-01'
  );
  await openedSale('K6', medK6.id, 1, 'strip', 20);
  eq('K6 sale opened from earlier-expiry batch',
    batchQuantity(buyK6b.batchId), 9);
  eq('K6 other batch untouched',
    batchQuantity(buyK6a.batchId), 10);
  await countOpenedBatch('K6B', buyK6b.batchId, 10);
  const itemK6b = await returnableItem(buyK6b.purchaseId);
  eq('K6 opened batch returnable 9',
    itemK6b.returnable_quantity, 9);
  const itemK6a = await returnableItem(buyK6a.purchaseId);
  eq('K6 other batch opened deduction zero',
    itemK6a.opened_quantity, 0);
  eq('K6 other batch returnable full 10',
    itemK6a.returnable_quantity, 10);
  await countOpenedBatch('K6A-short', buyK6a.batchId, 8);
  eq('K6 count shortage caps returnable at 8',
    (await returnableItem(buyK6a.purchaseId)).returnable_quantity,
    8);

  // ---------- الراكب 3 و4: الشاشة ----------
  check('cart label shows unit selling price',
    html.includes("' | سعر بيع الوحدة: '") &&
    html.includes('هيبقى سعر بيع المخزون كله'));
  check('purchase confirm lines show unit selling price',
    html.includes('purchaseItemLines') &&
    html.includes('بيع الوحدة ') &&
    html.includes('سعر بيع المخزون كله بعد الحفظ'));
  check('supplier payment confirm names supplier',
    html.includes('تسجيل دفعة سداد للمورد «') &&
    html.includes('selectedSupplierName'));
  check('clearSupplierStatement wired to logout and login',
    (html.match(/clearSupplierStatement\(\)/g) || []).length >= 3);
  check('return screen shows returnable not remaining',
    html.includes('item.returnable_quantity,\n        ' +
      'item.opened_quantity,\n        ' +
      'item.batch_quantity,') &&
    html.includes('<th>علب مفتوحة للفرط</th>'));

  // سلة الشراء فعليًا: غلطة 800 بدل 80 تبان في السطر.
  const cartStart = html.indexOf('function renderPurchaseCart()');
  const cartEnd = html.indexOf('function removePurchaseItem',
    cartStart);
  check('cart slice exists', cartStart >= 0 && cartEnd > cartStart);
  const fakeEl = () => ({
    children: [],
    textContent: '',
    className: '',
    type: '',
    appendChild(child) { this.children.push(child); },
    replaceChildren() { this.children = []; },
    addEventListener() {}
  });
  const cartContainer = fakeEl();
  const cartCtx = {
    purchaseCart: [{
      medicineName: 'دواء 87', batchNumber: 'LOT-87A',
      quantity: 100, purchasePrice: 60, sellingPrice: 800
    }],
    document: {
      createElement: () => fakeEl(),
      getElementById: (id) =>
        id === 'purchaseItems' ? cartContainer : fakeEl()
    },
    updatePurchaseDueLive: () => {},
    reportCartStateToMain: () => {},
    hasPerm: () => true
  };
  vm.runInNewContext(
    html.slice(cartStart, cartEnd) +
    '\nthis.render = renderPurchaseCart;',
    cartCtx
  );
  cartCtx.render();
  const cartLabel = cartContainer.children[0].children[0].textContent;
  check('cart row shows selling price 800 typo',
    cartLabel.includes('سعر بيع الوحدة: 800.00 جنيه'),
    cartLabel);
  check('cart row shows purchase unit price 60',
    cartLabel.includes('سعر فاتورة المورد: 60.00 جنيه'),
    cartLabel);
  check('cart row total still 6000',
    cartLabel.includes('الإجمالي: 6000.00 جنيه'), cartLabel);

  // مسح كشف المورد فعليًا بعناصر وهمية.
  const clearStart = html.indexOf('function clearSupplierStatement()');
  const clearEnd = html.indexOf(
    'async function showSupplierStatement', clearStart
  );
  check('clear slice exists',
    clearStart >= 0 && clearEnd > clearStart);
  const elements = {};
  const statementEl = (id) => {
    if (!elements[id]) {
      const el = fakeEl();
      el.value = 'قديم';
      el.textContent = 'قديم';
      el.style = {};
      const classes = new Set();
      el.classList = {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c)
      };
      el.children = [{}, {}];
      elements[id] = el;
    }
    return elements[id];
  };
  const clearCtx = {
    document: { getElementById: statementEl }
  };
  vm.runInNewContext(
    'let selectedSupplierId = 7;\n' +
    'let selectedSupplierName = "مورد قديم";\n' +
    html.slice(clearStart, clearEnd) +
    '\nthis.clear = clearSupplierStatement;' +
    '\nthis.state = () => ({ selectedSupplierId, ' +
    'selectedSupplierName });',
    clearCtx
  );
  clearCtx.clear();
  const cleared = clearCtx.state();
  check('clear nulls selected supplier',
    cleared.selectedSupplierId === null &&
    cleared.selectedSupplierName === '');
  check('clear hides statement panel',
    elements.supplierStatementPanel.classList.contains('hidden'));
  check('clear empties statement name and rows',
    elements.supplierStatementName.textContent === '' &&
    elements.supplierStatementRows.children.length === 0 &&
    elements.supplierStatementOpenInvoiceRows.children.length === 0);
  check('clear empties payment form',
    elements.supplierPaymentAmount.value === '' &&
    elements.supplierPaymentMethod.value === 'cash');

  console.log('phase87 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
