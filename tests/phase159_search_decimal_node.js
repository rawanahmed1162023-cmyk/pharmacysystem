'use strict';

// بحث التركيز العشري والاسم الملتصق: «.5mg» لا تطابق
// 10.5mg (كانت تُضاف بـEnter كنتيجة وحيدة)، توحيد
// الفاصلة العشرية والأصفار الزائدة، و«concor5» تجد
// «Concor 5» دون أن تجد «Concor 50».

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(
  path.join(root, 'index.html'), 'utf8'
);

let passed = 0;
let failed = 0;

function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log('ok - ' + name);
  } else {
    failed += 1;
    console.log(
      'FAIL - ' + name +
      (detail === undefined
        ? ''
        : ' :: ' + JSON.stringify(detail))
    );
  }
}

function extractFunction(source, name) {
  const start = source.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('missing function ' + name);
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false;
        i += 1;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      lineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      blockComment = true;
      i += 1;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error('unterminated function ' + name);
}

global.medicineKeysCache = new WeakMap();
global.lastQueryRaw = null;
global.lastQueryParts = null;

const uiNames = [
  'normalizeArabic', 'barcodeZeroNormalized',
  'medicineKeys', 'searchQueryParts',
  'normalizedSearchQuery',
  'medicineBarcodeMatchesQuery', 'medicineSearchKey',
  'canonSearchText', 'medicineSearchCanonMatch',
  'medicineSearchTextMatch', 'medicineMatchesQuery',
  'medicineWordRescueMatches'
];
const ui = eval(
  uiNames.map((name) =>
    extractFunction(html, name)
  ).join('\n') +
  '\n;({' + uiNames.join(',') + '})'
);

function idsOf(meds, query) {
  return meds
    .filter((m) => ui.medicineMatchesQuery(m, query))
    .map((m) => m.id);
}

function expectIds(name, meds, query, expected) {
  const actual = idsOf(meds, query);
  check(name,
    JSON.stringify(actual) === JSON.stringify(expected),
    { query, actual, expected });
}

// ---------- 1) سلامة الفاصلة العشرية ----------

const decimalMeds = [
  { id: 1, name: 'Drug 0.5mg', barcode: '' },
  { id: 2, name: 'Drug 2.5mg', barcode: '' },
  { id: 3, name: 'Drug 5mg', barcode: '' },
  { id: 4, name: 'Drug 5.5mg', barcode: '' },
  { id: 5, name: 'Drug 10.5mg', barcode: '' },
  { id: 6, name: 'Drug 15mg', barcode: '' },
  { id: 7, name: 'Drug 20.5mg', barcode: '' }
];

// العيب الأصلي: .5mg كانت تطابق 10.5mg.
expectIds('بحث .5mg يجد 0.5 فقط لا 10.5/20.5',
  decimalMeds, '.5mg', [1]);
expectIds('بحث ,5mg يجد 0.5 فقط لا 10.5/20.5',
  decimalMeds, ',5mg', [1]);
expectIds('بحث ٫5mg يجد 0.5 فقط لا 10.5/20.5',
  decimalMeds, '٫5mg', [1]);
expectIds('بحث .5 وحده يجد 0.5 فقط',
  decimalMeds, '.5', [1]);

// أساسيات phase136.
expectIds('بحث 5mg لا يطابق 0.5/2.5/5.5/15',
  decimalMeds, '5mg', [3]);
expectIds('بحث 0.5mg يطابق صاحبها فقط',
  decimalMeds, '0.5mg', [1]);
expectIds('بحث 2 لا يطابق 2.5',
  decimalMeds, '2', []);
expectIds('بحث 5 لا يطابق 0.5/2.5/5.5/15',
  decimalMeds, '5', [3]);
expectIds('بحث 10.5mg يطابق صاحبها فقط',
  decimalMeds, '10.5mg', [5]);

// توحيد الفاصلة والأصفار الزائدة على الطرفين.
const unifyMeds = [
  { id: 1, name: 'Drug 2٫5mg', barcode: '' },
  { id: 2, name: 'Drug 2.50mg', barcode: '' },
  { id: 3, name: 'Drug 2.5mg', barcode: '' },
  { id: 4, name: 'Drug 5.0mg', barcode: '' },
  { id: 5, name: 'Drug 5mg', barcode: '' },
  { id: 6, name: 'Drug 0.50mg', barcode: '' },
  { id: 7, name: 'Drug 2,5mg', barcode: '' }
];
expectIds('بحث 2.5 يجد 2٫5 و2.50 و2,5',
  unifyMeds, '2.5', [1, 2, 3, 7]);
expectIds('بحث 2٫5 يجد كل صور 2.5',
  unifyMeds, '2٫5', [1, 2, 3, 7]);
expectIds('بحث 2,5 يجد كل صور 2.5',
  unifyMeds, '2,5', [1, 2, 3, 7]);
expectIds('بحث 2.50 يجد كل صور 2.5',
  unifyMeds, '2.50', [1, 2, 3, 7]);
expectIds('بحث 5mg يجد 5.0mg و5mg',
  unifyMeds, '5mg', [4, 5]);
expectIds('بحث 5.0mg يجد 5.0mg و5mg',
  unifyMeds, '5.0mg', [4, 5]);
expectIds('بحث 0.5 يجد 0.50 المخزنة',
  unifyMeds, '0.5', [6]);
expectIds('بحث 0.50 يجد 0.50 المخزنة',
  unifyMeds, '0.50', [6]);
expectIds('بحث .50 يجد 0.50 المخزنة',
  unifyMeds, '.50', [6]);

// ---------- 2) الاسم الملتصق بالتركيز ----------

const gluedMeds = [
  { id: 1, name: 'Concor 5mg', barcode: '' },
  { id: 2, name: 'Concor 50mg', barcode: '' },
  { id: 3, name: 'بانادول 500 مجم', barcode: '' },
  { id: 4, name: 'بانادول 5000 مجم', barcode: '' },
  { id: 5, name: 'Vitamin B 12', barcode: '' },
  { id: 6, name: 'Vitamin D 30', barcode: '' },
  { id: 7, name: 'Vitamin D3', barcode: '' },
  { id: 8, name: 'Drug 5mcg', barcode: '' },
  { id: 9, name: 'Panadol 500mg', barcode: '' },
  { id: 10, name: 'Concor5mg', barcode: '' }
];
expectIds('بحث concor5 يجد Concor 5 لا Concor 50',
  gluedMeds, 'concor5', [1, 10]);
expectIds('بحث concor 5 يجد الملتصق Concor5mg',
  gluedMeds, 'concor 5', [1, 10]);
expectIds('بحث بانادول500 يجد بانادول 500 لا 5000',
  gluedMeds, 'بانادول500', [3]);
expectIds('بحث panadol500 يجد Panadol 500mg',
  gluedMeds, 'panadol500', [9]);
expectIds('بحث b12 يجد B 12',
  gluedMeds, 'b12', [5]);
expectIds('بحث b 12 يجد B 12',
  gluedMeds, 'b 12', [5]);
expectIds('بحث d3 يجد D3 لا D 30',
  gluedMeds, 'd3', [7]);
expectIds('بحث 5mg لا يطابق 5mcg',
  gluedMeds, '5mg', [1, 10]);
expectIds('بحث 5 mg يجد 5mg الملتصقة والمفصولة',
  gluedMeds, '5 mg', [1, 10]);
expectIds('بحث 5mcg يجد 5mcg فقط',
  gluedMeds, '5mcg', [8]);
expectIds('بحث 500mg يجد 500 مجم و500mg',
  gluedMeds, '500mg', [3, 9]);

// ---------- أساسيات phase136 الأخرى ----------

const baseMeds = [
  { id: 1, name: 'Panadol 5mg', barcode: '' },
  { id: 2, name: 'Panadol 15mg', barcode: '' },
  { id: 3, name: 'Panadol 25', barcode: '' },
  { id: 4, name: 'Drug 500mg', barcode: '' },
  { id: 5, name: 'Drug 1500mg', barcode: '' },
  { id: 6, name: 'Drug 500 mcg', barcode: '' },
  { id: 7, name: 'دواء ٥٠٠ مجم', barcode: '' }
];
expectIds('بحث 5 لا يطابق 15/25',
  baseMeds, '5', [1]);
expectIds('بحث 500 لا يطابق 1500',
  baseMeds, '500', [4, 6, 7]);
expectIds('500 mg تطابق 500mg ومجم ولا تخلط mcg',
  baseMeds, '500 mg', [4, 7]);
expectIds('500 مجم توحّد مع mg',
  baseMeds, '500 مجم', [4, 7]);
expectIds('أرقام مشرقية في البحث',
  baseMeds, '٥٠٠', [4, 6, 7]);
expectIds('500 mcg وحدها',
  baseMeds, '500 mcg', [6]);
check('إنقاذ mg 500 لا يجرّ mcg',
  JSON.stringify(
    ui.medicineWordRescueMatches(baseMeds, 'mg 500')
      .map((m) => m.id)
  ) === '[4,7]',
  ui.medicineWordRescueMatches(baseMeds, 'mg 500')
    .map((m) => m.id));

// ---------- فاصل الآلاف (إرجاع كريم) ----------

const thousandsMeds = [
  { id: 1, name: 'Vitamin D 1,000 IU', barcode: '' },
  { id: 2, name: 'Drug 1mg', barcode: '' },
  { id: 3, name: 'Omega 1,500mg', barcode: '' },
  { id: 4, name: 'Drug 1.5mg', barcode: '' },
  { id: 5, name: 'lastipen 1,200,000 iu', barcode: '' },
  { id: 6, name: 'a-viton 50.000 i.u', barcode: '' },
  { id: 7, name: 'Drug 0.025mg', barcode: '' },
  { id: 8, name: 'Drug 2,5mg', barcode: '' }
];
expectIds('بحث 1,000 يجد الألف لا 1mg',
  thousandsMeds, '1,000', [1]);
expectIds('بحث 1000 يجد المخزّن 1,000',
  thousandsMeds, '1000', [1]);
expectIds('بحث 1,500 لا يطابق 1.5',
  thousandsMeds, '1,500', [3]);
expectIds('بحث 1.5 لا يجد 1,500',
  thousandsMeds, '1.5', [4]);
expectIds('بحث 1200000 يجد 1,200,000',
  thousandsMeds, '1200000', [5]);
expectIds('بحث 50000 يجد 50.000',
  thousandsMeds, '50000', [6]);
expectIds('بحث 0.025 يبقى عشريًا',
  thousandsMeds, '0.025', [7]);
expectIds('بحث 2.5 يجد 2,5',
  thousandsMeds, '2.5', [8]);
expectIds('بحث 1,0000 لا ينهار إلى 1mg',
  thousandsMeds, '1,0000', []);
expectIds('بحث 1 لا يجد مخزّنًا 1,0000',
  [{ id: 1, name: 'Drug 1,0000mg', barcode: '' }],
  '1', []);

// نقطة بعدها 3 أرقام غير صفرية تركيز عشري لا فاصل
// آلاف: «3.375mg» ليست 3375 و«1.250mg» ليست 1250،
// وفاصل الآلاف بالنقطة لمجموعات .000 فقط كالهوية
// الخادمية («50.000» هي 50000).
const decimalThreeMeds = [
  { id: 1, name: 'Drug 3.375mg', barcode: '' },
  { id: 2, name: 'Drug 3375mg', barcode: '' },
  { id: 3, name: 'Drug 1.250mg', barcode: '' },
  { id: 4, name: 'Drug 1250mg', barcode: '' },
  { id: 5, name: 'a-viton 50.000 i.u', barcode: '' },
  { id: 6, name: 'Drug 1.25mg', barcode: '' }
];
expectIds('بحث 3375 لا يجد 3.375mg',
  decimalThreeMeds, '3375', [2]);
expectIds('بحث 3.375 يجد 3.375mg وحدها',
  decimalThreeMeds, '3.375', [1]);
expectIds('بحث 3,375 آلاف لا يجد 3.375mg',
  decimalThreeMeds, '3,375', [2]);
expectIds('بحث 1250 لا يجد 1.250mg',
  decimalThreeMeds, '1250', [4]);
expectIds('بحث 1.25 يجد 1.250mg و1.25mg',
  decimalThreeMeds, '1.25', [3, 6]);
expectIds('بحث 50000 ما زال يجد 50.000',
  decimalThreeMeds, '50000', [5]);

console.log(
  '\nphase159: ' + passed + ' passed, ' +
  failed + ' failed'
);
process.exit(failed ? 1 : 0);
