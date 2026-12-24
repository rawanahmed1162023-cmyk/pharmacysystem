#!/usr/bin/env python3
"""المرحلة 105: دفعات أول يوم (2027) والطباعة (2042)
والتثبيت/الترقية (2257) — الناجون بأصغر صورة.

سلوك الواجهة في phase105_ui_node.js، الخادم في
phase105_server_node.js، ترقية القاعدة واللقطة في
phase105_db_node.js؛ هنا فحوص نصية على التوصيلات
والدليلين وإعدادات المثبّت والمقتولات.
"""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
DBJS = (ROOT / "database.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
SELLER = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
PKG = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


# أول يوم
check("owner confirm fields",
      'id="setupPasswordConfirm"' in HTML
      and 'id="setupSecurityAnswerConfirm"' in HTML)
check("cashier confirm field",
      'id="newUserPasswordConfirm"' in HTML)
check("enter moves to security, never creates from password",
      "['setupPasswordConfirm', 'setupSecurityQuestion']" in HTML
      and "['setupUsername', 'setupDisplayName', 'setupPassword']"
      not in HTML)
check("explicit postpone warning, no mandate",
      "كود استعادة من البائع" in HTML
      and "تقدر تسيبه فارغ دلوقتي وتضبطه بعدين" not in HTML)
check("honest guide titles",
      "طابعة الإيصالات أو وضع التدريب" in HTML
      and "نسخة احتياطية يدوية" in HTML
      and "فاتورة تدريبية وتجربة الطابعة والباركود" not in HTML)
check("stock step to purchases",
      "if (key === 'stock') { openPurchases(); return; }" in HTML)
check("flash guidance visible in backup screen",
      "احفظ النسخة اليدوية على فلاشة بره الجهاز" in HTML)
check("guide button wired end to end",
      'id="openUserGuideBtn"' in HTML
      and "openUserGuide" in PRELOAD
      and "ipcMain.handle('guide:open'" in JS
      and "USER_GUIDE.md" in PKG["build"].get("asarUnpack", []))
check("no drawer float / opening balances built",
      "opening_float" not in JS and "فكة الدرج" not in HTML)

# طباعة
check("audit failure not swallowed",
      "فشل تدقيق الطلب لا يمنع فتح الطباعة" not in HTML
      and "فلم تُطبع" in HTML)
check("audit before direct print",
      HTML.index("await logActualPrint();",
                 HTML.index("printReceiptDirectInner"))
      < HTML.index("api.printDirect(printer"))
check("return-only can reprint sale",
      "'sales:view', 'sales:create', 'sales:return'" in JS)
check("first purchase print not reprint",
      "purchase_print" in JS and "printed_before" in JS
      and "printed_before" in HTML)
check("reprint banner only on reprint",
      "إعادة طباعة — " in HTML
      and "print-reprint-tag" in HTML)
check("pending print timeout 30s",
      "setTimeout(() => finish('timeout'), 30000)" in JS
      and "لم ترد خلال 30 ثانية" in JS)
check("paper question buttons + invoice number",
      "«موافق» = نعم، خرجت ورقة" in HTML
      and "«إلغاء» = لا، لم يخرج شيء" in HTML
      and "محفوظة في البرنامج برقمها" in HTML)
check("label copies over 100 message (not silent clip)",
      "من 1 إلى 100" in HTML and "لن يُقصّ" in HTML)
check("deleted medicine drop announced",
      "سقط من الاختيار" in HTML and "labelsDroppedNotice" in HTML)
check("deferred label remaining",
      "المتبقي آجل على العميل" in HTML
      and "المدفوع آجل" not in HTML)
check("history button honest + guide promise fixed",
      "عرض الفاتورة وطباعتها" in HTML
      and "لا طباعة فورية من السجل نفسه" in GUIDE)
check("no copy numbering / 58mm / cash received built",
      "نسخة رقم" not in HTML and "58mm" not in HTML
      and "cash_received" not in JS)

# تثبيت/ترقية
check("user_version bump to 4 both constants",
      "const SUPPORTED_USER_VERSION = 4;" in DBJS
      and "const SUPPORTED_USER_VERSION = 4;" in JS
      and "SUPPORTED_USER_VERSION = 1" not in DBJS + JS)
check("written bump rule NULL financial truth",
      "قاعدة رفع user_version" in DBJS
      and "paid_now" in DBJS and "حقيقة مالية" in DBJS)
check("newer db dialog no restore, default close",
      "DB_NEWER_VERSION" in DBJS and "DB_NEWER_VERSION" in JS
      and "ما تستعيدش نسخة احتياطية أقدم" in JS)
check("installer guards explicit",
      PKG["build"]["nsis"].get("allowDowngrade") is False
      and PKG["build"]["nsis"].get(
          "deleteAppDataOnUninstall") is False)
check("pre-upgrade snapshot before database load",
      JS.index("takePreUpgradeSnapshotIfNeeded()")
      < JS.index("db = require('./database')")
      and "pre-upgrade-" in JS
      and "last-opened-version.txt" in JS)
check("snapshot outside auto rotation",
      "pharmacy-auto-" in JS
      and "/^pre-upgrade-.*\\.db$/" in JS)
check("guides update/uninstall + SmartScreen + data remains",
      all(t in GUIDE for t in [
          "تحديث البرنامج وإلغاء تثبيته", "SmartScreen",
          "فوق القديم", "بيضلوا على الجهاز",
          "لو هتبيع الجهاز"])
      and all(t in SELLER for t in [
          "تحديث العميل وإلغاء التثبيت", "SmartScreen",
          "allowDowngrade", "deleteAppDataOnUninstall",
          "هيبيع الجهاز"]))
check("report documents batches",
      "دفعات أول يوم والطباعة والتثبيت" in REPORT)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
for script in ("phase105_ui_node.js", "phase105_server_node.js",
               "phase105_db_node.js"):
    result = subprocess.run(
        ["node", str(ROOT / "tests" / script)],
        env=env, capture_output=True, text=True, timeout=600)
    sys.stdout.write(result.stdout)
    sys.stderr.write(result.stderr)
    check(script + " passes", result.returncode == 0,
          f"exit={result.returncode}")

print(f"phase105: {checks - failures}/{checks}")
raise SystemExit(1 if failures else 0)
