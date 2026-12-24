# SPDX-License-Identifier: AGPL-3.0-or-later
"""tests/fixtures/keep.pptx: SmartArt, видео, вложенный объект и таблица со стилем — то, что ENS-Slides сохраняет как есть.
Запуск из корня: python3 app/slides/tests/make_keep.py (python-pptx 1.0)."""
import io
import os
import zipfile

from pptx import Presentation
from pptx.util import Emu

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'keep.pptx')
prs = Presentation()
prs.slide_width, prs.slide_height = Emu(12192000), Emu(6858000)
s = prs.slides.add_slide(prs.slide_layouts[6])
s.shapes.add_movie(io.BytesIO(b'\x00\x00\x00\x18ftypmp42' + b'\x00' * 64), Emu(500000), Emu(500000), Emu(3000000), Emu(2000000), mime_type='video/mp4')
s.shapes.add_ole_object(io.BytesIO(b'PK\x05\x06' + b'\x00' * 18), 'Excel.Sheet.12', Emu(4000000), Emu(500000), Emu(2000000), Emu(1500000))
s.shapes.add_table(2, 2, Emu(500000), Emu(3000000), Emu(5000000), Emu(1000000))
buf = io.BytesIO()
prs.save(buf)

REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
DGM = 'http://schemas.openxmlformats.org/drawingml/2006/diagram'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
CT = 'application/vnd.openxmlformats-officedocument.drawingml.diagram'
frame = (f'<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="20" name="Схема 1"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>'
         f'<p:xfrm><a:off x="6500000" y="3000000"/><a:ext cx="4000000" cy="2500000"/></p:xfrm><a:graphic><a:graphicData uri="{DGM}">'
         f'<dgm:relIds xmlns:dgm="{DGM}" xmlns:r="{REL}" r:dm="rId21" r:lo="rId22" r:qs="rId23" r:cs="rId24"/></a:graphicData></a:graphic></p:graphicFrame>')
data = (f'<dgm:dataModel xmlns:dgm="{DGM}" xmlns:a="{A}"><dgm:ptLst/><dgm:extLst><a:ext uri="http://schemas.microsoft.com/office/drawing/2008/diagram">'
        '<dsp:dataModelExt xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" relId="rId25"/></a:ext></dgm:extLst></dgm:dataModel>')
parts = {'data': (data, 'diagramData', REL + '/diagramData', 21),
         'layout': (f'<dgm:layoutDef xmlns:dgm="{DGM}"/>', 'diagramLayout', REL + '/diagramLayout', 22),
         'quickStyle': (f'<dgm:styleDef xmlns:dgm="{DGM}"/>', 'diagramStyle', REL + '/diagramQuickStyle', 23),
         'colors': (f'<dgm:colorsDef xmlns:dgm="{DGM}"/>', 'diagramColors', REL + '/diagramColors', 24),
         'drawing': ('<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram"/>', None, 'http://schemas.microsoft.com/office/2007/relationships/diagramDrawing', 25)}

src = zipfile.ZipFile(buf)
with zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED) as z:
    for name in src.namelist():
        x = src.read(name)
        if name == 'ppt/slides/slide1.xml':
            x = x.replace(b'</p:spTree>', frame.encode() + b'</p:spTree>')
        if name == 'ppt/slides/_rels/slide1.xml.rels':
            rels = ''.join(f'<Relationship Id="rId{n}" Type="{t}" Target="../diagrams/{k}1.xml"/>' for k, (_, _, t, n) in parts.items())
            x = x.replace(b'</Relationships>', rels.encode() + b'</Relationships>')
        if name == '[Content_Types].xml':
            over = ''.join(f'<Override PartName="/ppt/diagrams/{k}1.xml" ContentType="{f"{CT}{c[7:]}+xml" if c else "application/vnd.ms-office.drawingml.diagramDrawing+xml"}"/>' for k, (_, c, _, _) in parts.items())
            x = x.replace(b'</Types>', over.encode() + b'</Types>')
        z.writestr(name, x)
    for k, (body, _, _, _) in parts.items():
        z.writestr(f'ppt/diagrams/{k}1.xml', body)
