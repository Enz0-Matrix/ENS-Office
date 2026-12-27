// SPDX-License-Identifier: AGPL-3.0-or-later
// Приглашение из вложения: что за встреча и «В календарь». Ответ организатору не отправляется.
import { cancelChanges, inviteChanges, parseIcs, taskId, whenText } from './ics';
import { HAS_TASKS } from './reminders';
import { fold, type Change, type MailRef } from './tasks';

export interface InviteHost { log(add: Change[]): Promise<Change[]>; me(): string; done(text: string): void }

export async function inviteDialog(host: InviteHost, data: Uint8Array, mail?: MailRef): Promise<void> {
  const invites = parseIcs(new TextDecoder().decode(data));
  if (!invites.length) throw new Error('В этом файле нет встреч.');
  let log: Change[] = [];
  let problem = '';
  try { log = await host.log([]); } catch (e) { problem = String((e as Error).message ?? e); }
  const box = document.createElement('div');
  box.className = 'dlg-modal dlg-invite-modal';
  box.innerHTML = '<div class="dlg-form dlg-invite" role="dialog" aria-label="Приглашение"><h2>Приглашение</h2><div class="dlg-invite-list"></div><p class="dlg-hint">Ответ организатору («приму», «не приму») программа не отправляет.</p><p class="dlg-err" role="alert" hidden></p><div class="dlg-actions"><button type="button" class="dlg-btn" data-f="close">Закрыть</button></div></div>';
  const err = box.querySelector<HTMLElement>('.dlg-err')!;
  const fail = (t: string) => { err.hidden = !t; err.textContent = t; };
  fail(problem);
  const tasks = fold(log);
  for (const i of invites.slice(0, 20)) {
    const item = document.createElement('section');
    const add = (tag: string, t: string, cls = '') => { if (!t) return; const e = document.createElement(tag); e.textContent = t; e.className = cls; item.append(e); };
    add('h3', i.summary);
    add('p', whenText(i));
    add('p', i.location && `Место: ${i.location}`);
    add('p', i.organizer && `Организатор: ${i.organizer}`);
    add('p', i.description, 'dlg-invite-text');
    add('p', i.cancelled ? 'Встреча отменена.' : '', 'dlg-err');
    add('p', i.recurring ? (i.repeat ? 'Встреча повторяется: в календарь попадут все разы.' : 'Встреча повторяется по сложному правилу: в календарь попадёт только первая.') : '', 'dlg-hint');
    add('p', i.instance ? 'Изменён один раз повторяющейся встречи.' : '', 'dlg-hint');
    add('p', i.approx ? 'Часовой пояс пересчитан приблизительно: проверьте время.' : '', 'dlg-hint');
    const series = tasks.find((t) => t.id === taskId(i.uid));
    const cur = i.instance ? tasks.find((t) => t.id === `${taskId(i.uid)}#${i.instance}`) : series;
    if (!problem && (!i.cancelled || cur || (i.instance && series && !series.except.includes(i.instance)))) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dlg-btn primary';
      b.textContent = i.cancelled ? 'Убрать из календаря' : cur ? 'Обновить в календаре' : 'В календарь';
      b.onclick = async () => {
        b.disabled = true;
        try {
          // Несколько событий одного файла: каждое считается от уже записанного.
          log = await host.log(i.cancelled ? cancelChanges(i, log, host.me()) : inviteChanges(i, log, host.me(), mail));
          localStorage.setItem(HAS_TASKS, '1');
          host.done(i.cancelled ? 'Встреча убрана из календаря' : 'Встреча в календаре');
          box.remove();
        } catch (e) { b.disabled = false; fail(String((e as Error).message ?? e)); }
      };
      item.append(b);
    }
    box.querySelector('.dlg-invite-list')!.append(item);
  }
  box.querySelector<HTMLElement>('[data-f="close"]')!.onclick = () => box.remove();
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); box.remove(); } });
  document.body.append(box);
  box.querySelector<HTMLElement>('button')?.focus();
}
