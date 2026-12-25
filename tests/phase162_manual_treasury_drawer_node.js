'use strict';
// جولة 23:45 (2026-12-24): حركة خزينة يدوية خارجة أكبر من الدرج
// كانت تمر وتقلبه سالبًا — مخرج الكاش الوحيد بلا حارس الدرج.
// NODE_PATH=~/workspace/tools/bs3/node_modules \
//   node tests/phase162_manual_treasury_drawer_node.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = path.join(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + ' :: ' + JSON.stringify(detail)); }
  else console.log('ok - ' + name);
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase162-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || tempDir,
    getVersion: () => '2.19.41-test',
    whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
    on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {}
  },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () {
    this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} };
    this.isMinimized = () => false; this.restore = () => {};
    this.focus = () => {}; this.close = () => {};
  },
  dialog: {
    showMessageBoxSync: () => 1,
    showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 })
  },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} },
  shell: { openPath: async () => '' }
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
require(path.join(REPO, 'index.js'));
whenReadyCallback();
const Database = require('better-sqlite3');
const db = new Database(
  path.join(appData, 'pharmacysystem-training', 'pharmacy.db'));
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) {
    return { success: false,
      message: String(error && error.message ? error.message : error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
let seq = 0;
const key = () => 'p162-' + (++seq);
const manual = (direction, amount, notes, k) =>
  call('treasury:addManual', {
    direction, amount, notes, attempt_key: k || key()
  });
const drawer = () => {
  const row = one(`SELECT COALESCE(SUM(CASE WHEN direction='in'
    THEN amount ELSE -amount END),0) AS net
    FROM cashbox_transactions WHERE source <> 'owner_settlement'`);
  return Math.round(row.net * 100) / 100;
};
const cashboxCount = () =>
  one('SELECT COUNT(*) AS c FROM cashbox_transactions').c;
const eq = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

async function main() {
  const login = await call('auth:login',
    { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, login);
  const start = drawer();
  const r1 = await manual('in', 1000, 'عهدة افتتاح');
  check('manual in 1000 ok', r1.success === true, r1);
  check('drawer +1000', eq(drawer(), start + 1000), drawer());
  const before = cashboxCount();
  const badKey = key();
  const bad = await manual('out', 99999, 'صفر زيادة', badKey);
  check('manual out 99999 rejected', bad.success === false &&
    bad.message.includes('الدرج لا يكفي'), bad);
  check('rejection wrote nothing', cashboxCount() === before &&
    eq(drawer(), start + 1000), drawer());
  const piaster = await manual('out', start + 1000.01, 'قرش زيادة');
  check('one piaster over rejected', piaster.success === false &&
    piaster.message.includes('0.01'), piaster);
  const fixed = await manual('out', 999.99, 'سحب مالك', badKey);
  check('same key corrected succeeds (rejection did not burn it)',
    fixed.success === true, fixed);
  check('drawer start+0.01', eq(drawer(), start + 0.01), drawer());
  const last = await manual('out', start + 0.01, 'آخر قرش');
  check('out to exactly zero allowed', last.success === true, last);
  check('drawer zero', eq(drawer(), 0), drawer());
  const empty = await manual('out', 0.01, 'من فاضي');
  check('any out on empty drawer rejected',
    empty.success === false, empty);
  const bigIn = await manual('in', 5000, 'دخول مال من الخزنة');
  const fullOut = await manual('out', 5000, 'خروج بكامل الدرج');
  check('in then full out ok, ends zero',
    bigIn.success === true && fullOut.success === true &&
    eq(drawer(), 0), drawer());
  console.log('phase162: ' + (checks - failures) + '/' + checks);
  process.exit(failures ? 1 : 0);
}
main();
