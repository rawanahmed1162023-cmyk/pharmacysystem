'use strict';
// دفعة هوية/بحث/طباعة/كشوف/تقارير سطحية (2026-12-25).
// NODE_PATH=~/workspace/tools/bs3/node_modules \
//   node tests/round_identity_search_print_node.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + ' :: ' + JSON.stringify(detail));
  } else console.log('ok - ' + name);
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'identity-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || tempDir,
    getVersion: () => 'test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false; this.restore = () => {};
    this.focus = () => {}; this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} },
  shell: { openPath: async () => '' }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
require(path.join(REPO, 'index.js'));
whenReadyCallback();
const Database = require('better-sqlite3');
const db = new Database(
  path.join(appData, 'pharmacysystem-training', 'pharmacy.db'));
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) {
    return { success: false,
      message: String(error && error.message ? error.message : error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
const localDate = (d) => d.getFullYear() + '-' +
  String(d.getMonth() + 1).padStart(2, '0') + '-' +
  String(d.getDate()).padStart(2, '0');
const dayOffset = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return localDate(d);
};
let seq = 0;
const attempt = (k) => k + '-' + (++seq) + '-' + Date.now();

async function main() {
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, login);

  // 3) اسم بمسافة مزدوجة وحرف خفي يُطبَّع ويدخل بمسافة واحدة
  const cashierA = await call('users:create', {
    username: 'ahmed  ali\u200b', displayName: 'أحمد علي الوردية',
    password: 'CashierA-123', role: 'morning'
  });
  check('create cashier A', cashierA.success === true, cashierA);
  check('username normalized stored',
    one('SELECT username FROM users WHERE id = ?',
      cashierA.id).username === 'ahmed ali', cashierA);
  const cashierB = await call('users:create', {
    username: 'sara', displayName: 'سارة الوردية',
    password: 'CashierB-123', role: 'evening'
  });
  check('create cashier B', cashierB.success === true, cashierB);
  const dupCreate = await call('users:create', {
    username: 'omar', displayName: 'عمر الوردية',
    password: 'CashierA-123', role: 'morning'
  });
  check('same password as another cashier rejected on create',
    dupCreate.success === false &&
    dupCreate.message.includes('حساب تاني'), dupCreate);
  const dupReset = await call('users:resetPassword', {
    id: cashierB.id, newPassword: 'CashierA-123'
  });
  check('same password as another cashier rejected on reset',
    dupReset.success === false &&
    dupReset.message.includes('حساب تاني'), dupReset);
  await call('auth:logout');
  const loginA = await call('auth:login',
    { username: 'ahmed ali', password: 'CashierA-123' });
  check('login with single space works', loginA.success !== false,
    loginA);
  const dupChange = await call('auth:changePassword', {
    currentPassword: 'CashierA-123', newPassword: 'CashierB-123'
  });
  check('same password as another cashier rejected on change',
    dupChange.success === false &&
    dupChange.message.includes('حساب تاني'), dupChange);
  const ownerChange = await call('auth:changePassword', {
    currentPassword: 'CashierA-123', newPassword: 'demo1234'
  });
  check('owner password rejected on cashier change',
    ownerChange.success === false, ownerChange);
  await call('auth:logout');
  // حساب قديم محفوظ بمسافة مزدوجة قبل التطبيع
  const legacyHash = one(
    'SELECT password_hash FROM users WHERE id = ?',
    cashierB.id).password_hash;
  db.prepare(`INSERT INTO users
    (username, display_name, password_hash, role)
    VALUES ('legacy  user', 'مستخدم قديم', ?, 'morning')`)
    .run(legacyHash);
  const legacyLogin = await call('auth:login',
    { username: 'legacy user', password: 'CashierB-123' });
  check('legacy double-space account logs in normalized',
    legacyLogin.success !== false, legacyLogin);
  await call('auth:logout');
  await call('auth:login', { username: 'demo', password: 'demo1234' });
  const legacyTwin = await call('users:create', {
    username: 'legacy user', displayName: 'توأم قديم',
    password: 'LegacyTwin-123', role: 'evening'
  });
  check('normalized twin of legacy username rejected',
    legacyTwin.success === false, legacyTwin);

  // 1+2) عميل دينه افتتاحي فقط: لا حذف، والرأس يجمع
  const custId = Number(db.prepare(
    "INSERT INTO customers (name, phone) VALUES ('عميل افتتاحي', '01000000001')"
  ).run().lastInsertRowid);
  db.prepare(`INSERT INTO opening_balances
    (kind, party_id, amount_cents, ledger_date, note)
    VALUES ('customer', ?, 50000, ?, 'دفتر قديم')`)
    .run(custId, dayOffset(-90));
  const delCust = await call('customers:delete', custId);
  check('delete opening-only customer rejected',
    delCust.success === false &&
    delCust.message.includes('افتتاحي'), delCust);
  check('customer still exists with debt',
    !!one('SELECT id FROM customers WHERE id = ?', custId), custId);
  const custStatement = await call('customers:getStatement',
    { customerId: custId });
  check('customer statement total_opening 500 balance 500',
    custStatement.totals.total_opening === 500 &&
    custStatement.balance === 500, custStatement.totals);

  const suppId = Number(db.prepare(
    "INSERT INTO suppliers (name) VALUES ('مورد افتتاحي')"
  ).run().lastInsertRowid);
  db.prepare(`INSERT INTO opening_balances
    (kind, party_id, amount_cents, ledger_date, note)
    VALUES ('supplier', ?, 70000, ?, 'دفتر قديم')`)
    .run(suppId, dayOffset(-90));
  const suppStatement = await call('suppliers:getStatement',
    { supplierId: suppId });
  check('supplier statement total_opening 700 balance 700',
    suppStatement.totals.total_opening === 700 &&
    suppStatement.balance_due === 700, suppStatement.totals);

  // 5) إيصال تحصيل: اسم المستلم في النتيجة وإعادة الطباعة
  const payCustId = Number(db.prepare(
    "INSERT INTO customers (name) VALUES ('عميل تحصيل')"
  ).run().lastInsertRowid);
  db.prepare(`INSERT INTO sales
    (total, paid_cash, customer_id, customer_name, deferred_amount)
    VALUES (300, 0, ?, 'عميل تحصيل', 300)`).run(payCustId);
  const payment = await call('customers:recordPayment', {
    customerId: payCustId, amount: 120, paymentMethod: 'cash',
    attempt_key: attempt('pay')
  });
  check('payment result carries executorName',
    payment.success === true && !!payment.executorName, payment);
  const payStatement = await call('customers:getStatement',
    { customerId: payCustId });
  const payEntry = payStatement.entries.find(e => e.type === 'payment');
  check('statement payment entry carries executor_name for reprint',
    payEntry && payEntry.executor_name === payment.executorName,
    payEntry);

  // 4) بحث اسم أقدم من أحدث 5000 فاتورة
  const oldCustId = Number(db.prepare(
    "INSERT INTO customers (name) VALUES ('أحمد القديم')"
  ).run().lastInsertRowid);
  const oldSaleId = Number(db.prepare(`INSERT INTO sales
    (total, paid_cash, customer_id, customer_name, deferred_amount)
    VALUES (50, 50, ?, 'أحمد القديم', 0)`).run(oldCustId)
    .lastInsertRowid);
  const bulk = db.transaction(() => {
    const ins = db.prepare(`INSERT INTO sales
      (total, paid_cash, deferred_amount) VALUES (10, 10, 0)`);
    for (let i = 0; i < 5005; i++) ins.run();
  });
  bulk();
  const found = await call('sales:getAll', { search: 'احمد القديم' });
  check('name search finds invoice older than latest 5000',
    Array.isArray(found) &&
    found.some(s => s.id === oldSaleId), found && found.length);
  const pct = await call('sales:getAll', { search: '%' });
  check('percent is literal not wildcard',
    Array.isArray(pct) && pct.length === 0, pct && pct.length);

  // 7) كارت حركة: افتتاحي خارج مشتريات الفترة + إعدام في الدفتر
  const medId = Number(db.prepare(`INSERT INTO medicines
    (name, selling_price, min_stock) VALUES ('دواء كارت', 100, 0)`)
    .run().lastInsertRowid);
  const openingPurchase = Number(db.prepare(`INSERT INTO purchases
    (total, paid_now, is_opening_stock) VALUES (1000, 0, 1)`)
    .run().lastInsertRowid);
  const batchId = Number(db.prepare(`INSERT INTO batches
    (medicine_id, batch_number, quantity, purchase_price,
     selling_price, expiry_date)
    VALUES (?, 'CARD1', 93, 10, 100, ?)`).run(medId, dayOffset(365))
    .lastInsertRowid);
  db.prepare(`INSERT INTO purchase_items
    (purchase_id, medicine_id, batch_id, quantity, bonus_quantity,
     purchase_price, selling_price, expiry_date)
    VALUES (?, ?, ?, 100, 0, 10, 100, ?)`)
    .run(openingPurchase, medId, batchId, dayOffset(365));
  const normalPurchase = Number(db.prepare(`INSERT INTO purchases
    (total, paid_now, is_opening_stock) VALUES (1000, 1000, 0)`)
    .run().lastInsertRowid);
  db.prepare(`INSERT INTO purchase_items
    (purchase_id, medicine_id, batch_id, quantity, bonus_quantity,
     purchase_price, selling_price, expiry_date)
    VALUES (?, ?, ?, 50, 5, 20, 100, ?)`)
    .run(normalPurchase, medId, batchId, dayOffset(365));
  db.prepare(`INSERT INTO inventory_losses
    (medicine_id, batch_id, quantity, opened_quantity, loss_cents,
     reason, disposed_at, disposal_reason)
    VALUES (?, ?, 7, 2, 7000, 'تلف مثبت', CURRENT_TIMESTAMP,
      'محضر إعدام')`).run(medId, batchId);
  const card = await call('reports:medicineMovement',
    { medicineId: medId, period: 'all' });
  check('movement purchased excludes opening (55 not 155)',
    card.purchased_qty === 55 && card.bonus_qty === 5 &&
    card.purchase_cost === 1000 && card.opening_qty === 100 &&
    card.opening_cost === 1000, card);
  const disposal = (card.timeline || [])
    .find(e => e.kind === 'إعدام تالف');
  check('timeline reads disposal delta -7 with opened detail',
    disposal && disposal.delta === -7 &&
    disposal.document.includes('مفتوح 2'), disposal);

  // 10) منتهي محجور لا يعد مرتين + وحدة أقرب مفتوح
  const med2 = Number(db.prepare(`INSERT INTO medicines
    (name, selling_price, min_stock, strips_per_box, tablets_per_box)
    VALUES ('دواء حجر', 100, 0, 2, 20)`).run().lastInsertRowid);
  const recalledBatch = Number(db.prepare(`INSERT INTO batches
    (medicine_id, batch_number, quantity, purchase_price,
     selling_price, expiry_date, recalled_at)
    VALUES (?, 'REC1', 10, 90, 100, ?, CURRENT_TIMESTAMP)`)
    .run(med2, dayOffset(-10)).lastInsertRowid);
  db.prepare(`INSERT INTO batches
    (medicine_id, batch_number, quantity, purchase_price,
     selling_price, expiry_date)
    VALUES (?, 'EXP1', 3, 80, 100, ?)`).run(med2, dayOffset(-5));
  const validBatch = Number(db.prepare(`INSERT INTO batches
    (medicine_id, batch_number, quantity, purchase_price,
     selling_price, expiry_date)
    VALUES (?, 'VAL1', 5, 10, 100, ?)`).run(med2, dayOffset(365))
    .lastInsertRowid);
  db.prepare(`INSERT INTO opened_stock
    (medicine_id, source_batch_id, expiry_date, strips_total,
     strips_remaining, box_cost_cents, tablets_per_strip)
    VALUES (?, ?, ?, 9, 9, 1000, 10)`)
    .run(med2, validBatch, dayOffset(20));
  const meds = await call('medicines:getAll', {});
  const row2 = meds.find(m => m.id === med2);
  check('expired recalled counted once (expired 3, recalled 10)',
    row2.expired_quantity === 3 && row2.recalled_quantity === 10,
    row2);
  check('nearest opened unit is tablet qty 9',
    row2.opened_expiry_batch_unit === 'tablet' &&
    row2.opened_expiry_batch_quantity === 9, row2);
  void recalledBatch;
  // حارس سعر الرف: 100 ← 60 فوق تكلفة الصالح 10 وتحت
  // المنتهي/المحجور 90/80، بلا تأكيد قفزة
  const priceUpd = await call('medicines:update', {
    id: med2, name: 'دواء حجر', selling_price: 60, min_stock: 0
  });
  check('shelf price guard ignores expired/recalled cost',
    priceUpd.success !== false, priceUpd);

  // 9+6) تقفيل يلامس أول يوم البيع فقط لا يكفي،
  // والمختوم بعد اليوم يقبل ويظهر شرحه، وطباعته بفترته
  const yesterday = dayOffset(-1);
  const yStart = new Date();
  yStart.setDate(yStart.getDate() - 1);
  yStart.setHours(0, 0, 0, 0);
  const ownerRow = one("SELECT id FROM users WHERE role = 'owner'");
  db.prepare(`INSERT INTO shift_closings
    (user_id, period_from, period_to, expected_cents,
     counted_cents, variance_cents)
    VALUES (?, ?, ?, 0, 0, 0)`).run(ownerRow.id,
    new Date(yStart.getTime() - 3600000).toISOString(),
    new Date(yStart.getTime() + 60000).toISOString());
  const touchSale = await call('sales:complete', {
    items: [{ id: medId, quantity: 1, unit: 'box' }],
    paidCash: 100, attempt_key: attempt('touch'),
    backdated: {
      saleDate: yesterday, reason: 'فاتورة منسية',
      moneyLocation: 'previous_closing'
    }
  });
  check('closing touching first minute only rejected',
    touchSale.success === false &&
    touchSale.message.includes('انتهى بعد يوم البيع'), touchSale);
  const properClosingId = Number(db.prepare(`INSERT INTO shift_closings
    (user_id, period_from, period_to, expected_cents,
     counted_cents, variance_cents)
    VALUES (?, ?, ?, 10000, 10000, 0)`).run(ownerRow.id,
    yStart.toISOString(),
    new Date(yStart.getTime() + 86400000).toISOString())
    .lastInsertRowid);
  const backdatedSale = await call('sales:complete', {
    items: [{ id: medId, quantity: 1, unit: 'box' }],
    paidCash: 100, attempt_key: attempt('backdated'),
    backdated: {
      saleDate: yesterday, reason: 'فاتورة منسية في الدرج',
      moneyLocation: 'previous_closing'
    }
  });
  check('closing ending after sale day accepted',
    backdatedSale.success !== false, backdatedSale);
  const summary = await call('reports:shiftSummary', {
    from: new Date(yStart.getTime() + 12 * 3600000).toISOString(),
    to: new Date(Date.now() + 60000).toISOString()
  });
  const detail = (summary.backdated_sales_details || [])[0];
  check('shift review carries backdated explanation',
    detail && detail.backdated_reason === 'فاتورة منسية في الدرج' &&
    detail.backdated_closing_id === properClosingId, detail);
  check('summary attaches overlapping saved closing',
    summary.closing && summary.closing.id === properClosingId,
    summary.closing);
  const exactSummary = await call('reports:shiftSummary', {
    from: summary.closing.from, to: summary.closing.to,
    userId: summary.user_id
  });
  check('exact closing period summary matches saved closing',
    exactSummary.closing &&
    exactSummary.closing.id === properClosingId &&
    new Date(exactSummary.from).getTime() ===
      new Date(exactSummary.closing.from).getTime() &&
    new Date(exactSummary.to).getTime() ===
      new Date(exactSummary.closing.to).getTime(), exactSummary.closing);

  // أسطح HTML الثابتة
  check('html opening wraps screen+print+supplier',
    HTML.includes('statementOpeningWrap') &&
    HTML.includes('printStatementOpeningWrap') &&
    HTML.includes('supplierStatementOpeningWrap'), null);
  check('html receipt executor copied both paths',
    HTML.includes('executorName: result.executorName') &&
    HTML.includes('executorName: entry.executor_name'), null);
  check('html collection reversals displayed',
    HTML.includes('reportCollectionReversals') &&
    HTML.includes('report.collection_reversals'), null);
  check('html backdated invoice explanation',
    HTML.includes('printInvoiceBackdatedDetails') &&
    HTML.includes('backdated_sales_details'), null);
  check('html search limit announced',
    HTML.includes('أحدث 5000 مطابقة'), null);
  for (const [el, bind] of [
    ['customerPaymentAmount', "enterNext('customerPaymentAmount'"],
    ['treasuryDirection', "enterNext('treasuryDirection'"],
    ['expenseTitle', "expenseEnterNext('expenseTitle'"],
    ['customerPaymentNotes', "submitOnEnter('customerPaymentNotes'"],
    ['treasuryNotes', "submitOnEnter('treasuryNotes'"]
  ]) {
    check('enter binding after element ' + el,
      HTML.indexOf(bind) > HTML.indexOf('id="' + el + '"'), null);
  }

  console.log(checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
