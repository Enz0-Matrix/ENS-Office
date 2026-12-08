# Общий код интерфейса (`app/shared`)

Документ для разработчиков. Составлен 30.11.2026 по коду `main`. Ссылки `файл:строка` — на текущий код, строки могут сместиться: ищите по имени. Что не проверялось — помечено «не проверено». Решение — ADR-016 в [`docs/02-decisions.md`](../02-decisions.md). Редакторы описаны в [text.md](text.md) и [table.md](table.md) (при слиянии `docs/tech-table-core`); движок таблиц — в [core.md](core.md).

## 1. Правила

- `app/shared` — код, которым пользуются **все** редакторы (ENS-Table, ENS-Text, ENS-Slides): лента, команды, платформа, настройки, шрифты, значки, темы, стили, обезличивание.
- Своих зависимостей нет (нет `package.json` и `node_modules`): Tauri, шрифты `@fontsource`, значки Fluent ставит каждый редактор у себя. Импорты «голых» пакетов из файлов `app/shared/src` разрешаются плагином `sharedDeps(appRoot)` из `app/shared/vite-shared.ts` так, как если бы их написал сам редактор (в его `node_modules`); для проверки типов у редактора в `tsconfig.json` задан `paths` для `@tauri-apps/*`.
- Отсюда нельзя импортировать код редакторов (`app/table`, `app/text`, `app/slides`).
- Любая правка — **отдельным PR** с проверкой всех редакторов: `npm run check` в `app/table` (без собранного `src/engine-pkg` падает на импорте движка, это не от правок), `app/text`, `app/slides`; тесты редактора, на котором работали. Тесты движка обезличивания — `node app/shared/tests/run.mjs` (нужен `npm ci` в `app/text`).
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
| `settings.ts` | настройки пользователя (хранятся в браузере, в оболочке Tauri — в профиле): `settings`, `saveSettings`, общие списки `recent`/`pinned` (`updateShared`); среди прочего `decimal`, `autosaveMinutes`, `saveReminderMinutes`, `theme` |
| `themes-extras.ts` | расширения файла темы (ADR-029, 8.12.2026): `options` (окно «Настройки темы» `openThemeSettings`, атрибуты `data-opt-*` для CSS), `particles` (снег и листья, один canvas, 30 кадров/с, до 150 частиц, пауза в фоне), `decor` (рисунок в углу, игрушки на нём расставляются щелчком), `ticker` (часы до даты), чистка SVG `sanitizeSvg`; состояние в `settings.themeState`. Вызывается из `applyTheme`. Формат: `app/shared/themes/README.md`. Тест: `app/table/tests/theme-extras.mjs` |
| `themes-help.ts` | окно «Где взять темы…» (темы-файлы, архивы выпуска, как загрузить). `migrateRemovedTheme` в `themes.ts`: сброс на классическую с сообщением для вынесенных тем (ADR-031). `tools/pack-themes.sh` собирает `ens-themes-extra.zip` и `ens-themes-seasons.zip` |
| `themes-season.ts`, `themes-seasons-data.ts` | автосмена темы по сезону (ADR-030): таблица дат `SEASON_TABLE`, `seasonThemeFor`, `seasonCheck`, `seasonManualPick`, `setSeasonAuto`, `startSeasonAuto` (при запуске и раз в час), настройки `seasonAuto` (по умолчанию выкл) и `seasonHold`; вшитые из файлов сезонные темы (`app/shared/themes/seasons/*.json`) собираются в `themes.ts` через `themeFromJson`. Тест: `app/table/tests/theme-season.mjs` |
| `themes.ts`, `themes.css`, `themes2.css`, `gridtheme.ts` | темы оформления: встроенные (`THEMES`) и свои из файлов (`parseThemeFile`, `readThemeFiles` (сразу несколько файлов), `themeTemplate`), `applyTheme`; цвета сетки. 8.12.2026: «Панцири» и «Броня» ушли из встроенных в файлы `app/shared/themes/*.json` (формат и `{id}` в правилах описаны в `app/shared/themes/README.md`), `REMOVED_THEME_IDS`: сохранённая тема, которой больше нет, открывается классической; переименованы «Диско-неон» → «Диско», «Детская больница» → «Медицина», «Круглые друзья» → «Детская» (номера `neon`, `clinic`, `bubbles` прежние, настройки не ломаются); новая «Космос» (`cosmos`: звёзды и туманность в заголовке и ленте, зонд Фон Неймана пролетает по заголовку и копирует себя (рядом появляется второй), кольцевая станция «фабрика-пончик» крутится и у неё летают мелкие корабли, светящийся куб с ИИ у вкладок мерцает гранями, планета в строке состояния; всё своё на CSS и SVG, анимация внутри SVG (SMIL), при «уменьшить движение» и «движение тем выключено» подставляются неподвижные копии). Тест: `app/table/tests/themes.mjs` |
| `fonts.ts`, `font-catalog.ts`, `font-picker.ts/.css` | встроенные свободные шрифты (OFL) с теми же размерами символов, что у Times New Roman, Arial, Calibri, Cambria (`BUNDLED_FONTS`, `FALLBACK_FONT = 'Carlito'`, `fontStack`, `loadFonts`); каталог распространённых шрифтов Windows/Linux/macOS; окно выбора шрифта «как в Word» |
| `icons.ts` | значки Fluent UI System Icons (MIT): только используемые; у ENS-Text дополнительные — `app/text/src/icons.ts` |
| `styles.css` | общие стили интерфейса (поля ввода, диалоги, лента и др.) |
| `save-reminder.ts` | напоминание «документ не сохранялся более N минут» (`createSaveReminder`): плашка убирается сама, как только документ сохранён любым способом; настройка `saveReminderMinutes`. Подключено в ENS-Text (`app/text/src/main.ts`); в ENS-Table и ENS-Slides на `main` не найдено |
| `bolt.ts`, `eggs.ts` | необязательный помощник «У. Болт» (выключен по умолчанию) и безобидные пасхалки (`configureEggs`: название, версия, благодарности) |
| `anonymize/` | движок обезличивания (см. §3) |
| `assets/logo-128.png` | логотип |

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

Не сделано: чтение каталога `security-data` (словари подаются в движок редактором, но готового чтения каталога нет), обратная операция «Вернуть как было» по `.ensmap.xlsx`.

## 4. Что не проверено

- ENS-Slides подключает общий код частично (список в `app/slides/src` и `ribbon.ts` не сверялся построчно); поведение общего кода в ENS-Slides отдельно не проверялось.
- Работа `platform.ts` в оболочке РЕД ОС 7 и в Tauri на Windows проверяется только в CI сборками и вручную пользователем; здесь автоматических тестов нет.
- Пасхалки и «У. Болт» тестами не покрыты (в `tests/` ENS-Text есть тест пасхалки с благодарностями — не сверялся).
