// SPDX-License-Identifier: AGPL-3.0-or-later
// Общий запуск проверки в каждом редакторе: vite, чистая страница, подсчёт результатов.
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apps = join(dirname(fileURLToPath(import.meta.url)), '../..');

export async function runEditors(basePort, check) {
  let pw;
  try { pw = createRequire(import.meta.url)('playwright'); }
  catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
  const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {});
  console.log(`Chromium ${browser.version()}`);
  let fails = 0, count = 0;
  const all = ['table', 'text', 'slides', 'pdf'];
  for (const app of process.argv.length > 2 ? process.argv.slice(2) : all) {
    const port = basePort + all.indexOf(app);
    const root = join(apps, app);
    const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'pipe' });
    await new Promise((res, rej) => {
      server.stdout.on('data', (d) => { if (String(d).includes('Local')) res(); });
      server.on('exit', () => rej(new Error('vite не запустился')));
      setTimeout(() => rej(new Error('vite: таймаут запуска')), 30000);
    });
    const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`  FAIL ${app}: ${what}`); } };
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    try {
      const p = await context.newPage();
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      const ready = async () => {
        await p.waitForSelector('#ribbon .group', { timeout: 60000 });
        await p.waitForTimeout(800);
        // Окна при запуске (заставка, «Что нового») мешают щелчкам.
        await p.evaluate(() => document.querySelectorAll('.splash, .overlay:not([hidden]), [class*="whatsnew"], [class*="whats-new"]').forEach((e) => e.remove()));
      };
      await p.goto(`http://127.0.0.1:${port}/`); await ready();
      await check({ app, p, ok, ready });
      ok(!errors.length, `ошибки страницы: ${errors.join('; ')}`);
    } catch (e) {
      ok(false, e.message.split('\n').slice(0, 6).join(' '));
    } finally {
      await context.close();
      server.kill();
    }
    console.log(`${app}: готово`);
  }
  await browser.close();
  console.log(`${count - fails} из ${count} проверок пройдено`);
  process.exit(fails ? 1 : 0);
}
