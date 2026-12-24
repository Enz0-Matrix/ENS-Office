// SPDX-License-Identifier: AGPL-3.0-or-later
// Ключ копии в настоящей системной ключнице. Запуск: ENS_KEYRING_TEST=1 внутри сеанса с Secret Service.
use ens_dialog_mail::mail_cache;
use serde_json::json;

#[test]
fn key_lives_in_keyring() {
    if std::env::var("ENS_KEYRING_TEST").is_err() {
        return;
    }
    let dir = std::env::temp_dir().join(format!("ens-cache-kr-{}", std::process::id()));
    std::env::set_var("ENS_DIALOG_CACHE", &dir);
    std::env::remove_var("ENS_DIALOG_CACHE_KEY");
    let a = "kr@ens.test@imap.x:993";
    mail_cache(a, "put", &json!({ "folder": "INBOX", "mails": [] })).unwrap();
    assert_eq!(mail_cache(a, "load", &json!({ "folder": "INBOX" })).unwrap()["mails"], json!([]));
    mail_cache(a, "forget", &json!({})).unwrap();
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    std::fs::remove_dir_all(&dir).unwrap();
}
