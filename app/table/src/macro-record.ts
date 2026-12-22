// SPDX-License-Identifier: AGPL-3.0-or-later
// «Запись макроса» в окне (ADR-039): имя и сочетание, запись действий, «Остановить запись».
// Записанный макрос живёт до закрытия программы, пока его не добавят в книгу («Сохранить в книгу») или не
// скачают как .bas. Это код самого пользователя, он выполняется отдельно от макросов файла.
import type { Model } from './engine';
import { currentPolicy } from './macro-policy';
import { keyAllowed } from './macro-keys';
import { isMacroRunning } from './macro-run';
import { Recorder, validMacroName } from './vba/recorder';

export interface RecordedModule { name: string; kind: string; source: string }

export interface RecordHost {
  model(): Model;
  position(): { sheet: number; row: number; column: number };
  toast(text: string, ms?: number): void;
  focus(): void;
}

const recorded = new WeakMap<Model, RecordedModule[]>();
let current: { model: Model; recorder: Recorder; name: string } | null = null;
let relative = false;

export const recordedModules = (m: Model): RecordedModule[] => recorded.get(m) ?? [];
export const isRecordedModule = (m: Model, name: string): boolean => recordedModules(m).some((x) => x.name === name);
export const isRecording = (): boolean => current !== null;

/** Свой записанный макрос запрещает только политика организации. */
export function ownMacrosAllowed(): { ok: true } | { ok: false; why: string } {
  const p = currentPolicy();
  return p && (p.strict || (p.lockLevel && p.level === 'disableAll'))
    ? { ok: false, why: 'Макросы запрещены администратором.' }
    : { ok: true };
}

export function toggleRelative(host: RecordHost): void {
  relative = !relative;
  host.toast(current ? 'Способ записи ссылок изменится со следующей записи.' : relative ? 'Запись: относительные ссылки.' : 'Запись: абсолютные ссылки.', 4000);
}

function indicator(show: boolean, stop: () => void): void {
  document.getElementById('macro-recording')?.remove();
  if (!show) return;
  const bar = document.createElement('div');
  bar.id = 'macro-recording';
  bar.className = 'macro-recording';
  const label = document.createElement('span');
  label.textContent = '● Идёт запись макроса';
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'macro-record-stop';
  button.textContent = 'Остановить запись';
  button.addEventListener('click', stop);
  bar.append(label, button);
  document.body.append(bar);
}

export function stopRecording(host: RecordHost): void {
  if (!current) return;
  const { model, recorder, name } = current;
  current = null;
  indicator(false, () => {});
  const list = recordedModules(model);
  let n = list.length + 1;
  while (list.some((x) => x.name === `Запись${n}`)) n++;
  recorded.set(model, [...list, { name: `Запись${n}`, kind: 'standard', source: recorder.stop() }]);
  host.toast(`Макрос «${name}» записан. Пока он хранится до закрытия программы: «Разработчик, Макросы» добавит его в книгу или скачает .bas.`, 10000);
  host.focus();
}

/** Кнопка «Запись макроса»: повторное нажатие останавливает. */
export function toggleRecording(host: RecordHost, taken: string[]): void {
  if (current) { stopRecording(host); return; }
  const overlay = document.getElementById('recovery')!;
  const close = () => { overlay.hidden = true; overlay.replaceChildren(); host.focus(); };
  let n = 1;
  while (taken.some((t) => t.toLowerCase() === `макрос${n}`)) n++;
  const box = document.createElement('div');
  box.className = 'modal small macro-record-dialog';
  box.innerHTML = '<h2>Запись макроса</h2><p><label>Имя макроса<br><input type="text" id="macro-record-name" class="macro-input" autocomplete="off" spellcheck="false"></label></p>'
    + '<p><label>Сочетание клавиш: Ctrl + <input type="text" id="macro-record-key" maxlength="1" size="2" autocomplete="off"></label></p>'
    + '<p class="macro-record-note">Записываются значения и формулы, оформление, строки и столбцы, сортировка, копирование, листы. Чего записать нельзя, отмечается в коде комментарием.</p>'
    + '<p class="macro-record-error" role="alert"></p>';
  const name = box.querySelector<HTMLInputElement>('#macro-record-name')!;
  const key = box.querySelector<HTMLInputElement>('#macro-record-key')!;
  const error = box.querySelector<HTMLElement>('.macro-record-error')!;
  name.value = `Макрос${n}`;
  const start = () => {
    if (!validMacroName(name.value)) { error.textContent = 'Имя начинается с буквы, без пробелов и знаков.'; return; }
    if (taken.some((t) => t.toLowerCase() === name.value.toLowerCase())) { error.textContent = 'Макрос с таким именем уже есть.'; return; }
    if (key.value && !keyAllowed(key.value)) { error.textContent = 'Это сочетание занято программой или недопустимо.'; return; }
    const model = host.model();
    close();
    current = { model, name: name.value, recorder: new Recorder(model, { name: name.value, hotkey: key.value || undefined, relative, start: host.position(), muted: isMacroRunning }) };
    indicator(true, () => stopRecording(host));
  };
  const row = document.createElement('div');
  row.className = 'modal-actions';
  const cancel = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Отмена' });
  cancel.addEventListener('click', close);
  const ok = Object.assign(document.createElement('button'), { type: 'button', textContent: 'ОК', className: 'primary' });
  ok.id = 'macro-record-ok';
  ok.addEventListener('click', start);
  row.append(cancel, ok);
  box.append(row);
  overlay.replaceChildren(box);
  overlay.hidden = false;
  overlay.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } if (e.key === 'Enter') { e.preventDefault(); start(); } };
  name.select();
}

/** Изменить текст записанного модуля (он живёт только в программе). */
export function setRecordedSource(m: Model, name: string, source: string): void {
  recorded.set(m, recordedModules(m).map((x) => (x.name === name ? { ...x, source } : x)));
}

/** Можно ли пытаться добавить макрос в книгу: нужен проект VBA в ней. */
export function canSaveToBook(m: Model): { ok: true } | { ok: false; why: string } {
  if (!m.addVbaModule || !m.hasMacros?.()) return { ok: false, why: 'В книге ещё нет проекта VBA (её сохраняли без макросов): добавить макрос в неё пока нельзя, скачайте .bas.' };
  return { ok: true };
}

/**
 * Добавить записанный модуль в проект VBA книги. Книга в памяти меняется, файл — только по «Сохранить».
 * Ошибка (подписанный или защищённый проект и т. п.) означает, что книга не изменена.
 */
export function saveToBook(m: Model, module: RecordedModule): { ok: true; name: string } | { ok: false; why: string } {
  const can = canSaveToBook(m);
  if (!can.ok) return can;
  const taken = new Set((m.vbaModules?.() ?? []).map((x) => x.name.toLowerCase()));
  let n = 1;
  let name = module.name;
  while (taken.has(name.toLowerCase())) name = `Запись${++n}`;
  try {
    m.addVbaModule!(name, module.source);
  } catch (e) {
    return { ok: false, why: e instanceof Error ? e.message : String(e) };
  }
  recorded.set(m, recordedModules(m).filter((x) => x !== module));
  return { ok: true, name };
}

/** Сохранить модуль как .bas (скачивание). */
export function downloadModule(m: RecordedModule): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([`Attribute VB_Name = "${m.name}"\r\n${m.source.replace(/\n/g, '\r\n')}`], { type: 'text/plain;charset=utf-8' }));
  a.download = `${m.name}.bas`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
