'use strict';

// المرحلة 90 (2.19.22): الصلاحيات المفردة أبوابها تكمل
// وسجل العمليات بتسميات عربية وزر عرض المزيد.
// 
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase90-'));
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
    getVersion: () => '2.19.22-test',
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

async function makeSinglePermUser(username, permission) {
  const created = await call('users:create', {
    username, displayName: username,
    password: 'pass1234', role: 'morning'
  });
  check('create ' + username, created.success === true,
    JSON.stringify(created));
  const set = await call('users:setPermissions', {
    id: created.id,
    add: permission ? [permission] : [],
    remove: SHIFT.filter(p => p !== permission)
  });
  check('single perm ' + username, set.success === true,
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
  const ownerLogin = await call('auth:login', {
    username: 'demo', password: 'demo1234'
  });
  check('owner login', ownerLogin.success !== false,
    JSON.stringify(ownerLogin));

  const supplier = await call('suppliers:add', {
    name: 'مورد المرحلة 90', phone: '010090',
    attempt_key: 'p90-supplier'
  });
  const med = await call('medicines:add', {
    name: 'دواء المرحلة 90', barcode: 'P90-001',
    selling_price: 100, min_stock: 0,
    attempt_key: 'p90-med'
  });
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med.id, quantity: 10,
      batchNumber: 'LOT-90', expiryDate: '2028-06-01',
      purchasePrice: 60, sellingPrice: 100
    }],
    notes: '', invoiceNumber: 'P90-1',
    paidNow: 600, paymentMethod: 'cash',
    attempt_key: 'p90-purchase'
  });
  check('purchase succeeds', purchase.success === true,
    JSON.stringify(purchase));
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    paidCash: 100, attempt_key: 'p90-sale-1'
  });
  check('sale succeeds', !!sale.saleId, JSON.stringify(sale));

  const request1 = await call('requests:add', {
    customerName: 'عميل تسعين', medicineName: 'دواء ناقص 90',
    quantity: 1, attempt_key: 'p90-request-1'
  });
  const request2 = await call('requests:add', {
    customerName: 'عميل تسعين ب', medicineName: 'دواء ناقص 90',
    quantity: 2, attempt_key: 'p90-request-2'
  });
  check('requests created',
    request1.success === true && request2.success === true,
    JSON.stringify([request1, request2]));

  const returnUserId = await makeSinglePermUser(
    'return90', 'sales:return');
  await makeSinglePermUser('expense90', 'expenses:add');
  await makeSinglePermUser('reqdel90', 'requests:manage');
  await makeSinglePermUser('noperm90', null);

  // 4أ: مرتجع بيع وحده — القائمة والتفاصيل يفتحان،
  // وما عداهما يبقى مقفولًا.
  await loginAs('return90', 'pass1234');
  const salesList = await call('sales:getAll', { limit: 20 });
  check('return-only sees invoice list',
    Array.isArray(salesList) &&
    salesList.some(s => s.id === sale.saleId),
    JSON.stringify(salesList).slice(0, 200));
  const returnDetails = await call(
    'sales:getReturnDetails', sale.saleId);
  check('return-only opens return details',
    returnDetails && returnDetails.sale &&
    returnDetails.sale.id === sale.saleId,
    JSON.stringify(returnDetails).slice(0, 200));
  rejected('return-only cannot list expenses',
    await call('expenses:getAll'), 'صلاحية');
  rejected('return-only cannot list requests',
    await call('requests:list', {}), 'صلاحية');

  // سحب الصلاحية أثناء الجلسة المفتوحة يقفل الباب فورًا.
  db.prepare(
    'UPDATE users SET permissions_override = ? WHERE id = ?'
  ).run(JSON.stringify({ add: [], remove: SHIFT }),
    returnUserId);
  rejected('live revoke closes invoice list',
    await call('sales:getAll', { limit: 20 }), 'صلاحية');
  db.prepare(
    'UPDATE users SET permissions_override = ? WHERE id = ?'
  ).run(JSON.stringify({
    add: ['sales:return'],
    remove: SHIFT.filter(p => p !== 'sales:return')
  }), returnUserId);
  const salesAgain = await call('sales:getAll', { limit: 20 });
  check('live re-grant reopens invoice list',
    Array.isArray(salesAgain) && salesAgain.length > 0);

  // 4ب: إضافة مصروف وحدها — يحفظ مرة واحدة بالقرش،
  // والقائمة تبقى مقفولة (لا تنبيه فشل بعد حفظ في الواجهة).
  await loginAs('expense90', 'pass1234');
  const drawerBefore = cashboxNet();
  const expense = await call('expenses:add', {
    title: 'مصروف تسعين', amount: 123.45,
    category: 'أخرى', notes: '', payment_method: 'cash',
    attempt_key: 'p90-expense-1'
  });
  check('expense-add-only saves', expense.success === true,
    JSON.stringify(expense));
  eq('drawer -123.45 exactly once',
    cashboxNet() - drawerBefore, -123.45);
  check('expense row stored once',
    one("SELECT COUNT(*) AS c FROM expenses " +
      "WHERE title = 'مصروف تسعين'").c === 1);
  rejected('expense-add-only cannot list expenses',
    await call('expenses:getAll'), 'صلاحية');
  rejected('expense-add-only cannot see summary',
    await call('expenses:getSummary'), 'صلاحية');

  // 4ج: حذف طلبات وحده — القائمة والحذف يعملان،
  // والتسليم/الإلغاء يبقيان لصلاحية العرض.
  await loginAs('reqdel90', 'pass1234');
  const reqList = await call('requests:list', {});
  check('requests-manage-only sees list',
    Array.isArray(reqList) && reqList.length >= 2,
    JSON.stringify(reqList).slice(0, 200));
  rejected('requests-manage-only cannot fulfill',
    await call('requests:setStatus',
      { id: request1.id, status: 'fulfilled' }), 'غير مسموحة');
  check('request still pending after refused fulfill',
    one('SELECT status FROM customer_requests WHERE id = ?',
      request1.id).status === 'pending');
  const deleted = await call('requests:delete', request1.id);
  check('requests-manage-only deletes',
    deleted.success === true, JSON.stringify(deleted));
  check('deleted request gone',
    !one('SELECT id FROM customer_requests WHERE id = ?',
      request1.id));

  // بلا أي صلاحية: الأبواب الثلاثة مقفولة.
  await loginAs('noperm90', 'pass1234');
  rejected('no-perm cannot list sales',
    await call('sales:getAll', { limit: 5 }), 'صلاحية');
  rejected('no-perm cannot add expense',
    await call('expenses:add', {
      title: 'ممنوع', amount: 10, category: 'أخرى',
      payment_method: 'cash', attempt_key: 'p90-nope'
    }), 'غير مسموحة');
  rejected('no-perm cannot delete request',
    await call('requests:delete', request2.id), 'غير مسموحة');
  rejected('no-perm cannot read audit',
    await call('audit:getLog', { limit: 5 }), 'غير مسموحة');

  // 5: سجل العمليات — تسميات عربية وإزاحة بلا تكرار.
  await loginAs('demo', 'demo1234');
  const insertAudit = db.prepare(
    'INSERT INTO audit_log ' +
    '(user_id, username, action, entity, entity_id, details) ' +
    'VALUES (1, ?, ?, ?, ?, ?)');
  for (let i = 1; i <= 5; i++) {
    insertAudit.run('demo', 'sale_below_cost', 'sales',
      sale.saleId, 'بيع أقل من التكلفة تسعين ' + i);
  }
  const page1 = await call('audit:getLog', {
    limit: 2, offset: 0, action: 'sale_below_cost'
  });
  const page2 = await call('audit:getLog', {
    limit: 2, offset: 2, action: 'sale_below_cost'
  });
  const page3 = await call('audit:getLog', {
    limit: 2, offset: 4, action: 'sale_below_cost'
  });
  check('audit pages sizes',
    page1.length === 2 && page2.length === 2 &&
    page3.length === 1,
    JSON.stringify([page1, page2, page3]).slice(0, 300));
  const ids = [...page1, ...page2, ...page3].map(r => r.id);
  check('audit offset no duplicates, descending',
    new Set(ids).size === 5 &&
    ids.every((id, i) => i === 0 || id < ids[i - 1]),
    JSON.stringify(ids));
  check('audit action label Arabic',
    page1[0].action_label ===
      'بيع أقل من التكلفة بموافقة المالك',
    JSON.stringify(page1[0]));
  check('audit entity label Arabic',
    page1[0].entity_label === 'فواتير البيع',
    JSON.stringify(page1[0]));
  const noOffset = await call('audit:getLog', {
    limit: 2, action: 'sale_below_cost'
  });
  check('audit without offset = first page',
    noOffset[0].id === page1[0].id &&
    noOffset[1].id === page1[1].id);
  rejected('audit negative offset refused',
    await call('audit:getLog', { limit: 2, offset: -1 }),
    'إزاحة');
  rejected('audit fractional offset refused',
    await call('audit:getLog', { limit: 2, offset: 1.5 }),
    'إزاحة');
  const filterOptions = await call('audit:filterOptions');
  check('filter options carry Arabic label',
    filterOptions.action_labels &&
    filterOptions.action_labels.sale_below_cost ===
      'بيع أقل من التكلفة بموافقة المالك',
    JSON.stringify(filterOptions.action_labels));

  console.log('phase90 node: ' +
    (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
