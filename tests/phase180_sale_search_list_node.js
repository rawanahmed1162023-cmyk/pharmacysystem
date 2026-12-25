'use strict';
// المرحلة 180: قائمة نتائج بحث البيع المدمجة (عيب جهاز
// المالك 2026-12-25 «القايمه عامله كدا دي لي يعم»).
// السبب: نافذة <select> الأصلية في Chromium تتمدد بعرض
// أطول خيار (تنبيه البطاقة التوأم) وارتفاع حتى 50 نتيجة،
// فتخرج بدايات السطور بره الشاشة في RTL وتغطي السلة
// صندوقًا أبيض شبه فارغ. الاختبار يشغّل كود القائمة
// الحقيقي من index.html فوق DOM وهمي: فتح/قفل، أسهم
// تتخطى المعطّل، Enter يختار، Esc بلا تغيير، تنبيه توأم
// مقروء، ومحاكاة ارتفاع عند زوم 100/125/150% لنتائج
// قليلة وكثيرة من قيم CSS الحقيقية.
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
  } else console.log('ok - ' + name);
}

// ===== DOM وهمي بالقدر الذي يستخدمه كود القائمة =====
class FakeEvent {
  constructor(type, opts) {
    this.type = type;
    this.bubbles = !!(opts && opts.bubbles);
    this.defaultPrevented = false;
    this.propagationStopped = false;
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.propagationStopped = true; }
}
class FakeEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.parentElement = null;
    this._text = '';
    this._classes = new Set();
    const self = this;
    this.classList = {
      add: (...c) => c.forEach(x => self._classes.add(x)),
      remove: (...c) => c.forEach(x => self._classes.delete(x)),
      contains: (c) => self._classes.has(c),
      toggle: (c, force) => {
        if (force === undefined) force = !self._classes.has(c);
        if (force) self._classes.add(c); else self._classes.delete(c);
        return force;
      }
    };
  }
  set className(v) {
    this._classes = new Set(String(v).split(/\s+/).filter(Boolean));
  }
  get className() { return Array.from(this._classes).join(' '); }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() {
    return this._text + this.children.map(c => c.textContent).join('');
  }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k]; }
  appendChild(child) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  replaceChildren() { this.children = []; }
  contains(el) {
    if (el === this) return true;
    return this.children.some(c => c.contains(el));
  }
  addEventListener(type, fn) {
    (this.listeners[type] = this.listeners[type] || []).push(fn);
  }
  dispatchEvent(event) {
    event.target = event.target || this;
    (this.listeners[event.type] || []).slice()
      .forEach(fn => fn.call(this, event));
    return !event.defaultPrevented;
  }
  focus() { document.activeElement = this; }
}
const picker = new FakeEl('div');
const select = new FakeEl('select');
const list = new FakeEl('div');
list.className = 'sale-medicine-list hidden';
const warning = new FakeEl('p');
select.options = [{ value: '', textContent: 'اختار الدواء', disabled: false }];
select.value = '';
picker.appendChild(select);
picker.appendChild(list);
const byId = {
  salesMedicine: select,
  salesMedicineList: list,
  salesMedicineWarning: warning
};
const document = new FakeEl('#document');
document.activeElement = null;
document.getElementById = (id) => byId[id] || null;
document.createElement = (tag) => new FakeEl(tag);
let observerCallback = null;
class FakeMutationObserver {
  constructor(cb) { observerCallback = cb; }
  observe() {}
}
function setOptions(rows, value) {
  select.options = rows.map(r => ({
    value: r[0], textContent: r[1], disabled: !!r[2]
  }));
  select.value = value || '';
  if (observerCallback) observerCallback();
}
const TWIN_TEXT = ' دواء تجريبي — المتاح: 0 علبة — السعر: 90.00 جنيه ' +
  '— باركود 123456 — ⚠ فيه بطاقة تانية بنفس الاسم عليها ' +
  '60 علبة (باركود 567890) — راجع البطاقة قبل البيع، ' +
  'ومفيش تبديل تلقائي ';

// ===== تشغيل كود القائمة الحقيقي من index.html =====
const start = HTML.indexOf('// قائمة نتائج بحث البيع المدمجة');
const end = HTML.indexOf('\nasync function openSales()', start);
check('picker code slice found in index.html', start >= 0 && end > start);
const code = HTML.slice(start, end);
const factory = new Function(
  'document', 'Event', 'MutationObserver',
  code + '\nreturn { openSaleMedicineList, closeSaleMedicineList,' +
  ' saleMedicineListIsOpen, updateSalesMedicineWarning };');
const api = factory(document, FakeEvent, FakeMutationObserver);
function fire(el, type, props) {
  const event = new FakeEvent(type);
  Object.assign(event, props || {});
  el.dispatchEvent(event);
  return event;
}

// ===== نتائج قليلة + تنبيه توأم =====
setOptions([
  ['', 'اختار الدواء'],
  ['7', TWIN_TEXT],
  ['8', ' دواء آخر — المتاح: 5 علبة — السعر: 10.00 جنيه ']
], '');
check('list starts closed', !api.saleMedicineListIsOpen());
const md = fire(select, 'mousedown');
check('mousedown on select prevented (no native popup)',
  md.defaultPrevented);
check('list opens on click', api.saleMedicineListIsOpen());
check('aria-expanded true',
  select.getAttribute('aria-expanded') === 'true');
check('rows = options (3, few results)', list.children.length === 3,
  String(list.children.length));
check('twin row text complete and readable in row',
  list.children[1].textContent.includes('⚠ فيه بطاقة تانية') &&
  list.children[1].textContent.includes('567890') &&
  list.children[1].textContent.includes('ومفيش تبديل تلقائي'));
check('focus moved into list', document.activeElement === list);
fire(list, 'keydown', { key: 'ArrowDown' });
check('ArrowDown highlights twin row',
  list.children[1].className.includes('is-active'));
fire(list, 'keydown', { key: 'ArrowDown' });
check('ArrowDown again highlights next row',
  list.children[2].className.includes('is-active'));
fire(list, 'keydown', { key: 'ArrowUp' });
check('ArrowUp back to twin row',
  list.children[1].className.includes('is-active'));
let changes = 0;
select.addEventListener('change', () => { changes++; });
const enter = fire(list, 'keydown', { key: 'Enter' });
check('Enter prevented (no global move-next double)',
  enter.defaultPrevented);
check('Enter chooses highlighted medicine', select.value === '7');
check('change event dispatched once', changes === 1);
check('list closes after Enter', !api.saleMedicineListIsOpen());
check('focus returns to select', document.activeElement === select);
check('twin warning line readable under select',
  warning.textContent.startsWith('⚠ فيه بطاقة تانية') &&
  warning.textContent.includes('60 علبة (باركود 567890)') &&
  warning.textContent.includes('ومفيش تبديل تلقائي'),
  warning.textContent);

// ===== Esc بلا تغيير + تخطي المعطّل =====
setOptions([
  ['', 'اختار الدواء'],
  ['', 'نتائج بكلمات البحث بترتيب مختلف — اختر بنفسك', true],
  ['9', ' صنف أ — المتاح: 1 علبة — السعر: 5.00 جنيه '],
  ['10', ' صنف ب — المتاح: 2 علبة — السعر: 6.00 جنيه ']
], '9');
api.openSaleMedicineList();
check('open highlights selected row',
  list.children[2].className.includes('is-active') &&
  list.children[2].className.includes('is-selected'));
fire(list, 'keydown', { key: 'ArrowUp' });
check('ArrowUp skips disabled note row to default',
  list.children[0].className.includes('is-active'));
fire(list, 'keydown', { key: 'ArrowDown' });
check('ArrowDown skips disabled note row',
  list.children[2].className.includes('is-active'));
const esc = fire(list, 'keydown', { key: 'Escape' });
check('Esc closes, stops propagation, value unchanged',
  esc.defaultPrevented && esc.propagationStopped &&
  !api.saleMedicineListIsOpen() && select.value === '9');
check('warning cleared for non-twin selection',
  warning.textContent === '');

// ===== نتائج كثيرة (51) + نقر خارجي + مسافة تفتح =====
const many = [['', 'اختار الدواء']];
for (let i = 1; i <= 50; i++) {
  many.push([String(i),
    ' دواء رقم ' + i + ' — المتاح: 3 علبة — السعر: 20.00 جنيه ']);
}
setOptions(many, '');
const space = fire(select, 'keydown', { key: ' ' });
check('Space on closed select opens compact list, not native',
  space.defaultPrevented && api.saleMedicineListIsOpen());
check('many rows rendered (51)', list.children.length === 51);
for (let i = 0; i < 60; i++) {
  fire(list, 'keydown', { key: 'ArrowDown' });
}
check('ArrowDown stops at last row (no wrap past end)',
  list.children[50].className.includes('is-active'));
const outside = new FakeEl('div');
fire(document, 'mousedown', { target: outside });
check('outside mousedown closes list',
  !api.saleMedicineListIsOpen());

// ===== CSS الحقيقي + محاكاة الزوم =====
const cssStart = HTML.indexOf('.sale-medicine-list {');
const css = HTML.slice(cssStart, HTML.indexOf('}', cssStart));
check('list width = field width (100%), never content width',
  /width:\s*100%/.test(css) && !/max-content/.test(css) &&
  /inset-inline:\s*0/.test(css));
check('height auto (fits results) with cap + internal scroll',
  /height:\s*auto/.test(css) &&
  /max-height:\s*min\(300px,\s*45vh\)/.test(css) &&
  /overflow-y:\s*auto/.test(css) &&
  /overflow-x:\s*hidden/.test(css));
const rowCss = HTML.slice(HTML.indexOf('.sale-medicine-option {'),
  HTML.indexOf('}', HTML.indexOf('.sale-medicine-option {')));
check('rows wrap (twin warning readable, no horizontal push)',
  /white-space:\s*normal/.test(rowCss) &&
  /overflow-wrap:\s*anywhere/.test(rowCss));
check('no fixed height on sale search list anywhere',
  !/\.sale-medicine-list\s*\{[^}]*[^-]height:\s*[1-9]/.test(HTML));
// محاكاة: شاشة 1366×768، سطر ~37px عند 100% (حشو 16 +
// خط 14×1.5)، وتنبيه التوأم يلف لسطرين/ثلاثة في عرض
// الخانة. عند زوم z تتضخم px بصريًا z مرة وسقف 45vh
// يبقى 45% من الشاشة بصريًا مهما كان الزوم.
const ROW = 37, TWIN_ROW = 79, SCREEN_H = 768;
for (const zoom of [1, 1.25, 1.5]) {
  const capVisual = Math.min(300 * zoom, 0.45 * SCREEN_H);
  const fewVisual = Math.min((ROW + TWIN_ROW + ROW) * zoom, capVisual);
  const manyVisual = Math.min(51 * ROW * zoom, capVisual);
  check('zoom ' + Math.round(zoom * 100) +
    '% few results compact (' + Math.round(fewVisual) +
    'px visual, fits content)',
    fewVisual <= 0.32 * SCREEN_H && fewVisual < capVisual + 1);
  check('zoom ' + Math.round(zoom * 100) +
    '% many results capped+scroll (' + Math.round(manyVisual) +
    'px visual <= 45% screen)',
    manyVisual <= 0.45 * SCREEN_H + 0.5 &&
    51 * ROW * zoom > capVisual);
}

console.log('phase180: ' + (checks - failures) + '/' + checks +
  (failures ? ' FAILURES=' + failures : ' all green'));
process.exit(failures ? 1 : 0);
