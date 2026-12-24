#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 38 (الإصدار 2.13.2): إصلاحات المراجعة الشاملة
2026-12-12 — 13 عالية + المتوسطات المؤكدة. فحوص ساكنة لكل
إصلاح + بطارية Node حقيقية (ترحيل تقسيم الاسترداد، تطبيع
عربي، حقن CSV، CRC، تطبيع سلة الشرائط)."""
import json
import os
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
H = (REPO / "index.html").read_text(encoding="utf-8")
JS = (REPO / "index.js").read_text(encoding="utf-8")
DB = (REPO / "database.js").read_text(encoding="utf-8")
XL = (REPO / "xlsx.js").read_text(encoding="utf-8")
PRE = (REPO / "preload.js").read_text(encoding="utf-8")
PKG = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
LOCK = json.loads((REPO / "package-lock.json").read_text(encoding="utf-8"))
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print("FAIL:", name, detail)


VERSION = PKG["version"]
print("== Version consistency (derived from package.json) ==")
check("package.json version is semver", bool(re.fullmatch(r"\d+\.\d+\.\d+", VERSION)), VERSION)
check("package-lock version matches package.json", LOCK["version"] == VERSION, LOCK["version"])
check("package-lock root version matches package.json",
      LOCK["packages"][""]["version"] == VERSION,
      LOCK["packages"][""]["version"])
check("UI version badge matches package.json", f"— الإصدار {VERSION}" in H, VERSION)

print("== High 1: batch edit ==")
check("parseStrictExpiryDate defined",
      "function parseStrictExpiryDate" in JS)
check("batch update syncs opened lots",
      "UPDATE opened_stock SET expiry_date = ? WHERE source_batch_id = ?" in JS)
check("batch update syncs purchase items",
      "UPDATE purchase_items SET expiry_date = ? WHERE batch_id = ?" in JS)

print("== High 2/3: strip cart + settlements ==")
check("cart normalization called",
      H.count("normalizeSaleLinesForMedicine(") >= 4)
check("settlements subtract refunds",
      "returns.card_refund_total" in JS
      and "returns.wallet_refund_total" in JS
      and "returns.instapay_refund_total" in JS)
check("settlement labels mention returns",
      H.count("(بيع وتحصيل آجل ومرتجع ومدفوعات موردين)") == 3)

print("== High 4: refund split migration ==")
check("atomic alter+backfill", "db.transaction(() => {" in DB)
check("damaged-row repair detection",
      "damagedSales" in DB and "splitSumCents" in DB)

print("== High 5: shift closing last minute ==")
check("to inclusive minute both paths",
      H.count("+ 60000") >= 2)

print("== High 6: manual backup status ==")
check("server field renamed", "last_manual_backup_at: lastManualAt" in JS)
check("no stale field name", "last_manual_at" not in JS)

print("== High 7/8: backup delete-after-success + restore ==")
check("delete todays only after rename",
      JS.index("fs.renameSync(tmpPath, destPath)") <
      JS.index("بعد نجاح البديل فقط"))
check("no copy over live DB",
      "fs.copyFileSync(tmpPath, dbFilePath)" not in JS
      and "fs.copyFileSync(safetyPath, dbFilePath)" not in JS)
check("fsync used", "fs.fsyncSync" in JS)
check("restore marker + recovery",
      "restore-pending.json" in JS
      and "recoverInterruptedRestore" in JS)

print("== High 9/11: permissions + home ==")
check("users handlers owner-only",
      JS.count("requireOwner()") >= 6
      and "requirePermission('users:manage')" not in JS)
check("users:manage stripped for non-owner",
      "effective.delete('users:manage')" in JS)
check("permission editor has no users:manage",
      "'users:manage':" not in H)
check("users:list enriched",
      "permissions: permissionsForUser(row)" in JS)
check("home summary visible to all users (owner 2.13.2)",
      "أرقام الرئيسية ظاهرة لكل المستخدمين" in JS
      and "drawer_balance:" in JS
      and "can('treasury:view')" not in JS)
check("home strip hides null fields",
      "homeDrawerBalanceWrap" in H)

print("== High 10: receiving prices ==")
check("empty price rejected in UI", "سعر الشراء مطلوب" in H
      or "اكتب سعر" in H)
check("prefill not sticky", "prefillPurchasePrices" in H)

print("== High 12: recovery clock ==")
check("display does not touch floor",
      "عرض السؤال لا يكتب الأرضية" in JS)
check("poisoned floor heals", "شفاء أرضية مسمومة" in JS)
check("reset heals floor",
      "security_recovery_clock_floor = ?" in JS)

print("== High 13: training isolation ==")
check("training guard on 5 channels",
      JS.count("assertNotTraining(") >= 6)
check("auto backup skipped in training",
      "if (TRAINING_MODE) {\n    return Promise.resolve(false);" in JS)

print("== Mediums: money ==")
check("double-submit guards",
      H.count("if (submitting) return submittingBusyMessage();") >= 6)
check("expense stamped now, no backdating possible (2.14.4)",
      "expenseCreatedAt" not in JS and 'id="expenseDate"' not in H)
check("return reason on actual cash out",
      "(cashRefund > 0 || deferredExcess > 0) && !returnReason" in JS)
check("return preview channel",
      "sales:returnPreview" in JS and "previewReturnSale" in PRE
      and "نقدًا من الدرج" in H)
check("atomic treasury manual + close",
      "const doClose = db.transaction" in JS)
check("uncosted profit net",
      "uncostedNet" in JS and "uncosted_net_sales" in JS)
check("duplicate supplier invoice warning",
      "DUPLICATE_INVOICE" in JS and "DUPLICATE_INVOICE" in H)
check("purchase/count caps",
      "1000000" in JS or "1_000_000" in JS or "1000000" in H)

print("== Mediums: backup/export/excel ==")
for table in ["sale_item_opened", "sale_return_item_opened",
              "shift_closings"]:
    check("table in backup+export lists " + table,
          JS.count("'" + table + "'") >= 2)
check("backup lock", "withBackupLock" in JS)
check("atomic write helper", "function writeFileAtomic" in JS)
check("csv formula escape", "حقن صيغ CSV" in JS)
check("xlsx caps + CRC",
      "MAX_ENTRY_BYTES" in XL and "maxOutputLength" in XL
      and "crc32(data) !== expectedCrc" in XL)
check("import strips definition",
      "strips_per_box" in JS and "عدد الشرائط" in JS)

print("== Mediums: security/UI ==")
check("report print CSS", "#reportPrint," in H)
check("print reloads first",
      "await loadProfitReport()" in H
      and "await loadTopMedicines()" in H
      and "await loadMedicineMovement()" in H)
check("notes hidden on logout",
      "'requests', 'notes'" in H and "shiftNotesList" in H)
check("training card owner-only + alert",
      "trainingCard" in H and "alert(friendlyErrorMessage(error))" in H)
check("electron menu + devtools locked",
      "Menu.setApplicationMenu" in JS
      and "devTools: !app.isPackaged" in JS)
check("masked change-password panel",
      'id="changePasswordPanel"' in H
      and "prompt('كلمة المرور الحالية" not in H)
check("password guess limit",
      "verifyCurrentPasswordWithLimit" in JS)
check("license follows session",
      "sessionReadOnly = !computeLicenseStatus().licensed" in JS)
check("expired license reaches login",
      "expiredLicense" in H and "renewLicenseBtn" in H)
check("security answer min 8 + masked",
      "answer.length < 8" in JS
      and 'id="securityAnswer" type="password"' in H
      and 'id="setupSecurityAnswer" type="password"' in H
      and 'id="settingSecurityAnswer" type="password"' in H)
check("audit filter options channel",
      "audit:filterOptions" in JS and "getAuditFilterOptions" in PRE)
check("audit labels fixed + complete",
      "inventory_adjust: 'تسوية جرد'" in H
      and "stock_adjust" not in H
      and "login_failed:" in H and "treasury_manual:" in H)
check("saved cart per user", "stashedSaleItemsByUser" in H)
check("expiry alerts include opened lots",
      "opened_expiry_date" in JS)

ids = re.findall(r'\bid="([^"]+)"', H)
check("ids unique", len(ids) == len(set(ids)), str(len(ids)))

print("== Node battery (real code) ==")
env = dict(os.environ)
env["NODE_PATH"] = "/tmp/bs3/node_modules"
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase38_full_review_node.js")],
    capture_output=True, text=True, timeout=600, env=env)
sys.stdout.write(result.stdout)
sys.stderr.write(result.stderr)
node_checks = 0
for line in result.stdout.splitlines():
    if line.startswith("phase38 node:"):
        node_checks = int(line.split(":")[1].split("checks")[0])
check("node battery passes", result.returncode == 0,
      f"exit={result.returncode}")
checks += node_checks

print(f"phase38: {checks} checks, {failures} failures")
sys.exit(1 if failures else 0)
