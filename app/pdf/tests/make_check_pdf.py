# SPDX-License-Identifier: AGPL-3.0-or-later
# Проверочный документ для ручной проверки выпуска: docs/test-files/ENS-PDF-проверка.pdf. Запуск из корня репозитория:
#   python3 app/pdf/tests/make_check_pdf.py
# Нужны reportlab, Pillow и шрифты Carlito и Liberation.
from PIL import Image, ImageDraw
from reportlab.lib import colors
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

for name, file in [('C', 'crosextra/Carlito-Regular'), ('CB', 'crosextra/Carlito-Bold'), ('S', 'liberation/LiberationSerif-Regular')]:
    pdfmetrics.registerFont(TTFont(name, f'/usr/share/fonts/truetype/{file}.ttf'))

W, H = 595, 842
c = canvas.Canvas('docs/test-files/ENS-PDF-проверка.pdf', pagesize=(W, H), invariant=1)
c.setTitle('ENS-PDF: проверка возможностей')


def page(title, number, size=(W, H)):
    c.setPageSize(size)
    h = size[1]
    c.setFont('CB', 20)
    c.drawString(50, h - 55, f'Лист {number}. {title}')
    c.bookmarkPage(f'p{number}')
    c.addOutlineEntry(title, f'p{number}')
    return h


def do(y, text):
    """Подпись «что сделать и что должно получиться»."""
    c.setFillColor(colors.HexColor('#4b3588'))
    c.setFont('C', 11)
    for k, line in enumerate(text.split('\n')):
        c.drawString(50, y - k * 14, line)
    c.setFillColor(colors.black)


# 1. Правка текста
page('Правка текста', 1)
do(755, 'На вкладке «Главная» нажмите «Выделить», затем дважды щёлкните строку, поправьте и нажмите Enter.')
c.setFont('C', 16)
c.drawString(50, 710, 'Договор поставки № 15 от 23 декабря')
do(690, 'А) Поменяйте «15» на «51»: шрифт не меняется, предупреждения нет.')
c.setFont('S', 16)
c.drawString(50, 640, 'Поставщик обязуется передать товар.')
do(620, 'Б) Допишите в конец «Щука ЭЮЯ 789»: появится предупреждение о замене шрифта, буквы читаются.')
c.setFont('C', 16)
c.drawString(50, 570, 'Сумма договора: ')
x = 50 + c.stringWidth('Сумма договора: ', 'C', 16)
c.setFont('CB', 16)
c.drawString(x, 570, '100')
x += c.stringWidth('100', 'CB', 16)
c.setFont('C', 16)
c.drawString(x, 570, ' рублей без налога')
do(550, 'В) Поменяйте «100» на «1001»: всё число жирное, «рублей» отъезжает вправо и не слипается.')
do(500, 'Г) Нажмите «Надпись», щёлкните в рамке ниже и напишите «Согласовано: Ёлкин».')
c.setDash(4, 3)
c.rect(50, 420, 300, 55)
c.setDash()
do(385, 'Д) После каждого шага: Ctrl+Z отменяет, Ctrl+Y повторяет.')
c.showPage()

# 2. Объекты
page('Переместить и удалить', 2)
do(755, '«Выделить», затем щелчок по строке, картинке или фигуре. Тащите мышью или стрелками; Delete удаляет.')
im = Image.new('RGB', (240, 160), (31, 78, 121))
d = ImageDraw.Draw(im)
d.ellipse((60, 20, 180, 140), fill=(255, 179, 0))
c.drawImage(ImageReader(im), 50, 560, 180, 120)
do(540, 'А) Перетащите картинку вправо: на старом месте ничего не остаётся.')
c.setFillColor(colors.HexColor('#2e7d32'))
c.rect(330, 560, 140, 120, fill=1, stroke=0)
c.setFillColor(colors.black)
do(525, 'Б) Выделите зелёный квадрат и нажмите Delete.')
c.setFont('C', 16)
c.drawString(50, 470, 'Эту строку нужно удалить целиком.')
c.drawString(50, 440, 'А эта строка должна остаться на месте.')
do(415, 'В) Удалите верхнюю строку, затем «Сохранить»: в новом файле её нет даже поиском (Ctrl+F «удалить целиком»).')
c.showPage()

# 3. Перо
page('Стилус, маркер, ластик', 3)
do(755, 'Вкладка «Рисование». Пишите пером (толщина зависит от нажима) или мышью.')
c.rect(50, 560, 495, 160)
do(545, 'А) Распишитесь в рамке, нажимая то слабее, то сильнее.')
c.setFont('C', 16)
c.drawString(50, 500, 'Эту важную строку выделите маркером.')
do(480, 'Б) «Маркер»: проведите по строке, текст остаётся читаемым.')
do(450, 'В) «Ластик» или обратный конец пера: коснитесь штриха, он стирается целиком.')
do(420, 'Г) После пера палец должен только листать, а ладонь на экране не чертить.')
c.acroForm.textfield(name='fio', x=50, y=340, width=300, height=28, value='Ivanov')
do(320, 'Д) Подчеркните пером текст внутри голубого поля: штрих виден поверх поля.')
c.showPage()

# 4–6. Листы
for n, letter in zip((4, 5, 6), 'АБВ'):
    size = (H, W) if n == 5 else (W, H)
    h = page(f'Листы: буква {letter}', n, size)
    c.setFont('CB', 140)
    c.drawCentredString(size[0] / 2, h / 2 - 60, letter)
    if n == 4:
        do(h - 90, 'Вкладка «Листы». А) Перетащите миниатюру «В» перед «А». Б) Поверните лист вправо.\nВ) Добавьте пустой лист и листы из другого PDF. Г) Удалите лист «Б» (Delete на миниатюре).\nД) «Сохранить», закройте, откройте новый файл: порядок и поворот сохранились.')
    if n == 5:
        do(h - 90, 'Этот лист альбомный. Выделите большую букву и передвиньте вправо: идёт туда, куда тянете.')
    c.showPage()

# 7. Абзац и вид текста
page('Абзац, шрифт, цвет', 7)
do(755, '«Выделить», щелчок по строке абзаца, затем «Абзац». Допишите несколько слов и нажмите Ctrl+Enter.')
from reportlab.platypus import Paragraph
from reportlab.lib.styles import ParagraphStyle
pdfmetrics.registerFontFamily('C', normal='C', bold='CB')
p = Paragraph('Поставщик обязуется передать товар в собственность <b>Покупателя</b>, а Покупатель обязуется принять '
              'этот товар и уплатить за него установленную настоящим договором цену в порядке и в сроки, '
              'предусмотренные договором и спецификацией к нему.', ParagraphStyle('j', fontName='C', fontSize=13, leading=17, alignment=4, firstLineIndent=28))
_, ph = p.wrap(495, 300)
p.drawOn(c, 50, 710 - ph)
do(600, 'А) Текст перенёсся по словам, отступ и выравнивание по ширине остались, «Покупателя» жирное.')
c.setFont('C', 16)
c.drawString(50, 540, 'Эту строку сделайте красной и крупной.')
do(520, 'Б) Выделите строку и смените «Цвет», «Кегль» и «Шрифт» в группе «Текст».')
c.showPage()

# 8. Копия и вымарывание
page('Копия поверх листа и вымарывание', 8)
do(755, '«Область»: обведите слово «ОБРАЗЕЦ», Ctrl+C, Ctrl+V.')
c.setFont('CB', 18)
c.drawString(50, 710, 'ОБРАЗЕЦ')
c.setFont('C', 16)
c.drawString(50, 640, 'По этой строке протащите копию туда и обратно.')
c.setFillColor(colors.HexColor('#1565c0'))
c.rect(350, 520, 140, 90, fill=1, stroke=0)
c.setFillColor(colors.black)
do(495, 'А) Копия проходит по строке и синему прямоугольнику, ничего не стирая.\nБ) Delete убирает только копию.')
c.setFont('C', 16)
c.drawString(50, 420, 'Паспорт: 45 11 123456, выдан ОВД «Примерный».')
do(400, 'В) Обведите номер паспорта, нажмите «Вымарать», сохраните под новым именем.\n    В новом файле номер не находится поиском и не копируется.')
do(350, 'Г) Правая кнопка мыши в разных местах: меню программы, а не браузера. F5 окно не перезагружает.')
c.showPage()

# 9. Форма
page('Заполнение формы', 9)
do(755, 'Щёлкните поле и впишите по-русски. Tab — следующее поле.')
f = c.acroForm
do(725, 'Фамилия и имя:')
f.textfield(name='fam', x=50, y=680, width=300, height=24)
do(660, 'Примечание (несколько строк):')
f.textfield(name='prim', x=50, y=560, width=400, height=85, fieldFlags='multiline')
f.checkbox(name='soglasie', x=50, y=520, size=18)
do(533, '         Согласен')
do(490, 'Способ доставки:')
f.choice(name='dostavka', value='Pickup', options=['Pickup', 'Courier', 'Post'], x=50, y=450, width=160, height=22)
do(420, 'А) Сохраните, откройте новый файл: значения на месте и видны в другой программе.')
c.showPage()

# 10. Скан
page_image = Image.new('L', (1654, 2339), 255)
d = ImageDraw.Draw(page_image)
from PIL import ImageFont
big = ImageFont.truetype('/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf', 46)
for i, line in enumerate(['Лист 10. Это картинка, а не текст.', '', 'Нажмите «Распознать», «Этот лист».', 'После этого найдите поиском слово «спецификация»', 'и скопируйте эту строку в другую программу.', '', 'Приложение № 1: спецификация насосов.']):
    d.text((150, 200 + i * 90), line, font=big, fill=20)
c.setPageSize((W, H))
c.drawImage(ImageReader(page_image), 0, 0, W, H)
c.showPage()

# 11. Сохранность
page('Файл и сбои', 11)
do(755, 'А) Ctrl+S впервые предлагает «… (изменён).pdf»; этот исходный файл не меняется.\n'
        'Б) Выберите в окне сам исходный файл: программа спросит и положит копию прежнего в «Копии на диске».\n'
        'В) Поправьте что-нибудь, подождите 3 секунды и завершите программу принудительно.\n'
        '    При следующем запуске она предложит восстановить документ.\n'
        'Г) Поправьте и закройте окно: спросит «Сохранить изменения?».\n'
        'Д) «Вид» → «Тема»: темы пакета. Кнопка «Что-то не так» записывает отчёт.')
c.showPage()
c.save()
