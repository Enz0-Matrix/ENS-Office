// SPDX-License-Identifier: AGPL-3.0-or-later
// Заставка при запуске (app/shared/src/splash.ts + app/table/src/logo.ts): появляется сама, не блокирует работу (мышь проходит сквозь неё),
// закрывается по нажатию клавиши, отключается настройкой, при «уменьшить движение» без движения (мягкая анимация).
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/startup-splash.mjs  (ENS_SHOT=путь.png снимок заставки)
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const errors = [];
async function open(settings, reduced) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 800 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((s) => { if (s) localStorage.setItem('ens-table.settings', JSON.stringify(s)); }, settings);
  await page.goto(URL);
  return page;
}

// 1. По умолчанию заставка есть, логотип в подложке, анимация полная.
let page = await open(null, false);
await page.waitForSelector('.ens-splash.on', { timeout: 5000 });
const info = await page.evaluate(() => {
  const s = document.querySelector('.ens-splash'), c = s.querySelector('.ens-logo .c');
  return { pe: getComputedStyle(s).pointerEvents, motion: s.getAttribute('data-motion'), anim: getComputedStyle(c).animationName, plate: !!s.querySelector('.ens-logo-plate'), name: s.querySelector('.ens-logo-name')?.textContent };
});
ok(info.plate && info.name === 'ENS-Table', `подложка и подпись есть (${info.name})`);
ok(info.pe === 'none', 'заставка не перехватывает мышь');
ok(info.motion === 'full' && info.anim === 'ens-t-cell', `полная анимация: ${info.anim}`);
if (process.env.ENS_SHOT) { await page.waitForTimeout(700); await page.screenshot({ path: process.env.ENS_SHOT, clip: { x: 400, y: 200, width: 500, height: 400 } }); }
await page.keyboard.press('a');
await page.waitForFunction(() => !document.querySelector('.ens-splash'), null, { timeout: 3000 });
ok(true, 'закрывается по нажатию клавиши');
await page.context().close();

// 2. Сама уходит через 3 с от начала загрузки (настройка startupSplashSeconds).
page = await open(null, false);
await page.waitForSelector('.ens-splash', { timeout: 5000 });
const t0 = Date.now();
await page.waitForFunction(() => !document.querySelector('.ens-splash'), null, { timeout: 6000 });
const spent = Date.now() - t0;
ok(spent < 4500, `заставка ушла сама за ${spent} мс`);
ok(await page.evaluate(() => performance.now()) > 2800, 'заставка продержалась около 3 с от начала загрузки');
await page.context().close();

// 2а. Заставка есть ДО загрузки скриптов: main.ts задерживаем, а логотип уже на экране.
{
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 800 } });
  const p = await ctx.newPage();
  await p.route(/\/src\/main\.ts/, async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
  await p.goto(URL, { waitUntil: 'commit' });
  await p.waitForSelector('#ens-early .ens-logo-plate', { timeout: 3000 });
  const early = await p.evaluate(() => ({ main: !!window.__ens, vis: getComputedStyle(document.getElementById('ens-early')).opacity, name: document.querySelector('#ens-early .ens-logo-name')?.textContent }));
  ok(!early.main && early.vis === '1' && early.name === 'ENS-Table', 'ранняя заставка на экране до загрузки скриптов');
  await p.waitForFunction(() => window.__ens?.splash, null, { timeout: 8000 });
  ok(await p.evaluate(() => document.querySelectorAll('.ens-splash').length === 1 && !document.getElementById('ens-early')), 'скрипты взяли раннюю заставку, второй нет');
  await ctx.close();
}

// 3. Отключена в настройках: заставки нет.
page = await open({ startupSplash: false }, false);
await page.waitForTimeout(1200);
ok(await page.evaluate(() => !document.querySelector('.ens-splash') && !document.getElementById('ens-early')), 'отключена настройкой: заставки нет, ранней тоже');
await page.context().close();

// 4. «Уменьшить движение»: рамка не движется, ячейки мягко мерцают.
page = await open(null, true);
await page.waitForSelector('.ens-splash', { timeout: 5000 });
const soft = await page.evaluate(() => { const s = document.querySelector('.ens-splash'); return { motion: s.getAttribute('data-motion'), cell: getComputedStyle(s.querySelector('.c')).animationName, frame: getComputedStyle(s.querySelector('.f')).animationName }; });
ok(soft.motion === 'soft' && soft.cell === 'ens-t-soft' && soft.frame === 'none', `мягко: ячейки ${soft.cell}, рамка ${soft.frame}`);
await page.context().close();

// 5. Каркас: разметка логотипа (для всех редакторов) и событие конца заставки.
page = await open(null, false);
await page.waitForFunction(() => window.__ens?.splash);
const dom = await page.evaluate(() => {
  const { logoMarkup } = window.__ens.splash;
  const spec = { name: 'ENS-Тест', caption: 'Подпись', viewBox: '0 0 64 64', svg: '<circle class="p1" cx="32" cy="32" r="10"/>', durationMs: 1000, css: '.ens-logo[data-phase="start"] .p1{animation:none}' };
  const host = document.createElement('div');
  host.innerHTML = logoMarkup(spec, { size: 100, side: 'height', phase: 'start' });
  const l = host.querySelector('.ens-logo'), plate = host.querySelector('.ens-logo-plate');
  return { phase: l.dataset.phase, motion: l.dataset.motion, dur: l.style.getPropertyValue('--ens-dur'), iter: l.style.getPropertyValue('--ens-iter'),
    svg: !!host.querySelector('svg .p1'), caption: host.querySelector('.ens-logo-name')?.textContent, w: plate.style.width, h: plate.style.height };
});
ok(dom.phase === 'start' && dom.motion === 'full' && dom.dur === '1000ms' && dom.iter === '1', `логотип: фаза ${dom.phase}, движение ${dom.motion}, --ens-dur ${dom.dur}, --ens-iter ${dom.iter}`);
ok(dom.svg && dom.caption === 'Подпись' && dom.w === '100px' && dom.h === '100px', `квадратный viewBox: ${dom.w} на ${dom.h}, подпись «${dom.caption}», рисунок на месте`);
await page.waitForFunction(() => window.__ensSplashDone === true, null, { timeout: 6000 });
ok(true, 'после заставки выставлен __ensSplashDone (событие ens-splash-end)');
await page.context().close();

ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
