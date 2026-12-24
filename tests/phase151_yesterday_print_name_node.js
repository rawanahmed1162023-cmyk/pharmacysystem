'use strict';

// جولة 2026-12-24 (هوية الطباعة + حدود تواريخ التقارير):
// 1) «أمس» تقويمي لا بطرح 24 ساعة، فلا يرجع يومين في
//    أول ساعة بعد بدء التوقيت الصيفي ويخفي فواتير أمس.
// 2) اسم صيدلية فارغ لا يطبع «اسم الصيدلية»/«الصيدلية»
//    على إيصال العميل ولا ترويسة A4؛ السطر يختفي كالعنوان.

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

let passed = 0;
let failed = 0;
function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log('ok - ' + name);
  } else {
    failed += 1;
    console.log('FAIL - ' + name +
      (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  }
}

// --- أمس تقويمي ---
check('yesterdayLocalDate defined calendar-wise',
  /function yesterdayLocalDate\(now\) \{\s*const d = now \|\| new Date\(\);\s*return new Date\(\s*d\.getFullYear\(\), d\.getMonth\(\), d\.getDate\(\) - 1\);/.test(html));
check('no ms-subtraction yesterday left',
  !html.includes('Date.now() - 86400000'));
check('sales history uses calendar yesterday',
  html.includes('localDateString(yesterdayLocalDate())'));
check('backdated sale max uses calendar yesterday',
  html.includes('dateEl.max = localDateString(yesterdayLocalDate());'));

// محاكاة بنفس منطق الدالة تحت توقيت القاهرة:
// 2026-04-25 00:30 (بعد بدء الصيفي بيوم 23 ساعة)
// أمس الحقيقي 04-24، وطرح 24 ساعة كان يعطي 04-23.
function yesterdayLocalDate(now) {
  const d = now || new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
}
function localDateString(date) {
  const d = date || new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) +
    '-' + pad(d.getDate());
}
const dstMorning = new Date(2026, 3, 25, 0, 30);
check('DST morning yesterday is 2026-04-24',
  localDateString(yesterdayLocalDate(dstMorning)) === '2026-04-24',
  localDateString(yesterdayLocalDate(dstMorning)));
check('month boundary yesterday',
  localDateString(yesterdayLocalDate(new Date(2027, 0, 1, 0, 5))) ===
    '2026-12-31');
check('leap boundary yesterday',
  localDateString(yesterdayLocalDate(new Date(2028, 2, 1, 0, 5))) ===
    '2028-02-29');

// --- اسم فارغ لا يطبع بديلًا ---
check('print header hides empty name like address/phone',
  html.includes("['name', appSettings.pharmacy_name],"));
check('no literal placeholder name in fillPrintHeader',
  !html.includes("appSettings.pharmacy_name || 'اسم الصيدلية'"));
check('A4 header empty name stays empty',
  !html.includes("|| 'الصيدلية'") &&
  html.includes(".trim().replace("));

console.log('\nphase151: ' + passed + '/' + (passed + failed));
process.exit(failed ? 1 : 0);
