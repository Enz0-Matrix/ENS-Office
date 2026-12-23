// SPDX-License-Identifier: AGPL-3.0-or-later
//! Проба ядра чата: `matrix-probe http://сервер:порт пользователь пароль`. Входит, печатает комнаты и выходит.
use ens_dialog_matrix::Chat;

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [url, user, pass] = args.as_slice() else { return Err("нужны адрес сервера, имя и пароль".into()) };
    let store = std::env::temp_dir().join(format!("matrix-probe-{}", std::process::id()));
    let chat = Chat::login(url, user, pass, &store, "probe").await?;
    chat.sync().await?;
    for room in chat.rooms().await? {
        println!("{} {}", room.id, room.name);
    }
    chat.logout().await?;
    drop(chat);
    std::fs::remove_dir_all(&store).map_err(|e| e.to_string())
}
