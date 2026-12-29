// SPDX-License-Identifier: AGPL-3.0-or-later
// Телефон (docs/07-android.md, этап 1): открыть → поправить ячейку → сохранить. Команды оболочки подменены в странице:
// проверяется интерфейс, а не Android. Запуск: npm run engine, npx vite --port 5173; node tests/android.mjs
import { chromium, devices } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5173/';
const browser = await chromium.launch(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM, args: ['--no-sandbox'] } : {});
const context = await browser.newContext({ ...devices['Pixel 7'] });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let fails = 0;
const ok = (cond, what) => { console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}`); if (!cond) fails++; };

await page.addInitScript(() => {
  const files = new Map();
  const calls = [];
  window.__mock = { files, calls };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback: () => 1,
    convertFileSrc: (p) => p,
    async invoke(cmd, args, options) {
      calls.push(cmd);
      const header = () => decodeURIComponent(options.headers.path);
      if (cmd === 'content_open') return { uri: window.__mock.uri ?? 'content://docs/1', writable: !!window.__mock.writable };
      if (cmd === 'history_store') { (window.__mock.backups ??= []).push({ name: decodeURIComponent(options.headers.name), bytes: new Uint8Array(args).slice() }); return '/history/1'; }
      if (cmd === 'history_list') return (window.__mock.backups ?? []).map((b, i) => ({ kind: 'backup', name: b.name, path: `/history/${i}`, ms: 1766000000000 + i, size: b.bytes.length }));
      if (cmd === 'plugin:dialog|save') return 'content://docs/2';
      if (cmd === 'content_inspect') return { kind: 'xlsx', size: files.get(args.path)?.length ?? 0, modified_ms: 0, readonly: false, name: args.path.endsWith('/1') ? 'Смета.xlsx' : args.path.endsWith('/3') ? 'План.xlsx' : 'Смета (1).xlsx' };
      if (cmd === 'content_read') return files.get(args.path).slice().buffer;
      if (cmd === 'content_save') { files.set(header(), new Uint8Array(args)); return 0; }
      if (cmd === 'recovery_list') return [];
      if (cmd === 'read_policy') return { policy: null, source: '' };
      if (cmd === 'user_name' || cmd === 'recovery_root') return '';
      return null;
    },
  };
});
await page.goto(URL);
await page.waitForFunction(() => window.__ens?.model);
ok(await page.evaluate(() => document.documentElement.classList.contains('android')), 'режим телефона включён');
ok(!(await page.locator('#window-buttons').isVisible()), 'кнопок окна нет');

// Исходный файл: книга с A1 = «было».
await page.evaluate(() => {
  const m = window.__ens.model();
  m.setUserInput(0, 1, 1, 'было');
  window.__mock.files.set('content://docs/1', m.toXlsx());
  m.setUserInput(0, 1, 1, '');
});
const original = await page.evaluate(() => Array.from(window.__mock.files.get('content://docs/1')));
await page.keyboard.press('Control+o');
await page.locator('.bs-body').getByText('Обзор').first().click({ timeout: 3000 }).catch(() => {});
// Книгу только что правили (исходный файл готовили в ней же): перед заменой спрашивают о сохранении, даже если опрос ещё не прошёл.
await page.locator('#recovery').getByRole('button', { name: 'Не сохранять' }).click({ timeout: 5000 });
await page.waitForFunction(() => document.title.startsWith('Смета'), null, { timeout: 15000 }).catch(() => {});
ok((await page.title()).startsWith('Смета'), `файл открыт: ${await page.title()}`);
ok(await page.evaluate(() => window.__ens.model().getFormattedCellValue(0, 1, 1)) === 'было', 'A1 прочитана');

// Поправить ячейку двойным касанием.
const box = await page.locator('#grid').boundingBox();
await page.touchscreen.tap(box.x + 70, box.y + 30);
await page.touchscreen.tap(box.x + 70, box.y + 30);
await page.locator('#cell-editor').fill('стало');
await page.keyboard.press('Enter');
ok(await page.evaluate(() => window.__ens.model().getFormattedCellValue(0, 1, 1)) === 'стало', 'A1 исправлена');

await page.waitForTimeout(1500); // правка должна дойти до журнала (tick раз в секунду)
await page.locator('#qa-save').click();
await page.waitForFunction(() => window.__mock.files.has('content://docs/2'), null, { timeout: 15000 }).catch(() => {});
const r = await page.evaluate(async () => {
  const { openXlsx } = await import('/src/engine.ts');
  const b = window.__mock.files.get('content://docs/2');
  return { saved: b ? openXlsx(b, 'x', 'ru').getFormattedCellValue(0, 1, 1) : null, original: Array.from(window.__mock.files.get('content://docs/1')), title: document.title };
});
ok(r.saved === 'стало', 'сохранено в новый файл, круг «открыть → сохранить → открыть»');
ok(JSON.stringify(r.original) === JSON.stringify(original), 'исходный файл не изменён');
ok(r.title.startsWith('Смета (1)') && !r.title.includes('*'), `заголовок после сохранения: ${r.title}`);

await page.screenshot({ path: process.env.ENS_SHOT ?? 'android.png' });

// Файл с правом записи: «Сохранить» пишет в него же, прежнее содержимое — в копии; чужую правку не затирает.
const bookWith = (text) => page.evaluate((t) => {
  const m = window.__ens.model(), was = m.getFormattedCellValue(0, 1, 1);
  m.setUserInput(0, 1, 1, t);
  const bytes = m.toXlsx();
  m.setUserInput(0, 1, 1, was);
  return Array.from(bytes);
}, text);
const cellOf = (uri) => page.evaluate(async (u) => (await import('/src/engine.ts')).openXlsx(window.__mock.files.get(u), 'x', 'ru').getFormattedCellValue(0, 1, 1), uri);
const putFile = (bytes) => page.evaluate((b) => window.__mock.files.set('content://docs/3', Uint8Array.from(b)), bytes);
const before = await bookWith('до правки');
await putFile(before);
await page.evaluate(() => { window.__mock.uri = 'content://docs/3'; window.__mock.writable = true; });
await page.keyboard.press('Control+o');
await page.locator('.bs-body').getByText('Обзор').first().click({ timeout: 3000 }).catch(() => {});
await page.getByRole('button', { name: 'Не сохранять' }).click({ timeout: 5000 }).catch(() => {}); // bookWith пометил прежнюю книгу изменённой
await page.waitForFunction(() => document.title.startsWith('План'), null, { timeout: 15000 });
const type = async (text) => {
  await page.evaluate((t) => window.__ens.model().setUserInput(0, 1, 1, t), text);
  const b = await page.locator('#grid').boundingBox();
  await page.touchscreen.tap(b.x + 70, b.y + 50);
  await page.keyboard.type('x');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.title.includes('*'));
};
await type('после правки');
ok(await page.evaluate(() => window.__mock.backups === undefined), 'до «Сохранить» файл и копии не трогаются');
await page.locator('#qa-save').click();
await page.waitForFunction(() => !document.title.includes('*'), null, { timeout: 15000 }).catch(() => {});
ok(await cellOf('content://docs/3') === 'после правки', '«Сохранить» записал в тот же файл');
ok(await page.evaluate((b) => window.__mock.backups?.length === 1 && window.__mock.backups[0].name === 'План.xlsx' && String(window.__mock.backups[0].bytes) === String(b), before), 'прежнее содержимое — в копии на диске');
await putFile(await bookWith('чужая правка'));
await type('моя правка');
await page.locator('#qa-save').click();
await page.waitForFunction(() => window.__mock.calls.some((c) => /^plugin:dialog\|(ask|message)$/.test(c)), null, { timeout: 10000 }); // системный вопрос; подмена отвечает отказом
await page.waitForTimeout(500);
ok(await cellOf('content://docs/3') === 'чужая правка', 'чужая правка без согласия не затёрта');
await page.locator('#tabs .tab.file').tap();
await page.locator('.backstage [data-go="open"]').tap();
ok(await page.locator('.bs-recent-item', { hasText: 'План.xlsx' }).waitFor({ timeout: 3000 }).then(() => true, () => false), 'копия видна в «Прежних версиях»');
await page.locator('.backstage [data-go="back"]').tap();

// Горизонтально: лента и строка состояния прячутся сами и возвращаются.
const ribbon = page.locator('#ribbon'), bar = page.locator('.statusbar'), toggle = page.locator('.compact-toggle');
const home = page.locator('#tabs .tab', { hasText: 'Главная' });
const gridHeight = async () => (await page.locator('#grid').boundingBox()).height;
ok(!(await toggle.isVisible()) && await ribbon.isVisible() && await bar.isVisible(), 'вертикально панели на месте, переключателя нет');
await page.setViewportSize({ width: 863, height: 360 });
await page.waitForTimeout(300);
ok(!(await ribbon.isVisible()) && !(await bar.isVisible()), 'горизонтально лента и строка состояния скрыты');
const hidden = await gridHeight();
await home.tap();
ok(await ribbon.isVisible() && await gridHeight() === hidden, 'касание вкладки: лента поверх листа, лист не сдвинулся');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT.replace('.png', '-peek.png') });
await home.tap();
ok(!(await ribbon.isVisible()), 'повторное касание вкладки убирает ленту');
await home.tap();
const g = await page.locator('#grid').boundingBox();
await page.touchscreen.tap(g.x + 200, g.y + g.height - 20);
ok(!(await ribbon.isVisible()), 'касание листа убирает ленту');
await toggle.tap();
ok(await ribbon.isVisible() && await bar.isVisible() && await gridHeight() < hidden, '«Показать панели» возвращает обе');
await page.touchscreen.tap(g.x + 200, g.y + 20);
ok(await ribbon.isVisible(), 'закреплённая лента не прячется');
await toggle.tap();
ok(!(await ribbon.isVisible()) && !(await bar.isVisible()), '«Скрыть панели» прячет снова');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT.replace('.png', '-land.png') });
await page.setViewportSize({ width: 412, height: 839 });
await page.waitForTimeout(300);
ok(await ribbon.isVisible() && await bar.isVisible(), 'вертикально панели вернулись');
ok(errors.length === 0, `ошибок JS нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
