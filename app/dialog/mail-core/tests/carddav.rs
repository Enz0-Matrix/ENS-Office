// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка на настоящем сервере CardDAV (Radicale): `sh tests/radicale/start.sh /tmp/ens-dav`, затем
// `ENS_CARDDAV_TEST=1 cargo test --test carddav`. Без переменной проверки пропускаются.
use ens_dialog_mail::carddav_fetch;

fn on() -> bool { std::env::var("ENS_CARDDAV_TEST").is_ok() }
const URL: &str = "http://127.0.0.1:10180/";

#[test]
fn reads_all_cards_by_server_address_or_book_address() {
    if !on() { return; }
    for url in [URL, "http://127.0.0.1:10180/me/book/"] {
        let books = carddav_fetch(url, "me", "testpass").unwrap();
        assert_eq!(books.len(), 1, "{url}");
        assert_eq!(books[0].name, "Рабочие");
        assert_eq!(books[0].vcards.len(), 2);
        assert!(books[0].vcards.iter().any(|v| v.contains("Анна Соколова") && v.contains("anna@example.test")));
    }
}

#[test]
fn wrong_password_is_reported_without_it() {
    if !on() { return; }
    let e = carddav_fetch(URL, "me", "wrongpass").unwrap_err();
    assert!(e.contains("вход не выполнен") && !e.contains("wrongpass"), "{e}");
}
