//! ENS-Office: AGGREGATE (АГРЕГАТ), значения — как в Excel.
#![allow(clippy::unwrap_used)]

use crate::test::util::new_empty_model;

#[test]
fn functions_and_options() {
    let mut model = new_empty_model();
    for (i, v) in ["3", "=1/0", "1", "4", "1", "5"].iter().enumerate() {
        model._set(&format!("A{}", i + 1), v);
    }
    model._set("A7", "=SUBTOTAL(9,A3:A6)");
    let cases = [
        ("=AGGREGATE(9,6,A1:A7)", "25"),
        ("=AGGREGATE(9,2,A1:A7)", "14"),
        ("=AGGREGATE(9,4,A3:A7)", "22"),
        ("=AGGREGATE(9,4,A1:A6)", "#DIV/0!"),
        ("=AGGREGATE(1,6,A1:A6)", "2.8"),
        ("=AGGREGATE(2,6,A1:A6)", "5"),
        ("=AGGREGATE(3,4,A1:A6)", "6"),
        ("=AGGREGATE(4,6,A1:A6)", "5"),
        ("=AGGREGATE(12,6,A1:A6)", "3"),
        ("=AGGREGATE(13,6,A1:A6)", "1"),
        ("=AGGREGATE(14,6,A1:A6,2)", "4"),
        ("=AGGREGATE(15,6,A1:A6,3)", "3"),
        ("=AGGREGATE(16,6,A1:A6,0.5)", "3"),
        ("=AGGREGATE(17,6,A1:A6,1)", "1"),
        ("=AGGREGATE(19,6,A1:A6,3)", "4.5"),
        // Форма с массивом: ошибки от деления на «ложь» пропускаются.
        ("=AGGREGATE(15,6,A3:A6/(A3:A6>1),1)", "4"),
        ("=AGGREGATE(14,6,A1:A6,9)", "#NUM!"),
        ("=AGGREGATE(20,6,A1:A6)", "#VALUE!"),
        ("=SUBTOTAL(9,A3:A7)", "11"),
    ];
    for (i, (formula, _)) in cases.iter().enumerate() {
        model._set(&format!("C{}", i + 1), formula);
    }
    model.evaluate();
    for (i, (formula, expected)) in cases.iter().enumerate() {
        assert_eq!(
            model._get_text(&format!("C{}", i + 1)),
            *expected,
            "{formula}"
        );
    }
}

#[test]
fn hidden_rows_and_whole_columns() {
    let mut model = new_empty_model();
    model._set("A1", "1");
    model._set("A2", "2");
    model._set("A3", "4");
    model._set("B1", "=AGGREGATE(9,5,A:A)");
    model._set("B3", "=AGGREGATE(9,4,A:A)");
    model.workbook.worksheets[0]
        .set_row_hidden(2, true)
        .unwrap();
    model.evaluate();
    assert_eq!(model._get_text("B1"), "5");
    assert_eq!(model._get_text("B3"), "7");
    assert_eq!(model._get_formula("B1"), "=AGGREGATE(9,5,A:A)");
}
