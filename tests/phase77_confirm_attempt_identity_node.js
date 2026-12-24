'use strict';

// المرحلة 77 (2.19.8): علم التأكيد خارج هوية المحاولة.
// بيع تحت التكلفة 20 علبة × 47.50 = 950 (تكلفة 50) لا
// يتكرر عند إعادة الإدخال بعد قطع، وفاتورة شراء مكررة
// الرقم 10 × 30 = 300 فوق أصلية 300 لا تصبح 900.
// أرقام مستقلة محسوبة يدويًا على المعالجات الحقيقية.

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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase77-'));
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
    getVersion: () => '2.19.8-test',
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
  const ownerId = one(
    "SELECT id FROM users WHERE username='demo'"
  ).id;

  const login = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', login.success !== false,
    JSON.stringify(login));

  const supplier = await call('suppliers:add', {
    name: 'مورد المرحلة 77', phone: '010077',
    attempt_key: 'p77-supplier'
  });
  check('supplier add', supplier.success === true,
    JSON.stringify(supplier));
  const supplierId = supplier.id;

  const med = await call('medicines:add', {
    name: 'دواء تحت التكلفة 77', barcode: 'P77-001',
    selling_price: 47.5, min_stock: 0,
    attempt_key: 'p77-med'
  });
  const medicineId = med.id;
  check('medicine add', Number.isInteger(medicineId),
    JSON.stringify(med));

  // شراء 40 علبة × 50 = 2000 مدفوع كله كاش: درج -2000.
  const seedPurchase = await call('purchases:complete', {
    supplierId,
    items: [{
      medicineId, quantity: 40, batchNumber: 'LOT-77',
      expiryDate: '2028-06-01', purchasePrice: 50,
      sellingPrice: 47.5
    }],
    notes: '', invoiceNumber: 'P77-SEED',
    paidNow: 2000, paymentMethod: 'cash',
    attempt_key: 'p77-seed-purchase'
  });
  check('seed purchase', seedPurchase.success === true,
    JSON.stringify(seedPurchase));
  eq('stock 40 after seed', stock(medicineId), 40);
  eq('drawer -2000 after seed', cashboxNet(), -2000);

  const salesBaseline = one(
    'SELECT COUNT(*) c FROM sales').c;
  // بيع 20 × 47.50 = 950 تحت التكلفة (1000).
  const salePayload = {
    items: [{ id: medicineId, quantity: 20, unit: 'box' }],
    attempt_key: 'p77-sale-confirm'
  };
  const unconfirmed = await call('sales:complete', salePayload);
  rejected('below cost asks confirm first', unconfirmed,
    'BELOW_COST_CONFIRM:');
  eq('no sale before confirm', one(
    'SELECT COUNT(*) c FROM sales').c, salesBaseline);
  eq('stock still 40 before confirm', stock(medicineId), 40);
  eq('drawer still -2000 before confirm', cashboxNet(), -2000);

  const confirmed = await call('sales:complete', {
    ...salePayload, confirmBelowCost: true
  });
  check('confirmed below-cost sale succeeds',
    Number.isInteger(confirmed.saleId), JSON.stringify(confirmed));
  eq('sale total 950', confirmed.total, 950);
  eq('stock 20 after sale', stock(medicineId), 20);
  eq('drawer -1050 after sale', cashboxNet(), -1050);

  // قطع بعد الحفظ وقبل الرد: إعادة إدخال بلا علم تأكيد
  // وبنفس المفتاح ترجع الفاتورة نفسها، لا بيع ثانٍ.
  const replayUnconfirmed = await call(
    'sales:complete', salePayload);
  eq('replay unconfirmed same sale id',
    replayUnconfirmed.saleId, confirmed.saleId);
  eq('replay unconfirmed total 950',
    replayUnconfirmed.total, 950);
  eq('sales count still 1', one(
    'SELECT COUNT(*) c FROM sales').c, salesBaseline + 1);
  eq('stock still 20 after replay', stock(medicineId), 20);
  eq('drawer still -1050 not -100', cashboxNet(), -1050);

  const replayConfirmed = await call('sales:complete', {
    ...salePayload, confirmBelowCost: true
  });
  eq('replay confirmed same sale id',
    replayConfirmed.saleId, confirmed.saleId);
  eq('sales count still 1 after confirmed replay', one(
    'SELECT COUNT(*) c FROM sales').c, salesBaseline + 1);

  // نفس المفتاح ببيانات مختلفة مرفوض ولا يمس شيئًا.
  rejected('same key different quantity rejected',
    await call('sales:complete', {
      items: [{ id: medicineId, quantity: 19, unit: 'box' }],
      confirmBelowCost: true,
      attempt_key: 'p77-sale-confirm'
    }), 'مستخدم لطلب مختلف');
  eq('stock intact after mismatch', stock(medicineId), 20);
  eq('drawer intact after mismatch', cashboxNet(), -1050);

  // تدقيق تحت التكلفة مرة واحدة وباسم المالك.
  const belowAudits = db.prepare(
    "SELECT * FROM audit_log WHERE action='sale_below_cost' " +
    'AND entity_id=?').all(confirmed.saleId);
  eq('below-cost audit once', belowAudits.length, 1);
  eq('below-cost audit by owner', belowAudits[0].user_id, ownerId);

  // إعادة بحساب وردية أخرى ترجع النتيجة ولا تكرر.
  await call('auth:login', {
    username: 'shift', password: 'shift1234'
  });
  const crossReplay = await call('sales:complete', salePayload);
  eq('cross-account replay same sale id',
    crossReplay.saleId, confirmed.saleId);
  eq('sales count still 1 cross-account', one(
    'SELECT COUNT(*) c FROM sales').c, salesBaseline + 1);
  eq('drawer intact cross-account', cashboxNet(), -1050);

  // بيع جديد مشروع بنفس البيانات ومفتاح جديد يمر (مالك).
  await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  const secondSale = await call('sales:complete', {
    items: [{ id: medicineId, quantity: 20, unit: 'box' }],
    confirmBelowCost: true,
    attempt_key: 'p77-sale-second'
  });
  check('new identical sale with new key succeeds',
    Number.isInteger(secondSale.saleId) &&
    secondSale.saleId !== confirmed.saleId,
    JSON.stringify(secondSale));
  eq('stock 0 after second sale', stock(medicineId), 0);
  eq('drawer -100 after second sale', cashboxNet(), -100);

  // بصمة قديمة بعلم التأكيد داخل payload: تُقبل الإعادة.
  db.prepare(
    'UPDATE completed_attempt_requests SET fingerprint=? ' +
    'WHERE attempt_key=?'
  ).run(JSON.stringify({
    payload: {
      confirmBelowCost: true,
      items: [{ id: medicineId, quantity: 20, unit: 'box' }]
    },
    scope: 'sale_create'
  }), 'p77-sale-confirm');
  const legacyReplay = await call('sales:complete', salePayload);
  eq('legacy flagged fingerprint replay same sale',
    legacyReplay.saleId, confirmed.saleId);
  eq('sales count still 2 after legacy replay', one(
    'SELECT COUNT(*) c FROM sales').c, salesBaseline + 2);
  eq('drawer intact after legacy replay', cashboxNet(), -100);

  // ===== فاتورة شراء مكررة الرقم =====
  const med2 = await call('medicines:add', {
    name: 'دواء فاتورة مكررة 77', barcode: 'P77-002',
    selling_price: 45, min_stock: 0,
    attempt_key: 'p77-med2'
  });
  const medicine2Id = med2.id;
  const purchaseItem = {
    medicineId: medicine2Id, quantity: 10,
    batchNumber: 'LOT-77B', expiryDate: '2028-06-01',
    purchasePrice: 30, sellingPrice: 45
  };
  const original = await call('purchases:complete', {
    supplierId, items: [purchaseItem], notes: '',
    invoiceNumber: 'P77-INV', paidNow: 300,
    paymentMethod: 'cash', attempt_key: 'p77-purchase-a'
  });
  check('original purchase 300', original.success === true,
    JSON.stringify(original));
  eq('stock2 10 after original', stock(medicine2Id), 10);
  eq('drawer -400 after original', cashboxNet(), -400);

  const dupPayload = {
    supplierId, items: [purchaseItem], notes: '',
    invoiceNumber: 'P77-INV', paidNow: 300,
    paymentMethod: 'cash', attempt_key: 'p77-purchase-b'
  };
  rejected('duplicate invoice asks confirm',
    await call('purchases:complete', dupPayload),
    'DUPLICATE_INVOICE:');
  eq('stock2 still 10 before confirm', stock(medicine2Id), 10);
  eq('drawer still -400 before confirm', cashboxNet(), -400);

  const dupConfirmed = await call('purchases:complete', {
    ...dupPayload, confirmDuplicateInvoice: true
  });
  check('confirmed duplicate purchase succeeds',
    dupConfirmed.success === true, JSON.stringify(dupConfirmed));
  eq('duplicate purchase total 300', dupConfirmed.total, 300);
  eq('stock2 20 after confirmed duplicate',
    stock(medicine2Id), 20);
  eq('drawer -700 after confirmed duplicate',
    cashboxNet(), -700);

  // قطع بعد الحفظ: إعادة بلا علم ترجع نفس الفاتورة،
  // فالمجموع 600 لا 900 والمخزون 20 لا 30.
  const dupReplay = await call('purchases:complete', dupPayload);
  eq('duplicate replay same purchase id',
    dupReplay.purchaseId, dupConfirmed.purchaseId);
  eq('purchases for invoice still 2', one(
    "SELECT COUNT(*) c FROM purchases " +
    "WHERE invoice_number='P77-INV'").c, 2);
  eq('stock2 still 20 after replay', stock(medicine2Id), 20);
  eq('drawer still -700 after replay', cashboxNet(), -700);

  const dupReplayConfirmed = await call('purchases:complete', {
    ...dupPayload, confirmDuplicateInvoice: true
  });
  eq('duplicate confirmed replay same id',
    dupReplayConfirmed.purchaseId, dupConfirmed.purchaseId);
  eq('stock2 intact after confirmed replay',
    stock(medicine2Id), 20);

  rejected('purchase same key different data rejected',
    await call('purchases:complete', {
      ...dupPayload,
      items: [{ ...purchaseItem, quantity: 9 }],
      confirmDuplicateInvoice: true
    }), 'مستخدم لطلب مختلف');
  eq('stock2 intact after purchase mismatch',
    stock(medicine2Id), 20);
  eq('drawer intact after purchase mismatch',
    cashboxNet(), -700);

  // بصمة قديمة بعلم التأكيد للشراء تُقبل عند الإعادة.
  db.prepare(
    'UPDATE completed_attempt_requests SET fingerprint=? ' +
    'WHERE attempt_key=?'
  ).run(JSON.stringify({
    payload: {
      confirmDuplicateInvoice: true,
      invoiceNumber: 'P77-INV',
      items: [{
        batchNumber: 'LOT-77B', expiryDate: '2028-06-01',
        medicineId: medicine2Id, purchasePrice: 30,
        quantity: 10, sellingPrice: 45
      }],
      notes: '', paidNow: 300, paymentMethod: 'cash',
      supplierId
    },
    scope: 'purchase_create'
  }), 'p77-purchase-b');
  const dupLegacyReplay = await call(
    'purchases:complete', dupPayload);
  eq('legacy flagged purchase fingerprint replay same id',
    dupLegacyReplay.purchaseId, dupConfirmed.purchaseId);
  eq('stock2 intact after legacy purchase replay',
    stock(medicine2Id), 20);
  eq('drawer intact after legacy purchase replay',
    cashboxNet(), -700);

  // ===== هوية معنوية: ترتيب وتمثيل (رجوع كريم) =====
  const med3 = await call('medicines:add', {
    name: 'دواء ترتيب أ 77', barcode: 'P77-003',
    selling_price: 40, min_stock: 0, attempt_key: 'p77-med3'
  });
  const med4 = await call('medicines:add', {
    name: 'دواء ترتيب ب 77', barcode: 'P77-004',
    selling_price: 30, min_stock: 0, attempt_key: 'p77-med4'
  });
  const med3Id = med3.id;
  const med4Id = med4.id;
  const seed2 = await call('purchases:complete', {
    supplierId,
    items: [
      { medicineId: med3Id, quantity: 10, batchNumber: 'L77C',
        expiryDate: '2028-06-01', purchasePrice: 45,
        sellingPrice: 40 },
      { medicineId: med4Id, quantity: 10, batchNumber: 'L77D',
        expiryDate: '2028-06-01', purchasePrice: 35,
        sellingPrice: 30 }
    ],
    notes: '', invoiceNumber: 'P77-SEED2', paidNow: 800,
    paymentMethod: 'cash', attempt_key: 'p77-seed2'
  });
  check('seed2 purchase 800', seed2.success === true,
    JSON.stringify(seed2));
  eq('drawer -1500 after seed2', cashboxNet(), -1500);

  // بيع صنفين 2×40 + 3×30 = 170 تحت التكلفة، تقسيم صريح.
  const multiSale = await call('sales:complete', {
    items: [
      { id: med3Id, quantity: 2, unit: 'box' },
      { id: med4Id, quantity: 3, unit: 'box' }
    ],
    discount: 0, discountType: 'amount', discountValue: 0,
    customerId: null,
    paidCash: 170, paidCard: 0, paidWallet: 0,
    paidInstapay: 0, paidDeferred: 0,
    confirmBelowCost: true, attempt_key: 'p77-multi-sale'
  });
  check('multi-item below-cost sale 170',
    Number.isInteger(multiSale.saleId) &&
    multiSale.total === 170, JSON.stringify(multiSale));
  eq('med3 stock 8', stock(med3Id), 8);
  eq('med4 stock 7', stock(med4Id), 7);
  eq('drawer -1330 after multi sale', cashboxNet(), -1330);

  // إعادة بترتيب معكوس وبلا تقسيم/خصم/عميل ووحدة غائبة.
  const multiReplay = await call('sales:complete', {
    items: [
      { id: med4Id, quantity: 3 },
      { id: med3Id, quantity: 2 }
    ],
    attempt_key: 'p77-multi-sale'
  });
  eq('reversed untouched-split replay same sale',
    multiReplay.saleId, multiSale.saleId);
  eq('med3 stock intact after reversed replay',
    stock(med3Id), 8);
  eq('drawer intact after reversed replay',
    cashboxNet(), -1330);

  // إعادة بكمية مقسومة على سطرين لنفس الصنف.
  const splitQtyReplay = await call('sales:complete', {
    items: [
      { id: med3Id, quantity: 1, unit: 'box' },
      { id: med4Id, quantity: 3, unit: 'box' },
      { id: med3Id, quantity: 1, unit: 'box' }
    ],
    attempt_key: 'p77-multi-sale'
  });
  eq('split-quantity replay same sale',
    splitQtyReplay.saleId, multiSale.saleId);
  eq('drawer intact after split-quantity replay',
    cashboxNet(), -1330);

  // تطبيع لا يبتلع فرقًا حقيقيًا: خصم أو تقسيم مختلف
  // بنفس المفتاح مرفوض وبلا أثر.
  rejected('same key different discount rejected',
    await call('sales:complete', {
      items: [
        { id: med4Id, quantity: 3, unit: 'box' },
        { id: med3Id, quantity: 2, unit: 'box' }
      ],
      discount: 10, attempt_key: 'p77-multi-sale'
    }), 'مستخدم لطلب مختلف');
  rejected('same key different split rejected',
    await call('sales:complete', {
      items: [
        { id: med3Id, quantity: 2, unit: 'box' },
        { id: med4Id, quantity: 3, unit: 'box' }
      ],
      paidCash: 100, paidCard: 70,
      attempt_key: 'p77-multi-sale'
    }), 'مستخدم لطلب مختلف');
  eq('drawer intact after real-difference rejections',
    cashboxNet(), -1330);

  // شراء مكرر بصنفين ثم إعادة بترتيب معكوس.
  const revItems = [
    { medicineId: med3Id, quantity: 5, batchNumber: 'L77E',
      expiryDate: '2028-06-01', purchasePrice: 45,
      sellingPrice: 40 },
    { medicineId: med4Id, quantity: 5, batchNumber: 'L77F',
      expiryDate: '2028-06-01', purchasePrice: 35,
      sellingPrice: 30 }
  ];
  const revOriginal = await call('purchases:complete', {
    supplierId, items: revItems, notes: '',
    invoiceNumber: 'P77-REV', paidNow: 400,
    paymentMethod: 'cash', attempt_key: 'p77-rev-a'
  });
  check('rev original purchase 400',
    revOriginal.success === true, JSON.stringify(revOriginal));
  const revDup = await call('purchases:complete', {
    supplierId, items: [...revItems].reverse(), notes: '',
    invoiceNumber: 'P77-REV', paidNow: 400,
    paymentMethod: 'cash', confirmDuplicateInvoice: true,
    attempt_key: 'p77-rev-b'
  });
  check('rev duplicate reversed purchase succeeds',
    revDup.success === true, JSON.stringify(revDup));
  eq('med3 stock 18 after rev purchases', stock(med3Id), 18);
  eq('med4 stock 17 after rev purchases', stock(med4Id), 17);
  eq('drawer -2130 after rev purchases', cashboxNet(), -2130);
  const revReplay = await call('purchases:complete', {
    supplierId, items: revItems, notes: '  ',
    invoiceNumber: ' P77-REV ', paidNow: 400,
    paymentMethod: 'cash', attempt_key: 'p77-rev-b'
  });
  eq('purchase replay original order same id',
    revReplay.purchaseId, revDup.purchaseId);
  eq('med3 intact after purchase order replay',
    stock(med3Id), 18);
  eq('drawer intact after purchase order replay',
    cashboxNet(), -2130);

  // بصمة قديمة غير مرتبة وبعلم التأكيد تُطبع عند المقارنة.
  db.prepare(
    'UPDATE completed_attempt_requests SET fingerprint=? ' +
    'WHERE attempt_key=?'
  ).run(JSON.stringify({
    payload: {
      confirmDuplicateInvoice: true,
      invoiceNumber: 'P77-REV',
      items: [...revItems].reverse(),
      notes: '', paidNow: 400, paymentMethod: 'cash',
      supplierId
    },
    scope: 'purchase_create'
  }), 'p77-rev-b');
  const revLegacyReplay = await call('purchases:complete', {
    supplierId, items: revItems, notes: '',
    invoiceNumber: 'P77-REV', paidNow: 400,
    paymentMethod: 'cash', attempt_key: 'p77-rev-b'
  });
  eq('legacy unnormalized purchase fingerprint replay',
    revLegacyReplay.purchaseId, revDup.purchaseId);
  eq('drawer intact after legacy order replay',
    cashboxNet(), -2130);

  // غياب المدفوع الآن = مدفوع كامل عند الخادم، لا صفر.
  const absentPaid = await call('purchases:complete', {
    supplierId,
    items: [{ medicineId: med3Id, quantity: 2,
      batchNumber: 'L77G', expiryDate: '2028-06-01',
      purchasePrice: 45, sellingPrice: 40 }],
    notes: '', invoiceNumber: 'P77-ABSENT',
    paymentMethod: 'card', attempt_key: 'p77-absent-paid'
  });
  check('absent paidNow purchase paid in full by card',
    absentPaid.success === true && absentPaid.paidNow === 90 &&
    absentPaid.due === 0, JSON.stringify(absentPaid));
  eq('med3 stock 20 after absent-paid purchase',
    stock(med3Id), 20);
  eq('drawer intact card absent-paid', cashboxNet(), -2130);
  const explicitFullReplay = await call('purchases:complete', {
    supplierId,
    items: [{ medicineId: med3Id, quantity: 2,
      batchNumber: 'L77G', expiryDate: '2028-06-01',
      purchasePrice: 45, sellingPrice: 40 }],
    notes: '', invoiceNumber: 'P77-ABSENT', paidNow: 90,
    paymentMethod: 'card', attempt_key: 'p77-absent-paid'
  });
  eq('explicit full replay same purchase',
    explicitFullReplay.purchaseId, absentPaid.purchaseId);
  rejected('absent full vs explicit zero rejected',
    await call('purchases:complete', {
      supplierId,
      items: [{ medicineId: med3Id, quantity: 2,
        batchNumber: 'L77G', expiryDate: '2028-06-01',
        purchasePrice: 45, sellingPrice: 40 }],
      notes: '', invoiceNumber: 'P77-ABSENT', paidNow: 0,
      paymentMethod: 'cash', attempt_key: 'p77-absent-paid'
    }), 'مستخدم لطلب مختلف');
  eq('med3 intact after absent/zero rejection',
    stock(med3Id), 20);
  // بصمة قديمة غائبة المدفوع تُطبع لمدفوع كامل.
  db.prepare(
    'UPDATE completed_attempt_requests SET fingerprint=? ' +
    'WHERE attempt_key=?'
  ).run(JSON.stringify({
    payload: {
      invoiceNumber: 'P77-ABSENT',
      items: [{ medicineId: med3Id, quantity: 2,
        batchNumber: 'L77G', expiryDate: '2028-06-01',
        purchasePrice: 45, sellingPrice: 40 }],
      notes: '', paymentMethod: 'card', supplierId
    },
    scope: 'purchase_create'
  }), 'p77-absent-paid');
  const absentLegacyReplay = await call('purchases:complete', {
    supplierId,
    items: [{ medicineId: med3Id, quantity: 2,
      batchNumber: 'L77G', expiryDate: '2028-06-01',
      purchasePrice: 45, sellingPrice: 40 }],
    notes: '', invoiceNumber: 'P77-ABSENT', paidNow: 90,
    paymentMethod: 'card', attempt_key: 'p77-absent-paid'
  });
  eq('legacy absent-paid fingerprint replay same purchase',
    absentLegacyReplay.purchaseId, absentPaid.purchaseId);
  eq('drawer intact after absent legacy replay',
    cashboxNet(), -2130);

  // هوية الخصم بالمبلغ الفعلي: 5.25 تُحفظ 5.50.
  const med5 = await call('medicines:add', {
    name: 'دواء خصم 77', barcode: 'P77-005',
    selling_price: 100, min_stock: 0, attempt_key: 'p77-med5'
  });
  const med5Id = med5.id;
  await call('purchases:complete', {
    supplierId,
    items: [{ medicineId: med5Id, quantity: 10,
      batchNumber: 'L77H', expiryDate: '2028-06-01',
      purchasePrice: 110, sellingPrice: 100 }],
    notes: '', invoiceNumber: 'P77-SEED5', paidNow: 1100,
    paymentMethod: 'cash', attempt_key: 'p77-seed5'
  });
  eq('drawer -3230 after med5 seed', cashboxNet(), -3230);
  const discountSale = await call('sales:complete', {
    items: [{ id: med5Id, quantity: 2, unit: 'box' }],
    discount: 5.5, discountType: 'amount',
    discountValue: 5.25, confirmBelowCost: true,
    attempt_key: 'p77-discount-sale'
  });
  check('discount 5.25 recorded 5.50 net 194.50',
    discountSale.total === 194.5, JSON.stringify(discountSale));
  eq('drawer -3035.50 after discount sale',
    cashboxNet(), -3035.5);
  const discountReplay = await call('sales:complete', {
    items: [{ id: med5Id, quantity: 2, unit: 'box' }],
    discount: 5.5, discountType: 'amount',
    discountValue: 5.5, attempt_key: 'p77-discount-sale'
  });
  eq('discount rewritten 5.50 replay same sale',
    discountReplay.saleId, discountSale.saleId);
  const percentSale = await call('sales:complete', {
    items: [{ id: med5Id, quantity: 2, unit: 'box' }],
    discount: 10, discountType: 'percent',
    discountValue: 5, confirmBelowCost: true,
    attempt_key: 'p77-percent-sale'
  });
  check('percent discount sale net 190',
    percentSale.total === 190, JSON.stringify(percentSale));
  const percentReplay = await call('sales:complete', {
    items: [{ id: med5Id, quantity: 2, unit: 'box' }],
    discount: 10, discountType: 'amount',
    discountValue: 10, attempt_key: 'p77-percent-sale'
  });
  eq('percent vs amount replay same sale',
    percentReplay.saleId, percentSale.saleId);
  eq('drawer -2845.50 after percent sale',
    cashboxNet(), -2845.5);
  // بصمة قديمة خصم بلا نوع/قيمة مقابل إعادة الواجهة.
  db.prepare(
    'UPDATE completed_attempt_requests SET fingerprint=? ' +
    'WHERE attempt_key=?'
  ).run(JSON.stringify({
    payload: {
      discount: 10,
      items: [{ id: med5Id, quantity: 2, unit: 'box' }]
    },
    scope: 'sale_create'
  }), 'p77-percent-sale');
  const percentLegacyReplay = await call('sales:complete', {
    items: [{ id: med5Id, quantity: 2, unit: 'box' }],
    discount: 10, discountType: 'amount',
    discountValue: 10, attempt_key: 'p77-percent-sale'
  });
  eq('legacy discount fingerprint replay same sale',
    percentLegacyReplay.saleId, percentSale.saleId);

  // تقسيم مختلط بفرق قرش: الكاش المسجل مشتق.
  const mixedSale = await call('sales:complete', {
    items: [
      { id: med3Id, quantity: 2, unit: 'box' },
      { id: med4Id, quantity: 3, unit: 'box' }
    ],
    paidCash: 99.99, paidCard: 70, paidWallet: 0,
    paidInstapay: 0, paidDeferred: 0,
    confirmBelowCost: true, attempt_key: 'p77-mixed-sale'
  });
  check('mixed split sale recorded cash 100',
    mixedSale.paidCash === 100 && mixedSale.paidCard === 70,
    JSON.stringify(mixedSale));
  eq('drawer -2745.50 after mixed sale', cashboxNet(), -2745.5);
  const mixedReplay = await call('sales:complete', {
    items: [
      { id: med4Id, quantity: 3, unit: 'box' },
      { id: med3Id, quantity: 2, unit: 'box' }
    ],
    paidCash: 100, paidCard: 70,
    attempt_key: 'p77-mixed-sale'
  });
  eq('recorded split replay same sale',
    mixedReplay.saleId, mixedSale.saleId);
  rejected('non-cash cent difference rejected',
    await call('sales:complete', {
      items: [
        { id: med3Id, quantity: 2, unit: 'box' },
        { id: med4Id, quantity: 3, unit: 'box' }
      ],
      paidCash: 100.01, paidCard: 69.99,
      attempt_key: 'p77-mixed-sale'
    }), 'مستخدم لطلب مختلف');
  eq('drawer intact after mixed replays',
    cashboxNet(), -2745.5);

  // أسماء دفع بديلة في الشراء بمعناها.
  const aliasPurchase = await call('purchases:complete', {
    supplierId,
    items: [{ medicineId: med3Id, quantity: 1,
      batchNumber: 'L77I', expiryDate: '2028-06-01',
      purchasePrice: 45, sellingPrice: 40 }],
    notes: '', invoiceNumber: 'P77-ALIAS',
    paid_now: 0, payment_method: 'card',
    attempt_key: 'p77-alias-purchase'
  });
  check('alias paid_now 0 recorded due 45',
    aliasPurchase.success === true &&
    aliasPurchase.paidNow === 0 && aliasPurchase.due === 45,
    JSON.stringify(aliasPurchase));
  const aliasReplay = await call('purchases:complete', {
    supplierId,
    items: [{ medicineId: med3Id, quantity: 1,
      batchNumber: 'L77I', expiryDate: '2028-06-01',
      purchasePrice: 45, sellingPrice: 40 }],
    notes: '', invoiceNumber: 'P77-ALIAS',
    paidNow: 0, paymentMethod: 'card',
    attempt_key: 'p77-alias-purchase'
  });
  eq('alias vs explicit zero replay same purchase',
    aliasReplay.purchaseId, aliasPurchase.purchaseId);
  rejected('alias zero vs explicit full rejected',
    await call('purchases:complete', {
      supplierId,
      items: [{ medicineId: med3Id, quantity: 1,
        batchNumber: 'L77I', expiryDate: '2028-06-01',
        purchasePrice: 45, sellingPrice: 40 }],
      notes: '', invoiceNumber: 'P77-ALIAS',
      paidNow: 45, paymentMethod: 'cash',
      attempt_key: 'p77-alias-purchase'
    }), 'مستخدم لطلب مختلف');
  rejected('purchase without items Arabic error not TypeError',
    await call('purchases:complete', {
      supplierId, attempt_key: 'p77-no-items'
    }), 'بيانات فاتورة الشراء غير صحيحة');
  eq('drawer intact after alias cases', cashboxNet(), -2745.5);

  // قرش زائد في غير النقدي وكاش صفر: يُسجل أقل بقرش.
  const cascadeCard = await call('sales:complete', {
    items: [
      { id: med3Id, quantity: 2, unit: 'box' },
      { id: med4Id, quantity: 3, unit: 'box' }
    ],
    paidCash: 0, paidCard: 170.01,
    confirmBelowCost: true, attempt_key: 'p77-cascade-card'
  });
  check('card 170.01 recorded 170 cash 0',
    cascadeCard.paidCard === 170 && cascadeCard.paidCash === 0,
    JSON.stringify(cascadeCard));
  const cascadeCardReplay = await call('sales:complete', {
    items: [
      { id: med4Id, quantity: 3, unit: 'box' },
      { id: med3Id, quantity: 2, unit: 'box' }
    ],
    paidCash: 0, paidCard: 170,
    attempt_key: 'p77-cascade-card'
  });
  eq('recorded card split replay same sale',
    cascadeCardReplay.saleId, cascadeCard.saleId);
  const cascadeWallet = await call('sales:complete', {
    items: [{ id: med5Id, quantity: 2, unit: 'box' }],
    paidCash: 0, paidWallet: 200.01,
    confirmBelowCost: true, attempt_key: 'p77-cascade-wallet'
  });
  check('wallet 200.01 recorded 200',
    cascadeWallet.paidWallet === 200,
    JSON.stringify(cascadeWallet));
  const cascadeWalletReplay = await call('sales:complete', {
    items: [{ id: med5Id, quantity: 2, unit: 'box' }],
    paidCash: 0, paidWallet: 200,
    attempt_key: 'p77-cascade-wallet'
  });
  eq('recorded wallet split replay same sale',
    cascadeWalletReplay.saleId, cascadeWallet.saleId);
  eq('drawer intact after cascade replays',
    cashboxNet(), -2745.5);
  rejected('purchase items [null] Arabic error',
    await call('purchases:complete', {
      supplierId, items: [null], paidNow: 0,
      attempt_key: 'p77-null-item'
    }), 'بيانات أحد الأصناف غير صحيحة');

  // قرش غير نقدي: كاش كافٍ يبقى مسجلًا، ووسيلة ثانية
  // حاملة للقرش يخصمه الخادم من الأولى.
  const med6 = await call('medicines:add', {
    name: 'دواء قرش تقسيم 77', barcode: 'P77-006',
    selling_price: 85, min_stock: 0, attempt_key: 'p77-med6'
  });
  const med6Id = med6.id;
  await call('purchases:complete', {
    supplierId,
    items: [{ medicineId: med6Id, quantity: 20,
      batchNumber: 'L77J', expiryDate: '2028-06-01',
      purchasePrice: 90, sellingPrice: 85 }],
    notes: '', invoiceNumber: 'P77-SEED6', paidNow: 1800,
    paymentMethod: 'cash', attempt_key: 'p77-seed6'
  });
  const centSale = (split, key) => call('sales:complete', {
    items: [{ id: med6Id, quantity: 2, unit: 'box' }],
    ...split, confirmBelowCost: true, attempt_key: key
  });
  const centReplay = (split, key) => call('sales:complete', {
    items: [{ id: med6Id, quantity: 2, unit: 'box' }],
    ...split, attempt_key: key
  });
  const enoughCash = await centSale(
    { paidCash: 99.99, paidCard: 70.01 }, 'p77-cent-enough');
  check('card 70.01 with enough cash recorded as-is',
    enoughCash.paidCard === 70.01 &&
    enoughCash.paidCash === 99.99, JSON.stringify(enoughCash));
  rejected('70.01/99.99 vs 70/100 rejected',
    await centReplay(
      { paidCash: 100, paidCard: 70 }, 'p77-cent-enough'),
    'مستخدم لطلب مختلف');
  const tinyCard = await centSale(
    { paidCash: 169.99, paidCard: 0.01 }, 'p77-cent-tiny');
  check('card 0.01 recorded as-is',
    tinyCard.paidCard === 0.01, JSON.stringify(tinyCard));
  rejected('0.01 card vs cash-full rejected',
    await centReplay({ paidCash: 170 }, 'p77-cent-tiny'),
    'مستخدم لطلب مختلف');
  const secondWallet = await centSale(
    { paidCash: 0, paidCard: 50, paidWallet: 120.01 },
    'p77-cent-second-wallet');
  check('card50 wallet120.01 recorded 49.99/120.01',
    secondWallet.paidCard === 49.99 &&
    secondWallet.paidWallet === 120.01,
    JSON.stringify(secondWallet));
  const secondWalletReplay = await centReplay(
    { paidCash: 0, paidCard: 49.99, paidWallet: 120.01 },
    'p77-cent-second-wallet');
  eq('recorded second-method split replay same sale',
    secondWalletReplay.saleId, secondWallet.saleId);
  const secondInstapay = await centSale(
    { paidCash: 0, paidWallet: 50, paidInstapay: 120.01 },
    'p77-cent-second-instapay');
  check('wallet50 instapay120.01 recorded 49.99/120.01',
    secondInstapay.paidWallet === 49.99 &&
    secondInstapay.paidInstapay === 120.01,
    JSON.stringify(secondInstapay));
  const secondInstapayReplay = await centReplay(
    { paidCash: 0, paidWallet: 49.99, paidInstapay: 120.01 },
    'p77-cent-second-instapay');
  eq('recorded wallet/instapay split replay same sale',
    secondInstapayReplay.saleId, secondInstapay.saleId);
  eq('med6 stock 12 after four cent sales', stock(med6Id), 12);

  // حدا عبور الصفر: هوية التقسيم = صورته المسجلة.
  const crossDown = await centSale(
    { paidCash: 0.01, paidCard: 170 }, 'p77-cross-down');
  check('cash 0.01 card 170 recorded 0/170',
    crossDown.paidCash === 0 && crossDown.paidCard === 170,
    JSON.stringify(crossDown));
  const crossDownReplay = await centReplay(
    { paidCash: 0, paidCard: 170 }, 'p77-cross-down');
  eq('cross-down recorded replay same sale',
    crossDownReplay.saleId, crossDown.saleId);
  const crossUp = await centSale(
    { paidCash: 0, paidCard: 169.99 }, 'p77-cross-up');
  check('cash 0 card 169.99 recorded 0.01/169.99',
    crossUp.paidCash === 0.01 && crossUp.paidCard === 169.99,
    JSON.stringify(crossUp));
  const crossUpReplay = await centReplay(
    { paidCash: 0.01, paidCard: 169.99 }, 'p77-cross-up');
  eq('cross-up recorded replay same sale',
    crossUpReplay.saleId, crossUp.saleId);
  const absentCash = await centSale(
    { paidCard: 169.99 }, 'p77-absent-cash');
  check('absent cash card 169.99 recorded 0.01/169.99',
    absentCash.paidCash === 0.01, JSON.stringify(absentCash));
  const absentCashReplay = await centReplay(
    { paidCash: 0.01, paidCard: 169.99 }, 'p77-absent-cash');
  eq('absent-cash recorded replay same sale',
    absentCashReplay.saleId, absentCash.saleId);
  // بصمة خام قديمة بمفتاح جديد لا تعرفه ذاكرة العملية:
  // المسار الدائم وحده يحسم بعد إعادة تشغيل.
  db.prepare(
    'INSERT INTO completed_attempt_requests ' +
    '(attempt_key, scope, actor_id, fingerprint, result_json) ' +
    'VALUES (?, ?, ?, ?, ?)'
  ).run('p77-legacy-cross', 'sale_create', ownerId,
    JSON.stringify({
      actorId: ownerId,
      payload: {
        confirmBelowCost: true,
        items: [{ id: med6Id, quantity: 2, unit: 'box' }],
        paidCash: 0.01, paidCard: 170
      },
      scope: 'sale_create'
    }),
    JSON.stringify({ saleId: crossDown.saleId, total: 170 }));
  const legacyCrossReplay = await centReplay(
    { paidCash: 0, paidCard: 170 }, 'p77-legacy-cross');
  eq('legacy raw fingerprint durable replay same sale',
    legacyCrossReplay.saleId, crossDown.saleId);
  eq('med6 stock 6 after cross sales', stock(med6Id), 6);

  // ===== هوية الواجهة: نفس المفتاح قبل التأكيد وبعده =====
  const html = fs.readFileSync(
    path.join(REPO, 'index.html'), 'utf8');
  const segment = html.slice(
    html.indexOf('function attemptIdentityCents'),
    html.indexOf('let saleItems')
  );
  check('UI attempt segment found', segment.length > 500);
  const store = new Map();
  const context = {
    console,
    crypto: require('crypto').webcrypto,
    window: {
      crypto: require('crypto').webcrypto,
      localStorage: {
        getItem: (k) => store.has(k) ? store.get(k) : null,
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(
    'const pendingAttemptKeys = {};\n' + segment +
    '\nthis.__api = { durableAttemptKeyFor, ' +
    'clearDurableAttemptKey, pendingAttemptKeys };',
    context
  );
  const ui = context.__api;
  const uiPayload = {
    items: [{ medicineId: 1, quantity: 20, unit: 'box' }]
  };
  const key1 = ui.durableAttemptKeyFor('sale', uiPayload);
  const key2 = ui.durableAttemptKeyFor('sale', {
    ...uiPayload, confirmBelowCost: true, attempt_key: key1
  });
  check('UI confirm retry keeps same key', key1 === key2,
    key1 + ' vs ' + key2);
  // إعادة تشغيل: ذاكرة فارغة وتخزين باقٍ، إعادة بلا علم.
  delete ui.pendingAttemptKeys.sale;
  const key3 = ui.durableAttemptKeyFor('sale', uiPayload);
  check('UI restart re-entry keeps same key', key3 === key1,
    key3 + ' vs ' + key1);
  // مفتاح معلّق قديم ببصمة لا تُعاد حسابها: يُجرَّب أولًا.
  store.set('bershama-pending-attempt:purchase',
    JSON.stringify({ fingerprint: 'legacy-unknown',
      key: 'purchase-legacy-key' }));
  const legacyKey = ui.durableAttemptKeyFor('purchase', {
    supplierId: 1, items: []
  });
  check('UI legacy pending purchase key tried first',
    legacyKey === 'purchase-legacy-key', legacyKey);
  // 2.19.28: أي نوع ببصمة مختلفة يُجرَّب مفتاحه المعلّق
  // أولًا والخادم يحسم، فلا تتكرر عملية مسجلة بصمت.
  store.set('bershama-pending-attempt:expense-add',
    JSON.stringify({ fingerprint: 'other', key: 'old-exp' }));
  const expenseKey = ui.durableAttemptKeyFor('expense-add', {
    title: 'x', amount: 5, category: 'y'
  });
  check('UI other kind mismatch reuses pending key',
    expenseKey === 'old-exp', expenseKey);
  // ترتيب معكوس وتقسيم غير ملموس: نفس مفتاح الواجهة.
  const uiMulti1 = ui.durableAttemptKeyFor('sale', {
    items: [
      { id: 3, quantity: 2, unit: 'box' },
      { id: 4, quantity: 3, unit: 'box' }
    ],
    discount: 0, discountType: 'amount', discountValue: 0,
    paidCash: 170, paidCard: 0, paidWallet: 0,
    paidInstapay: 0, paidDeferred: 0
  });
  delete ui.pendingAttemptKeys.sale;
  const uiMulti2 = ui.durableAttemptKeyFor('sale', {
    items: [
      { id: 4, quantity: 3 },
      { id: 3, quantity: 2 }
    ]
  });
  check('UI reversed untouched split keeps same key',
    uiMulti1 === uiMulti2, uiMulti1 + ' vs ' + uiMulti2);

  console.log('phase77 node: ' + (checks - failures) +
    '/' + checks);
  if (failures > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
