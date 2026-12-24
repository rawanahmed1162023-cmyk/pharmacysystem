"""اختصارات الكاونتر المباشرة + ورقة F1 (phase59، v2.17.0).

فحوص ثابتة على توصيلات index.html: F4/F6/F7 لخانات البيع،
وسائل الدفع Alt+K/V/I/W بمكان المفتاح الفيزيائي مع حماية
تقسيم بدأه الكاشير، Alt+R إعادة طباعة نسخة بس بحارس طباعة
جارية، F1 ورقة اختصارات الشاشة الحالية مع رجوع التركيز
وسكوت أثناء نافذة تأكيد، والاختصار مكتوب على خانته/زراره.
السلوك الحي اختُبر بمحاكاة متصفح (مفاتيح حقيقية/غلطات بشر).
"""
import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
HTML = (REPO / "index.html").read_text(encoding="utf-8")
PKG = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
GUIDE = (REPO / "USER_GUIDE.md").read_text(encoding="utf-8")
REPORT = (REPO / "SYSTEM_REPORT.md").read_text(encoding="utf-8")

checks = 0
failures = 0


def check(name, cond):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print("FAIL:", name)


VERSION = PKG["version"]
check("package version is semver",
      re.fullmatch(r"\d+\.\d+\.\d+", VERSION) is not None)
check("header version matches package.json",
      f"الإصدار {VERSION}" in HTML)
check("report version matches package.json",
      f"**الإصدار:** {VERSION}" in REPORT)
check("f4 f6 f7 fields",
      "'F4', 'F6', 'F7'" in HTML
      and "'saleCustomer'" in HTML
      and "'saleDiscountValue'" in HTML
      and "'saleReceived'" in HTML)
check("f-keys repeat ignored",
      "if (event.repeat) return;" in HTML)
check("payment physical codes",
      "KeyK: 'salePaidCash'" in HTML
      and "KeyV: 'salePaidCard'" in HTML
      and "KeyI: 'salePaidInstapay'" in HTML
      and "KeyW: 'salePaidWallet'" in HTML)
check("payment preserves manual split",
      "if (!paidSplitTouched)" in HTML
      and "function setSalePaymentMethod" in HTML)
check("payment blocked while submitting",
      "submitting) return;" in HTML)
check("alt+r reprint via printLastSale",
      "event.code === 'KeyR'" in HTML
      and "printLastSale();" in HTML)
check("reprint in-flight guard",
      "printLastSaleInFlight" in HTML)
check("reprint silent without sale",
      "if (!window.lastCompletedSaleId || printLastSaleInFlight) return;"
      in HTML)
check("sales shortcuts blocked by dialog",
      "function kbDialogOpen" in HTML
      and "kbDialogOpen() ||" in HTML
      and "'changePasswordPanel'" in HTML)
check("f1 sheet present",
      'id="shortcutsOverlay"' in HTML
      and "function openShortcutsSheet" in HTML
      and "function kbShortcutsFor" in HTML)
check("f1 sales list complete",
      all(k in HTML for k in
          ["'Alt+K'", "'Alt+V'", "'Alt+I'", "'Alt+W'", "'Alt+R'",
           "'F4'", "'F6'", "'F7'"]))
check("f1 silent during confirm dialog",
      "scope.id === 'exitConfirmOverlay'" in HTML
      and "F1 ساكت" in HTML)
check("f1 esc closes and restores focus",
      "kbShortcutsReturnFocus" in HTML
      and "function closeShortcutsSheet" in HTML)
check("esc does not go home under sheet",
      "shortcutsOverlay && !shortcutsOverlay.classList.contains('hidden')"
      in HTML)
check("tab trapped in sheet",
      "scope.id === 'shortcutsOverlay'" in HTML)
check("shortcut written on field/button",
      HTML.count('class="kb-hint"') >= 8
      and "طباعة الفاتورة (Alt+R)" in HTML
      and "إتمام البيع (F9)" in HTML)
check("rejected search-line not added",
      "رصيد" not in HTML.split('id="salesMedicine"')[1][:200])
check("guide documents shortcuts",
      "**F4**" in GUIDE and "**Alt+R**" in GUIDE and "**F1**" in GUIDE)

print(f"phase59: {checks - failures}/{checks}")
raise SystemExit(1 if failures else 0)
