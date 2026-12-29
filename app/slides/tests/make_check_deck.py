# SPDX-License-Identifier: AGPL-3.0-or-later
"""Собирает docs/test-files/ENS-Slides-проверка.pptx: один файл для ручной проверки возможностей ENS-Slides
в ENS-Slides, PowerPoint 2016 и Р7. На каждом слайде подпись «Что должно быть». Только свои материалы.
Запуск из корня: python3 app/slides/tests/make_check_deck.py (python-pptx 1.0, Pillow)."""
import io
import os

from lxml import etree
from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor as C
from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu, Pt

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'docs', 'test-files', 'ENS-Slides-проверка.pptx')
W, H = 12192000, 6858000
ORANGE, DARK, BLUE, GREEN, GREY, WHITE = 'F28C28', '1F2430', '2F75B5', '3A9D5D', '6B7485', 'FFFFFF'
P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
NS = {'p14': 'http://schemas.microsoft.com/office/powerpoint/2010/main', 'p15': 'http://schemas.microsoft.com/office/powerpoint/2012/main', 'p159': 'http://schemas.microsoft.com/office/powerpoint/2015/09/main'}

prs = Presentation()
prs.slide_width, prs.slide_height = Emu(W), Emu(H)
# Стандартный шаблон python-pptx — 4:3: растягиваем образец и макеты по ширине под 16:9.
for part in [prs.slide_master, *prs.slide_layouts]:
    for sh in part.shapes:
        xfrm = sh._element.find('.//' + qn('a:xfrm'))
        if xfrm is not None:
            off, ext = xfrm.find(qn('a:off')), xfrm.find(qn('a:ext'))
            off.set('x', str(int(int(off.get('x')) * 4 / 3)))
            ext.set('cx', str(int(int(ext.get('cx')) * 4 / 3)))
LAYOUT = {'title': 0, 'content': 1, 'section': 2, 'two': 3, 'compare': 4, 'only': 5, 'blank': 6}


def rgb(h):
    return C.from_string(h)


def text(shape, value, size=16, color=DARK, bold=False, align=PP_ALIGN.CENTER):
    tf = shape.text_frame
    tf.word_wrap = True
    tf.text = value
    for p in tf.paragraphs:
        p.alignment = align
        for r in p.runs:
            r.font.size, r.font.bold, r.font.color.rgb = Pt(size), bold, rgb(color)


def box(s, x, y, w, h, value='', fill=ORANGE, geom=MSO_SHAPE.ROUNDED_RECTANGLE, size=14, color=WHITE, name=None):
    sh = s.shapes.add_shape(geom, Emu(x), Emu(y), Emu(w), Emu(h))
    sh.fill.solid()
    sh.fill.fore_color.rgb = rgb(fill)
    sh.line.color.rgb = rgb(fill)
    if value:
        text(sh, value, size, color)
    if name:
        sh.name = name
    return sh


def label(s, x, y, w, h, value, size=14, color=DARK, bold=False, align=PP_ALIGN.LEFT):
    t = s.shapes.add_textbox(Emu(x), Emu(y), Emu(w), Emu(h))
    text(t, value, size, color, bold, align)
    return t


def slide(title, expect, layout='only', new=False, note=''):
    s = prs.slides.add_slide(prs.slide_layouts[LAYOUT[layout]])
    if s.shapes.title is not None:
        t = s.shapes.title
        t.left, t.top, t.width, t.height = 400000, 150000, 10100000, 750000
        text(t, title, 30, DARK, True, PP_ALIGN.LEFT)
    else:
        label(s, 400000, 150000, 10100000, 750000, title, 30, DARK, True)
    if new == 'now':
        box(s, 10700000, 260000, 1150000, 420000, 'НОВОЕ', 'C00000', size=14, name='Метка «Новое»')
    b = box(s, 400000, 6050000, 11400000, 650000, 'Что должно быть: ' + expect, 'FFF4CE', size=12, color='3B3000', name='Что должно быть')
    b.text_frame.paragraphs[0].alignment = PP_ALIGN.LEFT
    s.notes_slide.notes_text_frame.text = note or f'Заметки докладчика. {title}: {expect}'
    return s


def picture():
    im = Image.new('RGB', (480, 320), (31, 36, 48))
    d = ImageDraw.Draw(im)
    for i, c in enumerate([(242, 140, 40), (47, 117, 181), (58, 157, 93), (242, 201, 76)]):
        d.rectangle([20 + i * 115, 60 + i * 25, 115 + i * 115, 280], fill=c)
    d.ellipse([360, 20, 440, 100], fill=(255, 255, 255))
    buf = io.BytesIO()
    im.save(buf, 'PNG')
    buf.seek(0)
    return buf


# ---------- переходы ----------
def transition(s, name, attrs='', ns=None, dur=1200):
    a = f' {attrs}' if attrs else ''
    if ns is None:
        xml = f'<p:transition xmlns:p="{P}" spd="slow"><p:{name}{a}/></p:transition>'
    else:
        fallback = '<p:fade/>'
        xmlns = ''.join(f' xmlns:{n}="{NS[n]}"' for n in sorted({ns, 'p14'}))
        xml = (f'<mc:AlternateContent xmlns:mc="{MC}" xmlns:p="{P}"><mc:Choice{xmlns} Requires="{ns}">'
               f'<p:transition spd="slow" p14:dur="{dur}"><{ns}:{name}{a}/></p:transition></mc:Choice>'
               f'<mc:Fallback><p:transition spd="slow">{fallback}</p:transition></mc:Fallback></mc:AlternateContent>')
    el = etree.fromstring(xml)
    root = s._element
    after = root.find(qn('p:clrMapOvr'))
    (after if after is not None else root.find(qn('p:cSld'))).addnext(el)


# ---------- анимации (как пишет PowerPoint) ----------
class Timing:
    def __init__(self):
        self.n = 2
        self.clicks = []
        self.seqs = []
        self.bld = {}

    def nid(self):
        self.n += 1
        return self.n

    def tgt(self, sid, para=None):
        inner = '' if para is None else f'<p:txEl><p:pRg st="{para}" end="{para}"/></p:txEl>'
        return f'<p:tgtEl><p:spTgt spid="{sid}">{inner}</p:spTgt></p:tgtEl>'

    def vis(self, sid, value, delay=0, para=None):
        return (f'<p:set><p:cBhvr><p:cTn id="{self.nid()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="{delay}"/></p:stCondLst></p:cTn>{self.tgt(sid, para)}'
                f'<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="{value}"/></p:to></p:set>')

    def filt(self, sid, f, dur, way='in', para=None):
        return f'<p:animEffect transition="{way}" filter="{f}"><p:cBhvr><p:cTn id="{self.nid()}" dur="{dur}"/>{self.tgt(sid, para)}</p:cBhvr></p:animEffect>'

    def prop(self, sid, attr, a, b, dur, para=None):
        return (f'<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="{self.nid()}" dur="{dur}" fill="hold"/>{self.tgt(sid, para)}<p:attrNameLst><p:attrName>{attr}</p:attrName></p:attrNameLst></p:cBhvr>'
                f'<p:tavLst><p:tav tm="0"><p:val><p:strVal val="{a}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="{b}"/></p:val></p:tav></p:tavLst></p:anim>')

    def body(self, sid, kind, preset, sub, dur, para, path):
        if kind in ('entr', 'exit'):
            out = kind == 'exit'
            filters = {3: 'blinds(horizontal)', 4: 'box(in)', 5: 'checkerboard(across)', 6: 'circle(in)', 8: 'diamond(in)', 9: 'dissolve', 10: 'fade', 13: 'plus(in)', 14: 'randombar(horizontal)', 16: 'barn(inVertical)', 18: 'strips(downLeft)', 20: 'wedge', 21: 'wheel(1)', 22: 'wipe(left)'}
            what = ''
            if preset in filters:
                what = self.filt(sid, filters[preset], dur, 'out' if out else 'in', para)
            elif preset == 2:
                what = self.prop(sid, 'ppt_y', '#ppt_y', '1+#ppt_h/2', dur, para) if out else self.prop(sid, 'ppt_y', '1+#ppt_h/2', '#ppt_y', dur, para)
            elif preset in (42, 47):
                d = '.1' if preset == 42 else '-.1'
                sign = f'#ppt_y+{d}' if preset == 42 else '#ppt_y-.1'
                what = self.filt(sid, 'fade', dur, 'out' if out else 'in', para) + (self.prop(sid, 'ppt_y', '#ppt_y', sign, dur, para) if out else self.prop(sid, 'ppt_y', sign, '#ppt_y', dur, para))
            elif preset == 53:
                a, b = ('#ppt_w', '0') if out else ('0', '#ppt_w')
                c, e = ('#ppt_h', '0') if out else ('0', '#ppt_h')
                what = self.prop(sid, 'ppt_w', a, b, dur, para) + self.prop(sid, 'ppt_h', c, e, dur, para) + self.filt(sid, 'fade', dur, 'out' if out else 'in', para)
            if out:
                return what + self.vis(sid, 'hidden', max(dur - 1, 0), para)
            return self.vis(sid, 'visible', 0, para) + what
        if kind == 'emph':
            if preset == 8:
                return f'<p:animRot by="21600000"><p:cBhvr><p:cTn id="{self.nid()}" dur="{dur}" fill="hold"/>{self.tgt(sid)}<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>'
            if preset in (6, 26):
                rev = ' autoRev="1"' if preset == 26 else ''
                by = 150000 if preset == 6 else 110000
                return f'<p:animScale><p:cBhvr><p:cTn id="{self.nid()}" dur="{dur if preset == 6 else dur // 2}"{rev} fill="hold"/>{self.tgt(sid)}</p:cBhvr><p:by x="{by}" y="{by}"/></p:animScale>'
            if preset == 32:
                step = dur // 5
                return ''.join(f'<p:animRot by="{by}"><p:cBhvr><p:cTn id="{self.nid()}" dur="{step}" fill="hold"><p:stCondLst><p:cond delay="{step * i}"/></p:stCondLst></p:cTn>{self.tgt(sid)}<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>' for i, by in enumerate([480000, -960000, 840000, -600000, 240000]))
            return (f'<p:set><p:cBhvr rctx="PPT"><p:cTn id="{self.nid()}" dur="indefinite"/>{self.tgt(sid)}<p:attrNameLst><p:attrName>style.opacity</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="0.5"/></p:to></p:set>'
                    f'<p:animEffect filter="image" prLst="opacity: 0.5"><p:cBhvr rctx="IE"><p:cTn id="{self.nid()}" dur="indefinite"/>{self.tgt(sid)}</p:cBhvr></p:animEffect>')
        return (f'<p:animMotion origin="layout" path="{path}" pathEditMode="relative"><p:cBhvr><p:cTn id="{self.nid()}" dur="{dur}" fill="hold"/>{self.tgt(sid)}'
                f'<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr></p:animMotion>')

    def effect(self, shape, kind, preset, node='clickEffect', sub=0, dur=800, delay=0, para=None, path='', extra='', iterate=''):
        sid = shape.shape_id
        grp = ''
        if shape._element.tag == qn('p:sp') and kind != 'path':
            grp = ' grpId="0"'
            self.bld[sid] = 'p' if para is not None else self.bld.get(sid, 'bg')
        nid = self.nid()
        it = f'<p:iterate type="{iterate}"><p:tmPct val="10000"/></p:iterate>' if iterate else ''
        return (f'<p:par><p:cTn id="{nid}" presetID="{preset}" presetClass="{kind}" presetSubtype="{sub}"{extra} fill="hold"{grp} nodeType="{node}"><p:stCondLst><p:cond delay="{delay}"/></p:stCondLst>{it}'
                f'<p:childTnLst>{self.body(sid, kind, preset, sub, dur, para, path)}</p:childTnLst></p:cTn></p:par>')

    def step(self, *effects):
        """Один щелчок: эффекты одной группы (первый clickEffect, остальные withEffect)."""
        a, b = self.nid(), self.nid()
        return (f'<p:par><p:cTn id="{a}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>'
                f'<p:par><p:cTn id="{b}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>{"".join(effects)}</p:childTnLst></p:cTn></p:par>'
                '</p:childTnLst></p:cTn></p:par>')

    def click(self, *args, **kw):
        # Номера узлов растут по порядку в файле: сначала обёртки щелчка, затем эффект.
        a, b = self.nid(), self.nid()
        e = self.effect(*args, **kw)
        self.clicks.append(f'<p:par><p:cTn id="{a}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>'
                           f'<p:par><p:cTn id="{b}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>{e}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>')

    def trigger(self, button, shape, kind, preset, **kw):
        head, a, b = self.nid(), self.nid(), self.nid()
        e = self.effect(shape, kind, preset, **kw)
        cond = f'<p:cond evt="onClick" delay="0">{self.tgt(button.shape_id)}</p:cond>'
        self.seqs.append(f'<p:seq concurrent="1" nextAc="seek"><p:cTn id="{head}" restart="whenNotActive" fill="hold" evtFilter="cancelBubble" nodeType="interactiveSeq">'
                         f'<p:stCondLst>{cond}</p:stCondLst><p:endSync evt="end" delay="0"><p:rtn val="all"/></p:endSync><p:childTnLst>'
                         f'<p:par><p:cTn id="{a}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>'
                         f'<p:par><p:cTn id="{b}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>{e}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>'
                         f'</p:childTnLst></p:cTn><p:nextCondLst>{cond}</p:nextCondLst></p:seq>')

    def save(self, s):
        main = ''
        if self.clicks:
            main = ('<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>' + ''.join(self.clicks) + '</p:childTnLst></p:cTn>'
                    '<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>'
                    '<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>')
        bld = ''.join(f'<p:bldP spid="{sid}" grpId="0"' + (' build="p"' if v == 'p' else ' animBg="1"') + '/>' for sid, v in self.bld.items())
        xml = (f'<p:timing xmlns:p="{P}"><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>{main}{"".join(self.seqs)}</p:childTnLst></p:cTn></p:par></p:tnLst>'
               + (f'<p:bldLst>{bld}</p:bldLst>' if bld else '') + '</p:timing>')
        s._element.append(etree.fromstring(xml))


def grid(s, items, cols=4, top=1150000, h=900000, fill=ORANGE):
    """Фигуры с подписями сеткой; возвращает фигуры по порядку."""
    out = []
    w = (11400000 - (cols - 1) * 200000) // cols
    for i, name in enumerate(items):
        out.append(box(s, 400000 + (i % cols) * (w + 200000), top + (i // cols) * (h + 200000), w, h, name, fill))
    return out


# 1. Титул
s = prs.slides.add_slide(prs.slide_layouts[LAYOUT['title']])
text(s.shapes.title, 'ENS-Slides: проверка возможностей', 40, DARK, True)
text(s.placeholders[1], 'Откройте в ENS-Slides, PowerPoint 2016 и Р7. На каждом слайде внизу написано, что должно быть. Метка «НОВОЕ» — версии 0.8.', 18, GREY)
s.notes_slide.notes_text_frame.text = 'Заметки титульного слайда: должны быть видны под слайдом и в режиме докладчика.'

# 2. Макет «Заголовок и объект», оформление текста
s = slide('Макеты и текст', 'жирный, курсив, подчёркнутый, зачёркнутый, надстрочный, подстрочный, выделение жёлтым (в PowerPoint 2016 без подписки выделения может не быть), разные шрифты и цвета, ссылка.', 'content', True)
body = s.placeholders[1]
body.left, body.top, body.width, body.height = 400000, 1100000, 11400000, 4700000
tf = body.text_frame
tf.text = 'Макет «Заголовок и объект»: маркированный список'
for t, lvl in [('Второй уровень списка', 1), ('Выравнивание по центру и по правому краю ниже', 0)]:
    p = tf.add_paragraph()
    p.text, p.level = t, lvl
p = tf.add_paragraph()
for t, kw in [('Жирный ', {'b': '1'}), ('курсив ', {'i': '1'}), ('подчёркнутый ', {'u': 'sng'}), ('зачёркнутый ', {'strike': 'sngStrike'}), ('x', {}), ('2', {'baseline': '30000'}), (' H', {}), ('2', {'baseline': '-25000'}), ('O ', {})]:
    r = p.add_run()
    r.text = t
    for k, v in kw.items():
        r._r.get_or_add_rPr().set(k, v)
r = p.add_run()
r.text = 'выделенный'
rpr = r._r.get_or_add_rPr()
rpr.append(etree.fromstring(f'<a:highlight xmlns:a="{A}"><a:srgbClr val="FFFF00"/></a:highlight>'))
p = tf.add_paragraph()
for t, font, color, size in [('Arial ', 'Arial', BLUE, 20), ('Times New Roman ', 'Times New Roman', GREEN, 24), ('Courier New ', 'Courier New', 'C00000', 18)]:
    r = p.add_run()
    r.text, r.font.name, r.font.size, r.font.color.rgb = t, font, Pt(size), rgb(color)
r = p.add_run()
r.text = 'ссылка на сайт проекта'
r.hyperlink.address = 'https://github.com/Enz0-Matrix/ENS-Office'
for al, t in [(PP_ALIGN.CENTER, 'По центру'), (PP_ALIGN.RIGHT, 'По правому краю')]:
    p = tf.add_paragraph()
    p.text, p.alignment = t, al

# 3. Макет «Два объекта»
s = slide('Два объекта и нумерация', 'две колонки из макета; слева маркеры, справа нумерованный список 1, 2, 3.', 'two')
for ph, items in zip([s.placeholders[1], s.placeholders[2]], [['Первая мысль', 'Вторая мысль', 'Третья мысль'], ['Раз', 'Два', 'Три']]):
    ph.text_frame.text = items[0]
    for t in items[1:]:
        ph.text_frame.add_paragraph().text = t
s.placeholders[1].left, s.placeholders[1].top, s.placeholders[1].width, s.placeholders[1].height = 400000, 1200000, 5500000, 4500000
s.placeholders[2].left, s.placeholders[2].top, s.placeholders[2].width, s.placeholders[2].height = 6300000, 1200000, 5500000, 4500000
for p in s.placeholders[2].text_frame.paragraphs:
    pPr = p._p.get_or_add_pPr()
    pPr.set('marL', '457200')
    pPr.set('indent', '-457200')
    pPr.append(etree.fromstring(f'<a:buAutoNum xmlns:a="{A}" type="arabicPeriod"/>'))

# 4. Фигуры
s = slide('Фигуры, заливки, линии', '12 разных фигур; градиент, полупрозрачная заливка, стрелка на линии, поворот на 30°, группа из двух фигур.')
shapes = [MSO_SHAPE.RECTANGLE, MSO_SHAPE.ROUNDED_RECTANGLE, MSO_SHAPE.OVAL, MSO_SHAPE.ISOSCELES_TRIANGLE, MSO_SHAPE.RIGHT_TRIANGLE, MSO_SHAPE.DIAMOND, MSO_SHAPE.PARALLELOGRAM, MSO_SHAPE.TRAPEZOID, MSO_SHAPE.REGULAR_PENTAGON, MSO_SHAPE.HEXAGON, MSO_SHAPE.STAR_5_POINT, MSO_SHAPE.HEART]
for i, g in enumerate(shapes):
    box(s, 400000 + (i % 6) * 1950000, 1100000 + (i // 6) * 1250000, 1600000, 1000000, '', [ORANGE, BLUE, GREEN][i % 3], g)
g = box(s, 400000, 3800000, 2400000, 1100000, 'Градиент', ORANGE)
g.fill.gradient()
g.fill.gradient_stops[0].color.rgb, g.fill.gradient_stops[1].color.rgb = rgb(ORANGE), rgb(BLUE)
t = box(s, 3100000, 3800000, 2400000, 1100000, 'Прозрачность 50%', BLUE, color=DARK)
clr = t._element.spPr.find(qn('a:solidFill'))[0]
clr.append(etree.fromstring(f'<a:alpha xmlns:a="{A}" val="50000"/>'))
r = box(s, 5900000, 3900000, 1900000, 900000, 'Поворот 30°', GREEN)
r.rotation = 30
ln = s.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Emu(400000), Emu(5500000), Emu(5000000), Emu(5500000))
ln.line.width, ln.line.color.rgb = Pt(4), rgb(DARK)
ln.line._get_or_add_ln().append(etree.fromstring(f'<a:tailEnd xmlns:a="{A}" type="triangle" w="lg" len="lg"/>'))
grp = s.shapes.add_group_shape()
for i, c in enumerate([ORANGE, DARK]):
    sh = grp.shapes.add_shape(MSO_SHAPE.OVAL, Emu(8600000 + i * 900000), Emu(3900000), Emu(1200000), Emu(1200000))
    sh.fill.solid()
    sh.fill.fore_color.rgb = rgb(c)

# 5. Рисунки
s = slide('Рисунки', 'слева целый рисунок, в центре обрезанный, справа повёрнутый на 15°; круг залит тем же рисунком.')
s.shapes.add_picture(picture(), Emu(400000), Emu(1200000), Emu(3600000), Emu(2400000))
c = s.shapes.add_picture(picture(), Emu(4300000), Emu(1200000), Emu(2400000), Emu(2400000))
c.crop_left, c.crop_right = 0.2, 0.2
rot = s.shapes.add_picture(picture(), Emu(7300000), Emu(1400000), Emu(3300000), Emu(2200000))
rot.rotation = 15
fill = box(s, 400000, 3900000, 1900000, 1900000, '', ORANGE, MSO_SHAPE.OVAL)
_, rid = s.part.get_or_add_image_part(picture())
spPr = fill._element.spPr
old = spPr.find(qn('a:solidFill'))
old.addprevious(etree.fromstring(f'<a:blipFill xmlns:a="{A}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>'))
spPr.remove(old)

# 6. Таблица
s = slide('Таблица', 'таблица 4×4 с шапкой и чередованием строк; одна объединённая ячейка «Итого» на две колонки.')
tbl = s.shapes.add_table(4, 4, Emu(400000), Emu(1300000), Emu(11400000), Emu(2400000)).table
rows = [['Раздел', 'План', 'Факт', 'Отклонение'], ['Слайды', '20', '24', '+4'], ['Эффекты', '30', '41', '+11'], ['Итого', '', '65', '+15']]
for i, row in enumerate(rows):
    for j, v in enumerate(row):
        tbl.cell(i, j).text = v
tbl.cell(3, 0).merge(tbl.cell(3, 1))

# Стили таблиц
s = slide('Стили таблиц', 'четыре таблицы разных стилей: заголовок и итог выделены, строки чередуются, у тёмной белый текст; в левой верхней таблице у одной ячейки толстая красная левая граница.', new='now')
STYLES = [('Средний 2, акцент 1', '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}'), ('Светлый 1, акцент 2', '{0E3FDE45-AF77-4B5C-9715-49D594BDF05E}'),
          ('Тёмный 1, акцент 6', '{AF606853-7671-496A-8E4F-DF71F8EC918B}'), ('Из темы 1, акцент 5', '{35758FB7-9AC5-4552-8A53-C91805E547FA}')]
for n, (title, guid) in enumerate(STYLES):
    x, y = 400000 + (n % 2) * 5800000, 1100000 + (n // 2) * 2450000
    label(s, x, y, 5400000, 350000, title, 14, DARK, True)
    frame = s.shapes.add_table(4, 3, Emu(x), Emu(y + 420000), Emu(5400000), Emu(1520000))
    table = frame.table
    table.first_row = table.last_row = table.first_col = table.horz_banding = True
    frame._element.find('.//' + qn('a:tableStyleId')).text = guid
    for i, row in enumerate([['Раздел', 'План', 'Факт'], ['Слайды', '20', '24'], ['Эффекты', '30', '41'], ['Итого', '50', '65']]):
        for j, v in enumerate(row):
            table.cell(i, j).text = v
            table.cell(i, j).text_frame.paragraphs[0].runs[0].font.size = Pt(14)
    if n == 0:
        tcPr = table.cell(1, 0)._tc.get_or_add_tcPr()
        tcPr.insert(0, etree.fromstring(f'<a:lnL xmlns:a="{A}" w="76200"><a:solidFill><a:srgbClr val="C00000"/></a:solidFill></a:lnL>'))

# 7. Диаграммы
s = slide('Диаграммы', 'гистограмма с двумя рядами, круговая и график; подписи категорий по-русски. В ENS-Slides двойной щелчок открывает данные и оформление; оформление из файла сохраняется (смена вида упростит его, будет предупреждение).')
data = CategoryChartData()
data.categories = ['I квартал', 'II квартал', 'III квартал', 'IV квартал']
data.add_series('План', (12, 18, 15, 22))
data.add_series('Факт', (10, 21, 17, 25))
for i, kind in enumerate([XL_CHART_TYPE.COLUMN_CLUSTERED, XL_CHART_TYPE.LINE_MARKERS]):
    ch = s.shapes.add_chart(kind, Emu(400000 + i * 3900000), Emu(1300000), Emu(3700000), Emu(3800000), data).chart
    ch.has_legend = True
    ch.legend.position, ch.legend.include_in_layout = XL_LEGEND_POSITION.BOTTOM, False
pie = CategoryChartData()
pie.categories = ['Текст', 'Фигуры', 'Анимация']
pie.add_series('Доля', (35, 25, 40))
ch = s.shapes.add_chart(XL_CHART_TYPE.PIE, Emu(8200000), Emu(1300000), Emu(3600000), Emu(3800000), pie).chart
ch.has_legend = True
ch.legend.position, ch.legend.include_in_layout = XL_LEGEND_POSITION.BOTTOM, False

# 8. Анимации входа
s = slide('Анимации: вход', 'по щелчку фигуры появляются по одной эффектом, названным на фигуре (18 щелчков).', new=True)
entr = [('Появление', 1), ('Выцветание', 10), ('Вылет снизу', 2), ('Развёртка', 22), ('Увеличение', 53), ('Приближение вверх', 42), ('Панорама', 16), ('Колесо', 21), ('Случайные полосы', 14), ('Жалюзи', 3), ('Шахматная доска', 5), ('Растворение', 9), ('Прямоугольник', 4), ('Круг', 6), ('Ромб', 8), ('Плюс', 13), ('Уголки', 18), ('Клин', 20)]
t = Timing()
for sh, (_, pid) in zip(grid(s, [n for n, _ in entr], 6, h=1000000), entr):
    t.click(sh, 'entr', pid, sub=4 if pid == 2 else 0)
t.save(s)

# 9. Выход
s = slide('Анимации: выход', 'все фигуры видны сразу; по щелчку исчезают по одной (6 щелчков).')
exits = [('Исчезновение', 1), ('Выцветание', 10), ('Вылет вниз', 2), ('Развёртка', 22), ('Уменьшение', 53), ('Растворение', 9)]
t = Timing()
for sh, (_, pid) in zip(grid(s, [n for n, _ in exits], 3, h=1400000, fill=BLUE), exits):
    t.click(sh, 'exit', pid, sub=4 if pid == 2 else 0)
t.save(s)

# 10. Выделение
s = slide('Анимации: выделение', 'по щелчку: пульсация, вращение, увеличение в 1,5 раза, качание, прозрачность 50%.', new=True)
emph = [('Пульсация', 26), ('Вращение', 8), ('Увеличение', 6), ('Качание', 32), ('Прозрачность', 9)]
t = Timing()
for sh, (_, pid) in zip(grid(s, [n for n, _ in emph], 5, top=2500000, h=1500000, fill=GREEN), emph):
    t.click(sh, 'emph', pid, dur=1000)
t.save(s)

# 11. Пути
s = slide('Анимации: пути движения', 'по щелчку кружки едут: вправо по прямой, по кругу, по дуге, зигзагом.', new=True)
t = Timing()
paths = [('Линия', 'M 0 0 L 0.5 0 E'), ('Круг', 'M 0 0 C 0.055 0 0.1 0.08 0.1 0.178 C 0.1 0.276 0.055 0.356 0 0.356 C -0.055 0.356 -0.1 0.276 -0.1 0.178 C -0.1 0.08 -0.055 0 0 0 Z E'), ('Дуга', 'M 0 0 C 0.1 -0.2 0.4 -0.2 0.5 0 E'), ('Зигзаг', 'M 0 0 L 0.1 -0.1 L 0.2 0.1 L 0.3 -0.1 L 0.4 0.1 L 0.5 0 E')]
for i, (n, path) in enumerate(paths):
    x, y = [(600000, 1400000), (10200000, 1400000), (600000, 3700000), (600000, 4900000)][i]
    dot = box(s, x, y, 900000, 900000, n, ORANGE, MSO_SHAPE.OVAL, size=11)
    t.click(dot, 'path', 0, dur=2000, path=path, extra=' accel="50000" decel="50000"')
t.save(s)

# 12. Настройки эффекта
s = slide('Настройки анимации', 'по щелчку: плавные начало и конец; три повтора; туда и обратно; после эффекта фигура возвращается (перемотка назад).', new=True)
t = Timing()
opts = [('Мягко с обеих сторон', 'path', 0, ' accel="50000" decel="50000"'), ('Три повтора', 'emph', 8, ' repeatCount="3000"'), ('И обратно', 'emph', 6, ' autoRev="1"')]
for i, (n, kind, pid, extra) in enumerate(opts):
    sh = box(s, 500000 + i * 2900000, 2300000, 2300000, 1300000, n, BLUE)
    t.click(sh, kind, pid, dur=1000, path='M 0 0 L 0 0.2 E', extra=extra)
sh = box(s, 9200000, 2300000, 2300000, 1300000, 'Перемотать назад', GREEN)
n = len(t.clicks)
t.click(sh, 'exit', 10, dur=1000)
t.clicks[n] = t.clicks[n].replace('presetSubtype="0" fill="hold"', 'presetSubtype="0" fill="remove"')
t.save(s)

# 13. По абзацам и по буквам
s = slide('Текст по абзацам и по буквам', 'три пункта появляются по щелчку по одному; четвёртый щелчок — заголовок справа по буквам: буквы проявляются одна за другой.', new=True)
lst = label(s, 500000, 1500000, 6000000, 3500000, 'Сначала мысль\nПотом доказательство\nИ вывод', 28)
t = Timing()
for i in range(3):
    a_, b_ = t.nid(), t.nid()
    e = t.effect(lst, 'entr', 10, para=i)
    t.clicks.append(f'<p:par><p:cTn id="{a_}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="{b_}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>{e}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>')
word = box(s, 7000000, 2300000, 4600000, 1400000, 'ПО БУКВАМ', ORANGE, size=32)
t.click(word, 'entr', 10, iterate='lt', dur=500)
t.save(s)

# 14. Триггеры
s = slide('Триггеры', 'ответ появляется только по щелчку на оранжевую кнопку, а не по щелчку мимо неё.', new=True)
btn = box(s, 1000000, 2500000, 3000000, 900000, 'Показать ответ', ORANGE, size=20)
ans = box(s, 5000000, 2200000, 6000000, 1500000, 'Ответ: всё работает', GREEN, size=28)
t = Timing()
t.trigger(btn, ans, 'entr', 53)
t.save(s)

# 15+. Переходы: по слайду на каждый
TR = [('Выцветание', 'fade', '', None), ('Сдвиг снизу', 'push', 'dir="u"', None), ('Появление справа', 'wipe', 'dir="l"', None), ('Разделение', 'split', 'orient="vert" dir="out"', None), ('Случайные полосы', 'randomBar', 'dir="vert"', None),
      ('Фигура: круг', 'circle', '', None), ('Выявление', 'pull', 'dir="l"', None), ('Наплыв', 'cover', 'dir="d"', None), ('Растворение', 'dissolve', '', None), ('Шахматная доска', 'checker', '', None), ('Жалюзи', 'blinds', '', None), ('Часы', 'wheel', 'spokes="1"', None), ('Расчёска', 'comb', '', None),
      ('Куб', 'prism', '', 'p14'), ('Переворот', 'flip', 'dir="r"', 'p14'), ('Вспышка', 'flash', '', 'p14'), ('Вихрь', 'vortex', '', 'p14'), ('Панорама', 'pan', 'dir="u"', 'p14'), ('Конвейер', 'conveyor', 'dir="l"', 'p14'), ('Двери', 'doors', 'dir="vert"', 'p14'),
      ('Опрокидывание', 'prstTrans', 'prst="fallOver"', 'p15'), ('Перелистывание', 'prstTrans', 'prst="pageCurlDouble"', 'p15')]
for i, (ru, name, attrs, ns) in enumerate(TR):
    color = [ORANGE, BLUE, GREEN, DARK][i % 4]
    s = slide(f'Переход: {ru}', f'при показе этот слайд сменяет предыдущий переходом «{ru}».' + (' Часть программ показывает его приближённо или выцветанием.' if ns else ''), new=True)
    box(s, 2600000, 1600000, 7000000, 3400000, ru, color, size=44)
    transition(s, name, attrs, ns)

# Трансформация: три слайда с одинаковыми именами карточек
for focus in (0, 1, 2):
    s = slide('Трансформация («3D-прокрутка»)', 'карточки плавно переезжают и меняют размер (PowerPoint 2019/365 и ENS-Slides; PowerPoint 2016 покажет выцветание).', new=True)
    for i, c in enumerate([ORANGE, BLUE, GREEN]):
        big = i == focus
        w, h = (3600000, 3800000) if big else (2500000, 2600000)
        x = 6096000 - w // 2 + (i - focus) * 3300000
        box(s, max(100000, min(x, W - w - 100000)), 3300000 - h // 2, w, h, f'Карточка {i + 1}', c, size=28 if big else 20, name=f'Карточка {i + 1}')
    if focus:
        transition(s, 'morph', 'option="byObject"', 'p159', 1500)

# Последний: что проверить в самой программе
s = slide('Проверить в самой программе (не в файле)', 'каждый пункт работает; «Сохранить» предлагает новое имя и не перезаписывает этот файл.', 'content', True)
body = s.placeholders[1]
body.left, body.top, body.width, body.height = 400000, 1100000, 11400000, 4700000
items = ['Фигура: поворот, жёлтые ромбы, концы линии; столбцы таблицы — мышью', 'Направляющие при перетаскивании; «Формат объекта → Выровнять»', '«Формат фигуры»: заливка, контур, стрелки, тень; боковая область не закрывает объект', 'Анимация: цветовые эффекты, звук WAV, точки пути на слайде', 'Вид: орфография и запятые (в надписи и заметках)', 'Файл: создать, открыть, сохранить под новым именем, параметры', 'F5 — показ; Alt+F5 — режим докладчика; Ctrl+P — печать и PDF', 'Отмена и повтор; закрытие с несохранёнными изменениями — вопрос', 'Растянуть таблицу: рамка совпадает с ней; Ctrl+колесо меняет только масштаб слайда']
body.text_frame.text = items[0]
for it in items[1:]:
    body.text_frame.add_paragraph().text = it
for p in body.text_frame.paragraphs:
    for r in p.runs:
        r.font.size = Pt(18)

prs.core_properties.author = 'ENS-Office'
prs.core_properties.last_modified_by = 'ENS-Office'
prs.core_properties.title = 'ENS-Slides: проверка возможностей'
prs.core_properties.comments = ''
prs.save(OUT)
print(len(prs.slides), 'слайдов')
