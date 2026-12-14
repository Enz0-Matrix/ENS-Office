# SPDX-License-Identifier: AGPL-3.0-or-later
"""Создаёт tests/fixtures/effects.pptx: фигуры с эффектами, которые ENS-Slides пока не показывает (свечение, отражение,
мягкие края, 3D-поворот, скос) и тень с собственными параметрами. Файл проверяет, что они сохраняются без изменений.
Запуск из app/slides: python3 tests/make_effects.py (python-pptx 1.0)."""
import os
from lxml import etree
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.oxml.ns import qn
from pptx.util import Emu

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'effects.pptx')
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
p = Presentation()
p.slide_width, p.slide_height = Emu(12192000), Emu(6858000)
s = p.slides.add_slide(p.slide_layouts[6])
sh = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Emu(900000), Emu(900000), Emu(4000000), Emu(2500000))
sh.fill.solid()
sh.fill.fore_color.rgb = RGBColor(0x1F, 0x6F, 0xB5)
sppr = sh._element.spPr
for xml in (
    f'<a:effectLst xmlns:a="{A}"><a:outerShdw blurRad="190500" dist="127000" dir="5400000" algn="t" rotWithShape="0"><a:srgbClr val="112233"><a:alpha val="55000"/></a:srgbClr></a:outerShdw><a:glow rad="139700"><a:srgbClr val="FFB400"><a:alpha val="40000"/></a:srgbClr></a:glow><a:reflection blurRad="6350" stA="50000" endA="300" endPos="55000" dist="0" dir="5400000" sy="-100000" algn="bl" rotWithShape="0"/><a:softEdge rad="63500"/></a:effectLst>',
    f'<a:scene3d xmlns:a="{A}"><a:camera prst="perspectiveLeft"><a:rot lat="300000" lon="19800000" rev="0"/></a:camera><a:lightRig rig="threePt" dir="t"/></a:scene3d>',
    f'<a:sp3d xmlns:a="{A}" extrusionH="76200"><a:bevelT w="63500" h="25400"/></a:sp3d>',
):
    sppr.append(etree.fromstring(xml))
p.save(OUT)
