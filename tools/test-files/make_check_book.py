#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Проверочные книги ENS-Table: docs/test-files/ENS-Table-проверка.xlsx и ...-макросы.xlsm.
Нужны openpyxl и Pillow. vbaProject.bin: проект из примера XlsxWriter (BSD-2), модули заменены на macros.bas.
Запуск из корня репозитория: python3 tools/test-files/make_check_book.py"""
import datetime as dt, io, os, zipfile
import openpyxl
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from openpyxl.chart import AreaChart, BarChart, DoughnutChart, LineChart, PieChart, Reference
from openpyxl.chart.label import DataLabelList
from openpyxl.comments import Comment
from openpyxl.drawing.image import Image as XImage
from openpyxl.formatting.rule import CellIsRule, ColorScaleRule, DataBarRule, FormulaRule, IconSetRule, Rule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Protection, Side
from openpyxl.styles.differential import DifferentialStyle
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.workbook.properties import CalcProperties
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.hyperlink import Hyperlink
from openpyxl.worksheet.table import Table, TableStyleInfo
from PIL import Image, ImageDraw

here = os.path.dirname(os.path.abspath(__file__))
out_dir = os.path.join(here, '..', '..', 'docs', 'test-files')
os.makedirs(out_dir, exist_ok=True)

B = Font(bold=True)
HEAD = PatternFill('solid', fgColor='DDEBF7')
NOTE = Font(italic=True, color='666666')
thin = Side(style='thin', color='999999')
BOX = Border(left=thin, right=thin, top=thin, bottom=thin)


def head(ws, row, values, widths=None):
    for i, v in enumerate(values, 1):
        c = ws.cell(row, i, v)
        c.font, c.fill, c.border = B, HEAD, BOX
    for i, w in enumerate(widths or [], 1):
        ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = w


def title(ws, text):
    ws['A1'] = text
    ws['A1'].font = Font(bold=True, size=14)


def checks(ws, start, rows):
    """rows: (что проверяем, формула, ожидается). Столбец E: «да», если совпало."""
    head(ws, start - 1, ['Что проверяем', 'Формула (текстом)', 'Получено', 'Должно быть', 'Совпало?'], [38, 46, 18, 18, 11])
    for r, (name, formula, want) in enumerate(rows, start):
        ws.cell(r, 1, name)
        ws.cell(r, 2, formula.replace('_xlfn.', '')).data_type = 's'
        ws.cell(r, 3, formula)
        ws.cell(r, 4, want)
        if isinstance(want, (dt.date, dt.datetime)):
            ws.cell(r, 3).number_format = ws.cell(r, 4).number_format = 'DD.MM.YYYY'
        ws.cell(r, 5, f'=IF(C{r}=D{r},"да","НЕТ")')
    last = start + len(rows) - 1
    ws.conditional_formatting.add(f'E{start}:E{last}', CellIsRule(operator='equal', formula=['"да"'], fill=PatternFill('solid', bgColor='C6EFCE')))
    ws.conditional_formatting.add(f'E{start}:E{last}', CellIsRule(operator='equal', formula=['"НЕТ"'], fill=PatternFill('solid', bgColor='FFC7CE')))
    return last


def data_sheet(wb, name='Данные'):
    ws = wb.create_sheet(name)
    for row in [('Месяц', 'Продажи', 'Расходы'), ('Янв', 10, 7), ('Фев', 20, 12), ('Мар', 30, 18), ('Апр', 40, 22), ('Май', 50, 35)]:
        ws.append(row)
    head(ws, 1, ['Месяц', 'Продажи', 'Расходы'], [14, 12, 12])
    return ws


def picture():
    img = Image.new('RGB', (220, 90), (33, 115, 70))
    d = ImageDraw.Draw(img)
    d.rectangle([10, 10, 210, 80], outline=(255, 255, 255), width=3)
    d.ellipse([30, 25, 70, 65], fill=(255, 217, 102))
    d.polygon([(110, 65), (140, 25), (170, 65)], fill=(255, 255, 255))
    buf = io.BytesIO()
    img.save(buf, 'PNG')
    buf.seek(0)
    return buf


def relative_links(path):
    """Связи листов пишем относительными, как Excel: ENS-Table 2.1.x с полными путями примечаний не открывает книгу."""
    with zipfile.ZipFile(path) as z:
        parts = [(i, z.read(i.filename)) for i in z.infolist()]
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        for item, data in parts:
            if item.filename.startswith('xl/worksheets/_rels/'):
                data = data.replace(b'Target="/xl/', b'Target="../')
            z.writestr(item, data)


def plain_book():
    wb = openpyxl.Workbook()
    start = wb.active
    start.title = 'Начните здесь'

    data = data_sheet(wb)

    # ---------- формулы ----------
    ws = wb.create_sheet('Формулы')
    title(ws, 'Формулы: в столбце «Совпало?» везде должно быть «да»')
    ws['G3'], ws['H3'] = 'Числа для формул', None
    for i, v in enumerate([5, 3, 8, 1, 9, 2], 4):
        ws.cell(i, 7, v)
    for i, (k, v) in enumerate([('яблоко', 40), ('груша', 55), ('слива', 70)], 4):
        ws.cell(i, 8, k)
        ws.cell(i, 9, v)
    wb.defined_names['Ставка'] = DefinedName('Ставка', attr_text="'Формулы'!$G$12")
    ws['F12'], ws['G12'] = 'Ставка (имя):', 0.2
    rows = [
        ('Сумма', '=SUM(G4:G9)', 28), ('Среднее', '=ROUND(AVERAGE(G4:G9),3)', 4.667), ('Минимум и максимум', '=MIN(G4:G9)*100+MAX(G4:G9)', 109),
        ('Медиана', '=MEDIAN(G4:G9)', 4), ('Количество чисел', '=COUNT(G4:G9)', 6), ('СЧЁТЕСЛИ', '=COUNTIF(G4:G9,">3")', 3),
        ('СУММЕСЛИ', '=SUMIF(G4:G9,">3")', 22), ('СУММЕСЛИМН', '=SUMIFS(I4:I6,H4:H6,"груша")', 55), ('СРЗНАЧЕСЛИ', '=AVERAGEIF(G4:G9,">3")', ws and 22 / 3),
        ('ЕСЛИ и И', '=IF(AND(G4>1,G5<10),"верно","неверно")', 'верно'), ('ЕСЛИОШИБКА', '=IFERROR(1/0,"ошибка поймана")', 'ошибка поймана'),
        ('ВПР', '=VLOOKUP("груша",H4:I6,2,FALSE)', 55), ('ИНДЕКС и ПОИСКПОЗ', '=INDEX(I4:I6,MATCH("слива",H4:H6,0))', 70),
        ('СУММПРОИЗВ', '=SUMPRODUCT(G4:G6,I4:I6)', 925), ('Ссылка на другой лист', "=SUM('Данные'!B2:B6)", 150), ('Именованный диапазон', '=100*Ставка', 20),
        ('Абсолютная и относительная ссылка', '=$G$4*G5', 15), ('ОКРУГЛ', '=ROUND(2.345,2)', 2.35), ('ОКРУГЛВВЕРХ', '=ROUNDUP(2.301,1)', 2.4),
        ('ЦЕЛОЕ и ОСТАТ', '=INT(17/5)*10+MOD(17,5)', 32), ('Степень и корень', '=POWER(2,10)+SQRT(81)', 1033), ('РАНГ', '=RANK(G6,G4:G9)', 2),
        ('ЛЕВСИМВ, ПСТР, ДЛСТР', '=LEFT("Таблица",3)&MID("Таблица",4,2)&LEN("Таблица")', 'Табли7'), ('ПРОПИСН и СЖПРОБЕЛЫ', '=UPPER(TRIM("  ens   office "))', 'ENS OFFICE'),
        ('ПОДСТАВИТЬ и НАЙТИ', '=SUBSTITUTE("а-б-в","-","+")&FIND("б","абв")', 'а+б+в2'), ('СЦЕПИТЬ и &', '=CONCATENATE("ENS","-")&"Table"', 'ENS-Table'),
        ('ДАТА', '=DATE(2026,3,15)', dt.date(2026, 3, 15)), ('КОНМЕСЯЦА', '=EOMONTH(DATE(2026,2,3),0)', dt.date(2026, 2, 28)),
        ('ГОД, МЕСЯЦ, ДЕНЬ', '=YEAR(DATE(2026,3,15))*10000+MONTH(DATE(2026,3,15))*100+DAY(DATE(2026,3,15))', 20260315),
        ('ЧИСТРАБДНИ', '=NETWORKDAYS(DATE(2026,3,2),DATE(2026,3,13))', 10), ('ДЕНЬНЕД', '=WEEKDAY(DATE(2026,3,15),2)', 7),
        ('ПЛТ (платёж по кредиту)', '=ROUND(PMT(12%/12,12,-100000),2)', 8884.88), ('ПРОМЕЖУТОЧНЫЕ.ИТОГИ', '=SUBTOTAL(9,G4:G9)', 28),
    ]
    rows[8] = ('СРЗНАЧЕСЛИ', '=ROUND(AVERAGEIF(G4:G9,">3"),3)', 7.333)
    checks(ws, 4, rows)

    # ---------- новые функции ----------
    ws = wb.create_sheet('Новее Excel 2016')
    title(ws, 'Функции Excel 2019/365. В Excel 2016 здесь будет #ИМЯ? — это нормально. Проверяются только в ENS-Table и новых версиях.')
    for i, (k, v) in enumerate([('яблоко', 40), ('груша', 55), ('слива', 70)], 3):
        ws.cell(i, 7, k)
        ws.cell(i, 8, v)
    checks(ws, 8, [
        ('ПРОСМОТРX', '=_xlfn.XLOOKUP("груша",G3:G5,H3:H5)', 55), ('ЕСЛИМН', '=_xlfn.IFS(H3>50,"много",H3>30,"средне")', 'средне'),
        ('ПЕРЕКЛЮЧ', '=_xlfn.SWITCH(2,1,"один",2,"два")', 'два'), ('МАКСЕСЛИ', '=_xlfn.MAXIFS(H3:H5,H3:H5,"<60")', 55),
        ('МИНЕСЛИ', '=_xlfn.MINIFS(H3:H5,H3:H5,">45")', 55), ('СЦЕП', '=_xlfn.CONCAT(G3:G5)', 'яблокогрушаслива'),
        ('ОБЪЕДИНИТЬ', '=_xlfn.TEXTJOIN(", ",TRUE,G3:G5)', 'яблоко, груша, слива'),
    ])

    # ---------- функции и форматы из версий 2.x ----------
    ws = wb.create_sheet('Новое в 2.x')
    title(ws, 'АГРЕГАТ и бухгалтерский формат: «Совпало?» везде «да»; суммы в B12:B13 прижаты к краям ячейки')
    for i, v in enumerate([10, '=1/0', 20, 30], 3):
        ws.cell(i, 7, v)
    checks(ws, 4, [
        ('АГРЕГАТ: сумма без ошибок', '=_xlfn.AGGREGATE(9,6,G3:G6)', 60),
        ('АГРЕГАТ: наибольшее без ошибок', '=_xlfn.AGGREGATE(4,6,G3:G6)', 30),
        ('АГРЕГАТ: второе по величине', '=_xlfn.AGGREGATE(14,6,G3:G6,2)', 20),
    ])
    money = '_-* #,##0.00 "₽"_-;-* #,##0.00 "₽"_-;_-* "-"?? "₽"_-;_-@_-'
    for r, v in ((12, 1500), (13, -42)):
        ws.cell(r, 1, 'Бухгалтерский формат')
        ws.cell(r, 2, v).number_format = money

    # ---------- форматы ----------
    ws = wb.create_sheet('Форматы')
    title(ws, 'Форматы чисел и оформление: сверяйте столбец B с описанием в C')
    head(ws, 2, ['Вид', 'Ячейка', 'Должно быть'], [28, 24, 60])
    formats = [
        ('Два знака и разделитель', 1234567.891, '#,##0.00', '1 234 567,89'), ('Рубли', 1500, '#,##0.00 "₽"', '1 500,00 ₽'),
        ('Проценты', 0.256, '0.0%', '25,6%'), ('Дата', dt.date(2026, 12, 23), 'DD.MM.YYYY', '23.12.2026'), ('Дата и время', dt.datetime(2026, 12, 23, 14, 5), 'DD.MM.YYYY HH:MM', '23.12.2026 14:05'),
        ('Время', dt.time(9, 30, 15), 'HH:MM:SS', '09:30:15'), ('Дробь', 0.375, '# ?/?', '3/8'), ('Научный', 123456, '0.00E+00', '1,23E+05'),
        ('Отрицательные красным', -42, '#,##0;[Red]-#,##0', '-42 красным'), ('Свой формат', 7, '000 "шт."', '007 шт.'), ('Текст из цифр', '007', '@', '007 как текст, нули на месте'),
    ]
    for r, (name, value, fmt, want) in enumerate(formats, 3):
        ws.cell(r, 1, name)
        ws.cell(r, 2, value).number_format = fmt
        ws.cell(r, 3, want)
    r = 16
    styles = [
        ('Жирный', dict(font=Font(bold=True)), 'жирный'), ('Курсив', dict(font=Font(italic=True)), 'курсив'), ('Подчёркнутый', dict(font=Font(underline='single')), 'подчёркнут'),
        ('Двойное подчёркивание', dict(font=Font(underline='double')), 'двойная черта'), ('Зачёркнутый', dict(font=Font(strike=True)), 'зачёркнут'),
        ('Надстрочный', dict(font=Font(vertAlign='superscript')), 'выше строки, мельче'), ('Подстрочный', dict(font=Font(vertAlign='subscript')), 'ниже строки, мельче'),
        ('Цвет и размер', dict(font=Font(color='C00000', size=16, name='Arial')), 'красный, Arial 16'), ('Заливка', dict(fill=PatternFill('solid', fgColor='FFD966')), 'жёлтая заливка'),
        ('Все границы', dict(border=BOX), 'тонкая рамка'), ('Толстая и двойная', dict(border=Border(top=Side(style='thick'), bottom=Side(style='double'))), 'сверху толстая, снизу двойная'),
        ('Пунктир', dict(border=Border(left=Side(style='dashed'), right=Side(style='dotted'))), 'слева штрихи, справа точки'),
        ('По центру', dict(alignment=Alignment(horizontal='center', vertical='center')), 'по центру'), ('Вправо', dict(alignment=Alignment(horizontal='right')), 'по правому краю'),
        ('Перенос по словам: длинный текст в одной ячейке', dict(alignment=Alignment(wrap_text=True, vertical='top')), 'в две-три строки'),
        ('Поворот 45°', dict(alignment=Alignment(text_rotation=45)), 'наклонный текст'), ('Отступ', dict(alignment=Alignment(indent=3)), 'сдвинут вправо'),
    ]
    for name, style, want in styles:
        ws.cell(r, 1, name)
        c = ws.cell(r, 2, name)
        for k, v in style.items():
            setattr(c, k, v)
        ws.cell(r, 3, want)
        r += 1
    ws.cell(r, 1, 'Часть текста своим оформлением')
    ws.cell(r, 2).value = CellRichText('Обычный, ', TextBlock(InlineFont(b=True), 'жирный, '), TextBlock(InlineFont(color='00C00000'), 'красный'))
    ws.cell(r, 3, 'три вида в одной ячейке')
    ws.cell(r + 2, 1, 'Объединённые ячейки по центру')
    ws.merge_cells(start_row=r + 2, start_column=1, end_row=r + 3, end_column=3)
    ws.cell(r + 2, 1).alignment = Alignment(horizontal='center', vertical='center')
    ws.row_dimensions[r + 2].height = 24

    # ---------- условное форматирование ----------
    ws = wb.create_sheet('Условное')
    title(ws, 'Условное форматирование: что должно быть, написано в строке 2')
    notes = ['Больше 50: зелёная', 'От 20 до 40: жёлтая', 'Трёхцветная шкала', 'Гистограммы в ячейках', 'Значки', 'Три наибольших: жирные', 'Выше среднего: голубые', 'Повторы: розовые', 'Есть «сб»: серые', 'Чётные строки (формула)']
    values = [15, 62, 33, 8, 91, 47, 33, 74, 26, 55]
    texts = ['пн', 'вт', 'сб', 'чт', 'сб', 'пт', 'вс', 'ср', 'сб', 'пн']
    for i, n in enumerate(notes, 1):
        col = openpyxl.utils.get_column_letter(i)
        ws.column_dimensions[col].width = 16
        c = ws.cell(2, i, n)
        c.font, c.alignment = NOTE, Alignment(wrap_text=True, vertical='top')
        for r, v in enumerate(values, 3):
            ws.cell(r, i, texts[r - 3] if i == 9 else v)
    ws.row_dimensions[2].height = 32
    cf = ws.conditional_formatting
    cf.add('A3:A12', CellIsRule(operator='greaterThan', formula=['50'], fill=PatternFill('solid', bgColor='C6EFCE')))
    cf.add('B3:B12', CellIsRule(operator='between', formula=['20', '40'], fill=PatternFill('solid', bgColor='FFEB9C')))
    cf.add('C3:C12', ColorScaleRule(start_type='min', start_color='F8696B', mid_type='percentile', mid_value=50, mid_color='FFEB84', end_type='max', end_color='63BE7B'))
    cf.add('D3:D12', DataBarRule(start_type='min', end_type='max', color='638EC6'))
    cf.add('E3:E12', IconSetRule('3TrafficLights1', 'percent', [0, 33, 67]))
    cf.add('F3:F12', Rule(type='top10', rank=3, dxf=DifferentialStyle(font=Font(bold=True, color='C00000'))))
    cf.add('G3:G12', Rule(type='aboveAverage', dxf=DifferentialStyle(fill=PatternFill(bgColor='BDD7EE'))))
    cf.add('H3:H12', Rule(type='duplicateValues', dxf=DifferentialStyle(fill=PatternFill(bgColor='FFC7CE'))))
    cf.add('I3:I12', Rule(type='containsText', operator='containsText', text='сб', formula=['NOT(ISERROR(SEARCH("сб",I3)))'], dxf=DifferentialStyle(fill=PatternFill(bgColor='BFBFBF'))))
    cf.add('J3:J12', FormulaRule(formula=['MOD(ROW(),2)=0'], fill=PatternFill('solid', bgColor='E2EFDA')))

    # ---------- диаграммы ----------
    ws = wb.create_sheet('Диаграммы')
    title(ws, 'Шесть диаграмм по листу «Данные»: столбцы, график, круговая, линейчатая, с областями, кольцевая')
    cats = Reference(data, min_col=1, min_row=2, max_row=6)
    both = Reference(data, min_col=2, max_col=3, min_row=1, max_row=6)
    one = Reference(data, min_col=2, min_row=1, max_row=6)

    def add(chart, ref, name, anchor):
        chart.title = name
        chart.add_data(ref, titles_from_data=True)
        chart.set_categories(cats)
        chart.width, chart.height = 12, 6.5
        ws.add_chart(chart, anchor)

    add(BarChart(), both, 'Столбцы: продажи и расходы', 'A3')
    add(LineChart(), both, 'График', 'H3')
    pie = PieChart()
    pie.dataLabels = DataLabelList(showPercent=True)
    add(pie, one, 'Круговая с процентами', 'A17')
    bar = BarChart()
    bar.type = 'bar'
    add(bar, both, 'Линейчатая', 'H17')
    add(AreaChart(), one, 'С областями', 'A31')
    add(DoughnutChart(), one, 'Кольцевая', 'H31')

    # ---------- фильтр ----------
    ws = wb.create_sheet('Фильтр')
    ws.append(['Город', 'Товар', 'Сумма'])
    for row in [('Муром', 'болт', 120), ('Выкса', 'гайка', 80), ('Муром', 'шайба', 45), ('Владимир', 'болт', 200), ('Муром', 'гайка', 60), ('Выкса', 'болт', 150)]:
        ws.append(row)
    head(ws, 1, ['Город', 'Товар', 'Сумма'], [16, 14, 10])
    ws.auto_filter.ref = 'A1:C7'
    ws.auto_filter.add_filter_column(0, ['Муром'])
    for r in (3, 5, 7):
        ws.row_dimensions[r].hidden = True
    ws['E1'] = 'Отбор уже включён: видны только строки «Муром» (3 строки). Снимите отбор и отсортируйте по «Сумма».'
    ws['E3'], ws['F3'] = 'Итог видимых:', '=SUBTOTAL(9,C2:C7)'
    ws['E4'] = 'Должно быть 225 (при отборе «Муром») и 655 без отбора.'

    # ---------- таблица, проверка данных, ссылки, примечания, рисунок ----------
    ws = wb.create_sheet('Объекты')
    title(ws, 'Умная таблица, список в ячейке, ссылки, примечание, рисунок')
    for r, row in enumerate([('Код', 'Название', 'Цена'), (1, 'Болт', 5), (2, 'Гайка', 2), (3, 'Шайба', 1)], 3):
        for c, v in enumerate(row, 1):
            ws.cell(r, c, v)
    table = Table(displayName='Крепёж', ref='A3:C6')
    table.tableStyleInfo = TableStyleInfo(name='TableStyleMedium2', showRowStripes=True)
    ws.add_table(table)
    for col, w in zip('ABCD', (16, 22, 12, 50)):
        ws.column_dimensions[col].width = w
    ws['D3'] = '← таблица с полосами и кнопками фильтра'
    ws['A9'], ws['B9'] = 'Выберите:', 'да'
    dv = DataValidation(type='list', formula1='"да,нет,не знаю"', allow_blank=True, showErrorMessage=True, error='Только из списка')
    ws.add_data_validation(dv)
    dv.add('B9')
    ws['D9'] = '← список из трёх значений; чужое не принимается'
    ws['A10'], ws['B10'] = 'Число 1–100:', 50
    num = DataValidation(type='whole', operator='between', formula1='1', formula2='100', showErrorMessage=True, error='Нужно целое от 1 до 100')
    ws.add_data_validation(num)
    num.add('B10')
    ws['A12'] = 'Сайт'
    ws['A12'].hyperlink = 'https://example.com'
    ws['A12'].style = 'Hyperlink'
    ws['A13'] = 'Перейти к формулам'
    ws['A13'].hyperlink = Hyperlink(ref='A13', location="'Формулы'!A1")
    ws['A13'].style = 'Hyperlink'
    ws['A14'] = 'Наведите на меня'
    ws['A14'].comment = Comment('Это примечание. Должен быть значок в углу ячейки и текст при наведении.', 'Проверка')
    ws['D14'] = '← примечание'
    ws.add_image(XImage(picture()), 'A17')
    ws['D17'] = '← рисунок: зелёный, с жёлтым кругом и белым треугольником'

    # ---------- группы, скрытое, закрепление, печать ----------
    ws = wb.create_sheet('Строки и печать')
    title(ws, 'Шапка закреплена; строки 6–9 сгруппированы; строка 12 и столбец E скрыты')
    head(ws, 2, ['№', 'Квартал', 'Месяц 1', 'Месяц 2', 'Скрытый', 'Итого'], [6, 14, 11, 11, 11, 11])
    for r in range(3, 61):
        ws.append([r - 2, f'К{(r - 3) % 4 + 1}', r, r + 1, 'не видно', f'=C{r}+D{r}'])
    ws.freeze_panes = 'C3'
    ws.row_dimensions.group(6, 9, outline_level=1)
    ws.row_dimensions[12].hidden = True
    ws.column_dimensions['E'].hidden = True
    ws.print_title_rows = '2:2'
    ws.print_area = 'A1:F60'
    ws.page_setup.orientation = 'landscape'
    ws.page_setup.paperSize = 9
    ws.oddHeader.center.text = 'ENS-Table: проверка печати'
    ws.oddFooter.right.text = 'Лист &P из &N'

    ws = wb.create_sheet('Защита')
    ws['A1'], ws['A3'], ws['B3'] = 'Лист защищён без пароля: A3 менять нельзя, B3 можно.', 'нельзя менять', 'можно менять'
    ws.column_dimensions['A'].width = ws.column_dimensions['B'].width = 24
    ws['B3'].protection = Protection(locked=False)
    ws['B3'].fill = PatternFill('solid', fgColor='E2EFDA')
    ws.protection.sheet = True

    hidden = wb.create_sheet('Скрытый лист')
    hidden['A1'] = 'Этот лист был скрыт: вы его открыли командой «Показать лист».'
    hidden.sheet_state = 'hidden'

    # ---------- первый лист: что проверять ----------
    start.column_dimensions['A'].width = 22
    start.column_dimensions['B'].width = 100
    title(start, 'Проверка ENS-Table: один файл, все листы')
    start['A2'] = 'Книга должна открыться на листе «Формулы», а не на этом: он был активным при сохранении.'
    start['A2'].font = Font(bold=True, color='C00000')
    head(start, 4, ['Лист', 'Что должно быть'])
    for r, row in enumerate([
        ('Формулы', 'В столбце «Совпало?» везде зелёное «да».'),
        ('Новее Excel 2016', 'В ENS-Table «да»; в Excel 2016 #ИМЯ? (это не ошибка программы).'),
        ('Новое в 2.x', 'В столбце «Совпало?» везде «да»; у сумм знак слева, рубль справа.'),
        ('Форматы', 'Вид ячеек в столбце B совпадает с описанием в C.'),
        ('Условное', 'Заливки, шкала, гистограммы, значки по подписям в строке 2.'),
        ('Диаграммы', 'Шесть диаграмм разных видов.'),
        ('Фильтр', 'Отбор «Муром» уже включён, итог 225.'),
        ('Объекты', 'Таблица, выпадающий список, ссылки, примечание, рисунок.'),
        ('Строки и печать', 'Закреплённая шапка, группа строк, скрытые строка и столбец; предпросмотр печати: альбомная, шапка на каждой странице, колонтитулы.'),
        ('Защита', 'A3 не редактируется, B3 редактируется.'),
        ('Скрытый лист', 'Не виден среди вкладок; показывается командой по правому щелчку.'),
        ('Сохранение', 'Сохраните копию, откройте снова: всё должно остаться как было.'),
    ], 5):
        for c, v in enumerate(row, 1):
            cell = start.cell(r, c, v)
            cell.border, cell.alignment = BOX, Alignment(wrap_text=True, vertical='top')

    wb.active = wb.sheetnames.index('Формулы')
    for s in wb.worksheets:
        s.sheet_view.tabSelected = s.title == 'Формулы'
    wb.calculation = CalcProperties(fullCalcOnLoad=True)
    path = os.path.join(out_dir, 'ENS-Table-проверка.xlsx')
    wb.save(path)
    relative_links(path)


def macro_book():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = 'Макросы'
    wb.code_name = 'ThisWorkbook'
    ws.sheet_properties.codeName = 'Sheet1'
    ws.column_dimensions['A'].width = 34
    ws.column_dimensions['B'].width = 30
    ws.column_dimensions['C'].width = 70
    title(ws, 'Проверка макросов: разрешите макросы, затем запускайте по списку')
    ws['A2'], ws['B2'] = 'Измените эту ячейку →', 'было'
    ws['B2'].fill = PatternFill('solid', fgColor='FFF2CC')
    ws['C2'].font = NOTE
    ws['D2'] = '← после изменения B2 в C2 должно появиться «изменено» (событие листа)'
    ws['A3'], ws['B3'] = 'Функция из макроса в формуле:', "=УдвоитьСумму('Данные'!B2:B6)"
    ws['C3'] = 'Должно быть 300'
    head(ws, 5, ['Макрос (Разработчик → Макросы, Alt+F8)', 'Нужно разрешение?', 'Что должно быть'])
    for r, row in enumerate([
        ('ПроверитьВсё', 'нет', 'Лист «Результаты»: в столбце D везде «да»; окно «Готово».'),
        ('Окна', 'нет', 'Окно ввода, затем вопрос Да/Нет.'),
        ('ОформитьДанные', 'нет', 'Лист «Данные»: шапка, рамки, формат. Ctrl+Z отменяет всё разом.'),
        ('ПостроитьДиаграмму', 'нет', 'На листе «Данные» появляется диаграмма «Из макроса».'),
        ('СписокФайлов', 'да (папка)', 'Число файлов в папке книги. Только установленная программа.'),
        ('КопияЛиста', 'да (запись файла)', 'Рядом с книгой появляется «Данные-копия.xlsx». Только установленная программа.'),
        ('ЧерновикПисьма', 'да (письмо)', 'Черновик в почтовой программе; ничего не отправляется.'),
    ], 6):
        for c, v in enumerate(row, 1):
            cell = ws.cell(r, c, v)
            cell.border, cell.alignment = BOX, Alignment(wrap_text=True, vertical='top')
    data_sheet(wb)
    res = wb.create_sheet('Результаты')
    head(res, 1, ['Что проверяли', 'Получено', 'Должно быть', 'Совпало?'], [36, 20, 20, 11])
    wb.calculation = CalcProperties(fullCalcOnLoad=True)
    buf = io.BytesIO()
    wb.save(buf)
    with open(os.path.join(here, 'vbaProject.bin'), 'rb') as f:
        project = f.read()
    path = os.path.join(out_dir, 'ENS-Table-проверка-макросы.xlsm')
    with zipfile.ZipFile(buf) as zin, zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == '[Content_Types].xml':
                data = data.replace(b'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml', b'application/vnd.ms-excel.sheet.macroEnabled.main+xml')
                data = data.replace(b'</Types>', b'<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>')
            if item.filename == 'xl/_rels/workbook.xml.rels':
                data = data.replace(b'</Relationships>', b'<Relationship Id="rIdVba" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>')
            zout.writestr(item, data)
        zout.writestr('xl/vbaProject.bin', project)


plain_book()
macro_book()
print('готово')
