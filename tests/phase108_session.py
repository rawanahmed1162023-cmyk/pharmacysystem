#!/usr/bin/env python3
"""المرحلة 108 (داخل 2.19.28): دفعة الجلسة — تصفير
شامل عند تبديل المستخدم، تحذير سلة المشتريات عند
القفل والإغلاق، وإعادة فحص الفاعل بعد الانتظار في
التصدير والنسخة اليدوية ودخول التدريب والاستعادة.

السلوك الحقيقي في phase108_session_node.js (واجهة)
وphase108_session_server_node.js (خادم)؛ هنا فحوص
نصية على التوصيلات وغياب «الحنيكة» المقتولة (نبضة
خادم، PIN لكل عملية، حفظ سلة عبر خروج يدوي، مسح
تلقائي لكل المدخلات) وبقاء إعدادات المكنة.
"""
import os
import pathlib
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


def segment(src, start, end):
    return src[src.index(start):src.index(end, src.index(start))]


# ===== 1) تصفير الجلسة الشامل =====
clear = segment(HTML, "function clearSessionState()",
                "async function doLogout()")
logout = segment(HTML, "async function doLogout()",
                 "function closeChangePasswordPanel")
check("doLogout calls clearSessionState",
      "clearSessionState();" in logout)
for draft in [
        "expenseTitle", "expenseAmount", "editExpenseModal",
        "purchaseReturnPurchaseId", "purchaseReturnDetails",
        "medName", "batchEditNumber", "countQuantity",
        "newUserPassword", "resetPasswordInput",
        "settingSecurityAnswer", "licenseRenewalKey",
        "salesHistoryRange = 'all'", "purchaseSupplier",
        "batchNumber", "shiftUser"]:
    check(f"clear covers {draft}", draft in clear)
check("machine settings not cleared",
      "labelPaper" not in clear and "labelSize" not in clear
      and "appSettings.receipt_printer" in clear)
check("idle stash not cleared",
      "stashedSaleItemsByUser" not in clear)
check("legacy expense category option removed",
      "data-legacy-expense-category" in clear)
check("folds closed on logout", "details.fold" in clear)
check("shift user reset on new session panel",
      "userSelectEl.value = ''" in HTML)

# ===== 2) تحذير سلة المشتريات =====
confirm = segment(HTML, "function confirmExit(mode)",
                  "async function doLogoutWithCartGuard")
check("confirmExit names both carts",
      "purchaseCart.length" in confirm
      and "فاتورة مشتريات مفتوحة" in confirm
      and "saleItems.length === 0 && purchaseCart.length === 0"
      in confirm)
check("cart report payload carries both",
      "sale: saleItems.length" in HTML
      and "purchase: purchaseCart.length" in HTML
      and "reportCartStateToMain();" in HTML)
check("preload forwards cart payload",
      "app:cartState" in PRELOAD)
check("window close warns purchase cart",
      "rendererPurchaseCartCount" in JS
      and "فاتورة مشتريات مفتوحة" in JS)
check("page load resets both counts",
      "rendererPurchaseCartCount = 0;" in JS)

# ===== 3) إعادة فحص الفاعل بعد الانتظار =====
check("same-actor helper exists",
      "function requireSameActorPermission(actorId, permission)"
      in JS and "تغيّرت الجلسة أثناء العملية" in JS)
check("recheck used across long operations",
      JS.count("requireSameActorPermission(") >= 12,
      str(JS.count("requireSameActorPermission(")))
check("commit guards wired",
      "beforeCommit" in JS
      and JS.count("beforeCommit") >= 6)
export = segment(JS, "async function handleExportAll",
                 "ipcMain.handle('data:exportAll'")
check("export audits explicit actor",
      export.count("actorSnapshot") >= 5)
manual = segment(JS, "ipcMain.handle('backup:createManual'",
                 "ipcMain.handle('backup:listAuto'")
check("manual backup audits explicit actor",
      manual.count("actorSnapshot") >= 4)
training = segment(JS, "ipcMain.handle('training:enter'",
                   "ipcMain.handle('training:exit'")
check("training rechecks after closing backup",
      "requireSameActorPermission(actor.id, 'training:enter')"
      in training
      and "rendererPurchaseCartCount" in training)
restore = segment(JS, "ipcMain.handle('backup:restore'",
                  "// نسخة تلقائية عند بدء التشغيل")
check("restore final gate is same actor",
      "restoringUser = requireSameActorPermission(" in restore)

# ===== حنيكة مقتولة لم تُبنَ =====
check("activity touch is not a periodic heartbeat",
      "heartbeat" not in JS.lower()
      and "setInterval" not in HTML.split("touchActivity")[0][-200:]
      and "api.touchActivity" in HTML)
check("no per-operation PIN built",
      "operationPin" not in JS and "operationPin" not in HTML)
check("no purchase cart saved across manual logout",
      "stashedPurchaseCartByUser" not in HTML)

# ===== الدليل والتقرير =====
check("guide documents session switch clearing",
      "تبديل المستخدم" in GUIDE and "مسودة" in GUIDE)
check("guide documents purchase cart warning",
      "سلة المشتريات" in GUIDE)
check("report documents session batch",
      "دفعة الجلسة" in REPORT)

bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
with tempfile.TemporaryDirectory() as tmp:
    env["TMPDIR"] = tmp
    for script in ["phase108_session_node.js",
                   "phase108_session_server_node.js"]:
        result = subprocess.run(
            ["node", str(ROOT / "tests" / script)],
            capture_output=True, text=True, env=env, timeout=300)
        sys.stdout.write(result.stdout)
        sys.stderr.write(result.stderr)
        check(f"{script} passes", result.returncode == 0)

print(f"phase108: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
