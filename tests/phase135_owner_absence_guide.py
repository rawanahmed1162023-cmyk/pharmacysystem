#!/usr/bin/env python3
"""غياب مالك 3 و4 ونصف 7 الأول: وصفة ووعود صادقة وعمر نسخة الطوارئ."""
import pathlib, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
SELLER = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
JS = (ROOT / "index.js").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print("FAIL:", name)

check("absence recipe before/during/return",
      "### المالك غايب أسبوع" in GUIDE
      and "قبل السفر:" in GUIDE and "أثناء الغياب:" in GUIDE
      and "عند الرجوع:" in GUIDE)
check("absence no password sharing",
      "ما تشاركش كلمة مرور المالك مع أي أحد" in GUIDE
      and "اسحب أي صلاحيات إضافية منحتها للغياب" in GUIDE)
check("seller absence qualification",
      "مين بيمشّي الصيدلية وانت غايب؟" in SELLER)
check("closing reason promise corrected",
      "فرق التقفيل يُسجل بسبب مكتوب" not in GUIDE
      and "لا توجد خانة سبب داخل البرنامج" in GUIDE)
check("idle lock not logout seller",
      "يسجل خروج المستخدم تلقائيًا" not in SELLER
      and "يقفل الشاشة تلقائيًا بعد ساعتين" in SELLER
      and "قفل شاشة لا تسجيل خروج" in SELLER)
check("prominent optional removed",
      "والمورد اختياري" not in HTML
      and "المستلم منه كاش (اختياري)" not in HTML
      and "تقدر تسيب خانة المورد فاضية" in HTML
      and "المستلم منه كاش (تقدر تسيبه فاضي)" in HTML)
check("emergency age line",
      "عمر النسخة: آخر نشاط فيها من" in JS
      and "أي شغل اتعمل بعد آخر نشاط ده هيختفي" in JS
      and "ageMs > 2 * 86400000" in JS)
check("licence audit half not built here",
      "تفاصيل تفعيل الترخيص" not in GUIDE)
print(f"phase135: {checks-failures}/{checks}")
sys.exit(1 if failures else 0)
