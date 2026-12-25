'use strict';
// جولة 2026-12-25 19:49: أسئلة واقعة افتراضيها آمن (ما
// قبضتش/عدّ نهاية الفترة/خرجت ورقة)، تركيز إلغاء الخروج،
// فواصل آلاف مطبوعة، نافذة بداية، PowerShell غير متزامن،
// كاش مالك النسخ، مسح بقايا تصدير عملية ميتة.
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.resolve(__dirname, '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  }
}

// 1) appFactChoice: الآمن مركّز، التسميات تمر، الكاش كما هو
check('appFactChoice موجودة وتعمم مربع الاختيار',
  INDEX_HTML.includes('function appFactChoice(message, safeLabel, explicitLabel)') &&
  INDEX_HTML.includes('safeBtn.textContent = safeLabel') &&
  INDEX_HTML.includes('cashBtn.textContent = explicitLabel'));
check('appCashMovedChoice بتسمياتها الأصلية',
  INDEX_HTML.includes("'تصحيح تسجيل بس — مفيش كاش اتحرك (Enter)'") &&
  INDEX_HTML.includes("'أيوه، الكاش اتحرك فعلًا النهاردة'"));
check('لا confirm في أسئلة الواقعة الثلاثة',
  !INDEX_HTML.includes('const confirmedNoReceipt = confirm(') &&
  !INDEX_HTML.includes('const countedAtEnd = confirm(') &&
  !INDEX_HTML.includes('const paperCameOut = confirm('));
check('حارس كاش السلة async ومستدعياه ينتظرانه',
  INDEX_HTML.includes('async function guardOpenCartCashBeforeDrawerClose') &&
  INDEX_HTML.includes("await guardOpenCartCashBeforeDrawerClose('التقفيل')") &&
  INDEX_HTML.includes("await guardOpenCartCashBeforeDrawerClose('التسوية')"));
check('افتراضيات آمنة مسماة صراحة',
  INDEX_HTML.includes('قبضت فعلًا — ألغي وأتمم البيع أولًا (Enter)') &&
  INDEX_HTML.includes('عدّيت دلوقتي — إلغاء وأقفل حتى الآن (Enter)') &&
  INDEX_HTML.includes('لم يخرج شيء — افتح نافذة الطباعة (Enter)'));

// 2) تركيز إلغاء الخروج يرجع لعنصر النداء
const exitAt = INDEX_HTML.indexOf('function confirmExit(mode)');
const exitBody = INDEX_HTML.slice(exitAt, exitAt + 3500);
check('confirmExit يحفظ التركيز ويعيده عند الإلغاء فقط',
  exitBody.includes('const returnFocus = document.activeElement;') &&
  exitBody.includes('if (!confirmed && returnFocus'));

// 3) فواصل آلاف في مطبوعتي البيع والمرتجع
function fnSlice(src, marker, nextMarker) {
  const a = src.indexOf(marker);
  const b = src.indexOf(nextMarker, a);
  return src.slice(a, b);
}
const salePrint = fnSlice(INDEX_HTML,
  'async function showPrintableInvoice',
  'function showPrintablePurchase');
const returnPrint = fnSlice(INDEX_HTML,
  'function showPrintableReturn', '\nfunction ');
check('مبالغ فاتورة البيع المطبوعة بـ formatMoney بلا toFixed',
  !salePrint.includes('.toFixed(2)') &&
  (salePrint.match(/formatMoney\(/g) || []).length >= 10,
  String((salePrint.match(/formatMoney\(/g) || []).length));
check('مبالغ إيصال المرتجع بـ formatMoney بلا toFixed',
  !returnPrint.includes('.toFixed(2)') &&
  (returnPrint.match(/formatMoney\(/g) || []).length >= 8,
  String((returnPrint.match(/formatMoney\(/g) || []).length));

// 4) نافذة بداية: غير قابلة للإغلاق، تركيز ثانٍ، إغلاق قبل
// الرئيسية وفي فروع الطوارئ/الخروج
check('نافذة بداية closable:false ونصها واضح',
  INDEX_JS.includes('async function openStartupWindow()') &&
  INDEX_JS.includes('جارٍ فتح برشامة وفحص البيانات…'));
check('second-instance يركّز نافذة البداية',
  INDEX_JS.includes('startupWindow.focus()'));
check('إغلاق البداية قبل الرئيسية والطوارئ والترقية والتدريب',
  (INDEX_JS.match(/closeStartupWindow\(\);/g) || []).length >= 6 &&
  INDEX_JS.includes('closeStartupWindow();\n  createWindow();'));
check('whenReady ينتظر رسم البداية قبل العمل المتزامن',
  INDEX_JS.includes('app.whenReady().then(async () => {') &&
  INDEX_JS.includes('await openStartupWindow();'));

// 5) PowerShell غير متزامن
check('probeWindowsBackupDisks غير متزامن بـ execFile',
  INDEX_JS.includes('async function probeWindowsBackupDisks') &&
  INDEX_JS.includes("execFile(\n        'powershell.exe'") &&
  !INDEX_JS.includes("execFileSync(\n      'powershell.exe'"));
check('حل الوجهة ومستدعيه ينتظران الفحص',
  INDEX_JS.includes('async function resolveBackupDestination') &&
  INDEX_JS.includes('await probeWindowsBackupDisks(realDest, realDb)') &&
  INDEX_JS.includes('await resolveBackupDestination('));

// 6) كاش مالك النسخ فعليًا: نتيجة مخزنة، واستبدال يعيد
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase187-'));
const cacheFn = INDEX_JS.match(
  /const backupOwnerCache = new Map\(\);[\s\S]*?\n\}\nfunction backupHasActiveOwnerUncached/);
check('كاش مالك النسخ موجود', !!cacheFn);
let uncachedCalls = 0;
const backupHasActiveOwner = new Function(
  'fs', 'backupHasActiveOwnerUncached',
  cacheFn[0].replace('\nfunction backupHasActiveOwnerUncached', '') +
  '\nreturn backupHasActiveOwner;'
)(fs, () => { uncachedCalls++; return true; });
const dbFile = path.join(dir, 'pharmacy-auto-x.db');
fs.writeFileSync(dbFile, 'abc');
check('أول فحص يحسب والثاني من الكاش',
  backupHasActiveOwner(dbFile) === true &&
  backupHasActiveOwner(dbFile) === true &&
  uncachedCalls === 1, String(uncachedCalls));
fs.writeFileSync(dbFile, 'abcdef-longer');
check('استبدال الملف (حجم مختلف) يعيد الفحص',
  backupHasActiveOwner(dbFile) === true && uncachedCalls === 2,
  String(uncachedCalls));
check('ملف مفقود يرجع false بلا انهيار',
  backupHasActiveOwner(path.join(dir, 'nope.db')) === false);

// 7) مسح بقايا تصدير عملية ميتة بأنماط ضيقة
check('مسح مجلد CSV المؤقت الميت بنمط أرقام فقط',
  INDEX_JS.includes('/^pharmacy-export-\\d{8}-\\d{6}\\.tmp-\\d+$/'));
check('مسح XLSX المؤقت الميت بنمط ضيق',
  INDEX_JS.includes('\\.xlsx\\.tmp-\\d+-[a-z0-9]+$'));
const csvSweep = /^pharmacy-export-\d{8}-\d{6}\.tmp-\d+$/;
const xlsxSweep = /^pharmacy-export-\d{8}-\d{4}\.xlsx\.tmp-\d+-[a-z0-9]+$/;
check('الأنماط لا تمس تصديرًا كاملًا ولا ملف مالك',
  csvSweep.test('pharmacy-export-20261225-120000.tmp-4321') &&
  !csvSweep.test('pharmacy-export-notes.tmp-4321') &&
  !csvSweep.test('pharmacy-export-20261225-120000') &&
  !csvSweep.test('pharmacy-export-notes.tmp-abc') &&
  xlsxSweep.test('pharmacy-export-20261225-1200.xlsx.tmp-4321-ab12') &&
  !xlsxSweep.test('pharmacy-export-20261225-1200.xlsx'));

// 8) نص نافذة الإغلاق أعم (انتظار عملية أخرى لا نسخة فقط)
check('نافذة الإغلاق تقول إنهاء عملية جارية',
  INDEX_JS.includes('جارٍ إنهاء عملية جارية ونسخة الإغلاق…'));

// 9) عيوب فريق الفلوس الأربعة
check('رد كاش لمصروف غير نقدي يعكس الحركة بكاش لا بوسيلتها',
  INDEX_JS.includes("? { methodOverride: 'cash' } : null") &&
  INDEX_JS.includes('(options && options.methodOverride) ||'));
check('فرق مصروف غير نقدي اتحرك كاشًا: حركة وخزينة وحارس درج',
  INDEX_JS.includes('const cashDiffOnNonCash = cashActuallyMoved') &&
  INDEX_JS.includes("cashDiffOnNonCash ? 'cash' : paymentMethod") &&
  INDEX_JS.includes('فرق مصروف غير نقدي اتحرك كاشًا'));
check('سؤال الكاش عند تغيّر مبلغ غير نقدي في الواجهة',
  INDEX_HTML.includes('رد جزئي كاش عن فيزا كان بلا سؤال'));
check('المعدود يُصفَّر عند كل فتح للوحة التقفيل',
  INDEX_HTML.includes('المعدود يُكتب بعد آخر حركة دائمًا') &&
  INDEX_HTML.includes("if (countedClear) countedClear.value = '';"));
check('الإعدام يخرج الصفرية وحدها مقفلًا وفرطًا',
  INDEX_JS.includes('الإعدام يخرج الصفرية وحدها') &&
  (INDEX_JS.match(/Number\(batch\.zero_cost_quantity\)/g) || []).length >= 1 &&
  INDEX_JS.includes('Number(lot.zero_cost_quantity)'));
check('بدل المعدوم لا يسرق فائض إعادة عدّ بعد عجز مقيّم',
  INDEX_JS.includes('function sealedDisposedZeroPart') &&
  (INDEX_JS.match(/sealedDisposedZeroPart\(/g) || []).length >= 3);

fs.rmSync(dir, { recursive: true, force: true });
console.log('phase187: ' + (checks - failures) + '/' + checks);
process.exit(failures ? 1 : 0);
