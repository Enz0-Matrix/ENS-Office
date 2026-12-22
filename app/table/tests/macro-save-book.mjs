// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-039: «Сохранить в книгу» для записанного макроса. Запуск: npm run engine, npx vite --port 5173; node tests/macro-save-book.mjs
import { chromium } from 'playwright';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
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
const record = async (name) => {
  await page.locator('#tabs >> text=Разработчик').click();
  await page.locator('#ribbon >> text=Запись макроса').first().click();
  await page.fill('#macro-record-name', name);
  await page.click('#macro-record-ok');
  await page.evaluate(() => window.__ens.model().setUserInput(0, 1, 1, '5'));
  await page.click('#macro-record-stop');
  await page.locator('#ribbon >> text=Макросы').first().click();
  await page.waitForSelector('.macro-viewer');
  await page.selectOption('#macro-pick', { label: await page.locator('#macro-pick option', { hasText: name }).first().textContent() });
};

// Новая книга: проекта VBA нет, добавить нельзя, есть .bas.
await record('Первый');
ok(await page.locator('#macro-save-book').isDisabled(), 'книга без проекта: «Сохранить в книгу» недоступно');
ok(/скачайте \.bas/.test(await page.textContent('.macro-viewer .macro-run-hint')), 'объяснено почему');
await page.click('#macro-viewer-close');

const f = join(tmp, 'samples.xlsm');
copyFileSync(samples, f);
const original = readFileSync(f);
await page.setInputFiles('#file-input', f);
await page.waitForFunction(() => document.title.includes('samples'), null, { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(1000);
await record('Второй');
const before = await page.evaluate(() => window.__ens.model().vbaModules().length);
await page.click('#macro-save-book');
await page.waitForTimeout(500);
ok(await page.evaluate(() => window.__ens.model().vbaModules().length) === before + 1, 'модуль добавлен в проект книги');
ok(/добавлен в книгу/.test(await page.textContent('#toast')), 'сообщение с напоминанием сохранить');
ok(await page.evaluate(() => document.title.includes('*') || document.getElementById('doc-title')?.textContent?.includes('*') || document.body.textContent.includes('samples *')), 'книга помечена несохранённой');
const bytes = await page.evaluate(() => Array.from(window.__ens.model().toXlsx()));
ok(await page.evaluate((b) => window.__ens.model().hasMacros(), bytes), 'макросы на месте');
ok(Buffer.compare(readFileSync(f), original) === 0, 'исходный файл не изменён');
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
console.log(`${count - fails} из ${count}`);
await browser.close();
process.exit(fails ? 1 : 0);
