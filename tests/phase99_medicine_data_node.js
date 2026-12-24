'use strict';
// المرحلة 99 (2.19.28): دفعة بيانات الدواء — معالجات حقيقية
// بالمعالجات الحقيقية من index.js على قاعدة database.js الحقيقية.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function expectThrow(name, fn, part) {
  try { fn(); } catch (error) {
    check(name, !part || String(error.message).includes(part),
      error.message);
    return error;
  }
  check(name, false, 'no error thrown');
  return null;
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase99-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
let dialogSavePath = null;
let dialogOpenPath = null;
let messageBoxResponse = 0;
let lastMessageBox = null;
const dialog = {
  showSaveDialog: async () => (dialogSavePath
    ? { canceled: false, filePath: dialogSavePath }
    : { canceled: true }),
  showOpenDialog: async () => (dialogOpenPath
    ? { canceled: false, filePaths: [dialogOpenPath] }
    : { canceled: true, filePaths: [] }),
  showMessageBox: async (win, options) => {
    lastMessageBox = options;
    return { response: messageBoxResponse };
  }
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.14.11-test',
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
const { buildXlsx, parseXlsx, parseXlsxRows } = require(path.join(REPO, 'xlsx.js'));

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
  '\n;__exports.hashPassword = hashPassword;' +
  '\n;__exports.inspectDatabaseFile = inspectDatabaseFile;' +
  '\n;__exports.collectExportTables = collectExportTables;' +
  '\n;__exports.collectExportTablesChunked =' +
  ' collectExportTablesChunked;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-96')).lastInsertRowid);
__exports.setUser({
  id: ownerId, username: 'owner', display_name: 'المالك',
  startedAt: new Date().toISOString()
});
call('settings:update', { pharmacy_name: 'صيدلية الاختبار 99' });

const supplierId = call('suppliers:add', { name: 'مورد 99' }).id;
const dayMs = 86400000;
const isoDay = (offset) =>
  new Date(Date.now() + offset * dayMs).toISOString().slice(0, 10);
const nearExpiry = isoDay(10);
const farExpiry = isoDay(700);
const medRow = (id) => one('SELECT * FROM medicines WHERE id = ?', id);
const screenMed = (id) => call('medicines:getAll', { includeArchived: true })
  .find((m) => m.id === id);
const exportPurchasePrice = (id) => {
  const table = __exports.collectExportTables(db)
    .find((t) => t.name === 'medicines');
  const idIdx = table.columns.indexOf('id');
  const priceIdx = table.columns.indexOf('purchase_price');
  const row = table.rows.find((r) => r[idIdx] === id);
  return row ? row[priceIdx] : undefined;
};
const auditText = (action, entityId) => {
  const row = one(
    'SELECT details FROM audit_log WHERE action = ? AND entity_id = ? ' +
    'ORDER BY id DESC LIMIT 1', action, entityId);
  return row ? row.details : '';
};
const buy = (medicineId, quantity, purchasePrice, sellingPrice,
    expiryDate, invoice) => call('purchases:complete', {
  supplierId, invoiceNumber: invoice,
  items: [{
    medicineId, batchNumber: 'B-' + invoice, quantity,
    purchasePrice, sellingPrice, expiryDate
  }]
});

// ===== 1) سعر شراء واحد صادق: 50 مستورد ثم 200 علبة × 80 =====
{
  const imp = call('medicines:import', [{
    name: 'Price Truth 99', barcode: '99001', selling_price: 120,
    purchase_price: 50, min_stock: 5, source_row: 2
  }]);
  check('1 import inserted', imp.inserted === 1, JSON.stringify(imp));
  const id = one("SELECT id FROM medicines WHERE name = 'Price Truth 99'").id;
  check('1 before purchase screen shows stored 50',
    screenMed(id).purchase_price === 50, String(screenMed(id).purchase_price));
  check('1 before purchase export shows stored 50',
    exportPurchasePrice(id) === 50, String(exportPurchasePrice(id)));
  buy(id, 200, 80, 120, farExpiry, 'P99-PRICE');
  check('1 after 200x80 screen shows last purchase 80',
    screenMed(id).purchase_price === 80, String(screenMed(id).purchase_price));
  check('1 after 200x80 export shows 80 not stored 50',
    exportPurchasePrice(id) === 80, String(exportPurchasePrice(id)));
  check('1 stored column untouched by purchase (still 50)',
    medRow(id).purchase_price === 50, String(medRow(id).purchase_price));
  // إعادة استيراد القيمة المصدّرة في قاعدة جديدة تعبّئ 80 لا 50:
  // فاتورة 200 علبة بسعرها 16,000 لا 10,000 (فرق 6,000).
  const reimport = call('medicines:import', [{
    name: 'Price Truth Copy 99', barcode: '99002', selling_price: 120,
    purchase_price: exportPurchasePrice(id), min_stock: 5, source_row: 2
  }]);
  const copyId = one(
    "SELECT id FROM medicines WHERE name = 'Price Truth Copy 99'").id;
  check('1 reimported exported price fills 80 (200 boxes = 16000)',
    reimport.inserted === 1 && medRow(copyId).purchase_price === 80 &&
    medRow(copyId).purchase_price * 200 === 16000,
    JSON.stringify(reimport));
  // آخر شراء موجب: بند صفر أحدث (بيانات قديمة) لا يخفي 80.
  const pur = one('SELECT id FROM purchases ORDER BY id DESC LIMIT 1').id;
  const batch = one(
    'SELECT id FROM batches WHERE medicine_id = ? LIMIT 1', id).id;
  db.prepare(
    'INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, ' +
    'quantity, purchase_price, selling_price, expiry_date) ' +
    'VALUES (?, ?, ?, 1, 0, 120, ?)').run(pur, id, batch, farExpiry);
  check('1 newer zero purchase item does not hide last positive 80',
    screenMed(id).purchase_price === 80 &&
    exportPurchasePrice(id) === 80,
    screenMed(id).purchase_price + '/' + exportPurchasePrice(id));
  // شراء أحدث بسعر آخر يفوز على الكل.
  buy(id, 10, 85.25, 120, farExpiry, 'P99-PRICE2');
  check('1 newest positive purchase 85.25 wins screen and export',
    screenMed(id).purchase_price === 85.25 &&
    exportPurchasePrice(id) === 85.25,
    screenMed(id).purchase_price + '/' + exportPurchasePrice(id));
}
{
  // بلا شراء فعلي: المخزن الموجب؛ وبلا شيء: فارغ لا صفر.
  call('medicines:import', [{
    name: 'Stored Only 99', barcode: '99003', selling_price: 60,
    purchase_price: 33.5, min_stock: 0, source_row: 2
  }]);
  const storedId = one(
    "SELECT id FROM medicines WHERE name = 'Stored Only 99'").id;
  check('1 stored positive only: screen and export 33.5',
    screenMed(storedId).purchase_price === 33.5 &&
    exportPurchasePrice(storedId) === 33.5);
  const bareId = call('medicines:add', {
    name: 'Bare No Price 99', selling_price: 60, min_stock: 0
  }).id;
  check('1 no purchase no stored: screen null not zero',
    screenMed(bareId).purchase_price === null,
    String(screenMed(bareId).purchase_price));
  check('1 no purchase no stored: export null not zero',
    exportPurchasePrice(bareId) === null,
    String(exportPurchasePrice(bareId)));
}

// ===== 2) هوية فارغة: باركود علامات واسم يفرغ بعد التطبيع =====
{
  const dash1 = call('medicines:add', {
    name: 'Dash Barcode One 99', barcode: '-', selling_price: 40,
    min_stock: 0
  }).id;
  const dash2 = call('medicines:add', {
    name: 'Dash Barcode Two 99', barcode: '--', selling_price: 41,
    min_stock: 0, arabic_name: 'ـ'
  }).id;
  check('2 manual dash barcodes stored empty, both created',
    medRow(dash1).barcode === null && medRow(dash2).barcode === null);
  check('2 arabic name tatweel-only stored empty',
    medRow(dash2).arabic_name === null, String(medRow(dash2).arabic_name));
  call('medicines:update', {
    id: dash1, name: 'Dash Barcode One 99', barcode: '---',
    selling_price: 40, min_stock: 0
  });
  check('2 update barcode to dashes stored empty',
    medRow(dash1).barcode === null);
  expectThrow('2 manual tatweel-only name refused', () =>
    call('medicines:add', {
      name: 'ـ', selling_price: 40, min_stock: 0
    }), 'علامات بس');
  expectThrow('2 rename to tatweel-only refused', () =>
    call('medicines:update', {
      id: dash1, name: 'ـــ', selling_price: 40, min_stock: 0
    }), 'علامات بس');
  check('2 refused rename left name intact',
    medRow(dash1).name === 'Dash Barcode One 99');
  // الاسم العربي قديم/جديد في تدقيق التعديل.
  call('medicines:update', {
    id: dash1, name: 'Dash Barcode One 99', barcode: null,
    arabic_name: 'داش واحد', selling_price: 40, min_stock: 0
  });
  call('medicines:update', {
    id: dash1, name: 'Dash Barcode One 99', barcode: null,
    arabic_name: 'داش الأول', selling_price: 40, min_stock: 0
  });
  const audit = auditText('medicine_update', dash1);
  check('2 update audit carries arabic name old and new',
    audit.includes('الاسم العربي «داش واحد» ← «داش الأول»'), audit);

  // ملف: صفان «-» وصف اسم «ـ» وبقية صحيحة تكمل.
  const file = call('medicines:import', [
    { name: 'File Dash A 99', barcode: '-', selling_price: 30,
      min_stock: 0, source_row: 2 },
    { name: 'File Dash B 99', barcode: '-', selling_price: 31,
      min_stock: 0, source_row: 3 },
    { name: 'ـ', barcode: '99010', selling_price: 32,
      min_stock: 0, source_row: 4 },
    { name: 'File Good C 99', barcode: '--', selling_price: 33,
      min_stock: 0, source_row: 5 },
    { name: 'File Good D 99', barcode: '99011', selling_price: 34,
      min_stock: 0, source_row: 6 }
  ]);
  check('2 import dash rows inserted, tatweel row error, rest continue',
    file.inserted === 4 && file.errors.length === 1 &&
    file.errors[0].row === 4 &&
    file.errors[0].reason.includes('علامات بس'),
    JSON.stringify(file));
  const dashRows = db.prepare(
    "SELECT name, barcode FROM medicines WHERE name LIKE 'File % 99' " +
    'ORDER BY name').all();
  check('2 imported dash barcodes all stored empty',
    dashRows.length === 4 &&
    dashRows.filter((r) => r.barcode === null).length === 3 &&
    dashRows.find((r) => r.name === 'File Good D 99').barcode === '99011',
    JSON.stringify(dashRows));
}

// ===== 3) لا حذف فوق طلب عميل معلق =====
{
  const id = call('medicines:add', {
    name: 'Pending Request Med 99', selling_price: 50, min_stock: 0
  }).id;
  const req1 = call('requests:add', {
    customerName: 'عميل أول 99', phone: '01009900001',
    medicineId: id, quantity: 1
  }).id;
  const req2 = call('requests:add', {
    customerName: 'عميل تاني 99', phone: '01009900002',
    medicineId: id, quantity: 2
  }).id;
  expectThrow('3 delete with 2 pending requests refused with count', () =>
    call('medicines:delete', id), '2 طلب عميل معلق');
  check('3 medicine and requests intact after refused delete',
    Boolean(medRow(id)) &&
    one('SELECT COUNT(*) AS c FROM customer_requests ' +
      "WHERE medicine_id = ? AND status = 'pending'", id).c === 2);
  call('requests:setStatus', { id: req1, status: 'cancelled' });
  expectThrow('3 one pending left still blocks delete', () =>
    call('medicines:delete', id), '1 طلب عميل معلق');
  call('requests:setStatus', { id: req2, status: 'fulfilled' });
  const deleted = call('medicines:delete', id);
  check('3 delete allowed once no pending request remains',
    deleted.success === true && !medRow(id));
}

// ===== 4) أرشفة ظاهرة القيمة + تنبيه صلاحية المؤرشف =====
{
  const id = call('medicines:add', {
    name: 'Archive Value 99', barcode: '99020', selling_price: 120,
    min_stock: 0
  }).id;
  buy(id, 150, 80, 120, nearExpiry, 'P99-ARCH');
  const info = call('medicines:archiveInfo', id);
  check('4 archive info 150 locked value 12000',
    info.locked_boxes === 150 && info.opened_strips === 0 &&
    info.purchase_value === 12000, JSON.stringify(info));
  const archived = call('medicines:setArchived', { id, archived: true });
  check('4 archive result carries qty and value',
    archived.locked_boxes === 150 && archived.purchase_value === 12000,
    JSON.stringify(archived));
  const audit = auditText('medicine_archive', id);
  check('4 archive audit name qty value 150x80=12000.00',
    audit.includes('Archive Value 99') && audit.includes('150 علبة مقفلة') &&
    audit.includes('12000.00 جنيه'), audit);
  const row = screenMed(id);
  check('4 archived near-expiry stock still in alert data marked',
    row.is_archived === 1 && row.quantity === 150 &&
    row.expiry_date === nearExpiry, JSON.stringify(row));
  // دالة تنبيه الواجهة نفسها على صف المؤرشف.
  const expiryFn = sliceBetween(INDEX_HTML,
    'function medicineIsExpiryAlert', 'let medicineListLimit');
  const ui = eval(expiryFn + ';({ medicineIsExpiryAlert })');
  check('4 UI expiry alert true for archived stocked med',
    ui.medicineIsExpiryAlert(row, isoDay(0), isoDay(30)) === true);
  check('4 UI home badge includes archived marked',
    INDEX_HTML.includes('includeArchived: true') &&
    INDEX_HTML.includes('مؤرشف') &&
    INDEX_HTML.includes("filter === 'expiry'"));
  const unarchived = call('medicines:setArchived', { id, archived: false });
  check('4 unarchive audited with name qty value',
    unarchived.purchase_value === 12000 &&
    auditText('medicine_unarchive', id).includes('12000.00 جنيه'),
    auditText('medicine_unarchive', id));
}
{
  // قيمة المفتوح: 10 علب ×60، بيع شريط من 3 => مقفل 9 (540)
  // + شريطان مفتوحان (40) = 580.
  const id = call('medicines:add', {
    name: 'Archive Opened 99', barcode: '99021', selling_price: 90,
    min_stock: 0, strips_per_box: 3
  }).id;
  buy(id, 10, 60, 90, farExpiry, 'P99-ARCH2');
  call('sales:complete', { items: [{ id, quantity: 1, unit: 'strip' }] });
  const info = call('medicines:archiveInfo', id);
  check('4 archive info locked 9 + opened 2 strips value 580',
    info.locked_boxes === 9 && info.opened_strips === 2 &&
    info.purchase_value === 580, JSON.stringify(info));
  call('medicines:setArchived', { id, archived: true });
  const audit = auditText('medicine_archive', id);
  check('4 archive audit opened strips and 580.00',
    audit.includes('2 شريط مفتوح') && audit.includes('580.00 جنيه'), audit);
  call('medicines:setArchived', { id, archived: false });
}
{
  // برشامات مفتوحة: 5 علب ×50، بيع 3 برشامات من 20 =>
  // مقفل 4 (200) + 17 برشامة (42.50) = 242.50.
  const id = call('medicines:add', {
    name: 'Archive Tablets 99', barcode: '99022', selling_price: 100,
    min_stock: 0, strips_per_box: 2, tablets_per_box: 20
  }).id;
  buy(id, 5, 50, 100, farExpiry, 'P99-ARCH3');
  call('sales:complete', { items: [{ id, quantity: 3, unit: 'tablet' }] });
  const info = call('medicines:archiveInfo', id);
  check('4 archive info locked 4 + opened 17 tablets value 242.50',
    info.locked_boxes === 4 && info.opened_tablets === 17 &&
    info.purchase_value === 242.5, JSON.stringify(info));
}

// ===== 5) تعريف تعبئة أول مرة =====
{
  const imp = call('medicines:import', [{
    name: 'First Define 99', barcode: '99030', selling_price: 90,
    purchase_price: 30, min_stock: 0, source_row: 2
  }]);
  const id = one("SELECT id FROM medicines WHERE name = 'First Define 99'").id;
  check('5 imported without packaging definition',
    imp.inserted === 1 && medRow(id).strips_per_box === null);
  buy(id, 100, 30, 90, farExpiry, 'P99-DEF');
  const boxSale1 = call('sales:complete', {
    items: [{ id, quantity: 2, unit: 'box' }]
  });
  call('sales:complete', { items: [{ id, quantity: 1, unit: 'box' }] });
  check('5 setup locked 97 after selling 3 boxes undefined',
    screenMed(id).quantity === 97, String(screenMed(id).quantity));
  call('medicines:update', {
    id, name: 'First Define 99', barcode: '99030', selling_price: 90,
    min_stock: 0, strips_per_box: 3, tablets_per_box: 30
  });
  check('5 first definition allowed despite locked stock and box sales',
    medRow(id).strips_per_box === 3 && medRow(id).tablets_per_box === 30);
  check('5 first definition audited as first time',
    auditText('medicine_update', id).includes('تعريف الشريط أول مرة') &&
    auditText('medicine_update', id).includes('تعريف البرشامات أول مرة'),
    auditText('medicine_update', id));
  // مرتجع علبة بيعت قبل التعريف يعود علبة كاملة.
  const saleItem = one(
    'SELECT id FROM sale_items WHERE sale_id = ?', boxSale1.saleId);
  call('sales:return', {
    saleId: boxSale1.saleId,
    items: [{ saleItemId: saleItem.id, quantity: 1 }],
    reason: 'مرتجع علبة قبل التعريف 99'
  });
  check('5 pre-definition box return back as full box (98 locked)',
    screenMed(id).quantity === 98, String(screenMed(id).quantity));
  // بيع شريط ثم برشامات بالتعريف الجديد.
  const stripSale = call('sales:complete', {
    items: [{ id, quantity: 1, unit: 'strip' }]
  });
  const stripItem = one(
    'SELECT quantity, unit, unit_price FROM sale_items WHERE sale_id = ?',
    stripSale.saleId);
  check('5 strip sells at derived 30 after first definition',
    stripItem.unit_price === 30, JSON.stringify(stripItem));
  check('5 opened balance 20 tablets after one strip',
    screenMed(id).opened_tablets_quantity === 20 &&
    screenMed(id).quantity === 97,
    JSON.stringify(screenMed(id)));
  call('sales:complete', { items: [{ id, quantity: 5, unit: 'tablet' }] });
  check('5 tablets sell from opened balance (15 left)',
    screenMed(id).opened_tablets_quantity === 15);
  // تغيير تعريف قائم يبقى مقفلًا.
  expectThrow('5 changing existing definition with stock still refused', () =>
    call('medicines:update', {
      id, name: 'First Define 99', barcode: '99030', selling_price: 90,
      min_stock: 0, strips_per_box: 2, tablets_per_box: 30
    }), 'مخزون');
  expectThrow('5 removing existing definition with stock still refused', () =>
    call('medicines:update', {
      id, name: 'First Define 99', barcode: '99030', selling_price: 90,
      min_stock: 0, strips_per_box: null, tablets_per_box: null
    }), 'مخزون');
}
{
  // برشامات أول مرة بعد بيع شرائط لم تُرجَع: تُحبس حتى ترجع،
  // وإلا أحيا مرتجعها دفعة شرائط تُقرأ برشامات.
  const id = call('medicines:add', {
    name: 'Tablets Later 99', barcode: '99031', selling_price: 90,
    min_stock: 0, strips_per_box: 3
  }).id;
  buy(id, 10, 30, 90, farExpiry, 'P99-DEF2');
  // بيعان منفصلان (2 ثم 1): بيع 3 شرائط دفعة واحدة يُحلَّل
  // علبة كاملة فلا يصنع تخصيص فرط أصلًا.
  const stripSale = call('sales:complete', {
    items: [{ id, quantity: 2, unit: 'strip' }]
  });
  const stripSale2 = call('sales:complete', {
    items: [{ id, quantity: 1, unit: 'strip' }]
  });
  check('5 setup opened zero after selling whole box as strips',
    screenMed(id).opened_quantity === 0 && screenMed(id).quantity === 9);
  expectThrow('5 first tablets blocked by unreturned strip sales', () =>
    call('medicines:update', {
      id, name: 'Tablets Later 99', barcode: '99031', selling_price: 90,
      min_stock: 0, strips_per_box: 3, tablets_per_box: 30
    }), 'مبيعات فرط');
  const stripItem = one(
    'SELECT id FROM sale_items WHERE sale_id = ?', stripSale.saleId);
  const stripItem2 = one(
    'SELECT id FROM sale_items WHERE sale_id = ?', stripSale2.saleId);
  call('sales:return', {
    saleId: stripSale.saleId,
    items: [{ saleItemId: stripItem.id, quantity: 2 }],
    reason: 'إرجاع الشرائط كلها 99'
  });
  call('sales:return', {
    saleId: stripSale2.saleId,
    items: [{ saleItemId: stripItem2.id, quantity: 1 }],
    reason: 'إرجاع الشريط الأخير 99'
  });
  const lot = one(
    'SELECT id, strips_remaining FROM opened_stock WHERE medicine_id = ?',
    id);
  check('5 returned strips revive opened lot (3 strips)',
    lot.strips_remaining === 3, JSON.stringify(lot));
  expectThrow('5 first tablets blocked while opened balance remains', () =>
    call('medicines:update', {
      id, name: 'Tablets Later 99', barcode: '99031', selling_price: 90,
      min_stock: 0, strips_per_box: 3, tablets_per_box: 30
    }), 'مخزون');
  call('inventory:adjust', {
    openedId: lot.id, countedQuantity: 0,
    expectedSystemQuantity: lot.strips_remaining,
    reason: 'تصفية رصيد مفتوح لتعريف البرشامات 99'
  });
  call('medicines:update', {
    id, name: 'Tablets Later 99', barcode: '99031', selling_price: 90,
    min_stock: 0, strips_per_box: 3, tablets_per_box: 30
  });
  check('5 first tablets allowed with locked stock once opened cleared',
    medRow(id).tablets_per_box === 30 && screenMed(id).quantity === 9);
}
{
  // رصيد مفتوح قديم بلا تعريف يحبس التعريف أول مرة.
  const id = call('medicines:add', {
    name: 'Legacy Opened 99', selling_price: 90, min_stock: 0
  }).id;
  buy(id, 5, 30, 90, farExpiry, 'P99-DEF3');
  const batchId = one(
    'SELECT id FROM batches WHERE medicine_id = ?', id).id;
  db.prepare(
    'INSERT INTO opened_stock (medicine_id, source_batch_id, ' +
    'expiry_date, strips_total, strips_remaining, box_cost_cents) ' +
    'VALUES (?, ?, ?, 3, 2, 3000)').run(id, batchId, farExpiry);
  expectThrow('5 first definition blocked by legacy opened balance', () =>
    call('medicines:update', {
      id, name: 'Legacy Opened 99', selling_price: 90,
      min_stock: 0, strips_per_box: 3
    }), 'مخزون');
}

// ===== 6) حد أدنى افتراضي واحد =====
{
  call('settings:update', { low_stock_default: '7' });
  const manualId = call('medicines:add', {
    name: 'Default Min Manual 99', selling_price: 50
  }).id;
  check('6 manual add without min_stock uses setting 7',
    medRow(manualId).min_stock === 7, String(medRow(manualId).min_stock));
  const explicitId = call('medicines:add', {
    name: 'Explicit Min Manual 99', selling_price: 50, min_stock: 3
  }).id;
  check('6 explicit min_stock 3 kept over setting',
    medRow(explicitId).min_stock === 3);
  call('medicines:import', [{
    name: 'Default Min Import 99', selling_price: 50, source_row: 2
  }]);
  check('6 import without min_stock uses same setting 7',
    one("SELECT min_stock FROM medicines WHERE name = 'Default Min Import 99'")
      .min_stock === 7);
  call('settings:update', { low_stock_default: '0' });
  const zeroId = call('medicines:add', {
    name: 'Default Min Zero 99', selling_price: 50
  }).id;
  check('6 setting zero means manual default zero',
    medRow(zeroId).min_stock === 0);
  call('settings:update', { low_stock_default: '' });
  const fallbackId = call('medicines:add', {
    name: 'Default Min Fallback 99', selling_price: 50
  }).id;
  check('6 empty setting falls back to 10 manual',
    medRow(fallbackId).min_stock === 10);
  check('6 UI sync fills manual form from setting, guards edit',
    INDEX_HTML.includes('function syncMedMinStockDefault()') &&
    INDEX_HTML.includes('low_stock_default') &&
    INDEX_HTML.includes('!editingMedicineId'));
}

// ===== 7) صدق اسم الصلاحية =====
{
  const view = call('auth:getCurrentUser');
  check('7 medicines:add label says add/edit/import',
    view.permission_labels['medicines:add'] ===
      'إضافة/تعديل/استيراد الأدوية',
    JSON.stringify(view.permission_labels));
  check('7 UI label matches server label',
    INDEX_HTML.includes(
      "'medicines:add': 'إضافة/تعديل/استيراد الأدوية'"));
  check('7 screen column labelled last purchase price per box',
    INDEX_HTML.includes('<th>آخر سعر شراء للعلبة</th>'));
}

// ===== رحلة متصلة: استيراد→شراء→بيع علبة→تعريف→شريط→مرتجع→طلب→أرشفة/تصدير =====
{
  call('settings:update', { low_stock_default: '4' });
  const imp = call('medicines:import', [{
    name: 'Journey Med 99', barcode: '-', selling_price: 100,
    purchase_price: 40, source_row: 2
  }]);
  const id = one("SELECT id FROM medicines WHERE name = 'Journey Med 99'").id;
  check('journey import dash barcode empty, min from setting 4',
    imp.inserted === 1 && medRow(id).barcode === null &&
    medRow(id).min_stock === 4, JSON.stringify(imp));
  buy(id, 50, 64, 100, isoDay(20), 'P99-JOURNEY');
  check('journey screen and export last purchase 64 not imported 40',
    screenMed(id).purchase_price === 64 &&
    exportPurchasePrice(id) === 64);
  const boxSale = call('sales:complete', {
    items: [{ id, quantity: 3, unit: 'box' }]
  });
  const boxTotal = one(
    'SELECT total FROM sales WHERE id = ?', boxSale.saleId).total;
  check('journey sold 3 boxes for 300, locked 47',
    boxTotal === 300 && screenMed(id).quantity === 47);
  call('medicines:update', {
    id, name: 'Journey Med 99', barcode: null, selling_price: 100,
    min_stock: 4, strips_per_box: 4, tablets_per_box: 40
  });
  check('journey first definition after box sales allowed',
    medRow(id).strips_per_box === 4 && medRow(id).tablets_per_box === 40);
  const stripSale = call('sales:complete', {
    items: [{ id, quantity: 1, unit: 'strip' }]
  });
  const stripTotal = one(
    'SELECT total FROM sales WHERE id = ?', stripSale.saleId).total;
  check('journey strip sells 25, locked 46, opened 30 tablets',
    stripTotal === 25 && screenMed(id).quantity === 46 &&
    screenMed(id).opened_tablets_quantity === 30,
    stripTotal + '/' + JSON.stringify(screenMed(id)));
  const boxItem = one(
    'SELECT id FROM sale_items WHERE sale_id = ?', boxSale.saleId);
  call('sales:return', {
    saleId: boxSale.saleId,
    items: [{ saleItemId: boxItem.id, quantity: 1 }],
    reason: 'مرتجع رحلة 99'
  });
  check('journey pre-definition box return: locked back to 47',
    screenMed(id).quantity === 47);
  const req = call('requests:add', {
    customerName: 'عميل الرحلة 99', phone: '01009900009',
    medicineId: id, quantity: 2
  }).id;
  expectThrow('journey delete blocked by pending request', () =>
    call('medicines:delete', id), '1 طلب عميل معلق');
  const info = call('medicines:archiveInfo', id);
  // مقفل 47×64=3008 + مفتوح 30 برشامة من علبة 64/40=48 => 3056
  check('journey archive info 47 locked + 30 tablets = 3056',
    info.locked_boxes === 47 && info.opened_tablets === 30 &&
    info.purchase_value === 3056, JSON.stringify(info));
  call('medicines:setArchived', { id, archived: true });
  const audit = auditText('medicine_archive', id);
  check('journey archive audit carries 3056.00',
    audit.includes('3056.00 جنيه') &&
    audit.includes('30 برشامة مفتوحة'), audit);
  check('journey archived near-expiry still alert-visible',
    screenMed(id).is_archived === 1 &&
    screenMed(id).expiry_date === isoDay(20));
  check('journey export still last purchase 64 while archived',
    exportPurchasePrice(id) === 64);
  call('medicines:setArchived', { id, archived: false });
  call('requests:setStatus', { id: req, status: 'fulfilled' });
  const tabletSale = call('sales:complete', {
    items: [{ id, quantity: 2, unit: 'tablet' }]
  });
  const tabletTotal = one(
    'SELECT total FROM sales WHERE id = ?', tabletSale.saleId).total;
  check('journey 2 tablets sell for 5 after unarchive',
    tabletTotal === 5 && screenMed(id).opened_tablets_quantity === 28,
    String(tabletTotal));
}

// ===== 8) رجوع كريم: تطويل الباركود واسم علامات بس =====
{
  const tatweelBarcodeId = call('medicines:add', {
    name: 'Tatweel Barcode 99', barcode: 'ـ', selling_price: 40,
    min_stock: 0, arabic_name: '---'
  }).id;
  check('8 manual tatweel barcode stored empty',
    medRow(tatweelBarcodeId).barcode === null,
    String(medRow(tatweelBarcodeId).barcode));
  check('8 arabic name punctuation-only stored empty',
    medRow(tatweelBarcodeId).arabic_name === null,
    String(medRow(tatweelBarcodeId).arabic_name));
  call('medicines:update', {
    id: tatweelBarcodeId, name: 'Tatweel Barcode 99',
    barcode: 'ـ-ـ', selling_price: 40, min_stock: 0,
    arabic_name: '...'
  });
  check('8 update barcode tatweel/dash stored empty, arabic dots empty',
    medRow(tatweelBarcodeId).barcode === null &&
    medRow(tatweelBarcodeId).arabic_name === null,
    JSON.stringify(medRow(tatweelBarcodeId)));
  for (const badName of ['---', '...', '- -', '***', 'ـ']) {
    expectThrow('8 manual punctuation-only name refused: ' + badName, () =>
      call('medicines:add', {
        name: badName, selling_price: 40, min_stock: 0
      }), 'علامات بس');
  }
  expectThrow('8 rename to punctuation-only name refused', () =>
    call('medicines:update', {
      id: tatweelBarcodeId, name: '---', selling_price: 40, min_stock: 0
    }), 'علامات بس');
  check('8 refused punctuation rename left name intact',
    medRow(tatweelBarcodeId).name === 'Tatweel Barcode 99');
  // شرعي فيه شرطات ونقط مع حروف وأرقام لا يُكسر.
  const legitId = call('medicines:add', {
    name: 'Legit-Name 99.5', barcode: 'ABC-123.99', selling_price: 40,
    min_stock: 0, arabic_name: 'دواء-تجريبي ٩٩'
  }).id;
  check('8 legit dashed/dotted name barcode arabic name kept as written',
    medRow(legitId).name === 'Legit-Name 99.5' &&
    medRow(legitId).barcode === 'ABC-123.99' &&
    medRow(legitId).arabic_name === 'دواء-تجريبي ٩٩',
    JSON.stringify(medRow(legitId)));

  // ملف كريم حرفيًا: صفان باركودهما «ـ» وصف صحيح — الكل يدخل.
  const tatweelFile = call('medicines:import', [
    { name: 'File Tatweel A 99', barcode: 'ـ', selling_price: 30,
      min_stock: 0, source_row: 2 },
    { name: 'File Tatweel B 99', barcode: 'ـ', selling_price: 31,
      min_stock: 0, source_row: 3 },
    { name: 'File Tatweel Good 99', barcode: '99099', selling_price: 32,
      min_stock: 0, source_row: 4 }
  ]);
  check('8 import two tatweel barcodes plus good row all inserted',
    tatweelFile.inserted === 3 && tatweelFile.errors.length === 0,
    JSON.stringify(tatweelFile));
  const tatweelRows = db.prepare(
    "SELECT name, barcode FROM medicines " +
    "WHERE name LIKE 'File Tatweel % 99' ORDER BY name").all();
  check('8 imported tatweel barcodes empty, good barcode kept',
    tatweelRows.length === 3 &&
    tatweelRows.filter((r) => r.barcode === null).length === 2 &&
    tatweelRows.find((r) => r.name === 'File Tatweel Good 99')
      .barcode === '99099',
    JSON.stringify(tatweelRows));

  // اسم «---» خطأ صف وحده والصحيح بعده يكمل.
  const badNameFile = call('medicines:import', [
    { name: '---', barcode: '99100', selling_price: 30,
      min_stock: 0, source_row: 2 },
    { name: '...', barcode: '99101', selling_price: 30,
      min_stock: 0, source_row: 3 },
    { name: 'File After Bad Names 99', barcode: '99102',
      selling_price: 33, min_stock: 0, arabic_name: '***',
      source_row: 4 }
  ]);
  check('8 import punctuation names row errors, good row continues',
    badNameFile.inserted === 1 && badNameFile.errors.length === 2 &&
    badNameFile.errors[0].row === 2 &&
    badNameFile.errors[0].reason.includes('علامات بس') &&
    badNameFile.errors[1].row === 3 &&
    badNameFile.errors[1].reason.includes('علامات بس'),
    JSON.stringify(badNameFile));
  check('8 imported arabic punctuation-only stored empty',
    one("SELECT arabic_name FROM medicines " +
      "WHERE name = 'File After Bad Names 99'").arabic_name === null);
}

// ===== 9) رجوع المحاسب: نصف قرش الأرشفة والمنتهي المفتوح =====
{
  // علبة 83.37 شريطان: بيع شريط تكلفته المسجلة 41.69،
  // فالمتبقي الحقيقي 41.68 لا 41.69 ثانية. علبتان مقفلتان
  // 166.74 + شريط مفتوح 41.68 = 208.42 لا 208.43.
  const id = call('medicines:add', {
    name: 'Archive Half Piaster 99', barcode: '99110',
    selling_price: 120, min_stock: 0, strips_per_box: 2
  }).id;
  buy(id, 3, 83.37, 120, farExpiry, 'P99-HALF');
  call('sales:complete', { items: [{ id, quantity: 1, unit: 'strip' }] });
  const lot = one(
    'SELECT box_cost_cents, cost_out_cents, strips_remaining ' +
    'FROM opened_stock WHERE medicine_id = ?', id);
  check('9 setup sold strip cost_out 4169 of box 8337, one remains',
    lot.box_cost_cents === 8337 && lot.cost_out_cents === 4169 &&
    lot.strips_remaining === 1, JSON.stringify(lot));
  const info = call('medicines:archiveInfo', id);
  check('9 archive info 2 locked 166.74 + opened residual 41.68 = 208.42',
    info.locked_boxes === 2 && info.opened_strips === 1 &&
    info.purchase_value === 208.42, JSON.stringify(info));
  check('9 confirmation reads purchase_value from archiveInfo',
    INDEX_HTML.includes('Number(info.purchase_value).toFixed(2)'));
  call('medicines:setArchived', { id, archived: true });
  const audit = auditText('medicine_archive', id);
  check('9 archive audit 208.42 not 208.43',
    audit.includes('208.42 جنيه') && !audit.includes('208.43'), audit);
  call('medicines:setArchived', { id, archived: false });
}
{
  // 10 علب مقفلة ×70 (6 منتهية) + شريط مفتوح منتهٍ 35:
  // الإجمالي 735 والمنتهي 455 (420 مقفل + 35 مفتوح) مذكور
  // عددًا وقيمة منفصلة فلا تُقرأ القيمة كلها حية.
  const id = call('medicines:add', {
    name: 'Archive Expired Opened 99', barcode: '99111',
    selling_price: 100, min_stock: 0, strips_per_box: 2
  }).id;
  buy(id, 7, 70, 100, nearExpiry, 'P99-EXPOPEN1');
  buy(id, 4, 70, 100, farExpiry, 'P99-EXPOPEN2');
  call('sales:complete', { items: [{ id, quantity: 1, unit: 'strip' }] });
  // مرور الوقت: التشغيلة القريبة وشريطها المفتوح انتهيا.
  db.prepare(
    'UPDATE batches SET expiry_date = ? ' +
    'WHERE medicine_id = ? AND expiry_date = ?')
    .run(isoDay(-1), id, nearExpiry);
  db.prepare(
    'UPDATE opened_stock SET expiry_date = ? WHERE medicine_id = ?')
    .run(isoDay(-1), id);
  const info = call('medicines:archiveInfo', id);
  check('9 expired opened info 10 locked (6 expired) + 1 expired strip',
    info.locked_boxes === 10 && info.expired_locked_boxes === 6 &&
    info.opened_strips === 1 && info.expired_opened_strips === 1,
    JSON.stringify(info));
  check('9 expired opened value total 735, expired 455 = 420 + 35',
    info.purchase_value === 735 && info.expired_purchase_value === 455 &&
    info.expired_locked_purchase_value === 420 &&
    info.expired_opened_purchase_value === 35,
    JSON.stringify(info));
  call('medicines:setArchived', { id, archived: true });
  const audit = auditText('medicine_archive', id);
  check('9 archive audit names expired opened strip and splits 455',
    audit.includes('المنتهي منه 1') &&
    audit.includes('735.00 جنيه') &&
    audit.includes('قيمة المنتهي 455.00 جنيه') &&
    audit.includes('420.00 مقفل + 35.00 مفتوح'), audit);
  check('9 confirmation names expired opened and expired value',
    INDEX_HTML.includes('info.expired_opened_strips') &&
    INDEX_HTML.includes('info.expired_purchase_value') &&
    INDEX_HTML.includes('قيمة المنتهي'));
  call('medicines:setArchived', { id, archived: false });
}

console.log('phase99 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
