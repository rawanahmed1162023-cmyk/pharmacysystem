#!/usr/bin/env python3
"""المرحلة 97 (داخل 2.19.28): دفعات التدريب والترخيص
والاستعادة والاسترداد وقفل الخمول الخمس."""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
SELLER = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


# الإصدار يُشتق من package.json ويُتحقق من اتساقه مع
# شارة الواجهة وتقرير النظام، لا يُثبَّت برقم تاريخي.
VERSION = PACKAGE["version"]
check("version consistent across package, UI badge and report",
      f"الإصدار {VERSION}" in HTML
      and f"**الإصدار:** {VERSION}" in REPORT)

# 1 التدريب
check("stale training flag asks with real default",
      "TRAINING_RELAUNCH_GRACE_MS = 5 * 60 * 1000" in JS
      and "resolveStaleTrainingFlag" in JS
      and "البرنامج اتقفل وهو في وضع التدريب" in JS
      and "buttons: ['الرجوع للبيانات الحقيقية', 'إكمال وضع التدريب']" in JS
      and "defaultId: 0" in JS.split("resolveStaleTrainingFlag")[1][:1200]
      and "12 * 60 * 60 * 1000" in JS
      and JS.index("resolveStaleTrainingFlag();")
      < JS.index("const recovery = recoverInterruptedRestore();"))
check("negative-age training flag beyond one minute is stale and asked, real default",
      "flagAgeMs < -60 * 1000" in JS
      and "flagAgeMs > TRAINING_RELAUNCH_GRACE_MS" in JS
      and "عند الفتح التالي بعد 12 ساعة من دخول التدريب" in GUIDE
      and "وبعد 12 ساعة من دخول التدريب يرجع" not in GUIDE)
check("training enter closing backup and cart guard",
      "await runAutoBackup('shutdown')" in JS
      and "تعذر أخذ نسخة إغلاق اليوم قبل دخول وضع التدريب" in JS
      and "data.cartConfirmed === true" in JS
      and "cartConfirmed: true" in HTML
      and "فاتورة مشتريات مفتوحة" in HTML
      and "enterTraining: (options)" in PRELOAD)
check("training printer sidecar sync",
      "training-receipt-printer.txt" in JS
      and "syncTrainingPrinter" in JS
      and "syncTrainingPrinter();" in JS
      and "clearTrainingSidecars" in JS)

# 2 التجديد داخل البرنامج
check("renewal panel in settings wired",
      'id="licenseRenewalPanel"' in HTML
      and 'id="licenseRenewalKey"' in HTML
      and 'id="licenseRenewalMachineCode"' in HTML
      and "renewLicenseFromSettings" in HTML
      and "loadLicenseRenewalStatus" in HTML
      and "تجديد التفعيل من الإعدادات" in HTML
      and "ينتهي قبل الترخيص الحالي" in JS)
check("guide renewal promise now true",
      "لوحة «تفعيل البرنامج وتجديده»" in GUIDE
      and "فتفعّله من الإعدادات وتعود الكتابة فورًا" in GUIDE)

# 3 الاستعادة والترخيص والنقل
check("restore merge guards all paths",
      "pickMergedLicenseKey" in JS
      and "mergeRestoreGuardsIntoSnapshot" in JS
      and JS.count("mergeRestoreGuardsIntoSnapshot(") >= 4
      and "currentRestoreGuards()" in JS
      and "readRestoreGuardsFromFile(dbPath)" in JS
      and "readRestoreGuardsFromFile(dbFilePath)" in JS
      and "الترخيص فيبقى الأبعد انتهاءً" in JS)
check("transfer sequence documented both guides",
      "نقل البرنامج لجهاز جديد بالترتيب ده بالضبط" in GUIDE
      and "قبل أي استعادة" in GUIDE
      and "تسلسل النقل" in SELLER
      and "ما يبيعش على الجديد" in SELLER
      and "الأبعد انتهاءً بين الحالي والمستعاد" in GUIDE)

# 4 هوية البائع وكلمات شائعة ونفس حساب Windows
check("seller identity verification before reset code",
      "تحقق من هوية الطالب قبل أي كود" in SELLER
      and "المسجل عندك وقت البيع" in SELLER
      and "اتصال" in SELLER and "راجع منك" in SELLER
      and "ما تولّدش الكود" in SELLER
      and "رقم تليفون المالك المسجل عند البيع" in SELLER
      and SELLER.index("تحقق من هوية الطالب")
      < SELLER.index("ولّد كود استعادة"))
check("common secrets rejected server side everywhere",
      "COMMON_SECRETS" in JS
      and JS.count("assertNotCommonSecret(") >= 7
      and "'12345678'" in JS
      and "تستهلك كود البائع ولا محاولة إجابة" in JS)
check("same windows account line both guides",
      "نفس حساب Windows دايمًا" in GUIDE
      and "حساب Windows مختلف" in SELLER
      and "نفس" in SELLER and "حساب Windows" in SELLER)

# 5 قفل الخمول
check("idle carts full capture restore",
      "captureIdleCarts" in HTML
      and "restoreIdleCarts" in HTML
      and "purchaseSupplierId" in HTML
      and "explicitSplitFields: Array.from" in HTML
      and "explicitSplitCoveredNet," in HTML
      and "explicitSplitCoveredNet = !!stash.explicitSplitCoveredNet" in HTML
      and "سلة المشتريات بموردها" in GUIDE
      and "saleInvoiceLostLabels" not in HTML)

check("system report batch section",
      "## دفعات التدريب والترخيص والاسترداد (داخل 2.19.28)" in REPORT
      and "تكمل وضع التدريب ولا ترجع للبيانات الحقيقية" in REPORT
      and "اتصال راجع لرقم المالك المسجل عند البيع" in REPORT)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" /
                 "phase97_training_license_recovery_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase97 node battery passes", result.returncode == 0)
print(f"phase97: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
