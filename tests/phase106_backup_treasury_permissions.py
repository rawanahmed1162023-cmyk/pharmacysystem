#!/usr/bin/env python3
"""المرحلة 106 (داخل 2.19.28): دفعات النسخ 2057 والدرج
2127 والصلاحيات 2157 — الناجون بأصغر صورة.

سلوك الخادم الحقيقي في phase106_..._node.js؛ هنا فحوص
نصية على توصيلات الواجهة والدليلين والمقتولات/القرارات
التي لم تُنفذ (حد تنبيه الخارجية، فصل إنشاء فقط، قفل
خمول جديد، تغيير إجباري، تصفير عداد، سبب فرق تقفيل).
"""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
SELLER = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


def segment(src, start, end):
    return src[src.index(start):src.index(end, src.index(start))]


# ===== نسخ 2057 =====
check("backup:manage stripped for non-owner",
      "effective.delete('backup:manage')" in JS
      and "permission !== 'backup:manage'" in JS)
check("backup not in permission editor labels",
      "'backup:manage': 'النسخ الاحتياطي والاستعادة" not in HTML)
check("destination classification wired",
      "function backupDestinationKind" in JS
      and "وجهة خارجية على قرص مختلف" in JS
      and "ليست خارجية" in JS)
check("manual inside backups dir refused server-side",
      "destination.insideBackupDir" in JS
      and "جوه مجلد النسخ نفسه" in JS)
status = segment(JS, "ipcMain.handle('backup:getStatus'",
                 "ipcMain.handle('backup:getRestoreReconciliation'")
check("external stale from classified rows only",
      "last_external_backup_at" in status
      and "external_stale" in status
      and "وجهة خارجية على قرص مختلف" in status)
check("no valid label in backup status/badge",
      "آخر نسخة صالحة" not in JS and "آخر نسخة صالحة" not in HTML)
check("badge shows external age",
      "function externalBackupAgeText" in HTML
      and "آخر نسخة خارجية" in HTML
      and "externalBackupAgeText(status" in HTML)
check("restore money diff + pharmacy warning + users",
      "function financialSnapshot" in JS
      and "فرق الفلوس لو استعدت النسخة دي" in JS
      and "نسخة صيدلية تانية" in JS
      and "المستخدمون اللي هيرجعوا" in JS)
check("wallet/instapay in snapshot confirm and reconciliation",
      "methodNetCents('wallet')" in JS
      and "methodNetCents('instapay')" in JS
      and "wallet_cents: walletCents" in JS
      and "instapay_cents: instapayCents" in JS
      and JS.count("'wallet_cents'") >= 1
      and JS.count("'instapay_cents'") >= 1
      and "'wallet_cents'" in HTML
      and "'instapay_cents'" in HTML
      and "صافي المحفظة الإلكترونية التراكمي" in JS
      and "صافي المحفظة الإلكترونية التراكمي" in HTML
      and "صافي إنستا باي التراكمي" in JS
      and "صافي إنستا باي التراكمي" in HTML
      and "المحفظة الإلكترونية وإنستا باي" in GUIDE)
check("reconciliation screen wired end to end",
      'id="restoreReconciliationPanel"' in HTML
      and "refreshRestoreReconciliation" in HTML
      and "getRestoreReconciliation" in PRELOAD
      and "backup:getRestoreReconciliation" in JS
      and "قائمة إعادة الإدخال" in HTML
      and "ما عملش أي قيود تصحيح" in HTML)
check("reconciliation gated by planted audit id",
      "instr(details, ?)" in JS
      and "restore-reconciliation.json" in JS)
check("temp replacement rechecked",
      "validateRestoreCandidate(inspectDatabaseFile(restoreTmpPath))"
      in JS)
check("oldest pre-restore pinned + corrupt pruned",
      "تثبيت أقدم نسخة أمان" in JS
      and "function pruneCorruptBackups" in JS
      and "files.slice(2)" in JS)
check("busy sentence + safe eject",
      HTML.count("لا تغلق البرنامج ولا تنزع الفلاشة") >= 2
      and "اخرج الفلاشة بأمان" in HTML)
check("device-died journey both guides + install flash",
      "الجهاز مات صباحًا" in GUIDE
      and "الجهاز مات صباحًا" in SELLER
      and "فلاشة يوم التركيب" in SELLER)
check("guide button names match UI",
      "إنشاء نسخة احتياطية يدوية الآن" in GUIDE
      and "استعادة من ملف نسخة احتياطية" in GUIDE
      and "«نسخة يدوية الآن»" not in GUIDE)
check("alert limit unchanged, no create-only split",
      "MANUAL_BACKUP_STALE_DAYS = 30" in JS
      and "backup:createOnly" not in JS
      and "backup:create" not in JS.replace(
          "backup:createManual", ""))

# ===== درج 2127 =====
logout = segment(HTML, "async function doLogout()",
                 "function closeChangePasswordPanel")
check("logout clears shift + treasury drafts",
      all(x in logout for x in [
          "clearValue('shiftFrom', '')",
          "clearValue('shiftCountedAmount', '')",
          "clearValue('treasuryDirection', 'in')",
          "clearValue('treasuryAmount', '')",
          "clearValue('treasuryNotes', '')",
          "shiftPanelSessionKey = null"]))
prepare = segment(HTML, "async function prepareShiftPanel()",
                  "async function openShiftClosing()")
check("from resets on new session",
      "shiftPanelSessionKey" in prepare
      and "currentUserInfo.started_at" in prepare)
closings = segment(HTML, "async function loadShiftClosings()",
                   "async function loadShiftSummary()")
check("cashier closings register not owner-hidden",
      "role !== 'owner'" not in closings
      and "الكاشير يرى تقفيلاته هو" in closings)
check("close submit lock",
      "shiftCloseInFlight" in HTML
      and 'id="closeShiftBtn"' in HTML)
check("overlap dates local server-side",
      "formatLocalDateTimeValue(overlapping.period_from)" in JS)
check("treasury direction back to in after save",
      "الاتجاه يرجع «داخل» بعد كل حفظ" in HTML
      and "getElementById('treasuryDirection').value = 'in'"
      in HTML)
check("settlement Arabic label in treasury list",
      "owner_settlement: 'تسوية المالك واستلام الدرج'" in HTML
      and "tx.source_label" in HTML)
check("settlement confirm warns uncounted variance does not carry",
      "فرق الدرج مش هيتسجل ومش هيترحّل" in HTML
      and "مش هيترحّل للوردية التالية" in GUIDE)
check("no closing variance reason built",
      "سبب فرق التقفيل" not in HTML and "variance_reason" not in JS)

# ===== صلاحيات 2157 =====
check("security question example changed both places",
      "اسم أول صيدلية اشتغلت فيها" not in HTML
      and HTML.count("كلمة سرّية بينك وبين نفسك") == 2)
check("guide account per person + no rename + Win+L",
      "حسابًا لكل شخص" in GUIDE
      and "ما تعيدش تسمية حساب موظف سابق" in GUIDE
      and "Win+L" in GUIDE)
check("purchase return button hidden without permission",
      "if (!hasPerm('purchases:return'))" in HTML
      and "returnButton.classList.add('hidden')" in HTML)
users_list = segment(JS, "ipcMain.handle('users:list'",
                     "ipcMain.handle('users:create'")
check("users:list pure read, owner still required",
      "requireOwner()" in users_list
      and "assertWritable" not in users_list)
check("no new idle lock / forced change / counter reset",
      "IDLE_LOCK_MS = 2 * 60 * 60 * 1000" in HTML
      and "must_change_password" not in JS
      and "forcePasswordChange" not in HTML)
# قيم الرقابة قديم/جديد مغطاة سابقًا — تحقق لا تكرار
check("control settings old/new audit already present",
      "shift_discount_cap_percent: 'سقف خصم الوردية" in JS)
check("guide backup owner-only not grantable",
      "لا تُمنح لأي حساب وردية أصلًا" in GUIDE)

bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
env = dict(os.environ)
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" /
                 "phase106_backup_treasury_permissions_node.js")],
    capture_output=True, text=True, env=env)
sys.stdout.write(result.stdout)
sys.stderr.write(result.stderr)
check("phase106 node battery passes", result.returncode == 0)
print(f"phase106: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
