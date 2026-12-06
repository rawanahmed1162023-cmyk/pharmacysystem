#!/usr/bin/env node
// -*- coding: utf-8 -*-
/*
Crash-Consistency Fuzz — محاكاة فصل الكهربا العشوائي (Node حقيقي)
==================================================================

يثبت أن قطع تشغيل البرنامج في أي لحظة أثناء الكتابة (SIGKILL —
محاكاة لفصل الكهرباء/انهيار العملية على مستوى التطبيق) لا يُنتج
أبدًا عملية نصف مسجلة ولا قاعدة بيانات فاسدة.

التصميم:
  * عملية ابن (child) تحمّل database.js الحقيقي (ببديل electron
    كما في phase3b_backup_node.js) وتنفّذ عمليات كتابة متواصلة
    بنفس تسلسلات SQL ومعاملات Handlers الإنتاج في index.js —
    sales:complete وsales:return وpurchases:complete
    وcustomers:recordPayment وexpenses:add وinventory:adjust —
    منسوخة بنيويًا (بلا IPC/صلاحيات، وبجلسة مالك ثابتة للختم
    والتدقيق اللذين هما جزء من أثر كل معاملة).
  * عملية أب تقتل الابن بـ SIGKILL بعد تأخير عشوائي قصير من
    إقلاعه، ثم تعيد فتح القاعدة وتتحقق (انظر verifyDatabase).
  * بعد كل التزام ناجح يكتب الابن سطرًا في سجل (journal) خارج
    القاعدة؛ كل عملية مُسجَّلة يجب أن توجد في القاعدة بعد أي
    قتلة لاحقة (متانة الالتزامات)، وكل صفوف القاعدة — بما فيها
    عمليات التزمت ولم تصل إلى السجل — تخضع لفحوص الذرّية
    والثوابت الشاملة.
  * البذرة العشوائية ثابتة وموثقة: MASTER_SEED = 0xC0FFEE
    (مولّد mulberry32)؛ بذرة كل ابن وكل تأخير قتل مشتقان منها
    حتميًا، فالحملة كلها قابلة لإعادة الإنتاج بنفس التسلسل.
  * العدد الافتراضي للقتلات 2000 (CRASH_FUZZ_KILLS للتجاوز).

حدود المحاكاة بصراحة: SIGKILL يفقد العملية فقط وذاكرة نظام
التشغيل المؤقتة تبقى (صفحات WAL المكتوبة تُسترد عند إعادة
الفتح) — أي إنه يحاكي انهيار التطبيق وفصل الكهرباء على مستوى
العملية. فقدان ذاكرة نظام التشغيل نفسها عند كهرباء حقيقية لا
يُحاكى إلا جزئيًا هنا؛ حمايته هي synchronous = FULL المضبوط
في database.js (يُتحقق من قيمته الحية في هذه البطارية) والذي
يفرض تثبيت كل التزام على القرص قبل نجاحه.

التشغيل:
  NODE_PATH=/tmp/bs3/node_modules node tests/load/crash_fuzz_node.js

Exit code 0 = كل الفحوص ناجحة، 1 = فشل واحد على الأقل.
*/
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const MASTER_SEED = 0xC0FFEE; // بذرة موثقة لإعادة الإنتاج
const TARGET_KILLS = Number(process.env.CRASH_FUZZ_KILLS || 2000);
const MAX_KILL_DELAY_MS = Number(process.env.CRASH_FUZZ_MAXDELAY || 25);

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

const cents = (value) => Math.round(value * 100);

/* =====================================================================
   وضع الابن: كاتب متواصل بمعاملات الإنتاج
   ===================================================================== */
function runChild(workdir, seed) {
  const Module = require('module');

  const electronStub = {
    app: { getPath: () => workdir }
  };

  const originalLoad = Module._load;

  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return electronStub;
    }

    return originalLoad.apply(this, arguments);
  };

  // database.js الحقيقي: المخطط والهجرات وفحص سلامة البدء
  // وpragma المتانة كلها إنتاجية كما هي.
  const db = require(path.join(__dirname, '..', '..', 'database.js'));

  // قيم المتانة الحية وقت التشغيل — يقرأها الأب ويدققها.
  fs.writeFileSync(
    path.join(workdir, 'pragmas.json'),
    JSON.stringify({
      journal_mode: db.pragma('journal_mode', { simple: true }),
      synchronous: db.pragma('synchronous', { simple: true }),
      foreign_keys: db.pragma('foreign_keys', { simple: true }),
      user_version: db.pragma('user_version', { simple: true })
    })
  );

  const journalPath = path.join(workdir, 'journal.jsonl');
  const statusPath = path.join(workdir, 'status.json');
  const rng = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const randInt = (min, max) => min + Math.floor(rng() * (max - min + 1));
  const money = (min, max) =>
    Math.round((min + rng() * (max - min)) * 100) / 100;

  // --- مكافئات الجلسة/التدقيق في index.js (currentUser ثابت) ---
  const currentUser = { id: 1, username: 'owner' };

  const insertAudit = db.prepare(`
    INSERT INTO audit_log (
      user_id, username, action, entity, entity_id, details
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  function logAudit(action, entity, entityId, details) {
    insertAudit.run(
      currentUser.id,
      currentUser.username,
      action,
      entity || null,
      entityId === undefined || entityId === null ? null : entityId,
      details || null
    );
  }

  function stampCreatedBy(table, id) {
    if (!id) {
      return;
    }

    db.prepare(
      'UPDATE ' + table + ' SET created_by = ? WHERE id = ?'
    ).run(currentUser.id, id);
  }

  const insertCashbox = db.prepare(`
    INSERT INTO cashbox_transactions (
      direction, source, reference_id, amount, notes
    )
    VALUES (?, ?, ?, ?, ?)
  `);

  function recordCashbox(direction, source, referenceId, amount, notes) {
    const result = insertCashbox.run(
      direction, source, referenceId, amount, notes || null
    );

    stampCreatedBy('cashbox_transactions', Number(result.lastInsertRowid));
  }

  function isValidFutureExpiryDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return false;
    }

    const parts = value.split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2]);

    if (
      d.getFullYear() !== parts[0] ||
      d.getMonth() !== parts[1] - 1 ||
      d.getDate() !== parts[2]
    ) {
      return false;
    }

    const now = new Date();
    const today =
      now.getFullYear() + '-' +
      String(now.getMonth() + 1).padStart(2, '0') + '-' +
      String(now.getDate()).padStart(2, '0');

    return value >= today;
  }

  function futureExpiry() {
    const year = randInt(2028, 2030);
    const month = String(randInt(1, 12)).padStart(2, '0');
    const day = String(randInt(1, 28)).padStart(2, '0');
    return year + '-' + month + '-' + day;
  }

  /* -------- sales:complete — نسخة بنيوية من الـ Handler -------- */
  function opSale() {
    const medicineIds = db.prepare(
      'SELECT id FROM medicines WHERE is_archived = 0'
    ).all().map((row) => row.id);

    const wide = rng() < 0.15;
    const itemCount = Math.min(
      medicineIds.length,
      wide ? randInt(6, 10) : randInt(1, 4)
    );

    const chosen = new Set();

    while (chosen.size < itemCount) {
      chosen.add(pick(medicineIds));
    }

    const items = [...chosen].map((id) => ({
      id,
      quantity: randInt(1, 3)
    }));

    // أنماط دفع: نقدي بسيط / خصم / تقسيم كاش+فيزا / آجل جزئي
    const mode = rng();
    const payload = { items };

    if (mode >= 0.55 && mode < 0.75) {
      payload.discount = money(1, 15);
    } else if (mode >= 0.75 && mode < 0.9) {
      payload.paidCard = 0; // يُملأ بعد معرفة الصافي أدناه
      payload.splitCard = true;
    } else if (mode >= 0.9) {
      const customers = db.prepare('SELECT id FROM customers').all();

      if (customers.length > 0) {
        payload.customerId = pick(customers).id;
        payload.withDeferred = true;
      }
    }

    // الحساب المسبق للصافي لضبط تقسيم الدفع (الـ Handler نفسه
    // يعيد التثبيت على الصافي داخل المعاملة).
    if (payload.splitCard || payload.withDeferred) {
      let subtotal = 0;

      for (const item of items) {
        const med = db.prepare(
          'SELECT selling_price FROM medicines WHERE id = ?'
        ).get(item.id);

        subtotal += Math.round(med.selling_price * item.quantity * 100) / 100;
      }

      const discount = payload.discount || 0;
      const net = Math.round((subtotal - discount) * 100) / 100;

      if (net > 1) {
        if (payload.splitCard) {
          const card = Math.round(net * (0.3 + rng() * 0.4) * 100) / 100;
          payload.paidCard = card;
          payload.paidCash = Math.round((net - card) * 100) / 100;
          delete payload.splitCard;
        }

        if (payload.withDeferred) {
          const deferred = Math.round(net * (0.3 + rng() * 0.5) * 100) / 100;
          payload.paidDeferred = deferred;
          payload.paidCash = Math.round((net - deferred) * 100) / 100;
          delete payload.withDeferred;
        }
      } else {
        delete payload.splitCard;
        delete payload.withDeferred;
        delete payload.customerId;
      }
    }

    const completeSale = db.transaction(() => {
      let total = 0;
      const details = [];

      const getMedicine = db.prepare('SELECT * FROM medicines WHERE id = ?');

      const getBatches = db.prepare(`
        SELECT *
        FROM batches
        WHERE medicine_id = ?
        AND quantity > 0
        AND date(expiry_date) >= date('now', 'localtime')
        ORDER BY date(expiry_date) ASC, id ASC
      `);

      for (const item of items) {
        const medicine = getMedicine.get(item.id);

        if (!medicine) {
          throw new Error('الدواء غير موجود');
        }

        if (medicine.is_archived) {
          throw new Error('الدواء مؤرشف');
        }

        const batches = getBatches.all(medicine.id);
        const available = batches.reduce((sum, b) => sum + b.quantity, 0);

        if (available < item.quantity) {
          throw new Error('الكمية غير كافية');
        }

        let remaining = item.quantity;
        let totalCost = 0;
        const allocations = [];

        for (const batch of batches) {
          if (remaining === 0) break;

          const taken = Math.min(batch.quantity, remaining);

          allocations.push({
            batchId: batch.id,
            quantity: taken,
            unitCost: batch.purchase_price
          });

          totalCost += taken * batch.purchase_price;
          remaining -= taken;
        }

        const unitPrice = medicine.selling_price;
        const lineTotal = Math.round(unitPrice * item.quantity * 100) / 100;

        total += lineTotal;

        details.push({
          id: medicine.id,
          name: medicine.name,
          quantity: item.quantity,
          unitCost: totalCost / item.quantity,
          unitPrice,
          lineTotal,
          allocations
        });
      }

      const subtotal = total;
      const discount = payload.discount == null
        ? 0
        : Math.round(payload.discount * 100) / 100;

      if (discount > subtotal + 1e-9) {
        throw new Error('الخصم أكبر من إجمالي الفاتورة');
      }

      const netTotal = Math.round((subtotal - discount) * 100) / 100;
      const customerId = payload.customerId == null
        ? null
        : payload.customerId;

      if (customerId !== null) {
        const customer = db.prepare(
          'SELECT id FROM customers WHERE id = ?'
        ).get(customerId);

        if (!customer) {
          throw new Error('العميل غير موجود');
        }
      }

      const hasPaymentSplit =
        payload.paidCash != null ||
        payload.paidCard != null ||
        payload.paidDeferred != null;

      let paidCash = netTotal;
      let paidCard = 0;
      let paidDeferred = 0;

      if (hasPaymentSplit) {
        paidCash = payload.paidCash == null
          ? 0
          : Math.round(payload.paidCash * 100) / 100;
        paidCard = payload.paidCard == null
          ? 0
          : Math.round(payload.paidCard * 100) / 100;
        paidDeferred = payload.paidDeferred == null
          ? 0
          : Math.round(payload.paidDeferred * 100) / 100;

        if (Math.abs(paidCash + paidCard + paidDeferred - netTotal) > 0.01) {
          throw new Error('مجموع المدفوع لا يساوي الصافي');
        }

        paidCash = Math.round((netTotal - paidCard - paidDeferred) * 100) / 100;

        if (paidCash < 0) {
          paidCard = Math.round((netTotal - paidDeferred) * 100) / 100;
          paidCash = 0;

          if (paidCard < 0) {
            paidDeferred = netTotal;
            paidCard = 0;
          }
        }
      }

      if (paidDeferred > 0 && customerId === null) {
        throw new Error('البيع الآجل يتطلب اختيار عميل');
      }

      const result = db.prepare(
        'INSERT INTO sales (total, discount, paid_cash, paid_card, customer_id, deferred_amount) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(netTotal, discount, paidCash, paidCard, customerId, paidDeferred);

      const saleId = Number(result.lastInsertRowid);

      stampCreatedBy('sales', saleId);

      if (customerId !== null) {
        db.prepare(`
          UPDATE sales
          SET customer_name = (
            SELECT name FROM customers WHERE id = ?
          )
          WHERE id = ?
        `).run(customerId, saleId);
      }

      const insertItem = db.prepare(`
        INSERT INTO sale_items (
          sale_id, medicine_id, medicine_name, quantity,
          unit_price, line_total, unit_cost, cost_recorded
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const insertAllocation = db.prepare(`
        INSERT INTO sale_item_batches (
          sale_item_id, batch_id, quantity, unit_cost
        )
        VALUES (?, ?, ?, ?)
      `);

      const updateBatch = db.prepare(`
        UPDATE batches
        SET quantity = quantity - ?
        WHERE id = ? AND quantity >= ?
      `);

      for (const item of details) {
        const itemResult = insertItem.run(
          saleId, item.id, item.name, item.quantity,
          item.unitPrice, item.lineTotal, item.unitCost, 1
        );

        const saleItemId = Number(itemResult.lastInsertRowid);

        for (const allocation of item.allocations) {
          const update = updateBatch.run(
            allocation.quantity, allocation.batchId, allocation.quantity
          );

          if (update.changes !== 1) {
            throw new Error('تعذر تحديث الدفعة');
          }

          insertAllocation.run(
            saleItemId, allocation.batchId,
            allocation.quantity, allocation.unitCost
          );
        }
      }

      if (paidCash > 0) {
        recordCashbox('in', 'sale', saleId, paidCash);
      }

      logAudit('sale_create', 'sales', saleId, 'فاتورة بيع بإجمالي ' + netTotal);

      return { saleId, total: netTotal, paidCash, paidCard, paidDeferred };
    });

    const result = completeSale();

    return {
      type: 'sale',
      id: result.saleId,
      total: result.total,
      paidCash: result.paidCash
    };
  }

  /* -------- sales:return — نسخة بنيوية من الـ Handler -------- */
  function opReturn() {
    // أصناف مباعة لها كمية قابلة للإرجاع بعد (مباعة − مرتجعة > 0)
    const candidates = db.prepare(`
      SELECT
        si.id AS sale_item_id,
        si.sale_id AS sale_id,
        si.quantity - COALESCE((
          SELECT SUM(sri.quantity)
          FROM sale_return_items sri
          WHERE sri.sale_item_id = si.id
        ), 0) AS remaining
      FROM sale_items si
      WHERE remaining > 0
    `).all();

    if (candidates.length === 0) {
      return null;
    }

    const saleIds = [...new Set(candidates.map((c) => c.sale_id))];
    const saleId = pick(saleIds);
    const saleItems = candidates.filter((c) => c.sale_id === saleId);
    const chosenCount = Math.min(saleItems.length, randInt(1, 2));
    const chosenItems = [];

    for (let i = 0; i < chosenCount; i++) {
      const candidate = saleItems[Math.floor(rng() * saleItems.length)];

      if (chosenItems.some((c) => c.sale_item_id === candidate.sale_item_id)) {
        continue;
      }

      chosenItems.push({
        saleItemId: candidate.sale_item_id,
        quantity: randInt(1, candidate.remaining)
      });
    }

    if (chosenItems.length === 0) {
      return null;
    }

    const data = { saleId, items: chosenItems, reason: 'محاكاة' };

    const completeReturn = db.transaction(() => {
      const sale = db.prepare(
        'SELECT id, total, customer_id, deferred_amount FROM sales WHERE id = ?'
      ).get(data.saleId);

      if (!sale) {
        throw new Error('فاتورة البيع غير موجودة');
      }

      const itemsSubtotal = db.prepare(`
        SELECT COALESCE(SUM(line_total), 0) AS subtotal
        FROM sale_items
        WHERE sale_id = ?
      `).get(data.saleId).subtotal;

      const previouslyRefunded = db.prepare(`
        SELECT COALESCE(SUM(total_refund), 0) AS refunded
        FROM sale_returns
        WHERE sale_id = ?
      `).get(data.saleId).refunded;

      const discountFactor = itemsSubtotal > 0
        ? sale.total / itemsSubtotal
        : 1;

      const CENTS_SAFE_LIMIT = 50000000;
      const netCentsTotal = Math.round(sale.total * 100);
      const subtotalCentsTotal = Math.round(itemsSubtotal * 100);
      const useCentsMath =
        netCentsTotal >= 0 &&
        netCentsTotal <= CENTS_SAFE_LIMIT &&
        subtotalCentsTotal <= CENTS_SAFE_LIMIT;

      const shareCumulativeCents = (cumCents, partCents) => {
        if (netCentsTotal <= 0 || partCents <= 0 || cumCents <= 0) {
          return 0;
        }

        return Math.floor(
          (2 * cumCents * partCents + netCentsTotal) /
            (2 * netCentsTotal)
        );
      };

      let refundAllowance = Math.max(
        0,
        Math.round((sale.total - previouslyRefunded) * 100) / 100
      );

      const returnedIds = new Set();
      let totalRefund = 0;

      const returnRecord = db.prepare(`
        INSERT INTO sale_returns (sale_id, reason)
        VALUES (?, ?)
      `).run(data.saleId, data.reason);

      const returnId = Number(returnRecord.lastInsertRowid);

      const getSaleItem = db.prepare(`
        SELECT *
        FROM sale_items
        WHERE id = ? AND sale_id = ?
      `);

      const getAllocations = db.prepare(`
        SELECT
          sib.id,
          sib.batch_id,
          sib.quantity,
          sib.unit_cost,
          sib.quantity - COALESCE((
            SELECT SUM(srib.quantity)
            FROM sale_return_item_batches srib
            JOIN sale_return_items sri
              ON sri.id = srib.sale_return_item_id
            WHERE sri.sale_item_id = sib.sale_item_id
              AND srib.batch_id = sib.batch_id
          ), 0) AS remaining_quantity
        FROM sale_item_batches sib
        WHERE sib.sale_item_id = ?
        ORDER BY sib.id ASC
      `);

      const insertReturnItem = db.prepare(`
        INSERT INTO sale_return_items (
          sale_return_id, sale_item_id, quantity, unit_price, line_total
        )
        VALUES (?, ?, ?, ?, ?)
      `);

      const insertReturnBatch = db.prepare(`
        INSERT INTO sale_return_item_batches (
          sale_return_item_id, batch_id, quantity, unit_cost
        )
        VALUES (?, ?, ?, ?)
      `);

      const updateBatch = db.prepare(`
        UPDATE batches
        SET quantity = quantity + ?
        WHERE id = ?
      `);

      for (const item of data.items) {
        returnedIds.add(item.saleItemId);

        const saleItem = getSaleItem.get(item.saleItemId, data.saleId);

        if (!saleItem) {
          throw new Error('الصنف غير موجود في فاتورة البيع');
        }

        const allocations = getAllocations.all(saleItem.id);
        const available = allocations.reduce(
          (sum, a) => sum + a.remaining_quantity, 0
        );

        if (item.quantity > available) {
          throw new Error('الكمية المرتجعة أكبر من المتبقية');
        }

        const grossLineTotal = item.quantity * saleItem.unit_price;
        let factoredLineTotal;

        if (useCentsMath && subtotalCentsTotal > 0) {
          const grossCents = Math.round(grossLineTotal * 100);

          factoredLineTotal = Math.floor(
            (2 * grossCents * netCentsTotal + subtotalCentsTotal) /
              (2 * subtotalCentsTotal)
          ) / 100;
        } else {
          factoredLineTotal =
            Math.round(grossLineTotal * discountFactor * 100) / 100;
        }

        const lineTotal = Math.max(
          0, Math.min(factoredLineTotal, refundAllowance)
        );

        refundAllowance =
          Math.round((refundAllowance - lineTotal) * 100) / 100;

        const returnItemResult = insertReturnItem.run(
          returnId, saleItem.id, item.quantity,
          saleItem.unit_price, lineTotal
        );

        const returnItemId = Number(returnItemResult.lastInsertRowid);

        let remaining = item.quantity;

        for (const allocation of allocations) {
          if (remaining === 0) break;

          const canReturn = Math.min(allocation.remaining_quantity, remaining);

          if (canReturn <= 0) continue;

          const update = updateBatch.run(canReturn, allocation.batch_id);

          if (update.changes !== 1) {
            throw new Error('تعذر إعادة الكمية للمخزون');
          }

          insertReturnBatch.run(
            returnItemId, allocation.batch_id,
            canReturn, allocation.unit_cost
          );

          remaining -= canReturn;
        }

        if (remaining !== 0) {
          throw new Error('تعذر توزيع كمية المرتجع على التشغيلات');
        }

        totalRefund += lineTotal;
      }

      totalRefund = Math.round(totalRefund * 100) / 100;

      const salePayment = db.prepare(
        'SELECT discount, paid_cash, paid_card FROM sales WHERE id = ?'
      ).get(data.saleId);

      const netTotal = sale.total;

      const effectiveCash =
        salePayment.paid_cash === null ||
        salePayment.paid_cash === undefined
          ? netTotal
          : salePayment.paid_cash;

      let cardRefund = 0;
      let deferredGross = 0;
      let cashPart = 0;
      let deferredGrossCents = null;

      if (useCentsMath) {
        const previouslyCents = Math.round(previouslyRefunded * 100);
        const totalRefundCents = Math.round(totalRefund * 100);
        const cardCentsTotal = Math.round((salePayment.paid_card || 0) * 100);
        const deferredCentsTotal = Math.round((sale.deferred_amount || 0) * 100);

        let cardRefundCents =
          shareCumulativeCents(
            previouslyCents + totalRefundCents, cardCentsTotal
          ) -
          shareCumulativeCents(previouslyCents, cardCentsTotal);

        let deferredGrossCentsCalc =
          shareCumulativeCents(
            previouslyCents + totalRefundCents, deferredCentsTotal
          ) -
          shareCumulativeCents(previouslyCents, deferredCentsTotal);

        let cashPartCents =
          totalRefundCents - cardRefundCents - deferredGrossCentsCalc;

        if (cashPartCents < 0) {
          cardRefundCents = Math.max(0, cardRefundCents + cashPartCents);
          cashPartCents =
            totalRefundCents - cardRefundCents - deferredGrossCentsCalc;

          if (cashPartCents < 0) {
            deferredGrossCentsCalc = totalRefundCents - cardRefundCents;
            cashPartCents = 0;
          }
        }

        cardRefund = cardRefundCents / 100;
        deferredGross = deferredGrossCentsCalc / 100;
        cashPart = cashPartCents / 100;
        deferredGrossCents = deferredGrossCentsCalc;
      } else if (netTotal > 0) {
        const cashShare = effectiveCash / netTotal;
        const cardShare = (salePayment.paid_card || 0) / netTotal;
        const deferredShare = (sale.deferred_amount || 0) / netTotal;

        const cardBefore = Math.round(previouslyRefunded * cardShare * 100) / 100;
        const cardAfter = Math.round(
          (previouslyRefunded + totalRefund) * cardShare * 100
        ) / 100;
        cardRefund = Math.round((cardAfter - cardBefore) * 100) / 100;

        const deferredBefore =
          Math.round(previouslyRefunded * deferredShare * 100) / 100;
        const deferredAfter = Math.round(
          (previouslyRefunded + totalRefund) * deferredShare * 100
        ) / 100;
        deferredGross = Math.round((deferredAfter - deferredBefore) * 100) / 100;

        cashPart = Math.round(
          (totalRefund - cardRefund - deferredGross) * 100
        ) / 100;

        if (cashPart < 0) {
          cardRefund = Math.max(
            0, Math.round((cardRefund + cashPart) * 100) / 100
          );
          cashPart = Math.round(
            (totalRefund - cardRefund - deferredGross) * 100
          ) / 100;

          if (cashPart < 0) {
            deferredGross = Math.round(
              (totalRefund - cardRefund) * 100
            ) / 100;
            cashPart = 0;
          }
        }
      }

      let deferredCredit = deferredGross;

      if (sale.customer_id) {
        const debtRow = db.prepare(`
          SELECT
            COALESCE((
              SELECT SUM(deferred_amount)
              FROM sales
              WHERE customer_id = ?
            ), 0)
            - COALESCE((
              SELECT SUM(amount)
              FROM customer_payments
              WHERE customer_id = ?
            ), 0)
            - COALESCE((
              SELECT SUM(sr.deferred_credit)
              FROM sale_returns sr
              JOIN sales s ON s.id = sr.sale_id
              WHERE s.customer_id = ?
            ), 0) AS balance
        `).get(sale.customer_id, sale.customer_id, sale.customer_id);

        const currentDebt = Math.round(
          (debtRow ? debtRow.balance : 0) * 100
        ) / 100;

        if (deferredGrossCents !== null) {
          const currentDebtCents = Math.round(currentDebt * 100);

          deferredCredit = Math.max(
            0, Math.min(deferredGrossCents, currentDebtCents)
          ) / 100;
        } else {
          deferredCredit = Math.max(0, Math.min(deferredGross, currentDebt));
          deferredCredit = Math.round(deferredCredit * 100) / 100;
        }
      }

      const deferredExcess = Math.round(
        (deferredGross - deferredCredit) * 100
      ) / 100;
      const cashRefund = Math.round((cashPart + deferredExcess) * 100) / 100;

      db.prepare(`
        UPDATE sale_returns
        SET total_refund = ?, cash_refund = ?, card_refund = ?,
            deferred_credit = ?
        WHERE id = ?
      `).run(totalRefund, cashRefund, cardRefund, deferredCredit, returnId);

      stampCreatedBy('sale_returns', returnId);

      if (cashRefund > 0) {
        recordCashbox('out', 'sale_return', returnId, cashRefund);
      }

      logAudit(
        'sale_return', 'sale_returns', returnId,
        'مرتجع بيع لفاتورة ' + data.saleId + ' بمبلغ مسترد ' + totalRefund
      );

      return { returnId, totalRefund, cashRefund };
    });

    const result = completeReturn();

    return {
      type: 'return',
      id: result.returnId,
      totalRefund: result.totalRefund,
      cashRefund: result.cashRefund
    };
  }

  /* -------- purchases:complete — نسخة بنيوية من الـ Handler -------- */
  function opPurchase(forcedItems) {
    const medicineIds = db.prepare(
      'SELECT id FROM medicines WHERE is_archived = 0'
    ).all().map((row) => row.id);

    const supplier = db.prepare('SELECT id FROM suppliers LIMIT 1').get();

    const items = forcedItems || (() => {
      const count = randInt(1, 3);
      const chosen = new Set();

      while (chosen.size < count) {
        chosen.add(pick(medicineIds));
      }

      return [...chosen].map((medicineId) => {
        const purchasePrice = money(3, 60);

        return {
          medicineId,
          quantity: randInt(10, 40),
          batchNumber: 'FZ-' + randInt(1000, 999999),
          expiryDate: futureExpiry(),
          purchasePrice,
          sellingPrice: Math.round(purchasePrice * (1.2 + rng() * 0.5) * 100) / 100
        };
      });
    })();

    const purchase = {
      supplierId: supplier.id,
      invoiceNumber: 'INV-' + randInt(10000, 99999),
      items
    };

    const completePurchase = db.transaction(() => {
      let total = 0;

      for (const item of purchase.items) {
        if (!isValidFutureExpiryDate(item.expiryDate)) {
          throw new Error('تاريخ صلاحية غير صحيح');
        }

        const medicine = db.prepare(
          'SELECT id, name, is_archived FROM medicines WHERE id = ?'
        ).get(item.medicineId);

        if (!medicine || medicine.is_archived) {
          throw new Error('أحد الأدوية غير موجود أو مؤرشف');
        }

        item.purchasePrice = Math.round(item.purchasePrice * 100) / 100;
        item.sellingPrice = Math.round(item.sellingPrice * 100) / 100;

        total += item.quantity * item.purchasePrice;
      }

      total = Math.round(total * 100) / 100;

      const result = db.prepare(`
        INSERT INTO purchases (supplier_id, invoice_number, total, notes)
        VALUES (?, ?, ?, ?)
      `).run(purchase.supplierId, purchase.invoiceNumber, total, null);

      const purchaseId = Number(result.lastInsertRowid);

      stampCreatedBy('purchases', purchaseId);

      for (const item of purchase.items) {
        const batchResult = db.prepare(`
          INSERT INTO batches (
            medicine_id, batch_number, quantity,
            purchase_price, selling_price, expiry_date
          )
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(
          item.medicineId, item.batchNumber, item.quantity,
          item.purchasePrice, item.sellingPrice, item.expiryDate
        );

        const batchId = Number(batchResult.lastInsertRowid);

        db.prepare(`
          INSERT INTO purchase_items (
            purchase_id, medicine_id, batch_id, quantity,
            purchase_price, selling_price, expiry_date
          )
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          purchaseId, item.medicineId, batchId, item.quantity,
          item.purchasePrice, item.sellingPrice, item.expiryDate
        );

        db.prepare(`
          UPDATE medicines
          SET selling_price = ?
          WHERE id = ?
        `).run(item.sellingPrice, item.medicineId);
      }

      if (total > 0) {
        recordCashbox('out', 'purchase', purchaseId, total);
      }

      logAudit(
        'purchase_create', 'purchases', purchaseId,
        'فاتورة شراء بإجمالي ' + total
      );

      return { purchaseId, total };
    });

    const result = completePurchase();

    return { type: 'purchase', id: result.purchaseId, total: result.total };
  }

  /* -------- customers:recordPayment — نسخة بنيوية -------- */
  function opPayment() {
    const customers = db.prepare('SELECT id, name FROM customers').all();

    if (customers.length === 0) {
      return null;
    }

    const customer = pick(customers);
    const amount = money(5, 200);

    const recordPayment = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO customer_payments (customer_id, amount, notes)
        VALUES (?, ?, ?)
      `).run(customer.id, amount, null);

      const paymentId = Number(result.lastInsertRowid);

      stampCreatedBy('customer_payments', paymentId);

      recordCashbox('in', 'customer_payment', paymentId, amount);

      logAudit(
        'customer_payment', 'customer_payments', paymentId,
        'دفعة آجل من العميل ' + customer.name + ' بمبلغ ' + amount
      );

      return paymentId;
    });

    const id = recordPayment();

    return { type: 'payment', id, amount, customerId: customer.id };
  }

  /* -------- expenses:add — نسخة بنيوية -------- */
  function opExpense() {
    const titles = ['كهرباء', 'إيجار', 'نقل وتوصيل', 'صيانة', 'قرطاسية', 'نظافة'];
    const title = pick(titles);
    const amount = money(5, 300);
    const category = 'تشغيل';

    const addExpense = db.transaction(() => {
      const result = db.prepare(`
        INSERT INTO expenses (title, amount, category, notes)
        VALUES (?, ?, ?, ?)
      `).run(title, amount, category, '');

      const expenseId = Number(result.lastInsertRowid);

      stampCreatedBy('expenses', expenseId);

      recordCashbox('out', 'expense', expenseId, amount, title);

      logAudit(
        'expense_add', 'expenses', expenseId,
        'مصروف: ' + title + ' — ' + amount
      );

      return expenseId;
    });

    const id = addExpense();

    return { type: 'expense', id, amount };
  }

  /* -------- inventory:adjust — نسخة بنيوية -------- */
  function opCount() {
    const batches = db.prepare(
      'SELECT id, quantity FROM batches'
    ).all();

    if (batches.length === 0) {
      return null;
    }

    const batch = pick(batches);
    const delta = randInt(-3, 3);
    const countedQuantity = Math.max(0, batch.quantity + delta);
    const reason = countedQuantity !== batch.quantity ? 'جرد محاكاة' : '';

    const applyCount = db.transaction(() => {
      const fresh = db.prepare(`
        SELECT b.*, m.name AS medicine_name
        FROM batches b
        JOIN medicines m ON m.id = b.medicine_id
        WHERE b.id = ?
      `).get(batch.id);

      const systemQuantity = fresh.quantity;
      const difference = countedQuantity - systemQuantity;

      if (difference !== 0 && !reason) {
        throw new Error('سبب التسوية مطلوب');
      }

      const countResult = db.prepare(`
        INSERT INTO inventory_counts (
          medicine_id, batch_id, counted_quantity,
          system_quantity, difference, reason
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        fresh.medicine_id, fresh.id, countedQuantity,
        systemQuantity, difference, reason || null
      );

      const update = db.prepare(`
        UPDATE batches
        SET quantity = ?
        WHERE id = ?
      `).run(countedQuantity, fresh.id);

      if (update.changes !== 1) {
        throw new Error('تعذر تحديث كمية التشغيلة');
      }

      const countId = Number(countResult.lastInsertRowid);

      stampCreatedBy('inventory_counts', countId);

      logAudit(
        'inventory_adjust', 'inventory_counts', countId,
        'جرد تشغيلة ' + fresh.batch_number + ': نظام ' +
          systemQuantity + ' / فعلي ' + countedQuantity +
          ' / فرق ' + difference
      );

      return countId;
    });

    const id = applyCount();

    return { type: 'count', id, batchId: batch.id, countedQuantity };
  }

  /* -------- التهيئة الأولية (مرة واحدة لكل حملة) -------- */
  function seedIfNeeded(journal) {
    const done = db.prepare(
      "SELECT value FROM settings WHERE key = 'crash_fuzz_seeded'"
    ).get();

    if (done) {
      return;
    }

    db.prepare(`
      INSERT INTO users (username, display_name, password_hash, role)
      VALUES ('owner', 'المالك', 'scrypt:demo:demo', 'owner')
    `).run();

    db.prepare('INSERT INTO suppliers (name) VALUES (?)')
      .run('مورد المحاكاة');

    const medicineNames = [
      'باراسيتامول 500', 'أموكسيسيلين 250', 'إيبوبروفين 400',
      'فيتامين د 1000', 'أوميبرازول 20', 'سيتريزين 10',
      'أسبرين 100', 'ميتفورمين 850'
    ];

    const medicineIds = medicineNames.map((name, i) => Number(
      db.prepare(
        'INSERT INTO medicines (name, barcode, selling_price, min_stock) VALUES (?, ?, ?, 10)'
      ).run(name, '62230000' + (1000 + i), 10 + i * 3.75).lastInsertRowid
    ));

    const customerIds = ['عميل آجل 1', 'عميل آجل 2', 'عميل آجل 3', 'عميل آجل 4']
      .map((name) => Number(
        db.prepare('INSERT INTO customers (name) VALUES (?)')
          .run(name).lastInsertRowid
      ));

    // تخزين أولي عبر عمليات شراء إنتاجية الشكل
    for (const medicineId of medicineIds) {
      journal(opPurchase([{
        medicineId,
        quantity: randInt(60, 120),
        batchNumber: 'SEED-' + medicineId + '-A',
        expiryDate: futureExpiry(),
        purchasePrice: money(4, 40),
        sellingPrice: money(12, 70)
      }]));
      journal(opPurchase([{
        medicineId,
        quantity: randInt(40, 90),
        batchNumber: 'SEED-' + medicineId + '-B',
        expiryDate: futureExpiry(),
        purchasePrice: money(4, 40),
        sellingPrice: money(12, 70)
      }]));
    }

    // مبيعات أولية (منها آجلة) حتى توجد مرتجعات ودفعات من أول قتلة
    for (let i = 0; i < 6; i++) {
      journal(opSale());
    }

    journal(opPayment());
    journal(opExpense());
    void customerIds;

    db.prepare(
      "INSERT INTO settings (key, value) VALUES ('crash_fuzz_seeded', '1')"
    ).run();
  }

  /* -------- حلقة الكتابة المتواصلة -------- */
  const journalFd = fs.openSync(journalPath, 'a');
  let opCounter = 0;

  function journal(entry) {
    if (!entry) {
      return;
    }

    entry.n = ++opCounter;
    fs.writeSync(journalFd, JSON.stringify(entry) + '\n');
  }

  seedIfNeeded(journal);

  // استئناف عدّاد العمليات من السجل عند إعادة إقلاع الابن
  try {
    const lines = fs.readFileSync(journalPath, 'utf8')
      .split('\n').filter((line) => line.trim().length > 0);

    opCounter = lines.length;
  } catch (error) {
    opCounter = 0;
  }

  console.log('READY');

  const OPS = [
    ['sale', 40, opSale],
    ['return', 15, opReturn],
    ['purchase', 15, opPurchase],
    ['payment', 12, opPayment],
    ['expense', 10, opExpense],
    ['count', 8, opCount]
  ];

  const totalWeight = OPS.reduce((sum, op) => sum + op[1], 0);

  for (;;) {
    let roll = rng() * totalWeight;
    let chosen = OPS[OPS.length - 1];

    for (const op of OPS) {
      roll -= op[1];

      if (roll <= 0) {
        chosen = op;
        break;
      }
    }

    fs.writeFileSync(
      statusPath,
      JSON.stringify({ op: chosen[0], n: opCounter + 1 })
    );

    try {
      journal(chosen[2]());
    } catch (error) {
      // عملية رفضها منطق الـ Handler (نقص مخزون لحظي ونحوه):
      // تراجع كامل بطبيعة المعاملة — ليست فشلًا، نتابع.
    }
  }
}

/* =====================================================================
   وضع الأب: التحقق الشامل بعد كل قتلة
   ===================================================================== */
function verifyDatabase(db, journalState) {
  const failures = [];
  const fail = (check, detail) => failures.push({ check, detail });

  // 1) السلامة البنيوية والمرجعية
  const integrity = db.pragma('integrity_check', { simple: true });

  if (integrity !== 'ok') {
    fail('integrity_check', String(integrity));
  }

  const fkViolations = db.pragma('foreign_key_check');

  if (fkViolations.length > 0) {
    fail('foreign_key_check', JSON.stringify(fkViolations.slice(0, 3)));
  }

  const count = (sql, ...params) =>
    db.prepare(sql).get(...params).c;

  // 2) ذرّية البيع: بنود لكل فاتورة، إجمالي = بنود − خصم،
  //    تخصيصات التشغيلات = كميات البنود، حركة الخزينة = الكاش
  let c = count(`
    SELECT COUNT(*) AS c FROM sales s
    WHERE NOT EXISTS (SELECT 1 FROM sale_items WHERE sale_id = s.id)
  `);

  if (c > 0) fail('sale_without_items', c + ' sales');

  c = count(`
    SELECT COUNT(*) AS c FROM (
      SELECT s.id
      FROM sales s
      JOIN (
        SELECT sale_id, SUM(line_total) AS st
        FROM sale_items GROUP BY sale_id
      ) x ON x.sale_id = s.id
      WHERE ABS(ROUND((x.st - s.discount - s.total) * 100)) > 1
    )
  `);

  if (c > 0) fail('sale_total_mismatch', c + ' sales');

  c = count(`
    SELECT COUNT(*) AS c
    FROM sale_items si
    LEFT JOIN (
      SELECT sale_item_id, SUM(quantity) AS q
      FROM sale_item_batches GROUP BY sale_item_id
    ) a ON a.sale_item_id = si.id
    WHERE COALESCE(a.q, 0) != si.quantity
  `);

  if (c > 0) fail('sale_item_allocations_mismatch', c + ' items');

  c = count(`
    SELECT COUNT(*) AS c FROM sales s
    WHERE (CASE WHEN s.paid_cash IS NULL THEN s.total ELSE s.paid_cash END) > 0
      AND NOT EXISTS (
        SELECT 1 FROM cashbox_transactions ct
        WHERE ct.source = 'sale' AND ct.reference_id = s.id
          AND ROUND(ct.amount * 100) =
              ROUND((CASE WHEN s.paid_cash IS NULL THEN s.total ELSE s.paid_cash END) * 100)
      )
  `);

  if (c > 0) fail('sale_cashbox_missing_or_wrong', c + ' sales');

  c = count(`
    SELECT COUNT(*) AS c FROM cashbox_transactions ct
    WHERE ct.source = 'sale'
      AND NOT EXISTS (
        SELECT 1 FROM sales s
        WHERE s.id = ct.reference_id
          AND ROUND((CASE WHEN s.paid_cash IS NULL THEN s.total ELSE s.paid_cash END) * 100)
              = ROUND(ct.amount * 100)
          AND (CASE WHEN s.paid_cash IS NULL THEN s.total ELSE s.paid_cash END) > 0
      )
  `);

  if (c > 0) fail('cashbox_sale_orphan', c + ' rows');

  c = count(`
    SELECT COUNT(*) AS c FROM sales
    WHERE paid_cash IS NOT NULL
      AND ABS(ROUND((paid_cash + paid_card + deferred_amount - total) * 100)) > 1
  `);

  if (c > 0) fail('sale_payment_split_mismatch', c + ' sales');

  c = count(`
    SELECT COUNT(*) AS c FROM sales
    WHERE deferred_amount > total + 0.011 OR total < -0.001
  `);

  if (c > 0) fail('sale_amounts_insane', c + ' sales');

  // 3) ذرّية المرتجع: إجمالي = بنود، أجزاء الاسترداد = الإجمالي،
  //    تخصيصات = كميات، خزينة = النقدي، تراكمي الفاتورة ≤ صافيها
  c = count(`
    SELECT COUNT(*) AS c FROM sale_returns sr
    WHERE NOT EXISTS (
      SELECT 1 FROM sale_return_items WHERE sale_return_id = sr.id
    )
  `);

  if (c > 0) fail('return_without_items', c + ' returns');

  c = count(`
    SELECT COUNT(*) AS c FROM (
      SELECT sr.id
      FROM sale_returns sr
      JOIN (
        SELECT sale_return_id, SUM(line_total) AS st
        FROM sale_return_items GROUP BY sale_return_id
      ) x ON x.sale_return_id = sr.id
      WHERE ABS(ROUND((x.st - sr.total_refund) * 100)) > 1
    )
  `);

  if (c > 0) fail('return_total_mismatch', c + ' returns');

  c = count(`
    SELECT COUNT(*) AS c
    FROM sale_return_items sri
    LEFT JOIN (
      SELECT sale_return_item_id, SUM(quantity) AS q
      FROM sale_return_item_batches GROUP BY sale_return_item_id
    ) a ON a.sale_return_item_id = sri.id
    WHERE COALESCE(a.q, 0) != sri.quantity
  `);

  if (c > 0) fail('return_item_allocations_mismatch', c + ' items');

  c = count(`
    SELECT COUNT(*) AS c FROM sale_returns
    WHERE ABS(ROUND((cash_refund + card_refund + deferred_credit - total_refund) * 100)) > 1
  `);

  if (c > 0) fail('return_split_mismatch', c + ' returns');

  c = count(`
    SELECT COUNT(*) AS c FROM sale_returns sr
    WHERE sr.cash_refund > 0
      AND NOT EXISTS (
        SELECT 1 FROM cashbox_transactions ct
        WHERE ct.source = 'sale_return' AND ct.reference_id = sr.id
          AND ROUND(ct.amount * 100) = ROUND(sr.cash_refund * 100)
      )
  `);

  if (c > 0) fail('return_cashbox_missing_or_wrong', c + ' returns');

  c = count(`
    SELECT COUNT(*) AS c FROM (
      SELECT s.id
      FROM sales s
      JOIN sale_returns sr ON sr.sale_id = s.id
      GROUP BY s.id
      HAVING SUM(sr.total_refund) > s.total + 0.011
    )
  `);

  if (c > 0) fail('sale_over_refunded', c + ' sales');

  // 4) ذرّية الشراء: بنود لكل فاتورة، إجمالي = بنود، خزينة = الإجمالي
  c = count(`
    SELECT COUNT(*) AS c FROM purchases p
    WHERE NOT EXISTS (
      SELECT 1 FROM purchase_items WHERE purchase_id = p.id
    )
  `);

  if (c > 0) fail('purchase_without_items', c + ' purchases');

  c = count(`
    SELECT COUNT(*) AS c FROM (
      SELECT p.id
      FROM purchases p
      JOIN (
        SELECT purchase_id, SUM(quantity * purchase_price) AS st
        FROM purchase_items GROUP BY purchase_id
      ) x ON x.purchase_id = p.id
      WHERE ABS(ROUND((x.st - p.total) * 100)) > 1
    )
  `);

  if (c > 0) fail('purchase_total_mismatch', c + ' purchases');

  c = count(`
    SELECT COUNT(*) AS c FROM purchases p
    WHERE p.total > 0
      AND NOT EXISTS (
        SELECT 1 FROM cashbox_transactions ct
        WHERE ct.source = 'purchase' AND ct.reference_id = p.id
          AND ROUND(ct.amount * 100) = ROUND(p.total * 100)
      )
  `);

  if (c > 0) fail('purchase_cashbox_missing_or_wrong', c + ' purchases');

  // 5) المصروفات والدفعات: حركة خزينة مطابقة لكل صف
  c = count(`
    SELECT COUNT(*) AS c FROM expenses e
    WHERE NOT EXISTS (
      SELECT 1 FROM cashbox_transactions ct
      WHERE ct.source = 'expense' AND ct.reference_id = e.id
        AND ROUND(ct.amount * 100) = ROUND(e.amount * 100)
    )
  `);

  if (c > 0) fail('expense_cashbox_missing_or_wrong', c + ' expenses');

  c = count(`
    SELECT COUNT(*) AS c FROM customer_payments cp
    WHERE NOT EXISTS (
      SELECT 1 FROM cashbox_transactions ct
      WHERE ct.source = 'customer_payment' AND ct.reference_id = cp.id
        AND ROUND(ct.amount * 100) = ROUND(cp.amount * 100)
    )
  `);

  if (c > 0) fail('payment_cashbox_missing_or_wrong', c + ' payments');

  // 6) ثابت التشغيلات الشامل: الكمية الحالية = مشتريات − مبيعات
  //    + مرتجعات + فروقات الجرد، ولا كمية سالبة أبدًا
  c = count(`
    SELECT COUNT(*) AS c
    FROM batches b
    LEFT JOIN (
      SELECT batch_id, SUM(quantity) AS q
      FROM purchase_items GROUP BY batch_id
    ) pi ON pi.batch_id = b.id
    LEFT JOIN (
      SELECT batch_id, SUM(quantity) AS q
      FROM sale_item_batches GROUP BY batch_id
    ) sa ON sa.batch_id = b.id
    LEFT JOIN (
      SELECT batch_id, SUM(quantity) AS q
      FROM sale_return_item_batches GROUP BY batch_id
    ) ra ON ra.batch_id = b.id
    LEFT JOIN (
      SELECT batch_id, SUM(difference) AS q
      FROM inventory_counts GROUP BY batch_id
    ) ic ON ic.batch_id = b.id
    WHERE b.quantity !=
      COALESCE(pi.q, 0) - COALESCE(sa.q, 0) +
      COALESCE(ra.q, 0) + COALESCE(ic.q, 0)
  `);

  if (c > 0) fail('batch_quantity_invariant', c + ' batches');

  c = count('SELECT COUNT(*) AS c FROM batches WHERE quantity < 0');

  if (c > 0) fail('batch_negative_quantity', c + ' batches');

  // 7) متانة الالتزامات: كل ما في السجل يجب أن يكون في القاعدة
  //    بنفس القيم (يُفحص الجديد فقط تراكميًا).
  const journalPath = journalState.path;

  if (fs.existsSync(journalPath)) {
    const lines = fs.readFileSync(journalPath, 'utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0);

    for (let i = journalState.verified; i < lines.length; i++) {
      let entry;

      try {
        entry = JSON.parse(lines[i]);
      } catch (error) {
        // سطر أخير ممزق بقطع أثناء الكتابة نفسها — ليس التزامًا
        // مُسجَّلًا؛ نتوقف عنده ونعيد فحصه في الدورة التالية.
        break;
      }

      let row = null;

      if (entry.type === 'sale') {
        row = db.prepare(
          'SELECT total, paid_cash FROM sales WHERE id = ?'
        ).get(entry.id);

        if (!row || cents(row.total) !== cents(entry.total) ||
            cents(row.paid_cash || 0) !== cents(entry.paidCash)) {
          fail('journal_sale_lost', JSON.stringify(entry));
        }
      } else if (entry.type === 'return') {
        row = db.prepare(
          'SELECT total_refund, cash_refund FROM sale_returns WHERE id = ?'
        ).get(entry.id);

        if (!row || cents(row.total_refund) !== cents(entry.totalRefund) ||
            cents(row.cash_refund) !== cents(entry.cashRefund)) {
          fail('journal_return_lost', JSON.stringify(entry));
        }
      } else if (entry.type === 'purchase') {
        row = db.prepare(
          'SELECT total FROM purchases WHERE id = ?'
        ).get(entry.id);

        if (!row || cents(row.total) !== cents(entry.total)) {
          fail('journal_purchase_lost', JSON.stringify(entry));
        }
      } else if (entry.type === 'payment') {
        row = db.prepare(
          'SELECT amount, customer_id FROM customer_payments WHERE id = ?'
        ).get(entry.id);

        if (!row || cents(row.amount) !== cents(entry.amount) ||
            row.customer_id !== entry.customerId) {
          fail('journal_payment_lost', JSON.stringify(entry));
        }
      } else if (entry.type === 'expense') {
        row = db.prepare(
          'SELECT amount FROM expenses WHERE id = ?'
        ).get(entry.id);

        if (!row || cents(row.amount) !== cents(entry.amount)) {
          fail('journal_expense_lost', JSON.stringify(entry));
        }
      } else if (entry.type === 'count') {
        row = db.prepare(
          'SELECT batch_id, counted_quantity FROM inventory_counts WHERE id = ?'
        ).get(entry.id);

        if (!row || row.batch_id !== entry.batchId ||
            row.counted_quantity !== entry.countedQuantity) {
          fail('journal_count_lost', JSON.stringify(entry));
        }
      }

      journalState.verified = i + 1;
    }
  }

  return failures;
}

/* =====================================================================
   وضع فحص التحميل: يفتح database.js على مجلد معطى ويطبع النتيجة
   (يُستخدم لسيناريو القاعدة الفاسدة في عملية منفصلة نظيفة)
   ===================================================================== */
function runLoadCheck(dir) {
  const Module = require('module');

  const electronStub = { app: { getPath: () => dir } };
  const originalLoad = Module._load;

  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return electronStub;
    }

    return originalLoad.apply(this, arguments);
  };

  try {
    const db = require(path.join(__dirname, '..', '..', 'database.js'));
    const integrity = db.pragma('integrity_check', { simple: true });

    console.log('LOADED integrity=' + integrity);
    db.close();
    process.exit(integrity === 'ok' ? 0 : 2);
  } catch (error) {
    console.log('REFUSED: ' + String(error.message || error).slice(0, 200));
    process.exit(1);
  }
}

/* =====================================================================
   وضع الأب: الحملة + سيناريو الفساد الصفحي
   ===================================================================== */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function spawnChild(workdir, seed) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [__filename, '--child', workdir, String(seed)],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error(
          'child READY timeout; stderr tail: ' + stderr.slice(-500)
        ));
      }
    }, 60000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();

      if (!settled && stdout.includes('READY')) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, getStderr: () => stderr });
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });

    child.on('exit', (code, signal) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(
          'child exited before READY (code=' + code +
          ', signal=' + signal + '); stderr tail: ' + stderr.slice(-500)
        ));
      }
    });
  });
}

async function runParent() {
  const Database = require('better-sqlite3');

  const startedAt = Date.now();
  let passed = 0;
  let failed = 0;

  const check = (name, condition, detail) => {
    if (condition) {
      passed += 1;
      console.log('  PASS  ' + name);
    } else {
      failed += 1;
      console.log('  FAIL  ' + name + (detail ? '  ' + detail : ''));
    }
  };

  const workdir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'pharmacy-crash-fuzz-')
  );
  const dbFile = path.join(workdir, 'pharmacy.db');
  const journalPath = path.join(workdir, 'journal.jsonl');
  const statusPath = path.join(workdir, 'status.json');

  console.log('Crash fuzz workdir: ' + workdir);
  console.log(
    'Master seed: 0x' + MASTER_SEED.toString(16).toUpperCase() +
    ' — target kills: ' + TARGET_KILLS
  );

  const parentRng = mulberry32(MASTER_SEED);
  const journalState = { path: journalPath, verified: 0 };
  const killByOp = {};
  const committedByType = {};
  let pragmasChecked = false;
  let firstFailure = null;

  for (let killIndex = 1; killIndex <= TARGET_KILLS; killIndex++) {
    const childSeed = Math.floor(parentRng() * 0x7fffffff);
    const killDelay = Math.floor(parentRng() * (MAX_KILL_DELAY_MS + 1));

    let handle;

    try {
      handle = await spawnChild(workdir, childSeed);
    } catch (error) {
      firstFailure = {
        killIndex,
        check: 'child_startup',
        detail: String(error.message || error)
      };
      break;
    }

    if (!pragmasChecked) {
      pragmasChecked = true;

      try {
        const pragmas = JSON.parse(
          fs.readFileSync(path.join(workdir, 'pragmas.json'), 'utf8')
        );

        console.log('Live pragmas from database.js: ' +
          JSON.stringify(pragmas));
        check('journal_mode is WAL (live)', pragmas.journal_mode === 'wal',
          String(pragmas.journal_mode));
        check('synchronous is FULL=2 (live)', pragmas.synchronous === 2,
          String(pragmas.synchronous));
        check('foreign_keys is ON (live)', pragmas.foreign_keys === 1,
          String(pragmas.foreign_keys));
      } catch (error) {
        check('pragmas.json readable', false, String(error));
      }
    }

    await sleep(killDelay);

    let inFlight = 'unknown';

    try {
      inFlight = JSON.parse(fs.readFileSync(statusPath, 'utf8')).op;
    } catch (error) {
      // لم يبدأ أي عملية بعد — القتل وقع أثناء الإقلاع/التهيئة
      inFlight = 'startup';
    }

    killByOp[inFlight] = (killByOp[inFlight] || 0) + 1;

    handle.child.kill('SIGKILL');
    await new Promise((resolve) => handle.child.on('exit', resolve));

    let failures;

    try {
      const db = new Database(dbFile);
      failures = verifyDatabase(db, journalState);
      db.close();
    } catch (error) {
      failures = [{
        check: 'verify_open',
        detail: String(error.message || error)
      }];
    }

    if (failures.length > 0) {
      firstFailure = {
        killIndex,
        inFlight,
        failures,
        stderr: handle.getStderr()
      };
      break;
    }

    if (killIndex % 100 === 0 || killIndex === 1) {
      // عدّ العمليات الملتزمة من السجل للتقدم فقط
      let committed = 0;

      try {
        committed = fs.readFileSync(journalPath, 'utf8')
          .split('\n').filter((line) => line.trim().length > 0).length;
      } catch (error) {
        committed = 0;
      }

      console.log(
        '  ... ' + killIndex + '/' + TARGET_KILLS + ' kills clean' +
        ' — committed ops so far: ' + committed +
        ' — elapsed ' + Math.round((Date.now() - startedAt) / 1000) + 's'
      );
    }
  }

  if (firstFailure) {
    failed += 1;
    console.log(
      '\nFIRST FAILURE at kill #' + firstFailure.killIndex +
      ' (in-flight: ' + (firstFailure.inFlight || '?') + '):'
    );
    console.log(JSON.stringify(firstFailure, null, 2));
    console.log('Workdir preserved for forensics: ' + workdir);
  } else {
    check(
      'all ' + TARGET_KILLS + ' kills passed every invariant',
      true
    );
  }

  // إحصاءات الحملة من السجل
  try {
    const lines = fs.readFileSync(journalPath, 'utf8')
      .split('\n').filter((line) => line.trim().length > 0);

    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        committedByType[entry.type] =
          (committedByType[entry.type] || 0) + 1;
      } catch (error) {
        // سطر أخير ممزق — ليس التزامًا مسجلًا
      }
    }
  } catch (error) {
    // لا سجل بعد
  }

  console.log('Kills by in-flight op: ' + JSON.stringify(killByOp));
  console.log('Committed ops by type: ' + JSON.stringify(committedByType));

  let finalDbSize = 0;

  try {
    const db = new Database(dbFile);
    const finalFailures = verifyDatabase(db, journalState);

    check(
      'final full verification clean',
      finalFailures.length === 0,
      JSON.stringify(finalFailures.slice(0, 3))
    );

    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();
    finalDbSize = fs.statSync(dbFile).size;
  } catch (error) {
    check('final verification ran', false, String(error));
  }

  console.log(
    'Final DB size: ' + (finalDbSize / 1024 / 1024).toFixed(2) + ' MB'
  );

  /* -------- سيناريو الفساد الصفحي -------- */
  console.log('\nPage-corruption scenario (on copies of the final DB):');

  const corruptBase = fs.mkdtempSync(
    path.join(os.tmpdir(), 'pharmacy-crash-corrupt-')
  );

  const pageSize = (() => {
    const db = new Database(dbFile, { readonly: true });
    const size = db.pragma('page_size', { simple: true });
    const count = db.pragma('page_count', { simple: true });
    db.close();
    return { size, count };
  })();

  const corruptRng = mulberry32(MASTER_SEED ^ 0x5eed);

  const trials = [
    {
      name: 'garbage header (first 512 bytes randomized)',
      apply(buffer) {
        for (let i = 0; i < 512 && i < buffer.length; i++) {
          buffer[i] = Math.floor(corruptRng() * 256);
        }
      }
    },
    {
      name: 'one full interior page randomized',
      apply(buffer) {
        const page = 2 + Math.floor(
          corruptRng() * Math.max(1, pageSize.count - 2)
        );
        const start = page * pageSize.size;

        for (let i = start; i < start + pageSize.size && i < buffer.length; i++) {
          buffer[i] = Math.floor(corruptRng() * 256);
        }
      }
    },
    {
      name: 'one full late page randomized',
      apply(buffer) {
        const page = Math.max(
          2, pageSize.count - 1 - Math.floor(corruptRng() * 3)
        );
        const start = page * pageSize.size;

        for (let i = start; i < start + pageSize.size && i < buffer.length; i++) {
          buffer[i] = Math.floor(corruptRng() * 256);
        }
      }
    }
  ];

  for (const trial of trials) {
    const trialDir = fs.mkdtempSync(path.join(corruptBase, 'trial-'));
    const buffer = fs.readFileSync(dbFile);

    trial.apply(buffer);
    fs.writeFileSync(path.join(trialDir, 'pharmacy.db'), buffer);

    const result = await new Promise((resolve) => {
      const proc = spawn(
        process.execPath,
        [__filename, '--loadcheck', trialDir],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );

      let out = '';

      proc.stdout.on('data', (chunk) => { out += chunk.toString(); });
      proc.on('exit', (code) => resolve({ code, out: out.trim() }));
    });

    const refused = result.code !== 0 || result.out.startsWith('REFUSED');

    check(
      'corruption detected & startup refused: ' + trial.name,
      refused,
      'exit=' + result.code + ' out=' + result.out.slice(0, 120)
    );
  }

  console.log(
    '\nCrash fuzz: ' + passed + ' passed, ' + failed + ' failed' +
    ' — total elapsed ' +
    Math.round((Date.now() - startedAt) / 1000) + 's'
  );

  process.exit(failed === 0 ? 0 : 1);
}

/* ===================================================================== */
const args = process.argv.slice(2);

if (args[0] === '--child') {
  runChild(args[1], Number(args[2]));
} else if (args[0] === '--loadcheck') {
  runLoadCheck(args[1]);
} else {
  runParent().catch((error) => {
    console.error('Crash fuzz parent crashed:', error);
    process.exit(1);
  });
}
