'use strict';

// =============================================================
// المرحلة 32 (الإصدار 2.8.1): بند المالك المعتمد 2026-12-11
// «سقف استعادة العلبة المفتوحة على العدد والقيمة معًا» —
// بطارية Node بالـ Handlers الحقيقية من index.js وقاعدة
// database.js الحقيقية. سقف العدد والقيمة نفسه قائم منذ
// 2.6.0 (و-ب2)؛ هذه البطارية تثبته بمشاهد الصيدلية الحقيقية
// التي ناقشها المالك (حساب مزدوج: نفس الشرائط دخلت من باب
// الجرد ثم باب المرتجع) وتثبت اكتمال صياغة التسوية في
// 2.8.1: العدد ووحدته (شريط/برشامة) والقيمة بالجنيه، في
// سجل العمليات فقط بلا ظهور في الرئيسية.
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');

let checks = 0;
let failures = 0;

function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    console.log(
      'FAIL: ' + name +
      (detail !== undefined ? ' :: ' + detail : '')
    );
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase32-'));
const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.8.1-test' },
  ipcMain: {
    handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {}
  },
  BrowserWindow: function () {},
  dialog: {
    showSaveDialog: async () => ({ canceled: true }),
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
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

const ownerUser = {
  id: 1, username: 'owner', display_name: 'المالك', role: 'owner'
};
let currentUser = ownerUser;

function requireAnyPermission() {}
function requirePermission() {
  return ownerUser;
}

function requireLogin() {
  return currentUser;
}

function hasPermission(user) {
  return Boolean(user) && user.role === 'owner';
}

function assertWritable() {}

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

function sliceBetween(startMarker, endMarker) {
  const start = INDEX_JS.indexOf(startMarker);
  if (start < 0) {
    throw new Error('start marker not found: ' + startMarker);
  }
  const end = INDEX_JS.indexOf(
    endMarker, start + startMarker.length
  );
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
  const end = INDEX_JS.indexOf(
    '\nipcMain.handle(', start + startMarker.length
  );
  return INDEX_JS.slice(start, end < 0 ? undefined : end + 1);
}

const combined =
  sliceBetween('const insertCashbox', '// ===== المرحلة 3أ') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function normalizeDirectoryName',
    '// مفتاح باركود قانوني') +
  sliceBetween(
    'function validateStripDefinition', 'function importMedicineRows'
  ) +
  sliceHandler('sales:complete') +
  sliceHandler('sales:return') +
  sliceBetween(
    "ipcMain.handle('reports:getProfit'",
    "ipcMain.handle('reports:shiftSummary'"
  ) +
  sliceBetween(
    'function zeroValueQuantity',
    "ipcMain.handle('batches:update'"
  );

eval(combined);

// --- Seed ------------------------------------------------------
db.prepare(
  'INSERT INTO users (username, display_name, password_hash, role) ' +
  'VALUES (?, ?, ?, ?)'
).run('owner', 'المالك', 'scrypt:aa:bb', 'owner');

function addBatch(medicineId, number, quantity, purchasePrice, expiry) {
  return Number(db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, ' +
    'purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, ?, ?, ?, ?)'
  ).run(medicineId, number, quantity, purchasePrice, 0, expiry)
    .lastInsertRowid);
}

function lotOf(medicineId) {
  return db.prepare(
    'SELECT * FROM opened_stock WHERE medicine_id = ? ORDER BY id'
  ).all(medicineId);
}

function saleItemOf(saleId) {
  return db.prepare(
    'SELECT id FROM sale_items WHERE sale_id = ?'
  ).get(saleId);
}

function lastReturnAudit() {
  const row = db.prepare(
    "SELECT details FROM audit_log WHERE action = 'sale_return' " +
    'ORDER BY id DESC'
  ).get();
  return row ? row.details : '';
}

async function main() {
  const addMed = (data) => call('medicines:add', data);

  // ===== المشهد الأول: حساب مزدوج بالشرائط =====
  // 50 علبة، شراء العلبة 90 وبيعها 120، 10 شرائط (شريط 12).
  const medA = await addMed({
    name: 'CapStripMed', selling_price: 120, min_stock: 0,
    strips_per_box: 10
  });
  addBatch(medA.id, 'A1', 50, 90, '2030-01-01');

  // بيعان (6 ثم 4) حتى تُفتح علبة فعلًا؛ بيع 10 دفعة واحدة
  // يتفكك لعلبة مقفلة ولا يولّد دفعة فرط.
  const saleA = await call('sales:complete', {
    items: [{ id: medA.id, quantity: 6, unit: 'strip' }]
  });
  await call('sales:complete', {
    items: [{ id: medA.id, quantity: 4, unit: 'strip' }]
  });
  check('A: strip sale of a full box completes',
    Number.isInteger(saleA.saleId), JSON.stringify(saleA));
  let lots = lotOf(medA.id);
  eq('A: one opened lot', lots.length, 1);
  eq('A: lot emptied by the sale', lots[0].strips_remaining, 0);
  eq('A: lot cost fully out (9000 piasters)',
    lots[0].cost_out_cents, 9000);

  // 6 شرائط رجعوا على الرف بلا تسجيل مرتجع؛ الجرد يجدهم.
  const countA = await call('inventory:adjust', {
    openedId: lots[0].id, countedQuantity: 6,
    expectedSystemQuantity: 0,
    reason: 'شرائط على الرف غير مسجلة'
  });
  check('A: opened-lot count completes',
    countA && countA.success === true, JSON.stringify(countA));
  lots = lotOf(medA.id);
  eq('A: count sets remaining to the counted 6',
    lots[0].strips_remaining, 6);
  eq('A: count resyncs cost_out to 4 strips out (3600)',
    lots[0].cost_out_cents, 3600);

  // الجرد فوق إجمالي العلبة مرفوض أصلًا (باب الجرد نفسه مقصوص).
  const countOver = await call('inventory:adjust', {
    openedId: lots[0].id, countedQuantity: 11,
    expectedSystemQuantity: 6, reason: 'اختبار'
  });
  expectError('A: count above the box total is refused',
    countOver, 'أكبر من عدد');

  // المرتجع يُسجَّل بعدها: نفس الـ6 من الباب الثاني.
  const returnA = await call('sales:return', {
    saleId: saleA.saleId,
    items: [{ saleItemId: saleItemOf(saleA.saleId).id, quantity: 6 }],
    reason: 'مرتجع عميل'
  });
  check('A: late return still completes (counter never blocked)',
    Number.isInteger(returnA.returnId), JSON.stringify(returnA));
  eq('A: refund untouched by the cap (6 x 12)',
    returnA.totalRefund, 72);
  lots = lotOf(medA.id);
  eq('A: quantity capped at the box total, never 12',
    lots[0].strips_remaining, 10);
  eq('A: cost_out floored at zero, never negative',
    lots[0].cost_out_cents, 0);
  eq('A: lot stock value capped at box cost 90, never 108',
    (lots[0].box_cost_cents - lots[0].cost_out_cents) / 100, 90);
  const auditA = lastReturnAudit();
  check('A: settlement noted in the return audit',
    auditA.includes('تسوية فائض استعادة'), auditA);
  check('A: settlement quantity carries its unit (2 strips)',
    auditA.includes('كمية زائدة 2 شريط'), auditA);
  check('A: settlement value in EGP (18.00), not piasters',
    auditA.includes('قيمة زائدة 18.00 جنيه'), auditA);

  // ===== المشهد الثاني: مرتجع شرعي أكبر من علبة =====
  // عميل اشترى 6 وآخر 6 (4 من الأولى + 2 من ثانية) ورجّعا.
  const medB = await addMed({
    name: 'CapLegitMed', selling_price: 120, min_stock: 0,
    strips_per_box: 10
  });
  addBatch(medB.id, 'B1', 50, 90, '2030-01-01');

  const saleB1 = await call('sales:complete', {
    items: [{ id: medB.id, quantity: 6, unit: 'strip' }]
  });
  const saleB2 = await call('sales:complete', {
    items: [{ id: medB.id, quantity: 6, unit: 'strip' }]
  });
  lots = lotOf(medB.id);
  eq('B: two opened lots after selling 12 strips', lots.length, 2);
  eq('B: first lot empty', lots[0].strips_remaining, 0);
  eq('B: second lot has 8 left', lots[1].strips_remaining, 8);

  const returnB1 = await call('sales:return', {
    saleId: saleB1.saleId,
    items: [{ saleItemId: saleItemOf(saleB1.saleId).id, quantity: 6 }],
    reason: 'مرتجع شرعي'
  });
  check('B: first legitimate return completes',
    Number.isInteger(returnB1.returnId), JSON.stringify(returnB1));
  check('B: no settlement on a legitimate return',
    !lastReturnAudit().includes('تسوية فائض استعادة'),
    lastReturnAudit());

  const returnB2 = await call('sales:return', {
    saleId: saleB2.saleId,
    items: [{ saleItemId: saleItemOf(saleB2.saleId).id, quantity: 6 }],
    reason: 'مرتجع شرعي'
  });
  check('B: second legitimate return completes',
    Number.isInteger(returnB2.returnId), JSON.stringify(returnB2));
  check('B: still no settlement (return splits over its own lots)',
    !lastReturnAudit().includes('تسوية فائض استعادة'),
    lastReturnAudit());
  lots = lotOf(medB.id);
  eq('B: first lot whole again (10)', lots[0].strips_remaining, 10);
  eq('B: second lot whole again (10)', lots[1].strips_remaining, 10);
  eq('B: first lot cost_out back to zero', lots[0].cost_out_cents, 0);
  eq('B: second lot cost_out back to zero', lots[1].cost_out_cents, 0);

  // ===== المشهد الثالث: حساب مزدوج بالبرشامات =====
  // علبة 10 شرائط × 3 برشامات = 30، شراء 90 وبيع 120.
  const medC = await addMed({
    name: 'CapTabletMed', selling_price: 120, min_stock: 0,
    strips_per_box: 10, tablets_per_box: 30
  });
  addBatch(medC.id, 'C1', 50, 90, '2030-01-01');

  const saleC = await call('sales:complete', {
    items: [{ id: medC.id, quantity: 17, unit: 'tablet' }]
  });
  await call('sales:complete', {
    items: [{ id: medC.id, quantity: 13, unit: 'tablet' }]
  });
  check('C: tablet sale of a full box completes',
    Number.isInteger(saleC.saleId), JSON.stringify(saleC));
  lots = lotOf(medC.id);
  eq('C: tablet lot emptied', lots[0].strips_remaining, 0);
  eq('C: tablet lot total is 30 tablets', lots[0].strips_total, 30);

  const countC = await call('inventory:adjust', {
    openedId: lots[0].id, countedQuantity: 17,
    expectedSystemQuantity: 0,
    reason: 'برشامات على الرف غير مسجلة'
  });
  check('C: tablet-lot count completes',
    countC && countC.success === true, JSON.stringify(countC));

  // بيع البرشامات يتفكك بند شريط + باقي برشامات؛ المرتجع هنا
  // لبند الشريط (5 شرائط = 15 برشامة بوحدة الدفعة).
  const returnC = await call('sales:return', {
    saleId: saleC.saleId,
    items: [{ saleItemId: saleItemOf(saleC.saleId).id, quantity: 5 }],
    reason: 'مرتجع عميل'
  });
  check('C: late tablet return completes',
    Number.isInteger(returnC.returnId), JSON.stringify(returnC));
  lots = lotOf(medC.id);
  eq('C: tablet quantity capped at 30, never 32',
    lots[0].strips_remaining, 30);
  eq('C: tablet cost_out floored at zero', lots[0].cost_out_cents, 0);
  const auditC = lastReturnAudit();
  check('C: settlement quantity in tablets (2)',
    auditC.includes('كمية زائدة 2 برشامة'), auditC);
  check('C: settlement value in EGP (6.00)',
    auditC.includes('قيمة زائدة 6.00 جنيه'), auditC);

  // ===== المشهد الرابع: مرتجع جزئي متكرر يعبر السقف تدريجيًا =====
  const medD = await addMed({
    name: 'CapPartialMed', selling_price: 120, min_stock: 0,
    strips_per_box: 10
  });
  addBatch(medD.id, 'D1', 50, 90, '2030-01-01');

  const saleD = await call('sales:complete', {
    items: [{ id: medD.id, quantity: 6, unit: 'strip' }]
  });
  await call('sales:complete', {
    items: [{ id: medD.id, quantity: 4, unit: 'strip' }]
  });
  lots = lotOf(medD.id);
  await call('inventory:adjust', {
    openedId: lots[0].id, countedQuantity: 6,
    expectedSystemQuantity: 0,
    reason: 'شرائط على الرف غير مسجلة'
  });

  const itemD = saleItemOf(saleD.saleId).id;
  const returnD1 = await call('sales:return', {
    saleId: saleD.saleId,
    items: [{ saleItemId: itemD, quantity: 3 }],
    reason: 'مرتجع جزئي'
  });
  check('D: first partial return completes',
    Number.isInteger(returnD1.returnId), JSON.stringify(returnD1));
  check('D: no settlement while under the cap (6+3=9)',
    !lastReturnAudit().includes('تسوية فائض استعادة'),
    lastReturnAudit());
  lots = lotOf(medD.id);
  eq('D: remaining 9 after first partial', lots[0].strips_remaining, 9);
  eq('D: cost_out 900 after first partial', lots[0].cost_out_cents, 900);

  const returnD2 = await call('sales:return', {
    saleId: saleD.saleId,
    items: [{ saleItemId: itemD, quantity: 3 }],
    reason: 'مرتجع جزئي'
  });
  check('D: second partial return completes',
    Number.isInteger(returnD2.returnId), JSON.stringify(returnD2));
  lots = lotOf(medD.id);
  eq('D: quantity capped at 10 on crossing', lots[0].strips_remaining, 10);
  eq('D: cost_out floored at zero on crossing',
    lots[0].cost_out_cents, 0);
  const auditD = lastReturnAudit();
  check('D: settlement on the crossing return only',
    auditD.includes('كمية زائدة 2 شريط') &&
    auditD.includes('قيمة زائدة 18.00 جنيه'), auditD);

  // ===== الربح بعد التسويات: لا قيمة وهمية في الحسابات =====
  const profit = await call('reports:getProfit', 'all');
  check('profit report runs after settlements',
    profit && typeof profit.gross_profit === 'number',
    JSON.stringify(profit).slice(0, 200));
  // كل دفعة مفتوحة في القاعدة: المتبقي لا يتجاوز الإجمالي أبدًا
  // والتكلفة الخارجة لا تسالب أبدًا، عبر كل المشاهد.
  const violations = db.prepare(
    'SELECT COUNT(*) AS n FROM opened_stock ' +
    'WHERE strips_remaining > strips_total OR cost_out_cents < 0 ' +
    'OR strips_remaining < 0'
  ).get().n;
  eq('no opened lot anywhere exceeds its total or goes negative',
    violations, 0);
}

main()
  .then(() => {
    console.log(
      'phase32 node: ' + checks + ' checks, ' + failures + ' failures'
    );
    process.exit(failures ? 1 : 0);
  })
  .catch((error) => {
    console.log('phase32 node ERROR: ' + (error && error.stack || error));
    process.exit(1);
  });
