# SPDX-License-Identifier: AGPL-3.0-or-later
"""tests/fixtures/ph-two.pptx: макет «Два объекта» (у правой колонки idx=2, как у поля даты в образце), пятиугольник,
сердце и фигура, которой редактор не знает. Запуск из app/slides: python3 tests/make_ph.py (python-pptx 1.0)."""
import os

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Emu

prs = Presentation()
s = prs.slides.add_slide(prs.slide_layouts[3])
s.shapes.title.text = 'Два объекта'
s.placeholders[1].text = 'слева'
s.placeholders[2].text = 'справа'
for i, g in enumerate([MSO_SHAPE.REGULAR_PENTAGON, MSO_SHAPE.HEART, MSO_SHAPE.CLOUD]):
    s.shapes.add_shape(g, Emu(500000 + i * 1500000), Emu(5200000), Emu(1200000), Emu(1200000))
prs.save(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'ph-two.pptx'))
