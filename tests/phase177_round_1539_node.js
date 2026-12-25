'use strict';
// المرحلة 177: جولة 2026-12-25 15:39 — كلمة مؤقتة إجبارية
// التغيير، فهرس audit، باب حجر ودليل، ابدأ هنا صادقة وفكة،
// نسخ لا تسممها الساعة، طباعة شراء.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase177-'));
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
    getVersion: () => 'phase177-test',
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
const key = (label) => 'phase177-' + label + '-' + (++keySeq);

async function main() {
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const indexJs = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
  const userGuide = fs.readFileSync(
    path.join(REPO, 'USER_GUIDE.md'), 'utf8');
  const seller = fs.readFileSync(
    path.join(REPO, 'SELLER_GUIDE.md'), 'utf8');

  // واجهة ووثائق
  check('quarantine card for everyone',
    html.includes('حجر تشغيلة مسحوبة') &&
    html.includes('openBatchRecall()'));
  check('medicine list panel gated',
    html.includes('id="medicineListPanel"') &&
    html.includes("'medicineListPanel'"));
  check('guide button in top bar',
    (html.match(/openUserGuide\(\)/g) || []).length >= 2);
  check('honest first-run titles',
    html.includes('اسم الصيدلية وتليفونها') &&
    html.includes('حسابات الشيفت — لو حد بيشتغل معاك') &&
    html.includes('نسخة يدوية خارجية موثقة على فلاشة بره الجهاز'));
  check('opening float note',
    html.includes('لو في فكة في الدرج') &&
    userGuide.includes('رصيد افتتاحي') &&
    seller.includes('فكة الدرج'));
  check('temp password documented',
    userGuide.includes('لسه ما غيّرش كلمته المؤقتة'));
  check('purchase reprint forceFirstPrint',
    html.includes('firstPrintPending: !result.purchase.printed_before,\n    forceFirstPrint: true'));
  check('gate fixes present',
    indexJs.includes('prunePreRestoreBackups(dir, safetyPath);\n\n  // إغلاق داخلي') &&
    indexJs.includes('التجميد عند بدء التنفيذ الفعلي داخل القفل'));
  check('future safety copy never pinned',
    indexJs.includes('const oldestReal = [...files].reverse()') &&
    indexJs.includes('.find((name) => sortMsOf(name) > 0)'));
  check('backup guards present',
    indexJs.includes('sortMs: mtimeMs > Date.now()') &&
    indexJs.includes('pruneAutoBackups(dir, destPath)') &&
    indexJs.includes('keepSnapshots') &&
    indexJs.includes("writesFrozenReason = 'إغلاق البرنامج وأخذ نسخة اليوم'"));
  check('fingerprint has audit index + temp column',
    indexJs.includes('"idx_audit_log_action_entity"') &&
    indexJs.includes('"must_change_password":["INTEGER",1,"0",0,1]'));

  // فهرس audit موجود فعلًا ويُستخدم
  const idx = one(
    "SELECT name FROM sqlite_master WHERE type='index' " +
    "AND name='idx_audit_log_action_entity'");
  check('audit index exists in db', !!idx);
  const plan = db.prepare(
    'EXPLAIN QUERY PLAN SELECT MIN(id) FROM audit_log ' +
    "WHERE action='sale' AND entity='sales' AND entity_id=1"
  ).all().map((r) => r.detail).join(' ');
  check('audit_seq query uses index',
    plan.includes('idx_audit_log_action_entity'), plan);
  const col = db.prepare('PRAGMA table_info(users)').all()
    .some((c) => c.name === 'must_change_password');
  check('must_change_password column exists', col);

  // مالك التدريب بلا راية
  const owner = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login no temp flag',
    owner.success !== false && !owner.must_change_password,
    JSON.stringify(owner));

  // تجهيز تشغيلة للحجر
  await call('treasury:addManual', {
    direction: 'in', amount: 100000,
    notes: 'عهدة 177', attempt_key: key('float')
  });
  const supplier = await call('suppliers:add', {
    name: 'مورد 177', phone: '0100177', attempt_key: key('sup')
  });
  const med = await call('medicines:add', {
    name: 'RecallMed 177', barcode: 'P177-A',
    selling_price: 50, min_stock: 0, attempt_key: key('med')
  });
  const bought = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: med.id, quantity: 20, bonusQuantity: 0,
      batchNumber: 'B177-1', expiryDate: '2028-06-01',
      purchasePrice: 30, sellingPrice: 50
    }],
    notes: '', invoiceNumber: 'P177-1', paidNow: 0,
    paymentMethod: 'cash', attempt_key: key('buy')
  });
  check('purchase for recall', bought.success !== false,
    JSON.stringify(bought));

  // إنشاء كاشير بكلمة مؤقتة
  const created = await call('users:create', {
    username: 'cashier177', displayName: 'كاشير 177',
    password: 'TempPass177', role: 'morning'
  });
  check('cashier created', !!created.id, JSON.stringify(created));
  const list1 = await call('users:list');
  const row1 = list1.find((u) => u.id === created.id);
  check('list flags temp password',
    row1 && row1.must_change_password === true,
    JSON.stringify(row1));

  await call('auth:logout');
  const cashier = await call('auth:login',
    { username: 'cashier177', password: 'TempPass177' });
  check('cashier login carries temp flag',
    cashier.must_change_password === true,
    JSON.stringify(cashier));
  const blocked = await call('settings:getAll');
  check('operation blocked before change',
    blocked.success === false &&
    blocked.message.includes('مؤقتة'),
    JSON.stringify(blocked));
  const blockedSale = await call('customers:getAll');
  check('customers blocked before change',
    blockedSale.success === false, JSON.stringify(blockedSale));
  const guideWhileTemp = await call('guide:open');
  check('guide opens while temp password',
    guideWhileTemp.success !== false,
    JSON.stringify(guideWhileTemp));
  const same = await call('auth:changePassword', {
    currentPassword: 'TempPass177',
    newPassword: 'TempPass177'
  });
  check('same password rejected',
    same.success === false &&
    same.message.includes('المؤقتة نفسها'),
    JSON.stringify(same));
  const changed = await call('auth:changePassword', {
    currentPassword: 'TempPass177',
    newPassword: 'MyOwnPass177'
  });
  check('change to own password', changed.success !== false,
    JSON.stringify(changed));
  const after = await call('settings:getAll');
  check('operation allowed after change',
    after.success !== false && typeof after === 'object',
    JSON.stringify(after).slice(0, 120));

  // حجر بلا صلاحيات مخزون: سحب كل صلاحيات الأدوية/الجرد
  db.prepare(
    'UPDATE users SET permissions_override = ? WHERE id = ?'
  ).run(JSON.stringify({
    add: [],
    remove: ['medicines:view', 'medicines:add',
      'medicines:price', 'medicines:delete',
      'medicines:archive', 'inventory:adjust']
  }), created.id);
  const found = await call('batches:find', { query: 'B177-1' });
  check('find batch without medicines view',
    Array.isArray(found) && found.length === 1 &&
    !('purchase_price' in found[0]),
    JSON.stringify(found).slice(0, 200));
  const recalled = await call('batches:recall', {
    batchId: found[0].id, reason: 'سحب شركة 177'
  });
  check('recall without medicines view',
    recalled.success !== false, JSON.stringify(recalled));
  const guide = await call('guide:open');
  check('guide opens for cashier',
    guide.success !== false, JSON.stringify(guide));

  // إعادة تعيين المالك ترفع الراية من جديد
  await call('auth:logout');
  await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  const reset = await call('users:resetPassword', {
    id: created.id, newPassword: 'ResetTemp177'
  });
  check('owner reset', reset.success !== false,
    JSON.stringify(reset));
  await call('auth:logout');
  const cashier2 = await call('auth:login',
    { username: 'cashier177', password: 'ResetTemp177' });
  check('reset raises temp flag again',
    cashier2.must_change_password === true,
    JSON.stringify(cashier2));
  const blocked2 = await call('settings:getAll');
  check('blocked again after reset',
    blocked2.success === false, JSON.stringify(blocked2));
  const changed2 = await call('auth:changePassword', {
    currentPassword: 'ResetTemp177',
    newPassword: 'SecondOwn177'
  });
  check('second change works', changed2.success !== false,
    JSON.stringify(changed2));

  console.log('phase177 round 1539: ' + checks +
    ' checks, ' + failures + ' failures');
  if (failures > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
