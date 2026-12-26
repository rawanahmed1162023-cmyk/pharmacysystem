'use strict';
// جولة 2026-12-26 01:39: حد نواقص أول استلام لأصناف
// الدليل، حذف عميل مزمن يحفظ هاتفه وروشتته في التدقيق،
// منتقي طلبات العملاء يميز توأمي الاسم، إعادة طباعة
// فاتورة/مرتجع لا تلحق العربي الحي بلقطة تحمل عربيها،
// إيصال المرتجع الفوري باسم لقطة البيع، وإزاحة مرتجع
// شراء تصل افتتاحيًا دخل في ثانية المرتجع نفسها.
// NODE_PATH=~/workspace/tools/bs3/node_modules \
//   node tests/phase199_round_0139_node.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : '')); }
}
const r2 = (v) => Math.round(v * 100) / 100;

// دوال واجهة مستخرجة حرفيًا
function extractFn(name, nextName) {
  const a = HTML.indexOf('function ' + name);
  const b = HTML.indexOf('function ' + nextName, a);
  return HTML.slice(a, b);
}
const disp = new Function(
  'const normalizeArabic = (t) => String(t || "");\n' +
  extractFn('saleItemDisplayName', 'showPrintablePurchase') +
  '\nreturn saleItemDisplayName;')();
check('reprint: snapshot arabic not doubled',
  disp({ medicine_name: 'Concor 5 (كونكور 5)',
    arabic_name: 'كونكور خمسة ملجم' }) ===
    'Concor 5 (كونكور 5)');
check('old line without arabic still appends live',
  disp({ medicine_name: 'Concor 5',
    arabic_name: 'كونكور 5' }) === 'Concor 5 (كونكور 5)');
check('requests picker twin suffix wired',
  HTML.includes('medicineTwinSuffix(medicine, requestTwinKeys)'));
check('return groups arabic-parenthetical guard wired',
  HTML.includes('snapshotHasArabic'));
check('customer delete confirm mentions prescription',
  HTML.includes('ملحوظة روشتة مسجلة هتتحذف'));

// --- المعالجات الحقيقية بوضع التدريب ---
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r0039-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: { requestSingleInstanceLock: () => true,
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || tempDir,
    getVersion: () => '2.19.62-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {} },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.loadURL = () => {};
    this.webContents = { on: () => {},
      setWindowOpenHandler: () => {},
      print: (o, cb) => cb(true),
      once: () => {}, send: () => {} };
    this.setMenuBarVisibility = () => {};
    this.maximize = () => {}; this.show = () => {};
    this.hide = () => {}; this.isDestroyed = () => false;
    this.isMinimized = () => false;
    this.restore = () => {}; this.focus = () => {};
    this.close = () => {};
  },
  dialog: { showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 }) },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request) {
  if (request === 'electron') return electronStub;
  return originalLoad.apply(this, arguments);
};
require(path.join(REPO, 'index.js'));
whenReadyCallback();
const Database = require('better-sqlite3');
const db = new Database(
  path.join(appData, 'pharmacysystem-training', 'pharmacy.db'));
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (e) {
    return { success: false, message: String(e && e.message || e) };
  }
}
let seq = 0;
const key = (n) => 'r0039-' + n + '-' + (++seq);

(async () => {
  for (let i = 0; i < 200 && !handlers['sales:complete']; i++) {
    await new Promise(r => setTimeout(r, 25));
  }
  await call('auth:login', { username: 'demo', password: 'demo1234' });
  const ownerRow = db.prepare(
    "SELECT id FROM users WHERE username = 'demo'").get();
  db.prepare(`INSERT INTO cashbox_transactions
    (direction, source, amount, notes, created_by)
    VALUES ('in', 'manual', 100000, 'بذرة اختبار', ?)`)
    .run(ownerRow.id);
  const supplier = await call('suppliers:add',
    { name: 'مورد 0139', phone: '0100139', attempt_key: key('sup') });

  // 1) صنف دليل: استيراد ثم أول استلام 100 => حد 25
  const search = await call('medicines:directorySearch', 'concor');
  const pick = (search.items || []).find(i => !i.exists) ||
    (search.items || [])[0];
  check('directory pick found', Boolean(pick),
    JSON.stringify(search).slice(0, 200));
  const imp = await call('medicines:directoryImport',
    { ids: [pick.id] });
  check('directory import inserted', imp.inserted >= 1,
    JSON.stringify(imp).slice(0, 200));
  const dirMed = db.prepare(
    'SELECT * FROM medicines WHERE name = ?').get(pick.name);
  check('directory med min_stock 0 before receipt',
    dirMed && dirMed.min_stock === 0);
  const falseAudit = db.prepare(
    "SELECT COUNT(*) c FROM audit_log WHERE entity_id = ? " +
    "AND details LIKE '%حد أدنى صفر صريح%'").get(dirMed.id).c;
  check('no false owner-zero audit for directory med',
    falseAudit === 0, 'count=' + falseAudit);
  const buy1 = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: dirMed.id, quantity: 100,
      bonusQuantity: 0, batchNumber: 'DIR139',
      expiryDate: '2028-01-31', purchasePrice: 38.10,
      sellingPrice: 55.50 }],
    notes: '', invoiceNumber: key('inv'), paidNow: 3810,
    paymentMethod: 'cash', attempt_key: key('buy') });
  check('first receipt ok', buy1.success !== false,
    JSON.stringify(buy1).slice(0, 200));
  const after = db.prepare(
    'SELECT min_stock FROM medicines WHERE id = ?')
    .get(dirMed.id);
  check('first receipt sets min_stock 25 (100/4)',
    after.min_stock === 25, 'min_stock=' + after.min_stock);
  check('minStockDefaults announced',
    Array.isArray(buy1.minStockDefaults) &&
    buy1.minStockDefaults.some(d => d.minStock === 25),
    JSON.stringify(buy1.minStockDefaults));

  // صفر صريح من ملف Excel يبقى قرار مالك محترمًا
  const imp2 = await call('medicines:import', [{
    name: 'ExcelZero139', barcode: 'EZ139',
    selling_price: 40, purchase_price: 25, min_stock: 0
  }], 'ملف مورد');
  const ez = db.prepare(
    "SELECT * FROM medicines WHERE name = 'ExcelZero139'").get();
  check('excel explicit zero imported', Boolean(ez),
    JSON.stringify(imp2).slice(0, 200));
  if (ez) {
    await call('purchases:complete', {
      supplierId: supplier.id,
      items: [{ medicineId: ez.id, quantity: 100,
        bonusQuantity: 0, batchNumber: 'EZ139B',
        expiryDate: '2028-01-31', purchasePrice: 25,
        sellingPrice: 40 }],
      notes: '', invoiceNumber: key('inv'), paidNow: 2500,
      paymentMethod: 'cash', attempt_key: key('buy') });
    const ezAfter = db.prepare(
      'SELECT min_stock FROM medicines WHERE id = ?').get(ez.id);
    check('excel explicit zero respected at first receipt',
      ezAfter.min_stock === 0, 'min_stock=' + ezAfter.min_stock);
  }

  // 2) حذف عميل مزمن بلا مبيعات: الهاتف والروشتة في التدقيق
  const cust = await call('customers:add', {
    name: 'عميلة مزمنة 0139', phone: '01009998877',
    notes: 'كونكور 5 صباحًا وبنادول عند اللزوم',
    attempt_key: key('cust') });
  const delCust = await call('customers:delete', cust.id);
  check('chronic customer delete ok', delCust.success === true,
    JSON.stringify(delCust));
  const delAudit = db.prepare(
    "SELECT details FROM audit_log WHERE action='customer_delete' " +
    'AND entity_id = ?').get(cust.id);
  check('delete audit keeps phone',
    delAudit && delAudit.details.includes('01009998877'),
    delAudit && delAudit.details);
  check('delete audit keeps prescription',
    delAudit && delAudit.details.includes('كونكور 5 صباحًا'),
    delAudit && delAudit.details);

  // 3) إيصال مرتجع فوري باسم اللقطة بعد إعادة التسمية
  const med = await call('medicines:add', {
    name: 'Concor139 5', arabic_name: 'كونكور139 5',
    barcode: 'C139', selling_price: 60, min_stock: 0,
    strips_per_box: 3, attempt_key: key('med') });
  await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{ medicineId: med.id, quantity: 60,
      bonusQuantity: 0, batchNumber: 'C139B',
      expiryDate: '2028-01-31', purchasePrice: 38.10,
      sellingPrice: 60 }],
    notes: '', invoiceNumber: key('inv'), paidNow: 2286,
    paymentMethod: 'cash', attempt_key: key('buy') });
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 2, unit: 'box' }],
    discount: 0, attempt_key: key('sale') });
  await call('medicines:update', { id: med.id,
    name: 'Concor139 5mg', arabic_name: 'كونكور139 خمسة ملجم',
    barcode: 'C139X', selling_price: 60, min_stock: 0,
    strips_per_box: 3, attempt_key: key('upd') });
  const det = await call('sales:getDetails', sale.saleId);
  check('snapshot preserved', det[0].medicine_name ===
    'Concor139 5 (كونكور139 5)', det[0].medicine_name);
  check('reprint name not doubled',
    disp(det[0]) === 'Concor139 5 (كونكور139 5)', disp(det[0]));
  const ret = await call('sales:return', { saleId: sale.saleId,
    attempt_key: key('ret'), reason: 'رجع شريط',
    items: [{ saleItemId: det[0].id, quantity: 1, unit: 'strip' }] });
  check('immediate return receipt snapshot name',
    ret.items && ret.items[0].medicine_name ===
      'Concor139 5 (كونكور139 5)',
    ret.items && ret.items[0].medicine_name);
  const reprint = await call('sales:getReturnPrint', ret.returnId);
  check('return reprint same name as immediate',
    reprint.items && disp(reprint.items[0]) ===
      ret.items[0].medicine_name,
    reprint.items && disp(reprint.items[0]));

  // 4) إزاحة مرتجع تصل افتتاحيًا في الثانية نفسها
  const sup2 = await call('suppliers:add',
    { name: 'مورد ثانية 0139', phone: '0100777',
      attempt_key: key('sup') });
  const med2 = await call('medicines:add', {
    name: 'SupSec139', barcode: 'SS139', selling_price: 90,
    min_stock: 0, attempt_key: key('med') });
  const ob = await call('opening:addBalance', {
    kind: 'supplier', partyId: sup2.id, amount: 10000,
    note: 'دفتر', attempt_key: key('ob') });
  const pur = await call('purchases:complete', {
    supplierId: sup2.id,
    items: [{ medicineId: med2.id, quantity: 100,
      bonusQuantity: 0, batchNumber: 'SS139B',
      expiryDate: '2028-06-01', purchasePrice: 50,
      sellingPrice: 90 }],
    notes: '', paidNow: 5000, paymentMethod: 'cash',
    attempt_key: key('pur') });
  const pItem = db.prepare(
    'SELECT id FROM purchase_items WHERE purchase_id = ?')
    .get(pur.purchaseId);
  const pret = await call('purchases:return', {
    purchaseId: pur.purchaseId,
    items: [{ purchaseItemId: pItem.id, quantity: 60 }],
    reason: 'زيادة', attempt_key: key('pret') });
  check('purchase return ok', pret.success !== false,
    JSON.stringify(pret).slice(0, 200));
  const st = await call('suppliers:getStatement',
    { supplierId: sup2.id });
  check('statement balance 7000', r2(st.balance_due) === 7000,
    'balance=' + st.balance_due);
  check('open invoices sum 7000',
    r2(st.open_invoices.reduce((a, i) => a + i.due, 0)) === 7000,
    JSON.stringify(st.open_invoices));
  const all = await call('suppliers:getAll');
  const row = (Array.isArray(all) ? all : all.suppliers || [])
    .find(s2 => s2.id === sup2.id);
  check('supplier list balance 7000',
    row && r2(row.balance_due) === 7000,
    row && String(row.balance_due));
  const overpay = await call('suppliers:pay', {
    supplierId: sup2.id, amount: 10000,
    paymentMethod: 'cash', attempt_key: key('pay') });
  check('overpay 10000 rejected', overpay.success === false,
    JSON.stringify(overpay).slice(0, 200));
  const payOk = await call('suppliers:pay', {
    supplierId: sup2.id, amount: 7000,
    paymentMethod: 'cash', attempt_key: key('pay') });
  check('pay exact 7000 ok', payOk.success !== false,
    JSON.stringify(payOk).slice(0, 200));
  const st2 = await call('suppliers:getStatement',
    { supplierId: sup2.id });
  check('balance zero after exact pay',
    r2(st2.balance_due) === 0, 'balance=' + st2.balance_due);

  // 5) أرضية ساعة سؤال أمان مسمومة +10 أيام تشفى
  const poisonFloor = Date.now() + 10 * 24 * 60 * 60 * 1000;
  db.prepare(`UPDATE users SET security_question = 'س؟',
    security_answer_hash = 'x',
    security_recovery_clock_floor = ?,
    security_recovery_locked_until = ?,
    security_recovery_failures = 5,
    security_recovery_permanent_lock = 0
    WHERE username = 'demo'`)
    .run(poisonFloor, poisonFloor + 15 * 60 * 1000);
  const q = await call('auth:getSecurityQuestion');
  check('poisoned floor: displayed wait is real 15min',
    q.remainingMinutes >= 14 && q.remainingMinutes <= 15,
    JSON.stringify(q));
  const healed = db.prepare(`SELECT
    security_recovery_clock_floor AS floor,
    security_recovery_locked_until AS locked,
    security_recovery_failures AS failures
    FROM users WHERE username = 'demo'`).get();
  check('floor healed to real time',
    Math.abs(healed.floor - Date.now()) < 120000,
    'floor=' + healed.floor);
  check('lock preserved ~15min from heal, failures kept',
    healed.locked - Date.now() > 13 * 60 * 1000 &&
    healed.locked - Date.now() <= 15 * 60 * 1000 &&
    healed.failures === 5,
    JSON.stringify(healed));
  // أرضية +ساعة (توقيت صيفي) لا تُشفى ولا تقصّر قفلًا
  const dstFloor = Date.now() + 60 * 60 * 1000;
  db.prepare(`UPDATE users SET
    security_recovery_clock_floor = ?,
    security_recovery_locked_until = ?
    WHERE username = 'demo'`)
    .run(dstFloor, dstFloor + 15 * 60 * 1000);
  const q2 = await call('auth:getSecurityQuestion');
  const dst = db.prepare(`SELECT
    security_recovery_clock_floor AS floor
    FROM users WHERE username = 'demo'`).get();
  check('DST +1h floor untouched, wait still 15',
    dst.floor === dstFloor && q2.remainingMinutes === 15,
    JSON.stringify(q2) + ' floor=' + dst.floor);

  console.log('phase199: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
