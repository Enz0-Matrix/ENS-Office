from docx import Document
from docx.shared import Pt, RGBColor, Cm
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
d=Document('ref0.docx')
BLUE=RGBColor(0x1F,0x4E,0x79); GREY=RGBColor(0x59,0x59,0x59)
def setfont(st,name,size=None,bold=None,color=None,italic=None):
    f=st.font; f.name=name
    rpr=st.element.get_or_add_rPr(); rf=rpr.find(qn('w:rFonts'))
    if rf is None: rf=OxmlElement('w:rFonts'); rpr.append(rf)
    for a in ('w:ascii','w:hAnsi','w:cs','w:eastAsia'): rf.set(qn(a),name)
    if size: f.size=Pt(size)
    if bold is not None: f.bold=bold
    if italic is not None: f.italic=italic
    if color is not None: f.color.rgb=color
from docx.enum.style import WD_STYLE_TYPE
class SS:
    def __init__(self,d): self.d=d; self.m={x.name:x for x in d.styles}
    def __getitem__(self,k):
        if k not in self.m:
            if k=='Source Code':
                st=d.styles.add_style('Source Code',WD_STYLE_TYPE.PARAGRAPH); st.base_style=d.styles['Normal']; self.m[k]=st
            else: raise KeyError(k)
        return self.m[k]
S=SS(d)
names=list(S.m.keys())+['Source Code']
for n in ('Normal','Body Text','First Paragraph','Compact'):
    if n in names:
        setfont(S[n],'Calibri',11)
        S[n].paragraph_format.space_after=Pt(6); S[n].paragraph_format.line_spacing=1.15
S['Compact'].paragraph_format.space_after=Pt(2)
sizes={'Heading 1':(22,True),'Heading 2':(16,True),'Heading 3':(13,True),'Heading 4':(11.5,True),'Heading 5':(11,True),'Heading 6':(11,True)}
for n,(sz,b) in sizes.items():
    st=S[n]; setfont(st,'Calibri',sz,b,BLUE)
    st.paragraph_format.space_before=Pt(18 if n=='Heading 1' else 12); st.paragraph_format.space_after=Pt(6)
    st.paragraph_format.keep_with_next=True
# Heading 1: page break before + bottom border
h1=S['Heading 1']; h1.paragraph_format.page_break_before=True
ppr=h1.element.get_or_add_pPr(); b=OxmlElement('w:pBdr'); bt=OxmlElement('w:bottom')
for k,v in (('w:val','single'),('w:sz','8'),('w:space','4'),('w:color','1F4E79')): bt.set(qn(k),v)
b.append(bt); ppr.append(b)
setfont(S['Title'],'Calibri',30,True,BLUE); setfont(S['Subtitle'],'Calibri',15,False,GREY)
for n in ('Author','Date'):
    setfont(S[n],'Calibri',12,False,GREY)
for n in ('Source Code','Verbatim Char'):
    setfont(S[n],'Consolas',9.5)
S['Source Code'].paragraph_format.space_after=Pt(6)
ppr=S['Source Code'].element.get_or_add_pPr(); sh=OxmlElement('w:shd'); sh.set(qn('w:val'),'clear'); sh.set(qn('w:color'),'auto'); sh.set(qn('w:fill'),'F2F2F2'); ppr.append(sh)
if 'Block Text' in names: setfont(S['Block Text'],'Calibri',11,None,GREY,True)
if 'TOC Heading' in names: setfont(S['TOC Heading'],'Calibri',18,True,BLUE)
# table style
if 'Table' in names:
    t=S['Table'].element
    tp=t.find(qn('w:tblPr'))
    if tp is None: tp=OxmlElement('w:tblPr'); t.append(tp)
    for e in tp.findall(qn('w:tblBorders')): tp.remove(e)
    bd=OxmlElement('w:tblBorders')
    for side in ('top','left','bottom','right','insideH','insideV'):
        e=OxmlElement('w:'+side)
        for k,v in (('w:val','single'),('w:sz','4'),('w:space','0'),('w:color','BFBFBF')): e.set(qn(k),v)
        bd.append(e)
    tp.append(bd)
    cm=OxmlElement('w:tblCellMar')
    for side,w in (('top',40),('left',90),('bottom',40),('right',90)):
        e=OxmlElement('w:'+side); e.set(qn('w:w'),str(w)); e.set(qn('w:type'),'dxa'); cm.append(e)
    tp.append(cm)
    # header row style
    for e in t.findall(qn('w:tblStylePr')): t.remove(e)
    sp=OxmlElement('w:tblStylePr'); sp.set(qn('w:type'),'firstRow')
    rp=OxmlElement('w:rPr'); bb=OxmlElement('w:b'); rp.append(bb)
    c=OxmlElement('w:color'); c.set(qn('w:val'),'FFFFFF'); rp.append(c); sp.append(rp)
    tcp=OxmlElement('w:tcPr'); s2=OxmlElement('w:shd'); s2.set(qn('w:val'),'clear'); s2.set(qn('w:color'),'auto'); s2.set(qn('w:fill'),'1F4E79'); tcp.append(s2); sp.append(tcp)
    t.append(sp)
# page: A4, margins, footer with page number
sec=d.sections[0]
sec.page_width=Cm(21); sec.page_height=Cm(29.7)
sec.left_margin=sec.right_margin=Cm(2.2); sec.top_margin=Cm(2.2); sec.bottom_margin=Cm(2.0)
fp=sec.footer.paragraphs[0] if sec.footer.paragraphs else sec.footer.add_paragraph()
fp.text=''; fp.alignment=WD_ALIGN_PARAGRAPH.CENTER
r=fp.add_run('ENS-Office. Техническая документация   ·   стр. '); r.font.size=Pt(9); r.font.color.rgb=GREY
def fld(p,code):
    r=p.add_run(); r.font.size=Pt(9); r.font.color.rgb=GREY
    # separate и сохранённое число нужны: без них часть программ не показывает номер вовсе.
    for t,txt in (('begin',None),('instr',code),('separate',None),('text','1'),('end',None)):
        if t=='instr':
            e=OxmlElement('w:instrText'); e.set(qn('xml:space'),'preserve'); e.text=txt
        elif t=='text':
            e=OxmlElement('w:t'); e.text=txt
        else:
            e=OxmlElement('w:fldChar'); e.set(qn('w:fldCharType'),t)
        r._r.append(e)
fld(fp,' PAGE ')
d.save('ref.docx')
