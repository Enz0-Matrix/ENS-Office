// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Модуль чата»: чат ставится отдельно, из файла и без прав администратора.
import { ask } from './ask';
import { chatInfo, chatInstall, chatRemove, pickAttachment } from './backend';

export function chatInstallWindow(installed: () => void): void {
  if (document.querySelector('.dlg-chatmod')) return;
  const back = document.createElement('div');
  back.className = 'dlg-modal';
  back.innerHTML = `<section class="dlg-form dlg-chatmod" role="dialog" aria-label="Модуль чата"><h2>Модуль чата</h2>
    <p>Чат организации (Matrix) ставится отдельным модулем. Почта работает и без него.</p>
    <p class="dlg-hint">Выберите файл <b>ens-dialog-chat_…_linux.tar.gz</b> (или саму программу <b>ens-dialog-chat</b>). Права администратора не нужны: модуль ставится в вашу папку. Берите файл только от разработчиков ENS-Office или своего администратора: это программа, и она будет запускаться.</p>
    <p class="dlg-err" role="alert" hidden></p>
    <div class="dlg-actions"><button type="button" class="dlg-btn" data-f="remove" hidden>Удалить модуль</button><button type="button" class="dlg-btn" data-f="close">Закрыть</button><button type="button" class="dlg-btn primary" data-f="file">Установить из файла…</button></div></section>`;
  const q = <T extends HTMLElement>(s: string): T => back.querySelector<T>(s)!;
  const err = q('.dlg-err'), file = q<HTMLButtonElement>('[data-f="file"]'), remove = q('[data-f="remove"]');
  const fail = (e: unknown): void => { err.hidden = false; err.textContent = String((e as Error).message ?? e); };
  const close = (): void => back.remove();
  q('[data-f="close"]').onclick = close;
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  file.onclick = async () => {
    err.hidden = true;
    try {
      const path = await pickAttachment();
      if (!path || !(await ask(`Установить модуль чата из файла?\n${path}`, 'Установить'))) return;
      file.disabled = true;
      await chatInstall(path);
      close();
      installed();
    } catch (e) { fail(e); } finally { file.disabled = false; }
  };
  remove.onclick = async () => {
    if (!(await ask('Удалить модуль чата? Вход и переписка на этом компьютере сохранятся.', 'Удалить'))) return;
    try { await chatRemove(); close(); } catch (e) { fail(e); }
  };
  void chatInfo().then((i) => { remove.hidden = !i.own; }, () => {});
  document.body.append(back);
  file.focus();
}
