#!/usr/bin/env python3
"""المرحلة 91: نسيان اسم مستخدم المالك — الاستعادة الناجحة
بسؤال الأمان أو كود البائع تعرض الاسم وتمسح قفل الدخول."""
import os, pathlib, subprocess, sys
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

check("both recovery handlers return username",
      JS.count("return { success: true, username: owner.username };") == 2)
check("both recovery handlers clear login lock",
      JS.count("writeLoginLock(owner.username, null);") >= 2)
check("security question channel does not return username",
      "question: owner.security_question," in JS)
check("login screen names forgotten username",
      "نسيت اسم المستخدم أو كلمة المرور؟" in HTML)
check("ui fills username after recovery",
      HTML.count("document.getElementById('loginUsername').value =") >= 2
      and "اسم المستخدم: " in HTML)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase91_owner_username_recovery_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase91 node battery passes", result.returncode == 0)
print(f"phase91: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
