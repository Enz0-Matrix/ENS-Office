// SPDX-License-Identifier: AGPL-3.0-or-later
// Стрелки при вводе формулы, как в Excel: в строке формул и в режиме «правка» (F2) ходят по тексту;
// в режиме «ввод» (формулу набирают в ячейке) выбирают ячейки; мышь выбирает ячейки всегда.
// Запуск: npx vite --port 5173; node tests/formula-arrows.mjs
import { chromium } from 'playwright';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(process.env.ENS_URL ?? 'http://localhost:5173/');
await page.waitForFunction(() => window.__ens?.grid);
await page.waitForTimeout(800);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const bar = page.locator('#formula');
const state = () => page.evaluate(() => { const f = document.getElementById('formula'); return { value: f.value, caret: f.selectionStart }; });
const press = async (...keys) => { for (const k of keys) await page.keyboard.press(k); await page.waitForTimeout(80); };
const at = async (row, column) => { await page.evaluate(([r, c]) => window.__ens.grid.select(r, c), [row, column]); await page.waitForTimeout(100); };
const clickCell = async (row, column, options) => {
  const p = await page.evaluate(([r, c]) => { const g = window.__ens.grid, b = g.cellRect(r, c), o = g.scroller.getBoundingClientRect(); return { x: o.left + b.x + b.w / 2, y: o.top + b.y + b.h / 2 }; }, [row, column]);
  await page.mouse.click(p.x, p.y, options);
  await page.waitForTimeout(100);
};

// Строка формул.
await at(3, 3);
await bar.click();
await page.keyboard.type('=A1+');
await press('ArrowLeft', 'ArrowLeft', 'ArrowLeft');
let s = await state();
ok(s.value === '=A1+' && s.caret === 1, `строка формул: стрелки влево двигают курсор (${s.value}, ${s.caret})`);
await press('ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'ArrowDown');
s = await state();
ok(s.value === '=A1+' && s.caret === 4, `строка формул: после нескольких нажатий ссылки не появляются (${s.value})`);
await clickCell(1, 2);
s = await state();
ok(s.value === '=A1+B1', `строка формул: щелчок мышью вставляет ссылку (${s.value})`);
await press('ArrowLeft');
s = await state();
ok(s.value === '=A1+B1' && s.caret === 5, `после щелчка стрелка снова двигает курсор (${s.value}, ${s.caret})`);
await press('End', 'Shift+Digit8');
await press('F2', 'ArrowUp');
s = await state();
ok(s.value === '=A1+B1*C2', `F2 в строке формул включает выбор стрелками (${s.value})`);
await press('Escape');

// Набор прямо в ячейке — режим «ввод».
await at(3, 3);
await page.keyboard.type('=');
await press('ArrowLeft');
s = await state();
ok(s.value === '=B3', `набор в ячейке: стрелка выбирает ячейку (${s.value})`);
await press('F2', 'ArrowLeft', 'ArrowLeft');
s = await state();
ok(s.value === '=B3', `F2 переключает на ход по тексту (${s.value})`);
await press('Escape');

// Из ячейки щёлкнули в строку формул.
await at(3, 3);
await page.keyboard.type('=1+');
await bar.click();
await press('End', 'ArrowLeft');
s = await state();
ok(s.value === '=1+' && s.caret === 2, `щелчок в строку формул переводит в «правку» (${s.value}, ${s.caret})`);
await press('Escape');

// Правка готовой формулы по F2.
await page.evaluate(() => window.__ens.model().setUserInput(0, 5, 1, '=1+2'));
await at(5, 1);
await press('F2', 'ArrowLeft', 'ArrowLeft');
s = await state();
ok(s.value === '=1+2', `F2 на ячейке с формулой: стрелки по тексту (${s.value})`);
await press('Escape');

ok(!errors.length, `без ошибок страницы${errors.length ? ': ' + errors.join('; ') : ''}`);
await browser.close();
process.exit(fails ? 1 : 0);
