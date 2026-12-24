#!/usr/bin/env python3
"""المرحلة 116: دفعة الإعدادات 1 و3.

دفعة 2 حسمها أحمد 2026-12-24: الإعدادات للمالك وحده
لا تُمنح (phase130).
"""
import json, os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

# لا نثبّت رقمًا: شغل متوازٍ قد يرفع النسخة، ودفعتنا لا ترفعها
check("version present", bool(PACKAGE["version"]))
# دفعة 2 محسومة: مالك بس لا تُمنح
check("batch2 decided: owner-only server",
      "OWNER_ONLY_PERMISSIONS" in JS
      and "'settings:manage': 'إدارة الإعدادات'" not in HTML)
check("batch2 decided: report says decided",
      "حسمها أحمد 2026-12-24 (دفعة 2)" in REPORT)
# تلميحات الأثر والتسميات بأسطحها
check("low stock hint empty=10 new only",
      "فارغ = 10" in HTML and "الأصناف الجديدة بس" in HTML)
check("expiry zero hint", "صفر = التنبيه يوم الانتهاء نفسه" in HTML)
check("shift cap effect hint",
      "ما تقدرش تخصم أكتر من النسبة دي" in HTML)
check("owner warn effect hint",
      "يسأله تأكيد قبل إتمام البيع" in HTML)
check("logo label actual surfaces",
      "ملخص الوردية والتقارير وكشف حساب العميل وإيصال تحصيل الآجل" in HTML)
check("footer label actual surfaces",
      "تذييل الإيصال (يظهر أسفل فواتير البيع والشراء" in HTML)
check("printer label surfaces",
      "طابعة الإيصالات الحرارية 80مم (بيع ومرتجع بيع وفاتورة شراء وتحصيل آجل)" in HTML)
check("guide mentions logo + direct deferred collection",
      "نص الشعار يظهر تحت اسم الصيدلية" in GUIDE
      and "إيصال تحصيل الآجل يطبعون مباشرة" in GUIDE)
check("guide whatsapp format + solution",
      "+20 010" in GUIDE and "01012345678" in GUIDE)
check("purchase thermal direct button",
      "printReceiptDirect('purchasePrint')" in HTML
      and "printDocument('thermal')" not in HTML)
check("missing printer marked",
      "مش موجودة دلوقتي" in HTML)
check("load failure retry button",
      'id="settingsRetryBtn"' in HTML
      and "إعادة محاولة التحميل" in HTML)
check("dead keys excluded from export only",
      "DEAD_SETTINGS_KEYS" in JS
      and "'shift_return_limit'" in JS
      and "'backup_reminder'" in JS)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase116_settings_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase116 node battery passes", result.returncode == 0)
print(f"phase116: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
