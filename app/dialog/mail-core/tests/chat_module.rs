// SPDX-License-Identifier: AGPL-3.0-or-later
// Обмен с модулем чата на подставном модуле (сценарий sh): ответ, падение и повторный запуск.
#![cfg(unix)]
use std::os::unix::fs::PermissionsExt;

use ens_dialog_mail::{chat_call, chat_installed};
use serde_json::json;

#[test]
fn talks_and_restarts() {
    let dir = std::env::temp_dir().join(format!("ens-chat-bridge-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("module.sh");
    std::env::set_var("ENS_DIALOG_CHAT", &path);
    assert!(!chat_installed());
    assert!(chat_call(&json!({"cmd":"status"})).unwrap_err().contains("не установлен"));
    std::fs::write(&path, "#!/bin/sh\nwhile read -r line; do case \"$line\" in *die*) exit 1;; esac; echo '{\"ok\":true,\"result\":1}'; done\n").unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert!(chat_installed());
    assert_eq!(chat_call(&json!({"cmd":"status"})).unwrap()["result"], 1);
    assert!(chat_call(&json!({"cmd":"die"})).is_err());
    assert_eq!(chat_call(&json!({"cmd":"status"})).unwrap()["result"], 1, "после падения запускается заново");
    std::fs::remove_dir_all(&dir).unwrap();
}
