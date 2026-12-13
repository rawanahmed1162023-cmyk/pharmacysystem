'use strict';
// المرحلة 55 (2.14.13): طباعة كشف حساب العميل A4 من نفس
// بيانات الشاشة رقمًا برقم. يستخرج دوال بناء السطور
// والنموذج الحقيقية من index.html ويقارن المطبوعة
// بخلايا الشاشة وإجمالياتها على كشف واقعي.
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
function eq(name, got, want) {
  check(name, JSON.stringify(got) === JSON.stringify(want),
    'got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
}

// بديل حتمي لتنسيق التاريخ المحلي (الدالة الحقيقية تعتمد
// على منطقة الجهاز؛ المهم هنا تطابق الشاشة والمطبوعة).
function formatLocalDateTime(value) {
  return 'DT(' + value + ')';
}

function sliceBetween(a, b) {
  const s = HTML.indexOf(a);
  if (s < 0) throw new Error('missing ' + a);
  const e = HTML.indexOf(b, s + a.length);
  if (e < 0) throw new Error('missing ' + b);
  return HTML.slice(s, e);
}

eval(
  sliceBetween('const STATEMENT_TYPE_LABELS',
               'async function showCustomerStatement') +
  sliceBetween('function customerStatementEntryCells',
               'async function printCustomerStatement') +
  ';globalThis.customerStatementEntryCells =' +
  ' customerStatementEntryCells;' +
  'globalThis.customerStatementOpenDebtCells =' +
  ' customerStatementOpenDebtCells;' +
  'globalThis.buildCustomerStatementPrintModel =' +
  ' buildCustomerStatementPrintModel;'
);
const customerStatementEntryCells =
  globalThis.customerStatementEntryCells;
const customerStatementOpenDebtCells =
  globalThis.customerStatementOpenDebtCells;
const buildCustomerStatementPrintModel =
  globalThis.buildCustomerStatementPrintModel;

// كشف واقعي: فاتورتان آجل، مرتجع خفّض المستحق، وسدادان
// بوسيلتين، وديون مفتوحة بأعمار مختلفة.
const statement = {
  customer: { id: 7, name: 'أحمد محمود' },
  totals: {
    total_deferred: 3500.50,
    total_paid: 1200,
    return_credits: 300.50
  },
  balance: 2000,
  entries_truncated: false,
  entries_total: 5,
  open_debts: [
    { sale_id: 101, created_at: '2026-10-01 10:00:00',
      amount: 1500, age_days: 73, bucket: 'over60' },
    { sale_id: 140, created_at: '2026-12-10 12:00:00',
      amount: 500, age_days: 3, bucket: 'current' }
  ],
  entries: [
    { type: 'sale', id: 101, created_at: '2026-10-01 10:00:00',
      total: 2000, amount: 2000, balance_after: 2000 },
    { type: 'sale', id: 120, created_at: '2026-11-05 11:00:00',
      total: 1800.50, amount: 1500.50, balance_after: 3500.50 },
    { type: 'return', id: 9, sale_id: 120,
      created_at: '2026-11-20 09:30:00',
      total_refund: 400.50, amount: 300.50, balance_after: 3200 },
    { type: 'payment', id: 31, created_at: '2026-12-01 18:00:00',
      amount: 700, balance_after: 2500,
      payment_method: 'cash', notes: 'دفعة أول الشهر' },
    { type: 'payment', id: 32, created_at: '2026-12-10 12:05:00',
      amount: 500, balance_after: 2000,
      payment_method: 'instapay', notes: null }
  ]
};

const model = buildCustomerStatementPrintModel(
  statement, 'صيدلية النور', '13/12/2026, 3:00:00 م'
);

// الترويسة: صيدلية وعميل وتاريخ طباعة.
eq('pharmacy name', model.pharmacyName, 'صيدلية النور');
eq('customer name', model.customerName, 'أحمد محمود');
eq('printed at', model.printedAt, '13/12/2026, 3:00:00 م');

// الإجماليات كما تعرضها الشاشة بالضبط (نفس الصيغة).
eq('total deferred', model.totals.totalDeferred,
   Number(statement.totals.total_deferred).toFixed(2));
eq('total paid', model.totals.totalPaid, '1200.00');
eq('return credits', model.totals.returnCredits, '300.50');
eq('balance', model.totals.balance, '2000.00');
check('balance equation deferred-paid-credits',
  Math.round((3500.50 - 1200 - 300.50) * 100) ===
    Math.round(Number(model.totals.balance) * 100));

// كل سطر مطبوع يساوي خلايا الشاشة لنفس الحركة.
statement.entries.forEach((entry, i) => {
  eq('entry row ' + i + ' matches screen cells',
     model.entryRows[i], customerStatementEntryCells(entry));
});
eq('sale row signed amount', model.entryRows[0][3], '+2000.00 جنيه');
eq('sale row running balance', model.entryRows[0][4], '2000.00 جنيه');
eq('return row signed amount', model.entryRows[2][3], '-300.50 جنيه');
check('return row names invoice and total',
  model.entryRows[2][2].includes('مرتجع #9 على فاتورة #120') &&
  model.entryRows[2][2].includes('400.50'));
check('cash payment row method+notes',
  model.entryRows[3][2].includes('وسيلة الدفع: كاش') &&
  model.entryRows[3][2].includes('دفعة أول الشهر'));
check('instapay payment row method',
  model.entryRows[4][2].includes('وسيلة الدفع: إنستا باي'));
eq('last running balance equals balance',
   model.entryRows[4][4], model.totals.balance + ' جنيه');

// الديون المفتوحة كما على الشاشة، ومجموعها = المستحق.
statement.open_debts.forEach((debt, i) => {
  eq('open debt row ' + i + ' matches screen cells',
     model.openDebtRows[i], customerStatementOpenDebtCells(debt));
});
check('open debts sum to balance',
  statement.open_debts.reduce((s, d) => s + d.amount, 0) ===
    Number(model.totals.balance));
check('over60 age label', model.openDebtRows[0][3].includes('أكثر من 60'));

// كشف مقصوص: التنبيه يطبع كما يظهر، والإجماليات كاملة.
const truncated = buildCustomerStatementPrintModel(
  { ...statement, entries_truncated: true, entries_total: 1500 },
  'صيدلية النور', 'x'
);
check('truncation note printed',
  truncated.truncationNote.includes('أحدث 5 حركة من أصل 1500'));
eq('no truncation note when complete', model.truncationNote, '');

// عميل بلا حركات: لا سطور، ورصيد صفر.
const empty = buildCustomerStatementPrintModel({
  customer: { name: 'عميل جديد' },
  totals: { total_deferred: 0, total_paid: 0, return_credits: 0 },
  balance: 0, entries: [], open_debts: [],
  entries_truncated: false, entries_total: 0
}, '', 'x');
eq('empty entry rows', empty.entryRows, []);
eq('empty balance', empty.totals.balance, '0.00');
eq('pharmacy fallback', empty.pharmacyName, 'اسم الصيدلية');

console.log('phase55 node: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
