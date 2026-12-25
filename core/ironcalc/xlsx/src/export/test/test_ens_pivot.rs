// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office: сводные таблицы переживают «открыть → сохранить → открыть».
#![allow(clippy::unwrap_used)]

use std::io::Read;

use crate::export::save_to_xlsx;
use crate::import::load_from_xlsx;
use ironcalc_base::Model;

fn part(name: &str, path: &str) -> Option<String> {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(name).unwrap()).unwrap();
    let mut text = String::new();
    zip.by_name(path).ok()?.read_to_string(&mut text).unwrap();
    Some(text)
}

fn example() -> Model<'static> {
    let workbook = load_from_xlsx("tests/example.xlsx", "en", "UTC", "en")
        .unwrap()
        .workbook;
    Model::from_workbook(workbook, "en").unwrap()
}

fn saved(model: &Model, name: &str) -> String {
    let _ = std::fs::remove_file(name);
    save_to_xlsx(model, name).unwrap();
    name.to_string()
}

#[test]
fn test_ens_pivot_round_trip() {
    let model = example();
    assert_eq!(model.workbook.ens_pivot_caches.len(), 1);
    let out = saved(&model, "temp_ens_pivot.xlsx");
    let table = part(&out, "xl/pivotTables/pivotTable1.xml").unwrap();
    let cache = part(&out, "xl/pivotCache/pivotCacheDefinition1.xml").unwrap();
    let book = part(&out, "xl/workbook.xml").unwrap();
    assert!(part(&out, "xl/pivotCache/pivotCacheRecords1.xml").is_some());
    assert!(table.contains(r#"<location ref="A3:B13""#), "{table}");
    assert!(cache.contains(r#"refreshOnLoad="1""#), "{cache}");
    assert!(
        cache.contains(r#"<worksheetSource name="Table1"/>"#),
        "{cache}"
    );
    assert!(
        book.contains(r#"<pivotCache cacheId="2" r:id="rIdPivotCache1"/>"#),
        "{book}"
    );
    let back = load_from_xlsx(&out, "en", "UTC", "en").unwrap();
    std::fs::remove_file(out).unwrap();
    assert_eq!(back.workbook.ens_pivot_caches.len(), 1);
    let pivots: usize = back
        .workbook
        .worksheets
        .iter()
        .map(|w| w.ens_pivots.len())
        .sum();
    assert_eq!(pivots, 1);
    assert!(!back
        .workbook
        .ens_lost_features
        .iter()
        .any(|f| f == "сводные таблицы"));
}

#[test]
fn test_ens_pivot_moves_with_rows_and_vanishes_when_cleared() {
    let mut model = example();
    let sheet = model
        .workbook
        .worksheets
        .iter()
        .position(|w| !w.ens_pivots.is_empty())
        .unwrap() as u32;
    model.insert_rows(sheet, 1, 2).unwrap();
    model.insert_columns(sheet, 1, 1).unwrap();
    let out = saved(&model, "temp_ens_pivot_moved.xlsx");
    let table = part(&out, "xl/pivotTables/pivotTable1.xml").unwrap();
    assert!(table.contains(r#"<location ref="B5:C15""#), "{table}");
    std::fs::remove_file(out).unwrap();

    model.delete_rows(sheet, 5, 11).unwrap();
    let out = saved(&model, "temp_ens_pivot_cleared.xlsx");
    assert!(part(&out, "xl/pivotTables/pivotTable1.xml").is_none());
    assert!(!part(&out, "xl/workbook.xml")
        .unwrap()
        .contains("pivotCaches"));
    std::fs::remove_file(out).unwrap();
}
