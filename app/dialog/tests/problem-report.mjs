// SPDX-License-Identifier: AGPL-3.0-or-later
// ADR-041, «Что-то не так»: кнопка в заголовке, запись, пометка, файл без текста пользователя.
// Запуск: npx vite --port PORT; ENS_URL=http://localhost:PORT/ node tests/problem-report.mjs
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
let pw;
try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }

const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 }, acceptDownloads: true })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(process.env.ENS_URL ?? 'http://localhost:5173/');
await page.waitForSelector('.ens-report-button');
await page.waitForTimeout(3000);
for (const t of ['Понятно', 'Закрыть']) await page.click(`.overlay button:has-text("${t}")`, { timeout: 400 }).catch(() => {});
let fails = 0;
let count = 0;
const ok = (cond, what) => { count++; console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

await page.click('.ens-report-button');
ok(await page.locator('.ens-report-bar').count() === 1, 'запись включена');
await page.mouse.click(400, 400);
await page.keyboard.type('Секрет');
await page.keyboard.press('Escape');
await page.evaluate(() => console.error('Нет связи с imap.firma.ru для ivan@firma.ru «Договор Петрова»'));
await page.click('.ens-report-bar button:has-text("Отметить проблему")');
await page.fill('.ens-report-panel textarea >> nth=1', 'проверка пометки');
await page.click('.ens-report-panel button:has-text("Добавить пометку")');
await page.click('.ens-report-bar button:has-text("Готово")');
const download = page.waitForEvent('download');
await page.click('.ens-report-preview button:has-text("Сохранить файл")');
const file = readFileSync(await (await download).path(), 'utf8');
const r = JSON.parse(file);
ok(r.format === 'ens-office-problem/1' && r.app.version && r.marks[0]?.actual === 'проверка пометки', 'отчёт с пометкой');
ok(r.steps.some((s) => s.kind === 'click') && r.steps.some((s) => s.kind === 'error'), 'нажатие и ошибка записаны');
ok(!/Секрет"|imap\.firma|ivan@|Петров/.test(file), 'текста, адресов и имён нет');
ok(r.marks[0].layout.elements.length > 5, `расположение: ${r.marks[0].layout.elements.length}`);
console.log('замечания расположения:', r.marks[0].layout.problems.slice(0, 8));
if (process.env.ENS_SHOT) { await page.click('.ens-report-preview button:has-text("Закрыть")'); await page.screenshot({ path: process.env.ENS_SHOT }); }
ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
console.log(`${count - fails} из ${count}`);
await browser.close();
process.exit(fails ? 1 : 0);
