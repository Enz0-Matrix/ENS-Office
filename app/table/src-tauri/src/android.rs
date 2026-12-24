// SPDX-License-Identifier: AGPL-3.0-or-later
//! Android: системный выбор файла отдаёт адрес `content://`, а не путь, поэтому
//! `files.rs` (std::fs) не подходит. Чтение и запись — через tauri-plugin-fs
//! (ContentResolver), имя файла — через `path().file_name`.

use std::io::{Read, Write};

use tauri::ipc::{Request, Response};
use tauri::{AppHandle, Manager, Url};
use tauri_plugin_fs::{FsExt, OpenOptions};

use super::files;

#[derive(serde::Serialize)]
pub struct ContentInfo {
    kind: String,
    size: u64,
    modified_ms: u64,
    readonly: bool,
    name: String,
}

fn uri(path: &str) -> Result<Url, String> {
    match Url::parse(path) {
        Ok(u) if u.scheme() == "content" => Ok(u),
        _ => Err("ожидался адрес файла Android (content://)".into()),
    }
}

fn read(app: &AppHandle, path: &str) -> Result<Vec<u8>, String> {
    let mut opts = OpenOptions::new();
    opts.read(true);
    let mut data = Vec::new();
    app.fs()
        .open(uri(path)?, opts)
        .and_then(|mut f| f.read_to_end(&mut data))
        .map_err(|e| format!("Не удалось прочитать файл: {e}"))?;
    Ok(data)
}

fn write(app: &AppHandle, path: &str, data: &[u8]) -> Result<(), String> {
    let mut opts = OpenOptions::new();
    opts.write(true).truncate(true);
    let mut f = app.fs().open(uri(path)?, opts).map_err(|e| e.to_string())?;
    f.write_all(data).map_err(|e| e.to_string())?;
    // Облачные хранилища отдают канал, а не файл: sync на нём не поддерживается.
    let _ = f.sync_all();
    Ok(())
}

#[tauri::command]
pub async fn content_inspect(app: AppHandle, path: String) -> Result<ContentInfo, String> {
    let data = read(&app, &path)?;
    let name = app.path().file_name(&path).unwrap_or_else(|| "Книга.xlsx".into());
    Ok(ContentInfo { kind: files::detect_kind(&data), size: data.len() as u64, modified_ms: 0, readonly: false, name })
}

#[tauri::command]
pub async fn content_read(app: AppHandle, path: String) -> Result<Response, String> {
    Ok(Response::new(read(&app, &path)?))
}

/// Запись в файл, который пользователь сам создал в окне «Сохранить как».
/// Атомарной замены здесь нет, поэтому: запомнить прежнее содержимое, записать,
/// перечитать и сверить, при сбое вернуть прежнее.
#[tauri::command]
pub async fn content_save(app: AppHandle, request: Request<'_>) -> Result<u64, String> {
    let raw = request.headers().get("path").and_then(|v| v.to_str().ok()).ok_or("нет заголовка path")?;
    let path = files::percent_decode(raw)?;
    let data = files::body(&request)?;
    let before = read(&app, &path).unwrap_or_default();
    let result = write(&app, &path, &data).and_then(|()| match read(&app, &path) {
        Ok(back) if back == data => Ok(0),
        Ok(_) => Err("записанное не совпало с данными".into()),
        Err(e) => Err(e),
    });
    result.map_err(|e| {
        if !before.is_empty() {
            let _ = write(&app, &path, &before);
        }
        format!("Не удалось сохранить: {e}. Книга осталась открытой — сохраните её под другим именем.")
    })
}
