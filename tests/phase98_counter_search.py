#!/usr/bin/env python3
"""المرحلة 98: دفعة البحث والباركود وسرعة الكاونتر المعتمدة.

الإثبات سلوكي: بطارية Node تشغّل سكربت الواجهة الحقيقي كله
فوق DOM وهمي وتضغط تسلسلات مفاتيح الكاشير فعلًا (مسح، Enter،
F9، Esc، Alt+U، لصق، قفل خمول، ورحلة رجوع للقائمة
الرئيسية ثم البيع بصنف معلّق). الفحوص النصية هنا للدليل فقط.

ملكية قفل الخمول: استعادة السلتين كاملتين ليست من هذه
الدفعة؛ هي البند الخامس من دفعة التدريب والترخيص
والاستعادة والاسترداد الموازية (phase97، وتقرير النظام
يحطها تحت عنوانها). هذه الدفعة تتحقق فقط أن الصنف
المعلّق غير المضاف يُسمّى في التنبيه وتُصفَّر خاناته،
ولا تحذف الاستعادة الكاملة ولا تختصرها.
"""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
PHASE97 = (ROOT / "tests" /
           "phase97_training_license_recovery.py").read_text(
               encoding="utf-8")
PHASE97_NODE = (ROOT / "tests" /
                "phase97_training_license_recovery_node.js").read_text(
                    encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


check("guide three promises corrected",
      "نفد المخزون" not in GUIDE
      and "المتاح: 0" in GUIDE
      and "كل خانة أو زر له اختصار" not in GUIDE
      and "اللي لها اختصار مباشر مكتوب عليها" in GUIDE
      and "F1** في أي شاشة" not in GUIDE
      and "نافذة تأكيد أو تعديل مفتوحة F1" in GUIDE)
check("guide counter behavior documented",
      ("صنف معلّق" in GUIDE or "الصنف المعلّق" in GUIDE
       or "لسه ما اتضافش" in GUIDE)
      and "رجعت للقائمة الرئيسية ورجعت لشاشة البيع" in GUIDE
      and "الصنف المعلّق زي ما سيبته بكمّيته ووحدته" in GUIDE)
check("guide comma patterns documented",
      "1,000" in GUIDE and "12,5" in GUIDE and "ملتبسة" in GUIDE)
# توأم الاسم يُحسب مرة واحدة: من الخيارات المعروضة في
# بحثي البيع والشراء، ومن الكتالوج مرة عند رسم السلة —
# لا فحص يمسح الكتالوج مع كل خيار أو سطر.
check("twin keys computed once per surface, no catalog scan",
      "medicineNameIsTwin" not in HTML
      and HTML.count("medicineTwinKeys(ranked)") == 1
      and HTML.count("medicineTwinKeys(purchaseDisplayed)") == 1
      and HTML.count("medicineTwinKeys(medicines)") == 3)
# استعادة الخمول الكاملة ملك دفعة phase97 الموازية
# (بندها الخامس)، موثقة في تقرير النظام تحت عنوانها
# وفي تعليق الملكية عند captureIdleCarts — لا تُحذف هنا.
check("idle full restore owned by phase97 batch, kept intact",
      "دفعات التدريب والترخيص" in PHASE97
      and "وقفل الخمول الخمس" in PHASE97
      and "# 5 قفل الخمول" in PHASE97
      and "دفعة 5: سلتا الخمول كاملتين" in PHASE97_NODE
      and REPORT.index("## دفعات التدريب والترخيص والاسترداد")
      < REPORT.index("- قفل الخمول: سلتا البيع والمشتريات")
      < REPORT.index("## إصلاحات 2.19.27")
      and "ليست من دفعة البحث والباركود phase98" in HTML
      and "captureIdleCarts" in HTML
      and "restoreIdleCarts" in HTML)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase98_counter_search_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase98 behavioral key-sequence battery passes",
      result.returncode == 0)
print(f"phase98: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
