//! ENS-Office: книга с полными путями в связях листа (так пишет openpyxl) открывается вместе с примечаниями.
#![allow(clippy::unwrap_used)]

use std::io::{Cursor, Read, Write};

use ironcalc::import::load_from_xlsx_bytes;

/// Проверочная книга, в связях листов которой пути сделаны полными.
fn with_absolute_targets(bytes: &[u8]) -> Vec<u8> {
    let mut source = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let mut changed = 0;
    for i in 0..source.len() {
        let mut file = source.by_index(i).unwrap();
        let name = file.name().to_string();
        let mut data = Vec::new();
        file.read_to_end(&mut data).unwrap();
        if name.starts_with("xl/worksheets/_rels/") {
            let text = String::from_utf8(data).unwrap();
            changed += text.matches("Target=\"../").count();
            data = text.replace("Target=\"../", "Target=\"/xl/").into_bytes();
        }
        out.start_file(name, zip::write::FileOptions::default()).unwrap();
        out.write_all(&data).unwrap();
    }
    assert!(changed >= 3);
    out.finish().unwrap().into_inner()
}

#[test]
fn check_book_opens_with_both_kinds_of_targets() {
    let bytes = include_bytes!("../../../../docs/test-files/ENS-Table-проверка.xlsx");
    for data in [bytes.to_vec(), with_absolute_targets(bytes)] {
        let book = load_from_xlsx_bytes(&data, "x", "en", "UTC").unwrap();
        let sheet = book.worksheets.iter().find(|w| w.name == "Объекты").unwrap();
        assert_eq!(sheet.comments.len(), 1);
        assert!(!book.tables.is_empty());
    }
}
