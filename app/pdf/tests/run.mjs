// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка ENS-PDF в Chromium (Playwright). Запуск: npm test; ENS_CHROMIUM=путь — свой Chromium (128 для РЕД ОС 7).

import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
let pw;
try {
  pw = createRequire(import.meta.url)('playwright');
} catch {
  pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright');
}
const PORT = 5180;
const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort', '--host', '0.0.0.0'], { cwd: root, stdio: 'pipe' });
await new Promise((res, rej) => {
  server.stdout.on('data', (d) => { if (String(d).includes('Local')) res(); });
  server.on('exit', () => rej(new Error('vite не запустился')));
  setTimeout(() => rej(new Error('vite: таймаут запуска')), 30000);
});

// Без UTF-8 в локали Chromium называет скачанный файл с русским именем просто «download».
const browser = await pw.chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }, ...(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {}) });
console.log(`Chromium ${browser.version()}`);
let failed = 0;
const errors = [];
const fixture = (n) => join(here, 'fixtures', n);

async function page() {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`http://localhost:${PORT}/`);
  await p.waitForSelector('.empty button');
  return p;
}
const open = async (p, n) => { await p.setInputFiles('#file-input', fixture(n)); };
const drawn = (p, sel = '#pages .sheet:first-child canvas') => p.waitForSelector(sel);
/** Есть ли на холсте что-то, кроме белого. */
const inked = (p) => p.$eval('#pages .sheet canvas', (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 0 && v < 128));
function ok(c, what) { if (!c) throw new Error(what); }
async function test(name, f) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  const before = errors.length;
  try {
    await f();
    if (errors.length > before) throw new Error(`ошибки страницы: ${errors.slice(before).join('; ')}`);
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n      ${e.message}`);
  } finally {
    await Promise.all(browser.contexts().map((c) => c.close()));
  }
}

await test('открытие: страницы, миниатюры, рисуются только видимые', async () => {
  const p = await page();
  await open(p, 'dogovor.pdf');
  await drawn(p);
  ok((await p.$$('#pages .sheet')).length === 30, 'нет 30 листов');
  ok((await p.$$('#thumbs .thumb')).length === 30, 'нет 30 миниатюр');
  ok(await inked(p), 'первая страница пустая');
  ok((await p.$$('#pages canvas')).length < 6, 'нарисованы все страницы сразу');
  ok((await p.textContent('#status-page')) === 'Страница 1 из 30', 'строка состояния');
});

await test('миниатюра ведёт на страницу, масштаб меняется', async () => {
  const p = await page();
  await open(p, 'dogovor.pdf');
  await drawn(p);
  await p.click('#thumbs .thumb:nth-child(10)');
  await p.waitForFunction(() => document.getElementById('status-page').textContent === 'Страница 10 из 30');
  await drawn(p, '#pages .sheet:nth-child(10) canvas');
  const w = () => p.$eval('#pages .sheet', (e) => e.getBoundingClientRect().width);
  const before = await w();
  await p.click('#zoom-out');
  ok(await w() < before, 'масштаб не уменьшился');
});

await test('поиск: кириллица на дальней странице, без учёта регистра', async () => {
  const p = await page();
  await open(p, 'dogovor.pdf');
  await drawn(p);
  await p.keyboard.press('Control+f');
  await p.fill('#find-input', 'ЩЁТКА');
  await p.press('#find-input', 'Enter');
  await p.waitForSelector('#pages .sheet:nth-child(20) .hit.current');
  ok((await p.textContent('#find-count')) === 'Стр. 20: 1 из 1', await p.textContent('#find-count'));
  await p.fill('#find-input', 'жираф');
  await p.press('#find-input', 'Enter');
  await p.waitForFunction(() => document.getElementById('find-count').textContent === 'Не найдено');
});

await test('сохранить копию: байты исходника, копия открывается снова', async () => {
  const p = await page();
  await open(p, 'dogovor.pdf');
  await drawn(p);
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('#qa-save')]);
  ok(download.suggestedFilename() === 'dogovor (копия).pdf', download.suggestedFilename());
  const bytes = readFileSync(await download.path());
  ok(bytes.equals(readFileSync(fixture('dogovor.pdf'))), 'копия отличается от исходника');
  await p.setInputFiles('#file-input', { name: 'копия.pdf', mimeType: 'application/pdf', buffer: bytes });
  await p.waitForFunction(() => document.getElementById('doc-name').textContent === 'копия.pdf');
});

await test('пароль: неверный, затем верный; отказ оставляет прежний документ', async () => {
  const p = await page();
  await open(p, 'dogovor.pdf');
  await drawn(p);
  await open(p, 'parol.pdf');
  await p.click('.modal button:not(.primary)');
  ok((await p.textContent('#doc-name')) === 'dogovor.pdf', 'прежний документ закрыт');
  await open(p, 'parol.pdf');
  await p.fill('.modal input', 'x');
  await p.press('.modal input', 'Enter');
  await p.waitForSelector('.modal p:has-text("не подошёл")');
  await p.fill('.modal input', 'tajna');
  await p.press('.modal input', 'Enter');
  await p.waitForFunction(() => document.getElementById('doc-name').textContent === 'parol.pdf');
  await drawn(p);
});

await test('повреждённый файл: сообщение, программа жива', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', { name: 'мусор.pdf', mimeType: 'application/pdf', buffer: Buffer.from('это не PDF') });
  await p.waitForSelector('#toast:has-text("повреждён")');
  await open(p, 'dogovor.pdf');
  await drawn(p);
});

await test('темы, «Что-то не так», команды', async () => {
  const p = await page();
  ok(await p.isVisible('.ens-report-button'), 'нет кнопки «Что-то не так»');
  await p.click('.tab:has-text("Вид")');
  await p.click('#ribbon button:has-text("Тема")');
  await p.waitForSelector('.theme-row');
});

await browser.close();
server.kill();
console.log(failed ? `Не прошло: ${failed}` : 'Все проверки прошли.');
process.exit(failed ? 1 : 0);
