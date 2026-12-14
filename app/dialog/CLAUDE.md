# ENS-Dialog (в разработке: каркас 0.0.1)
Почтовый клиент с перепиской как в мессенджере. Решения: ADR-037 (`docs/02-decisions.md`), исследование `docs/dialog-research.md`.
Стек: TypeScript + Vite, общий код из `app/shared` (ADR-016), позже оболочка Tauri и помощник РЕД ОС 7 (по образцу Slides).
Тесты: `npm test` (`tests/run.mjs`). Chromium 128, РЕД ОС 7: не использовать новее без запасного варианта.
