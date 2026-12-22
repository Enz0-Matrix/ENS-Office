#![allow(clippy::unwrap_used)]

use std::io::{Cursor, Write};

use crate::ens_vba::read_vba_project;
use crate::ens_vba_write::project_from_xls;

/// Книга `.xls` собирается из проекта тестового `.xlsm`: хранилище переносится под `_VBA_PROJECT_CUR`.
#[test]
fn vba_project_is_extracted_from_xls() {
    let mut book = cfb::CompoundFile::create_with_version(cfb::Version::V3, Cursor::new(Vec::new())).unwrap();
    book.create_stream("/Workbook").unwrap().write_all(&[0; 16]).unwrap();
    assert_eq!(project_from_xls(&book.into_inner().into_inner()).unwrap(), None);

    let mut book = cfb::CompoundFile::create_with_version(cfb::Version::V3, Cursor::new(Vec::new())).unwrap();
    book.create_storage_all("/_VBA_PROJECT_CUR/VBA").unwrap();
    book.create_storage("/_VBA_PROJECT_CUR/UserForm1").unwrap();
    let mut s = book.create_stream("/_VBA_PROJECT_CUR/UserForm1/f").unwrap();
    s.write_all(&[1, 2, 3]).unwrap();
    s.flush().unwrap();
    drop(s);
    let data = project_from_xls(&book.into_inner().into_inner()).unwrap().unwrap();
    let mut out = cfb::CompoundFile::open(Cursor::new(data.clone())).unwrap();
    assert!(out.is_storage("/VBA"));
    let mut form = Vec::new();
    std::io::Read::read_to_end(&mut out.open_stream("/UserForm1/f").unwrap(), &mut form).unwrap();
    assert_eq!(form, [1, 2, 3]);
    // Без потока dir это ещё не проект: чтение отвечает ошибкой, а не падает.
    assert!(read_vba_project(&data).is_err());
}
