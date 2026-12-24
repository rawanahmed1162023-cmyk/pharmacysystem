'use strict';
// المرحلة 101 (2.19.28): دفعة الملصقات — سلوك واجهة حقيقي
// فوق DOM وهمي: Enter البحث، رفض النسخ، العدّاد، مسح
// الاختيار، ملخص ترتيب الخروج، تعطيل الحجم مع الرول،
// ونص تنبيه إعادة الطباعة.
const fs = require('fs');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}
class El {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.textContent = '';
    this.className = ''; this.checked = false; this.value = '';
    this.scrollTop = 0; this.clientHeight = 260;
    this.scrollHeight = 10000; this.listeners = {};
    this.style = { setProperty: (k, v) => { this.style[k] = v; } };
    this.dataset = {}; this.disabled = false; this.focused = false;
  }
  appendChild(child) {
    if (child && child.isFragment) this.children.push(...child.children);
    else this.children.push(child);
    return child;
  }
  replaceChildren() { this.children = []; this.textContent = ''; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  focus() { this.focused = true; }
}
const elements = {};
['labelSearch', 'labelCopies', 'labelSize', 'labelPaper',
 'labelsMedicineList', 'labelsListCounter', 'labelsMessage',
 'printLabelsBtn', 'clearLabelsSelectionBtn', 'labelsGrid',
 'labelsPrint', 'labelsPrintMessage', 'labelsPrintSummary'
].forEach(id => { elements[id] = new El('div'); });
elements.labelCopies.value = '1';
elements.labelSize.value = 'medium';
elements.labelPaper.value = 'a4';
const document = {
  getElementById: (id) => elements[id] || null,
  createElement: (tag) => new El(tag),
  createDocumentFragment: () => {
    const f = new El('fragment'); f.isFragment = true; return f;
  },
  head: new El('head')
};
const api = { getMedicines: async () => [] };
function normalizeArabic(value) {
  return String(value || '').replace(/[إأآ]/g, 'ا')
    .replace(/ة/g, 'ه').trim();
}
const appSettings = { pharmacy_name: 'صيدلية الاختبار' };
const trainingModeActive = false;
let printContext = null, shownSection = null;
function setPrintContext(ctx) { printContext = ctx; }
function showPrintSection(id) { shownSection = id; }
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing start ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing end ' + b);
  return src.slice(start, end);
}
const combined =
  sliceBetween(HTML, 'function formatMoney',
    '// قيمة خام لخانة رقم') +
  sliceBetween(HTML, 'function roundedSellingPriceCents',
    '// مبلغ مكتوب بأكثر') +
  sliceBetween(HTML, 'function barcodeZeroNormalized',
    '// تحويل الأرقام العربية') +
  sliceBetween(HTML, 'let labelsMedicines = [];',
    'async function deleteExpense');
const __exports = {};
eval(combined +
  '\n;__exports.setMedicines=(m)=>{labelsMedicines=m;};' +
  '\n;__exports.render=renderLabelsMedicineList;' +
  '\n;__exports.selected=selectedLabelMedicineIds;' +
  '\n;__exports.print=printSelectedLabels;' +
  '\n;__exports.parseCopies=parseLabelCopies;' +
  '\n;__exports.alertText=labelReprintAlertText;' +
  '\n;__exports.syncSize=syncLabelSizeState;');

// ترتيب القائمة: ب قبل أ في الكتالوج (id تنازلي من الخادم)
const medB = { id: 2, name: 'دواء ب', barcode: '222', selling_price: 90 };
const medA = { id: 1, name: 'دواء أ', barcode: '111', selling_price: 45.01 };
__exports.setMedicines([medB, medA]);
__exports.render();

// 1) Enter في البحث يفضل مكانه: منع ووقف انتشار، بلا تعليم
{
  let prevented = false, stopped = false;
  elements.labelSearch.listeners.keydown({
    key: 'Enter',
    preventDefault: () => { prevented = true; },
    stopPropagation: () => { stopped = true; }
  });
  check('1 search Enter prevented and stopped',
    prevented && stopped);
  check('1 search Enter selects nothing automatically',
    __exports.selected.size === 0);
  let otherPrevented = false;
  elements.labelSearch.listeners.keydown({
    key: 'a', preventDefault: () => { otherPrevented = true; },
    stopPropagation: () => {}
  });
  check('1 normal key untouched', !otherPrevented);
}

// اختيار أ ثم ب بالنقر (ترتيب نقر عكس ترتيب القائمة)
__exports.selected.add(1);
__exports.selected.add(2);
elements.labelCopies.value = '3';
elements.labelCopies.listeners.input();
check('1 counter total labels 2x3=6',
  elements.labelsListCounter.textContent.includes(
    'إجمالي الملصقات: 6'),
  elements.labelsListCounter.textContent);

// 2) ملخص ترتيب الخروج الفعلي: ب أولًا رغم نقر أ أولًا
{
  check('2 print succeeds', __exports.print() === true);
  check('2 grid has 6 labels',
    elements.labelsGrid.children.length === 6,
    elements.labelsGrid.children.length);
  const prices = elements.labelsGrid.children.map(label =>
    label.children[label.children.length - 1].textContent);
  check('2 exit order B x3 then A x3 (90 then 45.50)',
    prices.slice(0, 3).every(p => p.includes('90.00')) &&
    prices.slice(3).every(p => p.includes('45.50')),
    prices.join('|'));
  const summary = elements.labelsPrintSummary;
  const list = summary.children[1];
  check('2 summary numbered in exit order with copies and price',
    summary.children[0].textContent.includes('إجمالي 6 ملصق') &&
    list.children[0].textContent.includes('دواء ب × 3 نسخة × 90.00') &&
    list.children[1].textContent.includes('دواء أ × 3 نسخة × 45.50'),
    summary.children.map(c => c.textContent).join('|') + '/' +
    list.children.map(c => c.textContent).join('|'));
  check('2 printed label has pharmacy and price only, no med name',
    elements.labelsGrid.children[0].children.length === 2 &&
    elements.labelsGrid.children[0].children[0].textContent ===
      'صيدلية الاختبار');
  check('2 preview shown with labels context',
    shownSection === 'labelsPrint' &&
    printContext.sectionId === 'labelsPrint');
}

// 1) نسخ مرفوضة صراحة: 999 وفارغ وعربية وصفر وكسر
for (const bad of ['999', '', '٣', '0', '2.5', '-1', '1e2']) {
  elements.labelCopies.value = bad;
  elements.labelCopies.focused = false;
  const ok = __exports.print();
  check('1 copies rejected explicitly: ' + JSON.stringify(bad),
    ok === false &&
    elements.labelsMessage.textContent.includes('من 1 إلى 100') &&
    elements.labelCopies.focused === true &&
    __exports.parseCopies() === null,
    elements.labelsMessage.textContent);
  check('1 summary cleared on rejected copies: ' +
    JSON.stringify(bad),
    elements.labelsPrintSummary.children.length === 0);
}
elements.labelCopies.value = '100';
check('1 copies 100 accepted', __exports.parseCopies() === 100);
elements.labelCopies.listeners.input();
check('1 counter total 2x100=200',
  elements.labelsListCounter.textContent.includes(
    'إجمالي الملصقات: 200'),
  elements.labelsListCounter.textContent);
elements.labelCopies.value = '999';
elements.labelCopies.listeners.input();
check('1 counter flags invalid copies',
  elements.labelsListCounter.textContent.includes(
    'عدد النسخ غير صحيح'),
  elements.labelsListCounter.textContent);

// 1) زر مسح الاختيار
elements.labelCopies.value = '1';
elements.clearLabelsSelectionBtn.listeners.click();
check('1 clear selection button empties selection',
  __exports.selected.size === 0 &&
  elements.labelsListCounter.textContent.includes(
    'المختار للطباعة: 0'),
  elements.labelsListCounter.textContent);
check('1 print with no selection refused by name of action',
  __exports.print() === false &&
  elements.labelsMessage.textContent.includes('اختر دواءً'));

// 4) الحجم يُعطَّل مع الرول ويعود مع A4
elements.labelPaper.value = 'roll40';
elements.labelPaper.listeners.change();
check('4 size disabled with roll40', elements.labelSize.disabled);
elements.labelPaper.value = 'roll50';
__exports.syncSize();
check('4 size disabled with roll50', elements.labelSize.disabled);
elements.labelPaper.value = 'a4';
__exports.syncSize();
check('4 size enabled back on A4, value kept',
  !elements.labelSize.disabled &&
  elements.labelSize.value === 'medium');

// 3) نص تنبيه إعادة الطباعة: فعلي فقط
{
  const text = __exports.alertText([
    { name: 'دواء ب', oldPrice: 75, newPrice: 90 },
    { name: 'دواء أ', oldPrice: 45.01, newPrice: 45.5 }
  ]);
  check('3 alert names old to new and reprint',
    text.includes('«دواء ب» من 75.00 إلى 90.00') &&
    text.includes('أعد طباعة ملصقاتها') &&
    !text.includes('دواء أ'),
    text);
  check('3 no change no alert',
    __exports.alertText({ name: 'س', oldPrice: 10, newPrice: 10 }) === '' &&
    __exports.alertText(null) === '' &&
    __exports.alertText([]) === '');
}

console.log(`phase101 node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
