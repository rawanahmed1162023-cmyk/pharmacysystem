'use strict';

// المرحلة 84 (2.19.15): فائض مرتجع الشراء يظهر بمبلغه
// ووسيلته واتجاه «رُدّ من المورد» في الشاشة وكشف المورد
// والمطبوعة. مثال المحاسب: فائض 511.70 إنستا باي لا يظهر
// صفرًا، ومنطق الفلوس والدرج لا يتغير.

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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase84-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(
  path.join(realUserData, 'training-mode.flag'), '1'
);

function formatMoney(v) { return Number(v || 0).toFixed(2); }
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (name, value) => { paths[name] = value; },
    getPath: (name) => paths[name] || tempDir,
    getVersion: () => '2.19.15-test',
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
    name: 'مورد المرحلة 84', phone: '010084',
    attempt_key: 'p84-supplier'
  });
  check('supplier add', supplier.success === true,
    JSON.stringify(supplier));
  const med = await call('medicines:add', {
    name: 'دواء المرحلة 84', barcode: 'P84-001',
    selling_price: 600, min_stock: 0,
    attempt_key: 'p84-med'
  });
  check('medicine add', Number.isInteger(med.id),
    JSON.stringify(med));

  // شراء علبتين: 511.70 + 100 = 611.70، مدفوع كله إنستا باي.
  // لا مستحق، فمرتجع الأولى فائض كامل رُدّ من المورد.
  const purchase = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [
      {
        medicineId: med.id, quantity: 1, batchNumber: 'LOT-84A',
        expiryDate: '2028-06-01', purchasePrice: 511.70,
        sellingPrice: 600
      },
      {
        medicineId: med.id, quantity: 1, batchNumber: 'LOT-84B',
        expiryDate: '2028-06-01', purchasePrice: 100,
        sellingPrice: 600
      }
    ],
    notes: '', invoiceNumber: 'P84-1',
    paidNow: 611.70, paymentMethod: 'instapay',
    recipientNumber: '01008408408',
    attempt_key: 'p84-purchase'
  });
  check('purchase paid full instapay',
    purchase.success === true, JSON.stringify(purchase));
  eq('drawer untouched by instapay purchase', cashboxNet(), 0);
  eq('stock 2 after purchase', stock(med.id), 2);

  const items = db.prepare(
    'SELECT id, purchase_price FROM purchase_items ' +
    'WHERE purchase_id=? ORDER BY id'
  ).all(purchase.purchaseId);
  const ret = await call('purchases:return', {
    purchaseId: purchase.purchaseId,
    items: [{ purchaseItemId: items[0].id, quantity: 1 }],
    reason: 'فائض إنستا باي 84',
    refund_method: 'instapay',
    attempt_key: 'p84-return-instapay'
  });
  check('purchase return succeeds', ret.success === true,
    JSON.stringify(ret));
  eq('return total 511.70', ret.totalRefund, 511.70);
  eq('due offset zero', ret.dueOffset, 0);
  eq('cash refund zero', ret.cashRefund, 0);
  eq('instapay refund 511.70', ret.instapayRefund, 511.70);
  eq('refund amount total 511.70', ret.refundAmount, 511.70);
  check('refund method instapay', ret.refund_method === 'instapay');
  eq('drawer still zero after instapay surplus', cashboxNet(), 0);
  eq('stock 1 after return', stock(med.id), 1);

  const stored = one(
    'SELECT total_refund, due_offset, cash_refund, card_refund, ' +
    'wallet_refund, instapay_refund, refund_method ' +
    'FROM purchase_returns WHERE id=?', ret.returnId
  );
  eq('stored total 511.70', stored.total_refund, 511.70);
  eq('stored cash zero', stored.cash_refund, 0);
  eq('stored instapay 511.70', stored.instapay_refund, 511.70);
  check('stored method instapay',
    stored.refund_method === 'instapay');

  const statement = await call('suppliers:getStatement', {
    supplierId: supplier.id
  });
  const entry = statement.entries.find(
    e => e.type === 'purchase_return' && e.id === ret.returnId
  );
  check('statement entry exists', !!entry, JSON.stringify(statement));
  eq('statement refund_amount 511.70', entry.refund_amount, 511.70);
  eq('statement cash zero', entry.cash_refund, 0);
  eq('statement instapay 511.70', entry.instapay_refund, 511.70);
  eq('statement totals refund amount 511.70',
    statement.totals.total_refund_amount, 511.70);
  eq('statement balance due zero', statement.balance_due, 0);

  let details = await call(
    'purchases:getDetails', purchase.purchaseId
  );
  eq('details refund_amount 511.70',
    details.purchase.refund_amount, 511.70);
  eq('details instapay 511.70',
    details.purchase.instapay_refund, 511.70);
  eq('details due zero', details.purchase.due_amount, 0);

  // مرتجع ثانٍ كاش 100: التجميع في التفاصيل والمطبوعة
  // يعرض الوسيلتين، والكاش وحده يدخل الدرج.
  const retCash = await call('purchases:return', {
    purchaseId: purchase.purchaseId,
    items: [{ purchaseItemId: items[1].id, quantity: 1 }],
    reason: 'فائض كاش 84',
    refund_method: 'cash',
    attempt_key: 'p84-return-cash'
  });
  check('cash return succeeds', retCash.success === true,
    JSON.stringify(retCash));
  eq('cash refund amount 100', retCash.refundAmount, 100);
  eq('drawer +100 cash only', cashboxNet(), 100);
  details = await call('purchases:getDetails', purchase.purchaseId);
  eq('details aggregate refund 611.70',
    details.purchase.refund_amount, 611.70);
  eq('details aggregate cash 100', details.purchase.cash_refund, 100);
  eq('details aggregate instapay 511.70',
    details.purchase.instapay_refund, 511.70);

  // دالة العرض نفسها من index.html: لا صفر لغير النقدي،
  // والتفصيل يسمي كل وسيلة بمبلغها.
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const labelsStart = html.indexOf(
    'const PURCHASE_RETURN_REFUND_LABELS'
  );
  const helperEnd = html.indexOf(
    'function updatePurchaseReturnRefundHint', labelsStart
  );
  check('ui helper slice exists',
    labelsStart >= 0 && helperEnd > labelsStart);
  const ui = { formatMoney };
  vm.runInNewContext(
    html.slice(labelsStart, helperEnd) +
    '\nthis.breakdown = purchaseReturnRefundBreakdown;',
    ui
  );
  const oneMethod = ui.breakdown(ret);
  eq('ui breakdown total 511.70', oneMethod.total, 511.70);
  check('ui breakdown names instapay amount',
    oneMethod.text === 'إنستا باي 511.70 جنيه', oneMethod.text);
  const aggregate = ui.breakdown(details.purchase);
  eq('ui aggregate total 611.70', aggregate.total, 611.70);
  check('ui aggregate names both methods',
    aggregate.text.includes('كاش 100.00 جنيه') &&
    aggregate.text.includes('إنستا باي 511.70 جنيه'),
    aggregate.text);
  check('confirm direction from supplier',
    html.includes('سيُردّ من المورد ('));
  check('success direction from supplier',
    html.includes('ورُدّ من المورد ('));
  check('statement direction from supplier',
    html.includes('جنيه، ورُدّ من المورد ('));
  check('details direction from supplier',
    html.includes('فائض مرتجعات رُدّ من المورد: '));
  check('print direction from supplier',
    html.includes('فائض مرتجعات رُدّ من المورد:'));
  check('print methods span exists',
    html.includes('printPurchaseReturnRefundMethods'));
  check('no reversed supplier direction',
    !html.includes('رُدت للمورد') &&
    !html.includes('هيترد للمورد'));

  const audit = one(
    "SELECT details FROM audit_log WHERE action='purchase_return' " +
    'AND entity_id=? ORDER BY id DESC LIMIT 1', ret.returnId
  );
  check('audit direction from supplier',
    !!audit && audit.details.includes(
      '511.7 رُدّ من المورد بوسيلة: إنستا باي'
    ), audit && audit.details);

  console.log('phase84 node: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
