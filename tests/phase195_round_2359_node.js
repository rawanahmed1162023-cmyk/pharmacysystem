'use strict';
// جولة 2026-12-25 23:59: تسميات صلاحيات كانت تعد بأقل مما
// تفتحه فعليًا (هواتف وديون عملاء وموردين، هاتف مشتري
// التشغيلة) صارت صادقة في الخادم والواجهة والدليل، وصيغة
// دين العميل في الدليل شملت الدين الافتتاحي الفعّال، ووصف
// إعادة استيراد ورقة الأدوية ذكر الاسم العربي وعدد
// البرشامات. الإثبات السلوكي للفتح الفعلي جرى ببروب الجولة
// (مستخدم بصلاحية منفردة لكل مرشح)؛ هنا يُقفل النص الصادق.
const fs = require('fs');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
const GUIDE = fs.readFileSync(path.join(REPO, 'USER_GUIDE.md'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name); }
}

// customers:view تفتح الهاتف والرصيد والملاحظة والكشف
check('server customers:view names phones/debts/notes',
  JS.includes("'customers:view': 'عرض العملاء بهواتفهم وديونهم وكشوفهم وملاحظاتهم"));
check('ui customers:view names phones/debts/notes',
  HTML.includes("'customers:view': 'عرض العملاء بهواتفهم وديونهم وكشوفهم وملاحظاتهم"));
check('guide customers:view quote updated',
  GUIDE.includes('«عرض العملاء بهواتفهم وديونهم وكشوفهم وملاحظاتهم وإضافتهم وتسجيل دفعاتهم»'));

// suppliers:add تفتح القائمة بالمستحقات والكشوف
check('server suppliers:add names dues/statements',
  JS.includes("'suppliers:add': 'إضافة وتعديل الموردين — تفتح قائمتهم بهواتفهم وعناوينهم ومستحقاتهم وكشوف حساباتهم'"));
check('ui suppliers:add names dues/statements',
  HTML.includes("'suppliers:add': 'إضافة/تعديل الموردين — تفتح قائمتهم بهواتفهم وعناوينهم ومستحقاتهم وكشوف حساباتهم'"));

// inventory:adjust تتبعها يكشف هاتف المشتري
check('server inventory:adjust names buyer phone',
  JS.includes("'inventory:adjust': 'الجرد وتعديل التشغيلات وتتبعها — التتبع يكشف اسم مشتري التشغيلة وهاتفه'"));
check('ui inventory:adjust names buyer phone',
  HTML.includes("'inventory:adjust': 'الجرد وتعديل التشغيلات وتتبعها — التتبع يكشف اسم مشتري التشغيلة وهاتفه'"));
check('guide inventory quote updated',
  GUIDE.includes('بصلاحية «الجرد وتعديل التشغيلات وتتبعها — التتبع يكشف اسم مشتري التشغيلة وهاتفه»'));

// requests:view هواتفها في تسميتها نفسها
check('server requests:view names phones',
  JS.includes("'requests:view': 'عرض طلبات العملاء بهواتفهم"));
check('ui requests:view names phones',
  HTML.includes("'requests:view': 'عرض طلبات العملاء بهواتفهم"));

// لا تسمية قديمة مضللة باقية
check('no old customers:view label',
  !JS.includes("'customers:view': 'عرض العملاء وإضافتهم") &&
  !HTML.includes("'customers:view': 'عرض العملاء وإضافة عميل"));
check('no old suppliers:add label',
  !JS.includes("'suppliers:add': 'إضافة وتعديل الموردين',") &&
  !HTML.includes("'suppliers:add': 'إضافة/تعديل الموردين',"));
check('no old inventory:adjust label',
  !JS.includes("'inventory:adjust': 'الجرد وتعديل التشغيلات',") &&
  !HTML.includes("'inventory:adjust': 'الجرد وتعديل التشغيلات',"));

// صيغة دين العميل في الدليل تشمل الافتتاحي الفعّال
check('guide debt formula includes opening',
  GUIDE.includes('(الآجل + الدين الافتتاحي الفعّال − الدفعات − `deferred_credit`)'));
check('guide customers section formula includes opening',
  GUIDE.includes('مجموع الآجل في فواتيره، زائد دينه الافتتاحي الفعّال إن وُجد'));
check('export readme debt formula includes opening',
  JS.includes('دينه الافتتاحي ') && JS.includes('الفعّال في opening_balances'));

// وصف إعادة استيراد الأدوية يذكر العربي والبرشامات
check('guide reimport names arabic/tablets',
  GUIDE.includes('(اسم واسم عربي وباركود وأسعار وحد أدنى وشرائط وعدد برشامات)'));
check('export readme reimport names arabic/tablets',
  JS.includes('(اسم واسم عربي وباركود وأسعار وحد أدنى وشرائط وعدد برشامات)'));
check('import really reads arabic_name/tablets_per_box',
  JS.includes('arabic_name') && JS.includes('tablets_per_box'));

console.log(`phase195: ${checks - failures}/${checks} passed`);
process.exit(failures ? 1 : 0);
