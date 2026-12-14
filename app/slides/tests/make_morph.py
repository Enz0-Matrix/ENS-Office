# SPDX-License-Identifier: AGPL-3.0-or-later
"""Создаёт tests/fixtures/morph.pptx: переход «Трансформация» (Morph, p159:morph) между двумя слайдами с одинаковыми именами объектов.
Слайд 1: три параллелограмма «Лента 1..3» на всю высоту, разнесены; слайд 2: они сведены к центру, другой цвет у «Лента 2», новый объект «Заголовок».
Переход на слайде 2 — Morph 1,5 с (с запасным выцветанием, как пишет PowerPoint). Запуск из app/slides: python3 tests/make_morph.py (python-pptx 1.0)."""
import os
from lxml import etree
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Emu, Pt

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'morph.pptx')
P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
W, H = 12192000, 6858000
prs = Presentation()
prs.slide_width, prs.slide_height = Emu(W), Emu(H)


def ribbons(slide, xs, colors, title=False):
    for i, (x, c) in enumerate(zip(xs, colors)):
        s = slide.shapes.add_shape(MSO_SHAPE.PARALLELOGRAM, Emu(x), Emu(0), Emu(3200000), Emu(H))
        s.name = f'Лента {i + 1}'
        s.fill.solid()
        s.fill.fore_color.rgb = RGBColor.from_string(c)
        s.line.fill.background()
    if title:
        t = slide.shapes.add_textbox(Emu(1500000), Emu(2900000), Emu(9000000), Emu(1000000))
        t.name = 'Заголовок'
        t.text_frame.text = 'Раскрытие'
        t.text_frame.paragraphs[0].runs[0].font.size = Pt(54)


s1 = prs.slides.add_slide(prs.slide_layouts[6])
ribbons(s1, [300000, 4500000, 8700000], ['E86A1C', '1F6FB5', '3A9D5D'])
s2 = prs.slides.add_slide(prs.slide_layouts[6])
cx = (W - 3200000) // 2
ribbons(s2, [cx - 500000, cx, cx + 500000], ['E86A1C', 'F2C94C', '3A9D5D'], title=True)
s2._element.append(etree.fromstring(
    f'<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:p="{P}">'
    '<mc:Choice xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" Requires="p159">'
    '<p:transition spd="slow" p14:dur="1500"><p159:morph option="byObject"/></p:transition></mc:Choice>'
    '<mc:Fallback><p:transition spd="slow"><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>'))
prs.save(OUT)
