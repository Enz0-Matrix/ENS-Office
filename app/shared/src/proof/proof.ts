// SPDX-License-Identifier: AGPL-3.0-or-later
// Общая проверка орфографии редакторов: подчёркивает ошибки в редактируемых областях и отдаёт варианты замены.
// Работает по тексту DOM и не меняет его, поэтому одинакова для всех редакторов; замену делает сам редактор
// (обычной правкой, с отменой). Проверяется только видимая на экране часть: скорость не зависит от размера файла.

import './proof.css';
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
  range: Range;
}

interface Segment { node: Text; start: number }
interface Block { text: string; segments: Segment[] }

const NAME = 'ens-spell';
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
const watched = new Set<HTMLElement>();

/** Есть ли в браузере подсветка диапазонов (Chromium 105+). Без неё остаётся проверка самого браузера. */
export const proofSupported = (): boolean => typeof Highlight !== 'undefined' && !!CSS.highlights;
export const proofEnabled = (): boolean => enabled && proofSupported();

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
function typing(r: Range): boolean {
  const s = getSelection();
  if (!inTyping || !s?.isCollapsed || !s.anchorNode) return false;
  try { return r.isPointInRange(s.anchorNode, s.anchorOffset); } catch { return false; }
}

async function scan(): Promise<void> {
  if (running) { again = true; return; }
  running = true;
  try {
    const list: { block: Block; word: Word }[] = [];
    if (host && proofEnabled()) {
      const roots = host.roots().filter((r) => r.isConnected);
      for (const root of roots) {
        if (!watched.has(root)) { watched.add(root); observer?.observe(root, { subtree: true, childList: true, characterData: true }); }
        for (const block of blocks(root)) {
          if (!visible(block)) continue;
          for (const word of words(block.text)) list.push({ block, word });
        }
      }
      await learn(list.map((x) => x.word));
    }
    // Пока ждали словарь, текст мог измениться: тогда результат устарел, придёт следующий проход.
    if (again) return;
    found = list
      .filter(({ word }) => known(word.text) === false && !skipped.has(word.text.toLowerCase()) && !host!.ignored(word.text))
      .filter(({ block }) => block.segments.every((s) => s.node.isConnected && s.start + s.node.length <= block.text.length))
      .map(({ block, word }) => ({ word: word.text, lang: word.lang, range: toRange(block, word) }));
    paint();
  } catch (e) {
    console.warn('Проверка орфографии недоступна', e);
  } finally {
    running = false;
    if (again) { again = false; schedule(); }
  }
}

function paint(): void {
  if (!proofSupported()) return;
  const show = found.filter((m) => !typing(m.range));
  if (show.length) CSS.highlights.set(NAME, new Highlight(...show.map((m) => m.range)));
  else CSS.highlights.delete(NAME);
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
  document.addEventListener('scroll', () => schedule(), { capture: true, passive: true });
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

/** «Пропустить всё»: до закрытия программы. */
export function skipWord(word: string): void {
  skipped.add(word.toLowerCase());
  schedule(0);
}

/** Варианты замены с заглавной буквой там, где она была в слове. */
export async function suggestions(m: Misspelled): Promise<string[]> {
  const list = await suggest(m.word, m.lang);
  const capital = m.word[0] !== m.word[0].toLowerCase();
  return list.map((s) => (capital ? s[0].toUpperCase() + s.slice(1) : s));
}

/** Для проверок: что сейчас подчёркнуто. */
export const misspelledWords = (): string[] => found.filter((m) => !typing(m.range)).map((m) => m.word);
