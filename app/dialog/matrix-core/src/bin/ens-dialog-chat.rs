// SPDX-License-Identifier: AGPL-3.0-or-later
//! Модуль чата ENS-Dialog: отдельная программа, ставится по желанию (ADR-038). Почта без неё работает как раньше.
//! Запуск: `ens-dialog-chat <папка данных>`. Обмен строками JSON через stdin и stdout:
//! запрос `{"id":1,"cmd":"rooms"}`, ответ `{"id":1,"ok":true,"result":…}` или `{"id":1,"ok":false,"error":"…"}`.
//! Команды: status, login {url,user,password}, rooms, history {room,limit}, send {room,text}, sendfile {room,path},
//! savefile {room,event,path},
//! create {name,invite}, join {room}, logout. Конец stdin завершает модуль.

use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};

use ens_dialog_matrix::Chat;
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
        let chat = Chat::restore(&saved.url, saved.session, &store, &saved.key).await?;
        // Чтобы комнаты были известны и отправка работала сразу. Без связи с сервером покажет ошибку сама команда.
        let _ = chat.sync().await;
        self.chat = Some((chat, store));
        Ok(())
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
                if self.chat.is_some() {
                    return Err("вход уже выполнен, сначала выйдите".into());
                }
                let (url, key) = (text(v, "url")?, random_key()?);
                // Каждый вход в новую папку: прежние ключи шифрования не затираются.
                let name = format!("store-{}", &key[..8]);
                let store = self.dir.join(&name);
                let chat = Chat::login(url, text(v, "user")?, text(v, "password")?, &store, &key).await?;
                let session = chat.session().ok_or("сервер не выдал сеанс")?;
                let saved = serde_json::to_string(&Saved { url: url.into(), key, store: name, session }).map_err(|e| e.to_string())?;
                let remembered = vault::set(&self.dir, &saved);
                self.chat = Some((chat, store));
                Ok(json!({ "remembered": remembered }))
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

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), String> {
    let dir = std::env::args().nth(1).ok_or("укажите папку данных чата")?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut state = State { dir: Path::new(&dir).canonicalize().map_err(|e| e.to_string())?, chat: None };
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
