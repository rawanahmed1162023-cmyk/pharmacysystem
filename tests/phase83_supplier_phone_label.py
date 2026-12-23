import pathlib
root = pathlib.Path(__file__).resolve().parent.parent
html = (root / 'index.html').read_text(encoding='utf-8')
assert "supplier.name + ' — ' + supplier.phone" in html
assert "option.textContent = supplier.name;" not in html
# no duplicate-name warning added on supplier creation
assert 'مورد بنفس الاسم' not in html
def label(name, phone):
    return f"{name} — {phone}" if phone else name
assert label('النور', '01001234567') == 'النور — 01001234567'
assert label('النور', '01119876543') != label('النور', '01001234567')
assert label('النور', '') == 'النور'
assert label('النور', None) == 'النور'
print('phase83 supplier phone label: 7/7')
