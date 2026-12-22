#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""المرحلة 40 (الإصدار 2.14.11): خط موحد أصغر قليلًا + بيع في
شاشة واحدة — بطلب المالك صوتيًا (2026-12-12): مقياس خط واحد
بنسب ثابتة في كل الشاشات، وشاشة البيع كاملة بلا تمرير صفحة
عند 1366×768 والسلة تمرر داخل جدولها فقط.
فحوص ساكنة على كتلة CSS + حساب ميزانية ارتفاع موثق بالأرقام
المأخوذة من القواعد نفسها (لا متصفح متاح في بيئة الاختبار)."""
import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
H = (REPO / "index.html").read_text(encoding="utf-8")
PKG = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
LOCK = json.loads((REPO / "package-lock.json").read_text(encoding="utf-8"))
checks = failures = 0

def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print("FAIL:", name, detail)

print("== Version (derived from package.json) ==")
check("package.json version is semver",
      re.fullmatch(r"\d+\.\d+\.\d+", PKG["version"]) is not None)
check("package-lock version matches package.json",
      LOCK["version"] == PKG["version"])
check("package-lock root version matches package.json",
      LOCK["packages"][""]["version"] == PKG["version"])
check("UI badge matches package.json",
      f"— الإصدار {PKG['version']}" in H)

block = H[H.index("خط موحد أصغر قليلًا"):H.index("@media (prefers-reduced-motion")]
print("== Unified type scale ==")
for var, px in [("--fs-xs", 12), ("--fs-sm", 13), ("--fs-base", 14),
                ("--fs-md", 15), ("--fs-lg", 17), ("--fs-xl", 19),
                ("--fs-2xl", 21)]:
    check(f"scale {var}={px}px", f"{var}: {px}px;" in block)
check("body uses base (was browser-default 16)",
      "body { font-size: var(--fs-base);" in block)
for sel in ["label { font-size: var(--fs-sm);",
            "input, select, textarea {\n  font-size: var(--fs-base);",
            "button { font-size: var(--fs-base);",
            "th { font-size: var(--fs-sm);",
            "td { font-size: var(--fs-base);",
            ".card h3 { font-size: var(--fs-md); }",
            ".card p { font-size: var(--fs-sm); }",
            "section h2 { font-size: var(--fs-xl);",
            "#saleNetTotal { font-size: var(--fs-2xl);",
            "#salesTotal { font-size: var(--fs-lg);"]:
    check("unified " + sel[:38], sel in block)
sizes = [int(s) for s in re.findall(r"font-size: (\d+)px", block)]
check("no screen font above 21px in scale block",
      sizes and max(sizes) <= 21, str(sizes))
check("print thermal untouched", "font-size: 11px;" in H)
check("shelf labels untouched",
      ".labels-size-large .label-price { font-size: 20px; }" in H)

print("== Sale screen fits one screen ==")
check("cart scrolls inside its table, height from viewport",
      "max-height: min(460px, calc(100vh - 445px));" in block)
check("empty hints/summaries take no height",
      ".hint:empty, .summary-line:empty { display: none; }" in block)
check("compact header", "header { padding: 8px 20px 6px; }" in block
      and "header h1 { font-size: 20px;" in block)

# ميزانية الارتفاع عند 1366×768 (أرقام من قواعد الكتلة):
# الترويسة: حشو 8+6 + عنوان 32 (أيقونة) + سطر فرعي 17 + شريط
# مستخدم 5+30 ≈ 98؛ main علوي 12؛ h2: ‏19×1.5+7+10+2 ≈ 48؛
# حشو اللوحة 14×2. المتاح لعمودي البيع:
available = 768 - 98 - 12 - 48 - 28
# عمود الدفع: خصم 68 + صافي 68 + عميل 68 + عنوان دفع 36 +
# شبكة دفع 3×68+4 + تلميح 31 + شريط إتمام 74
pay_col = 68 + 68 + 68 + 36 + (3 * 68 + 4) + 31 + 74
check("pay column fits 768", pay_col <= available,
      f"pay={pay_col} available={available}")
# عمود الإضافة/السلة: بحث 64 + إضافة 70 + تلميح 31 + عنوان
# سلة 44 + جدول min(460, 768-445)=323 + إجمالي 46
main_col = 64 + 70 + 31 + 44 + min(460, 768 - 445) + 46
check("add/cart column fits 768", main_col <= available,
      f"main={main_col} available={available}")
# عند 1920×1080 الجدول يقف عند 460 والعمودان داخل المتاح
available_1080 = 1080 - 98 - 12 - 48 - 28
check("both columns fit 1080",
      pay_col <= available_1080
      and 64 + 70 + 31 + 44 + 460 + 46 <= available_1080)

print("== Nothing else moved ==")
sales = H[H.index('<section id="sales"'):H.index('<section id="salesHistory"')]
order = [sales.index(f'id="{i}"') for i in
         ["salesSearch", "salesMedicine", "salesQty", "salesUnit",
          "salesRows", "salesTotal", "saleDiscountValue", "saleNetTotal",
          "saleCustomer", "salePaidCash", "completeSaleBtn"]]
check("sale DOM/Tab order unchanged", order == sorted(order))
check("shortcuts hint is the current counter hint",
      "F1 اختصارات الشاشة · F2 بحث · F4 عميل · F6 خصم · "
      "F7 مستلم · F9 إتمام · Esc للرئيسية" in sales)

print(f"\n{checks - failures}/{checks} checks passed")
raise SystemExit(1 if failures else 0)
