# SPDX-License-Identifier: AGPL-3.0-or-later
"""Создаёт tests/fixtures/custgeom.pptx: произвольные фигуры (custGeom) для проверки чтения.
Слайд 1: ломаная звезда, фигура с дугой arcTo и кривыми, контур без заливки; слайд 2: фигура с формулой (gdLst), её рисуют прямоугольником.
Запуск из app/slides: python3 tests/make_custgeom.py (python-pptx 1.0)."""
import os
from lxml import etree
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.oxml.ns import qn
from pptx.util import Emu

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'custgeom.pptx')
NS = 'http://schemas.openxmlformats.org/drawingml/2006/main'


def cust(shape, xml):
    sppr = shape._element.spPr
    old = sppr.find(qn('a:prstGeom'))
    new = etree.fromstring(f'<a:custGeom xmlns:a="{NS}"><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/>{xml}</a:custGeom>')
    old.addprevious(new)
    sppr.remove(old)


def add(slide, x, y, w, h, color):
    s = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Emu(x), Emu(y), Emu(w), Emu(h))
    s.fill.solid()
    s.fill.fore_color.rgb = RGBColor.from_string(color)
    return s


p = Presentation()
p.slide_width, p.slide_height = Emu(12192000), Emu(6858000)
s1 = p.slides.add_slide(p.slide_layouts[6])
star = add(s1, 600000, 600000, 3000000, 3000000, 'E86A1C')
cust(star, '<a:pathLst><a:path w="100" h="100"><a:moveTo><a:pt x="50" y="0"/></a:moveTo><a:lnTo><a:pt x="62" y="38"/></a:lnTo><a:lnTo><a:pt x="100" y="38"/></a:lnTo><a:lnTo><a:pt x="69" y="60"/></a:lnTo><a:lnTo><a:pt x="81" y="100"/></a:lnTo><a:lnTo><a:pt x="50" y="76"/></a:lnTo><a:lnTo><a:pt x="19" y="100"/></a:lnTo><a:lnTo><a:pt x="31" y="60"/></a:lnTo><a:lnTo><a:pt x="0" y="38"/></a:lnTo><a:lnTo><a:pt x="38" y="38"/></a:lnTo><a:close/></a:path></a:pathLst>')
pie = add(s1, 4500000, 600000, 3000000, 3000000, '1F6FB5')
# сектор круга: из центра к правой точке, дуга на 270 градусов, назад в центр
cust(pie, '<a:pathLst><a:path w="1000" h="1000"><a:moveTo><a:pt x="500" y="500"/></a:moveTo><a:lnTo><a:pt x="1000" y="500"/></a:lnTo><a:arcTo wR="500" hR="500" stAng="0" swAng="16200000"/><a:close/></a:path></a:pathLst>')
wave = add(s1, 8400000, 600000, 3200000, 3000000, '3A9D5D')
cust(wave, '<a:pathLst><a:path w="100" h="100"><a:moveTo><a:pt x="0" y="50"/></a:moveTo><a:cubicBezTo><a:pt x="25" y="0"/><a:pt x="25" y="0"/><a:pt x="50" y="50"/></a:cubicBezTo><a:quadBezTo><a:pt x="75" y="100"/><a:pt x="100" y="50"/></a:quadBezTo><a:lnTo><a:pt x="100" y="100"/></a:lnTo><a:lnTo><a:pt x="0" y="100"/></a:lnTo><a:close/></a:path></a:pathLst>')
two = add(s1, 600000, 4000000, 5000000, 2400000, 'F2C94C')
cust(two, '<a:pathLst><a:path w="100" h="100"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="100" y="0"/></a:lnTo><a:lnTo><a:pt x="100" y="100"/></a:lnTo><a:close/></a:path><a:path w="100" h="100" fill="none"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="0" y="100"/></a:lnTo><a:lnTo><a:pt x="100" y="100"/></a:lnTo></a:path></a:pathLst>')
s2 = p.slides.add_slide(p.slide_layouts[6])
f = add(s2, 600000, 600000, 4000000, 3000000, '6B7485')
cust(f, '<a:pathLst><a:path w="100" h="100"><a:moveTo><a:pt x="0" y="0"/></a:moveTo><a:lnTo><a:pt x="r" y="0"/></a:lnTo><a:lnTo><a:pt x="r" y="b"/></a:lnTo><a:close/></a:path></a:pathLst>')
p.save(OUT)
