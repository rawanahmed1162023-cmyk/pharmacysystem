'use strict';
// phase163 تلف المحجور والآجل 2026-12-25
const fs = require('fs');
const os = require('os');
const path = require('path');
const REPO = process.env.BERSHAMA_REPO ||
  path.resolve(__dirname, '..');
let checks = 0, failures = 0;
function check(name, cond, detail) {
  checks++;
  if (!cond) {
    failures++;
    console.log('FAIL: ' + name + (detail ? ' :: ' + detail : ''));
  } else console.log('ok - ' + name);
}
function eq(name, actual, expected) {
  check(name, Math.abs(Number(actual) - Number(expected)) < 0.005,
    'expected ' + expected + ' got ' + actual);
}
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'phase163-'));
const appData = path.join(tempDir, 'appData');
const realUserData = path.join(appData, 'pharmacysystem');
fs.mkdirSync(realUserData, { recursive: true });
fs.writeFileSync(path.join(realUserData, 'training-mode.flag'), '1');
const backupPath = path.join(tempDir, 'journey-backup.db');
const handlers = {};
let whenReadyCallback = null;
const paths = { appData, userData: realUserData };
const electronStub = {
  app: {
    requestSingleInstanceLock: () => true,
    setPath: (n, v) => { paths[n] = v; },
    getPath: (n) => paths[n] || tempDir,
    getVersion: () => '2.19.42-test',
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
    showSaveDialog: async () => ({ canceled: false, filePath: backupPath }),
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
const dbPath = path.join(appData, 'pharmacysystem-training', 'pharmacy.db');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
async function call(channel, ...args) {
  try { return await handlers[channel](null, ...args); }
  catch (error) {
    return { success: false,
      message: String(error && error.message ? error.message : error) };
  }
}
const one = (sql, ...p) => db.prepare(sql).get(...p);
const drawer = () => one(
  "SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount " +
  "ELSE -amount END),0) AS v FROM cashbox_transactions").v;
let seq = 0;
const key = (n) => 'p163-' + n + '-' + (++seq);
const SHIFT = [
  'medicines:view', 'sales:create', 'sales:view', 'sales:return',
  'suppliers:view', 'purchases:create', 'purchases:view',
  'expenses:view', 'customers:view', 'requests:view', 'treasury:manual'
];

async function main(){
 db.exec('DELETE FROM cashbox_transactions; DELETE FROM completed_attempt_requests;');
 const login=await call('auth:login',{username:'demo',password:'demo1234'});
 check('owner login',login.success!==false,JSON.stringify(login));
 const p0=await call('reports:getProfit','all');
 const supplier=await call('suppliers:add',{name:'مورد 163',phone:'0100163',attempt_key:key('sup')});
 const customer=await call('customers:add',{name:'عميل 163',phone:'0101163',attempt_key:key('cust')});
 const med=await call('medicines:add',{name:'دواء 163',barcode:'P163-1',selling_price:50,min_stock:0,attempt_key:key('med')});
 const buy=await call('purchases:complete',{supplierId:supplier.id,items:[{medicineId:med.id,quantity:100,bonusQuantity:10,batchNumber:'B163',expiryDate:'2028-06-01',purchasePrice:37.43,sellingPrice:50}],paidNow:0,paymentMethod:'cash',attempt_key:key('buy')});
 check('purchase bonus',buy.success===true,JSON.stringify(buy));
 eq('stock 110',one('SELECT quantity q FROM batches WHERE medicine_id=?',med.id).q,110);
 eq('due 3743',buy.due,3743);
 const sale=await call('sales:complete',{items:[{id:med.id,quantity:20,unit:'box'}],paidDeferred:1000,customerId:customer.id,attempt_key:key('credit')});
 check('credit sale 20',!!sale.saleId,JSON.stringify(sale));
 eq('drawer zero on credit delivery',drawer(),0);
 let p=await call('reports:getProfit','all');
 eq('sales +1000 delivery day',p.total_sales-p0.total_sales,1000);
 eq('cost 680.55',p.total_cost-p0.total_cost,680.55);
 eq('gross 319.45',p.gross_profit-p0.gross_profit,319.45);
 eq('new deferred 1000',p.new_deferred-p0.new_deferred,1000);
 eq('collections zero before collect',p.collections_total-p0.collections_total,0);
 eq('receivables now +1000',p.receivables_now-p0.receivables_now,1000);
 const collect=await call('customers:recordPayment',{customerId:customer.id,amount:400,paymentMethod:'cash',attempt_key:key('collect')});
 check('collect 400',collect.success===true,JSON.stringify(collect));
 eq('drawer +400 collection day',drawer(),400);
 p=await call('reports:getProfit','all');
 eq('collection not new sales',p.total_sales-p0.total_sales,1000);
 eq('collection not new profit',p.gross_profit-p0.gross_profit,319.45);
 eq('collections total 400',p.collections_total-p0.collections_total,400);
 eq('collections cash 400',p.collections_cash-p0.collections_cash,400);
 eq('receivables now 600',p.receivables_now-p0.receivables_now,600);
 // quarantine remaining 90: no loss yet
 const batch=one('SELECT * FROM batches WHERE medicine_id=?',med.id);
 const recall=await call('batches:recall',{batchId:batch.id,reason:'عطل ثلاجة وشك تلف'});
 check('recall',recall.success===true,JSON.stringify(recall));
 p=await call('reports:getProfit','all');
 eq('quarantine alone no loss',p.inventory_loss-p0.inventory_loss,0);
 eq('quarantine alone net unchanged',p.net_profit-p0.net_profit,319.45);
 // cashier cannot write down
 const cashier=await call('users:create',{username:'cashier163',displayName:'كاشير 163',password:'pass1234',role:'morning'});
 await call('auth:logout'); await call('auth:login',{username:'cashier163',password:'pass1234'});
 const denied=await call('batches:writeDownLoss',{batchId:batch.id,reason:'تلف'});
 check('cashier write-down refused',denied.success===false,JSON.stringify(denied));
 await call('auth:logout'); await call('auth:login',{username:'demo',password:'demo1234'});
 const loss=await call('batches:writeDownLoss',{batchId:batch.id,reason:'تلف مثبت والمورد رفض الاسترداد'});
 check('owner write-down',loss.success===true,JSON.stringify(loss));
 // remaining basis: pool 374300 - cost out 20 boxes. cumulative round(20*374300/110)=68055; remaining 306245
 eq('loss cents 306245',loss.lossCents,306245);
 eq('drawer unchanged by loss',drawer(),400);
 p=await call('reports:getProfit','all');
 eq('loss line 3062.45',p.inventory_loss-p0.inventory_loss,3062.45);
 eq('net after loss',p.net_profit-p0.net_profit,319.45-3062.45);
 const unrecall=await call('batches:unrecall',{batchId:batch.id,reason:'رجوع'});
 check('unrecall after loss refused',unrecall.success===false,JSON.stringify(unrecall));
 const count=await call('inventory:adjust',{batchId:batch.id,countedQuantity:95,reason:'فائض'});
 check('count after loss refused',count.success===false,JSON.stringify(count));
 const pi=one('SELECT id FROM purchase_items WHERE batch_id=?',batch.id);
 const pret=await call('purchases:return',{purchaseId:buy.purchaseId||one('SELECT purchase_id p FROM purchase_items WHERE id=?',pi.id).p,items:[{purchaseItemId:pi.id,quantity:1}],supplierDeduction:0,reason:'تعويض',attempt_key:key('pret')});
 check('purchase return after loss refused',pret.success===false,JSON.stringify(pret));
 const dispose=await call('batches:disposeLoss',{batchId:batch.id,reason:'محضر إعدام 163'});
 check('dispose',dispose.success===true,JSON.stringify(dispose));
 eq('stock zero after disposal',one('SELECT quantity q FROM batches WHERE id=?',batch.id).q,0);
 eq('drawer unchanged by disposal',drawer(),400);
 p=await call('reports:getProfit','all');
 eq('no second loss at disposal',p.inventory_loss-p0.inventory_loss,3062.45);
 eq('net unchanged at disposal',p.net_profit-p0.net_profit,319.45-3062.45);
 const dispose2=await call('batches:disposeLoss',{batchId:batch.id,reason:'تاني'});
 check('second disposal refused',dispose2.success===false,JSON.stringify(dispose2));

 // إلغاء تاريخي عبر فترتين (بوابة المحاسب): تحصيل أمس
 // كاش400 وكارت200 يُلغى اليوم — أمس +600، اليوم -600،
 // كل الفترات يرجع لتحصيل400 الأول بس، بلا عد مزدوج.
 const histCash=await call('customers:recordPayment',{customerId:customer.id,amount:400,paymentMethod:'cash',attempt_key:key('hist-cash')});
 const histCard=await call('customers:recordPayment',{customerId:customer.id,amount:200,paymentMethod:'card',attempt_key:key('hist-card')});
 check('historical collections recorded',histCash.success===true&&histCard.success===true,JSON.stringify([histCash,histCard]));
 const yest=new Date(Date.now()-86400000);
 const yestText=yest.toISOString().slice(0,19).replace('T',' ');
 db.prepare('UPDATE customer_payments SET created_at=? WHERE id IN (?,?)').run(yestText,histCash.id||histCash.paymentId,histCard.id||histCard.paymentId);
 const delCash=await call('customers:deletePayment',{paymentId:histCash.id||histCash.paymentId,reason:'تحصيل مكرر تاريخي 163'});
 const delCard=await call('customers:deletePayment',{paymentId:histCard.id||histCard.paymentId,reason:'تحصيل كارت مكرر تاريخي 163'});
 check('historical reversals',delCash.success===true&&delCard.success===true,JSON.stringify([delCash,delCard]));
 const fmt=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
 const yReport=await call('reports:getProfit',{from:fmt(yest),to:fmt(yest)});
 const tReport=await call('reports:getProfit','today');
 eq('yesterday collections +600 once',yReport.collections_total,600);
 eq('yesterday cash collections 400',yReport.collections_cash,400);
 eq('today collections net -200 (400 first -600 reversal)',tReport.collections_total,-200);
 eq('today cash collections 0 (400-400)',tReport.collections_cash,0);
 p=await call('reports:getProfit','all');
 eq('all periods collections back to 400',p.collections_total-p0.collections_total,400);
 eq('receivables back to 600 after reversal',p.receivables_now-p0.receivables_now,600);
 console.log('phase163: '+(checks-failures)+'/'+checks);
 process.exit(failures?1:0);
}
main();
