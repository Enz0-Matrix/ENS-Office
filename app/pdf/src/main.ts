// SPDX-License-Identifier: AGPL-3.0-or-later
// ENS-PDF 0.0.1 (этап 1): открыть, листать, масштаб, миниатюры, поиск, сохранить копию. Правки — следующие этапы
// (docs/10-ens-pdf-plan.md). Лента, темы, помощник и «Что-то не так» — общий код (app/shared).

import '../../shared/src/styles.css';
import './pdf.css';
import './icons';
import { allCommands, command, handleKey, matchScore, register, run } from '../../shared/src/commands';
import { boltApply } from '../../shared/src/bolt';
import { configureEggs, showCredits } from '../../shared/src/eggs';
import { loadFonts } from '../../shared/src/fonts';
import { installInputMenu } from '../../shared/src/input-menu';
import { installProblemReport } from '../../shared/src/problem-report';
import { icon, renderRibbon, type RibbonTab } from '../../shared/src/ribbon';
import { showStartupSplash } from '../../shared/src/splash';
import { call } from './engine';
import type { DocInfo, Rect } from './engine-types';
import { pdfLogo } from './logo';
import { bindThemeUi, initThemes, themeDialog } from './themes-ui';
import { APP_VERSION } from './version';
import { cssWidth, mark, Pages } from './viewer';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

configureEggs({ name: 'ENS-PDF', version: APP_VERSION });

// ---------- состояние ----------

interface Open { name: string; bytes: Uint8Array; info: DocInfo }
let doc: Open | null = null;
let zoom: number | 'width' = 'width';
let current = 0;

const pagesEl = $('pages');
const thumbsEl = $('thumbs');

/** Масштаб «по ширине»: по самой широкой странице. */
function scale(): number {
  if (zoom !== 'width') return zoom;
  const widest = Math.max(...(doc?.info.sizes.map((s) => s.w) ?? [595]));
  return Math.max(0.1, (pagesEl.clientWidth - 32) / cssWidth(widest, 1));
}

function sheet(i: number, cls: string): HTMLElement {
  const frame = document.createElement('div');
  frame.className = cls;
  frame.setAttribute('role', 'img');
  frame.setAttribute('aria-label', `Страница ${i + 1}`);
  return frame;
}

const view = new Pages(pagesEl, (w) => cssWidth(w, scale()), (i) => { const f = sheet(i, 'sheet'); return { el: f, frame: f }; });
const thumbs = new Pages(thumbsEl, () => 120, (i) => {
  const el = document.createElement('button');
  el.className = 'thumb';
  const frame = sheet(i, 'sheet');
  el.append(frame, String(i + 1));
  el.addEventListener('click', () => goPage(i));
  return { el, frame };
});

// ---------- окна и сообщения ----------

let toastTimer = 0;
function toast(text: string, ms = 6000): void {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { t.hidden = true; }, ms);
}

function notice(text: string): void {
  const n = $('notice');
  const span = document.createElement('span');
  span.textContent = text;
  const ok = document.createElement('button');
  ok.textContent = 'Понятно';
  ok.onclick = () => { n.hidden = true; };
  n.replaceChildren(span, ok);
  n.hidden = !text;
}

function dialog(build: (box: HTMLElement, close: () => void) => void, onClose?: () => void): void {
  const ov = $('dialog');
  const box = document.createElement('div');
  box.className = 'modal small';
  box.setAttribute('role', 'dialog');
  const close = () => { ov.hidden = true; ov.replaceChildren(); document.removeEventListener('keydown', onKey, true); onClose?.(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  build(box, close);
  ov.replaceChildren(box);
  ov.hidden = false;
  box.querySelector<HTMLElement>('input, button.primary')?.focus();
}

/** Пароль к файлу; null — отказались. Пароль нигде не сохраняется. */
function askPassword(name: string, wrong: boolean): Promise<string | null> {
  return new Promise((done) => {
    let value: string | null = null;
    dialog((box, close) => {
      const h = document.createElement('h2');
      h.textContent = 'Файл защищён паролем';
      const p = document.createElement('p');
      p.textContent = wrong ? 'Пароль не подошёл, попробуйте ещё раз.' : name;
      const input = document.createElement('input');
      input.type = 'password';
      input.className = 'dlg-field';
      input.setAttribute('aria-label', 'Пароль');
      const actions = document.createElement('div');
      actions.className = 'dlg-actions';
      const cancel = document.createElement('button');
      cancel.textContent = 'Отмена';
      cancel.onclick = close;
      const ok = document.createElement('button');
      ok.className = 'primary';
      ok.textContent = 'Открыть';
      ok.onclick = () => { value = input.value; close(); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok.click(); });
      actions.append(cancel, ok);
      box.append(h, p, input, actions);
    }, () => done(value));
  });
}

// ---------- открыть и сохранить ----------

async function openBytes(bytes: Uint8Array, name: string): Promise<void> {
  try {
    let password = '';
    let info = await call('open', bytes, password);
    for (let tries = 0; 'needPassword' in info; tries++) {
      const p = await askPassword(name, tries > 0);
      if (p === null) return;
      password = p;
      info = await call('open', bytes, password);
    }
    doc = { name, bytes, info };
  } catch (e) {
    toast(`«${name}»: ${(e as Error).message}`);
    return;
  }
  const { info } = doc;
  current = 0;
  closeFind();
  document.title = `${name} — ENS-PDF`;
  $('doc-name').textContent = name;
  const warn: string[] = [];
  if (info.signatures) warn.push('В файле есть электронная подпись. Эта версия не проверяет её; копия, сохранённая программой, совпадает с исходным файлом.');
  if (info.xfa) warn.push('Это форма XFA: такие поля программа не показывает и не заполняет.');
  notice(warn.join(' '));
  view.load(info.sizes);
  thumbs.load(info.sizes);
  showPosition();
}

/** Пока правок нет, копия — это исходные байты без изменений: подпись и всё содержимое сохраняются. */
function saveCopy(): void {
  if (!doc) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([doc.bytes as BlobPart], { type: 'application/pdf' }));
  a.download = doc.name.replace(/\.pdf$/i, '') + ' (копия).pdf';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

async function openFile(f: File): Promise<void> {
  await openBytes(new Uint8Array(await f.arrayBuffer()), f.name);
}

// ---------- листание и масштаб ----------

function goPage(i: number): void {
  if (!doc) return;
  const frame = view.frame(Math.max(0, Math.min(i, doc.info.sizes.length - 1)));
  if (frame) pagesEl.scrollTop += frame.getBoundingClientRect().top - pagesEl.getBoundingClientRect().top - 8;
}

function showPosition(): void {
  $('status-page').textContent = doc ? `Страница ${current + 1} из ${doc.info.sizes.length}` : '';
  $('zoom-val').textContent = `${Math.round(scale() * 100)}%`;
  thumbsEl.querySelectorAll('.thumb').forEach((t, i) => t.classList.toggle('active', i === current));
}

pagesEl.addEventListener('scroll', () => {
  if (!doc) return;
  const middle = pagesEl.getBoundingClientRect().top + pagesEl.clientHeight / 2;
  // Двоичный поиск: листы идут по порядку, а их могут быть тысячи.
  let lo = 0, hi = doc.info.sizes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (view.frame(mid)!.getBoundingClientRect().bottom < middle) lo = mid + 1; else hi = mid;
  }
  if (lo === current) return;
  current = lo;
  showPosition();
  thumbsEl.querySelector('.thumb.active')?.scrollIntoView({ block: 'nearest' });
});

function setZoom(z: number | 'width'): void {
  if (!doc) return;
  const at = current;
  zoom = z === 'width' ? z : Math.max(0.1, Math.min(5, z));
  view.layout();
  goPage(at);
  showPosition();
}
pagesEl.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  setZoom(scale() * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
}, { passive: false });

// ---------- поиск по документу ----------

const findInput = $<HTMLInputElement>('find-input');
let found: { query: string; page: number; hits: Rect[][]; k: number } | null = null;
let finding = 0;

function clearMarks(): void {
  pagesEl.querySelectorAll('.hit').forEach((e) => e.remove());
}

function closeFind(): void {
  $('find').hidden = true;
  $('find-count').textContent = '';
  finding++;
  found = null;
  clearMarks();
}

/** Следующее (dir = 1) или предыдущее вхождение, с переходом по страницам по кругу. */
async function find(dir: 1 | -1): Promise<void> {
  const query = findInput.value;
  if (!doc || !query) return;
  const ticket = ++finding;
  const n = doc.info.sizes.length;
  const same = found?.query === query;
  if (same && found!.hits[found!.k + dir]) found!.k += dir;
  else {
    const from = same ? found!.page : current;
    let next: typeof found = null;
    for (let step = same ? 1 : 0; step <= n && !next; step++) {
      const page = (((from + dir * step) % n) + n) % n;
      $('find-count').textContent = `Ищу… стр. ${page + 1}`;
      const hits = await call('find', page, query);
      if (ticket !== finding) return;
      if (hits.length) next = { query, page, hits, k: dir > 0 ? 0 : hits.length - 1 };
    }
    found = next;
  }
  clearMarks();
  if (!found) { $('find-count').textContent = 'Не найдено'; return; }
  $('find-count').textContent = `Стр. ${found.page + 1}: ${found.k + 1} из ${found.hits.length}`;
  const frame = view.frame(found.page)!;
  mark(frame, found.hits, found.k);
  frame.querySelector('.hit.current')?.scrollIntoView({ block: 'center', inline: 'nearest' });
}

findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); void find(e.shiftKey ? -1 : 1); }
  if (e.key === 'Escape') closeFind();
});
$('find-next').onclick = () => void find(1);
$('find-prev').onclick = () => void find(-1);
$('find-close').onclick = closeFind;

// ---------- команды и лента ----------

register(
  { id: 'file.open', label: 'Открыть', keys: ['Ctrl+KeyO'], keywords: ['open', 'pdf', 'файл'], run: () => $<HTMLInputElement>('file-input').click() },
  { id: 'file.save', label: 'Сохранить копию', keys: ['Ctrl+KeyS'], keywords: ['save', 'сохранить как', 'копия'], run: saveCopy },
  { id: 'edit.find', label: 'Найти', keys: ['Ctrl+KeyF'], keywords: ['поиск', 'find', 'текст'], run: () => { if (!doc) return; $('find').hidden = false; findInput.focus(); findInput.select(); } },
  { id: 'view.zoomIn', label: 'Увеличить масштаб', keys: ['Ctrl+Equal'], run: () => setZoom(scale() * 1.2) },
  { id: 'view.zoomOut', label: 'Уменьшить масштаб', keys: ['Ctrl+Minus'], run: () => setZoom(scale() / 1.2) },
  { id: 'view.width', label: 'По ширине окна', keys: ['Ctrl+Digit0'], run: () => setZoom('width') },
  { id: 'view.actual', label: 'Настоящий размер', run: () => setZoom(1) },
  { id: 'view.theme', label: 'Тема оформления', keywords: ['theme', 'тема', 'оформление'], run: () => themeDialog() },
  { id: 'help.about', label: 'О программе', keywords: ['версия', 'авторы', 'лицензия'], run: () => showCredits() },
);

const TABS: RibbonTab[] = [
  { id: 'home', label: 'Главная', groups: [
    { name: 'Файл', items: [{ type: 'large', command: 'file.open', icon: 'folder_open', label: 'Открыть' }, { type: 'large', command: 'file.save', icon: 'save', label: 'Сохранить копию' }] },
    { name: 'Поиск', items: [{ type: 'large', command: 'edit.find', icon: 'search', label: 'Найти' }] },
    { name: 'Масштаб', items: [{ type: 'large', command: 'view.width', icon: 'zoom_fit', label: 'По ширине' }, { type: 'large', command: 'view.zoomIn', icon: 'zoom_in', label: 'Крупнее' }, { type: 'large', command: 'view.zoomOut', icon: 'zoom_out', label: 'Мельче' }] },
  ] },
  { id: 'view', label: 'Вид', groups: [
    { name: 'Оформление', items: [{ type: 'large', command: 'view.theme', icon: 'paint_brush', label: 'Тема' }] },
  ] },
];
/** Меню «Файл»: пока простое окно; полное (как в других программах, с «Последними») — вместе с установкой. */
function fileMenu(): void {
  dialog((box, close) => {
    const h = document.createElement('h2');
    h.textContent = `ENS-PDF ${APP_VERSION}`;
    const list = document.createElement('div');
    list.className = 'theme-list';
    list.append(...['file.open', 'file.save', 'view.theme', 'help.about'].map((id) => {
      const b = document.createElement('button');
      b.className = 'theme-row';
      b.textContent = command(id)!.label;
      b.onclick = () => { close(); run(id); };
      return b;
    }));
    box.append(h, list);
  });
}
renderRibbon($('tabs'), $('ribbon'), fileMenu, TABS);

$('qa-open').innerHTML = icon('folder_open', 20);
$('qa-save').innerHTML = icon('save', 20);
$('qa-open').onclick = () => run('file.open');
$('qa-save').onclick = () => run('file.save');
$('zoom-in').onclick = () => run('view.zoomIn');
$('zoom-out').onclick = () => run('view.zoomOut');
$('zoom-val').onclick = () => run('view.width');

const search = $<HTMLInputElement>('search');
search.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const q = search.value.trim();
  const best = allCommands().map((c) => ({ c, s: Math.max(matchScore(q, c.label), ...(c.keywords ?? []).map((k) => matchScore(q, k))) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s)[0];
  if (best) { search.value = ''; search.blur(); best.c.run(); }
});
register({ id: 'ui.search', label: 'Поиск команд', keys: ['Alt+KeyQ'], run: () => search.focus() });
document.addEventListener('keydown', (e) => { if ($('dialog').hidden) handleKey(e); });

const input = $<HTMLInputElement>('file-input');
input.addEventListener('change', () => { const f = input.files?.[0]; if (f) void openFile(f); input.value = ''; });
document.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  e.preventDefault();
  void openFile(f);
});

// ---------- запуск ----------

const empty = document.createElement('div');
empty.className = 'empty';
const openButton = document.createElement('button');
openButton.textContent = 'Открыть PDF…';
openButton.onclick = () => run('file.open');
empty.append(Object.assign(document.createElement('p'), { textContent: 'Перетащите PDF в окно или откройте его.' }), openButton);
pagesEl.append(empty);

installProblemReport({ app: 'ENS-PDF', version: APP_VERSION, extra: () => ({ zoom: $('zoom-val').textContent, pages: doc?.info.sizes.length }) });
bindThemeUi(dialog, (text) => toast(text));
initThemes();
await loadFonts();
installInputMenu();
boltApply();
showPosition();
let width = pagesEl.clientWidth;
new ResizeObserver(() => {
  if (pagesEl.clientWidth === width) return;
  width = pagesEl.clientWidth;
  if (zoom === 'width') { view.layout(); showPosition(); }
}).observe(pagesEl);
if (!navigator.webdriver || new URLSearchParams(location.search).has('splash')) void showStartupSplash(pdfLogo, { durationMs: (pdfLogo.durationMs ?? 1800) + 600 });
