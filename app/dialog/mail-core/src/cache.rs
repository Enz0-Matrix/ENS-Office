// SPDX-License-Identifier: AGPL-3.0-or-later
//! Копия писем на этом компьютере (ADR-037): чтение без сети и поиск по всему, что уже загружалось.
//! Сервер остаётся источником правды: это только кэш, его можно удалить и загрузить заново.
//! SQLite с FTS5; по файлу на учётную запись; в Linux файл доступен только владельцу.

use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};
use serde_json::{json, Value};

use crate::{Folder, Mail};

/// Нижний регистр и «е» вместо «ё»: и в указателе, и в запросе.
fn norm(s: &str) -> String {
    s.to_lowercase().replace('ё', "е")
}

fn base() -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("ENS_DIALOG_CACHE") {
        return Ok(dir.into());
    }
    let var = |n: &str| std::env::var_os(n).filter(|v| !v.is_empty()).map(PathBuf::from);
    let base = if cfg!(windows) { var("LOCALAPPDATA") } else { var("XDG_DATA_HOME").or_else(|| var("HOME").map(|h| h.join(".local/share"))) };
    Ok(base.ok_or("не найдена папка данных пользователя")?.join("ens-office").join("dialog-cache"))
}

/// Имя файла по учётной записи (FNV-1a: без лишних зависимостей и без адреса в имени файла).
fn file(account: &str) -> Result<PathBuf, String> {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in account.to_lowercase().bytes() {
        h = (h ^ u64::from(b)).wrapping_mul(0x100_0000_01b3);
    }
    Ok(base()?.join(format!("{h:016x}.db")))
}

fn fail(e: rusqlite::Error) -> String {
    format!("копия писем на этом компьютере недоступна: {e}")
}

fn open(path: &Path) -> Result<Connection, String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("не удалось создать папку копии писем: {e}"))?;
    }
    let db = Connection::open(path).map_err(fail)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    db.busy_timeout(std::time::Duration::from_secs(5)).map_err(fail)?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS mail(rowid INTEGER PRIMARY KEY, folder TEXT NOT NULL, id TEXT NOT NULL, date INTEGER NOT NULL, data TEXT NOT NULL, UNIQUE(folder, id));
         CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(body, tokenize = 'unicode61 remove_diacritics 2');",
    )
    .map_err(fail)?;
    Ok(db)
}

fn delete(db: &Connection, folder: &str, id: &str) -> rusqlite::Result<()> {
    db.execute("DELETE FROM words WHERE rowid IN (SELECT rowid FROM mail WHERE folder = ?1 AND id = ?2)", params![folder, id])?;
    db.execute("DELETE FROM mail WHERE folder = ?1 AND id = ?2", params![folder, id])?;
    Ok(())
}

fn words(m: &Mail) -> String {
    let mut parts = vec![m.subject.clone(), m.from.name.clone(), m.from.addr.clone(), m.text.clone()];
    parts.extend(m.to.iter().flat_map(|a| [a.name.clone(), a.addr.clone()]));
    parts.extend(m.attachments.iter().map(|a| a.name.clone()));
    norm(&parts.join("\n"))
}

/// Запомнить письма папки. `since`: если загружены все письма не старше этого времени (мс), то
/// сохранённые за это время и не пришедшие с сервера удалены или перенесены там: убираем и здесь.
fn put(db: &mut Connection, folder: &str, mails: &[Mail], since: Option<i64>) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    if let Some(since) = since {
        let keep: std::collections::HashSet<&str> = mails.iter().map(|m| m.id.as_str()).collect();
        let old: Vec<String> = tx
            .prepare("SELECT id FROM mail WHERE folder = ?1 AND date >= ?2")?
            .query_map(params![folder, since], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        for id in old.iter().filter(|id| !keep.contains(id.as_str())) {
            delete(&tx, folder, id)?;
        }
    }
    for m in mails {
        let Ok(data) = serde_json::to_string(m) else { continue };
        delete(&tx, folder, &m.id)?;
        tx.execute("INSERT INTO mail(folder, id, date, data) VALUES (?1, ?2, ?3, ?4)", params![folder, m.id, m.date, data])?;
        tx.execute("INSERT INTO words(rowid, body) VALUES (last_insert_rowid(), ?1)", params![words(m)])?;
    }
    tx.commit()
}

fn rows(db: &Connection, sql: &str, args: impl rusqlite::Params) -> rusqlite::Result<Vec<Value>> {
    let mut st = db.prepare(sql)?;
    let got = st.query_map(args, |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    let mut out = Vec::new();
    for row in got {
        let (folder, data) = row?;
        if let Ok(mut v) = serde_json::from_str::<Value>(&data) {
            v["folder"] = Value::String(folder);
            out.push(v);
        }
    }
    Ok(out)
}

/// Запрос FTS5: все слова, каждое как начало слова («отчет» найдёт «отчетом»). Кавычки защищают от операторов.
fn fts_query(text: &str) -> Option<String> {
    let words: Vec<String> = norm(text).split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(|w| format!("\"{w}\"*")).collect();
    (!words.is_empty()).then(|| words.join(" "))
}

/// Единая команда для оболочек: `op` это put, load, search, remove или forget.
pub fn mail_cache(account: &str, op: &str, args: &Value) -> Result<Value, String> {
    let path = file(account)?;
    if op == "forget" {
        return match std::fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("копия писем не удалена: {e}")),
            _ => Ok(Value::Null),
        };
    }
    let mut db = open(&path)?;
    let text = |n: &str| args.get(n).and_then(Value::as_str).unwrap_or_default();
    let limit = args.get("limit").and_then(Value::as_i64).unwrap_or(1000).clamp(1, 5000);
    match op {
        "put" => {
            if let Some(folders) = args.get("folders").filter(|f| f.as_array().is_some_and(|a| !a.is_empty())) {
                db.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('folders', ?1)", params![folders.to_string()]).map_err(fail)?;
            }
            let mails: Vec<Mail> = serde_json::from_value(args.get("mails").cloned().unwrap_or_default()).map_err(|e| format!("неверные письма: {e}"))?;
            put(&mut db, text("folder"), &mails, args.get("since").and_then(Value::as_i64)).map_err(fail)?;
            Ok(Value::Null)
        }
        "load" => {
            let folders: Vec<Folder> = db
                .query_row("SELECT value FROM meta WHERE key = 'folders'", [], |r| r.get::<_, String>(0))
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            let mails = rows(&db, "SELECT folder, data FROM mail WHERE folder = ?1 ORDER BY date DESC LIMIT ?2", params![text("folder"), limit]).map_err(fail)?;
            Ok(json!({ "folders": folders, "mails": mails }))
        }
        "search" => {
            let Some(query) = fts_query(text("query")) else { return Ok(json!([])) };
            let found = rows(&db, "SELECT m.folder, m.data FROM words JOIN mail m ON m.rowid = words.rowid WHERE words MATCH ?1 ORDER BY m.date DESC LIMIT ?2", params![query, limit]).map_err(fail)?;
            Ok(Value::Array(found))
        }
        "remove" => {
            delete(&db, text("folder"), text("id")).map_err(fail)?;
            Ok(Value::Null)
        }
        _ => Err("неизвестное действие с копией писем".into()),
    }
}
