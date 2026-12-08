// SPDX-License-Identifier: AGPL-3.0-or-later
// Помощники-персонажи (app/shared/src/helpers.ts, bolt.ts): каждый из пяти рисуется, здоровается своими словами, по ошибке в ячейке
// говорит своим вступлением, выбор в «Файл → Параметры» меняет персонажа сразу и запоминается; без настройки остаётся «У. Болт».
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/helpers.mjs  (ENS_SHOT=путь.png — общая картинка персонажей)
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
const WHO = {
  bolt: { name: 'У. Болт', hello: 'Ну, привет. Я У. Болт', op: ['Опять?', 'Ну вот.', 'Я так и знал.', 'Не смотри на меня.', 'Хм.'] },
  fenek: { name: 'Фенёк-Пенёк', hello: 'Я Фенёк-Пенёк', op: ['Хи-хи!', 'Ой-ой-ой, что тут у нас:', 'Подмигиваю:', 'Тсс, по секрету:', 'А я заметил!'] },
  capybara: { name: 'Капибара', hello: 'Я Капибара', op: ['Хм.', 'Заметила. Спокойно.', 'Ничего страшного.', 'Не переживай. Я не переживаю.', 'Это поправимо.'] },
  udyudyuka: { name: 'Удюдюка', hello: 'Удюдюка! Это я', op: ['Уть-ть-ть!', 'Ой-ёй-ёйки!', 'Бабах!', 'Удюдюка заметил:', 'Ух ты, ух ты!'] },
  flower: { name: 'Цветок', hello: 'Я Цветок', op: ['Дорогуша,', 'Ах, какая досада:', 'Я, конечно, прекрасна, но тут:', 'Не хочу тебя расстраивать, но', 'Фи.'] },
};
for (const [id, w] of Object.entries(WHO)) {
  const page = await open({ helper: true, ...(id === 'bolt' ? {} : { helperCharacter: id }) });
  await page.waitForSelector('.bolt .bolt-body svg');
  const info = await page.evaluate(() => ({ title: document.querySelector('.bolt-body').title, bubble: document.querySelector('.bolt-bubble').textContent, cls: document.querySelector('.bolt').className }));
  ok(info.title.startsWith(w.name) && info.bubble.includes(w.hello) && info.cls.includes(`bolt-${id}`), `${w.name}: рисунок, подсказка, приветствие`);
  // Ошибка в ячейке: помощник говорит своим вступлением.
  await page.evaluate(() => { const g = window.__ens.grid; window.__ens.model().setUserInput(g.sheet, 1, 1, '=1/0'); g.select(3, 3); g.select(1, 1); });
  await page.waitForTimeout(300);
  const said = await page.evaluate(() => document.querySelector('.bolt-bubble').textContent);
  ok(w.op.some((o) => said.startsWith(o)) && said.includes('Деление на ноль'), `${w.name}: об ошибке «${said.slice(0, 40)}…»`);
  if (process.env.ENS_SHOT && id !== 'bolt') {
    await page.evaluate(() => { const b = document.querySelector('.bolt-bubble'); b.hidden = true; });
    const box = await page.locator('.bolt-body').boundingBox();
    await page.screenshot({ path: process.env.ENS_SHOT.replace('.png', `-${id}.png`), clip: { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 } });
  }
  await page.context().close();
}

// Без настройки персонажа остаётся «У. Болт».
let page = await open({ helper: true });
await page.waitForSelector('.bolt');
ok(await page.evaluate(() => document.querySelector('.bolt').classList.contains('bolt-bolt')), 'по умолчанию «У. Болт»');
// Выбор в «Параметрах» меняет персонажа сразу и запоминается.
await page.evaluate(() => window.__ens.run('file.options'));
await page.waitForSelector('select[data-set="helperCharacter"]');
const opts = await page.evaluate(() => [...document.querySelectorAll('select[data-set="helperCharacter"] option')].map((o) => o.textContent));
ok(opts.length === 5 && opts.some((t) => t.startsWith('Капибара')), `в «Параметрах» пять персонажей (${opts.length})`);
await page.selectOption('select[data-set="helperCharacter"]', 'capybara');
await page.waitForTimeout(300);
ok(await page.evaluate(() => document.querySelector('.bolt').classList.contains('bolt-capybara') && document.querySelectorAll('.bolt').length === 1), 'выбор «Капибара» сменил помощника сразу, второго нет');
ok(await page.evaluate(() => JSON.parse(localStorage.getItem('ens-table.settings')).helperCharacter === 'capybara'), 'выбор сохранён в настройках');
await page.context().close();

// Неизвестный персонаж в настройках (старая или чужая версия): «У. Болт».
page = await open({ helper: true, helperCharacter: 'nobody' });
await page.waitForSelector('.bolt .bolt-body svg');
ok(true, 'неизвестный номер персонажа не ломает запуск');
await page.context().close();

ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
