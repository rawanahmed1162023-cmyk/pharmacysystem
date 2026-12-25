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

function crc32(buffer) {
  let crc = 0xffffffff;

  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }

  return (crc ^ 0xffffffff) >>> 0;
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

function sheetXml(rows) {
  const rowParts = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetData>'];

  (rows || []).forEach((row, rowIndex) => {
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

    rowParts.push(
      '<row r="' + (rowIndex + 1) + '">' + cells.join('') + '</row>'
    );
  });

  rowParts.push('</sheetData></worksheet>');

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

// --- قراءة ZIP -----------------------------------------------------------------

// يفك أرشيف ZIP (من الدليل المركزي) ويعيد Map: اسم الملف → Buffer.
// أي خلل بنيوي يرمي خطأً عربيًا واضحًا بدل انهيار أو بيانات ناقصة.
function unzipEntries(buffer) {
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
    const needed =
      name === 'xl/workbook.xml' ||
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
    }
    pos += 46 + nameLength + extraLength + commentLength;
  }

  return files;
}

// --- قراءة xlsx ------------------------------------------------------------------

function parseSharedStrings(xml) {
  const strings = [];
  // مدخل فارغ ذاتي الإغلاق <si/> صالح في OOXML: بلا بديل
  // صريح كان يبتلع المدخل التالي كله فيزحّف كل النصوص
  // بعده موضعًا (جولة 2026-12-25 12:19 بند 6).
  const siRegex =
    /<si(?:\s[^>]*)?\/>|<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  let siMatch;

  while ((siMatch = siRegex.exec(xml)) !== null) {
    const tRegex =
      /<t(?:\s[^>]*)?\/>|<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let text = '';
    let tMatch;

    while ((tMatch = tRegex.exec(siMatch[1] || '')) !== null) {
      text += unescapeXml(tMatch[1] || '');
    }

    strings.push(text);
  }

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
    const sheetTags = workbookText.match(/<sheet\b[^>]*>/g) || [];

    if (sheetTags.length > 0) {
      const relsText = relsFile.toString('utf8');
      const relTargets = new Map();
      const relRegex = /<Relationship\b[^>]*>/g;
      let relMatch;

      while ((relMatch = relRegex.exec(relsText)) !== null) {
        const tag = relMatch[0];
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
  const colsMatch = xml.match(/<cols\b[^>]*>([\s\S]*?)<\/cols>/);

  if (colsMatch) {
    const colRegex = /<col\b[^>]*>/g;
    let colMatch;

    while ((colMatch = colRegex.exec(colsMatch[1])) !== null) {
      const attrs = colMatch[0];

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
  const rowRegex =
    /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rowMatch;
  let sequentialRow = 0;

  while ((rowMatch = rowRegex.exec(xml)) !== null) {
    if (rows.length >= 200000) {
      throw new Error('الملف فيه صفوف أكثر من المعقول — راجع الملف');
    }
    sequentialRow += 1;
    const rowAttrs = rowMatch[1] || '';
    const declaredRow = Number(
      (rowAttrs.match(/\br="(\d+)"/) || [])[1]
    );
    const rowNumber = Number.isInteger(declaredRow) &&
      declaredRow > 0 ? declaredRow : sequentialRow;
    const hidden = /\bhidden="(?:1|true)"/.test(rowAttrs);
    const cells = [];
    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch;

    while ((cellMatch = cellRegex.exec(rowMatch[2] || '')) !== null) {
      const attrs = cellMatch[1] || '';
      const inner = cellMatch[2] || '';
      const ref = (attrs.match(/r="([A-Z]+)\d+"/) || [])[1];
      const type = (attrs.match(/t="([^"]+)"/) || [])[1] || '';
      const col = ref ? columnIndex(ref) : cells.length;
      if (col > 255) {
        throw new Error('الملف فيه أعمدة أكثر من المعقول — راجع الملف');
      }

      let value = '';

      if (type === 'inlineStr') {
        const tRegex =
          /<t(?:\s[^>]*)?\/>|<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
        let tMatch;

        while ((tMatch = tRegex.exec(inner)) !== null) {
          value += unescapeXml(tMatch[1] || '');
        }
      } else {
        const vMatch = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);

        if (vMatch) {
          const raw = unescapeXml(vMatch[1]);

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
    }

    if (withMeta) {
      rows.push({ rowNumber, hidden, cells });
    } else {
      rows.push(cells);
    }
  }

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
  const files = unzipEntries(buffer);

  if (!files.has('xl/workbook.xml')) {
    throw new Error(
      'الملف ليس ملف Excel صالحًا: لا يحتوي على مصنف عمل (workbook)'
    );
  }

  const sharedStrings = files.has('xl/sharedStrings.xml')
    ? parseSharedStrings(files.get('xl/sharedStrings.xml').toString('utf8'))
    : [];

  const sheet = firstSheetPath(files);

  if (!sheet.path || !files.has(sheet.path)) {
    throw new Error(
      sheet.hiddenSheetNames.length > 0
        ? 'كل أوراق ملف Excel مخفية؛ أظهر ورقة الأدوية في ' +
          'الملف ثم أعد الاستيراد'
        : 'الملف ليس ملف Excel صالحًا: لا توجد ورقة عمل قابلة للقراءة'
    );
  }

  const rows = parseSheetRows(
    files.get(sheet.path).toString('utf8'), sharedStrings, withMeta
  );
  rows.hiddenSheetNames = sheet.hiddenSheetNames;
  rows.sheetName = sheet.sheetName || '';
  rows.otherVisibleSheetNames =
    sheet.otherVisibleSheetNames || [];
  return rows;
}

module.exports = {
  buildXlsx, parseXlsx, parseXlsxRows, crc32, buildZip,
  splitSheetsForRowLimit, XLSX_MAX_ROWS_PER_SHEET
};
