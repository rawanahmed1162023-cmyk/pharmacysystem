// ملصقات: أول 300 ثم 300 تالية عند التمرير، واختيار محفوظ.
'use strict';
const fs = require('fs');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + (detail ? ' :: ' + detail : '')); }
}
class El {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.textContent = '';
    this.className = ''; this.checked = false; this.value = '';
    this.scrollTop = 0; this.clientHeight = 260; this.scrollHeight = 10000;
    this.listeners = {};
  }
  appendChild(child) {
    if (child && child.isFragment) this.children.push(...child.children);
    else this.children.push(child);
    return child;
  }
  replaceChildren() { this.children = []; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
}
const elements = {
  labelSearch: new El('input'),
  labelsMedicineList: new El('div'),
  labelsListCounter: new El('div'),
  labelsMessage: new El('div'),
  labelCopies: new El('input')
};
elements.labelCopies.value = '1';
const document = {
  getElementById: (id) => elements[id] || null,
  createElement: (tag) => new El(tag),
  createDocumentFragment: () => {
    const f = new El('fragment'); f.isFragment = true; return f;
  }
};
const api = { getMedicines: async () => [] };
function normalizeArabic(value) {
  return String(value || '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').trim();
}
function roundedSellingPrice(value) {
  return Math.ceil(Number(value) * 2) / 2;
}
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing start ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing end ' + b);
  return src.slice(start, end);
}
const combined =
  sliceBetween(HTML, 'function barcodeZeroNormalized',
    '// تحويل الأرقام العربية') +
  sliceBetween(HTML, 'let labelsMedicines = [];',
    '// مقاسات رول طابعات الملصقات');
const __exports = {};
eval(combined +
  '\n;__exports.setMedicines=(m)=>{labelsMedicines=m;};' +
  '\n;__exports.render=renderLabelsMedicineList;' +
  '\n;__exports.loadMore=loadMoreLabelsMedicineRows;' +
  '\n;__exports.selected=selectedLabelMedicineIds;' +
  '\n;__exports.visible=()=>labelsVisibleCount;' +
  '\n;__exports.filtered=()=>labelsFilteredMedicines.length;');

const medicines = Array.from({ length: 1000 }, (_, i) => ({
  id: i + 1,
  name: i === 999 ? 'باراسيتامول أخير' : 'دواء ' + (i + 1),
  barcode: 'BC' + (i + 1),
  selling_price: 10.01
}));
__exports.setMedicines(medicines);
__exports.render();
check('first render exactly 300 rows', elements.labelsMedicineList.children.length === 300,
  elements.labelsMedicineList.children.length);
check('counter first page',
  elements.labelsListCounter.textContent.includes('معروض 300 من 1000') &&
  elements.labelsListCounter.textContent.includes('مرّر لأسفل'),
  elements.labelsListCounter.textContent);

// اختيار من أول صفحة ثم تمرير تباعًا
const firstCheckbox = elements.labelsMedicineList.children[0].children[0];
firstCheckbox.checked = true;
firstCheckbox.listeners.change();
check('selected counted', elements.labelsListCounter.textContent.includes('المختار للطباعة: 1'));
__exports.loadMore();
check('scroll appends next 300', elements.labelsMedicineList.children.length === 600);
check('counter second page', elements.labelsListCounter.textContent.includes('معروض 600 من 1000'));
__exports.loadMore();
check('scroll appends third 300', elements.labelsMedicineList.children.length === 900);
__exports.loadMore();
check('scroll appends final 100', elements.labelsMedicineList.children.length === 1000);
check('counter end', elements.labelsListCounter.textContent.includes('وصلت لآخر القائمة'));
__exports.loadMore();
check('extra scroll no duplicates', elements.labelsMedicineList.children.length === 1000);
check('selection preserved while paging', __exports.selected.has(1));

// بحث يصفّي ويعيد العرض من أول 300، والاختيار السابق محفوظ
elements.labelSearch.value = 'باراسيتامول';
__exports.render();
check('search finds last medicine', __exports.filtered() === 1 &&
  elements.labelsMedicineList.children.length === 1);
check('search counter', elements.labelsListCounter.textContent.includes('معروض 1 من 1'));
check('selection preserved during search', __exports.selected.has(1));
const lastCheckbox = elements.labelsMedicineList.children[0].children[0];
lastCheckbox.checked = true;
lastCheckbox.listeners.change();
elements.labelSearch.value = '';
__exports.render();
check('clear search resets to 300', elements.labelsMedicineList.children.length === 300);
check('both selections preserved after search clear',
  __exports.selected.has(1) && __exports.selected.has(1000) &&
  elements.labelsListCounter.textContent.includes('المختار للطباعة: 2'));
check('rounded price shown unchanged',
  elements.labelsMedicineList.children[0].children[1].textContent.includes('10.50 جنيه'));

console.log(`phase70 node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
