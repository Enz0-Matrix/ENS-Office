// SPDX-License-Identifier: AGPL-3.0-or-later
//! Дела (docs/dialog-calendar-crm.md): журнал изменений «кто, когда, какое поле, новое значение».
//! Само дело собирается из журнала (побеждает более позднее значение поля), прежние значения остаются историей,
//! удаление это тоже запись. По этому же журналу позже пойдёт обмен между людьми.
//!
//! Это не кэш: файл зашифрован ключом из системной ключницы и сам никогда не удаляется и не строится заново.

use std::path::PathBuf;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::cache;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Change {
    /// Номер самой записи: повторная запись (например, повторный ввоз файла) ничего не меняет.
    pub uid: String,
    pub task: String,
    /// Время в миллисекундах (UTC).
    pub at: i64,
    pub author: String,
    pub field: String,
    pub value: Value,
}

fn fail(e: rusqlite::Error) -> String {
    format!("дела на этом компьютере недоступны: {e}")
}

fn path() -> Result<PathBuf, String> {
    let dir = cache::base()?;
    // Отдельно от папки копии писем: ту можно удалить без потерь, дела нельзя.
    let dir = if std::env::var_os("ENS_DIALOG_CACHE").is_some() { dir } else { dir.with_file_name("dialog-data") };
    Ok(dir.join("tasks.db"))
}

fn open() -> Result<Connection, String> {
    let path = path()?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("не удалось создать папку дел: {e}"))?;
    }
    let key = cache::key(&path).map_err(|e| format!("дела не открыты: {}", e.trim_start_matches("копия писем выключена: ")))?;
    let db = Connection::open(&path).map_err(fail)?;
    db.execute_batch("PRAGMA cipher_log_level = NONE;").map_err(fail)?;
    db.pragma_update(None, "key", format!("x'{key}'")).map_err(fail)?;
    db.busy_timeout(std::time::Duration::from_secs(5)).map_err(fail)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS change(uid TEXT PRIMARY KEY, task TEXT NOT NULL, at INTEGER NOT NULL, author TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL);")
        .map_err(|e| format!("файл дел «{}» не открывается этим ключом или повреждён (он не изменён): {e}", path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(db)
}

/// Дописать записи (одной операцией) и вернуть весь журнал по порядку. Из журнала ничего не стирается.
pub fn tasks_log(add: &[Change]) -> Result<Vec<Change>, String> {
    let mut db = open()?;
    let tx = db.transaction().map_err(fail)?;
    for c in add {
        if c.uid.is_empty() || c.task.is_empty() || c.field.is_empty() {
            return Err("неполная запись о деле".into());
        }
        tx.execute("INSERT OR IGNORE INTO change(uid, task, at, author, field, value) VALUES (?1, ?2, ?3, ?4, ?5, ?6)", params![c.uid, c.task, c.at, c.author, c.field, c.value.to_string()]).map_err(fail)?;
    }
    tx.commit().map_err(fail)?;
    let mut q = db.prepare("SELECT uid, task, at, author, field, value FROM change ORDER BY at, uid").map_err(fail)?;
    let rows = q.query_map([], |r| Ok(Change { uid: r.get(0)?, task: r.get(1)?, at: r.get(2)?, author: r.get(3)?, field: r.get(4)?, value: serde_json::from_str(&r.get::<_, String>(5)?).unwrap_or_default() })).map_err(fail)?;
    rows.collect::<rusqlite::Result<_>>().map_err(fail)
}
