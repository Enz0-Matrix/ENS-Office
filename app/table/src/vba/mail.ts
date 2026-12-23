// SPDX-License-Identifier: AGPL-3.0-or-later
// `CreateObject("Outlook.Application")` (ADR-039): свой объект, который только составляет черновики.
// Outlook не запускается, и ничего не отправляется: после макроса пользователь открывает черновик
// в своей почтовой программе и отправляет сам.
import { VbaError, VbaObject, toText, type Value } from '../../../shared/src/vba/values.ts';

export interface Draft {
  to: string[]; cc: string[]; bcc: string[];
  subject: string; body: string; html: string;
  /** Пути файлов; читаются с разрешения после макроса. */
  attachments: string[];
}

/** Куда объект складывает черновики, которые макрос просил показать или отправить. */
export interface Outbox {
  add(draft: () => Draft, send: boolean): void;
  decimal: string;
}

const MAX_TEXT = 1_000_000;
const MAX_PARTS = 500;
const addresses = (s: string) => s.split(';').map((a) => a.trim()).filter(Boolean);
const unsupported = (what: string): never => { throw new VbaError(438, `${what} не поддерживается: макрос может только составить черновик письма`); };

class Attachments extends VbaObject {
  readonly vbaType = 'Attachments';
  private list: string[];
  private loc: { decimal: string };
  constructor(list: string[], loc: { decimal: string }) { super(); this.list = list; this.loc = loc; }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    if (name === 'count') return this.list.length;
    if (name === 'add') {
      const path = args[0] ?? named.get('source');
      if (path === undefined) throw new VbaError(449);
      if (this.list.length >= MAX_PARTS) throw new VbaError(7);
      this.list.push(toText(path, this.loc));
      return undefined;
    }
    return unsupported(`Attachments.${name}`);
  }
}

class Recipient extends VbaObject {
  readonly vbaType = 'Recipient';
  private list: string[][];
  private at: number;
  private address: string;
  constructor(list: string[][], address: string) { super(); this.list = list; this.address = address; this.at = 0; list[0].push(address); }
  get(name: string): Value {
    if (name === 'resolve') return true;
    if (name === '' || name === 'name' || name === 'address') return this.address;
    if (name === 'type') return this.at + 1;
    return unsupported(`Recipient.${name}`);
  }
  /** 1 кому, 2 копия, 3 скрытая копия. */
  set(name: string, _a: Value[], value: Value): void {
    const to = Number(value) - 1;
    if (name !== 'type' || !this.list[to]) unsupported(`Recipient.${name}`);
    const from = this.list[this.at].lastIndexOf(this.address);
    if (from >= 0) this.list[this.at].splice(from, 1);
    this.list[to].push(this.address);
    this.at = to;
  }
}

class Recipients extends VbaObject {
  readonly vbaType = 'Recipients';
  private list: string[][];
  private loc: { decimal: string };
  constructor(list: string[][], loc: { decimal: string }) { super(); this.list = list; this.loc = loc; }
  get(name: string, args: Value[]): Value {
    if (name === 'count') return this.list.reduce((n, l) => n + l.length, 0);
    if (name === 'resolveall') return true;
    if (name === 'add') {
      if (args[0] === undefined) throw new VbaError(449);
      if (this.list[0].length >= MAX_PARTS) throw new VbaError(7);
      return new Recipient(this.list, toText(args[0], this.loc));
    }
    return unsupported(`Recipients.${name}`);
  }
}

class MailItem extends VbaObject {
  readonly vbaType = 'MailItem';
  private out: Outbox;
  private to: string[][] = [[], [], []];
  private text = { subject: '', body: '', htmlbody: '' };
  private files: string[] = [];
  constructor(out: Outbox) { super(); this.out = out; }
  private draft = (): Draft => ({
    to: [...this.to[0]], cc: [...this.to[1]], bcc: [...this.to[2]],
    subject: this.text.subject, body: this.text.body, html: this.text.htmlbody, attachments: [...this.files],
  });
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    const loc = { decimal: this.out.decimal };
    const at = ['to', 'cc', 'bcc'].indexOf(name);
    if (at >= 0) return this.to[at].join('; ');
    if (name === 'subject' || name === 'body' || name === 'htmlbody') return this.text[name];
    if (name === 'attachments') {
      const list = new Attachments(this.files, loc);
      return args.length ? list.get('item', args, named) : list;
    }
    if (name === 'recipients') return new Recipients(this.to, loc);
    if (name === 'display' || name === 'send' || name === 'save') {
      this.out.add(this.draft, name === 'send');
      return undefined;
    }
    if (name === 'close') return undefined;
    return unsupported(`MailItem.${name}`);
  }
  set(name: string, _a: Value[], value: Value): void {
    const s = toText(value, { decimal: this.out.decimal });
    if (s.length > MAX_TEXT) throw new VbaError(7);
    const at = ['to', 'cc', 'bcc'].indexOf(name);
    if (at >= 0) { this.to[at].splice(0, Infinity, ...addresses(s)); return; }
    if (name === 'subject' || name === 'body' || name === 'htmlbody') { this.text[name] = s; return; }
    // Оформление и отметки письма на черновик не влияют.
    if (['importance', 'bodyformat', 'sensitivity', 'readreceiptrequested', 'originatordeliveryreportrequested'].includes(name)) return;
    unsupported(`MailItem.${name}`);
  }
}

export class OutlookObj extends VbaObject {
  readonly vbaType = 'Application';
  private out: Outbox;
  constructor(out: Outbox) { super(); this.out = out; }
  get(name: string, args: Value[]): Value {
    if (name === 'createitem') {
      if (args[0] !== undefined && Number(args[0]) !== 0) unsupported('CreateItem: кроме писем (olMailItem)');
      return new MailItem(this.out);
    }
    if (name === 'quit') return undefined;
    return unsupported(`Outlook.${name}`);
  }
}
