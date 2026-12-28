// SPDX-License-Identifier: AGPL-3.0-or-later
//! Уже скачанные письма: чтобы «Обновить», новое письмо и следующий запуск не качали папку заново вместе с
//! вложениями. Письмо на сервере под своим номером (UID) не меняется; меняются только пометки, а их берём свежими.
//! Узнаём письмо по паре «номер и Message-ID»: если номера в папке переназначены, письмо скачается заново.
//! Сначала смотрим в память (пока программа открыта), потом в зашифрованную копию на диске, если она ведётся.

use std::collections::HashMap;
use std::sync::Mutex;

use crate::{cache, Mail};

/// Больше столько писем в памяти не держим.
const LIMIT: usize = 20_000;
/// (учётная запись, папка, номер письма).
type Key = (String, String, u32);
static SEEN: Mutex<Option<HashMap<Key, Mail>>> = Mutex::new(None);

/// Письма из `wanted` (номер, Message-ID), которые скачивать не нужно.
pub(crate) fn find(account: &str, folder: &str, wanted: &[(u32, String)]) -> HashMap<u32, Mail> {
    let mut found = HashMap::new();
    let mut rest = Vec::new();
    {
        let mut all = SEEN.lock().unwrap_or_else(|e| e.into_inner());
        let all = all.get_or_insert_with(HashMap::new);
        for (uid, id) in wanted {
            match all.get(&(account.to_string(), folder.to_string(), *uid)).filter(|m| &m.id == id) {
                Some(m) => {
                    found.insert(*uid, m.clone());
                }
                None => rest.push((*uid, id.clone())),
            }
        }
    }
    if !rest.is_empty() {
        found.extend(cache::known(account, folder, &rest));
    }
    found
}

pub(crate) fn remember(account: &str, folder: &str, mails: &[Mail]) {
    let mut all = SEEN.lock().unwrap_or_else(|e| e.into_inner());
    let all = all.get_or_insert_with(HashMap::new);
    if all.len() + mails.len() > LIMIT {
        all.clear();
    }
    for m in mails {
        all.insert((account.to_string(), folder.to_string(), m.uid), m.clone());
    }
}

/// Забыть всё про учётную запись (копию на компьютере удалили).
pub(crate) fn forget(account: &str) {
    if let Some(all) = SEEN.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        all.retain(|k, _| k.0 != account);
    }
}
