#!/usr/bin/env python3
"""المرحلة 112: دفعة الاختصارات والتنقل (5 دفعات معتمدة من أحمد)."""
import os
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (ROOT / "SYSTEM_REPORT.md").read_text(encoding="utf-8")
checks = failures = 0


def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")


# 1) Enter لا يحفظ مالًا قبل الوسيلة/الاتجاه + حارس repeat
check("1 customer payment Enter navigates amount->method->notes",
      "enterNext('customerPaymentAmount', 'customerPaymentMethod')" in HTML
      and "enterNext('customerPaymentMethod', 'customerPaymentNotes')" in HTML
      and "submitOnEnter('customerPaymentAmount'" not in HTML
      and "submitOnEnter('customerPaymentNotes', recordCustomerPaymentFromForm)" in HTML)
check("1 supplier payment same pattern",
      "enterNext('supplierPaymentAmount', 'supplierPaymentMethod')" in HTML
      and "enterNext('supplierPaymentMethod', 'supplierPaymentNotes')" in HTML
      and "submitOnEnter('supplierPaymentNotes', recordSupplierPaymentFromForm)" in HTML)
check("1 treasury direction->amount->notes, save from notes",
      "enterNext('treasuryDirection', 'treasuryAmount')" in HTML
      and "enterNext('treasuryAmount', 'treasuryNotes')" in HTML
      and "submitOnEnter('treasuryAmount'" not in HTML
      and "submitOnEnter('treasuryNotes', addManualTreasuryTransaction)" in HTML)
check("1 repeat guard in submitOnEnter and enterNext",
      HTML.count("if (event.repeat)") >= 2
      and "event.key === 'Enter' && !event.repeat" in HTML)

# 2) حارس دخول
check("2 login in-flight + repeat guard",
      "let loginInFlight = false;" in HTML
      and "if (loginInFlight)" in HTML
      and "loginInFlight = false;" in HTML)

# 3) لوحة كلمة المرور نافذة حقيقية + تركيز نافذة المصروف
check("3 password panel in kbDialogOpen and kbScope and Tab trap",
      HTML.count("'changePasswordPanel'") >= 4
      and "changePasswordReturnFocus" in HTML)
check("3 expense modal focus in and back",
      "editExpenseReturnFocus" in HTML
      and "titleInput.focus()" in HTML)

# 4) معاينة إيصال الدفعة لا تنجو من التنقل — كل PRINT_SECTION_IDS
print_ids = re.search(
    r"const PRINT_SECTION_IDS = \[(.*?)\];", HTML, re.S).group(1)
print_ids = re.findall(r"'([A-Za-z]+)'", print_ids)
hide_block = HTML.split("معاينة طباعة مفتوحة لا تبقى")[1][:600]
check("4 showSection hide list equals PRINT_SECTION_IDS",
      len(print_ids) == 8
      and all(f"'{pid}'" in hide_block for pid in print_ids),
      str(print_ids))

# 5) تنقل
check("5 F4 focuses customer search not list",
      "'saleCustomerSearch'" in HTML
      and "event.key === 'F4' ? 'saleCustomer'" not in HTML)
check("5 shift card scrolls panel and focuses counted",
      "panel.scrollIntoView({ block: 'start' })" in HTML
      and "counted.focus()" in HTML)
check("5 purchase early Enter navigates, expiry adds",
      "enterNext('batchNumber', 'purchaseQuantity')" in HTML
      and "enterNext('purchaseSellingPrice', 'purchaseExpiry')" in HTML
      and "submitOnEnter('purchaseExpiry', addPurchaseItem)" in HTML
      and "submitOnEnter('batchNumber'" not in HTML)
check("5 F1 sheet honest: login no Esc, select arrow, checkbox",
      "'loginScreen', 'setupScreen', 'activationScreen'" in HTML
      and "سهم فوق/تحت في قائمة منسدلة" in HTML
      and "مسافة في مربع اختيار" in HTML
      and "بحث العميل بالاسم أو التليفون" in HTML)
check("5 no silent swallow during submitting",
      HTML.count("if (submitting) return submittingBusyMessage();") == 7
      and "function submittingBusyMessage()" in HTML)

# حنيكة مقتولة لا تُبنى
check("no killed hanika built",
      "Alt+1" not in HTML
      and "supplierSearch" not in HTML
      and "scannerDetect" not in HTML)

check("guide documents keyboard batch honestly",
      "F4** لبحث العميل بالاسم أو رقم التليفون" in GUIDE
      and "Enter في مبلغ دفعة العميل" in GUIDE)
check("report documents keyboard batch",
      "دفعة الاختصارات والتنقل" in REPORT)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase112_keyboard_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase112 node battery passes", result.returncode == 0)
print(f"phase112: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
