// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office (ADR-039): сжатие и расшифровка для записи проекта VBA (круг на файле — в xlsx).
#![allow(clippy::unwrap_used)]

use crate::ens_vba::decompress;
use crate::ens_vba_write::{add_module, compress, decrypt};

#[test]
fn compression_round_trip() {
    let long: Vec<u8> = (0..20_000u32).map(|i| b"Range(\"A1\").Value = 5\r\n"[(i % 23) as usize] ^ u8::from(i % 977 == 0)).collect();
    for data in [&b""[..], b"a", b"aaaaaaaaaaaaaaaaaaaaaaaa", &long] {
        let packed = compress(data).unwrap();
        assert_eq!(decompress(&packed).unwrap(), data);
    }
    assert!(compress(&long).unwrap().len() < long.len() / 3);
}

/// Шифрование по MS-OVBA 2.4.3, для проверки расшифровки.
fn encrypt(data: &[u8], seed: u8, key: u8) -> String {
    let (version, key_enc) = (2u8, seed ^ key);
    let version_enc = seed ^ version;
    let (mut plain1, mut enc1, mut enc2) = (key, key_enc, version_enc);
    let mut out = vec![seed, version_enc, key_enc];
    let skip = usize::from((seed & 6) / 2);
    let plain: Vec<u8> = std::iter::repeat_n(7u8, skip).chain((data.len() as u32).to_le_bytes()).chain(data.iter().copied()).collect();
    for byte in plain {
        let byte_enc = byte ^ enc2.wrapping_add(plain1);
        out.push(byte_enc);
        enc2 = enc1;
        enc1 = byte_enc;
        plain1 = byte;
    }
    out.iter().map(|b| format!("{b:02X}")).collect()
}

#[test]
fn password_values_are_decrypted() {
    for (seed, key) in [(0x00, 0x13), (0x57, 0xA1), (0xFE, 0x42)] {
        assert_eq!(decrypt(&encrypt(&[0], seed, key)).unwrap(), [0]);
        assert_eq!(decrypt(&encrypt(b"\xff\x01secret", seed, key)).unwrap(), b"\xff\x01secret");
    }
    assert!(decrypt("zz").is_none());
}

#[test]
fn garbage_is_rejected() {
    assert!(add_module(b"not a project", "A", "Sub A()\nEnd Sub").is_err());
    assert!(add_module(&[], "плохое имя", "").is_err());
}

const SAMPLE: &[u8] = include_bytes!("data/vbaProject.bin");

fn streams(data: &[u8]) -> Vec<(String, Vec<u8>)> {
    use std::io::Read;
    let mut f = cfb::CompoundFile::open(std::io::Cursor::new(data.to_vec())).unwrap();
    let paths: Vec<_> = f.walk().filter(|e| e.is_stream()).map(|e| e.path().to_path_buf()).collect();
    paths
        .into_iter()
        .map(|p| {
            let mut v = Vec::new();
            f.open_stream(&p).unwrap().read_to_end(&mut v).unwrap();
            (p.to_string_lossy().into_owned(), v)
        })
        .collect()
}

/// Добавить потоки в образец (форма, неизвестные части, кэш компиляции).
fn with_extra(project_tail: &str) -> Vec<u8> {
    use std::io::{Read, Write};
    let mut f = cfb::CompoundFile::open(std::io::Cursor::new(SAMPLE.to_vec())).unwrap();
    f.create_storage("/UserForm1").unwrap();
    f.create_stream("/UserForm1/f").unwrap().write_all(b"form bytes").unwrap();
    f.create_stream("/UnknownPart").unwrap().write_all(&[9; 9000]).unwrap();
    f.create_stream("/VBA/__SRP_0").unwrap().write_all(b"cache").unwrap();
    let mut project = Vec::new();
    f.open_stream("/PROJECT").unwrap().read_to_end(&mut project).unwrap();
    project.extend_from_slice(project_tail.as_bytes());
    f.create_stream("/PROJECT").unwrap().write_all(&project).unwrap();
    f.flush().unwrap();
    f.into_inner().into_inner()
}

#[test]
fn module_is_added_and_everything_else_is_kept() {
    let source = with_extra("");
    let code = "Sub Заполнить()\n    Range(\"A1\").Value = \"тест\"\nEnd Sub\n";
    let result = add_module(&source, "Запись1", code).unwrap();
    let before = crate::ens_vba::read_vba_project(&source).unwrap();
    let after = crate::ens_vba::read_vba_project(&result).unwrap();
    assert_eq!(after.len(), before.len() + 1);
    assert_eq!(&after[..before.len()], &before[..]);
    assert!(after.last().unwrap().source.contains("Sub Заполнить()"));
    let new = streams(&result);
    for (path, data) in streams(&source) {
        if path.ends_with("__SRP_0") {
            assert!(!new.iter().any(|(p, _)| *p == path), "кэш компиляции удаляется");
        } else if !["/VBA/dir", "/PROJECT", "/PROJECTwm", "/VBA/_VBA_PROJECT"].contains(&path.as_str()) {
            assert_eq!(new.iter().find(|(p, _)| *p == path).map(|(_, d)| d), Some(&data), "поток {path} не изменён");
        }
    }
    // Повторное добавление того же имени отклоняется, другое — проходит.
    assert!(add_module(&result, "Запись1", code).is_err());
    assert!(add_module(&result, "Запись2", code).is_ok());
}

#[test]
fn protected_project_is_not_changed() {
    let password = encrypt(b"\xffsecret", 0x21, 0x33);
    let protected = with_extra(&format!("DPB=\"{password}\"\r\n"));
    assert!(add_module(&protected, "Запись1", "Sub A()\nEnd Sub").unwrap_err().contains("паролем"));
    let open = with_extra(&format!("DPB=\"{}\"\r\n", encrypt(&[0], 0x21, 0x33)));
    assert!(add_module(&open, "Запись1", "Sub A()\nEnd Sub").is_ok());
}

#[test]
fn text_outside_project_codepage_is_rejected() {
    assert!(add_module(SAMPLE, "Запись1", "' 漢字\nSub A()\nEnd Sub").is_err());
}

#[test]
fn module_text_is_replaced_and_everything_else_is_kept() {
    use crate::ens_vba_write::replace_module;
    let source = with_extra("");
    let before = crate::ens_vba::read_vba_project(&source).unwrap();
    let new_text = "Attribute VB_Name = \"FormatRange\"\nSub Новая()\n    Range(\"A1\").Value = \"правка\"\nEnd Sub\n";
    let result = replace_module(&source, "FormatRange", new_text).unwrap();
    let after = crate::ens_vba::read_vba_project(&result).unwrap();
    assert_eq!(after.len(), before.len());
    for (a, b) in before.iter().zip(&after) {
        if a.name == "FormatRange" {
            assert_eq!(b.source, new_text);
        } else {
            assert_eq!(a, b);
        }
    }
    let new = streams(&result);
    for (path, data) in streams(&source) {
        if !["/VBA/dir", "/VBA/FormatRange", "/VBA/_VBA_PROJECT", "/VBA/__SRP_0"].contains(&path.as_str()) {
            assert_eq!(new.iter().find(|(p, _)| *p == path).map(|(_, d)| d), Some(&data), "поток {path} не изменён");
        }
    }
    assert!(replace_module(&source, "Нет", new_text).is_err());
    assert!(replace_module(&source, "FormatRange", "' 漢").is_err());
    let protected = with_extra(&format!("DPB=\"{}\"\r\n", encrypt(b"\xffsecret", 0x21, 0x33)));
    assert!(replace_module(&protected, "FormatRange", new_text).unwrap_err().contains("паролем"));
}
