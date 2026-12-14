// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка каркаса ENS-Dialog в Chromium (Playwright): страница открывается, версия, заставка с ?splash=1,
// окно «задумчивость». ENS_CHROMIUM=путь — свой Chromium (например, 128 для РЕД ОС 7).
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let pw;
try { pw = createRequire(import.meta.url)('playwright'); }
catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
const PORT = 5179;
const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort'], { cwd: root, stdio: 'pipe' });
await new Promise((res, rej) => {
  server.stdout.on('data', (d) => { if (String(d).includes('Local')) res(); });
  server.on('exit', () => rej(new Error('vite не запустился')));
  setTimeout(() => rej(new Error('vite: таймаут запуска')), 30000);
});
const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {});
if (process.env.ENS_CHROMIUM) console.log(`Chromium ${browser.version()}`);
let failed = 0;
const ok = (c, m) => { console.log(`${c ? 'OK  ' : 'FAIL'} ${m}`); if (!c) failed++; };
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const external = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (!['localhost', '127.0.0.1'].includes(u.hostname) && u.protocol.startsWith('http')) external.push(r.url()); });
  await page.goto(`http://localhost:${PORT}/`);
  ok((await page.textContent('#ver')) === '0.0.1', 'версия 0.0.1 на странице');
  ok(errors.length === 0, `без ошибок страницы ${errors.join('; ')}`);
  // Беседы из писем (на тестовом наборе)
  const info = await page.evaluate(() => window.__dialog.convs.map((c) => ({ n: c.mails.length, bySubject: c.bySubject, subject: c.subject, parents: Object.fromEntries(c.parent) })));
  ok(info.length === 4, `4 беседы из тестового набора (получено ${info.length})`);
  const rep = info.find((c) => c.subject === 'Отчёт за ноябрь');
  ok(rep && rep.n === 5, 'в беседе «Отчёт» 5 писем: повтор по Message-ID убран, письмо без заголовков склеено по теме');
  ok(rep && rep.bySubject === true, 'беседа помечена: часть связана по теме');
  ok(rep && rep.parents['m1@ens.test'] === 'b1@example.test' && rep.parents['c1@example.test'] === 'a1@example.test', 'родители по In-Reply-To (ветка: два ответа на одно письмо)');
  ok(info.some((c) => c.subject === 'Fwd: Отчёт за ноябрь' && c.n === 1), '«Fwd:» не склеивается с исходной беседой');
  ok((await page.locator('.dlg-row').count()) === 4, 'в списке 4 строки бесед');
  ok((await page.locator('.dlg-msg.mine').count()) === 1, 'свои письма выделены (справа, «Вы»)');
  ok((await page.locator('.dlg-msg.mine .dlg-msg-head b').textContent()) === 'Вы', 'у своего письма подпись «Вы»');
  ok((await page.locator('.dlg-reply').count()) >= 3, 'у писем ветки есть «в ответ на»');
  ok((await page.locator('details.dlg-quote').count()) >= 1, 'цитаты свёрнуты, текст не потерян');
  // Безопасная отрисовка HTML
  await page.locator('.dlg-row', { hasText: 'Договор поставки' }).click();
  await page.locator('.dlg-asmail').first().click();
  await page.waitForSelector('.dlg-card:not([hidden])');
  const fr = await page.evaluate(() => { const f = document.querySelector('.dlg-frame'); return { sb: f.getAttribute('sandbox'), doc: f.srcdoc, info: document.querySelector('.dlg-card-info').textContent }; });
  ok(fr.sb === '', 'iframe письма с пустым sandbox (без скриптов и своего источника)');
  ok(fr.doc.includes("default-src 'none'") && fr.doc.includes('img-src data:'), 'в документе письма CSP без сети');
  ok(!/<script|onclick|javascript:|tracker\.example/i.test(fr.doc), 'скрипт, обработчик, javascript-ссылка и внешняя картинка удалены');
  ok(/Заблокировано/.test(fr.info), `показан счётчик заблокированного (${fr.info})`);
  await page.waitForTimeout(500);
  ok((await page.title()) === 'ENS-Dialog', 'скрипт письма не выполнился (заголовок страницы не изменился)');
  ok(external.length === 0, `внешних запросов нет ${external.join(', ')}`);
  await page.keyboard.press('Escape');
  ok((await page.locator('.dlg-card:not([hidden])').count()) === 0, 'Esc закрывает карточку');
  // Карточки и док: показываются не больше трёх
  await page.evaluate(() => { const ms = window.__dialog.convs.flatMap((c) => c.mails).slice(0, 5); ms.forEach((m) => window.__dialog.view.openCard(m)); });
  ok((await page.locator('.dlg-card:not([hidden])').count()) === 3, 'из пяти открытых писем плавают три карточки');
  ok((await page.locator('.dlg-chip').count()) === 5, 'в доке пять чипов');
  await page.locator('.dlg-chip:not(.on)').first().click();
  ok((await page.locator('.dlg-card:not([hidden])').count()) === 3, 'чип разворачивает карточку (остаётся три)');
  await page.click('#think');
  await page.waitForSelector('.ens-busy .ens-logo', { timeout: 3000 });
  ok(true, 'окно «задумчивость» с логотипом открывается');
  await page.click('.ens-busy [data-f="cancel"]');
  await page.waitForSelector('.ens-busy', { state: 'detached', timeout: 3000 });
  ok(true, 'окно «задумчивость» закрывается по «Отмена»');
  const splash = await browser.newPage();
  await splash.goto(`http://localhost:${PORT}/?splash=1`);
  await splash.waitForSelector('.ens-splash .ens-logo', { timeout: 3000 });
  ok(true, 'заставка с логотипом ENS-Dialog показывается (?splash=1)');
  await splash.waitForFunction(() => window.__ensSplashDone === true, null, { timeout: 8000 });
  ok(true, 'после заставки выставлен __ensSplashDone');
} finally {
  await browser.close();
  server.kill();
}
if (failed) { console.log(`Провалено: ${failed}`); process.exit(1); }
console.log('Все проверки ENS-Dialog пройдены');
