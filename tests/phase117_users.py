#!/usr/bin/env python3
"""المرحلة 117: دفعة المستخدمين 1-4.

قرارا دفعة 2 حسمهما أحمد لاحقًا: الإعدادات مالك فقط،
وعرض المصروفات خارج قالب الوردية افتراضيًا.
"""
import json, os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

# قراران حسمهما أحمد لاحقًا
check("settings grantable unchanged pending",
      "'settings:manage': 'تعديل الإعدادات'" in JS)
check("expenses view removed from shift template",
      JS.count("'expenses:view',") == 3)
# احتواء وتجميد
check("containment helper", "assertOwnerContainment" in JS
      and "assertWritableOrContainment(data.isActive === false)" in JS
      and "effectiveBefore.has(permission)" in JS)
check("change password freeze", "assertNotFrozen();" in
      JS.split("auth:changePassword")[1][:400])
# استعادة: سطر عودة المعطل في التأكيد والمصالحة
check("restore revived line server",
      "معطّلة دلوقتي وهترجع نشطة" in JS)
check("restore revived line reconciliation",
      "كانت معطّلة قبل الاستعادة ورجعت" in HTML)
# واجهة
check("reset confirm field", 'id="resetPasswordConfirmInput"' in HTML
      and "resetPasswordInFlight" in HTML)
check("edit panel arabic no prompt role",
      'id="editUserPanel"' in HTML
      and "morning للصباحية" not in HTML)
check("create double guard", "createUserInFlight" in HTML)
check("load failure keeps rows",
      "القائمة المعروضة هي آخر تحميل ناجح" in HTML)
check("permissions success stays visible",
      "تم حفظ صلاحيات المستخدم وتسجيلها" in HTML
      and "closeUserPermissionsPanel();\n    await loadUsers" not in HTML)
check("server labels in editor",
      "currentUserInfo.permission_labels" in HTML)
check("cannot-withdraw note",
      "رصيد الدرج ودفتر ملاحظات الوردية ظاهرين" in HTML)
check("required stars", HTML.count('class="req-mark"') >= 6)
check("session clear edit/reset secrets",
      "setValue('resetPasswordConfirmInput', '');" in HTML
      and "hide('editUserPanel')" in HTML)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase117_users_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase117 node battery passes", result.returncode == 0)
result2 = subprocess.run(
    ["node", str(ROOT / "tests" / "phase117_users_server_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result2.stdout.strip())
if result2.returncode != 0:
    print(result2.stderr.strip())
check("phase117 server containment passes", result2.returncode == 0)
print(f"phase117: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
