# SPDX-License-Identifier: AGPL-3.0-or-later
# Кладёт выдуманные письма в тестовый Dovecot (вход, отправленные). Люди и адреса вымышленные.
import imaplib, email, email.message, email.utils, email.header

SENT = '&BB4EQgQ,BEAEMAQyBDsENQQ9BD0ESwQ1-'  # «Отправленные» (изменённый UTF-7)
ME = 'me@ens.test'

def mk(mid, frm, to, subj, body, date, irt=None, refs=None, html=None, att=None):
    m = email.message.EmailMessage()
    m['Message-ID'] = f'<{mid}>'
    m['From'] = frm
    m['To'] = to
    m['Subject'] = subj
    m['Date'] = date
    if irt: m['In-Reply-To'] = f'<{irt}>'
    if refs: m['References'] = ' '.join(f'<{r}>' for r in refs)
    m.set_content(body)
    if html: m.add_alternative(html, subtype='html')
    if att: m.add_attachment(att[1], maintype='application', subtype='octet-stream', filename=att[0])
    return m.as_bytes()

def when(d, h, mi):
    import datetime
    return email.utils.format_datetime(datetime.datetime(2026, 12, d, h, mi, tzinfo=datetime.timezone(datetime.timedelta(hours=3))))

def put(folder, raw):
    # Внутренняя дата письма равна его заголовку Date (иначе поиск SINCE видел бы все письма «сегодняшними»).
    dt = email.utils.parsedate_to_datetime(email.message_from_bytes(raw)['Date'])
    M.append(folder, '', imaplib.Time2Internaldate(dt), raw)

M = imaplib.IMAP4('127.0.0.1', 10143)
M.login(ME, 'testpass')
inbox = [
    mk('a1@example.test', 'Анна Соколова <anna@example.test>', f'{ME}, boris@example.test', 'Отчёт за ноябрь', 'Коллеги, отчёт во вложении.', when(10, 10, 2)),
    mk('b1@example.test', 'Борис Лебедев <boris@example.test>', f'anna@example.test, {ME}', 'Re: Отчёт за ноябрь', 'В строке 14 расхождение.\n\n> Коллеги, отчёт во вложении.', when(10, 10, 40), 'a1@example.test', ['a1@example.test']),
    mk('d1@example.test', 'Вера Громова <vera@example.test>', ME, 'Договор поставки: правки', 'Правки в тексте.', when(9, 15, 30),
       html='<p>Добрый день!</p><script>alert(1)</script><img src="https://tracker.example.test/p.gif">'),
    mk('e1@example.test', 'Анна Соколова <anna@example.test>', ME, 'Акт сверки', 'Акт во вложении.', when(11, 9, 0), att=('Акт сверки №5.bin', bytes(range(256)) * 40)),
]
for raw in inbox:
    put('INBOX', raw)
put(SENT, mk('m1@ens.test', f'Вы <{ME}>', 'anna@example.test, boris@example.test', 'Re: Отчёт за ноябрь', 'Проверю строку 14.', when(10, 11, 5), 'b1@example.test', ['a1@example.test', 'b1@example.test']))
M.logout()
