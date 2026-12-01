#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
# Генератор «выгрузки из 1С» для проверки открытия больших xlsx (ADR-027): только стандартная библиотека Python.
# Повторяет устройство настоящей выгрузки: один лист, XML с отступами табами, неверный <dimension ref="R404123"/>, calcPr refMode="R1C1",
# миллионы пустых ячеек t="e" без значения, сотни тысяч объединённых ячеек (A:G, D:G), группировка строк трёх уровней, почти все строки скрыты и свёрнуты.
# Все данные выдуманные (случайные «Клиент 123», «К123456»): ничего из рабочих данных. Размер задаётся числом строк.
#
#   python3 tools/gen-1c-like.py 4000 /tmp/1c-small.xlsx        # быстро (≈0,1 МБ), для проверок
#   python3 tools/gen-1c-like.py 404000 /tmp/1c-full.xlsx       # как настоящая выгрузка: ≈400 МБ XML, ≈30 МБ файл, открытие ≈10 с
import random
import sys
import zipfile
from xml.sax.saxutils import escape

rows = int(sys.argv[1]) if len(sys.argv) > 1 else 4000
out = sys.argv[2] if len(sys.argv) > 2 else "1c-like.xlsx"
COLS = 18
rnd = random.Random(1)
letters = [chr(ord("A") + i) for i in range(COLS)]

strings: list[str] = []
index: dict[str, int] = {}
def sst(text: str) -> int:
    if text not in index:
        index[text] = len(strings)
        strings.append(text)
    return index[text]

sheet = ['<?xml version="1.0" encoding="UTF-8"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">\n',
         f'\t<dimension ref="R{rows + 14}"/>\n\t<sheetViews>\n\t\t<sheetView workbookViewId="0"/>\n\t</sheetViews>\n\t<sheetFormatPr defaultRowHeight="15" outlineLevelRow="3"/>\n\t<sheetData>\n']
merges: list[str] = []
for r in range(1, rows + 1):
    level = 1 if r % 100 == 0 else (2 if r % 2 else 3)
    hidden = ' hidden="true"' if r % 250 else ""
    collapsed = ' collapsed="true"' if r % 100 == 0 else ""
    sheet.append(f'\t\t<row r="{r}" outlineLevel="{level}"{hidden}{collapsed}>\n')
    # Ячейки: подпись (A..G объединена), число и пустые «ошибки» без значения.
    sheet.append(f'\t\t\t<c r="A{r}" s="1" t="s"><v>{sst(f"(С-{r % 900}) Автомобиль Клиент {rnd.randint(1, 9999)}")}</v></c>\n')
    for c in range(1, 7):
        sheet.append(f'\t\t\t<c r="{letters[c]}{r}" s="2" t="e"/>\n')
    for c in range(7, COLS):
        if rnd.random() < 0.3:
            sheet.append(f'\t\t\t<c r="{letters[c]}{r}" s="3"><v>{rnd.randint(1, 99999) / 100}</v></c>\n')
        else:
            sheet.append(f'\t\t\t<c r="{letters[c]}{r}" s="2" t="e"/>\n')
    sheet.append("\t\t</row>\n")
    merges.append(f"A{r}:G{r}")
    if r % 3 == 0:
        merges.append(f"H{r}:I{r}")
sheet.append("\t</sheetData>\n")
sheet.append(f'\t<mergeCells count="{len(merges)}">\n' + "".join(f'\t\t<mergeCell ref="{m}"/>\n' for m in merges) + "\t</mergeCells>\n</worksheet>\n")

styles = ('<?xml version="1.0" encoding="UTF-8"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
          '<fonts count="1"><font><sz val="8"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
          '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
          '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
          '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>'
          '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')
shared = ('<?xml version="1.0" encoding="UTF-8"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="%d" uniqueCount="%d">\n' % (len(strings), len(strings))
          + "".join(f"\t<si><t>{escape(s)}</t></si>\n" for s in strings) + "</sst>")
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>')
    z.writestr("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
    z.writestr("xl/workbook.xml", '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Лист_1" sheetId="1" r:id="rId1"/></sheets><calcPr refMode="R1C1"/></workbook>')
    z.writestr("xl/_rels/workbook.xml.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>')
    z.writestr("xl/styles.xml", styles)
    z.writestr("xl/sharedStrings.xml", shared)
    z.writestr("xl/worksheets/sheet1.xml", "".join(sheet))
print(f"{out}: {rows} строк, {len(merges)} объединений")
