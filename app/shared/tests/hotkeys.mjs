// SPDX-License-Identifier: AGPL-3.0-or-later
// Окно «Горячие клавиши» во всех редакторах. Запуск из корня репозитория, после npm ci в app/table, app/text,
// app/slides, app/pdf (для Table ещё npm run engine): node app/shared/tests/hotkeys.mjs [table text slides pdf]
// ENS_CHROMIUM задаёт браузер, SHOTS=папка сохраняет снимки.
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apps = join(dirname(fileURLToPath(import.meta.url)), '../..');
let pw;
try { pw = createRequire(import.meta.url)('playwright'); }
catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
const PORTS = { table: 5291, text: 5292, slides: 5293, pdf: 5294 };
let fails = 0, count = 0;
const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`  FAIL ${what}`); } };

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
  const win = page.locator('.hotkeys-overlay');
  const open = async () => {
    await page.locator('button.tab.file').click({ button: 'right' });
    await page.locator('.ribbon-menu-item', { hasText: 'Горячие клавиши' }).click();
  };
  const row = (label) => win.locator('.hk-row').filter({ has: page.locator('span', { hasText: new RegExp(`^${label}…?$`) }) });
  const keys = (label) => row(label).locator('kbd').textContent();
  const change = async (label) => row(label).locator('[data-act="record"]').click();
  const note = () => win.locator('[data-f="note"]').textContent();
  const close = () => win.locator('[data-act="close"]').click();
  const RIBBON = 'Настроить ленту', KEYS = 'Горячие клавиши';

  await open();
  ok(await win.isVisible(), `${app}: окно открывается из меню ленты`);
  await change(RIBBON);
  await page.keyboard.press('KeyJ');
  ok((await note()).includes('Нужны Ctrl'), `${app}: буква без Ctrl не назначается`);
  await page.keyboard.press('Control+KeyC');
  ok((await note()).includes('занято системой'), `${app}: копирование занять нельзя`);
  await page.keyboard.press('Control+Alt+KeyJ');
  ok(await keys(RIBBON) === 'Ctrl+Alt+J', `${app}: сочетание назначено`);
  await close();
  await page.keyboard.press('Control+Alt+KeyJ');
  await page.waitForTimeout(300);
  ok(await page.getByText('Вид ленты').first().isVisible(), `${app}: новое сочетание выполняет команду`);

  await page.reload();
  await page.waitForSelector('button.tab.file');
  await page.waitForTimeout(1200);
  await page.keyboard.press('Escape');
  await open();
  ok(await keys(RIBBON) === 'Ctrl+Alt+J', `${app}: сохранилось после перезапуска`);
  await change(KEYS);
  await page.keyboard.press('Control+Alt+KeyJ');
  ok((await note()).includes('уже назначено'), `${app}: предупреждение о конфликте`);
  ok(await keys(RIBBON) === 'Ctrl+Alt+J', `${app}: без подтверждения не переназначено`);
  await page.keyboard.press('Control+Alt+KeyJ');
  ok(await keys(KEYS) === 'Ctrl+Alt+J' && await keys(RIBBON) === '—', `${app}: переназначено`);
  await win.locator('[data-act="reset"]').click();
  ok(await keys(KEYS) === '—', `${app}: сброс всех`);
  const load = async (text) => { await win.locator('[data-f="file"]').setInputFiles({ name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(text) }); await page.waitForTimeout(300); };
  await load(JSON.stringify({ app, keys: { 'view.ribbonCustomize': ['Ctrl+Alt+KeyU', 'KeyQ'] } }));
  ok(await keys(RIBBON) === 'Ctrl+Alt+U', `${app}: профиль загружен, недопустимое отброшено`);
  await load('{"app":"other","keys":{}}');
  ok((await note()).includes('другого редактора'), `${app}: чужой профиль не принимается`);
  const download = page.waitForEvent('download');
  await win.locator('[data-act="export"]').click();
  const got = (await download).suggestedFilename();
  ok(got === `ens-${app}-hotkeys.json`, `${app}: профиль сохраняется файлом: ${got}`);
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `hotkeys-${app}.png`) });
  await row(RIBBON).locator('[data-act="one"]').click();
  ok(await keys(RIBBON) === '—', `${app}: сброс одной команды`);
  await win.locator('[data-f="find"]').focus();
  await page.keyboard.press('Escape');
  ok(!(await win.count()), `${app}: Esc закрывает`);
  ok(!errors.length, `${app}: ошибки страницы: ${errors.join('; ')}`);
  await page.context().close();
  server.kill();
  console.log(`${app}: проверен`);
}
await browser.close();
console.log(`${count - fails} из ${count}`);
process.exit(fails ? 1 : 0);
