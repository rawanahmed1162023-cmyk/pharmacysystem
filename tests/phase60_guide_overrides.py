"""قائمة ابدأ هنا + منع غلطة البشر (phase60، v2.18.0).

فحوص ثابتة على التوصيلات: خطوات القائمة السبع من بيانات
النظام خادميًا واختفاؤها عند الاكتمال وإخفاؤها والرجوع من
التدريب، تنبيه كمية شاذة، علامة قرب انتهاء، حد خصم شيفت
افتراضي 5٪ خادميًا، تنبيه خصم مالك فوق 25٪ قابل للتعديل،
وتسجيل التجاوزات في سجل المراجعة. السلوك الخادمي في
phase60_guide_overrides_node.js والحي بمحاكاة متصفح.
"""
import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
HTML = (REPO / "index.html").read_text(encoding="utf-8")
JS = (REPO / "index.js").read_text(encoding="utf-8")
PRELOAD = (REPO / "preload.js").read_text(encoding="utf-8")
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
check("guide title", "<h3>ابدأ هنا</h3>" in HTML)
check("guide seven steps", all(t in HTML for t in [
    "اسم الصيدلية", "استيراد دليل الأدوية", "أول أصناف برصيدها",
    "فاتورة تدريبية وتجربة الطابعة والباركود", "حسابات الشيفت",
    "نسخة احتياطية على فلاشة", "سؤال الأمان"]))
check("guide server status", "guide:getStatus" in JS
      and "getGuideStatus" in PRELOAD)
check("guide owner only", "guide:getStatus" in JS and "requireOwner();" in JS)
check("guide auto-hide complete",
      "steps.every(step => step.done)" in HTML)
check("guide hide and reopen from training",
      "إخفاء القائمة" in HTML and "reopenFirstRunGuide" in HTML
      and "قائمة ابدأ هنا" in HTML)
check("guide steps open screens", all(k in HTML for k in [
    "openInventory()", "enterTrainingMode()", "openUsers()",
    "openBackup()", "openSettings()"]))
check("no optional label in guide",
      "اختياري" not in HTML.split('id="firstRunGuide"')[1][:400])
check("abnormal quantity threshold",
      "function saleQuantityIsAbnormal" in HTML and "boxes >= 50" in HTML)
check("abnormal confirm text",
      "أكبر بكتير من المعتاد، متأكد؟" in HTML)
check("abnormal on add and cart edit",
      HTML.count("confirmAbnormalQuantity(medicine") >= 2)
check("near expiry badge", "near-expiry-badge" in HTML
      and "قرب ينتهي" in HTML and "expiryAlertDays()" in HTML)
check("shift cap default 5 server",
      "shift_discount_cap_percent: '5'" in JS
      and "cap <= 100 ? cap : 5" in JS)
check("shift cap default 5 ui",
      "shift_discount_cap_percent: '5'" in HTML
      and 'placeholder="5"' in HTML)
check("owner warn setting",
      "owner_discount_warn_percent: '25'" in JS
      and "settingOwnerDiscountWarn" in HTML)
check("owner warn confirm",
      "confirmedOverrides" not in HTML and "discountPercent > warnPercent" in HTML)
check("override audit server",
      "audit:logOverride" in JS and "sale_override_quantity" in JS
      and "sale_override_discount" in JS)
check("override labels ui",
      "تأكيد كمية شاذة في البيع" in HTML
      and "تأكيد خصم مالك كبير" in HTML)
check("rejected barcode mismatch not added",
      "باركود مختلف" not in HTML)
check("guide documents batch",
      "ابدأ هنا" in GUIDE and "50 علبة" in GUIDE and "5٪" in GUIDE)

print(f"phase60: {checks - failures}/{checks}")
raise SystemExit(1 if failures else 0)
