// SPDX-License-Identifier: AGPL-3.0-or-later
// Одна верхняя строка в окне РЕД ОС 7 (shared/src/appwindow.ts), через настоящего помощника. Браузер помощника
// подменён: адрес окна открывает Playwright; zenity подставной, по его вызовам видно вопрос о сохранении.
// Запуск из корня репозитория: в app/<редактор>/redos7 `cargo build`, в app/<редактор> `npm run build`, затем
//   node app/shared/tests/appwindow.mjs [table text slides pdf]
// ENS_CHROMIUM задаёт браузер, CARGO_TARGET_DIR общую папку сборки, SHOTS=папка сохраняет снимки.
import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apps = join(dirname(fileURLToPath(import.meta.url)), '../..');
let pw;
try { pw = createRequire(import.meta.url)('playwright'); }
catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
const browser = await pw.chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }, ...(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {}) });
console.log(`Chromium ${browser.version()}`);
let fails = 0, count = 0;

const APPS = {
  table: { name: 'ENS-Table', edit: async (p) => { await p.mouse.click(230, 500); await p.keyboard.type('1'); await p.keyboard.press('Enter'); } },
  text: { name: 'ENS-Text', edit: async (p) => { await p.click('.ProseMirror'); await p.keyboard.type('Проверка'); } },
  slides: { name: 'ENS-Slides', edit: async (p) => { await p.locator('#tabs .tab', { hasText: 'Главная' }).click(); await p.locator('#ribbon [data-command="slide.new"]').first().click(); } },
  pdf: { name: 'ENS-PDF', file: 'pdf/tests/fixtures/listy.pdf', edit: async (p) => { await p.click('.tab:has-text("Листы")'); await p.click('#ribbon button:has-text("Пустой лист")'); } },
};

for (const app of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(APPS)) {
  const cfg = APPS[app];
  const root = join(apps, app);
  const target = process.env.CARGO_TARGET_DIR ?? join(root, 'redos7', 'target');
  const helper = [join(target, 'debug', `ens-${app}-r7`), join(target, 'release', `ens-${app}-r7`)].find(existsSync);
  if (!helper || !existsSync(join(root, 'dist', 'index.html'))) { console.log(`${app}: пропущено, нет помощника или dist`); continue; }
  const ok = (cond, what) => { count++; if (!cond) { fails++; console.log(`  FAIL ${app}: ${what}`); } };
  const box = mkdtempSync(join(tmpdir(), `ens-${app}-`));
  const bin = join(box, 'bin'), docs = join(box, 'Документы');
  mkdirSync(bin); mkdirSync(docs);
  writeFileSync(join(bin, 'chromium'), '#!/bin/sh\nfor a in "$@"; do case "$a" in --app=*) echo "${a#--app=}" >> "$ENS_BOX/urls";; esac; done\nsleep 60\n');
  writeFileSync(join(bin, 'zenity'), '#!/bin/sh\necho "$@" >> "$ENS_BOX/asked"\ncat "$ENS_BOX/pick" 2>/dev/null\n');
  chmodSync(join(bin, 'chromium'), 0o755); chmodSync(join(bin, 'zenity'), 0o755);
  let file;
  if (cfg.file) { file = join(docs, 'лист.pdf'); copyFileSync(join(apps, cfg.file), file); }
  const env = { ...process.env, ENS_BOX: box, HOME: box, XDG_DATA_HOME: join(box, 'data'), ENS_UI_DIR: join(root, 'dist'), ENS_BROWSER: join(bin, 'chromium'), PATH: `${bin}:${process.env.PATH}`, LANG: 'C.UTF-8' };
  const server = spawn(helper, file ? [file] : [], { env, stdio: 'ignore' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  try {
    for (let i = 0; i < 100 && !existsSync(join(box, 'urls')); i++) await new Promise((r) => setTimeout(r, 100));
    const url = readFileSync(join(box, 'urls'), 'utf8').trim().split('\n')[0];
    const p = await context.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(url);
    await p.waitForSelector('#ribbon .group', { timeout: 60000 });
    await p.waitForTimeout(2500);
    await p.evaluate(() => document.querySelectorAll('.splash, #ens-early, .overlay:not([hidden]), [class*="whatsnew"], [class*="whats-new"]').forEach((e) => e.remove()));

    ok(!(await p.locator('header.titlebar').isVisible()), 'вторая шапка скрыта');
    const top = async (s) => { const b = await p.locator(s).first().boundingBox(); return b ? b.y + b.height / 2 : -999; };
    const file0 = await top('#tabs .tab.file');
    ok(file0 < 40, `первая строка окна это вкладки (середина на ${Math.round(file0)} px)`);
    for (const s of ['#tabs .quick-access', '#tabs .search', '#tabs .ens-report-button']) {
      ok(await p.locator(s).isVisible(), `на месте: ${s}`);
      ok(Math.abs((await top(s)) - file0) < 14, `в той же строке: ${s}`);
    }
    ok(await p.locator('#tabs .quick-access > button:visible').count() >= 3, 'кнопки быстрого доступа');
    const color = await p.locator('#tabs .quick-access .qa:not(:disabled)').first().evaluate((e) => getComputedStyle(e).color);
    ok(color !== 'rgb(255, 255, 255)', `значки видны на светлой строке: ${color}`);
    const title = await p.title();
    ok(title.includes(cfg.name) && title.split('—')[0].trim().length > 1, `имя документа в заголовке окна: ${title}`);

    // Поиск команд работает и на новом месте; правый щелчок по нему не открывает меню ленты.
    await p.locator('#tabs .search input').click({ button: 'right' });
    ok(!(await p.locator('.ribbon-menu').count()), 'у поля поиска своё меню, не меню ленты');
    await p.keyboard.press('Escape');
    await p.locator('#tabs .quick-access [data-qa="file.save"]').click({ button: 'right' });
    ok(await p.locator('.ribbon-menu').count() === 1, 'меню панели быстрого доступа одно');
    await p.keyboard.press('Escape');

    // Узкое окно (наименьшая ширина программы): строка переносится, но ничего не пропадает за краем.
    await p.setViewportSize({ width: 640, height: 700 });
    await p.waitForTimeout(300);
    for (const s of ['#tabs .tab.file', '#tabs .quick-access', '#tabs .search', '#tabs .ens-report-button', '#tabs .tab:has-text("Вид")']) {
      const b = await p.locator(s).first().boundingBox();
      ok(!!b && b.width > 0 && b.x >= 0 && b.x + b.width <= 641, `в узком окне: ${s} ${b ? Math.round(b.x + b.width) : 'нет'}`);
    }
    if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${app}-narrow.png`) });
    await p.setViewportSize({ width: 1280, height: 860 });
    // Тёмная тема: значки и поиск читаются на строке вкладок.
    await p.evaluate(() => { const k = 'ens-table.settings'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? '{}'), theme: 'dark' })); });
    await p.reload();
    await p.waitForSelector('#ribbon .group', { timeout: 60000 });
    await p.waitForTimeout(2000);
    await p.evaluate(() => document.querySelectorAll('.splash, #ens-early, .overlay:not([hidden]), [class*="whatsnew"], [class*="whats-new"]').forEach((e) => e.remove()));
    const ratio = await p.evaluate(() => {
      const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      let e = document.getElementById('tabs'), bg = 'rgba(0, 0, 0, 0)';
      while (e && /, 0\)$/.test(bg)) { bg = getComputedStyle(e).backgroundColor; e = e.parentElement; }
      const a = lum(getComputedStyle(document.querySelector('#tabs .qa:not(:disabled)')).color), b = lum(bg);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    ok(ratio >= 3, `тёмная тема: контраст значков ${ratio.toFixed(1)}`);
    if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${app}-dark.png`) });

    const clean = await p.title();
    await cfg.edit(p);
    // Table ставит пометку по таймеру (раз в 0,4 с): ждём её, а не фиксированную паузу.
    await p.waitForFunction((t) => document.title !== t, clean, { timeout: 5000 }).catch(() => {});
    const dirtyTitle = await p.title();
    ok(dirtyTitle !== clean && /[*•]|изменен/i.test(dirtyTitle), `пометка изменений в заголовке: ${dirtyTitle}`);
    if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${app}-window.png`) });

    // Закрытие окна с несохранённым: спрашивает либо страница, либо помощник после закрытия.
    let dialog = '';
    p.on('dialog', (d) => { dialog = d.type(); void d.dismiss(); });
    await p.close({ runBeforeUnload: true });
    for (let i = 0; i < 60 && !dialog && !existsSync(join(box, 'asked')); i++) await new Promise((r) => setTimeout(r, 100));
    ok(dialog === 'beforeunload' || (existsSync(join(box, 'asked')) && readFileSync(join(box, 'asked'), 'utf8').includes('--question')), `вопрос о несохранённом: ${dialog || 'нет'}`);
    ok(!errors.length, `ошибки страницы: ${errors.join('; ')}`);
  } catch (e) {
    ok(false, e.message.split('\n').slice(0, 6).join(' '));
  } finally {
    await context.close();
    server.kill('SIGKILL');
    rmSync(box, { recursive: true, force: true });
  }
  console.log(`${app}: готово`);
}
await browser.close();
console.log(`${count - fails} из ${count} проверок пройдено`);
process.exit(fails ? 1 : 0);
