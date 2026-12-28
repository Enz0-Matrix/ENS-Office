// SPDX-License-Identifier: AGPL-3.0-or-later
// Телефон: «Прежние версии» в меню «Файл → Открыть» — что было в файле перед каждым «Сохранить» на место
// (10 последних на файл, 60 дней). Общий список для приложений пакета (ADR-047).

import { nameAs } from './mobile';
import { historyList } from './platform';
import { icon } from './ribbon';

/** Добавляет раздел в конец `body`; `open` получает путь копии: она открывается копией, исходный файл не меняется. */
export async function showBackups(body: HTMLElement, open: (path: string) => void): Promise<void> {
  const title = document.createElement('h2');
  title.textContent = 'Прежние версии';
  const box = document.createElement('div');
  box.className = 'bs-recent';
  body.append(title, box);
  const note = (text: string) => box.append(Object.assign(document.createElement('p'), { className: 'bs-muted', textContent: text }));
  const list = await historyList().then((l) => l.filter((e) => e.kind === 'backup'), () => null);
  if (!list) return void note('Не удалось прочитать список копий.');
  if (!list.length) return void note('Здесь появится прежнее содержимое файлов, в которые вы сохраняли.');
  for (const e of list) {
    const b = document.createElement('button');
    b.className = 'bs-recent-item';
    b.innerHTML = `${icon('document', 24)}<span><b></b><br><small></small></span>`;
    b.querySelector('b')!.textContent = e.name;
    b.querySelector('small')!.textContent = new Date(e.ms).toLocaleString('ru-RU');
    b.addEventListener('click', () => { nameAs(e.path, e.name); open(e.path); });
    box.append(b);
  }
}
