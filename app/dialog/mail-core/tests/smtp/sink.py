# SPDX-License-Identifier: AGPL-3.0-or-later
# Тестовый SMTP-сервер для проверок ENS-Dialog: принимает письма на 127.0.0.1 и складывает в каталог (ничего никуда не отправляет).
# Запуск: python3 sink.py <каталог> [порт]. Вход: AUTH PLAIN, пользователь me@ens.test, пароль testpass.
# Получатель reject@example.test отвергается (550). Стоп: убить процесс (PID в <каталог>/sink.pid).
import asyncio, base64, os, sys

OUT = sys.argv[1]
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 10025
os.makedirs(OUT, exist_ok=True)
open(os.path.join(OUT, 'sink.pid'), 'w').write(str(os.getpid()))
N = 0

async def handle(r, w):
    global N
    async def send(s): w.write((s + '\r\n').encode()); await w.drain()
    authed = False
    mail_from, rcpts = None, []
    await send('220 sink ESMTP')
    while True:
        line = (await r.readline())
        if not line: break
        cmd = line.decode('utf-8', 'replace').rstrip('\r\n')
        up = cmd.upper()
        if up.startswith('EHLO') or up.startswith('HELO'):
            await send('250-sink'); await send('250-AUTH PLAIN LOGIN'); await send('250 8BITMIME')
        elif up.startswith('AUTH PLAIN'):
            blob = cmd.split(' ', 2)[2] if len(cmd.split(' ')) > 2 else ''
            parts = base64.b64decode(blob).split(b'\0') if blob else []
            if len(parts) == 3 and parts[1] == b'me@ens.test' and parts[2] == 'testpass'.encode():
                authed = True; await send('235 ok')
            else:
                await send('535 5.7.8 bad credentials')
        elif up.startswith('MAIL FROM'):
            if not authed: await send('530 auth required'); continue
            mail_from = cmd[10:]; rcpts = []; await send('250 ok')
        elif up.startswith('RCPT TO'):
            addr = cmd[8:]
            if 'reject@example.test' in addr: await send('550 5.1.1 no such user')
            else: rcpts.append(addr); await send('250 ok')
        elif up == 'RSET':
            mail_from, rcpts = None, []; await send('250 ok')
        elif up == 'DATA':
            if not rcpts: await send('503 no recipients'); continue
            await send('354 go')
            data = []
            while True:
                l = await r.readline()
                if l == b'.\r\n': break
                if l.startswith(b'..'): l = l[1:]
                data.append(l)
            N += 1
            with open(os.path.join(OUT, f'{N:04d}.eml'), 'wb') as f: f.write(b''.join(data))
            with open(os.path.join(OUT, f'{N:04d}.env'), 'w') as f: f.write(mail_from + '\n' + '\n'.join(rcpts) + '\n')
            await send('250 queued'); mail_from, rcpts = None, []
        elif up == 'QUIT':
            await send('221 bye'); break
        else:
            await send('502 not implemented')
    w.close()

async def main():
    srv = await asyncio.start_server(handle, '127.0.0.1', PORT)
    async with srv: await srv.serve_forever()
asyncio.run(main())
