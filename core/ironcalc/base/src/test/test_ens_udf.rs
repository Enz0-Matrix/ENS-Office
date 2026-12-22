// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office (ADR-039): функции пользователя в формулах.
#![allow(clippy::unwrap_used)]

use std::cell::RefCell;
use std::rc::Rc;

use crate::test::util::new_empty_model;
use crate::udf::{UdfArg, UdfOutcome, UdfValue};

fn done(value: UdfValue) -> Option<UdfOutcome> {
    Some(UdfOutcome { value, volatile: false })
}

fn sum_args(args: &[UdfArg]) -> f64 {
    let mut total = 0.0;
    for a in args {
        match a {
            UdfArg::Value { value: UdfValue::Number(n) } => total += n,
            UdfArg::Range { values, .. } => {
                for row in values {
                    for v in row {
                        if let UdfValue::Number(n) = v {
                            total += n;
                        }
                    }
                }
            }
            _ => {}
        }
    }
    total
}

#[test]
fn user_function_is_called_and_recalculates_incrementally() {
    let mut model = new_empty_model();
    let calls = Rc::new(RefCell::new(0));
    let seen = Rc::clone(&calls);
    model.set_user_functions(
        &["МояСумма".to_string()],
        Rc::new(move |name, args, _, _| {
            assert_eq!(name, "моясумма");
            *seen.borrow_mut() += 1;
            done(UdfValue::Number(sum_args(args)))
        }),
    );
    model._set("A1", "1");
    model._set("A2", "2");
    model._set("B1", "=МояСумма(A1:A2, 10)");
    model._set("C1", "=МояСумма(A:A)");
    model._set("D1", "=B1*2");
    model.evaluate();
    assert_eq!(model._get_text("B1"), "13");
    assert_eq!(model._get_text("C1"), "3");
    assert_eq!(model._get_text("D1"), "26");
    model._set("A2", "5");
    model._set("A9", "100");
    model.evaluate_incremental();
    assert_eq!(model._get_text("B1"), "16");
    assert_eq!(model._get_text("C1"), "106", "целый столбец видит новые строки");
    assert_eq!(model._get_text("D1"), "32");
    assert!(*calls.borrow() >= 4);
}

#[test]
fn errors_arrays_and_unavailable_handler() {
    let mut model = new_empty_model();
    model.set_user_functions(
        &["Ряд".to_string(), "Сбой".to_string(), "Нет".to_string()],
        Rc::new(|name, _, _, _| match name {
            "ряд" => done(UdfValue::Array(vec![vec![UdfValue::Number(1.0), UdfValue::Number(2.0)]])),
            "сбой" => done(UdfValue::Error { error: "ошибка в макросе".to_string() }),
            _ => None,
        }),
    );
    model._set("A1", "=Ряд()");
    model._set("A2", "=Сбой()");
    model._set("A3", "=Нет()");
    model._set("A4", "=Сбой(1/0)");
    model.evaluate();
    assert_eq!(model._get_text("A1"), "1");
    assert_eq!(model._get_text("B1"), "2");
    assert_eq!(model._get_text("A2"), "#VALUE!");
    assert_eq!(model._get_text("A3"), "#NAME?");
    assert_eq!(model._get_text("A4"), "#DIV/0!");
    model.clear_user_functions();
    model.evaluate();
    assert_eq!(model._get_text("A2"), "#NAME?");
}

/// Функция читает ячейку мимо аргументов: как в Excel, это не зависимость, если она не изменчивая.
#[test]
fn reads_outside_arguments_follow_excel_recalculation() {
    let mut model = new_empty_model();
    model.set_user_functions(
        &["Ставка".to_string(), "Живая".to_string(), "Себя".to_string()],
        Rc::new(|name, _, context, read| {
            if name == "себя" {
                let v = read(context.sheet, context.row, context.column, context.row, context.column)?;
                return done(v[0][0].clone());
            }
            let v = read(context.sheet, 1, 1, 1, 1)?;
            Some(UdfOutcome { value: v[0][0].clone(), volatile: name == "живая" })
        }),
    );
    // A1 — формула ниже по порядку обхода: читается вычисленной по требованию.
    model._set("B1", "=Ставка()");
    model._set("C1", "=Живая()");
    model._set("A1", "=A2*2");
    model._set("A2", "10");
    model.evaluate();
    assert_eq!(model._get_text("B1"), "20");
    assert_eq!(model._get_text("C1"), "20");
    model._set("A2", "50");
    model.evaluate_incremental();
    assert_eq!(model._get_text("A1"), "100");
    assert_eq!(model._get_text("C1"), "100", "изменчивая пересчитана");
    assert_eq!(model._get_text("B1"), "20", "неизменчивая без изменения аргументов не пересчитывается");
    model.evaluate();
    assert_eq!(model._get_text("B1"), "100", "полный пересчёт берёт новое");
    model._set("D1", "=Себя()");
    model.evaluate();
    assert!(model._get_text("D1").starts_with('#'), "чтение своей ячейки: ошибка, а не зависание: {}", model._get_text("D1"));
}
