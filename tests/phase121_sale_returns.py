#!/usr/bin/env python3
"""دفعة مرتجعات البيع: عابر للوحدات، وسيلة رد مختارة
منفذة، حالة طباعة/واجهة، أداء — بأمثلة عددية."""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
JS = (ROOT / "index.js").read_text(encoding="utf-8")
DB = (ROOT / "database.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


check("guide cross-unit example 66.83 then 66.67",
      "شريطين مفتوحين بـ66.83" in GUIDE
      and "الشريطين الباقيين بـ66.67" in GUIDE
      and "لا علبة مقفلة قابلة لمرتجع مورد" in GUIDE)
check("guide chosen method executed, debt stays",
      "كل جزء الرد المدفوع للعميل فعلًا هيترد ويتسجل بها" in GUIDE
      and "وسيلة رد الفائض الافتراضية كاش" in GUIDE)
check("migration columns and indexes",
      "sale_return_items ADD COLUMN unit" in DB
      and "from_sale_return" in DB
      and "idx_sale_return_items_return" in DB
      and "idx_sale_return_item_batches_item" in DB)
check("server refundMethod explicit not silent",
      "لا يمكن تنفيذها لأن المرتجع كله تخفيض دين" in JS
      and "وسيلتا رد مختلفتان" in JS)
check("ui selector default proportional",
      'value="">بنسب وسائل دفع الفاتورة الأصلية' in HTML)
check("receipt unit price exact-or-dash, paper multiplies",
      "function formatReturnUnitPrice" in HTML
      and "formatReturnUnitPrice(item)" in HTML)
check("legacy after cross-unit same medicine refused server",
      "أكمل مرتجعه" in JS and "بوحدة صريحة" in JS)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase121_sale_returns_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-4000:])
check("phase121 node battery passes", result.returncode == 0)
print(f"phase121: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
