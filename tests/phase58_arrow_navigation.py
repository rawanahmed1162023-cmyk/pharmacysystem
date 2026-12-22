"""تنقل الأسهم + Enter (phase58، v2.16.0).

فحوص ثابتة على توصيلات التنقل في index.html: النطاق يشمل
الأقسام خارج <main>، المخفي بالصلاحيات يُتخطى (مرشحون
ظاهرون فقط)، قاعدة خانات النص/الرقم/التاريخ، منع تكرار
Enter، حبس Tab داخل نوافذ التأكيد، Alt+U بمكان المفتاح
الفيزيائي، وتركيز بداية القسم والرئيسية. السلوك الحي
اختُبر بمحاكاة متصفح (أسهم/Enter/بيع كامل/غلطات بشر).
"""
import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
HTML = (REPO / "index.html").read_text(encoding="utf-8")
PKG = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
GUIDE = (REPO / "USER_GUIDE.md").read_text(encoding="utf-8")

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
check("kb handler present", "تنقل الأسهم + Enter (الإصدار 2.16.0" in HTML)
check("scope uses ALL_SECTION_IDS", "for (const id of ALL_SECTION_IDS)" in HTML)
check("candidates visible only", "function kbIsVisible" in HTML
      and "el.disabled" in HTML and "rect.width === 0" in HTML)
check("spatial move scoring", "primary + perpendicular * 3" in HTML)
check("no wrap at edge", "if (!best) return false;" in HTML)
check("text caret edge rule", "atEdge" in HTML
      and "getComputedStyle(active).direction" in HTML)
check("number/date up-down inert",
      "'number', 'date', 'time'" in HTML)
check("select up-down native",
      "tag === 'SELECT'" in HTML)
check("enter repeat blocked",
      "event.key === 'Enter' && event.repeat" in HTML)
check("tab trapped in confirm",
      "exitConfirmOverlay" in HTML and "Tab محبوس" in HTML)
check("enter moves next in inputs", "kbMoveNext" in HTML)
check("existing enter handlers respected",
      "event.defaultPrevented" in HTML)
check("home focus restore", "kbLastHomeButton" in HTML
      and "kbFocusHome" in HTML)
check("section start focus", "kbFocusSectionStart" in HTML)
check("card focus ring", ".grid .card:focus-within" in HTML)
check("alt+u physical code", "event.code === 'KeyU'" in HTML)
check("esc dialog not reopened",
      "event.key !== 'Escape' || event.repeat || event.defaultPrevented"
      in HTML)
check("guide documents arrows", "الأسهم الأربعة تنقّلك" in GUIDE)

print(f"phase58: {checks - failures}/{checks}")
raise SystemExit(1 if failures else 0)
