#!/usr/bin/env python3
"""المرحلة 107 (داخل 2.19.28): دفعة طلبات العملاء 2327.

سلوك الخادم والرحلة المتصلة في phase107_..._node.js؛ هنا
فحوص نصية على توصيلات الواجهة والدليل والمقتولات التي لم
تُنفذ (لا حجز، لا ربط إلزامي بفاتورة، لا جدول تسليمات،
لا هاتف صارم).
"""
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


def segment(src, start, end):
    return src[src.index(start):src.index(end, src.index(start))]


# ===== 1 صدق الندرة =====
check("cumulative FIFO queue server-side",
      "function customerRequestQueue" in JS
      and "remaining_units" in JS
      and "coverage_state" in JS)
check("pending oldest first in list SQL",
      "CASE WHEN cr.status = 'pending'" in JS
      and "cr.created_at END ASC" in JS)
check("server badge counts channel wired",
      "requests:counts" in JS and "getCustomerRequestCounts" in PRELOAD
      and "api.getCustomerRequestCounts()" in HTML)
check("badge/shift no longer count capped list",
      "pending.length > 0\n        ? '📝 طلبات معلّقة" not in HTML
      and "وصل ومستني التسليم" not in HTML)
check("purchase alert arrived/total/covered/waiting UI",
      "group.arrived_quantity" in HTML
      and "group.total_requested" in HTML
      and "group.covered_count" in HTML
      and "group.waiting_count" in HTML)
check("archived/zero-price never available UI",
      "unavailable_reason === 'archived'" in HTML
      and "unavailable_reason === 'zero_price'" in HTML
      and "لا يُباع حتى يُسعَّر" in HTML)
check("archived add refused server-side",
      "الدواء مؤرشف ولا يمكن تسجيل طلب عميل عليه" in JS)

# ===== 2 إغلاق تسليم صادق =====
check("delivered quantity prompt with no-sale text",
      "الإغلاق لا يبيع ولا ينقص مخزونًا" in HTML
      and "deliveredQuantity" in HTML)
check("partial remainder pending server-side",
      "remainingQuantity" in JS and "سُلّم " in JS
      and "وباقي " in JS)
check("reopen cancelled and fulfilled UI",
      "request.status !== 'pending'" in HTML
      and "إعادة فتح (أُغلق بالغلط)" in HTML)
check("guide close after receipt only, sale first",
      "الإغلاق بعد الاستلام" in GUIDE
      and "بعد الاتصال بالعميل أو استلامه" not in GUIDE
      and "الإغلاق لا يبيع ولا ينقص مخزونًا" in GUIDE)
check("optional sell-now shortcut",
      "بيع دلوقتي" in HTML)

# ===== 3 الاسم الحر والهاتف =====
check("free-name warning before save + match suggestion",
      "الاسم الحر «" in HTML and "صنف مطابق في الكتالوج" in HTML)
check("link later button + channel + audit",
      "ربط بصنف" in HTML and "requests:link" in JS
      and "customer_request_link" in JS
      and "linkCustomerRequest" in PRELOAD)
check("edit phone/quantity channel + old/new audit",
      "requests:update" in JS and "customer_request_update" in JS
      and "تعديل الرقم/الكمية" in HTML)
check("delete audit phone+quantity",
      "الهاتف «' + (request.phone" in JS)
check("no-phone warning, not mandatory",
      "من غير رقم مش هتعرف تكلّمه" in HTML)

# ===== 4 سد تسرب الصلاحية =====
alert_fn = segment(JS, "function pendingRequestAlerts",
                   "ipcMain.handle('purchases:complete'")
check("alert details gated by requests:view in data",
      "details_hidden" in alert_fn
      and "canSeeRequesters ? info.requesters : []" in alert_fn
      and "hasPermission(purchaseActor, 'requests:view')" in JS)

# ===== 5 ركوب صادق =====
check("normalized request search server-side",
      "normalizeDirectoryName(row.customer_name)" in JS)
check("picker search + stock shown",
      'id="requestMedicineSearch"' in HTML
      and "renderRequestMedicineOptions" in HTML
      and "(متاح '" in HTML)
check("truncation notice at cap 500",
      "total_matching" in JS and "ضيّق البحث" in HTML)

# ===== مقتولات لم تُبنَ =====
check("no stock reservation built",
      "reserved_quantity" not in JS
      and "حجز مخزون" in GUIDE)  # الدليل ينفيه صراحة
check("no deliveries table / mandatory invoice link",
      "customer_request_deliveries" not in JS
      and "sale_id" not in segment(
          JS, "ipcMain.handle('requests:setStatus'",
          "ipcMain.handle('requests:delete'"))
check("no strict phone format",
      "صيغة رقم التليفون" not in JS)

bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
env = dict(os.environ)
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" /
                 "phase107_customer_requests_node.js")],
    capture_output=True, text=True, env=env)
sys.stdout.write(result.stdout)
sys.stderr.write(result.stderr)
check("phase107 node battery passes", result.returncode == 0)
print(f"phase107: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
