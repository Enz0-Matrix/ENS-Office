# SPDX-License-Identifier: AGPL-3.0-or-later
"""Создаёт tests/fixtures/ens-slides-demo.pptx — демо-презентацию ENS-Slides для эталонов PowerPoint.

Каждый слайд проверяет одну группу возможностей MVP (docs/09-ens-slides-plan.md): текст и списки, фигуры, рисунки,
таблицы, диаграммы, шрифты, автоподбор, фон, заметки, ссылки, переходы и анимации. Файл открывают в PowerPoint
и сохраняют оттуда PDF и PPTX (см. tests/fixtures/README.md) — это и есть эталоны поведения PowerPoint.

Запуск из app/slides: python3 tests/make_demo.py   (нужны python-pptx 1.0 и XlsxWriter)
"""
import os
import struct
import tempfile
import zlib

from lxml import etree
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.dml import MSO_LINE_DASH_STYLE
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu, Pt

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'fixtures', 'ens-slides-demo.pptx')
CM = 360000  # EMU в сантиметре

BLUE, DARK, ORANGE, GREEN, GREY = RGBColor(0x1F, 0x5F, 0x99), RGBColor(0x1F, 0x2A, 0x44), RGBColor(0xED, 0x7D, 0x31), RGBColor(0x3A, 0x9D, 0x5D), RGBColor(0x7F, 0x7F, 0x7F)


def png(w, h, pixel):
    """PNG без сторонних библиотек: pixel(x, y) -> (r, g, b)."""
    raw = b''.join(b'\x00' + b''.join(bytes(pixel(x, y)) for x in range(w)) for y in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xFFFFFFFF)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')


def save_png(name, w, h, pixel):
    path = os.path.join(tempfile.mkdtemp(prefix='ens-demo-'), name)
    with open(path, 'wb') as f:
        f.write(png(w, h, pixel))
    return path


def title(slide, text, sub=None):
    slide.shapes.title.text = text
    for r in slide.shapes.title.text_frame.paragraphs[0].runs:
        r.font.size = Pt(30)
    if sub:
        box(slide, sub, 1.2, 2.9, 31, 1, size=14, color=GREY)


def box(slide, text, x, y, w, h, size=16, font=None, bold=False, color=None, align=None, auto=None):
    tb = slide.shapes.add_textbox(Emu(int(x * CM)), Emu(int(y * CM)), Emu(int(w * CM)), Emu(int(h * CM)))
    tf = tb.text_frame
    tf.word_wrap = True
    if auto is not None:
        tf.auto_size = auto
    lines = text if isinstance(text, list) else [text]
    for i, line in enumerate(lines):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        r = p.add_run()
        r.text = line
        r.font.size = Pt(size)
        r.font.bold = bold
        if font:
            r.font.name = font
            set_cyr_font(r, font)
        if color:
            r.font.color.rgb = color
        if align:
            p.alignment = align
    return tb


def set_cyr_font(run, font):
    """Шрифт и для кириллицы: PowerPoint берёт a:cs/a:ea для «сложных» письменностей, латиница — a:latin."""
    rpr = run._r.get_or_add_rPr()
    for tag in ('a:ea', 'a:cs'):
        el = rpr.find(qn(tag))
        if el is None:
            el = etree.SubElement(rpr, qn(tag))
        el.set('typeface', font)


def notes(slide, text):
    slide.notes_slide.notes_text_frame.text = text


def shadow(shape):
    sppr = shape._element.spPr
    eff = etree.SubElement(sppr, qn('a:effectLst'))
    sh = etree.SubElement(eff, qn('a:outerShdw'), blurRad='76200', dist='38100', dir='2700000', algn='tl', rotWithShape='0')
    clr = etree.SubElement(sh, qn('a:srgbClr'), val='000000')
    etree.SubElement(clr, qn('a:alpha'), val='40000')


def bullets(paragraph, kind, level=0):
    """kind: символ маркера ('•', '–', '▪') или схема номера ('arabicPeriod', 'alphaLcParenR', 'romanUcPeriod')."""
    ppr = paragraph._p.get_or_add_pPr()
    ppr.set('marL', str(342900 + level * 457200))
    ppr.set('indent', '-342900')
    paragraph.level = level
    if kind in ('arabicPeriod', 'alphaLcParenR', 'romanUcPeriod'):
        etree.SubElement(ppr, qn('a:buAutoNum'), type=kind)
    else:
        etree.SubElement(ppr, qn('a:buFont'), typeface='Arial')
        etree.SubElement(ppr, qn('a:buChar'), char=kind)


# ---------- переходы и анимации (разметка как у PowerPoint 2016+) ----------

P = 'http://schemas.openxmlformats.org/presentationml/2006/main'


def transition(slide, xml):
    """xml — содержимое p:transition, например '<p:fade/>'. Ставится после p:clrMapOvr (порядок схемы)."""
    el = etree.fromstring(f'<p:transition xmlns:p="{P}" spd="med">{xml}</p:transition>')
    anchor = slide._element.find(qn('p:clrMapOvr'))
    anchor.addnext(el)
    return el


class Timing:
    """Главная последовательность анимаций слайда: щелчки, «вместе с предыдущим», «после предыдущего»."""

    def __init__(self):
        self.id = 2
        self.clicks = []  # список щелчков; щелчок — список групп; группа — (задержка, [эффекты])
        self.built = set()

    def nid(self):
        self.id += 1
        return self.id

    def add(self, kind, effect, spid, has_text=True):
        """kind: click | with | after; effect: appear | fade | fly | fadeOut."""
        if has_text:
            self.built.add(spid)
        if kind == 'click' or not self.clicks:
            self.clicks.append([[0, []]])
        elif kind == 'after':
            last = self.clicks[-1][-1]
            self.clicks[-1].append([last[0] + 500, []])
        node = {'click': 'clickEffect', 'with': 'withEffect', 'after': 'afterEffect'}[kind]
        self.clicks[-1][-1][1].append((node, effect, spid))

    def effect_xml(self, node, effect, spid):
        tgt = f'<p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl>'
        grp = ' grpId="0"' if spid in self.built else ''
        show = (f'<p:set><p:cBhvr><p:cTn id="{self.nid()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>{tgt}'
                '<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>')
        if effect == 'appear':
            preset, cls, sub, body = 1, 'entr', 0, show
        elif effect == 'fade':
            preset, cls, sub = 10, 'entr', 0
            body = show + f'<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="{self.nid()}" dur="500"/>{tgt}</p:cBhvr></p:animEffect>'
        elif effect == 'fly':
            preset, cls, sub = 2, 'entr', 4
            anim = lambda attr, a, b: (f'<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="{self.nid()}" dur="500" fill="hold"/>{tgt}'
                                       f'<p:attrNameLst><p:attrName>{attr}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst>'
                                       f'<p:tav tm="0"><p:val><p:strVal val="{a}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="{b}"/></p:val></p:tav></p:tavLst></p:anim>')
            body = show + anim('ppt_x', '#ppt_x', '#ppt_x') + anim('ppt_y', '1+#ppt_h/2', '#ppt_y')
        elif effect == 'fadeOut':
            preset, cls, sub = 10, 'exit', 0
            body = (f'<p:animEffect transition="out" filter="fade"><p:cBhvr><p:cTn id="{self.nid()}" dur="500"/>{tgt}</p:cBhvr></p:animEffect>'
                    f'<p:set><p:cBhvr><p:cTn id="{self.nid()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="499"/></p:stCondLst></p:cTn>{tgt}'
                    '<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="hidden"/></p:to></p:set>')
        else:
            raise ValueError(effect)
        cid = self.nid()
        return (f'<p:par><p:cTn id="{cid}" presetID="{preset}" presetClass="{cls}" presetSubtype="{sub}" fill="hold"{grp} nodeType="{node}">'
                f'<p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>{body}</p:childTnLst></p:cTn></p:par>')

    def apply(self, slide):
        clicks = ''
        for click in self.clicks:
            groups = ''
            for delay, effects in click:
                gid = self.nid()
                inner = ''.join(self.effect_xml(*e) for e in effects)
                groups += f'<p:par><p:cTn id="{gid}" fill="hold"><p:stCondLst><p:cond delay="{delay}"/></p:stCondLst><p:childTnLst>{inner}</p:childTnLst></p:cTn></p:par>'
            cid = self.nid()
            clicks += f'<p:par><p:cTn id="{cid}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>{groups}</p:childTnLst></p:cTn></p:par>'
        bld = ''.join(f'<p:bldP spid="{s}" grpId="0" animBg="1"/>' for s in sorted(self.built))
        xml = (f'<p:timing xmlns:p="{P}"><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>'
               f'<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>{clicks}</p:childTnLst></p:cTn>'
               '<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>'
               '<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>'
               f'</p:childTnLst></p:cTn></p:par></p:tnLst>{"<p:bldLst>" + bld + "</p:bldLst>" if bld else ""}</p:timing>')
        el = etree.fromstring(xml)
        tr = slide._element.find(qn('p:transition'))
        (tr if tr is not None else slide._element.find(qn('p:clrMapOvr'))).addnext(el)


def widen_masters(prs, k):
    """Встроенный шаблон python-pptx — 4:3. Растягиваем заполнители мастера и макетов по ширине под 16:9,
    как это делает PowerPoint при смене размера слайда «Подбор размера»."""
    parts = [prs.slide_master] + list(prs.slide_layouts)
    for part in parts:
        for xfrm in part._element.iter(qn('a:xfrm')):
            off, ext = xfrm.find(qn('a:off')), xfrm.find(qn('a:ext'))
            if off is not None:
                off.set('x', str(round(int(off.get('x')) * k)))
            if ext is not None:
                ext.set('cx', str(round(int(ext.get('cx')) * k)))


def build():
    prs = Presentation()
    prs.slide_width, prs.slide_height = Emu(12192000), Emu(6858000)  # 16:9
    widen_masters(prs, 12192000 / 9144000)
    L = prs.slide_layouts
    TITLE, CONTENT, ONLY_TITLE, BLANK = L[0], L[1], L[5], L[6]

    # 1. Титульный слайд: заполнители макета, переход «Выцветание».
    s = prs.slides.add_slide(TITLE)
    s.shapes.title.text = 'ENS-Slides: демо-презентация'
    s.placeholders[1].text = 'Эталон для сверки с PowerPoint · 16:9 · ' + 'версия 1'
    transition(s, '<p:fade/>')
    notes(s, 'Слайд 1. Титульный макет: заголовок и подзаголовок из заполнителей. Переход «Выцветание».')

    # 2. Текст: начертания, цвет, выравнивание, интервалы, ссылка, две колонки.
    s = prs.slides.add_slide(ONLY_TITLE)
    title(s, 'Текст: начертания, абзацы, ссылка')
    tb = box(s, '', 1.2, 3.4, 15, 9, size=18)
    tf = tb.text_frame
    p = tf.paragraphs[0]
    for text, kw in [('Обычный, ', {}), ('полужирный, ', {'bold': True}), ('курсив, ', {'italic': True}), ('подчёркнутый, ', {'underline': True}), ('цветной.', {'color': ORANGE})]:
        r = p.add_run()
        r.text = text
        r.font.size = Pt(18)
        if kw.get('bold'): r.font.bold = True
        if kw.get('italic'): r.font.italic = True
        if kw.get('underline'): r.font.underline = True
        if kw.get('color'): r.font.color.rgb = kw['color']
    for text, align in [('По центру', PP_ALIGN.CENTER), ('По правому краю', PP_ALIGN.RIGHT), ('По ширине: длинная строка, которая переносится на следующую и растягивается по ширине надписи от края до края.', PP_ALIGN.JUSTIFY)]:
        q = tf.add_paragraph()
        q.alignment = align
        q.space_before = Pt(12)
        r = q.add_run()
        r.text = text
        r.font.size = Pt(16)
    q = tf.add_paragraph()
    q.line_spacing = 1.5
    r = q.add_run()
    r.text = 'Межстрочный 1,5: первая строка абзаца, вторая строка абзаца, третья строка абзаца.'
    r.font.size = Pt(16)
    q = tf.add_paragraph()
    r = q.add_run()
    r.text = 'Ссылка на сайт проекта'
    r.font.size = Pt(16)
    r.hyperlink.address = 'https://github.com/Enz0-Matrix/ENS-Office'
    two = box(s, ['Две колонки: текст надписи разбит на две колонки, как «Колонки» в PowerPoint. ' * 3], 17.5, 3.4, 14.5, 6, size=14)
    two.text_frame._txBody.bodyPr.set('numCol', '2')
    two.text_frame._txBody.bodyPr.set('spcCol', str(int(0.6 * CM)))
    transition(s, '<p:push dir="u"/>')
    notes(s, 'Слайд 2. Начертания, выравнивание, интервал перед абзацем и межстрочный, гиперссылка, надпись в две колонки. Переход «Сдвиг» вверх.')

    # 3. Списки: маркеры трёх уровней и нумерация.
    s = prs.slides.add_slide(ONLY_TITLE)
    title(s, 'Списки: маркеры и нумерация')
    tb = box(s, '', 1.2, 3.4, 15, 10, size=18)
    tf = tb.text_frame
    items = [('Первый уровень', 0, '•'), ('Второй уровень', 1, '–'), ('Третий уровень', 2, '▪'), ('Снова второй', 1, '–'), ('Снова первый', 0, '•')]
    for i, (text, lvl, ch) in enumerate(items):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        bullets(p, ch, lvl)
        r = p.add_run()
        r.text = text
        r.font.size = Pt(20 - lvl * 2)
    tb = box(s, '', 17.5, 3.4, 15, 10, size=18)
    tf = tb.text_frame
    items = [('Пункт один', 0, 'arabicPeriod'), ('Пункт два', 0, 'arabicPeriod'), ('подпункт а', 1, 'alphaLcParenR'), ('подпункт б', 1, 'alphaLcParenR'), ('Пункт три', 0, 'arabicPeriod'), ('Римская I', 0, 'romanUcPeriod')]
    for i, (text, lvl, kind) in enumerate(items):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        bullets(p, kind, lvl)
        r = p.add_run()
        r.text = text
        r.font.size = Pt(20 - lvl * 2)
    notes(s, 'Слайд 3. Маркеры «•», «–», «▪» на трёх уровнях; нумерация 1., а), I. Номера продолжаются после подпунктов.')

    # 4. Фигуры: заливка, градиент, контур, тень, поворот, отражение, текст в фигуре, группа, соединительная линия.
    s = prs.slides.add_slide(ONLY_TITLE)
    title(s, 'Фигуры, группа и соединительная линия')
    specs = [(MSO_SHAPE.RECTANGLE, 'Прямоугольник'), (MSO_SHAPE.ROUNDED_RECTANGLE, 'Скруглённый'), (MSO_SHAPE.OVAL, 'Эллипс'),
             (MSO_SHAPE.ISOSCELES_TRIANGLE, 'Треугольник'), (MSO_SHAPE.RIGHT_ARROW, 'Стрелка'), (MSO_SHAPE.STAR_5_POINT, 'Звезда'),
             (MSO_SHAPE.CHEVRON, 'Шеврон'), (MSO_SHAPE.FLOWCHART_DECISION, 'Ромб')]
    made = []
    for i, (kind, text) in enumerate(specs):
        x, y = 1.2 + (i % 4) * 7.8, 3.6 + (i // 4) * 4.6
        sh = s.shapes.add_shape(kind, Emu(int(x * CM)), Emu(int(y * CM)), Emu(int(6.2 * CM)), Emu(int(3.4 * CM)))
        sh.text_frame.text = text
        sh.text_frame.paragraphs[0].runs[0].font.size = Pt(14)
        if i == 1:
            sh.fill.gradient()
            sh.fill.gradient_angle = 90
            sh.fill.gradient_stops[0].color.rgb = BLUE
            sh.fill.gradient_stops[1].color.rgb = GREEN
        elif i == 2:
            sh.fill.solid()
            sh.fill.fore_color.rgb = ORANGE
            sh.line.color.rgb = DARK
            sh.line.width = Pt(3)
            sh.line.dash_style = MSO_LINE_DASH_STYLE.DASH
        elif i == 3:
            sh.rotation = 15
        elif i == 4:
            shadow(sh)
        elif i == 5:
            sh.fill.background()  # без заливки
            sh.line.color.rgb = ORANGE
            sh.text_frame.paragraphs[0].runs[0].font.color.rgb = DARK
        elif i == 6:
            sh._element.spPr.find(qn('a:xfrm')).set('flipH', '1')
        made.append(sh)
    con = s.shapes.add_connector(MSO_CONNECTOR.ELBOW, 0, 0, 0, 0)
    con.begin_connect(made[0], 2)
    con.end_connect(made[5], 0)
    con.line.color.rgb = DARK
    con.line.width = Pt(2)
    grp = s.shapes.add_group_shape()
    g1 = grp.shapes.add_shape(MSO_SHAPE.OVAL, Emu(int(1.2 * CM)), Emu(int(13.2 * CM)), Emu(int(2.4 * CM)), Emu(int(2.4 * CM)))
    g2 = grp.shapes.add_shape(MSO_SHAPE.RECTANGLE, Emu(int(4.0 * CM)), Emu(int(13.6 * CM)), Emu(int(8 * CM)), Emu(int(1.6 * CM)))
    g2.text_frame.text = 'Группа из двух фигур'
    g2.text_frame.paragraphs[0].runs[0].font.size = Pt(12)
    notes(s, 'Слайд 4. Восемь стандартных фигур (prstGeom), градиент, контур-штрих, поворот 15°, тень, без заливки, отражение; соединительная линия «уступом» между фигурами; группа.')

    # 5. Рисунки: обычный, обрезанный, повёрнутый; фон слайда — градиент.
    s = prs.slides.add_slide(ONLY_TITLE)
    title(s, 'Рисунки: обрезка, поворот; фон слайда')
    s.background.fill.gradient()
    s.background.fill.gradient_angle = 0
    s.background.fill.gradient_stops[0].color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
    s.background.fill.gradient_stops[1].color.rgb = RGBColor(0xDD, 0xEB, 0xF7)
    img = save_png('demo-picture.png', 320, 200, lambda x, y: (x * 255 // 320, y * 255 // 200, 160 if (x // 40 + y // 40) % 2 else 60))
    a = s.shapes.add_picture(img, Emu(int(1.2 * CM)), Emu(int(3.6 * CM)), Emu(int(9.6 * CM)), Emu(int(6 * CM)))
    b = s.shapes.add_picture(img, Emu(int(12 * CM)), Emu(int(3.6 * CM)), Emu(int(9.6 * CM)), Emu(int(6 * CM)))
    b.crop_left, b.crop_right, b.crop_top, b.crop_bottom = 0.25, 0.1, 0.2, 0.0
    c = s.shapes.add_picture(img, Emu(int(23 * CM)), Emu(int(4.2 * CM)), Emu(int(8 * CM)), Emu(int(5 * CM)))
    c.rotation = -10
    shadow(c)
    for x, t in [(1.2, 'Без изменений'), (12, 'Обрезка: слева 25 %, справа 10 %, сверху 20 %'), (23, 'Поворот −10°, тень')]:
        box(s, t, x, 10.2, 9.6, 1.2, size=12, color=GREY)
    notes(s, 'Слайд 5. Один PNG трижды: как есть, обрезанный (a:srcRect), повёрнутый с тенью. Фон слайда — градиент слева направо.')

    # 6. Таблица: шапка, объединённые ячейки, заливка, выравнивание, итог.
    s = prs.slides.add_slide(ONLY_TITLE)
    title(s, 'Таблица: объединение, заливка, выравнивание')
    rows, cols = 6, 5
    t = s.shapes.add_table(rows, cols, Emu(int(1.2 * CM)), Emu(int(3.6 * CM)), Emu(int(31 * CM)), Emu(int(9 * CM))).table
    head = ['Подразделение', 'Всего', 'В работе', 'В работе, %', 'Примечание']
    data = [['Север', '120', '96', '80 %', 'Объединённая ячейка на три строки'], ['Юг', '85', '60', '71 %', ''], ['Запад', '64', '58', '91 %', ''], ['Восток', '40', '22', '55 %', 'Нужна проверка']]
    for j, h in enumerate(head):
        t.cell(0, j).text = h
    for i, row in enumerate(data, start=1):
        for j, v in enumerate(row):
            t.cell(i, j).text = v
    t.cell(5, 0).text = 'Итого'
    t.cell(5, 1).text = '309'
    t.cell(5, 2).text = '236'
    t.cell(5, 3).text = '76 %'
    t.cell(1, 4).merge(t.cell(3, 4))
    t.cell(5, 3).merge(t.cell(5, 4))
    for i in range(rows):
        for j in range(cols):
            cell = t.cell(i, j)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            for p in cell.text_frame.paragraphs:
                if 0 < j < 4:
                    p.alignment = PP_ALIGN.RIGHT
                for r in p.runs:
                    r.font.size = Pt(14)
                    if i in (0, 5):
                        r.font.bold = True
    t.cell(4, 3).fill.solid()
    t.cell(4, 3).fill.fore_color.rgb = RGBColor(0xFD, 0xE2, 0xD6)
    for j, w in enumerate((7, 5, 5, 5, 9)):  # сумма 31 см — ширина рамки таблицы
        t.columns[j].width = Emu(int(w * CM))
    notes(s, 'Слайд 6. Стиль таблицы по умолчанию, шапка и строка итога полужирные, числа по правому краю, ячейка «Примечание» объединена на три строки, «76 %» — на два столбца, одна ячейка залита.')

    # 7. Диаграммы: кольцевая, гистограмма, график.
    s = prs.slides.add_slide(ONLY_TITLE)
    title(s, 'Диаграммы: кольцо, гистограмма, график')
    cd = CategoryChartData()
    cd.categories = ['Грузовые', 'Легковые', 'Автобусы', 'Спецтехника']
    cd.add_series('Парк', (37, 141, 31, 52))
    ch = s.shapes.add_chart(XL_CHART_TYPE.DOUGHNUT, Emu(int(0.8 * CM)), Emu(int(3.4 * CM)), Emu(int(10.5 * CM)), Emu(int(9.5 * CM)), cd).chart
    ch.has_legend, ch.legend.position, ch.legend.include_in_layout = True, XL_LEGEND_POSITION.BOTTOM, False
    ch.plots[0].has_data_labels = True
    cd = CategoryChartData()
    cd.categories = ['2023', '2024', '2025']
    cd.add_series('План', (120, 135, 150))
    cd.add_series('Факт', (110, 140, 146))
    ch = s.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Emu(int(11.6 * CM)), Emu(int(3.4 * CM)), Emu(int(10.5 * CM)), Emu(int(9.5 * CM)), cd).chart
    ch.has_legend, ch.legend.position, ch.legend.include_in_layout = True, XL_LEGEND_POSITION.BOTTOM, False
    cd = CategoryChartData()
    cd.categories = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн']
    cd.add_series('Расход', (12.5, 11.8, 13.1, 12.2, 10.9, 11.4))
    ch = s.shapes.add_chart(XL_CHART_TYPE.LINE_MARKERS, Emu(int(22.4 * CM)), Emu(int(3.4 * CM)), Emu(int(10.5 * CM)), Emu(int(9.5 * CM)), cd).chart
    ch.has_legend = False
    ch.has_title = True
    ch.chart_title.text_frame.text = 'Расход, т'
    notes(s, 'Слайд 7. Три диаграммы со встроенными книгами Excel: кольцевая с подписями, сгруппированная гистограмма с двумя рядами, график с маркерами и заголовком.')

    # 8. Шрифты: вложенные в ENS-Office, шрифты Office и отсутствующий.
    s = prs.slides.add_slide(ONLY_TITLE)
    title(s, 'Шрифты', 'Одинаковая строка разными шрифтами; ширина строки показывает, совпали ли размеры букв')
    fonts = ['Calibri', 'Arial', 'Times New Roman', 'Arial Narrow', 'Tahoma', 'Verdana', 'Open Sans', 'Commissioner', 'Play', 'PT Sans', 'Montserrat', 'ENS Шрифт Которого Нет']
    for i, f in enumerate(fonts):
        x, y = 1.2 + (i % 2) * 16, 4.4 + (i // 2) * 1.75
        box(s, f'{f}: Съешь же ещё этих мягких булок 0123', x, y, 15.5, 1.5, size=16, font=f)
    notes(s, 'Слайд 8. Ширина строк — главный признак замены шрифта. Последний шрифт специально отсутствует: программа должна предупредить и показать замену.')

    # 9. Автоподбор и объекты за краем слайда.
    s = prs.slides.add_slide(ONLY_TITLE)
    title(s, 'Автоподбор и объекты за краем слайда')
    long = 'Этот текст длиннее надписи. ' * 8
    box(s, 'Фигура по размеру текста (spAutoFit): высота подстраивается под три строки текста этой надписи.', 1.2, 3.6, 10, 1, size=16, auto=MSO_AUTO_SIZE.SHAPE_TO_FIT_TEXT).fill.solid()
    a = box(s, long, 12, 3.6, 10, 4, size=18, auto=MSO_AUTO_SIZE.TEXT_TO_FIT_SHAPE)
    a.line.color.rgb = GREY
    a.text_frame._txBody.bodyPr.find(qn('a:normAutofit')).set('fontScale', '62500')
    a.text_frame._txBody.bodyPr.find(qn('a:normAutofit')).set('lnSpcReduction', '20000')
    b = box(s, long, 23, 3.6, 10, 4, size=18, auto=MSO_AUTO_SIZE.NONE)
    b.line.color.rgb = GREY
    for x, t in [(1.2, 'spAutoFit'), (12, 'normAutofit 62,5 %'), (23, 'Без автоподбора: текст выходит за рамку')]:
        box(s, t, x, 8.4, 10, 1, size=12, color=GREY)
    edge = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Emu(int(29 * CM)), Emu(int(14 * CM)), Emu(int(8 * CM)), Emu(int(4 * CM)))
    edge.text_frame.text = 'Выходит за правый и нижний край'
    box(s, 'Надпись левее слайда', -3, 10.5, 8, 1.2, size=14, color=ORANGE)
    notes(s, 'Слайд 9. Три режима автоподбора текста и два объекта, выходящих за границы слайда (в режиме показа обрезаются краем).')

    # 10. Анимации: щелчки, «вместе», «после», выход.
    s = prs.slides.add_slide(ONLY_TITLE)
    title(s, 'Анимации: порядок шагов как в PowerPoint')
    tm = Timing()
    labels = [('1 щелчок: «Появление»', 'click', 'appear'), ('1 щелчок, вместе: «Выцветание»', 'with', 'fade'),
              ('1 щелчок, после: «Вылет снизу»', 'after', 'fly'), ('2 щелчок: «Выцветание»', 'click', 'fade'),
              ('3 щелчок: выход «Выцветание» у первой', 'click', None)]
    shapes = []
    for i, (text, kind, eff) in enumerate(labels[:4]):
        sh = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Emu(int((1.2 + i * 7.9) * CM)), Emu(int(5 * CM)), Emu(int(7.2 * CM)), Emu(int(3.2 * CM)))
        sh.text_frame.text = text
        sh.text_frame.paragraphs[0].runs[0].font.size = Pt(14)
        shapes.append(sh)
        tm.add(kind, eff, sh.shape_id)
    tm.add('click', 'fadeOut', shapes[0].shape_id)
    box(s, 'Ожидается: 3 щелчка. 1) первая фигура, сразу вторая, затем третья; 2) четвёртая; 3) первая исчезает.', 1.2, 10, 31, 1.5, size=14, color=GREY)
    tm.apply(s)
    notes(s, 'Слайд 10. Главная последовательность: 3 щелчка. Проверяет «по щелчку», «вместе с предыдущим», «после предыдущего» и эффект выхода.')

    # 11. Пустой макет и конец.
    s = prs.slides.add_slide(BLANK)
    box(s, 'Конец демо', 0, 7, 33.87, 3, size=44, bold=True, color=BLUE, align=PP_ALIGN.CENTER)
    box(s, 'Сохраните в PowerPoint: «Файл → Экспорт → PDF» и «Сохранить как → PPTX» (tests/fixtures/README.md)', 0, 10.5, 33.87, 1.5, size=14, color=GREY, align=PP_ALIGN.CENTER)
    transition(s, '<p:cut/>')
    notes(s, 'Слайд 11. Пустой макет, переход «Прямой».')

    prs.core_properties.title = 'ENS-Slides: демо-презентация для эталонов'
    prs.core_properties.author = 'ENS-Office'
    prs.save(OUT)
    print('Готово:', OUT)


if __name__ == '__main__':
    os.makedirs(os.path.join(HERE, 'fixtures'), exist_ok=True)
    build()
