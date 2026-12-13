# SPDX-License-Identifier: AGPL-3.0-or-later
"""Собирает встроенные шаблоны ENS-Slides в public/templates/*.pptx (наши, без чужих материалов).

Построены по алгоритму из docs/slides-design-guide.md: одна мысль на слайд, заголовок-вывод, крупный контраст,
три цвета, сетка полей, заметки докладчика. Запуск из app/slides: python3 tests/make_templates.py (python-pptx 1.0).
"""
import os

from lxml import etree
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor as C
from pptx.enum.chart import XL_CHART_TYPE
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu, Pt

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'templates')
W, H, CM = 12192000, 6858000, 360000
HEAD, BODY = 'Montserrat', 'Inter'
MX = 1.8  # поля слева и справа, см


def new():
    p = Presentation()
    p.slide_width, p.slide_height = Emu(W), Emu(H)
    return p


def slide(prs, bg, note, fade=True):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    s.background.fill.solid()
    s.background.fill.fore_color.rgb = bg
    s.notes_slide.notes_text_frame.text = note
    if fade:
        el = etree.fromstring('<p:transition xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" spd="med"><p:fade/></p:transition>')
        s._element.find(qn('p:clrMapOvr')).addnext(el) if s._element.find(qn('p:clrMapOvr')) is not None else s._element.append(el)
    return s


def text(s, t, x, y, w, h, size=20, color=C(0, 0, 0), font=BODY, bold=False, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP):
    tb = s.shapes.add_textbox(Emu(int(x * CM)), Emu(int(y * CM)), Emu(int(w * CM)), Emu(int(h * CM)))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = anchor
    for i, line in enumerate(t if isinstance(t, list) else [t]):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        r = p.add_run()
        r.text = line
        r.font.size, r.font.bold, r.font.name, r.font.color.rgb = Pt(size), bold, font, color
        rpr = r._r.get_or_add_rPr()
        for tag in ('a:ea', 'a:cs'):
            etree.SubElement(rpr, qn(tag)).set('typeface', font)
    return tb


def rect(s, x, y, w, h, fill, shape=MSO_SHAPE.RECTANGLE):
    r = s.shapes.add_shape(shape, Emu(int(x * CM)), Emu(int(y * CM)), Emu(int(w * CM)), Emu(int(h * CM)))
    r.fill.solid()
    r.fill.fore_color.rgb = fill
    r.line.fill.background()
    return r


# ---------- 1. «Одна мысль»: тёмный, крупный шрифт ----------
def idea():
    INK, PAPER, ACC, DIM = C(0x11, 0x16, 0x22), C(0xF5, 0xF2, 0xEA), C(0xFF, 0xB4, 0x00), C(0x9A, 0xA3, 0xB5)
    p = new()
    s = slide(p, INK, 'Открытие: назвать главную мысль одной фразой. Пауза 3 секунды.')
    rect(s, MX, 5.2, 3, 0.25, ACC)
    text(s, 'Одна мысль. Один слайд.', MX, 5.9, 28, 5, 54, PAPER, HEAD, True, anchor=MSO_ANCHOR.TOP)
    text(s, 'Подзаголовок: кто говорит и зачем это слушать', MX, 14.4, 28, 1.5, 20, DIM)
    s = slide(p, INK, 'Утверждение. Всё остальное на слайде лишнее: докажите его голосом.')
    text(s, 'Люди запоминают одну идею, а не двадцать пунктов', MX, 4, 29, 10, 48, PAPER, HEAD, True, anchor=MSO_ANCHOR.MIDDLE)
    s = slide(p, INK, 'Число. Объясните, откуда оно, только после паузы.')
    text(s, '87%', MX, 2.5, 30, 9, 160, ACC, HEAD, True, PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE)
    text(s, 'подпись к числу: что это и за какой период', MX, 12.5, 30, 2, 24, PAPER, BODY, False, PP_ALIGN.CENTER)
    s = slide(p, PAPER, 'Цитата или свидетельство. Назовите автора вслух.')
    text(s, '«Простота — предельная утончённость»', MX, 4.5, 29, 6, 44, INK, HEAD, True)
    rect(s, MX, 12, 2, 0.2, ACC)
    text(s, 'Автор, источник, год', MX, 12.6, 20, 1.5, 18, C(0x55, 0x5B, 0x6B))
    s = slide(p, INK, 'Три опоры. Каждая раскрывается на следующем слайде или в речи.')
    text(s, 'Три опоры', MX, 1.8, 29, 2, 36, PAPER, HEAD, True)
    for i, (n, t) in enumerate((('1', 'Первое'), ('2', 'Второе'), ('3', 'Третье'))):
        x = MX + i * 10.2
        rect(s, x, 6.5, 9, 7, C(0x1C, 0x23, 0x36))
        text(s, n, x + 0.8, 7, 3, 3, 60, ACC, HEAD, True)
        text(s, t, x + 0.8, 11, 7.5, 2, 26, PAPER, HEAD, True)
    s = slide(p, ACC, 'Финал: одно действие, которое вы просите сделать.')
    text(s, 'Что сделать завтра', MX, 4, 29, 3, 28, INK, BODY, True)
    text(s, 'Одно действие', MX, 7.5, 29, 6, 72, INK, HEAD, True)
    return p


# ---------- 2. «Данные говорят»: заголовок-вывод + диаграмма ----------
def data():
    PAPER, INK, BLUE, ORG, GREY = C(0xFF, 0xFF, 0xFF), C(0x1B, 0x26, 0x3B), C(0x1F, 0x6F, 0xB5), C(0xE8, 0x6A, 0x1C), C(0x6B, 0x74, 0x85)
    p = new()
    s = slide(p, INK, 'Название исследования и вопрос, на который оно отвечает.')
    text(s, 'Вопрос, на который отвечают данные', MX, 5.5, 28, 5, 46, C(255, 255, 255), HEAD, True)
    rect(s, MX, 12, 5, 0.25, ORG)
    text(s, 'Период · источник · автор', MX, 12.8, 28, 1.5, 18, C(0xB5, 0xBE, 0xCF))
    s = slide(p, PAPER, 'Заголовок формулирует вывод. Подсвеченный столбец — ровно то, о чём вывод.')
    text(s, 'Выручка выросла вдвое за два года, и весь рост дал третий квартал', MX, 1.4, 30, 4, 32, INK, HEAD, True)
    cd = CategoryChartData()
    cd.categories = ['I кв.', 'II кв.', 'III кв.', 'IV кв.']
    cd.add_series('Выручка, млн ₽', (12, 14, 26, 15))
    gf = s.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Emu(int(MX * CM)), Emu(int(5.8 * CM)), Emu(int(30 * CM)), Emu(int(9.5 * CM)), cd)
    ch = gf.chart
    ch.has_legend = False
    ch.plots[0].gap_width = 60
    ch.plots[0].has_data_labels = True
    ch.plots[0].data_labels.font.size = Pt(16)
    ch.value_axis.visible = False
    ch.value_axis.has_major_gridlines = False
    ch.category_axis.tick_labels.font.size = Pt(16)
    ser = ch.plots[0].series[0]
    ser.format.fill.solid()
    ser.format.fill.fore_color.rgb = C(0xB8, 0xC4, 0xD6)
    pt = ser.points[2]
    pt.format.fill.solid()
    pt.format.fill.fore_color.rgb = ORG
    text(s, 'Источник: внутренний отчёт, 2026', MX, 16, 20, 1, 12, GREY)
    s = slide(p, PAPER, 'Три числа: не больше. Каждое подписано единицей и периодом.')
    text(s, 'Три числа, которые важны', MX, 1.4, 30, 2, 32, INK, HEAD, True)
    for i, (n, t, c) in enumerate((('26', 'млн ₽ в III квартале', ORG), ('+117%', 'к уровню двух лет назад', BLUE), ('3', 'новых региона', BLUE))):
        x = MX + i * 10.2
        text(s, n, x, 5.8, 9.5, 5, 64, c, HEAD, True)
        rect(s, x, 11.2, 2, 0.15, c)
        text(s, t, x, 11.8, 9, 2.5, 22, GREY)
    s = slide(p, PAPER, 'Сравнение: два столбца, различие в одну строку.')
    text(s, 'Новый способ дешевле старого и быстрее', MX, 1.4, 30, 3, 32, INK, HEAD, True)
    rows = (('', 'Было', 'Стало'), ('Срок, дней', '14', '4'), ('Цена, тыс. ₽', '120', '85'), ('Ошибок, %', '7', '1'))
    tb = s.shapes.add_table(4, 3, Emu(int(MX * CM)), Emu(int(5.5 * CM)), Emu(int(30 * CM)), Emu(int(9 * CM))).table
    for r, row in enumerate(rows):
        for c, v in enumerate(row):
            cell = tb.cell(r, c)
            cell.text = v
            run = cell.text_frame.paragraphs[0].runs[0] if v else None
            if run:
                run.font.size, run.font.name, run.font.bold = Pt(22), BODY, r == 0
    s = slide(p, ORG, 'Вывод и просьба. Повторите главное число.')
    text(s, 'Вывод', MX, 3.5, 29, 2, 24, C(255, 255, 255), BODY, True)
    text(s, 'Вложиться в III квартал и повторить его', MX, 6, 29, 8, 50, C(255, 255, 255), HEAD, True)
    return p


# ---------- 3. «История»: завязка, конфликт, развязка ----------
def story():
    SKY, INK, SUN, MINT, CREAM = C(0x14, 0x2B, 0x4D), C(0x1A, 0x1F, 0x2B), C(0xFF, 0xC8, 0x57), C(0x4F, 0xC1, 0xA6), C(0xFB, 0xF7, 0xEF)
    p = new()
    s = slide(p, SKY, 'Крючок: ситуация из жизни слушателя, а не тема доклада.')
    circ = rect(s, 19.5, 2.5, 14, 14, SUN, MSO_SHAPE.OVAL)
    text(s, 'Однажды в понедельник…', MX, 5.5, 20, 6, 48, C(255, 255, 255), HEAD, True)
    text(s, 'Название истории · автор', MX, 13.5, 20, 1.5, 18, C(0xC9, 0xD4, 0xE8))
    s = slide(p, CREAM, 'Проблема. Опишите её человеком, а не цифрой.')
    text(s, 'Всё шло хорошо, пока…', MX, 1.5, 30, 3, 36, INK, HEAD, True)
    text(s, ['Что пошло не так', 'Кто от этого страдал', 'Почему так дальше нельзя'], MX, 6, 22, 8, 28, INK)
    rect(s, 26, 5, 8, 10, SUN, MSO_SHAPE.ROUNDED_RECTANGLE)
    s = slide(p, CREAM, 'Путь: пять шагов на одной линии. Подсветите текущий вслух.')
    text(s, 'Путь от проблемы к решению', MX, 1.5, 30, 3, 36, INK, HEAD, True)
    rect(s, MX, 9.4, 30.4, 0.2, C(0xC9, 0xC2, 0xAE))
    for i, t in enumerate(('Поиск', 'Идея', 'Проба', 'Сбой', 'Запуск')):
        x = MX + i * 6.9
        rect(s, x, 8.7, 1.6, 1.6, MINT if i != 3 else C(0xE0, 0x5A, 0x47), MSO_SHAPE.OVAL)
        text(s, str(i + 1), x, 8.7, 1.6, 1.6, 20, INK, HEAD, True, PP_ALIGN.CENTER, MSO_ANCHOR.TOP)
        text(s, t, x - 1, 11, 4, 1.5, 22, INK, BODY, True)
    s = slide(p, SKY, 'Было и стало: два столбца, слева боль, справа результат.')
    text(s, 'Было и стало', MX, 1.5, 30, 3, 36, C(255, 255, 255), HEAD, True)
    rect(s, MX, 5.5, 14.5, 10, C(0x22, 0x3A, 0x62))
    rect(s, MX + 15.9, 5.5, 14.5, 10, MINT)
    text(s, ['Было', 'Что мешало'], MX + 1, 6.2, 12.5, 8, 26, C(255, 255, 255))
    text(s, ['Стало', 'Что получилось'], MX + 16.9, 6.2, 12.5, 8, 26, INK)
    s = slide(p, SUN, 'Призыв: одна фраза и контакт.')
    text(s, 'А теперь ваш ход', MX, 4.5, 29, 6, 64, INK, HEAD, True)
    text(s, 'контакт · адрес · QR', MX, 12.5, 29, 2, 22, INK)
    return p


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for name, f in (('odna-mysl', idea), ('dannye', data), ('istoriya', story)):
        f().save(os.path.join(OUT, f'{name}.pptx'))
        print('ok', name)
