'use strict';
// المرحلة 113 (داخل 2.19.28): دفعتا التقارير والربح.
// معالجات حقيقية من index.js على قاعدة database.js
// الحقيقية، بأرقام مستقلة بالقرش من أمثلة الجولة:
// بلا-تكلفة (صافي 1,000 منه 400 وتكلفة 360 ← ربح 240)،
// وسيلة شهر بلا بيع ومرتجعها ‎-950، صافي شراء 9,800،
// وملخص وردية بنهاية مستقبلية لا يصفّر اليوم.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase113-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 })
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.28-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, ipcMain,
  BrowserWindow: function () {},
  dialog,
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {}
};
let dbClosed = false;
let internalQuit = false;
let exitConfirmed = false;
let rendererCartCount = 0;
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH =
  path.join(tempDir, 'training-pharmacy-name.txt');
const { buildXlsx, parseXlsx, parseXlsxRows, buildZip } =
  require(path.join(REPO, 'xlsx.js'));

function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const combined = sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;');
const call = (channel, ...args) => handlers[channel](null, ...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-113')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  role: 'owner', startedAt: new Date().toISOString()
});

const stamp = (date) =>
  date.toISOString().slice(0, 19).replace('T', ' ');
const now = new Date();
const todayStamp = stamp(now);
const localDate = (date) =>
  date.getFullYear() + '-' +
  String(date.getMonth() + 1).padStart(2, '0') + '-' +
  String(date.getDate()).padStart(2, '0');
const todayLocal = localDate(now);
const yesterdayLocal = localDate(
  new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));

// --- مثال بلا-تكلفة: صافي 1,000 منه 400 بلا تكلفة
// وتكلفة 360 ← إجمالي الربح 240 لا 640.
const medId = Number(db.prepare(`
  INSERT INTO medicines (name, selling_price)
  VALUES ('دواء الربح', 100)`).run().lastInsertRowid);

function addSale(total, createdAt, extra) {
  const saleId = Number(db.prepare(`
    INSERT INTO sales (total, discount, paid_cash, paid_card,
      created_by, created_at)
    VALUES (?, 0, ?, ?, ?, ?)`)
    .run(total, extra.cash || 0, extra.card || 0,
      ownerId, createdAt).lastInsertRowid);
  return saleId;
}
function addItem(saleId, lineTotal, unitCost, costRecorded) {
  return Number(db.prepare(`
    INSERT INTO sale_items
      (sale_id, medicine_id, medicine_name, quantity,
       unit_price, line_total, unit_cost, cost_recorded)
    VALUES (?, ?, 'دواء الربح', 1, ?, ?, ?, ?)`)
    .run(saleId, medId, lineTotal, lineTotal,
      unitCost, costRecorded).lastInsertRowid);
}
const costedSale = addSale(600, todayStamp, { cash: 600 });
addItem(costedSale, 600, 360, 1);
const uncostedSale = addSale(400, todayStamp, { cash: 400 });
addItem(uncostedSale, 400, 0, 0);

const profit = call('reports:getProfit', 'all');
check('uncosted example net sales 1000',
  profit.total_sales === 1000, JSON.stringify(profit));
check('uncosted example uncosted 400',
  profit.uncosted_sales === 400, String(profit.uncosted_sales));
check('uncosted example cost 360',
  profit.total_cost === 360, String(profit.total_cost));
check('uncosted example gross 240 (1000-400-360)',
  profit.gross_profit === 240, String(profit.gross_profit));

// --- وسيلة فترة بلا بيع فيها ومرتجع فيزا 950 ← ‎-950
// (الرقم صافي بعد استردادات مرتجعات الفترة فعلًا).
db.prepare(`
  INSERT INTO sale_returns
    (sale_id, total_refund, card_refund, created_by, created_at)
  VALUES (?, 950, 950, ?, ?)`)
  .run(costedSale, ownerId, todayStamp);
const todayProfit = call('reports:getProfit',
  { from: todayLocal, to: todayLocal });
// بيع اليوم فيزا صفر، فصافي الفيزا = 0 - 950.
check('card net after period refunds -950',
  todayProfit.total_card === -950, String(todayProfit.total_card));

// --- كارت الحركة: شراء 100×80 و50×100 ومرتجع 40 من
// الأولى (3,200) ← صافي تكلفة شراء 9,800.
const cardMedId = Number(db.prepare(`
  INSERT INTO medicines (name, selling_price)
  VALUES ('دواء الكارت', 120)`).run().lastInsertRowid);
function addBatch(qty, price) {
  return Number(db.prepare(`
    INSERT INTO batches
      (medicine_id, batch_number, quantity, purchase_price,
       selling_price, expiry_date)
    VALUES (?, ?, ?, ?, 120, '2030-01-01')`)
    .run(cardMedId, 'B' + qty + '-' + price, qty, price)
    .lastInsertRowid);
}
function addPurchaseItem(qty, price) {
  const batchId = addBatch(qty, price);
  const purchaseId = Number(db.prepare(`
    INSERT INTO purchases (total, created_at) VALUES (?, ?)`)
    .run(qty * price, todayStamp).lastInsertRowid);
  const itemId = Number(db.prepare(`
    INSERT INTO purchase_items
      (purchase_id, medicine_id, batch_id, quantity,
       purchase_price, selling_price, expiry_date)
    VALUES (?, ?, ?, ?, ?, 120, '2030-01-01')`)
    .run(purchaseId, cardMedId, batchId, qty, price)
    .lastInsertRowid);
  return { purchaseId, itemId, batchId };
}
const first = addPurchaseItem(100, 80);
addPurchaseItem(50, 100);
const purchaseReturnId = Number(db.prepare(`
  INSERT INTO purchase_returns (purchase_id, total_refund, created_at)
  VALUES (?, 3200, ?)`)
  .run(first.purchaseId, todayStamp).lastInsertRowid);
db.prepare(`
  INSERT INTO purchase_return_items
    (purchase_return_id, purchase_item_id, batch_id,
     quantity, unit_cost, line_total)
  VALUES (?, ?, ?, 40, 80, 3200)`)
  .run(purchaseReturnId, first.itemId, first.batchId);

const card = call('reports:medicineMovement',
  { medicineId: cardMedId, period: 'all' });
check('movement purchased qty 150', card.purchased_qty === 150,
  String(card.purchased_qty));
check('movement purchase cost 13000',
  card.purchase_cost === 13000, String(card.purchase_cost));
check('movement purchase returned qty 40',
  card.purchase_returned_qty === 40,
  String(card.purchase_returned_qty));
check('movement purchase returned value 3200',
  card.purchase_returned_value === 3200,
  String(card.purchase_returned_value));
check('movement net purchase cost 9800',
  card.net_purchase_cost === 9800,
  String(card.net_purchase_cost));

// فترة مخصصة خادميًا: أمس وحده لا حركة شراء فيه،
// واليوم وحده نفس الصافي.
const cardYesterday = call('reports:medicineMovement', {
  medicineId: cardMedId, period: 'all',
  from: yesterdayLocal, to: yesterdayLocal
});
check('movement custom yesterday empty purchases',
  cardYesterday.purchased_qty === 0 &&
  cardYesterday.net_purchase_cost === 0,
  JSON.stringify(cardYesterday));
const cardToday = call('reports:medicineMovement', {
  medicineId: cardMedId, period: 'all',
  from: todayLocal, to: todayLocal
});
check('movement custom today net 9800',
  cardToday.net_purchase_cost === 9800,
  String(cardToday.net_purchase_cost));
let movementThrew = false;
try {
  call('reports:medicineMovement', {
    medicineId: cardMedId, period: 'all', from: todayLocal
  });
} catch (error) { movementThrew = true; }
check('movement single custom date rejected server-side',
  movementThrew);

// --- ملخص وردية بنهاية مستقبلية: لا تصفير لليوم.
db.prepare(`
  INSERT INTO cashbox_transactions
    (direction, source, amount, created_at, created_by)
  VALUES ('in', 'sale', 500, ?, ?)`)
  .run(todayStamp, ownerId);
const dayStart = new Date(
  now.getFullYear(), now.getMonth(), now.getDate());
const futureEnd = new Date(
  now.getFullYear(), now.getMonth(), now.getDate() + 2);
const summary = call('reports:shiftSummary', {
  from: dayStart.toISOString(),
  to: futureEnd.toISOString()
});
check('shift summary future end clamped to now',
  new Date(summary.to).getTime() <= Date.now() + 1000,
  summary.to);
check('shift summary day cash not zeroed (500)',
  summary.day_cash_total === 500, String(summary.day_cash_total));
check('shift summary sales total not zeroed (1000)',
  summary.sales_total === 1000, String(summary.sales_total));

// --- بحث سجل المبيعات الخادمي الجاهز: فاتورة برقمها
// وعميل باسمه، ولو خارج أحدث قائمة.
const byId = call('sales:getAll', { search: String(costedSale) });
check('server sales search by id finds invoice',
  byId.length === 1 && byId[0].id === costedSale,
  JSON.stringify(byId.map(r => r.id)));
db.prepare(`
  UPDATE sales SET customer_name = 'عميل البحث' WHERE id = ?`)
  .run(uncostedSale);
const byName = call('sales:getAll', { search: 'عميل البحث' });
check('server sales search by customer name',
  byName.length === 1 && byName[0].id === uncostedSale,
  JSON.stringify(byName.map(r => r.id)));

// --- تقفيلات: حدّ الخادم يقبل أكثر من 100 (عرض المزيد).
for (let i = 0; i < 105; i++) {
  db.prepare(`
    INSERT INTO shift_closings
      (user_id, username, display_name, period_from, period_to,
       opening_cents, expected_cents, counted_cents,
       variance_cents, created_at)
    VALUES (?, 'owner', 'المالك', ?, ?, 0, 100, 100, 0, ?)`)
    .run(ownerId, todayStamp, todayStamp, todayStamp);
}
check('closings default latest 100',
  call('reports:getShiftClosings', {}).length === 100);
check('closings more limit 200 returns 105',
  call('reports:getShiftClosings', { limit: 200 }).length === 105);

console.log(
  'phase113 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
