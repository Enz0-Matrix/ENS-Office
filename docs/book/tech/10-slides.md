# ENS-Slides: устройство

Глава для разработчиков. Состояние на версию 0.8.0. Приложение в `app/slides`: TypeScript и Vite, ProseMirror в надписях, чтение и запись форматов своим кодом (`fflate`), общий интерфейс из `app/shared`.

## Модули `app/slides/src`
| Модуль | Что делает |
|---|---|
| `main.ts` | окно: лента, команды, выделение, отмена, открытие и сохранение |
| `model.ts` | модель презентации, единицы EMU |
| `render.ts`, `geometry.ts`, `charts.ts`, `tablestyle.ts` | вид слайда: фигуры, диаграммы, таблицы и их стили |
| `textedit.ts`, `textformat.ts`, `spelling.ts` | правка текста |
| `handles.ts`, `arrange.ts`, `shapepanel.ts`, `objformat.ts`, `painter.ts` | маркеры, расстановка, формат объекта |
| `pptx-read.ts`, `pptx-write.ts`, `keep.ts`, `chartpatch.ts`, `chartbook.ts` | PPTX и сохранение того, что не редактируется |
| `ppt-read.ts`, `odp-read.ts` | открытие PPT и ODP |
| `anim*.ts`, `transitions.ts`, `trfx.ts`, `trtab.ts`, `morph.ts`, `pathedit.ts`, `sound.ts` | анимации и переходы |
| `show.ts` | показ и режим докладчика |
| `recovery.ts`, `desktop.ts` | восстановление (браузер и помощник РЕД ОС 7) |

## Правила, на которых держится сохранность
- Открытый файл не перезаписывается; pptx пишется заново (ADR-018).
- Непонятный объект хранится разметкой и связанными частями (`keep.ts`) и пишется обратно.
- SmartArt и стили таблиц вычисляются только для показа (`preview`, `tablestyle.ts`), в файл идёт исходное.
- Перед записью собранный файл читается обратно.
- Что не перенесено при открытии, перечисляется в `meta.lossy`.

Решения: ADR-018, ADR-049 (ODP), ADR-051 (PPT) и ADR о стилях таблиц в `docs/02-decisions.md`.

## Сборка и проверки
```bash
cd app/slides && npm ci && npm run check && node tests/run.mjs
```
`ENS_CHROMIUM=<путь>` запускает тесты на своём Chromium (целевой — 128), `LANG=C.UTF-8` нужен для русских имён файлов. Общие тесты, затрагивающие Slides: `app/shared/tests/` (`zoom.mjs`, `backstage.mjs`, `hotkeys.mjs` и другие).

Образцы в `app/slides/tests/fixtures`, их собирают скрипты `tests/make_*.py`. Проверочная презентация: `python3 app/slides/tests/make_check_deck.py`.

РЕД ОС 7: пакет `ens-slides-r7`, помощник общий с ENS-Table (`app/table/redos7/src/main.rs`, признак `slides`). Выпуск: «Run workflow» на `main`, поле `release_slides`.

## Что не проверено
Живая РЕД ОС 7, сверка с PowerPoint, открытие ppt из самого PowerPoint, скорость на больших презентациях (замеров и отчёта о скорости в Slides нет).
