// SPDX-License-Identifier: AGPL-3.0-or-later
// «Сохранить копию темы»: копия встроенной темы и темы из файла точна (раньше «образец» давал десяток цветов и пустой css:
// «Космос» после загрузки терял звёзды, корабли и планету). Проверка: в копии есть правила, переменные, ключевые кадры,
// частицы и декор; после загрузки копии вид тот же (вычисленные стили основных элементов).
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/theme-copy.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
async function open(settings) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  page.errs = []; page.on('pageerror', (e) => page.errs.push(e.message));
  await page.addInitScript((s) => { if (!localStorage.getItem('ens-table.settings')) localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false, themeMotion: false, ...s })); }, settings);
  await page.goto(URL);
  await page.waitForFunction(() => window.__ens?.run);
  await page.waitForTimeout(600);
  return page;
}
const copyTheme = async (page) => {
  await page.evaluate(() => window.__ens.run('view.theme'));
  await page.getByText('Сохранить копию темы').click();
  await page.waitForTimeout(400);
  return page.evaluate(() => navigator.clipboard.readText());
};
const loadText = async (page, text, name) => {
  await page.evaluate(() => window.__ens.run('view.theme'));
  const ch = page.waitForEvent('filechooser');
  await page.getByText('Загрузить тему из файла…').click();
  await (await ch).setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  await page.waitForTimeout(800);
};
const look = (page) => page.evaluate(() => {
  const g = (sel, pseudo, props) => { const e = document.querySelector(sel); if (!e) return null; const cs = getComputedStyle(e, pseudo); return props.map((p) => cs.getPropertyValue(p)).join('|'); };
  return [
    g('.titlebar', null, ['background-image', 'color', 'border-bottom-color']),
    g('.titlebar', '::before', ['background-image', 'width']), g('.titlebar', '::after', ['background-image', 'width']),
    g('.ribbon', null, ['background-image', 'border-top-color']), g('.group-name', null, ['color', 'text-transform', 'letter-spacing']),
    g('.tab.active', null, ['color', 'border-bottom-color', 'text-shadow']), g('.app-mark', null, ['color', 'text-shadow']),
    g('.statusbar', '::before', ['background-image', 'width']), g('body', null, ['background-color']),
    document.documentElement.style.cssText,
  ].join('\n');
});
const FILE = new globalThis.URL('../../shared/themes/cosmos.json', import.meta.url);
const { readFileSync } = await import('node:fs');
const cosmosText = readFileSync(FILE, 'utf8');

// 1. Космос из файла → копия → загрузка копии
{
  const a = await open({});
  await loadText(a, cosmosText, 'cosmos.json');
  const orig = await look(a);
  const copy = await copyTheme(a);
  const j = JSON.parse(copy);
  ok(j.css.length > 15000 && j.css.includes('@keyframes ens-stars'), `копия «Космоса»: правила на месте (${j.css.length} знаков)`);
  ok(['--hi', '--accent2', '--sheet', '--input-bg', '--scroll'].every((k) => k in j.vars), 'копия «Космоса»: все переменные (в старом образце их было 11 из 16)');
  ok(j.css.includes('[data-theme="{id}"]') && !j.css.includes('user-космос'), 'в копии номер темы заменён на {id}');
  const b = await open({});
  await loadText(b, copy, 'copy.json');
  ok((await look(b)) === orig, '«Космос» из копии выглядит как из файла (вычисленные стили)');
  ok(a.errs.length + b.errs.length === 0, `ошибок страницы нет ${[...a.errs, ...b.errs].join('; ')}`);
}
// 2. Встроенная «Медицина» и «Новогодняя» (частицы, декор, ticker, параметры) → копия → загрузка
for (const [id, needExtras] of [['clinic', false], ['newyear', true]]) {
  const a = await open({ theme: id });
  const orig = await look(a);
  const copy = await copyTheme(a);
  const j = JSON.parse(copy);
  ok(j.css.length > 300 && j.css.includes('{id}'), `копия «${id}»: правила встроенной темы (${j.css.length} знаков)`);
  if (needExtras) ok(j.particles?.length && j.decor?.length && j.options?.length, `копия «${id}»: параметры, частицы и декор на месте`);
  const b = await open({});
  await loadText(b, copy, 'copy.json');
  ok((await look(b)) === orig, `«${id}» из копии выглядит как встроенная`);
  if (needExtras) {
    const ex = await b.evaluate(() => JSON.parse(localStorage.getItem('ens-table.settings')).customThemes[0]?.extras);
    ok(JSON.stringify(ex?.particles) === JSON.stringify(j.particles) && JSON.stringify(ex?.decor) === JSON.stringify(j.decor), `«${id}»: частицы и декор после загрузки не изменились`);
  }
  ok(a.errs.length + b.errs.length === 0, `ошибок страницы нет ${[...a.errs, ...b.errs].join('; ')}`);
}
await browser.close();
if (fails) { console.log(`ПРОВАЛЕНО: ${fails}`); process.exit(1); }
console.log('Всё в порядке');
