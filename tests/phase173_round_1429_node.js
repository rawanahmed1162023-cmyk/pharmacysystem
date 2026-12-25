'use strict';
// المرحلة 173: جولة 2026-12-25 14:29 — كاونتر وواجهة:
// بادئة IPC، تحديد خانة، أسهم قوائم مالية، تركيز أقسام،
// Enter كمية سلة، نقر مزدوج إزالة، سلة شراء أثناء الحفظ،
// بدء/خروج أثناء بيع، بحث عميل معلّق، إلغاء عميل لا يحوّل
// آجلًا لكاش، سباق كشف مورد، هوية مرتجع شراء، بيع سابق
// ينجو من قفل الخمول. سكربت الواجهة الحقيقي فوق DOM وهمي.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const REPO = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');

let checks = 0;
let failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}

// ---------- DOM وهمي بشجرة ومواضع ----------
let seq = 0;
class El {
  constructor(tag, id) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.id = id || '';
    this.children = [];
    this.parent = null;
    this.options = [];
    this._value = '';
    this._text = '';
    this.disabled = false;
    this.dataset = {};
    this.style = { setProperty() {}, removeProperty() {} };
    this._cls = new Set();
    this._listeners = {};
    this.title = '';
    this.checked = false;
    this.selectedIndex = -1;
    this.type = '';
    this.tabIndex = 0;
    this.selectionStart = null;
    this.selectionEnd = null;
    this._top = (seq++) * 40;
    this._scrolled = false;
    const self = this;
    this.classList = {
      add(...cs) { cs.forEach(c => self._cls.add(c)); },
      remove(...cs) { cs.forEach(c => self._cls.delete(c)); },
      contains(c) { return self._cls.has(c); },
      toggle(c, force) {
        const on = force === undefined ? !self._cls.has(c) : !!force;
        if (on) self._cls.add(c); else self._cls.delete(c);
        return on;
      }
    };
  }
  get value() { return this._value; }
  set value(v) {
    v = String(v === null || v === undefined ? '' : v);
    if (this.tagName === 'SELECT' && this.options.length &&
        !this.options.some(o => String(o.value) === v)) {
      this._value = '';
      this.selectedIndex = -1;
    } else {
      this._value = v;
      this.selectedIndex =
        this.options.findIndex(o => String(o.value) === v);
    }
  }
  get textContent() {
    return this._text + this.children
      .map(c => c.textContent || '').join('');
  }
  set textContent(v) {
    this._text = String(v === null || v === undefined ? '' : v);
    this.children = [];
  }
  get innerHTML() { return this._html || ''; }
  set innerHTML(v) { this._html = String(v); this.children = []; }
  appendChild(child) {
    child.parent = this;
    this.children.push(child);
    if (child.tagName === 'OPTION') this.options.push(child);
    return child;
  }
  insertBefore(child, ref) {
    child.parent = this;
    const i = this.children.indexOf(ref);
    if (i < 0) this.children.push(child);
    else this.children.splice(i, 0, child);
    return child;
  }
  replaceChildren(...cs) {
    this.children = [];
    this.options = [];
    if (this.tagName === 'SELECT') {
      this._value = '';
      this.selectedIndex = -1;
    }
    cs.forEach(c => this.appendChild(c));
  }
  remove() {
    if (this.parent) {
      this.parent.children =
        this.parent.children.filter(c => c !== this);
      this.parent = null;
    }
  }
  addEventListener(type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  }
  removeEventListener() {}
  dispatchEvent(event) {
    event.target = event.target || this;
    (this._listeners[event.type] || []).slice()
      .forEach(fn => fn.call(this, event));
    return true;
  }
  focus() {
    documentStub.activeElement = this;
    const event = makeEvent('focusin');
    event.target = this;
    (documentStub._listeners.focusin || []).slice()
      .forEach(fn => fn.call(documentStub, event));
  }
  select() { this._selected = true; }
  matches(sel) { return sel.split(',')
    .some(p => matchesSimple(this, p.trim())); }
  click() { dispatch(this, 'click'); }
  contains(el) {
    let node = el;
    while (node) {
      if (node === this) return true;
      node = node.parent;
    }
    return false;
  }
  closest(sel) {
    let node = this;
    while (node) {
      if (matchesSimple(node, sel)) return node;
      node = node.parent;
    }
    return null;
  }
  descendants(out) {
    out = out || [];
    for (const child of this.children) {
      out.push(child);
      child.descendants(out);
    }
    return out;
  }
  querySelectorAll(sel) {
    const all = this.descendants();
    if (sel === '.card button') {
      return all.filter(el => el.tagName === 'BUTTON' &&
        el.closest('.card') && this.contains(el.closest('.card')));
    }
    const parts = sel.split(',').map(p => p.trim());
    return all.filter(el => parts.some(p => matchesSimple(el, p)));
  }
  querySelector(sel) {
    if (sel === 'tbody') {
      let body = this.children.find(c => c.tagName === 'TBODY');
      if (!body) { body = new El('tbody'); this.appendChild(body); }
      return body;
    }
    const opt = /option\[value="([^"]+)"\]/.exec(sel);
    if (opt) {
      return this.options.find(o => o.value === opt[1]) || null;
    }
    return this.querySelectorAll(sel)[0] || null;
  }
  setAttribute(k, v) { this[k] = v; }
  getAttribute(k) { return this[k] === undefined ? null : this[k]; }
  removeAttribute(k) { delete this[k]; }
  setCustomValidity(msg) { this.validityMessage = msg; }
  reportValidity() { this._reportedValidity = this.validityMessage; }
  scrollIntoView() { this._scrolled = true; }
  getBoundingClientRect() {
    return { left: 0, top: this._top, width: 120, height: 30 };
  }
}
function matchesSimple(el, sel) {
  if (!el || !el.tagName) return false;
  if (sel === '[tabindex]') return el.tabIndex !== undefined &&
    el.getAttribute('tabindex') !== null;
  if (sel === 'a[href]') return el.tagName === 'A' && !!el.href;
  if (sel.startsWith('.')) return el._cls && el._cls.has(sel.slice(1));
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  if (sel === '[data-select-on-focus]')
    return !!(el.dataset && el.dataset.selectOnFocus);
  if (sel.startsWith('[')) return false;
  return el.tagName === sel.toUpperCase();
}

const byId = {};
const SELECT_IDS = new Set([
  'salesMedicine', 'salesUnit', 'saleCustomer', 'saleDiscountType',
  'purchaseMedicine', 'purchaseSupplier', 'salePaidDeferred',
  'customerPaymentMethod', 'supplierPaymentMethod',
  'treasuryDirection', 'expenseCategory', 'expensePaymentMethod',
  'editExpenseCategory', 'editExpensePaymentMethod', 'shiftUser'
]);
const NUMBER_IDS = new Set([
  'salesQty', 'saleDiscountValue', 'salePaidCash', 'salePaidCard',
  'salePaidWallet', 'salePaidInstapay', 'salePaidDeferred',
  'saleReceived', 'purchaseQuantity', 'purchasePrice',
  'purchaseSellingPrice', 'customerPaymentAmount',
  'supplierPaymentAmount', 'treasuryAmount', 'expenseAmount',
  'editExpenseAmount', 'shiftCountedAmount', 'labelCopies'
]);
const PASSWORD_IDS = new Set([
  'loginPassword', 'changePasswordCurrent', 'changePasswordNew',
  'changePasswordConfirm'
]);
function makeEl(id) {
  const tag = SELECT_IDS.has(id) ? 'select'
    : (NUMBER_IDS.has(id) || PASSWORD_IDS.has(id) ||
       /Search$/.test(id) || /search/i.test(id) ||
       /Notes$/.test(id) || /Username$/.test(id) ||
       id === 'batchNumber' || id === 'returnSaleId' ||
       id === 'purchaseExpiry' || id === 'expenseTitle' ||
       id === 'editExpenseTitle') ? 'input'
    : /Btn$/.test(id) ? 'button' : 'div';
  const el = new El(tag, id);
  if (/Overlay$|Modal$|Panel$/.test(id) &&
      id !== 'shiftPanel') el.classList.add('hidden');
  if (NUMBER_IDS.has(id)) el.type = 'number';
  else if (PASSWORD_IDS.has(id)) el.type = 'password';
  else if (id === 'purchaseExpiry') el.type = 'date';
  else if (tag === 'input') el.type = 'text';
  byId[id] = el;
  return el;
}
const documentStub = {
  activeElement: null,
  _listeners: {},
  getElementById(id) { return byId[id] || makeEl(id); },
  createElement(tag) { return new El(tag); },
  createDocumentFragment() { return new El('fragment'); },
  addEventListener(type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  },
  querySelectorAll() { return []; },
  querySelector() { return null; },
  body: new El('body'),
  documentElement: new El('html'),
  head: new El('head'),
  execCommand() { return false; },
  contains(el) { return !!el; }
};
const el = id => documentStub.getElementById(id);

function makeEvent(type, props) {
  return Object.assign({
    type,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this._stopped = true; }
  }, props || {});
}
function dispatch(target, type, props) {
  const event = makeEvent(type, props);
  event.target = target;
  (target._listeners[type] || []).slice()
    .forEach(fn => fn.call(target, event));
  if (!event._stopped) {
    (documentStub._listeners[type] || []).slice()
      .forEach(fn => fn.call(documentStub, event));
  }
  return event;
}
function dispatchDoc(type, props) {
  const event = makeEvent(type, props);
  event.target = documentStub.body;
  (documentStub._listeners[type] || []).slice()
    .forEach(fn => fn.call(documentStub, event));
  return event;
}
const key = (target, k, props) =>
  dispatch(target, 'keydown', Object.assign({ key: k }, props));

// ---------- شجرة الشاشات ذات الصلة ----------
function section(id, childIds) {
  const sec = el(id);
  sec.classList.add('hidden');
  childIds.forEach(cid => sec.appendChild(el(cid)));
  return sec;
}
function preset(id, values) {
  const select = el(id);
  values.forEach(v => {
    const option = new El('option');
    option.value = v;
    option.textContent = v;
    select.appendChild(option);
  });
  select.value = values[0];
}
section('home', ['homeShiftBtn']);
el('homeShiftBtn').tagName = 'BUTTON';
section('sales', ['salesSearch', 'salesMedicine', 'salesQty',
  'salesUnit', 'saleDiscountValue', 'saleDiscountType',
  'saleCustomerSearch', 'saleCustomer', 'salePaidCash',
  'salePaidCard', 'salePaidWallet', 'salePaidInstapay',
  'salePaidDeferred', 'saleReceived', 'completeSaleBtn']);
section('customers', ['customerPaymentAmount',
  'customerPaymentMethod', 'customerPaymentNotes',
  'recordPaymentBtn', 'customerPaymentMessage',
  'printCustomerPaymentBtn']);
section('suppliers', ['supplierPaymentAmount',
  'supplierPaymentMethod', 'supplierPaymentNotes',
  'recordSupplierPaymentBtn', 'supplierPaymentMessage',
  'supplierStatementName']);
section('treasury', ['treasuryDirection', 'treasuryAmount',
  'treasuryNotes', 'treasuryManualSummary', 'treasuryBalance',
  'treasuryAddBtn']);
section('purchases', ['purchaseSupplier', 'purchaseMedicineSearch',
  'purchaseMedicine', 'batchNumber', 'purchaseQuantity',
  'purchasePrice', 'purchaseSellingPrice', 'purchaseExpiry']);
section('returns', ['returnSaleId', 'returnSaleDetails',
  'returnMessage']);
section('expenses', ['expenseTitle', 'expenseAmount',
  'expenseCategory', 'expensePaymentMethod', 'expenseNotes',
  'editExpenseBtn']);
el('editExpenseBtn').tagName = 'BUTTON';
el('expenseNotes').tagName = 'TEXTAREA';
const reports = section('reports', ['reportPeriodSelect',
  'shiftPanel']);
el('reportPeriodSelect').tagName = 'SELECT';
['shiftUserRow', 'shiftUser', 'shiftFrom', 'shiftTo',
 'shiftSummaryRows', 'shiftCountedAmount', 'closeShiftBtn',
 'ownerSettlementBtn', 'shiftCloseResult',
 'shiftClosingsRegister', 'shiftClosingsRows',
 'shiftClosingsSummary', 'shiftStatusLine']
  .forEach(cid => el('shiftPanel').appendChild(el(cid)));
el('closeShiftBtn').tagName = 'BUTTON';
section('loginScreen', ['loginUsername', 'loginPassword',
  'loginBtn', 'loginMessage']);
el('loginBtn').tagName = 'BUTTON';
section('setupScreen', []);
section('activationScreen', []);
// لوحة كلمة المرور في الترويسة خارج الأقسام
const pwPanel = el('changePasswordPanel');
['changePasswordCurrent', 'changePasswordNew',
 'changePasswordConfirm', 'changePasswordSaveBtn',
 'changePasswordCancelBtn', 'changePasswordMessage']
  .forEach(cid => pwPanel.appendChild(el(cid)));
el('changePasswordSaveBtn').tagName = 'BUTTON';
el('changePasswordCancelBtn').tagName = 'BUTTON';
el('changePasswordBtn').tagName = 'BUTTON';
// نافذة تعديل المصروف
const expModal = el('editExpenseModal');
['editExpenseId', 'editExpenseTitle', 'editExpenseAmount',
 'editExpenseCategory', 'editExpensePaymentMethod',
 'editExpenseNotes', 'editExpenseSaveBtn',
 'editExpenseCancelBtn']
  .forEach(cid => expModal.appendChild(el(cid)));
el('editExpenseNotes').tagName = 'TEXTAREA';
el('editExpenseSaveBtn').tagName = 'BUTTON';
el('editExpenseCancelBtn').tagName = 'BUTTON';
// معاينات الطباعة الثماني
const PRINT_IDS = ['invoicePrint', 'purchasePrint', 'returnPrint',
  'shiftPrint', 'labelsPrint', 'reportPrint',
  'customerStatementPrint', 'customerPaymentPrint'];
PRINT_IDS.forEach(id => {
  const sec = el(id);
  sec.style.display = 'none';
  const btn = new El('button');
  sec.appendChild(btn);
});
el('shortcutsOverlay').classList.add('hidden');
el('exitConfirmOverlay').classList.add('hidden');

preset('salesUnit', ['box', 'strip', 'tablet']);
preset('saleDiscountType', ['amount', 'percent']);
preset('customerPaymentMethod',
  ['cash', 'card', 'wallet', 'instapay']);
preset('supplierPaymentMethod',
  ['cash', 'card', 'wallet', 'instapay']);
preset('treasuryDirection', ['in', 'out']);
preset('expenseCategory', ['إيجار', 'أخرى']);
preset('expensePaymentMethod', ['cash', 'instapay']);
preset('editExpenseCategory', ['إيجار', 'أخرى']);
preset('editExpensePaymentMethod', ['cash', 'instapay']);
preset('purchaseMedicine', ['7']);
preset('purchaseSupplier', ['3']);
el('salesQty').value = '1';
el('saleDiscountValue').value = '0';
el('treasuryBalance').textContent = '1000.00';

// ---------- API وهمي مسجل ----------
let alerts = [];
let confirms = [];
let calls = [];
let loginGate = null;
let statementResolvers = {};
let purchaseReturnResolvers = {};
let loginFails = false;
const apiStub = new Proxy({}, {
  get(target, prop) {
    if (prop === 'getLicenseStatus') {
      return async () => ({ licensed: true, machineCode: 'X' });
    }
    if (prop === 'getAuthStatus') {
      return async () => ({ hasUsers: true, currentUser: null });
    }
    if (prop === 'getMode') return async () => ({ training: false });
    if (prop === 'login') {
      return async payload => {
        calls.push(['login', payload.username]);
        if (loginGate) await loginGate;
        if (loginFails) throw new Error('بيانات الدخول غير صحيحة');
        return { id: 1, username: payload.username,
                 display_name: 'المالك', role: 'owner' };
      };
    }
    if (prop === 'recordCustomerPayment') {
      return async payload => {
        calls.push(['customerPayment', payload]);
        return { id: 55, customerId: payload.customerId,
                 customerName: 'عميل الآجل', amount: payload.amount,
                 paymentMethod: payload.paymentMethod,
                 notes: payload.notes, balanceAfter: 0,
                 createdAt: '2026-12-24 01:00:00' };
      };
    }
    if (prop === 'paySupplier') {
      return async payload => {
        calls.push(['supplierPayment', payload]);
        return { balance_due: 200 };
      };
    }
    if (prop === 'addManualTreasury') {
      return async payload => {
        calls.push(['treasury', payload]);
        return { id: 9 };
      };
    }
    if (prop === 'getSupplierStatement') {
      return id => new Promise(resolve => {
        calls.push(['supplierStatement', id]);
        statementResolvers[id] = () => resolve({
          supplier: { id, name: 'مورد ' + id },
          totals: { total_opening: 0, total_purchases: 0,
            total_paid_now: 0, total_payments: 0,
            total_due_offset: 0 },
          balance_due: id * 100, entries: [],
          open_invoices: []
        });
      });
    }
    if (prop === 'getPurchaseReturnDetails') {
      return id => {
        calls.push(['purchaseReturnDetails', id]);
        if (purchaseReturnResolvers[id]) {
          return purchaseReturnResolvers[id].promise;
        }
        return Promise.resolve({
          purchase: { id, supplier_name: 'مورد المرتجع',
            total: 1000, paid_total: 1000, due_amount: 0,
            supplier_due_amount: 0,
            default_refund_method: 'cash',
            payment_method: 'cash' },
          items: [{ id: 71, returnable_quantity: 5,
            bonus_quantity: 0, expiry_state: 'valid',
            recalled: 0, zero_cost_quantity: 0 }]
        });
      };
    }
    if (prop === 'previewPurchaseReturn') {
      return async payload => {
        calls.push(['previewPurchaseReturn', payload]);
        return { inventoryValue: 100, supplierDeduction: 100,
          settlementDifference: 0, settlementPnl: 0,
          dueOffset: 0, refundAmount: 100, dueBefore: 0 };
      };
    }
    if (prop === 'returnPurchase') {
      return async payload => {
        calls.push(['returnPurchase', payload]);
        return { inventoryValue: 100, supplierDeduction: 100,
          settlementDifference: 0, settlementPnl: 0,
          dueOffset: 0, refundAmount: 100, dueAfter: 0,
          refund_method: 'cash' };
      };
    }
    if (prop === 'completeSale') {
      return async payload => {
        calls.push(['sale', payload]);
        return { saleId: 501, total: 65 };
      };
    }
    if (prop === 'getExpenses') {
      return async () => [{
        id: 4, title: 'كهرباء', amount: 850, category: 'أخرى',
        payment_method: 'instapay', notes: 'شهر 12'
      }];
    }
    if (prop === 'getShiftSummary') return async () => ({});
    if (prop === 'getShiftClosings') return async () => [];
    if (prop === 'getCustomerRequestCounts') {
      return async () => ({ full: 0, partial: 0 });
    }
    if (prop === 'listUsers') return async () => [];
    if (prop === 'getSettings') return async () => ({});
    if (prop === 'reportCartState') return () => {};
    return async () => [];
  }
});

const start = HTML.indexOf('<script>\nconst api');
const end = HTML.indexOf('</script>', start);
let src = HTML.slice(start + '<script>'.length, end);
// السكربت الثاني آخر الصفحة يربط Enter لنماذج تقع
// عناصرها بعد الرئيسي (تحصيل/مصروف/خزينة)؛ تشغيل
// الرئيسي وحده كان يخفي ربطًا ميتًا في التحليل الحقيقي.
const secondStart = HTML.lastIndexOf('<script>');
const secondEnd = HTML.indexOf('</script>', secondStart);
src += '\n' + HTML.slice(
  secondStart + '<script>'.length, secondEnd);
src += '\n;globalThis.__x = {' +
  'showSection, kbScope, kbDialogOpen, kbShortcutsFor, doLogin,' +
  'doChangePassword, closeChangePasswordPanel, editExpense,' +
  'closeExpenseEdit, openShiftClosing, completeSale,' +
  'recordCustomerPaymentFromForm, addManualTreasuryTransaction,' +
  'recordSupplierPaymentFromForm, PRINT_SECTION_IDS,' +
  'visiblePrintSectionId,' +
  'getPurchaseCart: () => purchaseCart,' +
  'setSubmitting: v => { submitting = v; },' +
  'getSubmitting: () => submitting,' +
  'setCurrentUser: v => { currentUserInfo = v; },' +
  'setStatement: id => { selectedCustomerId = id;' +
  ' displayedStatementCustomerId = id; statementLoading = false; },' +
  'setSupplier: (id, name) => { selectedSupplierId = id;' +
  ' selectedSupplierName = name; },' +
  'setSaleItems: v => { saleItems = v; },' +
  'getSaleItems: () => saleItems,' +
  'friendlyErrorMessage, addPurchaseItem, removePurchaseItem,' +
  'renderSaleItems, renderPurchaseCart, startNewSale,' +
  'doLogoutWithCartGuard, doLockWithCartGuard,' +
  'showSupplierStatement, searchPurchaseReturn,' +
  'completePurchaseReturnInner, captureIdleCarts,' +
  'restoreIdleCarts, updateSaleCustomerState,' +
  'openPurchases, kbFocusSectionStart,' +
  'setPurchaseCart: v => { purchaseCart = v; },' +
  'getDisplayedSupplier: () => displayedStatementSupplierId,' +
  'getSelectedSupplier: () => selectedSupplierId,' +
  'setCustomersCache: v => { saleCustomersCache = v; },' +
  'renderSaleCustomerOptions,' +
  'getSplitState: () => ({ explicitSplitFields:' +
  ' Array.from(explicitSplitFields), splitRemainderField,' +
  ' paymentMethodIntentField })' +
  '};';
const sandbox = {
  console, setTimeout, clearTimeout, setInterval, clearInterval,
  document: documentStub,
  navigator: { clipboard: { writeText: async () => {} } },
  localStorage: {
    _d: {},
    getItem(k) { return this._d[k] || null; },
    setItem(k, v) { this._d[k] = String(v); },
    removeItem(k) { delete this._d[k]; }
  },
  alert: m => alerts.push(String(m)),
  confirm: m => { confirms.push(String(m)); return true; },
  Event: class { constructor(type, opts) {
    this.type = type; Object.assign(this, opts || {});
  } },
  getComputedStyle: () => ({ direction: 'rtl', display: 'block',
                             visibility: 'visible' }),
  requestAnimationFrame: fn => fn(),
  crypto: require('crypto').webcrypto,
  URL,
  Blob: class {},
  FileReader: class {}
};
sandbox.window = {
  pharmacyAPI: apiStub,
  localStorage: sandbox.localStorage,
  addEventListener() {},
  location: { href: 'file:///' },
  navigator: sandbox.navigator,
  document: documentStub,
  crypto: sandbox.crypto
};
sandbox.globalThis = sandbox;
sandbox.self = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: 'index-inline.js' });
const X = sandbox.__x;
const tick = () => new Promise(r => setTimeout(r, 30));
const callsOf = name => calls.filter(c => c[0] === name);

(async () => {
  await tick();
  X.setCurrentUser({ id: 1, username: 'owner',
    display_name: 'المالك', role: 'owner',
    started_at: '2026-12-25T00:00:00' });

  // 21) بادئة IPC الإنجليزية لا تصل المستخدم
  check('21 IPC prefix stripped from Arabic error',
    X.friendlyErrorMessage(new Error(
      "Error invoking remote method 'sales:create': " +
      'Error: تعذر إتمام البيع')) === 'تعذر إتمام البيع');
  check('21 SQLITE with IPC prefix still translated',
    X.friendlyErrorMessage(new Error(
      "Error invoking remote method 'x:y': Error: " +
      'SQLITE_FULL: database or disk is full'))
      .includes('القرص ممتلئ'));

  // سمات HTML الثابتة موجودة فعلًا في الصفحة
  ['salesQty', 'medMinStock', 'labelCopies', 'requestQuantity',
   'purchaseReturnPurchaseId', 'returnSaleId'].forEach(id => {
    check('16 attr select-on-focus ' + id,
      new RegExp('id="' + id + '" data-select-on-focus')
        .test(HTML));
  });
  ['saleDiscountType', 'supplierPaymentMethod',
   'purchasePaymentMethod', 'purchaseReturnRefundMethod',
   'treasuryDirection', 'expensePaymentMethod',
   'customerPaymentMethod'].forEach(id => {
    check('6 attr kb-arrows ' + id,
      new RegExp('id="' + id + '" data-kb-arrows="move"')
        .test(HTML));
  });

  // 16) تركيز خانة معبأة يحدد نصها
  el('salesQty').dataset.selectOnFocus = '1';
  el('salesQty')._selected = false;
  el('salesQty').focus();
  check('16 focus selects qty text', el('salesQty')._selected);

  // 6) سهم تحت على نوع الخصم ينقّل ولا يقلب 10 جنيه لنسبة
  X.showSection('sales');
  el('saleDiscountType').dataset.kbArrows = 'move';
  el('saleDiscountType').value = 'amount';
  el('saleDiscountType').focus();
  key(el('saleDiscountType'), 'ArrowDown');
  check('6 discount type arrow moves, value kept',
    el('saleDiscountType').value === 'amount' &&
    documentStub.activeElement !== el('saleDiscountType'),
    'focus=' + (documentStub.activeElement || {}).id);

  // 1319-7) تركيز بداية قسم يتخطى مربع الاختيار
  const purch = el('purchases');
  const openingBox = el('purchaseOpeningStock');
  openingBox.tagName = 'INPUT'; openingBox.type = 'checkbox';
  purch.children.unshift(openingBox);
  openingBox.parent = purch;
  X.kbFocusSectionStart(purch);
  check('7 section start skips checkbox',
    documentStub.activeElement !== openingBox,
    'focus=' + (documentStub.activeElement || {}).id);

  // 17+1319-5) سلة بيع: Enter كمية، نقر مزدوج إزالة
  X.showSection('sales');
  el('salesRows').tagName = 'TBODY';
  X.setSaleItems([
    { id: 1, name: 'أ', price: 10, quantity: 1, unit: 'box' },
    { id: 2, name: 'ب', price: 20, quantity: 1, unit: 'box' },
    { id: 3, name: 'ج', price: 30, quantity: 1, unit: 'box' }
  ]);
  X.renderSaleItems();
  let qtyInputs = el('salesRows').descendants()
    .filter(e => e.className === 'cart-qty-input');
  check('cart qty inputs rendered', qtyInputs.length === 3,
    String(qtyInputs.length));
  qtyInputs.forEach(q => q.classList.add('cart-qty-input'));
  qtyInputs[0].value = '3';
  qtyInputs[0].focus();
  key(qtyInputs[0], 'Enter');
  check('5 Enter qty commits 3 and focuses search',
    X.getSaleItems()[0].quantity === 3 &&
    documentStub.activeElement === el('salesSearch'),
    'qty=' + X.getSaleItems()[0].quantity + ' focus=' +
      (documentStub.activeElement || {}).id);
  let removeBtns = el('salesRows').descendants()
    .filter(e => e.tagName === 'BUTTON' &&
      e.textContent === 'إزالة');
  removeBtns[0].click();
  removeBtns = el('salesRows').descendants()
    .filter(e => e.tagName === 'BUTTON' &&
      e.textContent === 'إزالة');
  removeBtns[0].click(); // نقرة ثانية فورية = نقر مزدوج
  check('17 double-click remove deletes one line only',
    X.getSaleItems().length === 2 &&
    X.getSaleItems()[0].name === 'ب',
    JSON.stringify(X.getSaleItems().map(i => i.name)));
  check('17 focus after remove is search',
    documentStub.activeElement === el('salesSearch'));

  // 13) سلة شراء أثناء الحفظ
  X.setPurchaseCart([{ medicineId: 7, medicineName: 'دواء',
    quantity: 1, bonusQuantity: 0, purchasePrice: 10,
    sellingPrice: 20, expiryDate: '2027-01-01',
    batchNumber: 'B1' }]);
  X.setSubmitting(true);
  alerts = [];
  X.addPurchaseItem();
  check('13 add purchase item during save refused loudly',
    X.getPurchaseCart().length === 1 && alerts.length === 1);
  X.removePurchaseItem(0);
  check('13 remove purchase item during save refused',
    X.getPurchaseCart().length === 1);
  X.setSubmitting(false);
  X.removePurchaseItem(0);
  check('13 remove after save works',
    X.getPurchaseCart().length === 0);

  // 15) بدء جديد/خروج/قفل أثناء إتمام بيع
  X.setSaleItems([{ id: 1, name: 'أ', price: 10, quantity: 1,
    unit: 'box' }]);
  X.setSubmitting(true);
  alerts = [];
  X.startNewSale();
  check('15 start new sale during save refused, cart kept',
    X.getSaleItems().length === 1 && alerts.length === 1);
  alerts = [];
  await X.doLogoutWithCartGuard();
  check('15 logout during save refused',
    alerts.length === 1 &&
    el('exitConfirmOverlay').classList.contains('hidden'));
  alerts = [];
  await X.doLockWithCartGuard();
  check('15 lock during save refused', alerts.length === 1);
  X.setSubmitting(false);

  // 4) بحث عميل معلّق يوقف F9/الإتمام
  X.setCustomersCache([
    { id: 5, name: 'عميل أول', balance: 0 },
    { id: 6, name: 'عميل تاني', balance: 0 }
  ]);
  el('saleCustomerSearch').value = '';
  X.renderSaleCustomerOptions();
  el('saleCustomer').value = '5';
  el('saleCustomerSearch').value = 'عميل تاني';
  calls = []; alerts = [];
  await X.completeSale();
  check('4 pending customer search stops sale, no API call',
    callsOf('sale').length === 0 &&
    alerts.some(a => a.includes('بحث عميل')),
    alerts.join(' | '));
  // اختيار العميل فعلًا يمسح البحث
  el('saleCustomer').value = '6';
  dispatch(el('saleCustomer'), 'change');
  check('4 choosing customer clears search text',
    el('saleCustomerSearch').value === '' &&
    el('saleCustomer').value === '6');

  // 9a) إلغاء العميل: آجل 60 + كاش 40 لا يصير كاش 100
  el('salePaidCash').value = '40';
  el('salePaidDeferred').value = '60';
  el('saleCustomer').value = '';
  X.updateSaleCustomerState();
  check('9a cancel customer keeps cash 40, deferred cleared',
    el('salePaidCash').value === '40' &&
    el('salePaidDeferred').value === '',
    'cash=' + el('salePaidCash').value);
  check('9a cash frozen explicit, no auto remainder',
    X.getSplitState().explicitSplitFields
      .includes('salePaidCash') &&
    X.getSplitState().splitRemainderField === null);

  // 3) سباق كشف مورد: رد أ المتأخر لا يدوس ب
  const pA = X.showSupplierStatement(11);
  const pB = X.showSupplierStatement(22);
  check('3 payment form disabled while statement loads',
    el('supplierPaymentAmount').disabled === true &&
    el('recordSupplierPaymentBtn').disabled === true);
  statementResolvers[22]();
  await pB;
  statementResolvers[11]();
  await pA;
  check('3 late statement A does not overwrite B',
    X.getDisplayedSupplier() === 22 &&
    X.getSelectedSupplier() === 22 &&
    el('supplierStatementName').textContent === 'مورد 22',
    el('supplierStatementName').textContent);
  check('3 payment form re-enabled after settle',
    el('supplierPaymentAmount').disabled === false);
  // دفعة على المعروض ب بمبلغه هو
  el('supplierPaymentAmount').value = '500';
  el('supplierPaymentMethod').value = 'cash';
  calls = []; confirms = [];
  const payP = X.recordSupplierPaymentFromForm();
  await tick();
  if (statementResolvers[22]) statementResolvers[22]();
  await payP;
  const sp = callsOf('supplierPayment');
  check('3 payment payload supplier is displayed B',
    sp.length === 1 && sp[0][1].supplierId === 22 &&
    sp[0][1].amount === 500, JSON.stringify(sp));
  check('3 confirm names B',
    confirms.some(c => c.includes('مورد 22')),
    confirms.join(' | '));

  // 14) مرتجع شراء: تغيير الرقم يبطل، والتأكيد يسمّي
  el('purchaseReturnPurchaseId').tagName = 'INPUT';
  el('purchaseReturnPurchaseId').value = '10';
  el('purchaseReturnDetails').replaceChildren();
  await X.searchPurchaseReturn();
  check('14 search loads invoice 10 details',
    sandbox.window.currentPurchaseReturnData &&
    sandbox.window.currentPurchaseReturnData.purchase.id === 10,
    el('purchaseReturnMessage').textContent);
  el('purchaseReturnPurchaseId').value = '11';
  dispatch(el('purchaseReturnPurchaseId'), 'input');
  check('14 changing number invalidates details',
    !sandbox.window.currentPurchaseReturnData);
  calls = [];
  await X.completePurchaseReturnInner();
  check('14 execute after change calls nothing',
    callsOf('returnPurchase').length === 0);
  // بحث سليم + تنفيذ: التأكيد يسمّي الرقم والمورد
  el('purchaseReturnPurchaseId').value = '10';
  await X.searchPurchaseReturn();
  const qty = new El('input');
  qty.dataset.purchaseItemId = '71';
  qty.value = '2'; qty.max = '5';
  el('purchaseReturnDetails').appendChild(qty);
  documentStub.querySelectorAll = sel =>
    sel.includes('purchaseReturnDetails')
      ? el('purchaseReturnDetails').descendants()
          .filter(e => e.dataset.purchaseItemId)
      : [];
  el('purchaseReturnReason').value = 'تالف';
  el('purchaseReturnSupplierDeduction').value = '';
  confirms = []; calls = [];
  await X.completePurchaseReturnInner();
  check('14 confirm names invoice and supplier',
    confirms.some(c => c.includes('فاتورة شراء رقم 10') &&
      c.includes('مورد المرتجع')), confirms.join(' | '));
  check('14 return executed on invoice 10',
    callsOf('returnPurchase').length === 1 &&
    callsOf('returnPurchase')[0][1].purchaseId === 10);

  // 9c) بيع سابق ينجو من حفظ/استعادة الخمول
  el('backdatedSaleToggle').tagName = 'INPUT';
  el('backdatedSaleToggle').type = 'checkbox';
  el('backdatedSaleToggle').checked = true;
  el('backdatedSaleDate').value = '2026-12-24';
  el('backdatedReason').value = 'اتنسيت في الدرج';
  el('backdatedMoneyLocation').tagName = 'SELECT';
  const locOpt = new El('option');
  locOpt.value = 'previous_closing';
  el('backdatedMoneyLocation').appendChild(locOpt);
  el('backdatedMoneyLocation').value = 'previous_closing';
  const stash = X.captureIdleCarts();
  check('9c stash carries backdated fields',
    stash.backdated.on === true &&
    stash.backdated.date === '2026-12-24' &&
    stash.backdated.moneyLocation === 'previous_closing');
  el('backdatedSaleToggle').checked = false;
  el('backdatedSaleDate').value = '';
  el('backdatedReason').value = '';
  el('backdatedMoneyLocation').value = '';
  X.restoreIdleCarts(stash);
  check('9c restore brings backdated toggle/date/place',
    el('backdatedSaleToggle').checked === true &&
    el('backdatedSaleDate').value === '2026-12-24' &&
    el('backdatedReason').value === 'اتنسيت في الدرج' &&
    el('backdatedMoneyLocation').value === 'previous_closing',
    'toggle=' + el('backdatedSaleToggle').checked +
    ' date=' + el('backdatedSaleDate').value);

  // بوابة: فشل بحث قديم متأخر لا يمسح بحثًا أحدث سليمًا
  let rejectOld;
  purchaseReturnResolvers[30] = {
    promise: new Promise((_, reject) => { rejectOld = reject; })
  };
  el('purchaseReturnPurchaseId').value = '30';
  const oldSearch = X.searchPurchaseReturn();
  el('purchaseReturnPurchaseId').value = '10';
  await X.searchPurchaseReturn();
  check('gate newer search loaded before old fails',
    sandbox.window.currentPurchaseReturnData &&
    sandbox.window.currentPurchaseReturnData.purchase.id === 10);
  rejectOld(new Error('فاتورة غير موجودة'));
  await oldSearch;
  check('gate late old failure keeps newer data',
    sandbox.window.currentPurchaseReturnData &&
    sandbox.window.currentPurchaseReturnData.purchase.id === 10 &&
    !el('purchaseReturnMessage').textContent
      .includes('تعذر البحث'));
  delete purchaseReturnResolvers[30];
  // بوابة: تغيير الرقم أثناء البحث يُبطل الرد الجاري
  let resolvePending;
  purchaseReturnResolvers[40] = {
    promise: new Promise(resolve => { resolvePending = resolve; })
  };
  el('purchaseReturnPurchaseId').value = '40';
  const pendingSearch = X.searchPurchaseReturn();
  el('purchaseReturnPurchaseId').value = '41';
  dispatch(el('purchaseReturnPurchaseId'), 'input');
  resolvePending({
    purchase: { id: 40, supplier_name: 'مورد قديم', total: 1,
      paid_total: 1, due_amount: 0, supplier_due_amount: 0,
      default_refund_method: 'cash', payment_method: 'cash' },
    items: []
  });
  await pendingSearch;
  check('gate changing number mid-search invalidates reply',
    !sandbox.window.currentPurchaseReturnData &&
    el('purchaseReturnMessage').textContent
      .includes('رقم الفاتورة اتغير'));
  delete purchaseReturnResolvers[40];

  // بوابة: يمين/شمال على قائمة مالية ممنوعان دائمًا
  X.showSection('sales');
  el('saleDiscountType').value = 'amount';
  el('saleDiscountType').focus();
  const leftEv = key(el('saleDiscountType'), 'ArrowLeft');
  const rightEv = key(el('saleDiscountType'), 'ArrowRight');
  check('gate left/right on money select always prevented',
    leftEv.defaultPrevented && rightEv.defaultPrevented &&
    el('saleDiscountType').value === 'amount');

  console.log(checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
