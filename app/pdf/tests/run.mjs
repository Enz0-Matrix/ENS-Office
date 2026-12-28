// SPDX-License-Identifier: AGPL-3.0-or-later
// Проверка ENS-PDF в Chromium (Playwright). Запуск: npm test; ENS_CHROMIUM=путь — свой Chromium (128 для РЕД ОС 7).

import { spawn, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
let pw;
try {
  pw = createRequire(import.meta.url)('playwright');
} catch {
  pw = createRequire(join(execSync('npm root -g').toString().trim(), 'x.js'))('playwright');
}
const PORT = 5180;
const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort', '--host', '0.0.0.0'], { cwd: root, stdio: 'pipe' });
await new Promise((res, rej) => {
  server.stdout.on('data', (d) => { if (String(d).includes('Local')) res(); });
  server.on('exit', () => rej(new Error('vite не запустился')));
  setTimeout(() => rej(new Error('vite: таймаут запуска')), 30000);
});

// Без UTF-8 в локали Chromium называет скачанный файл с русским именем просто «download».
const browser = await pw.chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' }, ...(process.env.ENS_CHROMIUM ? { executablePath: process.env.ENS_CHROMIUM } : {}) });
console.log(`Chromium ${browser.version()}`);
let failed = 0;
const errors = [];
const fixture = (n) => join(here, 'fixtures', n);

async function page(viewport = { width: 1300, height: 850 }) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`http://localhost:${PORT}/`);
  await p.waitForSelector('.empty button');
  return p;
}
const open = async (p, n) => { await p.setInputFiles('#file-input', fixture(n)); };
const drawn = (p, sel = '#pages .sheet:first-child canvas') => p.waitForSelector(sel);
/** Есть ли на холсте что-то, кроме белого. */
const inked = (p) => p.$eval('#pages .sheet canvas', (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 0 && v < 128));
function ok(c, what) { if (!c) throw new Error(what); }
async function test(name, f) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  const before = errors.length;
  try {
    await f();
    if (errors.length > before) throw new Error(`ошибки страницы: ${errors.slice(before).join('; ')}`);
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n      ${e.message}`);
  } finally {
    await Promise.all(browser.contexts().map((c) => c.close()));
  }
}

await test('открытие: страницы, миниатюры, рисуются только видимые', async () => {
  const p = await page();
  await open(p, 'dogovor.pdf');
  await drawn(p);
  ok((await p.$$('#pages .sheet')).length === 30, 'нет 30 листов');
  ok((await p.$$('#thumbs .thumb')).length === 30, 'нет 30 миниатюр');
  ok(await inked(p), 'первая страница пустая');
  ok((await p.$$('#pages canvas')).length < 6, 'нарисованы все страницы сразу');
  ok((await p.textContent('#status-page')) === 'Страница 1 из 30', 'строка состояния');
});

await test('миниатюра ведёт на страницу, масштаб меняется', async () => {
  const p = await page();
  await open(p, 'dogovor.pdf');
  await drawn(p);
  await p.click('#thumbs .thumb:nth-child(10)');
  await p.waitForFunction(() => document.getElementById('status-page').textContent === 'Страница 10 из 30');
  await drawn(p, '#pages .sheet:nth-child(10) canvas');
  const w = () => p.$eval('#pages .sheet', (e) => e.getBoundingClientRect().width);
  const before = await w();
  await p.click('#zoom-out');
  ok(await w() < before, 'масштаб не уменьшился');
});

await test('поиск: кириллица на дальней странице, без учёта регистра', async () => {
  const p = await page();
  await open(p, 'dogovor.pdf');
  await drawn(p);
  await p.keyboard.press('Control+f');
  await p.fill('#find-input', 'ЩЁТКА');
  await p.press('#find-input', 'Enter');
  await p.waitForSelector('#pages .sheet:nth-child(20) .hit.current');
  ok((await p.textContent('#find-count')) === 'Стр. 20: 1 из 1', await p.textContent('#find-count'));
  await p.fill('#find-input', 'жираф');
  await p.press('#find-input', 'Enter');
  await p.waitForFunction(() => document.getElementById('find-count').textContent === 'Не найдено');
});

await test('сохранить копию: байты исходника, копия открывается снова', async () => {
  const p = await page();
  await open(p, 'dogovor.pdf');
  await drawn(p);
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('#qa-save')]);
  ok(download.suggestedFilename() === 'dogovor (копия).pdf', download.suggestedFilename());
  const bytes = readFileSync(await download.path());
  ok(bytes.equals(readFileSync(fixture('dogovor.pdf'))), 'копия отличается от исходника');
  await p.setInputFiles('#file-input', { name: 'копия.pdf', mimeType: 'application/pdf', buffer: bytes });
  await p.waitForFunction(() => document.getElementById('doc-name').textContent === 'копия.pdf');
});

await test('пароль: неверный, затем верный; отказ оставляет прежний документ', async () => {
  const p = await page();
  await open(p, 'dogovor.pdf');
  await drawn(p);
  await open(p, 'parol.pdf');
  await p.click('.modal button:not(.primary)');
  ok((await p.textContent('#doc-name')) === 'dogovor.pdf', 'прежний документ закрыт');
  await open(p, 'parol.pdf');
  await p.fill('.modal input', 'x');
  await p.press('.modal input', 'Enter');
  await p.waitForSelector('.modal p:has-text("не подошёл")');
  await p.fill('.modal input', 'tajna');
  await p.press('.modal input', 'Enter');
  await p.waitForFunction(() => document.getElementById('doc-name').textContent === 'parol.pdf');
  await drawn(p);
});

await test('повреждённый файл: сообщение, программа жива', async () => {
  const p = await page();
  await p.setInputFiles('#file-input', { name: 'мусор.pdf', mimeType: 'application/pdf', buffer: Buffer.from('это не PDF') });
  await p.waitForSelector('#toast:has-text("повреждён")');
  await open(p, 'dogovor.pdf');
  await drawn(p);
});

/** Порядок листов: буква с каждого листа — по поиску (тем же движком). */
async function order(p) {
  const n = await p.$$eval('#pages .sheet', (l) => l.length);
  const out = Array(n).fill('·');
  await p.keyboard.press('Control+f');
  for (const letter of 'ABC') {
    const seen = new Set();
    await p.fill('#find-input', '');
    await p.fill('#find-input', `PAGE-${letter}`);
    for (let k = 0; k < n; k++) {
      await p.press('#find-input', 'Enter');
      await p.waitForFunction(() => /^(Стр\.|Не найдено)/.test(document.getElementById('find-count').textContent));
      const m = (await p.textContent('#find-count')).match(/Стр\. (\d+)/);
      if (!m || seen.has(m[1])) break;
      seen.add(m[1]);
      out[m[1] - 1] = letter;
    }
    await p.click('#find-close');
    await p.keyboard.press('Control+f');
  }
  await p.click('#find-close');
  return out.join('');
}
const thumb = (i) => `#thumbs .thumb:nth-child(${i})`;
const sheets = (p, n) => p.waitForFunction((k) => document.querySelectorAll('#pages .sheet').length === k, n);
const named = (p, name) => p.waitForFunction((t) => document.getElementById('doc-name').textContent === t, name);
async function save(p) {
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#qa-save')]);
  return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
}
const reopen = async (p, bytes) => {
  await p.setInputFiles('#file-input', { name: 'снова.pdf', mimeType: 'application/pdf', buffer: bytes });
  await named(p, 'снова.pdf');
};
async function pagesTab(n = 'listy.pdf') {
  const p = await page();
  await open(p, n);
  await drawn(p);
  await p.click('.tab:has-text("Листы")');
  return p;
}
const ribbon = (p, label) => p.click(`#ribbon button:has-text("${label}")`);

await test('листы: переставить, отменить, повторить; круг сохранить — открыть', async () => {
  const p = await pagesTab();
  await p.click(thumb(3));
  await ribbon(p, 'Выше');
  await named(p, 'listy.pdf *');
  ok(await order(p) === 'ACB', `выше: ${await order(p)}`);
  await p.dragAndDrop(thumb(1), thumb(3), { targetPosition: { x: 40, y: 100 } });
  await p.waitForTimeout(300);
  ok(await order(p) === 'CBA', `перетаскивание: ${await order(p)}`);
  await p.click('#qa-undo');
  await p.click('#qa-undo');
  await named(p, 'listy.pdf');
  ok(await order(p) === 'ABC', 'отмена');
  await p.click('#qa-redo');
  await named(p, 'listy.pdf *');
  const { name, bytes } = await save(p);
  ok(name === 'listy (изменён).pdf', name);
  await named(p, 'listy.pdf');
  await reopen(p, bytes);
  ok(await order(p) === 'ACB', `после открытия: ${await order(p)}`);
});

await test('листы: удаление убирает содержимое и значения полей из файла', async () => {
  const p = await pagesTab();
  await p.click(thumb(2));
  await p.press(thumb(2), 'Delete');
  await sheets(p, 2);
  const { bytes } = await save(p);
  ok(!bytes.includes('PAGE-B'), 'текст удалённого листа остался в файле');
  ok(!bytes.includes('FIELDSECRET'), 'значение поля удалённого листа осталось в файле');
  await reopen(p, bytes);
  ok(await order(p) === 'AC', await order(p));
  await p.click(thumb(1));
  await p.click(thumb(2), { modifiers: ['Control'] });
  await ribbon(p, 'Удалить');
  await p.waitForSelector('#toast:has-text("Нельзя удалить все")');
});

await test('листы: поворот, пустой лист, листы из защищённого файла', async () => {
  const p = await pagesTab();
  const landscape = () => p.$$eval('#pages .sheet', (l) => l.map((e) => (e.offsetWidth > e.offsetHeight ? 1 : 0)).join(''));
  await p.click(thumb(1));
  await ribbon(p, 'Вправо');
  await named(p, 'listy.pdf *');
  await p.waitForFunction(() => { const e = document.querySelector('#pages .sheet'); return e.offsetWidth > e.offsetHeight; });
  await ribbon(p, 'Пустой лист');
  await sheets(p, 4);
  await p.setInputFiles('#insert-input', fixture('parol.pdf'));
  await p.fill('.modal input', 'tajna');
  await p.press('.modal input', 'Enter');
  await sheets(p, 5);
  const { bytes } = await save(p);
  await reopen(p, bytes);
  ok(await landscape() === '11000', `ориентация: ${await landscape()}`);
  ok(await order(p) === 'A··BC', await order(p));
});

await test('листы: поля вставленного файла остаются видны; пароль файла сохраняется', async () => {
  const p = await pagesTab();
  await p.setInputFiles('#insert-input', fixture('dogovor.pdf'));
  await sheets(p, 33);
  await p.keyboard.press('Control+f');
  await p.fill('#find-input', 'Ivanov');
  await p.press('#find-input', 'Enter');
  await p.waitForSelector('#pages .sheet:nth-child(2) .hit.current');
  const q = await pagesTab('dogovor.pdf');
  await q.setInputFiles('#insert-input', fixture('listy.pdf'));
  await sheets(q, 33);
  const r = await page();
  await open(r, 'parol.pdf');
  await r.fill('.modal input', 'tajna');
  await r.press('.modal input', 'Enter');
  await drawn(r);
  await r.click('.tab:has-text("Листы")');
  await ribbon(r, 'Пустой лист');
  await sheets(r, 2);
  const { bytes } = await save(r);
  await r.setInputFiles('#file-input', { name: 'снова.pdf', mimeType: 'application/pdf', buffer: bytes });
  await r.waitForSelector('.modal input[type=password]');
});

await test('несохранённые изменения: вопрос перед открытием другого файла', async () => {
  const p = await pagesTab();
  await ribbon(p, 'Пустой лист');
  await sheets(p, 4);
  await open(p, 'dogovor.pdf');
  await p.click('.modal button.primary');
  ok((await p.textContent('#doc-name')) === 'listy.pdf *', 'документ закрыт без спроса');
  await open(p, 'dogovor.pdf');
  await p.click('.modal button:has-text("без сохранения")');
  await named(p, 'dogovor.pdf');
});

/** Точка на листе: доли от его ширины и высоты. */
async function at(p, sheet, x, y) {
  const b = await p.locator(`#pages .sheet:nth-child(${sheet})`).boundingBox();
  return [b.x + b.width * x, b.y + b.height * y];
}
const status = (p) => p.textContent('#status-sel');
const selected = (p, text) => p.waitForFunction((t) => document.getElementById('status-sel').textContent.includes(t), text);
/** Цвет точки нарисованной страницы. */
const color = (p, sheet, x, y) => p.$eval(`#pages .sheet:nth-child(${sheet}) canvas`, (c, [x, y]) => [...c.getContext('2d').getImageData(c.width * x, c.height * y, 1, 1).data.slice(0, 3)].join(), [x, y]);
const RED = '220,30,30', WHITE = '255,255,255';
const painted = (p, sheet, x, y, want) => p.waitForFunction(([s, x, y, want]) => {
  const c = document.querySelector(`#pages .sheet:nth-child(${s}) canvas`);
  return c && [...c.getContext('2d').getImageData(c.width * x, c.height * y, 1, 1).data.slice(0, 3)].join() === want;
}, [sheet, x, y, want]);
// Страница 595×842 пт; точки в долях от левого верхнего угла.
const LINE = [100 / 595, 1 - 768 / 842], STAY = [100 / 595, 1 - 668 / 842], PIC = [350 / 595, 1 - 350 / 842];
async function selecting(n = 'obekty.pdf') {
  // Высокое окно, чтобы лист был виден целиком и щелчки доставали до низа.
  const p = await page({ width: 1000, height: 1600 });
  await open(p, n);
  await drawn(p);
  await p.click('#ribbon [data-command="obj.mode"]');
  return p;
}

await test('объекты: строка из двух кусков выделяется целиком, Alt — кусок', async () => {
  const p = await selecting();
  await p.mouse.click(...await at(p, 1, ...LINE));
  await selected(p, '«SECRET');
  ok((await status(p)).includes('LINE'), await status(p));
  ok(await p.locator('.obj-box').count() === 2, 'две рамки');
  await p.keyboard.down('Alt');
  await p.mouse.click(...await at(p, 1, ...LINE));
  await p.keyboard.up('Alt');
  await p.waitForFunction(() => document.querySelectorAll('.obj-box').length === 1);
});

await test('объекты: удалить строку — её нет в файле; отмена возвращает', async () => {
  const p = await selecting();
  await p.mouse.click(...await at(p, 1, ...LINE));
  await selected(p, 'SECRET');
  await p.keyboard.press('Delete');
  await named(p, 'obekty.pdf *');
  await p.click('#qa-undo');
  await named(p, 'obekty.pdf');
  await p.click('#qa-redo');
  await named(p, 'obekty.pdf *');
  const { bytes } = await save(p);
  await reopen(p, bytes);
  await drawn(p);
  await p.mouse.click(...await at(p, 1, ...LINE));
  await p.waitForTimeout(300);
  ok(await status(p) === '', `строка осталась: ${await status(p)}`);
  await p.mouse.click(...await at(p, 1, ...STAY));
  await selected(p, 'STAY-HERE');
  // Второй лист не менялся, а на первом не должно остаться старого содержимого.
  ok(bytes.toString('latin1').split('(SECRET) Tj').length - 1 <= 1, 'удалённый текст остался в файле');
});

await test('объекты: картинка перетаскивается и двигается стрелками, место сохраняется', async () => {
  const p = await selecting();
  ok(await color(p, 1, ...PIC) === RED, 'нет картинки');
  const [x, y] = await at(p, 1, ...PIC);
  const box = await p.locator('#pages .sheet:first-child').boundingBox();
  const dx = box.width * 0.25;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await selected(p, 'картинка');
  await p.mouse.move(x + dx, y, { steps: 5 });
  await p.mouse.up();
  await painted(p, 1, PIC[0] + 0.25, PIC[1], RED);
  await painted(p, 1, ...PIC, WHITE);
  await p.keyboard.press('Shift+ArrowDown');
  await p.waitForTimeout(400);
  const { bytes } = await save(p);
  await reopen(p, bytes);
  await painted(p, 1, PIC[0] + 0.25, PIC[1], RED);
  await painted(p, 1, ...PIC, WHITE);
});

await test('объекты: на повёрнутом листе картинка идёт туда, куда тянут', async () => {
  const p = await selecting();
  await p.click('#thumbs .thumb:nth-child(2)');
  // Лист альбомный и повёрнут на 90°, на экране он книжный: точка (x, y) страницы видна в (y/595, x/842).
  const from = [350 / 595, 350 / 842];
  await painted(p, 2, ...from, RED);
  const [x, y] = await at(p, 2, ...from);
  const box = await p.locator('#pages .sheet:nth-child(2)').boundingBox();
  await p.mouse.move(x, y);
  await p.mouse.down();
  await selected(p, 'картинка');
  await p.mouse.move(x + box.width * 0.25, y, { steps: 5 });
  await p.mouse.up();
  await painted(p, 2, from[0] + 0.25, from[1], RED);
  await painted(p, 2, ...from, WHITE);
});

await test('объекты: сложная страница — сначала вопрос', async () => {
  const p = await selecting('slozhnyj.pdf');
  await p.mouse.click(...await at(p, 1, ...LINE));
  await selected(p, 'REMOVE-ME');
  await p.keyboard.press('Delete');
  await p.click('.modal button.primary');
  ok(await p.textContent('#doc-name') === 'slozhnyj.pdf', 'изменено без согласия');
  await p.mouse.click(...await at(p, 1, ...LINE));
  await selected(p, 'REMOVE-ME');
  await p.keyboard.press('Delete');
  await p.click('.modal button:has-text("Всё равно")');
  await named(p, 'slozhnyj.pdf *');
});

/** Открыть поле правки строки в точке листа. */
async function editAt(p, point) {
  const [x, y] = await at(p, 1, ...point);
  await p.mouse.dblclick(x, y);
  await p.waitForSelector('.line-edit');
  return p.inputValue('.line-edit');
}
/** Найти строку в документе (движком, по записанному тексту). */
async function finds(p, q) {
  await p.keyboard.press('Control+f');
  await p.fill('#find-input', '');
  await p.fill('#find-input', q);
  await p.press('#find-input', 'Enter');
  await p.waitForFunction(() => /^(Стр\.|Не найдено)/.test(document.getElementById('find-count').textContent));
  const found = (await p.textContent('#find-count')) !== 'Не найдено';
  await p.click('#find-close');
  return found;
}
const TITLE = [120 / 595, 1 - 768 / 842], SUM = [100 / 595, 1 - 668 / 842];

await test('текст: замена буквами, которые есть в шрифте, — шрифт тот же', async () => {
  const p = await selecting('tekst.pdf');
  ok(await editAt(p, TITLE) === 'Договор поставки 15', await p.inputValue('.line-edit'));
  await p.fill('.line-edit', 'Договор поставки 51');
  await p.press('.line-edit', 'Enter');
  await named(p, 'tekst.pdf *');
  ok(await p.isHidden('#notice'), `шрифт заменён без нужды: ${await p.textContent('#notice')}`);
  const { bytes } = await save(p);
  await reopen(p, bytes);
  await drawn(p);
  ok(await finds(p, 'поставки 51'), 'нового текста нет');
  ok(!await finds(p, 'поставки 15'), 'старый текст остался');
});

await test('текст: новые буквы — похожий шрифт и предупреждение; отмена', async () => {
  const p = await selecting('tekst.pdf');
  await editAt(p, TITLE);
  await p.fill('.line-edit', 'Щука жёлтая №5 «ЭЮЯ»');
  await p.press('.line-edit', 'Enter');
  await p.waitForSelector('#notice:has-text("Carlito")');
  const { bytes } = await save(p);
  await p.click('#qa-undo');
  await named(p, 'tekst.pdf *'); // после сохранения отмена — снова несохранённое изменение
  ok(await finds(p, 'Договор поставки 15'), 'отмена не вернула текст');
  await p.setInputFiles('#file-input', { name: 'снова.pdf', mimeType: 'application/pdf', buffer: bytes });
  await p.click('.modal button:has-text("без сохранения")'); // отменённое — тоже несохранённое
  await named(p, 'снова.pdf');
  await drawn(p);
  ok(await finds(p, 'Щука жёлтая №5 «ЭЮЯ»'), 'новый текст не читается');
});

await test('текст: цвет, кегль и шрифт строки; отмена; круг открытия', async () => {
  const p = await selecting('tekst.pdf');
  await p.mouse.click(...await at(p, 1, ...TITLE));
  await selected(p, 'Договор поставки');
  const box = () => p.$eval('.obj-box', (e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height }; });
  const before = await box();
  const red = () => p.$eval('#pages .sheet canvas', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] < 90 && d[i + 2] < 90) n++; return n; });
  ok(await red() === 0, 'в образце уже есть красное');
  ok(await p.inputValue('select[data-command="text.size"]') === '24', 'список не показывает кегль выделенного');
  await p.selectOption('select[data-command="text.color"]', '#c62828');
  await p.waitForFunction(() => document.querySelector('#doc-name').textContent.endsWith('*'));
  for (let i = 0; i < 50 && !(await red()); i++) await p.waitForTimeout(100);
  ok(await red() > 20, 'текст не стал красным');
  await p.selectOption('select[data-command="text.size"]', '36');
  await p.waitForFunction((h) => document.querySelector('.obj-box')?.getBoundingClientRect().height > h * 1.2, before.h);
  ok(await p.inputValue('select[data-command="text.size"]') === '36', 'список кегля не показывает выбранный');
  await p.selectOption('select[data-command="text.font"]', 'LiberationMono');
  await p.waitForFunction(() => document.querySelector('select[data-command="text.font"]').value === 'LiberationMono');
  ok(!(await p.textContent('#notice')).includes('не содержит'), 'лишнее предупреждение о замене');
  const { bytes } = await save(p);
  await p.click('#qa-undo');
  await p.waitForTimeout(600);
  await p.setInputFiles('#file-input', { name: 'снова.pdf', mimeType: 'application/pdf', buffer: bytes });
  await p.click('.modal button:has-text("без сохранения")');
  await named(p, 'снова.pdf');
  await drawn(p);
  ok(await finds(p, 'Договор поставки'), 'текст потерялся');
});

await test('текст: в строке из кусков меняется только затронутый, остальное сдвигается', async () => {
  const p = await selecting('tekst.pdf');
  const line = await editAt(p, SUM);
  ok(line === 'Сумма: 100 рублей', `«${line}»`);
  await p.fill('.line-edit', 'Сумма: 1000000 рублей');
  await p.press('.line-edit', 'Enter');
  await named(p, 'tekst.pdf *');
  const { bytes } = await save(p);
  await reopen(p, bytes);
  await drawn(p);
  if (!await p.evaluate(() => document.getElementById('pages').classList.contains('selecting'))) await p.click('#ribbon [data-command="obj.mode"]');
  // Три куска на месте: жирное число не слилось с соседями, «рублей» не наехало на него.
  await p.mouse.click(...await at(p, 1, ...SUM));
  await selected(p, '1000000');
  await p.waitForFunction(() => document.querySelectorAll('.obj-box').length === 3);
  const boxes = await p.$$eval('.obj-box', (l) => l.map((e) => e.getBoundingClientRect()).sort((a, b) => a.x - b.x).map((r) => [r.left, r.right]));
  ok(boxes[2][0] >= boxes[1][1] - 1, `куски наехали друг на друга: ${JSON.stringify(boxes)}`);
  // Дописанные цифры достались жирному числу, а не соседнему «рублей».
  ok(boxes[1][1] - boxes[1][0] > 0.8 * (boxes[0][1] - boxes[0][0]), `число не расширилось: ${JSON.stringify(boxes)}`);
});

await test('текст: две правки в строке не склеивают соседние куски', async () => {
  const p = await selecting('tekst.pdf');
  await editAt(p, SUM);
  await p.fill('.line-edit', 'Сумма: 101 рублей и Щётка');
  await p.press('.line-edit', 'Enter');
  await named(p, 'tekst.pdf *');
  // Заменён шрифт только у хвоста; «рублей и Щётка» не стало жирным.
  ok(!(await p.textContent('#notice')).includes('Bold'), await p.textContent('#notice'));
  await p.mouse.click(...await at(p, 1, ...SUM));
  await selected(p, '«Сумма: 101 рублей и Щётка»');
  ok(await p.locator('.obj-box').count() === 3, 'куски склеились');
});

await test('текст: новая надпись по-русски, Esc отменяет ввод', async () => {
  const p = await selecting('tekst.pdf');
  await p.click('#ribbon [data-command="obj.addText"]');
  await p.mouse.click(...await at(p, 1, 0.2, 0.5));
  await p.fill('.line-edit', 'лишнее');
  await p.press('.line-edit', 'Escape');
  ok(await p.textContent('#doc-name') === 'tekst.pdf', 'Esc записал надпись');
  await p.click('#ribbon [data-command="obj.addText"]');
  await p.mouse.click(...await at(p, 1, 0.2, 0.5));
  await p.fill('.line-edit', 'Согласовано: Ёлкин');
  await p.click('#qa-save'); // щелчок мимо поля записывает правку
  await named(p, 'tekst.pdf');
  const { bytes } = await save(p);
  await reopen(p, bytes);
  await drawn(p);
  ok(await finds(p, 'Согласовано: Ёлкин'), 'надписи нет');
});

/** Провести по листу пером с заданным нажимом (события pointer, как у стилуса). */
const stylus = (p, from, to, pressure = 0.5, type = 'pen') => p.evaluate(([from, to, pressure, type]) => {
  const sheet = document.querySelector('#pages .sheet');
  const r = sheet.getBoundingClientRect();
  const send = (name, x, y, buttons) => sheet.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: type === 'pen' ? 7 : 9, pointerType: type, button: name === 'pointermove' ? -1 : 0, buttons, pressure, clientX: r.left + r.width * x, clientY: r.top + r.height * y }));
  send('pointerdown', ...from, 1);
  for (let k = 1; k <= 10; k++) send('pointermove', from[0] + ((to[0] - from[0]) * k) / 10, from[1] + ((to[1] - from[1]) * k) / 10, 1);
  send('pointerup', ...to, 0);
}, [from, to, pressure, type]);
/** Толщина линии в точке по вертикали: сколько пикселей холста не белые. */
const thickness = (p, x, y) => p.$eval('#pages .sheet canvas', (c, [x, y]) => {
  const d = c.getContext('2d').getImageData(Math.round(c.width * x), Math.round(c.height * y) - 20, 1, 40).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 600) n++;
  return n;
}, [x, y]);
const inkDrawn = (p, x, y) => p.waitForFunction(([x, y]) => {
  const c = document.querySelector('#pages .sheet canvas');
  if (!c || document.querySelector('.ink-layer')) return false;
  const d = c.getContext('2d').getImageData(Math.round(c.width * x), Math.round(c.height * y), 1, 1).data;
  return d[0] + d[1] + d[2] < 700;
}, [x, y]);
async function inking(tool = 'Перо', n = 'obekty.pdf') {
  const p = await page({ width: 1000, height: 1600 });
  await open(p, n);
  await drawn(p);
  await p.click('.tab:has-text("Рисование")');
  await p.click(`#ribbon button:has-text("${tool}")`);
  return p;
}

await test('перо: нажим меняет толщину, штрих сохраняется пометкой; отмена', async () => {
  const p = await inking();
  await stylus(p, [0.2, 0.45], [0.8, 0.45], 0.1);
  await stylus(p, [0.2, 0.55], [0.8, 0.55], 1);
  await inkDrawn(p, 0.5, 0.45);
  await inkDrawn(p, 0.5, 0.55);
  const thin = await thickness(p, 0.5, 0.45), thick = await thickness(p, 0.5, 0.55);
  ok(thin > 0 && thick > thin * 1.8, `нажим не виден: ${thin} и ${thick}`);
  const { bytes } = await save(p);
  ok((bytes.toString('latin1').match(/\/Ink\b/g) ?? []).length >= 2, 'нет пометок Ink');
  await p.click('#qa-undo');
  await p.waitForTimeout(600);
  ok(await thickness(p, 0.5, 0.55) === 0, 'отмена не убрала штрих');
  await p.setInputFiles('#file-input', { name: 'снова.pdf', mimeType: 'application/pdf', buffer: bytes });
  await p.click('.modal button:has-text("без сохранения")');
  await named(p, 'снова.pdf');
  await inkDrawn(p, 0.5, 0.55);
});

await test('маркер: полупрозрачный, текст под ним виден', async () => {
  const p = await inking('Маркер');
  const y = 1 - 668 / 842; // строка STAY-HERE
  const dark = () => p.$eval('#pages .sheet canvas', (c, y) => {
    const d = c.getContext('2d').getImageData(c.width * 0.1, c.height * y - 8, c.width * 0.3, 16).data;
    let black = 0, yellow = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i] < 100 && d[i + 1] < 100) black++; if (d[i] > 200 && d[i + 2] < 200) yellow++; }
    return [black, yellow];
  }, y);
  const [before] = await dark();
  await stylus(p, [0.08, y], [0.45, y]);
  await inkDrawn(p, 0.44, y);
  const [black, yellow] = await dark();
  ok(yellow > 500, 'нет маркера');
  ok(black > before * 0.8, `текст под маркером пропал: ${before} → ${black}`);
});

await test('ластик: стирает задетый штрих целиком, соседний остаётся', async () => {
  const p = await inking();
  await stylus(p, [0.2, 0.45], [0.8, 0.45]);
  await stylus(p, [0.2, 0.55], [0.8, 0.55]);
  await inkDrawn(p, 0.5, 0.55);
  await p.click('#ribbon button:has-text("Ластик")');
  await stylus(p, [0.5, 0.42], [0.5, 0.48]);
  await p.waitForTimeout(800);
  ok(await thickness(p, 0.3, 0.45) === 0, 'штрих не стёрт');
  ok(await thickness(p, 0.3, 0.55) > 0, 'стёрт соседний');
  const { bytes } = await save(p);
  await reopen(p, bytes);
  await inkDrawn(p, 0.3, 0.55);
  ok(await thickness(p, 0.3, 0.45) === 0, 'стёртое вернулось');
});

await test('перо: штрих поверх поля формы виден', async () => {
  const p = await inking('Перо', 'dogovor.pdf');
  const y = 1 - 651 / 842; // середина поля «fio»
  await stylus(p, [0.1, y], [0.6, y], 1);
  await p.waitForFunction(() => !document.querySelector('.ink-layer'));
  const blue = await p.$eval('#pages .sheet canvas', (c, y) => [...c.getContext('2d').getImageData(c.width * 0.25, c.height * y, 1, 1).data], y);
  ok(blue[2] > 150 && blue[0] < 80, `штрих под полем: ${blue}`);
});

await test('перо: дрожь сглаживается, угол остаётся, конец доходит до указателя', async () => {
  const p = await page();
  const r = await p.evaluate(async () => {
    const { simplify, curve } = await import('/src/stroke.ts');
    // Ломаная с дрожью ±0,4 пт и прямым углом посередине.
    const raw = [];
    for (let x = 0; x <= 100; x += 4) raw.push({ x, y: (x / 4) % 2 ? 0.4 : -0.4, p: 0.5 });
    for (let y = 4; y <= 100; y += 4) raw.push({ x: 100 + ((y / 4) % 2 ? 0.4 : -0.4), y, p: 0.5 });
    const out = curve(simplify(raw, 0.9), 1.5);
    const turn = (l) => l.slice(2).reduce((s, c, i) => {
      const a = l[i], b = l[i + 1];
      const d = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
      return s + Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
    }, 0);
    const corner = Math.min(...out.map((q) => Math.hypot(q.x - 100, q.y)));
    const gap = Math.max(...out.slice(1).map((q, i) => Math.hypot(q.x - out[i].x, q.y - out[i].y)));
    return { before: turn(raw), after: turn(out), corner, gap, end: [out.at(-1).x, out.at(-1).y], last: [raw.at(-1).x, raw.at(-1).y] };
  });
  ok(r.after < r.before / 3, `не сгладилось: ${r.before} → ${r.after}`);
  ok(r.corner < 2, `угол срезан: ${r.corner}`);
  ok(r.gap < 3, `ломаная крупными кусками: ${r.gap}`);
  ok(r.end.join() === r.last.join(), 'конец не на месте');
});

await test('перо: после стилуса палец не рисует', async () => {
  const p = await inking();
  await stylus(p, [0.2, 0.45], [0.8, 0.45]);
  await inkDrawn(p, 0.5, 0.45);
  await stylus(p, [0.2, 0.55], [0.8, 0.55], 0.5, 'touch');
  await p.waitForTimeout(600);
  ok(await thickness(p, 0.5, 0.55) === 0, 'палец нарисовал');
});

await test('значок окна: PNG, как у остальных программ (иначе на панели задач значок браузера)', async () => {
  const p = await page();
  const type = await p.evaluate(async () => (await fetch(document.querySelector('link[rel=icon][type="image/png"]').href)).headers.get('content-type'));
  ok(type === 'image/png', type);
});

await test('меню «Файл»: сведения, открыть, параметры; Esc закрывает; листы за меню не трогаются', async () => {
  const p = await pagesTab();
  await p.click('.tab.file');
  await p.waitForSelector('.pdf-backstage:not([hidden])');
  const text = await p.textContent('.pdf-backstage');
  for (const part of ['listy.pdf', 'Листов: 3', 'ENS-PDF', 'Едренников', 'Параметры']) ok(text.includes(part), `нет «${part}»`);
  ok(await p.isVisible('.pdf-backstage .bs-logo'), 'нет логотипа');
  await p.keyboard.press('Control+z');
  await p.click('.pdf-backstage [data-go="open"]');
  ok((await p.textContent('.pdf-backstage .bs-body')).includes('Обзор'), 'нет «Обзор»');
  await p.click('.pdf-backstage [data-go="options"]');
  const boxes = p.locator('.pdf-backstage input[type=checkbox]');
  ok(await boxes.count() === 2, 'заставка и помощник');
  await boxes.nth(0).uncheck();
  await boxes.nth(1).check();
  await p.keyboard.press('Escape');
  ok(await p.isHidden('.pdf-backstage'), 'меню не закрылось');
  await p.reload();
  await p.waitForSelector('.empty button');
  await p.click('.tab.file');
  await p.click('.pdf-backstage [data-go="options"]');
  ok(!await boxes.nth(0).isChecked() && await boxes.nth(1).isChecked(), 'настройки не запомнились');
  await p.keyboard.press('Escape');
  await p.goto(`http://localhost:${PORT}/?splash=1`);
  ok(await p.locator('#ens-early').count() === 0, 'отключённая заставка показалась');
});

await test('экспорт в картинки: размер по разрешению, диапазон, JPEG; с правками', async () => {
  const p = await pagesTab();
  await ribbon(p, 'Пустой лист');
  await sheets(p, 4);
  await p.click('.tab:has-text("Вид")');
  await ribbon(p, 'В картинки');
  await p.selectOption('.modal [name=range]', 'custom');
  await p.fill('.modal [name=pages]', '9');
  ok(await p.isDisabled('.modal [name=ok]'), 'несуществующий лист принят');
  await p.fill('.modal [name=pages]', '2-3');
  await p.selectOption('.modal [name=dpi]', '96');
  ok((await p.textContent('.modal .export-note')).includes('794×1123'), await p.textContent('.modal .export-note'));
  const files = [];
  p.on('download', (d) => files.push(d));
  await p.click('.modal [name=ok]');
  await p.waitForSelector('#toast:has-text("Сохранено картинок: 2")');
  await p.waitForTimeout(500);
  ok(files.map((d) => d.suggestedFilename()).join() === 'listy - лист 2.png,listy - лист 3.png', files.map((d) => d.suggestedFilename()).join());
  const png = readFileSync(await files[0].path());
  ok(png.subarray(1, 4).toString() === 'PNG' && png.readUInt32BE(16) === 794 && png.readUInt32BE(20) === 1123, 'размер PNG');
  await ribbon(p, 'В картинки');
  await p.selectOption('.modal [name=format]', 'jpeg');
  await p.selectOption('.modal [name=range]', 'current');
  const [one] = await Promise.all([p.waitForEvent('download'), p.click('.modal [name=ok]')]);
  ok(one.suggestedFilename().endsWith('.jpg'), one.suggestedFilename());
  ok(readFileSync(await one.path()).readUInt16BE(0) === 0xffd8, 'не JPEG');
});

await test('лента по общей схеме; меню «Файл»: создать, печать, что нового', async () => {
  const p = await page();
  ok((await p.$$eval('#tabs .tab', (t) => t.map((x) => x.textContent))).join() === 'Файл,Главная,Вставка,Рисование,Листы,Вид', 'вкладки');
  ok((await p.textContent('#ribbon')).includes('Отмена'), 'нет группы «Отмена»');
  await p.keyboard.press('Alt+f');
  await p.click('.pdf-backstage [data-go="new"]');
  await p.click('.pdf-backstage .bs-tile >> nth=1');
  await named(p, 'Документ1.pdf *');
  await p.waitForFunction(() => { const e = document.querySelector('#pages .sheet'); return e && e.offsetWidth > e.offsetHeight; });
  await p.evaluate(() => { window.print = () => { window.printed = document.querySelectorAll('.print-area img').length; window.dispatchEvent(new Event('afterprint')); }; });
  await p.keyboard.press('Control+p');
  await p.waitForFunction(() => window.printed === 1 && !document.querySelector('.print-area img'));
  await p.keyboard.press('Alt+f');
  await p.click('.pdf-backstage [data-go="whatsNew"]');
  // Карточка показывает заметки нынешней версии: берём из них первый пункт, чтобы тест не ломался от её смены.
  const version = readFileSync(join(root, 'src', 'version.ts'), 'utf8').match(/APP_VERSION = '([^']+)'/)[1];
  const first = readFileSync(join(root, '..', '..', 'docs', 'releases', `pdf-v${version}.md`), 'utf8').match(/^- \*\*(.+?)\.?\*\*/m)[1];
  await p.waitForSelector(`text=${first}`);
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('#qa-save')]);
  const bytes = readFileSync(await download.path());
  await p.setInputFiles('#file-input', { name: 'снова.pdf', mimeType: 'application/pdf', buffer: bytes });
  await named(p, 'снова.pdf');
});

// Лист 595×842: доли от левого верхнего угла.
const at842 = (x, y) => [x / 595, 1 - y / 842];
async function areaDoc() {
  const p = await page({ width: 1000, height: 1600 });
  await open(p, 'oblast.pdf');
  await drawn(p);
  await p.click('#ribbon [data-command="area.mode"]');
  return p;
}
async function frameRect(p, x1, y1, x2, y2) {
  const [a, b] = await at(p, 1, ...at842(x1, y1));
  const [c, d] = await at(p, 1, ...at842(x2, y2));
  await p.mouse.move(a, b);
  await p.mouse.down();
  await p.mouse.move(c, d, { steps: 6 });
  await p.mouse.up();
  await p.waitForSelector('.area-box');
}
const BLUE = '0,0,255';

await test('область: удалить — текст и картинка уходят из файла, соседнее на месте', async () => {
  const p = await areaDoc();
  await frameRect(p, 40, 790, 260, 740);
  await p.keyboard.press('Delete');
  await named(p, 'oblast.pdf *');
  await frameRect(p, 40, 610, 200, 480);
  await p.keyboard.press('Delete');
  await painted(p, 1, ...at842(122, 550), WHITE);
  ok(await color(p, 1, ...at842(380, 550)) === BLUE, 'задета соседняя фигура');
  const { bytes } = await save(p);
  ok(!bytes.includes('SECRETWORD'), 'стёртый текст остался в файле');
  await reopen(p, bytes);
  await drawn(p);
  ok(!await finds(p, 'SECRETWORD') && await finds(p, 'KEEPWORD'), 'поиск');
  await painted(p, 1, ...at842(122, 550), WHITE);
});

await test('вымарать: текст, картинка и пометка уходят из файла без остатка; отмена', async () => {
  const p = await areaDoc();
  const redact = async () => {
    await p.click('#ribbon [data-command="area.redact"]');
    await p.click('.modal button:has-text("Вымарать")');
  };
  await p.click('.tab:has-text("Вставка")');
  await ribbon(p, 'Комментарий');
  await p.mouse.click(...await at(p, 1, ...at842(100, 765)));
  await p.fill('.modal textarea', 'TAINA-V-POMETKE');
  await p.click('.modal button.primary');
  await selected(p, 'Комментарий');
  await p.click('.tab:has-text("Главная")');
  await p.click('#ribbon [data-command="area.mode"]');
  await frameRect(p, 40, 790, 260, 740);
  await redact();
  await painted(p, 1, ...at842(150, 765), '0,0,0');
  await p.waitForSelector('#notice:has-text("под новым именем")');
  await frameRect(p, 40, 610, 200, 480);
  await redact();
  await painted(p, 1, ...at842(122, 550), '0,0,0');
  ok(await color(p, 1, ...at842(380, 550)) === BLUE, 'задета соседняя фигура');
  const { bytes } = await save(p);
  // Во всём файле, включая сжатые потоки, не должно остаться ни текста, ни пометки.
  const { inflateSync } = await import('node:zlib');
  let all = bytes.toString('latin1');
  for (const m of all.matchAll(/stream\r?\n/g)) {
    const end = all.indexOf('endstream', m.index);
    try { all += inflateSync(bytes.subarray(m.index + m[0].length, end), { finishFlush: 2 }).toString('latin1'); } catch { /* не сжат */ }
  }
  const hex = (s) => Buffer.from(s).toString('hex').toUpperCase();
  for (const secret of ['SECRETWORD', 'TAINA']) ok(!all.includes(secret) && !all.includes(hex(secret)), `${secret} остался в файле`);
  await reopen(p, bytes);
  await drawn(p);
  ok(!await finds(p, 'SECRETWORD') && await finds(p, 'KEEPWORD'), 'поиск');
  await painted(p, 1, ...at842(122, 550), '0,0,0');
});

await test('вымарать: вложенный блок — лист становится картинкой; защищённый паролем файл читается', async () => {
  const p = await page({ width: 1000, height: 1600 });
  await open(p, 'parol.pdf');
  await p.fill('.modal input', 'tajna');
  await p.click('.modal button.primary');
  await drawn(p);
  await p.click('#ribbon [data-command="area.mode"]');
  await frameRect(p, 40, 830, 300, 760);
  await p.click('#ribbon [data-command="area.redact"]');
  await p.click('.modal button:has-text("Вымарать")');
  await named(p, 'parol.pdf *');
  const { bytes } = await save(p);
  await p.setInputFiles('#file-input', { name: 'снова.pdf', mimeType: 'application/pdf', buffer: bytes });
  await p.fill('.modal input', 'tajna');
  await p.click('.modal button.primary');
  await named(p, 'снова.pdf');
  await drawn(p);
  await painted(p, 1, ...at842(100, 800), '0,0,0');
});

await test('область: перетащить картинку, копировать и вставить; отмена', async () => {
  const p = await areaDoc();
  await frameRect(p, 72, 600, 172, 500);
  const [x, y] = await at(p, 1, ...at842(122, 550));
  const [tx, ty] = await at(p, 1, ...at842(122, 350));
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(tx, ty, { steps: 6 });
  await p.mouse.up();
  await painted(p, 1, ...at842(122, 350), RED);
  await painted(p, 1, ...at842(122, 550), WHITE);
  await p.keyboard.press('Control+c');
  await p.waitForSelector('#toast:has-text("скопирована")');
  await p.keyboard.press('Control+v');
  await painted(p, 1, ...at842(122 + 100 * 0.5, 350 - 40), RED);
  await p.click('#qa-undo');
  await p.click('#qa-undo');
  await painted(p, 1, ...at842(122, 550), RED);
  await painted(p, 1, ...at842(122, 350), WHITE);
});

await test('стиратель: убирает то, по чему провели; фигура закрашивается, соседнее цело', async () => {
  const p = await page({ width: 1000, height: 1600 });
  await open(p, 'oblast.pdf');
  await drawn(p);
  await p.click('.tab:has-text("Рисование")');
  await p.click('#ribbon button:has-text("Стиратель")');
  const y = 1 - 550 / 842;
  await stylus(p, [300 / 595, y], [460 / 595, y], 0.5, 'mouse');
  await painted(p, 1, ...at842(380, 550), WHITE);
  ok(await color(p, 1, ...at842(380, 590)) === BLUE, 'стёрлось лишнее');
  ok(await color(p, 1, ...at842(122, 550)) === RED, 'задета картинка');
  await stylus(p, [60 / 595, 1 - 768 / 842], [250 / 595, 1 - 768 / 842], 0.5, 'mouse');
  await p.waitForTimeout(800);
  const { bytes } = await save(p);
  ok(!bytes.includes('SECRETWORD'), 'стёртый текст остался в файле');
});

async function inserting() {
  const p = await page({ width: 1000, height: 1600 });
  await open(p, 'oblast.pdf');
  await drawn(p);
  await p.click('.tab:has-text("Вставка")');
  return p;
}
async function dragOn(p, from, to) {
  const [a, b] = await at(p, 1, ...from);
  const [c, d] = await at(p, 1, ...to);
  await p.mouse.move(a, b);
  await p.mouse.down();
  await p.mouse.move(c, d, { steps: 6 });
  await p.mouse.up();
}
const shapeAt = (p, x, y, want) => painted(p, 1, x, y, want);

await test('фигуры: рамка с заливкой — нарисовать, перенести, растянуть, удалить; круг открытия', async () => {
  const p = await inserting();
  await p.selectOption('select[data-command="shape.fill"]', '#c8e6c9');
  await ribbon(p, 'Рамка');
  await dragOn(p, [0.2, 0.55], [0.4, 0.62]);
  await named(p, 'oblast.pdf *');
  const GREEN = '200,230,201';
  await shapeAt(p, 0.3, 0.58, GREEN);
  await selected(p, 'Прямоугольник');
  await dragOn(p, [0.3, 0.58], [0.6, 0.72]);
  await shapeAt(p, 0.6, 0.72, GREEN);
  await shapeAt(p, 0.3, 0.58, WHITE);
  await p.waitForSelector('.shape-layer [data-handle="b"]');
  await dragOn(p, [0.7, 0.755], [0.8, 0.8]);
  await shapeAt(p, 0.75, 0.775, GREEN);
  const { bytes } = await save(p);
  await reopen(p, bytes);
  await drawn(p);
  await shapeAt(p, 0.75, 0.775, GREEN);
  await p.mouse.click(...await at(p, 1, 0.6, 0.72));
  await selected(p, 'Прямоугольник');
  await p.keyboard.press('Delete');
  await shapeAt(p, 0.6, 0.72, WHITE);
});

await test('фигуры: стрелка и комментарий по-русски остаются объектами после открытия; отмена', async () => {
  const p = await inserting();
  await ribbon(p, 'Стрелка');
  await dragOn(p, [0.2, 0.6], [0.8, 0.6]);
  await selected(p, 'Стрелка');
  await ribbon(p, 'Комментарий');
  await p.mouse.click(...await at(p, 1, 0.5, 0.75));
  await p.fill('.modal textarea', 'Проверить сумму, Ёлкин');
  await p.click('.modal button.primary');
  await selected(p, 'Комментарий');
  const { bytes } = await save(p);
  ok(bytes.toString('latin1').includes('/Line') && bytes.toString('latin1').includes('/Text'), 'не стандартные пометки');
  await reopen(p, bytes);
  await drawn(p);
  await p.mouse.click(...await at(p, 1, 0.5, 0.6));
  await selected(p, 'Стрелка');
  await p.mouse.click(...await at(p, 1, 0.505, 0.755));
  await selected(p, 'Проверить сумму, Ёлкин');
  await p.keyboard.press('Delete');
  await p.waitForTimeout(500);
  await p.click('#qa-undo');
  await p.waitForTimeout(500);
  await p.mouse.click(...await at(p, 1, 0.505, 0.755));
  await selected(p, 'Ёлкин');
});

await test('фигуры: направляющие — привязка к краю соседа, та же ширина, Alt отключает; один шаг отмены', async () => {
  const p = await inserting();
  await p.selectOption('select[data-command="shape.fill"]', '#c8e6c9');
  await ribbon(p, 'Рамка');
  await dragOn(p, [0.2, 0.55], [0.4, 0.6]);
  await selected(p, 'Прямоугольник');
  await ribbon(p, 'Рамка');
  await dragOn(p, [0.55, 0.7], [0.65, 0.75]);
  await selected(p, 'Прямоугольник');
  await named(p, 'oblast.pdf *');
  await p.waitForSelector('.shape-layer [data-handle="b"]');
  const sheet = await p.$eval('#pages .sheet', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, w: r.width }; });
  /** Левый край и ширина рамки выделения, в экранных px листа. */
  const frameBox = () => p.$eval('.shape-layer .frame', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, w: r.width }; });
  // Переносим вторую так, что левый край не доходит до края первой на 4 px: прилипает.
  const [x, y] = await at(p, 1, 0.6, 0.725);
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x - 0.35 * sheet.w + 4, y, { steps: 6 });
  await p.waitForSelector('.shape-layer .guide', { state: 'attached' });
  ok(Math.abs((await frameBox()).x - sheet.x - 0.2 * sheet.w) < 1.5, 'левый край не привязался');
  await p.keyboard.down('Alt');
  await p.mouse.move(x - 0.35 * sheet.w + 4, y + 1);
  ok(!(await p.$('.shape-layer .guide')), 'с Alt направляющие остались');
  ok(Math.abs((await frameBox()).x - sheet.x - 0.2 * sheet.w - 4) < 1.5, 'с Alt объект всё равно прилип');
  await p.keyboard.up('Alt');
  await p.mouse.move(x - 0.35 * sheet.w + 4, y);
  await p.mouse.up();
  ok(!(await p.$('.shape-layer .guide')), 'направляющие не убраны');
  await p.waitForTimeout(500);
  // Растягиваем: ширина подтягивается к ширине соседа (0,2 листа).
  const h = await p.$eval('.shape-layer [data-handle="b"]', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const b = await frameBox();
  await p.mouse.move(h.x, h.y);
  await p.mouse.down();
  await p.mouse.move(h.x + (0.2 * sheet.w - b.w) - 4, h.y, { steps: 6 });
  await p.waitForSelector('.shape-layer .guide', { state: 'attached' });
  ok(Math.abs((await frameBox()).w - 0.2 * sheet.w) < 1.5, 'ширина не привязалась');
  await p.mouse.up();
});

await test('фигуры: выноска с кириллицей и вставка рисунка', async () => {
  const p = await inserting();
  await ribbon(p, 'Выноска');
  await dragOn(p, [0.3, 0.25], [0.35, 0.65]);
  await p.fill('.modal textarea', 'Щётка №5 — заменить');
  await p.click('.modal button.primary');
  await selected(p, 'Выноска');
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('#qa-save')]);
  const bytes = readFileSync(await download.path());
  ok(bytes.length > 100000, 'шрифт выноски не вложен');
  await reopen(p, bytes);
  await drawn(p);
  await p.mouse.click(...await at(p, 1, 0.4, 0.67));
  await selected(p, 'Щётка №5');
  await p.setInputFiles('#image-input', { name: 'печать.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMElEQVR4nO3NAQ0AAAQAMATRP5QwYtjsL/Cc7rhQJ6tYLBaLxWKxWCwWi8VisfhpvLTPAWiMqb3KAAAAAElFTkSuQmCC', 'base64') });
  await p.waitForSelector('.area-box');
  await painted(p, 1, 0.5, 0.5, RED);
});

await test('поля форм: текст по-русски, многострочное, флажок, переключатель, списки; отмена и круг открытия', async () => {
  const p = await page();
  await open(p, 'anketa.pdf');
  await drawn(p);
  const field = (name, n = 0) => p.locator(`#pages .field[aria-label="${name}"]`).nth(n);
  /** Доля тёмных точек в поле: видно ли, что в нём что-то написано. */
  const dark = (name) => p.evaluate((name) => {
    const b = document.querySelector(`#pages .field[aria-label="${name}"]`), c = b.closest('.sheet').querySelector('canvas');
    const r = b.getBoundingClientRect(), s = c.getBoundingClientRect(), k = c.width / s.width;
    const d = c.getContext('2d').getImageData((r.x - s.x + 3) * k, (r.y - s.y + 3) * k, (r.width - 6) * k, (r.height - 6) * k).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 200) n++;
    return n;
  }, name);
  const painted = (name) => p.waitForFunction(() => true).then(async () => {
    for (let i = 0; i < 50; i++) { if (await field(name).count() && await dark(name) > 40) return; await p.waitForTimeout(100); }
    ok(false, `в поле ${name} ничего не видно`);
  });
  await field('fio').click();
  await p.fill('.field-edit', 'Ёлкина Юлия №5');
  await p.keyboard.press('Tab');
  // Tab открывает следующее поле.
  await p.waitForSelector('textarea.field-edit[aria-label="memo"]');
  await p.fill('.field-edit', 'первая строка\nвторая строка');
  await p.keyboard.press('Control+Enter');
  await painted('fio');
  await painted('memo');
  await field('ok').click();
  await p.waitForSelector('.field[aria-label="ok"][aria-checked="true"]');
  await field('sex', 1).click();
  await p.waitForSelector('.field[aria-label="sex"] >> nth=1');
  await p.waitForFunction(() => [...document.querySelectorAll('.field[aria-label="sex"]')].map((b) => b.getAttribute('aria-checked')).join() === 'false,true');
  await field('city').click();
  await p.click('.sel-row:has-text("Kazan")');
  await p.waitForTimeout(400);
  await field('lst').click();
  await p.click('.sel-row:has-text("c")');
  await p.waitForTimeout(400);
  const { bytes } = await save(p);
  await reopen(p, bytes);
  await drawn(p);
  await painted('fio');
  await painted('memo');
  await field('fio').click();
  ok(await p.inputValue('.field-edit') === 'Ёлкина Юлия №5', 'значение не сохранилось');
  await p.keyboard.press('Escape');
  await field('memo').click();
  ok(await p.inputValue('.field-edit') === 'первая строка\nвторая строка', 'строки не сохранились');
  await p.keyboard.press('Escape');
  ok(await field('ok').getAttribute('aria-checked') === 'true', 'флажок не сохранился');
  ok(await field('sex', 1).getAttribute('aria-checked') === 'true', 'переключатель не сохранился');
  await field('city').click();
  ok((await p.textContent('.sel-row.on')) === 'Kazan', 'список не сохранился');
  await p.keyboard.press('Escape');
  // Отмена возвращает прежнее значение.
  await field('ok').click();
  await p.waitForSelector('.field[aria-label="ok"][aria-checked="false"]');
  await p.click('#qa-undo');
  await p.waitForSelector('.field[aria-label="ok"][aria-checked="true"]');
  // При включённом пере поля не перехватывают нажатия.
  await p.click('.tab:has-text("Рисование")');
  await p.click('#ribbon [data-command="ink.pen"]');
  ok(!(await field('fio').isVisible()), 'поля мешают перу');
});

await test('распознавание: текст на скане находится и после открытия, вид не меняется, повёрнутый лист; отмена', async () => {
  const p = await page();
  await open(p, 'skan.pdf');
  await drawn(p);
  ok(!await finds(p, 'поставки'), 'в скане уже есть текст');
  const shot = () => p.$eval('#pages .sheet:first-child canvas', (c) => c.toDataURL());
  const before = await shot();
  await p.click('#ribbon [data-command="ocr.run"]');
  await p.click('.modal button:has-text("Все листы")');
  await p.waitForSelector('#toast:has-text("Распознано листов: 2")', { timeout: 90000 });
  ok((await p.textContent('#toast')).includes('текст уже есть: 1'), 'лист с текстом не пропущен');
  await p.waitForTimeout(800);
  ok(await shot() === before, 'вид листа изменился');
  ok(await finds(p, 'Договор поставки') && await finds(p, 'обязуется') && await finds(p, 'насосов'), 'распознанное не находится');
  const { bytes } = await save(p);
  await p.click('#qa-undo');
  await p.waitForTimeout(800);
  ok(!await finds(p, 'поставки'), 'отмена не убрала текст');
  await p.setInputFiles('#file-input', { name: 'снова.pdf', mimeType: 'application/pdf', buffer: bytes });
  await p.click('.modal button:has-text("без сохранения")');
  await named(p, 'снова.pdf');
  await drawn(p);
  ok(await finds(p, 'спецификация насосов'), 'после открытия не находится');
  // Остановка не меняет документ.
  await p.click('.tab:has-text("Главная")');
  await p.click('#ribbon [data-command="ocr.run"]');
  await p.click('.modal button:has-text("Этот лист")');
  await p.click('.modal button:has-text("Остановить")');
  await p.waitForSelector('#toast:has-text("остановлено")');
});

await test('абзац: текст переносится заново, отступ, выравнивание и жирное слово остаются; отмена', async () => {
  const p = await selecting('abzac.pdf');
  const edit = async (point, change) => {
    await p.mouse.click(...await at(p, 1, ...point));
    await selected(p, 'Выделено');
    await p.click('#ribbon [data-command="obj.paragraph"]');
    await p.waitForSelector('.para-edit');
    const was = await p.inputValue('.para-edit');
    await p.fill('.para-edit', change(was));
    await p.press('.para-edit', 'Control+Enter');
    await p.waitForTimeout(1200);
    return was;
  };
  const first = await edit(at842(200, 752), (t) => t.replace('этот товар', 'этот качественный и своевременно доставленный товар'));
  ok(first.startsWith('Поставщик обязуется') && first.endsWith('к нему.') && !first.includes('\n'), `абзац взят не целиком: ${first}`);
  const second = await edit(at842(200, 633), (t) => t.replace('паспортом', 'гарантийным талоном и паспортом'));
  ok(second.startsWith('Качество') && second.endsWith('языке.'), `второй абзац: ${second}`);
  const { bytes } = await save(p);
  await reopen(p, bytes);
  await drawn(p);
  for (const q of ['своевременно доставленный', 'собственность Покупателя, а', 'гарантийным талоном', 'Подписи сторон']) ok(await finds(p, q), `не находится: ${q}`);
  // Открытое заново снова читается абзацем.
  await p.click('.tab:has-text("Главная")');
  if (!await p.$('#pages.selecting')) await p.click('#ribbon [data-command="obj.mode"]');
  const again = await edit(at842(200, 752), (t) => t);
  ok(again.includes('собственность Покупателя, а Покупатель') && again.includes('своевременно') && again.endsWith('к нему.'), `после открытия: ${again}`);
  await p.press('body', 'Escape').catch(() => {});
});

await test('область: вставленная копия плавает — под ней ничего не стирается; отмена и круг открытия', async () => {
  const p = await areaDoc();
  const BLACKISH = () => p.$eval('#pages .sheet canvas', (c) => {
    // Тёмные точки в полосе соседнего слова KEEPWORD.
    const d = c.getContext('2d').getImageData(c.width * 0.54, c.height * 0.075, c.width * 0.3, c.height * 0.028).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 300) n++;
    return n;
  });
  const word = await BLACKISH();
  ok(word > 100, 'не видно соседнего слова');
  const settle = () => p.waitForTimeout(900);
  const drag = async (from, to) => {
    const [a, b] = await at(p, 1, ...from), [c, d] = await at(p, 1, ...to);
    await p.mouse.move(a, b);
    await p.mouse.down();
    await p.mouse.move(c, d, { steps: 8 });
    await p.mouse.up();
    await settle();
  };
  await frameRect(p, 60, 790, 240, 750);
  await p.keyboard.press('Control+c');
  await p.waitForSelector('#toast:has-text("скопирована")');
  await p.keyboard.press('Control+v');
  await settle();
  // Копия легла со сдвигом: тащим её на соседнее слово, потом дальше, на синюю фигуру, и на пустое место.
  const sheet = await p.$eval('.area-box', (e) => { const r = e.getBoundingClientRect(), s = e.parentElement.getBoundingClientRect(); return [(r.x + r.width / 2 - s.x) / s.width, (r.y + r.height / 2 - s.y) / s.height]; });
  await drag(sheet, at842(390, 770));
  await drag(at842(390, 770), at842(380, 550));
  ok(Math.abs(await BLACKISH() - word) < word * 0.05, 'перемещение копии стёрло слово под промежуточным местом');
  // Пока копия лежит на фигуре, между буквами видна фигура: фон у копии прозрачный.
  ok(await color(p, 1, ...at842(340, 564)) === BLUE, 'копия закрывает фоном то, что под ней');
  await drag(at842(380, 550), at842(300, 300));
  ok(await color(p, 1, ...at842(380, 550)) === BLUE, 'перемещение копии стёрло фигуру под промежуточным местом');
  // Рамку сняли — копию можно взять за неё саму и тащить снова.
  await p.keyboard.press('Escape');
  await drag(at842(300, 300), at842(390, 770));
  await drag(at842(390, 770), at842(300, 200));
  ok(Math.abs(await BLACKISH() - word) < word * 0.05, 'после повторного захвата слово стёрто');
  const { bytes } = await save(p);
  await reopen(p, bytes);
  await drawn(p);
  ok(await finds(p, 'KEEPWORD') && await finds(p, 'SECRETWORD'), 'текст под копией пропал из файла');
  // Открытая заново копия по-прежнему плавает; Delete убирает только её, а не то, что под ней.
  await p.click('.tab:has-text("Главная")');
  if (!await p.$('#pages.area-mode')) await p.click('#ribbon [data-command="area.mode"]');
  await drag(at842(300, 200), at842(390, 770));
  await p.keyboard.press('Delete');
  await settle();
  ok(await finds(p, 'KEEPWORD'), 'Delete стёр текст под копией');
  ok(Math.abs(await BLACKISH() - word) < word * 0.05, 'после удаления копии слово повреждено');
  await p.click('#qa-undo');
  await p.click('#qa-undo');
  await settle();
  ok(Math.abs(await BLACKISH() - word) < word * 0.05 && await finds(p, 'KEEPWORD'), 'после отмены');
});

await test('правый щелчок: меню программы вместо меню браузера — лист, область, миниатюры, поля', async () => {
  const p = await areaDoc();
  // Отменено ли меню браузера в этой точке.
  await p.evaluate(() => addEventListener('contextmenu', (e) => setTimeout(() => { window.__blocked = e.defaultPrevented; })));
  const menu = async (x, y, shift = false) => {
    if (await p.$('.ctx-input:not([hidden])')) await p.evaluate(() => { document.querySelector('.ctx-input').hidden = true; });
    await p.evaluate(() => { window.__blocked = undefined; });
    if (shift) await p.keyboard.down('Shift');
    await p.mouse.click(x, y, { button: 'right' });
    if (shift) await p.keyboard.up('Shift');
    await p.waitForFunction(() => window.__blocked !== undefined);
    ok(await p.evaluate(() => window.__blocked), `меню браузера не подавлено в точке ${x}, ${y}`);
    return (await p.locator('.ctx-input:not([hidden]) button').allTextContents()).join('|');
  };
  const center = async (sel) => { const b = await p.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  ok((await menu(...await at(p, 1, ...at842(400, 300)))).includes('Выделить объекты'), 'нет меню на листе');
  ok((await menu(...await at(p, 1, ...at842(400, 300)), true)).length > 0, 'Shift открывает меню браузера');
  await frameRect(p, 60, 790, 240, 750);
  const over = await at(p, 1, ...at842(150, 770));
  ok((await menu(...over)).startsWith('Вырезать|Копировать|Удалить|Вымарать'), 'нет меню области');
  await p.click('.ctx-input button:has-text("Копировать")');
  await p.waitForSelector('#toast:has-text("скопирована")');
  ok((await menu(...await at(p, 1, ...at842(400, 300)))).includes('Вставить'), 'нет «Вставить» после копирования');
  ok((await menu(...await center('#thumbs .thumb'))).includes('Повернуть вправо'), 'нет меню миниатюры');
  await p.click('.ctx-input button:has-text("Пустой лист")');
  await p.waitForFunction(() => document.querySelectorAll('#thumbs .thumb').length === 2);
  await menu(...await center('.statusbar'));
  await menu(...await center('#tabs'));
  ok((await menu(...await center('#search'))).includes('Вставить'), 'в поле ввода нет общего меню');
});

await test('темы, «Что-то не так», команды', async () => {
  const p = await page();
  ok(await p.isVisible('.ens-report-button'), 'нет кнопки «Что-то не так»');
  await p.click('.tab:has-text("Вид")');
  await p.click('#ribbon button:has-text("Тема")');
  await p.waitForSelector('.theme-row');
});

await browser.close();
server.kill();
console.log(failed ? `Не прошло: ${failed}` : 'Все проверки прошли.');
process.exit(failed ? 1 : 0);
