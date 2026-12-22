// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office (ADR-039): значение функции VBA, сохранённое в файле, не заменяется на `#NAME?` при пересчёте.
#![allow(clippy::unwrap_used)]

use crate::test::util::new_empty_model;
use crate::types::{Cell, FormulaValue, RawPart};
use crate::Model;

fn with_macros() -> Model<'static> {
    let mut model = new_empty_model();
    model.workbook.ens_vba_parts.push(RawPart { path: "xl/vbaProject.bin".to_string(), data: vec![1] });
    model
}

/// Как после чтения файла: формула с сохранённым значением.
fn cache(model: &mut Model, row: i32, column: i32, value: f64) {
    let cell = model.workbook.worksheets[0].cell_mut(row, column).unwrap();
    match cell {
        Cell::CellFormula { v, .. } | Cell::ArrayFormula { v, .. } => *v = FormulaValue::Number(value),
        other => panic!("не формула: {other:?}"),
    }
}

#[test]
fn cached_value_of_vba_function_survives_evaluation() {
    let mut model = with_macros();
    model._set("A1", "2");
    model._set("B1", "=MyUdf(A1)");
    model._set("C1", "=B1+1");
    model._set("D1", "=IFERROR(MyUdf(A1), 0)");
    model._set("E1", "=SUM(A1) + MyUdf(A1)");
    model.evaluate();
    // Набрано заново без сохранённого значения: честная ошибка имени.
    assert_eq!(model._get_text("B1"), "#NAME?");
    cache(&mut model, 1, 2, 40.0);
    cache(&mut model, 1, 4, 41.0);
    cache(&mut model, 1, 5, 42.0);
    model.evaluate();
    assert_eq!(model._get_text("B1"), "40");
    assert_eq!(model._get_text("C1"), "41", "зависимые читают сохранённое");
    assert_eq!(model._get_text("D1"), "41", "IFERROR не подменяет сохранённое");
    assert_eq!(model._get_text("E1"), "42");
    // Изменение аргумента не стирает значение: посчитать нечем.
    model._set("A1", "3");
    model.evaluate();
    assert_eq!(model._get_text("B1"), "40");
    // Обычные функции пересчитываются как всегда.
    model._set("F1", "=A1*10");
    model.evaluate();
    assert_eq!(model._get_text("F1"), "30");
}

#[test]
fn unknown_function_without_macros_is_name_error_as_before() {
    let mut model = new_empty_model();
    model._set("B1", "=MyUdf(1)");
    model.evaluate();
    cache(&mut model, 1, 2, 40.0);
    model.evaluate();
    assert_eq!(model._get_text("B1"), "#NAME?");
}
