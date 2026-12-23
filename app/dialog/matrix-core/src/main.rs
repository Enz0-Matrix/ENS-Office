// SPDX-License-Identifier: AGPL-3.0-or-later
//! Проба M0 (ADR-038): собирается ли matrix-rust-sdk под glibc 2.17 и что отвечает сервер.
//! Запуск: `matrix-probe http://сервер:порт [пользователь пароль]`. Пароль не сохраняется.
use matrix_sdk::Client;

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let url = args.next().ok_or("укажите адрес сервера Matrix")?;
    let client = Client::builder().homeserver_url(url).build().await?;
    let versions = client.server_versions().await?;
    println!("Сервер отвечает, версий протокола: {}", versions.len());
    if let (Some(user), Some(pass)) = (args.next(), args.next()) {
        client.matrix_auth().login_username(&user, &pass).send().await?;
        println!("Вход выполнен: {}", client.user_id().map(|u| u.to_string()).unwrap_or_default());
        client.matrix_auth().logout().await?;
    }
    Ok(())
}
