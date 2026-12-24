// SPDX-License-Identifier: AGPL-3.0-or-later
// Свои окна вопроса и ввода. Системный confirm() в оболочке Tauri подменён плагином диалогов и возвращает
// обещание, а не ответ: проверка «if (!confirm(…))» там всегда проходит. Поэтому confirm() и prompt() не используем.

function open(text: string, input: boolean, ok: string): Promise<string | null> {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'dlg-modal dlg-ask';
    const form = document.createElement('form');
    form.className = 'dlg-form';
    form.setAttribute('role', 'alertdialog');
    form.setAttribute('aria-label', text);
    const p = document.createElement('p');
    p.className = 'dlg-ask-text';
    p.textContent = text;
    const field = document.createElement('textarea');
    field.rows = 3;
    const actions = document.createElement('div');
    actions.className = 'dlg-actions';
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'dlg-btn';
    no.textContent = 'Отмена';
    const yes = document.createElement('button');
    yes.type = 'submit';
    yes.className = 'dlg-btn primary';
    yes.textContent = ok;
    actions.append(no, yes);
    form.append(p, ...(input ? [field] : []), actions);
    back.append(form);
    const before = document.activeElement as HTMLElement | null;
    const done = (value: string | null): void => { back.remove(); before?.focus?.(); resolve(value); };
    no.onclick = () => done(null);
    form.onsubmit = (e) => { e.preventDefault(); done(input ? field.value : ''); };
    back.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') done(null);
    });
    document.body.append(back);
    // Для вопроса фокус на «Отмена»: случайный Enter ничего не разрушит.
    (input ? field : no).focus();
  });
}

export const ask = async (text: string, ok = 'Да'): Promise<boolean> => (await open(text, false, ok)) !== null;
export const askText = (text: string): Promise<string | null> => open(text, true, 'Добавить');
