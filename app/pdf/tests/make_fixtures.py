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

# Для действий с листами: подписанные листы A, B, C; на B поле с «секретом», на него же ссылка с листа A и закладка.
c = canvas.Canvas('fixtures/listy.pdf', invariant=1, pageCompression=0)
for letter in 'ABC':
    c.setFont('Helvetica', 24)
    c.drawString(72, 760, 'PAGE-' + letter)
    if letter == 'A':
        c.linkAbsolute('to B', 'b', (72, 700, 200, 720))
    if letter == 'B':
        c.bookmarkPage('b')
        c.addOutlineEntry('B', 'b')
        c.acroForm.textfield(name='s', x=72, y=600, value='FIELDSECRET')
    c.showPage()
c.save()

# Объекты: две строки (первая из двух кусков), картинка; второй лист повёрнут.
from PIL import Image
from reportlab.lib.utils import ImageReader
red = ImageReader(Image.new('RGB', (20, 20), (220, 30, 30)))
c = canvas.Canvas('fixtures/obekty.pdf', invariant=1, pageCompression=0)
for n in (1, 2):
    if n == 2:
        c.setPageRotation(90)
    c.setFont('Helvetica', 24)
    c.drawString(72, 760, 'SECRET')
    c.drawString(72 + 100, 760, 'LINE')
    c.drawString(72, 660, 'STAY-HERE')
    c.drawImage(red, 300, 300, 100, 100)
    c.showPage()
c.save()

# Сложная страница: вложенный блок наследует стиль страницы, и перезапись меняет его вид.
c = canvas.Canvas('fixtures/slozhnyj.pdf', invariant=1)
c.beginForm('f')
c.setFont('Helvetica', 40)
c.drawString(0, 0, 'INSIDE FORM')
c.endForm()
c.setFont('Helvetica', 24)
c.drawString(72, 760, 'REMOVE-ME')
t = c.beginText(72, 600)
t.setFont('Helvetica', 24)
t.setTextRenderMode(1)
t.textOut('outline')
c.drawText(t)
c.saveState()
c.translate(100, 300)
c.doForm('f')
c.restoreState()
c.showPage()
c.save()

# Правка текста: подмножество Carlito (только набранные буквы), строка из трёх кусков с жирным посередине.
pdfmetrics.registerFont(TTFont('CB', '/usr/share/fonts/truetype/crosextra/Carlito-Bold.ttf'))
c = canvas.Canvas('fixtures/tekst.pdf', invariant=1)
c.setFont('C', 24)
c.drawString(72, 760, 'Договор поставки 15')
c.drawString(72, 660, 'Сумма: ')
x = 72 + c.stringWidth('Сумма: ')
c.setFont('CB', 24)
c.drawString(x, 660, '100')
x += c.stringWidth('100', 'CB', 24)
c.setFont('C', 24)
c.drawString(x, 660, ' рублей')
c.showPage()
c.save()

# Область: секрет, соседняя строка, картинка и синяя фигура.
c = canvas.Canvas('fixtures/oblast.pdf', invariant=1, pageCompression=0)
c.setFont('Helvetica', 24)
c.drawString(72, 760, 'SECRETWORD')
c.drawString(330, 760, 'KEEPWORD')
c.drawImage(red, 72, 500, 100, 100)
c.setFillColorRGB(0, 0, 1)
c.rect(330, 500, 100, 100, fill=1, stroke=0)
c.showPage()
c.save()

c = canvas.Canvas('fixtures/parol.pdf', encrypt=StandardEncryption('tajna', strength=128), invariant=1)
c.drawString(72, 760, 'Secret page')
c.save()

# Анкета с полями форм всех видов (заполнение полей).
c = canvas.Canvas('fixtures/anketa.pdf', invariant=1)
c.setFont('C', 14)
c.drawString(72, 800, 'Анкета')
f = c.acroForm
f.textfield(name='fio', x=72, y=700, width=300, height=22)
f.textfield(name='memo', x=72, y=600, width=300, height=80, fieldFlags='multiline')
f.checkbox(name='ok', x=72, y=560, size=16)
f.radio(name='sex', value='m', x=72, y=520, size=16)
f.radio(name='sex', value='f', x=120, y=520, size=16)
f.choice(name='city', value='Moskva', options=['Moskva', 'Kazan', 'Perm'], x=72, y=470, width=120, height=20)
f.listbox(name='lst', value='a', options=['a', 'b', 'c'], x=72, y=390, width=120, height=60)
c.showPage()
c.save()

# Скан для распознавания: два листа-картинки (второй положен боком и повёрнут обратно /Rotate) и лист с текстом.
from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.utils import ImageReader

def scan_image(lines):
    img = Image.new('L', (1654, 2339), 255)
    d = ImageDraw.Draw(img)
    font = ImageFont.truetype('../public/fonts/LiberationSerif-Regular.ttf', 44)
    for i, t in enumerate(lines):
        d.text((150, 180 + i * 90), t, font=font, fill=0)
    return img

first = scan_image(['Договор поставки оборудования', 'Поставщик обязуется передать товар.'])
second = scan_image(['Приложение: спецификация насосов']).transpose(Image.Transpose.ROTATE_90)
c = canvas.Canvas('fixtures/skan.pdf', invariant=1)
c.setPageSize((595, 842))
c.drawImage(ImageReader(first), 0, 0, 595, 842)
c.showPage()
c.setPageSize((842, 595))
c.setPageRotation(90)
c.drawImage(ImageReader(second), 0, 0, 842, 595)
c.showPage()
c.setPageSize((595, 842))
c.setPageRotation(0)
c.setFont('Helvetica', 14)
c.drawString(72, 760, 'This page already has a real text layer, nothing to recognize here.')
c.showPage()
c.save()

# Переверстка абзаца: абзац по левому краю с жирным словом и отступом, абзац по ширине, между ними и ниже — текст.
from reportlab.platypus import Paragraph
from reportlab.lib.styles import ParagraphStyle
pdfmetrics.registerFontFamily('C', normal='C', bold='CB')
c = canvas.Canvas('fixtures/abzac.pdf', invariant=1)
c.setFont('CB', 16)
c.drawString(72, 790, 'ДОГОВОР')
left = ParagraphStyle('l', fontName='C', fontSize=12, leading=16, firstLineIndent=28)
p = Paragraph('Поставщик обязуется передать товар в собственность <b>Покупателя</b>, а Покупатель обязуется принять '
              'этот товар и уплатить за него установленную настоящим договором цену в порядке и в сроки, '
              'предусмотренные договором и спецификацией к нему.', left)
_, h = p.wrap(450, 400)
p.drawOn(c, 72, 760 - h)
just = ParagraphStyle('j', fontName='C', fontSize=12, leading=16, alignment=4)
q = Paragraph('Качество товара должно соответствовать стандартам и техническим условиям изготовителя и '
              'подтверждаться сертификатом, который передаётся вместе с товаром при каждой поставке, а также '
              'паспортом изделия и инструкцией по эксплуатации на русском языке.', just)
_, h2 = q.wrap(450, 400)
q.drawOn(c, 72, 640 - h2)
c.setFont('C', 12)
c.drawString(72, 500, 'Подписи сторон')
c.showPage()
c.save()
