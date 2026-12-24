'use strict';

// المرحلة 82 (2.19.13): سطر حركات منفذين آخرين
// بملخص الوردية (جزء المحاسبين 2).

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const REPO = path.resolve(__dirname, '..');
const REPO_DIR = REPO;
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
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase82-'));
const handlers = {};
const ipcMain = {
  handle: (channel, fn) => { handlers[channel] = fn; },
  on: () => {}
};
const dialog = {
  showSaveDialog: async () => ({ canceled: true }),
  showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
  showMessageBox: async () => ({ response: 1 })
};
const app = {
  getPath: () => tempDir, setPath: () => {},
  getVersion: () => '2.14.8-test', isPackaged: true,
  on: () => {}, whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  relaunch: () => {}, quit: () => {}, exit: () => {}
};
const electronStub = {
  app, ipcMain, BrowserWindow: function () {}, dialog,
  Menu: { setApplicationMenu: () => {}, buildFromTemplate: (t) => t },
  shell: {}
};
const originalLoad = module.constructor._load;
module.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
let mainWindow = {
  webContents: { on: () => {}, print: (opts, cb) => cb(true) },
  on: () => {}, loadFile: () => {}, isMinimized: () => false,
  focus: () => {}, close: () => {}
};
let dbClosed = false;
let internalQuit = false;
let exitConfirmed = false;
let rendererCartCount = 0;
const TRAINING_MODE = false;
const REAL_USER_DATA_PATH = tempDir;
const TRAINING_FLAG_PATH = path.join(tempDir, 'training-mode.flag');
const TRAINING_NAME_PATH =
  path.join(tempDir, 'training-pharmacy-name.txt');
const { buildXlsx, parseXlsx } = require(path.join(REPO, 'xlsx.js'));
function sliceBetween(src, a, b) {
  const start = src.indexOf(a);
  if (start < 0) throw new Error('missing slice start: ' + a);
  const end = src.indexOf(b, start + a.length);
  if (end < 0) throw new Error('missing slice end: ' + b);
  return src.slice(start, end);
}
const combined = sliceBetween(
  INDEX_JS, 'const insertCashbox', '// نسخة تلقائية عند بدء التشغيل')
  .replace('path.join(__dirname,', 'path.join(REPO_DIR,');
const __exports = {};
eval(combined +
  '\n;__exports.setUser = (u) => { currentUser = u; };' +
  '\n;__exports.hashPassword = hashPassword;');
const call = (channel, ...args) => handlers[channel](null, ...args);


const cashierId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('cashier82', 'كاشير 82', ?, 'morning')`)
  .run(__exports.hashPassword('pass-82')).lastInsertRowid);
const ownerId = Number(db.prepare(`
  INSERT INTO users (username, display_name, password_hash, role)
  VALUES ('owner82', 'مالك 82', ?, 'owner')`)
  .run(__exports.hashPassword('pass-82')).lastInsertRowid);
__exports.setUser({id:cashierId, username:'cashier82', display_name:'كاشير 82', role:'morning', permissions_override:null, startedAt:new Date().toISOString()});
const from = new Date(Date.now() - 2*86400e3); from.setHours(9,0,0,0);
const to = new Date(from.getTime()+7*3600e3);
const sqlTime=d=>d.toISOString().slice(0,19).replace('T',' ');
const ins=db.prepare(`INSERT INTO cashbox_transactions (direction,source,amount,created_by,created_at) VALUES (?,?,?,?,?)`);
ins.run('in','sale',1000,cashierId,sqlTime(new Date(from.getTime()+3600e3)));
ins.run('out','expense',300,ownerId,sqlTime(new Date(from.getTime()+2*3600e3)));
const summary=call('reports:shiftSummary',{from:from.toISOString(),to:to.toISOString()});
check('own net 1000',summary.expected_drawer_net===1000,JSON.stringify(summary));
check('other net -300',summary.other_executors_net===-300);
check('drawer 700',summary.expected_drawer_total===700);
check('equation closes',summary.opening_counted+summary.expected_drawer_net+summary.other_executors_net+summary.unattributed_chain_net===summary.expected_drawer_total);
const entriesJs=sliceBetween(INDEX_HTML,'function formatReportMoney','// سالب الربح')+sliceBetween(INDEX_HTML,'function formatLocalDateTime','function localDateString')+sliceBetween(INDEX_HTML,'function roleName','const APP_SECTION_IDS')+sliceBetween(INDEX_HTML,'const SHIFT_CASHBOX_LABELS','function fillShiftRows');
eval(entriesJs+';globalThis.shiftSummaryEntries=shiftSummaryEntries;');
const entries=Object.fromEntries(shiftSummaryEntries(summary));
check('screen/print other line',entries['حركات منفذين آخرين']==='-300.00 جنيه',JSON.stringify(entries));
check('drawer line once value',entries['الدرج']==='700.00 جنيه');
// بلا حركة آخر: السطر يختفي
const clean=Object.fromEntries(shiftSummaryEntries({...summary,other_executors_net:0,unattributed_chain_net:0}));
check('zero hides line',!('حركات منفذين آخرين' in clean));

// مثال المحاسب: تقفيل سابق 500 انتهى 08:00، صاحب الوردية
// باع 200 قبل فترة 09:00 و1000 داخلها وآخر صرف 300.
const day2=new Date(from.getTime()+86400e3);
const closeFrom=new Date(day2); closeFrom.setHours(7,0,0,0);
const closeTo=new Date(day2); closeTo.setHours(8,0,0,0);
ins.run('in','sale',500,cashierId,sqlTime(new Date(closeFrom.getTime()+1800e3)));
const closing=call('reports:closeShift',{counted:500,from:closeFrom.toISOString(),to:closeTo.toISOString()});
check('prior closing expected 1200 counted 500',closing.expected===1200,JSON.stringify(closing));
ins.run('in','sale',200,cashierId,sqlTime(new Date(closeTo.getTime()+1800e3)));
const pFrom=new Date(day2); pFrom.setHours(9,0,0,0);
const pTo=new Date(day2); pTo.setHours(16,0,0,0);
ins.run('in','sale',1000,cashierId,sqlTime(new Date(pFrom.getTime()+3600e3)));
ins.run('out','expense',300,ownerId,sqlTime(new Date(pFrom.getTime()+2*3600e3)));
const s2=call('reports:shiftSummary',{from:pFrom.toISOString(),to:pTo.toISOString()});
check('period net 1000 chain target 1200',s2.expected_drawer_net===1000&&s2.target_chain_net===1200,JSON.stringify(s2));
check('drawer 1400 equation',s2.expected_drawer_total===1400&&s2.opening_counted+s2.target_chain_net+s2.other_executors_net+s2.unattributed_chain_net===1400);
const e2=Object.fromEntries(shiftSummaryEntries(s2));
check('chain line shown',e2['صافي صاحب الوردية في سلسلة الدرج']==='1,200.00 جنيه',JSON.stringify(e2));
console.log('phase82 node: '+(checks-failures)+'/'+checks);
process.exit(failures?1:0);
