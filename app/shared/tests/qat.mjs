// SPDX-License-Identifier: AGPL-3.0-or-later
// Панель быстрого доступа (ADR-043, этап 3) во всех редакторах. Запуск из корня репозитория, после npm ci в
// app/table, app/text, app/slides, app/pdf (для Table ещё npm run engine):
//   node app/shared/tests/qat.mjs [table text slides pdf]
// ENS_CHROMIUM задаёт браузер, SHOTS=папка сохраняет снимки.
import { join } from 'node:path';
import { runEditors } from './editors.mjs';

await runEditors(5301, async ({ app, p, ok, ready }) => {
  const shown = () => p.locator('.quick-access > button:visible').evaluateAll((b) => b.map((x) => x.dataset.qa));
  const stored = () => p.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), `ens-${app}.ribbonLayout`);
  const item = (text) => p.locator('.ribbon-menu-item', { hasText: text });
  const start = await shown();
  ok(start.length >= 3 && start.includes('edit.undo'), `штатные кнопки: ${start}`);

  // Правый щелчок по кнопке ленты и по кнопке панели.
  await p.locator('#tabs .tab', { hasText: 'Вид' }).click();
  await p.locator('#ribbon button[data-command="view.theme"]').click({ button: 'right' });
  await item('Добавить на панель быстрого доступа').click();
  ok((await shown()).join() === [...start, 'view.theme'].join(), `добавление с ленты: ${await shown()}`);
  await p.locator('.quick-access [data-qa="file.save"]').click({ button: 'right' });
  await item('Удалить с панели быстрого доступа').click();
  ok(!(await shown()).includes('file.save'), `удаление с панели: ${await shown()}`);

  // Окно: порядок и добавление.
  const openDialog = async () => {
    await p.locator('.quick-access').click({ button: 'right', position: { x: 3, y: 3 } });
    await item('Панель быстрого доступа…').click();
    await p.waitForSelector('.qatcust');
  };
  const row = (id, list = 'tree') => p.locator(`.qatcust .${list} .ribcust-row[data-id="${id}"]`);
  const click = (cls) => p.locator(`.qatcust button.${cls}`).click();
  await openDialog();
  await row('view.theme').click();
  for (let i = 0; i < 10 && !(await p.locator('.qatcust button.up').isDisabled()); i++) await click('up');
  if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${app}-qat-dialog.png`) });
  await click('ok');
  const next = await shown();
  ok(next[0] === 'view.theme', `порядок: ${next}`);
  ok((await stored()).qat.join() === next.join(), 'настройка записана');

  await p.reload(); await ready();
  ok((await shown()).join() === next.join(), `после перезапуска: ${await shown()}`);
  await p.locator('.quick-access [data-qa="view.theme"]').click();
  ok(await p.locator('.context-menu:visible, .overlay:visible, .theme-menu:visible, .popmenu:visible, [role="menu"]:visible').count() > 0, 'добавленная кнопка выполняет команду');
  if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${app}-qat.png`) });
  await p.keyboard.press('Escape');
  await p.reload(); await ready();

  // Настройка ленты не сбрасывает панель.
  await p.locator('#ribbon').click({ button: 'right', position: { x: 4, y: 4 } });
  await item('Настроить ленту').click();
  await p.locator('.ribcust button.reset').click();
  await p.locator('.ribcust button.ok').click();
  ok((await shown()).join() === next.join(), 'сброс ленты панель не трогает');

  await openDialog();
  await click('reset');
  await click('ok');
  ok((await shown()).join() === start.join() && (await stored()) === null, `сброс панели: ${await shown()}`);
  ok(!(await p.locator('.quick-access .qa-added').count()), 'добавленных кнопок не осталось');
});
