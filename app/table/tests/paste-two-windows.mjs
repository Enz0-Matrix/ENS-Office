// SPDX-License-Identifier: AGPL-3.0-or-later
// Два окна (две книги): специальная вставка берёт то же, что и обычная, — последнее скопированное,
// а не то, что раньше копировали в этом окне. Проверяется и без доступа к системному буферу.
// Запуск: npx vite --port 5173; node tests/paste-two-windows.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
let fails = 0;
const same = (a, b, what) => { const good = JSON.stringify(a) === JSON.stringify(b); console.log(`${good ? 'OK  ' : 'FAIL'} ${what}: ${JSON.stringify(a)}`); if (!good) fails++; };
const errors = [];

for (const readable of [true, false]) {
  const tag = readable ? '' : ' (буфер не читается)';
  const context = await browser.newContext({ viewport: { width: 1300, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await context.addInitScript((readable) => {
    localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false }));
    if (!readable) navigator.clipboard.readText = () => Promise.reject(new Error('нет разрешения'));
  }, readable);
  const open = async () => {
    const p = await context.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(URL);
    await p.waitForFunction(() => window.__ens?.grid);
    await p.waitForTimeout(700);
    return p;
  };
  const a = await open(), b = await open();
  const fill = (p, rows) => p.evaluate((rows) => {
    const m = window.__ens.model();
    rows.forEach((row, r) => row.forEach((v, c) => m.setUserInput(0, r + 1, c + 1, v)));
    window.__ens.grid.render();
  }, rows);
  const copy = async (p, r1, c1, r2 = r1, c2 = c1) => {
    await p.bringToFront();
    await p.evaluate(([a, b, c, d]) => window.__ens.grid.selectRange(a, b, c, d), [r1, c1, r2, c2]);
    await p.locator('#cell-editor').focus();
    await p.keyboard.press('Control+c');
    await p.waitForTimeout(150);
  };
  const special = async (p, row, label) => {
    await p.bringToFront();
    await p.evaluate((row) => { window.__ens.grid.select(row, 5); window.__ens.run('clipboard.pasteSpecial'); }, row);
    await p.locator('#context-menu button').filter({ has: p.locator(`span:text-is("${label}")`) }).first().click();
    await p.waitForTimeout(300);
  };
  const value = (p, row, column = 5) => p.evaluate(([r, c]) => window.__ens.model().getFormattedCellValue(0, r, c), [row, column]);
  const content = (p, row) => p.evaluate((r) => window.__ens.model().getCellContent(0, r, 5), row);

  await fill(a, [['из первой', '10']]);
  await fill(b, [['из второй', '20']]);
  await copy(b, 1, 1); // сначала копировали во второй книге
  await copy(a, 1, 1); // потом в первой
  await special(b, 3, 'Значения');
  same(await value(b, 3), 'из первой', `специальная вставка значений берёт последнее${tag}`);
  await special(b, 4, 'Значения и форматы');
  same(await value(b, 4), 'из первой', `значения и форматы${tag}`);

  // Одинаковые значения, но другое оформление и формула: тоже из первой.
  await fill(a, [['5', '=A1*2']]);
  await fill(b, [['5', '10']]);
  await copy(b, 1, 2);
  await copy(a, 1, 2);
  await special(b, 5, 'Формулы');
  same((await content(b, 5)).startsWith('='), true, `формулы — из первой книги, хотя текст совпадает${tag}`);

  // Своё, скопированное последним, остаётся своим.
  await copy(a, 1, 1);
  await copy(b, 1, 2);
  await special(b, 6, 'Значения');
  same(await value(b, 6), '10', `своё последнее${tag}`);

  // Подменю «Специальная вставка» в меню по правому щелчку.
  await copy(b, 1, 1);
  await copy(a, 1, 1);
  await b.bringToFront();
  await b.evaluate(() => window.__ens.grid.select(8, 5));
  const at = await b.evaluate(() => { const c = document.querySelector('#grid canvas').getBoundingClientRect(), r = window.__ens.grid.cellRect(8, 5); return { x: c.left + r.x + r.w / 2, y: c.top + r.y + r.h / 2 }; });
  await b.mouse.click(at.x, at.y, { button: 'right' });
  await b.locator('#context-menu button', { hasText: 'Специальная вставка' }).hover();
  await b.locator('#context-submenu button, .submenu button').filter({ has: b.locator('span:text-is("Значения")') }).first().click();
  await b.waitForTimeout(400);
  same(await value(b, 8), '5', `из подменю — тоже последнее${tag}`);

  if (readable) {
    await copy(b, 1, 1);
    await a.bringToFront();
    await a.evaluate(() => navigator.clipboard.writeText('из другой программы\t7'));
    await special(b, 7, 'Значения');
    same([await value(b, 7), await value(b, 7, 6)], ['из другой программы', '7'], 'текст из другой программы');
    await b.evaluate(() => window.__ens.run('clipboard.pasteSpecial'));
    await b.waitForTimeout(200);
    same((await b.locator('#context-menu').innerText()).includes('только текст'), true, 'сказано, чего нет в буфере');
    await b.keyboard.press('Escape');
  }
  await context.close();
}
same(errors, [], 'ошибок страницы нет');
await browser.close();
process.exit(fails ? 1 : 0);
