'use strict';
// المرحلة 96 (2.19.28): دفعة رحلة الدواء — معالجات حقيقية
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase96-'));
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
  .replaceAll('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;' +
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
  role: 'owner', permissions_override: null,
  startedAt: new Date().toISOString()
});
call('settings:update', { pharmacy_name: 'صيدلية الاختبار' });
// عهدة افتتاحية: مشتريات الاختبار مدفوعة كاش وحارس
// الدرج السالب يرفض الشراء من درج فارغ.
call('treasury:addManual', {
  direction: 'in', amount: 100000,
  notes: 'رصيد افتتاحي للاختبار',
  attempt_key: 'phase96-opening'
});

// ===== 1) توأم الاسم اليدوي بلا باركود =====
const supplierId = call('suppliers:add', { name: 'مورد 96' }).id;
const panadolId = call('medicines:add', {
  name: 'Panadol Extra 500', selling_price: 50, min_stock: 5,
  arabic_name: 'بنادول اكسترا ٥٠٠'
}).id;
expectThrow('manual twin same name no barcode refused', () =>
  call('medicines:add', {
    name: '  panadol   extra 500 ', selling_price: 55, min_stock: 5
  }), 'نفس الاسم');
expectThrow('manual twin with barcode vs barcodeless refused', () =>
  call('medicines:add', {
    name: 'PANADOL EXTRA 500', barcode: '622999000001',
    selling_price: 55, min_stock: 5
  }), 'تقسم المخزون');
check('twin attempts created nothing',
  one("SELECT COUNT(*) AS c FROM medicines WHERE lower(name) LIKE 'panadol%'").c === 1);
const archivedId = call('medicines:add', {
  name: 'Old Archived Med', selling_price: 20, min_stock: 0
}).id;
call('medicines:setArchived', { id: archivedId, archived: true });
expectThrow('archived name re-add refused with unarchive path', () =>
  call('medicines:add', {
    name: 'old archived med', selling_price: 22, min_stock: 0
  }), 'مؤرشف');
const twinA = call('medicines:add', {
  name: 'Twin Pack', barcode: '1110001', selling_price: 30, min_stock: 0
}).id;
expectThrow('same name different barcode needs confirmation', () =>
  call('medicines:add', {
    name: 'Twin Pack', barcode: '2220002',
    selling_price: 35, min_stock: 0
  }), 'DUPLICATE_MEDICINE_CARD_CONFIRM');
const twinB = call('medicines:add', {
  name: 'Twin Pack', barcode: '2220002', selling_price: 35,
  min_stock: 0, confirmDuplicateMedicineCard: true
}).id;
check('same name two real barcodes still distinct like import',
  twinA !== twinB);
const renameTarget = call('medicines:add', {
  name: 'Rename Me', selling_price: 15, min_stock: 0
}).id;
expectThrow('rename into existing name refused', () =>
  call('medicines:update', {
    id: renameTarget, name: 'Panadol Extra 500',
    selling_price: 15, min_stock: 0
  }), 'نفس الاسم');
call('medicines:update', {
  id: panadolId, name: 'Panadol Extra 500',
  selling_price: 52, min_stock: 5
});
check('price edit of same name passes and arabic kept',
  one('SELECT selling_price, arabic_name FROM medicines WHERE id = ?',
    panadolId).arabic_name === 'بنادول اكسترا ٥٠٠');

// ===== 2) تغيير تعريف التعبئة مع مخزون: منع كامل =====
const stripMedId = call('medicines:add', {
  name: 'Strip Med 96', barcode: '96001', selling_price: 90,
  min_stock: 5, strips_per_box: 3, tablets_per_box: 30
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P96-1',
  items: [{
    medicineId: stripMedId, batchNumber: 'B96', quantity: 100,
    purchasePrice: 30, sellingPrice: 90, expiryDate: '2028-01-01'
  }]
});
const stripUpdate = (patch) => call('medicines:update', {
  id: stripMedId, name: 'Strip Med 96', barcode: '96001',
  selling_price: 90, min_stock: 5, ...patch
});
expectThrow('100 locked boxes strips 3 to 2 refused', () =>
  stripUpdate({ strips_per_box: 2, tablets_per_box: 30 }), 'مخزون');
expectThrow('100 locked boxes tablets 30 to 24 refused', () =>
  stripUpdate({ strips_per_box: 3, tablets_per_box: 24 }), 'مخزون');
expectThrow('removing definition with stock refused', () =>
  stripUpdate({ strips_per_box: null, tablets_per_box: null }), 'مخزون');
check('definition unchanged after refusals',
  one('SELECT strips_per_box, tablets_per_box FROM medicines WHERE id = ?',
    stripMedId).strips_per_box === 3);
const noStockId = call('medicines:add', {
  name: 'No Stock Def', selling_price: 60, min_stock: 0,
  strips_per_box: 3, tablets_per_box: 30
}).id;
call('medicines:update', {
  id: noStockId, name: 'No Stock Def', selling_price: 60,
  min_stock: 0, strips_per_box: 2, tablets_per_box: 20
});
check('definition change without stock allowed',
  one('SELECT strips_per_box FROM medicines WHERE id = ?',
    noStockId).strips_per_box === 2);
const plainStockId = call('medicines:add', {
  name: 'Plain Stocked', selling_price: 40, min_stock: 0
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P96-2',
  items: [{
    medicineId: plainStockId, batchNumber: 'B96P', quantity: 10,
    purchasePrice: 25, sellingPrice: 40, expiryDate: '2028-01-01'
  }]
});
// دفعة بيانات الدواء: تعريف أول مرة بعد الاستلام يجوز ما
// دام لا رصيد مفتوح؛ تغييره بعدها والمخزون قائم يبقى ممنوعًا.
call('medicines:update', {
  id: plainStockId, name: 'Plain Stocked', selling_price: 40,
  min_stock: 0, strips_per_box: 2
});
check('first definition after stocking allowed (medicine-data batch)',
  one('SELECT strips_per_box FROM medicines WHERE id = ?',
    plainStockId).strips_per_box === 2);
expectThrow('changing that definition with stock still refused', () =>
  call('medicines:update', {
    id: plainStockId, name: 'Plain Stocked', selling_price: 40,
    min_stock: 0, strips_per_box: 3
  }), 'مخزون');
// رصيد مفتوح وحده: علبة واحدة 3 شرائط، بيع شريطين
const openedOnlyId = call('medicines:add', {
  name: 'Opened Only 96', barcode: '96002', selling_price: 90,
  min_stock: 0, strips_per_box: 3, tablets_per_box: 30
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P96-3',
  items: [{
    medicineId: openedOnlyId, batchNumber: 'B96O', quantity: 1,
    purchasePrice: 30, sellingPrice: 90, expiryDate: '2028-01-01'
  }]
});
call('sales:complete', {
  items: [{ id: openedOnlyId, quantity: 2, unit: 'strip' }]
});
check('opened-only setup locked zero opened one',
  one('SELECT COALESCE(SUM(quantity),0) AS q FROM batches WHERE medicine_id = ?',
    openedOnlyId).q === 0 &&
  one('SELECT COALESCE(SUM(strips_remaining),0) AS q FROM opened_stock WHERE medicine_id = ?',
    openedOnlyId).q === 10);
expectThrow('definition change with opened stock only refused', () =>
  call('medicines:update', {
    id: openedOnlyId, name: 'Opened Only 96', barcode: '96002',
    selling_price: 90, min_stock: 0,
    strips_per_box: 2, tablets_per_box: 20
  }), 'مخزون');

// بوابة كريم/المحاسب: علبة بيعت بتعريف 3 شرائط والمخزون
// صفر، تغيير التعريف لشريطين كان يجعل مرتجع العلبة يُقرأ
// شريطين فيضيع شريط. الحارس يمنع التغيير ما دام بيع
// العلب غير مُرجع بالكامل.
const boxGateId = call('medicines:add', {
  name: 'Box Return Gate 96', barcode: '96003', selling_price: 90,
  min_stock: 0, strips_per_box: 3, tablets_per_box: 30
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P96-BOX',
  items: [{
    medicineId: boxGateId, batchNumber: 'B96BOX', quantity: 1,
    purchasePrice: 30, sellingPrice: 90, expiryDate: '2028-01-01'
  }]
});
const boxSale = call('sales:complete', {
  items: [{ id: boxGateId, quantity: 1, unit: 'box' }]
});
check('box gate setup stock zero after selling the only box',
  one('SELECT COALESCE(SUM(quantity),0) AS q FROM batches WHERE medicine_id = ?',
    boxGateId).q === 0);
expectThrow('definition 3 to 2 refused while box sale unreturned', () =>
  call('medicines:update', {
    id: boxGateId, name: 'Box Return Gate 96', barcode: '96003',
    selling_price: 90, min_stock: 0,
    strips_per_box: 2, tablets_per_box: 20
  }), 'مبيعات علب');
check('definition still 3 strips after refusal',
  one('SELECT strips_per_box FROM medicines WHERE id = ?',
    boxGateId).strips_per_box === 3);
const boxSaleItem = one(
  'SELECT id FROM sale_items WHERE sale_id = ?', boxSale.saleId);
call('sales:return', {
  saleId: boxSale.saleId,
  items: [{ saleItemId: boxSaleItem.id, quantity: 1 }],
  reason: 'مرتجع علبة البوابة'
});
check('returned box back as one full 3-strip box',
  one('SELECT COALESCE(SUM(quantity),0) AS q FROM batches WHERE medicine_id = ?',
    boxGateId).q === 1 &&
  one('SELECT strips_per_box FROM medicines WHERE id = ?',
    boxGateId).strips_per_box === 3);
// دقة الحارس: مرتجع جزئي يبقيه ولو صُفّر المخزون بالجرد،
// والكامل يحرره إن لا مخزون.
const boxPartialId = call('medicines:add', {
  name: 'Box Partial Gate 96', barcode: '96004', selling_price: 90,
  min_stock: 0, strips_per_box: 3, tablets_per_box: 30
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P96-BOXP',
  items: [{
    medicineId: boxPartialId, batchNumber: 'B96BOXP', quantity: 2,
    purchasePrice: 30, sellingPrice: 90, expiryDate: '2028-01-01'
  }]
});
const partialSale = call('sales:complete', {
  items: [{ id: boxPartialId, quantity: 2, unit: 'box' }]
});
const partialItem = one(
  'SELECT id FROM sale_items WHERE sale_id = ?', partialSale.saleId);
const partialUpdate = () => call('medicines:update', {
  id: boxPartialId, name: 'Box Partial Gate 96', barcode: '96004',
  selling_price: 90, min_stock: 0,
  strips_per_box: 2, tablets_per_box: 20
});
expectThrow('two unreturned boxes block definition change', () =>
  partialUpdate(), 'مبيعات علب');
call('sales:return', {
  saleId: partialSale.saleId,
  items: [{ saleItemId: partialItem.id, quantity: 1 }],
  reason: 'مرتجع جزئي'
});
const partialBatchId = one(
  'SELECT id FROM batches WHERE medicine_id = ?', boxPartialId).id;
call('inventory:adjust', {
  batchId: partialBatchId, countedQuantity: 0,
  expectedSystemQuantity: 1,
  reason: 'تصفية لعزل حارس مرتجع العلب'
});
expectThrow('partial return still blocks at zero stock', () =>
  partialUpdate(), 'لم تُرجَع بالكامل');
call('sales:return', {
  saleId: partialSale.saleId,
  items: [{ saleItemId: partialItem.id, quantity: 1 }],
  reason: 'إتمام المرتجع'
});
call('inventory:adjust', {
  batchId: partialBatchId, countedQuantity: 0,
  expectedSystemQuantity: 1,
  reason: 'تصفية بعد المرتجع الكامل'
});
partialUpdate();
check('full return plus zero stock releases definition change',
  one('SELECT strips_per_box, tablets_per_box FROM medicines WHERE id = ?',
    boxPartialId).strips_per_box === 2);

// ===== 4+6) الدليل: اسم عربي محفوظ، شارة صادقة، أسباب تخطي =====
// بوابة كريم/المحاسب حرفيًا: قائم بلا باركود 23 علبة بسعر
// 77، وصنف الدليل 0 بنفس الاسم بباركود وسعر 40 — كان
// يدخل توأمًا والشارة تقول exists=false.
const gateTwinId = call('medicines:add', {
  name: '1 2 3 (one two three) 20 f.c.tabs',
  selling_price: 77, min_stock: 0
}).id;
call('purchases:complete', {
  supplierId, invoiceNumber: 'P96-TWIN',
  items: [{
    medicineId: gateTwinId, batchNumber: 'B96TWIN', quantity: 23,
    purchasePrice: 50, sellingPrice: 77, expiryDate: '2028-01-01'
  }]
});
const gateBadge = call('medicines:directorySearch', 'ون تو ثري')
  .items.find(item => item.id === 0);
check('badge sees barcodeless existing at its price 77 not directory 40',
  gateBadge.exists === true && gateBadge.archived === false &&
  gateBadge.existing_selling_price === 77 &&
  gateBadge.selling_price === 40, JSON.stringify(gateBadge));
const gateDirImport = call('medicines:directoryImport', { ids: [0] });
check('directory twin skipped, no second medicine, stock untouched',
  gateDirImport.inserted === 0 && gateDirImport.skipped === 1 &&
  gateDirImport.skippedSummary.name_no_barcode === 1 &&
  gateDirImport.skippedDetails[0].reason.includes('بلا باركود') &&
  one("SELECT COUNT(*) AS c FROM medicines WHERE name = '1 2 3 (one two three) 20 f.c.tabs'").c === 1 &&
  one('SELECT COALESCE(SUM(quantity),0) AS q FROM batches WHERE medicine_id = ?',
    gateTwinId).q === 23,
  JSON.stringify(gateDirImport));
call('medicines:setArchived', { id: gateTwinId, archived: true });
const gateArchivedBadge = call('medicines:directorySearch', 'ون تو ثري')
  .items.find(item => item.id === 0);
check('badge archived for barcodeless archived twin',
  gateArchivedBadge.exists === false &&
  gateArchivedBadge.archived === true,
  JSON.stringify(gateArchivedBadge));
const gateArchivedImport =
  call('medicines:directoryImport', { ids: [0] });
check('archived barcodeless twin import skipped as archived',
  gateArchivedImport.inserted === 0 &&
  gateArchivedImport.skippedSummary.archived === 1 &&
  gateArchivedImport.skippedDetails[0].reason.includes('مؤرشف'),
  JSON.stringify(gateArchivedImport));
call('medicines:setArchived', { id: gateTwinId, archived: false });
// تحرير الاسم لسيناريو استيراد الدليل الأصلي أدناه.
call('medicines:update', {
  id: gateTwinId, name: 'Gate Twin Renamed 96',
  selling_price: 77, min_stock: 0
});
const dirSearch = call('medicines:directorySearch', 'ون تو ثري');
check('directory arabic search finds item 0',
  dirSearch.items.some(item => item.id === 0));
const dirImport = call('medicines:directoryImport', { ids: [0] });
check('directory import inserted 1', dirImport.inserted === 1,
  JSON.stringify(dirImport));
const imported = one(
  "SELECT id, arabic_name, selling_price FROM medicines WHERE name LIKE '1 2 3 (one two three) 20%'");
check('arabic name saved from directory',
  imported && imported.arabic_name === 'ون تو ثري 20 قرص',
  JSON.stringify(imported));
call('medicines:update', {
  id: imported.id,
  name: one('SELECT name FROM medicines WHERE id = ?', imported.id).name,
  barcode: '6221000000010', selling_price: 55, min_stock: 0,
  strips_per_box: 2, tablets_per_box: 20
});
const badge = call('medicines:directorySearch', 'ون تو ثري')
  .items.find(item => item.id === 0);
check('badge exists with existing price 55 not directory 40',
  badge.exists === true && badge.existing_selling_price === 55 &&
  badge.selling_price === 40, JSON.stringify(badge));
call('medicines:setArchived', { id: imported.id, archived: true });
const archivedBadge = call('medicines:directorySearch', 'ون تو ثري')
  .items.find(item => item.id === 0);
check('archived not counted exists, flagged archived',
  archivedBadge.exists === false && archivedBadge.archived === true,
  JSON.stringify(archivedBadge));
const reimport = call('medicines:directoryImport', { ids: [0] });
check('archived reimport skipped with archived reason summary',
  reimport.inserted === 0 && reimport.skipped === 1 &&
  reimport.skippedSummary.archived === 1,
  JSON.stringify(reimport.skippedSummary));
call('medicines:setArchived', { id: imported.id, archived: false });
const allMeds = call('medicines:getAll', {});
check('getAll carries arabic_name for counter search',
  allMeds.some(m => m.id === imported.id &&
    m.arabic_name === 'ون تو ثري 20 قرص'));

// استيراد ملف: اسم عربي + ملخص أسباب
const fileImport = call('medicines:import', [
  { name: 'File Arabic Med', arabic_name: 'دواء ملف عربي',
    selling_price: 33, source_row: 2 },
  { name: 'File Arabic Med', selling_price: 33, source_row: 3 },
  { name: 'Panadol Extra 500', selling_price: 50, source_row: 4 }
]);
check('file import arabic saved, duplicates skipped with kinds',
  fileImport.inserted === 1 && fileImport.skipped === 2 &&
  one("SELECT arabic_name FROM medicines WHERE name = 'File Arabic Med'")
    .arabic_name === 'دواء ملف عربي' &&
  Object.values(fileImport.skippedSummary)
    .reduce((a, b) => a + b, 0) === 2,
  JSON.stringify(fileImport));
// بوابة كريم/المحاسب في ملف: قائم بلا باركود + صف بباركود،
// ومؤرشف بلا باركود + صف بباركود، وتتابع صفين داخل الملف
// بالاتجاهين، وباركودان مختلفان فعلًا يبقيان صنفين.
call('medicines:add', {
  name: 'Gate File Twin', selling_price: 44, min_stock: 0
});
const gateFileImport = call('medicines:import', [
  { name: '  gate   file twin ', barcode: '96101',
    selling_price: 40, source_row: 2 }
]);
check('file barcoded row vs barcodeless existing skipped active reason',
  gateFileImport.inserted === 0 && gateFileImport.skipped === 1 &&
  gateFileImport.skippedSummary.name_no_barcode === 1 &&
  gateFileImport.skippedDetails[0].reason.includes('قائم بلا باركود') &&
  one("SELECT COUNT(*) AS c FROM medicines WHERE lower(name) LIKE 'gate file twin%'").c === 1,
  JSON.stringify(gateFileImport));
const gateArchivedId = call('medicines:add', {
  name: 'Gate Archived Twin', selling_price: 44, min_stock: 0
}).id;
call('medicines:setArchived', { id: gateArchivedId, archived: true });
const gateArchivedFileImport = call('medicines:import', [
  { name: 'Gate Archived Twin', barcode: '96102',
    selling_price: 40, source_row: 2 }
]);
check('file barcoded row vs archived barcodeless skipped archived',
  gateArchivedFileImport.inserted === 0 &&
  gateArchivedFileImport.skippedSummary.archived === 1 &&
  gateArchivedFileImport.skippedDetails[0].reason.includes('مؤرشف') &&
  one("SELECT COUNT(*) AS c FROM medicines WHERE name = 'Gate Archived Twin'").c === 1,
  JSON.stringify(gateArchivedFileImport));
const seqNoBarcodeFirst = call('medicines:import', [
  { name: 'Gate Seq A', selling_price: 30, source_row: 2 },
  { name: 'Gate Seq A', barcode: '96103',
    selling_price: 30, source_row: 3 }
]);
check('in-file no-barcode then barcode: second skipped duplicate',
  seqNoBarcodeFirst.inserted === 1 &&
  seqNoBarcodeFirst.skipped === 1 &&
  seqNoBarcodeFirst.skippedSummary.duplicate_in_file === 1 &&
  seqNoBarcodeFirst.skippedDetails[0].reason
    .includes('مكرر داخل الملف') &&
  one("SELECT COUNT(*) AS c FROM medicines WHERE name = 'Gate Seq A'").c === 1,
  JSON.stringify(seqNoBarcodeFirst));
const seqBarcodeFirst = call('medicines:import', [
  { name: 'Gate Seq B', barcode: '96104',
    selling_price: 30, source_row: 2 },
  { name: 'Gate Seq B', selling_price: 30, source_row: 3 }
]);
check('in-file barcode then no-barcode: duplicate reason not registered',
  seqBarcodeFirst.inserted === 1 &&
  seqBarcodeFirst.skipped === 1 &&
  seqBarcodeFirst.skippedSummary.duplicate_in_file === 1 &&
  seqBarcodeFirst.skippedDetails[0].reason
    .includes('مكرر داخل الملف') &&
  !seqBarcodeFirst.skippedDetails[0].reason
    .includes('مسجل مسبقًا') &&
  one("SELECT COUNT(*) AS c FROM medicines WHERE name = 'Gate Seq B'").c === 1,
  JSON.stringify(seqBarcodeFirst));
const seqTwoBarcodes = call('medicines:import', [
  { name: 'Gate Seq C', barcode: '96105',
    selling_price: 30, source_row: 2 },
  { name: 'Gate Seq C', barcode: '96106',
    selling_price: 35, source_row: 3 }
]);
check('same name two real barcodes in file stay two medicines',
  seqTwoBarcodes.inserted === 2 && seqTwoBarcodes.skipped === 0 &&
  one("SELECT COUNT(*) AS c FROM medicines WHERE name = 'Gate Seq C'").c === 2,
  JSON.stringify(seqTwoBarcodes));
const thirdBarcode = call('medicines:import', [
  { name: 'Twin Pack', barcode: '3330003',
    selling_price: 38, source_row: 2 }
]);
check('third real barcode vs barcoded same name still inserted',
  thirdBarcode.inserted === 1, JSON.stringify(thirdBarcode));
const noBarcodeVsBarcoded = call('medicines:import', [
  { name: 'Twin Pack', selling_price: 30, source_row: 2 }
]);
check('no-barcode row vs barcoded existing skipped name_no_barcode',
  noBarcodeVsBarcoded.inserted === 0 &&
  noBarcodeVsBarcoded.skippedSummary.name_no_barcode === 1,
  JSON.stringify(noBarcodeVsBarcoded));
// صدق الملخص: الحالتان بلا باركود لا يقول «بنفس الباركود».
const bothNoBarcode = call('medicines:import', [
  { name: 'Panadol Extra 500', selling_price: 50, source_row: 2 }
]);
check('both barcodeless pair skipped already_registered',
  bothNoBarcode.inserted === 0 &&
  bothNoBarcode.skippedSummary.already_registered === 1 &&
  bothNoBarcode.skippedDetails[0].reason.includes('بلا باركود'),
  JSON.stringify(bothNoBarcode));
check('already_registered summary label honest for barcodeless pair',
  INDEX_HTML.includes(
    "already_registered: 'مسجل مسبقًا بنفس هوية الاسم " +
    "(وبنفس الباركود إن وُجد)'") &&
  !INDEX_HTML.includes(
    "already_registered: 'مسجل مسبقًا بنفس الاسم والباركود'"));
// Excel: ترويسة arabic_name
const xlsxBuffer = buildXlsx([{
  name: 'medicines',
  columns: ['name', 'arabic_name', 'barcode', 'selling_price'],
  rows: [['name', 'arabic_name', 'barcode', 'selling_price'],
    ['Excel Arabic Med', 'دواء إكسل عربي', '96099', 44]]
}]);
const excelImport = call('medicines:importXlsx',
  Buffer.from(xlsxBuffer).toString('base64'));
check('excel import keeps arabic_name',
  excelImport.inserted === 1 &&
  one("SELECT arabic_name FROM medicines WHERE name = 'Excel Arabic Med'")
    .arabic_name === 'دواء إكسل عربي',
  JSON.stringify(excelImport));
// التصدير الشامل يحمل العمود وقيمته
const exportTables = __exports.collectExportTables(db);
const medTable = exportTables.find(t => t.name === 'medicines');
const arabicCol = medTable.columns.indexOf('arabic_name');
check('full export carries arabic_name column and value',
  arabicCol >= 0 && medTable.rows.some(row =>
    row[arabicCol] === 'ون تو ثري 20 قرص'));
check('arabic_name column migrated in schema',
  db.prepare('PRAGMA table_info(medicines)').all()
    .some(c => c.name === 'arabic_name'));

// ===== 6) أيام التنبيه الفارغة لا تعمل 30 صامتًا =====
expectThrow('empty expiry_alert_days refused server-side', () =>
  call('settings:update', { expiry_alert_days: '' }), 'مطلوبة');
call('settings:update', { expiry_alert_days: '0' });
check('expiry_alert_days zero explicit accepted',
  one("SELECT value FROM settings WHERE key = 'expiry_alert_days'")
    .value === '0');
call('settings:update', { expiry_alert_days: '30' });

// ===== 7) طلبات العملاء: مقارنة بالمطلوب + إعادة فتح =====
const reqId = call('requests:add', {
  customerName: 'عميل 96', phone: '01009600001',
  medicineId: stripMedId, quantity: 3
}).id;
const reqRow = call('requests:list', { status: 'pending' })
  .find(r => r.id === reqId);
check('request availability measured in tablets 3000 of 90 requested',
  reqRow.available_quantity === 3000 && reqRow.strips_per_box === 3,
  JSON.stringify(reqRow));
call('requests:setStatus', { id: reqId, status: 'fulfilled' });
check('fulfilled stamped',
  one('SELECT status, fulfilled_by FROM customer_requests WHERE id = ?',
    reqId).fulfilled_by === ownerId);
call('requests:setStatus', { id: reqId, status: 'pending' });
const reopened = one(
  'SELECT status, fulfilled_by, fulfilled_at FROM customer_requests WHERE id = ?',
  reqId);
check('reopen returns pending and clears stamp',
  reopened.status === 'pending' && reopened.fulfilled_by === null &&
  reopened.fulfilled_at === null);
check('reopen audited',
  one("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'customer_request_reopen' AND entity_id = ?",
    reqId).c === 1);
expectThrow('reopen of pending refused', () =>
  call('requests:setStatus', { id: reqId, status: 'pending' }),
  'معلّق بالفعل');
call('requests:setStatus', { id: reqId, status: 'cancelled' });
// دفعة 2327: الملغي بالغلط يُعاد فتحه كالمسلّم بالغلط
call('requests:setStatus', { id: reqId, status: 'pending' });
check('reopen of cancelled returns pending',
  one('SELECT status FROM customer_requests WHERE id = ?',
    reqId).status === 'pending');

// ===== 3+5+7 واجهة: بحث كاونتر، فلتر شارات، توفر طلب =====
{
  const searchRegion = sliceBetween(INDEX_HTML,
    'function normalizeArabic', '// تحويل الأرقام العربية');
  const stockRegion = sliceBetween(INDEX_HTML,
    'function medicineTotalStrips', 'function derivedTabletPrice');
  const expiryFn = sliceBetween(INDEX_HTML,
    'function medicineIsExpiryAlert', 'let medicineListLimit');
  const selectFirstFn = sliceBetween(INDEX_HTML,
    'function selectFirstSalesMatch', '// سرعة الكاشير');
  const requestFn = sliceBetween(INDEX_HTML,
    'function requestAvailability', 'async function loadRequests');
  const api96 = eval(
    'let medicines = [];\n' +
    'const fields = { salesSearch: { value: "" },' +
    ' salesMedicine: { value: "", options: [], focus() {} } };\n' +
    'const document = { getElementById: (id) => fields[id],' +
    ' createElement: () => ({ value: "", textContent: "",' +
    ' disabled: false }) };\n' +
    'function saleMedicineOptionText(m) { return m.name; }\n' +
    'function refreshSaleUnitOptions() {}\n' +
    'function roundedSellingPrice(v) { return v; }\n' +
    'function localDateString(d) { return (d || new Date())' +
    '.toISOString().slice(0, 10); }\n' +
    searchRegion + '\n' + stockRegion + '\n' + expiryFn + '\n' +
    selectFirstFn + '\n' + requestFn + '\n' +
    ';({ rankCounterMatches, appendCounterOptions,' +
    ' medicineMatchesQuery, selectFirstSalesMatch,' +
    ' medicineIsLowStock, medicineIsExpiryAlert,' +
    ' requestAvailability, COUNTER_SEARCH_LIMIT,' +
    ' setMedicines: (list) => { medicines = list; },' +
    ' fields })'
  );
  // سقف وترتيب: 3000 مطابقة جزئية والدقيقة آخر القائمة
  const many = [];
  for (let i = 0; i < 3000; i++) {
    many.push({ id: i + 1, name: 'بانادول صنف ' + i, barcode: null });
  }
  many.push({ id: 9999, name: 'بانادول', barcode: null });
  const ranked = api96.rankCounterMatches(many, 'بانادول');
  check('exact name ranked first among 3001',
    ranked[0].id === 9999);
  const fakeSelect = { children: [],
    appendChild(el) { this.children.push(el); } };
  api96.appendCounterOptions(fakeSelect, ranked, []);
  check('counter options capped at 50 plus count note',
    fakeSelect.children.length === 51 &&
    fakeSelect.children[50].disabled === true &&
    fakeSelect.children[50].textContent.includes('3001'));
  // بحث عربي بالتطبيع
  check('arabic search matches imported arabic name normalized',
    api96.medicineMatchesQuery(
      { name: '1 2 3 tabs', arabic_name: 'ون تو ثري 20 قرص' },
      'ون تو ثرى') === true);
  // Enter: جزئية غامضة لا تضيف
  api96.setMedicines([
    { id: 1, name: 'Panadol Extra', barcode: '1001' },
    { id: 2, name: 'Panadol Cold', barcode: '1002' }
  ]);
  api96.fields.salesSearch.value = 'Panadol';
  api96.fields.salesMedicine.value = '';
  api96.fields.salesMedicine.options =
    [{ value: '1' }, { value: '2' }];
  check('Enter ambiguous partial adds nothing',
    api96.selectFirstSalesMatch() === false &&
    api96.fields.salesMedicine.value === '');
  // Enter: اسم دقيق وحيد
  api96.fields.salesSearch.value = 'Panadol Cold';
  check('Enter exact unique name selects it',
    api96.selectFirstSalesMatch() === true &&
    api96.fields.salesMedicine.value === '2');
  // Enter: نتيجة وحيدة جزئية
  api96.fields.salesSearch.value = 'Cold';
  api96.fields.salesMedicine.value = '';
  api96.fields.salesMedicine.options = [{ value: '2' }];
  check('Enter single partial result selects it',
    api96.selectFirstSalesMatch() === true &&
    api96.fields.salesMedicine.value === '2');
  // Enter: اسم عربي دقيق وحيد
  api96.setMedicines([
    { id: 5, name: 'Tabs A', arabic_name: 'بنادول اكسترا', barcode: null },
    { id: 6, name: 'Tabs B', arabic_name: 'بنادول كولد', barcode: null }
  ]);
  api96.fields.salesSearch.value = 'بنادول اكسترا';
  api96.fields.salesMedicine.value = '';
  api96.fields.salesMedicine.options =
    [{ value: '5' }, { value: '6' }];
  check('Enter exact arabic name selects it',
    api96.selectFirstSalesMatch() === true &&
    api96.fields.salesMedicine.value === '5');
  // Enter: التباس باركود أصفار يبقى بلا اختيار
  api96.setMedicines([
    { id: 7, name: 'Zero A', barcode: '0123' },
    { id: 8, name: 'Zero B', barcode: '123' }
  ]);
  api96.fields.salesSearch.value = '00123';
  api96.fields.salesMedicine.value = '';
  api96.fields.salesMedicine.options =
    [{ value: '7' }, { value: '8' }];
  check('Enter barcode zero twin stays unselected',
    api96.selectFirstSalesMatch() === false &&
    api96.fields.salesMedicine.value === '');
  // فلتر الشارات: نفس تعريف العدد
  const lowMed = { quantity: 2, min_stock: 5, strips_per_box: null,
    expired_quantity: 0 };
  const expMed = { quantity: 50, min_stock: 5, strips_per_box: null,
    expired_quantity: 3, expiry_date: null, opened_expiry_date: null };
  check('low predicate for badge and filter',
    api96.medicineIsLowStock(lowMed) === true &&
    api96.medicineIsLowStock(expMed) === false);
  check('expiry predicate for badge and filter',
    api96.medicineIsExpiryAlert(expMed, '2026-12-23', '2027-01-22') === true &&
    api96.medicineIsExpiryAlert(
      { expired_quantity: 0, expiry_date: '2027-06-01' },
      '2026-12-23', '2027-01-22') === false);
  // توفر طلب: 6 شرائط متاحة والمطلوب 3 علب × 3 = 9
  const partial = api96.requestAvailability({
    quantity: 3, available_quantity: 6,
    strips_per_box: 3, tablets_per_box: null
  });
  check('request partial 6 strips vs 3 boxes label',
    partial.fullyAvailable === false &&
    partial.label.includes('2 علبة') &&
    partial.label.includes('المطلوب 3 علبة') &&
    partial.label.includes('9 شريط'), partial.label);
  const full = api96.requestAvailability({
    quantity: 2, available_quantity: 6,
    strips_per_box: 3, tablets_per_box: null
  });
  check('request full 6 strips vs 2 boxes',
    full.fullyAvailable === true);
  const tabletsReq = api96.requestAvailability({
    quantity: 1, available_quantity: 45,
    strips_per_box: 3, tablets_per_box: 30
  });
  check('request tablets label decomposes boxes strips',
    tabletsReq.fullyAvailable === true &&
    tabletsReq.label.includes('30 برشامة'), tabletsReq.label);
  // شارة نواقص/منتهي: بحث عالق و«إظهار المؤرشفة» مفعّلة
  // كانا يجعلان القائمة لا تساوي عدد الشارة.
  const badgeFn = sliceBetween(INDEX_HTML,
    'function openInventoryWithStockFilter',
    'function renderMedicines');
  const badgeApi = eval(
    'let medicineListLimit = 900;\n' +
    'const fields = {' +
    ' medicineStockFilter: { value: "all" },' +
    ' search: { value: "بحث عالق" },' +
    ' showArchivedMedicines: { checked: true } };\n' +
    'const document = { getElementById: (id) => fields[id] };\n' +
    'let openedWith = null;\n' +
    'function openInventory() { openedWith = {' +
    ' filter: fields.medicineStockFilter.value,' +
    ' search: fields.search.value,' +
    ' archived: fields.showArchivedMedicines.checked,' +
    ' limit: medicineListLimit }; }\n' +
    badgeFn + '\n' +
    ';({ openInventoryWithStockFilter, fields,' +
    ' openedWith: () => openedWith })'
  );
  badgeApi.openInventoryWithStockFilter('low');
  check('low badge clears stale search and archived before opening',
    badgeApi.openedWith().filter === 'low' &&
    badgeApi.openedWith().search === '' &&
    badgeApi.openedWith().archived === false &&
    badgeApi.openedWith().limit === 300,
    JSON.stringify(badgeApi.openedWith()));
  badgeApi.fields.search.value = 'عالق تاني';
  badgeApi.fields.showArchivedMedicines.checked = true;
  badgeApi.openInventoryWithStockFilter('expiry');
  check('expiry badge clears stale search, shows archived (batch 4)',
    badgeApi.openedWith().filter === 'expiry' &&
    badgeApi.openedWith().search === '' &&
    badgeApi.openedWith().archived === true,
    JSON.stringify(badgeApi.openedWith()));
}

// ===== رجوع المحاسب الثاني: توأم عبر الاسم العربي + فارسي =====
// الهوية اتجاهية: اسم الوارد مقابل اسم القائم وarabic_name
// القائم، وarabic_name الوارد مقابل اسم القائم فقط —
// arabic_name الوارد مقابل arabic_name القائم وحده مع
// اختلاف الاسمين الأساسيين ليس هوية (رجوع الـ151).
// باركودان حقيقيان مختلفان
// وحدهما يميّزان صنفين، والمؤرشف والنشط بلا باركود
// وتتابع صفوف الملف بأسبابها المميزة كما هي.
{
  const fa500 = '\u06F5\u06F0\u06F0'; // ۵۰۰ فارسية
  const ar500 = '\u0665\u0660\u0660'; // ٥٠٠ مشرقية
  const fa20 = '\u06F2\u06F0'; // ۲۰ فارسية
  const dirItem0 = () => call('medicines:directorySearch', 'ون تو ثري')
    .items.find(item => item.id === 0);
  const freeMedicine = (id, name, price) => call('medicines:update', {
    id, name, arabic_name: '', selling_price: price, min_stock: 0
  });

  // تحرير هوية صنف الدليل 0 المستورد أعلاه للسيناريو الحرفي.
  freeMedicine(imported.id, 'Imported Freed 96', 55);

  // حرفيًا: قائم «ون تو ثري 20 قرص» بلا باركود 23 علبة
  // بسعر 77، والدليل إنجليزي واسمه العربي مطابق بسعر 40.
  const literalId = call('medicines:add', {
    name: 'ون تو ثري 20 قرص', selling_price: 77, min_stock: 0
  }).id;
  call('purchases:complete', {
    supplierId, invoiceNumber: 'P96-ARABIC-TWIN',
    items: [{
      medicineId: literalId, batchNumber: 'B96ATWIN', quantity: 23,
      purchasePrice: 50, sellingPrice: 77, expiryDate: '2028-01-01'
    }]
  });
  const literalBadge = dirItem0();
  check('accountant literal badge sees arabic-named existing at 77',
    literalBadge && literalBadge.exists === true &&
    literalBadge.archived === false &&
    literalBadge.existing_selling_price === 77 &&
    literalBadge.selling_price === 40,
    JSON.stringify(literalBadge));
  const literalImport = call('medicines:directoryImport', { ids: [0] });
  check('accountant literal directory arabic twin skipped no twin',
    literalImport.inserted === 0 && literalImport.skipped === 1 &&
    literalImport.skippedSummary.name_no_barcode === 1 &&
    one("SELECT COUNT(*) AS c FROM medicines WHERE name = 'ون تو ثري 20 قرص'").c === 1 &&
    one("SELECT COUNT(*) AS c FROM medicines WHERE name = '1 2 3 (one two three) 20 f.c.tabs'").c === 0 &&
    one('SELECT COALESCE(SUM(quantity),0) AS q FROM batches WHERE medicine_id = ?',
      literalId).q === 23,
    JSON.stringify(literalImport));
  call('medicines:setArchived', { id: literalId, archived: true });
  const literalArchivedBadge = dirItem0();
  check('accountant literal archived badge via arabic name',
    literalArchivedBadge && literalArchivedBadge.exists === false &&
    literalArchivedBadge.archived === true,
    JSON.stringify(literalArchivedBadge));
  const literalArchivedImport =
    call('medicines:directoryImport', { ids: [0] });
  check('accountant literal archived directory import skipped archived',
    literalArchivedImport.inserted === 0 &&
    literalArchivedImport.skippedSummary.archived === 1,
    JSON.stringify(literalArchivedImport));
  call('medicines:setArchived', { id: literalId, archived: false });
  freeMedicine(literalId, 'Arabic Twin Holder Freed 96', 77);

  // رجوع كريم والمحاسب على الـ151: arabic_name الوارد
  // مقابل arabic_name القائم وحده مع اختلاف الاسمين
  // الأساسيين ليس هوية — الشارة لا تقول «مسجل عندك»
  // بسعر الحاجب 88 بل سعر الدليل 40، والاستيراد يدخله
  // صنفًا مستقلًا بسعره هو.
  const arabicHolderId = call('medicines:add', {
    name: 'Directory Arabic Holder 96',
    arabic_name: 'ون تو ثري 20 قرص', selling_price: 88, min_stock: 0
  }).id;
  const arabicHolderBadge = dirItem0();
  check('badge arabic vs arabic only not exists, directory price 40',
    arabicHolderBadge && arabicHolderBadge.exists === false &&
    arabicHolderBadge.archived === false &&
    arabicHolderBadge.existing_selling_price === null &&
    arabicHolderBadge.selling_price === 40,
    JSON.stringify(arabicHolderBadge));
  const arabicHolderImport =
    call('medicines:directoryImport', { ids: [0] });
  const arabicHolderInserted = one(
    "SELECT id, selling_price, arabic_name FROM medicines " +
    "WHERE name = '1 2 3 (one two three) 20 f.c.tabs'");
  check('directory arabic vs arabic only inserts independent at 40',
    arabicHolderImport.inserted === 1 &&
    arabicHolderImport.skipped === 0 &&
    arabicHolderInserted &&
    arabicHolderInserted.selling_price === 40 &&
    arabicHolderInserted.arabic_name === 'ون تو ثري 20 قرص' &&
    one('SELECT selling_price FROM medicines WHERE id = ?',
      arabicHolderId).selling_price === 88,
    JSON.stringify(arabicHolderImport));
  // وبعد دخوله الشارة تعرضه هو بسعره 40 لا الحاجب 88.
  const arabicHolderBadgeAfter = dirItem0();
  check('badge after arabic-only import exists at own price 40',
    arabicHolderBadgeAfter &&
    arabicHolderBadgeAfter.exists === true &&
    arabicHolderBadgeAfter.existing_selling_price === 40,
    JSON.stringify(arabicHolderBadgeAfter));
  freeMedicine(
    arabicHolderInserted.id, 'Directory Arabic Inserted Freed 96', 40);
  freeMedicine(arabicHolderId, 'Directory Arabic Holder Freed 96', 88);
  // مؤرشف اسمه العربي وحده مطابق: لا شارة مؤرشف ولا حجب.
  const archivedArabicHolderId = call('medicines:add', {
    name: 'Directory Archived Arabic Holder 96',
    arabic_name: 'ون تو ثري 20 قرص', selling_price: 91, min_stock: 0
  }).id;
  call('medicines:setArchived', {
    id: archivedArabicHolderId, archived: true
  });
  const archivedArabicBadge = dirItem0();
  check('badge arabic vs archived arabic only not archived',
    archivedArabicBadge && archivedArabicBadge.exists === false &&
    archivedArabicBadge.archived === false &&
    archivedArabicBadge.selling_price === 40,
    JSON.stringify(archivedArabicBadge));
  const archivedArabicImport =
    call('medicines:directoryImport', { ids: [0] });
  const archivedArabicInserted = one(
    "SELECT id, selling_price FROM medicines " +
    "WHERE name = '1 2 3 (one two three) 20 f.c.tabs'");
  check('directory arabic vs archived arabic only inserts at 40',
    archivedArabicImport.inserted === 1 &&
    archivedArabicInserted &&
    archivedArabicInserted.selling_price === 40,
    JSON.stringify(archivedArabicImport));
  freeMedicine(
    archivedArabicInserted.id,
    'Directory Archived Arabic Inserted Freed 96', 40);
  call('medicines:setArchived', {
    id: archivedArabicHolderId, archived: false
  });
  freeMedicine(
    archivedArabicHolderId,
    'Directory Archived Arabic Holder Freed 96', 91);

  // اسم الوارد مقابل arabic_name القائم.
  const englishHolderId = call('medicines:add', {
    name: 'Directory English Holder 96',
    arabic_name: '1 2 3 (one two three) 20 f.c.tabs',
    selling_price: 89, min_stock: 0
  }).id;
  const englishHolderBadge = dirItem0();
  check('badge incoming name vs existing arabic at existing price 89',
    englishHolderBadge && englishHolderBadge.exists === true &&
    englishHolderBadge.existing_selling_price === 89,
    JSON.stringify(englishHolderBadge));
  const englishHolderImport =
    call('medicines:directoryImport', { ids: [0] });
  check('directory incoming name vs existing arabic skipped',
    englishHolderImport.inserted === 0 &&
    englishHolderImport.skippedSummary.name_no_barcode === 1,
    JSON.stringify(englishHolderImport));
  freeMedicine(englishHolderId, 'Directory English Holder Freed 96', 89);

  // فارسي في الدليل: قائم «ون تو ثري ۲۰ قرص» وبحث فارسي.
  const persianHolderId = call('medicines:add', {
    name: 'ون تو ثري ' + fa20 + ' قرص',
    selling_price: 66, min_stock: 0
  }).id;
  const persianBadge = call(
    'medicines:directorySearch', 'ون تو ثري ' + fa20)
    .items.find(item => item.id === 0);
  check('persian directory search and badge see existing at 66',
    persianBadge && persianBadge.exists === true &&
    persianBadge.existing_selling_price === 66,
    JSON.stringify(persianBadge));
  const persianDirImport = call('medicines:directoryImport', { ids: [0] });
  check('persian directory twin skipped name_no_barcode',
    persianDirImport.inserted === 0 &&
    persianDirImport.skippedSummary.name_no_barcode === 1,
    JSON.stringify(persianDirImport));
  freeMedicine(persianHolderId, 'Persian Directory Holder Freed 96', 66);

  // باركودان حقيقيان مختلفان عبر الاسم العربي: صنفان،
  // والشارة لا تقول موجودًا.
  const distinctHolderId = call('medicines:add', {
    name: 'ون تو ثري 20 قرص', barcode: '96501',
    selling_price: 77, min_stock: 0
  }).id;
  const distinctBadge = dirItem0();
  check('two real barcodes via arabic badge not exists',
    distinctBadge && distinctBadge.exists === false &&
    distinctBadge.archived === false &&
    distinctBadge.barcode !== '96501',
    JSON.stringify(distinctBadge));
  const distinctImport = call('medicines:directoryImport', { ids: [0] });
  check('two real barcodes via arabic directory inserts distinct',
    distinctImport.inserted === 1, JSON.stringify(distinctImport));
  const distinctInserted = one(
    "SELECT id FROM medicines WHERE name = '1 2 3 (one two three) 20 f.c.tabs'");
  freeMedicine(distinctInserted.id, 'Directory Distinct Freed 96', 40);
  freeMedicine(distinctHolderId, 'Directory Distinct Holder Freed 96', 77);

  // حرفيًا بالعكس: قائم Concor 5 واسمه العربي «كونكور 5»
  // بلا باركود، وصف ملف اسمه «كونكور ٥» بباركود.
  const concorId = call('medicines:add', {
    name: 'Concor 5', arabic_name: 'كونكور 5',
    selling_price: 60, min_stock: 0
  }).id;
  const concorFile = call('medicines:import', [
    { name: 'كونكور \u0665', barcode: '96201',
      selling_price: 55, source_row: 2 }
  ]);
  check('accountant concor file arabic name twin skipped',
    concorFile.inserted === 0 && concorFile.skipped === 1 &&
    concorFile.skippedSummary.name_no_barcode === 1 &&
    one("SELECT COUNT(*) AS c FROM medicines WHERE name LIKE 'Concor 5%' OR name LIKE 'كونكور%'").c === 1,
    JSON.stringify(concorFile));
  const concorPersianFile = call('medicines:import', [
    { name: 'كونكور \u06F5', barcode: '96202',
      selling_price: 55, source_row: 2 }
  ]);
  // أول استيراد لصق باركوده بالبطاقة القائمة، فالتوأم
  // الفارسي بباركود مختلف بطاقة مكررة مُبلَّغ عنها
  // (سلوك phase163 المقصود) لا تخطٍّ صامت.
  check('persian concor file twin duplicate card reported',
    concorPersianFile.inserted === 1 &&
    concorPersianFile.duplicateCardsCreated.length === 1 &&
    concorPersianFile.duplicateCardsCreated[0].barcode === '96202',
    JSON.stringify(concorPersianFile));
  const concorExcelBuffer = buildXlsx([{
    name: 'medicines',
    columns: ['name', 'barcode', 'selling_price'],
    rows: [['name', 'barcode', 'selling_price'],
      ['كونكور \u06F5', '96203', 55]]
  }]);
  const concorExcel = call('medicines:importXlsx',
    Buffer.from(concorExcelBuffer).toString('base64'));
  check('persian concor excel twin duplicate card reported',
    concorExcel.inserted === 1 &&
    concorExcel.duplicateCardsCreated.length === 1 &&
    concorExcel.duplicateCardsCreated[0].barcode === '96203',
    JSON.stringify(concorExcel));
  expectThrow('manual add arabic persian name vs existing arabic refused',
    () => call('medicines:add', {
      name: 'كونكور \u06F5', selling_price: 55, min_stock: 0
    }), 'نفس الاسم');
  check('concor original plus two reported duplicate cards',
    one('SELECT COUNT(*) AS c FROM medicines WHERE id = ?', concorId).c === 1 &&
    one("SELECT COUNT(*) AS c FROM medicines WHERE name LIKE 'كونكور%'").c === 2);

  // يدوي: الاتجاهان والمؤرشف وإعادة التسمية والفارسي.
  call('medicines:add', {
    name: 'دواء عربي يدوي 96', selling_price: 30, min_stock: 0
  });
  expectThrow('manual incoming arabic vs existing name refused', () =>
    call('medicines:add', {
      name: 'Manual Arabic Twin 96',
      arabic_name: 'دواء عربي يدوي 96',
      selling_price: 31, min_stock: 0
    }), 'نفس الاسم');
  call('medicines:add', {
    name: 'Manual Cross Med 96', arabic_name: 'دواء متقاطع 96',
    selling_price: 32, min_stock: 0
  });
  expectThrow('manual incoming name vs existing arabic refused', () =>
    call('medicines:add', {
      name: 'دواء متقاطع 96', selling_price: 33, min_stock: 0
    }), 'نفس الاسم');
  expectThrow('manual incoming arabic vs existing name cross refused', () =>
    call('medicines:add', {
      name: 'Other Manual 96', arabic_name: 'Manual Cross Med 96',
      selling_price: 33, min_stock: 0
    }), 'نفس الاسم');
  // الاسم العربي الوارد مطابق لاسم عربي قائم وحده مع
  // اختلاف الاسم الأساسي: يدخل صنفًا مستقلًا (الـ151).
  const manualArabicOnlyId = call('medicines:add', {
    name: 'Other Manual B 96', arabic_name: 'دواء متقاطع 96',
    selling_price: 33, min_stock: 0
  }).id;
  check('manual arabic vs arabic only inserts independent',
    manualArabicOnlyId > 0 &&
    one("SELECT COUNT(*) AS c FROM medicines " +
      "WHERE arabic_name = 'دواء متقاطع 96'").c === 2);
  const archivedCrossId = call('medicines:add', {
    name: 'Archived Cross Med 96',
    arabic_name: 'دواء مؤرشف متقاطع 96',
    selling_price: 34, min_stock: 0
  }).id;
  call('medicines:setArchived', { id: archivedCrossId, archived: true });
  expectThrow('manual name vs archived arabic refused archived', () =>
    call('medicines:add', {
      name: 'دواء مؤرشف متقاطع 96', selling_price: 35, min_stock: 0
    }), 'مؤرشف');
  expectThrow('manual arabic vs archived name refused archived', () =>
    call('medicines:add', {
      name: 'Archived Cross Other 96',
      arabic_name: 'Archived Cross Med 96',
      selling_price: 35, min_stock: 0
    }), 'مؤرشف');
  const manualArchivedArabicOnlyId = call('medicines:add', {
    name: 'Archived Arabic Only Other 96',
    arabic_name: 'دواء مؤرشف متقاطع 96',
    selling_price: 35, min_stock: 0
  }).id;
  check('manual arabic vs archived arabic only inserts independent',
    manualArchivedArabicOnlyId > 0);
  const renameCrossId = call('medicines:add', {
    name: 'Rename Cross Target 96', selling_price: 36, min_stock: 0
  }).id;
  expectThrow('rename name into existing arabic refused', () =>
    call('medicines:update', {
      id: renameCrossId, name: 'دواء متقاطع 96',
      selling_price: 36, min_stock: 0
    }), 'نفس الاسم');
  expectThrow('rename arabic into existing name refused', () =>
    call('medicines:update', {
      id: renameCrossId, name: 'Rename Cross Target 96',
      arabic_name: 'Manual Cross Med 96',
      selling_price: 36, min_stock: 0
    }), 'نفس الاسم');
  const renameCrossRowBefore = one(
    'SELECT name, arabic_name FROM medicines WHERE id = ?',
    renameCrossId);
  check('refused cross renames left medicine unchanged',
    renameCrossRowBefore.name === 'Rename Cross Target 96' &&
    !renameCrossRowBefore.arabic_name,
    JSON.stringify(renameCrossRowBefore));
  // إعادة تسمية الاسم العربي لاسم عربي قائم وحده مع
  // اختلاف الاسم الأساسي تمر، وحذفه بعدها يمر كذلك.
  call('medicines:update', {
    id: renameCrossId, name: 'Rename Cross Target 96',
    arabic_name: 'دواء متقاطع 96',
    selling_price: 36, min_stock: 0
  });
  check('rename arabic into existing arabic only allowed',
    one('SELECT arabic_name FROM medicines WHERE id = ?',
      renameCrossId).arabic_name === 'دواء متقاطع 96');
  call('medicines:update', {
    id: renameCrossId, name: 'Rename Cross Target 96',
    arabic_name: '', selling_price: 36, min_stock: 0
  });
  check('clearing shared arabic name allowed',
    !one('SELECT arabic_name FROM medicines WHERE id = ?',
      renameCrossId).arabic_name);
  // لكن تحويل الاسم العربي المشترك إلى الاسم الأساسي
  // نفسه يصنع هوية (اسم وارد = اسم عربي قائم) فيُرفض.
  expectThrow('rename primary into shared arabic refused', () =>
    call('medicines:update', {
      id: manualArabicOnlyId, name: 'دواء متقاطع 96',
      arabic_name: 'دواء متقاطع 96',
      selling_price: 33, min_stock: 0
    }), 'نفس الاسم');
  call('medicines:add', {
    name: 'Persian Manual 500', selling_price: 40, min_stock: 0
  });
  expectThrow('manual persian digits twin refused', () =>
    call('medicines:add', {
      name: 'Persian Manual ' + fa500,
      selling_price: 41, min_stock: 0
    }), 'نفس الاسم');
  expectThrow('manual persian arabic vs existing name refused', () =>
    call('medicines:add', {
      name: 'Persian Manual Other 96',
      arabic_name: 'Persian Manual ' + fa500,
      selling_price: 41, min_stock: 0
    }), 'نفس الاسم');
  call('medicines:add', {
    name: 'Persian Manual ArabicIndic ' + ar500,
    selling_price: 42, min_stock: 0
  });
  expectThrow('manual latin vs arabic-indic existing refused', () =>
    call('medicines:add', {
      name: 'Persian Manual ArabicIndic 500',
      selling_price: 43, min_stock: 0
    }), 'نفس الاسم');
  // باركودان مختلفان يدويًا عبر الاسم العربي يبقيان صنفين.
  call('medicines:add', {
    name: 'Barcode Cross Med 96',
    arabic_name: 'دواء باركود متقاطع 96', barcode: '96301',
    selling_price: 44, min_stock: 0
  });
  const barcodeCrossB = call('medicines:add', {
    name: 'دواء باركود متقاطع 96', barcode: '96302',
    selling_price: 45, min_stock: 0,
    confirmDuplicateMedicineCard: true
  }).id;
  const barcodeCrossC = call('medicines:add', {
    name: 'Barcode Cross Other 96',
    arabic_name: 'دواء باركود متقاطع 96', barcode: '96303',
    selling_price: 46, min_stock: 0,
    confirmDuplicateMedicineCard: true
  }).id;
  check('manual two real barcodes via arabic stay distinct',
    barcodeCrossB !== barcodeCrossC &&
    one("SELECT COUNT(*) AS c FROM medicines WHERE barcode IN ('96301','96302','96303')").c === 3);

  // ملف: الاتجاهان، مؤرشف، بلا باركود وارد، تتابع، فارسي.
  call('medicines:add', {
    name: 'دواء ملف عربي قائم 96', selling_price: 30, min_stock: 0
  });
  const fileArabicVsName = call('medicines:import', [
    { name: 'File Arabic Twin 96',
      arabic_name: 'دواء ملف عربي قائم 96', barcode: '96401',
      selling_price: 31, source_row: 2 }
  ]);
  check('file incoming arabic vs existing name skipped',
    fileArabicVsName.inserted === 0 &&
    fileArabicVsName.skippedSummary.name_no_barcode === 1,
    JSON.stringify(fileArabicVsName));
  call('medicines:add', {
    name: 'File Cross Holder 96', arabic_name: 'دواء ملف متقاطع 96',
    selling_price: 32, min_stock: 0
  });
  const fileArabicVsEnglish = call('medicines:import', [
    { name: 'File Cross Other 96',
      arabic_name: 'File Cross Holder 96', barcode: '96402',
      selling_price: 33, source_row: 2 },
    { name: 'دواء ملف متقاطع 96', barcode: '96403',
      selling_price: 33, source_row: 3 }
  ]);
  check('file both cross directions skipped name_no_barcode',
    fileArabicVsEnglish.inserted === 0 &&
    fileArabicVsEnglish.skipped === 2 &&
    fileArabicVsEnglish.skippedSummary.name_no_barcode === 2,
    JSON.stringify(fileArabicVsEnglish));
  // الاسم العربي للصف مطابق لاسم عربي قائم وحده مع
  // اختلاف الاسم الأساسي: يدخل بباركود وبلا باركود
  // صنفين مستقلين، وإعادة استيرادهما لا تصنع توائم.
  const fileArabicOnly = call('medicines:import', [
    { name: 'File Arabic Only Barcoded 96',
      arabic_name: 'دواء ملف متقاطع 96', barcode: '96406',
      selling_price: 38, source_row: 2 },
    { name: 'File Arabic Only Plain 96',
      arabic_name: 'دواء ملف متقاطع 96',
      selling_price: 39, source_row: 3 }
  ]);
  check('file arabic vs arabic only inserts both independent',
    fileArabicOnly.inserted === 2 && fileArabicOnly.skipped === 0 &&
    one("SELECT COUNT(*) AS c FROM medicines " +
      "WHERE arabic_name = 'دواء ملف متقاطع 96'").c === 3,
    JSON.stringify(fileArabicOnly));
  const fileArabicOnlyReimport = call('medicines:import', [
    { name: 'File Arabic Only Barcoded 96',
      arabic_name: 'دواء ملف متقاطع 96', barcode: '96406',
      selling_price: 38, source_row: 2 },
    { name: 'File Arabic Only Plain 96',
      arabic_name: 'دواء ملف متقاطع 96',
      selling_price: 39, source_row: 3 }
  ]);
  check('file arabic-only reimport inserts no twins',
    fileArabicOnlyReimport.inserted === 0 &&
    fileArabicOnlyReimport.skipped === 2 &&
    one("SELECT COUNT(*) AS c FROM medicines " +
      "WHERE arabic_name = 'دواء ملف متقاطع 96'").c === 3,
    JSON.stringify(fileArabicOnlyReimport));
  // داخل الملف نفسه: صفان اسمهما الأساسي مختلف واسمهما
  // العربي واحد — بلا باركود ثم بباركود، وبلا باركودين —
  // كلها أصناف مستقلة لا مكررات.
  const seqArabicOnly = call('medicines:import', [
    { name: 'Seq Arabic Only A 96',
      arabic_name: 'دواء تتابع عربي واحد 96',
      selling_price: 30, source_row: 2 },
    { name: 'Seq Arabic Only B 96',
      arabic_name: 'دواء تتابع عربي واحد 96', barcode: '96407',
      selling_price: 31, source_row: 3 },
    { name: 'Seq Arabic Only C 96',
      arabic_name: 'دواء تتابع عربي واحد 96',
      selling_price: 32, source_row: 4 }
  ]);
  check('in-file arabic vs arabic only all insert independent',
    seqArabicOnly.inserted === 3 && seqArabicOnly.skipped === 0 &&
    one("SELECT COUNT(*) AS c FROM medicines " +
      "WHERE arabic_name = 'دواء تتابع عربي واحد 96'").c === 3,
    JSON.stringify(seqArabicOnly));
  const archivedFileId = call('medicines:add', {
    name: 'Archived File Cross 96',
    arabic_name: 'دواء ملف مؤرشف 96',
    selling_price: 34, min_stock: 0
  }).id;
  call('medicines:setArchived', { id: archivedFileId, archived: true });
  const archivedFileImport = call('medicines:import', [
    { name: 'دواء ملف مؤرشف 96', barcode: '96404',
      selling_price: 35, source_row: 2 },
    { name: 'Archived File Other 96',
      arabic_name: 'Archived File Cross 96', barcode: '96405',
      selling_price: 35, source_row: 3 }
  ]);
  check('file cross vs archived skipped archived both directions',
    archivedFileImport.inserted === 0 &&
    archivedFileImport.skipped === 2 &&
    archivedFileImport.skippedSummary.archived === 2,
    JSON.stringify(archivedFileImport));
  const archivedArabicOnlyFile = call('medicines:import', [
    { name: 'Archived Arabic Only File 96',
      arabic_name: 'دواء ملف مؤرشف 96', barcode: '96408',
      selling_price: 36, source_row: 2 },
    { name: 'Archived Arabic Only Plain 96',
      arabic_name: 'دواء ملف مؤرشف 96',
      selling_price: 37, source_row: 3 }
  ]);
  check('file arabic vs archived arabic only inserts independent',
    archivedArabicOnlyFile.inserted === 2 &&
    archivedArabicOnlyFile.skipped === 0,
    JSON.stringify(archivedArabicOnlyFile));
  call('medicines:add', {
    name: 'File Barcoded Cross 96',
    arabic_name: 'دواء ملف بباركود 96', barcode: '96410',
    selling_price: 36, min_stock: 0
  });
  const noBarcodeCrossFile = call('medicines:import', [
    { name: 'دواء ملف بباركود 96', selling_price: 37, source_row: 2 }
  ]);
  check('file no-barcode arabic name vs barcoded existing skipped',
    noBarcodeCrossFile.inserted === 0 &&
    noBarcodeCrossFile.skippedSummary.name_no_barcode === 1,
    JSON.stringify(noBarcodeCrossFile));
  const seqCrossA = call('medicines:import', [
    { name: 'Seq Cross A 96', arabic_name: 'دواء تتابع أ 96',
      selling_price: 30, source_row: 2 },
    { name: 'دواء تتابع أ 96', barcode: '96411',
      selling_price: 30, source_row: 3 }
  ]);
  check('in-file cross no-barcode then barcode duplicate_in_file',
    seqCrossA.inserted === 1 && seqCrossA.skipped === 1 &&
    seqCrossA.skippedSummary.duplicate_in_file === 1,
    JSON.stringify(seqCrossA));
  const seqCrossB = call('medicines:import', [
    { name: 'دواء تتابع ب 96', barcode: '96412',
      selling_price: 30, source_row: 2 },
    { name: 'Seq Cross B 96', arabic_name: 'دواء تتابع ب 96',
      selling_price: 30, source_row: 3 }
  ]);
  check('in-file cross barcode then no-barcode duplicate_in_file',
    seqCrossB.inserted === 1 && seqCrossB.skipped === 1 &&
    seqCrossB.skippedSummary.duplicate_in_file === 1,
    JSON.stringify(seqCrossB));
  const seqCrossC = call('medicines:import', [
    { name: 'Seq Cross C 96', arabic_name: 'دواء تتابع ج 96',
      barcode: '96413', selling_price: 30, source_row: 2 },
    { name: 'دواء تتابع ج 96', barcode: '96414',
      selling_price: 31, source_row: 3 }
  ]);
  check('in-file cross two real barcodes stay two medicines',
    seqCrossC.inserted === 2 && seqCrossC.skipped === 0,
    JSON.stringify(seqCrossC));
  call('medicines:add', {
    name: 'File Persian 500', selling_price: 40, min_stock: 0
  });
  const filePersian = call('medicines:import', [
    { name: 'File Persian ' + fa500, barcode: '96415',
      selling_price: 41, source_row: 2 }
  ]);
  check('file persian digits twin skipped name_no_barcode',
    filePersian.inserted === 0 &&
    filePersian.skippedSummary.name_no_barcode === 1,
    JSON.stringify(filePersian));
  const seqPersian = call('medicines:import', [
    { name: 'Seq Persian 500', selling_price: 30, source_row: 2 },
    { name: 'Seq Persian ' + fa500, barcode: '96416',
      selling_price: 30, source_row: 3 }
  ]);
  check('in-file persian sequence duplicate_in_file',
    seqPersian.inserted === 1 && seqPersian.skipped === 1 &&
    seqPersian.skippedSummary.duplicate_in_file === 1,
    JSON.stringify(seqPersian));
}

console.log('phase96 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
