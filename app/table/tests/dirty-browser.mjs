// SPDX-License-Identifier: AGPL-3.0-or-later
// Браузерная версия: закрытие вкладки, «Открыть» и «Создать» при несохранённой книге спрашивают.
// Запуск: npm run engine, npx vite --port 5173; node tests/dirty-browser.mjs
import { chromium } from 'playwright';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 }, acceptDownloads: true })).newPage();
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(process.env.ENS_URL ?? 'http://localhost:5173/');
await page.waitForFunction(() => window.__ens?.grid);
await page.waitForTimeout(1200);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
let chooser = 0;
page.on('filechooser', () => chooser++);
const run = async (id) => { await page.evaluate((id) => window.__ens.run(id), id); await page.waitForTimeout(300); };
const asks = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
const a1 = () => page.evaluate(() => window.__ens.model().getCellContent(0, 1, 1));
const panel = page.locator('#recovery');
const answer = async (name) => { await panel.getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(400); };

ok(await asks() === false, 'нетронутая книга закрывается без вопроса');
ok(await page.evaluate(() => {
  window.__ens.model().setUserInput(0, 1, 1, 'важное');
  return !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
}), 'закрытие сразу после правки переспрашивается');
for (const id of ['file.open', 'file.new']) {
  await run(id);
  ok(await panel.getByText('Сохранить изменения в').isVisible(), `${id}: спрошено о сохранении`);
  await answer('Отмена');
  ok(await a1() === 'важное' && chooser === 0, `${id}: «Отмена» оставляет книгу`);
}
await run('file.open');
await answer('Не сохранять');
ok(chooser === 1, '«Не сохранять» открывает выбор файла');
await run('file.new');
const download = page.waitForEvent('download');
await answer('Сохранить');
await download;
ok(await a1() === '', '«Сохранить» скачивает копию и создаёт новую книгу');
await page.waitForTimeout(1200);
ok(await asks() === false, 'после сохранения вопросов нет');
await browser.close();
process.exit(fails ? 1 : 0);
