'use strict';

// المرحلة 103: دفعات المورد ومرتجع البيع ونهاية الشهر
// (جولات 2026-12-23: 1927 و1942 و1957).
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase103-'));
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

  const mkSupplier = async (name, key) => {
    const created = await call('suppliers:add', {
      name, attempt_key: key
    });
    check('supplier ' + name, Number.isInteger(created.id),
      JSON.stringify(created));
    return created.id;
  };
  const supA = await mkSupplier('مورد أ 103', 'p103-sup-a');
  const supB = await mkSupplier('مورد ب 103', 'p103-sup-b');
  const supC = await mkSupplier('مورد ج 103', 'p103-sup-c');
  const supD = await mkSupplier('مورد د 103', 'p103-sup-d');
  const supE = await mkSupplier('مورد هـ 103', 'p103-sup-e');

  const med = await call('medicines:add', {
    name: 'دواء المرحلة 103', barcode: 'P103-001',
    selling_price: 300, min_stock: 0,
    attempt_key: 'p103-med'
  });
  const med2 = await call('medicines:add', {
    name: 'دواء ثان 103', barcode: 'P103-002',
    selling_price: 150, min_stock: 0,
    attempt_key: 'p103-med2'
  });
  check('medicines add',
    Number.isInteger(med.id) && Number.isInteger(med2.id),
    JSON.stringify([med, med2]));

  const buy = async (supplierId, medicineId, quantity,
    purchasePrice, sellingPrice, paidNow, key, method) => {
    const result = await call('purchases:complete', {
      supplierId,
      items: [{
        medicineId, quantity,
        batchNumber: 'L' + key,
        expiryDate: '2028-06-01',
        purchasePrice, sellingPrice
      }],
      notes: '', invoiceNumber: key,
      paidNow, paymentMethod: method || 'cash',
      attempt_key: key
    });
    check('purchase ' + key, result.success === true,
      JSON.stringify(result));
    return result.purchaseId;
  };
  const statement = async (supplierId) =>
    call('suppliers:getStatement', { supplierId });
  const purchaseItemId = (purchaseId) => one(
    'SELECT id FROM purchase_items WHERE purchase_id=?',
    purchaseId).id;

  // ===== مورد: عكس دفعة كاش خاطئة =====
  // 30 علبة × 200 = 6000، مدفوع الآن 1000، مستحق 5000.
  const purchase1 = await buy(
    supA, med.id, 30, 200, 300, 1000, 'p103-buy-1');
  eq('drawer after paid-now', cashboxNet(), -1000);
  eq('due A 5000', (await statement(supA)).balance_due, 5000);

  // دفعة خاطئة 4000 (المقصود 400).
  const wrongPay = await call('suppliers:pay', {
    supplierId: supA, amount: 4000, paymentMethod: 'cash',
    attempt_key: 'p103-pay-wrong'
  });
  check('wrong payment recorded', wrongPay.success === true,
    JSON.stringify(wrongPay));
  eq('due A after wrong pay', wrongPay.balance_due, 1000);
  eq('drawer after wrong pay', cashboxNet(), -5000);

  rejected('reverse without reason refused',
    await call('suppliers:reversePayment', {
      paymentId: wrongPay.id, reason: '  '
    }), 'سبب عكس الدفعة');
  rejected('reverse unknown payment refused',
    await call('suppliers:reversePayment', {
      paymentId: 999999, reason: 'غلطة'
    }), 'الدفعة غير موجودة');

  // حساب وردية لا يعكس ولا ينقل.
  await makeUser('cashier103', SHIFT, []);
  await loginAs('cashier103', 'pass1234');
  rejected('shift cannot reverse supplier payment',
    await call('suppliers:reversePayment', {
      paymentId: wrongPay.id, reason: 'غلطة'
    }), 'المالك فقط');
  rejected('shift cannot move purchase supplier',
    await call('purchases:moveSupplier', {
      purchaseId: purchase1, supplierId: supC
    }), 'المالك فقط');
  await loginAs('demo', 'demo1234');

  const reversed = await call('suppliers:reversePayment', {
    paymentId: wrongPay.id, reason: 'اتكتبت 4000 بدل 400'
  });
  check('cash reversal succeeds', reversed.success === true,
    JSON.stringify(reversed));
  eq('due A restored 5000', reversed.balance_due, 5000);
  eq('drawer restored', cashboxNet(), -1000);
  check('payment row gone', !one(
    'SELECT id FROM supplier_payments WHERE id=?', wrongPay.id));
  const cashReversalRow = one(
    "SELECT direction, amount, created_by FROM " +
    "cashbox_transactions WHERE source='supplier_payment' " +
    'AND reference_id=? AND direction=?', wrongPay.id, 'in');
  check('cashbox reversal in, stamped original payer',
    !!cashReversalRow &&
    Number(cashReversalRow.amount) === 4000 &&
    Number(cashReversalRow.created_by) === Number(ownerId),
    JSON.stringify(cashReversalRow));
  const reversalAudit = one(
    "SELECT details FROM audit_log WHERE action=" +
    "'supplier_payment_reversal' AND entity_id=?", wrongPay.id);
  check('reversal audit with reason and balance',
    !!reversalAudit &&
    reversalAudit.details.includes('اتكتبت 4000 بدل 400') &&
    reversalAudit.details.includes('5000'),
    reversalAudit && reversalAudit.details);
  rejected('double reversal refused',
    await call('suppliers:reversePayment', {
      paymentId: wrongPay.id, reason: 'تاني'
    }), 'الدفعة غير موجودة');

  // ===== مورد: عكس دفعة فيزا يعكس تسويتها =====
  const cardPay = await call('suppliers:pay', {
    supplierId: supA, amount: 2000, paymentMethod: 'card',
    attempt_key: 'p103-pay-card'
  });
  eq('due A after card pay', cardPay.balance_due, 3000);
  eq('drawer untouched by card', cashboxNet(), -1000);
  const shiftRange = {
    userId: ownerId,
    from: new Date(Date.now() - 3600000).toISOString(),
    to: new Date(Date.now() + 3600000).toISOString()
  };
  let summary = await call('reports:shiftSummary', shiftRange);
  eq('shift supplier card out 2000',
    summary.supplier_out_card_total, 2000);
  const cardReversed = await call('suppliers:reversePayment', {
    paymentId: cardPay.id, reason: 'دفعة فيزا خاطئة'
  });
  eq('due A restored after card reversal',
    cardReversed.balance_due, 5000);
  summary = await call('reports:shiftSummary', shiftRange);
  eq('shift supplier card out back to 0',
    summary.supplier_out_card_total, 0);
  eq('drawer still untouched', cashboxNet(), -1000);

  // ===== مورد: حارس مرتجع الفائض اللاحق =====
  // فاتورة ب 10×200=2000 آجلة، سُددت كاملة ثم رُجع نصفها
  // فائضًا نقديًا 1000 من المورد؛ عكس الدفعة يُرفض.
  const purchaseB = await buy(
    supB, med.id, 10, 200, 300, 0, 'p103-buy-b');
  const payB = await call('suppliers:pay', {
    supplierId: supB, amount: 2000, paymentMethod: 'cash',
    attempt_key: 'p103-pay-b'
  });
  eq('due B zero', payB.balance_due, 0);
  const returnB = await call('purchases:return', {
    purchaseId: purchaseB,
    items: [{ purchaseItemId: purchaseItemId(purchaseB),
      quantity: 5 }],
    reason: 'مرتجع فائض 103', refund_method: 'cash',
    attempt_key: 'p103-return-b'
  });
  check('surplus purchase return', returnB.success === true,
    JSON.stringify(returnB));
  eq('surplus cash refund 1000', returnB.cashRefund, 1000);
  rejected('reverse after surplus return refused',
    await call('suppliers:reversePayment', {
      paymentId: payB.id, reason: 'غلطة'
    }), 'فائض');
  eq('due B still zero',
    (await statement(supB)).balance_due, 0);

  // ===== مورد: عمود إزاحة المرتجع في الفواتير المستحقة =====
  // 100×100=10000 آجلة، مرتجع 10 إزاحته 1000، متبقٍّ 9000.
  const purchaseE = await buy(
    supE, med2.id, 100, 100, 150, 0, 'p103-buy-e');
  const returnE = await call('purchases:return', {
    purchaseId: purchaseE,
    items: [{ purchaseItemId: purchaseItemId(purchaseE),
      quantity: 10 }],
    reason: 'مرتجع إزاحة 103', refund_method: 'cash',
    attempt_key: 'p103-return-e'
  });
  eq('offset return dueOffset 1000', returnE.dueOffset, 1000);
  const statementE = await statement(supE);
  const openE = (statementE.open_invoices || [])[0] || {};
  eq('open invoice total 10000', openE.total, 10000);
  eq('open invoice due_offset 1000', openE.due_offset, 1000);
  eq('open invoice due 9000', openE.due, 9000);
  eq('open invoice identity closes',
    Number(openE.total) - Number(openE.paid_now) -
      Number(openE.allocated_payments) -
      Number(openE.due_offset),
    Number(openE.due));

  // ===== مورد: نقل فاتورة لمورد صحيح =====
  // فاتورة على أ مدفوعة كاملة (لا دفعات لاحقة/مرتجعات).
  const purchaseMove = await buy(
    supA, med2.id, 10, 100, 150, 1000, 'p103-buy-move');
  const moved = await call('purchases:moveSupplier', {
    purchaseId: purchaseMove, supplierId: supC
  });
  check('move succeeds', moved.success === true,
    JSON.stringify(moved));
  check('move result old/new',
    moved.oldSupplierId === supA &&
    moved.newSupplierId === supC &&
    moved.oldSupplierName === 'مورد أ 103' &&
    moved.newSupplierName === 'مورد ج 103',
    JSON.stringify(moved));
  const moveAudit = one(
    "SELECT details FROM audit_log WHERE action=" +
    "'purchase_supplier_move' AND entity_id=?", purchaseMove);
  check('move audit old and new names',
    !!moveAudit &&
    moveAudit.details.includes('مورد أ 103') &&
    moveAudit.details.includes('مورد ج 103'),
    moveAudit && moveAudit.details);
  eq('statement C purchases include moved',
    (await statement(supC)).totals.total_purchases, 1000);
  rejected('move to same supplier refused',
    await call('purchases:moveSupplier', {
      purchaseId: purchaseMove, supplierId: supC
    }), 'أصلًا');
  rejected('move with purchase return refused',
    await call('purchases:moveSupplier', {
      purchaseId: purchaseB, supplierId: supC
    }), 'مرتجع شراء');
  rejected('move unknown supplier refused',
    await call('purchases:moveSupplier', {
      purchaseId: purchaseMove, supplierId: 999999
    }), 'المورد الجديد غير موجود');

  // دفعة لاحقة مخصصة للأقدم (فاتورة أ الأولى): نقلها يُرفض.
  const payA500 = await call('suppliers:pay', {
    supplierId: supA, amount: 500, paymentMethod: 'cash',
    attempt_key: 'p103-pay-a500'
  });
  eq('due A after 500 pay', payA500.balance_due, 4500);
  rejected('move with allocated payment refused',
    await call('purchases:moveSupplier', {
      purchaseId: purchase1, supplierId: supC
    }), 'دفعات سداد لاحقة');

  // فائض بركة عند المورد الجديد: د سدد 1000 ثم مرتجع فائض
  // 500 فبركته زائدة؛ نقل فاتورة آجلة إليه يُرفض صراحة.
  const purchaseD = await buy(
    supD, med2.id, 10, 100, 150, 0, 'p103-buy-d');
  await call('suppliers:pay', {
    supplierId: supD, amount: 1000, paymentMethod: 'cash',
    attempt_key: 'p103-pay-d'
  });
  await call('purchases:return', {
    purchaseId: purchaseD,
    items: [{ purchaseItemId: purchaseItemId(purchaseD),
      quantity: 5 }],
    reason: 'مرتجع د 103', refund_method: 'cash',
    attempt_key: 'p103-return-d'
  });
  // بركة زائدة لا تنشأ من المسارات العادية (سقف السداد
  // وسقف الإزاحة يحفظانها)؛ تُزرع صفًا قديمًا مباشرة
  // لاختبار الحارس الدفاعي نفسه.
  db.prepare(
    'INSERT INTO supplier_payments ' +
    '(supplier_id, amount, payment_method) VALUES (?, ?, ?)'
  ).run(supD, 700, 'cash');
  const purchaseMove2 = await buy(
    supC, med2.id, 10, 100, 150, 0, 'p103-buy-move2');
  rejected('move into excess-pool supplier refused',
    await call('purchases:moveSupplier', {
      purchaseId: purchaseMove2, supplierId: supD
    }), 'زائدة');

  // ===== مرتجع بيع: هوية وتكرار معلّم وشارة =====
  const cust = await call('customers:add', {
    name: 'عميل مرتجع 103', phone: '01001030103'
  });
  check('customer add', Number.isInteger(cust.id),
    JSON.stringify(cust));
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 2, unit: 'box' }],
    paidCash: 600, customerId: cust.id,
    attempt_key: 'p103-sale-1'
  });
  check('cash sale', !!sale.saleId, JSON.stringify(sale));
  const details = await call('sales:getReturnDetails', sale.saleId);
  check('return details customer name',
    details.sale.customer_name === 'عميل مرتجع 103',
    JSON.stringify(details.sale));
  check('return details sale date',
    !!details.sale.created_at);
  const saleItem = one(
    'SELECT id FROM sale_items WHERE sale_id=?', sale.saleId);
  const drawerBeforeReturn = cashboxNet();
  const retPayload = {
    saleId: sale.saleId,
    items: [{ saleItemId: saleItem.id, quantity: 1 }],
    reason: 'العميل غيّر رأيه 103',
    attempt_key: 'p103-sale-return-1'
  };
  const ret = await call('sales:return', retPayload);
  check('sale return succeeds', ret.success === true,
    JSON.stringify(ret));
  eq('sale return cash 300', ret.cashRefund, 300);
  check('fresh return not marked duplicate',
    !ret.duplicateAttempt);
  const returnsCount = () => one(
    'SELECT COUNT(*) AS n FROM sale_returns WHERE sale_id=?',
    sale.saleId).n;
  eq('one return row', returnsCount(), 1);
  eq('drawer out 300', cashboxNet(), drawerBeforeReturn - 300);

  const retRepeat = await call('sales:return', retPayload);
  check('repeat marked duplicateAttempt',
    retRepeat.duplicateAttempt === true,
    JSON.stringify(retRepeat));
  check('repeat original id and time',
    retRepeat.originalReturnId === ret.returnId &&
    retRepeat.originalReturnDate === ret.returnDate,
    JSON.stringify(retRepeat));
  eq('still one return row', returnsCount(), 1);
  eq('drawer unchanged by repeat',
    cashboxNet(), drawerBeforeReturn - 300);

  const salesList = await call('sales:getAll');
  const listed = salesList.find(row => row.id === sale.saleId);
  eq('sales register returned_total 300',
    listed && listed.returned_total, 300);

  // مرتجع فيزا خالص: سبب إلزامي لأن مالًا يخرج فعلًا
  // (بند أمان 13)، وبنفس مفتاح المحاولة بعد كتابته.
  const saleCard = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    paidCard: 300, attempt_key: 'p103-sale-card'
  });
  const cardItem = one(
    'SELECT id FROM sale_items WHERE sale_id=?', saleCard.saleId);
  const retCardNoReason = await call('sales:return', {
    saleId: saleCard.saleId,
    items: [{ saleItemId: cardItem.id, quantity: 1 }],
    reason: '', attempt_key: 'p103-sale-return-card'
  });
  check('card-only return without reason refused',
    retCardNoReason.success === false,
    JSON.stringify(retCardNoReason));
  const retCard = await call('sales:return', {
    saleId: saleCard.saleId,
    items: [{ saleItemId: cardItem.id, quantity: 1 }],
    reason: 'مرتجع فيزا 103', attempt_key: 'p103-sale-return-card'
  });
  check('card-only return with reason passes same key',
    retCard.success === true, JSON.stringify(retCard));
  eq('card refund 300', retCard.cardRefund, 300);
  eq('cash refund zero', retCard.cashRefund, 0);

  // ===== نهاية شهر: ورقة اقرأني آخر ورقة والأعمدة ثابتة =====
  const indexSource = fs.readFileSync(
    path.join(REPO, 'index.js'), 'utf8');
  const tablesMatch = /const EXPORT_TABLES = \[([\s\S]*?)\];/
    .exec(indexSource);
  const exportTables = tablesMatch[1]
    .match(/'([a-z_]+)'/g).map(text => text.slice(1, -1));
  eq('export tables count 32', exportTables.length, 32);
  check('supplier_payments exported',
    exportTables.includes('supplier_payments'));
  check('opening_balances exported',
    exportTables.includes('opening_balances'));
  const readmeFn = /function buildExportReadmeTable[\s\S]*?\n\}/
    .exec(indexSource)[0];
  const readme = vm.runInNewContext(
    readmeFn + '\nbuildExportReadmeTable("2026-12-24");',
    { EXPORT_TABLES: exportTables });
  check('readme name and columns',
    readme.name === 'اقرأني' &&
    readme.columns.join('|') === 'الموضوع|الشرح');
  const readmeText = readme.rows.flat().join(' ');
  check('readme covers UTC and expenses duplication',
    readmeText.includes('UTC') &&
    readmeText.includes('expense_movements') &&
    readmeText.includes('لا تجمع'));
  check('readme covers sensitive content',
    readmeText.includes('سجل العمليات') &&
    readmeText.includes('ملاحظات الورديات') &&
    readmeText.includes('تليفونات'));
  const { buildXlsx, parseXlsx } = require(
    path.join(REPO, 'xlsx.js'));
  const workbook = buildXlsx([
    { name: 'medicines', rows: [['id', 'name'], [1, 'دواء']] },
    { name: readme.name,
      rows: [readme.columns, ...readme.rows] }
  ]);
  const parsedFirst = parseXlsx(workbook);
  check('medicines sheet stays first for re-import',
    parsedFirst[0][0] === 'id' &&
    parsedFirst[0][1] === 'name',
    JSON.stringify(parsedFirst[0]));

  console.log('phase103-node: ' +
    (checks - failures) + '/' + checks);
  if (failures > 0) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
