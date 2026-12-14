# SPDX-License-Identifier: AGPL-3.0-or-later
"""Создаёт tests/fixtures/lines.pptx: прозрачная заливка (a:alpha), градиент с прозрачностью и линии со стрелками на концах.
Слайд 1: полупрозрачный прямоугольник поверх цветного, градиент с прозрачными остановками, пять линий со стрелками
(triangle, stealth, diamond, oval, arrow; разные размеры). Запуск из app/slides: python3 tests/make_lines.py (python-pptx 1.0)."""
import os
from lxml import etree
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.oxml.ns import qn
from pptx.util import Emu, Pt

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'lines.pptx')
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
p = Presentation()
p.slide_width, p.slide_height = Emu(12192000), Emu(6858000)
s = p.slides.add_slide(p.slide_layouts[6])


def rect(x, y, w, h, color):
    r = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Emu(x), Emu(y), Emu(w), Emu(h))
    r.fill.solid()
    r.fill.fore_color.rgb = RGBColor.from_string(color)
    return r


rect(600000, 600000, 3000000, 2000000, 'E86A1C')
glass = rect(1800000, 1400000, 3000000, 2000000, '1F6FB5')
glass._element.spPr.find(qn('a:solidFill'))[0].append(etree.fromstring(f'<a:alpha xmlns:a="{A}" val="40000"/>'))
g = rect(6000000, 600000, 4000000, 2400000, '000000')
sppr = g._element.spPr
sppr.remove(sppr.find(qn('a:solidFill')))
grad = etree.fromstring(f'<a:gradFill xmlns:a="{A}"><a:gsLst><a:gs pos="0"><a:srgbClr val="3A9D5D"/></a:gs><a:gs pos="100000"><a:srgbClr val="3A9D5D"><a:alpha val="0"/></a:srgbClr></a:gs></a:gsLst><a:lin ang="0" scaled="0"/></a:gradFill>')
sppr.find(qn('a:prstGeom')).addnext(grad)
for i, (head, tail) in enumerate([('none', 'triangle'), ('oval', 'stealth'), ('diamond', 'arrow'), ('triangle', 'triangle'), ('none', 'oval')]):
    c = s.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Emu(900000), Emu(4000000 + i * 450000), Emu(5400000), Emu(4000000 + i * 450000))
    c.line.width = Pt(2 + i)
    c.line.color.rgb = RGBColor(0x1F, 0x2A, 0x44)
    ln = c._element.spPr.find(qn('a:ln'))
    size = ('sm', 'med', 'lg')[i % 3]
    ln.append(etree.fromstring(f'<a:headEnd xmlns:a="{A}" type="{head}" w="{size}" len="{size}"/>'))
    ln.append(etree.fromstring(f'<a:tailEnd xmlns:a="{A}" type="{tail}" w="{size}" len="{size}"/>'))
p.save(OUT)
