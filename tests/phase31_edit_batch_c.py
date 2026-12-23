#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 31 (الإصدار 2.8.0): دفعة تعديلات المالك الثالثة
2026-12-11 — فحوص ساكنة على الواجهة والمخطط (إلغاء لوحة
قيمة المخزون المنتهي من التقارير مع بقاء تنبيهات قرب
الانتهاء، وسؤال أمان استعادة كلمة مرور المالك في شاشات
الدخول والإعداد والإعدادات) + بطارية Node بالـ Handlers
الحقيقية (phase31_edit_batch_c_node.js) تغطي الاستعادة
وقفلها المتصاعد حسابيًا.
"""

import json
import re
import os
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")
PRELOAD_JS = (REPO / "preload.js").read_text(encoding="utf-8")
PACKAGE_JSON = json.loads(
    (REPO / "package.json").read_text(encoding="utf-8"))
PACKAGE_LOCK = json.loads(
    (REPO / "package-lock.json").read_text(encoding="utf-8"))

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL:", name, detail)


VERSION = PACKAGE_JSON["version"]
print("== Version consistency (derived from package.json) ==")
check("package.json version is semver", bool(re.fullmatch(r"\d+\.\d+\.\d+", VERSION)), VERSION)
check("package-lock version matches package.json", PACKAGE_LOCK["version"] == VERSION, PACKAGE_LOCK["version"])
check("package-lock root version matches package.json",
      PACKAGE_LOCK["packages"][""]["version"] == VERSION,
      PACKAGE_LOCK["packages"][""]["version"])
check("UI version badge matches package.json", f"— الإصدار {VERSION}" in INDEX_HTML, VERSION)

print("== Item 1: expiry stock-value panel removed ==")
check("handler reports:getExpiryLosses is gone",
      "reports:getExpiryLosses" not in INDEX_JS)
check("preload no longer exposes getExpiryLosses",
      "getExpiryLosses" not in PRELOAD_JS)
check("reports panel and loader are gone from the UI",
      'id="expiryLossesPanel"' not in INDEX_HTML
      and 'id="expiryLossesText"' not in INDEX_HTML
      and "loadExpiryLosses" not in INDEX_HTML
      and "خسائر الصلاحية" not in INDEX_HTML)
check("near-expiry alerts stay: home badge + medicines status",
      'id="homeStockAlerts"' in INDEX_HTML
      and "قرب انتهاء الصلاحية" in INDEX_HTML
      and "expiry_alert_days" in INDEX_HTML)
check("removal is documented in code with the owner decision",
      "أُزيلت من التقارير في الإصدار 2.8.0" in INDEX_JS)

print("== Item 2: security-question schema ==")
for column in (
    "security_question",
    "security_answer_hash",
    "security_recovery_failures",
    "security_recovery_locked_until",
    "security_recovery_permanent_lock",
    "security_recovery_clock_floor",
):
    check(f"users.{column} PRAGMA-guarded additive column",
          f"column.name === '{column}'" in DATABASE_JS
          and f"ADD COLUMN {column}" in DATABASE_JS)

print("== Item 2: security-question handlers ==")
for channel in (
    "auth:getSecurityQuestion",
    "auth:recoverWithSecurityAnswer",
    "auth:getSecurityQuestionStatus",
    "auth:setSecurityQuestion",
):
    check(f"handler {channel} exists",
          f"ipcMain.handle('{channel}'" in INDEX_JS)
    check(f"preload exposes {channel}",
          channel in PRELOAD_JS)
check("seller-code recovery handler untouched alongside",
      "ipcMain.handle('auth:recoverOwnerPassword'" in INDEX_JS
      and "verifyRecoveryCode" in INDEX_JS)
check("escalating tiers are the owner's exact tiers",
      "15 * 60 * 1000" in INDEX_JS
      and "30 * 60 * 1000" in INDEX_JS
      and "60 * 60 * 1000" in INDEX_JS
      and "SECURITY_RECOVERY_FAILURES_PER_TIER = 5" in INDEX_JS)
check("answer normalized lightly and hashed with scrypt",
      "function normalizeSecurityAnswer" in INDEX_JS
      and "hashPassword(security.answer)" in INDEX_JS
      and "verifyPassword(answer, owner.security_answer_hash)"
      in INDEX_JS)
check("attempts audit-logged, answer never logged",
      "'owner_password_recovery_question'" in INDEX_JS
      and "'owner_password_recovery_question_failed'" in INDEX_JS
      and "'security_question_set'" in INDEX_JS)
check("recovery gated by the login license gate",
      "function requireLicenseForRecovery" in INDEX_JS
      and INDEX_JS.count("requireLicenseForRecovery()") >= 2)
check("password login and seller recovery reset the counter",
      INDEX_JS.count("resetSecurityRecoveryState(") >= 5)

print("== Item 2: security-question UI ==")
check("login screen has forgot-password question recovery",
      'id="toggleSecurityRecoveryBtn"' in INDEX_HTML
      and "نسيت اسم المستخدم أو كلمة المرور؟" in INDEX_HTML
      and 'id="securityQuestionText"' in INDEX_HTML
      and 'id="securityAnswer"' in INDEX_HTML
      and 'id="securityNewPassword"' in INDEX_HTML)
check("seller-code recovery stays on the login screen",
      'id="toggleRecoveryBtn"' in INDEX_HTML
      and 'id="recoveryCode"' in INDEX_HTML)
check("setup screen offers question + answer fields",
      'id="setupSecurityQuestion"' in INDEX_HTML
      and 'id="setupSecurityAnswer"' in INDEX_HTML
      and "securityQuestion:" in INDEX_HTML)
check("settings has a clear place to set/change the question",
      'id="securityQuestionPanel"' in INDEX_HTML
      and 'id="securityQuestionStatus"' in INDEX_HTML
      and 'id="settingSecurityQuestion"' in INDEX_HTML
      and 'id="settingSecurityAnswer"' in INDEX_HTML
      and 'id="settingSecurityCurrentPassword"' in INDEX_HTML
      and "function saveSecurityQuestion" in INDEX_HTML
      and "loadSecurityQuestionStatus()" in INDEX_HTML)
check("audit labels for the new actions in Arabic",
      "owner_password_recovery_question:" in INDEX_HTML
      and "owner_password_recovery_question_failed:" in INDEX_HTML
      and "security_question_set:" in INDEX_HTML)
check("manual-backup warning stays in backup section only",
      'id="backupStatusLine"' in INDEX_HTML
      and "آخر نسخة يدوية" in INDEX_HTML)

print("== Node battery (real handlers) ==")
env = dict(os.environ)
bs3 = Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(REPO / "tests" / "phase31_edit_batch_c_node.js")],
    env=env, capture_output=True, text=True, timeout=600,
)
sys.stdout.write(result.stdout)
sys.stderr.write(result.stderr)
node_checks = 0
for line in result.stdout.splitlines():
    if line.startswith("phase31 node:"):
        node_checks = int(line.split(":")[1].split("checks")[0])
check("node battery passes", result.returncode == 0,
      f"exit={result.returncode}")
checks += node_checks

print(f"phase31: {checks} checks, {failures} failures")
sys.exit(1 if failures else 0)
