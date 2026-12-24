#!/usr/bin/env python3
"""المرحلة 99: دفعة بيانات الدواء (7 دفعات معتمدة من أحمد)."""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
README = (ROOT / "README.md").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


check("1 one purchase price definition screen and export",
      "WHEN lp.purchase_price > 0 THEN lp.purchase_price" in JS
      and "WHEN m.purchase_price > 0 THEN m.purchase_price" in JS
      and "WHERE purchase_price > 0" in JS.split(
          "AS max_item_id")[1][:200]
      and "if (Number(last) > 0)" in JS
      and "return Number(value) > 0 ? value : null" in JS
      and "<th>آخر سعر شراء للعلبة</th>" in HTML)
check("2 empty identity barcode name arabic audit",
      "function cleanMedicineBarcode" in JS
      and "function assertMedicineNameIdentity" in JS
      and "barcode = cleanMedicineBarcode(barcode)" in JS
      and "الاسم العربي «' +" in JS
      and "علامات بس بلا حروف أو أرقام حقيقية" in JS)
check("3 delete blocked by pending customer requests",
      "pending_requests_count" in JS
      and "طلب عميل معلق منتظر وصوله" in JS)
check("4 archive value server-side and archived expiry alert",
      "function medicineArchiveInfo" in JS
      and "medicines:archiveInfo" in JS
      and "getMedicineArchiveInfo" in PRELOAD
      and "قيمة الشراء" in JS
      and "getMedicines({ includeArchived: true })" in HTML
      and "(منها ' + expiringArchived + ' مؤرشف)" in HTML
      and "checked = filter === 'expiry'" in HTML
      and "info.purchase_value" in HTML)
check("5 first-time packaging definition, existing stays locked",
      "onlyFirstTimeDefinition" in JS
      and "تعريف الشريط' +" in JS
      and "أول مرة" in JS
      and "فرط لهذا الدواء لم تُرجَع بعد" in JS
      and "علب لهذا الدواء لم تُرجَع بالكامل" in JS)
check("6 one default min stock manual and import",
      "function defaultMinStockFromSettings" in JS
      and JS.count("defaultMinStockFromSettings()") >= 3
      and "function syncMedMinStockDefault" in HTML
      and "!editingMedicineId" in HTML)
check("7 permission label honest both sides",
      JS.count("'medicines:add': 'إضافة/تعديل/استيراد الأدوية'") == 1
      and HTML.count("'medicines:add': 'إضافة/تعديل/استيراد الأدوية'") == 1
      and "إضافة وتعديل الأدوية" not in JS)
check("7 readme directory promise honest",
      "27,471 دواءً" in README
      and "10,418 منها فقط لها باركود" in README
      and "سعر بيع لقطة وقت البناء" in README
      and "للاستيراد بالاسم والباركود وسعر البيع" not in README)
check("7 guide contradictions fixed",
      "قائمة «ابدأ هنا» بسبع خطوات" in GUIDE
      and "قائمة «بدء التشغيل» بخمس خطوات" not in GUIDE
      and "عدّل الاسم أو الاسم العربي أو الباركود" in GUIDE
      and "تعريف الشرائط أو البرشامات **أول مرة**" in GUIDE
      and "المؤرشف اللي له مخزون بيفضل داخل تنبيه الصلاحية" in GUIDE
      and "طلب عميل معلق منتظر وصوله" in GUIDE)
check("no killed hanika built",
      "تأكيد قفزة" not in JS
      and "medicines:importPreview" not in JS
      and "medicines:bulkPrice" not in JS)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase99_medicine_data_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase99 node battery passes", result.returncode == 0)
print(f"phase99: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
