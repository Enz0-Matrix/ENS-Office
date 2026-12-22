// SPDX-License-Identifier: AGPL-3.0-or-later
// Черновики писем из макроса (ADR-039): каждый показывается пользователю и открывается только с его
// согласия. Отправки здесь нет. Без вложений черновик открывается ссылкой mailto, с вложениями или
// оформлением сохраняется файлом письма (.eml с пометкой «черновик»), куда укажет пользователь.
import type { Permission } from './macro-policy';
import type { Draft } from './vba/mail';

export interface MailDeps {
  desktop: boolean;
  policy(): { mail: Permission };
  ask(draft: Draft, how: 'link' | 'file'): Promise<boolean>;
  /** Прочитать вложение с разрешения: байты или код ошибки VBA. */
  attach(path: string): Promise<Uint8Array | number>;
  openLink(url: string): Promise<void>;
  /** Сохранить письмо, куда укажет пользователь, и открыть; false — пользователь передумал. */
  openFile(name: string, bytes: Uint8Array): Promise<boolean>;
}

/** Длиннее Windows и часть почтовых программ ссылку не принимают. */
const MAX_LINK = 1800;

/** Адрес из «Имя <a@b>» или как есть. */
const address = (s: string) => /<([^<>]*)>\s*$/.exec(s)?.[1].trim() ?? s;
// Кодируется всё, кроме «@»: иначе адрес мог бы дописать в ссылку свои параметры (например, вложение).
const enc = (s: string) => encodeURIComponent(s).replace(/%40/g, '@');

export function mailtoLink(d: Draft): string {
  const list = (l: string[]) => l.map((a) => enc(address(a))).join(',');
  const params = [
    d.cc.length ? `cc=${list(d.cc)}` : '',
    d.bcc.length ? `bcc=${list(d.bcc)}` : '',
    d.subject ? `subject=${encodeURIComponent(d.subject)}` : '',
    d.body ? `body=${encodeURIComponent(d.body.replace(/\r\n|\r|\n/g, '\r\n'))}` : '',
  ].filter(Boolean);
  return `mailto:${list(d.to)}${params.length ? `?${params.join('&')}` : ''}`;
}

const base64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/.{76}/g, '$&\r\n');
};
const utf8 = (s: string) => new TextEncoder().encode(s);
/** Значение заголовка: без переводов строк, не латиница в виде encoded-word (короткими кусками). */
const header = (s: string) => {
  const line = s.replace(/[\u0000-\u001f\u007f]+/g, ' ');
  if (/^[\x20-\x7e]*$/.test(line)) return line;
  const parts = [...line].reduce<string[]>((a, ch) => {
    if (a.length && utf8(a[a.length - 1] + ch).length <= 45) a[a.length - 1] += ch; else a.push(ch);
    return a;
  }, []);
  return parts.map((p) => `=?UTF-8?B?${base64(utf8(p))}?=`).join('\r\n ');
};
const person = (s: string) => {
  const m = /^(.*)<([^<>]*)>\s*$/.exec(s);
  const clean = (a: string) => a.replace(/[\u0000-\u001f\u007f<>,]+/g, '').trim();
  return m?.[1].trim() ? `${header(m[1].trim().replace(/^"|"$/g, '').replace(/[<>,]/g, ' '))} <${clean(m[2])}>` : header(clean(address(s)));
};

export function emlFile(d: Draft, files: { name: string; bytes: Uint8Array }[], boundary = `ens-${Date.now().toString(36)}`): Uint8Array {
  const part = (type: string, bytes: Uint8Array, extra = '') => `Content-Type: ${type}\r\nContent-Transfer-Encoding: base64\r\n${extra}\r\n${base64(bytes)}\r\n`;
  const body = d.html ? part('text/html; charset=utf-8', utf8(d.html)) : part('text/plain; charset=utf-8', utf8(d.body));
  const head = [
    d.to.length ? `To: ${d.to.map(person).join(', ')}` : '',
    d.cc.length ? `Cc: ${d.cc.map(person).join(', ')}` : '',
    d.bcc.length ? `Bcc: ${d.bcc.map(person).join(', ')}` : '',
    `Subject: ${header(d.subject)}`,
    'X-Unsent: 1',
    'MIME-Version: 1.0',
  ].filter(Boolean).join('\r\n');
  if (!files.length) return utf8(`${head}\r\n${body}`);
  const attached = files.map((f) => {
    const name = f.name.replace(/[\u0000-\u001f\u007f"\\]+/g, '_');
    const ext = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
    return part('application/octet-stream', f.bytes, `Content-Disposition: attachment; filename="${header(name)}"; filename*=UTF-8''${ext}\r\n`);
  });
  return utf8(`${head}\r\nContent-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n${[body, ...attached].map((p) => `--${boundary}\r\n${p}`).join('')}--${boundary}--\r\n`);
}

export const draftHow = (d: Draft): 'link' | 'file' => (d.attachments.length || d.html || mailtoLink(d).length > MAX_LINK ? 'file' : 'link');

const fileName = (d: Draft) => `${d.subject.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 60) || 'письмо'}.eml`;

export interface MailResult { opened: number; declined: number; failed: string[] }

/** Показать черновики по очереди. После отказа остальные не предлагаются. */
export async function openDrafts(drafts: Draft[], deps: MailDeps): Promise<MailResult> {
  const result: MailResult = { opened: 0, declined: 0, failed: [] };
  if (deps.policy().mail === 'deny') { result.failed.push('письма из макросов запрещены политикой организации'); return result; }
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];
    const how = draftHow(d);
    if (!(await deps.ask(d, how))) { result.declined = drafts.length - i; break; }
    try {
      if (how === 'link') { await deps.openLink(mailtoLink(d)); result.opened++; continue; }
      if (d.attachments.length && !deps.desktop) { result.failed.push('вложения доступны только в установленной программе'); continue; }
      const files: { name: string; bytes: Uint8Array }[] = [];
      for (const path of d.attachments) {
        const bytes = await deps.attach(path);
        if (typeof bytes === 'number') throw new Error(`вложение «${path}» ${bytes === 70 ? 'не разрешено' : 'не прочитано'}`);
        files.push({ name: path.replace(/^.*[\\/]/, ''), bytes });
      }
      if (await deps.openFile(fileName(d), emlFile(d, files))) result.opened++; else result.declined++;
    } catch (e) {
      result.failed.push(e instanceof Error ? e.message : String(e));
    }
  }
  return result;
}
