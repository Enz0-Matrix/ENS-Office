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
  await page.goto(`http://localhost:${PORT}/`);
  ok((await page.textContent('#ver')) === '0.0.1', 'версия 0.0.1 на странице');
  ok(errors.length === 0, `без ошибок страницы ${errors.join('; ')}`);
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
