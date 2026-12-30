//! ENS-Table (и ENS-Text, ENS-Slides, ENS-Dialog) для РЕД ОС 7 («Муром», glibc 2.28).
//!
//! Настольная версия (Tauri) там не запускается: её окну нужен WebKitGTK 4.1.
//! Здесь окно рисует установленный Chromium (или Яндекс.Браузер) в режиме
//! приложения — без адресной строки и вкладок, со своим профилем, — а эта
//! программа даёт всё остальное, как в настоящей версии: сохранение на место
//! (атомарно), восстановление после сбоя, «Открыть с помощью», окна выбора файлов.
//!
//! Работает только внутри компьютера: сервер слушает 127.0.0.1, каждый запрос
//! к файлам требует секретный ключ, выданный окну при запуске.

/// Названия и типы файлов приложения. Этот же файл собирает помощник ENS-Text
/// (app/text/redos7, функция `text`): отличаются только названия и фильтры.
#[cfg(not(any(feature = "text", feature = "slides", feature = "dialog", feature = "pdf")))]
mod ident {
    pub const NAME: &str = "ENS-Table";
    /// Папка данных (~/.local/share/<DIR>) и значение, которое возвращает `ping`.
    pub const DIR: &str = "ens-table";
    pub const PKG: &str = "ens-table-r7";
    pub const ZENITY_FILTER: &str = "--file-filter=Книги Excel | *.xlsx *.xlsm *.XLSX";
    pub const KDE_OPEN: &str = "*.xlsx *.xlsm|Книги Excel";
    pub const KDE_SAVE: &str = "*.xlsx|Книга Excel";
    /// Расширение запасной копии (snapshot.xlsx) для «Копий на диске».
    pub const EXT: &str = ".xlsx";
}
#[cfg(feature = "slides")]
mod ident {
    pub const NAME: &str = "ENS-Slides";
    pub const DIR: &str = "ens-slides";
    pub const PKG: &str = "ens-slides-r7";
    pub const ZENITY_FILTER: &str = "--file-filter=Презентации | *.pptx *.PPTX *.odp *.ODP *.ppt *.PPT *.pps *.pot";
    pub const KDE_OPEN: &str = "*.pptx *.odp *.ppt *.pps *.pot|Презентации";
    pub const KDE_SAVE: &str = "*.pptx|Презентация PowerPoint";
    pub const EXT: &str = ".pptx";
}
#[cfg(feature = "pdf")]
mod ident {
    pub const NAME: &str = "ENS-PDF";
    pub const DIR: &str = "ens-pdf";
    pub const PKG: &str = "ens-pdf-r7";
    pub const ZENITY_FILTER: &str = "--file-filter=Документы PDF | *.pdf *.PDF";
    pub const KDE_OPEN: &str = "*.pdf|Документы PDF";
    pub const KDE_SAVE: &str = "*.pdf|Документ PDF";
    pub const EXT: &str = ".pdf";
}
#[cfg(feature = "dialog")]
mod ident {
    pub const NAME: &str = "ENS-Dialog";
    pub const DIR: &str = "ens-dialog";
    pub const PKG: &str = "ens-dialog-r7";
    pub const ZENITY_FILTER: &str = "--file-filter=Письма | *.eml *.EML";
    pub const KDE_OPEN: &str = "*.eml|Письма";
    pub const KDE_SAVE: &str = "*.eml|Письмо";
    pub const EXT: &str = ".eml";
}
#[cfg(all(feature = "text", not(any(feature = "slides", feature = "dialog", feature = "pdf"))))]
mod ident {
    pub const NAME: &str = "ENS-Text";
    pub const DIR: &str = "ens-text";
    pub const PKG: &str = "ens-text-r7";
    pub const ZENITY_FILTER: &str = "--file-filter=Документы Word | *.docx *.docm *.dotx *.dotm *.DOCX *.DOCM";
    pub const KDE_OPEN: &str = "*.docx *.docm *.dotx *.dotm|Документы Word";
    pub const KDE_SAVE: &str = "*.docx *.docm|Документ Word";
    pub const EXT: &str = ".docx";
}

#[path = "../../src-tauri/src/files.rs"]
mod files;
#[path = "../../src-tauri/src/resolve.rs"]
mod resolve;
#[path = "../../src-tauri/src/dirs.rs"]
mod dirs;
// Запуск программ из макросов есть только у ENS-Table.
#[cfg(not(any(feature = "text", feature = "slides", feature = "dialog", feature = "pdf")))]
#[path = "../../src-tauri/src/run.rs"]
mod run;
#[path = "../../src-tauri/src/policy.rs"]
mod policy;
#[path = "../../src-tauri/src/history.rs"]
#[allow(dead_code)]
mod history;
mod profile_clean;
#[path = "../../src-tauri/src/recovery.rs"]
#[allow(dead_code)]
mod recovery;

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tiny_http::{Header, Method, Response, Server};

const BROWSERS: &[&str] = &["chromium-browser", "chromium", "yandex-browser-corporate", "yandex-browser", "google-chrome"];

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"))
}

/// Папка «Документы» пользователя (xdg-user-dir DOCUMENTS; иначе ~/Документы или ~/Documents; иначе домашняя).
fn documents_dir() -> PathBuf {
    if let Ok(o) = Command::new("xdg-user-dir").arg("DOCUMENTS").output() {
        let p = PathBuf::from(String::from_utf8_lossy(&o.stdout).trim());
        if o.status.success() && p.is_dir() && p != home() { return p; }
    }
    ["Документы", "Documents"].iter().map(|n| home().join(n)).find(|p| p.is_dir()).unwrap_or_else(home)
}

fn data_dir() -> PathBuf {
    std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".local/share"))
        .join(ident::DIR)
}

/// Где лежит интерфейс: рядом с программой (архив) или в /usr/share (RPM).
fn ui_dir() -> PathBuf {
    if let Some(p) = std::env::var_os("ENS_UI_DIR") {
        return PathBuf::from(p);
    }
    let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)).unwrap_or_default();
    for c in [exe_dir.join("ui"), exe_dir.join(format!("../share/{}/ui", ident::PKG)), PathBuf::from(format!("/usr/share/{}/ui", ident::PKG))] {
        if c.join("index.html").exists() {
            return c;
        }
    }
    exe_dir.join("ui")
}

fn random_token() -> String {
    let mut buf = [0u8; 16];
    let ok = fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut buf)).is_ok();
    if !ok {
        // Нет /dev/urandom: случайные ключи хеш-таблиц стандартной библиотеки.
        use std::hash::{BuildHasher, Hasher};
        for chunk in buf.chunks_mut(8) {
            let mut h = std::collections::hash_map::RandomState::new().build_hasher();
            h.write_u64(now_ms() ^ u64::from(std::process::id()));
            chunk.copy_from_slice(&h.finish().to_le_bytes()[..chunk.len()]);
        }
    }
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

fn find_browser() -> Option<String> {
    if let Ok(b) = std::env::var("ENS_BROWSER") {
        return Some(b);
    }
    let path = std::env::var_os("PATH")?;
    for name in BROWSERS {
        for dir in std::env::split_paths(&path) {
            if dir.join(name).is_file() {
                return Some(name.to_string());
            }
        }
    }
    // Яндекс.Браузер для организаций часто лежит вне PATH.
    ["/opt/yandex/browser-corporate/yandex-browser", "/opt/yandex/browser/yandex-browser"]
        .iter()
        .find(|p| Path::new(p).exists())
        .map(|p| p.to_string())
}

/// Окно программы: браузер в режиме приложения со своим профилем.
fn open_app_window(browser: &str, url: &str) -> std::io::Result<Child> {
    let profile = data_dir().join("browser");
    Command::new(browser)
        .arg(format!("--app={url}"))
        .arg(format!("--user-data-dir={}", profile.display()))
        .arg(format!("--class={}", ident::NAME))
        .arg(format!("--name={}", ident::NAME))
        .args([
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-sync",
            "--disable-extensions",
            "--disable-features=TranslateUI",
            "--password-store=basic",
            "--window-size=1280,820",
            // Дисковый кэш страницы ограничен: интерфейс грузится с локального помощника, большой кэш ни к чему.
            "--disk-cache-size=33554432",
            "--media-cache-size=1048576",
            "--disable-gpu-shader-disk-cache",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
}

fn message(text: &str) {
    eprintln!("{}: {text}", ident::NAME);
    let _ = Command::new("zenity").args(["--error", "--no-wrap", &format!("--title={}", ident::NAME), &format!("--text={text}")]).status();
}

#[derive(PartialEq, Debug)]
enum CloseChoice { Save, Discard, Cancel }

/// Вопрос «Сохранить изменения?» с тремя кнопками: zenity, иначе kdialog. Не удалось спросить — «Отмена»
/// (окно откроется снова, ничего не теряется).
fn close_question(title: &str) -> CloseChoice {
    let text = format!("Сохранить изменения в «{title}»?\n\nЕсли не сохранить, изменения будут потеряны (копия останется в «Копиях на диске»).");
    if let Ok(o) = Command::new("zenity")
        .args(["--question", "--no-wrap", "--ok-label=Сохранить", "--cancel-label=Отмена", "--extra-button=Не сохранять"])
        .arg(format!("--title={}", ident::NAME)).arg(format!("--text={text}"))
        .output()
    {
        if o.status.success() { return CloseChoice::Save; }
        // Дополнительная кнопка: zenity пишет её название в вывод и завершается с кодом 1.
        if String::from_utf8_lossy(&o.stdout).trim() == "Не сохранять" { return CloseChoice::Discard; }
        return CloseChoice::Cancel;
    }
    match Command::new("kdialog")
        .arg(format!("--title={}", ident::NAME))
        .args(["--yes-label", "Сохранить", "--no-label", "Не сохранять", "--cancel-label", "Отмена", "--yesnocancel"])
        .arg(&text)
        .status()
    {
        Ok(st) if st.code() == Some(0) => CloseChoice::Save,
        Ok(st) if st.code() == Some(1) => CloseChoice::Discard,
        _ => CloseChoice::Cancel,
    }
}

/// Окно закрыто с несохранёнными изменениями. «Сохранить» и «Отмена» открывают документ снова из снимка
/// (при «Сохранить» окно сразу сохраняет его); «Не сохранять» кладёт запасную копию в «Копии на диске»
/// и только потом удаляет снимок.
fn ask_on_close(app: &App, id: &str, title: &str) {
    let choice = close_question(title);
    let session = app.recovery.session.clone();
    if choice == CloseChoice::Discard {
        // Нет запасной копии или её не удалось положить в «Копии на диске» — снимок не трогаем:
        // документ предложат восстановить при следующем запуске. Удаляем только то, что сохранено.
        let Ok(bytes) = app.recovery.load_snapshot_xlsx(session, id.to_string()) else { return };
        if app.history.store("discarded", &format!("{title}{}", ident::EXT), &bytes).is_err() { return; }
        let _ = app.recovery.forget(id.to_string());
        return;
    }
    let save = if choice == CloseChoice::Save { "&save=1" } else { "" };
    let query = format!("recover={}/{}&title={}&reopen=1{save}", app.recovery.session, encode(id), encode(title));
    if open_app_window(&app.browser, &app.app_url(&query)).is_err() {
        message("Не удалось снова открыть окно. Документ не потерян: его предложат восстановить при следующем запуске.");
    }
}

/// Путь, предлагаемый в окне «Сохранить как»: имя без папки — в «Документах».
fn save_target(name: &str) -> PathBuf {
    let p = Path::new(name);
    if p.is_absolute() { p.to_path_buf() } else { documents_dir().join(p) }
}

/// Окна выбора файлов: zenity (MATE/GNOME), иначе kdialog (KDE).
fn file_dialog(kind: &str, title: &str, name: &str) -> Result<Option<String>, String> {
    let filters = [ident::ZENITY_FILTER, "--file-filter=Все файлы | *"];
    let mut z = Command::new("zenity");
    z.current_dir(home()).arg("--file-selection").arg(format!("--title={title}"));
    match kind {
        "open" => { z.args(filters); }
        // Только имя файла — окно открывается в «Документах»; полный путь (рядом с исходным файлом) — как есть.
        "save" => { z.args(["--save", "--confirm-overwrite"]).arg(format!("--filename={}", save_target(name).display())).arg(filters[0]); }
        _ => { z.arg("--directory"); }
    }
    let out = match z.output() {
        Ok(o) => o,
        Err(_) => {
            let mut k = Command::new("kdialog");
            k.current_dir(home()).arg(format!("--title={title}"));
            match kind {
                "open" => { k.args(["--getopenfilename", ".", ident::KDE_OPEN]); }
                "save" => { k.args(["--getsavefilename"]).arg(save_target(name)).arg(ident::KDE_SAVE); }
                _ => { k.args(["--getexistingdirectory", "."]); }
            }
            k.output().map_err(|_| "Не найдено окно выбора файлов: установите пакет zenity".to_string())?
        }
    };
    let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
    Ok((out.status.success() && !path.is_empty()).then_some(path))
}

struct App {
    token: String,
    port: u16,
    browser: String,
    recovery: recovery::Recovery,
    history: history::History,
    last_request: AtomicU64,
    /// Открытые вопросы «Сохранить изменения?»: пока они есть, помощник не завершается.
    asking: AtomicU64,
}

impl App {
    fn app_url(&self, query: &str) -> String {
        let sep = if query.is_empty() { "" } else { "&" };
        format!("http://127.0.0.1:{}/index.html?{query}{sep}t={}", self.port, self.token)
    }
}

type Reply = Result<Response<std::io::Cursor<Vec<u8>>>, String>;

fn json_reply(v: Value) -> Reply {
    let mut r = Response::from_data(serde_json::to_vec(&v).unwrap_or_default());
    r.add_header(Header::from_bytes("Content-Type", "application/json").unwrap());
    Ok(r)
}

fn bytes_reply(b: Vec<u8>) -> Reply {
    let mut r = Response::from_data(b);
    r.add_header(Header::from_bytes("Content-Type", "application/octet-stream").unwrap());
    Ok(r)
}

fn arg(v: &Value, name: &str) -> Result<String, String> {
    v.get(name).and_then(Value::as_str).map(str::to_string).ok_or_else(|| format!("нет параметра {name}"))
}

/// Команды — те же, что у настольной версии (см. src/platform.ts).
fn api(app: &Arc<App>, cmd: &str, headers: &[(String, String)], body: Vec<u8>) -> Reply {
    let header = |n: &str| headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(n)).map(|(_, v)| v.clone());
    let j = || -> Value { serde_json::from_slice(&body).unwrap_or(Value::Null) };
    let rec = &app.recovery;
    match cmd {
        "user_name" => json_reply(json!(files::user_name())),
        "read_policy" => json_reply(json!(policy::read_policy())),
        "resolve_path" => json_reply(json!(resolve::resolve_path(arg(&j(), "path")?)?)),
        "list_dir" => json_reply(json!(dirs::list_dir(arg(&j(), "path")?)?)),
        "make_dir" => json_reply(json!(dirs::make_dir(arg(&j(), "path")?)?)),
        #[cfg(not(any(feature = "text", feature = "slides", feature = "dialog", feature = "pdf")))]
        "run_program" => json_reply(json!(run::run_program(arg(&j(), "command")?)?)),
        "open_target" => {
            files::open_target(arg(&j(), "target")?)?;
            json_reply(json!(null))
        }
        "inspect_file" => json_reply(json!(files::inspect_file(arg(&j(), "path")?)?)),
        "read_file" => {
            let p = PathBuf::from(arg(&j(), "path")?);
            bytes_reply(fs::read(&p).map_err(|e| format!("Не удалось открыть «{}»: {e}", p.display()))?)
        }
        "save_file" => {
            let path = files::percent_decode(&header("path").ok_or("нет пути")?)?;
            let expected = header("expected-modified").and_then(|v| v.parse().ok()).unwrap_or(0);
            let force = header("force").as_deref() == Some("1");
            json_reply(json!(files::save_atomic(Path::new(&path), &body, expected, force)?))
        }
        "history_store" => {
            let kind = files::percent_decode(&header("kind").ok_or("нет вида копии")?)?;
            let name = files::percent_decode(&header("name").ok_or("нет имени")?)?;
            json_reply(json!(app.history.store(&kind, &name, &body)?))
        }
        "history_list" => json_reply(json!(app.history.list()?)),
        "recovery_heartbeat" => json_reply(json!(rec.heartbeat()?)),
        "recovery_set_root" => json_reply(json!(rec.set_root(arg(&j(), "path")?)?)),
        "recovery_root" => json_reply(json!(rec.root_text())),
        "recovery_begin" => {
            let v = j();
            let meta = serde_json::from_value(v.get("meta").cloned().unwrap_or_default()).map_err(|e| e.to_string())?;
            json_reply(json!(rec.begin(arg(&v, "id")?, meta)?))
        }
        "recovery_snapshot" => json_reply(json!(rec.snapshot(header("id").ok_or("нет id")?, body)?)),
        "recovery_snapshot_xlsx" => json_reply(json!(rec.snapshot_xlsx(header("id").ok_or("нет id")?, body)?)),
        "recovery_load_snapshot_xlsx" => { let v = j(); bytes_reply(rec.load_snapshot_xlsx(arg(&v, "session")?, arg(&v, "id")?)?) }
        "recovery_append" => json_reply(json!(rec.append(header("id").ok_or("нет id")?, body)?)),
        "recovery_forget" => json_reply(json!(rec.forget(arg(&j(), "id")?)?)),
        "recovery_end_session" => json_reply(json!(rec.end_session()?)),
        "recovery_list" => json_reply(json!(rec.list()?)),
        "recovery_meta" => { let v = j(); json_reply(json!(rec.meta(arg(&v, "session")?, arg(&v, "id")?)?)) }
        "recovery_load_snapshot" => { let v = j(); bytes_reply(rec.load_snapshot(arg(&v, "session")?, arg(&v, "id")?)?) }
        "recovery_load_journal" => { let v = j(); bytes_reply(rec.load_journal(arg(&v, "session")?, arg(&v, "id")?)?) }
        "recovery_discard" => { let v = j(); json_reply(json!(rec.discard(arg(&v, "session")?, arg(&v, "id")?)?)) }
        "pick_open" => json_reply(json!(file_dialog("open", &arg(&j(), "title").unwrap_or_default(), "")?)),
        "pick_save" => { let v = j(); json_reply(json!(file_dialog("save", &arg(&v, "title").unwrap_or_default(), &arg(&v, "name").unwrap_or_default())?)) }
        "pick_folder" => json_reply(json!(file_dialog("folder", &arg(&j(), "title").unwrap_or_default(), "")?)),
        "open_window" => {
            open_app_window(&app.browser, &app.app_url(&arg(&j(), "query").unwrap_or_default())).map_err(|e| e.to_string())?;
            json_reply(json!(null))
        }
        "window_closed" => {
            let v = j();
            let id = arg(&v, "id")?;
            if v.get("clean").and_then(Value::as_bool) == Some(true) {
                // Окно закрыли без несохранённых изменений — временные файлы не нужны.
                let _ = rec.forget(id);
            } else if v.get("ask").and_then(Value::as_bool) == Some(true) {
                // Окно с несохранёнными изменениями закрыто, свежий снимок уже на диске: спрашиваем,
                // как в настольной версии. Отдельный поток — другие окна не ждут, пока открыт вопрос.
                let title = arg(&v, "title").unwrap_or_else(|_| ident::NAME.to_string());
                let app = app.clone();
                app.asking.fetch_add(1, Ordering::SeqCst);
                std::thread::spawn(move || {
                    ask_on_close(&app, &id, &title);
                    app.last_request.store(now_ms(), Ordering::SeqCst);
                    app.asking.fetch_sub(1, Ordering::SeqCst);
                });
            }
            json_reply(json!(null))
        }
        // ENS-Dialog: чтение почты по IMAP (только чтение). Пока запрос идёт, помощник занят только им.
        #[cfg(feature = "dialog")]
        "mail_fetch" => {
            let v = j();
            let account: ens_dialog_mail::Account = serde_json::from_value(v.get("account").cloned().unwrap_or_default()).map_err(|e| format!("неверные настройки учётной записи: {e}"))?;
            let folder = arg(&v, "folder").unwrap_or_else(|_| "INBOX".into());
            let limit = v.get("limit").and_then(Value::as_u64).unwrap_or(50) as usize;
            let days = v.get("days").and_then(Value::as_u64).map(|d| d as u32);
            let status = v.get("status").and_then(Value::as_bool) == Some(true);
            let (folders, mails) = match days {
                Some(d) => ens_dialog_mail::fetch_folder_since(&account, &folder, d, limit, status)?,
                None => ens_dialog_mail::fetch_folder(&account, &folder, limit)?,
            };
            json_reply(json!({ "folders": folders, "mails": mails }))
        }
        #[cfg(feature = "dialog")]
        "mail_save_attachment" => {
            let v = j();
            let account: ens_dialog_mail::Account = serde_json::from_value(v.get("account").cloned().unwrap_or_default()).map_err(|e| format!("неверные настройки учётной записи: {e}"))?;
            let uid = v.get("uid").and_then(Value::as_u64).ok_or("нет uid письма")? as u32;
            let index = v.get("index").and_then(Value::as_u64).ok_or("нет номера вложения")? as usize;
            let overwrite = v.get("overwrite").and_then(Value::as_bool) == Some(true);
            json_reply(json!(ens_dialog_mail::save_attachment(&account, &arg(&v, "folder")?, uid, index, &arg(&v, "path")?, overwrite)?))
        }
        #[cfg(feature = "dialog")]
        "mail_attachment_data" => {
            let v = j();
            let account: ens_dialog_mail::Account = serde_json::from_value(v.get("account").cloned().unwrap_or_default()).map_err(|e| format!("неверные настройки учётной записи: {e}"))?;
            let uid = v.get("uid").and_then(Value::as_u64).ok_or("нет uid письма")? as u32;
            let index = v.get("index").and_then(Value::as_u64).ok_or("нет номера вложения")? as usize;
            json_reply(json!(ens_dialog_mail::attachment_base64(&account, &arg(&v, "folder")?, uid, index)?))
        }
        #[cfg(feature = "dialog")]
        "file_write" => {
            let v = j();
            json_reply(json!(ens_dialog_mail::write_base64(&arg(&v, "path")?, &arg(&v, "data")?)?))
        }
        #[cfg(feature = "dialog")]
        "mail_move" => {
            let v = j();
            let account: ens_dialog_mail::Account = serde_json::from_value(v.get("account").cloned().unwrap_or_default()).map_err(|e| format!("неверные настройки учётной записи: {e}"))?;
            let uid = v.get("uid").and_then(Value::as_u64).map(|u| u as u32);
            json_reply(json!(ens_dialog_mail::move_message(&account, &arg(&v, "from")?, &arg(&v, "to")?, uid, &arg(&v, "messageId")?)?))
        }
        #[cfg(feature = "dialog")]
        "mail_flag" => {
            let v = j();
            let account: ens_dialog_mail::Account = serde_json::from_value(v.get("account").cloned().unwrap_or_default()).map_err(|e| format!("неверные настройки учётной записи: {e}"))?;
            let uid = v.get("uid").and_then(Value::as_u64).ok_or("нет uid письма")? as u32;
            let on = v.get("on").and_then(Value::as_bool).ok_or("не сказано, ставить или снимать пометку")?;
            ens_dialog_mail::set_flag(&account, &arg(&v, "folder")?, uid, &arg(&v, "messageId")?, &arg(&v, "flag")?, on)?;
            json_reply(json!(null))
        }
        #[cfg(feature = "dialog")]
        "mail_new" => {
            let v = j();
            let account: ens_dialog_mail::Account = serde_json::from_value(v.get("account").cloned().unwrap_or_default()).map_err(|e| format!("неверные настройки учётной записи: {e}"))?;
            let num = |k: &str| v.get(k).and_then(Value::as_u64).map(|n| n as u32);
            json_reply(json!(ens_dialog_mail::check_new(&account, num("validity"), num("since"))?))
        }
        #[cfg(feature = "dialog")]
        "carddav_fetch" => {
            let v = j();
            json_reply(json!(ens_dialog_mail::carddav_fetch(&arg(&v, "url")?, &arg(&v, "user")?, &arg(&v, "pass")?)?))
        }
        #[cfg(feature = "dialog")]
        "mail_cache" => {
            let v = j();
            json_reply(ens_dialog_mail::mail_cache(&arg(&v, "account")?, &arg(&v, "op")?, &v.get("args").cloned().unwrap_or_default())?)
        }
        #[cfg(feature = "dialog")]
        "mail_tasks" => {
            let add: Vec<ens_dialog_mail::Change> = serde_json::from_value(j().get("add").cloned().unwrap_or_default()).map_err(|e| format!("неверные записи дел: {e}"))?;
            json_reply(json!(ens_dialog_mail::tasks_log(&add)?))
        }
        #[cfg(feature = "dialog")]
        "eml_read" => json_reply(json!(ens_dialog_mail::read_eml(&arg(&j(), "path")?)?)),
        #[cfg(feature = "dialog")]
        "eml_attachment" => {
            let v = j();
            let index = v.get("index").and_then(Value::as_u64).ok_or("нет номера вложения")? as usize;
            json_reply(json!(ens_dialog_mail::eml_attachment(&arg(&v, "path")?, index)?))
        }
        #[cfg(feature = "dialog")]
        "mail_import" => json_reply(ens_dialog_mail::import_mail(&arg(&j(), "path")?)?),
        #[cfg(feature = "dialog")]
        "mail_raw" => {
            let v = j();
            let account: ens_dialog_mail::Account = serde_json::from_value(v.get("account").cloned().unwrap_or_default()).map_err(|e| format!("неверные настройки учётной записи: {e}"))?;
            let uid = v.get("uid").and_then(Value::as_u64).ok_or("нет uid письма")? as u32;
            json_reply(json!(ens_dialog_mail::raw_base64(&account, &arg(&v, "folder")?, uid)?))
        }
        #[cfg(feature = "dialog")]
        "mail_send" => {
            let v = j();
            let account: ens_dialog_mail::Account = serde_json::from_value(v.get("account").cloned().unwrap_or_default()).map_err(|e| format!("неверные настройки учётной записи: {e}"))?;
            let outgoing: ens_dialog_mail::Outgoing = serde_json::from_value(v.get("outgoing").cloned().unwrap_or_default()).map_err(|e| format!("неверное письмо: {e}"))?;
            let save_copy = v.get("saveCopy").and_then(Value::as_bool) == Some(true);
            json_reply(json!(ens_dialog_mail::send_and_file(&account, &outgoing, save_copy)?))
        }
        #[cfg(feature = "dialog")]
        "mail_secret" => {
            let v = j();
            let account: ens_dialog_mail::Account = serde_json::from_value(v.get("account").cloned().unwrap_or_default()).map_err(|e| format!("неверные настройки учётной записи: {e}"))?;
            let op = v.get("op").and_then(Value::as_str).unwrap_or_default();
            json_reply(json!(ens_dialog_mail::secret(&account, op)?))
        }
        #[cfg(feature = "dialog")]
        "chat_installed" => json_reply(json!(ens_dialog_mail::chat_installed())),
        #[cfg(feature = "dialog")]
        "chat_info" => json_reply(json!(ens_dialog_mail::chat_info())),
        #[cfg(feature = "dialog")]
        "chat_install" => {
            ens_dialog_mail::chat_install(&arg(&j(), "path")?)?;
            json_reply(json!(null))
        }
        #[cfg(feature = "dialog")]
        "chat_remove" => {
            ens_dialog_mail::chat_remove()?;
            json_reply(json!(null))
        }
        "ping" => json_reply(json!(ident::DIR)),
        _ => Err(format!("неизвестная команда {cmd}")),
    }
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "json" => "application/json",
        _ => "application/octet-stream",
    }
}

#[cfg(feature = "dialog")]
fn chat_request(body: &[u8]) -> Reply {
    let v: Value = serde_json::from_slice(body).map_err(|e| format!("неверный запрос: {e}"))?;
    json_reply(ens_dialog_mail::chat_call(v.get("request").unwrap_or(&Value::Null))?)
}

#[cfg(feature = "dialog")]
fn wait_mail(body: &[u8]) -> Reply {
    let v: Value = serde_json::from_slice(body).map_err(|e| format!("неверный запрос: {e}"))?;
    let account: ens_dialog_mail::Account = serde_json::from_value(v.get("account").cloned().unwrap_or_default()).map_err(|e| format!("неверные настройки учётной записи: {e}"))?;
    let num = |k: &str| v.get(k).and_then(Value::as_u64).map(|n| n as u32);
    json_reply(json!(ens_dialog_mail::wait_new(&account, num("validity"), num("since"), v.get("wait").and_then(Value::as_u64).unwrap_or(0))?))
}

fn serve(app: Arc<App>, server: Server, browser_done: Arc<AtomicBool>) {
    let ui = ui_dir();
    let host_ok = format!("127.0.0.1:{}", app.port);
    loop {
        // Окно закрыто и минуту нет запросов — работа окончена.
        if browser_done.load(Ordering::SeqCst) && app.asking.load(Ordering::SeqCst) == 0
            && now_ms() - app.last_request.load(Ordering::SeqCst) > 60_000 {
            break;
        }
        let Ok(Some(mut req)) = server.recv_timeout(Duration::from_secs(2)) else { continue };
        app.last_request.store(now_ms(), Ordering::SeqCst);
        let headers: Vec<(String, String)> =
            req.headers().iter().map(|h| (h.field.as_str().to_string(), h.value.as_str().to_string())).collect();
        let get = |n: &str| headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(n)).map(|(_, v)| v.as_str());
        // Защита от «перепривязки DNS»: только наш адрес.
        if get("Host") != Some(host_ok.as_str()) {
            let _ = req.respond(Response::from_string("forbidden").with_status_code(403));
            continue;
        }
        let url = req.url().to_string();
        let (path, query) = url.split_once('?').unwrap_or((&url, ""));
        // ENS-Dialog: ожидание новых писем длится минуты, а чат ждёт свой сервер; остальные команды идут по одной.
        // Поэтому эти две в отдельных потоках.
        #[cfg(feature = "dialog")]
        if (path == "/api/mail_wait" || path == "/api/chat_call") && *req.method() == Method::Post && get("x-ens-token") == Some(app.token.as_str()) {
            let chat = path == "/api/chat_call";
            let mut body = Vec::new();
            let _ = req.as_reader().read_to_end(&mut body);
            std::thread::spawn(move || {
                let (status, r) = match if chat { chat_request(&body) } else { wait_mail(&body) } {
                    Ok(r) => ("200 OK", r),
                    Err(e) => ("400 Bad Request", Response::from_data(e.into_bytes())),
                };
                let _ = respond_close(req, status, r);
            });
            continue;
        }
        let reply: Reply = if let Some(cmd) = path.strip_prefix("/api/") {
            let token_q = query.split('&').find_map(|kv| kv.strip_prefix("t=")).unwrap_or("");
            if get("x-ens-token") != Some(app.token.as_str()) && token_q != app.token {
                Err("нет доступа".to_string())
            } else if *req.method() != Method::Post {
                Err("ожидался POST".to_string())
            } else {
                let mut body = Vec::new();
                let _ = req.as_reader().read_to_end(&mut body);
                api(&app, cmd, &headers, body)
            }
        } else {
            let rel = if path == "/" { "index.html" } else { path.trim_start_matches('/') };
            if rel.split('/').any(|p| p == ".." || p.is_empty()) {
                Err("нет файла".to_string())
            } else {
                let file = ui.join(rel);
                match fs::read(&file) {
                    Ok(data) => {
                        let mut r = Response::from_data(data);
                        r.add_header(Header::from_bytes("Content-Type", content_type(&file)).unwrap());
                        r.add_header(Header::from_bytes("Cache-Control", "no-store").unwrap());
                        Ok(r)
                    }
                    Err(_) => Err("нет файла".to_string()),
                }
            }
        };
        let (status, r) = match reply {
            Ok(r) => ("200 OK", r),
            Err(e) => ("400 Bad Request", Response::from_data(e.into_bytes())),
        };
        let _ = respond_close(req, status, r);
    }
}

/// Ответ с «Connection: close». В tiny_http 0.12 гонка в пуле потоков: при нескольких одновременных соединениях
/// одно может остаться без потока, пока не закроется другое, — а браузер держит их открытыми, и загрузка окна
/// зависала (шрифт или скрипт не приходил). Закрытое после ответа соединение сразу освобождает поток.
/// Заголовок «Connection» сама библиотека из ответа выбрасывает, поэтому пишем ответ сами.
fn respond_close(req: tiny_http::Request, status: &str, response: Response<std::io::Cursor<Vec<u8>>>) -> std::io::Result<()> {
    use std::io::Write;
    let headers: String = response.headers().iter().map(|h| format!("{}: {}\r\n", h.field.as_str(), h.value.as_str())).collect();
    let mut body = Vec::new();
    response.into_reader().read_to_end(&mut body)?;
    let head_only = *req.method() == Method::Head;
    let mut out = req.into_writer();
    write!(out, "HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n", body.len())?;
    if !head_only {
        out.write_all(&body)?;
    }
    out.flush()
}

/// Сервер на 127.0.0.1. Порт прошлого запуска занимаем снова, если он свободен: `localStorage` окна привязан к адресу вместе с портом,
/// и на новом порту тема, настройки, закреплённые и недавние файлы пропадали бы при каждом запуске. Занят или файла нет: любой свободный.
fn bind_server() -> Result<Server, Box<dyn std::error::Error + Send + Sync>> {
    let last = fs::read_to_string(data_dir().join("port")).ok().and_then(|t| t.trim().parse::<u16>().ok()).filter(|p| *p >= 1024);
    if let Some(port) = last {
        if let Ok(server) = Server::http(format!("127.0.0.1:{port}")) {
            return Ok(server);
        }
    }
    Server::http("127.0.0.1:0")
}

/// Уже запущенный экземпляр: окно для нового файла открывает он.
fn existing_instance() -> Option<(u16, String)> {
    let v: Value = serde_json::from_slice(&fs::read(data_dir().join("instance.json")).ok()?).ok()?;
    let pid = v.get("pid")?.as_u64()?;
    if !Path::new(&format!("/proc/{pid}")).exists() {
        return None;
    }
    Some((v.get("port")?.as_u64()? as u16, v.get("token")?.as_str()?.to_string()))
}

fn main() {
    let file = std::env::args().skip(1).map(PathBuf::from).find(|p| p.is_file());
    let open_query = file
        .as_ref()
        .and_then(|p| fs::canonicalize(p).ok())
        .map(|p| format!("open={}", encode(&p.display().to_string())))
        .unwrap_or_default();
    let Some(browser) = find_browser() else {
        message(&format!("Не найден браузер Chromium или Яндекс.Браузер — {} открывает окно с его помощью. Попросите администратора установить пакет chromium.", ident::NAME));
        std::process::exit(2);
    };
    if let Some((port, token)) = existing_instance() {
        let sep = if open_query.is_empty() { "" } else { "&" };
        let url = format!("http://127.0.0.1:{port}/index.html?{open_query}{sep}t={token}");
        if open_app_window(&browser, &url).is_ok() {
            return;
        }
    }
    let _ = fs::create_dir_all(data_dir());
    let server = match bind_server() {
        Ok(s) => s,
        Err(e) => {
            message(&format!("Не удалось запустить {}: {e}", ident::NAME));
            std::process::exit(1);
        }
    };
    let port = server.server_addr().to_ip().map(|a| a.port()).unwrap_or(0);
    let _ = fs::write(data_dir().join("port"), port.to_string());
    let app = Arc::new(App {
        token: random_token(),
        port,
        browser: browser.clone(),
        recovery: recovery::Recovery::new(data_dir().join("recovery")),
        history: history::History::new(data_dir().join("history")),
        last_request: AtomicU64::new(now_ms()),
        asking: AtomicU64::new(0),
    });
    let instance = json!({ "pid": std::process::id(), "port": port, "token": app.token });
    let _ = fs::write(data_dir().join("instance.json"), instance.to_string());

    // Кэши прошлых запусков (до ограничения размера они разрастались до сотен МБ) стираем до открытия окна.
    let _ = profile_clean::clean_cache(&data_dir().join("browser"));
    let browser_done = Arc::new(AtomicBool::new(false));
    match open_app_window(&browser, &app.app_url(&open_query)) {
        Ok(mut child) => {
            let done = browser_done.clone();
            std::thread::spawn(move || {
                let _ = child.wait();
                done.store(true, Ordering::SeqCst);
            });
        }
        Err(e) => {
            message(&format!("Не удалось открыть окно ({browser}): {e}"));
            std::process::exit(1);
        }
    }
    serve(app.clone(), server, browser_done);
    let _ = profile_clean::clean_cache(&data_dir().join("browser")); // кэш при выходе, если окно закрыто
    let _ = app.recovery.end_session();
    let _ = fs::remove_file(data_dir().join("instance.json"));
}

/// Кодирование пути для адреса (кириллица, пробелы).
fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}
