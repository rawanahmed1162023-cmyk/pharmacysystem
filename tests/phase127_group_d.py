#!/usr/bin/env python3
"""المرحلة 127: مجموعة د — تعاقدات/مجدولة/توصيل (نصي) +
ازدحام كاونتر 1-4 (5 ممسوكة) + تفكيك علب 1-5. غير المشروط فقط."""
import os, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = (ROOT / "index.js").read_text(encoding="utf-8")
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
SELLER = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
DBJS = (ROOT / "database.js").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

# تعاقدات 1 نصي فقط
check("contracts limit seller", "لا يدير تعاقدات" in SELLER and "مطالبات التأمين" in SELLER)
check("contracts discovery", "بتشتغل تعاقدات؟" in SELLER)
check("contracts no workaround", "بديلًا" in SELLER and "عميل باسم الشركة" in SELLER)
# مجدولة 1 نصي فقط
check("scheduled limit seller", "لا تسجل المجدولة" in SELLER or "لا يسجل الأدوية المجدولة" in SELLER)
check("scheduled discovery", "يغنيك عن سجلها" in SELLER)
check("scheduled operating limits", "جرد" in SELLER and "مرتجع" in SELLER)
# توصيل 1 نصي فقط
check("delivery disclosure seller", "ما فيهوش إدارة طلبات توصيل" in SELLER)
check("delivery qualification", "كم طلب توصيل" in SELLER)
check("delivery guide recipe", "لو عندك توصيل للبيوت" in GUIDE)
check("delivery recipe deferred", "آجل" in GUIDE and "تم التحصيل" in GUIDE)
check("delivery fridge return rule", "ثلاجة" in GUIDE and "قرار المالك" in GUIDE)
check("delivery qr outside note", "بره البرنامج" in HTML)
check("export readme address warning", "عناوين" in JS and "ملاحظات العملاء" in JS)
# ازدحام 1: تصفير موحد
check("reset clears customer search", "saleCustomerSearch" in HTML.split("function resetSaleForm")[1].split("function cancelCurrentSale")[0])
# ازدحام 2: هوية حالية + طباعة مسماة + تأكيدات
check("current sale identity strip", "saleIdentityStrip" in HTML)
check("print last named", "طباعة آخر فاتورة رقم" in HTML)
check("cancel confirm identity", "saleIdentityText" in HTML)
check("cart state identity to main", "identity" in HTML.split("function reportCartStateToMain")[1].split("}")[0] or "saleIdentityText" in HTML)
check("close dialog identity", "rendererCartIdentity" in JS)
# ازدحام 3: تقفيل مع سلة
check("shift open cart warning", "shiftOpenCartWarning" in HTML)
check("shift close blocks received cash", "guardOpenCartCashBeforeDrawerClose('التقفيل')" in HTML and "أكّد عدم القبض" in HTML)
# ازدحام 4 إفصاح
check("counter disclosure seller", "سلة بيع واحدة" in SELLER)
check("counter training guide", "لا تدمج عميلين" in GUIDE or "ما تدمجش عميلين" in GUIDE)
# تفكيك 1 فرط افتتاحي
check("opening loose server", "openingLooseQuantity" in JS)
check("opening loose column", "opening_loose_quantity" in DBJS)
check("opening loose ui", "purchaseOpeningLoose" in HTML)
# تفكيك 2 مرتجع حي
check("return live decomposition", "returnLiveHint" in HTML or "updateReturnLiveHint" in HTML)
# تفكيك 3 شريط واحد
check("single strip ui hide", "strips_per_box === 1" in HTML or "stripsPerBox === 1" in HTML)
# تفكيك 4 تصليب وحدة
check("unit hardening load fail", "medicinesLoaded ? pendingUnit : 'box'" in HTML)
# تفكيك 5 إفصاح
check("tablet sum guide", "105" in GUIDE and "البرشامات المنفصلة" in GUIDE)
check("unit disclosure seller", "أصناف الفرط" in SELLER)
# ممسوكات
check("held counter 5 no held slot", "heldSale" not in HTML and "خانة معلقة" not in HTML and "تعليق الفاتورة" not in HTML)
check("held delivery 2 no fee field", "deliveryFee" not in HTML and "رسوم توصيل" not in HTML.split("salePaidDeferred")[0][-3000:])
check("held contracts no tables", "insurance_claim" not in DBJS and "contracts" not in DBJS)
check("held scheduled no flag", "is_scheduled" not in DBJS and "scheduled_drug" not in DBJS)
check("no version bump", '"version": "2.19.30"' in (ROOT / "package.json").read_text(encoding="utf-8"))

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase127_group_d_node.js")],
    env=env, capture_output=True, text=True)
print(result.stdout, end="")
if result.stderr:
    print(result.stderr, end="", file=sys.stderr)
print(f"phase127 static checks={checks} failures={failures}")
sys.exit(1 if failures or result.returncode else 0)
