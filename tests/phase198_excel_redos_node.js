'use strict';
// المرحلة 198: علاج ReDoS التربيعي في تحليل Excel
// (فحص 2026-12-26): مسح XML خطي بـindexOf بدل regex كسول
// في xlsx.js. ملف مصنّع بعناصر غير مغلقة يُرفض عربيًا في
// أجزاء من الثانية بدل تجميد الاستيراد، والاستيراد الصحيح
// (ملف مورد بشكل Excel الحقيقي + دليل 27,471 صنفًا) بنفس
// الأرقام حرفيًا وإعادة الاستيراد مطابقة.
// node tests/phase198_excel_redos_node.js
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const { buildXlsx, parseXlsx, parseXlsxRows, buildZip } =
  require(path.join(REPO, 'xlsx.js'));

let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
function timed(fn) {
  const t0 = process.hrtime.bigint();
  let result, error = null;
  try { result = fn(); } catch (e) { error = e; }
  return {
    result, error,
    ms: Number(process.hrtime.bigint() - t0) / 1e6
  };
}

function craft({ sheetXml, sharedXml, workbookXml, relsXml }) {
  const workbook = workbookXml ||
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/' +
    'spreadsheetml/2006/main" xmlns:r="http://schemas.' +
    'openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="قائمة المورد" sheetId="1" ' +
    'r:id="rId1"/></sheets></workbook>';
  const rels = relsXml ||
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.' +
    'org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.' +
    'openxmlformats.org/officeDocument/2006/relationships/' +
    'worksheet" Target="worksheets/sheet1.xml"/>' +
    '</Relationships>';
  const entries = [
    { name: 'xl/workbook.xml', data: Buffer.from(workbook) },
    { name: 'xl/_rels/workbook.xml.rels',
      data: Buffer.from(rels) },
    { name: 'xl/worksheets/sheet1.xml',
      data: Buffer.from(sheetXml ||
        '<worksheet><sheetData/></worksheet>') }
  ];
  if (sharedXml !== undefined) {
    entries.push({ name: 'xl/sharedStrings.xml',
      data: Buffer.from(sharedXml) });
  }
  return buildZip(entries);
}

// ===== 1) ملفات مصنّعة: رفض واضح سريع بلا تجميد =====
// قبل الإصلاح: 20 ألف صف غير مغلق = 10.5 ثانية، و100 ألف
// لم ينتهِ خلال 25 ثانية (نمو تربيعي). الحد هنا ثانيتان
// بسخاء؛ المقاس فعليًا عشرات المللي ثانية.
for (const n of [20000, 100000]) {
  const cases = [
    ['row', craft({ sheetXml:
      '<worksheet><sheetData>' +
      '<row r="1"><c r="A1"><v>1</v></c>'.repeat(n) +
      '</sheetData></worksheet>' }), 'غير مغلق'],
    ['si', craft({ sharedXml:
      '<sst>' + '<si><t>abc'.repeat(n) + '</sst>' }),
      'غير مغلق'],
    ['cell', craft({ sheetXml:
      '<worksheet><sheetData><row r="1">' +
      '<c r="A1"><v>1</v>'.repeat(n) +
      '</row></sheetData></worksheet>' }), 'غير مغلق'],
    ['t', craft({ sheetXml:
      '<worksheet><sheetData><row r="1">' +
      '<c r="A1" t="inlineStr"><is>' + '<t>abc'.repeat(n) +
      '</is></c></row></sheetData></worksheet>' }),
      'غير مغلق'],
    // بلا رفض لكن بنفس نتيجة ما قبل الإصلاح وبزمن خطي:
    ['cols', craft({ sheetXml:
      '<worksheet>' + '<cols>'.repeat(n) +
      '<sheetData/></worksheet>' }), null],
    ['v', craft({ sheetXml:
      '<worksheet><sheetData><row r="1"><c r="A1">' +
      '<v>1'.repeat(n) +
      '</c></row></sheetData></worksheet>' }), null],
    ['sheet-tag', craft({ workbookXml:
      '<workbook><sheets>' + '<sheet name="x" '.repeat(n) }),
      null],
    ['rel-tag', craft({ relsXml:
      '<Relationships>' +
      '<Relationship Id="r" '.repeat(n) }), 'لا توجد ورقة']
  ];
  for (const [label, buf, expectErrorPart] of cases) {
    const { result, error, ms } = timed(() => parseXlsx(buf));
    check('1 crafted ' + label + ' x' + n + ' fast',
      ms < 2000, ms.toFixed(1) + 'ms');
    if (expectErrorPart) {
      check('1 crafted ' + label + ' x' + n +
        ' clear Arabic rejection',
        !!error && error.message.includes(expectErrorPart),
        error ? error.message : 'no error, rows=' +
          (result && result.length));
    } else {
      check('1 crafted ' + label + ' x' + n +
        ' same empty outcome as before',
        !error && result.length === 0,
        error ? error.message : 'rows=' + result.length);
    }
  }
}

// ===== 2) ملف مورد واقعي بشكل Excel الحقيقي =====
// sharedStrings + أرقام + خلايا فارغة/خطأ/مخفية + si فارغ
// ذاتي الإغلاق + نص غني بعدة runs + صيغة نصية وبوليان.
{
  const shared = '<sst count="9" uniqueCount="9">' +
    '<si><t>اسم الدواء</t></si>' +
    '<si><t>باركود</t></si>' +
    '<si><t>سعر البيع</t></si>' +
    '<si><t>بانادول إكسترا 24 قرص</t></si>' +
    '<si/>' +
    '<si><r><t>كونجستال </t></r><r><t>أقراص</t></r></si>' +
    '<si><t>عمود مخفي قديم</t></si>' +
    '<si><t>فيتامين سي 1000</t></si>' +
    '<si><t>سعر قديم</t></si>' +
    '</sst>';
  const sheet = '<worksheet>' +
    '<cols><col min="5" max="5" hidden="1" width="0"/></cols>' +
    '<sheetData>' +
    '<row r="1">' +
    '<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c>' +
    '<c r="C1" t="s"><v>2</v></c><c r="E1" t="s"><v>6</v></c>' +
    '</row>' +
    '<row r="2">' +
    '<c r="A2" t="s"><v>3</v></c>' +
    '<c r="B2"><v>6223001234567</v></c>' +
    '<c r="C2"><v>85.5</v></c><c r="D2"><v>120</v></c>' +
    '<c r="E2" t="s"><v>8</v></c>' +
    '</row>' +
    '<row r="3" hidden="1">' +
    '<c r="A3" t="s"><v>7</v></c><c r="C3"><v>999</v></c>' +
    '</row>' +
    '<row r="4">' +
    '<c r="A4" t="s"><v>5</v></c>' +
    '<c r="B4" t="e"><v>#N/A</v></c>' +
    '<c r="C4"><v>42.25</v></c>' +
    '<c r="D4" t="b"><v>1</v></c>' +
    '</row>' +
    '<row r="5">' +
    '<c r="A5" t="inlineStr"><is><t>أوجمنتين 1جم</t></is></c>' +
    '<c r="C5" t="str"><v>67</v></c>' +
    '<c r="D5"/>' +
    '</row>' +
    '<row r="6"/>' +
    '</sheetData></worksheet>';
  const buf = craft({ sheetXml: sheet, sharedXml: shared });

  const { result: rows, error, ms } = timed(() => parseXlsx(buf));
  check('2 supplier file parses', !error && rows.length === 5,
    error ? error.message : 'rows=' + rows.length);
  check('2 header exact, hidden col blanked',
    rows[0][0] === 'اسم الدواء' && rows[0][1] === 'باركود' &&
    rows[0][2] === 'سعر البيع' && rows[0][4] === '');
  check('2 hidden column reported',
    JSON.stringify(rows.hiddenColumns) === '["E"]',
    JSON.stringify(rows.hiddenColumns));
  check('2 medicine row numbers exact',
    rows[1][0] === 'بانادول إكسترا 24 قرص' &&
    rows[1][1] === '6223001234567' && rows[1][2] === '85.5' &&
    rows[1][3] === '120' && rows[1][4] === '');
  check('2 rich-text runs joined, error cell blanked',
    rows[3][0] === 'كونجستال أقراص' && rows[3][1] === '' &&
    rows[3][2] === '42.25' && rows[3][3] === 'TRUE');
  check('2 error cell recorded with address',
    rows.errorCells.length === 1 &&
    rows.errorCells[0].row === 4 &&
    rows.errorCells[0].column === 'B' &&
    rows.errorCells[0].error === '#N/A',
    JSON.stringify(rows.errorCells));
  check('2 inlineStr + formula str exact',
    rows[4][0] === 'أوجمنتين 1جم' && rows[4][2] === '67');
  check('2 sheet name carried', rows.sheetName === 'قائمة المورد',
    rows.sheetName);
  // مجموع أسعار البيع بالقروش كما هو بلا أي تغيير أرقام:
  // 85.50 + 999 (صف مخفي يقرأه parseXlsx ويقرر المستورد)
  // + 42.25 + 67 = 1193.75
  const pricePiasters = rows.slice(1).reduce((sum, row) =>
    sum + Math.round(Number(row[2] || 0) * 100), 0);
  check('2 price total piasters unchanged',
    pricePiasters === 119375, String(pricePiasters));

  // إعادة الاستيراد: نفس الملف مرة ثانية = نفس الصفوف حرفيًا
  const again = parseXlsx(buf);
  check('2 reimport identical',
    JSON.stringify(again) === JSON.stringify(rows) &&
    JSON.stringify(again.errorCells) ===
      JSON.stringify(rows.errorCells) &&
    JSON.stringify(again.hiddenColumns) ===
      JSON.stringify(rows.hiddenColumns));

  // parseXlsxRows: أرقام الصفوف الحقيقية وعلم الإخفاء
  const meta = parseXlsxRows(buf);
  check('2 meta row numbers and hidden flag',
    meta.length === 5 && meta[2].rowNumber === 3 &&
    meta[2].hidden === true && meta[1].hidden === false &&
    meta[2].cells[0] === 'فيتامين سي 1000');
  console.log('  supplier parse: ' + ms.toFixed(1) + 'ms');
}

// ===== 3) دليل 27,471 صنفًا بشكل sharedStrings =====
{
  const COUNT = 27471;
  let shared = '<sst>';
  let sheetRows = '';
  for (let i = 1; i <= COUNT; i++) {
    shared += '<si><t>دواء رقم ' + i + '</t></si>';
    sheetRows += '<row r="' + i + '"><c r="A' + i +
      '" t="s"><v>' + (i - 1) + '</v></c><c r="B' + i +
      '"><v>' + (10 + (i % 500)) + '.5</v></c></row>';
  }
  shared += '</sst>';
  const buf = craft({
    sheetXml: '<worksheet><sheetData>' + sheetRows +
      '</sheetData></worksheet>',
    sharedXml: shared
  });
  const { result: rows, error, ms } = timed(() => parseXlsx(buf));
  check('3 directory 27471 rows parse',
    !error && rows.length === COUNT,
    error ? error.message : 'rows=' + rows.length);
  check('3 directory first/last exact',
    rows[0][0] === 'دواء رقم 1' && rows[0][1] === '11.5' &&
    rows[COUNT - 1][0] === 'دواء رقم ' + COUNT);
  check('3 directory fast', ms < 10000, ms.toFixed(1) + 'ms');
  console.log('  directory parse: ' + ms.toFixed(1) + 'ms');
}

// ===== 4) رحلة بناء/قراءة buildXlsx ذهابًا وعودة =====
{
  const data = [
    ['الاسم', 'السعر', 'الكمية'],
    ['بانادول', '85.50', '120'],
    ['كونجستال & شركاه <جديد>', '42.25', '0'],
    ['', '', '']
  ];
  const buf = buildXlsx([{ name: 'الأدوية', rows: data }]);
  const rows = parseXlsx(buf);
  check('4 roundtrip exact (empty row dropped)',
    JSON.stringify(rows) === JSON.stringify(data.slice(0, 3)),
    JSON.stringify(rows));
}

// ===== 5) غلطات بشر وملفات تالفة =====
{
  const garbage = timed(() =>
    parseXlsx(Buffer.from('not a zip at all........')));
  check('5 garbage rejected in Arabic',
    !!garbage.error && /Excel|ZIP/.test(garbage.error.message),
    garbage.error && garbage.error.message);

  const good = craft({ sheetXml:
    '<worksheet><sheetData><row r="1">' +
    '<c r="A1"><v>5</v></c></row></sheetData></worksheet>' });
  const truncated = timed(() =>
    parseXlsx(good.subarray(0, Math.floor(good.length / 2))));
  check('5 truncated zip rejected',
    !!truncated.error, 'no error');

  const noWorkbook = buildZip([
    { name: 'xl/worksheets/sheet1.xml',
      data: Buffer.from('<worksheet/>') }
  ]);
  const nw = timed(() => parseXlsx(noWorkbook));
  check('5 zip without workbook rejected',
    !!nw.error && nw.error.message.includes('مصنف'),
    nw.error && nw.error.message);

  // صفوف ناقصة: خلايا متباعدة بلا r للصف وخلايا بلا مرجع
  const sparse = parseXlsx(craft({ sheetXml:
    '<worksheet><sheetData>' +
    '<row><c><v>1</v></c><c><v>2</v></c></row>' +
    '<row r="9"><c r="D9"><v>44</v></c></row>' +
    '<rowx r="10"><c r="A10"><v>99</v></c></rowx>' +
    '</sheetData></worksheet>' }));
  check('5 sparse/missing refs keep positions, rowx ignored',
    sparse.length === 2 && sparse[0][0] === '1' &&
    sparse[0][1] === '2' && sparse[1][3] === '44' &&
    sparse[1][0] === '',
    JSON.stringify(sparse));

  // ورقة فارغة تمامًا
  const empty = parseXlsx(craft({}));
  check('5 empty sheet = zero rows', empty.length === 0);

  // اسم ورقة فيه > داخل قيمة السمة لا يكسر الوسم
  const gtName = parseXlsx(craft({
    workbookXml: '<workbook xmlns:r="urn:r"><sheets>' +
      '<sheet name="أسعار > 100" sheetId="1" r:id="rId1"/>' +
      '</sheets></workbook>',
    sheetXml: '<worksheet><sheetData><row r="1">' +
      '<c r="A1"><v>7</v></c></row></sheetData></worksheet>'
  }));
  check('5 sheet name with > survives',
    gtName.sheetName === 'أسعار > 100' &&
    gtName[0][0] === '7', gtName.sheetName);

  // <six> ليس <si> و<text> ليس <t>: لا التباس حدود
  const boundary = parseXlsx(craft({
    sharedXml: '<sst><six><t>غلط</t></six>' +
      '<si><t>صح</t></si></sst>',
    sheetXml: '<worksheet><sheetData><row r="1">' +
      '<c r="A1" t="s"><v>0</v></c>' +
      '<c r="B1" t="inlineStr"><is><text>غلط</text>' +
      '<t>تمام</t></is></c>' +
      '</row></sheetData></worksheet>'
  }));
  check('5 tag boundaries exact',
    boundary[0][0] === 'صح' && boundary[0][1] === 'تمام',
    JSON.stringify(boundary[0]));
}

console.log('phase198: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
