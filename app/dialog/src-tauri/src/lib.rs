//! ENS-Dialog: оболочка Tauri. Окно и команда чтения почты `mail_fetch` (ядро `app/dialog/mail-core`, IMAP только для чтения).
//! Документов, как у Table, Text и Slides, у Dialog нет, поэтому общая оболочка файлов и восстановления не подключена.

use ens_dialog_mail::{fetch_folder, save_attachment, send_and_file, Account, Outgoing, Report};

/// Папки и последние письма папки. Выполняется в отдельном потоке, окно не зависает.
#[tauri::command]
async fn mail_fetch(account: Account, folder: String, limit: usize) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (folders, mails) = fetch_folder(&account, &folder, limit)?;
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
#[tauri::command]
async fn mail_send(account: Account, outgoing: Outgoing, save_copy: bool) -> Result<Report, String> {
    tauri::async_runtime::spawn_blocking(move || send_and_file(&account, &outgoing, save_copy))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![mail_fetch, mail_save_attachment, mail_send])
        .run(tauri::generate_context!())
        .expect("не удалось запустить ENS-Dialog");
}
