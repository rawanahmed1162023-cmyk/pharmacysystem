'use strict';
// المرحلة 144 — جولة 2026-12-24 18:12: رقم مستلم
// المحفظة/إنستا ومرجع العملية لا يُورثان صامتًا للعملية
// التالية في المصروف ودفعة المورد والشراء، وEnter في
// المصروف يمر بهما، والدليل يقول الرقم إلزامي. وحزمة
// mega عادت تعمل بعد تحديث إبرة sales_details وعدد
// روابط حركة الصنف (13) في harness.
const fs = require('fs');
const path = require('path');
const root = '/home/hatch/workspace/projects/pharmacysystem2';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const guide = fs.readFileSync(path.join(root, 'USER_GUIDE.md'), 'utf8');
const harness = fs.readFileSync(
  path.join(root, 'tests/mega/harness.py'), 'utf8');
let passed = 0; let failed = 0;
function check(name, cond) {
  if (cond) { passed += 1; console.log('ok - ' + name); }
  else { failed += 1; console.log('FAIL - ' + name); }
}
const count = (s, sub) => s.split(sub).length - 1;
check('expense recipient cleared after save',
  html.includes("getElementById('expenseRecipient').value = ''"));
check('expense reference cleared after save',
  html.includes(
    "getElementById('expenseRecipientReference').value = ''"));
check('expense recipient cleared on session reset',
  html.includes("setValue('expenseRecipient', '')") &&
  html.includes("setValue('expenseRecipientReference', '')"));
check('supplier payment recipient+reference cleared',
  html.includes(
    "getElementById('supplierPaymentRecipient').value = ''") &&
  html.includes("'supplierPaymentRecipientReference').value = ''"));
check('purchase recipient cleared at all 3 save sites',
  count(html, "getElementById('purchaseRecipient').value = ''") === 3 &&
  count(html,
    "getElementById('purchaseRecipientReference').value = ''") === 3);
check('expense Enter passes recipient then reference then notes',
  html.includes(
    "expenseEnterNext('expensePaymentMethod', 'expenseRecipient')") &&
  html.includes(
    "expenseEnterNext('expenseRecipient', " +
    "'expenseRecipientReference')") &&
  html.includes(
    "expenseEnterNext('expenseRecipientReference', 'expenseNotes')") &&
  !html.includes(
    "expenseEnterNext('expensePaymentMethod', 'expenseNotes')"));
check('guide states mandatory recipient for wallet/instapay expense',
  guide.includes('رقم المستلم (إلزامي)'));
check('mega harness needles match current production SQL',
  harness.includes('"FROM sale_items si"') &&
  harness.includes('(medicine_id,) * 13'));
console.log('phase144: ' + passed + '/' + (passed + failed));
process.exit(failed ? 1 : 0);
