#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 25 (الإصدار 2.6.0): ضبط المالك والإسناد — فحوص ساكنة
(المخطط الإضافي shift_closings وعمودا permissions_override
وphone_normalized، قنوات preload، إعدادات التحكم الافتراضية)
+ بطارية Node بالـ Handlers الحقيقية
(phase25_owner_control_node.js): سقف الخصم وحد المرتجعات
وسبب المرتجع، التقفيل المعدود وسجله، تدقيق تغيير السعر،
تجاوزات الصلاحيات، الاستعادة، وضع القراءة، ملخص الرئيسية،
خسائر الصلاحية، تصفية التدقيق، getSaleById وما سبق استرداده.
"""

import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
DATABASE_JS = (REPO / "database.js").read_text(encoding="utf-8")
PRELOAD_JS = (REPO / "preload.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL:", name, detail)


print("== A) Schema additions ==")
check("shift_closings table is created",
      "CREATE TABLE IF NOT EXISTS shift_closings" in DATABASE_JS)
check("users.permissions_override column exists (create + guarded alter)",
      DATABASE_JS.count("permissions_override") >= 2)
check("customers.phone_normalized column + index exist",
      "phone_normalized" in DATABASE_JS
      and "idx_customers_phone_normalized" in DATABASE_JS)
check("user_version stays 1 (no schema-version bump)",
      "SUPPORTED_USER_VERSION = 1" in DATABASE_JS)

print("== B) Control settings ==")
check("discount cap setting registered with default 20",
      "'shift_discount_cap_percent'" in INDEX_JS
      and "shift_discount_cap_percent: '20'" in INDEX_JS)
check("return limit setting registered with default 500",
      "'shift_return_limit'" in INDEX_JS
      and "shift_return_limit: '500'" in INDEX_JS)
check("settings UI exposes both control settings",
      'id="settingShiftDiscountCap"' in INDEX_HTML
      and 'id="settingShiftReturnLimit"' in INDEX_HTML)

print("== C) Handler wiring ==")
for channel in (
    "reports:closeShift", "reports:getShiftClosings",
    "reports:getExpiryLosses", "reports:getHomeSummary",
    "sales:getById", "users:setPermissions",
    "auth:recoverOwnerPassword", "backup:getStatus",
):
    check(f"handler {channel} exists",
          f"ipcMain.handle('{channel}'" in INDEX_JS)
    check(f"preload exposes {channel}",
          channel.split(":")[1] in PRELOAD_JS)

check("treasury:manual joined the shift permissions (و-ك8)",
      "'treasury:manual'" in INDEX_JS)
check("read-only gate guards mutating handlers",
      INDEX_JS.count("assertWritable();") >= 25)
check("generator supports recovery codes",
      "--reset" in (REPO / "tools/license-generator/generate-license.js")
      .read_text(encoding="utf-8"))

print("== D) Node battery (real handlers) ==")
proc = subprocess.run(
    ["node", str(REPO / "tests" / "phase25_owner_control_node.js")],
    capture_output=True, text=True,
    env={"PATH": "/usr/local/bin:/usr/bin:/bin",
         "NODE_PATH": "/tmp/bs3/node_modules"},
)
output = proc.stdout + proc.stderr
match = re.search(r"RESULT checks=(\d+) failures=(\d+)", output)
if not match:
    check("node battery produced a result line", False, output[-500:])
else:
    node_checks, node_failures = int(match.group(1)), int(match.group(2))
    checks += node_checks
    failures += node_failures
    for line in output.splitlines():
        if line.startswith("FAIL:") or line.startswith("DRIVER ERROR"):
            print(line)

print(f"RESULT checks={checks} failures={failures}")
sys.exit(1 if failures else 0)
