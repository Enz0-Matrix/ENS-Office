// SPDX-License-Identifier: AGPL-3.0-or-later
//! Android: системный выбор файла через `ACTION_OPEN_DOCUMENT`. Он, в отличие от окна из
//! tauri-plugin-dialog (`ACTION_GET_CONTENT`), даёт право записать в тот же файл.
#![cfg(target_os = "android")]

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, Runtime};

struct Doc<R: Runtime>(PluginHandle<R>);

/// Выбранный файл; `uri` пуст, если пользователь закрыл окно.
#[derive(Serialize, Deserialize)]
pub struct Picked {
    pub uri: Option<String>,
    pub writable: bool,
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ens-doc")
        .setup(|app, api| {
            let handle = api.register_android_plugin("ru.ensoffice.doc", "DocPlugin")?;
            app.manage(Doc(handle));
            Ok(())
        })
        .build()
}

/// Ждёт, пока пользователь выберет файл: звать не из главного потока.
pub fn open<R: Runtime>(app: &AppHandle<R>) -> Result<Picked, String> {
    app.state::<Doc<R>>().0.run_mobile_plugin("open", ()).map_err(|e| format!("Не удалось открыть окно выбора: {e}"))
}
