#!/usr/bin/env python3
"""المرحلة 76 (2.19.7): مفتاح محاولة عبر المستخدمين وعنوان المورد.

فحوص ثابتة على index.js/index.html + خمس رحلات لوكشة واحدة
كاملة على المعالجات الحقيقية (مالك/كاشير/متدرب/هاكر/غلطات
وقطع مفاجئ) بأرقام مستقلة في بطارية Node المرافقة.
"""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
INDEX_JS = (ROOT / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
LOCK = (ROOT / "package-lock.json").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")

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
      LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in INDEX_HTML
      and f"**الإصدار:** {VERSION}" in REPORT)

# 1) البصمة على النطاق والبيانات بلا actorId
check("fingerprint signature has no actor",
      "function attemptFingerprint(scope, data)" in INDEX_JS)
check("no fingerprint built with actorId",
      "scope: 'sale_return',\n        saleId" in INDEX_JS
      and "scope: 'purchase_return',\n        purchaseId" in INDEX_JS
      and "payload: canonicalAttemptPayload(scope, data)" in INDEX_JS)
check("stable fingerprint stringify",
      "function stableAttemptStringify" in INDEX_JS
      and "Object.keys(value).sort()" in INDEX_JS)
check("legacy fingerprint normalization",
      "function normalizedAttemptFingerprint" in INDEX_JS
      and "delete copy.actorId" in INDEX_JS
      and "copy.scope = 'sale_return'" in INDEX_JS
      and "copy.scope = 'purchase_return'" in INDEX_JS)
check("durable lookup scoped",
      "function durableAttemptLookup(key, fingerprint, scope)"
      in INDEX_JS
      and "previous.scope !== scope" in INDEX_JS)
for scope in ["'sale_return'", "'purchase_return'"]:
    check(f"return fingerprint scoped {scope}",
          f"scope: {scope}" in INDEX_JS)
check("first actor still stored on attempt row",
      "attempt.key, attempt.scope, attempt.actorId" in INDEX_JS)
check("permission checked before attempt lookup",
      INDEX_JS.index("requirePermission('sales:create')")
      < INDEX_JS.index("const saleAttempt = beginAttempt("))

# 2) عنوان المورد في التعديل: واجهة وخادم وتدقيق
check("supplier edit address field in UI",
      'id="supplierEditAddress"' in INDEX_HTML)
check("supplier edit fills address",
      "document.getElementById('supplierEditAddress').value"
      in INDEX_HTML
      and "supplier.address || ''" in INDEX_HTML)
check("supplier edit sends address",
      "document.getElementById('supplierEditAddress').value"
      in INDEX_HTML.split("async function saveSupplierEdit")[1]
      .split("alert('تم حفظ تعديل المورد.')")[0])
update_block = INDEX_JS.split("ipcMain.handle('suppliers:update'")[1] \
    .split("ipcMain.handle('suppliers:getStatement'")[0]
check("server updates supplier address",
      "SET name = ?, phone = ?, address = ?, notes = ?"
      in update_block)
check("server caps supplier address at 200",
      "data.address, 'عنوان المورد', 200" in update_block)
check("server audit carries old and new address",
      "existing.address" in update_block
      and "العنوان «" in update_block)
check("partial update keeps stored address",
      "addressInput === undefined" in update_block
      and "existing.address" in update_block)
check("guide mentions editing supplier address",
      "أو عنوانه أو ملاحظاته" in GUIDE)
check("guide mentions cross-user replay after power cut",
      "ولو بحساب وردية أخرى" in GUIDE)

# خمس الرحلات على المعالجات الحقيقية
env = dict(os.environ)
env["NODE_PATH"] = str(
    pathlib.Path.home() / "workspace/tools/bs3/node_modules"
)
result = subprocess.run(
    ["node", str(ROOT / "tests/phase76_v2197_five_journeys_node.js")],
    capture_output=True, text=True, env=env, timeout=180,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-2000:])
check("phase76 five journeys pass", result.returncode == 0)

print(f"phase76: {checks} checks, {failures} failures")
sys.exit(1 if failures else 0)
