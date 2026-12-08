// SPDX-License-Identifier: AGPL-3.0-or-later
// Темы: во встроенных 8 базовых и 5 сезонных; «Космос», «Диско», «Матрица», «Пустошь», «Панцири», «Броня» лежат файлами (app/shared/themes)
// и грузятся через «Загрузить тему из файла…» (в том числе все сразу); у кого была выбрана вынесенная тема, включается классическая
// с сообщением, загруженный файл остаётся; «Где взять темы…»; «Космос» и «Матрица» из файлов работают, при «уменьшить движение» без анимации.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/themes.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const errors = [];
async function open(settings, ctxOpts = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 }, ...ctxOpts })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((s) => { if (!localStorage.getItem('ens-table.settings')) localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false, ...s })); }, settings);
  await page.goto(URL);
  await page.waitForFunction(() => window.__ens?.run);
  return page;
}
const menuText = async (page) => {
  await page.evaluate(() => window.__ens.run('view.theme'));
  await page.waitForTimeout(200);
  return page.evaluate(() => [...document.querySelectorAll('.menu button, .context-menu button, [role="menu"] *')].map((e) => e.textContent.trim()).filter(Boolean).join('|'));
};
const FILES = ['cosmos', 'disco', 'matrix', 'wasteland', 'panciri', 'bronya'].map((n) => `../shared/themes/${n}.json`);

let page = await open({});
const names = await menuText(page);
for (const n of ['Классическая', 'Тёмная', 'Финансовая', 'Инженерная', 'Медицина', 'Транспорт', 'Учительская', 'Детская']) ok(names.includes(n), `встроена: ${n}`);
for (const n of ['Новогодняя', 'Зимняя', 'Весенняя', 'Летняя', 'Осенняя']) ok(names.includes(n), `сезонная встроена: ${n}`);
for (const n of ['Космос', 'Диско', 'Матрица', 'Пустошь', 'Панцир', 'Броня']) ok(!names.includes(n), `не встроена: ${n}`);
ok(names.includes('Где взять темы…'), 'в меню есть «Где взять темы…»');
await page.keyboard.press('Escape');

// «Где взять темы…»
await page.evaluate(() => window.__ens.run('view.theme'));
await page.getByText('Где взять темы…').click();
await page.waitForSelector('.ens-theme-help');
const help = await page.evaluate(() => document.querySelector('.ens-theme-help').textContent);
ok(help.includes('ens-themes-extra.zip') && help.includes('Загрузить тему из файла') && help.includes('github.com'), 'окно подсказки: архивы, как загрузить, адрес');
await page.click('.ens-theme-help button:has-text("Закрыть")');

// Загрузка всех шести файлов сразу.
await page.evaluate(() => window.__ens.run('view.theme'));
const chooser = page.waitForEvent('filechooser');
await page.getByText('Загрузить тему из файла…').click();
await (await chooser).setFiles(FILES);
await page.waitForTimeout(600);
const style = await page.evaluate(() => document.getElementById('ens-user-themes')?.textContent ?? '');
for (const id of ['user-космос', 'user-диско', 'user-матрица', 'user-пустошь', 'user-панцири', 'user-броня']) ok(style.includes(`[data-theme="${id}"]`), `файл темы загружен: ${id}`);
ok(!style.includes('{id}'), '«{id}» в правилах заменён во всех файлах');
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('ens-table.settings')).customThemes.length);
ok(saved === 6, `шесть тем сохранены в настройках (${saved})`);
const keep = await page.evaluate(() => localStorage.getItem('ens-table.settings'));
await page.context().close();

// Миграция: у кого выбрана вынесенная тема и файла нет, включается классическая с сообщением; остальные настройки целы.
page = await open({ theme: 'neon', helper: true, decimal: 'point' });
await page.waitForTimeout(2200);
const mig = await page.evaluate(() => ({ t: document.documentElement.dataset.theme, s: JSON.parse(localStorage.getItem('ens-table.settings')), toast: document.getElementById('toast')?.textContent ?? '' }));
ok(mig.t === undefined && mig.s.theme === 'classic', 'выбранная вынесенная тема сброшена на классическую');
ok(mig.s.helper === true && mig.s.decimal === 'point', 'остальные настройки не тронуты');
ok(mig.toast.includes('Диско') && mig.toast.includes('отдельный файл'), `сообщение: «${mig.toast}»`);
await page.context().close();

// Ранее загруженный файл остаётся и работает после перезапуска.
page = await open({});
await page.evaluate((k) => localStorage.setItem('ens-table.settings', k), keep.replace('"theme":"user-броня"', '"theme":"user-космос"'));
await page.reload(); await page.waitForFunction(() => window.__ens?.run); await page.waitForTimeout(500);
ok(await page.evaluate(() => document.documentElement.dataset.theme === 'user-космос'), 'после перезапуска загруженная тема «Космос» на месте');
const cos = await page.evaluate(() => ({ anim: getComputedStyle(document.querySelector('.titlebar')).animationName, img: ['.titlebar::before', '.titlebar::after', '.tabs::after'].map((q) => { const [sel, ps] = q.split('::'); return getComputedStyle(document.querySelector(sel), '::' + ps).backgroundImage; }) }));
ok(cos.anim === 'ens-stars' && cos.img.every((i) => i.includes('data:image/svg')), `«Космос» из файла: звёзды дрейфуют, зонд, станция и куб нарисованы (${cos.anim})`);
await page.context().close();

// «Матрица» из файла: цифровой дождь есть, при «уменьшить движение» его нет.
page = await open({});
await page.evaluate((k) => localStorage.setItem('ens-table.settings', k), keep.replace('"theme":"user-броня"', '"theme":"user-матрица"'));
await page.reload(); await page.waitForFunction(() => window.__ens?.run); await page.waitForTimeout(500);
ok((await page.locator('canvas.matrix-rain').count()) === 1, '«Матрица» из файла: цифровой дождь в заголовке');
await page.context().close();
const rm = await (await browser.newContext({ viewport: { width: 1300, height: 800 }, reducedMotion: 'reduce' })).newPage();
await rm.addInitScript((k) => localStorage.setItem('ens-table.settings', k), keep.replace('"theme":"user-броня"', '"theme":"user-матрица"'));
await rm.goto(URL); await rm.waitForFunction(() => window.__ens?.run); await rm.waitForTimeout(500);
ok((await rm.locator('canvas.matrix-rain').count()) === 0, '«уменьшить движение»: дождя нет');
await rm.context().close();

// Переименованные темы и старые номера.
page = await open({ theme: 'bubbles' });
ok(await page.evaluate(() => document.documentElement.dataset.theme === 'bubbles'), '«Детская» (бывшая «Круглые друзья») работает по старому номеру');
await page.context().close();

ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
