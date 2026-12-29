# SPDX-License-Identifier: AGPL-3.0-or-later
"""Собирает примеры ENS-Dialog: письма .eml, календари .ics, контакты .vcf и почтовый ящик mbox.
Все имена, адреса и события вымышленные (домен example.test). Запуск: python3 make.py"""
import email.message
import email.policy
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ANNA, BORIS, ME = "Анна Примерова <anna@example.test>", "Борис Пробный <boris@example.test>", "Вы <me@example.test>"


def save(name, data):
    with open(os.path.join(HERE, name), "wb") as f:
        f.write(data if isinstance(data, bytes) else data.replace("\n", "\r\n").encode())


def mail(mid, sender, to, subject, date, text, reply=None, html=None, attach=None, charset="utf-8"):
    m = email.message.EmailMessage(policy=email.policy.SMTP)
    m["Message-ID"], m["From"], m["To"], m["Subject"], m["Date"] = f"<{mid}@example.test>", sender, to, subject, date
    if reply:
        m["In-Reply-To"] = m["References"] = f"<{reply}@example.test>"
    m.set_content(text, charset=charset)
    if html:
        m.add_alternative(html, subtype="html")
    if attach:
        fname, maintype, subtype, data = attach
        m.add_attachment(data, maintype=maintype, subtype=subtype, filename=fname)
    # Постоянные границы частей: файлы не меняются от запуска к запуску.
    for n, part in enumerate(p for p in m.walk() if p.is_multipart()):
        part.set_boundary(f"ens-{mid}-{n}")
    return m.as_bytes()


def calendar(events, method="REQUEST"):
    return f"BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//ENS-Office//example//RU\nMETHOD:{method}\n" + "".join(
        f"BEGIN:VEVENT\n{e}END:VEVENT\n" for e in events) + "END:VCALENDAR\n"


SINGLE = ("UID:vstrecha-1@example.test\nSUMMARY:Совещание по поставке\nDTSTART:20300111T070000Z\nDTEND:20300111T080000Z\n"
          "LOCATION:Переговорная 2\nORGANIZER:mailto:anna@example.test\nDESCRIPTION:Взять акт сверки.\n")
SERIES = ("UID:planerka@example.test\nSUMMARY:Планёрка отдела\nDTSTART:20300107T070000Z\nDTEND:20300107T073000Z\n"
          "RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=8\nEXDATE:20300109T070000Z\nORGANIZER:mailto:boris@example.test\n")
MOVED = ("UID:planerka@example.test\nRECURRENCE-ID:20300114T070000Z\nSUMMARY:Планёрка отдела (перенос)\n"
         "DTSTART:20300115T090000Z\nDTEND:20300115T093000Z\n")

first = mail("otchet-1", ANNA, ME, "Отчёт за декабрь", "Mon, 7 Jan 2030 10:00:00 +0300", "Здравствуйте!\n\nПрошу проверить цифры в отчёте.\n")
reply = mail("otchet-2", BORIS, ANNA + ", " + ME, "Re: Отчёт за декабрь", "Mon, 7 Jan 2030 11:30:00 +0300",
             "Проверил, есть расхождение в строке 4.\n\n> Прошу проверить цифры в отчёте.\n", reply="otchet-1")
save("01-pismo.eml", first)
save("02-otvet.eml", reply)
save("03-vlozhenie.eml", mail("akt", ANNA, ME, "Акт сверки", "Tue, 8 Jan 2030 09:15:00 +0300", "Акт во вложении.\n",
                              attach=("Акт сверки.csv", "text", "csv", "Дата;Сумма\n07.01.2030;1500\n".encode())))
save("04-html-vneshnyaya-kartinka.eml", mail("html", ANNA, ME, "Рассылка с картинкой", "Tue, 8 Jan 2030 12:00:00 +0300", "Текстовый вариант.\n",
                                             html='<p><b>Оформленный</b> вариант.</p><img src="https://tracker.example.test/pixel.png" alt="счётчик"><script>alert(1)</script>'))
save("05-kodirovka-windows-1251.eml", mail("cp1251", BORIS, ME, "Письмо в старой кодировке", "Wed, 9 Jan 2030 08:00:00 +0300", "Проверка кодировки: ёжик, щука, объём.\n", charset="windows-1251"))
save("06-priglashenie.eml", mail("priglashenie", ANNA, ME, "Приглашение: совещание по поставке", "Wed, 9 Jan 2030 14:00:00 +0300", "Приглашаю на совещание.\n",
                                 attach=("invite.ics", "text", "calendar", calendar([SINGLE]).replace("\n", "\r\n").encode())))
save("vstrecha.ics", calendar([SINGLE]))
save("povtor.ics", calendar([SERIES, MOVED]))
save("otmena.ics", calendar([SINGLE + "STATUS:CANCELLED\n"], "CANCEL"))
save("kontakty.vcf", "".join(f"BEGIN:VCARD\nVERSION:3.0\nFN:{n}\nEMAIL:{a}\nORG:{o}\nTEL:+7 900 000-00-0{i}\nEND:VCARD\n" for i, (n, a, o) in enumerate(
    [("Анна Примерова", "anna@example.test", "ООО «Пример»"), ("Борис Пробный", "boris@example.test", "Отдел закупок"), ("Вера Образцова", "vera@example.test", "Склад")], 1)))
save("perepiska.mbox", b"".join(b"From - Mon Jan  7 10:00:00 2030\r\n" + m + b"\r\n" for m in (first, reply)))
