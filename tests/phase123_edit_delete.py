#!/usr/bin/env python3
"""المرحلة 123: دفعتا تعديل/حذف المستندات غير المشروطتين
فقط (3 تضييق حارس عكس دفعة المورد + 5 راكبة) — فحوص
نصية للدليل والواجهة ونطاق ما لا يُبنى، ثم بطارية node."""
import json, os, pathlib, re, subprocess
ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = (ROOT / "index.html").read_text(encoding="utf-8")
JS = (ROOT / "index.js").read_text(encoding="utf-8")
PRELOAD = (ROOT / "preload.js").read_text(encoding="utf-8")
GUIDE = (ROOT / "USER_GUIDE.md").read_text(encoding="utf-8")
checks = failures = 0
def check(name, cond, detail=""):
    global checks, failures
    checks += 1
    if not cond:
        failures += 1
        print(f"FAIL: {name} :: {detail}")

# 3) حارس العكس المضيّق في الدليل والخادم
check("3 guide: other-invoice surplus does not block",
      "فاتورة أخرى مسددة بغير الدفعة دي" in GUIDE
      and "دفعة 5,000 على مورد غلط" in GUIDE)
check("3 guide: old blanket guard wording gone",
      "ولو بعد الدفعة مرتجع شراء رُدّ فيه فائض من المورد "
      "فالعكس يُرفض" not in GUIDE)
check("3 server: slice-linked guard present",
      "sliceByPurchase" in JS
      and "مرتبطة بتخصيص هذه الدفعة نفسها" in JS
      and "مستحقًا سالبًا" in JS)
check("3 scope: no supplier payment transfer built",
      "transferSupplierPayment" not in PRELOAD
      and "suppliers:transferPayment" not in JS)

# 5أ) وصفة الدليل وحدودها + سطر حارس الساعة
check("5a guide recipe heading",
      "### تصحيح فاتورة بيع أو مرتجع سُجّلا بالغلط" in GUIDE)
check("5a recipe: full return then resale same terms",
      "مرتجع بيع كاملًا" in GUIDE
      and "بنفس العميل ونفس الخصم ونفس تقسيم الدفع" in GUIDE
      and "600 كاش و400 آجل" in GUIDE)
check("5a recipe: wrong return re-sold",
      "مرتجع بيع نفسه سُجّل بالغلط" in GUIDE)
check("5a limits: price/batch/expiry/partial payments",
      "بسعر بيع اليوم" in GUIDE
      and "تشغيلة أخرى بتكلفة مختلفة" in GUIDE
      and "المنتهي الصلاحية لا يُعاد بيعه" in GUIDE
      and "سدد العميل جزءًا منه بعد الفاتورة" in GUIDE)
check("5a limits: closed shift paper unchanged",
      "ورقة التقفيل الموقعة لا تتغير" in GUIDE)
check("5a clock line names customer payment transfer",
      "ونقل دفعة عميل لعميل آخر" in GUIDE)

# 5ب) ملاحظات الطلب في تدقيق الحذف
check("5b server: request notes in delete audit",
      "status, notes" in JS
      and "الملاحظات «" in JS
      and "بلا ملاحظات" in JS)

# 5ج) الواجهة ترسل اللقطة في المسارين والخادم يلزمها
check("5c UI sends expectedSystemQuantity in both paths",
      HTML.count("expectedSystemQuantity:") == 2
      and "expectedSystemQuantity: Number(batch.quantity)" in HTML
      and "expectedSystemQuantity: "
          "Number(openedLot.strips_remaining)" in HTML)
check("5c server: snapshot mandatory, no silent pass",
      "اللقطة إلزامية خادميًا" in JS
      and "لقطة كمية النظام وقت العدّ" in JS)

# نطاق لاحق: دفعات 1 و2 و4 بُنيت باعتماد لاحق،
# فقناتاها موجودتان الآن بأسمائهما الفعلية.
check("scope: purchase-return reversal channel present",
      "purchases:reverseReturn" in JS
      and "reversePurchaseReturn" in PRELOAD)
check("scope: shift counted correction channel present",
      "reports:correctShiftCounted" in JS
      and "correctShiftCounted" in PRELOAD)
version = json.loads(
    (ROOT / "package.json").read_text(encoding="utf-8"))["version"]
check("scope: version read from package.json (valid semver)",
      re.fullmatch(r"\d+\.\d+\.\d+", version) is not None,
      version)

env = dict(os.environ)
env["TZ"] = "Africa/Cairo"
tmp = ROOT / ".tmp-test"
tmp.mkdir(exist_ok=True)
env["TMPDIR"] = str(tmp)
bs3 = pathlib.Path.home() / "workspace" / "tools" / "bs3" / "node_modules"
if bs3.exists():
    env["NODE_PATH"] = str(bs3) + os.pathsep + env.get("NODE_PATH", "")
result = subprocess.run(
    ["node", str(ROOT / "tests" / "phase123_edit_delete_node.js")],
    cwd=ROOT, env=env, text=True, capture_output=True, timeout=300)
print(result.stdout.strip())
if result.returncode != 0:
    print(result.stderr.strip())
    failures += 1
print(f"phase123 python: {checks - failures}/{checks}")
raise SystemExit(1 if failures else 0)
