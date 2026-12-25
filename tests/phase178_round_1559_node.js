'use strict';
// المرحلة 178: جولة 2026-12-25 15:59 — قيم بوابة
// الاستعادة، هاش بصمة المحاولة، طباعة لا تخرج بعد Esc
// ولا تستهلك الأولى عند فشل مباشر، لقطة سجل، دليل HTML،
// دين سابق بعمره الحقيقي، محجور منتهٍ، سعر شريط مدقق،
// فاعل مجهول/نظام، باركود دليل، إعادة فتح ملاحظة.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
let checks = 0;
let failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  } else {
    console.log('ok - ' + name);
  }
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase178-'));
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
    setPath: (name, value) => { paths[name] = value; },
    getPath: (name) => paths[name] || tempDir,
    getVersion: () => 'phase178-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; },
    on: () => {} },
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
const db = new Database(path.join(
  appData, 'pharmacysystem-training', 'pharmacy.db'));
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
const one = (sql, ...params) => db.prepare(sql).get(...params);
const eq = (name, actual, expected) => check(name,
  Math.abs(Number(actual) - Number(expected)) < 0.005,
  'expected ' + expected + ' got ' + actual);
let keySeq = 0;
const key = (label) => 'phase178-' + label + '-' + (++keySeq);

async function main() {
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const indexJs = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
  const guide = fs.readFileSync(
    path.join(REPO, 'USER_GUIDE.md'), 'utf8');

  // واجهة طباعة/سجل
  check('esc cancels print job',
    html.includes('cancelPrintJob()') &&
    html.includes('function printJobAlive(job)'));
  check('direct audit after paper',
    html.includes('التدقيق بعد\n  // خروج الورقة فعلًا') &&
    html.includes('الورقة خرجت ولم تُسجَّل'));
  check('audit snapshot print',
    html.includes('auditSnapshot') &&
    html.includes('اضغط «تحديث ') &&
    html.includes('auditCriteria: criteria'));
  check('report print audited',
    html.includes('api.logReportPrint') &&
    indexJs.includes("'reports:logPrint'"));
  check('guide html window',
    indexJs.includes('guideMarkdownToHtml') &&
    indexJs.includes("data:text/html;charset=utf-8,"));
  check('permission label honest',
    html.includes('تفتح سجل المشتريات كله بأسعار الشراء') &&
    indexJs.includes('تفتح سجل المشتريات كله بأسعار الشراء'));

  // محوّل الدليل على الدليل الحقيقي
  const convStart = indexJs.indexOf(
    'function guideMarkdownToHtml');
  const convEnd = indexJs.indexOf('\nlet guideWindow', convStart);
  const guideMarkdownToHtml = eval(
    '(' + indexJs.slice(convStart, convEnd) + ')');
  const guideHtml = guideMarkdownToHtml(guide);
  check('guide html no raw bold', !guideHtml.includes('**'));
  check('guide html rtl', guideHtml.includes('dir="rtl"'));
  const headings = guide.split('\n')
    .filter((l) => /^#{1,3}\s/.test(l))
    .map((l) => l.replace(/^#{1,3}\s+/, '').replace(/\*\*/g, ''));
  check('guide all headings present',
    headings.every((h) => guideHtml.includes(
      h.replace(/&/g, '&amp;').replace(/</g, '&lt;'))),
    headings.filter((h) => !guideHtml.includes(h)).join('|'));
  const evil = guideMarkdownToHtml(
    '# عنوان\n\n<script>alert(1)</script> و **عريض**\n\n' +
    '1. أول\n   تكملة البند\n2. ثانٍ\n');
  check('guide escapes html',
    !evil.includes('<script>') &&
    evil.includes('&lt;script&gt;') &&
    evil.includes('<strong>عريض</strong>'));
  check('guide list continuation joins item',
    evil.includes('أول تكملة البند</li>'));

  const owner = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', owner.success !== false,
    JSON.stringify(owner));

  // هاش بصمة المحاولة
  const manualKey = key('manual');
  const manual = await call('treasury:addManual', {
    direction: 'in', amount: 50000, notes: 'عهدة 178',
    attempt_key: manualKey
  });
  check('manual treasury', manual.success !== false,
    JSON.stringify(manual));
  const attemptRow = one(
    'SELECT fingerprint FROM completed_attempt_requests ' +
    'WHERE attempt_key = ?', manualKey);
  check('fingerprint hashed 74 chars',
    attemptRow && attemptRow.fingerprint.startsWith('sha256:v1:') &&
    attemptRow.fingerprint.length === 74,
    attemptRow && attemptRow.fingerprint);
  const replay = await call('treasury:addManual', {
    direction: 'in', amount: 50000, notes: 'عهدة 178',
    attempt_key: manualKey
  });
  check('hashed replay returns first',
    replay.attemptReplay === true, JSON.stringify(replay));
  const conflict = await call('treasury:addManual', {
    direction: 'in', amount: 60000, notes: 'عهدة 178',
    attempt_key: manualKey
  });
  check('hashed different payload rejected',
    conflict.success === false, JSON.stringify(conflict));

  // تجهيز دواء بشرائط ومحجور منتهٍ
  const supplier = await call('suppliers:add', {
    name: 'مورد 178', phone: '0100178', attempt_key: key('sup')
  });
  const med = await call('medicines:add', {
    name: 'StripMed 178', barcode: 'P178-A',
    selling_price: 90, min_stock: 0, strips_per_box: 3,
    attempt_key: key('med')
  });
  check('medicine created', !!med.id, JSON.stringify(med));
  // تغيير تعريف الشريط 3 ← 2: الشريط 30 ← 45 مدققًا
  const updated = await call('medicines:update', {
    id: med.id, name: 'StripMed 178', selling_price: 90,
    min_stock: 0, strips_per_box: 2
  });
  check('strip definition update', updated.success !== false,
    JSON.stringify(updated));
  check('priceChange carries derived',
    updated.priceChange && updated.priceChange.derived &&
    updated.priceChange.derived.oldStripPriceCents === 3000 &&
    updated.priceChange.derived.newStripPriceCents === 4500,
    JSON.stringify(updated.priceChange));
  const priceAudit = one(
    "SELECT details FROM audit_log WHERE " +
    "action = 'medicine_price_change' AND entity_id = ? " +
    'ORDER BY id DESC LIMIT 1', med.id);
  check('derived strip price audited',
    priceAudit && priceAudit.details.includes('30.00') &&
    priceAudit.details.includes('45.00'),
    priceAudit && priceAudit.details);

  const bought = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med.id, quantity: 10, bonusQuantity: 0,
      batchNumber: 'B178-1', expiryDate: '2028-06-01',
      purchasePrice: 60, sellingPrice: 90
    }],
    notes: '', invoiceNumber: 'P178-1', paidNow: 0,
    paymentMethod: 'cash', attempt_key: key('buy')
  });
  check('purchase', bought.success !== false,
    JSON.stringify(bought));


  // محجور منتهٍ يظهر في حقول التنبيه
  const batch = one(
    'SELECT id FROM batches WHERE medicine_id = ?', med.id);
  db.prepare(
    "UPDATE batches SET expiry_date = date('now', '-10 days') " +
    'WHERE id = ?').run(batch.id);
  const recalled = await call('batches:recall', {
    batchId: batch.id, reason: 'سحب شركة 178'
  });
  check('batch recalled', recalled.success !== false,
    JSON.stringify(recalled));
  const meds = await call('medicines:getAll', {});
  const medRow = (Array.isArray(meds) ? meds : meds.medicines || [])
    .find((m) => m.id === med.id);
  check('recalled expired quantity exposed',
    medRow && medRow.recalled_expired_quantity === 10,
    JSON.stringify(medRow));

  // دين بيع سابق بعمره الحقيقي
  const customer = await call('customers:add', {
    name: 'عميل 178', phone: '0100178', attempt_key: key('cust')
  });
  const custId = customer.id ||
    one("SELECT id FROM customers WHERE name = 'عميل 178'").id;
  const saleDate = new Date(Date.now() - 45 * 86400000)
    .toISOString().slice(0, 10);
  const createdAt = new Date(Date.now() - 16 * 86400000)
    .toISOString().slice(0, 19).replace('T', ' ');
  db.prepare(
    'INSERT INTO sales (total, discount, paid_cash, paid_card, ' +
    'paid_wallet, paid_instapay, deferred_amount, customer_id, ' +
    'is_backdated, sale_date, created_at) VALUES ' +
    '(500, 0, 0, 0, 0, 0, 500, ?, 1, ?, ?)'
  ).run(custId, saleDate, createdAt);
  const statement = await call('customers:getStatement',
    { customerId: custId });
  check('backdated debt age over30',
    statement.aging && statement.aging.over30 === 500 &&
    statement.aging.current === 0,
    JSON.stringify(statement.aging));
  check('backdated debt labelled',
    statement.open_debts && statement.open_debts[0] &&
    statement.open_debts[0].is_backdated === true &&
    statement.open_debts[0].sale_date === saleDate &&
    statement.open_debts[0].age_days >= 44,
    JSON.stringify(statement.open_debts));
  const customers = await call('customers:getAll');
  const custRow = (Array.isArray(customers)
    ? customers : []).find((c) => c.id === custId);
  check('customer list aging over30',
    custRow && custRow.aging_over30 === 500,
    JSON.stringify(custRow));

  // فاعل دخول فاشل مجهول لا صاحب الحساب
  await call('auth:logout');
  const failed = await call('auth:login',
    { username: 'demo', password: 'wrong-pass-178' });
  check('failed login rejected', failed.success === false);
  const failAudit = one(
    "SELECT user_id, username, actor_display_name FROM " +
    "audit_log WHERE action = 'login_failed' " +
    'ORDER BY id DESC LIMIT 1');
  check('failed login actor unknown',
    failAudit && failAudit.user_id === null &&
    failAudit.actor_display_name.includes('مجهول'),
    JSON.stringify(failAudit));
  await call('auth:login',
    { username: 'demo', password: 'demo1234' });

  // ملاحظة وردية: تم ثم إعادة فتح
  const note = await call('notes:add', {
    text: 'تسليم 178', attempt_key: key('note')
  });
  check('note added', !!note.id, JSON.stringify(note));
  await call('notes:setDone', { id: note.id });
  const reopened = await call('notes:setDone',
    { id: note.id, done: false });
  check('note reopened', reopened.success !== false,
    JSON.stringify(reopened));
  const noteRow = one(
    'SELECT done_at FROM shift_notes WHERE id = ?', note.id);
  check('note open again', noteRow && !noteRow.done_at);
  const reopenAudit = one(
    "SELECT COUNT(*) AS c FROM audit_log WHERE " +
    "action = 'shift_note_reopen' AND entity_id = ?", note.id);
  check('reopen audited', reopenAudit.c === 1);

  // تدقيق طباعة تقرير
  const reportPrint = await call('reports:logPrint',
    { kind: 'profit', criteria: 'يناير 178' });
  check('report print logged', reportPrint.success !== false,
    JSON.stringify(reportPrint));
  const badReport = await call('reports:logPrint',
    { kind: 'movement', criteria: '' });
  check('movement print not audited kind',
    badReport.success === false);

  // بوابة قيم الاستعادة على نسخة ملعوب فيها
  const constStart = indexJs.indexOf(
    'const BACKUP_CORE_TABLES');
  const constEnd = indexJs.indexOf(
    'const SUPPORTED_USER_VERSION = 5;');
  const inspectStart = indexJs.indexOf(
    'function inspectDatabaseFile(filePath, options)');
  const validateStart = indexJs.indexOf(
    'function validateRestoreCandidate(info)');
  const validateEnd = indexJs.indexOf(
    'function removeTempDbFile', validateStart);
  const gate = eval(
    '(function (Database) {\n' +
    'const financialSnapshot = () => null;\n' +
    indexJs.slice(constStart, constEnd) +
    'const SUPPORTED_USER_VERSION = 5;\n' +
    indexJs.slice(inspectStart, validateEnd) +
    'return { inspectDatabaseFile, validateRestoreCandidate };\n' +
    '})')(Database);
  const copyPath = path.join(tempDir, 'candidate.db');
  await db.backup(copyPath);
  const unmark = new Database(copyPath);
  unmark.exec(
    "DELETE FROM settings WHERE key = 'is_training_db'");
  unmark.close();
  const cleanInfo = gate.inspectDatabaseFile(copyPath);
  check('clean copy no value issues',
    (cleanInfo.valueIssues || []).length === 0,
    JSON.stringify(cleanInfo.valueIssues));
  check('clean copy validates',
    !!gate.validateRestoreCandidate(cleanInfo));

  const tamper = (label, sql, needle) => {
    const tamperedPath = path.join(
      tempDir, 'tampered-' + label + '.db');
    fs.copyFileSync(copyPath, tamperedPath);
    const other = new Database(tamperedPath);
    other.exec(sql);
    other.close();
    const info = gate.inspectDatabaseFile(tamperedPath);
    let rejected = '';
    try {
      gate.validateRestoreCandidate(info);
    } catch (error) {
      rejected = error.message;
    }
    check('restore rejects ' + label,
      rejected.includes(needle),
      rejected + ' :: ' + JSON.stringify(info.valueIssues));
  };
  tamper('components',
    'UPDATE sales SET paid_cash = 100, paid_card = 100 ' +
    'WHERE deferred_amount = 500',
    'مكونات دفع بيع');
  tamper('negative-qty',
    'UPDATE batches SET quantity = -5 WHERE id = ' + batch.id,
    'كميات/أعداد');
  tamper('text-qty',
    "UPDATE medicines SET quantity = 'خمسة' WHERE id = " + med.id,
    'كميات/أعداد');
  tamper('orphan-customer',
    'UPDATE sales SET customer_id = 999999 ' +
    'WHERE deferred_amount = 500',
    'عميل غير موجود');
  tamper('bad-expiry',
    "UPDATE batches SET expiry_date = '2026-02-30' " +
    'WHERE id = ' + batch.id,
    'تاريخ غير حقيقي');
  tamper('deferred-no-customer',
    'UPDATE sales SET customer_id = NULL ' +
    'WHERE deferred_amount = 500',
    'آجل بلا عميل');

  // سماحات قديمة شرعية لا تُرفض: paid_cash فارغ وسعر صفر
  const legacyPath = path.join(tempDir, 'legacy.db');
  fs.copyFileSync(copyPath, legacyPath);
  const legacy = new Database(legacyPath);
  legacy.exec(
    'UPDATE sales SET paid_cash = NULL, paid_card = 0 ' +
    'WHERE deferred_amount = 500');
  legacy.exec(
    'UPDATE medicines SET selling_price = 0 WHERE id = ' +
    med.id);
  legacy.close();
  const legacyInfo = gate.inspectDatabaseFile(legacyPath);
  // بند بونص فقط بكمية مدفوعة صفر شرعي من مسار الشراء
  const bonusPath = path.join(tempDir, 'bonus.db');
  fs.copyFileSync(copyPath, bonusPath);
  const bonus = new Database(bonusPath);
  bonus.exec(
    'UPDATE purchase_items SET quantity = 0, ' +
    'bonus_quantity = 10');
  bonus.exec('UPDATE purchases SET total = 0');
  bonus.close();
  const bonusInfo = gate.inspectDatabaseFile(bonusPath);
  check('bonus-only purchase item passes',
    (bonusInfo.valueIssues || []).length === 0,
    JSON.stringify(bonusInfo.valueIssues));
  check('guide closes with main window',
    indexJs.includes('الدليل لا يحبس البرنامج'));
  check('note author sees own done',
    indexJs.includes("' OR created_by = '"));
  const labelStart = html.indexOf(
    'function labelReprintAlertText');
  const labelEnd = html.indexOf(
    '\n// مبلغ مكتوب', labelStart);
  const labelFn = eval(
    '(function (roundedSellingPrice, formatMoney) { return ' +
    html.slice(labelStart, labelEnd) +
    '; })')((v) => Math.ceil(v * 2) / 2,
      (v) => Number(v).toFixed(2));
  const labelText = labelFn([{
    name: 'StripMed 178', oldPrice: 90, newPrice: 90,
    derived: {
      oldStripPriceCents: 3000, newStripPriceCents: 4500,
      oldTabletPriceCents: 0, newTabletPriceCents: 0
    }
  }]);
  check('label alert shows derived strip move',
    labelText.includes('30.00') && labelText.includes('45.00'),
    labelText);
  check('legacy allowances pass',
    (legacyInfo.valueIssues || []).length === 0,
    JSON.stringify(legacyInfo.valueIssues));

  console.log('\nphase178: ' + (checks - failures) + '/' +
    checks + ' passed');
  if (failures) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
