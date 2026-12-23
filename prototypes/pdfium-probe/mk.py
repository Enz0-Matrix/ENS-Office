# SPDX-License-Identifier: AGPL-3.0-or-later
# два образца: из LibreOffice (подмножества шрифтов, кириллица) и стандартный Helvetica
from reportlab.pdfgen import canvas
open('lo.txt','w').write('Договор поставки номер 15\nПривет мир, это проверка правки.\nHello world\n')
c=canvas.Canvas('std.pdf'); c.drawString(72,760,'Hello standard font'); c.acroForm.textfield(name='f1',x=72,y=600,value='abc'); c.linkURL('https://example.com',(72,700,200,720)); c.drawString(72,705,'link'); c.bookmarkPage('a'); c.addOutlineEntry('Mark','a'); c.showPage(); c.drawString(72,760,'Page two'); c.save()
