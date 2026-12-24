'use strict';
// رجوع المحاسب: لقطة قبل ترقية لا تدمرها محاولة رجوع،
// ورقما محفظة/إنستا باي في كشف تأكيد الاستعادة.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('ok - ' + name); }
  else { failed++; console.log('FAIL - ' + name); }
}
check('snapshot skipped when db newer than supported',
  js.includes('uv > SUPPORTED_USER_VERSION'));
check('prune only snapshots to current version',
  js.includes('name.includes(currentTag)'));
check('candidate settings include wallet/instapay',
  js.includes("wallet_number: '',") &&
  js.includes("instapay_number: '',"));
check('current identity includes wallet/instapay',
  js.includes('wallet_number: all.wallet_number') &&
  js.includes('instapay_number: all.instapay_number'));
check('restore lines include wallet/instapay labels',
  js.includes("'رقم محفظة الصيدلية'") &&
  js.includes("'رقم إنستا باي الصيدلية'"));
const seller = fs.readFileSync(
  path.join(root, 'SELLER_GUIDE.md'), 'utf8');
check('seller guide cash-change disclosure',
  seller.includes('الفكة وفرق التقفيل'));
console.log('phase139: ' + passed + '/' + (passed + failed));
process.exit(failed ? 1 : 0);
