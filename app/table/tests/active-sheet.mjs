// SPDX-License-Identifier: AGPL-3.0-or-later
// Файл открывается на листе, активном при сохранении; скрытый не показывается. Запуск: npx vite --port 5173; node tests/active-sheet.mjs
import { chromium } from 'playwright';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_ = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
await page.goto(URL_);
await page.waitForFunction(() => window.__ens?.grid);
await page.waitForTimeout(1000);
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const dir = mkdtempSync(join(tmpdir(), 'ens-active-'));

/** Книга из трёх листов: активный `active`, скрытые `hidden`. */
async function make(file, active, hidden = []) {
  const bytes = await page.evaluate(([active, hidden]) => {
    const m = window.__ens.model();
    while (m.getWorksheetsProperties().length < 3) m.newSheet();
    for (let i = 0; i < 3; i++) m.unhideSheet(i);
    m.setSelectedSheet(active);
    hidden.forEach((i) => m.hideSheet(i));
    m.setSelectedSheet(active);
    return Array.from(m.toXlsx());
  }, [active, hidden]);
  writeFileSync(join(dir, file), Buffer.from(bytes));
}
async function opened(file) {
  await page.setInputFiles('#file-input', join(dir, file));
  await page.waitForFunction((n) => document.title.startsWith(n), file.replace('.xlsx', ''), { timeout: 30000 });
  await page.waitForTimeout(500);
  return page.evaluate(() => {
    const m = window.__ens.model();
    const i = window.__ens.grid.sheet;
    return { sheet: i, state: m.getWorksheetsProperties()[i].state, selected: m.getSelectedSheet(), saved: Array.from(m.toXlsx()) };
  });
}

await make('third.xlsx', 2);
await make('second.xlsx', 1);
await make('hidden-first.xlsx', 2, [0]);
await make('active-hidden.xlsx', 1, [0, 1]);
let r = await opened('third.xlsx');
ok(r.sheet === 2, `активный третий: ${r.sheet}`);
// Переключили вкладку и сохранили: откроется на ней.
await page.locator('.sheet-tab').nth(1).click();
writeFileSync(join(dir, 'switched.xlsx'), Buffer.from(await page.evaluate(() => Array.from(window.__ens.model().toXlsx()))));
r = await opened('second.xlsx');
ok(r.sheet === 1, `активный второй: ${r.sheet}`);
r = await opened('switched.xlsx');
ok(r.sheet === 1, `после переключения и сохранения: ${r.sheet}`);
r = await opened('hidden-first.xlsx');
ok(r.sheet === 2 && r.state === 'visible', `первый скрыт, активный третий: ${r.sheet}`);
r = await opened('active-hidden.xlsx');
ok(r.sheet === 2 && r.state === 'visible', `активный скрыт: первый видимый ${r.sheet} ${r.state}`);
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
