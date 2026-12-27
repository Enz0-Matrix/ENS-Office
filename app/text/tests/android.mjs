// SPDX-License-Identifier: AGPL-3.0-or-later
// Телефон (docs/07-android.md): открыть → посмотреть → поправить → сохранить копию. Команды оболочки подменены в странице:
// проверяется интерфейс, а не Android. Запуск: npx vite --port 5174; node tests/android.mjs
import { chromium, devices } from 'playwright';

const URL = process.env.ENS_URL ?? 'http://localhost:5174/';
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
      if (cmd === 'history_store') { if (options.headers.kind !== 'backup') return '/history/0'; (window.__mock.backups ??= []).push({ name: decodeURIComponent(options.headers.name), bytes: new Uint8Array(args).slice() }); return '/history/1'; }
      if (cmd === 'plugin:dialog|save') return 'content://docs/2';
      if (cmd === 'content_inspect') return { kind: 'docx', size: files.get(args.path)?.length ?? 0, modified_ms: 0, readonly: false, name: args.path.endsWith('/1') ? 'Письмо.docx' : args.path.endsWith('/3') ? 'Приказ.docx' : 'Письмо (1).docx' };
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
await page.waitForSelector('.ProseMirror');
await page.waitForTimeout(800);
ok(await page.evaluate(() => document.documentElement.classList.contains('android')), 'режим телефона включён');
ok(!(await page.locator('#window-buttons').isVisible()), 'кнопок окна нет');

// Исходный файл: набираем текст и собираем из него docx средствами самой программы.
await page.locator('.ProseMirror').tap();
await page.keyboard.type('Исходный текст');
await page.evaluate(async () => {
  const { exportDocx } = await import('/src/docx.ts');
  const { schema } = await import('/src/schema.ts');
  const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('Было в файле')])]);
  const { newMeta } = await import('/src/docx.ts');
  window.__mock.files.set('content://docs/1', exportDocx(doc, newMeta(), 'Письмо', ''));
});
const original = await page.evaluate(() => Array.from(window.__mock.files.get('content://docs/1')));

await page.keyboard.press('Control+o');
await page.getByRole('button', { name: 'Не сохранять' }).tap({ timeout: 5000 });
await page.waitForFunction(() => document.title.startsWith('Письмо'), null, { timeout: 15000 }).catch(() => {});
ok((await page.title()).startsWith('Письмо'), `файл открыт вместо черновика после вопроса: ${await page.title()}`);
ok((await page.locator('.ProseMirror').innerText()).includes('Было в файле'), 'текст виден');
const fit = await page.evaluate(() => {
  const sheet = document.getElementById('papers').getBoundingClientRect(), desk = document.getElementById('desk').getBoundingClientRect();
  return sheet.width <= desk.width + 1;
});
ok(fit, 'лист помещается по ширине экрана');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT });

await page.getByText('Было в файле').tap();
await page.keyboard.press('End');
await page.keyboard.type(' и стало');
await page.locator('#qa-save').tap();
await page.waitForFunction(() => window.__mock.files.get('content://docs/2'), null, { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(500);
const r = await page.evaluate(async () => {
  const { importDocx } = await import('/src/docx.ts');
  const b = window.__mock.files.get('content://docs/2');
  return { saved: b ? importDocx(b).doc.textContent : null, original: Array.from(window.__mock.files.get('content://docs/1')), title: document.title };
});
ok(r.saved === 'Было в файле и стало', `сохранено в новый файл: ${r.saved}`);
ok(JSON.stringify(r.original) === JSON.stringify(original), 'исходный файл не изменён');
ok(r.title.startsWith('Письмо (1)'), `заголовок после сохранения: ${r.title}`);

// Файл с правом записи: «Сохранить» пишет в него же, прежнее содержимое — в копии на диске.
ok(await page.evaluate(() => window.__mock.backups === undefined), 'копия (без права записи) не создаёт копий на диске');
const before = await page.evaluate(async () => {
  const { exportDocx, newMeta } = await import('/src/docx.ts');
  const { schema } = await import('/src/schema.ts');
  const bytes = exportDocx(schema.node('doc', null, [schema.node('paragraph', null, [schema.text('Приказ был')])]), newMeta(), 'Приказ', '');
  window.__mock.files.set('content://docs/3', bytes);
  Object.assign(window.__mock, { uri: 'content://docs/3', writable: true });
  return Array.from(bytes);
});
await page.keyboard.press('Control+o');
await page.waitForFunction(() => document.title.startsWith('Приказ'), null, { timeout: 15000 });
await page.getByText('Приказ был').tap();
await page.keyboard.press('End');
await page.keyboard.type(' и есть');
await page.locator('#qa-save').tap();
await page.waitForFunction(() => window.__mock.backups?.length, null, { timeout: 15000 }).catch(() => {});
await page.waitForFunction(() => !document.title.includes('*'), null, { timeout: 15000 }).catch(() => {});
const inPlace = await page.evaluate(async () => {
  const { importDocx } = await import('/src/docx.ts');
  return { text: importDocx(window.__mock.files.get('content://docs/3')).doc.textContent, backups: window.__mock.backups?.map((b) => [b.name, Array.from(b.bytes)]) };
});
ok(inPlace.text === 'Приказ был и есть', `«Сохранить» записал в тот же файл: ${inPlace.text}`);
ok(inPlace.backups?.length === 1 && inPlace.backups[0][0] === 'Приказ.docx' && String(inPlace.backups[0][1]) === String(before), 'прежнее содержимое — в одной копии на диске');

await page.setViewportSize({ width: 863, height: 360 });
await page.waitForTimeout(500);
ok(!(await page.locator('#ribbon').isVisible()) && await page.locator('.compact-toggle').isVisible(), 'горизонтально панели скрыты');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT.replace('.png', '-land.png') });
ok(errors.length === 0, `ошибок JS нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
