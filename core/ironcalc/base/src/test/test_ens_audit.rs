//! ENS-Office: влияющие и зависимые ячейки, «Вычислить формулу».
#![allow(clippy::unwrap_used)]

use crate::test::util::new_empty_model;

#[test]
fn precedents_and_dependents() {
    let mut model = new_empty_model();
    model._set("A1", "1");
    model._set("A2", "2");
    model._set("B1", "=SUM(A1:A2)+A1");
    model._set("C1", "=B1*2");
    model.evaluate();
    assert_eq!(
        model.ens_precedents(0, 1, 2),
        vec![(0, 1, 1, 1, 1), (0, 1, 1, 2, 1)]
    );
    assert_eq!(model.ens_dependents(0, 1, 1), vec![(0, 1, 2)]);
    assert_eq!(model.ens_dependents(0, 1, 2), vec![(0, 1, 3)]);
    assert!(model.ens_precedents(0, 1, 1).is_empty());
}

#[test]
fn steps_keep_parentheses_and_skip_branch() {
    let mut model = new_empty_model();
    model._set("A1", "3");
    model._set("B1", "=IF(A1>2,(A1+1)*2,1/0)");
    model.evaluate();
    let steps = model.ens_evaluate_steps(0, 1, 2).unwrap();
    let parts: Vec<String> = steps
        .steps
        .iter()
        .map(|s| s.formula[s.start..s.end].to_string())
        .collect();
    assert_eq!(parts, ["A1", "3>2", "A1", "3+1", "4*2", "IF(TRUE,8,1/0)"]);
    assert_eq!(steps.result, "8");
}

#[test]
fn steps_reference_arguments_and_ranges() {
    let mut model = new_empty_model();
    model._set("A1", "3");
    model._set("A2", "4");
    model._set("B1", "=ROW(A2)+SUM(A1:A2)");
    model.evaluate();
    let steps = model.ens_evaluate_steps(0, 1, 2).unwrap();
    assert_eq!(steps.steps.len(), 3);
    assert_eq!(steps.result, "9");
}
