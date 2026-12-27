#!/bin/sh
# Локальный Radicale для проверок CardDAV (разработка). Нужен `pip install radicale` (GPL, только для проверок,
# в программу не входит). Запуск: sh start.sh <каталог> -> 127.0.0.1:10180, me / testpass, книга с двумя карточками.
set -e
DIR=${1:?каталог}
mkdir -p "$DIR/collections/collection-root/me/book"
book="$DIR/collections/collection-root/me/book"
printf '{"tag": "VADDRESSBOOK", "D:displayname": "Рабочие"}' > "$book/.Radicale.props"
printf 'BEGIN:VCARD\r\nVERSION:3.0\r\nUID:1\r\nFN:Анна Соколова\r\nN:Соколова;Анна;;;\r\nEMAIL:anna@example.test\r\nEND:VCARD\r\n' > "$book/1.vcf"
printf 'BEGIN:VCARD\r\nVERSION:3.0\r\nUID:2\r\nFN:Борис Лебедев\r\nN:Лебедев;Борис;;;\r\nEMAIL:boris@example.test\r\nTEL:+7 900 000-00-00\r\nEND:VCARD\r\n' > "$book/2.vcf"
printf 'me:testpass\n' > "$DIR/users"
nohup python3 -m radicale --config "" --server-hosts 127.0.0.1:10180 --auth-type htpasswd --auth-htpasswd-filename "$DIR/users" \
  --auth-htpasswd-encryption plain --rights-type owner_only --storage-filesystem-folder "$DIR/collections" > "$DIR/radicale.log" 2>&1 &
echo $! > "$DIR/radicale.pid"
i=0
while ! python3 -c "import socket;socket.create_connection(('127.0.0.1',10180),1)" 2>/dev/null; do
  i=$((i+1)); [ $i -gt 30 ] && { echo "Radicale не запустился"; cat "$DIR/radicale.log"; exit 1; }
  sleep 0.5
done
echo "Radicale готов: 127.0.0.1:10180"
