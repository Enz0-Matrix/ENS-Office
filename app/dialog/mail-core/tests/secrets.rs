// SPDX-License-Identifier: AGPL-3.0-or-later
// Настоящая ключница. Запуск только по ENS_KEYRING_TEST=1 внутри сеанса с Secret Service.
use ens_dialog_mail::{secret, Account};

#[test]
fn keyring_roundtrip() {
    if std::env::var("ENS_KEYRING_TEST").is_err() {
        return;
    }
    let mut a: Account = serde_json::from_str(r#"{"host":"IMAP.ens.test","port":993,"security":"tls","user":"proba","pass":"пароль-1","me":"proba@ens.test"}"#).unwrap();
    secret(&a, "set").unwrap();
    a.pass.clear();
    a.host = "imap.ens.test".into();
    assert_eq!(secret(&a, "get").unwrap().as_deref(), Some("пароль-1"));
    a.port = 143;
    assert_eq!(secret(&a, "get").unwrap(), None, "другой порт: другая запись");
    a.port = 993;
    secret(&a, "delete").unwrap();
    secret(&a, "delete").unwrap();
    assert_eq!(secret(&a, "get").unwrap(), None);
}
