"""المرحلة 55 (2.14.13): طباعة كشف حساب العميل A4.

زر طباعة من لوحة الكشف، قسم طباعة A4 بترويسة الصيدلية،
والبناء من كائن الكشف المعروض نفسه بعد إعادة جلبه،
فتطابق الورقة الشاشة رقمًا برقم (يتحقق منها node).
"""
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
HTML = (REPO / "index.html").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, cond):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print("FAIL:", name)


# زر الطباعة داخل لوحة كشف العميل نفسها.
panel_start = HTML.index('id="customerStatementPanel"')
panel = HTML[panel_start:panel_start + 4000]
check("print button in statement panel",
      'id="printCustomerStatementBtn"' in panel
      and "printCustomerStatement()" in panel
      and "طباعة كشف الحساب A4" in panel)

# قسم الطباعة: ترويسة صيدلية + عميل + تاريخ طباعة + جداول.
for needle in [
    'id="customerStatementPrint"',
    'id="printStatementCustomer"',
    'id="printStatementDate"',
    'id="printStatementTotalDeferred"',
    'id="printStatementTotalPaid"',
    'id="printStatementReturnCredits"',
    'id="printStatementBalance"',
    'id="printStatementOpenDebtRows"',
    'id="printStatementRows"',
    "كشف حساب عميل",
    "تاريخ الطباعة:",
    "الرصيد بعدها",
]:
    check("print section has " + needle, needle in HTML)

section_start = HTML.index('id="customerStatementPrint"')
section = HTML[section_start:section_start + 4000]
check("pharmacy header in print section",
      "data-print-name" in section
      and "data-print-address" in section
      and "data-print-phone" in section)
check("A4 print button in section",
      "printDocument('a4')" in section)
check("no thermal option for statement",
      "printDocument('thermal')" not in section)

# القسم مسجل في أقسام الطباعة وCSS الطباعة.
check("registered print section",
      "'customerStatementPrint'" in HTML.split(
          "const PRINT_SECTION_IDS")[1].split(";")[0])
check("print CSS removes non-print layout (no blank pages)",
      "body > *:not(#invoicePrint)" in HTML
      and ":not(#customerStatementPrint)" in HTML
      and "display: none !important" in HTML
      and "visibility: hidden" not in HTML)

# إعادة جلب الكشف قبل الطباعة وبناء النموذج منه.
fn_start = HTML.index("async function printCustomerStatement()")
fn = HTML[fn_start:HTML.index(
    "async function recordCustomerPaymentFromForm", fn_start)]
check("refetch before print",
      "await showCustomerStatement(selectedCustomerId)" in fn)
check("model from displayed statement",
      "buildCustomerStatementPrintModel(\n    lastCustomerStatement" in fn)
check("pharmacy name from settings",
      "appSettings.pharmacy_name" in fn)
check("print date stamped",
      "formatLocalDateTime(new Date().toISOString())" in fn)

# الشاشة والمطبوعة من دالتي خلايا مشتركتين.
check("screen uses shared entry cells",
      "customerStatementEntryCells(entry)" in HTML)
check("screen uses shared open-debt cells",
      "customerStatementOpenDebtCells(debt)" in HTML)
check("logout clears statement",
      "lastCustomerStatement = null;" in HTML)

result = subprocess.run(
    ["node", str(REPO / "tests" /
                 "phase55_customer_statement_print_node.js")],
    capture_output=True, text=True,
)
print(result.stdout, end="")
if result.returncode != 0:
    print(result.stderr, file=sys.stderr)
check("node battery", result.returncode == 0)

print(f"phase55: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
