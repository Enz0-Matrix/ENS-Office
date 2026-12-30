// SPDX-License-Identifier: AGPL-3.0-or-later
//! Запуск отдельного модуля чата `ens-dialog-chat` (ADR-038) и обмен с ним строками JSON.
//! Модуль ставится по желанию: ищется по пути из `ENS_DIALOG_CHAT`, рядом с программой (пакет администратора),
//! затем в папке пользователя (установка из файла, без прав администратора).
use std::io::{BufRead, BufReader, Read, Write};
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

const NAME: &str = if cfg!(windows) { "ens-dialog-chat.exe" } else { "ens-dialog-chat" };
/// Больше этого модуль быть не может: защита от чужого огромного архива.
const LIMIT: u64 = 250 * 1024 * 1024;

/// Куда ставится модуль из файла.
fn user_module() -> Option<PathBuf> {
    Some(data_dir().ok()?.join("module").join(NAME))
}

fn find() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("ENS_DIALOG_CHAT") {
        return Some(PathBuf::from(p)).filter(|p| p.is_file());
    }
    let near = std::env::current_exe().ok().and_then(|e| Some(e.parent()?.join(NAME)));
    near.filter(|p| p.is_file()).or_else(|| user_module().filter(|p| p.is_file()))
}

/// Сведения о модуле для окна чата.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleInfo {
    pub installed: bool,
    /// Поставлен из файла этим пользователем: его можно заменить и удалить из программы.
    pub own: bool,
}

pub fn chat_info() -> ModuleInfo {
    let found = find();
    ModuleInfo { installed: found.is_some(), own: found.is_some() && found == user_module() }
}

/// Программа для этой системы, а не случайный файл.
fn is_program(data: &[u8]) -> bool {
    if cfg!(windows) { data.starts_with(b"MZ") } else { data.starts_with(b"\x7fELF") }
}

/// Достать модуль из архива `tar.gz` (пакет «linux.tar.gz»): берётся только файл с именем модуля.
fn from_tar(data: impl Read) -> Result<Vec<u8>, String> {
    let bad = |e: std::io::Error| format!("архив повреждён: {e}");
    let mut tar = flate2::read::GzDecoder::new(data).take(LIMIT * 2);
    loop {
        let mut head = [0u8; 512];
        if tar.read_exact(&mut head).is_err() || head[0] == 0 {
            return Err("в архиве нет модуля чата (ens-dialog-chat)".into());
        }
        let name = String::from_utf8_lossy(&head[..100]).trim_end_matches('\0').to_string();
        let size = std::str::from_utf8(&head[124..136]).ok().and_then(|s| u64::from_str_radix(s.trim_matches(['\0', ' ']), 8).ok()).ok_or("архив повреждён")?;
        let file = matches!(head[156], 0 | b'0');
        if file && name.rsplit('/').next() == Some(NAME) {
            if size > LIMIT {
                return Err("модуль в архиве слишком большой".into());
            }
            let mut out = vec![0; size as usize];
            tar.read_exact(&mut out).map_err(bad)?;
            return Ok(out);
        }
        let skip = size.div_ceil(512) * 512;
        if std::io::copy(&mut (&mut tar).take(skip), &mut std::io::sink()).map_err(bad)? != skip {
            return Err("архив повреждён".into());
        }
    }
}

/// Запустить проверяемую программу и спросить «status». Ошибка только если система не дала запустить:
/// программа, которая вышла, не читая запрос, это «не модуль», а не запрет.
fn probe(program: &std::path::Path, data: &std::path::Path) -> std::io::Result<std::process::Output> {
    let mut tries = 0;
    let mut child = loop {
        match Command::new(program).arg(data).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn() {
            // Только что записанный файл на миг бывает «занят» (его унаследовал другой запускаемый процесс).
            Err(e) if e.kind() == std::io::ErrorKind::ExecutableFileBusy && tries < 20 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
            other => break other?,
        }
    };
    if let Some(mut input) = child.stdin.take() {
        // Обрыв канала здесь не важен: судим по ответу.
        let _ = writeln!(input, "{{\"id\":1,\"cmd\":\"status\"}}");
    }
    child.wait_with_output()
}

fn stop() {
    if let Some(mut running) = MODULE.lock().unwrap_or_else(|e| e.into_inner()).take() {
        let _ = running.child.kill();
        let _ = running.child.wait();
    }
}

/// Поставить модуль из выбранного пользователем файла (сама программа или архив `tar.gz`).
pub fn chat_install(source: &str) -> Result<(), String> {
    let read = |e: std::io::Error| format!("файл не прочитан: {e}");
    let mut file = std::fs::File::open(source).map_err(read)?;
    if file.metadata().map_err(read)?.len() > LIMIT {
        return Err("файл слишком большой для модуля чата".into());
    }
    let mut data = Vec::new();
    file.read_to_end(&mut data).map_err(read)?;
    if data.starts_with(&[0x1f, 0x8b]) {
        data = from_tar(data.as_slice())?;
    }
    if !is_program(&data) {
        return Err(if cfg!(windows) { "это не программа модуля: выберите ens-dialog-chat.exe (или запустите установщик модуля)" } else { "это не модуль чата: выберите файл ens-dialog-chat_…_linux.tar.gz или саму программу ens-dialog-chat" }.into());
    }
    let dest = user_module().ok_or("не найдена папка данных пользователя")?;
    let dir = dest.parent().ok_or("неверная папка")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("не удалось создать папку модуля: {e}"))?;
    let part = dest.with_extension("part");
    let write = |e: std::io::Error| format!("модуль не записан: {e}");
    std::fs::write(&part, &data).map_err(write)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&part, std::fs::Permissions::from_mode(0o700)).map_err(write)?;
    }
    // Проверяем, что это действительно модуль и что система разрешает его запускать.
    let answer = probe(&part, &dir.join("check"));
    let _ = std::fs::remove_dir_all(dir.join("check"));
    let ours = matches!(&answer, Ok(out) if String::from_utf8_lossy(&out.stdout).contains("\"signedIn\""));
    if !ours {
        let _ = std::fs::remove_file(&part);
        return Err(match answer {
            Err(e) => format!("система не дала запустить модуль: {e}. Возможно, запуск программ из домашней папки запрещён: попросите администратора поставить пакет модуля"),
            Ok(_) => "этот файл не отвечает как модуль чата ENS-Dialog".into(),
        });
    }
    stop();
    std::fs::rename(&part, &dest).map_err(write)
}

/// Удалить модуль, поставленный из файла. Переписка и вход не трогаются.
pub fn chat_remove() -> Result<(), String> {
    stop();
    match user_module().map(std::fs::remove_file) {
        Some(Err(e)) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("модуль не удалён: {e}")),
        _ => Ok(()),
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(name: &str, body: &[u8]) -> Vec<u8> {
        let mut head = [0u8; 512];
        head[..name.len()].copy_from_slice(name.as_bytes());
        head[124..136].copy_from_slice(format!("{:011o}\0", body.len()).as_bytes());
        head[156] = b'0';
        let mut out = head.to_vec();
        out.extend_from_slice(body);
        out.resize(out.len().div_ceil(512) * 512, 0);
        out
    }

    fn gz(data: &[u8]) -> Vec<u8> {
        let mut z = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        z.write_all(data).unwrap();
        z.finish().unwrap()
    }

    #[test]
    fn only_the_module_is_taken_from_the_archive() {
        let mut tar = entry("ens-dialog-chat/install-user.sh", b"#!/bin/sh\n");
        tar.extend(entry(&format!("ens-dialog-chat/{NAME}"), b"program"));
        tar.extend([0u8; 1024]);
        assert_eq!(from_tar(gz(&tar).as_slice()).unwrap(), b"program");
        assert!(from_tar(gz(&entry("other", b"x")).as_slice()).unwrap_err().contains("нет модуля"));
        assert!(from_tar(&b"\x1f\x8bjunk"[..]).is_err());
    }

    #[test]
    #[cfg(unix)]
    fn a_wrong_file_is_not_installed() {
        let dir = std::env::temp_dir().join(format!("ens-mod-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::env::set_var("XDG_DATA_HOME", &dir);
        std::fs::write(dir.join("note.txt"), "text").unwrap();
        assert!(chat_install(dir.join("note.txt").to_str().unwrap()).unwrap_err().contains("не модуль"));
        // Настоящая программа, но не модуль.
        // Она выходит, не читая запрос: бывает раньше, чем мы его напишем.
        for _ in 0..30 {
            let e = chat_install("/bin/true").unwrap_err();
            assert!(e.contains("не отвечает"), "{e}");
        }
        assert!(!chat_info().own);
        if let Ok(real) = std::env::var("ENS_CHAT_MODULE") {
            chat_install(&real).unwrap();
            assert!(chat_info().own);
            chat_remove().unwrap();
            assert!(!chat_info().own);
        }
        std::fs::remove_dir_all(&dir).ok();
    }
}
