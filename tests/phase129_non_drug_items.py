#!/usr/bin/env python3
"""المرحلة 129: الأصناف غير الدوائية دفعات 1 و2 فقط.

1 إفصاح وتأهيل توثيقي في دليل البائع، 2 مميز توأم الاسم
بلا باركود برقم الصنف الداخلي في بحث الكاونتر والسلة.
3 بناء «بلا صلاحية» و4 اختبار الرحلة ممسوكتان صراحة.
"""
import pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
SELLER = (ROOT / "SELLER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0

def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

# دفعة 1: سؤال التأهيل والإفصاح واتفاق التركيب
for phrase in [
    "**الأصناف غير الدوائية:** اسأل قبل قبض الثمن",
    "غير الدواء (مستحضرات وأجهزة ومستلزمات) نسبته كام من شغلك؟",
    "وفيه أجهزة بلا تاريخ صلاحية؟",
    "ومحتاج فاتورة ضريبية أو فصل ضريبة قيمة مضافة؟",
    "كل صنف في برشامة بيتسجل بتشغيلة وتاريخ صلاحية زي الدواء",
    "مفيش وضع «بلا صلاحية»",
    "لا يفصل ضريبة قيمة مضافة ولا يصدر فاتورة ضريبية",
    "الربح المعروض قبل أي تسوية ضريبية",
    "الأسعار بتتسجل كما في فاتورة المورد لا صافية من الضريبة",
    "صيدلية شغلها الأساسي غير دوائي أو محتاجة فاتورة ضريبية لا تُباع لها النسخة الحالية",
    "تاريخ صلاحية متفق للأجهزة بلا صلاحية بدل اختراع تاريخ لكل جهاز",
    "الحد الأدنى صفر للأصناف البطيئة",
    "تمييز الاسم المكرر بتركيزه أو عبواته في الاسم نفسه",
    "توأم الاسم بلا باركود يظهر برقم الصنف الداخلي في بحث الكاونتر والسلة",
    "فحص مرتجع المفتوح أو المستعمل بإجراء الصيدلية قبل إعادته للبيع",
    "الرقم التسلسلي للجهاز يُكتب رقم تشغيلة بسطر لكل جهاز",
]:
    check("seller: " + phrase[:40], phrase in SELLER)

# دفعة 2: المميز في بحث الكاونتر والسلة
check("helper exists", "function medicineTwinSuffix(medicine, twinKeys)" in HTML)
check("no-barcode suffix is internal id",
      "' — صنف #' + medicine.id" in HTML)
check("counter search uses helper",
      "medicineTwinSuffix(m, twinKeys)" in HTML)
check("cart uses helper",
      "medicineTwinSuffix(cartMedicine, cartTwinKeys)" in HTML)
check("old barcode-only cart condition gone",
      "cartMedicine && cartMedicine.barcode &&" not in HTML)
# إرجاع كريم: خيار الاستعادة (مختار/معلّق خارج المعروض)
# يحمل المميز نفسه، وتوأم البحث من كل المطابقات لا الخمسين
check("restored current uses helper",
      "currentFresh, medicineTwinKeys(medicines)" in HTML)
check("restored pending uses helper",
      "freshPending, medicineTwinKeys(medicines)" in HTML)
check("search twins from all ranked",
      "const twinKeys = medicineTwinKeys(ranked);" in HTML)

# منطق المميز فعليًا في node: توأم بلا باركود يتميز،
# توأم بباركود يبقى بباركوده، وغير التوأم بلا لاحقة
node_code = r"""
function medicineDisplayKey(m) { return m.key; }
""" + HTML[HTML.index("function medicineTwinKeys"):
            HTML.index("// بحث كلمات إنقاذًا")] + r"""
const twins = [
  {id: 41, key: 'cream', barcode: ''},
  {id: 42, key: 'cream', barcode: null},
  {id: 43, key: 'device', barcode: '6221001'},
  {id: 44, key: 'device', barcode: '6221002'},
  {id: 45, key: 'solo', barcode: ''},
];
const keys = medicineTwinKeys(twins);
const out = twins.map(m => medicineTwinSuffix(m, keys));
console.log(JSON.stringify(out));
if (out[0] !== ' — صنف #41') process.exit(2);
if (out[1] !== ' — صنف #42') process.exit(3);
if (out[0] === out[1]) process.exit(4);
if (out[2] !== ' — باركود 6221001') process.exit(5);
if (out[3] !== ' — باركود 6221002') process.exit(6);
if (out[4] !== '') process.exit(7);
if (medicineTwinSuffix(null, keys) !== '') process.exit(8);
"""
r = subprocess.run(["node", "-e", node_code],
                   capture_output=True, text=True)
check("node twin logic", r.returncode == 0,
      r.stdout + r.stderr)

# دفعة 3 ممسوكة: لا بناء «بلا صلاحية» في الكود
for marker in ["no_expiry", "without_expiry", "بلا صلاحية» مقيد"]:
    check("batch3 held: " + marker, marker not in HTML)

print(f"phase129: {checks - failures}/{checks}")
sys.exit(1 if failures else 0)
