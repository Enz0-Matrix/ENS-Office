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
  // деление: только между числами
  ['=10:2', '=10/2', false], ['=10 : 2', '=10 / 2', false], ['=1,5:2', '=1,5/2', false], ['=50%:2', '=50%/2', false], ['=10:2:5', '=10/2/5', false],
  // оператор диапазона между ссылками и результатами функций (ошибка 1.6.4: такие формулы превращались в деление)
  ['=(A1+B1):C1', '=(A1+B1):C1', false], ['=СУММ(A1:A3):2', '=СУММ(A1:A3):2', false], ['=A1:2', '=A1:2', false], ['=2:A1', '=2:A1', false], ['=A1:"2"', '=A1:"2"', false],
  ['=ЕСЛИ(A1>5;A1:2;0)', '=ЕСЛИ(A1>5;A1:2;0)', false], ['=ЕСЛИ(B1>0;(A1+B1):C1;0)', '=ЕСЛИ(B1>0;(A1+B1):C1;0)', false],
  ["=СРЗНАЧ(ИНДЕКС('Расходы, лм3'!$N$6:$N$60;ПОИСКПОЗ($AH$4;'Расходы, лм3'!$A$6:$A$60;0)-4):ИНДЕКС('Расходы, лм3'!$N$6:$N$60;ПОИСКПОЗ($AH$4;'Расходы, лм3'!$A$6:$A$60;0)))", "=СРЗНАЧ(ИНДЕКС('Расходы, лм3'!$N$6:$N$60;ПОИСКПОЗ($AH$4;'Расходы, лм3'!$A$6:$A$60;0)-4):ИНДЕКС('Расходы, лм3'!$N$6:$N$60;ПОИСКПОЗ($AH$4;'Расходы, лм3'!$A$6:$A$60;0)))", false],
  ['=СУММ(СМЕЩ(A1;0;0):СМЕЩ(A1;2;0))', '=СУММ(СМЕЩ(A1;0;0):СМЕЩ(A1;2;0))', false], ['=СУММ(A1:ИНДЕКС(A1:A9;3))', '=СУММ(A1:ИНДЕКС(A1:A9;3))', false],
  ['=СУММ(ИНДЕКС(A:A;1):C3)', '=СУММ(ИНДЕКС(A:A;1):C3)', false],
  // не трогаем:
  ['=СУММ(A1:C3)', '=СУММ(A1:C3)', false], ['=СУММ(2:10)', '=СУММ(2:10)', false], ['=A1:B1', '=A1:B1', false], ['=A1:C1', '=A1:C1', false],
  ['=СУММ(A:A)', '=СУММ(A:A)', false], ['=Лист1!A1:B2', '=Лист1!A1:B2', false], ['="а:б"', '="а:б"', false],
  ['=Таблица1[[#Эти данные];[A]]:B1', '=Таблица1[[#Эти данные];[A]]:B1', false], ['=(A1):B1', '=(A1):B1', false], ['=A1/B1', '=A1/B1', false],
  // параметр «между ячейками — деление» (по желанию пользователя, только для обычных ссылок; функции, дающие ссылку, остаются диапазоном):
  ['=A1:B1', '=A1/B1', true], ['=A1:B1*2', '=A1/B1*2', true], ['=СУММ(A1:B1)', '=СУММ(A1:B1)', true], ['=A1:A3', '=A1/A3', true],
  ['=СУММ(ИНДЕКС(A:A;1):ИНДЕКС(A:A;3))', '=СУММ(ИНДЕКС(A:A;1):ИНДЕКС(A:A;3))', true],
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
ok(!v[0].includes('/'), `ввод =(A1+B1):C1 не превращается в деление → ${v}`);
ok(v[0] === '=(A1+B1):C1', `скобки у операнда диапазона не теряются при записи формулы → ${v[0]}`);
await typeInto('E3', '=СУММ(A1:C1):2'); v = await read(3, 5);
ok(v[0] === '=СУММ(A1:C1):2', `ввод =СУММ(A1:C1):2 не превращается в деление → ${v}`);
await typeInto('E4', '=A1:B1'); v = await read(4, 5);
ok(v[0] === '=A1:B1', `ввод =A1:B1 остался диапазоном → ${v}`);
await typeInto('E5', '=СУММ(A1:C1)'); v = await read(5, 5);
ok(v[0] === '=СУММ(A1:C1)' && v[1] === '16', `ввод =СУММ(A1:C1) не тронут → ${v}`);
// формула из файла/движка не меняется: setUserInput напрямую (как при открытии) оставляет «:»
await page.evaluate(() => { const m = window.__ens.model(); m.setUserInput(0, 6, 5, '=A1:B1'); });
v = await read(6, 5); ok(v[0] === '=A1:B1', 'формулы без ввода пользователем не меняются');
// 2б. Формула пользователя: диапазон между результатами ИНДЕКС считается (среднее по пяти ячейкам), а не превращается в деление.
await typeInto('F1', "=СРЗНАЧ(ИНДЕКС(A1:A9;1):ИНДЕКС(A1:A9;3))"); v = await read(1, 6);
ok(v[0] === '=СРЗНАЧ(ИНДЕКС(A1:A9;1):ИНДЕКС(A1:A9;3))' && v[1] === '10', `ввод диапазона из ИНДЕКС: формула не изменена, значение считается → ${v}`);
// 3. Параметр включён: =A1:B1 при вводе — деление.
await page.evaluate(() => localStorage.setItem('ens-table.colonDividesCells', '1'));
await typeInto('E7', '=A1:B1'); v = await read(7, 5);
ok(v[0] === '=A1/B1' && v[1] === '2,5', `с параметром: =A1:B1 → ${v}`);
await typeInto('E8', '=СУММ(A1:B1)'); v = await read(8, 5);
ok(v[0] === '=СУММ(A1:B1)' && v[1] === '14', `с параметром диапазон в функции цел → ${v}`);
await page.evaluate(() => localStorage.removeItem('ens-table.colonDividesCells'));
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `ПРОВАЛЕНО: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
