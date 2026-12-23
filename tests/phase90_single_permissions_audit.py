#!/usr/bin/env python3
"""المرحلة 90 (2.19.22): الصلاحيات المفردة أبوابها تكمل
(مرتجع بيع وحده يرى الفواتير، إضافة مصروف وحدها تحفظ
بلا تنبيه فشل، حذف طلبات وحده بلا أزرار مرفوضة) وسجل
العمليات بتسميات عربية وزر «عرض المزيد» بإزاحة.
"""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
INDEX = (ROOT / "index.js").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
LOCK = (ROOT / "package-lock.json").read_text(encoding="utf-8")

checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


VERSION = PACKAGE["version"]
check("version consistent",
      VERSION >= "2.19.22"
      and LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in HTML
      and f"**الإصدار:** {VERSION}" in REPORT
      and "## إصلاحات 2.19.22" in REPORT)
check("sales list opens for return-only",
      "requireAnyPermission(['sales:view', 'sales:return']);"
      in INDEX)
check("audit offset validated server-side",
      "إزاحة سجل العمليات غير صحيحة" in INDEX
      and INDEX.count("LIMIT ? OFFSET ?") == 2)
check("expense save does not reload list without view",
      "if (hasPerm('expenses:view') ||" in HTML
      and "['expenseListPanel', "
          "['expenses:view', 'expenses:manage']]" in HTML
      and 'id="expenseListPanel"' in HTML)
check("request fulfill/cancel gated by requests:view",
      "request.status === 'pending' &&\n"
      "          hasPerm('requests:view')" in HTML)
check("audit labels Arabic in UI",
      "sale_below_cost: 'بيع أقل من التكلفة بموافقة المالك'"
      in HTML
      and "entry.action_label || auditActionLabel(entry.action)"
      in HTML
      and "entry.entity_label || entry.entity" in HTML)
check("audit double-click and filter-change guarded",
      "if (auditLoading)" in HTML
      and "moreBtn.disabled = true" in HTML
      and "filterKey !== auditFilterKey" in HTML)
check("audit show-more wired",
      'id="auditMoreBtn"' in HTML
      and "عرض المزيد" in HTML
      and "offset: append ? auditShownCount : 0" in HTML
      and "loadAudit(true)" in HTML
      and "loadAudit(false)" in HTML)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace/tools/bs3/node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3)
result = subprocess.run(
    ["node",
     str(ROOT / "tests/phase90_single_permissions_audit_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True,
    timeout=180)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase90 node battery passes", result.returncode == 0)
print(f"phase90: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
