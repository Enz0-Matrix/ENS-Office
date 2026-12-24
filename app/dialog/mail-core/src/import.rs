// SPDX-License-Identifier: AGPL-3.0-or-later
//! Переезд из других программ: mbox (Thunderbird и другие). Исходные файлы только читаются.
//! Письма целиком, с вложениями, кладутся в зашифрованный «Архив» (`ARCHIVE`), отдельный от копий ящиков.

use std::io::{BufRead, BufReader};
use std::path::Path;

use serde_json::{json, Value};

use crate::cache::{add_to_archive, sum};
use crate::parse_mail;

/// Одно письмо больше этого размера пропускается.
pub(crate) const LIMIT: usize = 100 * 1024 * 1024;
pub(crate) const BATCH: usize = 200;

/// Thunderbird не удаляет письмо из файла сразу, а помечает: такие не переносим.
fn expunged(raw: &[u8]) -> bool {
    let head = &raw[..raw.len().min(8192)];
    let text = String::from_utf8_lossy(head);
    text.lines()
        .take_while(|l| !l.trim().is_empty())
        .find_map(|l| l.strip_prefix("X-Mozilla-Status:"))
        .and_then(|v| u32::from_str_radix(v.trim(), 16).ok())
        .is_some_and(|flags| flags & 0x0008 != 0)
}

#[derive(Default)]
pub struct Count {
    pub imported: usize,
    pub skipped: usize,
    pub folders: Vec<String>,
}

fn mbox_file(path: &Path, folder: &str, count: &mut Count) -> Result<(), String> {
    let file = std::fs::File::open(path).map_err(|e| format!("не удалось открыть «{}»: {e}", path.display()))?;
    let mut reader = BufReader::new(file);
    let (mut line, mut raw) = (Vec::new(), Vec::new());
    let mut batch = Vec::new();
    let (mut first, mut blank, mut too_big) = (true, true, false);
    let found = count.imported;
    loop {
        line.clear();
        let n = reader.read_until(b'\n', &mut line).map_err(|e| format!("ошибка чтения «{}»: {e}", path.display()))?;
        let starts = n > 0 && blank && line.starts_with(b"From ");
        if first && n > 0 && !starts {
            return Err(format!("«{}» не похож на файл mbox", path.display()));
        }
        if (starts || n == 0) && !first {
            if too_big || expunged(&raw) {
                count.skipped += 1;
            } else {
                let id = format!("mbox-{:016x}", sum(&[&raw]));
                let mut mail = parse_mail(&raw, &id, false, "", false, 0);
                // Номер нужен, чтобы у вложений были кнопки; на сервере такого письма нет.
                mail.uid = u32::from(!mail.attachments.is_empty());
                batch.push((mail, std::mem::take(&mut raw)));
                count.imported += 1;
            }
            raw.clear();
            too_big = false;
        }
        if batch.len() >= BATCH || (n == 0 && !batch.is_empty()) {
            add_to_archive(folder, &batch)?;
            batch.clear();
        }
        if n == 0 {
            break;
        }
        blank = line == b"\n" || line == b"\r\n";
        if starts {
            first = false;
            continue;
        }
        first = false;
        // mboxrd: строки тела «>From » при записи получили лишний «>».
        let quoted = line.iter().position(|&b| b != b'>').is_some_and(|i| i > 0 && line[i..].starts_with(b"From "));
        if raw.len() + line.len() > LIMIT {
            too_big = true;
        } else {
            raw.extend_from_slice(&line[usize::from(quoted)..]);
        }
    }
    if count.imported > found {
        count.folders.push(folder.to_owned());
    }
    Ok(())
}

/// Папка Thunderbird: файл `Имя` и рядом каталог `Имя.sbd` с вложенными.
fn tree(path: &Path, folder: &str, depth: usize, count: &mut Count) -> Result<(), String> {
    if std::fs::metadata(path).map(|m| m.len() > 0).unwrap_or(false) {
        mbox_file(path, folder, count)?;
    }
    let mut sub = path.as_os_str().to_owned();
    sub.push(".sbd");
    if depth < 8 {
        for entry in std::fs::read_dir(sub).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            // .msf это указатели Thunderbird, .sbd разбираются вместе со своим файлом.
            if entry.path().is_file() && !name.ends_with(".msf") && !name.ends_with(".dat") {
                tree(&entry.path(), &format!("{folder}/{name}"), depth + 1, count)?;
            }
        }
    }
    Ok(())
}

/// Импорт почты из файла другой программы: PST и OST (Outlook) по расширению, иначе mbox.
pub fn import_mail(path: &str) -> Result<Value, String> {
    let p = Path::new(path);
    if !p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pst") || e.eq_ignore_ascii_case("ost")) {
        return import_mbox(path);
    }
    let (count, lost) = crate::pst::import_pst(p)?;
    if count.folders.is_empty() {
        return Err("писем в файле не найдено".into());
    }
    Ok(json!({ "imported": count.imported, "skipped": count.skipped, "lost": lost, "folders": count.folders }))
}

/// Импорт файла mbox и его вложенных папок в «Архив». Повторный импорт не создаёт дублей.
pub fn import_mbox(path: &str) -> Result<Value, String> {
    let path = Path::new(path);
    let name = path.file_stem().ok_or("неверное имя файла")?.to_string_lossy().into_owned();
    let mut count = Count::default();
    tree(path, &name, 0, &mut count)?;
    if count.folders.is_empty() {
        return Err("писем в файле не найдено".into());
    }
    Ok(json!({ "imported": count.imported, "skipped": count.skipped, "folders": count.folders }))
}
