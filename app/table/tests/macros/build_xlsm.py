#!/usr/bin/python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Сборка каркаса samples.xlsm через LibreOffice (UNO). LibreOffice кладёт в .xlsm ПУСТОЙ vbaProject.bin (проверено: без модулей),
поэтому после этого скрипта запускают build_vbaproject.py, который пишет настоящий проект. Собрано не в Excel.
Запуск: soffice --headless --accept="socket,host=localhost,port=2002;urp;" & затем /usr/bin/python3 build_xlsm.py"""
import uno, glob, os, re, time, sys
from com.sun.star.beans import PropertyValue
def pv(n, v):
    p = PropertyValue(); p.Name = n; p.Value = v; return p
here = os.path.dirname(os.path.abspath(__file__))
ctx = uno.getComponentContext()
res = ctx.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", ctx)
for _ in range(30):
    try:
        c = res.resolve("uno:socket,host=localhost,port=2002;urp;StarOffice.ComponentContext"); break
    except Exception: time.sleep(1)
desk = c.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", c)
doc = desk.loadComponentFromURL("private:factory/scalc", "_blank", 0, (pv("Hidden", True),))
doc.Sheets.getByIndex(0).Name = "Данные"
libs = doc.BasicLibraries
libs.createLibrary("VBAProject")
try:
    libs.VBACompatibilityMode = True
except Exception as e: print("vba mode", e)
lib = libs.getByName("VBAProject")
for f in sorted(glob.glob(os.path.join(here, "samples", "*.bas"))):
    src = open(f, encoding="utf-8").read()
    name = re.search(r'Attribute VB_Name = "(\w+)"', src).group(1)
    src = re.sub(r'^Attribute .*\n', '', src, flags=re.M)
    lib.insertByName(name, "Option VBASupport 1\n" + src)
out = os.path.join(here, "samples.xlsm")
libs.loadLibrary("VBAProject")
print("модулей в библиотеке:", len(lib.getElementNames()))
doc.storeToURL(uno.systemPathToFileUrl(out), (pv("FilterName", "Calc MS Excel 2007 VBA XML"),))
doc.close(True)
print("saved", out)
