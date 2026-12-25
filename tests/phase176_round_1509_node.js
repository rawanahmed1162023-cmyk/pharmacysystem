'use strict';
// المرحلة 176: جولة 2026-12-25 15:09 — توأم اسم بفرق
// ترقيم/مسافة، تكرار بيع سابق بتنبيه وتأكيد، بحث طلبات
// بالباركود وسقف عرض، محاولة بعد الالتزام، ترحيل نسخة
// قديمة بلا created_by، نقل ملكية 750 و--expires.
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase176-'));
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
    getVersion: () => 'phase176-test',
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
const key = (label) => 'phase176-' + label + '-' + (++keySeq);

async function main() {
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const indexJs = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
  const seller = fs.readFileSync(
    path.join(REPO, 'SELLER_GUIDE.md'), 'utf8');
  const userGuide = fs.readFileSync(
    path.join(REPO, 'USER_GUIDE.md'), 'utf8');
  const gitignore = fs.readFileSync(
    path.join(REPO, '.gitignore'), 'utf8');

  // وثائق نقل الملكية 750 + حدود صادقة
  check('seller transfer fee 750', seller.includes('750 جنيهًا'));
  check('seller support continues',
    seller.includes('الدعم الباقي يكمل'));
  check('seller no technical revocation promise',
    seller.includes('لا إلغاء تقنيًا'));
  check('user transfer fee 750', userGuide.includes('750 جنيهًا'));
  check('gitignore blocks pem/db/dist',
    gitignore.includes('*.pem') && gitignore.includes('*.db') &&
    gitignore.includes('dist/'));
  // ذاكرة المحاولة بعد الالتزام لا داخله
  const attemptFn = indexJs.slice(
    indexJs.indexOf('function executeDurableAttempt'),
    indexJs.indexOf('function rememberAttempt'));
  check('rememberAttempt after transaction',
    attemptFn.indexOf('rememberAttempt(attempt, result)') >
      attemptFn.indexOf('})();'));
  // بحث طلبات بالباركود + سقف عرض
  check('requests barcode search',
    html.includes('barcodeSearch') &&
    html.includes('امسح الباركود'));
  check('requests options capped',
    html.includes('matches.slice(0, 100)'));

  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false,
    JSON.stringify(login));
  await call('treasury:addManual', {
    direction: 'in', amount: 100000,
    notes: 'عهدة اختبار 176', attempt_key: key('float')
  });
  const supplier = await call('suppliers:add', {
    name: 'مورد 176', phone: '0100176', attempt_key: key('sup')
  });
  check('supplier', !!supplier.id, JSON.stringify(supplier));

  // توأم الاسم بفرق ترقيم/لصق رقم يُرفض أو يُنبَّه
  const medA = await call('medicines:add', {
    name: 'Panadol Extra 750 mg', barcode: 'P176-A',
    selling_price: 50, min_stock: 0, attempt_key: key('medA')
  });
  check('medicine 750 mg', !!medA.id, JSON.stringify(medA));
  const twin = await call('medicines:add', {
    name: 'Panadol Extra 750mg', barcode: 'P176-B',
    selling_price: 41, min_stock: 0, attempt_key: key('twin')
  });
  check('punctuation twin not silent',
    twin.success === false || !twin.id ||
      /مكرر|موجود|مشابه|تأكيد/.test(JSON.stringify(twin)),
    JSON.stringify(twin));
  const twin2 = await call('medicines:add', {
    name: 'Panadol-Extra 750-mg.', barcode: 'P176-C',
    selling_price: 41, min_stock: 0, attempt_key: key('twin2')
  });
  check('dash/dot twin not silent',
    twin2.success === false || !twin2.id ||
      /مكرر|موجود|مشابه|تأكيد/.test(JSON.stringify(twin2)),
    JSON.stringify(twin2));
  // 2.5 لا يندمج مع 25
  const med25 = await call('medicines:add', {
    name: 'Concor 2.5 mg', barcode: 'P176-D',
    selling_price: 60, min_stock: 0, attempt_key: key('med25')
  });
  const med250 = await call('medicines:add', {
    name: 'Concor 25 mg', barcode: 'P176-E',
    selling_price: 90, min_stock: 0, attempt_key: key('med250')
  });
  check('2.5 and 25 distinct',
    !!med25.id && !!med250.id && med25.id !== med250.id,
    JSON.stringify({ med25, med250 }));
  const medComma = await call('medicines:add', {
    name: 'Concor 2,5mg', barcode: 'P176-F',
    selling_price: 60, min_stock: 0, attempt_key: key('comma')
  });
  check('decimal comma twin not silent',
    medComma.success === false || !medComma.id ||
      /مكرر|موجود|مشابه|تأكيد/.test(JSON.stringify(medComma)),
    JSON.stringify(medComma));

  // شراء ثم بيع سابق وتكراره
  const bought = await call('purchases:complete', {
    supplierId: supplier.id,
    items: [{
      medicineId: medA.id, quantity: 100, bonusQuantity: 0,
      batchNumber: 'B176-1', expiryDate: '2028-06-01',
      purchasePrice: 30, sellingPrice: 50
    }],
    notes: '', invoiceNumber: 'P176-1', paidNow: 0,
    paymentMethod: 'cash', attempt_key: key('buy')
  });
  check('purchase 100', bought.success !== false,
    JSON.stringify(bought));
  const yesterday = new Date(Date.now() - 86400e3);
  const yStr = yesterday.getFullYear() + '-' +
    String(yesterday.getMonth() + 1).padStart(2, '0') + '-' +
    String(yesterday.getDate()).padStart(2, '0');
  const backdatedPayload = {
    items: [{ id: medA.id, quantity: 10, unit: 'box' }],
    paidCash: 500,
    backdated: {
      saleDate: yStr, reason: 'فاتورة منسية 176',
      moneyLocation: 'today_drawer'
    }
  };
  const first = await call('sales:complete', {
    ...backdatedPayload, attempt_key: key('bd1')
  });
  check('first backdated sale', !!first.saleId,
    JSON.stringify(first));
  const stockAfterFirst = one(
    'SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
    'WHERE medicine_id = ?', medA.id).q;
  eq('stock 90 after first', stockAfterFirst, 90);
  const duplicate = await call('sales:complete', {
    ...backdatedPayload, attempt_key: key('bd2')
  });
  check('duplicate backdated blocked with marker',
    duplicate.success === false &&
      duplicate.message.includes('BACKDATED_DUPLICATE:') &&
      duplicate.message.includes(String(first.saleId)),
    JSON.stringify(duplicate));
  eq('stock still 90 after blocked duplicate',
    one('SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
      'WHERE medicine_id = ?', medA.id).q, 90);
  const confirmed = await call('sales:complete', {
    ...backdatedPayload,
    confirmDuplicateBackdated: true,
    attempt_key: key('bd3')
  });
  check('confirmed second backdated passes', !!confirmed.saleId,
    JSON.stringify(confirmed));
  eq('stock 80 after confirmed second',
    one('SELECT COALESCE(SUM(quantity),0) AS q FROM batches ' +
      'WHERE medicine_id = ?', medA.id).q, 80);
  // كمية مختلفة ليست تكرارًا
  const different = await call('sales:complete', {
    items: [{ id: medA.id, quantity: 3, unit: 'box' }],
    paidCash: 150,
    backdated: {
      saleDate: yStr, reason: 'فاتورة أخرى 176',
      moneyLocation: 'today_drawer'
    },
    attempt_key: key('bd4')
  });
  check('different quantity not blocked', !!different.saleId,
    JSON.stringify(different));

  // ترحيل نسخة قديمة: cashbox بلا created_by + مصروف قديم
  const Database2 = require('better-sqlite3');
  const oldDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'phase176-old-'));
  const oldDbPath = path.join(oldDir, 'pharmacy.db');
  const oldDb = new Database2(oldDbPath);
  oldDb.exec(`
    CREATE TABLE expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL, amount REAL NOT NULL,
      category TEXT NOT NULL, notes TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE cashbox_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      direction TEXT NOT NULL, source TEXT NOT NULL,
      reference_id INTEGER, amount REAL NOT NULL,
      notes TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    INSERT INTO expenses (title, amount, category)
      VALUES ('مصروف قديم', 200, 'عام');
    INSERT INTO cashbox_transactions
      (direction, source, reference_id, amount)
      VALUES ('out', 'expense', 1, 200);
  `);
  oldDb.close();
  const { execFileSync } = require('child_process');
  const databaseJs = fs.readFileSync(
    path.join(REPO, 'database.js'), 'utf8');
  check('created_by ensured before expense fill',
    databaseJs.indexOf('cashboxColumnsEarly') <
      databaseJs.indexOf('INSERT INTO expense_movements') &&
    databaseJs.indexOf('cashboxColumnsEarly') > 0);

  // مولّد الترخيص --expires يحفظ التاريخ حرفيًا
  const crypto2 = require('crypto');
  const { privateKey, publicKey } =
    crypto2.generateKeyPairSync('ed25519');
  const keyDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'phase176-key-'));
  const keyPath = path.join(keyDir, 'private-key.pem');
  fs.writeFileSync(keyPath, privateKey.export(
    { type: 'pkcs8', format: 'pem' }));
  const future = new Date(Date.now() + 100 * 86400e3);
  const fStr = future.getFullYear() + '-' +
    String(future.getMonth() + 1).padStart(2, '0') + '-' +
    String(future.getDate()).padStart(2, '0');
  const token = execFileSync(process.execPath, [
    path.join(REPO, 'tools/license-generator/generate-license.js'),
    'AAAAABBBBBCCCCCDDDDD', 'مالك جديد 176',
    '--expires', fStr
  ], {
    encoding: 'utf8',
    env: { ...process.env, LICENSE_PRIVATE_KEY_PATH: keyPath }
  }).trim();
  const payload = JSON.parse(Buffer.from(
    token.split('.')[0], 'base64url').toString('utf8'));
  check('expires date preserved',
    payload.expiresAt.slice(0, 10) >= fStr &&
    payload.name === 'مالك جديد 176',
    JSON.stringify(payload));
  check('signature valid', crypto2.verify(
    null, Buffer.from(token.split('.')[0], 'utf8'), publicKey,
    Buffer.from(token.split('.')[1], 'base64url')));
  let pastRejected = false;
  try {
    execFileSync(process.execPath, [
      path.join(REPO,
        'tools/license-generator/generate-license.js'),
      'AAAAABBBBBCCCCCDDDDD', 'مالك 176',
      '--expires', '2020-01-01'
    ], {
      encoding: 'utf8',
      env: { ...process.env, LICENSE_PRIVATE_KEY_PATH: keyPath }
    });
  } catch (error) { pastRejected = true; }
  check('past expires rejected', pastRejected);

  // بوابة أخيرة: فاصل آلاف، أصلية عادية، كمية سالبة
  const med1000 = await call('medicines:add', {
    name: 'Calcium 1000 mg', barcode: 'P176-G',
    selling_price: 80, min_stock: 0, attempt_key: key('ca1000')
  });
  const med1000Twin = await call('medicines:add', {
    name: 'Calcium 1,000 mg', barcode: 'P176-H',
    selling_price: 70, min_stock: 0, attempt_key: key('caTwin')
  });
  check('thousands comma twin not silent',
    !!med1000.id && (med1000Twin.success === false ||
      !med1000Twin.id ||
      /مكرر|موجود|مشابه|تأكيد/.test(
        JSON.stringify(med1000Twin))),
    JSON.stringify(med1000Twin));
  const med1 = await call('medicines:add', {
    name: 'Calcium 1.000 mg', barcode: 'P176-I',
    selling_price: 20, min_stock: 0, attempt_key: key('ca1')
  });
  check('1.000 distinct from 1000', !!med1.id,
    JSON.stringify(med1));
  const medArabicDecimal = await call('medicines:add', {
    name: 'Concor ٢٫٥ mg', barcode: 'P176-J',
    selling_price: 60, min_stock: 0,
    attempt_key: key('arabicDecimal')
  });
  check('arabic decimal twin of 2.5 not silent',
    medArabicDecimal.success === false ||
      !medArabicDecimal.id ||
      /مكرر|موجود|مشابه|تأكيد/.test(
        JSON.stringify(medArabicDecimal)),
    JSON.stringify(medArabicDecimal));
  check('quantity parse keeps sign and comma',
    html.includes('parseQuantityInput(delivered)') &&
    html.includes('parseQuantityInput(quantityText)') &&
    !html.includes('Number(normalizeArabic('));
  const ordinary = await call('sales:complete', {
    items: [{ id: medA.id, quantity: 2, unit: 'box' }],
    paidCash: 100, attempt_key: key('ordinary')
  });
  check('ordinary sale', !!ordinary.saleId,
    JSON.stringify(ordinary));
  db.prepare(
    "UPDATE sales SET created_at = datetime('now', " +
    "'localtime', '-1 day') WHERE id = ?"
  ).run(ordinary.saleId);
  const dupOfOrdinary = await call('sales:complete', {
    items: [{ id: medA.id, quantity: 2, unit: 'box' }],
    paidCash: 100,
    backdated: {
      saleDate: yStr, reason: 'نسخة ورقية 176',
      moneyLocation: 'today_drawer'
    },
    attempt_key: key('dupOrdinary')
  });
  check('duplicate of ordinary sale blocked',
    dupOfOrdinary.success === false &&
      dupOfOrdinary.message.includes('BACKDATED_DUPLICATE:'),
    JSON.stringify(dupOfOrdinary));

  // ملحوظة روشتة بلا عرض عملاء + قافل فعلي لا صاحب فترة
  check('prescription note gate in getAll',
    indexJs.includes("'customers:prescription-note'\n  ]);") ||
    indexJs.includes('canSeePrescriptionNote'));
  check('notes unmasked for note permission only',
    indexJs.includes('if (!canSeePrescriptionNote)'));
  check('closed_by_name from audit',
    (indexJs.match(/closed_by_name/g) || []).length >= 3 &&
    html.includes('closed_by_name'));

  console.log('phase176 round 1509: ' + checks +
    ' checks, ' + failures + ' failures');
  if (failures > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
