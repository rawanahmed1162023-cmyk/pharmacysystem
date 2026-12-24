#!/usr/bin/env python3
"""المرحلة 75 (2.19.6): إصلاحات كسر لوكشة واحدة.

فحوص ثابتة على index.js/index.html/xlsx.js + تشغيل بطارية
Node الحقيقية (رحلة كاملة بأرقام مستقلة).
"""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
INDEX_JS = (ROOT / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (ROOT / "index.html").read_text(encoding="utf-8")
XLSX_JS = (ROOT / "xlsx.js").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


VERSION = PACKAGE["version"]
check("current version consistent across surfaces",
      f"الإصدار {VERSION}" in INDEX_HTML)

# 1) قائمة بيضاء حرفية لوسائل الدفع في كل المسارات
check("payment whitelist literal",
      "const PAYMENT_METHODS = new Set([" in INDEX_JS
      and "'cash', 'card', 'wallet', 'instapay'" in INDEX_JS
      and "function isPaymentMethod" in INDEX_JS)
for marker in [
    "!isPaymentMethod(excessRefundMethod)",
    "!isPaymentMethod(method)",
    "!isPaymentMethod(refundMethod)",
    "!isPaymentMethod(paymentMethod)",
]:
    check(f"whitelist used: {marker}", marker in INDEX_JS)
check("no label-object validation left",
      "REFUND_METHOD_LABELS[excessRefundMethod]" not in INDEX_JS
      and "CUSTOMER_PAYMENT_METHOD_LABELS[paymentMethod]"
      not in INDEX_JS)

# 2) أول تقفيل وردية مربوط ببداية التشغيل
check("first closing anchored to epoch",
      "'1970-01-01T00:00:00.000Z'" in INDEX_JS)

# 3) قاعدة فارغة مع نسخ سليمة: حوار طوارئ وحماية نسخة اليوم
check("empty db emergency check exists",
      "function emptyDatabaseWithValidBackup" in INDEX_JS
      and "emptyDatabaseWithValidBackup()" in INDEX_JS)
check("empty backup cannot replace valid today backup",
      "القاعدة الحالية فارغة بلا حساب مالك" in INDEX_JS)

# 4) مفتاح محاولة دائم معمم ومحفوظ بالواجهة
for scope in ["'sale_return'", "'purchase_return'",
              "'medicine-add'", "'supplier-add'",
              "'customer-request-add'", "'shift-note-add'"]:
    check(f"durable scope {scope}", scope in INDEX_JS)
check("durable execution atomic",
      "function executeDurableAttempt" in INDEX_JS
      and "insertDurableAttempt(attempt, result)" in INDEX_JS)
for ui_scope in ["'sale-return'", "'purchase-return'",
                 "'medicine-add'", "'supplier-add'",
                 "'customer-request-add'", "'shift-note-add'",
                 "'sale'", "'purchase'"]:
    check(f"ui durable key {ui_scope}", ui_scope in INDEX_HTML)
check("ui durable keys persisted",
      "bershama-pending-attempt:" in INDEX_HTML)

# 5) Enter على بحث فارغ لا يضيف
check("enter empty search guard",
      "if (!this.value.trim())" in INDEX_HTML)
check("select first match requires text",
      "if (!rawQuery)" in INDEX_HTML)

# أرقام عربية وفاصلة عشرية
check("arabic numerals normalized",
      "function normalizeNumberInputText" in INDEX_HTML
      and "[٠-٩]" in INDEX_HTML
      and "normalizeNumberInputText" in INDEX_HTML
      and "فاصلة آلاف" in INDEX_HTML)
check("invalid number input rejected visibly",
      "اكتب أرقامًا فقط في هذه الخانة" in INDEX_HTML)

# طباعة حرارية بحارس في الطرفين
check("print guard ui", "receiptPrintInFlight" in INDEX_HTML)
check("print guard main", "directPrintInFlight" in INDEX_JS)

# ضغط مزدوج ورسالة نجاح لا تُمسح
check("create form guard",
      "function beginCreateForm" in INDEX_HTML
      and "createFormWasJustSaved" in INDEX_HTML)
for kind in ["'supplier'", "'request'", "'note'", "'medicine'"]:
    check(f"create guard {kind}",
          f"beginCreateForm({kind})" in INDEX_HTML)

# باركود توأم حالة/مسافات/شرطات
check("barcode canonical server",
      ".replace(/[\\s\\-_]+/g, '')" in INDEX_JS)
check("barcode canonical ui",
      ".replace(/[\\s\\-_]+/g, '')" in INDEX_HTML)

# تجميد كتابة أثناء استعادة/تصدير ومعاملة قراءة
check("writes frozen guard",
      "let writesFrozenReason" in INDEX_JS
      and "function assertNotFrozen" in INDEX_JS)
check("export read transaction",
      "db.exec('BEGIN DEFERRED')" in INDEX_JS)
check("restore freezes writes",
      "writesFrozenReason = 'استعادة نسخة احتياطية'" in INDEX_JS)

# بقايا يتيمة وتقليم pre-restore وترتيب mtime
check("orphan cleanup",
      "function cleanupOrphanBackupFiles" in INDEX_JS)
check("pre-restore suffix pruning",
      "pre-restore-\\d{8}-\\d{6}(-[a-z0-9]+)?" in INDEX_JS)
check("backups sorted by mtime",
      "backupFileMtimeMs(b) - backupFileMtimeMs(a)" in INDEX_JS)

# Excel
check("xlsx row metadata",
      "function parseXlsxRows" in XLSX_JS
      and "hidden" in XLSX_JS)
check("xlsx duplicate header rejected",
      "ترويسة مكررة" in INDEX_JS and "ترويسة مكررة" in INDEX_HTML)
check("xlsx scientific barcode",
      "function expandScientificInteger" in INDEX_JS)
check("xlsx hidden rows reported",
      "hiddenRows" in INDEX_JS and "hiddenRows" in INDEX_HTML)
check("xlsx repeated header reported",
      "repeatedHeaderRows" in INDEX_JS)

# ساعة: لا شفاء تنازلي لأرضية الترخيص
check("clock floor monotonic",
      "return Math.max(realNow, floor)" in INDEX_JS)
check("no 30-day clock healing",
      "30 * 24 * 60 * 60 * 1000" not in INDEX_JS.split(
          "function effectiveNowMs")[1].split("}")[0]
      if "function effectiveNowMs" in INDEX_JS else False)

# صغيرة
check("batch audit new number",
      "batchNumber +" in INDEX_JS and "batch.expiry_date" in INDEX_JS)
check("delete payment permission rechecked",
      "customers:deletePayment" in INDEX_JS
      and "requireAnyPermission(" in INDEX_JS.split(
          "customers:deletePayment")[1][:700])
check("expense reversal original creator",
      "expense_reversal" in INDEX_JS
      and "expense.created_by" in INDEX_JS)

# بطارية Node الحقيقية
env = dict(os.environ)
env["NODE_PATH"] = str(
    pathlib.Path.home() / "workspace/tools/bs3/node_modules"
)
result = subprocess.run(
    ["node", str(ROOT / "tests/phase75_v2196_fixes_node.js")],
    capture_output=True, text=True, env=env, timeout=120,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-2000:])
check("phase75 node journey passes", result.returncode == 0)

print(f"phase75: {checks} checks, {failures} failures")
sys.exit(1 if failures else 0)
