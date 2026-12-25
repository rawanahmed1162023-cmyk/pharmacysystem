'use strict';
// المرحلة 105: دفعات أول يوم + الطباعة — سلوك واجهة
// حقيقي فوق DOM وهمي: تأكيدات الإعداد والكاشير، Enter
// ينقّل لا ينشئ، تحذير تأجيل سؤال الأمان، عناوين
// «ابدأ هنا» الصادقة وخطوة الأصناف للمشتريات، تدقيق
// إعادة الطباعة قبل الورقة وسطر «إعادة طباعة»، وسقوط
// دواء محذوف من اختيار الملصقات برسالة.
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
    this.className = ''; this.value = ''; this.listeners = {};
    this.style = {}; this.dataset = {}; this.focused = false;
    this.classList = {
      add: () => {}, remove: () => {}, toggle: () => {},
      contains: () => false
    };
  }
  appendChild(child) { this.children.push(child); return child; }
  insertBefore(child, ref) {
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(child);
    else this.children.splice(i, 0, child);
    return child;
  }
  replaceChildren() { this.children = []; }
  querySelector(sel) {
    const cls = sel.replace('.', '');
    return this.children.find(
      c => String(c.className).includes(cls)) || null;
  }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  focus() { this.focused = true; }
  scrollIntoView() {}
}
const elements = {};
function el(id) {
  if (!elements[id]) elements[id] = new El('div');
  return elements[id];
}
[
  'setupUsername', 'setupDisplayName', 'setupPassword',
  'setupPasswordConfirm', 'setupSecurityQuestion',
  'setupSecurityAnswer', 'setupSecurityAnswerConfirm',
  'setupMessage', 'setupScreen', 'loginScreen', 'loginUsername',
  'newUsername', 'newUserDisplayName', 'newUserPassword',
  'newUserPasswordConfirm', 'newUserRole', 'usersMessage',
  'invoicePrint', 'purchasePrint', 'labelsMessage',
  'drugDirectoryFold', 'settingSecurityQuestion',
  'settingPharmacyName'
].forEach(id => el(id));
el('invoicePrint').children.push(new El('h2'));
el('purchasePrint').children.push(new El('h2'));
const document = {
  getElementById: (id) => el(id),
  createElement: (tag) => new El(tag)
};
const window = {};
let confirmAnswer = true;
let confirmText = '';
function confirm(text) { confirmText = text; return confirmAnswer; }
let alertText = '';
function alert(text) { alertText = text; }
function friendlyErrorMessage(e) { return e.message; }
function formatLocalDateTime() { return '2026-12-24 01:00'; }
function focusLoginUsername() {}
async function loadUsers() {}
const opened = [];
function openInventory() { opened.push('inventory'); }
function openPurchases() { opened.push('purchases'); }
function enterTrainingMode() { opened.push('training'); }
function openUsers() { opened.push('users'); }
function openBackup() { opened.push('backup'); }
function openSettings() { opened.push('settings'); }
let setupCalls = [];
let createUserCalls = [];
let auditCalls = [];
let auditFails = false;
const api = {
  setupOwner: async (data) => { setupCalls.push(data); },
  createUser: async (data) => { createUserCalls.push(data); },
  logPrintReprint: async (kind, id) => {
    auditCalls.push([kind, id]);
    if (auditFails) throw new Error('تدقيق مرفوض');
    return { success: true };
  },
  getMedicines: async () => [{ id: 1, name: 'باقي' }]
};
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing start ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing end ' + b);
  return src.slice(start, end);
}
const combined =
  sliceBetween(HTML, 'function firstRunStepStates',
    'async function refreshFirstRunGuide') +
  sliceBetween(HTML, 'async function doSetupOwner',
    'async function doLogout') +
  sliceBetween(HTML, "// Enter في إعداد المالك",
    "document.getElementById('activateLicenseBtn')") +
  sliceBetween(HTML, 'async function doCreateUser',
    '// أسماء العمليات بالعربي') +
  sliceBetween(HTML, 'let printContext = null;',
    '// إعادة جلب/بناء المعاينة') +
  'let createUserInFlight = false;\n' +
  'let labelsMedicines = [];\n' +
  'const selectedLabelMedicineIds = new Set();\n' +
  'function renderLabelsMedicineList() {}\n' +
  sliceBetween(HTML, 'let labelsDroppedNotice',
    'function filteredLabelsMedicines');
const __exports = {};
eval(combined +
  '\n;__exports.steps = firstRunStepStates;' +
  '\n;__exports.openStep = openFirstRunStep;' +
  '\n;__exports.setup = doSetupOwner;' +
  '\n;__exports.createUser = doCreateUser;' +
  '\n;__exports.setCtx = setPrintContext;' +
  '\n;__exports.logPrint = logActualPrint;' +
  '\n;__exports.getCtx = () => printContext;' +
  '\n;__exports.loadLabels = loadLabelsPanel;' +
  '\n;__exports.selectedLabels = selectedLabelMedicineIds;' +
  '\n;__exports.droppedNotice = () => labelsDroppedNotice;');

(async () => {
  // عناوين صادقة على قد القياس
  const titles = __exports.steps({}).map(s => s.title);
  check('honest training title',
    titles.includes('طابعة الإيصالات أو وضع التدريب'),
    titles.join('|'));
  check('honest backup title',
    titles.includes('نسخة يدوية خارجية موثقة على فلاشة بره الجهاز'));
  check('no inflated titles',
    !titles.some(t => t.includes('الباركود') ||
      t.includes('الباركود') && t.includes('فلاشة')));
  __exports.openStep('stock');
  check('stock step goes to purchases',
    opened[opened.length - 1] === 'purchases', opened.join(','));
  __exports.openStep('directory');
  check('directory step goes to inventory',
    opened[opened.length - 1] === 'inventory');

  // Enter ينقّل ولا ينشئ
  const enter = (id) => elements[id].listeners.keydown({
    key: 'Enter', preventDefault: () => {}
  });
  enter('setupPassword');
  check('Enter password -> confirm',
    elements.setupPasswordConfirm.focused);
  enter('setupPasswordConfirm');
  check('Enter confirm -> security question',
    elements.setupSecurityQuestion.focused);
  check('Enter created nothing', setupCalls.length === 0);

  // تأكيد كلمة مالك غلط يوقف
  elements.setupUsername.value = 'owner';
  elements.setupDisplayName.value = 'المالك';
  elements.setupPassword.value = 'owner-pass-1';
  elements.setupPasswordConfirm.value = 'owner-pass-2';
  elements.setupSecurityQuestion.value = 'سؤال؟';
  elements.setupSecurityAnswer.value = 'إجابة سرية طويلة';
  elements.setupSecurityAnswerConfirm.value = 'إجابة سرية طويلة';
  await __exports.setup();
  check('owner password mismatch blocks',
    setupCalls.length === 0 &&
    elements.setupMessage.textContent.includes('مش زي بعض'));
  // تأكيد إجابة أمان غلط يوقف
  elements.setupPasswordConfirm.value = 'owner-pass-1';
  elements.setupSecurityAnswerConfirm.value = 'إجابة تانية خالص';
  await __exports.setup();
  check('security answer mismatch blocks',
    setupCalls.length === 0 &&
    elements.setupMessage.textContent.includes('إجابة سؤال الأمان'));
  // تأجيل سؤال الأمان: تحذير صريح ورفضه يوقف
  elements.setupSecurityQuestion.value = '';
  elements.setupSecurityAnswer.value = '';
  elements.setupSecurityAnswerConfirm.value = '';
  confirmAnswer = false;
  await __exports.setup();
  check('postpone warning explicit and refusal blocks',
    setupCalls.length === 0 &&
    confirmText.includes('كود استعادة من البائع'));
  confirmAnswer = true;
  await __exports.setup();
  check('postpone allowed after warning (no mandate)',
    setupCalls.length === 1);
  // سليم بسؤال أمان: بلا تحذير
  setupCalls = [];
  confirmText = '';
  elements.setupSecurityQuestion.value = 'سؤال؟';
  elements.setupSecurityAnswer.value = 'إجابة سرية طويلة';
  elements.setupSecurityAnswerConfirm.value = 'إجابة سرية طويلة';
  await __exports.setup();
  check('setup with security question, no warning',
    setupCalls.length === 1 && confirmText === '');

  // تأكيد كاشير
  elements.newUsername.value = 'morning1';
  elements.newUserDisplayName.value = 'صباحي';
  elements.newUserPassword.value = 'cashier-pass-1';
  elements.newUserPasswordConfirm.value = 'cashier-pass-2';
  elements.newUserRole.value = 'morning';
  await __exports.createUser();
  check('cashier password mismatch blocks',
    createUserCalls.length === 0);
  elements.newUserPasswordConfirm.value = 'cashier-pass-1';
  await __exports.createUser();
  check('cashier created when confirm matches',
    createUserCalls.length === 1 &&
    elements.newUserPasswordConfirm.value === '');

  // إعادة طباعة: سطر بتاريخ + تدقيق قبل الورقة
  __exports.setCtx({
    sectionId: 'invoicePrint', kind: 'sale', id: 7,
    firstPrintPending: false
  });
  let tag = elements.invoicePrint.querySelector('.print-reprint-tag');
  check('reprint banner with date on reprint',
    tag && tag.style.display === 'block' &&
    tag.textContent.startsWith('إعادة طباعة — '),
    tag && tag.textContent);
  auditCalls = [];
  await __exports.logPrint();
  check('reprint audited', auditCalls.length === 1 &&
    auditCalls[0][0] === 'sale' && auditCalls[0][1] === 7);
  // فشل تدقيق يرمي فيمنع الورقة
  auditFails = true;
  let threw = false;
  try { await __exports.logPrint(); } catch (e) {
    threw = e.message.includes('فلم تُطبع ورقة');
  }
  check('audit failure throws (no paper)', threw);
  auditFails = false;
  // طبعة أولى: بلا سطر إعادة، والتدقيق يمر بالخادم
  // ليقرر أول طبعة أم إعادة (دفعة الطباعة).
  __exports.setCtx({
    sectionId: 'invoicePrint', kind: 'sale', id: 8,
    firstPrintPending: true, forceFirstPrint: true
  });
  tag = elements.invoicePrint.querySelector('.print-reprint-tag');
  check('first print has no reprint banner',
    tag.style.display === 'none');
  auditCalls = [];
  await __exports.logPrint();
  check('first sale print audited via server decision',
    auditCalls.length === 1 && auditCalls[0][0] === 'sale' &&
    auditCalls[0][1] === 8, JSON.stringify(auditCalls));
  // أول طبعة شراء تمر بالخادم ليُسجلها «طباعة» لا «إعادة»
  __exports.setCtx({
    sectionId: 'purchasePrint', kind: 'purchase', id: 3,
    firstPrintPending: true
  });
  tag = elements.purchasePrint.querySelector('.print-reprint-tag');
  check('first purchase print no banner',
    tag.style.display === 'none');
  auditCalls = [];
  await __exports.logPrint();
  check('first purchase print audited server-side once',
    auditCalls.length === 1 && auditCalls[0][0] === 'purchase');

  // سقوط دواء محذوف من اختيار الملصقات برسالة
  __exports.selectedLabels.add(1);
  __exports.selectedLabels.add(99);
  await __exports.loadLabels();
  check('deleted medicine drop announced',
    !__exports.selectedLabels.has(99) &&
    __exports.selectedLabels.has(1) &&
    __exports.droppedNotice().includes('سقط من الاختيار'),
    __exports.droppedNotice());
  check('drop notice in panel message',
    elements.labelsMessage.textContent.includes('سقط'));

  console.log(`phase105-ui: ${checks - failures}/${checks}`);
  process.exit(failures ? 1 : 0);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
