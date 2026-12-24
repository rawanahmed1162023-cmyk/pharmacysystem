#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 12 — Full migration chain (long-life package, track 3)
=============================================================

Question answered: does a database created with the OLDEST schema
in this repository's git history survive EVERY documented schema
hop up to the current schema (v1.6.0, the working-tree
database.js) without losing a row, a cent or a batch unit —
and does a modern backup restore back cleanly the other way?

Method (declared, per the task)
--------------------------------
REAL historical execution, not a re-implementation: for every hop
the test extracts that commit's database.js with
``git show <commit>:database.js`` into a temp file (the working
tree is never touched) and runs it under Node with the electron
module stubbed (same technique as tests/phase3b_backup_node.js and
tests/phase8_backfill_node.js), pointed at a temp userData folder
whose pharmacy.db is the chain database. better-sqlite3 is located
the same way the phase3b/phase8 batteries locate it (NODE_PATH,
repo node_modules, /tmp/bs3/node_modules). If better-sqlite3 is
not resolvable the battery FAILS (it does not silently fall back
to a Python re-implementation, because the whole point is running
the production migration code itself).

Known historical quirk, verified and documented — NOT a current
bug: database.js before phase 3B (d5ccae0) re-checked a STALE
PRAGMA snapshot for sale_items.unit_cost and crashed with
"duplicate column name: unit_cost" on the FIRST startup over a
database lacking that column (the column itself was added before
the crash, because the ALTERs are not wrapped in one transaction,
so a second startup succeeded). Phase 3B fixed exactly this
(commit message: "fix stale-snapshot duplicate unit_cost migration
that crashed fresh-DB startup"). The chain therefore expects, for
pre-3B hops only, that first-run failure mode verbatim, verifies
the data is intact after it, then runs the same file a second
time and requires success. From 3B onward every hop must succeed
on the first run.

Hops (commit — what the hop adds)
---------------------------------
  H0  3c15aac  initial commit (oldest database.js in git)
  H1  4bb0c46  1B: medicines.is_archived
  H2  df2ce38  2A: purchase_returns(+items), inventory_counts,
               performance indexes, user_version 0 -> 1
  H3  760ea3c  2B: cashbox_transactions
  H4  54949fe  3A: users, audit_log, created_by on 7 tables
  H5  d5ccae0  3B: no new schema (integrity/FULL/stale-fix)
  H6  cfa38d4  4A: settings
  H7  98ed6e0  6C: sales.discount / paid_cash / paid_card
  H8  f229597  6E: customers, customer_payments,
               sales.customer_id / deferred_amount (+index)
  H9  6447543  phase-7 review fixes: no new schema in database.js
               (startup user_version cap added)
  H10 00ba921  phase-8 / v1.2.0: sales.customer_name,
               sale_returns.cash_refund / card_refund /
               deferred_credit + the cumulative backfill
  H11 9b3a59b  v1.3.2: database.js byte-identical to H10
               (verified by hash) — idempotence / no re-backfill
  H12 WORKTREE v1.6.0: customer_requests table (additive,
               CREATE TABLE IF NOT EXISTS) — runs the working
               tree's database.js, i.e. the current shipping
               schema, so the chain always ends at "now" even
               before the release commit exists

Between H8 and H10 the chain injects the one dataset that can
only exist from 6E onward — a deferred sale (net 300 = 200 cash +
100 deferred) with three legacy-style returns of 100 each, written
WITHOUT the split columns (they do not exist yet) — so the H10
backfill is exercised on the exact documented case: deferred
credits 33.33 / 33.34 / 33.33 summing to 100 exactly. The pre-6E
legacy returns must backfill to cash = total, deferred = 0.

After EVERY hop the test verifies, against the reference snapshot
taken before the hop:
  * row count of every pre-existing table did not decrease
    (and equals the reference, since migrations never insert
    business rows);
  * money sums match TO THE CENT (integer cents): sales totals,
    sale-item line totals, purchase totals, expense amounts,
    sale-return refunds;
  * batch quantities per batch id are identical, medicine
    quantities identical;
  * PRAGMA integrity_check = ok and foreign_key_check is empty;
  * the hop's expected new tables/columns/defaults are present.

Reverse direction: the fully migrated database gets an owner via
the mega harness Sim, a verified manual backup is created with
the production-mirrored backup path, and that backup is restored
(again via the harness, which mirrors backup:restore in index.js:
inspection, active-owner requirement, safety backup, snapshot,
swap) into a second live database. All core-table counts and the
money totals of the restored database must equal the source.

user_version stays 1 through the historical steps and the
current database.js stamps 2 (install/upgrade batch: one
bump so older builds refuse a touched database); the test
asserts it is never raised beyond 2.

Run:  python3 tests/phase12_migration_chain.py
Exit code 0 = every check passed, 1 = at least one failure.
"""

import hashlib
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE / "mega"))

from harness import BACKUP_CORE_TABLES, Sim  # noqa: E402

# ---------------------------------------------------------------------------
# Check framework (same shape as the other batteries)
# ---------------------------------------------------------------------------


class Checks:
    def __init__(self, name):
        self.name = name
        self.passed = 0
        self.failed = 0
        self.failures = []

    def check(self, label, condition, detail=""):
        if condition:
            self.passed += 1
        else:
            self.failed += 1
            msg = f"FAIL: {label}" + (f" — {detail}" if detail else "")
            self.failures.append(msg)
            print("  " + msg)

    def eq(self, label, actual, expected):
        self.check(label, actual == expected,
                   f"expected {expected!r}, got {actual!r}")

    def finish(self):
        total = self.passed + self.failed
        print(f"TOTAL: {total} checks — {self.passed} passed, "
              f"{self.failed} failed [{self.name}]")
        return 1 if self.failed else 0


checks = Checks("phase12_migration_chain")

# ---------------------------------------------------------------------------
# Hops
# ---------------------------------------------------------------------------

HOPS = [
    # (label, commit, new_tables, {table: [new columns]}, pre_3b_stale_bug)
    ("H0 initial", "3c15aac", [], {}, True),
    ("H1 1B archive", "4bb0c46", [],
     {"medicines": ["is_archived"]}, True),
    ("H2 2A purch-returns/counts", "df2ce38",
     ["purchase_returns", "purchase_return_items", "inventory_counts"],
     {}, True),
    ("H3 2B cashbox", "760ea3c", ["cashbox_transactions"], {}, True),
    ("H4 3A users/audit/created_by", "54949fe",
     ["users", "audit_log"],
     {t: ["created_by"] for t in (
         "sales", "purchases", "expenses", "sale_returns",
         "purchase_returns", "inventory_counts",
         "cashbox_transactions")}, True),
    ("H5 3B protection (no schema)", "d5ccae0", [], {}, False),
    ("H6 4A settings", "cfa38d4", ["settings"], {}, False),
    ("H7 6C discount/split", "98ed6e0", [],
     {"sales": ["discount", "paid_cash", "paid_card"]}, False),
    ("H8 6E customers/deferred", "f229597",
     ["customers", "customer_payments"],
     {"sales": ["customer_id", "deferred_amount"]}, False),
    ("H9 phase7 (no schema)", "6447543", [], {}, False),
    ("H10 phase8 refund-split backfill", "00ba921", [],
     {"sales": ["customer_name"],
      "sale_returns": ["cash_refund", "card_refund",
                       "deferred_credit"]}, False),
    ("H11 v1.3.2 current (identical db.js)", "9b3a59b", [], {}, False),
    # v1.6.0 adaptation: the chain's final hop is the CURRENT
    # shipping database.js (working tree), which adds the
    # customer_requests table additively.
    # v2.7.0 adaptation: the same working-tree hop also adds
    # shift_notes (دفتر ملاحظات الورديات) and the wallet /
    # InstaPay payment + refund columns, all additive.
    ("H12 v1.6.0 customer-requests (working tree)", "WORKTREE",
     ["customer_requests", "shift_notes"],
     {"sales": ["paid_wallet", "paid_instapay"],
      "sale_returns": ["wallet_refund", "instapay_refund"]},
     False),
]

# ---------------------------------------------------------------------------
# Oldest schema — the mega09 LEGACY_DDL shape, i.e. the schema the
# initial commit's CREATE blocks produce on a database that predates
# every guarded ALTER (no is_archived, no unit_cost/cost_recorded,
# no later tables at all, user_version = 0). Kept in sync with
# tests/mega/mega09_live_migration.py.
# ---------------------------------------------------------------------------

LEGACY_DDL = """
CREATE TABLE medicines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, barcode TEXT UNIQUE,
  quantity INTEGER NOT NULL DEFAULT 0,
  purchase_price REAL NOT NULL DEFAULT 0,
  selling_price REAL NOT NULL DEFAULT 0,
  expiry_date TEXT, min_stock INTEGER NOT NULL DEFAULT 10,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  medicine_id INTEGER NOT NULL, batch_number TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  purchase_price REAL NOT NULL DEFAULT 0,
  selling_price REAL NOT NULL DEFAULT 0,
  expiry_date TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (medicine_id) REFERENCES medicines(id)
);
CREATE TABLE suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, phone TEXT, address TEXT, notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER, invoice_number TEXT,
  total REAL NOT NULL DEFAULT 0, notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
);
CREATE TABLE purchase_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL, medicine_id INTEGER NOT NULL,
  batch_id INTEGER NOT NULL, quantity INTEGER NOT NULL,
  purchase_price REAL NOT NULL, selling_price REAL NOT NULL,
  expiry_date TEXT NOT NULL,
  FOREIGN KEY (purchase_id) REFERENCES purchases(id),
  FOREIGN KEY (medicine_id) REFERENCES medicines(id),
  FOREIGN KEY (batch_id) REFERENCES batches(id)
);
CREATE TABLE sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  total REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE sale_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id INTEGER NOT NULL, medicine_id INTEGER NOT NULL,
  medicine_name TEXT NOT NULL, quantity INTEGER NOT NULL,
  unit_price REAL NOT NULL, line_total REAL NOT NULL,
  FOREIGN KEY (sale_id) REFERENCES sales(id),
  FOREIGN KEY (medicine_id) REFERENCES medicines(id)
);
CREATE TABLE sale_item_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_item_id INTEGER NOT NULL, batch_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL, unit_cost REAL NOT NULL,
  FOREIGN KEY (sale_item_id) REFERENCES sale_items(id),
  FOREIGN KEY (batch_id) REFERENCES batches(id)
);
CREATE TABLE sale_returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id INTEGER NOT NULL, total_refund REAL NOT NULL DEFAULT 0,
  reason TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (sale_id) REFERENCES sales(id)
);
CREATE TABLE sale_return_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_return_id INTEGER NOT NULL, sale_item_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price REAL NOT NULL, line_total REAL NOT NULL,
  FOREIGN KEY (sale_return_id) REFERENCES sale_returns(id),
  FOREIGN KEY (sale_item_id) REFERENCES sale_items(id)
);
CREATE TABLE sale_return_item_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_return_item_id INTEGER NOT NULL, batch_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost REAL NOT NULL,
  FOREIGN KEY (sale_return_item_id) REFERENCES sale_return_items(id),
  FOREIGN KEY (batch_id) REFERENCES batches(id)
);
CREATE TABLE expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, amount REAL NOT NULL CHECK(amount > 0),
  category TEXT NOT NULL, notes TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
"""


def cents(value):
    return int(round(float(value) * 100))


def build_legacy_db(path):
    """Rich, exactly-computed legacy data. Reference totals:
    sales 335.99 (200 + 36 + 99.99), sale_items 335.99,
    purchases 1400.00, expenses 100.50, refunds 83.33 (50 + 33.33),
    batches qty {1:50, 2:8, 3:20, 4:15}."""
    conn = sqlite3.connect(str(path))
    conn.executescript(LEGACY_DDL)
    fut, past = "2027-06-01", "2026-01-01"
    conn.executemany(
        "INSERT INTO suppliers (id, name, phone) VALUES (?, ?, ?)",
        [(1, "مورد قديم أ", "0100"), (2, "مورد قديم ب", "0111")])
    conn.executemany(
        "INSERT INTO medicines (id, name, barcode, quantity,"
        " purchase_price, selling_price, expiry_date, min_stock)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [(1, "دواء تراثي", "OLD1", 58, 20, 50, fut, 5),
         (2, "دواء تراثي 2", "OLD2", 20, 8, 18, fut, 5),
         (3, "دواء تراثي 3", "OLD3", 15, 11.11, 33.33, fut, 3)])
    conn.executemany(
        "INSERT INTO batches (id, medicine_id, batch_number,"
        " quantity, purchase_price, selling_price, expiry_date)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)",
        [(1, 1, "LEG-A", 50, 20, 50, fut),
         (2, 1, "LEG-EXP", 8, 20, 50, past),
         (3, 2, "LEG-B", 20, 8, 18, fut),
         (4, 3, "LEG-C", 15, 11.11, 33.33, fut)])
    conn.executemany(
        "INSERT INTO purchases (id, supplier_id, invoice_number,"
        " total) VALUES (?, ?, ?, ?)",
        [(1, 1, "OLD-INV-1", 1000), (2, 2, "OLD-INV-2", 400)])
    conn.executemany(
        "INSERT INTO purchase_items (id, purchase_id, medicine_id,"
        " batch_id, quantity, purchase_price, selling_price,"
        " expiry_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [(1, 1, 1, 1, 50, 20, 50, fut),
         (2, 2, 2, 3, 25, 8, 18, fut),
         (3, 2, 3, 4, 15, 11.11, 33.33, fut)])
    conn.executemany(
        "INSERT INTO sales (id, total) VALUES (?, ?)",
        [(1, 200), (2, 36), (3, 99.99)])
    conn.executemany(
        "INSERT INTO sale_items (id, sale_id, medicine_id,"
        " medicine_name, quantity, unit_price, line_total)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)",
        [(1, 1, 1, "دواء تراثي", 4, 50, 200),
         (2, 2, 2, "دواء تراثي 2", 2, 18, 36),
         (3, 3, 3, "دواء تراثي 3", 3, 33.33, 99.99),
         (4, 1, 2, "دواء تراثي 2", 0, 18, 0)])  # zero-qty legacy line
    # Fix sale 1 total consistency: line 4 is 0 so totals still hold.
    conn.executemany(
        "INSERT INTO sale_item_batches (id, sale_item_id, batch_id,"
        " quantity, unit_cost) VALUES (?, ?, ?, ?, ?)",
        [(1, 1, 1, 4, 20), (2, 2, 3, 2, 8), (3, 3, 4, 3, 11.11)])
    conn.executemany(
        "INSERT INTO sale_returns (id, sale_id, total_refund, reason)"
        " VALUES (?, ?, ?, ?)",
        [(1, 1, 50, "مرتجع قديم"), (2, 3, 33.33, "مرتجع قديم 2")])
    conn.executemany(
        "INSERT INTO sale_return_items (id, sale_return_id,"
        " sale_item_id, quantity, unit_price, line_total)"
        " VALUES (?, ?, ?, ?, ?, ?)",
        [(1, 1, 1, 1, 50, 50), (2, 2, 3, 1, 33.33, 33.33)])
    conn.executemany(
        "INSERT INTO sale_return_item_batches (id,"
        " sale_return_item_id, batch_id, quantity, unit_cost)"
        " VALUES (?, ?, ?, ?, ?)",
        [(1, 1, 1, 1, 20), (2, 2, 4, 1, 11.11)])
    conn.executemany(
        "INSERT INTO expenses (id, title, amount, category)"
        " VALUES (?, ?, ?, ?)",
        [(1, "مصروف قديم", 75, "عام"), (2, "كهرباء", 25.50, "مرافق")])
    conn.execute("PRAGMA user_version = 0")
    conn.commit()
    conn.close()


def snapshot(path):
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        tables = [r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
            " AND name NOT LIKE 'sqlite_%'")]
        snap = {"tables": set(tables), "counts": {}, "columns": {}}
        for t in tables:
            snap["counts"][t] = conn.execute(
                f"SELECT COUNT(*) FROM {t}").fetchone()[0]
            snap["columns"][t] = [r[1] for r in conn.execute(
                f"PRAGMA table_info({t})")]

        def total(table, col):
            if table not in tables:
                return None
            v = conn.execute(
                f"SELECT COALESCE(SUM({col}), 0) FROM {table}"
            ).fetchone()[0]
            return cents(v)

        snap["sales_total_c"] = total("sales", "total")
        snap["sale_items_c"] = total("sale_items", "line_total")
        snap["purchases_c"] = total("purchases", "total")
        snap["expenses_c"] = total("expenses", "amount")
        snap["refunds_c"] = total("sale_returns", "total_refund")
        if "sale_returns" in tables and \
                "cash_refund" in snap["columns"]["sale_returns"]:
            snap["cash_refund_c"] = total("sale_returns", "cash_refund")
            snap["card_refund_c"] = total("sale_returns", "card_refund")
            snap["deferred_credit_c"] = total(
                "sale_returns", "deferred_credit")
        snap["batch_qty"] = dict(conn.execute(
            "SELECT id, quantity FROM batches").fetchall()) \
            if "batches" in tables else {}
        snap["med_qty"] = dict(conn.execute(
            "SELECT id, quantity FROM medicines").fetchall()) \
            if "medicines" in tables else {}
        snap["integrity"] = conn.execute(
            "PRAGMA integrity_check").fetchone()[0]
        snap["fk_issues"] = len(conn.execute(
            "PRAGMA foreign_key_check").fetchall())
        snap["user_version"] = conn.execute(
            "PRAGMA user_version").fetchone()[0]
        return snap
    finally:
        conn.close()


def verify_preserved(label, before, after):
    for table, count in before["counts"].items():
        checks.check(f"{label}: rows {table} not decreased",
                     after["counts"].get(table, -1) >= count,
                     f"{count} -> {after['counts'].get(table)}")
        checks.eq(f"{label}: rows {table} unchanged",
                  after["counts"].get(table), count)
    for key in ("sales_total_c", "sale_items_c", "purchases_c",
                "expenses_c", "refunds_c"):
        checks.eq(f"{label}: {key} preserved to the cent",
                  after[key], before[key])
    checks.eq(f"{label}: batch quantities preserved",
              after["batch_qty"], before["batch_qty"])
    checks.eq(f"{label}: medicine quantities preserved",
              after["med_qty"], before["med_qty"])
    checks.eq(f"{label}: integrity ok", after["integrity"], "ok")
    checks.eq(f"{label}: no FK issues", after["fk_issues"], 0)
    checks.check(f"{label}: user_version never above 2",
                 after["user_version"] <= 2,
                 str(after["user_version"]))


# ---------------------------------------------------------------------------
# Node runner for one historical database.js
# ---------------------------------------------------------------------------

RUNNER_JS = """
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const Module = require('module');
const userData = process.argv[2];
const dbjs = process.argv[3];
const stub = { app: { getPath: () => userData } };
const orig = Module._load;
Module._load = function (r, p, m) {
  if (r === 'electron') return stub;
  return orig.apply(this, arguments);
};
try {
  const db = require(dbjs);
  db.close();
  console.log('OK');
} catch (e) {
  console.log('FAIL ' + e.message);
  process.exit(2);
}
"""


def find_node_modules():
    candidates = []
    if os.environ.get("NODE_PATH"):
        candidates += os.environ["NODE_PATH"].split(os.pathsep)
    candidates += [str(ROOT / "node_modules"), "/tmp/bs3/node_modules"]
    for c in candidates:
        if c and os.path.isdir(os.path.join(c, "better-sqlite3")):
            return c
    return None


def git_show(commit, tmpdir):
    out = subprocess.run(
        ["git", "-C", str(ROOT), "show", f"{commit}:database.js"],
        capture_output=True, text=True)
    if out.returncode != 0:
        raise RuntimeError(f"git show {commit}:database.js failed: "
                           f"{out.stderr.strip()}")
    p = Path(tmpdir) / f"database-{commit}.js"
    p.write_text(out.stdout, encoding="utf-8")
    return p, hashlib.sha256(out.stdout.encode()).hexdigest()


def run_historical(runner, user_data, dbjs, node_modules):
    env = dict(os.environ)
    env["NODE_PATH"] = node_modules
    r = subprocess.run(
        ["node", str(runner), str(user_data), str(dbjs)],
        capture_output=True, text=True, env=env)
    return r.returncode, (r.stdout + r.stderr).strip()


def main():
    node_modules = find_node_modules()
    checks.check("better-sqlite3 resolvable (real Node migration)",
                 node_modules is not None,
                 "not found in NODE_PATH / repo / /tmp/bs3")
    if node_modules is None:
        return checks.finish()
    print(f"  method: real Node, NODE_PATH={node_modules}")

    tmp = Path(tempfile.mkdtemp(prefix="phase12-chain-"))
    user_data = tmp / "userData"
    user_data.mkdir()
    db_path = user_data / "pharmacy.db"
    hist_dir = tmp / "hist"
    hist_dir.mkdir()
    runner = tmp / "runner.js"
    runner.write_text(RUNNER_JS, encoding="utf-8")

    build_legacy_db(db_path)
    ref = snapshot(db_path)
    # Reference-model assertions on the legacy data itself.
    checks.eq("legacy: sales total 335.99", ref["sales_total_c"], 33599)
    checks.eq("legacy: refunds 83.33", ref["refunds_c"], 8333)
    checks.eq("legacy: purchases 1400.00", ref["purchases_c"], 140000)
    checks.eq("legacy: expenses 100.50", ref["expenses_c"], 10050)
    checks.eq("legacy: batch qty", ref["batch_qty"],
              {1: 50, 2: 8, 3: 20, 4: 15})
    checks.eq("legacy: user_version 0", ref["user_version"], 0)
    checks.eq("legacy: integrity", ref["integrity"], "ok")
    print(f"  legacy snapshot: counts={ref['counts']}")

    hashes = {}
    for label, commit, new_tables, new_cols, pre3b in HOPS:
        if commit == "WORKTREE":
            raw = (ROOT / "database.js").read_bytes()
            dbjs = hist_dir / "database-worktree.js"
            dbjs.write_bytes(raw)
            h = hashlib.sha256(raw).hexdigest()
        else:
            dbjs, h = git_show(commit, hist_dir)
        hashes[label] = h
        before = snapshot(db_path)
        rc, out = run_historical(runner, user_data, dbjs, node_modules)
        if pre3b and before["columns"].get("sale_items") and \
                "unit_cost" not in before["columns"]["sale_items"]:
            # Documented pre-3B stale-snapshot crash on first run.
            checks.check(f"{label}: first run hits documented "
                         f"pre-3B stale unit_cost crash",
                         rc != 0 and "duplicate column name: unit_cost"
                         in out, out[:200])
            mid = snapshot(db_path)
            verify_preserved(f"{label} (after crashed 1st run)",
                               before, mid)
            rc, out = run_historical(
                runner, user_data, dbjs, node_modules)
        checks.check(f"{label}: historical database.js startup OK",
                     rc == 0 and out.startswith("OK"), out[:200])
        after = snapshot(db_path)
        verify_preserved(label, before, after)
        for t in new_tables:
            checks.check(f"{label}: table {t} created",
                         t in after["tables"])
            checks.eq(f"{label}: new table {t} starts empty",
                      after["counts"].get(t), 0)
        for t, cols in new_cols.items():
            for c in cols:
                checks.check(f"{label}: column {t}.{c} added",
                             c in after["columns"].get(t, []))
        ref = after
        print(f"  {label}: counts={after['counts']} "
              f"sales_c={after['sales_total_c']} "
              f"refunds_c={after['refunds_c']} uv={after['user_version']}")

        if label.startswith("H7"):
            conn = sqlite3.connect(str(db_path))
            row = conn.execute(
                "SELECT discount, paid_cash, paid_card FROM sales"
                " WHERE id = 1").fetchone()
            conn.close()
            checks.eq("H7: legacy sale discount=0, paid_cash NULL "
                      "(= full cash), paid_card=0", row, (0, None, 0))

        if label.startswith("H8"):
            # Inject the 6E-era deferred dataset (see docstring).
            conn = sqlite3.connect(str(db_path))
            conn.execute(
                "INSERT INTO customers (id, name) VALUES"
                " (1, 'عميل آجل قديم')")
            conn.execute(
                "INSERT INTO sales (id, total, discount, paid_cash,"
                " paid_card, customer_id, deferred_amount) VALUES"
                " (100, 300, 0, 200, 0, 1, 100)")
            conn.execute(
                "INSERT INTO sale_items (id, sale_id, medicine_id,"
                " medicine_name, quantity, unit_price, line_total)"
                " VALUES (100, 100, 1, 'دواء تراثي', 6, 50, 300)")
            for rid in (100, 101, 102):
                conn.execute(
                    "INSERT INTO sale_returns (id, sale_id,"
                    " total_refund) VALUES (?, 100, 100)", (rid,))
            conn.commit()
            conn.close()
            ref = snapshot(db_path)
            checks.eq("post-6E injection: sales total 635.99",
                      ref["sales_total_c"], 63599)
            checks.eq("post-6E injection: refunds 383.33",
                      ref["refunds_c"], 38333)
            print(f"  injected deferred sale 100 + 3 returns; "
                  f"counts={ref['counts']}")

    # H11 database.js must be byte-identical to H10 (v1.3.2 changed
    # no schema code) — and a second current startup must not
    # re-run the backfill.
    checks.eq("H11 db.js identical to H10 db.js",
              hashes["H11 v1.3.2 current (identical db.js)"],
              hashes["H10 phase8 refund-split backfill"])

    # --- Backfill verification (after H10/H11) ----------------------
    conn = sqlite3.connect(str(db_path))
    rows = conn.execute(
        "SELECT id, total_refund, cash_refund, card_refund,"
        " deferred_credit FROM sale_returns ORDER BY id").fetchall()
    conn.close()
    by_id = {r[0]: r for r in rows}
    for rid, total in ((1, 5000), (2, 3333)):
        r = by_id[rid]
        checks.eq(f"backfill legacy return {rid}: cash=total, "
                  f"card=0, deferred=0 (cents)",
                  (cents(r[2]), cents(r[3]), cents(r[4])),
                  (total, 0, 0))
    deferred = [by_id[i] for i in (100, 101, 102)]
    checks.eq("backfill deferred credits 33.33/33.34/33.33",
              [cents(r[4]) for r in deferred], [3333, 3334, 3333])
    checks.eq("backfill deferred credits sum to 100.00 exactly",
              sum(cents(r[4]) for r in deferred), 10000)
    checks.eq("backfill deferred cash = total - credit",
              [cents(r[2]) for r in deferred], [6667, 6666, 6667])
    checks.check("backfill: every return split sums to its total",
                 all(cents(r[2]) + cents(r[3]) + cents(r[4])
                     == cents(r[1]) for r in rows))
    checks.eq("final: user_version stamped 2 by current",
              ref["user_version"], 2)
    for t in BACKUP_CORE_TABLES:
        checks.check(f"final: core table {t} present",
                     t in ref["tables"])

    # Idempotence: one more current startup, splits unchanged.
    # (v1.6.0: "current" is the working-tree database.js, as in H12.)
    dbjs_cur = hist_dir / "database-worktree.js"
    rc, out = run_historical(runner, user_data, dbjs_cur, node_modules)
    checks.check("current startup again OK (idempotent)",
                 rc == 0 and out.startswith("OK"), out[:200])
    after2 = snapshot(db_path)
    verify_preserved("idempotence re-run", ref, after2)
    conn = sqlite3.connect(str(db_path))
    rows2 = conn.execute(
        "SELECT id, cash_refund, card_refund, deferred_credit"
        " FROM sale_returns ORDER BY id").fetchall()
    conn.close()
    checks.eq("no re-backfill on second current startup",
              [(r[0], cents(r[1]), cents(r[2]), cents(r[3]))
               for r in rows2],
              [(r[0], cents(r[2]), cents(r[3]), cents(r[4]))
               for r in rows])

    # --- Reverse direction: modern backup -> restore ---------------
    # Work on a copy so the chain file stays pristine for the record.
    modern = tmp / "modern.db"
    shutil.copyfile(db_path, modern)
    # Remove WAL sidecars of the copy source if any (copy is of the
    # checkpointed main file; Sim opens it fresh).
    sim = Sim(modern)
    sim.setup_owner({"username": "owner", "displayName": "المالك",
                     "password": "ownerpass123"})
    sim.login({"username": "owner", "password": "ownerpass123"})
    backup_path = tmp / "modern-backup.db"
    sim.backup_create_manual(backup_path)
    info = sim.inspect_db_file(backup_path)
    checks.eq("modern backup integrity ok", info["integrity"], "ok")
    src_counts = sim._core_counts()
    src_snap = snapshot(modern)
    sim.close()

    target_path = tmp / "target" / "pharmacy.db"
    target_path.parent.mkdir()
    target = Sim(target_path)
    target.setup_owner({"username": "other", "displayName": "آخر",
                        "password": "otherpass123"})
    target.login({"username": "other", "password": "otherpass123"})
    result = target.backup_restore(backup_path)
    checks.check("restore of modern backup succeeds",
                 bool(result.get("success")))
    checks.check("restore wrote a pre-restore safety backup",
                 Path(result["safetyBackup"]).exists())
    restored_counts = target._core_counts()
    # The backup file is the exact restored content. The live
    # source has ONE extra audit_log row (backup_create is audited
    # AFTER the verified backup snapshot is taken — production
    # behaves the same), so compare the restored DB against the
    # backup file's own counts, and separately require every
    # non-audit core table to equal the live source.
    checks.eq("restored core counts equal backup file counts",
              restored_counts, info["counts"])
    checks.eq("restored non-audit core counts equal live source",
              {k: v for k, v in restored_counts.items()
               if k != "audit_log"},
              {k: v for k, v in src_counts.items()
               if k != "audit_log"})
    checks.eq("source audit_log = backup audit_log + 1 "
              "(backup_create audited after the snapshot)",
              src_counts["audit_log"], info["counts"]["audit_log"] + 1)
    target.close()
    rsnap = snapshot(target_path)
    for key in ("sales_total_c", "sale_items_c", "purchases_c",
                "expenses_c", "refunds_c", "cash_refund_c",
                "deferred_credit_c"):
        checks.eq(f"restored {key} equals source",
                  rsnap[key], src_snap[key])
    checks.eq("restored batch quantities equal source",
              rsnap["batch_qty"], src_snap["batch_qty"])
    checks.eq("restored integrity ok", rsnap["integrity"], "ok")
    checks.eq("restored user_version 2", rsnap["user_version"], 2)

    print(f"  chain workspace kept at: {tmp}")
    return checks.finish()


if __name__ == "__main__":
    sys.exit(main())
