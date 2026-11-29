"""Builds the browser-only preview (sample data, no server) into ./site-preview.

The preview uses the real pages and the real pricing, date and menu-checking code,
with preview/mock.js standing in for the server. Published on GitHub Pages.
Usage: python3 scripts/build-preview.py
"""
import pathlib, re, shutil

root = pathlib.Path(__file__).resolve().parent.parent
out = root / 'site-preview'
shutil.rmtree(out, ignore_errors=True)
(out / 'config').mkdir(parents=True)

for f in (root / 'public').iterdir():
    shutil.copy(f, out / f.name)
for f in ['booking.js']:
    shutil.copy(root / f, out / f)
for f in (root / 'config').glob('*.js'):
    shutil.copy(f, out / 'config' / f.name)
for f in (root / 'preview').iterdir():
    shutil.copy(f, out / f.name)
controls = (root / 'controls.js').read_text()
(out / 'controls.js').write_text(controls.replace("import { randomUUID } from 'node:crypto';", "const randomUUID = () => crypto.randomUUID();"))

def edit(name, pairs):
    p = out / name
    s = p.read_text()
    for old, new in pairs:
        if old not in s:
            raise SystemExit(f'{name}: expected text not found: {old[:60]}')
        s = s.replace(old, new)
    p.write_text(s)

head = '<meta name="robots" content="noindex">\n  <link rel="stylesheet" href="preview.css">\n  <script type="module" src="mock.js"></script>\n  '
edit('index.html', [
    ('href="/styles.css"', 'href="styles.css"'),
    ('<script src="/app.js" defer></script>', head + '<script type="module" src="app.js"></script>'),
])
edit('admin.html', [
    ('href="/admin.css"', 'href="admin.css"'),
    ('<script src="/admin.js" defer></script>', head + '<script type="module" src="admin.js"></script>'),
    ('<a class="mark" href="/"', '<a class="mark" href="index.html"'),
    ('<a class="btn btn-quiet" id="my-page" href="/" target="_blank" rel="noopener">', '<a class="btn btn-quiet" id="my-page" href="index.html">'),
])
edit('admin.js', [
    ("$('#my-page').href = `/c/${chef.slug}`;", "$('#my-page').href = 'index.html';"),
    ("href: `/c/${c.slug}`, target: '_blank', rel: 'noopener' }", "href: 'index.html' }"),
])
(out / '.nojekyll').write_text('')
print(f'Built {out}')
