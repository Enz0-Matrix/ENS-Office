// SPDX-License-Identifier: AGPL-3.0-or-later
//! Папки для макросов (ADR-039): перечень содержимого и создание одной папки. Разрешения пользователя
//! и политики проверяет интерфейс по настоящему пути (`resolve_path`). Удаления здесь нет намеренно.

use std::fs;
use std::path::{Component, Path};
use std::time::UNIX_EPOCH;

use serde::Serialize;

const MAX_ENTRIES: usize = 10_000;

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct Entry {
    pub name: String,
    pub dir: bool,
    pub size: u64,
    pub modified_ms: u64,
    /// Ссылка: куда она ведёт, здесь не раскрывается.
    pub link: bool,
}

fn absolute(path: &str) -> Result<&Path, String> {
    let p = Path::new(path);
    if !p.is_absolute() || p.components().any(|c| c == Component::ParentDir) {
        return Err("нужен полный путь без «..»".to_string());
    }
    Ok(p)
}

/// Команда оболочки: содержимое папки по алфавиту, не больше 10 000 записей.
#[cfg_attr(feature = "tauri-shell", tauri::command)]
pub fn list_dir(path: String) -> Result<Vec<Entry>, String> {
    let dir = fs::read_dir(absolute(&path)?).map_err(|e| format!("Не удалось открыть папку: {e}"))?;
    let mut out = Vec::new();
    for item in dir {
        let item = item.map_err(|e| e.to_string())?;
        // Сведения о самой записи: по ссылке не переходим.
        let Ok(meta) = item.metadata() else { continue };
        if out.len() >= MAX_ENTRIES {
            return Err("в папке слишком много файлов".to_string());
        }
        out.push(Entry {
            name: item.file_name().to_string_lossy().into_owned(),
            dir: meta.is_dir(),
            size: meta.len(),
            modified_ms: meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64),
            link: meta.file_type().is_symlink(),
        });
    }
    out.sort_by_key(|e| e.name.to_lowercase());
    Ok(out)
}

/// Команда оболочки: создать одну папку (родительская должна существовать), как `MkDir`.
#[cfg_attr(feature = "tauri-shell", tauri::command)]
pub fn make_dir(path: String) -> Result<(), String> {
    fs::create_dir(absolute(&path)?).map_err(|e| format!("Не удалось создать папку: {e}"))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn lists_and_creates_without_following_links() {
        let d = std::env::temp_dir().join(format!("ens-dirs-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("b")).unwrap();
        fs::write(d.join("A.txt"), b"12").unwrap();
        symlink("/etc", d.join("c")).unwrap();
        let s = |p: &Path| p.to_string_lossy().into_owned();
        let list = list_dir(s(&d)).unwrap();
        assert_eq!(list.iter().map(|e| (e.name.as_str(), e.dir, e.link)).collect::<Vec<_>>(), [("A.txt", false, false), ("b", true, false), ("c", false, true)]);
        assert_eq!(list[0].size, 2);
        make_dir(s(&d.join("new"))).unwrap();
        assert!(d.join("new").is_dir());
        assert!(make_dir(s(&d.join("new"))).is_err());
        assert!(make_dir(s(&d.join("x/y"))).is_err());
        assert!(list_dir("relative".to_string()).is_err());
        assert!(list_dir(format!("{}/../", s(&d))).is_err());
        let _ = fs::remove_dir_all(&d);
    }
}
