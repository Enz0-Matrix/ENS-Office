# SPDX-License-Identifier: AGPL-3.0-or-later
"""Создаёт tests/fixtures/pics.pptx: приёмы с рисунками и группами (свои картинки, без чужих материалов).
Слайд 1: параллелограмм с заливкой рисунком (blipFill в spPr), рисунок с обрезкой по фигуре «скруглённый прямоугольник»,
яркостью (a:lum) и резкостью −100% (a14:sharpenSoften), тень. Слайд 2: группа из трёх концентрических овалов, белых с прозрачностью 50%,
повёрнутая на 45 градусов; фоновая картинка слайда. Запуск из app/slides: python3 tests/make_pics.py (python-pptx 1.0)."""
import os
import struct
import tempfile
import zlib
from lxml import etree
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.oxml.ns import qn
from pptx.util import Emu

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'pics.pptx')
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
P = 'http://schemas.openxmlformats.org/presentationml/2006/main'


def png(path, w, h, pixel):
    raw = b''.join(b'\x00' + b''.join(bytes(pixel(x, y)) for x in range(w)) for y in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xFFFFFFFF)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


tmp = tempfile.mkdtemp(prefix='ens-pics-')
sunset = os.path.join(tmp, 'sunset.png')
png(sunset, 160, 90, lambda x, y: (int(255 - y * 1.2), int(120 + x * 0.5), int(60 + y * 2)))
checker = os.path.join(tmp, 'checker.png')
png(checker, 64, 64, lambda x, y: (240, 90, 30) if (x // 8 + y // 8) % 2 else (30, 110, 180))

prs = Presentation()
prs.slide_width, prs.slide_height = Emu(12192000), Emu(6858000)
s1 = prs.slides.add_slide(prs.slide_layouts[6])
# параллелограмм с заливкой рисунком
par = s1.shapes.add_shape(MSO_SHAPE.PARALLELOGRAM, Emu(600000), Emu(600000), Emu(3600000), Emu(5400000))
_, rid = s1.part.get_or_add_image_part(sunset)
sppr = par._element.spPr
sf = sppr.find(qn('a:solidFill'))
if sf is not None:
    sppr.remove(sf)
sppr.find(qn('a:prstGeom')).addnext(etree.fromstring(f'<a:blipFill xmlns:a="{A}" xmlns:r="{R}"><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>'))
par.line.fill.background()
# рисунок: скруглённый прямоугольник, яркость, резкость −100%, тень
pic = s1.shapes.add_picture(checker, Emu(5200000), Emu(900000), Emu(4800000), Emu(3000000))
pic._element.spPr.find(qn('a:prstGeom')).set('prst', 'roundRect')
blip = pic._element.find(qn('p:blipFill')).find(qn('a:blip'))
blip.append(etree.fromstring(f'<a:lum xmlns:a="{A}" bright="20000" contrast="-10000"/>'))
blip.append(etree.fromstring(f'<a:extLst xmlns:a="{A}"><a:ext uri="{{BEBA8EAE-BF5A-486C-A8C5-ECC9F3942E4B}}"><a14:imgProps xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main"><a14:imgLayer><a14:imgEffect><a14:sharpenSoften amount="-100000"/></a14:imgEffect></a14:imgLayer></a14:imgProps></a:ext></a:extLst>'))
pic._element.spPr.append(etree.fromstring(f'<a:effectLst xmlns:a="{A}"><a:outerShdw blurRad="190500" dist="127000" dir="2700000" algn="tl" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="40000"/></a:srgbClr></a:outerShdw></a:effectLst>'))

# слайд 2: группа овалов, повёрнутая, прозрачность 50%
s2 = prs.slides.add_slide(prs.slide_layouts[6])
_, rid2 = s2.part.get_or_add_image_part(sunset)
s2._element.find(qn('p:cSld')).insert(0, etree.fromstring(f'<p:bg xmlns:p="{P}" xmlns:a="{A}" xmlns:r="{R}"><p:bgPr><a:blipFill><a:blip r:embed="{rid2}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>'))
grp = s2.shapes.add_group_shape()
cx, cy = 6096000, 3429000
for d in (4800000, 3360000, 1920000):
    o = grp.shapes.add_shape(MSO_SHAPE.OVAL, Emu(cx - d // 2), Emu(cy - d // 2), Emu(d), Emu(d))
    o.fill.solid()
    o.fill.fore_color.rgb = RGBColor(255, 255, 255)
    o._element.spPr.find(qn('a:solidFill'))[0].append(etree.fromstring(f'<a:alpha xmlns:a="{A}" val="50000"/>'))
    o.line.fill.background()
grp._element.grpSpPr.find(qn('a:xfrm')).set('rot', str(45 * 60000))
prs.save(OUT)
