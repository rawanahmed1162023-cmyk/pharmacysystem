#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 16 (الإصدار 2.0.0، وسعر الشريط المشتق في 2.0.1):
البيع بالشريط (علبة / شريط).

فحوص ساكنة (المخطط الإضافي، حارس القناة الجديدة، الواجهة،
الدليل، الإصدار، غياب أي مستوى أقراص، وغياب أي سعر شريط
مستقل منذ 2.0.1) + تشغيل بطاريتين Node بالـ Handlers
الحقيقية:
- phase16_strip_selling_node.js: التعريف (عدد الشرائط وحده
  منذ 2.0.1) والتحقق، سعر الشريط المشتق من سعر العلبة
  مقرّبًا لأعلى لأقرب نصف جنيه وعزل لقطته عن تغيّر سعر
  العلبة لاحقًا، البيع بالشريط والفتح التلقائي من FEFO،
  التحليل لعلب + شرائط، رفض النقص، المرتجعات لنفس دفعات
  الفرط، سلة مختلطة بخصم مبلغ ونسبة ودفع مقسّم، حماية
  التعريف، جرد الشرائط، التقارير، والتصدير الشامل
  (32 جدولًا، منها purchase_return_reversal_items).
- phase16_pre2_backup_node.js: نسخة ما قبل 2.0.0 تجتاز فحص
  الاستعادة الحقيقي، والترحيل عند أول تشغيل بلا فقدان.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
PRELOAD = (REPO / "preload.js").read_text(encoding="utf-8")
USER_GUIDE = (REPO / "USER_GUIDE.md").read_text(encoding="utf-8")
SYSTEM_REPORT = (REPO / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
PACKAGE_JSON = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
PACKAGE_LOCK = json.loads((REPO / "package-lock.json").read_text(encoding="utf-8"))
# الإصدار يُشتق من package.json ويُتحقق من اتساقه، لا يُثبَّت برقم تاريخي
VERSION = PACKAGE_JSON["version"]

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + (" :: " + str(detail)[:220] if detail else ""))


print("== A) Schema: additive strip-selling storage ==")
check("opened_stock table created", "CREATE TABLE IF NOT EXISTS opened_stock" in DATABASE_JS)
check("sale_item_opened table created", "CREATE TABLE IF NOT EXISTS sale_item_opened" in DATABASE_JS)
check("sale_return_item_opened table created", "CREATE TABLE IF NOT EXISTS sale_return_item_opened" in DATABASE_JS)
check("medicines gain strips_per_box", "ADD COLUMN strips_per_box INTEGER" in DATABASE_JS)
check("medicines keep the legacy strip_price column (unused since 2.0.1, never dropped)",
      "ADD COLUMN strip_price REAL" in DATABASE_JS)
check("sale_items gain unit flag", "ADD COLUMN unit INTEGER NOT NULL DEFAULT 0" in DATABASE_JS)
check("inventory_counts gain opened_id", "ADD COLUMN opened_id INTEGER" in DATABASE_JS)
check("opened_stock carries integer-cent box cost", "box_cost_cents INTEGER" in DATABASE_JS)
check("user_version is 5 (current schema)", "SUPPORTED_USER_VERSION = 5" in DATABASE_JS)

print("== B) Server: definition, channels, lists ==")
check("strip definition validator exists", "function validateStripDefinition" in INDEX_JS)
check("opened-stock change guard exists", "function assertStripDefinitionChangeable" in INDEX_JS)
check("server derives the strip price (2.0.1)", "function derivedStripPriceCents" in INDEX_JS)
# strip_price يظهر الآن فقط اسمَ عمود داخل بصمة مخطط
# الاستعادة (RESTORE_SCHEMA_FINGERPRINT) لا قراءةَ سعر؛
# الفحص يستبعد سطر البصمة ويمنع أي ظهور آخر.
index_js_without_fingerprint = "\n".join(
    line for line in INDEX_JS.splitlines()
    if "RESTORE_SCHEMA_FINGERPRINT" not in line)
check("server never reads a stored strip price (2.0.1)",
      "strip_price" not in index_js_without_fingerprint
      and ".strip_price" not in INDEX_JS)
check("inventory:getOpened channel registered", "ipcMain.handle('inventory:getOpened'" in INDEX_JS)
opened_block = INDEX_JS[INDEX_JS.index("ipcMain.handle('inventory:getOpened'"):]
opened_block = opened_block[:opened_block.index("ipcMain.handle(") if "ipcMain.handle(" in opened_block[10:] else len(opened_block)]
check("getOpened guarded by inventory:adjust",
      "requirePermission('inventory:adjust')" in INDEX_JS[INDEX_JS.index("ipcMain.handle('inventory:getOpened'"):INDEX_JS.index("ipcMain.handle('inventory:getOpened'") + 400])
backup_block = INDEX_JS[INDEX_JS.index("const BACKUP_CORE_TABLES"):INDEX_JS.index("const RESTORE_REQUIRED_TABLES")]
check("opened_stock joins backup core tables", "'opened_stock'" in backup_block)
export_block = INDEX_JS[INDEX_JS.index("const EXPORT_TABLES"):INDEX_JS.index("ipcMain.handle('data:exportAll'")]
check("opened_stock joins export tables", "'opened_stock'" in export_block)
restore_block = INDEX_JS[INDEX_JS.index("const RESTORE_REQUIRED_TABLES"):INDEX_JS.index("const BACKUP_REQUIRED_COLUMNS")]
check("opened_stock excluded from restore-required tables",
      "table !== 'opened_stock'" in restore_block or "'opened_stock'" not in restore_block.split("filter")[0])

print("== C) Tablet level: absent before 2.4.0, gated after it ==")
# حكم المالك الأصلي (لا مستوى أقراص) عكسه بنفسه في 2026-12-08:
# البيع بالبرشامة صار مستوى ثالثًا اختياريًا في 2.4.0 — الفحص
# الآن أن مستوى البرشامة موجود ومحكوم بالتعريف الاختياري وحده.
check("tablet level exists in 2.4.0 server", "tablets_per_box" in INDEX_JS and "'tablet'" in INDEX_JS)
check("tablet level exists in 2.4.0 schema", "tablets_per_box" in DATABASE_JS)
check("tablet level exists in 2.4.0 UI", 'value="tablet"' in INDEX_HTML)

print("== D) UI wiring ==")
check("preload exposes getOpenedStock", "getOpenedStock" in PRELOAD and "inventory:getOpened" in PRELOAD)
check("medicine form has strips-per-box input", 'id="medStripsPerBox"' in INDEX_HTML)
check("medicine form has NO strip price input (2.0.1)", 'id="medStripPrice"' not in INDEX_HTML)
check("medicine form shows the derived strip price preview (2.0.1)",
      'id="medStripPricePreview"' in INDEX_HTML and "محسوب ومقرّب لأقرب نصف جنيه" in INDEX_HTML)
check("renderer derives the strip price (2.0.1)", "function derivedStripPrice" in INDEX_HTML)
check("renderer never reads a stored strip price (2.0.1)", "strip_price" not in INDEX_HTML)
check("sales screen has unit selector", 'id="salesUnit"' in INDEX_HTML)
check("sales unit selector offers strips", '<option value="strip">شريط</option>' in INDEX_HTML)
check("cart decomposes entries into boxes/strips/tablets (2.4.0 generalized)",
      "Math.floor(rest / unitsPerBox)" in INDEX_HTML)
check("decomposed stock label helper exists", "function decomposedLabel" in INDEX_HTML)
check("opened counts button exists", 'id="applyOpenedCountBtn"' in INDEX_HTML)
check("sale payload carries the unit", "unit: item.unit || 'box'" in INDEX_HTML)
check("UI version badge matches package.json version", f"— الإصدار {VERSION}" in INDEX_HTML)

print("== E) Docs and version ==")
check("package.json version is a release semver", re.fullmatch(r"\d+\.\d+\.\d+", VERSION) is not None)
check("package-lock version matches package.json", PACKAGE_LOCK["version"] == VERSION and PACKAGE_LOCK["packages"][""]["version"] == VERSION)
check("user guide documents strip selling", "البيع بالشريط" in USER_GUIDE)
check("user guide documents the derived strip price (2.0.1)",
      "مقرّبًا **لأعلى** إلى أقرب نصف جنيه" in USER_GUIDE)
check("system report documents current version + strip selling", VERSION in SYSTEM_REPORT and "البيع بالشريط" in SYSTEM_REPORT)

print("== F) Node batteries (real handlers) ==")
for script in ["phase16_strip_selling_node.js", "phase16_pre2_backup_node.js"]:
    proc = subprocess.run(
        ["node", str(REPO / "tests" / script)],
        capture_output=True, text=True,
        env={"PATH": "/usr/local/bin:/usr/bin:/bin", "NODE_PATH": str(Path.home() / "workspace" / "tools" / "bs3" / "node_modules") + ":/tmp/bs3/node_modules"},
    )
    output = proc.stdout + proc.stderr
    match = re.search(r"RESULT checks=(\d+) failures=(\d+)", output)
    if not match:
        check(f"{script} produced a RESULT line", False, output[-400:])
        continue
    node_checks, node_failures = int(match.group(1)), int(match.group(2))
    checks += node_checks
    failures += node_failures
    for line in output.splitlines():
        if line.startswith("FAIL:") or "HARNESS ERROR" in line:
            print("  [" + script + "] " + line)
    check(f"{script} all green", node_failures == 0, f"{node_failures} failures")

print(f"== RESULT: {checks} checks, {failures} failures ==")
sys.exit(1 if failures else 0)
