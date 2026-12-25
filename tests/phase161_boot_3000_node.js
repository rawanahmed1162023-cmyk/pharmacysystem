'use strict';
// المرحلة 161: إقلاع برشامة 3000 مرة بأمر أحمد (2026-12-24).
// كل إقلاع عملية Node جديدة مستقلة على userData حقيقي المسار
// (Electron stub فقط): رد whenReady يكمل حتى createWindow،
// handlers بعدد ثابت، بلا حوار/quit/relaunch، علامة الإصدار
// صحيحة، سلامة القاعدة وبيانات حارسة ثابتة، وstderr نظيف.
// التوزيع الافتراضي: 2900 متتالية على نفس البيانات + 25 تثبيتًا
// جديدًا × إقلاعين + 20 ترقية علامة قديمة + 20 علامة غائبة +
// 10 تدريب مع دخول فعلي = 3000. للتجربة السريعة فقط:
// BERSHAMA_BOOT_COUNT=30 node tests/phase161_boot_3000_node.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const REPO = process.env.BERSHAMA_REPO || path.resolve(__dirname, '..');
const VERSION = require(path.join(REPO, 'package.json')).version;
const TOTAL = Number(process.env.BERSHAMA_BOOT_COUNT || 3000);
if (!Number.isInteger(TOTAL) || TOTAL < 10) {
  console.error('BERSHAMA_BOOT_COUNT must be an integer >= 10');
  process.exit(2);
}

// better-sqlite3 قد لا يكون داخل المشروع في بيئة الاختبار؛
// البديل المحلي المعروف عندنا، ويمرر للأبناء عبر NODE_PATH.
let Database;
let bs3NodePath = '';
try {
  Database = require('better-sqlite3');
} catch (e) {
  const fallback = path.join(
    os.homedir(), 'workspace', 'tools', 'bs3', 'node_modules'
  );
  Database = require(path.join(fallback, 'better-sqlite3'));
  bs3NodePath = fallback;
}

const root = process.env.BERSHAMA_BOOT_ROOT ||
  fs.mkdtempSync(path.join(os.tmpdir(), 'phase161-boot3000-'));
fs.mkdirSync(root, { recursive: true });
const childPath = path.join(root, 'boot-child.js');

fs.writeFileSync(childPath, `
'use strict';
const fs = require('fs');
const path = require('path');
const REPO = process.env.BERSHAMA_REPO;
const appData = process.env.BOOT_APPDATA;
const training = process.env.BOOT_TRAINING === '1';
const expectSentinel = process.env.BOOT_SENTINEL === '1';
const loginTraining = process.env.BOOT_LOGIN_TRAINING === '1';
const liveTraining = process.env.BOOT_LIVE_TRAINING === '1';
const paths = { appData, userData: path.join(appData, 'pharmacysystem') };
let whenReadyCallback = null;
const handlers = {};
let windows = 0, loads = 0, dialogs = 0, quits = 0, exits = 0, relaunches = 0;
let windowTitle = '', loadedFile = '';
const stub = {
  app: {
    isPackaged: false,
    requestSingleInstanceLock: () => true,
    setPath: (name, value) => { paths[name] = value; },
    getPath: (name) => paths[name] || appData,
    getVersion: () => process.env.BOOT_VERSION,
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {},
    quit: () => { quits++; },
    exit: () => { exits++; },
    relaunch: () => { relaunches++; }
  },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {}
  },
  BrowserWindow: function (options) {
    windows++;
    windowTitle = options && options.title || '';
    this.on = () => {};
    this.loadFile = (file) => { loads++; loadedFile = file; };
    this.webContents = { on: () => {}, send: () => {} };
    this.isMinimized = () => false;
    this.restore = () => {};
    this.focus = () => {};
    this.close = () => {};
    this.show = () => {};
    this.maximize = () => {};
  },
  dialog: {
    showMessageBoxSync: () => { dialogs++; return 0; },
    showOpenDialogSync: () => { dialogs++; return null; },
    showOpenDialog: async () => {
      dialogs++; return { canceled: true, filePaths: [] };
    },
    showSaveDialog: async () => { dialogs++; return { canceled: true }; },
    showMessageBox: async () => { dialogs++; return { response: 0 }; }
  },
  Menu: {
    buildFromTemplate: (template) => template,
    setApplicationMenu: () => {}
  },
  shell: { openPath: async () => '' }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request) {
  if (request === 'electron') return stub;
  return originalLoad.apply(this, arguments);
};

function fail(message, detail) {
  const error = new Error(message + ' :: ' + JSON.stringify(detail));
  error.isBootAssertion = true;
  throw error;
}

(async () => {
  require(path.join(REPO, 'index.js'));
  if (!whenReadyCallback) fail('whenReady callback missing', null);
  whenReadyCallback();

  const handlerCount = Object.keys(handlers).length;
  if (windows !== 1 || loads !== 1) {
    fail('createWindow/loadFile not reached exactly once',
      { windows, loads, windowTitle, loadedFile });
  }
  if (!loadedFile.endsWith('index.html')) {
    fail('window did not load index.html', loadedFile);
  }
  if (dialogs || quits || exits || relaunches) {
    fail('dialog/quit/exit/relaunch during boot',
      { dialogs, quits, exits, relaunches });
  }
  if (!handlers['license:getStatus'] || !handlers['auth:login']) {
    fail('core handlers missing', Object.keys(handlers).length);
  }
  const license = await handlers['license:getStatus'](null);
  if (!license || typeof license !== 'object') {
    fail('license:getStatus did not answer', license);
  }

  let loginOk = false;
  let liveSaleOk = false;
  if (loginTraining) {
    const login = await handlers['auth:login'](null,
      { username: 'demo', password: 'demo1234' });
    loginOk = !!login && login.success !== false;
    if (!loginOk) fail('training login failed', login);
  }
  if (liveTraining) {
    // عملية حية بعد آخر إقلاع تدريب: صنف وشراء وبيع كاش
    // بالمعالجات الحقيقية، حتى لا يكون الفتح شكليًا.
    const stamp = Date.now();
    const med = await handlers['medicines:add'](null, {
      name: 'دواء ما بعد الإقلاع', barcode: 'BOOT-LIVE-' + stamp,
      selling_price: 50, min_stock: 0,
      attempt_key: 'boot161-med-' + stamp
    });
    if (!med || !med.id) fail('live medicine add failed', med);
    const supplier = await handlers['suppliers:add'](null, {
      name: 'مورد ما بعد الإقلاع', phone: '01000003002',
      attempt_key: 'boot161-sup-' + stamp
    });
    if (!supplier || !supplier.id) {
      fail('live supplier add failed', supplier);
    }
    const buy = await handlers['purchases:complete'](null, {
      supplierId: supplier.id,
      items: [{ medicineId: med.id, quantity: 10, bonusQuantity: 0,
        batchNumber: 'BOOT-LIVE-B1', expiryDate: '2028-06-01',
        purchasePrice: 37.43, sellingPrice: 50 }],
      notes: '', invoiceNumber: 'BOOT161-LIVE', paidNow: 0,
      paymentMethod: 'cash', attempt_key: 'boot161-buy-' + stamp
    });
    if (!buy || buy.success !== true) fail('live purchase failed', buy);
    const sale = await handlers['sales:complete'](null, {
      items: [{ id: med.id, quantity: 1, unit: 'box' }],
      paidCash: 50, attempt_key: 'boot161-sale-' + stamp
    });
    if (!sale || !sale.saleId) fail('live sale failed', sale);
    liveSaleOk = true;
  }

  const userData = paths.userData;
  let marker = null;
  if (!training) {
    marker = fs.readFileSync(
      path.join(userData, 'last-opened-version.txt'), 'utf8'
    ).trim();
    if (marker !== process.env.BOOT_VERSION) {
      fail('version marker mismatch',
        { marker, expected: process.env.BOOT_VERSION });
    }
  }

  const Database = require('better-sqlite3');
  const db = new Database(path.join(userData, 'pharmacy.db'),
    { readonly: true });
  const integrity = db.pragma('integrity_check', { simple: true });
  const fkIssues = db.pragma('foreign_key_check').length;
  const userVersion = db.pragma('user_version', { simple: true });
  if (integrity !== 'ok' || fkIssues !== 0) {
    fail('database integrity failed', { integrity, fkIssues });
  }

  let sentinel = null;
  if (expectSentinel) {
    const cents = (sql) => Math.round(db.prepare(sql).get().cents);
    sentinel = {
      owners: db.prepare(
        "SELECT COUNT(*) AS n FROM users " +
        "WHERE username = 'bootowner' AND role = 'owner' " +
        'AND is_active = 1'
      ).get().n,
      medicineQty: db.prepare(
        "SELECT quantity FROM medicines WHERE barcode = 'BOOT3000'"
      ).get()?.quantity,
      batchQty: db.prepare(
        "SELECT quantity FROM batches WHERE batch_number = 'BOOT3000-B1'"
      ).get()?.quantity,
      batchReceivedQty: db.prepare(
        'SELECT received_quantity FROM batches ' +
        "WHERE batch_number = 'BOOT3000-B1'"
      ).get()?.received_quantity,
      batchCostOutQty: db.prepare(
        'SELECT cost_out_quantity FROM batches ' +
        "WHERE batch_number = 'BOOT3000-B1'"
      ).get()?.cost_out_quantity,
      batchCostOutCents: db.prepare(
        'SELECT cost_out_cents FROM batches ' +
        "WHERE batch_number = 'BOOT3000-B1'"
      ).get()?.cost_out_cents,
      batchCostPoolCents: db.prepare(
        'SELECT cost_pool_cents FROM batches ' +
        "WHERE batch_number = 'BOOT3000-B1'"
      ).get()?.cost_pool_cents,
      customers: db.prepare(
        "SELECT COUNT(*) AS n FROM customers " +
        "WHERE phone = '01000003000'"
      ).get().n,
      purchases: db.prepare(
        'SELECT COUNT(*) AS n FROM purchases'
      ).get().n,
      purchaseTotalCents: cents(
        'SELECT COALESCE(SUM(total), 0) * 100 AS cents FROM purchases'
      ),
      sales: db.prepare('SELECT COUNT(*) AS n FROM sales').get().n,
      salesTotalCents: cents(
        'SELECT COALESCE(SUM(total), 0) * 100 AS cents FROM sales'
      ),
      saleReturns: db.prepare(
        'SELECT COUNT(*) AS n FROM sale_returns'
      ).get().n,
      saleReturnTotalCents: cents(
        'SELECT COALESCE(SUM(total_refund), 0) * 100 AS cents ' +
        'FROM sale_returns'
      ),
      customerDebtCents: cents(
        'SELECT ((SELECT COALESCE(SUM(deferred_amount), 0) FROM sales) - ' +
        '(SELECT COALESCE(SUM(deferred_credit), 0) FROM sale_returns) - ' +
        '(SELECT COALESCE(SUM(amount), 0) FROM customer_payments)) ' +
        '* 100 AS cents'
      ),
      supplierDueCents: cents(
        'SELECT ((SELECT COALESCE(SUM(total - COALESCE(paid_now, 0)), 0) ' +
        'FROM purchases) - ' +
        '(SELECT COALESCE(SUM(amount), 0) FROM supplier_payments)) ' +
        '* 100 AS cents'
      ),
      supplierPaymentsCents: cents(
        'SELECT COALESCE(SUM(amount), 0) * 100 AS cents ' +
        'FROM supplier_payments'
      ),
      customerPaymentsCents: cents(
        'SELECT COALESCE(SUM(amount), 0) * 100 AS cents ' +
        'FROM customer_payments'
      ),
      expensesCents: cents(
        'SELECT COALESCE(SUM(amount), 0) * 100 AS cents FROM expenses'
      ),
      closings: db.prepare(
        'SELECT COUNT(*) AS n FROM shift_closings'
      ).get().n,
      closingVarianceCents: db.prepare(
        'SELECT COALESCE(SUM(variance_cents), 0) AS n ' +
        'FROM shift_closings'
      ).get().n,
      cashNetCents: cents(
        'SELECT COALESCE(SUM(CASE direction WHEN char(105, 110) ' +
        'THEN amount ELSE -amount END), 0) * 100 AS cents ' +
        'FROM cashbox_transactions'
      ),
      auditSentinel: db.prepare(
        "SELECT COUNT(*) AS n FROM audit_log " +
        "WHERE action = 'boot3000_sentinel'"
      ).get().n,
      pharmacyName: db.prepare(
        "SELECT value FROM settings WHERE key = 'pharmacy_name'"
      ).get()?.value
    };
    const expected = {
      owners: 1,
      medicineQty: 85,
      batchQty: 85,
      batchReceivedQty: 110,
      batchCostOutQty: 25,
      batchCostOutCents: 85068,
      batchCostPoolCents: 289232,
      customers: 1,
      purchases: 1,
      purchaseTotalCents: 374300,
      sales: 2,
      salesTotalCents: 150000,
      saleReturns: 1,
      saleReturnTotalCents: 25000,
      customerDebtCents: 45000,
      supplierDueCents: 274300,
      supplierPaymentsCents: 100000,
      customerPaymentsCents: 30000,
      expensesCents: 20000,
      closings: 1,
      closingVarianceCents: 0,
      cashNetCents: 460000,
      auditSentinel: 1,
      pharmacyName: 'صيدلية اختبار الإقلاع'
    };
    for (const [key, value] of Object.entries(expected)) {
      if (sentinel[key] !== value) {
        fail('sentinel changed: ' + key,
          { actual: sentinel[key], expected: value, sentinel });
      }
    }
  }
  if (training) {
    const demo = db.prepare(
      "SELECT COUNT(*) AS n FROM users WHERE username = 'demo'"
    ).get().n;
    if (demo !== 1) fail('training demo owner missing', demo);
  }
  db.close();

  const backupDir = path.join(userData, 'backups');
  let backupFiles = [];
  try { backupFiles = fs.readdirSync(backupDir); } catch (e) {}
  const counts = {
    auto: backupFiles.filter((n) =>
      /^pharmacy-auto-.*\\.db$/.test(n)).length,
    preOwner: backupFiles.filter((n) =>
      /^pharmacy-pre-owner-.*\\.db$/.test(n)).length,
    preUpgrade: backupFiles.filter((n) =>
      /^pre-upgrade-.*\\.db$/.test(n)).length,
    tmp: backupFiles.filter((n) => n.includes('.tmp')).length
  };
  if (counts.auto > 14 || counts.preOwner > 2 ||
      counts.preUpgrade > 1) {
    fail('backup accumulation beyond caps', counts);
  }

  console.log(JSON.stringify({
    handlers: handlerCount,
    windows,
    loads,
    dialogs,
    quits,
    exits,
    relaunches,
    marker,
    integrity,
    fkIssues,
    userVersion,
    loginOk,
    liveSaleOk,
    backups: counts,
    userData
  }));
  // لا process.exit: نترك حلقة الأحداث تفرغ طبيعيًا حتى تنتهي
  // النسخة التلقائية عند الإقلاع كما في الإغلاق النظيف.
})().catch((error) => {
  console.error(error && error.stack || error);
  process.exitCode = 2;
});
`);

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, {
    N: 16384, r: 8, p: 1,
    maxmem: 128 * 16384 * 8 + 32 * 1024 * 1024
  });
  return 'scrypt:16384:8:1:' + salt.toString('hex') + ':' +
    hash.toString('hex');
}

function seedSentinel(userData) {
  // قاعدة واقعية لا فارغة: شراء 100+10 بونص ×37.43، بيع كاش
  // وآجل، مرتجع، تحصيل، سداد مورد، مصروف، وتقفيل مقفول.
  // كل رقم بعدها بصمة مالية تُفحص في كل إقلاع تالٍ.
  const db = new Database(path.join(userData, 'pharmacy.db'));
  const seed = db.transaction(() => {
    const owner = db.prepare(
      'INSERT INTO users (username, display_name, password_hash, role) ' +
      'VALUES (?, ?, ?, ?)'
    ).run('bootowner', 'مالك اختبار الإقلاع',
      hashPassword('Boot3000Pass!'), 'owner');
    const ownerId = Number(owner.lastInsertRowid);
    const supplier = db.prepare(
      'INSERT INTO suppliers (name, phone) VALUES (?, ?)'
    ).run('مورد حارس الإقلاع', '01000003001');
    const customer = db.prepare(
      'INSERT INTO customers (name, phone, phone_normalized, created_by) ' +
      'VALUES (?, ?, ?, ?)'
    ).run('عميل حارس الإقلاع', '01000003000', '01000003000', ownerId);
    const medicine = db.prepare(
      'INSERT INTO medicines (name, barcode, quantity, purchase_price, ' +
      'selling_price, expiry_date, min_stock, arabic_name) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run('Boot Sentinel 50mg', 'BOOT3000', 85, 37.43, 50,
      '2027-12-31', 10, 'حارس الإقلاع');
    const medicineId = Number(medicine.lastInsertRowid);
    const batch = db.prepare(
      'INSERT INTO batches (medicine_id, batch_number, quantity, ' +
      'purchase_price, selling_price, expiry_date, received_quantity, ' +
      'cost_pool_cents, cost_out_quantity, cost_out_cents) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(medicineId, 'BOOT3000-B1', 85, 37.43, 50,
      '2027-12-31', 110, 289232, 25, 85068);
    const batchId = Number(batch.lastInsertRowid);

    const purchase = db.prepare(
      'INSERT INTO purchases (supplier_id, invoice_number, total, ' +
      'paid_now, payment_method, created_by, executor_name) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(supplier.lastInsertRowid, 'BOOT3000-P1', 3743, 0,
      'cash', ownerId, 'مالك اختبار الإقلاع');
    db.prepare(
      'INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, ' +
      'quantity, purchase_price, selling_price, expiry_date, ' +
      'bonus_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(purchase.lastInsertRowid, medicineId, batchId, 100,
      37.43, 50, '2027-12-31', 10);
    const supplierPayment = db.prepare(
      'INSERT INTO supplier_payments (supplier_id, amount, ' +
      'payment_method, notes, created_by) VALUES (?, ?, ?, ?, ?)'
    ).run(supplier.lastInsertRowid, 1000, 'cash',
      'سداد حارس', ownerId);

    const unitCost = 3743 / 110;
    function addSale(total, paidCash, deferredAmount, customerId, qty) {
      const sale = db.prepare(
        'INSERT INTO sales (total, discount, paid_cash, paid_card, ' +
        'paid_wallet, paid_instapay, received_cash, customer_id, ' +
        'deferred_amount, customer_name, created_by, executor_name) ' +
        'VALUES (?, 0, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?)'
      ).run(total, paidCash, paidCash, customerId, deferredAmount,
        customerId ? 'عميل حارس الإقلاع' : null, ownerId,
        'مالك اختبار الإقلاع');
      const item = db.prepare(
        'INSERT INTO sale_items (sale_id, medicine_id, medicine_name, ' +
        'quantity, unit_price, line_total, unit_cost, cost_recorded, unit) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0)'
      ).run(sale.lastInsertRowid, medicineId, 'Boot Sentinel 50mg',
        qty, 50, total, unitCost);
      db.prepare(
        'INSERT INTO sale_item_batches (sale_item_id, batch_id, ' +
        'quantity, unit_cost, zero_quantity) VALUES (?, ?, ?, ?, 0)'
      ).run(item.lastInsertRowid, batchId, qty, unitCost);
      return { saleId: Number(sale.lastInsertRowid),
        itemId: Number(item.lastInsertRowid) };
    }
    const cashSale = addSale(500, 500, 0, null, 10);
    const creditSale = addSale(1000, 0, 1000,
      Number(customer.lastInsertRowid), 20);
    const saleReturn = db.prepare(
      'INSERT INTO sale_returns (sale_id, total_refund, reason, ' +
      'cash_refund, card_refund, deferred_credit, wallet_refund, ' +
      'instapay_refund, created_by) VALUES (?, ?, ?, 0, 0, ?, 0, 0, ?)'
    ).run(creditSale.saleId, 250, 'مرتجع حارس', 250, ownerId);
    const returnItem = db.prepare(
      'INSERT INTO sale_return_items (sale_return_id, sale_item_id, ' +
      'quantity, unit_price, line_total, unit) VALUES (?, ?, ?, ?, ?, 0)'
    ).run(saleReturn.lastInsertRowid, creditSale.itemId, 5, 50, 250);
    db.prepare(
      'INSERT INTO sale_return_item_batches (sale_return_item_id, ' +
      'batch_id, quantity, unit_cost, zero_quantity) ' +
      'VALUES (?, ?, ?, ?, 0)'
    ).run(returnItem.lastInsertRowid, batchId, 5, unitCost);
    const customerPayment = db.prepare(
      'INSERT INTO customer_payments (customer_id, amount, notes, ' +
      'created_by, payment_method, received_cash, executor_name) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(customer.lastInsertRowid, 300, 'تحصيل حارس', ownerId,
      'cash', 300, 'مالك اختبار الإقلاع');
    const expense = db.prepare(
      'INSERT INTO expenses (title, amount, category, notes, ' +
      'payment_method, created_by) VALUES (?, ?, ?, ?, ?, ?)'
    ).run('مصروف حارس الإقلاع', 200, 'تشغيل', 'حارس', 'cash', ownerId);
    db.prepare(
      'INSERT INTO expense_movements (expense_id, direction, amount, ' +
      'payment_method, created_by) VALUES (?, ?, ?, ?, ?)'
    ).run(expense.lastInsertRowid, 'out', 200, 'cash', ownerId);

    const cashbox = db.prepare(
      'INSERT INTO cashbox_transactions ' +
      '(direction, source, reference_id, amount, notes, created_by) ' +
      'VALUES (?, ?, ?, ?, ?, ?)'
    );
    cashbox.run('in', 'boot3000_float', null, 5000,
      'عهدة حارسة', ownerId);
    cashbox.run('out', 'supplier_payment',
      supplierPayment.lastInsertRowid, 1000, 'سداد مورد حارس', ownerId);
    cashbox.run('in', 'sale', cashSale.saleId, 500,
      'بيع كاش حارس', ownerId);
    cashbox.run('in', 'customer_payment',
      customerPayment.lastInsertRowid, 300, 'تحصيل حارس', ownerId);
    cashbox.run('out', 'expense', expense.lastInsertRowid, 200,
      'مصروف حارس', ownerId);

    db.prepare(
      'INSERT INTO shift_closings (user_id, username, display_name, ' +
      'period_from, period_to, expected_cents, counted_cents, ' +
      'variance_cents, opening_cents) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)'
    ).run(ownerId, 'bootowner', 'مالك اختبار الإقلاع',
      '2026-12-24 00:00:00', '2026-12-24 23:59:59',
      460000, 460000, 500000);
    db.prepare(
      'INSERT INTO audit_log (user_id, username, action, entity, details) ' +
      'VALUES (?, ?, ?, ?, ?)'
    ).run(ownerId, 'bootowner', 'boot3000_sentinel',
      'boot_test',
      '110 مستلمة، 85 باقية، دين عميل 450، مستحق مورد 2743، درج 4600');
    db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ' +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run('pharmacy_name', 'صيدلية اختبار الإقلاع');
  });
  seed();
  db.close();
}

function copySeededDatabase(sourceUserData, destUserData) {
  fs.mkdirSync(destUserData, { recursive: true });
  const source = new Database(
    path.join(sourceUserData, 'pharmacy.db'), { readonly: true }
  );
  const destPath = path.join(destUserData, 'pharmacy.db');
  source.exec(
    "VACUUM INTO '" + destPath.replace(/'/g, "''") + "'"
  );
  source.close();
}

const plan = TOTAL >= 3000
  ? { main: TOTAL - 100, freshPairs: 25, upgrade: 20,
      missingMarker: 20, training: 10 }
  : { main: TOTAL - 10, freshPairs: 2, upgrade: 2,
      missingMarker: 2, training: 2 };
const planned = plan.main + plan.freshPairs * 2 + plan.upgrade +
  plan.missingMarker + plan.training;
if (planned !== TOTAL || plan.main < 2) {
  console.error('Invalid boot plan', { TOTAL, plan, planned });
  process.exit(2);
}

let completed = 0;
let expectedHandlers = null;
const durations = [];
const mainDurations = [];
const scenarioCounts = {};
const startedAt = Date.now();

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1,
    Math.floor(sorted.length * p))];
}

function runBoot(scenario, scenarioIndex, appData, options = {}) {
  const bootNumber = completed + 1;
  const env = {
    ...process.env,
    BERSHAMA_REPO: REPO,
    BOOT_APPDATA: appData,
    BOOT_VERSION: VERSION,
    BOOT_TRAINING: options.training ? '1' : '0',
    BOOT_SENTINEL: options.sentinel ? '1' : '0',
    BOOT_LOGIN_TRAINING: options.loginTraining ? '1' : '0',
    BOOT_LIVE_TRAINING: options.liveTraining ? '1' : '0'
  };
  if (bs3NodePath) {
    env.NODE_PATH = bs3NodePath +
      (env.NODE_PATH ? path.delimiter + env.NODE_PATH : '');
  }
  const t0 = Date.now();
  const result = spawnSync(process.execPath, [childPath], {
    encoding: 'utf8',
    timeout: 60000,
    env,
    maxBuffer: 4 * 1024 * 1024
  });
  const duration = Date.now() - t0;
  durations.push(duration);
  if (scenario === 'main') mainDurations.push(duration);

  let parsed = null;
  try { parsed = JSON.parse(result.stdout.trim()); } catch (e) {}
  const problems = [];
  if (result.error) problems.push('spawn error: ' + result.error.message);
  if (result.status !== 0) {
    problems.push('exit status ' + result.status +
      (result.signal ? ' signal ' + result.signal : ''));
  }
  if (result.stderr) problems.push('stderr not clean');
  if (!parsed) problems.push('stdout is not one JSON object');
  if (parsed) {
    if (expectedHandlers === null) {
      expectedHandlers = parsed.handlers;
    } else if (parsed.handlers !== expectedHandlers) {
      problems.push('handler count changed ' + expectedHandlers +
        ' -> ' + parsed.handlers);
    }
    if (options.expectPreUpgrade !== undefined &&
        parsed.backups.preUpgrade !== options.expectPreUpgrade) {
      problems.push('pre-upgrade snapshots ' +
        parsed.backups.preUpgrade + ' != ' +
        options.expectPreUpgrade);
    }
  }

  if (problems.length) {
    console.error(JSON.stringify({
      result: 'FAIL',
      version: VERSION,
      bootNumber,
      scenario,
      scenarioIndex,
      problems,
      durationMs: duration,
      stdout: result.stdout,
      stderr: result.stderr,
      preservedRoot: root
    }, null, 2));
    process.exit(1);
  }

  completed++;
  scenarioCounts[scenario] = (scenarioCounts[scenario] || 0) + 1;
  if (completed % 100 === 0 || completed === TOTAL) {
    const elapsedSec = (Date.now() - startedAt) / 1000;
    console.log(
      'boot ' + completed + '/' + TOTAL +
      ' scenario=' + scenario +
      ' elapsed=' + elapsedSec.toFixed(1) + 's' +
      ' avg=' + (durations.reduce((a, b) => a + b, 0) /
        durations.length).toFixed(0) + 'ms' +
      ' max=' + Math.max(...durations) + 'ms'
    );
  }
  return parsed;
}

console.log(JSON.stringify({
  result: 'START',
  version: VERSION,
  total: TOTAL,
  plan,
  repo: REPO,
  root
}));

// 1) الأغلبية: نفس userData متتالية، أولها تثبيت جديد ثم
// بيانات حارسة مال/مخزون ثابتة في كل إقلاع بعدها.
const mainAppData = path.join(root, 'main', 'appData');
const mainUserData = path.join(mainAppData, 'pharmacysystem');
runBoot('main', 1, mainAppData, { expectPreUpgrade: 0 });
seedSentinel(mainUserData);
for (let i = 2; i <= plan.main; i++) {
  runBoot('main', i, mainAppData,
    { sentinel: true, expectPreUpgrade: 0 });
}

// 2) تثبيتات جديدة مستقلة: إقلاع أول وثانٍ لكل واحد.
for (let i = 1; i <= plan.freshPairs; i++) {
  const appData = path.join(root, 'fresh-' + i, 'appData');
  runBoot('fresh-first', i, appData, { expectPreUpgrade: 0 });
  runBoot('fresh-second', i, appData, { expectPreUpgrade: 0 });
}

// 3) ترقية: قاعدة قائمة ببيانات حارسة وعلامة إصدار أقدم.
for (let i = 1; i <= plan.upgrade; i++) {
  const appData = path.join(root, 'upgrade-' + i, 'appData');
  const userData = path.join(appData, 'pharmacysystem');
  copySeededDatabase(mainUserData, userData);
  fs.writeFileSync(
    path.join(userData, 'last-opened-version.txt'), '2.19.39'
  );
  runBoot('upgrade-old-marker', i, appData,
    { sentinel: true, expectPreUpgrade: 1 });
}

// 4) قاعدة قائمة بلا علامة إصدار أصلًا.
for (let i = 1; i <= plan.missingMarker; i++) {
  const appData = path.join(root, 'missing-marker-' + i, 'appData');
  const userData = path.join(appData, 'pharmacysystem');
  copySeededDatabase(mainUserData, userData);
  runBoot('missing-marker', i, appData,
    { sentinel: true, expectPreUpgrade: 1 });
}

// 5) تدريب على نفس بياناته، مع دخول فعلي كل مرة.
const trainingAppData = path.join(root, 'training', 'appData');
const trainingRealUserData =
  path.join(trainingAppData, 'pharmacysystem');
fs.mkdirSync(trainingRealUserData, { recursive: true });
fs.writeFileSync(
  path.join(trainingRealUserData, 'training-mode.flag'),
  new Date().toISOString()
);
for (let i = 1; i <= plan.training; i++) {
  // تجديد العلم قبل كل إقلاع كما يفعل الدخول الفوري للتدريب،
  // حتى لا يتحول الاختبار لسؤال علم قديم بعد 5 دقائق.
  fs.writeFileSync(
    path.join(trainingRealUserData, 'training-mode.flag'),
    new Date().toISOString()
  );
  runBoot('training', i, trainingAppData,
    { training: true, loginTraining: true,
      liveTraining: i === plan.training });
}

const first100 = mainDurations.slice(0, 100);
const last100 = mainDurations.slice(-100);
const avg = (values) =>
  values.reduce((a, b) => a + b, 0) / values.length;
const summary = {
  result: 'PASS',
  version: VERSION,
  completed,
  total: TOTAL,
  plan,
  scenarioCounts,
  handlers: expectedHandlers,
  elapsedSec: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
  bootMs: {
    avg: Math.round(avg(durations)),
    p50: percentile(durations, 0.50),
    p95: percentile(durations, 0.95),
    max: Math.max(...durations),
    mainFirst100Avg: Math.round(avg(first100)),
    mainLast100Avg: Math.round(avg(last100))
  },
  sentinel: {
    medicineQty: 85,
    batchQty: 85,
    batchCostPoolCents: 289232,
    customerDebtCents: 45000,
    supplierDueCents: 274300,
    cashNetCents: 460000
  },
  root
};
console.log(JSON.stringify(summary, null, 2));

if (!process.env.BERSHAMA_BOOT_KEEP) {
  fs.rmSync(root, { recursive: true, force: true });
  console.log('temporary boot data removed; ' +
    'set BERSHAMA_BOOT_KEEP=1 to keep it');
}
