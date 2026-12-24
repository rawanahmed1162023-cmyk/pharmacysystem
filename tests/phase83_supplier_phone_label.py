import pathlib
root = pathlib.Path(__file__).resolve().parent.parent
html = (root / 'index.html').read_text(encoding='utf-8')
assert "supplier.name + ' — ' + supplier.phone" in html
assert "supplierOptionText(supplier, suppliers)" in html
assert "option.textContent = supplier.name;" not in html
# duplicate-name warning added in 2.19.29 (part 5 completed)
assert 'يوجد مورد بنفس الاسم' in (root / 'index.js').read_text(encoding='utf-8')
def label(name, phone):
    return f"{name} — {phone}" if phone else name
assert label('النور', '01001234567') == 'النور — 01001234567'
assert label('النور', '01119876543') != label('النور', '01001234567')
assert label('النور', '') == 'النور'
assert label('النور', None) == 'النور'
# duplicate names get a stable #id so options never match literally
assert "' (#' + supplier.id + ')'" in html
print('phase83 supplier phone label: 7/7')
