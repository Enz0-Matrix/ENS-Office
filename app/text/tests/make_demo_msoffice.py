# Генератор демо-документа Word (разметка как у Microsoft Word 2021) для проверки открытия в ENS-Text.
import io, re, zipfile, copy, sys
from docx import Document
from docx.shared import Pt, Cm, RGBColor, Emu
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT, WD_TAB_LEADER, WD_BREAK, WD_UNDERLINE, WD_COLOR_INDEX, WD_LINE_SPACING
from docx.enum.section import WD_SECTION, WD_ORIENT
from docx.oxml import parse_xml
from docx.oxml.ns import qn, nsdecls
from PIL import Image, ImageDraw

OUT = sys.argv[1]
doc = Document()
st = doc.styles
st['Normal'].font.name = 'Calibri'; st['Normal'].font.size = Pt(11)
st['Normal'].element.rPr.rFonts.set(qn('w:eastAsia'), 'Calibri')

# ---------- картинки ----------
def img(name, color, text, size=(400, 260)):
    im = Image.new('RGB', size, color); d = ImageDraw.Draw(im)
    for i in range(0, size[0], 40): d.line([(i, 0), (i, size[1])], fill=(255, 255, 255), width=1)
    for i in range(0, size[1], 40): d.line([(0, i), (size[0], i)], fill=(255, 255, 255), width=1)
    d.ellipse([size[0]//2-60, size[1]//2-60, size[0]//2+60, size[1]//2+60], outline=(255, 255, 255), width=6)
    d.text((10, 10), text, fill=(255, 255, 255))
    b = io.BytesIO(); im.save(b, 'PNG'); b.seek(0); return b
IMGS = {k: img(k, c, k) for k, c in [('A', (200, 60, 60)), ('B', (50, 120, 200)), ('C', (60, 160, 90)), ('D', (230, 160, 30)), ('E', (130, 70, 170))]}

_pid = [100]
def anchor(par, key, w_cm, h_cm, wrap, behind=False, posH=('column', 'align', 'left'), posV=('paragraph', 'offset', 0), dist=(0.3, 0.2, 0.3, 0.2), name=''):
    """Плавающая картинка. wrap: square/tight/through/topAndBottom/none; behind: за текстом."""
    rId, _ = par.part.get_or_add_image(IMGS[key]); IMGS[key].seek(0)
    _pid[0] += 1; pid = _pid[0]
    cx, cy = int(w_cm * 360000), int(h_cm * 360000)
    d = [int(x * 360000) for x in dist]
    def pos(tag, p):
        rel, kind, val = p
        inner = f'<wp:align>{val}</wp:align>' if kind == 'align' else f'<wp:posOffset>{int(val*360000)}</wp:posOffset>'
        return f'<wp:{tag} relativeFrom="{rel}">{inner}</wp:{tag}>'
    if wrap == 'square': w = '<wp:wrapSquare wrapText="bothSides"/>'
    elif wrap in ('tight', 'through'):
        w = f'<wp:wrap{wrap.capitalize()} wrapText="bothSides"><wp:wrapPolygon edited="0"><wp:start x="0" y="0"/><wp:lineTo x="0" y="21600"/><wp:lineTo x="21600" y="21600"/><wp:lineTo x="21600" y="0"/><wp:lineTo x="0" y="0"/></wp:wrapPolygon></wp:wrap{wrap.capitalize()}>'
    elif wrap == 'topAndBottom': w = '<wp:wrapTopAndBottom/>'
    else: w = '<wp:wrapNone/>'
    xml = f'''<w:r {nsdecls('w','wp','a','pic','r')}><w:drawing>
<wp:anchor distT="{d[1]}" distB="{d[3]}" distL="{d[0]}" distR="{d[2]}" simplePos="0" relativeHeight="{251650000+pid}" behindDoc="{1 if behind else 0}" locked="0" layoutInCell="1" allowOverlap="1">
<wp:simplePos x="0" y="0"/>{pos('positionH', posH)}{pos('positionV', posV)}<wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>{w}
<wp:docPr id="{pid}" name="{name or 'Рисунок '+str(pid)}" descr="{name}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>
<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="{pid}" name="{key}.png"/><pic:cNvPicPr/></pic:nvPicPr>
<pic:blipFill><a:blip r:embed="{rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>'''
    par._p.append(parse_xml(xml))

def inline_img(par, key, w_cm):
    IMGS[key].seek(0); par.add_run().add_picture(IMGS[key], width=Cm(w_cm))

def textbox(par, text, w_cm, h_cm, posH, posV, fill='FFF2CC', wrap='square'):
    """Надпись (фигура с текстом), плавающая."""
    _pid[0] += 1; pid = _pid[0]
    cx, cy = int(w_cm*360000), int(h_cm*360000)
    def pos(tag, p):
        rel, kind, val = p
        inner = f'<wp:align>{val}</wp:align>' if kind == 'align' else f'<wp:posOffset>{int(val*360000)}</wp:posOffset>'
        return f'<wp:{tag} relativeFrom="{rel}">{inner}</wp:{tag}>'
    w = '<wp:wrapSquare wrapText="bothSides"/>' if wrap == 'square' else '<wp:wrapNone/>'
    xml = f'''<w:r {nsdecls('w','wp','a','r') + ' xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"'}><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="{251660000+pid}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">
<wp:simplePos x="0" y="0"/>{pos('positionH', posH)}{pos('positionV', posV)}<wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>{w}<wp:docPr id="{pid}" name="Надпись {pid}"/><wp:cNvGraphicFramePr/>
<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/>
<wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="{fill}"/></a:solidFill><a:ln w="19050"><a:solidFill><a:srgbClr val="BF9000"/></a:solidFill></a:ln></wps:spPr>
<wps:txbx><w:txbxContent><w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">{text}</w:t></w:r></w:p></w:txbxContent></wps:txbx><wps:bodyPr rot="0" vert="horz" wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="t"/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>'''
    par._p.append(parse_xml(xml))

# ---------- диаграммы (части добавляются при упаковке) ----------
CHARTS = []
def chart_inline(par, kind, w_cm, h_cm):
    n = len(CHARTS) + 1; CHARTS.append(kind); _pid[0] += 1; pid = _pid[0]
    cx, cy = int(w_cm*360000), int(h_cm*360000)
    xml = f'''<w:r {nsdecls('w','wp','a','r')} xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>
<wp:docPr id="{pid}" name="Диаграмма {n}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rIdChart{n}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'''
    par._p.append(parse_xml(xml))

def chart_xml(kind):
    cats = ['Январь', 'Февраль', 'Март', 'Апрель']
    def cat():
        pts = ''.join(f'<c:pt idx="{i}"><c:v>{c}</c:v></c:pt>' for i, c in enumerate(cats))
        return f'<c:cat><c:strRef><c:f>Лист1!$A$2:$A$5</c:f><c:strCache><c:ptCount val="{len(cats)}"/>{pts}</c:strCache></c:strRef></c:cat>'
    def val(vs, col):
        pts = ''.join(f'<c:pt idx="{i}"><c:v>{v}</c:v></c:pt>' for i, v in enumerate(vs))
        return f'<c:val><c:numRef><c:f>Лист1!${col}$2:${col}$5</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="{len(vs)}"/>{pts}</c:numCache></c:numRef></c:val>'
    def ser(i, name, vs, col, color, extra=''):
        return f'<c:ser><c:idx val="{i}"/><c:order val="{i}"/><c:tx><c:strRef><c:f>Лист1!${col}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>{name}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="{color}"/></a:solidFill>{extra}</c:spPr>{extra and ""}{cat()}{val(vs, col)}</c:ser>'
    if kind == 'bar':
        body = f'<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>{ser(0,"План",[12,18,15,22],"B","4472C4")}{ser(1,"Факт",[10,20,14,25],"C","ED7D31")}<c:gapWidth val="150"/><c:axId val="111"/><c:axId val="112"/></c:barChart><c:catAx><c:axId val="111"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="112"/></c:catAx><c:valAx><c:axId val="112"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:crossAx val="111"/></c:valAx>'
        title = 'Столбчатая: план и факт'
    elif kind == 'line':
        s = lambda i, n, v, c, col: f'<c:ser><c:idx val="{i}"/><c:order val="{i}"/><c:tx><c:strRef><c:f>Лист1!${col}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>{n}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr><a:ln w="28575"><a:solidFill><a:srgbClr val="{c}"/></a:solidFill></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/></c:marker>{cat()}{val(v, col)}<c:smooth val="0"/></c:ser>'
        body = f'<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>{s(0,"Север",[5,9,7,12],"70AD47","B")}{s(1,"Юг",[8,6,11,10],"7030A0","C")}<c:marker val="1"/><c:axId val="121"/><c:axId val="122"/></c:lineChart><c:catAx><c:axId val="121"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:crossAx val="122"/></c:catAx><c:valAx><c:axId val="122"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:crossAx val="121"/></c:valAx>'
        title = 'Линейная: два региона'
    else:
        cols = ['4472C4', 'ED7D31', 'A5A5A5', 'FFC000']
        dpts = ''.join(f'<c:dPt><c:idx val="{i}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="{c}"/></a:solidFill></c:spPr></c:dPt>' for i, c in enumerate(cols))
        body = f'<c:pieChart><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>Лист1!$B$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>Доли</c:v></c:pt></c:strCache></c:strRef></c:tx>{dpts}<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/><c:showLeaderLines val="1"/></c:dLbls>{cat()}{val([40,30,20,10],"B")}</c:ser><c:firstSliceAng val="0"/></c:pieChart>'
        title = 'Круговая: доли'
    t = f'<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>{title}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>'
    return f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart>{t}<c:plotArea><c:layout/>{body}</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>'

# ---------- нумерация: многоуровневая ----------
num = doc.part.numbering_part.element
def abstract(aid, levels, multi='multilevel'):
    lv = ''
    for i, (fmt, txt, left, hang, font) in enumerate(levels):
        rpr = f'<w:rPr><w:rFonts w:ascii="{font}" w:hAnsi="{font}" w:hint="default"/></w:rPr>' if font else ''
        lv += f'<w:lvl w:ilvl="{i}"><w:start w:val="1"/><w:numFmt w:val="{fmt}"/><w:lvlText w:val="{txt}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="{left}" w:hanging="{hang}"/></w:pPr>{rpr}</w:lvl>'
    return parse_xml(f'<w:abstractNum {nsdecls("w")} w:abstractNumId="{aid}"><w:multiLevelType w:val="{multi}"/>{lv}</w:abstractNum>')
A_CLASSIC = [('decimal', '%1.', 720, 360, ''), ('lowerLetter', '%2)', 1440, 360, ''), ('lowerRoman', '%3.', 2160, 180, ''), ('decimal', '(%4)', 2880, 360, ''), ('upperLetter', '%5.', 3600, 360, ''), ('upperRoman', '%6.', 4320, 360, ''), ('decimal', '%7.', 5040, 360, ''), ('lowerLetter', '%8.', 5760, 360, ''), ('lowerRoman', '%9.', 6480, 180, '')]
A_LEGAL = [('decimal', '%1.', 432, 432, ''), ('decimal', '%1.%2.', 576, 576, ''), ('decimal', '%1.%2.%3.', 720, 720, ''), ('decimal', '%1.%2.%3.%4.', 864, 864, ''), ('decimal', '%1.%2.%3.%4.%5.', 1008, 1008, ''), ('decimal', '%1.%2.%3.%4.%5.%6.', 1152, 1152, ''), ('decimal', '%1.%2.%3.%4.%5.%6.%7.', 1296, 1296, ''), ('decimal', '%1.%2.%3.%4.%5.%6.%7.%8.', 1440, 1440, ''), ('decimal', '%1.%2.%3.%4.%5.%6.%7.%8.%9.', 1584, 1584, '')]
A_BULLET = [('bullet', '', 720, 360, 'Symbol'), ('bullet', 'o', 1440, 360, 'Courier New'), ('bullet', '', 2160, 360, 'Wingdings'), ('bullet', '', 2880, 360, 'Symbol'), ('bullet', 'o', 3600, 360, 'Courier New'), ('bullet', '', 4320, 360, 'Wingdings'), ('bullet', '', 5040, 360, 'Symbol'), ('bullet', 'o', 5760, 360, 'Courier New'), ('bullet', '', 6480, 360, 'Wingdings')]
A_MIX = [('upperRoman', '%1.', 720, 360, ''), ('upperLetter', '%2.', 1440, 360, ''), ('decimal', '%3)', 2160, 360, ''), ('bullet', '–', 2880, 360, 'Calibri')] + A_CLASSIC[4:]
first_num = num.find(qn('w:num'))
for aid, lv in [(90, A_CLASSIC), (91, A_LEGAL), (92, A_BULLET), (93, A_MIX)]:
    el = abstract(aid, lv)
    if first_num is not None: first_num.addprevious(el)
    else: num.append(el)
for nid, aid in [(90, 90), (91, 91), (92, 92), (93, 93), (94, 90)]:  # 94: второй список с рестартом
    num.append(parse_xml(f'<w:num {nsdecls("w")} w:numId="{nid}"><w:abstractNumId w:val="{aid}"/>' + ('<w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride>' if nid == 94 else '') + '</w:num>'))

def li(text, numid, lvl):
    p = doc.add_paragraph(text)
    pPr = p._p.get_or_add_pPr()
    pPr.append(parse_xml(f'<w:numPr {nsdecls("w")}><w:ilvl w:val="{lvl}"/><w:numId w:val="{numid}"/></w:numPr>'))
    return p

# ---------- вспомогательное ----------
def P(text='', style=None, **kw):
    p = doc.add_paragraph(text, style=style)
    pf = p.paragraph_format
    for k, v in kw.items(): setattr(pf, k, v)
    return p
def R(p, text, **kw):
    r = p.add_run(text)
    for k, v in kw.items():
        if k == 'color': r.font.color.rgb = RGBColor.from_string(v)
        elif k == 'underline': r.font.underline = v
        else: setattr(r.font, k, v)
    return r
def rpr(r, xml):
    r._r.get_or_add_rPr().append(parse_xml(f'<w:{xml} {nsdecls("w")}/>'))
LOREM = 'Съешь ещё этих мягких французских булок, да выпей чаю. Широкая электрификация южных губерний даст мощный толчок подъёму сельского хозяйства. '
LONG = LOREM * 6

# ================= ДОКУМЕНТ =================
doc.core_properties.title = 'Демо Word: все варианты'; doc.core_properties.author = 'ENS-Office'
sec0 = doc.sections[0]
sec0.page_width, sec0.page_height = Cm(21), Cm(29.7)
sec0.left_margin = sec0.right_margin = Cm(2.5); sec0.top_margin = sec0.bottom_margin = Cm(2)
hp = sec0.header.paragraphs[0]; hp.text = 'ENS-Office: демо-документ Word (верхний колонтитул)'; hp.alignment = WD_ALIGN_PARAGRAPH.CENTER
fp = sec0.footer.paragraphs[0]; fp.alignment = WD_ALIGN_PARAGRAPH.CENTER; R(fp, 'Страница ')
fp._p.append(parse_xml(f'<w:r {nsdecls("w")}><w:fldChar w:fldCharType="begin"/></w:r>')); fp._p.append(parse_xml(f'<w:r {nsdecls("w")}><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>')); fp._p.append(parse_xml(f'<w:r {nsdecls("w")}><w:fldChar w:fldCharType="separate"/></w:r>')); fp._p.append(parse_xml(f'<w:r {nsdecls("w")}><w:t>1</w:t></w:r>')); fp._p.append(parse_xml(f'<w:r {nsdecls("w")}><w:fldChar w:fldCharType="end"/></w:r>'))

doc.add_paragraph('Демонстрационный документ Word', style='Title')
doc.add_paragraph('Заголовки, оформление, списки, картинки, диаграммы, отступы', style='Subtitle')

doc.add_heading('1. Заголовки всех уровней', 1)
for i in range(1, 10): doc.add_heading(f'Заголовок уровня {i}', min(i, 9))
P('Обычный абзац после заголовков. ' + LOREM)

doc.add_heading('2. Форматирование символов', 1)
p = P(); R(p, 'Жирный ', bold=True); R(p, 'курсив ', italic=True); R(p, 'жирный курсив ', bold=True, italic=True); R(p, 'подчёркнутый ', underline=True); R(p, 'двойное ', underline=WD_UNDERLINE.DOUBLE); R(p, 'пунктир ', underline=WD_UNDERLINE.DOTTED); R(p, 'волна ', underline=WD_UNDERLINE.WAVY); R(p, 'зачёркнутый ', strike=True); R(p, 'двойное зачёркивание', double_strike=True)
p = P(); R(p, 'Верхний индекс: x'); R(p, '2', superscript=True); R(p, ', нижний: H'); R(p, '2', subscript=True); R(p, 'O. '); R(p, 'Малые прописные ', small_caps=True); R(p, 'ВСЕ ПРОПИСНЫЕ ', all_caps=True); R(p, 'тень ', shadow=True); R(p, 'контур ', outline=True); R(p, 'рельеф ', emboss=True); R(p, 'гравировка', imprint=True)
p = P(); 
for name, c in [('красный', 'FF0000'), ('зелёный', '00A000'), ('синий', '0000FF'), ('оранжевый', 'FF8000'), ('фиолетовый', '7030A0')]: R(p, name + ' ', color=c)
for ci, n in [(WD_COLOR_INDEX.YELLOW, 'жёлтый маркер '), (WD_COLOR_INDEX.BRIGHT_GREEN, 'зелёный маркер '), (WD_COLOR_INDEX.TURQUOISE, 'бирюзовый маркер ')]:
    r = R(p, n); r.font.highlight_color = ci
r = R(p, 'заливка символа'); rpr(r, 'shd w:val="clear" w:color="auto" w:fill="D9E2F3"')
p = P()
for f in ['Arial', 'Times New Roman', 'Courier New', 'Georgia', 'Verdana', 'Comic Sans MS', 'Impact']: R(p, f + ' ', name=f)
p = P()
for s in [8, 10, 12, 14, 18, 24, 36]: R(p, f'{s}пт ', size=Pt(s))
p = P(); r = R(p, 'Разрежённый '); rpr(r, 'spacing w:val="60"'); r = R(p, 'уплотнённый '); rpr(r, 'spacing w:val="-20"'); r = R(p, 'растянутый 150% '); rpr(r, 'w w:val="150"'); r = R(p, 'смещённый вверх '); rpr(r, 'position w:val="8"'); r = R(p, 'вниз'); rpr(r, 'position w:val="-8"')
p = P(); R(p, 'Ссылка: ')
p._p.append(parse_xml(f'<w:hyperlink {nsdecls("w","r")} r:id="{doc.part.relate_to("https://example.com/", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink", is_external=True)}"><w:r><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr><w:t>https://example.com/</w:t></w:r></w:hyperlink>'))
p = P(); R(p, 'Стили символов: '); R(p, 'Сильное выделение', style=None, bold=True)

doc.add_heading('3. Оформление абзацев', 1)
for al, n in [(WD_ALIGN_PARAGRAPH.LEFT, 'По левому краю'), (WD_ALIGN_PARAGRAPH.CENTER, 'По центру'), (WD_ALIGN_PARAGRAPH.RIGHT, 'По правому краю'), (WD_ALIGN_PARAGRAPH.JUSTIFY, 'По ширине')]:
    P(n + '. ' + LOREM * 2, alignment=al)
P('Отступ слева 2 см. ' + LOREM, left_indent=Cm(2))
P('Отступ справа 3 см. ' + LOREM, right_indent=Cm(3))
P('Красная строка 1,25 см. ' + LOREM * 2, first_line_indent=Cm(1.25))
P('Выступ (висячий отступ) 1,5 см. ' + LOREM * 2, left_indent=Cm(1.5), first_line_indent=Cm(-1.5))
P('Слева 3 см, справа 3 см, красная строка 1 см. ' + LOREM * 2, left_indent=Cm(3), right_indent=Cm(3), first_line_indent=Cm(1))
P('Интервал перед 18 пт, после 18 пт. ' + LOREM, space_before=Pt(18), space_after=Pt(18))
P('Межстрочный 1,0. ' + LOREM * 2, line_spacing=1.0)
P('Межстрочный 1,5. ' + LOREM * 2, line_spacing=1.5)
P('Межстрочный 2,0. ' + LOREM * 2, line_spacing=2.0)
p = P('Межстрочный точно 24 пт. ' + LOREM * 2); p.paragraph_format.line_spacing = Pt(24); p.paragraph_format.line_spacing_rule = WD_LINE_SPACING.EXACTLY
p = P('Рамка вокруг абзаца и заливка. ' + LOREM); p._p.get_or_add_pPr().append(parse_xml(f'<w:pBdr {nsdecls("w")}><w:top w:val="single" w:sz="8" w:space="4" w:color="C00000"/><w:left w:val="single" w:sz="8" w:space="4" w:color="C00000"/><w:bottom w:val="double" w:sz="8" w:space="4" w:color="C00000"/><w:right w:val="dashed" w:sz="8" w:space="4" w:color="C00000"/></w:pBdr>')); p._p.pPr.append(parse_xml(f'<w:shd {nsdecls("w")} w:val="clear" w:color="auto" w:fill="FDE9D9"/>'))
p = P('Только нижняя линия под абзацем.'); p._p.get_or_add_pPr().append(parse_xml(f'<w:pBdr {nsdecls("w")}><w:bottom w:val="single" w:sz="12" w:space="1" w:color="2F5496"/></w:pBdr>'))
p = P('Табуляции с заполнителями:'); p.paragraph_format.tab_stops.add_tab_stop(Cm(6), WD_TAB_ALIGNMENT.LEFT, WD_TAB_LEADER.DOTS); p.paragraph_format.tab_stops.add_tab_stop(Cm(11), WD_TAB_ALIGNMENT.CENTER, WD_TAB_LEADER.DASHES); p.paragraph_format.tab_stops.add_tab_stop(Cm(15.9), WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.LINES)
R(p, '\tслева\tпо центру\tсправа')
p = P('Оглавление-подобная строка'); p.paragraph_format.tab_stops.add_tab_stop(Cm(16), WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.DOTS); R(p, '\t42')
P('Абзац не отрывать от следующего.', keep_with_next=True)
P('Абзац без разрывов внутри.', keep_together=True)
P('Эта строка с новой страницы (разрыв перед абзацем).', page_break_before=True)
p = P('Разрыв строки: первая'); p.add_run().add_break(WD_BREAK.LINE); R(p, 'вторая строка в том же абзаце.')
doc.add_paragraph('Цитата: чтение — вот лучшее учение.', style='Quote')
doc.add_paragraph('Выделенная цитата для акцента.', style='Intense Quote')

doc.add_heading('4. Списки', 1)
doc.add_heading('4.1. Нумерованный, 9 уровней (1. a) i. (1) A. I. …)', 2)
for lvl in range(9): li(f'Пункт уровня {lvl+1}', 90, lvl)
li('Снова верхний уровень', 90, 0); li('Подпункт', 90, 1); li('Подпод-подпункт', 90, 2); li('Ещё подпункт', 90, 1); li('Верхний уровень 3', 90, 0)
doc.add_heading('4.2. Нумерация с продолжением с 5', 2)
li('Начинается с пятого', 94, 0); li('Шестой', 94, 0); li('Вложенный a)', 94, 1); li('Седьмой', 94, 0)
doc.add_heading('4.3. Юридическая нумерация (1.1.1)', 2)
li('Раздел', 91, 0); li('Подраздел', 91, 1); li('Пункт', 91, 2); li('Подпункт', 91, 3); li('Подпункт', 91, 3); li('Пункт', 91, 2); li('Подраздел', 91, 1); li('Раздел', 91, 0); li('Подраздел', 91, 1)
doc.add_heading('4.4. Маркированный с подуровнями', 2)
for t, l in [('Первый', 0), ('Вложенный', 1), ('Ещё глубже', 2), ('Четвёртый', 3), ('Назад', 1), ('Верхний', 0), ('Верхний ещё', 0)]: li(t, 92, l)
doc.add_heading('4.5. Смешанный: I. A. 1) –', 2)
for t, l in [('Глава', 0), ('Часть', 1), ('Пункт', 2), ('Тире', 3), ('Тире', 3), ('Пункт', 2), ('Часть', 1), ('Глава', 0)]: li(t, 93, l)
doc.add_heading('4.6. Встроенные стили списков', 2)
for t in ['Маркер один', 'Маркер два']: doc.add_paragraph(t, style='List Bullet')
for t in ['Нумер один', 'Нумер два']: doc.add_paragraph(t, style='List Number')
doc.add_paragraph('Вложенный маркер', style='List Bullet 2'); doc.add_paragraph('Вложенный нумер', style='List Number 2')

doc.add_heading('5. Таблицы', 1)
t = doc.add_table(rows=4, cols=4); t.style = 'Table Grid'
for i, h in enumerate(['Товар', 'Кол-во', 'Цена', 'Сумма']):
    c = t.rows[0].cells[i]; c.text = h; c.paragraphs[0].runs[0].bold = True
    c._tc.get_or_add_tcPr().append(parse_xml(f'<w:shd {nsdecls("w")} w:val="clear" w:color="auto" w:fill="1F3864"/>')); c.paragraphs[0].runs[0].font.color.rgb = RGBColor(255, 255, 255)
for r_, row in enumerate([['Болт', '10', '5,50', '55,00'], ['Гайка', '20', '2,00', '40,00'], ['Шайба', '30', '1,00', '30,00']], 1):
    for i, v in enumerate(row):
        t.rows[r_].cells[i].text = v
        if i: t.rows[r_].cells[i].paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT
t.cell(3, 0).merge(t.cell(3, 1)); t.cell(3, 0).text = 'Объединённые ячейки'
P('')
t2 = doc.add_table(rows=2, cols=3); t2.style = 'Table Grid'
t2.cell(0, 0).merge(t2.cell(1, 0)); t2.cell(0, 0).text = 'Вертикальное объединение'
t2.cell(0, 1).text = 'B1'; t2.cell(0, 2).text = 'C1'; t2.cell(1, 1).text = 'B2'; t2.cell(1, 2).text = 'C2'
P('')

doc.add_heading('6. Объекты: положение относительно текста', 1)
p = P('В тексте (как символ): '); inline_img(p, 'A', 2.5); R(p, ' картинка стоит прямо в строке между словами, '); inline_img(p, 'B', 1.5); R(p, ' и ещё одна, поменьше.')
doc.add_heading('6.1. Обтекание «Вокруг рамки», справа', 2)
p = P(LONG); anchor(p, 'A', 4, 2.6, 'square', posH=('column', 'align', 'right'), name='Квадрат справа')
doc.add_heading('6.2. Обтекание «Вокруг рамки», слева', 2)
p = P(LONG); anchor(p, 'B', 4, 2.6, 'square', posH=('column', 'align', 'left'), name='Квадрат слева')
doc.add_heading('6.3. По контуру (тесное) по центру', 2)
p = P(LONG * 2); anchor(p, 'C', 3.5, 3.5, 'tight', posH=('column', 'align', 'center'), name='По контуру')
doc.add_heading('6.4. Сверху и снизу', 2)
p = P(LOREM * 3); anchor(p, 'D', 6, 3, 'topAndBottom', posH=('column', 'align', 'center'), name='Сверху и снизу'); R(p, LOREM * 2)
doc.add_heading('6.5. За текстом', 2)
p = P(LONG * 2); anchor(p, 'E', 8, 5, 'none', behind=True, posH=('column', 'offset', 4), posV=('paragraph', 'offset', 0.5), name='За текстом')
doc.add_heading('6.6. Перед текстом', 2)
p = P(LONG * 2); anchor(p, 'A', 5, 3, 'none', behind=False, posH=('column', 'offset', 6), posV=('paragraph', 'offset', 0.3), name='Перед текстом')
doc.add_heading('6.7. Привязка к странице (абсолютное положение)', 2)
p = P(LONG); anchor(p, 'C', 2.5, 2.5, 'none', behind=False, posH=('page', 'offset', 17.2), posV=('page', 'offset', 3), name='Угол страницы')
doc.add_heading('6.8. Надписи (фигуры с текстом)', 2)
p = P(LONG); textbox(p, 'Надпись с обтеканием справа', 4.5, 2, ('column', 'align', 'right'), ('paragraph', 'offset', 0))
p = P(LONG); textbox(p, 'Надпись поверх текста', 5, 1.5, ('column', 'offset', 3), ('paragraph', 'offset', 0.2), fill='E2EFDA', wrap='none')

doc.add_heading('7. Диаграммы', 1)
p = P('Столбчатая диаграмма в тексте:'); p2 = P(); chart_inline(p2, 'bar', 14, 7)
p = P('Линейная диаграмма:'); p2 = P(); chart_inline(p2, 'line', 14, 7)
p = P('Круговая диаграмма:'); p2 = P(); chart_inline(p2, 'pie', 10, 7)

# раздел в 2 колонки и альбомный раздел
doc.add_heading('8. Колонки и ориентация страницы', 1)
s2 = doc.add_section(WD_SECTION.CONTINUOUS)
for _c in s2._sectPr.findall(qn('w:cols')): s2._sectPr.remove(_c)
_g = s2._sectPr.find(qn('w:docGrid')); (_g.addprevious if _g is not None else s2._sectPr.append)(parse_xml(f'<w:cols {nsdecls("w")} w:num="2" w:space="567"/>'))
P('Текст в две колонки. ' + LONG * 2)
s3 = doc.add_section(WD_SECTION.NEW_PAGE); s3.orientation = WD_ORIENT.LANDSCAPE; s3.page_width, s3.page_height = Cm(29.7), Cm(21)
P('Альбомная страница. ' + LOREM * 3)
for _c in s3._sectPr.findall(qn('w:cols')): s3._sectPr.remove(_c)
_g = s3._sectPr.find(qn('w:docGrid')); (_g.addprevious if _g is not None else s3._sectPr.append)(parse_xml(f'<w:cols {nsdecls("w")} w:num="1"/>'))
doc.save(OUT + '.tmp')

# ---------- упаковка диаграмм ----------
zin = zipfile.ZipFile(OUT + '.tmp'); zout = zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED)
for it in zin.infolist():
    data = zin.read(it.filename)
    if it.filename == '[Content_Types].xml':
        s = data.decode(); s = s.replace('</Types>', ''.join(f'<Override PartName="/word/charts/chart{i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>' for i in range(len(CHARTS))) + '</Types>'); data = s.encode()
    if it.filename == 'word/_rels/document.xml.rels':
        s = data.decode(); s = s.replace('</Relationships>', ''.join(f'<Relationship Id="rIdChart{i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart{i+1}.xml"/>' for i in range(len(CHARTS))) + '</Relationships>'); data = s.encode()
    zout.writestr(it, data)
for i, k in enumerate(CHARTS): zout.writestr(f'word/charts/chart{i+1}.xml', chart_xml(k))
zout.close()
import os; os.remove(OUT + '.tmp'); print('ok', OUT)
