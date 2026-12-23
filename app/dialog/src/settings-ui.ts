// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Настройки». Изменения применяются по «Сохранить»; «Отмена» и Esc ничего не меняют.
import { CHOICES, type Prefs } from './prefs';

const FIELDS: [keyof Prefs, string, string][] = [
  ['days', 'Загрузка', 'Загружать письма за'],
  ['cap', 'Загрузка', 'Не больше писем из папки'],
  ['cards', 'Вид', 'Писем открыто карточками'],
  ['zoom', 'Вид', 'Размер списка и переписки'],
];

export function settingsDialog(current: Prefs, apply: (p: Prefs) => void): void {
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
  const form = box.querySelector('form')!;
  const close = () => box.remove();
  box.querySelector<HTMLElement>('[data-f="close"]')!.onclick = close;
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  form.onsubmit = (e) => {
    e.preventDefault();
    const next = { ...current };
    for (const [key] of FIELDS) next[key] = Number((form.elements.namedItem(key) as HTMLSelectElement).value);
    close();
    apply(next);
  };
  document.body.append(box);
  form.querySelector('select')!.focus();
}
