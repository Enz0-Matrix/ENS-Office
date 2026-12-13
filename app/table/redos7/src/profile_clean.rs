// SPDX-License-Identifier: AGPL-3.0-or-later
// Чистка профиля окна: профиль Chromium (`~/.local/share/ens-table/browser`) без ограничений разрастался до 600+ МБ
// (дисковый кэш, кэш кода, кэш шейдеров). Здесь список того, что можно стереть: только кэши, которые Chromium
// соберёт заново. Настройки страницы (Local Storage), закреплённые файлы (там же), IndexedDB, cookies, Preferences не трогаем;
// каталог `recovery` лежит рядом с профилем, а не внутри него.
use std::fs;
use std::path::{Path, PathBuf};

/// Каталоги кэша внутри профиля (относительно `--user-data-dir`) и внутри `Default`.
const CACHE_DIRS: &[&str] = &[
    "Cache",
    "Code Cache",
    "GPUCache",
    "DawnGraphiteCache",
    "DawnWebGPUCache",
    "DawnCache",
    "Service Worker/CacheStorage",
    "Service Worker/ScriptCache",
    "Media Cache",
];

/// Каталоги кэша прямо в корне профиля.
const ROOT_CACHE_DIRS: &[&str] = &[
    "ShaderCache",
    "GrShaderCache",
    "GraphiteDawnCache",
    "component_crx_cache",
    "extensions_crx_cache",
    "optimization_guide_model_store",
    "BrowserMetrics",
    "Crash Reports",
];

fn dir_size(p: &Path) -> u64 {
    let Ok(rd) = fs::read_dir(p) else { return 0 };
    rd.flatten()
        .map(|e| match e.metadata() {
            Ok(m) if m.is_dir() => dir_size(&e.path()),
            Ok(m) => m.len(),
            Err(_) => 0,
        })
        .sum()
}

/// Браузер сейчас работает с этим профилем (Chromium держит `SingletonLock`, ссылку на «хост-pid»).
fn in_use(profile: &Path) -> bool {
    fs::symlink_metadata(profile.join("SingletonLock")).is_ok()
}

/// Стереть кэши профиля. Если профиль занят окном, ничего не делает. Возвращает освобождённые байты.
pub fn clean_cache(profile: &Path) -> u64 {
    if in_use(profile) {
        return 0;
    }
    let mut dirs: Vec<PathBuf> = ROOT_CACHE_DIRS.iter().map(|d| profile.join(d)).collect();
    dirs.extend(CACHE_DIRS.iter().map(|d| profile.join("Default").join(d)));
    let mut freed = 0;
    for d in dirs {
        if d.is_dir() {
            freed += dir_size(&d);
            let _ = fs::remove_dir_all(&d);
        }
    }
    freed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(p: &Path, n: usize) {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, vec![7u8; n]).unwrap();
    }

    #[test]
    fn cleans_only_caches() {
        let t = std::env::temp_dir().join(format!("ens-clean-{}", std::process::id()));
        let _ = fs::remove_dir_all(&t);
        put(&t.join("Default/Cache/Cache_Data/f_000001"), 1000);
        put(&t.join("Default/Code Cache/js/a"), 500);
        put(&t.join("GrShaderCache/x"), 100);
        put(&t.join("Default/Local Storage/leveldb/000003.log"), 10);
        put(&t.join("Default/IndexedDB/db/1"), 10);
        put(&t.join("Default/Preferences"), 10);
        put(&t.join("Local State"), 10);
        assert_eq!(clean_cache(&t), 1600);
        assert!(!t.join("Default/Cache").exists() && !t.join("Default/Code Cache").exists() && !t.join("GrShaderCache").exists());
        for keep in ["Default/Local Storage/leveldb/000003.log", "Default/IndexedDB/db/1", "Default/Preferences", "Local State"] {
            assert!(t.join(keep).exists(), "{keep} должен остаться");
        }
        let _ = fs::remove_dir_all(&t);
    }

    #[test]
    fn busy_profile_untouched() {
        let t = std::env::temp_dir().join(format!("ens-clean-busy-{}", std::process::id()));
        let _ = fs::remove_dir_all(&t);
        put(&t.join("Default/Cache/f"), 100);
        std::os::unix::fs::symlink("host-123", t.join("SingletonLock")).unwrap();
        assert_eq!(clean_cache(&t), 0);
        assert!(t.join("Default/Cache/f").exists());
        let _ = fs::remove_dir_all(&t);
    }
}
