// SPDX-License-Identifier: AGPL-3.0-or-later
// Телефон (docs/07-android.md): открыть → посмотреть → поправить → сохранить копию. Команды оболочки подменены в странице:
// проверяется интерфейс, а не Android. Запуск: npx vite --port 5181; node tests/android.mjs
import { chromium, devices } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5181/';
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
      if (cmd === 'content_inspect') return { kind: 'other', size: files.get(args.path)?.length ?? 0, modified_ms: 0, readonly: false, name: args.path.endsWith('/1') ? 'Приглашение.eml' : 'счёт.txt' };
      if (cmd === 'content_read') return files.get(args.path).slice().buffer;
      if (cmd === 'content_save') { files.set(header(), new Uint8Array(args)); return 0; }
      if (cmd === 'eml_local') return '/cache/open.eml';
      if (cmd === 'eml_read') return { id: 'x@ens.test', from: { name: 'Анна', addr: 'anna@ens.test' }, to: [], cc: [], subject: 'Счёт за декабрь', date: 1766214000000, text: 'Добрый день, счёт во вложении.', mine: false, references: [], attachments: [{ index: 0, name: 'счёт.txt', size: 4, mime: 'text/plain' }] };
      if (cmd === 'eml_attachment') return btoa('1234');
      if (cmd === 'chat_installed') return false;
      if (cmd === 'startup_file') return null;
      if (cmd === 'mail_tasks') throw 'дела не открыты';
      if (cmd === 'read_policy') return { policy: null, source: '' };
      if (cmd === 'user_name' || cmd === 'recovery_root') return '';
      return null;
    },
  };
});
await page.goto(URL);
// Первый запуск: окно добавления ящика; тестовые письма по выбору.
await page.locator('.dlg-form [data-f=sample]').tap();
await page.waitForSelector('.dlg-row');
await page.waitForTimeout(500);
ok(await page.evaluate(() => document.documentElement.classList.contains('android')), 'режим телефона включён');
ok(!(await page.locator('#archive').isVisible()), 'архива на телефоне нет');
await page.locator('#acc').tap();
ok(await page.locator('.dlg-form input[name=pass]').isVisible(), 'окно ящика открывается');
ok(!(await page.locator('.dlg-remember').isVisible()), 'без ключницы пароль не предлагают запомнить');
await page.locator('.dlg-form [data-f=cancel]').tap();

await page.locator('#file').tap();
await page.locator('[data-go="open"]').tap();
await page.getByText('Письмо из файла .eml…').tap();
await page.waitForTimeout(1500);
ok((await page.locator('#src').textContent()) === 'Файл: Приглашение.eml', `письмо открыто: ${await page.locator('#src').textContent()}`);
ok((await page.locator('#chat').innerText()).includes('счёт во вложении'), 'текст письма виден');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT });

await page.locator('.dlg-att button', { hasText: /Сохранить/ }).first().tap();
await page.waitForFunction(() => window.__mock.files.has('content://docs/2'), null, { timeout: 10000 }).catch(() => {});
ok(await page.evaluate(() => new TextDecoder().decode(window.__mock.files.get('content://docs/2') ?? new Uint8Array())) === '1234', 'вложение сохранено в выбранный файл');

await page.setViewportSize({ width: 863, height: 360 });
await page.waitForTimeout(500);
ok(!(await page.locator('#ribbon').isVisible()) && await page.locator('.compact-toggle').isVisible(), 'горизонтально панели скрыты');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT.replace('.png', '-land.png') });
ok(errors.length === 0, `ошибок JS нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
