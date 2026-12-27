// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Черновики»: продолжить или удалить. Удаление можно отменить, пока окно открыто.
import { listDrafts, removeDraft, saveDraft, type Draft } from './drafts';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = ''): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); e.textContent = text; e.className = cls; return e; };

/** `open` отвечает false, если черновик сейчас открыть нельзя (тогда окно остаётся). */
export function draftsWindow(open: (d: Draft) => boolean): void {
  if (document.querySelector('.dlg-drafts')) return;
  const back = el('div', '', 'dlg-modal');
  back.innerHTML = '<div class="dlg-form dlg-drafts" role="dialog" aria-label="Черновики"><h2>Черновики</h2><p class="dlg-hint">Хранятся на этом компьютере. На почтовый сервер не отправляются.</p><div class="dlg-draft-undo" role="status"></div><div class="dlg-draft-list"></div><div class="dlg-actions"><button type="button" class="dlg-btn" data-f="close">Закрыть</button></div></div>';
  const list = back.querySelector<HTMLElement>('.dlg-draft-list')!;
  const undo = back.querySelector<HTMLElement>('.dlg-draft-undo')!;
  const button = (text: string, run: () => void): HTMLButtonElement => { const b = el('button', text, 'dlg-btn'); b.type = 'button'; b.onclick = run; return b; };
  const draw = (): void => {
    const all = listDrafts();
    list.replaceChildren(...all.map((d) => {
      const row = el('div', '', 'dlg-task dlg-draft');
      const main = el('button', '', 'dlg-task-open');
      main.type = 'button';
      main.append(el('b', d.data.subject || '(без темы)'), el('small', [d.data.to ? `кому: ${d.data.to}` : 'адресат не указан', new Date(d.updated).toLocaleString('ru-RU'), d.me && `из ${d.me}`].filter(Boolean).join(' · ')));
      main.onclick = () => { if (open(d)) back.remove(); };
      row.append(main, button('Удалить', () => {
        removeDraft(d.id);
        undo.replaceChildren(`Черновик «${d.data.subject || 'без темы'}» удалён. `, button('Отменить', () => { saveDraft(d); undo.replaceChildren(); draw(); }));
        draw();
      }));
      return row;
    }));
    if (!all.length) list.append(el('p', 'Черновиков нет.', 'dlg-hint'));
  };
  back.querySelector<HTMLElement>('[data-f="close"]')!.onclick = () => back.remove();
  back.addEventListener('keydown', (e) => { if (e.key === 'Escape') back.remove(); });
  document.body.append(back);
  draw();
  back.querySelector<HTMLElement>('button')!.focus();
}
