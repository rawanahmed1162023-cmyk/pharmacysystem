#!/usr/bin/env python3
"""المرحلة 89: قفل الشاشة يصفّر الجلسة مهما فشل تدقيق الخروج،
وكلمة سر في خانة الاسم لا تُحفظ مكشوفة في التدقيق أو مفتاح
قفل الدخول."""
import os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

check("logout clears session in finally",
      "logout audit failed; session cleared" in JS
      and "} finally {\n    currentUser = null;" in JS)
check("lock key is a sha256 fingerprint",
      "function loginLockKey(username)" in JS
      and ".createHash('sha256')" in JS
      and "'login_lock:' + username" not in JS)
check("legacy plaintext lock keys migrated",
      "function migrateLegacyLoginLocks()" in JS)
check("unknown-name audit actor carries no typed text",
      "{ id: null, username: null }" in JS
      and "باسم غير موجود" in JS)
check("typed username never concatenated into audit details",
      "'محاولة دخول فاشلة (' + failures + '): ' + username"
      not in JS
      and "قفل الحساب مؤقتًا: ' + username" not in JS)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase89_session_lock_secret_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase89 node battery passes", result.returncode == 0)
print(f"phase89: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
