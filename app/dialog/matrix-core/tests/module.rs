// SPDX-License-Identifier: AGPL-3.0-or-later
// Модуль чата целиком: строки JSON в stdin, ответы из stdout. Нужны ENS_MATRIX_URL и системная ключница
// (dbus-run-session с gnome-keyring), иначе пропускается.
use std::io::Write;
use std::process::{Command, Stdio};

use serde_json::{json, Value};

fn ask(dir: &std::path::Path, requests: &[Value]) -> Vec<Value> {
    let mut child = Command::new(env!("CARGO_BIN_EXE_ens-dialog-chat")).arg(dir).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let mut input = child.stdin.take().unwrap();
    for r in requests {
        writeln!(input, "{r}").unwrap();
    }
    drop(input);
    let out = child.wait_with_output().unwrap();
    assert!(out.status.success());
    String::from_utf8(out.stdout).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
}

#[test]
fn session_survives_restart() {
    let Ok(url) = std::env::var("ENS_MATRIX_URL") else { return };
    let dir = std::env::temp_dir().join(format!("ens-chat-module-{}", std::process::id()));

    let a = ask(&dir, &[
        json!({"id":1,"cmd":"rooms"}),
        json!({"id":2,"cmd":"login","url":url,"user":"proba","password":"testpass"}),
        json!({"id":3,"cmd":"create","name":"Модуль"}),
    ]);
    assert_eq!(a[0]["ok"], false, "без входа комнат нет");
    assert_eq!(a[1]["result"]["remembered"], true, "{}", a[1]);
    let room = a[2]["result"].as_str().unwrap().to_owned();

    // Новый запуск: пароль не нужен.
    let b = ask(&dir, &[
        json!({"id":1,"cmd":"send","room":room,"text":"после перезапуска"}),
        json!({"id":2,"cmd":"history","room":room}),
        json!({"id":3,"cmd":"logout"}),
        json!({"id":4,"cmd":"status"}),
    ]);
    assert_eq!(b[0]["ok"], true, "{}", b[0]);
    assert_eq!(b[1]["result"][0]["text"], "после перезапуска", "{}", b[1]);
    assert_eq!(b[3]["result"]["signedIn"], false);
    std::fs::remove_dir_all(&dir).unwrap();
}
