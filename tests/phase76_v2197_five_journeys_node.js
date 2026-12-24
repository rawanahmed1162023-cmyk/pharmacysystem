'use strict';

// المرحلة 76 (2.19.7): خمس رحلات لوكشة واحدة كاملة على
// المعالجات الحقيقية في index.js كلها بقاعدة تدريب مؤقتة:
// مالك، كاشير، متدرب بلا صلاحية، حرامي/هاكر، ومستخدم
// بيغلط مع قطع مفاجئ وإعادة بمستخدم آخر. أرقام مستقلة
// محسوبة يدويًا، ومحاولة تبويظ في كل رحلة.
//
// الدرج المتوقع عبر الرحلات: افتتاح 1000، نهاية المالك 695،
// نهاية الكاشير 1035 (تقفيل بفرق صفر)، بعد بيوع التلاعب
// 1195، وقبل تسوية المالك 1010 ثم صفر بعدها.

const fs = require('fs');
const os = require('os');
const path = require('path');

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
function rejected(name, result) {
  check(name, result && result.success === false,
    JSON.stringify(result));
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase76-'));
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
    getVersion: () => '2.19.7-test',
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
function auditRows(action, entityId) {
  return db.prepare(
    'SELECT * FROM audit_log WHERE action=? AND entity_id=? ' +
    'ORDER BY id'
  ).all(action, entityId);
}
async function login(username, password) {
  const result = await call('auth:login', { username, password });
  check('login ' + username, result.success !== false,
    JSON.stringify(result));
  return result;
}

async function main() {
  db.exec(
    'DELETE FROM cashbox_transactions; ' +
    'DELETE FROM shift_closings; ' +
    'DELETE FROM owner_settlements; ' +
    'DELETE FROM completed_attempt_requests;'
  );
  const ownerId = one(
    "SELECT id FROM users WHERE username='demo'"
  ).id;
  const shiftId = one(
    "SELECT id FROM users WHERE username='shift'"
  ).id;

  // ================= الرحلة 1: مالك =================
  await login('demo', 'demo1234');

  const opening = await call('treasury:addManual', {
    direction: 'in', amount: 1000, notes: 'فكة افتتاحية 76',
    attempt_key: 'j1-open'
  });
  check('j1 opening float', opening.success === true,
    JSON.stringify(opening));
  eq('j1 drawer after opening', cashboxNet(), 1000);

  // مورد بعنوان، وإعادة بنفس المفتاح بترتيب حقول مختلف.
  const supplierPayload = {
    name: 'مورد الرحلة 76', phone: '010076',
    address: 'شارع الجمهورية 12، المحلة', notes: 'أساسي',
    attempt_key: 'j1-supplier'
  };
  const sup1 = await call('suppliers:add', supplierPayload);
  const supReplay = await call('suppliers:add', {
    attempt_key: 'j1-supplier', notes: 'أساسي',
    address: 'شارع الجمهورية 12، المحلة', phone: '010076',
    name: 'مورد الرحلة 76'
  });
  check('j1 supplier add', sup1.success === true,
    JSON.stringify(sup1));
  eq('j1 supplier replay reordered same id',
    supReplay.id, sup1.id);
  eq('j1 supplier created once',
    one("SELECT COUNT(*) c FROM suppliers WHERE name='مورد الرحلة 76'").c,
    1);
  const supplierId = sup1.id;

  // تعديل العنوان (العيب الثاني) مع تدقيق قديم ← جديد.
  const supUpdate = await call('suppliers:update', {
    id: supplierId, name: 'مورد الرحلة 76', phone: '010077',
    address: 'شارع البحر 34، المحلة', notes: 'أساسي'
  });
  check('j1 supplier address update',
    supUpdate.success === true, JSON.stringify(supUpdate));
  eq('j1 supplier address stored',
    one('SELECT address FROM suppliers WHERE id=?',
      supplierId).address === 'شارع البحر 34، المحلة' ? 1 : 0, 1);
  const supAudit = auditRows('supplier_update', supplierId);
  eq('j1 supplier update audited once', supAudit.length, 1);
  check('j1 supplier audit has old and new address',
    supAudit[0].details.includes('شارع الجمهورية 12') &&
    supAudit[0].details.includes('شارع البحر 34'),
    supAudit[0].details);
  eq('j1 supplier audit by owner', supAudit[0].user_id, ownerId);
  const supList = await call('suppliers:getAll');
  check('j1 supplier list shows new address',
    supList.some((s) => s.id === supplierId &&
      s.address === 'شارع البحر 34، المحلة'));

  // تعديل جزئي بلا عنوان لا يمسحه، وقيم فاسدة تُرفض.
  const partial = await call('suppliers:update', {
    id: supplierId, name: 'مورد الرحلة 76'
  });
  check('j1 partial supplier update', partial.success === true,
    JSON.stringify(partial));
  check('j1 partial update keeps address and phone',
    one('SELECT address, phone FROM suppliers WHERE id=?',
      supplierId).address === 'شارع البحر 34، المحلة' &&
    one('SELECT phone FROM suppliers WHERE id=?',
      supplierId).phone === '010077');
  rejected('j1 supplier address too long rejected',
    await call('suppliers:update', {
      id: supplierId, name: 'مورد الرحلة 76',
      address: 'ع'.repeat(201)
    }));
  rejected('j1 supplier address numeric rejected not wiped',
    await call('suppliers:update', {
      id: supplierId, name: 'مورد الرحلة 76', address: 12345
    }));
  check('j1 address intact after bad updates',
    one('SELECT address FROM suppliers WHERE id=?',
      supplierId).address === 'شارع البحر 34، المحلة');
  // مسح مقصود بنص فارغ ثم إعادة العنوان.
  await call('suppliers:update', {
    id: supplierId, name: 'مورد الرحلة 76', address: ''
  });
  eq('j1 address cleared by empty text',
    one('SELECT address FROM suppliers WHERE id=?',
      supplierId).address === null ? 1 : 0, 1);
  await call('suppliers:update', {
    id: supplierId, name: 'مورد الرحلة 76',
    address: 'شارع البحر 34، المحلة'
  });

  const med1 = await call('medicines:add', {
    name: 'دواء الرحلة 76', barcode: 'J76-001',
    selling_price: 80, min_stock: 0, attempt_key: 'j1-med'
  });
  check('j1 medicine add', Number.isInteger(med1.id),
    JSON.stringify(med1));
  const medicineId = med1.id;

  // شراء 20 × 55 = 1100، مدفوع 400 كاش، مستحق 700.
  const purchasePayload = {
    supplierId,
    items: [{
      medicineId, quantity: 20, batchNumber: 'LOT-76',
      expiryDate: '2028-06-01', purchasePrice: 55,
      sellingPrice: 80
    }],
    notes: 'فاتورة المالك', invoiceNumber: 'J76-INV-1',
    paidNow: 400, paymentMethod: 'cash',
    attempt_key: 'j1-purchase'
  };
  const pur1 = await call('purchases:complete', purchasePayload);
  check('j1 purchase', pur1.success === true,
    JSON.stringify(pur1));
  eq('j1 purchase total', pur1.total, 1100);
  eq('j1 purchase due', pur1.due, 700);
  eq('j1 stock after purchase', stock(medicineId), 20);
  eq('j1 drawer after purchase', cashboxNet(), 600);
  const purchaseId = pur1.purchaseId;

  // نفس المفتاح بملحوظة مختلفة: مرفوض ولا تكرار.
  rejected('j1 same key different notes rejected',
    await call('purchases:complete', {
      ...purchasePayload, notes: 'ملحوظة مختلفة'
    }));
  eq('j1 no duplicate purchase after note change',
    one("SELECT COUNT(*) c FROM purchases WHERE invoice_number='J76-INV-1'").c,
    1);
  eq('j1 stock intact after rejected replay',
    stock(medicineId), 20);

  const customer = await call('customers:add', {
    name: 'عميل الرحلة 76', phone: '011176', notes: ''
  });
  const customerId = customer.id;

  // بيع 3 × 80 = 240: كاش 140 + فيزا 60 + آجل 40.
  const salePayload = {
    items: [{ id: medicineId, quantity: 3, unit: 'box' }],
    discount: 0, customerId,
    paidCash: 140, paidCard: 60, paidWallet: 0,
    paidInstapay: 0, paidDeferred: 40,
    attempt_key: 'j1-sale'
  };
  const sale1 = await call('sales:complete', salePayload);
  check('j1 sale', Number.isInteger(sale1.saleId),
    JSON.stringify(sale1));
  eq('j1 sale total', sale1.total, 240);
  eq('j1 stock after sale', stock(medicineId), 17);
  eq('j1 drawer after sale', cashboxNet(), 740);
  const saleId = sale1.saleId;
  const saleItemId = one(
    'SELECT id FROM sale_items WHERE sale_id=?', saleId
  ).id;

  const collectPayload = {
    customerId, amount: 40, paymentMethod: 'cash', notes: '',
    attempt_key: 'j1-collect'
  };
  const collect1 = await call(
    'customers:recordPayment', collectPayload
  );
  check('j1 collect deferred', collect1.success === true,
    JSON.stringify(collect1));
  eq('j1 drawer after collect', cashboxNet(), 780);

  // سداد مورد 300 محفظة: المستحق 400 والدرج لا يتحرك.
  const supPay = await call('suppliers:pay', {
    supplierId, amount: 300, paymentMethod: 'wallet',
    recipientNumber: '01007607607',
    notes: '', attempt_key: 'j1-suppay'
  });
  check('j1 supplier pay', supPay.success === true,
    JSON.stringify(supPay));
  eq('j1 supplier due after wallet pay', supPay.balance_due, 400);
  eq('j1 drawer untouched by wallet', cashboxNet(), 780);

  const expense = await call('expenses:add', {
    title: 'مصروف الرحلة 76', amount: 25, category: 'تشغيل',
    notes: '', attempt_key: 'j1-expense'
  });
  check('j1 expense', expense.success === true,
    JSON.stringify(expense));
  eq('j1 drawer after expense', cashboxNet(), 755);

  // مرتجع بيع علبة 80: فيزا 20 + كاش 60 (منه فائض آجل
  // 13.33 لأن العميل سدد دينه)، والمخزون 18.
  const saleReturnPayload = {
    saleId, items: [{ saleItemId, quantity: 1 }],
    reason: 'تغيير رأي 76', excessRefundMethod: 'cash',
    attempt_key: 'j1-sale-return'
  };
  const sret1 = await call('sales:return', saleReturnPayload);
  check('j1 sale return', sret1.success === true,
    JSON.stringify(sret1));
  eq('j1 sale return total', sret1.totalRefund, 80);
  eq('j1 sale return card part', sret1.cardRefund, 20);
  eq('j1 sale return cash part', sret1.cashRefund, 60);
  eq('j1 stock after sale return', stock(medicineId), 18);
  eq('j1 drawer after sale return', cashboxNet(), 695);

  // مرتجع شراء علبتين 110 يخصم من المستحق: 400 ← 290.
  const purchaseItemId = one(
    'SELECT id FROM purchase_items WHERE purchase_id=?',
    purchaseId
  ).id;
  const pret1 = await call('purchases:return', {
    purchaseId,
    items: [{ purchaseItemId, quantity: 2 }],
    reason: 'تالف 76', refund_method: 'cash',
    attempt_key: 'j1-purchase-return'
  });
  check('j1 purchase return', pret1.success === true,
    JSON.stringify(pret1));
  eq('j1 purchase return offset', pret1.dueOffset, 110);
  eq('j1 supplier due after purchase return', pret1.dueAfter, 290);
  eq('j1 stock after purchase return', stock(medicineId), 16);
  eq('j1 drawer end of owner journey', cashboxNet(), 695);

  const notePayload = {
    text: 'ملاحظة مالك 76', attempt_key: 'j1-note'
  };
  const note1 = await call('notes:add', notePayload);
  check('j1 shift note', Number.isInteger(note1.id),
    JSON.stringify(note1));
  const requestPayload = {
    customerName: 'عميل طلب 76', phone: '', medicineId,
    medicineName: '', quantity: 1, notes: '',
    attempt_key: 'j1-request'
  };
  const request1 = await call('requests:add', requestPayload);
  check('j1 customer request', Number.isInteger(request1.id),
    JSON.stringify(request1));

  const statement = await call(
    'suppliers:getStatement', { supplierId }
  );
  eq('j1 statement balance matches', statement.balance_due, 290);
  eq('j1 statement purchases', statement.totals.total_purchases,
    1100);
  eq('j1 statement paid now', statement.totals.total_paid_now, 400);
  eq('j1 statement payments', statement.totals.total_payments, 300);
  eq('j1 statement offset', statement.totals.total_due_offset, 110);
  check('j1 statement shows address',
    statement.supplier.address === 'شارع البحر 34، المحلة');

  // ================= الرحلة 2: كاشير =================
  await login('shift', 'shift1234');

  // إعادة عمليات المالك بنفس المفتاح والبيانات بمستخدم
  // آخر: النتيجة الأولى بلا حركة ولا تدقيق ثانٍ (العيب 1).
  const purReplayByCashier = await call(
    'purchases:complete', purchasePayload
  );
  eq('j2 owner purchase replayed by cashier same id',
    purReplayByCashier.purchaseId, purchaseId);
  const saleReplayByCashier = await call(
    'sales:complete', salePayload
  );
  eq('j2 owner sale replayed by cashier same id',
    saleReplayByCashier.saleId, saleId);
  const collectReplayByCashier = await call(
    'customers:recordPayment', collectPayload
  );
  eq('j2 owner collect replayed by cashier same id',
    collectReplayByCashier.id, collect1.id);
  const sretReplayByCashier = await call(
    'sales:return', saleReturnPayload
  );
  eq('j2 owner sale return replayed by cashier same id',
    sretReplayByCashier.returnId, sret1.returnId);
  const supPayReplayByCashier = await call('suppliers:pay', {
    supplierId, amount: 300, paymentMethod: 'wallet',
    recipientNumber: '01007607607',
    notes: '', attempt_key: 'j1-suppay'
  });
  check('j2 owner supplier-pay replayed by cashier',
    supPayReplayByCashier.success === true &&
    supPayReplayByCashier.balance_due === 400,
    JSON.stringify(supPayReplayByCashier));
  const openingReplayByCashier = await call(
    'treasury:addManual', {
      direction: 'in', amount: 1000, notes: 'فكة افتتاحية 76',
      attempt_key: 'j1-open'
    }
  );
  eq('j2 owner treasury replayed by cashier same id',
    openingReplayByCashier.id, opening.id);
  const noteReplayByCashier = await call('notes:add', notePayload);
  eq('j2 owner note replayed by cashier same id',
    noteReplayByCashier.id, note1.id);
  const requestReplayByCashier = await call(
    'requests:add', requestPayload
  );
  eq('j2 owner request replayed by cashier same id',
    requestReplayByCashier.id, request1.id);
  eq('j2 cross-user replays move no stock', stock(medicineId), 16);
  eq('j2 cross-user replays move no cash', cashboxNet(), 695);
  const saleAudit = auditRows('sale_create', saleId);
  eq('j2 sale audited once', saleAudit.length, 1);
  eq('j2 sale audit stays with first executor',
    saleAudit[0].user_id, ownerId);
  eq('j2 attempt row keeps first actor',
    one('SELECT actor_id FROM completed_attempt_requests ' +
      "WHERE attempt_key='j1-sale'").actor_id, ownerId);
  check('j2 stored fingerprint has no actorId',
    !one('SELECT fingerprint FROM completed_attempt_requests ' +
      "WHERE attempt_key='j1-sale'").fingerprint
      .includes('actorId'));

  // ما لا يملكه الكاشير.
  rejected('j2 cashier cannot add supplier',
    await call('suppliers:add', { name: 'مورد كاشير' }));
  rejected('j2 cashier cannot edit supplier address',
    await call('suppliers:update', {
      id: supplierId, name: 'مورد الرحلة 76',
      address: 'عنوان كاشير'
    }));
  rejected('j2 cashier cannot add medicine',
    await call('medicines:add', {
      name: 'دواء كاشير', selling_price: 10
    }));
  rejected('j2 cashier cannot add expense',
    await call('expenses:add', {
      title: 'مصروف كاشير', amount: 10, category: 'تشغيل'
    }));
  rejected('j2 cashier cannot purchase-return',
    await call('purchases:return', {
      purchaseId,
      items: [{ purchaseItemId, quantity: 1 }],
      reason: 'محاولة', refund_method: 'cash'
    }));
  rejected('j2 cashier cannot owner-settle',
    await call('reports:ownerSettlement', {}));
  check('j2 supplier address intact',
    one('SELECT address FROM suppliers WHERE id=?',
      supplierId).address === 'شارع البحر 34، المحلة');

  // شراء وردية 10 × 55 = 550 بلا مدفوع الآن: المستحق 840.
  const pur2 = await call('purchases:complete', {
    supplierId,
    items: [{
      medicineId, quantity: 10, batchNumber: 'LOT-76B',
      expiryDate: '2028-09-01', purchasePrice: 55,
      sellingPrice: 80
    }],
    notes: 'استلام وردية', invoiceNumber: 'J76-INV-2',
    paidNow: 0, paymentMethod: 'cash',
    attempt_key: 'j2-purchase'
  });
  check('j2 cashier purchase', pur2.success === true,
    JSON.stringify(pur2));
  eq('j2 stock after cashier purchase', stock(medicineId), 26);

  // بيع 5 × 80 = 400 كاش، ثم مرتجع علبة 80 كاش.
  const sale2 = await call('sales:complete', {
    items: [{ id: medicineId, quantity: 5, unit: 'box' }],
    discount: 0, paidCash: 400, paidCard: 0, paidWallet: 0,
    paidInstapay: 0, paidDeferred: 0,
    attempt_key: 'j2-sale'
  });
  check('j2 cashier sale', Number.isInteger(sale2.saleId),
    JSON.stringify(sale2));
  eq('j2 drawer after cashier sale', cashboxNet(), 1095);
  const sale2ItemId = one(
    'SELECT id FROM sale_items WHERE sale_id=?', sale2.saleId
  ).id;
  const sret2 = await call('sales:return', {
    saleId: sale2.saleId,
    items: [{ saleItemId: sale2ItemId, quantity: 1 }],
    reason: 'مرتجع وردية', excessRefundMethod: 'cash',
    attempt_key: 'j2-sale-return'
  });
  eq('j2 cashier return cash', sret2.cashRefund, 80);
  eq('j2 stock after cashier return', stock(medicineId), 22);
  eq('j2 drawer after cashier return', cashboxNet(), 1015);

  const manual2Payload = {
    direction: 'in', amount: 20, notes: 'فكة وردية 76',
    attempt_key: 'j2-manual'
  };
  const manual2 = await call('treasury:addManual', manual2Payload);
  const manual2Replay = await call(
    'treasury:addManual', manual2Payload
  );
  eq('j2 manual replay same id', manual2Replay.id, manual2.id);
  eq('j2 drawer after manual once', cashboxNet(), 1035);

  // تبويظ كاشير: بيع فوق المتاح، آجل بلا عميل، خصم فوق السقف.
  rejected('j2 oversell rejected', await call('sales:complete', {
    items: [{ id: medicineId, quantity: 999, unit: 'box' }],
    discount: 0, paidCash: 999 * 80
  }));
  rejected('j2 deferred without customer rejected',
    await call('sales:complete', {
      items: [{ id: medicineId, quantity: 1, unit: 'box' }],
      discount: 0, paidCash: 0, paidDeferred: 80
    }));
  rejected('j2 cashier discount over cap rejected',
    await call('sales:complete', {
      items: [{ id: medicineId, quantity: 1, unit: 'box' }],
      discount: 40, paidCash: 40
    }));
  eq('j2 stock intact after sabotage', stock(medicineId), 22);
  eq('j2 drawer intact after sabotage', cashboxNet(), 1035);

  // تقفيل الوردية بالمعدود نفسه: متوقع 1035 وفرق صفر.
  const closing = await call('reports:closeShift', {
    from: new Date(0).toISOString(), counted: 1035
  });
  check('j2 shift closing', Number.isInteger(closing.id),
    JSON.stringify(closing));
  eq('j2 closing expected is drawer', closing.expected, 1035);
  eq('j2 closing variance zero', closing.variance, 0);
  const drawerAfterJ2 = cashboxNet();

  // ============ الرحلة 3: متدرب بلا صلاحية ============
  await login('demo', 'demo1234');
  const trainee = await call('users:create', {
    username: 'trainee76', displayName: 'متدرب 76',
    password: 'trainee1234', role: 'morning'
  });
  check('j3 trainee created', trainee.success === true,
    JSON.stringify(trainee));
  const shiftPermissions = [
    'medicines:view', 'sales:create', 'sales:view',
    'sales:return', 'suppliers:view', 'purchases:create',
    'purchases:view', 'expenses:view', 'customers:view',
    'requests:view', 'treasury:manual'
  ];
  const stripped = await call('users:setPermissions', {
    id: trainee.id, add: [], remove: shiftPermissions
  });
  check('j3 trainee stripped', stripped.success === true,
    JSON.stringify(stripped));
  await login('trainee76', 'trainee1234');

  const beforeJ3 = {
    sales: one('SELECT COUNT(*) c FROM sales').c,
    purchases: one('SELECT COUNT(*) c FROM purchases').c,
    cash: cashboxNet(),
    stock: stock(medicineId)
  };
  // حتى إعادة مفتاح عملية ناجحة لا تتسرب بلا صلاحية:
  // فحص الصلاحية قبل بحث المفتاح.
  rejected('j3 trainee cannot replay owner sale key',
    await call('sales:complete', salePayload));
  rejected('j3 trainee cannot sell', await call('sales:complete', {
    items: [{ id: medicineId, quantity: 1, unit: 'box' }],
    paidCash: 80
  }));
  rejected('j3 trainee cannot purchase',
    await call('purchases:complete', purchasePayload));
  rejected('j3 trainee cannot view suppliers',
    await call('suppliers:getAll'));
  rejected('j3 trainee cannot edit supplier address',
    await call('suppliers:update', {
      id: supplierId, name: 'مورد الرحلة 76',
      address: 'عنوان متدرب'
    }));
  rejected('j3 trainee cannot add medicine',
    await call('medicines:add', {
      name: 'دواء متدرب', selling_price: 10
    }));
  rejected('j3 trainee cannot expense',
    await call('expenses:add', {
      title: 'مصروف متدرب', amount: 10, category: 'تشغيل'
    }));
  rejected('j3 trainee cannot manual treasury',
    await call('treasury:addManual', {
      direction: 'in', amount: 500, notes: 'محاولة متدرب'
    }));
  rejected('j3 trainee cannot collect',
    await call('customers:recordPayment', {
      customerId, amount: 10, paymentMethod: 'cash'
    }));
  rejected('j3 trainee cannot sale-return',
    await call('sales:return', saleReturnPayload));
  rejected('j3 trainee cannot profit report',
    await call('reports:getProfit', {}));
  rejected('j3 trainee cannot create user',
    await call('users:create', {
      username: 'evil76', displayName: 'شرير',
      password: 'evil12345', role: 'morning'
    }));
  rejected('j3 trainee cannot export all',
    await call('data:exportAll'));
  eq('j3 sales unchanged',
    one('SELECT COUNT(*) c FROM sales').c, beforeJ3.sales);
  eq('j3 purchases unchanged',
    one('SELECT COUNT(*) c FROM purchases').c, beforeJ3.purchases);
  eq('j3 cash unchanged', cashboxNet(), beforeJ3.cash);
  eq('j3 stock unchanged', stock(medicineId), beforeJ3.stock);
  check('j3 supplier address unchanged',
    one('SELECT address FROM suppliers WHERE id=?',
      supplierId).address === 'شارع البحر 34، المحلة');

  // سحب صلاحية أثناء جلسة مفتوحة يسري فورًا.
  await login('shift', 'shift1234');
  db.prepare(
    'UPDATE users SET permissions_override=? WHERE id=?'
  ).run(JSON.stringify({ remove: ['sales:create'] }), shiftId);
  rejected('j3 revoked mid-session cannot sell',
    await call('sales:complete', {
      items: [{ id: medicineId, quantity: 1, unit: 'box' }],
      paidCash: 80
    }));
  db.prepare(
    'UPDATE users SET permissions_override=NULL WHERE id=?'
  ).run(shiftId);
  eq('j3 drawer still intact', cashboxNet(), drawerAfterJ2);

  // ============ الرحلة 4: حرامي / هاكر ============
  // ما زلنا كاشيرًا: محاولات سرقة وتلاعب.
  const stockBeforeJ4 = stock(medicineId);
  const drawerBeforeJ4 = cashboxNet();
  for (const fake of ['constructor', '__proto__', 'toString']) {
    rejected('j4 fake supplier-pay method ' + fake,
      await call('suppliers:pay', {
        supplierId, amount: 100, paymentMethod: fake,
        notes: '', attempt_key: 'j4-fake-pay-' + fake
      }));
    rejected('j4 fake collect method ' + fake,
      await call('customers:recordPayment', {
        customerId, amount: 10, paymentMethod: fake,
        notes: '', attempt_key: 'j4-fake-collect-' + fake
      }));
  }
  rejected('j4 negative supplier pay rejected',
    await call('suppliers:pay', {
      supplierId, amount: -500, paymentMethod: 'cash', notes: ''
    }));
  rejected('j4 supplier pay over due rejected',
    await call('suppliers:pay', {
      supplierId, amount: 100000, paymentMethod: 'cash',
      notes: ''
    }));
  rejected('j4 collect over customer due rejected',
    await call('customers:recordPayment', {
      customerId, amount: 500, paymentMethod: 'cash', notes: ''
    }));
  rejected('j4 sale quantity zero rejected',
    await call('sales:complete', {
      items: [{ id: medicineId, quantity: 0, unit: 'box' }],
      paidCash: 0
    }));
  rejected('j4 sale quantity negative rejected',
    await call('sales:complete', {
      items: [{ id: medicineId, quantity: -3, unit: 'box' }],
      paidCash: 0
    }));
  rejected('j4 sale paid over total rejected',
    await call('sales:complete', {
      items: [{ id: medicineId, quantity: 1, unit: 'box' }],
      discount: 0, paidCash: 8000
    }));
  rejected('j4 sale return over sold rejected',
    await call('sales:return', {
      saleId: sale2.saleId,
      items: [{ saleItemId: sale2ItemId, quantity: 99 }],
      reason: 'سرقة مرتجع', excessRefundMethod: 'cash'
    }));
  // مفتاح بيع ناجح يُستعمل لشراء (نطاق آخر) أو بمبلغ آخر.
  rejected('j4 attempt key across scopes rejected',
    await call('purchases:complete', {
      ...purchasePayload, attempt_key: 'j1-sale'
    }));
  rejected('j4 attempt key with different amount rejected',
    await call('treasury:addManual', {
      direction: 'in', amount: 9999, notes: 'فكة وردية 76',
      attempt_key: 'j2-manual'
    }));
  rejected('j4 oversized attempt key rejected',
    await call('treasury:addManual', {
      direction: 'in', amount: 10, notes: 'محاولة',
      attempt_key: 'x'.repeat(129)
    }));
  rejected('j4 numeric attempt key rejected',
    await call('treasury:addManual', {
      direction: 'in', amount: 10, notes: 'محاولة',
      attempt_key: 12345
    }));

  // تلاعب بالسعر في حمولة البيع: الخادم بسعر الدواء 80.
  const tamperSale = await call('sales:complete', {
    items: [{
      id: medicineId, quantity: 1, unit: 'box',
      price: 0.01, selling_price: 0.01, unitPrice: 0.01
    }],
    discount: 0, paidCash: 80, paidCard: 0, paidWallet: 0,
    paidInstapay: 0, paidDeferred: 0,
    attempt_key: 'j4-tamper-sale'
  });
  check('j4 tamper sale charged at server price',
    Number.isInteger(tamperSale.saleId) &&
    Math.abs(Number(tamperSale.total) - 80) < 1e-9,
    JSON.stringify(tamperSale));
  eq('j4 stock after tamper sale', stock(medicineId),
    stockBeforeJ4 - 1);
  eq('j4 drawer after tamper sale', cashboxNet(),
    drawerBeforeJ4 + 80);

  // حقن SQL وXSS في بيانات مورد: تُحفظ حرفيًا ولا تنفذ.
  await login('demo', 'demo1234');
  const injectionName = "مورد'; DROP TABLE suppliers;--";
  const injection = await call('suppliers:add', {
    name: injectionName, phone: '',
    address: '<script>alert(1)</script>', notes: '',
    attempt_key: 'j4-injection'
  });
  check('j4 injection supplier stored literally',
    injection.success === true &&
    one('SELECT name FROM suppliers WHERE id=?',
      injection.id).name === injectionName,
    JSON.stringify(injection));
  check('j4 suppliers table survives injection',
    one('SELECT COUNT(*) c FROM suppliers').c >= 2);
  const protoPayload = JSON.parse(
    '{"items":[{"id":' + medicineId +
    ',"quantity":1,"unit":"box"}],"discount":0,' +
    '"paidCash":80,"__proto__":{"polluted76":1}}'
  );
  const protoSale = await call('sales:complete', protoPayload);
  check('j4 prototype pollution does not stick',
    ({}).polluted76 === undefined &&
    Object.prototype.polluted76 === undefined);
  // بيع صحيح بسعر الخادم رغم الحقل الغريب: يُحسب صراحة.
  check('j4 proto sale is a normal server-priced sale',
    Number.isInteger(protoSale.saleId), JSON.stringify(protoSale));
  eq('j4 proto sale total is server price', protoSale.total, 80);
  eq('j4 stock after proto sale', stock(medicineId), 20);
  eq('j4 drawer after proto sale', cashboxNet(), 1195);
  const drawerAfterJ4 = cashboxNet();
  const stockAfterJ4 = stock(medicineId);

  // ===== الرحلة 5: بيغلط + قطع مفاجئ وإعادة بغيره =====
  const supplier2 = await call('suppliers:add', {
    name: 'مورد القطع 76', phone: '', address: 'عنوان أول',
    notes: '', attempt_key: 'j5-supplier'
  });
  const supplier2Id = supplier2.id;
  const med2 = await call('medicines:add', {
    name: 'دواء القطع 76', barcode: 'J76-002',
    selling_price: 33.5, min_stock: 0, attempt_key: 'j5-med'
  });
  const medicine2Id = med2.id;

  // شراء 12 × 20 = 240 مدفوع كله كاش، ثم «قطع كهرباء»:
  // البصمة المحفوظة تُرجع لصيغة ما قبل التحديث (بها
  // actorId) والإعادة بالكاشير وباسم مفتاح بديل.
  const pur5Payload = {
    supplierId: supplier2Id,
    items: [{
      medicineId: medicine2Id, quantity: 12,
      batchNumber: 'LOT-76C', expiryDate: '2028-03-01',
      purchasePrice: 20, sellingPrice: 33.5
    }],
    notes: 'فاتورة قبل القطع', invoiceNumber: 'J76-INV-5',
    paidNow: 240, paymentMethod: 'cash',
    attempt_key: 'j5-purchase'
  };
  const pur5 = await call('purchases:complete', pur5Payload);
  check('j5 purchase before cut', pur5.success === true,
    JSON.stringify(pur5));
  eq('j5 stock2 after purchase', stock(medicine2Id), 12);
  eq('j5 drawer after purchase', cashboxNet(), drawerAfterJ4 - 240);

  const legacyPayload = { ...pur5Payload };
  delete legacyPayload.attempt_key;
  db.prepare(
    'UPDATE completed_attempt_requests SET fingerprint=? ' +
    "WHERE attempt_key='j5-purchase'"
  ).run(JSON.stringify({
    scope: 'purchase_create', actorId: ownerId,
    payload: legacyPayload
  }));

  await login('shift', 'shift1234');
  const pur5Replay = await call('purchases:complete', {
    attemptKey: 'j5-purchase',
    paymentMethod: 'cash', paidNow: 240,
    invoiceNumber: 'J76-INV-5', notes: 'فاتورة قبل القطع',
    items: pur5Payload.items, supplierId: supplier2Id
  });
  eq('j5 legacy fingerprint replayed by other user same id',
    pur5Replay.purchaseId, pur5.purchaseId);
  eq('j5 no duplicate purchase after cut',
    one("SELECT COUNT(*) c FROM purchases WHERE invoice_number='J76-INV-5'").c,
    1);
  eq('j5 stock2 intact after cut replay', stock(medicine2Id), 12);
  eq('j5 drawer intact after cut replay', cashboxNet(),
    drawerAfterJ4 - 240);
  const pur5Audit = auditRows('purchase_create', pur5.purchaseId);
  check('j5 purchase audit stays with owner',
    pur5Audit.length >= 1 &&
    pur5Audit.every((row) => row.user_id === ownerId),
    JSON.stringify(pur5Audit));

  // بيع مالك 4 × 33.50 = 134 (كاش 100 + فيزا 34) ثم إعادة
  // كاشير، ونفس المفتاح بخصم مختلف مرفوض.
  await login('demo', 'demo1234');
  const sale5Payload = {
    items: [{ id: medicine2Id, quantity: 4, unit: 'box' }],
    discount: 0, paidCash: 100, paidCard: 34, paidWallet: 0,
    paidInstapay: 0, paidDeferred: 0,
    attempt_key: 'j5-sale'
  };
  const sale5 = await call('sales:complete', sale5Payload);
  eq('j5 sale total', sale5.total, 134);
  eq('j5 stock2 after sale', stock(medicine2Id), 8);
  eq('j5 drawer after sale', cashboxNet(), drawerAfterJ4 - 140);
  await login('shift', 'shift1234');
  const sale5Replay = await call('sales:complete', sale5Payload);
  eq('j5 sale replayed by cashier same id',
    sale5Replay.saleId, sale5.saleId);
  rejected('j5 same sale key different discount rejected',
    await call('sales:complete', { ...sale5Payload, discount: 10 }));
  eq('j5 stock2 intact after sale replays', stock(medicine2Id), 8);

  // مرتجع بيع علبة: فيزا 8.50 + كاش 25. بصمة قديمة بلا
  // scope وبها actorId، وإعادة بالكاشير.
  await login('demo', 'demo1234');
  const sale5ItemId = one(
    'SELECT id FROM sale_items WHERE sale_id=?', sale5.saleId
  ).id;
  const sret5Payload = {
    saleId: sale5.saleId,
    items: [{ saleItemId: sale5ItemId, quantity: 1 }],
    reason: 'غلطة كاونتر 76', excessRefundMethod: 'cash',
    attempt_key: 'j5-sale-return'
  };
  const sret5 = await call('sales:return', sret5Payload);
  eq('j5 sale return total', sret5.totalRefund, 33.5);
  eq('j5 sale return card part', sret5.cardRefund, 8.5);
  eq('j5 sale return cash part', sret5.cashRefund, 25);
  eq('j5 stock2 after sale return', stock(medicine2Id), 9);
  eq('j5 drawer after sale return', cashboxNet(),
    drawerAfterJ4 - 165);
  db.prepare(
    'UPDATE completed_attempt_requests SET fingerprint=? ' +
    "WHERE attempt_key='j5-sale-return'"
  ).run(JSON.stringify({
    actorId: ownerId, saleId: sale5.saleId,
    items: sret5Payload.items, reason: 'غلطة كاونتر 76',
    excessRefundMethod: 'cash'
  }));
  await login('shift', 'shift1234');
  const sret5Replay = await call('sales:return', sret5Payload);
  eq('j5 legacy sale-return replayed by cashier same id',
    sret5Replay.returnId, sret5.returnId);
  rejected('j5 same return key different quantity rejected',
    await call('sales:return', {
      ...sret5Payload,
      items: [{ saleItemId: sale5ItemId, quantity: 2 }]
    }));
  eq('j5 stock2 intact after return replays',
    stock(medicine2Id), 9);

  // مرتجع شراء علبتين 40: المستحق صفر فالفائض كاش داخل.
  // بصمة قديمة، وإعادة بكاشير مُنح purchases:return مؤقتًا.
  await login('demo', 'demo1234');
  const pur5ItemId = one(
    'SELECT id FROM purchase_items WHERE purchase_id=?',
    pur5.purchaseId
  ).id;
  const pret5Payload = {
    purchaseId: pur5.purchaseId,
    items: [{ purchaseItemId: pur5ItemId, quantity: 2 }],
    reason: 'تالف قبل القطع', refund_method: 'cash',
    attempt_key: 'j5-purchase-return'
  };
  const pret5 = await call('purchases:return', pret5Payload);
  eq('j5 purchase return refund', pret5.totalRefund, 40);
  eq('j5 purchase return cash in', pret5.cashRefund, 40);
  eq('j5 stock2 after purchase return', stock(medicine2Id), 7);
  eq('j5 drawer after purchase return', cashboxNet(),
    drawerAfterJ4 - 125);
  db.prepare(
    'UPDATE completed_attempt_requests SET fingerprint=? ' +
    "WHERE attempt_key='j5-purchase-return'"
  ).run(JSON.stringify({
    actorId: ownerId, purchaseId: pur5.purchaseId,
    items: pret5Payload.items, reason: 'تالف قبل القطع',
    refundMethod: 'cash'
  }));
  db.prepare(
    'UPDATE users SET permissions_override=? WHERE id=?'
  ).run(JSON.stringify({ add: ['purchases:return'] }), shiftId);
  await login('shift', 'shift1234');
  const pret5Replay = await call(
    'purchases:return', pret5Payload
  );
  eq('j5 legacy purchase-return replayed by cashier same id',
    pret5Replay.returnId, pret5.returnId);
  eq('j5 stock2 intact after purchase-return replay',
    stock(medicine2Id), 7);
  db.prepare(
    'UPDATE users SET permissions_override=NULL WHERE id=?'
  ).run(shiftId);

  // غلطات بشر: صلاحية منتهية، كمية نصية، وفشل لا يحرق
  // المفتاح فتصحيح وسيلة الدفع بنفس المفتاح ينجح مرة.
  await login('demo', 'demo1234');
  rejected('j5 expired batch purchase rejected',
    await call('purchases:complete', {
      supplierId: supplier2Id,
      items: [{
        medicineId: medicine2Id, quantity: 5,
        batchNumber: 'LOT-OLD', expiryDate: '2020-01-01',
        purchasePrice: 20, sellingPrice: 33.5
      }],
      notes: '', invoiceNumber: 'J76-OLD', paidNow: 0,
      paymentMethod: 'cash', attempt_key: 'j5-expired'
    }));
  const failedFirst = await call('purchases:complete', {
    supplierId: supplier2Id,
    items: [{
      medicineId: medicine2Id, quantity: 3,
      batchNumber: 'LOT-76D', expiryDate: '2028-05-01',
      purchasePrice: 20, sellingPrice: 33.5
    }],
    notes: 'تصحيح وسيلة', invoiceNumber: 'J76-INV-6',
    paidNow: 60, paymentMethod: 'constructor',
    attempt_key: 'j5-corrected'
  });
  rejected('j5 fake method first attempt rejected', failedFirst);
  const corrected = await call('purchases:complete', {
    supplierId: supplier2Id,
    items: [{
      medicineId: medicine2Id, quantity: 3,
      batchNumber: 'LOT-76D', expiryDate: '2028-05-01',
      purchasePrice: 20, sellingPrice: 33.5
    }],
    notes: 'تصحيح وسيلة', invoiceNumber: 'J76-INV-6',
    paidNow: 60, paymentMethod: 'cash',
    attempt_key: 'j5-corrected'
  });
  check('j5 corrected retry with same key succeeds once',
    corrected.success === true, JSON.stringify(corrected));
  eq('j5 stock2 final', stock(medicine2Id), 10);
  eq('j5 drawer before settlement', cashboxNet(),
    drawerAfterJ4 - 185);

  // تسوية المالك: الدرج كله مرة واحدة، وإعادتها لا تخصم.
  const drawerBeforeSettle = cashboxNet();
  const settlePayload = { attempt_key: 'j5-settlement' };
  const settle1 = await call(
    'reports:ownerSettlement', settlePayload
  );
  check('j5 owner settlement', Number.isInteger(settle1.id),
    JSON.stringify(settle1));
  eq('j5 settlement amount is drawer', settle1.amount,
    drawerBeforeSettle);
  eq('j5 drawer zero after settlement', cashboxNet(), 0);
  const settle2 = await call(
    'reports:ownerSettlement', settlePayload
  );
  eq('j5 settlement replay same id', settle2.id, settle1.id);
  eq('j5 drawer still zero after settlement replay',
    cashboxNet(), 0);

  // مطابقة أخيرة مستقلة.
  eq('final medicine1 stock', stock(medicineId), stockAfterJ4);
  eq('final medicine2 stock', stock(medicine2Id), 10);
  const finalStatement = await call(
    'suppliers:getStatement', { supplierId }
  );
  eq('final supplier1 due', finalStatement.balance_due, 840);
  const finalStatement2 = await call(
    'suppliers:getStatement', { supplierId: supplier2Id }
  );
  eq('final supplier2 due', finalStatement2.balance_due, 0);
  eq('final customer due',
    one(
      'SELECT COALESCE((SELECT SUM(deferred_amount) FROM sales ' +
      'WHERE customer_id=?),0) - COALESCE((SELECT SUM(amount) ' +
      'FROM customer_payments WHERE customer_id=?),0) AS due',
      customerId, customerId
    ).due, 0);
  check('final supplier1 address on statement',
    finalStatement.supplier.address === 'شارع البحر 34، المحلة');

  console.log(
    'phase76 node: ' + checks + ' checks, ' +
    failures + ' failures'
  );
  db.close();
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
