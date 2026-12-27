// SPDX-License-Identifier: AGPL-3.0-or-later
fn main() {
    // Команд для страницы у плагина нет: его зовёт только Rust оболочки, разрешения не нужны.
    tauri_plugin::Builder::new(&[]).android_path("android").build();
}
