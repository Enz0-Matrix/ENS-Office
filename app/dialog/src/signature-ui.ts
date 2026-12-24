// SPDX-License-Identifier: AGPL-3.0-or-later
// Визуальный редактор подписи: шаблоны, поля, панель оформления, картинка (логотип).
import { ask, askText } from './ask';
import { cleanSignature, isEmpty, loadSignature, saveSignature, TEMPLATES, type Fields } from './signature';

const FIELDS: [keyof Fields, string][] = [['name', 'Имя и фамилия'], ['title', 'Должность'], ['org', 'Организация'], ['phone', 'Телефон'], ['email', 'Эл. почта'], ['site', 'Сайт']];
const MAX_WIDTH = 320;

/** Картинка уменьшается до ширины подписи и хранится внутри неё. */
async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_WIDTH / bmp.width);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

export function signatureDialog(me: string, done: () => void = () => {}): void {
  const sig = loadSignature(me);
  const box = document.createElement('div');
  box.className = 'dlg-modal dlg-sig-modal';
  box.innerHTML = `<div class="dlg-form dlg-sig" role="dialog" aria-label="Подпись">
    <h2>Подпись</h2>
    <p class="dlg-hint"></p>
    <details><summary>Данные для шаблонов</summary><div class="dlg-sig-fields"></div></details>
    <div class="dlg-sig-row" data-f="templates"><span>Шаблон:</span></div>
    <div class="dlg-sig-row dlg-sig-tools">
      <button type="button" data-cmd="bold" title="Жирный (Ctrl+B)"><b>Ж</b></button>
      <button type="button" data-cmd="italic" title="Курсив (Ctrl+I)"><i>К</i></button>
      <button type="button" data-cmd="underline" title="Подчёркнутый (Ctrl+U)"><u>Ч</u></button>
      <input type="color" data-f="color" title="Цвет текста" value="#a82d5f">
      <select data-f="size" title="Размер"><option value="">Размер</option><option value="2">Мелкий</option><option value="3">Обычный</option><option value="4">Крупный</option><option value="5">Очень крупный</option></select>
      <button type="button" data-f="link">Ссылка…</button>
      <button type="button" data-f="image">Картинка…</button>
      <button type="button" data-cmd="removeFormat">Без оформления</button>
      <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden>
    </div>
    <div class="dlg-sig-edit" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Текст подписи"></div>
    <label class="dlg-inline"><input type="checkbox" data-f="on"> Добавлять подпись к письмам</label>
    <p class="dlg-err" role="alert" hidden></p>
    <div class="dlg-actions"><button type="button" class="dlg-btn" data-f="cancel">Отмена</button><button type="button" class="dlg-btn primary" data-f="save">Сохранить</button></div>
  </div>`;
  const q = <T extends HTMLElement>(s: string) => box.querySelector<T>(s)!;
  q('.dlg-hint').textContent = me ? `Для ящика ${me}. Хранится на этом компьютере.` : 'Общая подпись: для ящиков без своей. Хранится на этом компьютере.';
  const edit = q<HTMLElement>('.dlg-sig-edit');
  edit.innerHTML = cleanSignature(sig.html);
  const on = q<HTMLInputElement>('[data-f="on"]');
  on.checked = sig.on;

  const inputs = {} as Record<keyof Fields, HTMLInputElement>;
  for (const [key, title] of FIELDS) {
    const l = document.createElement('label');
    l.textContent = title;
    const i = document.createElement('input');
    i.dataset.field = key;
    if (key === 'email') i.value = me;
    l.append(i);
    inputs[key] = i;
    q('.dlg-sig-fields').append(l);
  }
  const values = () => Object.fromEntries(FIELDS.map(([k]) => [k, inputs[k].value])) as unknown as Fields;
  for (const t of TEMPLATES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.template = t.id;
    b.textContent = t.title;
    b.onclick = async () => {
      if (!isEmpty(edit.innerHTML) && !(await ask('Заменить текущий текст подписи шаблоном?', 'Заменить'))) return;
      edit.innerHTML = cleanSignature(t.build(values()));
      edit.focus();
    };
    q('[data-f="templates"]').append(b);
  }

  // Выделение запоминается: поле цвета, список и окна ввода забирают фокус.
  let range: Range | null = null;
  const remember = () => { const s = getSelection(); if (s?.rangeCount && edit.contains(s.anchorNode)) range = s.getRangeAt(0).cloneRange(); };
  edit.addEventListener('keyup', remember);
  edit.addEventListener('mouseup', remember);
  edit.addEventListener('blur', remember);
  const exec = (cmd: string, value?: string) => {
    edit.focus();
    if (range) { const s = getSelection()!; s.removeAllRanges(); s.addRange(range); }
    document.execCommand(cmd, false, value);
    remember();
  };
  box.querySelectorAll<HTMLButtonElement>('[data-cmd]').forEach((b) => {
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => exec(b.dataset.cmd!);
  });
  q<HTMLInputElement>('[data-f="color"]').oninput = (e) => exec('foreColor', (e.target as HTMLInputElement).value);
  q<HTMLSelectElement>('[data-f="size"]').onchange = (e) => { const s = e.target as HTMLSelectElement; if (s.value) exec('fontSize', s.value); s.value = ''; };
  q('[data-f="link"]').onclick = async () => {
    remember();
    const url = (await askText('Адрес ссылки, например https://example.ru'))?.trim();
    if (!url) return;
    const href = /^(https?|mailto|tel):/i.test(url) ? url : `https://${url}`;
    if (range && !range.collapsed) exec('createLink', href);
    else { const a = document.createElement('a'); a.href = href; a.textContent = url; exec('insertHTML', a.outerHTML); }
  };
  const file = q<HTMLInputElement>('input[type="file"]');
  q('[data-f="image"]').onclick = () => { remember(); file.click(); };
  file.onchange = async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    try { exec('insertImage', await shrink(f)); } catch { err.hidden = false; err.textContent = 'Не удалось прочитать картинку.'; }
  };
  // Вставка из буфера проходит ту же чистку, что и письма.
  edit.addEventListener('paste', (e) => {
    const html = e.clipboardData?.getData('text/html');
    if (!html) return;
    e.preventDefault();
    document.execCommand('insertHTML', false, cleanSignature(html));
  });

  const err = q<HTMLElement>('.dlg-err');
  const close = () => box.remove();
  q('[data-f="cancel"]').onclick = close;
  q('[data-f="save"]').onclick = () => {
    try { saveSignature(me, { html: isEmpty(edit.innerHTML) ? '' : edit.innerHTML, on: on.checked }); } catch { err.hidden = false; err.textContent = 'Не удалось сохранить: картинка слишком большая.'; return; }
    close();
    done();
  };
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('.dlg-confirm')) { e.stopPropagation(); close(); } });
  document.body.append(box);
  edit.focus();
}
