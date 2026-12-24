// SPDX-License-Identifier: AGPL-3.0-or-later
// То, что ENS-Slides не умеет редактировать (SmartArt, видео, звук, вложенные объекты), сохраняется как есть:
// разметка объекта и связанные с ней части пакета. Двигать и менять размер такой объект можно.

import type { Keep, Obj, Pres } from './model';

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export interface SrcRel { target: string; type: string; external: boolean }
export interface Source {
  files: Record<string, Uint8Array>;
  rels(part: string): Record<string, SrcRel & { uri: string }>;
  parts: NonNullable<Pres['parts']>;
}

const b64 = (bytes: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** Имя части в новом файле: не должно совпасть с тем, что пишем сами (image1.png, книга диаграммы). */
const safeName = (part: string): string => part.replace(/^(ppt\/(?:media|embeddings)\/)(?!keep_)/, '$1keep_');

function contentType(files: Record<string, Uint8Array>, part: string): string {
  const xml = files['[Content_Types].xml'];
  const d = xml && new DOMParser().parseFromString(new TextDecoder().decode(xml), 'application/xml');
  const all = d ? [...d.documentElement.children] : [];
  const ext = part.split('.').pop()!.toLowerCase();
  return all.find((e) => e.getAttribute('PartName') === `/${part}`)?.getAttribute('ContentType')
    ?? all.find((e) => e.getAttribute('Extension')?.toLowerCase() === ext)?.getAttribute('ContentType') ?? 'application/octet-stream';
}

/** Положить часть (со всем, на что она ссылается) в Pres.parts; вернуть новое имя. */
function addPart(src: Source, part: string): string {
  const name = safeName(part);
  if (src.parts[name] || !src.files[part]) return name;
  const entry: { type: string; data: string; rels?: Keep[] } = { type: contentType(src.files, part), data: b64(src.files[part]) };
  src.parts[name] = entry;
  const links = Object.entries(src.rels(part));
  if (links.length) entry.rels = links.map(([id, r]) => (r.external ? { id, type: r.uri, url: r.target } : { id, type: r.uri, part: addPart(src, r.target) }));
  return name;
}

/** Постоянный номер связи слайда: один и тот же для одной части на всех слайдах. */
const stableId = (name: string) => `rIdK_${name.replace(/[^A-Za-z0-9]/g, '_')}`;

/** Разметка объекта и его связи; el — p:graphicFrame, p:pic или обёртка mc:AlternateContent. */
export function keepElement(src: Source, slidePart: string, el: Element): NonNullable<Obj['keep']> {
  let xml = new XMLSerializer().serializeToString(el);
  const links = src.rels(slidePart);
  const used = new Set<string>();
  for (const e of [el, ...el.getElementsByTagName('*')]) for (const a of e.attributes) if (a.namespaceURI === REL && links[a.value]) used.add(a.value);
  const rels: Keep[] = [];
  const add = (old: string) => {
    const r = links[old];
    const name = r.external ? '' : addPart(src, r.target);
    const id = r.external ? `rIdK_x${old}_${slidePart.replace(/\D/g, '')}` : stableId(name);
    xml = xml.replace(new RegExp(`(\\s[\\w-]+:(?:id|embed|link|dm|lo|qs|cs|pict)=")${old}"`, 'g'), `$1${id}"`);
    rels.push(r.external ? { id, type: r.uri, url: r.target } : { id, type: r.uri, part: name });
    return { id, name };
  };
  for (const old of used) {
    const { name } = add(old);
    // SmartArt: в данных схемы записан номер связи слайда с готовым рисунком — переносим и его.
    const data = src.parts[name];
    if (!data || !links[old].type.endsWith('diagramData')) continue;
    const text = new TextDecoder().decode(Uint8Array.from(atob(data.data), (c) => c.charCodeAt(0)));
    const drawing = /\brelId="([^"]+)"/.exec(text)?.[1];
    if (drawing && links[drawing]) {
      const added = add(drawing);
      data.data = b64(new TextEncoder().encode(text.replace(`relId="${drawing}"`, `relId="${added.id}"`)));
    }
  }
  return { xml, rels };
}

/** Разметка для записи: текущие номер и положение объекта. */
export function keptXml(o: Obj): string {
  const v = (n: number) => String(Math.round(n));
  return o.keep!.xml
    .replace(/(<(?:[\w-]+:)?cNvPr\b[^>]*?\sid=")\d+"/g, `$1${o.id}"`)
    .replace(/(<(?:p|a):xfrm\b[^>]*>\s*<a:off\b[^>]*?)\sx="-?\d+"\s+y="-?\d+"/g, `$1 x="${v(o.x)}" y="${v(o.y)}"`)
    .replace(/(<(?:p|a):xfrm\b[^>]*>\s*<a:off\b[^>]*>(?:<\/a:off>)?\s*<a:ext\b[^>]*?)\scx="\d+"\s+cy="\d+"/g, `$1 cx="${v(o.w)}" cy="${v(o.h)}"`);
}
