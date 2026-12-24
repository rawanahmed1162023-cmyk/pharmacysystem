#!/usr/bin/env python3
"""المرحلة 96 (2.19.28): دفعة رحلة الدواء."""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
DB = (ROOT / "database.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
LOCK = (ROOT / "package-lock.json").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


VERSION = PACKAGE["version"]
check("version consistent 2.19.28 surfaces",
      VERSION == "2.19.28"
      and LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in HTML
      and f"**الإصدار:** {VERSION}" in REPORT
      and "## إصلاحات 2.19.28" in REPORT)
check("name twin guard server-side add and rename",
      "medicine.name, arabicName || null, barcode, null" in JS
      and "data.name, effectiveArabicName, barcode, data.id" in JS
      and "medicineNameIdentityMatches" in JS
      and "ألغِ أرشفته من قائمة" in JS)
check("packaging change blocked with locked or opened stock",
      "FROM batches" in JS.split(
          "function assertPackagingDefinitionChangeable")[1][:2000]
      and "يضيّع شرائط من كل علبة" in JS)
check("counter cap and enter honesty",
      "COUNTER_SEARCH_LIMIT = 50" in HTML
      and "exactNameMatches.length === 1" in HTML
      and "resultOptions.length === 1" in HTML
      and "اختر أول نتيجة مطابقة" not in HTML)
check("arabic name column migration import search display",
      "ADD COLUMN arabic_name TEXT" in DB
      and "arabic_name: item.arabic || undefined" in JS
      and "m.arabic_name" in JS
      and "medicineMatchesQuery" in HTML
      and 'id="medArabicName"' in HTML
      and "arabic_name: ['arabic_name', 'الاسم العربي'" in JS
      and "arabic_name: ['arabic_name', 'الاسم العربي'" in HTML)
check("badge buttons open filtered list with show more",
      "openInventoryWithStockFilter" in HTML
      and 'id="medicineStockFilter"' in HTML
      and 'id="medicineShowMoreBtn"' in HTML
      and "medicineIsExpiryAlert(m, today, limit)" in HTML)
check("display honesty badge price archived skip summary",
      "existing_selling_price" in JS
      and "مسجل عندك بسعرك" in HTML
      and "مؤرشف عندك — ألغِ أرشفته" in HTML
      and "skippedSummary" in JS
      and "أسباب التخطي: " in HTML
      and "(مسجل أصلًا)" not in HTML)
check("misleading messages fixed",
      "ممكن يكون الباركود مسجل قبل كده" not in HTML
      and "Number(m.purchase_price) > 0" in HTML
      and "لنفس الأسباب الموضحة" not in HTML)
check("expiry days empty refused both sides",
      "أيام تنبيه قرب انتهاء الصلاحية مطلوبة" in JS
      and "أيام تنبيه قرب انتهاء الصلاحية مطلوبة" in HTML)
check("requests availability compare and reopen",
      "requestAvailability" in HTML
      and "دورك وصل جزئيًا" in HTML
      and "إعادة فتح (أُغلق بالغلط)" in HTML
      and "customer_request_reopen" in JS
      and "الكمية المطلوبة (علب)" in HTML)
check("gate twin import directory badge honest reasons",
      "activeIdentityIndex" in JS
      and "archivedIdentityIndex" in JS
      and "seenIdentityIndex" in JS
      and "identityMatchesNoBarcode" in JS
      and "(!entry.barcodeKey || !barcodeKey" in JS
      and "مسجل مسبقًا بنفس هوية الاسم (وبنفس الباركود إن وُجد)"
      in HTML
      and "already_registered: 'مسجل مسبقًا بنفس الاسم والباركود'"
      not in HTML
      and "الاسم مكرر داخل الملف وصف الاستيراد بلا" in JS)
check("gate unreturned box sale blocks packaging change",
      "unreturnedBoxes" in JS
      and "si.unit = 0" in JS
      and "علب لهذا الدواء لم تُرجَع بالكامل" in JS)
check("gate badge open clears search and archived",
      "document.getElementById('showArchivedMedicines')"
      in HTML.split("function openInventoryWithStockFilter")[1][:900]
      and "search.value = ''"
      in HTML.split("function openInventoryWithStockFilter")[1][:900])
check("accountant return arabic identity and persian unified",
      "medicineNameIdentityMatches(" in JS
      and "name, arabicName, row.name, row.arabic_name" in JS
      and "identityMatchesIndex(" in JS
      and "identityMatchesPair(" in JS
      and "itemArabicKey && itemArabicKey === entry.nameKey" in JS
      and "'SELECT id, name, barcode, arabic_name, is_archived, '"
      in JS
      and "name, arabic_name, barcode, selling_price" in JS
      and "return normalizeDirectoryName(text)" in JS
      and "[۰-۹]" in JS.split(
          "function normalizeDirectoryName")[1][:700]
      and "[۰-۹]" in HTML.split(
          "function normalizeArabic")[1][:700]
      and "هوية الاسم اتجاهية" in GUIDE
      and "الاسم العربي القائم وحده" in GUIDE
      and "الأرقام الفارسية" in GUIDE
      and "هوية الاسم اتجاهية" in REPORT
      and "الاسم العربي القائم وحده" in REPORT
      and "27470" in REPORT
      and "الأرقام الفارسية" in REPORT)
check("guide false directory points corrected",
      "10,418 منها فقط لها باركود" in GUIDE
      and "مسجل عندك بسعرك" in GUIDE
      and "باسمه العربي محفوظًا" in GUIDE
      and "ملخصًا بعدد كل سبب تخطٍّ، لا تفاصيل كل صف" in GUIDE
      and "أول خمسة صفوف متخطاة" in GUIDE
      and "Enter يضيف فقط المطابقة الدقيقة الوحيدة" in GUIDE
      and "أول نتيجة مطابقة" not in GUIDE)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase96_drug_journey_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase96 node battery passes", result.returncode == 0)
print(f"phase96: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
