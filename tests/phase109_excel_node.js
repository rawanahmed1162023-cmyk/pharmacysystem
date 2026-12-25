'use strict';
// المرحلة 109 (2.19.28): دفعة Excel 1 و2 و3 — معالجات حقيقية
// من index.js على قاعدة database.js الحقيقية، ودوال CSV من
// index.html مستخرجة حرفيًا، وملفات xlsx مصنوعة ببنية حقيقية
// (أوراق/أعمدة مخفية) عبر buildZip من xlsx.js.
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

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase109-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 0 })
};
const app = {
  getPath: () => tempDir,
  setPath: () => {},
  getVersion: () => '2.19.28-test',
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
const { buildXlsx, parseXlsx, parseXlsxRows, buildZip } =
  require(path.join(REPO, 'xlsx.js'));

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
  '\n;__exports.buildExportReadmeTable = buildExportReadmeTable;');
// دوال CSV من الواجهة حرفيًا: المحلّل والمستعارات والتحويل
// وفك الترميز، كما تعمل في المتصفح تمامًا.
eval(sliceBetween(INDEX_HTML, 'function parseCsvText(',
  'function readTextFile(') +
  '\n;__exports.csvRowsToMedicines = csvRowsToMedicines;' +
  '\n;__exports.decodeCsvBytes = decodeCsvBytes;');
const call = (channel, ...args) => handlers[channel](null, ...args);
const one = (sql, ...args) => db.prepare(sql).get(...args);
const medByName = (name) =>
  one('SELECT * FROM medicines WHERE name = ?', name);
const medCount = () =>
  one('SELECT COUNT(*) AS c FROM medicines').c;

const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner', 'المالك', ?, 'owner')`)
  .run(__exports.hashPassword('owner-pass-109')).lastInsertRowid);
const ownerUser = {
  id: ownerId, username: 'owner', display_name: 'المالك',
  startedAt: new Date().toISOString()
};
__exports.setUser(ownerUser);

// صانع xlsx بأوراق/أعمدة مخفية (buildXlsx لا يخفي شيئًا).
function craftXlsx(sheets) {
  const esc = (v) => String(v).replace(/&/g, '&amp;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const colName = (i) => String.fromCharCode(65 + i);
  const entries = [];
  const sheetTags = [];
  const relTags = [];
  const contentTypes = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
  ];
  sheets.forEach((sheet, si) => {
    contentTypes.push(
      '<Override PartName="/xl/worksheets/sheet' + (si + 1) +
      '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
    sheetTags.push(
      '<sheet name="' + esc(sheet.name) + '" sheetId="' + (si + 1) +
      '"' + (sheet.state ? ' state="' + sheet.state + '"' : '') +
      ' r:id="rId' + (si + 1) + '"/>');
    relTags.push(
      '<Relationship Id="rId' + (si + 1) +
      '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' +
      (si + 1) + '.xml"/>');
    const rowXml = sheet.rows.map((row, ri) => {
      const cells = row.map((value, ci) => {
        if (value === null || value === undefined) return '';
        const ref = colName(ci) + (ri + 1);
        return typeof value === 'number'
          ? '<c r="' + ref + '"><v>' + value + '</v></c>'
          : '<c r="' + ref + '" t="inlineStr"><is><t>' +
            esc(value) + '</t></is></c>';
      }).join('');
      return '<row r="' + (ri + 1) + '">' + cells + '</row>';
    }).join('');
    const colsXml = sheet.hiddenCols
      ? '<cols>' + sheet.hiddenCols.map((c) =>
          '<col min="' + c + '" max="' + c +
          '" hidden="1" width="0"/>').join('') + '</cols>'
      : '';
    entries.push({
      name: 'xl/worksheets/sheet' + (si + 1) + '.xml',
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        colsXml + '<sheetData>' + rowXml +
        '</sheetData></worksheet>', 'utf8')
    });
  });
  contentTypes.push('</Types>');
  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' + sheetTags.join('') + '</sheets></workbook>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    relTags.join('') + '</Relationships>';
  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
  return buildZip([
    { name: '[Content_Types].xml',
      data: Buffer.from(contentTypes.join(''), 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbook, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels',
      data: Buffer.from(rels, 'utf8') },
    ...entries
  ]).toString('base64');
}

// ===== 1أ) price=80 وحده يُرفض لغياب سعر البيع (قبول حرفي) =====
{
  expectThrow('1a CSV price-only rejected: missing selling price',
    () => __exports.csvRowsToMedicines(
      'name,price\nSupplierMed109,80\n'),
    'سعر البيع مطلوبان');
  check('1a nothing inserted by price-only CSV',
    !medByName('SupplierMed109'));
  const xlsx = craftXlsx([{ name: 'قائمة المورد', rows: [
    ['name', 'price'], ['SupplierXlsx109', 80]
  ] }]);
  expectThrow('1a XLSX price-only summary rejected',
    () => call('medicines:importXlsxSummary', xlsx),
    'سعر البيع مطلوبان');
  expectThrow('1a XLSX price-only import rejected',
    () => call('medicines:importXlsx', xlsx),
    'سعر البيع مطلوبان');
  check('1a nothing inserted by price-only XLSX',
    !medByName('SupplierXlsx109'));
}

// ===== 1ب) price/code متجاهلان معلنان، cost يعمل، هامش 2,000 =====
{
  // قائمة مورد: price=80 توريد، البيع الحقيقي 100، الشراء 80.
  // 100 علبة × 20 = 2,000 هامش كان يضيع لو دخلت price بيعًا.
  const medicines = __exports.csvRowsToMedicines(
    'name,code,price,selling_price,cost\n' +
    'MarginMed109,SUP-991,80,100,80\n');
  const meta = {
    ignoredColumns: medicines.ignoredColumns,
    rowErrors: medicines.rowErrors
  };
  const before = medCount();
  const summary = call('medicines:importSummary', medicines, meta);
  check('1b summary announces price and code ignored by name',
    summary.ignoredColumns.includes('price') &&
    summary.ignoredColumns.includes('code'),
    JSON.stringify(summary));
  check('1b summary writes nothing', medCount() === before);
  check('1b summary counts: 1 row, purchase present, sell>buy',
    summary.rowCount === 1 &&
    summary.withoutPurchasePrice === 0 &&
    summary.sellingNotAbovePurchase === 0,
    JSON.stringify(summary));
  const result = call('medicines:import', medicines, meta);
  const med = medByName('MarginMed109');
  check('1b inserted selling 100 purchase 80 (cost alias)',
    result.inserted === 1 && med.selling_price === 100 &&
    med.purchase_price === 80, JSON.stringify(med));
  check('1b margin on 100 boxes preserved: 2000',
    (med.selling_price - med.purchase_price) * 100 === 2000);
  check('1b supplier code did not become barcode',
    med.barcode === null, String(med.barcode));
  check('1b result numbers equal summary numbers',
    JSON.stringify(result.fileSummary) === JSON.stringify(summary),
    JSON.stringify(result.fileSummary));
}

// ===== 1ج) صف 12,50 المزحّف لا يدخل (قبول حرفي) =====
{
  const medicines = __exports.csvRowsToMedicines(
    'name,selling_price,purchase_price,min_stock\n' +
    'GoodShift109,30,20,5\n' +
    'PanadolShift109,12,50,8,10\n' +
    'ShortShift109,25\n');
  const meta = {
    ignoredColumns: medicines.ignoredColumns,
    rowErrors: medicines.rowErrors
  };
  const summary = call('medicines:importSummary', medicines, meta);
  check('1c summary counts 2 cell-count rows',
    summary.cellCountErrorRows === 2 && summary.rowCount === 1,
    JSON.stringify(summary));
  const result = call('medicines:import', medicines, meta);
  check('1c only the well-formed row inserted',
    result.inserted === 1 && medByName('GoodShift109') &&
    !medByName('PanadolShift109') && !medByName('ShortShift109'),
    JSON.stringify(result));
  check('1c shifted rows are errors with their row numbers',
    result.errors.length === 2 &&
    result.errors[0].row === 3 &&
    result.errors[0].kind === 'cell_count' &&
    result.errors[1].row === 4 &&
    result.errors[1].kind === 'cell_count',
    JSON.stringify(result.errors));
  check('1c error summary sums to error count',
    Object.values(result.errorSummary)
      .reduce((a, b) => a + b, 0) === result.errors.length &&
    result.errorSummary.cell_count === 2,
    JSON.stringify(result.errorSummary));
}

// ===== 1د) اسم عربي Windows-1256 سليم وإعادته بلا توأم =====
{
  // CSV كما يحفظه Excel على ويندوز عربي (ANSI/1256):
  // name,arabic_name,selling_price,purchase_price
  // Panadol1256,بنادول اكسترا,30,20
  const bytes = Buffer.from(
    'bmFtZSxhcmFiaWNfbmFtZSxzZWxsaW5nX3ByaWNlLHB1cmNoYXNlX3ByaWNl' +
    'ClBhbmFkb2wxMjU2LMjkx8/m4SDH39PK0ccsMzAsMjAK', 'base64');
  const text = __exports.decodeCsvBytes(new Uint8Array(bytes));
  check('1d 1256 bytes decode to clean Arabic, no replacement char',
    text.includes('بنادول اكسترا') && !text.includes('�'), text);
  const medicines = __exports.csvRowsToMedicines(text);
  const meta = {
    ignoredColumns: medicines.ignoredColumns,
    rowErrors: medicines.rowErrors
  };
  const first = call('medicines:import', medicines, meta);
  const med = medByName('Panadol1256');
  check('1d Arabic name stored intact',
    first.inserted === 1 && med.arabic_name === 'بنادول اكسترا',
    JSON.stringify(med));
  const again = call('medicines:import',
    __exports.csvRowsToMedicines(text), meta);
  check('1d re-import skips, no twin',
    again.inserted === 0 && again.skipped === 1 &&
    one("SELECT COUNT(*) AS c FROM medicines " +
      "WHERE name = 'Panadol1256'").c === 1,
    JSON.stringify(again));
  // UTF-8 عربي صارم لا يُفسد بمسار 1256.
  const utf8Text = __exports.decodeCsvBytes(new Uint8Array(
    Buffer.from('name,arabic_name,selling_price\n' +
      'Utf8Med109,فيتامين سي,40\n', 'utf8')));
  check('1d UTF-8 Arabic stays intact',
    utf8Text.includes('فيتامين سي') && !utf8Text.includes('�'),
    utf8Text);
  // اسم فيه � يُرفض برقم صفه ولا يدخل.
  const bad = call('medicines:import', [{
    name: 'مشوه�109', selling_price: 30, source_row: 7
  }, {
    name: 'CleanAfterBad109', selling_price: 30, source_row: 8
  }]);
  check('1d replacement-char name rejected, clean row inserted',
    bad.inserted === 1 && bad.errors.length === 1 &&
    bad.errors[0].row === 7 &&
    bad.errors[0].kind === 'name_encoding' &&
    !medByName('مشوه�109') && medByName('CleanAfterBad109'),
    JSON.stringify(bad));
}

// ===== 1هـ) ورقة مخفية 25.50 وظاهرة 30 يُستورد 30 (قبول حرفي) =====
{
  const xlsx = craftXlsx([
    { name: 'أسعار قديمة', state: 'hidden', rows: [
      ['name', 'selling_price', 'purchase_price'],
      ['HiddenSheetMed109', 25.5, 20]
    ] },
    { name: 'الأسعار الحالية', rows: [
      ['name', 'selling_price', 'purchase_price'],
      ['HiddenSheetMed109', 30, 20]
    ] }
  ]);
  const before = medCount();
  const summary = call('medicines:importXlsxSummary', xlsx);
  check('1e summary reports hidden sheet by name, writes nothing',
    summary.hiddenSheetNames.includes('أسعار قديمة') &&
    medCount() === before, JSON.stringify(summary));
  const result = call('medicines:importXlsx', xlsx);
  const med = medByName('HiddenSheetMed109');
  check('1e visible sheet price 30 imported, not hidden 25.50',
    result.inserted === 1 && med.selling_price === 30,
    JSON.stringify(med));
  check('1e 100 boxes keep the 450 difference',
    (30 - 25.5) * 100 === 450 &&
    med.selling_price * 100 === 3000);
  check('1e result numbers equal summary numbers',
    JSON.stringify(result.fileSummary) ===
      JSON.stringify({
        rowCount: summary.rowCount,
        ignoredColumns: summary.ignoredColumns,
        hiddenColumns: summary.hiddenColumns,
        hiddenSheetNames: summary.hiddenSheetNames,
        sheetName: summary.sheetName,
        otherVisibleSheetNames: summary.otherVisibleSheetNames,
        errorCells: summary.errorCells,
        withoutPurchasePrice: summary.withoutPurchasePrice,
        withoutPurchasePriceRows: summary.withoutPurchasePriceRows,
        sellingNotAbovePurchase: summary.sellingNotAbovePurchase,
        sellingNotAbovePurchaseRows:
          summary.sellingNotAbovePurchaseRows,
        cellCountErrorRows: summary.cellCountErrorRows
      }),
    JSON.stringify(result.fileSummary));
  const allHidden = craftXlsx([
    { name: 'مخفية', state: 'veryHidden', rows: [
      ['name', 'selling_price'], ['AllHidden109', 30]
    ] }
  ]);
  expectThrow('1e all-hidden workbook rejected clearly',
    () => call('medicines:importXlsx', allHidden),
    'كل أوراق ملف Excel مخفية');
  check('1e all-hidden inserted nothing', !medByName('AllHidden109'));
}

// ===== 1و) عمود مخفي يُفرَّغ ويُبلَّغ =====
{
  // عمود C (purchase_price قديم 50) مخفي: يُفرَّغ فيدخل
  // الشراء صفرًا معلنًا، لا 50 القديمة بصمت.
  const xlsx = craftXlsx([{ name: 'أدوية', hiddenCols: [3], rows: [
    ['name', 'selling_price', 'purchase_price', 'min_stock'],
    ['HiddenColMed109', 30, 50, 5]
  ] }]);
  const summary = call('medicines:importXlsxSummary', xlsx);
  check('1f summary reports hidden column C and no purchase price',
    summary.hiddenColumns.includes('C') &&
    summary.withoutPurchasePrice === 1,
    JSON.stringify(summary));
  const result = call('medicines:importXlsx', xlsx);
  const med = medByName('HiddenColMed109');
  check('1f hidden purchase 50 not imported; purchase 0, sell 30',
    result.inserted === 1 && med.purchase_price === 0 &&
    med.selling_price === 30 && med.min_stock === 5,
    JSON.stringify(med));
  // عمود سعر البيع نفسه مخفي: رفض صريح يذكر الأعمدة المخفية.
  const hiddenSell = craftXlsx([{ name: 'أدوية', hiddenCols: [2],
    rows: [
      ['name', 'selling_price'],
      ['HiddenSell109', 30]
    ] }]);
  expectThrow('1f hidden selling column rejected naming hidden cols',
    () => call('medicines:importXlsxSummary', hiddenSell),
    'أعمدة مخفية');
  check('1f hidden-sell inserted nothing', !medByName('HiddenSell109'));
}

// ===== 1ز) عمود مجهول «سعر الشراء (جنيه)» يُعلن لا يُرفض =====
{
  const medicines = __exports.csvRowsToMedicines(
    'name,selling_price,سعر الشراء (جنيه)\n' +
    'UnknownCol109,100,80\n');
  const meta = {
    ignoredColumns: medicines.ignoredColumns,
    rowErrors: medicines.rowErrors
  };
  const summary = call('medicines:importSummary', medicines, meta);
  check('1g unknown purchase column announced, row counted no-purchase',
    summary.ignoredColumns.includes('سعر الشراء (جنيه)') &&
    summary.withoutPurchasePrice === 1,
    JSON.stringify(summary));
  const result = call('medicines:import', medicines, meta);
  const med = medByName('UnknownCol109');
  check('1g row still imports (unknown column not rejected)',
    result.inserted === 1 && med.selling_price === 100 &&
    med.purchase_price === 0, JSON.stringify(med));
}

// ===== 1ح) بيع≤شراء يُعلن ولا يُمنع =====
{
  const medicines = __exports.csvRowsToMedicines(
    'name,selling_price,purchase_price\n' +
    'EqualPrice109,80,80\n' +
    'BelowPrice109,70,80\n' +
    'AbovePrice109,100,80\n');
  const meta = {
    ignoredColumns: medicines.ignoredColumns,
    rowErrors: medicines.rowErrors
  };
  const summary = call('medicines:importSummary', medicines, meta);
  check('1h summary counts sell<=buy = 2 of 3',
    summary.sellingNotAbovePurchase === 2 &&
    summary.withoutPurchasePrice === 0,
    JSON.stringify(summary));
  const result = call('medicines:import', medicines, meta);
  check('1h equal/below still import (owner clearance is legal)',
    result.inserted === 3 && medByName('EqualPrice109') &&
    medByName('BelowPrice109'), JSON.stringify(result));
  check('1h result numbers equal summary numbers',
    JSON.stringify(result.fileSummary) === JSON.stringify(summary));
}

// ===== 2أ) ملخص أسباب الأخطاء مجموعه عدد الأخطاء =====
{
  const result = call('medicines:import', [
    { name: '  ', selling_price: 10, source_row: 2 },
    { name: 'NoSell109', source_row: 3 },
    { name: 'NegSell109', selling_price: -5, source_row: 4 },
    { name: 'BadBuy109', selling_price: 10,
      purchase_price: 'abc', source_row: 5 },
    { name: 'FracMin109', selling_price: 10,
      min_stock: 2.5, source_row: 6 },
    { name: 'مشوه�109', selling_price: 10, source_row: 7 },
    { name: 'Decimals109', selling_price: 10,
      purchase_price: 8.255, source_row: 8 },
    { name: 'GoodAfter109', selling_price: 10,
      purchase_price: 8, source_row: 9 }
  ], { rowErrors: [{
    row: 10, reason: 'عدد خانات الصف لا يطابق الترويسة'
  }] });
  check('2a 8 errors, 1 inserted',
    result.errors.length === 8 && result.inserted === 1,
    JSON.stringify(result.errors));
  const sum = Object.values(result.errorSummary)
    .reduce((a, b) => a + b, 0);
  check('2a error summary sum equals error count',
    sum === result.errors.length, JSON.stringify(result.errorSummary));
  check('2a every reason kind present once',
    ['empty_name', 'selling_price_missing',
     'selling_price_not_positive', 'purchase_price_invalid',
     'min_stock_invalid', 'name_encoding',
     'purchase_price_decimals', 'cell_count']
      .every((kind) => result.errorSummary[kind] === 1),
    JSON.stringify(result.errorSummary));
  check('2a errors sorted by file row',
    result.errors.map((e) => e.row).join(',') ===
      '2,3,4,5,6,7,8,10',
    JSON.stringify(result.errors.map((e) => e.row)));
}

// ===== 2ب) أرقام عربية ١٢٫٥٠ = 12.50 أسعارًا وباركودًا =====
{
  const medicines = __exports.csvRowsToMedicines(
    'name,barcode,selling_price,purchase_price,min_stock\n' +
    'ArabicNum109,٦٢٢١٠٠٠٠٠٠٠١,١٢٫٥٠,٨٫٢٥,٥\n');
  const result = call('medicines:import', medicines, {
    ignoredColumns: medicines.ignoredColumns,
    rowErrors: medicines.rowErrors
  });
  const med = medByName('ArabicNum109');
  check('2b Arabic numerals import as 12.50 / 8.25 / min 5',
    result.inserted === 1 && med.selling_price === 12.5 &&
    med.purchase_price === 8.25 && med.min_stock === 5,
    JSON.stringify(med));
  check('2b Arabic barcode stored Latin for scanning',
    med.barcode === '622100000001', String(med.barcode));
  // نفسها كنص خام يصل الخادم مباشرة (مسار Excel النصي).
  const xlsx = craftXlsx([{ name: 'أدوية', rows: [
    ['name', 'barcode', 'selling_price', 'purchase_price'],
    ['ArabicXlsx109', '٦٢٢١٠٠٠٠٠٠٠٢', '١٢٫٥٠', '٨٫٢٥']
  ] }]);
  const xResult = call('medicines:importXlsx', xlsx);
  const xMed = medByName('ArabicXlsx109');
  check('2b XLSX Arabic text numerals import as 12.50 / 8.25',
    xResult.inserted === 1 && xMed.selling_price === 12.5 &&
    xMed.purchase_price === 8.25 &&
    xMed.barcode === '622100000002',
    JSON.stringify(xMed));
}

// ===== 3) نص «اقرأني» =====
{
  const readme = __exports.buildExportReadmeTable(
    '2026-12-24T00:00:00.000Z');
  const text = readme.rows.map((row) => row.join(' ')).join('\n');
  check('3 readme customer debt formula with deferred_credit',
    text.includes('deferred_credit') &&
    text.includes('sales.deferred_amount') &&
    text.includes('customer_payments') &&
    text.includes('6,000'), text);
  check('3 readme sales.total net vs items before discount',
    text.includes('sales.total') && text.includes('بعد الخصم') &&
    text.includes('sale_items'), text);
  check('3 readme stock from batches, medicines.quantity unused',
    text.includes('batches') &&
    text.includes('medicines.quantity') &&
    text.includes('لا يُستخدم'), text);
  check('3 readme re-import is definitions only, not restore',
    text.includes('تعريفات') && text.includes('لا تستعيد') &&
    text.includes('ليست استعادة'), text);
}

// ===== صلاحية الملخص: بلا جلسة يُرفض =====
{
  __exports.setUser(null);
  expectThrow('summary requires a permitted session',
    () => call('medicines:importSummary', [], {}));
  expectThrow('xlsx summary requires a permitted session',
    () => call('medicines:importXlsxSummary', 'AAAA'));
  __exports.setUser(ownerUser);
}

console.log('phase109 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
