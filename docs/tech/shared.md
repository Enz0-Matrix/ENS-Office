# Общий код интерфейса (`app/shared`)

Документ для разработчиков. Составлен 30.11.2026, дополнен 29.12.2026 по коду `main`. Ссылки `файл:строка` — на текущий код, строки могут сместиться: ищите по имени. Что не проверялось — помечено «не проверено». Решение — ADR-016 в [`docs/02-decisions.md`](../02-decisions.md). Редакторы описаны в [text.md](text.md) и [table.md](table.md) (при слиянии `docs/tech-table-core`); движок таблиц — в [core.md](core.md).

## 1. Правила

- `app/shared` — код, которым пользуются **все** приложения (ENS-Table, ENS-Text, ENS-Slides, ENS-PDF, ENS-Dialog): лента, команды, платформа, настройки, шрифты, значки, темы, стили, обезличивание.
- Своих зависимостей нет (нет `package.json` и `node_modules`): Tauri, шрифты `@fontsource`, значки Fluent ставит каждый редактор у себя. Импорты «голых» пакетов из файлов `app/shared/src` разрешаются плагином `sharedDeps(appRoot)` из `app/shared/vite-shared.ts` так, как если бы их написал сам редактор (в его `node_modules`); для проверки типов у редактора в `tsconfig.json` задан `paths` для `@tauri-apps/*`.
- Отсюда нельзя импортировать код приложений (`app/table`, `app/text` и других).
- Любая правка — **отдельным PR** с проверкой всех приложений: `npm run check` в `app/table` (без собранного `src/engine-pkg` падает на импорте движка, это не от правок), `app/text`, `app/slides`, `app/pdf`, `app/dialog`; тесты редактора, на котором работали. Тесты движка обезличивания — `node app/shared/tests/run.mjs` (нужен `npm ci` в `app/text`).
- Заголовок файлов: `// SPDX-License-Identifier: AGPL-3.0-or-later`.

## 2. Что где лежит (`app/shared/src`)

| Файл | Что делает |
|---|---|
| `commands.ts` | реестр команд (ADR-003): `register(...)`, `command(id)`; лента, меню, горячие клавиши и поиск вызывают одну и ту же команду по `id`; сочетания записываются по физической клавише (`event.code`, например `Ctrl+Shift+KeyL`), поэтому работают и в русской раскладке |
| `ribbon.ts` | лента в стиле Office 2021–2024, описана данными: `RibbonItem` → `RibbonGroup` → `RibbonTab`; `renderRibbon(tabsEl, bodyEl, onFile, tabs)`; общие списки `FONTS`, `FONT_SIZES`, `NUMBER_FORMATS`; выбор цвета `pickColor` |
| `ribbon.ts` (контекстные вкладки) | поле `context: { color, when }` у `RibbonTab` делает вкладку контекстной (ADR-024): она видна, пока `when()` истинно, стоит правее обычных, с цветной полоской; `refreshContextTabs(activate?)` обновляет показ и по желанию открывает вкладку |
| `save-image.ts` | «Сохранить как рисунок»: `parseImageSrc` (разбор адреса `data:`), `defaultImageName` (имя по подписи без запрещённых знаков), `saveImageAs` (окно «Сохранить как» в программе для компьютера, скачивание в браузере); расширение по типу источника (png, jpg, gif, webp, svg, bmp) |
| `platform.ts` | платформа: признаки `isTauri` (`__TAURI_INTERNALS__`), `isLocalApp` (помощник РЕД ОС 7 по токену), `isDesktop`; окна открытия и сохранения (`pickOpen`, `pickSave`, `setDialogProfile`), `readFile`, `saveFile` (атомарное сохранение; ошибка `CHANGED_ON_DISK`, если файл изменили снаружи), восстановление после сбоя (`recovery`), копии версий (`historyStore`, `historyList`), буфер обмена, `openWindow`, `closeGuardLocal` |
| `splash.ts` | общий каркас логотипа (1.12.2026, по слову пользователя): `LogoSpec` (имя, `viewBox`, `svg` внутри него, `css` с анимацией по `.ens-logo[data-motion="full"]`, `softCss` для «уменьшить движение»), `logoMarkup` (подложка с мягким градиентом, виньеткой, тонкой рамкой и свечением, тень, скруглённые углы, светлая и тёмная тема по переменным темы, подпись), `showStartupSplash(spec, {durationMs})` (заставка при запуске: не перехватывает мышь, уходит сама через 1,4 с или по нажатию, учитывает `settings.startupSplash`, при «уменьшить движение» без движения), `busyOverlay(spec, {title, name})` (окно «задумчивость»: проценты, время, «Отмена»). Каждый редактор подставляет свой `LogoSpec` (ENS-Table: `app/table/src/logo.ts`) и сам рисует чекбокс «Показывать заставку при запуске» в Параметрах. Фазы: на `.ens-logo` стоит `data-phase="start"` (заставка, один проход, рисунок остаётся собранным: `animation-fill-mode: both`) или `"think"` (цикл), переменные `--ens-dur` (длительность прохода, `LogoSpec.durationMs`, по умолчанию 1400 мс) и `--ens-iter` (`1` или `infinite`); `LogoSpec.caption` (подпись), `viewBox` любой, `size` по ширине или по высоте (`side`). `softCss: ''` значит «в режиме уменьшить движение совсем без анимации». Названия `@keyframes` с префиксом редактора (`ens-logo-text-*`). Для тестов: после заставки `window.__ensSplashDone === true` и событие `ens-splash-end`. Только CSS и SVG, `color-mix` (Chromium 111+, на 128 есть). |

**Ранняя заставка (8.12.2026).** Раньше заставка рисовалась скриптом и появлялась после пустого окна. Теперь сборка кладёт её в `index.html`: плагин `earlySplash({ spec, settingsKey, skipWebdriver? })` из `app/shared/vite-shared.ts` вставляет CSS в `<head>` и в начало `<body>` элемент `#ens-early` (статичный логотип, ядро без окна браузера в `splash-core.ts`: `BASE_CSS`, `logoHtml`) и маленький встроенный скрипт, который убирает его при `startupSplash: false` (и при `navigator.webdriver`, если `skipWebdriver`, для заставки в тесте `?splash=1`), запасной таймер 20 с. `showStartupSplash` берёт этот элемент и оживляет, второй не создаёт. Длительность: настройка `startupSplashSeconds` (1–10 с, по умолчанию 3), считается от начала загрузки страницы (минимум 0,9 с анимации после загрузки скриптов). Подключение в редакторе: `plugins: [earlySplash({ spec: логотип, settingsKey: 'ens-…​.settings' })]` в `vite.config.ts` и `showStartupSplash(логотип)` без своей длительности. Тест: `app/table/tests/startup-splash.mjs`.
| `input-menu.ts` | своё контекстное меню полей ввода (`installInputMenu()` при запуске редактора): правый щелчок по `input` (кроме флажков, кнопок и т. п.) и `textarea` показывает «Вырезать, Копировать, Вставить, Выделить всё» вместо меню браузера (в Chromium на РЕД ОС оно содержало «Назад», «Обновить», «Сохранить как…»); «Вставить» читает буфер через `platform.readText`; Shift + правый щелчок оставляет системное меню (орфография). Подключено в Table, Text, Slides. Тест: `app/shared/tests/input-menu.mjs` |
| `settings.ts` | настройки пользователя (хранятся в браузере, в оболочке Tauri — в профиле): `settings`, `saveSettings`, общие списки `recent`/`pinned` (`updateShared`); среди прочего `decimal`, `autosaveMinutes`, `saveReminderMinutes`, `theme` |
| `themes-extras.ts` | расширения файла темы (ADR-029, 8.12.2026; частицы рисуются в ~24 кадра в секунду на холсте в половину разрешения): `options` (окно «Настройки темы» `openThemeSettings`, атрибуты `data-opt-*` для CSS), `particles` (снег и листья, один canvas, 30 кадров/с, до 150 частиц, пауза в фоне), `decor` (рисунок в углу, игрушки на нём расставляются щелчком), `ticker` (часы до даты), чистка SVG `sanitizeSvg`; состояние в `settings.themeState`. Вызывается из `applyTheme`. Формат: `themes/README.md`. Тест: `app/table/tests/theme-extras.mjs` |
| проверка контраста тем | `app/shared/tests/theme-contrast.mjs` (24.12.2026): все пять редакторов, все встроенные темы. Для каждой сцены (вкладки ленты, меню и окна её кнопок, меню по правой кнопке, разделы «Файл») снимок окна с прозрачным текстом даёт настоящий фон, считается отношение яркостей по WCAG (4,5:1, крупный текст 3:1) для надписей, значений и подсказок в полях. Не проверяются текст документа, линейка и всплывающие сообщения. Свои темы из файлов и значки без текста не проверяются. Правила цвета: мелкий текст «цветом акцента» берёт `--accent-text` (в тёмных темах светлый), текст на акценте берёт `--on-accent` |
| `themes-help.ts` | окно «Где взять темы…» (темы-файлы, архивы выпуска, как загрузить). `migrateRemovedTheme` в `themes.ts`: сброс на классическую с сообщением для вынесенных тем (ADR-031). `tools/pack-themes.sh` собирает `ens-themes-extra.zip` и `ens-themes-seasons.zip` |
| `themes-season.ts`, `themes-seasons-data.ts` | автосмена темы по сезону (ADR-030): таблица дат `SEASON_TABLE`, `seasonThemeFor`, `seasonCheck`, `seasonManualPick`, `setSeasonAuto`, `startSeasonAuto` (при запуске и раз в час), настройки `seasonAuto` (по умолчанию выкл) и `seasonHold`; вшитые из файлов сезонные темы (`themes/seasons/*.json`) собираются в `themes.ts` через `themeFromJson`. Тест: `app/table/tests/theme-season.mjs` |
| `anonymize/restore.ts`, `anonymize/zip.ts`, `anonymize/literals.ts` | обратное обезличивание (ADR-032, 8.12.2026): `readEnsmap` (чтение файла соответствия, в том числе со сжатием), `planRestore` (найти псевдонимы в строках, изменённые формы, чужие и спорные), `restoreText`; `readZip` (zip: метод 0 и 8), `formulaLiterals` вынесена в `literals.ts`. Редактор даёт обход документа и запись; ENS-Table: `app/table/src/anonymize-restore-ui.ts`. Тест: `app/table/tests/anonymize-restore.mjs` |
| `themes.ts`, `themes.css`, `themes2.css`, `gridtheme.ts` | темы оформления: встроенные (`THEMES`) и свои из файлов (`parseThemeFile`, `readThemeFiles` (сразу несколько файлов), `themeTemplate`), `applyTheme`; цвета сетки. 8.12.2026: «Панцири» и «Броня» ушли из встроенных в файлы `themes/*.json` (формат и `{id}` в правилах описаны в `themes/README.md`), `REMOVED_THEME_IDS`: сохранённая тема, которой больше нет, открывается классической; переименованы «Диско-неон» → «Диско», «Детская больница» → «Медицина», «Круглые друзья» → «Детская» (номера `neon`, `clinic`, `bubbles` прежние, настройки не ломаются); новая «Космос» (`cosmos`: звёзды и туманность в заголовке и ленте, зонд Фон Неймана пролетает по заголовку и копирует себя (рядом появляется второй), кольцевая станция «фабрика-пончик» крутится и у неё летают мелкие корабли, светящийся куб с ИИ у вкладок мерцает гранями, планета в строке состояния; всё своё на CSS и SVG, анимация внутри SVG (SMIL), при «уменьшить движение» и «движение тем выключено» подставляются неподвижные копии). Тест: `app/table/tests/themes.mjs` |
| `fonts.ts`, `font-catalog.ts`, `font-picker.ts/.css` | встроенные свободные шрифты (OFL) с теми же размерами символов, что у Times New Roman, Arial, Calibri, Cambria (`BUNDLED_FONTS`, `FALLBACK_FONT = 'Carlito'`, `fontStack`, `loadFonts`); каталог распространённых шрифтов Windows/Linux/macOS; окно выбора шрифта «как в Word» |
| `icons.ts` | значки Fluent UI System Icons (MIT): только используемые; у ENS-Text дополнительные — `app/text/src/icons.ts` |
| `styles.css` | общие стили интерфейса (поля ввода, диалоги, лента и др.) |
| `save-reminder.ts` | напоминание «документ не сохранялся более N минут» (`createSaveReminder`): плашка убирается сама, как только документ сохранён любым способом; настройка `saveReminderMinutes`. Подключено в ENS-Text (`app/text/src/main.ts`); в ENS-Table и ENS-Slides на `main` не найдено |
| `bolt.ts`, `eggs.ts` | необязательный помощник «У. Болт» (выключен по умолчанию) и безобидные пасхалки (`configureEggs`: название, версия, благодарности) |
| `anonymize/` | движок обезличивания (см. §3) |
| `assets/logo-128.png` | логотип |

### Добавлено после 30.11.2026

| Файл | Что делает |
|---|---|
| `backstage.ts` | общая основа меню «Файл» (ADR-047): `createBackstage`, `NAV`, списки «Закреплённые» и «Последние» (`fileStore`). Приложение задаёт разделы и страницы. Тест: `app/shared/tests/backstage.mjs` |
| `ribbon-layout.ts`, `ribbon-customize.ts`, `ribbon-presets.ts`, `qat.ts` | настройка ленты и панели быстрого доступа (ADR-043): модель, окно, готовые виды. Хранение `ens-<app>.ribbonLayout`. Тесты: `ribbon-customize.mjs`, `qat.mjs`, `app/table/tests/ribbon-layout.mjs` |
| `hotkeys.ts`, `keytips.ts` | свои горячие клавиши (`ens-<app>.hotkeys`) и Alt-подсказки. Тесты: `hotkeys.mjs`, `keytips.mjs` |
| `zoom.ts` | Ctrl+колесо и Ctrl+плюс, минус, 0 меняют масштаб документа. Тест: `zoom.mjs` |
| `problem-report.ts` | «Что-то не так» (ADR-041) |
| `whats-new.ts` | карточка «Что нового» из заметок выпуска |
| `proof/` | орфография, запятые, общий словарь и окно «Словарь» (ADR-046). Тест: `dictionary.mjs` |
| `russian-cases.ts` | склонение ФИО и должностей |
| `mobile.ts`, `mobile.css`, `mobile-backups.ts`, `compact-chrome.ts` | телефонный слой (ADR-044) |
| `macro/`, `vba/` | безопасность макросов и интерпретатор VBA (ADR-039) |
| `smart-guides.ts` | направляющие и примагничивание |
| `save-text.ts`, `cfb.ts`, `cursors.ts`, `place.ts`, `select-list.ts`, `timeout.ts` | мелкие общие помощники |

Общие тесты в браузере запускаются из корня репозитория (`node app/shared/tests/<имя>.mjs`), описание запуска в начале
каждого файла.

## 3. Движок обезличивания (`anonymize/`, ADR-021, ADR-022)

Чистый TypeScript без зависимостей; только то, что есть в Chromium 128 (регулярные выражения с lookbehind, Unicode-классами, флагом `d`). Редакторы дают ему обход содержимого и записывают результат обратно (ENS-Text: `app/text/src/anonymize.ts`; ENS-Table: `app/table/src/anonymize-*.ts`).

| Файл | Что делает |
|---|---|
| `index.ts` | класс `Anonymizer`: `scan(items, rules)`, `scanAsync(...)` (пакетами, для больших книг), `apply(items, selected, документ)`, `commit(finding)`, `toEnsmap()`; `defaultSelection` (без находок в формулах); `COMPLETENESS_WARNING` |
| `detectors.ts` | детекторы: ФИО, телефон, email, паспорт, СНИЛС, ИНН, карта, адрес, госномер, населённый пункт, подразделение, организация, техника; разрешение пересечений по приоритету; правила и списки слов |
| `checks.ts` | контрольные суммы: ИНН (10 и 12), СНИЛС, алгоритм Луна |
| `dict.ts` | разбор словарей и правил пользователя (CSV/TXT, UTF-8): `parseNameList`, `parseWordList`, `parseRules`, `parsePhraseList`; основа слова `stem` |
| `mapping.ts` | таблица соответствия: стабильные псевдонимы («Лицо 1», «РСУ 1»), общие для листов и документов; `normalizeKey` |
| `xlsx.ts` | запись `….ensmap.xlsx` без зависимостей (минимальный zip + разметка xlsx; листы «Соответствия» и «Сведения») |
| `types.ts` | `Item`, `Finding`, `Rules`, `Category`, `MapRow` |

**ИНН и телефон (30.11.2026, по отзыву):** «ИНН» + 10/12 цифр находится без проверки контрольной суммы, «голые» 10/12 цифр — только с проверкой; телефон `+7`/`8`/`7` + 10 цифр с любой группировкой (до двух пробелов, дефисов, точек, скобок между цифрами), с `+7` допускается и 11 цифр (лишняя цифра в примерах). Значок команды «Обезличить» в лентах — `shield_keyhole` (`icons.ts`).

Находка: `key` = `id#начало`, `itemId`, `category`, `label`, `start`/`end` (позиции в тексте элемента), `original`, `alias`, `inFormula`. Элемент с `kind: 'formula'` ищется только внутри строковых литералов. Подсказка `hint` заменяет значение целиком. Тесты — `app/shared/tests/anonymize.test.cjs` (запуск `run.mjs` собирает TypeScript через `tsc` из `app/text/node_modules`), в том числе на файлах из `app/text/tests/fixtures`; скорость — 100 тыс. ячеек ≈1–2 с (измерено в тесте на синтетике, не на реальных данных).

Не сделано: чтение каталога `security-data` (словари подаются в движок редактором, но готового чтения каталога нет). Обратная замена по `.ensmap.xlsx` сделана позже (`anonymize/restore.ts`, ADR-032).

## 4. Что не проверено

- ENS-Slides подключает общий код частично (список в `app/slides/src` и `ribbon.ts` не сверялся построчно); поведение общего кода в ENS-Slides отдельно не проверялось.
- Работа `platform.ts` в оболочке РЕД ОС 7 и в Tauri на Windows проверяется только в CI сборками и вручную пользователем; здесь автоматических тестов нет.
- Пасхалки и «У. Болт» тестами не покрыты (в `tests/` ENS-Text есть тест пасхалки с благодарностями — не сверялся).

**Замер нагрузки анимации тем (8.12.2026, headless Chromium без GPU, окно 1300×800, 8 секунд простоя, `Performance.getMetrics`, доля одного ядра):** классическая 0,7%; частицы на холсте в полном разрешении и 30 кадрах/с 15–19% (много снега 25%, осенняя «много и дождь» 23–28%); после перехода на холст в половину разрешения и ~24 кадра/с 8–9% (осенняя «много и дождь» 12,5%); анимация темы выключена 1,1%. Скриптовая часть мала (до 4%), основное уходит на программную отрисовку холста поверх окна, на машине с GPU меньше. Если мешает, в меню тем и окне тем есть «Выключить анимацию темы» (частицы рисуются неподвижными). Замер на большом файле (7 млн ячеек) отдельно: прокрутка и пересчёт от частиц не зависят (разные потоки работы), но совместный замер не делался.
