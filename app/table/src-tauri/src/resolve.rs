// SPDX-License-Identifier: AGPL-3.0-or-later
//! Настоящий путь файла: все символические ссылки (и соединения NTFS) раскрыты. Нужен проверкам доступа
//! макросов (ADR-039): разрешения проверяются по тому, куда путь ведёт на самом деле, а не по тексту.
//! Файла может ещё не быть (макрос создаёт новый): тогда раскрывается существующая часть пути.

use std::fs;
use std::path::{Component, Path, PathBuf};

const MAX_LINKS: usize = 40;

fn resolve(path: &Path, links: usize) -> Result<PathBuf, String> {
    if links > MAX_LINKS {
        return Err("слишком много символических ссылок подряд".to_string());
    }
    if let Ok(real) = fs::canonicalize(path) {
        return Ok(real);
    }
    // Ссылка на то, чего ещё нет: идём по ней, иначе запись создала бы файл в другом месте.
    if fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink()) {
        let target = fs::read_link(path).map_err(|e| e.to_string())?;
        let parent = path.parent().ok_or("нет родительской папки")?;
        return resolve(&parent.join(target), links + 1);
    }
    let name = path.file_name().ok_or("путь нельзя раскрыть (есть «..» в несуществующей части)")?;
    let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).ok_or("нет родительской папки")?;
    Ok(resolve(parent, links)?.join(name))
}

/// Windows возвращает `\\?\C:\…` и `\\?\UNC\сервер\…`: приводим к обычному виду.
fn plain(path: PathBuf) -> String {
    let s = path.to_string_lossy().into_owned();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else {
        s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s)
    }
}

/// Команда оболочки: настоящий путь для абсолютного пути.
#[cfg_attr(feature = "tauri-shell", tauri::command)]
pub fn resolve_path(path: String) -> Result<String, String> {
    let p = Path::new(&path);
    if !p.is_absolute() || p.components().any(|c| c == Component::ParentDir) {
        return Err("нужен полный путь без «..»".to_string());
    }
    resolve(p, 0).map(plain)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ens-resolve-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        fs::canonicalize(d).unwrap()
    }
    fn real(p: &Path) -> String {
        resolve_path(p.to_string_lossy().into_owned()).unwrap()
    }

    #[test]
    fn links_to_files_and_folders_are_followed() {
        let d = dir("a");
        fs::create_dir_all(d.join("secret")).unwrap();
        fs::create_dir_all(d.join("allowed")).unwrap();
        fs::write(d.join("secret/book.xlsx"), b"x").unwrap();
        symlink(d.join("secret/book.xlsx"), d.join("allowed/out.txt")).unwrap();
        symlink("../secret", d.join("allowed/sub")).unwrap();
        assert_eq!(real(&d.join("allowed/out.txt")), d.join("secret/book.xlsx").to_string_lossy());
        assert_eq!(real(&d.join("allowed/sub/new.txt")), d.join("secret/new.txt").to_string_lossy());
    }

    #[test]
    fn dangling_link_leads_to_its_target() {
        let d = dir("b");
        symlink(d.join("nowhere/.bashrc"), d.join("report.txt")).unwrap();
        // Цели нет: путь раскрывается до цели, а не остаётся «report.txt».
        assert_eq!(real(&d.join("report.txt")), d.join("nowhere/.bashrc").to_string_lossy());
    }

    #[test]
    fn loops_and_relative_paths_are_rejected() {
        let d = dir("c");
        symlink(d.join("x"), d.join("y")).unwrap();
        symlink(d.join("y"), d.join("x")).unwrap();
        assert!(resolve_path(d.join("x").to_string_lossy().into_owned()).is_err());
        assert!(resolve_path("a.txt".to_string()).is_err());
        assert!(resolve_path(format!("{}/../a.txt", d.display())).is_err());
    }

    #[test]
    fn plain_new_file_stays() {
        let d = dir("d");
        assert_eq!(real(&d.join("new.txt")), d.join("new.txt").to_string_lossy());
    }
}
