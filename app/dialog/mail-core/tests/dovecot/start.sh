#!/bin/sh
# Локальный Dovecot для проверок ENS-Dialog (CI и разработка). Нужны root и пакет dovecot-imapd.
# Запуск: sh start.sh <каталог>  -> IMAP на 127.0.0.1:10143, пользователь me@ens.test, пароль testpass, письма из load.py.
set -e
DIR=${1:?каталог}
here=$(cd "$(dirname "$0")" && pwd)
id ensmail >/dev/null 2>&1 || useradd -r -M -s /usr/sbin/nologin ensmail
mkdir -p "$DIR/run" "$DIR/mail"
chown -R ensmail:ensmail "$DIR/mail"
chmod 755 "$DIR" "$DIR/run"
cat > "$DIR/dovecot.conf" <<CONF
base_dir = $DIR/run
log_path = $DIR/dovecot.log
protocols = imap
listen = 127.0.0.1
ssl = no
disable_plaintext_auth = no
auth_mechanisms = plain
first_valid_uid = 1
mail_location = maildir:$DIR/mail/%u
passdb {
  driver = static
  args = password=testpass
}
userdb {
  driver = static
  args = uid=ensmail gid=ensmail home=$DIR/mail/%u
}
service imap-login {
  inet_listener imap {
    port = 10143
  }
  inet_listener imaps {
    port = 0
  }
}
namespace inbox {
  inbox = yes
  mailbox Отправленные {
    special_use = \Sent
    auto = create
  }
  mailbox Корзина {
    special_use = \Trash
    auto = subscribe
  }
  mailbox Черновики {
    special_use = \Drafts
    auto = create
  }
}
CONF
dovecot -c "$DIR/dovecot.conf" >/dev/null 2>&1
i=0
while ! python3 -c "import socket;socket.create_connection(('127.0.0.1',10143),1)" 2>/dev/null; do
  i=$((i+1)); [ $i -gt 30 ] && { echo "Dovecot не запустился"; cat "$DIR/dovecot.log"; exit 1; }
  sleep 0.5
done
python3 "$here/load.py"
echo "Dovecot готов: 127.0.0.1:10143, me@ens.test / testpass"
