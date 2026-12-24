#!/usr/bin/env python3
"""المرحلة 118: دفعة آجل العملاء (جولة 2026-12-24 02:27).

دفعات 1 و2 و3 فقط: تمييز المكررين بآخر 4 أرقام لمن بلا
صلاحية عملاء + إعادة جلب الكشف المفتوح، نقل دفعة لعميل
آخر للمالك بسبب وسقف رصيد المستقبِل، سطر تقسيم بيع جزئي
في الكشف شاشة وطباعة وتصحيح وعد الدليل عن المكررين.
الدفعة 4 مؤجلة بقرار أحمد: لا دمج مكررين ولا حد ائتمان
ولا تذكير واتساب.
"""
import os, pathlib, subprocess, sys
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

# دفعة 1: مميّز المكررين خادميًا وواجهة، وكشف يُحدّث.
check("server suffix for duplicates only",
      "customer.phone_suffix" in JS
      and "needs_id_disambiguator" in JS
      and "if (!customer.name_is_duplicate) {\n"
          "        customer.phone_suffix = null;" in JS)
check("sale option label suffix and id",
      "customer.phone_suffix" in HTML
      and "customer.needs_id_disambiguator" in HTML)
check("openCustomers refetches open statement",
      "await showCustomerStatement(selectedCustomerId)" in HTML
      and "يقول 800 بجانب قائمة تقول 1000" in HTML)

# دفعة 2: نقل للمالك فقط بسبب وسقف، وزر ورسالة حارس.
check("transfer handler owner only with cap and audit",
      "customers:transferPayment" in JS
      and "const actor = requireOwner();" in JS
      and "customer_payment_transfer" in JS
      and "النقل لا يتجاوز دين المستقبِل" in JS
      and "transferCustomerPayment" in PRELOAD)
check("transfer button owner only in statement",
      "نقل الدفعة لعميل آخر" in HTML
      and "currentUserInfo.role === 'owner'" in HTML
      and "transferPaymentToAnotherCustomer" in HTML)
check("excess guard message points at transfer",
      "المالك ينقلها لصاحبها من زر «نقل الدفعة لعميل" in JS
      and "صحّح وقتها بحركة جديدة مسجلة" not in GUIDE)

# دفعة 3: تقسيم البيع الجزئي ودليل صادق عن المكررين.
check("statement split fields server and cells",
      "paid_wallet, paid_instapay" in JS
      and "تقسيمها: " in HTML)
check("guide duplicate promise matches behaviour",
      "والسجلان معًا بلا تليفون" in GUIDE
      and "أحد السجلين بلا تليفون" not in GUIDE
      and "آخر 4 أرقام من التليفون لمتشابهي الاسم فقط" in GUIDE)
check("guide documents transfer and split",
      "زر «نقل الدفعة لعميل آخر»" in GUIDE
      and "سطر الفاتورة الجزئية يبين تقسيمها" in GUIDE)

# دفعة 4 المؤجلة لم تُبنَ.
check("batch 4 not built",
      "mergeCustomers" not in JS
      and "credit_limit" not in JS
      and "customers:merge" not in JS)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase118_customer_credit_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase118 node battery passes", result.returncode == 0)
print(f"phase118: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
