// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Центр управления безопасностью: макросы» (ADR-039): уровни и доверенные расположения, как в Office.
import { ask } from '../platform';
import {
  LEVEL_LABELS, isTrustablePath, loadSecurity, profile, saveSecurity, type MacroLevel, type MacroSecurity,
} from './security';
import { NO_POLICY, currentPolicy, effectiveSecurity } from './policy';

const ORDER: MacroLevel[] = ['disableAll', 'disableNotify', 'signedOnly', 'enableAll'];

export function openMacroSecurity(focus: () => void, onChange?: () => void): void {
  // В ENS-Table есть свой слой для окон (#recovery); в других приложениях создаём временный.
  const host = document.getElementById('recovery');
  const overlay = host ?? document.body.appendChild(Object.assign(document.createElement('div'), { className: 'overlay' }));
  const sec: MacroSecurity = loadSecurity();
  const policy = currentPolicy() ?? NO_POLICY;
  const shown = effectiveSecurity(sec, policy);
  const levelLocked = policy.strict || (policy.lockLevel && !!policy.level);
  const close = () => { overlay.hidden = true; overlay.replaceChildren(); if (!host) overlay.remove(); focus(); };
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids);
    return e;
  };

  const box = el('div', { className: 'modal macro-security' });
  box.append(el('h2', { textContent: 'Центр управления безопасностью: макросы' }),
    el('p', { textContent: `Уровень определяет, показывать ли предупреждение и можно ли запускать макросы из ${profile.ofFile}.` }));

  if (policy.source || policy.strict) {
    box.append(el('p', { className: 'macro-sec-policy', textContent: policy.strict
      ? `Политика организации не принята (${policy.problem ?? 'ошибка'}): макросы выключены. Обратитесь к администратору.`
      : `Часть параметров задана администратором: ${policy.source}` }));
  }

  const levels = el('fieldset', { className: 'macro-sec-levels' });
  levels.append(el('legend', { textContent: 'Параметры макросов' }));
  for (const lv of ORDER) {
    const input = el('input', { type: 'radio', name: 'macro-level', value: lv, checked: shown.level === lv });
    // Выбрать то, что политика всё равно перебьёт, нельзя.
    input.disabled = levelLocked || effectiveSecurity({ level: lv, trustedLocations: [] }, policy).level !== lv;
    input.id = `macro-level-${lv}`;
    const label = el('label', { htmlFor: input.id }, el('b', { textContent: LEVEL_LABELS[lv].title }), el('small', { textContent: LEVEL_LABELS[lv].hint }));
    const row = el('div', { className: `macro-sec-row${lv === 'enableAll' ? ' danger' : ''}` }, input, label);
    levels.append(row);
  }
  box.append(levels);

  const locs = el('fieldset', { className: 'macro-sec-locs' });
  locs.append(el('legend', { textContent: 'Доверенные расположения' }),
    el('p', { textContent: `${profile.files} из этих папок открываются с включёнными макросами без предупреждения. Сетевые папки не доверяются.` }));
  const list = el('ul', { className: 'macro-sec-list' });
  const msg = el('p', { className: 'macro-sec-msg' });
  const draw = () => {
    list.replaceChildren();
    policy.trustedLocations.forEach((l) => list.append(el('li', {}, el('span', { textContent: `${l.path}${l.subfolders ? ' (с вложенными папками)' : ''}` }), el('small', { textContent: 'от администратора' }))));
    if (!sec.trustedLocations.length && !policy.trustedLocations.length) list.append(el('li', { className: 'empty', textContent: 'Доверенных расположений нет.' }));
    (policy.allowUserLocations ? sec.trustedLocations : []).forEach((l, i) => {
      const rm = el('button', { type: 'button', textContent: 'Удалить', title: `Убрать из доверенных: ${l.path}` });
      rm.addEventListener('click', () => { sec.trustedLocations.splice(i, 1); draw(); });
      list.append(el('li', {}, el('span', { textContent: `${l.path}${l.subfolders ? ' (с вложенными папками)' : ''}` }), rm));
    });
  };
  const path = el('input', { type: 'text', id: 'macro-loc-path', placeholder: 'C:\\Макросы или /home/user/macros', autocomplete: 'off', spellcheck: false });
  const sub = el('input', { type: 'checkbox', id: 'macro-loc-sub', checked: false });
  const add = el('button', { type: 'button', id: 'macro-loc-add', textContent: 'Добавить' });
  add.addEventListener('click', () => {
    const p = path.value.trim();
    if (!isTrustablePath(p)) { msg.textContent = 'Нужен полный путь к папке на этом компьютере (не сетевая папка, без «..»).'; return; }
    if (!sec.trustedLocations.some((l) => l.path === p)) sec.trustedLocations.push({ path: p, subfolders: sub.checked });
    path.value = ''; msg.textContent = ''; draw();
  });
  locs.append(list);
  if (policy.allowUserLocations) locs.append(el('div', { className: 'macro-sec-add' }, path, el('label', {}, sub, ' с вложенными папками'), add), msg);
  else locs.append(el('p', { textContent: 'Добавлять свои расположения запрещено администратором.' }));
  box.append(locs);
  draw();

  const ok = el('button', { className: 'primary', id: 'macro-sec-ok', textContent: 'ОК' });
  const cancel = el('button', { id: 'macro-sec-cancel', textContent: 'Отмена' });
  cancel.addEventListener('click', close);
  ok.addEventListener('click', async () => {
    const picked = levels.querySelector<HTMLInputElement>('input[name="macro-level"]:checked')?.value as MacroLevel | undefined;
    // Уровень, заданный администратором, не записывается поверх личной настройки пользователя.
    const level = levelLocked || picked === shown.level ? sec.level : picked ?? sec.level;
    if (level === 'enableAll' && sec.level !== 'enableAll' &&
      !(await ask('Включить все макросы? Любой файл сможет запускать свой код. Это опасно. Продолжить?', 'Включить', 'Отмена'))) return;
    saveSecurity({ level, trustedLocations: sec.trustedLocations });
    close();
    onChange?.();
  });
  box.append(el('div', { className: 'modal-actions' }, cancel, ok));
  overlay.replaceChildren(box);
  overlay.hidden = false;
  overlay.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  ok.focus();
}
