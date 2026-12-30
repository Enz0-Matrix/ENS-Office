// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Чат» (ADR-038): вход, комнаты, переписка. Работает через отдельный модуль; без него кнопки «Чат» нет.
import { ask, askText } from './ask';
import { chatKeysWindow, keysAdvice, type Keys } from './chat-keys-ui';
import { chatInstallWindow } from './chat-install-ui';
import { chatCall, pickAttachment, pickSavePath } from './backend';

interface Room { id: string; name: string; unread: number; invited: boolean; direct?: boolean }
interface Msg { id: string; sender: string; name?: string; mine: boolean; ts: number; text: string; kind: 'text' | 'file' | 'other' | 'locked'; size?: number | null }

/** Как часто спрашивать новое, пока окно открыто. */
const POLL_MS = 5000;

const shortName = (id: string): string => id.replace(/^@/, '').split(':')[0];
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
};

export function chatWindow(): void {
  if (document.querySelector('.dlg-chatwin')) return;
  const back = el('div', 'dlg-modal');
  back.innerHTML = `<section class="dlg-form dlg-chatwin" role="dialog" aria-label="Чат">
    <header><h2>Чат</h2><button type="button" class="dlg-btn" data-f="keys" hidden title="Ключ восстановления и подтверждение этого компьютера">Ключи и устройство</button><button type="button" class="dlg-btn" data-f="logout" hidden>Выйти из чата</button><button type="button" class="dlg-btn" data-f="module" title="Обновить или удалить модуль чата">Модуль…</button><button type="button" class="dlg-btn" data-f="close">Закрыть</button></header>
    <p class="dlg-err" role="alert" hidden></p>
    <p class="dlg-chat-advice" role="status" hidden></p>
    <form class="dlg-chat-login" hidden>
      <label>Сервер чата<input name="url" placeholder="example.ru или https://chat.example.ru"></label>
      <label>Имя<input name="user" autocomplete="username" placeholder="ivan или @ivan:example.ru"></label>
      <label>Пароль<input name="password" type="password" autocomplete="current-password"></label>
      <details class="dlg-chat-ca"><summary>Сертификат организации</summary><p class="dlg-hint">Нужен, только если у сервера свой удостоверяющий центр и его сертификат не установлен в систему.</p><div class="dlg-sig-row"><input name="ca" placeholder="файл .crt или .pem" aria-label="Файл корневого сертификата"><button type="button" class="dlg-btn" data-f="ca">Выбрать…</button></div></details>
      <div class="dlg-chat-signup" hidden>
        <label>Повторите пароль<input name="password2" type="password" autocomplete="new-password"></label>
        <label class="dlg-chat-token" hidden>Код приглашения<input name="token" autocomplete="off"></label>
        <div class="dlg-chat-terms" hidden></div>
        <div class="dlg-sig-row"><button type="button" class="dlg-btn primary" data-f="register">Зарегистрироваться</button><button type="button" class="dlg-btn" data-f="signin">Назад ко входу</button></div>
      </div>
      <div class="dlg-sig-row dlg-chat-enter"><button type="submit" class="dlg-btn primary">Войти</button><button type="button" class="dlg-btn" data-f="signup" title="Завести новую учётную запись на этом сервере">Регистрация</button><button type="button" class="dlg-btn" data-f="sso" title="Единый вход организации: пароль вводится в браузере, программа его не видит">Войти через браузер (SSO)</button></div>
      <div class="dlg-chat-sso" role="status" hidden><p class="dlg-hint">Войдите на странице, открывшейся в браузере. Если она не открылась, скопируйте адрес:</p><input name="ssourl" readonly aria-label="Адрес страницы входа"><button type="button" class="dlg-btn" data-f="sso-cancel">Отменить вход</button></div>
    </form>
    <div class="dlg-chat-main" hidden>
      <nav><div class="dlg-rooms"></div><form class="dlg-direct"><input name="user" required placeholder="Написать человеку: ivan или @ivan:сервер" autocomplete="off"><button class="dlg-btn">Написать</button></form><form class="dlg-newroom"><input name="name" required placeholder="Новая комната"><input name="invite" placeholder="пригласить: @имя:сервер"><button class="dlg-btn">Создать</button></form></nav>
      <div class="dlg-talk"><div class="dlg-talk-head" hidden><b></b><button type="button" class="dlg-btn" data-f="invite">Пригласить…</button><button type="button" class="dlg-btn" data-f="leave">Покинуть</button></div><div class="dlg-talk-feed"></div><form class="dlg-say" hidden><button type="button" class="dlg-btn" data-f="file" title="Отправить файл (до 70 МБ)">Файл…</button><input name="text" required autocomplete="off" placeholder="Сообщение"><button class="dlg-btn primary">Отправить</button></form></div>
    </div>
  </section>`;
  const q = <T extends HTMLElement>(s: string): T => back.querySelector<T>(s)!;
  const err = q('.dlg-err'), login = q<HTMLFormElement>('.dlg-chat-login'), main = q('.dlg-chat-main');
  const talkHead = q('.dlg-talk-head'), rooms = q('.dlg-rooms'), feed = q('.dlg-talk-feed'), say = q<HTMLFormElement>('.dlg-say'), out = q('[data-f="logout"]');
  let room = '';
  let shown = '';
  let timer = 0;

  const fail = (e: unknown): void => { err.hidden = false; err.textContent = String((e as Error).message ?? e); };
  const advice = q('.dlg-chat-advice'), keysBtn = q('[data-f="keys"]');
  let lastKeys: Keys | null = null;
  // Состояние ключей: после входа и после окна «Ключи».
  const checkKeys = async (): Promise<void> => {
    lastKeys = await chatCall<Keys | null>('keys').catch(() => null);
    const text = lastKeys ? keysAdvice(lastKeys) : '';
    advice.textContent = text;
    advice.hidden = !text;
  };
  const signedIn = (on: boolean): void => {
    login.hidden = on; main.hidden = !on; out.hidden = !on; keysBtn.hidden = !on; advice.hidden = true;
    if (on) void checkKeys();
  };
  keysBtn.onclick = () => chatKeysWindow(() => { shown = ''; void act(async () => { await checkKeys(); await refresh(); }); });
  let ssoTimer = 0;
  const close = (): void => { clearTimeout(timer); if (ssoTimer) stopSso(); back.remove(); };

  async function history(): Promise<void> {
    const id = room;
    if (!id) return;
    const list = await chatCall<Msg[]>('history', { room: id, limit: 100 });
    const key = `${id}|${list.map((m) => `${m.id}${m.kind}`).join()}`;
    if (id !== room || key === shown) return;
    shown = key;
    feed.replaceChildren(...list.map((m) => {
      const b = el('article', `dlg-msg${m.mine ? ' mine' : ''}`);
      const head = el('div', 'dlg-msg-head');
      head.append(el('b', '', m.mine ? 'Вы' : m.name || shortName(m.sender)), el('span', '', new Date(m.ts).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })));
      const size = m.size ? `, ${m.size < 1024 * 1024 ? `${Math.ceil(m.size / 1024)} КБ` : `${(m.size / 1024 / 1024).toFixed(1)} МБ`}` : '';
      const text = m.kind === 'locked' ? 'Сообщение зашифровано, ключа на этом компьютере нет' : m.kind === 'file' ? `Файл: ${m.text}${size}` : m.text;
      b.append(head, el('div', 'dlg-body', text));
      if (m.kind === 'file') {
        const save = el('button', 'dlg-chat-save', 'Сохранить…');
        save.type = 'button';
        save.onclick = () => void act(async () => {
          // Имя прислано собеседником: от пути оставляем только последнюю часть.
          const path = await pickSavePath(m.text.split(/[\\/]/).pop() || 'файл');
          if (!path) return;
          await chatCall('savefile', { room: id, event: m.id, path });
          save.textContent = 'Сохранено';
        });
        b.append(save);
      }
      return b;
    }));
    feed.scrollTop = feed.scrollHeight;
    // Комнату открыли и смотрят: сообщаем серверу, что прочитано.
    const last = list[list.length - 1];
    if (last && document.hasFocus() && back.isConnected) void chatCall('read', { room: id, event: last.id }).catch(() => { shown = ''; });
  }

  async function refresh(): Promise<void> {
    const list = await chatCall<Room[]>('rooms');
    const open = list.find((r) => r.id === room && !r.invited);
    talkHead.hidden = !open;
    say.hidden = !open;
    if (open) {
      talkHead.querySelector('b')!.textContent = open.name;
      q('[data-f="invite"]').hidden = !!open.direct;
    } else { feed.replaceChildren(); shown = ''; }
    rooms.replaceChildren(...list.map((r) => {
      const b = el('button', `dlg-folder${r.id === room ? ' on' : ''}`);
      b.type = 'button';
      b.append(el('span', 'dlg-folder-name', r.invited ? `${r.name} (приглашение)` : r.direct ? `👤 ${r.name}` : r.name));
      if (r.unread) b.append(el('i', 'dlg-unread', String(r.unread)));
      b.onclick = () => void act(async () => {
        if (r.invited) {
          if (!await ask(`Вас приглашают: «${r.name}». Войти?`, 'Войти')) {
            if (await ask('Отклонить это приглашение?', 'Отклонить')) { await chatCall('leave', { room: r.id }); await refresh(); }
            return;
          }
          await chatCall('join', { room: r.id });
        }
        room = r.id;
        await refresh();
      });
      return b;
    }));
    await history();
  }

  /** Действие пользователя: ошибка показывается в окне, набранный текст не теряется. */
  async function act(run: () => Promise<void>): Promise<void> {
    err.hidden = true;
    try { await run(); } catch (e) { fail(e); }
  }

  const poll = (): void => {
    timer = window.setTimeout(() => { void (main.hidden ? Promise.resolve() : refresh().catch(fail)).finally(() => { if (back.isConnected) poll(); }); }, POLL_MS);
  };
  const value = (f: HTMLFormElement, name: string): string => (f.elements.namedItem(name) as HTMLInputElement).value.trim();
  const submit = (f: HTMLFormElement, run: () => Promise<void>): void => {
    f.onsubmit = (e) => {
      e.preventDefault();
      const btn = f.querySelector<HTMLButtonElement>('button:not([type="button"])')!;
      btn.disabled = true;
      void act(run).finally(() => { btn.disabled = false; });
    };
  };
  const entered = async (r: { remembered?: boolean }): Promise<void> => {
    login.reset();
    ssoBox.hidden = true;
    signedIn(true);
    await refresh();
    if (!r.remembered) fail('Системной ключницы нет: при следующем запуске придётся войти снова.');
  };
  const where = () => ({ url: value(login, 'url'), user: value(login, 'user'), ca: value(login, 'ca') });
  submit(login, async () => {
    // Enter в полях регистрации не должен пытаться войти.
    if (!signup.hidden) return register();
    const password = (login.elements.namedItem('password') as HTMLInputElement).value;
    if (!value(login, 'user') || !password) throw new Error('Введите имя и пароль или нажмите «Войти через браузер».');
    await entered(await chatCall<{ remembered: boolean }>('login', { ...where(), password }));
  });
  // Регистрация: сначала спрашиваем сервер, открыта ли она и что для неё нужно.
  const signup = q('.dlg-chat-signup'), enter = q('.dlg-chat-enter'), tokenRow = q('.dlg-chat-token'), terms = q('.dlg-chat-terms'), passInput = login.elements.namedItem('password') as HTMLInputElement;
  const mode = (on: boolean): void => { signup.hidden = !on; enter.hidden = on; passInput.autocomplete = on ? 'new-password' : 'current-password'; };
  q('[data-f="signup"]').onclick = () => void act(async () => {
    const info = await chatCall<{ open: boolean; reason: string; token: boolean; terms: { name: string; url: string }[] }>('signup_info', where());
    if (!info.open) throw new Error(info.reason);
    tokenRow.hidden = !info.token;
    terms.hidden = !info.terms.length;
    terms.replaceChildren(...info.terms.map((t) => el('p', 'dlg-hint', `${t.name}: ${t.url}`)));
    if (info.terms.length) {
      const label = el('label', 'dlg-inline'), check = el('input');
      check.type = 'checkbox'; check.name = 'agree';
      label.append(check, 'Я согласен с правилами сервера');
      terms.append(label);
    }
    mode(true);
  });
  q('[data-f="signin"]').onclick = () => { err.hidden = true; mode(false); };
  const register = async (): Promise<void> => {
    const password = passInput.value;
    if (!value(login, 'user') || !password) throw new Error('Введите имя и пароль.');
    if (password !== (login.elements.namedItem('password2') as HTMLInputElement).value) throw new Error('Пароли не совпадают.');
    const agree = login.elements.namedItem('agree') as HTMLInputElement | null;
    if (agree && !agree.checked) throw new Error('Без согласия с правилами сервера регистрация невозможна.');
    await entered(await chatCall<{ remembered: boolean }>('register', { ...where(), password, token: value(login, 'token') }));
    mode(false);
  };
  q('[data-f="register"]').onclick = () => void act(async () => {
    const b = q<HTMLButtonElement>('[data-f="register"]');
    b.disabled = true;
    try { await register(); } finally { b.disabled = false; }
  });
  const ssoBox = q('.dlg-chat-sso'), ssoBtn = q<HTMLButtonElement>('[data-f="sso"]');
  const stopSso = (): void => { clearTimeout(ssoTimer); ssoTimer = 0; ssoBox.hidden = true; ssoBtn.disabled = false; void chatCall('sso_cancel').catch(() => {}); };
  // Модуль не ждёт браузер сам (программа бы замерла): спрашиваем раз в секунду.
  const waitSso = (): void => {
    ssoTimer = window.setTimeout(() => {
      void chatCall<{ pending?: boolean; remembered?: boolean }>('sso_wait').then(async (r) => {
        if (!ssoTimer) return;
        if (r.pending) { waitSso(); return; }
        ssoTimer = 0; ssoBtn.disabled = false;
        await entered(r);
      }).catch((e) => { ssoTimer = 0; ssoBox.hidden = true; ssoBtn.disabled = false; fail(e); });
    }, 1000);
  };
  ssoBtn.onclick = () => void act(async () => {
    ssoBtn.disabled = true;
    try {
      const r = await chatCall<{ url: string }>('sso_start', where());
      (login.elements.namedItem('ssourl') as HTMLInputElement).value = r.url;
      ssoBox.hidden = false;
      waitSso();
    } catch (e) { ssoBtn.disabled = false; throw e; }
  });
  q('[data-f="sso-cancel"]').onclick = stopSso;
  q('[data-f="ca"]').onclick = () => void act(async () => {
    const path = await pickAttachment();
    if (path) (login.elements.namedItem('ca') as HTMLInputElement).value = path;
  });
  submit(say, async () => {
    await chatCall('send', { room, text: value(say, 'text') });
    say.reset();
    await history();
  });
  const attach = q<HTMLButtonElement>('[data-f="file"]');
  attach.onclick = () => void act(async () => {
    const id = room;
    const path = await pickAttachment();
    if (!path || !await ask(`Отправить файл в комнату?\n${path}`)) return;
    attach.disabled = true;
    try { await chatCall('sendfile', { room: id, path }); } finally { attach.disabled = false; }
    await history();
  });
  const direct = q<HTMLFormElement>('.dlg-direct');
  submit(direct, async () => {
    room = await chatCall<string>('direct', { user: value(direct, 'user') });
    direct.reset();
    await refresh();
  });
  q('[data-f="invite"]').onclick = () => void act(async () => {
    const id = room;
    const user = await askText('Кого пригласить? ivan или @ivan:сервер');
    if (!user?.trim()) return;
    await chatCall('invite', { room: id, user: user.trim() });
    await history();
  });
  q('[data-f="leave"]').onclick = () => void act(async () => {
    const id = room;
    if (!await ask('Покинуть эту комнату? Чтобы вернуться, понадобится новое приглашение.', 'Покинуть')) return;
    await chatCall('leave', { room: id });
    room = '';
    await refresh();
  });
  const create = q<HTMLFormElement>('.dlg-newroom');
  submit(create, async () => {
    room = await chatCall<string>('create', { name: value(create, 'name'), invite: value(create, 'invite').split(/[\s,;]+/).filter(Boolean) });
    create.reset();
    await refresh();
  });
  out.onclick = () => {
    const risk = lastKeys?.recovery === 'ok' ? 'Для чтения прежних зашифрованных сообщений после нового входа понадобится ключ восстановления.' : 'Ключ восстановления не настроен: прежние зашифрованные сообщения после нового входа могут не читаться.';
    void ask(`Выйти из чата? Ключи и копия переписки на этом компьютере удалятся. ${risk}`, 'Выйти').then((yes) => {
      if (yes) void act(async () => {
        await chatCall('logout');
        room = ''; shown = ''; say.hidden = true; talkHead.hidden = true; lastKeys = null; feed.replaceChildren(); rooms.replaceChildren();
        signedIn(false);
      });
    });
  };
  q('[data-f="close"]').onclick = close;
  q('[data-f="module"]').onclick = () => { close(); chatInstallWindow(chatWindow); };
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.body.append(back);
  poll();
  void act(async () => {
    const s = await chatCall<{ signedIn: boolean }>('status');
    signedIn(s.signedIn);
    if (s.signedIn) await refresh();
  });
}
