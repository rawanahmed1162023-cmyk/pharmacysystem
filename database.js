const Database = require('better-sqlite3');
const path = require('path');
const { app } = require('electron');

const dbPath = path.join(app.getPath('userData'), 'pharmacy.db');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS medicines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    barcode TEXT UNIQUE,
    quantity INTEGER NOT NULL DEFAULT 0,
    purchase_price REAL NOT NULL DEFAULT 0,
    selling_price REAL NOT NULL DEFAULT 0,
    expiry_date TEXT,
    min_stock INTEGER NOT NULL DEFAULT 10,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    medicine_id INTEGER NOT NULL,
    batch_number TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 0,
    purchase_price REAL NOT NULL DEFAULT 0,
    selling_price REAL NOT NULL DEFAULT 0,
    expiry_date TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (medicine_id)
      REFERENCES medicines(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    address TEXT,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_id INTEGER,
    invoice_number TEXT,
    total REAL NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (supplier_id)
      REFERENCES suppliers(id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS purchase_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    purchase_id INTEGER NOT NULL,
    medicine_id INTEGER NOT NULL,
    batch_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    purchase_price REAL NOT NULL,
    selling_price REAL NOT NULL,
    expiry_date TEXT NOT NULL,

    FOREIGN KEY (purchase_id) REFERENCES purchases(id),
    FOREIGN KEY (medicine_id) REFERENCES medicines(id),
    FOREIGN KEY (batch_id) REFERENCES batches(id)
  )
`);

const columns = db.prepare(
  'PRAGMA table_info(medicines)'
).all();

if (!columns.some(column => column.name === 'expiry_date')) {
  db.exec('ALTER TABLE medicines ADD COLUMN expiry_date TEXT');
}

if (!columns.some(column => column.name === 'min_stock')) {
  db.exec(
    'ALTER TABLE medicines ADD COLUMN min_stock INTEGER NOT NULL DEFAULT 10'
  );
}

if (!columns.some(column => column.name === 'is_archived')) {
  db.exec(
    'ALTER TABLE medicines ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0'
  );
}

db.exec(`
  CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    total REAL NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sale_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL,
    medicine_id INTEGER NOT NULL,
    medicine_name TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price REAL NOT NULL,
    line_total REAL NOT NULL,
    FOREIGN KEY (sale_id) REFERENCES sales(id),
    FOREIGN KEY (medicine_id) REFERENCES medicines(id)
  );

  `
);


const saleItemColumns =
 db.pragma('table_info(sale_items)');
const saleItemColumnNames = saleItemColumns.map(column => column.name);

if (!saleItemColumnNames.includes('unit_cost')) {
  db.exec(`
    ALTER TABLE sale_items
    ADD COLUMN unit_cost REAL NOT NULL DEFAULT 0
  `);
}

if (!saleItemColumnNames.includes('cost_recorded')) {
  db.exec(`
    ALTER TABLE sale_items
    ADD COLUMN cost_recorded INTEGER NOT NULL DEFAULT 0
  `);
}


db.exec(`
  CREATE TABLE IF NOT EXISTS sale_item_batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_item_id INTEGER NOT NULL,
    batch_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    unit_cost REAL NOT NULL,

    FOREIGN KEY (sale_item_id) REFERENCES sale_items(id),
    FOREIGN KEY (batch_id) REFERENCES batches(id)
  )
`);


db.exec(`
  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    amount REAL NOT NULL CHECK(amount > 0),
    category TEXT NOT NULL,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);



if (!saleItemColumns.some(column => column.name === 'unit_cost')) {
  db.exec(`
    ALTER TABLE sale_items
    ADD COLUMN unit_cost REAL NOT NULL DEFAULT 0
  `);
}

const costRecordedColumn = db.prepare(
  'PRAGMA table_info(sale_items)'
).all();

if (!costRecordedColumn.some(column => column.name === 'cost_recorded')) {
  db.exec(`
    ALTER TABLE sale_items
    ADD COLUMN cost_recorded INTEGER NOT NULL DEFAULT 0
  `);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS sale_returns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_id INTEGER NOT NULL,
    total_refund REAL NOT NULL DEFAULT 0,
    reason TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (sale_id) REFERENCES sales(id)
  );

  CREATE TABLE IF NOT EXISTS sale_return_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_return_id INTEGER NOT NULL,
    sale_item_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price REAL NOT NULL,
    line_total REAL NOT NULL,

    FOREIGN KEY (sale_return_id) REFERENCES sale_returns(id),
    FOREIGN KEY (sale_item_id) REFERENCES sale_items(id)
  );

  CREATE TABLE IF NOT EXISTS sale_return_item_batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sale_return_item_id INTEGER NOT NULL,
    batch_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_cost REAL NOT NULL,

    FOREIGN KEY (sale_return_item_id)
      REFERENCES sale_return_items(id),

    FOREIGN KEY (batch_id)
      REFERENCES batches(id)
  );

  CREATE INDEX IF NOT EXISTS idx_sale_returns_sale
  ON sale_returns(sale_id);

  CREATE INDEX IF NOT EXISTS idx_sale_return_items_sale_item
  ON sale_return_items(sale_item_id);
`);

module.exports = db;