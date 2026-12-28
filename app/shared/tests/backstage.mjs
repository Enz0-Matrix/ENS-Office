// SPDX-License-Identifier: AGPL-3.0-or-later
// Общее меню «Файл» (ADR-047) во всех приложениях: свои пункты на месте, страницы открываются, «назад» и Esc.
// Запуск из корня репозитория, после npm ci в каждом app/* (для Table ещё npm run engine):
//   node app/shared/tests/backstage.mjs [table text slides pdf dialog]
// ENS_CHROMIUM задаёт браузер, SHOTS=папка сохраняет снимки.
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apps = join(dirname(fileURLToPath(import.meta.url)), '../..');
let pw;
try { pw = createRequire(import.meta.url)('playwright'); }
catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }

const EXPECTED = {
  table: 'Сведения,Создать,Открыть,Сохранить,Сохранить как,Сохранить лист в CSV,Печать,Закрыть,Параметры',
  text: 'Сведения,Создать,Открыть,Сохранить,Сохранить как,Печать,Закрыть,Параметры',
  slides: 'Сведения,Создать,Открыть,Сохранить,Сохранить как,Печать,Параметры',
  pdf: 'Сведения,Создать,Открыть,Сохранить копию,Листы в картинки,Печать,Параметры',
  dialog: 'Сведения,Создать,Открыть,Сохранить как,Печать,Импорт и архив,Учётные записи,Контакты,Параметры',
};
const PAGES = { table: ['info', 'new', 'open', 'print', 'options'], text: ['info', 'new', 'open', 'print', 'options'], slides: ['info', 'new', 'open', 'print', 'options'], pdf: ['info', 'new', 'open', 'print', 'options'], dialog: ['info', 'new', 'open', 'save', 'print', 'options'] };
const TITLES = { info: 'Сведения', new: 'Создать', open: 'Открыть', save: 'Сохранить как', print: 'Печать', options: 'Параметры' };

const browser = await pw.chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {});
console.log(`Chromium ${browser.version()}`);
let fails = 0, count = 0;
const all = Object.keys(EXPECTED);
for (const app of process.argv.length > 2 ? process.argv.slice(2) : all) {
  const root = join(apps, app);
  const port = 5341 + all.indexOf(app);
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
    await p.waitForSelector('#ribbon .group', { timeout: 60000 });
    await p.waitForTimeout(1500);
    await p.evaluate(() => document.querySelectorAll('.splash, .overlay:not([hidden]), [class*="whatsnew"], [class*="whats-new"]').forEach((e) => e.remove()));
    const open = () => p.locator('#tabs .tab.file').click();
    const menu = p.locator('.backstage');
    await open();
    ok(await menu.isVisible(), 'меню открылось');
    const nav = (await p.locator('.backstage .bs-nav button[data-go]:not(.bs-back)').allInnerTexts()).map((s) => s.trim()).join();
    ok(nav === EXPECTED[app], `пункты: ${nav}`);
    ok((await p.locator('.bs-about img.bs-logo').count()) === 1 && (await p.locator('.bs-about').innerText()).includes('AGPL'), 'сведения о программе');
    for (const id of PAGES[app]) {
      await p.locator(`.bs-nav button[data-go="${id}"]`).click();
      const title = await p.locator('.bs-body h1').textContent();
      ok(title === TITLES[id] && (await p.locator(`.bs-nav button[data-go="${id}"].active`).count()) === 1, `страница ${id}: ${title}`);
      ok((await p.locator('.bs-body *').count()) > 1, `страница ${id} не пустая`);
      if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${app}-${id}.png`) });
    }
    await p.keyboard.press('Escape');
    ok(!(await menu.isVisible()), 'Esc закрывает');
    await open();
    await p.locator('.bs-back').click();
    ok(!(await menu.isVisible()), '«Назад» закрывает');
    await open();
    for (let i = 0; i < 7; i++) await p.locator('.bs-logo').click({ timeout: 2000 }).catch(() => {});
    ok(!(await menu.isVisible()), 'семь щелчков по логотипу — экран авторов');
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
