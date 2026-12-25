#!/usr/bin/env python3
"""المرحلة 122: قراءة الأرقام والوصول — دفعات 1 و2 و3
بصور حازم المصغرة: تخطيط/تكبير، خطر فلوس وقراءتها، راكبة."""
import os, pathlib, re, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

# 1) تخطيط وتكبير
check("1 sale-pay below sticky header with own scroll",
      "top: calc(var(--ph-header-h, 104px) + 8px)" in HTML
      and "max-height: calc(100vh - var(--ph-header-h, 104px) - 16px)"
      in HTML and "overflow-y: auto" in HTML)
check("1 header height measured live",
      "watchHeaderHeight" in HTML and "ResizeObserver" in HTML
      and "--ph-header-h" in HTML)
check("1 dialogs max-height + scroll",
      "#editExpenseModal, #shortcutsBox, #exitConfirmBox" in HTML
      and "max-height: 92vh" in HTML)
check("1 home strip wraps, never clips a number",
      "#home #homeSummaryStrip { flex-wrap: wrap; }" in HTML
      and "white-space: normal" in HTML
      and "flex: 1 1 190px" in HTML)
check("1 amber focus on every header",
      "header button:focus-visible, header a:focus-visible" in HTML
      and "outline: 3px solid #f2b33d" in HTML)

# 2) خطر الفلوس وقراءتها
check("2 no undefined delete class left",
      "className = 'delete'" not in HTML
      and HTML.count("className = 'btn-danger';") >= 6)
check("2 customer payment delete confirm named",
      "customerPaymentDeleteConfirmText(\n            entry, statement.customer.name"
      in HTML and "حذف هذه الدفعة؟" not in HTML)
check("2 supplier reverse confirm named",
      "supplierPaymentReverseConfirmText(\n            entry, selectedSupplierName"
      in HTML)
check("2 medicine/note/request confirms named",
      "سعر بيعه ' + formatMoney(m.selling_price)" in HTML
      and "حذف ملاحظة «" in HTML
      and "request.medicine_name + '» بتاريخ '" in HTML)
check("2 formatMoney matches report formatter logic",
      "function formatMoney(value)" in HTML
      and "نفس منطق formatMoney حرفيًا" in HTML
      and HTML.count("formatMoney(") >= 200)
# أسطح تشغيلية وتأكيدية مغطاة بالاسم
for surface in [
    "'إجمالي الفاتورة: ' + formatMoney(total)",
    "'\\nإجمالي الفاتورة: ' + formatMoney(purchaseTotal)",
    "'الصافي المستحق: ' + formatMoney(net)",
    "formatMoney(Number(value))",  # شريط الرئيسية
    "formatMoney(Number(statement.totals.total_deferred))",
    "formatMoney(Number(statement.totals.total_purchases))",
    "formatMoney(Number(customer.total_deferred))",
    "formatMoney(Number(sale.total))",
]:
    check("2 surface formatted: " + surface[:44], surface in HTML)
# الباقي من toFixed استثناءات مقصودة فقط: قيم خانات
# قابلة للتحرير، بحث، وبناة طباعة حرارية.
remaining = [ln for ln in HTML.splitlines() if ".toFixed(2)" in ln]
allowed = ("net.toFixed(2) : ''", "effective.toFixed(2) : '0'",
           "roundedSellingPrice(medicine.selling_price).toFixed(2) : ''",
           "Number(medicine.purchase_price).toFixed(2) : ''",
           "(Math.max(netCents", "includes(query)",
           "(cents / 100).toFixed(2)",
           "roundedSellingPrice(medicine.selling_price).toFixed(2)",
           "Number(cartLine.sellingPrice).toFixed(2)",
           "freshSelling.toFixed(2)",
           "Number(cartLine.purchasePrice).toFixed(2)")
printable = HTML[HTML.index("function showPrintableInvoice"):
                 HTML.index("async function printLastReturn")]
labels_print = HTML[HTML.index("function printSelectedLabels"):
                    HTML.index("function syncLabelSizeState")]
outside = [ln.strip() for ln in remaining
           if not any(a in ln for a in allowed)
           and ln.strip() not in printable
           and ln.strip() not in labels_print]
check("2 remaining toFixed only inputs/search/thermal",
      outside == [], "; ".join(outside[:5]))

# 3) راكبة
check("3 zoom line in sale shortcuts hint",
      "Ctrl + / Ctrl - / Ctrl 0 تكبير الخط" in HTML)
check("3 tablet hint fixed, not placeholder-only",
      '<p class="hint">اتركه فارغًا = لا بيع بالبرشامة لهذا الدواء.</p>'
      in HTML)
check("3 placeholder/border one degree clearer",
      "input::placeholder, textarea::placeholder { color: #71897c; }"
      in HTML and "border-color: #a9c4b6" in HTML)
check("3 no raw english error.message on display surfaces",
      not re.search(r"alert\('[^']*'\s*\+\s*error\.message", HTML)
      and "message.textContent = error.message" not in HTML
      and HTML.count("friendlyErrorMessage(error)") >= 60)
check("3 done/not-done messages distinguished",
      "watchResultMessages" in HTML and ".msg-ok" in HTML
      and ".msg-err" in HTML and "role', 'alert'" in HTML)
check("3 row status word exists in the row itself",
      "status = 'يوجد منتهي الصلاحية'" in HTML
      and "status = 'قرب انتهاء الصلاحية'" in HTML
      and "status = 'المخزون منخفض'" in HTML
      and "let status = 'طبيعي'" in HTML)
# ما لا يُنفذ: دفعة 4 وزرا هيدر وحنيكة مقتولة
check("scope: no header zoom buttons added",
      'id="zoomInBtn"' not in HTML and 'id="zoomOutBtn"' not in HTML)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase122_readability_access_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
check("phase122 node battery passes", result.returncode == 0)
print(f"phase122: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
