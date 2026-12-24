#!/usr/bin/env python3
"""المرحلة 128: فلوس الموظفين دفعات 1 و2 و3.

1 فقرة دليل، 2 شيل expenses:view من قالب الوردية
بموافقة أحمد 2026-12-24، 3 سطر دليل بائع.
"""
import os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
SELLER = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0

def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

# دفعة 1: الوصفة والأرقام والشروط
for phrase in [
    "فلوس الموظفين — لا وحدة رواتب في البرنامج",
    "كل حدث نقدي يتسجل مرة واحدة",
    "بتسجيل المالك نفسه",
    "الكاشير لا يخرج سلفة من الدرج ولا يدخل ردًّا الدرج قبل تسجيل المالك",
    "الرد في غيابه يفضل بره الدرج",
    "السلفة مصروف «مرتبات» لحظة خروجها",
    "سلفة [اسم الموظف] — [الشهر]",
    "سلفة 1,500 كاش تنقص الدرج والربح 1,500",
    "ممنوع تسجيلها حركة خزينة يدوية",
    "الربح التشغيلي يبقى أعلى 1,500",
    "راتب 6,000 ناقص سلفة 1,500 وخصم 200 زائد عمولة 300",
    "صافيًا مدفوعًا 4,600",
    "1,500 + 4,600 = 6,100",
    "ممنوع تسجيل الراتب كاملًا 6,300 بعد السلفة",
    "المصروفات تبقى 7,800 والربح أقل 1,700",
    "فائض درج وهمي 1,700",
    "الخصم نقص في استحقاق الموظف لا مبلغ محتجَز لجهة تانية",
    "العمولة داخلة في صافي آخر الشهر",
    "ممنوع حسابها في الحتتين",
    "ما تسجلش مصروفًا بصفر",
    "لا يحتفظ برصيد سلفة مستحق على موظف",
    "عند قبض الفلوس فعلًا وفي نفس الوردية وبنفس وسيلة السلفة",
    "لا قبل القبض وبلا حركة خزينة يدوية واردة",
    "ردّ 500 من سلفة 1,500 يخلي المصروف 1,000",
    "الرد الكامل يحذف مصروف السلفة بسبب «ردّ السلفة كاملة» عند القبض",
    "ولو اختلفت الوسيلة حوّلها لنفس الوسيلة قبل التسجيل",
    "ولو ما اتحوّلش السلفة لسه قائمة ولا حركة يدوية بديلة",
    "لو السلفة غطّت الاستحقاق وزيادة، اكتب المتبقي في عنوان مصروف السلفة واخصمه الشهر الجاي",
    "التسجيل المتأخر بعد تقفيل الوردية يتهم كاشيرًا بريئًا بعجز مبلغ السلفة",
    "سحب المالك غير النقدي فخارج البرنامج",
    "لا يتتبع بنك أو محفظة المالك",
    "سلفة آخر يناير وراتب فبراير",
    "كل شهر لوحده مزاح",
    "صافي آخر الشهر يخصم متبقي السلفة بعد أي رد فقط",
    "رد 500 من 1,500 يخلي الخصم 1,000 والصافي 5,100",
    "ولو ردّها كاملة لا خصم أصلًا",
    "الصافي المقسوم على وسيلتين يتسجل مصروفين «مرتبات» بنفس العنوان",
]:
    check("guide recipe: " + phrase[:42], phrase in GUIDE)

check("arithmetic recipe", 6000 - 1500 - 200 + 300 == 4600)
check("arithmetic total entitlement", 1500 + 4600 == 6100)
check("arithmetic double count harm", 1500 + 6300 == 7800 and 7800 - 6100 == 1700)

# دفعة 3: سطر البائع
check("seller no payroll unit",
      "لا وحدة رواتب؛ الرواتب والسلف والخصومات والعمولات تتسجل مصروفات مرتبات" in SELLER)
check("seller no advance receivable",
      "لا رصيد سلفة مستحق على موظف داخل البرنامج" in SELLER)
check("seller only if employees", "لو العميل عنده موظفين قل له صراحة" in SELLER)

# دفعة 2: عرض المصروفات خارج قالب الوردية افتراضيًا
shift = JS.split("const SHIFT_PERMISSIONS = [", 1)[1].split("];", 1)[0]
check("batch2 expenses view removed from shift template",
      "'expenses:view'" not in shift)
check("batch2 guide says salaries owner by default",
      "عرض المصروفات — وفيها رواتب الموظفين" in GUIDE)
check("batch2 owner can still grant expenses view",
      JS.count("'expenses:view',") == 3)
check("no payroll module built",
      "payroll" not in JS.lower() and "employee_advances" not in JS)
check("version is current local",
      '"version": "2.19.34"' in (ROOT / "package.json").read_text(encoding="utf-8"))
check("no prominent optional in new guide text",
      "اختياري" not in GUIDE.split("فلوس الموظفين", 1)[1].split("## 9.", 1)[0])

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase128_employee_money_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase128 node battery passes", result.returncode == 0)
print(f"phase128: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
