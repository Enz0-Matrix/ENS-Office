// SPDX-License-Identifier: AGPL-3.0-or-later
// Копия писем на диске: запись, чтение, поиск по-русски, удаление пропавших на сервере.
use ens_dialog_mail::{mail_cache, parse_mail};
use serde_json::{json, Value};

fn mail(id: &str, day: u32, subject: &str, body: &str) -> Value {
    let raw = format!("Message-ID: <{id}>\r\nFrom: Анна <anna@x.test>\r\nTo: me@ens.test\r\nDate: {day} Dec 2026 10:00:00 +0300\r\nSubject: {subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n{body}\r\n");
    serde_json::to_value(parse_mail(raw.as_bytes(), id, false, "me@ens.test", false, 1)).unwrap()
}

#[test]
fn stores_loads_searches_and_forgets() {
    let dir = std::env::temp_dir().join(format!("ens-cache-{}", std::process::id()));
    std::env::set_var("ENS_DIALOG_CACHE", &dir);
    let a = "me@ens.test@imap.x:993";
    let folders = json!([{ "name": "INBOX", "path": "INBOX", "special": "inbox", "delim": "/", "total": 2, "unseen": 0 }]);
    let call = |op: &str, args: Value| mail_cache(a, op, &args).unwrap();
    call("put", json!({ "folder": "INBOX", "folders": folders, "mails": [mail("a@x", 1, "Отчёт за ноябрь", "Сверьте цифры по закупкам"), mail("b@x", 2, "Смета", "Договор \"поставки\" OR (скобки)")] }));
    let got = call("load", json!({ "folder": "INBOX" }));
    assert_eq!(got["mails"].as_array().unwrap().len(), 2);
    assert_eq!(got["mails"][0]["id"], "b@x", "новые первыми");
    assert_eq!(got["mails"][0]["folder"], "INBOX");
    assert_eq!(got["folders"][0]["name"], "INBOX");

    let found = |q: &str| call("search", json!({ "query": q })).as_array().unwrap().len();
    assert_eq!(found("отчет"), 1, "ё и е равны, начало слова");
    assert_eq!(found("ЗАКУП анна"), 1);
    assert_eq!(found("поставки OR (скобки)"), 1, "знаки запроса не ломают поиск");
    assert_eq!(found("нетакого"), 0);
    assert_eq!(found("  "), 0);

    // Повторная запись не плодит копии; пропавшее за период письмо убирается.
    call("put", json!({ "folder": "INBOX", "mails": [mail("a@x", 1, "Отчёт за ноябрь", "новый текст")], "since": 0 }));
    assert_eq!(call("load", json!({ "folder": "INBOX" }))["mails"].as_array().unwrap().len(), 1);
    assert_eq!(found("смета"), 0);
    assert_eq!(found("закупкам"), 0);
    call("remove", json!({ "folder": "INBOX", "id": "a@x" }));
    assert_eq!(found("отчет"), 0);
    call("forget", json!({}));
    call("forget", json!({}));
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    std::fs::remove_dir_all(&dir).unwrap();
}
