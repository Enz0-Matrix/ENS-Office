// SPDX-License-Identifier: AGPL-3.0-or-later
// Вкладка «Формулы»: стрелки влияющих и зависимых ячеек, «Вычислить формулу».
// Запуск: npx vite --port 5173; node tests/trace-evaluate.mjs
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
const run = async (id) => { await page.evaluate((id) => window.__ens.run(id), id); await page.waitForTimeout(200); };
const select = (r, c) => page.evaluate(([r, c]) => window.__ens.grid.select(r, c), [r, c]);
/** Сколько стрелок рисуется: точки в начале каждой стрелки. */
const arrows = () => page.evaluate(() => new Promise((done) => {
  const g = window.__ens.grid, draw = g.drawOverlay;
  g.drawOverlay = (ctx, rect) => {
    let n = 0;
    const arc = ctx.arc.bind(ctx);
    ctx.arc = (...a) => { n++; arc(...a); };
    draw(ctx, rect);
    delete ctx.arc;
    g.drawOverlay = draw;
    done(n);
  };
  g.render();
}));
const toast = () => page.locator('#toast').innerText();

await page.evaluate(() => {
  const m = window.__ens.model();
  m.setUserInput(0, 1, 1, '3');
  m.setUserInput(0, 2, 1, '4');
  m.setUserInput(0, 1, 2, '=СУММ(A1:A2)');
  m.setUserInput(0, 1, 3, '=ЕСЛИ(B1>5;(B1+1)*2;1/0)');
  window.__ens.grid.render();
});

await select(1, 3);
await run('audit.precedents');
ok(await arrows() === 1, 'влияющие: первый уровень — одна стрелка');
await run('audit.precedents');
ok(await arrows() === 2, 'второе нажатие — следующий уровень');
await run('audit.precedents');
ok((await toast()).includes('уже показаны'), 'дальше раскрывать нечего');
await page.screenshot({ path: process.env.ENS_SHOT ?? '/dev/null', type: 'png' }).catch(() => {});
await run('audit.removeArrows');
ok(await arrows() === 0, 'убрать стрелки');

await select(1, 1);
await run('audit.dependents');
ok(await arrows() === 1, 'зависимые: A1 → B1');
await run('audit.dependents');
ok(await arrows() === 2, 'зависимые: следующий уровень C1');
await page.evaluate(() => { window.__ens.model().setUserInput(0, 1, 3, '5'); });
ok(await arrows() === 1, 'формулу заменили значением — стрелка пропала');
await page.evaluate(() => { window.__ens.model().undo(); });
await run('audit.removeArrows');

await select(1, 2);
await run('nav.dependents');
ok(await page.evaluate(() => window.__ens.grid.sel.column) === 3, 'переход к зависимой ячейке');

await select(1, 3);
await run('audit.evaluate');
const box = page.locator('#recovery [data-f="formula"]');
const part = () => box.locator('u').innerText();
const next = () => page.locator('#recovery [data-act="step"]').click();
const seen = [];
for (let i = 0; i < 10 && await box.locator('u').count(); i++) { seen.push(await part()); await next(); }
ok(JSON.stringify(seen) === JSON.stringify(['B1', '7>5', 'B1', '7+1', '8*2', 'ЕСЛИ(ИСТИНА;16;1/0)']), `шаги: ${seen.join(' | ')}`);
ok(await box.innerText() === '=16', 'итог');
ok(await page.locator('#recovery [data-act="step"]').isDisabled(), 'после итога «Вычислить» выключена');
await page.locator('#recovery [data-act="restart"]').click();
ok(await part() === 'B1', '«Сначала»');
await page.keyboard.press('Escape');
ok(await page.locator('#recovery').isHidden(), 'Esc закрывает окно');

await select(5, 5);
await run('audit.evaluate');
ok((await toast()).includes('нет формулы'), 'пустая ячейка — подсказка');

await page.evaluate(() => {
  const m = window.__ens.model();
  m.newSheet();
  m.renameSheet(1, 'Лист2');
  m.setUserInput(1, 1, 1, '10');
  m.setUserInput(0, 8, 1, '=Лист2!A1*2');
});
await select(8, 1);
await run('audit.precedents');
ok(await arrows() === 1 && (await toast()).includes('другими листами'), 'ссылка на другой лист: пунктирная стрелка');
await run('audit.removeArrows');

await page.getByRole('tab', { name: 'Формулы' }).click().catch(() => page.getByText('Формулы', { exact: true }).first().click());
ok(await page.getByText('Вычислить формулу').first().isVisible(), 'кнопки на ленте');
ok(!errors.length, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
