// SPDX-License-Identifier: AGPL-3.0-or-later
// Внешняя тень (a:outerShdw): значения по умолчанию, XML и замена внутри сохранённых эффектов фигуры.

import type { Shadow } from './model';

export const DEFAULT_SHADOW: Shadow = { color: '#00000066', blur: 76200, dist: 38100, dir: 45 };

export function shadowXml(s: Shadow): string {
  const alpha = s.color.length === 9 ? Math.round((parseInt(s.color.slice(7), 16) / 255) * 100000) : 100000;
  return `<a:outerShdw blurRad="${Math.round(s.blur)}" dist="${Math.round(s.dist)}" dir="${Math.round(s.dir * 60000)}" algn="tl" rotWithShape="0"><a:srgbClr val="${s.color.slice(1, 7).toUpperCase()}"><a:alpha val="${alpha}"/></a:srgbClr></a:outerShdw>`;
}

/**
 * Заменить тень в эффектах, прочитанных из файла (effectLst, scene3d, sp3d), не трогая остальное; null — убрать.
 * Порядок внутри effectLst задан схемой: тень стоит перед prstShdw, reflection, softEdge.
 * Набор effectDag устроен иначе и остаётся как есть.
 */
export function patchShadow(fx: string, s: Shadow | null): string {
  if (fx.includes('effectDag')) return fx;
  const add = s ? shadowXml(s) : '';
  let out = fx.replace(/<a:outerShdw\b[^>]*?(\/>|>[\s\S]*?<\/a:outerShdw>)/, '');
  if (!add) return out;
  const list = /<a:effectLst\b([^>]*?)(\/>|>([\s\S]*?)<\/a:effectLst>)/.exec(out);
  if (!list) return `<a:effectLst>${add}</a:effectLst>${out}`;
  const inner = list[3] ?? '';
  const at = inner.search(/<a:(prstShdw|reflection|softEdge)\b/);
  const next = at < 0 ? inner + add : inner.slice(0, at) + add + inner.slice(at);
  return out.slice(0, list.index) + `<a:effectLst${list[1]}>${next}</a:effectLst>` + out.slice(list.index + list[0].length);
}
