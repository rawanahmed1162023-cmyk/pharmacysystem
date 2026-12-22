#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Phase 42 — Five-year full-system simulation of Bershama (2.14.4)
================================================================

A realistic pharmacy runs 60 months (2027-01-01 .. 2031-12-31)
against the REAL IPC handlers extracted as one contiguous slice
from index.js (insertCashbox .. end of backup:restore, all 92
channels) on the real database.js, plus the real shelf-label
code from index.html at every price change:

  * Catalog: ~3,053 medicines sampled from the bundled Egyptian
    drug directory and imported through medicines:directoryImport,
    topped up yearly from the directory + hand-registered items.
  * Daily sales (tens of thousands of invoices): box/strip/tablet,
    cash/card/wallet/InstaPay/deferred splits, discounts under
    and over the shift cap, debt repayments, sale returns
    (preview == executed), purchases/receiving/batches/expiry
    write-offs, purchase returns, expenses (incl. backdated,
    edited, deleted), shift closings with counted variance,
    periodic counts, price changes, pharmacy renames, users and
    permission overrides, customer requests, shift notes, manual
    treasury movements, monthly manual backups verified on the
    copy (quarterly restore drills), yearly xlsx export and
    auto-backup, and one real backup:restore at the end.
  * Monthly invariants: per-medicine stock equation in the
    smallest unit, drawer equation across tables to the piaster,
    invoice/return split sums, customer balances (independent
    model), home/treasury figures, quarterly profit vs
    independent components, no impossible negatives, opened-lot
    cost closure, no sub-piaster fractions, no allocation from
    an expired batch, audit log only grows, foreign keys clean.
  * Performance and database size at five-year volume.

Documented simulation seams (no production code touched):
Electron dialogs, the simulated clock (Africa/Cairo) with
day-end restamping inside each actor's shift window, session
switching in place of license-gated login (the refusal itself
is verified), and synchronous=OFF for speed. SQLite
date('now') stays on the real clock, so simulated-expired
stock is written off by count before resale, as a real
pharmacy does; expired-sale refusal itself is covered by the
mega/aging batteries with real past dates.

Run:  python3 tests/phase42_five_years.py
      PHASE42_MONTHS=2 python3 tests/phase42_five_years.py (smoke)
Exit code 0 = every check passed, 1 = at least one check failed.
"""

import json
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
PKG = json.loads((REPO / "package.json").read_text(encoding="utf-8"))

checks = failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL:", name, detail)


print("== Static anchors ==")
import re as _re
check("package version is semver and UI badge matches it",
      _re.fullmatch(r"\d+\.\d+\.\d+", PKG["version"]) is not None
      and f"الإصدار {PKG['version']}" in INDEX_HTML,
      PKG["version"])
check("handler slice anchors exist",
      "const insertCashbox" in INDEX_JS
      and "// نسخة تلقائية عند بدء التشغيل" in INDEX_JS)
for channel in ["sales:complete", "sales:return", "purchases:complete",
                "purchases:return", "expenses:add",
                "customers:recordPayment", "inventory:adjust",
                "reports:closeShift", "reports:getProfit",
                "reports:getHomeSummary", "treasury:addManual",
                "medicines:directoryImport", "users:setPermissions",
                "settings:update", "backup:createManual",
                "backup:restore", "data:exportAll"]:
    check("handler present: " + channel,
          ("ipcMain.handle('%s'" % channel) in INDEX_JS)
check("labels block present in index.html",
      "// ملصقات الأسعار (2.14.2" in INDEX_HTML
      and "printSelectedLabels" in INDEX_HTML)
check("drug directory shipped",
      (REPO / "drug-directory.json.gz").exists())

# better-sqlite3 for the Node driver (same convention as phase39).
bs3 = Path.home() / "workspace" / "tools" / "bs3"
link = Path("/tmp/bs3")
if bs3.exists() and not (link / "node_modules").exists():
    if link.is_symlink() or link.exists():
        link.unlink()
    link.symlink_to(bs3)

print("== Node five-year simulation ==")
env = dict(os.environ)
env["NODE_PATH"] = "/tmp/bs3/node_modules"
env["TZ"] = "Africa/Cairo"
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase42_five_years_node.js")],
    capture_output=True, text=True, env=env)
summary = None
for line in result.stdout.splitlines():
    if line.startswith("PHASE42_JSON "):
        summary = json.loads(line[len("PHASE42_JSON "):])
    elif line.startswith("PHASE42_CRASH"):
        print(line[:2000])
    elif line.startswith("FAIL:"):
        print(line)
if result.returncode != 0 and summary is None:
    print(result.stdout.strip()[-2000:])
    print(result.stderr.strip()[-2000:])
check("node simulation completed", summary is not None)
if summary:
    s = summary["stats"]
    months = int(env.get("PHASE42_MONTHS", "60"))
    print("  simulation: %d months / %d days, %d sales invoices, "
          "%d sale returns, %d purchases, %d purchase returns, "
          "%d expenses, %d debt payments, %d shift closings, "
          "%d inventory counts (%d expiry write-offs), "
          "%d price changes, %d labels verified, %d backups "
          "(%d drills), %d exports"
          % (s["months"], s["days"], s["sales"], s["saleReturns"],
             s["purchases"], s["purchaseReturns"], s["expenses"],
             s["customerPayments"], s["shiftClosings"],
             s["inventoryCounts"], s["expiryWriteOffs"],
             s["priceChanges"], s["labelsVerified"], s["backups"],
             s["backupDrills"], s["exports"]))
    print("  units: %d box lines, %d strip lines, %d tablet lines; "
          "%d deferred invoices, %d discounted"
          % (s["boxLines"], s["stripLines"], s["tabletLines"],
             s["deferredSales"], s["discountedSales"]))
    print("  drawer %.2f EGP, receivables %.2f EGP, audit rows %d, "
          "database %.1f MB, elapsed %.1fs"
          % (summary["drawerEGP"], summary["receivablesEGP"],
             summary["auditRows"],
             summary["dbSizeBytes"] / 1048576,
             summary["elapsedSec"]))
    for entry in summary["perf"]:
        print("  perf %-38s median %sms max %sms"
              % (entry["label"], entry["medianMs"], entry["maxMs"]))
    check("simulated the requested months", s["months"] == months,
          s["months"])
    if months >= 60:
        check("tens of thousands of invoices", s["sales"] > 40000,
              s["sales"])
        check("thousands of medicines imported",
              s["medicinesImported"] > 3000, s["medicinesImported"])
        check("strip and tablet selling exercised",
              s["stripLines"] > 1000 and s["tabletLines"] > 1000)
        check("monthly backups all taken", s["backups"] >= 60,
              s["backups"])
    check("no node check failed", summary["failures"] == 0,
          "; ".join(summary["failSamples"][:5]))
    check("node exit code clean", result.returncode == 0)

print()
print("TOTAL: %d checks — %d passed, %d failed"
      % (checks, checks - failures, failures))
if failures:
    sys.exit(1)
print("ALL CHECKS PASSED")
