# ENS-Dialog (0.1.0, предварительная)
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

## Подключение к почте
- `src/backend.ts`: `fetchMail` (Tauri: команда `mail_fetch`, РЕД ОС 7: запрос `/api/mail_fetch` к помощнику с ключом окна), учётная запись в памяти окна (пароль на диск не пишется, сохраняются сервер и имя), `src/accounts-ui.ts`: окно учётной записи. Читаются «Входящие» и «Отправленные».
- `src-tauri/src/lib.rs`: своя оболочка Dialog (окно и `mail_fetch`); помощник РЕД ОС 7: команда `mail_fetch` в общем `app/table/redos7/src/main.rs` (только с возможностью `dialog`).
- Тест `tests/run.mjs` подменяет ответ помощника; с `ENS_IMAP_TEST=1` и собранным `mail-core` (`cargo build`) идёт настоящий Dovecot через `dialog-imap`.

## Отправка (`mail-core/src/smtp.rs`)
- `send_mail`: SMTP (TLS, STARTTLS, без шифрования только localhost), вход PLAIN или LOGIN, все получатели проверяются ДО передачи письма (отказ по одному значит ничего не отправлено), скрытая копия (BCC) не попадает в заголовки, Message-ID и ссылки ответа (In-Reply-To, References), вложения с диска. Письмо отправляется только по явному вызову. `append_to_sent`: копия в «Отправленные» (IMAP APPEND).
- Тесты: `python3 mail-core/tests/smtp/sink.py /var/tmp/ens-sink &`, Dovecot (см. выше), затем в `mail-core`: `ENS_SMTP_TEST=/var/tmp/ens-sink ENS_IMAP_TEST=1 cargo test --test smtp -- --test-threads=1`.

## Окно «Написать» и «Ответить» (`src/compose-ui.ts`)
- «Ответить всем», «Переслать» (вложения берутся с сервера при отправке, `Outgoing.forward`) и «Скрытая копия».
- Письмо уходит только после «Отправить…» и подтверждения адресатов; при ошибке окно остаётся, текст не теряется; черновик в `localStorage` (на этом компьютере) стирается после успешной отправки; неверные адреса и пустой список получателей не отправляются.
- Команды: Tauri `mail_send`, помощник РЕД ОС 7 `mail_send` (`send_and_file`: отправка и по желанию копия в «Отправленные»; сбой копии не отменяет отправку). Вложения: `pickAttachment` (Tauri plugin-dialog, РЕД ОС 7 `pick_open`). Сервер SMTP задаётся в окне учётной записи (по умолчанию из IMAP: `imap.` на `smtp.`).

## Папки (`src/folders-ui.ts`, `main.ts`)
- Слева список папок ящика (роли: Входящие, Черновики, Отправленные, Архив, Спам, Корзина, затем свои; вложенные с отступом), счётчики непрочитанных (STATUS). Выбор папки загружает её письма за период (по умолчанию 14 дней, до 300 писем) и добавляет к уже загруженным: беседа строится из писем всех загруженных папок, в списке только беседы с письмами выбранной папки, письма из других папок в беседе помечены меткой папки. «Обновить» перечитывает выбранную папку и «Отправленные» со счётчиками.
- Связи писем (`threads.ts`): Message-ID, In-Reply-To, References; без них Thread-Index (Outlook, Exchange); без всего тема и участники, родитель тогда предположен (`guessed`, «вероятно»). Кнопка «Связи» (`tree-ui.ts`) показывает дерево ответов.
- Окно «Настройки» (`settings-ui.ts`, `prefs.ts`, ключ `ens-dialog.prefs`): период загрузки, предел писем из папки, число открытых карточек, масштаб списка и переписки. Паролей в настройках нет.
- Перенос писем («В корзину», «Переместить…»): `mail-core::move_message` (MOVE или UIDPLUS, письмо сверяется по Message-ID, общий EXPUNGE не выполняется), команда `mail_move`; подтверждение и «Отменить» в `main.ts`.
- Поиск (`search.ts`): по загруженным беседам (тема, участники, тексты, имена вложений); поле в начале списка.
- «Папки для бесед…» (`sync.ts`, ключ `ens-dialog.sync`, по ящикам): отмеченные папки загружаются при подключении и «Обновить».
- `mail_fetch(account, folder, limit, days?, status?)` (Tauri и помощник): `days` значит `UID SEARCH SINCE`, `status` добавляет счётчики.

## Отладка связей (`src/headers-ui.ts`)
- «Заголовки» у письма: служебные заголовки без тела (Message-ID, In-Reply-To, References, Subject, From, Sender, To, Cc, Reply-To, Date, X-Mailer, User-Agent, Content-Type, MIME-Version, Thread-Topic, Thread-Index и др.; Received и прочее не берутся) из ядра (`Mail.headers`, перенос строк склеен, кодировки темы и адресов расшифрованы).
- «Заголовки беседы…» (кнопка у заголовка беседы): обезличенный текст в окне и в буфер: адреса и имена заменены (`aN@x`, «Лицо N»), идентификаторы писем (`mN@dM`) с сохранением связей, темы по желанию скрыты, тела нет; к каждому письму добавлено, какого родителя нашла программа, и признак связи по теме. Функция `anonymizeConversation` (тесты в `tests/run.mjs`).

## Пароль

Список ящиков (`ens-dialog.accounts`, без паролей): выбор и «Забыть» в окне учётной записи. Открыт один ящик за раз.

Сохраняется только по галочке «Запомнить пароль», только в системной ключнице (`mail-core/src/secrets.rs`, команда `mail_secret`), запись привязана к имени, серверу и порту. Проверка настоящей ключницы: `ENS_KEYRING_TEST=1 cargo test --test secrets` внутри сеанса с Secret Service.

## Чат

Отдельный модуль `ens-dialog-chat` (`matrix-core`), запуск и обмен: `mail-core/src/chat_module.rs`, команды `chat_installed` и `chat_call`, окно `src/chat-ui.ts`. Модуль ищется рядом с программой или по `ENS_DIALOG_CHAT`.

## Темы и помощник

Темы общие (`themes-ui.ts`, как в Slides), помощник «У. Болт» общий (`app/shared/src/bolt.ts`), замечания о письме в `bolt-dialog.ts`. Включаются в «Настройках». Малиновый цвет Dialog действует только в классической теме.

## Просмотр вложений

«Открыть» у вложений PDF и ZIP (`viewer-ui.ts`): pdf.js (сборка legacy, грузится при первом PDF) и fflate. Байты берутся командой `mail_attachment_data`, на диск пишет только `file_write` по выбранному пользователем пути. Пометки в PDF (`pdf-notes.ts`, pdf-lib): выделение, карандаш, надпись; кладутся картинкой в новый файл, «Ответить с этим файлом» сохраняет и открывает ответ. Не сделано: RAR и 7z, ZIP с паролем.

## Контакты

`contacts.ts` (книга в `localStorage`, vCard), `contacts-ui.ts` (окно и подсказка адресов), «В контакты» у письма. CardDAV и LDAP не сделаны.

## Копия писем и поиск без сети

`mail-core/src/cache.rs`: SQLCipher с FTS5, ключ в системной ключнице (без неё копии нет), команда `mail_cache` (put, load, search, remove, forget). Сменил схему: подними `SCHEMA` (копия построится заново). Замер: `cargo run --release --example cache-bench`; проверка ключницы: `ENS_KEYRING_TEST=1 cargo test --test cache_keyring`. Вложения без сети не хранятся. Отключается в «Настройках».

## Файлы .eml

Двойной щелчок по `.eml`: путь из командной строки (`startup_file`, в РЕД ОС `?open=`), разбор `eml_read`, вложения `eml_attachment`. Только `.eml`, до 70 МБ, файл не меняется.

## Архив и импорт

`mail-core/src/import.rs`: mbox (с вложенными папками `.sbd`, помеченные удалёнными пропускаются), команда `mail_import`; письма целиком в базе `ARCHIVE` («import@local:0», таблица `raw`). Это не кэш: при несовпадении схемы файл откладывается, а не удаляется. PST (`pst.rs`, исправленная копия `vendor/outlook-pst`): письмо собирается обратно в RFC 5322; OST не читается. Проверка на своём файле: `ENS_PST_SAMPLE=файл cargo test --test import imports_real_pst -- --nocapture`.

## Вопросы пользователю

Только `ask` и `askText` (`ask.ts`). `confirm()` и `prompt()` не использовать: в оболочке Tauri `confirm()` возвращает обещание, и проверка всегда проходит.

## Меню «Файл»

`file-menu.ts` (вид и классы общие с другими редакторами): порядок разделов как у редакторов (сведения, создать, открыть, сохранить как, импорт, учётные записи, контакты, параметры, о программе). Alt+F. Под заголовком вкладки «Файл», «Главная» и лента на общих классах; значки в `ribbon-icons.ts`.

## Подпись

`signature.ts` (хранение по адресу ящика в `localStorage`, шаблоны, сборка письма), `signature-ui.ts` (визуальный редактор). Подпись добавляется при отправке выше цитаты; письмо уходит текстом и HTML, картинки вложениями `cid` (`Outgoing.html`, `inline`).

## Дела

Этап 1 из `docs/dialog-calendar-crm.md`: `tasks.ts` (сборка из журнала, «Сегодня»), `tasks-ui.ts` (окно), `mail-core/src/tasks.rs` (зашифрованный журнал `dialog-data/tasks.db`, команда `mail_tasks`). Журнал только дописывается; это не кэш, файл сам не удаляется. Нет ключницы, нет дел.
Этап 2: виды «Месяц» и «Неделя» в том же окне, поле `remind`, `reminders.ts` (всплывающие напоминания, пока программа открыта; журнал при запуске читается, только если дела уже есть).
