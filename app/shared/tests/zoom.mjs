// SPDX-License-Identifier: AGPL-3.0-or-later
// Ctrl+колесо и Ctrl+плюс, минус, 0 во всех редакторах: меняется масштаб документа, окно браузера не масштабируется.
// Запуск из корня репозитория, после npm ci в app/{table,text,slides,pdf,dialog} (для Table ещё npm run engine):
//   node app/shared/tests/zoom.mjs [table text slides pdf dialog]
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apps = join(dirname(fileURLToPath(import.meta.url)), '../..');
let pw;
try { pw = createRequire(import.meta.url)('playwright'); }
catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {});
console.log(`Chromium ${browser.version()}`);
const all = ['table', 'text', 'slides', 'pdf', 'dialog'];
let fails = 0, count = 0;
for (const app of process.argv.length > 2 ? process.argv.slice(2) : all) {
  const port = 5341 + all.indexOf(app);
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
    await p.goto(`http://127.0.0.1:${port}/`);
    await p.waitForSelector(app === 'dialog' ? '#prefs' : '#ribbon .group', { timeout: 90000 });
    await p.waitForTimeout(1000);
    await p.evaluate(() => {
      document.querySelectorAll('.splash, .ens-splash, .overlay:not([hidden]), [class*="whats-new"]').forEach((e) => e.remove());
      // Отменил ли кто-нибудь действие браузера (проверяем после всех обработчиков).
      window.__left = 0;
      for (const type of ['wheel', 'keydown']) window.addEventListener(type, (e) => { if (e.ctrlKey && e.code !== 'ControlLeft') setTimeout(() => { if (!e.defaultPrevented) window.__left++; }); });
    });
    if (app === 'pdf') { await p.setInputFiles('#file-input', join(root, 'tests/fixtures/tekst.pdf')); await p.waitForTimeout(1500); }
    const zoom = () => p.evaluate((a) => (a === 'dialog' ? Math.round(Number(getComputedStyle(document.documentElement).getPropertyValue('--dlg-zoom') || 1) * 100) : parseInt(document.getElementById('zoom-val').textContent, 10)), app);
    const ratio = () => p.evaluate(() => [window.devicePixelRatio, window.innerWidth]);
    const before = await ratio();
    const wheel = async (x, y, dy) => { await p.mouse.move(x, y); await p.keyboard.down('Control'); await p.mouse.wheel(0, dy); await p.keyboard.up('Control'); await p.waitForTimeout(300); };
    // Над документом и над лентой (или верхней строкой).
    for (const [where, x, y] of [['документ', 640, 500], ['лента', 640, 90]]) {
      const a = await zoom();
      await wheel(x, y, -100);
      const b = await zoom();
      ok(b > a, `${where}: колесо вверх увеличивает (${a} → ${b})`);
      await wheel(x, y, 100);
      const c = await zoom();
      ok(c < b, `${where}: колесо вниз уменьшает (${b} → ${c})`);
    }
    const key = async (k) => { await p.keyboard.press(k); await p.waitForTimeout(300); return zoom(); };
    // Ctrl+= в Text — подстрочный знак, как в Word: там проверяем цифровую клавиатуру, как и везде.
    const s = await zoom();
    const up = await key('Control+NumpadAdd');
    ok(up > s, `Ctrl+плюс увеличивает (${s} → ${up})`);
    const down = await key('Control+NumpadSubtract');
    ok(down < up, `Ctrl+минус уменьшает (${up} → ${down})`);
    await key('Control+NumpadAdd');
    const reset = await key('Control+Digit0');
    ok(app === 'slides' || app === 'pdf' ? reset > 0 : reset === 100, `Ctrl+0 возвращает обычный масштаб (${reset})`);
    ok(await p.evaluate(() => window.__left) === 0, 'браузеру не досталось ни одного сочетания масштаба');
    ok(String(await ratio()) === String(before), 'масштаб окна не изменился');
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
