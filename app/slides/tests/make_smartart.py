# SPDX-License-Identifier: AGPL-3.0-or-later
"""tests/fixtures/smartart.pptx: keep.pptx, где у SmartArt есть готовый рисунок (dsp:drawing), как у PowerPoint.
Запуск из корня: python3 app/slides/tests/make_smartart.py."""
import os
import zipfile

FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')
NS = ('xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" '
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"')


def shape(x, geom, color, text, tx):
    return (f'<dsp:sp modelId="{x}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>'
            f'<a:xfrm><a:off x="{x}" y="600000"/><a:ext cx="1200000" cy="1000000"/></a:xfrm><a:prstGeom prst="{geom}"><a:avLst/></a:prstGeom></dsp:spPr>'
            f'<dsp:style><a:lnRef idx="2"><a:schemeClr val="lt1"/></a:lnRef><a:fillRef idx="1"><a:schemeClr val="{color}"/></a:fillRef>'
            '<a:effectRef idx="0"/><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></dsp:style>'
            '<dsp:txBody><a:bodyPr lIns="0" rIns="0" anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/>'
            f'<a:r><a:rPr lang="ru-RU" sz="1800"/><a:t>{text}</a:t></a:r></a:p></dsp:txBody>'
            f'<dsp:txXfrm><a:off x="{x + tx}" y="800000"/><a:ext cx="{1200000 - 2 * tx}" cy="600000"/></dsp:txXfrm></dsp:sp>')


drawing = (f'<dsp:drawing {NS}><dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>'
           + shape(0, 'homePlate', 'accent1', 'Идея', 100000)
           + shape(1400000, 'chevron', 'accent2', 'План', 250000)
           + shape(2800000, 'ellipse', 'accent3', 'Итог', 150000)
           + '</dsp:spTree></dsp:drawing>')

with zipfile.ZipFile(os.path.join(FIX, 'keep.pptx')) as src, zipfile.ZipFile(os.path.join(FIX, 'smartart.pptx'), 'w', zipfile.ZIP_DEFLATED) as z:
    for name in src.namelist():
        z.writestr(name, drawing if name == 'ppt/diagrams/drawing1.xml' else src.read(name))
