// SPDX-License-Identifier: AGPL-3.0-or-later
//! Копия писем на этом компьютере (ADR-037): чтение без сети и поиск по всему, что уже загружалось.
//! Сервер остаётся источником правды: это только кэш, его можно удалить и загрузить заново.
//!
//! - Весь файл зашифрован SQLCipher; ключ случайный и лежит только в системной ключнице. Нет ключницы, нет копии.
//! - Рассчитано на годы почты (проверяется `examples/cache-bench.rs`): номер строки содержит дату письма, поэтому
//!   последние письма и поиск отдаются без сортировки; тела сжаты и лежат отдельно; указатель поиска
//!   не хранит тексты; неизменившиеся письма не переписываются; соединение открывается один раз.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{params, Connection, OptionalExtension};
use rust_stemmers::{Algorithm, Stemmer};
use serde_json::{json, Map, Value};

use crate::{Folder, Mail};

/// Версия схемы. Другая версия: копия строится заново (это кэш).
const SCHEMA: i64 = 1;
/// «Учётная запись» архива импортированной почты. Это не кэш: его нельзя строить заново и удалять без спроса.
pub const ARCHIVE: &str = "import@local:0";
/// Младшие биты номера строки различают письма одной секунды.
const SEQ: i64 = 1 << 20;
/// Поля письма, которые нужны только при показе: лежат сжатыми в отдельной таблице.
const BODY: [&str; 3] = ["text", "html", "headers"];

static OPEN: Mutex<Option<HashMap<PathBuf, Connection>>> = Mutex::new(None);

pub(crate) fn base() -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("ENS_DIALOG_CACHE") {
        return Ok(dir.into());
    }
    let var = |n: &str| std::env::var_os(n).filter(|v| !v.is_empty()).map(PathBuf::from);
    let base = if cfg!(windows) { var("LOCALAPPDATA") } else { var("XDG_DATA_HOME").or_else(|| var("HOME").map(|h| h.join(".local/share"))) };
    Ok(base.ok_or("не найдена папка данных пользователя")?.join("ens-office").join("dialog-cache"))
}

/// FNV-1a: для имени файла и для сравнения тел (не для защиты).
pub(crate) fn sum(parts: &[&[u8]]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for part in parts {
        for b in part.iter().chain(&[0]) {
            h = (h ^ u64::from(*b)).wrapping_mul(0x100_0000_01b3);
        }
    }
    h
}

fn sum_of(head: &str) -> Option<u64> {
    serde_json::from_str::<Value>(head).ok()?.get("_sum")?.as_u64()
}

/// Имя файла по учётной записи (FNV-1a: без лишних зависимостей и без адреса в имени файла).
fn file(account: &str) -> Result<PathBuf, String> {
    Ok(base()?.join(format!("{:016x}.db", sum(&[account.to_lowercase().as_bytes()]))))
}

fn fail(e: rusqlite::Error) -> String {
    format!("копия писем на этом компьютере недоступна: {e}")
}

#[cfg(any(target_os = "linux", windows))]
fn entry(path: &Path) -> Result<keyring::Entry, keyring::Error> {
    keyring::Entry::new("ENS-Dialog-cache", &path.file_name().unwrap_or_default().to_string_lossy())
}

/// Ключ копии из системной ключницы; при первом обращении создаётся. Нет ключницы: копия не ведётся.
pub(crate) fn key(path: &Path) -> Result<String, String> {
    // Для проверок и замеров: только вместе со своей папкой копии.
    if let (Ok(k), true) = (std::env::var("ENS_DIALOG_CACHE_KEY"), std::env::var_os("ENS_DIALOG_CACHE").is_some()) {
        return Ok(k);
    }
    #[cfg(any(target_os = "linux", windows))]
    {
        let none = |e: keyring::Error| format!("копия писем выключена: нет системной ключницы для ключа шифрования ({e})");
        let entry = entry(path).map_err(none)?;
        match entry.get_password() {
            Ok(k) => Ok(k),
            Err(keyring::Error::NoEntry) => {
                let mut bytes = [0u8; 32];
                getrandom::fill(&mut bytes).map_err(|e| format!("нет случайных чисел: {e}"))?;
                let k: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
                entry.set_password(&k).map_err(none)?;
                Ok(k)
            }
            Err(e) => Err(none(e)),
        }
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    {
        let _ = path;
        Err("копия писем на этой системе пока не поддерживается".into())
    }
}

fn remove_files(path: &Path) -> Result<(), String> {
    for suffix in ["", "-wal", "-shm"] {
        let mut p = path.as_os_str().to_owned();
        p.push(suffix);
        match std::fs::remove_file(PathBuf::from(p)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(format!("копия писем не удалена: {e}")),
            _ => {}
        }
    }
    Ok(())
}

/// Открыть с ключом. `None`: файл есть, но этим ключом не читается или другой схемы: его надо построить заново.
fn try_open(path: &Path, key: &str) -> rusqlite::Result<Option<Connection>> {
    let db = Connection::open(path)?;
    // Неверный ключ здесь обычное дело (старая копия): библиотеке незачем писать об этом в stderr.
    db.execute_batch("PRAGMA cipher_log_level = NONE;")?;
    db.pragma_update(None, "key", format!("x'{key}'"))?;
    let version: i64 = match db.query_row("PRAGMA user_version", [], |r| r.get(0)) {
        Ok(v) => v,
        Err(rusqlite::Error::SqliteFailure(e, _)) if e.code == rusqlite::ErrorCode::NotADatabase => return Ok(None),
        Err(e) => return Err(e),
    };
    let tables: i64 = db.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get(0))?;
    if tables > 0 && version != SCHEMA {
        return Ok(None);
    }
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    if tables == 0 {
        db.execute_batch("PRAGMA auto_vacuum = INCREMENTAL;")?;
    }
    db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000;")?;
    if tables == 0 {
        db.execute_batch(&format!(
            "BEGIN;
             CREATE TABLE folder(id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE);
             CREATE TABLE msg(rowid INTEGER PRIMARY KEY, folder INTEGER NOT NULL, id TEXT NOT NULL, head TEXT NOT NULL);
             CREATE UNIQUE INDEX msg_id ON msg(folder, id);
             CREATE INDEX msg_folder ON msg(folder);
             CREATE TABLE body(rowid INTEGER PRIMARY KEY, data BLOB NOT NULL);
             CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE VIRTUAL TABLE words USING fts5(t, content = '', contentless_delete = 1, detail = none, prefix = '2 3 4');
             PRAGMA user_version = {SCHEMA};
             COMMIT;"
        ))?;
    }
    db.execute_batch("CREATE TABLE IF NOT EXISTS raw(rowid INTEGER PRIMARY KEY, data BLOB NOT NULL);")?;
    Ok(Some(db))
}

fn open(path: &Path, keep: bool) -> Result<Connection, String> {
    let key = key(path)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("не удалось создать папку копии писем: {e}"))?;
    }
    let db = match try_open(path, &key).map_err(fail)? {
        Some(db) => db,
        None => {
            // Архив не выбрасываем: откладываем в сторону, чтобы его можно было восстановить.
            if keep {
                std::fs::rename(path, path.with_extension("db.old")).map_err(|e| format!("архив не открывается и не переименовывается: {e}"))?;
            }
            remove_files(path)?;
            try_open(path, &key).map_err(fail)?.ok_or("копия писем не создаётся")?
        }
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(db)
}

/// Слова для указателя и запроса: нижний регистр, «ё» равно «е», у русских слов только основа,
/// поэтому «договоры» находит «договор» и наоборот.
fn terms<'a>(text: &str, stemmer: &Stemmer, seen: &'a mut HashMap<String, String>) -> Vec<&'a str> {
    let low = text.to_lowercase().replace('ё', "е");
    let words: Vec<&str> = low.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    for w in &words {
        if !seen.contains_key(*w) {
            let stem = if w.chars().any(|c| ('а'..='я').contains(&c)) { stemmer.stem(w).into_owned() } else { (*w).to_owned() };
            seen.insert((*w).to_owned(), stem);
        }
    }
    words.iter().map(|w| seen[*w].as_str()).collect()
}

fn index_text(m: &Mail, stemmer: &Stemmer, seen: &mut HashMap<String, String>) -> String {
    let mut parts = vec![m.subject.as_str(), m.from.name.as_str(), m.from.addr.as_str(), m.text.as_str()];
    parts.extend(m.to.iter().flat_map(|a| [a.name.as_str(), a.addr.as_str()]));
    parts.extend(m.attachments.iter().map(|a| a.name.as_str()));
    // Указатель не хранит положения слов, поэтому повторы можно не писать.
    let unique: HashSet<&str> = terms(&parts.join("\n"), stemmer, seen).into_iter().collect();
    unique.into_iter().collect::<Vec<_>>().join(" ")
}

fn pack(v: &Value) -> Vec<u8> {
    use std::io::Write;
    let mut z = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
    // Запись в память не может не удаться.
    let _ = serde_json::to_writer(&mut z, v);
    let _ = z.flush();
    z.finish().unwrap_or_default()
}

fn unpack(data: &[u8]) -> Option<Map<String, Value>> {
    use std::io::Read;
    let mut s = Vec::new();
    flate2::read::DeflateDecoder::new(data).read_to_end(&mut s).ok()?;
    serde_json::from_slice(&s).ok()
}

fn delete(db: &Connection, rowid: i64) -> rusqlite::Result<()> {
    db.prepare_cached("DELETE FROM words WHERE rowid = ?1")?.execute([rowid])?;
    db.prepare_cached("DELETE FROM body WHERE rowid = ?1")?.execute([rowid])?;
    db.prepare_cached("DELETE FROM raw WHERE rowid = ?1")?.execute([rowid])?;
    db.prepare_cached("DELETE FROM msg WHERE rowid = ?1")?.execute([rowid])?;
    Ok(())
}

fn folder_id(db: &Connection, path: &str) -> rusqlite::Result<i64> {
    db.prepare_cached("INSERT OR IGNORE INTO folder(path) VALUES (?1)")?.execute([path])?;
    db.prepare_cached("SELECT id FROM folder WHERE path = ?1")?.query_row([path], |r| r.get(0))
}

/// Первый номер строки для письма этого времени (мс).
fn first_row(date_ms: i64) -> i64 {
    (date_ms / 1000).clamp(0, i64::MAX / SEQ - 1) * SEQ
}

/// Запомнить письма папки. `since`: если загружены все письма не старше этого времени (мс), то
/// сохранённые за это время и не пришедшие с сервера удалены или перенесены там: убираем и здесь.
fn put(db: &mut Connection, path: &str, mails: &[Mail], since: Option<i64>) -> rusqlite::Result<()> {
    let stemmer = Stemmer::create(Algorithm::Russian);
    let mut seen = HashMap::new();
    let tx = db.transaction()?;
    let folder = folder_id(&tx, path)?;
    let mut removed = 0;
    if let Some(since) = since {
        let keep: HashSet<&str> = mails.iter().map(|m| m.id.as_str()).collect();
        let old: Vec<(i64, String)> = tx
            .prepare_cached("SELECT rowid, id FROM msg WHERE folder = ?1 AND rowid >= ?2")?
            .query_map(params![folder, first_row(since)], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        for (rowid, id) in &old {
            if !keep.contains(id.as_str()) {
                delete(&tx, *rowid)?;
                removed += 1;
            }
        }
    }
    for m in mails {
        let Ok(Value::Object(mut head)) = serde_json::to_value(m) else { continue };
        let body: Map<String, Value> = BODY.iter().filter_map(|k| head.remove(*k).map(|v| ((*k).to_owned(), v))).collect();
        // Сумма тела: у черновика бывает тот же Message-ID, а текст уже другой.
        head.insert("_sum".into(), json!(sum(&[m.text.as_bytes(), m.html.as_deref().unwrap_or("").as_bytes()])));
        let head = Value::Object(head).to_string();
        let known: Option<(i64, String)> = tx
            .prepare_cached("SELECT rowid, head FROM msg WHERE folder = ?1 AND id = ?2")?
            .query_row(params![folder, m.id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        match known {
            // Письмо не изменилось: ничего не пишем.
            Some((_, old)) if old == head => {}
            // Изменились только пометки или номер на сервере: тело и указатель остаются.
            Some((rowid, ref old)) if sum_of(old) == sum_of(&head) => {
                tx.prepare_cached("UPDATE msg SET head = ?2 WHERE rowid = ?1")?.execute(params![rowid, head])?;
            }
            _ => {
                if let Some((rowid, _)) = known {
                    delete(&tx, rowid)?;
                }
                let start = first_row(m.date);
                let last: Option<i64> = tx.prepare_cached("SELECT max(rowid) FROM msg WHERE rowid >= ?1 AND rowid < ?2")?.query_row(params![start, start + SEQ], |r| r.get(0))?;
                let rowid = last.map_or(start, |l| l + 1).max(1);
                tx.prepare_cached("INSERT INTO msg(rowid, folder, id, head) VALUES (?1, ?2, ?3, ?4)")?.execute(params![rowid, folder, m.id, head])?;
                tx.prepare_cached("INSERT INTO body(rowid, data) VALUES (?1, ?2)")?.execute(params![rowid, pack(&Value::Object(body))])?;
                tx.prepare_cached("INSERT INTO words(rowid, t) VALUES (?1, ?2)")?.execute(params![rowid, index_text(m, &stemmer, &mut seen)])?;
            }
        }
    }
    tx.commit()?;
    if removed > 0 {
        db.execute_batch("PRAGMA incremental_vacuum(2000);")?;
    }
    Ok(())
}

fn row_of(db: &Connection, folder: &str, id: &str) -> rusqlite::Result<Option<i64>> {
    db.prepare_cached("SELECT rowid FROM msg WHERE folder = (SELECT id FROM folder WHERE path = ?1) AND id = ?2")?.query_row(params![folder, id], |r| r.get(0)).optional()
}

/// Добавить импортированные письма вместе с исходным текстом (из него берутся вложения).
pub(crate) fn add_to_archive(folder: &str, batch: &[(Mail, Vec<u8>)]) -> Result<(), String> {
    with(ARCHIVE, |db| {
        let list: Vec<Mail> = batch.iter().map(|(m, _)| m.clone()).collect();
        put(db, folder, &list, None).map_err(fail)?;
        let tx = db.transaction().map_err(fail)?;
        for (m, raw) in batch {
            if let Some(rowid) = row_of(&tx, folder, &m.id).map_err(fail)? {
                let mut z = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
                std::io::Write::write_all(&mut z, raw).map_err(|e| format!("не удалось сжать письмо: {e}"))?;
                let data = z.finish().map_err(|e| format!("не удалось сжать письмо: {e}"))?;
                tx.prepare_cached("INSERT OR REPLACE INTO raw(rowid, data) VALUES (?1, ?2)").map_err(fail)?.execute(params![rowid, data]).map_err(fail)?;
            }
        }
        // Список папок архива.
        let mut folders: Vec<Value> = tx.query_row("SELECT value FROM meta WHERE key = 'folders'", [], |r| r.get::<_, String>(0)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        if !folders.iter().any(|f| f["path"] == folder) {
            folders.push(json!({ "name": folder, "path": folder, "special": null, "delim": "/", "total": null, "unseen": null }));
            tx.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('folders', ?1)", params![Value::Array(folders).to_string()]).map_err(fail)?;
        }
        tx.commit().map_err(fail)
    })
}

/// Письмо целиком по номеру строки.
fn mail_at(db: &Connection, rowid: i64) -> rusqlite::Result<Option<Value>> {
    let row: Option<(String, String, Vec<u8>)> = db
        .prepare_cached("SELECT f.path, m.head, b.data FROM msg m JOIN folder f ON f.id = m.folder JOIN body b ON b.rowid = m.rowid WHERE m.rowid = ?1")?
        .query_row([rowid], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()?;
    Ok(row.and_then(|(path, head, data)| {
        let mut m: Map<String, Value> = serde_json::from_str(&head).ok()?;
        m.remove("_sum");
        m.extend(unpack(&data)?);
        m.insert("folder".into(), Value::String(path));
        Some(Value::Object(m))
    }))
}

fn mails(db: &Connection, sql: &str, args: impl rusqlite::Params) -> rusqlite::Result<Vec<Value>> {
    let ids: Vec<i64> = db.prepare_cached(sql)?.query_map(args, |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    let mut out = Vec::with_capacity(ids.len());
    for id in ids {
        out.extend(mail_at(db, id)?);
    }
    Ok(out)
}

/// Запрос FTS5: все слова, каждое как начало слова. Кавычки защищают от операторов.
fn fts_query(text: &str) -> Option<String> {
    let stemmer = Stemmer::create(Algorithm::Russian);
    let words: Vec<String> = terms(text, &stemmer, &mut HashMap::new()).iter().map(|w| format!("\"{w}\"*")).collect();
    (!words.is_empty()).then(|| words.join(" "))
}

fn run(db: &mut Connection, op: &str, args: &Value) -> Result<Value, String> {
    let text = |n: &str| args.get(n).and_then(Value::as_str).unwrap_or_default();
    let limit = args.get("limit").and_then(Value::as_i64).unwrap_or(1000).clamp(1, 5000);
    match op {
        "put" => {
            if let Some(folders) = args.get("folders").filter(|f| f.as_array().is_some_and(|a| !a.is_empty())) {
                db.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('folders', ?1)", params![folders.to_string()]).map_err(fail)?;
            }
            let list: Vec<Mail> = serde_json::from_value(args.get("mails").cloned().unwrap_or_default()).map_err(|e| format!("неверные письма: {e}"))?;
            put(db, text("folder"), &list, args.get("since").and_then(Value::as_i64)).map_err(fail)?;
            Ok(Value::Null)
        }
        "load" => {
            let folders: Vec<Folder> = db
                .query_row("SELECT value FROM meta WHERE key = 'folders'", [], |r| r.get::<_, String>(0))
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            let sql = "SELECT m.rowid FROM msg m WHERE m.folder = (SELECT id FROM folder WHERE path = ?1) ORDER BY m.rowid DESC LIMIT ?2";
            let list = mails(db, sql, params![text("folder"), limit]).map_err(fail)?;
            Ok(json!({ "folders": folders, "mails": list }))
        }
        "search" => {
            let Some(query) = fts_query(text("query")) else { return Ok(json!([])) };
            let found = mails(db, "SELECT rowid FROM words WHERE words MATCH ?1 ORDER BY rowid DESC LIMIT ?2", params![query, limit]).map_err(fail)?;
            Ok(Value::Array(found))
        }
        // Вложение письма из архива, base64.
        "attachment" => {
            use base64::Engine;
            use std::io::Read;
            let rowid = row_of(db, text("folder"), text("id")).map_err(fail)?.ok_or("письмо не найдено")?;
            let data: Vec<u8> = db.query_row("SELECT data FROM raw WHERE rowid = ?1", [rowid], |r| r.get(0)).optional().map_err(fail)?.ok_or("содержимое этого письма не сохранено")?;
            let mut raw = Vec::new();
            flate2::read::DeflateDecoder::new(data.as_slice()).read_to_end(&mut raw).map_err(|e| format!("письмо в архиве повреждено: {e}"))?;
            // Без номера вложения: письмо целиком (для «Сохранить письмо»).
            let Some(index) = args.get("index").and_then(Value::as_u64) else { return Ok(Value::String(base64::engine::general_purpose::STANDARD.encode(raw))) };
            let msg = mail_parser::MessageParser::default().parse(raw.as_slice()).ok_or("письмо не удалось разобрать")?;
            let part = msg.attachments().nth(index as usize).ok_or("вложение не найдено в письме")?;
            Ok(Value::String(base64::engine::general_purpose::STANDARD.encode(part.contents())))
        }
        "remove" => {
            let row: Option<i64> = db
                .query_row("SELECT rowid FROM msg WHERE folder = (SELECT id FROM folder WHERE path = ?1) AND id = ?2", params![text("folder"), text("id")], |r| r.get(0))
                .optional()
                .map_err(fail)?;
            if let Some(rowid) = row {
                delete(db, rowid).map_err(fail)?;
            }
            Ok(Value::Null)
        }
        _ => Err("неизвестное действие с копией писем".into()),
    }
}

/// Единая команда для оболочек: `op` это put, load, search, remove или forget.
pub fn mail_cache(account: &str, op: &str, args: &Value) -> Result<Value, String> {
    if op == "forget" {
        crate::known::forget(account);
        let path = file(account)?;
        let mut all = OPEN.lock().unwrap_or_else(|e| e.into_inner());
        all.get_or_insert_with(HashMap::new).remove(&path);
        remove_files(&path)?;
        #[cfg(any(target_os = "linux", windows))]
        if std::env::var_os("ENS_DIALOG_CACHE").is_none() {
            let _ = entry(&path).and_then(|e| e.delete_credential());
        }
        return Ok(Value::Null);
    }
    with(account, |db| run(db, op, args))
}

/// Письма копии с этими номерами и Message-ID. Копии нет (выключена, нет ключницы): пусто, она и не создаётся.
pub(crate) fn known(account: &str, folder: &str, wanted: &[(u32, String)]) -> HashMap<u32, Mail> {
    if !file(account).is_ok_and(|p| p.exists()) {
        return HashMap::new();
    }
    with(account, |db| {
        let mut out = HashMap::new();
        for (uid, id) in wanted {
            let Some(rowid) = row_of(db, folder, id).map_err(fail)? else { continue };
            let Some(v) = mail_at(db, rowid).map_err(fail)? else { continue };
            // Запись прежнего вида, которая не читается, просто скачается заново.
            match serde_json::from_value::<Mail>(v) {
                Ok(m) if m.uid == *uid => {
                    out.insert(*uid, m);
                }
                _ => {}
            }
        }
        Ok(out)
    })
    .unwrap_or_default()
}

/// Выполнить с открытой базой учётной записи (соединение открывается один раз).
fn with<T>(account: &str, work: impl FnOnce(&mut Connection) -> Result<T, String>) -> Result<T, String> {
    let path = file(account)?;
    let mut all = OPEN.lock().unwrap_or_else(|e| e.into_inner());
    let all = all.get_or_insert_with(HashMap::new);
    // Файл удалили снаружи: прежнее соединение писало бы в никуда.
    if !path.exists() {
        all.remove(&path);
    }
    if !all.contains_key(&path) {
        all.insert(path.clone(), open(&path, account == ARCHIVE)?);
    }
    work(all.get_mut(&path).ok_or("копия писем не открыта")?)
}
