#!/usr/bin/env node
'use strict';
// Phase 132: critical defensive-security batch items
// 1,2,3,4,5,6,7,10,11,12,13,15,17,18.
// Real handlers/functions from index.js on a real trial DB,
// hostile restore copies isolated in a temp dir.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase132-'));
const handlers = {};
const dialogState = {
  open: async () => ({ canceled: true, filePaths: [] }),
  message: async () => ({ response: 1 }),
  lastDetail: ''
};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: (...a) => dialogState.open(...a),
  showMessageBox: async (win, opts) => {
    dialogState.lastDetail = (opts && opts.detail) || '';
    return dialogState.message(win, opts);
  },
  showMessageBoxSync: (opts) => {
    dialogState.lastDetail = (opts && opts.detail) || '';
    return 2;
  }
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.30-test',
  isPackaged: true,
  on: () => {},
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, ipcMain, dialog,
  BrowserWindow: function () {},
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
const Database = require('better-sqlite3');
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
const { buildXlsx, parseXlsx, buildZip } =
  require(path.join(REPO, 'xlsx.js'));

const testPair = crypto.generateKeyPairSync('ed25519');
const testPubPem = testPair.publicKey.export(
  { type: 'spki', format: 'pem' });
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
let combined = (sliceBetween(
  INDEX_JS, 'const BACKUP_CORE_TABLES', '\n\nconst SUPPORTED_USER_VERSION') + '\nconst SUPPORTED_USER_VERSION = 5;\n' +
  sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل'))
  .replace('path.join(__dirname,', 'path.join(REPO,')
  .replace(/const LICENSE_PUBLIC_KEY_PEM = `[^`]*`;/,
    'const LICENSE_PUBLIC_KEY_PEM = `' + testPubPem + '`;');
const __exports = {};
eval(combined + `
;__exports.setUser = (u) => { currentUser = u; };
;__exports.getUser = () => currentUser;
;__exports.setActivity = (v) => { sessionLastActivityAt = v; };
;__exports.hashPassword = hashPassword;
;__exports.verifyPassword = verifyPassword;
;__exports.getMachineCodes = getMachineCodes;
;__exports.verifyLicenseKey = verifyLicenseKey;
;__exports.inspectDatabaseFile = inspectDatabaseFile;
;__exports.validateRestoreCandidate = validateRestoreCandidate;
;__exports.inspectRestoreCandidate = inspectRestoreCandidate;
;__exports.currentRestoreIdentity = currentRestoreIdentity;
;__exports.restoreIdentityLines = restoreIdentityLines;
;__exports.mergedUsedRecoveryCodes = mergedUsedRecoveryCodes;
;__exports.mergeRestoreGuardsIntoSnapshot =
  mergeRestoreGuardsIntoSnapshot;
;__exports.currentRestoreGuards = currentRestoreGuards;
;__exports.autoBackupGate = autoBackupGate;
;__exports.runAutoBackupInner = runAutoBackupInner;
;__exports.createRestoreSnapshot = createRestoreSnapshot;
;__exports.backupsDir = backupsDir;
;__exports.permissionsForUser = permissionsForUser;
;__exports.expireSessionIfIdle = expireSessionIfIdle;
`);
const call = (channel, ...args) => handlers[channel](null, ...args);
function callSafe(channel, ...args) {
  try { return handlers[channel](null, ...args); }
  catch (error) {
    return { success: false, message: error.message };
  }
}
async function callSafeAsync(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) {
    return { success: false, message: error.message };
  }
}
const one = (sql, ...args) => db.prepare(sql).get(...args);
const auditCount = (action) => one(
  'SELECT COUNT(*) AS c FROM audit_log WHERE action = ?',
  action).c;
function sign(payload) {
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8')
    .toString('base64url');
  const sig = crypto.sign(
    null, Buffer.from(b64, 'utf8'), testPair.privateKey);
  return b64 + '.' + sig.toString('base64url');
}
const machine = __exports.getMachineCodes()[0];
const future = new Date(Date.now() + 365 * 864e5).toISOString();
const past = new Date(Date.now() - 864e5).toISOString();

// ---- 18: hostile Excel XML entities ----
function xlsxWithCell(cellXml, sharedXml) {
  const entries = [
    { name: 'xl/workbook.xml', data: Buffer.from(
      '<?xml version="1.0"?><workbook ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(
      '<?xml version="1.0"?><Relationships ' +
      'xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(
      '<?xml version="1.0"?><worksheet><sheetData><row r="1">' +
      cellXml + '</row></sheetData></worksheet>') }
  ];
  if (sharedXml) {
    entries.push({ name: 'xl/sharedStrings.xml',
      data: Buffer.from(sharedXml) });
  }
  return buildZip(entries);
}
for (const bad of ['&#x110000;', '&#1114112;',
    '&#xFFFFFFFFFFFFFFFF;', '&#xD800;', '&#0;', '&#xFFFE;']) {
  let msg = '';
  try {
    parseXlsx(xlsxWithCell(
      '<c r="A1" t="inlineStr"><is><t>' + bad + '</t></is></c>'));
  } catch (error) { msg = error.message; }
  check('18 hostile entity rejected Arabic ' + bad,
    /Excel تالف/.test(msg), msg);
}
let sharedMsg = '';
try {
  parseXlsx(xlsxWithCell('<c r="A1" t="s"><v>0</v></c>',
    '<?xml version="1.0"?><sst><si><t>&#x110000;</t></si></sst>'));
} catch (error) { sharedMsg = error.message; }
check('18 shared-string hostile entity rejected',
  /Excel تالف/.test(sharedMsg), sharedMsg);
const goodRows = parseXlsx(xlsxWithCell(
  '<c r="A1" t="inlineStr"><is><t>&#x1F600; &#1593; ' +
  '&amp;#x110000;</t></is></c>'));
check('18 valid emoji/Arabic/no double decode',
  goodRows[0][0].includes('\u{1F600}') &&
  goodRows[0][0].includes('ع') &&
  goodRows[0][0].includes('&#x110000;'),
  JSON.stringify(goodRows));

// ---- 17: scrypt format ----
const newHash = __exports.hashPassword('Correct-Horse-132');
check('17 new hash explicit params',
  /^scrypt:16384:8:1:[0-9a-f]{32}:[0-9a-f]{128}$/.test(newHash),
  newHash);
check('17 verify new', __exports.verifyPassword(
  'Correct-Horse-132', newHash) === true);
const oldSalt = crypto.randomBytes(16);
const oldDigest = crypto.scryptSync(
  'Old-Pass-132', oldSalt, 64, { N: 16384, r: 8, p: 1 });
const oldHash = 'scrypt:' + oldSalt.toString('hex') + ':' +
  oldDigest.toString('hex');
check('17 verify old format',
  __exports.verifyPassword('Old-Pass-132', oldHash) === true);
for (const badHash of [
  'scrypt:aa:bb',
  'scrypt:16384:8:1::' + 'a'.repeat(128),
  'scrypt:1073741824:8:1:' + 'a'.repeat(32) + ':' +
    'b'.repeat(128),
  'scrypt:16383:8:1:' + 'a'.repeat(32) + ':' + 'b'.repeat(128),
  'scrypt:16384:99:1:' + 'a'.repeat(32) + ':' + 'b'.repeat(128),
  'scrypt:16384:8:1:' + 'z'.repeat(32) + ':' + 'b'.repeat(128)
]) {
  check('17 malformed/hostile hash rejected',
    __exports.verifyPassword('x', badHash) === false, badHash);
}

// Seed owner with OLD hash + cashier.
const ownerId = Number(db.prepare(
  'INSERT INTO users (username, display_name, password_hash, role) ' +
  'VALUES (?, ?, ?, ?)').run(
  'owner', 'المالك', oldHash, 'owner').lastInsertRowid);
const cashierId = Number(db.prepare(
  'INSERT INTO users (username, display_name, password_hash, role) ' +
  'VALUES (?, ?, ?, ?)').run(
  'cashier', 'كاشير', __exports.hashPassword('Cashier-Pass-132'),
  'morning').lastInsertRowid);
function asUser(id, username, role, override) {
  __exports.setUser({
    id, username, display_name: username, role,
    permissions_override: override || null,
    startedAt: new Date().toISOString()
  });
  __exports.setActivity(Date.now());
}
asUser(ownerId, 'owner', 'owner');

// ---- 15+5: activation failures, kind, lockout ----
for (let i = 0; i < 5; i++) {
  const r = callSafe('license:activate', { key: 'bad' + i });
  check('15 format failure ' + i, r.success === false);
}
check('15 five format failures audited',
  auditCount('license_activate_failed') === 5);
const validKey = sign({
  v: 1, machine, name: 'Trial Pharmacy', expiresAt: future });
const lockedTry = callSafe('license:activate', { key: validKey });
check('15 locked after 5 even for valid key',
  /انتظر 5 دقائق/.test(lockedTry.message || ''),
  JSON.stringify(lockedTry));
check('15 locked attempt not audited again',
  auditCount('license_activate_failed') === 5);
// simulate lock expiry
db.prepare("DELETE FROM settings WHERE key LIKE 'login_lock:%'")
  .run();
const expiredKey = sign({
  v: 1, machine, name: 'Trial', expiresAt: past });
const machineKey = sign({
  v: 1, machine: 'OTHER-MACHINE-132', name: 'Trial',
  expiresAt: future });
for (let i = 0; i < 6; i++) {
  check('15 expired not counted ' + i,
    /منتهي/.test(callSafe('license:activate',
      { key: expiredKey }).message || ''));
  check('15 machine not counted ' + i,
    /جهاز آخر/.test(callSafe('license:activate',
      { key: machineKey }).message || ''));
}
const resetCode = sign({
  v: 1, machine, name: 'OWNER-RESET', kind: 'owner-reset',
  expiresAt: future });
const kindTry = callSafe('license:activate', { key: resetCode });
check('5 owner-reset refused as licence with direction',
  /كود استعادة/.test(kindTry.message || ''),
  JSON.stringify(kindTry));
check('5 verifyLicenseKey kind no payload',
  (() => {
    const r = __exports.verifyLicenseKey(
      resetCode, machine, testPubPem);
    return r.valid === false && r.reason === 'kind' && !r.payload;
  })());
const otherKind = sign({
  v: 1, machine, name: 'X', kind: 'something-else',
  expiresAt: future });
check('5 any kind refused as licence',
  __exports.verifyLicenseKey(otherKind, machine, testPubPem)
    .reason === 'kind');
const activated = callSafe('license:activate', { key: validKey });
check('15 valid activation after non-counted failures',
  activated.licensed === true, JSON.stringify(activated));
const shorterKey = sign({
  v: 1, machine, name: 'Trial',
  expiresAt: new Date(Date.now() + 30 * 864e5).toISOString() });
for (let i = 0; i < 6; i++) {
  check('15 shorter licence rejected not counted ' + i,
    /ينتهي قبل/.test(callSafe('license:activate',
      { key: shorterKey }).message || ''));
}
const auditText = db.prepare(
  'SELECT details FROM audit_log').all()
  .map((r) => r.details || '').join('\n');
check('15 audit never contains keys/codes',
  !auditText.includes(validKey) &&
  !auditText.includes(resetCode) &&
  !auditText.includes(expiredKey));

// ---- 17 login caps + hash upgrade ----
__exports.setUser(null);
const loginAuditBefore = auditCount('login_failed');
const oversized = callSafe('auth:login', {
  username: 'x'.repeat(51), password: 'whatever-132' });
check('17 oversized username generic refusal',
  /غير صحيحة/.test(oversized.message || ''));
const oversizedPw = callSafe('auth:login', {
  username: 'owner', password: 'x'.repeat(201) });
check('17 oversized password generic refusal',
  /غير صحيحة/.test(oversizedPw.message || ''));
check('17 oversized not audited/counted',
  auditCount('login_failed') === loginAuditBefore);
const logged = callSafe('auth:login', {
  username: 'owner', password: 'Old-Pass-132' });
check('17 old-hash login works', logged.username === 'owner',
  JSON.stringify(logged));
const upgraded = one(
  'SELECT password_hash FROM users WHERE id = ?', ownerId)
  .password_hash;
check('17 hash upgraded on login',
  /^scrypt:16384:8:1:/.test(upgraded), upgraded);

// ---- 6 server idle lock ----
__exports.setActivity(Date.now() - 2 * 3600e3 - 1000);
const status = call('auth:status');
check('6 status no user after idle expiry',
  !status.currentUser, JSON.stringify(status.currentUser));
check('6 touch reports expired',
  call('auth:touchActivity').expired === true);
check('6 idle logout audited once',
  one("SELECT COUNT(*) AS c FROM audit_log WHERE action='logout' " +
    "AND details LIKE '%تلقائي%'").c === 1);
check('6 no periodic heartbeat sender in renderer',
  !/setInterval\([^)]*touchActivity/.test(HTML) &&
  HTML.includes('api.touchActivity'));
asUser(ownerId, 'owner', 'owner');

// ---- seed business data ----
const medId = Number(db.prepare(
  'INSERT INTO medicines (name, barcode, selling_price, ' +
  'purchase_price) VALUES (?, ?, ?, ?)').run(
  'دواء تجريبي 132', '1320001', 100, 60).lastInsertRowid);
function addBatch(number, qty, price) {
  return Number(db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, ' +
    'purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, ?, ?, ?, ?)').run(
    medId, number, qty, price, 100, '2028-01-01').lastInsertRowid);
}
const batch1 = addBatch('B132-1', 50, 60);
const batch2 = addBatch('B132-2', 10, 60);
const supplierId = Number(db.prepare(
  'INSERT INTO suppliers (name, phone, address, notes) ' +
  'VALUES (?, ?, ?, ?)').run(
  'مورد 132', '01000000132', 'عنوان سري', 'ملاحظة سرية')
  .lastInsertRowid);
const purchaseId = Number(db.prepare(
  'INSERT INTO purchases (supplier_id, invoice_number, total, ' +
  'paid_now, payment_method, created_by) VALUES (?, ?, ?, ?, ?, ?)')
  .run(supplierId, 'P132', 3000, 1000, 'cash', ownerId)
  .lastInsertRowid);
const purchaseItemId = Number(db.prepare(
  'INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, ' +
  'quantity, purchase_price, selling_price, expiry_date) ' +
  'VALUES (?, ?, ?, ?, ?, ?, ?)').run(
  purchaseId, medId, batch1, 50, 60, 100, '2028-01-01')
  .lastInsertRowid);

// ---- 10 supplier statement restriction ----
const restrictedOverride = JSON.stringify({
  add: ['purchases:create'],
  remove: ['suppliers:view', 'suppliers:add', 'sales:view',
    'sales:return']
});
db.prepare('UPDATE users SET permissions_override = ? WHERE id = ?')
  .run(restrictedOverride, cashierId);
asUser(cashierId, 'cashier', 'morning', restrictedOverride);
const restricted = callSafe('suppliers:getStatement',
  { supplierId });
check('10 restricted statement hides details/history/totals',
  restricted.supplier &&
  restricted.supplier.phone === null &&
  restricted.supplier.address === null &&
  restricted.supplier.notes === null &&
  restricted.entries.length === 0 &&
  Object.values(restricted.totals).every((v) => v === null),
  JSON.stringify(restricted).slice(0, 400));
check('10 restricted keeps balance/open invoices for payment',
  restricted.balance_due === 2000 &&
  restricted.open_invoices.length === 1 &&
  restricted.open_invoices[0].due === 2000,
  JSON.stringify(restricted.open_invoices));
asUser(ownerId, 'owner', 'owner');
const fullStatement = call('suppliers:getStatement', { supplierId });
check('10 owner full statement',
  fullStatement.supplier.phone === '01000000132' &&
  fullStatement.entries.length > 0 &&
  fullStatement.totals.total_purchases === 3000);

// ---- 12 recall value ----
asUser(cashierId, 'cashier', 'morning', restrictedOverride);
const recallHidden = callSafe('batches:recall',
  { batchId: batch2, reason: 'سحب تجريبي 132' });
check('12 recall works, value hidden without permission',
  recallHidden.success === true &&
  recallHidden.valueCents === null,
  JSON.stringify(recallHidden));
check('12 value still in audit for owner',
  one("SELECT COUNT(*) AS c FROM audit_log " +
    "WHERE action='batch_recall' AND details LIKE '%600.00%'")
    .c >= 1);
asUser(ownerId, 'owner', 'owner');
const unrecall = callSafe('batches:unrecall',
  { batchId: batch2, reason: 'فك تجريبي' });
check('12 owner unrecall', unrecall.success === true,
  JSON.stringify(unrecall));
const recallOwner = callSafe('batches:recall',
  { batchId: batch2, reason: 'سحب مالك 132' });
check('12 owner sees recall value 60000',
  recallOwner.valueCents === 60000,
  JSON.stringify(recallOwner));
callSafe('batches:unrecall',
  { batchId: batch2, reason: 'فك نهائي تجريبي' });

// ---- 11 sales:create-only invoice scope ----
function addSale(createdBy, createdAt, total, paidCard) {
  const saleId = Number(db.prepare(
    'INSERT INTO sales (total, paid_cash, paid_card, paid_wallet, ' +
    'paid_instapay, deferred_amount, created_by, created_at) ' +
    'VALUES (?, ?, ?, 0, 0, 0, ?, ?)').run(
    total, paidCard ? 0 : total, paidCard ? total : 0,
    createdBy, createdAt).lastInsertRowid);
  const itemId = Number(db.prepare(
    'INSERT INTO sale_items (sale_id, medicine_id, medicine_name, ' +
    'quantity, unit_price, line_total, unit, unit_cost, ' +
    'cost_recorded) VALUES (?, ?, ?, 1, ?, ?, 0, 60, 1)').run(
    saleId, medId, 'دواء تجريبي 132', total, total)
    .lastInsertRowid);
  db.prepare(
    'INSERT INTO sale_item_batches (sale_item_id, batch_id, ' +
    'quantity, unit_cost) VALUES (?, ?, 1, 60)').run(itemId, batch1);
  return { saleId, itemId };
}
const nowSql = new Date().toISOString().slice(0, 19).replace('T', ' ');
const yesterdaySql = new Date(Date.now() - 864e5)
  .toISOString().slice(0, 19).replace('T', ' ');
const ownToday = addSale(cashierId, nowSql, 100, false);
const ownOld = addSale(cashierId, yesterdaySql, 100, false);
const otherToday = addSale(ownerId, nowSql, 100, false);
asUser(cashierId, 'cashier', 'morning', restrictedOverride);
check('11 own today readable',
  callSafe('sales:getById', ownToday.saleId).id === ownToday.saleId);
check('11 own yesterday refused',
  callSafe('sales:getById', ownOld.saleId).success === false);
check('11 other today refused',
  callSafe('sales:getById', otherToday.saleId).success === false);
check('11 reprint audit refused for other',
  callSafe('sales:logReprint', otherToday.saleId).success === false);
const viewOverride = JSON.stringify({
  add: ['sales:view'], remove: ['sales:return'] });
db.prepare('UPDATE users SET permissions_override = ? WHERE id = ?')
  .run(viewOverride, cashierId);
asUser(cashierId, 'cashier', 'morning', viewOverride);
check('11 sales:view still opens old',
  callSafe('sales:getById', ownOld.saleId).id === ownOld.saleId);
const returnOverride = JSON.stringify({
  add: ['sales:return'], remove: ['sales:view'] });
db.prepare('UPDATE users SET permissions_override = ? WHERE id = ?')
  .run(returnOverride, cashierId);
asUser(cashierId, 'cashier', 'morning', returnOverride);
check('11 sales:return still opens old for returns',
  callSafe('sales:getById', ownOld.saleId).id === ownOld.saleId);
asUser(ownerId, 'owner', 'owner');

// ---- 13 return reasons ----
const cardSale = addSale(ownerId, nowSql, 100, true);
const cardItem = one(
  'SELECT id FROM sale_items WHERE sale_id = ?', cardSale.saleId).id;
const previewNoReason = callSafe('sales:returnPreview', {
  saleId: cardSale.saleId,
  items: [{ saleItemId: cardItem, quantity: 1, unit: 'box' }],
  refundMethod: 'wallet'
});
check('13 preview not blocked before reason typed',
  previewNoReason.totalRefund === 100 ||
  previewNoReason.success !== false,
  JSON.stringify(previewNoReason).slice(0, 300));
const returnsBefore = one(
  'SELECT COUNT(*) AS c FROM sale_returns').c;
const noReason = callSafe('sales:return', {
  saleId: cardSale.saleId,
  items: [{ saleItemId: cardItem, quantity: 1, unit: 'box' }],
  refundMethod: 'wallet', requestKey: 'p132-sale-noreason'
});
check('13 card-to-wallet refund requires reason',
  noReason.success === false &&
  one('SELECT COUNT(*) AS c FROM sale_returns').c === returnsBefore,
  JSON.stringify(noReason));
const withReason = callSafe('sales:return', {
  saleId: cardSale.saleId,
  items: [{ saleItemId: cardItem, quantity: 1, unit: 'box' }],
  refundMethod: 'wallet', reason: 'سبب مرتجع 132',
  recipientNumber: '01013213213',
  requestKey: 'p132-sale-noreason'
});
check('13 same attempt key succeeds after reason rejection',
  withReason.success !== false && withReason.totalRefund === 100 &&
  withReason.walletRefund === 100 &&
  (withReason.cashRefund || 0) === 0,
  JSON.stringify(withReason).slice(0, 300));
check('13 sale return reason in audit',
  one("SELECT COUNT(*) AS c FROM audit_log " +
    "WHERE details LIKE '%سبب مرتجع 132%'").c >= 1);
// purchase return: due-offset only needs no reason;
// excess refund does.
const offsetReturn = callSafe('purchases:return', {
  purchaseId,
  items: [{ purchaseItemId, quantity: 10 }],
  refund_method: 'cash', attempt_key: 'p132-pur-offset'
});
check('13 purchase due-offset-only return no reason ok',
  offsetReturn.success === true && offsetReturn.dueOffset === 600,
  JSON.stringify(offsetReturn).slice(0, 300));
const purReturnsBefore = one(
  'SELECT COUNT(*) AS c FROM purchase_returns').c;
// remaining due 1400; return 30x60=1800 => 400 excess refund
const excessNoReason = callSafe('purchases:return', {
  purchaseId,
  items: [{ purchaseItemId, quantity: 30 }],
  refund_method: 'card', attempt_key: 'p132-pur-excess'
});
check('13 purchase excess refund requires reason, no row',
  excessNoReason.success === false &&
  one('SELECT COUNT(*) AS c FROM purchase_returns').c ===
    purReturnsBefore,
  JSON.stringify(excessNoReason).slice(0, 300));
const excessWithReason = callSafe('purchases:return', {
  purchaseId,
  items: [{ purchaseItemId, quantity: 30 }],
  refund_method: 'card', reason: 'سبب مرتجع شراء 132',
  attempt_key: 'p132-pur-excess'
});
check('13 purchase excess with reason succeeds same key',
  excessWithReason.success === true,
  JSON.stringify(excessWithReason).slice(0, 300));
check('13 purchase return reason in audit',
  one("SELECT COUNT(*) AS c FROM audit_log " +
    "WHERE details LIKE '%سبب مرتجع شراء 132%'").c >= 1);

// ---- 15 seller recovery + 4 used-code union ----
__exports.setUser(null);
const sellerAuditBefore = auditCount(
  'owner_password_recovery_failed');
const badPw = callSafe('auth:recoverOwnerPassword', {
  code: 'invalid-code', newPassword: 'password123' });
check('15 common new password refused before code check',
  badPw.success === false &&
  auditCount('owner_password_recovery_failed') ===
    sellerAuditBefore,
  JSON.stringify(badPw));
for (let i = 0; i < 5; i++) {
  callSafe('auth:recoverOwnerPassword', {
    code: 'invalid-' + i, newPassword: 'New-Owner-132x' });
}
check('15 five seller failures audited',
  auditCount('owner_password_recovery_failed') ===
    sellerAuditBefore + 5);
const sellerLocked = callSafe('auth:recoverOwnerPassword', {
  code: resetCode, newPassword: 'New-Owner-132x' });
check('15 seller locked after 5',
  /انتظر 5 دقائق/.test(sellerLocked.message || ''),
  JSON.stringify(sellerLocked));
db.prepare("DELETE FROM settings WHERE key LIKE 'login_lock:%'")
  .run();
const recovered = callSafe('auth:recoverOwnerPassword', {
  code: resetCode, newPassword: 'New-Owner-132x' });
check('15/5 valid seller code recovers owner',
  recovered.success === true, JSON.stringify(recovered));
const reused = callSafe('auth:recoverOwnerPassword', {
  code: resetCode, newPassword: 'Another-Owner-132' });
check('4 used seller code refused',
  /استُخدم من قبل/.test(reused.message || ''),
  JSON.stringify(reused));
const codeHash = crypto.createHash('sha256')
  .update(resetCode).digest('hex');
const merged = __exports.mergedUsedRecoveryCodes(
  JSON.stringify([{ hash: codeHash, expiresAt: future }]),
  JSON.stringify([]));
check('4 union keeps current used code over old snapshot',
  merged.length === 1 &&
  (merged[0].hash || merged[0]) === codeHash);
let floodMsg = '';
try {
  __exports.mergedUsedRecoveryCodes(
    JSON.stringify(Array.from({ length: 1001 },
      () => 'a'.repeat(64))), '[]');
} catch (error) { floodMsg = error.message; }
check('4 flooded used-code list rejected', !!floodMsg, floodMsg);
asUser(ownerId, 'owner', 'owner');

// ---- 1 hostile restore schema + 3 disclosure + 2 snapshot ----
async function copyDb(dest) {
  await db.backup(dest);
  return dest;
}
function mutateDb(file, sql) {
  const other = new Database(file);
  try { other.exec(sql); } finally { other.close(); }
}
(async () => {
  const backupDir = __exports.backupsDir();
  const cleanPath = path.join(tempDir, 'clean132.db');
  await copyDb(cleanPath);
  const cleanInfo = __exports.inspectDatabaseFile(cleanPath);
  check('1 fresh/current schema accepted (no schema issues)',
    !cleanInfo.schemaIssues || cleanInfo.schemaIssues.length === 0,
    JSON.stringify(cleanInfo.schemaIssues));
  let cleanValid = true;
  try {
    __exports.validateRestoreCandidate(
      __exports.inspectRestoreCandidate(cleanPath));
  } catch (error) { cleanValid = false; }
  check('1 clean restore candidate passes gate', cleanValid);

  const variants = [
    ['generated password_hash',
      'ALTER TABLE users RENAME TO users_old;' +
      'CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT,' +
      'username TEXT UNIQUE NOT NULL, display_name TEXT NOT NULL,' +
      'password_hash TEXT GENERATED ALWAYS AS ' +
      "('scrypt:aa:bb') STORED, role TEXT NOT NULL " +
      "CHECK(role IN ('owner','morning','evening'))," +
      'is_active INTEGER NOT NULL DEFAULT 1,' +
      'created_at TEXT DEFAULT CURRENT_TIMESTAMP,' +
      'permissions_override TEXT);' +
      'INSERT INTO users (id, username, display_name, role) ' +
      'SELECT id, username, display_name, role FROM users_old;' +
      'DROP TABLE users_old;'],
    ['extra unknown table',
      'CREATE TABLE evil (id INTEGER PRIMARY KEY, x TEXT);'],
    ['extra nullable column',
      'ALTER TABLE medicines ADD COLUMN evil TEXT;'],
    ['unknown unique index',
      'CREATE UNIQUE INDEX evil_idx ON medicines(name);'],
    ['lowered sqlite_sequence',
      "UPDATE sqlite_sequence SET seq = 0 WHERE name = 'users';"],
    ['virtual table',
      'CREATE VIRTUAL TABLE evil_v USING fts5(x);']
  ];
  for (const [name, sql] of variants) {
    const file = path.join(
      tempDir, 'hostile-' + name.replace(/\W+/g, '-') + '.db');
    await copyDb(file);
    try { mutateDb(file, sql); } catch (error) {
      check('1 variant setup ' + name, false, error.message);
      continue;
    }
    const info = __exports.inspectDatabaseFile(file);
    let rejected = false;
    try {
      __exports.validateRestoreCandidate(info);
    } catch (error) { rejected = true; }
    check('1 hostile rejected: ' + name,
      rejected && info.schemaIssues &&
      info.schemaIssues.length > 0,
      JSON.stringify(info.schemaIssues));
  }
  // optional table absence accepted
  const optionalPath = path.join(tempDir, 'optional132.db');
  await copyDb(optionalPath);
  mutateDb(optionalPath, 'DROP TABLE IF EXISTS shift_notes;');
  const optionalInfo = __exports.inspectDatabaseFile(optionalPath);
  check('1 optional table absence not schema issue',
    !optionalInfo.schemaIssues ||
    optionalInfo.schemaIssues.length === 0,
    JSON.stringify(optionalInfo.schemaIssues));

  // 3 disclosure: candidate with extra permission user,
  // disappearing user, security question, older audit.
  const candPath = path.join(tempDir, 'candidate132.db');
  await copyDb(candPath);
  mutateDb(candPath,
    "UPDATE users SET permissions_override = '" +
    JSON.stringify({ add: ['reports:view'], remove: [] }) +
    "' WHERE username = 'cashier';" +
    "UPDATE users SET security_question = 'سؤال سري 132؟', " +
    "security_answer_hash = 'scrypt:16384:8:1:" +
    'a'.repeat(32) + ':' + 'b'.repeat(128) + "' " +
    "WHERE username = 'owner';" +
    'DELETE FROM audit_log WHERE id IN ' +
    '(SELECT id FROM audit_log ORDER BY id DESC LIMIT 5);');
  const candInfo = __exports.inspectRestoreCandidate(candPath);
  const current = __exports.currentRestoreIdentity();
  const lines = __exports.restoreIdentityLines(
    candPath, candInfo, false, current).join('\n');
  check('3 disclosure shows permission addition',
    lines.includes('صلاحيات هتزيد'), lines.slice(-1200));
  check('3 disclosure shows security question change w/o text',
    lines.includes('سؤال أمان المالك') &&
    !lines.includes('سؤال سري 132') &&
    !lines.includes('b'.repeat(64)), lines.slice(-1200));
  check('3 disclosure shows audit going backwards',
    lines.includes('سجل العمليات') &&
    lines.includes('هيرجع لورا'), lines.slice(-1200));

  // Karim gate: second owner / case-duplicate username
  const secondOwnerPath = path.join(tempDir, 'second-owner.db');
  await copyDb(secondOwnerPath);
  mutateDb(secondOwnerPath,
    "INSERT INTO users (username, display_name, password_hash, " +
    "role, is_active) VALUES ('evilowner', 'مزروع', 'x', " +
    "'owner', 1);");
  let secondOwnerRejected = false;
  try {
    __exports.validateRestoreCandidate(
      __exports.inspectDatabaseFile(secondOwnerPath));
  } catch (error) {
    secondOwnerRejected = /أكثر من حساب مالك/.test(error.message);
  }
  check('3 second owner candidate rejected', secondOwnerRejected);
  const dupPath = path.join(tempDir, 'dup-user.db');
  await copyDb(dupPath);
  mutateDb(dupPath,
    "INSERT INTO users (username, display_name, password_hash, " +
    "role, is_active) VALUES ('OWNER', 'مزروع', 'x', " +
    "'morning', 1);");
  let dupRejected = false;
  try {
    __exports.validateRestoreCandidate(
      __exports.inspectDatabaseFile(dupPath));
  } catch (error) {
    dupRejected = /مكرر/.test(error.message);
  }
  check('3 case-duplicate username rejected', dupRejected);
  const newUserPath = path.join(tempDir, 'new-user.db');
  await copyDb(newUserPath);
  mutateDb(newUserPath,
    "INSERT INTO users (username, display_name, password_hash, " +
    "role, is_active, permissions_override) VALUES " +
    "('newshift', 'وردية جديدة', 'x', 'evening', 1, '" +
    JSON.stringify({ add: ['reports:view'], remove: [] }) +
    "');");
  const newUserLines = __exports.restoreIdentityLines(
    newUserPath, __exports.inspectRestoreCandidate(newUserPath),
    false, __exports.currentRestoreIdentity()).join('\n');
  check('3 returning new user shows role + extra permissions',
    newUserLines.includes('newshift') &&
    newUserLines.includes('evening') &&
    newUserLines.includes('صلاحيات فوق قالب الوردية'),
    newUserLines.slice(-900));
  // all optional tables absent together still passes gate
  const allOptionalPath = path.join(tempDir, 'all-optional.db');
  await copyDb(allOptionalPath);
  mutateDb(allOptionalPath,
    'PRAGMA foreign_keys = OFF;' +
    ['customers', 'customer_payments', 'customer_requests',
     'opened_stock', 'shift_notes', 'sale_item_opened',
     'sale_return_item_opened', 'shift_closings',
     'supplier_payments', 'owner_settlements',
     'opening_balances', 'expense_movements',
     'payment_corrections', 'completed_attempt_requests']
      .map((t) => 'DROP TABLE IF EXISTS ' + t + ';').join(''));
  const allOptionalInfo =
    __exports.inspectDatabaseFile(allOptionalPath);
  let allOptionalValid = true;
  try {
    __exports.validateRestoreCandidate(allOptionalInfo);
  } catch (error) { allOptionalValid = false; }
  check('1 all optional tables absent together passes gate',
    allOptionalValid &&
    (!allOptionalInfo.schemaIssues ||
      allOptionalInfo.schemaIssues.length === 0),
    JSON.stringify(allOptionalInfo.schemaIssues) + ' fk=' +
    allOptionalInfo.foreignKeyIssues);

  // 4 merge into snapshot file itself
  const snapPath = path.join(tempDir, 'snap132.db');
  await copyDb(snapPath);
  mutateDb(snapPath,
    "DELETE FROM settings WHERE key = 'used_recovery_codes';");
  __exports.mergeRestoreGuardsIntoSnapshot(
    snapPath, __exports.currentRestoreGuards());
  const snapDb = new Database(snapPath, { readonly: true });
  const snapUsed = snapDb.prepare(
    "SELECT value FROM settings WHERE key='used_recovery_codes'")
    .get();
  snapDb.close();
  check('4 used code merged into old snapshot',
    !!snapUsed && snapUsed.value.includes(codeHash),
    snapUsed && snapUsed.value);

  // 2 TOCTOU: swap source during confirmation; cancel
  // leaves no snapshot orphan. Confirm-cancel path.
  const sourcePath = path.join(tempDir, 'source132.db');
  await copyDb(sourcePath);
  const snapshotsBefore = fs.readdirSync(backupDir)
    .filter((n) => n.startsWith('restore-snapshot-')).length;
  dialogState.open = async () => ({
    canceled: false, filePaths: [sourcePath] });
  dialogState.message = async () => {
    // hostile swap while dialog is open
    fs.copyFileSync(candPath, sourcePath);
    return { response: 1 }; // cancel
  };
  asUser(ownerId, 'owner', 'owner');
  const cancelResult = await callSafeAsync('backup:restore');
  check('2 cancel after swap returns canceled',
    cancelResult.canceled === true, JSON.stringify(cancelResult));
  const snapshotsAfter = fs.readdirSync(backupDir)
    .filter((n) => n.startsWith('restore-snapshot-')).length;
  check('2 cancel leaves no snapshot orphan',
    snapshotsAfter === snapshotsBefore,
    snapshotsBefore + '->' + snapshotsAfter);
  check('2 identity shown was pre-swap snapshot',
    !dialogState.lastDetail.includes('صلاحيات هتزيد'),
    dialogState.lastDetail.slice(-800));

  // 7 auto backup gate
  check('7 clean info gate valid',
    __exports.autoBackupGate(cleanInfo) === 'valid');
  const fkInfo = { ...cleanInfo, foreignKeyIssues: 1 };
  check('7 FK-broken gate invalid',
    __exports.autoBackupGate(fkInfo) === 'invalid');
  const schemaInfo = {
    ...cleanInfo, schemaIssues: ['جدول غير معروف: evil'] };
  check('7 schema-broken gate invalid',
    __exports.autoBackupGate(schemaInfo) === 'invalid');
  // live FK break: auto backup must not delete today's valid
  const todayName = 'pharmacy-auto-' +
    new Date().toISOString().slice(0, 10).replace(/-/g, '') +
    '-000000.db';
  // use a real valid today file via copy with today's stamp
  const stamp = (() => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + pad(d.getMonth() + 1) +
      pad(d.getDate()) + '-010101';
  })();
  const todayPath = path.join(
    backupDir, 'pharmacy-auto-' + stamp + '.db');
  await copyDb(todayPath);
  db.pragma('foreign_keys = OFF');
  const orphanBatch = Number(db.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, ' +
    'purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, 1, 1, 2, ?)').run(
    999999, 'ORPHAN132', '2028-01-01').lastInsertRowid);
  db.pragma('foreign_keys = ON');
  const autoResult = await __exports.runAutoBackupInner('shutdown');
  check('7 FK-broken auto backup rejected',
    autoResult === false, String(autoResult));
  check('7 today valid backup preserved',
    fs.existsSync(todayPath));
  db.prepare('DELETE FROM batches WHERE id = ?').run(orphanBatch);
  const autoOk = await __exports.runAutoBackupInner('interval');
  check('7 valid auto backup passes gate', autoOk === true);
  // pre-owner exception: only-no-owner + live also no owner
  db.prepare("UPDATE users SET is_active = 0 WHERE role = 'owner'")
    .run();
  const preOwnerInfo = { ...cleanInfo, hasActiveOwner: false };
  check('7 pre-owner gate when live has no owner',
    __exports.autoBackupGate(preOwnerInfo) === 'pre-owner');
  db.prepare("UPDATE users SET is_active = 1 WHERE role = 'owner'")
    .run();
  check('7 no-owner candidate invalid when live has owner',
    __exports.autoBackupGate(preOwnerInfo) === 'invalid');
  // older backup: several optional tables + an idx_* absent
  const olderPath = path.join(tempDir, 'older132.db');
  await copyDb(olderPath);
  mutateDb(olderPath,
    'DROP TABLE IF EXISTS shift_notes;' +
    'DROP TABLE IF EXISTS customer_requests;' +
    'DROP TABLE IF EXISTS completed_attempt_requests;' +
    'DROP INDEX IF EXISTS idx_customers_phone_normalized;');
  const olderInfo = __exports.inspectDatabaseFile(olderPath);
  check('1 older optional absences accepted',
    !olderInfo.schemaIssues ||
    olderInfo.schemaIssues.length === 0,
    JSON.stringify(olderInfo.schemaIssues));

  console.log('phase132: ' + (checks - failures) + '/' +
    checks + ' checks passed');
  if (failures) process.exitCode = 1;
})().catch((error) => {
  console.log('FAIL: phase132 crashed :: ' + error.stack);
  process.exitCode = 1;
});
