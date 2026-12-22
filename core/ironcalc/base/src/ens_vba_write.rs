// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office (ADR-039): добавление стандартного модуля в существующий `vbaProject.bin` (записанный макрос).
//! Осторожно с данными: прочие потоки (модули, формы, ссылки, неизвестные) не переписываются; меняются
//! только `VBA/dir`, `PROJECT`, `PROJECTwm`, добавляется поток модуля; сбрасывается кэш компиляции
//! (`_VBA_PROJECT`, `__SRP_*`), чтобы Excel пересобрал проект из текстов. Проект с паролем или без
//! обязательных потоков не меняется: ошибка с причиной.

use std::io::{Cursor, Read, Write};

use crate::ens_vba::{decompress, encode_text, read_vba_project};

type Cfb = cfb::CompoundFile<Cursor<Vec<u8>>>;

fn read_stream(f: &mut Cfb, path: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    f.open_stream(path).map_err(|_| format!("в проекте нет потока «{path}»"))?.read_to_end(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

fn write_stream(f: &mut Cfb, path: &str, data: &[u8]) -> Result<(), String> {
    let mut s = f.create_stream(path).map_err(|e| e.to_string())?;
    s.write_all(data).map_err(|e| e.to_string())?;
    s.flush().map_err(|e| e.to_string())
}

/// Сжатие MS-OVBA (2.4.1) с повторами.
pub fn compress(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = vec![1u8];
    for chunk in data.chunks(4096) {
        let mut body = Vec::new();
        let mut pos = 0;
        while pos < chunk.len() {
            let flag_at = body.len();
            body.push(0u8);
            for bit in 0..8 {
                if pos >= chunk.len() {
                    break;
                }
                let mut bits = 4;
                while (1usize << bits) < pos && bits < 12 {
                    bits += 1;
                }
                let max_len = (0xFFFFusize >> bits) + 3;
                let (mut best_len, mut best_off) = (0, 0);
                for start in pos.saturating_sub(1 << bits)..pos {
                    let mut n = 0;
                    while n < max_len && pos + n < chunk.len() && chunk[start + n] == chunk[pos + n] {
                        n += 1;
                    }
                    if n > best_len {
                        best_len = n;
                        best_off = pos - start;
                    }
                }
                if best_len >= 3 {
                    let token = (((best_off - 1) << (16 - bits)) | (best_len - 3)) as u16;
                    body[flag_at] |= 1 << bit;
                    body.extend_from_slice(&token.to_le_bytes());
                    pos += best_len;
                } else {
                    body.push(chunk[pos]);
                    pos += 1;
                }
            }
        }
        if body.len() + 2 <= 4098 && body.len() <= 4096 {
            let header = 0xB000u16 | (body.len() as u16 + 2 - 3);
            out.extend_from_slice(&header.to_le_bytes());
            out.extend_from_slice(&body);
        } else if chunk.len() == 4096 {
            out.extend_from_slice(&0x3FFFu16.to_le_bytes());
            out.extend_from_slice(chunk);
        } else {
            return Err("текст модуля не удалось сжать".to_string());
        }
    }
    Ok(out)
}

/// Расшифровка значений `CMG` и `DPB` (MS-OVBA 2.4.3).
pub(crate) fn decrypt(hex: &str) -> Option<Vec<u8>> {
    if hex.len() % 2 != 0 || hex.len() < 6 {
        return None;
    }
    let d: Vec<u8> = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(hex.get(i..i + 2)?, 16).ok()).collect::<Option<_>>()?;
    let (seed, version_enc, key_enc) = (d[0], d[1], d[2]);
    let key = seed ^ key_enc;
    let (mut plain1, mut enc1, mut enc2) = (key, key_enc, version_enc);
    let mut plain = Vec::new();
    for &byte_enc in &d[3..] {
        let byte = byte_enc ^ enc2.wrapping_add(plain1);
        enc2 = enc1;
        enc1 = byte_enc;
        plain1 = byte;
        plain.push(byte);
    }
    let skip = usize::from((seed & 6) / 2);
    let length = u32::from_le_bytes(plain.get(skip..skip + 4)?.try_into().ok()?) as usize;
    plain.get(skip + 4..skip + 4 + length).map(<[u8]>::to_vec)
}

/// Защищён ли проект паролем или от просмотра (непонятное значение считается защитой).
fn is_protected(project: &str) -> bool {
    let value = |key: &str| {
        project.lines().find_map(|l| l.strip_prefix(key).map(|v| v.trim().trim_matches('"').to_string()))
    };
    let password = value("DPB=").is_some_and(|v| decrypt(&v).as_deref() != Some(&[0u8][..]));
    let state = value("CMG=").is_some_and(|v| decrypt(&v).is_none_or(|d| d.iter().any(|b| *b != 0)));
    password || state
}

fn u16_at(d: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(d.get(i..i + 2)?.try_into().ok()?))
}

fn record(id: u16, data: &[u8], out: &mut Vec<u8>) {
    out.extend_from_slice(&id.to_le_bytes());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(data);
}

/// Проект VBA из книги `.xls`: хранилище `_VBA_PROJECT_CUR` переносится целиком (модули, формы,
/// ссылки) в отдельный `vbaProject.bin`. `None`, если макросов нет. Код не выполняется.
pub fn project_from_xls(book: &[u8]) -> Result<Option<Vec<u8>>, String> {
    const ROOT: &str = "/_VBA_PROJECT_CUR";
    const LIMIT: u64 = 64 * 1024 * 1024;
    const MAX_ENTRIES: usize = 10_000;
    let mut src = cfb::CompoundFile::open(Cursor::new(book)).map_err(|e| format!("книга не открывается: {e}"))?;
    if !src.is_storage(ROOT) {
        return Ok(None);
    }
    let entries: Vec<_> = src
        .walk_storage(ROOT)
        .map_err(|e| e.to_string())?
        .skip(1)
        .take(MAX_ENTRIES + 1)
        .map(|e| (e.path().to_path_buf(), e.is_storage(), *e.clsid(), e.len()))
        .collect();
    if entries.len() > MAX_ENTRIES || entries.iter().map(|e| e.3).fold(0u64, u64::saturating_add) > LIMIT {
        return Err("проект VBA слишком велик".to_string());
    }
    let mut out = cfb::CompoundFile::create_with_version(cfb::Version::V3, Cursor::new(Vec::new())).map_err(|e| e.to_string())?;
    for (path, storage, clsid, _) in entries {
        let inner = path.strip_prefix(ROOT).map_err(|e| e.to_string())?;
        let target = std::path::Path::new("/").join(inner);
        if storage {
            out.create_storage(&target).map_err(|e| e.to_string())?;
            out.set_storage_clsid(&target, clsid).map_err(|e| e.to_string())?;
        } else {
            let mut data = Vec::new();
            src.open_stream(&path).and_then(|mut s| s.read_to_end(&mut data)).map_err(|e| e.to_string())?;
            let mut s = out.create_stream(&target).map_err(|e| e.to_string())?;
            s.write_all(&data).and_then(|()| s.flush()).map_err(|e| e.to_string())?;
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    Ok(Some(out.into_inner().into_inner()))
}

/// Открыть проект для изменения: защищённый паролем или от просмотра не меняется.
fn open_writable(project: &[u8]) -> Result<Cfb, String> {
    let mut f = cfb::CompoundFile::open(Cursor::new(project.to_vec())).map_err(|e| format!("проект не открывается: {e}"))?;
    let text = read_stream(&mut f, "/PROJECT")?;
    if is_protected(&String::from_utf8_lossy(&text)) {
        return Err("проект VBA защищён паролем".to_string());
    }
    Ok(f)
}

/// Сбросить кэш компиляции (Excel пересоберёт проект из текстов), записать и вернуть байты.
fn finish(mut f: Cfb) -> Result<Vec<u8>, String> {
    write_stream(&mut f, "/VBA/_VBA_PROJECT", &[0xCC, 0x61, 0xFF, 0xFF, 0x00, 0x00, 0x00])?;
    let caches: Vec<String> = f
        .walk()
        .filter(|e| e.is_stream() && e.name().starts_with("__SRP_"))
        .map(|e| e.path().to_string_lossy().into_owned())
        .collect();
    for path in caches {
        f.remove_stream(&path).map_err(|e| e.to_string())?;
    }
    f.flush().map_err(|e| e.to_string())?;
    Ok(f.into_inner().into_inner())
}

/// Заменить текст существующего модуля. `source` — полный текст модуля вместе со строками `Attribute`.
/// Меняются поток этого модуля и его смещение в `dir`; прочие модули, формы и ссылки не переписываются.
pub fn replace_module(project: &[u8], name: &str, source: &str) -> Result<Vec<u8>, String> {
    let existing = read_vba_project(project)?;
    if !existing.iter().any(|m| m.name == name) {
        return Err(format!("модуля «{name}» нет в проекте"));
    }
    let mut f = open_writable(project)?;
    let dir = decompress(&read_stream(&mut f, "/VBA/dir")?)?;
    let (mut codepage, mut current, mut stream, mut offset_at) = (1252u16, false, None::<Vec<u8>>, None);
    let mut pos = 0;
    while pos + 6 <= dir.len() {
        let id = u16_at(&dir, pos).ok_or("dir")?;
        let size = u32::from_le_bytes(dir[pos + 2..pos + 6].try_into().map_err(|_| "dir")?) as usize;
        let body = dir.get(pos + 6..pos + 6 + size).ok_or("запись dir вне потока")?;
        match id {
            0x03 if size == 2 => codepage = u16_at(&dir, pos + 6).ok_or("dir")?,
            0x19 => current = crate::ens_vba::decode_text(body, codepage) == name,
            0x1A if current => stream = Some(body.to_vec()),
            0x31 if current && size == 4 => offset_at = Some(pos + 6),
            0x10 => break,
            _ => {}
        }
        pos += 6 + size + if id == 0x09 { 2 } else { 0 };
    }
    let stream = crate::ens_vba::decode_text(&stream.ok_or("в dir нет потока модуля")?, codepage);
    let offset_at = offset_at.ok_or("в dir нет смещения модуля")?;
    let body = encode_text(&source.replace("\r\n", "\n").replace('\n', "\r\n"), codepage)
        .ok_or("в тексте макроса есть знаки, которых нет в кодировке проекта")?;
    let mut new_dir = dir.clone();
    new_dir[offset_at..offset_at + 4].copy_from_slice(&0u32.to_le_bytes());
    let path = format!("/VBA/{stream}");
    if !f.exists(&path) {
        return Err(format!("нет потока модуля «{stream}»"));
    }
    write_stream(&mut f, &path, &compress(&body)?)?;
    write_stream(&mut f, "/VBA/dir", &compress(&new_dir)?)?;
    let result = finish(f)?;
    let after = read_vba_project(&result)?;
    let wanted = source.replace("\r\n", "\n");
    let same = after.len() == existing.len()
        && existing.iter().zip(&after).all(|(a, b)| if a.name == name { b.name == name && b.source == wanted && b.kind == a.kind } else { a == b });
    if !same {
        return Err("проверка записанного проекта не прошла, проект не изменён".to_string());
    }
    Ok(result)
}

/// Добавить стандартный модуль `name` с текстом `source` в проект.
pub fn add_module(project: &[u8], name: &str, source: &str) -> Result<Vec<u8>, String> {
    let valid = name.chars().next().is_some_and(char::is_alphabetic)
        && name.chars().all(|c| c.is_alphanumeric() || c == '_')
        && name.chars().count() <= 31;
    if !valid {
        return Err("недопустимое имя модуля".to_string());
    }
    let existing = read_vba_project(project)?;
    if existing.iter().any(|m| m.name.to_lowercase() == name.to_lowercase()) {
        return Err(format!("модуль «{name}» уже есть"));
    }
    let mut f = open_writable(project)?;
    let text_stream = read_stream(&mut f, "/PROJECT")?;

    let dir = decompress(&read_stream(&mut f, "/VBA/dir")?)?;
    // Разбор записей dir: кодовая страница, число модулей и место терминатора.
    let (mut codepage, mut count_at, mut end_at) = (1252u16, None, None);
    let mut pos = 0;
    while pos + 6 <= dir.len() {
        let id = u16_at(&dir, pos).ok_or("dir")?;
        let size = u32::from_le_bytes(dir[pos + 2..pos + 6].try_into().map_err(|_| "dir")?) as usize;
        match id {
            0x03 if size == 2 => codepage = u16_at(&dir, pos + 6).ok_or("dir")?,
            0x0F if size == 2 => count_at = Some(pos + 6),
            0x10 => {
                end_at = Some(pos);
                break;
            }
            _ => {}
        }
        pos += 6 + size + if id == 0x09 { 2 } else { 0 };
    }
    let count_at = count_at.ok_or("в dir нет числа модулей")?;
    let end_at = end_at.ok_or("в dir нет конца списка модулей")?;

    let mbcs = encode_text(name, codepage).ok_or("имя модуля не записать в кодировке проекта")?;
    let body = format!("Attribute VB_Name = \"{name}\"\r\n{}", source.replace("\r\n", "\n").replace('\n', "\r\n"));
    let body = encode_text(&body, codepage)
        .ok_or("в тексте макроса есть знаки, которых нет в кодировке проекта")?;
    let utf16: Vec<u8> = name.encode_utf16().flat_map(u16::to_le_bytes).collect();

    let mut module = Vec::new();
    record(0x19, &mbcs, &mut module);
    record(0x47, &utf16, &mut module);
    record(0x1A, &mbcs, &mut module);
    record(0x32, &utf16, &mut module);
    record(0x1C, &[], &mut module);
    record(0x48, &[], &mut module);
    record(0x31, &0u32.to_le_bytes(), &mut module);
    record(0x1E, &0u32.to_le_bytes(), &mut module);
    record(0x2C, &0xFFFFu16.to_le_bytes(), &mut module);
    record(0x21, &[], &mut module);
    record(0x2B, &[], &mut module);

    let mut new_dir = dir.clone();
    let count = u16_at(&new_dir, count_at).ok_or("dir")?.checked_add(1).ok_or("слишком много модулей")?;
    new_dir[count_at..count_at + 2].copy_from_slice(&count.to_le_bytes());
    new_dir.splice(end_at..end_at, module);

    // PROJECT: строка Module= перед Name= (байты остального текста не меняются).
    let line = [b"Module=".as_slice(), &mbcs, b"\r\n"].concat();
    let at = find_line(&text_stream, b"Name=").ok_or("в PROJECT нет строки Name=")?;
    let mut new_project = text_stream.clone();
    new_project.splice(at..at, line);

    let stream_path = format!("/VBA/{name}");
    if f.exists(&stream_path) {
        return Err(format!("поток «{name}» уже есть"));
    }
    write_stream(&mut f, &stream_path, &compress(&body)?)?;
    write_stream(&mut f, "/VBA/dir", &compress(&new_dir)?)?;
    write_stream(&mut f, "/PROJECT", &new_project)?;
    if f.exists("/PROJECTwm") {
        let mut map = read_stream(&mut f, "/PROJECTwm")?;
        if !map.ends_with(&[0, 0]) {
            return Err("поток PROJECTwm повреждён".to_string());
        }
        map.truncate(map.len() - 2);
        map.extend_from_slice(&mbcs);
        map.push(0);
        map.extend_from_slice(&utf16);
        map.extend_from_slice(&[0, 0, 0, 0]);
        write_stream(&mut f, "/PROJECTwm", &map)?;
    }
    let result = finish(f)?;

    // Проверка результата: все прежние модули на месте и без изменений, новый читается.
    let after = read_vba_project(&result)?;
    let kept = existing.iter().all(|m| after.iter().any(|a| a == m));
    let added = after.iter().any(|a| a.name == name && a.source.ends_with(&source.replace("\r\n", "\n")));
    if !kept || !added || after.len() != existing.len() + 1 {
        return Err("проверка записанного проекта не прошла, проект не изменён".to_string());
    }
    Ok(result)
}

/// Начало первой строки, начинающейся с `prefix`.
fn find_line(text: &[u8], prefix: &[u8]) -> Option<usize> {
    (0..text.len()).find(|&i| (i == 0 || text[i - 1] == b'\n') && text[i..].starts_with(prefix))
}
