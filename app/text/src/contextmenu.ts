// SPDX-License-Identifier: AGPL-3.0-or-later
// Контекстные меню ENS-Text (правый щелчок, Shift+F10, клавиша «Меню»), как в Word/Р7: набор пунктов зависит от того,
// где щёлкнули — текст, выделение, ссылка, рисунок или надпись, таблица. Меню WebView (в нём «Обновить», которое
// перезапускает программу и уносит несохранённое) в документе не показывается.
// Орфография: по подчёркнутому слову меню начинается с вариантов замены (spelling.ts). Если нашу проверку выключили,
// варианты есть в системном меню браузера (Shift+правый щелчок).

import { NodeSelection, TextSelection, type EditorState } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { command, keyLabel, run } from '../../shared/src/commands';
import { schema } from './schema';
import { addWords, isKnownWord } from '../../shared/src/proof/userdict';
import { wordAt } from './dict';
import { proofEnabled, skipWord, spellingAt, suggestions } from './spelling';

export interface CtxHost {
  view: () => EditorView;
  /** Лист документа: правый щелчок внутри него открывает наше меню. */
  sheet: HTMLElement;
  /** Открыть адрес ссылки (в оболочке — системной программой). */
  openLink: (href: string) => void;
  /** Положить текст в буфер обмена. */
  copyText: (text: string) => void;
}

export type CtxKind = 'text' | 'selection' | 'link' | 'image' | 'table';

interface Item { label: string; run: () => void; keys?: string; disabled?: boolean; hint?: boolean; suggest?: boolean }
type Entry = Item | '-';

let H: CtxHost;
let menu: HTMLElement;
let lastKinds: CtxKind[] = [];

/** Ссылка под курсором: адрес и границы (весь фрагмент с той же ссылкой). */
function linkRange(state: EditorState): { href: string; from: number; to: number } | null {
  const $p = state.selection.$from;
  const type = schema.marks.link;
  const mark = type.isInSet($p.marks()) ?? ($p.nodeAfter ? type.isInSet($p.nodeAfter.marks) : null);
  if (!mark) return null;
  const parent = $p.parent, start = $p.start();
  let from = -1, to = -1, pos = start;
  // Непрерывный кусок абзаца с этой ссылкой, содержащий курсор.
  for (let i = 0; i < parent.childCount; i++) {
    const ch = parent.child(i);
    const end = pos + ch.nodeSize;
    if (mark.isInSet(ch.marks)) {
      if (from < 0) from = pos;
      to = end;
    } else if (to >= 0 && to < $p.pos) {
      from = -1; to = -1;
    } else if (to >= $p.pos) break;
    pos = end;
  }
  return from >= 0 && from <= $p.pos && to >= $p.pos ? { href: mark.attrs.href as string, from, to } : null;
}

/** Что под курсором (в порядке приоритета для пунктов меню). */
export function contextKinds(state: EditorState): CtxKind[] {
  const sel = state.selection;
  const kinds: CtxKind[] = [];
  if (sel instanceof NodeSelection && (sel.node.type === schema.nodes.image || sel.node.type === schema.nodes.frame)) return ['image'];
  if (linkRange(state)) kinds.push('link');
  const $f = sel.$from;
  let inTable = sel instanceof CellSelection;
  for (let d = $f.depth; d > 0 && !inTable; d--) if ($f.node(d).type === schema.nodes.table) inTable = true;
  if (inTable) kinds.push('table');
  kinds.push(sel.empty ? 'text' : 'selection');
  return kinds;
}

/** Пункт по команде из общего списка команд (подпись — наша, сочетание клавиш — из команды). */
function cmd(id: string, label: string, keys?: string, arg?: string): Item {
  const c = command(id);
  return { label, keys: keys ?? (c?.keys?.length ? keyLabel(c.keys[0]) : undefined), run: () => run(id, arg), disabled: !c };
}

function items(kinds: CtxKind[]): Entry[] {
  const v = H.view();
  const out: Entry[] = [];
  const empty = v.state.selection.empty;
  const clip: Entry[] = [
    { ...cmd('clipboard.cut', 'Вырезать', 'Ctrl+X'), disabled: empty },
    { ...cmd('clipboard.copy', 'Копировать', 'Ctrl+C'), disabled: empty },
    cmd('clipboard.paste', 'Вставить', 'Ctrl+V'),
    cmd('clipboard.pasteSpecial', 'Специальная вставка…', 'Ctrl+Alt+V'),
  ];
  if (kinds[0] === 'image') {
    const frame = (v.state.selection as NodeSelection).node.type === schema.nodes.frame;
    out.push(...clip, '-');
    if (!frame) {
      if ((v.state.selection as NodeSelection).node.attrs.shape) out.push(cmd('shape.format', 'Формат фигуры…'));
      out.push(cmd('image.format', 'Формат рисунка…'), cmd('image.crop', 'Обрезка'), cmd('image.reset', 'Исходный размер'), '-');
      out.push(cmd('image.wrap', 'В тексте', undefined, 'inline'), cmd('image.wrap', 'За текстом', undefined, 'behind'), cmd('image.wrap', 'Перед текстом', undefined, 'front'), '-');
      out.push(cmd('image.caption', 'Вставить название…'), cmd('image.replace', 'Заменить рисунок…'), ...((v.state.selection as NodeSelection).node.attrs.diagram ? [cmd('diagram.edit', 'Изменить диаграмму или схему…')] : []), cmd('image.effects', 'Эффекты рисунка…'), cmd('image.saveAs', 'Сохранить как рисунок…'), cmd('image.delete', 'Удалить рисунок'));
    } else {
      out.push(cmd('image.front', 'На передний план'), cmd('image.back', 'На задний план'));
    }
    return out;
  }
  out.push(...clip);
  if (kinds.includes('link')) {
    const l = linkRange(v.state)!;
    out.push('-',
      { label: 'Открыть ссылку', keys: 'Ctrl+щелчок', run: () => H.openLink(l.href) },
      { label: 'Изменить ссылку…', run: () => { v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, l.from, l.to))); run('insert.link'); } },
      { label: 'Копировать адрес ссылки', run: () => H.copyText(l.href) },
      { label: 'Удалить ссылку', run: () => { v.dispatch(v.state.tr.removeMark(l.from, l.to, schema.marks.link)); v.focus(); } });
  }
  if (kinds.includes('table')) {
    out.push('-',
      cmd('table.rowBefore', 'Вставить строку выше'), cmd('table.rowAfter', 'Вставить строку ниже'),
      cmd('table.colBefore', 'Вставить столбец слева'), cmd('table.colAfter', 'Вставить столбец справа'), '-',
      cmd('table.delRow', 'Удалить строку'), cmd('table.delCol', 'Удалить столбец'), cmd('table.delete', 'Удалить таблицу'), '-',
      { ...cmd('table.merge', 'Объединить ячейки'), disabled: !(v.state.selection instanceof CellSelection) }, cmd('table.split', 'Разделить ячейку'), '-',
      cmd('table.borderDialog', 'Границы и заливка…'), cmd('table.props', 'Свойства таблицы…'), cmd('table.formula', 'Формула…'));
    return out;
  }
  if (kinds.includes('selection')) {
    out.push('-', cmd('format.bold', 'Полужирный'), cmd('format.italic', 'Курсив'), cmd('format.underline', 'Подчёркнутый'), cmd('format.fontDialog', 'Шрифт…'), cmd('format.clear', 'Очистить форматирование'),
      '-', cmd('typo.apply', 'Типограф для выделенного'));
  }
  if (!kinds.includes('link')) out.push('-', cmd('insert.link', 'Ссылка…'));
  out.push(cmd('list.bullet', 'Маркированный список'), cmd('list.ordered', 'Нумерованный список'), '-', cmd('review.inspector', 'Рентген форматирования'));
  const word = wordAt(v.state);
  if (word && !isKnownWord(word) && !proofEnabled()) {
    out.push('-', { label: `Добавить «${word}» в словарь`, run: () => { addWords(word); } });
  }
  if (word && !isKnownWord(word) && proofEnabled()) out.push('-', { label: `Добавить «${word}» в словарь`, run: () => { addWords(word); } });
  if (!proofEnabled()) out.push('-', { label: 'Орфография: Shift + правый щелчок по слову', run: () => undefined, disabled: true, hint: true });
  return out;
}

type Spelling = NonNullable<ReturnType<typeof spellingAt>>;

/** Пункты для подчёркнутого слова. Варианты замены приходят из фонового потока и встают на место «Подбираю…». */
function spellItems(s: Spelling): Entry[] {
  const word = s.miss.word;
  const hint = s.miss.hint;
  if (hint) return [
    { label: `${hint.message}: ${hint.fix}`, run: () => s.replace(hint.fix) },
    { label: 'Пропустить', run: () => skipWord(word, hint.key) },
  ];
  return [
    { label: 'Подбираю варианты…', run: () => undefined, disabled: true, hint: true, suggest: true },
    '-',
    { label: 'Пропустить слово', run: () => skipWord(word) },
    { label: `Добавить «${word}» в словарь`, run: () => { addWords(word); } },
  ];
}

export function hideContextMenu(): void {
  if (menu) menu.hidden = true;
}

/** Показать меню для текущего выделения в точке экрана (x, y). */
export function showContextMenu(x: number, y: number, spelling = spellingAt(x, y), only = false): void {
  const kinds = contextKinds(H.view().state);
  lastKinds = kinds;
  menu.replaceChildren();
  let prevSep = true;
  // Для слова с ошибкой «Добавить в словарь» уже есть сверху, второй раз не повторяем.
  const rest = only ? [] : items(kinds).filter((e) => !spelling || e === '-' || !e.label.startsWith('Добавить «'));
  for (const e of spelling ? [...spellItems(spelling), '-' as const, ...rest] : rest) {
    if (e === '-') {
      if (!prevSep) menu.append(Object.assign(document.createElement('hr'), { className: 'ctx-sep' }));
      prevSep = true;
      continue;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.disabled = !!e.disabled;
    if (e.hint) b.className = 'ctx-hint';
    b.setAttribute('role', 'menuitem');
    const span = document.createElement('span');
    span.textContent = e.label;
    b.append(span);
    if (e.keys) { const k = document.createElement('small'); k.textContent = e.keys; b.append(k); }
    b.addEventListener('click', () => { hideContextMenu(); (only ? spelling!.view : H.view()).focus(); e.run(); });
    if (e.suggest) b.dataset.suggest = '1';
    menu.append(b);
    prevSep = false;
  }
  if (menu.lastElementChild?.tagName === 'HR') menu.lastElementChild.remove();
  menu.dataset.kind = kinds.join(' ');
  menu.hidden = false;
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - width - 4))}px`;
  menu.style.top = `${Math.max(4, y + height > window.innerHeight - 4 ? y - height : y)}px`;
  (menu.querySelector('button:not(:disabled)') as HTMLElement | null)?.focus({ preventScroll: true });
  if (spelling && !spelling.miss.hint) void showSuggestions(spelling);
}

async function showSuggestions(s: Spelling): Promise<void> {
  const wait = menu.querySelector<HTMLButtonElement>('[data-suggest]');
  const list = await suggestions(s.miss).catch(() => []);
  // Меню уже закрыли или открыли другое.
  if (!wait?.isConnected || menu.hidden) return;
  if (!list.length) { wait.firstElementChild!.textContent = 'Нет вариантов замены'; return; }
  const buttons = list.map((text) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ctx-suggest';
    b.setAttribute('role', 'menuitem');
    b.append(Object.assign(document.createElement('span'), { textContent: text }));
    b.addEventListener('click', () => { hideContextMenu(); s.replace(text); });
    return b;
  });
  wait.replaceWith(...buttons);
  const box = menu.getBoundingClientRect();
  if (box.bottom > window.innerHeight - 4) menu.style.top = `${Math.max(4, window.innerHeight - 4 - box.height)}px`;
  buttons[0].focus({ preventScroll: true });
}

/** Правый щелчок: курсор встаёт в точку щелчка, если она вне выделения (как в Word); по рисунку — рисунок выделяется. */
function placeSelection(e: MouseEvent): void {
  const v = H.view();
  const t = e.target as HTMLElement;
  if (t.closest('.img-ov')) return; // рамка выделенного рисунка: работаем с ним
  const img = t.closest('img, .frame-box');
  // Внутри плавающей таблицы или надписи щелчок по тексту или ячейке — это работа с содержимым: курсор встаёт в ячейку или абзац,
  // меню берёт пункты таблицы (строки, столбцы, объединение). Рамка выделяется как объект только щелчком по её краю и по самой рамке.
  const inContent = !!img && img.classList.contains('frame-box') && t !== img && !!t.closest('p, h1, h2, h3, h4, h5, h6, td, th, li');
  if (img && !inContent && v.dom.contains(img)) {
    let pos = v.posAtDOM(img, 0);
    if (img.classList.contains('frame-box')) {
      const $p = v.state.doc.resolve(pos);
      let d = $p.depth;
      while (d > 0 && $p.node(d).type !== schema.nodes.frame) d--;
      pos = d > 0 ? $p.before(d) : -1;
    }
    const n = pos >= 0 ? v.state.doc.nodeAt(pos) : null;
    if (n && (n.type === schema.nodes.image || n.type === schema.nodes.frame)) { v.dispatch(v.state.tr.setSelection(NodeSelection.create(v.state.doc, pos))); return; }
  }
  const sel = v.state.selection;
  if (sel instanceof CellSelection && t.closest('.selectedCell')) return;
  if (inContent) {
    // Координаты плавающей рамки браузер переводит в позицию неточно: берём блок под щелчком и ставим курсор в его начало.
    const blk = t.closest('p, h1, h2, h3, h4, h5, h6, li, td, th') as HTMLElement | null;
    if (blk && v.dom.contains(blk)) {
      const pos = v.posAtDOM(blk, 0);
      if (!sel.empty && !(sel instanceof NodeSelection) && pos >= sel.from && pos <= sel.to) return;
      v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(pos))));
      return;
    }
  }
  const at = v.posAtCoords({ left: e.clientX, top: e.clientY });
  if (!at) return;
  if (!sel.empty && !(sel instanceof NodeSelection) && at.pos >= sel.from && at.pos <= sel.to) return;
  v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(at.pos))));
}

export function initContextMenu(host: CtxHost): void {
  H = host;
  menu = document.createElement('div');
  menu.className = 'context-menu ctx-text';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  document.body.append(menu);

  document.addEventListener('contextmenu', (e) => {
    const t = e.target as HTMLElement | null;
    if (!t || t.closest('input, textarea, select')) return; // в полях ввода — обычное меню с «Вставить»
    if (menu.contains(t)) { e.preventDefault(); return; }
    const inHf = !!t.closest('.hf-edit');
    // Подчёркнутое слово в колонтитуле или сноске: меню только с вариантами замены.
    const other = spellingAt(e.clientX, e.clientY);
    if (other && other.view !== H.view()) { e.preventDefault(); showContextMenu(e.clientX, e.clientY, other, true); return; }
    const inDoc = H.sheet.contains(t) && !inHf;
    // Shift+правый щелчок по тексту (и в колонтитуле) — системное меню: в нём варианты исправления орфографии.
    if (e.shiftKey && (inHf || (inDoc && H.view().dom.contains(t)))) { hideContextMenu(); return; }
    e.preventDefault();
    if (!inDoc || document.querySelector('.modal')) { hideContextMenu(); return; }
    placeSelection(e);
    H.view().focus();
    showContextMenu(e.clientX, e.clientY);
  });
  // Клавиатура: Shift+F10 и клавиша «Меню» — меню у курсора.
  H.sheet.addEventListener('keydown', (e) => {
    if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
    e.preventDefault();
    const v = H.view();
    const c = v.coordsAtPos(v.state.selection.head);
    showContextMenu(c.left, c.bottom);
  });
  menu.addEventListener('keydown', (e) => {
    const btns = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      hideContextMenu();
      H.view().focus();
    }
  });
  document.addEventListener('mousedown', (e) => { if (!menu.hidden && !menu.contains(e.target as Node)) hideContextMenu(); }, true);
  window.addEventListener('blur', hideContextMenu);
  window.addEventListener('resize', hideContextMenu);
  H.sheet.parentElement?.addEventListener('scroll', hideContextMenu);
}

/** Для тестов: что показало последнее меню. */
export const lastMenuKinds = (): CtxKind[] => lastKinds;
