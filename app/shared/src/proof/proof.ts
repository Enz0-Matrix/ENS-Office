// SPDX-License-Identifier: AGPL-3.0-or-later
// Общая проверка орфографии редакторов: подчёркивает ошибки в редактируемых областях и отдаёт варианты замены.
// Работает по тексту DOM и не меняет его, поэтому одинакова для всех редакторов; замену делает сам редактор
// (обычной правкой, с отменой). Проверяется только видимая на экране часть: скорость не зависит от размера файла.

import './proof.css';
import type { Finding } from './rules';
import { known, learn, suggest } from './speller';
import { words, type Word } from './words';

export interface ProofHost {
  /** Редактируемые области, открытые сейчас (текст, колонтитул, сноска, надпись). */
  roots(): HTMLElement[];
  /** Слово из словаря пользователя или пропущенное: не подчёркивать. */
  ignored(word: string): boolean;
}

export interface Misspelled {
  word: string;
  lang: 'ru' | 'en';
  /** Где подчёркнуто. Для поля ввода — в его «зеркале», а не в самом поле. */
  range: Range;
  /** Поле ввода и место слова в его значении (если это не редактируемая область DOM). */
  field?: Field;
  from?: number;
  to?: number;
  /** Находка проверки по кнопке (не орфография): что предложить взамен и почему. */
  hint?: { fix: string; message: string; key: string };
}

export type Field = HTMLInputElement | HTMLTextAreaElement;
const isField = (el: Element): el is Field => el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;

interface Segment { node: Text; start: number }
interface Block { text: string; segments: Segment[] }

const NAME = 'ens-spell';
const HINTS = 'ens-hint';
// Находки проверки по кнопке, по тексту абзаца: после правки абзаца они сами пропадают до следующей проверки.
const hints = new Map<string, Finding[]>();
const BLOCK = /^(P|LI|H[1-6]|TD|TH|DIV|BLOCKQUOTE|PRE|FIGCAPTION|CAPTION|TABLE|TR|UL|OL)$/;
const STORE = 'ens.proof.enabled';
const skipped = new Set<string>();

let host: ProofHost | null = null;
let enabled = (() => { try { return localStorage.getItem(STORE) !== '0'; } catch { return true; } })();
let found: Misspelled[] = [];
let timer = 0;
let running = false;
let again = false;
const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => schedule());
const watched = new WeakSet<HTMLElement>();

/** Есть ли в браузере подсветка диапазонов (Chromium 105+). Без неё остаётся проверка самого браузера. */
export const proofSupported = (): boolean => typeof Highlight !== 'undefined' && !!CSS.highlights;
export const proofEnabled = (): boolean => enabled && proofSupported();

// В поле ввода подсветить диапазон нельзя, поэтому поверх него лежит прозрачный слой с тем же текстом и переносами
// строк («зеркало»): подчёркивается он. Само поле не меняется, мышь проходит сквозь слой.
const mirrors = new Map<Field, HTMLElement>();
const COPY_STYLES = ['font', 'letter-spacing', 'word-spacing', 'text-align', 'text-indent', 'text-transform', 'tab-size', 'direction',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'box-sizing'];

function mirrorOf(field: Field): HTMLElement {
  let m = mirrors.get(field);
  if (!m?.isConnected) {
    m?.remove();
    m = document.createElement('div');
    m.className = 'ens-mirror';
    m.setAttribute('aria-hidden', 'true');
    field.after(m);
    // Слой позиционируется внутри родителя поля: вместе с ним прокручивается и обрезается.
    const parent = field.parentElement!;
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    mirrors.set(field, m);
  }
  const cs = getComputedStyle(field);
  for (const p of COPY_STYLES) m.style.setProperty(p, cs.getPropertyValue(p));
  const area = field instanceof HTMLTextAreaElement;
  m.style.whiteSpace = area ? 'pre-wrap' : 'pre';
  m.style.overflowWrap = area ? 'break-word' : 'normal';
  if (!area) m.style.lineHeight = `${field.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)}px`;
  // Ширина без полосы прокрутки, иначе строки переносятся не там, где в поле.
  const bars = field.offsetWidth - field.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
  Object.assign(m.style, { left: '0px', top: '0px', width: `${field.offsetWidth - Math.max(0, bars)}px`, height: `${field.offsetHeight}px` });
  const at = field.getBoundingClientRect();
  const now = m.getBoundingClientRect();
  Object.assign(m.style, { left: `${at.left - now.left}px`, top: `${at.top - now.top}px` });
  if (m.textContent !== field.value) m.textContent = field.value;
  m.scrollTop = field.scrollTop;
  m.scrollLeft = field.scrollLeft;
  return m;
}

/** Полям и простым областям отключаем проверку браузера, пока работает наша (ProseMirror это делает сам атрибутами). */
const muted = new Set<Element>();
function mute(el: Element): void {
  if (el.classList.contains('ProseMirror') || el.getAttribute('spellcheck') === 'false') return;
  el.setAttribute('spellcheck', 'false');
  for (const old of muted) if (!old.isConnected) muted.delete(old);
  muted.add(el);
}

function dropMirrors(keep: Set<Element>): void {
  for (const [f, m] of mirrors) if (!keep.has(f) || !f.isConnected) { m.remove(); mirrors.delete(f); }
}

/** Абзацы области: текст и куски DOM, из которых он собран. Вложенные нередактируемые вставки разрывают слово. */
function blocks(root: HTMLElement): Block[] {
  const out: Block[] = [];
  let cur: Block = { text: '', segments: [] };
  const flush = () => { if (cur.segments.length) out.push(cur); cur = { text: '', segments: [] }; };
  const walk = (el: Node) => {
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === Node.TEXT_NODE) {
        cur.segments.push({ node: n as Text, start: cur.text.length });
        cur.text += (n as Text).data;
      } else if (n instanceof HTMLElement || n instanceof SVGElement) {
        if (n.getAttribute('contenteditable') === 'false') { cur.text += ' '; continue; }
        const block = BLOCK.test(n.tagName);
        if (block || n.tagName === 'BR') flush();
        walk(n);
        if (block) flush();
      }
    }
  };
  walk(root);
  flush();
  return out;
}

function visible(b: Block): boolean {
  const r = document.createRange();
  r.setStartBefore(b.segments[0].node);
  r.setEndAfter(b.segments[b.segments.length - 1].node);
  const box = r.getBoundingClientRect();
  return box.bottom > -200 && box.top < innerHeight + 200 && box.width > 0;
}

function toRange(b: Block, w: Word): Range {
  const at = (pos: number, end: boolean): [Text, number] => {
    let s = b.segments[0];
    for (const x of b.segments) if (end ? x.start < pos : x.start <= pos) s = x;
    return [s.node, Math.min(pos - s.start, s.node.length)];
  };
  const r = document.createRange();
  r.setStart(...at(w.from, false));
  r.setEnd(...at(w.to, true));
  return r;
}

/** Идёт набор: после клавиши с буквой и до щелчка или перемещения курсора. */
let inTyping = false;

/** Слово, которое сейчас набирают (курсор в его конце или внутри), не подчёркиваем, пока не ушли из него. */
function typing(m: Misspelled): boolean {
  if (!inTyping) return false;
  if (m.field) {
    const at = m.field.selectionStart;
    return document.activeElement === m.field && at === m.field.selectionEnd && at !== null && at > m.from! && at <= m.to!;
  }
  const s = getSelection();
  if (!s?.isCollapsed || !s.anchorNode) return false;
  try { return m.range.isPointInRange(s.anchorNode, s.anchorOffset); } catch { return false; }
}

async function scan(): Promise<void> {
  if (running) { again = true; return; }
  running = true;
  try {
    const list: { block: Block; word: Word; field?: Field }[] = [];
    const noted: Misspelled[] = [];
    if (host && proofSupported() && (proofEnabled() || hints.size)) {
      const roots = host.roots().filter((r) => r.isConnected);
      dropMirrors(new Set(roots));
      for (const root of roots) {
        const field = isField(root) ? root : undefined;
        mute(root);
        const area = field ? mirrorOf(field) : root;
        if (!field && !watched.has(root)) { watched.add(root); observer?.observe(root, { subtree: true, childList: true, characterData: true }); }
        for (const block of blocks(area)) {
          if (!visible(block)) continue;
          if (proofEnabled()) for (const word of words(block.text)) list.push({ block, word, field });
          for (const f of hints.get(block.text) ?? []) {
            const word = block.text.slice(f.from, f.to);
            const key = `${block.text}\n${f.from}\n${f.fix}`;
            if (skipped.has(key.toLowerCase())) continue;
            noted.push({ word, lang: 'ru', range: toRange(block, { text: word, from: f.from, to: f.to, lang: 'ru' }), field, from: f.from, to: f.to, hint: { fix: f.fix, message: f.message, key } });
          }
        }
      }
      await learn(list.map((x) => x.word));
    }
    // Пока ждали словарь, текст мог измениться: тогда результат устарел, придёт следующий проход.
    if (again) return;
    found = list
      .filter(({ word }) => known(word.text) === false && !skipped.has(word.text.toLowerCase()) && !host!.ignored(word.text))
      .filter(({ block }) => block.segments.every((s) => s.node.isConnected && s.start + s.node.length <= block.text.length))
      .map(({ block, word, field }): Misspelled => ({ word: word.text, lang: word.lang, range: toRange(block, word), field, from: word.from, to: word.to }))
      .concat(noted);
    paint();
    if (!proofEnabled() && !hints.size) {
      dropMirrors(new Set());
      for (const el of muted) el.setAttribute('spellcheck', 'true');
      muted.clear();
    }
  } catch (e) {
    console.warn('Проверка орфографии недоступна', e);
  } finally {
    running = false;
    if (again) { again = false; schedule(); }
  }
}

function paint(): void {
  if (!proofSupported()) return;
  const set = (name: string, list: Misspelled[]) => {
    if (list.length) CSS.highlights.set(name, new Highlight(...list.map((m) => m.range)));
    else CSS.highlights.delete(name);
  };
  const show = found.filter((m) => !typing(m));
  set(NAME, show.filter((m) => !m.hint));
  set(HINTS, show.filter((m) => m.hint));
}

/** Перепроверить вскоре: после правки, прокрутки, смены словаря или открытой области. */
export function schedule(delay = 200): void {
  if (running) again = true;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void scan(), delay);
}

export function startProof(h: ProofHost): void {
  host = h;
  if (!proofSupported()) return;
  document.addEventListener('scroll', (e) => {
    // Зеркало прокручиваемого поля двигаем сразу, чтобы черта не отставала от слова.
    const m = e.target instanceof Element ? mirrors.get(e.target as Field) : undefined;
    if (m) { m.scrollTop = (e.target as Field).scrollTop; m.scrollLeft = (e.target as Field).scrollLeft; }
    schedule();
  }, { capture: true, passive: true });
  document.addEventListener('input', () => schedule());
  // Окна с полями открываются и закрываются без смены фокуса: следим и за щелчками.
  document.addEventListener('click', () => schedule(), true);
  document.addEventListener('selectionchange', () => paint());
  document.addEventListener('beforeinput', () => { inTyping = true; }, true);
  document.addEventListener('mousedown', () => { inTyping = false; paint(); }, true);
  document.addEventListener('keydown', (e) => { if (/^(Arrow|Home|End|Page|Escape|Tab)/.test(e.key)) { inTyping = false; paint(); } }, true);
  document.addEventListener('focusin', () => schedule());
  addEventListener('resize', () => schedule());
  schedule(0);
}

export function setProofEnabled(on: boolean): void {
  enabled = on;
  try { localStorage.setItem(STORE, on ? '1' : '0'); } catch { /* без хранилища — до закрытия окна */ }
  schedule(0);
}

/** Ошибка под точкой экрана (для меню по правому щелчку). */
export function misspelledAt(x: number, y: number): Misspelled | null {
  return found.find((m) => [...m.range.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) ?? null;
}

/**
 * Заменить слово там, где редактор не ProseMirror: поле ввода или простая редактируемая область.
 * Через execCommand, чтобы замена отменялась Ctrl+Z.
 */
export function replaceWord(m: Misspelled, text: string): void {
  const f = m.field;
  if (f) {
    if (!f.isConnected || f.readOnly || f.value.slice(m.from, m.to).replace(/[\u00AD\u200B]/g, '').replace(/’/g, "'") !== m.word.replace(/[\u00AD\u200B]/g, '').replace(/’/g, "'")) return;
    f.focus();
    f.setSelectionRange(m.from!, m.to!);
  } else {
    const root = m.range.startContainer.parentElement?.closest<HTMLElement>('[contenteditable="true"]');
    if (!root || m.range.toString() !== m.word) return;
    root.focus();
    const s = getSelection()!;
    s.removeAllRanges();
    s.addRange(m.range);
  }
  document.execCommand('insertText', false, text);
  schedule(0);
}

/** Абзацы всех открытых областей (весь текст, а не только видимый) — для проверки по кнопке. */
export function allLines(): string[] {
  const out = new Set<string>();
  for (const root of host?.roots().filter((r) => r.isConnected) ?? []) {
    if (isField(root)) { for (const l of [root.value]) if (l.trim()) out.add(l); }
    else for (const b of blocks(root)) if (b.text.trim()) out.add(b.text);
  }
  return [...out];
}

/** Показать находки проверки (по тексту абзаца); прежние забываются. */
export function setHints(list: Map<string, Finding[]>): void {
  hints.clear();
  for (const [line, found] of list) if (found.length) hints.set(line, found);
  schedule(0);
}

/** «Пропустить всё»: до закрытия программы. */
export function skipWord(word: string, key = word): void {
  skipped.add(key.toLowerCase());
  schedule(0);
}

/** Варианты замены с заглавной буквой там, где она была в слове. */
export async function suggestions(m: Misspelled): Promise<string[]> {
  if (m.hint) return [m.hint.fix];
  const list = await suggest(m.word, m.lang);
  const capital = m.word[0] !== m.word[0].toLowerCase();
  return list.map((s) => (capital ? s[0].toUpperCase() + s.slice(1) : s));
}

/** Для проверок: что сейчас подчёркнуто. */
export const misspelledWords = (): string[] => found.filter((m) => !typing(m)).map((m) => m.word);
