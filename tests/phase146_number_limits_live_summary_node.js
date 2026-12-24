'use strict';
// المرحلة 146 — جولة 2026-12-24 18:42: حدود الأرقام
// وغلطة صفر زيادة. الترميز العلمي (1e5) يُرفض كتابة
// ولصقًا، وملخص حي منسّق قبل حفظ المصروف ودفعة العميل،
// وتنبيه نجاح الخزينة يسمي الاتجاه والمبلغ، وتأكيد
// التقفيل يسمي المعدود منسّقًا قبل الحفظ. وملخص الخزينة
// الحي كان ميتًا (القسم بعد </script> فلا يصله
// addEventListener) فصارت معالجاته inline.
const fs = require('fs');
const path = require('path');
const root = '/home/hatch/workspace/projects/pharmacysystem2';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
let passed = 0; let failed = 0;
function check(name, cond) {
  if (cond) { passed += 1; console.log('ok - ' + name); }
  else { failed += 1; console.log('FAIL - ' + name); }
}

// تنفيذ محلل اللصق الحقيقي مستخرجًا من الواجهة
const start = html.indexOf('function normalizeNumberInputText');
const end = html.indexOf('function insertIntoNumberInput');
const parsePastedNumberText = new Function(
  html.slice(start, end) + '\nreturn parsePastedNumberText;')();
check('paste 1e5 refused naming full number',
  /اكتب الرقم كاملًا/.test(
    parsePastedNumberText('1e5').error || ''));
check('paste 1E5 refused',
  Boolean(parsePastedNumberText('1E5').error));
check('paste plain 5000 still accepted',
  parsePastedNumberText('5000').value === '5000');
check('paste 5000 EGP still accepted (E in currency)',
  parsePastedNumberText('5000 EGP').value === '5000');
check('paste EGP 5000 still accepted',
  parsePastedNumberText('EGP 5000').value === '5000');
check('paste arabic digits still accepted',
  parsePastedNumberText('٥٠٠٠').value === '5000');
check('typing e/E rejected with named message',
  html.includes("!/[0-9.+\\-]/.test(event.key)") &&
  html.includes('صيغة مثل 1e5 لا تُقبل'));
check('expense live summary element + inline handlers',
  html.includes('id="expenseLiveSummary"') &&
  html.includes(
    'id="expenseAmount"') &&
  html.includes('oninput="updateExpenseLiveSummary()"') &&
  html.includes('onchange="updateExpenseLiveSummary()"'));
check('expense summary formats amount before save',
  html.includes("'هتحفظ مصروف'") &&
  html.includes('formatMoney(amount)'));
check('customer payment live summary + handlers',
  html.includes('id="customerPaymentLiveSummary"') &&
  html.includes(
    'oninput="updateCustomerPaymentLiveSummary()"') &&
  html.includes("'هتسجل دفعة '"));
check('summaries cleared after save/reset',
  (html.match(/updateExpenseLiveSummary\(\);/g) || [])
    .length >= 2 &&
  html.includes('updateCustomerPaymentLiveSummary();'));
check('treasury success names direction and amount',
  html.includes("'تم حفظ حركة خزينة '") &&
  html.includes("'داخل (قبض)' : 'خارج (صرف)'"));
check('treasury live summary inline handlers (was dead)',
  html.includes(
    'id="treasuryAmount"') &&
  (html.match(/oninput="updateTreasuryManualSummary\(\)"/g)
    || []).length === 3);
check('closing confirm names counted formatted pre-save',
  html.includes("'هتقفّل الوردية بالمبلغ المعدود '") &&
  html.indexOf('هتقفّل الوردية بالمبلغ المعدود') <
    html.indexOf('await api.closeShift(payload)'));
console.log('phase146: ' + passed + '/' + (passed + failed));
process.exit(failed ? 1 : 0);
