// SPDX-License-Identifier: AGPL-3.0-or-later
// ENS-PDF через настоящего помощника РЕД ОС 7: открыть файл с диска, сохранить, записать поверх с копией,
// восстановление после сбоя. Браузер помощника подменён: адрес окна открывает Playwright.
// Нужно: npm run build и собранный помощник (cargo build в redos7). Окна выбора файлов — подставной zenity.

import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const target = process.env.CARGO_TARGET_DIR ?? join(root, 'redos7', 'target');
const helper = process.env.ENS_HELPER ?? [join(target, 'debug', 'ens-pdf-r7'), join(target, 'release', 'ens-pdf-r7')].find(existsSync);
if (!helper || !existsSync(join(root, 'dist', 'index.html'))) {
  console.log('Пропущено: нет собранного помощника или dist (cargo build в redos7, npm run build).');
  process.exit(0);
}
let pw;
try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright'); }
const browser = await pw.chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }, ...(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {}) });
console.log(`Chromium ${browser.version()}, помощник ${helper}`);

function ok(c, what) { if (!c) throw new Error(what); }
let failed = 0;
async function test(name, f) {
  const box = mkdtempSync(join(tmpdir(), 'ens-pdf-'));
  const bin = join(box, 'bin'), docs = join(box, 'Документы');
  mkdirSync(bin); mkdirSync(docs);
  // «Браузер» только записывает адрес окна и ждёт; zenity отвечает тем, что положено в файл pick.
  writeFileSync(join(bin, 'chromium'), '#!/bin/sh\nfor a in "$@"; do case "$a" in --app=*) echo "${a#--app=}" >> "$ENS_BOX/urls";; esac; done\nsleep 60\n');
  writeFileSync(join(bin, 'zenity'), '#!/bin/sh\ncat "$ENS_BOX/pick" 2>/dev/null\n');
  chmodSync(join(bin, 'chromium'), 0o755); chmodSync(join(bin, 'zenity'), 0o755);
  const env = { ...process.env, ENS_BOX: box, HOME: box, XDG_DATA_HOME: join(box, 'data'), ENS_UI_DIR: join(root, 'dist'), ENS_BROWSER: join(bin, 'chromium'), PATH: `${bin}:${process.env.PATH}`, LANG: 'C.UTF-8' };
  const running = [];
  const errors = [];
  /** Запустить помощника с файлом и открыть его окно. */
  const start = async (file) => {
    rmSync(join(box, 'urls'), { force: true });
    running.push(spawn(helper, file ? [file] : [], { env, stdio: 'ignore' }));
    for (let i = 0; i < 100 && !existsSync(join(box, 'urls')); i++) await new Promise((r) => setTimeout(r, 100));
    const p = await (await browser.newContext({ viewport: { width: 1100, height: 900 } })).newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(readFileSync(join(box, 'urls'), 'utf8').trim().split('\n')[0]);
    return p;
  };
  const kill = () => running.splice(0).forEach((c) => c.kill('SIGKILL'));
  try {
    await f({ box, docs, start, kill });
    ok(!errors.length, `ошибки страницы: ${errors.join('; ')}`);
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n      ${e.message}`);
  } finally {
    kill();
    await Promise.all(browser.contexts().map((c) => c.close()));
    rmSync(box, { recursive: true, force: true });
  }
}
const named = (p, t) => p.waitForFunction((t) => document.getElementById('doc-name').textContent === t, t);
const addBlank = async (p) => { await p.click('.tab:has-text("Листы")'); await p.click('#ribbon button:has-text("Пустой лист")'); };
const count = (p) => p.textContent('#status-page');
const wait = async (f, what) => { for (let i = 0; i < 100; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error(what); };
const source = (docs) => { const f = join(docs, 'лист.pdf'); copyFileSync(join(here, 'fixtures', 'listy.pdf'), f); return f; };

await test('открыть с диска, сохранить под новым именем: исходный не тронут', async ({ box, docs, start }) => {
  const file = source(docs);
  const before = readFileSync(file);
  const p = await start(file);
  await named(p, 'лист.pdf');
  await addBlank(p);
  await named(p, 'лист.pdf *');
  writeFileSync(join(box, 'pick'), join(docs, 'новый.pdf'));
  await p.keyboard.press('Control+s');
  await named(p, 'новый.pdf');
  ok(readFileSync(file).equals(before), 'исходный файл изменён');
  ok(statSync(join(docs, 'новый.pdf')).size > 500, 'копия не записана');
  // Дальше Ctrl+S пишет в тот же новый файл без вопросов.
  rmSync(join(box, 'pick'));
  const size = statSync(join(docs, 'новый.pdf')).size;
  await addBlank(p);
  await named(p, 'новый.pdf *');
  await p.keyboard.press('Control+s');
  await named(p, 'новый.pdf');
  ok(statSync(join(docs, 'новый.pdf')).size > size, 'повторное сохранение не записано');
});

await test('распознавание: помощник отдаёт модели и поток из своей папки', async ({ docs, start }) => {
  const file = join(docs, 'скан.pdf');
  copyFileSync(join(here, 'fixtures', 'skan.pdf'), file);
  const p = await start(file);
  await named(p, 'скан.pdf');
  await p.click('#ribbon [data-command="ocr.run"]');
  await p.click('.modal button:has-text("Этот лист")');
  await p.waitForSelector('#toast:has-text("Распознано листов: 1")', { timeout: 90000 });
});

await test('установленная программа: F5 и Ctrl+R не перезагружают окно', async ({ docs, start }) => {
  const p = await start(source(docs));
  await named(p, 'лист.pdf');
  await addBlank(p);
  await named(p, 'лист.pdf *');
  await p.evaluate(() => addEventListener('keydown', (e) => { if (e.code === 'F5' || e.code === 'KeyR' || e.code === 'KeyU') (window.__keys ??= []).push([e.code, e.defaultPrevented]); }, true));
  for (const key of ['F5', 'Control+r', 'Control+Shift+R', 'Control+u']) await p.keyboard.press(key);
  const keys = await p.evaluate(() => window.__keys);
  ok(keys?.length === 4 && keys.every(([, blocked]) => blocked), `действие браузера не отменено: ${keys}`);
  await named(p, 'лист.pdf *');
});

await test('меню «Файл»: последние и закреплённые открываются с диска', async ({ docs, start }) => {
  const file = source(docs);
  const p = await start(file);
  await named(p, 'лист.pdf');
  await p.click('.tab.file');
  ok((await p.textContent('.pdf-backstage .bs-body')).includes(file), 'нет пути в сведениях');
  await p.click('.pdf-backstage [data-go="open"]');
  await p.click('.pdf-backstage .bs-recent-row [aria-label="Закрепить"]');
  ok(await p.locator('.pdf-backstage .bs-recent-row').count() === 2, 'нет в закреплённых и последних');
  await p.click('.pdf-backstage .bs-recent-item >> nth=0');
  await p.waitForFunction(() => document.querySelector('.pdf-backstage').hidden);
  await named(p, 'лист.pdf');
});

await test('картинки в папку: чужой файл с тем же именем не затирается', async ({ box, docs, start }) => {
  const p = await start(source(docs));
  await named(p, 'лист.pdf');
  const out = join(box, 'картинки');
  mkdirSync(out);
  writeFileSync(join(out, 'лист - лист 1.png'), 'чужое');
  writeFileSync(join(box, 'pick'), out);
  await p.click('.tab:has-text("Вид")');
  await p.click('#ribbon button:has-text("В картинки")');
  await p.click('.modal [name=ok]');
  await p.waitForSelector('#toast:has-text("Сохранено картинок: 3")');
  ok(readFileSync(join(out, 'лист - лист 1.png'), 'utf8') === 'чужое', 'затёрт чужой файл');
  ok(readdirSync(out).length === 4, readdirSync(out).join());
});

await test('поверх исходного: только после вопроса и с копией прежнего', async ({ box, docs, start }) => {
  const file = source(docs);
  const before = readFileSync(file);
  const p = await start(file);
  await named(p, 'лист.pdf');
  await addBlank(p);
  await named(p, 'лист.pdf *');
  writeFileSync(join(box, 'pick'), file);
  p.once('dialog', (d) => d.dismiss());
  await p.keyboard.press('Control+s');
  await p.waitForTimeout(800);
  ok(readFileSync(file).equals(before), 'записано без согласия');
  p.once('dialog', (d) => d.accept());
  await p.keyboard.press('Control+s');
  await named(p, 'лист.pdf');
  ok(!readFileSync(file).equals(before), 'не записано после согласия');
  const dir = join(box, 'data', 'ens-pdf', 'history', 'backup');
  ok(readFileSync(join(dir, readdirSync(dir)[0])).equals(before), 'копия прежнего содержимого не та');
});

await test('сбой: несохранённое предлагают восстановить', async ({ docs, start, kill }) => {
  const file = source(docs);
  const p = await start(file);
  await named(p, 'лист.pdf');
  await addBlank(p);
  await p.waitForTimeout(3000); // снимок пишется через 1,5 с после правки
  kill();
  await p.context().close();
  const q = await start();
  await q.click('#notice button:has-text("Восстановить")');
  await named(q, 'лист.pdf *');
  ok((await count(q)).endsWith('из 4'), await count(q));

});

await test('закрытие окна: «Сохранить» открывает снова и записывает', async ({ box, docs, start }) => {
  const file = source(docs);
  const before = readFileSync(file);
  const p = await start(file);
  await named(p, 'лист.pdf');
  await addBlank(p);
  await p.waitForTimeout(3000);
  // Подставной zenity: на вопрос отвечает «Сохранить» (код 0), а окно выбора файла возвращает путь из pick.
  writeFileSync(join(box, 'pick'), join(docs, 'при закрытии.pdf'));
  rmSync(join(box, 'urls'), { force: true });
  await p.close({ runBeforeUnload: true });
  await wait(() => existsSync(join(box, 'urls')), 'окно не открылось снова');
  const q = await (await browser.newContext()).newPage();
  await q.goto(readFileSync(join(box, 'urls'), 'utf8').trim().split('\n')[0]);
  await wait(() => existsSync(join(docs, 'при закрытии.pdf')), 'не записано');
  await named(q, 'при закрытии.pdf');
  ok(readFileSync(file).equals(before), 'исходный файл изменён');
});

await browser.close();
console.log(failed ? `Не прошло: ${failed}` : 'Все проверки прошли.');
process.exit(failed ? 1 : 0);
