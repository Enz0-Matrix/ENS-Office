# SPDX-License-Identifier: AGPL-3.0-or-later
# Проверочный документ ENS-Text: всё, что умеет программа, в одном файле с подписями «что должно быть видно / что попробовать».
# Основа: демо-документ Word (make_demo_msoffice.py). Запуск: python3 make_check_docx.py <выход.docx>
import os, subprocess, sys, tempfile, zipfile
from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.section import WD_SECTION, WD_ORIENT
from docx.oxml import parse_xml
from docx.oxml.ns import qn, nsdecls

OUT = sys.argv[1]
tmp = tempfile.mkdtemp()
base = os.path.join(tmp, 'base.docx')
subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'make_demo_msoffice.py'), base], check=True, stdout=subprocess.DEVNULL)
doc = Document(base)

def note_xml(see, do):
    def run(text, bold=False):
        b = '<w:b/>' if bold else ''
        return f'<w:r><w:rPr>{b}<w:color w:val="1F4E79"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">{text}</w:t></w:r>'
    return (f'<w:p {nsdecls("w")}><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="6" w:color="2F75B5"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="EAF2FB"/>'
            f'<w:spacing w:before="40" w:after="40"/><w:ind w:left="113"/></w:pPr>{run("Должно быть видно: ", True)}{run(see)}<w:r><w:br/></w:r>{run("Попробуйте: ", True)}{run(do)}</w:p>')

def note_after(par, see, do):
    par._p.addnext(parse_xml(note_xml(see, do)))

def note(see, do):
    body = doc.element.body
    body[-1].addprevious(parse_xml(note_xml(see, do)))

NOTES = {
    '1. Заголовки всех уровней': ('девять уровней заголовков, каждый своим стилем (цвет и размер из файла).', 'Вид → навигация по заголовкам; изменить уровень заголовка списком «Стиль» на «Главной».'),
    '2. Форматирование символов': ('начертания, подчёркивания (двойное, пунктир, волна), индексы, прописные, тень, контур, рельеф, цвета, маркеры, шрифты и размеры. Шрифтов, которых нет в системе, заменяются похожими (появится предупреждение).', '«Формат по образцу» (кисть); окно «Шрифт» (Ctrl+D); выделение, цвет текста, «Другие цвета…»; очистить формат.'),
    '3. Оформление абзацев': ('выравнивания, отступы и красная строка, интервалы, рамки и заливки, табуляции с заполнителями, разрыв страницы.', 'двигать отступы на линейке; интервал кнопкой на «Главной»; Ctrl+Shift+8 показывает скрытые знаки.'),
    '4. Списки': ('многоуровневые списки, начало с 5, маркированные. «Обтекание» номеров как в файле.', 'Tab и Shift+Tab меняют уровень; на линейке двигать номер и текст отдельно.'),
    '5. Таблицы': ('цветная шапка, объединения по горизонтали и вертикали.', 'щёлкнуть в таблице: вкладки «Конструктор таблиц» и «Таблица»; вставить и удалить строку и столбец.'),
    '6. Объекты: положение относительно текста': ('картинки в строке и с обтеканием. «По контуру» и «сверху и снизу» в ENS-Text упрощены (как «вокруг рамки»).', 'перетащить картинку мышью; выбрать обтекание; изменить размер за уголок.'),
    '7. Диаграммы': ('три диаграммы: столбцы, график, круг.', 'двойной щелчок: «Изменить диаграмму»; сохранить и открыть в Word или Р7: это диаграммы с данными, а не картинки.'),
    '8. Колонки и ориентация страницы': ('текст в две колонки; затем альбомная страница.', 'Макет → Колонки, Ориентация.'),
}
for p in list(doc.paragraphs):
    if p.style.name == 'Heading 1' and p.text in NOTES:
        note_after(p, *NOTES[p.text])

title = next(p for p in doc.paragraphs if p.style.name == 'Title')
note_after(next(p for p in doc.paragraphs if p.style.name == 'Subtitle'), 'это проверочный документ: перед каждым разделом синяя рамка с тем, что должно быть видно и что попробовать.', 'открыть один и тот же файл в ENS-Text 2.5.0, Word 2016 и Р7; сохранить в ENS-Text как .docx и снова открыть.')

# ---------- новые разделы в книжной ориентации ----------
s = doc.add_section(WD_SECTION.NEW_PAGE)
s.orientation = WD_ORIENT.PORTRAIT
s.page_width, s.page_height = Cm(21), Cm(29.7)
for c in s._sectPr.findall(qn('w:cols')): s._sectPr.remove(c)

def P(text='', style=None):
    return doc.add_paragraph(text, style=style)
def x(p, xml):
    p._p.get_or_add_pPr().append(parse_xml(xml))

num = doc.part.numbering_part.element
def abstract(aid, lv):
    el = parse_xml(f'<w:abstractNum {nsdecls("w")} w:abstractNumId="{aid}"><w:multiLevelType w:val="multilevel"/>{lv}</w:abstractNum>')
    first = num.find(qn('w:num'))
    first.addprevious(el)
    num.append(parse_xml(f'<w:num {nsdecls("w")} w:numId="{aid}"><w:abstractNumId w:val="{aid}"/></w:num>'))
def lvl(i, text, left, hang):
    return f'<w:lvl w:ilvl="{i}"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="{text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="{left}" w:hanging="{hang}"/></w:pPr></w:lvl>'
abstract(70, lvl(0, '%1.', 432, 432) + lvl(1, '%1.%2.', 576, 576))
abstract(71, lvl(0, '%1.', 1069, 360))
def numbered(p, nid, i=0, extra=''):
    x(p, f'<w:numPr {nsdecls("w")}><w:ilvl w:val="{i}"/><w:numId w:val="{nid}"/></w:numPr>')

doc.add_heading('9. Нумерация заголовков (договор)', 1)
note('заголовки «1. ПРЕДМЕТ», «2. ОПЛАТА», «3. ОТВЕТСТВЕННОСТЬ» по центру, номер вместе с текстом; счёт идёт 1, 2, 3 через обычные абзацы.', 'сохранить в .docx, открыть снова: номера те же.')
for head, lines in [('ПРЕДМЕТ ДОГОВОРА', ['1.1. Исполнитель выполняет работы по заданию.', '1.2. Заказчик принимает и оплачивает их.']), ('ПОРЯДОК ОПЛАТЫ', ['2.1. Оплата по счёту в течение семи дней.']), ('ОТВЕТСТВЕННОСТЬ', ['3.1. Стороны отвечают по закону.'])]:
    p = P(); r = p.add_run(head); r.bold = True
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    numbered(p, 71)
    for t in lines: P(t)

doc.add_heading('10. Список «номер в первой строке»', 1)
note('номер стоит после отступа первой строки, продолжение строки возвращается к левому полю (так устроены бланки Р7).', 'добавить пункт клавишей Enter; открыть линейку.')
abstract(72, lvl(0, '%1.', 1069, 360))
for t in ['Закупка проводится для обеспечения бесперебойной работы, а объёмы согласованы с филиалом письмом.', 'Сумма договора не превышает суммы, согласованной на первый квартал по статье расходов.']:
    p = P(t)
    numbered(p, 72)
    x(p, f'<w:tabs {nsdecls("w")}><w:tab w:val="left" w:pos="1134"/></w:tabs>')
    x(p, f'<w:ind {nsdecls("w")} w:left="0" w:firstLine="709"/>')

doc.add_heading('11. Сноски, закладки, ссылки', 1)
note('знак сноски в тексте и текст сноски внизу страницы; ссылка на закладку и на номер рисунка.', 'Ссылки → Сноска; Ctrl+щелчок по ссылке на раздел; Вставка → Перекрёстная ссылка.')
p = P('Абзац со сноской')
p._p.append(parse_xml(f'<w:r {nsdecls("w")}><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="1"/></w:r>'))
p.add_run(' и продолжение предложения.')
p = P('Здесь закладка «Важное место».')
p._p.insert(1, parse_xml(f'<w:bookmarkStart {nsdecls("w")} w:id="5" w:name="Важное_место"/>'))
p._p.append(parse_xml(f'<w:bookmarkEnd {nsdecls("w")} w:id="5"/>'))
p = P('Переход: ')
p._p.append(parse_xml(f'<w:hyperlink {nsdecls("w")} w:anchor="Важное_место"><w:r><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr><w:t>к важному месту</w:t></w:r></w:hyperlink>'))
def field(p, instr, result):
    for xml in [f'<w:fldChar w:fldCharType="begin"/>', f'<w:instrText xml:space="preserve"> {instr} </w:instrText>', f'<w:fldChar w:fldCharType="separate"/>', f'<w:t>{result}</w:t>', f'<w:fldChar w:fldCharType="end"/>']:
        p._p.append(parse_xml(f'<w:r {nsdecls("w")}>{xml}</w:r>'))
p = P('Рисунок ', style='Caption'); field(p, 'SEQ Рисунок \\* ARABIC', '1'); p.add_run('. Схема согласования')

doc.add_heading('12. Комментарии и исправления', 1)
note('комментарий на полях; вставленный текст подчёркнут цветом, удалённый зачёркнут.', 'Проверка → принять или отклонить; включить «Исправления» (Ctrl+Shift+E) и поправить текст; добавить комментарий; сравнить версии.')
p = P('Это предложение с комментарием проверяющего.')
doc.add_comment(p.runs, text='Проверьте формулировку.', author='Проверяющий', initials='П')
p = P('Правки: ')
p._p.append(parse_xml(f'<w:ins {nsdecls("w")} w:id="91" w:author="Редактор" w:date="2026-12-23T00:00:00Z"><w:r><w:t xml:space="preserve">добавленные слова </w:t></w:r></w:ins>'))
p._p.append(parse_xml(f'<w:del {nsdecls("w")} w:id="92" w:author="Редактор" w:date="2026-12-23T00:00:00Z"><w:r><w:delText xml:space="preserve">удалённые слова</w:delText></w:r></w:del>'))

doc.add_heading('13. Оглавление', 1)
note('оглавление с номерами страниц (поле Word).', 'Ссылки → Обновить оглавление; при масштабе 50% и 150% и при печати строки не выходят за поля листов.')
toc = P()
heads = [h.text for h in doc.paragraphs if h.style.name == 'Heading 1']
def part(p, xml): p._p.append(parse_xml(f'<w:r {nsdecls("w")}>{xml}</w:r>'))
part(toc, '<w:fldChar w:fldCharType="begin"/>'); part(toc, '<w:instrText xml:space="preserve"> TOC \\o "1-2" \\h </w:instrText>'); part(toc, '<w:fldChar w:fldCharType="separate"/>')
for i, h in enumerate(heads):
    if i: part(toc, '<w:br/>')
    part(toc, f'<w:t xml:space="preserve">{h}</w:t>')
part(toc, '<w:fldChar w:fldCharType="end"/>')

doc.add_heading('14. Макросы VBA (только ENS-Text и Word)', 1)
note('файл ENS-Text-макросы.bas лежит рядом с этим документом. Р7 макросы VBA не выполняет.', 'ENS-Text: Вид → Макросы (Alt+F8) → «Открыть модуль» → выбрать .bas. Word 2016: Alt+F11 → Файл → Импорт файла, затем Alt+F8. Выполните «ЗаменитьМетку», «УбратьДвойныеПробелы», «ДобавитьАбзацы»; отмена: Ctrl+Z.')
P('Метка для замены: [МЕТКА] встречается здесь и ещё раз: [МЕТКА].')
P('Здесь    много     лишних      пробелов.')
P('Выводы комиссии:')
P('Текст после выводов.')

doc.add_heading('15. Что ещё попробовать в ENS-Text', 1)
note('эти возможности не видны в самом файле.', 'Орфография (наберите слово с ошибкой, правый щелчок) и кнопка «Запятые»; разрыв раздела «На этой странице» с двумя колонками; Поиск и замена (Ctrl+H); Версии и сравнение; Колонтитулы и номера страниц; Макет → Подложка, Перенос слов; Сохранить как .odt, .rtf, PDF; «Что-то не так» в заголовке окна: запишите действие и сделайте пометку; темы оформления (Вид).')

doc.core_properties.title = 'Проверка ENS-Text'
doc.core_properties.author = 'ENS-Office'
doc.core_properties.last_modified_by = 'ENS-Office'
# Word строг к порядку элементов в w:pPr и w:rPr (схема OOXML): расставляем по порядку, иначе файл «нужно восстановить».
PPR = 'pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange'.split()
RPR = 'rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath'.split()
def order(el, names):
    kids = list(el)
    def key(c):
        n = c.tag.split('}')[1]
        return names.index(n) if n in names else len(names)
    for c in kids: el.remove(c)
    for c in sorted(kids, key=key): el.append(c)
roots = [doc.element, doc.styles.element, doc.part.numbering_part.element] + [h._element for s in doc.sections for h in (s.header, s.footer) if not h.is_linked_to_previous]
for root in roots:
    for e in root.iter(qn('w:pPr')): order(e, PPR)
    for e in root.iter(qn('w:rPr')): order(e, RPR)

mid = os.path.join(tmp, 'mid.docx')
doc.save(mid)

# ---------- сноски: отдельная часть файла ----------
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
def fn(i, typ, inner):
    t = f' w:type="{typ}"' if typ else ''
    return f'<w:footnote w:id="{i}"{t}><w:p><w:pPr><w:spacing w:after="0"/></w:pPr>{inner}</w:p></w:footnote>'
notes = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:footnotes xmlns:w="{W}">'
         + fn(-1, 'separator', '<w:r><w:separator/></w:r>') + fn(0, 'continuationSeparator', '<w:r><w:continuationSeparator/></w:r>')
         + fn(1, '', '<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve"> Текст сноски внизу страницы.</w:t></w:r>')
         + '</w:footnotes>')
zin = zipfile.ZipFile(mid); zout = zipfile.ZipFile(OUT, 'w', zipfile.ZIP_DEFLATED)
for it in zin.infolist():
    data = zin.read(it.filename)
    if it.filename == '[Content_Types].xml':
        data = data.decode().replace('</Types>', '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>').encode()
    if it.filename == 'word/_rels/document.xml.rels':
        data = data.decode().replace('</Relationships>', '<Relationship Id="rIdFootnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>').encode()
    zout.writestr(it, data)
zout.writestr('word/footnotes.xml', notes)
zout.close()
print('ok', OUT)
