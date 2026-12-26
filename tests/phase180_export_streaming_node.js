'use strict';
// المرحلة 180 (تصدير متدفق، بند 32): التصدير الشامل كان
// يجمع كل الجداول في الذاكرة ويبني XLSX/CSV متزامنًا،
// فقاعدة بملايين الصفوف تجمّد الواجهة وتنفد ذاكرة جهاز
// صيدلية صغير. الاختبار يشغّل كود الإنتاج الحقيقي
// (database.js + نواة التصدير المستخرجة حرفيًا من
// index.js + xlsx.js) على قاعدة فيها 200 ألف صف سجل
// عمليات وبيانات بشرية صعبة (عربي/فواصل/اقتباس/أسطر
// جديدة/NULL/خلية صيغة/جداول فارغة/مفتاح ترخيص سري)،
// ويقارن المتدفق بالقديم: CSV بايت ببايت، وXML أوراق
// XLSX جزءًا جزءًا، وتقسيم الورقة الكبيرة، واستيراد أول
// ورقة رغم ورقة تدقيق أكبر من سقف فك الضغط، وذروة
// الذاكرة والزمن في عمليات منفصلة لكل مسار.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const Module = require('module');
const { execFileSync } = require('child_process');
const { Writable } = require('stream');

const REPO = path.resolve(__dirname, '..');
const EXPORTED_AT = '2026-12-25T00:00:00.000Z';
const AUDIT_ROWS = 200000;

let checks = 0;
let failures = 0;
function check(name, cond, detail) {
  checks += 1;
  if (!cond) {
    failures += 1;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  } else {
    console.log('ok - ' + name);
  }
}

// better-sqlite3 من NODE_PATH عادة؛ احتياطي أدوات مساحة
// العمل حتى يعمل الاختبار وحده بلا إعداد.
try {
  require.resolve('better-sqlite3');
} catch (e) {
  const fallback = path.join(
    os.homedir(), 'workspace', 'tools', 'bs3', 'node_modules'
  );
  if (fs.existsSync(path.join(fallback, 'better-sqlite3'))) {
    process.env.NODE_PATH =
      fallback + path.delimiter + (process.env.NODE_PATH || '');
    Module._initPaths();
  }
}

const mode = process.argv[2] || 'parent';
const workdir = process.argv[3] ||
  fs.mkdtempSync(path.join(os.tmpdir(), 'ph180-export-'));
fs.mkdirSync(workdir, { recursive: true });
const dbHome = path.join(workdir, 'dbhome');
fs.mkdirSync(dbHome, { recursive: true });

const electronStub = { app: { getPath: () => dbHome } };
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return electronStub;
  }
  return originalLoad.apply(this, arguments);
};

function loadDatabase() {
  const dbPath = path.join(REPO, 'database.js');
  delete require.cache[require.resolve(dbPath)];
  return require(dbPath);
}

// استخراج نواة التصدير حرفيًا من index.js كما في phase13.
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
function extractFunction(src, startMarker) {
  const start = src.indexOf(startMarker);
  if (start < 0) throw new Error('start not found: ' + startMarker);
  const end = src.indexOf('\n}\n', start);
  if (end < 0) throw new Error('end not found: ' + startMarker);
  return src.slice(start, end + 3);
}
function extractArrayConst(src, startMarker) {
  const start = src.indexOf(startMarker);
  if (start < 0) throw new Error('start not found: ' + startMarker);
  const end = src.indexOf('\n];', start);
  if (end < 0) throw new Error('end not found: ' + startMarker);
  return src.slice(start, end + 3);
}
const exportBlockStart = INDEX_JS.indexOf('const EXPORT_TABLES = [');
const exportBlockEnd = INDEX_JS.indexOf(
  '// ===== نهاية نواة التصدير الشامل ====='
);
if (exportBlockStart < 0 || exportBlockEnd < 0) {
  throw new Error('export core markers not found');
}
const {
  buildXlsx, parseXlsx, writeXlsxStreaming
} = require(path.join(REPO, 'xlsx.js'));
const exportCore = new Function(
  'fs', 'path', 'writeXlsxStreaming',
  extractArrayConst(INDEX_JS, 'const SETTINGS_KEYS = [') + '\n' +
  extractFunction(INDEX_JS, 'function fsyncFile(') +
  extractFunction(INDEX_JS, 'async function fsyncFileAsync(') +
  extractFunction(INDEX_JS, 'function fsyncDirBestEffort(') +
  extractFunction(INDEX_JS, 'function writeFileAtomic(') +
  INDEX_JS.slice(exportBlockStart, exportBlockEnd) +
  '\nreturn { EXPORT_TABLES, collectExportTables, ' +
  'buildCsvText, writeExportCsvFolder, buildExportReadmeTable, ' +
  'streamExportCsvFolder, streamExportXlsx, fileChunkWriter };'
)(fs, path, writeXlsxStreaming);

function reportChild(extra) {
  const usage = process.resourceUsage();
  console.log('CHILD_JSON ' + JSON.stringify({
    mode,
    maxrssMB: Math.round(usage.maxRSS / 1024),
    ...extra
  }));
}

async function runChild() {
  const db = loadDatabase();
  const started = Date.now();
  try {
    if (mode === 'old-xlsx') {
      const tables = exportCore.collectExportTables(db);
      const buffer = buildXlsx([
        ...tables,
        exportCore.buildExportReadmeTable(EXPORTED_AT)
      ].map((t) => ({ name: t.name, rows: [t.columns, ...t.rows] })));
      fs.writeFileSync(path.join(workdir, 'old.xlsx'), buffer);
      reportChild({
        ms: Date.now() - started,
        rows: tables.reduce((s, t) => s + t.rows.length, 0)
      });
    } else if (mode === 'stream-xlsx') {
      const res = await exportCore.streamExportXlsx(
        db, path.join(workdir, 'stream.xlsx'),
        { exportedAt: EXPORTED_AT }
      );
      reportChild({ ms: Date.now() - started, rows: res.rows });
    } else if (mode === 'split-xlsx') {
      const res = await exportCore.streamExportXlsx(
        db, path.join(workdir, 'split.xlsx'),
        { exportedAt: EXPORTED_AT, maxRowsPerSheet: 50000 }
      );
      reportChild({ ms: Date.now() - started, rows: res.rows });
    } else if (mode === 'old-csv') {
      const tables = exportCore.collectExportTables(db);
      exportCore.writeExportCsvFolder(
        path.join(workdir, 'old-csv'),
        [...tables, exportCore.buildExportReadmeTable(EXPORTED_AT)]
      );
      reportChild({
        ms: Date.now() - started,
        rows: tables.reduce((s, t) => s + t.rows.length, 0)
      });
    } else if (mode === 'stream-csv') {
      const res = await exportCore.streamExportCsvFolder(
        db, path.join(workdir, 'stream-csv'),
        { exportedAt: EXPORTED_AT }
      );
      reportChild({ ms: Date.now() - started, rows: res.rows });
    } else {
      throw new Error('unknown mode ' + mode);
    }
  } finally {
    try { db.close(); } catch (e) { /* لا شيء */ }
  }
}

function seed() {
  const db = loadDatabase();
  const insertAudit = db.prepare(
    'INSERT INTO audit_log (username, action, entity, entity_id, details) ' +
    'VALUES (?, ?, ?, ?, ?)'
  );
  const detailBase =
    'بيع فاتورة من وردية الصباح، العميل دفع نقدًا واستلم الباقي، ' +
    'ملاحظة: "راجع الجرعة" قبل الصرف، والتفاصيل محفوظة للمراجعة ' +
    'عند تقفيل الوردية ومطابقة الدرج مع الخزينة آخر اليوم. ';
  const seedAll = db.transaction(() => {
    const med = db.prepare(
      'INSERT INTO medicines (name, barcode, purchase_price, ' +
      'selling_price, min_stock) VALUES (?, ?, ?, ?, ?)'
    );
    const m1 = med.run(
      'بانادول, "إكسترا"\nسطر ثانٍ', null, 50, 25.5, 10
    ).lastInsertRowid;
    med.run('=SUM(A1:A2)', '622100000009', 0, 10, 5);
    const supplier = db.prepare(
      'INSERT INTO suppliers (name, phone, address, notes) ' +
      'VALUES (?, ?, ?, ?)'
    ).run('شركة الأدوية, المتحدة', null, 'القاهرة\nالجيزة', null)
      .lastInsertRowid;
    const purchase = db.prepare(
      'INSERT INTO purchases (supplier_id, total) VALUES (?, ?)'
    ).run(supplier, 8000).lastInsertRowid;
    const batch = db.prepare(
      'INSERT INTO batches (medicine_id, batch_number, quantity, ' +
      'purchase_price, selling_price, expiry_date) ' +
      'VALUES (?, ?, ?, ?, ?, ?)'
    ).run(m1, 'B-180', 100, 80, 25.5, '2027-12-31').lastInsertRowid;
    db.prepare(
      'INSERT INTO purchase_items (purchase_id, medicine_id, ' +
      'batch_id, quantity, purchase_price, selling_price, ' +
      'expiry_date) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(purchase, m1, batch, 100, 80, 25.5, '2027-12-31');
    const setting = db.prepare(
      'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)'
    );
    setting.run('pharmacy_name', 'صيدلية النور, فرع "أ"');
    setting.run('license_key', 'SECRET-LICENSE-180');
    for (let i = 1; i <= AUDIT_ROWS; i += 1) {
      insertAudit.run(
        i % 97 === 0 ? null : 'cashier' + (i % 3),
        'sale_create',
        'sale',
        i,
        detailBase + 'رقم العملية ' + i
      );
    }
  });
  seedAll();
  db.close();
}

// أجزاء ZIP من الدليل المركزي: الاسم وحجم الفك وبصمة
// المحتوى المفكوك، بلا الاحتفاظ بالمحتوى كله.
function zipEntries(filePath) {
  const buffer = fs.readFileSync(filePath);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('no EOCD in ' + filePath);
  const count = buffer.readUInt16LE(eocd + 10);
  let pos = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  for (let n = 0; n < count; n += 1) {
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const uncompressedSize = buffer.readUInt32LE(pos + 24);
    const nameLength = buffer.readUInt16LE(pos + 28);
    const extraLength = buffer.readUInt16LE(pos + 30);
    const commentLength = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const name = buffer.toString('utf8', pos + 46, pos + 46 + nameLength);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = zlib.inflateRawSync(
      buffer.subarray(dataStart, dataStart + compressedSize)
    );
    entries.push({
      name,
      uncompressedSize,
      hash: crypto.createHash('sha256').update(data).digest('hex'),
      text: uncompressedSize < 2 * 1024 * 1024
        ? data.toString('utf8')
        : null,
      rowTags: name.startsWith('xl/worksheets/')
        ? countOccurrences(data, '<row ')
        : null
    });
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function countOccurrences(buffer, needle) {
  let count = 0;
  let index = 0;
  const needleBuffer = Buffer.from(needle);
  while (true) {
    index = buffer.indexOf(needleBuffer, index);
    if (index < 0) return count;
    count += 1;
    index += needleBuffer.length;
  }
}

function runMode(childMode) {
  let out;
  try {
    out = execFileSync(
      process.execPath,
      [__filename, childMode, workdir],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
    );
  } catch (error) {
    throw new Error(
      'child ' + childMode + ' failed: ' +
      String(error.stdout || '') + String(error.stderr || '')
    );
  }
  const line = out.split('\n').find((l) => l.startsWith('CHILD_JSON '));
  if (!line) {
    throw new Error('child ' + childMode + ' gave no JSON: ' + out);
  }
  return JSON.parse(line.slice('CHILD_JSON '.length));
}

// سباق مهلة: تعليق drain كان لا ينتهي أبدًا، فأي انتظار
// بلا مهلة في الاختبار نفسه كان سيعلّق الاختبار بدل
// إثبات العيب.
function withTimeout(promise, ms, label) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('timeout: ' + label)), ms
      );
    })
  ]).finally(() => clearTimeout(timer));
}

function hashFile(filePath) {
  return crypto.createHash('sha256')
    .update(fs.readFileSync(filePath)).digest('hex');
}

async function runParent() {
  seed();
  const oldXlsx = runMode('old-xlsx');
  const streamXlsx = runMode('stream-xlsx');
  const splitXlsx = runMode('split-xlsx');
  const oldCsv = runMode('old-csv');
  const streamCsv = runMode('stream-csv');
  console.log('measurements ' + JSON.stringify({
    oldXlsx, streamXlsx, splitXlsx, oldCsv, streamCsv
  }));

  check('rows counted equally (xlsx)',
    oldXlsx.rows === streamXlsx.rows && streamXlsx.rows > AUDIT_ROWS,
    oldXlsx.rows + ' vs ' + streamXlsx.rows);
  check('rows counted equally (csv)',
    oldCsv.rows === streamCsv.rows);
  check('stream xlsx peak RSS well below old',
    streamXlsx.maxrssMB < oldXlsx.maxrssMB * 0.6,
    streamXlsx.maxrssMB + 'MB vs old ' + oldXlsx.maxrssMB + 'MB');
  check('stream xlsx peak RSS under 450MB',
    streamXlsx.maxrssMB < 450, streamXlsx.maxrssMB + 'MB');
  check('stream csv peak RSS well below old',
    streamCsv.maxrssMB < oldCsv.maxrssMB * 0.6,
    streamCsv.maxrssMB + 'MB vs old ' + oldCsv.maxrssMB + 'MB');
  check('stream xlsx finishes in reasonable time',
    streamXlsx.ms < 120000, streamXlsx.ms + 'ms');

  // XLSX: نفس الأجزاء بالترتيب ونفس XML مفكوكًا حرفيًا.
  const oldEntries = zipEntries(path.join(workdir, 'old.xlsx'));
  const streamEntries = zipEntries(path.join(workdir, 'stream.xlsx'));
  check('xlsx entry names and order identical',
    JSON.stringify(oldEntries.map((e) => e.name)) ===
    JSON.stringify(streamEntries.map((e) => e.name)));
  check('xlsx entry XML identical part by part',
    oldEntries.every((e, i) => e.hash === streamEntries[i].hash &&
      e.uncompressedSize === streamEntries[i].uncompressedSize));
  const workbook = streamEntries.find(
    (e) => e.name === 'xl/workbook.xml'
  ).text;
  check('medicines is first sheet, readme last',
    workbook.indexOf('name="medicines"') <
      workbook.indexOf('name="audit_log"') &&
    workbook.indexOf('name="اقرأني"') >
      workbook.indexOf('name="settings"'));
  const auditEntry = streamEntries.find(
    (e) => e.rowTags === AUDIT_ROWS + 1
  );
  check('audit sheet holds every row plus header', !!auditEntry);
  check('audit sheet exceeds 64MB import inflate cap',
    auditEntry && auditEntry.uncompressedSize > 64 * 1024 * 1024,
    auditEntry && String(auditEntry.uncompressedSize));

  // استيراد أول ورقة رغم ضخامة باقي الأوراق.
  const parsed = parseXlsx(
    fs.readFileSync(path.join(workdir, 'stream.xlsx'))
  );
  check('parseXlsx reads medicines from huge export',
    parsed.sheetName === 'medicines' && parsed.length >= 3 &&
    parsed[1].some((c) => String(c).includes('بانادول')));
  check('parseXlsx reports other visible sheets',
    parsed.otherVisibleSheetNames.includes('audit_log'));

  // تقسيم الورقة الكبيرة عند حد أصغر للاختبار.
  const splitEntries = zipEntries(path.join(workdir, 'split.xlsx'));
  const splitWorkbook = splitEntries.find(
    (e) => e.name === 'xl/workbook.xml'
  ).text;
  const auditParts = [...splitWorkbook.matchAll(
    /name="(audit_log(?: \(\d+\))?)"/g
  )].map((m) => m[1]);
  check('split names audit parts sequentially',
    auditParts.length >= 4 && auditParts[0] === 'audit_log' &&
    auditParts[1] === 'audit_log (2)',
    auditParts.join(','));
  const sheetEntries = splitEntries.filter(
    (e) => e.name.startsWith('xl/worksheets/')
  );
  const totalRowTags = sheetEntries.reduce(
    (s, e) => s + e.rowTags, 0
  );
  const expectedRowTags = streamEntries
    .filter((e) => e.name.startsWith('xl/worksheets/'))
    .reduce((s, e) => s + e.rowTags, 0) +
    (auditParts.length - 1); // ترويسات مكررة
  check('split loses and duplicates no row',
    totalRowTags === expectedRowTags,
    totalRowTags + ' vs ' + expectedRowTags);
  check('no split sheet exceeds injected limit',
    sheetEntries.every((e) => e.rowTags <= 50000));

  // CSV: بايت ببايت لكل ملف.
  const oldFiles = fs.readdirSync(path.join(workdir, 'old-csv')).sort();
  const streamFiles = fs.readdirSync(
    path.join(workdir, 'stream-csv')
  ).sort();
  check('csv file lists identical',
    JSON.stringify(oldFiles) === JSON.stringify(streamFiles),
    streamFiles.join(','));
  check('csv files byte-identical',
    oldFiles.every((name) =>
      hashFile(path.join(workdir, 'old-csv', name)) ===
      hashFile(path.join(workdir, 'stream-csv', name))));

  const medicinesCsv = fs.readFileSync(
    path.join(workdir, 'stream-csv', 'medicines.csv'), 'utf8'
  );
  check('csv keeps Arabic, comma, quote, newline escaping',
    medicinesCsv.includes('"بانادول, ""إكسترا""\nسطر ثانٍ"'));
  check('csv formula cell is apostrophe-guarded',
    medicinesCsv.includes("'=SUM(A1:A2)"));
  check('csv purchase price is last positive purchase (80)',
    /,80,25\.5,/.test(medicinesCsv), medicinesCsv.split('\r\n')[1]);
  const emptyCsv = fs.readFileSync(
    path.join(workdir, 'stream-csv', 'sale_items.csv'), 'utf8'
  );
  check('empty table csv is BOM + header + CRLF only',
    emptyCsv.startsWith('﻿') &&
    emptyCsv.endsWith('\r\n') &&
    emptyCsv.split('\r\n').filter(Boolean).length === 1);
  const settingsCsv = fs.readFileSync(
    path.join(workdir, 'stream-csv', 'settings.csv'), 'utf8'
  );
  check('settings secret never exported (csv)',
    !settingsCsv.includes('SECRET-LICENSE-180') &&
    settingsCsv.includes('صيدلية النور'));
  const settingsSheet = streamEntries[streamEntries.length - 2];
  check('settings secret never exported (xlsx)',
    settingsSheet.text !== null &&
    !settingsSheet.text.includes('SECRET-LICENSE-180'));
  const auditCsvHead = fs.readFileSync(
    path.join(workdir, 'stream-csv', 'audit_log.csv')
  ).subarray(0, 4096).toString('utf8');
  check('csv has no search_norm shadow column',
    !auditCsvHead.split('\r\n')[0].includes('search_norm'));

  // غلطات بشر/حواف الكاتب المتدفق نفسه.
  let mismatchThrew = false;
  try {
    await writeXlsxStreaming(
      [{ name: 'x', rowCount: 5, rows: [['a'], [1]] }],
      async () => {}
    );
  } catch (e) { mismatchThrew = true; }
  check('rowCount larger than rows throws, no silent short file',
    mismatchThrew);
  mismatchThrew = false;
  try {
    await writeXlsxStreaming(
      [{ name: 'x', rowCount: 2, rows: [['a'], [1], [2]] }],
      async () => {}
    );
  } catch (e) { mismatchThrew = true; }
  check('rowCount smaller than rows throws', mismatchThrew);

  // قرص ممتلئ/فلاشة اتشالت أثناء البثّ: drain لا يأتي
  // أبدًا بعد error/close، فالانتظار وحده كان يعلّق
  // التصدير وتجميد الكتابة للأبد (عيب بوابة كريم).
  const neverDrains = () => new Writable({
    highWaterMark: 1,
    write(chunk, encoding, callback) { /* لا تصريف أبدًا */ }
  });
  {
    const fake = neverDrains();
    const writer = exportCore.fileChunkWriter(fake);
    const started = Date.now();
    const writing = writer.write(Buffer.alloc(1024));
    setTimeout(
      () => fake.destroy(new Error('flash removed')), 50
    );
    let caught = null;
    try {
      await withTimeout(writing, 3000, 'drain vs error');
    } catch (e) { caught = e; }
    check('writer drain wait rejects on stream error, no hang',
      !!caught && caught.message === 'flash removed' &&
      Date.now() - started < 3000,
      caught && caught.message);
  }
  {
    const fake = neverDrains();
    const writer = exportCore.fileChunkWriter(fake);
    const writing = writer.write(Buffer.alloc(1024));
    setTimeout(() => fake.destroy(), 50);
    let caught = null;
    try {
      await withTimeout(writing, 3000, 'drain vs close');
    } catch (e) { caught = e; }
    check('writer drain wait rejects on close without error',
      !!caught && !/timeout/.test(caught.message),
      caught && caught.message);
  }
  if (fs.existsSync('/dev/full')) {
    const writer = exportCore.fileChunkWriter(
      fs.createWriteStream('/dev/full')
    );
    const started = Date.now();
    let caught = null;
    try {
      await withTimeout(
        writer.write(Buffer.alloc(1024 * 1024)),
        3000, '/dev/full write'
      );
    } catch (e) { caught = e; }
    check('/dev/full write rejects fast with ENOSPC',
      !!caught && caught.code === 'ENOSPC' &&
      Date.now() - started < 3000,
      caught && (caught.code + ' ' + caught.message));
    caught = null;
    try {
      await withTimeout(writer.finish(), 3000, '/dev/full finish');
    } catch (e) { caught = e; }
    check('finish after stream error rejects, no hang',
      !!caught && caught.code === 'ENOSPC',
      caught && (caught.code + ' ' + caught.message));
  }
  {
    // مسار سليم: كتابة كبيرة بضغط خلفي ثم finish تنجح
    // والمحتوى كامل، فحارس السباق لم يكسر الطبيعي.
    const okPath = path.join(workdir, 'writer-ok.bin');
    const writer = exportCore.fileChunkWriter(
      fs.createWriteStream(okPath)
    );
    const chunk = Buffer.alloc(256 * 1024, 65);
    for (let i = 0; i < 8; i += 1) {
      await writer.write(chunk);
    }
    await withTimeout(writer.finish(), 5000, 'writer ok finish');
    check('healthy writer writes all bytes and finishes',
      fs.statSync(okPath).size === 8 * chunk.length);
  }
  {
    // فشل وجهة XLSX أثناء الضغط (قرص ممتلئ): الخطأ يصل
    // من pendingWrites ولا يعلّق البثّ ولا يصير unhandled.
    let emits = 0;
    const full = new Error('no space left on device');
    full.code = 'ENOSPC';
    function* bigRows() {
      yield ['a'];
      for (let i = 0; i < 20000; i += 1) {
        yield [crypto.randomBytes(48).toString('hex')];
      }
    }
    let caught = null;
    try {
      await withTimeout(writeXlsxStreaming(
        [{ name: 'x', rowCount: 20001, rows: bigRows() }],
        async () => {
          emits += 1;
          if (emits > 20) throw full;
        }
      ), 10000, 'xlsx emit failure');
    } catch (e) { caught = e; }
    check('xlsx streaming rejects fast when sink fails mid-deflate',
      caught === full, caught && caught.message);
  }

  const db = loadDatabase();
  try {
    const blockedPath = path.join(workdir, 'blocked.xlsx');
    let blockedThrew = false;
    try {
      await exportCore.streamExportXlsx(db, blockedPath, {
        beforeCommit: () => { throw new Error('actor switched'); }
      });
    } catch (e) { blockedThrew = true; }
    check('beforeCommit refusal leaves no final xlsx',
      blockedThrew && !fs.existsSync(blockedPath));
    check('beforeCommit refusal leaves no temp xlsx',
      !fs.readdirSync(workdir).some(
        (name) => name.startsWith('blocked.xlsx.tmp-')
      ));
    const blockedDir = path.join(workdir, 'blocked-csv');
    blockedThrew = false;
    try {
      await exportCore.streamExportCsvFolder(db, blockedDir, {
        beforeCommit: () => { throw new Error('actor switched'); }
      });
    } catch (e) { blockedThrew = true; }
    check('beforeCommit refusal leaves no csv folder or temp',
      blockedThrew && !fs.existsSync(blockedDir) &&
      !fs.existsSync(blockedDir + '.tmp-' + process.pid));

    if (fs.existsSync('/dev/full')) {
      // تصدير كامل على قرص ممتلئ: وجهة كل ملف مؤقت هي
      // /dev/full. الخطأ يصل بسرعة، المؤقت يتمسح، ملف/
      // مجلد سابق سليم لا يُمس، وتجميد الكتابة (نفس نمط
      // finally في handleExportAll) يتحرر فلا يتجمد البيع.
      const realCreate = fs.createWriteStream;
      fs.createWriteStream = () => realCreate('/dev/full');
      try {
        const priorXlsx = path.join(workdir, 'prior.xlsx');
        fs.writeFileSync(priorXlsx, 'prior-good-export');
        const priorHash = hashFile(priorXlsx);
        let writesFrozenReason = 'تصدير البيانات';
        let caught = null;
        const started = Date.now();
        try {
          await withTimeout(
            exportCore.streamExportXlsx(db, priorXlsx, {
              exportedAt: EXPORTED_AT
            }),
            10000, 'xlsx export to /dev/full'
          );
        } catch (e) { caught = e; } finally {
          writesFrozenReason = null;
        }
        check('xlsx export to full disk rejects fast (ENOSPC)',
          !!caught && caught.code === 'ENOSPC' &&
          Date.now() - started < 10000,
          caught && (caught.code + ' ' + caught.message));
        check('full-disk xlsx leaves prior export untouched',
          hashFile(priorXlsx) === priorHash);
        check('full-disk xlsx leaves no temp file',
          !fs.readdirSync(workdir).some(
            (name) => name.startsWith('prior.xlsx.tmp-')
          ));
        check('write freeze released after full-disk xlsx',
          writesFrozenReason === null);

        const priorCsvDir = path.join(workdir, 'prior-csv');
        fs.mkdirSync(priorCsvDir, { recursive: true });
        fs.writeFileSync(
          path.join(priorCsvDir, 'sentinel.txt'), 'prior-good'
        );
        writesFrozenReason = 'تصدير البيانات';
        caught = null;
        try {
          await withTimeout(
            exportCore.streamExportCsvFolder(db, priorCsvDir, {
              exportedAt: EXPORTED_AT
            }),
            10000, 'csv export to /dev/full'
          );
        } catch (e) { caught = e; } finally {
          writesFrozenReason = null;
        }
        check('csv export to full disk rejects fast (ENOSPC)',
          !!caught && caught.code === 'ENOSPC',
          caught && (caught.code + ' ' + caught.message));
        check('full-disk csv leaves prior folder untouched',
          fs.readFileSync(
            path.join(priorCsvDir, 'sentinel.txt'), 'utf8'
          ) === 'prior-good');
        check('full-disk csv leaves no temp folder',
          !fs.existsSync(priorCsvDir + '.tmp-' + process.pid));
        check('write freeze released after full-disk csv',
          writesFrozenReason === null);
      } finally {
        fs.createWriteStream = realCreate;
      }
    }
  } finally {
    try { db.close(); } catch (e) { /* لا شيء */ }
  }

  console.log(
    'phase180 export streaming: ' + checks + ' checks, ' +
    failures + ' failures, workdir ' + workdir
  );
  if (failures > 0) {
    process.exitCode = 1;
  } else if (!process.argv[3]) {
    // مخرجات الاختبار بمئات الميجا؛ لا تتركها تملأ /tmp.
    fs.rmSync(workdir, { recursive: true, force: true });
  }
}

(mode === 'parent' ? runParent() : runChild()).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
