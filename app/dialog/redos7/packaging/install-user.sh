#!/bin/sh
# Установка ENS-Dialog для РЕД ОС 7 без прав администратора — в домашнюю папку.
# Запуск: sh install-user.sh   Удаление: sh install-user.sh --remove
set -e
here=$(cd "$(dirname "$0")" && pwd)
# Общая папка ENS-Office, внутри папка приложения (так же в rpm: /opt/ENS-Office/ENS-Dialog).
root="$HOME/.local/share/ENS-Office"
dest="$root/ENS-Dialog"
apps="$HOME/.local/share/applications"
icons="$HOME/.local/share/icons/hicolor/128x128/apps"
if [ "$1" = "--remove" ]; then
  rm -rf "$dest" "$apps/ens-dialog-r7.desktop" "$icons/ens-dialog-r7.png"
  rmdir "$root" 2>/dev/null || true
  echo "ENS-Dialog удалена (ваша почта и данные программы не тронуты)."
  exit 0
fi
mkdir -p "$dest" "$apps" "$icons"
cp -r "$here/ens-dialog-r7" "$here/ui" "$dest/"
chmod +x "$dest/ens-dialog-r7"
cp "$here/ens-dialog-r7.png" "$icons/"
sed "s|^Exec=ens-dialog-r7|Exec=$dest/ens-dialog-r7|; s|^Icon=ens-dialog-r7|Icon=$icons/ens-dialog-r7.png|" \
  "$here/ens-dialog-r7.desktop" > "$apps/ens-dialog-r7.desktop"
update-desktop-database -q "$apps" 2>/dev/null || true
echo "Готово: ENS-Dialog появилась в меню «Офис»."
