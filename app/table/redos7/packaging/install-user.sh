#!/bin/sh
# Установка ENS-Table для РЕД ОС 7 без прав администратора — в домашнюю папку.
# Запуск: sh install-user.sh   Удаление: sh install-user.sh --remove
set -e
here=$(cd "$(dirname "$0")" && pwd)
# Общая папка ENS-Office, внутри папка приложения (так же в rpm: /opt/ENS-Office/ENS-Table).
root="$HOME/.local/share/ENS-Office"
dest="$root/ENS-Table"
# Прежнее место установки (до 1.0.2): только программа и интерфейс, данные лежат отдельно в ~/.local/share/ens-table.
old="$HOME/.local/share/ens-table-r7"
apps="$HOME/.local/share/applications"
icons="$HOME/.local/share/icons/hicolor/128x128/apps"
if [ "$1" = "--remove" ]; then
  rm -rf "$dest" "$old" "$apps/ens-table-r7.desktop" "$icons/ens-table-r7.png"
  rmdir "$root" 2>/dev/null || true
  echo "ENS-Table удалена (ваши книги и временные файлы восстановления не тронуты)."
  exit 0
fi
mkdir -p "$dest" "$apps" "$icons"
cp -r "$here/ens-table-r7" "$here/ui" "$dest/"
chmod +x "$dest/ens-table-r7"
cp "$here/ens-table-r7.png" "$icons/"
sed "s|^Exec=ens-table-r7|Exec=$dest/ens-table-r7|; s|^Icon=ens-table-r7|Icon=$icons/ens-table-r7.png|" \
  "$here/ens-table-r7.desktop" > "$apps/ens-table-r7.desktop"
update-desktop-database -q "$apps" 2>/dev/null || true
# Старая установка удаляется только после успешной новой; пользовательские данные (~/.local/share/ens-table) не затрагиваются.
if [ -d "$old" ]; then rm -rf "$old"; echo "Прежняя установка ($old) заменена."; fi
echo "Готово: ENS-Table появилась в меню «Офис»."
echo "Чтобы .xlsx открывались двойным щелчком: правая кнопка на файле → «Открыть с помощью» → ENS-Table → «Запомнить»."
