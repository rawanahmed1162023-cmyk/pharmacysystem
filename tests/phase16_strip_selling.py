#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 16 (الإصدار 2.0.0): البيع بالشريط (علبة / شريط).

فحوص ساكنة (المخطط الإضافي، حارس القناة الجديدة، الواجهة،
الدليل، الإصدار، غياب أي مستوى أقراص) + تشغيل بطاريتين Node
بالـ Handlers الحقيقية:
- phase16_strip_selling_node.js: التعريف والتحقق، البيع
  بالشريط والفتح التلقائي من FEFO، التحليل لعلب + شرائط،
  رفض النقص، المرتجعات لنفس دفعات الفرط، سلة مختلطة بخصم
  مبلغ ونسبة ودفع مقسّم، حماية التعريف، جرد الشرائط،
  التقارير، والتصدير الشامل (20 جدولًا).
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
check("medicines gain strip_price", "ADD COLUMN strip_price REAL" in DATABASE_JS)
check("sale_items gain unit flag", "ADD COLUMN unit INTEGER NOT NULL DEFAULT 0" in DATABASE_JS)
check("inventory_counts gain opened_id", "ADD COLUMN opened_id INTEGER" in DATABASE_JS)
check("opened_stock carries integer-cent box cost", "box_cost_cents INTEGER" in DATABASE_JS)
check("user_version doctrine kept (no bump to 2)", "user_version = 2" not in DATABASE_JS)

print("== B) Server: definition, channels, lists ==")
check("strip definition validator exists", "function validateStripDefinition" in INDEX_JS)
check("opened-stock change guard exists", "function assertStripDefinitionChangeable" in INDEX_JS)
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

print("== C) No tablet level anywhere ==")
for label, source in [("index.js", INDEX_JS), ("index.html", INDEX_HTML),
                      ("database.js", DATABASE_JS), ("preload.js", PRELOAD)]:
    check(f"no tablet unit in {label}", "'tablet'" not in source and "tablets_per" not in source)

print("== D) UI wiring ==")
check("preload exposes getOpenedStock", "getOpenedStock" in PRELOAD and "inventory:getOpened" in PRELOAD)
check("medicine form has strips-per-box input", 'id="medStripsPerBox"' in INDEX_HTML)
check("medicine form has strip price input", 'id="medStripPrice"' in INDEX_HTML)
check("sales screen has unit selector", 'id="salesUnit"' in INDEX_HTML)
check("sales unit selector offers strips", '<option value="strip">شريط</option>' in INDEX_HTML)
check("cart decomposes strip entries", "Math.floor(quantity / stripsPerBox)" in INDEX_HTML)
check("decomposed stock label helper exists", "function decomposedLabel" in INDEX_HTML)
check("opened counts button exists", 'id="applyOpenedCountBtn"' in INDEX_HTML)
check("sale payload carries the unit", "unit: item.unit || 'box'" in INDEX_HTML)
check("UI version badge is 2.0.0", "الإصدار 2.0.0" in INDEX_HTML)

print("== E) Docs and version ==")
check("package.json version 2.0.0", PACKAGE_JSON["version"] == "2.0.0")
check("package-lock version 2.0.0", PACKAGE_LOCK["version"] == "2.0.0")
check("user guide documents strip selling", "البيع بالشريط" in USER_GUIDE)
check("system report documents 2.0.0", "2.0.0" in SYSTEM_REPORT and "البيع بالشريط" in SYSTEM_REPORT)

print("== F) Node batteries (real handlers) ==")
for script in ["phase16_strip_selling_node.js", "phase16_pre2_backup_node.js"]:
    proc = subprocess.run(
        ["node", str(REPO / "tests" / script)],
        capture_output=True, text=True,
        env={"PATH": "/usr/local/bin:/usr/bin:/bin", "NODE_PATH": "/tmp/bs3/node_modules"},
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
