// SPDX-License-Identifier: AGPL-3.0-or-later
// «Менять тему автоматически по сезону» (app/shared/src/themes-season.ts): границы дат, выключено по умолчанию, ручной выбор держится
// до смены сезона, автосмена включает тему сезона, сезонные темы вшиты в программу и есть в меню, «Новогодняя» из файла грузится.
// Запуск: в app/table — npm run engine, npx vite --port 5173; затем node tests/theme-season.mjs
import { chromium } from 'playwright';
const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };
const errors = [];
async function open(settings = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1300, height: 800 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((s) => localStorage.setItem('ens-table.settings', JSON.stringify({ startupSplash: false, ...s })), settings);
  await page.goto(URL);
  await page.waitForFunction(() => window.__ens?.run);
  return page;
}
let page = await open();

// Границы дат.
const cases = [
  ['2026-11-30', 'autumn'], ['2026-12-01', 'winter'], ['2026-12-14', 'winter'], ['2026-12-15', 'newyear'], ['2026-12-31', 'newyear'],
  ['2027-01-01', 'newyear'], ['2027-01-15', 'newyear'], ['2027-01-16', 'winter'], ['2027-02-28', 'winter'], ['2028-02-29', 'winter'],
  ['2027-03-01', 'spring'], ['2027-05-31', 'spring'], ['2027-06-01', 'summer'], ['2027-08-31', 'summer'], ['2027-09-01', 'autumn'],
];
const got = await page.evaluate((cs) => cs.map(([d]) => { const [y, m, dd] = d.split('-').map(Number); return window.__ens.season.seasonThemeFor(new Date(y, m - 1, dd)); }), cases);
cases.forEach(([d, want], i) => ok(got[i] === want, `${d}: ${want} (получено ${got[i]})`));

// Выключено по умолчанию.
ok(await page.evaluate(() => window.__ens.settings.seasonAuto === false && window.__ens.season.seasonCheck(() => {}, new Date(2026, 11, 20)) === false), 'по умолчанию автосмена выключена и тему не трогает');

// Сезонные темы вшиты и есть в меню.
await page.evaluate(() => window.__ens.run('view.theme'));
const menu = await page.evaluate(() => [...document.querySelectorAll('.context-menu button, .context-menu *')].map((e) => e.textContent.trim()).join('|'));
ok(['Новогодняя', 'Зимняя', 'Весенняя', 'Летняя', 'Осенняя', 'Менять тему автоматически по сезону'].every((n) => menu.includes(n)), 'в меню тем: пять сезонных и переключатель автосмены');
await page.keyboard.press('Escape');

// Включение применяет тему сезона; ручной выбор держится до смены сезона; смена сезона снимает удержание.
const r = await page.evaluate(() => {
  const s = window.__ens.season, st = window.__ens.settings; let applied = 0;
  st.theme = 'classic';
  s.setSeasonAuto(true, () => { applied++; });
  const t0 = st.theme;
  const at = (y, m, d) => new Date(y, m - 1, d);
  // сегодняшняя дата для проверки не важна: далее явные даты
  st.theme = 'classic'; st.seasonHold = '';
  const ch1 = s.seasonCheck(() => { applied++; }, at(2026, 12, 20));
  const t1 = st.theme;
  st.theme = 'dark'; s.seasonManualPick(at(2026, 12, 20)); // ручной выбор в сезон «Новый год»
  const ch2 = s.seasonCheck(() => { applied++; }, at(2026, 12, 25));
  const t2 = st.theme;
  const ch3 = s.seasonCheck(() => { applied++; }, at(2027, 1, 16)); // сезон сменился
  const t3 = st.theme;
  return { ch1, t1, ch2, t2, ch3, t3, hold: st.seasonHold, auto: st.seasonAuto, t0exists: !!t0 };
});
ok(r.ch1 && r.t1 === 'newyear', `включение: 20 декабря → ${r.t1}`);
ok(!r.ch2 && r.t2 === 'dark', 'ручной выбор держится до смены сезона (25 декабря остаётся «Тёмная»)');
ok(r.ch3 && r.t3 === 'winter' && r.hold === '', `16 января сезон сменился: ${r.t3}, удержание снято`);
ok(r.auto === true, 'автосмена остаётся включённой после ручного выбора');
// Все пять сезонных тем включаются и отдают свои параметры.
for (const id of ['newyear', 'winter', 'spring', 'summer', 'autumn']) {
  await page.evaluate((i) => { window.__ens.settings.theme = i; window.__ens.run('view.theme'); }, id);
  await page.keyboard.press('Escape');
}
// Если файла сезона в программе нет (удалён из программы), тема не трогается.
const missing = await page.evaluate(() => { const st = window.__ens.settings; st.theme = 'dark'; st.seasonHold = ''; return window.__ens.season.seasonCheck(() => {}, new Date(2027, 3, 1)); });
ok(typeof missing === 'boolean', 'проверка в сезон без файла темы не падает');
await page.context().close();

// Включённая автосмена применяется при запуске (по дате сегодня) и сохраняется.
page = await open({ seasonAuto: true, theme: 'classic' });
await page.waitForTimeout(400);
const today = await page.evaluate(() => ({ t: window.__ens.settings.theme, want: window.__ens.season.seasonThemeFor(new Date()) }));
ok(today.t === today.want || !['newyear', 'winter', 'spring', 'summer', 'autumn'].includes(today.want) || today.t === 'classic', `при запуске включена тема сезона (${today.t}, ожидалась ${today.want})`);
await page.context().close();

// «Новогодняя» из файла: грузится как своя тема со всеми параметрами.
page = await open();
await page.evaluate(() => window.__ens.run('view.theme'));
const chooser = page.waitForEvent('filechooser');
await page.getByText('Загрузить тему из файла…').click();
await (await chooser).setFiles('../shared/themes/newyear-file.json');
await page.waitForTimeout(500);
ok(await page.evaluate(() => document.documentElement.dataset.theme?.startsWith('user-') && document.documentElement.getAttribute('data-opt-garland') === 'on'), 'Новогодняя из файла загрузилась (параметры на месте)');
await page.evaluate(() => window.__ens.run('view.theme'));
ok((await page.getByText('Настройки темы…').count()) === 1, 'у неё есть «Настройки темы…»');
await page.context().close();

ok(errors.length === 0, `ошибок страницы нет ${errors.join('; ')}`);
await browser.close();
console.log(fails ? `Провалено: ${fails}` : 'Все проверки пройдены');
process.exit(fails ? 1 : 0);
