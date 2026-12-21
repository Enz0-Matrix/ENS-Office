// SPDX-License-Identifier: AGPL-3.0-or-later
//! Политика организации (ADR-039): администратор централизованно задаёт, что можно макросам.
//! Оболочка только читает файл и проверяет, что ему можно доверять; смысл полей разбирает интерфейс.
//!
//! * Linux: `/etc/ens-office/policy.json`; файл должен принадлежать root и не быть доступным на запись
//!   группе и остальным. Иначе он не принимается и включается самый строгий режим («закрыто по умолчанию»).
//! * Windows: `%ProgramData%\ENS-Office\policy.json` (реестр и шаблоны ADMX позже; права на папку
//!   каталога не проверяются, это на совести установки).
//! * Файла нет: политики нет, действуют настройки пользователя.
//! * Файл есть, но не разобран, неверной версии или без доверия: `untrusted = true`, интерфейс
//!   включает самый строгий режим и сообщает причину. Подпись `policy.json.sig` позже.

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};

const MAX_SIZE: u64 = 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub struct PolicyReply {
    /// Разобранный JSON политики (версия 1) или `null`.
    pub policy: Option<Value>,
    /// Откуда прочитано (пусто, если файла нет).
    pub source: String,
    /// Причина, если файлу нельзя доверять или он испорчен.
    pub problem: Option<String>,
    /// Файл есть, но не принят: действует самый строгий режим.
    pub untrusted: bool,
}

fn none() -> PolicyReply {
    PolicyReply { policy: None, source: String::new(), problem: None, untrusted: false }
}

fn bad(path: &Path, why: &str) -> PolicyReply {
    PolicyReply { policy: None, source: path.display().to_string(), problem: Some(why.to_string()), untrusted: true }
}

/// Места политики по порядку приоритета (первый найденный файл побеждает).
pub fn default_paths() -> Vec<PathBuf> {
    if cfg!(windows) {
        std::env::var_os("ProgramData")
            .map(|p| vec![PathBuf::from(p).join("ENS-Office").join("policy.json")])
            .unwrap_or_default()
    } else {
        vec![PathBuf::from("/etc/ens-office/policy.json")]
    }
}

#[cfg(unix)]
fn trusted_owner(meta: &std::fs::Metadata, expect_uid: Option<u32>) -> Result<(), &'static str> {
    use std::os::unix::fs::MetadataExt;
    if meta.mode() & 0o022 != 0 {
        return Err("файл политики доступен на запись не только администратору: он не принят, макросы закрыты");
    }
    if let Some(uid) = expect_uid {
        if meta.uid() != uid {
            return Err("файл политики принадлежит не администратору (root): он не принят, макросы закрыты");
        }
    }
    Ok(())
}

#[cfg(not(unix))]
fn trusted_owner(_: &std::fs::Metadata, _: Option<u32>) -> Result<(), &'static str> {
    Ok(())
}

/// Прочитать политику из списка мест; `expect_uid` — владелец файла (в работе root = 0; в тестах `None`).
pub fn load_from(paths: &[PathBuf], expect_uid: Option<u32>) -> PolicyReply {
    for p in paths {
        let meta = match std::fs::metadata(p) {
            Ok(m) if m.is_file() => m,
            _ => continue,
        };
        if meta.len() > MAX_SIZE {
            return bad(p, "файл политики слишком велик");
        }
        if let Err(why) = trusted_owner(&meta, expect_uid) {
            return bad(p, why);
        }
        let text = match std::fs::read_to_string(p) {
            Ok(t) => t,
            Err(e) => return bad(p, &format!("файл политики не прочитан: {e}")),
        };
        let v: Value = match serde_json::from_str(text.trim_start_matches('\u{feff}')) {
            Ok(v) => v,
            Err(e) => return bad(p, &format!("файл политики не разобран: {e}")),
        };
        if v.get("version").and_then(Value::as_u64) != Some(1) {
            return bad(p, "версия политики не поддерживается (нужна 1)");
        }
        return PolicyReply { policy: Some(v), source: p.display().to_string(), problem: None, untrusted: false };
    }
    none()
}

/// Команда оболочки: политика организации (см. `platform.readPolicy`).
#[cfg_attr(feature = "tauri-shell", tauri::command)]
pub fn read_policy() -> PolicyReply {
    #[cfg(unix)]
    let uid = Some(0);
    #[cfg(not(unix))]
    let uid = None;
    load_from(&default_paths(), uid)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn tmp(name: &str, body: &str, mode: u32) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ens-policy-test-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("policy.json");
        std::fs::File::create(&p).unwrap().write_all(body.as_bytes()).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(mode)).unwrap();
        }
        let _ = mode;
        p
    }

    #[test]
    fn no_file_means_no_policy() {
        let r = load_from(&[PathBuf::from("/nonexistent/ens/policy.json")], None);
        assert_eq!(r, none());
    }

    #[test]
    fn valid_policy_is_read() {
        let p = tmp("ok", r#"{"version":1,"macros":{"level":"disableAll","lockLevel":true}}"#, 0o644);
        let r = load_from(&[p], None);
        assert!(!r.untrusted && r.problem.is_none(), "{r:?}");
        assert_eq!(r.policy.unwrap()["macros"]["level"], "disableAll");
    }

    #[test]
    fn bom_is_tolerated() {
        let p = tmp("bom", "\u{feff}{\"version\":1}", 0o644);
        assert!(load_from(&[p], None).policy.is_some());
    }

    #[test]
    fn broken_or_wrong_version_is_untrusted() {
        let p = tmp("broken", "{ not json", 0o644);
        let r = load_from(&[p], None);
        assert!(r.untrusted && r.policy.is_none() && r.problem.is_some());
        let p = tmp("v2", r#"{"version":2}"#, 0o644);
        assert!(load_from(&[p], None).untrusted);
    }

    #[cfg(unix)]
    #[test]
    fn writable_by_others_is_untrusted() {
        let p = tmp("w", r#"{"version":1}"#, 0o666);
        let r = load_from(&[p], None);
        assert!(r.untrusted && r.policy.is_none(), "{r:?}");
        assert!(r.problem.unwrap().contains("на запись"));
    }

    #[cfg(unix)]
    #[test]
    fn wrong_owner_is_untrusted() {
        let p = tmp("own", r#"{"version":1}"#, 0o644);
        // Файл создан текущим пользователем; ожидаем владельца с другим uid.
        let r = load_from(&[p], Some(4_000_000));
        assert!(r.untrusted && r.policy.is_none());
    }

    #[test]
    fn first_existing_file_wins() {
        let a = tmp("a", r#"{"version":1,"macros":{"level":"disableAll"}}"#, 0o644);
        let b = tmp("b", r#"{"version":1,"macros":{"level":"enableAll"}}"#, 0o644);
        let r = load_from(&[PathBuf::from("/nonexistent/x.json"), a, b], None);
        assert_eq!(r.policy.unwrap()["macros"]["level"], "disableAll");
    }
}
