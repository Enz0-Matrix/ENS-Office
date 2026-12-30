// SPDX-License-Identifier: AGPL-3.0-or-later
// Ключ восстановления и подтверждение устройства на настоящем сервере (ENS_MATRIX_URL, пользователи proba, proba2).
use ens_dialog_matrix::Chat;
use matrix_sdk::encryption::verification::{SasState, VerificationRequestState};

fn dir(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("ens-keys-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    d
}

async fn last_text(chat: &Chat, room: &str) -> (String, String) {
    for _ in 0..20 {
        chat.sync().await.unwrap();
        let list = chat.history(room, 20).await.unwrap();
        let m = list.iter().rev().find(|m| m.kind == "text" || m.kind == "locked").unwrap();
        if m.kind == "text" {
            return (m.kind.into(), m.text.clone());
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    ("locked".into(), String::new())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn recovery_key_and_verification() {
    let Ok(url) = std::env::var("ENS_MATRIX_URL") else { return };
    // Свой пользователь: ключи восстановления у учётной записи одни на все устройства.
    let user = std::env::var("ENS_MATRIX_KEYS_USER").unwrap_or_else(|_| "keys".into());
    // На сервере без этого пользователя проверять нечего (свой сценарий: `tests/synapse/start.sh`).
    let Ok(first) = Chat::login(&url, &user, "testpass", &dir("a"), "k").await else {
        eprintln!("пропущено: на сервере нет пользователя {user}");
        return;
    };
    first.sync().await.unwrap();
    assert_eq!(first.keys().await.unwrap().recovery, "off");
    let room = first.direct("proba2").await.unwrap();
    first.sync().await.unwrap();
    first.send(&room, "секрет до переустановки").await.unwrap();
    let key = first.create_recovery_key().await.unwrap();
    assert!(key.len() > 20);
    let k = first.keys().await.unwrap();
    assert_eq!((k.recovery, k.verified), ("ok", true));
    assert!(first.create_recovery_key().await.unwrap_err().contains("уже создан"), "второй раз прежний ключ не заменяется");

    // Новый компьютер: прежнее не читается, пока не введён ключ.
    let second = Chat::login(&url, &user, "testpass", &dir("b"), "k").await.unwrap();
    second.sync().await.unwrap();
    let k = second.keys().await.unwrap();
    assert_eq!((k.recovery, k.verified), ("needed", false));
    let list = second.history(&room, 20).await.unwrap();
    assert!(list.iter().any(|m| m.kind == "locked"), "без ключа сообщение закрыто");
    assert!(second.recover("EsTc 1111 2222 3333").await.unwrap_err().contains("не подошёл"));
    second.recover(&key).await.unwrap();
    assert_eq!(last_text(&second, &room).await.1, "секрет до переустановки");
    assert!(second.keys().await.unwrap().verified);

    // Третье устройство подтверждается с первого по картинкам.
    let third = Chat::login(&url, &user, "testpass", &dir("c"), "k").await.unwrap();
    // Первое устройство узнаёт о новом (как Element, который всегда на связи).
    for _ in 0..3 {
        third.sync().await.unwrap();
        first.sync().await.unwrap();
    }
    third.verify_start().await.unwrap();
    let me = first.client().user_id().unwrap().to_owned();
    let mut request = None;
    for _ in 0..40 {
        first.sync().await.unwrap();
        third.sync().await.unwrap();
        // Первое устройство играет роль Element: находит входящий запрос.
        if let Some(flow) = third_flow(&third).await {
            request = first.client().encryption().get_verification_request(&me, &flow).await;
        }
        if request.is_some() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    }
    let request = request.expect("запрос дошёл до первого устройства");
    request.accept().await.unwrap();
    let (mut confirmed, mut done) = (false, false);
    for _ in 0..80 {
        let ours = third.verify_poll().await.unwrap();
        first.sync().await.unwrap();
        if let VerificationRequestState::Transitioned { verification } = request.state() {
            let sas = verification.sas().unwrap();
            if matches!(sas.state(), SasState::Started { .. }) && !sas.we_started() {
                sas.accept().await.unwrap();
            }
            if ours.state == "emoji" && !confirmed {
                if let Some(theirs) = sas.emoji() {
                    let a: Vec<String> = ours.emoji.iter().map(|e| e.symbol.clone()).collect();
                    let b: Vec<String> = theirs.iter().map(|e| e.symbol.to_string()).collect();
                    assert_eq!(a, b, "картинки совпадают");
                    third.verify_confirm().await.unwrap();
                    sas.confirm().await.unwrap();
                    confirmed = true;
                }
            }
        }
        if ours.state == "done" {
            done = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    }
    assert!(confirmed && done, "подтверждение прошло: {confirmed} {done}");
    for _ in 0..20 {
        third.sync().await.unwrap();
        if third.keys().await.unwrap().verified {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    assert!(third.keys().await.unwrap().verified);
    for c in [first, second, third] {
        let _ = c.logout().await;
    }
}

async fn third_flow(chat: &Chat) -> Option<String> {
    chat.flow()
}
