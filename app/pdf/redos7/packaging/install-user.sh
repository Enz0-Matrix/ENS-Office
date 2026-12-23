#!/bin/sh
# Установка ENS-PDF для РЕД ОС 7 без прав администратора — в домашнюю папку.
# Запуск: sh install-user.sh   Удаление: sh install-user.sh --remove
set -e
here=$(cd "$(dirname "$0")" && pwd)
# Общая папка ENS-Office, внутри папка приложения (так же в rpm: /opt/ENS-Office/ENS-PDF).
root="$HOME/.local/share/ENS-Office"
dest="$root/ENS-PDF"
apps="$HOME/.local/share/applications"
icons="$HOME/.local/share/icons/hicolor/128x128/apps"
if [ "$1" = "--remove" ]; then
  rm -rf "$dest" "$apps/ens-pdf-r7.desktop" "$icons/ens-pdf-r7.png"
  rmdir "$root" 2>/dev/null || true
  echo "ENS-PDF удалена (ваши документы и временные файлы восстановления не тронуты)."
  exit 0
fi
mkdir -p "$dest" "$apps" "$icons"
cp -r "$here/ens-pdf-r7" "$here/ui" "$dest/"
chmod +x "$dest/ens-pdf-r7"
cp "$here/ens-pdf-r7.png" "$icons/"
sed "s|^Exec=ens-pdf-r7|Exec=$dest/ens-pdf-r7|; s|^Icon=ens-pdf-r7|Icon=$icons/ens-pdf-r7.png|" \
  "$here/ens-pdf-r7.desktop" > "$apps/ens-pdf-r7.desktop"
update-desktop-database -q "$apps" 2>/dev/null || true
echo "Готово: ENS-PDF появилась в меню «Офис»."
echo "Чтобы .pdf открывались двойным щелчком: правая кнопка на файле → «Открыть с помощью» → ENS-PDF → «Запомнить»."
