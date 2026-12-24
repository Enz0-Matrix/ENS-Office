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

# 7. Сохранность
page('Файл и сбои', 7)
do(755, 'А) Ctrl+S впервые предлагает «… (изменён).pdf»; этот исходный файл не меняется.\n'
        'Б) Выберите в окне сам исходный файл: программа спросит и положит копию прежнего в «Копии на диске».\n'
        'В) Поправьте что-нибудь, подождите 3 секунды и завершите программу принудительно.\n'
        '    При следующем запуске она предложит восстановить документ.\n'
        'Г) Поправьте и закройте окно: спросит «Сохранить изменения?».\n'
        'Д) «Вид» → «Тема»: темы пакета. Кнопка «Что-то не так» записывает отчёт.')
c.showPage()
c.save()
