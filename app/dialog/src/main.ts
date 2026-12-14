// SPDX-License-Identifier: AGPL-3.0-or-later
// ENS-Dialog: каркас (0.0.1, предварительная). Окно на общем коде app/shared (ADR-016): заставка при запуске
// и окно «задумчивость» из общего каркаса логотипа. Почты пока нет, это ADR-037.
import '../../shared/src/styles.css';
import './dialog.css';
import { busyOverlay, showStartupSplash } from '../../shared/src/splash';
import { dialogLogo } from './logo';
import { APP_VERSION } from './version';
import { FIXTURES } from './fixtures';
import { buildConversations } from './threads';
import { DialogView } from './view';

document.getElementById('ver')!.textContent = APP_VERSION;
void showStartupSplash(dialogLogo);

const convs = buildConversations(FIXTURES);
const view = new DialogView(document.getElementById('list')!, document.getElementById('chat')!, document.getElementById('dock')!, document.getElementById('cards')!, convs);
(window as unknown as { __dialog: unknown }).__dialog = { convs, view };

document.getElementById('think')!.addEventListener('click', () => {
  const busy = busyOverlay(dialogLogo, { title: 'Загрузка писем', name: 'пример для проверки анимации' });
  let f = 0;
  busy.update('Читаю заголовки…', 0);
  const timer = window.setInterval(() => {
    f = Math.min(1, f + 0.05);
    busy.update('Читаю заголовки…', f);
    if (f >= 1) { window.clearInterval(timer); busy.close(); }
  }, 150);
  void busy.cancelled.then(() => { window.clearInterval(timer); busy.close(); });
});
