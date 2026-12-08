// SPDX-License-Identifier: AGPL-3.0-or-later
// Расширения файла темы (app/shared/src/themes-extras.ts): параметры и окно «Настройки темы», снег одним canvas, ёлка с игрушками,
// часы до даты, чистка опасного SVG, работа без движения. Файл: tests/theme-extras.json.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/theme-extras.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const errors = [];
async function open(ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 800 }, ...ctxOpts });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { if (!localStorage.getItem('ens-table.settings')) localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })); });
  await page.goto(URL);
  await page.waitForFunction(() => window.__ens?.run);
  return page;
}
async function loadTheme(page) {
  await page.evaluate(() => window.__ens.run('view.theme'));
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('Загрузить тему из файла…').click();
  await (await chooser).setFiles('tests/theme-extras.json');
  await page.waitForTimeout(500);
}
const q = (page, sel) => page.evaluate((s) => document.querySelectorAll(s).length, sel);

let page = await open();
ok((await q(page, '.ens-theme-particles')) === 0, 'у обычной темы частиц нет');
await loadTheme(page);
ok(await page.evaluate(() => document.documentElement.getAttribute('data-opt-garland') === 'on' && document.documentElement.getAttribute('data-opt-density') === 'mid'), 'параметры темы стали атрибутами (garland on, density mid)');
ok(await page.evaluate(() => getComputedStyle(document.querySelector('.titlebar')).borderBottomWidth === '3px'), 'css темы видит параметр и «{id}»');
ok((await q(page, 'canvas.ens-theme-particles')) === 1, 'снег: один canvas на все частицы');
ok(await page.evaluate(() => !window.__pwned && !document.querySelector('.ens-theme-decor script') && !document.querySelector('.ens-theme-decor image') && !document.querySelector('.ens-theme-decor svg[onload]')), 'опасный SVG вычищен (script, onload, внешняя картинка)');
ok((await q(page, '.ens-theme-decor[data-decor="tree"] polygon')) >= 2, 'ёлка в углу нарисована');
const tk = await page.evaluate(() => document.querySelector('.ens-theme-ticker')?.textContent ?? '');
ok(/^До Нового года: \d+ дн\.$/.test(tk), `часы до даты: «${tk}»`);

// Окно «Настройки темы».
await page.evaluate(() => window.__ens.run('view.theme'));
await page.getByText('Настройки темы…').click();
await page.waitForSelector('.ens-theme-dialog');
ok((await q(page, '.ens-theme-dialog [data-opt]')) === 7, 'в окне семь параметров');
await page.uncheck('.ens-theme-dialog [data-opt="snow"]');
ok((await q(page, 'canvas.ens-theme-particles')) === 0, 'снег выключен: canvas убран');
await page.check('.ens-theme-dialog [data-opt="snow"]');
await page.selectOption('.ens-theme-dialog [data-opt="density"]', 'high');
ok((await q(page, 'canvas.ens-theme-particles')) === 1, 'густота сменилась, снег есть');
await page.uncheck('.ens-theme-dialog [data-opt="garland"]');
ok(await page.evaluate(() => document.documentElement.getAttribute('data-opt-garland') === 'off' && getComputedStyle(document.querySelector('.titlebar')).borderBottomWidth !== '3px'), 'гирлянда выключена: css не применяется');
// Игрушки: щелчок по ёлке при включённом режиме.
await page.check('.ens-theme-dialog [data-opt="place"]');
await page.selectOption('.ens-theme-dialog [data-opt="toy"]', 'star');
await page.click('.ens-theme-dialog button:has-text("Готово")');
const tree = await page.locator('.ens-theme-decor[data-decor="tree"] svg').boundingBox();
await page.mouse.click(tree.x + tree.width / 2, tree.y + tree.height * 0.7);
await page.waitForTimeout(200);
ok((await q(page, '.ens-theme-decor[data-decor="tree"] [data-ornament]')) === 1, 'щелчок по ёлке повесил игрушку');
await page.mouse.click(tree.x + tree.width / 2, tree.y + tree.height * 0.7);
await page.waitForTimeout(200);
ok((await q(page, '.ens-theme-decor[data-decor="tree"] [data-ornament]')) === 0, 'щелчок по игрушке снял её');
await page.mouse.click(tree.x + tree.width / 2, tree.y + tree.height * 0.7);
await page.waitForTimeout(200);
const saved = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('ens-table.settings')); const st = s.themeState[s.theme]; return { opts: st.options, n: Object.values(st.placed)[0]?.length }; });
ok(saved.n === 1 && saved.opts.garland === false && saved.opts.density === 'high', 'параметры и игрушки сохранены в настройках');
// Перезапуск: всё на месте.
const keep = await page.evaluate(() => localStorage.getItem('ens-table.settings'));
await page.context().close();
page = await open();
await page.evaluate((k) => localStorage.setItem('ens-table.settings', k), keep);
await page.reload(); await page.waitForFunction(() => window.__ens?.run); await page.waitForTimeout(400);
ok(await page.evaluate(() => document.documentElement.getAttribute('data-opt-garland') === 'off' && document.querySelectorAll('.ens-theme-decor [data-ornament]').length === 1), 'после перезапуска параметры и игрушка на месте');
// Игрушек нет, пока режим расстановки выключен: щелчок мимо ничего не делает (проверка: убираем тему).
await page.evaluate(() => window.__ens.run('view.theme'));
await page.getByText('Классическая').first().click();
await page.waitForTimeout(300);
ok((await q(page, '.ens-theme-decor')) === 0 && (await q(page, '.ens-theme-particles')) === 0 && !(await page.evaluate(() => document.documentElement.getAttribute('data-opt-garland'))), 'смена темы убирает декор, частицы и параметры');
await page.context().close();

// «Уменьшить движение»: частицы рисуются один раз и не двигаются (кадров анимации нет).
page = await open({ reducedMotion: 'reduce' });
await loadTheme(page);
ok((await q(page, 'canvas.ens-theme-particles')) === 1, 'без движения: снег нарисован неподвижным');
const frames = await page.evaluate(() => new Promise((res) => { let n = 0; const c = document.querySelector('canvas.ens-theme-particles'); const ctx = c.getContext('2d'); const orig = ctx.clearRect.bind(ctx); ctx.clearRect = (...a) => { n++; return orig(...a); }; setTimeout(() => res(n), 800); }));
ok(frames === 0, `без движения кадры не перерисовываются (${frames})`);
await page.context().close();

// Нагрузка: с движением canvas перерисовывается не чаще ~24 раз в секунду.
page = await open();
await loadTheme(page);
const fps = await page.evaluate(() => new Promise((res) => { const c = document.querySelector('canvas.ens-theme-particles'); const ctx = c.getContext('2d'); let n = 0; const orig = ctx.clearRect.bind(ctx); ctx.clearRect = (...a) => { n++; return orig(...a); }; setTimeout(() => res(n), 1000); }));
ok(fps > 12 && fps <= 30, `с движением около 24 кадров в секунду (${fps})`);
await page.context().close();

ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
