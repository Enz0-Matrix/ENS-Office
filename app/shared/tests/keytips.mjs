// SPDX-License-Identifier: AGPL-3.0-or-later
// Alt-подсказки ленты во всех редакторах. Запуск из корня репозитория, после npm ci в app/table, app/text,
// app/slides, app/pdf (для Table ещё npm run engine): node app/shared/tests/keytips.mjs [table text slides pdf]
// ENS_CHROMIUM задаёт браузер, SHOTS=папка сохраняет снимки.
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignKeys } from '../src/keytips.ts';

const apps = join(dirname(fileURLToPath(import.meta.url)), '../..');
let pw;
try { pw = createRequire(import.meta.url)('playwright'); }
catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
const PORTS = { table: 5291, text: 5292, slides: 5293, pdf: 5294 };
let fails = 0, count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`  FAIL ${what}`); } };

const codes = assignKeys([{ label: 'Главная', fixed: 'Я' }, { label: 'Жирный' }, { label: 'Жёлтый' }, { label: 'Ясно' }, { label: '' }, { label: 'Ж' }]);
ok(codes.every((c, i) => c && codes.every((d, j) => i === j || !d.startsWith(c))), `коды не начинают друг друга: ${codes}`);

const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
console.log(`Chromium ${browser.version()}`);
for (const app of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(PORTS)) {
  const root = join(apps, app);
  const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORTS[app]), '--strictPort', '--host', '127.0.0.1'], { cwd: root, stdio: 'pipe' });
  await new Promise((res, rej) => {
    server.stdout.on('data', (d) => { if (String(d).includes('Local')) res(); });
    server.on('exit', () => rej(new Error('vite не запустился')));
    setTimeout(() => rej(new Error('vite: таймаут запуска')), 30000);
  });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false })));
  await page.goto(`http://127.0.0.1:${PORTS[app]}/`);
  await page.waitForSelector('button.tab.file');
  await page.waitForFunction(() => !document.querySelector('.ens-splash'), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(1000);
  await page.keyboard.press('Escape');
  const tips = () => page.locator('.keytip:visible').allTextContents();
  const active = () => page.locator('button.tab.active').textContent();

  await page.keyboard.press('Alt');
  const top = await tips();
  ok(top.includes('Ф') && top.includes('Я') && top.includes('С'), `${app}: Alt показывает буквы вкладок: ${top}`);
  await page.keyboard.press('KeyC'); // та же клавиша, что «С»: раскладка не важна
  ok(await active() === 'Вставка', `${app}: буква открывает вкладку`);
  const commands = await tips();
  ok(commands.length > 0 && commands.every((c, i) => commands.every((d, j) => i === j || !d.startsWith(c))), `${app}: буквы команд без повторов: ${commands}`);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `keytips-${app}.png`), clip: { x: 0, y: 0, width: 1280, height: 220 } });
  await page.keyboard.press('Escape');
  ok((await tips()).includes('Я'), `${app}: Esc — назад к вкладкам`);
  await page.keyboard.press('Escape');
  ok(!(await tips()).length, `${app}: второй Esc убирает подсказки`);
  await page.keyboard.press('Alt+Shift');
  ok(!(await tips()).length, `${app}: Alt с другой клавишей подсказок не вызывает`);
  await page.keyboard.press('F10');
  ok((await tips()).length > 0, `${app}: F10`);
  await page.mouse.click(640, 500);
  ok(!(await tips()).length, `${app}: щелчок убирает подсказки`);
  await page.keyboard.press('Alt');
  await page.keyboard.press('KeyA'); // «Ф» — Файл
  await page.waitForTimeout(300);
  ok(!(await tips()).length, `${app}: «Файл» открывается, подсказки убраны`);
  await page.keyboard.press('Alt');
  ok(!(await tips()).length, `${app}: поверх меню «Файл» подсказок нет`);
  ok(!errors.length, `${app}: ошибки страницы: ${errors.join('; ')}`);
  await page.context().close();
  server.kill();
  console.log(`${app}: проверен`);
}
await browser.close();
console.log(`${count - fails} из ${count}`);
process.exit(fails ? 1 : 0);
