#!/usr/bin/env python3
"""المرحلة 89 (2.19.21): دفعة الجرد — قيمة مختومة وقت
الجرد (فائض منتهٍ صفر وعجز منتهٍ خسارة)، سقف فيزيائي
ضد العلب الشبحية، جلب بالدواء بلا قصّ صامت، حقل فارغ
لا يصير صفرًا، تمييز الصفوف المتطابقة، سبب ومنفذ."""
import json, os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
DB = (ROOT/"database.js").read_text(encoding="utf-8")
JS = (ROOT/"index.js").read_text(encoding="utf-8")
HTML = (ROOT/"index.html").read_text(encoding="utf-8")
REPORT = (ROOT/"SYSTEM_REPORT.md").read_text(encoding="utf-8")
GUIDE = (ROOT/"USER_GUIDE.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT/"package.json").read_text(encoding="utf-8"))
LOCK = (ROOT/"package-lock.json").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1; print(f"FAIL: {name} :: {detail}")
VERSION = PACKAGE["version"]
check("version 2.19.21 consistent",
      VERSION >= "2.19.21"
      and LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in HTML
      and f"**الإصدار:** {VERSION}" in REPORT
      and "## إصلاحات 2.19.21" in REPORT)
check("migration adds stamped value column",
      "adjustment_value_cents" in DB
      and "ADD COLUMN adjustment_value_cents INTEGER" in DB)
check("report prefers stamped value, legacy formula kept",
      "ic.adjustment_value_cents IS NOT NULL" in JS
      and "ic.difference * b.purchase_price" in JS)
check("expired surplus zero both count paths",
      "expiryStateOf" in JS
      and "zero_cost_quantity" in JS)
check("physical cap formula server-side",
      "physical.purchased -" in JS
      and "physical.opened_boxes" in JS
      and "أكبر مما يمكن أن يكون في هذه التشغيلة" in JS)
check("medicine-filtered fetch and medicine list",
      "options.medicineList === true" in JS
      and "WHERE b.medicine_id = ?" in JS
      and "WHERE o.medicine_id = ?" in JS
      and "getInventoryBatches({ medicineId })" in HTML
      and "medicineList: true" in HTML)
check("reload after count preserves medicine filter",
      "getInventoryBatches(fetchOptions)" in HTML
      and "getOpenedStock(fetchOptions)" in HTML
      and "selectedMedicine" in HTML)
check("empty quantity is NaN not zero, both paths",
      HTML.count("countedRaw === ''") == 2)
check("identical rows distinguished by id, no purchase price",
      "(#${batch.id})" in HTML and "شراء: ${Number(batch.purchase_price" not in HTML
      and "دفعة #${lot.id}" in HTML)
check("counts executor and audit reason",
      "created_by_name" in JS and "count.created_by_name" in HTML
      and JS.count("' / السبب: ' + reason") == 2)
check("guide documents cap and expired value",
      "لا تصنع غلطة عدّ علبًا أو شرائط وهمية" in GUIDE
      and "فائض جرد منتهي الصلاحية لا يُحسب ربحًا" in GUIDE)
env = dict(os.environ); env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home()/"workspace"/"tools"/"bs3"/"node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH","")
result = subprocess.run(
    ["node", str(ROOT/"tests"/"phase89_inventory_count_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0: print(result.stderr.strip())
check("phase89 node battery passes", result.returncode == 0)
print(f"phase89: {checks-failures}/{checks}")
sys.exit(1 if failures else 0)
