#!/usr/bin/env python3
"""المرحلة 79 (2.19.10): جزآ المحاسبين 4 و6 فقط.

4: رفض أكثر من خانتين عشريتين بلا تقريب صامت (سعر الشراء
والمدفوع الآن ودفعة المورد وكل مدخل مالي بنفس الجذر).
6: مصروفات الشهر بالتوقيت المحلي، وسطر بلا تكلفة يعرض
الصافي المطروح لا الخام؛ شاشة=مخزن=مطبوع.
فحوص ثابتة + بطارية Node على المعالجات الحقيقية بأرقام
مستقلة، بتوقيت القاهرة حتى تظهر حدود الشهر المحلية.
"""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
JS = (ROOT / "index.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
LOCK = (ROOT / "package-lock.json").read_text(encoding="utf-8")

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
      and f"الإصدار {VERSION}" in HTML
      and f"**الإصدار:** {VERSION}" in REPORT
      and "## إصلاحات 2.19.10" in REPORT)
check("report scopes 2.19.10 to parts 4 and 6 only",
      "جزآ المحاسبين 4 و6 فقط" in REPORT
      and "الأجزاء 2 و3 و5 و7 و8 لم تُنفذ" in REPORT)

# 4: حارس واحد في الخادم والواجهة
check("server two-decimals guard exists",
      "function hasMoreThanTwoDecimals" in JS
      and "function assertTwoDecimals" in JS
      and "خانتين عشريتين" in JS)
for label in [
    "assertTwoDecimals(item.purchasePrice, 'سعر شراء أحد الأصناف')",
    "assertTwoDecimals(rawPaidNow, 'المبلغ المدفوع الآن')",
    "assertTwoDecimals(data.amount, 'مبلغ دفعة المورد')",
    "assertTwoDecimals(expense.amount, 'مبلغ المصروف')",
    "assertTwoDecimals(data.amount, 'مبلغ حركة الخزينة')",
    "assertTwoDecimals(data.amount, 'مبلغ دفعة العميل')",
    "assertTwoDecimals(counted, 'المبلغ المعدود')",
]:
    check(f"guard used: {label}", label in JS)
check("expense guard in add and update",
      JS.count("assertTwoDecimals(expense.amount, 'مبلغ المصروف')") == 2)
check("import purchase price row guard",
      "hasMoreThanTwoDecimals(purchasePrice)" in JS)
check("ui guard exists and used in forms",
      "function hasMoreThanTwoDecimals" in HTML
      and HTML.count("hasMoreThanTwoDecimals(") >= 9)
# قرش تقسيم الدفع خارج الجزء: لا حارس على مكونات تقسيم البيع
check("sale split untouched by decimals guard",
      "assertTwoDecimals(paidCash" not in JS
      and "assertTwoDecimals(paidCard" not in JS)

# 6أ: مصروفات الشهر محليًا في الطرفين — الآلية الجديدة
# (دفعة الأداء) حدود خام نصف مفتوحة [منتصف ليل أول الشهر
# المحلي، منتصف ليل أول التالي) بدل strftime على كل صف:
# ملخص المصروفات بـ salesPeriodBounds('month') وتقرير
# الربح بـ periodFilter('month', 'e')، والحدّان محسوبان
# بجافاسكربت من التاريخ المحلي فيحترمان التوقيت الصيفي.
# السلوك بالأرقام في بطارية Node (77+100+55=232 وحدّا
# الشهر السابق/التالي خارجان).
check("expenses month raw local bounds both sides",
      "const monthBounds = salesPeriodBounds('month');" in JS
      and "created_at >= '${monthBounds[0]}'" in JS
      and "created_at < '${monthBounds[1]}'" in JS
      and "expenseDateFilter = periodFilter('month', 'e');" in JS
      and "${alias}.created_at >= '${bounds[0]}'" in JS
      and "${alias}.created_at < '${bounds[1]}'" in JS
      and "start = new Date(now.getFullYear(), now.getMonth(), 1);"
      in JS
      and "end = new Date(now.getFullYear(), now.getMonth() + 1, 1);"
      in JS
      and "strftime" not in JS)

# 6ب: سطر بلا تكلفة = الصافي المطروح، والطباعة تنسخ الشاشة
check("uncosted returns net subtracted",
      "uncosted_sales: uncostedNet" in JS
      and "uncosted_sales: salesReport.uncosted_sales" not in JS)
check("screen reads uncosted_sales",
      "formatReportMoney(report.uncosted_sales)" in HTML
      and "id=\"reportUncostedSales\"" in HTML)
check("print copies screen uncosted row",
      "صافي مبيعات بتكلفة غير مسجلة (مطروح من الربح) (جنيه)"
      in HTML)

check("guide documents two-decimals refusal",
      "خانتين عشريتين" in GUIDE)
check("guide documents uncosted net",
      "الصافي بعد خصم الفاتورة ومرتجعاتها" in GUIDE)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
# مجلد مؤقت داخل المشروع كما في phase110: /tmp على هذه
# الآلة tmpfs صغير يمتلئ فيسقط السائق ENOSPC قبل أي فحص.
_tmp = ROOT / ".tmp-test"
_tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(_tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" /
                 "phase79_decimals_report_surfaces_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase79 node battery passes", result.returncode == 0)

print(f"phase79: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
