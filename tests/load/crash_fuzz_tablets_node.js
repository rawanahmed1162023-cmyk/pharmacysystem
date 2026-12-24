#!/usr/bin/env node
// -*- coding: utf-8 -*-
/*
Crash-Consistency Fuzz — البيع بالبرشامة (الإصدار 2.4.0)
=========================================================

يثبت أن قطع التشغيل في أي لحظة (SIGKILL — محاكاة لفصل الكهرباء
على مستوى العملية) أثناء عمليات البيع بالبرشامة لا يُنتج أبدًا
عملية نصف مسجلة ولا قاعدة فاسدة ولا كسرًا لثوابت التكلفة الدقيقة.

التصميم:
  * عملية ابن تحمّل الـ Handlers الحقيقية من index.js (بنفس تقنية
    تقطيع phase22: بديل electron + eval لمناطق الإنتاج) وقاعدة
    database.js الحقيقية، وتنفّذ حلقة عمليات عشوائية على أدوية
    معرّفة بالبرشامة: مشتريات (purchases:complete)، مبيعات علبة/
    شريط/برشامة (sales:complete)، مرتجعات جزئية وعابرة للدفعات
    (sales:return)، وجرد دفعات مفتوحة وتشغيلات (inventory:adjust).
  * عملية أب تقتل الابن بـ SIGKILL بعد تأخير عشوائي قصير، ثم تعيد
    فتح القاعدة وتتحقق بعد كل قتلة من:
      1) PRAGMA integrity_check = ok.
      2) لا مخزون تشغيلة سالب.
      3) كل دفعة مفتوحة: 0 <= المتبقي <= الإجمالي (بوحدة الدفعة
         الأصلية: شرائط أو برشامات).
      4) كل دفعة مفتوحة: cost_out_cents يساوي بالضبط الدالة
         التراكمية الإنتاجية F(الخارج) = round_half_up(الخارج ×
         تكلفة العلبة / إجمالي الوحدات) — ومنها الدفعات الفارغة
         تُغلق تكلفتها على تكلفة علبتها بالضبط.
      5) اكتمال تخصيصات كل بند بيع: مجموع تخصيصات التشغيلات ×
         وحدات العلبة الأصلية + مجموع تخصيصات الفرط = طلب البند
         بوحدته الأصلية (من لقطات البند نفسه)، وبالمثل لبنود
         المرتجعات مقابل بنودها الأصلية.
      6) لا كسور دون القرش في أي عمود مالي مخزّن (باستثناء
         sale_items.unit_cost — متوسط لكل وحدة بطبيعته).
      7) متانة الالتزامات: كل بيع كتبه الابن في سجله الخارجي بعد
         نجاحه يجب أن يوجد في القاعدة بعد أي قتلة لاحقة.
  * البذرة ثابتة وموثقة: MASTER_SEED = 0x7AB1E7 (mulberry32)؛
    بذرة كل ابن وتأخير كل قتلة مشتقان منها حتميًا.
  * عدد القتلات الافتراضي 300 (TABLET_FUZZ_KILLS للتجاوز)،
    وأقصى تأخير قتل 120ms (TABLET_FUZZ_MAXDELAY للتجاوز).

حدود المحاكاة بصراحة: SIGKILL يفقد العملية فقط؛ صفحات WAL التي
كتبها نظام التشغيل تُسترد عند إعادة الفتح. فقدان ذاكرة نظام
التشغيل نفسها عند كهرباء حقيقية حمايته synchronous = FULL في
database.js (تُقرأ قيمته الحية هنا وتُدقَّق).

التشغيل:
  NODE_PATH=/tmp/bs3/node_modules node tests/load/crash_fuzz_tablets_node.js

Exit code 0 = كل الفحوص ناجحة، 1 = فشل واحد على الأقل.
*/
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const MASTER_SEED = 0x7AB1E7;
const TARGET_KILLS = Number(process.env.TABLET_FUZZ_KILLS || 300);
const MAX_KILL_DELAY_MS = Number(process.env.TABLET_FUZZ_MAXDELAY || 120);

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* =====================================================================
   وضع الابن: حلقة عمليات عشوائية بالـ Handlers الحقيقية
   ===================================================================== */
async function runChild(workdir, seed) {
  const Module = require('module');
  const REPO = path.resolve(__dirname, '..', '..');
  const INDEX_JS = fs.readFileSync(path.join(REPO, 'index.js'), 'utf8');

  const handlers = {};
  const electronStub = {
    app: { getPath: () => workdir, getVersion: () => '2.4.0-fuzz' },
    ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
    BrowserWindow: function () {},
    dialog: {
      showSaveDialog: async () => ({ canceled: true }),
      showOpenDialog: async () => ({ canceled: true })
    },
    shell: {}
  };

  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return electronStub;
    }
    return originalLoad.apply(this, arguments);
  };

  const db = require(path.join(REPO, 'database.js'));

  fs.writeFileSync(
    path.join(workdir, 'pragmas.json'),
    JSON.stringify({
      journal_mode: db.pragma('journal_mode', { simple: true }),
      synchronous: db.pragma('synchronous', { simple: true }),
      foreign_keys: db.pragma('foreign_keys', { simple: true })
    })
  );

  const ownerUser = { id: 1, username: 'owner', display_name: 'المالك', role: 'owner' };
  let currentUser = ownerUser;
  const mainWindow = null;
  const app = electronStub.app;
  const dialog = electronStub.dialog;
  const ipcMain = electronStub.ipcMain;
  function requirePermission() { return ownerUser; }
  function requireLogin() { return currentUser; }
  function assertWritable() {}

  async function call(channel, ...args) {
    try {
      return await handlers[channel](null, ...args);
    } catch (error) {
      return { success: false, message: String(error && error.message ? error.message : error) };
    }
  }

  function sliceBetween(startMarker, endMarker) {
    const start = INDEX_JS.indexOf(startMarker);
    if (start < 0) throw new Error('start marker not found: ' + startMarker);
    const end = INDEX_JS.indexOf(endMarker, start + startMarker.length);
    if (end < 0) throw new Error('end marker not found: ' + endMarker);
    return INDEX_JS.slice(start, end);
  }

  // نفس مناطق phase22 + منطقة المشتريات كاملة
  const combined =
    sliceBetween('const insertCashbox', '// ===== المرحلة 3أ') +
    sliceBetween('const insertAudit', 'function validateUserFields') +
    sliceBetween('function validateStripDefinition', 'function importMedicineRows') +
    sliceBetween('function periodFilter', 'function isValidFutureExpiryDate') +
    sliceBetween('function isValidFutureExpiryDate', "ipcMain.handle('purchases:getAll'") +
    sliceBetween('const BACKUP_CORE_TABLES', "ipcMain.handle('data:exportAll'") +
    sliceBetween("ipcMain.handle('medicines:getAll'", "ipcMain.handle('medicines:import'") +
    sliceBetween("ipcMain.handle('sales:complete'", "ipcMain.handle('sales:return'") +
    sliceBetween("ipcMain.handle('sales:return'", "ipcMain.handle('sales:getAll'") +
    sliceBetween("ipcMain.handle('sales:getReturnDetails'", "ipcMain.handle('expenses:add'") +
    sliceBetween("ipcMain.handle('reports:getProfit'", "ipcMain.handle('reports:shiftSummary'") +
    sliceBetween('function zeroValueQuantity', "ipcMain.handle('batches:update'") +
    sliceBetween("ipcMain.handle('data:exportAll'", "ipcMain.handle('backup:createManual'") +
    sliceBetween('function customerRequestQueue',
    "ipcMain.handle('purchases:complete'") +
  sliceBetween("ipcMain.handle('requests:list'", "ipcMain.handle('requests:add'");

  const exported = {};
  const __exports = exported;
  eval(combined);

  const rng = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const randInt = (min, max) => min + Math.floor(rng() * (max - min + 1));
  const journalPath = path.join(workdir, 'journal.jsonl');
  const journal = (entry) => fs.appendFileSync(journalPath, JSON.stringify(entry) + '\n');

  // --- البذر (قابل للتكرار الآمن عند إعادة تشغيل الابن) ---
  db.prepare(
    "INSERT OR IGNORE INTO users (username, display_name, password_hash, role) VALUES ('owner', 'المالك', 'scrypt:aa:bb', 'owner')"
  ).run();
  let supplier = db.prepare('SELECT id FROM suppliers LIMIT 1').get();
  if (!supplier) {
    const info = db.prepare(
      "INSERT INTO suppliers (name, phone) VALUES ('مورد المحاكاة', '01000000000')"
    ).run();
    supplier = { id: Number(info.lastInsertRowid) };
  }

  const CATALOG = [
    { key: 'TabA', selling_price: 10, strips_per_box: 3, tablets_per_box: 30 },
    { key: 'TabB', selling_price: 30, strips_per_box: 2, tablets_per_box: 20 },
    { key: 'TabC', selling_price: 10, strips_per_box: 3, tablets_per_box: 3 },
    { key: 'TabD', selling_price: 22, strips_per_box: 4, tablets_per_box: 40 },
    { key: 'StripOnly', selling_price: 33, strips_per_box: 3 },
    { key: 'Plain', selling_price: 50 }
  ];
  const meds = [];
  for (const def of CATALOG) {
    let row = db.prepare('SELECT id FROM medicines WHERE name = ?').get('Fuzz' + def.key);
    if (!row) {
      const res = await call('medicines:add', {
        name: 'Fuzz' + def.key, selling_price: def.selling_price, min_stock: 0,
        strips_per_box: def.strips_per_box || null,
        tablets_per_box: def.tablets_per_box || null
      });
      if (!res || !Number.isInteger(res.id)) {
        throw new Error('seed medicine failed: ' + def.key + ' ' + JSON.stringify(res));
      }
      row = { id: res.id };
    }
    meds.push({ ...def, id: row.id });
  }

  const PURCHASE_PRICES = [5.05, 6.33, 8.17, 12.99, 3.71, 6.0, 24.0, 9.99];
  let batchSeq = db.prepare('SELECT COUNT(*) AS c FROM batches').get().c;

  async function doPurchase() {
    const med = pick(meds);
    batchSeq++;
    const res = await call('purchases:complete', {
      supplierId: supplier.id,
      items: [{
        medicineId: med.id,
        quantity: randInt(1, 3),
        batchNumber: 'FZ' + batchSeq,
        expiryDate: pick(['2027-06-01', '2028-01-01', '2028-09-01', '2029-03-01']),
        purchasePrice: pick(PURCHASE_PRICES),
        sellingPrice: med.selling_price
      }]
    });
    return res && res.success !== false;
  }

  async function doSale(returnableIds) {
    const count = randInt(1, 3);
    const chosen = [];
    const used = new Set();
    for (let i = 0; i < count; i++) {
      const med = pick(meds);
      if (used.has(med.id)) continue;
      used.add(med.id);
      let unit = 'box';
      let quantity = randInt(1, 2);
      if (med.tablets_per_box) {
        const r = rng();
        if (r < 0.45) { unit = 'tablet'; quantity = randInt(1, 35); }
        else if (r < 0.75) { unit = 'strip'; quantity = randInt(1, 5); }
      } else if (med.strips_per_box) {
        if (rng() < 0.5) { unit = 'strip'; quantity = randInt(1, 5); }
      }
      chosen.push({ id: med.id, quantity, unit });
    }
    if (!chosen.length) return false;
    const res = await call('sales:complete', { items: chosen, discount: 0 });
    if (res && Number.isInteger(res.saleId)) {
      journal({ op: 'sale', id: res.saleId });
      returnableIds.push(res.saleId);
      return true;
    }
    return false;
  }

  async function doReturn(returnableIds) {
    if (!returnableIds.length) return false;
    const saleId = pick(returnableIds);
    const items = db.prepare(`
      SELECT si.id, si.quantity,
        si.quantity - COALESCE((SELECT SUM(sri.quantity) FROM sale_return_items sri
          WHERE sri.sale_item_id = si.id), 0) AS remaining
      FROM sale_items si WHERE si.sale_id = ?
    `).all(saleId).filter((r) => r.remaining > 0);
    if (!items.length) return false;
    const item = pick(items);
    const res = await call('sales:return', {
      saleId,
      items: [{ saleItemId: item.id, quantity: randInt(1, item.remaining) }],
      reason: 'مرتجع محاكاة'
    });
    return res && res.success === true;
  }

  async function doCount() {
    if (rng() < 0.7) {
      const lots = db.prepare('SELECT id, strips_total FROM opened_stock').all();
      if (!lots.length) return false;
      const lotRow = pick(lots);
      const res = await call('inventory:adjust', {
        openedId: lotRow.id,
        countedQuantity: randInt(0, lotRow.strips_total),
        reason: 'جرد محاكاة'
      });
      return res && res.success === true;
    }
    const batches = db.prepare('SELECT id, quantity FROM batches').all();
    if (!batches.length) return false;
    const batch = pick(batches);
    const res = await call('inventory:adjust', {
      batchId: batch.id,
      countedQuantity: Math.max(0, batch.quantity + randInt(-1, 1)),
      reason: 'جرد محاكاة'
    });
    return res && res.success === true;
  }

  // مخزون ابتدائي
  for (let i = 0; i < 6; i++) await doPurchase();

  const returnableIds = [];
  const maxOps = Number(process.env.TABLET_FUZZ_MAX_OPS || 0);
  let ops = 0;
  let okOps = 0;
  for (;;) {
    const r = rng();
    let ok = false;
    if (r < 0.18) ok = await doPurchase();
    else if (r < 0.65) ok = await doSale(returnableIds);
    else if (r < 0.85) ok = await doReturn(returnableIds);
    else ok = await doCount();
    ops++;
    if (ok) okOps++;
    if (maxOps && ops >= maxOps) {
      console.log('CHILD DONE ops=' + ops + ' ok=' + okOps);
      return;
    }
  }
}

/* =====================================================================
   وضع الأب: قتل عشوائي + تحقق شامل بعد كل قتلة
   ===================================================================== */
let checks = 0;
let failures = 0;
const failureLog = [];

function verify(ok, name, detail) {
  checks++;
  if (!ok) {
    failures++;
    if (failureLog.length < 25) {
      failureLog.push(name + (detail !== undefined ? ' :: ' + detail : ''));
    }
  }
}

// الدالة التراكمية الإنتاجية نفسها (index.js: stripCumulativeCents)
function cumulativeCents(boxCostCents, total, outCount) {
  if (boxCostCents <= 50000000) {
    return Math.floor((2 * outCount * boxCostCents + total) / (2 * total));
  }
  return Math.round(outCount * boxCostCents / total);
}

// أعمدة مالية يجب أن تكون دقيقة للقرش في التخزين.
// sale_items.unit_cost مستثنى وحده: متوسط تكلفة لكل وحدة بطبيعته.
const MONEY_COLUMNS = {
  sales: ['total', 'discount', 'paid_cash', 'paid_card'],
  sale_items: ['unit_price', 'line_total'],
  sale_item_batches: ['unit_cost'],
  sale_item_opened: ['total_cost'],
  sale_returns: ['total_refund'],
  sale_return_items: ['unit_price', 'line_total'],
  sale_return_item_batches: ['unit_cost'],
  sale_return_item_opened: ['total_cost'],
  cashbox_transactions: ['amount'],
  purchases: ['total'],
  purchase_items: ['purchase_price', 'selling_price'],
  batches: ['purchase_price', 'selling_price'],
  medicines: ['selling_price'],
  expenses: ['amount']
};

function verifyDatabase(Database, workdir, round) {
  const dbPath = path.join(workdir, 'pharmacy.db');
  if (!fs.existsSync(dbPath)) {
    // لا ملف بعد = الابن قُتل أثناء إقلاع Node قبل فتح القاعدة.
    // لا شيء التزم إذن — إلا لو وُجدت مبيعات في السجل الخارجي،
    // فتلك فضيحة متانة حقيقية.
    const journalPath0 = path.join(workdir, 'journal.jsonl');
    const journaled = fs.existsSync(journalPath0) &&
      fs.readFileSync(journalPath0, 'utf8').includes('"sale"');
    verify(!journaled, 'round ' + round + ': pre-boot kill with no journaled sales');
    return;
  }
  const db = new Database(dbPath);
  try {
    // قتلة أثناء أول إقلاع (قبل اكتمال إنشاء المخطط في database.js)
    // تعني أنه لم تُرتكب أي عملية بعد — المخطط يُستكمل في الإقلاع
    // التالي بحكم idempotence، فلا شيء يُتحقق منه في هذه الجولة.
    const coreTables = db.prepare(
      "SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' " +
      "AND name IN ('sales', 'sale_items', 'opened_stock', 'batches')"
    ).get().c;
    if (coreTables < 4) {
      verify(true, 'round ' + round + ': schema still initializing (pre-first-boot kill)');
      return;
    }
    const integrity = db.pragma('integrity_check', { simple: true });
    verify(integrity === 'ok', 'round ' + round + ': integrity_check', String(integrity));

    const negBatches = db.prepare(
      'SELECT COUNT(*) AS c FROM batches WHERE quantity < 0'
    ).get().c;
    verify(negBatches === 0, 'round ' + round + ': no negative batch stock', negBatches);

    const lots = db.prepare('SELECT * FROM opened_stock').all();
    for (const lotRow of lots) {
      verify(
        lotRow.strips_remaining >= 0 && lotRow.strips_remaining <= lotRow.strips_total,
        'round ' + round + ': lot bounds',
        'lot ' + lotRow.id + ' remaining ' + lotRow.strips_remaining + ' of ' + lotRow.strips_total
      );
      const out = lotRow.strips_total - lotRow.strips_remaining;
      const expected = cumulativeCents(lotRow.box_cost_cents, lotRow.strips_total, out);
      verify(
        lotRow.cost_out_cents === expected,
        'round ' + round + ': lot cost_out = F(out) exactly',
        'lot ' + lotRow.id + ' cost_out ' + lotRow.cost_out_cents + ' expected ' + expected
      );
      verify(
        lotRow.cost_out_cents >= 0 && lotRow.cost_out_cents <= lotRow.box_cost_cents,
        'round ' + round + ': lot cost_out within [0, box cost]',
        'lot ' + lotRow.id
      );
    }

    // اكتمال تخصيصات بنود البيع والمرتجعات بوحدة البند الأصلية
    const saleItems = db.prepare('SELECT * FROM sale_items').all();
    const openedByItem = new Map();
    for (const a of db.prepare('SELECT * FROM sale_item_opened').all()) {
      if (!openedByItem.has(a.sale_item_id)) openedByItem.set(a.sale_item_id, []);
      openedByItem.get(a.sale_item_id).push(a);
    }
    const batchByItem = new Map();
    for (const a of db.prepare('SELECT * FROM sale_item_batches').all()) {
      if (!batchByItem.has(a.sale_item_id)) batchByItem.set(a.sale_item_id, []);
      batchByItem.get(a.sale_item_id).push(a);
    }
    const unitsPerBoxOf = (item) => {
      const allocs = openedByItem.get(item.id) || [];
      if (!allocs.length) return 1;
      const a = allocs[0];
      return a.strips_per_box * (a.tablets_per_strip != null ? a.tablets_per_strip : 1);
    };
    const nativeDemandOf = (item) => {
      const allocs = openedByItem.get(item.id) || [];
      const tps = allocs.length && allocs[0].tablets_per_strip != null
        ? allocs[0].tablets_per_strip : 1;
      if (item.unit === 0) return item.quantity * unitsPerBoxOf(item);
      if (item.unit === 1) return item.quantity * tps;
      return item.quantity;
    };
    for (const item of saleItems) {
      const openedSum = (openedByItem.get(item.id) || [])
        .reduce((s, a) => s + a.quantity, 0);
      const batchSum = (batchByItem.get(item.id) || [])
        .reduce((s, a) => s + a.quantity, 0);
      const covered = batchSum * unitsPerBoxOf(item) + openedSum;
      verify(
        covered === nativeDemandOf(item),
        'round ' + round + ': sale item allocations complete',
        'item ' + item.id + ' unit ' + item.unit + ' qty ' + item.quantity +
          ' covered ' + covered + ' demand ' + nativeDemandOf(item)
      );
    }

    const returnItems = db.prepare('SELECT * FROM sale_return_items').all();
    const itemById = new Map(saleItems.map((i) => [i.id, i]));
    const retOpenedByItem = new Map();
    for (const a of db.prepare('SELECT * FROM sale_return_item_opened').all()) {
      if (!retOpenedByItem.has(a.sale_return_item_id)) retOpenedByItem.set(a.sale_return_item_id, []);
      retOpenedByItem.get(a.sale_return_item_id).push(a);
    }
    const retBatchByItem = new Map();
    for (const a of db.prepare('SELECT * FROM sale_return_item_batches').all()) {
      if (!retBatchByItem.has(a.sale_return_item_id)) retBatchByItem.set(a.sale_return_item_id, []);
      retBatchByItem.get(a.sale_return_item_id).push(a);
    }
    for (const ri of returnItems) {
      const origin = itemById.get(ri.sale_item_id);
      if (!origin) {
        verify(false, 'round ' + round + ': return item has origin', 'return item ' + ri.id);
        continue;
      }
      const openedSum = (retOpenedByItem.get(ri.id) || [])
        .reduce((s, a) => s + a.quantity, 0);
      const batchSum = (retBatchByItem.get(ri.id) || [])
        .reduce((s, a) => s + a.quantity, 0);
      const covered = batchSum * unitsPerBoxOf(origin) + openedSum;
      const demand = nativeDemandOf({ ...origin, quantity: ri.quantity });
      verify(
        covered === demand,
        'round ' + round + ': return item allocations complete',
        'return item ' + ri.id + ' covered ' + covered + ' demand ' + demand
      );
    }

    // لا كسور دون القرش في الأعمدة المالية المخزّنة
    for (const [table, cols] of Object.entries(MONEY_COLUMNS)) {
      const exists = db.prepare(
        "SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table' AND name = ?"
      ).get(table).c;
      if (!exists) continue;
      const colNames = db.pragma('table_info(' + table + ')').map((c) => c.name);
      for (const col of cols) {
        if (!colNames.includes(col)) continue;
        const bad = db.prepare(
          'SELECT COUNT(*) AS c FROM ' + table +
          ' WHERE ' + col + ' IS NOT NULL AND ABS(' + col + ' * 100 - ROUND(' + col + ' * 100)) > 0.000001'
        ).get().c;
        verify(bad === 0, 'round ' + round + ': no sub-cent in ' + table + '.' + col, bad);
      }
    }

    // متانة الالتزامات: كل بيع في سجل الابن موجود في القاعدة
    const journalPath = path.join(workdir, 'journal.jsonl');
    if (fs.existsSync(journalPath)) {
      const lines = fs.readFileSync(journalPath, 'utf8').split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        let entry;
        try { entry = JSON.parse(line); } catch (e) { continue; }
        if (entry.op === 'sale') {
          const found = db.prepare('SELECT COUNT(*) AS c FROM sales WHERE id = ?').get(entry.id).c;
          verify(found === 1, 'round ' + round + ': journaled sale durable', 'sale ' + entry.id);
        }
      }
    }
  } finally {
    db.close();
  }
}

async function runParent() {
  const Database = require('better-sqlite3');
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'tablet-crash-fuzz-'));
  console.log('workdir: ' + workdir);
  console.log('target kills: ' + TARGET_KILLS + ', max delay ms: ' + MAX_KILL_DELAY_MS);

  const rng = mulberry32(MASTER_SEED);
  let pragmasChecked = false;

  for (let round = 1; round <= TARGET_KILLS; round++) {
    const childSeed = Math.floor(rng() * 0x7fffffff);
    const delay = 5 + Math.floor(rng() * MAX_KILL_DELAY_MS);
    const child = spawn(
      process.execPath,
      [__filename, 'child', workdir, String(childSeed)],
      { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } }
    );
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    const exited = new Promise((resolve) => child.on('exit', resolve));
    await new Promise((resolve) => setTimeout(resolve, delay));
    child.kill('SIGKILL');
    await exited;
    if (stderr && !stderr.includes('ExperimentalWarning')) {
      console.log('round ' + round + ' child stderr: ' + stderr.slice(0, 400));
    }

    if (!pragmasChecked && fs.existsSync(path.join(workdir, 'pragmas.json'))) {
      const p = JSON.parse(fs.readFileSync(path.join(workdir, 'pragmas.json'), 'utf8'));
      verify(p.journal_mode === 'wal', 'pragma journal_mode = wal', String(p.journal_mode));
      verify(p.synchronous === 2, 'pragma synchronous = FULL (2)', String(p.synchronous));
      verify(p.foreign_keys === 1, 'pragma foreign_keys = on', String(p.foreign_keys));
      pragmasChecked = true;
    }

    verifyDatabase(Database, workdir, round);
    if (round % 50 === 0) {
      console.log('round ' + round + '/' + TARGET_KILLS + ' — checks so far: ' + checks + ', failures: ' + failures);
    }
  }

  console.log('=== TABLET CRASH FUZZ RESULT ===');
  console.log('kills: ' + TARGET_KILLS);
  console.log('checks: ' + checks + ', failures: ' + failures);
  for (const f of failureLog) console.log('FAIL: ' + f);
  process.exit(failures ? 1 : 0);
}

if (process.argv[2] === 'child') {
  runChild(process.argv[3], Number(process.argv[4])).catch((error) => {
    console.error('child fatal: ' + (error && error.stack ? error.stack : error));
    process.exit(1);
  });
} else {
  runParent().catch((error) => {
    console.error('parent fatal: ' + (error && error.stack ? error.stack : error));
    process.exit(1);
  });
}
