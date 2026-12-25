'use strict';
// phase164 جولة 2026-12-25 00:44: دمج أساس افتتاحي،
// رصيد عميل افتتاحي، علاج إقلاع، حارس درج حذف تحصيل،
// كلمة استعادة مالك لا تساوي وردية ولا إجابة أمان.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase164-'));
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
    getVersion: () => '2.19.44-test',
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
const key = (n) => 'p164-' + n + '-' + (++seq);

async function main() {
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, JSON.stringify(login));

  // 1) دمج سطرَي افتتاحي بقيمة رف كلية: 50+50 × 1,871.50
  const med = await call('medicines:add', {
    name: 'دواء 164', barcode: 'P164-1', selling_price: 50,
    min_stock: 0, attempt_key: key('med') });
  const line = () => ({
    medicineId: med.id, quantity: 50, bonusQuantity: 0,
    batchNumber: 'OPEN-164', expiryDate: '2028-06-01',
    purchasePrice: 37.43, sellingPrice: 50,
    openingBasisTotal: 1871.50, openingLooseQuantity: 0 });
  const buy = await call('purchases:complete', {
    supplierId: null, items: [line(), line()], paidNow: 0,
    paymentMethod: 'cash', isOpeningStock: true,
    openingCounterpart: 'capital', attempt_key: key('open') });
  check('opening merge accepted', buy.success === true,
    JSON.stringify(buy));
  eq('opening merge total 3743', buy.total, 3743);
  const batch = one(
    'SELECT * FROM batches WHERE medicine_id = ?', med.id);
  eq('opening merge qty 100', batch.quantity, 100);
  eq('opening merge cost pool 374300', batch.cost_pool_cents, 374300);

  // 1ب) سطر بقيمة كلية + سطر بلا قيمة يُدمجان بالمجموع نفسه
  const med2 = await call('medicines:add', {
    name: 'دواء 164ب', barcode: 'P164-2', selling_price: 50,
    min_stock: 0, attempt_key: key('med2') });
  const buy2 = await call('purchases:complete', {
    supplierId: null, paidNow: 0, paymentMethod: 'cash',
    isOpeningStock: true, openingCounterpart: 'capital',
    attempt_key: key('open2'),
    items: [
      { medicineId: med2.id, quantity: 50, bonusQuantity: 0,
        batchNumber: 'OPEN-164B', expiryDate: '2028-06-01',
        purchasePrice: 37.43, sellingPrice: 50,
        openingBasisTotal: 1871.50, openingLooseQuantity: 0 },
      { medicineId: med2.id, quantity: 50, bonusQuantity: 0,
        batchNumber: 'OPEN-164B', expiryDate: '2028-06-01',
        purchasePrice: 37.43, sellingPrice: 50,
        openingLooseQuantity: 0 }
    ] });
  check('mixed basis merge accepted', buy2.success === true,
    JSON.stringify(buy2));
  eq('mixed basis merge total 3743', buy2.total, 3743);

  // 2) رصيد عميل: افتتاحي 1,000 + آجل 500 − تحصيل 1,200 = 300
  const customer = await call('customers:add', {
    name: 'عميل 164', phone: '0101164', attempt_key: key('cust') });
  const opening = await call('opening:addBalance', {
    kind: 'customer', partyId: customer.id, amount: 1000,
    ledgerDate: '2026-12-01', note: 'دفتر قديم',
    attempt_key: key('opening') });
  check('opening balance added', opening.success !== false,
    JSON.stringify(opening));
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 10, unit: 'box' }],
    paidDeferred: 500, customerId: customer.id,
    attempt_key: key('credit') });
  check('credit sale 500', !!sale.saleId, JSON.stringify(sale));
  const collect = await call('customers:recordPayment', {
    customerId: customer.id, amount: 1200,
    paymentMethod: 'cash', attempt_key: key('collect') });
  check('collect 1200', collect.success === true,
    JSON.stringify(collect));
  const list = await call('customers:getAll');
  const listed = (Array.isArray(list) ? list : list.customers || [])
    .find((c) => c.id === customer.id);
  check('customer listed', !!listed, JSON.stringify(list).slice(0, 200));
  if (listed) eq('list balance 300 not 1000', listed.balance, 300);

  // 3) حذف تحصيل كاش بلا درج يكفي يُرفض، وبعد تغطية ينجح
  const customer2 = await call('customers:add', {
    name: 'عميل 164ب', phone: '0102164', attempt_key: key('cust2') });
  await call('opening:addBalance', {
    kind: 'customer', partyId: customer2.id, amount: 500,
    ledgerDate: '2026-12-01', note: 'دفتر', attempt_key: key('op2') });
  const collect2 = await call('customers:recordPayment', {
    customerId: customer2.id, amount: 500,
    paymentMethod: 'cash', attempt_key: key('collect2') });
  check('collect2 500', collect2.success === true,
    JSON.stringify(collect2));
  const payment2 = one(
    'SELECT * FROM customer_payments WHERE customer_id = ? ' +
    'ORDER BY id DESC LIMIT 1', customer2.id);
  const drawerNow = one(
    "SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount " +
    'ELSE -amount END),0) AS v FROM cashbox_transactions').v;
  const drain = await call('treasury:addManual', {
    direction: 'out', amount: drawerNow, notes: 'تفريغ اختبار',
    attempt_key: key('drain') });
  check('drain drawer', drain.success !== false, JSON.stringify(drain));
  const delRefused = await call('customers:deletePayment', {
    paymentId: payment2.id, reason: 'تحصيل لم يصل' });
  check('delete cash payment refused on empty drawer',
    delRefused.success === false &&
      String(delRefused.message).includes('الدرج'),
    JSON.stringify(delRefused));
  await call('treasury:addManual', {
    direction: 'in', amount: 500, notes: 'تغطية اختبار',
    attempt_key: key('cover') });
  const delOk = await call('customers:deletePayment', {
    paymentId: payment2.id, reason: 'تحصيل لم يصل' });
  check('delete cash payment succeeds when covered',
    delOk.success !== false, JSON.stringify(delOk));

  // 4) علاج الإقلاع لا يسرق تخفيض دين عميل له افتتاحي:
  // افتتاحي 1,000 دفع 600 آجل 500 مرتجع بتخفيض 500 = باقي 400
  const healCustomerId = Number(db.prepare(
    "INSERT INTO customers (name) VALUES ('عميل علاج 164')"
  ).run().lastInsertRowid);
  db.prepare(
    'INSERT INTO opening_balances ' +
    '(kind, party_id, amount_cents, note) VALUES (?, ?, ?, ?)'
  ).run('customer', healCustomerId, 100000, 'دفتر');
  db.prepare(
    'INSERT INTO customer_payments (customer_id, amount) VALUES (?, ?)'
  ).run(healCustomerId, 600);
  const healSaleId = Number(db.prepare(
    'INSERT INTO sales (total, deferred_amount, customer_id) ' +
    'VALUES (500, 500, ?)'
  ).run(healCustomerId).lastInsertRowid);
  const healReturnId = Number(db.prepare(
    'INSERT INTO sale_returns (sale_id, total_refund, deferred_credit) ' +
    'VALUES (?, 500, 500)'
  ).run(healSaleId).lastInsertRowid);
  db.pragma('wal_checkpoint(TRUNCATE)');
  const healDir = path.join(tempDir, 'heal');
  fs.mkdirSync(healDir, { recursive: true });
  fs.copyFileSync(dbPath, path.join(healDir, 'pharmacy.db'));
  const childScript = path.join(tempDir, 'heal-child.js');
  fs.writeFileSync(childScript, `
    'use strict';
    const Module = require('module');
    const original = Module._load;
    Module._load = function (request, parent, isMain) {
      if (request === 'electron') {
        return { app: { getPath: () => process.env.HEAL_DIR } };
      }
      return original.call(this, request, parent, isMain);
    };
    const db = require(process.env.HEAL_DB_JS);
    const row = db.prepare(
      'SELECT deferred_credit, cash_refund FROM sale_returns WHERE id = ?'
    ).get(Number(process.env.HEAL_RETURN_ID));
    console.log(JSON.stringify(row));
  `);
  const healOut = execFileSync(process.execPath, [childScript], {
    env: { ...process.env, HEAL_DIR: healDir,
      HEAL_DB_JS: path.join(REPO, 'database.js'),
      HEAL_RETURN_ID: String(healReturnId) },
    encoding: 'utf8' });
  const healed = JSON.parse(healOut.trim().split('\n').pop());
  eq('boot heal keeps deferred credit 500', healed.deferred_credit, 500);
  eq('boot heal invents no cash refund', healed.cash_refund || 0, 0);

  // 5) استعادة المالك: لا كلمة وردية ولا إجابة أمان
  const shift = await call('users:create', {
    username: 'shift164', displayName: 'وردية 164',
    password: 'ShiftPass164', role: 'morning' });
  check('shift user created', shift.success !== false,
    JSON.stringify(shift));
  const setQ = await call('auth:setSecurityQuestion', {
    currentPassword: 'demo1234', securityQuestion: 'أول صيدلية؟',
    securityAnswer: 'Answer164Secret' });
  check('security question set', setQ.success !== false,
    JSON.stringify(setQ));
  const recShift = await call('auth:recoverWithSecurityAnswer', {
    answer: 'Answer164Secret', newPassword: 'ShiftPass164' });
  check('recovery refuses shift password',
    recShift.success === false &&
      String(recShift.message).includes('وردية'),
    JSON.stringify(recShift));
  const recAnswer = await call('auth:recoverWithSecurityAnswer', {
    answer: 'Answer164Secret', newPassword: 'Answer164Secret' });
  check('recovery refuses answer as password',
    recAnswer.success === false &&
      String(recAnswer.message).includes('إجابة سؤال الأمان'),
    JSON.stringify(recAnswer));
  const recOk = await call('auth:recoverWithSecurityAnswer', {
    answer: 'Answer164Secret', newPassword: 'OwnerNew164Pass' });
  check('recovery succeeds after refusals (no burned attempt)',
    recOk.success === true, JSON.stringify(recOk));
  const relogin = await call('auth:login',
    { username: 'demo', password: 'OwnerNew164Pass' });
  check('login with recovered password',
    relogin.success !== false, JSON.stringify(relogin));

  // 5ب) هاش إجابة قديم بالتطبيع الخفيف: كلمة بنفس نص
  // الإجابة العربية تُرفض في تغيير الكلمة والاستعادة.
  const crypto = require('crypto');
  const legacySalt = crypto.randomBytes(16);
  const legacyHash = 'scrypt:16384:8:1:' +
    legacySalt.toString('hex') + ':' +
    crypto.scryptSync('إجابة سرية 123', legacySalt, 64, {
      N: 16384, r: 8, p: 1,
      maxmem: 128 * 16384 * 8 + 32 * 1024 * 1024
    }).toString('hex');
  db.prepare(
    'UPDATE users SET security_answer_hash = ? WHERE username = ?'
  ).run(legacyHash, 'demo');
  const changeLegacy = await call('auth:changePassword', {
    currentPassword: 'OwnerNew164Pass',
    newPassword: 'إجابة سرية 123' });
  check('change password refuses legacy-normalized answer',
    changeLegacy.success === false &&
      String(changeLegacy.message).includes('إجابة سؤال الأمان'),
    JSON.stringify(changeLegacy));
  const recLegacy = await call('auth:recoverWithSecurityAnswer', {
    answer: 'إجابة سرية 123', newPassword: 'إجابة سرية 123' });
  check('recovery refuses legacy-normalized answer as password',
    recLegacy.success === false &&
      String(recLegacy.message).includes('إجابة سؤال الأمان'),
    JSON.stringify(recLegacy));

  console.log('phase164: ' + (checks - failures) + '/' + checks);
  if (failures) process.exitCode = 1;
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
