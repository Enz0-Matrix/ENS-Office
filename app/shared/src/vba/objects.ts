// SPDX-License-Identifier: AGPL-3.0-or-later
// Встроенные объекты VBA без внешних программ: Collection, Scripting.Dictionary, Err.
import { VbaError, VbaArray, VbaObject, toNumber, toText, NOTHING, type Locale, type Value } from './values.ts';

const bad = (name: string): never => { throw new VbaError(438, `Нет свойства или метода «${name}»`); };

export const listArray = (items: Value[]): VbaArray => {
  const a = new VbaArray([{ low: 0, high: items.length - 1 }]);
  a.data = items.slice();
  return a;
};

export class Collection extends VbaObject {
  readonly vbaType = 'Collection';
  private items: { key?: string; v: Value }[] = [];
  private loc: Locale;
  constructor(loc: Locale) { super(); this.loc = loc; }
  private index(k: Value): number {
    if (typeof k === 'string') {
      const i = this.items.findIndex((x) => x.key === k.toLowerCase());
      if (i < 0) throw new VbaError(5);
      return i;
    }
    const i = toNumber(k, this.loc) - 1;
    if (!Number.isInteger(i) || i < 0 || i >= this.items.length) throw new VbaError(9);
    return i;
  }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    switch (name) {
      case 'add': {
        const item = args.length ? args[0] : named.get('item');
        const key = args[1] ?? named.get('key');
        const k = key === undefined ? undefined : toText(key, this.loc).toLowerCase();
        if (k !== undefined && this.items.some((x) => x.key === k)) throw new VbaError(457);
        const before = args[2] ?? named.get('before');
        const after = args[3] ?? named.get('after');
        const rec = { key: k, v: item };
        if (before !== undefined) this.items.splice(this.index(before), 0, rec);
        else if (after !== undefined) this.items.splice(this.index(after) + 1, 0, rec);
        else this.items.push(rec);
        return undefined;
      }
      case '': case 'item': return this.items[this.index(args[0])].v;
      case 'count': return this.items.length;
      case 'remove': this.items.splice(this.index(args[0]), 1); return undefined;
      default: return bad(name);
    }
  }
  iterate(): Value[] { return this.items.map((x) => x.v); }
}

export class Dictionary extends VbaObject {
  readonly vbaType = 'Dictionary';
  private map = new Map<string, { k: Value; v: Value }>();
  private textCompare = false;
  private loc: Locale;
  constructor(loc: Locale) { super(); this.loc = loc; }
  private id(k: Value): string {
    if (typeof k === 'string') return `s:${this.textCompare ? k.toLowerCase() : k}`;
    if (k instanceof VbaObject || k === NOTHING) throw new VbaError(13);
    return `n:${toNumber(k, this.loc)}`;
  }
  get(name: string, args: Value[], _named: Map<string, Value>): Value {
    switch (name) {
      case '': case 'item': {
        // Как в VBA: чтение отсутствующего ключа добавляет его с Empty.
        const id = this.id(args[0]);
        if (!this.map.has(id)) this.map.set(id, { k: args[0], v: undefined });
        return this.map.get(id)!.v;
      }
      case 'add': {
        const id = this.id(args[0]);
        if (this.map.has(id)) throw new VbaError(457);
        this.map.set(id, { k: args[0], v: args[1] });
        return undefined;
      }
      case 'exists': return this.map.has(this.id(args[0]));
      case 'count': return this.map.size;
      case 'keys': return listArray([...this.map.values()].map((x) => x.k));
      case 'items': return listArray([...this.map.values()].map((x) => x.v));
      case 'remove': if (!this.map.delete(this.id(args[0]))) throw new VbaError(32811, 'Нет такого ключа'); return undefined;
      case 'removeall': this.map.clear(); return undefined;
      case 'comparemode': return this.textCompare ? 1 : 0;
      default: return bad(name);
    }
  }
  set(name: string, args: Value[], value: Value): void {
    if (name === '' || name === 'item') { const id = this.id(args[0]); this.map.set(id, { k: this.map.get(id)?.k ?? args[0], v: value }); return; }
    if (name === 'comparemode') { this.textCompare = toNumber(value, this.loc) !== 0; return; }
    super.set(name, args, value);
  }
  iterate(): Value[] { return [...this.map.values()].map((x) => x.k); }
}

export class ErrObject extends VbaObject {
  readonly vbaType = 'ErrObject';
  number = 0;
  description = '';
  private loc: Locale;
  constructor(loc: Locale) { super(); this.loc = loc; }
  clear(): void { this.number = 0; this.description = ''; }
  get(name: string, args: Value[], named: Map<string, Value>): Value {
    switch (name) {
      case '': case 'number': return this.number;
      case 'description': return this.description;
      case 'source': return 'VBAProject';
      case 'clear': this.clear(); return undefined;
      case 'raise': {
        const n = toNumber(args[0] ?? named.get('number'), this.loc);
        const d = args[2] ?? named.get('description');
        throw new VbaError(n, d === undefined ? undefined : toText(d, this.loc));
      }
      default: return bad(name);
    }
  }
}
