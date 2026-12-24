// SPDX-License-Identifier: AGPL-3.0-or-later
use ens_dialog_mail::{tasks_log, Change};

#[test]
fn journal_is_encrypted_append_only_and_survives_a_wrong_key() {
    let dir = std::env::temp_dir().join(format!("ens-tasks-{}", std::process::id()));
    std::env::set_var("ENS_DIALOG_CACHE", &dir);
    std::env::set_var("ENS_DIALOG_CACHE_KEY", "11".repeat(32));
    let c = |uid: &str, at: i64, v: &str| Change { uid: uid.into(), task: "t1".into(), at, author: "me@ens.test".into(), field: "title".into(), value: v.into() };
    assert_eq!(tasks_log(&[c("b", 2, "Договор с Ромашкой")]).unwrap().len(), 1);
    let all = tasks_log(&[c("a", 1, "Договор"), c("b", 2, "повтор не меняет")]).unwrap();
    assert_eq!(all.iter().map(|x| x.value.as_str().unwrap()).collect::<Vec<_>>(), ["Договор", "Договор с Ромашкой"]);
    let file = dir.join("tasks.db");
    let bytes = std::fs::read(&file).unwrap();
    assert!(!bytes.windows(14).any(|w| w == "Договор".as_bytes()), "на диске нет открытого текста");
    std::env::set_var("ENS_DIALOG_CACHE_KEY", "22".repeat(32));
    assert!(tasks_log(&[]).is_err());
    assert_eq!(std::fs::read(&file).unwrap(), bytes, "чужим ключом файл не тронут");
    std::fs::remove_dir_all(&dir).ok();
}
