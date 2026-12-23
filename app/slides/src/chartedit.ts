// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Диаграмма»: данные (таблица категорий и рядов), вид, название, легенда, подписи и цвета.
// Точные значения пишутся в кэш диаграммы PPTX (pptx-write.ts, chartXml).

import { CHART_COLORS } from './charts';
import type { Chart } from './model';

const KINDS: [Chart['kind'], string][] = [['col', 'Гистограмма'], ['bar', 'Линейчатая'], ['line', 'График'], ['pie', 'Круговая'], ['doughnut', 'Кольцевая']];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const round = (k: string) => k === 'pie' || k === 'doughnut';

/** Наполнить окно; возвращает функцию, собирающую новую диаграмму из полей. */
export function chartForm(box: HTMLElement, chart: Chart): () => Chart {
  const c: Chart = JSON.parse(JSON.stringify(chart));
  box.innerHTML = `<h3>Диаграмма</h3>
    <div class="dlg-row"><label for="ch-kind">Вид</label><select id="ch-kind">${KINDS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select>
      <label for="ch-title">Название</label><input id="ch-title" type="text" value="${esc(c.title ?? '')}"></div>
    <div class="dlg-row"><label><input id="ch-legend" type="checkbox"${c.legend === false ? '' : ' checked'}> Легенда</label><label><input id="ch-labels" type="checkbox"${c.labels ? ' checked' : ''}> Подписи значений</label></div>
    <div class="ch-grid"></div>
    <div class="dlg-row"><button type="button" id="ch-row">Добавить категорию</button><button type="button" id="ch-col">Добавить ряд</button></div>
    ${c.src ? '<p class="ch-note">После изменения диаграмма сохранится с упрощённым оформлением и новой книгой Excel: только эта таблица, без формул и других листов исходной.</p>' : ''}
    <div class="dlg-actions"><button class="primary">ОК</button><button>Отмена</button></div>`;
  const q = <T extends HTMLElement>(s: string) => box.querySelector<T>(s)!;
  q<HTMLSelectElement>('#ch-kind').value = c.kind;
  const grid = q<HTMLElement>('.ch-grid');
  /** Цвет ряда (у круговой и кольцевой — цвет категории). */
  const colorOf = (i: number) => (round(q<HTMLSelectElement>('#ch-kind').value) ? c.series[0]?.points?.[i] : c.series[i]?.color) ?? CHART_COLORS[i % CHART_COLORS.length];
  const draw = () => {
    const pie = round(q<HTMLSelectElement>('#ch-kind').value);
    const color = (i: number) => `<input type="color" data-color="${i}" value="${colorOf(i).slice(0, 7)}" title="Цвет">`;
    grid.innerHTML = `<table><tr><th></th>${c.series.map((s, j) => `<th><input type="text" data-name="${j}" value="${esc(s.name)}">${pie ? '' : color(j)}${c.series.length > 1 ? `<button type="button" data-del-col="${j}" title="Удалить ряд">×</button>` : ''}</th>`).join('')}</tr>
      ${c.cats.map((cat, i) => `<tr><td>${pie ? color(i) : ''}<input type="text" data-cat="${i}" value="${esc(cat)}"></td>${c.series.map((s, j) => `<td><input type="number" step="any" data-v="${i},${j}" value="${s.values[i] ?? 0}"></td>`).join('')}<td>${c.cats.length > 1 ? `<button type="button" data-del-row="${i}" title="Удалить категорию">×</button>` : ''}</td></tr>`).join('')}</table>`;
  };
  /** Поля → данные. */
  const read = () => {
    grid.querySelectorAll<HTMLInputElement>('[data-name]').forEach((e) => { c.series[Number(e.dataset.name)].name = e.value; });
    grid.querySelectorAll<HTMLInputElement>('[data-cat]').forEach((e) => { c.cats[Number(e.dataset.cat)] = e.value; });
    grid.querySelectorAll<HTMLInputElement>('[data-v]').forEach((e) => { const [i, j] = e.dataset.v!.split(',').map(Number); c.series[j].values[i] = Number(e.value) || 0; });
  };
  grid.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.dataset.color === undefined) return;
    const i = Number(el.dataset.color);
    if (round(q<HTMLSelectElement>('#ch-kind').value)) (c.series[0].points ??= [])[i] = el.value;
    else c.series[i].color = el.value;
  });
  grid.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    read();
    if (b.dataset.delRow !== undefined) { const i = Number(b.dataset.delRow); c.cats.splice(i, 1); c.series.forEach((s) => { s.values.splice(i, 1); s.points?.splice(i, 1); }); }
    if (b.dataset.delCol !== undefined) c.series.splice(Number(b.dataset.delCol), 1);
    draw();
  });
  q('#ch-kind').addEventListener('change', () => { read(); draw(); });
  q('#ch-row').addEventListener('click', () => { read(); c.cats.push(`Категория ${c.cats.length + 1}`); c.series.forEach((s) => s.values.push(0)); draw(); });
  q('#ch-col').addEventListener('click', () => { read(); c.series.push({ name: `Ряд ${c.series.length + 1}`, values: c.cats.map(() => 0) }); draw(); });
  draw();
  return () => {
    read();
    c.kind = q<HTMLSelectElement>('#ch-kind').value as Chart['kind'];
    const title = q<HTMLInputElement>('#ch-title').value.trim();
    if (title) c.title = title; else delete c.title;
    c.legend = q<HTMLInputElement>('#ch-legend').checked;
    c.labels = q<HTMLInputElement>('#ch-labels').checked;
    return c;
  };
}
