'use strict';

// =============================================================
// محاكاة شغل 5 سنوات للبيع بالبرشامة (الإصدار 2.4.0 — بأمر
// المالك 2026-12-08): تشغيل صيدلية افتراضي 1825 يومًا بالـ
// Handlers الحقيقية من index.js، ونموذج مستقل تمامًا (قروش
// صحيحة) يتنبأ بكل عملية ويقارن حالة القاعدة بعدها مباشرة،
// وتدقيق شامل كل 30 يومًا:
//
//   * منطق الأرقام: أسعار مشتقة (علبة ← شريط ← برشامة) بلقطات
//     مطابقة للنموذج، وتكاليف دفعات الفرط تراكمية تُغلق على
//     تكلفة علبتها بالضبط عند نفادها.
//   * سلامة البيانات: حفظ المخزون بأصغر وحدة لكل دواء
//     (مشتريات = مقفل + مفتوح + صافي مباع − تسويات الجرد)،
//     اكتمال تخصيصات كل بند بيع، ومسح كسور دون القرش في كل
//     الأعمدة المالية.
//   * الخزينة وأرصدة العملاء بالقرش ضد النموذج.
//
// العمليات: مشتريات، مبيعات مختلطة الوحدات (علب/شرائط/
// برشامات، بخصم مبلغ ونسبة ودفع مقسّم وآجل — لا تُرجَع)،
// مرتجعات على مبيعات نقدية بلا خصم (جزئية وكاملة وعابرة
// للدفعات)، جرد تشغيلات ودفعات مفتوحة، تغييرات أسعار،
// ومحاولات تغيير تعريف (تُرفض مع رصيد مفتوح وتُقبل بعده).
// بذرة عشوائية ثابتة (mulberry32) لإعادة الإنتاج.
// =============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '..', '..');
const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');
const HTML = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');

let checks = 0;
let failures = 0;
const failSamples = [];

function check(name, condition, detail) {
  checks++;
  if (!condition) {
    failures++;
    if (failSamples.length < 25) {
      failSamples.push(name + (detail !== undefined ? ' :: ' + detail : ''));
    }
  }
}

function eq(name, actual, expected) {
  check(name, Number(actual) === Number(expected),
    'expected ' + expected + ' got ' + actual);
}

// --- RNG (mulberry32, fixed seed) ------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(0x7AB1E7);
const ri = (n) => Math.floor(rand() * n);
const pick = (arr) => arr[ri(arr.length)];

// --- Electron stub + real handlers (same slicing as phase22) --
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aging-tab-'));
const handlers = {};
const electronStub = {
  app: { getPath: () => tempDir, getVersion: () => '2.4.0-sim' },
  ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
  BrowserWindow: function () {},
  dialog: {
    showSaveDialog: async () => ({ canceled: false, filePath: path.join(tempDir, 'x.xlsx') }),
    showOpenDialog: async () => ({ canceled: false, filePaths: [tempDir] })
  },
  shell: {}
};
const moduleAny = module;
const originalLoad = moduleAny.constructor._load;
moduleAny.constructor._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};
const db = require(path.join(REPO, 'database.js'));
const ownerUser = { id: 1, username: 'owner', display_name: 'المالك', role: 'owner' };
let currentUser = ownerUser;
const mainWindow = null;
const app = electronStub.app;
const dialog = electronStub.dialog;
const ipcMain = electronStub.ipcMain;
function requirePermission() { return ownerUser; }

async function call(channel, ...args) {
  try {
    return await handlers[channel](null, ...args);
  } catch (error) {
    return { success: false, message: String(error && error.message ? error.message : error) };
  }
}

function sliceBetween(a, b) {
  const start = INDEX_JS.indexOf(a);
  const end = INDEX_JS.indexOf(b, start + a.length);
  if (start < 0 || end < 0) throw new Error('slice failed: ' + a);
  return INDEX_JS.slice(start, end);
}
// v2.6.0: handlers now call assertWritable() (read-only license
// mode gate). The simulation always runs fully licensed, so the
// gate is a no-op here — same stub as phase22/phase24 drivers.
function assertWritable() {}

const combined =
  sliceBetween('const insertCashbox', '// ===== المرحلة 3أ') +
  sliceBetween('const insertAudit', 'function validateUserFields') +
  sliceBetween('function validateStripDefinition', 'function importMedicineRows') +
  sliceBetween('function periodFilter', 'function isValidFutureExpiryDate') +
  sliceBetween('function isValidFutureExpiryDate', "ipcMain.handle('purchases:complete'") +
  sliceBetween('const BACKUP_CORE_TABLES', "ipcMain.handle('data:exportAll'") +
  sliceBetween("ipcMain.handle('medicines:getAll'", "ipcMain.handle('medicines:import'") +
  sliceBetween("ipcMain.handle('purchases:complete'", "ipcMain.handle('purchases:return'") +
  sliceBetween("ipcMain.handle('sales:complete'", "ipcMain.handle('sales:return'") +
  sliceBetween("ipcMain.handle('sales:return'", "ipcMain.handle('sales:getAll'") +
  // v2.7.1: slice starts at the payment-method labels const
  // that now precedes the recordPayment handler.
  sliceBetween('const CUSTOMER_PAYMENT_METHOD_LABELS', "ipcMain.handle('customers:deletePayment'") +
  sliceBetween("ipcMain.handle('reports:getProfit'", "ipcMain.handle('reports:shiftSummary'") +
  sliceBetween('function applyOpenedStockCount', "ipcMain.handle('batches:update'") +
  sliceBetween("ipcMain.handle('data:exportAll'", "ipcMain.handle('backup:createManual'");
const exported = {};
const __exports = exported;
eval(combined + '\n;__exports.inspectDatabaseFile = inspectDatabaseFile;');

const pctMatch = HTML.match(/function percentDiscountCents[\s\S]*?\n\}/);
const percentDiscountCents = eval('(' + pctMatch[0] + ')');

// --- Model ------------------------------------------------------
// Per medicine: def {spb, tpb|null, priceCents}, batches: Map id ->
// {qty, costCents(unit), expiry}, lots: array in FEFO order of
// {id, total, remaining, boxCostCents, costOutCents, tps|null,
//   expiry, sourceBatchId}, purchasedUnits, countDeltaUnits.
// Global: drawerCents, customers: Map id -> balanceCents.
const C = (v) => Math.round(v * 100);
function derivedStripC(priceCents, spb) {
  if (!spb || priceCents <= 0) return 0;
  const step = spb * 50;
  return Math.floor((priceCents + step - 1) / step) * 50;
}
function derivedTabletC(stripCents, tps) {
  if (stripCents <= 0 || !tps) return 0;
  const step = tps * 50;
  return Math.floor((stripCents + step - 1) / step) * 50;
}
function cumC(boxCostCents, total, out) {
  if (boxCostCents <= 50000000) {
    return Math.floor((2 * out * boxCostCents + total) / (2 * total));
  }
  return Math.round(out * boxCostCents / total);
}

const meds = new Map();
let drawerCents = 0;
const customers = new Map();
const returnable = []; // {saleId, lines: [{saleItemId, unit, qtyLeft, unitPriceCents, medId}]}

function medUnitsPerBox(m) { return m.def.tpb || m.def.spb || 1; }
function medUnitsPerStrip(m) { return m.def.tpb ? m.def.tpb / m.def.spb : 1; }

function modelAvailableUnits(m) {
  let sealed = 0;
  for (const b of m.batches.values()) sealed += b.qty;
  let opened = 0;
  for (const l of m.lots) opened += l.remaining;
  if (!m.def.spb) return sealed;
  return sealed * medUnitsPerBox(m) + opened;
}

// Model a sale in the production engine's exact shape; returns
// {ok} or {ok:false}; on ok also returns expected line set.
function modelSale(items) {
  // group by medicine
  const groups = new Map();
  for (const it of items) {
    if (!groups.has(it.id)) groups.set(it.id, { box: 0, strip: 0, tablet: 0 });
    const g = groups.get(it.id);
    g[it.unit === 'strip' ? 'strip' : it.unit === 'tablet' ? 'tablet' : 'box'] += it.quantity;
  }
  const plan = [];
  for (const [medId, g] of groups) {
    const m = meds.get(medId);
    if (!m || m.archived) return { ok: false };
    if ((g.strip > 0 || g.tablet > 0) && !m.def.spb) return { ok: false };
    if (g.tablet > 0 && !m.def.tpb) return { ok: false };
    if (!m.def.spb) {
      let sealed = 0;
      for (const b of m.batches.values()) sealed += b.qty;
      if (sealed < g.box) return { ok: false };
      plan.push({ m, kind: 'plain', boxQty: g.box });
      continue;
    }
    const upb = medUnitsPerBox(m);
    const ups = medUnitsPerStrip(m);
    const demand = g.box * upb + g.strip * ups + g.tablet;
    if (modelAvailableUnits(m) < demand) return { ok: false };
    const stripC = (Math.floor(demand % upb / ups) > 0 || demand % ups > 0 || (demand % upb) % ups > 0)
      ? derivedStripC(m.def.priceCents, m.def.spb) : 0;
    const remUnits = demand % upb;
    const remStrips = Math.floor(remUnits / ups);
    const remTablets = remUnits % ups;
    const needStripPrice = remStrips > 0 || remTablets > 0;
    const stripPriceC = needStripPrice ? derivedStripC(m.def.priceCents, m.def.spb) : 0;
    if (needStripPrice && stripPriceC <= 0) return { ok: false };
    const tabletPriceC = remTablets > 0 ? derivedTabletC(stripPriceC, ups) : 0;
    if (remTablets > 0 && tabletPriceC <= 0) return { ok: false };
    plan.push({
      m, kind: 'general', demand, upb, ups,
      totalBoxes: Math.floor(demand / upb), remStrips, remTablets,
      stripPriceC, tabletPriceC
    });
  }
  return { ok: true, plan };
}

function modelApplySale(plan) {
  const lines = [];
  for (const p of plan) {
    const m = p.m;
    const sortedBatches = () => [...m.batches.entries()]
      .filter(([, b]) => b.qty > 0)
      .sort((a, b) => a[1].expiry < b[1].expiry ? -1 : a[1].expiry > b[1].expiry ? 1 : a[0] - b[0]);
    if (p.kind === 'plain') {
      let need = p.boxQty;
      let costC = 0;
      const allocs = [];
      for (const [batchId, b] of sortedBatches()) {
        if (need === 0) break;
        const take = Math.min(b.qty, need);
        b.qty -= take; costC += take * b.costCents; need -= take;
        allocs.push({ kind: 'batch', batchId, qty: take, unitCostC: b.costCents, returnedQty: 0 });
      }
      lines.push({ medId: m.id, unit: 0, qty: p.boxQty, priceC: m.def.priceCents, costC, allocs, returnedQty: 0 });
      continue;
    }
    const upb = p.upb, ups = p.ups;
    const consume = (units, sink) => {
      let need = units, cost = 0;
      while (need > 0) {
        let lot = m.lots.find(l => l.remaining > 0);
        if (!lot) {
          const entry = sortedBatches()[0];
          if (!entry) throw new Error('model: no batch to open');
          const [batchId, b] = entry;
          b.qty -= 1;
          lot = {
            id: null, total: upb, remaining: upb,
            boxCostCents: b.costCents, costOutCents: 0,
            tps: m.def.tpb ? ups : null, expiry: b.expiry,
            sourceBatchId: batchId,
            creationSeq: (m.nextLotSeq = (m.nextLotSeq || 0) + 1)
          };
          (m.lotsByCreation = m.lotsByCreation || []).push(lot);
          const at = m.lots.findIndex(l => l.expiry > lot.expiry);
          if (at === -1) m.lots.push(lot); else m.lots.splice(at, 0, lot);
        }
        const take = Math.min(lot.remaining, need);
        const outBefore = lot.total - lot.remaining;
        const cc = cumC(lot.boxCostCents, lot.total, outBefore + take) - lot.costOutCents;
        lot.remaining -= take; lot.costOutCents += cc; cost += cc; need -= take;
        sink.push({ kind: 'opened', lot, qty: take, costC: cc, spb: m.def.spb, tps: lot.tps, returnedQty: 0, returnedCostC: 0 });
      }
      return cost;
    };
    let tabletCost = 0, stripCost = 0;
    const tabletAllocs = [], stripAllocs = [], boxOpenedAllocs = [];
    if (p.remTablets > 0) tabletCost = consume(p.remTablets, tabletAllocs);
    if (p.remStrips > 0) stripCost = consume(p.remStrips * ups, stripAllocs);
    let boxesLeft = p.totalBoxes;
    let boxBatchCost = 0;
    const boxBatchAllocs = [];
    for (const [batchId, b] of sortedBatches()) {
      if (boxesLeft === 0) break;
      const take = Math.min(b.qty, boxesLeft);
      b.qty -= take; boxBatchCost += take * b.costCents; boxesLeft -= take;
      boxBatchAllocs.push({ kind: 'batch', batchId, qty: take, unitCostC: b.costCents, returnedQty: 0 });
    }
    let boxOpenedCost = 0;
    while (boxesLeft > 0) { boxOpenedCost += consume(upb, boxOpenedAllocs); boxesLeft -= 1; }
    if (p.totalBoxes > 0) {
      lines.push({ medId: m.id, unit: 0, qty: p.totalBoxes, priceC: m.def.priceCents, costC: boxBatchCost + boxOpenedCost, allocs: [...boxBatchAllocs, ...boxOpenedAllocs], returnedQty: 0 });
    }
    if (p.remStrips > 0) {
      lines.push({ medId: m.id, unit: 1, qty: p.remStrips, priceC: p.stripPriceC, costC: stripCost, allocs: stripAllocs, returnedQty: 0 });
    }
    if (p.remTablets > 0) {
      lines.push({ medId: m.id, unit: 2, qty: p.remTablets, priceC: p.tabletPriceC, costC: tabletCost, allocs: tabletAllocs, returnedQty: 0 });
    }
  }
  return lines;
}

// Model a cash-only, no-discount return of `qty` units of a
// model line; mirrors the production native-unit restore walk.
function modelApplyReturn(line, qty) {
  const m = meds.get(line.medId);
  let remaining = qty;
  // batch allocations first (box lines)
  for (const a of line.allocs) {
    if (remaining === 0) break;
    if (a.kind !== 'batch') continue;
    const can = Math.min(a.qty - a.returnedQty, remaining);
    if (can <= 0) continue;
    a.returnedQty += can;
    m.batches.get(a.batchId).qty += can;
    remaining -= can;
  }
  const openedAllocs = line.allocs.filter(a => a.kind === 'opened');
  const tps0 = openedAllocs.length ? (openedAllocs[0].tps || 1) : 1;
  const spb0 = openedAllocs.length ? openedAllocs[0].spb : 1;
  let budget = line.unit === 2 ? qty
    : line.unit === 1 ? qty * tps0
    : remaining * spb0 * tps0;
  let restoredNative = 0;
  for (const a of openedAllocs) {
    if (budget === 0) break;
    const ret = Math.min(a.qty - a.returnedQty, budget);
    if (ret <= 0) continue;
    const allocCostC = a.costC;
    const cumAfter = Math.floor((2 * (a.returnedQty + ret) * allocCostC + a.qty) / (2 * a.qty));
    const retCost = cumAfter - a.returnedCostC;
    a.returnedQty += ret; a.returnedCostC += retCost;
    a.lot.remaining += ret; a.lot.costOutCents -= retCost;
    budget -= ret; restoredNative += ret;
  }
  if (budget !== 0) throw new Error('model: return could not distribute');
  line.returnedQty += qty;
  return restoredNative;
}

// --- Setup -------------------------------------------------------
db.prepare(
  'INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, ?)'
).run('owner', 'المالك', 'scrypt:aa:bb', 'owner');
db.prepare('INSERT INTO suppliers (name) VALUES (?)').run('مورد المحاكاة');
const supplierId = 1;
for (const name of ['عميل أ', 'عميل ب', 'عميل ج']) {
  const r = db.prepare('INSERT INTO customers (name, phone) VALUES (?, ?)').run(name, '0100000000' + customers.size);
  customers.set(Number(r.lastInsertRowid), 0);
}
const customerIds = [...customers.keys()];

const CATALOG = [
  { name: 'SimTabA', price: 10.00, spb: 3, tpb: 30, buy: 6.00 },
  { name: 'SimTabB', price: 10.00, spb: 3, tpb: 3, buy: 6.00 },
  { name: 'SimTabC', price: 30.00, spb: 2, tpb: 20, buy: 18.00 },
  { name: 'SimTabD', price: 9.30, spb: 3, tpb: 12, buy: 5.10 },
  { name: 'SimTabE', price: 25.50, spb: 5, tpb: 50, buy: 15.25 },
  { name: 'SimTabF', price: 7.25, spb: 4, tpb: 8, buy: 4.40 },
  { name: 'SimStripA', price: 33.00, spb: 3, tpb: null, buy: 30.00 },
  { name: 'SimStripB', price: 12.75, spb: 6, tpb: null, buy: 9.60 },
  { name: 'SimPlainA', price: 50.00, spb: null, tpb: null, buy: 20.00 },
  { name: 'SimPlainB', price: 3.35, spb: null, tpb: null, buy: 1.05 }
];
const EXPIRIES = ['2027-06-01', '2027-09-01', '2028-03-01', '2028-11-01', '2029-05-01', '2030-01-01', '2031-07-01', '2033-02-01'];

async function setupCatalog() {
  for (const c of CATALOG) {
    const payload = { name: c.name, selling_price: c.price, min_stock: 0 };
    if (c.spb) payload.strips_per_box = c.spb;
    if (c.tpb) payload.tablets_per_box = c.tpb;
    const res = await call('medicines:add', payload);
    if (!Number.isInteger(res.id)) throw new Error('catalog setup failed: ' + JSON.stringify(res));
    meds.set(res.id, {
      id: res.id, name: c.name,
      def: { spb: c.spb, tpb: c.tpb, priceCents: C(c.price) },
      batches: new Map(), lots: [], purchasedUnits: 0, countDeltaUnits: 0,
      openedUnreturned: 0,
      buyCents: C(c.buy), archived: false
    });
  }
}

function compareMedicine(m, tag) {
  const dbBatches = db.prepare('SELECT id, quantity FROM batches WHERE medicine_id = ?').all(m.id);
  eq(tag + ': batch count ' + m.name, dbBatches.length, m.batches.size);
  for (const b of dbBatches) {
    const mb = m.batches.get(b.id);
    check(tag + ': batch known ' + m.name, !!mb, 'batch ' + b.id);
    if (mb) eq(tag + ': batch qty ' + m.name + '#' + b.id, b.quantity, mb.qty);
  }
  const dbLots = db.prepare(
    'SELECT id, source_batch_id, expiry_date, strips_total, strips_remaining, box_cost_cents, cost_out_cents, tablets_per_strip FROM opened_stock WHERE medicine_id = ? ORDER BY id'
  ).all(m.id);
  const byCreation = (m.lotsByCreation || []).slice().sort((a, b) => a.creationSeq - b.creationSeq);
  eq(tag + ': lot count ' + m.name, dbLots.length, byCreation.length);
  m.lotByDbId = new Map();
  dbLots.forEach((dbLot, i) => {
    const ml = byCreation[i];
    if (!ml) return;
    m.lotByDbId.set(dbLot.id, ml);
    const same =
      dbLot.source_batch_id === ml.sourceBatchId &&
      dbLot.expiry_date === ml.expiry &&
      dbLot.strips_total === ml.total &&
      dbLot.strips_remaining === ml.remaining &&
      dbLot.box_cost_cents === ml.boxCostCents &&
      dbLot.cost_out_cents === ml.costOutCents &&
      (dbLot.tablets_per_strip || 0) === (ml.tps || 0);
    check(tag + ': lot #' + dbLot.id + ' matches model ' + m.name, same,
      'db=[' + [dbLot.source_batch_id, dbLot.expiry_date, dbLot.strips_total, dbLot.strips_remaining, dbLot.box_cost_cents, dbLot.cost_out_cents, dbLot.tablets_per_strip || 0].join('|') +
      '] model=[' + [ml.sourceBatchId, ml.expiry, ml.total, ml.remaining, ml.boxCostCents, ml.costOutCents, ml.tps || 0].join('|') + ']');
  });
}

function monthlyAudit(month) {
  const tag = 'M' + month;
  for (const m of meds.values()) compareMedicine(m, tag);
  // drawer
  const drawerRow = db.prepare(
    "SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0) AS bal FROM cashbox_transactions"
  ).get();
  eq(tag + ': drawer balance', C(drawerRow.bal), drawerCents);
  // customer balances: deferred sales - payments (returns here are cash-only)
  for (const [cid, bal] of customers) {
    const row = db.prepare(`
      SELECT
        (SELECT COALESCE(SUM(deferred_amount), 0) FROM sales WHERE customer_id = ?) -
        (SELECT COALESCE(SUM(amount), 0) FROM customer_payments WHERE customer_id = ?) AS bal
    `).get(cid, cid);
    eq(tag + ': customer balance ' + cid, C(row.bal), bal);
  }
  // lot bounds + cost closing
  const lots = db.prepare('SELECT * FROM opened_stock').all();
  for (const l of lots) {
    check(tag + ': lot bounds', l.strips_remaining >= 0 && l.strips_remaining <= l.strips_total, 'lot ' + l.id);
    check(tag + ': lot cost bounds', l.cost_out_cents >= 0 && l.cost_out_cents <= l.box_cost_cents, 'lot ' + l.id);
    if (l.strips_remaining === 0) {
      eq(tag + ': empty lot cost closed exactly', l.cost_out_cents, l.box_cost_cents);
    }
  }
  // allocation completeness for every sale item
  const items = db.prepare('SELECT id, unit, quantity FROM sale_items').all();
  const allocStmt = db.prepare('SELECT COALESCE(SUM(quantity), 0) AS q FROM sale_item_batches WHERE sale_item_id = ?');
  const openedStmt = db.prepare('SELECT quantity, strips_per_box, tablets_per_strip FROM sale_item_opened WHERE sale_item_id = ?');
  for (const it of items) {
    const bq = allocStmt.get(it.id).q;
    const oa = openedStmt.all(it.id);
    let ok;
    if (it.unit === 2) {
      ok = bq === 0 && oa.reduce((s2, a) => s2 + a.quantity, 0) === it.quantity;
    } else if (it.unit === 1) {
      const tps = oa.length ? (oa[0].tablets_per_strip || 1) : 1;
      ok = bq === 0 && oa.reduce((s2, a) => s2 + a.quantity, 0) === it.quantity * tps;
    } else {
      const spb = oa.length ? oa[0].strips_per_box : 1;
      const tps = oa.length ? (oa[0].tablets_per_strip || 1) : 1;
      ok = oa.reduce((s2, a) => s2 + a.quantity, 0) % (spb * tps) === 0 &&
        bq + oa.reduce((s2, a) => s2 + a.quantity, 0) / (spb * tps) === it.quantity;
    }
    check(tag + ': allocation completeness item ' + it.id, ok,
      'unit=' + it.unit + ' qty=' + it.quantity + ' batchAlloc=' + bq +
      ' opened=' + JSON.stringify(oa));
  }
  // sub-cent scan over money columns
  const moneyCols = [
    ['sales', 'total'], ['sales', 'discount'], ['sales', 'paid_cash'], ['sales', 'paid_card'], ['sales', 'deferred_amount'],
    ['sale_items', 'unit_price'], ['sale_items', 'line_total'],
    ['sale_item_opened', 'total_cost'], ['sale_item_batches', 'unit_cost'],
    ['batches', 'purchase_price'], ['purchases', 'total'], ['purchase_items', 'purchase_price'],
    ['sale_returns', 'total_refund'], ['sale_return_items', 'line_total'],
    ['customer_payments', 'amount'], ['cashbox_transactions', 'amount']
  ];
  for (const [table, col] of moneyCols) {
    const row = db.prepare(
      'SELECT COUNT(*) AS c FROM ' + table + ' WHERE ' + col + ' IS NOT NULL AND ABS(' + col + ' * 100 - ROUND(' + col + ' * 100)) > 0.0001'
    ).get();
    eq(tag + ': no sub-cent dust in ' + table + '.' + col, row.c, 0);
  }
  const neg = db.prepare('SELECT COUNT(*) AS c FROM batches WHERE quantity < 0').get();
  eq(tag + ': no negative batch stock', neg.c, 0);
}

// --- Operations ---------------------------------------------------
let batchSeq = 0;
async function doPurchase(m, boxes) {
  batchSeq++;
  const expiry = pick(EXPIRIES);
  const buyPrice = m.buyCents / 100;
  const res = await call('purchases:complete', {
    supplierId,
    items: [{
      medicineId: m.id, batchNumber: 'SIM-' + batchSeq, quantity: boxes,
      purchasePrice: buyPrice, sellingPrice: m.def.priceCents / 100, expiryDate: expiry
    }]
  });
  check('purchase succeeds ' + m.name, Number.isInteger(res.purchaseId), JSON.stringify(res).slice(0, 160));
  if (!Number.isInteger(res.purchaseId)) return;
  const batchRow = db.prepare('SELECT id FROM batches WHERE medicine_id = ? AND batch_number = ?').get(m.id, 'SIM-' + batchSeq);
  m.batches.set(batchRow.id, { qty: boxes, costCents: m.buyCents, expiry });
  m.purchasedUnits += boxes * (m.def.spb ? medUnitsPerBox(m) : 1);
  drawerCents -= boxes * m.buyCents;
  compareMedicine(m, 'purchase');
}

async function doSale(day) {
  const chosen = [];
  const nItems = 1 + ri(3);
  const usedIds = new Set();
  for (let i = 0; i < nItems; i++) {
    const m = pick([...meds.values()]);
    if (usedIds.has(m.id)) continue;
    usedIds.add(m.id);
    const units = ['box'];
    if (m.def.spb) units.push('strip');
    if (m.def.tpb) units.push('tablet', 'tablet');
    const unit = pick(units);
    const qty = unit === 'tablet' ? 1 + ri(40) : unit === 'strip' ? 1 + ri(8) : 1 + ri(3);
    chosen.push({ id: m.id, quantity: qty, unit });
  }
  if (chosen.length === 0) return;
  const prediction = modelSale(chosen);
  let modelLines = null;
  let subtotalC = 0;
  if (prediction.ok) {
    modelLines = modelApplySale(prediction.plan);
    subtotalC = modelLines.reduce((s2, l) => s2 + l.priceC * l.qty, 0);
  }
  // ~30% of sales are "fancy": discount (amount or percent) and/or
  // split payments and/or deferred — never returned in this sim
  // (split-refund math is proven by phase14/16 and the mirrored
  // 5-year logic sim; this sim's focus is units/stock/cost).
  const fancy = prediction.ok && subtotalC > 200 && rand() < 0.3;
  const payload = { items: chosen, discount: 0 };
  let discountC = 0, paidCashC = subtotalC, deferredC = 0, deferredCustomer = null;
  if (fancy) {
    if (rand() < 0.5) {
      discountC = ri(Math.floor(subtotalC / 4));
    } else {
      discountC = percentDiscountCents(subtotalC, pick([500, 1000, 1500]));
    }
    const net = subtotalC - discountC;
    payload.discount = discountC / 100;
    const cardC = ri(Math.floor(net / 2));
    deferredC = 0;
    if (rand() < 0.4) {
      deferredCustomer = pick(customerIds);
      deferredC = ri(Math.floor((net - cardC) / 2));
      payload.customerId = deferredCustomer;
      payload.paidDeferred = deferredC / 100;
    }
    payload.paidCard = cardC / 100;
    paidCashC = net - cardC - deferredC;
    payload.paidCash = paidCashC / 100;
  }
  const res = await call('sales:complete', payload);
  if (!prediction.ok) {
    check('sale refused as model predicted (day ' + day + ')', res.success === false, JSON.stringify(res).slice(0, 160));
    return;
  }
  check('sale succeeds as model predicted (day ' + day + ')', Number.isInteger(res.saleId), JSON.stringify(res).slice(0, 200));
  if (!Number.isInteger(res.saleId)) return;
  eq('sale total matches model (day ' + day + ')', C(res.total), subtotalC - discountC);
  const dbItems = saleItemsOf(res.saleId);
  eq('line count matches model', dbItems.length, modelLines.length);
  dbItems.forEach((dbLine, i) => {
    const ml = modelLines[i];
    eq('line unit matches', dbLine.unit, ml.unit);
    eq('line qty matches', dbLine.quantity, ml.qty);
    eq('line price snapshot matches', C(dbLine.unit_price), ml.priceC);
    ml.saleItemId = dbLine.id;
    ml.saleId = res.saleId;
  });
  for (const ml of modelLines) {
    const mm = meds.get(ml.medId);
    for (const a of ml.allocs) {
      if (a.kind === 'opened') mm.openedUnreturned += a.qty;
    }
  }
  drawerCents += paidCashC;
  if (deferredCustomer !== null && deferredC > 0) {
    customers.set(deferredCustomer, customers.get(deferredCustomer) + deferredC);
  }
  if (!fancy && subtotalC > 0 && rand() < 0.55) {
    returnable.push({ saleId: res.saleId, lines: modelLines.filter(l => l.qty > 0) });
  }
  for (const m of meds.values()) {
    if (chosen.some(c => c.id === m.id)) compareMedicine(m, 'sale day ' + day);
  }
}

async function doPayment(day) {
  const owing = customerIds.filter(id => customers.get(id) > 0);
  if (owing.length === 0) return;
  const cid = pick(owing);
  const amountC = 1 + ri(customers.get(cid));
  const res = await call('customers:recordPayment', { customerId: cid, amount: amountC / 100 });
  check('customer payment succeeds (day ' + day + ')', res.success === true, JSON.stringify(res).slice(0, 160));
  if (res.success !== true) return;
  customers.set(cid, customers.get(cid) - amountC);
  drawerCents += amountC;
}

function saleItemsOf(saleId) {
  return db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id').all(saleId);
}

async function doReturn(day) {
  const candidates = returnable.filter(r => r.lines.some(l => l.qty - l.returnedQty > 0));
  if (candidates.length === 0) return;
  const entry = pick(candidates);
  const line = pick(entry.lines.filter(l => l.qty - l.returnedQty > 0));
  const qty = 1 + ri(line.qty - line.returnedQty);
  const restoredNative = modelApplyReturn(line, qty);
  meds.get(line.medId).openedUnreturned -= restoredNative;
  const res = await call('sales:return', {
    saleId: entry.saleId,
    items: [{ saleItemId: line.saleItemId, quantity: qty }],
    reason: 'مرتجع محاكاة'
  });
  check('return succeeds (day ' + day + ')', res.success === true, JSON.stringify(res).slice(0, 200));
  if (res.success !== true) return;
  drawerCents -= qty * line.priceC;
  compareMedicine(meds.get(line.medId), 'return day ' + day);
}

async function doCounts(day) {
  const m = pick([...meds.values()]);
  // opened count on a random DB lot of this medicine
  compareMedicine(m, 'count-pre day ' + day);
  const dbLots = db.prepare('SELECT * FROM opened_stock WHERE medicine_id = ?').all(m.id);
  if (dbLots.length > 0 && rand() < 0.7) {
    const dbLot = pick(dbLots);
    const modelLot = (m.lotByDbId || new Map()).get(dbLot.id);
    check('count: model lot found for DB lot (day ' + day + ')', !!modelLot, 'lot ' + dbLot.id);
    if (modelLot) {
      const counted = ri(dbLot.strips_total + 1);
      const res = await call('inventory:adjust', { openedId: dbLot.id, countedQuantity: counted, reason: 'جرد محاكاة' });
      check('opened count succeeds (day ' + day + ')', res.success === true, JSON.stringify(res).slice(0, 160));
      if (res.success === true) {
        m.countDeltaUnits += counted - modelLot.remaining;
        modelLot.remaining = counted;
        modelLot.costOutCents = cumC(modelLot.boxCostCents, modelLot.total, modelLot.total - counted);
      }
    }
  } else if (m.batches.size > 0) {
    const [batchId, b] = pick([...m.batches.entries()]);
    const counted = Math.max(0, b.qty + ri(5) - 2);
    const res = await call('inventory:adjust', { batchId, countedQuantity: counted, reason: 'جرد محاكاة' });
    check('batch count succeeds (day ' + day + ')', res.success === true, JSON.stringify(res).slice(0, 160));
    if (res.success === true) {
      m.countDeltaUnits += (counted - b.qty) * (m.def.spb ? medUnitsPerBox(m) : 1);
      b.qty = counted;
    }
  }
  compareMedicine(m, 'count day ' + day);
}

async function doDefinitionAttempt(day) {
  const tabMeds = [...meds.values()].filter(m => m.def.tpb);
  if (tabMeds.length === 0) return;
  const m = pick(tabMeds);
  const openedRemaining = m.lots.reduce((s2, l) => s2 + l.remaining, 0) + m.openedUnreturned;
  // propose a new tablets total that still divides the strips
  // and differs from the current one (a no-change update is
  // legitimately accepted even with opened stock)
  let newTpb = m.def.tpb;
  while (newTpb === m.def.tpb) newTpb = m.def.spb * (1 + ri(12));
  const res = await call('medicines:update', {
    id: m.id, name: m.name, selling_price: m.def.priceCents / 100, min_stock: 0,
    tablets_per_box: newTpb
  });
  if (openedRemaining > 0) {
    check('definition change refused with opened stock (day ' + day + ')', res.success === false, JSON.stringify(res).slice(0, 160));
  } else {
    check('definition change accepted with no opened stock (day ' + day + ')', res.success === true, JSON.stringify(res).slice(0, 160));
    if (res.success === true) m.def.tpb = newTpb;
  }
}

async function doPriceChange(day) {
  const m = pick([...meds.values()]);
  const newPrice = 100 + ri(6000); // 1.00 .. 60.99 in cents
  const res = await call('medicines:update', {
    id: m.id, name: m.name, selling_price: newPrice / 100, min_stock: 0
  });
  check('price change succeeds (day ' + day + ')', res.success === true, JSON.stringify(res).slice(0, 160));
  if (res.success === true) m.def.priceCents = newPrice;
}

async function main() {
  await setupCatalog();
  // opening stock
  for (const m of meds.values()) await doPurchase(m, 6 + ri(6));
  const DAYS = 1825;
  for (let day = 1; day <= DAYS; day++) {
    if (day % 3 === 0) await doPurchase(pick([...meds.values()]), 2 + ri(8));
    const salesToday = 14 + ri(14);
    for (let s2 = 0; s2 < salesToday; s2++) await doSale(day);
    if (rand() < 0.75) await doReturn(day);
    if (rand() < 0.3) await doPayment(day);
    if (day % 9 === 0) await doCounts(day);
    if (day % 45 === 0) await doDefinitionAttempt(day);
    if (day % 30 === 0) await doPriceChange(day);
    if (day % 30 === 0) monthlyAudit(day / 30);
    if (failures > 40) {
      console.log('ABORTING EARLY: too many failures');
      break;
    }
  }
  monthlyAudit('final');
  for (const f of failSamples) console.log('FAIL: ' + f);
  console.log('RESULT checks=' + checks + ' failures=' + failures);
  process.exit(failures ? 1 : 0);
}

main().catch(error => {
  console.log('DRIVER ERROR: ' + (error && error.stack || error));
  for (const f of failSamples) console.log('FAIL: ' + f);
  console.log('RESULT checks=' + checks + ' failures=' + (failures + 1));
  process.exit(1);
});
