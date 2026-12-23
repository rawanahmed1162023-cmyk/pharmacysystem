'use strict';

// المرحلة 88 (2.19.20): رسائل الزمن الصادقة.
// ترخيص منتهٍ لا يعرض أيامًا سالبة/صفرًا بعد لحظة الانتهاء،
// ونسخة مستقبلية الاسم لا تخفي نسخة اليوم في حالة النسخ.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
let checks = 0;
let failures = 0;
function check(name, condition, detail) {
  checks += 1;
  if (!condition) {
    failures += 1;
    console.log('FAIL: ' + name +
      (detail !== undefined ? ' :: ' + detail : ''));
  }
}
function extractFunction(name) {
  const start = html.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('missing ' + name);
  let depth = 0;
  let seen = false;
  for (let i = start; i < html.length; i++) {
    if (html[i] === '{') { depth++; seen = true; }
    if (html[i] === '}') {
      depth--;
      if (seen && depth === 0) return html.slice(start, i + 1);
    }
  }
  throw new Error('unbalanced ' + name);
}
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext([
  extractFunction('localDateString'),
  extractFunction('licenseExpiryInfo'),
  extractFunction('backupStatusInfo'),
  extractFunction('backupStatusText')
].join('\n'), sandbox);

const now = Date.parse('2026-12-23T12:00:00Z');
const expired3 = sandbox.licenseExpiryInfo(
  '2026-12-20T12:00:00Z', now);
check('expired 3 days: expired flag', expired3.expired === true);
check('expired 3 days: no soon warning',
  expired3.expiringSoon === false);
const expiredHour = sandbox.licenseExpiryInfo(
  '2026-12-23T11:00:00Z', now);
check('expired 1 hour: expired despite zero days',
  expiredHour.expired === true && expiredHour.daysLeft === 0);
check('expired 1 hour: no soon warning',
  expiredHour.expiringSoon === false);
const exact = sandbox.licenseExpiryInfo(
  '2026-12-23T12:00:00Z', now);
check('expiry instant itself still valid', exact.expired === false);
const inHour = sandbox.licenseExpiryInfo(
  '2026-12-23T13:00:00Z', now);
check('expires in 1 hour: soon warning',
  inHour.expired === false && inHour.expiringSoon === true);
check('14 days: soon warning',
  sandbox.licenseExpiryInfo('2027-01-06T12:00:00Z', now)
    .expiringSoon === true);
check('15 days: no soon warning',
  sandbox.licenseExpiryInfo('2027-01-07T12:00:00Z', now)
    .expiringSoon === false);
check('permanent: no warning',
  sandbox.licenseExpiryInfo(null, now).expiringSoon === false);
check('invalid date: no false warning',
  sandbox.licenseExpiryInfo('not-a-date', now).permanent === true);

const localNow = new Date(2026, 11, 23, 15, 30, 0);
const todayAndFuture = sandbox.backupStatusInfo([
  { name: 'pharmacy-auto-20271223-090000.db', kind: 'auto' },
  { name: 'pharmacy-auto-20261223-090500.db', kind: 'auto' }
], localNow);
check('future backup does not hide today',
  todayAndFuture.state === 'today' &&
  todayAndFuture.dateText === '2026-12-23' &&
  todayAndFuture.timeText === '09:05',
  JSON.stringify(todayAndFuture));
check('today backup text has check mark',
  sandbox.backupStatusText(todayAndFuture)
    .includes('اليوم 09:05 ✓'));
const futureOnly = sandbox.backupStatusInfo([
  { name: 'pharmacy-auto-20271223-090000.db', kind: 'auto' }
], localNow);
check('future only: future warning state',
  futureOnly.state === 'future');
check('future only: no future date presented as last backup',
  !sandbox.backupStatusText(futureOnly).includes('2027-12-23'));
const oldAndFuture = sandbox.backupStatusInfo([
  { name: 'pharmacy-auto-20271223-090000.db', kind: 'auto' },
  { name: 'pharmacy-auto-20261221-210000.db', kind: 'auto' }
], localNow);
check('old plus future: latest past date shown',
  oldAndFuture.state === 'old' &&
  oldAndFuture.dateText === '2026-12-21');
check('today without active owner does not count',
  sandbox.backupStatusInfo([{
    name: 'pharmacy-auto-20261223-090500.db',
    kind: 'auto', hasActiveOwner: false
  }], localNow).state === 'none');
check('pre-restore does not count',
  sandbox.backupStatusInfo([{
    name: 'pre-restore-20261223-090500.db', kind: 'pre-restore'
  }], localNow).state === 'none');
check('impossible filename date ignored',
  sandbox.backupStatusInfo([{
    name: 'pharmacy-auto-20261323-090500.db', kind: 'auto'
  }], localNow).state === 'none');
check('same-day later filename time still counts today',
  sandbox.backupStatusInfo([{
    name: 'pharmacy-auto-20261223-235959.db', kind: 'auto'
  }], localNow).state === 'today');

console.log(`phase88 node: ${checks - failures}/${checks}`);
process.exit(failures ? 1 : 0);
