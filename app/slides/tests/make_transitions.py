# SPDX-License-Identifier: AGPL-3.0-or-later
"""Создаёт tests/fixtures/transitions.pptx: переходы PowerPoint 2010+ (p14) и автопереход.
Слайд 1: «Призма» (p14:prism, dir=r, 600 мс), автопереход через 700 мс, по щелчку не листается; слайд 2: «Переворот»;
слайд 3: «Водоворот» (в ENS-Slides заменяется выцветанием, с предупреждением); слайд 4: обычное «Выцветание» (p:fade).
Запуск из app/slides: python3 tests/make_transitions.py (python-pptx 1.0)."""
import os
from lxml import etree
from pptx import Presentation
from pptx.util import Emu, Pt

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'transitions.pptx')
P = 'http://schemas.openxmlformats.org/presentationml/2006/main'


def p14(kind, attrs, dur, adv):
    inner = f'<p14:{kind} {attrs}/>'
    return (f'<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:p="{P}">'
            f'<mc:Choice xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" Requires="p14"><p:transition spd="slow" p14:dur="{dur}" {adv}>{inner}</p:transition></mc:Choice>'
            f'<mc:Fallback><p:transition spd="slow" {adv}><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>')


prs = Presentation()
prs.slide_width, prs.slide_height = Emu(12192000), Emu(6858000)
specs = [('Призма', p14('prism', 'dir="r" isContent="1"', 600, 'advClick="0" advTm="700"')),
         ('Переворот', p14('flip', 'dir="l"', 600, '')),
         ('Водоворот', p14('vortex', 'dir="r"', 600, '')),
         ('Выцветание', f'<p:transition xmlns:p="{P}" spd="med"><p:fade/></p:transition>')]
for i, (name, xml) in enumerate(specs):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    tb = s.shapes.add_textbox(Emu(800000), Emu(2000000), Emu(10000000), Emu(2000000))
    tb.text_frame.text = f'{i + 1}. {name}'
    tb.text_frame.paragraphs[0].runs[0].font.size = Pt(60)
    s._element.append(etree.fromstring(xml))
prs.save(OUT)
