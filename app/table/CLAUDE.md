# ENS-Table

Состояние: почти готов заменить офисный пакет Р7 и не сильно хуже Excel. Движок вычислений (форк IronCalc, Rust, `core/ironcalc`) собирается в WebAssembly командой `npm run engine` (`app/table/scripts/build-engine.sh`, результат в `src/engine-pkg`), интерфейс TypeScript. Общий с другими редакторами код интерфейса лежит в `app/shared/src` (ADR-016).

## Правила
- Правки общего кода (`app/shared/src`, его импортируют все редакторы) делай в отдельном PR и перед слиянием прогоняй тесты всех редакторов.
- Формулы: сверяй результаты с эталоном Excel на тестовых наборах. Любое расхождение это баг, а не «особенность».
- Производительность: измеряй на больших файлах (`prototypes/grid-bench`). Не принимай правку, которая заметно замедляет прокрутку или пересчёт, без обоснования.
- XLSX: круг «открыть, сохранить, открыть» без потерь, неподдерживаемое не удалять молча.
- Сборка под РЕД ОС 7: Chromium 128, glibc 2.17+.

## Рабочий список
Список пробелов до полной замены Р7 и расхождений с Excel, с состоянием по версиям: `docs/08-ens-table-gaps.md`.

## Где что
- Сводные: `src/pivot.ts` (расчёт и XML), `pivot-ui.ts`, `slicers.ts`; движок только хранит их (`core/ironcalc/base/src/ens_pivot.rs`). Функция движка читает сводную из `functions/getpivotdata.rs`.
- Макросы: `src/macro-*.ts`, `src/vba/`, общий интерпретатор `app/shared/src/vba`.
- Новая функция листа: `functions/mod.rs`, `static_analysis.rs`, `language/mod.rs`, `generate_language` (`languages.json`, `main.rs`, `ru_names.py`), затем пересобрать `language.bin`; в интерфейсе `funclib.ts` и `functions.ts`.
- Тесты: `tests/*.mjs` по одному при `npx vite --port 5173`; в CI не запускаются. Проверочные книги: `docs/test-files/README.md`.
