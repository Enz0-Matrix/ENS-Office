#!/bin/sh
# Установка ENS-Slides для РЕД ОС 7 без прав администратора — в домашнюю папку.
# Запуск: sh install-user.sh   Удаление: sh install-user.sh --remove
set -e
here=$(cd "$(dirname "$0")" && pwd)
# Общая папка ENS-Office, внутри папка приложения (так же в rpm: /opt/ENS-Office/ENS-Slides).
root="$HOME/.local/share/ENS-Office"
dest="$root/ENS-Slides"
apps="$HOME/.local/share/applications"
icons="$HOME/.local/share/icons/hicolor/128x128/apps"
if [ "$1" = "--remove" ]; then
  rm -rf "$dest" "$apps/ens-slides-r7.desktop" "$icons/ens-slides-r7.png"
  rmdir "$root" 2>/dev/null || true
  echo "ENS-Slides удалена (ваши презентации и временные файлы восстановления не тронуты)."
  exit 0
fi
mkdir -p "$dest" "$apps" "$icons"
cp -r "$here/ens-slides-r7" "$here/ui" "$dest/"
chmod +x "$dest/ens-slides-r7"
cp "$here/ens-slides-r7.png" "$icons/"
sed "s|^Exec=ens-slides-r7|Exec=$dest/ens-slides-r7|; s|^Icon=ens-slides-r7|Icon=$icons/ens-slides-r7.png|" \
  "$here/ens-slides-r7.desktop" > "$apps/ens-slides-r7.desktop"
update-desktop-database -q "$apps" 2>/dev/null || true
echo "Готово: ENS-Slides появилась в меню «Офис»."
echo "Чтобы .pptx открывались двойным щелчком: правая кнопка на файле → «Открыть с помощью» → ENS-Slides → «Запомнить»."
