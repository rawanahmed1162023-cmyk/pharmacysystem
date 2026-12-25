'use strict';
// المرحلة 158: أول ساعة عند عميل جديد (جولة 2026-12-24 22:12)
// عيب قاتل: دوال إقلاع قبل whenReady تنادي دوال داخلها
// فانهار الإقلاع الثاني ولم تُكتب علامة الإصدار. + تساوي
// أسرار، لصق مفتاح بفواصل، هاتف حر، خطوة نسخة خارجية،
// إفصاح كلمة مالك الاستعادة، ومؤشر مستحق الافتتاحي.
const fs = require('fs'); const os = require('os');
const path = require('path'); const { spawnSync } = require('child_process');
const REPO = process.env.BERSHAMA_REPO || path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) { checks++;
  if (!cond) { failures++; console.log('FAIL: ' + name + ' :: ' + JSON.stringify(detail)); }
  else console.log('ok - ' + name); }

// إقلاعان كاملان خارج التدريب في عمليتين منفصلتين
const bootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase158-boot-'));
const child = path.join(bootDir, 'boot.js');
fs.writeFileSync(child, `
const path=require('path');const REPO=${JSON.stringify(REPO)};
const appData=${JSON.stringify(bootDir)};const userData=path.join(appData,'ud');
require('fs').mkdirSync(userData,{recursive:true});
let cb=null;const handlers={};
const stub={app:{requestSingleInstanceLock:()=>true,setPath:()=>{},
getPath:(n)=>n==='userData'?userData:appData,getVersion:()=>'2.19.39-test',
whenReady:()=>({then:(f)=>{cb=f;}}),on:()=>{},quit:()=>{},exit:()=>{},relaunch:()=>{}},
ipcMain:{handle:(c,f)=>{handlers[c]=f;},on:()=>{}},
BrowserWindow:function(){this.on=()=>{};this.loadFile=()=>{};
this.webContents={on:()=>{}};this.isMinimized=()=>false;this.restore=()=>{};
this.focus=()=>{};this.close=()=>{};},
dialog:{showMessageBoxSync:()=>0,showOpenDialogSync:()=>null,
showOpenDialog:async()=>({canceled:true,filePaths:[]}),
showSaveDialog:async()=>({canceled:true}),showMessageBox:async()=>({response:0})},
Menu:{buildFromTemplate:(t)=>t,setApplicationMenu:()=>{}},shell:{openPath:async()=>''}};
const orig=module.constructor._load;
module.constructor._load=function(r){if(r==='electron')return stub;
return orig.apply(this,arguments);};
require(path.join(REPO,'index.js'));cb();
console.log('HANDLERS='+Object.keys(handlers).length);`);
const boot1 = spawnSync(process.execPath, [child], { encoding: 'utf8', timeout: 60000 });
check('first boot outside training succeeds',
  boot1.status === 0 && /HANDLERS=[1-9]/.test(boot1.stdout), boot1.stderr.slice(-400));
const marker = path.join(bootDir, 'ud', 'last-opened-version.txt');
check('version marker written on first boot',
  fs.existsSync(marker) && fs.readFileSync(marker, 'utf8').includes('2.19.39'), marker);
const boot2 = spawnSync(process.execPath, [child], { encoding: 'utf8', timeout: 60000 });
check('second boot outside training succeeds (was fatal crash)',
  boot2.status === 0 && /HANDLERS=[1-9]/.test(boot2.stdout) &&
  !/is not defined/.test(boot2.stderr), boot2.stderr.slice(-400));

// فحوص ثابتة للأسطح
const idx = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
check('license/recovery strip inner whitespace',
  (idx.match(/replace\(\/\\s\+\/g, ''\)/g) || []).length >= 2);
check('restore disclosure warns owner password differs',
  idx.includes('كلمة مرور المالك في النسخة مختلفة عن الحالية'));
check('guide backup step requires external destination',
  idx.includes("details LIKE '%وجهة خارجية على قرص مختلف%'"));
check('opening due live shows no supplier due recorded',
  html.includes('لا مستحق يُسجَّل هنا'));
check('security recovery has confirm field wired',
  html.includes('securityConfirmPassword') &&
  html.includes("getElementById('securityConfirmPassword').value"));

// معالجات حقيقية في وضع التدريب
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase158-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const handlers = {}; let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = { app: {
  requestSingleInstanceLock: () => true,
  setPath: (n, v) => { paths[n] = v; },
  getPath: (n) => paths[n] || tempDir, getVersion: () => '2.19.39-test',
  whenReady: () => ({ then: (cb) => { whenReadyCallback = cb; } }),
  on: () => {}, quit: () => {}, exit: () => {}, relaunch: () => {} },
  ipcMain: { handle: (c, fn) => { handlers[c] = fn; }, on: () => {} },
  BrowserWindow: function () { this.on = () => {}; this.loadFile = () => {};
    this.webContents = { on: () => {} }; this.isMinimized = () => false;
    this.restore = () => {}; this.focus = () => {}; this.close = () => {}; },
  dialog: { showMessageBoxSync: () => 1, showOpenDialogSync: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBox: async () => ({ response: 1 }) },
  Menu: { buildFromTemplate: (t) => t, setApplicationMenu: () => {} },
  shell: { openPath: async () => '' } };
const originalLoad = module.constructor._load;
module.constructor._load = function (request) {
  if (request === 'electron') return electronStub;
  return originalLoad.apply(this, arguments); };
require(path.join(REPO, 'index.js')); whenReadyCallback();
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (e) { return { success: false, message: String(e && e.message || e) }; } }

async function main() {
  const login = await call('auth:login', { username: 'demo', password: 'demo1234' });
  check('owner login', login.success !== false, login);
  await call('auth:changePassword',
    { currentPassword: 'demo1234', newPassword: 'OwnerPass158!' });
  const samePw = await call('users:create', { username: 'cash158a',
    displayName: 'كاشير 158', password: 'OwnerPass158!', role: 'morning' });
  check('cashier password = owner password refused',
    samePw.success === false && /كلمة مرور المالك/.test(samePw.message || ''), samePw);
  const okUser = await call('users:create', { username: 'cash158b',
    displayName: 'كاشير 158ب', password: 'CashPass158!', role: 'evening' });
  check('cashier with distinct password created', okUser.success === true, okUser);
  const resetSame = await call('users:resetPassword',
    { id: okUser.id, newPassword: 'OwnerPass158!' });
  check('reset cashier to owner password refused', resetSame.success === false, resetSame);
  const ansPw = await call('auth:setSecurityQuestion', {
    currentPassword: 'OwnerPass158!', securityQuestion: 'أجمل صيدلية فين؟',
    securityAnswer: 'OwnerPass158!' });
  check('security answer = password refused', ansPw.success === false, ansPw);
  const ansUser = await call('auth:setSecurityQuestion', {
    currentPassword: 'OwnerPass158!', securityQuestion: 'أجمل صيدلية فين؟',
    securityAnswer: 'demo' });
  check('security answer = username refused', ansUser.success === false, ansUser);
  const badPhone = await call('settings:update',
    { pharmacy_name: 'صيدلية 158', pharmacy_phone: 'اتصل بينا في أي وقت' });
  check('free-text pharmacy phone refused', badPhone.success === false, badPhone);
  const goodPhone = await call('settings:update',
    { pharmacy_name: 'صيدلية 158', pharmacy_phone: '040-1234567' });
  check('landline phone accepted', goodPhone.success !== false, goodPhone);
  const guide = await call('guide:getStatus');
  check('guide pharmacy step done with name+phone', guide.pharmacy === true, guide);
  check('guide backup step not done without external backup',
    guide.backup === false, guide);
  console.log(`phase158: ${checks - failures}/${checks} passed`);
  process.exit(failures ? 1 : 0);
}
main();
