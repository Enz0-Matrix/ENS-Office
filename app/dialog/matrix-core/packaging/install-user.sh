#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Модуль чата для ENS-Dialog, установленной в домашнюю папку.
# Запуск: sh install-user.sh   Удаление: sh install-user.sh --remove
set -e
here=$(cd "$(dirname "$0")" && pwd)
dest="$HOME/.local/share/ENS-Office/ENS-Dialog"
if [ "$1" = "--remove" ]; then
  rm -f "$dest/ens-dialog-chat"
  echo "Модуль чата удалён."
  exit 0
fi
[ -d "$dest" ] || { echo "Сначала установите ENS-Dialog (не найдена папка $dest)." >&2; exit 1; }
install -m 0755 "$here/ens-dialog-chat" "$dest/ens-dialog-chat"
echo "Готово: перезапустите ENS-Dialog, появится кнопка «Чат»."
