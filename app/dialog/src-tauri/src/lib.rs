//! ENS-Dialog: оболочка Tauri. Окно и команда чтения почты `mail_fetch` (ядро `app/dialog/mail-core`, IMAP только для чтения).
//! Документов, как у Table, Text и Slides, у Dialog нет, поэтому общая оболочка файлов и восстановления не подключена.

// Android: имя, чтение и запись content:// — те же, что у ENS-Table.
#[cfg(target_os = "android")]
#[path = "../../../table/src-tauri/src/files.rs"]
#[allow(dead_code)]
mod files;
#[cfg(target_os = "android")]
#[path = "../../../table/src-tauri/src/android.rs"]
mod android;

use ens_dialog_mail::{fetch_folder, fetch_folder_since, save_attachment, send_and_file, Account, Outgoing, Report};

/// Папки и письма папки: за последние `days` дней (не больше `limit` самых новых) или просто последние `limit`.
/// `status` значит «добавить счётчики папок». Выполняется в отдельном потоке, окно не зависает.
#[tauri::command]
async fn mail_fetch(account: Account, folder: String, limit: usize, days: Option<u32>, status: Option<bool>) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (folders, mails) = match days {
            Some(d) => fetch_folder_since(&account, &folder, d, limit, status.unwrap_or(false))?,
            None => fetch_folder(&account, &folder, limit)?,
        };
        Ok(serde_json::json!({ "folders": folders, "mails": mails }))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Сохраняет вложение письма в файл (путь выбран пользователем в окне сохранения; `overwrite` значит «замена подтверждена»).
#[tauri::command]
async fn mail_save_attachment(account: Account, folder: String, uid: u32, index: usize, path: String, overwrite: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || save_attachment(&account, &folder, uid, index, &path, overwrite))
        .await
        .map_err(|e| e.to_string())?
}

/// Отправка письма (только по явному действию пользователя в интерфейсе). Копия в «Отправленные» по желанию.
/// Вложение для просмотра.
#[tauri::command]
async fn mail_attachment_data(account: Account, folder: String, uid: u32, index: usize) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::attachment_base64(&account, &folder, uid, index))
        .await
        .map_err(|e| e.to_string())?
}

/// Запись файла из просмотрщика по выбранному пользователем пути.
#[tauri::command]
async fn file_write(path: String, data: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::write_base64(&path, &data))
        .await
        .map_err(|e| e.to_string())?
}

/// Перенос письма в другую папку (в «Корзину» и обратно).
#[tauri::command]
async fn mail_move(account: Account, from: String, to: String, uid: Option<u32>, message_id: String) -> Result<Option<u32>, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::move_message(&account, &from, &to, uid, &message_id))
        .await
        .map_err(|e| e.to_string())?
}

/// Пометка «прочитано» или флажок (только по действию пользователя).
#[tauri::command]
async fn mail_flag(account: Account, folder: String, uid: u32, message_id: String, flag: String, on: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::set_flag(&account, &folder, uid, &message_id, &flag, on))
        .await
        .map_err(|e| e.to_string())?
}

/// Проверка новых писем во «Входящих» (только чтение).
#[tauri::command]
async fn mail_new(account: Account, validity: Option<u32>, since: Option<u32>) -> Result<ens_dialog_mail::News, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::check_new(&account, validity, since))
        .await
        .map_err(|e| e.to_string())?
}

/// Адресная книга с сервера CardDAV (только чтение).
#[tauri::command]
async fn carddav_fetch(url: String, user: String, pass: String) -> Result<Vec<ens_dialog_mail::Book>, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::carddav_fetch(&url, &user, &pass))
        .await
        .map_err(|e| e.to_string())?
}

/// Ожидание новых писем (IMAP IDLE, только чтение). Долгий запрос: идёт в отдельном потоке.
#[tauri::command]
async fn mail_wait(account: Account, validity: Option<u32>, since: Option<u32>, wait: u64) -> Result<ens_dialog_mail::News, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::wait_new(&account, validity, since, wait))
        .await
        .map_err(|e| e.to_string())?
}

/// Копия писем на этом компьютере: чтение без сети и поиск.
#[tauri::command]
async fn mail_cache(account: String, op: String, args: serde_json::Value) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::mail_cache(&account, &op, &args))
        .await
        .map_err(|e| e.to_string())?
}

/// Дела: дописать записи в журнал и получить его весь.
#[tauri::command]
async fn mail_tasks(add: Vec<ens_dialog_mail::Change>) -> Result<Vec<ens_dialog_mail::Change>, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::tasks_log(&add)).await.map_err(|e| e.to_string())?
}

/// Импорт mbox в «Архив»; исходный файл только читается.
#[tauri::command]
async fn mail_import(path: String) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::import_mail(&path))
        .await
        .map_err(|e| e.to_string())?
}

/// Письмо целиком для сохранения файлом.
#[tauri::command]
async fn mail_raw(account: Account, folder: String, uid: u32) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::raw_base64(&account, &folder, uid))
        .await
        .map_err(|e| e.to_string())?
}

/// Установлен ли модуль чата.
#[tauri::command]
fn chat_installed() -> bool {
    ens_dialog_mail::chat_installed()
}

/// Есть ли модуль и поставлен ли он пользователем.
#[tauri::command]
fn chat_info() -> ens_dialog_mail::ModuleInfo {
    ens_dialog_mail::chat_info()
}

/// Установить модуль из выбранного файла (только по действию пользователя).
#[tauri::command]
async fn chat_install(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::chat_install(&path)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn chat_remove() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(ens_dialog_mail::chat_remove).await.map_err(|e| e.to_string())?
}

/// Запрос модулю чата.
#[tauri::command]
async fn chat_call(request: serde_json::Value) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::chat_call(&request))
        .await
        .map_err(|e| e.to_string())?
}

/// Пароль в системной ключнице: get, set, delete.
#[tauri::command]
async fn mail_secret(account: Account, op: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::secret(&account, &op))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mail_send(account: Account, outgoing: Outgoing, save_copy: bool) -> Result<Report, String> {
    tauri::async_runtime::spawn_blocking(move || send_and_file(&account, &outgoing, save_copy))
        .await
        .map_err(|e| e.to_string())?
}

/// Файл письма из командной строки (двойной щелчок по .eml): отдаётся интерфейсу один раз.
struct StartupFile(std::sync::Mutex<Option<String>>);

#[tauri::command]
fn startup_file(state: tauri::State<'_, StartupFile>) -> Option<String> {
    state.0.lock().ok().and_then(|mut f| f.take())
}

#[tauri::command]
async fn eml_read(path: String) -> Result<serde_json::Value, String> {
    let mail = tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::read_eml(&path)).await.map_err(|e| e.to_string())??;
    serde_json::to_value(mail).map_err(|e| e.to_string())
}

#[tauri::command]
async fn eml_attachment(path: String, index: usize) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || ens_dialog_mail::eml_attachment(&path, index)).await.map_err(|e| e.to_string())?
}

/// Android: разбор писем читает файл по пути, а выбранное письмо доступно по адресу content://. Кладём копию в кэш.
#[cfg(target_os = "android")]
#[tauri::command]
async fn eml_local(app: tauri::AppHandle, path: String) -> Result<String, String> {
    use tauri::Manager;
    use tauri_plugin_fs::FsExt;
    let uri = tauri::Url::parse(&path).ok().filter(|u| u.scheme() == "content").ok_or("ожидался адрес файла Android (content://)")?;
    let data = app.fs().read(uri).map_err(|e| format!("не удалось прочитать файл: {e}"))?;
    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    let file = dir.join("open.eml");
    std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(&file, data)).map_err(|e| format!("не удалось открыть письмо: {e}"))?;
    Ok(file.display().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_fs::init());
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(StartupFile(std::sync::Mutex::new(std::env::args().skip(1).find(|a| std::path::Path::new(a).is_file()))))
        .invoke_handler(tauri::generate_handler![startup_file, eml_read, eml_attachment, mail_fetch, mail_save_attachment, mail_send, mail_secret, mail_move, mail_flag, mail_new, mail_wait, carddav_fetch, mail_cache, mail_raw, mail_tasks, mail_import, mail_attachment_data, file_write, chat_installed, chat_call, chat_info, chat_install, chat_remove,
            #[cfg(target_os = "android")]
            eml_local,
            #[cfg(target_os = "android")]
            android::content_inspect,
            #[cfg(target_os = "android")]
            android::content_read,
            #[cfg(target_os = "android")]
            android::content_save])
        .run(tauri::generate_context!())
        .expect("не удалось запустить ENS-Dialog");
}
