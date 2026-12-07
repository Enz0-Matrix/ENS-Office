// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка «:» как деления в формулах (при вводе): числа, скобки, функции; диапазоны не затрагиваются.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/colon-division.mjs
// (нужен playwright: npm i --no-save playwright; ENS_CHROMIUM=путь — другой Chromium, например 128).
import { chromium } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

// 1. Чистая функция: что заменяется и что нет.
const cases = [
  ['=10:2', '=10/2', false], ['=10 : 2', '=10 / 2', false], ['=1,5:2', '=1,5/2', false], ['=(A1+B1):C1', '=(A1+B1)/C1', false],
  ['=СУММ(A1:A3):2', '=СУММ(A1:A3)/2', false], ['=A1:2', '=A1/2', false], ['=2:A1', '=2/A1', false], ['=A1:"2"', '=A1/"2"', false],
  ['=50%:2', '=50%/2', false], ['=10:2:5', '=10/2/5', false], ['=ЕСЛИ(A1>5;A1:2;0)', '=ЕСЛИ(A1>5;A1/2;0)', false],
  ['=ЕСЛИ(B1>0;(A1+B1):C1;0)', '=ЕСЛИ(B1>0;(A1+B1)/C1;0)', false],
  // не трогаем:
  ['=СУММ(A1:C3)', '=СУММ(A1:C3)', false], ['=СУММ(2:10)', '=СУММ(2:10)', false], ['=A1:B1', '=A1:B1', false], ['=A1:C1', '=A1:C1', false],
  ['=СУММ(A:A)', '=СУММ(A:A)', false], ['=Лист1!A1:B2', '=Лист1!A1:B2', false], ['="а:б"', '="а:б"', false], ['=ИНДЕКС(A:A;1):ИНДЕКС(A:A;3)', '=ИНДЕКС(A:A;1):ИНДЕКС(A:A;3)', false],
  ['=Таблица1[[#Эти данные];[A]]:B1', '=Таблица1[[#Эти данные];[A]]:B1', false], ['=(A1):B1', '=(A1):B1', false], ['=A1/B1', '=A1/B1', false],
  // параметр «между ячейками — деление»:
  ['=A1:B1', '=A1/B1', true], ['=A1:B1*2', '=A1/B1*2', true], ['=СУММ(A1:B1)', '=СУММ(A1:B1)', true], ['=(A1:B1)', '=(A1/B1)', true], ['=A1:A3', '=A1/A3', true],
  ['=СУММ(A1:B1):C1', '=СУММ(A1:B1)/C1', true],
];
const res = await page.evaluate(async (cs) => {
  const F = await import('/src/formulafix.ts');
  return cs.map(([i, , d]) => F.fixColonDivision(i, d).fixed);
}, cases);
cases.forEach(([i, want, d], k) => ok(res[k] === want, `${i}${d ? ' [между ячейками — деление]' : ''} → ${res[k]}${res[k] === want ? '' : ` (ждали ${want})`}`));

// 2. Ввод в ячейку через интерфейс: значение считается верно, формула записана с «/».
const out = await page.evaluate(() => {
  const m = window.__ens.model(); m.setUserInput(0, 1, 1, '10'); m.setUserInput(0, 1, 2, '4'); m.setUserInput(0, 1, 3, '2'); m.evaluate();
  return true;
});
const typeInto = async (cell, text) => {
  await page.fill('#name-box', cell); await page.press('#name-box', 'Enter');
  await page.keyboard.type(text); await page.keyboard.press('Enter'); await page.waitForTimeout(150);
};
const read = (r, c) => page.evaluate(([r, c]) => { const m = window.__ens.model(); return [m.getCellContent(0, r, c), m.getFormattedCellValue(0, r, c)]; }, [r, c]);
await typeInto('E1', '=10:2'); let v = await read(1, 5);
ok(v[0] === '=10/2' && v[1] === '5', `ввод =10:2 → ${v}`);
await typeInto('E2', '=(A1+B1):C1'); v = await read(2, 5);
ok(v[0] === '=(A1+B1)/C1' && v[1] === '7', `ввод =(A1+B1):C1 → ${v}`);
await typeInto('E3', '=СУММ(A1:C1):2'); v = await read(3, 5);
ok(v[0] === '=СУММ(A1:C1)/2' && v[1] === '8', `ввод =СУММ(A1:C1):2 → ${v}`);
await typeInto('E4', '=A1:B1'); v = await read(4, 5);
ok(v[0] === '=A1:B1', `ввод =A1:B1 остался диапазоном → ${v}`);
await typeInto('E5', '=СУММ(A1:C1)'); v = await read(5, 5);
ok(v[0] === '=СУММ(A1:C1)' && v[1] === '16', `ввод =СУММ(A1:C1) не тронут → ${v}`);
// формула из файла/движка не меняется: setUserInput напрямую (как при открытии) оставляет «:»
await page.evaluate(() => { const m = window.__ens.model(); m.setUserInput(0, 6, 5, '=A1:B1'); });
v = await read(6, 5); ok(v[0] === '=A1:B1', 'формулы без ввода пользователем не меняются');
// 3. Параметр включён: =A1:B1 при вводе — деление.
await page.evaluate(() => localStorage.setItem('ens-table.colonDividesCells', '1'));
await typeInto('E7', '=A1:B1'); v = await read(7, 5);
ok(v[0] === '=A1/B1' && v[1] === '2,5', `с параметром: =A1:B1 → ${v}`);
await typeInto('E8', '=СУММ(A1:B1)'); v = await read(8, 5);
ok(v[0] === '=СУММ(A1:B1)' && v[1] === '14', `с параметром диапазон в функции цел → ${v}`);
await page.evaluate(() => localStorage.removeItem('ens-table.colonDividesCells'));
// 4. Формула из файла («:» между ячейками, у нас диапазон, он разливается вправо) даёт ошибку #ПЕРЕНОС!, если справа занято: при выборе ячейки предлагается заменить «:» на «/».
await page.evaluate(() => { const m = window.__ens.model(); m.setUserInput(0, 20, 5, 'занято'); m.setUserInput(0, 20, 4, '=A1:B1'); m.evaluate(); window.__ens.grid.invalidateLayout(); });
const shown = await read(20, 4);
ok(shown[1].startsWith('#'), `диапазон разлился в занятую ячейку: ${shown[1]}`);
await page.fill('#name-box', 'D20'); await page.press('#name-box', 'Enter');
await page.waitForSelector('.formula-fix', { timeout: 3000 });
const title = await page.textContent('.formula-fix h2');
ok(/«:» между ячейками/.test(title), `предложение заменить «:»: ${title}`);
await page.click('.formula-fix [data-act="fix"]'); await page.waitForTimeout(200);
v = await read(20, 4);
ok(v[0] === '=A1/B1' && v[1] === '2,5', `после согласия: ${v}`);
// Диапазон из трёх ячеек (A1:C1) и обычная формула: предложения нет.
await page.fill('#name-box', 'D22'); await page.press('#name-box', 'Enter'); await page.waitForTimeout(300);
ok(!(await page.isVisible('.formula-fix')), 'без ошибки предложения нет');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
