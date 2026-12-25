'use strict';
// جولة 2026-12-25 19:29: لاصق جلسة (دواء/تشغيلة حركة/حجر/
// رصيد افتتاحي)، وضع افتتاحي في قفل الخمول، Enter لا يصنع
// كاشًا وهميًا، نسخ ما قبل المالك، مساحة وجهة التصدير،
// نافذة نسخة الإغلاق، أزرار تصدير مشغولة.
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

// 1) removePreOwnerBackups فعليًا على مجلد مؤقت
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase186-'));
const fnMatch = INDEX_JS.match(
  /function removePreOwnerBackups\(dir\) \{[\s\S]*?\n\}\n/);
check('removePreOwnerBackups موجودة', !!fnMatch);
const removed = [];
const removeTempDbFile = (p) => { removed.push(path.basename(p)); fs.unlinkSync(p); };
const removePreOwnerBackups = new Function(
  'fs', 'path', 'removeTempDbFile',
  fnMatch[0] + '\nreturn removePreOwnerBackups;'
)(fs, path, removeTempDbFile);
for (const name of [
  'pharmacy-pre-owner-20261225-090000.db',
  'pharmacy-pre-owner-20261225-090100-ab12.db',
  'pharmacy-auto-20261225-100000.db',
  'pre-restore-20261225-110000.db',
  'pharmacy-pre-owner-notes.db'
]) fs.writeFileSync(path.join(dir, name), 'x');
removePreOwnerBackups(dir);
check('حذف نسختي ما قبل المالك فقط',
  removed.length === 2 &&
  fs.existsSync(path.join(dir, 'pharmacy-auto-20261225-100000.db')) &&
  fs.existsSync(path.join(dir, 'pre-restore-20261225-110000.db')) &&
  fs.existsSync(path.join(dir, 'pharmacy-pre-owner-notes.db')),
  removed.join(','));
check('الحذف بعد نسخة صالحة جديدة وبعد نسخة يوم صالحة',
  INDEX_JS.includes('pruneAutoBackups(dir, destPath);\n    removePreOwnerBackups(dir);') &&
  INDEX_JS.includes('if (todayValid) {\n        removePreOwnerBackups(dir);'));

// 2) مساحة وجهة التصدير قبل التجميد، افتراضي إلغاء
const exportAt = INDEX_JS.indexOf('مساحة الوجهة قبل تجميد البيع');
const freezeAt = INDEX_JS.indexOf("writesFrozenReason = 'تصدير البيانات'");
check('فحص مساحة التصدير قبل التجميد',
  exportAt > 0 && freezeAt > exportAt);
check('حوار مساحة التصدير افتراضيه الإلغاء',
  /مساحة وجهة التصدير قد لا تكفي[\s\S]{0,900}defaultId: 0/.test(INDEX_JS));

// 3) نافذة نسخة الإغلاق + تركيز second-instance
check('نافذة نسخة الإغلاق تُفتح في before-quit',
  INDEX_JS.includes('جارٍ إنهاء عملية جارية ونسخة الإغلاق') &&
  INDEX_JS.includes('shutdownWindow.setProgressBar(2)'));
check('نافذة الإغلاق غير قابلة للإغلاق يدويًا',
  INDEX_JS.includes('closable: false,'));
check('second-instance يركّز نافذة الإغلاق',
  /second-instance[\s\S]{0,600}shutdownWindow\.focus\(\)/.test(INDEX_JS));

// 4) Enter لا يصنع كاشًا: لا confirm أصلي في مواضع الكاش الأربعة
check('أربعة مواضع كاش بـ appCashMovedChoice',
  (INDEX_HTML.match(/appCashMovedChoice\(/g) || []).length >= 5);
check('لا «موافق = رجع» في confirm أصلي',
  !INDEX_HTML.includes('موافق = رجع فعلًا') &&
  !INDEX_HTML.includes('موافق = خرج من الدرج') &&
  !INDEX_HTML.includes('موافق = حركة فعلية'));
check('الزر الآمن مركّز وEsc آمن',
  INDEX_HTML.includes('safeBtn.focus()') &&
  /appChoiceOverlay[\s\S]{0,200}appChoiceSafeBtn/.test(INDEX_HTML));
check('مربع الاختيار في حراس الاختصارات',
  INDEX_HTML.includes("'appPromptOverlay', 'appChoiceOverlay'") &&
  INDEX_HTML.includes('#appPromptOverlay, #appChoiceOverlay'));

// 5) لاصق الجلسة
check('تعطيل خانات الدواء يُصفّر مع الجلسة',
  INDEX_HTML.includes("['medName', 'medArabicName', 'medCode', 'medSell',") &&
  INDEX_HTML.includes('if (el) el.disabled = false;'));
check('تشغيلة الحركة تتمسح مع الجلسة وتغيير الدواء',
  INDEX_HTML.includes("setValue('movementBatch', '');") &&
  INDEX_HTML.includes(
    'onchange="document.getElementById(\'movementBatch\').value=\'\';"'));
check('سبب الحجر يتمسح ويظهر في التأكيد',
  INDEX_HTML.includes("setValue('recallReason', '');") &&
  INDEX_HTML.includes("سبب الحجر: ' + reason") &&
  INDEX_HTML.includes(
    "document.getElementById('recallReason').value = '';"));
check('مسودة رصيد افتتاحي تتمسح مع الجلسة',
  INDEX_HTML.includes("'openingSupplierAmount', 'openingSupplierDate',"));

// 6) وضع افتتاحي في قفل الخمول
check('قفل الخمول يحفظ الوضع الافتتاحي ومقابله',
  INDEX_HTML.includes('purchaseOpening: {') &&
  INDEX_HTML.includes(
    "counterpart: idleFieldValue('purchaseOpeningCounterpart')"));
check('الاستعادة تعيد الوضع الافتتاحي',
  INDEX_HTML.includes('openingToggleEl.checked = !!openingStash.on;') &&
  INDEX_HTML.includes('syncOpeningStockMode();\n  }\n  renderPurchaseCart();'));

// 7) أزرار التصدير مشغولة
check('تصدير مشغول يعطّل الزرين ويرفض دوسة ثانية',
  INDEX_HTML.includes('if (exportBusy) return;') &&
  INDEX_HTML.includes("['exportXlsxBtn', 'exportCsvFolderBtn']") &&
  INDEX_HTML.includes('exportBusy = false;'));

console.log(`phase186: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
