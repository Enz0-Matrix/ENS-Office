// SPDX-License-Identifier: AGPL-3.0-or-later
//! Запуск отдельного модуля чата `ens-dialog-chat` (ADR-038) и обмен с ним строками JSON.
//! Модуль ставится по желанию: ищется рядом с программой или по пути из `ENS_DIALOG_CHAT`.
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::Mutex;

use serde_json::Value;

struct Running {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
}

static MODULE: Mutex<Option<Running>> = Mutex::new(None);

fn find() -> Option<PathBuf> {
    let name = if cfg!(windows) { "ens-dialog-chat.exe" } else { "ens-dialog-chat" };
    std::env::var_os("ENS_DIALOG_CHAT")
        .map(PathBuf::from)
        .or_else(|| Some(std::env::current_exe().ok()?.parent()?.join(name)))
        .filter(|p| p.is_file())
}

/// Папка сеанса и ключей чата этого пользователя.
fn data_dir() -> Result<PathBuf, String> {
    let var = |n: &str| std::env::var_os(n).filter(|v| !v.is_empty()).map(PathBuf::from);
    let base = if cfg!(windows) { var("LOCALAPPDATA") } else { var("XDG_DATA_HOME").or_else(|| var("HOME").map(|h| h.join(".local/share"))) };
    Ok(base.ok_or("не найдена папка данных пользователя")?.join("ens-office").join("dialog-chat"))
}

fn start() -> Result<Running, String> {
    let path = find().ok_or("модуль чата не установлен")?;
    let mut command = Command::new(path);
    command.arg(data_dir()?).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // без окна консоли
    let mut child = command.spawn().map_err(|e| format!("модуль чата не запустился: {e}"))?;
    let (Some(input), Some(output)) = (child.stdin.take(), child.stdout.take()) else { return Err("модуль чата не запустился".into()) };
    Ok(Running { child, input, output: BufReader::new(output) })
}

/// Есть ли модуль (без запуска).
pub fn chat_installed() -> bool {
    find().is_some()
}

/// Отправить запрос и дождаться ответа `{ok, result|error}`. Упавший модуль при следующем запросе запускается заново.
pub fn chat_call(request: &Value) -> Result<Value, String> {
    let mut slot = MODULE.lock().unwrap_or_else(|e| e.into_inner());
    if slot.is_none() {
        *slot = Some(start()?);
    }
    let running = slot.as_mut().ok_or("модуль чата не запущен")?;
    let mut line = String::new();
    let done = writeln!(running.input, "{request}")
        .and_then(|()| running.input.flush())
        .and_then(|()| running.output.read_line(&mut line));
    match (done, serde_json::from_str(&line)) {
        (Ok(n), Ok(reply)) if n > 0 => Ok(reply),
        _ => {
            if let Some(mut dead) = slot.take() {
                let _ = dead.child.kill();
                let _ = dead.child.wait();
            }
            Err("модуль чата перестал отвечать".into())
        }
    }
}
