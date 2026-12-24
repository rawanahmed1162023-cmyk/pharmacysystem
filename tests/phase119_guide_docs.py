#!/usr/bin/env python3
"""المرحلة 119: دفعة الدليل والمستندات (جولة 2026-12-24 02:42).

دفعات 1 و3 و4 وجزء 5: معادلة تسوية الوسيلة كاملة واتجاه
فائض مرتجع الشراء والخزينة، «مش هيترحّل» صادقة، مراجعة
وردية الغير من أول اليوم، تأكيد مرتجع شراء طازج، إيراد
بلا تكلفة ظاهر ومفصح، قفزة خصم بسؤال، عمر دين بأيام
كاملة، دليل مالك بأسماء حرفية، لقطة أمان تاريخية،
README بإصدار وبلا 64-bit، وباركود 10,418 معدود فعلًا.
دفعة 2 (سياسة ترخيص منتهٍ) وISC قرارا أحمد — لم يُبنيا.
"""
import gzip, json, os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
README = (ROOT / "README.md").read_text(encoding="utf-8")
SECURITY = (ROOT / "SECURITY_TEST_REPORT.md").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

# دفعة 1
check("settlement equation complete in guide",
      "مبيعاتها + تحصيلات آجلها − استردادات مرتجعات البيع بها" in GUIDE
      and "فائض مرتجع الشراء المردود بها من المورد − مصروفاتها" in GUIDE
      and "سطر الفيزا 6,000 لا 10,000" in GUIDE)
check("surplus direction increases settlement",
      "غير النقدي يزيد صافي تسوية وسيلته" in GUIDE
      and "غير النقدي ينقص تسوية وسيلته — والتأكيد" not in GUIDE)
check("treasury directions explicit",
      "فائض مرتجع الشراء النقدي وارد للدرج" in GUIDE
      and "استرداد مرتجع البيع والمصروفات النقدية صادر" in GUIDE)
check("no carry promise guide and UI",
      "مش هيتسجل ومش هيترحّل للوردية التالية" in GUIDE
      and "فرق الدرج مش هيتسجل ومش هيترحّل" in HTML
      and "مش هيتسجل وهيترحّل" not in GUIDE
      and "مش هيتسجل وهيترحّل" not in HTML)
check("shift review other from day start",
      "reviewingOther" in HTML
      and "مراجعته لغيره تبدأ من أول اليوم" in GUIDE)
check("purchase return fresh confirm",
      "api.getPurchaseReturnDetails(\n      result.purchase.id" in HTML
      and "تعذر جلب مستحق الفاتورة الحالي، فما اتنفذش" in HTML
      and "بيجلب مستحق الفاتورة طازجًا لحظة التأكيد" in GUIDE)

# دفعة 3
check("top revenue uncosted disclosed",
      "uncosted_revenue" in JS
      and "منه بلا تكلفة مسجلة" in HTML
      and "الإيراد يشمل البيع بلا تكلفة مسجلة" in GUIDE)
check("discount switch no silent 1 percent",
      "Math.max(1, Math.round((effective / subtotal) * 100))" not in HTML
      and "التبديل للنسبة هيغيّر الخصم من" in HTML
      and "بلا حد أدنى صامت" in GUIDE)
check("debt age full days",
      "const ageDays = Math.max(0, Math.floor(ageDaysFloat));" in JS
      and "ageDays > 30" in JS and "ageDaysFloat > 30" not in JS
      and "حتى 30 يومًا كاملة" in GUIDE)

# دفعة 4
check("owner perspective rounding",
      "لصالحك" in GUIDE and "مكسب لك بقاعدة التقريب" in GUIDE
      and "لصالح البائع" not in GUIDE and "مكسب للبائع" not in GUIDE)
check("no prominent optional",
      "سببه اختياري" not in GUIDE
      and "واختياري غير كده" not in HTML
      and "تقدر تسيب سببه فاضي" in GUIDE)
check("literal names in guide",
      "لوحة «الجرد وتسوية المخزون» اختر الدواء" in GUIDE
      and "«تعديل رقم/صلاحية التشغيلة المختارة»" in GUIDE
      and "«إتمام البيع وتقفيل الوردية بالمبلغ المعدود»" in GUIDE
      and "شاشة «الأدوية»" not in GUIDE
      and "بطاقة حركة الدواء" not in GUIDE
      and "«الأدوية الأكثر مبيعًا»" not in GUIDE)
check("open lot shared fields step",
      "نفس خانتي العدد والسبب اللي فوق" in GUIDE
      and "تغيير الاختيار بيمسح الخانات" in GUIDE)
check("idle lock not logout",
      "الشاشة اتقفلت تلقائيًا بعد ساعتين" in GUIDE
      and "اتقفلت الشاشة تلقائيًا بعد ساعتين دون نشاط" in HTML
      and "تم تسجيل الخروج تلقائيًا" not in GUIDE
      and "تم تسجيل الخروج تلقائيًا" not in HTML)
check("backup once a day wording",
      "مرة واحدة في اليوم عند أول تشغيل" in GUIDE
      and "مرة واحدة في اليوم عند أول تشغيل" in README)
check("no stale 2.18 tag", "(2.18.0)" not in GUIDE)

# دفعة 5 جزئيًا
check("security report historical stamp",
      "لقطة تاريخية بتاريخ 2026-12-05" in SECURITY
      and "رقم 19/19 مسحوب من أي كلام تسليم" in SECURITY)
check("readme version line and no 64bit claim",
      "**الإصدار الحالي: 2.19.30**" in README
      and "64-bit" not in README)
items = json.load(gzip.open(
    ROOT / "drug-directory.json.gz", "rt", encoding="utf-8"))
barcoded = sum(1 for x in items
               if len(x) > 2 and str(x[2] or "").strip())
check("directory counts exact",
      len(items) == 27471 and barcoded == 10418,
      f"total={len(items)} barcoded={barcoded}")
check("barcode count in docs matches counted",
      "10,418" in GUIDE and "10,418" in README)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase119_guide_docs_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase119 node battery passes", result.returncode == 0)
print(f"phase119: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
