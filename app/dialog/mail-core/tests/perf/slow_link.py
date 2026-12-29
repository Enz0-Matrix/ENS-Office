# SPDX-License-Identifier: AGPL-3.0-or-later
"""Медленная связь для замеров: порт 10144 пересылает на Dovecot (10143), ответы сервера не быстрее заданной скорости.

python3 slow_link.py [Мбит/с, по умолчанию 20]
"""
import socket
import sys
import threading
import time

rate = float(sys.argv[1] if len(sys.argv) > 1 else 20) * 1_000_000 / 8


def pipe(src, dst, limited):
    try:
        while data := src.recv(16384):
            if limited:
                time.sleep(len(data) / rate)
            dst.sendall(data)
    except OSError:
        pass
    finally:
        src.close()
        dst.close()


server = socket.socket()
server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
server.bind(("127.0.0.1", 10144))
server.listen(16)
while True:
    client, _ = server.accept()
    upstream = socket.create_connection(("127.0.0.1", 10143))
    threading.Thread(target=pipe, args=(client, upstream, False), daemon=True).start()
    threading.Thread(target=pipe, args=(upstream, client, True), daemon=True).start()
