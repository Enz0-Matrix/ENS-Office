// SPDX-License-Identifier: AGPL-3.0-or-later
//! Пароль в системной ключнице: Secret Service (GNOME Keyring, KWallet) в Linux, диспетчер учётных данных в Windows.
//! Пишем только по явному согласию пользователя; на диск в открытом виде пароль не попадает.
use crate::Account;

/// `op`: "get" (вернуть сохранённый пароль или None), "set" (сохранить `account.pass`), "delete" (забыть).
/// Запись привязана к имени, серверу и порту: пароль не подставится другому серверу.
#[cfg(any(target_os = "linux", windows))]
pub fn secret(account: &Account, op: &str) -> Result<Option<String>, String> {
    use keyring::{Entry, Error};
    let fail = |e: Error| format!("системная ключница недоступна: {e}");
    let entry = Entry::new("ENS-Dialog", &format!("{}@{}:{}", account.user, account.host.to_lowercase(), account.port)).map_err(fail)?;
    match op {
        "get" => match entry.get_password() {
            Ok(p) => Ok(Some(p)),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(fail(e)),
        },
        "set" => entry.set_password(&account.pass).map(|()| None).map_err(fail),
        "delete" => match entry.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(fail(e)),
        },
        _ => Err("неизвестное действие с ключницей".into()),
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
pub fn secret(_account: &Account, _op: &str) -> Result<Option<String>, String> {
    Err("системная ключница на этой системе пока не поддерживается".into())
}
