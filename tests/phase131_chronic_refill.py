#!/usr/bin/env python3
"""المرحلة 131: العميل المزمن دفعات 1-4 فقط.

1 تصحيح تلميح بحث الفواتير، 2 تأهيل بائع ووصفة
«عميلك الشهري»، 3 تاريخ أدوية العملاء في تحذير التصدير،
4 إفصاح صلاحية عرض الفواتير. 5-9 ممسوكة صراحة.
"""
import pathlib, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
JS = (ROOT / "index.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
SELLER = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0

def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

# دفعة 1: التلميح والعداد والدليل يقولون حد الاسم الحقيقي
check("hint name inside latest 5000",
      "والبحث باسم العميل أو المبلغ داخل الأحدث دي" in HTML)
check("hint number reaches older",
      "والبحث برقم الفاتورة يوصل لأي فاتورة أقدم" in HTML)
check("hint statement honest 1000",
      "وكشف العميل يعرض أحدث 1000 حركة وديونه المفتوحة بأرقام فواتيرها" in HTML
      and "مهما قدمت" not in HTML)
check("count line number only",
      "'يوصل للأقدم'" in HTML and "الاسم يوصل للأقدم" not in HTML)
check("guide search limit honest",
      "والبحث باسم العميل أو المبلغ داخل الأحدث دي، "
      "والبحث برقم الفاتورة يوصل لأي فاتورة أقدم منها" in GUIDE)
check("false promise gone everywhere",
      "يوصل لأي فاتورة أقدم من كده" not in HTML
      and "يوصل لأي فاتورة أقدم من كده" not in GUIDE)
# الحد نفسه كما هو في الخادم: اسم داخل أحدث 5000، رقم بلا حد
check("server name search capped latest 5000",
      "const rows = db.prepare(sql + ' LIMIT 5000').all(...params)" in JS)
check("server number search by id",
      "where.push('s.id = ?')" in JS)

# دفعة 2: تأهيل البائع ووصفة المستخدم
for phrase in [
    "**العميل المزمن وتكرار الروشتة:** اسأل قبل قبض الثمن",
    "عملاؤك الشهريين المزمنين نسبتهم كام من شغلك؟",
    "متوقع البرنامج يكرر الروشتة أو يفكرك بموعد إعادة الصرف",
    "ما فيهوش تكرار روشتة ولا تذكير بموعد إعادة صرف ولا ملف مزمن",
    "كل شهر الفاتورة بتتدخل يدويًا صنفًا صنفًا بسعر اليوم",
    "مفيش حد آجل تلقائي على العميل",
    "إلا بقبول صريح مكتوب إن الإدخال يدوي كل شهر",
]:
    check("seller: " + phrase[:40], phrase in SELLER)
for phrase in [
    "### عميلك الشهري (روشتة بتتكرر كل شهر)",
    "ما فيهوش تكرار روشتة ولا تذكير بموعد إعادة الصرف ولا حد آجل تلقائي",
    "قائمة روشتته بأصنافها وتركيزها وكمياتها وتاريخ آخر تحديث لها",
    "الملاحظات بتخرج في التصدير الشامل مع بياناته",
    "اختر العميل في شاشة البيع حتى لو هيدفع كاش كله",
    "فاتورة الكاش بلا عميل ما بتظهرش في كشف حد",
    "راجع التركيز والكمية قبل التأكيد",
    "البيع دايمًا بسعر اليوم",
    "خصم الشهر اللي فات أو آجله ما بيتنسخش لوحده",
    "الدفتر تنبيه وصول، مش حجز مخزون",
    "جهّزها كلها آجل بصفر مدفوع عند تأكيد استلام نفس اليوم بس",
    "عند الاستلام سجّل دفعة العميل بالمستلم فعلًا",
    "مرتجعًا كاملًا بفاتورته قبل تقفيل الوردية",
    "يلغي آجل فاتورة التجهيز دي ويرجع أصنافها للمخزون بلا نقد",
    "أي دين سابق يفضل كما هو",
]:
    check("guide: " + phrase[:40], phrase in GUIDE)

# دفعة 3: تاريخ الأدوية في اقرأني وتحذير الشاشة والدليل
check("readme sensitive medicine history",
      "وتاريخ أدوية كل عميل من فواتيره ومرتجعاته" in JS)
check("export confirm medicine history",
      "وتاريخ أدوية كل عميل، وهو تراكمي" in HTML)
check("guide export medicine history",
      "وتاريخ أدوية كل عميل من فواتيره ومرتجعاته" in GUIDE)

# دفعة 4: إفصاح صلاحية العرض، بلا تقييد كود
for phrase in [
    "**صلاحية عرض الفواتير:** سحب «عرض الفواتير» من حساب بيخفي قائمة سجل الفواتير عنه",
    "ولا يمنع فتح فاتورة قديمة برقمها لمن معه إنشاء بيع أو مرتجع",
    "عشان الكاشير يقدر يعمل مرتجع بفاتورته",
    "إعادة طباعة الفاتورة مسجلة في سجل العمليات",
    "قبل ما يبني على سحبها سرية تاريخ",
]:
    check("seller disclosure: " + phrase[:40], phrase in SELLER)
check("getById still create/return/view",
      "['sales:view', 'sales:return', 'sales:create']" in JS)

# 5-9 ممسوكة: لا زر تكرار ولا حد آجل مبني
check("no repeat-sale button built",
      "بيع زي آخر مرة" not in HTML and "بيع زي آخر مرة" not in JS)
check("no credit limit built",
      "حد آجل لكل عميل" not in HTML and "حد آجل لكل عميل" not in JS)

print(f"phase131: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
