// SPDX-License-Identifier: AGPL-3.0-or-later
//! Проверочная программа: читает настройки из JSON на стандартном входе (пароль не попадает в командную строку)
//! и печатает папки и последние письма в JSON. Только чтение. Пример: `echo '{...}' | dialog-imap`.
use ens_dialog_mail::{fetch_folder, Account};
use serde::Deserialize;
use std::io::Read;

#[derive(Deserialize)]
struct Req {
    #[serde(flatten)]
    account: Account,
    #[serde(default = "inbox")]
    folder: String,
    #[serde(default = "fifty")]
    limit: usize,
}
fn inbox() -> String { "INBOX".into() }
fn fifty() -> usize { 50 }

fn main() {
    let mut s = String::new();
    std::io::stdin().read_to_string(&mut s).ok();
    let req: Req = match serde_json::from_str(&s) {
        Ok(r) => r,
        Err(e) => { eprintln!("неверные настройки: {e}"); std::process::exit(2); }
    };
    match fetch_folder(&req.account, &req.folder, req.limit) {
        Ok((folders, mails)) => println!("{}", serde_json::json!({ "folders": folders, "mails": mails })),
        Err(e) => { eprintln!("{e}"); std::process::exit(1); }
    }
}
