'use strict';

// ---------------------------------------------------------------------------
// وحدة Excel (.xlsx) نقية — حزمة العمر الطويل، المسار 4.
//
// ملف .xlsx هو في حقيقته أرشيف ZIP فيه ملفات XML. هذه الوحدة تبني
// الملف وتقرأه بمكتبات Node المدمجة فقط (zlib) دون أي اعتماد خارجي
// ودون أي اعتماد على Electron، حتى تعمل في العملية الرئيسية وفي
// اختبارات Node مباشرة.
//
// قرار التصميم: النصوص تُكتب inlineStr داخل ورقة العمل نفسها بدل
// جدول sharedStrings منفصل — أبسط وأقل عرضة للخطأ عند البناء،
// وكل قارئات Excel (بما فيها Excel وLibreOffice وopenpyxl) تقرأها.
// والقارئ هنا (parseXlsx) يفهم الصيغتين معًا: inlineStr و
// sharedStrings، لأن ملفات Excel الحقيقية التي قد يستوردها المستخدم
// تستخدم sharedStrings عادة.
// ---------------------------------------------------------------------------

const zlib = require('zlib');

// --- CRC32 (حساب يدوي بجدول، كما تتطلبه صيغة ZIP) --------------------------

const CRC_TABLE = (() => {
  const table = new Int32Array(256);

  for (let n = 0; n < 256; n += 1) {
    let c = n;

    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }

    table[n] = c;
  }

  return table;
})();

// CRC تزايدي للكتابة المتدفقة: الحالة الداخلية تمر بين
// القطع، والنتيجة النهائية مطابقة لحساب القطعة الواحدة.
function crc32Update(state, buffer) {
  let crc = state;

  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }

  return crc;
}

function crc32(buffer) {
  return (crc32Update(0xffffffff, buffer) ^ 0xffffffff) >>> 0;
}

// --- أدوات XML --------------------------------------------------------------

function escapeXmlText(value) {
  // حروف تحكم غير مسموحة في XML 1.0 (ما عدا \t و\n و\r)
  // تُحذف قبل الهروب: حرف واحد منها في اسم دواء أو عميل كان
  // يبوّظ ملف Excel المصدَّر كله فلا يفتحه Excel، مع رسالة
  // نجاح كاذبة. كل خلايا التصدير وأسماء الأوراق تمر من هنا.
  return String(value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlAttr(value) {
  return escapeXmlText(value).replace(/"/g, '&quot;');
}

function xmlCodePoint(digits, radix) {
  const codePoint = parseInt(digits, radix);
  const valid = Number.isSafeInteger(codePoint) &&
    codePoint >= 0 && codePoint <= 0x10ffff &&
    !(codePoint >= 0xd800 && codePoint <= 0xdfff) &&
    codePoint !== 0xfffe && codePoint !== 0xffff &&
    (codePoint === 0x9 || codePoint === 0xa ||
      codePoint === 0xd || codePoint >= 0x20);
  if (!valid) {
    throw new Error(
      'ملف Excel تالف: فيه رمز XML غير صالح؛ ' +
      'اطلب نسخة سليمة من الملف وحاول من جديد'
    );
  }
  return String.fromCodePoint(codePoint);
}

function unescapeXml(value) {
  return String(value)
    .replace(/&#x([0-9a-fA-F]+);/g, (m, hex) =>
      xmlCodePoint(hex, 16))
    .replace(/&#(\d+);/g, (m, dec) =>
      xmlCodePoint(dec, 10))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

// مرجع عمود Excel من رقمه (0 → A، 25 → Z، 26 → AA ...)
function columnName(index) {
  let name = '';
  let n = index + 1;

  while (n > 0) {
    const rem = (n - 1) % 26;

    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }

  return name;
}

function columnIndex(letters) {
  let index = 0;

  for (let i = 0; i < letters.length; i += 1) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }

  return index - 1;
}

// --- كتابة ZIP ---------------------------------------------------------------

// طابع DOS الزمني من تاريخ JS (تتطلبه ترويسات ZIP).
function dosDateTime(date) {
  const d = date || new Date();
  const dosTime =
    (Math.floor(d.getSeconds() / 2)) |
    (d.getMinutes() << 5) |
    (d.getHours() << 11);
  const dosDate =
    d.getDate() |
    ((d.getMonth() + 1) << 5) |
    (Math.max(0, d.getFullYear() - 1980) << 9);

  return { dosTime, dosDate };
}

// يبني أرشيف ZIP من [{name, data(Buffer)}] بضغط deflate خام.
function buildZip(entries) {
  const { dosTime, dosDate } = dosDateTime(new Date());
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const compressed = zlib.deflateRawSync(entry.data);
    const crc = crc32(entry.data);

    const local = Buffer.alloc(30);

    local.writeUInt32LE(0x04034b50, 0); // توقيع الترويسة المحلية
    local.writeUInt16LE(20, 4); // الإصدار الأدنى للفك
    local.writeUInt16LE(0x0800, 6); // علم UTF-8 لأسماء الملفات
    local.writeUInt16LE(8, 8); // طريقة الضغط: deflate
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28); // طول الحقل الإضافي

    localParts.push(local, nameBytes, compressed);

    const central = Buffer.alloc(46);

    central.writeUInt32LE(0x02014b50, 0); // توقيع الدليل المركزي
    central.writeUInt16LE(20, 4); // الإصدار الصانع
    central.writeUInt16LE(20, 6); // الإصدار الأدنى للفك
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42); // موضع الترويسة المحلية

    centralParts.push(central, nameBytes);

    offset += 30 + nameBytes.length + compressed.length;
  }

  const centralStart = offset;
  const centralSize = centralParts.reduce(
    (sum, part) => sum + part.length, 0
  );

  const end = Buffer.alloc(22);

  end.writeUInt32LE(0x06054b50, 0); // توقيع نهاية الدليل المركزي
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralStart, 16);

  return Buffer.concat([...localParts, ...centralParts, end]);
}

// --- بناء ملف xlsx -----------------------------------------------------------

const SHEET_XML_HEAD =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<sheetData>';
const SHEET_XML_TAIL = '</sheetData></worksheet>';

// XML صف واحد — نفس ما كان يبنيه sheetXml حرفيًا، مفصولًا
// حتى يكتبه الكاتب المتدفق صفًا صفًا بلا تجميع الورقة كلها.
function sheetRowXml(row, rowIndex) {
  const cells = [];

  (row || []).forEach((value, colIndex) => {
    if (value === null || value === undefined) {
      return; // خلية فارغة: تُحذف، ومرجع الخلية التالية يبقي المحاذاة
    }

    const ref = columnName(colIndex) + (rowIndex + 1);

    if (typeof value === 'number' && Number.isFinite(value)) {
      cells.push('<c r="' + ref + '"><v>' + String(value) + '</v></c>');
    } else if (typeof value === 'boolean') {
      cells.push(
        '<c r="' + ref + '" t="b"><v>' + (value ? '1' : '0') + '</v></c>'
      );
    } else {
      cells.push(
        '<c r="' + ref + '" t="inlineStr"><is>' +
        '<t xml:space="preserve">' + escapeXmlText(value) + '</t>' +
        '</is></c>'
      );
    }
  });

  return '<row r="' + (rowIndex + 1) + '">' + cells.join('') + '</row>';
}

function sheetXml(rows) {
  const rowParts = [SHEET_XML_HEAD];

  (rows || []).forEach((row, rowIndex) => {
    rowParts.push(sheetRowXml(row, rowIndex));
  });

  rowParts.push(SHEET_XML_TAIL);

  return rowParts.join('');
}

// حد صفوف ورقة Excel الواحدة (دفعة الأداء): جدول
// بنود بيع صيدلية نشطة يتجاوزه بعد سنين، فالورقة
// الكبيرة تُقسَّم على أوراق متتابعة «الاسم» ثم
// «الاسم (2)»… بالترويسة مكررة أول كل ورقة لاحقة،
// بلا سقوط صف ولا تكراره — مجموع أي عمود رقمي على
// الأوراق (عدا الترويسات) يطابق مجموع الجدول. الحد
// قابل للحقن في الاختبارات فقط عبر options.
const XLSX_MAX_ROWS_PER_SHEET = 1048576;

function splitSheetsForRowLimit(sheets, maxRows) {
  const limit = Number.isInteger(maxRows) && maxRows >= 2
    ? maxRows
    : XLSX_MAX_ROWS_PER_SHEET;
  const usedNames = new Set(
    sheets.map((sheet) => String(sheet.name || ''))
  );
  const result = [];
  for (const sheet of sheets) {
    const rows = sheet.rows || [];
    if (rows.length <= limit) {
      result.push(sheet);
      continue;
    }
    const header = rows[0];
    const dataRows = rows.slice(1);
    const perSheet = limit - 1;
    const baseName = String(sheet.name || 'Sheet');
    for (let start = 0, part = 1;
         start < dataRows.length;
         start += perSheet, part += 1) {
      let name = baseName;
      if (part > 1) {
        const suffix = ' (' + part + ')';
        // اسم ورقة Excel أقصاه 31 حرفًا.
        name = baseName.slice(0, 31 - suffix.length) + suffix;
        let extra = 2;
        while (usedNames.has(name)) {
          const altSuffix = ' (' + part + '-' + extra + ')';
          name = baseName.slice(0, 31 - altSuffix.length) +
            altSuffix;
          extra += 1;
        }
        usedNames.add(name);
      }
      result.push({
        name,
        rows: [header, ...dataRows.slice(start, start + perSheet)]
      });
    }
  }
  return result;
}

// buildXlsx(sheets): sheets = [{name, rows}] وكل صف مصفوفة قيم
// (نص/رقم/منطقي/null). يعيد Buffer لملف .xlsx صالح.
function buildXlsx(sheets, options) {
  if (!Array.isArray(sheets) || sheets.length === 0) {
    throw new Error('لا توجد أوراق لبناء ملف Excel');
  }
  sheets = splitSheetsForRowLimit(
    sheets, options && options.maxRowsPerSheet
  );

  const contentTypes = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
  ];

  const workbookSheets = [];
  const workbookRels = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  ];

  const entries = [];

  sheets.forEach((sheet, index) => {
    const partName = 'xl/worksheets/sheet' + (index + 1) + '.xml';

    contentTypes.push(
      '<Override PartName="/' + partName + '" ' +
      'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
    );

    workbookSheets.push(
      '<sheet name="' + escapeXmlAttr(sheet.name || ('Sheet' + (index + 1))) +
      '" sheetId="' + (index + 1) + '" r:id="rId' + (index + 1) + '"/>'
    );

    workbookRels.push(
      '<Relationship Id="rId' + (index + 1) + '" ' +
      'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" ' +
      'Target="worksheets/sheet' + (index + 1) + '.xml"/>'
    );

    entries.push({
      name: partName,
      data: Buffer.from(sheetXml(sheet.rows), 'utf8')
    });
  });

  contentTypes.push('</Types>');
  workbookRels.push('</Relationships>');

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' + workbookSheets.join('') + '</sheets></workbook>';

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" ' +
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" ' +
    'Target="xl/workbook.xml"/></Relationships>';

  return buildZip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes.join(''), 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRels.join(''), 'utf8') },
    ...entries
  ]);
}

// --- كتابة xlsx متدفقة (تصدير شامل بلا تحميل الذاكرة) -------------------------
//
// نفس صيغة buildXlsx ومحتواها حرفيًا: نفس ترتيب أجزاء ZIP،
// نفس XML الأوراق (inlineStr)، نفس تقسيم الورقة عند حد
// الصفوف بالترويسة المكررة وأسماء «الاسم (2)»… الفرق
// الوحيد بنيوي داخل ZIP: كل جزء يُكتب بـ data descriptor
// (علم البت 3) لأن CRC والحجمين لا يُعرفان قبل بثّ المحتوى،
// والدليل المركزي في النهاية يحمل القيم الحقيقية كما هو
// معتاد — Excel وLibreOffice وopenpyxl وقارئنا هنا يقرأونها.
// الصفوف تُستهلك من مكرِّر (sync أو async) قطعة قطعة، فلا
// تُحمَّل ورقة كاملة ولا الملف كله في الذاكرة مهما كبر الجدول.

// خطة أجزاء الأوراق من أعداد الصفوف وحدها (بالترويسة):
// أسماء الأجزاء يجب أن تُعرف قبل كتابة workbook.xml،
// والعدد يأتي من COUNT في القاعدة لا من تحميل الصفوف.
// منطق الأسماء والتقسيم مطابق لـ splitSheetsForRowLimit.
function planSheetParts(sheets, maxRows) {
  const limit = Number.isInteger(maxRows) && maxRows >= 2
    ? maxRows
    : XLSX_MAX_ROWS_PER_SHEET;
  const usedNames = new Set(
    sheets.map((sheet) => String(sheet.name || ''))
  );
  return sheets.map((sheet) => {
    const totalRows = sheet.rowCount;
    if (!Number.isInteger(totalRows) || totalRows < 0) {
      throw new Error('عدد صفوف الورقة غير صالح للتصدير المتدفق');
    }
    if (totalRows <= limit) {
      return [{
        name: String(sheet.name || ''),
        dataRows: Math.max(0, totalRows - 1)
      }];
    }
    const perSheet = limit - 1;
    const baseName = String(sheet.name || 'Sheet');
    const parts = [];
    for (let done = 0, part = 1;
         done < totalRows - 1;
         done += perSheet, part += 1) {
      let name = baseName;
      if (part > 1) {
        const suffix = ' (' + part + ')';
        name = baseName.slice(0, 31 - suffix.length) + suffix;
        let extra = 2;
        while (usedNames.has(name)) {
          const altSuffix = ' (' + part + '-' + extra + ')';
          name = baseName.slice(0, 31 - altSuffix.length) +
            altSuffix;
          extra += 1;
        }
        usedNames.add(name);
      }
      parts.push({
        name,
        dataRows: Math.min(perSheet, totalRows - 1 - done)
      });
    }
    return parts;
  });
}

function rowIteratorOf(sheet) {
  const source = typeof sheet.rows === 'function'
    ? sheet.rows()
    : sheet.rows;
  if (source && typeof source[Symbol.asyncIterator] === 'function') {
    return source[Symbol.asyncIterator]();
  }
  if (source && typeof source[Symbol.iterator] === 'function') {
    return source[Symbol.iterator]();
  }
  throw new Error('مصدر صفوف الورقة غير صالح للتصدير المتدفق');
}

// writeXlsxStreaming(sheets, writeChunk, options):
// sheets = [{name, rowCount (بالترويسة), rows}] وrows مكرِّر
// صفوف (أولها الترويسة) أو دالة تعيده. writeChunk(Buffer)
// قد يعيد وعدًا (ضغط خلفي). أي اختلاف بين rowCount المعلن
// والصفوف الفعلية يرمي خطأً بدل ملف ناقص صامت — المستدعي
// يكتب في ملف مؤقت ويحذفه عند الخطأ.
async function writeXlsxStreaming(sheets, writeChunk, options) {
  if (!Array.isArray(sheets) || sheets.length === 0) {
    throw new Error('لا توجد أوراق لبناء ملف Excel');
  }
  const partsBySheet = planSheetParts(
    sheets, options && options.maxRowsPerSheet
  );
  const flatParts = [];
  partsBySheet.forEach((parts, sheetIndex) => {
    parts.forEach((part) => flatParts.push({ sheetIndex, ...part }));
  });

  const contentTypes = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
  ];
  const workbookSheets = [];
  const workbookRels = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
  ];
  flatParts.forEach((part, index) => {
    const partName = 'xl/worksheets/sheet' + (index + 1) + '.xml';
    contentTypes.push(
      '<Override PartName="/' + partName + '" ' +
      'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
    );
    workbookSheets.push(
      '<sheet name="' + escapeXmlAttr(part.name || ('Sheet' + (index + 1))) +
      '" sheetId="' + (index + 1) + '" r:id="rId' + (index + 1) + '"/>'
    );
    workbookRels.push(
      '<Relationship Id="rId' + (index + 1) + '" ' +
      'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" ' +
      'Target="worksheets/sheet' + (index + 1) + '.xml"/>'
    );
  });
  contentTypes.push('</Types>');
  workbookRels.push('</Relationships>');
  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' + workbookSheets.join('') + '</sheets></workbook>';
  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" ' +
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" ' +
    'Target="xl/workbook.xml"/></Relationships>';

  const { dosTime, dosDate } = dosDateTime(new Date());
  const centralParts = [];
  let offset = 0;
  let entryCount = 0;

  const emit = async (buffer) => {
    offset += buffer.length;
    if (offset > 0xffffffff) {
      throw new Error(
        'ملف التصدير أكبر من حد صيغة ZIP الحالية (4GB)؛ ' +
        'صدّر بصيغة CSV بدلًا منه'
      );
    }
    await writeChunk(buffer);
  };

  // جزء ZIP واحد متدفق: feed(write) يغذّي المحتوى الخام
  // قطعًا، والضغط وCRC والحجمان يُحسبون أثناء المرور.
  const writeEntry = async (name, feed) => {
    const nameBytes = Buffer.from(name, 'utf8');
    const localOffset = offset;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0808, 6); // UTF-8 + data descriptor
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    // CRC والحجمان صفر هنا؛ الحقيقي في الواصف والدليل المركزي.
    local.writeUInt16LE(nameBytes.length, 26);
    await emit(local);
    await emit(nameBytes);

    const deflater = zlib.createDeflateRaw();
    let crcState = 0xffffffff;
    let uncompressedSize = 0;
    let compressedSize = 0;
    let deflateError = null;
    const pendingWrites = [];
    deflater.on('data', (chunk) => {
      compressedSize += chunk.length;
      const pending = emit(chunk);
      // معالج صامت حتى لا يصير رفض الكتابة (قرص ممتلئ)
      // unhandled قبل أن يصله الانتظار في writeRaw؛
      // الانتظار نفسه ما زال يرمي الخطأ الأصلي.
      pending.catch(() => {});
      pendingWrites.push(pending);
    });
    deflater.on('error', (error) => { deflateError = error; });
    // نهاية الضغط بسباق ضد error/close أيضًا: خطأ ضغط أو
    // تدمير بلا end كان يعلّق الانتظار للأبد. finished
    // يحسم دائمًا، والفحص بعده يرمي deflateError أو غياب
    // الـend بدل قبول ملف مقطوع.
    let deflateEnded = false;
    const finished = new Promise((resolve) => {
      deflater.once('end', () => {
        deflateEnded = true;
        resolve();
      });
      deflater.once('error', resolve);
      deflater.once('close', resolve);
    });

    const writeRaw = async (chunk) => {
      const buffer = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(String(chunk), 'utf8');
      if (buffer.length === 0) {
        return;
      }
      crcState = crc32Update(crcState, buffer);
      uncompressedSize += buffer.length;
      if (uncompressedSize > 0xffffffff) {
        throw new Error(
          'ورقة في ملف التصدير أكبر من حد صيغة ZIP الحالية ' +
          '(4GB)؛ صدّر بصيغة CSV بدلًا منه'
        );
      }
      if (!deflater.write(buffer)) {
        // drain وحده لا يكفي: خطأ/إغلاق أثناء الانتظار
        // لا يُصدر drain، فيُرفض فورًا بدل تعليق البثّ.
        await new Promise((resolve, reject) => {
          const cleanup = () => {
            deflater.off('drain', onDrain);
            deflater.off('error', onError);
            deflater.off('close', onClose);
          };
          const onDrain = () => { cleanup(); resolve(); };
          const onError = (error) => { cleanup(); reject(error); };
          const onClose = () => {
            cleanup();
            reject(deflateError || new Error(
              'أُغلق ضاغط ملف التصدير أثناء الكتابة قبل اكتماله'
            ));
          };
          deflater.once('drain', onDrain);
          deflater.once('error', onError);
          deflater.once('close', onClose);
          if (deflateError) {
            cleanup();
            reject(deflateError);
          }
        });
      }
      if (deflateError) {
        throw deflateError;
      }
      // تصريف ما خرج مضغوطًا أولًا بأول حتى لا يتراكم.
      while (pendingWrites.length > 0) {
        await pendingWrites.shift();
      }
    };

    try {
      await feed(writeRaw);
    } catch (error) {
      deflater.destroy();
      await Promise.allSettled(pendingWrites);
      throw error;
    }
    deflater.end();
    await finished;
    if (deflateError || !deflateEnded) {
      await Promise.allSettled(pendingWrites);
      throw deflateError || new Error(
        'أُغلق ضاغط ملف التصدير أثناء الكتابة قبل اكتماله'
      );
    }
    while (pendingWrites.length > 0) {
      await pendingWrites.shift();
    }

    const crc = (crcState ^ 0xffffffff) >>> 0;
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(crc, 4);
    descriptor.writeUInt32LE(compressedSize, 8);
    descriptor.writeUInt32LE(uncompressedSize, 12);
    await emit(descriptor);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0808, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressedSize, 20);
    central.writeUInt32LE(uncompressedSize, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(localOffset, 42);
    centralParts.push(central, nameBytes);
    entryCount += 1;
  };

  await writeEntry('[Content_Types].xml', async (writeRaw) => {
    await writeRaw(contentTypes.join(''));
  });
  await writeEntry('_rels/.rels', async (writeRaw) => {
    await writeRaw(rootRels);
  });
  await writeEntry('xl/workbook.xml', async (writeRaw) => {
    await writeRaw(workbookXml);
  });
  await writeEntry('xl/_rels/workbook.xml.rels', async (writeRaw) => {
    await writeRaw(workbookRels.join(''));
  });

  let partIndex = 0;
  for (let sheetIndex = 0; sheetIndex < sheets.length; sheetIndex += 1) {
    const sheet = sheets[sheetIndex];
    const iterator = rowIteratorOf(sheet);
    let header = null;
    if (sheet.rowCount > 0) {
      const first = await iterator.next();
      if (first.done) {
        throw new Error(
          'عدد صفوف ورقة «' + sheet.name + '» تغيّر أثناء ' +
          'التصدير؛ أعد المحاولة'
        );
      }
      header = first.value;
    }
    for (const part of partsBySheet[sheetIndex]) {
      partIndex += 1;
      const partName = 'xl/worksheets/sheet' + partIndex + '.xml';
      await writeEntry(partName, async (writeRaw) => {
        let batch = SHEET_XML_HEAD;
        let rowIndex = 0;
        if (header !== null) {
          batch += sheetRowXml(header, rowIndex);
          rowIndex += 1;
        }
        for (let i = 0; i < part.dataRows; i += 1) {
          const next = await iterator.next();
          if (next.done) {
            throw new Error(
              'عدد صفوف ورقة «' + sheet.name + '» تغيّر أثناء ' +
              'التصدير؛ أعد المحاولة'
            );
          }
          batch += sheetRowXml(next.value, rowIndex);
          rowIndex += 1;
          if (batch.length >= 65536) {
            await writeRaw(batch);
            batch = '';
          }
        }
        batch += SHEET_XML_TAIL;
        await writeRaw(batch);
      });
    }
    const extra = await iterator.next();
    if (!extra.done) {
      throw new Error(
        'عدد صفوف ورقة «' + sheet.name + '» تغيّر أثناء ' +
        'التصدير؛ أعد المحاولة'
      );
    }
    if (typeof iterator.return === 'function') {
      await iterator.return();
    }
  }

  const centralStart = offset;
  let centralSize = 0;
  for (const part of centralParts) {
    centralSize += part.length;
    await emit(part);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entryCount, 8);
  end.writeUInt16LE(entryCount, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralStart, 16);
  await emit(end);
}

// --- قراءة ZIP -----------------------------------------------------------------

// يفك أرشيف ZIP (من الدليل المركزي) ويعيد Map: اسم الملف → Buffer.
// أي خلل بنيوي يرمي خطأً عربيًا واضحًا بدل انهيار أو بيانات ناقصة.
// shouldInflate(name) اختياري: الاستيراد يقرأ أول ورقة ظاهرة
// فقط، فلا يفك باقي أوراق تصدير شامل ضخم (سجل عمليات بملايين
// الصفوف) في الذاكرة ولا يصطدم بسقوف الفك بسبب ورقة لن تُقرأ.
// الفحص البنيوي للدليل المركزي يمر على كل الأجزاء كما هو.
function unzipEntries(buffer, shouldInflate) {
  if (!Buffer.isBuffer(buffer)) {
    buffer = Buffer.from(buffer || []);
  }

  if (buffer.length < 22) {
    throw new Error('الملف ليس ملف Excel صالحًا: الملف قصير جدًا أو فارغ');
  }

  // البحث عن توقيع نهاية الدليل المركزي من آخر الملف (قد يليها تعليق).
  let eocd = -1;
  const scanStart = Math.max(0, buffer.length - 22 - 65536);

  for (let i = buffer.length - 22; i >= scanStart; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }

  if (eocd < 0) {
    throw new Error(
      'الملف ليس ملف Excel صالحًا: لا توجد بنية ZIP سليمة ' +
      '(قد يكون الملف تالفًا أو ليس ملف xlsx أصلًا)'
    );
  }

  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);

  if (centralOffset + centralSize > buffer.length || entryCount === 0) {
    throw new Error('الملف ليس ملف Excel صالحًا: دليل ZIP مقطوع أو تالف');
  }

  // سقوف فك الضغط (2.13.1): ملف صغير بنسبة ضغط عالية كان
  // يفك إلى غيغابايتات ويسقط العملية الرئيسية.
  const MAX_ENTRIES = 1000;
  const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
  const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
  if (entryCount > MAX_ENTRIES) {
    throw new Error('الملف ليس ملف Excel صالحًا: أجزاء داخلية أكثر من المعقول');
  }

  const files = new Map();
  let pos = centralOffset;
  let totalBytes = 0;

  for (let n = 0; n < entryCount; n += 1) {
    if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('الملف ليس ملف Excel صالحًا: دليل ZIP تالف');
    }

    const method = buffer.readUInt16LE(pos + 10);
    const expectedCrc = buffer.readUInt32LE(pos + 16);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const uncompressedSize = buffer.readUInt32LE(pos + 24);
    const nameLength = buffer.readUInt16LE(pos + 28);
    const extraLength = buffer.readUInt16LE(pos + 30);
    const commentLength = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const name = buffer.toString(
      'utf8', pos + 46, pos + 46 + nameLength
    );

    if (
      localOffset + 30 > buffer.length ||
      buffer.readUInt32LE(localOffset) !== 0x04034b50
    ) {
      throw new Error('الملف ليس ملف Excel صالحًا: ترويسة ملف داخلية تالفة');
    }

    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > buffer.length) {
      throw new Error('الملف ليس ملف Excel صالحًا: بيانات مضغوطة مقطوعة');
    }

    // فك الأجزاء اللازمة فقط (2.13.1).
    const needed = shouldInflate
      ? shouldInflate(name)
      : name === 'xl/workbook.xml' ||
        name === 'xl/_rels/workbook.xml.rels' ||
        name === 'xl/sharedStrings.xml' ||
        /^xl\/worksheets\/[^/]+\.xml$/.test(name);

    if (needed) {
      if (uncompressedSize > MAX_ENTRY_BYTES) {
        throw new Error(
          'الملف أكبر من المعقول بعد فك ضغطه — راجع الملف'
        );
      }
      totalBytes += uncompressedSize;
      if (totalBytes > MAX_TOTAL_BYTES) {
        throw new Error(
          'الملف أكبر من المعقول بعد فك ضغطه — راجع الملف'
        );
      }

      const compressed = buffer.subarray(dataStart, dataEnd);
      let data;

      try {
        if (method === 0) {
          data = Buffer.from(compressed);
        } else if (method === 8) {
          data = zlib.inflateRawSync(compressed, {
            maxOutputLength: MAX_ENTRY_BYTES
          });
        } else {
          throw new Error('طريقة ضغط غير مدعومة: ' + method);
        }
      } catch (error) {
        throw new Error(
          'الملف ليس ملف Excel صالحًا: تعذر فك ضغط أحد أجزائه (' +
          error.message + ')'
        );
      }

      // تحقق الحجم وCRC (2.13.1): عبث بالأرقام مع بقاء
      // الضغط صالحًا كان يُستورد بصمت.
      if (data.length !== uncompressedSize ||
          crc32(data) !== expectedCrc) {
        throw new Error(
          'الملف ليس ملف Excel صالحًا: جزء داخلي تالف (فحص CRC)'
        );
      }

      files.set(name, data);
    } else if (shouldInflate) {
      // الاسم معروف والمحتوى غير مفكوك عمدًا (null).
      files.set(name, null);
    }
    pos += 46 + nameLength + extraLength + commentLength;
  }

  return files;
}

// --- قراءة xlsx ------------------------------------------------------------------

// مسح عناصر XML خطي بـindexOf بدل regex كسول ([\s\S]*?):
// ملف مصنّع فيه آلاف العناصر غير المغلقة (<row> بلا </row>)
// كان يجعل الـregex يعيد المحاولة من كل عنصر ويمسح لآخر
// الملف، فنما الزمن تربيعيًا وجمّد الاستيراد دقائق عند حد
// الدخول 64MB (فحص 2026-12-26: 20 ألف صف غير مغلق = 8+
// ثوانٍ). الماسح هنا يمر مرة واحدة: أول إغلاق يقفل العنصر
// كما كان الـregex الكسول يفعل، وعنصر مفتوح بلا إغلاق في
// بقية الملف رفض واضح فوري بدل تجميد — ملف Excel السليم
// يغلق كل عناصره دائمًا. نهاية الوسم تحترم علامات الاقتباس
// فلا ينكسر وسم فيه > داخل قيمة سمة (اسم ورقة مثلًا).
function findXmlTagEnd(xml, from) {
  let quote = '';

  for (let i = from; i < xml.length; i += 1) {
    const ch = xml[i];

    if (quote) {
      if (ch === quote) {
        quote = '';
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }

  return -1;
}

// يمر على عناصر <tag ...>...</tag> و<tag .../> بالترتيب،
// وينادي onElement(attrs, inner) وinner=null للذاتي الإغلاق؛
// إرجاع false من المناداة يوقف المسح. الخيارات:
// - boundary: 'word' لعناصر كانت \b (row/c/v/cols) و'space'
//   لعناصر كانت (?:\s[^>]*)? (si/t) فلا يلتبس <six> بـ<si>.
// - selfClosing:false يعامل <v/> فتحًا عاديًا كما كان regex
//   ‏<v\b[^>]*> يفعل، فلا يتغير سلوك ملف شاذ قديم.
// - unclosedError: رسالة رفض عند عنصر بلا إغلاق؛ غيابها
//   يعني التوقف بصمت كما كان غياب تطابق الـregex (v/cols).
function scanXmlElements(xml, tag, options, onElement) {
  const open = '<' + tag;
  const close = '</' + tag + '>';
  let pos = 0;

  while (pos < xml.length) {
    const start = xml.indexOf(open, pos);

    if (start === -1) {
      break;
    }

    const afterName = start + open.length;
    const next = xml[afterName];
    const boundaryOk = options.boundary === 'space'
      ? next === undefined || next === '>' || next === '/' ||
        next === ' ' || next === '\t' || next === '\n' ||
        next === '\r'
      : !(next !== undefined &&
          ((next >= 'a' && next <= 'z') ||
           (next >= 'A' && next <= 'Z') ||
           (next >= '0' && next <= '9') || next === '_'));

    if (!boundaryOk) {
      pos = afterName;
      continue;
    }

    const tagEnd = findXmlTagEnd(xml, afterName);

    if (tagEnd === -1) {
      if (options.unclosedError) {
        throw new Error(options.unclosedError);
      }
      break;
    }

    const selfClosing = options.selfClosing !== false &&
      xml[tagEnd - 1] === '/';
    const attrs = xml.slice(
      afterName, selfClosing ? tagEnd - 1 : tagEnd
    );

    if (selfClosing) {
      if (onElement(attrs, null) === false) {
        break;
      }
      pos = tagEnd + 1;
      continue;
    }

    const closeStart = xml.indexOf(close, tagEnd + 1);

    if (closeStart === -1) {
      if (options.unclosedError) {
        throw new Error(options.unclosedError);
      }
      break;
    }

    if (onElement(attrs, xml.slice(tagEnd + 1, closeStart)) ===
        false) {
      break;
    }
    pos = closeStart + close.length;
  }
}

// وسوم مفردة بلا محتوى (<sheet .../> و<Relationship .../> و
// <col .../>): نفس المسح الخطي، فوسم بلا > في ملف مصنّع
// كان يجعل regex الوسوم يعيد المسح من كل وسم تربيعيًا.
function scanXmlTags(xml, tag) {
  const tags = [];
  const open = '<' + tag;
  let pos = 0;

  while (pos < xml.length) {
    const start = xml.indexOf(open, pos);

    if (start === -1) {
      break;
    }

    const afterName = start + open.length;
    const next = xml[afterName];

    if (next !== undefined &&
        ((next >= 'a' && next <= 'z') ||
         (next >= 'A' && next <= 'Z') ||
         (next >= '0' && next <= '9') || next === '_')) {
      pos = afterName;
      continue;
    }

    const tagEnd = findXmlTagEnd(xml, afterName);

    if (tagEnd === -1) {
      break;
    }

    tags.push(xml.slice(start, tagEnd + 1));
    pos = tagEnd + 1;
  }

  return tags;
}

// نص عنصر <t> داخل si أو خلية inlineStr: قد يتعدد (runs).
function scanTextRuns(inner, unclosedError) {
  let text = '';

  scanXmlElements(inner, 't',
    { boundary: 'space', unclosedError },
    (attrs, runInner) => {
      text += unescapeXml(runInner || '');
    });

  return text;
}

function parseSharedStrings(xml) {
  const strings = [];
  // مدخل فارغ ذاتي الإغلاق <si/> صالح في OOXML: بلا بديل
  // صريح كان يبتلع المدخل التالي كله فيزحّف كل النصوص
  // بعده موضعًا (جولة 2026-12-25 12:19 بند 6).
  const unclosedError =
    'الملف ليس ملف Excel صالحًا: جدول النصوص المشتركة تالف ' +
    '(عنصر غير مغلق) — اطلب نسخة سليمة من الملف';

  scanXmlElements(xml, 'si',
    { boundary: 'space', unclosedError },
    (attrs, inner) => {
      strings.push(scanTextRuns(inner || '', unclosedError));
    });

  return strings;
}

// مسار أول ورقة عمل ظاهرة: من workbook.xml وعلاقاته، وباحتياطي
// أول ملف أوراق موجود في الأرشيف. ورقة مخفية (state="hidden" أو
// "veryHidden") لا تُقرأ أبدًا — أسعارها القديمة كانت تُستورد
// بصمت بدل الورقة الظاهرة (دفعة Excel)؛ وأسماء الأوراق المخفية
// المتخطاة تُعاد للإبلاغ عنها. كل الأوراق مخفية = لا ورقة
// صالحة (Excel نفسه يفرض ورقة ظاهرة واحدة على الأقل).
function firstSheetPath(files) {
  const workbook = files.get('xl/workbook.xml');
  const relsFile = files.get('xl/_rels/workbook.xml.rels');

  if (workbook && relsFile) {
    const workbookText = workbook.toString('utf8');
    const sheetTags = scanXmlTags(workbookText, 'sheet');

    if (sheetTags.length > 0) {
      const relsText = relsFile.toString('utf8');
      const relTargets = new Map();

      for (const tag of scanXmlTags(relsText, 'Relationship')) {
        const relId = (tag.match(/Id="([^"]+)"/) || [])[1];
        const target = (tag.match(/Target="([^"]+)"/) || [])[1];

        if (relId && target) {
          relTargets.set(relId, target);
        }
      }

      // كل الأوراق تُجمع قبل الاختيار (جولة 12:19 بند 4):
      // الرجوع عند أول ظاهرة كان يخفي اسم المقروءة وباقي
      // الظاهرة، والمخفية بعدها لا تُعلن أصلًا — أسعار
      // ورقة قديمة أولى تُستورد صامتًا وبيانات جديدة في
      // ورقة ثانية تضيع بلا أثر. إعلان فقط، بلا منتقي.
      const hiddenSheetNames = [];
      const visibleSheets = [];

      for (const tag of sheetTags) {
        const state = (tag.match(/\bstate="([^"]+)"/) || [])[1];
        const sheetName =
          unescapeXml((tag.match(/\bname="([^"]*)"/) || [])[1] || '');

        if (state === 'hidden' || state === 'veryHidden') {
          if (sheetName) {
            hiddenSheetNames.push(sheetName);
          }
          continue;
        }

        const idMatch = tag.match(/r:id="([^"]+)"/);
        const target = idMatch ? relTargets.get(idMatch[1]) : null;

        if (target) {
          const clean = target.replace(/^\//, '');
          visibleSheets.push({
            name: sheetName,
            path: clean.startsWith('xl/') ? clean : 'xl/' + clean
          });
        }
      }

      if (visibleSheets.length > 0) {
        return {
          path: visibleSheets[0].path,
          sheetName: visibleSheets[0].name,
          otherVisibleSheetNames: visibleSheets.slice(1)
            .map((sheet) => sheet.name).filter(Boolean),
          hiddenSheetNames
        };
      }

      // أوراق معلنة وكلها مخفية أو بلا علاقة صالحة: لا احتياطي
      // لأول ملف أوراق، فهو قد يكون المخفية نفسها.
      return {
        path: null, sheetName: '',
        otherVisibleSheetNames: [], hiddenSheetNames
      };
    }
  }

  for (const name of files.keys()) {
    if (/^xl\/worksheets\/[^/]+\.xml$/.test(name)) {
      return {
        path: name, sheetName: '',
        otherVisibleSheetNames: [], hiddenSheetNames: []
      };
    }
  }

  return {
    path: null, sheetName: '',
    otherVisibleSheetNames: [], hiddenSheetNames: []
  };
}

function parseSheetRows(xml, sharedStrings, withMeta) {
  // الأعمدة المخفية (<col hidden="1">): خلاياها تُفرَّغ فلا
  // تُستورد أسعار عمود مخفي قديم بصمت، والأعمدة التي فُرّغت
  // فعلًا (كان فيها محتوى) تُبلَّغ بحروفها (دفعة Excel).
  const hiddenColIndexes = new Set();
  let colsInner = null;

  // أول <cols> فقط كما كان match الأول، وبلا إغلاق = لا
  // أعمدة مخفية كما كان غياب التطابق، لكن بلا مسح تربيعي.
  scanXmlElements(xml, 'cols',
    { boundary: 'word', selfClosing: false },
    (attrs, inner) => {
      colsInner = inner;
      return false;
    });

  if (colsInner !== null) {
    for (const attrs of scanXmlTags(colsInner, 'col')) {
      if (!/\bhidden="(?:1|true)"/.test(attrs)) {
        continue;
      }

      const min = Number((attrs.match(/\bmin="(\d+)"/) || [])[1]);
      const max = Number((attrs.match(/\bmax="(\d+)"/) || [])[1]);

      if (Number.isInteger(min) && Number.isInteger(max) &&
          min >= 1 && max >= min) {
        for (let c = min; c <= Math.min(max, 256); c += 1) {
          hiddenColIndexes.add(c - 1);
        }
      }
    }
  }

  const blankedColIndexes = new Set();
  const errorCells = [];
  const rows = [];
  let sequentialRow = 0;
  const unclosedError =
    'الملف ليس ملف Excel صالحًا: ورقة العمل تالفة ' +
    '(عنصر غير مغلق) — اطلب نسخة سليمة من الملف';

  scanXmlElements(xml, 'row',
    { boundary: 'word', unclosedError },
    (rowAttrs, rowInner) => {
    if (rows.length >= 200000) {
      throw new Error('الملف فيه صفوف أكثر من المعقول — راجع الملف');
    }
    sequentialRow += 1;
    const declaredRow = Number(
      (rowAttrs.match(/\br="(\d+)"/) || [])[1]
    );
    const rowNumber = Number.isInteger(declaredRow) &&
      declaredRow > 0 ? declaredRow : sequentialRow;
    const hidden = /\bhidden="(?:1|true)"/.test(rowAttrs);
    const cells = [];

    scanXmlElements(rowInner || '', 'c',
      { boundary: 'word', unclosedError },
      (attrs, cellInner) => {
      const inner = cellInner || '';
      const ref = (attrs.match(/r="([A-Z]+)\d+"/) || [])[1];
      const type = (attrs.match(/t="([^"]+)"/) || [])[1] || '';
      const col = ref ? columnIndex(ref) : cells.length;
      if (col > 255) {
        throw new Error('الملف فيه أعمدة أكثر من المعقول — راجع الملف');
      }

      let value = '';

      if (type === 'inlineStr') {
        value = scanTextRuns(inner, unclosedError);
      } else {
        // أول <v> فقط، وبلا إغلاق = خلية فارغة كما كان
        // غياب التطابق، لكن بلا مسح تربيعي على <v> مكررة.
        let vInner = null;

        scanXmlElements(inner, 'v',
          { boundary: 'word', selfClosing: false },
          (vAttrs, foundInner) => {
            vInner = foundInner;
            return false;
          });

        if (vInner !== null) {
          const raw = unescapeXml(vInner);

          if (type === 's') {
            const idx = Number.parseInt(raw, 10);

            value = Number.isInteger(idx) && sharedStrings[idx] !== undefined
              ? sharedStrings[idx]
              : '';
          } else if (type === 'b') {
            value = raw === '1' ? 'TRUE' : 'FALSE';
          } else if (type === 'e') {
            // خلية خطأ Excel (#N/A/#REF!...): كانت تدخل
            // باركودًا/اسمًا حرفيًا فيبتلع أول #N/A الباقين
            // «باركود مسجل لدواء آخر» (جولة 12:19 بند 3).
            // تُفرَّغ وتُسجَّل بصفها وعمودها للإعلان قبل
            // الحفظ؛ التحقق القائم يمسك الاسم/السعر الفارغ.
            // t="str" نتيجة صيغة نصية مشروعة تبقى كما هي.
            value = '';
            if (!hiddenColIndexes.has(col) && !hidden &&
                errorCells.length < 100000) {
              errorCells.push({
                row: rowNumber,
                column: columnName(col),
                columnIndex: col,
                error: raw.slice(0, 20)
              });
            }
          } else {
            value = raw;
          }
        }
      }

      while (cells.length < col) {
        cells.push('');
      }

      if (hiddenColIndexes.has(col)) {
        if (String(value).trim() !== '') {
          blankedColIndexes.add(col);
        }
        value = '';
      }

      cells[col] = value;
      });

    if (withMeta) {
      rows.push({ rowNumber, hidden, cells });
    } else {
      rows.push(cells);
    }
    });

  const hiddenColumns = [...blankedColIndexes]
    .sort((a, b) => a - b)
    .map((index) => columnName(index));

  if (withMeta) {
    // الصفوف الفارغة تسقط لكن أرقام الباقية الحقيقية تبقى،
    // والمخفية موسومة ليقرر المستورد تخطيها والإبلاغ عنها.
    const kept = rows.filter((row) =>
      row.cells.some((cell) => String(cell).trim() !== ''));
    kept.hiddenColumns = hiddenColumns;
    kept.errorCells = errorCells;
    return kept;
  }

  // نفس شكل مخرجات محلل CSV في الواجهة: إسقاط الصفوف الفارغة تمامًا.
  const kept = rows.filter(
    (row) => row.some((cell) => String(cell).trim() !== ''));
  kept.hiddenColumns = hiddenColumns;
  kept.errorCells = errorCells;
  return kept;
}

// parseXlsx(buffer): يقرأ أول ورقة عمل ظاهرة ويعيد rows كمصفوفة
// مصفوفات نصية، وعليها hiddenColumns وhiddenSheetNames للإبلاغ.
// ملف فاسد/مقطوع/ليس ZIP يرمي خطأً عربيًا واضحًا.
// parseXlsxRows: نفس القراءة مع رقم الصف الحقيقي في الورقة
// وعلم إخفائه لكل صف، لرسائل أخطاء الاستيراد الصحيحة.
function parseXlsxRows(buffer) {
  return parseXlsxInternal(buffer, true);
}

function parseXlsx(buffer) {
  return parseXlsxInternal(buffer, false);
}

function parseXlsxInternal(buffer, withMeta) {
  // أول ورقة ظاهرة فقط تُفك: مصنف وعلاقات ونصوص مشتركة
  // أولًا لتحديدها، ثم ورقتها وحدها — تصدير شامل بسجل
  // عمليات ضخم يُستورد منه الأدوية دون فك باقي الأوراق.
  const files = unzipEntries(buffer, (name) =>
    name === 'xl/workbook.xml' ||
    name === 'xl/_rels/workbook.xml.rels' ||
    name === 'xl/sharedStrings.xml');

  if (!files.has('xl/workbook.xml')) {
    throw new Error(
      'الملف ليس ملف Excel صالحًا: لا يحتوي على مصنف عمل (workbook)'
    );
  }

  const sharedStrings = files.has('xl/sharedStrings.xml')
    ? parseSharedStrings(files.get('xl/sharedStrings.xml').toString('utf8'))
    : [];

  const sheet = firstSheetPath(files);

  if (!sheet.path) {
    throw new Error(
      sheet.hiddenSheetNames.length > 0
        ? 'كل أوراق ملف Excel مخفية؛ أظهر ورقة الأدوية في ' +
          'الملف ثم أعد الاستيراد'
        : 'الملف ليس ملف Excel صالحًا: لا توجد ورقة عمل قابلة للقراءة'
    );
  }

  const sheetFiles = unzipEntries(
    buffer, (name) => name === sheet.path
  );
  if (!sheetFiles.has(sheet.path)) {
    throw new Error(
      'الملف ليس ملف Excel صالحًا: لا توجد ورقة عمل قابلة للقراءة'
    );
  }

  const rows = parseSheetRows(
    sheetFiles.get(sheet.path).toString('utf8'), sharedStrings, withMeta
  );
  rows.hiddenSheetNames = sheet.hiddenSheetNames;
  rows.sheetName = sheet.sheetName || '';
  rows.otherVisibleSheetNames =
    sheet.otherVisibleSheetNames || [];
  return rows;
}

module.exports = {
  buildXlsx, parseXlsx, parseXlsxRows, crc32, buildZip,
  splitSheetsForRowLimit, XLSX_MAX_ROWS_PER_SHEET,
  writeXlsxStreaming, planSheetParts
};
