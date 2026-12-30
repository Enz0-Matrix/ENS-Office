// SPDX-License-Identifier: AGPL-3.0-or-later
// Регистрация: закрытая объясняется по-русски, открытая проходится (ENS_MATRIX_URL). С открытой регистрацией
// по коду: `sh tests/synapse/start.sh <каталог> <venv> reg`, ENS_MATRIX_CA и ENS_MATRIX_TOKEN=$(cat <каталог>/token).
use ens_dialog_matrix::{local_name, Entry};

fn dir(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("ens-reg-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    d
}

#[test]
fn names_are_taken_without_server() {
    assert_eq!(local_name("@Ivan.Petrov:example.ru"), "ivan.petrov");
    assert_eq!(local_name(" ivan.petrov "), "ivan.petrov");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn registration_closed_or_by_invitation() {
    let Ok(url) = std::env::var("ENS_MATRIX_URL") else { return };
    let ca = std::env::var_os("ENS_MATRIX_CA").map(std::path::PathBuf::from);
    let open = |name: &str| {
        let (url, ca, d) = (url.clone(), ca.clone(), dir(name));
        async move { Entry::open(&url, ca.as_deref(), &d, "k").await.unwrap() }
    };
    let info = open("info").await.signup_info().await.unwrap();
    let Ok(token) = std::env::var("ENS_MATRIX_TOKEN") else {
        // Обычный тестовый сервер: регистрация закрыта.
        assert!(!info.open && info.reason.contains("администратор"), "{info:?}");
        assert!(open("closed").await.register("novyj", "Parol-12345", "").await.is_err());
        return;
    };
    assert!(info.open && info.token, "{info:?}");
    let e = open("no").await.register("ivan.petrov", "Parol-12345", "").await.err().unwrap();
    assert!(e.contains("код приглашения"), "{e}");
    let e = open("bad").await.register("ivan.petrov", "Parol-12345", "nope").await.err().unwrap();
    assert!(e.contains("код приглашения не принят") || e.contains("не выполнена"), "{e}");
    let chat = open("yes").await.register("Ivan.Petrov", "Parol-12345", &token).await.unwrap();
    assert_eq!(chat.client().user_id().unwrap().localpart(), "ivan.petrov");
    chat.sync().await.unwrap();
    let again = open("again").await.register("ivan.petrov", "Parol-12345", &token).await.err().unwrap();
    assert!(again.contains("занято"), "{again}");
    chat.logout().await.unwrap();
}
