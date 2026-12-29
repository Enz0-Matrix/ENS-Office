# Сборка, CI и выпуск ENS-Office

Документ для разработчиков. **Дополнение 29.12.2026** (по `ci.yml` и выпускам от 28.12.2026; разделы ниже писались для трёх
приложений, где расходятся, верно это):

- Приложений пять: добавились ENS-PDF (`release_pdf`, тег `pdf-v…`) и ENS-Dialog (`release_dialog`, тег `dialog-v…`).
- В каждый выпуск входят 9 файлов (у ENS-Table) или 8 (у остальных): установщик Windows, AppImage, deb, rpm, rpm и tar.gz для
  РЕД ОС 7, apk, `SHA256SUMS.txt`; у ENS-Table ещё браузерная версия. apk пробный: если Android не собрался, выпуск выходит без него.
- Поле `attach_apk` добавляет apk в готовый выпуск (`../07-android.md`).
- Выпуски Slides, PDF и Dialog помечаются «предварительная версия». Text, как и Table, в выпусках 2.x обычный.
- Пока идёт выпуск, в `main` не сливают: новый прогон отменяет сборку.

Составлен 30.11.2026 по `.github/workflows/ci.yml` и `CLAUDE.md` на `main` (ENS-Table 1.6.3). Описание полное для ENS-Table; для
ENS-Text и ENS-Slides — общая схема, детали их сборок смотрите в их документах (`docs/tech/`). Что не проверялось — помечено «не проверено».

## 1. Одна схема CI на три приложения

Всё лежит в одном файле `.github/workflows/ci.yml` (одна рабочая схема GitHub Actions, 498 строк). **Менять её нужно только по прямой просьбе владельца
проекта** (правило `CLAUDE.md`). Сбой на шаге `actions/upload-artifact` (бывает на стороне GitHub) — не повод править код.

**Когда запускается** (начало файла, блок `on:`): `push` в `main`; `pull_request` (все ветки проверяются через PR); теги `v*`, `text-v*`, `slides-v*` (выпуски);
ручной запуск «Run workflow» (`workflow_dispatch`) с необязательными полями `release_table`, `release_text`, `release_slides`.
`concurrency: ci-<ref>` с `cancel-in-progress: true`: новый push в ту же ветку отменяет прошлый прогон (на `main` при серии слияний подряд часть прогонов
отменяется — это нормально).

| Задание | Строка | Что делает | Зависит от |
|---|---|---|---|
| `engine` («Тесты движка») | 36 | `cargo test --lib -p ironcalc_base`; то же с `ENS_VERIFY_INCREMENTAL=1`; `cargo test -p ironcalc --lib --tests` (в `core/ironcalc`) | — |
| `desktop` («Сборка linux / windows») | 55 | ENS-Table: `npm ci`, движок в wasm, `npm run check`, `cargo test --release` в `src-tauri`, `tauri build`, браузерная версия, версия для РЕД ОС 7 | `engine` |
| `release` («Выпуск на GitHub») | 296 | выпуск ENS-Table (см. §3) | `desktop` |
| `text`, `desktop-text`, `release-text` | 157, 208, 340 | ENS-Text: типы, сборка, проверки в браузере (Playwright, Chromium), LibreOffice-сверка, помощник РЕД ОС 7, установщики, выпуск | `text` → `desktop-text` |
| `slides`, `desktop-slides`, `release-slides` | 378, 408, 462 | ENS-Slides: то же без помощника РЕД ОС 7 | `slides` → `desktop-slides` |

Задания `text*` и `slides*` пропускаются в режиме выпуска ENS-Table (`if: … inputs.release_table == ''`), и наоборот: в режиме выпуска одного приложения проверки других
не запускаются.

### Что делает `desktop` (ENS-Table), по шагам
Матрица: `linux` на `ubuntu-22.04` (пакеты `appimage,rpm,deb`) и `windows` на `windows-latest` (пакет `nsis`).
1. Linux: системные библиотеки окна (`libwebkit2gtk-4.1-dev` и др.), Rust stable с целью `wasm32-unknown-unknown`, `wasm-bindgen@0.2.126`, кэш Rust, Node 22.
2. `npm ci` → `npm run engine` (движок, см. [core.md](core.md)) → `npm run check` → `cargo test --release` в `app/table/src-tauri` → `npx tauri build --bundles …`.
3. Только Linux: браузерная версия одним файлом (`ENS_SINGLE=1 npx vite build && node scripts/build-single.mjs`); версия для РЕД ОС 7: `cargo zigbuild --release --target
   x86_64-unknown-linux-gnu.2.17` в `app/table/redos7` (сборка под **glibc 2.17**, чтобы запускалась на старых системах; шаг печатает самую новую нужную версию glibc
   командой `objdump -T`), затем архив `ENS-Table_<версия>_redos7.tar.gz` и пакет `ens-table-r7-<версия>-1.x86_64.rpm` по `redos7/packaging/ens-table-r7.spec`
   (`rpmbuild`; пакет ставит программу, значок и `.desktop`-файл; без прав администратора — `install-user.sh` из архива).
4. `actions/upload-artifact`: артефакты `ens-table-linux` и `ens-table-windows` (AppImage, rpm, deb, установщик `*-setup.exe`, `ens-table.exe`, `*_browser.html`, rpm и tar.gz
   для РЕД ОС 7), срок хранения 30 дней (`retention-days: 30`), `if-no-files-found: error`.

## 2. Версии

Версия приложения ENS-Table хранится в **восьми файлах** `app/table`, все должны совпадать:

| Файл | Что |
|---|---|
| `src/version.ts` | `APP_VERSION` — её видит пользователь и **сверяет выпуск** (§3), она же формат снимков восстановления |
| `package.json`, `package-lock.json` (2 места вверху) | пакет npm |
| `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (запись `ens-table`) | оболочка Tauri |
| `src-tauri/tauri.conf.json` | версия установщика |
| `redos7/Cargo.toml`, `redos7/Cargo.lock` (запись `ens-table-redos7`) | помощник РЕД ОС 7 |

Меняется **только номер** (в PR версии 1.6.3 — 9 строк в 8 файлах). Заметки к выпуску — `docs/releases/v<версия>.md` (первая строка — заголовок выпуска, затем разделы,
в конце список файлов и контрольные суммы). Для ENS-Text и ENS-Slides — теги `text-v<версия>`, `slides-v<версия>` и заметки `docs/releases/text-v….md`, `slides-v….md`
(файлы версий: `app/text/src/version.ts`, `app/slides/src/version.ts`; полный перечень их файлов версий не проверялся).

## 3. Выпуск ENS-Table

Порядок, по которому выпущены 1.6.0–1.6.3:
1. Номер версии согласован с владельцем. PR «ENS-Table X.Y.Z: версия и заметки к выпуску» (8 файлов версии + `docs/releases/vX.Y.Z.md`) сливается **последним**, когда все
   остальные изменения уже в `main`.
2. CI на `main` зелёный (в том числе «Сборка linux» и «Сборка windows»).
3. GitHub → Actions → «CI» → «Run workflow», ветка `main`, поле **`release_table` = `vX.Y.Z`**. Тег создаётся сам на текущем коммите. Либо вручную поставить тег `vX.Y.Z`
   (задание `release` срабатывает и по тегу `v*`).
4. Задание `release` (`ci.yml:296`) скачивает артефакты `ens-table-*`, собирает в `release/` файлы (`*.AppImage`, `*.deb`, `*.rpm`, `*.tar.gz`, `*_browser.html`,
   `*-setup.exe`), считает `SHA256SUMS.txt` и создаёт выпуск `gh release create` с заметками из `docs/releases/vX.Y.Z.md`. Если выпуск с таким тегом уже есть, файлы
   **добавляются поверх** (`gh release upload --clobber`), а заголовок и заметки обновляются.
5. **Защита от чужого номера:** при запуске кнопкой тег обязан начинаться на `v` и цифру и совпадать с `APP_VERSION` из `app/table/src/version.ts` — иначе задание падает с
   объяснением. Эта проверка есть только у ENS-Table; у ENS-Text и ENS-Slides проверяется лишь префикс тега (`text-v`, `slides-v`).
6. После выпуска: проверить на странице Releases, что файлов восемь (установщик Windows, AppImage, deb, rpm, rpm для РЕД ОС 7, tar.gz для РЕД ОС 7, браузерная версия,
   `SHA256SUMS.txt`) и что заметки на месте.

Выпуски ENS-Text и ENS-Slides создаются с отметкой «предварительная версия» (`--prerelease`), выпуск ENS-Table — без неё.
Принятое в проекте правило: **выпуск запускается только по слову владельца**, как и слияние PR (`docs/handoff/table-2.md`, раздел «Правила»).

## 4. Ветки, PR, коммиты (`CLAUDE.md`)

- В `main` не пушат напрямую. Работа в ветках, оформление через PR; описание PR **по-русски**: что сделано, как проверено, что не проверено. База PR — `main`.
- Маленькие коммиты, одна тема на коммит; сообщения коммитов по-русски.
- Перед PR: проверка типов, тесты редактора, на котором работали, и общие тесты. Не заявлять, что проверено то, что не запускалось.
- Общий код (`app/shared`) — отдельным PR; проверять типы и `vite build` во всех редакторах (ENS-Table, ENS-Text, ENS-Slides).
- Движок (`core/ironcalc`) используется только ENS-Table: после его правок — `cargo test -p ironcalc_base --lib` (обычный и с `ENS_VERIFY_INCREMENTAL=1`) и
  `cargo test -p ironcalc --lib --tests`; эталон — только Excel.
- Решения по архитектуре и формату — в `docs/02-decisions.md` (нумерованные ADR), план и статус проверок — в `docs/`.
- Не коммитить секреты, токены, ключи; токен GitHub — только на этот репозиторий, короткого срока. Не использовать `--dangerously-skip-permissions`.
- Старые ветки и PR закрываются решением автора (старые PR, для которых нет общего предка с `main`, сверяются по содержимому файлов, а не по коммитам).

## 5. Лицензии

- Открытая часть — **AGPL-3.0-or-later** (`LICENSE`, текст дословный, не изменять). Заголовок в файлах: `// SPDX-License-Identifier: AGPL-3.0-or-later`.
- Двойное лицензирование: коммерческая лицензия отдельно (`COMMERCIAL-LICENSE.md`); Pro-модули помечаются заголовком `// ENS-Office Pro, модуль «…»`,
  `// Copyright (C) 2026 …`, `// SPDX-License-Identifier: LicenseRef-ENS-Commercial` и **не должны зависеть от (A)GPL-библиотек**. (На 30.11.2026 Pro-файлов в репозитории нет.)
- Внешний вклад — только по соглашению участника `CLA.md` (версия 1.0): нужно, чтобы правообладатель мог распространять вклад под обеими лицензиями.
- Новая зависимость: проверить совместимость лицензии и **добавить запись в `THIRD_PARTY_NOTICES.md`** (таблица: компонент, для чего, лицензия, авторы); если
  лицензия сомнительна — спросить владельца. Форк IronCalc — MIT или Apache-2.0, тексты в `core/ironcalc/LICENSE-*`. Шрифты (Carlito, Caladea, Arimo, Tinos, Cousine) и значки
  Fluent UI — свободные, перечислены там же. Файлы `NOTICE`, `TRADEMARK.md`, `AUTHORS.md` — рядом с `LICENSE`.

## 6. Известные особенности CI

- **Лимиты аккаунта GitHub.** 29–30.11.2026 сборки сначала падали на `upload-artifact` («Artifact storage quota has been hit»), затем задания перестали стартовать («recent
  account payments have failed or your spending limit needs to be increased»). Причина — репозиторий был приватным, и у личного аккаунта кончились бесплатные минуты Actions и
  место под артефакты (по нашим подсчётам в ноябре набралось около 270 прогонов по 6 тяжёлых сборок на Linux и Windows). После перевода репозитория в публичный (лимиты там
  не действуют) всё заработало. Если репозиторий снова сделают приватным, лимиты вернутся (точные цифры тарифа не проверялись).
- Предупреждение `Node.js 20 is deprecated` для `actions/checkout@v4`, `setup-node@v4`, `upload-artifact@v4` — действия принудительно запускаются на Node 24; сбоя не вызывает
  (на 30.11.2026).
- «Выпуск …» (`release*`) в обычных прогонах показываются как пропущенные (`skipped`) — так и задумано.
- Длительность по прогону 30.11.2026 (`main`, коммит `b16a5cf`, попытка 3): «Тесты движка» ≈5 мин, «Сборка linux» ≈11 мин, «Сборка windows» ≈13 мин (ENS-Table), ENS-Text 9–11 мин, ENS-Slides 7–8 мин; задания `desktop*` ждут `engine`, поэтому весь прогон — порядка 20 минут.

## 7. Что не проверено в этом документе
- Содержимое заданий `text*` и `slides*` описано по названиям шагов, не по ходу выполнения.
- Выпуск проверялся на практике для ENS-Table (v1.6.0–v1.6.3); у ENS-Text и ENS-Slides порядок описан по `ci.yml`.
- Содержимое `redos7/packaging/ens-table-r7.spec` и `install-user.sh` не разбиралось построчно.
