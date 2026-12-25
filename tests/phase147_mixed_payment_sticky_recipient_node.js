'use strict';
// المرحلة 147 — جولة 2026-12-24 18:57: يوم مختلط الدفع.
// أرقام مستلمي المحفظة/إنستا كانت تلزق: مرتجع بيع لا يُمسح
// أبدًا، مسودة سداد مورد تعبر لمورد آخر، مستلم الشراء يعبر
// الجلسة، ووسيلة الشراء تلزق في مسار إعادة التأكيد. وتقسيم
// تحصيلات/سداد سالب كان يختفي من ملخص الوردية، وتسميات
// الوسائل لا تذكر تصحيحات الدفعات، وورقة Excel تقول كل
// المبالغ بالجنيه وأعمدة *_cents بالقروش.
const fs = require('fs');
const path = require('path');
const root = '/home/hatch/workspace/projects/pharmacysystem2';
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const main = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
let passed = 0; let failed = 0;
function check(name, cond) {
  if (cond) { passed += 1; console.log('ok - ' + name); }
  else { failed += 1; console.log('FAIL - ' + name); }
}
const count = (text, needle) => text.split(needle).length - 1;

// تنفيذ ملخص الوردية الحقيقي مستخرجًا من الواجهة
const start = html.indexOf('function shiftSummaryEntries');
const end = html.indexOf('function ', start + 10);
const shiftSummaryEntries = new Function(
  'formatReportMoney', 'roleName',
  'formatLocalDateTime', 'formatShiftPeriodEnd',
  html.slice(start, end) + '\nreturn shiftSummaryEntries;')(
  value => Number(value || 0).toFixed(2), () => 'كاشير',
  value => String(value || ''), value => String(value || ''));
const base = {
  display_name: 'أ', username: 'a', role: 'cashier',
  sales_count: 0, sales_total: 0, returns_count: 0,
  returns_cash_total: 0, customer_payments_count: 1,
  customer_payments_total: -70, customer_payments_cash_total: 0,
  customer_payments_card_total: 0,
  customer_payments_wallet_total: 0,
  customer_payments_instapay_total: -70,
  supplier_payments_count: 1, supplier_payments_total: -50,
  supplier_payments_cash_total: 0, supplier_payments_card_total: -50,
  supplier_payments_wallet_total: 0,
  supplier_payments_instapay_total: 0,
  supplier_out_total: 0, supplier_out_cash_total: 0,
  supplier_out_card_total: 0, supplier_out_wallet_total: 0,
  supplier_out_instapay_total: 0, discounts_total: 0,
  returns_total: 0, return_deferred_credit_total: 0
};
const entries = Object.fromEntries(shiftSummaryEntries(base));
check('negative customer collection split stays visible',
  String(entries['إجمالي تحصيلات العملاء'])
    .includes('إنستا باي -70.00'));
check('negative supplier payment split stays visible',
  String(entries['إجمالي سداد مستحقات الموردين'])
    .includes('فيزا -50.00'));
check('method labels name payment corrections',
  Object.keys(entries)
    .filter(label => label.includes('تصحيحات دفعات')).length === 4);

// مستلم مرتجع البيع: بحث مختلف + نجاح + خروج
check('return recipients cleared in 3 contexts',
  count(html, "'returnWalletRecipient',") >= 3 &&
  html.includes("setValue('returnWalletRecipient', '');") &&
  html.includes("setValue('returnInstapayRecipient', '');"));
check('return confirm names recipient numbers',
  html.includes("'رقم مستلم المحفظة: ' + walletRecipientNow") &&
  html.includes("'رقم مستلم إنستا باي: ' + instapayRecipientNow"));

// مورد: تبديل يمسح المسودة، والخروج يمسح المستلم،
// والتأكيد يسمي الرقم
check('supplier switch clears payment draft',
  html.includes('مسودة سداد مورد لا تعبر لمورد آخر') &&
  count(html, "clearDraft('supplierPaymentRecipient', '');") === 1);
check('supplier statement clear wipes recipient',
  html.includes("clearValue('supplierPaymentRecipient', '');"));
check('supplier confirm names recipient number',
  html.includes("' — رقم المستلم ' +"));

// شراء: وسيلة ترجع كاش في مسارات النجاح الثلاثة،
// والمستلم يُمسح عند الخروج
check('purchase method reset on all 3 success paths',
  count(html, "purchasePaymentMethod').value = 'cash'") === 3);
check('session clear wipes purchase recipient and method',
  html.includes("setValue('purchaseRecipient', '');") &&
  html.includes("setValue('purchasePaymentMethod', 'cash');"));
check('purchase supplier switch clears recipient',
  html.includes(
    'onchange="clearPurchaseRecipientOnSupplierChange()"') &&
  html.includes(
    'function clearPurchaseRecipientOnSupplierChange()'));
check('purchase confirm names recipient number',
  count(html, "' — رقم المستلم ' +") === 2);

// Excel: أعمدة القروش مسماة
check('excel readme names *_cents as piasters',
  main.includes("'*_cents فبالقروش") &&
  !main.includes('المبالغ كلها بالجنيه المصري'));
console.log('phase147: ' + passed + '/' + (passed + failed));
process.exit(failed ? 1 : 0);
