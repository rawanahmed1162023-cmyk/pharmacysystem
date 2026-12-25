'use strict';
// جولة 23:13 (2026-12-24): موظف يسيب الشغل + أسماء خبيثة
// تخرج وترجع + رحلة الحجر. تشغيل:
// NODE_PATH=~/workspace/tools/bs3/node_modules \
//   node tests/phase160_employee_hostile_quarantine_node.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.join(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + ' :: ' + JSON.stringify(detail)); }
  else console.log('ok - ' + name);
}
const indexJs = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
function extractFn(source, name) {
  const start = source.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('missing ' + name);
  const end = source.indexOf('\n}\n', start);
  return eval('(' + source.slice(start, end + 2) + ')');
}
const normalizeDirectoryName = extractFn(indexJs, 'normalizeDirectoryName');
const normalizeArabic = extractFn(indexHtml, 'normalizeArabic');
check('ZWSP identity key equals clean',
  normalizeDirectoryName('Panadol\u200B 500') ===
    normalizeDirectoryName('Panadol 500'));
check('RLO identity key equals clean',
  normalizeDirectoryName('Panadol\u202E 500') ===
    normalizeDirectoryName('Panadol 500'));
check('C0 identity key equals clean',
  normalizeDirectoryName('Panadol\u0001 500') ===
    normalizeDirectoryName('Panadol 500'));
check('UI normalizeArabic strips ZWSP',
  normalizeArabic('Panadol\u200B 500') ===
    normalizeArabic('Panadol 500'));
check('CSV guard strip present server+UI',
  indexJs.includes('trimmedCell.startsWith') &&
  indexHtml.includes('trimmedCell.startsWith'));
check('activation confirm present',
  indexHtml.includes('هيرجع يقدر يسجل دخول بكلمة مروره القديمة'));
check('unrecall expired message present',
  indexHtml.includes('لكن التشغيلة منتهية الصلاحية'));
check('unrecall message written after re-search (not erased)',
  indexHtml.indexOf('await searchRecallBatches();\n' +
    '          message.textContent = unrecallMessage;') > 0);
check('recall message written after re-search (not erased)',
  indexHtml.indexOf('await searchRecallBatches();\n' +
    '          message.textContent = recallMessage;') > 0);

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase160-'));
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
    getVersion: () => '2.19.40-test',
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
let seq = 0;
const key = (n) => 'p160-' + n + '-' + (++seq);
const dayStr = (offset) => {
  const d = new Date(); d.setDate(d.getDate() + offset);
  return d.getFullYear() + '-' +
    String(d.getMonth() + 1).padStart(2, '0') + '-' +
    String(d.getDate()).padStart(2, '0');
};

async function main() {
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, login);

  // موظف يسيب الشغل: اسم معروض مكرر
  const u1 = await call('users:create', {
    username: 'mohamed1', displayName: 'محمد أحمد',
    password: 'ShiftPass160a', role: 'morning' });
  check('create mohamed1', u1.success === true, u1);
  const dup = await call('users:create', {
    username: 'mohamed2', displayName: 'محمد احمد',
    password: 'ShiftPass160b', role: 'evening' });
  check('duplicate display name rejected (normalized)',
    dup.success === false && dup.message.includes('مستخدم من قبل'), dup);
  const u2 = await call('users:create', {
    username: 'mohamed2', displayName: 'محمد أحمد الصغير',
    password: 'ShiftPass160b', role: 'evening' });
  check('distinguished display name accepted', u2.success === true, u2);
  const updDup = await call('users:update', {
    id: u2.id, displayName: 'محمد أحمد', role: 'evening' });
  check('update to duplicate display name rejected',
    updDup.success === false, updDup);
  const updRole = await call('users:update', {
    id: u2.id, displayName: 'محمد أحمد الصغير', role: 'morning' });
  check('role-only update ok', updRole.success === true, updRole);

  const ghost = await call('users:create', {
    username: 'ghost1', displayName: '\u200B\u200B',
    password: 'ShiftPass160d', role: 'morning' });
  check('invisible display name rejected on create',
    ghost.success === false, ghost);
  const ghostUpd = await call('users:update', {
    id: u2.id, displayName: '\u202E', role: 'morning' });
  check('invisible display name rejected on update',
    ghostUpd.success === false, ghostUpd);

  for (const ghostName of ['\u061C', '\u3164', '\uFE0F',
      '\u2800', '\u034F', '\u206A', '\u115F', '\uFFA0']) {
    const g = await call('users:create', {
      username: 'ghostx', displayName: ghostName,
      password: 'ShiftPass160d', role: 'morning' });
    check('invisible class U+' +
      ghostName.codePointAt(0).toString(16).toUpperCase() +
      ' rejected on create', g.success === false, g);
  }
  const ghostUser = await call('users:create', {
    username: '\u3164', displayName: 'موظف شبح',
    password: 'ShiftPass160d', role: 'morning' });
  check('invisible username rejected', ghostUser.success === false,
    ghostUser);
  const ghostUpd2 = await call('users:update', {
    id: u2.id, displayName: '\u061C\u3164', role: 'morning' });
  check('invisible classes rejected on update',
    ghostUpd2.success === false, ghostUpd2);

  for (const ghostName of ['\u0007\u0008', '\uE000',
      '\u0378', '\uFFFF']) {
    const g = await call('users:create', {
      username: 'ghosty', displayName: ghostName,
      password: 'ShiftPass160d', role: 'morning' });
    check('control/private/unassigned name rejected on create',
      g.success === false, g);
  }
  const ghostUser2 = await call('users:create', {
    username: '\u0007\u0008', displayName: 'موظف شبح',
    password: 'ShiftPass160d', role: 'morning' });
  check('control username rejected', ghostUser2.success === false,
    ghostUser2);
  const ghostUpd3 = await call('users:update', {
    id: u2.id, displayName: '\u0007\u001B', role: 'morning' });
  check('control name rejected on update',
    ghostUpd3.success === false, ghostUpd3);
  const legit = await call('users:create', {
    username: 'legit160', displayName: 'مُحَمَّد علي',
    password: 'ShiftPass160e', role: 'evening' });
  check('legit diacritic name accepted', legit.success === true, legit);

  const reset = await call('users:resetPassword',
    { id: u1.id, newPassword: 'ShiftPass160c' });
  check('reset password ok', reset.success === true, reset);
  const audit = one(
    "SELECT details FROM audit_log WHERE action='user_reset_password' " +
    'ORDER BY id DESC LIMIT 1');
  check('reset audit names target',
    !!audit && audit.details.includes('محمد أحمد') &&
    audit.details.includes('mohamed1'), audit);

  // الحجر: بحث مطبّع + فك حجر منتهية
  const supplier = await call('suppliers:add',
    { name: 'مورد 160', phone: '01001600', attempt_key: key('sup') });
  const med = await call('medicines:add', {
    name: 'Phase160Med', arabic_name: 'أقراص المعدة',
    barcode: '622160', selling_price: 50, min_stock: 10,
    attempt_key: key('med') });
  check('medicine', !!med.id, med);
  const buy = await call('purchases:complete', {
    supplierId: supplier.id, invoiceNumber: 'P160-INV', paidNow: 0,
    paymentMethod: 'cash', confirmNearExpiry: true,
    attempt_key: key('buy'),
    items: [{ medicineId: med.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B160', expiryDate: dayStr(400),
      purchasePrice: 37.43, sellingPrice: 50 }] });
  check('purchase 100x37.43 due 374300c',
    buy.success === true && Math.round(buy.due * 100) === 374300, buy);
  const sale = await call('sales:complete', {
    items: [{ id: med.id, quantity: 30, unit: 'box' }],
    paidCash: 1500, attempt_key: key('sale') });
  check('sale 30x50', !!sale.saleId, sale);
  for (const q of ['B١٦٠', 'اقراص المعده', '٦٢٢١٦٠', 'B 160', 'B-160']) {
    const found = await call('batches:find', { query: q });
    check('batches:find ' + q,
      Array.isArray(found) && found.length === 1, found);
  }
  for (const q of ['_', '%']) {
    const found = await call('batches:find', { query: q });
    check('batches:find ' + q + ' does not match all',
      Array.isArray(found) && found.length === 0, found);
  }
  const hyphen = await call('batches:find', { query: '-' });
  const totalBatches = one('SELECT COUNT(*) c FROM batches').c;
  check('batches:find - only hyphen batches, not all',
    Array.isArray(hyphen) && hyphen.length < totalBatches &&
    hyphen.every((r) => r.medicine_id !== med.id), hyphen.length);
  const batch = one('SELECT * FROM batches WHERE medicine_id=?', med.id);
  const recall = await call('batches:recall',
    { batchId: batch.id, reason: 'سحب 160' });
  check('recall 70 value 262010c',
    recall.success === true && recall.quantity === 70 &&
    recall.valueCents === 262010, recall);
  db.prepare('UPDATE batches SET expiry_date=? WHERE id=?')
    .run(dayStr(-1), batch.id);
  const unrecall = await call('batches:unrecall',
    { batchId: batch.id, reason: 'اتضح خطأ الخبر' });
  check('unrecall expired flag true',
    unrecall.success === true && unrecall.expired === true, unrecall);
  const saleExpired = await call('sales:complete', {
    items: [{ id: med.id, quantity: 1, unit: 'box' }],
    paidCash: 50, attempt_key: key('sale-exp') });
  check('expired after unrecall still cannot sell',
    saleExpired.success === false && !saleExpired.saleId, saleExpired);

  console.log('phase160: ' + (checks - failures) + '/' + checks);
  if (failures) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
