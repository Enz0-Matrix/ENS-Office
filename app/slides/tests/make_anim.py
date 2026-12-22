# SPDX-License-Identifier: AGPL-3.0-or-later
"""Создаёт tests/fixtures/anim.pptx: анимации объектов с разными пресетами и временем.
Слайд 1: щелчок 1: A появляется (выцветание, 500 мс), B влетает слева вместе с ним (задержка 300 мс, 600 мс), C открывается
после них (развёртка, 400 мс); щелчок 2: A исчезает (выцветание), D пульсирует (выделение, 400 мс); щелчок 3: E движется по пути.
Слайд 2: первый шаг стартует сам (после предыдущего без щелчка): F появляется выцветанием. Слайд 3: пресет входа №17 (не поддержан: заменяется выцветанием).
Запуск из app/slides: python3 tests/make_anim.py (python-pptx 1.0)."""
import os
from lxml import etree
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Emu

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures', 'anim.pptx')
P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
_id = [2]


def nid():
    _id[0] += 1
    return _id[0]


def tgt(spid):
    return f'<p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl>'


def setvis(spid, vis):
    return f'<p:set><p:cBhvr><p:cTn id="{nid()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>{tgt(spid)}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="{vis}"/></p:to></p:set>'


def effect(spid, cls, preset, sub, node, delay, dur, body):
    return (f'<p:par><p:cTn id="{nid()}" presetID="{preset}" presetClass="{cls}" presetSubtype="{sub}" fill="hold" nodeType="{node}">'
            f'<p:stCondLst><p:cond delay="{delay}"/></p:stCondLst><p:childTnLst>{body}</p:childTnLst></p:cTn></p:par>')


def fade_in(spid, node, delay, dur):
    return effect(spid, 'entr', 10, 0, node, delay, dur, setvis(spid, 'visible') + f'<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="{nid()}" dur="{dur}"/>{tgt(spid)}</p:cBhvr></p:animEffect>')


def group(delay, effects):
    return f'<p:par><p:cTn id="{nid()}" fill="hold"><p:stCondLst><p:cond delay="{delay}"/></p:stCondLst><p:childTnLst>{effects}</p:childTnLst></p:cTn></p:par>'


def click(groups, auto=False):
    cond = '<p:cond delay="indefinite"/>' if not auto else '<p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>'
    # у шага со стартом без щелчка PowerPoint пишет только onBegin
    if auto:
        cond = '<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>'
    return f'<p:par><p:cTn id="{nid()}" fill="hold"><p:stCondLst>{cond}</p:stCondLst><p:childTnLst>{groups}</p:childTnLst></p:cTn></p:par>'


def timing(clicks):
    return etree.fromstring(
        f'<p:timing xmlns:p="{P}"><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>'
        f'<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>{clicks}</p:childTnLst></p:cTn>'
        '<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>'
        '<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>'
        '</p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>')


prs = Presentation()
prs.slide_width, prs.slide_height = Emu(12192000), Emu(6858000)
colors = ['E86A1C', '1F6FB5', '3A9D5D', 'F2C94C', '8A5CD0', '6B7485']


def shapes(slide, n):
    out = []
    for i in range(n):
        s = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Emu(600000 + i * 1800000), Emu(1200000 + (i % 2) * 2200000), Emu(1500000), Emu(1500000))
        s.fill.solid()
        s.fill.fore_color.rgb = RGBColor.from_string(colors[i])
        out.append(s.shape_id)
    return out


s1 = prs.slides.add_slide(prs.slide_layouts[6])
a, b, c, d, e = shapes(s1, 5)
fly = effect(b, 'entr', 2, 8, 'withEffect', 300, 600, setvis(b, 'visible') + f'<p:anim calcmode="lin" valueType="num"><p:cBhvr><p:cTn id="{nid()}" dur="600" fill="hold"/>{tgt(b)}<p:attrNameLst><p:attrName>ppt_x</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="0-#ppt_w/2"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="#ppt_x"/></p:val></p:tav></p:tavLst></p:anim>')
wipe = effect(c, 'entr', 22, 8, 'afterEffect', 0, 400, setvis(c, 'visible') + f'<p:animEffect transition="in" filter="wipe(left)"><p:cBhvr><p:cTn id="{nid()}" dur="400"/>{tgt(c)}</p:cBhvr></p:animEffect>')
step1 = click(group(0, fade_in(a, 'clickEffect', 0, 500) + fly) + group(900, wipe))
fade_out = effect(a, 'exit', 10, 0, 'clickEffect', 0, 500, f'<p:animEffect transition="out" filter="fade"><p:cBhvr><p:cTn id="{nid()}" dur="500"/>{tgt(a)}</p:cBhvr></p:animEffect>' + setvis(a, 'hidden'))
pulse = effect(d, 'emph', 26, 0, 'withEffect', 0, 400, f'<p:animScale><p:cBhvr><p:cTn id="{nid()}" dur="200" autoRev="1" fill="hold"/>{tgt(d)}</p:cBhvr><p:by x="110000" y="110000"/></p:animScale>')
step2 = click(group(0, fade_out + pulse))
path = effect(e, 'path', 0, 0, 'clickEffect', 0, 1000, f'<p:animMotion origin="layout" path="M 0 0 L 0.25 0.1 E" pathEditMode="relative" ptsTypes="AA"><p:cBhvr><p:cTn id="{nid()}" dur="1000" fill="hold"/>{tgt(e)}<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr></p:animMotion>')
step3 = click(group(0, path))
s1._element.append(timing(step1 + step2 + step3))

_id[0] = 2
s2 = prs.slides.add_slide(prs.slide_layouts[6])
f, = shapes(s2, 1)
s2._element.append(timing(click(group(0, fade_in(f, 'afterEffect', 0, 400)), auto=True)))

_id[0] = 2
s3 = prs.slides.add_slide(prs.slide_layouts[6])
g, = shapes(s3, 1)
s3._element.append(timing(click(group(0, effect(g, 'entr', 17, 0, 'clickEffect', 0, 500, setvis(g, 'visible') + f'<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="{nid()}" dur="500"/>{tgt(g)}</p:cBhvr></p:animEffect>')))))
prs.save(OUT)

# anim-raw.pptx: то, чего редактор сам не строит, и что правка не должна терять — незнакомый эффект «по буквам» с повтором,
# эффект по абзацу, триггер (щелчок по объекту B) и список сборки текста.
prs = Presentation()
prs.slide_width, prs.slide_height = Emu(12192000), Emu(6858000)
_id[0] = 2
s = prs.slides.add_slide(prs.slide_layouts[6])
a, b, c = shapes(s, 3)
wave = (f'<p:par><p:cTn id="{nid()}" presetID="34" presetClass="emph" presetSubtype="0" repeatCount="2000" grpId="0" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst>'
        f'<p:iterate type="lt"><p:tmPct val="10000"/></p:iterate><p:childTnLst><p:animRot by="1500000"><p:cBhvr><p:cTn id="{nid()}" dur="250" autoRev="1" fill="hold"><p:stCondLst><p:cond delay="100"/></p:stCondLst></p:cTn>{tgt(a)}<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot></p:childTnLst></p:cTn></p:par>')
para = fade_in(c, 'clickEffect', 0, 500).replace(f'<p:spTgt spid="{c}"/>', f'<p:spTgt spid="{c}"><p:txEl><p:pRg st="0" end="0"/></p:txEl></p:spTgt>')
t = timing(click(group(0, wave)) + click(group(0, para)))
trig = (f'<p:seq xmlns:p="{P}" concurrent="1" nextAc="seek"><p:cTn id="{nid()}" restart="whenNotActive" fill="hold" evtFilter="cancelBubble" nodeType="interactiveSeq">'
        f'<p:stCondLst><p:cond evt="onClick" delay="0">{tgt(b)}</p:cond></p:stCondLst><p:childTnLst>{group(0, group(0, fade_in(a, "clickEffect", 0, 700)))}</p:childTnLst></p:cTn></p:seq>')
t[0][0][0][0].append(etree.fromstring(trig))  # tnLst/par/cTn/childTnLst
t.append(etree.fromstring(f'<p:bldLst xmlns:p="{P}"><p:bldP spid="{a}" grpId="0" animBg="1"/></p:bldLst>'))
s._element.append(t)
prs.save(os.path.join(os.path.dirname(OUT), 'anim-raw.pptx'))
