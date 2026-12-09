#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Яркий листок «Возможности ENS-Table и ENS-Text» (docs/export/ENS-Office-Features.docx).
Только то, что есть в программах и описано в руководстве и заметках выпусков. Запуск: python3 brochure.py
Нужен python-docx. Рядом пишется .md с тем же текстом для check_style.py."""
import pathlib
from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / "docs" / "export" / "ENS-Office-Features.docx"
GREEN, BLUE, ORANGE = "1E7B5C", "2B579A", "F2A900"
TINT = {GREEN: "E4F3EC", BLUE: "E6EEF8"}

TABLE = ("ENS-Table 2.0.0", "Таблицы для больших данных", GREEN, [
    ("Открывает всё, что у вас есть", "xlsx, xlsm, xls, ods и csv читаются собственным разбором, без LibreOffice. Тип файла определяется по содержимому, а не по расширению. Исходный файл не меняется."),
    ("Большие файлы", "Окно открытия с процентами и кнопкой отмены. Проверено на книге из 5 листов, 119 872 ячеек и 73 630 формул. Выгрузка из 1С с 204 тысячами групп переключает уровни примерно за секунду."),
    ("Формулы по-русски", "СУММ, ЕСЛИ, ВПР и английские SUM, IF, VLOOKUP. Выбор функции по Shift+F3, имена диапазонов, ссылки на другие книги, в том числе закрытые. К функции можно открыть пример на отдельном листе с данными и живыми формулами."),
    ("Помощь при вводе формул", "Недописанная формула не записывается, программа объясняет причину. Если вместо «;» набрана «,», окно называет функцию и предлагает исправление с отменой по Ctrl+Z. Запись «=10:2» превращается в «=10/2»."),
    ("Влияющие ячейки", "Пока формула правится, каждая ссылка получает цветную рамку на листе и тот же цвет в тексте формулы. «Перейти к влияющим ячейкам» по Ctrl+[ ведёт к источникам."),
    ("Оформление как привыкли", "Шрифты, заливки, границы, объединение ячеек, условное форматирование. Сочетания клавиш работают в любой раскладке."),
    ("Фильтры и данные", "Автофильтр с сортировкой, поиском, флажками значений и отбором по цвету. На листе несколько таблиц, у каждой свой фильтр. Группировка, проверка данных, умные таблицы со ссылками вида Таблица1[Цена]."),
    ("Диаграммы и фигуры", "Восемь видов диаграмм, 21 вид фигур и надписей, рисунки и таблица символов."),
    ("Метки и фокус", "Цветные метки строк и столбцов (красные, синие, зелёные) и переход между ними. Фокус ячейки подсвечивает перекрестием строку и столбец активной ячейки (Ctrl+Shift+K)."),
    ("Закрепление областей", "Верхние строки и левые столбцы, а ещё строки снизу (например «Итого») и столбцы справа. Такого закрепления нет в Excel, в файле оно хранится в именах."),
    ("Обезличивание и возврат", "Находит ФИО, телефоны, почту, паспорта, СНИЛС, ИНН, номера карт. Пишет копию «(обезличено)» и файл соответствия. В 2.0.0 есть «Вернуть исходные данные»."),
    ("Защита и печать", "Защита листа, структуры книги и ячеек с паролем. Предпросмотр печати и сохранение в PDF."),
    ("Сохранность данных", "Запись атомарная: сначала временный файл, потом замена, поэтому сбой не губит прежнюю версию. Правки пишутся в журнал каждую секунду, снимок книги раз в 10 минут, после сбоя программа предлагает вернуть работу. Исходный файл не меняется, пока вы не нажали «Сохранить»."),
    ("Журнал изменений", "Кто, когда и что менял в книге. Журнал показывается перед сохранением и хранится в файле."),
    ("Темы оформления", "Базовые и сезонные темы, свои темы из файла."),
    ("Автоматическое оформление ввода", "Даты распознаются при вводе в ячейки «Общий», ячейка сама расширяется под введённое число."),
])

TEXT = ("ENS-Text 1.0.0", "Документы без сюрпризов", BLUE, [
    ("Открывает и сохраняет разные форматы", "Открывает docx, odt, rtf, doc, txt, md и html собственным разбором. Сохраняет docx, odt, rtf, а PDF через печать. Перед сохранением окно перечисляет, что выбранный формат не сохранит."),
    ("Не портит ваши файлы", "Исходный файл не перезаписывается. Повреждённый или обрезанный файл открывается с тем, что удалось прочитать, иначе программа называет причину."),
    ("Письма из Р7-Офис", "Письмо, сохранённое Р7 в docx, odt и rtf, читается одинаково: тот же текст, таблицы, рамка с адресатом, картинка, разделы и три страницы."),
    ("Привычный Word", "Шрифт, абзац, списки, поиск и замена, типограф, смена регистра по Shift+F3, скрытые знаки, перенос слов, подложка, шаблоны документов: письмо на бланке, приказ, акт, протокол, служебная записка, заявление, доверенность, отчёт о НИР."),
    ("Страницы и разделы", "Поля и ориентация, колонки, в том числе неравные и с разделителем, разделы с разной ориентацией листа, колонтитулы с номерами страниц, несколько страниц на экране."),
    ("Таблицы", "Конструктор и стили, повтор строки заголовка на каждой странице, формулы в ячейках, таблица из Excel."),
    ("Рисунки, фигуры, схемы", "Рисунок перед текстом и за текстом, обрезка, поворот, фигуры с текстом, схемы, диаграммы, значки."),
    ("Для деловых и научных текстов", "Закладки, подписи по ГОСТ 7.32, оглавление, перекрёстные ссылки, сноски, список литературы, структура документа с переносом глав."),
    ("Работа вдвоём без сети", "Сравнение документов по словам, исправления Word, примечания, объединение трёх копий в один документ."),
    ("Защита от потерь", "История версий внутри файла docx, страховочная версия перед рискованным действием, восстановление после сбоя. Обезличивание документа."),
    ("Лента без лишних значков", "Однотипные кнопки собраны в выпадающие меню, в узком окне лента прокручивается."),
])

COMMON = [
    "Работают без интернета.",
    "Для РЕД ОС 7, других Linux и Windows.",
    "Один стиль интерфейса, привычный по Microsoft Office.",
    "Форматы читаются своим разбором: без LibreOffice, Java и облака.",
]
HONEST = ("Что ещё проверяется. Записанные ENS-Text файлы odt и rtf проверены в LibreOffice, но не в Word и Р7-Офис. "
          "Ручная проверка на РЕД ОС 7 и Windows идёт по чек-листу выпуска. Что программы не переносят при открытии и записи, они называют сами.")


def shade(cell, color):
    tcPr = cell._tc.get_or_add_tcPr()
    el = OxmlElement("w:shd")
    el.set(qn("w:val"), "clear"); el.set(qn("w:color"), "auto"); el.set(qn("w:fill"), color)
    tcPr.append(el)


def margins(cell, top=70, bottom=70, left=140, right=140):
    tcPr = cell._tc.get_or_add_tcPr()
    m = OxmlElement("w:tcMar")
    for k, v in (("top", top), ("left", left), ("bottom", bottom), ("right", right)):
        e = OxmlElement(f"w:{k}"); e.set(qn("w:w"), str(v)); e.set(qn("w:type"), "dxa"); m.append(e)
    tcPr.append(m)


def borderless(table):
    tblPr = table._tbl.tblPr
    b = OxmlElement("w:tblBorders")
    for k in ("top", "left", "bottom", "right", "insideH", "insideV"):
        e = OxmlElement(f"w:{k}"); e.set(qn("w:val"), "single"); e.set(qn("w:sz"), "24"); e.set(qn("w:color"), "FFFFFF"); b.append(e)
    tblPr.append(b)


def run(p, text, size, color="222222", bold=False):
    r = p.add_run(text)
    r.font.name = "Calibri"; r._element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")
    r.font.size = Pt(size); r.font.bold = bold; r.font.color.rgb = RGBColor.from_string(color)
    return r


def band(doc, title, sub, color, size=26):
    t = doc.add_table(rows=1, cols=1); t.alignment = WD_TABLE_ALIGNMENT.CENTER
    c = t.cell(0, 0); shade(c, color); margins(c, 200, 200, 300, 300)
    p = c.paragraphs[0]; p.paragraph_format.space_after = Pt(0)
    run(p, title, size, "FFFFFF", True)
    p2 = c.add_paragraph(); p2.paragraph_format.space_after = Pt(0)
    run(p2, sub, 13, "FFFFFF")
    doc.add_paragraph().paragraph_format.space_after = Pt(2)


def cards(doc, items, color):
    rows = (len(items) + 1) // 2
    t = doc.add_table(rows=rows, cols=2); t.alignment = WD_TABLE_ALIGNMENT.CENTER; borderless(t)
    for i, (head, body) in enumerate(items):
        c = t.cell(i // 2, i % 2); shade(c, TINT[color]); margins(c)
        p = c.paragraphs[0]; p.paragraph_format.space_after = Pt(3)
        run(p, head, 11.5, color, True)
        q = c.add_paragraph(); q.paragraph_format.space_after = Pt(0)
        run(q, body, 9, "222222")
    for r in t.rows:
        trPr = r._tr.get_or_add_trPr()
        cs = OxmlElement("w:cantSplit"); trPr.append(cs)
    if len(items) % 2:
        shade(t.cell(rows - 1, 1), "FFFFFF")


def main():
    doc = Document()
    s = doc.sections[0]
    s.page_width, s.page_height = Cm(21), Cm(29.7)
    s.left_margin = s.right_margin = Cm(1.6); s.top_margin = Cm(1.4); s.bottom_margin = Cm(1.4)
    doc.styles["Normal"].font.name = "Calibri"
    band(doc, "ENS-Office", "Текстовый редактор и таблицы для работы без интернета", ORANGE, 30)
    p = doc.add_paragraph(); p.paragraph_format.space_after = Pt(6)
    for i, line in enumerate(COMMON):
        run(p, ("   " if i else "") + "● ", 11, ORANGE, True); run(p, line, 11)
    for title, sub, color, items in (TABLE, TEXT):
        if color == BLUE:
            doc.add_paragraph().paragraph_format.space_after = Pt(4)
        band(doc, title, sub, color)
        cards(doc, items, color)
    p = doc.add_paragraph(); run(p, HONEST, 9.5, "555555")
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    OUT.parent.mkdir(parents=True, exist_ok=True)
    doc.save(OUT)
    md = ["# ENS-Office", "Текстовый редактор и таблицы для работы без интернета", *COMMON]
    for title, sub, _, items in (TABLE, TEXT):
        md += [f"## {title}", sub] + [f"{h}. {b}" for h, b in items]
    md.append(HONEST)
    (pathlib.Path("/tmp") / "ens-features.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    print("готово:", OUT)


if __name__ == "__main__":
    main()
