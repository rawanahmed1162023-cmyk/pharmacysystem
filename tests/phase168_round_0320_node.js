'use strict';
// phase168 جولة 2026-12-25 03:20: عكس مصروف بشرائح منفّذيه،
// دفعة عميل منقولة تسدد دين صاحبها، حجب قيمة شراء الأرشفة.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const REPO = process.env.BERSHAMA_REPO ||
  path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  } else console.log('ok - ' + name);
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 0.005,
    'expected ' + expected + ' got ' + actual);
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase168-'));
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
    getVersion: () => '2.19.46-test',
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
const dbPath = path.join(
  appData, 'pharmacysystem-training', 'pharmacy.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) {
    return { success: false,
      message: String(error && error.message ? error.message : error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);

let seq = 0;
const key = (n) => 'p168-' + n + '-' + (++seq);
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
async function main() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // قاعدة تدريبية: تصفير حركات البذرة حتى يطابق الدرج الرحلة.
  db.exec('DELETE FROM cashbox_transactions;' +
    'DELETE FROM expense_movements; DELETE FROM expenses;' +
    'DELETE FROM shift_closings; DELETE FROM owner_settlements;' +
    'DELETE FROM completed_attempt_requests;');
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const fromIso = dayStart.toISOString();
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false,
    JSON.stringify(login).slice(0, 200));
  await call('treasury:addManual', { direction: 'in',
    amount: 20000, notes: 'عهدة', attempt_key: key('float') });
  const sup = await call('suppliers:add',
    { name: 'مورد 168', phone: '0100168',
      attempt_key: key('sup') });
  const med = await call('medicines:add', { name: 'دواء 168',
    barcode: 'P168-1', selling_price: 60, min_stock: 0,
    attempt_key: key('med') });
  const buy = await call('purchases:complete', {
    supplierId: sup.id, paidNow: 3743, paymentMethod: 'cash',
    invoiceNumber: 'INV168', attempt_key: key('buy'),
    items: [{ medicineId: med.id, quantity: 100,
      bonusQuantity: 0, batchNumber: 'B168',
      expiryDate: '2028-06-01', purchasePrice: 37.43,
      sellingPrice: 60 }] });
  check('purchase 100x37.43', buy.success === true,
    JSON.stringify(buy));

  // 1) مصروف فيزا كتبه كاشير، عدّله المالك 1200←900 ثم حذفه:
  // وردية كلٍّ منهما وختم تقفيل الكاشير صفر، لا ±300.
  const cashier = await call('users:create', {
    username: 'cashier168', displayName: 'كاشير 168',
    password: 'pass1234', role: 'morning' });
  await call('users:setPermissions',
    { id: cashier.id, add: ['expenses:add'], remove: [] });
  await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }],
    paidCash: 600, attempt_key: key('sale') });
  await call('auth:logout');
  await call('auth:login',
    { username: 'cashier168', password: 'pass1234' });
  const exp = await call('expenses:add', { title: 'كهرباء',
    amount: 1200, category: 'مرافق', payment_method: 'card',
    attempt_key: key('exp-card') });
  check('cashier card expense', !!exp.id, JSON.stringify(exp));
  await call('auth:logout');
  await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  await call('expenses:update', { id: exp.id, title: 'كهرباء',
    amount: 900, category: 'مرافق', notes: '',
    payment_method: 'card', reason: 'الفاتورة الصحيحة 900' });
  await call('expenses:delete',
    { id: exp.id, reason: 'اتسجلت غلط' });
  const cashierSummary = await call('reports:shiftSummary',
    { userId: cashier.id, from: fromIso });
  eq('cashier expense card zero',
    cashierSummary.expense_card_total, 0);
  eq('cashier card total zero', cashierSummary.card_total, 0);
  const ownerSummary = await call('reports:shiftSummary',
    { from: fromIso });
  eq('owner expense card zero',
    ownerSummary.expense_card_total, 0);
  eq('owner card total zero', ownerSummary.card_total, 0);
  const closing = await call('reports:closeShift',
    { counted: 16857, userId: cashier.id, from: fromIso });
  eq('stamped card total zero', closing.card_total, 0);
  eq('closing variance zero', closing.variance, 0);

  // مصروف كاش: كاشير 500، مالك يزوده 800 ثم يحذفه:
  // صافي خزينة كل مستخدم صفر والدرج كما هو.
  await call('auth:logout');
  await call('auth:login',
    { username: 'cashier168', password: 'pass1234' });
  const exp2 = await call('expenses:add', { title: 'نظافة',
    amount: 500, category: 'تشغيل', payment_method: 'cash',
    attempt_key: key('exp-cash') });
  await call('auth:logout');
  await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  await call('expenses:update', { id: exp2.id, title: 'نظافة',
    amount: 800, category: 'تشغيل', notes: '',
    payment_method: 'cash', reason: 'الصح 800' });
  await call('expenses:delete',
    { id: exp2.id, reason: 'اتسجلت غلط' });
  const netByUser = db.prepare(
    "SELECT created_by, SUM(CASE WHEN direction='in' " +
    "THEN amount ELSE -amount END) AS net " +
    "FROM cashbox_transactions WHERE reference_id=? " +
    "AND source LIKE 'expense%' GROUP BY created_by")
    .all(exp2.id);
  check('cash expense net zero per user',
    netByUser.length >= 2 &&
    netByUser.every((r) => Math.abs(r.net) < 0.005),
    JSON.stringify(netByUser));
  const treasury = await call('treasury:getSummary');
  eq('drawer still 16857', treasury.balance, 16857);

  // تغيير وسيلة مصروف كاش كتبه الكاشير وزاده المالك:
  // عكس الكاش بشرائح المنفّذين فلا ± في صافي أي مستخدم.
  await call('auth:logout');
  await call('auth:login',
    { username: 'cashier168', password: 'pass1234' });
  const exp3 = await call('expenses:add', { title: 'صيانة',
    amount: 500, category: 'تشغيل', payment_method: 'cash',
    attempt_key: key('exp-method') });
  await call('auth:logout');
  await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  await call('expenses:update', { id: exp3.id, title: 'صيانة',
    amount: 800, category: 'تشغيل', notes: '',
    payment_method: 'cash', reason: 'الصح 800' });
  await call('expenses:update', { id: exp3.id, title: 'صيانة',
    amount: 800, category: 'تشغيل', notes: '',
    payment_method: 'card', reason: 'اتدفعت فيزا' });
  const net3 = db.prepare(
    "SELECT created_by, SUM(CASE WHEN direction='in' " +
    "THEN amount ELSE -amount END) AS net " +
    "FROM cashbox_transactions WHERE reference_id=? " +
    "AND source LIKE 'expense%' GROUP BY created_by")
    .all(exp3.id);
  check('method change cash net zero per user',
    net3.length >= 2 &&
    net3.every((r) => Math.abs(r.net) < 0.005),
    JSON.stringify(net3));
  const treasury3 = await call('treasury:getSummary');
  eq('drawer back to 16857 after method change',
    treasury3.balance, 16857);

  // 2) دفعة منقولة لعميل فاتورته أحدث منها تسدد دينه
  // في الديون المفتوحة والأعمار كما في الرصيد.
  const ahmed = await call('customers:add',
    { name: 'أحمد عميل 168', phone: '01000000168',
      attempt_key: key('c1') });
  const mohamed = await call('customers:add',
    { name: 'محمد عميل 168', phone: '01000000169',
      attempt_key: key('c2') });
  await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }],
    customerId: ahmed.id, paidCash: 0, paidDeferred: 600,
    attempt_key: key('saleA') });
  const pay = await call('customers:recordPayment', {
    customerId: ahmed.id, amount: 600,
    paymentMethod: 'wallet', notes: 'تحصيل محفظة',
    attempt_key: key('pay') });
  await sleep(1300);
  const saleB = await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }],
    customerId: mohamed.id, paidCash: 0, paidDeferred: 600,
    attempt_key: key('saleB') });
  const transfer = await call('customers:transferPayment', {
    paymentId: pay.id, toCustomerId: mohamed.id,
    reason: 'الدفعة بتاعة محمد واتقيّدت على أحمد غلط' });
  check('transfer ok', transfer.success === true,
    JSON.stringify(transfer));
  const stB = await call('customers:getStatement',
    { customerId: mohamed.id });
  eq('mohamed balance zero', stB.balance, 0);
  check('mohamed open debts empty',
    Array.isArray(stB.open_debts) &&
    stB.open_debts.length === 0, JSON.stringify(stB));
  eq('mohamed aging current zero', stB.aging.current, 0);
  const stA = await call('customers:getStatement',
    { customerId: ahmed.id });
  eq('ahmed balance back to 600', stA.balance, 600);
  check('ahmed open debt 600',
    stA.open_debts.length === 1 &&
    Math.abs(stA.open_debts[0].amount - 600) < 0.005,
    JSON.stringify(stA.open_debts));
  const all = await call('customers:getAll');
  const mohamedRow = all.find((c) => c.id === mohamed.id);
  check('getAll mohamed aging zero, no open debts',
    mohamedRow && mohamedRow.aging_current === 0 &&
    mohamedRow.open_debts_count === 0,
    JSON.stringify(mohamedRow));

  // 3) كاشير أرشفة فقط: قيمة الشراء محجوبة في معلومات
  // الأرشفة وردّ الأرشفة، والمالك يراها، والكميات ظاهرة.
  const archiver = await call('users:create', {
    username: 'archiver168', displayName: 'مؤرشف 168',
    password: 'archiver168pass', role: 'evening' });
  await call('users:setPermissions', { id: archiver.id,
    add: ['medicines:archive'],
    remove: ['medicines:view', 'purchases:create',
      'purchases:view'] });
  const ownerInfo = await call('medicines:archiveInfo', med.id);
  check('owner sees purchase value',
    ownerInfo.purchase_value > 0, JSON.stringify(ownerInfo));
  await call('auth:logout');
  await call('auth:login',
    { username: 'archiver168', password: 'archiver168pass' });
  const list = await call('medicines:getAll');
  const medRow = (Array.isArray(list) ? list : [])
    .find((r) => r.id === med.id);
  check('archiver list purchase price null',
    !!medRow && medRow.purchase_price === null,
    JSON.stringify(medRow));
  const info = await call('medicines:archiveInfo', med.id);
  check('archiver archiveInfo values null',
    info.purchase_value === null &&
    info.expired_purchase_value === null &&
    info.recalled_value === null, JSON.stringify(info));
  check('archiver archiveInfo quantities visible',
    info.locked_boxes > 0, JSON.stringify(info));
  const archived = await call('medicines:setArchived',
    { id: med.id, archived: true });
  check('archiver setArchived values null',
    archived.success === true &&
    archived.purchase_value === null &&
    archived.expired_purchase_value === null &&
    archived.recalled_value === null,
    JSON.stringify(archived));
  await call('auth:logout');
  await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  const auditRow = one(
    "SELECT details FROM audit_log " +
    "WHERE action='medicine_archive' ORDER BY id DESC");
  check('audit keeps purchase value for owner',
    !!auditRow && auditRow.details.includes('قيمة الشراء'),
    JSON.stringify(auditRow));
  await call('medicines:setArchived',
    { id: med.id, archived: false });
  check('ui omits null purchase value',
    INDEX_HTML.includes('info.purchase_value === null'),
    'index.html guard missing');

  // مرآة المورد: دفعة سابقة لفاتورتها (بيانات مستعادة/
  // قديمة، فالدفع المقدم الحي مرفوض فوق المستحق) لا
  // تترك مستحقًا وهميًا فوق الرصيد.
  const supLegacy = await call('suppliers:add',
    { name: 'مورد قديم 168', phone: '0102168',
      attempt_key: key('sup-legacy') });
  const medLegacy = await call('medicines:add', {
    name: 'دواء مورد قديم 168', barcode: 'P168-2',
    selling_price: 60, min_stock: 0,
    attempt_key: key('med-legacy') });
  db.prepare(
    'INSERT INTO supplier_payments ' +
    '(supplier_id, amount, payment_method, notes, ' +
    'created_by, created_at) VALUES (?, 600, ?, ?, 1, ' +
    "datetime('now', '-1 day'))")
    .run(supLegacy.id, 'card', 'دفعة مستعادة');
  const buyLegacy = await call('purchases:complete', {
    supplierId: supLegacy.id, paidNow: 3143,
    paymentMethod: 'cash', invoiceNumber: 'INV168L',
    attempt_key: key('buy-legacy'),
    items: [{ medicineId: medLegacy.id, quantity: 100,
      bonusQuantity: 0, batchNumber: 'B168L',
      expiryDate: '2028-06-01', purchasePrice: 37.43,
      sellingPrice: 60 }] });
  check('legacy supplier purchase due 600',
    buyLegacy.success === true, JSON.stringify(buyLegacy));
  const supAll = await call('suppliers:getAll');
  const supRow = (Array.isArray(supAll)
    ? supAll : supAll.suppliers)
    .find((r) => r.id === supLegacy.id);
  eq('legacy payment settles supplier balance',
    supRow && supRow.balance_due, 0);
  const detLegacyRaw = await call(
    'purchases:getDetails', buyLegacy.purchaseId);
  const detLegacy = detLegacyRaw.purchase || detLegacyRaw;
  eq('legacy invoice due zero',
    detLegacy && detLegacy.due_amount, 0);

  console.log('phase168: ' + (checks - failures) + '/' + checks);
  if (failures) process.exitCode = 1;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
