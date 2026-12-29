# SPDX-License-Identifier: AGPL-3.0-or-later
"""Выдуманный ящик за три года для замеров скорости (папка Maildir тестового Dovecot).

python3 gen.py <каталог ящика> <число писем>
Примерно: каждое восьмое письмо с вложением ~600 КБ, ответы цепочками по четыре. 20 000 писем это 1,8 ГБ.
"""
import base64
import os
import random
import sys
import time

root, count = sys.argv[1], int(sys.argv[2])
for sub in ("cur", "new", "tmp"):
    os.makedirs(f"{root}/{sub}", exist_ok=True)
random.seed(1)
WORDS = "договор поставки отчёт закупки смета акт сверки оплата счёт коллеги прошу проверить вложении срок пятницы совещание приказ заявка склад".split()
now = int(time.time())
span = 3 * 365 * 86400
attachment = base64.encodebytes(os.urandom(450_000)).decode()
for i in range(count):
    t = now - span + span * i // count
    text = " ".join(random.choice(WORDS) for _ in range(250))
    head = (f"Message-ID: <p{i}@example.test>\r\nFrom: Автор {i % 200} <a{i % 200}@example.test>\r\nTo: perf@ens.test\r\n"
            f"Subject: {random.choice(WORDS)} {random.choice(WORDS)} {i // 4}\r\nDate: {time.strftime('%a, %d %b %Y %H:%M:%S +0000', time.gmtime(t))}\r\n")
    if i % 4:
        head += f"References: <p{i // 4 * 4}@example.test>\r\nIn-Reply-To: <p{i // 4 * 4}@example.test>\r\n"
    html = "<html><body>" + f"<p style=\"margin:0;font-family:Calibri\">{text}</p>" * 3 + "</body></html>"
    body = f"--b\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n{text}\r\n--b\r\nContent-Type: text/html; charset=utf-8\r\n\r\n{html}\r\n"
    if i % 8 == 0:
        body += f"--b\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=\"a{i}.pdf\"\r\nContent-Transfer-Encoding: base64\r\n\r\n{attachment}\r\n"
    path = f"{root}/cur/{t}.M{i}.perf:2,S"
    with open(path, "wb") as f:
        f.write((head + "MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n" + body + "--b--\r\n").encode())
    os.utime(path, (t, t))
