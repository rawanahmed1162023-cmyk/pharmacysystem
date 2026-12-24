#!/usr/bin/env python3
"""المرحلة 77 (2.19.8): علم التأكيد خارج هوية المحاولة.

فحوص ثابتة + بطارية Node على المعالجات الحقيقية: بيع تحت
التكلفة 950 وفاتورة شراء مكررة 300 لا يتكرران عند إعادة
الإدخال بعد قطع، بأرقام مستقلة.
"""
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
INDEX_JS = (ROOT / "index.js").read_text(encoding="utf-8")
INDEX_HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PACKAGE = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
LOCK = (ROOT / "package-lock.json").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, condition, detail=""):
    global checks, failures
    checks += 1
    if not condition:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


VERSION = PACKAGE["version"]
check("current version consistent across surfaces",
      LOCK.count(f'"version": "{VERSION}"') == 2
      and f"الإصدار {VERSION}" in INDEX_HTML
      and f"**الإصدار:** {VERSION}" in REPORT)

check("server strips confirmation fields from fingerprint",
      "ATTEMPT_CONFIRMATION_FIELDS" in INDEX_JS
      and "'confirmBelowCost'" in INDEX_JS
      and "'confirmDuplicateInvoice'" in INDEX_JS
      and "stripAttemptConfirmationFields(copy)" in INDEX_JS)
check("legacy flagged fingerprints normalized",
      "copy.payload = canonicalAttemptPayload" in INDEX_JS
      and "function canonicalAttemptPayload" in INDEX_JS)
check("UI identity strips confirmation fields",
      "function attemptIdentityPayload" in INDEX_HTML
      and "delete copy.confirmBelowCost" in INDEX_HTML
      and "delete copy.confirmDuplicateInvoice" in INDEX_HTML)
check("sale confirm retry does not clear durable key",
      "payload.confirmBelowCost = true;\n"
      "        clearDurableAttemptKey('sale')" not in INDEX_HTML)
# 2.19.28 دفعة انقطاع الكهرباء 1: التعميم لكل العمليات
check("pending key tried first for every durable kind",
      "مفتاح معلّق لأي عملية دائمة" in INDEX_HTML
      and "kind === 'sale' || kind === 'purchase'" not in INDEX_HTML)
check("mismatch clears pending key in sale and purchase",
      INDEX_HTML.count("مستخدم لطلب مختلف") >= 2
      and "clearDurableAttemptKey('sale')" in INDEX_HTML
      and "clearDurableAttemptKey('purchase')" in INDEX_HTML)
# الجزآن 2 و3 لم يُنفذا في هذه المرحلة: لا ادعاء في التقرير
check("report scopes 2.19.8 to part 1 only",
      "## إصلاحات 2.19.8 (علم التأكيد خارج هوية المحاولة)"
      in REPORT)

env = dict(os.environ)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" /
                 "phase77_confirm_attempt_identity_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=180,
)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase77 node battery passes", result.returncode == 0)

print(f"phase77: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
