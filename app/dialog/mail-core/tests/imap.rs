// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка на настоящем IMAP-сервере (Dovecot): `sh tests/dovecot/start.sh /tmp/ens-dovecot`, затем
// `ENS_IMAP_TEST=1 cargo test --test imap`. Без переменной проверки пропускаются.
use ens_dialog_mail::{connect, fetch_folder, Account, Security};

fn acc(pass: &str) -> Account {
    Account { host: "127.0.0.1".into(), port: 10143, security: Security::None, user: "me@ens.test".into(), pass: pass.into(), me: "me@ens.test".into() }
}
fn on() -> bool { std::env::var("ENS_IMAP_TEST").is_ok() }

#[test]
fn reads_inbox_and_sent_read_only() {
    if !on() { return; }
    let (folders, mails) = fetch_folder(&acc("testpass"), "INBOX", 50).unwrap();
    assert!(folders.iter().any(|f| f.name == "Отправленные" && f.special.as_deref() == Some("sent")), "русская папка и её роль: {folders:?}");
    assert_eq!(mails.len(), 3);
    let b1 = mails.iter().find(|m| m.id == "b1@example.test").unwrap();
    assert_eq!(b1.in_reply_to.as_deref(), Some("a1@example.test"));
    assert_eq!(b1.from.name, "Борис Лебедев");
    assert!(b1.unread, "BODY.PEEK не должен ставить «прочитано»");
    let d1 = mails.iter().find(|m| m.id == "d1@example.test").unwrap();
    assert!(d1.html.as_deref().unwrap_or("").contains("<script>"), "HTML сохраняется как есть, чистит его интерфейс");
    let (_, sent) = fetch_folder(&acc("testpass"), "Отправленные", 50).unwrap();
    assert_eq!(sent.len(), 1);
    assert!(sent[0].mine);
    assert_eq!(sent[0].references, vec!["a1@example.test", "b1@example.test"]);
}

#[test]
fn second_read_still_unread() {
    if !on() { return; }
    let (_, first) = fetch_folder(&acc("testpass"), "INBOX", 50).unwrap();
    let (_, second) = fetch_folder(&acc("testpass"), "INBOX", 50).unwrap();
    assert!(first.iter().all(|m| m.unread) && second.iter().all(|m| m.unread), "программа ничего не меняет на сервере");
}

#[test]
fn limit_returns_latest() {
    if !on() { return; }
    let (_, two) = fetch_folder(&acc("testpass"), "INBOX", 2).unwrap();
    assert_eq!(two.len(), 2);
}

#[test]
fn wrong_password_is_reported_in_russian() {
    if !on() { return; }
    let e = connect(&acc("wrong")).err().unwrap();
    assert!(e.contains("вход не выполнен"), "{e}");
    assert!(!e.contains("wrong"), "пароль не попадает в сообщение");
}
