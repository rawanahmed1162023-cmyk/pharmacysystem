#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
المرحلة 23 (الإصدار 2.4.1): النسخة الاحتياطية التلقائية الدورية
كل 12 ساعة أثناء التشغيل — بطلب المالك 2026-12-08.

فحوص ساكنة (ثابت الفاصل والمؤقّت المرساة ببدء التشغيل، إلغاؤه
في مسار الإغلاق، حارس القاعدة المغلقة، صياغة التدقيق، الاحتفاظ
بآخر 14، والإصدار 2.4.1) + بطارية Node بدوال الإنتاج الحقيقية
(phase23_interval_backup_node.js): إطلاقان دوريان = ملفان
مستقلان سليمان، تقليم 14، ثبات سلوك الفتح والإغلاق، وصمت
الإطلاق بعد إغلاق القاعدة.

قرار المالك التصميمي: الفاصل يُقاس بزمن تشغيل البرنامج من لحظة
فتحه (مؤقّت يبدأ مع بدء التشغيل)، لا بساعات الحائط — صيدلية
09:00–02:00 تأخذ نسخ 09:00 و~21:00 و02:00، ومن يعمل أقل من
12 ساعة تكفيه نسختا الفتح والإغلاق، ولا شيء يُجدوَل والبرنامج
مغلق.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent

INDEX_JS = (REPO / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (REPO / "index.html").read_text(encoding="utf-8")
USER_GUIDE = (REPO / "USER_GUIDE.md").read_text(encoding="utf-8")
PACKAGE_JSON = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
PACKAGE_LOCK = json.loads((REPO / "package-lock.json").read_text(encoding="utf-8"))
# الإصدار يُشتق من package.json ويُتحقق من اتساق badge/lock، لا يُثبَّت برقم تاريخي
VERSION = PACKAGE_JSON["version"]

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print("FAIL: " + name + ((" :: " + str(detail)[:220]) if detail else ""))


print("== A) Timer: 12h interval anchored to app startup (elapsed, not wall clock) ==")
check("interval is a named constant of 12 hours",
      "const AUTO_BACKUP_INTERVAL_MS = 12 * 60 * 60 * 1000" in INDEX_JS)

startup_idx = INDEX_JS.index("runAutoBackup('startup');")
quit_idx = INDEX_JS.index("app.on('before-quit'", startup_idx)
timer_region = INDEX_JS[startup_idx:quit_idx]
check("timer is registered in the startup sequence, right after the startup backup",
      "setInterval(" in timer_region and "AUTO_BACKUP_INTERVAL_MS" in timer_region)
check("timer fires the interval backup reason",
      "runAutoBackup('interval')" in timer_region)
check("anchoring is elapsed time from startup: no wall-clock scheduling in the timer block",
      "getHours" not in timer_region and "setHours" not in timer_region
      and "getMinutes" not in timer_region and "cron" not in timer_region.lower())
check("timer is unref'd so it never keeps the process alive on its own",
      "autoBackupTimer.unref()" in INDEX_JS)
check("timer is cleared in the quit path before any early return",
      "clearInterval(autoBackupTimer)" in INDEX_JS
      and INDEX_JS.index("clearInterval(autoBackupTimer)")
      < INDEX_JS.index("quitInProgress) {", quit_idx))

print("== B) runAutoBackup: interval semantics ==")
auto_fn = INDEX_JS.split("async function runAutoBackup")[1].split("function prunePreRestoreBackups")[0]
check("a closed (or missing) DB makes any auto backup a silent no-op",
      "if (!db || dbClosed)" in auto_fn)
check("interval does not take the startup early-return branch",
      "reason === 'startup' && todaysFiles.length > 0" in auto_fn)
check("interval does not take the shutdown delete-today branch",
      "reason === 'shutdown'" in auto_fn)
check("the final backup name is made unique second-by-second (no overwrite of an existing backup)",
      "while (fs.existsSync(destPath))" in auto_fn and "stampDate.getTime() + 1000" in auto_fn)
check("the temp name carries the reason so concurrent backups never share one temp file",
      "destPath + '.' + reason + '.tmp'" in auto_fn)
# الآلية الجديدة (دفعة الأداء): الفحص الكامل نفسه عبر
# inspectBackupFile المنتظَرة (عملية منفصلة، ورجوعها عند
# تعذر الوليدة للفحص المتزامن نفسه) لا inspectDatabaseFile
# المباشرة؛ الترتيب ملزم: كتابة مؤقتة ثم فحص منتظَر ثم
# إعادة تسمية ذرية ثم تقليم — لا نجاح قبل نتيجة الفحص.
check("interval backups reuse the safe write path (temp -> awaited verify -> atomic rename -> prune)",
      "await db.backup(tmpPath)" in auto_fn
      and "await inspectBackupFile(tmpPath)" in auto_fn
      and "inspectDatabaseFile(tmpPath)" not in auto_fn
      and "fs.renameSync(tmpPath, destPath)" in auto_fn
      and "pruneAutoBackups(dir)" in auto_fn
      and auto_fn.index("await db.backup(tmpPath)")
      < auto_fn.index("await inspectBackupFile(tmpPath)")
      < auto_fn.index("fs.renameSync(tmpPath, destPath)")
      < auto_fn.index("pruneAutoBackups(dir)"))
check("audit wording for the interval trigger exists",
      "دورية كل 12 ساعة" in auto_fn and "reason === 'interval'" in auto_fn)

print("== C) Retention, version, docs ==")
check("auto backups are pruned to the newest 14", "files.slice(14)" in INDEX_JS)
check("no stale keep-7 pruning remains", "files.slice(7)" not in INDEX_JS)
check("package-lock version matches package.json", PACKAGE_LOCK["version"] == VERSION and PACKAGE_LOCK["packages"][""]["version"] == VERSION)
check("UI version badge matches package.json version", f"— الإصدار {VERSION}" in INDEX_HTML)
check("backup UI text states the 12h backups and the keep-14 retention",
      "كل 12 ساعة" in INDEX_HTML
      and "آخر 14 نسخة" in INDEX_HTML)
check("user guide states the keep-14 retention", "آخر 14" in USER_GUIDE)

print("== D) Node battery (real production functions) ==")
# مجلد مؤقت داخل المشروع كما في phase110: /tmp على هذه
# الآلة tmpfs صغير يمتلئ فيسقط السائق ENOSPC قبل أي فحص.
_tmp = REPO / ".tmp-test"
_tmp.mkdir(exist_ok=True)
proc = subprocess.run(
    ["node", str(REPO / "tests" / "phase23_interval_backup_node.js")],
    capture_output=True, text=True,
    env={"PATH": "/usr/local/bin:/usr/bin:/bin",
         "NODE_PATH": "/tmp/bs3/node_modules",
         "TMPDIR": str(_tmp)},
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
