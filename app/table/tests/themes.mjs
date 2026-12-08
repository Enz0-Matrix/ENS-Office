// SPDX-License-Identifier: AGPL-3.0-or-later
// Темы: новые названия («Диско», «Медицина», «Детская»), «Космос» есть, «Панцири» и «Броня» убраны из встроенных и грузятся из файлов
// (app/shared/themes, сразу оба файла), старые настройки со старыми номерами тем не ломаются.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/themes.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const errors = [];
async function open(settings) {
  const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((s) => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false, ...s })), settings);
  await page.goto(URL);
  await page.waitForFunction(() => window.__ens?.run);
  return page;
}
const menuNames = async (page) => {
  await page.evaluate(() => window.__ens.run('view.theme'));
  await page.waitForTimeout(200);
  return page.evaluate(() => [...document.querySelectorAll('.menu button, .context-menu button, [role="menu"] *')].map((e) => e.textContent.trim()).filter(Boolean));
};

let page = await open({});
const names = (await menuNames(page)).join('|');
ok(names.includes('Диско') && !names.includes('Диско-неон'), 'тема «Диско» (бывшая «Диско-неон»)');
ok(names.includes('Медицина') && !names.includes('Детская больница'), 'тема «Медицина»');
ok(names.includes('Детская') && !names.includes('Круглые друзья'), 'тема «Детская»');
ok(names.includes('Космос'), 'тема «Космос» в списке');
ok(!names.includes('Панцир') && !names.includes('Броня'), '«Панцири» и «Броня» из встроенных убраны');

// Загрузка двух файлов тем разом.
const chooser = page.waitForEvent('filechooser');
await page.getByText('Загрузить тему из файла…').click();
await (await chooser).setFiles(['../shared/themes/panciri.json', '../shared/themes/bronya.json']);
await page.waitForTimeout(400);
const loaded = await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, style: document.getElementById('ens-user-themes')?.textContent ?? '' }));
ok(loaded.style.includes('user-панцири') && loaded.style.includes('user-броня'), 'обе темы из файлов добавлены');
ok(loaded.theme === 'user-броня' && loaded.style.includes('[data-theme="user-броня"] .titlebar') && !loaded.style.includes('{id}'), '«{id}» в правилах заменён на номер темы, включена последняя');
await page.context().close();

// Старые настройки: сохранённая «shell» открывается без ошибок (классической), «neon» остаётся «Диско».
page = await open({ theme: 'shell' });
ok(await page.evaluate(() => document.documentElement.dataset.theme === undefined), 'сохранённая тема «shell» открылась классической');
await page.context().close();
page = await open({ theme: 'neon' });
ok(await page.evaluate(() => document.documentElement.dataset.theme === 'neon'), 'старый номер «neon» работает');
await page.context().close();

// «Космос» применяется, движение выключается в «уменьшить движение».
page = await open({ theme: 'cosmos' });
const cos = await page.evaluate(() => ({ t: document.documentElement.dataset.theme, anim: getComputedStyle(document.querySelector('.titlebar')).animationName, bg: getComputedStyle(document.body).backgroundColor }));
const imgs = await page.evaluate(() => ['.titlebar::before', '.titlebar::after', '.tabs::after'].map((q) => { const [sel, ps] = q.split('::'); return getComputedStyle(document.querySelector(sel), '::' + ps).backgroundImage; }));
ok(imgs.every((i) => i.includes('data:image/svg')) && imgs.every((i) => decodeURIComponent(i).includes('animate')), 'зонд, станция-пончик и куб нарисованы, анимация внутри SVG');
ok(cos.t === 'cosmos' && cos.anim === 'ens-stars', `«Космос» включён, заголовок анимирован (${cos.anim})`);
await page.context().close();
const rm = await (await browser.newContext({ viewport: { width: 1300, height: 800 }, reducedMotion: 'reduce' })).newPage();
await rm.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false, theme: 'cosmos' })));
await rm.goto(URL); await rm.waitForFunction(() => window.__ens?.run);
ok(await rm.evaluate(() => getComputedStyle(document.querySelector('.titlebar')).animationName === 'none'), '«уменьшить движение»: «Космос» без анимации');
const still = await rm.evaluate(() => ['.titlebar::before', '.titlebar::after', '.tabs::after'].map((q) => { const [sel, ps] = q.split('::'); return decodeURIComponent(getComputedStyle(document.querySelector(sel), '::' + ps).backgroundImage); }));
ok(still.every((i) => i.includes('data:image/svg') && !i.includes('<animate')), '«уменьшить движение»: зонд, станция и куб неподвижные');

ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
