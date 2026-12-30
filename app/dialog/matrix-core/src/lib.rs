// SPDX-License-Identifier: AGPL-3.0-or-later
//! Ядро чата ENS-Dialog (ADR-038, этап M1): вход, комнаты, чтение и отправка сообщений по протоколу Matrix.
//! Пароль нужен только при входе и нигде не сохраняется. Ключи шифрования и состояние лежат в SQLite
//! в папке `store`, зашифрованной ключом `store_key`. Токен сеанса вызывающий хранит в системной ключнице.

use std::path::Path;

use matrix_sdk::attachment::{AttachmentConfig, AttachmentInfo, BaseFileInfo};
use matrix_sdk::authentication::matrix::MatrixSession;
use matrix_sdk::media::{MediaFormat, MediaRequestParameters};
use matrix_sdk::config::SyncSettings;
use matrix_sdk::encryption::recovery::RecoveryState;
use matrix_sdk::encryption::verification::{SasState, SasVerification, VerificationRequest, VerificationRequestState};
use matrix_sdk::encryption::{BackupDownloadStrategy, EncryptionSettings};
use matrix_sdk::room::{MessagesOptions, Receipts};
use matrix_sdk::ruma::api::client::account::register;
use matrix_sdk::ruma::api::client::room::create_room;
use matrix_sdk::ruma::api::client::uiaa::{AuthData, AuthType, Dummy, RegistrationToken, Terms as TermsAccepted, UiaaInfo};
use matrix_sdk::ruma::events::room::message::{MessageType, RoomMessageEventContent};
use matrix_sdk::ruma::events::{AnySyncMessageLikeEvent, AnySyncTimelineEvent, SyncMessageLikeEvent};
use matrix_sdk::ruma::{EventId, OwnedRoomId, OwnedUserId, RoomId, UInt, UserId};
use matrix_sdk::{Client, Room};
use serde::Serialize;

pub type Result<T> = std::result::Result<T, String>;

/// Предел размера файла в чате (ADR-038).
pub const FILE_LIMIT: u64 = 70 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct RoomInfo {
    pub id: String,
    pub name: String,
    pub unread: u64,
    /// Приглашение, ещё не принятое.
    pub invited: bool,
    /// Личная беседа двоих.
    pub direct: bool,
}

#[derive(Debug, Serialize)]
pub struct Message {
    pub id: String,
    pub sender: String,
    /// Имя отправителя, как он назвал себя в комнате; пусто, если неизвестно.
    pub name: String,
    pub mine: bool,
    /// Миллисекунды (UTC).
    pub ts: u64,
    /// Пусто у нетекстовых и нерасшифрованных; тогда `kind` объясняет, что это.
    pub text: String,
    /// "text", "file" (`text` это имя файла), "other" или "locked" (нет ключа расшифровки).
    pub kind: &'static str,
    /// Размер файла в байтах, если отправитель его указал.
    pub size: Option<u64>,
}

pub struct Chat {
    client: Client,
    /// Начатое подтверждение этого устройства с другого.
    verify: std::sync::Mutex<Option<String>>,
}

/// Состояние шифрования на этом компьютере.
#[derive(Debug, Serialize)]
pub struct Keys {
    /// "off": ключ восстановления не создан; "needed": создан, но на этом компьютере не введён; "ok"; "unknown".
    pub recovery: &'static str,
    /// Это устройство подтверждено его владельцем.
    pub verified: bool,
}

/// Картинка для сравнения на двух устройствах.
#[derive(Debug, Serialize)]
pub struct Emoji {
    pub symbol: String,
    pub name: String,
}

/// Ход подтверждения: "waiting" (ждём другое устройство), "emoji" (сравните), "done", "cancelled".
#[derive(Debug, Serialize)]
pub struct Verify {
    pub state: &'static str,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub emoji: Vec<Emoji>,
}

fn say<E: std::fmt::Display>(what: &'static str) -> impl Fn(E) -> String {
    move |e| format!("{what}: {e}")
}

/// Все причины ошибки одной строкой: сама библиотека часто пишет только «не удалось отправить запрос».
fn chain(e: &dyn std::error::Error) -> String {
    let mut text = e.to_string();
    let mut cause = e.source();
    while let Some(c) = cause {
        let line = c.to_string();
        if !text.contains(&line) {
            text.push_str(": ");
            text.push_str(&line);
        }
        cause = c.source();
    }
    text
}

/// Понятное объяснение частых причин; исходный текст остаётся в скобках для администратора.
pub fn explain(what: &str, raw: &str) -> String {
    let low = raw.to_lowercase();
    let has = |list: &[&str]| list.iter().any(|x| low.contains(x));
    let hint = if has(&["unknownissuer", "invalid peer certificate", "certificate verify", "notvalidforname", "expired"]) {
        "сертификату сервера нет доверия. Если у организации свой удостоверяющий центр, установите его корневой сертификат в систему или выберите файл сертификата в окне входа"
    } else if has(&["dns error", "failed to lookup", "name or service not known", "no such host"]) {
        "сервер с таким именем не найден: проверьте адрес и подключение к сети"
    } else if has(&["connection refused", "connect error", "unreachable", "timed out", "timeout"]) {
        "сервер не отвечает: проверьте адрес, сеть и VPN"
    } else if has(&["m_user_in_use"]) {
        "это имя уже занято, выберите другое"
    } else if has(&["m_invalid_username"]) {
        "такое имя не подходит: только латинские буквы, цифры, точка, дефис и подчёркивание"
    } else if has(&["m_weak_password", "m_password_"]) {
        "пароль слишком простой для этого сервера: сделайте длиннее, добавьте цифры и знаки"
    } else if has(&["m_user_deactivated"]) {
        "учётная запись отключена администратором"
    } else if has(&["m_limit_exceeded"]) {
        "слишком много попыток, сервер просит подождать несколько минут"
    } else if has(&["m_forbidden", "invalid username", "invalid password"]) {
        "неверное имя или пароль, либо вход по паролю на этом сервере запрещён"
    } else if has(&[".well-known", "supported server name is invalid", "supplied server name is invalid", "m_unrecognized", "deserializ"]) {
        "по этому адресу не найден сервер Matrix: укажите имя организации (example.ru) или полный адрес сервера (https://chat.example.ru)"
    } else {
        return format!("{what}: {raw}");
    };
    format!("{what}: {hint} ({raw})")
}

/// Что ввели в поле «Сервер»: пусто, тогда берётся часть после двоеточия из имени `@имя:сервер`.
/// Пароль без шифрования по сети не уходит: `http://` только для этого компьютера.
pub fn server_of(server: &str, user: &str) -> Result<String> {
    let mut s = server.trim().trim_end_matches('/').to_string();
    if s.is_empty() {
        s = user.trim().strip_prefix('@').and_then(|u| u.split_once(':')).map(|(_, d)| d.to_string()).ok_or("укажите сервер чата или имя целиком: @имя:сервер")?;
    }
    if let Some(rest) = s.strip_prefix("http://") {
        let host = rest.split(['/', ':']).next().unwrap_or("");
        if !matches!(host, "localhost" | "127.0.0.1" | "[") {
            return Err("без шифрования пароль по сети не отправляется: укажите адрес с https://".into());
        }
    }
    Ok(s)
}

async fn build(server: &str, ca: Option<&Path>, store: &Path, store_key: &str, known: bool) -> Result<Client> {
    // Ключи переписки сразу копируются на сервер (зашифрованными), а после восстановления скачиваются все.
    let encryption = EncryptionSettings { auto_enable_cross_signing: true, auto_enable_backups: true, backup_download_strategy: BackupDownloadStrategy::OneShot };
    let mut builder = Client::builder().sqlite_store(store, Some(store_key)).with_encryption_settings(encryption);
    builder = if known { builder.homeserver_url(server) } else { builder.server_name_or_homeserver_url(server) };
    if let Some(file) = ca {
        let data = std::fs::read(file).map_err(say("файл сертификата не прочитан"))?;
        let cert = if data.starts_with(b"-----") { reqwest::Certificate::from_pem(&data) } else { reqwest::Certificate::from_der(&data) };
        builder = builder.add_root_certificates(vec![cert.map_err(say("это не файл сертификата"))?]);
    }
    builder.build().await.map_err(|e| explain("не удалось подключиться к серверу чата", &chain(&e)))
}

/// Что сервер говорит о регистрации новых пользователей.
#[derive(Debug, Serialize)]
pub struct SignUp {
    pub open: bool,
    /// Почему нельзя (по-русски), если `open` ложно.
    pub reason: String,
    /// Нужен код приглашения от администратора.
    pub token: bool,
    /// Правила сервера, с которыми надо согласиться.
    pub terms: Vec<Term>,
}

#[derive(Debug, Serialize)]
pub struct Term {
    pub name: String,
    pub url: String,
}

const CLOSED: &str = "На этом сервере регистрация закрыта: учётную запись заводит администратор.";
const ELSEWHERE: &str = "Этот сервер требует подтверждения, которое программа выполнить не может (почта, телефон или проверка «я не робот»). Зарегистрируйтесь на сайте сервера или в Element, затем войдите здесь.";

/// Шаги регистрации, которые программа умеет пройти.
fn can(stage: &AuthType) -> bool {
    matches!(stage, AuthType::Dummy | AuthType::Terms | AuthType::RegistrationToken)
}

/// Имя без сервера, строчными: сервер заводит только такие.
pub fn local_name(user: &str) -> String {
    user.trim().trim_start_matches('@').split(':').next().unwrap_or("").to_lowercase()
}

fn terms_of(info: &UiaaInfo) -> Vec<Term> {
    let params: serde_json::Value = info.params.as_ref().and_then(|p| serde_json::from_str(p.get()).ok()).unwrap_or_default();
    let policies = params["m.login.terms"]["policies"].as_object().cloned().unwrap_or_default();
    policies
        .values()
        .filter_map(|p| {
            let text = ["ru", "en"].iter().find_map(|l| p.get(*l)).or_else(|| p.as_object()?.values().find(|v| v.is_object()))?;
            let url = text["url"].as_str()?;
            // Только веб-страницы: адрес приходит с сервера.
            (url.starts_with("https://") || url.starts_with("http://")).then(|| Term { name: text["name"].as_str().unwrap_or("Правила сервера").to_string(), url: url.to_string() })
        })
        .collect()
}

/// Подключение к серверу до входа.
pub struct Entry {
    client: Client,
}

impl Entry {
    /// `server`: имя организации (ищется по `.well-known`) или адрес. `store` должна быть пустой папкой.
    pub async fn open(server: &str, ca: Option<&Path>, store: &Path, store_key: &str) -> Result<Entry> {
        Ok(Entry { client: build(server, ca, store, store_key, false).await? })
    }

    /// Найденный адрес сервера: по нему сеанс восстанавливается без повторного поиска.
    pub fn url(&self) -> String {
        self.client.homeserver().to_string()
    }

    pub async fn password(self, user: &str, pass: &str) -> Result<Chat> {
        let done = self.client.matrix_auth().login_username(user, pass).initial_device_display_name("ENS-Dialog").send().await;
        done.map_err(|e| explain("вход не выполнен", &chain(&e)))?;
        Ok(Chat::new(self.client))
    }

    /// Открыта ли регистрация и что для неё нужно. Пустой запрос ничего не создаёт.
    pub async fn signup_info(&self) -> Result<SignUp> {
        let closed = |reason: &str| Ok(SignUp { open: false, reason: reason.into(), token: false, terms: Vec::new() });
        let Err(e) = self.client.send(register::v3::Request::new()).await else { return closed(CLOSED) };
        if let Some(info) = e.as_uiaa_response() {
            let Some(flow) = info.flows.iter().find(|f| f.stages.iter().all(can)) else { return closed(ELSEWHERE) };
            let terms = if flow.stages.contains(&AuthType::Terms) { terms_of(info) } else { Vec::new() };
            return Ok(SignUp { open: true, reason: String::new(), token: flow.stages.contains(&AuthType::RegistrationToken), terms });
        }
        let text = chain(&e);
        let low = text.to_lowercase();
        if low.contains("m_forbidden") || low.contains("registration has been disabled") || low.contains("m_unrecognized") || low.contains("404") {
            return closed(CLOSED);
        }
        Err(explain("не удалось узнать о регистрации", &text))
    }

    /// Завести учётную запись и сразу войти. `token`: код приглашения, если сервер его требует.
    pub async fn register(self, user: &str, pass: &str, token: &str) -> Result<Chat> {
        let mut request = register::v3::Request::new();
        request.username = Some(local_name(user));
        request.password = Some(pass.to_string());
        request.initial_device_display_name = Some("ENS-Dialog".into());
        // Шагов не больше, чем умеем: чужой сервер не заставит крутиться без конца.
        for _ in 0..6 {
            let Err(e) = self.client.matrix_auth().register(request.clone()).await else {
                if self.client.user_id().is_none() {
                    return Err("учётная запись создана, но сервер не открыл сеанс: войдите по паролю".into());
                }
                return Ok(Chat::new(self.client));
            };
            let Some(info) = e.as_uiaa_response() else { return Err(explain("регистрация не выполнена", &chain(&e))) };
            if let Some(error) = &info.auth_error {
                return Err(format!("регистрация не выполнена: {}", if token.is_empty() { error.message.clone() } else { format!("код приглашения не принят ({})", error.message) }));
            }
            let flow = info.flows.iter().find(|f| f.stages.iter().all(can)).ok_or(ELSEWHERE)?;
            let stage = flow.stages.iter().find(|s| !info.completed.contains(s)).ok_or("регистрация не выполнена: сервер не принял ответы")?;
            let session = info.session.clone();
            request.auth = Some(match stage {
                AuthType::RegistrationToken => {
                    if token.is_empty() {
                        return Err("нужен код приглашения: его выдаёт администратор сервера".into());
                    }
                    let mut data = RegistrationToken::new(token.to_string());
                    data.session = session;
                    AuthData::RegistrationToken(data)
                }
                AuthType::Terms => {
                    let mut data = TermsAccepted::new();
                    data.session = session;
                    AuthData::Terms(data)
                }
                _ => {
                    let mut data = Dummy::new();
                    data.session = session;
                    AuthData::Dummy(data)
                }
            });
        }
        Err("регистрация не выполнена: сервер требует всё новые шаги".into())
    }

    /// Адрес страницы входа для браузера; после входа сервер вернёт браузер на `back` с одноразовым ключом.
    pub async fn sso_url(&self, back: &str) -> Result<String> {
        let kinds = self.client.matrix_auth().get_login_types().await.map_err(|e| explain("вход не выполнен", &chain(&e)))?;
        if !kinds.flows.iter().any(|f| f.login_type() == "m.login.sso") {
            return Err("этот сервер не предлагает вход через браузер (SSO): войдите по паролю".into());
        }
        self.client.matrix_auth().get_sso_login_url(back, None).await.map_err(|e| explain("вход не выполнен", &chain(&e)))
    }

    /// Завершить вход ключом, полученным от браузера.
    pub async fn token(&self, token: &str) -> Result<Chat> {
        let done = self.client.matrix_auth().login_token(token).initial_device_display_name("ENS-Dialog").send().await;
        done.map_err(|e| explain("вход не выполнен", &chain(&e)))?;
        Ok(Chat::new(self.client.clone()))
    }
}

impl Chat {
    fn new(client: Client) -> Chat {
        Chat { client, verify: Default::default() }
    }

    /// Номер начатого подтверждения.
    #[doc(hidden)]
    pub fn flow(&self) -> Option<String> {
        self.verify.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Для проверок: другое устройство на той же библиотеке.
    #[doc(hidden)]
    pub fn client(&self) -> &Client {
        &self.client
    }

    pub async fn keys(&self) -> Result<Keys> {
        let encryption = self.client.encryption();
        encryption.wait_for_e2ee_initialization_tasks().await;
        let recovery = match encryption.recovery().state() {
            RecoveryState::Enabled => "ok",
            RecoveryState::Disabled => "off",
            RecoveryState::Incomplete => "needed",
            RecoveryState::Unknown => "unknown",
        };
        let device = encryption.get_own_device().await.map_err(say("устройство"))?;
        Ok(Keys { recovery, verified: device.is_some_and(|d| d.is_cross_signed_by_owner()) })
    }

    /// Создать ключ восстановления. Только когда его ещё нет: иначе прежний перестал бы действовать.
    /// Ключ нигде не сохраняется, его показывают пользователю один раз.
    pub async fn create_recovery_key(&self) -> Result<String> {
        if self.keys().await?.recovery != "off" {
            return Err("ключ восстановления уже создан: введите его или подтвердите этот компьютер с другого устройства".into());
        }
        self.client.encryption().recovery().enable().wait_for_backups_to_upload().await.map_err(say("ключ не создан"))
    }

    /// Ввести ключ восстановления: подтверждает устройство и открывает прежние зашифрованные сообщения.
    pub async fn recover(&self, key: &str) -> Result<()> {
        self.client.encryption().recovery().recover(key.trim()).await.map_err(|e| {
            let text = chain(&e);
            if text.to_lowercase().contains("mac") || text.to_lowercase().contains("key") { format!("ключ восстановления не подошёл ({text})") } else { explain("восстановление не удалось", &text) }
        })
    }

    async fn request(&self) -> Result<Option<VerificationRequest>> {
        let me = self.client.user_id().ok_or("сначала войдите в чат")?;
        let flow = self.verify.lock().unwrap_or_else(|e| e.into_inner()).clone();
        Ok(match flow {
            Some(flow) => self.client.encryption().get_verification_request(me, &flow).await,
            None => None,
        })
    }

    /// Попросить другие свои устройства (например, Element) подтвердить это.
    pub async fn verify_start(&self) -> Result<()> {
        let me = self.client.user_id().ok_or("сначала войдите в чат")?;
        self.sync().await?;
        let identity = self.client.encryption().get_user_identity(me).await.map_err(say("подтверждение не начато"))?;
        let identity = identity.ok_or("у учётной записи ещё нет ключей подписи: сначала создайте ключ восстановления")?;
        let request = identity.request_verification().await.map_err(say("подтверждение не начато"))?;
        *self.verify.lock().unwrap_or_else(|e| e.into_inner()) = Some(request.flow_id().to_string());
        Ok(())
    }

    async fn sas(&self) -> Result<Option<SasVerification>> {
        let Some(request) = self.request().await? else { return Ok(None) };
        Ok(match request.state() {
            VerificationRequestState::Transitioned { verification } => verification.sas(),
            VerificationRequestState::Ready { .. } => request.start_sas().await.map_err(say("подтверждение прервано"))?,
            _ => None,
        })
    }

    pub async fn verify_poll(&self) -> Result<Verify> {
        self.sync().await?;
        let of = |state| Ok(Verify { state, emoji: Vec::new() });
        let Some(request) = self.request().await? else { return of("cancelled") };
        if request.is_cancelled() {
            return of("cancelled");
        }
        let Some(sas) = self.sas().await? else { return of(if request.is_done() { "done" } else { "waiting" }) };
        if sas.is_done() {
            return of("done");
        }
        if sas.is_cancelled() {
            return of("cancelled");
        }
        // Другая сторона успела начать первой: соглашаемся.
        if matches!(sas.state(), SasState::Started { .. }) && !sas.we_started() {
            sas.accept().await.map_err(say("подтверждение прервано"))?;
        }
        match sas.emoji() {
            Some(list) => Ok(Verify { state: "emoji", emoji: list.iter().map(|e| Emoji { symbol: e.symbol.to_string(), name: e.description.to_string() }).collect() }),
            None => of("waiting"),
        }
    }

    /// Картинки совпали.
    pub async fn verify_confirm(&self) -> Result<()> {
        let sas = self.sas().await?.ok_or("подтверждение не начато")?;
        sas.confirm().await.map_err(say("подтверждение прервано"))
    }

    /// Отменить (и когда картинки не совпали).
    pub async fn verify_cancel(&self) -> Result<()> {
        if let Some(sas) = self.sas().await? {
            sas.cancel().await.map_err(say("отмена не отправлена"))?;
        } else if let Some(request) = self.request().await? {
            request.cancel().await.map_err(say("отмена не отправлена"))?;
        }
        *self.verify.lock().unwrap_or_else(|e| e.into_inner()) = None;
        Ok(())
    }

    /// Первый вход по паролю. `store` должна быть пустой папкой этого пользователя.
    pub async fn login(url: &str, user: &str, pass: &str, store: &Path, store_key: &str) -> Result<Chat> {
        Entry::open(url, None, store, store_key).await?.password(user, pass).await
    }

    /// Продолжить сеанс по сохранённому токену (`session`).
    pub async fn restore(url: &str, session: MatrixSession, store: &Path, store_key: &str) -> Result<Chat> {
        Chat::restore_with(url, None, session, store, store_key).await
    }

    pub async fn restore_with(url: &str, ca: Option<&Path>, session: MatrixSession, store: &Path, store_key: &str) -> Result<Chat> {
        let client = build(url, ca, store, store_key, true).await?;
        client.restore_session(session).await.map_err(say("сеанс не восстановлен"))?;
        Ok(Chat::new(client))
    }

    /// Адрес сервера после входа (сервер мог назвать другой в ответе): по нему восстанавливается сеанс.
    pub fn url(&self) -> String {
        self.client.homeserver().to_string()
    }

    /// Токен и имя устройства для следующего запуска. Это секрет.
    pub fn session(&self) -> Option<MatrixSession> {
        self.client.matrix_auth().session()
    }

    /// Забрать новое с сервера (один запрос, без ожидания новых событий).
    pub async fn sync(&self) -> Result<()> {
        let settings = SyncSettings::default().timeout(std::time::Duration::ZERO);
        self.client.sync_once(settings).await.map(|_| ()).map_err(say("не удалось обновить чат"))
    }

    pub async fn rooms(&self) -> Result<Vec<RoomInfo>> {
        let mut out = Vec::new();
        for (list, invited) in [(self.client.joined_rooms(), false), (self.client.invited_rooms(), true)] {
            for room in list {
                let name = room.display_name().await.map_err(say("имя комнаты"))?.to_string();
                let direct = room.is_direct().await.unwrap_or(false);
                out.push(RoomInfo { id: room.room_id().to_string(), name, unread: room.unread_notification_counts().notification_count, invited, direct });
            }
        }
        out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(out)
    }

    fn room(&self, id: &str) -> Result<Room> {
        let id = RoomId::parse(id).map_err(say("неверный идентификатор комнаты"))?;
        self.client.get_room(&id).ok_or_else(|| "комната не найдена".into())
    }

    /// Последние `limit` событий комнаты, из них сообщения; старые первыми.
    pub async fn history(&self, room_id: &str, limit: u32) -> Result<Vec<Message>> {
        let mut options = MessagesOptions::backward();
        options.limit = UInt::from(limit);
        let page = self.room(room_id)?.messages(options).await.map_err(say("не удалось прочитать комнату"))?;
        let me = self.client.user_id();
        let room = self.room(room_id)?;
        let mut names = std::collections::HashMap::new();
        let mut out = Vec::new();
        for event in page.chunk.iter().rev() {
            let Ok(AnySyncTimelineEvent::MessageLike(ev)) = event.raw().deserialize() else { continue };
            let (text, kind, size) = match &ev {
                AnySyncMessageLikeEvent::RoomMessage(SyncMessageLikeEvent::Original(m)) => match &m.content.msgtype {
                    MessageType::Text(t) => (t.body.clone(), "text", None),
                    MessageType::File(f) => (f.filename().to_owned(), "file", f.info.as_ref().and_then(|i| i.size).map(u64::from)),
                    MessageType::Image(f) => (f.filename().to_owned(), "file", f.info.as_ref().and_then(|i| i.size).map(u64::from)),
                    MessageType::Audio(f) => (f.filename().to_owned(), "file", f.info.as_ref().and_then(|i| i.size).map(u64::from)),
                    MessageType::Video(f) => (f.filename().to_owned(), "file", f.info.as_ref().and_then(|i| i.size).map(u64::from)),
                    other => (other.body().to_string(), "other", None),
                },
                AnySyncMessageLikeEvent::RoomEncrypted(_) => (String::new(), "locked", None),
                _ => continue,
            };
            let sender = ev.sender().to_owned();
            if !names.contains_key(&sender) {
                let member = room.get_member_no_sync(&sender).await.ok().flatten();
                names.insert(sender.clone(), member.and_then(|m| m.display_name().map(String::from)).unwrap_or_default());
            }
            out.push(Message {
                id: ev.event_id().to_string(),
                sender: ev.sender().to_string(),
                name: names.get(&sender).cloned().unwrap_or_default(),
                mine: me == Some(ev.sender()),
                ts: ev.origin_server_ts().0.into(),
                text,
                kind,
                size,
            });
        }
        Ok(out)
    }

    pub async fn send(&self, room_id: &str, text: &str) -> Result<String> {
        let sent = self.room(room_id)?.send(RoomMessageEventContent::text_plain(text)).await.map_err(say("сообщение не отправлено"))?;
        Ok(sent.response.event_id.to_string())
    }

    /// Отправить файл с диска.
    pub async fn send_file(&self, room_id: &str, path: &Path) -> Result<String> {
        let room = self.room(room_id)?;
        let size = std::fs::metadata(path).map_err(say("файл не прочитан"))?.len();
        if size > FILE_LIMIT {
            return Err("файл больше 70 МБ".into());
        }
        let name = path.file_name().ok_or("у файла нет имени")?.to_string_lossy().into_owned();
        let data = std::fs::read(path).map_err(say("файл не прочитан"))?;
        let sent = room.send_attachment(name, &mime::APPLICATION_OCTET_STREAM, data, AttachmentConfig::new().info(AttachmentInfo::File(BaseFileInfo { size: UInt::new(size) }))).await.map_err(say("файл не отправлен"))?;
        Ok(sent.event_id.to_string())
    }

    /// Сохранить файл из сообщения в `dest`. Путь выбирает пользователь; прежний файл заменяется
    /// только целиком: сначала пишется временный рядом, потом переименование.
    pub async fn save_file(&self, room_id: &str, event_id: &str, dest: &Path) -> Result<()> {
        let id = EventId::parse(event_id).map_err(say("неверный идентификатор сообщения"))?;
        let event = self.room(room_id)?.event(&id, None).await.map_err(say("сообщение не найдено"))?;
        let Ok(AnySyncTimelineEvent::MessageLike(AnySyncMessageLikeEvent::RoomMessage(SyncMessageLikeEvent::Original(m)))) = event.raw().deserialize() else {
            return Err("в этом сообщении нет файла".into());
        };
        let source = match m.content.msgtype {
            MessageType::File(f) => f.source,
            MessageType::Image(f) => f.source,
            MessageType::Audio(f) => f.source,
            MessageType::Video(f) => f.source,
            _ => return Err("в этом сообщении нет файла".into()),
        };
        let request = MediaRequestParameters { source, format: MediaFormat::File };
        let data = self.client.media().get_media_content(&request, false).await.map_err(say("файл не получен"))?;
        if data.len() as u64 > FILE_LIMIT {
            return Err("файл больше 70 МБ".into());
        }
        let mut part = dest.as_os_str().to_owned();
        part.push(".ens-part");
        let part = std::path::PathBuf::from(part);
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&part).map_err(say("файл не записан"))?;
        let done = std::io::Write::write_all(&mut file, &data).and_then(|()| file.sync_all()).and_then(|()| std::fs::rename(&part, dest));
        done.map_err(|e| {
            let _ = std::fs::remove_file(&part);
            format!("файл не записан: {e}")
        })
    }

    /// Новая закрытая комната с приглашёнными (полные имена вида @имя:сервер).
    pub async fn create_room(&self, name: &str, invite: &[&str]) -> Result<String> {
        let invite: Vec<OwnedUserId> = invite.iter().map(|u| self.user(u)).collect::<Result<_>>()?;
        let mut request = create_room::v3::Request::new();
        request.name = Some(name.to_owned());
        request.invite = invite;
        request.preset = Some(create_room::v3::RoomPreset::PrivateChat);
        let room = self.client.create_room(request).await.map_err(say("комната не создана"))?;
        Ok(room.room_id().to_string())
    }

    /// Полное имя из того, что ввели: `ivan` на своём сервере это `@ivan:сервер`.
    fn user(&self, text: &str) -> Result<OwnedUserId> {
        let text = text.trim();
        let own = self.client.user_id().ok_or("сначала войдите в чат")?.server_name();
        let full = match (text.starts_with('@'), text.contains(':')) {
            (true, true) => text.to_string(),
            (false, false) if !text.is_empty() => format!("@{text}:{own}"),
            (true, false) if text.len() > 1 => format!("{text}:{own}"),
            _ => return Err("неверное имя пользователя: напишите ivan или @ivan:сервер".into()),
        };
        UserId::parse(full).map_err(say("неверное имя пользователя"))
    }

    /// Личная беседа: прежняя с этим человеком или новая (зашифрованная). Несуществующему не пишем.
    pub async fn direct(&self, user: &str) -> Result<String> {
        let user = self.user(user)?;
        if Some(&*user) == self.client.user_id() {
            return Err("это ваше собственное имя".into());
        }
        if let Some(room) = self.client.get_dm_room(&user) {
            return Ok(room.room_id().to_string());
        }
        self.client.account().fetch_user_profile_of(&user).await.map_err(|_| format!("пользователь {user} не найден"))?;
        let room = self.client.create_dm(&user).await.map_err(say("беседа не создана"))?;
        Ok(room.room_id().to_string())
    }

    /// Пригласить человека в комнату.
    pub async fn invite(&self, room_id: &str, user: &str) -> Result<()> {
        let user = self.user(user)?;
        self.room(room_id)?.invite_user_by_id(&user).await.map_err(|e| explain("приглашение не отправлено", &chain(&e)))
    }

    /// Покинуть комнату или отклонить приглашение.
    pub async fn leave(&self, room_id: &str) -> Result<()> {
        self.room(room_id)?.leave().await.map_err(say("не удалось выйти из комнаты"))
    }

    /// Отметить прочитанным по это сообщение: видно собеседникам и своим другим устройствам.
    pub async fn read(&self, room_id: &str, event_id: &str) -> Result<()> {
        let id = EventId::parse(event_id).map_err(say("неверный идентификатор сообщения"))?;
        let marks = Receipts::new().fully_read_marker(id.clone()).public_read_receipt(id);
        self.room(room_id)?.send_multiple_receipts(marks).await.map_err(say("отметка о прочтении не отправлена"))
    }

    /// Принять приглашение.
    pub async fn join(&self, room_id: &str) -> Result<()> {
        let id: OwnedRoomId = RoomId::parse(room_id).map_err(say("неверный идентификатор комнаты"))?;
        self.client.join_room_by_id(&id).await.map(|_| ()).map_err(say("не удалось войти в комнату"))
    }

    /// Выход: сервер отзывает токен. Папку `store` после этого можно удалить.
    pub async fn logout(&self) -> Result<()> {
        self.client.matrix_auth().logout().await.map(|_| ()).map_err(say("выход не выполнен"))
    }
}
