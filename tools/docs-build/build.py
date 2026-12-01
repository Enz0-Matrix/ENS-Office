#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Сборка книг документации в docx из глав docs/book/<книга>/*.md.

Книги: user (Руководство пользователя), tech (Техническая документация), project (Проектная документация).
Использование: python3 tools/docs-build/build.py user|tech|project|all [--no-check] [--out КАТАЛОГ]
Нужны: pandoc, LibreOffice (soffice + python-uno), python-docx.
Оглавление делается обычным текстом (не полем), чтобы его видели все программы просмотра;
номера страниц берутся из LibreOffice на втором проходе.
Подробнее: tools/docs-build/README.md."""
import argparse, os, pathlib, re, shutil, subprocess, sys, tempfile, time

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BOOKS = {
    "user": dict(title="ENS-Office", subtitle="Руководство пользователя", out="ENS-Office-User-Guide.docx",
                 footer="ENS-Office. Руководство пользователя"),
    "tech": dict(title="ENS-Office", subtitle="Техническая документация", out="ENS-Office-Technical-Docs.docx",
                 footer="ENS-Office. Техническая документация"),
    "project": dict(title="ENS-Office", subtitle="Проектная документация", out="ENS-Office-Project-Docs.docx",
                    footer="ENS-Office. Проектная документация"),
}
MONTHS = ["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"]

def run(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, text=True, **kw)
    if r.returncode:
        sys.exit(f"Ошибка: {' '.join(map(str, cmd))}\n{r.stdout}\n{r.stderr}")
    return r

def headings(md):
    out, fence = [], False
    for line in md.split("\n"):
        if line.lstrip().startswith("```"):
            fence = not fence
        m = re.match(r"^(#{1,2})\s+(.*?)\s*(\{.*\})?$", line)
        if m and not fence:
            out.append((len(m.group(1)), m.group(2).strip()))
    return out

def make_ref(work, footer):
    src = (HERE / "mkref.py").read_text(encoding="utf-8").replace("ENS-Office. Техническая документация   ·   стр. ", footer + "   ·   стр. ")
    (work / "mkref.py").write_text(src, encoding="utf-8")
    r = subprocess.run(["pandoc", "--print-default-data-file", "reference.docx"], capture_output=True, cwd=work)
    (work / "ref0.docx").write_bytes(r.stdout)
    run([sys.executable, "-I", "mkref.py"], cwd=work)
    return work / "ref.docx"

def pandoc_docx(work, md, meta, ref, name):
    (work / "all.md").write_text(md, encoding="utf-8")
    (work / "meta.yaml").write_text(meta, encoding="utf-8")
    out = work / name
    env = dict(os.environ, LC_ALL="C.UTF-8")
    run(["pandoc", "meta.yaml", "all.md", "-f", "markdown+pipe_tables+fenced_code_blocks-smart",
         f"--reference-doc={ref}", "-o", str(out)], cwd=work, env=env)
    return out

def fill_toc(docx_path, entries, pages):
    from docx import Document
    from docx.shared import Pt, Cm
    from docx.enum.text import WD_TAB_ALIGNMENT, WD_TAB_LEADER
    d = Document(str(docx_path))
    marker = next((p for p in d.paragraphs if p.text.strip() == "[[TOC]]"), None)
    if marker is None:
        sys.exit("В документе нет метки [[TOC]]")
    anchor = marker
    for (lvl, text), pg in zip(entries, pages):
        p = d.add_paragraph()
        anchor._p.addnext(p._p)
        anchor = p
        pf = p.paragraph_format
        pf.left_indent = Cm(0.0 if lvl == 1 else 0.8)
        pf.space_before = Pt(6 if lvl == 1 else 0)
        pf.space_after = Pt(1)
        pf.tab_stops.add_tab_stop(Cm(16.6), WD_TAB_ALIGNMENT.RIGHT, WD_TAB_LEADER.DOTS)
        r = p.add_run(f"{text}\t{pg}")
        r.font.size = Pt(11)
        r.bold = lvl == 1
    marker._p.getparent().remove(marker._p)
    d.save(str(docx_path))

UNO_SCRIPT = r'''
import subprocess,time,uno,os,sys,json
from com.sun.star.beans import PropertyValue
def pv(n,v):
    p=PropertyValue(); p.Name=n; p.Value=v; return p
src=os.path.abspath(sys.argv[1]); port=sys.argv[2]
proc=subprocess.Popen(["soffice","--headless","--invisible","--norestore","--accept=socket,host=localhost,port="+port+";urp;"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
ctx=None
for i in range(90):
    try:
        local=uno.getComponentContext()
        res=local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver",local)
        ctx=res.resolve("uno:socket,host=localhost,port="+port+";urp;StarOffice.ComponentContext"); break
    except Exception: time.sleep(1)
desk=ctx.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop",ctx)
doc=desk.loadComponentFromURL("file://"+src,"_blank",0,(pv("Hidden",True),))
vc=doc.getCurrentController().getViewCursor()
res=[]
en=doc.getText().createEnumeration()
while en.hasMoreElements():
    el=en.nextElement()
    if not el.supportsService("com.sun.star.text.Paragraph"): continue
    st=el.getPropertyValue("ParaStyleName")
    if st in ("Heading 1","Heading 2"):
        vc.gotoRange(el.getStart(),False)
        res.append([1 if st=="Heading 1" else 2, el.getString(), vc.getPage()])
print(json.dumps(res,ensure_ascii=False))
doc.close(True)
try: desk.terminate()
except Exception: pass
proc.wait(timeout=30)
'''

def page_numbers(docx_path, work):
    (work / "pages.py").write_text(UNO_SCRIPT, encoding="utf-8")
    r = run([sys.executable, "pages.py", str(docx_path), "2077"], cwd=work, timeout=600)
    import json
    return json.loads(r.stdout.strip().split("\n")[-1])

def build(book, out_dir, check=True):
    cfg = BOOKS[book]
    src = ROOT / "docs" / "book" / book
    files = sorted(src.glob("*.md"))
    if not files:
        print(f"Книга {book}: нет глав в {src}, пропуск")
        return None
    if check:
        r = subprocess.run([sys.executable, str(HERE / "check_style.py")] + [str(f) for f in files], capture_output=True, text=True)
        print(r.stdout.strip())
        if r.returncode:
            sys.exit("Стиль не пройден: исправьте главы или запустите с --no-check")
    chapters = [f.read_text(encoding="utf-8").replace("\r", "").strip() + "\n" for f in files]
    entries = []
    for c in chapters:
        entries += headings(c)
    today = time.localtime()
    meta = ("---\ntitle: \"%s\"\nsubtitle: \"%s\"\nauthor: \"Проект ENS-Office\"\ndate: \"%d %s %d\"\nlang: ru-RU\n---\n"
            % (cfg["title"], cfg["subtitle"], today.tm_mday, MONTHS[today.tm_mon - 1], today.tm_year))
    md = "# Содержание\n\n[[TOC]]\n\n" + "\n".join(chapters)
    with tempfile.TemporaryDirectory() as t:
        work = pathlib.Path(t)
        ref = make_ref(work, cfg["footer"])
        docx = pandoc_docx(work, md, meta, ref, "book.docx")
        # проход 1: оглавление с нулями, чтобы длина не менялась
        fill_toc(docx, entries, ["0"] * len(entries))
        found = page_numbers(docx, work)
        found = [f for f in found if f[1] != "Содержание"]
        if len(found) != len(entries):
            sys.exit(f"Заголовков в документе {len(found)}, в главах {len(entries)}")
        pages = [str(f[2]) for f in found]
        docx2 = pandoc_docx(work, md, meta, ref, "book2.docx")
        fill_toc(docx2, entries, pages)
        out_dir.mkdir(parents=True, exist_ok=True)
        target = out_dir / cfg["out"]
        # чистим служебные «папочные» записи zip (Word через облачное редактирование их не любит)
        import zipfile
        with zipfile.ZipFile(docx2) as zin, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as zout:
            for it in zin.infolist():
                if not it.filename.endswith("/"):
                    zout.writestr(it, zin.read(it.filename))
        print(f"Готово: {target} ({len(entries)} пунктов оглавления)")
        return target

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("book", choices=list(BOOKS) + ["all"])
    ap.add_argument("--no-check", action="store_true")
    ap.add_argument("--out", default=str(ROOT / "docs" / "export"))
    a = ap.parse_args()
    for b in (BOOKS if a.book == "all" else [a.book]):
        build(b, pathlib.Path(a.out), check=not a.no_check)

if __name__ == "__main__":
    main()
