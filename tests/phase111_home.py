#!/usr/bin/env python3
"""المرحلة 111 (داخل 2.19.28): دفعة الشاشة الرئيسية 1-4.

السلوك الخادمي في phase111_home_node.js؛ هنا فحوص
توصيل الواجهة: شارة الصلاحية بعد الإعدادات، أبواب
الصلاحية، ضغط جسم البطاقة لأول زر ظاهر، تصفير علم
تنبيه البيانات، وصدق الدليل — وغياب الحنيكة المقتولة
(مستحق موردين بالشريط، حجب الشريط، تحديث دوري).
"""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


# 1) صافي اليوم خادميًا بنفس تعريف التقرير
home = JS[JS.index("reports:getHomeSummary"):]
home = home[:home.index("ipcMain.handle('sales:getDetails'")]
check("home sales net items-discount-returns",
      "SUM(si.line_total)" in home
      and "SUM(discount)" in home
      and "SUM(sri.line_total)" in home)
check("home purchases net of purchase returns",
      "FROM purchase_returns" in home
      and "SUM(total_refund)" in home)
check("no zero floor on home net",
      "MAX(" not in home and "Math.max" not in home)

# 2) شارة الصلاحية بعد تحميل الإعدادات عند الدخول
login = HTML[HTML.index("async function onLoggedIn"):]
login = login[:login.index("async function initTrainingUi")]
check("badges reloaded after settings on login",
      login.index("await migrateLegacySettingsIfNeeded(user);")
      < login.index("loadHomeBadges();"))

# 3) أبواب الصلاحية
check("license renewal button settings-gated",
      'data-perm="settings:manage" onclick="openSettings()"'
      in HTML and "تجديد التفعيل من الإعدادات" in HTML)
check("purchases button gated by purchases perms",
      'data-perm-any="purchases:create,purchases:view,'
      'purchases:return" onclick="openPurchases()"' in HTML)
check("suppliers button gated by suppliers perms",
      'data-perm-any="suppliers:view,suppliers:add,'
      'purchases:create" onclick="openSuppliers()"' in HTML)
check("card body clicks first visible button",
      "!candidate.classList.contains('hidden')" in HTML
      and "const button = card.querySelector('button');"
      not in HTML)

# 4) راكبة: علم التنبيه يتصفر مع تصفير الجلسة
clear = HTML[HTML.index("function clearSessionState()"):]
clear = clear[:clear.index("async function doLogout()")]
check("setup notice flag reset on logout",
      "setupNoticeDismissed = false;" in clear)
check("guide two-button card honest",
      "ما عدا بطاقة «المشتريات والموردون»" in GUIDE
      and "تسمية كل بطاقة هي نفس اسم شاشتها، والبطاقة"
      not in GUIDE)
check("guide home net definition",
      "كلاهما صافي بعد مرتجعات اليوم" in GUIDE)

# حنيكة مقتولة لم تُبنَ
check("no supplier dues added to home strip",
      "homeSupplierDues" not in HTML
      and "مستحق الموردين:" not in HTML)
check("no periodic home refresh timer",
      "setInterval(loadHomeBadges" not in HTML
      and "setInterval(refreshHomeSummary" not in HTML)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase111_home_node.js")],
    cwd=ROOT, env=env, capture_output=True, text=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip()[-2000:])
check("phase111 node server battery green",
      result.returncode == 0)

print(f"phase111_home: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
