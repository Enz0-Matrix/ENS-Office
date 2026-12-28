// SPDX-License-Identifier: AGPL-3.0-or-later
// Телефон (docs/07-android.md): открыть → посмотреть → поправить → сохранить копию. Команды оболочки подменены в странице:
// проверяется интерфейс, а не Android. Запуск: npx vite --port 5179; node tests/android.mjs
import { readFile } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const FIXTURE = 'dogovor.pdf';
const APP_URL = process.env.ENS_URL ?? 'http://localhost:5179/';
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
      if (cmd === 'history_store') { if (options.headers.kind === 'backup') (window.__mock.backups ??= []).push({ name: decodeURIComponent(options.headers.name), bytes: new Uint8Array(args).slice() }); return '/history/1'; }
      if (cmd === 'history_list') return (window.__mock.backups ?? []).map((b, i) => ({ kind: 'backup', name: b.name, path: `/history/${i}`, ms: 1766000000000 + i, size: b.bytes.length }));
      if (cmd === 'plugin:dialog|ask' || cmd === 'plugin:dialog|message') { window.__mock.asked = (window.__mock.asked ?? 0) + 1; const a = window.__mock.answer; return cmd.endsWith('ask') ? a : (a ? args.buttons?.OkCancelCustom?.[0] ?? 'Ok' : args.buttons?.OkCancelCustom?.[1] ?? 'Cancel'); }
      if (cmd === 'plugin:dialog|save') return 'content://docs/2';
      if (cmd === 'content_inspect') return { kind: 'pdf', size: files.get(args.path)?.length ?? 0, modified_ms: 0, readonly: false, name: args.path.endsWith('/1') ? 'Акт.pdf' : args.path.endsWith('/3') ? 'Договор.pdf' : 'Акт (изменён).pdf' };
      if (cmd === 'content_read') return files.get(args.path).slice().buffer;
      if (cmd === 'content_save') { files.set(header(), new Uint8Array(args)); return 0; }
      if (cmd === 'recovery_list') return [];
      if (cmd === 'read_policy') return { policy: null, source: '' };
      if (cmd === 'user_name' || cmd === 'recovery_root') return '';
      return null;
    },
  };
});
await page.goto(APP_URL);
await page.waitForSelector('#pages');
await page.waitForTimeout(800);
ok(await page.evaluate(() => document.documentElement.classList.contains('android')), 'режим телефона включён');
ok(!(await page.locator('#window-buttons').isVisible()), 'кнопок окна нет');
ok(!(await page.locator('#thumbs').isVisible()), 'вертикально миниатюры скрыты');

const source = Array.from(await readFile(new globalThis.URL('./fixtures/' + FIXTURE, import.meta.url)));
await page.evaluate((b) => window.__mock.files.set('content://docs/1', Uint8Array.from(b)), source);
await page.locator('#qa-open').tap();
await page.waitForFunction(() => document.title.startsWith('Акт'), null, { timeout: 30000 }).catch(() => {});
ok((await page.title()).startsWith('Акт'), `файл открыт: ${await page.title()}`);
await page.waitForSelector('.sheet canvas', { timeout: 30000 }).catch(() => {});
await page.waitForTimeout(800);
ok(await page.evaluate(() => {
  const s = document.querySelector('.sheet'), p = document.getElementById('pages');
  return !!s && s.getBoundingClientRect().width <= p.getBoundingClientRect().width + 1;
}), 'лист виден и помещается по ширине');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT });

await page.locator('#qa-save').tap();
await page.waitForFunction(() => window.__mock.files.get('content://docs/2')?.length, null, { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(500);
const r = await page.evaluate(() => ({
  saved: Array.from(window.__mock.files.get('content://docs/2') ?? []), original: Array.from(window.__mock.files.get('content://docs/1')),
}));
ok(JSON.stringify(r.saved) === JSON.stringify(source), 'сохранена копия: без правок байты совпадают с исходными');
ok(JSON.stringify(r.original) === JSON.stringify(source), 'исходный файл не изменён');

// Файл с правом записи: после вопроса «Сохранить» пишет в него же, прежнее содержимое — в «Прежних версиях».
await page.evaluate((b) => {
  window.__mock.files.set('content://docs/3', Uint8Array.from(b));
  Object.assign(window.__mock, { uri: 'content://docs/3', writable: true, answer: true });
}, source);
await page.locator('#qa-open').tap();
await page.waitForFunction(() => document.title.startsWith('Договор'), null, { timeout: 30000 });
await page.waitForTimeout(800);
ok(await page.evaluate(() => window.__mock.backups === undefined), 'до «Сохранить» копий нет');
await page.locator('#qa-save').tap();
await page.waitForFunction(() => window.__mock.backups?.length, null, { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(800);
const inPlace = await page.evaluate(() => ({ asked: window.__mock.asked, backups: window.__mock.backups?.map((b) => [b.name, Array.from(b.bytes)]), saved: window.__mock.calls.filter((c) => c === 'content_save').length }));
ok(inPlace.asked === 1 && inPlace.saved === 2, `спросил и записал на место: вопросов ${inPlace.asked}, записей всего ${inPlace.saved}`);
ok(inPlace.backups?.length === 1 && inPlace.backups[0][0] === 'Договор.pdf' && String(inPlace.backups[0][1]) === String(source), 'прежнее содержимое — в одной копии');
await page.locator('#tabs .tab.file').tap();
await page.locator('.backstage [data-go="open"]').tap();
ok(await page.locator('.bs-recent-item', { hasText: 'Договор.pdf' }).waitFor({ timeout: 3000 }).then(() => true, () => false), 'копия видна в «Прежних версиях»');
await page.keyboard.press('Escape');

await page.setViewportSize({ width: 863, height: 360 });
await page.waitForTimeout(500);
ok(!(await page.locator('#ribbon').isVisible()) && await page.locator('.compact-toggle').isVisible(), 'горизонтально панели скрыты');
if (process.env.ENS_SHOT) await page.screenshot({ path: process.env.ENS_SHOT.replace('.png', '-land.png') });
ok(errors.length === 0, `ошибок JS нет ${errors.join('; ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
