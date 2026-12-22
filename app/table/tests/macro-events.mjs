// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039, этап 2.5: события Workbook_Open, Worksheet_Change, Workbook_SheetChange.
// Запуск: npm run engine, npx vite --port 5173; node tests/macro-events.mjs
import { chromium } from 'playwright';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const samples = fileURLToPath(new globalThis.URL('./macros/samples.xlsm', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'ens-'));
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1400, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
await page.waitForFunction(() => !document.querySelector('.ens-splash'), null, { timeout: 8000 }).catch(() => {});
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const value = (r, c) => page.evaluate(([r, c]) => window.__ens.model().getFormattedCellValue(0, r, c), [r, c]);

const f = join(tmp, 'samples.xlsm');
copyFileSync(samples, f);
await page.setInputFiles('#file-input', f);
await page.waitForFunction(() => document.title.includes('samples'), null, { timeout: 60000 }).catch(() => {});
await page.waitForSelector('#macro-bar-enable');
// В образце нет модулей книги и листа: подставляем проект с событиями.
await page.evaluate(() => {
  const m = window.__ens.model();
  const book = 'Private Sub Workbook_Open()\n  Range("H1").Value = "открыто"\nEnd Sub\nPrivate Sub Workbook_SheetChange(ByVal Sh As Object, ByVal Target As Range)\n  If Target.Column = 1 Then Sh.Range("F1").Value = Sh.Name & "!" & Target.Address\nEnd Sub';
  const sheet = 'Private Sub Worksheet_Change(ByVal Target As Range)\n  If Not Intersect(Target, Me.Range("A1:A100")) Is Nothing Then\n    Target.Offset(0, 1).Value = "изменено " & Target.Address\n    Me.Range("E1").Value = Me.Range("E1").Value + 1\n  End If\nEnd Sub';
  m.hasMacros = () => true;
  m.vbaModules = () => [{ name: 'ThisWorkbook', kind: 'document', source: book }, { name: 'Лист1', kind: 'document', source: sheet }];
  m.sheetCodeNames = () => ['Лист1'];
});
const type = async (r, c, text) => {
  await page.evaluate(([r, c]) => { window.__ens.grid.select(r, c); }, [r, c]);
  await page.locator('#cell-editor').focus();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(700);
};
await type(3, 1, 'x');
ok(await value(3, 2) === '' && await value(1, 8) === '', 'без согласия события не срабатывают');
await page.click('#macro-bar-enable');
await page.waitForTimeout(800);
ok(await value(1, 8) === 'открыто', `Workbook_Open после включения: ${await value(1, 8)}`);
await type(2, 1, 'abc');
ok(await value(2, 2) === 'изменено $A$2', `Worksheet_Change: ${await value(2, 2)}`);
ok(await value(1, 5) === '1', `событие не вызывает само себя: ${await value(1, 5)}`);
ok(await value(1, 6) === 'Данные!$A$2', `Workbook_SheetChange: ${await value(1, 6)}`);
await page.keyboard.press('Control+z');
await page.waitForTimeout(500);
ok(await value(2, 1) === '' && await value(2, 2) === '' && await value(1, 5) === '', `один Ctrl+Z отменяет правку и действия события: «${await value(2, 1)}» «${await value(2, 2)}»`);
await type(2, 3, 'мимо');
ok(await value(2, 4) === '' && await value(1, 5) === '', 'правка вне диапазона: обработчик ничего не делает');
ok(!(await page.locator('#macro-run').count()), 'окно выполнения не остаётся');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
console.log(`${count - fails} из ${count}`);
await browser.close();
process.exit(fails ? 1 : 0);
