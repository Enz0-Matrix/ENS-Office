// SPDX-License-Identifier: AGPL-3.0-or-later
//! Модуль чата ENS-Dialog: отдельная программа, ставится по желанию (ADR-038). Почта без неё работает как раньше.
//! Запуск: `ens-dialog-chat <папка данных>`. Обмен строками JSON через stdin и stdout:
//! запрос `{"id":1,"cmd":"rooms"}`, ответ `{"id":1,"ok":true,"result":…}` или `{"id":1,"ok":false,"error":"…"}`.
//! Команды: status, login {url,user,password,ca?}, sso_start {url,user?,ca?}, sso_wait, sso_cancel, signup_info {url,user?,ca?}, register {url,user,password,token?,ca?}, rooms, history {room,limit}, send {room,text}, sendfile {room,path},
//! savefile {room,event,path},
//! create {name,invite}, join {room}, direct {user}, invite {room,user}, leave {room}, read {room,event}, keys, key_create, key_recover {key}, verify_start, verify_poll, verify_confirm, verify_cancel, logout. Конец stdin завершает модуль.

use std::io::{BufRead, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use ens_dialog_matrix::{server_of, Chat, Entry};
use matrix_sdk::authentication::matrix::MatrixSession;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// То, что нужно для продолжения сеанса. Целиком секрет: хранится только в ключнице.
#[derive(Serialize, Deserialize)]
struct Saved {
    url: String,
    key: String,
    store: String,
    session: MatrixSession,
    /// Файл корневого сертификата организации, если выбирали.
    #[serde(default)]
    ca: Option<String>,
}

/// Начатый вход через браузер: ждём, пока тот вернётся на этот компьютер.
struct Sso {
    entry: Entry,
    listener: TcpListener,
    /// Случайный путь: чужой программе не подсунуть нам свой ключ входа.
    secret: String,
    key: String,
    store: PathBuf,
    ca: Option<String>,
    until: Instant,
}

/// Открыть адрес в обычном браузере пользователя.
fn browse(url: &str) {
    if std::env::var_os("ENS_CHAT_NO_BROWSER").is_some() || !(url.starts_with("https://") || url.starts_with("http://")) {
        return;
    }
    let mut command = if cfg!(windows) {
        let mut c = std::process::Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    } else {
        std::process::Command::new("xdg-open")
    };
    let null = std::process::Stdio::null;
    // Не открылось: адрес всё равно показан в окне.
    let _ = command.arg(url).stdin(null()).stdout(null()).stderr(null()).spawn();
}

/// Ответить одному обращению браузера; ключ входа, если это наш возврат.
fn receive(listener: &TcpListener, secret: &str) -> Option<String> {
    while let Ok((mut stream, _)) = listener.accept() {
        stream.set_nonblocking(false).ok();
        stream.set_read_timeout(Some(Duration::from_secs(2))).ok();
        let mut buf = [0u8; 8192];
        let n = stream.read(&mut buf).unwrap_or(0);
        let line = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or("").to_string();
        let token = line
            .split_whitespace()
            .nth(1)
            .and_then(|p| p.strip_prefix(&format!("/{secret}?")))
            .and_then(|q| q.split('&').find_map(|kv| kv.strip_prefix("loginToken=")))
            .filter(|t| !t.is_empty())
            .map(decode);
        let (status, text) = if token.is_some() { ("200 OK", "Вход выполнен. Закройте эту страницу и вернитесь в ENS-Dialog.") } else { ("404 Not Found", "Нет такой страницы.") };
        let page = format!("<!doctype html><meta charset=\"utf-8\"><title>ENS-Dialog</title><p>{text}</p>");
        let _ = write!(stream, "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
        if token.is_some() {
            return token;
        }
    }
    None
}

/// `%XX` из адреса.
fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%' && i + 2 < b.len()).then(|| std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
        match hex {
            Some(x) => {
                out.push(x);
                i += 3;
            }
            None => {
                out.push(b[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(any(target_os = "linux", windows))]
mod vault {
    fn entry(dir: &std::path::Path) -> Result<keyring::Entry, keyring::Error> {
        keyring::Entry::new("ENS-Dialog-chat", &dir.to_string_lossy())
    }
    pub fn get(dir: &std::path::Path) -> Option<String> {
        entry(dir).and_then(|e| e.get_password()).ok()
    }
    /// false: ключницы нет, сеанс проживёт только до выхода из модуля.
    pub fn set(dir: &std::path::Path, value: &str) -> bool {
        entry(dir).and_then(|e| e.set_password(value)).is_ok()
    }
    pub fn delete(dir: &std::path::Path) {
        let _ = entry(dir).and_then(|e| e.delete_credential());
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
mod vault {
    pub fn get(_dir: &std::path::Path) -> Option<String> {
        None
    }
    pub fn set(_dir: &std::path::Path, _value: &str) -> bool {
        false
    }
    pub fn delete(_dir: &std::path::Path) {}
}

struct State {
    dir: PathBuf,
    chat: Option<(Chat, PathBuf)>,
    sso: Option<Sso>,
}

fn text<'a>(v: &'a Value, name: &str) -> Result<&'a str, String> {
    v.get(name).and_then(Value::as_str).ok_or_else(|| format!("не задано поле {name}"))
}

fn random_key() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| format!("нет случайных чисел: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

impl State {
    /// Продолжить сохранённый сеанс, если он есть.
    async fn resume(&mut self) -> Result<(), String> {
        if self.chat.is_some() {
            return Ok(());
        }
        let Some(saved) = vault::get(&self.dir).and_then(|s| serde_json::from_str::<Saved>(&s).ok()) else { return Ok(()) };
        let store = self.dir.join(&saved.store);
        let chat = Chat::restore_with(&saved.url, saved.ca.as_deref().map(Path::new), saved.session, &store, &saved.key).await?;
        // Чтобы комнаты были известны и отправка работала сразу. Без связи с сервером покажет ошибку сама команда.
        let _ = chat.sync().await;
        self.chat = Some((chat, store));
        Ok(())
    }

    fn must_be_out(&self) -> Result<(), String> {
        if self.chat.is_some() {
            return Err("вход уже выполнен, сначала выйдите".into());
        }
        Ok(())
    }

    /// Ключ и новая папка: прежние ключи шифрования не затираются.
    fn fresh(&self) -> Result<(String, PathBuf), String> {
        let key = random_key()?;
        let store = self.dir.join(format!("store-{}", &random_key()?[..8]));
        Ok((key, store))
    }

    /// Вход удался: сеанс в ключницу.
    fn keep(&mut self, chat: Chat, key: String, store: PathBuf, ca: Option<String>) -> Result<Value, String> {
        let session = chat.session().ok_or("сервер не выдал сеанс")?;
        let url = chat.url();
        let name = store.file_name().and_then(|n| n.to_str()).ok_or("неверная папка чата")?.to_string();
        let saved = serde_json::to_string(&Saved { url, key, store: name, session, ca }).map_err(|e| e.to_string())?;
        let remembered = vault::set(&self.dir, &saved);
        self.chat = Some((chat, store));
        Ok(json!({ "remembered": remembered }))
    }

    fn drop_sso(&mut self) {
        if let Some(sso) = self.sso.take() {
            drop(sso.entry);
            let _ = std::fs::remove_dir_all(sso.store);
        }
    }

    fn chat(&self) -> Result<&Chat, String> {
        self.chat.as_ref().map(|(c, _)| c).ok_or_else(|| "сначала войдите в чат".into())
    }

    async fn run(&mut self, v: &Value) -> Result<Value, String> {
        let cmd = text(v, "cmd")?;
        self.resume().await?;
        match cmd {
            "status" => Ok(json!({ "version": env!("CARGO_PKG_VERSION"), "signedIn": self.chat.is_some() })),
            "login" => {
                self.must_be_out()?;
                let user = text(v, "user")?;
                let server = server_of(v.get("url").and_then(Value::as_str).unwrap_or(""), user)?;
                let ca = v.get("ca").and_then(Value::as_str).filter(|s| !s.is_empty());
                let (key, store) = self.fresh()?;
                let done = async {
                    let entry = Entry::open(&server, ca.map(Path::new), &store, &key).await?;
                    entry.password(user, text(v, "password")?).await
                }
                .await;
                match done {
                    Ok(chat) => self.keep(chat, key, store, ca.map(String::from)),
                    Err(e) => {
                        let _ = std::fs::remove_dir_all(&store);
                        Err(e)
                    }
                }
            }
            "signup_info" => {
                self.must_be_out()?;
                let server = server_of(v.get("url").and_then(Value::as_str).unwrap_or(""), v.get("user").and_then(Value::as_str).unwrap_or(""))?;
                let ca = v.get("ca").and_then(Value::as_str).filter(|s| !s.is_empty());
                let (key, store) = self.fresh()?;
                let info = async { Entry::open(&server, ca.map(Path::new), &store, &key).await?.signup_info().await }.await;
                let _ = std::fs::remove_dir_all(&store);
                Ok(json!(info?))
            }
            "register" => {
                self.must_be_out()?;
                let user = text(v, "user")?;
                let server = server_of(v.get("url").and_then(Value::as_str).unwrap_or(""), user)?;
                let ca = v.get("ca").and_then(Value::as_str).filter(|s| !s.is_empty());
                let (key, store) = self.fresh()?;
                let done = async {
                    let entry = Entry::open(&server, ca.map(Path::new), &store, &key).await?;
                    entry.register(user, text(v, "password")?, v.get("token").and_then(Value::as_str).unwrap_or("").trim()).await
                }
                .await;
                match done {
                    Ok(chat) => self.keep(chat, key, store, ca.map(String::from)),
                    Err(e) => {
                        let _ = std::fs::remove_dir_all(&store);
                        Err(e)
                    }
                }
            }
            "sso_start" => {
                self.must_be_out()?;
                self.drop_sso();
                let server = server_of(v.get("url").and_then(Value::as_str).unwrap_or(""), v.get("user").and_then(Value::as_str).unwrap_or(""))?;
                let ca = v.get("ca").and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from);
                let (key, store) = self.fresh()?;
                let listener = TcpListener::bind("127.0.0.1:0").and_then(|l| l.set_nonblocking(true).map(|()| l)).map_err(|e| format!("не удалось принять ответ браузера: {e}"))?;
                let port = listener.local_addr().map_err(|e| e.to_string())?.port();
                let secret = random_key()?;
                let started = async {
                    let entry = Entry::open(&server, ca.as_deref().map(Path::new), &store, &key).await?;
                    let page = entry.sso_url(&format!("http://127.0.0.1:{port}/{secret}")).await?;
                    Ok::<_, String>((entry, page))
                }
                .await;
                match started {
                    Ok((entry, page)) => {
                        browse(&page);
                        self.sso = Some(Sso { entry, listener, secret, key, store, ca, until: Instant::now() + Duration::from_secs(600) });
                        Ok(json!({ "url": page }))
                    }
                    Err(e) => {
                        let _ = std::fs::remove_dir_all(&store);
                        Err(e)
                    }
                }
            }
            "sso_wait" => {
                let sso = self.sso.as_ref().ok_or("вход через браузер не начат")?;
                let Some(token) = receive(&sso.listener, &sso.secret) else {
                    if Instant::now() > sso.until {
                        self.drop_sso();
                        return Err("вход через браузер не завершён за 10 минут".into());
                    }
                    return Ok(json!({ "pending": true }));
                };
                let sso = self.sso.take().ok_or("вход через браузер не начат")?;
                match sso.entry.token(&token).await {
                    Ok(chat) => self.keep(chat, sso.key, sso.store, sso.ca),
                    Err(e) => {
                        drop(sso.entry);
                        let _ = std::fs::remove_dir_all(&sso.store);
                        Err(e)
                    }
                }
            }
            "sso_cancel" => {
                self.drop_sso();
                Ok(Value::Null)
            }
            "rooms" => {
                let chat = self.chat()?;
                chat.sync().await?;
                Ok(json!(chat.rooms().await?))
            }
            "history" => {
                let limit = v.get("limit").and_then(Value::as_u64).unwrap_or(50).min(500) as u32;
                let chat = self.chat()?;
                chat.sync().await?;
                Ok(json!(chat.history(text(v, "room")?, limit).await?))
            }
            "send" => Ok(json!(self.chat()?.send(text(v, "room")?, text(v, "text")?).await?)),
            "sendfile" => Ok(json!(self.chat()?.send_file(text(v, "room")?, Path::new(text(v, "path")?)).await?)),
            "savefile" => {
                self.chat()?.save_file(text(v, "room")?, text(v, "event")?, Path::new(text(v, "path")?)).await?;
                Ok(Value::Null)
            }
            "create" => {
                let invite: Vec<&str> = v.get("invite").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
                Ok(json!(self.chat()?.create_room(text(v, "name")?, &invite).await?))
            }
            "join" => {
                self.chat()?.join(text(v, "room")?).await?;
                Ok(Value::Null)
            }
            "direct" => Ok(json!(self.chat()?.direct(text(v, "user")?).await?)),
            "invite" => {
                self.chat()?.invite(text(v, "room")?, text(v, "user")?).await?;
                Ok(Value::Null)
            }
            "leave" => {
                self.chat()?.leave(text(v, "room")?).await?;
                Ok(Value::Null)
            }
            "read" => {
                self.chat()?.read(text(v, "room")?, text(v, "event")?).await?;
                Ok(Value::Null)
            }
            "keys" => Ok(json!(self.chat()?.keys().await?)),
            "key_create" => Ok(json!({ "key": self.chat()?.create_recovery_key().await? })),
            "key_recover" => {
                self.chat()?.recover(text(v, "key")?).await?;
                Ok(Value::Null)
            }
            "verify_start" => {
                self.chat()?.verify_start().await?;
                Ok(Value::Null)
            }
            "verify_poll" => Ok(json!(self.chat()?.verify_poll().await?)),
            "verify_confirm" => {
                self.chat()?.verify_confirm().await?;
                Ok(Value::Null)
            }
            "verify_cancel" => {
                self.chat()?.verify_cancel().await?;
                Ok(Value::Null)
            }
            "logout" => {
                // Сначала сервер отзывает токен; при сбое сеанс и ключи остаются на месте.
                self.chat()?.logout().await?;
                vault::delete(&self.dir);
                if let Some((chat, store)) = self.chat.take() {
                    drop(chat);
                    let _ = std::fs::remove_dir_all(store);
                }
                Ok(Value::Null)
            }
            _ => Err(format!("неизвестная команда {cmd}")),
        }
    }
}

// Два потока: копирование ключей на сервер идёт, пока модуль ждёт следующий запрос.
#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() -> Result<(), String> {
    let dir = std::env::args().nth(1).ok_or("укажите папку данных чата")?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut state = State { dir: Path::new(&dir).canonicalize().map_err(|e| e.to_string())?, chat: None, sso: None };
    let mut out = std::io::stdout();
    for line in std::io::stdin().lock().lines() {
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let v: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
        let id = v.get("id").cloned().unwrap_or(Value::Null);
        let reply = match state.run(&v).await {
            Ok(result) => json!({ "id": id, "ok": true, "result": result }),
            Err(error) => json!({ "id": id, "ok": false, "error": error }),
        };
        writeln!(out, "{reply}").and_then(|()| out.flush()).map_err(|e| e.to_string())?;
    }
    Ok(())
}
