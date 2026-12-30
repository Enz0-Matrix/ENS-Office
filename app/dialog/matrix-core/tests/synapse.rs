// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка на настоящем сервере Matrix. Запуск: ENS_MATRIX_URL=http://127.0.0.1:8008,
// пользователи proba и proba2 с паролем testpass на сервере ens.test. Без переменной пропускается.
use ens_dialog_matrix::Chat;

#[tokio::test(flavor = "current_thread")]
async fn two_users_talk() {
    let Ok(url) = std::env::var("ENS_MATRIX_URL") else { return };
    let dir = std::env::temp_dir().join(format!("ens-matrix-test-{}", std::process::id()));
    let (da, db) = (dir.join("a"), dir.join("b"));
    let a = Chat::login(&url, "proba", "testpass", &da, "k").await.unwrap();
    let b = Chat::login(&url, "proba2", "testpass", &db, "k").await.unwrap();
    assert!(Chat::login(&url, "proba", "wrong", &dir.join("c"), "k").await.is_err());

    let room = a.create_room("Отдел кадров", &["@proba2:ens.test"]).await.unwrap();
    b.sync().await.unwrap();
    assert!(b.rooms().await.unwrap().iter().any(|r| r.id == room && r.invited && r.name == "Отдел кадров"));
    b.join(&room).await.unwrap();
    b.sync().await.unwrap();
    a.sync().await.unwrap();
    a.send(&room, "Добрый день").await.unwrap();
    b.send(&room, "Здравствуйте").await.unwrap();
    b.sync().await.unwrap();

    let seen = b.history(&room, 50).await.unwrap();
    let texts: Vec<(&str, bool)> = seen.iter().map(|m| (m.text.as_str(), m.mine)).collect();
    assert_eq!(texts, [("Добрый день", false), ("Здравствуйте", true)]);

    // Файл: отправка, сохранение, замена только выбранного пути.
    let src = dir.join("Акт сверки.bin");
    std::fs::write(&src, [7u8; 4096]).unwrap();
    a.send_file(&room, &src).await.unwrap();
    b.sync().await.unwrap();
    let file = b.history(&room, 50).await.unwrap().pop().unwrap();
    assert_eq!((file.kind, file.text.as_str(), file.size), ("file", "Акт сверки.bin", Some(4096)));
    let dest = dir.join("saved.bin");
    b.save_file(&room, &file.id, &dest).await.unwrap();
    assert_eq!(std::fs::read(&dest).unwrap(), [7u8; 4096]);

    // Сеанс восстанавливается без пароля.
    let session = a.session().unwrap();
    drop(a);
    let a = Chat::restore(&url, session, &da, "k").await.unwrap();
    a.sync().await.unwrap();
    assert_eq!(a.history(&room, 50).await.unwrap().len(), 3);

    // Личная беседа: по короткому имени, повторно та же, с приглашением; незнакомцу не пишем.
    assert!(a.direct("nobody").await.unwrap_err().contains("не найден"));
    assert!(a.direct("proba").await.is_err());
    let dm = a.direct("proba2").await.unwrap();
    a.sync().await.unwrap();
    assert_eq!(a.direct("@proba2:ens.test").await.unwrap(), dm);
    b.sync().await.unwrap();
    assert!(b.rooms().await.unwrap().iter().any(|r| r.id == dm && r.invited && r.direct));
    b.join(&dm).await.unwrap();
    b.sync().await.unwrap();
    a.sync().await.unwrap();
    // Непрочитанное и отметка о прочтении.
    a.send(&dm, "лично").await.unwrap();
    b.sync().await.unwrap();
    let got = b.history(&dm, 10).await.unwrap();
    let last = got.last().unwrap();
    assert_eq!(last.text, "лично");
    assert!(b.rooms().await.unwrap().iter().any(|r| r.id == dm && r.unread > 0), "есть непрочитанное");
    b.read(&dm, &last.id).await.unwrap();
    b.sync().await.unwrap();
    assert!(b.rooms().await.unwrap().iter().any(|r| r.id == dm && r.unread == 0), "после отметки непрочитанных нет");
    // Выход и повторное приглашение.
    b.leave(&room).await.unwrap();
    b.sync().await.unwrap();
    assert!(!b.rooms().await.unwrap().iter().any(|r| r.id == room));
    a.sync().await.unwrap();
    a.invite(&room, "proba2").await.unwrap();
    b.sync().await.unwrap();
    assert!(b.rooms().await.unwrap().iter().any(|r| r.id == room && r.invited));

    a.logout().await.unwrap();
    b.logout().await.unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
}
