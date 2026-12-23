#!/usr/bin/env python3
"""المرحلة 92 (2.19.24): مسار كود البائع واضح من شاشة الدخول —
بصمة الجهاز ونسخها داخل لوحة الاستعادة، تأكيد كلمة المرور
قبل استهلاك الكود الواحد، وقصّ أطراف اللصق في الواجهة."""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
USER_GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
SELLER_GUIDE = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
VERSION = json.loads(
    (ROOT / "package.json").read_text(encoding="utf-8"))["version"]

checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


def version_tuple(value):
    return tuple(int(part) for part in value.split("."))


panel_start = HTML.index('id="recoveryPanel"')
panel_end = HTML.index('id="setupScreen"', panel_start)
panel = HTML[panel_start:panel_end]

check("version at least 2.19.24",
      version_tuple(VERSION) >= (2, 19, 24), VERSION)
check("login panel explains fingerprint then seller code",
      "ابعت بصمة الجهاز دي للبائع" in panel
      and "يعمل مرة واحدة" in panel
      and "الصقه هنا" in panel)
check("fingerprint and copy button inside login panel",
      'id="recoveryMachineCode"' in panel
      and 'id="copyRecoveryMachineCodeBtn"' in panel
      and "نسخ البصمة" in panel)
check("confirm password field inside login panel",
      'id="recoveryConfirmPassword"' in panel
      and "تأكيد كلمة المرور الجديدة" in panel)
check("fingerprint populated at startup and refreshed on open",
      "document.getElementById('recoveryMachineCode').value =" in HTML
      and HTML.count("api.getLicenseStatus()") >= 2)
check("opening one recovery panel closes the other",
      "document.getElementById('recoveryPanel')\n"
      "      .classList.add('hidden');" in HTML
      and "document.getElementById('securityRecoveryPanel')\n"
      "      .classList.add('hidden');" in HTML)
check("copy feedback tells owner to send fingerprint",
      "اتنسخت بصمة الجهاز — ابعتها للبائع" in HTML)
check("copy failure is honest and offers manual copy",
      "return document.execCommand('copy') === true;" in HTML
      and "ما اتنسختش تلقائيًا" in HTML
      and "انسخها يدويًا" in HTML)
check("closing or switching panels clears written secrets",
      HTML.count("clearRecoverySecrets();") >= 3
      and HTML.count("clearSecurityRecoverySecrets();") >= 3
      and "function clearRecoverySecrets()" in HTML
      and "function clearSecurityRecoverySecrets()" in HTML)
check("enter walks code to password to confirm to submit",
      "document.getElementById('recoveryNewPassword').focus();" in HTML
      and "document.getElementById('recoveryConfirmPassword').focus();" in HTML
      and "doRecoverOwnerPassword();" in HTML)
check("guides name the login panel fingerprint",
      "بصمة جهازك جاهزة للنسخ داخل اللوحة" in USER_GUIDE
      and "«نسيت اسم المستخدم أو كلمة المرور؟ استعادة بسؤال الأمان»"
          in USER_GUIDE
      and "في شاشة الدخول" in SELLER_GUIDE
      and "التأكيد" in SELLER_GUIDE)
check("system report records 2.19.24",
      "## إصلاحات 2.19.24 (مسار كود البائع في شاشة الدخول)" in REPORT)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" /
                 "phase92_seller_recovery_login_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase92 node battery passes", result.returncode == 0)
print(f"phase92: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
