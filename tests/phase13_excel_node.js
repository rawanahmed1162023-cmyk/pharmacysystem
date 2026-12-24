#!/usr/bin/env node
// -*- coding: utf-8 -*-
/*
Phase 13 — Real Node helper for the Excel export/import battery
================================================================

Runs REAL production code, no re-implementation:

  * database.js (real schema on disk, electron stubbed like the
    phase 3B battery) seeded with varied data (Arabic text, decimal
    money, NULLs, commas/quotes for CSV escaping).
  * xlsx.js required directly: buildXlsx / parseXlsx.
  * The export core (EXPORT_TABLES, collectExportTables,
    buildCsvText, writeExportCsvFolder) extracted VERBATIM from
    index.js and evaluated, then run against the real database.
  * The medicines-import core (importMedicineRows) and the xlsx
    table->objects mapping (medicineObjectsFromTableRows +
    MEDICINE_IMPORT_HEADER_ALIASES) extracted VERBATIM from
    index.js and evaluated with the real db injected, so the
    exported medicines sheet is re-imported into a second, empty
    production database through the exact production path that
    the medicines:importXlsx channel uses after parseXlsx.
  * Corrupt xlsx inputs (random bytes, truncated ZIP, ZIP without
    a workbook) must be rejected by parseXlsx with a clear Arabic
    error and must import nothing.
  * A real-Excel-style file is also produced by openpyxl on the
    Python side (sharedStrings style); when its path is passed as
    argv[3], parseXlsx must read it correctly too.

Usage:
  NODE_PATH=<dir-with-better-sqlite3> node tests/phase13_excel_node.js <workdir> [openpyxl-made.xlsx]

Prints one line: RESULT_JSON {...}
Exit code 0 = helper itself ran; individual outcomes are fields
in the JSON for the Python battery to assert on.
*/
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const REPO = path.join(__dirname, '..');
const workdir = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'ph13-'));
const openpyxlFile = process.argv[3] || null;

fs.mkdirSync(workdir, { recursive: true });

const result = { workdir, checks: {} };

// --- Electron stub: getPath('userData') -> mutable temp dir --------
let fakeUserData = fs.mkdtempSync(path.join(workdir, 'db1-'));

const electronStub = { app: { getPath: () => fakeUserData } };
const originalLoad = Module._load;

Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return electronStub;
  }

  return originalLoad.apply(this, arguments);
};

const DATABASE_JS = path.join(REPO, 'database.js');

function loadDatabase() {
  delete require.cache[require.resolve(DATABASE_JS)];
  return require(DATABASE_JS);
}

// --- Extract production code verbatim from index.js -----------------
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');

function extractFunction(src, startMarker) {
  const start = src.indexOf(startMarker);

  if (start < 0) {
    throw new Error('extraction start not found: ' + startMarker);
  }

  const end = src.indexOf('\n}\n', start);

  if (end < 0) {
    throw new Error('extraction end not found: ' + startMarker);
  }

  return src.slice(start, end + 3);
}

const exportBlockStart = INDEX_JS.indexOf('const EXPORT_TABLES = [');
const exportBlockEnd = INDEX_JS.indexOf(
  '// ===== نهاية نواة التصدير الشامل ====='
);

if (exportBlockStart < 0 || exportBlockEnd < 0) {
  throw new Error('export core block markers not found in index.js');
}

const exportCore = new Function(
  'fs', 'path',
  extractFunction(INDEX_JS, 'function fsyncFile(') +
  extractFunction(INDEX_JS, 'function fsyncDirBestEffort(') +
  extractFunction(INDEX_JS, 'function writeFileAtomic(') +
  INDEX_JS.slice(exportBlockStart, exportBlockEnd) +
  '\nreturn { EXPORT_TABLES, collectExportTables, collectExportTablesChunked, buildCsvText, writeExportCsvFolder };'
)(fs, path);

const importCore = new Function(
  'db', 'readAllSettings', 'logAudit',
  extractFunction(INDEX_JS, 'function roundedSellingPriceCents(') +
  extractFunction(INDEX_JS, 'function roundedSellingPrice(') +
  extractFunction(INDEX_JS, 'function validateStripDefinition(') +
  extractFunction(INDEX_JS, 'function validateTabletDefinition(') +
  extractFunction(INDEX_JS, 'function hasMoreThanTwoDecimals(') +
  extractFunction(INDEX_JS, 'function cleanMedicineBarcode(') +
  extractFunction(INDEX_JS, 'function defaultMinStockFromSettings(') +
  // اعتماديات النواة الحالية: هوية الاسم (رحلة الدواء)
  // وتطبيع/ملخص دفعة Excel (109).
  extractFunction(INDEX_JS, 'function hasRealMedicineLetterOrNumber(') +
  extractFunction(INDEX_JS, 'function normalizeImportDigits(') +
  extractFunction(INDEX_JS, 'function parseImportNumber(') +
  extractFunction(INDEX_JS, 'function sanitizeImportMeta(') +
  extractFunction(INDEX_JS, 'function importFileSummary(') +
  extractFunction(INDEX_JS, 'function importMedicineRows(') +
  '\nreturn importMedicineRows;'
);

function extractConst(src, startMarker) {
  const start = src.indexOf(startMarker);

  if (start < 0) {
    throw new Error('const extraction start not found: ' + startMarker);
  }

  const end = src.indexOf('\n};\n', start);

  if (end < 0) {
    throw new Error('const extraction end not found: ' + startMarker);
  }

  return src.slice(start, end + 4);
}

const mappingCore = new Function(
  extractConst(INDEX_JS, 'const MEDICINE_IMPORT_HEADER_ALIASES') +
  '\n' +
  extractFunction(INDEX_JS, 'function medicineObjectsFromTableRows(') +
  '\nreturn medicineObjectsFromTableRows;'
)();

const { buildXlsx, parseXlsx } = require(path.join(REPO, 'xlsx.js'));

// --- Seed database 1 --------------------------------------------------
const db = loadDatabase();
result.dbPath = db.__dbPath;

const seed = db.transaction(() => {
  const med = db.prepare(`
    INSERT INTO medicines (name, barcode, purchase_price, selling_price, min_stock)
    VALUES (?, ?, ?, ?, ?)
  `);

  const m1 = med.run('بانادول إكسترا ٥٠٠ مجم', '622100000001', 18.25, 25.50, 10).lastInsertRowid;
  const m2 = med.run('Vitamin C, "1000mg" effervescent', '622100000002', 30, 41.00, 5).lastInsertRowid;
  const m3 = med.run('شراب كحة للأطفال', null, 12.10, 20.00, 3).lastInsertRowid;

  const supplier = db.prepare(
    'INSERT INTO suppliers (name, phone, address, notes) VALUES (?, ?, ?, ?)'
  ).run('شركة الأدوية المتحدة', '01001234567', 'القاهرة', null).lastInsertRowid;

  const batch = db.prepare(`
    INSERT INTO batches (medicine_id, batch_number, quantity, purchase_price, selling_price, expiry_date)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const b1 = batch.run(m1, 'B-2026-01', 100, 18.25, 25.50, '2027-06-30').lastInsertRowid;
  const b2 = batch.run(m2, 'B-2026-02', 50, 30, 40.75, '2026-12-31').lastInsertRowid;

  const purchase = db.prepare(
    'INSERT INTO purchases (supplier_id, invoice_number, total, notes) VALUES (?, ?, ?, ?)'
  ).run(supplier, 'INV-9001', 2425.00, 'فاتورة تجريبية').lastInsertRowid;

  db.prepare(`
    INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, quantity, purchase_price, selling_price, expiry_date)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(purchase, m1, b1, 100, 18.25, 25.50, '2027-06-30');

  const customer = db.prepare(
    'INSERT INTO customers (name, phone, notes) VALUES (?, ?, ?)'
  ).run('عميل آجل تجريبي', '01112223334', null).lastInsertRowid;

  const sale = db.prepare(`
    INSERT INTO sales (total, discount, paid_cash, paid_card, customer_id, deferred_amount, customer_name)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const s1 = sale.run(66.25, 0, 66.25, 0, null, 0, null).lastInsertRowid;
  const s2 = sale.run(40.75, 0, 0, 0, customer, 40.75, 'عميل آجل تجريبي').lastInsertRowid;

  const saleItem = db.prepare(`
    INSERT INTO sale_items (sale_id, medicine_id, medicine_name, quantity, unit_price, line_total, unit_cost, cost_recorded)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const si1 = saleItem.run(s1, m1, 'بانادول إكسترا ٥٠٠ مجم', 2, 25.50, 51.00, 18.25, 1).lastInsertRowid;
  saleItem.run(s1, m3, 'شراب كحة للأطفال', 1, 15.25, 15.25, 12.10, 1);
  saleItem.run(s2, m2, 'Vitamin C, "1000mg" effervescent', 1, 40.75, 40.75, 30, 1);

  db.prepare(`
    INSERT INTO sale_item_batches (sale_item_id, batch_id, quantity, unit_cost)
    VALUES (?, ?, ?, ?)
  `).run(si1, b1, 2, 18.25);

  const saleReturn = db.prepare(
    'INSERT INTO sale_returns (sale_id, total_refund, reason, cash_refund, card_refund, deferred_credit) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(s1, 25.50, 'مرتجع تجريبي', 25.50, 0, 0).lastInsertRowid;

  const returnItem = db.prepare(`
    INSERT INTO sale_return_items (sale_return_id, sale_item_id, quantity, unit_price, line_total)
    VALUES (?, ?, ?, ?, ?)
  `).run(saleReturn, si1, 1, 25.50, 25.50).lastInsertRowid;

  db.prepare(`
    INSERT INTO sale_return_item_batches (sale_return_item_id, batch_id, quantity, unit_cost)
    VALUES (?, ?, ?, ?)
  `).run(returnItem, b1, 1, 18.25);

  db.prepare(
    'INSERT INTO customer_payments (customer_id, amount, notes) VALUES (?, ?, ?)'
  ).run(customer, 20.25, 'دفعة جزئية');

  db.prepare(
    'INSERT INTO expenses (title, amount, category, notes) VALUES (?, ?, ?, ?)'
  ).run('إيجار المحل', 3500.50, 'إيجار', null);

  const cashbox = db.prepare(`
    INSERT INTO cashbox_transactions (direction, source, reference_id, amount, notes)
    VALUES (?, ?, ?, ?, ?)
  `);
  cashbox.run('in', 'sale', s1, 66.25, null);
  cashbox.run('out', 'expense', 1, 3500.50, null);

  db.prepare(`
    INSERT INTO inventory_counts (medicine_id, batch_id, counted_quantity, system_quantity, difference, reason)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(m1, b1, 98, 100, -2, 'جرد تجريبي');
});

seed();

// Expected values straight from the seeded DB (for the Python side).
result.tableCounts = {};
result.moneySumsCents = {};

for (const table of exportCore.EXPORT_TABLES) {
  result.tableCounts[table] = db
    .prepare('SELECT COUNT(*) AS c FROM ' + table).get().c;
}

const sumCents = (sql) => Math.round(db.prepare(sql).get().s * 100);

result.moneySumsCents = {
  sales_total: sumCents('SELECT COALESCE(SUM(total),0) AS s FROM sales'),
  purchases_total: sumCents('SELECT COALESCE(SUM(total),0) AS s FROM purchases'),
  expenses_amount: sumCents('SELECT COALESCE(SUM(amount),0) AS s FROM expenses'),
  customer_payments_amount: sumCents('SELECT COALESCE(SUM(amount),0) AS s FROM customer_payments'),
  medicines_selling: sumCents('SELECT COALESCE(SUM(selling_price),0) AS s FROM medicines')
};

result.originalMedicines = db.prepare(`
  SELECT name, barcode, purchase_price, selling_price, min_stock
  FROM medicines ORDER BY id
`).all();

// --- Production export: collect + buildXlsx + CSV folder -------------
const tables = exportCore.collectExportTables(db);

result.exportTables = tables.map((t) => ({
  name: t.name, columns: t.columns, rowCount: t.rows.length
}));

const xlsxPath = path.join(workdir, 'export.xlsx');

fs.writeFileSync(
  xlsxPath,
  buildXlsx(tables.map((t) => ({ name: t.name, rows: [t.columns, ...t.rows] })))
);

result.xlsxPath = xlsxPath;

const csvDir = path.join(workdir, 'csv-export');

exportCore.writeExportCsvFolder(csvDir, tables);
result.csvDir = csvDir;
result.csvFiles = fs.readdirSync(csvDir).sort();

// parseXlsx on the production export: first sheet must be medicines,
// in the same string-row shape the CSV parser produces.
const parsed = parseXlsx(fs.readFileSync(xlsxPath));

result.parsedFirstSheetRows = parsed.length;
result.parsedHeader = parsed[0];

// --- Round trip: re-import the medicines sheet into an empty DB ------
const medicinesBefore = result.originalMedicines.length;

db.close();
fakeUserData = fs.mkdtempSync(path.join(workdir, 'db2-'));

const db2 = loadDatabase();
const auditRows = [];
const importWithDb2 = importCore(
  db2,
  () => ({ low_stock_default: '10' }),
  (action, entity, entityId, details) => {
    auditRows.push({ action, entity, details });
    db2.prepare(`
      INSERT INTO audit_log (user_id, username, action, entity, entity_id, details)
      VALUES (NULL, 'test', ?, ?, ?, ?)
    `).run(action, entity, entityId, details);
  }
);

const medicineObjects = mappingCore(parsed);
const importResult = importWithDb2(medicineObjects, 'Excel');

result.roundTrip = {
  inserted: importResult.inserted,
  skipped: importResult.skipped,
  errors: importResult.errors,
  auditActions: auditRows.map((r) => r.action),
  medicines: db2.prepare(`
    SELECT name, barcode, purchase_price, selling_price, min_stock
    FROM medicines ORDER BY id
  `).all(),
  expectedCount: medicinesBefore
};

db2.close();

// --- Corrupt xlsx handling ----------------------------------------------
function expectReject(label, buffer) {
  try {
    parseXlsx(buffer);
    result.checks[label] = { rejected: false };
  } catch (error) {
    result.checks[label] = { rejected: true, message: error.message };
  }
}

expectReject('randomBytes', Buffer.from('هذه ليست ملف اكسل at all #### 1234567890'));
expectReject('truncatedZip', fs.readFileSync(xlsxPath).subarray(0, 200));
expectReject(
  'zipWithoutWorkbook',
  buildXlsx([{ name: 'x', rows: [['a']] }]).subarray(0, 60)
);

// A medicines import attempted from corrupt rows must never happen:
// parseXlsx throws before mapping/import, so db2 (already closed)
// is untouched — verified on the Python side via a fresh count in
// a third database is unnecessary; instead verify mapping+import
// are only reachable after a successful parse by construction and
// that a garbage parse leaves a brand-new DB empty:
fakeUserData = fs.mkdtempSync(path.join(workdir, 'db3-'));
const db3 = loadDatabase();
let corruptImportError = null;

try {
  const rows = parseXlsx(Buffer.from('garbage bytes, not a zip........'));
  importCore(db3, () => ({}), () => {})(mappingCore(rows), 'Excel');
} catch (error) {
  corruptImportError = error.message;
}

result.corruptImport = {
  error: corruptImportError,
  medicinesInDb: db3.prepare('SELECT COUNT(*) AS c FROM medicines').get().c
};

db3.close();

// --- Zero purchase_price column: export must re-import -------------
// medicines.purchase_price stays 0 in production (add/receiving do
// not write it). Export must substitute the last positive
// purchase_items price, or leave it empty when never purchased,
// instead of exporting a 0 that the importer itself rejects.
(async () => {
  fakeUserData = fs.mkdtempSync(path.join(workdir, 'db4-'));
  const db4 = loadDatabase();
  const med4 = db4.prepare(
    'INSERT INTO medicines (name, barcode, purchase_price, selling_price, min_stock) VALUES (?, ?, ?, ?, ?)'
  );
  const z1 = med4.run('دواء عموده صفر', '000622100000101', 0, 55.50, 7).lastInsertRowid;
  const z2 = med4.run('دواء بلا شراء', '000622100000102', 0, 20.00, 3).lastInsertRowid;
  const z3 = med4.run('دواء عموده موجب', '000622100000103', 12.10, 19.50, 9).lastInsertRowid;
  const sup4 = db4.prepare(
    "INSERT INTO suppliers (name) VALUES ('مورد مرحلة 13')"
  ).run().lastInsertRowid;
  const pur4 = db4.prepare(
    "INSERT INTO purchases (supplier_id, invoice_number, total) VALUES (?, 'INV-13-Z', 0)"
  ).run(sup4).lastInsertRowid;
  const batch4 = db4.prepare(
    'INSERT INTO batches (medicine_id, batch_number, quantity, purchase_price, selling_price, expiry_date) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const zb1 = batch4.run(z1, 'Z-1', 21, 40.25, 55.50, '2027-02-28').lastInsertRowid;
  const zb3 = batch4.run(z3, 'Z-3', 10, 99.99, 19.50, '2027-01-31').lastInsertRowid;
  const item4 = db4.prepare(
    'INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, quantity, purchase_price, selling_price, expiry_date) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  item4.run(pur4, z1, zb1, 10, 35.00, 55.50, '2027-01-31');
  item4.run(pur4, z1, zb1, 10, 40.25, 55.50, '2027-02-28');
  // A later zero-priced item must not hide the last POSITIVE price.
  item4.run(pur4, z1, zb1, 1, 0, 55.50, '2027-03-31');
  item4.run(pur4, z3, zb3, 10, 99.99, 19.50, '2027-01-31');

  const syncTables = exportCore.collectExportTables(db4);
  const chunkedTables = await exportCore.collectExportTablesChunked(db4);
  const medSheet = (tables) => tables.find((t) => t.name === 'medicines');
  const priceOf = (sheet, name) => {
    const nameIdx = sheet.columns.indexOf('name');
    const priceIdx = sheet.columns.indexOf('purchase_price');
    const row = sheet.rows.find((r) => r[nameIdx] === name);
    return row ? row[priceIdx] : undefined;
  };
  const zeroExport = {
    sync: {
      z1: priceOf(medSheet(syncTables), 'دواء عموده صفر'),
      z2: priceOf(medSheet(syncTables), 'دواء بلا شراء'),
      z3: priceOf(medSheet(syncTables), 'دواء عموده موجب')
    },
    chunked: {
      z1: priceOf(medSheet(chunkedTables), 'دواء عموده صفر'),
      z2: priceOf(medSheet(chunkedTables), 'دواء بلا شراء'),
      z3: priceOf(medSheet(chunkedTables), 'دواء عموده موجب')
    },
    csv: exportCore.buildCsvText(medSheet(syncTables))
  };

  const zeroXlsx = buildXlsx(syncTables.map((t) => ({
    name: t.name, rows: [t.columns, ...t.rows]
  })));
  db4.close();

  fakeUserData = fs.mkdtempSync(path.join(workdir, 'db5-'));
  const db5 = loadDatabase();
  const import5 = importCore(db5, () => ({ low_stock_default: '10' }), () => {});
  const zeroImport = import5(
    mappingCore(parseXlsx(zeroXlsx)), 'Excel');
  // Explicit zero in a file is still rejected (import not weakened).
  const explicitZero = import5([{
    name: 'دواء صفر صريح', barcode: '000622100000199',
    selling_price: 10, purchase_price: 0, min_stock: 1
  }], 'Excel');
  result.zeroPurchase = {
    export: zeroExport,
    imported: zeroImport.inserted,
    skipped: zeroImport.skipped,
    errors: zeroImport.errors,
    medicines: db5.prepare(
      'SELECT name, barcode, purchase_price, selling_price, min_stock FROM medicines ORDER BY id'
    ).all(),
    explicitZero: {
      inserted: explicitZero.inserted,
      errors: explicitZero.errors
    }
  };
  db5.close();

  finishOpenpyxlAndPrint();
})().catch((error) => { console.error(error); process.exit(1); });

// --- openpyxl-produced file (sharedStrings style), if provided ---------
function finishOpenpyxlAndPrint() {
if (openpyxlFile) {
  try {
    result.openpyxlParsed = parseXlsx(fs.readFileSync(openpyxlFile));
  } catch (error) {
    result.openpyxlParsed = { error: error.message };
  }
}

console.log('RESULT_JSON ' + JSON.stringify(result));
}
