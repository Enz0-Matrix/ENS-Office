//! ENS-Office: книга с полными путями в связях листа (так пишет openpyxl) открывается вместе с примечаниями.
#![allow(clippy::unwrap_used)]

use ironcalc::import::load_from_xlsx_bytes;

#[test]
fn check_book_opens() {
    let bytes = include_bytes!("../../../../docs/test-files/ENS-Table-проверка.xlsx");
    let book = load_from_xlsx_bytes(bytes, "x", "en", "UTC").unwrap();
    let sheet = book.worksheets.iter().find(|w| w.name == "Объекты").unwrap();
    assert_eq!(sheet.comments.len(), 1);
    assert!(!book.tables.is_empty());
}
