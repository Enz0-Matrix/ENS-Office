# SPDX-License-Identifier: AGPL-3.0-or-later
# Образцы для замеров ENS-PDF. Запуск: python3 make.py <папка>. Нужны reportlab, Pillow, numpy.
import io, sys
import numpy as np
from PIL import Image, ImageDraw
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

out = sys.argv[1]

c = canvas.Canvas(f'{out}/text.pdf', invariant=1)
for n in range(3000):
    c.setFont('Helvetica', 11)
    for i in range(55):
        c.drawString(50, 800 - i * 14, f'Page {n + 1}, line {i}: the quick brown fox jumps over the lazy dog, contract No {n * 100 + i}')
    c.showPage()
c.save()

def scan(n, dpi, color, noise, quality):
    w, h = int(8.27 * dpi), int(11.69 * dpi)
    rng = np.random.default_rng(n)
    base = np.clip(235 + rng.normal(0, noise, (h, w, 3) if color else (h, w)), 0, 255).astype('uint8')
    img = Image.fromarray(base)
    d = ImageDraw.Draw(img)
    for i in range(40):
        d.text((dpi // 2, dpi // 2 + i * dpi // 5), f'Scan page {n + 1} line {i} ' * 3, fill=(20, 20, 20) if color else 20)
    b = io.BytesIO()
    img.save(b, 'JPEG', quality=quality)
    b.seek(0)
    return ImageReader(b)

for name, pages, dpi, color, noise, quality in (('scan', 200, 200, False, 8, 75), ('scanbig', 100, 300, True, 14, 85)):
    c = canvas.Canvas(f'{out}/{name}.pdf', invariant=1)
    for n in range(pages):
        c.drawImage(scan(n, dpi, color, noise, quality), 0, 0, 595, 842)
        c.showPage()
    c.save()
