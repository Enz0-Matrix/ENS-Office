// SPDX-License-Identifier: AGPL-3.0-or-later
// Замеры ENS-PDF на больших файлах. Сначала: npm run build в app/pdf и python3 make.py <папка>.
// Запуск: ENS_CHROMIUM=путь node prototypes/pdf-perf/bench.mjs <папка> [text scan scanbig]
import { execSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '../../app/pdf');
let pw;
try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
const [dir, ...names] = process.argv.slice(2);
const server = spawn(process.execPath, [join(app, 'node_modules/vite/bin/vite.js'), 'preview', '--port', '5395', '--strictPort'], { cwd: app, stdio: 'pipe' });
await new Promise((res, rej) => { server.stdout.on('data', (d) => { if (String(d).includes('5395')) res(); }); server.on('exit', () => rej(new Error('vite preview не запустился'))); });
const browser = await pw.chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8' }, ...(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {}) });
console.log(`Chromium ${browser.version()}`);

for (const name of names.length ? names : ['text', 'scan', 'scanbig']) {
  const context = await browser.newContext({ viewport: { width: 1300, height: 850 }, acceptDownloads: true });
  const p = await context.newPage();
  p.on('pageerror', (e) => console.log('ОШИБКА', e.message));
  await p.goto('http://localhost:5395/');
  await p.waitForSelector('.empty button');
  const out = [];
  const time = async (label, f) => {
    const t = Date.now();
    try { await f(); out.push([label, `${Date.now() - t} мс`]); } catch (e) { out.push([label, `не дождались (${e.message.split('\n')[0]})`]); }
  };
  const wait = (f, arg) => p.waitForFunction(f, arg, { timeout: 120000, polling: 20 });
  /** Картинки нарисованы у всех видимых листов. */
  const painted = (sel) => wait((sel) => {
    const box = document.querySelector(sel).getBoundingClientRect();
    const seen = [...document.querySelectorAll(`${sel} .sheet`)].filter((s) => { const r = s.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; });
    return seen.length && seen.every((s) => s.querySelector('canvas'));
  }, sel);
  await time('открыть: первый лист', async () => { await p.setInputFiles('#file-input', join(dir, `${name}.pdf`)); await wait(() => document.querySelector('#pages .sheet canvas')); });
  await time('открыть: все видимые листы и миниатюры', async () => { await painted('#pages'); await painted('#thumbs'); });
  const jump = async (i) => p.evaluate((i) => { const s = document.querySelectorAll('#pages .sheet')[i]; const host = document.getElementById('pages'); host.scrollTop += s.getBoundingClientRect().top - host.getBoundingClientRect().top; }, i);
  const count = await p.$$eval('#pages .sheet', (s) => s.length);
  await time('переход в середину: лист нарисован', async () => { await jump(count >> 1); await wait((i) => document.querySelectorAll('#pages .sheet')[i].querySelector('canvas'), count >> 1); });
  await time('быстрая прокрутка через 20 мест: последнее нарисовано', async () => {
    for (let k = 1; k <= 20; k++) { await jump(Math.floor((count - 1) * (k / 20))); await p.waitForTimeout(30); }
    await wait((i) => document.querySelectorAll('#pages .sheet')[i].querySelector('canvas'), count - 1);
  });
  await jump(0);
  await painted('#pages');
  if (name === 'text') await time('поиск слова на последнем листе', async () => {
    await p.keyboard.press('Control+f');
    await p.fill('#find-input', `contract No ${2999 * 100 + 54}`);
    await p.keyboard.press('Enter');
    await wait(() => document.querySelector('#find-count').textContent.startsWith('Стр. 3000'));
    await p.keyboard.press('Escape');
  });
  await p.click('.tab:has-text("Листы")');
  const redrawn = async () => { await wait(() => !document.querySelector('#pages .sheet canvas') || true); await painted('#pages'); };
  const changed = async (click) => {
    await p.evaluate(() => { window.__old = document.querySelector('#pages .sheet'); });
    await click();
    await wait(() => document.querySelector('#pages .sheet') !== window.__old);
    await redrawn();
  };
  await time('повернуть лист', () => changed(() => p.click('#ribbon [data-command="page.right"]')));
  await time('удалить лист', () => changed(() => p.click('#ribbon [data-command="page.delete"]')));
  await time('отменить (повтор журнала)', () => changed(() => p.click('#qa-undo')));
  await time('сохранить копию', async () => {
    const [d] = await Promise.all([p.waitForEvent('download', { timeout: 120000 }), p.click('#qa-save')]);
    await d.path();
  });
  console.log(`\n== ${name}.pdf (листов: ${count})`);
  for (const [l, v] of out) console.log(`${l.padEnd(52)}${v}`);
  await context.close();
}
await browser.close();
server.kill();
