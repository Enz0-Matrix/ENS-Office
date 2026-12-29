# Ядро и движок ENS-Table (`core/ironcalc`)

> **29.12.2026:** документ составлен раньше и не отражает добавленное позже: сводные таблицы, анализ зависимостей формул, чтение ods и xls; список не полный. Актуальное — в ADR (`../02-decisions.md`), коде и [shared.md](shared.md).

Документ для разработчиков. Составлен 30.11.2026 по коду `main` (версия приложения 1.6.3). Ссылки вида `файл:строка` — на тот же момент;
если строка уехала, ищите по имени функции. Что не проверялось — помечено «не проверено».

Решения по архитектуре: [02-decisions.md](../02-decisions.md) (ADR-004, 006, 007, 010–012, 017, 019, 020). Исследования с замерами:
[engine-01](../research/engine-01-ironcalc-fixes.md), [engine-02](../research/engine-02-incremental-recalc.md).

## 1. Что это

Движок таблиц ENS-Table — форк [IronCalc](https://github.com/ironcalc/IronCalc) **v0.9.0** на Rust (лицензия MIT или Apache-2.0, тексты в
`core/ironcalc/LICENSE-MIT` и `LICENSE-Apache-2.0`). Он лежит в репозитории как **git subtree** со сжатой историей (ADR-006):

```bash
git subtree pull --prefix=core/ironcalc https://github.com/ironcalc/IronCalc <тег> --squash   # обновление с upstream
```

Наши правки помечены комментарием «ENS-Office» (на 30.11.2026 — 414 пометок в `base/src`, `xlsx/src`, `bindings/wasm/src`) и покрыты
тестами `test_ens_*`. Общие исправления желательно отдавать авторам IronCalc (в этом репозитории такого процесса нет, не проверено).

Только ENS-Table использует движок. ENS-Text и ENS-Slides от него не зависят.

## 2. Устройство

Рабочее пространство `core/ironcalc/Cargo.toml`:

| Крейт | Путь | Что внутри |
|---|---|---|
| `ironcalc_base` | `base/` | модель книги, вычисление формул, функции (497), форматы чисел, пользовательская модель с отменой (`user_model/`), ENS-расширения |
| `ironcalc` | `xlsx/` | чтение и запись xlsx (`import/`, `export/`), чтение .xls и .ods (`import/other_formats.rs`), эталонные тесты на настоящих файлах |
| `wasm` | `bindings/wasm/` | привязка к JavaScript (`wasm-bindgen`), около 220 методов в `src/lib.rs` |
| `python`, `nodejs` | `bindings/` | привязки upstream, в ENS-Table не используются (не проверено, собираются ли) |

Отдельно (вне рабочего пространства): `generate_language/` (названия функций и ошибок по языкам → `base/src/language/language.bin`),
`generate_locale/` (локали → `base/src/locale/locales.bin`), `webapp/` и `docs/` — от upstream, в ENS-Table не нужны.
Метод `perfStats` (`bindings/wasm/src/lib.rs`) отдаёт интерфейсу параметры книги для отчёта о скорости (см. table.md, §8а). Измерения на синтетическом листе: `core/ens-bench` (нативная программа на `ironcalc_base`).

Главные типы данных — `base/src/types.rs` (`Workbook`, `Worksheet`, `Cell`, `Table`, ENS-поля `ens_*`). Расчёт — `base/src/evaluation.rs` и
`base/src/model.rs`; пользовательские операции с отменой — `base/src/user_model/common.rs`. Всё, что вызывает интерфейс, проходит через
`UserModel` (отмена и повтор, очередь правок для журнала восстановления).

## 3. Сборка в WebAssembly

```bash
cd app/table && npm run engine     # app/table/scripts/build-engine.sh, результат — app/table/src/engine-pkg
```

Скрипт делает две вещи: `cargo build --release --target wasm32-unknown-unknown -p wasm --features xlsx` (из `core/ironcalc`) и
`wasm-bindgen --target web --out-dir app/table/src/engine-pkg --out-name engine …/wasm.wasm`.

Нужно: Rust со целью `wasm32-unknown-unknown` (`rustup target add wasm32-unknown-unknown`) и **`wasm-bindgen` ровно 0.2.126**
(совпадение версии с зависимостью в `Cargo.lock` обязательно; в CI ставится `taiki-e/install-action` с `wasm-bindgen@0.2.126`).
Сборка с нуля занимает от 2,5 до 4,5 минут (замеры 29–30.11.2026 в облачной среде Linux); по README приложения на Windows в первый раз около 7 минут.
Профиль `release` с `lto = true` (`Cargo.toml` рабочего пространства).

Папка `src/engine-pkg` в git не лежит (`app/table/.gitignore`, строка 3), собирается заново в CI и локально. Типы интерфейса движка для TypeScript написаны вручную: `app/table/src/engine.ts` (интерфейс `Model`,
строка 100). **Добавили метод в `bindings/wasm/src/lib.rs` — добавьте его в `engine.ts`**, иначе `npm run check` его не увидит.

Среда разработки на Windows без прав администратора: `source tools/env.sh` (Rust GNU, портативный Node.js, dlltool из llvm-mingw).

## 4. Что изменено относительно upstream (ENS-расширения)

Краткий список по областям; подробности — в ADR и в тестах.

**Формулы и вычисление**
- Русский язык функций и ошибок: `generate_language/ru_names.py` дописывает язык `ru` в `languages.json`, затем `generate_language`
  пересобирает `language.bin`. Английские имена функций работают в любом языке. Тесты `test_ens_language_ru.rs`, `test_ens_top50_ru.rs`.
- Русская локаль (запятая, `;`, формат дат): `test_ens_locale_ru.rs`.
- Формат «Общий» — не больше 15 значащих цифр, длинные числа текстом: `formatter/format.rs`, `test_ens_long_numbers.rs`.
- Индекс точного `ВПР`/`ГПР`/`ПОИСКПОЗ`: хеш-таблица строится один раз за проход пересчёта (`evaluation.rs:416`, `lookup_cache`);
  `test_ens_lookup_index.rs`, замеры в engine-01.
- `СУММЕСЛИМН`, `СЧЁТЕСЛИМН`, `СРЗНАЧЕСЛИМН`, `МИНЕСЛИ`, `МАКСЕСЛИ` по снимкам диапазонов: условие считается по **уникальным значениям**
  диапазона, а не по каждой ячейке (`functions/statistical/if_ifs.rs:18`, `IfsSnapshot`; кэши `ifs_cache` и `ifs_truth` в
  `evaluation.rs:425`, живут один проход). Сравнение текста без выделения строки: `functions/util.rs`, `lowercase_eq`.
- Неявное пересечение (`implicit_intersection.rs`), `ПРОМЕЖУТОЧНЫЕ.ИТОГИ(1xx)` и скрытые строки (`functions/subtotal.rs`,
  `test_ens_filter_rows.rs`), формат закреплён за ячейкой (`test_ens_format_lock.rs`, ввод `22.08` в числовой ячейке — число).
- Ссылки на другие книги (ADR-011): скрытые служебные листы `[Книга.xlsx]Лист` (`external.rs`, `links.rs`).

**Скорость пересчёта на книгах со многими листами (1.7.0; «Сверка ТС-2»: 138 листов, ≈215 тыс. ячеек, ≈32 тыс. формул, применение фильтра 4,3 с → ≈0,7 с)**
- `Model::parse_reference` (разбор «Лист!A1» из происхождения ошибки, `model.rs`) собирал имя листа через `byte as char`: кириллическое имя превращалось в мусор, лист не находился, а `get_sheet_index_by_name`
  перебирал и приводил к верхнему регистру **все** листы на каждое чтение ячейки с ошибкой (60–70% времени пересчёта). Теперь имя собирается как UTF-8, а `get_sheet_index_by_name` сначала ищет точное совпадение без выделения строк.
  Побочное следствие: ошибка в листе с не-ASCII именем теперь сообщает настоящее происхождение (раньше — читающую ячейку). Тест `test_ens_sheet_lookup.rs`.
- `Worksheet::dimension` считается по началу и концу каждого ряда (`SheetData::bounds`, `Row::column_span`), а не обходом всех ячеек: его вызывает `clip_to_used_area` для каждой формулы с целым столбцом.
- `compare_values` для текста сравнивает без построения двух строк в верхнем регистре (`cmp_upper_case`, тест на совпадение с прежним результатом).

**Импорт больших xlsx (1.7.0, ADR-027; выгрузка из 1С 30 МБ: 438 с → 8,6 с)**
- Объединённые ячейки: проверка пересечений по индексу блоков строк, а не обходом всех прежних (`import/worksheets.rs`, `load_merge_cells`); раньше 605 тыс. диапазонов давали 1,8·10¹¹ проверок.
- `<c … t="e"/>` без значения — пустая ячейка со стилем (не `#ОШИБКА!`).
- `getMergedCellsIn` (wasm) — только объединения, задевающие прямоугольник; `fromXlsxProgress` — чтение с сообщением о доле листа (`import/progress.rs`, счётчик байт XML листа).

**Частичный пересчёт (ADR-007)** — `base/src/incremental.rs`. Полный расчёт записывает, что читала каждая формула (`DepGraph`, строка 63);
перед правкой отпечатки ячеек сравниваются с текущими, находятся все изменения, грязные формулы пересчитываются, остальные отдают
сохранённое значение (`evaluate_incremental`, строка 419). При сомнении — полный расчёт: после загрузки, при смене структуры, при массивах,
которые разливаются, когда нужно пересчитать больше половины формул, при цикле. Проверка корректности — режим сверки
`ENS_VERIFY_INCREMENTAL=1` (`incremental.rs:574`, `verify_incremental`): после каждого частичного расчёта выполняется полный и сравниваются
все ячейки. Подробности и замеры — engine-02. Файл без кэша значений (`<v></v>`) читается как «не вычислено», книга считается при открытии
(`Model::workbook_has_unevaluated_formulas`).

**Пользовательская модель и отмена** (`user_model/`): отмена по листам (`scoped_undo.rs`, переключатель «Правила отмены» в ленте), пауза
пересчёта для пакетных правок (`pauseEvaluation`/`resumeEvaluation`, `bindings/wasm/src/lib.rs:203`), очередь правок для журнала восстановления
(`flushSendQueue`, `applyExternalDiffs`), журнал изменений книги с именами пользователей (`ens_changes.rs`, `getChangeLog`/`setChangeLog`),
автор файла (`getCreator`/`setCreator`, `ens_changes.rs:258`), защита листа и структуры книги с паролем (`ens_protect.rs`), проверка данных
(`ens_validation.rs`), «умные» таблицы (`ens_tables.rs`, ADR-017), перенос листов между книгами пакетом (`ens_sheet_transfer.rs`, bitcode,
ADR-012), рабочие инструменты (сортировка, поиск и замена, подсветка, `ens_tools.rs`, около 1700 строк).

**Объекты листа** (`Worksheet::ens_*`, `types.rs`): рисунки (`ens_images`), диаграммы (`ens_charts`), фигуры (`ens_shapes`), примечания,
разрывы страниц, параметры страницы, структура (группировка), критерии фильтра, форматированный текст ячеек (`Workbook::ens_rich`).

**Сохранность неизвестного (ADR-010)**: «умные» таблицы переносятся исходным XML (`Table::ens_raw_xml`), макросы — байт в байт
(`Workbook::ens_vba_parts`, пишутся в `.xlsm`), перечень непереносимого (`Workbook::ens_lost_features`: сводные таблицы, срезы, OLE…)
показывается при открытии, а «Сохранить» поверх такого файла не пишет (только «Сохранить как»).

## 5. Чтение и запись xlsx (`xlsx/`)

Чтение: `xlsx/src/import/mod.rs` (`load_from_xlsx_bytes`, строка 380; `load_from_xlsx`, 392), запись: `xlsx/src/export/mod.rs` (`save_to_xlsx`, 162; `save_xlsx_to_writer`, 174).
Разбор XML — `import/xml.rs`, части: стили, общие строки, листы, таблицы, внешние связи, условное форматирование, рисунки
(`import/drawings.rs`). Запись зеркальная: `export/worksheets.rs`, `export/drawings.rs`, `export/tables.rs`, `export/external_links.rs`.
`.xls` и `.ods` читаются через `import/other_formats.rs` (значения, формулы, даты; оформление не переносится), запись — только в `.xlsx`.

**Фигуры и диаграммы** (ADR-019, ADR-020):
- `Shape::kind` — 0 прямоугольник, 1 скруглённый, 2 эллипс, 3 линия, 4 стрелка-линия, 5 надпись, **6–20** готовые фигуры; предел — `SHAPE_MAX_KIND`
  (`types.rs:412`). Соответствие виду ↔ `prstGeom` — одна таблица `SHAPE_PRST` (`xlsx/src/util.rs:33`) для чтения (`import/drawings.rs:288`,
  `load_shape`) и записи (`export/drawings.rs`). Вид без записи в таблице при чтении становится прямоугольником (ручки подгонки `avLst` не поддержаны).
- `Chart::kind` — 0 гистограмма, 1 график, 2 круговая, 3 с накоплением, 4 линейчатая, 5 с областями, 6 кольцевая, 7 линейчатая с накоплением; предел —
  `CHART_MAX_KIND` (`types.rs:457`). Запись: `export/drawings.rs:193` (`let plot = match chart.kind`), чтение: `import/drawings.rs:138` (`load_chart`).
  `percentStacked` читается как «с накоплением», точечные и комбинированные диаграммы не поддержаны.
- Круг «сохранить → открыть» проверяют `test_ens_shapes_export`, `test_ens_charts_export`, `test_ens_charts_gallery_kinds` в
  `xlsx/src/export/test/test_ens_ru_export.rs`.

Что при открытии файла из Excel сохраняется «как есть», а что теряется, — раздел «Что дальше» в docs/08-ens-table-gaps.md и ADR-010 (состояние на 1.6.3
полностью не перепроверялось).

## 6. Как добавить функцию листа

Функции собраны в `base/src/functions/`. Порядок (проверен на примере существующих функций, новую функцию в рамках этого документа не добавляли):
1. Реализовать `fn_<имя>` рядом с группой (`functions/math_and_trigonometry/`, `statistical/`, `text/`…) и добавить вариант в `enum Function`
   (`functions/mod.rs:31`), в таблицу `impl_function_lookup!` (`mod.rs:567`, здесь же комментарии-категории, из которых строится каталог функций
   интерфейса) и в `evaluate_function` (`mod.rs:2315`).
2. Английское и русское названия — в `generate_language/src/languages.json` (русские: `ru_names.py`). Затем `cd generate_language && cargo run` пишет
   `generate_language/language.bin`; его копируют в `base/src/language/language.bin`. `cd core/ironcalc && make test-language-bin` проверяет, что
   сохранённый файл совпадает с пересборкой (`diff`).
3. Тест: `base/src/test/test_fn_<имя>.rs` (52 файла `test_fn_*` для примера) с эталонными значениями **из Excel**, не из головы.
4. Каталог функций для вкладки «Формулы» интерфейса — `python3 app/table/scripts/gen-funclib.py` (читает категории из `mod.rs`, имена из
   `languages.json`, пишет `app/table/src/funclib.ts`). Описания для поиска — `app/table/src/functions.ts` (вручную).

## 7. Тесты движка

Три набора, все три идут в CI (`.github/workflows/ci.yml:36`, задание «Тесты движка»):

```bash
cd core/ironcalc
cargo test --lib -p ironcalc_base                           # ≈2850 тестов, 8 игнорируются (на 30.11.2026)
ENS_VERIFY_INCREMENTAL=1 cargo test --lib -p ironcalc_base  # то же со сверкой частичного пересчёта с полным
cargo test -p ironcalc --lib --tests                        # чтение и запись xlsx, 239 эталонных книг
```

- `ENS_VERIFY_INCREMENTAL=1` замедляет набор примерно втрое (≈60 с вместо ≈20 с на 30.11.2026), но ловит ошибки частичного пересчёта.
- `IRONCALC_MAX_DEPTH=1 cargo test` — стресс-режим: расчёт постоянно прерывается и переигрывается (`test_unwind_replay.rs`).
- Эталонные книги — `xlsx/tests/calc_tests/*` (посчитаны **в Excel**; `xlsx/build.rs` создаёт по тесту на каждый файл, `generated_tests.rs`).
  Любое расхождение с эталоном — ошибка движка, а не «особенность» (правило `app/table/CLAUDE.md`).
- Известное: 4 теста функций Бесселя на аргументах 10¹⁰–10¹² падают в Windows-сборке GNU из-за погрешности libm (docs/08-ens-table-gaps.md).
- `make lint` (`core/ironcalc/Makefile`) запускает `cargo fmt` и `clippy` с запретом `unwrap/expect/panic`; для форка в CI **не** включён (не проверено,
  проходит ли весь набор).
- Замеры скорости: нативно `core/ens-bench`, в браузере — Playwright (см. [table.md](table.md)). Требование проекта: правка, заметно замедляющая пересчёт
  или прокрутку, не принимается без обоснования.

## 8. Что не проверено в этом документе

- Сборка `bindings/python` и `bindings/nodejs`, работа `make lint` на форке.
- Полный перечень ENS-расширений: приведены крупные области, а не каждая из 414 пометок «ENS-Office».
- Порядок добавления функции описан по структуре кода, на новой функции не прогонялся.
