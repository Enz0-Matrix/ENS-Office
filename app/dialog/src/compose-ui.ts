// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Написать» и «Ответить» (ADR-037). Безопасность отправки:
// - письмо уходит только после нажатия «Отправить» И подтверждения списка адресатов;
// - при любой ошибке окно остаётся открытым, текст не теряется; черновик (drafts.ts) сохраняется по ходу набора и при закрытии
//   и стирается после успешной отправки или по «Удалить черновик»;
// - адреса проверяются до отправки, пустое письмо без получателя не уходит.
import { isEmpty, loadSignature, withSignature, cleanSignature } from './signature';
import { signatureDialog } from './signature-ui';
import type { Mail } from './mail';
import type { Outgoing, SendReport } from './backend';
import { pickAttachment } from './backend';

export interface ComposeInit { attachments?: string[];
  bcc?: string;
  /** Вложения пересылаемого письма (остаются на сервере до отправки). */
  forward?: { folder: string; uid: number; files: { index: number; name: string }[] };
  to?: string; cc?: string; subject?: string; text?: string;
  inReplyTo?: string | null; references?: string[];
  /** Цитата, с которой письмо открылось: подпись встаёт перед ней и в восстановленном черновике. */
  quoted?: string;
}
export interface ComposeHost {
  me: string;
  fromName: string;
  /** Адреса из переписки для подсказки. */
  seen?: () => { name: string; addr: string }[];
  send: (o: Outgoing, saveCopy: boolean) => Promise<SendReport>;
  onSent: (r: SendReport) => void;
}

import { ask } from './ask';
import { removeDraft, saveDraft, type Draft } from './drafts';
import { boltMail } from './bolt-dialog';
import { addressHints } from './contacts-ui';
import { openCheck } from '../../shared/src/proof/check-ui';

const COPY = 'ens-dialog.saveCopy';
const ADDR = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

export const splitAddrs = (s: string): string[] => s.split(/[;,\n]/).map((x) => x.trim().replace(/^.*<([^>]+)>.*$/, '$1')).filter(Boolean);
export const badAddr = (list: string[]): string | null => list.find((a) => !ADDR.test(a)) ?? null;

/** «Ответить всем»: отправитель и получатели в «Кому», копия остаётся в «Копии», свой адрес не повторяется. */
export function replyAllInit(m: Mail, me: string, fmtWhen: (ms: number) => string): ComposeInit {
  const seen = new Set([me.toLowerCase()]);
  const take = (list: string[]): string[] => list.filter((a) => a && !seen.has(a.toLowerCase()) && !!seen.add(a.toLowerCase()));
  const to = take([...(m.mine ? [] : [m.from.addr]), ...m.to.map((a) => a.addr)]);
  const cc = take((m.cc ?? []).map((a) => a.addr));
  return { ...replyInit(m, me, fmtWhen), to: to.join(', '), cc: cc.join(', ') };
}

/** «Переслать»: новое письмо с текстом и вложениями исходного; в ветку ответов не входит. */
export function forwardInit(m: Mail, fmtWhen: (ms: number) => string): ComposeInit {
  const who = (a: { name: string; addr: string }) => (a.name ? `${a.name} <${a.addr}>` : a.addr);
  const head = [`От: ${who(m.from)}`, `Дата: ${fmtWhen(m.date)}`, `Тема: ${m.subject}`, `Кому: ${m.to.map(who).join(', ')}`, ...(m.cc?.length ? [`Копия: ${m.cc.map(who).join(', ')}`] : [])];
  const files = (m.attachments ?? []).map((a) => ({ index: a.index, name: a.name }));
  return {
    subject: /^\s*(fwd?|пересл)\s*:/i.test(m.subject) ? m.subject : `Fwd: ${m.subject}`,
    text: `\n\n---------- Пересылаемое письмо ----------\n${head.join('\n')}\n\n${m.text}`,
    ...(files.length && m.uid && m.folder ? { forward: { folder: m.folder, uid: m.uid, files } } : {}),
  };
}

/** Заготовка ответа: кому, тема с «Re:», цитата, цепочка для заголовков. */
export function replyInit(m: Mail, me: string, fmtWhen: (ms: number) => string): ComposeInit {
  const to = m.mine ? m.to.map((a) => a.addr).join(', ') : m.from.addr;
  const subj = /^\s*(re|отв|ответ)\s*(\[\d+\])?\s*:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`;
  const who = m.mine ? 'Вы' : (m.from.name || m.from.addr);
  const quote = m.text.split('\n').map((l) => `> ${l}`).join('\n');
  return { to: to === me ? '' : to, subject: subj, text: `\n\n${fmtWhen(m.date)}, ${who} писал(а):\n${quote}\n`, inReplyTo: m.id, references: m.references };
}

export function composeDialog(host: ComposeHost, init: ComposeInit = {}, draft?: Draft): void {
  const st: ComposeInit = draft?.data ?? init;
  const files: string[] = [...(st.attachments ?? [])];
  const id = draft?.id ?? crypto.randomUUID();
  const box = document.createElement('div');
  box.className = 'dlg-modal';
  box.innerHTML = `<form class="dlg-form dlg-compose" role="dialog" aria-label="Новое письмо">
    <h2>${st.inReplyTo ? 'Ответ' : st.forward ? 'Пересылка' : 'Новое письмо'}</h2>
    <label>От<input name="from" disabled></label>
    <label>Кому (через запятую)<input name="to" autocomplete="off"></label>
    <label>Копия<input name="cc" autocomplete="off"></label>
    <label>Скрытая копия<input name="bcc" autocomplete="off"></label>
    <label>Тема<input name="subject" autocomplete="off"></label>
    <label>Текст<textarea name="text" rows="9"></textarea></label>
    <div class="dlg-compose-row"><label class="dlg-inline"><input type="checkbox" name="sig"> Подпись</label>
      <button type="button" class="dlg-btn" data-f="sig">Изменить подпись…</button></div>
    <div class="dlg-sig-preview" hidden></div>
    <div class="dlg-atts" data-f="files"></div>
    <div class="dlg-compose-row"><button type="button" class="dlg-btn" data-f="attach">Прикрепить файл…</button>
      <button type="button" class="dlg-btn" data-f="check">Проверить запятые…</button>
      <label class="dlg-inline"><input type="checkbox" name="copy"> Положить копию в «Отправленные»</label></div>
    <p class="dlg-hint">Письмо уйдёт только после «Отправить» и подтверждения адресатов. Черновик сохраняется на этом компьютере (список: «Черновики») и стирается после успешной отправки. Яндекс и Gmail сами кладут копию в «Отправленные»: тогда галочку можно снять.</p>
    <p class="dlg-err" role="alert" hidden></p>
    <div class="dlg-actions"><button type="button" class="dlg-btn" data-f="discard">Удалить черновик</button><button type="button" class="dlg-btn" data-f="close">Закрыть</button><button type="submit" class="dlg-btn primary">Отправить…</button></div>
  </form>`;
  const form = box.querySelector('form')!;
  const f = (n: string) => form.elements.namedItem(n) as HTMLInputElement & HTMLTextAreaElement;
  f('from').value = `${host.fromName ? host.fromName + ' ' : ''}<${host.me}>`;
  f('to').value = st.to ?? ''; f('cc').value = st.cc ?? ''; f('bcc').value = st.bcc ?? ''; f('subject').value = st.subject ?? ''; f('text').value = st.text ?? '';
  try { f('copy').checked = localStorage.getItem(COPY) !== '0'; } catch { f('copy').checked = true; }
  const err = form.querySelector<HTMLElement>('.dlg-err')!;
  const showErr = (t: string) => { err.hidden = !t; err.textContent = t; };
  const filesEl = form.querySelector<HTMLElement>('[data-f="files"]')!;
  const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
  let forward = st.forward;
  const chip = (label: string, title: string, remove: () => void): HTMLElement => {
    const c = document.createElement('span'); c.className = 'dlg-att';
    const n = document.createElement('span'); n.className = 'dlg-att-name'; n.textContent = label; n.title = title;
    const x = document.createElement('button'); x.type = 'button'; x.className = 'dlg-att-save'; x.textContent = 'Убрать';
    x.onclick = () => { remove(); drawFiles(); save(); };
    c.append(n, x); return c;
  };
  const drawFiles = () => {
    const kept = (forward?.files ?? []).map((a) => chip(a.name, 'Вложение пересылаемого письма', () => { forward = { ...forward!, files: forward!.files.filter((x) => x.index !== a.index) }; }));
    filesEl.replaceChildren(...kept, ...files.map((p, i) => chip(base(p), p, () => { files.splice(i, 1); })));
  };
  const state = () => ({ forward, to: f('to').value, cc: f('cc').value, bcc: f('bcc').value, subject: f('subject').value, text: f('text').value, inReplyTo: st.inReplyTo ?? null, references: st.references ?? [], attachments: files, quoted: st.quoted ?? st.text ?? '' });
  let timer = 0, gone = false;
  // Отсчёт «изменено ли что-нибудь»: открытый и закрытый без правок ответ черновика не создаёт.
  let untouched = '';
  const keep = (): void => {
    window.clearTimeout(timer);
    if (gone) return;
    const s = state(), now = JSON.stringify(s);
    if (now === untouched) { if (!draft) removeDraft(id); return; }
    if (!draft && !(s.to || s.cc || s.bcc || s.subject || s.text.trim() || files.length)) { removeDraft(id); return; }
    if (!saveDraft({ id, me: host.me, updated: Date.now(), data: s })) showErr('Черновик не сохраняется: в хранилище программы нет места. Не закрывайте окно, пока не отправите письмо или не скопируете текст.');
  };
  const save = () => { window.clearTimeout(timer); timer = window.setTimeout(keep, 250); };
  form.addEventListener('input', save);
  // Программу закрывают или сворачивают: записываем сразу, не дожидаясь паузы в наборе.
  const leaving = new AbortController();
  addEventListener('pagehide', keep, { signal: leaving.signal });
  document.addEventListener('visibilitychange', keep, { signal: leaving.signal });
  // Помощник читает черновик, когда переходят к другому полю, а не на каждой букве.
  form.addEventListener('focusout', () => boltMail({ subject: f('subject').value, text: f('text').value, to: splitAddrs(f('to').value), files: files.length, reply: !!st.inReplyTo }));
  const preview = form.querySelector<HTMLElement>('.dlg-sig-preview')!;
  let signature = loadSignature(host.me);
  const drawSig = () => {
    const has = !isEmpty(signature.html);
    f('sig').disabled = !has;
    f('sig').checked = has && signature.on;
    preview.innerHTML = cleanSignature(signature.html);
    preview.hidden = !f('sig').checked;
  };
  f('sig').onchange = () => { preview.hidden = !f('sig').checked; };
  form.querySelector<HTMLElement>('[data-f="sig"]')!.onclick = () => signatureDialog(host.me, () => { signature = loadSignature(host.me); drawSig(); });
  drawSig();
  drawFiles();
  untouched = JSON.stringify(state());
  const close = () => { window.clearTimeout(timer); gone = true; leaving.abort(); box.remove(); };
  form.querySelector<HTMLElement>('[data-f="close"]')!.onclick = () => { keep(); close(); };
  form.querySelector<HTMLElement>('[data-f="discard"]')!.onclick = async () => {
    if (!(await ask('Удалить этот черновик? Вернуть его будет нельзя.', 'Удалить'))) return;
    close();
    removeDraft(id);
  };
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('.dlg-confirm')) { keep(); close(); } });
  form.querySelector<HTMLElement>('[data-f="check"]')!.onclick = () => void openCheck();
  form.querySelector<HTMLElement>('[data-f="attach"]')!.onclick = async () => {
    try { const p = await pickAttachment(); if (p && !files.includes(p)) { files.push(p); drawFiles(); save(); } } catch (e) { showErr(String((e as Error).message ?? e)); }
  };

  form.onsubmit = (e) => {
    e.preventDefault();
    showErr('');
    const to = splitAddrs(f('to').value), cc = splitAddrs(f('cc').value), bcc = splitAddrs(f('bcc').value);
    if (!to.length && !cc.length && !bcc.length) return showErr('Укажите, кому отправить письмо.');
    const bad = badAddr([...to, ...cc, ...bcc]);
    if (bad) return showErr(`Неверный адрес: «${bad}».`);
    const subject = f('subject').value.trim();
    const o: Outgoing = { from_name: host.fromName, to, cc, bcc, subject, text: f('text').value, in_reply_to: st.inReplyTo ?? null, references: st.references ?? [], attachments: files,
      forward: forward?.files.length ? { folder: forward.folder, uid: forward.uid, indexes: forward.files.map((a) => a.index) } : null };
    // Подпись добавляется только в отправляемое письмо: черновик хранит свой текст без неё.
    if (f('sig').checked) Object.assign(o, withSignature(o.text, st.quoted ?? st.text ?? '', signature.html));
    confirmSend(host.me, o, subject === '', async () => {
      const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      btn.disabled = true;
      keep();
      try {
        try { localStorage.setItem(COPY, f('copy').checked ? '1' : '0'); } catch { /* настройка не сохранена */ }
        const r = await host.send(o, f('copy').checked);
        close();
        removeDraft(id);
        host.onSent(r);
      } catch (ex) {
        showErr(`Письмо не отправлено: ${String((ex as Error).message ?? ex)}. Текст сохранён, его можно отправить ещё раз.`);
        btn.disabled = false;
      }
    });
  };
  for (const name of ['to', 'cc', 'bcc']) { const i = form.elements.namedItem(name); if (i) addressHints(i as HTMLInputElement, host.seen ?? (() => [])); }
  document.body.append(box);
  (f('to').value ? f('text') : f('to')).focus();
}

/** Подтверждение: кому именно уйдёт письмо. Без него ничего не отправляется. */
function confirmSend(me: string, o: Outgoing, noSubject: boolean, go: () => void): void {
  const d = document.createElement('div');
  d.className = 'dlg-modal dlg-confirm';
  d.innerHTML = `<div class="dlg-form" role="alertdialog" aria-label="Подтверждение отправки">
    <h2>Отправить письмо?</h2><dl class="dlg-dl"></dl>
    <p class="dlg-hint">Отправленное письмо вернуть нельзя.</p>
    <div class="dlg-actions"><button type="button" class="dlg-btn" data-f="back">Вернуться к письму</button><button type="button" class="dlg-btn primary" data-f="go">Отправить</button></div></div>`;
  const dl = d.querySelector('dl')!;
  const row = (k: string, v: string) => { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v; dl.append(dt, dd); };
  row('От', me); row('Кому', o.to.join(', ') || 'нет');
  if (o.cc.length) row('Копия', o.cc.join(', '));
  if (o.bcc.length) row('Скрытая копия', o.bcc.join(', '));
  row('Тема', noSubject ? '(без темы)' : o.subject);
  const count = o.attachments.length + (o.forward?.indexes.length ?? 0);
  if (count) row('Вложения', String(count));
  const back = d.querySelector<HTMLButtonElement>('[data-f="back"]')!;
  back.onclick = () => d.remove();
  d.querySelector<HTMLButtonElement>('[data-f="go"]')!.onclick = () => { d.remove(); go(); };
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); d.remove(); } });
  document.body.append(d);
  back.focus();
}
