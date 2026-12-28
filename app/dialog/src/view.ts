// SPDX-License-Identifier: AGPL-3.0-or-later
// Вид «беседа»: список бесед слева, переписка пузырями справа (свои справа, чужие слева), «в ответ на», свёрнутые цитаты,
// кнопка «Как письмо» открывает карточку (вариант A, ADR-037): плавающее окно поверх списка с доком внизу.
import type { Attachment, Conversation, Mail } from './mail';
import { escapeHtml, frameDoc, sanitizeHtml } from './sanitize';
import { VIEWABLE } from './viewer-ui';
import { matches } from './search';
import { renderTree } from './tree-ui';
import { printMail } from './print';
import { frameMenu } from './appwindow';
import { anonDialog, headersDialog } from './headers-ui';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const initials = (n: string) => n.replace(/[«»"]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
// Один форматтер на все строки: создавать его для каждой даты заметно медленно на больших списках.
const TIME = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
const fmtTime = (ms: number) => (Number.isFinite(ms) ? TIME.format(ms) : '');
/** Столько строк списка рисуется сразу; остальные добавляются по мере прокрутки. */
const PAGE = 200;

/** Тело письма: цитаты («>» в начале строки) сворачиваются в «показать цитату»; текст не теряется. */
export function renderBody(text: string): HTMLElement {
  const box = el('div', 'dlg-body');
  const lines = text.split('\n');
  let i = 0;
  while (i < lines.length) {
    if (lines[i].startsWith('>')) {
      const q: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) q.push(lines[i++].replace(/^>\s?/, ''));
      const d = el('details', 'dlg-quote');
      d.append(el('summary', '', 'показать цитату'), el('div', '', q.join('\n')));
      box.append(d);
    } else {
      const p: string[] = [];
      while (i < lines.length && !lines[i].startsWith('>')) p.push(lines[i++]);
      const t = p.join('\n').replace(/^\n+|\n+$/g, '');
      if (t) box.append(el('div', 'dlg-text', t));
    }
  }
  return box;
}

export const fmtSize = (n: number): string => (n < 1024 ? `${n} Б` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} КБ` : `${(n / 1048576).toFixed(1)} МБ`);

export const isInvite = (a: Attachment): boolean => /\.(ics|vcs)$/i.test(a.name) || /^(text\/calendar|application\/ics)$/i.test(a.mime);

/** Список вложений письма: имя, размер, «Сохранить». Сохранение выполняет `save` (окно выбора файла и запись на диск). */
export function renderAttachments(m: Mail, save?: (m: Mail, a: Attachment) => Promise<void>, open?: (m: Mail, a: Attachment) => Promise<void>): HTMLElement | null {
  if (!m.attachments?.length) return null;
  const box = el('div', 'dlg-atts');
  for (const a of m.attachments) {
    const chip = el('span', 'dlg-att');
    chip.append(el('span', 'dlg-att-name', a.name), el('span', 'dlg-att-size', fmtSize(a.size)));
    const invite = isInvite(a);
    if (open && (invite || VIEWABLE.test(a.name))) {
      const o = el('button', 'dlg-att-open', invite ? 'Встреча' : 'Открыть');
      o.title = `Посмотреть «${a.name}», не сохраняя на диск`;
      o.onclick = async () => { o.disabled = true; try { await open(m, a); } finally { o.disabled = false; } };
      chip.append(o);
    }
    if (save) {
      const b = el('button', 'dlg-att-save', 'Сохранить');
      b.title = `Сохранить «${a.name}» на компьютер`;
      b.onclick = async () => { b.disabled = true; try { await save(m, a); } finally { b.disabled = false; } };
      chip.append(b);
    }
    box.append(chip);
  }
  return box;
}

function searchBox(changed: () => void): HTMLInputElement {
  const input = el('input', 'dlg-search');
  input.type = 'search';
  input.placeholder = 'Поиск по письмам';
  input.setAttribute('aria-label', 'Поиск по беседам');
  input.oninput = changed;
  input.onkeydown = (e) => { if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; changed(); } };
  return input;
}

export class DialogView {
  /** Сохранение вложения (задаёт main.ts, когда есть связь с почтой). */
  saver?: (m: Mail, a: Attachment) => Promise<void>;
  /** Просмотр вложения внутри программы. */
  opener?: (m: Mail, a: Attachment) => Promise<void>;
  /** Ответ на письмо (задаёт main.ts, когда есть связь с почтой). */
  replier?: (m: Mail) => void;
  /** «Ответить всем» и «Переслать». */
  replierAll?: (m: Mail) => void;
  forwarder?: (m: Mail) => void;
  /** Перенос письма: в «Корзину» или в выбранную папку (только с настоящим ящиком). */
  mover?: { trash: (m: Mail) => boolean; toTrash: (m: Mail) => void; move: (m: Mail) => void };
  /** Пометки на сервере (только с настоящим ящиком): каждая снимается обратной кнопкой. */
  marker?: (mails: Mail[], flag: 'seen' | 'flagged', on: boolean) => void;
  /** Перерисовать список и открытую беседу после смены пометок; карточки и прокрутка остаются. */
  update(): void {
    for (const c of this.convs) c.unread = c.mails.filter((m) => m.unread).length;
    this.drawList();
    const feed = this.chat.querySelector<HTMLElement>('.dlg-feed');
    if (!this.cur || !feed) return;
    const top = feed.scrollTop;
    this.open(this.cur);
    this.chat.querySelector<HTMLElement>('.dlg-feed')!.scrollTop = top;
  }
  /** Письма открытой беседы. */
  get openMails(): Mail[] {
    return this.cur?.mails ?? [];
  }
  /** «В контакты»: отправитель письма. */
  contact?: (a: { name: string; addr: string }) => void;
  /** «В дело» у письма. */
  tasker?: (m: Mail) => void;
  /** Поиск по всей копии писем на компьютере (кнопка под списком); `changed`: изменился запрос. */
  deepSearch?: { run: (query: string) => void; changed: (query: string) => void };
  /** Показаны результаты поиска по копии: их уже отобрала база (с учётом форм слов), здесь не фильтруем. */
  found = false;
  private deepBtn = el('button', 'dlg-btn dlg-deep', 'Искать во всех сохранённых письмах');
  /** Поле поиска живёт в начале списка и переживает его перерисовку. */
  private search = searchBox(() => { this.list.scrollTop = 0; this.filter(PAGE); this.deepSearch?.changed(this.search.value); });
  private none = el('div', 'dlg-nofind', 'Ничего не найдено среди загруженных писем');
  /** Сколько писем открыто карточками одновременно (настройки). */
  maxCards = 3;
  private cur: Conversation | null = null;
  private cards: { mail: Mail; card: HTMLElement; chip: HTMLElement; min: boolean }[] = [];
  private me = 'me@ens.test';
  /** Выбранная папка: в списке только беседы с письмами из неё; в беседе письма из других папок помечаются. */
  private ctx: { folder: string; title: (path: string) => string } | null = null;
  /** Беседы списка (выбранная папка), из них подходящие под запрос и сколько строк уже нарисовано. */
  private pool: Conversation[] = [];
  private matched: Conversation[] = [];
  private rendered = 0;
  constructor(private list: HTMLElement, private chat: HTMLElement, private dock: HTMLElement, private layer: HTMLElement, private convs: Conversation[]) {
    list.addEventListener('scroll', () => { if (list.scrollTop + list.clientHeight > list.scrollHeight - 600) this.more(this.rendered + PAGE); }, { passive: true });
    this.setConversations(convs, this.me);
  }

  /** Новый набор бесед (после подключения к почте). Открытые карточки закрываются. `me` — свой адрес.
   *  `quiet` (пришла новая почта): карточки и место прокрутки не трогаются. */
  setConversations(convs: Conversation[], me: string, ctx: { folder: string; title: (path: string) => string } | null = null, quiet = false): void {
    const feed = quiet ? this.chat.querySelector<HTMLElement>('.dlg-feed') : null;
    // Читающего середину переписки не уводим; кто был внизу, увидит новое письмо.
    const top = feed && feed.scrollTop + feed.clientHeight < feed.scrollHeight - 20 ? feed.scrollTop : null;
    const openId = this.cur?.id;
    this.ctx = ctx;
    const was = new Set(this.cur?.mails.map((m) => m.id) ?? []);
    this.convs = convs;
    this.me = me.toLowerCase();
    if (!quiet) {
      for (const c of this.cards) { c.card.remove(); c.chip.remove(); }
      this.cards = [];
      this.dock.hidden = true;
    }
    this.drawList();
    this.chat.replaceChildren();
    const shown = ctx ? convs.filter((c) => c.mails.some((m) => m.folder === ctx.folder)) : convs;
    const keep = shown.find((c) => c.mails.some((m) => was.has(m.id)));
    if (keep || shown[0]) this.open(keep ?? shown[0]);
    else this.chat.append(el('div', 'dlg-none', 'Писем нет'));
    const now = this.chat.querySelector<HTMLElement>('.dlg-feed');
    if (top !== null && now && this.cur?.id === openId) now.scrollTop = top;
  }

  private drawList(): void {
    this.pool = this.ctx ? this.convs.filter((c) => c.mails.some((m) => m.folder === this.ctx!.folder)) : this.convs;
    // Поле поиска не переставляется: набор в нём не прерывается, когда приходит почта.
    if (this.search.parentElement !== this.list) this.list.replaceChildren(this.search, this.none, this.deepBtn);
    this.deepBtn.onclick = () => this.deepSearch?.run(this.search.value);
    const top = this.list.scrollTop;
    this.filter(Math.max(PAGE, this.rendered));
    this.list.scrollTop = top;
  }

  private row(c: Conversation): HTMLElement {
    const row = el('button', 'dlg-row');
    row.dataset.id = c.id;
    const others = c.participants.filter((p) => p.addr.toLowerCase() !== this.me).map((p) => p.name).join(', ');
    const last = c.mails[c.mails.length - 1];
    row.append(el('span', 'dlg-ava', initials(c.participants.find((p) => p.addr.toLowerCase() !== this.me)?.name ?? 'Я')));
    const mid = el('span', 'dlg-mid');
    mid.append(el('b', '', c.subject), el('span', 'dlg-who', others), el('span', 'dlg-snip', `${last.mine ? 'Вы: ' : ''}${last.text.slice(0, 200).split('\n')[0].slice(0, 80)}`));
    const right = el('span', 'dlg-meta', fmtTime(c.last));
    const unread = this.ctx ? c.mails.filter((m) => m.unread && m.folder === this.ctx!.folder).length : c.unread;
    if (unread) { const u = el('i', 'dlg-unread', String(unread)); right.append(u); }
    if (c.mails.some((m) => m.flagged)) { const f = el('i', 'dlg-flag', '⚑'); f.title = 'Есть письмо с флажком'; right.append(f); }
    if (unread) row.classList.add('new');
    row.append(mid, right);
    row.classList.toggle('on', c === this.cur);
    row.onclick = () => this.open(c);
    return row;
  }

  /** Дорисовать строки до `want`. */
  private more(want: number): void {
    const next = this.matched.slice(this.rendered, want);
    if (!next.length) return;
    const part = document.createDocumentFragment();
    for (const c of next) part.append(this.row(c));
    this.list.insertBefore(part, this.none);
    this.rendered += next.length;
  }

  /** Показать беседы, подходящие под запрос (первые `want`); переписка справа не меняется. */
  private filter(want: number): void {
    const q = this.search.value;
    this.matched = this.found ? this.pool : this.pool.filter((c) => matches(c, q));
    for (const r of this.list.querySelectorAll('.dlg-row')) r.remove();
    this.rendered = 0;
    this.more(want);
    this.none.hidden = this.matched.length > 0 || !q.trim();
    this.deepBtn.hidden = !this.deepSearch || this.found || !q.trim();
  }

  /** Беседа с письмом (из дела); false, если оно не загружено. */
  showMail(id: string): boolean {
    const c = this.convs.find((x) => x.mails.some((m) => m.id === id));
    if (c) this.open(c);
    return !!c;
  }

  /** Есть ли в беседах этих писем чужое письмо новее `since`. */
  answered(ids: string[], since: number): boolean {
    return this.convs.some((c) => c.mails.some((m) => ids.includes(m.id)) && c.mails.some((m) => !m.mine && m.date > since));
  }

  open(c: Conversation): void {
    this.cur = c;
    for (const r of this.list.querySelectorAll<HTMLElement>('.dlg-row')) r.classList.toggle('on', r.dataset.id === c.id);
    this.chat.replaceChildren();
    const head = el('div', 'dlg-chat-head');
    const dbg = el('button', 'dlg-dbg', 'Заголовки беседы…'); dbg.title = 'Обезличенные заголовки беседы для отладки связей (без текстов писем)'; dbg.onclick = () => anonDialog(c);
    const tb = el('button', 'dlg-treebtn', 'Связи');
    tb.title = 'Кто кому отвечал: дерево писем беседы';
    tb.setAttribute('aria-pressed', 'false');
    tb.onclick = () => {
      const on = tb.getAttribute('aria-pressed') !== 'true';
      tb.setAttribute('aria-pressed', String(on));
      tree?.remove();
      tree = on ? renderTree(c, fmtTime, (id) => { tb.click(); this.reveal(id); }) : undefined;
      feed.hidden = on;
      if (tree) this.chat.append(tree);
    };
    let tree: HTMLElement | undefined;
    const tools = el('div', 'dlg-tools');
    tools.append(tb, dbg);
    const fresh = c.mails.filter((m) => m.unread && m.uid);
    if (this.marker && fresh.length > 1) {
      const all = el('button', 'dlg-readall', 'Прочитать всё');
      all.title = 'Отметить на сервере все письма беседы прочитанными';
      all.onclick = () => this.marker!(fresh, 'seen', true);
      tools.prepend(all);
    }
    head.append(tools, el('h2', '', c.subject), el('span', 'dlg-sub', `${c.mails.length} ${plural(c.mails.length)}${c.bySubject ? ', часть связана по теме' : ''}`));
    const feed = el('div', 'dlg-feed');
    for (const m of c.mails) {
      const b = el('article', `dlg-msg${m.mine ? ' mine' : ''}${m.unread ? ' new' : ''}`);
      b.dataset.id = m.id;
      const hd = el('div', 'dlg-msg-head');
      hd.append(el('b', '', m.mine ? 'Вы' : m.from.name), el('span', '', fmtTime(m.date)));
      if (this.ctx && m.folder && m.folder !== this.ctx.folder) { const ft = el('span', 'dlg-ftag', this.ctx.title(m.folder)); ft.title = 'Письмо из другой папки'; hd.append(ft); }
      if (m.unread) hd.append(el('span', 'dlg-new', 'новое'));
      if (m.flagged) { const f = el('span', 'dlg-flag', '⚑'); f.title = 'Флажок'; hd.append(f); }
      b.append(hd);
      const par = c.parent.get(m.id);
      const pm = par ? c.mails.find((x) => x.id === par) : undefined;
      if (pm) {
        const r = el('button', 'dlg-reply', `в ответ на письмо: ${pm.mine ? 'Вы' : pm.from.name}, ${fmtTime(pm.date)}${c.guessed.has(m.id) ? ' (вероятно)' : ''}`);
        r.onclick = () => this.reveal(pm.id);
        b.append(r);
      }
      b.append(renderBody(m.text));
      const at = renderAttachments(m, this.saver && m.uid ? (mm, aa) => this.saver!(mm, aa) : undefined, this.opener && m.uid ? (mm, aa) => this.opener!(mm, aa) : undefined);
      if (at) b.append(at);
      if (this.replier) { const rb = el('button', 'dlg-do-reply', 'Ответить'); rb.onclick = () => this.replier!(m); b.append(rb); }
      // «Всем» нужно, только если кроме отправителя есть ещё хотя бы один чужой получатель.
      const others = new Set([m.from, ...m.to, ...(m.cc ?? [])].map((a) => a.addr.toLowerCase()).filter((a) => a !== this.me));
      if (this.replierAll && others.size > 1) { const ra = el('button', 'dlg-do-all', 'Ответить всем'); ra.onclick = () => this.replierAll!(m); b.append(ra); }
      if (this.forwarder) { const fw = el('button', 'dlg-do-fwd', 'Переслать'); fw.onclick = () => this.forwarder!(m); b.append(fw); }
      const marker = this.marker;
      if (marker && m.uid) {
        const rd = el('button', 'dlg-do-read', m.unread ? 'Прочитано' : 'Не прочитано');
        rd.title = m.unread ? 'Отметить на сервере прочитанным' : 'Вернуть на сервере отметку «не прочитано»';
        rd.onclick = () => marker([m], 'seen', !!m.unread);
        const fl = el('button', 'dlg-do-flag', m.flagged ? 'Снять флажок' : 'Флажок');
        fl.onclick = () => marker([m], 'flagged', !m.flagged);
        b.append(rd, fl);
      }
      const mover = this.mover;
      if (mover && m.uid) {
        if (mover.trash(m)) { const tr = el('button', 'dlg-do-trash', 'В корзину'); tr.onclick = () => mover.toTrash(m); b.append(tr); }
        const mv = el('button', 'dlg-do-move', 'Переместить…'); mv.onclick = () => mover.move(m); b.append(mv);
      }
      if (this.contact && !m.mine && m.from.addr) { const cb = el('button', 'dlg-do-contact', 'В контакты'); cb.onclick = () => this.contact!(m.from); b.append(cb); }
      const tb = el('button', 'dlg-totask', 'В дело'); tb.onclick = () => this.tasker?.(m); b.append(tb);
      const hb = el('button', 'dlg-hdrbtn', 'Заголовки'); hb.onclick = () => headersDialog(m); b.append(hb);
      const pr = el('button', 'dlg-do-print', 'Печать'); pr.onclick = () => printMail(m); b.append(pr);
      const as = el('button', 'dlg-asmail', 'Как письмо');
      as.onclick = () => this.openCard(m);
      b.append(as);
      feed.append(b);
    }
    this.chat.append(head, feed);
    feed.scrollTop = feed.scrollHeight;
  }

  /** Письмо для Ctrl+P: карточка, в которой сейчас работают, иначе последнее письмо открытой беседы. */
  get printTarget(): Mail | undefined {
    return this.cards.find((c) => c.card.contains(document.activeElement))?.mail ?? this.cur?.mails[this.cur.mails.length - 1];
  }

  /** Показать письмо в переписке и подсветить его. */
  private reveal(id: string): void {
    const t = this.chat.querySelector<HTMLElement>(`.dlg-msg[data-id="${CSS.escape(id)}"]`);
    t?.scrollIntoView({ block: 'center' });
    t?.classList.add('flash');
    setTimeout(() => t?.classList.remove('flash'), 900);
  }

  /** Карточка письма (вариант A): до 3 карточек плавают, остальные сворачиваются в чипы дока. */
  openCard(m: Mail): void {
    const ex = this.cards.find((c) => c.mail.id === m.id);
    if (ex) { ex.min = false; this.sync(); return; }
    const card = el('section', 'dlg-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', `Письмо: ${m.subject}`);
    const hd = el('header');
    hd.append(el('b', '', m.subject), el('span', '', `${m.mine ? 'Вы' : m.from.name}, ${fmtTime(m.date)}`));
    const prn = el('button', 'dlg-x dlg-card-print', '⎙'); prn.title = 'Печать (Ctrl+P)'; prn.setAttribute('aria-label', 'Печать'); prn.onclick = () => printMail(m);
    const min = el('button', 'dlg-x', '–'); min.title = 'Свернуть в док'; min.setAttribute('aria-label', 'Свернуть');
    const cls = el('button', 'dlg-x', '×'); cls.title = 'Закрыть (Esc)'; cls.setAttribute('aria-label', 'Закрыть');
    hd.append(prn, min, cls);
    const info = el('div', 'dlg-card-info');
    const frame = el('iframe', 'dlg-frame');
    // Без скриптов, форм и окон; CSP внутри документа запрещает сеть. Свой источник нужен только программе,
    // чтобы показать своё меню по правой кнопке вместо браузерного.
    frame.setAttribute('sandbox', 'allow-same-origin');
    frameMenu(frame);
    frame.title = 'Текст письма';
    if (m.html) {
      const safe = sanitizeHtml(m.html);
      frame.srcdoc = frameDoc(safe);
      info.textContent = safe.blockedImages + safe.blockedOther ? `Заблокировано: картинок ${safe.blockedImages}, прочего ${safe.blockedOther}` : '';
    } else {
      frame.srcdoc = frameDoc({ html: `<pre style="white-space:pre-wrap;font:inherit">${escapeHtml(m.text)}</pre>`, blockedImages: 0, blockedOther: 0 });
    }
    const catt = renderAttachments(m, this.saver && m.uid ? (mm, aa) => this.saver!(mm, aa) : undefined, this.opener && m.uid ? (mm, aa) => this.opener!(mm, aa) : undefined);
    card.append(hd, info, ...(catt ? [catt] : []), frame);
    const chip = el('button', 'dlg-chip', m.subject);
    const rec = { mail: m, card, chip, min: false };
    min.onclick = () => { rec.min = true; this.sync(); };
    chip.onclick = () => { rec.min = false; this.sync(); };
    const close = () => { this.cards = this.cards.filter((c) => c !== rec); card.remove(); chip.remove(); this.sync(); };
    cls.onclick = close;
    card.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    this.cards.push(rec);
    this.layer.append(card);
    this.dock.append(chip);
    this.sync();
    card.tabIndex = -1;
    card.focus();
  }

  /** Авто-режим: показываем не больше maxCards последних развёрнутых карточек, остальные уходят в чипы. */
  private sync(): void {
    const open = this.cards.filter((c) => !c.min);
    const shown = new Set(open.slice(-this.maxCards));
    this.cards.forEach((c, i) => {
      const on = shown.has(c);
      c.card.hidden = !on;
      c.chip.classList.toggle('on', on);
      if (on) { const k = [...shown].indexOf(c); c.card.style.left = `${Math.min(360 + k * 36, Math.max(0, window.innerWidth - 580))}px`; c.card.style.top = `${70 + k * 36}px`; c.card.style.zIndex = String(10 + i); }
    });
    this.dock.hidden = this.cards.length === 0;
  }
}

const plural = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'письмо' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'письма' : 'писем');
