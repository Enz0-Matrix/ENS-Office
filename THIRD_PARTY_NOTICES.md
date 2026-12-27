# Сторонние компоненты ENS-Office

ENS-Office использует свободные компоненты с разрешительными лицензиями. Их
лицензии допускают коммерческое использование, изменение и распространение в
составе ENS-Office при сохранении уведомлений об авторских правах.

| Компонент | Для чего | Лицензия | Авторы |
|---|---|---|---|
| IronCalc (форк в `core/ironcalc`, с доработками ENS-Office) | движок таблиц и чтение/запись xlsx | MIT или Apache-2.0 | Nicolás Hatcher и участники проекта IronCalc |
| Tauri 2, плагины dialog, clipboard-manager, notification (только ENS-Dialog) и fs (fs — только Android) | окно программы, файлы, буфер обмена | MIT или Apache-2.0 | Tauri Programme within The Commons Conservancy |
| wasm-bindgen | связь движка с интерфейсом | MIT или Apache-2.0 | The Rust and WebAssembly Working Group |
| Библиотеки Rust (serde, zip и др., см. `Cargo.lock`) | служебные функции | MIT и/или Apache-2.0 | их авторы |
| Шрифты Carlito, Caladea, Arimo, Tinos, Cousine (пакеты @fontsource) | замена шрифтов Office с теми же размерами символов | SIL Open Font License 1.1 | tyPoland (Carlito), Huerta Tipográfica (Caladea), Steve Matteson для Google (Arimo, Tinos, Cousine) |
| Fluent UI System Icons | значки ленты | MIT | Microsoft Corporation |
| Vite, TypeScript | только сборка, в программу не входят | MIT / Apache-2.0 | их авторы |
| WebKitGTK (Linux), WebView2 (Windows) | отображение окна; системные компоненты, в установщик ENS-Office не входят (кроме AppImage) | LGPL-2.1 (WebKitGTK) / условия Microsoft (WebView2) | их авторы |

Полные тексты лицензий: `core/ironcalc/LICENSE-MIT`, `core/ironcalc/LICENSE-Apache-2.0`,
а также в каталогах соответствующих пакетов (`node_modules/*/LICENSE`, `~/.cargo/registry`).

## Компоненты ENS-Text (добавлено 12.11.2026)

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| prosemirror-model | 1.25.4 | модель документа | MIT | Marijn Haverbeke и участники |
| prosemirror-view | 1.41.3 | отображение и ввод | MIT | Marijn Haverbeke и участники |
| prosemirror-state | 1.4.4 | состояние редактора | MIT | Marijn Haverbeke и участники |
| prosemirror-transform | 1.10.5 | преобразования документа | MIT | Marijn Haverbeke и участники |
| prosemirror-commands | 1.7.1 | команды редактирования | MIT | Marijn Haverbeke и участники |
| prosemirror-keymap | 1.2.3 | горячие клавиши | MIT | Marijn Haverbeke и участники |
| prosemirror-history | 1.5.0 | отмена и повтор | MIT | Marijn Haverbeke и участники |
| prosemirror-schema-list | 1.5.1 | списки | MIT | Marijn Haverbeke и участники |
| prosemirror-tables | 1.8.5 | таблицы в тексте | MIT | Marijn Haverbeke, Atlassian и участники |
| prosemirror-dropcursor | 1.8.2 | курсор перетаскивания | MIT | Marijn Haverbeke и участники |
| prosemirror-gapcursor | 1.4.0 | курсор в пустых местах | MIT | Marijn Haverbeke и участники |
| fflate | 0.8.3, в ENS-Table 0.8.4 | упаковка ZIP для docx (в ENS-Table: документы из макросов) | MIT | Arjun Barrett |
| @fontsource/roboto-condensed | 5.3.0 | инженерный шрифт (аналог Bahnschrift) | OFL-1.1 (шрифт), MIT (упаковка) | Google Inc.; Fontsource |

## Шрифты, вложенные в редакторы (добавлено 23.11.2026)

Общий код `app/shared/src/fonts.ts` (ENS-Table, ENS-Text, позже ENS-Slides): частые в документах и презентациях свободные шрифты
ставятся вместе с программой и рисуются как есть. В сборку входят только кириллица и латиница, обычный и полужирный; файлы
шрифтов не изменяются (OFL 1.1 разрешает распространение вместе с программой, имена шрифтов сохраняются).

| Компонент | Версия | Лицензия | Авторы |
|---|---|---|---|
| @fontsource/open-sans | 5.3.0 | OFL-1.1 (шрифт), MIT (упаковка) | The Open Sans Project Authors; Fontsource |
| @fontsource/commissioner | 5.3.0 | OFL-1.1 (шрифт), MIT (упаковка) | The Commissioner Project Authors (Kostas Bartsokas); Fontsource |
| @fontsource/play | 5.3.0 | OFL-1.1 (шрифт), MIT (упаковка) | Jonas Hecksher, Playtypes, e-types AS (зарезервированное имя шрифта «Play»); Fontsource |
| @fontsource/roboto | 5.3.0 | OFL-1.1 (шрифт), MIT (упаковка) | The Roboto Project Authors (Google); Fontsource |
| @fontsource/montserrat | 5.3.0 | OFL-1.1 (шрифт), MIT (упаковка) | The Montserrat Project Authors (Julieta Ulanovsky); Fontsource |
| @fontsource/pt-sans | 5.3.0 | OFL-1.1 (шрифт), MIT (упаковка) | ParaType Ltd.; Fontsource |
| @fontsource/pt-serif | 5.3.0 | OFL-1.1 (шрифт), MIT (упаковка) | ParaType Ltd.; Fontsource |
| @fontsource/fira-sans | 5.3.0 | OFL-1.1 (шрифт), MIT (упаковка) | Mozilla Foundation, Telefonica S.A. (Carrois); Fontsource |
| @fontsource/noto-sans | 5.3.0 | OFL-1.1 (шрифт), MIT (упаковка) | The Noto Project Authors (Google); Fontsource |
| @fontsource/source-sans-3 | 5.3.1 | OFL-1.1 (шрифт), MIT (упаковка) | Adobe; Fontsource |
| @fontsource/inter | 5.3.0 | OFL-1.1 (шрифт), MIT (упаковка) | The Inter Project Authors (Rasmus Andersson); Fontsource |

## Компоненты ENS-Slides (добавлено 23.11.2026)

ENS-Slides использует те же библиотеки, что ENS-Text (см. раздел выше), той же версии: prosemirror-model, -state, -view,
-commands, -keymap, -history (MIT, Marijn Haverbeke и участники) — правка текста в надписях; fflate (MIT, Arjun Barrett) —
упаковка PPTX; шрифты @fontsource (OFL-1.1) — раздел о вложенных шрифтах. Новых сторонних компонентов нет.
Демо-презентацию `app/slides/tests/fixtures/ens-slides-demo.pptx` собирает скрипт на python-pptx (MIT) и XlsxWriter (BSD-2-Clause) —
это инструменты тестов, в программу они не входят.

## Инструменты сборки (в распространяемые копии не входят)

| Компонент | Версия | Лицензия |
|---|---|---|
| Vite | 8.3.2 | MIT |
| TypeScript | 7.0.2 | Apache-2.0 |
| rolldown | 1.2.x | MIT |
| lightningcss | 1.33.0 | MPL-2.0 |
| postcss | 8.5.x | MIT |
| picocolors | 1.1.1 | ISC |
| source-map-js | 1.2.2 | BSD-3-Clause |
| nanoid, picomatch, fdir, tinyglobby | — | MIT |
| Playwright (только тесты) | 1.63.0 | Apache-2.0 |
| LibreOffice Writer (только тесты в CI) | — | MPL-2.0 |

MPL-2.0 у lightningcss относится к инструменту сборки CSS и не
накладывает обязательств на распространяемый продукт: в сборку
попадает результат обработки (CSS), а не сам компонент.

## Тексты лицензий в распространяемых копиях

Полные тексты прилагаются в каталоге `licenses/` каждой сборки:
`LICENSE` (AGPL-3.0), `NOTICE`, `THIRD_PARTY_NOTICES.md`,
`OFL-1.1.txt`, `MIT-fluent-icons.txt`, `LICENSE-MIT` и
`LICENSE-Apache-2.0` (IronCalc), а также лицензии npm- и cargo-пакетов.

## Системные компоненты

| Компонент | Лицензия | Как используется |
|---|---|---|
| WebKitGTK (Linux) | LGPL-2.1+ | системная библиотека, динамическое связывание; в установщик не входит (кроме AppImage) |
| WebView2 (Windows) | условия Microsoft | системный компонент; для организаций собирается offline-вариант |
| Chromium (РЕД ОС 7) | BSD-3-Clause и др. | установлен в системе, используется в режиме приложения; в пакет не входит |

## Компоненты ENS-Table для .xls, .ods и .csv (добавлено 17.11.2026)

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| calamine | 0.37.0 | чтение .xls (Excel 97–2003) и .ods | MIT | Johann Tuffe и участники |
| encoding_rs | 0.8.44 | CSV в кодировке Windows-1251 | (Apache-2.0 или MIT) и BSD-3-Clause | Henri Sivonen и участники |
| zip | 9.6.1 | архивы .ods (зависимость calamine) | MIT | участники проекта zip |
| zlib-rs | 0.6.8 | распаковка (зависимость zip) | Zlib | Trifecta Tech Foundation и участники |
| zopfli | 0.8.3 | сжатие (зависимость zip) | Apache-2.0 | Google и участники |
| codepage, atoi_simd, fast-float2, simdutf8, typed-path, indexmap, hashbrown, bumpalo, log, zeroize и др. (см. `core/ironcalc/Cargo.lock`) | — | служебные зависимости calamine и zip | MIT и/или Apache-2.0 (constant_time_eq: CC0-1.0, MIT-0 или Apache-2.0) | их авторы |

## Компоненты ENS-Table: запись макроса в проект VBA (добавлено 22.12.2026)

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| cfb | 0.17.0 | чтение и запись контейнера OLE (`vbaProject.bin`) | MIT | Matthew D. Steele и участники |
| byteorder, fnv, uuid | 1.5.0, 1.0.7, 1.24.0 | служебные зависимости cfb | MIT или Apache-2.0 (byteorder: Unlicense или MIT) | их авторы |

## Компоненты ENS-Dialog: чтение почты (добавлено 14.12.2026, app/dialog/mail-core)

Лицензии проверены по метаданным пакетов (`cargo metadata`, 14.12.2026); все разрешающие, совместимы с AGPL-3.0-or-later.

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| mail-parser | 0.11.9 | разбор писем (MIME, заголовки, кодировки) | Apache-2.0 или MIT | Stalwart Labs и участники |
| rustls | 0.23.49 | TLS для IMAP | Apache-2.0 или ISC или MIT | участники проекта rustls |
| roxmltree | 0.20.0 | разбор XML-ответов CardDAV | Apache-2.0 или MIT | RazrFalcon и участники |
| rustls-native-certs | 0.8.5 | системное хранилище сертификатов (корпоративные корневые) | Apache-2.0 или ISC или MIT | участники проекта rustls |
| rustls-webpki, untrusted | 0.103.17, 0.9.0 | проверка сертификатов (зависимости rustls) | ISC | Brian Smith и участники |
| ring | 0.17.14 | криптография для rustls (в составе есть код с лицензиями ISC и в духе OpenSSL) | Apache-2.0 и ISC | Brian Smith и участники |
| base64 | 0.22.1 | вход SASL PLAIN, декодирование имён папок | MIT или Apache-2.0 | участники проекта base64 |
| serde, serde_json и служебные (zeroize, subtle, memchr и др.; см. `app/dialog/mail-core/Cargo.lock`) | — | обмен данными, служебное | MIT или Apache-2.0, BSD-3-Clause (subtle), Unlicense или MIT (memchr) | участники проектов |

## Компоненты ENS-Dialog: отправка почты (добавлено 15.12.2026, app/dialog/mail-core)

Лицензии проверены по метаданным пакетов (`cargo metadata`, 15.12.2026); разрешающие, совместимы с AGPL-3.0-or-later.

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| mail-builder | 0.4.4 | сборка исходящего письма (MIME, кодировки, вложения) | Apache-2.0 или MIT | Stalwart Labs и участники |
| gethostname | 1.1.0 | имя компьютера для Message-ID (зависимость mail-builder) | Apache-2.0 | участники проекта gethostname |
| rustix, linux-raw-sys, errno, bitflags | 1.1.6, 0.12.1, —, 2.13.2 | системные вызовы (зависимости gethostname) | Apache-2.0 с исключением LLVM или Apache-2.0 или MIT | участники проектов |

## Пароль в системной ключнице, ENS-Dialog (добавлено 23.12.2026)

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| keyring | 3.6.3 | Secret Service (Linux), диспетчер учётных данных (Windows) | MIT или Apache-2.0 | участники проекта keyring-rs |
| secret-service | 4.0.0 | протокол Secret Service | MIT или Apache-2.0 | участники проекта secret-service-rs |
| zbus | 4.4.0 | D-Bus без C-библиотек | MIT | участники проекта zbus |

## Чат ENS-Dialog, проба M0 (добавлено 23.12.2026, в выпуски пока не входит)

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| matrix-sdk (matrix-rust-sdk) | 0.21.0 | клиент Matrix | Apache-2.0 | The Matrix.org Foundation C.I.C. и участники |
| tokio | 1.x | асинхронный запуск | MIT | участники проекта Tokio |
| keyring, getrandom, serde_json, mime | 3.6, 0.3, 1.x, 0.3 | модуль чата: ключница, случайный ключ, обмен с программой | MIT или Apache-2.0 | их авторы |

## ENS-PDF (добавлено 23.12.2026, `app/pdf`)

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| @embedpdf/pdfium | 2.15.1 | сборка PDFium в WebAssembly и обёртка | MIT | Bob Singor, Ji Chang |
| PDFium (внутри `pdfium.wasm`) | из сборки 2.15.1 | разбор, показ и правка PDF | BSD-3-Clause и Apache-2.0 (`LICENSE.pdfium` пакета) | The PDFium Authors |
| Liberation Sans, Serif, Mono (`app/pdf/public/fonts`) | 2.x | замена шрифта при правке текста | SIL OFL 1.1 (`public/fonts/OFL.txt`) | Google Corporation, Red Hat, Inc. |
| Carlito (`app/pdf/public/fonts`) | 1.x | то же, вместо Calibri | SIL OFL 1.1 | tyPoland Lukasz Dziedzic |
| tesseract.js | 7.0.0 | распознавание сканов: поток и обёртка | Apache-2.0 | naptha |
| tesseract.js-core (внутри `ocr/core.wasm.js`) | 7.0.0 | Tesseract OCR и Leptonica в WebAssembly | Apache-2.0; Leptonica — BSD-2-Clause (`public/licenses`) | The Tesseract Authors, Leptonica |
| @tesseract.js-data/rus, /eng (`4.0.0_best_int`) | 1.0.0 | модели русского и английского языков (tessdata) | пакет — MIT, модели tessdata — Apache-2.0 | Google, naptha |
| wasm-feature-detect, idb-keyval; bmp-js, is-url, node-fetch, regenerator-runtime, zlibjs, opencollective-postinstall | по `package-lock.json` | зависимости tesseract.js | Apache-2.0; MIT | авторы пакетов |

Шрифты, значки Fluent и пакеты Tauri — те же, что у других приложений (см. выше). PDFium включает сторонние
библиотеки (FreeType, libjpeg-turbo, OpenJPEG, Little-CMS, zlib и др.) с разрешительными лицензиями: тексты лежат в
`app/pdf/public/licenses` и попадают в сборку.
Portions of this software are copyright (c) The FreeType Project. This software is based in part on the work of the
Independent JPEG Group.

## Просмотр вложений, ENS-Dialog (добавлено 23.12.2026)

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| pdfjs-dist (pdf.js) | 6.5.438 | просмотр PDF | Apache-2.0 | Mozilla и участники |
| fflate | 0.8.3 | список и распаковка ZIP | MIT | Arjun Barrett |
| pdf-lib | 1.17.1 | запись пометок в PDF | MIT | Andrew Dillon и участники |

## Проверочные файлы

- `tools/test-files/vbaProject.bin` и проверочная книга `.xlsm`: проект VBA из примера XlsxWriter (`examples/vbaProject.bin`), BSD 2-Clause, Copyright (c) 2013-2025, John McNamara. Тексты модулей заменены на свои.

## Копия писем, ENS-Dialog (добавлено 24.12.2026)

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| rusqlite, libsqlite3-sys | 0.44 | доступ к SQLite | MIT | участники проекта rusqlite |
| SQLCipher Community | встроенная сборка | шифрованная база и поиск FTS5 | BSD (Zetetic) | Zetetic LLC |
| SQLite | основа SQLCipher | база | общественное достояние | D. Richard Hipp и участники |
| OpenSSL | 3.x и новее, встроенная сборка | шифрование для SQLCipher | Apache-2.0 | OpenSSL Project |
| flate2, miniz_oxide | 1.x | сжатие тел писем | MIT или Apache-2.0 (miniz_oxide: MIT, Zlib или Apache-2.0) | их авторы |
| rust-stemmers | 1.2 | основы русских слов (Snowball) | MIT или BSD-3-Clause | CurrySoftware и участники |

## Импорт из Outlook, ENS-Dialog (добавлено 24.12.2026)

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| outlook-pst (копия с правкой в `app/dialog/vendor`) | 1.2.0 | чтение PST | MIT | Microsoft Corporation |
| encoding_rs | 0.8 | кодовые страницы старых файлов | (Apache-2.0 или MIT) и BSD-3-Clause | Mozilla Foundation и участники |

## Проверка орфографии (добавлено 24.12.2026, `app/shared/src/proof`, `core/ens-spell`)

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| spellbook (вкомпилирован в `spell.wasm`) и его зависимости из `core/ens-spell/Cargo.lock` | 0.4.2 | проверка орфографии по словарям Hunspell | MPL-2.0 (spellbook), MIT/Apache-2.0 и Zlib (зависимости) | Michael Davis и участники |
| Словарь ru_RU (пакет `dictionary-ru`, файлы `dict/ru.*`) | 3.0.0 | русская орфография | BSD-подобная, `dict/LICENSE-ru.txt` | А. И. Лебедев и участники |
| Словарь en_US (пакет `dictionary-en`, файлы `dict/en.*`) | 4.0.0 | английская орфография | MIT и BSD, `dict/LICENSE-en.txt` | K. Atkinson, G. Titus и др. (SCOWL) |

Исходный код spellbook: <https://github.com/helix-editor/spellbook>. Словари сжаты gzip, содержимое не менялось.

## Модуль «Запятые» (добавлено 24.12.2026; отдельный файл, в программы не входит)

| Компонент | Версия | Для чего | Лицензия | Авторы |
|---|---|---|---|---|
| RUPunct_small (квантован int8) | с huggingface.co/RUPunct/RUPunct_small | где нужна запятая | MIT (по карточке модели; происхождение обучающих данных не проверялось) | авторы RUPunct |
| ONNX Runtime Web | 1.31.1 | запуск модели | MIT | Microsoft Corporation |
