// SPDX-License-Identifier: AGPL-3.0-or-later
// Телефон (docs/07-android.md): открыть → посмотреть → поправить → сохранить копию. Команды оболочки подменены в странице:
// проверяется интерфейс, а не Android. Запуск: npx vite --port 5183; node tests/android.mjs
import { chromium, devices } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5183/';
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
      if (cmd === 'plugin:dialog|open') return 'content://docs/1';
      if (cmd === 'plugin:dialog|save') return 'content://docs/2';
      if (cmd === 'content_inspect') return { kind: 'pptx', size: files.get(args.path)?.length ?? 0, modified_ms: 0, readonly: false, name: args.path.endsWith('/1') ? 'Доклад.pptx' : 'Доклад (копия).pptx' };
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
await page.waitForFunction(() => window.ens?.pres);
await page.waitForTimeout(500);
ok(await page.evaluate(() => document.documentElement.classList.contains('android')), 'режим телефона включён');
ok(!(await page.locator('#window-buttons').isVisible()), 'кнопок окна нет');
const source = await page.evaluate(() => { const b = window.ens.exportPptx(window.ens.pres()); window.__mock.files.set('content://docs/1', b); return Array.from(b); });
await page.keyboard.press('Control+o');
await page.waitForFunction(() => document.title.startsWith('Доклад'), null, { timeout: 15000 }).catch(() => {});
ok((await page.title()).startsWith('Доклад'), `файл открыт: ${await page.title()}`);
await page.waitForTimeout(500);
ok(await page.evaluate(() => {
  const s = document.querySelector('#canvas > .slide').getBoundingClientRect(), st = document.getElementById('stage').getBoundingClientRect();
  return s.width <= st.width + 1 && s.width > 100;
}), 'слайд виден целиком по ширине');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT });
await page.locator('#qa-save').tap();
await page.waitForFunction(() => window.__mock.files.get('content://docs/2')?.length, null, { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(500);
const r = await page.evaluate(() => ({
  slides: window.ens.importPptx(window.__mock.files.get('content://docs/2') ?? new Uint8Array()).pres.slides.length,
  original: Array.from(window.__mock.files.get('content://docs/1')), title: document.title,
}));
ok(r.slides > 0, 'копия сохранена и читается');
ok(JSON.stringify(r.original) === JSON.stringify(source), 'исходный файл не изменён');
ok(r.title.startsWith('Доклад (копия)'), `заголовок после сохранения: ${r.title}`);
await page.setViewportSize({ width: 863, height: 360 });
await page.waitForTimeout(500);
ok(!(await page.locator('#ribbon').isVisible()) && await page.locator('.compact-toggle').isVisible(), 'горизонтально панели скрыты');
ok(errors.length === 0, `ошибок JS нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
