#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Собирает пример: Топливо.xlsm (данные и макрос) и шаблон ведомости. Нужны openpyxl и python-docx.
Проект VBA пишется скриптом (../build_vbaproject.py) и в настоящем Excel не открывался."""
import io, os, sys, zipfile, datetime, uuid
import openpyxl, docx

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(here))
from build_vbaproject import build_dir, compress, cfb

rows = [('Дата', 'Водитель', 'Машина', 'Маршрут', 'Км', 'Норма, л/100 км', 'Цена литра, руб.', 'Литры', 'Сумма, руб.')]
for day, who, car, route, km, norm, price in [
    (1, 'Иванов И.И.', 'ГАЗель А101АА', 'Склад — Муром', 280, 14.5, 62.40),
    (2, 'Петров П.П.', 'КАМАЗ В202ВВ', 'Склад — Владимир', 260, 32.0, 68.10),
    (3, 'Человекопауков П.П.', 'ГАЗель С303СС', 'Склад — Нижний Новгород', 320, 14.5, 62.40),
    (4, 'Иванов И.И.', 'ГАЗель А101АА', 'Склад — Выкса', 190, 14.5, 62.90),
    (5, 'Тонистарков Т.Т.', 'КАМАЗ Е404ЕЕ', 'Склад — Рязань', 410, 33.5, 68.10),
    (8, 'Петров П.П.', 'КАМАЗ В202ВВ', 'Склад — Арзамас', 240, 32.0, 68.40)]:
    rows.append((datetime.date(2026, 12, day), who, car, route, km, norm, price))

wb = openpyxl.Workbook()
ws = wb.active
ws.title = 'Рейсы'
for row in rows:
    ws.append(row)
for cell in ws['A'][1:]:
    cell.number_format = 'DD.MM.YYYY'
for col, width in zip('ABCDEFGHI', (12, 22, 16, 26, 8, 16, 17, 10, 14)):
    ws.column_dimensions[col].width = width
wb.create_sheet('Итоги')
buf = io.BytesIO()
wb.save(buf)

name = 'FuelReport'
src = open(os.path.join(here, name + '.bas'), encoding='utf-8').read().replace('\n', '\r\n').encode('cp1251')
project = ('ID="{%s}"\r\nModule=%s\r\nName="VBAProject"\r\nHelpContextID="0"\r\nVersionCompatible32="393222000"\r\n'
           % (str(uuid.uuid5(uuid.NAMESPACE_DNS, 'ens-office-transport')).upper(), name))
blob = cfb([('VBA/_VBA_PROJECT', bytes.fromhex('CC61FFFF000000')), ('VBA/dir', compress(build_dir([(name, src)]))),
            ('VBA/' + name, compress(src)), ('PROJECT', project.encode('cp1251'))])

with zipfile.ZipFile(buf) as zin, zipfile.ZipFile(os.path.join(here, 'Топливо.xlsm'), 'w', zipfile.ZIP_DEFLATED) as out:
    for item in zin.infolist():
        data = zin.read(item.filename)
        if item.filename == '[Content_Types].xml':
            data = data.replace(b'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
                                b'application/vnd.ms-excel.sheet.macroEnabled.main+xml')
            data = data.replace(b'</Types>', b'<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>')
        if item.filename == 'xl/_rels/workbook.xml.rels':
            data = data.replace(b'</Relationships>', b'<Relationship Id="rIdVba" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>')
        out.writestr(item.filename, data)
    out.writestr('xl/vbaProject.bin', blob)

doc = docx.Document()
for i, text in enumerate(['ВЕДОМОСТЬ РАСХОДА ТОПЛИВА', 'Составлена:', 'Расход по водителям:', '', 'Всего:', 'Составил: ____________________']):
    p = doc.add_paragraph(text)
    if i == 0:
        p.alignment = 1
        p.runs[0].bold = True
doc.save(os.path.join(here, 'Ведомость-шаблон.docx'))
print('готово')
