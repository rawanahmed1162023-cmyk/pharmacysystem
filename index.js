const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

let db;

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: 'نظام إدارة الصيدلية',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(() => {
  db = require('./database');

ipcMain.handle('medicines:getAll', (event, options) => {
  const includeArchived = !!(
    options && options.includeArchived === true
  );

  return db.prepare(`
    SELECT
      m.id,
      m.name,
      m.barcode,
      m.selling_price,
      m.min_stock,
      m.is_archived,

      COALESCE((
        SELECT SUM(b.quantity)
        FROM batches b
        WHERE b.medicine_id = m.id
          AND b.quantity > 0
          AND date(b.expiry_date) >= date('now', 'localtime')
      ), 0) AS quantity,

      COALESCE((
        SELECT SUM(b.quantity)
        FROM batches b
        WHERE b.medicine_id = m.id
          AND b.quantity > 0
          AND date(b.expiry_date) < date('now', 'localtime')
      ), 0) AS expired_quantity,

      (
        SELECT MIN(b.expiry_date)
        FROM batches b
        WHERE b.medicine_id = m.id
          AND b.quantity > 0
          AND date(b.expiry_date) >= date('now', 'localtime')
      ) AS expiry_date,

      0 AS purchase_price

    FROM medicines m
    ${includeArchived ? '' : 'WHERE m.is_archived = 0'}
    ORDER BY m.id DESC
  `).all();
});

  

ipcMain.handle('medicines:add', (event, medicine) => {
  if (
    !medicine ||
    typeof medicine.name !== 'string' ||
    !medicine.name.trim() ||
    !Number.isFinite(medicine.selling_price) ||
    medicine.selling_price < 0
  ) {
    throw new Error('بيانات الدواء غير صحيحة');
  }

  const barcode = typeof medicine.barcode === 'string'
    ? medicine.barcode.trim() || null
    : null;

  const minStock = medicine.min_stock === undefined
    ? 10
    : medicine.min_stock;

  if (!Number.isInteger(minStock) || minStock < 0) {
    throw new Error('الحد الأدنى للمخزون غير صحيح');
  }

  const result = db.prepare(`
    INSERT INTO medicines (
      name,
      barcode,
      selling_price,
      min_stock
    )
    VALUES (?, ?, ?, ?)
  `).run(
    medicine.name.trim(),
    barcode,
    medicine.selling_price,
    minStock
  );

  return { id: Number(result.lastInsertRowid) };
});

ipcMain.handle('medicines:delete', (event, id) => {
  if (!Number.isInteger(id) || id < 1) {
    throw new Error('رقم الدواء غير صحيح');
  }

  const medicine = db.prepare(
    'SELECT id FROM medicines WHERE id = ?'
  ).get(id);

  if (!medicine) {
    throw new Error('الدواء غير موجود');
  }

  const usage = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM batches
        WHERE medicine_id = ?) AS batches_count,
      (SELECT COUNT(*) FROM purchase_items
        WHERE medicine_id = ?) AS purchase_items_count,
      (SELECT COUNT(*) FROM sale_items
        WHERE medicine_id = ?) AS sale_items_count
  `).get(id, id, id);

  if (
    usage.batches_count > 0 ||
    usage.purchase_items_count > 0 ||
    usage.sale_items_count > 0
  ) {
    throw new Error(
      'لا يمكن حذف هذا الدواء نهائيًا لأنه مرتبط بتعاملات سابقة ' +
      '(تشغيلات أو مشتريات أو مبيعات). استخدم الأرشفة بدلًا من الحذف ' +
      'لإخفائه من قوائم البيع والشراء مع الحفاظ على سجلاته التاريخية.'
    );
  }

  db.prepare('DELETE FROM medicines WHERE id = ?').run(id);

  return { success: true };
});

ipcMain.handle('medicines:setArchived', (event, data) => {
  if (
    !data ||
    !Number.isInteger(data.id) ||
    data.id < 1 ||
    typeof data.archived !== 'boolean'
  ) {
    throw new Error('بيانات الأرشفة غير صحيحة');
  }

  const result = db.prepare(`
    UPDATE medicines
    SET is_archived = ?
    WHERE id = ?
  `).run(data.archived ? 1 : 0, data.id);

  if (result.changes !== 1) {
    throw new Error('الدواء غير موجود');
  }

  return {
    success: true,
    id: data.id,
    is_archived: data.archived ? 1 : 0
  };
});

ipcMain.handle('sales:complete', (event, items) => {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('الفاتورة فارغة');
    }

    const completeSale = db.transaction(() => {
      let total = 0;
      const details = [];


    const getMedicine = db.prepare(
       'SELECT * FROM medicines WHERE id = ?'
    );

    const getBatches = db.prepare(`
       SELECT *
       FROM batches
       WHERE medicine_id = ?
       AND quantity > 0
       AND date(expiry_date) >= date('now', 'localtime')
       ORDER BY date(expiry_date) ASC, id ASC
  `);

   for (const item of items) {
       if (
       !item ||
       !Number.isInteger(item.id) ||
       item.id < 1 ||
       !Number.isInteger(item.quantity) ||
       item.quantity < 1
     ) {
      throw new Error('بيانات الصنف أو الكمية غير صحيحة');
      }
        const medicine = getMedicine.get(item.id);


        if (!medicine) {
          throw new Error('الدواء غير موجود');
        }

        const batches = getBatches.all(medicine.id);

        const available = batches.reduce(
          (sum, batch) => sum + batch.quantity,
            0
        );

       if (available < item.quantity) { throw new Error(` الكمية المتاحة من ${medicine.name} غير كافية `); }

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
   const lineTotal = unitPrice * item.quantity;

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

      const result = db.prepare(
        'INSERT INTO sales (total) VALUES (?)'
      ).run(total);

      const saleId = Number(result.lastInsertRowid);

      const insertItem = db.prepare(`
       INSERT INTO sale_items (
        sale_id,
        medicine_id,
        medicine_name,
        quantity,
        unit_price,
        line_total,
        unit_cost,
        cost_recorded
        )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const insertAllocation = db.prepare(`
       INSERT INTO sale_item_batches (
        sale_item_id,
        batch_id,
        quantity,
        unit_cost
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
    saleId,
    item.id,
    item.name,
    item.quantity,
    item.unitPrice,
    item.lineTotal,
    item.unitCost,
    1
  );

  const saleItemId = Number(itemResult.lastInsertRowid);

  for (const allocation of item.allocations) {
    const update = updateBatch.run(
      allocation.quantity,
      allocation.batchId,
      allocation.quantity
    );

    if (update.changes !== 1) {
      throw new Error('تعذر تحديث الدفعة');
    }

    insertAllocation.run(
      saleItemId,
      allocation.batchId,
      allocation.quantity,
      allocation.unitCost
    );
  }
}

      return { saleId, total };
    });

    return completeSale();
});

ipcMain.handle('sales:return', (event, data) => {
  if (
    !data ||
    !Number.isInteger(data.saleId) ||
    data.saleId < 1 ||
    !Array.isArray(data.items) ||
    data.items.length === 0
  ) {
    throw new Error('بيانات المرتجع غير صحيحة');
  }

  const completeReturn = db.transaction(() => {
    const sale = db.prepare(
      'SELECT id FROM sales WHERE id = ?'
    ).get(data.saleId);

    if (!sale) {
      throw new Error('فاتورة البيع غير موجودة');
    }

    const returnedIds = new Set();
    let totalRefund = 0;

    const returnRecord = db.prepare(`
      INSERT INTO sale_returns (sale_id, reason)
      VALUES (?, ?)
    `).run(
      data.saleId,
      typeof data.reason === 'string'
        ? data.reason.trim() || null
        : null
    );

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
        sale_return_id,
        sale_item_id,
        quantity,
        unit_price,
        line_total
      )
      VALUES (?, ?, ?, ?, ?)
    `);

    const insertReturnBatch = db.prepare(`
      INSERT INTO sale_return_item_batches (
        sale_return_item_id,
        batch_id,
        quantity,
        unit_cost
      )
      VALUES (?, ?, ?, ?)
    `);

    const updateBatch = db.prepare(`
      UPDATE batches
      SET quantity = quantity + ?
      WHERE id = ?
    `);

    for (const item of data.items) {
      if (
        !item ||
        !Number.isInteger(item.saleItemId) ||
        item.saleItemId < 1 ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        returnedIds.has(item.saleItemId)
      ) {
        throw new Error('بيانات صنف المرتجع غير صحيحة أو مكررة');
      }

      returnedIds.add(item.saleItemId);

      const saleItem = getSaleItem.get(
        item.saleItemId,
        data.saleId
      );

      if (!saleItem) {
        throw new Error('الصنف غير موجود في فاتورة البيع');
      }

      const allocations = getAllocations.all(saleItem.id);

      if (
        allocations.length === 0 ||
        allocations.reduce((sum, a) => sum + a.quantity, 0) !== saleItem.quantity
      ) {
        throw new Error(
          'لا يمكن إرجاع هذا الصنف لعدم وجود بيانات التشغيلات الأصلية'
        );
      }

      const available = allocations.reduce(
        (sum, a) => sum + a.remaining_quantity,
        0
      );

      if (item.quantity > available) {
        throw new Error(
         ` الكمية المرتجعة أكبر من الكمية المتبقية من ${saleItem.medicine_name}`
        );
      }

      const lineTotal = item.quantity * saleItem.unit_price;

      const returnItemResult = insertReturnItem.run(
        returnId,
        saleItem.id,
        item.quantity,
        saleItem.unit_price,
        lineTotal
      );

      const returnItemId = Number(
        returnItemResult.lastInsertRowid
      );

      let remaining = item.quantity;

      for (const allocation of allocations) {
        if (remaining === 0) break;

        const canReturn = Math.min(
          allocation.remaining_quantity,
          remaining
        );

        if (canReturn <= 0) continue;

        const update = updateBatch.run(
          canReturn,
          allocation.batch_id
        );

        if (update.changes !== 1) {
          throw new Error('تعذر إعادة الكمية للمخزون');
        }insertReturnBatch.run(
          returnItemId,
          allocation.batch_id,
          canReturn,
          allocation.unit_cost
        );

        remaining -= canReturn;
      }

      if (remaining !== 0) {
        throw new Error('تعذر توزيع كمية المرتجع على التشغيلات');
      }

      totalRefund += lineTotal;
    }

    db.prepare(`
      UPDATE sale_returns
      SET total_refund = ?
      WHERE id = ?
    `).run(totalRefund, returnId);

    return {
      success: true,
      returnId,
      totalRefund
    };
  });

  return completeReturn();
});


ipcMain.handle('sales:getAll', () => {
    return db.prepare(`
      SELECT id, total, created_at
      FROM sales
      ORDER BY id DESC
    `).all();
});

ipcMain.handle('sales:getReturnDetails', (event, saleId) => {
  if (!Number.isInteger(saleId) || saleId < 1) {
    throw new Error('رقم الفاتورة غير صحيح');
  }

  const sale = db.prepare(`
    SELECT id, total, created_at
    FROM sales
    WHERE id = ?
  `).get(saleId);

  if (!sale) {
    throw new Error('فاتورة البيع غير موجودة');
  }

  const items = db.prepare(`
    SELECT
      si.id,
      si.medicine_name,
      si.quantity,
      si.unit_price,
      si.line_total,

      COALESCE((
        SELECT SUM(sri.quantity)
        FROM sale_return_items sri
        WHERE sri.sale_item_id = si.id
      ), 0) AS returned_quantity,

      si.quantity - COALESCE((
        SELECT SUM(sri.quantity)
        FROM sale_return_items sri
        WHERE sri.sale_item_id = si.id
      ), 0) AS remaining_quantity

    FROM sale_items si
    WHERE si.sale_id = ?
    ORDER BY si.id ASC
  `).all(saleId);

  return { sale, items };
});

ipcMain.handle('expenses:add', (event, expense) => {
  const title = String(expense.title || '').trim();
  const amount = Number(expense.amount);
  const category = String(expense.category || '').trim();
  const notes = String(expense.notes || '').trim();

  if (!title || !category || !Number.isFinite(amount) || amount <= 0) {
    throw new Error( 'بيانات غير صحيحة: ' + JSON.stringify({ title, amount, category }));
  }

  const result = db.prepare(`
    INSERT INTO expenses (title, amount, category, notes)
    VALUES (?, ?, ?, ?)
  `).run(title, amount, category, notes);

  return { success: true, id: result.lastInsertRowid };
});

ipcMain.handle('expenses:getAll', () => {
  return db.prepare(`
    SELECT *
    FROM expenses
    ORDER BY datetime(created_at) DESC, id DESC
  `).all();
});

ipcMain.handle('expenses:delete', (event, id) => {
  const expenseId = Number(id);

  if (!Number.isInteger(expenseId) || expenseId <= 0) {
    throw new Error('رقم المصروف غير صحيح');
  }

  const result = db.prepare(`
    DELETE FROM expenses
    WHERE id = ?
  `).run(expenseId);

  if (result.changes === 0) {
    throw new Error('المصروف غير موجود');
  }

  return { success: true };
});

ipcMain.handle('expenses:update', (event, expense) => {
  const id = Number(expense.id);
  const title = String(expense.title || '').trim();
  const amount = Number(expense.amount);
  const category = String(expense.category || '').trim();
  const notes = String(expense.notes || '').trim();

  if (!Number.isInteger(id) || id <= 0  || !title || !category ||  !Number.isFinite(amount) || amount <= 0) {
    throw new Error('بيانات المصروف غير صحيحة');
  }

  const result = db.prepare(`
    UPDATE expenses
    SET title = ?, amount = ?, category = ?, notes = ?
    WHERE id = ?
  `).run(title, amount, category, notes, id);

  if (result.changes === 0) {
    throw new Error('المصروف غير موجود');
  }

  return { success: true };
});


ipcMain.handle('reports:getProfit', (event, period) => {
  let dateFilter = '';
  let expenseDateFilter = '';
  let returnDateFilter = '';

  if (period === 'today') {
    dateFilter = `
      AND date(s.created_at, 'localtime') =
          date('now', 'localtime')
    `;

    expenseDateFilter = `
      AND date(e.created_at, 'localtime') =
          date('now', 'localtime')
    `;

    returnDateFilter = `
      AND date(sr.created_at, 'localtime') =
          date('now', 'localtime')
    `;
  } else if (period === 'week') {
    dateFilter = `
      AND date(s.created_at, 'localtime') >=
          date('now', 'localtime', '-6 days')
      AND date(s.created_at, 'localtime') <=
          date('now', 'localtime')
    `;

    expenseDateFilter = `
      AND date(e.created_at, 'localtime') >=
          date('now', 'localtime', '-6 days')
      AND date(e.created_at, 'localtime') <=
          date('now', 'localtime')
    `;

    returnDateFilter = `
      AND date(sr.created_at, 'localtime') >=
          date('now', 'localtime', '-6 days')
      AND date(sr.created_at, 'localtime') <=
          date('now', 'localtime')
    `;
  } else if (period === 'month') {
    dateFilter = `
      AND strftime('%Y-%m', s.created_at, 'localtime') =
          strftime('%Y-%m', 'now', 'localtime')
    `;

    expenseDateFilter = `
      AND strftime('%Y-%m', e.created_at, 'localtime') =
          strftime('%Y-%m', 'now', 'localtime')
   ` ;

    returnDateFilter = `
      AND strftime('%Y-%m', sr.created_at, 'localtime') =
          strftime('%Y-%m', 'now', 'localtime')
    `;
  }
    

  const salesReport = db.prepare(`
    SELECT
      COUNT(DISTINCT si.sale_id) AS invoice_count,
      COALESCE(SUM(si.line_total), 0) AS total_sales,

      COALESCE(SUM(
        CASE WHEN si.cost_recorded = 1
        THEN COALESCE(batch_costs.total_cost, si.quantity * si.unit_cost)
        ELSE 0 END
      ), 0) AS total_cost,

      COALESCE(SUM(
        CASE WHEN si.cost_recorded = 1
        THEN si.line_total - COALESCE( batch_costs.total_cost,si.quantity * si.unit_cost)
        ELSE 0 END
      ), 0) AS gross_profit,

      COALESCE(SUM(
        CASE WHEN si.cost_recorded = 0
        THEN si.line_total
        ELSE 0 END
      ), 0) AS uncosted_sales

    FROM sale_items si
    JOIN sales s ON s.id = si.sale_id
    LEFT JOIN (
     SELECT
      sale_item_id,
      SUM(quantity * unit_cost) AS total_cost
     FROM sale_item_batches
     GROUP BY sale_item_id
    ) batch_costs ON batch_costs.sale_item_id = si.id
    WHERE 1 = 1
    ${dateFilter}
  `).get();

  const expenseReport = db.prepare(`
    SELECT COALESCE(SUM(e.amount), 0) AS total_expenses
    FROM expenses e
    WHERE 1 = 1
    ${expenseDateFilter}
  `).get();

  const returnsReport = db.prepare(`
    SELECT
      (
        SELECT COALESCE(SUM(sri.line_total), 0)
        FROM sale_return_items sri
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        WHERE 1 = 1
        ${returnDateFilter}
      ) AS total_returns,

      (
        SELECT COALESCE(SUM(srib.quantity * srib.unit_cost), 0)
        FROM sale_return_item_batches srib
        JOIN sale_return_items sri
          ON sri.id = srib.sale_return_item_id
        JOIN sale_returns sr ON sr.id = sri.sale_return_id
        WHERE 1 = 1
        ${returnDateFilter}
      ) AS total_return_cost
  `).get();

  const totalReturns = returnsReport.total_returns;
  const totalReturnCost = returnsReport.total_return_cost;

  // Net sales / net cost after returns. gross_profit is recalculated
  // from the net figures while keeping uncosted sales excluded from
  // profit, exactly as before:
  // (net_sales - uncosted_sales) - net_cost
  //   == old gross_profit - total_returns + total_return_cost
  const netSales = salesReport.total_sales - totalReturns;
  const netCost = salesReport.total_cost - totalReturnCost;
  const grossProfit =
    (netSales - salesReport.uncosted_sales) - netCost;

  return {
    invoice_count: salesReport.invoice_count,
    total_sales: netSales,
    total_cost: netCost,
    gross_profit: grossProfit,
    uncosted_sales: salesReport.uncosted_sales,
    total_returns: totalReturns,
    total_return_cost: totalReturnCost,
    total_expenses: expenseReport.total_expenses,
    net_profit:
      grossProfit - expenseReport.total_expenses
  };
});

ipcMain.handle('sales:getDetails', (event, saleId) => {
  saleId = Number(saleId);

  if (!Number.isInteger(saleId) || saleId < 1) {
    throw new Error('رقم الفاتورة غير صحيح');
  }

  return db.prepare(`
    SELECT
      medicine_name,
      quantity,
      unit_price,
      line_total
    FROM sale_items
    WHERE sale_id = ?
    ORDER BY id ASC
  `).all(saleId);
});


ipcMain.handle('suppliers:getAll', () => {
  return db.prepare(`
    SELECT *
    FROM suppliers
    ORDER BY name ASC
  `).all();
});

ipcMain.handle('suppliers:add', (event, supplier) => {
  if (!supplier || !supplier.name || !supplier.name.trim()) {
    throw new Error('اسم المورد مطلوب');
  }

  const result = db.prepare(`
    INSERT INTO suppliers (name, phone, address, notes)
    VALUES (?, ?, ?, ?)
  `).run(
    supplier.name.trim(),
    supplier.phone || null,
    supplier.address || null,
    supplier.notes || null
  );

  return {
    success: true,
    id: Number(result.lastInsertRowid)
  };
});

ipcMain.handle('purchases:complete', (event, purchase) => {
  if (
    !purchase ||
    !Number.isInteger(purchase.supplierId) ||
    !Array.isArray(purchase.items) ||
    purchase.items.length === 0
  ) {
    throw new Error('بيانات فاتورة الشراء غير صحيحة');
  }

  const completePurchase = db.transaction(() => {
    const supplier = db.prepare(
      'SELECT id FROM suppliers WHERE id = ?'
    ).get(purchase.supplierId);

    if (!supplier) {
      throw new Error('المورد غير موجود');
    }

    let total = 0;

    for (const item of purchase.items) {
      if (
        !Number.isInteger(item.medicineId) ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        !item.batchNumber ||
        !item.expiryDate ||
        !Number.isFinite(item.purchasePrice) ||
        item.purchasePrice < 0 ||
        !Number.isFinite(item.sellingPrice) ||
        item.sellingPrice < 0
      ) {
        throw new Error('بيانات أحد الأصناف غير صحيحة');
      }

      const medicine = db.prepare(
        'SELECT id FROM medicines WHERE id = ?'
      ).get(item.medicineId);

      if (!medicine) {
        throw new Error('أحد الأدوية غير موجود');
      }

      total += item.quantity * item.purchasePrice;
    }

    const result = db.prepare(`
      INSERT INTO purchases (supplier_id, total, notes)
      VALUES (?, ?, ?)
    `).run(
      purchase.supplierId,
      total,
      purchase.notes || null
    );

    const purchaseId = Number(result.lastInsertRowid);

    for (const item of purchase.items) {
      const batchResult = db.prepare(`
        INSERT INTO batches (
          medicine_id,
          batch_number,
          quantity,
          purchase_price,
          selling_price,
          expiry_date
        )
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        item.medicineId,
        item.batchNumber,
        item.quantity,
        item.purchasePrice,
        item.sellingPrice,
        item.expiryDate
      );

      const batchId = Number(batchResult.lastInsertRowid);

      db.prepare(`
        INSERT INTO purchase_items (
          purchase_id,
          medicine_id,
          batch_id,
          quantity,
          purchase_price,
          selling_price,
          expiry_date
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        purchaseId,
        item.medicineId,
        batchId,
        item.quantity,
        item.purchasePrice,
        item.sellingPrice,
        item.expiryDate
      );

      db.prepare(`
        UPDATE medicines
        SET selling_price = ?
        WHERE id = ?
      `).run(item.sellingPrice, item.medicineId);
    }

    return { success: true, purchaseId, total };
  });

  return completePurchase();
});

ipcMain.handle('purchases:getAll', () => {
  return db.prepare(`
    SELECT
      p.id,
      p.invoice_number,
      s.name AS supplier_name,
      p.total,
      p.created_at,
      COUNT(pi.id) AS items_count
    FROM purchases p
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    LEFT JOIN purchase_items pi ON pi.purchase_id = p.id
    GROUP BY p.id
    ORDER BY p.id DESC
  `).all();
});

ipcMain.handle('purchases:getDetails', (event, purchaseId) => {
  if (!Number.isInteger(purchaseId) || purchaseId < 1) {
    throw new Error('رقم الفاتورة غير صحيح');
  }

  const purchase = db.prepare(`
    SELECT
      p.*,
      s.name AS supplier_name
    FROM purchases p
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.id = ?
  `).get(purchaseId);

  if (!purchase) {
    throw new Error('الفاتورة غير موجودة');
  }

  const items = db.prepare(`
    SELECT
      pi.*,
      m.name AS medicine_name,
      b.batch_number
    FROM purchase_items pi
    JOIN medicines m ON m.id = pi.medicine_id
    LEFT JOIN batches b ON b.id = pi.batch_id
    WHERE pi.purchase_id = ?
  `).all(purchaseId);

  return { purchase, items };
});



  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});