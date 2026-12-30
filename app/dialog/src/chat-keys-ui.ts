// SPDX-License-Identifier: AGPL-3.0-or-later
// Ключи шифрования чата: ключ восстановления и подтверждение этого компьютера с другого устройства.
import { ask } from './ask';
import { chatCall } from './backend';
import { copyText } from '../../shared/src/platform';

export interface Keys { recovery: 'off' | 'needed' | 'ok' | 'unknown'; verified: boolean }
interface Verify { state: 'waiting' | 'emoji' | 'done' | 'cancelled'; emoji?: { symbol: string; name: string }[] }

/** Что сказать пользователю над перепиской; пусто: всё в порядке. */
export function keysAdvice(k: Keys): string {
  if (k.recovery === 'needed' || (k.recovery === 'ok' && !k.verified)) return 'Этот компьютер не подтверждён: прежние зашифрованные сообщения могут не читаться.';
  if (k.recovery === 'off') return 'Создайте ключ восстановления: без него после нового входа прежние зашифрованные сообщения не прочитать.';
  return '';
}

export function chatKeysWindow(changed: () => void): void {
  if (document.querySelector('.dlg-keys')) return;
  const back = document.createElement('div');
  back.className = 'dlg-modal';
  back.innerHTML = `<section class="dlg-form dlg-keys" role="dialog" aria-label="Ключи и устройство"><h2>Ключи и это устройство</h2>
    <p class="dlg-keys-state"></p>
    <div data-part="create" hidden><p class="dlg-hint">Ключ восстановления открывает зашифрованную переписку после переустановки и на новом компьютере. Программа его не сохраняет: запишите и держите отдельно от компьютера.</p><button type="button" class="dlg-btn primary" data-f="create">Создать ключ восстановления</button></div>
    <div data-part="shown" hidden><p><b>Ваш ключ восстановления. Больше он показан не будет.</b></p><input readonly name="newkey" aria-label="Ключ восстановления"><button type="button" class="dlg-btn" data-f="copy">Копировать</button></div>
    <div data-part="enter" hidden><label>Ключ восстановления<input name="key" type="password" autocomplete="off"></label><button type="button" class="dlg-btn primary" data-f="recover">Восстановить</button>
      <p class="dlg-hint">Или подтвердите с другого устройства, где вы уже вошли (например, в Element):</p><button type="button" class="dlg-btn" data-f="verify">Подтвердить с другого устройства</button></div>
    <div data-part="verify" hidden><p class="dlg-keys-step" role="status"></p><ul class="dlg-keys-emoji"></ul><button type="button" class="dlg-btn primary" data-f="match" hidden>Совпадают</button><button type="button" class="dlg-btn" data-f="stop">Отменить подтверждение</button></div>
    <p class="dlg-err" role="alert" hidden></p>
    <div class="dlg-actions"><button type="button" class="dlg-btn" data-f="close">Закрыть</button></div></section>`;
  const q = <T extends HTMLElement>(s: string): T => back.querySelector<T>(s)!;
  const part = (n: string) => q(`[data-part="${n}"]`);
  const err = q('.dlg-err'), step = q('.dlg-keys-step'), list = q('.dlg-keys-emoji'), match = q('[data-f="match"]'), key = q<HTMLInputElement>('[name="key"]');
  let timer = 0;
  let verifying = false;
  const fail = (e: unknown): void => { err.hidden = false; err.textContent = String((e as Error).message ?? e); };
  const act = async (button: string, run: () => Promise<void>): Promise<void> => {
    const b = q<HTMLButtonElement>(`[data-f="${button}"]`);
    err.hidden = true; b.disabled = true;
    try { await run(); } catch (e) { fail(e); } finally { b.disabled = false; }
  };
  const draw = async (): Promise<void> => {
    const k = await chatCall<Keys>('keys');
    q('.dlg-keys-state').textContent = keysAdvice(k) || 'Всё в порядке: компьютер подтверждён, ключи переписки копируются на сервер в зашифрованном виде.';
    part('create').hidden = k.recovery !== 'off';
    part('enter').hidden = verifying || !(k.recovery === 'needed' || (k.recovery === 'ok' && !k.verified));
    part('verify').hidden = !verifying;
  };
  const stop = (): void => { clearTimeout(timer); verifying = false; };
  const close = (): void => {
    if (verifying) void chatCall('verify_cancel').catch(() => {});
    stop(); back.remove(); changed();
  };
  const poll = (): void => {
    timer = window.setTimeout(() => {
      void chatCall<Verify>('verify_poll').then(async (v) => {
        if (!verifying) return;
        if (v.state === 'done' || v.state === 'cancelled') {
          stop(); await draw();
          if (v.state === 'cancelled') fail('Подтверждение отменено.');
          return;
        }
        step.textContent = v.state === 'emoji' ? 'Сравните картинки на обоих устройствах. Если они одинаковые и в том же порядке, нажмите «Совпадают» и там, и здесь.' : 'Откройте другое устройство и примите запрос на подтверждение.';
        list.replaceChildren(...(v.emoji ?? []).map((e) => { const li = document.createElement('li'); li.textContent = `${e.symbol} ${e.name}`; return li; }));
        match.hidden = v.state !== 'emoji';
        poll();
      }).catch((e) => { stop(); void draw(); fail(e); });
    }, 1000);
  };
  q('[data-f="create"]').onclick = async () => {
    if (!(await ask('Создать ключ восстановления? Запишите его сразу: повторно он не показывается.', 'Создать'))) return;
    await act('create', async () => {
      const r = await chatCall<{ key: string }>('key_create');
      (q<HTMLInputElement>('[name="newkey"]')).value = r.key;
      part('shown').hidden = false;
      await draw();
    });
  };
  q('[data-f="copy"]').onclick = () => void copyText(q<HTMLInputElement>('[name="newkey"]').value);
  q('[data-f="recover"]').onclick = () => void act('recover', async () => {
    if (!key.value.trim()) throw new Error('Введите ключ восстановления.');
    await chatCall('key_recover', { key: key.value });
    key.value = '';
    await draw();
  });
  q('[data-f="verify"]').onclick = () => void act('verify', async () => {
    await chatCall('verify_start');
    verifying = true;
    step.textContent = 'Откройте другое устройство и примите запрос на подтверждение.';
    list.replaceChildren(); match.hidden = true;
    await draw();
    poll();
  });
  match.onclick = () => void act('match', async () => { await chatCall('verify_confirm'); match.hidden = true; step.textContent = 'Ждём подтверждения на другом устройстве…'; });
  q('[data-f="stop"]').onclick = () => void act('stop', async () => { stop(); await chatCall('verify_cancel'); await draw(); });
  q('[data-f="close"]').onclick = close;
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('.dlg-ask')) close(); });
  document.body.append(back);
  void draw().catch(fail);
  q('[data-f="close"]').focus();
}
