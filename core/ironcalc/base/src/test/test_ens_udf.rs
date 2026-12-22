// SPDX-License-Identifier: AGPL-3.0-or-later
//! ENS-Office (ADR-039): функции пользователя в формулах.
#![allow(clippy::unwrap_used)]

use std::cell::RefCell;
use std::rc::Rc;

use crate::test::util::new_empty_model;
use crate::udf::{UdfArg, UdfValue};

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
        Rc::new(move |name, args| {
            assert_eq!(name, "моясумма");
            *seen.borrow_mut() += 1;
            Some(UdfValue::Number(sum_args(args)))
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
        Rc::new(|name, _| match name {
            "ряд" => Some(UdfValue::Array(vec![vec![UdfValue::Number(1.0), UdfValue::Number(2.0)]])),
            "сбой" => Some(UdfValue::Error { error: "ошибка в макросе".to_string() }),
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
