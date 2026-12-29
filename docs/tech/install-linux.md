# rpm и deb для Linux (не РЕД ОС 7): установка в общую папку

Часть схемы «Установка в общую папку» (`install.md`, PR #298). Программа ставится в `/opt/ENS-Office/ENS-<Приложение>`, ссылка в `/usr/bin`, ярлык и значок в `/usr/share`.

Бандлер Tauri ставит программу в `/usr/bin` и не умеет `/opt/ENS-Office/...`, поэтому rpm и deb собирает `tools/pack-linux.sh <text|table|dialog> <версия> <бинарник> <значок 128x128.png> <каталог>` из бинарника Tauri (`target/release/ens-text`, `ens-table`, `ens-dialog`). AppImage остаётся одним файлом (его по-прежнему собирает Tauri).

- Имя пакета прежнее (`ens-text`, `ens-table`): обновление заменяет пакет бандлера, его файлы удаляются.
- Ярлыки: `app/<app>/linux/ens-<app>.desktop` (`Exec=ens-<app> %F`, ассоциация docx у Text, xlsx у Table).
- Зависимости: deb `libwebkit2gtk-4.1-0`, `libgtk-3-0`; rpm `webkit2gtk4.1`, `gtk3`.
- Каталог `/opt/ENS-Office` общий для всех приложений (`%dir` в rpm).
- Данные пользователя не затрагиваются (`~/.local/share/ens-<app>` отдельно от установки).
- Новое приложение (Slides, Dialog): добавить `app/<app>/linux/ens-<app>.desktop` и ветку в `case` скрипта.

## Патч для `.github/workflows/ci.yml` (на 29.12.2026 применён, выпуски собираются так)

Задания `desktop-text` и `desktop-table` (workflow правит владелец). Для Table в путях `text` заменить на `table`.

В `matrix` для linux:
```diff
           - name: linux
             os: ubuntu-22.04
-            bundles: appimage,rpm,deb
+            bundles: appimage
```
Шаг после «Сборка приложения»:
```diff
+      - name: rpm и deb в общую папку /opt/ENS-Office
+        if: matrix.name == 'linux'
+        shell: bash
+        run: |
+          ver=$(node -p "require('./app/text/package.json').version")
+          bash tools/pack-linux.sh text "$ver" app/text/src-tauri/target/release/ens-text app/text/src-tauri/icons/128x128.png app/text/pkg-out
```
В загрузке артефактов:
```diff
-            app/text/src-tauri/target/release/bundle/**/*.rpm
-            app/text/src-tauri/target/release/bundle/**/*.deb
+            app/text/pkg-out/*.rpm
+            app/text/pkg-out/*.deb
```
`rpm` для сборки в CI уже ставится (`apt-get install ... rpm`).

## Что не проверено

- rpm из скрипта не собирался (`rpmbuild` в среде нет). Собранный deb проверен только по содержимому (`dpkg-deb -c`, `-I`), не устанавливался.
- Запуск программы из `/opt/ENS-Office/ENS-<Приложение>` (бинарник Tauri не зависит от своего пути, но это не проверялось), обновление `rpm -U` и `dpkg -i` поверх пакета бандлера, ассоциации файлов.
- `ENS-Table`: ярлык и ветка скрипта написаны по образцу Text, deb для Table не собирался.

## ENS-Dialog (добавлено 15.12.2026)
`tools/pack-linux.sh dialog <версия> app/dialog/src-tauri/target/release/ens-dialog app/dialog/src-tauri/icons/128x128.png app/dialog/pkg-out` собирает rpm и deb с установкой в `/opt/ENS-Office/ENS-Dialog` (ярлык `app/dialog/linux/ens-dialog.desktop`, раздел deb `mail`). Проверено: оба пакета собираются, содержимое `/opt/ENS-Office/ENS-Dialog/ens-dialog`, ссылка `/usr/bin/ens-dialog`, `.desktop`, значок. В CI для `desktop-dialog` по образцу Text: `bundles: appimage` (вместо `appimage,rpm,deb`), затем шаг «Пакеты rpm и deb в /opt/ENS-Office» `bash tools/pack-linux.sh dialog "$ver" ... app/dialog/pkg-out` и в артефакт `app/dialog/pkg-out/*.rpm` и `*.deb` вместо `src-tauri/target/release/bundle/**/*.rpm` и `*.deb`.
