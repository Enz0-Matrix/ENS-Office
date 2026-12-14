# ENS-Dialog (в разработке: каркас 0.0.1)
Почтовый клиент с перепиской как в мессенджере. Решения: ADR-037 (`docs/02-decisions.md`), исследование `docs/dialog-research.md`.
Стек: TypeScript + Vite, общий код из `app/shared` (ADR-016), позже оболочка Tauri и помощник РЕД ОС 7 (по образцу Slides).
Модули: `mail.ts` (модель), `threads.ts` (беседы), `sanitize.ts` (безопасный HTML), `view.ts` (список, беседа, карточки), `fixtures.ts` (тестовые письма). Тесты: `npm test` (`tests/run.mjs`). Chromium 128, РЕД ОС 7: не использовать новее без запасного варианта.

## Оболочка и РЕД ОС 7
- `src-tauri`: оболочка Tauri 2 (общий код `app/table/src-tauri/src/lib.rs`, как у Slides), `tauri.conf.json` (идентификатор `ru.ens-office.dialog`, значки, установщик NSIS, тип `.eml`). Значки получены командой `npx tauri icon public/icon.svg -o src-tauri/icons`; картинки установщика: `src-tauri/installer/make_images.py`.
- `redos7`: помощник `ens-dialog-r7` (общий `app/table/redos7/src/main.rs`, возможность `dialog`), упаковка в `redos7/packaging` (rpm `/opt/ENS-Office/ENS-Dialog`, установка без прав администратора в `~/.local/share/ENS-Office/ENS-Dialog`), схема: `docs/tech/install.md`.
## Чтение почты (`mail-core`)
- `mail-core`: библиотека `ens-dialog-mail` и проверочная программа `dialog-imap` (JSON на стандартном входе, пароль не в командной строке). IMAP только для чтения: EXAMINE, BODY.PEEK, ничего не меняется на сервере; вход SASL PLAIN; TLS на rustls и системных сертификатах, STARTTLS, либо без шифрования (только localhost).
- Проверки на настоящем сервере: `sh mail-core/tests/dovecot/start.sh /var/tmp/ens-dv` (нужны root и `dovecot-imapd`), затем `ENS_IMAP_TEST=1 cargo test --test imap` в `mail-core`; остановка: `sh mail-core/tests/dovecot/stop.sh /var/tmp/ens-dv`. Без переменной проверки с сервером пропускаются.
- Сборка под РЕД ОС 7: `cargo zigbuild --release --target x86_64-unknown-linux-gnu.2.17` (проверено, нужна glibc не новее 2.17).
