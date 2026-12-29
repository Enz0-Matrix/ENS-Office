# SPDX-License-Identifier: AGPL-3.0-or-later
"""Собирает docs/test-files/ENS-Slides-проверка-SmartArt.pptx: схема SmartArt с готовым рисунком (dsp:drawing).
Отдельный файл: SmartArt составлен вручную, а не PowerPoint, и тот может предложить «восстановить» такой файл.
Запуск из корня: python3 app/slides/tests/make_check_smartart.py (python-pptx 1.0)."""
import io
import os
import zipfile

from pptx import Presentation
from pptx.util import Emu, Pt

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'docs', 'test-files', 'ENS-Slides-проверка-SmartArt.pptx')
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
DGM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram'
DSP = 'http://schemas.microsoft.com/office/drawing/2008/diagram'
CT = 'application/vnd.openxmlformats-officedocument.drawingml.diagram'
ITEMS = [('homePlate', 'accent1', 'Идея', 0), ('chevron', 'accent2', 'План', 2900000), ('chevron', 'accent6', 'Итог', 5800000)]

prs = Presentation()
prs.slide_width, prs.slide_height = Emu(12192000), Emu(6858000)
s = prs.slides.add_slide(prs.slide_layouts[6])
note = s.shapes.add_textbox(Emu(600000), Emu(400000), Emu(11000000), Emu(1200000))
note.text_frame.word_wrap = True
note.text_frame.text = 'SmartArt: должны быть видны три фигуры «Идея», «План», «Итог». Схема двигается целиком; после сохранения остаётся SmartArt.'
note.text_frame.paragraphs[0].runs[0].font.size = Pt(20)
buf = io.BytesIO()
prs.save(buf)

frame = (f'<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="20" name="Схема 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>'
         f'<p:xfrm><a:off x="1900000" y="2500000"/><a:ext cx="8400000" cy="2000000"/></p:xfrm><a:graphic><a:graphicData uri="{DGM}">'
         f'<dgm:relIds xmlns:dgm="{DGM}" xmlns:r="{R}" r:dm="rId21" r:lo="rId22" r:qs="rId23" r:cs="rId24"/></a:graphicData></a:graphic></p:graphicFrame>')

points = '<dgm:pt modelId="0" type="doc"/>' + ''.join(
    f'<dgm:pt modelId="{i}"><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ru-RU"/><a:t>{t}</a:t></a:r></a:p></dgm:t></dgm:pt>'
    for i, (_, _, t, _) in enumerate(ITEMS, 1))
links = ''.join(f'<dgm:cxn modelId="{10 + i}" srcId="0" destId="{i}" srcOrd="{i - 1}" destOrd="0"/>' for i in range(1, len(ITEMS) + 1))
data = (f'<dgm:dataModel xmlns:dgm="{DGM}" xmlns:a="{A}"><dgm:ptLst>{points}</dgm:ptLst><dgm:cxnLst>{links}</dgm:cxnLst><dgm:bg/><dgm:whole/>'
        f'<dgm:extLst><a:ext uri="{DSP}"><dsp:dataModelExt xmlns:dsp="{DSP}" relId="rId25"/></a:ext></dgm:extLst></dgm:dataModel>')

shapes = ''.join(
    f'<dsp:sp modelId="{i}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr><a:xfrm><a:off x="{x}" y="400000"/><a:ext cx="2600000" cy="1200000"/></a:xfrm>'
    f'<a:prstGeom prst="{geom}"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="{color}"/></a:solidFill></dsp:spPr>'
    f'<dsp:style><a:lnRef idx="0"><a:schemeClr val="lt1"/></a:lnRef><a:fillRef idx="1"><a:schemeClr val="{color}"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="lt1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></dsp:style>'
    f'<dsp:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="ru-RU" sz="2400"/><a:t>{text}</a:t></a:r></a:p></dsp:txBody>'
    f'<dsp:txXfrm><a:off x="{x + 500000}" y="600000"/><a:ext cx="1600000" cy="800000"/></dsp:txXfrm></dsp:sp>'
    for i, (geom, color, text, x) in enumerate(ITEMS, 1))
drawing = (f'<dsp:drawing xmlns:dsp="{DSP}" xmlns:a="{A}"><dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>'
           f'{shapes}</dsp:spTree></dsp:drawing>')

# часть: (содержимое, тип содержимого, вид связи, номер связи)
parts = {
    'data': (data, f'{CT}Data+xml', f'{R}/diagramData', 21),
    'layout': (f'<dgm:layoutDef xmlns:dgm="{DGM}" xmlns:a="{A}"><dgm:layoutNode name="root"/></dgm:layoutDef>', f'{CT}Layout+xml', f'{R}/diagramLayout', 22),
    'quickStyle': (f'<dgm:styleDef xmlns:dgm="{DGM}"/>', f'{CT}Style+xml', f'{R}/diagramQuickStyle', 23),
    'colors': (f'<dgm:colorsDef xmlns:dgm="{DGM}"/>', f'{CT}Colors+xml', f'{R}/diagramColors', 24),
    'drawing': (drawing, 'application/vnd.ms-office.drawingml.diagramDrawing+xml', 'http://schemas.microsoft.com/office/2007/relationships/diagramDrawing', 25),
}

src = zipfile.ZipFile(buf)
with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as z:
    for name in src.namelist():
        x = src.read(name)
        if name == 'ppt/slides/slide1.xml':
            x = x.replace(b'</p:spTree>', frame.encode() + b'</p:spTree>')
        if name == 'ppt/slides/_rels/slide1.xml.rels':
            x = x.replace(b'</Relationships>', ''.join(f'<Relationship Id="rId{n}" Type="{t}" Target="../diagrams/{k}1.xml"/>' for k, (_, _, t, n) in parts.items()).encode() + b'</Relationships>')
        if name == '[Content_Types].xml':
            x = x.replace(b'</Types>', ''.join(f'<Override PartName="/ppt/diagrams/{k}1.xml" ContentType="{c}"/>' for k, (_, c, _, _) in parts.items()).encode() + b'</Types>')
        z.writestr(name, x)
    for k, (body, _, _, _) in parts.items():
        z.writestr(f'ppt/diagrams/{k}1.xml', body)
print('готово')
