// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Настройки». Изменения применяются по «Сохранить»; «Отмена» и Esc ничего не меняют.
import { CHOICES, type Prefs } from './prefs';

const FIELDS: [keyof Prefs, string, string][] = [
  ['days', 'Загрузка', 'Загружать письма за'],
  ['cap', 'Загрузка', 'Не больше писем из папки'],
  ['cache', 'Загрузка', 'Хранить копию писем на компьютере'],
  ['check', 'Уведомления', 'Новая почта: сразу, а без поддержки сервера'],
  ['preview', 'Уведомления', 'Показывать в уведомлении'],
  ['cards', 'Вид', 'Писем открыто карточками'],
  ['zoom', 'Вид', 'Размер списка и переписки'],
];

/** Помощник и тема: общие с другими редакторами, поэтому живут не в Prefs. */
export interface Extras { helper: boolean; setHelper: (on: boolean) => void; spell: boolean; setSpell: (on: boolean) => void; theme: () => void }

export function settingsDialog(current: Prefs, apply: (p: Prefs) => void, extras: Extras): void {
  if (document.querySelector('.dlg-settings')) return;
  const box = document.createElement('div');
  box.className = 'dlg-modal';
  box.innerHTML = '<form class="dlg-form dlg-settings" role="dialog" aria-label="Настройки"><h2>Настройки</h2><div class="dlg-fields"></div><div class="dlg-actions"><button type="button" class="dlg-btn" data-f="close">Отмена</button><button type="submit" class="dlg-btn primary">Сохранить</button></div></form>';
  const fields = box.querySelector('.dlg-fields')!;
  let group = '';
  for (const [key, section, label] of FIELDS) {
    if (section !== group) { group = section; const h = document.createElement('h3'); h.textContent = section; fields.append(h); }
    const row = document.createElement('label');
    row.textContent = label;
    const sel = document.createElement('select');
    sel.name = key;
    for (const [v, text] of CHOICES[key]) sel.add(new Option(text, String(v), false, v === current[key]));
    row.append(sel);
    fields.append(row);
  }
  const h = document.createElement('h3');
  h.textContent = 'Оформление и помощник';
  const theme = document.createElement('button');
  theme.type = 'button';
  theme.className = 'dlg-btn';
  theme.textContent = 'Тема оформления…';
  const helper = document.createElement('label');
  helper.className = 'dlg-inline';
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.name = 'helper';
  check.checked = extras.helper;
  helper.append(check, '«У. Болт»: напомнит о забытом вложении и теме письма');
  const spell = document.createElement('label');
  spell.className = 'dlg-inline';
  const spellCheck = document.createElement('input');
  spellCheck.type = 'checkbox';
  spellCheck.name = 'spell';
  spellCheck.checked = extras.spell;
  spell.append(spellCheck, 'Проверять орфографию (без интернета)');
  fields.append(h, theme, helper, spell);
  theme.onclick = () => { box.remove(); extras.theme(); };
  const form = box.querySelector('form')!;
  const close = () => box.remove();
  box.querySelector<HTMLElement>('[data-f="close"]')!.onclick = close;
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  form.onsubmit = (e) => {
    e.preventDefault();
    const next = { ...current };
    for (const [key] of FIELDS) next[key] = Number((form.elements.namedItem(key) as HTMLSelectElement).value);
    close();
    if (check.checked !== extras.helper) extras.setHelper(check.checked);
    if (spellCheck.checked !== extras.spell) extras.setSpell(spellCheck.checked);
    apply(next);
  };
  document.body.append(box);
  form.querySelector('select')!.focus();
}
