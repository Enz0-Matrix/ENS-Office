// SPDX-License-Identifier: AGPL-3.0-or-later
// «Где взять темы…»: окно с подсказкой, где лежат темы-файлы (они не входят в программу) и как их загрузить.
// Общее для всех редакторов.

import { copyText } from './platform';

export const THEMES_PAGE = 'https://github.com/Enz0-Matrix/ENS-Office/tree/main/themes';

/** Окно подсказки. `load` — открыть «Загрузить тему из файла…», `toast` — показать короткое сообщение. */
export function showThemeHelp(load: () => void, toast: (text: string) => void): void {
  document.querySelector('.ens-theme-help')?.remove();
  const back = document.createElement('div');
  back.className = 'overlay ens-theme-help';
  const box = document.createElement('div');
  box.className = 'modal small';
  box.setAttribute('role', 'dialog');
  const h = document.createElement('h2'); h.textContent = 'Где взять темы'; box.append(h);
  const lines = [
    'Темы «Космос», «Диско», «Матрица», «Пустошь», «Панцири» и «Броня» не входят в программу, они лежат отдельными файлами. Пять сезонных тем («Новогодняя», «Зимняя», «Весенняя», «Летняя», «Осенняя») уже в программе.',
    `Файлы лежат в каталоге themes репозитория ENS-Office: ${THEMES_PAGE}`,
    'Скачайте нужные файлы .json и выберите их через «Загрузить тему из файла…» (можно сразу несколько). Загруженные темы запоминаются.',
    'Как поставить тему и формат файла: README.md в том же каталоге.',
  ];
  for (const t of lines) { const p = document.createElement('p'); p.textContent = t; p.style.margin = '8px 0'; box.append(p); }
  const foot = document.createElement('div');
  foot.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap';
  const mk = (label: string, fn: () => void) => { const b = document.createElement('button'); b.textContent = label; b.addEventListener('click', fn); foot.append(b); };
  mk('Скопировать адрес страницы', () => { void copyText(THEMES_PAGE).then(() => toast('Адрес каталога тем скопирован.')).catch((e) => toast(String(e))); });
  mk('Загрузить тему из файла…', () => { back.remove(); load(); });
  mk('Закрыть', () => back.remove());
  box.append(foot);
  back.append(box);
  back.addEventListener('mousedown', (e) => { if (e.target === back) back.remove(); });
  document.body.append(back);
}
