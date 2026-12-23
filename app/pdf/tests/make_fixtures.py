# SPDX-License-Identifier: AGPL-3.0-or-later
# Образцы для тестов ENS-PDF. Нужны reportlab, qpdf не нужен. Запуск из tests/: python3 make_fixtures.py
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.pdfencrypt import StandardEncryption

pdfmetrics.registerFont(TTFont('C', '/usr/share/fonts/truetype/crosextra/Carlito-Regular.ttf'))

c = canvas.Canvas('fixtures/dogovor.pdf', invariant=1)
for n in range(1, 31):
    c.setPageSize((842, 595) if n == 3 else (595, 842))  # один лист альбомный
    h = c._pagesize[1]
    c.setFont('C', 18)
    c.drawString(72, h - 62, f'Договор поставки, лист {n}')
    c.drawString(72, h - 92, 'Щётка, объём №5' if n == 20 else 'Условия поставки')
    if n == 1:
        c.acroForm.textfield(name='fio', x=72, y=640, width=220, value='Ivanov')
    c.showPage()
c.save()

c = canvas.Canvas('fixtures/parol.pdf', encrypt=StandardEncryption('tajna', strength=128), invariant=1)
c.drawString(72, 760, 'Secret page')
c.save()
