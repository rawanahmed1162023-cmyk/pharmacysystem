#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 13 — Excel export/import battery (longevity pack, track 4)
================================================================

Covers the track-4 work:

  * xlsx.js: a pure-Node xlsx builder/parser (ZIP with hand-rolled
    CRC32 + zlib deflateRaw; inlineStr on write, inlineStr AND
    sharedStrings on read; no Electron, no new dependency).
  * index.js: owner-only `data:exportAll` channel (same
    'backup:manage' guard as the backup channels) exporting every
    operational table either as one multi-sheet .xlsx (buildXlsx)
    or as a CSV folder (one UTF-8-BOM file per table), audited as
    'data_export'; plus `medicines:importXlsx`, which parses the
    uploaded file with parseXlsx in the main process and feeds the
    rows through the SAME import core as CSV (importMedicineRows,
    extracted from the medicines:import handler).
  * preload.js / index.html: export buttons in the backup section
    and an import panel that accepts .xlsx as well as .csv.

What runs REAL production code (tests/phase13_excel_node.js):
  * database.js on disk (electron stubbed, phase-3B style), seeded
    with Arabic text, decimal money, NULLs and CSV-hostile values.
  * The export core and the import core extracted VERBATIM from
    index.js and evaluated against the real database — the .xlsx
    and the CSV folder are production output, not rewrites.
  * The exported medicines sheet is re-imported into a second,
    empty production database through parseXlsx +
    medicineObjectsFromTableRows + importMedicineRows.

Independently verified here with openpyxl and Python's csv/sqlite3:
sheet names, row counts, sample values, and money-column sums in
cents against the seeded database; CSV files, BOM and row counts;
corrupt-file rejection; and static checks (guards, audit, UI,
no new dependency in package.json).

Run:  python3 tests/phase13_excel.py
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import csv
import io
import json
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
PRELOAD_JS = (REPO / "preload.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
XLSX_JS = (REPO / "xlsx.js").read_text(encoding="utf-8")

PASSED = 0
FAILED = 0
FAILURES = []


def check(name, condition, detail=""):
    global PASSED, FAILED
    if condition:
        PASSED += 1
        print(f"  PASS  {name}")
    else:
        FAILED += 1
        FAILURES.append(name)
        print(f"  FAIL  {name}  {detail}")


# ---------------------------------------------------------------------------
# 1. Static checks
# ---------------------------------------------------------------------------

print("== S) Static checks: channels, guards, audit, UI, dependencies ==")


def handler_block(src, channel):
    start = src.index(f"ipcMain.handle('{channel}'")
    nxt = src.find("ipcMain.handle('", start + 1)
    return src[start:nxt if nxt >= 0 else len(src)]


# v2.15.0 (8b): the export handler is the named handleExportAll,
# registered on both data:exportAll and export:chunked.
_eb_start = INDEX_JS.index("async function handleExportAll")
_eb_end = INDEX_JS.index(
    "ipcMain.handle('export:chunked', handleExportAll);")
export_block = INDEX_JS[_eb_start:_eb_end]
check(
    "data:exportAll guarded by backup:manage (owner-only, like backup)",
    "requirePermission('backup:manage')" in export_block,
)
check(
    "data:exportAll writes a data_export audit entry",
    "'data_export'" in export_block and "logAudit(" in export_block,
)
check(
    "data:exportAll offers both xlsx and csv formats",
    "buildXlsx(" in export_block and "writeExportCsvFolder(" in export_block,
)
check(
    "data:exportAll uses project dialogs (save for file, open for folder)",
    "showSaveDialog" in export_block and "showOpenDialog" in export_block
    and "createDirectory" in export_block,
)

xlsx_import_block = handler_block(INDEX_JS, "medicines:importXlsx")
check(
    "medicines:importXlsx guarded by medicines:add",
    "requirePermission('medicines:add')" in xlsx_import_block,
)
check(
    # دفعة Excel (109): التحليل انتقل لمساعد مشترك بين ملخص
    # التأكيد قبل الحفظ والاستيراد نفسه، والاستيراد يمرر
    # meta الأعمدة المتجاهلة/المخفية لنفس النواة.
    "medicines:importXlsx parses with parseXlsxRows and reuses the import core",
    "parseImportXlsxMedicines(base64)" in xlsx_import_block
    and "parseXlsxRows(" in INDEX_JS
    and "importMedicineRows(medicines, 'Excel', {" in xlsx_import_block,
)
check(
    "medicines:import (CSV) delegates to the same import core",
    "return importMedicineRows(rows, 'CSV', { meta });" in INDEX_JS,
)
check(
    "import core keeps its transaction and audit (phase 6B contract)",
    "db.transaction" in INDEX_JS and "'medicine_import'" in INDEX_JS,
)

check(
    "preload exposes exportAllData -> data:exportAll",
    "exportAllData" in PRELOAD_JS and "data:exportAll" in PRELOAD_JS,
)
check(
    "preload exposes importMedicinesXlsx -> medicines:importXlsx",
    "importMedicinesXlsx" in PRELOAD_JS and "medicines:importXlsx" in PRELOAD_JS,
)

for marker in [
    'id="exportXlsxBtn"',
    'id="exportCsvFolderBtn"',
    'id="exportMessage"',
    "api.exportAllData(",
    "api.importMedicinesXlsx(",
    ".xlsx",
]:
    check(f"index.html contains {marker}", marker in INDEX_HTML)

check(
    "import file input accepts .xlsx as well as .csv",
    'accept=".csv,.xlsx' in INDEX_HTML,
)

check(
    "xlsx.js is pure (no electron require)",
    "require('electron')" not in XLSX_JS and 'require("electron")' not in XLSX_JS,
)
check(
    "xlsx.js uses only the built-in zlib",
    "require('zlib')" in XLSX_JS,
)
check(
    "index.js requires ./xlsx",
    "require('./xlsx')" in INDEX_JS,
)

import json as _json

package = _json.loads((REPO / "package.json").read_text(encoding="utf-8"))
check(
    "package.json dependencies unchanged (only better-sqlite3)",
    package.get("dependencies") == {"better-sqlite3": "^13.0.3"},
    f"(got {package.get('dependencies')})",
)
check(
    "package.json devDependencies unchanged",
    set(package.get("devDependencies", {})) ==
    {"@electron/rebuild", "electron", "electron-builder"},
)

# ---------------------------------------------------------------------------
# 2. Real Node run: production export + import round trip
# ---------------------------------------------------------------------------

print("== N) Real Node battery (production code on a real database) ==")

candidates = []
if os.environ.get("NODE_PATH"):
    candidates += os.environ["NODE_PATH"].split(os.pathsep)
candidates += [str(REPO / "node_modules"), "/tmp/bs3/node_modules"]
node_modules = next(
    (c for c in candidates if os.path.isdir(os.path.join(c, "better-sqlite3"))),
    None,
)

if node_modules is None:
    check("better-sqlite3 resolvable for the Node battery", False,
          "not found in NODE_PATH, repo node_modules or /tmp/bs3/node_modules")
else:
    import openpyxl

    workdir = tempfile.mkdtemp(prefix="ph13-py-")

    # A real-Excel-style medicines file, written by openpyxl
    # (sharedStrings style) for parseXlsx to read on the Node side.
    openpyxl_file = os.path.join(workdir, "openpyxl-meds.xlsx")
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "medicines"
    ws.append(["name", "barcode", "selling_price", "purchase_price", "min_stock"])
    ws.append(["دواء من اكسل حقيقي", "622100000777", 33.25, 20, 7])
    ws.append(["Second Med", None, 10, None, None])
    wb.save(openpyxl_file)

    env = dict(os.environ)
    env["NODE_PATH"] = node_modules
    proc = subprocess.run(
        ["node", str(REPO / "tests" / "phase13_excel_node.js"),
         workdir, openpyxl_file],
        capture_output=True, text=True, env=env, timeout=300,
    )

    result_line = next(
        (l for l in proc.stdout.splitlines() if l.startswith("RESULT_JSON ")),
        None,
    )
    check("node helper produced a result", result_line is not None,
          proc.stdout[-500:] + proc.stderr[-500:])

    if result_line is not None:
        R = json.loads(result_line[len("RESULT_JSON "):])
        tables = [t["name"] for t in R["exportTables"]]
        counts = R["tableCounts"]

        check(
            # v1.6.0 adaptation: customer_requests joined the
            # export set, so the operational table count is 19.
            # v2.0.0 adaptation: opened_stock joined the export
            # set the same way, so the count became 20.
            # v2.7.0 adaptation: shift_notes joined the same
            # way, so the count is now 21.
            # 29 جدولًا في الشجرة الحالية والدليل (توقع 28
            # كان سابقًا لدفعات متوازية داخل 2.19.28).
            "export covers all operational tables (29)",
            len(tables) == 29 and tables[0] == "medicines",
            f"(got {tables})",
        )
        check(
            "per-table exported row counts match the database",
            all(t["rowCount"] == counts[t["name"]] for t in R["exportTables"]),
        )

        # --- openpyxl verification of the production .xlsx ---------
        wb = openpyxl.load_workbook(R["xlsxPath"])
        check(
            "openpyxl: sheet names are exactly the table names, in order",
            wb.sheetnames == tables,
            f"(got {wb.sheetnames})",
        )

        def sheet_rows(name):
            return list(wb[name].iter_rows(values_only=True))

        def sheet_sum_cents(sheet, column_header):
            rows = sheet_rows(sheet)
            idx = list(rows[0]).index(column_header)
            return round(sum((r[idx] or 0) for r in rows[1:]) * 100)

        counts_ok = all(
            len(sheet_rows(name)) == counts[name] + 1 for name in tables
        )
        check("openpyxl: every sheet has header + exact DB row count", counts_ok)

        meds = sheet_rows("medicines")
        check(
            "openpyxl: medicines header uses the real column names",
            meds[0][1] == "name" and "selling_price" in meds[0],
            f"(got {meds[0]})",
        )
        check(
            "openpyxl: Arabic medicine name survives export",
            any(r[1] == "بانادول إكسترا ٥٠٠ مجم" for r in meds[1:]),
        )
        check(
            "openpyxl: decimal selling price exact (25.50)",
            any(abs((r[5] or 0) - 25.50) < 1e-9 for r in meds[1:]),
        )
        check(
            "openpyxl: NULL barcode exports as empty cell",
            any(r[1] == "شراب كحة للأطفال" and r[2] is None for r in meds[1:]),
        )

        money = R["moneySumsCents"]
        check(
            "openpyxl: sales.total sum matches DB to the cent",
            sheet_sum_cents("sales", "total") == money["sales_total"],
            f"({sheet_sum_cents('sales', 'total')} vs {money['sales_total']})",
        )
        check(
            "openpyxl: purchases.total sum matches DB to the cent",
            sheet_sum_cents("purchases", "total") == money["purchases_total"],
        )
        check(
            "openpyxl: expenses.amount sum matches DB to the cent",
            sheet_sum_cents("expenses", "amount") == money["expenses_amount"],
        )
        check(
            "openpyxl: customer_payments.amount sum matches DB to the cent",
            sheet_sum_cents("customer_payments", "amount")
            == money["customer_payments_amount"],
        )
        check(
            "openpyxl: medicines.selling_price sum matches DB to the cent",
            sheet_sum_cents("medicines", "selling_price")
            == money["medicines_selling"],
        )

        # Independent cross-check of the sums against sqlite directly.
        conn = sqlite3.connect(R["dbPath"])
        db_sales_cents = round(
            conn.execute("SELECT SUM(total) FROM sales").fetchone()[0] * 100
        )
        conn.close()
        check(
            "sqlite cross-check: sales sum in cents is the seeded 107.00",
            db_sales_cents == money["sales_total"] == 10700,
        )

        # --- parseXlsx shape ----------------------------------------
        check(
            "parseXlsx: first sheet is medicines with the real header row",
            R["parsedHeader"][1] == "name"
            and R["parsedFirstSheetRows"] == counts["medicines"] + 1,
            f"(got header={R['parsedHeader']}, rows={R['parsedFirstSheetRows']})",
        )

        # --- Round trip: exported medicines sheet -> empty DB -------
        rt = R["roundTrip"]
        check(
            "round trip: all medicines re-imported, none skipped/errored",
            rt["inserted"] == rt["expectedCount"] == 3
            and rt["skipped"] == 0 and rt["errors"] == [],
            f"(got {rt['inserted']}/{rt['expectedCount']}, errors={rt['errors']})",
        )

        def med_key(m):
            return (
                m["name"], m["barcode"],
                round(m["purchase_price"] * 100),
                round(m["selling_price"] * 100),
                m["min_stock"],
            )

        check(
            "round trip: re-imported medicines equal the originals exactly",
            [med_key(m) for m in rt["medicines"]]
            == [med_key(m) for m in R["originalMedicines"]],
        )
        check(
            "round trip: import wrote a medicine_import audit entry",
            rt["auditActions"] == ["medicine_import"],
            f"(got {rt['auditActions']})",
        )

        # --- CSV folder ----------------------------------------------
        expected_files = sorted(t + ".csv" for t in tables)
        check(
            "CSV: one file per table",
            R["csvFiles"] == expected_files,
            f"(got {R['csvFiles']})",
        )

        bom_ok = True
        csv_counts_ok = True
        for name in tables:
            raw = Path(R["csvDir"], name + ".csv").read_bytes()
            if not raw.startswith(b"\xef\xbb\xbf"):
                bom_ok = False
            rows = list(csv.reader(io.StringIO(raw.decode("utf-8-sig"))))
            if len(rows) != counts[name] + 1:
                csv_counts_ok = False
        check("CSV: every file starts with the UTF-8 BOM", bom_ok)
        check("CSV: every file has header + exact DB row count", csv_counts_ok)

        meds_csv = list(csv.reader(io.StringIO(
            Path(R["csvDir"], "medicines.csv").read_text(encoding="utf-8-sig")
        )))
        check(
            "CSV: Arabic name and comma/quote name survive quoting",
            any(r[1] == "بانادول إكسترا ٥٠٠ مجم" for r in meds_csv[1:])
            and any(r[1] == 'Vitamin C, "1000mg" effervescent' for r in meds_csv[1:]),
        )

        # --- Zero purchase_price column round trip -------------------
        zp = R["zeroPurchase"]
        check(
            "zero column: sync+chunked export substitutes last positive "
            "purchase price (40.25), empty when never purchased, "
            "positive column unchanged",
            zp["export"]["sync"] == {"z1": 40.25, "z2": None, "z3": 99.99}
            and zp["export"]["chunked"] == zp["export"]["sync"],
            f"(got {zp['export']})",
        )
        zp_csv = list(csv.reader(io.StringIO(
            zp["export"]["csv"].lstrip("\ufeff"))))
        zp_header = zp_csv[0]
        zp_price = zp_header.index("purchase_price")
        zp_name = zp_header.index("name")
        zp_csv_prices = {r[zp_name]: r[zp_price] for r in zp_csv[1:]}
        check(
            "zero column: CSV carries 40.25 and an empty cell, never 0",
            zp_csv_prices.get("دواء عموده صفر") == "40.25"
            and zp_csv_prices.get("دواء بلا شراء") == "",
            f"(got {zp_csv_prices})",
        )
        check(
            "zero column: exported sheet re-imports 3/3 with no errors",
            zp["imported"] == 3 and zp["skipped"] == 0
            and zp["errors"] == [],
            f"(got {zp['imported']}, errors={zp['errors']})",
        )
        zp_meds = {m["name"]: m for m in zp["medicines"]}
        check(
            "zero column: re-imported prices/barcodes/min_stock exact",
            zp_meds["دواء عموده صفر"]["purchase_price"] == 40.25
            and zp_meds["دواء عموده صفر"]["selling_price"] == 55.50
            and zp_meds["دواء عموده صفر"]["barcode"] == "000622100000101"
            and zp_meds["دواء عموده صفر"]["min_stock"] == 7
            and zp_meds["دواء بلا شراء"]["purchase_price"] == 0
            and zp_meds["دواء بلا شراء"]["selling_price"] == 20.00
            and zp_meds["دواء بلا شراء"]["barcode"] == "000622100000102"
            and zp_meds["دواء بلا شراء"]["min_stock"] == 3
            and zp_meds["دواء عموده موجب"]["purchase_price"] == 99.99,
            f"(got {zp['medicines']})",
        )
        check(
            "explicit zero purchase price in a file is still rejected",
            zp["explicitZero"]["inserted"] == 0
            and len(zp["explicitZero"]["errors"]) == 1
            and "أكبر من صفر" in zp["explicitZero"]["errors"][0]["reason"],
            f"(got {zp['explicitZero']})",
        )

        # --- Corrupt files --------------------------------------------
        for label in ["randomBytes", "truncatedZip", "zipWithoutWorkbook"]:
            entry = R["checks"].get(label, {})
            check(
                f"corrupt xlsx rejected ({label}) with a clear Arabic message",
                entry.get("rejected") is True
                and "ليس ملف Excel صالحًا" in entry.get("message", ""),
                f"(got {entry})",
            )
        check(
            "corrupt import attempt inserts nothing",
            R["corruptImport"]["medicinesInDb"] == 0
            and R["corruptImport"]["error"] is not None,
            f"(got {R['corruptImport']})",
        )

        # --- openpyxl-made file (sharedStrings) through parseXlsx -----
        parsed_real = R.get("openpyxlParsed")
        check(
            "parseXlsx reads a real Excel file (sharedStrings style)",
            isinstance(parsed_real, list)
            and parsed_real[0][0] == "name"
            and parsed_real[1][0] == "دواء من اكسل حقيقي"
            and parsed_real[1][2] == "33.25",
            f"(got {parsed_real})",
        )

print()
print(f"TOTAL: {PASSED} passed, {FAILED} failed")
if FAILURES:
    print("FAILURES:", *FAILURES, sep="\n  - ")
sys.exit(1 if FAILED else 0)
